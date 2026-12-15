/* EXPERIMENT 1 — 架空地図 ver 3.0 (Layer 6 renderer + UI).  Single source of truth: SIMULATION_SPEC_V3.md
   Reads the one-way Layer 0–4 DAG produced by map_sim.js (Lab.MapSim.generate → D, toContract → A) and never
   writes it back. Layer 6 renders it three ways that share one state (view, month, place names):
     航空写真  — per-pixel satellite composite of the simulated surface (soil / herb / crown layers, phenology,
                 snow, water, rivers at true width W/(m/px), braided reaches, deltas, estuaries, fog) with a
                 tactical grid; zooming re-resolves the visible window on a finer grid (detailGen, sliced);
     古地図    — engraved chart (Douglas–Peucker + Chaikin abstraction, on-demand hi-res redraw);
     3Dヘックス — WebGL instanced prisms + bloom, column height = water-surface elevation Hs (lakes at z_lake).
   UI: one DOM for every breakpoint (PC inspector / tablet & landscape drawer / phone bottom sheet), declarative
   registries for base layers, vector overlays, generation sections and tools (Layer 5 slots reserved). */
(function () {
  'use strict';
  const { clamp, smooth, lerp, css, bilerp, hash2 } = Lab;
  const S = Lab.MapSim, { GW, GH, N, CF, CW, CH, NC, STRIDE, B, BIOMES, MJP, MSEASON, WT, SOIL_JP, PFT_JP, BT_JP, TTYPE_JP } = S;
  const Wc = CW, Hc = CH;
  const MJ = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];
  const ZMAX = 32;
  const serif = '"Palatino Linotype","Book Antiqua",Palatino,Georgia,"Times New Roman",serif';
  const sans = 'system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif';
  const st = {
    style: 'aerial', month: 6, base: 'none', baseAlpha: 0.72, vec: {}, abstr: 0.25, relief: 1, seaDepth: true, seaClear: true, vres: 'mid', tags: true,
    terrains: ['island', 'archi', 'bay', 'coast', 'strait', 'continent'], dyn: 0.5, lat: 42, edit: false,
    pre: !(typeof navigator !== 'undefined' && navigator.connection && navigator.connection.saveData), play: false, panel: true, tab: 'view', ringMin: false, sheet: 'c', drawer: false, // pre: V3.4.2c next-seed prefetch (off with Save-Data)
  };
  const isAer = () => st.style === 'aerial', isOld = () => st.style === 'old', isHex = () => st.style === 'hex';
  const mi = () => st.month; // 0..11, 12 = annual
  // seasons follow the hemisphere of the map centre (φc < 0: January = summer, July = winter)
  const seasonIdx = (m) => (MSEASON[m] + ((D ? D.phiC : st.lat) < 0 ? 2 : 0)) % 4;
  const seasonOf = (m) => (m >= 12 ? '年' : ['春', '夏', '秋', '冬'][seasonIdx(m)]);
  // V3.4 (SPEC 10): the version shown at the end of the top-left status (2D and 3D, every screen size) and in the 3D HUD
  const APP_VER = 'v3.4.2c';
  const monthLabel = (m) => (m >= 12 ? '年平均' : `${MJ[m]} · ${seasonOf(m)}`);

  /* ---------------- declarative registries — Layer 5 entries reserved with enabled:false ---------------- */
  const BASE_LAYER_REGISTRY = [
    { id: 'none', label: 'なし', enabled: true, tip: '重畳なし（航空写真そのもの）。' },
    { id: 'elev', label: '標高・水深', enabled: true, tip: '−7000〜+7200 m の陰影段彩。白線＝海岸線 0 m、細線＝1000 m 毎の等高線・等深線と −200 m。湖は湖面標高からの水深を青緑で区別します。' },
    { id: 'tect', label: '地殻応力', enabled: true, tip: '応力 σ：圧縮（赤）／引張（青）、プレートごとの淡い色味。' },
    { id: 'soil', label: '土壌組成', enabled: true, tip: '肥沃土・砂礫・裸岩・火山性の4組成を色の加法混合で表示（明度＝肥沃度）。' },
    { id: 'temp', label: '気温', enabled: true, tip: '選択月（中央＝年平均）の気温。白破線＝0 °C 線（凍結線・雪線）、細線＝5 °C 毎。' },
    { id: 'prec', label: '降水量', enabled: true, tip: '選択月の降水量（年平均選択時は年合計）。茶破線は雨陰（周辺約40 km平均の60 %未満）。' },
    { id: 'sst', label: '海面水温', enabled: true, tip: '海域のみ：選択月の海面水温偏差 ΔT（暖流＝赤／寒流＝青）と沿岸湧昇域（シアンの斜線）。' },
    { id: 'biome', label: 'バイオーム', enabled: true, tip: '代表バイオームによる生態区分。破線は乾燥指数 AI 0.2 / 0.5 / 0.65 の境界。' },
    { id: 'habit', label: '居住適性', enabled: false }, // Layer 5 (reserved)
  ];
  const VECTOR_OVERLAY_REGISTRY = [
    { id: 'wind', label: '気流', enabled: true, def: false, anim: true, styles: ['aerial', 'hex'], tip: '選択月の気流を3次元の粒子で表示。粒子は高度に応じて地表の風（貿易風・偏西風・季節風）と上空の風（反対貿易風・ジェット気流）の間で乗り換え、山の風上で上昇・風下で下降、ITCZ や前線で上昇、亜熱帯高圧帯で下降します。低い粒子＝暖色の白・細く遅い、高い粒子＝氷青〜白・太く速く、右下に影が伸びます（高いほど影が遠い）。' },
    { id: 'curr', label: '海流', enabled: true, def: false, anim: true, styles: ['aerial', 'hex'], tip: '選択月の海流（西岸強化の暖流・寒流＋前月の風によるエクマン流）。暖流＝赤／寒流＝青の流線。' },
    { id: 'crust', label: '地殻・火山', enabled: true, def: false, styles: ['aerial'], tip: '境界記号（赤▲収束・青｜発散・緑⇀横ずれ）、黒破線＝断層、火山（▲成層・◆楯状・◎カルデラ、赤＝活動的）。' },
    { id: 'contour', label: '等高線', enabled: true, def: false, styles: ['aerial'], tip: '海岸線 0 m（白）、±1000 m 毎の等高線・等深線と −200 m（大陸棚外縁）。湖は湖面で平ら。' },
    { id: 'hydro', label: '水系・分水嶺', enabled: true, def: false, styles: ['aerial'], tip: 'Strahler 次数別の河道強調と、D∞ 流向から求めた主要流域の分水界（破線）。' },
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
  // terrain types (V3.2: six, chosen with checkboxes; the seed picks one of the checked types)
  const TERRAIN_REGISTRY = [
    { id: 'island', label: '孤島', km: '90〜120 km', enabled: true }, { id: 'archi', label: '群島', km: '300〜500 km', enabled: true },
    { id: 'bay', label: '半島・湾', km: '300〜500 km', enabled: true }, { id: 'coast', label: '大陸沿岸', km: '1200〜1800 km', enabled: true },
    { id: 'strait', label: '海峡', km: '1200〜1800 km', enabled: true }, { id: 'continent', label: '大陸', km: '3000〜6000 km', enabled: true },
  ];
  const TERRAINS = TERRAIN_REGISTRY.filter((t) => t.enabled);

  /* ---------------- shared state ---------------- */
  let host, root, cv2, c2, glcv, gl = null, vw = 0, vh = 0, dpr = 1, mode = 'pc';
  let rect = { x: 0, y: 0, w: 1, h: 1 }, k = 1; // k: device px per base cell for the full-map bakes
  let D = null; // simulation layers (read-only)
  let A = null; // UI data contract view of D (read-only)
  // V3.4.2a (SPEC 11.1): 2-D length with V8's own Math.hypot procedure (divide by the larger magnitude, Kahan-
  // compensated sum of squares, √ × max) — bit-identical results at ≈ 2× the speed. A plain √(x² + y²) rounds
  // differently and the difference is amplified by the erosion / channel thresholds, so it is not used.
  function hyp2(x, y) {
    const ax = x < 0 ? -x : x, ay = y < 0 ? -y : y, m = ax > ay ? ax : ay;
    if (m === 0 || m !== m || m === Infinity) return Math.hypot(x, y);
    const a = ax / m, b = ay / m, s1 = a * a, p = 0 + s1, c = (p - 0) - s1;
    return Math.sqrt(p + (b * b - c)) * m;
  }
  // V3.4.2a (SPEC 11): element-wise map into a fresh Float32Array (TypedArray.from(src, fn) takes V8's slow generic path)
  const fmapS = (src, fn) => { const n = src.length, o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = fn(src[i], i); return o; };
  let seedNow = 0, needDraw = true, voxDirty = true;
  let places = [], placesVer = 0, selPlace = null, pin = null;
  const view = { z: 1, x: 0, y: 0 };
  const ui = {}; // DOM references
  const kmPerCell = () => (D ? D.km : 1);
  const latAtY = (y) => (D ? S.latAt(D, y) : 0);
  const fmtLat = (v) => { const r = Math.round(v); return r === 0 ? '0°（赤道）' : `${Math.abs(r)}°${r > 0 ? 'N' : 'S'}`; };
  const cellIdx = (x, y) => clamp(Math.round(y), 0, GH - 1) * GW + clamp(Math.round(x), 0, GW - 1);
  const wake = () => { needDraw = true; if (Lab.wake) Lab.wake(); };
  const animOn = () => isAer() && (st.vec.wind || st.vec.curr);

  const scene = {
    id: 'map', tab: '架空地図', name: '架空地図シミュレーター ver 3.4', desc: '', controls: [], ownUI: true,
    _dbg: () => ({ D, A, view, st, det, places, rect, mode, regen: () => regenKeepSeed(), pre: () => ({ next: nextSeed, job: Pre.state }), go: (kx, ky, z) => { view.z = z; view.x = kx / D.Lx - 0.5 / z; view.y = ky / (D.km * GH) - 0.5 / z; clampView(); }, rc: () => rivCache && { nc: rivCache.ops.nc, nn: rivCache.ops.nn, nobj: rivCache.ops.obj.length, nq: rivCache.r.length, bytes: rivCache.ops.code.byteLength + rivCache.ops.num.byteLength + rivCache.q.byteLength + rivCache.r.byteLength, objCanvasPx: rivCache.ops.obj.reduce((a, o) => a + (o && o.width ? o.width * o.height * 4 : o && o.tiles ? o.tiles.reduce((b, t) => b + (t.width ? t.width * t.height * 4 : 0), 0) : 0), 0), objCanvases: rivCache.ops.obj.filter((o) => o && (o.width || o.tiles)).length, uniqStr: new Set(rivCache.ops.obj.filter((o) => typeof o === 'string')).size, rcHits: rcHits, rcMiss: rcMiss, rcSeg: rcSeg }, runs: (FS) => riverRuns(FS || D, riverZ(FS || D), FS ? FS.x0 : 0, FS ? FS.y0 : 0, FS ? FS.w * FS.cs : GW, FS ? FS.h * FS.cs : GH) }),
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
    hide() { cv2.style.display = glcv.style.display = 'none'; root.style.display = 'none'; if (hud) hud.style.display = 'none'; closeEditor(); hideChip(); },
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
      // V3.4.2a (SPEC 11): overview oversample — dpr ≥ 1.5 already gives ≥ 1.5 device px per CSS px (×1.0); else ×1.08
      const k2 = Math.min((rect.w * dpr * (dpr >= 1.5 ? 1.0 : 1.08)) / GW, 1900 / GW);
      if (Math.abs(k2 - k) / k > 0.12) { k = k2; dropBakes(); }
      trail = null; scr = null;
      return !!D;
    },
    build(seed, reason) {
      if (reason !== 'resize' || !D) { seedNow = seed; regenerate(false); }
      else { ensureStyle(); scheduleDetail(0); }
      wake();
    },
    set() {},
    onKey(e) { return onKey(e); },
    sleeping() { if (ui.hq && ui.hq._on && !bjob) hqBadge(); return !isHex() && !animOn() && !st.play && !needDraw && !job && !bjob; },
    frame(t, dt) {
      if (!D) return;
      hqBadge();
      if (st.play) autoplay(dt);
      if (isHex()) return drawHex(t, dt);
      if (!runBase(bjob && bjob.hq ? (bjob.stage === 1 ? 40 : 14) : 10)) runJob(9);
      if (animOn()) { drawAnim(dt); return; }
      if (needDraw) draw2D();
    },
  };
  Lab.register(scene);

  /* V3.4.2b (SPEC 10 / 11.1): generation runs off the main thread in map_worker.js ('mapsim-gen', which spreads the
     12-month L2 sections over a pool of sub-workers). D comes back with its ArrayBuffers transferred (zero copy);
     toContract runs here. A newer request supersedes an older one: the generation worker is terminated (its pool
     with it) and a fresh one started. If a Worker cannot be created or fails, the same generate() runs here. */
  const Gen = (() => {
    // sub-workers: min(4, cores) − 1 (the generation worker computes one month chunk itself); 0 → all months inline
    const NSUB = Math.min(4, Math.max(1, (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4)) - 1;
    const URL_W = './map_worker.js?v=' + APP_VER.slice(1);
    let w = null, ok = typeof Worker !== 'undefined', cur = null, seq = 0, poolN = 0;
    function drop() { if (w) { try { w.terminate(); } catch (_) {} } w = null; }
    function fail(why) {
      console.warn('[map] generation worker unavailable → main thread', why);
      ok = false; drop();
      const c = cur; cur = null;
      if (c) c.rej({ fallback: true });
    }
    function spawn() {
      try { w = new Worker(URL_W, { name: 'mapsim-gen' }); } catch (e) { fail(e); return false; }
      w.onmessage = (e) => {
        const d = e.data;
        if (d.type === 'ready') { poolN = d.pool; return; }
        if (!cur || d.id !== cur.id) return;
        const c = cur; cur = null;
        if (d.type === 'done') { poolN = d.pool; c.res(d); } else { console.error('[map] worker', d.msg); c.rej({ fallback: true }); }
      };
      w.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); fail((e && e.message) || 'worker script failed to load'); };
      w.onmessageerror = () => fail('messageerror');
      w.postMessage({ type: 'init', nsub: NSUB });
      return true;
    }
    return {
      get pool() { return poolN; },
      get busy() { return !!cur; },
      prewarm() { if (ok && !w) spawn(); },
      cancel() { if (cur) { const c = cur; cur = null; drop(); c.rej({ cancelled: true }); } },
      prime(seed, opt) { if (ok && (w || spawn())) w.postMessage({ type: 'prime', seed, opt: Object.assign({ reuse: true }, opt) }); },
      run(seed, opt) {
        return new Promise((res, rej) => {
          if (cur) { const c = cur; cur = null; drop(); c.rej({ cancelled: true }); } // supersede: kill the stale run
          if (!ok || (!w && !spawn())) { rej({ fallback: true }); return; }
          cur = { id: ++seq, res, rej };
          w.postMessage({ type: 'gen', id: cur.id, seed, opt, nsub: NSUB, month: isAer() ? mi() : -1 });
        });
      },
    };
  })();
  Gen.prewarm();
  /* V3.4.2c (SPEC 10 / 11.1): next-seed prefetch. The next random seed is drawn in advance (nextSeed); once the
     screen is idle (no generation, no bake), a second 'mapsim-gen' worker without a pool generates that seed with
     the current options and keeps the map. 新規シード / R / ⟳ then take it at once (transfer, no generation); the
     main generation worker only fills its L0 + L1 (a) cache for it ('prime'). Any other request (other options,
     a latitude change …) terminates a running prefetch first, so it never competes with what is on screen. The
     prefetched map is the same generate(seed, opt) → identical to generating it on demand. */
  const sceneBusy = () => !!(bjob || job); // a bake or detail job of the scene (outside Pre: its `job` is its own)
  const Pre = (() => {
    const URL_W = './map_worker.js?v=' + APP_VER.slice(1);
    let w = null, job = null, seq = 0, dead = typeof Worker === 'undefined', timer = 0, est = 4000; // est: last prefetch time (ms)
    const keyOf = (seed, opt) => JSON.stringify([seed >>> 0, opt.terrain, opt.dyn, opt.latDeg]);
    function drop() { if (w) { try { w.terminate(); } catch (_) {} } w = null; if (job && job.take) job.take.rej(); job = null; }
    // forget the current job: a finished (held) map is just freed in the worker, which stays warm (JIT, no respawn);
    // a running one can only be stopped by terminating the worker
    function release() { if (!job) return; if (job.ready && w) { w.postMessage({ type: 'drop' }); job = null; } else drop(); }
    function spawn() {
      try { w = new Worker(URL_W, { name: 'mapsim-gen' }); } catch (_) { dead = true; return false; }
      w.onmessage = (e) => {
        const d = e.data;
        if (!job || d.id !== job.id) return;
        if (d.type === 'held') { job.ready = true; est = d.genMs; if (job.take) w.postMessage({ type: 'take', id: job.id }); return; }
        const j = job; job = null;
        if (d.type === 'done' && j.take) j.take.res(d); else if (j.take) j.take.rej();
      };
      w.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); dead = true; drop(); };
      w.postMessage({ type: 'init', nsub: 0 });
      return true;
    }
    return {
      get active() { return !!job; },
      get state() { return job && { ready: job.ready, key: job.key }; },
      cancel() { clearTimeout(timer); timer = 0; if (job && !job.take) release(); },
      start(seed, opt) {
        if (dead || !st.pre || (typeof document !== 'undefined' && document.hidden)) return;
        const key = keyOf(seed, opt);
        if (job && job.key === key) return;
        release();
        if (!w && !spawn()) return;
        job = { id: ++seq, key, ready: false, take: null, t0: performance.now() };
        w.postMessage({ type: 'gen', id: job.id, seed, opt, nsub: 0, month: isAer() ? mi() : -1, hold: true });
      },
      // the prefetched map for (seed, opt) as a Promise, or null (none / other options)
      // (a prefetch that is less than half done is dropped instead: the pooled generation worker is faster)
      take(seed, opt) {
        if (!job || job.key !== keyOf(seed, opt) || job.take) return null;
        const j = job;
        if (!j.ready && performance.now() - j.t0 < 0.5 * est) return null;
        return new Promise((res, rej) => { j.take = { res, rej }; if (j.ready) w.postMessage({ type: 'take', id: j.id }); });
      },
      // start when idle: no generation running, no bake / detail job, the tab visible; re-checked every 0.6 s
      schedule(delay) {
        clearTimeout(timer);
        timer = setTimeout(function tick() {
          timer = 0;
          if (!D || dead || !st.pre) return;
          if (genT0 || sceneBusy() || (typeof document !== 'undefined' && document.hidden)) { timer = setTimeout(tick, 600); return; }
          Pre.start(nextSeed, curOpt());
        }, delay == null ? 900 : delay);
      },
    };
  })();
  let nextSeed = Lab.newSeed();
  function takeSeed() { const s = nextSeed; nextSeed = Lab.newSeed(); return s; }
  const curOpt = () => ({ terrain: st.terrains.slice(), dyn: st.dyn, latDeg: st.lat });
  let genSeq = 0, genT0 = 0;
  function regenerate(keepView) {
    const id = ++genSeq, seed = seedNow, opt = curOpt();
    genT0 = performance.now();
    if (!D) bootBusy(true); // first map only: nothing to interact with yet (the spinner keeps turning: no main-thread block)
    updateStatus();
    const pre = Pre.take(seed, opt);
    if (pre) {
      // prefetched: cancel any older on-demand run, and let the generation worker cache L0 + L1 (a) of this seed
      Gen.cancel();
      Gen.prime(seed, opt);
      pre.then(
        (r) => { if (id === genSeq) adopt(r.D, keepView, r.genMs, 'prefetch'); },
        () => { if (id === genSeq) runGen(id, seed, opt, keepView); }
      );
      return;
    }
    Pre.cancel(); // a running prefetch of another seed / options would compete for the cores
    runGen(id, seed, opt, keepView);
  }
  function runGen(id, seed, opt, keepView) {
    const o = Object.assign({ reuse: true }, opt);
    Gen.run(seed, o).then(
      (r) => { if (id === genSeq) adopt(r.D, keepView, r.genMs, 'worker×' + (r.pool + 1) + (r.reused ? ' L1-cache' : '')); },
      (e) => {
        if (!e || !e.fallback || id !== genSeq) return; // cancelled: a newer request owns the screen
        Lab.busy(() => { if (id !== genSeq) return; const t0 = performance.now(); const D2 = S.generate(seed, o); adopt(D2, keepView, performance.now() - t0, 'main' + (S.lastReuse() ? ' L1-cache' : '')); });
      }
    );
  }
  function hqBadge() {
    const on = !!(bjob && bjob.hq && bjob.stage === 2 && isAer() && !isHex());
    if (!ui.hq || on === !!ui.hq._on) return;
    ui.hq._on = on;
    if (on) { ui.hq.style.left = Math.round(rect.x + 8) + 'px'; ui.hq.style.top = Math.round(rect.y + rect.h - 26) + 'px'; }
    ui.hq.classList.toggle('on', on);
  }
  function bootBusy(on) { const b = document.getElementById('busy'); if (b) b.classList.toggle('on', on); }
  function adopt(D2, keepView, genMs, how) {
    bootBusy(false);
    cancelDetail();
    const t0 = performance.now();
    D = D2;
    A = S.toContract(D);
    A.genMs = genMs; A.genHow = how; A.readyMs = performance.now() - genT0;
    genT0 = 0;
    if (!keepView) { view.z = 1; view.x = view.y = 0; }
    TX = null;
    resetPlaces(true);
    pin = null; renderPin();
    voxDirty = true; oldHi = null; basinCache = null; contourSet = null;
    dropBakes();
    ensureStyle();
    scheduleDetail(0);
    particles = null;
    syncUI();
    Pre.schedule();
    console.info('[map] generated', D.type, D.Lx + ' km', D.tect.style, Math.round(A.genMs) + ' ms', how, 'ready ' + Math.round(A.readyMs) + ' ms', 'adopt ' + Math.round(performance.now() - t0) + ' ms', D.timing);
    wake();
  }
  function rebuildWith(seed) {
    seedNow = seed >>> 0;
    if (Lab.setSeed) Lab.setSeed(scene, seedNow);
    regenerate(false);
  }
  function regenKeepSeed() { regenerate(true); }
  function resetPlaces(silent) {
    places = D ? D.places0.map((p, i) => ({ ...p, id: i + 1 })) : [];
    selPlace = null;
    placesVer++;
    needDraw = true;
    if (!silent) closeEditor();
  }

  /* ======================= UI shell: one DOM for every breakpoint ======================= */
  const syncers = [];
  const el = (tag, cls, html, parent) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; if (parent) parent.appendChild(e); return e; };
  const lbl = (text, tip, parent) => { const s = el('span', 'mp-lbl' + (tip ? ' has-tip' : ''), null, parent); s.textContent = text; if (tip) { s.dataset.tip = tip; s.tabIndex = 0; } return s; };
  // V3.3.1 (SPEC 10): a button's label never intercepts a tap; on touch its explanation opens from a small "?" badge
  // in the button corner (or a long press anywhere on the button). PC keeps the hover tooltip on the label.
  const tipBadge = (b, t) => { if (!t.classList.contains('has-tip')) return; t.removeAttribute('tabindex'); const q = el('span', 'mp-q', '?', b); q.dataset.tipFor = '1'; q._lbl = t; q.setAttribute('aria-label', '説明'); };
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
    tipBadge(b, lbl(label, tip, b));
    el('i', null, null, b);
    b.onclick = () => set(!get());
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
    ui.hq = el('div', 'mp-hq', 'BAKING HQ…', root); // V3.4.2b: stage-2 bake in progress (pointer-transparent)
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
    const rg = el('button', 'mp-regen-m', '⟳ 再生成', tabs); rg.type = 'button'; rg.onclick = () => rebuildWith(takeSeed());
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
    rgn.onclick = () => rebuildWith(takeSeed());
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
      tipBadge(b, lbl(L.label, L.tip, b));
      b.onclick = () => setBase(L.id);
      syncers.push(() => b.classList.toggle('on', st.base === L.id));
    }
    const op = mkRange({ label: '面の不透明度', min: 0, max: 1, step: 0.01, get: () => st.baseAlpha, fmt: (v) => Math.round(v * 100) + '%', input: (v) => { st.baseAlpha = v; wake(); } }, A);
    syncers.push(() => { const off = st.base === 'none'; op._inp.disabled = off; op.classList.toggle('dis', off); });
    // vector chips (aerial; labels also on the old map; V3.4: 気流・海流 also in the 3D hex view)
    const V = (ui.vVec = el('div', 'mp-vgrp', null, sec));
    el('h4', null, 'ベクター・動線重畳', V);
    const chips = el('div', 'mp-chips', null, V);
    for (const O of VECTOR_OVERLAY_REGISTRY) {
      if (!O.enabled) continue;
      const b = el('button', 'mp-chipb', null, chips); b.type = 'button';
      tipBadge(b, lbl(O.label, O.tip, b));
      b.onclick = () => { st.vec[O.id] = !st.vec[O.id]; onVec(O.id); };
      syncers.push(() => { b.classList.toggle('on', !!st.vec[O.id]); b.style.display = O.styles.includes(st.style) ? '' : 'none'; });
    }
    // 古地図: abstraction + hi-res redraw
    const O = (ui.vOld = el('div', 'mp-vgrp', null, sec));
    el('h4', null, '古地図', O);
    mkRange({ label: '抽象度', tip: '精密な測量図 ↔ あいまいな古航海図。Douglas–Peucker 簡略化＋Chaikin 平滑化。小島・支流・細かな等高線が省かれます。', min: 0, max: 1, step: 0.05, get: () => st.abstr, fmt: (v) => (v < 0.3 ? '精密' : v < 0.65 ? '標準' : 'あいまい') + ' ' + v.toFixed(2), change: (v) => { st.abstr = v; oldHi = null; Lab.busy(() => { ensureStyle(); wake(); }); } }, O);
    const hb = el('button', 'mp-btn', '◇ 高精細再描画', O); hb.type = 'button'; hb.onclick = () => oldHiRes();
    el('p', 'mp-note', '拡大中の範囲だけ、現在の倍率でベクター線を引き直します。', O);
    // 3Dヘックス
    const H = (ui.vHex = el('div', 'mp-vgrp', null, sec));
    el('h4', null, '3Dヘックス', H);
    mkRange({ label: '3D起伏の強さ', min: 0.2, max: 2.5, step: 0.05, get: () => st.relief, fmt: (v) => '×' + v.toFixed(2), input: (v) => { st.relief = v; } }, H);
    mkToggle('海の透過（クリア表示）', 'オン：海面（0 m）から海底まで透ける水柱と、海底地形（大陸棚・大陸斜面・海溝・海嶺）、最深部にそろえた共通の底面を持つジオラマ表示。オフ：ver 3.0 と同じ不透明な海柱（海底の起伏を柱の高さで表示）。', () => st.seaClear, (v) => { st.seaClear = v; voxDirty = true; ensureStyle(); }, H);
    const r = el('div', 'mp-row', null, H); lbl('3D解像度', null, el('div', 'mp-rhead', null, r));
    mkSeg([['lo', '粗'], ['mid', '中'], ['hi', '密']], () => st.vres, (v) => { st.vres = v; voxDirty = true; Lab.busy(ensureStyle); syncUI(); }, r);
    mkToggle('地名タグ表示', null, () => st.tags, (v) => { st.tags = v; tagVer = -1; }, H);
    syncers.push(() => { A.hidden = !isAer(); V.hidden = false; O.hidden = !isOld(); H.hidden = !isHex(); }); // V3.4: wind / current chips also in 3D
  }
  function buildGenNature(box) {
    const r = el('div', 'mp-row', null, box);
    lbl('地形タイプ', 'チェックした種類の中から、シードが 1 つを選んで生成します（すべてチェック＝6 種からランダム、1 つだけ＝その種類に固定）。少なくとも 1 つは選択が必要です。実寸の目安：孤島 90〜120 km／群島・半島・湾 300〜500 km／大陸沿岸・海峡 1200〜1800 km／大陸 3000〜6000 km（独立大陸 80 %・亜大陸 20 %）。図幅の外側にも同じシードの地形（外洋・隣接陸地）を仮想的に続けて気流・海流を計算します。', el('div', 'mp-rhead', null, r));
    const sel = el('div', 'mp-terr mp-chk6', null, r), boxes = [];
    let regenT = 0;
    const hint = el('div', 'mp-chkhint', null, r);
    const changed = () => { syncUI(); clearTimeout(regenT); regenT = setTimeout(regenKeepSeed, 650); }; // several boxes can be toggled first
    for (const T of TERRAINS) {
      const lab = el('label', 'mp-chk', null, sel), cb = el('input', null, null, lab);
      cb.type = 'checkbox'; cb.value = T.id;
      el('span', null, T.label, lab); el('small', null, T.km, lab);
      cb.onchange = () => {
        const on = st.terrains.includes(T.id);
        if (on && st.terrains.length === 1) { cb.checked = true; hint.textContent = '少なくとも 1 種類は選択してください'; return; }
        st.terrains = TERRAINS.map((x) => x.id).filter((id) => (id === T.id ? !on : st.terrains.includes(id)));
        hint.textContent = '';
        changed();
      };
      boxes.push([T.id, cb, lab]);
    }
    const all = el('button', 'mp-chkall', 'すべて選択', r);
    all.type = 'button';
    all.onclick = () => { if (st.terrains.length === TERRAINS.length) return; st.terrains = TERRAINS.map((x) => x.id); hint.textContent = ''; changed(); };
    syncers.push(() => {
      for (const [id, cb, lab] of boxes) { cb.checked = st.terrains.includes(id); lab.classList.toggle('on', cb.checked); lab.classList.toggle('cur', !!D && D.type === id); }
      all.disabled = st.terrains.length === TERRAINS.length;
    });
    mkRange({ label: 'ダイナミック地形', tip: '0.00〜1.00。高いほど標高の分散が大きく、高峰はより高く、低地はより低く広くなります（起伏のコントラスト）。台地・盆地が現れやすくなります。', min: 0, max: 1, step: 0.05, get: () => st.dyn, fmt: (v) => v.toFixed(2), change: (v) => { st.dyn = v; regenKeepSeed(); } }, box);
    mkRange({
      label: '中心緯度', tip: '南緯 75° 〜 北緯 75°（0° ＝ 赤道）。図の中心緯度を変え、季節風・海流・気温・植生を再計算します。南半球では季節が反転し（1 月＝夏）、低気圧は時計回り、エクマン輸送は風の左向きになります。', min: -75, max: 75, step: 1, get: () => st.lat,
      fmt: (v) => { const span = D ? D.latSpan / 2 : 0; return `${fmtLat(v)}${span ? `（南北 ±${span.toFixed(span < 1 ? 2 : 1)}°）` : ''}`; },
      change: (v) => { st.lat = v; regenKeepSeed(); },
    }, box);
    mkToggle('次のシードを先読み', '待機中に次の新規シードを裏で生成しておき、「新規シード」（R）を押すと即座に表示します（同じシード・同じ設定で生成したものと完全に同一）。CPU と電力を余分に使うので、省電力にしたいときはオフにしてください。', () => st.pre, (v) => { st.pre = v; if (v) Pre.schedule(300); else Pre.cancel(); }, box);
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
    trailClear = true; particles = null;
    const need = isHex() ? voxDirty : !cache[baseKey()];
    if (need) Lab.busy(() => { ensureStyle(); scheduleDetail(0); wake(); }); else { ensureStyle(); scheduleDetail(0); }
    syncUI();
    wake();
  }
  function setBase(id) {
    st.base = id; trailClear = true;
    if (isAer() && id !== 'none' && OV_RASTER[id] && !cache[ovKey()]) Lab.busy(() => { ensureStyle(); scheduleDetail(0); wake(); });
    else { ensureStyle(); scheduleDetail(0); }
    syncUI(); wake();
  }
  function onVec(id) {
    syncUI();
    if (id === 'wind' || id === 'curr') { particles = null; trailClear = true; }
    if (id === 'labels') tagVer = -1;
    wake();
  }
  function setMonth(m) {
    if (m === st.month) return;
    st.month = m;
    voxDirty = true; particles = null; trailClear = true;
    if (isAer()) {
      // another month already on screen → sliced bake (UI stays live); the very first bake blocks once
      const quick = Object.keys(cache).some((q) => q.startsWith('aerial'));
      if (!quick && !cache[baseKey()]) Lab.busy(() => { ensureStyle(); wake(); }); else ensureStyle();
      scheduleDetail(0);
    } else if (isHex()) Lab.busy(ensureStyle);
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
    if (!A || !ui.status) return;
    const G = A.gridMeta;
    const den = (G.L_map_km * 1e6) / (view.z * rect.w * 0.2646); // mm on screen (96 dpi)
    const p = Math.pow(10, Math.floor(Math.log10(den)) - 1);
    const sc = Math.round(den / p) * p;
    const scs = mode === 'phone' ? (sc >= 1e6 ? (sc / 1e6).toFixed(1) + 'M' : Math.round(sc / 1e3) + 'k') : sc.toLocaleString('en-US');
    const typ = TTYPE_JP[A.type] || A.type;
    let busy = '';
    if (genT0) busy = '生成中…';
    else if (bjob && bjob.hq) busy = bjob.stage === 1 ? 'プレビュー描画中…' : '高解像度ベイク中…';
    else if (bjob) busy = '季節を再ベイク中…';
    else if (job) busy = detStatus === 'SIMULATING' ? '細密グリッド再計算中…' : detStatus === 'OLDHI' ? '高精細再描画中…' : '再ベイク中…';
    else if (isAer() && det && det.FS && view.z >= 1.5) busy = `細密 ${(det.FS.cs * D.km * 1000).toFixed(0)} m/格子`;
    else if (isOld() && oldHi && oldHi.z > view.z * 0.7 && oldHi.z < view.z * 1.5) busy = '高精細';
    ui.status.textContent = (isHex() ? `${fmtLat(A.lat)} · ${Math.round(G.L_map_km)} km · ${typ}` : `1:${scs} · ${fmtLat(A.lat)} · ${Math.round(G.L_map_km)} km · ${typ}`) + ` · ${APP_VER}` + (busy && mode !== 'phone' ? ` · ${busy}` : '');
    ui.status.classList.toggle('busy', !!(job || bjob || genT0));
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
    root.addEventListener('focusout', (e) => { if (e.target === tipFor) hideTip(); });
    // touch (V3.3.1, SPEC 10):
    //   · a tap anywhere on a button (its text included) acts at once;
    //   · the "?" badge in a button's corner, or a long press (≥ 0.5 s) on the button, opens its explanation and the
    //     click that follows is swallowed;
    //   · a free-standing label (slider headings etc.) still opens its explanation on tap; a tap elsewhere closes it.
    let lp = null, swallow = 0;
    const lpEnd = () => { if (lp) { clearTimeout(lp.tm); lp = null; } };
    root.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      const q = e.target.closest && e.target.closest('.mp-q');
      if (q) { if (tipFor === q._lbl) hideTip(); else showTip(q._lbl); swallow = performance.now(); return; }
      const btn = e.target.closest && e.target.closest('button');
      const bt = btn && btn.querySelector('.mp-lbl.has-tip');
      if (bt) {
        hideTip();
        lpEnd();
        lp = { x: e.clientX, y: e.clientY, tm: setTimeout(() => { showTip(bt); swallow = performance.now(); lp = null; }, 500) };
        return;
      }
      const t = !btn && e.target.closest && e.target.closest('.has-tip');
      if (t) { if (tipFor === t) hideTip(); else showTip(t); return; }
      hideTip();
    }, true);
    root.addEventListener('pointermove', (e) => { if (lp && hyp2(e.clientX - lp.x, e.clientY - lp.y) > 10) lpEnd(); }, true);
    root.addEventListener('pointerup', lpEnd, true);
    root.addEventListener('pointercancel', lpEnd, true);
    root.addEventListener('contextmenu', (e) => { if (e.target.closest && e.target.closest('button .mp-lbl, .mp-q')) e.preventDefault(); }, true);
    root.addEventListener('click', (e) => {
      if (swallow && performance.now() - swallow < 1500) { swallow = 0; e.stopPropagation(); e.preventDefault(); }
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
      t2.textContent = m >= 12 ? '中央で月へ' : seasonOf(m) + (A ? ' · ' + fmtLat(A.lat) : '');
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
      if (hyp2(x, y) < R0 - 6) { commit(st.month >= 12 ? (lastM >= 0 ? lastM : 6) : 12, true); return; }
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
  const hqView = { z: 1, x: 0, y: 0 };
  function clampView() {
    view.z = clamp(view.z, 1, ZMAX);
    const m = 1 - 1 / view.z;
    view.x = clamp(view.x, 0, m);
    view.y = clamp(view.y, 0, m);
    trailClear = true; needDraw = true;
    if (bjob && bjob.hq && (view.z !== hqView.z || view.x !== hqView.x || view.y !== hqView.y)) pauseHQ();
    hqView.z = view.z; hqView.x = view.x; hqView.y = view.y;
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
  const mPerPx = () => (D ? (D.km * 1000) / pxPerCell() : 1);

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
      if (ptrs.size === 2) { drag = null; const [a, b] = [...ptrs.values()]; pinch = hyp2(a[0] - b[0], a[1] - b[1]); }
    });
    cv2.addEventListener('pointermove', (e) => {
      if (!ptrs.has(e.pointerId)) { if (e.pointerType === 'mouse') hover(e); return; }
      const prev = ptrs.get(e.pointerId);
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      moved = Math.max(moved, hyp2(e.clientX - downAt[0], e.clientY - downAt[1]));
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
        const [a, b] = [...ptrs.values()], d = hyp2(a[0] - b[0], a[1] - b[1]);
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
      if (inRect(e.clientX, e.clientY) && D) { const [x, y] = toCell(e.clientX, e.clientY); setPin(clamp(x, 0, GW - 1), clamp(y, 0, GH - 1)); }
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
    if (k === 'r' || k === 'R') { rebuildWith(takeSeed()); return true; }
    return false;
  }

  /* ======================= point details: hover chip & pinned card (Details-on-Demand) ======================= */
  function hideChip() { if (ui.chip) ui.chip.style.display = 'none'; }
  const DIRS = ['北', '北北東', '北東', '東北東', '東', '東南東', '南東', '南南東', '南', '南南西', '南西', '西南西', '西', '西北西', '北西', '北北西'];
  // a sample point: base fields (the UI contract A), refined by the zoom-detail grid where it covers the point
  function probe(x, y) {
    const m = mi(), bi = cellIdx(x, y);
    const P = { x, y, bi, m };
    P.wt = A.water_type[bi]; P.z = S.samp(A.z_topo, GW, GH, x, y); P.zw = A.z_water[bi];
    P.Tm = []; P.Pm = []; P.Sw = [];
    for (let q = 0; q < 12; q++) { P.Tm.push(A.temp_m[q][bi]); P.Pm.push(A.precip_m[q][bi]); P.Sw.push(A.snow_swe_m[q][bi]); }
    P.T = m < 12 ? S.samp(D.Ts[m], GW, GH, x, y) : S.samp(D.Tann, GW, GH, x, y);
    P.P = m < 12 ? S.samp(D.Ps[m], GW, GH, x, y) : S.samp(D.Pann, GW, GH, x, y);
    P.slope = S.slopeDeg(S.samp(D.GX, GW, GH, x, y), S.samp(D.GY, GW, GH, x, y), D.kz);
    P.biome = A.biome_id[bi]; P.AI = m < 12 ? monthAI(D, m, bi) : A.aridity_AI[bi]; P.Sm = D.S[bi];
    P.soil = [0, 1, 2, 3].map((q) => A.soil_comp[q][bi]); P.pft = Array.from(S.pftAt(D, bi)); // V3.4.2a: PFT of this one cell, on demand
    if (det && det.FS && view.z >= 1.5) {
      const F = det.FS, ux = (x + 0.5 - F.x0) / F.cs - 0.5, uy = (y + 0.5 - F.y0) / F.cs - 0.5;
      if (ux >= 0 && uy >= 0 && ux <= F.w - 1 && uy <= F.h - 1) {
        const fi = clamp(Math.round(uy), 0, F.h - 1) * F.w + clamp(Math.round(ux), 0, F.w - 1), sp = (a) => S.samp(a, F.w, F.h, ux, uy);
        const land = F.H[fi] > 0, lake = F.lakeF[fi] > 0.5;
        P.z = sp(F.H) * S.ZU;
        if (lake && F.zl[fi] > 0) { P.wt = A.water_type[bi] === WT.SALT || A.water_type[bi] === WT.LAGOON ? A.water_type[bi] : WT.LAKE; P.zw = F.zl[fi] * S.ZU; P.z = P.zw + F.H[fi] * S.ZU; }
        else if (!land) { P.wt = lake ? WT.LAKE : WT.SEA; P.zw = 0; }
        else if (P.wt === WT.SEA || P.wt === WT.LAKE) P.wt = WT.LAND;
        P.T = m < 12 ? sp(F.Ts[m]) : sp(F.Tann); P.P = m < 12 ? sp(F.Ps[m]) : sp(F.Pann);
        P.slope = S.slopeDeg(sp(F.GX), sp(F.GY), F.kz);
        if (land) { P.biome = F.bio[fi]; P.AI = m < 12 ? monthAI(F, m, fi) : F.AI[fi]; P.Sm = F.S[fi]; P.soil = [F.soilF[fi], F.soilC[fi], F.soilR[fi], F.soilV[fi]]; }
      }
    }
    return P;
  }
  const isLakeT = (t) => t === WT.LAKE || t === WT.SALT;
  function elevText(P) {
    if (isLakeT(P.wt) || P.wt === WT.LAGOON) {
      const nm = P.wt === WT.SALT ? '塩湖' : P.wt === WT.LAGOON ? '潟湖' : '湖';
      if (P.zw > 0.5) return `${nm}：湖面標高 ${P.zw.toFixed(0)} m・水深 ${Math.max(0, P.zw - P.z).toFixed(0)} m（湖底 ${P.z.toFixed(0)} m）`;
      return `${nm}：水深 ${Math.max(0, -P.z).toFixed(0)} m（湖面 0 m）`;
    }
    if (P.wt === WT.SEA) return `水深 ${Math.max(0, -P.z).toFixed(0)} m`;
    return `標高 ${Math.max(0, P.z).toFixed(0)} m・傾斜 ${P.slope.toFixed(1)}°`;
  }
  const kmXY = (x, y) => `${((x + 0.5) * kmPerCell()).toFixed(1)} km E, ${((y + 0.5) * kmPerCell()).toFixed(1)} km S`;
  const bioName = (P) => (P.wt === WT.SEA ? '海' : isLakeT(P.wt) || P.wt === WT.LAGOON ? (P.wt === WT.SALT ? '塩湖' : P.wt === WT.LAGOON ? '潟湖' : '湖') : BIOMES[P.biome] ? BIOMES[P.biome].name : '—');
  function windText(x, y, m) {
    const [u, v] = S.windAt(D, m, x, y), wsp = hyp2(u, v);
    const from = (Math.atan2(-u, v) * 180) / Math.PI; // direction the wind blows FROM (north = up)
    let t = `風 ${DIRS[Math.round((((from % 360) + 360) % 360) / 22.5) % 16]}の風 ${wsp.toFixed(1)} m/s`;
    // V3.3.4 (SPEC 8.6): upper-level wind and the three-cell band at this place (relative to the thermal equator)
    if (S.windHiAt && D.windHi) {
      const [hu, hv] = S.windHiAt(D, m, x, y), hs = hyp2(hu, hv), hf = (Math.atan2(-hu, hv) * 180) / Math.PI;
      const [w, dp] = S.circAt(D, m, x, y), a = Math.abs(dp);
      const band = a < 10 ? '熱帯収束帯' : a < 22 ? '貿易風帯' : a < 34 ? '亜熱帯高圧帯' : a < 55 ? '偏西風帯' : a < 68 ? '亜寒帯低圧帯' : '極高圧帯';
      t += `<br>上空風 ${DIRS[Math.round((((hf % 360) + 360) % 360) / 22.5) % 16]}の風 ${hs.toFixed(0)} m/s・${band}（${w >= 0.15 ? '上昇流' : w <= -0.15 ? '下降流' : '弱い鉛直流'} ${w >= 0 ? '+' : ''}${w.toFixed(2)}）`;
    }
    return t;
  }
  function seaText(x, y, m) {
    const [cu, cv, dts] = S.currentAt(D, x, y, m);
    return `海流 ${(hyp2(cu, cv) * 100).toFixed(0)} cm/s・海面水温偏差 ${dts >= 0 ? '+' : ''}${dts.toFixed(1)} °C`;
  }
  function hover(e) {
    if (isHex() || !D || !inRect(e.clientX, e.clientY) || edit) { hideChip(); return; }
    if (editOn()) { cv2.style.cursor = hitPlace(e.clientX, e.clientY) ? 'move' : 'crosshair'; hideChip(); return; }
    const [x0, y0] = toCell(e.clientX, e.clientY), x = clamp(x0, 0, GW - 1), y = clamp(y0, 0, GH - 1);
    const P = probe(x, y), m = P.m;
    const notes = terrainNotes(x, y, m);
    let h = `<div class="c1">${fmtLat(latAtY(y))} · ${kmXY(x, y)}</div>`;
    h += `<b>${bioName(P)}</b><br>${elevText(P)}<br>`;
    h += `気温 ${P.T.toFixed(1)} °C・降水量 ${P.P.toFixed(0)} mm/${m < 12 ? '月' : '年'}（${MJP[m]}）<br>`;
    if (P.wt === WT.LAND || P.wt === WT.RIVER) h += `乾燥指数 AI ${Math.min(P.AI, 99).toFixed(2)}・土壌水分 S ${P.Sm.toFixed(0)}<br>`;
    if (P.wt === WT.LAND) h += surfText(P.bi) + '<br>';
    h += windText(x, y, m) + '<br>';
    if (P.wt === WT.SEA) h += seaText(x, y, m) + '<br>';
    if (notes.length) h += `<div class="c3">地形特記：${notes.join('・')}</div>`;
    const bi = P.bi, stv = D.stress[bi];
    h += `<span class="c2">プレート${'ABCD'[D.tect.plate[bi] % 4]}・${BT_JP[D.tect.btype[bi]] || '—'}・応力 ${stv >= 0 ? '圧縮' : '引張'} ${Math.abs(stv).toFixed(2)}</span>`;
    ui.chip.innerHTML = h;
    ui.chip.style.display = 'block';
    const w = ui.chip.offsetWidth, hh = ui.chip.offsetHeight;
    ui.chip.style.left = (e.clientX + 16 + w > innerWidth - 8 ? e.clientX - w - 12 : e.clientX + 16) + 'px';
    ui.chip.style.top = Math.min(e.clientY + 16, innerHeight - hh - 8) + 'px';
  }
  // V3.4: dominant vegetation type and bedrock lithology (from the whole-map appearance pass)
  function surfText(bi) {
    if (!D.vegT) S.appearance(D, 12);
    return `植生：${S.VEG_JP[D.vegT[bi]]}・岩質：${S.ROCK_JP[D.rockT[bi]]}`;
  }
  function setPin(x, y) { pin = { x, y, more: false }; renderPin(); wake(); }
  function renderPin() {
    const card = ui.card;
    if (!pin || !A) { card.style.display = 'none'; return; }
    const P = probe(pin.x, pin.y), bi = P.bi, notes = terrainNotes(P.x, P.y, P.m);
    const compact = mode === 'phone' && !pin.more;
    let h = `<div class="mp-card-h"><b>${elevText(P)}</b><span class="sp"></span>`;
    if (mode === 'phone') h += `<button type="button" data-a="more">${pin.more ? '簡易 ▾' : '詳細 ▴'}</button>`;
    h += `<button type="button" data-a="x" aria-label="閉じる">×</button></div>`;
    h += `<div class="mp-card-s">${fmtLat(latAtY(P.y))} · ${kmXY(P.x, P.y)} · ${bioName(P)}</div>`;
    h += `<div class="mp-card-s">${monthLabel(P.m)}：${P.T.toFixed(1)} °C・${P.P.toFixed(0)} mm/${P.m < 12 ? '月' : '年'} · ${windText(P.x, P.y, P.m)}</div>`;
    if (P.wt === WT.SEA) h += `<div class="mp-card-s">${seaText(P.x, P.y, P.m)}</div>`;
    if (P.wt === WT.LAND) h += `<div class="mp-card-s">${surfText(bi)}</div>`;
    if (notes.length) h += `<div class="mp-card-n">地形特記：${notes.join('・')}</div>`;
    if (!compact) {
      h += climograph(P);
      h += stackBar('土壌組成', P.wt === WT.LAND || P.wt === WT.RIVER ? P.soil : [0, 0, 0, 0], SOIL_JP, ['#7a5a3a', '#cdb68a', '#8a847e', '#3e393c']);
      h += stackBar('植生 PFT', P.wt === WT.LAND || P.wt === WT.RIVER ? P.pft : [0, 0, 0, 0, 0, 0], PFT_JP, ['#2f6b3a', '#7aa04a', '#2c5848', '#c2c070', '#9a9878', '#4f8a80']);
      const land = P.wt === WT.LAND || P.wt === WT.RIVER, acc = A.flow_acc[bi], rw = A.river_w[bi], st0 = A.stress[bi];
      h += `<div class="mp-met"><div><span>流域面積</span><b>${land ? fmtA(acc) : '—'}</b></div>`;
      h += `<div><span>実寸川幅</span><b>${rw > 0 ? rw.toFixed(rw < 10 ? 1 : 0) + ' m' : '—'}</b></div>`;
      h += `<div><span>乾燥指数 AI</span><b>${land ? Math.min(P.AI, 99).toFixed(2) : '—'}</b></div>`;
      h += `<div><span>岩石硬度 R</span><b>${A.rock_hard[bi].toFixed(2)}</b></div>`;
      h += `<div><span>地殻応力 σ</span><b>${st0 >= 0 ? '圧縮' : '引張'} ${Math.abs(st0).toFixed(2)}</b></div>`;
      h += `<div><span>プレート境界</span><b>${BT_JP[A.btype[bi]] || '—'}</b></div></div>`;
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
    v.forEach((x, q) => { const p = (Math.max(0, x) / s) * 100; if (p > 0.5) h += `<i style="width:${p.toFixed(1)}%;background:${cols[q]}" title="${names[q]} ${p.toFixed(0)}%"></i>`; });
    h += '</div><div class="k">';
    v.forEach((x, q) => { const p = (Math.max(0, x) / s) * 100; if (p >= 8) h += `<span><em style="background:${cols[q]}"></em>${names[q]} ${p.toFixed(0)}%</span>`; });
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
      const r = hyp2(x - v.x, y - v.y) / v.R;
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
    // V3.2.1 非プレート境界起源の地形 (SPEC 3.7)
    const fv = (a, th) => !!a && a[bi] > th;
    if (land && fv(D.featBlock, 0.35)) out.push(D.featGraben && D.featGraben[bi] ? '地溝盆地' : '傾動地塊山地');
    if (land && fv(D.featFold, 0.35)) out.push('平行褶曲山脈');
    if (land && fv(D.featDome, 0.35)) out.push('溶岩台地・大崖（プルーム隆起）');
    if (fv(D.featGlac, 0.35)) { if (land) out.push('氷食山岳（U字谷・圏谷）'); else if (!lake && D.featGlac[bi] > 0.99) out.push('フィヨルド'); }
    if (land && fv(D.featCuesta, 0.45)) out.push('ケスタ・多段メサ');
    if (land && fv(D.featInsel, 0.4)) out.push('残丘（インゼルベルク）');
    // V3.2.2 (SPEC 3.8): coded masks → names; the landmark slot replaces the V3.2.1 crater note
    const cv = (a) => (a ? a[bi] : 0);
    const SEA_JP = ['', '海山列', 'ギヨー（平頂海山）', '海底谷', '海嶺断裂帯'], GD_JP = ['', 'モレーン丘陵', 'ドラムリン波状低地', 'ケトル湖沼帯'];
    const SD_JP = ['', '侵食構造ドーム山地', 'ホグバック（豚背山）'], AW_JP = ['', '砂丘海（エルグ）', 'ヤルダン（風食壟）群'];
    const LM_JP = ['', '巨大衝突クレーター', '多重環状侵食ドーム', '穿入蛇行大峡谷', '火山岩頸・放射状岩脈'];
    if (!land && !lake && cv(D.featSeafloor)) out.push(SEA_JP[cv(D.featSeafloor)]);
    if ((land || lake) && cv(D.featGlacDep)) out.push(GD_JP[cv(D.featGlacDep)]);
    if (land && fv(D.featBadland, 0.35)) out.push('バッドランド（悪地）');
    if (land && fv(D.featBajada, 0.35)) out.push('バハダ（合流扇状地帯）');
    if (land && cv(D.featStructDom)) out.push(SD_JP[cv(D.featStructDom)]);
    if (land && cv(D.featAridWind)) out.push(AW_JP[cv(D.featAridWind)]);
    if (cv(D.featLandmark)) out.push(LM_JP[cv(D.featLandmark)]);
    // V3.3 (SPEC 3.9): hydrological & coastal landforms
    const RF_JP = ['', 'サンゴ礁・堡礁', 'サンゴ礁・堡礁', '環礁（アトール）'], CO_JP = ['', 'バリアアイランド', '陸繋島（トンボロ）', '干潟・潮汐流路'], AR_JP = ['', 'プラヤ（塩原）', 'ワジ（涸れ川）'];
    if (!land && !lake && cv(D.featReef)) out.push(RF_JP[cv(D.featReef)]);
    if (!land && !lake && cv(D.featCoast)) out.push(CO_JP[cv(D.featCoast)]);
    if (land && cv(D.featArid2)) out.push(AR_JP[cv(D.featArid2)]);
    if (land && fv(D.featOutwash, 0.35)) out.push('アウトウォッシュ平原');
    if (land && fv(D.featInDelta, 0.35)) out.push('内陸デルタ');
    if ((land || lake) && cv(D.featRift)) out.push('構造地溝湖列');
    // V3.3.4 (SPEC 3.10): volcanic & dam landforms
    if ((land || lake) && cv(D.featCollapse)) out.push(cv(D.featCollapse) === 2 ? (lake ? '堰き止め湖' : '堰き止め湖の湖盆') : '山体崩壊（流れ山）');
    if (land && cv(D.featMonoVolc)) out.push('単成火山群（スコリア丘）');
    if ((land || lake) && cv(D.featMaar)) out.push('マール（火口湖）');
    if (land && fv(D.featIgnimbrite, 0.3)) out.push('火砕流台地（イグニンブライト）');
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
      const spd = hyp2(cu, cv);
      if (up > 0.2) out.push('沿岸湧昇域');
      if (dts > 1.2 && spd > 0.25) out.push('暖流');
      else if (dts < -1.2 && spd > 0.2) out.push('寒流');
    }
    return [...new Set(out)];
  }

  /* ======================= style switching & bake cache ======================= */
  function showStyle() {
    const vox = isHex();
    cv2.style.display = vox ? 'none' : 'block';
    glcv.style.display = vox ? 'block' : 'none';
    if (hud) hud.style.display = vox ? '' : 'none';
    cv2.style.cursor = editOn() ? 'crosshair' : 'grab';
    needDraw = true;
  }
  const baseKey = () => (isOld() ? 'old_' + st.abstr : isAer() ? 'aerial' + mi() : 'hex');
  const ovKey = () => 'ov_' + st.base + (st.base === 'elev' || st.base === 'tect' || st.base === 'soil' ? '' : '_' + mi()); // static layers: one bake
  const OV_RASTER = { elev: 1, tect: 1, soil: 1, temp: 1, prec: 1, sst: 1, biome: 1 };
  const cache = {};
  function dropBakes() { for (const q in cache) delete cache[q]; bjob = null; preview = null; lastAer = null; oldHi = null; if (det) det = null; job = null; }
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
          // V3.4.2b (SPEC 8.4): progressive bake. Stage 1: the same renderer on a ½-scale canvas (¼ of the pixels,
          // river layer cache bypassed) is shown at once; stage 2: the full-resolution bake runs in ~14 ms slices
          // (runBase) and replaces it — that bake is the unchanged v3.4.2a one, so its pixels are identical.
          // Month / view / seed / style changes cancel stage 2 (a new preview or a restart replaces it).
          if (!bjob || bjob.key !== key) {
            const m = mi(), D0 = D;
            const g = (function* () {
              let pr = preview && preview.key === key && preview.D === D0 ? preview : null;
              if (!pr) {
                // stage 1 (½ scale, sliced at ~40 ms; the appearance of the month comes precomputed from the worker)
                const pre = D0._appPre;
                const app = pre && pre.m === m ? pre.app : S.appearance(D0, m);
                if (pre) delete D0._appPre;
                yield;
                const pv = Lab.canvas(Math.max(1, Math.round(GW * k * 0.5)), Math.max(1, Math.round(GH * k * 0.5)));
                yield* renderAerialGen(D0, app, pv, 0, 0, GW, GH, false, true, true);
                pr = preview = { key, D: D0, cv: pv, app };
                needDraw = true;
                bjob.stage = 2;
                yield;
              }
              // stage 2 (full resolution, ~14 ms slices) — the unchanged v3.4.2a bake
              bjob.stage = 2;
              yield* renderAerialGen(D0, pr.app, cv, 0, 0, GW, GH, false, true);
              cache[key] = cv;
              if (preview === pr) preview = null;
            })();
            bjob = { key, g, hq: true, stage: preview && preview.key === key && preview.D === D ? 2 : 1 };
          }
        } else if (!bjob || bjob.key !== key) {
          // another month is already on screen: bake this one in slices across frames (UI stays live)
          const g = (function* () { const app = S.appearance(D, mi()); yield; yield* renderAerialGen(D, app, cv, 0, 0, GW, GH, false, true); cache[key] = cv; })();
          bjob = { key, g };
        }
      }
      if (st.base !== 'none' && OV_RASTER[st.base] && !cache[ovKey()]) cache[ovKey()] = dataImage(D, st.base, mi());
    } else if (isHex() && voxDirty) buildHex();
    if (!isAer() && bjob && bjob.hq) bjob = null; // style change: stop stage 2 (restarted on return to aerial)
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
  let job = null, detTimer = 0, det = null, detStatus = '', bjob = null, lastAer = null, preview = null, hqTimer = 0;
  // V3.4.2b: a view change (zoom / pan) stops the stage-2 full-resolution bake at once; it restarts from the start
  // once the view has been still for 350 ms (the ½-scale preview stays on screen meanwhile)
  function pauseHQ() {
    if (!bjob || !bjob.hq) return;
    bjob = null;
    clearTimeout(hqTimer);
    hqTimer = setTimeout(() => { if (D && isAer()) { ensureStyle(); wake(); } }, 350);
  }
  function runBase(budget) {
    if (!bjob) return false;
    const t0 = performance.now();
    try {
      while (performance.now() - t0 < budget) {
        if (bjob.g.next().done) { bjob = null; needDraw = true; scheduleDetail(0); if (st.base !== 'none') ensureStyle(); break; }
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
    const key = baseKey(), okey = st.base !== 'none' && OV_RASTER[st.base] ? ovKey() : null;
    if (reuse && det.imgs[key] && det.imgs[key].done && (!okey || det.imgs[okey])) return;
    job = (function* () {
      if (!reuse) {
        const nd = { ...r, FS: null, imgs: {}, app: {} };
        detStatus = 'SIMULATING';
        nd.FS = yield* S.detailGen(D, r.rx0, r.ry0, r.rw, r.rh, r.fw, r.fh);
        det = nd;
      }
      if (!det.imgs[key] || !det.imgs[key].done) yield* bakeDetail(det, key);
      if (okey && !det.imgs[okey]) { yield; det.imgs[okey] = { cv: dataImage(det.FS, st.base, mi()), done: true }; }
      detStatus = '';
    })();
    wake(); // the frame loop sleeps when idle: pump the job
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
  function draw2D(target) {
    let key = baseKey();
    let base = cache[key];
    if (!base && isAer() && preview && preview.key === key && preview.D === D) base = preview.cv; // V3.4.2b: ½-scale stage 1
    if (!base && isAer() && lastAer && cache[lastAer]) { key = lastAer; base = cache[key]; } // previous month while the new one bakes
    if (!base && !target && isAer() && bjob && bjob.hq && bjob.stage === 1) return; // V3.4.2b: keep the last frame until stage 1 is ready
    const c = target || c2;
    const prev = c2;
    c2 = c;
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (isOld()) {
      const g = c.createRadialGradient(cv2.width / 2, cv2.height / 2, 0, cv2.width / 2, cv2.height / 2, hyp2(cv2.width, cv2.height) / 2);
      g.addColorStop(0, '#2a1d14');
      g.addColorStop(1, '#0d0906');
      c.fillStyle = g;
    } else c.fillStyle = '#07090c';
    c.fillRect(0, 0, cv2.width, cv2.height);
    if (!base) { c2 = prev; return; }
    if (isAer()) lastAer = key;
    needDraw = false;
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
      // A. base-surface layer (exclusive): raster + the lines that belong to it
      if (st.base !== 'none') {
        const ov = cache[ovKey()];
        if (ov) blitView(ov, st.baseAlpha);
        const dov = det && det.imgs[ovKey()];
        if (dov) blitRegion(dov.cv, det.rx0, det.ry0, det.rw, det.rh, st.baseAlpha);
        c.globalAlpha = 1;
        overlayVectors(FS, st.base);
      }
      // B. vector overlays (any combination)
      if (st.vec.contour) overlayVectors(FS, 'contour');
      if (st.vec.hydro) drawHydro(FS);
      if (st.vec.crust) overlayVectors(FS, 'crust');
      tacticalHud();
    } else if (isOld() && oldHi && oldHi.key === key && oldHi.z > view.z * 0.7 && oldHi.z < view.z * 1.5) blitRegion(oldHi.cv, oldHi.rx0, oldHi.ry0, oldHi.rw, oldHi.rh);
    if (st.vec.labels || editOn()) drawPlaces();
    if (pin) {
      const [x, y] = toScr(pin.x, pin.y), s = dpr;
      c.save(); c.beginPath(); c.rect(rect.x * s, rect.y * s, rect.w * s, rect.h * s); c.clip();
      c.fillStyle = '#22d3ee'; c.strokeStyle = '#0b1117'; c.lineWidth = 1.5 * s;
      c.beginPath(); c.arc(x * s, (y - 12) * s, 6 * s, Math.PI * 0.85, Math.PI * 2.15); c.lineTo(x * s, y * s); c.closePath(); c.fill(); c.stroke();
      c.fillStyle = '#0b1117'; c.beginPath(); c.arc(x * s, (y - 12) * s, 2.2 * s, 0, 6.283); c.fill();
      c.restore();
    }
    c.strokeStyle = isOld() ? 'rgba(0,0,0,0)' : 'rgba(240,236,224,0.25)';
    c.lineWidth = 1;
    c.strokeRect(rect.x * dpr + 0.5, rect.y * dpr + 0.5, rect.w * dpr - 1, rect.h * dpr - 1);
    c2 = prev;
    updateStatus();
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
  // fine sand grain: a 96 × 96 tile of per-pixel alpha 0.6–1 (hash noise), built once
  let grainT = null;
  function grainTile() {
    if (grainT) return grainT;
    grainT = Lab.canvas(96, 96);
    const g = grainT.getContext('2d'), im = g.createImageData(96, 96);
    for (let k = 0; k < 96 * 96; k++) { im.data[4 * k] = im.data[4 * k + 1] = im.data[4 * k + 2] = 255; im.data[4 * k + 3] = Math.round(255 * (0.6 + 0.4 * hash2(k % 96, (k / 96) | 0))); }
    g.putImageData(im, 0, 0);
    return grainT;
  }
  // V3.3.1 (SPEC 5.1): height above the water surface, z_topo − z_water, as one continuous function for every cut and
  // "never over water" test: min(z_topo, 0.02·(0.5 − lakeF), 0.02·(0.4 − lagF)). Its zero line is the drawn sea coast
  // (z_topo = 0) AND the drawn shore of every lake / salt lake (lakeF = 0.5, highland lakes with z_lake > 0 included)
  // and lagoon — on the detail grid the bicubic lake-bed relief no longer leaves stubs of channel, bars or oxbows
  // standing on a lake surface.
  function riverZ(FS) {
    const wz = (z, lf, lg) => Math.min(z, 0.02 * (0.5 - lf), 0.02 * (0.4 - lg));
    const base = (x, y) => wz(S.samp(D.H, GW, GH, x, y), S.samp(D.lakeF, GW, GH, x, y), D.lagF ? S.samp(D.lagF, GW, GH, x, y) : 0);
    if (!FS.detail) return base;
    return (x, y) => {
      const fx = (x + 0.5 - FS.x0) / FS.cs - 0.5, fy = (y + 0.5 - FS.y0) / FS.cs - 0.5;
      return fx >= 0 && fy >= 0 && fx <= FS.w - 1 && fy <= FS.h - 1 ? wz(S.samp(FS.H, FS.w, FS.h, fx, fy), S.samp(FS.lakeF, FS.w, FS.h, fx, fy), FS.lagF ? S.samp(FS.lagF, FS.w, FS.h, fx, fy) : 0) : base(x, y);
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
    const TH = 0, step = FS.detail ? Math.max(0.08, FS.cs * 0.8) : 0.45; // cut exactly at z_topo = z_water (sea, lake, lagoon)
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
        const L = hyp2(b[0] - a[0], b[1] - a[1]), ns = Math.min(24, Math.max(1, Math.ceil(L / step)));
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
        if (r.ce) cur.tail = r.ce[i] + hyp2(b[0] - ex, b[1] - ey); // channel length still to the true mouth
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
  // V3.3.2 (SPEC 5.1 (4)): smooth channel centre lines for drawing. The simulated path is a cell-to-cell polyline
  // (kinks every cell, read as a road on zoom). Per drawing scale (vertex spacing ds ≈ 3 px, in base cells):
  //  1. two passes of a 1-2-1 average of the interior vertices (ends fixed) remove the grid kinks;
  //  2. Catmull–Rom resampling at spacing ds, interpolating W, order, taper / flare / mix;
  //  3. micro-meanders: a lateral offset a·W·(0.8 sin(2πs/λ + φ1) + 0.2 sin(2πs/0.53λ + φ2) + 0.9 sin(2πs/3.1λ + 1.7φ1)),
  //     λ = 11 W, a = 0.72 on flat reaches → 0.12 at slope ≥ 3 %, faded out over 1.5 λ at both ends and where λ < 4 ds
  //     (not resolvable at this scale);
  //  4. a tributary end (flag 1) is snapped onto the nearest dense vertex of the receiving channel, so the junction
  //     still meets the (now displaced) trunk centre line.
  // The result is cached per river-run set and spacing bucket; the simulation's river data are untouched.
  function denseRuns(runs, ds) {
    const bucket = Math.round(Math.log2(ds) * 4) / 4;
    runs._dense = runs._dense || new Map();
    const hit = runs._dense.get(bucket);
    if (hit) return hit;
    ds = Math.pow(2, bucket);
    const kmU = D.km * 1000;
    const out = [];
    for (const run of runs) {
      const P = run.pts, n = P.length;
      // 1. kink removal (positions only)
      let xs = P.map((q) => q[0]), ys = P.map((q) => q[1]);
      for (let it = 0; it < 2 && n > 2; it++) {
        const nx = xs.slice(), ny = ys.slice();
        for (let i = 1; i < n - 1; i++) { nx[i] = 0.25 * xs[i - 1] + 0.5 * xs[i] + 0.25 * xs[i + 1]; ny[i] = 0.25 * ys[i - 1] + 0.5 * ys[i] + 0.25 * ys[i + 1]; }
        xs = nx; ys = ny;
      }
      // 2. Catmull–Rom resampling
      const pts = [], src = [], tt = [];
      for (let k = 0; k < n - 1; k++) {
        const k0 = Math.max(0, k - 1), k2 = k + 1, k3 = Math.min(n - 1, k + 2);
        const L = hyp2(xs[k2] - xs[k], ys[k2] - ys[k]), ns = Math.min(24, Math.max(1, Math.ceil(L / ds)));
        for (let q = 0; q < ns; q++) {
          const t = q / ns, t2 = t * t, t3 = t2 * t;
          const cr = (a, b, c2, d) => 0.5 * (2 * b + (-a + c2) * t + (2 * a - 5 * b + 4 * c2 - d) * t2 + (-a + 3 * b - 3 * c2 + d) * t3);
          const a = P[k], b = P[k2];
          const fl = q === 0 ? a[4] : a[4] >= 2 && b[4] >= 2 ? b[4] : 0;
          pts.push([cr(xs[k0], xs[k], xs[k2], xs[k3]), cr(ys[k0], ys[k], ys[k2], ys[k3]), a[2] + (b[2] - a[2]) * t, q === 0 ? a[3] : b[3], fl]);
          src.push(k); tt.push(t);
        }
      }
      pts.push([xs[n - 1], ys[n - 1], P[n - 1][2], P[n - 1][3], P[n - 1][4]]); src.push(n - 2); tt.push(1);
      const m = pts.length;
      const lerpA = (arr) => {
        if (!arr) return null;
        const r = new Float32Array(m);
        for (let i = 0; i < m; i++) { const k = src[i]; r[i] = arr[k] + (arr[Math.min(n - 1, k + 1)] - arr[k]) * tt[i]; }
        return r;
      };
      // 3. micro-meanders
      const s = new Float32Array(m);
      for (let i = 1; i < m; i++) s[i] = s[i - 1] + hyp2(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      const S1 = s[m - 1], ph1 = hash2(Math.round(P[0][0] * 13), Math.round(P[0][1] * 13)) * 6.283, ph2 = hash2(Math.round(P[0][1] * 7), Math.round(P[0][0] * 11)) * 6.283;
      const ox = new Float32Array(m), oy = new Float32Array(m);
      for (let i = 1; i < m - 1; i++) {
        const Wc = pts[i][2] / kmU, lam = 11 * Wc; // cells
        if (lam < 4 * ds) continue;
        const sl = S.samp(D.SL, GW, GH, pts[i][0], pts[i][1]) * D.kz;
        const fade = smooth(0, 1.5 * lam, s[i]) * smooth(0, 1.5 * lam, S1 - s[i]) * smooth(4 * ds, 8 * ds, lam);
        const amp = (0.12 + 0.6 * smooth(0.03, 0.004, sl)) * Wc * fade;
        if (amp <= 0) continue;
        const tx = pts[i + 1][0] - pts[i - 1][0], ty = pts[i + 1][1] - pts[i - 1][1], tl = hyp2(tx, ty) || 1;
        // (bend radius stays ≥ ≈ 2.5 W, as in natural meanders)
        const off = amp * (0.8 * Math.sin((6.283 * s[i]) / lam + ph1) + 0.2 * Math.sin((6.283 * s[i]) / (0.53 * lam) + ph2) + 0.9 * Math.sin((6.283 * s[i]) / (3.1 * lam) + ph1 * 1.7));
        ox[i] = (-ty / tl) * off; oy[i] = (tx / tl) * off;
      }
      for (let i = 0; i < m; i++) { pts[i][0] += ox[i]; pts[i][1] += oy[i]; }
      const o = Object.assign({}, run, { pts, flare: lerpA(run.flare), mix: lerpA(run.mix), src: run });
      out.push(o);
    }
    // 4. tributary ends onto the receiving channel's displaced centre line
    const G = new Map(), key = (x, y) => (Math.floor(x) & 0xffff) * 65536 + (Math.floor(y) & 0xffff);
    out.forEach((r, ri) => r.pts.forEach((q, i) => { const k = key(q[0], q[1]); let a = G.get(k); if (!a) G.set(k, (a = [])); a.push(ri, i); }));
    out.forEach((r, ri) => {
      const p = r.pts, e = p[p.length - 1];
      if (p.length < 3 || e[4] !== 1) return;
      let best = 1.5, bx = 0, by = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const a = G.get(key(e[0] + dx, e[1] + dy));
        if (a) for (let j = 0; j < a.length; j += 2) {
          if (a[j] === ri) continue;
          const q = out[a[j]].pts[a[j + 1]], d = hyp2(q[0] - e[0], q[1] - e[1]);
          if (d < best && q[2] >= e[2]) { best = d; bx = q[0] - e[0]; by = q[1] - e[1]; }
        }
      }
      if (best >= 1.5) return;
      // shift the last stretch (≈ 3 widths, at least 0.6 cell) smoothly onto the trunk vertex
      const Lb = Math.max(0.6, (3 * e[2]) / kmU);
      let acc = 0;
      for (let i = p.length - 1; i >= 0; i--) {
        if (i < p.length - 1) acc += hyp2(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
        if (acc > Lb) break;
        const f = smooth(Lb, 0, acc);
        p[i][0] += bx * f; p[i][1] += by * f;
      }
    });
    if (runs._dense.size > 6) runs._dense.clear();
    runs._dense.set(bucket, out);
    return out;
  }
  function mouthShape(run, zAt, kmU, TH) {
    const p = run.pts, n = p.length, e = p[n - 1];
    const Wm = e[2], o = e[3];
    if (o < 2 && Wm < 25) return;
    const dl = new Float32Array(n);
    dl[n - 1] = (run.tail || 0) * kmU; // measured from the river's real mouth (estuary carved in the detail grid)
    for (let i = n - 2; i >= 0; i--) dl[i] = dl[i + 1] + hyp2(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]) * kmU;
    // a DeltaRCM delta at this mouth? (its distributary network is drawn from the simulation, not here)
    const isDelta = (D.deltas || []).some((d) => hyp2(d.mx - e[0], d.my - e[1]) < 4);
    const Le = Math.max(6000, 25 * Wm); // estuary convergence length (m)
    run.flare = new Float32Array(n).fill(1);
    run.mix = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      // Savenije (2005): W(x) = W_r + (W_m − W_r)·exp(−x / L_b), W_m ≈ 3.4 W_r (1.35 W_r on a delta; V3.3.5) — the same funnel is carved into the bed
      run.flare[i] = 1 + (isDelta ? 0.35 : 2.4) * Math.exp(-dl[i] / (Le * 0.3));
      run.mix[i] = 0.75 * smooth(Le * 1.3, 0, dl[i]);
    }
  }
  // local-frame helpers: braid reach (axis + normals, cells across) and delta grid (origin, axis) → base coords
  // V3.3.2 (SPEC 5.8 (3)): braided reach as a continuous surface instead of per-cell quads. The Murray–Paola wet
  // levels (0 bar / 1 anabranch / 2 main thread) become a smooth field f: f0 = 0 / 0.9 / 1.8, Gaussian blur σ ≈ 0.7
  // cells across and 1.6 cells along the flow (threads are long and narrow), blended over the first and last 4 rows
  // into one channel of the river's width on the axis (the single channel enters and leaves through a funnel), plus
  // value noise (amplitude 0.35) so bar edges are lobate, not straight. Per pixel of an upsampled image (U px per
  // cell): dry gravel / sand (light, grained) → wet margin (darker) → shallow water (green-grey) → deep thread
  // (dark), smoothstep transitions; sparse vegetated patches on the oldest (driest, noisiest) bar tops outside
  // winter. The image is drawn row by row with the local axis frame (affine strips overlapping 35 %), clipped to the
  // plain polygon, whose ends taper to the channel width. Cached per braid, scale bucket and ice state.
  function braidImage(B, U, ice, winter) {
    const key = U + (ice ? 'i' : '') + (winter ? 'w' : '');
    if (B._img && B._img.key === key) return B._img;
    const { NX, NY, wet } = B, kmU = D.km * 1000;
    const f = new Float32Array(NX * NY), t = new Float32Array(NX * NY);
    for (let i = 0; i < NX * NY; i++) f[i] = wet[i] === 2 ? 1.8 : wet[i] === 1 ? 0.9 : 0;
    const kx = [0.06, 0.24, 0.4, 0.24, 0.06], ky = [];
    for (let d = -4; d <= 4; d++) ky.push(Math.exp(-(d * d) / (2 * 1.6 * 1.6)));
    const sy = ky.reduce((a, b) => a + b, 0);
    for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) { let a = 0; for (let d = -2; d <= 2; d++) a += f[y * NX + clamp(x + d, 0, NX - 1)] * kx[d + 2]; t[y * NX + x] = a; }
    for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) { let a = 0; for (let d = -4; d <= 4; d++) a += t[clamp(y + d, 0, NY - 1) * NX + x] * ky[d + 4]; f[y * NX + x] = a / sy; }
    const xc = NX / 2 - 0.5, wc = Math.max(0.7, (0.5 * B.W) / (B.c * kmU)), kE = Math.min(NY / 3, Math.max(4, 3 * NX));
    // V3.3.3: the active braid belt wanders and breathes along the reach (half-width 45–100 % of the plain, centre
    // offset ≤ ±30 % of the half-width, wavelengths ≈ 4 and 9 plain widths) — outside it the field fades out
    const seed0 = Math.round(B.ax[0] * 31 + B.ay[0] * 17);
    const vn1 = (t, s0) => { const t0 = Math.floor(t), ft = t - t0, st = ft * ft * (3 - 2 * ft); return hash2(t0 * 7 + s0 + seed0, s0) * (1 - st) + hash2((t0 + 1) * 7 + s0 + seed0, s0) * st; };
    for (let y = 0; y < NY; y++) {
      const hw = (0.45 + 0.55 * (0.6 * vn1(y / (4 * NX), 3) + 0.4 * vn1(y / (1.7 * NX), 5))) * (NX / 2);
      const oc = xc + 0.6 * (vn1(y / (9 * NX), 7) - 0.5) * (NX / 2 - hw);
      for (let x = 0; x < NX; x++) f[y * NX + x] *= smooth(hw + 1.5, hw - 1, Math.abs(x - oc));
    }
    for (let y = 0; y < NY; y++) {
      const e = smooth(0, kE, y) * smooth(0, kE, NY - 1 - y);
      if (e >= 1) continue;
      for (let x = 0; x < NX; x++) { const u = (x - xc) / wc; f[y * NX + x] = f[y * NX + x] * e + 1.8 * Math.exp(-u * u * 1.4) * (1 - e); }
    }
    const fAt = (x, y) => {
      x = clamp(x, 0, NX - 1.001); y = clamp(y, 0, NY - 1.001);
      const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * NX + x0;
      return (f[i] * (1 - fx) + f[i + 1] * fx) * (1 - fy) + (f[i + NX] * (1 - fx) + f[i + NX + 1] * fx) * fy;
    };
    const seed = Math.round(B.ax[0] * 31 + B.ay[0] * 17);
    const vn = (x, y, s0) => {
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, sx = fx * fx * (3 - 2 * fx), sy2 = fy * fy * (3 - 2 * fy);
      const h = (a, b) => hash2(a * 7 + s0 + seed, b * 13 - s0);
      return (h(x0, y0) * (1 - sx) + h(x0 + 1, y0) * sx) * (1 - sy2) + (h(x0, y0 + 1) * (1 - sx) + h(x0 + 1, y0 + 1) * sx) * sy2;
    };
    // two opaque images: colour, and opacity coded as grey (composited per pixel after the strips, see drawBraids)
    const IW = NX * U, IH = NY * U, cv = Lab.canvas(IW, IH), g = cv.getContext('2d'), img = g.createImageData(IW, IH), d = img.data;
    const av = Lab.canvas(IW, IH), ga = av.getContext('2d'), imgA = ga.createImageData(IW, IH), da = imgA.data;
    const DRY = [152, 148, 128], MARG = [112, 112, 94], SHW = [70, 88, 82], DEEP = ice ? [176, 194, 206] : [38, 56, 58], VEG = [86, 100, 62];
    const SH = ice ? [186, 200, 210] : SHW;
    for (let v = 0; v < IH; v++) {
      const y = v / U;
      for (let u = 0; u < IW; u++) {
        const x = u / U - 0.5;
        const n1 = vn(x * 1.1, y * 0.45, 1) * 0.65 + vn(x * 2.6, y * 1.1, 2) * 0.35;
        const fb = fAt(x, y), ff = fb + 0.7 * (n1 - 0.5);
        const gr = (hash2(u + seed, v * 3 + 1) - 0.5) * 14;
        let r = DRY[0] + gr, gg = DRY[1] + gr, b = DRY[2] + gr * 0.8;
        if (!winter && ff < 0.35) { const k = smooth(0.5, 0.68, vn(x * 0.7, y * 0.3, 5)) * smooth(0.35, 0.05, ff) * 0.9; r += (VEG[0] - r) * k; gg += (VEG[1] - gg) * k; b += (VEG[2] - b) * k; }
        let k = smooth(0.42, 0.6, ff); r += (MARG[0] - r) * k; gg += (MARG[1] - gg) * k; b += (MARG[2] - b) * k;
        k = smooth(0.62, 0.82, ff); r += (SH[0] - r) * k; gg += (SH[1] - gg) * k; b += (SH[2] - b) * k;
        k = smooth(1.05, 1.5, ff); r += (DEEP[0] - r) * k; gg += (DEEP[1] - gg) * k; b += (DEEP[2] - b) * k;
        // V3.3.3 (SPEC 5.8 (8)): opacity — water opaque; dry gravel fades out with distance from the threads
        // (smoothed f → 0 at the plain margin), so the bars merge into the vegetation instead of ending at a hard edge
        const al = Math.max(smooth(0.5, 0.8, ff), 0.72 * smooth(0.02, 0.45, fb + 0.25 * (n1 - 0.5)));
        const o = (v * IW + u) * 4;
        d[o] = r; d[o + 1] = gg; d[o + 2] = b; d[o + 3] = 255;
        da[o] = da[o + 1] = da[o + 2] = 255 * al; da[o + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0); ga.putImageData(imgA, 0, 0);
    B._img = { key, cv, av };
    return B._img;
  }
  function drawBraids(c, X, Y, mpx, pc, cold, winter) {
    const kmU = D.km * 1000;
    for (const B of D.braids || []) {
      const cpx = B.c * pc; // px per local cell
      if (B.Bw * pc < 3) continue; // narrower than a few pixels: the single channel line already shows it
      const { ax, ay, nx, ny, NX, NY, wet } = B;
      const P = (x, y) => { const o = (x - NX / 2) * B.c; return [X(ax[y] + nx[y] * o), Y(ay[y] + ny[y] * o)]; };
      // braid plain: one smoothed polygon — per row the outermost wet cells ± 1 cell (5-row moving average),
      // tapering over the first / last 4 rows to the single channel's width, Catmull–Rom along both edges
      const lo = new Float32Array(NY), hi = new Float32Array(NY);
      for (let y = 0; y < NY; y++) {
        let a = NX, b = -1;
        for (let x = 0; x < NX; x++) if (wet[y * NX + x] >= 1) { if (x < a) a = x; b = x; }
        if (b < 0) { a = NX * 0.35; b = NX * 0.65; }
        lo[y] = a - 2.5; hi[y] = b + 2.5; // (V3.3.3: a wider clip; the image itself fades to 0 before it)
      }
      const sm = (A) => fmapS(A, (v, y) => { let s0 = 0, c0 = 0; for (let k = -2; k <= 2; k++) { const t = y + k; if (t >= 0 && t < NY) { s0 += A[t]; c0++; } } return clamp(s0 / c0, -0.5, NX - 0.5); });
      const L0 = sm(lo), H0 = sm(hi), edge = [];
      const xc = NX / 2 - 0.5, wc = Math.max(0.7, (0.5 * B.W) / (B.c * kmU)), kE = Math.min(NY / 3, Math.max(4, 3 * NX));
      for (let y = 0; y < NY; y++) {
        const e = smooth(0, kE, y) * smooth(0, kE, NY - 1 - y);
        L0[y] = L0[y] * e + (xc - wc * 1.2) * (1 - e); H0[y] = H0[y] * e + (xc + wc * 1.2) * (1 - e);
      }
      for (let y = 0; y < NY; y++) edge.push(P(L0[y], y));
      for (let y = NY - 1; y >= 0; y--) edge.push(P(H0[y], y));
      const pts = edge.length > 3 ? crPath(edge, 2) : edge, plain = new Path2D();
      pts.forEach((q, k) => (k ? plain.lineTo(q[0], q[1]) : plain.moveTo(q[0], q[1])));
      plain.closePath();
      // (V3.3.3: no flat plain fill and no margin stroke — the per-pixel opacity of the image blends it in)
      if (cpx < 0.3) continue;
      const ice = winter && cold(ax[0], ay[0]);
      const U = clamp(Math.round(cpx), 3, Math.max(3, Math.min(10, Math.floor(Math.sqrt(1.6e6 / (NX * NY))))));
      const im = braidImage(B, U, ice, winter);
      // V3.3.3: the strips are drawn OPAQUE into a colour and an opacity canvas (bounding box of the plain), so the
      // 35 % strip overlap never accumulates; the opacity is then applied per pixel and the result drawn once
      let bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9;
      for (const q of pts) { bx0 = Math.min(bx0, q[0]); by0 = Math.min(by0, q[1]); bx1 = Math.max(bx1, q[0]); by1 = Math.max(by1, q[1]); }
      bx0 = Math.max(0, Math.floor(bx0) - 2); by0 = Math.max(0, Math.floor(by0) - 2); bx1 = Math.min(c.canvas.width, Math.ceil(bx1) + 2); by1 = Math.min(c.canvas.height, Math.ceil(by1) + 2);
      const bw = bx1 - bx0, bh = by1 - by0;
      if (bw < 1 || bh < 1) continue;
      const CC = Lab.canvas(bw, bh), MC = Lab.canvas(bw, bh);
      for (const [cv2, src] of [[CC, im.cv], [MC, im.av]]) {
        const q = cv2.getContext('2d');
        if (cv2 === MC) { q.fillStyle = '#000'; q.fillRect(0, 0, bw, bh); }
        q.translate(-bx0, -by0);
        q.clip(plain);
        q.imageSmoothingEnabled = true;
        for (let y = 0; y < NY - 1; y++) {
          const o = P(-0.5, y), r1 = P(NX - 0.5, y), dn = P(-0.5, y + 1), dr = P(NX - 0.5, y + 1);
          const exx = (r1[0] - o[0]) / (NX * U), exy = (r1[1] - o[1]) / (NX * U);
          const eyx = ((dn[0] - o[0]) + (dr[0] - r1[0])) / (2 * U), eyy = ((dn[1] - o[1]) + (dr[1] - r1[1])) / (2 * U);
          q.save();
          q.transform(exx, exy, eyx, eyy, o[0], o[1]);
          const hh = Math.min(U * 1.35, NY * U - y * U);
          q.drawImage(src, 0, y * U, NX * U, hh, 0, 0, NX * U, hh);
          q.restore();
        }
      }
      const cg = CC.getContext('2d'), ci = cg.getImageData(0, 0, bw, bh), mi2 = MC.getContext('2d').getImageData(0, 0, bw, bh).data, cd = ci.data;
      for (let k = 3; k < cd.length; k += 4) cd[k] = Math.min(cd[k], mi2[k - 3]);
      cg.putImageData(ci, 0, 0);
      c.drawImage(CC, bx0, by0);
    }
  }
  // closed Catmull–Rom through screen points (sub points per span)
  function crPath(P, sub) {
    const n = P.length, out = [];
    for (let i = 0; i < n; i++) {
      const p0 = P[(i - 1 + n) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
      for (let s = 0; s < sub; s++) {
        const t = s / sub, t2 = t * t, t3 = t2 * t;
        const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
      }
    }
    return out;
  }
  // V3.3.3 (SPEC 5.8 (8)): DeltaRCM delta drawn as one continuous surface instead of overlapping discs (new land)
  // and straight segments (distributary links), which at ×16–32 became giant olive circles and zig-zag triangles.
  // In the delta's local grid (NG × NG cells of cu base cells; a rigid frame, so one affine transform):
  //   land field  L = 1 new lobe land (not already land on the drawn relief), 0.45 submerged mouth bar, else 0;
  //   channel field C = max √(share f) of the links through the cell (sampled along each link);
  // both Gaussian-blurred (σ ≈ 0.9 / 0.6 cells) plus value noise. Per pixel: L > 0.62 vegetated marsh, 0.5–0.62 wet
  // sand fringe, 0.3–0.5 shoal (α 0.45), else clear; channels (C > 0.3) cut through as water, the cut fading out over
  // the open sea. Cached per delta, pixels per cell U = clamp(round(cell px), 2, 10) and season.
  function deltaImage(Dl, U, zAt, winter) {
    const key = U + (winter ? 'w' : '');
    if (Dl._img && Dl._img.key === key && Dl._img.z === zAt) return Dl._img.cv;
    const { mx, my, dx, dy, cu, NG, IV0, land, links } = Dl, px = -dy, py = dx;
    const BX = (u, v) => mx + dx * (v - IV0) * cu + px * (u - NG / 2) * cu, BY = (u, v) => my + dy * (v - IV0) * cu + py * (u - NG / 2) * cu;
    const n = NG * NG, Lf = new Float32Array(n), Cf = new Float32Array(n), old = new Uint8Array(n);
    for (let v = 0; v < NG; v++) for (let u = 0; u < NG; u++) {
      const i = v * NG + u;
      old[i] = zAt(BX(u, v), BY(u, v)) > 0.0005 ? 1 : 0;
      if (v < IV0) continue;
      Lf[i] = land[i] === 2 ? (old[i] ? 0 : 1) : land[i] === 1 ? 0.45 : 0;
    }
    for (let k = 0; k < links.length; k += 5) {
      const f = Math.sqrt(links[k + 4]), u0 = links[k], v0 = links[k + 1], u1 = links[k + 2], v1 = links[k + 3];
      for (let q = 0; q <= 6; q++) {
        const u = Math.round(u0 + ((u1 - u0) * q) / 6), v = Math.round(v0 + ((v1 - v0) * q) / 6);
        if (u >= 0 && v >= 0 && u < NG && v < NG) Cf[v * NG + u] = Math.max(Cf[v * NG + u], f);
      }
    }
    const blur = (A, sg) => {
      const r = Math.ceil(2.5 * sg), ker = [];
      for (let d = -r; d <= r; d++) ker.push(Math.exp(-(d * d) / (2 * sg * sg)));
      const ks = ker.reduce((x, y) => x + y, 0), T = new Float32Array(n), O = new Float32Array(n);
      for (let v = 0; v < NG; v++) for (let u = 0; u < NG; u++) { let x = 0; for (let d = -r; d <= r; d++) x += A[v * NG + clamp(u + d, 0, NG - 1)] * ker[d + r]; T[v * NG + u] = x / ks; }
      for (let v = 0; v < NG; v++) for (let u = 0; u < NG; u++) { let x = 0; for (let d = -r; d <= r; d++) x += T[clamp(v + d, 0, NG - 1) * NG + u] * ker[d + r]; O[v * NG + u] = x / ks; }
      return O;
    };
    const LB = blur(Lf, 0.9), CB = blur(Cf, 0.6), OB = blur(Float32Array.from(old), 0.7);
    const at = (A, x, y) => {
      x = clamp(x, 0, NG - 1.001); y = clamp(y, 0, NG - 1.001);
      const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * NG + x0;
      return (A[i] * (1 - fx) + A[i + 1] * fx) * (1 - fy) + (A[i + NG] * (1 - fx) + A[i + NG + 1] * fx) * fy;
    };
    const seed = Math.round(mx * 29 + my * 13);
    const vn = (x, y, s0) => {
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      const h = (a, b) => hash2(a * 7 + s0 + seed, b * 13 - s0);
      return (h(x0, y0) * (1 - sx) + h(x0 + 1, y0) * sx) * (1 - sy) + (h(x0, y0 + 1) * (1 - sx) + h(x0 + 1, y0 + 1) * sx) * sy;
    };
    const IW = NG * U, cv = Lab.canvas(IW, IW), g = cv.getContext('2d'), img = g.createImageData(IW, IW), d = img.data;
    const MARSH = winter ? [118, 110, 86] : [88, 102, 62], WETS = [134, 130, 100], SHOAL = [150, 148, 120], WAT = [44, 62, 64];
    for (let iv = 0; iv < IW; iv++) {
      const y = iv / U - 0.5;
      for (let iu = 0; iu < IW; iu++) {
        const x = iu / U - 0.5, nz = vn(x * 0.9, y * 0.9, 1) * 0.6 + vn(x * 2.3, y * 2.3, 2) * 0.4;
        const l = at(LB, x, y) + 0.45 * (nz - 0.5), ch = at(CB, x, y) + 0.2 * (nz - 0.5), ol = at(OB, x, y);
        let r = SHOAL[0], gg = SHOAL[1], b = SHOAL[2], al = 0.45 * smooth(0.22, 0.4, l);
        let k = smooth(0.48, 0.58, l); r += (WETS[0] - r) * k; gg += (WETS[1] - gg) * k; b += (WETS[2] - b) * k; al += (0.95 - al) * k;
        k = smooth(0.58, 0.7, l); r += (MARSH[0] - r) * k; gg += (MARSH[1] - gg) * k; b += (MARSH[2] - b) * k;
        const gr = (hash2(iu + seed, iv * 3) - 0.5) * 10; r += gr; gg += gr; b += gr * 0.7;
        // channel water: through new land opaque, over the old land not at all, over open sea fading out
        const cw = smooth(0.26, 0.36, ch) * (1 - smooth(0.3, 0.7, ol));
        if (cw > 0) { const wa = Math.max(al, 0.55 * cw); r += (WAT[0] - r) * cw; gg += (WAT[1] - gg) * cw; b += (WAT[2] - b) * cw; al = al > 0.5 ? al : wa; }
        al *= 1 - smooth(0.35, 0.75, ol); // never paint over the existing coast / land
        const o = (iv * IW + iu) * 4;
        d[o] = r; d[o + 1] = gg; d[o + 2] = b; d[o + 3] = 255 * clamp(al, 0, 1);
      }
    }
    g.putImageData(img, 0, 0);
    Dl._img = { key, cv, z: zAt };
    return cv;
  }
  function drawDeltas(c, X, Y, mpx, pc, zAt, rgb, SHAL, winter) {
    for (const Dl of D.deltas || []) {
      const { mx, my, dx, dy, cu, NG, IV0 } = Dl;
      const px = -dy, py = dx;
      const cpx = cu * pc;
      if (cpx < 0.35) continue;
      const BX = (u, v) => mx + dx * (v - IV0) * cu + px * (u - NG / 2) * cu, BY = (u, v) => my + dy * (v - IV0) * cu + py * (u - NG / 2) * cu;
      const U = clamp(Math.round(cpx), 2, 10), im = deltaImage(Dl, U, zAt, winter);
      const o = [X(BX(-0.5, -0.5)), Y(BY(-0.5, -0.5))], eu = [X(BX(0.5, -0.5)) - o[0], Y(BY(0.5, -0.5)) - o[1]], ev = [X(BX(-0.5, 0.5)) - o[0], Y(BY(-0.5, 0.5)) - o[1]];
      c.save();
      c.transform(eu[0] / U, eu[1] / U, ev[0] / U, ev[1] / U, o[0], o[1]);
      c.imageSmoothingEnabled = true;
      c.drawImage(im, 0, 0);
      c.restore();
    }
  }
  // V3.4.2a (SPEC 11): river / water vector layer cache (one entry, whole-map view only). The vector phase blends
  // into the raster ('multiply' / 'overlay' soft layers), so it is not cached as pixels but as its exact canvas
  // command list: recorded on the first draw, replayed onto the new month's raster when the view, the map and the
  // river freeze state (winter flag + every cold() answer the draw asked for) are unchanged → identical pixels.
  let rivCache = null, rcHits = 0, rcMiss = 0, rcSeg = 0;
  // compact command list: one Int32 per call (method index | argc << 8 | non-number-arg mask << 12), the numeric
  // arguments as Float64 (exact), other arguments (strings, canvases, gradients) and property names in a side list
  const RF = [], RFI = new Map(); // method functions by index; index -1 (0xff) = property set
  function cmdList() { return { code: new Int32Array(1 << 16), nc: 0, num: new Float64Array(1 << 17), nn: 0, obj: [], sm: new Map() }; }
  // V3.4.2b (SPEC 11): memory of the one cache entry — equal strings (colours) are stored once (interned while
  // recording), and a full-size layer composited by drawImage(layer, dx, dy) at the identity transform is kept as its
  // non-empty 64 × 64 tiles only (a fully transparent source pixel leaves the destination unchanged under every
  // composite mode used, so drawing the tiles at their positions gives the same pixels as drawing the layer)
  const TILE = 64;
  function tileSnap(src) {
    // occupancy is read from a 1:1 copy in a read-optimised canvas (the layer itself is left as it is)
    const W = src.width, H = src.height, rb = Lab.canvas(W, H), rg = rb.getContext('2d', { willReadFrequently: true });
    rg.drawImage(src, 0, 0);
    const a = rg.getImageData(0, 0, W, H).data, tiles = [];
    for (let ty = 0; ty < H; ty += TILE)
      for (let tx = 0; tx < W; tx += TILE) {
        const tw = Math.min(TILE, W - tx), th = Math.min(TILE, H - ty);
        let any = false;
        for (let y = ty; y < ty + th && !any; y++) for (let o = (y * W + tx) * 4 + 3, e = o + tw * 4; o < e; o += 4) if (a[o]) { any = true; break; }
        if (!any) continue;
        const t = Lab.canvas(tw, th);
        t.getContext('2d').drawImage(src, tx, ty, tw, th, 0, 0, tw, th); // 1:1 copy onto transparent = exact
        tiles.push(t, tx, ty);
      }
    return { tiles };
  }
  function sparseDraw(snap, dx, dy) { const T = snap.tiles; for (let k = 0; k < T.length; k += 3) this.drawImage(T[k], dx + T[k + 1], dy + T[k + 2]); }
  const isLayer = (v) => v && typeof v.width === 'number' && typeof v.getContext === 'function' && v.width * v.height >= 65536;
  function cmdOp(L, word) { if (L.nc === L.code.length) { const t = new Int32Array(L.nc * 2); t.set(L.code); L.code = t; } L.code[L.nc++] = word; }
  function cmdArg(L, v) {
    if (typeof v === 'number') { if (L.nn === L.num.length) { const t = new Float64Array(L.nn * 2); t.set(L.num); L.num = t; } L.num[L.nn++] = v; return 0; }
    if (typeof v === 'string') { const u = L.sm.get(v); if (u !== undefined) v = u; else L.sm.set(v, v); }
    L.obj.push(Array.isArray(v) ? v.slice() : v); return 1;
  }
  function recordingCtx(ctx, L) {
    return new Proxy(ctx, {
      get(t, k) {
        const v = t[k];
        if (typeof v !== 'function') return v;
        let fi = RFI.get(v);
        if (fi === undefined) { fi = RF.length; RF.push(v); RFI.set(v, fi); }
        if (v === t.drawImage) return (...a) => {
          if (a.length === 3 && isLayer(a[0]) && Number.isInteger(a[1]) && Number.isInteger(a[2]) && t.getTransform().isIdentity) {
            let si = RFI.get(sparseDraw);
            if (si === undefined) { si = RF.length; RF.push(sparseDraw); RFI.set(sparseDraw, si); }
            cmdArg(L, tileSnap(a[0])); cmdArg(L, a[1]); cmdArg(L, a[2]);
            cmdOp(L, si | (3 << 8) | (1 << 12));
          } else {
            let mask = 0;
            for (let q = 0; q < a.length; q++) mask |= cmdArg(L, a[q]) << q;
            cmdOp(L, fi | (a.length << 8) | (mask << 12));
          }
          return v.apply(t, a);
        };
        return (...a) => {
          let mask = 0;
          for (let q = 0; q < a.length; q++) mask |= cmdArg(L, a[q]) << q;
          cmdOp(L, fi | (a.length << 8) | (mask << 12));
          return v.apply(t, a);
        };
      },
      set(t, k, v) { L.obj.push(k); cmdOp(L, 0xff | (cmdArg(L, v) << 12)); t[k] = v; return true; },
    });
  }
  function replayCmds(ctx, L, i0 = 0, i1 = L.nc, pn0 = 0, po0 = 0) {
    const code = L.code, num = L.num, obj = L.obj, a = [];
    let pn = pn0, po = po0;
    for (let i = i0; i < i1; i++) {
      const w = code[i], fi = w & 0xff;
      if (fi === 0xff) { const k = obj[po++]; ctx[k] = (w >> 12) & 1 ? obj[po++] : num[pn++]; continue; }
      const n = (w >> 8) & 15, mask = w >> 12;
      a.length = n;
      for (let q = 0; q < n; q++) a[q] = (mask >> q) & 1 ? obj[po++] : num[pn++];
      RF[fi].apply(ctx, a);
    }
  }
  function* renderAerialGen(FS, app, cv, rx0, ry0, rw, rh, isDetail, sliced, noRC) {
    const c = cv.getContext('2d'), MW = cv.width, MH = cv.height;
    const fw = FS.w, fh = FS.h, sxF = fw / MW, syF = fh / MH;
    // V3.4.1 (SPEC 8.4): the sun follows the latitude and the month — the azimuth stays at the cartographic upper left
    // (relief is read correctly), the elevation is 0.8 × the noon elevation 90° − |φ − δ| (mid-morning, 10°…62°); the
    // hillshade uses a softened elevation (27°…45°) so the relief stays readable in every season
    const mN = mi(), declS = mN < 12 ? 23.44 * Math.sin((2 * Math.PI * (284 + 15 + 30.44 * mN)) / 365) : 0;
    const AZL = hyp2(0.5, 0.62), AZX = -0.5 / AZL, AZY = -0.62 / AZL, DEG = Math.PI / 180;
    let lx = 0, ly = 0, lz = 1, lxT = 0, lyT = 0, lzT = 1, Lsh = 1;
    const sunRow = (byB) => {
      const phi = clamp(D.phiC + (0.5 - (byB + 0.5) / GH) * D.latSpan, -85, 85), hN = 90 - Math.abs(phi - declS);
      const hT = clamp(0.8 * hN, 10, 62), hH = clamp(0.55 * hT + 17, 27, 45);
      lz = Math.sin(hH * DEG); lx = AZX * Math.cos(hH * DEG); ly = AZY * Math.cos(hH * DEG);
      lzT = Math.sin(hT * DEG); lxT = AZX * Math.cos(hT * DEG); lyT = AZY * Math.cos(hT * DEG);
      Lsh = Math.cos(hT * DEG) / lzT; // shadow length per unit height
    };
    const Z = 20;
    const MUD = [62, 58, 42], SAND = [150, 138, 106], SNOW = [222, 226, 232], SALT = [214, 208, 192], LAKE = [26, 46, 58], ICEW = [178, 196, 208];
    const DEEP = [10, 19, 30], MIDW = [16, 30, 44], SHAL = [32, 50, 56], COAST = [52, 68, 64], SEAICE = [196, 206, 214];
    const AU1 = [158, 50, 28], AU2 = [196, 112, 36], AU3 = [204, 166, 58];
    const ROOF = [[118, 114, 108], [128, 102, 88], [146, 140, 130], [94, 94, 98], [160, 154, 142]];
    const FIELD = [[92, 100, 62], [132, 120, 82], [108, 94, 70], [86, 98, 60], [142, 132, 94]];
    const FIELDW = [[150, 146, 128], [140, 128, 104], [128, 118, 98]];
    const { mid, grain, strata, crack, canopy } = TX;
    const cities = D.cities, hasCities = !!(cities && cities.length > 0), ms = mi() < 12 ? MSEASON[mi()] : -1, winter = ms === 3, autumn = ms === 2;
    const LG = FS.lagF, BE = FS.detail ? FS.beach : FS._beB || (FS._beB = S.blur(fmapS(FS.beach, (v) => v * 2.2), FS.w, FS.h, 1, 1)), SD = FS.sand, CL = FS.cliff, FA = FS.fan;
    const LAG = [34, 64, 62], GRAV = [148, 138, 118], CLIFF = [96, 90, 84], DUNE = [178, 164, 122], LEVEE = [138, 136, 96], BSW = [46, 60, 44];
    const DU = FS.dune, LV = FS.levee, TE = FS.terF, BS = FS.bswF;
    // real-size urban fabric: farm plots ≈ 420 × 260 m, city blocks ≈ 120 × 90 m (base-cell units); below ~3 px
    // a pattern would alias into a block grid, so it fades into its average colour instead
    const mPerPx = (rw / MW) * D.km * 1000, cellM = D.km * 1000;
    const FLx = 420 / cellM, FLy = 260 / cellM, BKx = 120 / cellM, BKy = 90 / cellM;
    const farmLod = smooth(2.5, 5, 260 / mPerPx), urbLod = smooth(2.5, 5, 90 / mPerPx);
    const tnA = smooth(1.2, 3, 1500 / mPerPx), tnB = smooth(1.2, 3, 400 / mPerPx); // stand-tone octave weights (fixed per bake)
    // crowns (V3.4.1, SPEC 8.4): real-size single crowns (Ø ≈ 10 m broadleaf / 6 m conifer) where they reach ≥ 1.8–3.2 px,
    // else the Li–Strahler four-component mix (sunlit / shaded crown, sunlit / shaded ground) of the stand
    const CX = new Float32Array(25), CY = new Float32Array(25), CR = new Float32Array(25), CH3 = new Float32Array(25), CC = new Uint8Array(25), CHt = new Float32Array(25);
    const Phi = (x) => 1 / (1 + Math.exp(-1.702 * x));
    const FAVG = (winter || autumn ? FIELDW : FIELD).reduce((a, c) => [a[0] + c[0], a[1] + c[1], a[2] + c[2]], [0, 0, 0]).map((v) => v / (winter || autumn ? FIELDW : FIELD).length);
    const Hh = FS.H, GXa = FS.GX, GYa = FS.GY, LK = FS.lakeF, SA = FS.saltF, Ua = FS.U, LDa = FS.LD, WDa = FS.WD;
    const csB = rw / fw; // base cells per FS cell
    const bw = isDetail ? Math.max(0.07, csB * 1.6) : 1; // beach width (base cells)
    // V3.3 fields of the new hydrological / coastal landforms (L3 masks → optical blends only) and world-space noise
    const PL = FS.playF, OW = FS.owF, ID = FS.idF, TD = FS.tidF, RF = FS.reefF, RL = FS.rlagF, BA = FS.barF;
    const cnz = Lab.Noise(D.seed + 909), aaC = rw / MW; // base cells per output pixel
    // river-mouth sediment plumes (V3.3): main sea mouths (W ≥ 60 m) fan out offshore over 0.8·L_c
    // (L_c = max(6 km, 25 W)) — river water → milky turquoise → the shallows, blended only into sea pixels
    const plumes = [];
    {
      const pcP = MW / rw;
      for (const run of riverRuns(FS, riverZ(FS), rx0, ry0, rw, rh)) {
        const q = run.pts, n = q.length, e = q[n - 1];
        if (!run.sea || n < 2 || e[2] < 60) continue;
        const Lp = (0.8 * Math.max(6000, 25 * e[2])) / (D.km * 1000);
        if (Lp * pcP < 5) continue;
        let ux = e[0] - q[n - 2][0], uy = e[1] - q[n - 2][1];
        const ul = hyp2(ux, uy) || 1;
        ux /= ul; uy /= ul;
        const hw0 = Math.max(0.15, (e[2] * (run.flare ? run.flare[n - 1] : 1)) / (D.km * 1000) / 2), R = Lp + hw0 + 0.7 * Lp;
        plumes.push({ x: e[0], y: e[1], ux, uy, Lp, hw0, x0: e[0] - R, x1: e[0] + R, y0: e[1] - R, y1: e[1] + R });
      }
      plumes.sort((a, b) => b.Lp - a.Lp);
      plumes.length = Math.min(plumes.length, 40);
    }
    const img = c.createImageData(MW, MH), d = img.data;
    const col = [0, 0, 0];
    const mc = (b0, b1, b2, t) => { col[0] += (b0 - col[0]) * t; col[1] += (b1 - col[1]) * t; col[2] += (b2 - col[2]) * t; };
    const ROWS = 12;
    // V3.4.2a (SPEC 11): the bilinear samplers are created once (not per pixel) and read the pixel's cell / weights
    // from these shared variables, so the JIT can inline them
    let x0 = 0, fx = 0, i = 0, w00 = 0, w10 = 0, w01 = 0, w11 = 0, ia = 0, ib = 0, ic = 0, id = 0;
    const bl = (g) => g[i] * w00 + g[i + 1] * w10 + g[i + fw] * w01 + g[i + fw + 1] * w11;
    const ap = (ch) => app[ia + ch] * w00 + app[ib + ch] * w10 + app[ic + ch] * w01 + app[id + ch] * w11;
    // V3.4.2b (SPEC 11.1): the rows of one slice run in a plain (non-generator) function — the pixel loop gets
    // on-stack-replaced into optimised code on the first bake instead of after several (same operations, same order)
    const rasterRows = (py0, py1) => {
      for (let py = py0; py < py1; py++) {
        const fyc = clamp((py + 0.5) * syF - 0.5, 0, fh - 1.001);
        const y0 = fyc | 0, fy = fyc - y0;
        const rb = (py & 255) << 8, rb2 = ((py + 97) & 255) << 8, rU = ((py - 1) & 255) << 8, rD = ((py + 1) & 255) << 8;
        const gyBase = ry0 + fyc * csB; // base-cell y (for city frames)
        sunRow(gyBase);
        for (let px = 0; px < MW; px++) {
          const fxc = clamp((px + 0.5) * sxF - 0.5, 0, fw - 1.001);
          x0 = fxc | 0; fx = fxc - x0; i = y0 * fw + x0;
          w00 = (1 - fx) * (1 - fy); w10 = fx * (1 - fy); w01 = (1 - fx) * fy; w11 = fx * fy;
          ia = i * STRIDE; ib = ia + STRIDE; ic = ia + fw * STRIDE; id = ic + STRIDE;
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
            let cA = 0, sVis = 0, sTot = 0;
            const xmW = (rx0 + fxc * csB) * cellM, ymW = gyBase * cellM; // world metres
            // deserts: dune ripples, dry strata, cracked pans
            if (wD > 0.02) {
              const rip = Math.sin(px * 0.55 + py * 0.22 + m1 * 14) * 0.5 + 0.5;
              const f = (0.9 + rip * 0.12 + (strata[ti] * 0.5 + 0.5) * 0.06) * (1 - crack[ti] * 0.16), t = Math.min(1, wD);
              col[0] *= 1 + (f - 1) * t; col[1] *= 1 + (f - 1) * t; col[2] *= 1 + (f - 1) * t;
            }
            // rock faces: strata + cracks
            // V3.4: texture by lithology (dominant type of the nearest cell): granite joints & grain, basalt dark and
            // columnar, sandstone strata, limestone pitted pale pavement, schist cleavage bands
            if (wR > 0.02) {
              // V3.4.1: the four corner cells' textures are blended bilinearly (nearest type made a cell-sized staircase)
              const st5 = strata[ti] * 0.5 + 0.5, ck = crack[ti];
              const rockF = (rt) => rt === 0 ? (0.84 + 0.22 * m1 + 0.08 * gr) * (1 - ck * 0.45)
                : rt === 1 ? (0.8 + 0.14 * gr) * (1 - ck * 0.2) * (0.94 + 0.08 * Math.abs(Math.sin(px * 0.9) * Math.sin(py * 0.9)))
                : rt === 2 ? (0.7 + 0.48 * st5) * (1 - ck * 0.18)
                : rt === 3 ? (0.92 + 0.14 * gr) * (1 - ck * 0.32) * (1 - 0.1 * smooth(0.6, 0.8, m1))
                : (0.76 + 0.32 * (Math.sin(px * 0.35 + py * 0.8 + m1 * 6 + st5 * 2) * 0.5 + 0.5)) * (1 - ck * 0.22);
              const r0 = app[ia + 14], r1 = app[ib + 14], r2 = app[ic + 14], r3 = app[id + 14];
              const f = r0 === r1 && r0 === r2 && r0 === r3 ? rockF(r0) : rockF(r0) * w00 + rockF(r1) * w10 + rockF(r2) * w01 + rockF(r3) * w11, t = Math.min(1, wR);
              col[0] *= 1 + (f - 1) * t; col[1] *= 1 + (f - 1) * t; col[2] *= 1 + (f - 1) * t;
            }
            // wetland pools
            if (wW > 0.05) {
              mc(MUD[0], MUD[1], MUD[2], smooth(0.1, 0.6, wW) * 0.45);
              mc(24, 34, 36, smooth(0.25, 0.45, m1 + gr * 0.18 + wW * 0.3) * smooth(0.3, 0.7, wW) * (winter ? 0.2 : 1));
            }
            // V3.3 optical blends (L4 biome / soil stay as they are): playa salt crust, outwash gravel, inland-delta swamp
            const plv = PL ? bl(PL) : 0, owv = OW ? bl(OW) : 0, idv = ID ? bl(ID) : 0;
            if (plv > 0.15) {
              const v = (0.94 + gr * 0.06) * (1 - crack[ti] * 0.22);
              mc(226 * v, 220 * v, 204 * v, smooth(0.15, 0.6, plv) * 0.88 * (1 - wS * 0.7));
            }
            if (owv > 0.15) {
              const f = smooth(0.15, 0.6, owv) * (1 - wS * 0.8);
              mc(86 + gr * 10, 88 + gr * 10, 90 + gr * 8, f * 0.72);
              const th = Math.abs(Math.sin(px * 0.21 + py * 0.07 + m1 * 7.5 + Math.sin(py * 0.05 + px * 0.013) * 2.2));
              if (th < 0.12) mc(98, 116, 122, f * 0.6 * (1 - th / 0.12)); // braided meltwater threads
            }
            if (idv > 0.12 && !winter) {
              const f = smooth(0.12, 0.55, idv);
              mc(58, 94, 50, f * 0.55);
              mc(30, 50, 52, smooth(0.35, 0.55, m1 + gr * 0.2) * f * 0.7); // open pools between the reed beds
            }
            // farmland & towns around the settlements
            // (V3.4.2a: skipped entirely while L5 is frozen — no settlements; runs unchanged once D.cities is filled)
            const u = hasCities ? bl(Ua) + m1 * 0.1 : 0, ct = hasCities ? cities[FS.CI[i]] : undefined;
            if (hasCities && u > 0.05 && ct) {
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
            // snow on the ground (V3.4.1, SPEC 8.4): depletion curve of a log-normal sub-grid pack (Liston 2004; Luce &
            // Tarboton 2004) — cover = Φ((ln(SWE/8 mm) − σ²/2 + k·σ·z) / (σ·√(1 − k²))); k = the share of the variability
            // the pixel resolves (drift features ≈ 70–240 m), z a world-space noise + sastrugi streaks along the wind. Coarse
            // views show the expected cover (k → 0), close views the patches — the snow-covered fraction is the same
            if (wS > 0.02) {
              const sig = Math.max(0.08, ap(15)), drf = ap(16), swe = ap(18), fresh = ap(20);
              const kR = smooth(0.7, 2.5, 120 / mPerPx);
              let z = 0;
              if (kR > 0.01) {
                const ang = app[(fx < 0.5 ? (fy < 0.5 ? ia : ic) : fy < 0.5 ? ib : id) + 17], ca = Math.cos(ang), sa = Math.sin(ang);
                const al = (xmW * ca + ymW * sa) / 25, pe = (-xmW * sa + ymW * ca) / 6;
                const streak = Math.sin(pe + 2.2 * Math.sin(al * 0.18 + m1 * 3) + m1 * 7) * smooth(0.3, 0.75, sig) * smooth(1.5, 4, 6 / mPerPx);
                const zn = (0.75 * cnz.n2(xmW / 240 + 50.3, ymW / 240 - 21.1) + 0.5 * cnz.n2(xmW / 70 - 9.7, ymW / 70 + 40.2) * smooth(0.7, 2.5, 35 / mPerPx)) / 0.21;
                z = clamp(0.85 * zn + 0.9 * streak + (gr - 0.5) * 0.4, -3.5, 3.5);
              }
              const mu = Math.log(Math.max(swe, 0.05) / (8 * (1 - 0.4 * drf))) - 0.5 * sig * sig;
              const sn = Math.max(Phi((mu + kR * sig * z) / (sig * Math.sqrt(Math.max(0.0025, 1 - kR * kR)))), smooth(0.8, 0.95, wS));
              // albedo: fresh snow bright and cool white, old snow (melt, dust) duller (≈ 0.85 → 0.6 in the visible)
              const v = (0.85 + 0.13 * fresh + 0.03 * drf) * (0.97 + gr * 0.05);
              mc(SNOW[0] * v * (1.01 - 0.03 * fresh), SNOW[1] * v, SNOW[2] * v * (1 + 0.02 * fresh), sn);
              sVis = sn;
            }
            // V3.4.1 (SPEC 8.4): trees after the ground (soil, rock, sand, wetland, farmland, ground snow).
            // ① the stand: tree cover → local cover pc with gaps / groves from world-space noise (110 m and 30 m octaves,
            //   faded out where the pixel cannot resolve them); closed stands get fine regular gaps, open woodland clumps.
            // ② Li–Strahler (1985) mix of a Boolean crown model at the current sun: sunlit ground Kg = (1 − C)(1 − C')^(0.85/sin h),
            //   C' the mean of the local and the up-sun cover (stand edges cast their shadow onto the clearing), sunlit
            //   crown share ½(1 + sin h) less mutual shading; shadows are sky-lit (cool), leafless crowns see-through.
            // ③ deep zoom (crown ≥ 1.8…3.2 px): single crowns, log-normal size, emergents, cones / domes, shadows by the sun.
            if (wF > 0.01) {
              const con = ap(13), bareF = ap(21), cload = ap(19);
              const dC = 10 - 4 * con, HtM = 18 + 4 * con; // crown diameter / tree height (m)
              const clump = 1 - smooth(0.35, 0.8, wF), wn0 = 0.3 + 0.3 * clump, wn1 = 0.4 + 0.5 * clump, wn2 = 0.6 - 0.35 * clump;
              const a0 = smooth(1.2, 3, 400 / mPerPx) * wn0, a1 = smooth(1.2, 3, 110 / mPerPx) * wn1, a2 = smooth(1.2, 3, 30 / mPerPx) * wn2;
              const res = (a0 + a1 + a2) / (wn0 + wn1 + wn2), nrmN = 1.6 / Math.sqrt(a0 * a0 + a1 * a1 + a2 * a2 + 1e-9), e = 0.1 + 0.12 * (1 - clump);
              const pAt = (x, y) => {
                const g0 = 0.5 + nrmN * (a0 * cnz.n2(x / 400 - 7.3, y / 400 + 3.9) + (a1 ? a1 * cnz.n2(x / 110, y / 110) : 0) + (a2 ? a2 * cnz.n2(x / 30 + 31.7, y / 30 - 17.3) : 0));
                return wF + (smooth(1 - wF - e, 1 - wF + e, g0) - wF) * res;
              };
              // stand tone (age classes, species patches, canopy roughness) at 1.5 km / 400 m — visible even in closed forest
              const tn = (tnA !== 0 ? tnA * cnz.n2(xmW / 1500 + 11.1, ymW / 1500 - 5.7) : 0) + (tnB !== 0 ? 0.6 * tnB * cnz.n2(xmW / 400 + 2.3, ymW / 400 + 8.8) : 0); // V3.4.2a: an octave with weight 0 is not evaluated
              const aC = 1 - 0.6 * bareF, Lm = Math.min(HtM * Lsh, 160);
              const pc = res > 0.01 ? clamp(pAt(xmW, ymW), 0, 1) : wF, C = pc * aC;
              const pu = res > 0.01 ? clamp(pAt(xmW + AZX * Lm, ymW + AZY * Lm), 0, 1) * aC : C;
              const Kg = (1 - C) * Math.pow(1 - clamp(0.5 * (C + pu), 0, 0.97), 0.85 / lzT), Kz = Math.max(0, 1 - C - Kg);
              const grn = smooth(0.4, 1.5, dC / mPerPx);
              const kc = clamp(0.5 * (1 + lzT) * (1 - 0.35 * C * (1 - lzT)) * (1 - 0.15 * con) * (1 + (canopy[ti] - 0.5) * 0.8 * grn) * (1 + 0.45 * tn), 0.1, 0.95);
              // crown colour: autumn variegation, snow held on the crowns (conifers most, leafless twigs little)
              let fr = ap(10) * (1 + 0.12 * tn), fg = ap(11) * (1 + 0.1 * tn), fb = ap(12) * (1 + 0.06 * tn);
              if (wAu > 0.02) {
                const a = clamp(wAu / Math.max(wF, 0.05), 0, 1) * (1 - con), hv = clamp(canopy[ti] * 0.6 + m1 * 0.8 - 0.2, 0, 1);
                const A = hv < 0.33 ? AU1 : hv < 0.66 ? AU2 : AU3, k = a * (0.45 + 0.35 * grn * gr);
                fr += (A[0] - fr) * k; fg += (A[1] - fg) * k; fb += (A[2] - fb) * k;
              }
              const ld = cload * (0.3 + 0.4 * con) * (1 - 0.6 * bareF);
              if (ld > 0) { fr += (SNOW[0] - fr) * ld; fg += (SNOW[1] - fg) * ld; fb += (SNOW[2] - fb) * ld; }
              // shade colours: crowns' core shadow, cast shadow on the ground (cooler on snow: sky light)
              const sT = 0.36 + 0.3 * bareF, sR = sT * (0.92 - 0.12 * sVis), sG = sT * (1 - 0.06 * sVis), sB = sT * (1.16 + 0.12 * sVis);
              const g0r = col[0], g0g = col[1], g0b = col[2];
              const kL = C * kc, kS = C - kL;
              col[0] = kL * fr * 1.1 + kS * fr * 0.5 + Kg * g0r + Kz * g0r * sR;
              col[1] = kL * fg * 1.1 + kS * fg * 0.55 + Kg * g0g + Kz * g0g * sG;
              col[2] = kL * fb * 1.1 + kS * fb * 0.66 + Kg * g0b + Kz * g0b * sB;
              cA = C;
              const wI = smooth(1.8, 3.2, dC / mPerPx);
              if (wI > 0) {
                // single crowns on a world grid with spacing = crown diameter
                const uC = xmW / dC, vC = ymW / dC, eW = mPerPx / dC, q = Math.min(1, pc / 0.82), jit = 0.8 - 0.45 * smooth(0.6, 0.9, wF), HtC = HtM / dC;
                const iu = Math.floor(uC), iv = Math.floor(vC), sdx = -AZX, sdy = -AZY;
                let nC = 0, best = -1, bk = -1;
                for (let dv = -3; dv <= 1; dv++) for (let du = -3; du <= 1; du++) { // up-sun crowns can shade this pixel
                  const cu = iu + du, cv2 = iv + dv;
                  if (hash2(cu * 3 + 1, cv2 * 5 + 2) >= q) continue;
                  const h3 = hash2(cu + 911, cv2 - 377), isC = hash2(cu - 51, cv2 + 13) < con ? 1 : 0;
                  const zz = (h3 + hash2(cu + 5, cv2 + 61) + hash2(cu - 77, cv2 - 9) - 1.5) * 2; // ≈ N(0, 1)
                  const emg = !isC && hash2(cu + 301, cv2 + 7) < 0.04 ? 1 : 0;
                  const ccx = cu + 0.5 + jit * (hash2(cu + 17, cv2) - 0.5), ccy = cv2 + 0.5 + jit * (hash2(cu, cv2 + 29) - 0.5);
                  const rr = Math.min(1.1, 0.5 * (0.85 + 0.15 * wF) * Math.exp(0.3 * zz) * (emg ? 1.45 : 1) * (isC ? 0.8 : 1));
                  const ex = uC - ccx, ey = vC - ccy;
                  CX[nC] = ex; CY[nC] = ey; CR[nC] = rr; CH3[nC] = h3; CC[nC] = isC;
                  CHt[nC] = HtC * (0.9 + 0.12 * zz) * (emg ? 1.3 : 1);
                  const cov = rr - Math.sqrt(ex * ex + ey * ey);
                  if (cov > -eW && CHt[nC] + cov * 0.3 > best) { best = CHt[nC] + cov * 0.3; bk = nC; } // the higher crown is on top
                  nC++;
                }
                let hp = 0, nxC = 0, nyC = 0, nz2 = 0, cI = 0, isCon = 0;
                if (bk >= 0) {
                  const cov = CR[bk] - hyp2(CX[bk], CY[bk]);
                  cI = clamp(cov / eW + 0.5, 0, 1); isCon = CC[bk];
                  nxC = CX[bk] / CR[bk]; nyC = CY[bk] / CR[bk]; nz2 = Math.max(0, 1 - nxC * nxC - nyC * nyC);
                  hp = CHt[bk] - CR[bk] * (isCon ? 2.4 * (1 - Math.sqrt(nz2)) : 1 - Math.sqrt(nz2)); // dome / cone surface
                }
                let shad = 0;
                for (let k = 0; k < nC; k++) {
                  if (k === bk && cI > 0.5) continue;
                  const dh = CHt[k] - hp;
                  if (dh <= 0) continue;
                  const L = Math.min(dh * Lsh, 2.8), sx = CX[k] - sdx * L, sy = CY[k] - sdy * L, r2 = CR[k] * (CC[k] ? 0.8 : 0.95);
                  const dd = Math.sqrt(sx * sx + sy * sy);
                  if (dd < r2 + eW) shad = Math.max(shad, clamp((r2 - dd) / (eW + 0.12 * r2) + 0.5, 0, 1) * smooth(0, 0.25, dh) * (1 - 0.65 * bareF));
                }
                let ir = g0r, ig = g0g, ib2 = g0b;
                if (shad > 0) { ir *= 1 - shad * (1 - sR); ig *= 1 - shad * (1 - sG); ib2 *= 1 - shad * (1 - sB); }
                if (cI > 0) {
                  const bh = CH3[bk];
                  const ndl = clamp(-(nxC * lxT + nyC * lyT) * 0.9 + Math.sqrt(nz2) * lzT * 1.1, 0, 1.2);
                  let lit = 0.45 + 0.75 * ndl;
                  if (isCon) lit *= 0.8 + 0.35 * Math.sqrt(nz2);
                  lit *= (1 - 0.1 * smooth(0.7, 1, hyp2(nxC, nyC))) * (0.88 + 0.24 * bh) * (1 - 0.45 * shad);
                  let cr = fr, cg = fg, cb = fb;
                  if (isCon) { cr *= 0.86; cg *= 0.94; cb *= 0.92; }
                  const k2 = cI * aC;
                  ir += (cr * lit - ir) * k2; ig += (cg * lit - ig) * k2; ib2 += (cb * lit - ib2) * k2;
                }
                col[0] += (ir - col[0]) * wI; col[1] += (ig - col[1]) * wI; col[2] += (ib2 - col[2]) * wI;
                cA += (cI * aC - cA) * wI;
              }
              sTot = sVis * (1 - cA) + cA * ld;
            } else sTot = sVis;
            const ldv = bl(LDa), sdv = bl(SD), fav = bl(FA), clv = bl(CL);
            if (fav > 0.0006) mc(GRAV[0] * (0.92 + gr * 0.1), GRAV[1] * (0.92 + gr * 0.1), GRAV[2] * (0.92 + gr * 0.1), smooth(0.0006, 0.006, fav) * 0.38 * (1 - cA) * (1 - wS));
            // river corridor & coast landforms: natural levees (light, drier, often settled), back swamps (dark,
            // ponded), terrace benches (cleared flats), coastal dunes (bare sand ridges with wind ripples, marram)
            const lvv = bl(LV), bsv = bl(BS), tev = bl(TE), duv = bl(DU);
            // V3.3.3 (SPEC 5.8 (8)): levees and back swamps TINT the ground colour (relative change) instead of mixing in a
            // fixed colour, so the vegetation / soil texture underneath stays and the belts have no visible edge
            if (lvv > 0.05) { const k = smooth(0.05, 0.6, lvv) * (1 - wS) * (0.8 + 0.4 * gr); col[0] *= 1 + 0.13 * k; col[1] *= 1 + 0.1 * k; col[2] *= 1 + 0.03 * k; }
            if (bsv > 0.05 && !winter) { const k = smooth(0.05, 0.6, bsv) * (0.6 + 0.4 * smooth(0.3, 0.6, m1 + gr * 0.2)); col[0] *= 1 - 0.22 * k; col[1] *= 1 - 0.14 * k; col[2] *= 1 - 0.2 * k; }
            if (tev > 0.05) { const f = 1.06 + 0.04 * Math.sin(px * 0.9 + py * 0.3); col[0] *= 1 + (f - 1) * tev; col[1] *= 1 + (f - 1) * tev; col[2] *= 1 + (f - 1) * tev * 0.6; }
            if (duv > 0.04) {
              const rip = Math.sin(px * 0.8 - py * 0.35 + m1 * 9) * 0.5 + 0.5, veg = smooth(0.45, 0.75, m1 + gr * 0.3) * 0.35;
              const v = 0.9 + rip * 0.14;
              mc(DUNE[0] * v * (1 - veg) + 90 * veg, DUNE[1] * v * (1 - veg) + 104 * veg, DUNE[2] * v * (1 - veg) + 66 * veg, smooth(0.04, 0.4, duv) * 0.9 * (1 - wS * 0.7) * (1 - 0.8 * cA));
            }
            const beach = Math.max(smooth(0.5, 0.8, sdv), smooth(0.08, 0.4, bl(BE) + m1 * 0.12) * (1 - smooth(0.8 * bw, 1.7 * bw, ldv + m1 * 0.7 * bw))) * (1 - wS * 0.8);
            if (beach > 0) { const v = 1 + gr * 0.05; mc(SAND[0] * v, SAND[1] * v, SAND[2] * v, beach * (1 - 0.8 * cA)); }
            const clf = smooth(0.15, 0.5, clv) * (1 - smooth(1.2 * bw, 2.6 * bw, ldv)) * (1 - 0.85 * cA);
            if (clf > 0.01) { const v = 0.8 + (strata[ti] * 0.5 + 0.5) * 0.35; mc(CLIFF[0] * v, CLIFF[1] * v, CLIFF[2] * v, clf * 0.85); }
            // relief shading: macro gradient + micro bump from the detail textures
            const wRg = wR * (1 - cA), bump = 0.8 + wRg * 3.2 + clf * 3; // rock micro-relief only where rock shows
            const ddx = (mid[rb | ((px + 1) & 255)] - mid[rb | ((px - 1) & 255)]) * bump + (strata[rb | ((px + 1) & 255)] - strata[rb | ((px - 1) & 255)]) * wRg * 0.12;
            const ddy = (mid[rD | (px & 255)] - mid[rU | (px & 255)]) * bump + (strata[rD | (px & 255)] - strata[rU | (px & 255)]) * wRg * 0.12;
            // V3.4: shading after snow — a snow pack smooths the micro relief and its edge (thick lee / thin crest) reads as
            // a gentle step in the hillshade
            // V3.4.1: the snow-edge step uses bilinearly interpolated central differences (C0-continuous: the one-sided cell
            // differences made a cell-sized staircase at deep zoom) and a fixed strength per base cell (≤ 2.4 per FS cell)
            const sA = smooth(0.3, 0.8, wS);
            let sgx = 0, sgy = 0;
            if (wS > 0.005 || app[ib + 6] + app[ic + 6] + app[id + 6] > 0.015) {
              const xm1 = x0 > 0 ? STRIDE : 0, xp2 = x0 + 2 < fw ? STRIDE : 0, ym1 = y0 > 0 ? fw * STRIDE : 0, yp2 = y0 + 2 < fh ? fw * STRIDE : 0;
              const cdx = (k, l, r) => (app[k + r + 6] - app[k - l + 6]) * 0.5;
              sgx = (cdx(ia, xm1, STRIDE) * (1 - fx) + cdx(ib, STRIDE, xp2) * fx) * (1 - fy) + (cdx(ic, xm1, STRIDE) * (1 - fx) + cdx(id, STRIDE, xp2) * fx) * fy;
              sgy = (cdx(ia, ym1, fw * STRIDE) * (1 - fy) + cdx(ic, fw * STRIDE, yp2) * fy) * (1 - fx) + (cdx(ib, ym1, fw * STRIDE) * (1 - fy) + cdx(id, fw * STRIDE, yp2) * fy) * fx;
              const kS = (0.6 / csB) * Math.min(1, csB / 0.25) * (1 - sA * 0.5);
              sgx *= kS; sgy *= kS;
            }
            const nx = -gxv * Z - ddx * (1 - 0.6 * sA) - sgx, ny = -gyv * Z - ddy * (1 - 0.6 * sA) - sgy;
            const diff = Math.max(0, (nx * lx + ny * ly + lz) / Math.sqrt(nx * nx + ny * ny + 1));
            const sh = clamp(0.3 + 0.74 * (diff / lz), 0.3, 1.28);
            r = col[0] * sh; g = col[1] * sh; b = col[2] * sh;
            // V3.4.1: snow in the shade is lit by the blue sky (cool), sunlit snow slightly warm
            if (sTot > 0.02) {
              const t = sTot * clamp((1.02 - sh) / 0.55, 0, 1), wm = sTot * smooth(1.02, 1.25, sh) * 0.04;
              r *= 1 - 0.2 * t + wm; g *= 1 - 0.08 * t; b *= 1 + 0.07 * t - wm;
            }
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
            // V3.3 tidal flats & creeks, lagoons, coral reefs (+ atoll islets), barrier islands, river-mouth plumes
            const tdv = TD ? bl(TD) : 0, rfv = RF ? bl(RF) : 0, rlv = RL ? bl(RL) : 0, bav = BA ? bl(BA) : 0;
            const gxw = rx0 + fxc * csB, gyw = gyBase;
            if (tdv > 0.1) {
              const k = D.km / 3, cr = Math.abs(cnz.n2(gxw * k, gyw * k) + 0.5 * cnz.n2(gxw * k * 2.3 + 5, gyw * k * 2.3));
              const f = smooth(0.1, 0.5, tdv);
              mc(98, 92, 72, f * 0.75);
              if (cr < 0.08) mc(28, 44, 50, f * (1 - cr / 0.08) * 0.85); // dendritic tidal creeks
            }
            // reefs follow the distance to land wd (continuous at every zoom): fringing reef flat out to wf with surf on its
            // crest; barrier reef at db ± wb with a lagoon behind; atolls drawn from their centre and radius (ring, lagoon,
            // motu islets) — the coarse masks only say where
            let inAtoll = false;
            for (const at of D.atolls || []) {
              const ex = gxw - at.x, ey = gyw - at.y;
              if (Math.abs(ex) > at.Ra * 1.5 + 1 || Math.abs(ey) > at.Ra * 1.5 + 1) continue;
              const ang = Math.atan2(ey, ex), Rr = at.Ra * (1 + 0.1 * cnz.n2(Math.cos(ang) * 1.6 + at.ph, Math.sin(ang) * 1.6)), r = hyp2(ex, ey), dr = r - Rr;
              if (r > Rr + 4 * at.wr + 0.6) continue;
              inAtoll = true;
              const ew = Math.max(at.wr, aaC * 0.7);
              if (dr < -ew) { const f = smooth(-ew, -ew - Rr * 0.25, dr); mc(58, 164, 162, 0.55 + 0.25 * (1 - f)); } // lagoon (brighter near the rim)
              else if (dr <= ew) {
                mc(80, 192, 172, 0.85); // reef rim
                if (dr > 0.3 * ew) mc(224, 236, 230, 0.5); // surf on the windward edge
                if (Math.abs(dr) < 0.5 * ew && cnz.n2(ang * at.Ra * D.km * 0.15 + at.ph, 3.3) > 0.2) { mc(206, 196, 160, 0.95); if (!winter && Math.abs(dr) < 0.3 * ew) mc(78, 124, 66, 0.55); } // motu islets
              } else mc(60, 120, 130, 0.5 * smooth(4 * at.wr + 0.6, 0, dr)); // steep outer slope
            }
            if (!inAtoll && (rfv > 0.12 || rlv > 0.12)) {
              const wdv = bl(WDa);
              if (rlv > 0.2 && D.reefDb) {
                const dom = smooth(0.2, 0.5, Math.max(rlv, rfv)), dd = wdv - D.reefDb;
                if (dd < -D.reefWb) mc(50, 148, 150, 0.5 * dom); // barrier-reef lagoon
                else if (dd < D.reefWb) { mc(76, 186, 170, 0.8 * dom); if (dd > 0.2 * D.reefWb) mc(222, 234, 228, 0.4 * dom); }
              }
              if (rfv > 0.12 && wdv < D.reefWf * 1.15) {
                const dom = smooth(0.12, 0.45, rfv), e = wdv / D.reefWf;
                mc(74, 184, 168, 0.65 * dom * smooth(1.15, 0.9, e));
                if (e > 0.8 && e < 1.05) mc(220, 234, 228, 0.35 * dom); // surf on the reef crest
              }
            }
            if (bav > 0.2) {
              const wdv = bl(WDa), d0 = D.barD0, hw = D.barW, dd = Math.abs(wdv - d0);
              if (wdv < d0) mc(LAG[0] + 10, LAG[1] + 20, LAG[2] + 14, 0.35 * bav); // lagoon behind the islands
              if (dd < hw + aaC && cnz.n2(gxw * D.km / 12 + 40, gyw * D.km / 12) > -0.3) { // (tidal inlets cut the chain)
                const cov = clamp((hw - dd) / aaC + 0.5, 0, 1) * Math.min(1, (2 * hw) / aaC + 0.2) * smooth(0.2, 0.5, bav);
                mc(200, 188, 150, cov);
                if (dd < 0.45 * hw && hw / aaC > 2 && !winter) mc(92, 112, 72, 0.55 * cov);
              }
            }
            for (const pl of plumes) {
              if (gxw < pl.x0 || gxw > pl.x1 || gyw < pl.y0 || gyw > pl.y1) continue;
              const ex = gxw - pl.x, ey = gyw - pl.y, sA = ex * pl.ux + ey * pl.uy, tA = -ex * pl.uy + ey * pl.ux;
              if (sA < -pl.hw0 || sA > pl.Lp) continue;
              const hwp = pl.hw0 + Math.max(0, sA) * 0.7, u = tA / hwp;
              if (u * u >= 1) continue;
              const s01 = Math.max(0, sA) / pl.Lp, f = Math.pow(1 - s01, 1.2) * (1 - u * u) * smooth(-pl.hw0, pl.hw0, sA) * (0.8 + 0.4 * m1);
              mc(104 + (128 - 104) * s01, 106 + (170 - 106) * s01, 78 + (160 - 78) * s01, clamp(f, 0, 1) * 0.45);
            }
            if (fr > 0.02) mc(SEAICE[0], SEAICE[1], SEAICE[2], fr * smooth(0.25, 0.6, fr + m1 * 0.3 - wd * 0.03));
            const tone = 1 + gr * 0.035 + m1 * 0.05;
            r = col[0] * tone; g = col[1] * tone; b = col[2] * tone;
          }
          const o = (py * MW + px) * 4;
          d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
        }
      }
    };
    for (let py0 = 0; py0 < MH; py0 += ROWS) {
      const py1 = Math.min(MH, py0 + ROWS);
      rasterRows(py0, py1);
      c.putImageData(img, 0, 0, 0, py0, MW, py1 - py0);
      if (isDetail || sliced) yield;
    }
    // water courses: seed-fixed vector rivers drawn at true width W = 6 Q^(3/8) S^(-3/16) m (Finnegan et al. 2005),
    // clipped exactly where the line meets z ≤ 0 on the elevation grid being drawn (never over the sea), ending in
    // an estuary flare or delta distributaries, inside a floodplain belt (back swamp, levees, sand / gravel bars).
    // Wide views keep minor tributaries hair-thin (wet-valley bands) and emphasise main stems and their mouths.
    const pc = MW / rw, X = (x) => (x + 0.5 - rx0) * pc, Y = (y) => (y + 0.5 - ry0) * pc;
    c.lineCap = c.lineJoin = 'round';
    const Tm = mi() < 12 ? D.Ts[mi()] : null, coldAt = (x, y) => !!(Tm && S.samp(Tm, GW, GH, x, y) < -2);
    const cOut = c, useRC = !isDetail && !noRC;
    if (rivCache && rivCache.D !== D) rivCache = null;
    let rcHit = false, rcPrev = null;
    if (useRC && rivCache && rivCache.FS === FS && rivCache.MW === MW && rivCache.MH === MH && rivCache.rx0 === rx0 && rivCache.ry0 === ry0 && rivCache.rw === rw && rivCache.rh === rh && rivCache.winter === winter) {
      const q = rivCache.q, r = rivCache.r;
      rcHit = true; rcPrev = rivCache;
      for (let k = 0, n = r.length; k < n; k++) if (coldAt(q[2 * k], q[2 * k + 1]) !== (r[k] === 1)) { rcHit = false; break; }
    }
    if (useRC) { if (rcHit) rcHits++; else rcMiss++; }
    if (rcHit) replayCmds(cOut, rivCache.ops);
    else yield* (function* () {
    // V3.4.2b (SPEC 8.4): sliced / detail bakes pause here between rivers every ~12 ms (per-call canvases only)
    let tY = performance.now();
    const pause = isDetail || sliced;
    const ops = useRC ? cmdList() : null, cq = useRC ? [] : null, cr = useRC ? [] : null;
    const c = useRC ? recordingCtx(cOut, ops) : cOut;
    const cold = useRC ? (x, y) => { const v = coldAt(x, y); cq.push(x, y); cr.push(v ? 1 : 0); return v; } : coldAt;
    // V3.4.2b (SPEC 11): localized freeze check. The draw is 9 independent segments (misc water features, passes 0–4,
    // braids, deltas, detail streams): each one's commands depend only on the map, the view, the winter flag and the
    // cold() answers it asked for itself. When only some answers changed (same view / map / winter), a segment whose
    // own answers all still hold is replayed from the previous entry (and copied into the new one); only the others
    // run live. Same commands in the same order → identical pixels.
    const SEGN = 9, seg = useRC ? new Int32Array(SEGN * 8) : null;
    const segOK = (k) => {
      const sp = rcPrev.seg, q = rcPrev.q, r = rcPrev.r;
      for (let j = sp[k * 8 + 3], e = sp[k * 8 + 7]; j < e; j++) if (coldAt(q[2 * j], q[2 * j + 1]) !== (r[j] === 1)) return false;
      return true;
    };
    const segLive = (k) => {
      if (!useRC) return true;
      seg[k * 8] = ops.nc; seg[k * 8 + 1] = ops.nn; seg[k * 8 + 2] = ops.obj.length; seg[k * 8 + 3] = cr.length;
      if (!(rcPrev && rcPrev.seg && segOK(k))) return true;
      const P = rcPrev.ops, sp = rcPrev.seg, b = k * 8;
      replayCmds(cOut, P, sp[b], sp[b + 4], sp[b + 1], sp[b + 2]);
      for (let i = sp[b]; i < sp[b + 4]; i++) cmdOp(ops, P.code[i]);
      for (let i = sp[b + 1]; i < sp[b + 5]; i++) cmdArg(ops, P.num[i]);
      for (let i = sp[b + 2]; i < sp[b + 6]; i++) ops.obj.push(P.obj[i]);
      for (let j = sp[b + 3]; j < sp[b + 7]; j++) { cq.push(rcPrev.q[2 * j], rcPrev.q[2 * j + 1]); cr.push(rcPrev.r[j]); }
      rcSeg++;
      return false;
    };
    const segEnd = (k) => { if (useRC) { seg[k * 8 + 4] = ops.nc; seg[k * 8 + 5] = ops.nn; seg[k * 8 + 6] = ops.obj.length; seg[k * 8 + 7] = cr.length; } };
    const mpx = pc / (D.km * 1000); // px per metre
    const wide = pc < 2.6; // whole-map scale: generalise
    const maxO = D.maxOrder || 4;
    // drawn width = W_meter / (metres per px): no upper cap, so wide rivers grow into true-scale ribbons with bars
    // and islands on zoom; channels thinner than a pixel keep a width-dependent hairline
    // V3.3.1 (SPEC 5.1): ONE width rule for the whole-map view, the zoomed view and the detail tributaries:
    // px = √((W·mpx)² + h(W)²), hairline h(W) = 0.25 + 1.35·smoothstep(1, 3.2, log10 W) px (10 m → 0.25 px,
    // ≥ 1.6 km → 1.6 px). The floor depends on the channel width only (not on the zoom or the Strahler order), so thin
    // tributaries are never lifted to one common minimum on zoom and the ranking of widths is the same at every scale.
    // V3.3.3 (SPEC 5.1): drawn width emphasises the differences in discharge — W_v = W·clamp((W/30 m)^0.6, 0.3, 3)
    // (a 2× discharge step ≈ 1.46× W becomes ≈ 1.84× drawn), and the hairline floor spans 0.3–2.2 px over W 1 m–1.6 km,
    // so thin rivers too differ in width and a channel visibly widens below every confluence. Display only.
    // V3.3.5 (SPEC 5.1): with the large-basin widths (10 m headwaters … 5.5 km trunks, 22 km estuaries) the floor
    // h(W) = 0.32 + 2.2·smoothstep(1, 3.5, log10 W)^1.3 px (10–40 m → 0.32–0.55 px, ≥ 1.5 km → ≈ 2.4 px) and the
    // emphasis E = clamp((W/30)^0.6, 0.3, 3) fades to max(1, 3·√(1 km / W)) above 1 km, so at whole-map view thin
    // tributaries are hairlines and continental trunks / mouths 2.5–6 px. The estuary flare enters as a width in
    // metres (wpx(W·flare)), so funnels are true-scale on zoom and not tripled on the wide view. Same rule at every zoom.
    const wpx = (wm0) => {
      let E = clamp(Math.pow(Math.max(wm0, 0.1) / 30, 0.6), 0.3, 3);
      if (wm0 > 1000) E = Math.max(1, Math.min(E, 3 * Math.sqrt(1000 / wm0)));
      const h = 0.32 + 2.2 * Math.pow(smooth(1, 3.5, Math.log10(Math.max(1, wm0))), 1.3), a = wm0 * E * mpx;
      return Math.sqrt(a * a + h * h);
    };
    const WATER = [40, 54, 50], ICE = 'rgb(176,194,206)';
    // V3.3.2 (SPEC 5.1 (5)): river water as seen from above — not the navy of deep sea water but olive / green-brown:
    // small streams dark (shaded, organic), large rivers lighter (suspended sediment), arid and steep reaches browner
    // (silt / turbid, gravel bed), small streams under forest canopy tinted toward the canopy green. Quantised to
    // steps of 6 so ribbon stretches stay long.
    // V3.4.2a (SPEC 9): tree cover of the base cells along the channels only (S.pftAt, cached per map)
    const treeC = D._treeC || (D._treeC = new Map()), pftT = new Float32Array(6);
    const treeAt = (x, y) => {
      const bi = clamp(Math.round(y), 0, GH - 1) * GW + clamp(Math.round(x), 0, GW - 1);
      let t = treeC.get(bi);
      if (t === undefined) { const q = S.pftAt(D, bi, pftT); t = q[0] + q[1] + q[2]; treeC.set(bi, t); }
      return t;
    };
    const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    const riverCol = (q) => {
      const W = q[2], arid = smooth(0.6, 0.15, S.samp(D.AI, GW, GH, q[0], q[1])), st = smooth(0.004, 0.03, S.samp(D.SL, GW, GH, q[0], q[1]) * D.kz);
      let col = mixc([36, 50, 50], [60, 76, 74], smooth(15, 400, W));
      col = mixc(col, [92, 84, 62], 0.55 * Math.max(0.8 * arid, 0.6 * st));
      if (W < 25) col = mixc(col, [30, 46, 28], 0.3 * smooth(0.4, 0.8, treeAt(q[0], q[1])) * smooth(25, 6, W));
      return col.map((v) => Math.round(v / 6) * 6);
    };
    const rgb = (a, t) => `rgb(${(WATER[0] + (a[0] - WATER[0]) * t) | 0},${(WATER[1] + (a[1] - WATER[1]) * t) | 0},${(WATER[2] + (a[2] - WATER[2]) * t) | 0})`;
    const zAt = riverZ(FS);
    if (segLive(0)) {
    // V3.3 wadis (dry channels to the playas), tombolos (sand bars) and inland-delta distributaries
    for (const wl of D.wadis || []) {
      const wm = wl[wl.length - 1][2] * mpx;
      c.beginPath();
      wl.forEach((q, k) => (k ? c.lineTo(X(q[0]), Y(q[1])) : c.moveTo(X(q[0]), Y(q[1]))));
      c.strokeStyle = 'rgba(118,98,70,0.22)'; c.lineWidth = Math.max(wm, 0.5) + 1.2; c.stroke();
      c.strokeStyle = `rgba(214,198,158,${(0.35 + 0.4 * smooth(0.3, 2, wm)).toFixed(2)})`; c.lineWidth = Math.max(wm, 0.45); c.stroke();
    }
    // V3.3.2 (SPEC 3.9): tombolo as a natural sand bar, not a round-capped stroke. Drawn only where its island end is
    // land on the relief being drawn (otherwise it would be a bar to nowhere in open water) and only across the
    // water stretch (found by sampling z along the line, + 0.3 cell into the land at both ends). Width 0.25 × the
    // simulated value (60–225 m: real tombolos are tens to a few hundred metres wide), waisted in the middle
    // (0.55 W) and widening to the shores, bowed sideways by up to 12 % of its length (wave refraction), with a
    // wider, faint wet-sand / shoal fringe.
    for (const t of D.tombolos || []) {
      if (zAt(t.x0, t.y0) <= 0 || zAt(t.x1, t.y1) <= 0) continue;
      const Lc = hyp2(t.x1 - t.x0, t.y1 - t.y0), ns = Math.max(8, Math.ceil(Lc * 8));
      let s0 = -1, s1 = -1;
      for (let k = 0; k <= ns; k++) { const u = k / ns; if (zAt(t.x0 + (t.x1 - t.x0) * u, t.y0 + (t.y1 - t.y0) * u) <= 0) { if (s0 < 0) s0 = u; s1 = u; } }
      if (s0 < 0) continue;
      const ext = 0.3 / Math.max(Lc, 1e-3);
      s0 = Math.max(0, s0 - ext); s1 = Math.min(1, s1 + ext);
      const ux = (t.x1 - t.x0) / Lc, uy = (t.y1 - t.y0) / Lc, bow = (hash2(Math.round(t.x0 * 5), Math.round(t.y0 * 5)) - 0.5) * 0.24 * Lc;
      const W0 = (0.25 * t.w) / (D.km * 1000); // cells
      const outline = (sc) => {
        const L = [], R = [];
        for (let k = 0; k <= 24; k++) {
          const u = s0 + ((s1 - s0) * k) / 24, m = (2 * (u - s0)) / Math.max(1e-3, s1 - s0) - 1;
          const cx = t.x0 + (t.x1 - t.x0) * u - uy * bow * Math.sin(Math.PI * u), cy = t.y0 + (t.y1 - t.y0) * u + ux * bow * Math.sin(Math.PI * u);
          const hw = (sc * W0 * (0.55 + 0.45 * m * m)) / 2;
          L.push([X(cx - uy * hw), Y(cy + ux * hw)]); R.push([X(cx + uy * hw), Y(cy - ux * hw)]);
        }
        c.beginPath();
        L.forEach((q, k) => (k ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1])));
        for (let k = R.length - 1; k >= 0; k--) c.lineTo(R[k][0], R[k][1]);
        c.closePath();
      };
      if (W0 * pc < 0.4) continue;
      outline(2.6); c.fillStyle = 'rgba(120,132,118,0.28)'; c.fill();
      outline(1.5); c.fillStyle = 'rgba(176,170,138,0.45)'; c.fill();
      outline(1); c.fillStyle = 'rgba(208,196,160,0.92)'; c.fill();
    }
    for (const dl of D.inDeltas || []) {
      if (dl.R * pc < 8 || winter && cold(dl.x, dl.y)) continue;
      const nC = 5, px0 = -dl.dy, py0 = dl.dx;
      for (let k = 0; k < nC; k++) {
        const ang = (k / (nC - 1) - 0.5) * 1.5 + (hash2(k, 3) - 0.5) * 0.2, ca = Math.cos(ang), sa = Math.sin(ang);
        const ux = dl.dx * ca + px0 * sa, uy = dl.dy * ca + py0 * sa, Lk = dl.R * (0.65 + 0.3 * hash2(k, 7));
        c.beginPath();
        for (let q = 0; q <= 16; q++) {
          const t = q / 16, wig = Math.sin(t * 9 + k * 2.1) * 0.06 * dl.R * t;
          const x = dl.x + ux * Lk * t + -uy * wig, y = dl.y + uy * Lk * t + ux * wig;
          q ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y));
        }
        c.strokeStyle = `rgb(${WATER})`; c.lineWidth = Math.max(0.5, dl.W * 0.3 * mpx); c.stroke();
      }
    }
    // V3.3.3 (SPEC 5.8 (8)): ox-bow lakes as horseshoe crescents, not near-complete rings of constant width painted
    // over the ground. Of the simulated 300° arc only the middle ≈ 200° is used, the radius wobbles ±12 %, the width
    // swells from 0.3 W at the cut-off ends to 1 W at the apex, and each lake is partly silted up: stretches where a
    // hashed noise > 0.66–0.79 (older lakes more) become marsh. A wide 'multiply' rim tints the ground around it
    // (wet meadow), and the water itself is drawn at α 0.82 so the texture shows through faintly.
    for (const o of D.oxbows) {
      if (o.pts.some((q) => zAt(q[0], q[1]) <= 0.0005)) continue; // never over water (sea, lake or lagoon)
      const P0 = o.pts, nq = P0.length, cx0 = P0.reduce((a, q) => a + q[0], 0) / nq, cy0 = P0.reduce((a, q) => a + q[1], 0) / nq;
      const hs = hash2(Math.round(cx0 * 17), Math.round(cy0 * 17)), age = 0.25 + 0.5 * hs;
      const q0 = Math.round(nq * 0.17), q1 = nq - 1 - Math.round(nq * 0.17), M = 40, L = [], Rr = [], wl = [];
      const w0 = Math.max(0.6, wpx(o.w));
      for (let k = 0; k <= M; k++) {
        const t = k / M, fq = q0 + (q1 - q0) * t, i0 = Math.floor(fq), i1 = Math.min(nq - 1, i0 + 1), fr = fq - i0;
        let x = P0[i0][0] + (P0[i1][0] - P0[i0][0]) * fr, y = P0[i0][1] + (P0[i1][1] - P0[i0][1]) * fr;
        const wob = 1 + 0.12 * Math.sin(t * 7.1 + hs * 9) * Math.sin(t * 3.3 + hs * 5);
        x = cx0 + (x - cx0) * wob; y = cy0 + (y - cy0) * wob;
        L.push([X(x), Y(y)]);
        wl.push(w0 * (0.3 + 0.7 * Math.sin(Math.PI * t)));
      }
      for (let k = 0; k <= M; k++) {
        const a = L[Math.max(0, k - 1)], b = L[Math.min(M, k + 1)], tx = b[0] - a[0], ty = b[1] - a[1], tl = hyp2(tx, ty) || 1;
        Rr.push([-ty / tl * wl[k] / 2, tx / tl * wl[k] / 2]);
      }
      c.save();
      c.globalCompositeOperation = 'multiply';
      c.beginPath(); L.forEach((q, k) => (k ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1])));
      c.strokeStyle = 'rgba(168,186,142,0.55)'; c.lineWidth = w0 * 2.6 + 1.5; c.lineCap = 'round'; c.stroke();
      c.restore();
      const ice = cold(cx0, cy0), wcol = ice ? [176, 194, 206] : [34, 50, 48], mcol = winter ? [112, 104, 80] : [56, 72, 44];
      for (let k = 0; k < M; k++) {
        const t = (k + 0.5) / M, n = hash2(Math.round(t * 6 + hs * 40), Math.round(hs * 97)) * 0.6 + hash2(Math.round(t * 15 + hs * 13), 3) * 0.4;
        const silt = smooth(0.66 - 0.18 * age, 0.82 - 0.18 * age, n) * (ice ? 0 : 1);
        const col = wcol.map((v, j) => v + (mcol[j] - v) * silt);
        const a = L[k], b = L[k + 1], ra = Rr[k], rb = Rr[k + 1];
        c.beginPath(); c.moveTo(a[0] + ra[0], a[1] + ra[1]); c.lineTo(b[0] + rb[0], b[1] + rb[1]); c.lineTo(b[0] - rb[0], b[1] - rb[1]); c.lineTo(a[0] - ra[0], a[1] - ra[1]); c.closePath();
        c.fillStyle = `rgba(${col[0] | 0},${col[1] | 0},${col[2] | 0},${(0.82 - 0.25 * silt).toFixed(2)})`;
        c.fill();
      }
    }
    }
    segEnd(0);
    let runs = null; // built only if a pass runs live
    const slopeAt = (x, y) => S.samp(D.SL, GW, GH, x, y) * D.kz;
    // confluence taper (V3.3, shortened in V3.3.1): a tributary ends on the trunk's centre line. It keeps its full width
    // until it is HALF-WAY inside the trunk (distance to the end < W_main/4), then narrows smoothly to 35 % at the centre
    // line — the tip is always under the trunk's water, never stopping short of the bank, and never punches through
    // to the far bank (W_main: widest channel in the 3 × 3 base cells around the junction, drawn width)
    const prepRuns = function* () {
    runs = denseRuns(riverRuns(FS, zAt, rx0, ry0, rw, rh), clamp(3 / pc, 0.04, 0.5));
    if (!D._wmax) {
      const g = new Float32Array(GW * GH);
      for (const r of D.rivers) for (const q of r) { const k = clamp(Math.round(q[1]), 0, GH - 1) * GW + clamp(Math.round(q[0]), 0, GW - 1); if (q[2] > g[k]) g[k] = q[2]; }
      D._wmax = g;
    }
    for (const run of runs) {
      if (pause && performance.now() - tY > 12) { yield; tY = performance.now(); }
      const p = run.pts, n = p.length;
      run.taper = null;
      if (n < 2 || p[n - 1][4] !== 1) continue;
      const ex = Math.round(p[n - 1][0]), ey = Math.round(p[n - 1][1]);
      let wm = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = ex + dx, yy = ey + dy; if (xx >= 0 && yy >= 0 && xx < GW && yy < GH) wm = Math.max(wm, D._wmax[yy * GW + xx]); }
      const half = Math.max(wpx(wm), 0.5) / 2; // px
      if (half < 0.4) continue;
      const tp = new Float32Array(n).fill(1);
      let dl = 0;
      for (let i = n - 1; i >= 0; i--) {
        if (i < n - 1) dl += hyp2(X(p[i + 1][0]) - X(p[i][0]), Y(p[i + 1][1]) - Y(p[i][1]));
        if (dl >= 0.5 * half) break;
        tp[i] = 0.35 + 0.65 * smooth(0, 0.5 * half, dl);
      }
      run.taper = tp;
    }
    };
    // channel colour key per vertex: ice, the estuary blend toward the coastal shallows (quantised), or river water
    const keyOf = (run, i) => {
      const q = run.pts[i];
      if (cold(q[0], q[1])) return ICE;
      const t = run.mix ? Math.round(run.mix[i] * 20) / 20 : 0;
      const b = mixc(riverCol(q), SHAL, t);
      return `rgb(${b[0] | 0},${b[1] | 0},${b[2] | 0})`;
    };
    // V3.3 hybrid water surface: channels drawn ≥ 2.5 px wide become one filled ribbon per colour stretch — Catmull–Rom
    // subdivided vertices, left / right banks offset along the averaged normal with a miter limit of 1.6 (sharper
    // turns get a round join), the polygon is the union of consistently oriented bank quads and join discs (no
    // self-intersection, no spikes, no twisted ribbon). Thinner channels keep the anti-aliased line.
    const ribbon = (run, skip) => {
      const p = run.pts, n = p.length, tp = run.taper;
      const W = (i) => wpx(p[i][2] * (run.flare ? run.flare[i] : 1)) * (tp ? tp[i] : 1);
      let i = 1;
      while (i < n) {
        if (skip(i)) { i++; continue; }
        const wide = Math.max(W(i - 1), W(i)) >= 2.5;
        let j = i;
        while (j < n && !skip(j) && (Math.max(W(j - 1), W(j)) >= 2.5) === wide) j++;
        if (!wide) {
          for (let k = i; k < j; k++) {
            c.strokeStyle = keyOf(run, k); c.lineWidth = W(k);
            c.beginPath(); c.moveTo(X(p[k - 1][0]), Y(p[k - 1][1])); c.lineTo(X(p[k][0]), Y(p[k][1])); c.stroke();
          }
        } else {
          // vertices k = i−1 … j−1, subdivided (Catmull–Rom) where a segment is longer than 5 px on screen
          const vx = [], vy = [], vw = [], vk = [];
          for (let k = i - 1; k < j; k++) {
            const k0 = Math.max(0, k - 1), k2 = Math.min(n - 1, k + 1), k3 = Math.min(n - 1, k + 2);
            const P0x = X(p[k0][0]), P0y = Y(p[k0][1]), P1x = X(p[k][0]), P1y = Y(p[k][1]), P2x = X(p[k2][0]), P2y = Y(p[k2][1]), P3x = X(p[k3][0]), P3y = Y(p[k3][1]);
            vx.push(P1x); vy.push(P1y); vw.push(W(k)); vk.push(keyOf(run, k));
            if (k === j - 1) break;
            const L = hyp2(P2x - P1x, P2y - P1y), ns = Math.min(12, Math.floor(L / 5));
            for (let q = 1; q <= ns; q++) {
              const t = q / (ns + 1), t2 = t * t, t3 = t2 * t;
              const cr = (a, b, cc, d) => 0.5 * (2 * b + (-a + cc) * t + (2 * a - 5 * b + 4 * cc - d) * t2 + (-a + 3 * b - 3 * cc + d) * t3);
              vx.push(cr(P0x, P1x, P2x, P3x)); vy.push(cr(P0y, P1y, P2y, P3y)); vw.push(W(k) + (W(k2) - W(k)) * t); vk.push(keyOf(run, k2));
            }
          }
          const m = vx.length, Lx = new Float32Array(m), Ly = new Float32Array(m), Rx = new Float32Array(m), Ry = new Float32Array(m), sharp = new Uint8Array(m);
          for (let k = 0; k < m; k++) {
            const a = Math.max(0, k - 1), b = Math.min(m - 1, k + 1);
            let tx = vx[b] - vx[a], ty = vy[b] - vy[a];
            const tl = hyp2(tx, ty) || 1;
            tx /= tl; ty /= tl;
            let mit = 1;
            if (k > 0 && k < m - 1) {
              let ix = vx[k] - vx[k - 1], iy = vy[k] - vy[k - 1];
              const il = hyp2(ix, iy) || 1;
              ix /= il; iy /= il;
              const cosH = tx * ix + ty * iy; // cos of half the turning angle
              mit = 1 / Math.max(cosH, 0.625); // miter limit 1.6
              if (cosH < 0.966) sharp[k] = 1; // turn > 30°: round join
            }
            const h = (vw[k] / 2) * mit;
            Lx[k] = vx[k] - ty * h; Ly[k] = vy[k] + tx * h; Rx[k] = vx[k] + ty * h; Ry[k] = vy[k] - tx * h;
          }
          // one fill per colour stretch (segment k−1 → k takes the colour of vertex k)
          let k = 1;
          while (k < m) {
            const key = vk[k];
            c.beginPath();
            const disc = (q) => { const r = vw[q] / 2; if (r > 0.3) { c.moveTo(vx[q] + r, vy[q]); c.arc(vx[q], vy[q], r, 0, Math.PI * 2); } };
            disc(k - 1);
            while (k < m && vk[k] === key) {
              const ax = Lx[k - 1], ay = Ly[k - 1], bx = Lx[k], by = Ly[k], cx = Rx[k], cy = Ry[k], dx = Rx[k - 1], dy = Ry[k - 1];
              const o1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax), o2 = (cx - ax) * (dy - ay) - (cy - ay) * (dx - ax);
              if (o1 * o2 < 0) { disc(k - 1); disc(k); } // banks cross (bend tighter than the half width): round join only
              else if (o1 + o2 > 0) { c.moveTo(ax, ay); c.lineTo(bx, by); c.lineTo(cx, cy); c.lineTo(dx, dy); c.closePath(); }
              else { c.moveTo(ax, ay); c.lineTo(dx, dy); c.lineTo(cx, cy); c.lineTo(bx, by); c.closePath(); }
              if (sharp[k] || k === m - 1) disc(k);
              k++;
            }
            c.fillStyle = key;
            c.fill('nonzero');
          }
        }
        i = j;
      }
    };
    // V3.3.1 (SPEC 5.8 (2')): soft sand. Levees / banks (pass 1) and the bars, mid-channel islands and point bars
    // (pass 3) are drawn into an offscreen layer, which is then softened (Gaussian blur r = clamp(0.035·pc, 0.8, 3) px,
    // or a ½-scale resample where ctx.filter is missing), given a fine grain (per-pixel alpha 0.6–1) and composited
    // at 0.85 opacity: the sand fades into the vegetation and shading around it instead of sitting on it as a hard-
    // edged single-colour shape.
    const sandL = Lab.canvas(MW, MH), sg = sandL.getContext('2d');
    sg.lineCap = sg.lineJoin = 'round';
    const blurR = clamp(0.035 * pc, 0.8, 3), hasF = typeof sg.filter === 'string';
    // V3.3.3 (SPEC 5.8 (8)): the soft layers are blended INTO the ground instead of painted over it —
    //   pass 0 (floodplain / wet valley) and pass 1 (riparian fringe): blur ×3 / ×1.5, 'multiply' at 0.85 (they tint and
    //   darken the vegetation texture underneath, which stays visible);
    //   pass 3 (sand / gravel bars, gravel margins): 'overlay' at 0.9 (lightens the ground keeping its texture) plus
    //   a 0.35 normal-blend wash of the sand colour.
    const softSand = (pass) => {
      const tmp = Lab.canvas(MW, MH), tg = tmp.getContext('2d');
      const bR = blurR * (pass === 0 ? 3 : pass === 1 ? 1.5 : 1);
      if (hasF) { tg.filter = `blur(${bR.toFixed(2)}px)`; tg.drawImage(sandL, 0, 0); tg.filter = 'none'; }
      else {
        const sm = Lab.canvas(Math.max(2, MW >> 1), Math.max(2, MH >> 1)), smg = sm.getContext('2d');
        smg.imageSmoothingEnabled = true; smg.drawImage(sandL, 0, 0, sm.width, sm.height);
        tg.imageSmoothingEnabled = true; tg.drawImage(sm, 0, 0, MW, MH);
      }
      tg.globalCompositeOperation = 'destination-in';
      tg.fillStyle = tg.createPattern(grainTile(), 'repeat');
      tg.fillRect(0, 0, MW, MH);
      c.save();
      if (pass === 3) {
        c.globalCompositeOperation = 'overlay'; c.globalAlpha = 0.9; c.drawImage(tmp, 0, 0);
        c.globalCompositeOperation = 'source-over'; c.globalAlpha = 0.35; c.drawImage(tmp, 0, 0);
      } else { c.globalCompositeOperation = 'multiply'; c.globalAlpha = 0.85; c.drawImage(tmp, 0, 0); }
      c.restore();
    };
    for (const pass of [0, 1, 2, 3, 4]) {
      if (!segLive(1 + pass)) { segEnd(1 + pass); continue; }
      if (!runs) yield* prepRuns();
      const soft = pass === 0 || pass === 1 || pass === 3, g = soft ? sg : c;
      if (soft) sg.clearRect(0, 0, MW, MH);
      for (const run of runs) {
        if (pause && performance.now() - tY > 12) { yield; tY = performance.now(); }
        const p = run.pts, n = p.length;
        const minor = p[n - 1][3] < maxO - 1;
        if (pass === 2 && !(wide && minor)) {
          ribbon(run, (i) => {
            const ax = X(p[i - 1][0]), ay = Y(p[i - 1][1]), bx = X(p[i][0]), by = Y(p[i][1]);
            if (Math.max(ax, bx) < -40 || Math.min(ax, bx) > MW + 40 || Math.max(ay, by) < -40 || Math.min(ay, by) > MH + 40) return true;
            if (p[i][4] >= 2 && p[i - 1][4] >= 2) { const B = D.braids[p[i][4] - 2]; if (B && B.Bw * pc >= 3 && B.c * pc >= 0.3) return true; }
            return false;
          });
          continue;
        }
        if (pass === 0 && wide && minor) {
          // wet-valley band instead of a full channel for small tributaries at wide scale
          g.beginPath();
          p.forEach((q, i) => (i ? g.lineTo(X(q[0]), Y(q[1])) : g.moveTo(X(q[0]), Y(q[1]))));
          g.strokeStyle = 'rgba(150,170,130,0.5)'; g.lineWidth = 2.2; g.stroke();
          continue;
        }
        for (let i = 1; i < n; i++) {
          const ax = X(p[i - 1][0]), ay = Y(p[i - 1][1]), bx = X(p[i][0]), by = Y(p[i][1]);
          if (Math.max(ax, bx) < -40 || Math.min(ax, bx) > MW + 40 || Math.max(ay, by) < -40 || Math.min(ay, by) > MH + 40) continue;
          const fl = run.flare ? run.flare[i] : 1, w = wpx(p[i][2] * fl) * (run.taper ? run.taper[i] : 1);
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
            g.strokeStyle = 'rgba(176,192,150,0.35)'; // back swamp / damp meadow (multiplied: a damp, darker green tint)
            g.lineWidth = fp;
          } else if (pass === 1) {
            // V3.3.2 (SPEC 5.1 (6)): riparian fringe instead of a continuous sand band / dark halo. Seen from above a
            // channel is lined by trees and shrubs reaching the water (gallery forest; darkest and most contrasting
            // where the land around is dry), bare only at point bars (pass 3) and, on steep reaches, by a narrow
            // gravel margin. Width ≈ 30 m per side (≥ 0.9 px), blurred with the soft layer; brown in winter.
            if (wide && minor) continue;
            const q = p[i], grav = smooth(0.006, 0.03, slopeAt(q[0], q[1]));
            if (winter && cold(q[0], q[1])) continue;
            const arid = smooth(0.6, 0.15, S.samp(D.AI, GW, GH, q[0], q[1]));
            const rip = Math.max(0.9, 30 * mpx);
            if (grav > 0.5 && w > 3) continue; // (steep reaches: a gravel margin, drawn with the bars in pass 3)
            // multiplied: a darker, greener tint of whatever grows there (gallery forest), stronger in dry land
            g.strokeStyle = winter ? `rgba(206,198,182,${(0.35 + 0.25 * arid).toFixed(2)})` : `rgba(${(196 - 40 * arid) | 0},${(210 - 30 * arid) | 0},${(178 - 50 * arid) | 0},${(0.4 + 0.4 * arid).toFixed(2)})`;
            g.lineWidth = w + 2 * rip;
          } else if (pass === 2) {
            // channel water, blending toward the colour of the coastal shallows over the last stretch
            const t = run.mix ? run.mix[i] : 0;
            g.strokeStyle = keyOf(run, i);
            g.globalAlpha = wide && minor ? 0.6 : 1;
            g.lineWidth = w; // V3.3.1: the same width rule at every scale (alpha 0.6 generalises small tributaries)
          } else if (pass === 3) {
            // V3.3.3: gravel margin of steep reaches (moved here from pass 1, blended like the bars)
            if (w > 3 && smooth(0.006, 0.03, slopeAt(p[i][0], p[i][1])) > 0.5 && !(winter && cold(p[i][0], p[i][1]))) {
              g.strokeStyle = 'rgba(150,146,132,0.7)'; g.lineWidth = w + Math.min(4, 0.8 + w * 0.08);
              g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
            }
            // sand / gravel bars on alternating sides where wide (point-bar spacing ≈ 6 W)
            if (w < 6 || winter && cold(p[i][0], p[i][1])) continue;
            const L = hyp2(bx - ax, by - ay);
            if (L < 1e-3) continue;
            // V3.3 point bar: on the inner bank of a tight bend (curvature κ·W > 0.18, at the local curvature maximum)
            // a bright crescent of sand / gravel (the convex bank where the helical flow deposits)
            if (i < n - 1) {
              const kap = (k) => {
                if (k < 1 || k > n - 2) return 0;
                const x0 = X(p[k - 1][0]), y0 = Y(p[k - 1][1]), x1 = X(p[k][0]), y1 = Y(p[k][1]), x2 = X(p[k + 1][0]), y2 = Y(p[k + 1][1]);
                const l1 = hyp2(x1 - x0, y1 - y0), l2 = hyp2(x2 - x1, y2 - y1);
                if (l1 < 1e-3 || l2 < 1e-3) return 0;
                return Math.abs(Math.atan2((x1 - x0) * (y2 - y1) - (y1 - y0) * (x2 - x1), (x1 - x0) * (x2 - x1) + (y1 - y0) * (y2 - y1))) / ((l1 + l2) / 2);
              };
              const kv = kap(i);
              if (kv * w > 0.18 && kv >= kap(i - 1) && kv >= kap(i + 1)) {
                const x2 = X(p[i + 1][0]), y2 = Y(p[i + 1][1]), l1 = L, l2 = hyp2(x2 - bx, y2 - by) || 1;
                let ix = (x2 - bx) / l2 - (bx - ax) / l1, iy = (y2 - by) / l2 - (by - ay) / l1; // toward the bend's centre
                const il = hyp2(ix, iy) || 1;
                ix /= il; iy /= il;
                const th = Math.atan2(y2 - ay, x2 - ax), rx = Math.min(w * 1.6, 0.9 / kv), ry = w * 0.26;
                const into = -Math.sin(th) * -ix + Math.cos(th) * -iy >= 0; // local +y points into the channel?
                g.save();
                g.translate(bx + ix * w * 0.5, by + iy * w * 0.5);
                g.rotate(th);
                g.fillStyle = smooth(0.004, 0.02, slopeAt(p[i][0], p[i][1])) > 0.5 ? 'rgba(160,156,144,0.9)' : 'rgba(188,174,136,0.92)';
                g.beginPath();
                g.ellipse(0, 0, rx, ry, 0, into ? 0 : Math.PI, into ? Math.PI : 2 * Math.PI);
                g.fill();
                g.restore();
                continue;
              }
            }
            // (V3.3.2: vertices are now ≈ 3 px apart, so the per-vertex chances are scaled to the segment length in
            // cells — the same number of islands / bars per km as on the 1-cell simulated path)
            const hb = hash2(Math.round(p[i][0] * 7), Math.round(p[i][1] * 7)), segC = Math.min(1, L / pc);
            if (w >= 14 && hb > 1 - 0.18 * segC) {
              // mid-channel island (中州): sand rim around a vegetated core, elongated with the flow
              g.save();
              g.translate((ax + bx) / 2, (ay + by) / 2);
              g.rotate(Math.atan2(by - ay, bx - ax));
              const lx = Math.min(w * 2.2, L * 0.9 + w * 0.6), ly = w * (0.16 + 0.08 * hb);
              g.fillStyle = 'rgba(176,164,130,0.92)';
              g.beginPath(); g.ellipse(0, 0, lx, ly, 0, 0, Math.PI * 2); g.fill();
              if (!winter) { g.fillStyle = 'rgba(70,92,52,0.85)'; g.beginPath(); g.ellipse(lx * 0.08, 0, lx * 0.62, ly * 0.55, 0, 0, Math.PI * 2); g.fill(); }
              g.restore();
              continue;
            }
            if (hb > 0.35 * segC) continue;
            const nx = -(by - ay) / L, ny = (bx - ax) / L, sd = hash2(i, n) < 0.5 ? -1 : 1;
            g.save();
            g.translate((ax + bx) / 2 + nx * sd * w * 0.24, (ay + by) / 2 + ny * sd * w * 0.24);
            g.rotate(Math.atan2(by - ay, bx - ax));
            g.fillStyle = smooth(0.004, 0.02, slopeAt(p[i][0], p[i][1])) > 0.5 ? 'rgba(150,148,138,0.85)' : 'rgba(176,164,130,0.85)';
            g.beginPath();
            g.ellipse(0, 0, Math.min(w * 1.4, L * 0.8 + w * 0.5), w * 0.17, 0, 0, Math.PI * 2);
            g.fill();
            g.restore();
            continue;
          } else continue;
          g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
          g.globalAlpha = 1;
        }
      }
      if (soft) softSand(pass);
      segEnd(1 + pass);
    }
    // braided reaches (Murray–Paola cells) and delta distributary networks (DeltaRCM), drawn in their local frames
    if (segLive(6)) drawBraids(c, X, Y, mpx, pc, cold, winter);
    segEnd(6);
    if (segLive(7)) drawDeltas(c, X, Y, mpx, pc, zAt, rgb, SHAL, winter);
    segEnd(7);
    if (segLive(8) && FS.streams) {
      for (const r of FS.streams) {
        // detail tributaries: clipped at the coast as well
        // V3.3.1: stroked in short chunks with each chunk's own Finnegan width (the same wpx rule as the main rivers),
        // so a tributary widens downstream instead of carrying its junction width up to the source
        let end = r.length;
        for (let i = 0; i < r.length; i++) if (zAt(r[i][0], r[i][1]) <= 0) { end = i; break; }
        const ice = cold(r[0][0], r[0][1]);
        for (let i0 = 0; i0 < end - 1; i0 += 5) {
          const i1 = Math.min(end - 1, i0 + 5);
          c.beginPath(); c.moveTo(X(r[i0][0]), Y(r[i0][1]));
          for (let i = i0 + 1; i <= i1; i++) c.lineTo(X(r[i][0]), Y(r[i][1]));
          const qm = r[(i0 + i1) >> 1];
          c.lineWidth = wpx(qm[2]);
          // V3.3.3: the same river colour as the main channels (was a fixed navy)
          if (ice) c.strokeStyle = 'rgba(176,194,206,0.8)'; else { const rc = riverCol(qm); c.strokeStyle = `rgba(${rc[0] | 0},${rc[1] | 0},${rc[2] | 0},0.9)`; }
          c.stroke();
        }
      }
    }
    segEnd(8);
    if (useRC) rivCache = { D, FS, MW, MH, rx0, ry0, rw, rh, winter, seg, q: Float64Array.from(cq), r: Uint8Array.from(cr), ops: (ops.code = ops.code.slice(0, ops.nc), ops.num = ops.num.slice(0, ops.nn), ops.sm = null, ops) };
    })();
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
    const vg = c.createRadialGradient(X + Wd / 2, Y + Hd / 2, Math.min(Wd, Hd) * 0.35, X + Wd / 2, Y + Hd / 2, hyp2(Wd, Hd) * 0.55);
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
    c.fillText(`SAT-TAC // ORTHO // MONTH ${mi() < 12 ? String(mi() + 1).padStart(2, '0') : 'ANNUAL MEAN'} // LAT ${Math.abs(D.phiC).toFixed(1)}${D.phiC >= 0 ? 'N' : 'S'} // GRID ${step} KM // ${D.seed.toString(16).toUpperCase().padStart(8, '0')}`, X + 12 * s, Y + Hd - 10 * s);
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
  let oldHi = null;
  // Abstraction (st.abstr 0..1) generalises every line the way a period chart would: Douglas–Peucker with a tolerance
  // growing as a^1.5, then Chaikin smoothing; small islands, minor rivers and fine contours drop out, the hand
  // wobble grows. bakeOld(null) bakes the full sheet at k px/cell (zoom only scales this image); bakeOld(reg) redraws
  // the vectors of one region at the current zoom (the "高精細再描画" button) with line weights re-chosen for it.
  function dpSimplify(pl, eps) {
    const n = pl.length >> 1;
    if (n < 3 || eps <= 0) return pl;
    // closed loop (start = end): the chord is degenerate, so split at the vertex farthest from the start
    if (hyp2(pl[0] - pl[n * 2 - 2], pl[1] - pl[n * 2 - 1]) < 1e-6) {
      if (n < 5) return pl;
      let f = 1, fd = -1;
      for (let i = 1; i < n - 1; i++) { const d = hyp2(pl[i * 2] - pl[0], pl[i * 2 + 1] - pl[1]); if (d > fd) { fd = d; f = i; } }
      const A = dpSimplify(pl.slice(0, f * 2 + 2), eps), Bq = dpSimplify(pl.slice(f * 2), eps);
      return A.concat(Bq.slice(2));
    }
    const keep = new Uint8Array(n);
    keep[0] = keep[n - 1] = 1;
    const stack = [0, n - 1];
    while (stack.length) {
      const b = stack.pop(), a = stack.pop();
      const ax = pl[a * 2], ay = pl[a * 2 + 1], bx = pl[b * 2], by = pl[b * 2 + 1];
      const dx = bx - ax, dy = by - ay, L = hyp2(dx, dy) || 1e-9;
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
      const closed = hyp2(pl[0] - pl[n * 2 - 2], pl[1] - pl[n * 2 - 1]) < 1e-6;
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
  const plLen = (pl) => { let L = 0; for (let i = 2; i < pl.length; i += 2) L += hyp2(pl[i] - pl[i - 2], pl[i + 1] - pl[i - 1]); return L; };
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
        const corner = Math.min(hyp2(x - 60, y - 60), hyp2(x - GW + 60, y - 60), hyp2(x - 60, y - GH + 60), hyp2(x - GW + 60, y - GH + 60));
        const v = Math.min(D.WD[i], 30) - corner * 0.08;
        if (v > bv) { bv = v; best = i; }
      }
    const rose = { x: best % GW, y: (best / GW) | 0, r: clamp(D.WD[best] * 0.75, 14, 34) };
    {
      const lc = Lab.canvas(MW, MH), l = lc.getContext('2d');
      const [rx, ry] = P(rose.x, rose.y);
      for (let i = 0; i < 32; i++) {
        const an = (i / 32) * Math.PI * 2, L = hyp2(GW, GH) * kk * 1.2;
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
          acc += hyp2(dx, dy);
          if (acc < hsp) continue;
          acc = 0;
          const x = pl[i], y = pl[i + 1];
          if (!inReg(x, y, 3)) continue;
          const gx = bilerp(D.GX, GW, GH, x, y), gy = bilerp(D.GY, GW, GH, x, y), m = hyp2(gx, gy);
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
        if (h > 0.5 && ok && D.tect.volc.every((v) => hyp2(v.x - jx, v.y - jy) > 6) && inReg(jx, jy, 10)) peaks.push([jx, jy, h, 0]);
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
    wake();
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
      const rd = hyp2(rose.x - fx * GW, rose.y - fy * GH);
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
        else if (layer === 'prec') { if (land || lake) ramp(m < 12 ? RAMP.precipM : RAMP.precip, m < 12 ? FS.Ps[m][i] : FS.Pann[i], col); else { ramp(m < 12 ? RAMP.precipM : RAMP.precip, m < 12 ? FS.Ps[m][i] : FS.Pann[i], col); a = 150; } }
        else if (layer === 'ai') { if (land) ramp(RAMP.ai, monthAI(FS, m, i), col); else { col[0] = 14; col[1] = 28; col[2] = 48; a = 120; } }
        else if (layer === 'biome') { const b = BIOMES[FS.bio[i]].col; col[0] = b[0]; col[1] = b[1]; col[2] = b[2]; if (!land && !lake) a = 90; }
        else if (layer === 'soil') {
          // four-component additive mix (fertile / gravel / bare rock / volcanic), brightness ∝ fertility
          if (!land || lake) { col[0] = 14; col[1] = 22; col[2] = 34; a = land || lake ? 140 : 110; }
          else {
            const f = FS.soilF[i], g = FS.soilC[i], r = FS.soilR[i], v = FS.soilV[i], fe = 0.6 + 0.4 * clamp(FS.fert[i], 0, 1);
            col[0] = (f * 60 + g * 236 + r * 160 + v * 210) * fe; col[1] = (f * 170 + g * 200 + r * 150 + v * 70) * fe; col[2] = (f * 70 + g * 120 + r * 160 + v * 190) * fe;
          }
        }
        else if (layer === 'wind') { const [u, v] = S.windAt(D, m, bx, by); ramp(RAMP.wind, hyp2(u, v), col); }
        else if (layer === 'sst') {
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
        else if (layer !== 'biome' && layer !== 'ai' && layer !== 'sst' && layer !== 'soil' && layer !== 'elev') sh = 0.85;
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
  const cs8 = () => clamp(1.6 * pxPerCell(), 2, 7);
  function overlayVectors(FS, layer) {
    const c = c2, m = mi(), s = dpr;
    c.save();
    c.beginPath(); c.rect(rect.x * dpr, rect.y * dpr, rect.w * dpr, rect.h * dpr); c.clip();
    c.lineJoin = c.lineCap = 'round';
    if (layer === 'contour' || (layer === 'elev' && !st.vec.contour)) {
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
    if (layer === 'prec') {
      // rain shadow: land getting < 60 % of its regional (≈ 40 km) mean precipitation
      const sh = fsLines(FS, 'shadow' + m, () => {
        const P = m < 12 ? FS.Ps[m] : FS.Pann, r = clamp(Math.round(40 / ((FS.cs || 1) * D.km)), 3, 40);
        const Pb = S.blur(P, FS.w, FS.h, r, 2), Ps = S.blur(P, FS.w, FS.h, Math.max(1, r >> 3), 1);
        const ratio = fmapS(Ps, (p, i) => (FS.H[i] > 0 ? p / Math.max(1e-3, Pb[i]) : 1));
        return Lab.contours(ratio, FS.w, FS.h, 0.6).filter((pl) => pl.length > 40);
      });
      c.strokeStyle = 'rgba(110,50,10,0.9)'; c.lineWidth = 1.5 * s; c.setLineDash([3 * s, 3 * s]);
      strokeFsLines(FS, sh);
      c.setLineDash([]);
    }
    if (layer === 'biome') {
      const lines = fsLines(FS, 'ai', () => {
        const a = fmapS(FS.AI, (v, i) => (FS.H[i] > 0 ? Math.min(v, 5) : 5));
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
    if ((layer === 'prec' || layer === 'biome') && !st.vec.hydro) {
      c.strokeStyle = layer === 'prec' ? 'rgba(10,30,90,0.75)' : 'rgba(30,90,170,0.85)';
      for (const r of riverRuns(D, riverZ(D), 0, 0, GW, GH).map((q) => q.pts)) {
        c.lineWidth = (0.4 + 0.25 * Math.min(r[r.length - 1][3], 6)) * s * Math.min(2, Math.sqrt(view.z));
        strokePts(r);
      }
      if (FS.streams) { c.lineWidth = 0.8 * s; for (const r of FS.streams) strokePts(r); }
    }
    if (layer === 'sst') {
      // coastal upwelling (selected month; annual mean on 年平均): cyan hatch on the climate grid
      const U = m < 12 ? D.upwM[m] : D.upw, h = cs8();
      c.strokeStyle = 'rgba(120,240,255,0.75)'; c.lineWidth = 1 * s;
      c.beginPath();
      for (let cy = 0; cy < Hc; cy++) for (let cx = 0; cx < Wc; cx++) {
        if (U[cy * Wc + cx] < 0.35) continue;
        const bx = (cx + 0.5) * CF - 0.5, by = (cy + 0.5) * CF - 0.5;
        if (D.H[cellIdx(bx, by)] > 0) continue;
        const [X, Y] = toScr(bx, by);
        if (X < rect.x - 8 || Y < rect.y - 8 || X > rect.x + rect.w + 8 || Y > rect.y + rect.h + 8) continue;
        c.moveTo((X - h) * s, (Y + h) * s); c.lineTo((X + h) * s, (Y - h) * s);
      }
      c.stroke();
    }
    if (layer === 'crust') {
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
          acc += hyp2(bx - ax, by - ay);
          if (acc < spacing) continue;
          acc = 0;
          const [sx, sy] = toScr(bx, by), dx = bx - ax, dy = by - ay, dl = hyp2(dx, dy) || 1;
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
    if (layer !== 'contour' && layer !== 'crust') {
      c.strokeStyle = 'rgba(10,14,20,0.7)';
      c.lineWidth = 1.1 * s;
      strokeFsLines(FS, fsLines(FS, 'coast', () => Lab.contours(FS.H, FS.w, FS.h, 0)));
    }
    c.restore();
  }
  /* ---- DOM legend (one per base layer), built from the same RAMP stops as the rasters ---- */
  const LEG = {
    elev: { t: '標高・水深（白線＝海岸線 0 m、細線＝1000 m 毎の等高線・等深線、−200 m ≈ 大陸棚外縁）', u: 'm', stops: RAMP.elev, ticks: [-6000, -3000, 0, 2000, 4000, 7200], x: '<span class="sw" style="background:linear-gradient(90deg,#78c4ce,#246496)"></span>湖（湖面からの水深）' },
    tect: { t: '地殻応力 σ（赤＝圧縮・青＝引張、プレートごとの淡い色味）', u: '', stops: RAMP.stress, ticks: [-1, -0.5, 0, 0.5, 1] },
    temp: { t: '気温（白破線＝0 °C 線：凍結・雪線）', u: '°C', stops: RAMP.temp, ticks: [-20, -10, 0, 10, 20, 30] },
    prec: { t: '降水量（茶破線＝雨陰：周辺平均の60 %未満）', u: 'mm / 年', stops: RAMP.precip, ticks: [0, 400, 800, 1300, 2200, 3500] },
    precM: { t: '降水量（茶破線＝雨陰：周辺平均の60 %未満）', u: 'mm / 月', stops: RAMP.precipM, ticks: [0, 30, 60, 100, 170, 280, 450] },
    sst: { t: '海面水温偏差 ΔT（暖流＝赤系・寒流＝青系）', u: '°C', stops: RAMP.sst, ticks: [-5, -3, -1, 0, 1, 3, 5], x: '<span class="sw" style="background:repeating-linear-gradient(135deg,#78f0ff 0 2px,transparent 2px 5px)"></span>沿岸湧昇域' },
  };
  const rgb = (c) => `rgb(${c.map(Math.round).join(',')})`;
  function updateLegend() {
    const L = ui.legend;
    if (!L) return;
    const id = st.base, on = isAer() && D && id !== 'none';
    L.style.display = on ? '' : 'none';
    if (!on) return;
    const m = mi();
    let h = '';
    if (id === 'soil') {
      h = '<div class="lt">土壌組成（明度＝肥沃度）</div><div class="ls">' + [['肥沃土', [60, 170, 70]], ['砂礫', [236, 200, 120]], ['裸岩', [160, 150, 160]], ['火山性', [210, 70, 190]]].map(([n, c]) => `<span><em style="background:${rgb(c)}"></em>${n}</span>`).join('') + '</div>';
    } else if (id === 'biome') {
      const cnt = new Map();
      for (let i = 0; i < N; i += 2) if (D.H[i] > 0) cnt.set(D.bio[i], (cnt.get(D.bio[i]) || 0) + 1);
      const top = [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([b]) => BIOMES[b]).filter(Boolean);
      h = '<div class="lt">バイオーム（T・AI・ΔT・傾斜・火山から連続判定：この地図の主なもの）</div><div class="ls">' + top.map((b) => `<span><em style="background:${css(b.col)}"></em>${b.name}</span>`).join('') + '</div><div class="lx">破線：AI 0.2（乾燥）/ 0.5（半乾燥）/ 0.65（湿潤）の境界</div>';
    } else {
      const G = LEG[id === 'prec' && m < 12 ? 'precM' : id];
      if (!G) { L.style.display = 'none'; return; }
      const v0 = G.stops[0][0], v1 = G.stops[G.stops.length - 1][0], pos = (v) => clamp((v - v0) / (v1 - v0), 0, 1);
      h = `<div class="lt">${G.t}　${id === 'elev' || id === 'tect' ? '' : monthLabel(m)}${G.u ? '　[' + G.u + ']' : ''}</div>`;
      h += `<div class="lg" style="background:linear-gradient(90deg,${G.stops.map(([v, c]) => `${rgb(c)} ${(pos(v) * 100).toFixed(1)}%`).join(',')})"></div><div class="lk">`;
      for (const t of G.ticks) h += `<span style="left:${(pos(t) * 100).toFixed(1)}%">${t > 0 && id !== 'prec' && id !== 'elev' ? '+' : ''}${t}</span>`;
      h += '</div>';
      if (G.x) h += `<div class="lx">${G.x}</div>`;
    }
    L.innerHTML = h;
  }

  /* ---- 水系・分水嶺: Strahler-coloured channels + divides of the largest basins (D∞ receivers D.rec) ---- */
  let basinCache = null, contourSet = null;
  function basins() {
    if (basinCache && basinCache.D === D) return basinCache;
    const rec = D.rec, lab = new Int32Array(N).fill(-1), stack = [];
    const landC = (i) => D.H[i] > 0 && !(D.lake && D.lake[i]);
    for (let i = 0; i < N; i++) {
      if (lab[i] >= 0 || !landC(i)) continue;
      let j = i, guard = 0; stack.length = 0;
      while (j >= 0 && lab[j] < 0 && guard++ < 20000) { stack.push(j); lab[j] = -2; const r = rec[j]; if (r < 0 || D.H[r] <= 0) { j = -1; break; } j = r; }
      const L = j >= 0 && lab[j] >= 0 ? lab[j] : stack[stack.length - 1];
      for (const q of stack) lab[q] = L;
    }
    const area = new Map();
    for (let i = 0; i < N; i++) if (lab[i] >= 0 && landC(i)) area.set(lab[i], (area.get(lab[i]) || 0) + 1);
    const top = new Set([...area.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map((e) => e[0]));
    const segs = [];
    for (let y = 0; y < GH - 1; y++) for (let x = 0; x < GW - 1; x++) {
      const i = y * GW + x, a = lab[i];
      if (a < 0 || !landC(i)) continue;
      const r = lab[i + 1], d = lab[i + GW];
      if (r >= 0 && landC(i + 1) && r !== a && (top.has(a) || top.has(r))) segs.push(x + 0.5, y - 0.5, x + 0.5, y + 0.5);
      if (d >= 0 && landC(i + GW) && d !== a && (top.has(a) || top.has(d))) segs.push(x - 0.5, y + 0.5, x + 0.5, y + 0.5);
    }
    basinCache = { D, segs };
    return basinCache;
  }
  const OC = ['#9be7ff', '#7dd3fc', '#38bdf8', '#22d3ee', '#0ea5e9', '#2563eb', '#1d4ed8', '#1e3a8a'];
  function drawHydro(FS) {
    const c = c2, s = dpr, Bn = basins();
    c.save();
    c.beginPath(); c.rect(rect.x * s, rect.y * s, rect.w * s, rect.h * s); c.clip();
    c.lineJoin = c.lineCap = 'round';
    c.strokeStyle = 'rgba(255,214,120,0.85)'; c.lineWidth = 1.2 * s; c.setLineDash([4 * s, 3 * s]);
    c.beginPath();
    const g = Bn.segs;
    for (let q = 0; q < g.length; q += 4) { const [a, b] = toScr(g[q], g[q + 1]), [e, f] = toScr(g[q + 2], g[q + 3]); c.moveTo(a * s, b * s); c.lineTo(e * s, f * s); }
    c.stroke(); c.setLineDash([]);
    const zf = Math.min(2, Math.sqrt(view.z));
    for (const r of riverRuns(D, riverZ(D), 0, 0, GW, GH)) {
      const pts = r.pts, ord = pts[pts.length - 1][3] || 1;
      if (ord < 2 && view.z < 2.5) continue;
      c.strokeStyle = OC[clamp(ord - 1, 0, 7)];
      c.lineWidth = (0.5 + 0.4 * Math.min(ord, 7)) * s * zf;
      strokePts(pts);
    }
    if (FS.streams && FS.detail) { c.strokeStyle = OC[0]; c.lineWidth = 0.7 * s; for (const r of FS.streams) strokePts(r); }
    c.restore();
  }

  /* ---- animated layers (気流 / 海流 together or alone): white wind streaks; warm / cold current streamlines ---- */
  let particles = null, windP = null, trail = null, trailCtx = null, scr = null, trailClear = true, curMax = 0, curMaxD = null;

  /* ---- V3.3.5 (SPEC 8.5): 3D Lagrangian wind tracers ----
     Each tracer has a map position (x, y; base cells) and an altitude z (m, H_s … Z_trop = 12 km), kept in typed
     arrays and integrated in place. Horizontal wind: W = (1 − α_z)·W_low + α_z·W_high, α_z = smoothstep(600, 4500,
     h_AGL), h_AGL = z − H_s (H_s: smoothed relief). Vertical velocity (display rate, m per display second):
       w = (1 − 0.75 α_z)·(V·∇H_s)                        orographic: the tracer follows the terrain envelope (rises on
                                                         windward slopes, sinks in the lee) — scale-free, V = its own
                                                         map velocity
         + K_c·(w_merid + 0.35·(1 − α_z)·windW)·sin(π·clamp(z/Z_trop, 0.05, 0.95))   L2 circulation (Hadley / ITCZ /
                                                         fronts ascent, subtropical-high descent), K_c = 700 m/s
         − w_s                                           slow settling 15–35 m/s (per tracer)
     ascent fades to 0 over the 2.5 km below Z_trop. Respawn when z ≤ H_s, at the end of life or off screen; new
     tracers: 60 % low (h_AGL 100–1800 m), 40 % mid / high (2000–9500 m). Drawing never offsets (x, y): tracers are
     drawn in ascending z (8 z-layers), each with a drop shadow offset (d_s, d_s), d_s = clamp(h_AGL / 1600, 0, 6.5) px,
     rgba(6,10,16, 0.28 α_z); colour / alpha / width follow α_z (warm amber-white #ffe6bd, α 0.48–0.62, 0.85–1.1 px →
     ice blue #ccf4ff → white, α 0.82–0.95, 1.4–2.1 px); screen speed × (0.8 + 0.55 α_z) (motion parallax: high
     tracers glide faster and leave longer trails). */
  const ZTROP = 12000, NZL = 8, NAC = 8; // z-layers × α_z colour classes (× 2 speed classes)
  function windSet(n) {
    const P = { n, x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), age: new Float32Array(n), life: new Float32Array(n), ax: new Float32Array(n), ay: new Float32Array(n), ws: new Float32Array(n), fresh: new Uint8Array(n) };
    P.age.fill(0); P.init = true;
    return P;
  }
  // hook (V3.4, 3D hex): called per successful step as hook(k, nx, ny, nz, s, az) instead of the 2D drawing
  function windStep(P, dt, m, x0, y0, ww, hh, pxC, zf, VIS_W, VIS_WMIN, t, hook) {
    const S = Lab.MapSim, CF = S.CF, CW = S.CW, CH = S.CH;
    const Wl = m < 12 ? D.wind[m] : D.windAnn, Ww = m < 12 ? D.windW[m] : D.windWAnn;
    const Wh = D.windHi ? (m < 12 ? D.windHi[m] : D.windHiAnn) : Wl, Wm = D.wmerid ? (m < 12 ? D.wmerid[m] : D.wmeridAnn) : null;
    const AH = D._airH, GX = D._airGx, GY = D._airGy;
    // bilinear sampler on the climate grid (base cell → climate coords), inlined for speed
    let si = 0, sfx = 0, sfy = 0;
    const cset = (x, y) => {
      let cx = (x + 0.5) / CF - 0.5, cy = (y + 0.5) / CF - 0.5;
      cx = cx < 0 ? 0 : cx > CW - 1.001 ? CW - 1.001 : cx; cy = cy < 0 ? 0 : cy > CH - 1.001 ? CH - 1.001 : cy;
      const ix = cx | 0, iy = cy | 0; si = iy * CW + ix; sfx = cx - ix; sfy = cy - iy;
    };
    const cs = (a) => (a[si] * (1 - sfx) + a[si + 1] * sfx) * (1 - sfy) + (a[si + CW] * (1 - sfx) + a[si + CW + 1] * sfx) * sfy;
    let bi = 0, bfx = 0, bfy = 0;
    const bset = (x, y) => {
      x = x < 0 ? 0 : x > GW - 1.001 ? GW - 1.001 : x; y = y < 0 ? 0 : y > GH - 1.001 ? GH - 1.001 : y;
      const ix = x | 0, iy = y | 0; bi = iy * GW + ix; bfx = x - ix; bfy = y - iy;
    };
    const bs = (a) => (a[bi] * (1 - bfx) + a[bi + 1] * bfx) * (1 - bfy) + (a[bi + GW] * (1 - bfx) + a[bi + GW + 1] * bfx) * bfy;
    const spawnW = (k, initAge) => {
      const x = x0 + Math.random() * ww, y = y0 + Math.random() * hh;
      bset(x, y);
      const hs = bs(AH), lo = Math.random() < 0.6;
      P.x[k] = x; P.y[k] = y;
      P.z[k] = Math.min(ZTROP - 200, hs + (lo ? 100 + Math.random() * 1700 : 2000 + Math.random() * 7500));
      P.life[k] = 1.2 + Math.random() * 2.6;
      P.age[k] = initAge ? Math.random() * P.life[k] : 0;
      P.ws[k] = 15 + Math.random() * 20;
      P.fresh[k] = 1;
    };
    if (P.init) { for (let k = 0; k < P.n; k++) spawnW(k, true); P.init = false; }
    // batches: layer (by z) × colour class (by α_z) × speed class → line paths and shadow paths
    const NB = NZL * NAC * 2;
    if (!P.lp || P.lp.length !== NB) { P.lp = new Array(NB); P.sp = new Array(NB); }
    const LP = P.lp, SP = P.sp;
    for (let b = 0; b < NB; b++) { LP[b] = null; SP[b] = null; }
    const sc = pxC * zf; // screen px per base cell × zoom factor
    const vx0 = view.x * GW - 0.5, vy0 = view.y * GH - 0.5, zs = (rect.w / GW) * view.z * dpr, zsy = (rect.h / GH) * view.z * dpr; // toScr inlined (device px)
    const rx = rect.x * dpr, ry = rect.y * dpr;
    for (let k = 0; k < P.n; k++) {
      let x = P.x[k], y = P.y[k], z = P.z[k];
      bset(x, y);
      const hs = bs(AH), h = z - hs;
      const az = h <= 600 ? 0 : h >= 4500 ? 1 : ((h - 600) / 3900) ** 2 * (3 - 2 * ((h - 600) / 3900));
      cset(x, y);
      let u = 0, v = 0, wl = 0;
      if (az < 0.999) { u = (1 - az) * cs(Wl.u); v = (1 - az) * cs(Wl.v); wl = cs(Ww); }
      if (az > 0.001) { u += az * cs(Wh.u); v += az * cs(Wh.v); }
      const s = Math.sqrt(u * u + v * v);
      if (s < 0.05) { spawnW(k, false); continue; }
      const px = Math.max(VIS_WMIN, VIS_W * Math.pow(s, 0.75)) * (0.8 + 0.55 * az), kk = (px * zf) / pxC / s;
      const cu = u * kk, cv = v * kk; // base cells per display second
      // vertical: orographic (terrain envelope) + L2 circulation × sin envelope − settling; damped below Z_trop
      const zr = z / ZTROP, env = Math.sin(Math.PI * (zr < 0.05 ? 0.05 : zr > 0.95 ? 0.95 : zr));
      let w = (1 - 0.75 * az) * (cu * bs(GX) + cv * bs(GY)) + 700 * ((Wm ? cs(Wm) : 0) + 0.35 * (1 - az) * wl) * env;
      if (w > 0) w *= z >= ZTROP ? 0 : z <= ZTROP - 2500 ? 1 : (ZTROP - z) / 2500;
      w -= P.ws[k];
      const nx = x + cu * dt, ny = y + cv * dt, nz = Math.min(ZTROP, z + w * dt);
      P.age[k] += dt;
      bset(nx, ny);
      if (P.age[k] > P.life[k] || nx < x0 || ny < y0 || nx > x0 + ww || ny > y0 + hh || nz <= bs(AH)) { spawnW(k, false); continue; }
      if (hook) { hook(k, nx, ny, nz, s, az); P.fresh[k] = 0; P.x[k] = nx; P.y[k] = ny; P.z[k] = nz; continue; }
      if (P.fresh[k]) { P.ax[k] = x; P.ay[k] = y; P.fresh[k] = 0; }
      const ax = rx + (P.ax[k] - vx0) * zs, ay = ry + (P.ay[k] - vy0) * zsy, bx = rx + (nx - vx0) * zs, by = ry + (ny - vy0) * zsy;
      if (Math.abs(bx - ax) + Math.abs(by - ay) >= 0.8 * dpr) {
        const lz = Math.min(NZL - 1, ((nz / ZTROP) * NZL) | 0), ac = Math.min(NAC - 1, (az * NAC) | 0), sq = s >= 7 ? 1 : 0;
        const b = (lz * NAC + ac) * 2 + sq;
        const L = LP[b] || (LP[b] = new Path2D());
        L.moveTo(ax, ay); L.lineTo(bx, by);
        const ds = Math.min(6.5, Math.max(0, nz - hs) / 1600) * dpr;
        if (ds > 0.3 * dpr && az > 0.02) { const Sh = SP[b] || (SP[b] = new Path2D()); Sh.moveTo(ax + ds, ay + ds); Sh.lineTo(bx + ds, by + ds); }
        P.ax[k] = nx; P.ay[k] = ny;
      }
      P.x[k] = nx; P.y[k] = ny; P.z[k] = nz;
    }
    if (hook) return;
    // draw in ascending z: per layer the shadows first, then the lines (low warm → high ice-blue / white)
    const LO = [255, 230, 189], ICE = [204, 244, 255];
    for (let lz = 0; lz < NZL; lz++) {
      for (let b = lz * NAC * 2; b < (lz + 1) * NAC * 2; b++) if (SP[b]) {
        const a = ((((b >> 1) % NAC) + 0.5) / NAC);
        t.lineWidth = (0.85 + 0.75 * a + 0.25 * (b & 1)) * dpr; t.strokeStyle = `rgba(6,10,16,${(0.28 * a).toFixed(3)})`; t.stroke(SP[b]);
      }
      for (let b = lz * NAC * 2; b < (lz + 1) * NAC * 2; b++) if (LP[b]) {
        const a = ((((b >> 1) % NAC) + 0.5) / NAC), sq = b & 1;
        const c = a < 0.6 ? LO.map((v, i) => v + (ICE[i] - v) * (a / 0.6)) : ICE.map((v) => v + (255 - v) * ((a - 0.6) / 0.4));
        const al = 0.48 + 0.14 * sq + (0.34 + 0.0 * sq) * a, lw = (0.85 + 0.25 * sq + (0.55 + 0.25 * sq) * a) * dpr;
        if (a < 0.5) { t.lineWidth = lw + 0.9 * dpr; t.strokeStyle = `rgba(10,14,20,${(0.2 * (1 - a)).toFixed(3)})`; t.stroke(LP[b]); }
        t.lineWidth = lw; t.strokeStyle = `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.min(0.95, al).toFixed(3)})`; t.stroke(LP[b]);
      }
    }
  }
  // smoothed relief under the wind H_s (m) and its gradient (m per base cell), cached per map (2D and 3D tracers)
  function ensureAir() {
    if (!D._airH) {
      const r = clamp(Math.round(15 / D.km), 2, 12), a0 = fmapS(D.Hs || D.H, (v) => Math.max(0, v) * S.ZU), b0 = new Float32Array(GW * GH);
      for (let it = 0; it < 2; it++) {
        for (let y = 0; y < GH; y++) { let acc = 0; for (let x = -r; x <= r; x++) acc += a0[y * GW + clamp(x, 0, GW - 1)]; for (let x = 0; x < GW; x++) { b0[y * GW + x] = acc / (2 * r + 1); acc += a0[y * GW + clamp(x + r + 1, 0, GW - 1)] - a0[y * GW + clamp(x - r, 0, GW - 1)]; } }
        for (let x = 0; x < GW; x++) { let acc = 0; for (let y = -r; y <= r; y++) acc += b0[clamp(y, 0, GH - 1) * GW + x]; for (let y = 0; y < GH; y++) { a0[y * GW + x] = acc / (2 * r + 1); acc += b0[clamp(y + r + 1, 0, GH - 1) * GW + x] - b0[clamp(y - r, 0, GH - 1) * GW + x]; } }
      }
      D._airH = a0;
      const gx = new Float32Array(GW * GH), gy = new Float32Array(GW * GH);
      for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
        const i = y * GW + x;
        gx[i] = (a0[y * GW + Math.min(GW - 1, x + 1)] - a0[y * GW + Math.max(0, x - 1)]) / (x > 0 && x < GW - 1 ? 2 : 1);
        gy[i] = (a0[Math.min(GH - 1, y + 1) * GW + x] - a0[Math.max(0, y - 1) * GW + x]) / (y > 0 && y < GH - 1 ? 2 : 1);
      }
      D._airGx = gx; D._airGy = gy;
    }
  }
  function drawAnim(dt) {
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
    dt = Math.min(dt, 0.05);
    const m = mi(), kinds = [];
    if (st.vec.wind) kinds.push('wind');
    if (st.vec.curr) kinds.push('curr');
    if (st.vec.curr && curMaxD !== D) {
      const sp = [];
      for (let j = 0; j < D.cur.u.length; j++) sp.push(hyp2(D.cur.u[j], D.cur.v[j]));
      sp.sort((a, b) => a - b);
      curMax = Math.max(1e-4, sp[Math.floor(sp.length * 0.97)]);
      curMaxD = D;
    }
    const x0 = view.x * GW - 0.5, y0 = view.y * GH - 0.5, ww = GW / view.z, hh = GH / view.z;
    // final coastline mask (base grid: sea = H ≤ 0 and not a lake) — current particles never enter land
    const sea = (x, y) => { const i = cellIdx(x, y); return D.H[i] <= 0 && !D.lake[i]; };
    const spawn = (p) => {
      p.dead = false;
      for (let tries = 0; tries < 24; tries++) {
        p.x = x0 + Math.random() * ww;
        p.y = y0 + Math.random() * hh;
        if (p.k !== 'curr' || sea(p.x, p.y)) break;
        if (tries === 23) p.dead = true; // no sea in view: stay invisible, retry next frame
      }
      p.age = 0;
      p.life = 1.2 + Math.random() * 2.6;
      p.ax = null; // anchor: last drawn point (map cells)
    };
    const area = rect.w * rect.h, share = kinds.length > 1 ? 0.6 : 1;
    const nOf = (kd) => Math.round(share * clamp(area / (kd === 'curr' ? 150 : 210), 900, kd === 'curr' ? 4200 : 3600) * (mode === 'phone' ? 0.6 : 1));
    const key = kinds.map((kd) => kd + nOf(kd)).join();
    if (!particles || particles.key !== key) {
      particles = [];
      particles.key = key;
      // currents: plain objects; wind: the typed-array 3D tracer set below (V3.3.5)
      if (st.vec.curr) for (let i = 0, n = nOf('curr'); i < n; i++) { const p = { k: 'curr' }; spawn(p); p.age = Math.random() * p.life; particles.push(p); }
      windP = st.vec.wind ? windSet(nOf('wind')) : null;
    }
    const t = trailCtx;
    t.globalCompositeOperation = 'destination-in';
    t.fillStyle = `rgba(0,0,0,${Math.pow(st.vec.curr ? 0.92 : 0.9, dt * 60).toFixed(3)})`; // trail fade per 60 Hz frame
    t.fillRect(0, 0, trail.width, trail.height);
    t.globalCompositeOperation = 'source-over';
    t.lineCap = 'round';
    // paths: current 4 strength classes × 5 thermal classes (0–19)
    const paths = Array.from({ length: 20 }, () => new Path2D());
    // DISPLAY coefficients only (the simulated fields are never changed): screen speed in CSS px/s, × z^0.25 when zoomed.
    //   wind     v_px = VIS_W·|W|^0.75, at least VIS_WMIN for any |W| ≥ 0.05 m/s  (1 m/s → 16, 2 → 27, 8 → 90, 15 → 152)
    //   current  v_px = VIS_C·(|C|/curMax)^0.6, at least VIS_CMIN for any |C| > 1 % of curMax  (curMax = p97 of the annual mean)
    const VIS_W = 16, VIS_WMIN = 10, VIS_C = 55, VIS_CMIN = 14;
    // smoothed relief under the wind H_s (m; box blur r ≈ 15 km, sea / lakes at their surface, ≥ 0) — air flows over
    // the envelope of the terrain, not over every valley — and its gradient (m per base cell); cached per map
    ensureAir();
    const pxC = rect.w / ww, zf = Math.pow(view.z, 0.25); // screen px per base cell; zoom factor
    const dirSp = (u, v, s, px) => { const k = s > 1e-9 ? (px * zf) / pxC / s : 0; return [u * k, v * k]; }; // keep direction, set speed
    for (const p of particles) {
      if (p.dead || !sea(p.x, p.y)) { spawn(p); continue; }
      let u, v, bucket = 0;
      const r = S.currentAt(D, p.x, p.y, m);
      // V3.3.1 (SPEC 8.5): s_norm = clamp(|C| / C_p97, 0, 1.6); below 0.06 the particle is not drawn (respawned)
      const s = hyp2(r[0], r[1]), q = Math.min(1.6, s / curMax);
      if (q < 0.06) { spawn(p); continue; }
      [u, v] = dirSp(r[0], r[1], s, Math.max(VIS_CMIN, VIS_C * Math.pow(q, 0.6)));
      const th = r[2] > 2 ? 2 : r[2] > 0.5 ? 1 : r[2] < -2 ? 4 : r[2] < -0.5 ? 3 : 0; // ΔT_sea of the month
      bucket = 5 * (q >= 0.8 ? (q >= 1.15 ? 3 : 2) : q >= 0.3 ? 1 : 0) + th;
      const nx = p.x + u * dt, ny = p.y + v * dt;
      p.age += dt;
      if (p.age > p.life || nx < x0 || ny < y0 || nx > x0 + ww || ny > y0 + hh || !sea(nx, ny)) { spawn(p); continue; }
      // draw from the last drawn point once the particle has moved ≥ 0.8 px (slow flow still leaves a line;
      // calm spots leave no round-cap dots)
      if (p.ax === null) { p.ax = p.x; p.ay = p.y; } // anchor kept in map cells (survives pan / zoom)
      const [ax, ay] = toScr(p.ax, p.ay), [bx, by] = toScr(nx, ny);
      if (Math.abs(bx - ax) + Math.abs(by - ay) >= 0.8) {
        paths[bucket].moveTo(ax * dpr, ay * dpr);
        paths[bucket].lineTo(bx * dpr, by * dpr);
        p.ax = nx; p.ay = ny;
      }
      p.x = nx; p.y = ny;
    }
    if (windP) windStep(windP, dt, m, x0, y0, ww, hh, pxC, zf, VIS_W, VIS_WMIN, t);
    // currents (V3.3.1, SPEC 8.5): width / alpha by s_norm class — 0.06–0.3: 0.9 px α 0.42 | 0.3–0.8: 1.9 px α 0.72 |
    //   0.8–1.15: 2.6 px α 0.92 | ≥ 1.15: 3.4 px α 0.92; colour warm #ff9f43 → #ff5e3a, cold #00d2ff → #2e86de, neutral pale
    const CC = ['232,238,244', '255,159,67', '255,94,58', '0,210,255', '46,134,222'], CWD = [[0.9, 0.42], [1.9, 0.72], [2.6, 0.92], [3.4, 0.92]];
    for (let sc = 0; sc < 4; sc++) for (let th = 0; th < 5; th++) { t.lineWidth = CWD[sc][0] * dpr; t.strokeStyle = `rgba(${CC[th]},${th ? CWD[sc][1] : CWD[sc][1] * 0.85})`; t.stroke(paths[5 * sc + th]); }
    c2.setTransform(1, 0, 0, 1, 0, 0);
    c2.drawImage(scr, 0, 0);
    c2.save();
    c2.beginPath(); c2.rect(rect.x * dpr, rect.y * dpr, rect.w * dpr, rect.h * dpr); c2.clip();
    c2.drawImage(trail, 0, 0);
    c2.restore();
    if (st.vec.labels || editOn()) drawPlaces();
  }

  const elevOf = (p) => Math.round(Math.max(0, S.samp(D.H, GW, GH, p.x, p.y)) * S.ZU);
  function drawPlaces() {
    const c = c2, s = dpr, sty = st.style;
    const LK = { lake: 1, river: 1 };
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
      if (!big && !LK[p.kind]) {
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
      const fill = editOn() ? '#f2f6fa' : LK[p.kind] ? (sty === 'old' ? 'rgba(34,62,104,0.92)' : 'rgba(176,222,255,0.95)') : sty === 'old' ? (big ? 'rgba(58,38,24,0.72)' : 'rgba(58,38,24,0.96)') : big ? 'rgba(222,214,190,0.62)' : 'rgba(240,234,218,0.94)';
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


  /* ---- place-name editor (shared by every style; 3D tags read the same list) ---- */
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
    const P = probe(p ? p.x : gx, p ? p.y : gy);
    editEl.querySelector('.et').textContent = p ? '地名を編集' : `新しい地名（${elevText(P)}）`;
    inp.value = p ? p.name : '';
    sel.value = p ? (KINDS.some((q) => q[0] === p.kind) ? p.kind : 'place') : P.wt === WT.SEA || P.wt === WT.LAGOON ? 'sea' : isLakeT(P.wt) ? 'lake' : P.wt === WT.RIVER ? 'river' : P.z > 800 ? 'peak' : 'place';
    editEl.querySelector('[data-a=del]').style.display = p ? '' : 'none';
    editEl.style.display = '';
    editEl.style.left = clamp(sx + 12, 8, innerWidth - 260) + 'px';
    editEl.style.top = clamp(sy + 12, 60, innerHeight - 170) + 'px';
    wake();
    setTimeout(() => { inp.focus(); inp.select(); }, 0);
  }
  function closeEditor() { if (!editEl) return; editEl.style.display = 'none'; edit = null; selPlace = null; needDraw = true; }
  /* ======================= HEX TERRAIN — instanced WebGL ======================= */
  let ribBuf = null, hexP = null;
  let inst = null, PG = {}, prismBuf, prismCount = 0, instBuf, instCount = 0, triBuf, hexR = 1, hud = null, sysEl = null, tags = [], fb = null;
  // V3.1 clear-sea diorama buffers
  let waterBuf = null, waterVerts = 0, instCBuf = null, instCCount = 0, instWBuf = null, wInst = null, wCount = 0, wSortEye = null, seaBot = 0;
  const SEA0 = 0.36, KSEA = 3.0, DFLOOR = 0.6, KABS = 1 / 1500; // V3.0 sea-level column height; sea-floor scale per ZU; base slab; absorption (1/m)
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
    // ---- V3.1 clear-sea diorama: opaque columns from the common base uBot (land, lakes, rivers, sea floor) ----
    const HVC = `attribute vec3 p;attribute vec3 n;attribute vec2 aux;attribute vec4 iA;attribute vec2 iB;
      uniform mat4 mvp;uniform float uR;uniform float uHS;uniform float uBot;uniform float uSea0;
      varying vec3 vW;varying vec3 vN;varying vec2 vAux;varying float vY;varying vec4 vI;varying vec2 vB;
      void main(){float ty=iB.x;float top;
        if(ty>3.5)top=iA.z*uHS; else if(ty>1.5&&ty<2.5)top=1.0+(iA.z-1.0)*uHS-uSea0; else top=iA.z-uSea0;
        float y=uBot+p.y*(top-uBot);vec3 w=vec3(iA.x+p.x*uR,y,iA.y+p.z*uR);
        vW=w;vN=n;vAux=aux;vY=clamp(1.0-(top-y)/max(1.0,top-uBot),0.0,1.0);vI=iA;vB=iB;gl_Position=mvp*vec4(w,1.0);}`;
    const HFC = HF.replace('bool lnd=type>0.5&&type<2.5,riv=type>2.5;', 'bool lnd=type>0.5&&type<2.5,riv=type>2.5&&type<3.5,sb=type>3.5;')
      .replace('else if(riv)base=vec3(0.1,0.17,0.24);', 'else if(riv)base=vec3(0.1,0.17,0.24);else if(sb)base=lum<0.12?mix(vec3(0.78,0.72,0.56),vec3(0.42,0.5,0.56),lum/0.12):lum<0.45?mix(vec3(0.42,0.5,0.56),vec3(0.2,0.27,0.36),(lum-0.12)/0.33):mix(vec3(0.2,0.27,0.36),vec3(0.07,0.1,0.17),(lum-0.45)/0.55);')
      .replace('float ga=lnd?0.2+0.8*lum:(riv?0.45:(type>0.5?0.1:0.035));', 'float ga=sb?0.02:(lnd?0.2+0.8*lum:(riv?0.45:(type>0.5?0.1:0.035)));');
    PG.hexC = Lab.GL.program(gl, HVC, HFC);
    // ---- transparent water columns: sea surface (y = 0) down to the sea floor; internal walls collapsed by aSideMask ----
    const WV = `attribute vec3 p;attribute vec3 n;attribute float sd;attribute vec4 iW;attribute float iL;
      uniform mat4 mvp;uniform float uR;uniform float uHS;
      varying vec3 vW;varying vec3 vN;varying float vL;varying float vTop;varying float vDep;
      void main(){float bit=1.0;
        if(sd<5.5)bit=mod(floor(iW.w/pow(2.0,sd)+0.001),2.0);
        float dep=iW.z*uHS;vec3 w=vec3(iW.x+p.x*uR,-dep*(1.0-p.y),iW.y+p.z*uR);
        vW=w;vN=n;vL=iL;vTop=sd>5.5?1.0:0.0;vDep=dep;
        gl_Position=bit>0.5?mvp*vec4(w,1.0):vec4(2.0,2.0,2.0,1.0);}`;
    const WF = `precision highp float;varying vec3 vW;varying vec3 vN;varying float vL;varying float vTop;varying float vDep;
      uniform vec3 uCam;uniform vec3 uBg;uniform float uKabs;
      void main(){vec3 V=normalize(uCam-vW),N=normalize(vN),L=normalize(vec3(-0.45,0.85,0.35));
        float d=vTop>0.5?vL:max(vL*0.25,-vW.y/max(vDep,1e-3)*vL);           // water depth behind the fragment (m)
        float tr=exp(-uKabs*d);                                              // Beer–Lambert transmittance
        vec3 col=mix(vec3(0.16,0.52,0.56),vec3(0.03,0.08,0.2),1.0-tr);         // shallow teal → deep navy
        float a=mix(0.28,0.84,1.0-tr);
        float F=0.04+0.96*pow(1.0-max(dot(N,V),0.0),5.0);                    // Schlick
        float sp=pow(max(dot(N,normalize(L+V)),0.0),90.0);
        col=col*(0.75+0.25*max(dot(N,L),0.0))+F*vec3(0.7,0.84,0.95)+sp*vec3(0.9,0.95,1.0)*0.55;
        a=clamp(a+F*(1.0-a)*0.6+sp*0.3,0.0,0.95);
        float dist=length(uCam-vW);col=mix(col,uBg,smoothstep(140.0,460.0,dist)*0.85);
        gl_FragColor=vec4(col,a);}`;
    PG.water = Lab.GL.program(gl, WV, WF);
    // V3.4 (SPEC 8.5): 3D wind / current tracer ribbons — screen-space-wide strips between trail points (a: this end,
    // b: the other end, s: signed half-width px), depth-tested against the prisms but not writing depth
    PG.rib = Lab.GL.program(gl, `attribute vec3 a;attribute vec3 b;attribute float s;attribute vec4 c;
      uniform mat4 mvp;uniform vec2 uRes;varying vec4 vC;
      void main(){vec4 A=mvp*vec4(a,1.0);vec4 B=mvp*vec4(b,1.0);
        vec2 d=(B.xy/max(B.w,1e-3)-A.xy/max(A.w,1e-3))*uRes;float l=length(d);d=l>1e-5?d/l:vec2(1.0,0.0);
        A.xy+=vec2(-d.y,d.x)*s/uRes*2.0*A.w;vC=c;gl_Position=A;}`,
      `precision mediump float;varying vec4 vC;uniform vec3 uBg;void main(){gl_FragColor=vC;}`);
    ribBuf = gl.createBuffer();
    const wm = waterMesh();
    waterVerts = wm.length / 7;
    waterBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, waterBuf);
    gl.bufferData(gl.ARRAY_BUFFER, wm, gl.STATIC_DRAW);
    instCBuf = gl.createBuffer();
    instWBuf = gl.createBuffer();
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
        pinch0 = hyp2(a[0] - b[0], a[1] - b[1]);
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
        cam.tDist = clamp((dist0 * pinch0) / Math.max(hyp2(a[0] - b[0], a[1] - b[1]), 1), 40, 420);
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
  // full-width (no gap) hex water column, y 0 (floor) … 1 (surface): 6 sides (sd 0–5, outward normal at (sd + ½)·60°), then the top (sd 6)
  function waterMesh() {
    const v = [], C = (i) => { const a = ((i % 6) * Math.PI) / 3; return [Math.cos(a), Math.sin(a)]; };
    const push = (x, y, z, nx, ny, nz, s) => v.push(x, y, z, nx, ny, nz, s);
    for (let i = 0; i < 6; i++) {
      const a = C(i), b = C(i + 1), na = ((i + 0.5) * Math.PI) / 3, nx = Math.cos(na), nz = Math.sin(na);
      push(a[0], 0, a[1], nx, 0, nz, i); push(b[0], 0, b[1], nx, 0, nz, i); push(b[0], 1, b[1], nx, 0, nz, i);
      push(a[0], 0, a[1], nx, 0, nz, i); push(b[0], 1, b[1], nx, 0, nz, i); push(a[0], 1, a[1], nx, 0, nz, i);
    }
    for (let i = 0; i < 6; i++) { const a = C(i), b = C(i + 1); push(0, 1, 0, 0, 1, 0, 6); push(a[0], 1, a[1], 0, 1, 0, 6); push(b[0], 1, b[1], 0, 1, 0, 6); }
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
    hexInfo = { cols, rows, totW, totH, HT, TY, S3, clear: st.seaClear };
    tagVer = -1;
    if (st.seaClear) buildClearSea(cols, rows, hv, HT, TY, data, nb);
    sysEl.innerHTML = `<b>TERRAIN ANALYSIS OS</b> &nbsp;${APP_VER}<br>SECTOR ${D.seed.toString(16).toUpperCase().padStart(8, '0')} · HEX ${cols}×${rows} · ${D.Lx} KM<br>ELEV MODEL PLATES+ISOSTASY+DINF+DELTARCM · LAT ${Math.abs(D.phiC).toFixed(1)}${D.phiC >= 0 ? 'N' : 'S'}<br>MONTH ${mi() < 12 ? String(mi() + 1).padStart(2, '0') : 'ANNUAL'} · SNOW CELLS MARKED · SEA ${st.seaClear ? 'CLEAR DIORAMA' : 'BATHYMETRY'}<br>MMB / SHIFT+DRAG: PAN FOCUS`;
  }
  // V3.1 clear sea: opaque columns (land / lakes / rivers / sea floor) from the common base, + transparent water columns
  function buildClearSea(cols, rows, hv, HT, TY, data, nb) {
    const NN = cols * rows, isSea = (i) => TY[i] === 0;
    let maxDep = 0;
    for (let i = 0; i < NN; i++) if (isSea(i)) maxDep = Math.max(maxDep, -hv[i]);
    seaBot = -(0.05 + maxDep * KSEA); // deepest sea floor (relief 1); the base slab DFLOOR lies below it
    const dc = new Float32Array(NN * 6), wl = [];
    for (let i = 0; i < NN; i++) {
      const o = i * 6;
      dc[o] = data[o]; dc[o + 1] = data[o + 1]; dc[o + 3] = data[o + 3]; dc[o + 5] = data[o + 5];
      if (isSea(i)) {
        const dep = 0.05 + Math.max(0, -hv[i]) * KSEA, dm = Math.max(0, -hv[i]) * S.ZU;
        dc[o + 2] = -dep; dc[o + 4] = 4; dc[o + 3] = clamp(dm / 6000, 0, 1); // sea-floor column: depth tint
        // side mask: bit s set = draw wall s (neighbour is not sea, or off the map → tank wall / shore)
        const c = i % cols, r = (i / cols) | 0;
        const o6 = c & 1 ? [[1, 1], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, 0]] : [[1, 0], [0, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
        let mask = 0;
        for (let s = 0; s < 6; s++) {
          const cc = c + o6[s][0], rr = r + o6[s][1];
          const nIn = cc >= 0 && rr >= 0 && cc < cols && rr < rows;
          if (!nIn || !isSea(rr * cols + cc)) mask |= 1 << s;
        }
        wl.push([data[o], data[o + 1], dep, mask, dm]);
      } else { dc[o + 2] = HT[i]; dc[o + 4] = TY[i]; }
    }
    instCCount = NN;
    gl.bindBuffer(gl.ARRAY_BUFFER, instCBuf);
    gl.bufferData(gl.ARRAY_BUFFER, dc, gl.STATIC_DRAW);
    wCount = wl.length;
    wInst = wl;
    wSortEye = null;
    gl.bindBuffer(gl.ARRAY_BUFFER, instWBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(Math.max(1, wCount) * 5), gl.DYNAMIC_DRAW);
  }
  // back-to-front order of the water columns for the current eye (re-sorted when the eye moves)
  function sortWater(eye) {
    if (!wCount) return;
    if (wSortEye && Math.hypot(eye[0] - wSortEye[0], eye[1] - wSortEye[1], eye[2] - wSortEye[2]) < 1.5) return;
    wSortEye = eye.slice();
    const d = wInst.map((w, k) => [(w[0] - eye[0]) ** 2 + eye[1] ** 2 + (w[1] - eye[2]) ** 2, k]).sort((a, b) => b[0] - a[0]);
    const buf = new Float32Array(wCount * 5);
    d.forEach(([, k], q) => { const w = wInst[k]; buf.set(w, q * 5); });
    gl.bindBuffer(gl.ARRAY_BUFFER, instWBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, buf);
  }
  function drawPrismsClear(mvp, eye, t, emis) {
    const pr = PG.hexC;
    gl.useProgram(pr.p);
    gl.uniformMatrix4fv(pr.u.mvp, false, mvp);
    gl.uniform1f(pr.u.uR, hexR);
    gl.uniform3fv(pr.u.uCam, eye);
    gl.uniform1f(pr.u.uEmis, emis);
    gl.uniform3fv(pr.u.uBg, BG);
    gl.uniform1f(pr.u.uT, t);
    gl.uniform1f(pr.u.uHS, st.relief);
    gl.uniform1f(pr.u.uBot, seaBot * st.relief - DFLOOR);
    gl.uniform1f(pr.u.uSea0, SEA0);
    gl.bindBuffer(gl.ARRAY_BUFFER, prismBuf);
    const la = [['p', 3, 0], ['n', 3, 12], ['aux', 2, 24]].map(([nm, sz, off]) => { const l = pr.a(nm); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, sz, gl.FLOAT, false, 32, off); return l; });
    gl.bindBuffer(gl.ARRAY_BUFFER, instCBuf);
    const li = [['iA', 4, 0], ['iB', 2, 16]].map(([nm, sz, off]) => { const l = pr.a(nm); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, sz, gl.FLOAT, false, 24, off); inst.vertexAttribDivisorANGLE(l, 1); return l; });
    inst.drawArraysInstancedANGLE(gl.TRIANGLES, 0, prismCount, instCCount);
    for (const l of li) { inst.vertexAttribDivisorANGLE(l, 0); gl.disableVertexAttribArray(l); }
    for (const l of la) gl.disableVertexAttribArray(l);
  }
  function drawWater(mvp, eye) {
    if (!wCount) return;
    sortWater(eye);
    const pr = PG.water;
    gl.useProgram(pr.p);
    gl.uniformMatrix4fv(pr.u.mvp, false, mvp);
    gl.uniform1f(pr.u.uR, hexR);
    gl.uniform1f(pr.u.uHS, st.relief);
    gl.uniform3fv(pr.u.uCam, eye);
    gl.uniform3fv(pr.u.uBg, BG);
    gl.uniform1f(pr.u.uKabs, KABS);
    gl.bindBuffer(gl.ARRAY_BUFFER, waterBuf);
    const la = [['p', 3, 0], ['n', 3, 12], ['sd', 1, 24]].map(([nm, sz, off]) => { const l = pr.a(nm); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, sz, gl.FLOAT, false, 28, off); return l; });
    gl.bindBuffer(gl.ARRAY_BUFFER, instWBuf);
    const li = [['iW', 4, 0], ['iL', 1, 16]].map(([nm, sz, off]) => { const l = pr.a(nm); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, sz, gl.FLOAT, false, 20, off); inst.vertexAttribDivisorANGLE(l, 1); return l; });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    inst.drawArraysInstancedANGLE(gl.TRIANGLES, 0, waterVerts, wCount);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    for (const l of li) { inst.vertexAttribDivisorANGLE(l, 0); gl.disableVertexAttribArray(l); }
    for (const l of la) gl.disableVertexAttribArray(l);
  }
  // floating labels follow the shared place list (rebuilt whenever a name is added / edited / moved)
  function hexTags() {
    for (const t of tags) t.el.remove();
    tags = [];
    tagVer = placesVer;
    if (!hexInfo.HT || !st.tags) return;
    const { cols, rows, totW, totH, HT, TY, S3 } = hexInfo;
    for (const p of places) {
      const c = clamp(Math.round((((p.x + 0.5) / GW) * totW) / (1.5 * hexR)), 0, cols - 1);
      const r = clamp(Math.round((((p.y + 0.5) / GH) * totH - (c & 1 ? (S3 / 2) * hexR : 0)) / (S3 * hexR)), 0, rows - 1);
      const i = r * cols + c;
      const el = document.createElement('div');
      el.className = 'hextag';
      const pre = { peak: 'RIDGE // ', volcano: 'VOLCANO // ', lake: 'LAKE // ', river: 'RIVER // ', region: 'REGION // ', sea: 'SEA // ' }[p.kind] || '';
      const span = document.createElement('span');
      span.textContent = pre + p.name.toUpperCase() + (p.kind === 'peak' || p.kind === 'volcano' ? `  ALT ${elevOf(p)}M` : '');
      el.appendChild(span);
      hud.appendChild(el);
      tags.push({ el, p: [c * 1.5 * hexR - totW / 2, HT[i], r * S3 * hexR + (c & 1 ? (S3 / 2) * hexR : 0) - totH / 2], land: TY[i] === 2, sea: TY[i] === 0 });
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
  /* ---- V3.4 (SPEC 8.5): wind and current tracers in the 3D hex view ----
     The same 3D Lagrangian wind tracers as the 2D view (windStep, typed arrays) over the whole map, and current
     streamline particles (C_m, ΔT_sea,m), at ≈ 65 % of the 2D counts. Map (x, y) → world (X, Z) of the hex field;
     altitude z (m) → world height with the prism scale (1 + 17·(z_c / ZU)^1.05, z_c = z below 4 km, 4 km + ½(z − 4 km)
     above, × relief), never below the top of the column underneath + 0.02. Currents run just under the clear-sea
     surface (y = −0.015) or just over the opaque sea columns (+0.025). Each tracer keeps a 5-point trail (a point every
     0.06 s), drawn as camera-facing ribbons whose width / colour / alpha follow the 2D rules and fade toward the tail. */
  const HN = 5;
  function hexParticles(dt, mvp, w, h) {
    if (!PG.rib || !hexInfo.HT) return;
    dt = Math.min(dt, 0.05);
    ensureAir();
    const m = mi(), area = rect.w * rect.h, share = st.vec.wind && st.vec.curr ? 0.6 : 1;
    const nW = st.vec.wind ? Math.round(0.65 * share * clamp(area / 210, 900, 3600) * (mode === 'phone' ? 0.6 : 1)) : 0;
    const nC = st.vec.curr ? Math.round(0.65 * share * clamp(area / 150, 900, 4200) * (mode === 'phone' ? 0.6 : 1)) : 0;
    const key = `${nW},${nC},${D.seed},${D.Lx}`;
    if (!hexP || hexP.key !== key) {
      hexP = { key, W: nW ? windSet(nW) : null, C: null };
      if (nW) { hexP.W.hx = new Float32Array(nW * HN * 3); hexP.W.hc = new Uint8Array(nW); hexP.W.ht = new Float32Array(nW); hexP.W.hs = new Float32Array(nW); hexP.W.ha = new Float32Array(nW); }
      if (nC) hexP.C = { n: nC, x: new Float32Array(nC), y: new Float32Array(nC), age: new Float32Array(nC), life: new Float32Array(nC), hx: new Float32Array(nC * HN * 3), hc: new Uint8Array(nC), ht: new Float32Array(nC), q: new Float32Array(nC), th: new Uint8Array(nC), init: true };
    }
    const { cols, rows, totW, totH, HT, TY, S3, clear } = hexInfo, rel = st.relief;
    const topAt = (x, y) => { // top of the hex column under base cell (x, y), world units
      const c = clamp(Math.round((((x + 0.5) / GW) * totW) / (1.5 * hexR)), 0, cols - 1);
      const r = clamp(Math.round((((y + 0.5) / GH) * totH - (c & 1 ? (S3 / 2) * hexR : 0)) / (S3 * hexR)), 0, rows - 1);
      const i = r * cols + c, ty = TY[i];
      if (clear) return ty === 0 ? 0 : ty === 2 ? 1 + (HT[i] - 1) * rel - SEA0 : HT[i] - SEA0;
      return ty === 2 ? 1 + (HT[i] - 1) * rel : HT[i];
    };
    const yOfZ = (z) => { const zc = z < 4000 ? z : 4000 + 0.5 * (z - 4000); return 1 + 17 * Math.pow(Math.max(0, zc) / S.ZU, 1.05) * rel - (clear ? SEA0 : 0); };
    const WX = (x) => ((x + 0.5) / GW) * totW - totW / 2, WZ = (y) => ((y + 0.5) / GH) * totH - totH / 2;
    const push = (P, k, X, Y, Z, force) => {
      P.ht[k] += dt;
      const o = k * HN * 3;
      if (P.hc[k] && !force && P.ht[k] < 0.06) { P.hx[o] = X; P.hx[o + 1] = Y; P.hx[o + 2] = Z; return; } // move the head
      P.ht[k] = 0;
      P.hx.copyWithin(o + 3, o, o + (HN - 1) * 3);
      P.hx[o] = X; P.hx[o + 1] = Y; P.hx[o + 2] = Z;
      P.hc[k] = Math.min(HN, P.hc[k] + 1);
    };
    const pxC = rect.w / GW;
    const PW = hexP.W;
    if (PW) {
      windStep(PW, dt, m, -0.5, -0.5, GW, GH, pxC, 1, 16, 10, null, (k, nx, ny, nz, s, az) => {
        if (PW.fresh[k]) { PW.hc[k] = 0; PW.ht[k] = 0; }
        const Y = Math.max(yOfZ(nz), topAt(nx, ny) + 0.02);
        push(PW, k, WX(nx), Y, WZ(ny), PW.hc[k] < 2);
        PW.hs[k] = s; PW.ha[k] = az;
      });
    }
    const PC = hexP.C;
    if (PC) {
      const sea = (x, y) => { const i = cellIdx(x, y); return D.H[i] <= 0 && !D.lake[i]; };
      const spawnC = (k, init) => {
        let x = 0, y = 0;
        for (let t = 0; t < 24; t++) { x = -0.5 + Math.random() * GW; y = -0.5 + Math.random() * GH; if (sea(x, y)) break; }
        PC.x[k] = x; PC.y[k] = y; PC.life[k] = 1.2 + Math.random() * 2.6; PC.age[k] = init ? Math.random() * PC.life[k] : 0; PC.hc[k] = 0; PC.ht[k] = 0;
      };
      if (PC.init) { for (let k = 0; k < PC.n; k++) spawnC(k, true); PC.init = false; }
      if (curMaxD !== D) {
        const sp = [];
        for (let j = 0; j < D.cur.u.length; j++) sp.push(hyp2(D.cur.u[j], D.cur.v[j]));
        sp.sort((a, b) => a - b);
        curMax = Math.max(1e-4, sp[Math.floor(sp.length * 0.97)]);
        curMaxD = D;
      }
      for (let k = 0; k < PC.n; k++) {
        const x = PC.x[k], y = PC.y[k];
        if (!sea(x, y)) { spawnC(k, false); continue; }
        const r = S.currentAt(D, x, y, m), sp = hyp2(r[0], r[1]), q = Math.min(1.6, sp / curMax);
        if (q < 0.06) { spawnC(k, false); continue; }
        const kk = Math.max(14, 55 * Math.pow(q, 0.6)) / pxC / sp, nx = x + r[0] * kk * dt, ny = y + r[1] * kk * dt;
        PC.age[k] += dt;
        if (PC.age[k] > PC.life[k] || nx < -0.5 || ny < -0.5 || nx > GW - 0.5 || ny > GH - 0.5 || !sea(nx, ny)) { spawnC(k, false); continue; }
        PC.x[k] = nx; PC.y[k] = ny; PC.q[k] = q;
        PC.th[k] = r[2] > 2 ? 2 : r[2] > 0.5 ? 1 : r[2] < -2 ? 4 : r[2] < -0.5 ? 3 : 0;
        push(PC, k, WX(nx), clear ? -0.015 : topAt(nx, ny) + 0.025, WZ(ny), PC.hc[k] < 2);
      }
    }
    // ribbons: 6 vertices × 11 floats per trail segment
    const segs = (PW ? PW.n : 0) * (HN - 1) + (PC ? PC.n : 0) * (HN - 1);
    if (!hexP.buf || hexP.buf.length < segs * 66) hexP.buf = new Float32Array(segs * 66);
    const B = hexP.buf, dp = dpr;
    let o = 0;
    const seg = (P, k, j, hw, R, G, Bc, al) => {
      const p = k * HN * 3 + j * 3, q2 = p + 3, H = P.hx;
      const ax = H[p], ay = H[p + 1], az = H[p + 2], bx = H[q2], by = H[q2 + 1], bz = H[q2 + 2];
      const V = (X, Y, Z, OX, OY, OZ, sd) => { B[o++] = X; B[o++] = Y; B[o++] = Z; B[o++] = OX; B[o++] = OY; B[o++] = OZ; B[o++] = sd; B[o++] = R; B[o++] = G; B[o++] = Bc; B[o++] = al; };
      V(ax, ay, az, bx, by, bz, hw); V(ax, ay, az, bx, by, bz, -hw); V(bx, by, bz, ax, ay, az, -hw);
      V(ax, ay, az, bx, by, bz, -hw); V(bx, by, bz, ax, ay, az, hw); V(bx, by, bz, ax, ay, az, -hw);
    };
    if (PW) {
      const LO = [255, 230, 189], ICE = [204, 244, 255];
      for (let k = 0; k < PW.n; k++) {
        const n = PW.hc[k];
        if (n < 2 || PW.fresh[k]) continue;
        const a = PW.ha[k], sq = PW.hs[k] >= 7 ? 1 : 0;
        const c = a < 0.6 ? LO.map((v, i) => (v + (ICE[i] - v) * (a / 0.6)) / 255) : ICE.map((v) => (v + (255 - v) * ((a - 0.6) / 0.4)) / 255);
        const al = Math.min(0.95, 0.48 + 0.14 * sq + 0.34 * a), hw = ((0.85 + 0.25 * sq + (0.55 + 0.25 * sq) * a) * dp) / 2 + 0.35 * dp;
        for (let j = 0; j < n - 1; j++) { const f = 1 - j / (HN - 1); seg(PW, k, j, hw * (0.6 + 0.4 * f), c[0], c[1], c[2], al * f); }
      }
    }
    if (PC) {
      const CC = [[232, 238, 244], [255, 159, 67], [255, 94, 58], [0, 210, 255], [46, 134, 222]], CWD = [[0.9, 0.42], [1.9, 0.72], [2.6, 0.92], [3.4, 0.92]];
      for (let k = 0; k < PC.n; k++) {
        const n = PC.hc[k];
        if (n < 2) continue;
        const q = PC.q[k], sc = q >= 0.8 ? (q >= 1.15 ? 3 : 2) : q >= 0.3 ? 1 : 0, th = PC.th[k], c = CC[th];
        const al = th ? CWD[sc][1] : CWD[sc][1] * 0.85, hw = (CWD[sc][0] * dp) / 2 + 0.3 * dp;
        for (let j = 0; j < n - 1; j++) { const f = 1 - j / (HN - 1); seg(PC, k, j, hw, c[0] / 255, c[1] / 255, c[2] / 255, al * f); }
      }
    }
    const nv = o / 11;
    if (!nv) return;
    const pr = PG.rib;
    gl.useProgram(pr.p);
    gl.uniformMatrix4fv(pr.u.mvp, false, mvp);
    gl.uniform2f(pr.u.uRes, w, h);
    gl.bindBuffer(gl.ARRAY_BUFFER, ribBuf);
    gl.bufferData(gl.ARRAY_BUFFER, B.subarray(0, o), gl.STREAM_DRAW);
    const la = [['a', 3, 0], ['b', 3, 12], ['s', 1, 24], ['c', 4, 28]].map(([nm, sz, off]) => { const l = pr.a(nm); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, sz, gl.FLOAT, false, 44, off); return l; });
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLES, 0, nv);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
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
    const clr = hexInfo.clear && PG.hexC;
    (clr ? drawPrismsClear : drawPrisms)(mvp, eye, t, 1); // water columns stay out of the emissive (bloom) pass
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
    (clr ? drawPrismsClear : drawPrisms)(mvp, eye, t, 0);
    if (clr) drawWater(mvp, eye); // ② transparent pass: depth test on, depth write off, back-to-front
    if (st.vec.wind || st.vec.curr) hexParticles(dt, mvp, w, h); else hexP = null;
    gl.disable(gl.DEPTH_TEST);
    // 4) additive bloom
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    blur(fb.e.t, null, 0, 0, 0.6);
    gl.disable(gl.BLEND);
    // 5) labels follow the 3D anchors
    const cw = vw, ch = vh;
    for (const tg2 of tags) {
      const [x, h0, z] = tg2.p, clr = hexInfo.clear;
      const y = (clr && tg2.sea ? 0 : (tg2.land ? 1 + (h0 - 1) * st.relief : h0) - (clr ? SEA0 : 0)) + 0.15; // clear sea: sea tags float on the surface
      const X = mvp[0] * x + mvp[4] * y + mvp[8] * z + mvp[12];
      const Y = mvp[1] * x + mvp[5] * y + mvp[9] * z + mvp[13];
      const Wc = mvp[3] * x + mvp[7] * y + mvp[11] * z + mvp[15];
      if (Wc <= 0.5) { tg2.el.style.display = 'none'; continue; }
      tg2.el.style.display = '';
      tg2.el.style.transform = `translate(${(((X / Wc) * 0.5 + 0.5) * cw).toFixed(1)}px,${((1 - ((Y / Wc) * 0.5 + 0.5)) * ch).toFixed(1)}px)`;
    }
  }
})();
