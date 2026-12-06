/* EXPERIMENT 2 — 架空地図: a climate & vegetation simulator (map_sim.js) shown through four renderers that
   share one state (terrain, seasonal climate, place names):
     antique engraved map (Canvas 2D), satellite photo (per-pixel ImageData), SF hex prisms (WebGL instancing + bloom),
     data mode (temperature / precipitation / aridity / biome maps, animated airflow, place-name editor).
   Static images are baked into offscreen canvases; zooming in re-simulates the visible window on a finer grid
   (debounced, sliced across frames). Only the airflow animation and the hex view draw every frame. */
(function () {
  'use strict';
  const { clamp, smooth, css, bilerp, hash2 } = Lab;
  const S = Lab.MapSim, { GW, GH, N, STRIDE, B, BIOMES, CELL_KM } = S;
  const SIX = { spring: 0, summer: 1, autumn: 2, winter: 3, annual: 4 };
  const SJP = ['春', '夏', '秋', '冬', '年平均'];
  const ZMAX = 32;
  const st = { style: 'aerial', season: 'summer', layer: 'temp', terrain: 'random', zoom: 0, relief: 1, mount: 0.45, wet: 0.5, temp: 0.5, vres: 'mid' };
  const si = () => SIX[st.season];

  let host, cv2, c2, glcv, gl = null, W = 0, H = 0, dpr = 1;
  let rect = { x: 0, y: 0, w: 1, h: 1 }, k = 1; // device px per base cell for the base bakes
  let D = null; // simulation result (base field set)
  const cache = {};
  let seedNow = 0, needDraw = true, voxDirty = true;
  let places = [], placesVer = 0, selPlace = null;
  let editEl = null, infoEl = null, hintEl = null;

  const fmtScale = () => {
    const den = (GW * CELL_KM * 1000) / view.z / (Math.max(rect.w, 1) * 0.000264);
    const p = Math.pow(10, Math.floor(Math.log10(den)) - 1);
    return '1:' + (Math.round(den / p) * p).toLocaleString('en-US');
  };
  const controls = [
    { type: 'select', key: 'style', label: 'スタイル', value: 'aerial', options: [['old', '古い西洋の地図'], ['aerial', '航空写真'], ['hex', '3Dヘックス'], ['data', 'データ']] },
    { type: 'select', key: 'season', label: '季節（気温・雪線・風・降水・植生が連動）', value: 'summer', options: [['spring', '春'], ['summer', '夏'], ['autumn', '秋'], ['winter', '冬'], ['annual', '年平均']] },
    { type: 'select', key: 'layer', label: 'データモードの表示', value: 'temp', options: [['temp', '気温'], ['precip', '降水量'], ['ai', '乾燥指数'], ['biome', 'バイオーム'], ['wind', '気流']] },
    { type: 'select', key: 'terrain', label: '地形タイプ', value: 'random', options: [['random', 'ランダム'], ['island', '孤島'], ['coast', '大陸沿岸'], ['bay', '半島・湾'], ['archi', '群島'], ['strait', '海峡']] },
    { type: 'range', key: 'zoom', label: '縮尺（ホイールでも変更・拡大で細密再計算）', value: 0, min: 0, max: Math.log2(ZMAX), step: 0.05, fmt: (v) => `×${Math.pow(2, v).toFixed(1)} ${fmtScale()}` },
    { type: 'button', label: '⤢ 表示リセット（全図）', action: () => resetView() },
    { type: 'range', key: 'mount', label: '山岳率（平坦 ↔ 険しい）', value: 0.45, min: 0, max: 1, step: 0.05, commit: true, fmt: (v) => (v < 0.3 ? '平坦' : v < 0.65 ? '標準' : '険しい') },
    { type: 'range', key: 'wet', label: '湿潤度（海からの水蒸気供給）', value: 0.5, min: 0, max: 1, step: 0.05, commit: true, fmt: (v) => (v < 0.3 ? '乾燥' : v < 0.7 ? '標準' : '多雨') },
    { type: 'range', key: 'temp', label: '気温（緯度：亜寒帯 ↔ 熱帯）', value: 0.5, min: 0, max: 1, step: 0.05, commit: true, fmt: (v) => (v < 0.5 ? 66 - 48 * v : 42 - 68 * (v - 0.5)).toFixed(0) + '°N' },
    { type: 'range', key: 'relief', label: '3D 起伏の強さ', value: 1, min: 0.2, max: 2.5, step: 0.05, fmt: (v) => '×' + v.toFixed(2) },
    { type: 'select', key: 'vres', label: '3D解像度', value: 'mid', options: [['lo', '粗'], ['mid', '中'], ['hi', '細']] },
    { type: 'button', label: '◎ 3D視点・焦点リセット', action: () => resetCam() },
    { type: 'button', label: '✎ 地名を初期配置に戻す', action: () => { resetPlaces(); } },
  ];
  const ctl = (key) => controls.find((c) => c.key === key);

  const scene = {
    id: 'map', tab: '架空地図', name: '気候・植生シミュレーター',
    desc: '隆起＋粒子侵食で谷・尾根・扇状地を作り、緯度・標高減率(6.5℃/km)・斜面日射・内陸度から季節ごとの気温を、卓越風・季節風・気圧の渦が地形を迂回する風速場と水蒸気輸送から地形性降雨と雨陰を計算。降水を水源に河川・湖・デルタを流し、ホールドリッジPETと乾燥指数AI=(P+S)/PETで12バイオームを連続的に塗り分けます。季節を切り替えると気温・雪線・風・降水・植生の色（新緑・深緑・紅葉・積雪）が連動。航空写真/古地図はホイールで縮尺変更、拡大して手を止めると表示範囲だけを細かいグリッドで再計算（支流・微起伏・局所気候）。3Dヘックスは左ドラッグ回転・ホイールズーム・中ボタン（またはShift+左）ドラッグで焦点移動。データモードは気温・降水量・乾燥指数・バイオーム・気流アニメ。データモードでは地図クリックで地名を追加、ラベルのクリックで名前の編集・削除、ドラッグで移動（全スタイルに反映）。',
    controls,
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
      if (W >= 720 && rect.x + rect.w > W - 280) rect.x = Math.max(side, W - 280 - rect.w);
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
      if (key === 'zoom') { zoomAt(rect.x + rect.w / 2, rect.y + rect.h / 2, Math.pow(2, v) / view.z, true); return; }
      if (key === 'terrain' || key === 'mount' || key === 'wet' || key === 'temp') {
        Lab.busy(() => { regenerate(true); needDraw = true; });
        return;
      }
      if (key === 'style') { closeEditor(); showStyle(); }
      if (key === 'vres') voxDirty = true;
      if (key === 'season' && st.style === 'hex') voxDirty = true;
      if (st.style === 'old' || st.style === 'aerial') {
        if (!cache[baseKey()]) Lab.busy(() => { ensureStyle(); needDraw = true; });
      } else if (st.style === 'hex' && voxDirty) Lab.busy(ensureStyle);
      else ensureStyle();
      if (key === 'season' || key === 'layer' || key === 'style') { trailClear = true; scheduleDetail(0); }
      needDraw = true;
    },
    frame(t, dt) {
      if (st.style === 'hex') return drawHex(t, dt);
      runJob(9);
      if (st.style === 'data' && st.layer === 'wind') return drawWind(dt);
      if (needDraw) draw2D();
    },
  };
  Lab.register(scene);

  // full regeneration (seed / terrain sliders); place names restart from the simulated settlements
  function regenerate(keepView) {
    cancelDetail();
    D = S.generate(seedNow, { terrain: st.terrain, mount: st.mount, wet: st.wet, temp: st.temp });
    if (!keepView) { view.z = 1; view.x = view.y = 0; }
    TX = null;
    resetPlaces(true);
    voxDirty = true;
    dropBakes();
    ensureStyle();
    scheduleDetail(0);
    particles = null;
    console.info('[map] generated', D.type, D.timing);
  }
  function dropBakes() { for (const key in cache) delete cache[key]; }
  function resetPlaces(silent) {
    places = D ? D.places0.map((p, i) => ({ ...p, id: i + 1 })) : [];
    selPlace = null;
    placesVer++;
    needDraw = true;
    if (!silent) closeEditor();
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
      if (ptrs.size === 1 && st.style === 'data') {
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
      if (!ptrs.size) cv2.style.cursor = st.style === 'data' ? 'crosshair' : 'grab';
      if (e.type !== 'pointerup' || st.style !== 'data' || moved >= 4) { drag = null; return; }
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
    cv2.addEventListener('dblclick', (e) => { if (st.style !== 'data') resetView(); e.preventDefault(); });
  }

  function showStyle() {
    const vox = st.style === 'hex';
    cv2.style.display = vox ? 'none' : 'block';
    glcv.style.display = vox ? 'block' : 'none';
    if (hud) hud.style.display = vox ? '' : 'none';
    cv2.style.cursor = st.style === 'data' ? 'crosshair' : 'grab';
    hintEl.style.display = st.style === 'data' ? '' : 'none';
    if (st.style !== 'data') infoEl.style.display = 'none';
    needDraw = true;
  }
  const baseKey = () => (st.style === 'old' ? 'old' : st.style === 'aerial' ? 'aerial' + si() : 'data_' + st.layer + '_' + si());
  function ensureStyle() {
    if (!D) return;
    const key = baseKey();
    if (st.style === 'old' && !cache.old) cache.old = bakeOld();
    else if (st.style === 'aerial' && !cache[key]) {
      if (!TX) TX = makeTextures(D.seed);
      const cv = Lab.canvas(Math.round(GW * k), Math.round(GH * k));
      const g = renderAerialGen(D, S.appearance(D, si()), cv, 0, 0, GW, GH, false);
      while (!g.next().done);
      cache[key] = cv;
    } else if (st.style === 'data' && !cache[key]) cache[key] = dataImage(D, st.layer, si());
    else if (st.style === 'hex' && voxDirty) buildHex();
  }

  /* ======================= sliced jobs + viewport detail re-simulation ======================= */
  let job = null, detTimer = 0, det = null, detStatus = '';
  function runJob(budget) {
    if (!job) return;
    const t0 = performance.now();
    try {
      while (performance.now() - t0 < budget) {
        const r = job.next();
        if (r.done) { job = null; break; }
      }
    } catch (err) { console.error(err); job = null; }
    needDraw = true;
  }
  function cancelDetail() { clearTimeout(detTimer); job = null; det = null; detStatus = ''; }
  function scheduleDetail(delay) {
    clearTimeout(detTimer);
    if (st.style === 'hex') return;
    detTimer = setTimeout(startDetail, delay === undefined ? 260 : delay);
  }
  // the region the screen shows, with a margin, on a fine grid of roughly constant size (cost ∝ screen, not zoom)
  function wantedRegion() {
    if (!D || view.z < 1.5) return null;
    const vw = GW / view.z, vh = GH / view.z, mx = vw * 0.12, my = vh * 0.12;
    const rx0 = clamp(view.x * GW - mx, 0, GW), ry0 = clamp(view.y * GH - my, 0, GH);
    const rx1 = clamp(view.x * GW + vw + mx, 0, GW), ry1 = clamp(view.y * GH + vh + my, 0, GH);
    const fw = Math.round(clamp((rx1 - rx0) * view.z * 1.15, 64, 470));
    const fh = Math.max(8, Math.round((fw * (ry1 - ry0)) / (rx1 - rx0)));
    return { rx0, ry0, rw: rx1 - rx0, rh: ry1 - ry0, fw, fh, z: view.z };
  }
  const covers = (d, r) => d && d.z >= r.z * 0.85 && d.z <= r.z * 1.6 && d.rx0 <= r.rx0 + 0.5 && d.ry0 <= r.ry0 + 0.5 && d.rx0 + d.rw >= r.rx0 + r.rw - 0.5 && d.ry0 + d.rh >= r.ry0 + r.rh - 0.5;
  function startDetail() {
    if (!D || st.style === 'hex') return;
    if (!cache[baseKey()]) { scheduleDetail(150); return; } // base bake still pending (Lab.busy)
    const r = wantedRegion();
    if (!r) { if (det) { det = null; needDraw = true; } job = null; detStatus = ''; return; }
    const reuse = det && covers(det, { ...r, rx0: view.x * GW, ry0: view.y * GH, rw: GW / view.z, rh: GH / view.z });
    const key = baseKey();
    if (reuse && det.imgs[key] && det.imgs[key].done) return;
    job = (function* () {
      if (!reuse) {
        const nd = { ...r, FS: null, imgs: {}, app: {} };
        detStatus = 'SIMULATING';
        nd.FS = yield* S.detailGen(D, r.rx0, r.ry0, r.rw, r.rh, r.fw, r.fh);
        det = nd;
      }
      yield* bakeDetail(det, key);
      detStatus = '';
    })();
  }
  function* bakeDetail(d, key) {
    const FS = d.FS;
    detStatus = 'BAKING';
    if (key.startsWith('data_')) {
      d.imgs[key] = { cv: dataImage(FS, st.layer, si()), done: true };
      return;
    }
    // output covers the region at about screen resolution (capped)
    const pxPerCell = (rect.w * dpr * view.z) / GW;
    const q = Math.min(1, 1700 / (rect.w * dpr));
    const ow = Math.max(16, Math.round(d.rw * pxPerCell * q)), oh = Math.max(16, Math.round(d.rh * pxPerCell * q));
    const cv = Lab.canvas(ow, oh);
    const rec = { cv, done: false };
    d.imgs[key] = rec;
    if (key === 'old') {
      yield* oldDetail(d, cv);
    } else {
      if (!d.app[si()]) d.app[si()] = S.appearance(FS, si());
      yield;
      if (!TX) TX = makeTextures(D.seed);
      yield* renderAerialGen(FS, d.app[si()], cv, d.rx0, d.ry0, d.rw, d.rh, true);
    }
    rec.done = true;
  }
  // draw a baked image covering base region (rx0, ry0, rw, rh) through the current view
  function blitRegion(img, rx0, ry0, rw, rh) {
    const sx = rect.x + (rx0 / GW - view.x) * view.z * rect.w, sy = rect.y + (ry0 / GH - view.y) * view.z * rect.h;
    const sw = (rw / GW) * view.z * rect.w, sh = (rh / GH) * view.z * rect.h;
    c2.save();
    c2.beginPath();
    c2.rect(rect.x * dpr, rect.y * dpr, rect.w * dpr, rect.h * dpr);
    c2.clip();
    c2.drawImage(img, sx * dpr, sy * dpr, sw * dpr, sh * dpr);
    c2.restore();
  }
  function blitView(img) {
    const sw = img.width / view.z, sh = img.height / view.z;
    c2.drawImage(img, view.x * img.width, view.y * img.height, sw, sh, rect.x * dpr, rect.y * dpr, rect.w * dpr, rect.h * dpr);
  }

  /* ======================= 2D frame composition ======================= */
  function draw2D(target) {
    const key = baseKey();
    const base = cache[key];
    if (!base) return;
    needDraw = false;
    const c = target || c2;
    const prev = c2;
    c2 = c;
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (st.style === 'old') {
      const g = c.createRadialGradient(cv2.width / 2, cv2.height / 2, 0, cv2.width / 2, cv2.height / 2, Math.hypot(cv2.width, cv2.height) / 2);
      g.addColorStop(0, '#2a1d14');
      g.addColorStop(1, '#0d0906');
      c.fillStyle = g;
    } else c.fillStyle = st.style === 'data' ? '#0a0e14' : '#07090c';
    c.fillRect(0, 0, cv2.width, cv2.height);
    if (st.style === 'old') {
      c.shadowColor = 'rgba(0,0,0,0.6)'; c.shadowBlur = 24 * dpr; c.shadowOffsetY = 6 * dpr;
      c.fillStyle = '#000';
      c.fillRect(rect.x * dpr, rect.y * dpr, rect.w * dpr, rect.h * dpr);
      c.shadowColor = 'transparent';
    }
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    blitView(base);
    const dimg = det && det.imgs[key];
    if (dimg) blitRegion(dimg.cv, det.rx0, det.ry0, det.rw, det.rh);
    const FS = det && det.FS && dimg ? det.FS : D;
    if (st.style === 'data') dataOverlay(FS);
    if (st.style === 'aerial') tacticalHud();
    if (!target) drawPlaces();
    if (st.style === 'data' && !target) drawLegend();
    if (!target) scaleBadge();
    c.strokeStyle = st.style === 'old' ? 'rgba(0,0,0,0)' : 'rgba(240,236,224,0.25)';
    c.lineWidth = 1;
    c.strokeRect(rect.x * dpr + 0.5, rect.y * dpr + 0.5, rect.w * dpr - 1, rect.h * dpr - 1);
    c2 = prev;
  }
  function scaleBadge() {
    const c = c2, f = 11 * dpr;
    c.font = `${f}px ui-monospace,Menlo,monospace`;
    const status = job ? (detStatus === 'SIMULATING' ? ' · 細密グリッド再計算中…' : ' · 再ベイク中…') : det && view.z >= 1.5 ? ` · 細密 ${(det.FS ? det.FS.cs * CELL_KM * 1000 : 0).toFixed(0)} m/格子` : '';
    const t = `縮尺 ${fmtScale()} · ×${view.z.toFixed(1)} · ${SJP[si()]}${status}`;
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
  function* renderAerialGen(FS, app, cv, rx0, ry0, rw, rh, isDetail) {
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
    const cities = D.cities, winter = si() === 3, autumn = si() === 2;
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
                const fxp = Math.floor(rx / 2.4), fyp = Math.floor(ry / 1.6);
                const fc = winter || autumn ? FIELDW[(hash2(fxp, fyp) * FIELDW.length) | 0] : FIELD[(hash2(fxp, fyp) * FIELD.length) | 0];
                const edge = Math.min(rx / 2.4 - fxp, ry / 1.6 - fyp) < 0.07 ? 0.78 : 1 + gr * 0.06;
                mc(fc[0] * edge, fc[1] * edge, fc[2] * edge, farm * 0.9);
              }
              const urb = smooth(0.3, 0.48, u);
              if (urb > 0.01) {
                const bx = rx / 0.8, by = ry / 1.08, fbx = bx - Math.floor(bx), fby = by - Math.floor(by);
                const hb = hash2(Math.floor(bx), Math.floor(by));
                let u0, u1, u2;
                if (fbx < 0.15 || fby < 0.13) { u0 = 146; u1 = 142; u2 = 134; }
                else if (hb < 0.06) { u0 = 70; u1 = 80; u2 = 56; }
                else {
                  const rf = ROOF[((hb * 97) | 0) % ROOF.length], sub = 0.8 + 0.32 * hash2(Math.floor(bx * 3), Math.floor(by * 3) + 7);
                  u0 = rf[0] * sub; u1 = rf[1] * sub; u2 = rf[2] * sub;
                }
                mc(u0, u1, u2, urb);
              }
            }
            // snow cover (seasonal snow line + perennial snow); conifer crowns poke through
            if (wS > 0.02) {
              const sn = smooth(0.3, 0.7, wS + m1 * 0.22 + gr * 0.04) * (1 - 0.45 * Math.min(1, wF) * (1 - cn));
              const v = 0.93 + gr * 0.06;
              mc(SNOW[0] * v, SNOW[1] * v, SNOW[2] * v, sn);
            }
            const beach = (1 - smooth(0.8 * bw, 1.7 * bw, bl(LDa) + m1 * 0.7 * bw)) * (1 - smooth(0.02, 0.06, h)) * (1 - wS);
            if (beach > 0) { const v = 1 + gr * 0.05; mc(SAND[0] * v, SAND[1] * v, SAND[2] * v, beach); }
            // relief shading: macro gradient + micro bump from the detail textures
            const bump = 0.8 + wR * 3.2;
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
            col[0] = LAKE[0]; col[1] = LAKE[1]; col[2] = LAKE[2];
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
      if (isDetail) yield;
    }
    // water courses: main rivers (base), plus tributaries resolved on the detail grid; roads
    const pc = MW / rw, X = (x) => (x + 0.5 - rx0) * pc, Y = (y) => (y + 0.5 - ry0) * pc;
    c.lineCap = c.lineJoin = 'round';
    const Tw = D.Ts[3], cold = (x, y) => si() === 3 && S.samp(Tw, GW, GH, x, y) < -2;
    const lw = (f) => (0.2 + Math.sqrt(Math.min(f, 40)) * 0.17) * Math.min(pc, 7) * 0.5 + (isDetail ? 0.4 : 0);
    for (const pass of [0, 1]) {
      for (const r of D.rivers) {
        for (let i = 1; i < r.length; i++) {
          const ax = X(r[i - 1][0]), ay = Y(r[i - 1][1]), bx = X(r[i][0]), by = Y(r[i][1]);
          if (isDetail && (Math.max(ax, bx) < -20 || Math.min(ax, bx) > MW + 20 || Math.max(ay, by) < -20 || Math.min(ay, by) > MH + 20)) continue;
          const w = lw(r[i][2]);
          c.strokeStyle = pass ? (cold(r[i][0], r[i][1]) ? 'rgb(170,190,202)' : 'rgb(14,26,32)') : 'rgba(24,28,18,0.6)';
          c.lineWidth = pass ? w : w * 2.6;
          c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.stroke();
        }
      }
    }
    if (FS.streams) {
      for (const r of FS.streams) {
        c.beginPath();
        for (let i = 0; i < r.length; i++) i ? c.lineTo(X(r[i][0]), Y(r[i][1])) : c.moveTo(X(r[i][0]), Y(r[i][1]));
        const f = r[r.length - 1][2];
        c.strokeStyle = cold(r[0][0], r[0][1]) ? 'rgba(170,190,202,0.8)' : 'rgba(16,30,36,0.85)';
        c.lineWidth = 0.6 + Math.min(2.2, Math.log(1 + f) * 0.55);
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
    const kmPx = (rect.w * view.z) / (GW * CELL_KM); // CSS px per km
    let step = 1;
    for (const v of [0.5, 1, 2, 5, 10, 20, 50, 100]) { step = v; if (v * kmPx >= 70) break; }
    const x0 = Math.ceil((view.x * GW * CELL_KM) / step) * step, y0 = Math.ceil((view.y * GH * CELL_KM) / step) * step;
    const sx = (km) => (rect.x + (km / (GW * CELL_KM) - view.x) * view.z * rect.w) * dpr;
    const sy = (km) => (rect.y + (km / (GH * CELL_KM) - view.y) * view.z * rect.h) * dpr;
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
    for (let km = x0; sx(km) < X + Wd; km += step) c.fillText(`${km}`, sx(km) + 3 * s, Y + 30 * s);
    for (let km = y0; sy(km) < Y + Hd; km += step) c.fillText(`${km}`, X + 4 * s, sy(km) + 3 * s);
    c.textBaseline = 'alphabetic';
    c.fillText(`SAT-TAC // ORTHO // SEASON ${['SPRING', 'SUMMER', 'AUTUMN', 'WINTER', 'ANNUAL MEAN'][si()]} // LAT ${D.phiC.toFixed(1)}N // GRID ${step} KM // ${D.seed.toString(16).toUpperCase().padStart(8, '0')}`, X + 12 * s, Y + Hd - 10 * s);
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
  function bakeOld() {
    const MW = Math.round(GW * k), MH = Math.round(GH * k);
    const s = k / 3; // line scale relative to a "3px per cell" reference
    const pc = Lab.paper(MW, MH, D.seed, 'map', Math.max(1, s));
    const c = pc.getContext('2d');
    const nz = Lab.Noise(D.seed + 5);
    const rng = Lab.RNG(D.seed + 9);
    const P = (gx, gy) => [(gx + 0.5) * k, (gy + 0.5) * k];
    const wob = (x, y, a) => [x + nz.n2(x * 0.04, y * 0.04) * a, y + nz.n2(y * 0.04 + 9, x * 0.04) * a];
    const INK = [58, 38, 24], RED = [150, 52, 32];
    const pathPoly = (pts, closed, a) => {
      c.beginPath();
      for (let i = 0; i < pts.length; i += 2) {
        const [x, y] = wob((pts[i] + 0.5) * k, (pts[i + 1] + 0.5) * k, a);
        i ? c.lineTo(x, y) : c.moveTo(x, y);
      }
      if (closed) c.closePath();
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
      c.drawImage(f, 0, 0, MW, MH);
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
        const a = (i / 32) * Math.PI * 2, L = Math.hypot(MW, MH);
        l.strokeStyle = css(i % 4 === 0 ? INK : i % 2 ? [70, 110, 80] : RED, i % 4 === 0 ? 0.32 : 0.22);
        l.lineWidth = (i % 4 === 0 ? 0.9 : 0.6) * s;
        l.beginPath();
        l.moveTo(rx, ry);
        l.lineTo(rx + Math.cos(a) * L, ry + Math.sin(a) * L);
        l.stroke();
      }
      const m = Lab.canvas(GW, GH), mc = m.getContext('2d'), mi = mc.createImageData(GW, GH);
      for (let i = 0; i < N; i++) mi.data[i * 4 + 3] = D.H[i] > -0.02 ? 255 : 0;
      mc.putImageData(mi, 0, 0);
      l.globalCompositeOperation = 'destination-out';
      l.drawImage(m, 0, 0, MW, MH);
      c.save();
      c.globalCompositeOperation = 'multiply';
      c.drawImage(lc, 0, 0);
      c.restore();
    }

    c.lineCap = c.lineJoin = 'round';
    c.globalCompositeOperation = 'multiply';
    // --- coastal ripple lines (multiple offsets via water distance field)
    const levels = [1.4, 2.8, 4.4, 6.4, 9];
    levels.forEach((lv, li) => {
      c.strokeStyle = css(INK, 0.55 - li * 0.09);
      c.lineWidth = (0.8 - li * 0.08) * s;
      for (const pl of Lab.contours(D.WD, GW, GH, lv)) {
        if (pl.length < 8) continue;
        pathPoly(pl, false, 1.2 * s);
        c.stroke();
      }
    });
    // --- land contour lines (faint)
    c.strokeStyle = css([120, 80, 40], 0.28);
    c.lineWidth = 0.5 * s;
    for (let lv = 0.15; lv < 1; lv += 0.15)
      for (const pl of Lab.contours(D.H, GW, GH, lv)) {
        if (pl.length < 6) continue;
        pathPoly(pl, false, 0.8 * s);
        c.stroke();
      }
    // --- hachures: short downhill strokes walked along many contour levels; shadow side heavier (light from NW)
    const hl = new Path2D(), hd = new Path2D();
    for (let lv = 0.04; lv < 0.95; lv += 0.032) {
      for (const pl of Lab.contours(D.H, GW, GH, lv)) {
        let acc = 0;
        for (let i = 2; i < pl.length; i += 2) {
          const dx = pl[i] - pl[i - 2], dy = pl[i + 1] - pl[i - 1];
          acc += Math.hypot(dx, dy);
          if (acc < 0.85) continue;
          acc = 0;
          const x = pl[i], y = pl[i + 1];
          const gx = bilerp(D.GX, GW, GH, x, y), gy = bilerp(D.GY, GW, GH, x, y), m = Math.hypot(gx, gy);
          if (m < 0.006) continue;
          const len = Math.min(0.032 / m, 2.4) * 0.92;
          const ux = -gx / m, uy = -gy / m;
          const shadow = ux * 0.707 + uy * 0.707 > 0;
          const p = shadow ? hd : hl;
          const [ax, ay] = wob((x + 0.5) * k, (y + 0.5) * k, 0.4 * s);
          p.moveTo(ax, ay);
          p.lineTo(ax + ux * len * k, ay + uy * len * k);
        }
      }
    }
    c.strokeStyle = css(INK, 0.38);
    c.lineWidth = 0.45 * s;
    c.stroke(hl);
    c.strokeStyle = css(INK, 0.62);
    c.lineWidth = 0.8 * s;
    c.stroke(hd);
    // --- forests: small tree marks
    c.globalCompositeOperation = 'source-over';
    const trees = [];
    for (let y = 2; y < GH - 2; y += 3.2)
      for (let x = 2; x < GW - 2; x += 3.2) {
        const jx = x + rng.range(-1.2, 1.2), jy = y + rng.range(-1.2, 1.2);
        const i = (jy | 0) * GW + (jx | 0);
        if (!D.land[i] || D.H[i] < 0.03 || D.H[i] > 0.42 || !(D.bio[i] === B.TAIGA || D.bio[i] === B.TEMPERATE || D.bio[i] === B.RAINFOREST) || D.U[i] > 0.1 || D.SL[i] > 0.02 || rng() < 0.35) continue;
        trees.push([jx, jy]);
      }
    trees.sort((a, b) => a[1] - b[1]);
    for (const [x, y] of trees) {
      const [px, py] = P(x, y), r = 1.15 * k * 0.55;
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
    // --- molehill mountain icons at high ground
    const peaks = [];
    for (let y = 4; y < GH - 4; y += 7)
      for (let x = 4; x < GW - 4; x += 7) {
        const jx = x + rng.range(-2.5, 2.5), jy = y + rng.range(-2.5, 2.5);
        const h = bilerp(D.H, GW, GH, jx, jy);
        if (h > 0.5 && rng() < 0.85) peaks.push([jx, jy, h]);
      }
    peaks.sort((a, b) => a[1] - b[1]);
    for (const [x, y, h] of peaks) {
      const [px, py] = P(x, y + 2);
      const sz = (3 + h * 5) * k * 0.55, pk = px + rng.range(-0.25, 0.25) * sz;
      c.beginPath();
      c.moveTo(px - sz, py);
      c.quadraticCurveTo(px - sz * 0.35, py - sz * 0.55, pk, py - sz * 1.15);
      c.quadraticCurveTo(px + sz * 0.4, py - sz * 0.5, px + sz, py);
      c.closePath();
      c.fillStyle = 'rgba(226,206,164,0.94)';
      c.fill();
      c.globalCompositeOperation = 'multiply';
      c.strokeStyle = css(INK, 0.85);
      c.lineWidth = 0.9 * s;
      c.beginPath();
      c.moveTo(px - sz, py);
      c.quadraticCurveTo(px - sz * 0.35, py - sz * 0.55, pk, py - sz * 1.15);
      c.quadraticCurveTo(px + sz * 0.4, py - sz * 0.5, px + sz, py);
      c.stroke();
      c.lineWidth = 0.55 * s;
      c.beginPath();
      const nH = Math.max(3, Math.round(sz / (1.6 * s)));
      for (let i = 1; i < nH; i++) {
        const t = i / nH;
        const tx = pk + (px + sz - pk) * t, ty = py - sz * 1.15 + (sz * 1.15) * t * t * 0.9 + sz * 0.06;
        c.moveTo(tx, ty);
        c.lineTo(tx - sz * 0.22 * (1 - t * 0.4), Math.min(py, ty + sz * 0.5));
      }
      c.stroke();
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
        if (D.WET[i] < 0.35 || D.H[i] <= 0 || rng() > D.WET[i]) continue;
        const [px, py] = P(x, y), w = 1.6 * s;
        c.moveTo(px - w, py); c.lineTo(px + w, py);
        for (const dx of [-0.6, 0, 0.6]) { c.moveTo(px + dx * w, py); c.lineTo(px + dx * w * 1.5, py - w * (dx ? 0.9 : 1.3)); }
      }
    c.stroke();
    // --- desert stipple (sand) from the simulated biomes
    c.fillStyle = css([120, 84, 40], 0.5);
    for (let y = 1; y < GH - 1; y += 1.6)
      for (let x = 1 + ((y * 1.3) % 1.6); x < GW - 1; x += 1.9) {
        const i = (y | 0) * GW + (x | 0);
        if (D.bio[i] !== B.DESERT || rng() > 0.55) continue;
        const [px, py] = P(x + rng.range(-0.5, 0.5), y + rng.range(-0.5, 0.5));
        c.fillRect(px, py, 0.9 * s, 0.9 * s);
      }
    // --- rivers (thicken downstream)
    c.lineCap = 'round';
    for (const pts of D.rivers) {
      for (let i = 1; i < pts.length; i++) {
        c.strokeStyle = css([60, 70, 90], 0.75);
        c.lineWidth = (0.35 + Math.sqrt(Math.min(pts[i][2], 40)) * 0.34) * s;
        const [ax, ay] = wob((pts[i - 1][0] + 0.5) * k, (pts[i - 1][1] + 0.5) * k, 1.2 * s);
        const [bx, by] = wob((pts[i][0] + 0.5) * k, (pts[i][1] + 0.5) * k, 1.2 * s);
        c.beginPath();
        c.moveTo(ax, ay);
        c.lineTo(bx, by);
        c.stroke();
      }
    }
    // --- coastline (bold)
    c.strokeStyle = css([40, 26, 16], 0.95);
    c.lineWidth = 1.5 * s;
    for (const pl of Lab.contours(D.H, GW, GH, 0)) {
      pathPoly(pl, false, 1.1 * s);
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
      drawShip(c, ...P(m[0], m[1] - 2.2), Math.sign(m2[0] - m[0]) || 1, 3.2 * k * 0.6, INK, s);
    }
    const serif = '"Palatino Linotype","Book Antiqua",Palatino,Georgia,"Times New Roman",serif';
    c.globalCompositeOperation = 'source-over';
    drawRose(c, ...P(rose.x, rose.y), rose.r * k, INK, RED, s, serif);
    drawCartouche(c, MW, MH, s, INK, RED, serif, rng, rose);
    drawFrame(c, MW, MH, s, INK);
    return pc;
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


  // zoomed antique map: the base engraving enlarged, then re-inked with contours and streams of the fine grid
  function* oldDetail(d, cv) {
    const c = cv.getContext('2d'), FS = d.FS, MW = cv.width, MH = cv.height;
    const base = cache.old;
    c.imageSmoothingQuality = 'high';
    c.drawImage(base, (d.rx0 / GW) * base.width, (d.ry0 / GH) * base.height, (d.rw / GW) * base.width, (d.rh / GH) * base.height, 0, 0, MW, MH);
    yield;
    const pc = MW / FS.w, s = Math.max(1, dpr * 0.8);
    const P = (x, y) => [(x + 0.5) * pc, (y + 0.5) * pc];
    c.lineCap = c.lineJoin = 'round';
    c.globalCompositeOperation = 'multiply';
    const step = view.z >= 8 ? 0.005 : view.z >= 3 ? 0.0125 : 0.025; // 20 / 50 / 100 m
    let n = 0;
    for (let lv = step; lv < 1; lv += step, n++) {
      const major = Math.round(lv / step) % 5 === 0;
      c.strokeStyle = css([110, 70, 36], major ? 0.42 : 0.2);
      c.lineWidth = (major ? 0.9 : 0.5) * s;
      c.beginPath();
      for (const pl of Lab.contours(FS.H, FS.w, FS.h, lv)) {
        if (pl.length < 8) continue;
        for (let i = 0; i < pl.length; i += 2) { const [x, y] = P(pl[i], pl[i + 1]); i ? c.lineTo(x, y) : c.moveTo(x, y); }
      }
      c.stroke();
      if (n % 6 === 5) yield;
    }
    // fine coastline
    c.strokeStyle = css([40, 26, 16], 0.7);
    c.lineWidth = 1.1 * s;
    c.beginPath();
    for (const pl of Lab.contours(FS.H, FS.w, FS.h, 0)) for (let i = 0; i < pl.length; i += 2) { const [x, y] = P(pl[i], pl[i + 1]); i ? c.lineTo(x, y) : c.moveTo(x, y); }
    c.stroke();
    // tributaries in ink
    const X = (x) => (x + 0.5 - d.rx0) * (MW / d.rw), Y = (y) => (y + 0.5 - d.ry0) * (MW / d.rw);
    c.strokeStyle = css([60, 70, 90], 0.7);
    for (const r of FS.streams) {
      c.lineWidth = (0.4 + Math.min(1.6, Math.log(1 + r[r.length - 1][2]) * 0.4)) * s;
      c.beginPath();
      r.forEach(([x, y], i) => (i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y))));
      c.stroke();
    }
    c.globalCompositeOperation = 'source-over';
  }

  /* ======================= DATA MODE — climate maps, airflow, place-name editor ======================= */
  const RAMP = {
    temp: [[-30, [58, 20, 120]], [-15, [44, 84, 190]], [-5, [70, 150, 220]], [0, [150, 210, 236]], [6, [226, 240, 220]], [12, [250, 226, 140]], [18, [248, 170, 80]], [24, [228, 96, 52]], [32, [176, 30, 40]], [40, [110, 10, 40]]],
    precip: [[0, [120, 70, 22]], [150, [168, 116, 54]], [400, [214, 186, 124]], [800, [214, 230, 196]], [1300, [132, 196, 222]], [2200, [56, 128, 204]], [3500, [28, 58, 150]], [5000, [30, 20, 96]]],
    ai: [[0, [128, 40, 24]], [0.05, [170, 72, 34]], [0.2, [220, 140, 64]], [0.5, [238, 206, 120]], [0.65, [196, 222, 140]], [1, [112, 190, 120]], [1.5, [50, 150, 120]], [3, [20, 96, 110]]],
    wind: [[0, [30, 40, 150]], [2, [40, 120, 220]], [4, [60, 200, 226]], [6, [70, 196, 96]], [8, [236, 222, 64]], [11, [236, 130, 40]], [14, [214, 40, 40]], [18, [150, 30, 170]]],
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
  const seasonAI = (FS, s, i) => (s < 4 ? (FS.Ps[s][i] + FS.S[i] / 4) / Math.max(S.petS(FS.Ts[s][i]), 0.5) : FS.AI[i]);
  // one pixel per field-set cell; hill-shaded so relief stays readable under the colour map
  function dataImage(FS, layer, s) {
    const w = FS.w, h = FS.h, cv = Lab.canvas(w, h), c = cv.getContext('2d'), img = c.createImageData(w, h), d = img.data;
    const col = [0, 0, 0], cs = FS.cs || 1, pScale = s < 4 ? 0.25 : 1;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x, land = FS.H[i] > 0, lake = FS.lakeF[i] > 0.5;
        if (layer === 'temp') ramp(RAMP.temp, s < 4 ? FS.Ts[s][i] : FS.Tann[i], col);
        else if (layer === 'precip') ramp(RAMP.precip, (s < 4 ? FS.Ps[s][i] : FS.Pann[i]) / pScale, col);
        else if (layer === 'ai') { if (land) ramp(RAMP.ai, seasonAI(FS, s, i), col); else { col[0] = 14; col[1] = 28; col[2] = 48; } }
        else if (layer === 'biome') { const b = BIOMES[FS.bio[i]].col; col[0] = b[0]; col[1] = b[1]; col[2] = b[2]; }
        else {
          const [u, v] = S.windAt(D, s, FS.x0 + (x + 0.5) * cs - 0.5, FS.y0 + (y + 0.5) * cs - 0.5);
          ramp(RAMP.wind, Math.hypot(u, v), col);
        }
        let sh = 1;
        if (land && !lake) sh = clamp(1 - (FS.GX[i] + FS.GY[i]) * 9, 0.7, 1.25);
        else if (layer !== 'biome' && layer !== 'ai') sh = 0.82;
        const o = i * 4;
        d[o] = col[0] * sh; d[o + 1] = col[1] * sh; d[o + 2] = col[2] * sh; d[o + 3] = 255;
      }
    c.putImageData(img, 0, 0);
    return cv;
  }
  // vector overlays in screen space: coastline, rivers, aridity-class isolines
  function fsLines(FS, key, fn) {
    if (!FS._lines) FS._lines = {};
    if (!FS._lines[key]) FS._lines[key] = fn();
    return FS._lines[key];
  }
  function strokeFsLines(FS, lines) {
    const cs = FS.cs || 1;
    c2.beginPath();
    for (const pl of lines) {
      for (let i = 0; i < pl.length; i += 2) {
        const [x, y] = toScr(FS.x0 + (pl[i] + 0.5) * cs - 0.5, FS.y0 + (pl[i + 1] + 0.5) * cs - 0.5);
        i ? c2.lineTo(x * dpr, y * dpr) : c2.moveTo(x * dpr, y * dpr);
      }
    }
    c2.stroke();
  }
  function dataOverlay(FS) {
    const c = c2;
    c.save();
    c.beginPath(); c.rect(rect.x * dpr, rect.y * dpr, rect.w * dpr, rect.h * dpr); c.clip();
    c.lineJoin = c.lineCap = 'round';
    const layer = st.layer;
    if (layer === 'ai' || layer === 'biome') {
      const lines = fsLines(FS, 'ai', () => {
        const a = Float32Array.from(FS.AI, (v, i) => (FS.H[i] > 0 ? Math.min(v, 5) : 5));
        return { arid: Lab.contours(a, FS.w, FS.h, 0.2), semi: Lab.contours(a, FS.w, FS.h, 0.5), humid: Lab.contours(a, FS.w, FS.h, 0.65) };
      });
      c.lineWidth = 1.2 * dpr;
      c.setLineDash([5 * dpr, 4 * dpr]);
      c.strokeStyle = 'rgba(80,30,10,0.7)'; strokeFsLines(FS, lines.arid);
      c.strokeStyle = 'rgba(120,80,20,0.55)'; strokeFsLines(FS, lines.semi);
      c.setLineDash([2 * dpr, 4 * dpr]);
      c.strokeStyle = 'rgba(20,80,60,0.6)'; strokeFsLines(FS, lines.humid);
      c.setLineDash([]);
    }
    if (layer !== 'wind' && layer !== 'temp') {
      c.strokeStyle = layer === 'precip' ? 'rgba(10,30,90,0.75)' : 'rgba(30,90,170,0.85)';
      for (const r of D.rivers) {
        c.lineWidth = (0.5 + Math.sqrt(Math.min(r[r.length - 1][2], 40)) * 0.25) * dpr * Math.min(2, Math.sqrt(view.z));
        c.beginPath();
        r.forEach(([x, y], i) => { const [sx, sy] = toScr(x, y); i ? c.lineTo(sx * dpr, sy * dpr) : c.moveTo(sx * dpr, sy * dpr); });
        c.stroke();
      }
      if (FS.streams) {
        c.lineWidth = 0.8 * dpr;
        for (const r of FS.streams) {
          c.beginPath();
          r.forEach(([x, y], i) => { const [sx, sy] = toScr(x, y); i ? c.lineTo(sx * dpr, sy * dpr) : c.moveTo(sx * dpr, sy * dpr); });
          c.stroke();
        }
      }
    }
    c.strokeStyle = layer === 'wind' ? 'rgba(255,255,255,0.55)' : 'rgba(10,14,20,0.7)';
    c.lineWidth = 1.1 * dpr;
    strokeFsLines(FS, fsLines(FS, 'coast', () => Lab.contours(FS.H, FS.w, FS.h, 0)));
    c.restore();
  }
  const LEG = {
    temp: { title: '気温', unit: '°C', ticks: [-20, -10, 0, 10, 20, 30] },
    precip: { title: '降水量', unit: 'mm', ticks: [0, 400, 800, 1300, 2200, 3500] },
    ai: { title: '乾燥指数 AI = (P+S)/PET', unit: '', ticks: [0.05, 0.2, 0.5, 0.65, 1, 1.5, 3] },
    wind: { title: '風速（白線＝気流の流線）', unit: 'm/s', ticks: [0, 4, 8, 12, 16] },
  };
  function drawLegend() {
    const c = c2, s = dpr, layer = st.layer, sx = (rect.x + 12) * s;
    c.save();
    c.font = `${11 * s}px system-ui,"Hiragino Sans","Noto Sans JP",sans-serif`;
    if (layer === 'biome') {
      const items = BIOMES.slice(0, 12), colW = 168 * s, rowH = 15 * s, rows = Math.ceil(items.length / 2);
      const bw = colW * 2 + 16 * s, bh = rows * rowH + 46 * s, by = (rect.y + rect.h - 12) * s - bh;
      c.fillStyle = 'rgba(8,12,18,0.78)';
      c.fillRect(sx, by, bw, bh);
      c.fillStyle = '#e8eef4';
      c.fillText('バイオーム区分（T・AI・ΔT・傾斜から連続判定）', sx + 8 * s, by + 16 * s);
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
    const L = LEG[layer], stops = RAMP[layer], seasonal = st.season !== 'annual';
    const bw = 300 * s, bh = 58 * s, by = (rect.y + rect.h - 12) * s - bh, gx = sx + 10 * s, gw = bw - 20 * s, gy = by + 24 * s;
    c.fillStyle = 'rgba(8,12,18,0.78)';
    c.fillRect(sx, by, bw, bh);
    let unit = L.unit;
    if (layer === 'precip') unit = seasonal ? 'mm / 季（3か月）' : 'mm / 年';
    c.fillStyle = '#e8eef4';
    c.fillText(`${L.title}　${SJP[si()]}${unit ? '　[' + unit + ']' : ''}`, sx + 8 * s, by + 16 * s);
    const vmin = stops[0][0], vmax = stops[stops.length - 1][0];
    // ai uses a log-like axis so the UNEP classes are readable
    const pos = layer === 'ai' ? (v) => Math.log(1 + v * 12) / Math.log(1 + vmax * 12) : (v) => (v - vmin) / (vmax - vmin);
    const g = c.createLinearGradient(gx, 0, gx + gw, 0);
    for (const [v, col] of stops) g.addColorStop(clamp(pos(v), 0, 1), css(col));
    c.fillStyle = g;
    c.fillRect(gx, gy, gw, 10 * s);
    c.fillStyle = 'rgba(232,238,244,0.85)';
    c.font = `${10 * s}px ui-monospace,Menlo,monospace`;
    c.textAlign = 'center';
    const sc = layer === 'precip' && seasonal ? 0.25 : 1;
    for (const t of L.ticks) {
      const x = gx + pos(t) * gw;
      c.fillRect(x - 0.5 * s, gy + 10 * s, 1 * s, 4 * s);
      c.fillText(String(Math.round(t * sc * 100) / 100), x, gy + 24 * s);
    }
    if (layer === 'ai') {
      c.textAlign = 'left';
      c.fillStyle = 'rgba(232,238,244,0.6)';
    }
    c.restore();
  }

  // ---- airflow: white streak particles advected through the seasonal wind field (only animated layer)
  let particles = null, trail = null, trailCtx = null, scr = null, trailClear = true;
  function drawWind(dt) {
    if (!cache[baseKey()]) return;
    if (!scr || scr.width !== cv2.width || scr.height !== cv2.height) {
      scr = Lab.canvas(cv2.width, cv2.height);
      trail = Lab.canvas(cv2.width, cv2.height);
      trailCtx = trail.getContext('2d');
      needDraw = true;
      trailClear = true;
    }
    if (needDraw) draw2D(scr.getContext('2d'));
    if (trailClear) { trailCtx.clearRect(0, 0, trail.width, trail.height); trailClear = false; }
    const n = Math.round(clamp((rect.w * rect.h) / 210, 900, 3600)), s = si();
    const spawn = (p) => {
      p.x = (view.x + Math.random() / view.z) * GW - 0.5;
      p.y = (view.y + Math.random() / view.z) * GH - 0.5;
      p.age = 0;
      p.life = 1.2 + Math.random() * 2.6;
    };
    if (!particles || particles.length !== n) {
      particles = [];
      for (let i = 0; i < n; i++) { const p = {}; spawn(p); p.age = Math.random() * p.life; particles.push(p); }
    }
    const t = trailCtx;
    t.globalCompositeOperation = 'destination-in';
    t.fillStyle = `rgba(0,0,0,${Math.pow(0.9, dt * 60).toFixed(3)})`;
    t.fillRect(0, 0, trail.width, trail.height);
    t.globalCompositeOperation = 'source-over';
    t.strokeStyle = 'rgba(255,255,255,0.88)';
    t.lineWidth = 1.15 * dpr;
    t.lineCap = 'round';
    t.beginPath();
    const sp = 2.6 / Math.pow(view.z, 0.75), x0 = view.x * GW - 0.5, y0 = view.y * GH - 0.5, vw = GW / view.z, vh = GH / view.z;
    for (const p of particles) {
      const [u, v] = S.windAt(D, s, p.x, p.y);
      const nx = p.x + u * sp * dt, ny = p.y + v * sp * dt;
      p.age += dt;
      if (p.age > p.life || nx < x0 || ny < y0 || nx > x0 + vw || ny > y0 + vh) { spawn(p); continue; }
      const [ax, ay] = toScr(p.x, p.y), [bx, by] = toScr(nx, ny);
      t.moveTo(ax * dpr, ay * dpr);
      t.lineTo(bx * dpr, by * dpr);
      p.x = nx; p.y = ny;
    }
    t.stroke();
    c2.setTransform(1, 0, 0, 1, 0, 0);
    c2.drawImage(scr, 0, 0);
    c2.drawImage(trail, 0, 0);
    drawPlaces();
    drawLegend();
    scaleBadge();
  }

  // ---- place names: one shared list drawn by every style (2D overlays + hex floating tags)
  const serif = '"Palatino Linotype","Book Antiqua",Palatino,Georgia,"Times New Roman",serif';
  const sans = 'system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif';
  const elevOf = (p) => Math.round(Math.max(0, S.samp(D.H, GW, GH, p.x, p.y)) * S.ZMAX);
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
      if (sty === 'aerial' && p.kind === 'peak') text = `${p.name}  ${elevOf(p)}m`;
      if (sty === 'data' && p.kind === 'peak') text = `▲ ${p.name} ${elevOf(p)}m`;
      if (sty === 'aerial' && !big) text = text.toUpperCase();
      const font = sty === 'old' ? `${big && p.kind === 'region' ? '' : 'italic '}${fs * s}px ${serif}` : sty === 'aerial' ? `${p.kind === 'capital' ? '600 ' : ''}${fs * s}px ${sans}` : `${fs * s}px ${sans}`;
      c.font = font;
      const sp = big ? fs * 0.32 * s : 0;
      const tw = c.measureText(text).width + sp * Math.max(0, [...text].length - 1);
      // marker
      if (!big) {
        if (sty === 'old') {
          c.strokeStyle = 'rgba(58,38,24,0.95)'; c.lineWidth = 0.9 * s;
          if (p.kind === 'peak') { c.beginPath(); c.moveTo(X, Y - 5 * s); c.lineTo(X + 4 * s, Y + 2 * s); c.lineTo(X - 4 * s, Y + 2 * s); c.closePath(); c.fillStyle = 'rgba(226,206,164,0.95)'; c.fill(); c.stroke(); }
          else {
            c.beginPath(); c.arc(X, Y, (p.kind === 'capital' ? 3.4 : 2.2) * s, 0, 6.2832); c.fillStyle = p.kind === 'capital' ? 'rgba(150,52,32,0.95)' : 'rgba(236,222,186,0.9)'; c.fill(); c.stroke();
            c.beginPath(); c.arc(X, Y, 0.8 * s, 0, 6.2832); c.fillStyle = 'rgba(58,38,24,1)'; c.fill();
          }
        } else if (sty === 'aerial') {
          c.strokeStyle = 'rgba(244,238,222,0.9)'; c.lineWidth = 0.9 * s;
          if (p.kind === 'peak') { c.beginPath(); c.moveTo(X, Y - 3.5 * s); c.lineTo(X + 3.2 * s, Y + 2 * s); c.lineTo(X - 3.2 * s, Y + 2 * s); c.closePath(); c.stroke(); }
          else {
            const z = (p.kind === 'capital' ? 4.5 : 3.2) * s;
            c.beginPath();
            for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { c.moveTo(X + dx * z, Y + dy * z * 0.4); c.lineTo(X + dx * z, Y + dy * z); c.lineTo(X + dx * z * 0.4, Y + dy * z); }
            c.stroke();
            c.fillStyle = 'rgba(244,238,222,0.95)'; c.fillRect(X - 0.8 * s, Y - 0.8 * s, 1.6 * s, 1.6 * s);
          }
        } else {
          c.fillStyle = p === selPlace ? '#5ff0ff' : '#ffffff';
          c.beginPath(); c.arc(X, Y, 3 * s, 0, 6.2832); c.fill();
          c.strokeStyle = 'rgba(0,0,0,0.7)'; c.lineWidth = 1 * s; c.stroke();
        }
      }
      const tx = big ? X - tw / 2 : X + 7 * s, ty = big ? Y + fs * 0.35 * s : Y + 4 * s;
      if (sty === 'data') {
        c.fillStyle = p === selPlace ? 'rgba(10,40,50,0.88)' : 'rgba(6,10,16,0.72)';
        c.fillRect(tx - 4 * s, ty - fs * s, tw + 8 * s, fs * s * 1.35);
        if (p === selPlace) { c.strokeStyle = '#5ff0ff'; c.lineWidth = 1 * s; c.strokeRect(tx - 4 * s, ty - fs * s, tw + 8 * s, fs * s * 1.35); }
      }
      const fill = sty === 'old' ? (big ? 'rgba(58,38,24,0.72)' : 'rgba(58,38,24,0.96)') : sty === 'aerial' ? (big ? 'rgba(222,214,190,0.62)' : 'rgba(240,234,218,0.94)') : '#f2f6fa';
      const halo = sty === 'old' ? 'rgba(236,220,182,0.78)' : null;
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
      <option value="town">町・都市</option><option value="capital">首都</option><option value="peak">山・峰</option><option value="region">地方・島</option><option value="sea">海・湾</option></select>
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
    hintEl.textContent = 'データモード：地図をクリック＝地名を追加／ラベルをクリック＝名称の編集・削除／ラベルをドラッグ＝位置調整（全スタイルに反映）';
    host.appendChild(hintEl);
  }
  function openEditor(p, sx, sy, gx, gy) {
    edit = { p, x: gx, y: gy };
    selPlace = p;
    const inp = editEl.querySelector('input'), sel = editEl.querySelector('select');
    editEl.querySelector('.et').textContent = p ? '地名を編集' : `新しい地名（標高 ${Math.round(Math.max(0, S.samp(D.H, GW, GH, gx, gy)) * S.ZMAX)} m）`;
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
  function hover(e) {
    if (st.style !== 'data' || !D || !inRect(e.clientX, e.clientY) || edit) { infoEl.style.display = 'none'; return; }
    cv2.style.cursor = hitPlace(e.clientX, e.clientY) ? 'move' : 'crosshair';
    const [x, y] = toCell(e.clientX, e.clientY);
    let FS = D, fx = x, fy = y;
    if (det && det.FS) {
      const F = det.FS, ux = (x + 0.5 - F.x0) / F.cs - 0.5, uy = (y + 0.5 - F.y0) / F.cs - 0.5;
      if (ux >= 0 && uy >= 0 && ux <= F.w - 1 && uy <= F.h - 1) { FS = F; fx = ux; fy = uy; }
    }
    const s = si(), sp = (a) => S.samp(a, FS.w, FS.h, fx, fy);
    const i = clamp(Math.round(fy), 0, FS.h - 1) * FS.w + clamp(Math.round(fx), 0, FS.w - 1);
    const z = Math.max(0, sp(FS.H)) * S.ZMAX, T = s < 4 ? sp(FS.Ts[s]) : sp(FS.Tann), P = s < 4 ? sp(FS.Ps[s]) : sp(FS.Pann);
    const [u, v] = S.windAt(D, s, x, y), wsp = Math.hypot(u, v);
    const from = (Math.atan2(-u, v) * 180) / Math.PI; // direction the wind blows FROM (north = up)
    const dir = DIRS[Math.round((((from % 360) + 360) % 360) / 22.5) % 16];
    const land = FS.H[i] > 0;
    infoEl.innerHTML = `<b>${land ? BIOMES[FS.bio[i]].name : FS.lakeF[i] > 0.5 ? '湖' : '海'}</b><br>標高 ${z.toFixed(0)} m・傾斜 ${S.slopeDeg(sp(FS.GX), sp(FS.GY)).toFixed(1)}°<br>気温 ${T.toFixed(1)} °C（${SJP[s]}）<br>降水量 ${P.toFixed(0)} mm/${s < 4 ? '季' : '年'}<br>${land ? `乾燥指数 AI ${seasonAI(FS, s, i).toFixed(2)}・土壌水分 S ${FS.S[i].toFixed(0)}<br>` : ''}風 ${dir}の風 ${wsp.toFixed(1)} m/s`;
    infoEl.style.display = '';
    infoEl.style.left = Math.min(e.clientX + 16, innerWidth - 230) + 'px';
    infoEl.style.top = Math.min(e.clientY + 16, innerHeight - 140) + 'px';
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
        bool lnd=type>1.5&&type<2.5,riv=type>2.5;
        vec3 base;
        if(type<0.5)base=vec3(0.15,0.19,0.235);
        else if(type<1.5)base=vec3(0.16,0.17,0.19);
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
    const NN = cols * rows, hv = new Float32Array(NN), px = new Float32Array(NN), pz = new Float32Array(NN);
    for (let c = 0; c < cols; c++)
      for (let r = 0; r < rows; r++) {
        const i = r * cols + c;
        px[i] = c * 1.5 * hexR;
        pz[i] = r * S3 * hexR + (c & 1 ? (S3 / 2) * hexR : 0);
        hv[i] = bilerp(D.H, GW, GH, (px[i] / totW) * GW - 0.5, (pz[i] / totH) * GH - 0.5);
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
    for (let i = 0; i < NN; i++) if (hv[i] <= 0) { dist[i] = 0; q.push(i); }
    for (let h = 0; h < q.length; h++) {
      const i = q[h];
      for (const j of nb(i % cols, (i / cols) | 0)) if (dist[j] < 0) { dist[j] = dist[i] + 1; q.push(j); }
    }
    const HT = new Float32Array(NN), TY = new Uint8Array(NN);
    for (let i = 0; i < NN; i++) {
      const h = hv[i];
      if (h <= 0) { TY[i] = 0; HT[i] = 0.16; }
      else if (dist[i] <= 2) { TY[i] = 1; HT[i] = 0.45 + Math.min(h, 0.2) * 2.5 + (dist[i] - 1) * 0.15; }
      else { TY[i] = 2; HT[i] = 1.0 + Math.pow(h, 1.1) * 22; }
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
      let lum = TY[i] === 2 ? Math.pow(clamp(hv[i] / 0.8, 0, 1), 0.8) : 0;
      if (TY[i] === 2) {
        // seasonal snow cover lights the prism tops up
        const gx = (px[i] / totW) * GW - 0.5, gy = (pz[i] / totH) * GH - 0.5;
        const T = si() < 4 ? S.samp(D.Ts[si()], GW, GH, gx, gy) : Math.max(D.Ts[1][clamp(Math.round(gy), 0, GH - 1) * GW + clamp(Math.round(gx), 0, GW - 1)] - 3, -99);
        if (T < -1) lum = Math.max(lum, 0.98);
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
    sysEl.innerHTML = `<b>TERRAIN ANALYSIS OS</b> &nbsp;v5.0<br>SECTOR ${D.seed.toString(16).toUpperCase().padStart(8, '0')} · HEX ${cols}×${rows}<br>ELEV MODEL UPLIFT+EROSION · LAT ${D.phiC.toFixed(1)}N<br>SEASON ${['SPRING', 'SUMMER', 'AUTUMN', 'WINTER', 'ANNUAL'][si()]} · SNOW CELLS MARKED<br>MMB / SHIFT+DRAG: PAN FOCUS`;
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
