/* EXPERIMENT 2 — 架空地図: a tectonics → ocean → 12-month climate → landform → vegetation simulator (map_sim.js)
   shown through three renderers that share one state (terrain, monthly climate, place names):
     antique engraved map (Canvas 2D, abstraction slider + on-demand hi-res vector redraw),
     satellite photo (per-pixel ImageData) with switchable data overlays (temperature, precipitation, aridity,
     biomes, animated airflow, animated ocean currents, plates / faults / volcanoes) and the place-name editor,
     SF hex prisms (WebGL instancing + bloom).
   Static images are baked into offscreen canvases; zooming the aerial photo re-resolves the visible window on a
   finer grid (debounced, sliced across frames). Only the particle overlays and the hex view draw every frame. */
(function () {
  'use strict';
  const { clamp, smooth, css, bilerp, hash2 } = Lab;
  const S = Lab.MapSim, { GW, GH, N, STRIDE, B, BIOMES, MJP, MSEASON } = S;
  const SEASON_JP = ['春', '夏', '秋', '冬'];
  const ZMAX = 32;
  const st = { style: 'aerial', month: 6, overlay: 'none', ovAlpha: 0.72, edit: false, terrain: 'random', zoom: 0, relief: 1, dyn: 0.5, seaDepth: true, lat: 0.5, vres: 'mid', abstr: 0.25 };
  const mi = () => st.month; // 0..11 = Jan..Dec, 12 = annual mean
  const latOf = (v) => (v < 0.5 ? 8 + 68 * v : 42 + 48 * (v - 0.5));

  let host, cv2, c2, glcv, gl = null, W = 0, H = 0, dpr = 1;
  let rect = { x: 0, y: 0, w: 1, h: 1 }, k = 1; // device px per base cell for the base bakes
  let D = null; // simulation result (seed-fixed field set)
  const cache = {};
  let seedNow = 0, needDraw = true, voxDirty = true;
  let places = [], placesVer = 0, selPlace = null;
  let editEl = null, infoEl = null, hintEl = null, ring = null;
  let oldHi = null; // on-demand hi-res redraw of the antique map for one view

  const fmtScale = () => {
    const kmw = D ? D.Lx : 400;
    const den = (kmw * 1000) / view.z / (Math.max(rect.w, 1) * 0.000264);
    const p = Math.pow(10, Math.floor(Math.log10(den)) - 1);
    return '1:' + (Math.round(den / p) * p).toLocaleString('en-US');
  };
  const isAer = () => st.style === 'aerial', isOld = () => st.style === 'old', isHex = () => st.style === 'hex';
  const controls = [
    { type: 'select', key: 'style', label: '', pin: true, value: 'aerial', options: [['old', '古地図'], ['aerial', '航空写真'], ['hex', '3Dヘックス']] },
    { type: 'section', label: '季節・時間' },
    { type: 'custom', key: 'month', label: '月', help: '円環の月をクリック／ドラッグで1〜12月を選択。中央をクリックすると年平均。気温・降水・海流・植生・積雪・海霧が月ごとに変わります。', build: (row) => buildRing(row) },
    { type: 'section', label: '地形・気候の生成条件' },
    { type: 'select', key: 'terrain', label: '地形タイプ', help: '実寸の目安：孤島 ≈ 100 km／群島・半島 ≈ 300〜500 km／大陸沿岸・海峡 ≈ 1200〜1800 km。図幅の外側にも同じシードの地形（外洋・隣接陸地）を仮想的に続けて気流・海流を計算します。', value: 'random', options: [['random', 'ランダム'], ['island', '孤島'], ['coast', '大陸沿岸'], ['bay', '半島・湾'], ['archi', '群島'], ['strait', '海峡']] },
    { type: 'range', key: 'dyn', label: 'ダイナミック地形', help: '0.0〜1.0。値が高いほど標高の分散が大きくなり、高峰はより高く、低地はより低く広くなります（起伏のコントラスト）。台地・盆地が現れやすくなります。', value: 0.5, min: 0, max: 1, step: 0.05, commit: true, fmt: (v) => v.toFixed(2) },
    { type: 'range', key: 'lat', label: '緯度', help: '低緯度（熱帯）↔ 中緯度（温帯）↔ 高緯度（亜寒帯）。図の中心緯度を変え、季節風・海流・気温・植生を再計算します。', value: 0.5, min: 0, max: 1, step: 0.05, commit: true, fmt: (v) => latOf(v).toFixed(0) + '°N' },
    { type: 'section', label: '表示設定' },
    { type: 'select', key: 'overlay', label: 'データ重畳', help: '航空写真に重ねるデータ。海流は選択中の月の流れ・水温偏差・湧昇域を表示します。', value: 'none', when: isAer, options: [['none', 'なし'], ['elev', '標高・水深'], ['temp', '気温'], ['precip', '降水量'], ['ai', '乾燥指数'], ['biome', 'バイオーム'], ['wind', '気流'], ['current', '海流'], ['tect', '地殻・火山']] },
    { type: 'range', key: 'ovAlpha', label: '不透明度', value: 0.72, min: 0.1, max: 1, step: 0.02, when: () => isAer() && st.overlay !== 'none', fmt: (v) => Math.round(v * 100) + '%' },
    { type: 'range', key: 'abstr', label: '抽象度', help: '精密な測量図 ↔ あいまいな古航海図。高いほど海岸線が単純化され、小島・支流・細かな等高線が省かれます。', value: 0.25, min: 0, max: 1, step: 0.05, commit: true, when: isOld, fmt: (v) => (v < 0.3 ? '精密' : v < 0.65 ? '標準' : 'あいまい') },
    { type: 'button', label: '◇ 高精細再描画', help: '現在の倍率に合わせて線を引き直します', when: isOld, action: () => oldHiRes() },
    { type: 'range', key: 'relief', label: '3D起伏の強さ', value: 1, min: 0.2, max: 2.5, step: 0.05, when: isHex, fmt: (v) => '×' + v.toFixed(2) },
    { type: 'toggle', key: 'seaDepth', label: '海の深さを反映', help: 'オンで海底地形（大陸棚・海溝）を柱の高さで表示。オフでは海面を平らにします。どちらでも海岸の段差は強調されます。', value: true, when: isHex },
    { type: 'select', key: 'vres', label: '3D解像度', value: 'mid', when: isHex, options: [['lo', '粗'], ['mid', '中'], ['hi', '細']] },
    { type: 'button', label: '◎ 視点・焦点リセット', when: isHex, action: () => resetCam() },
    { type: 'section', label: 'カメラ・地名ツール' },
    { type: 'range', key: 'zoom', label: '2D縮尺', help: 'ホイール／ピンチでも変更できます。航空写真は拡大すると表示範囲だけを細密グリッドで再計算します。', value: 0, min: 0, max: Math.log2(ZMAX), step: 0.05, when: () => !isHex(), fmt: (v) => `×${Math.pow(2, v).toFixed(1)} ${fmtScale()}` },
    { type: 'button', label: '⤢ 全図リセット', when: () => !isHex(), action: () => resetView() },
    { type: 'toggle', key: 'edit', label: '地名配置・編集', help: '地図をクリックで地名を追加、ラベルをクリックで編集、ドラッグで移動。全スタイルに反映されます。', value: false, when: () => !isHex() },
    { type: 'button', label: '✎ 地名を初期化', action: () => { resetPlaces(); } },
  ];
  const ctl = (key) => controls.find((c) => c.key === key);

  const scene = {
    id: 'map', tab: '架空地図', name: '気候・地形・植生シミュレーター',
    desc: '7段階の物理シミュレーション：①プレート運動（非対称な造山帯・海溝・火山弧・地溝帯・断層）と火山、安定陸塊（クラトン）の広い低地と造山帯の二極化・チベット型高原・前縁盆地（最高7200 m、tanhソフトクランプ）、ダイナミック地形、岩石硬度Rと多段ドメインワーピング・構造方向の異方性ノイズによる台地・盆地・複雑な海岸線（図幅の外側25%にも同じシードの地形を延長した広域グリッド） ②12か月の大域季節風 ③12か月の海流（西岸強化の暖流・寒流＋前月の風によるエクマン輸送と沿岸湧昇） ④12か月の局所気温・局所気流 ⑤広域での水蒸気輸送と降水（暖流で多雨、寒流で乾燥・海霧、地形性降雨と雨陰） ⑥D∞流向（Tarboton）と流線で自然な合流角の河道、河川侵食と堆積で源流から河口まで：谷底平野・河岸段丘・扇状地・氾濫平野・自然堤防・後背湿地・旧河道（三日月湖）・網状流路（Murray–Paolaセルモデル）・三角州の分流網（簡易DeltaRCM）・エスチュアリー（Savenije漏斗を河床まで掘り込み海と接続）・海岸砂丘、リアス・海食崖・砂嘴/潟湖。川幅 W∝Q^0.5 S^-0.2（大河と小川の差を拡大）をメートル実寸で描画し標高に焼き込み（広い川ほど深く広い谷、河口は海面と同じ高さで海へ開く、拡大で中州）、高地の湖は流出点の湖面標高を保持（湖面標高・水深をホバー表示）、川幅に応じた土壌水分の浸透、海岸線で厳密に切断した河口 ⑦乾燥指数と12か月の植生、地表3層（土壌：肥沃土・砂礫・岩盤・火山性／植生確率：森林と草原のエコトーン・草原の疎林・砂漠河畔の抑制／風成積雪：風上斜面・稜線のウインドスカー・風下の吹きだまり）。航空写真のホバーで地形特記（火山・断層・台地・盆地・河岸段丘・自然堤防・海岸砂丘など）。標高・水深の重畳（−7000〜+7200 m）を自動判定。3Dヘックスは左ドラッグ回転・ホイールズーム・中ボタン（またはShift+左）ドラッグで焦点移動。',
    controls,
    _dbg: () => ({ D, view, det, places, rect, runs: (FS) => riverRuns(FS || D, riverZ(FS || D), FS ? FS.x0 : 0, FS ? FS.y0 : 0, FS ? FS.w * FS.cs : GW, FS ? FS.h * FS.cs : GH) }), // inspection hook (tests / console)
    init(stage) {
      host = stage;
      cv2 = document.createElement('canvas');
      c2 = cv2.getContext('2d');
      glcv = document.createElement('canvas');
      cv2.style.display = glcv.style.display = 'none';
      stage.appendChild(cv2);
      stage.appendChild(glcv);
      initGL();
      initPanZoom();
      initEditor();
    },
    show() { showStyle(); },
    hide() {
      cv2.style.display = glcv.style.display = 'none';
      if (hud) hud.style.display = 'none';
      closeEditor();
      infoEl.style.display = hintEl.style.display = 'none';
    },
    layout() {
      const w = innerWidth, h = innerHeight, d = Lab.dpr();
      if (w === W && h === H && d === dpr) return false;
      W = w; H = h; dpr = d;
      cv2.width = glcv.width = Math.round(W * dpr);
      cv2.height = glcv.height = Math.round(H * dpr);
      const top = 64, side = W < 720 ? 8 : 18, bottom = W < 720 ? 96 : 16;
      const aw = W - side * 2, ah = H - top - bottom;
      const s = Math.min(aw / GW, ah / GH);
      rect = { w: GW * s, h: GH * s, x: (W - GW * s) / 2, y: top + (ah - GH * s) / 2 };
      if (W >= 720 && rect.x + rect.w > W - 300) rect.x = Math.max(side, W - 300 - rect.w);
      k = Math.min((rect.w * dpr * 1.15) / GW, 1900 / GW);
      trail = null;
      return !!D;
    },
    build(seed, reason) {
      if (reason !== 'resize' || !D) {
        seedNow = seed;
        view.z = 1; view.x = view.y = 0;
        regenerate();
      } else {
        dropBakes();
        ensureStyle();
      }
      needDraw = true;
    },
    set(key, v) {
      st[key] = v;
      if (key === 'relief') return;
      if (key === 'ovAlpha') { needDraw = true; return; }
      if (key === 'zoom') { zoomAt(rect.x + rect.w / 2, rect.y + rect.h / 2, Math.pow(2, v) / view.z, true); return; }
      if (key === 'terrain' || key === 'dyn' || key === 'lat') {
        Lab.busy(() => { regenerate(true); needDraw = true; });
        return;
      }
      if (key === 'edit') { showStyle(); if (!v) closeEditor(); return; }
      if (key === 'abstr') { oldHi = null; }
      if (key === 'style') { closeEditor(); showStyle(); }
      if (key === 'vres' || key === 'seaDepth') voxDirty = true;
      if (key === 'month') voxDirty = true;
      if (st.style === 'old' || st.style === 'aerial') {
        const quick = isAer() && Object.keys(cache).some((q) => q.startsWith('aerial')); // sliced bake, no blocking overlay
        if (!quick && (!cache[baseKey()] || (isAer() && st.overlay !== 'none' && !cache[ovKey()]))) Lab.busy(() => { ensureStyle(); needDraw = true; });
        else ensureStyle();
      } else if (st.style === 'hex' && voxDirty) Lab.busy(ensureStyle);
      if (key === 'month' || key === 'overlay' || key === 'style') { trailClear = true; particles = null; scheduleDetail(0); }
      needDraw = true;
    },
    frame(t, dt) {
      if (st.style === 'hex') return drawHex(t, dt);
      if (!runBase(10)) runJob(9);
      if (isAer() && (st.overlay === 'wind' || st.overlay === 'current')) return drawAnim(dt);
      if (needDraw) draw2D();
    },
  };
  Lab.register(scene);

  // full regeneration (seed / terrain sliders); place names restart from the simulated settlements
  function regenerate(keepView) {
    cancelDetail();
    D = S.generate(seedNow, { terrain: st.terrain, dyn: st.dyn, lat: st.lat });
    if (!keepView) { view.z = 1; view.x = view.y = 0; }
    TX = null;
    oldHi = null;
    resetPlaces(true);
    voxDirty = true;
    dropBakes();
    ensureStyle();
    scheduleDetail(0);
    particles = null;
    if (ring) ring.upd();
    console.info('[map] generated', D.type, D.Lx + ' km', D.tect.style, D.timing);
  }
  function dropBakes() { for (const key in cache) delete cache[key]; bjob = null; lastAer = null; }
  function resetPlaces(silent) {
    places = D ? D.places0.map((p, i) => ({ ...p, id: i + 1 })) : [];
    selPlace = null;
    placesVer++;
    needDraw = true;
    if (!silent) closeEditor();
  }

  /* ---- month ring (SVG): 12 sectors coloured by season, drag around it, centre = annual mean ---- */
  function buildRing(row) {
    const NS = 'http://www.w3.org/2000/svg', C = 90, R0 = 52, R1 = 84;
    const SCOL = ['#e9a3c4', '#ffcf5a', '#ef8a3c', '#7fb2f0']; // 春 夏 秋 冬
    const wrap = document.createElement('div');
    wrap.className = 'mring';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 180 180');
    const el = (tag, at) => { const e = document.createElementNS(NS, tag); for (const k2 in at) e.setAttribute(k2, at[k2]); svg.appendChild(e); return e; };
    const pt = (r, a) => [C + r * Math.cos(a), C + r * Math.sin(a)];
    const angOf = (m) => ((m * 30 - 90) * Math.PI) / 180;
    const segs = [];
    for (let m = 0; m < 12; m++) {
      const a0 = angOf(m) - (14 * Math.PI) / 180, a1 = angOf(m) + (14 * Math.PI) / 180;
      const [x0, y0] = pt(R1, a0), [x1, y1] = pt(R1, a1), [x2, y2] = pt(R0, a1), [x3, y3] = pt(R0, a0);
      const p = el('path', { d: `M${x0},${y0} A${R1},${R1} 0 0 1 ${x1},${y1} L${x2},${y2} A${R0},${R0} 0 0 0 ${x3},${y3} Z`, fill: SCOL[MSEASON[m]], 'fill-opacity': 0.28, stroke: 'rgba(255,255,255,0.15)' });
      const [tx, ty] = pt((R0 + R1) / 2, angOf(m));
      const t = el('text', { x: tx, y: ty + 4, 'text-anchor': 'middle', 'font-size': 12, fill: '#dfe8f0' });
      t.textContent = m + 1;
      segs.push({ p, t });
    }
    const hand = el('line', { x1: C, y1: C, x2: C, y2: C - R0 + 6, stroke: '#5ff0ff', 'stroke-width': 2, 'stroke-linecap': 'round' });
    const knob = el('circle', { cx: C, cy: C - (R0 + R1) / 2, r: 15, fill: 'none', stroke: '#5ff0ff', 'stroke-width': 2.5 });
    const ctr = el('circle', { cx: C, cy: C, r: R0 - 10, fill: 'rgba(10,16,24,0.92)', stroke: 'rgba(255,255,255,0.25)' });
    const t1 = el('text', { x: C, y: C - 2, 'text-anchor': 'middle', 'font-size': 18, 'font-weight': 600, fill: '#f2f6fa' });
    const t2 = el('text', { x: C, y: C + 16, 'text-anchor': 'middle', 'font-size': 10.5, fill: '#9fb3c4' });
    let shown = st.month, last = st.month === 12 ? 6 : st.month, timer = 0;
    const upd = () => {
      const m = shown;
      segs.forEach((s, j) => { s.p.setAttribute('fill-opacity', j === m ? 0.95 : 0.28); s.t.setAttribute('fill', j === m ? '#081018' : '#dfe8f0'); s.t.setAttribute('font-weight', j === m ? 700 : 400); });
      const vis = m < 12;
      hand.style.display = knob.style.display = vis ? '' : 'none';
      if (vis) {
        const [kx, ky] = pt((R0 + R1) / 2, angOf(m)), [hx, hy] = pt(R0 - 8, angOf(m));
        knob.setAttribute('cx', kx); knob.setAttribute('cy', ky);
        hand.setAttribute('x2', hx); hand.setAttribute('y2', hy);
      }
      ctr.setAttribute('stroke', vis ? 'rgba(255,255,255,0.25)' : '#5ff0ff');
      t1.textContent = vis ? MJP[m] : '年平均';
      t2.textContent = vis ? SEASON_JP[MSEASON[m]] + (D ? ` ${S.latAt(D, GH / 2).toFixed(0)}°N` : '') : '（中央をクリックで月へ）';
    };
    const commit = (m, now) => {
      shown = m; if (m < 12) last = m;
      upd();
      clearTimeout(timer);
      const go = () => { if (st.month !== m) { scene.set('month', m); if (scene._vis) scene._vis(); } };
      if (now) go(); else timer = setTimeout(go, 140);
    };
    let drag = false;
    const pick = (e, now) => {
      const r = svg.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * 180 - C, y = ((e.clientY - r.top) / r.height) * 180 - C;
      const d = Math.hypot(x, y);
      if (d < R0 - 8 && !drag) { commit(st.month === 12 && shown === 12 ? last : 12, true); return; }
      let a = (Math.atan2(y, x) * 180) / Math.PI + 90;
      a = ((a % 360) + 360) % 360;
      commit(Math.round(a / 30) % 12, now);
    };
    svg.addEventListener('pointerdown', (e) => {
      const r = svg.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * 180 - C, y = ((e.clientY - r.top) / r.height) * 180 - C;
      if (Math.hypot(x, y) >= R0 - 8) { drag = true; svg.setPointerCapture(e.pointerId); }
      pick(e, !drag);
    });
    svg.addEventListener('pointermove', (e) => { if (drag) pick(e, false); });
    const end = (e) => { if (drag) { drag = false; pick(e, true); } };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', () => { drag = false; });
    wrap.appendChild(svg);
    row.appendChild(wrap);
    ring = { upd: () => { shown = st.month; upd(); } };
    upd();
  }
  /* ======================= view: scale (zoom) & pan ======================= */
  const view = { z: 1, x: 0, y: 0 };
  function clampView() {
    view.z = clamp(view.z, 1, ZMAX);
    const m = 1 - 1 / view.z;
    view.x = clamp(view.x, 0, m);
    view.y = clamp(view.y, 0, m);
    needDraw = true;
    trailClear = true;
    const zc = ctl('zoom');
    if (zc && zc._set) zc._set(Math.log2(view.z));
    st.zoom = Math.log2(view.z);
    scheduleDetail();
  }
  function resetView() { view.z = 1; view.x = view.y = 0; clampView(); }
  function zoomAt(cx, cy, f) {
    const ux = clamp((cx - rect.x) / rect.w, 0, 1), uy = clamp((cy - rect.y) / rect.h, 0, 1);
    const px = view.x + ux / view.z, py = view.y + uy / view.z;
    view.z = clamp(view.z * f, 1, ZMAX);
    view.x = px - ux / view.z;
    view.y = py - uy / view.z;
    clampView();
  }
  // base-cell coords (cell centre at x + 0.5) ↔ CSS px
  const toScr = (x, y) => [rect.x + ((x + 0.5) / GW - view.x) * view.z * rect.w, rect.y + ((y + 0.5) / GH - view.y) * view.z * rect.h];
  const toCell = (sx, sy) => [((sx - rect.x) / rect.w / view.z + view.x) * GW - 0.5, ((sy - rect.y) / rect.h / view.z + view.y) * GH - 0.5];
  const inRect = (sx, sy) => sx >= rect.x && sy >= rect.y && sx <= rect.x + rect.w && sy <= rect.y + rect.h;

  function initPanZoom() {
    const ptrs = new Map();
    let pinch = 0, drag = null, downAt = null, moved = 0;
    cv2.style.cursor = 'grab';
    cv2.addEventListener('pointerdown', (e) => {
      if (e.button === 2) return;
      cv2.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      downAt = [e.clientX, e.clientY];
      moved = 0;
      drag = null;
      if (ptrs.size === 1 && editOn()) {
        const hit = hitPlace(e.clientX, e.clientY);
        if (hit) { drag = { p: hit, ox: e.clientX, oy: e.clientY, px: hit.x, py: hit.y }; selPlace = hit; needDraw = true; }
      }
      cv2.style.cursor = drag ? 'move' : 'grabbing';
      if (ptrs.size === 2) { drag = null; const [a, b] = [...ptrs.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); }
    });
    cv2.addEventListener('pointermove', (e) => {
      if (!ptrs.has(e.pointerId)) { hover(e); return; }
      const prev = ptrs.get(e.pointerId);
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      moved = Math.max(moved, Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]));
      if (drag) {
        if (moved < 3) return;
        // position adjustment: move the label anchor with the pointer (in map cells)
        drag.p.x = clamp(drag.px + ((e.clientX - drag.ox) / rect.w / view.z) * GW, 0, GW - 1);
        drag.p.y = clamp(drag.py + ((e.clientY - drag.oy) / rect.h / view.z) * GH, 0, GH - 1);
        placesVer++;
        needDraw = true;
        return;
      }
      if (ptrs.size === 1) {
        view.x -= (e.clientX - prev[0]) / rect.w / view.z;
        view.y -= (e.clientY - prev[1]) / rect.h / view.z;
        clampView();
      } else if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch > 0) zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, d / pinch);
        pinch = d;
      }
    });
    const up = (e) => {
      if (!ptrs.has(e.pointerId)) return;
      ptrs.delete(e.pointerId);
      pinch = 0;
      if (!ptrs.size) cv2.style.cursor = editOn() ? 'crosshair' : 'grab';
      if (e.type !== 'pointerup' || !editOn() || moved >= 4) { drag = null; return; }
      if (drag) openEditor(drag.p, e.clientX, e.clientY); // click on a label → rename / delete
      else if (inRect(e.clientX, e.clientY)) { // click on the map → add a new place name here
        const [x, y] = toCell(e.clientX, e.clientY);
        openEditor(null, e.clientX, e.clientY, clamp(x, 0, GW - 1), clamp(y, 0, GH - 1));
      }
      drag = null;
    };
    cv2.addEventListener('pointerup', up);
    cv2.addEventListener('pointercancel', up);
    cv2.addEventListener('pointerleave', () => { infoEl.style.display = 'none'; });
    cv2.addEventListener('wheel', (e) => {
      e.preventDefault();
      closeEditor();
      zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016)));
    }, { passive: false });
    cv2.addEventListener('dblclick', (e) => { if (!editOn()) resetView(); e.preventDefault(); });
  }

  const editOn = () => st.edit && !isHex();
  function showStyle() {
    const vox = st.style === 'hex';
    cv2.style.display = vox ? 'none' : 'block';
    glcv.style.display = vox ? 'block' : 'none';
    if (hud) hud.style.display = vox ? '' : 'none';
    cv2.style.cursor = editOn() ? 'crosshair' : 'grab';
    hintEl.style.display = editOn() ? '' : 'none';
    if (!isAer()) infoEl.style.display = 'none';
    needDraw = true;
  }
  const baseKey = () => (isOld() ? 'old_' + st.abstr : isAer() ? 'aerial' + mi() : 'hex');
  const ovKey = () => 'ov_' + st.overlay + (st.overlay === 'elev' || st.overlay === 'tect' ? '' : '_' + mi()); // static layers: one bake
  const OV_RASTER = { elev: 1, temp: 1, precip: 1, ai: 1, biome: 1, wind: 1, current: 1, tect: 1 };
  function ensureStyle() {
    if (!D) return;
    const key = baseKey();
    if (isOld() && !cache[key]) cache[key] = bakeOld(null);
    else if (isAer()) {
      if (!cache[key]) {
        if (!TX) TX = makeTextures(D.seed);
        const cv = Lab.canvas(Math.round(GW * k), Math.round(GH * k));
        const shown = Object.keys(cache).some((q) => q.startsWith('aerial'));
        if (!shown) {
          const g = renderAerialGen(D, S.appearance(D, mi()), cv, 0, 0, GW, GH, false);
          while (!g.next().done);
          cache[key] = cv;
        } else if (!bjob || bjob.key !== key) {
          // another month is already on screen: bake this one in slices across frames (UI stays live)
          const g = (function* () { const app = S.appearance(D, mi()); yield; yield* renderAerialGen(D, app, cv, 0, 0, GW, GH, false, true); cache[key] = cv; })();
          bjob = { key, g };
        }
      }
      if (st.overlay !== 'none' && OV_RASTER[st.overlay] && !cache[ovKey()]) cache[ovKey()] = dataImage(D, st.overlay, mi());
    } else if (isHex() && voxDirty) buildHex();
    trimCache();
  }
  // bounded bake cache: keep the most recent bakes (insertion order), never the ones on screen or the fallback
  const CACHE_MAX = 20;
  function trimCache() {
    const keys = Object.keys(cache);
    let extra = keys.length - CACHE_MAX;
    if (extra <= 0) return;
    const keep = new Set([baseKey(), ovKey(), lastAer]);
    for (const q of keys) {
      if (extra <= 0) break;
      if (!keep.has(q)) { delete cache[q]; extra--; }
    }
  }

  /* ======================= sliced jobs + viewport detail re-simulation (aerial) ======================= */
  let job = null, detTimer = 0, det = null, detStatus = '', bjob = null, lastAer = null;
  function runBase(budget) {
    if (!bjob) return false;
    const t0 = performance.now();
    try {
      while (performance.now() - t0 < budget) {
        if (bjob.g.next().done) { bjob = null; needDraw = true; scheduleDetail(0); if (st.overlay !== 'none') ensureStyle(); break; }
      }
    } catch (err) { console.error(err); bjob = null; }
    return true;
  }
  function runJob(budget) {
    if (!job) return;
    const t0 = performance.now();
    try {
      while (performance.now() - t0 < budget) {
        const r = job.next();
        if (r.done) { job = null; break; }
      }
    } catch (err) { console.error(err); job = null; detStatus = ''; }
    needDraw = true;
  }
  function cancelDetail() { clearTimeout(detTimer); job = null; det = null; detStatus = ''; }
  function scheduleDetail(delay) {
    clearTimeout(detTimer);
    if (!isAer()) return;
    detTimer = setTimeout(startDetail, delay === undefined ? 260 : delay);
  }
  // the region the screen shows, with a margin, on a fine grid of roughly constant size (cost ∝ screen, not zoom)
  function wantedRegion() {
    if (!D || view.z < 1.5) return null;
    const vw = GW / view.z, vh = GH / view.z, mx = vw * 0.12, my = vh * 0.12;
    const rx0 = clamp(view.x * GW - mx, 0, GW), ry0 = clamp(view.y * GH - my, 0, GH);
    const rx1 = clamp(view.x * GW + vw + mx, 0, GW), ry1 = clamp(view.y * GH + vh + my, 0, GH);
    const fw = Math.round(clamp((rx1 - rx0) * view.z * 1.15, 64, 460));
    const fh = Math.max(8, Math.round((fw * (ry1 - ry0)) / (rx1 - rx0)));
    return { rx0, ry0, rw: rx1 - rx0, rh: ry1 - ry0, fw, fh, z: view.z };
  }
  const covers = (d, r) => d && d.z >= r.z * 0.85 && d.z <= r.z * 1.6 && d.rx0 <= r.rx0 + 0.5 && d.ry0 <= r.ry0 + 0.5 && d.rx0 + d.rw >= r.rx0 + r.rw - 0.5 && d.ry0 + d.rh >= r.ry0 + r.rh - 0.5;
  function startDetail() {
    if (!D || !isAer()) return;
    if (!cache[baseKey()]) { scheduleDetail(150); return; } // base bake still pending (Lab.busy)
    const r = wantedRegion();
    if (!r) { if (det) { det = null; needDraw = true; } job = null; detStatus = ''; return; }
    const reuse = det && covers(det, { ...r, rx0: view.x * GW, ry0: view.y * GH, rw: GW / view.z, rh: GH / view.z });
    const key = baseKey(), okey = st.overlay !== 'none' && OV_RASTER[st.overlay] ? ovKey() : null;
    if (reuse && det.imgs[key] && det.imgs[key].done && (!okey || det.imgs[okey])) return;
    job = (function* () {
      if (!reuse) {
        const nd = { ...r, FS: null, imgs: {}, app: {} };
        detStatus = 'SIMULATING';
        nd.FS = yield* S.detailGen(D, r.rx0, r.ry0, r.rw, r.rh, r.fw, r.fh);
        det = nd;
      }
      if (!det.imgs[key] || !det.imgs[key].done) yield* bakeDetail(det, key);
      if (okey && !det.imgs[okey]) { yield; det.imgs[okey] = { cv: dataImage(det.FS, st.overlay, mi()), done: true }; }
      detStatus = '';
    })();
  }
  function* bakeDetail(d, key) {
    const FS = d.FS;
    detStatus = 'BAKING';
    // output covers the region at about screen resolution (capped)
    const pxPerCell = (rect.w * dpr * view.z) / GW;
    const q = Math.min(1, 1700 / (rect.w * dpr));
    const ow = Math.max(16, Math.round(d.rw * pxPerCell * q)), oh = Math.max(16, Math.round(d.rh * pxPerCell * q));
    const cv = Lab.canvas(ow, oh);
    const rec = { cv, done: false };
    d.imgs[key] = rec;
    if (!d.app[mi()]) d.app[mi()] = S.appearance(FS, mi());
    yield;
    if (!TX) TX = makeTextures(D.seed);
    yield* renderAerialGen(FS, d.app[mi()], cv, d.rx0, d.ry0, d.rw, d.rh, true);
    rec.done = true;
  }
  // draw a baked image covering base region (rx0, ry0, rw, rh) through the current view
  function blitRegion(img, rx0, ry0, rw, rh, alpha) {
    const sx = rect.x + (rx0 / GW - view.x) * view.z * rect.w, sy = rect.y + (ry0 / GH - view.y) * view.z * rect.h;
    const sw = (rw / GW) * view.z * rect.w, sh = (rh / GH) * view.z * rect.h;
    c2.save();
    c2.beginPath();
    c2.rect(rect.x * dpr, rect.y * dpr, rect.w * dpr, rect.h * dpr);
    c2.clip();
    if (alpha !== undefined) c2.globalAlpha = alpha;
    c2.drawImage(img, sx * dpr, sy * dpr, sw * dpr, sh * dpr);
    c2.restore();
  }
  function blitView(img, alpha) {
    const sw = img.width / view.z, sh = img.height / view.z;
    if (alpha !== undefined) c2.globalAlpha = alpha;
    c2.drawImage(img, view.x * img.width, view.y * img.height, sw, sh, rect.x * dpr, rect.y * dpr, rect.w * dpr, rect.h * dpr);
    c2.globalAlpha = 1;
  }

  /* ======================= 2D frame composition ======================= */
  function draw2D(target, noTop) {
    let key = baseKey();
    let base = cache[key];
    if (!base && isAer() && lastAer && cache[lastAer]) { key = lastAer; base = cache[key]; } // previous month while the new one bakes
    if (!base) return;
    if (isAer()) lastAer = key;
    needDraw = false;
    const c = target || c2;
    const prev = c2;
    c2 = c;
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (isOld()) {
      const g = c.createRadialGradient(cv2.width / 2, cv2.height / 2, 0, cv2.width / 2, cv2.height / 2, Math.hypot(cv2.width, cv2.height) / 2);
      g.addColorStop(0, '#2a1d14');
      g.addColorStop(1, '#0d0906');
      c.fillStyle = g;
    } else c.fillStyle = '#07090c';
    c.fillRect(0, 0, cv2.width, cv2.height);
    if (isOld()) {
      c.shadowColor = 'rgba(0,0,0,0.6)'; c.shadowBlur = 24 * dpr; c.shadowOffsetY = 6 * dpr;
      c.fillStyle = '#000';
      c.fillRect(rect.x * dpr, rect.y * dpr, rect.w * dpr, rect.h * dpr);
      c.shadowColor = 'transparent';
    }
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    blitView(base);
    let FS = D;
    if (isAer()) {
      const dimg = det && det.imgs[key];
      if (dimg) blitRegion(dimg.cv, det.rx0, det.ry0, det.rw, det.rh);
      if (det && det.FS && dimg) FS = det.FS;
      if (st.overlay !== 'none') {
        const ov = cache[ovKey()];
        if (ov) blitView(ov, st.ovAlpha);
        const dov = det && det.imgs[ovKey()];
        if (dov) blitRegion(dov.cv, det.rx0, det.ry0, det.rw, det.rh, st.ovAlpha);
        overlayVectors(FS);
      }
      tacticalHud();
    } else if (isOld() && oldHi && oldHi.key === key && oldHi.z > view.z * 0.7 && oldHi.z < view.z * 1.5) blitRegion(oldHi.cv, oldHi.rx0, oldHi.ry0, oldHi.rw, oldHi.rh);
    if (!noTop) {
      drawPlaces();
      if (isAer() && st.overlay !== 'none') drawLegend();
      scaleBadge();
    }
    c.strokeStyle = isOld() ? 'rgba(0,0,0,0)' : 'rgba(240,236,224,0.25)';
    c.lineWidth = 1;
    c.strokeRect(rect.x * dpr + 0.5, rect.y * dpr + 0.5, rect.w * dpr - 1, rect.h * dpr - 1);
    c2 = prev;
  }
  function scaleBadge() {
    const c = c2, f = 11 * dpr;
    c.font = `${f}px ui-monospace,Menlo,monospace`;
    let status = '';
    if (bjob) status = ' · 季節を再ベイク中…';
    else if (job) status = detStatus === 'SIMULATING' ? ' · 細密グリッド再計算中…' : detStatus === 'OLDHI' ? ' · 高精細再描画中…' : ' · 再ベイク中…';
    else if (isAer() && det && view.z >= 1.5 && det.FS) status = ` · 細密 ${(det.FS.cs * D.km * 1000).toFixed(0)} m/格子`;
    else if (isOld() && oldHi && oldHi.z > view.z * 0.7 && oldHi.z < view.z * 1.5) status = ' · 高精細';
    const t = `縮尺 ${fmtScale()} · ×${view.z.toFixed(1)} · ${MJP[mi()]} · 図幅 ${D.Lx} km${status}`;
    const tw = c.measureText(t).width;
    c.fillStyle = 'rgba(0,0,0,0.55)';
    c.fillRect((rect.x + 8) * dpr, (rect.y + 8) * dpr, tw + 12 * dpr, 18 * dpr);
    c.fillStyle = job ? 'rgba(255,214,120,0.95)' : 'rgba(255,255,255,0.88)';
    c.fillText(t, (rect.x + 8) * dpr + 6 * dpr, (rect.y + 8) * dpr + 13 * dpr);
  }

  /* ======================= AERIAL — satellite image of the simulated surface ======================= */
  let TX = null;
  function makeTextures(seed) {
    const S = 256, n = Lab.Noise(seed + 3), n2 = Lab.Noise(seed + 4), r = Lab.RNG(seed + 5);
    const mid = new Float32Array(S * S), grain = new Float32Array(S * S), strata = new Float32Array(S * S), crack = new Float32Array(S * S);
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const i = y * S + x;
        mid[i] = n.fbmp(x / 32, y / 32, 8, 8, 4);
        grain[i] = n2.fbmp(x / 4, y / 4, 64, 64, 2) * 0.6 + (r() - 0.5) * 0.7;
        const w = n.fbmp(x / 64 + 3, y / 64, 4, 4, 2);
        strata[i] = Math.sin(((y / S) * 20 + (x / S) * 4 + w * 2.5) * Math.PI * 2);
        crack[i] = smooth(0.955, 0.995, 1 - Math.abs(n2.n2p(x / 7.11, y / 7.11, 36, 36))) * (0.5 + 0.5 * smooth(-0.2, 0.3, n.n2p(x / 32 + 5, y / 32, 8, 8)));
      }
    // dense tree-crown texture: thousands of small lit/shaded crowns stamped on a dark understorey
    const cc = Lab.canvas(S, S), c = cc.getContext('2d');
    c.fillStyle = '#0b0b0b';
    c.fillRect(0, 0, S, S);
    for (let i = 0; i < 5200; i++) {
      const x = r() * S, y = r() * S, rad = r.range(1.2, 3.1), v = r.range(0.45, 1);
      for (const ox of [-S, 0, S])
        for (const oy of [-S, 0, S]) {
          const X = x + ox, Y = y + oy;
          if (X < -4 || X > S + 4 || Y < -4 || Y > S + 4) continue;
          const g = c.createRadialGradient(X - rad * 0.4, Y - rad * 0.4, 0, X, Y, rad);
          g.addColorStop(0, `rgba(255,255,255,${v})`);
          g.addColorStop(0.65, `rgba(140,140,140,${v})`);
          g.addColorStop(1, 'rgba(30,30,30,0.85)');
          c.fillStyle = g;
          c.beginPath();
          c.arc(X, Y, rad, 0, 6.2832);
          c.fill();
        }
    }
    const d = c.getImageData(0, 0, S, S).data, canopy = new Float32Array(S * S);
    for (let i = 0; i < S * S; i++) canopy[i] = d[i * 4] / 255;
    return { mid, grain, strata, crack, canopy };
  }
  // Renders field set FS (base or detail) into cv. Colours come from the seasonal appearance channels
  // (biome mix × phenology × snow), detail from tiling noise textures, light from the relief gradient.
  /* ---- river geometry shared by the aerial & old-map renderers: coast clipping, estuaries, deltas ---- */
  // elevation at base-cell coords (x, y) on the grid being drawn (detail grid where it covers the point)
  function riverZ(FS) {
    if (!FS.detail) return (x, y) => S.samp(D.H, GW, GH, x, y);
    return (x, y) => {
      const fx = (x + 0.5 - FS.x0) / FS.cs - 0.5, fy = (y + 0.5 - FS.y0) / FS.cs - 0.5;
      return fx >= 0 && fy >= 0 && fx <= FS.w - 1 && fy <= FS.h - 1 ? S.samp(FS.H, FS.w, FS.h, fx, fy) : S.samp(D.H, GW, GH, x, y);
    };
  }
  const runCache = new WeakMap();
  // Split every river into on-land runs. A run ends EXACTLY at the z ≤ 0 crossing (sub-sampled at the grid
  // resolution + bisection), so no channel is ever drawn over open water. Runs that reach the sea get either an
  // estuary flare (funnel: width ∝ exp(−d / Lc), Savenije 2005) or, where the delta field says sediment builds
  // out, a fan of braided distributaries; the water colour blends toward the shallows over the last stretch.
  function riverRuns(FS, zAt, rx0, ry0, rw, rh) {
    const ck = FS.detail ? FS : D;
    let cached = runCache.get(ck);
    if (cached && cached.rx0 <= rx0 && cached.ry0 <= ry0 && cached.rx1 >= rx0 + rw && cached.ry1 >= ry0 + rh) return cached.runs;
    if (!D.maxOrder) { let m = 1; for (const r of D.rivers) for (const p of r) if (p[3] > m) m = p[3]; D.maxOrder = m; }
    const TH = 0.0005, step = FS.detail ? Math.max(0.08, FS.cs * 0.8) : 0.45;
    const mx = 6, X0 = rx0 - mx, Y0 = ry0 - mx, X1 = rx0 + rw + mx, Y1 = ry0 + rh + mx;
    const kmU = D.km * 1000; // metres per base cell
    const runs = [];
    for (const r of D.rivers) {
      if (!r._bb) { let a = 1e9, b = 1e9, cc = -1e9, d = -1e9; for (const p of r) { if (p[0] < a) a = p[0]; if (p[0] > cc) cc = p[0]; if (p[1] < b) b = p[1]; if (p[1] > d) d = p[1]; } r._bb = [a, b, cc, d]; }
      const bb = r._bb;
      if (bb[2] < X0 - 30 || bb[0] > X1 + 30 || bb[3] < Y0 - 30 || bb[1] > Y1 + 30) continue; // (margin: flares / deltas)
      let cur = zAt(r[0][0], r[0][1]) > TH ? { pts: [r[0].slice(0, 5)] } : null;
      for (let i = 1; i < r.length; i++) {
        const a = r[i - 1], b = r[i];
        if (!cur) { if (zAt(b[0], b[1]) > TH) cur = { pts: [b.slice(0, 5)] }; continue; }
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]), ns = Math.min(24, Math.max(1, Math.ceil(L / step)));
        let hit = -1;
        for (let k = 1; k <= ns; k++) {
          const t = k / ns;
          if (zAt(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t) <= TH) { hit = k; break; }
        }
        if (hit < 0) { cur.pts.push(b.slice(0, 5)); continue; }
        let lo = (hit - 1) / ns, hi = hit / ns;
        for (let q = 0; q < 6; q++) { const m = (lo + hi) / 2; if (zAt(a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m) > TH) lo = m; else hi = m; }
        const ex = a[0] + (b[0] - a[0]) * lo, ey = a[1] + (b[1] - a[1]) * lo;
        cur.pts.push([ex, ey, b[2], b[3], b[4] || 0]);
        if (r.ce) cur.tail = r.ce[i] + Math.hypot(b[0] - ex, b[1] - ey); // channel length still to the true mouth
        const ci = clamp(Math.round(a[1] + (b[1] - a[1]) * hi), 0, GH - 1) * GW + clamp(Math.round(a[0] + (b[0] - a[0]) * hi), 0, GW - 1);
        cur.sea = !D.lake[ci];
        if (cur.pts.length > 1) runs.push(cur);
        cur = null;
      }
      if (cur && cur.pts.length > 1) {
        // the traced river reached its mouth cell without a crossing on this grid: does it end at the sea?
        const e = cur.pts[cur.pts.length - 1];
        cur.sea = zAt(e[0] + (e[0] - cur.pts[cur.pts.length - 2][0]) * 2, e[1] + (e[1] - cur.pts[cur.pts.length - 2][1]) * 2) <= TH && r[r.length - 1][3] > 0;
        runs.push(cur);
      }
    }
    for (const run of runs) if (run.sea) mouthShape(run, zAt, kmU, TH);
    runCache.set(ck, { rx0: X0, ry0: Y0, rx1: X1, ry1: Y1, runs });
    return runs;
  }
  function mouthShape(run, zAt, kmU, TH) {
    const p = run.pts, n = p.length, e = p[n - 1];
    const Wm = e[2], o = e[3];
    if (o < 2 && Wm < 25) return;
    const dl = new Float32Array(n);
    dl[n - 1] = (run.tail || 0) * kmU; // measured from the river's real mouth (estuary carved in the detail grid)
    for (let i = n - 2; i >= 0; i--) dl[i] = dl[i + 1] + Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]) * kmU;
    // a DeltaRCM delta at this mouth? (its distributary network is drawn from the simulation, not here)
    const isDelta = (D.deltas || []).some((d) => Math.hypot(d.mx - e[0], d.my - e[1]) < 4);
    const Le = Math.max(6000, 25 * Wm); // estuary convergence length (m)
    run.flare = new Float32Array(n).fill(1);
    run.mix = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      // Savenije (2005): W(x) = W_r + (W_m − W_r)·exp(−x / L_b), W_m ≈ 2.9 W_r (the same funnel is carved into the bed)
      run.flare[i] = 1 + (isDelta ? 0.25 : 1.9) * Math.exp(-dl[i] / (Le * 0.3));
      run.mix[i] = 0.75 * smooth(Le * 1.3, 0, dl[i]);
    }
  }
  // local-frame helpers: braid reach (axis + normals, cells across) and delta grid (origin, axis) → base coords
  function drawBraids(c, X, Y, mpx, pc, cold, winter) {
    for (const B of D.braids || []) {
      const cpx = B.c * pc; // px per local cell
      if (B.Bw * pc < 3) continue; // narrower than a few pixels: the single channel line already shows it
      const { ax, ay, nx, ny, NX, NY, wet } = B;
      const P = (x, y) => { const o = (x - NX / 2) * B.c; return [X(ax[y] + nx[y] * o), Y(ay[y] + ny[y] * o)]; };
      // braid plain: bare gravel / sand between the threads (vegetated only at the margins)
      c.lineCap = 'round';
      c.beginPath();
      for (let y = 0; y < NY; y++) { const xx = X(ax[y]), yy = Y(ay[y]); y ? c.lineTo(xx, yy) : c.moveTo(xx, yy); }
      c.strokeStyle = 'rgba(120,124,96,0.35)'; c.lineWidth = B.Bw * pc * 1.08; c.stroke();
      c.strokeStyle = 'rgba(158,150,124,0.9)'; c.lineWidth = B.Bw * pc * 0.86; c.stroke();
      if (cpx < 0.3) continue;
      const ice = winter && cold(ax[0], ay[0]);
      for (const lv of [1, 2]) {
        c.fillStyle = ice ? 'rgba(176,194,206,0.9)' : lv === 2 ? 'rgb(24,42,50)' : 'rgba(46,66,70,0.75)';
        c.beginPath();
        for (let y = 0; y < NY - 1; y++)
          for (let x = 0; x < NX; x++) {
            if (wet[y * NX + x] < lv) continue;
            const a = P(x - 0.55, y), b = P(x + 0.55, y), d2 = P(x + 0.55, y + 1), e = P(x - 0.55, y + 1);
            c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.lineTo(d2[0], d2[1]); c.lineTo(e[0], e[1]); c.closePath();
          }
        c.fill();
      }
    }
  }
  function drawDeltas(c, X, Y, mpx, pc, zAt, rgb, SHAL) {
    for (const Dl of D.deltas || []) {
      const { mx, my, dx, dy, cu, NG, IV0, land, links, W } = Dl;
      const px = -dy, py = dx;
      const cpx = cu * pc;
      if (cpx < 0.35) continue;
      // fixed sub-cell offset per local cell (≤ 0.3 cell) so neither lobes nor channels look grid-aligned
      const jx = (u, v) => (hash2(u * 7 + 3, v * 13 + 1) - 0.5) * 0.6, jy = (u, v) => (hash2(u * 11 + 5, v * 3 + 9) - 0.5) * 0.6;
      const BX = (u, v) => mx + dx * (v - IV0) * cu + px * (u - NG / 2) * cu, BY = (u, v) => my + dy * (v - IV0) * cu + py * (u - NG / 2) * cu;
      const PJ = (u, v) => { const uu = u + jx(u, v), vv = v + jy(u, v); return [X(BX(uu, vv)), Y(BY(uu, vv))]; };
      // new land of the lobes (beyond the base shoreline) and submerged mouth bars, as overlapping discs
      for (const [lv, col, rr] of [[1, 'rgba(150,146,112,0.35)', 0.8], [2, 'rgba(86,98,62,0.95)', 0.78]]) {
        c.fillStyle = col;
        c.beginPath();
        for (let v = IV0; v < NG; v++)
          for (let u = 0; u < NG; u++) {
            if (land[v * NG + u] !== lv) continue;
            if (lv === 2 && zAt(BX(u, v), BY(u, v)) > 0.0005) continue; // already land on the drawn relief
            const [qx, qy] = PJ(u, v), r = Math.max(0.6, cpx * rr);
            c.moveTo(qx + r, qy); c.arc(qx, qy, r, 0, Math.PI * 2);
          }
        c.fill();
      }
      // distributary links (share f of the parcels → width W·√f), sandy levees under the water
      c.lineCap = c.lineJoin = 'round';
      for (const pass of [0, 1]) {
        for (let k = 0; k < links.length; k += 5) {
          const f = links[k + 4], w = Math.max(0.5, W * Math.sqrt(f) * mpx);
          const a = PJ(links[k], links[k + 1]), b = PJ(links[k + 2], links[k + 3]);
          c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]);
          if (pass === 0) { c.strokeStyle = 'rgba(160,150,112,0.5)'; c.lineWidth = w + Math.min(6, 1 + w * 0.6); }
          else { c.strokeStyle = rgb(SHAL, 0.25 + 0.4 * (1 - f)); c.lineWidth = w; }
          c.stroke();
        }
      }
    }
  }
  function* renderAerialGen(FS, app, cv, rx0, ry0, rw, rh, isDetail, sliced) {
    const c = cv.getContext('2d'), MW = cv.width, MH = cv.height;
    const fw = FS.w, fh = FS.h, sxF = fw / MW, syF = fh / MH;
    const Ll = Math.hypot(-0.5, -0.62, 0.6), lx = -0.5 / Ll, ly = -0.62 / Ll, lz = 0.6 / Ll;
    const Z = 20;
    const MUD = [62, 58, 42], SAND = [150, 138, 106], SNOW = [222, 226, 232], SALT = [214, 208, 192], LAKE = [26, 46, 58], ICEW = [178, 196, 208];
    const DEEP = [10, 19, 30], MIDW = [16, 30, 44], SHAL = [32, 50, 56], COAST = [52, 68, 64], SEAICE = [196, 206, 214];
    const AU1 = [158, 50, 28], AU2 = [196, 112, 36], AU3 = [204, 166, 58];
    const ROOF = [[118, 114, 108], [128, 102, 88], [146, 140, 130], [94, 94, 98], [160, 154, 142]];
    const FIELD = [[92, 100, 62], [132, 120, 82], [108, 94, 70], [86, 98, 60], [142, 132, 94]];
    const FIELDW = [[150, 146, 128], [140, 128, 104], [128, 118, 98]];
    const { mid, grain, strata, crack, canopy } = TX;
    const cities = D.cities, ms = mi() < 12 ? MSEASON[mi()] : -1, winter = ms === 3, autumn = ms === 2;
    const LG = FS.lagF, BE = FS.detail ? FS.beach : FS._beB || (FS._beB = S.blur(Float32Array.from(FS.beach, (v) => v * 2.2), FS.w, FS.h, 1, 1)), SD = FS.sand, CL = FS.cliff, FA = FS.fan;
    const LAG = [34, 64, 62], GRAV = [148, 138, 118], CLIFF = [96, 90, 84], DUNE = [178, 164, 122], LEVEE = [138, 136, 96], BSW = [46, 60, 44];
    const DU = FS.dune, LV = FS.levee, TE = FS.terF, BS = FS.bswF;
    // real-size urban fabric: farm plots ≈ 420 × 260 m, city blocks ≈ 120 × 90 m (base-cell units); below ~3 px
    // a pattern would alias into a block grid, so it fades into its average colour instead
    const mPerPx = (rw / MW) * D.km * 1000, cellM = D.km * 1000;
    const FLx = 420 / cellM, FLy = 260 / cellM, BKx = 120 / cellM, BKy = 90 / cellM;
    const farmLod = smooth(2.5, 5, 260 / mPerPx), urbLod = smooth(2.5, 5, 90 / mPerPx);
    const FAVG = (winter || autumn ? FIELDW : FIELD).reduce((a, c) => [a[0] + c[0], a[1] + c[1], a[2] + c[2]], [0, 0, 0]).map((v) => v / (winter || autumn ? FIELDW : FIELD).length);
    const Hh = FS.H, GXa = FS.GX, GYa = FS.GY, LK = FS.lakeF, SA = FS.saltF, Ua = FS.U, LDa = FS.LD, WDa = FS.WD;
    const csB = rw / fw; // base cells per FS cell
    const bw = isDetail ? Math.max(0.07, csB * 1.6) : 1; // beach width (base cells)
    const img = c.createImageData(MW, MH), d = img.data;
    const col = [0, 0, 0];
    const mc = (b0, b1, b2, t) => { col[0] += (b0 - col[0]) * t; col[1] += (b1 - col[1]) * t; col[2] += (b2 - col[2]) * t; };
    const ROWS = 12;
    for (let py0 = 0; py0 < MH; py0 += ROWS) {
      const py1 = Math.min(MH, py0 + ROWS);
      for (let py = py0; py < py1; py++) {
        const fyc = clamp((py + 0.5) * syF - 0.5, 0, fh - 1.001);
        const y0 = fyc | 0, fy = fyc - y0;
        const rb = (py & 255) << 8, rb2 = ((py + 97) & 255) << 8, rU = ((py - 1) & 255) << 8, rD = ((py + 1) & 255) << 8;
        const gyBase = ry0 + fyc * csB; // base-cell y (for city frames)
        for (let px = 0; px < MW; px++) {
          const fxc = clamp((px + 0.5) * sxF - 0.5, 0, fw - 1.001);
          const x0 = fxc | 0, fx = fxc - x0, i = y0 * fw + x0;
          const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
          const bl = (g) => g[i] * w00 + g[i + 1] * w10 + g[i + fw] * w01 + g[i + fw + 1] * w11;
          const ia = i * STRIDE, ib = ia + STRIDE, ic = ia + fw * STRIDE, id = ic + STRIDE;
          const ap = (ch) => app[ia + ch] * w00 + app[ib + ch] * w10 + app[ic + ch] * w01 + app[id + ch] * w11;
          const h = bl(Hh), lk = bl(LK);
          const ti = rb | (px & 255);
          const m1 = mid[rb2 | ((px + 41) & 255)], gr = grain[ti];
          let r, g, b;
          if (h > 0 && lk < 0.5) {
            col[0] = ap(0); col[1] = ap(1); col[2] = ap(2);
            const wF = ap(3), wD = ap(4), wR = ap(5), wS = ap(6), wW = ap(7), wAu = ap(8);
            const gxv = bl(GXa), gyv = bl(GYa);
            const tone = 0.9 + gr * 0.12 + m1 * 0.05;
            col[0] *= tone; col[1] *= tone; col[2] *= tone;
            let cn = 0;
            // forests: dense crowns; autumn deciduous crowns get individual red / orange / yellow
            if (wF > 0.02) {
              cn = canopy[ti] * 0.8 + canopy[rb2 | ((px * 2 + 7) & 255)] * 0.2;
              const f = 0.4 + 0.88 * cn, t = Math.min(1, wF);
              let fr = col[0] * f, fg = col[1] * f, fb = col[2] * f;
              if (wAu > 0.02) {
                const v = canopy[rb2 | ((px + 131) & 255)] + m1 * 0.6, a = clamp(wAu / Math.max(wF, 0.05), 0, 1);
                const A = v < 0.32 ? AU1 : v < 0.7 ? AU2 : AU3;
                fr += (A[0] * f - fr) * a; fg += (A[1] * f - fg) * a; fb += (A[2] * f - fb) * a;
              }
              col[0] += (fr - col[0]) * t; col[1] += (fg - col[1]) * t; col[2] += (fb - col[2]) * t;
            }
            // deserts: dune ripples, dry strata, cracked pans
            if (wD > 0.02) {
              const rip = Math.sin(px * 0.55 + py * 0.22 + m1 * 14) * 0.5 + 0.5;
              const f = (0.9 + rip * 0.12 + (strata[ti] * 0.5 + 0.5) * 0.06) * (1 - crack[ti] * 0.16), t = Math.min(1, wD);
              col[0] *= 1 + (f - 1) * t; col[1] *= 1 + (f - 1) * t; col[2] *= 1 + (f - 1) * t;
            }
            // rock faces: strata + cracks
            if (wR > 0.02) {
              const f = (0.74 + 0.42 * (strata[ti] * 0.5 + 0.5)) * (1 - crack[ti] * 0.3), t = Math.min(1, wR);
              col[0] *= 1 + (f - 1) * t; col[1] *= 1 + (f - 1) * t; col[2] *= 1 + (f - 1) * t;
            }
            // wetland pools
            if (wW > 0.05) {
              mc(MUD[0], MUD[1], MUD[2], smooth(0.1, 0.6, wW) * 0.45);
              mc(24, 34, 36, smooth(0.25, 0.45, m1 + gr * 0.18 + wW * 0.3) * smooth(0.3, 0.7, wW) * (winter ? 0.2 : 1));
            }
            // farmland & towns around the settlements
            const u = bl(Ua) + m1 * 0.1, ct = cities[FS.CI[i]];
            if (u > 0.05 && ct) {
              const gxB = rx0 + fxc * csB, ca = Math.cos(ct.ang), sa = Math.sin(ct.ang);
              const rx = (gxB - ct.x) * ca + (gyBase - ct.y) * sa, ry = -(gxB - ct.x) * sa + (gyBase - ct.y) * ca;
              const farm = smooth(0.05, 0.12, u) * (1 - smooth(0.3, 0.42, u)) * (1 - Math.min(1, wF)) * (1 - wS);
              if (farm > 0.01) {
                const fxp = Math.floor(rx / FLx), fyp = Math.floor(ry / FLy);
                const fc = winter || autumn ? FIELDW[(hash2(fxp, fyp) * FIELDW.length) | 0] : FIELD[(hash2(fxp, fyp) * FIELD.length) | 0];
                const edge = Math.min(rx / FLx - fxp, ry / FLy - fyp) < 0.07 ? 0.78 : 1 + gr * 0.06;
                const e2 = 1 + (edge - 1) * farmLod;
                mc((FAVG[0] + (fc[0] - FAVG[0]) * farmLod) * e2, (FAVG[1] + (fc[1] - FAVG[1]) * farmLod) * e2, (FAVG[2] + (fc[2] - FAVG[2]) * farmLod) * e2, farm * 0.9);
              }
              const urb = smooth(0.3, 0.48, u);
              if (urb > 0.01) {
                const bx = rx / BKx, by = ry / BKy, fbx = bx - Math.floor(bx), fby = by - Math.floor(by);
                const hb = hash2(Math.floor(bx), Math.floor(by));
                let u0, u1, u2;
                if (fbx < 0.15 || fby < 0.13) { u0 = 146; u1 = 142; u2 = 134; }
                else if (hb < 0.06) { u0 = 70; u1 = 80; u2 = 56; }
                else {
                  const rf = ROOF[((hb * 97) | 0) % ROOF.length], sub = 0.8 + 0.32 * hash2(Math.floor(bx * 3), Math.floor(by * 3) + 7);
                  u0 = rf[0] * sub; u1 = rf[1] * sub; u2 = rf[2] * sub;
                }
                mc(128 + (u0 - 128) * urbLod, 122 + (u1 - 122) * urbLod, 114 + (u2 - 114) * urbLod, urb);
              }
            }
            // snow cover (seasonal snow line + perennial snow); conifer crowns poke through
            if (wS > 0.02) {
              const sn = smooth(0.3, 0.7, wS + m1 * 0.22 + gr * 0.04) * (1 - 0.45 * Math.min(1, wF) * (1 - cn));
              const v = 0.93 + gr * 0.06;
              mc(SNOW[0] * v, SNOW[1] * v, SNOW[2] * v, sn);
            }
            const ldv = bl(LDa), sdv = bl(SD), fav = bl(FA), clv = bl(CL);
            if (fav > 0.0006) mc(GRAV[0] * (0.92 + gr * 0.1), GRAV[1] * (0.92 + gr * 0.1), GRAV[2] * (0.92 + gr * 0.1), smooth(0.0006, 0.006, fav) * 0.38 * (1 - Math.min(1, wF) * 0.6) * (1 - wS));
            // river corridor & coast landforms: natural levees (light, drier, often settled), back swamps (dark,
            // ponded), terrace benches (cleared flats), coastal dunes (bare sand ridges with wind ripples, marram)
            const lvv = bl(LV), bsv = bl(BS), tev = bl(TE), duv = bl(DU);
            if (lvv > 0.05) mc(LEVEE[0] * (0.95 + gr * 0.08), LEVEE[1] * (0.95 + gr * 0.08), LEVEE[2], smooth(0.05, 0.6, lvv) * 0.35 * (1 - wS));
            if (bsv > 0.05 && !winter) mc(BSW[0], BSW[1] + m1 * 10, BSW[2], smooth(0.05, 0.6, bsv) * (0.35 + 0.3 * smooth(0.3, 0.6, m1 + gr * 0.2)));
            if (tev > 0.05) { const f = 1.06 + 0.04 * Math.sin(px * 0.9 + py * 0.3); col[0] *= 1 + (f - 1) * tev; col[1] *= 1 + (f - 1) * tev; col[2] *= 1 + (f - 1) * tev * 0.6; }
            if (duv > 0.04) {
              const rip = Math.sin(px * 0.8 - py * 0.35 + m1 * 9) * 0.5 + 0.5, veg = smooth(0.45, 0.75, m1 + gr * 0.3) * 0.35;
              const v = 0.9 + rip * 0.14;
              mc(DUNE[0] * v * (1 - veg) + 90 * veg, DUNE[1] * v * (1 - veg) + 104 * veg, DUNE[2] * v * (1 - veg) + 66 * veg, smooth(0.04, 0.4, duv) * 0.9 * (1 - wS * 0.7));
            }
            const beach = Math.max(smooth(0.5, 0.8, sdv), smooth(0.08, 0.4, bl(BE) + m1 * 0.12) * (1 - smooth(0.8 * bw, 1.7 * bw, ldv + m1 * 0.7 * bw))) * (1 - wS * 0.8);
            if (beach > 0) { const v = 1 + gr * 0.05; mc(SAND[0] * v, SAND[1] * v, SAND[2] * v, beach); }
            const clf = smooth(0.15, 0.5, clv) * (1 - smooth(1.2 * bw, 2.6 * bw, ldv));
            if (clf > 0.01) { const v = 0.8 + (strata[ti] * 0.5 + 0.5) * 0.35; mc(CLIFF[0] * v, CLIFF[1] * v, CLIFF[2] * v, clf * 0.85); }
            // relief shading: macro gradient + micro bump from the detail textures
            const bump = 0.8 + wR * 3.2 + clf * 3;
            const ddx = (mid[rb | ((px + 1) & 255)] - mid[rb | ((px - 1) & 255)]) * bump + (strata[rb | ((px + 1) & 255)] - strata[rb | ((px - 1) & 255)]) * wR * 0.12;
            const ddy = (mid[rD | (px & 255)] - mid[rU | (px & 255)]) * bump + (strata[rD | (px & 255)] - strata[rU | (px & 255)]) * wR * 0.12;
            const nx = -gxv * Z - ddx, ny = -gyv * Z - ddy;
            const diff = Math.max(0, (nx * lx + ny * ly + lz) / Math.sqrt(nx * nx + ny * ny + 1));
            const sh = clamp(0.3 + 0.74 * (diff / lz), 0.3, 1.28);
            r = col[0] * sh; g = col[1] * sh; b = col[2] * sh;
            const lum = r * 0.3 + g * 0.59 + b * 0.11;
            r += (lum - r) * 0.12; g += (lum - g) * 0.12; b += (lum - b) * 0.12;
          } else if (lk >= 0.5) {
            // lakes (salt pans in arid basins), frozen in cold seasons
            const fr = ap(9), sa = bl(SA);
            col[0] = LAKE[0] + 26; col[1] = LAKE[1] + 26; col[2] = LAKE[2] + 18;
            mc(LAKE[0] * 0.7, LAKE[1] * 0.7, LAKE[2] * 0.75, smooth(0.0008, 0.02, -h)); // deeper below its own surface z_lake → darker
            const lgv = bl(LG);
            if (lgv > 0.2) mc(LAG[0], LAG[1], LAG[2], smooth(0.2, 0.6, lgv));
            if (sa > 0.3) mc(SALT[0] * (0.94 + gr * 0.08), SALT[1] * (0.94 + gr * 0.08), SALT[2] * (0.94 + gr * 0.08), smooth(0.3, 0.7, sa) * (0.75 + 0.25 * m1));
            mc(ICEW[0], ICEW[1], ICEW[2], fr * 0.9);
            const tone = 1 + gr * 0.04 + m1 * 0.05;
            r = col[0] * tone; g = col[1] * tone; b = col[2] * tone;
          } else {
            const wd = bl(WDa), fr = ap(9);
            col[0] = MIDW[0]; col[1] = MIDW[1]; col[2] = MIDW[2];
            mc(DEEP[0], DEEP[1], DEEP[2], smooth(0.05, 0.6, -h));
            mc(SHAL[0], SHAL[1], SHAL[2], Math.exp(-wd * 0.5) * 0.9);
            mc(COAST[0], COAST[1], COAST[2], Math.exp(-wd * 1.6) * 0.7);
            if (fr > 0.02) mc(SEAICE[0], SEAICE[1], SEAICE[2], fr * smooth(0.25, 0.6, fr + m1 * 0.3 - wd * 0.03));
            const tone = 1 + gr * 0.035 + m1 * 0.05;
            r = col[0] * tone; g = col[1] * tone; b = col[2] * tone;
          }
          const o = (py * MW + px) * 4;
          d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
        }
      }
      c.putImageData(img, 0, 0, 0, py0, MW, py1 - py0);
      if (isDetail || sliced) yield;
    }
    // water courses: seed-fixed vector rivers drawn at true width W = 6 Q^(3/8) S^(-3/16) m (Finnegan et al. 2005),
    // clipped exactly where the line meets z ≤ 0 on the elevation grid being drawn (never over the sea), ending in
    // an estuary flare or delta distributaries, inside a floodplain belt (back swamp, levees, sand / gravel bars).
    // Wide views keep minor tributaries hair-thin (wet-valley bands) and emphasise main stems and their mouths.
    const pc = MW / rw, X = (x) => (x + 0.5 - rx0) * pc, Y = (y) => (y + 0.5 - ry0) * pc;
    c.lineCap = c.lineJoin = 'round';
    const Tm = mi() < 12 ? D.Ts[mi()] : null, cold = (x, y) => Tm && S.samp(Tm, GW, GH, x, y) < -2;
    const mpx = pc / (D.km * 1000); // px per metre
    const wide = pc < 2.6; // whole-map scale: generalise
    const maxO = D.maxOrder || 4;
    // drawn width = W_meter / (metres per px): no upper cap, so wide rivers grow into true-scale ribbons with bars
    // and islands on zoom; only channels thinner than a pixel keep a hairline (thicker for main stems at wide scale)
    const wpx = (wm, o) => {
      const major = o >= maxO - 1;
      const hair = wide ? (major ? 0.5 + 0.22 * Math.min(o, 6) : 0.22 + 0.08 * o) : 0.35 + 0.1 * Math.min(o, 6);
      return Math.max(wm * mpx, hair);
    };
    const WATER = [20, 36, 44], ICE = 'rgb(176,194,206)';
    const rgb = (a, t) => `rgb(${(WATER[0] + (a[0] - WATER[0]) * t) | 0},${(WATER[1] + (a[1] - WATER[1]) * t) | 0},${(WATER[2] + (a[2] - WATER[2]) * t) | 0})`;
    const zAt = riverZ(FS);
    for (const o of D.oxbows) {
      const w = Math.max(0.5, o.w * mpx);
      if (o.pts.some((q, k) => k % 3 === 0 && zAt(q[0], q[1]) <= 0.0005)) continue; // never over water
      c.beginPath();
      o.pts.forEach(([x, y], i) => (i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y))));
      if (w > 2.5) { c.strokeStyle = 'rgba(70,86,52,0.55)'; c.lineWidth = w + 2.2; c.stroke(); }
      c.strokeStyle = cold(o.pts[0][0], o.pts[0][1]) ? ICE : 'rgb(30,48,46)';
      c.lineWidth = w;
      c.stroke();
    }
    const runs = riverRuns(FS, zAt, rx0, ry0, rw, rh);
    const slopeAt = (x, y) => S.samp(D.SL, GW, GH, x, y) * D.kz;
    for (const pass of [0, 1, 2, 3, 4]) {
      for (const run of runs) {
        const p = run.pts, n = p.length;
        const minor = p[n - 1][3] < maxO - 1;
        if (pass === 0 && wide && minor) {
          // wet-valley band instead of a full channel for small tributaries at wide scale
          c.beginPath();
          p.forEach((q, i) => (i ? c.lineTo(X(q[0]), Y(q[1])) : c.moveTo(X(q[0]), Y(q[1]))));
          c.strokeStyle = 'rgba(26,40,26,0.22)'; c.lineWidth = 2.2; c.stroke();
          continue;
        }
        for (let i = 1; i < n; i++) {
          const ax = X(p[i - 1][0]), ay = Y(p[i - 1][1]), bx = X(p[i][0]), by = Y(p[i][1]);
          if (Math.max(ax, bx) < -40 || Math.min(ax, bx) > MW + 40 || Math.max(ay, by) < -40 || Math.min(ay, by) > MH + 40) continue;
          const fl = run.flare ? run.flare[i] : 1, w = wpx(p[i][2], p[i][3]) * fl;
          if (pass >= 1 && pass <= 3 && p[i][4] >= 2 && p[i - 1][4] >= 2) {
            // braided reach: the Murray–Paola threads replace the single channel once the plain is a few px wide
            const B = D.braids[p[i][4] - 2];
            if (B && B.Bw * pc >= 3 && B.c * pc >= 0.3) continue;
          }
          if (pass === 0) {
            // floodplain belt: width grows with discharge and with flatness (≈ 2 W in gorges, ≈ 15 W on plains)
            const sl = slopeAt(p[i][0], p[i][1]);
            const fp = p[i][2] * mpx * (2 + 9 * smooth(0.02, 0.002, sl));
            if (fp < 3 || minor && wide) continue;
            c.strokeStyle = 'rgba(74,86,58,0.15)'; // back swamp / damp meadow
            c.lineWidth = fp;
          } else if (pass === 1) {
            // natural levee / bank: sand on gentle reaches, grey gravel in steeper ones
            if (wide && minor) continue;
            const grav = smooth(0.004, 0.02, slopeAt(p[i][0], p[i][1]));
            c.strokeStyle = w > 3 ? (grav > 0.5 ? 'rgba(140,138,128,0.7)' : 'rgba(156,144,112,0.72)') : 'rgba(24,30,18,0.45)';
            c.lineWidth = w > 3 ? w + Math.min(10, 1.5 + w * 0.22) : w * 2.1;
          } else if (pass === 2) {
            // channel water, blending toward the colour of the coastal shallows over the last stretch
            const t = run.mix ? run.mix[i] : 0;
            c.strokeStyle = cold(p[i][0], p[i][1]) ? ICE : t > 0.02 ? rgb(SHAL, t) : `rgb(${WATER})`;
            c.globalAlpha = wide && minor ? 0.6 : 1;
            c.lineWidth = wide && minor ? Math.min(w, 0.6) : w;
          } else if (pass === 3) {
            // sand / gravel bars on alternating sides where wide (point-bar spacing ≈ 6 W)
            if (w < 6 || winter && cold(p[i][0], p[i][1])) continue;
            const L = Math.hypot(bx - ax, by - ay);
            if (L < 1e-3) continue;
            const hb = hash2(Math.round(p[i][0] * 7), Math.round(p[i][1] * 7));
            if (w >= 14 && hb > 0.82) {
              // mid-channel island (中州): sand rim around a vegetated core, elongated with the flow
              c.save();
              c.translate((ax + bx) / 2, (ay + by) / 2);
              c.rotate(Math.atan2(by - ay, bx - ax));
              const lx = Math.min(w * 2.2, L * 0.9 + w * 0.6), ly = w * (0.16 + 0.08 * hb);
              c.fillStyle = 'rgba(176,164,130,0.92)';
              c.beginPath(); c.ellipse(0, 0, lx, ly, 0, 0, Math.PI * 2); c.fill();
              if (!winter) { c.fillStyle = 'rgba(70,92,52,0.85)'; c.beginPath(); c.ellipse(lx * 0.08, 0, lx * 0.62, ly * 0.55, 0, 0, Math.PI * 2); c.fill(); }
              c.restore();
              continue;
            }
            if (hb > 0.35) continue;
            const nx = -(by - ay) / L, ny = (bx - ax) / L, sd = hash2(i, n) < 0.5 ? -1 : 1;
            c.save();
            c.translate((ax + bx) / 2 + nx * sd * w * 0.24, (ay + by) / 2 + ny * sd * w * 0.24);
            c.rotate(Math.atan2(by - ay, bx - ax));
            c.fillStyle = smooth(0.004, 0.02, slopeAt(p[i][0], p[i][1])) > 0.5 ? 'rgba(150,148,138,0.85)' : 'rgba(176,164,130,0.85)';
            c.beginPath();
            c.ellipse(0, 0, Math.min(w * 1.4, L * 0.8 + w * 0.5), w * 0.17, 0, 0, Math.PI * 2);
            c.fill();
            c.restore();
            continue;
          } else continue;
          c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.stroke();
          c.globalAlpha = 1;
        }
      }
    }
    // braided reaches (Murray–Paola cells) and delta distributary networks (DeltaRCM), drawn in their local frames
    drawBraids(c, X, Y, mpx, pc, cold, winter);
    drawDeltas(c, X, Y, mpx, pc, zAt, rgb, SHAL);
    if (FS.streams) {
      for (const r of FS.streams) {
        // detail tributaries: clipped at the coast as well
        c.beginPath();
        let open = false;
        for (let i = 0; i < r.length; i++) {
          if (zAt(r[i][0], r[i][1]) <= 0) break;
          open ? c.lineTo(X(r[i][0]), Y(r[i][1])) : c.moveTo(X(r[i][0]), Y(r[i][1]));
          open = true;
        }
        const wm = r[r.length - 1][2];
        c.strokeStyle = cold(r[0][0], r[0][1]) ? 'rgba(176,194,206,0.8)' : 'rgba(20,36,42,0.82)';
        c.lineWidth = Math.max(wm * mpx, 0.5);
        c.stroke();
      }
    }
    c.strokeStyle = 'rgba(160,154,140,0.5)';
    c.lineWidth = Math.max(0.7, Math.min(pc, 6) * 0.17);
    for (const r of D.roads) {
      c.beginPath();
      r.forEach(([x, y], i) => (i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y))));
      c.stroke();
    }
    // advection fog over cold upwelling water (coarse field, smoothed when scaled up)
    const fog = mi() < 12 ? D.fog[mi()] : D.fogAnn;
    let fmax = 0;
    for (let j = 0; j < fog.length; j++) fmax = Math.max(fmax, fog[j]);
    if (fmax > 0.05) {
      // fog banks: the coarse field modulated by billowy noise (4 px per climate cell, smoothed on upscaling)
      const FW = S.CW * 4, FH = S.CH * 4, fc = Lab.canvas(FW, FH), fx = fc.getContext('2d'), fi = fx.createImageData(FW, FH);
      const fn = Lab.Noise(D.seed + 61 + mi());
      for (let y = 0; y < FH; y++)
        for (let x = 0; x < FW; x++) {
          const f = S.samp(fog, S.CW, S.CH, (x + 0.5) / 4 - 0.5, (y + 0.5) / 4 - 0.5);
          if (f < 0.04) continue;
          const nv = fn.n2(x / 11, y / 11) * 0.6 + fn.n2(x / 4.3, y / 4.3) * 0.3;
          const o = (y * FW + x) * 4;
          fi.data[o] = 230; fi.data[o + 1] = 234; fi.data[o + 2] = 238;
          fi.data[o + 3] = 185 * smooth(0.08, 0.75, f) * clamp(0.5 + nv * 1.3, 0, 1);
        }
      fx.putImageData(fi, 0, 0);
      c.save();
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'high';
      c.drawImage(fc, (0 - rx0) * pc, (0 - ry0) * pc, GW * pc, GH * pc);
      c.restore();
    }
  }

  // tactical sensor HUD drawn in screen space (grid spacing follows the current scale)
  function tacticalHud() {
    const c = c2, X = rect.x * dpr, Y = rect.y * dpr, Wd = rect.w * dpr, Hd = rect.h * dpr, s = dpr;
    const mono = 'ui-monospace,"SF Mono",Menlo,Consolas,monospace';
    c.save();
    c.beginPath(); c.rect(X, Y, Wd, Hd); c.clip();
    const vg = c.createRadialGradient(X + Wd / 2, Y + Hd / 2, Math.min(Wd, Hd) * 0.35, X + Wd / 2, Y + Hd / 2, Math.hypot(Wd, Hd) * 0.55);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.32)');
    c.fillStyle = vg;
    c.fillRect(X, Y, Wd, Hd);
    const KMW = GW * D.km, KMH = GH * D.km, kmPx = (rect.w * view.z) / KMW; // CSS px per km
    let step = 1;
    for (const v of [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500]) { step = v; if (v * kmPx >= 70) break; }
    const x0 = Math.ceil((view.x * KMW) / step) * step, y0 = Math.ceil((view.y * KMH) / step) * step;
    const sx = (km) => (rect.x + (km / KMW - view.x) * view.z * rect.w) * dpr;
    const sy = (km) => (rect.y + (km / KMH - view.y) * view.z * rect.h) * dpr;
    c.lineWidth = Math.max(0.6, 0.6 * s);
    c.strokeStyle = 'rgba(232,228,214,0.12)';
    c.beginPath();
    for (let km = x0; sx(km) < X + Wd; km += step) { c.moveTo(sx(km), Y); c.lineTo(sx(km), Y + Hd); }
    for (let km = y0; sy(km) < Y + Hd; km += step) { c.moveTo(X, sy(km)); c.lineTo(X + Wd, sy(km)); }
    c.stroke();
    c.strokeStyle = 'rgba(240,236,224,0.4)';
    c.beginPath();
    const ch = 4 * s;
    for (let a = x0; sx(a) < X + Wd; a += step)
      for (let b = y0; sy(b) < Y + Hd; b += step) { c.moveTo(sx(a) - ch, sy(b)); c.lineTo(sx(a) + ch, sy(b)); c.moveTo(sx(a), sy(b) - ch); c.lineTo(sx(a), sy(b) + ch); }
    c.stroke();
    c.fillStyle = 'rgba(232,228,214,0.6)';
    c.font = `${9 * s}px ${mono}`;
    c.textBaseline = 'top';
    for (let km = x0; sx(km) < X + Wd; km += step) c.fillText(`${+km.toFixed(1)}`, sx(km) + 3 * s, Y + 30 * s);
    for (let km = y0; sy(km) < Y + Hd; km += step) c.fillText(`${+km.toFixed(1)}`, X + 4 * s, sy(km) + 3 * s);
    c.textBaseline = 'alphabetic';
    c.fillText(`SAT-TAC // ORTHO // MONTH ${mi() < 12 ? String(mi() + 1).padStart(2, '0') : 'ANNUAL MEAN'} // LAT ${D.phiC.toFixed(1)}N // GRID ${step} KM // ${D.seed.toString(16).toUpperCase().padStart(8, '0')}`, X + 12 * s, Y + Hd - 10 * s);
    const bar = step * kmPx * dpr, bx = X + Wd - bar - 22 * s, by = Y + Hd - 14 * s;
    c.fillRect(bx, by, bar, 1.4 * s);
    c.fillRect(bx, by - 4 * s, 1.2 * s, 5 * s);
    c.fillRect(bx + bar, by - 4 * s, 1.2 * s, 5 * s);
    c.fillText(`${step} KM`, bx, by - 6 * s);
    c.strokeStyle = 'rgba(240,236,224,0.5)';
    c.lineWidth = 1.2 * s;
    const bl = 14 * s, m = 6 * s;
    c.beginPath();
    for (const [x, y, dx, dy] of [[X + m, Y + m, 1, 1], [X + Wd - m, Y + m, -1, 1], [X + m, Y + Hd - m, 1, -1], [X + Wd - m, Y + Hd - m, -1, -1]]) {
      c.moveTo(x, y + dy * bl); c.lineTo(x, y); c.lineTo(x + dx * bl, y);
    }
    c.stroke();
    c.restore();
  }
  /* ======================= OLD WESTERN MAP ======================= */
  // Abstraction (st.abstr 0..1) generalises every line the way a period chart would: Douglas–Peucker with a tolerance
  // growing as a^1.5, then Chaikin smoothing; small islands, minor rivers and fine contours drop out, the hand
  // wobble grows. bakeOld(null) bakes the full sheet at k px/cell (zoom only scales this image); bakeOld(reg) redraws
  // the vectors of one region at the current zoom (the "高精細再描画" button) with line weights re-chosen for it.
  function dpSimplify(pl, eps) {
    const n = pl.length >> 1;
    if (n < 3 || eps <= 0) return pl;
    // closed loop (start = end): the chord is degenerate, so split at the vertex farthest from the start
    if (Math.hypot(pl[0] - pl[n * 2 - 2], pl[1] - pl[n * 2 - 1]) < 1e-6) {
      if (n < 5) return pl;
      let f = 1, fd = -1;
      for (let i = 1; i < n - 1; i++) { const d = Math.hypot(pl[i * 2] - pl[0], pl[i * 2 + 1] - pl[1]); if (d > fd) { fd = d; f = i; } }
      const A = dpSimplify(pl.slice(0, f * 2 + 2), eps), Bq = dpSimplify(pl.slice(f * 2), eps);
      return A.concat(Bq.slice(2));
    }
    const keep = new Uint8Array(n);
    keep[0] = keep[n - 1] = 1;
    const stack = [0, n - 1];
    while (stack.length) {
      const b = stack.pop(), a = stack.pop();
      const ax = pl[a * 2], ay = pl[a * 2 + 1], bx = pl[b * 2], by = pl[b * 2 + 1];
      const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1e-9;
      let md = -1, mi2 = -1;
      for (let i = a + 1; i < b; i++) {
        const d = Math.abs((pl[i * 2] - ax) * dy - (pl[i * 2 + 1] - ay) * dx) / L;
        if (d > md) { md = d; mi2 = i; }
      }
      if (md > eps) { keep[mi2] = 1; stack.push(a, mi2, mi2, b); }
    }
    const out = [];
    for (let i = 0; i < n; i++) if (keep[i]) out.push(pl[i * 2], pl[i * 2 + 1]);
    return out;
  }
  function chaikinFlat(pl, it) {
    for (let r = 0; r < it; r++) {
      const n = pl.length >> 1;
      if (n < 3) return pl;
      const closed = Math.hypot(pl[0] - pl[n * 2 - 2], pl[1] - pl[n * 2 - 1]) < 1e-6;
      const o = closed ? [] : [pl[0], pl[1]];
      for (let i = 0; i < n - 1; i++) {
        const x0 = pl[i * 2], y0 = pl[i * 2 + 1], x1 = pl[i * 2 + 2], y1 = pl[i * 2 + 3];
        o.push(x0 * 0.75 + x1 * 0.25, y0 * 0.75 + y1 * 0.25, x0 * 0.25 + x1 * 0.75, y0 * 0.25 + y1 * 0.75);
      }
      if (closed) o.push(o[0], o[1]);
      else o.push(pl[n * 2 - 2], pl[n * 2 - 1]);
      pl = o;
    }
    return pl;
  }
  const plLen = (pl) => { let L = 0; for (let i = 2; i < pl.length; i += 2) L += Math.hypot(pl[i] - pl[i - 2], pl[i + 1] - pl[i - 1]); return L; };
  // contour cache per field & level (seed-fixed geometry, reused by every abstraction and redraw)
  let contourCache = null;
  function contoursOf(name, field, lv) {
    if (!contourCache || contourCache.D !== D) contourCache = { D, m: new Map() };
    const key = name + lv.toFixed(4);
    let r = contourCache.m.get(key);
    if (!r) { r = Lab.contours(field, GW, GH, lv); contourCache.m.set(key, r); }
    return r;
  }

  function bakeOld(reg) {
    const a = st.abstr;
    const kk = reg ? reg.kk : k;
    const ox = reg ? reg.rx0 : 0, oy = reg ? reg.ry0 : 0;
    const MW = reg ? Math.max(8, Math.round(reg.rw * kk)) : Math.round(GW * k), MH = reg ? Math.max(8, Math.round(reg.rh * kk)) : Math.round(GH * k);
    const zf = kk / k; // magnification of this redraw relative to the base sheet
    const s = (k / 3) * Math.sqrt(zf); // line weight: grows only with √zoom → finer, crisper lines when redrawn zoomed
    const g = (k / 3) * zf; // glyph scale (icons keep their map size)
    const pc = Lab.paper(MW, MH, D.seed + (reg ? 7 : 0), 'map', Math.max(1, s));
    const c = pc.getContext('2d');
    const nz = Lab.Noise(D.seed + 5);
    const rng = Lab.RNG(D.seed + 9);
    const P = (gx, gy) => [(gx + 0.5 - ox) * kk, (gy + 0.5 - oy) * kk];
    const inReg = (gx, gy, m) => !reg || (gx > ox - m && gy > oy - m && gx < ox + reg.rw + m && gy < oy + reg.rh + m);
    // hand wobble in map units (cells), so the redraw is the same drawing, only sharper
    const wobA = 0.25 + 1.1 * a;
    const wob = (gx, gy, amp) => [gx + nz.n2(gx * 0.11, gy * 0.11) * amp, gy + nz.n2(gy * 0.11 + 9, gx * 0.11) * amp];
    const INK = [58, 38, 24], RED = [150, 52, 32];
    const eps = 0.06 + 2.4 * Math.pow(a, 1.5), sm = a < 0.15 ? 2 : a < 0.6 ? 2 : 3;
    const gen = (pl) => chaikinFlat(dpSimplify(pl, eps), sm);
    const plBox = (pl) => {
      if (!reg) return true;
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (let i = 0; i < pl.length; i += 2) { const x = pl[i], y = pl[i + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      return x1 > ox - 2 && y1 > oy - 2 && x0 < ox + reg.rw + 2 && y0 < oy + reg.rh + 2;
    };
    const pathPoly = (pl, amp) => {
      c.beginPath();
      for (let i = 0; i < pl.length; i += 2) {
        const [gx, gy] = wob(pl[i], pl[i + 1], amp);
        const [x, y] = P(gx, gy);
        i ? c.lineTo(x, y) : c.moveTo(x, y);
      }
    };
    // --- watercolour washes from small field canvases (upscaled = soft)
    const wash = (fn) => {
      const f = Lab.canvas(GW, GH), fc = f.getContext('2d'), img = fc.createImageData(GW, GH);
      for (let i = 0; i < N; i++) {
        const v = fn(i);
        if (!v) continue;
        img.data[i * 4] = v[0]; img.data[i * 4 + 1] = v[1]; img.data[i * 4 + 2] = v[2]; img.data[i * 4 + 3] = v[3];
      }
      fc.putImageData(img, 0, 0);
      c.save();
      c.globalCompositeOperation = 'multiply';
      c.imageSmoothingQuality = 'high';
      c.filter = a > 0.3 ? `blur(${((a - 0.3) * 3 * kk).toFixed(1)}px)` : 'none';
      c.drawImage(f, -ox * kk, -oy * kk, GW * kk, GH * kk);
      c.restore();
    };
    wash((i) => (D.land[i] ? null : [176, 196, 186, 255 * (0.25 + 0.5 * Math.exp(-D.WD[i] / 5))]));
    wash((i) => (D.land[i] ? (D.H[i] > 0.45 ? [196, 160, 110, 70] : [190, 196, 140, 255 * 0.35 * Math.exp(-D.LD[i] / 3)]) : null));

    // --- rhumb lines from compass rose (sea only, via mask)
    let best = -1, bv = 0;
    for (let y = 20; y < GH - 20; y++)
      for (let x = 20; x < GW - 20; x++) {
        const i = y * GW + x;
        const corner = Math.min(Math.hypot(x - 60, y - 60), Math.hypot(x - GW + 60, y - 60), Math.hypot(x - 60, y - GH + 60), Math.hypot(x - GW + 60, y - GH + 60));
        const v = Math.min(D.WD[i], 30) - corner * 0.08;
        if (v > bv) { bv = v; best = i; }
      }
    const rose = { x: best % GW, y: (best / GW) | 0, r: clamp(D.WD[best] * 0.75, 14, 34) };
    {
      const lc = Lab.canvas(MW, MH), l = lc.getContext('2d');
      const [rx, ry] = P(rose.x, rose.y);
      for (let i = 0; i < 32; i++) {
        const an = (i / 32) * Math.PI * 2, L = Math.hypot(GW, GH) * kk * 1.2;
        l.strokeStyle = css(i % 4 === 0 ? INK : i % 2 ? [70, 110, 80] : RED, i % 4 === 0 ? 0.32 : 0.22);
        l.lineWidth = (i % 4 === 0 ? 0.9 : 0.6) * s;
        l.beginPath();
        l.moveTo(rx, ry);
        l.lineTo(rx + Math.cos(an) * L, ry + Math.sin(an) * L);
        l.stroke();
      }
      const m = Lab.canvas(GW, GH), mc = m.getContext('2d'), md = mc.createImageData(GW, GH);
      for (let i = 0; i < N; i++) md.data[i * 4 + 3] = D.H[i] > -0.02 ? 255 : 0;
      mc.putImageData(md, 0, 0);
      l.globalCompositeOperation = 'destination-out';
      l.imageSmoothingQuality = 'high';
      l.drawImage(m, -ox * kk, -oy * kk, GW * kk, GH * kk);
      c.save();
      c.globalCompositeOperation = 'multiply';
      c.drawImage(lc, 0, 0);
      c.restore();
    }

    c.lineCap = c.lineJoin = 'round';
    c.globalCompositeOperation = 'multiply';
    // --- coastal ripple lines (offsets of the water distance field); fewer & looser when abstract
    const levels = [1.4, 2.8, 4.4, 6.4, 9].slice(0, a > 0.7 ? 3 : 5);
    const minLen = 3 + 26 * a * a; // drop tiny islands / pools as the chart becomes vaguer
    levels.forEach((lv, li) => {
      c.strokeStyle = css(INK, 0.55 - li * 0.09);
      c.lineWidth = (0.8 - li * 0.08) * s;
      for (const pl0 of contoursOf('WD', D.WD, lv)) {
        if (pl0.length < 8 || !plBox(pl0)) continue;
        const pl = gen(pl0);
        if (plLen(pl) < minLen) continue;
        pathPoly(pl, wobA * 0.8);
        c.stroke();
      }
    });
    // --- land contour lines (faint); interval tightens on a zoomed redraw, coarsens when abstract
    const cstep = (0.15 * (1 + a)) / (reg ? Math.min(3, Math.sqrt(zf)) : 1);
    c.strokeStyle = css([120, 80, 40], 0.28);
    c.lineWidth = 0.5 * s;
    if (a < 0.9)
      for (let lv = cstep; lv < 1; lv += cstep)
        for (const pl0 of contoursOf('Hs', D.Hs, Math.round(lv * 1000) / 1000)) { // (lakes at their water level)
          if (pl0.length < 6 || !plBox(pl0)) continue;
          const pl = gen(pl0);
          if (plLen(pl) < minLen * 0.6) continue;
          pathPoly(pl, wobA * 0.6);
          c.stroke();
        }
    // --- hachures: short downhill strokes walked along many contour levels; shadow side heavier (light from NW)
    const hl = new Path2D(), hd = new Path2D();
    const hstep = 0.032 * (1 + a * 1.5), hsp = 0.85 * (1 + a);
    for (let lv = 0.04; lv < 0.95; lv += hstep) {
      for (const pl of contoursOf('Hs', D.Hs, Math.round(lv * 10000) / 10000)) {
        if (!plBox(pl)) continue;
        let acc = 0;
        for (let i = 2; i < pl.length; i += 2) {
          const dx = pl[i] - pl[i - 2], dy = pl[i + 1] - pl[i - 1];
          acc += Math.hypot(dx, dy);
          if (acc < hsp) continue;
          acc = 0;
          const x = pl[i], y = pl[i + 1];
          if (!inReg(x, y, 3)) continue;
          const gx = bilerp(D.GX, GW, GH, x, y), gy = bilerp(D.GY, GW, GH, x, y), m = Math.hypot(gx, gy);
          if (m < 0.006) continue;
          const len = Math.min(0.032 / m, 2.4) * 0.92;
          const ux = -gx / m, uy = -gy / m;
          const shadow = ux * 0.707 + uy * 0.707 > 0;
          const p = shadow ? hd : hl;
          const [wx, wy] = wob(x, y, wobA * 0.3);
          const [ax, ay] = P(wx, wy);
          p.moveTo(ax, ay);
          p.lineTo(ax + ux * len * kk, ay + uy * len * kk);
        }
      }
    }
    c.strokeStyle = css(INK, 0.38);
    c.lineWidth = 0.45 * s;
    c.stroke(hl);
    c.strokeStyle = css(INK, 0.62);
    c.lineWidth = 0.8 * s;
    c.stroke(hd);
    // --- forests: small tree marks (same rng sequence for full sheet & region → identical placement)
    c.globalCompositeOperation = 'source-over';
    const trees = [];
    const tsp = 3.2 * (1 + a * 0.6);
    for (let y = 2; y < GH - 2; y += tsp)
      for (let x = 2; x < GW - 2; x += tsp) {
        const jx = x + rng.range(-1.2, 1.2), jy = y + rng.range(-1.2, 1.2);
        const i = (jy | 0) * GW + (jx | 0);
        const skip = rng() < 0.35;
        if (!D.land[i] || D.H[i] < 0.03 || D.H[i] > 0.42 || !(D.bio[i] === B.TAIGA || D.bio[i] === B.TEMPERATE || D.bio[i] === B.RAINFOREST) || D.U[i] > 0.1 || D.SL[i] > 0.02 || skip) continue;
        if (inReg(jx, jy, 3)) trees.push([jx, jy]);
      }
    trees.sort((p, q) => p[1] - q[1]);
    for (const [x, y] of trees) {
      const [px, py] = P(x, y), r = 1.15 * kk * 0.55;
      c.fillStyle = 'rgba(214,206,160,0.9)';
      c.strokeStyle = css(INK, 0.75);
      c.lineWidth = 0.55 * s;
      c.beginPath();
      c.moveTo(px, py + r * 1.6);
      c.lineTo(px, py + r * 0.4);
      c.stroke();
      c.beginPath();
      c.ellipse(px, py, r * 0.85, r, 0, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      c.beginPath();
      c.moveTo(px + r * 0.2, py - r * 0.6);
      c.lineTo(px + r * 0.6, py + r * 0.2);
      c.stroke();
    }
    // --- molehill mountain icons at high ground; volcanoes as smoking cones
    const peaks = [];
    for (let y = 4; y < GH - 4; y += 7)
      for (let x = 4; x < GW - 4; x += 7) {
        const jx = x + rng.range(-2.5, 2.5), jy = y + rng.range(-2.5, 2.5);
        const h = bilerp(D.H, GW, GH, jx, jy);
        const ok = rng() < 0.85;
        if (h > 0.5 && ok && D.tect.volc.every((v) => Math.hypot(v.x - jx, v.y - jy) > 6) && inReg(jx, jy, 10)) peaks.push([jx, jy, h, 0]);
      }
    for (const v of D.tect.volc) if (D.H[Math.round(v.y) * GW + Math.round(v.x)] > 0 && inReg(v.x, v.y, 10)) peaks.push([v.x, v.y - 1, Math.max(0.5, bilerp(D.H, GW, GH, v.x, v.y)), 1 + v.act]);
    peaks.sort((p, q) => p[1] - q[1]);
    for (const [x, y, h, vk] of peaks) {
      const [px, py] = P(x, y + 2);
      const sz = (3 + h * 5) * kk * 0.55, pk = px + (vk ? 0 : rng.range(-0.25, 0.25) * sz);
      const top = vk ? sz * 0.22 : 0;
      const outline = () => {
        c.beginPath();
        c.moveTo(px - sz, py);
        c.quadraticCurveTo(px - sz * 0.35, py - sz * 0.55, pk - top, py - sz * 1.15);
        if (vk) c.lineTo(pk + top, py - sz * 1.15);
        c.quadraticCurveTo(px + sz * 0.4, py - sz * 0.5, px + sz, py);
      };
      outline();
      c.closePath();
      c.fillStyle = vk ? 'rgba(214,180,150,0.95)' : 'rgba(226,206,164,0.94)';
      c.fill();
      c.globalCompositeOperation = 'multiply';
      c.strokeStyle = css(INK, 0.85);
      c.lineWidth = 0.9 * s;
      outline();
      c.stroke();
      c.lineWidth = 0.55 * s;
      c.beginPath();
      const nH = Math.max(3, Math.round(sz / (1.6 * g)));
      for (let i = 1; i < nH; i++) {
        const t = i / nH;
        const tx = pk + (px + sz - pk) * t, ty = py - sz * 1.15 + sz * 1.15 * t * t * 0.9 + sz * 0.06;
        c.moveTo(tx, ty);
        c.lineTo(tx - sz * 0.22 * (1 - t * 0.4), Math.min(py, ty + sz * 0.5));
      }
      c.stroke();
      if (vk > 1.3) {
        // smoke plume of an active volcano
        c.strokeStyle = css(INK, 0.55);
        c.lineWidth = 0.7 * s;
        c.beginPath();
        for (let q = 0; q < 3; q++) {
          const cy = py - sz * 1.3 - q * sz * 0.38, cx = pk + Math.sin(q * 1.7) * sz * 0.2 + q * sz * 0.12;
          c.moveTo(cx + sz * 0.22, cy);
          c.arc(cx, cy, sz * (0.18 + q * 0.05), 0, Math.PI * 2);
        }
        c.stroke();
      }
      c.globalCompositeOperation = 'source-over';
    }
    c.globalCompositeOperation = 'multiply';
    // --- marsh tufts on wetlands
    c.strokeStyle = css([70, 80, 60], 0.7);
    c.lineWidth = 0.6 * s;
    c.beginPath();
    for (let y = 1; y < GH - 1; y += 2.2)
      for (let x = 1 + ((y * 1.7) % 2.2); x < GW - 1; x += 2.6) {
        const i = (y | 0) * GW + (x | 0);
        const rr = rng();
        if (D.WET[i] < 0.35 || D.H[i] <= 0 || rr > D.WET[i] || !inReg(x, y, 2)) continue;
        const [px, py] = P(x, y), w = 1.6 * g;
        c.moveTo(px - w, py); c.lineTo(px + w, py);
        for (const dx of [-0.6, 0, 0.6]) { c.moveTo(px + dx * w, py); c.lineTo(px + dx * w * 1.5, py - w * (dx ? 0.9 : 1.3)); }
      }
    c.stroke();
    // --- desert stipple (sand) from the simulated biomes
    c.fillStyle = css([120, 84, 40], 0.5);
    for (let y = 1; y < GH - 1; y += 1.6)
      for (let x = 1 + ((y * 1.3) % 1.6); x < GW - 1; x += 1.9) {
        const i = (y | 0) * GW + (x | 0);
        if (D.bio[i] !== B.DESERT) continue;
        const r1 = rng(), jx = rng.range(-0.5, 0.5), jy = rng.range(-0.5, 0.5);
        if (r1 > 0.55 || !inReg(x, y, 1)) continue;
        const [px, py] = P(x + jx, y + jy);
        c.fillRect(px, py, 0.9 * s, 0.9 * s);
      }
    // --- lakes: tinted & outlined
    c.globalCompositeOperation = 'source-over';
    for (const pl0 of contoursOf('LK', D.lakeF, 0.5)) {
      if (pl0.length < 6 || !plBox(pl0)) continue;
      const pl = gen(pl0);
      pathPoly(pl, wobA * 0.5);
      c.fillStyle = 'rgba(150,176,170,0.55)';
      c.fill();
      c.strokeStyle = css(INK, 0.8);
      c.lineWidth = 0.8 * s;
      c.stroke();
    }
    c.globalCompositeOperation = 'multiply';
    // --- rivers (Strahler order sets the weight; minor streams vanish as the chart gets vaguer)
    const minOrd = 1 + Math.round(a * 2.2);
    c.lineCap = 'round';
    // clipped at the coastline (z ≤ 0) like the aerial view → no river line runs out over the sea
    for (const pts of riverRuns(D, riverZ(D), 0, 0, GW, GH).map((r) => r.pts)) {
      let mo = 0;
      for (const p of pts) mo = Math.max(mo, p[3]);
      if (mo < minOrd && pts.length < 60) continue;
      const flat = [];
      for (const p of pts) flat.push(p[0], p[1]);
      if (!plBox(flat)) continue;
      const pl = chaikinFlat(dpSimplify(flat, eps * 0.6), 2);
      // per-vertex order (nearest original vertex index by proportion)
      const n = pl.length >> 1;
      for (let i = 1; i < n; i++) {
        const o = pts[Math.min(pts.length - 1, Math.round((i / (n - 1)) * (pts.length - 1)))][3];
        c.strokeStyle = css([60, 70, 90], 0.78);
        c.lineWidth = (0.35 + 0.3 * Math.min(o, 6)) * s;
        const [ax, ay] = P(...wob(pl[i * 2 - 2], pl[i * 2 - 1], wobA * 0.5));
        const [bx, by] = P(...wob(pl[i * 2], pl[i * 2 + 1], wobA * 0.5));
        c.beginPath();
        c.moveTo(ax, ay);
        c.lineTo(bx, by);
        c.stroke();
      }
    }
    // --- coastline (bold)
    c.strokeStyle = css([40, 26, 16], 0.95);
    c.lineWidth = 1.5 * s;
    for (const pl0 of contoursOf('H', D.H, 0)) {
      if (!plBox(pl0)) continue;
      const pl = gen(pl0);
      if (plLen(pl) < minLen * 0.5) continue;
      pathPoly(pl, wobA * 0.7);
      c.stroke();
    }
    // --- sea routes (dashed) with small ships
    c.setLineDash([4 * s, 3.5 * s]);
    c.strokeStyle = css([90, 50, 30], 0.75);
    c.lineWidth = 0.9 * s;
    for (const r of D.routes) {
      c.beginPath();
      r.forEach(([x, y], i) => (i ? c.lineTo(...P(x, y)) : c.moveTo(...P(x, y))));
      c.stroke();
    }
    c.setLineDash([]);
    for (const r of D.routes) {
      const m = r[(r.length * 0.55) | 0], m2 = r[Math.min(r.length - 1, ((r.length * 0.55) | 0) + 2)];
      drawShip(c, ...P(m[0], m[1] - 2.2), Math.sign(m2[0] - m[0]) || 1, 3.2 * kk * 0.6, INK, g);
    }
    c.globalCompositeOperation = 'source-over';
    // decorations are laid out on the full sheet; a region redraw shifts the sheet under its window
    c.save();
    c.translate(-ox * kk, -oy * kk);
    const FW = GW * kk, FH = GH * kk;
    drawRose(c, ...P(rose.x, rose.y).map((v, i) => v + (i ? oy : ox) * kk), rose.r * kk, INK, RED, g, serif);
    drawCartouche(c, FW, FH, g, INK, RED, serif, Lab.RNG(D.seed + 11), rose);
    drawFrame(c, FW, FH, g, INK);
    c.restore();
    return pc;
  }
  // on-demand crisp redraw of the visible window at the current zoom (sliced so the UI stays responsive)
  function oldHiRes() {
    if (!D || !isOld()) return;
    if (view.z < 1.2) { oldHi = null; needDraw = true; return; }
    const vw = GW / view.z, vh = GH / view.z;
    const rx0 = clamp(view.x * GW - vw * 0.06, 0, GW), ry0 = clamp(view.y * GH - vh * 0.06, 0, GH);
    const rw = Math.min(GW - rx0, vw * 1.12), rh = Math.min(GH - ry0, vh * 1.12);
    const kk = Math.min((rect.w * dpr * view.z) / GW, 4200 / rw);
    const key = baseKey(), z = view.z;
    detStatus = 'OLDHI';
    job = (function* () {
      yield;
      const cv = bakeOld({ rx0, ry0, rw, rh, kk });
      oldHi = { cv, rx0, ry0, rw, rh, z, key };
      detStatus = '';
    })();
    needDraw = true;
  }

  function drawShip(c, x, y, dir, z, INK, s) {
    c.save();
    c.translate(x, y);
    c.scale(dir, 1);
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = 'rgba(232,216,176,0.95)';
    c.strokeStyle = css(INK, 0.9);
    c.lineWidth = 0.7 * s;
    c.beginPath();
    c.moveTo(-z, 0);
    c.quadraticCurveTo(0, z * 0.6, z * 1.1, -z * 0.15);
    c.lineTo(-z, 0);
    c.fill();
    c.stroke();
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(0, -z * 1.5);
    c.stroke();
    c.beginPath();
    c.moveTo(0, -z * 1.4);
    c.quadraticCurveTo(z * 0.7, -z * 0.95, 0, -z * 0.3);
    c.closePath();
    c.fill();
    c.stroke();
    c.restore();
  }

  function drawRose(c, x, y, r, INK, RED, s, serif) {
    c.save();
    c.translate(x, y);
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = 'rgba(236,222,186,0.82)';
    c.beginPath();
    c.arc(0, 0, r * 1.02, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = css(INK, 0.9);
    c.lineWidth = 1 * s;
    for (const rr of [r, r * 0.93, r * 0.36]) {
      c.beginPath();
      c.arc(0, 0, rr, 0, Math.PI * 2);
      c.stroke();
    }
    c.lineWidth = 0.6 * s;
    c.beginPath();
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2, l = i % 4 === 0 ? 0.88 : 0.9;
      c.moveTo(Math.cos(a) * r * l, Math.sin(a) * r * l);
      c.lineTo(Math.cos(a) * r * 0.93, Math.sin(a) * r * 0.93);
    }
    c.stroke();
    const point = (a, len, wd, dark, light) => {
      const tx = Math.cos(a) * len, ty = Math.sin(a) * len;
      const lx = Math.cos(a - Math.PI / 2) * wd, ly = Math.sin(a - Math.PI / 2) * wd;
      c.beginPath();
      c.moveTo(0, 0); c.lineTo(lx, ly); c.lineTo(tx, ty); c.closePath();
      c.fillStyle = dark; c.fill(); c.stroke();
      c.beginPath();
      c.moveTo(0, 0); c.lineTo(-lx, -ly); c.lineTo(tx, ty); c.closePath();
      c.fillStyle = light; c.fill(); c.stroke();
    };
    c.lineWidth = 0.6 * s;
    c.strokeStyle = css(INK, 0.9);
    const L = 'rgba(240,228,196,1)';
    for (let i = 0; i < 16; i++) point(((i + 0.5) / 16) * Math.PI * 2 - Math.PI / 2, r * 0.6, r * 0.05, css(INK, 0.55), L);
    for (let i = 0; i < 4; i++) point(((i + 0.5) / 4) * Math.PI * 2 - Math.PI / 2, r * 0.78, r * 0.1, css(RED, 0.95), L);
    for (let i = 0; i < 4; i++) point((i / 4) * Math.PI * 2 - Math.PI / 2, r * 1.0, r * 0.14, css(INK, 0.95), L);
    c.beginPath();
    c.arc(0, 0, r * 0.06, 0, Math.PI * 2);
    c.fillStyle = css(RED);
    c.fill();
    c.stroke();
    c.font = `bold ${r * 0.24}px ${serif}`;
    c.textAlign = 'center';
    c.fillStyle = css(INK);
    c.fillText('N', 0, -r * 1.1);
    c.restore();
  }

  function drawCartouche(c, MW, MH, s, INK, RED, serif, rng, rose) {
    // pick the corner farthest from land
    const corners = [[0.03, 0.04], [0.97, 0.04], [0.03, 0.96], [0.97, 0.96]];
    let best = corners[0], bv = -1;
    for (const [fx, fy] of corners) {
      let land = 0;
      for (let y = 0; y < 60; y += 3)
        for (let x = 0; x < 110; x += 3) {
          const gx = fx < 0.5 ? x + 6 : GW - 7 - x, gy = fy < 0.5 ? y + 6 : GH - 7 - y;
          land += D.land[gy * GW + gx];
        }
      const rd = Math.hypot(rose.x - fx * GW, rose.y - fy * GH);
      const v = -land + Math.min(rd, 120) * 0.2;
      if (v > bv) { bv = v; best = [fx, fy]; }
    }
    const bw = 150 * s * 1.25, bh = 58 * s * 1.25;
    const x = best[0] < 0.5 ? 16 * s + 8 * s : MW - bw - 24 * s, y = best[1] < 0.5 ? 24 * s : MH - bh - 24 * s;
    c.save();
    c.fillStyle = 'rgba(240,228,196,0.92)';
    c.strokeStyle = css(INK, 0.9);
    c.lineWidth = 1.2 * s;
    c.fillRect(x, y, bw, bh);
    c.strokeRect(x, y, bw, bh);
    c.lineWidth = 0.6 * s;
    c.strokeRect(x + 3 * s, y + 3 * s, bw - 6 * s, bh - 6 * s);
    // scroll curls
    for (const sx of [x, x + bw]) {
      c.beginPath();
      c.arc(sx, y + bh / 2, 5 * s, 0, Math.PI * 2);
      c.fillStyle = 'rgba(240,228,196,1)';
      c.fill();
      c.stroke();
      c.beginPath();
      c.arc(sx, y + bh / 2, 2.2 * s, 0, Math.PI * 1.5);
      c.stroke();
    }
    c.textAlign = 'center';
    c.fillStyle = css(INK);
    c.font = `${15 * s}px ${serif}`;
    c.fillText('TABVLA NOVA', x + bw / 2, y + 20 * s);
    c.font = `italic ${10 * s}px ${serif}`;
    const yr = 1500 + rng.int(20, 180);
    c.fillText('Descripta Anno ' + roman(yr), x + bw / 2, y + 33 * s);
    // scale bar
    const sbw = bw * 0.6, sx0 = x + (bw - sbw) / 2, sy = y + bh - 16 * s;
    for (let i = 0; i < 6; i++) {
      c.fillStyle = i % 2 ? 'rgba(240,228,196,1)' : css(INK, 0.9);
      c.fillRect(sx0 + (sbw / 6) * i, sy, sbw / 6, 3 * s);
    }
    c.strokeRect(sx0, sy, sbw, 3 * s);
    c.font = `italic ${7.5 * s}px ${serif}`;
    c.fillStyle = css(INK);
    c.fillText('Milliaria', x + bw / 2, sy + 11 * s);
    c.restore();
  }
  function roman(n) {
    const m = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
    let o = '';
    for (const [v, r] of m) while (n >= v) { o += r; n -= v; }
    return o;
  }
  function drawFrame(c, MW, MH, s, INK) {
    const o = 6 * s, w = 6 * s;
    c.save();
    c.strokeStyle = css(INK, 0.9);
    c.lineWidth = 1.4 * s;
    c.strokeRect(o, o, MW - o * 2, MH - o * 2);
    c.lineWidth = 0.7 * s;
    c.strokeRect(o + w, o + w, MW - (o + w) * 2, MH - (o + w) * 2);
    const seg = 22 * s;
    c.fillStyle = css(INK, 0.85);
    for (let x = o, i = 0; x < MW - o - 1; x += seg, i++) {
      if (i % 2) continue;
      const ww = Math.min(seg, MW - o - x);
      c.fillRect(x, o, ww, w * 0.5);
      c.fillRect(x, MH - o - w * 0.5, ww, w * 0.5);
    }
    for (let y = o, i = 0; y < MH - o - 1; y += seg, i++) {
      if (i % 2) continue;
      const hh = Math.min(seg, MH - o - y);
      c.fillRect(o, y, w * 0.5, hh);
      c.fillRect(MW - o - w * 0.5, y, w * 0.5, hh);
    }
    c.restore();
  }

  /* ======================= AERIAL DATA OVERLAYS — climate / hydrology / tectonics ======================= */
  const RAMP = {
    temp: [[-30, [58, 20, 120]], [-15, [44, 84, 190]], [-5, [70, 150, 220]], [0, [150, 210, 236]], [6, [226, 240, 220]], [12, [250, 226, 140]], [18, [248, 170, 80]], [24, [228, 96, 52]], [32, [176, 30, 40]], [40, [110, 10, 40]]],
    precip: [[0, [120, 70, 22]], [150, [168, 116, 54]], [400, [214, 186, 124]], [800, [214, 230, 196]], [1300, [132, 196, 222]], [2200, [56, 128, 204]], [3500, [28, 58, 150]], [5000, [30, 20, 96]]],
    precipM: [[0, [120, 70, 22]], [10, [168, 116, 54]], [30, [214, 186, 124]], [60, [214, 230, 196]], [100, [132, 196, 222]], [170, [56, 128, 204]], [280, [28, 58, 150]], [450, [30, 20, 96]]],
    ai: [[0, [128, 40, 24]], [0.05, [170, 72, 34]], [0.2, [220, 140, 64]], [0.5, [238, 206, 120]], [0.65, [196, 222, 140]], [1, [112, 190, 120]], [1.5, [50, 150, 120]], [3, [20, 96, 110]]],
    wind: [[0, [30, 40, 150]], [2, [40, 120, 220]], [4, [60, 200, 226]], [6, [70, 196, 96]], [8, [236, 222, 64]], [11, [236, 130, 40]], [14, [214, 40, 40]], [18, [150, 30, 170]]],
    sst: [[-5, [24, 60, 170]], [-3, [60, 130, 220]], [-1, [170, 210, 236]], [0, [236, 236, 230]], [1, [246, 206, 160]], [3, [234, 120, 60]], [5, [180, 30, 40]]],
    // hypsometric tints on land (green lowland → yellow → brown → white summits) and bathymetric blues at sea
    elev: [[-7000, [6, 10, 44]], [-5000, [10, 20, 72]], [-3000, [18, 44, 116]], [-1500, [30, 80, 158]], [-500, [56, 124, 194]], [-150, [104, 176, 220]], [-1, [170, 220, 236]], [0, [58, 132, 72]], [150, [96, 160, 80]], [400, [150, 186, 96]], [800, [210, 206, 116]], [1500, [204, 160, 88]], [2500, [160, 108, 64]], [3500, [128, 92, 70]], [4500, [168, 158, 150]], [5800, [214, 212, 212]], [7200, [252, 252, 254]]],
    stress: [[-1.2, [40, 90, 200]], [-0.4, [140, 180, 230]], [0, [208, 204, 196]], [0.5, [236, 160, 110]], [1.4, [170, 30, 30]]],
  };
  function ramp(stops, v, out) {
    if (v <= stops[0][0]) { const c = stops[0][1]; out[0] = c[0]; out[1] = c[1]; out[2] = c[2]; return out; }
    for (let j = 1; j < stops.length; j++) {
      if (v <= stops[j][0]) {
        const [a, ca] = stops[j - 1], [b, cb] = stops[j], t = (v - a) / (b - a);
        out[0] = ca[0] + (cb[0] - ca[0]) * t; out[1] = ca[1] + (cb[1] - ca[1]) * t; out[2] = ca[2] + (cb[2] - ca[2]) * t;
        return out;
      }
    }
    const c = stops[stops.length - 1][1]; out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
    return out;
  }
  // monthly aridity: AI_m = (P_m + S/12) / PET_m (Holdridge PET); annual = the simulated AI
  const monthAI = (FS, m, i) => (m < 12 ? (FS.Ps[m][i] + FS.S[i] / 12) / Math.max(S.petM(FS.Ts[m][i]), 0.4) : FS.AI[i]);
  // one pixel per field-set cell; hill-shaded so relief stays readable under the colour map
  function dataImage(FS, layer, m) {
    const w = FS.w, h = FS.h, cv = Lab.canvas(w, h), c = cv.getContext('2d'), img = c.createImageData(w, h), d = img.data;
    const col = [0, 0, 0], cs = FS.cs || 1, x0 = FS.x0 || 0, y0 = FS.y0 || 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x, land = FS.H[i] > 0, lake = FS.lakeF[i] > 0.5;
        const bx = x0 + (x + 0.5) * cs - 0.5, by = y0 + (y + 0.5) * cs - 0.5;
        let a = 255;
        if (layer === 'elev') {
          if (lake && FS.zl && FS.zl[i] > 0) {
            // lakes: their own water level z_lake (not the sea's 0 m); blue-green tint deepening with depth below it
            const t = smooth(0, 120, -FS.H[i] * S.ZU);
            col[0] = 120 - 84 * t; col[1] = 196 - 96 * t; col[2] = 206 - 56 * t;
          } else ramp(RAMP.elev, FS.H[i] * S.ZU, col);
        }
        else if (layer === 'temp') ramp(RAMP.temp, m < 12 ? FS.Ts[m][i] : FS.Tann[i], col);
        else if (layer === 'precip') { if (land || lake) ramp(m < 12 ? RAMP.precipM : RAMP.precip, m < 12 ? FS.Ps[m][i] : FS.Pann[i], col); else { ramp(m < 12 ? RAMP.precipM : RAMP.precip, m < 12 ? FS.Ps[m][i] : FS.Pann[i], col); a = 150; } }
        else if (layer === 'ai') { if (land) ramp(RAMP.ai, monthAI(FS, m, i), col); else { col[0] = 14; col[1] = 28; col[2] = 48; a = 120; } }
        else if (layer === 'biome') { const b = BIOMES[FS.bio[i]].col; col[0] = b[0]; col[1] = b[1]; col[2] = b[2]; if (!land && !lake) a = 90; }
        else if (layer === 'wind') { const [u, v] = S.windAt(D, m, bx, by); ramp(RAMP.wind, Math.hypot(u, v), col); }
        else if (layer === 'current') {
          if (land || lake) { col[0] = col[1] = col[2] = 120; a = 0; }
          else ramp(RAMP.sst, S.currentAt(D, bx, by, m)[2], col);
        } else {
          // tectonics: stress (compression + / extension −) with a faint per-plate tint
          ramp(RAMP.stress, S.samp(D.stress, GW, GH, bx, by), col);
          const pl = D.tect.plate[clamp(Math.round(by), 0, GH - 1) * GW + clamp(Math.round(bx), 0, GW - 1)];
          const tint = [[0, 0, 0], [16, -6, -10], [-10, 8, 14], [6, 12, -12]][pl % 4];
          col[0] += tint[0]; col[1] += tint[1]; col[2] += tint[2];
        }
        let sh = 1;
        if ((land && !lake) || layer === 'elev') sh = clamp(1 - (FS.GX[i] + FS.GY[i]) * 9, 0.7, 1.25);
        else if (layer !== 'biome' && layer !== 'ai' && layer !== 'current' && layer !== 'elev') sh = 0.85;
        const o = i * 4;
        d[o] = col[0] * sh; d[o + 1] = col[1] * sh; d[o + 2] = col[2] * sh; d[o + 3] = a;
      }
    c.putImageData(img, 0, 0);
    return cv;
  }
  // vector overlays in screen space
  function fsLines(FS, key, fn) {
    if (!FS._lines) FS._lines = {};
    if (!FS._lines[key]) FS._lines[key] = fn();
    return FS._lines[key];
  }
  function strokeFsLines(FS, lines) {
    const cs = FS.cs || 1, x0 = FS.x0 || 0, y0 = FS.y0 || 0;
    c2.beginPath();
    for (const pl of lines) {
      for (let i = 0; i < pl.length; i += 2) {
        const [x, y] = toScr(x0 + (pl[i] + 0.5) * cs - 0.5, y0 + (pl[i + 1] + 0.5) * cs - 0.5);
        i ? c2.lineTo(x * dpr, y * dpr) : c2.moveTo(x * dpr, y * dpr);
      }
    }
    c2.stroke();
  }
  const strokePts = (pts) => {
    c2.beginPath();
    pts.forEach((p, i) => { const [sx, sy] = toScr(p[0], p[1]); i ? c2.lineTo(sx * dpr, sy * dpr) : c2.moveTo(sx * dpr, sy * dpr); });
    c2.stroke();
  };
  function overlayVectors(FS) {
    const c = c2, layer = st.overlay, m = mi(), s = dpr;
    c.save();
    c.beginPath(); c.rect(rect.x * dpr, rect.y * dpr, rect.w * dpr, rect.h * dpr); c.clip();
    c.lineJoin = c.lineCap = 'round';
    if (layer === 'elev') {
      // shoreline (0 m) and 1000 m contours on land / isobaths at sea
      const Hs = FS.Hs || FS.H; // contours on the surface elevation: lakes are flat at z_lake, not holes to 0 m
      const iso = fsLines(FS, 'elev', () => ({ zero: Lab.contours(FS.H, FS.w, FS.h, 0), k: [-6000, -5000, -4000, -3000, -2000, -1000, -200, 1000, 2000, 3000, 4000, 5000, 6000, 7000].map((v) => Lab.contours(Hs, FS.w, FS.h, v / S.ZU)) }));
      c.strokeStyle = 'rgba(20,24,36,0.4)'; c.lineWidth = 0.8 * s;
      for (const L of iso.k) strokeFsLines(FS, L);
      c.strokeStyle = 'rgba(255,255,255,0.9)'; c.lineWidth = 1.2 * s;
      strokeFsLines(FS, iso.zero);
    }
    if (layer === 'temp') {
      // 0 °C isotherm (freezing / snow line of the month) and 5 °C steps
      const T = m < 12 ? FS.Ts[m] : FS.Tann;
      const iso = fsLines(FS, 'iso' + m, () => ({ zero: Lab.contours(T, FS.w, FS.h, 0), five: [-20, -15, -10, -5, 5, 10, 15, 20, 25, 30].map((v) => Lab.contours(T, FS.w, FS.h, v)) }));
      c.strokeStyle = 'rgba(20,20,30,0.35)'; c.lineWidth = 0.8 * s;
      for (const L of iso.five) strokeFsLines(FS, L);
      c.strokeStyle = 'rgba(255,255,255,0.95)'; c.lineWidth = 1.8 * s; c.setLineDash([7 * s, 4 * s]);
      strokeFsLines(FS, iso.zero);
      c.setLineDash([]);
    }
    if (layer === 'precip') {
      // rain shadow: land getting < 60 % of its regional (≈ 40 km) mean precipitation
      const sh = fsLines(FS, 'shadow' + m, () => {
        const P = m < 12 ? FS.Ps[m] : FS.Pann, r = clamp(Math.round(40 / ((FS.cs || 1) * D.km)), 3, 40);
        const Pb = S.blur(P, FS.w, FS.h, r, 2), Ps = S.blur(P, FS.w, FS.h, Math.max(1, r >> 3), 1);
        const ratio = Float32Array.from(Ps, (p, i) => (FS.H[i] > 0 ? p / Math.max(1e-3, Pb[i]) : 1));
        return Lab.contours(ratio, FS.w, FS.h, 0.6).filter((pl) => pl.length > 40);
      });
      c.strokeStyle = 'rgba(110,50,10,0.9)'; c.lineWidth = 1.5 * s; c.setLineDash([3 * s, 3 * s]);
      strokeFsLines(FS, sh);
      c.setLineDash([]);
    }
    if (layer === 'ai' || layer === 'biome') {
      const lines = fsLines(FS, 'ai', () => {
        const a = Float32Array.from(FS.AI, (v, i) => (FS.H[i] > 0 ? Math.min(v, 5) : 5));
        return { arid: Lab.contours(a, FS.w, FS.h, 0.2), semi: Lab.contours(a, FS.w, FS.h, 0.5), humid: Lab.contours(a, FS.w, FS.h, 0.65) };
      });
      c.lineWidth = 1.2 * s;
      c.setLineDash([5 * s, 4 * s]);
      c.strokeStyle = 'rgba(80,30,10,0.7)'; strokeFsLines(FS, lines.arid);
      c.strokeStyle = 'rgba(120,80,20,0.55)'; strokeFsLines(FS, lines.semi);
      c.setLineDash([2 * s, 4 * s]);
      c.strokeStyle = 'rgba(20,80,60,0.6)'; strokeFsLines(FS, lines.humid);
      c.setLineDash([]);
    }
    if (layer === 'precip' || layer === 'ai' || layer === 'biome') {
      c.strokeStyle = layer === 'precip' ? 'rgba(10,30,90,0.75)' : 'rgba(30,90,170,0.85)';
      for (const r of riverRuns(D, riverZ(D), 0, 0, GW, GH).map((q) => q.pts)) {
        c.lineWidth = (0.4 + 0.25 * Math.min(r[r.length - 1][3], 6)) * s * Math.min(2, Math.sqrt(view.z));
        strokePts(r);
      }
      if (FS.streams) { c.lineWidth = 0.8 * s; for (const r of FS.streams) strokePts(r); }
    }
    if (layer === 'tect') {
      const T = D.tect;
      const COL = { 1: 'rgba(214,40,40,0.95)', 2: 'rgba(40,110,230,0.95)', 3: 'rgba(40,170,90,0.95)', 4: 'rgba(150,20,60,0.95)' };
      for (const L of T.lines) {
        if (L.kind === 'fault') { c.strokeStyle = 'rgba(20,20,20,0.85)'; c.lineWidth = 1.3 * s; c.setLineDash([6 * s, 3 * s]); strokePts(L.pts); c.setLineDash([]); continue; }
        c.strokeStyle = COL[L.type] || 'rgba(240,240,240,0.9)';
        c.lineWidth = 2.6 * s;
        strokePts(L.pts);
        // boundary symbols: teeth (convergent), ticks (divergent), half-arrows (transform)
        let acc = 0;
        const spacing = 28 / ((rect.w / GW) * view.z);
        c.fillStyle = c.strokeStyle;
        for (let i = 1; i < L.pts.length; i++) {
          const [ax, ay] = L.pts[i - 1], [bx, by] = L.pts[i];
          acc += Math.hypot(bx - ax, by - ay);
          if (acc < spacing) continue;
          acc = 0;
          const [sx, sy] = toScr(bx, by), dx = bx - ax, dy = by - ay, dl = Math.hypot(dx, dy) || 1;
          const tx = dx / dl, ty = dy / dl, nx = -ty, ny = tx, z = 6 * s, X = sx * s, Y = sy * s;
          c.beginPath();
          if (L.type === 1 || L.type === 4) { c.moveTo(X - tx * z * 0.6, Y - ty * z * 0.6); c.lineTo(X + nx * z, Y + ny * z); c.lineTo(X + tx * z * 0.6, Y + ty * z * 0.6); c.closePath(); c.fill(); }
          else if (L.type === 2) { c.moveTo(X - nx * z, Y - ny * z); c.lineTo(X + nx * z, Y + ny * z); c.lineWidth = 1.6 * s; c.stroke(); }
          else if (L.type === 3) { c.moveTo(X + nx * z * 0.5 - tx * z, Y + ny * z * 0.5 - ty * z); c.lineTo(X + nx * z * 0.5 + tx * z, Y + ny * z * 0.5 + ty * z); c.lineTo(X + nx * z * 0.5 + tx * z * 0.4 + nx * z * 0.5, Y + ny * z * 0.5 + ty * z * 0.4 + ny * z * 0.5); c.lineWidth = 1.4 * s; c.stroke(); }
        }
      }
      // volcanoes: ▲ stratovolcano, ◆ shield, ◎ caldera; red = active
      for (const v of T.volc) {
        const [sx, sy] = toScr(v.x, v.y), X = sx * s, Y = sy * s, z = (5 + 4 * v.act) * s;
        if (sx < rect.x - 20 || sy < rect.y - 20 || sx > rect.x + rect.w + 20 || sy > rect.y + rect.h + 20) continue;
        c.fillStyle = v.act > 0.55 ? 'rgba(255,70,30,0.95)' : v.act > 0.2 ? 'rgba(255,170,60,0.95)' : 'rgba(150,150,150,0.95)';
        c.strokeStyle = 'rgba(0,0,0,0.85)';
        c.lineWidth = 1.2 * s;
        c.beginPath();
        if (v.kind === 'caldera') { c.arc(X, Y, z, 0, Math.PI * 2); c.fill(); c.stroke(); c.beginPath(); c.arc(X, Y, z * 0.5, 0, Math.PI * 2); c.stroke(); }
        else if (v.kind === 'shield') { c.moveTo(X, Y - z); c.lineTo(X + z * 1.2, Y); c.lineTo(X, Y + z * 0.6); c.lineTo(X - z * 1.2, Y); c.closePath(); c.fill(); c.stroke(); }
        else { c.moveTo(X, Y - z * 1.1); c.lineTo(X + z, Y + z * 0.7); c.lineTo(X - z, Y + z * 0.7); c.closePath(); c.fill(); c.stroke(); }
      }
    }
    c.strokeStyle = layer === 'wind' || layer === 'current' ? 'rgba(255,255,255,0.6)' : 'rgba(10,14,20,0.7)';
    c.lineWidth = 1.1 * s;
    strokeFsLines(FS, fsLines(FS, 'coast', () => Lab.contours(FS.H, FS.w, FS.h, 0)));
    c.restore();
  }
  const LEG = {
    elev: { title: '標高・水深（白線＝海岸線 0 m、細線＝1000 m 毎の等高線・等深線、−200 m ≈ 大陸棚外縁）', unit: 'm', stops: RAMP.elev, ticks: [-6000, -4000, -2000, 0, 2000, 4000, 6000, 7200] },
    temp: { title: '気温（白破線＝0℃線：凍結・雪線）', unit: '°C', stops: RAMP.temp, ticks: [-20, -10, 0, 10, 20, 30] },
    precip: { title: '降水量（茶破線＝雨陰：周辺平均の60%未満）', unit: 'mm', stops: RAMP.precip, ticks: [0, 400, 800, 1300, 2200, 3500] },
    precipM: { title: '降水量（茶破線＝雨陰：周辺平均の60%未満）', unit: 'mm', stops: RAMP.precipM, ticks: [0, 30, 60, 100, 170, 280, 450] },
    ai: { title: '乾燥指数 AI = (P+S)/PET', unit: '', stops: RAMP.ai, ticks: [0.05, 0.2, 0.5, 0.65, 1, 1.5, 3] },
    wind: { title: '風速（白線＝気流の流線）', unit: 'm/s', stops: RAMP.wind, ticks: [0, 4, 8, 12, 16] },
    current: { title: '海面水温偏差 ΔT（暖流＝赤系・寒流＝青系の流線）', unit: '°C', stops: RAMP.sst, ticks: [-5, -3, -1, 0, 1, 3, 5] },
    tect: { title: '応力（赤＝圧縮・青＝引張）／境界：赤▲収束・青｜発散・緑⇀横ずれ／黒破線＝断層／▲◆◎火山', unit: '', stops: RAMP.stress, ticks: [-1, -0.5, 0, 0.5, 1] },
  };
  function drawLegend() {
    const c = c2, s = dpr, layer = st.overlay, sx = (rect.x + 12) * s, m = mi();
    c.save();
    c.font = `${11 * s}px system-ui,"Hiragino Sans","Noto Sans JP",sans-serif`;
    if (layer === 'biome') {
      const items = BIOMES.slice(1), colW = 176 * s, rowH = 15 * s, rows = Math.ceil(items.length / 2);
      const bw = colW * 2 + 16 * s, bh = rows * rowH + 46 * s, by = (rect.y + rect.h - 12) * s - bh;
      c.fillStyle = 'rgba(8,12,18,0.78)';
      c.fillRect(sx, by, bw, bh);
      c.fillStyle = '#e8eef4';
      c.fillText('バイオーム区分（T・AI・ΔT・傾斜・火山から連続判定）', sx + 8 * s, by + 16 * s);
      items.forEach((b, n) => {
        const x = sx + 8 * s + (n % 2) * colW, y = by + 24 * s + ((n / 2) | 0) * rowH;
        c.fillStyle = css(b.col);
        c.fillRect(x, y, 12 * s, 10 * s);
        c.fillStyle = 'rgba(232,238,244,0.9)';
        c.fillText(b.name, x + 17 * s, y + 9 * s);
      });
      c.font = `${10 * s}px system-ui,sans-serif`;
      c.fillStyle = 'rgba(232,238,244,0.7)';
      c.fillText('破線：AI 0.2（乾燥）/ 0.5（半乾燥）/ 0.65（湿潤）の境界', sx + 8 * s, by + bh - 8 * s);
      c.restore();
      return;
    }
    const L = LEG[layer === 'precip' && m < 12 ? 'precipM' : layer], stops = L.stops;
    const bw = Math.min(440, rect.w - 24) * s, bh = 58 * s, by = (rect.y + rect.h - 12) * s - bh, gx = sx + 10 * s, gw = bw - 20 * s, gy = by + 26 * s;
    c.fillStyle = 'rgba(8,12,18,0.78)';
    c.fillRect(sx, by, bw, bh);
    let unit = L.unit;
    if (layer === 'precip') unit = m < 12 ? 'mm / 月' : 'mm / 年';
    c.fillStyle = '#e8eef4';
    c.font = `${10.5 * s}px system-ui,"Hiragino Sans","Noto Sans JP",sans-serif`;
    c.fillText(`${L.title}　${MJP[m]}${unit ? '　[' + unit + ']' : ''}`, sx + 8 * s, by + 16 * s, bw - 16 * s);
    const vmin = stops[0][0], vmax = stops[stops.length - 1][0];
    const pos = layer === 'ai' ? (v) => Math.log(1 + v * 12) / Math.log(1 + vmax * 12) : (v) => (v - vmin) / (vmax - vmin);
    const g = c.createLinearGradient(gx, 0, gx + gw, 0);
    for (const [v, col] of stops) g.addColorStop(clamp(pos(v), 0, 1), css(col));
    c.fillStyle = g;
    c.fillRect(gx, gy, gw, 10 * s);
    c.fillStyle = 'rgba(232,238,244,0.85)';
    c.font = `${10 * s}px ui-monospace,Menlo,monospace`;
    c.textAlign = 'center';
    for (const t of L.ticks) {
      const x = gx + pos(t) * gw;
      c.fillRect(x - 0.5 * s, gy + 10 * s, 1 * s, 4 * s);
      c.fillText(String(Math.round(t * 100) / 100), x, gy + 24 * s);
    }
    c.restore();
  }

  // ---- animated layers: white wind streaks over the speed heat map; warm / cold current streamlines at sea
  let particles = null, trail = null, trailCtx = null, scr = null, trailClear = true, curMax = 0, curMaxD = null;
  function drawAnim(dt) {
    if (!cache[baseKey()]) return;
    if (!scr || scr.width !== cv2.width || scr.height !== cv2.height) {
      scr = Lab.canvas(cv2.width, cv2.height);
      trail = Lab.canvas(cv2.width, cv2.height);
      trailCtx = trail.getContext('2d');
      needDraw = true;
      trailClear = true;
    }
    if (needDraw) draw2D(scr.getContext('2d'), true);
    if (trailClear) { trailCtx.clearRect(0, 0, trail.width, trail.height); trailClear = false; }
    dt = Math.min(dt, 0.05);
    const isCur = st.overlay === 'current', m = mi();
    if (isCur && curMaxD !== D) {
      const sp = [];
      for (let j = 0; j < D.cur.u.length; j++) sp.push(Math.hypot(D.cur.u[j], D.cur.v[j]));
      sp.sort((a, b) => a - b);
      curMax = Math.max(1e-4, sp[Math.floor(sp.length * 0.97)]);
      curMaxD = D;
    }
    const n = Math.round(clamp((rect.w * rect.h) / (isCur ? 150 : 210), 900, isCur ? 4200 : 3600));
    const x0 = view.x * GW - 0.5, y0 = view.y * GH - 0.5, vw = GW / view.z, vh = GH / view.z;
    const sea = (x, y) => S.samp(D.H, GW, GH, x, y) <= 0;
    const spawn = (p) => {
      for (let tries = 0; tries < 8; tries++) {
        p.x = x0 + Math.random() * vw;
        p.y = y0 + Math.random() * vh;
        if (!isCur || sea(p.x, p.y)) break;
      }
      p.age = 0;
      p.life = 1.2 + Math.random() * 2.6;
    };
    if (!particles || particles.length !== n || particles.kind !== st.overlay) {
      particles = [];
      particles.kind = st.overlay;
      for (let i = 0; i < n; i++) { const p = {}; spawn(p); p.age = Math.random() * p.life; particles.push(p); }
    }
    const t = trailCtx;
    t.globalCompositeOperation = 'destination-in';
    t.fillStyle = `rgba(0,0,0,${Math.pow(isCur ? 0.93 : 0.9, dt * 60).toFixed(3)})`;
    t.fillRect(0, 0, trail.width, trail.height);
    t.globalCompositeOperation = 'source-over';
    t.lineWidth = (isCur ? 1.5 : 1.15) * dpr;
    t.lineCap = 'round';
    const paths = isCur ? [new Path2D(), new Path2D(), new Path2D()] : [new Path2D()];
    const sp = (isCur ? 3.2 / curMax : 2.6) / Math.pow(view.z, 0.75);
    for (const p of particles) {
      let u, v, bucket = 0;
      if (isCur) {
        const r = S.currentAt(D, p.x, p.y, m);
        u = r[0]; v = r[1];
        bucket = r[2] > 0.6 ? 1 : r[2] < -0.6 ? 2 : 0;
      } else [u, v] = S.windAt(D, m, p.x, p.y);
      const nx = p.x + u * sp * dt, ny = p.y + v * sp * dt;
      p.age += dt;
      if (p.age > p.life || nx < x0 || ny < y0 || nx > x0 + vw || ny > y0 + vh || (isCur && !sea(nx, ny))) { spawn(p); continue; }
      const [ax, ay] = toScr(p.x, p.y), [bx, by] = toScr(nx, ny);
      paths[bucket].moveTo(ax * dpr, ay * dpr);
      paths[bucket].lineTo(bx * dpr, by * dpr);
      p.x = nx; p.y = ny;
    }
    const CC = isCur ? ['rgba(236,240,244,0.85)', 'rgba(255,120,60,0.95)', 'rgba(90,200,255,0.95)'] : ['rgba(255,255,255,0.88)'];
    paths.forEach((pa, j) => { t.strokeStyle = CC[j]; t.stroke(pa); });
    c2.setTransform(1, 0, 0, 1, 0, 0);
    c2.drawImage(scr, 0, 0);
    c2.save();
    c2.beginPath(); c2.rect(rect.x * dpr, rect.y * dpr, rect.w * dpr, rect.h * dpr); c2.clip();
    c2.drawImage(trail, 0, 0);
    c2.restore();
    drawPlaces();
    drawLegend();
    scaleBadge();
  }

  const serif = '"Palatino Linotype","Book Antiqua",Palatino,Georgia,"Times New Roman",serif';
  const sans = 'system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif';
  const elevOf = (p) => Math.round(Math.max(0, S.samp(D.H, GW, GH, p.x, p.y)) * S.ZU);
  function drawPlaces() {
    const c = c2, s = dpr, sty = st.style;
    c.save();
    c.beginPath(); c.rect(rect.x * s, rect.y * s, rect.w * s, rect.h * s); c.clip();
    c.textBaseline = 'alphabetic';
    for (const p of places) {
      const [x, y] = toScr(p.x, p.y);
      p._hb = null;
      if (x < rect.x - 60 || y < rect.y - 30 || x > rect.x + rect.w + 60 || y > rect.y + rect.h + 30) continue;
      const X = x * s, Y = y * s, big = p.kind === 'region' || p.kind === 'sea';
      let fs = p.kind === 'region' ? 17 : p.kind === 'sea' ? 13 : p.kind === 'capital' ? 13 : 11;
      let text = p.name;
      const mtn = p.kind === 'peak' || p.kind === 'volcano';
      if (sty === 'aerial' && mtn) text = `${p.name}  ${elevOf(p)}m`;
      if (sty === 'aerial' && !big) text = text.toUpperCase();
      const font = sty === 'old' ? `${big && p.kind === 'region' ? '' : 'italic '}${fs * s}px ${serif}` : sty === 'aerial' ? `${p.kind === 'capital' ? '600 ' : ''}${fs * s}px ${sans}` : `${fs * s}px ${sans}`;
      c.font = font;
      const sp = big ? fs * 0.32 * s : 0;
      const tw = c.measureText(text).width + sp * Math.max(0, [...text].length - 1);
      // marker
      if (!big) {
        if (sty === 'old') {
          c.strokeStyle = 'rgba(58,38,24,0.95)'; c.lineWidth = 0.9 * s;
          if (mtn) { c.beginPath(); c.moveTo(X, Y - 5 * s); c.lineTo(X + 4 * s, Y + 2 * s); c.lineTo(X - 4 * s, Y + 2 * s); c.closePath(); c.fillStyle = p.kind === 'volcano' ? 'rgba(190,80,50,0.95)' : 'rgba(226,206,164,0.95)'; c.fill(); c.stroke(); }
          else {
            c.beginPath(); c.arc(X, Y, (p.kind === 'capital' ? 3.4 : 2.2) * s, 0, 6.2832); c.fillStyle = p.kind === 'capital' ? 'rgba(150,52,32,0.95)' : 'rgba(236,222,186,0.9)'; c.fill(); c.stroke();
            c.beginPath(); c.arc(X, Y, 0.8 * s, 0, 6.2832); c.fillStyle = 'rgba(58,38,24,1)'; c.fill();
          }
        } else if (sty === 'aerial') {
          c.strokeStyle = 'rgba(244,238,222,0.9)'; c.lineWidth = 0.9 * s;
          if (mtn) { c.beginPath(); c.moveTo(X, Y - 3.5 * s); c.lineTo(X + 3.2 * s, Y + 2 * s); c.lineTo(X - 3.2 * s, Y + 2 * s); c.closePath(); if (p.kind === 'volcano') { c.fillStyle = 'rgba(255,110,60,0.9)'; c.fill(); } c.stroke(); }
          else {
            const z = (p.kind === 'capital' ? 4.5 : 3.2) * s;
            c.beginPath();
            for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { c.moveTo(X + dx * z, Y + dy * z * 0.4); c.lineTo(X + dx * z, Y + dy * z); c.lineTo(X + dx * z * 0.4, Y + dy * z); }
            c.stroke();
            c.fillStyle = 'rgba(244,238,222,0.95)'; c.fillRect(X - 0.8 * s, Y - 0.8 * s, 1.6 * s, 1.6 * s);
          }
        }
      }
      const tx = big ? X - tw / 2 : X + 7 * s, ty = big ? Y + fs * 0.35 * s : Y + 4 * s;
      if (editOn()) {
        c.fillStyle = p === selPlace ? 'rgba(10,40,50,0.88)' : 'rgba(6,10,16,0.72)';
        c.fillRect(tx - 4 * s, ty - fs * s, tw + 8 * s, fs * s * 1.35);
        if (p === selPlace) { c.strokeStyle = '#5ff0ff'; c.lineWidth = 1 * s; c.strokeRect(tx - 4 * s, ty - fs * s, tw + 8 * s, fs * s * 1.35); }
      }
      const fill = editOn() ? '#f2f6fa' : sty === 'old' ? (big ? 'rgba(58,38,24,0.72)' : 'rgba(58,38,24,0.96)') : big ? 'rgba(222,214,190,0.62)' : 'rgba(240,234,218,0.94)';
      const halo = sty === 'old' && !editOn() ? 'rgba(236,220,182,0.78)' : null;
      if (sty === 'aerial') { c.shadowColor = 'rgba(0,0,0,0.8)'; c.shadowBlur = 3 * s; }
      let cx = tx;
      for (const ch of sp ? [...text] : [text]) {
        if (halo) { c.strokeStyle = halo; c.lineWidth = 3 * s; c.lineJoin = 'round'; c.strokeText(ch, cx, ty); }
        c.fillStyle = fill;
        c.fillText(ch, cx, ty);
        cx += c.measureText(ch).width + sp;
      }
      c.shadowBlur = 0;
      p._hb = [Math.min(x - 6, tx / s - 4), (ty / s) - fs - 2, Math.max(x + 6, tx / s + tw / s + 4), ty / s + fs * 0.4 + 2];
    }
    c.restore();
  }
  function hitPlace(cx, cy) {
    for (let i = places.length - 1; i >= 0; i--) {
      const b = places[i]._hb;
      if (b && cx >= b[0] && cx <= b[2] && cy >= b[1] && cy <= b[3]) return places[i];
    }
    return null;
  }

  // ---- editor popup (data mode): add / rename / delete; position adjustment is a drag on the label
  let edit = null;
  function initEditor() {
    editEl = document.createElement('div');
    editEl.className = 'mapedit';
    editEl.style.display = 'none';
    editEl.innerHTML = `<div class="et"></div><input type="text" maxlength="40" placeholder="地名を入力"><select>
      <option value="town">町・都市</option><option value="capital">首都</option><option value="peak">山・峰</option><option value="volcano">火山</option><option value="region">地方・島</option><option value="sea">海・湾</option></select>
      <div class="eb"><button data-a="ok" class="primary">保存</button><button data-a="del" class="btn">削除</button><button data-a="x" class="btn">閉じる</button></div>`;
    host.appendChild(editEl);
    const inp = editEl.querySelector('input'), sel = editEl.querySelector('select');
    editEl.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') save();
      if (e.key === 'Escape') closeEditor();
    });
    editEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    const save = () => {
      const name = inp.value.trim();
      if (!edit) return;
      if (!name) { closeEditor(); return; }
      if (edit.p) { edit.p.name = name; edit.p.kind = sel.value; }
      else places.push({ id: Date.now(), x: edit.x, y: edit.y, name, kind: sel.value });
      placesVer++;
      closeEditor();
    };
    editEl.querySelector('[data-a=ok]').onclick = save;
    editEl.querySelector('[data-a=x]').onclick = closeEditor;
    editEl.querySelector('[data-a=del]').onclick = () => {
      if (edit && edit.p) { places = places.filter((q) => q !== edit.p); placesVer++; }
      closeEditor();
    };
    infoEl = document.createElement('div');
    infoEl.className = 'mapinfo';
    infoEl.style.display = 'none';
    host.appendChild(infoEl);
    hintEl = document.createElement('div');
    hintEl.className = 'maphint';
    hintEl.style.display = 'none';
    hintEl.textContent = '地名編集：地図をクリック＝地名を追加／ラベルをクリック＝名称の編集・削除／ラベルをドラッグ＝位置調整（全スタイルに反映）';
    host.appendChild(hintEl);
  }
  function openEditor(p, sx, sy, gx, gy) {
    edit = { p, x: gx, y: gy };
    selPlace = p;
    const inp = editEl.querySelector('input'), sel = editEl.querySelector('select');
    editEl.querySelector('.et').textContent = p ? '地名を編集' : `新しい地名（標高 ${Math.round(Math.max(0, S.samp(D.H, GW, GH, gx, gy)) * S.ZU)} m）`;
    inp.value = p ? p.name : '';
    sel.value = p ? p.kind : D.H[clamp(Math.round(gy), 0, GH - 1) * GW + clamp(Math.round(gx), 0, GW - 1)] > 0 ? 'town' : 'sea';
    editEl.querySelector('[data-a=del]').style.display = p ? '' : 'none';
    editEl.style.display = '';
    editEl.style.left = clamp(sx + 12, 8, innerWidth - 250) + 'px';
    editEl.style.top = clamp(sy + 12, 60, innerHeight - 150) + 'px';
    needDraw = true;
    setTimeout(() => { inp.focus(); inp.select(); }, 0);
  }
  function closeEditor() {
    if (!editEl) return;
    editEl.style.display = 'none';
    edit = null;
    selPlace = null;
    needDraw = true;
  }
  // hover read-out of the simulated variables (data mode)
  const DIRS = ['北', '北北東', '北東', '東北東', '東', '東南東', '南東', '南南東', '南', '南南西', '南西', '西南西', '西', '西北西', '北西', '北北西'];
  // 地形特記: landform notes judged automatically from the simulation fields at the hovered base cell
  function terrainNotes(x, y, m) {
    const bi = clamp(Math.round(y), 0, GH - 1) * GW + clamp(Math.round(x), 0, GW - 1), T = D.tect, out = [];
    const land = D.H[bi] > 0, lake = D.lake[bi];
    if (!D._nd) {
      const fm = new Uint8Array(N);
      for (const L of T.lines) if (L.kind === 'fault') for (const [px, py] of L.pts) fm[clamp(Math.round(py), 0, GH - 1) * GW + clamp(Math.round(px), 0, GW - 1)] = 1;
      const ox = new Uint8Array(N);
      for (const o of D.oxbows) for (const [px, py] of o.pts) ox[clamp(Math.round(py), 0, GH - 1) * GW + clamp(Math.round(px), 0, GW - 1)] = 1;
      const hd = new Uint8Array(N);
      for (const r of D.rivers) if (r[0][3] <= 1) hd[clamp(Math.round(r[0][1]), 0, GH - 1) * GW + clamp(Math.round(r[0][0]), 0, GW - 1)] = 1;
      D._nd = { fault: Lab.distField(fm, GW, GH), ria: Lab.distField(D.ria || new Uint8Array(N), GW, GH), ox: Lab.distField(ox, GW, GH), head: Lab.distField(hd, GW, GH), bfill: S.blur(D.basinFill, GW, GH, 2, 1) };
    }
    const nd = D._nd, km = D.km;
    // crust & volcanoes
    for (const v of T.volc) {
      const r = Math.hypot(x - v.x, y - v.y) / v.R;
      if (r > 1) continue;
      if (v.kind === 'caldera' && r < v.rc + 0.06) out.push(lake ? 'カルデラ湖' : 'カルデラ');
      else out.push((v.act > 0.45 ? '活火山' : '休火山') + (v.kind === 'shield' ? '（盾状火山）' : v.kind === 'caldera' ? '（カルデラ外輪山）' : '（成層火山）'));
      break;
    }
    const bt = T.btype[bi], sd = Math.abs(T.sdist[bi]);
    if (land && (bt === 1 || bt === 4) && D.H[bi] > 0.12 && T.stress[bi] > 0.25) out.push('造山帯（褶曲山脈）');
    if (bt === 2 && sd < 30 && (land || lake)) out.push(lake ? '構造湖（地溝湖）' : '地溝帯（リフトバレー）');
    else if (lake && nd.fault[bi] * km < 6) out.push('構造湖');
    if (land && nd.fault[bi] * km < 4) out.push(bt === 3 ? '横ずれ断層／断層谷' : '断層崖／断層谷');
    if (!land && !lake && T.Ut[bi] < -1500) out.push('海溝');
    // large landforms (judged from rock hardness R, slope and the sediment budget — no forced shapes)
    const slp = D.SL[bi] * D.kz, Rh = D.R[bi];
    if (land && Rh > 0.6 && D.H[bi] > 0.06 && slp < 0.06) out.push('台地／高原（硬い岩盤の平坦面）');
    if (land && Rh > 0.55 && slp > 0.14 && D.H[bi] > 0.04) out.push('急崖（侵食に抗する硬岩の崖）');
    if (land && nd.bfill[bi] > 0.0004 && slp < 0.03) out.push('盆地（堆積で平坦化した底）');
    if (land && D.fan[bi] > 0.002) out.push('扇状地');
    if (land && D.H[bi] > 0.06 && slp > 0.12 && D.acc[bi] > D.Fth * 0.08) out.push('渓谷／V字谷');
    // rivers: from the source to the sea
    if (land && nd.head[bi] * km < 1.5 + km) out.push('源流');
    if (land && D.RV[bi] && D.strahler[bi] >= Math.max(4, (D.maxOrder || 4) - 1)) out.push('大河（本流）');
    const fpv = land ? D.fp[bi] : 0;
    if (fpv === 1) out.push('谷底平野');
    else if (fpv === 2) out.push(D.H[bi] < 0.03 ? '氾濫平野（沖積平野）' : '氾濫平野');
    else if (fpv === 3) out.push('河岸段丘');
    else if (fpv === 4) out.push('後背湿地');
    if (land && D.levee[bi] > 0.1) out.push('自然堤防');
    if (nd.ox[bi] * km < 1.2 + km) out.push('旧河道（三日月湖／河跡湖）');
    if (D.delta[bi] > 0.3 && (land || D.H[bi] > -0.01)) out.push('三角州（デルタ）');
    if (nd.ria[bi] < 2.5 && (D.ria && D.riaCells > 0)) out.push('入り江（リアス海岸）');
    if (land && D.dune[bi] > 0.2) out.push('海岸砂丘');
    if (land && D.backDune[bi]) out.push('砂丘背後の湿地');
    if (D.cliff[bi] > 0.4) out.push('海食崖');
    if (D.sand[bi] > 0.5) out.push('砂嘴／砂州');
    if (D.lagF[bi] > 0.4) out.push('ラグーン（潟湖）');
    if (!land && !lake) {
      const [cu, cv, dts, up] = S.currentAt(D, x, y, m);
      const spd = Math.hypot(cu, cv);
      if (up > 0.2) out.push('沿岸湧昇域');
      if (dts > 1.2 && spd > 0.25) out.push('暖流');
      else if (dts < -1.2 && spd > 0.2) out.push('寒流');
    }
    return [...new Set(out)];
  }
  function hover(e) {
    if (isHex() || !D || !inRect(e.clientX, e.clientY) || edit || (isOld() && !editOn())) { infoEl.style.display = 'none'; return; }
    if (editOn()) cv2.style.cursor = hitPlace(e.clientX, e.clientY) ? 'move' : 'crosshair';
    if (!isAer()) { infoEl.style.display = 'none'; return; }
    const [x, y] = toCell(e.clientX, e.clientY);
    let FS = D, fx = x, fy = y;
    if (det && det.FS && view.z >= 1.5) {
      const F = det.FS, ux = (x + 0.5 - F.x0) / F.cs - 0.5, uy = (y + 0.5 - F.y0) / F.cs - 0.5;
      if (ux >= 0 && uy >= 0 && ux <= F.w - 1 && uy <= F.h - 1) { FS = F; fx = ux; fy = uy; }
    }
    const m = mi(), sp = (a) => S.samp(a, FS.w, FS.h, fx, fy);
    const i = clamp(Math.round(fy), 0, FS.h - 1) * FS.w + clamp(Math.round(fx), 0, FS.w - 1);
    const z = sp(FS.H) * S.ZU, T = m < 12 ? sp(FS.Ts[m]) : sp(FS.Tann), P = m < 12 ? sp(FS.Ps[m]) : sp(FS.Pann);
    const [u, v] = S.windAt(D, m, x, y), wsp = Math.hypot(u, v);
    const from = (Math.atan2(-u, v) * 180) / Math.PI; // direction the wind blows FROM (north = up)
    const dir = DIRS[Math.round((((from % 360) + 360) % 360) / 22.5) % 16];
    const land = FS.H[i] > 0, lake = FS.lakeF[i] > 0.5;
    const bi = clamp(Math.round(y), 0, GH - 1) * GW + clamp(Math.round(x), 0, GW - 1);
    const [cu, cv, dts] = S.currentAt(D, x, y, mi());
    const T_ = D.tect, pl = T_.plate[bi], btxt = T_.BT_JP[T_.btype[bi]] || '—', stv = D.stress[bi];
    let html = `<b>${land ? BIOMES[FS.bio[i]].name : lake ? (FS.lagF[i] > 0.4 ? '潟湖' : FS.saltF[i] > 0.4 ? '塩湖' : '湖') : '海'}</b><br>`;
    const zl = lake && FS.zl ? FS.zl[i] * S.ZU : 0;
    html += land ? `標高 ${Math.max(0, z).toFixed(0)} m・傾斜 ${S.slopeDeg(sp(FS.GX), sp(FS.GY), FS.kz).toFixed(1)}°<br>`
      : lake && zl > 0 ? `湖面標高 ${zl.toFixed(0)} m・水深 ${Math.max(0, -FS.H[i] * S.ZU).toFixed(0)} m（湖底 ${(zl + FS.H[i] * S.ZU).toFixed(0)} m）<br>`
      : `水深 ${Math.max(0, -z).toFixed(0)} m${lake ? '（湖面 0 m）' : ''}<br>`;
    html += `気温 ${T.toFixed(1)} °C・降水量 ${P.toFixed(0)} mm/${m < 12 ? '月' : '年'}（${MJP[m]}）<br>`;
    if (land) html += `乾燥指数 AI ${monthAI(FS, m, i).toFixed(2)}・土壌水分 S ${FS.S[i].toFixed(0)}<br>`;
    html += `風 ${dir}の風 ${wsp.toFixed(1)} m/s<br>`;
    if (!land && !lake) html += `海流 ${(Math.hypot(cu, cv) * 100).toFixed(0)} cm/s・海面水温偏差 ${dts >= 0 ? '+' : ''}${dts.toFixed(1)} °C<br>`;
    const notes = terrainNotes(x, y, m);
    if (notes.length) html += `<span class="tnote">地形特記：${notes.join('・')}</span><br>`;
    html += `<span style="opacity:.75">プレート${'ABCD'[pl % 4]}・${btxt}・応力 ${stv >= 0 ? '圧縮' : '引張'} ${Math.abs(stv).toFixed(2)}</span>`;
    infoEl.innerHTML = html;
    infoEl.style.display = '';
    infoEl.style.left = Math.min(e.clientX + 16, innerWidth - 250) + 'px';
    infoEl.style.top = Math.min(e.clientY + 16, innerHeight - 170) + 'px';
  }

  /* ======================= HEX TERRAIN — instanced WebGL ======================= */
  let inst = null, PG = {}, prismBuf, prismCount = 0, instBuf, instCount = 0, triBuf, hexR = 1, hud = null, sysEl = null, tags = [], fb = null;
  const cam = { yaw: 0.6, pitch: 0.82, dist: 170, tYaw: 0.6, tPitch: 0.82, tDist: 170, idle: 0, fx: 0, fz: 0, tfx: 0, tfz: 0 };
  let hexInfo = { totW: 160, totH: 120 }, tagVer = -1;
  function resetCam() { Object.assign(cam, { tYaw: 0.6, tPitch: 0.82, tDist: 170, tfx: 0, tfz: 0, idle: 0 }); }
  const BG = [0.11, 0.14, 0.18];
  function initGL() {
    hud = document.createElement('div');
    hud.className = 'hexhud';
    hud.style.display = 'none';
    sysEl = document.createElement('div');
    sysEl.className = 'hexsys';
    hud.appendChild(sysEl);
    host.appendChild(hud);
    gl = glcv.getContext('webgl', { antialias: true, alpha: false });
    if (!gl) { sysEl.textContent = 'WEBGL UNAVAILABLE'; return; }
    inst = gl.getExtension('ANGLE_instanced_arrays');
    if (!inst) { sysEl.textContent = 'INSTANCING UNAVAILABLE'; return; }
    const HV = `attribute vec3 p;attribute vec3 n;attribute vec2 aux;attribute vec4 iA;attribute vec2 iB;
      uniform mat4 mvp;uniform float uR;uniform float uHS;
      varying vec3 vW;varying vec3 vN;varying vec2 vAux;varying float vY;varying vec4 vI;varying vec2 vB;
      void main(){float hz=(iB.x>1.5&&iB.x<2.5)?1.0+(iA.z-1.0)*uHS:iA.z;vec3 w=vec3(iA.x+p.x*uR,p.y*hz,iA.y+p.z*uR);vW=w;vN=n;vAux=aux;vY=p.y;vI=iA;vB=iB;gl_Position=mvp*vec4(w,1.0);}`;
    const HF = `precision highp float;
      varying vec3 vW;varying vec3 vN;varying vec2 vAux;varying float vY;varying vec4 vI;varying vec2 vB;
      uniform vec3 uCam;uniform float uEmis;uniform vec3 uBg;uniform float uT;
      void main(){
        float type=vB.x,occ=vB.y,lum=vI.w;bool top=vAux.y>0.5;
        bool lnd=type>0.5&&type<2.5,riv=type>2.5; // coastal rings share the land palette
        vec3 base;
        if(type<0.5)base=mix(vec3(0.17,0.22,0.27),vec3(0.05,0.07,0.11),lum);
        else if(riv)base=vec3(0.1,0.17,0.24);
        else base=mix(vec3(0.56,0.64,0.74),vec3(0.97,0.99,1.0),lum);
        vec3 L=normalize(vec3(-0.45,0.85,0.35));
        float dif=0.62+0.38*max(dot(vN,L),0.0);
        float ao=top?1.0-0.45*occ:mix(0.3,1.0,pow(vY,0.65));
        float e;
        if(top)e=1.0-smoothstep(0.0,0.14,vAux.x);
        else{float vx=min(vAux.x,1.0-vAux.x);e=max((1.0-smoothstep(0.0,0.045,vx))*0.55,smoothstep(0.94,1.0,vY));}
        float ga=lnd?0.2+0.8*lum:(riv?0.45:(type>0.5?0.1:0.035));
        vec3 glow=vec3(0.78,0.9,1.0);
        vec3 emis=(riv?vec3(0.45,0.75,1.0):glow)*e*ga;
        if(lnd&&top)emis+=base*smoothstep(0.45,1.0,lum)*0.35;
        float sweep=exp(-pow(fract(vW.x*0.006-uT*0.05)-0.5,2.0)*900.0)*0.12;
        emis+=glow*sweep*(type>0.5?1.0:0.3);
        if(uEmis>0.5){gl_FragColor=vec4(emis*(lnd?1.3:(riv?0.9:0.5)),1.0);return;}
        vec3 col=base*dif*ao*(top?1.0:0.7)+emis*0.85;
        float d=length(uCam-vW);
        col=mix(col,uBg,smoothstep(140.0,460.0,d)*0.85);
        gl_FragColor=vec4(col,1.0);}`;
    PG.hex = Lab.GL.program(gl, HV, HF);
    const QV = `attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.0,1.0);}`;
    PG.bg = Lab.GL.program(gl, QV, `precision highp float;varying vec2 v;uniform vec2 uRes;
      void main(){vec2 q=v*vec2(uRes.x/uRes.y,1.0);float r=length(q);
        vec3 c=mix(vec3(0.16,0.2,0.25),vec3(0.065,0.085,0.115),smoothstep(0.0,1.5,r));
        gl_FragColor=vec4(c,1.0);}`);
    PG.blur = Lab.GL.program(gl, QV, `precision mediump float;varying vec2 v;uniform sampler2D uT;uniform vec2 uD;uniform float uI;
      void main(){vec2 uv=v*0.5+0.5;vec3 c=texture2D(uT,uv).rgb*0.227;
        c+=(texture2D(uT,uv+uD*1.384).rgb+texture2D(uT,uv-uD*1.384).rgb)*0.316;
        c+=(texture2D(uT,uv+uD*3.23).rgb+texture2D(uT,uv-uD*3.23).rgb)*0.07;
        gl_FragColor=vec4(c*uI,1.0);}`);
    triBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, triBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const pm = prismMesh();
    prismCount = pm.length / 8;
    prismBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, prismBuf);
    gl.bufferData(gl.ARRAY_BUFFER, pm, gl.STATIC_DRAW);
    instBuf = gl.createBuffer();
    // orbit (left drag), focus pan (middle drag / Shift+left / right drag), zoom (wheel / pinch)
    const ptrs = new Map();
    let pinch0 = 0, dist0 = 0, mode = 'rot';
    glcv.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }); // no autoscroll
    glcv.addEventListener('auxclick', (e) => e.preventDefault());
    glcv.addEventListener('contextmenu', (e) => e.preventDefault());
    glcv.addEventListener('pointerdown', (e) => {
      glcv.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      mode = e.button === 1 || e.button === 2 || (e.button === 0 && e.shiftKey) ? 'pan' : 'rot';
      glcv.style.cursor = mode === 'pan' ? 'move' : 'grabbing';
      if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        pinch0 = Math.hypot(a[0] - b[0], a[1] - b[1]);
        dist0 = cam.tDist;
      }
    });
    glcv.addEventListener('pointermove', (e) => {
      if (!ptrs.has(e.pointerId)) return;
      const prev = ptrs.get(e.pointerId);
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      cam.idle = 0;
      const dx = e.clientX - prev[0], dy = e.clientY - prev[1];
      if (ptrs.size === 1 && mode === 'pan') {
        // move the look-at point on the ground plane, in camera-relative directions (grab-the-map feel)
        const k2 = (cam.dist * 0.0019) / Math.max(0.35, Math.sin(cam.pitch) * 0.6 + 0.4);
        const rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw), fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw);
        cam.tfx -= (rx * dx - fx * dy) * k2;
        cam.tfz -= (rz * dx - fz * dy) * k2;
        cam.tfx = clamp(cam.tfx, -hexInfo.totW / 2, hexInfo.totW / 2);
        cam.tfz = clamp(cam.tfz, -hexInfo.totH / 2, hexInfo.totH / 2);
      } else if (ptrs.size === 1) {
        cam.tYaw -= dx * 0.006;
        cam.tPitch = clamp(cam.tPitch + dy * 0.005, 0.15, 1.45);
      } else if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        cam.tDist = clamp((dist0 * pinch0) / Math.max(Math.hypot(a[0] - b[0], a[1] - b[1]), 1), 40, 420);
      }
    });
    const up = (e) => { ptrs.delete(e.pointerId); if (!ptrs.size) glcv.style.cursor = 'grab'; };
    glcv.style.cursor = 'grab';
    glcv.addEventListener('pointerup', up);
    glcv.addEventListener('pointercancel', up);
    glcv.addEventListener('wheel', (e) => {
      e.preventDefault();
      cam.idle = 0;
      cam.tDist = clamp(cam.tDist * Math.exp(e.deltaY * 0.001), 40, 420);
    }, { passive: false });
  }
  // unit flat-top hexagonal prism (y 0..1). aux.x = edge coord (top: 0 rim → 1 centre; side: 0..1 across), aux.y = top flag
  function prismMesh() {
    const v = [], g = 0.92;
    const C = (i) => { const a = ((i % 6) * Math.PI) / 3; return [Math.cos(a) * g, Math.sin(a) * g]; };
    const push = (x, y, z, nx, ny, nz, u, t) => v.push(x, y, z, nx, ny, nz, u, t);
    for (let i = 0; i < 6; i++) {
      const a = C(i), b = C(i + 1);
      push(0, 1, 0, 0, 1, 0, 1, 1); push(a[0], 1, a[1], 0, 1, 0, 0, 1); push(b[0], 1, b[1], 0, 1, 0, 0, 1);
      const na = ((i + 0.5) * Math.PI) / 3, nx = Math.cos(na), nz = Math.sin(na);
      push(a[0], 0, a[1], nx, 0, nz, 0, 0); push(b[0], 0, b[1], nx, 0, nz, 1, 0); push(b[0], 1, b[1], nx, 0, nz, 1, 0);
      push(a[0], 0, a[1], nx, 0, nz, 0, 0); push(b[0], 1, b[1], nx, 0, nz, 1, 0); push(a[0], 1, a[1], nx, 0, nz, 0, 0);
    }
    return new Float32Array(v);
  }
  function buildHex() {
    voxDirty = false;
    if (!gl || !inst) return;
    const cols = { lo: 64, mid: 96, hi: 136 }[st.vres];
    const S3 = Math.sqrt(3), worldW = 160;
    hexR = worldW / (cols * 1.5 + 0.5);
    const rows = Math.round((cols * 1.5 * GH) / GW / S3);
    const totW = cols * 1.5 * hexR, totH = rows * S3 * hexR;
    const NN = cols * rows, lk = new Uint8Array(NN), hv = new Float32Array(NN), px = new Float32Array(NN), pz = new Float32Array(NN);
    for (let c = 0; c < cols; c++)
      for (let r = 0; r < rows; r++) {
        const i = r * cols + c;
        px[i] = c * 1.5 * hexR;
        pz[i] = r * S3 * hexR + (c & 1 ? (S3 / 2) * hexR : 0);
        hv[i] = bilerp(D.Hs, GW, GH, (px[i] / totW) * GW - 0.5, (pz[i] / totH) * GH - 0.5); // lakes at z_lake
        lk[i] = bilerp(D.lakeF, GW, GH, (px[i] / totW) * GW - 0.5, (pz[i] / totH) * GH - 0.5) > 0.5 && D.lagF[clamp(Math.round((pz[i] / totH) * GH - 0.5), 0, GH - 1) * GW + clamp(Math.round((px[i] / totW) * GW - 0.5), 0, GW - 1)] < 0.4 ? 1 : 0;
      }
    const nb = (c, r) => {
      const o = c & 1 ? [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [0, -1]] : [[1, -1], [1, 0], [0, 1], [-1, 0], [-1, -1], [0, -1]];
      const out = [];
      for (const [dc, dr] of o) {
        const cc = c + dc, rr = r + dr;
        if (cc >= 0 && rr >= 0 && cc < cols && rr < rows) out.push(rr * cols + cc);
      }
      return out;
    };
    // hex distance from the sea (BFS) → coastal rings
    const dist = new Int16Array(NN).fill(-1), q = [];
    for (let i = 0; i < NN; i++) if (hv[i] <= 0 && !lk[i]) { dist[i] = 0; q.push(i); }
    for (let h = 0; h < q.length; h++) {
      const i = q[h];
      for (const j of nb(i % cols, (i / cols) | 0)) if (dist[j] < 0) { dist[j] = dist[i] + 1; q.push(j); }
    }
    const HT = new Float32Array(NN), TY = new Uint8Array(NN);
    for (let i = 0; i < NN; i++) {
      const h = hv[i];
      // sea: flat surface, or (海の深さを反映) the sea floor relief — shelf high, basins & trenches low.
      // The coastal ring starts from a clear step above the sea so the land / sea boundary reads at a glance.
      if (lk[i]) { TY[i] = 3; HT[i] = h > 0 ? 0.9 + Math.pow(h, 1.05) * 17 : 0.5; } // lake: water prisms at z_lake
      else if (h <= 0) { TY[i] = 0; HT[i] = st.seaDepth ? Math.max(0.03, 0.36 + h * 0.95) : 0.16; }
      else if (dist[i] <= 2) { TY[i] = 1; HT[i] = 0.68 + Math.min(h, 0.2) * 2.5 + (dist[i] - 1) * 0.14; }
      else { TY[i] = 2; HT[i] = 1.0 + Math.pow(h, 1.05) * 17; } // (H up to ZTOP/ZU = 1.8)
    }
    // major rivers become sunken channels of dark water cells
    const step = GW / cols / 1.5;
    for (let i = 0; i < NN; i++) {
      if (TY[i] !== 2) continue;
      const gx = (px[i] / totW) * GW, gy = (pz[i] / totH) * GH;
      let rv = 0;
      for (let r = -1; r <= 1; r++)
        for (let q = -1; q <= 1; q++) {
          const xx = clamp(Math.round(gx + q * step * 0.5), 0, GW - 1), yy = clamp(Math.round(gy + r * step * 0.5), 0, GH - 1);
          rv = Math.max(rv, D.RV[yy * GW + xx]);
        }
      if (rv >= 3) { TY[i] = 3; HT[i] = 0.55 + Math.min(hv[i], 0.3) * 1.5; }
    }
    const data = new Float32Array(NN * 6);
    for (let i = 0; i < NN; i++) {
      let occ = 0;
      for (const j of nb(i % cols, (i / cols) | 0)) occ += Math.max(0, HT[j] - HT[i]);
      const o = i * 6;
      data[o] = px[i] - totW / 2;
      data[o + 1] = pz[i] - totH / 2;
      data[o + 2] = HT[i];
      let lum = TY[i] === 2 || TY[i] === 1 ? Math.pow(clamp(hv[i] / 1.3, 0, 1), 0.8) : TY[i] === 0 && st.seaDepth ? clamp(-hv[i] / 0.45, 0, 1) : 0;
      if (TY[i] === 2) {
        // seasonal snow cover lights the prism tops up
        const gx = (px[i] / totW) * GW - 0.5, gy = (pz[i] / totH) * GH - 0.5;
        const bi = clamp(Math.round(gy), 0, GH - 1) * GW + clamp(Math.round(gx), 0, GW - 1);
        const snow = mi() < 12 ? D.snow[mi()][bi] : D.perm[bi];
        if (snow > 110) lum = Math.max(lum, 0.98);
      }
      data[o + 3] = lum;
      data[o + 4] = TY[i];
      data[o + 5] = clamp(occ / 9, 0, 1);
    }
    instCount = NN;
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    hexInfo = { cols, rows, totW, totH, HT, TY, S3 };
    tagVer = -1;
    sysEl.innerHTML = `<b>TERRAIN ANALYSIS OS</b> &nbsp;v10.0<br>SECTOR ${D.seed.toString(16).toUpperCase().padStart(8, '0')} · HEX ${cols}×${rows} · ${D.Lx} KM<br>ELEV MODEL PLATES+ISOSTASY+DINF+DELTARCM · LAT ${D.phiC.toFixed(1)}N<br>MONTH ${mi() < 12 ? String(mi() + 1).padStart(2, '0') : 'ANNUAL'} · SNOW CELLS MARKED · SEA ${st.seaDepth ? 'BATHYMETRY' : 'FLAT'}<br>MMB / SHIFT+DRAG: PAN FOCUS`;
  }
  // floating labels follow the shared place list (rebuilt whenever a name is added / edited / moved)
  function hexTags() {
    for (const t of tags) t.el.remove();
    tags = [];
    if (!hexInfo.HT) return;
    const { cols, rows, totW, totH, HT, TY, S3 } = hexInfo;
    for (const p of places) {
      const c = clamp(Math.round((((p.x + 0.5) / GW) * totW) / (1.5 * hexR)), 0, cols - 1);
      const r = clamp(Math.round((((p.y + 0.5) / GH) * totH - (c & 1 ? (S3 / 2) * hexR : 0)) / (S3 * hexR)), 0, rows - 1);
      const i = r * cols + c;
      const el = document.createElement('div');
      el.className = 'hextag';
      const pre = { capital: 'HQ // ', town: 'OUTPOST // ', peak: 'RIDGE // ', region: 'REGION // ', sea: 'SEA // ' }[p.kind] || '';
      const span = document.createElement('span');
      span.textContent = pre + p.name.toUpperCase() + (p.kind === 'peak' ? `  ALT ${elevOf(p)}M` : '');
      el.appendChild(span);
      hud.appendChild(el);
      tags.push({ el, p: [c * 1.5 * hexR - totW / 2, HT[i], r * S3 * hexR + (c & 1 ? (S3 / 2) * hexR : 0) - totH / 2], land: TY[i] === 2 });
    }
    tagVer = placesVer;
  }
  function target(w, h, depth) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    let rb = null;
    if (depth) {
      rb = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { t, f, rb };
  }
  function ensureBloom(w, h) {
    const bw = Math.max(2, Math.ceil(w / 4)), bh = Math.max(2, Math.ceil(h / 4));
    if (fb && fb.w === bw && fb.h === bh) return;
    if (fb) for (const x of [fb.e, fb.b]) { gl.deleteTexture(x.t); gl.deleteFramebuffer(x.f); if (x.rb) gl.deleteRenderbuffer(x.rb); }
    fb = { w: bw, h: bh, e: target(bw, bh, true), b: target(bw, bh, false) };
  }
  function quad(prog) {
    gl.bindBuffer(gl.ARRAY_BUFFER, triBuf);
    const a = prog.a('p');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disableVertexAttribArray(a);
  }
  function blur(src, dst, dx, dy, intensity) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.f : null);
    gl.useProgram(PG.blur.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src);
    gl.uniform1i(PG.blur.u.uT, 0);
    gl.uniform2f(PG.blur.u.uD, dx, dy);
    gl.uniform1f(PG.blur.u.uI, intensity);
    quad(PG.blur);
  }
  function drawPrisms(mvp, eye, t, emis) {
    const pr = PG.hex;
    gl.useProgram(pr.p);
    gl.uniformMatrix4fv(pr.u.mvp, false, mvp);
    gl.uniform1f(pr.u.uR, hexR);
    gl.uniform3fv(pr.u.uCam, eye);
    gl.uniform1f(pr.u.uEmis, emis);
    gl.uniform3fv(pr.u.uBg, BG);
    gl.uniform1f(pr.u.uT, t);
    gl.uniform1f(pr.u.uHS, st.relief);
    gl.bindBuffer(gl.ARRAY_BUFFER, prismBuf);
    const la = [['p', 3, 0], ['n', 3, 12], ['aux', 2, 24]].map(([nm, sz, off]) => {
      const l = pr.a(nm);
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, sz, gl.FLOAT, false, 32, off);
      return l;
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    const li = [['iA', 4, 0], ['iB', 2, 16]].map(([nm, sz, off]) => {
      const l = pr.a(nm);
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, sz, gl.FLOAT, false, 24, off);
      inst.vertexAttribDivisorANGLE(l, 1);
      return l;
    });
    inst.drawArraysInstancedANGLE(gl.TRIANGLES, 0, prismCount, instCount);
    for (const l of li) { inst.vertexAttribDivisorANGLE(l, 0); gl.disableVertexAttribArray(l); }
    for (const l of la) gl.disableVertexAttribArray(l);
  }
  function drawHex(t, dt) {
    if (!gl || !inst) return;
    cam.idle += dt;
    if (cam.idle > 2.5) cam.tYaw += dt * 0.06;
    const f = 1 - Math.exp(-dt * 8);
    cam.yaw += (cam.tYaw - cam.yaw) * f;
    cam.pitch += (cam.tPitch - cam.pitch) * f;
    cam.dist += (cam.tDist - cam.dist) * f;
    cam.fx += (cam.tfx - cam.fx) * f;
    cam.fz += (cam.tfz - cam.fz) * f;
    if (tagVer !== placesVer) hexTags();
    const tg = [cam.fx, 3, cam.fz];
    const eye = [tg[0] + cam.dist * Math.cos(cam.pitch) * Math.sin(cam.yaw), tg[1] + cam.dist * Math.sin(cam.pitch), tg[2] + cam.dist * Math.cos(cam.pitch) * Math.cos(cam.yaw)];
    const w = glcv.width, h = glcv.height;
    const mvp = Lab.GL.mul(Lab.GL.persp(0.7, w / h, 1, 1500), Lab.GL.lookAt(eye, tg, [0, 1, 0]));
    ensureBloom(w, h);
    // 1) emissive pass at 1/4 res
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb.e.f);
    gl.viewport(0, 0, fb.w, fb.h);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    drawPrisms(mvp, eye, t, 1);
    gl.disable(gl.DEPTH_TEST);
    // 2) separable gaussian, two rounds
    blur(fb.e.t, fb.b, 1 / fb.w, 0, 1);
    blur(fb.b.t, fb.e, 0, 1 / fb.h, 1);
    blur(fb.e.t, fb.b, 2 / fb.w, 0, 1);
    blur(fb.b.t, fb.e, 0, 2 / fb.h, 1);
    // 3) main pass (MSAA default framebuffer)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(PG.bg.p);
    gl.uniform2f(PG.bg.u.uRes, w, h);
    quad(PG.bg);
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    drawPrisms(mvp, eye, t, 0);
    gl.disable(gl.DEPTH_TEST);
    // 4) additive bloom
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    blur(fb.e.t, null, 0, 0, 0.6);
    gl.disable(gl.BLEND);
    // 5) labels follow the 3D anchors
    const cw = W, ch = H;
    for (const tg2 of tags) {
      const [x, h0, z] = tg2.p, y = (tg2.land ? 1 + (h0 - 1) * st.relief : h0) + 0.15;
      const X = mvp[0] * x + mvp[4] * y + mvp[8] * z + mvp[12];
      const Y = mvp[1] * x + mvp[5] * y + mvp[9] * z + mvp[13];
      const Wc = mvp[3] * x + mvp[7] * y + mvp[11] * z + mvp[15];
      if (Wc <= 0.5) { tg2.el.style.display = 'none'; continue; }
      tg2.el.style.display = '';
      tg2.el.style.transform = `translate(${(((X / Wc) * 0.5 + 0.5) * cw).toFixed(1)}px,${((1 - ((Y / Wc) * 0.5 + 0.5)) * ch).toFixed(1)}px)`;
    }
  }
})();
