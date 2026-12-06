/* EXPERIMENT 2 — one seeded heightmap, three cartographic renderers:
   antique engraved map (Canvas 2D), tactical satellite image (per-pixel shading into ImageData),
   SF hex-prism terrain (WebGL instancing + bloom). Each 2D style is baked once into an offscreen canvas. */
(function () {
  'use strict';
  const { clamp, smooth, css, mix3, bilerp, hash2 } = Lab;
  const GW = 384, GH = 288, N = GW * GH;
  const st = { style: 'old', vres: 'mid', terrain: 'random', relief: 1, mount: 0.45, wet: 0.5, temp: 0.5 };

  let host, cv2, c2, glcv, gl = null, W = 0, H = 0, dpr = 1;
  let rect = { x: 0, y: 0, w: 1, h: 1 }, k = 1; // device px per cell
  let D = null; // terrain data
  const cache = {};
  let seedNow = 0;

  const scene = {
    id: 'map', tab: '架空地図', name: '同一地形・3スタイル地図',
    desc: '地形タイプ（孤島・大陸沿岸・半島と湾・群島・海峡）の大枠にリッジノイズで尾根と谷を刻んだ高度マップを1つ生成。窪地を埋めて湖を作り、最急降下＋流量累積で河川を合流させ（流量で川幅が変化）、川筋を侵食して谷を掘り、緩傾斜の平地でだけ蛇行、大河の河口にはデルタと湿地。航空写真は標高×湿潤度×傾斜×気温で6バイオーム（平原・密林・砂漠・湿地・岩山・雪山/氷河）を描き分け、山岳率・湿潤度・気温スライダーで比率を変えられます（離すと再ベイク）。街は低地・緩傾斜の河口・合流点・入り江を優先。古地図／戦術衛星写真はホイールでカーソル中心ズーム・ドラッグでパン、3Dヘックスはドラッグで回転・ホイール/ピンチでズーム、スライダーで起伏の強さを調整。',
    controls: [
      { type: 'select', key: 'style', label: 'スタイル', value: 'old', options: [['old', '古い西洋の地図'], ['aerial', '航空写真'], ['hex', '3Dヘックス']] },
      { type: 'select', key: 'terrain', label: '地形タイプ', value: 'random', options: [['random', 'ランダム'], ['island', '孤島'], ['coast', '大陸沿岸'], ['bay', '半島・湾'], ['archi', '群島'], ['strait', '海峡']] },
      { type: 'range', key: 'mount', label: '山岳率（平坦 ↔ 険しい）', value: 0.45, min: 0, max: 1, step: 0.05, commit: true, fmt: (v) => (v < 0.3 ? '平坦' : v < 0.65 ? '標準' : '険しい') },
      { type: 'range', key: 'wet', label: '湿潤度（乾燥・砂漠 ↔ 多雨・密林）', value: 0.5, min: 0, max: 1, step: 0.05, commit: true, fmt: (v) => (v < 0.3 ? '乾燥' : v < 0.7 ? '標準' : '多雨') },
      { type: 'range', key: 'temp', label: '気温（寒冷・雪原 ↔ 温暖）', value: 0.5, min: 0, max: 1, step: 0.05, commit: true, fmt: (v) => (v < 0.3 ? '寒冷' : v < 0.7 ? '温帯' : '温暖') },
      { type: 'button', label: '⤢ 表示リセット（等倍）', action: () => resetView() },
      { type: 'range', key: 'relief', label: '3D 起伏の強さ', value: 1, min: 0.2, max: 2.5, step: 0.05, fmt: (v) => '×' + v.toFixed(2) },
      { type: 'select', key: 'vres', label: '3D解像度', value: 'mid', options: [['lo', '粗'], ['mid', '中'], ['hi', '細']] },
    ],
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
    },
    show() { showStyle(); },
    hide() { cv2.style.display = glcv.style.display = 'none'; if (hud) hud.style.display = 'none'; },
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
      k = Math.min((rect.w * dpr * 1.6) / GW, 2800 / GW); // baked above screen res so zoom-ins stay crisp
      return !!D;
    },
    build(seed, reason) {
      if (reason !== 'resize' || !D) {
        seedNow = seed;
        view.z = 1; view.x = view.y = 0;
        D = genTerrain(seed, st.terrain);
        voxDirty = true;
      }
      for (const key in cache) delete cache[key];
      ensureStyle();
      needDraw = true;
    },
    set(key, v) {
      st[key] = v;
      if (key === 'relief') return;
      if (key === 'wet' || key === 'temp') {
        // biomes only: re-bake the aerial photo (the old map / hex do not depend on them)
        delete cache.aerial;
        needDraw = true;
        if (st.style === 'aerial') Lab.busy(ensureStyle);
        return;
      }
      if (key === 'terrain' || key === 'mount') {
        Lab.busy(() => {
          D = genTerrain(seedNow, st.terrain);
          voxDirty = true;
          for (const kk in cache) delete cache[kk];
          ensureStyle();
          needDraw = true;
        });
        return;
      }
      if (key === 'style') {
        showStyle();
        if (!cache[v] && v !== 'hex') Lab.busy(ensureStyle);
        else ensureStyle();
      }
      if (key === 'vres') {
        voxDirty = true;
        if (st.style === 'hex') Lab.busy(ensureStyle);
      }
      needDraw = true;
    },
    frame(t, dt) {
      if (st.style === 'hex') return drawHex(t, dt);
      if (st.style === 'aerial') { if (needDraw) drawAerial(); return; }
      if (needDraw) drawOld();
    },
  };
  Lab.register(scene);
  let needDraw = true, voxDirty = true;

  /* ---------- 2D zoom & pan (old map / aerial): view = zoom + normalised top-left of the visible window ---------- */
  const view = { z: 1, x: 0, y: 0 };
  function clampView() {
    view.z = clamp(view.z, 1, 6);
    const m = 1 - 1 / view.z;
    view.x = clamp(view.x, 0, m);
    view.y = clamp(view.y, 0, m);
    needDraw = true;
  }
  function resetView() { view.z = 1; view.x = view.y = 0; needDraw = true; }
  function zoomAt(cx, cy, f) {
    const ux = clamp((cx - rect.x) / rect.w, 0, 1), uy = clamp((cy - rect.y) / rect.h, 0, 1);
    const px = view.x + ux / view.z, py = view.y + uy / view.z;
    view.z = clamp(view.z * f, 1, 6);
    view.x = px - ux / view.z;
    view.y = py - uy / view.z;
    clampView();
  }
  function initPanZoom() {
    const ptrs = new Map();
    let pinch = 0;
    cv2.style.cursor = 'grab';
    cv2.addEventListener('pointerdown', (e) => {
      cv2.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      cv2.style.cursor = 'grabbing';
      if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); }
    });
    cv2.addEventListener('pointermove', (e) => {
      if (!ptrs.has(e.pointerId)) return;
      const prev = ptrs.get(e.pointerId);
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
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
    const up = (e) => { ptrs.delete(e.pointerId); pinch = 0; if (!ptrs.size) cv2.style.cursor = 'grab'; };
    cv2.addEventListener('pointerup', up);
    cv2.addEventListener('pointercancel', up);
    cv2.addEventListener('wheel', (e) => {
      e.preventDefault();
      zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016)));
    }, { passive: false });
    cv2.addEventListener('dblclick', resetView);
  }
  // blit the baked map through the current zoom window into the frame rect
  function blitView(img) {
    const sw = img.width / view.z, sh = img.height / view.z;
    c2.drawImage(img, view.x * img.width, view.y * img.height, sw, sh, rect.x * dpr, rect.y * dpr, rect.w * dpr, rect.h * dpr);
    if (view.z > 1.01) {
      c2.font = `${11 * dpr}px ui-monospace,Menlo,monospace`;
      c2.fillStyle = 'rgba(0,0,0,0.5)';
      const t = `ZOOM ×${view.z.toFixed(1)}`, tw = c2.measureText(t).width;
      c2.fillRect((rect.x + 8) * dpr, (rect.y + 8) * dpr, tw + 12 * dpr, 18 * dpr);
      c2.fillStyle = 'rgba(255,255,255,0.85)';
      c2.fillText(t, (rect.x + 8) * dpr + 6 * dpr, (rect.y + 8) * dpr + 13 * dpr);
    }
  }

  function showStyle() {
    const vox = st.style === 'hex';
    cv2.style.display = vox ? 'none' : 'block';
    glcv.style.display = vox ? 'block' : 'none';
    if (hud) hud.style.display = vox ? '' : 'none';
    needDraw = true;
  }
  function ensureStyle() {
    if (!D) return;
    if (st.style === 'old' && !cache.old) cache.old = bakeOld();
    if (st.style === 'aerial' && !cache.aerial) cache.aerial = bakeAerial();
    if (st.style === 'hex' && voxDirty) buildHex();
  }

  /* ======================= TERRAIN ======================= */
  const TTYPES = ['island', 'coast', 'bay', 'archi', 'strait'];
  function genTerrain(seed, typeSel) {
    const rng = Lab.RNG(seed), n = Lab.Noise(seed), n2 = Lab.Noise(seed + 101), n3 = Lab.Noise(seed + 202);
    const type = typeSel && typeSel !== 'random' ? typeSel : TTYPES[rng.int(0, TTYPES.length - 1)];
    const Hm = new Float32Array(N);
    const A = GW / GH, cx = A / 2 + rng.range(-0.08, 0.08), cy = 0.5 + rng.range(-0.05, 0.05);
    const ang = rng() * 6.2832, dx = Math.cos(ang), dy = Math.sin(ang); // direction pointing inland
    const px = -dy, py = dx;
    // --- (A) macro shape per terrain type: positive = land bias
    const isl = [];
    if (type === 'archi') {
      const k0 = rng.int(10, 16);
      for (let j = 0; j < k0; j++) isl.push([rng.range(0.12, A - 0.12), rng.range(0.12, 0.88), rng.range(0.05, 0.14)]);
    }
    const ex = rng.range(0.55, 0.7), ey = rng.range(0.38, 0.48);
    const pOff = rng.range(-0.3, 0.3), bOff = pOff + (rng() < 0.5 ? -1 : 1) * rng.range(0.28, 0.4);
    const pLen = rng.range(0.35, 0.55), pW = rng.range(0.06, 0.09);
    const shape = (u, v, w) => {
      const ru = u - cx, rv = v - cy, s = ru * dx + rv * dy, t = ru * px + rv * py;
      switch (type) {
        case 'island': {
          const a = ru / ex, b = rv / ey, d = Math.sqrt(a * a + b * b) + 0.28 * w;
          return 0.42 - d * d * 0.95;
        }
        case 'coast':
          return (s + 0.05 + 0.12 * w) * 1.5;
        case 'bay': {
          let g = (s + 0.12 + 0.1 * w) * 1.4;
          // peninsula: a tongue of land running out to sea
          const q = -(s + 0.12) / pLen;
          if (q > 0 && q < 1.4) {
            const dt = (t - pOff - 0.06 * Math.sin(q * 4)) / pW;
            g = Math.max(g, 0.4 * (1 - dt * dt) - q * q * 0.32 + 0.05 * w);
          }
          // bay / inner sea carved into the land
          const bs = s - 0.2, bt = t - bOff;
          g -= 0.95 * Math.exp(-(bs * bs) / (2 * 0.17 * 0.17) - (bt * bt) / (2 * 0.12 * 0.12));
          return g;
        }
        case 'archi': {
          let g = -0.3;
          for (const [ix, iy, r] of isl) {
            const d = Math.hypot(u - ix, v - iy) / r + 0.9 * w;
            g = Math.max(g, 0.45 * (1 - d * d));
          }
          return g;
        }
        case 'strait': {
          const lineT = s + 0.06 * Math.sin(t * 7 + ang) + 0.05 * w;
          return Math.abs(lineT) * 3.4 - 0.05 + 0.05 * Math.abs(t);
        }
      }
      return 0;
    };
    for (let y = 0; y < GH; y++)
      for (let x = 0; x < GW; x++) {
        const u = x / GH, v = y / GH;
        const wx = n.fbm(u * 2.4, v * 2.4, 4), wy = n.fbm(u * 2.4 + 5.2, v * 2.4 + 1.3, 4);
        const e = n.fbm(u * 3 + wx * 0.42, v * 3 + wy * 0.42, 6);
        const rid = n2.ridged(u * 3.4 + wx * 0.25, v * 3.4 + wy * 0.25, 5);
        const base = e * 0.85 + shape(u, v, n2.fbm(u * 2.2 + 3, v * 2.2, 3));
        // ridges & valleys: crest lines only inside the land mass, squared for sharp spines
        Hm[y * GW + x] = base + rid * rid * (0.3 + 0.8 * st.mount) * smooth(0.06, 0.45, base) + rid * 0.1 * smooth(0, 0.2, base);
      }
    const LANDF = { island: 0.42, coast: 0.5, bay: 0.5, archi: 0.27, strait: 0.6 }[type];
    const sorted = Float32Array.from(Hm).sort();
    const thr = sorted[Math.floor(N * (1 - LANDF))], mx = sorted[N - 1], mn = sorted[0];
    for (let i = 0; i < N; i++) {
      const h = Hm[i] - thr;
      // elevation curve (山岳率): a high exponent flattens the lowlands into broad plains
      Hm[i] = h > 0 ? Math.pow(h / (mx - thr), 2.3 - 1.75 * st.mount) : h / (thr - mn);
    }
    if (type === 'archi') for (let i = 0; i < N; i++) if (Hm[i] > 0) Hm[i] *= 0.62;
    if (type === 'island' || type === 'archi')
      for (let y = 0; y < GH; y++)
        for (let x = 0; x < GW; x++) {
          const b = Math.min(x, y, GW - 1 - x, GH - 1 - y);
          if (b < 14) { const i = y * GW + x; Hm[i] = Lab.lerp(-0.35, Hm[i], smooth(0, 14, b)); }
        }
    const nb8 = [1, -1, GW, -GW, GW + 1, GW - 1, -GW + 1, -GW - 1];
    const inb = (i, j) => j >= 0 && j < N && Math.abs((j % GW) - (i % GW)) <= 1;
    let land = new Uint8Array(N);
    for (let i = 0; i < N; i++) land[i] = Hm[i] > 0 ? 1 : 0;

    // --- (B-2) priority-flood: fill depressions (deep ones become lakes)
    const F = new Float32Array(N), done = new Uint8Array(N), heap = Lab.Heap();
    for (let i = 0; i < N; i++) if (!land[i]) { F[i] = Hm[i]; done[i] = 1; }
    for (let i = 0; i < N; i++) {
      if (!land[i]) continue;
      const x = i % GW, y = (i / GW) | 0;
      const edge = x === 0 || y === 0 || x === GW - 1 || y === GH - 1;
      if (edge || !land[i - 1] || !land[i + 1] || !land[i - GW] || !land[i + GW]) { F[i] = Hm[i]; done[i] = 1; heap.push(F[i], i); }
    }
    while (heap.size) {
      const i = heap.pop();
      for (const o of nb8) {
        const j = i + o;
        if (!inb(i, j) || done[j]) continue;
        done[j] = 1;
        F[j] = Math.max(Hm[j], F[i] + 1e-6);
        heap.push(F[j], j);
      }
    }
    const lake = new Uint8Array(N);
    {
      const cand = new Uint8Array(N);
      for (let i = 0; i < N; i++) if (land[i] && F[i] - Hm[i] > 0.018) cand[i] = 1;
      const seen = new Uint8Array(N), comps = [];
      for (let i = 0; i < N; i++) {
        if (!cand[i] || seen[i]) continue;
        const comp = [i];
        seen[i] = 1;
        for (let h = 0; h < comp.length; h++)
          for (const o of nb8) { const j = comp[h] + o; if (inb(comp[h], j) && cand[j] && !seen[j]) { seen[j] = 1; comp.push(j); } }
        if (comp.length >= 16) comps.push(comp);
      }
      comps.sort((a, b) => b.length - a.length);
      for (const comp of comps.slice(0, 5)) for (const j of comp) lake[j] = 1;
    }
    const down = new Int32Array(N).fill(-1);
    for (let i = 0; i < N; i++) {
      if (!land[i]) continue;
      let bv = F[i], best = -1;
      for (const o of nb8) {
        const j = i + o;
        if (!inb(i, j)) continue;
        const v = F[j] + (o === 1 || o === -1 || o === GW || o === -GW ? 0 : 2e-7);
        if (v < bv) { bv = v; best = j; }
      }
      down[i] = best;
    }
    // flow accumulation (rain weighted by a low-freq climate field), highest cells first
    const ord = [];
    for (let i = 0; i < N; i++) if (land[i]) ord.push(i);
    ord.sort((a, b) => F[b] - F[a]);
    const acc = new Float32Array(N);
    for (const i of ord) {
      const x = i % GW, y = (i / GW) | 0;
      acc[i] += 0.6 + 0.5 * n3.fbm(x / GH * 2, y / GH * 2, 3) + Math.max(0, Hm[i]) * 0.8;
      const j = down[i];
      if (j >= 0 && land[j]) acc[j] += acc[i];
    }
    const accs = ord.map((i) => acc[i]).sort((a, b) => a - b);
    const TH = Math.max(40, accs[Math.floor(accs.length * 0.985)] || 40);
    const RV = new Float32Array(N);
    for (const i of ord) if (acc[i] >= TH) RV[i] = acc[i] / TH;
    // erosion: carve river beds (and soften their banks) so valleys follow the water
    for (const i of ord) {
      if (!RV[i] || lake[i]) continue;
      const dep = 0.008 + 0.022 * Math.min(1, Math.log(1 + RV[i]) / 2.6);
      const x = i % GW, y = (i / GW) | 0;
      for (let r = -2; r <= 2; r++)
        for (let q = -2; q <= 2; q++) {
          const xx = x + q, yy = y + r;
          if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue;
          const j = yy * GW + xx;
          if (!land[j] || lake[j]) continue;
          const f = Math.exp(-(q * q + r * r) / 2.2);
          Hm[j] = Math.max(0.002, Math.min(Hm[j], Hm[j] - dep * f));
        }
    }
    for (let i = 0; i < N; i++) if (lake[i]) Hm[i] = -0.02;
    const ocean = new Uint8Array(N);
    for (let i = 0; i < N; i++) ocean[i] = Hm[i] <= 0 && !lake[i] ? 1 : 0;
    land = new Uint8Array(N);
    for (let i = 0; i < N; i++) land[i] = Hm[i] > 0 ? 1 : 0;

    // --- river polylines: heads = river cells with no river upstream; stop at the sea or at a confluence
    const up = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (RV[i] && down[i] >= 0 && RV[down[i]]) up[down[i]]++;
    const traced = new Uint8Array(N), rawRivers = [], mouths = [], confl = [];
    for (let i = 0; i < N; i++) if (RV[i] && up[i] >= 2) confl.push(i);
    const heads = [];
    for (let i = 0; i < N; i++) if (RV[i] && !up[i]) heads.push(i);
    heads.sort((a, b) => F[b] - F[a]);
    for (const h of heads) {
      let seg = [], i = h;
      for (let g = 0; g < 2000 && i >= 0; g++) {
        if (lake[i]) { if (seg.length > 1) rawRivers.push(seg); seg = []; }
        else seg.push([i % GW, (i / GW) | 0, RV[i] || 1]);
        if (traced[i]) break;
        traced[i] = 1;
        const j = down[i];
        if (j < 0 || ocean[j]) {
          if (j >= 0) { seg.push([j % GW, (j / GW) | 0, RV[i]]); mouths.push({ i, j, f: RV[i], seg }); }
          break;
        }
        i = j;
      }
      if (seg.length > 1) rawRivers.push(seg);
    }
    // gradients (after erosion)
    const GX = new Float32Array(N), GY = new Float32Array(N), SL = new Float32Array(N);
    for (let y = 0; y < GH; y++)
      for (let x = 0; x < GW; x++) {
        const i = y * GW + x;
        const xl = Hm[y * GW + Math.max(0, x - 1)], xr = Hm[y * GW + Math.min(GW - 1, x + 1)];
        const yu = Hm[Math.max(0, y - 1) * GW + x], yd = Hm[Math.min(GH - 1, y + 1) * GW + x];
        GX[i] = (Math.max(0, xr) - Math.max(0, xl)) / 2;
        GY[i] = (Math.max(0, yd) - Math.max(0, yu)) / 2;
        SL[i] = Math.hypot(GX[i], GY[i]);
      }
    // meanders only where the ground is flat: a spatial displacement field keeps tributaries attached
    const slAt = (x, y) => bilerp(SL, GW, GH, x, y);
    const meander = (x, y) => {
      const a = (1 - smooth(0.004, 0.016, slAt(x, y))) * 1.5;
      return [x + n3.n2(x * 0.16, y * 0.16) * a, y + n3.n2(x * 0.16 + 9.1, y * 0.16 + 3.7) * a];
    };
    const rivers = rawRivers.map((r) => {
      const pts = Lab.chaikin(r.map((p) => [p[0], p[1]]), 3);
      return pts.map(([x, y], q) => {
        const f = r[Math.min(r.length - 1, Math.floor((q / pts.length) * r.length))][2];
        const [mx2, my2] = q === 0 || q === pts.length - 1 ? [x, y] : meander(x, y);
        return [mx2, my2, f];
      });
    });
    // deltas + wetlands at the larger river mouths on low ground
    const WET = new Float32Array(N);
    mouths.sort((a, b) => b.f - a.f);
    for (const m of mouths.slice(0, 4)) {
      if (m.f < 4 || Hm[m.i] > 0.06) continue;
      const seg = m.seg, nP = seg.length;
      const bi = Math.max(0, nP - 1 - rng.int(7, 12));
      const [bx, by] = seg[bi], [ex2, ey2] = seg[nP - 1];
      const base = Math.atan2(ey2 - by, ex2 - bx), L = Math.hypot(ex2 - bx, ey2 - by);
      for (const sgn of [-1, 1]) {
        let a = base + sgn * rng.range(0.4, 0.8), x = bx, y = by;
        const br = [[x, y, m.f * 0.35]];
        for (let g = 0; g < 60; g++) {
          a += rng.range(-0.15, 0.15) - sgn * 0.02;
          x += Math.cos(a) * 0.8; y += Math.sin(a) * 0.8;
          br.push([x, y, m.f * 0.3]);
          const xi = Math.round(x), yi = Math.round(y);
          if (xi < 0 || yi < 0 || xi >= GW || yi >= GH || Hm[yi * GW + xi] <= 0 || g > L * 2.2) break;
        }
        if (br.length > 3) rivers.push(Lab.chaikin(br.map((p) => [p[0], p[1]]), 2).map((p) => [p[0], p[1], m.f * 0.3]));
      }
      const R = 9;
      for (let r = -R; r <= R; r++)
        for (let q = -R; q <= R; q++) {
          const xx = Math.round(ex2 + (bx - ex2) * 0.4) + q, yy = Math.round(ey2 + (by - ey2) * 0.4) + r;
          if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue;
          const j = yy * GW + xx;
          if (!land[j] || Hm[j] > 0.08) continue;
          WET[j] = Math.max(WET[j], Math.exp(-(q * q + r * r) / (R * R * 0.5)) * (1 - Hm[j] / 0.08));
        }
    }
    // low lake shores are boggy too
    {
      const LKD = Lab.distField(lake, GW, GH);
      for (let i = 0; i < N; i++) if (land[i] && LKD[i] < 4 && Hm[i] < 0.12) WET[i] = Math.max(WET[i], (1 - LKD[i] / 4) * 0.7);
    }

    // --- (B-3) moisture: distance to any water (sea, lake, river) × an independent climate field
    const water = new Uint8Array(N);
    for (let i = 0; i < N; i++) water[i] = !land[i] || RV[i] ? 1 : 0;
    const DWt = Lab.distField(water, GW, GH);
    const sea = new Uint8Array(N);
    for (let i = 0; i < N; i++) sea[i] = land[i] ? 0 : 1;
    const WD = Lab.distField(land, GW, GH);
    const LD = Lab.distField(sea, GW, GH);
    const M = new Float32Array(N);
    for (let y = 0; y < GH; y++)
      for (let x = 0; x < GW; x++) {
        const i = y * GW + x, u = x / GH, v = y / GH;
        const clim = n2.fbm(u * 2.1 + 9, v * 2.1, 3);
        M[i] = clamp(0.44 + 0.5 * clim + 0.4 * Math.exp(-DWt[i] / 6) + 0.3 * WET[i] - 0.22 * smooth(0.15, 0.8, Math.max(0, Hm[i])), 0, 1);
      }

    // --- (B-4) settlements: low, gentle ground at river mouths / confluences / sheltered bays
    const cities = [];
    const names = nameGen(rng);
    const feats = [];
    for (const m of mouths) feats.push([m.i, 3 + Math.min(m.f, 20) * 0.08]);
    for (const i of confl) feats.push([i, 2.2 + Math.min(RV[i], 20) * 0.06]);
    for (let t = 0; t < 2500; t++) {
      const i = rng.int(0, N - 1);
      if (!land[i] || LD[i] > 2) continue;
      const x = i % GW, y = (i / GW) | 0;
      let lc = 0, tot = 0;
      for (let r = -9; r <= 9; r += 3)
        for (let q = -9; q <= 9; q += 3) {
          const xx = clamp(x + q, 0, GW - 1), yy = clamp(y + r, 0, GH - 1);
          lc += land[yy * GW + xx]; tot++;
        }
      const bayness = lc / tot;
      if (bayness > 0.6) feats.push([i, 1.4 + (bayness - 0.6) * 5]);
    }
    const good = (j) => land[j] && Hm[j] < 0.26 && SL[j] < 0.012 && !RV[j] && !lake[j];
    const cand = [];
    for (const [i, w] of feats) {
      const x = i % GW, y = (i / GW) | 0;
      let best = -1, bs = 1e9;
      for (let r = -4; r <= 4; r++)
        for (let q = -4; q <= 4; q++) {
          const xx = x + q, yy = y + r;
          if (xx < 3 || yy < 3 || xx >= GW - 3 || yy >= GH - 3) continue;
          const j = yy * GW + xx;
          if (!good(j)) continue;
          const sc = SL[j] * 60 + Hm[j] * 2 + Math.hypot(q, r) * 0.08;
          if (sc < bs) { bs = sc; best = j; }
        }
      if (best >= 0) cand.push([w - bs * 0.5 + rng() * 0.3, best]);
    }
    for (let t = 0; t < 1500; t++) {
      const j = rng.int(0, N - 1);
      if (good(j) && LD[j] < 6) cand.push([0.5 + rng() * 0.3 - SL[j] * 30, j]);
    }
    cand.sort((a, b) => b[0] - a[0]);
    for (const [, i] of cand) {
      const x = i % GW, y = (i / GW) | 0;
      if (cities.every((c) => Math.hypot(c.x - x, c.y - y) > 34)) {
        cities.push({ x, y, i, name: names.town(), size: cities.length === 0 ? 1.6 : rng.range(0.7, 1.2), port: LD[i] < 5, ang: rng() * Math.PI, cap: cities.length === 0 });
        if (cities.length >= 7) break;
      }
    }
    // urban density + nearest city index
    const U = new Float32Array(N), CI = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      if (!land[i]) continue;
      const x = i % GW, y = (i / GW) | 0;
      let best = 0, bi = 0;
      cities.forEach((c, ci) => {
        const r = 4.5 * c.size, dd = (c.x - x) ** 2 + (c.y - y) ** 2;
        const v = Math.exp(-dd / (2 * r * r));
        if (v > best) { best = v; bi = ci; }
      });
      U[i] = best * clamp(1 - SL[i] * 40, 0, 1);
      CI[i] = bi;
    }
    // roads (coarse A*)
    const CW = GW / 2, CH = GH / 2;
    const coarseCost = (j) => {
      const x = (j % CW) * 2, y = ((j / CW) | 0) * 2, i = y * GW + x;
      if (!land[i]) return Infinity;
      return 1 + SL[i] * 400 + Math.max(0, Hm[i]) * 6;
    };
    const roads = [];
    const connected = [0];
    for (let a = 1; a < cities.length; a++) {
      let best = -1, bd = 1e9;
      for (const b of connected) {
        const d = Math.hypot(cities[a].x - cities[b].x, cities[a].y - cities[b].y);
        if (d < bd) { bd = d; best = b; }
      }
      const ci = (c) => ((c.y / 2) | 0) * CW + ((c.x / 2) | 0);
      const p = Lab.astar(CW, CH, coarseCost, ci(cities[a]), ci(cities[best]));
      if (p) roads.push(Lab.chaikin(p.map((j) => [(j % CW) * 2 + 0.5, ((j / CW) | 0) * 2 + 0.5]), 2));
      connected.push(a);
    }
    // sea routes between ports and off the map edge
    const seaCost = (j) => {
      const x = (j % CW) * 2, y = ((j / CW) | 0) * 2, i = y * GW + x;
      if (land[i]) return Infinity;
      return 1 + (WD[i] < 4 ? 3 : 0);
    };
    const routes = [];
    const ports = cities.filter((c) => c.port);
    const seaNear = (c) => {
      let best = -1, bd = 1e9;
      for (let r = -8; r <= 8; r++)
        for (let q = -8; q <= 8; q++) {
          const x = clamp(((c.x / 2) | 0) + q, 0, CW - 1), y = clamp(((c.y / 2) | 0) + r, 0, CH - 1);
          const j = y * CW + x;
          if (seaCost(j) < Infinity) {
            const d = q * q + r * r;
            if (d < bd) { bd = d; best = j; }
          }
        }
      return best;
    };
    for (let a = 0; a < ports.length; a++) {
      const s = seaNear(ports[a]);
      if (s < 0) continue;
      const targets = [];
      if (a + 1 < ports.length) targets.push(seaNear(ports[a + 1]));
      if (a < 2) {
        const ex = rng.chance(0.5) ? rng.int(2, CW - 3) : rng.pick([1, CW - 2]);
        const ey = ex === 1 || ex === CW - 2 ? rng.int(2, CH - 3) : rng.pick([1, CH - 2]);
        targets.push(ey * CW + ex);
      }
      for (const g of targets) {
        if (g < 0 || seaCost(g) === Infinity) continue;
        const p = Lab.astar(CW, CH, seaCost, s, g);
        if (p && p.length > 6) routes.push(Lab.chaikin(p.map((j) => [(j % CW) * 2 + 0.5, ((j / CW) | 0) * 2 + 0.5]), 3));
      }
    }
    return { H: Hm, M, GX, GY, SL, WD, LD, U, CI, RV, WET, lake, rivers, cities, roads, routes, names, land, seed, rng, type };
  }

  function nameGen(rng) {
    const A = ['ar', 'bel', 'cor', 'dun', 'el', 'fen', 'gal', 'hal', 'is', 'kar', 'lor', 'mar', 'nor', 'os', 'per', 'quel', 'ros', 'sal', 'tor', 'ul', 'ven', 'wyn', 'yr', 'zan', 'tha', 'mir', 'ser', 'cal', 'dor', 'ves'];
    const B = ['a', 'e', 'i', 'o', 'an', 'en', 'ar', 'or', 'il', 'un', 'as'];
    const E = ['ia', 'ova', 'heim', 'port', 'mouth', 'ford', 'burg', 'is', 'ar', 'enne', 'ica', 'ona', 'um', 'avia'];
    const cap = (s) => s[0].toUpperCase() + s.slice(1);
    const word = () => cap(rng.pick(A) + (rng.chance(0.5) ? rng.pick(B) : '') + rng.pick(E));
    return {
      town: word,
      island: () => word().toUpperCase(),
      sea: () => rng.pick(['MARE ', 'OCEANVS ', 'SINVS ', 'MARE ']) + (rng.pick(A) + rng.pick(['icum', 'anum', 'ivm', 'eum'])).toUpperCase(),
    };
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
        if (!D.land[i] || D.H[i] < 0.03 || D.H[i] > 0.42 || D.M[i] < 0.66 || D.U[i] > 0.1 || D.SL[i] > 0.02 || rng() < 0.35) continue;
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
    // --- cities & labels
    const serif = '"Palatino Linotype","Book Antiqua",Palatino,Georgia,"Times New Roman",serif';
    for (const ct of D.cities) {
      const [x, y] = P(ct.x, ct.y);
      c.globalCompositeOperation = 'multiply';
      c.strokeStyle = css(INK, 0.95);
      c.fillStyle = css(RED, 0.9);
      c.lineWidth = 0.8 * s;
      if (ct.cap) {
        // tiny castle
        const z = 2.2 * k * 0.6;
        c.beginPath();
        c.rect(x - z, y - z * 0.6, z * 2, z * 1.4);
        c.fill();
        c.stroke();
        c.beginPath();
        for (let q = -1; q <= 1; q++) c.rect(x + q * z * 0.75 - z * 0.25, y - z * 1.2, z * 0.5, z * 0.6);
        c.fill();
        c.stroke();
      } else {
        c.beginPath();
        c.arc(x, y, 1.7 * s, 0, Math.PI * 2);
        c.stroke();
        c.beginPath();
        c.arc(x, y, 0.7 * s, 0, Math.PI * 2);
        c.fillStyle = css(INK);
        c.fill();
      }
      const fs = (ct.cap ? 13 : 10.5) * s;
      c.font = `italic ${fs}px ${serif}`;
      c.globalCompositeOperation = 'source-over';
      c.lineWidth = 3 * s;
      c.strokeStyle = 'rgba(232,214,174,0.75)';
      const tx = x + 4 * s, ty = y - 3 * s;
      c.strokeText(ct.name, tx, ty);
      c.globalCompositeOperation = 'multiply';
      c.fillStyle = css(INK, 0.95);
      c.fillText(ct.name, tx, ty);
    }
    const spaced = (txt, x, y, size, ang, alpha, italic) => {
      c.save();
      c.translate(x, y);
      c.rotate(ang);
      c.font = `${italic ? 'italic ' : ''}${size}px ${serif}`;
      const sp = size * 0.42;
      let tw = 0;
      for (const ch of txt) tw += c.measureText(ch).width + sp;
      let cx0 = -tw / 2;
      const x0 = cx0;
      c.globalCompositeOperation = 'source-over';
      c.strokeStyle = 'rgba(234,218,180,0.7)';
      c.lineWidth = size * 0.28;
      c.lineJoin = 'round';
      for (const ch of txt) {
        c.strokeText(ch, cx0, 0);
        cx0 += c.measureText(ch).width + sp;
      }
      cx0 = x0;
      c.globalCompositeOperation = 'multiply';
      c.fillStyle = css(INK, alpha);
      for (const ch of txt) {
        c.fillText(ch, cx0, 0);
        cx0 += c.measureText(ch).width + sp;
      }
      c.restore();
    };
    c.globalCompositeOperation = 'multiply';
    let li = -1, lv = 0;
    for (let i = 0; i < N; i++) if (D.LD[i] > lv) { lv = D.LD[i]; li = i; }
    if (li >= 0) {
      const lx = li % GW, ly = (li / GW) | 0;
      spaced('INSVLA ' + D.names.island(), (lx + 0.5) * k, (ly + 8) * k, 16 * s, -0.08, 0.7, false);
    }
    // sea names at large open water away from the rose
    const used = [[rose.x, rose.y]];
    for (let n = 0; n < 2; n++) {
      let bi = -1, bd = 0;
      for (let y = 24; y < GH - 24; y += 2)
        for (let x = 50; x < GW - 50; x += 2) {
          const i = y * GW + x;
          const far = Math.min(...used.map(([ux, uy]) => Math.hypot(ux - x, uy - y)));
          const v = Math.min(D.WD[i], 14) + Math.min(far, 70) * 0.12;
          if (D.WD[i] > 8 && far > 50 && v > bd) { bd = v; bi = i; }
        }
      if (bi < 0) break;
      const x = bi % GW, y = (bi / GW) | 0;
      used.push([x, y]);
      spaced(D.names.sea(), (x + 0.5) * k, (y + 0.5) * k, 12 * s, rng.range(-0.15, 0.15), 0.6, true);
    }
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

  function drawOld() {
    const img = cache.old;
    if (!img) return;
    needDraw = false;
    c2.setTransform(1, 0, 0, 1, 0, 0);
    const g = c2.createRadialGradient(cv2.width / 2, cv2.height / 2, 0, cv2.width / 2, cv2.height / 2, Math.hypot(cv2.width, cv2.height) / 2);
    g.addColorStop(0, '#2a1d14');
    g.addColorStop(1, '#0d0906');
    c2.fillStyle = g;
    c2.fillRect(0, 0, cv2.width, cv2.height);
    if (!img) return;
    c2.shadowColor = 'rgba(0,0,0,0.6)';
    c2.shadowBlur = 24 * dpr;
    c2.shadowOffsetY = 6 * dpr;
    c2.fillStyle = '#000';
    c2.fillRect(rect.x * dpr, rect.y * dpr, rect.w * dpr, rect.h * dpr);
    c2.shadowColor = 'transparent';
    blitView(img);
  }

  /* ======================= AERIAL — tactical satellite ======================= */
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
  // meandering river polylines: smoothed, then warped by a spatial field (tributaries & mains stay joined)
  const riverLines = () => D.rivers;
  function bakeAerial() {
    TX = makeTextures(D.seed);
    const MW = Math.round(GW * k), MH = Math.round(GH * k);
    const cvA = Lab.canvas(MW, MH), c = cvA.getContext('2d');
    const img = c.createImageData(MW, MH), d = img.data, inv = 1 / k;
    const Ll = Math.hypot(-0.5, -0.62, 0.6), lx = -0.5 / Ll, ly = -0.62 / Ll, lz = 0.6 / Ll;
    const Z = 20;
    const GRASS_A = [128, 124, 82], GRASS_B = [96, 108, 60], DES_A = [146, 124, 86], DES_B = [176, 156, 114], MUD = [62, 58, 42], FOREST = [46, 58, 34], SAND = [150, 138, 106];
    const ROCKD = [82, 72, 60], ROCKL = [128, 120, 108], SNOW = [196, 200, 204], ICE = [168, 194, 212];
    const DEEP = [10, 19, 30], MIDW = [16, 30, 44], SHAL = [32, 50, 56], COAST = [52, 68, 64];
    const ROOF = [[118, 114, 108], [128, 102, 88], [146, 140, 130], [94, 94, 98], [160, 154, 142]];
    const FIELD = [[92, 100, 62], [132, 120, 82], [108, 94, 70], [86, 98, 60], [142, 132, 94]];
    const { mid, grain, strata, crack, canopy } = TX;
    const cities = D.cities;
    const col = [0, 0, 0];
    const mx = (a, b, t) => { col[0] = a[0] + (b[0] - a[0]) * t; col[1] = a[1] + (b[1] - a[1]) * t; col[2] = a[2] + (b[2] - a[2]) * t; };
    const mc = (b, t) => mx(col.slice(), b, t);
    for (let py = 0; py < MH; py++) {
      const gy = (py + 0.5) * inv - 0.5;
      const rb = (py & 255) << 8, rb2 = ((py + 97) & 255) << 8;
      const rU = ((py - 1) & 255) << 8, rD = ((py + 1) & 255) << 8;
      for (let px = 0; px < MW; px++) {
        const gx = (px + 0.5) * inv - 0.5;
        const xx = clamp(gx, 0, GW - 1.001), yy = clamp(gy, 0, GH - 1.001);
        const x0 = xx | 0, y0 = yy | 0, fx = xx - x0, fy = yy - y0, i = y0 * GW + x0;
        const bl = (g) => {
          const a = g[i] + (g[i + 1] - g[i]) * fx, b = g[i + GW] + (g[i + GW + 1] - g[i + GW]) * fx;
          return a + (b - a) * fy;
        };
        const h = bl(D.H);
        const ti = rb | (px & 255);
        const m1 = mid[rb2 | ((px + 41) & 255)], gr = grain[ti];
        let r, g, b;
        if (h > 0) {
          const m = bl(D.M), gxv = bl(D.GX), gyv = bl(D.GY), sl = Math.hypot(gxv, gyv) * 60;
          const hh = h + m1 * 0.03;
          // --- environment: moisture offset (湿潤度) and temperature (気温: elevation + latitude + offset)
          const mm = clamp(m + (st.wet - 0.5) * 0.7, 0, 1);
          const T = 1 - hh - (1 - gy / GH) * 0.25 + (st.temp - 0.5) * 0.8 + m1 * 0.04;
          const u = bl(D.U) + m1 * 0.1;
          const ci = D.CI[i], ct = cities[ci];
          const rip = Math.sin(px * 0.55 + py * 0.22 + m1 * 14) * 0.5 + 0.5;
          // (1) plains / grassland: khaki ↔ yellow-green, patchy turf + faint parcels that follow the contours
          const pq = hash2(Math.floor((m1 + 1) * 4.5), Math.floor(h * 40 + m1 * 3));
          mx(GRASS_A, GRASS_B, clamp(0.5 + (mm - 0.5) * 1.6 + (pq - 0.5) * 0.35, 0, 1));
          const parcel = (h * 90 + m1 * 2.2) % 1 < 0.05 ? 0.9 : 1;
          const tone = (0.9 + gr * 0.12) * parcel * (0.95 + pq * 0.1);
          col[0] *= tone; col[1] *= tone; col[2] *= tone;
          // (3) dry land / desert: ochre & sand with ripples and dry strata
          const desert = smooth(0.4, 0.29, mm + m1 * 0.15);
          if (desert > 0) {
            const t = clamp(rip * 0.5 + (strata[ti] * 0.5 + 0.5) * 0.3 + gr * 0.2, 0, 1), cr = 1 - crack[ti] * 0.18 * desert;
            mc([(DES_A[0] + (DES_B[0] - DES_A[0]) * t) * cr, (DES_A[1] + (DES_B[1] - DES_A[1]) * t) * cr, (DES_A[2] + (DES_B[2] - DES_A[2]) * t) * cr], desert);
          }
          // (2) deep forest: dense high-frequency canopy where it is wet enough and not too high/steep
          const forest = smooth(0.56, 0.6, mm + m1 * 0.22) * (1 - smooth(0.5, 0.56, hh)) * (1 - smooth(1.0, 1.35, sl)) * (1 - smooth(0.12, 0.2, u)) * smooth(0.3, 0.4, T);
          if (forest > 0) {
            const cn = canopy[ti] * 0.8 + canopy[rb2 | ((px * 2 + 7) & 255)] * 0.2;
            const f = 0.38 + 0.9 * cn;
            mc([FOREST[0] * f, FOREST[1] * f, FOREST[2] * f], forest);
          }
          // (4) wetland / flood plain: dark mud with small pools
          const wet = Math.max(bl(D.WET) * (0.4 + st.wet * 1.2), smooth(0.9, 0.97, mm) * (1 - smooth(0.03, 0.08, h)) * (1 - smooth(0.3, 0.6, sl)));
          if (wet > 0.05) {
            const pool = smooth(0.25, 0.45, m1 + gr * 0.18 + wet * 0.3);
            mc([MUD[0] * (0.85 + gr * 0.2), MUD[1] * (0.85 + gr * 0.2), MUD[2] * (0.85 + gr * 0.2)], smooth(0.05, 0.4, wet));
            mc([24, 34, 36], pool * smooth(0.3, 0.7, wet));
          }
          // cold steppe / tundra fringe
          const cold = smooth(0.4, 0.27, T);
          if (cold > 0) mc([124 * (0.9 + gr * 0.1), 124 * (0.9 + gr * 0.1), 110 * (0.9 + gr * 0.1)], cold * 0.6);
          const farm = smooth(0.05, 0.12, u) * (1 - smooth(0.3, 0.42, u)) * (1 - forest);
          if (farm > 0.01 && ct) {
            const ca = Math.cos(ct.ang), sa = Math.sin(ct.ang);
            const rx = (gx - ct.x) * ca + (gy - ct.y) * sa, ry = -(gx - ct.x) * sa + (gy - ct.y) * ca;
            const fxp = Math.floor(rx / 2.4), fyp = Math.floor(ry / 1.6);
            const fc = FIELD[(hash2(fxp, fyp) * FIELD.length) | 0];
            const edge = Math.min(rx / 2.4 - fxp, ry / 1.6 - fyp) < 0.07 ? 0.78 : 1 + gr * 0.06;
            mc([fc[0] * edge, fc[1] * edge, fc[2] * edge], farm * 0.9);
          }
          const urb = smooth(0.3, 0.48, u);
          if (urb > 0.01 && ct) {
            const ca = Math.cos(ct.ang), sa = Math.sin(ct.ang);
            const rx = (gx - ct.x) * ca + (gy - ct.y) * sa, ry = -(gx - ct.x) * sa + (gy - ct.y) * ca;
            const bx = rx / 0.8, by = ry / 1.08;
            const fbx = bx - Math.floor(bx), fby = by - Math.floor(by);
            const hb = hash2(Math.floor(bx), Math.floor(by));
            let uc;
            if (fbx < 0.15 || fby < 0.13) uc = [146, 142, 134];
            else if (hb < 0.06) uc = [70, 80, 56];
            else {
              const rf = ROOF[((hb * 97) | 0) % ROOF.length], sub = 0.8 + 0.32 * hash2(Math.floor(bx * 3), Math.floor(by * 3) + 7);
              uc = [rf[0] * sub, rf[1] * sub, rf[2] * sub];
            }
            mc(uc, urb);
          }
          // (5) rocky mountains: high ground or steep slopes
          const rock = Math.max(smooth(0.5, 0.54, hh + sl * 0.1 + m1 * 0.04), smooth(0.85, 1.25, sl + m1 * 0.15));
          if (rock > 0) {
            const rv = strata[ti] * 0.5 + 0.5, cr = 1 - crack[ti] * 0.32;
            const t = clamp(rv * 0.55 + gr * 0.2 + 0.2, 0, 1);
            mc([(ROCKD[0] + (ROCKL[0] - ROCKD[0]) * t) * cr, (ROCKD[1] + (ROCKL[1] - ROCKD[1]) * t) * cr, (ROCKD[2] + (ROCKL[2] - ROCKD[2]) * t) * cr], rock);
          }
          // (6) snow & glacier: driven by the temperature field (snow line follows 気温)
          const snow = smooth(0.22, 0.17, T + gr * 0.012 + sl * 0.03);
          if (snow > 0) {
            const ice = smooth(0.1, 0.0, T + m1 * 0.03);
            mc([SNOW[0] + (ICE[0] - SNOW[0]) * ice, SNOW[1] + (ICE[1] - SNOW[1]) * ice, SNOW[2] + (ICE[2] - SNOW[2]) * ice].map((v) => v * (0.93 + gr * 0.06)), snow);
          }
          const beach = (1 - smooth(0.8, 1.7, bl(D.LD) + m1 * 0.7)) * (1 - smooth(0.02, 0.06, h)) * (1 - urb);
          if (beach > 0) mc([SAND[0] * (1 + (rip - 0.5) * 0.12 + gr * 0.05), SAND[1] * (1 + (rip - 0.5) * 0.12), SAND[2] * (1 + (rip - 0.5) * 0.12)], beach);
          // relief: macro gradient + micro bump from detail textures
          const bump = 0.8 + rock * 3.2;
          const ddx = (mid[rb | ((px + 1) & 255)] - mid[rb | ((px - 1) & 255)]) * bump + (strata[rb | ((px + 1) & 255)] - strata[rb | ((px - 1) & 255)]) * rock * 0.12;
          const ddy = (mid[rD | (px & 255)] - mid[rU | (px & 255)]) * bump + (strata[rD | (px & 255)] - strata[rU | (px & 255)]) * rock * 0.12;
          const nx = -gxv * Z - ddx, ny = -gyv * Z - ddy;
          const diff = Math.max(0, (nx * lx + ny * ly + lz) / Math.hypot(nx, ny, 1));
          const sh = clamp(0.3 + 0.74 * (diff / lz), 0.3, 1.28);
          r = col[0] * sh; g = col[1] * sh; b = col[2] * sh;
          const lum = r * 0.3 + g * 0.59 + b * 0.11;
          r += (lum - r) * 0.14; g += (lum - g) * 0.14; b += (lum - b) * 0.14;
        } else {
          const wd = bl(D.WD);
          mx(MIDW, DEEP, smooth(0.05, 0.6, -h));
          mc(SHAL, Math.exp(-wd * 0.5) * 0.9);
          mc(COAST, Math.exp(-wd * 1.6) * 0.7);
          const tone = 1 + gr * 0.035 + m1 * 0.05;
          r = col[0] * tone; g = col[1] * tone; b = col[2] * tone;
        }
        const o = (py * MW + px) * 4;
        d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
      }
    }
    c.putImageData(img, 0, 0);
    c.lineCap = c.lineJoin = 'round';
    // rivers: dark, sharp, meandering & branching (width from accumulated flow)
    const lines = riverLines();
    for (const pass of [0, 1]) {
      for (const r of lines) {
        for (let i = 1; i < r.length; i++) {
          const w = (0.2 + Math.sqrt(Math.min(r[i][2], 40)) * 0.17) * k * 0.5;
          c.strokeStyle = pass ? 'rgb(14,26,32)' : 'rgba(24,28,18,0.6)';
          c.lineWidth = pass ? w : w * 2.6;
          c.beginPath();
          c.moveTo((r[i - 1][0] + 0.5) * k, (r[i - 1][1] + 0.5) * k);
          c.lineTo((r[i][0] + 0.5) * k, (r[i][1] + 0.5) * k);
          c.stroke();
        }
      }
    }
    c.strokeStyle = 'rgba(160,154,140,0.5)';
    c.lineWidth = Math.max(0.7, k * 0.17);
    for (const r of D.roads) {
      c.beginPath();
      r.forEach(([x, y], i) => (i ? c.lineTo((x + 0.5) * k, (y + 0.5) * k) : c.moveTo((x + 0.5) * k, (y + 0.5) * k)));
      c.stroke();
    }
    drawTactical(c, MW, MH);
    return cvA;
  }

  function drawTactical(c, MW, MH) {
    const s = k / 3, rng = Lab.RNG(D.seed + 17);
    const serif = '"Palatino Linotype","Book Antiqua",Palatino,Georgia,"Times New Roman",serif';
    const mono = 'ui-monospace,"SF Mono",Menlo,Consolas,monospace';
    const P = (x, y) => [(x + 0.5) * k, (y + 0.5) * k];
    c.save();
    // vignette for a sensor-image feel
    const vg = c.createRadialGradient(MW / 2, MH / 2, Math.min(MW, MH) * 0.35, MW / 2, MH / 2, Math.hypot(MW, MH) * 0.55);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.35)');
    c.fillStyle = vg;
    c.fillRect(0, 0, MW, MH);
    // fine + major grid
    const minor = 6, major = 24;
    c.lineWidth = Math.max(0.5, 0.5 * s);
    c.strokeStyle = 'rgba(232,228,214,0.045)';
    c.beginPath();
    for (let x = minor; x < GW; x += minor) { c.moveTo(x * k, 0); c.lineTo(x * k, MH); }
    for (let y = minor; y < GH; y += minor) { c.moveTo(0, y * k); c.lineTo(MW, y * k); }
    c.stroke();
    c.strokeStyle = 'rgba(232,228,214,0.13)';
    c.lineWidth = Math.max(0.6, 0.6 * s);
    c.beginPath();
    for (let x = major; x < GW; x += major) { c.moveTo(x * k, 0); c.lineTo(x * k, MH); }
    for (let y = major; y < GH; y += major) { c.moveTo(0, y * k); c.lineTo(MW, y * k); }
    c.stroke();
    // crosshair markers at major intersections
    c.strokeStyle = 'rgba(240,236,224,0.42)';
    c.lineWidth = Math.max(0.7, 0.7 * s);
    const ch = 4 * s;
    c.beginPath();
    for (let x = major; x < GW; x += major)
      for (let y = major; y < GH; y += major) {
        c.moveTo(x * k - ch, y * k); c.lineTo(x * k + ch, y * k);
        c.moveTo(x * k, y * k - ch); c.lineTo(x * k, y * k + ch);
      }
    c.stroke();
    // edge coordinates
    c.fillStyle = 'rgba(232,228,214,0.55)';
    c.font = `${7.5 * s}px ${mono}`;
    c.textBaseline = 'top';
    for (let x = major, i = 0; x < GW; x += major, i++) c.fillText(String.fromCharCode(65 + i), x * k + 3 * s, 4 * s);
    for (let y = major, i = 1; y < GH; y += major, i++) c.fillText(String(i).padStart(2, '0'), 4 * s, y * k + 3 * s);
    c.textBaseline = 'alphabetic';
    c.font = `${7.5 * s}px ${mono}`;
    c.fillText(`SAT-TAC // ORTHO 0.5M // GRID ${major} // ${D.seed.toString(16).toUpperCase().padStart(8, '0')}`, 18 * s, MH - 10 * s);
    // scale bar
    const sbx = MW - 110 * s, sby = MH - 14 * s;
    c.fillRect(sbx, sby, 80 * s, 1.2 * s);
    for (let i = 0; i <= 4; i++) c.fillRect(sbx + i * 20 * s, sby - 3 * s, 1 * s, 4 * s);
    c.fillText('0        10 KM', sbx, sby - 5 * s);
    // corner brackets
    c.strokeStyle = 'rgba(240,236,224,0.5)';
    c.lineWidth = 1.2 * s;
    const bl = 14 * s, m = 6 * s;
    c.beginPath();
    for (const [x, y, dx, dy] of [[m, m, 1, 1], [MW - m, m, -1, 1], [m, MH - m, 1, -1], [MW - m, MH - m, -1, -1]]) {
      c.moveTo(x, y + dy * bl); c.lineTo(x, y); c.lineTo(x + dx * bl, y);
    }
    c.stroke();
    const label = (txt, x, y, size, color, font, spacing, align) => {
      c.font = `${font}${size}px ${serif}`;
      const sp = size * spacing;
      let tw = 0;
      for (const chh of txt) tw += c.measureText(chh).width + sp;
      tw -= sp;
      let cx = align === 'center' ? x - tw / 2 : x;
      c.shadowColor = 'rgba(0,0,0,0.75)';
      c.shadowBlur = 3 * s;
      c.fillStyle = color;
      for (const chh of txt) { c.fillText(chh, cx, y); cx += c.measureText(chh).width + sp; }
      c.shadowBlur = 0;
    };
    // peaks
    const peaks = [];
    for (let y = 8; y < GH - 8; y += 2)
      for (let x = 8; x < GW - 8; x += 2) {
        const h = D.H[y * GW + x];
        if (h < 0.55) continue;
        let top = true;
        for (let q = -6; q <= 6 && top; q += 2) for (let p2 = -6; p2 <= 6; p2 += 2) if (D.H[(y + q) * GW + x + p2] > h) { top = false; break; }
        if (top && peaks.every((p) => Math.hypot(p[0] - x, p[1] - y) > 40)) peaks.push([x, y, h]);
      }
    peaks.sort((a, b) => b[2] - a[2]);
    c.font = `${7 * s}px ${mono}`;
    for (const [x, y, h] of peaks.slice(0, 4)) {
      const [px, py] = P(x, y);
      c.strokeStyle = 'rgba(240,236,224,0.8)';
      c.lineWidth = 0.9 * s;
      c.beginPath();
      c.moveTo(px, py - 3.5 * s); c.lineTo(px + 3.2 * s, py + 2 * s); c.lineTo(px - 3.2 * s, py + 2 * s); c.closePath();
      c.stroke();
      c.shadowColor = 'rgba(0,0,0,0.8)'; c.shadowBlur = 3 * s;
      c.fillStyle = 'rgba(240,236,224,0.85)';
      c.fillText(`${Math.round(h * 3400)}`, px + 5 * s, py + 2 * s);
      c.shadowBlur = 0;
    }
    // settlements
    for (const ct of D.cities) {
      const [x, y] = P(ct.x, ct.y), z = (ct.cap ? 4.5 : 3.2) * s;
      c.strokeStyle = 'rgba(244,238,222,0.9)';
      c.lineWidth = 0.9 * s;
      c.beginPath();
      for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        c.moveTo(x + dx * z, y + dy * z * 0.4); c.lineTo(x + dx * z, y + dy * z); c.lineTo(x + dx * z * 0.4, y + dy * z);
      }
      c.stroke();
      c.fillStyle = 'rgba(244,238,222,0.95)';
      c.fillRect(x - 0.8 * s, y - 0.8 * s, 1.6 * s, 1.6 * s);
      label(ct.name.toUpperCase(), x + z + 4 * s, y + 3 * s, (ct.cap ? 10 : 8) * s, 'rgba(238,230,212,0.92)', '', 0.18, 'left');
    }
    // region + sea names
    let li = -1, lv = 0;
    for (let i = 0; i < N; i++) if (D.LD[i] > lv) { lv = D.LD[i]; li = i; }
    if (li >= 0) label(D.names.island(), ((li % GW) + 0.5) * k, (((li / GW) | 0) + 10) * k, 17 * s, 'rgba(222,204,168,0.6)', '', 0.5, 'center');
    let bi = -1, bd = 0;
    for (let y = 30; y < GH - 30; y += 3)
      for (let x = 40; x < GW - 40; x += 3) {
        const i = y * GW + x;
        if (D.WD[i] > bd) { bd = D.WD[i]; bi = i; }
      }
    if (bi >= 0) label(D.names.sea(), ((bi % GW) + 0.5) * k, (((bi / GW) | 0) + 0.5) * k, 10 * s, 'rgba(206,214,216,0.5)', 'italic ', 0.35, 'center');
    c.restore();
  }
  function drawAerial() {
    if (!cache.aerial) return;
    needDraw = false;
    c2.setTransform(1, 0, 0, 1, 0, 0);
    c2.fillStyle = '#07090c';
    c2.fillRect(0, 0, cv2.width, cv2.height);
    const X = rect.x * dpr, Y = rect.y * dpr, Wd = rect.w * dpr, Hd = rect.h * dpr;
    blitView(cache.aerial);
    c2.strokeStyle = 'rgba(240,236,224,0.25)';
    c2.lineWidth = 1;
    c2.strokeRect(X + 0.5, Y + 0.5, Wd - 1, Hd - 1);
  }

  /* ======================= HEX TERRAIN — instanced WebGL ======================= */
  let inst = null, PG = {}, prismBuf, prismCount = 0, instBuf, instCount = 0, triBuf, hexR = 1, hud = null, sysEl = null, tags = [], fb = null;
  const cam = { yaw: 0.6, pitch: 0.82, dist: 170, tYaw: 0.6, tPitch: 0.82, tDist: 170, idle: 0 };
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
    // orbit interaction
    const ptrs = new Map();
    let pinch0 = 0, dist0 = 0;
    glcv.addEventListener('pointerdown', (e) => {
      glcv.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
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
      if (ptrs.size === 1) {
        cam.tYaw -= (e.clientX - prev[0]) * 0.006;
        cam.tPitch = clamp(cam.tPitch + (e.clientY - prev[1]) * 0.005, 0.15, 1.45);
      } else if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        cam.tDist = clamp((dist0 * pinch0) / Math.max(Math.hypot(a[0] - b[0], a[1] - b[1]), 1), 55, 420);
      }
    });
    const up = (e) => ptrs.delete(e.pointerId);
    glcv.addEventListener('pointerup', up);
    glcv.addEventListener('pointercancel', up);
    glcv.addEventListener('wheel', (e) => {
      e.preventDefault();
      cam.idle = 0;
      cam.tDist = clamp(cam.tDist * Math.exp(e.deltaY * 0.001), 55, 420);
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
      data[o + 3] = TY[i] === 2 ? Math.pow(clamp(hv[i] / 0.8, 0, 1), 0.8) : 0;
      data[o + 4] = TY[i];
      data[o + 5] = clamp(occ / 9, 0, 1);
    }
    instCount = NN;
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    // floating label tags: highest summits + settlements
    for (const t of tags) t.el.remove();
    tags = [];
    const addTag = (i, text) => {
      const el = document.createElement('div');
      el.className = 'hextag';
      el.innerHTML = `<span>${text}</span>`;
      hud.appendChild(el);
      tags.push({ el, p: [data[i * 6], HT[i], data[i * 6 + 1]], land: TY[i] === 2 });
    };
    const order = [...Array(NN).keys()].filter((i) => TY[i] === 2).sort((a, b) => hv[b] - hv[a]);
    const picked = [];
    for (const i of order) {
      if (picked.length >= 3) break;
      if (picked.every((j) => Math.hypot(px[i] - px[j], pz[i] - pz[j]) > 34)) picked.push(i);
    }
    picked.forEach((i, n) => addTag(i, `RIDGE-0${n + 1} &nbsp;ALT ${Math.round(hv[i] * 3400)}M`));
    const hexAt = (x, y) => {
      const c = clamp(Math.round(((x + 0.5) / GW) * totW / (1.5 * hexR)), 0, cols - 1);
      const r = clamp(Math.round((((y + 0.5) / GH) * totH - (c & 1 ? (S3 / 2) * hexR : 0)) / (S3 * hexR)), 0, rows - 1);
      return r * cols + c;
    };
    D.cities.slice(0, 3).forEach((ct, n) => addTag(hexAt(ct.x, ct.y), `${n === 0 ? 'HQ' : 'OUTPOST'} // ${ct.name.toUpperCase()}`));
    sysEl.innerHTML = `<b>TERRAIN ANALYSIS OS</b> &nbsp;v4.2<br>SECTOR ${D.seed.toString(16).toUpperCase().padStart(8, '0')} · HEX ${cols}×${rows}<br>ELEV MODEL fBm/RIDGED · SEA LVL 0.00<br>NODES ${tags.length} TRACKED`;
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
    const tg = [0, 3, 0];
    const eye = [cam.dist * Math.cos(cam.pitch) * Math.sin(cam.yaw), tg[1] + cam.dist * Math.sin(cam.pitch), cam.dist * Math.cos(cam.pitch) * Math.cos(cam.yaw)];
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
