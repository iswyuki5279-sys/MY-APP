/* EXPERIMENT 1 — 架空地図 ver 2.2 (renderer + UI).  Single source of truth: SIMULATION_SPEC_V2.md
   Reads the one-way Layer 0–4 DAG produced by map_sim.js (Lab.MapSim.generate) and never writes it back.
   Layer 6 renders it three ways that share one state (view, month, place names):
     航空写真 — physical optical composite from soil_comp / pft_cover / phenology / snow / ice + Horn hillshade + haze,
               rivers at true width W/(m/px), zoom LOD re-simulates the viewport (Catmull–Rom + D∞ tributaries + Layer 4);
     古地図   — engraved chart (Douglas–Peucker + Chaikin abstraction, on-demand hi-res redraw);
     3Dヘックス — WebGL instanced prisms, column height = max(z_topo, z_water).
   UI (spec 2-2): one DOM for every breakpoint (PC inspector / tablet & landscape drawer / phone bottom sheet),
   declarative registries for base layers, vector overlays, generation sections and tools (Layer 5 slots reserved). */
(function () {
  'use strict';
  const { clamp, smooth, lerp, css, bilerp } = Lab;
  const S = Lab.MapSim, { GW, GH, N, CF, Wc, Hc, NC, WT, BIOME, PFT_JP, SOIL_JP, BT_JP, VTYPE_JP, TTYPE_JP } = S;
  const MJ = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];
  const ZMAX = 48;
  const serif = '"Palatino Linotype","Book Antiqua",Palatino,Georgia,"Times New Roman",serif';
  const sans = 'system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif';
  const st = {
    style: 'aerial', month: 6, base: 'none', baseAlpha: 0.72, vec: {}, abstr: 0.25, relief: 1, seaDepth: true, vres: 'mid', tags: true,
    terrain: 'random', dyn: 0.5, lat: 38, edit: false, play: false, panel: true, tab: 'view', ringMin: false, sheet: 'c', drawer: false,
  };
  const isAer = () => st.style === 'aerial', isOld = () => st.style === 'old', isHex = () => st.style === 'hex';
  const mi = () => st.month; // 0..11, 12 = annual
  const seasonOf = (m) => { if (m >= 12) return '年'; const mm = W && W.lat < 0 ? (m + 6) % 12 : m; return ['冬', '冬', '春', '春', '春', '夏', '夏', '夏', '秋', '秋', '秋', '冬'][mm]; };
  const monthLabel = (m) => (m >= 12 ? '年平均' : `${MJ[m]} · ${seasonOf(m)}`);

  /* ---------------- declarative registries (spec 2-2 §1.3) — Layer 5 entries reserved with enabled:false ---------------- */
  const BASE_LAYER_REGISTRY = [
    { id: 'none', label: 'なし', enabled: true },
    { id: 'elev', label: '標高・水深', enabled: true, tip: '−7000〜+7200 m の陰影段彩。湖は湖面標高からの水深を青緑ランプで海と区別します。' },
    { id: 'tect', label: '地殻応力', enabled: true, tip: '地殻応力 σ：圧縮（暖色）／引張（寒色）。明度は隆起速度 U。' },
    { id: 'soil', label: '土壌組成', enabled: true, tip: '肥沃土・砂礫・裸岩・火山性の4組成を色の加法混合で表示（明度＝肥沃度）。' },
    { id: 'temp', label: '気温', enabled: true, tip: '選択月（中央＝年平均）の気温。0 °C の凍結線を白線で強調。' },
    { id: 'prec', label: '降水量', enabled: true, tip: '選択月の降水量（年平均選択時は年合計）。破線は雨陰域（周辺40 km平均の60 %未満）。' },
    { id: 'sst', label: '海面水温', enabled: true, tip: '海域のみ：海面水温偏差 ΔT（暖流＝赤／寒流＝青）と沿岸湧昇域（シアンの斜線）。' },
    { id: 'biome', label: 'バイオーム', enabled: true, tip: '代表バイオームによる生態区分の要約（航空写真はこの塗り分けを使わず物理合成）。' },
    { id: 'habit', label: '居住適性', enabled: false }, // Layer 5 (reserved)
  ];
  const VECTOR_OVERLAY_REGISTRY = [
    { id: 'wind', label: '気流', enabled: true, def: false, anim: true, styles: ['aerial'], tip: '選択月の局所気流（白い流線パーティクル）。' },
    { id: 'curr', label: '海流', enabled: true, def: false, anim: true, styles: ['aerial'], tip: '流線関数Ψによる選択月の海流。暖流＝赤／寒流＝青。' },
    { id: 'crust', label: '地殻・火山', enabled: true, def: false, styles: ['aerial'], tip: '収束▲・発散｜・横ずれ⇀の境界記号、断層（破線）、火山。' },
    { id: 'contour', label: '等高線', enabled: true, def: false, styles: ['aerial'], tip: '海岸線 0 m、大陸棚 −200 m、陸上の主曲線。' },
    { id: 'hydro', label: '水系・分水嶺', enabled: true, def: false, styles: ['aerial'], tip: 'Strahler 次数別の河道強調と主要流域の分水界。' },
    { id: 'labels', label: '地名', enabled: true, def: true, styles: ['aerial', 'old'], tip: '共有の地名リスト（道具タブで編集）。' },
    { id: 'civ', label: '都市・交通', enabled: false, def: false, styles: ['aerial'] }, // Layer 5 (reserved)
  ];
  for (const v of VECTOR_OVERLAY_REGISTRY) st.vec[v.id] = !!(v.enabled && v.def);
  const GENERATION_SECTIONS = [
    { id: 'nature', label: '自然地形・気候', enabled: true, build: buildGenNature },
    { id: 'civ', label: '文明・集落（Layer 5）', enabled: false, build: null }, // reserved
  ];
  const TOOL_SECTIONS = [
    { id: 'names', label: '地名', enabled: true, build: buildToolNames },
    { id: 'danger', label: '危険操作', enabled: true, build: buildToolDanger },
    { id: 'measure', label: '計測・出力', enabled: false, build: null }, // reserved
  ];
  const TERRAINS = [['random', 'ランダム'], ['island', '孤島'], ['archi', '群島'], ['bay', '半島・湾'], ['strait', '海峡'], ['coast', '大陸沿岸'], ['continent', '大陸']];

  /* ---------------- shared state ---------------- */
  let host, root, cv2, c2, glcv, gl = null, vw = 0, vh = 0, dpr = 1, mode = 'pc';
  let rect = { x: 0, y: 0, w: 1, h: 1 };
  let W = null; // simulation result (read-only)
  let seedNow = 0, needDraw = true, voxDirty = true;
  let places = [], placesVer = 0, selPlace = null, pin = null;
  const view = { z: 1, x: 0, y: 0 };
  const ui = {}; // DOM references
  const kmPerCell = () => (W ? W.gridMeta.dx_m / 1000 : 1);
  const latAtY = (y) => (W ? (W.lat_y[clamp(Math.round(y / CF) + W.gridMeta.Py, 0, W.lat_y.length - 1)] * 180) / Math.PI : 0);
  const fmtLat = (v) => `${Math.abs(v).toFixed(0)}°${v >= 0 ? 'N' : 'S'}`;
  const cellIdx = (x, y) => clamp(Math.round(y), 0, GH - 1) * GW + clamp(Math.round(x), 0, GW - 1);
  const cIdx = (x, y) => clamp(Math.floor((y + 0.5) / CF), 0, Hc - 1) * Wc + clamp(Math.floor((x + 0.5) / CF), 0, Wc - 1);
  const sampC = (a, off, x, y) => S.samp(a.subarray(off, off + NC), Wc, Hc, (x + 0.5) / CF - 0.5, (y + 0.5) / CF - 0.5);
  const wake = () => { needDraw = true; if (Lab.wake) Lab.wake(); };
  const animOn = () => isAer() && (st.vec.wind || st.vec.curr);

  const scene = {
    id: 'map', tab: '架空地図', name: '架空地図シミュレーター ver 2.2', desc: '', controls: [], ownUI: true,
    _dbg: () => ({ W, view, st, det, places, rect, mode }),
    init(stage) {
      host = stage;
      cv2 = document.createElement('canvas');
      c2 = cv2.getContext('2d');
      glcv = document.createElement('canvas');
      cv2.className = glcv.className = 'mp-cv';
      cv2.style.display = glcv.style.display = 'none';
      stage.appendChild(cv2);
      stage.appendChild(glcv);
      buildShell();
      initGL();
      initPanZoom();
    },
    show() { root.style.display = ''; showStyle(); wake(); },
    hide() { cv2.style.display = glcv.style.display = 'none'; root.style.display = 'none'; closeEditor(); hideChip(); },
    layout() {
      const w = innerWidth, h = innerHeight, d = Lab.dpr();
      const m = w >= 1024 ? 'pc' : w >= 768 ? 'tab' : h <= 500 ? 'land' : 'phone';
      const changed = w !== vw || h !== vh || d !== dpr || m !== mode;
      if (m !== mode) setMode(m);
      if (!changed && !scene._forceLayout) return false;
      scene._forceLayout = false;
      vw = w; vh = h; dpr = d;
      cv2.width = glcv.width = Math.round(vw * dpr);
      cv2.height = glcv.height = Math.round(vh * dpr);
      const top = mode === 'phone' ? 108 : 64;
      const right = mode === 'pc' && st.panel ? 312 + 10 : mode === 'pc' ? 10 : 8;
      const bottom = mode === 'phone' ? 64 + 12 : mode === 'pc' ? 56 : 12;
      const side = mode === 'pc' ? 12 : 6;
      const aw = vw - side - right, ah = vh - top - bottom;
      const s = Math.min(aw / GW, ah / GH);
      rect = { w: GW * s, h: GH * s, x: side + (aw - GW * s) / 2, y: top + (ah - GH * s) / 2 };
      trails = null; vcv = null;
      dropViewBakes();
      return !!W;
    },
    build(seed, reason) {
      if (reason !== 'resize' || !W) { seedNow = seed; regenerate(false); }
      else { ensureStyle(); }
      wake();
    },
    set() {},
    onKey(e) { return onKey(e); },
    sleeping() { return !isHex() && !animOn() && !st.play && !needDraw && !job && !detJob; },
    frame(t, dt) {
      if (st.play) autoplay(dt);
      runJobs();
      if (isHex()) return drawHex(t, dt);
      if (animOn()) { drawAnim(dt); return; }
      if (needDraw) draw2D();
    },
  };
  Lab.register(scene);

  function regenerate(keepView) {
    cancelDetail();
    const t0 = performance.now();
    W = S.generate(seedNow, { terrain: st.terrain, dyn: st.dyn, lat: st.lat });
    W.genMs = performance.now() - t0;
    if (!keepView) { view.z = 1; view.x = view.y = 0; }
    prepDerived();
    resetPlaces(true);
    pin = null; renderPin();
    voxDirty = true; oldCache = null; oldHi = null; basinCache = null;
    dropBakes();
    ensureStyle();
    particles = null;
    syncUI();
    console.info('[map] generated', W.type, Math.round(W.gridMeta.L_map_km) + ' km', W.timing);
    wake();
  }
  function rebuildWith(seed) {
    seedNow = seed >>> 0;
    if (Lab.setSeed) Lab.setSeed(scene, seedNow);
    Lab.busy(() => regenerate(false));
  }
  function regenKeepSeed() { Lab.busy(() => regenerate(true)); }
  function resetPlaces(silent) {
    places = W ? W.names.map((p, i) => ({ ...p, id: i + 1 })) : [];
    selPlace = null;
    placesVer++;
    needDraw = true;
    if (!silent) closeEditor();
  }

  /* ======================= UI shell: one DOM for every breakpoint ======================= */
  const syncers = [];
  const el = (tag, cls, html, parent) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; if (parent) parent.appendChild(e); return e; };
  const lbl = (text, tip, parent) => { const s = el('span', 'mp-lbl' + (tip ? ' has-tip' : ''), null, parent); s.textContent = text; if (tip) { s.dataset.tip = tip; s.tabIndex = 0; } return s; };
  function mkSeg(opts, get, set, parent, cls) {
    const seg = el('div', 'mp-seg' + (cls ? ' ' + cls : ''), null, parent);
    const bs = opts.map(([v, t]) => { const b = el('button', null, null, seg); b.type = 'button'; b.textContent = t; b.onclick = () => { if (get() !== v) set(v); }; return [v, b]; });
    const sync = () => bs.forEach(([v, b]) => b.classList.toggle('on', get() === v));
    syncers.push(sync); sync();
    return seg;
  }
  function mkRange(o, parent) {
    const row = el('div', 'mp-row', null, parent);
    const head = el('div', 'mp-rhead', null, row);
    lbl(o.label, o.tip, head);
    const out = el('output', null, null, head);
    const inp = el('input', 'mp-range', null, row);
    inp.type = 'range'; inp.min = o.min; inp.max = o.max; inp.step = o.step;
    const fmt = () => (out.textContent = o.fmt ? o.fmt(+inp.value) : inp.value);
    inp.oninput = () => { fmt(); if (o.input) o.input(+inp.value); };
    inp.onchange = () => { if (o.change) o.change(+inp.value); };
    // the bottom sheet must not take a slider drag for a swipe
    inp.addEventListener('pointerdown', () => { sheetLock = true; });
    const unlock = () => { sheetLock = false; };
    inp.addEventListener('pointerup', unlock); inp.addEventListener('pointercancel', unlock); inp.addEventListener('blur', unlock);
    const sync = () => { if (document.activeElement !== inp) inp.value = o.get(); fmt(); };
    syncers.push(sync); sync();
    row._inp = inp;
    return row;
  }
  function mkToggle(label, tip, get, set, parent) {
    const b = el('button', 'mp-tog', null, parent);
    b.type = 'button';
    lbl(label, tip, b);
    el('i', null, null, b);
    b.onclick = (e) => { if (e.target.classList.contains('has-tip') && mode !== 'pc') return; set(!get()); };
    const sync = () => b.classList.toggle('on', !!get());
    syncers.push(sync); sync();
    return b;
  }
  function syncUI() { for (const f of syncers) f(); updateStatus(); updateLegend(); if (ring) ring.upd(); }

  function setMode(m) {
    mode = m;
    if (root) root.dataset.mode = m;
    // the seed footer moves (same node) to the top of 生成 on phones; elsewhere it is the panel footer
    if (ui.foot && ui.genTop && ui.panel) {
      if (m === 'phone') ui.genTop.appendChild(ui.foot);
      else ui.panel.appendChild(ui.foot);
    }
    if (m === 'tab' || m === 'land') st.drawer = false;
    if (m === 'phone') { st.sheet = 'c'; st.ringMin = true; } else if (m === 'land') st.ringMin = true; else st.ringMin = false;
    if (ui.panel) applyPanelState();
  }
  function applyPanelState() {
    root.dataset.panel = st.panel ? 'open' : 'closed';
    root.dataset.drawer = st.drawer ? 'open' : 'closed';
    root.dataset.sheet = st.sheet;
    root.dataset.ring = st.ringMin ? 'min' : 'open';
    ui.ptog.textContent = mode === 'pc' ? (st.panel ? '›' : '‹') : st.drawer ? '×' : '☰';
    ui.ptog.setAttribute('aria-label', mode === 'pc' ? 'インスペクタを開閉' : 'パネルを開閉');
    for (const b of ui.tabBtns) b.classList.toggle('on', b.dataset.t === st.tab);
    for (const s of ui.secs) s.hidden = s.dataset.t !== st.tab;
  }
  function togglePanel() {
    if (mode === 'pc') { st.panel = !st.panel; applyPanelState(); scene._forceLayout = true; if (scene.layout()) { ensureStyle(); } wake(); }
    else if (mode === 'phone') { st.sheet = st.sheet === 'c' ? 'h' : 'c'; applyPanelState(); }
    else { st.drawer = !st.drawer; applyPanelState(); }
  }

  function buildShell() {
    root = el('div', 'mp-root', null, document.body);
    root.style.display = 'none';
    // ---- top-left: style segment + status line
    const tl = el('div', 'mp-hud mp-tl', null, root);
    mkSeg([['old', '古地図'], ['aerial', '航空写真'], ['hex', '3Dヘックス']], () => st.style, setStyle, tl, 'mp-style');
    ui.status = el('div', 'mp-status', null, tl);
    // ---- top-right: month ring dock (pill ↔ ring) + autoplay
    buildRing();
    // ---- bottom-left: legend (only with a base layer)
    ui.legend = el('div', 'mp-hud mp-legend', null, root);
    // ---- bottom-right: zoom / camera
    const zm = el('div', 'mp-hud mp-zoom', null, root);
    ui.zOut = el('button', 'mp-zb', '−', zm); ui.zOut.onclick = () => zoomAt(rect.x + rect.w / 2, rect.y + rect.h / 2, 1 / 1.6);
    ui.zLbl = el('span', 'mp-zl', '×1.0', zm);
    ui.zIn = el('button', 'mp-zb', '+', zm); ui.zIn.onclick = () => zoomAt(rect.x + rect.w / 2, rect.y + rect.h / 2, 1.6);
    ui.zAll = el('button', 'mp-zb mp-zall', '全図', zm); ui.zAll.onclick = () => resetView();
    ui.zCam = el('button', 'mp-zb mp-zcam', '視点・焦点リセット', zm); ui.zCam.onclick = () => resetCam();
    for (const b of [ui.zOut, ui.zIn, ui.zAll, ui.zCam]) b.type = 'button';
    ui.zOut.setAttribute('aria-label', '縮小'); ui.zIn.setAttribute('aria-label', '拡大');
    // ---- edit banner
    ui.banner = el('div', 'mp-banner', null, root);
    ui.bannerTxt = el('span', null, '', ui.banner);
    const done = el('button', null, '完了', ui.banner); done.type = 'button'; done.onclick = () => setEdit(false);
    // ---- hover chip + pinned details card
    ui.chip = el('div', 'mp-chip', null, root);
    ui.card = el('div', 'mp-card', null, root);
    // ---- panel (PC inspector / drawer / bottom sheet — same node)
    const P = (ui.panel = el('aside', 'mp-panel', null, root));
    P.setAttribute('aria-label', '架空地図の設定');
    ui.grab = el('div', 'mp-grab', '<i></i>', P);
    const tabs = el('div', 'mp-tabs', null, P);
    ui.tabBtns = [['view', '表示'], ['gen', '生成'], ['tool', '道具']].map(([t, n]) => {
      const b = el('button', null, n, tabs); b.type = 'button'; b.dataset.t = t;
      b.onclick = () => { st.tab = t; if (mode === 'phone' && st.sheet === 'c') st.sheet = 'h'; applyPanelState(); };
      return b;
    });
    const rg = el('button', 'mp-regen-m', '⟳ 再生成', tabs); rg.type = 'button'; rg.onclick = () => rebuildWith(Lab.newSeed());
    const body = el('div', 'mp-body', null, P);
    const sv = el('section', 'mp-sec', null, body); sv.dataset.t = 'view';
    const sg = el('section', 'mp-sec', null, body); sg.dataset.t = 'gen';
    const so = el('section', 'mp-sec', null, body); so.dataset.t = 'tool';
    ui.secs = [sv, sg, so];
    buildViewTab(sv);
    ui.genTop = el('div', 'mp-gentop', null, sg);
    for (const g of GENERATION_SECTIONS) if (g.enabled) { const box = el('div', 'mp-group', null, sg); el('h4', null, g.label, box); g.build(box); }
    for (const t of TOOL_SECTIONS) if (t.enabled) { const box = el('div', 'mp-group mp-g-' + t.id, null, so); el('h4', null, t.label, box); t.build(box); }
    // ---- footer: seed (editable, Enter applies) + copy + regenerate
    const F = (ui.foot = el('div', 'mp-foot', null, P));
    el('span', 'mp-seedl', 'seed', F);
    ui.seed = el('input', 'mp-seed', null, F);
    ui.seed.type = 'text'; ui.seed.spellcheck = false; ui.seed.maxLength = 10; ui.seed.setAttribute('aria-label', 'シード値（16進）');
    ui.seed.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const v = ui.seed.value.trim().replace(/^0x/i, '');
        const n = /^[0-9a-f]{1,8}$/i.test(v) ? parseInt(v, 16) : NaN;
        if (Number.isFinite(n)) { ui.seed.blur(); rebuildWith(n); } else ui.seed.classList.add('bad');
      }
    });
    ui.seed.addEventListener('input', () => ui.seed.classList.remove('bad'));
    const cp = el('button', 'mp-ib', '📋', F); cp.type = 'button'; cp.title = 'シードをコピー'; cp.setAttribute('aria-label', 'シードをコピー');
    cp.onclick = () => { const t = seedHex(); (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => flash(cp, '✓'), () => { ui.seed.select(); flash(cp, '⌘C'); }); };
    const rgn = el('button', 'mp-ib mp-primary', '⟳', F); rgn.type = 'button'; rgn.title = '再生成（新しいシード）'; rgn.setAttribute('aria-label', '再生成');
    rgn.onclick = () => rebuildWith(Lab.newSeed());
    syncers.push(() => { if (document.activeElement !== ui.seed) ui.seed.value = seedHex(); });
    // ---- panel toggle (PC edge ‹ › / drawer ☰)
    ui.ptog = el('button', 'mp-ptog', '›', root); ui.ptog.type = 'button'; ui.ptog.onclick = togglePanel;
    // ---- place editor + tooltip
    buildEditor();
    ui.tip = el('div', 'mp-tip', null, document.body);
    initTips();
    initSheet();
    root.dataset.mode = mode;
    setMode(innerWidth >= 1024 ? 'pc' : innerWidth >= 768 ? 'tab' : innerHeight <= 500 ? 'land' : 'phone');
  }
  const seedHex = () => (seedNow >>> 0).toString(16).padStart(8, '0');
  const flash = (b, t) => { const o = b.textContent; b.textContent = t; setTimeout(() => (b.textContent = o), 900); };

  function buildViewTab(sec) {
    // 航空写真: base-surface grid → opacity → vector chips
    const A = (ui.vAer = el('div', 'mp-vgrp', null, sec));
    el('h4', null, 'ベース面レイヤー', A);
    const grid = el('div', 'mp-grid', null, A);
    for (const L of BASE_LAYER_REGISTRY) {
      if (!L.enabled) continue;
      const b = el('button', 'mp-cell', null, grid); b.type = 'button';
      const t = lbl(L.label, L.tip, b);
      b.onclick = (e) => { if (e.target === t && t.classList.contains('has-tip') && mode !== 'pc' && tipFor === t) return; setBase(L.id); };
      syncers.push(() => b.classList.toggle('on', st.base === L.id));
    }
    const op = mkRange({ label: '面の不透明度', min: 0, max: 1, step: 0.01, get: () => st.baseAlpha, fmt: (v) => Math.round(v * 100) + '%', input: (v) => { st.baseAlpha = v; wake(); } }, A);
    syncers.push(() => { const off = st.base === 'none'; op._inp.disabled = off; op.classList.toggle('dis', off); });
    // vector chips (aerial; labels also on the old map)
    const V = (ui.vVec = el('div', 'mp-vgrp', null, sec));
    el('h4', null, 'ベクター・動線重畳', V);
    const chips = el('div', 'mp-chips', null, V);
    for (const O of VECTOR_OVERLAY_REGISTRY) {
      if (!O.enabled) continue;
      const b = el('button', 'mp-chipb', null, chips); b.type = 'button';
      const t = lbl(O.label, O.tip, b);
      b.onclick = (e) => { if (e.target === t && t.classList.contains('has-tip') && mode !== 'pc' && tipFor === t) return; st.vec[O.id] = !st.vec[O.id]; onVec(O.id); };
      syncers.push(() => { b.classList.toggle('on', !!st.vec[O.id]); b.style.display = O.styles.includes(st.style) ? '' : 'none'; });
    }
    // 古地図: abstraction + hi-res redraw
    const O = (ui.vOld = el('div', 'mp-vgrp', null, sec));
    el('h4', null, '古地図', O);
    mkRange({ label: '抽象度', tip: '精密な測量図 ↔ あいまいな古航海図。Douglas–Peucker 簡略化＋Chaikin 平滑化。小島・支流・細かな等高線が省かれます。', min: 0, max: 1, step: 0.05, get: () => st.abstr, fmt: (v) => (v < 0.3 ? '精密' : v < 0.65 ? '標準' : 'あいまい') + ' ' + v.toFixed(2), change: (v) => { st.abstr = v; oldCache = null; oldHi = null; Lab.busy(() => { ensureStyle(); wake(); }); } }, O);
    const hb = el('button', 'mp-btn', '◇ 高精細再描画', O); hb.type = 'button'; hb.onclick = () => oldHiRes();
    el('p', 'mp-note', '拡大中の範囲だけ、現在の倍率でベクター線を引き直します。', O);
    // 3Dヘックス
    const H = (ui.vHex = el('div', 'mp-vgrp', null, sec));
    el('h4', null, '3Dヘックス', H);
    mkRange({ label: '3D起伏の強さ', min: 0.2, max: 2.5, step: 0.05, get: () => st.relief, fmt: (v) => '×' + v.toFixed(2), input: (v) => { st.relief = v; } }, H);
    mkToggle('海の深さを反映', 'オンで大陸棚・海溝などの海底地形を柱の高さで表示。オフでは海面を平らにします。', () => st.seaDepth, (v) => { st.seaDepth = v; voxDirty = true; ensureStyle(); }, H);
    const r = el('div', 'mp-row', null, H); lbl('3D解像度', null, el('div', 'mp-rhead', null, r));
    mkSeg([['lo', '粗'], ['mid', '中'], ['hi', '密']], () => st.vres, (v) => { st.vres = v; voxDirty = true; Lab.busy(ensureStyle); syncUI(); }, r);
    mkToggle('地名タグ表示', null, () => st.tags, (v) => { st.tags = v; tagVer = -1; }, H);
    syncers.push(() => { A.hidden = !isAer(); V.hidden = isHex(); O.hidden = !isOld(); H.hidden = !isHex(); });
  }
  function buildGenNature(box) {
    const r = el('div', 'mp-row', null, box);
    lbl('地形タイプ', '実寸の目安：孤島 90〜120 km／群島・半島 300〜500 km／海峡・大陸沿岸 1200〜1800 km／大陸 3000〜6000 km。', el('div', 'mp-rhead', null, r));
    const sel = el('div', 'mp-terr', null, r);
    mkSeg(TERRAINS, () => st.terrain, (v) => { st.terrain = v; syncUI(); regenKeepSeed(); }, sel, 'mp-wrap');
    mkRange({ label: 'ダイナミック地形', tip: '0.00〜1.00。高いほど起伏の分散が大きく、高峰はより高く、低地はより低く広くなります。', min: 0, max: 1, step: 0.05, get: () => st.dyn, fmt: (v) => v.toFixed(2), change: (v) => { st.dyn = v; regenKeepSeed(); } }, box);
    mkRange({
      label: '中心緯度', tip: '図の中心緯度。季節風・海流・気温・植生・積雪を再計算します（南半球は季節が反転）。', min: -60, max: 70, step: 1, get: () => st.lat,
      fmt: (v) => { const span = W ? W.gridMeta.Ly_km / 111.32 / 2 : 0; return `${fmtLat(v)}${span ? `（南北 ±${span.toFixed(span < 1 ? 2 : 1)}°）` : ''}`; },
      change: (v) => { st.lat = v; regenKeepSeed(); },
    }, box);
  }
  function buildToolNames(box) {
    mkToggle('地名配置・編集モード', '地図をクリックで地名を追加、ラベルをクリックで編集・削除、ドラッグで移動。全スタイルに反映されます。', () => st.edit, (v) => setEdit(v), box);
  }
  function buildToolDanger(box) {
    const b = el('button', 'mp-btn mp-danger', '地名を初期化', box); b.type = 'button';
    const cf = el('div', 'mp-confirm', null, box); cf.hidden = true;
    el('span', null, '編集した地名をすべて破棄して初期状態に戻しますか？', cf);
    const y = el('button', 'mp-btn mp-danger', '初期化する', cf), n = el('button', 'mp-btn', 'キャンセル', cf);
    y.type = n.type = 'button';
    b.onclick = () => { cf.hidden = false; b.hidden = true; };
    n.onclick = () => { cf.hidden = true; b.hidden = false; };
    y.onclick = () => { resetPlaces(); cf.hidden = true; b.hidden = false; tagVer = -1; wake(); };
  }

  /* ---- state setters ---- */
  function setStyle(s) {
    st.style = s;
    closeEditor(); hideChip();
    showStyle();
    syncUI();
    wake();
  }
  function setBase(id) { st.base = id; ovCache = null; syncUI(); wake(); }
  function onVec(id) {
    syncUI();
    if (id === 'wind' || id === 'curr') { particles = null; trails = null; }
    if (id === 'labels') tagVer = -1;
    wake();
  }
  function setMonth(m) {
    if (m === st.month) return;
    st.month = m;
    voxDirty = true; ovCache = null; particles = null; trails = null;
    if (isAer()) rebakeAerialMonth();
    if (isHex()) ensureStyle();
    if (pin) renderPin();
    syncUI();
    wake();
  }
  function setEdit(v) {
    st.edit = !!v;
    if (!v) closeEditor();
    if (v && !st.vec.labels) st.vec.labels = true;
    if (v && isHex()) setStyle('aerial');
    ui.bannerTxt.textContent = mode === 'pc' || mode === 'tab' ? '編集中：クリックで追加・ドラッグで移動' : '地名編集モード中';
    root.classList.toggle('editing', st.edit);
    cv2.style.cursor = st.edit ? 'crosshair' : 'grab';
    syncUI(); wake();
  }
  const editOn = () => st.edit && !isHex();
  let playAcc = 0;
  function setPlay(v) { st.play = !!v; playAcc = 0; syncUI(); wake(); }
  function autoplay(dt) {
    playAcc += dt;
    if (playAcc < 1.25) return;
    playAcc = 0;
    setMonth(st.month >= 11 ? 0 : st.month + 1);
  }
  function updateStatus() {
    if (!W || !ui.status) return;
    const G = W.gridMeta;
    const den = (G.L_map_km * 1e6) / (view.z * rect.w * 0.2646); // mm on screen (96 dpi)
    const p = Math.pow(10, Math.floor(Math.log10(den)) - 1);
    const sc = Math.round(den / p) * p;
    const scs = mode === 'phone' ? (sc >= 1e6 ? (sc / 1e6).toFixed(1) + 'M' : Math.round(sc / 1e3) + 'k') : sc.toLocaleString('en-US');
    const typ = TTYPE_JP[W.type] || W.type;
    ui.status.textContent = isHex() ? `${fmtLat(W.lat)} · ${Math.round(G.L_map_km)} km · ${typ}` : `1:${scs} · ${fmtLat(W.lat)} · ${Math.round(G.L_map_km)} km · ${typ}`;
    ui.zLbl.textContent = '×' + view.z.toFixed(view.z < 10 ? 1 : 0);
  }

  /* ---- tooltips: dotted-underline labels; hover on PC, tap popup on touch ---- */
  let tipFor = null;
  function showTip(t) {
    tipFor = t;
    const tp = ui.tip;
    tp.textContent = t.dataset.tip;
    tp.style.display = 'block';
    const r = t.getBoundingClientRect(), w = tp.offsetWidth, h = tp.offsetHeight;
    let x = clamp(r.left, 8, innerWidth - w - 8), y = r.bottom + 6;
    if (y + h > innerHeight - 8) y = r.top - h - 6;
    tp.style.left = x + 'px'; tp.style.top = Math.max(8, y) + 'px';
  }
  function hideTip() { ui.tip.style.display = 'none'; tipFor = null; }
  function initTips() {
    root.addEventListener('pointerover', (e) => { if (e.pointerType !== 'mouse') return; const t = e.target.closest && e.target.closest('.has-tip'); if (t) showTip(t); });
    root.addEventListener('pointerout', (e) => { if (e.pointerType !== 'mouse') return; if (e.target.closest && e.target.closest('.has-tip')) hideTip(); });
    root.addEventListener('focusin', (e) => { if (e.target.classList && e.target.classList.contains('has-tip')) showTip(e.target); });
    root.addEventListener('focusout', hideTip);
    // touch: first tap on a label opens its mini explanation (the control acts on the next tap), outside tap closes
    root.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      const t = e.target.closest && e.target.closest('.has-tip');
      if (t && tipFor !== t) { showTip(t); t._tipTap = true; setTimeout(() => (t._tipTap = false), 400); return; }
      if (!t) hideTip();
    }, true);
    root.addEventListener('click', (e) => {
      const t = e.target.closest && e.target.closest('.has-tip');
      if (t && t._tipTap) { e.stopPropagation(); e.preventDefault(); }
    }, true);
    ui.panel.addEventListener('scroll', hideTip, true);
  }

  /* ---- phone bottom sheet: 3 snap states, swipe on the handle / tab bar, locked during slider drags ---- */
  let sheetLock = false;
  function initSheet() {
    let y0 = null, h0 = 0, moved = false;
    const heights = () => ({ c: 64, h: innerHeight * 0.46, f: innerHeight * 0.84 });
    const start = (e) => {
      if (mode !== 'phone' || sheetLock) return;
      if (e.target.closest('input,select,textarea')) return;
      y0 = e.clientY; h0 = ui.panel.getBoundingClientRect().height; moved = false;
    };
    const move = (e) => {
      if (y0 === null || sheetLock) return;
      const dy = e.clientY - y0;
      if (Math.abs(dy) > 8) moved = true;
      if (!moved) return;
      ui.panel.style.transition = 'none';
      ui.panel.style.height = clamp(h0 - dy, 64, innerHeight * 0.9) + 'px';
    };
    const end = (e) => {
      if (y0 === null) return;
      const dy = e.clientY - y0, hNow = h0 - dy;
      y0 = null;
      ui.panel.style.transition = ''; ui.panel.style.height = '';
      if (!moved) { if (e.target.closest('.mp-grab')) { st.sheet = st.sheet === 'c' ? 'h' : st.sheet === 'h' ? 'f' : 'c'; applyPanelState(); } return; }
      const H = heights();
      let best = 'c', bd = 1e9;
      for (const k of ['c', 'h', 'f']) { const d = Math.abs(H[k] - hNow) - (k === st.sheet ? 0 : 0); if (d < bd) { bd = d; best = k; } }
      if (Math.abs(dy) > 40 && best === st.sheet) best = dy < 0 ? (st.sheet === 'c' ? 'h' : 'f') : st.sheet === 'f' ? 'h' : 'c';
      st.sheet = best; applyPanelState();
    };
    for (const t of [ui.grab, ui.panel.querySelector('.mp-tabs')]) {
      t.addEventListener('pointerdown', start);
      t.addEventListener('pointermove', move);
      t.addEventListener('pointerup', end);
      t.addEventListener('pointercancel', end);
    }
  }

  /* ---- month ring (SVG 156 px on PC, 220 px popover on phones); pill when minimised; ▶/⏸ autoplay ---- */
  let ring = null;
  function buildRing() {
    const dock = (ui.ring = el('div', 'mp-hud mp-ringdock', null, root));
    const pill = el('button', 'mp-pill', '', dock); pill.type = 'button';
    pill.onclick = () => { st.ringMin = !st.ringMin; applyPanelState(); if (!st.ringMin) ring.upd(); };
    const wrap = el('div', 'mp-ringwrap', null, dock);
    const mini = el('button', 'mp-ringmin', '▴', wrap); mini.type = 'button'; mini.title = '折りたたむ'; mini.setAttribute('aria-label', '月リングを折りたたむ');
    mini.onclick = () => { st.ringMin = true; applyPanelState(); };
    const NS = 'http://www.w3.org/2000/svg', C = 90, R0 = 50, R1 = 84;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 180 180'); svg.setAttribute('class', 'mp-ring'); svg.setAttribute('role', 'slider'); svg.setAttribute('aria-label', '月の選択');
    wrap.appendChild(svg);
    const mk = (tag, at) => { const e = document.createElementNS(NS, tag); for (const k in at) e.setAttribute(k, at[k]); svg.appendChild(e); return e; };
    const pt = (r, a) => [C + r * Math.cos(a), C + r * Math.sin(a)];
    const angOf = (m) => ((m * 30 - 90) * Math.PI) / 180;
    const SC = { 春: '#e9a3c4', 夏: '#ffcf5a', 秋: '#ef8a3c', 冬: '#7fb2f0' };
    const segs = [];
    for (let m = 0; m < 12; m++) {
      const a0 = angOf(m) - (14 * Math.PI) / 180, a1 = angOf(m) + (14 * Math.PI) / 180;
      const [x0, y0] = pt(R1, a0), [x1, y1] = pt(R1, a1), [x2, y2] = pt(R0, a1), [x3, y3] = pt(R0, a0);
      const p = mk('path', { d: `M${x0},${y0} A${R1},${R1} 0 0 1 ${x1},${y1} L${x2},${y2} A${R0},${R0} 0 0 0 ${x3},${y3} Z`, stroke: 'rgba(255,255,255,0.12)' });
      const [tx, ty] = pt((R0 + R1) / 2, angOf(m));
      const t = mk('text', { x: tx, y: ty + 4.5, 'text-anchor': 'middle', 'font-size': 13 });
      t.textContent = m + 1;
      segs.push({ p, t });
    }
    const ctr = mk('circle', { cx: C, cy: C, r: R0 - 8, fill: 'rgba(11,17,23,0.92)' });
    const t1 = mk('text', { x: C, y: C, 'text-anchor': 'middle', 'font-size': 19, 'font-weight': 600, fill: '#f2f6fa' });
    const t2 = mk('text', { x: C, y: C + 17, 'text-anchor': 'middle', 'font-size': 10.5, fill: '#94a3b8' });
    const play = el('button', 'mp-play', '▶', wrap); play.type = 'button'; play.setAttribute('aria-label', '季節自動再生');
    play.onclick = () => setPlay(!st.play);
    let drag = false, timer = 0, shown = st.month;
    const upd = () => {
      const m = shown;
      pill.textContent = monthLabel(st.month) + ' ▾';
      play.textContent = st.play ? '⏸' : '▶';
      play.classList.toggle('on', st.play);
      if (st.ringMin && mode !== 'phone') return; // hidden ring: no SVG redraw
      segs.forEach((s, j) => {
        const on = j === m, sc = seasonOf(j);
        s.p.setAttribute('fill', SC[sc] || '#888'); s.p.setAttribute('fill-opacity', on ? 0.95 : 0.22);
        s.t.setAttribute('fill', on ? '#081018' : '#dfe8f0'); s.t.setAttribute('font-weight', on ? 700 : 400);
      });
      ctr.setAttribute('stroke', m >= 12 ? '#22d3ee' : 'rgba(148,163,184,0.3)');
      ctr.setAttribute('stroke-width', m >= 12 ? 2 : 1);
      t1.textContent = m >= 12 ? '年平均' : MJ[m];
      t2.textContent = m >= 12 ? '中央で月へ' : seasonOf(m) + (W ? ' · ' + fmtLat(W.lat) : '');
    };
    const commit = (m, now) => {
      shown = m; upd();
      clearTimeout(timer);
      const go = () => setMonth(m);
      if (now) go(); else timer = setTimeout(go, 120);
    };
    const loc = (e) => { const r = svg.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * 180 - C, ((e.clientY - r.top) / r.height) * 180 - C]; };
    const pick = (e, now) => {
      const [x, y] = loc(e);
      let a = (Math.atan2(y, x) * 180) / Math.PI + 90;
      a = ((a % 360) + 360) % 360;
      commit(Math.round(a / 30) % 12, now);
    };
    svg.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      const [x, y] = loc(e);
      if (Math.hypot(x, y) < R0 - 6) { commit(st.month >= 12 ? (lastM >= 0 ? lastM : 6) : 12, true); return; }
      drag = true; svg.setPointerCapture(e.pointerId); pick(e, false);
    });
    svg.addEventListener('pointermove', (e) => { if (drag) pick(e, false); });
    const end = (e) => { if (drag) { drag = false; pick(e, true); } };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', () => (drag = false));
    // phone popover: tap outside closes
    document.addEventListener('pointerdown', (e) => { if (mode === 'phone' && !st.ringMin && !dock.contains(e.target)) { st.ringMin = true; applyPanelState(); } }, true);
    let lastM = 6;
    ring = { upd: () => { if (st.month < 12) lastM = st.month; shown = st.month; upd(); } };
    upd();
  }

  /* ======================= view: zoom & pan, pointer input, keyboard ======================= */
  function clampView() {
    view.z = clamp(view.z, 1, ZMAX);
    const m = 1 - 1 / view.z;
    view.x = clamp(view.x, 0, m);
    view.y = clamp(view.y, 0, m);
    trails = null;
    updateStatus();
    scheduleDetail();
    wake();
  }
  function resetView() { if (isHex()) { resetCam(); return; } view.z = 1; view.x = view.y = 0; oldHi = null; clampView(); }
  function zoomAt(cx, cy, f) {
    if (isHex()) { cam.tDist = clamp(cam.tDist / f, 40, 420); cam.idle = 0; return; }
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
  const pxPerCell = () => (rect.w / GW) * view.z; // CSS px per base cell
  const mPerPx = () => (W ? W.gridMeta.dx_m / pxPerCell() : 1);

  function initPanZoom() {
    const ptrs = new Map();
    let pinch = 0, drag = null, downAt = null, moved = 0, lastTap = 0;
    cv2.style.cursor = 'grab';
    cv2.addEventListener('pointerdown', (e) => {
      if (e.button === 2) return;
      cv2.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      downAt = [e.clientX, e.clientY];
      moved = 0; drag = null;
      hideTip();
      if (ptrs.size === 1 && editOn()) {
        const hit = hitPlace(e.clientX, e.clientY);
        if (hit) { drag = { p: hit, ox: e.clientX, oy: e.clientY, px: hit.x, py: hit.y }; selPlace = hit; wake(); }
      }
      cv2.style.cursor = drag ? 'move' : 'grabbing';
      if (ptrs.size === 2) { drag = null; const [a, b] = [...ptrs.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); }
    });
    cv2.addEventListener('pointermove', (e) => {
      if (!ptrs.has(e.pointerId)) { if (e.pointerType === 'mouse') hover(e); return; }
      const prev = ptrs.get(e.pointerId);
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      moved = Math.max(moved, Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]));
      if (drag) {
        if (moved < 3) return;
        drag.p.x = clamp(drag.px + ((e.clientX - drag.ox) / rect.w / view.z) * GW, 0, GW - 1);
        drag.p.y = clamp(drag.py + ((e.clientY - drag.oy) / rect.h / view.z) * GH, 0, GH - 1);
        placesVer++; wake();
        return;
      }
      if (ptrs.size === 1 && moved > 3) {
        hideChip();
        view.x -= (e.clientX - prev[0]) / rect.w / view.z;
        view.y -= (e.clientY - prev[1]) / rect.h / view.z;
        clampView();
      } else if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch > 0) zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, d / pinch);
        // two-finger pan: follow the midpoint
        const pm = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        if (e.pointerId === [...ptrs.keys()][1]) {
          view.x -= (e.clientX - prev[0]) / 2 / rect.w / view.z;
          view.y -= (e.clientY - prev[1]) / 2 / rect.h / view.z;
          clampView();
        }
        pinch = d; moved = 99; void pm;
      }
    });
    const up = (e) => {
      if (!ptrs.has(e.pointerId)) return;
      const multi = ptrs.size > 1;
      ptrs.delete(e.pointerId);
      pinch = 0;
      if (!ptrs.size) cv2.style.cursor = editOn() ? 'crosshair' : 'grab';
      if (e.type !== 'pointerup' || multi || moved >= 6) { drag = null; return; }
      if (editOn()) {
        if (drag) openEditor(drag.p, e.clientX, e.clientY);
        else if (inRect(e.clientX, e.clientY)) { const [x, y] = toCell(e.clientX, e.clientY); openEditor(null, e.clientX, e.clientY, clamp(x, 0, GW - 1), clamp(y, 0, GH - 1)); }
        drag = null;
        return;
      }
      drag = null;
      // touch double-tap: ×2 zoom at the tap; single tap / click: pin the point
      const now = performance.now();
      if (e.pointerType !== 'mouse' && now - lastTap < 300) { lastTap = 0; zoomAt(e.clientX, e.clientY, 2); return; }
      lastTap = now;
      if (inRect(e.clientX, e.clientY) && W) { const [x, y] = toCell(e.clientX, e.clientY); setPin(clamp(x, 0, GW - 1), clamp(y, 0, GH - 1)); }
    };
    cv2.addEventListener('pointerup', up);
    cv2.addEventListener('pointercancel', up);
    cv2.addEventListener('pointerleave', () => hideChip());
    cv2.addEventListener('wheel', (e) => {
      e.preventDefault();
      closeEditor();
      zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016)));
    }, { passive: false });
    cv2.addEventListener('dblclick', (e) => { e.preventDefault(); if (!editOn()) zoomAt(e.clientX, e.clientY, 2); });
  }

  function onKey(e) {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' && t.type !== 'range' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return true; // typing: swallow
    const k = e.key;
    if (k === '1' || k === '2' || k === '3') { setStyle(['old', 'aerial', 'hex'][+k - 1]); return true; }
    if (k === ' ') { e.preventDefault(); setPlay(!st.play); return true; }
    if (k === '[') { setMonth(st.month >= 12 ? 11 : (st.month + 11) % 12); return true; }
    if (k === ']') { setMonth(st.month >= 12 ? 0 : (st.month + 1) % 12); return true; }
    if (k === '0') { resetView(); return true; }
    if (k === 'Tab') { e.preventDefault(); togglePanel(); return true; }
    if (k === 'Escape') {
      if (edit) closeEditor();
      else if (pin) { pin = null; renderPin(); wake(); }
      else if (st.edit) setEdit(false);
      else if (mode === 'phone' && !st.ringMin) { st.ringMin = true; applyPanelState(); }
      return true;
    }
    if (k === 'r' || k === 'R') { rebuildWith(Lab.newSeed()); return true; }
    return false;
  }

  /* ======================= point details: hover chip & pinned card (Details-on-Demand) ======================= */
  function hideChip() { if (ui.chip) ui.chip.style.display = 'none'; }
  // a sample point: base fields, or the zoom-detail grid where it covers the point
  function probe(x, y) {
    const m = mi(), bi = cellIdx(x, y);
    let F = null, fx = 0, fy = 0;
    if (det && det.D && view.z >= 1.5) {
      const D = det.D, ux = (x + 0.5 - D.rx0) / D.cs - 0.5, uy = (y + 0.5 - D.ry0) / D.cs - 0.5;
      if (ux >= 0 && uy >= 0 && ux <= D.w - 1 && uy <= D.h - 1) { F = D; fx = ux; fy = uy; }
    }
    const P = { x, y, bi, m };
    if (F) {
      const fi = clamp(Math.round(fy), 0, F.h - 1) * F.w + clamp(Math.round(fx), 0, F.w - 1), n = F.w * F.h;
      P.wt = F.water_type[fi]; P.z = S.samp(F.z_topo, F.w, F.h, fx, fy); P.zw = F.z_water[fi];
      P.T = m < 12 ? F.temp_m[m * n + fi] : avg12(F.temp_m, n, fi); P.P = m < 12 ? F.precip_m[m * n + fi] : sum12(F.precip_m, n, fi);
      P.biome = F.biome_id[fi]; P.AI = F.aridity_AI[fi];
      P.soil = [0, 1, 2, 3].map((k) => F.soil_comp[k * n + fi]); P.pft = [0, 1, 2, 3, 4, 5].map((k) => F.pft_cover[k * n + fi]);
      P.Tm = []; P.Pm = []; P.Sw = [];
      for (let k = 0; k < 12; k++) { P.Tm.push(F.temp_m[k * n + fi]); P.Pm.push(F.precip_m[k * n + fi]); P.Sw.push(F.snow_swe_m[k * n + fi]); }
      P.lake = F.lakeF[fi];
    } else {
      P.wt = W.water_type[bi]; P.z = S.samp(W.z_topo, GW, GH, x, y); P.zw = W.z_water[bi];
      P.T = S.tempAt(W, bi, m); P.P = S.precAt(W, bi, m);
      P.biome = W.biome_id[bi]; P.AI = W.aridity_AI[bi];
      P.soil = [0, 1, 2, 3].map((k) => W.soil_comp[k * N + bi]); P.pft = [0, 1, 2, 3, 4, 5].map((k) => W.pft_cover[k * N + bi]);
      P.Tm = []; P.Pm = []; P.Sw = [];
      for (let k = 0; k < 12; k++) { P.Tm.push(W.temp_m[k * N + bi]); P.Pm.push(W.precip_m[k * N + bi]); P.Sw.push(W.snow_swe_m[k * N + bi]); }
      P.lake = W.lakeId[bi];
    }
    return P;
  }
  const avg12 = (a, n, i) => { let s = 0; for (let k = 0; k < 12; k++) s += a[k * n + i]; return s / 12; };
  const sum12 = (a, n, i) => { let s = 0; for (let k = 0; k < 12; k++) s += a[k * n + i]; return s; };
  const isLakeT = (t) => t === WT.LAKE || t === WT.SALT;
  function elevText(P) {
    if (isLakeT(P.wt) || P.wt === WT.LAGOON) {
      const zl = P.zw, dep = Math.max(0, zl - P.z), nm = P.wt === WT.SALT ? '塩湖' : P.wt === WT.LAGOON ? '潟湖' : '湖';
      return `${nm}：湖面標高 ${zl.toFixed(0)} m・水深 ${dep.toFixed(0)} m`;
    }
    if (P.wt === WT.SEA) return `水深 ${Math.max(0, -P.z).toFixed(0)} m`;
    if (P.wt === WT.RIVER) return `河道：水面 ${Math.max(0, P.zw).toFixed(0)} m・水深 ${Math.max(0, P.zw - P.z).toFixed(1)} m`;
    return `標高 ${Math.max(0, P.z).toFixed(0)} m`;
  }
  const kmXY = (x, y) => `${((x + 0.5) * kmPerCell()).toFixed(1)} km E, ${((y + 0.5) * kmPerCell()).toFixed(1)} km S`;
  function hover(e) {
    if (isHex() || !W || !inRect(e.clientX, e.clientY) || edit) { hideChip(); return; }
    if (editOn()) { cv2.style.cursor = hitPlace(e.clientX, e.clientY) ? 'move' : 'crosshair'; hideChip(); return; }
    const [x, y] = toCell(e.clientX, e.clientY);
    const P = probe(clamp(x, 0, GW - 1), clamp(y, 0, GH - 1));
    const notes = terrainNotes(P.x, P.y, P);
    let h = `<div class="c1">${fmtLat(latAtY(P.y))} · ${kmXY(P.x, P.y)}</div>`;
    h += `<b>${elevText(P)}</b><br>`;
    h += `${monthLabel(P.m)}：${P.T.toFixed(1)} °C・${P.P.toFixed(0)} mm/${P.m < 12 ? '月' : '年'}<br>`;
    h += `<span class="c2">${BIOME[P.biome] ? BIOME[P.biome].name : '—'}</span>`;
    if (notes.length) h += `<div class="c3">地形特記：${notes.join('・')}</div>`;
    ui.chip.innerHTML = h;
    ui.chip.style.display = 'block';
    const w = ui.chip.offsetWidth, hh = ui.chip.offsetHeight;
    ui.chip.style.left = (e.clientX + 16 + w > innerWidth - 8 ? e.clientX - w - 12 : e.clientX + 16) + 'px';
    ui.chip.style.top = Math.min(e.clientY + 16, innerHeight - hh - 8) + 'px';
  }
  function setPin(x, y) { pin = { x, y, more: false }; renderPin(); wake(); }
  function renderPin() {
    const card = ui.card;
    if (!pin || !W) { card.style.display = 'none'; return; }
    const P = probe(pin.x, pin.y), bi = P.bi, notes = terrainNotes(P.x, P.y, P);
    const compact = mode === 'phone' && !pin.more;
    let h = `<div class="mp-card-h"><b>${elevText(P)}</b><span class="sp"></span>`;
    if (mode === 'phone') h += `<button type="button" data-a="more">${pin.more ? '簡易 ▾' : '詳細 ▴'}</button>`;
    h += `<button type="button" data-a="x" aria-label="閉じる">×</button></div>`;
    h += `<div class="mp-card-s">${fmtLat(latAtY(P.y))} · ${kmXY(P.x, P.y)} · ${BIOME[P.biome] ? BIOME[P.biome].name : ''}</div>`;
    h += `<div class="mp-card-s">${monthLabel(P.m)}：${P.T.toFixed(1)} °C・${P.P.toFixed(0)} mm/${P.m < 12 ? '月' : '年'}</div>`;
    if (notes.length) h += `<div class="mp-card-n">地形特記：${notes.join('・')}</div>`;
    if (!compact) {
      h += climograph(P);
      h += stackBar('土壌組成', P.soil, SOIL_JP, ['#7a5a3a', '#cdb68a', '#8a847e', '#3e393c']);
      h += stackBar('植生 PFT', P.pft, PFT_JP, ['#2f6b3a', '#7aa04a', '#2c5848', '#c2c070', '#4f8a80', '#9a9878']);
      const acc = W.flow_acc[bi], rw = W.riverDist[bi] < W.riverW[bi] * 0.5 + W.gridMeta.dx_m ? W.riverW[bi] : 0, st0 = W.stress[bi];
      h += `<div class="mp-met"><div><span>流域面積</span><b>${P.wt === WT.LAND || P.wt === WT.RIVER ? fmtA(acc) : '—'}</b></div>`;
      h += `<div><span>実寸川幅</span><b>${rw > 0 ? rw.toFixed(rw < 10 ? 1 : 0) + ' m' : '—'}</b></div>`;
      h += `<div><span>乾燥指数 AI</span><b>${P.wt === WT.LAND ? Math.min(P.AI, 99).toFixed(2) : '—'}</b></div>`;
      h += `<div><span>岩石硬度 R</span><b>${W.rock_hard[bi].toFixed(2)}</b></div>`;
      h += `<div><span>地殻応力 σ</span><b>${st0 >= 0 ? '圧縮' : '引張'} ${Math.abs(st0).toFixed(2)}</b></div>`;
      h += `<div><span>プレート境界</span><b>${BT_JP[W.btype[bi]] || '—'}</b></div></div>`;
    }
    card.innerHTML = h;
    card.style.display = 'block';
    card.classList.toggle('compact', compact);
    card.querySelector('[data-a=x]').onclick = () => { pin = null; renderPin(); wake(); };
    const mb = card.querySelector('[data-a=more]');
    if (mb) mb.onclick = () => { pin.more = !pin.more; renderPin(); };
  }
  const fmtA = (a) => (a >= 1000 ? Math.round(a).toLocaleString('en-US') : a >= 10 ? a.toFixed(0) : a.toFixed(1)) + ' km²';
  function stackBar(title, v, names, cols) {
    let s = 0; for (const x of v) s += Math.max(0, x);
    if (s < 1e-4) return `<div class="mp-bar"><div class="t">${title}</div><div class="b empty">—</div></div>`;
    let h = `<div class="mp-bar"><div class="t">${title}</div><div class="b">`;
    v.forEach((x, k) => { const p = (Math.max(0, x) / s) * 100; if (p > 0.5) h += `<i style="width:${p.toFixed(1)}%;background:${cols[k]}" title="${names[k]} ${p.toFixed(0)}%"></i>`; });
    h += '</div><div class="k">';
    v.forEach((x, k) => { const p = (Math.max(0, x) / s) * 100; if (p >= 8) h += `<span><em style="background:${cols[k]}"></em>${names[k]} ${p.toFixed(0)}%</span>`; });
    return h + '</div></div>';
  }
  // 12-month climograph: temperature line, precipitation bars, snow water equivalent (SWE) area
  function climograph(P) {
    const w = 256, h = 116, l = 26, r = 26, t = 8, b = 18, iw = w - l - r, ih = h - t - b;
    let tmin = Math.min(...P.Tm), tmax = Math.max(...P.Tm);
    tmin = Math.floor(Math.min(tmin, 0) / 10) * 10; tmax = Math.ceil(Math.max(tmax, tmin + 20) / 10) * 10;
    const pmax = Math.max(50, ...P.Pm, ...P.Sw.map((v) => v * 0.5));
    const pS = Math.pow(10, Math.floor(Math.log10(pmax))), pTop = Math.ceil(pmax / pS) * pS;
    const X = (k) => l + (k + 0.5) * (iw / 12), YT = (v) => t + ih * (1 - (v - tmin) / (tmax - tmin)), YP = (v) => t + ih * (1 - v / pTop);
    let s = `<svg class="mp-clim" viewBox="0 0 ${w} ${h}" role="img" aria-label="12ヶ月雨温図">`;
    s += `<rect x="${l}" y="${t}" width="${iw}" height="${ih}" fill="rgba(148,163,184,0.05)"/>`;
    if (tmin < 0 && tmax > 0) s += `<line x1="${l}" x2="${l + iw}" y1="${YT(0)}" y2="${YT(0)}" stroke="rgba(148,163,184,0.45)" stroke-dasharray="2 2"/>`;
    // SWE (mm water) on the precipitation axis at half scale
    if (Math.max(...P.Sw) > 1) {
      let d = `M${X(0)},${YP(0)}`; for (let k = 0; k < 12; k++) d += ` L${X(k)},${YP(Math.min(pTop, P.Sw[k] * 0.5))}`; d += ` L${X(11)},${YP(0)} Z`;
      s += `<path d="${d}" fill="rgba(226,240,255,0.28)" stroke="rgba(226,240,255,0.8)" stroke-width="1" stroke-dasharray="3 2"/>`;
    }
    const bw = (iw / 12) * 0.62;
    for (let k = 0; k < 12; k++) s += `<rect x="${(X(k) - bw / 2).toFixed(1)}" y="${YP(P.Pm[k]).toFixed(1)}" width="${bw.toFixed(1)}" height="${(t + ih - YP(P.Pm[k])).toFixed(1)}" fill="${k === P.m ? '#38bdf8' : 'rgba(56,189,248,0.55)'}"/>`;
    let d = ''; for (let k = 0; k < 12; k++) d += (k ? ' L' : 'M') + X(k).toFixed(1) + ',' + YT(P.Tm[k]).toFixed(1);
    s += `<path d="${d}" fill="none" stroke="#f97316" stroke-width="2"/>`;
    for (let k = 0; k < 12; k++) s += `<circle cx="${X(k).toFixed(1)}" cy="${YT(P.Tm[k]).toFixed(1)}" r="${k === P.m ? 3.2 : 1.8}" fill="#f97316"/>`;
    for (let k = 0; k < 12; k++) s += `<text x="${X(k).toFixed(1)}" y="${h - 5}" text-anchor="middle" font-size="8.5" fill="${k === P.m ? '#e2e8f0' : '#94a3b8'}">${k + 1}</text>`;
    s += `<text x="${l - 4}" y="${t + 7}" text-anchor="end" font-size="8.5" fill="#f97316">${tmax}°</text><text x="${l - 4}" y="${t + ih}" text-anchor="end" font-size="8.5" fill="#f97316">${tmin}°</text>`;
    s += `<text x="${l + iw + 4}" y="${t + 7}" font-size="8.5" fill="#38bdf8">${pTop}</text><text x="${l + iw + 4}" y="${t + ih}" font-size="8.5" fill="#38bdf8">0</text>`;
    s += '</svg>';
    const ann = P.Pm.reduce((a, b2) => a + b2, 0), tav = P.Tm.reduce((a, b2) => a + b2, 0) / 12;
    s += `<div class="mp-clim-k"><span style="color:#f97316">● 気温 年平均 ${tav.toFixed(1)} °C</span><span style="color:#38bdf8">■ 降水 年 ${ann.toFixed(0)} mm</span>${Math.max(...P.Sw) > 1 ? `<span style="color:#e2f0ff">▨ 積雪SWE 最大 ${Math.max(...P.Sw).toFixed(0)} mm</span>` : ''}</div>`;
    return s;
  }
  // 地形特記: judged from the simulated fields (no forced shapes)
  let notesIdx = null;
  function terrainNotes(x, y, P) {
    const bi = cellIdx(x, y), out = [], wt = P.wt;
    if (!notesIdx || notesIdx.W !== W) {
      const fm = new Uint8Array(N);
      for (const L of W.faultLines) for (let k = 0; k < L.pts.length; k += 2) fm[cellIdx(L.pts[k], L.pts[k + 1])] = 1;
      const dm = new Uint8Array(N);
      for (const d of W.riverGraph.deltas) for (let yy = 0; yy < d.h; yy++) for (let xx = 0; xx < d.w; xx++) if (d.land[yy * d.w + xx]) dm[cellIdx(d.x0 + (xx + 0.5) * d.cs - 0.5, d.y0 + (yy + 0.5) * d.cs - 0.5)] = 1;
      const om = new Uint8Array(N);
      for (const o of W.riverGraph.oxbows) for (let k = 0; k < o.pts.length; k += 2) om[cellIdx(o.pts[k], o.pts[k + 1])] = 1;
      notesIdx = { W, fault: Lab.distField(fm, GW, GH), delta: dm, ox: Lab.distField(om, GW, GH) };
    }
    const nd = notesIdx, km = kmPerCell(), cf = W.coastal_feats, land = wt === WT.LAND;
    for (const v of W.volcanoes) {
      const r = (Math.hypot(x - v.x, y - v.y) * km) / Math.max(0.5, v.R_km);
      if (r > 1) continue;
      out.push((v.act > 0.45 ? '活火山' : '休火山') + '（' + (VTYPE_JP[v.type] || v.type) + '）');
      if (v.type === 'caldera' && isLakeT(wt)) out.push('カルデラ湖');
      break;
    }
    const bt = W.btype[bi];
    if (land && (bt === 1 || bt === 4) && W.stress[bi] > 0.25 && W.z_topo[bi] > 400) out.push('造山帯（褶曲山脈）');
    if (bt === 2 && (land || isLakeT(wt))) out.push(isLakeT(wt) ? '構造湖（地溝湖）' : '地溝帯');
    if (land && nd.fault[bi] * km < Math.max(2, km * 1.5)) out.push('断層');
    if (wt === WT.SEA && W.uplift_U[bi] < -0.5 && W.z_topo[bi] < -4000) out.push('海溝');
    const slp = W.slope[bi];
    if (land && W.rock_hard[bi] > 0.6 && W.z_topo[bi] > 300 && slp < 0.03) out.push('台地／高原');
    if (land && slp > 0.35) out.push('急斜面・崖');
    if (W.perm[bi]) out.push('氷河・万年雪');
    if (land && cf.terrace && cf.terrace[bi] > 0.3) out.push('河岸段丘');
    if (land && cf.levee[bi] > 0.15) out.push('自然堤防');
    if (land && cf.backswamp[bi] > 0.2) out.push('後背湿地');
    if (land && cf.dune[bi] > 0.2) out.push('海岸砂丘');
    if (cf.cliff[bi] > 0.4) out.push('海食崖');
    if (cf.ria[bi] > 0.3) out.push('リアス海岸');
    if (cf.barrier[bi] > 0.3) out.push('砂州・砂嘴');
    if (wt === WT.LAGOON) out.push('潟湖（ラグーン）');
    if (nd.delta[bi]) out.push('三角州（デルタ）');
    if (nd.ox[bi] * km < 1 + km) out.push('旧河道（三日月湖）');
    if (P.lake >= 0 && W.lakes[P.lake] && isLakeT(wt)) { const L = W.lakes[P.lake]; if (L.closed) out.push(L.salt ? '内陸塩湖（閉塞流域）' : '閉塞湖'); }
    if (wt === WT.RIVER || (land && W.riverDist[bi] < W.riverW[bi])) {
      const R = nearestRiver(x, y);
      if (R && R.estuary && R.zw[Math.max(0, R.n - 1)] < 0.5 && Math.hypot(R.x[R.n - 1] - x, R.y[R.n - 1] - y) * km < 30) out.push('エスチュアリー（三角江）');
    }
    if (wt === WT.SEA) {
      const ci = cIdx(x, y), m = st.month >= 12 ? 6 : st.month;
      const up = W.upwelling_m[m * NC + ci], dT = W.sst_anom_m[m * NC + ci];
      const cu = W.curr_m[m * 2 * NC + ci], cv = W.curr_m[(m * 2 + 1) * NC + ci], sp = Math.hypot(cu, cv);
      if (up > 2e-6) out.push('沿岸湧昇域');
      if (dT > 1 && sp > 0.08) out.push('暖流'); else if (dT < -1 && sp > 0.05) out.push('寒流');
    }
    return [...new Set(out)];
  }
  function nearestRiver(x, y) {
    let best = null, bd = 9;
    for (const R of W.riverGraph.rivers) for (let k = 0; k < R.n; k += 2) { const d = Math.abs(R.x[k] - x) + Math.abs(R.y[k] - y); if (d < bd) { bd = d; best = R; } }
    return best;
  }

  /* ======================= Layer 6: photoreal aerial composite (ver 2.2) ======================= */
  // Texture tiles in OUTPUT-PIXEL space (so the finest grain is always ≈ 1 screen pixel):
  //  TF = 6-octave fBm with a periodic domain warp (canopy / micro-relief, mean ≈ 0.5)
  //  TR = ridged periodic noise (rock joints, cracks) · TG = white noise (grain) · TS2 = periodic sand-ripple phase
  const TS = 256;
  let TF = null, TR = null, TG = null;
  function buildTiles() {
    const nz = Lab.Noise(0x51ab), nw = Lab.Noise(0x7e11), rng = Lab.RNG(0x51ab);
    TF = new Float32Array(TS * TS); TR = new Float32Array(TS * TS); TG = new Float32Array(TS * TS);
    const P = 8; // lattice period (cells) of the lowest octave over the tile
    let mn = 1e9, mx = -1e9;
    for (let y = 0; y < TS; y++) for (let x = 0; x < TS; x++) {
      const u = (x / TS) * P, v = (y / TS) * P;
      const wx = nw.fbmp(u, v, P, P, 3) * 0.9, wy = nw.fbmp(u + 3.7, v + 1.9, P, P, 3) * 0.9; // periodic warp
      const f = nz.fbmp(u + wx, v + wy, P, P, 6, 0.55);
      TF[y * TS + x] = f; mn = Math.min(mn, f); mx = Math.max(mx, f);
      let r = 0, a = 1, nrm = 0;
      for (let o = 0, q = P * 2; o < 4 && q <= 256; o++, q *= 2) { r += a * (1 - Math.abs(nz.n2p((x / TS) * q + 17, (y / TS) * q + 5, q, q))); nrm += a; a *= 0.55; }
      TR[y * TS + x] = Math.pow(r / nrm, 3);
      TG[y * TS + x] = rng();
    }
    for (let i = 0; i < TS * TS; i++) TF[i] = (TF[i] - mn) / (mx - mn || 1);
  }
  const tex = (T, x, y) => T[((y & (TS - 1)) << 8) | (x & (TS - 1))];
  const texL = (T, u, v) => { // bilinear, periodic
    const x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0;
    const a = tex(T, x0, y0), b = tex(T, x0 + 1, y0), c = tex(T, x0, y0 + 1), d = tex(T, x0 + 1, y0 + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  const SOIL_C = [[104, 84, 60], [186, 168, 132], [128, 122, 114], [70, 64, 64]]; // fertile, coarse/sand, rock, volcanic
  const PFT_ORDER = [3, 5, 4, 1, 2, 0];
  const TREE = [1, 1, 1, 0, 0.4, 0]; // how strongly a PFT follows the wet valleys (trees) vs the dry ridges (grass, tundra)
  // Horn (1981) hillshade on any grid; light from azimuth `azD` (deg), altitude 45°; returns ≈1 on flat ground
  function hornShade(z, w, h, dxm, surfOf, azD) {
    const out = new Float32Array(w * h), km = dxm / 1000, kz = clamp(4 * Math.pow(km, -0.6), 1.4, 8);
    // kz (Layer 0, V1): effective gradient E = kz·Δx_km/4 ≥ 1; the display exaggeration never drops below it
    const ex = Math.max((kz * km) / 4, clamp(Math.pow(dxm / 120, 0.42), 1, 4.5));
    const zen = Math.PI / 4, az = ((azD === undefined ? 315 : azD) * Math.PI) / 180, cz = Math.cos(zen), sz = Math.sin(zen);
    const at = (x, y) => surfOf(clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const a = at(x - 1, y - 1), b = at(x, y - 1), c = at(x + 1, y - 1), d = at(x - 1, y), f = at(x + 1, y), g = at(x - 1, y + 1), hh = at(x, y + 1), i = at(x + 1, y + 1);
      const dzdx = ((c + 2 * f + i) - (a + 2 * d + g)) / (8 * dxm) * ex, dzdy = ((g + 2 * hh + i) - (a + 2 * b + c)) / (8 * dxm) * ex;
      const slope = Math.atan(Math.hypot(dzdx, dzdy)), asp = Math.atan2(dzdy, -dzdx);
      const hs = cz * Math.cos(slope) + sz * Math.sin(slope) * Math.cos(az - asp - Math.PI / 2);
      out[y * w + x] = clamp(hs / cz, 0, 1.6);
    }
    return out;
  }
  // per-cell optical inputs for one grid F (base W or a zoom-detail D) and month m
  function cellOptics(F, m) {
    const w = F.w, h = F.h, n = w * h, mm = m >= 12 ? (W.lat >= 0 ? 6 : 0) : m;
    const O = { w, h, n, wat: new Float32Array(n), dep: new Float32Array(n), wk: new Uint8Array(n), soil: new Float32Array(3 * n), rock: new Float32Array(n), sand: new Float32Array(n),
      p: new Float32Array(6 * n), leaf: new Float32Array(n), dry: new Float32Array(n), snow: new Float32Array(n), haze: new Float32Array(n), ice: new Float32Array(n), surf: new Float32Array(n) };
    const surfZ = (j) => (F.water_type[j] === WT.LAND || F.water_type[j] === WT.RIVER ? Math.max(0, F.z_topo[j]) : Math.max(0, F.z_water[j] || 0));
    const cellA = (F.dxm / 1000) ** 2, acc = F.flow_acc || F.flow_accF, expo = F.expo;
    for (let i = 0; i < n; i++) {
      const t = F.water_type[i], z = F.z_topo[i], zw = F.z_water[i];
      const x = i % w, y = (i / w) | 0, bx = F.bx0 + (x + 0.5) * F.bcs - 0.5, by = F.by0 + (y + 0.5) * F.bcs - 0.5;
      O.haze[i] = W.humidity_m ? sampC(W.humidity_m, mm * NC, bx, by) : 0.5;
      O.ice[i] = m >= 12 ? F.ice_cover_m[6 * n + i] : F.ice_cover_m[mm * n + i];
      if (t !== WT.LAND && (t === WT.SEA || zw - z > 0 || t === WT.RIVER)) {
        const d = Math.max(0, (t === WT.SEA || t === WT.LAGOON ? 0 : zw) - z);
        // signed surface from the continuous elevation: z_topo − water level (the shore is its zero crossing)
        O.wat[i] = t === WT.RIVER ? -3 : -clamp(d, 0.6, 12); // shore-softened (≤ 12 m): the zero crossing lies between land and water cells
        O.dep[i] = t === WT.RIVER ? 2 : Math.max(0.3, d);
        O.wk[i] = t === WT.SEA ? 1 : t === WT.LAGOON ? 4 : t === WT.SALT ? 3 : t === WT.RIVER ? 5 : 2;
      } else O.wat[i] = NaN; // land: filled below from the neighbouring water level
      let sr = 0, sg = 0, sb = 0, sw = 0;
      for (let k = 0; k < 4; k++) { const v = F.soil_comp[k * n + i]; sr += v * SOIL_C[k][0]; sg += v * SOIL_C[k][1]; sb += v * SOIL_C[k][2]; sw += v; }
      if (sw > 1e-3) { sr /= sw; sg /= sw; sb /= sw; O.rock[i] = F.soil_comp[2 * n + i] / sw; O.sand[i] = F.soil_comp[n + i] / sw; } else { sr = 150; sg = 136; sb = 112; }
      O.soil[i * 3] = sr; O.soil[i * 3 + 1] = sg; O.soil[i * 3 + 2] = sb;
      for (let k = 0; k < 6; k++) O.p[k * n + i] = F.pft_cover[k * n + i];
      O.leaf[i] = F.phenology_m[(2 * mm) * n + i]; O.dry[i] = F.phenology_m[(2 * mm + 1) * n + i];
      // snow cover: saturating with SWE, shed by steep slopes (avalanching), permanent ice kept
      const swe = m >= 12 ? (F.perm && F.perm[i] ? 400 : 0) : F.snow_swe_m[mm * n + i];
      const sdeg = (F.slope ? F.slope[i] : 0) * 57.2958, sf = 1 - smooth(28, 48, sdeg);
      const aRaw = 1 - Math.exp(-swe / 80);
      O.snow[i] = t === WT.LAND || t === WT.RIVER ? Math.max(aRaw, F.perm && F.perm[i] ? 0.97 : 0) * (0.08 + 0.92 * sf) : 0;
      O.surf[i] = expo ? expo[i] : 0.4;
    }
    // land: height above the water level of the nearest water among the 8 neighbours (sea 0, lake z_lake), so that
    // the zero crossing of the bicubic surface follows the continuous z_topo — never the cell staircase
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!Number.isNaN(O.wat[i])) continue;
      let lv = 0, found = false;
      for (let dy = -1; dy <= 1 && !found; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = yy * w + xx, tj = F.water_type[j];
        if (tj === WT.LAKE || tj === WT.SALT) { lv = F.z_water[j]; found = true; break; }
        if (tj === WT.SEA || tj === WT.LAGOON) { lv = 0; found = true; break; }
      }
      O.wat[i] = clamp(F.z_topo[i] - lv, 0.6, 12);
    }
    // multi-scale terrain descriptors
    O.shade = hornShade(F.z_topo, w, h, F.dxm, surfZ);
    const sunEq = hornShade(F.z_topo, w, h, F.dxm, surfZ, W.lat >= 0 ? 180 : 0); // midday sun from the equator side
    // curvature is measured at ≥ 1 base cell on zoom-detail grids: second derivatives of the bicubic upsampling jump
    // at base-cell borders and would print a checkerboard; the fine term only keeps the micro relief
    const bcs = F.bcs || 1, rC = Math.max(2, Math.round(1.2 / bcs)), kF = 0.35 * Math.min(1, 1.5 * bcs);
    const zc = S.blur(Float32Array.from({ length: n }, (_, j) => surfZ(j)), w, h, rC, 2);
    O.curv = new Float32Array(n); O.vm = new Float32Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, xl = Math.max(0, x - 1), xr = Math.min(w - 1, x + 1), yu = Math.max(0, y - 1), yd = Math.min(h - 1, y + 1);
      const z0 = surfZ(i), nb = [surfZ(y * w + xl), surfZ(y * w + xr), surfZ(yu * w + x), surfZ(yd * w + x)];
      const mean = (nb[0] + nb[1] + nb[2] + nb[3]) / 4, mad = (Math.abs(nb[0] - z0) + Math.abs(nb[1] - z0) + Math.abs(nb[2] - z0) + Math.abs(nb[3] - z0)) / 4;
      // concave (valley) > 0, convex (ridge) < 0 — fine scale relative to the local relief, plus the 2-cell scale
      const cF = (mean - z0) / (mad + 2), cC = (zc[i] - z0) / (Math.abs(zc[i] - z0) + mad + 6);
      O.curv[i] = clamp(kF * cF + 0.85 * cC, -1, 1);
      const wet = acc ? clamp(Math.log10(Math.max(1, acc[i] / cellA)) / 2.6, 0, 1) : 0;
      const sm = F.soil_moisture ? smooth(40, 420, F.soil_moisture[i]) : 0;
      // vegetation terrain modulation: wet hollows / channels (+), sun-baked equator-facing slopes and ridges (−)
      O.vm[i] = 0.45 * wet + 0.35 * sm - 0.55 * (sunEq[i] - 1);
    }
    O.curv = S.blur(O.curv, w, h, Math.max(1, Math.round(0.5 / bcs)), 1); // no single-cell pits / spikes
    for (let i = 0; i < n; i++) O.vm[i] = clamp(O.vm[i] + 0.55 * O.curv[i], -1, 1);
    O.snow = S.blur(O.snow, w, h, 1, 1);
    // chamfer distance (cells) to the opposite medium (land ↔ water): a lower bound for the shore distance where the
    // signed surface is flat (shallow flats) so surf and beaches stay at their true width
    O.sd = new Float32Array(n);
    {
      const D = O.sd, BIG = 1e6;
      for (let i = 0; i < n; i++) {
        const x = i % w, y = (i / w) | 0, me = O.wat[i] > 0;
        let edge = false;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < w && yy < h && (O.wat[yy * w + xx] > 0) !== me) { edge = true; break; } }
        D[i] = edge ? 0.5 : BIG;
      }
      const a = 1, b = 1.4142;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; let v = D[i]; if (x > 0) v = Math.min(v, D[i - 1] + a); if (y > 0) { v = Math.min(v, D[i - w] + a); if (x > 0) v = Math.min(v, D[i - w - 1] + b); if (x < w - 1) v = Math.min(v, D[i - w + 1] + b); } D[i] = v; }
      for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; let v = D[i]; if (x < w - 1) v = Math.min(v, D[i + 1] + a); if (y < h - 1) { v = Math.min(v, D[i + w] + a); if (x < w - 1) v = Math.min(v, D[i + w + 1] + b); if (x > 0) v = Math.min(v, D[i + w - 1] + b); } D[i] = v; }
    }
    O.seaW = S.blur(Float32Array.from(O.wk, (k) => (k === 1 || k === 4 ? 1 : 0)), w, h, Math.max(2, Math.round(1.5 / (F.bcs || 1))), 2);
    // gradient magnitude of the signed water surface → per-pixel distance to the shoreline (cells)
    O.g = new Float32Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, xl = Math.max(0, x - 1), xr = Math.min(w - 1, x + 1), yu = Math.max(0, y - 1), yd = Math.min(h - 1, y + 1);
      O.g[i] = Math.max(1, Math.hypot((O.wat[y * w + xr] - O.wat[y * w + xl]) / (xr - xl || 1), (O.wat[yd * w + x] - O.wat[yu * w + x]) / (yd - yu || 1)));
    }
    return O;
  }
  // water optics (Beer–Lambert, per channel): the bottom (sand / mud) shows through shallow water, the column
  // colour takes over with depth — emerald / turquoise reefs → blue-green shelf → navy ocean
  const KSEA = [0.22, 0.045, 0.028], KLAKE = [0.3, 0.09, 0.08];
  function waterRGB(kind, d, out) {
    let K, bot, col;
    if (kind === 1 || kind === 4) { d = Math.max(d, 2.2); /* optical depth ≥ 2.2 m: emerald / turquoise shallows, never white */ K = KSEA; bot = [196, 182, 146]; const g = smooth(40, 2600, d); col = [lerp(14, 6, g), lerp(70, 26, g), lerp(96, 58, g)]; }
    else if (kind === 3) { K = [0.12, 0.08, 0.07]; bot = [228, 226, 214]; col = [96, 140, 144]; }
    else if (kind === 5) { out[0] = 66; out[1] = 94; out[2] = 96; return out; }
    else { K = KLAKE; bot = [120, 116, 86]; col = [16, 52, 64]; }
    for (let c = 0; c < 3; c++) { const T = Math.exp(-2 * K[c] * d); out[c] = col[c] + (bot[c] - col[c]) * T; }
    return out;
  }
  // render optics O (grid F) into an RGBA image of outW × outH covering the whole grid; rows [r0, r1)
  function composeRows(F, O, img, outW, outH, r0, r1) {
    const w = O.w, h = O.h, n = O.n, d = img.data;
    const mpp = (F.dxm * w) / outW, cpp = w / outW; // metres and grid cells per output pixel
    const fine = smooth(400, 30, mpp);              // how much sub-cell texture is resolvable
    const P = new Float32Array(6), wc = [0, 0, 0];
    const gr = TG, kTile = 1; // texture lookup scale: 1 texel per output pixel
    for (let py = r0; py < r1; py++) {
      const fy = ((py + 0.5) * h) / outH - 0.5, y0 = clamp(Math.floor(fy), 0, h - 1), y1 = Math.min(h - 1, y0 + 1), ty = clamp(fy - y0, 0, 1);
      for (let px = 0; px < outW; px++) {
        const fx = ((px + 0.5) * w) / outW - 0.5, x0 = clamp(Math.floor(fx), 0, w - 1), x1 = Math.min(w - 1, x0 + 1), tx = clamp(fx - x0, 0, 1);
        const i00 = y0 * w + x0, i10 = y0 * w + x1, i01 = y1 * w + x0, i11 = y1 * w + x1;
        const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
        const L = (a, o) => a[o + i00] * w00 + a[o + i10] * w10 + a[o + i01] * w01 + a[o + i11] * w11;
        const L3 = (a, c) => a[i00 * 3 + c] * w00 + a[i10 * 3 + c] * w10 + a[i01 * 3 + c] * w01 + a[i11 * 3 + c] * w11;
        let wv = L(O.wat, 0);
        const mixed = (O.wat[i00] > 0) !== (O.wat[i11] > 0) || (O.wat[i10] > 0) !== (O.wat[i01] > 0) || (O.wat[i00] > 0) !== (O.wat[i10] > 0);
        if (mixed) wv = S.cubic(O.wat, w, h, fx, fy); // Catmull–Rom bicubic at the shore → sub-pixel, curved coastlines
        const dEst = (wv / L(O.g, 0)) * F.dxm, dLow = Math.max(0, L(O.sd, 0) - 1) * F.dxm;
        const dm = (wv >= 0 ? 1 : -1) * Math.max(Math.abs(dEst), dLow); // signed distance to the shore (m), + land
        const wf = clamp(0.5 - dm / Math.max(1, mpp), 0, 1); // shoreline = zero crossing, anti-aliased over one output pixel
        // pixel-space textures
        const tf = tex(TF, px * kTile, py * kTile), tf2 = texL(TF, px * 0.37 + 61, py * 0.37 + 17), tg = tex(gr, px, py), tr = tex(TR, px, py);
        let r = 0, g = 0, b = 0;
        if (wf < 0.999) {
          const rock = L(O.rock, 0), sand = L(O.sand, 0), cv = L(O.curv, 0), vm = L(O.vm, 0), sh = L(O.shade, 0);
          // bare ground: soil colour + grain, rock joints on rocky ground, wind ripples on sand
          const gnoise = (tg - 0.5) * (0.1 + 0.08 * fine) + (tf - 0.5) * 0.12;
          r = L3(O.soil, 0); g = L3(O.soil, 1); b = L3(O.soil, 2);
          const crack = 1 - 0.28 * rock * tr * (0.4 + 0.6 * fine), rip = 1 + 0.06 * sand * Math.sin((px * 0.9 + py * 0.35) + tf * 9) * fine;
          const kk = (1 + gnoise) * crack * rip;
          r *= kk; g *= kk; b *= kk;
          // ridges: dry, bright rock; hollows: darker, moister
          const ridge = Math.max(0, -cv), hollow = Math.max(0, cv);
          r = lerp(r, 150, 0.25 * ridge * rock); g = lerp(g, 142, 0.25 * ridge * rock); b = lerp(b, 132, 0.25 * ridge * rock);
          const leaf = L(O.leaf, 0), dry = L(O.dry, 0);
          let pv = 0;
          for (let k = 0; k < 6; k++) { P[k] = L(O.p, k * n); pv += P[k]; }
          // understory / litter between crowns
          const us = 0.65 * smooth(0.25, 0.9, pv);
          r = lerp(r, lerp(74, 140, dry), us); g = lerp(g, lerp(88, 126, dry), us); b = lerp(b, lerp(50, 84, dry), us);
          // vegetation density = PFT probability × terrain modulation (dendritic: valleys, shade) × warped fBm grain
          const micro = 0.55 + 0.9 * tf2 * (0.6 + 0.4 * tf);
          for (const k of PFT_ORDER) {
            const p = P[k];
            if (p < 0.004) continue;
            const tv = TREE[k] ? vm : -0.7 * vm;
            const M = clamp(p * (1 + 0.85 * tv) * micro, 0, 1);
            let cr, cg, cb;
            if (k === 0) { cr = 34; cg = 64; cb = 38; }
            else if (k === 1) { const a = leaf; if (a > 0.5) { const q = (a - 0.5) * 2; cr = lerp(132, 62, q); cg = lerp(100, 92, q); cb = lerp(56, 46, q); } else { const q = a * 2; cr = lerp(104, 132, q); cg = lerp(92, 100, q); cb = lerp(80, 56, q); } }
            else if (k === 2) { cr = 32; cg = 52; cb = 42; }
            else if (k === 3) { cr = lerp(118, 176, dry); cg = lerp(132, 158, dry); cb = lerp(72, 106, dry); }
            else if (k === 4) { cr = 72; cg = 92; cb = 70; }
            else { cr = lerp(116, 138, dry); cg = lerp(116, 120, dry); cb = lerp(88, 96, dry); }
            if (TREE[k] === 1) { const cg2 = 0.8 + 0.4 * tg * fine + 0.25 * (tf - 0.5); cr *= cg2; cg *= cg2; cb *= cg2; } // crown grain
            const a = M * 0.95;
            r += (cr - r) * a; g += (cg - g) * a; b += (cb - b) * a;
          }
          const ao = 1 - 0.24 * hollow, hl = 1 + 0.1 * ridge;
          // snow FIRST (capped brightness: sunlit 238/243/248, shaded blue 145/168/195; fractal edge), shading AFTER
          let sn = L(O.snow, 0);
          if (sn > 0.004) {
            sn = clamp(sn + (tf - 0.5) * 1.6 * sn * (1 - sn) * 2 + (hollow - ridge) * 0.25 * sn * (1 - sn) * 2, 0, 1);
            const lit = clamp(0.2 + 0.75 * sh, 0, 1);
            r = lerp(r, lerp(145, 238, lit), sn); g = lerp(g, lerp(168, 243, lit), sn); b = lerp(b, lerp(195, 248, lit), sn);
          }
          // multi-scale shading on everything incl. snow: directional Horn hillshade (kz) × valley AO × ridge highlight
          const sf = Math.min(lerp(1.6, 1.04, sn), (0.38 + 0.68 * sh) * ao * hl);
          r *= sf; g *= sf; b *= sf;
          // beach: sandy strip on the land side of exposed, low shores (true width, ≥ sub-pixel blend)
          const seaG = smooth(0.02, 0.25, L(O.seaW, 0)); // smooth sea-shore gate (no cell staircase on the beach edge)
          if (seaG > 0 && dm >= 0 && dm < 400 + mpp) {
            const bw = (40 + 180 * sand) * smooth(0.1, 0.5, L(O.surf, 0) + sand);
            if (bw > 1) { const cov = seaG * clamp((bw - dm) / mpp + 0.5, 0, 1) * clamp(bw / mpp * 2, 0, 1) * (1 - L(O.snow, 0)); r = lerp(r, 206 * (0.9 + 0.2 * tg), cov); g = lerp(g, 192 * (0.9 + 0.2 * tg), cov); b = lerp(b, 156 * (0.9 + 0.2 * tg), cov); }
          }
        }
        if (wf > 0.001) {
          // depth & kind from the water corners only (no land bleed), colour per pixel by Beer–Lambert
          const q00 = O.wat[i00] < 0 ? w00 : 0, q10 = O.wat[i10] < 0 ? w10 : 0, q01 = O.wat[i01] < 0 ? w01 : 0, q11 = O.wat[i11] < 0 ? w11 : 0, qsum = q00 + q10 + q01 + q11;
          let kind = 1, dep = 1;
          if (qsum > 0.001) {
            dep = (O.dep[i00] * q00 + O.dep[i10] * q10 + O.dep[i01] * q01 + O.dep[i11] * q11) / qsum;
            kind = O.wk[q00 >= q10 && q00 >= q01 && q00 >= q11 ? i00 : q10 >= q01 && q10 >= q11 ? i10 : q01 >= q11 ? i01 : i11];
          }
          dep = lerp(dep, Math.min(dep, Math.max(1.5, -dm * 0.05 + 1.5)), fine); // shoaling toward the shore (resolvable zoom only)
          waterRGB(kind, dep, wc);
          const ripple = 1 + (tf - 0.5) * 0.06 + (tg - 0.5) * 0.03 * fine;
          let wr = wc[0] * ripple, wg = wc[1] * ripple, wb = wc[2] * ripple;
          const ice = L(O.ice, 0);
          if (ice > 0.05) { wr = lerp(wr, 222, ice); wg = lerp(wg, 232, ice); wb = lerp(wb, 240, ice); }
          // surf: thin white fringe on exposed sea coasts (true width ≈ 20–90 m)
          if ((kind === 1 || kind === 4) && dm < 0 && dm > -(200 + mpp)) {
            const fw = 20 + 70 * L(O.surf, 0);
            const cov = clamp((fw + dm) / mpp + 0.5, 0, 1) * clamp(fw / mpp * 2.5, 0, 1) * (0.6 + 0.4 * tf);
            wr = lerp(wr, 236, cov * 0.85); wg = lerp(wg, 242, cov * 0.85); wb = lerp(wb, 240, cov * 0.85);
          }
          r = lerp(r, wr, wf); g = lerp(g, wg, wf); b = lerp(b, wb, wf);
        }
        // atmosphere: faint humidity haze
        const hz = 0.03 + 0.08 * clamp(L(O.haze, 0), 0, 1);
        r = lerp(r, 184, hz); g = lerp(g, 196, hz); b = lerp(b, 210, hz);
        // satellite true-colour grading: muted saturation, gentle S-curve
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        r = lum + (r - lum) * 0.84; g = lum + (g - lum) * 0.84; b = lum + (b - lum) * 0.84;
        const o = (py * outW + px) * 4;
        d[o] = curve(r); d[o + 1] = curve(g); d[o + 2] = curve(b); d[o + 3] = 255;
      }
    }
  }
  const CURVE = new Uint8ClampedArray(512);
  for (let i = 0; i < 512; i++) { const x = clamp(i / 255, 0, 1.6); const y = x < 1 ? x + 0.12 * x * (1 - x) * (x - 0.5) * 2 : 1; CURVE[i] = Math.round(clamp(y, 0, 1) * 255); }
  const curve = (v) => CURVE[clamp(v | 0, 0, 511)];
  function baseGrid() {
    return { w: GW, h: GH, dxm: W.gridMeta.dx_m, bx0: 0, by0: 0, bcs: 1, z_topo: W.z_topo, z_water: W.z_water, water_type: W.water_type, soil_comp: W.soil_comp, pft_cover: W.pft_cover, phenology_m: W.phenology_m, snow_swe_m: W.snow_swe_m, ice_cover_m: W.ice_cover_m, perm: W.perm,
      slope: W.slope, flow_acc: W.flow_acc, soil_moisture: W.soil_moisture, expo: W.coastal_feats.expo };
  }
  // sliced bake job: generator that fills a canvas a few rows per frame (keeps the UI responsive)
  function* bakeJob(F, outW, outH, m) {
    const O = cellOptics(F, m);
    yield;
    const cv = Lab.canvas(outW, outH), cx = cv.getContext('2d'), img = cx.createImageData(outW, outH);
    const step = Math.max(2, Math.floor(60000 / outW));
    for (let r = 0; r < outH; r += step) { composeRows(F, O, img, outW, outH, r, Math.min(outH, r + step)); yield; }
    cx.putImageData(img, 0, 0);
    return cv;
  }

  /* ---------------- bake management ---------------- */
  let aer = null;      // { cv, m } base aerial image
  let job = null;      // active generator for the base aerial bake
  let det = null;      // { D, cv, m, key } zoom detail
  let detJob = null, detTimer = 0;
  let ovCache = null;  // base-layer overlay
  let oldCache = null, oldHi = null;
  let riverChunks = null, basinCache = null;
  function dropBakes() { aer = null; job = null; ovCache = null; det = null; detJob = null; }
  function dropViewBakes() { oldCache = null; oldHi = null; }
  function prepDerived() {
    if (!TF) buildTiles();
    riverChunks = buildRiverChunks();
    notesIdx = null;
    for (const d of W.riverGraph.deltas) d._cv = null;
  }
  function startAerialBake(sync) {
    const kb = clamp(Math.round((rect.w * dpr) / GW), 2, 3);
    const g = bakeJob(baseGrid(), GW * kb, GH * kb, st.month);
    const m = st.month;
    if (sync) { let s; do s = g.next(); while (!s.done); aer = { cv: s.value, m }; job = null; return; }
    job = { g, m };
  }
  function rebakeAerialMonth() {
    if (!W) return;
    if (!aer) startAerialBake(true);
    else startAerialBake(false); // keep showing the previous month until the new one is ready
    if (det && det.D) { det.cv = null; startDetailBake(); }
  }
  function runJobs() {
    const t0 = performance.now();
    while (job && performance.now() - t0 < 12) {
      const s = job.g.next();
      if (s.done) { aer = { cv: s.value, m: job.m }; job = null; needDraw = true; }
    }
    while (detJob && performance.now() - t0 < 14) {
      const s = detJob.g.next();
      if (s.done) { const dj = detJob; detJob = null; dj.done(s.value); needDraw = true; }
    }
    updateBusyLine();
  }
  function updateBusyLine() { if (!ui.status) return; const v = job || detJob ? (detJob && detJob.label) || '描画中…' : ''; if (ui.status.dataset.busy !== v) ui.status.dataset.busy = v; }
  function showStyle() {
    if (!cv2) return;
    cv2.style.display = isHex() ? 'none' : 'block';
    glcv.style.display = isHex() ? 'block' : 'none';
    root.dataset.style = st.style;
    if (hud) hud.style.display = isHex() ? '' : 'none';
    ensureStyle();
    syncUI();
  }
  function ensureStyle() {
    if (!W) return;
    if (isAer() && !aer && !job) startAerialBake(true);
    if (isOld() && !oldCache) oldCache = bakeOld(null);
    if (isHex() && voxDirty) buildHex();
    if (isAer()) scheduleDetail();
    needDraw = true;
  }

  /* ---------------- zoom LOD: viewport-limited re-simulation (debounced, sliced) ---------------- */
  function cancelDetail() { clearTimeout(detTimer); detJob = null; det = null; }
  function visRegion() {
    const vwC = GW / view.z, vhC = GH / view.z;
    return { x: view.x * GW, y: view.y * GH, w: vwC, h: vhC };
  }
  function scheduleDetail() {
    clearTimeout(detTimer);
    if (!W || !isAer() || view.z < 2) { if (view.z < 2) det = null; return; }
    detTimer = setTimeout(startDetail, 320);
  }
  function startDetail() {
    if (!W || !isAer() || view.z < 2) return;
    const v = visRegion();
    if (det && det.D) { // still good: covers the view at a similar zoom
      const D = det.D;
      if (v.x >= D.rx0 && v.y >= D.ry0 && v.x + v.w <= D.rx0 + D.rw && v.y + v.h <= D.ry0 + D.rh && Math.abs(Math.log(det.z / view.z)) < 0.45) return;
    }
    const mx = v.w * 0.12, my = v.h * 0.12;
    const rx0 = clamp(v.x - mx, 0, GW - 1), ry0 = clamp(v.y - my, 0, GH - 1);
    const rw = Math.min(GW - rx0, v.w + 2 * mx), rh = Math.min(GH - ry0, v.h + 2 * my);
    const scrW = rw * pxPerCell(), scale = clamp(scrW / 1.7 / rw, 1, 24); // fine cells per base cell ≈ 1.7 CSS px per fine cell
    let fw = Math.round(rw * scale), fh = Math.round(rh * scale);
    const cap = Math.min(1, (mode === 'phone' ? 320 : 440) / fw, (mode === 'phone' ? 320 : 330) / fh);
    fw = Math.max(16, Math.round(fw * cap)); fh = Math.max(12, Math.round(fh * cap));
    const z = view.z, g = S.detailGen(W, rx0, ry0, rw, rh, fw, fh);
    detJob = { g, label: '細密化中…', done: (D) => { det = { D, cv: null, z, m: -1 }; startDetailBake(); } };
    updateBusyLine();
    wake();
  }
  function startDetailBake() {
    const D = det && det.D;
    if (!D) return;
    const F = Object.assign({}, D, { bx0: D.rx0, by0: D.ry0, bcs: D.cs, dxm: D.dxm });
    const outW = Math.round(clamp(D.rw * pxPerCell() * dpr, 64, 1400)), outH = Math.round((outW * D.h) / D.w);
    const m = st.month, mine = det;
    detJob = { g: bakeJob(F, outW, outH, m), label: '細密描画中…', done: (cv) => { if (det === mine) { det.cv = cv; det.m = m; } } };
    wake();
  }

  /* ---------------- rivers: true width W/(m/px). Thin (≤ 2.5 px) reaches are stroked; anything wider is a filled
     water polygon built from the two banks of a Catmull–Rom-densified centre-line (no round-capped fat strokes);
     mouths fade into the shallow sea along the polygon with a smooth gradient. ---------------- */
  function buildRiverChunks() {
    const out = [];
    const isLk = (x, y) => { const t = W.water_type[cellIdx(x, y)]; return t === WT.LAKE || t === WT.SALT; };
    for (const R of W.riverGraph.rivers) {
      let cur = null;
      for (let k = 0; k < R.n; k++) {
        const inLake = isLk(R.x[k], R.y[k]) && R.zw[k] > 0.5;
        if (inLake) { if (cur) { out.push(cur); cur = null; } continue; }
        const Wk = R.W[k], zw = R.zw[k];
        const blend = smooth(1.5, 0.05, zw);
        if (cur && (Math.abs(Math.log(Wk / cur.W)) > 0.18 || Math.abs(blend - cur.blend) > 0.2 || cur.pts.length > 80)) {
          cur.pts.push(R.x[k], R.y[k]); out.push(cur); cur = null;
        }
        if (!cur) { cur = { pts: [], W: Wk, blend, ord: R.ord[k], R, k0: k }; if (k > 0 && !isLk(R.x[k - 1], R.y[k - 1])) cur.pts.push(R.x[k - 1], R.y[k - 1]); }
        cur.pts.push(R.x[k], R.y[k]);
        cur.W = (cur.W + Wk) / 2; cur.ord = Math.max(cur.ord, R.ord[k]);
      }
      if (cur && cur.pts.length >= 4) out.push(cur);
    }
    for (const c of out) c.bb = bboxOf(c.pts);
    out.sort((a, b) => a.W - b.W);
    riverSecs = buildRiverSections();
    return out;
  }
  function bboxOf(p) { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); } return [x0, y0, x1, y1]; }
  // Catmull–Rom densification (≤ 0.35 base cells per step) of every river run outside lakes, with W and z_w per point
  let riverSecs = null;
  function buildRiverSections() {
    const secs = [];
    const isLk = (x, y) => { const t = W.water_type[cellIdx(x, y)]; return t === WT.LAKE || t === WT.SALT; };
    for (const R of W.riverGraph.rivers) {
      let a = 0;
      while (a < R.n) {
        while (a < R.n && isLk(R.x[a], R.y[a]) && R.zw[a] > 0.5) a++;
        let b = a;
        while (b < R.n && !(isLk(R.x[b], R.y[b]) && R.zw[b] > 0.5)) b++;
        const a0 = Math.max(0, a - 1), b0 = Math.min(R.n - 1, b);
        if (b0 - a0 >= 1) {
          const X = [], Y = [], Wd = [], Z = [];
          let wmax = 0;
          for (let k = a0; k < b0; k++) {
            const p0 = Math.max(a0, k - 1), p3 = Math.min(b0, k + 2), k1 = k + 1;
            const sl = Math.hypot(R.x[k1] - R.x[k], R.y[k1] - R.y[k]), sub = clamp(Math.ceil(sl / 0.35), 1, 8);
            for (let t = 0; t < sub; t++) {
              const u = t / sub, u2 = u * u, u3 = u2 * u;
              const c0 = -0.5 * u3 + u2 - 0.5 * u, c1 = 1.5 * u3 - 2.5 * u2 + 1, c2 = -1.5 * u3 + 2 * u2 + 0.5 * u, c3 = 0.5 * u3 - 0.5 * u2;
              X.push(c0 * R.x[p0] + c1 * R.x[k] + c2 * R.x[k1] + c3 * R.x[p3]);
              Y.push(c0 * R.y[p0] + c1 * R.y[k] + c2 * R.y[k1] + c3 * R.y[p3]);
              const wv = lerp(R.W[k], R.W[k1], u); Wd.push(wv); wmax = Math.max(wmax, wv);
              Z.push(lerp(R.zw[k], R.zw[k1], u));
            }
          }
          X.push(R.x[b0]); Y.push(R.y[b0]); Wd.push(R.W[b0]); Z.push(R.zw[b0]); wmax = Math.max(wmax, R.W[b0]);
          // small (uncarved, W ≤ 0.6 Δx) and island rivers end exactly on the continuous coastline: first crossing of
          // the bicubic z_topo(x, y) ≤ 0 along the line, refined by bisection; the last cell fades into the shallows
          if (R.mouth === 'sea' && b0 === R.n - 1 && wmax <= 0.6 * W.gridMeta.dx_m) {
            const zAt = (x, y) => S.cubic(W.z_topo, GW, GH, x, y);
            let cut = -1;
            for (let k = 1; k < X.length; k++) if (zAt(X[k], Y[k]) <= 0 && zAt(X[k - 1], Y[k - 1]) > 0) { cut = k; break; }
            if (cut > 0) {
              let lo = 0, hi = 1;
              for (let it = 0; it < 14; it++) { const mdl = (lo + hi) / 2; if (zAt(lerp(X[cut - 1], X[cut], mdl), lerp(Y[cut - 1], Y[cut], mdl)) > 0) lo = mdl; else hi = mdl; }
              X[cut] = lerp(X[cut - 1], X[cut], hi); Y[cut] = lerp(Y[cut - 1], Y[cut], hi); Wd[cut] = lerp(Wd[cut - 1], Wd[cut], hi);
              X.length = Y.length = Wd.length = Z.length = cut + 1;
            }
            // colour fade (Z → 0 drives the mouth gradient) over the last ≈ 1.2 cells
            let acc = 0;
            for (let k = X.length - 1; k > 0 && acc < 1.2; k--) { Z[k] = Math.min(Z[k], 1.5 * acc / 1.2); acc += Math.hypot(X[k] - X[k - 1], Y[k] - Y[k - 1]); }
          }
          const pts = []; for (let i = 0; i < X.length; i++) pts.push(X[i], Y[i]);
          secs.push({ X: Float32Array.from(X), Y: Float32Array.from(Y), Wd: Float32Array.from(Wd), Z: Float32Array.from(Z), wmax, bb: bboxOf(pts), sea: R.mouth === 'sea' && b0 === R.n - 1 });
        }
        a = b;
      }
    }
    return secs;
  }
  // filled ribbon between the two banks of a screen-space polyline (sx, sy) with half-widths hw; [i0, i1]
  function ribbonPath(c, sx, sy, hw, i0, i1) {
    const nP = i1 - i0 + 1, lx = new Float32Array(nP), ly = new Float32Array(nP), rx = new Float32Array(nP), ry = new Float32Array(nP);
    for (let j = 0; j < nP; j++) {
      const i = i0 + j, ia = Math.max(i0, i - 1), ib = Math.min(i1, i + 1);
      let tx = sx[ib] - sx[ia], ty = sy[ib] - sy[ia]; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
      lx[j] = sx[i] - ty * hw[i]; ly[j] = sy[i] + tx * hw[i]; rx[j] = sx[i] + ty * hw[i]; ry[j] = sy[i] - tx * hw[i];
    }
    c.moveTo(lx[0], ly[0]);
    for (let j = 1; j < nP; j++) c.lineTo(lx[j], ly[j]);
    for (let j = nP - 1; j >= 0; j--) c.lineTo(rx[j], ry[j]);
    c.closePath();
  }
  const RIV = [66, 94, 96], SHALLOW = [102, 168, 160];
  const POLY_PX = 2.5;
  // open polyline (base coords) with a constant true width (m): stroke if thin, polygon if wider than 2.5 px
  function drawBand(c, pts, Wm, fill, s, mpp) {
    const lw = (Wm / mpp) * s;
    if (lw <= POLY_PX) {
      c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = fill; c.lineWidth = Math.max(lw, 0.6);
      c.beginPath(); for (let i = 0; i < pts.length; i += 2) { const [x, y] = toScr(pts[i], pts[i + 1]); i ? c.lineTo(x * s, y * s) : c.moveTo(x * s, y * s); } c.stroke();
      return;
    }
    const m = pts.length >> 1, sx = new Float32Array(m), sy = new Float32Array(m), hw = new Float32Array(m).fill(lw / 2);
    for (let i = 0; i < m; i++) { const [x, y] = toScr(pts[2 * i], pts[2 * i + 1]); sx[i] = x * s; sy[i] = y * s; }
    c.fillStyle = fill; c.beginPath(); ribbonPath(c, sx, sy, hw, 0, m - 1); c.fill();
  }
  function drawRivers(c, hydroEmph) {
    const s = dpr, mpp = mPerPx(), v = visRegion(), pad = 2;
    const inV = (bb) => bb[2] > v.x - pad && bb[3] > v.y - pad && bb[0] < v.x + v.w + pad && bb[1] < v.y + v.h + pad;
    // oxbow lakes (always outside the main channel, see Layer 3)
    for (const o of W.riverGraph.oxbows) {
      const lw = (o.W / mpp) * s;
      if (lw < 0.15) continue;
      drawBand(c, o.pts, o.W, `rgba(48,90,94,${clamp(lw / 0.6, 0.15, 0.95)})`, s, mpp);
    }
    // thin reaches: strokes (≤ 2.5 px)
    for (const ch of riverChunks) {
      if (!inV(ch.bb)) continue;
      const lw = (ch.W / mpp) * s; // device px, no cap
      if (lw < 0.06 && !hydroEmph) continue;
      if (lw > POLY_PX) continue;
      const a = clamp(lw / 0.7, 0.08, 0.96);
      const col = [lerp(RIV[0], SHALLOW[0], ch.blend), lerp(RIV[1], SHALLOW[1], ch.blend), lerp(RIV[2], SHALLOW[2], ch.blend)];
      c.lineCap = 'round'; c.lineJoin = 'round';
      c.strokeStyle = css(col, a * (1 - 0.55 * ch.blend));
      c.lineWidth = Math.max(lw, 0.7);
      c.beginPath();
      for (let i = 0; i < ch.pts.length; i += 2) { const [x, y] = toScr(ch.pts[i], ch.pts[i + 1]); i ? c.lineTo(x * s, y * s) : c.moveTo(x * s, y * s); }
      c.stroke();
    }
    // wide reaches: water polygons from both banks
    const thr = (2.0 / s) * mpp; // metres at which a reach reaches 2 device px
    for (const S_ of riverSecs) {
      if (S_.wmax < thr || !inV(S_.bb)) continue;
      const m = S_.X.length, sx = new Float32Array(m), sy = new Float32Array(m), hw = new Float32Array(m);
      for (let i = 0; i < m; i++) { const [x, y] = toScr(S_.X[i], S_.Y[i]); sx[i] = x * s; sy[i] = y * s; hw[i] = ((S_.Wd[i] / mpp) * s) / 2; }
      let i = 0;
      while (i < m) {
        while (i < m && hw[i] * 2 < 2.0) i++;
        if (i >= m) break;
        let j = i;
        while (j < m - 1 && hw[j + 1] * 2 >= 2.0) j++;
        const i0 = Math.max(0, i - 1), i1 = Math.min(m - 1, j + 1);
        if (i1 > i0) {
          c.fillStyle = css(RIV, 1); c.beginPath(); ribbonPath(c, sx, sy, hw, i0, i1); c.fill();
          // estuary / mouth: a smooth gradient along the polygon into the shallow-sea colour
          let k0 = -1;
          for (let k = i0; k <= i1; k++) if (S_.Z[k] < 1.5) { k0 = k; break; }
          if (k0 >= 0 && i1 - k0 >= 1) {
            const g = c.createLinearGradient(sx[k0], sy[k0], sx[i1], sy[i1]);
            g.addColorStop(0, css(RIV, 0)); g.addColorStop(0.35, css([lerp(RIV[0], SHALLOW[0], 0.5), lerp(RIV[1], SHALLOW[1], 0.5), lerp(RIV[2], SHALLOW[2], 0.5)], 0.9)); g.addColorStop(1, css(SHALLOW, 1));
            c.fillStyle = g; c.beginPath(); ribbonPath(c, sx, sy, hw, k0, i1); c.fill();
          }
        }
        i = j + 1;
      }
    }
    // braided reaches (Murray–Paola strips): gravel-bar polygon + channel threads once they are resolvable
    for (const B of W.riverGraph.braids) {
      const R = W.riverGraph.rivers[B.river]; if (!R) continue;
      const nR = B.v1 - B.v0 + 1, k0 = B.v0;
      const hwPx = (B.hw * R.W[k0 + (nR >> 1)]) / mpp;
      if (hwPx < 3) continue;
      if (!inV([R.x[k0] - 3, R.y[k0] - 3, R.x[B.v1] + 3, R.y[B.v1] + 3]) && !inV([R.x[B.v1] - 3, R.y[B.v1] - 3, R.x[k0] + 3, R.y[k0] + 3])) continue;
      const off = (k, f) => {
        const ka = Math.max(0, k - 1), kb = Math.min(R.n - 1, k + 1), tx = R.x[kb] - R.x[ka], ty = R.y[kb] - R.y[ka], tl = Math.hypot(tx, ty) || 1;
        const d = (f * B.hw * R.W[k]) / W.gridMeta.dx_m;
        return toScr(R.x[k] - (ty / tl) * d, R.y[k] + (tx / tl) * d);
      };
      {
        const sx = new Float32Array(nR), sy = new Float32Array(nR), hw = new Float32Array(nR);
        for (let r = 0; r < nR; r++) { const [x, y] = toScr(R.x[k0 + r], R.y[k0 + r]); sx[r] = x * s; sy[r] = y * s; hw[r] = ((B.hw * R.W[k0 + r]) / mpp) * s; }
        c.fillStyle = 'rgba(176,166,138,0.85)'; c.beginPath(); ribbonPath(c, sx, sy, hw, 0, nR - 1); c.fill();
      }
      let fm = 0; for (const f of B.flux) fm = Math.max(fm, f);
      const thW = Math.max(0.8, ((2 * hwPx) / B.nC) * 0.9) * s;
      for (let col = 0; col < B.nC; col++) {
        const f = ((col + 0.5) / B.nC) * 2 - 1;
        let run = [];
        const flush = () => {
          if (run.length >= 4) {
            if (thW <= POLY_PX) { c.lineCap = 'butt'; c.strokeStyle = css(RIV, 0.95); c.lineWidth = thW; c.beginPath(); for (let q = 0; q < run.length; q += 2) q ? c.lineTo(run[q], run[q + 1]) : c.moveTo(run[q], run[q + 1]); c.stroke(); }
            else { const m = run.length >> 1, sx = new Float32Array(m), sy = new Float32Array(m), hw = new Float32Array(m).fill(thW / 2); for (let q = 0; q < m; q++) { sx[q] = run[2 * q]; sy[q] = run[2 * q + 1]; } c.fillStyle = css(RIV, 0.95); c.beginPath(); ribbonPath(c, sx, sy, hw, 0, m - 1); c.fill(); }
          }
          run = [];
        };
        for (let r = 0; r < nR; r++) {
          if (B.flux[r * B.nC + col] > fm * 0.06) { const [x, y] = off(k0 + r, f); run.push(x * s, y * s); } else flush();
        }
        flush();
      }
    }
    // DeltaRCM distributary networks
    for (const D of W.riverGraph.deltas) {
      const [ax, ay] = toScr(D.x0 - 0.5, D.y0 - 0.5), wpx = D.w * D.cs * pxPerCell();
      if (wpx < 24) continue;
      if (!D._cv) {
        const cv = Lab.canvas(D.w, D.h), cx = cv.getContext('2d'), im = cx.createImageData(D.w, D.h);
        for (let i = 0; i < D.w * D.h; i++) if (D.chan[i]) { im.data[i * 4] = RIV[0]; im.data[i * 4 + 1] = RIV[1]; im.data[i * 4 + 2] = RIV[2]; im.data[i * 4 + 3] = 235; }
        cx.putImageData(im, 0, 0); D._cv = cv;
      }
      c.imageSmoothingEnabled = true;
      c.drawImage(D._cv, ax * s, ay * s, wpx * s, D.h * D.cs * pxPerCell() * s);
    }
    // detail tributaries (zoom LOD) — same true-width rule
    if (det && det.D && det.cv) {
      for (const R of det.D.tribs) {
        let lwS = 0; for (let k = 0; k < R.n; k++) lwS += R.W[k];
        const pts = []; for (let k = 0; k < R.n; k++) pts.push(R.x[k], R.y[k]);
        const Wm = lwS / R.n, lw = (Wm / mpp) * s;
        drawBand(c, pts, Wm, css(RIV, clamp(lw / 0.7, 0.1, 0.9)), s, mpp);
      }
    }
  }

  /* ======================= A. base-surface layers (exclusive) ======================= */
  const ramp = (stops, v) => {
    if (v <= stops[0][0]) return stops[0][1];
    for (let i = 1; i < stops.length; i++) if (v <= stops[i][0]) { const [a, ca] = stops[i - 1], [b, cb] = stops[i], t = (v - a) / (b - a); return [lerp(ca[0], cb[0], t), lerp(ca[1], cb[1], t), lerp(ca[2], cb[2], t)]; }
    return stops[stops.length - 1][1];
  };
  const R_ELEV_L = [[0, [52, 110, 62]], [200, [120, 160, 84]], [600, [196, 190, 120]], [1500, [176, 128, 82]], [3000, [140, 110, 100]], [4500, [220, 214, 210]], [7200, [255, 255, 255]]];
  const R_ELEV_S = [[-7000, [8, 18, 52]], [-4000, [18, 46, 110]], [-1500, [36, 92, 160]], [-200, [80, 150, 200]], [0, [170, 220, 236]]];
  const R_LAKE = [[0, [150, 228, 214]], [30, [60, 176, 170]], [150, [16, 100, 112]], [600, [6, 52, 70]]];
  const R_TEMP = [[-30, [70, 40, 140]], [-15, [60, 90, 210]], [0, [150, 210, 245]], [10, [130, 210, 120]], [20, [245, 220, 90]], [30, [235, 110, 40]], [40, [150, 20, 30]]];
  const R_PREC_M = [[0, [250, 240, 214]], [20, [214, 226, 150]], [60, [120, 200, 150]], [150, [50, 150, 200]], [300, [40, 70, 180]], [600, [80, 30, 140]]];
  const R_STRESS = [[-1, [40, 90, 220]], [-0.3, [130, 180, 240]], [0, [236, 236, 236]], [0.3, [245, 170, 110]], [1, [200, 40, 30]]];
  const R_SST = [[-5, [30, 70, 200]], [-1.5, [120, 170, 240]], [0, [236, 236, 236]], [1.5, [245, 160, 120]], [5, [200, 30, 40]]];
  function layerColor(id, i, m, shade) {
    const t = W.water_type[i], z = W.z_topo[i];
    if (id === 'elev') {
      let c;
      if (t === WT.LAKE || t === WT.SALT || (t === WT.LAGOON)) c = ramp(R_LAKE, Math.max(0, W.z_water[i] - z));
      else if (t === WT.SEA) c = ramp(R_ELEV_S, z);
      else c = ramp(R_ELEV_L, Math.max(0, t === WT.RIVER ? W.z_water[i] : z));
      const k = t === WT.SEA ? 0.85 + 0.15 * shade : 0.55 + 0.5 * shade;
      return [c[0] * k, c[1] * k, c[2] * k, 255];
    }
    if (id === 'tect') { const c = ramp(R_STRESS, clamp(W.stress[i], -1, 1)), u = 0.75 + 0.25 * clamp(W.uplift_U[i] * 0.5, -1, 1); return [c[0] * u, c[1] * u, c[2] * u, 255]; }
    if (id === 'soil') {
      if (t !== WT.LAND) return null;
      const a = W.soil_comp, f = a[i], g = a[N + i], r = a[2 * N + i], v = a[3 * N + i], fe = 0.6 + 0.4 * clamp(W.soil_fert[i], 0, 1);
      return [(f * 60 + g * 236 + r * 160 + v * 210) * fe, (f * 170 + g * 200 + r * 150 + v * 70) * fe, (f * 70 + g * 120 + r * 160 + v * 190) * fe, 255];
    }
    if (id === 'temp') { const c = ramp(R_TEMP, S.tempAt(W, i, m)); return [c[0], c[1], c[2], 255]; }
    if (id === 'prec') { const p = S.precAt(W, i, m); const c = ramp(R_PREC_M, m >= 12 ? p / 12 : p); return [c[0], c[1], c[2], 255]; }
    if (id === 'sst') {
      if (t !== WT.SEA && t !== WT.LAGOON) return null;
      const x = i % GW, y = (i / GW) | 0, mm = m >= 12 ? -1 : m;
      let dT = 0;
      if (mm < 0) { for (let k = 0; k < 12; k++) dT += sampC(W.sst_anom_m, k * NC, x, y); dT /= 12; } else dT = sampC(W.sst_anom_m, mm * NC, x, y);
      const c = ramp(R_SST, dT);
      return [c[0], c[1], c[2], 255];
    }
    if (id === 'biome') { const b = BIOME[W.biome_id[i]]; return b ? [b.col[0], b.col[1], b.col[2], 255] : null; }
    return null;
  }
  function buildLayer() {
    const id = st.base, m = st.month;
    if (ovCache && ovCache.id === id && ovCache.m === m && ovCache.W === W) return ovCache;
    const cv = Lab.canvas(GW, GH), cx = cv.getContext('2d'), img = cx.createImageData(GW, GH);
    if (!W._shade) W._shade = hornShade(W.z_topo, GW, GH, W.gridMeta.dx_m, (j) => (W.water_type[j] === WT.SEA ? W.z_topo[j] * 0.15 : Math.max(0, isLakeT(W.water_type[j]) ? W.z_water[j] : W.z_topo[j])));
    for (let i = 0; i < N; i++) {
      const c = layerColor(id, i, m, W._shade[i]);
      if (!c) continue;
      img.data[i * 4] = c[0]; img.data[i * 4 + 1] = c[1]; img.data[i * 4 + 2] = c[2]; img.data[i * 4 + 3] = c[3];
    }
    cx.putImageData(img, 0, 0);
    const lines = [];
    if (id === 'temp') { const f = new Float32Array(N); for (let i = 0; i < N; i++) f[i] = S.tempAt(W, i, m); lines.push({ pl: Lab.contours(f, GW, GH, 0), col: 'rgba(255,255,255,0.95)', w: 1.6, dash: null }); }
    if (id === 'prec') { // rain shadow: P < 60 % of the 40 km mean, land only
      const f = new Float32Array(N); for (let i = 0; i < N; i++) f[i] = S.precAt(W, i, m);
      const r = Math.max(1, Math.round(20 / kmPerCell())), mean = S.blur(f, GW, GH, Math.min(r, 40), 2), q = new Float32Array(N);
      for (let i = 0; i < N; i++) q[i] = W.water_type[i] === WT.LAND ? f[i] / Math.max(1e-3, mean[i]) : 1;
      lines.push({ pl: Lab.contours(S.blur(q, GW, GH, 1, 1), GW, GH, 0.6), col: 'rgba(40,20,10,0.85)', w: 1.3, dash: [5, 4] });
    }
    let hatch = null;
    if (id === 'sst') {
      hatch = [];
      const mm = m >= 12 ? 6 : m;
      for (let y = 0; y < Hc; y++) for (let x = 0; x < Wc; x++) { const c = y * Wc + x; if (W.upwelling_m[mm * NC + c] > 2e-6 && W.water_type[cellIdx(x * CF + 1, y * CF + 1)] === WT.SEA) hatch.push(x * CF + 1, y * CF + 1); }
    }
    ovCache = { id, m, W, cv, lines, hatch };
    return ovCache;
  }
  const LEGENDS = {
    elev: () => ({ t: '標高・水深（m）', g: [...R_ELEV_S, ...R_ELEV_L.slice(1)].map(([v, c]) => [(v + 7000) / 14200, c]), ticks: [[-7000, '−7000'], [-200, ''], [0, '0'], [1500, '1500'], [4500, '4500'], [7200, '+7200']].map(([v, s]) => [(v + 7000) / 14200, s]), extra: '<span class="sw" style="background:linear-gradient(90deg,#96e4d6,#063446)"></span>湖（水深）' }),
    tect: () => ({ t: '地殻応力 σ', g: R_STRESS.map(([v, c]) => [(v + 1) / 2, c]), ticks: [[0, '引張'], [0.5, '0'], [1, '圧縮']] }),
    soil: () => ({ t: '土壌組成', sw: [['肥沃土', [60, 170, 70]], ['砂礫', [236, 200, 120]], ['裸岩', [160, 150, 160]], ['火山性', [210, 70, 190]]] }),
    temp: () => ({ t: `気温（°C・${monthLabel(st.month)}）`, g: R_TEMP.map(([v, c]) => [(v + 30) / 70, c]), ticks: [[0, '−30'], [30 / 70, '0'], [50 / 70, '20'], [1, '40']], extra: '<span class="ln"></span>0 °C 凍結線' }),
    prec: () => ({ t: `降水量（mm/月・${monthLabel(st.month)}）`, g: R_PREC_M.map(([v, c]) => [v / 600, c]), ticks: [[0, '0'], [60 / 600, '60'], [150 / 600, '150'], [300 / 600, '300'], [1, '600+']], extra: '<span class="ln dash"></span>雨陰域' }),
    sst: () => ({ t: '海面水温偏差 ΔT（°C）', g: R_SST.map(([v, c]) => [(v + 5) / 10, c]), ticks: [[0, '−5 寒流'], [0.5, '0'], [1, '+5 暖流']], extra: '<span class="sw hatch"></span>沿岸湧昇域' }),
    biome: () => {
      const cnt = new Map(); for (let i = 0; i < N; i += 3) cnt.set(W.biome_id[i], (cnt.get(W.biome_id[i]) || 0) + 1);
      return { t: 'バイオーム（要約）', sw: [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([b]) => [BIOME[b].name, BIOME[b].col]) };
    },
  };
  function updateLegend() {
    const L = ui.legend;
    if (!L) return;
    const f = isAer() && W && LEGENDS[st.base];
    L.style.display = f ? '' : 'none';
    if (!f) return;
    const d = f();
    let h = `<div class="lt">${d.t}</div>`;
    if (d.g) {
      h += `<div class="lg" style="background:linear-gradient(90deg,${d.g.map(([p, c]) => `rgb(${c.map(Math.round).join(',')}) ${(p * 100).toFixed(1)}%`).join(',')})"></div><div class="lk">`;
      for (const [p, s] of d.ticks) if (s) h += `<span style="left:${(p * 100).toFixed(1)}%">${s}</span>`;
      h += '</div>';
    }
    if (d.sw) h += '<div class="ls">' + d.sw.map(([n, c]) => `<span><em style="background:rgb(${c.join(',')})"></em>${n}</span>`).join('') + '</div>';
    if (d.extra) h += `<div class="lx">${d.extra}</div>`;
    L.innerHTML = h;
  }

  /* ======================= B. vector overlays (any combination) ======================= */
  function strokePolys(c, pls, col, w, dash) {
    const s = dpr;
    c.strokeStyle = col; c.lineWidth = w * s; c.setLineDash(dash ? dash.map((d) => d * s) : []);
    c.beginPath();
    for (const pl of pls) for (let i = 0; i < pl.length; i += 2) { const [x, y] = toScr(pl[i], pl[i + 1]); i ? c.lineTo(x * s, y * s) : c.moveTo(x * s, y * s); }
    c.stroke(); c.setLineDash([]);
  }
  let contourSet = null;
  function contours() {
    if (contourSet && contourSet.W === W) return contourSet;
    const sea = new Float32Array(N), z = new Float32Array(N);
    for (let i = 0; i < N; i++) { const t = W.water_type[i]; sea[i] = t === WT.SEA || t === WT.LAGOON ? -1 : 1; z[i] = t === WT.SEA ? W.z_topo[i] : Math.max(1, isLakeT(t) ? W.z_water[i] : W.z_topo[i]); }
    let zmax = 0; for (let i = 0; i < N; i++) zmax = Math.max(zmax, z[i]);
    const step = zmax > 3000 ? 500 : zmax > 1200 ? 200 : 100;
    const main = [];
    for (let lv = step; lv < zmax; lv += step) main.push({ lv, pl: Lab.contours(z, GW, GH, lv), bold: lv % (step * 5) === 0 });
    contourSet = { W, coast: Lab.contours(S.blur(sea, GW, GH, 1, 1), GW, GH, 0), shelf: Lab.contours(z, GW, GH, -200), main, step };
    return contourSet;
  }
  function drawContours(c) {
    const C = contours();
    strokePolys(c, C.shelf, 'rgba(160,220,255,0.65)', 0.9, [4, 3]);
    for (const L of C.main) strokePolys(c, L.pl, L.bold ? 'rgba(80,46,20,0.75)' : 'rgba(90,56,26,0.45)', L.bold ? 1.0 : 0.6, null);
    strokePolys(c, C.coast, 'rgba(255,250,235,0.95)', 1.3, null);
  }
  function drawCrust(c) {
    const s = dpr;
    for (const L of W.faultLines) {
      const col = L.type === 1 || L.type === 4 ? 'rgba(255,120,80,0.95)' : L.type === 2 ? 'rgba(110,200,255,0.95)' : L.type === 3 ? 'rgba(250,220,100,0.95)' : 'rgba(255,255,255,0.8)';
      const fault = !(L.type >= 1 && L.type <= 4);
      strokePolys(c, [L.pts], col, fault ? 1.1 : 1.6, fault ? [5, 4] : null);
      if (fault) continue;
      // boundary symbols along the line: convergent ▲ (teeth), divergent | (ticks), transform ⇀ (half arrows)
      let acc = 0;
      for (let i = 2; i < L.pts.length; i += 2) {
        const [ax, ay] = toScr(L.pts[i - 2], L.pts[i - 1]), [bx, by] = toScr(L.pts[i], L.pts[i + 1]);
        const dl = Math.hypot(bx - ax, by - ay); acc += dl;
        if (acc < 26) continue;
        acc = 0;
        const ux = (bx - ax) / (dl || 1), uy = (by - ay) / (dl || 1), nx = -uy, ny = ux;
        c.fillStyle = col; c.strokeStyle = col; c.lineWidth = 1.4 * s;
        c.beginPath();
        if (L.type === 1 || L.type === 4) { c.moveTo((bx - ux * 4) * s, (by - uy * 4) * s); c.lineTo((bx + ux * 4) * s, (by + uy * 4) * s); c.lineTo((bx + nx * 6) * s, (by + ny * 6) * s); c.closePath(); c.fill(); }
        else if (L.type === 2) { c.moveTo((bx - nx * 5) * s, (by - ny * 5) * s); c.lineTo((bx + nx * 5) * s, (by + ny * 5) * s); c.stroke(); }
        else { c.moveTo((bx - ux * 6 + nx * 3) * s, (by - uy * 6 + ny * 3) * s); c.lineTo((bx + ux * 6 + nx * 3) * s, (by + uy * 6 + ny * 3) * s); c.lineTo((bx + ux * 2 + nx * 6) * s, (by + uy * 2 + ny * 6) * s); c.stroke(); }
      }
    }
    for (const v of W.volcanoes) {
      const [x, y] = toScr(v.x, v.y), r = 5.5 * s;
      c.fillStyle = v.act > 0.45 ? 'rgba(255,80,40,0.95)' : 'rgba(200,120,90,0.9)';
      c.strokeStyle = 'rgba(20,10,8,0.9)'; c.lineWidth = 1 * s;
      c.beginPath(); c.moveTo(x * s, y * s - r); c.lineTo(x * s + r, y * s + r * 0.7); c.lineTo(x * s - r, y * s + r * 0.7); c.closePath(); c.fill(); c.stroke();
      if (v.type === 'caldera') { c.beginPath(); c.arc(x * s, y * s, r * 1.5, 0, 6.283); c.stroke(); }
    }
  }
  // flow-direction basins (D∞ angle → steepest neighbour) for the main divides
  function basins() {
    if (basinCache && basinCache.W === W) return basinCache;
    const nxt = new Int32Array(N).fill(-1), lab = new Int32Array(N).fill(-1);
    for (let i = 0; i < N; i++) {
      if (W.water_type[i] !== WT.LAND && W.water_type[i] !== WT.RIVER) continue;
      const th = W.flow_dir[i], dx = Math.round(Math.cos(th)), dy = Math.round(-Math.sin(th));
      const x = (i % GW) + dx, y = ((i / GW) | 0) + dy;
      if ((dx || dy) && x >= 0 && y >= 0 && x < GW && y < GH) nxt[i] = y * GW + x;
    }
    const stack = [];
    for (let i = 0; i < N; i++) {
      if (lab[i] >= 0 || (W.water_type[i] !== WT.LAND && W.water_type[i] !== WT.RIVER)) continue;
      let j = i, guard = 0; stack.length = 0;
      while (j >= 0 && lab[j] < 0 && guard++ < 4000 && (W.water_type[j] === WT.LAND || W.water_type[j] === WT.RIVER)) { stack.push(j); lab[j] = -2; j = nxt[j]; }
      const L = j >= 0 && lab[j] >= 0 ? lab[j] : stack[stack.length - 1];
      for (const k of stack) lab[k] = L;
    }
    const area = new Map(); for (let i = 0; i < N; i++) if (lab[i] >= 0) area.set(lab[i], (area.get(lab[i]) || 0) + 1);
    const top = new Set([...area.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((e) => e[0]));
    const segs = [];
    for (let y = 0; y < GH - 1; y++) for (let x = 0; x < GW - 1; x++) {
      const i = y * GW + x, a = lab[i];
      if (a < 0) continue;
      const r = lab[i + 1], d = lab[i + GW];
      if (r >= 0 && r !== a && (top.has(a) || top.has(r))) segs.push([x + 0.5, y - 0.5, x + 0.5, y + 0.5]);
      if (d >= 0 && d !== a && (top.has(a) || top.has(d))) segs.push([x - 0.5, y + 0.5, x + 0.5, y + 0.5]);
    }
    basinCache = { W, segs };
    return basinCache;
  }
  function drawHydro(c) {
    const s = dpr, B = basins();
    c.strokeStyle = 'rgba(255,214,120,0.8)'; c.lineWidth = 1.1 * s; c.setLineDash([3 * s, 3 * s]);
    c.beginPath();
    for (const [x0, y0, x1, y1] of B.segs) { const [a, b] = toScr(x0, y0), [e, f] = toScr(x1, y1); c.moveTo(a * s, b * s); c.lineTo(e * s, f * s); }
    c.stroke(); c.setLineDash([]);
    const OC = ['#7dd3fc', '#38bdf8', '#22d3ee', '#06b6d4', '#0ea5e9', '#2563eb', '#1d4ed8', '#1e40af'];
    c.lineCap = 'round';
    for (const ch of riverChunks) {
      if (ch.ord < 2 && view.z < 3) continue;
      c.strokeStyle = OC[clamp(ch.ord - 1, 0, 7)]; c.lineWidth = (0.6 + 0.45 * ch.ord) * s;
      c.beginPath();
      for (let i = 0; i < ch.pts.length; i += 2) { const [x, y] = toScr(ch.pts[i], ch.pts[i + 1]); i ? c.lineTo(x * s, y * s) : c.moveTo(x * s, y * s); }
      c.stroke();
    }
  }

  /* ---- animated particles: wind (white) / currents (warm red · cold blue), on the selected month ---- */
  let particles = null, trails = null, vcv = null;
  // display speed of current particles: the map's 90th-percentile surface current moves ≈ 60 px/s
  let curScale = null;
  function curPxs() {
    if (curScale && curScale.W === W) return curScale.v;
    const a = [];
    for (let i = 0; i < NC; i += 3) { const s_ = Math.hypot(W.curr_m[6 * 2 * NC + i], W.curr_m[(6 * 2 + 1) * NC + i]); if (s_ > 1e-4) a.push(s_); }
    a.sort((p, q) => p - q);
    const p90 = a.length ? a[(a.length * 0.9) | 0] : 0.1;
    curScale = { W, v: clamp(60 / Math.max(p90, 0.01), 90, 2400) };
    return curScale.v;
  }
  function drawAnim(dt) {
    if (!vcv || vcv.width !== cv2.width || vcv.height !== cv2.height) { vcv = Lab.canvas(cv2.width, cv2.height); needDraw = true; }
    if (needDraw) { draw2D(vcv.getContext('2d')); trails = null; }
    if (!trails || trails.width !== cv2.width) trails = Lab.canvas(cv2.width, cv2.height);
    const tc = trails.getContext('2d'), s = dpr, v = visRegion();
    const m = st.month >= 12 ? 6 : st.month, kf = mode === 'phone' ? 0.6 : 1;
    const kinds = [];
    if (st.vec.wind) kinds.push('wind');
    if (st.vec.curr) kinds.push('curr');
    const isSea = (x, y) => W.water_type[cellIdx(x, y)] === WT.SEA;
    const spawn = (p) => {
      for (let t = 0; t < 16; t++) {
        p.x = v.x + Math.random() * v.w; p.y = v.y + Math.random() * v.h;
        if (p.k !== 'curr' || isSea(p.x, p.y)) break;
      }
      p.age = 0; p.life = 1.5 + Math.random() * 3; p.dead = p.k === 'curr' && !isSea(p.x, p.y);
    };
    // particle budget: currents 1 400, winds 1 200 (phone × 0.6)
    const key = kinds.join() + kf;
    if (!particles || particles.kinds !== key) {
      particles = []; particles.kinds = key;
      for (const k of kinds) { const nK = Math.round((k === 'curr' ? 1400 : 1200) * kf); for (let i = 0; i < nK; i++) { const p = { k }; spawn(p); p.age = Math.random() * p.life; particles.push(p); } }
    }
    // trails on an off-screen canvas: residual decay 0.93 per 60 Hz frame (frame-rate independent)
    tc.globalCompositeOperation = 'destination-out';
    tc.fillStyle = `rgba(0,0,0,${clamp(1 - Math.pow(0.93, dt * 60), 0.03, 0.5)})`;
    tc.fillRect(0, 0, trails.width, trails.height);
    tc.globalCompositeOperation = 'source-over';
    tc.lineCap = 'round'; tc.lineJoin = 'round';
    const ppc = pxPerCell();
    // buckets: wind by speed (alpha / width), currents by SST anomaly (warm red→orange, cold cyan→blue, neutral) × speed
    const WB = 4, CB = 7, wP = [], cP = [];
    for (let b = 0; b < WB; b++) wP.push(new Path2D());
    for (let b = 0; b < CB * 2; b++) cP.push(new Path2D());
    for (const p of particles) {
      const off = m * 2 * NC;
      const A = p.k === 'wind' ? W.wind_m : W.curr_m;
      const pxs = p.k === 'wind' ? 7 : curPxs(), kk = (pxs * dt) / ppc; // screen px per second per (m/s)
      const ox = p.x, oy = p.y;
      // RK2 (midpoint) streamline advection on the non-divergent field: particles follow curved gyres without drifting outward
      const u1 = sampC(A, off, ox, oy), v1 = sampC(A, off + NC, ox, oy);
      const mx = ox + 0.5 * u1 * kk, my = oy - 0.5 * v1 * kk;
      const u = sampC(A, off, mx, my), vv = sampC(A, off + NC, mx, my);
      p.x = ox + u * kk; p.y = oy - vv * kk;
      p.age += dt;
      // a current particle that touches land dies at once and respawns at sea (no visible landfall)
      const bad = p.k === 'curr' && (p.dead || !isSea(p.x, p.y) || !isSea(mx, my));
      if (p.age > p.life || bad || p.x < v.x || p.y < v.y || p.x > v.x + v.w || p.y > v.y + v.h) { spawn(p); continue; }
      const [ax, ay] = toScr(ox, oy), [bx, by] = toScr(p.x, p.y);
      const sp = Math.hypot(u, vv);
      let P2;
      if (p.k === 'wind') P2 = wP[clamp(Math.floor(sp / 4), 0, WB - 1)];
      else {
        const dT = sampC(W.sst_anom_m, m * NC, p.x, p.y);
        const cls = dT > 0.5 ? 1 + clamp(Math.floor((dT - 0.5) / 1.2), 0, 2) : dT < -0.5 ? 4 + clamp(Math.floor((-dT - 0.5) / 1.2), 0, 2) : 0;
        P2 = cP[cls * 2 + (sp > 0.25 ? 1 : 0)];
      }
      P2.moveTo(ax * s, ay * s); P2.lineTo(bx * s, by * s);
    }
    // winds: white streamlines, opacity and width with speed, a very thin dark rim (visible on snow and desert)
    for (let b = 0; b < WB; b++) {
      const lw = (1.2 + 0.2 * b) * s, al = 0.45 + 0.17 * b;
      tc.lineWidth = lw + 1.1 * s; tc.strokeStyle = `rgba(10,16,22,${(al * 0.35).toFixed(3)})`; tc.stroke(wP[b]);
      tc.lineWidth = lw; tc.strokeStyle = `rgba(255,255,255,${al.toFixed(3)})`; tc.stroke(wP[b]);
    }
    // currents: warm #ff5e3a…#ff9f43, cold #00d2ff…#2e86de, neutral pale white; width 1.6–2.4 px with speed
    const CC = [[232, 240, 246], [255, 159, 67], [255, 126, 61], [255, 94, 58], [0, 210, 255], [23, 172, 239], [46, 134, 222]];
    for (let cls = 0; cls < CB; cls++) for (let f = 0; f < 2; f++) {
      const c = CC[cls], lw = (f ? 2.4 : 1.6) * s;
      tc.lineWidth = lw + 1 * s; tc.strokeStyle = 'rgba(6,14,24,0.28)'; tc.stroke(cP[cls * 2 + f]);
      tc.lineWidth = lw; tc.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},${cls ? 0.95 : 0.75})`; tc.stroke(cP[cls * 2 + f]);
    }
    c2.setTransform(1, 0, 0, 1, 0, 0);
    c2.drawImage(vcv, 0, 0);
    c2.save(); c2.beginPath(); c2.rect(rect.x * s, rect.y * s, rect.w * s, rect.h * s); c2.clip();
    c2.drawImage(trails, 0, 0);
    c2.restore();
  }

  /* ======================= composition ======================= */
  function drawMapImage(c, img, x0, y0, w, h) { // img covers base cells [x0, x0+w) × [y0, y0+h)
    const s = dpr, [ax, ay] = toScr(x0 - 0.5, y0 - 0.5), sc = pxPerCell();
    c.drawImage(img, ax * s, ay * s, w * sc * s, h * sc * s);
  }
  function draw2D(target) {
    const c = target || c2, s = dpr;
    needDraw = false;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#0b1117';
    c.fillRect(0, 0, cv2.width, cv2.height);
    if (!W) return;
    c.save();
    c.beginPath(); c.rect(rect.x * s, rect.y * s, rect.w * s, rect.h * s); c.clip();
    c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
    if (isAer()) {
      if (aer) drawMapImage(c, aer.cv, 0, 0, GW, GH);
      if (det && det.D && det.cv && view.z >= 1.5) drawMapImage(c, det.cv, det.D.rx0, det.D.ry0, det.D.rw, det.D.rh);
      drawRivers(c, st.vec.hydro);
      if (st.base !== 'none') {
        const L = buildLayer();
        c.globalAlpha = st.baseAlpha;
        drawMapImage(c, L.cv, 0, 0, GW, GH);
        c.globalAlpha = 1;
        for (const ln of L.lines) strokePolys(c, ln.pl, ln.col, ln.w, ln.dash);
        if (L.hatch) {
          c.strokeStyle = 'rgba(34,211,238,0.9)'; c.lineWidth = 1 * s;
          c.beginPath();
          const r = (CF / 2) * pxPerCell();
          for (let k = 0; k < L.hatch.length; k += 2) { const [x, y] = toScr(L.hatch[k], L.hatch[k + 1]); c.moveTo((x - r) * s, (y + r) * s); c.lineTo((x + r) * s, (y - r) * s); }
          c.stroke();
        }
      }
      if (st.vec.contour) drawContours(c);
      if (st.vec.hydro) drawHydro(c);
      if (st.vec.crust) drawCrust(c);
    } else if (isOld()) {
      if (!oldCache) oldCache = bakeOld(null);
      drawMapImage(c, oldCache, 0, 0, GW, GH);
      if (oldHi && Math.abs(oldHi.z - view.z) < 0.01) drawMapImage(c, oldHi.cv, oldHi.rx0, oldHi.ry0, oldHi.rw, oldHi.rh);
    }
    if (st.vec.labels || editOn()) drawPlaces(c);
    if (pin) {
      const [x, y] = toScr(pin.x, pin.y);
      c.fillStyle = '#22d3ee'; c.strokeStyle = '#0b1117'; c.lineWidth = 1.5 * s;
      c.beginPath(); c.arc(x * s, (y - 12) * s, 6 * s, Math.PI * 0.85, Math.PI * 2.15); c.lineTo(x * s, y * s); c.closePath(); c.fill(); c.stroke();
      c.fillStyle = '#0b1117'; c.beginPath(); c.arc(x * s, (y - 12) * s, 2.2 * s, 0, 6.283); c.fill();
    }
    c.restore();
    c.strokeStyle = 'rgba(148,163,184,0.25)'; c.lineWidth = 1;
    c.strokeRect(rect.x * s + 0.5, rect.y * s + 0.5, rect.w * s - 1, rect.h * s - 1);
    updateStatus();
  }

  /* ======================= place names (shared by every style) ======================= */
  const elevOfPlace = (p) => Math.round(Math.max(0, S.samp(W.z_topo, GW, GH, p.x, p.y)));
  function drawPlaces(c) {
    const s = dpr, sty = st.style;
    c.textBaseline = 'alphabetic';
    for (const p of places) {
      const [x, y] = toScr(p.x, p.y);
      p._hb = null;
      if (x < rect.x - 80 || y < rect.y - 30 || x > rect.x + rect.w + 80 || y > rect.y + rect.h + 30) continue;
      const X = x * s, Y = y * s, big = p.kind === 'region' || p.kind === 'sea';
      const fs = p.kind === 'region' ? 17 : p.kind === 'sea' ? 13 : 11.5;
      const mtn = p.kind === 'peak' || p.kind === 'volcano';
      let text = p.name;
      if (sty === 'aerial' && mtn) text = `${p.name}  ${elevOfPlace(p)} m`;
      if (sty === 'aerial' && p.kind === 'lake') { const i = cellIdx(p.x, p.y); if (isLakeT(W.water_type[i])) text = `${p.name}  湖面 ${W.z_water[i].toFixed(0)} m`; }
      c.font = sty === 'old' ? `${p.kind === 'region' ? '' : 'italic '}${fs * s}px ${serif}` : `${p.kind === 'region' ? '600 ' : ''}${fs * s}px ${sans}`;
      const sp = big ? fs * 0.3 * s : 0;
      const tw = c.measureText(text).width + sp * Math.max(0, [...text].length - 1);
      if (!big) {
        if (sty === 'old') {
          c.strokeStyle = 'rgba(58,38,24,0.95)'; c.lineWidth = 0.9 * s;
          if (mtn) { c.beginPath(); c.moveTo(X, Y - 5 * s); c.lineTo(X + 4 * s, Y + 2 * s); c.lineTo(X - 4 * s, Y + 2 * s); c.closePath(); c.fillStyle = p.kind === 'volcano' ? 'rgba(190,80,50,0.95)' : 'rgba(226,206,164,0.95)'; c.fill(); c.stroke(); }
          else { c.beginPath(); c.arc(X, Y, 2.4 * s, 0, 6.2832); c.fillStyle = 'rgba(236,222,186,0.9)'; c.fill(); c.stroke(); }
        } else {
          c.strokeStyle = 'rgba(244,238,222,0.9)'; c.lineWidth = 0.9 * s;
          if (mtn) { c.beginPath(); c.moveTo(X, Y - 3.5 * s); c.lineTo(X + 3.2 * s, Y + 2 * s); c.lineTo(X - 3.2 * s, Y + 2 * s); c.closePath(); if (p.kind === 'volcano') { c.fillStyle = 'rgba(255,110,60,0.9)'; c.fill(); } c.stroke(); }
          else { c.beginPath(); c.arc(X, Y, 2.2 * s, 0, 6.2832); c.fillStyle = 'rgba(244,238,222,0.95)'; c.fill(); }
        }
      }
      const tx = big ? X - tw / 2 : X + 7 * s, ty = big ? Y + fs * 0.35 * s : Y + 4 * s;
      if (editOn()) {
        c.fillStyle = p === selPlace ? 'rgba(8,52,64,0.9)' : 'rgba(6,10,16,0.72)';
        c.fillRect(tx - 4 * s, ty - fs * s, tw + 8 * s, fs * s * 1.35);
        if (p === selPlace) { c.strokeStyle = '#22d3ee'; c.lineWidth = 1 * s; c.strokeRect(tx - 4 * s, ty - fs * s, tw + 8 * s, fs * s * 1.35); }
      }
      const fill = editOn() ? '#f2f6fa' : sty === 'old' ? (big ? 'rgba(58,38,24,0.72)' : 'rgba(58,38,24,0.96)') : big ? 'rgba(232,226,206,0.7)' : 'rgba(246,242,230,0.96)';
      const halo = sty === 'old' && !editOn() ? 'rgba(236,220,182,0.78)' : null;
      if (sty !== 'old') { c.shadowColor = 'rgba(0,0,0,0.85)'; c.shadowBlur = 3 * s; }
      let cx = tx;
      for (const ch of sp ? [...text] : [text]) {
        if (halo) { c.strokeStyle = halo; c.lineWidth = 3 * s; c.lineJoin = 'round'; c.strokeText(ch, cx, ty); }
        c.fillStyle = fill; c.fillText(ch, cx, ty);
        cx += c.measureText(ch).width + sp;
      }
      c.shadowBlur = 0;
      p._hb = [Math.min(x - 6, tx / s - 4), ty / s - fs - 2, Math.max(x + 6, tx / s + tw / s + 4), ty / s + fs * 0.4 + 2];
    }
  }
  function hitPlace(cx, cy) {
    for (let i = places.length - 1; i >= 0; i--) { const b = places[i]._hb; if (b && cx >= b[0] && cx <= b[2] && cy >= b[1] && cy <= b[3]) return places[i]; }
    return null;
  }
  let edit = null, editEl = null;
  const KINDS = [['peak', '山・峰'], ['volcano', '火山'], ['lake', '湖'], ['river', '川'], ['region', '地方・島'], ['sea', '海・湾'], ['place', 'その他']];
  function buildEditor() {
    editEl = el('div', 'mp-editor', null, root);
    editEl.style.display = 'none';
    editEl.innerHTML = `<div class="et"></div><input type="text" maxlength="40" placeholder="地名を入力"><select>${KINDS.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
      <div class="eb"><button type="button" data-a="ok" class="mp-btn mp-primary">保存</button><button type="button" data-a="del" class="mp-btn mp-danger">削除</button><button type="button" data-a="x" class="mp-btn">閉じる</button></div>`;
    const inp = editEl.querySelector('input'), sel = editEl.querySelector('select');
    editEl.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') save(); if (e.key === 'Escape') closeEditor(); });
    editEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    const save = () => {
      const name = inp.value.trim();
      if (!edit) return;
      if (!name) { closeEditor(); return; }
      if (edit.p) { edit.p.name = name; edit.p.kind = sel.value; } else places.push({ id: Date.now(), x: edit.x, y: edit.y, name, kind: sel.value });
      placesVer++; closeEditor();
    };
    editEl.querySelector('[data-a=ok]').onclick = save;
    editEl.querySelector('[data-a=x]').onclick = closeEditor;
    editEl.querySelector('[data-a=del]').onclick = () => { if (edit && edit.p) { places = places.filter((q) => q !== edit.p); placesVer++; } closeEditor(); };
  }
  function openEditor(p, sx, sy, gx, gy) {
    edit = { p, x: gx, y: gy };
    selPlace = p;
    const inp = editEl.querySelector('input'), sel = editEl.querySelector('select');
    const i = p ? cellIdx(p.x, p.y) : cellIdx(gx, gy);
    editEl.querySelector('.et').textContent = p ? '地名を編集' : `新しい地名（${elevText({ wt: W.water_type[i], z: W.z_topo[i], zw: W.z_water[i] })}）`;
    inp.value = p ? p.name : '';
    const t = W.water_type[i];
    sel.value = p ? p.kind : t === WT.SEA ? 'sea' : isLakeT(t) ? 'lake' : W.z_topo[i] > 800 ? 'peak' : 'place';
    editEl.querySelector('[data-a=del]').style.display = p ? '' : 'none';
    editEl.style.display = '';
    editEl.style.left = clamp(sx + 12, 8, innerWidth - 260) + 'px';
    editEl.style.top = clamp(sy + 12, 60, innerHeight - 170) + 'px';
    wake();
    setTimeout(() => { inp.focus(); inp.select(); }, 0);
  }
  function closeEditor() { if (!editEl) return; editEl.style.display = 'none'; edit = null; selPlace = null; needDraw = true; }

  /* ======================= 古地図 (engraved chart; assets ported from the previous renderer) ======================= */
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
    const OD = oldData();
    if (!contourCache || contourCache.D !== OD) contourCache = { D: OD, m: new Map() };
    const key = name + lv.toFixed(4);
    let r = contourCache.m.get(key);
    if (!r) { r = Lab.contours(field, GW, GH, lv); contourCache.m.set(key, r); }
    return r;
  }

  function bakeOld(reg) {
    const OD = oldData();
    const k = clamp((rect.w * dpr * 1.15) / GW, 2, 1900 / GW);
    const a = st.abstr;
    const kk = reg ? reg.kk : k;
    const ox = reg ? reg.rx0 : 0, oy = reg ? reg.ry0 : 0;
    const MW = reg ? Math.max(8, Math.round(reg.rw * kk)) : Math.round(GW * k), MH = reg ? Math.max(8, Math.round(reg.rh * kk)) : Math.round(GH * k);
    const zf = kk / k; // magnification of this redraw relative to the base sheet
    const s = (k / 3) * Math.sqrt(zf); // line weight: grows only with √zoom → finer, crisper lines when redrawn zoomed
    const g = (k / 3) * zf; // glyph scale (icons keep their map size)
    const pc = Lab.paper(MW, MH, W.seed + (reg ? 7 : 0), 'map', Math.max(1, s));
    const c = pc.getContext('2d');
    const nz = Lab.Noise(W.seed + 5);
    const rng = Lab.RNG(W.seed + 9);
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
    wash((i) => (OD.land[i] ? null : [176, 196, 186, 255 * (0.25 + 0.5 * Math.exp(-OD.WD[i] / 5))]));
    wash((i) => (OD.land[i] ? (OD.H[i] > 0.45 ? [196, 160, 110, 70] : [190, 196, 140, 255 * 0.35 * Math.exp(-OD.LD[i] / 3)]) : null));

    // --- rhumb lines from compass rose (sea only, via mask)
    let best = -1, bv = 0;
    for (let y = 20; y < GH - 20; y++)
      for (let x = 20; x < GW - 20; x++) {
        const i = y * GW + x;
        const corner = Math.min(Math.hypot(x - 60, y - 60), Math.hypot(x - GW + 60, y - 60), Math.hypot(x - 60, y - GH + 60), Math.hypot(x - GW + 60, y - GH + 60));
        const v = Math.min(OD.WD[i], 30) - corner * 0.08;
        if (v > bv) { bv = v; best = i; }
      }
    const rose = { x: best % GW, y: (best / GW) | 0, r: clamp(OD.WD[best] * 0.75, 14, 34) };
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
      for (let i = 0; i < N; i++) md.data[i * 4 + 3] = OD.H[i] > -0.02 ? 255 : 0;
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
      for (const pl0 of contoursOf('WD', OD.WD, lv)) {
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
        for (const pl0 of contoursOf('Hs', OD.Hs, Math.round(lv * 1000) / 1000)) { // (lakes at their water level)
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
      for (const pl of contoursOf('Hs', OD.Hs, Math.round(lv * 10000) / 10000)) {
        if (!plBox(pl)) continue;
        let acc = 0;
        for (let i = 2; i < pl.length; i += 2) {
          const dx = pl[i] - pl[i - 2], dy = pl[i + 1] - pl[i - 1];
          acc += Math.hypot(dx, dy);
          if (acc < hsp) continue;
          acc = 0;
          const x = pl[i], y = pl[i + 1];
          if (!inReg(x, y, 3)) continue;
          const gx = bilerp(OD.GX, GW, GH, x, y), gy = bilerp(OD.GY, GW, GH, x, y), m = Math.hypot(gx, gy);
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
        if (!OD.land[i] || OD.tree[i] < 0.45 || OD.slope[i] > 0.14 || OD.H[i] > 0.75 || skip) continue;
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
        const h = bilerp(OD.H, GW, GH, jx, jy);
        const ok = rng() < 0.85;
        if (h > 0.5 && ok && W.volcanoes.every((v) => Math.hypot(v.x - jx, v.y - jy) > 6) && inReg(jx, jy, 10)) peaks.push([jx, jy, h, 0]);
      }
    for (const v of W.volcanoes) if (OD.H[Math.round(v.y) * GW + Math.round(v.x)] > 0 && inReg(v.x, v.y, 10)) peaks.push([v.x, v.y - 1, Math.max(0.5, bilerp(OD.H, GW, GH, v.x, v.y)), 1 + v.act]);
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
        if (OD.WET[i] < 0.35 || OD.H[i] <= 0 || rr > OD.WET[i] || !inReg(x, y, 2)) continue;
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
        if (!OD.desert[i]) continue;
        const r1 = rng(), jx = rng.range(-0.5, 0.5), jy = rng.range(-0.5, 0.5);
        if (r1 > 0.55 || !inReg(x, y, 1)) continue;
        const [px, py] = P(x + jx, y + jy);
        c.fillRect(px, py, 0.9 * s, 0.9 * s);
      }
    // --- lakes: tinted & outlined
    c.globalCompositeOperation = 'source-over';
    for (const pl0 of contoursOf('LK', OD.lakeF, 0.5)) {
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
    for (const pts of OD.rivers) {
      let mo = 0;
      for (const p of pts) mo = Math.max(mo, p[3]);
      if (mo < minOrd && pts.length < 60) continue;
      const flat = [];
      for (const p of pts) flat.push(p[0], p[1]);
      if (!plBox(flat)) continue;
      const pl = chaikinFlat(dpSimplify(flat, eps * 0.6), 2);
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
    for (const pl0 of contoursOf('H', OD.H, 0)) {
      if (!plBox(pl0)) continue;
      const pl = gen(pl0);
      if (plLen(pl) < minLen * 0.5) continue;
      pathPoly(pl, wobA * 0.7);
      c.stroke();
    }
    // --- a few ships in open water
    for (let q = 0, tries = 0; q < 3 && tries < 400; tries++) {
      const x = rng.range(20, GW - 20), y = rng.range(20, GH - 20), i = (y | 0) * GW + (x | 0);
      if (OD.WD[i] < 10 || Math.hypot(x - rose.x, y - rose.y) < rose.r * 2.2 || !inReg(x, y, 6)) continue;
      drawShip(c, ...P(x, y), rng() < 0.5 ? 1 : -1, 3.2 * kk * 0.6, INK, g);
      q++;
    }
    c.globalCompositeOperation = 'source-over';
    // decorations are laid out on the full sheet; a region redraw shifts the sheet under its window
    c.save();
    c.translate(-ox * kk, -oy * kk);
    const FW = GW * kk, FH = GH * kk;
    drawRose(c, ...P(rose.x, rose.y).map((v, i) => v + (i ? oy : ox) * kk), rose.r * kk, INK, RED, g, serif);
    void OD;
    drawCartouche(c, FW, FH, g, INK, RED, serif, Lab.RNG(W.seed + 11), rose);
    drawFrame(c, FW, FH, g, INK);
    c.restore();
    return pc;
  }
  // adapter: V2 fields → the engraving's inputs (normalised height H = m / 4000, distance fields in cells)
  let odCache = null;
  function oldData() {
    if (odCache && odCache.W === W) return odCache;
    const land = new Uint8Array(N), sea = new Uint8Array(N), H = new Float32Array(N), lakeF = new Float32Array(N), tree = new Float32Array(N), desert = new Uint8Array(N), WET = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const t = W.water_type[i];
      const isSea = t === WT.SEA || t === WT.LAGOON;
      sea[i] = isSea ? 1 : 0; land[i] = isSea ? 0 : 1;
      H[i] = isSea ? Math.min(W.z_topo[i], -10) / 4000 : Math.max(isLakeT(t) ? W.z_water[i] : W.z_topo[i], 8) / 4000;
      lakeF[i] = isLakeT(t) ? 1 : 0;
      tree[i] = W.pft_cover[i] + W.pft_cover[N + i] + W.pft_cover[2 * N + i];
      desert[i] = t === WT.LAND && W.aridity_AI[i] < 0.2 && tree[i] < 0.1 ? 1 : 0;
      WET[i] = t === WT.LAND ? W.pft_cover[4 * N + i] : 0;
    }
    const GX = new Float32Array(N), GY = new Float32Array(N);
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      const i = y * GW + x;
      GX[i] = (H[y * GW + Math.min(GW - 1, x + 1)] - H[y * GW + Math.max(0, x - 1)]) / 2;
      GY[i] = (H[Math.min(GH - 1, y + 1) * GW + x] - H[Math.max(0, y - 1) * GW + x]) / 2;
    }
    const rivers = W.riverGraph.rivers.map((R) => { const p = []; for (let k = 0; k < R.n; k++) if (!isLakeT(W.water_type[cellIdx(R.x[k], R.y[k])])) p.push([R.x[k], R.y[k], 0, R.ord[k]]); return p; }).filter((p) => p.length > 2);
    odCache = { W, land, H, Hs: H, lakeF, tree, desert, WET, slope: W.slope, GX, GY, WD: Lab.distField(land, GW, GH), LD: Lab.distField(sea, GW, GH), rivers };
    return odCache;
  }
  // on-demand crisp redraw of the visible window at the current zoom
  function oldHiRes() {
    if (!W || !isOld()) return;
    if (view.z < 1.2) { oldHi = null; wake(); return; }
    const v = visRegion();
    const rx0 = clamp(v.x - v.w * 0.06, 0, GW), ry0 = clamp(v.y - v.h * 0.06, 0, GH);
    const rw = Math.min(GW - rx0, v.w * 1.12), rh = Math.min(GH - ry0, v.h * 1.12);
    const kk = Math.min((rect.w * dpr * view.z) / GW, 4200 / rw);
    Lab.busy(() => { oldHi = { cv: bakeOld({ rx0, ry0, rw, rh, kk }), rx0, ry0, rw, rh, z: view.z }; wake(); });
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
          land += oldData().land[gy * GW + gx];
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
    root.appendChild(hud);
    gl = glcv.getContext('webgl', { antialias: true, alpha: false });
    if (!gl) { sysEl.textContent = 'WEBGL UNAVAILABLE'; return; }
    inst = gl.getExtension('ANGLE_instanced_arrays');
    if (!inst) { sysEl.textContent = 'INSTANCING UNAVAILABLE'; return; }
    const HV = `attribute vec3 p;attribute vec3 n;attribute vec2 aux;attribute vec4 iA;attribute vec2 iB;
      uniform mat4 mvp;uniform float uR;uniform float uHS;
      varying vec3 vW;varying vec3 vN;varying vec2 vAux;varying float vY;varying vec4 vI;varying vec2 vB;
      void main(){float hz=(iB.x>0.5)?max(0.1,1.0+(iA.z-1.0)*uHS):iA.z;vec3 w=vec3(iA.x+p.x*uR,p.y*hz,iA.y+p.z*uR);vW=w;vN=n;vAux=aux;vY=p.y;vI=iA;vB=iB;gl_Position=mvp*vec4(w,1.0);}`;
    const HF = `precision highp float;
      varying vec3 vW;varying vec3 vN;varying vec2 vAux;varying float vY;varying vec4 vI;varying vec2 vB;
      uniform vec3 uCam;uniform float uEmis;uniform vec3 uBg;uniform float uT;
      void main(){
        float type=vB.x,occ=vB.y,lum=vI.w;bool top=vAux.y>0.5;
        bool lnd=type>0.5&&type<2.5,riv=type>2.5&&type<3.5,lak=type>3.5; // coastal rings share the land palette
        vec3 base;
        if(type<0.5)base=mix(vec3(0.17,0.22,0.27),vec3(0.05,0.07,0.11),lum);
        else if(riv)base=vec3(0.16,0.32,0.42);
        else if(lak)base=mix(vec3(0.36,0.72,0.8),vec3(0.1,0.34,0.48),lum);
        else base=mix(vec3(0.56,0.64,0.74),vec3(0.97,0.99,1.0),lum);
        vec3 L=normalize(vec3(-0.45,0.85,0.35));
        float dif=0.62+0.38*max(dot(vN,L),0.0);
        float ao=top?1.0-0.45*occ:mix(0.3,1.0,pow(vY,0.65));
        float e;
        if(top)e=1.0-smoothstep(0.0,0.14,vAux.x);
        else{float vx=min(vAux.x,1.0-vAux.x);e=max((1.0-smoothstep(0.0,0.045,vx))*0.55,smoothstep(0.94,1.0,vY));}
        float ga=lnd?0.2+0.8*lum:(riv||lak?0.45:(type>0.5?0.1:0.035));
        vec3 glow=vec3(0.78,0.9,1.0);
        vec3 emis=(riv||lak?vec3(0.45,0.75,1.0):glow)*e*ga;
        if(lnd&&top)emis+=base*smoothstep(0.45,1.0,lum)*0.35;
        float sweep=exp(-pow(fract(vW.x*0.006-uT*0.05)-0.5,2.0)*900.0)*0.12;
        emis+=glow*sweep*(type>0.5?1.0:0.3);
        if(uEmis>0.5){gl_FragColor=vec4(emis*(lnd?1.3:(riv||lak?0.9:0.5)),1.0);return;}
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
        const k2 = (cam.dist * 0.0019) / Math.max(0.35, Math.sin(cam.pitch) * 0.6 + 0.4) * 0.5;
        const rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw), fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw);
        cam.tfx = clamp(cam.tfx - (rx * dx - fx * dy) * k2, -hexInfo.totW / 2, hexInfo.totW / 2);
        cam.tfz = clamp(cam.tfz - (rz * dx - fz * dy) * k2, -hexInfo.totH / 2, hexInfo.totH / 2);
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
    if (!gl || !inst || !W) return;
    const cols = { lo: 64, mid: 96, hi: 136 }[st.vres];
    const S3 = Math.sqrt(3), worldW = 160;
    hexR = worldW / (cols * 1.5 + 0.5);
    const rows = Math.round((cols * 1.5 * GH) / GW / S3);
    const totW = cols * 1.5 * hexR, totH = rows * S3 * hexR;
    const NN = cols * rows, TYb = new Uint8Array(NN), surf = new Float32Array(NN), px = new Float32Array(NN), pz = new Float32Array(NN), bix = new Int32Array(NN);
    // column height = max(z_topo, z_water): lakes stand at z_lake, rivers at their water surface, the sea at 0 m
    const surfAt = (i) => { const t = W.water_type[i]; return t === WT.SEA ? W.z_topo[i] : Math.max(W.z_topo[i], Number.isFinite(W.z_water[i]) ? W.z_water[i] : -1e9); };
    const SF = new Float32Array(N); for (let i = 0; i < N; i++) SF[i] = surfAt(i);
    for (let c = 0; c < cols; c++)
      for (let r = 0; r < rows; r++) {
        const i = r * cols + c;
        px[i] = c * 1.5 * hexR;
        pz[i] = r * S3 * hexR + (c & 1 ? (S3 / 2) * hexR : 0);
        const gx = (px[i] / totW) * GW - 0.5, gy = (pz[i] / totH) * GH - 0.5, bi = cellIdx(gx, gy);
        bix[i] = bi;
        const t = W.water_type[bi];
        TYb[i] = t === WT.SEA || t === WT.LAGOON ? 0 : isLakeT(t) ? 4 : 2;
        surf[i] = TYb[i] === 4 ? W.z_water[bi] : TYb[i] === 0 ? S.samp(W.z_topo, GW, GH, gx, gy) : Math.max(0, S.samp(SF, GW, GH, gx, gy));
      }
    const nb = (c, r) => {
      const o = c & 1 ? [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [0, -1]] : [[1, -1], [1, 0], [0, 1], [-1, 0], [-1, -1], [0, -1]];
      const out = [];
      for (const [dc, dr] of o) { const cc = c + dc, rr = r + dr; if (cc >= 0 && rr >= 0 && cc < cols && rr < rows) out.push(rr * cols + cc); }
      return out;
    };
    const dist = new Int16Array(NN).fill(-1), q = [];
    for (let i = 0; i < NN; i++) if (TYb[i] === 0) { dist[i] = 0; q.push(i); }
    for (let h = 0; h < q.length; h++) { const i = q[h]; for (const j of nb(i % cols, (i / cols) | 0)) if (dist[j] < 0) { dist[j] = dist[i] + 1; q.push(j); } }
    const ZU = 4000, HT = new Float32Array(NN), TY = new Uint8Array(NN);
    const landH = (z) => 1.0 + Math.pow(Math.max(0, z) / ZU, 1.05) * 17;
    for (let i = 0; i < NN; i++) {
      const z = surf[i];
      if (TYb[i] === 4) { TY[i] = 4; HT[i] = landH(z) - 0.12; }                      // lake: water-coloured prism at z_lake
      else if (TYb[i] === 0) { TY[i] = 0; HT[i] = st.seaDepth ? Math.max(0.03, 0.36 + (z / ZU) * 0.95) : 0.16; }
      else if (dist[i] >= 0 && dist[i] <= 2) { TY[i] = 1; HT[i] = Math.max(0.68 + (dist[i] - 1) * 0.14, landH(z) * 0.55 + 0.3); } // coast ring (same land palette)
      else { TY[i] = 2; HT[i] = landH(z); }
    }
    // major rivers: water-surface prisms along channels wide enough for the hex size
    const hexM = (W.gridMeta.L_map_km * 1000) / cols;
    for (let i = 0; i < NN; i++) {
      if (TY[i] !== 2 && TY[i] !== 1) continue;
      const bi = bix[i];
      if (W.riverDist[bi] < Math.max(W.riverW[bi] * 0.5, hexM * 0.35) && W.riverW[bi] > hexM * 0.08) { TY[i] = 3; HT[i] = landH(Math.max(0, W.z_water[bi] || surf[i])) - 0.25; }
    }
    const m = mi(), data = new Float32Array(NN * 6);
    for (let i = 0; i < NN; i++) {
      let occ = 0;
      for (const j of nb(i % cols, (i / cols) | 0)) occ += Math.max(0, HT[j] - HT[i]);
      const o = i * 6;
      data[o] = px[i] - totW / 2;
      data[o + 1] = pz[i] - totH / 2;
      data[o + 2] = HT[i];
      let lum = TY[i] === 2 || TY[i] === 1 ? Math.pow(clamp(surf[i] / 5200, 0, 1), 0.8) : TY[i] === 0 && st.seaDepth ? clamp(-surf[i] / 1800, 0, 1) : TY[i] === 4 ? clamp((W.z_water[bix[i]] - W.z_topo[bix[i]]) / 150, 0, 1) : 0;
      if (TY[i] === 2 || TY[i] === 1) {
        const bi = bix[i], swe = m < 12 ? W.snow_swe_m[m * N + bi] : W.perm[bi] ? 999 : 0;
        if (swe > 40) lum = Math.max(lum, 0.98);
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
    sysEl.innerHTML = `<b>TERRAIN ANALYSIS OS</b> &nbsp;v2.2<br>SECTOR ${seedHex().toUpperCase()} · HEX ${cols}×${rows} · ${Math.round(W.gridMeta.L_map_km)} KM<br>COLUMN = MAX(Z_TOPO, Z_WATER) · LAT ${fmtLat(W.lat)}<br>MONTH ${m < 12 ? String(m + 1).padStart(2, '0') : 'ANNUAL'} · SNOW MARKED · SEA ${st.seaDepth ? 'BATHYMETRY' : 'FLAT'}`;
  }
  // floating labels follow the shared place list (rebuilt whenever a name is added / edited / moved)
  function hexTags() {
    for (const t of tags) t.el.remove();
    tags = [];
    if (!hexInfo.HT || !st.tags) { tagVer = placesVer; return; }
    const { cols, rows, totW, totH, HT, TY, S3 } = hexInfo;
    for (const p of places) {
      const c = clamp(Math.round((((p.x + 0.5) / GW) * totW) / (1.5 * hexR)), 0, cols - 1);
      const r = clamp(Math.round((((p.y + 0.5) / GH) * totH - (c & 1 ? (S3 / 2) * hexR : 0)) / (S3 * hexR)), 0, rows - 1);
      const i = r * cols + c;
      const el = document.createElement('div');
      el.className = 'hextag';
      const pre = { peak: 'RIDGE // ', volcano: 'VOLCANO // ', lake: 'LAKE // ', river: 'RIVER // ', region: 'REGION // ', sea: 'SEA // ' }[p.kind] || 'SITE // ';
      const span = document.createElement('span');
      const li = cellIdx(p.x, p.y);
      span.textContent = pre + p.name.toUpperCase() + (p.kind === 'peak' || p.kind === 'volcano' ? `  ALT ${elevOfPlace(p)}M` : p.kind === 'lake' && isLakeT(W.water_type[li]) ? `  SURF ${W.z_water[li].toFixed(0)}M` : '');
      el.appendChild(span);
      hud.appendChild(el);
      tags.push({ el, p: [c * 1.5 * hexR - totW / 2, HT[i], r * S3 * hexR + (c & 1 ? (S3 / 2) * hexR : 0) - totH / 2], land: TY[i] > 0 });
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
    if (voxDirty) buildHex();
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
    const cw = vw, ch = vh;
    for (const tg2 of tags) {
      const [x, h0, z] = tg2.p, y = (tg2.land ? Math.max(0.1, 1 + (h0 - 1) * st.relief) : h0) + 0.15;
      const X = mvp[0] * x + mvp[4] * y + mvp[8] * z + mvp[12];
      const Y = mvp[1] * x + mvp[5] * y + mvp[9] * z + mvp[13];
      const Wc = mvp[3] * x + mvp[7] * y + mvp[11] * z + mvp[15];
      if (Wc <= 0.5) { tg2.el.style.display = 'none'; continue; }
      tg2.el.style.display = '';
      tg2.el.style.transform = `translate(${(((X / Wc) * 0.5 + 0.5) * cw).toFixed(1)}px,${((1 - ((Y / Wc) * 0.5 + 0.5)) * ch).toFixed(1)}px)`;
    }
  }
})();
