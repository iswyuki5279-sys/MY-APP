/* EXPERIMENT 2 — one seeded heightmap, three cartographic renderers:
   antique engraved map (Canvas 2D), aerial photo (per-pixel shading into ImageData),
   holographic voxel relief (raw WebGL). Each 2D style is baked once into an offscreen canvas. */
(function () {
  'use strict';
  const { clamp, smooth, css, mix3, bilerp, hash2 } = Lab;
  const GW = 384, GH = 288, N = GW * GH;
  const st = { style: 'old', vres: 'mid' };

  let host, cv2, c2, glcv, gl = null, W = 0, H = 0, dpr = 1;
  let rect = { x: 0, y: 0, w: 1, h: 1 }, k = 1; // device px per cell
  let D = null; // terrain data
  const cache = {};
  let seedNow = 0;

  const scene = {
    id: 'map', tab: '架空地図', name: '同一地形・3スタイル地図',
    desc: 'シードから fBM＋ドメインワープ＋リッジノイズで高度マップを1つだけ生成し、古地図（等高線・ケバ・海岸の多重波紋・羅針盤・航路）、航空写真（植生・雪線・ヒルシェード・街区・雲の影）、WebGLボクセル（ホログラム・発光エッジ・走査線）で描き分けます。2Dスタイルは一度だけオフスクリーンにベイク。ボクセルはドラッグで回転・ホイール/ピンチでズーム。',
    controls: [
      { type: 'select', key: 'style', label: 'スタイル', value: 'old', options: [['old', '古い西洋の地図'], ['aerial', '航空写真'], ['voxel', '3Dボクセル']] },
      { type: 'select', key: 'vres', label: 'ボクセル解像度', value: 'mid', options: [['lo', '粗'], ['mid', '中'], ['hi', '細']] },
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
    },
    show() { showStyle(); },
    hide() { cv2.style.display = glcv.style.display = 'none'; Lab.scanlines(false); },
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
      k = Math.min((rect.w * dpr) / GW, 2600 / GW);
      return !!D;
    },
    build(seed, reason) {
      if (reason !== 'resize' || !D) {
        seedNow = seed;
        D = genTerrain(seed);
        voxDirty = true;
      }
      for (const key in cache) delete cache[key];
      ensureStyle();
      needDraw = true;
    },
    set(key, v) {
      st[key] = v;
      if (key === 'style') {
        showStyle();
        if (!cache[v] && v !== 'voxel') Lab.busy(ensureStyle);
        else ensureStyle();
      }
      if (key === 'vres') {
        voxDirty = true;
        if (st.style === 'voxel') Lab.busy(ensureStyle);
      }
      needDraw = true;
    },
    frame(t, dt) {
      if (st.style === 'voxel') return drawVoxel(t, dt);
      if (st.style === 'aerial') return drawAerial(t);
      if (needDraw) drawOld();
    },
  };
  Lab.register(scene);
  let needDraw = true, voxDirty = true;

  function showStyle() {
    const vox = st.style === 'voxel';
    cv2.style.display = vox ? 'none' : 'block';
    glcv.style.display = vox ? 'block' : 'none';
    Lab.scanlines(vox);
    needDraw = true;
  }
  function ensureStyle() {
    if (!D) return;
    if (st.style === 'old' && !cache.old) cache.old = bakeOld();
    if (st.style === 'aerial' && !cache.aerial) cache.aerial = bakeAerial();
    if (st.style === 'voxel' && voxDirty) buildVoxels();
  }

  /* ======================= TERRAIN ======================= */
  function genTerrain(seed) {
    const rng = Lab.RNG(seed), n = Lab.Noise(seed), n2 = Lab.Noise(seed + 101);
    const Hm = new Float32Array(N);
    const cxo = 0.667 + rng.range(-0.08, 0.08), cyo = 0.5 + rng.range(-0.05, 0.05);
    const ex = rng.range(0.55, 0.7), ey = rng.range(0.38, 0.48);
    for (let y = 0; y < GH; y++)
      for (let x = 0; x < GW; x++) {
        const u = x / GH, v = y / GH;
        const wx = n.fbm(u * 2.4, v * 2.4, 4), wy = n.fbm(u * 2.4 + 5.2, v * 2.4 + 1.3, 4);
        const e = n.fbm(u * 3 + wx * 0.9, v * 3 + wy * 0.9, 6);
        const rid = n2.ridged(u * 3.6 + wx * 0.7, v * 3.6 + wy * 0.7, 5);
        const dx = (u - cxo) / ex, dy = (v - cyo) / ey;
        const d = Math.sqrt(dx * dx + dy * dy) + 0.28 * n2.fbm(u * 2.2 + 3, v * 2.2, 3);
        const base = e * 0.95 + 0.42 - d * d * 0.95;
        Hm[y * GW + x] = base + rid * 0.55 * smooth(0.05, 0.45, base);
      }
    // normalise: ~42% land; sea level = 0, land 0..1, sea -1..0
    const sorted = Float32Array.from(Hm).sort();
    const thr = sorted[Math.floor(N * 0.58)], mx = sorted[N - 1], mn = sorted[0];
    for (let i = 0; i < N; i++) {
      const h = Hm[i] - thr;
      Hm[i] = h > 0 ? Math.pow(h / (mx - thr), 1.2) : h / (thr - mn);
    }
    // border falloff so the island never touches the frame
    for (let y = 0; y < GH; y++)
      for (let x = 0; x < GW; x++) {
        const b = Math.min(x, y, GW - 1 - x, GH - 1 - y);
        if (b < 14) {
          const i = y * GW + x;
          Hm[i] = Lab.lerp(-0.35, Hm[i], smooth(0, 14, b));
        }
      }
    const land = new Uint8Array(N), sea = new Uint8Array(N);
    for (let i = 0; i < N; i++) (Hm[i] > 0 ? land : sea)[i] = 1;
    const WD = Lab.distField(land, GW, GH); // water cells → distance to land
    const LD = Lab.distField(sea, GW, GH); // land cells → distance to sea
    const GX = new Float32Array(N), GY = new Float32Array(N), SL = new Float32Array(N), M = new Float32Array(N);
    for (let y = 0; y < GH; y++)
      for (let x = 0; x < GW; x++) {
        const i = y * GW + x;
        const xl = Hm[y * GW + Math.max(0, x - 1)], xr = Hm[y * GW + Math.min(GW - 1, x + 1)];
        const yu = Hm[Math.max(0, y - 1) * GW + x], yd = Hm[Math.min(GH - 1, y + 1) * GW + x];
        GX[i] = (Math.max(0, xr) - Math.max(0, xl)) / 2;
        GY[i] = (Math.max(0, yd) - Math.max(0, yu)) / 2;
        SL[i] = Math.hypot(GX[i], GY[i]);
        const u = x / GH, v = y / GH;
        M[i] = clamp(0.48 + 0.5 * n2.fbm(u * 3 + 9, v * 3, 4) + 0.3 * Math.exp(-LD[i] / 16) - 0.3 * Math.max(0, Hm[i]), 0, 1);
      }

    // priority-flood depression filling → guaranteed downhill river paths
    const F = new Float32Array(N), done = new Uint8Array(N), heap = Lab.Heap();
    for (let i = 0; i < N; i++) if (!land[i]) { F[i] = Hm[i]; done[i] = 1; }
    for (let i = 0; i < N; i++)
      if (land[i]) {
        const x = i % GW, y = (i / GW) | 0;
        if ((x > 0 && !land[i - 1]) || (x < GW - 1 && !land[i + 1]) || (y > 0 && !land[i - GW]) || (y < GH - 1 && !land[i + GW])) {
          F[i] = Hm[i]; done[i] = 1; heap.push(F[i], i);
        }
      }
    const nb8 = [1, -1, GW, -GW, GW + 1, GW - 1, -GW + 1, -GW - 1];
    while (heap.size) {
      const i = heap.pop(), x = i % GW;
      for (const o of nb8) {
        const j = i + o, jx = j % GW;
        if (j < 0 || j >= N || Math.abs(jx - x) > 1 || done[j]) continue;
        done[j] = 1;
        F[j] = Math.max(Hm[j], F[i] + 1e-5);
        heap.push(F[j], j);
      }
    }
    const rivers = [];
    const srcs = [];
    for (let t = 0; t < 400 && srcs.length < 9; t++) {
      const i = rng.int(0, N - 1);
      if (Hm[i] > 0.32 && Hm[i] < 0.75 && M[i] > 0.45 && srcs.every((s) => Math.hypot((s % GW) - (i % GW), ((s / GW) | 0) - ((i / GW) | 0)) > 28)) srcs.push(i);
    }
    const riverMask = new Uint8Array(N);
    for (const s of srcs) {
      const path = [s];
      let i = s;
      for (let g = 0; g < 800 && land[i]; g++) {
        const x = i % GW;
        let best = -1, bv = F[i];
        for (const o of nb8) {
          const j = i + o;
          if (j < 0 || j >= N || Math.abs((j % GW) - x) > 1) continue;
          if (F[j] < bv) { bv = F[j]; best = j; }
        }
        if (best < 0) break;
        i = best;
        path.push(i);
        if (riverMask[i]) break;
      }
      if (path.length > 14) {
        for (const p of path) riverMask[p] = 1;
        rivers.push(path.map((p) => [p % GW, (p / GW) | 0]));
      }
    }

    // cities
    const cities = [];
    const names = nameGen(rng);
    const cand = [];
    for (let t = 0; t < 4000; t++) {
      const i = rng.int(0, N - 1);
      if (!land[i] || Hm[i] > 0.32 || SL[i] > 0.012 || LD[i] < 1.5) continue;
      let water = 0;
      const x = i % GW, y = (i / GW) | 0;
      for (let r = -4; r <= 4; r++)
        for (let q = -4; q <= 4; q++) {
          const j = clamp(y + r, 0, GH - 1) * GW + clamp(x + q, 0, GW - 1);
          if (riverMask[j]) water = Math.max(water, 1);
        }
      const score = (1 - SL[i] * 60) + water * 0.8 + Math.exp(-LD[i] / 4) * 0.9 + rng() * 0.5;
      cand.push([score, i]);
    }
    cand.sort((a, b) => b[0] - a[0]);
    for (const [, i] of cand) {
      const x = i % GW, y = (i / GW) | 0;
      if (cities.every((c) => Math.hypot(c.x - x, c.y - y) > 38)) {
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
    return { H: Hm, M, GX, GY, SL, WD, LD, U, CI, rivers, cities, roads, routes, names, land, seed, rng };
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
    // --- rivers (thicken downstream)
    for (const r of D.rivers) {
      const pts = Lab.chaikin(r.map(([x, y]) => [x, y]), 2);
      for (let i = 1; i < pts.length; i++) {
        const t = i / pts.length;
        c.strokeStyle = css([60, 70, 90], 0.75);
        c.lineWidth = (0.5 + t * 1.3) * s;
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
    needDraw = false;
    const img = cache.old;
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
    c2.drawImage(img, rect.x * dpr, rect.y * dpr, rect.w * dpr, rect.h * dpr);
    c2.shadowColor = 'transparent';
  }

  /* ======================= AERIAL ======================= */
  let detailTex = null, clouds = null;
  function makeDetail(seed) {
    const n = Lab.Noise(seed + 3), t = new Float32Array(256 * 256);
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) t[y * 256 + x] = n.fbmp(x / 16, y / 16, 16, 16, 4);
    return t;
  }
  function bakeAerial() {
    detailTex = makeDetail(D.seed);
    const MW = Math.round(GW * k), MH = Math.round(GH * k);
    const cvA = Lab.canvas(MW, MH), c = cvA.getContext('2d');
    const img = c.createImageData(MW, MH), d = img.data;
    const inv = 1 / k, dt = detailTex;
    const Lx = -0.55, Ly = -0.6, Lz = 0.58, Ll = Math.hypot(Lx, Ly, Lz);
    const lx = Lx / Ll, ly = Ly / Ll, lz = Lz / Ll;
    const Z = 26;
    const DEEP = [6, 26, 56], MID = [14, 62, 104], SHAL = [32, 128, 140], REEF = [96, 186, 172];
    const SAND = [220, 205, 160], DRY = [170, 160, 98], LUSH = [92, 128, 58], FOREST = [34, 66, 38];
    const ROCK = [126, 116, 104], ROCK2 = [160, 154, 146], SNOW = [242, 246, 252];
    const ROOF = [[168, 160, 150], [156, 96, 78], [192, 182, 166], [112, 112, 118], [206, 196, 176], [140, 120, 100]];
    const FIELD = [[118, 140, 62], [176, 166, 92], [140, 112, 76], [96, 132, 70], [190, 180, 110], [128, 150, 84]];
    const cities = D.cities;
    const col = [0, 0, 0];
    const mixInto = (o, a, b, t) => { o[0] = a[0] + (b[0] - a[0]) * t; o[1] = a[1] + (b[1] - a[1]) * t; o[2] = a[2] + (b[2] - a[2]) * t; };
    for (let py = 0; py < MH; py++) {
      const gy = (py + 0.5) * inv - 0.5;
      for (let px = 0; px < MW; px++) {
        const gx = (px + 0.5) * inv - 0.5;
        const xx = clamp(gx, 0, GW - 1.001), yy = clamp(gy, 0, GH - 1.001);
        const x0 = xx | 0, y0 = yy | 0, fx = xx - x0, fy = yy - y0, i = y0 * GW + x0;
        const bl = (g) => {
          const a = g[i] + (g[i + 1] - g[i]) * fx, b = g[i + GW] + (g[i + GW + 1] - g[i + GW]) * fx;
          return a + (b - a) * fy;
        };
        const h = bl(D.H);
        const d1 = dt[((py & 255) << 8) | (px & 255)];
        const d2 = dt[(((py * 3 + 71) & 255) << 8) | ((px * 3 + 13) & 255)];
        let r, g, b;
        if (h > 0) {
          const m = bl(D.M), gxv = bl(D.GX), gyv = bl(D.GY), sl = Math.hypot(gxv, gyv) * 60;
          const hh = h + d1 * 0.03;
          mixInto(col, DRY, LUSH, smooth(0.25, 0.62, m + d1 * 0.12));
          const forest = smooth(0.52, 0.64, m + d2 * 0.16 + d1 * 0.1) * (1 - smooth(0.42, 0.58, hh));
          const fc = 0.75 + 0.35 * (d2 * 0.5 + 0.5);
          mixInto(col, col, [FOREST[0] * fc, FOREST[1] * fc, FOREST[2] * fc], forest);
          const rock = clamp(smooth(0.42, 0.62, hh) + smooth(0.55, 1.2, sl), 0, 1);
          const rc = 0.88 + 0.2 * d1;
          mixInto(col, col, hh > 0.62 ? [ROCK2[0] * rc, ROCK2[1] * rc, ROCK2[2] * rc] : [ROCK[0] * rc, ROCK[1] * rc, ROCK[2] * rc], rock);
          const u = bl(D.U) + d1 * 0.12;
          // farmland patchwork around towns
          const farm = smooth(0.04, 0.14, u) * (1 - smooth(0.32, 0.45, u)) * (1 - forest) * (1 - rock);
          const ci = D.CI[i], ct = cities[ci];
          if (farm > 0.01 && ct) {
            const ca = Math.cos(ct.ang), sa = Math.sin(ct.ang);
            const rx = (gx - ct.x) * ca + (gy - ct.y) * sa, ry = -(gx - ct.x) * sa + (gy - ct.y) * ca;
            const fxp = Math.floor(rx / 2.6), fyp = Math.floor(ry / 1.7);
            const fcl = FIELD[(hash2(fxp, fyp) * FIELD.length) | 0];
            const edge = Math.min(rx / 2.6 - fxp, ry / 1.7 - fyp) < 0.06 ? 0.85 : 1;
            mixInto(col, col, [fcl[0] * edge, fcl[1] * edge, fcl[2] * edge], farm * 0.85);
          }
          const urb = smooth(0.3, 0.5, u);
          if (urb > 0.01 && ct) {
            const ca = Math.cos(ct.ang), sa = Math.sin(ct.ang);
            const rx = (gx - ct.x) * ca + (gy - ct.y) * sa, ry = -(gx - ct.x) * sa + (gy - ct.y) * ca;
            const bs = 0.85, bx = rx / bs, by = ry / (bs * 1.35);
            const fbx = bx - Math.floor(bx), fby = by - Math.floor(by);
            const hb = hash2(Math.floor(bx), Math.floor(by));
            let uc;
            if (fbx < 0.16 || fby < 0.14) uc = [186, 182, 172];
            else if (hb < 0.07) uc = [82, 118, 66];
            else {
              const rf = ROOF[(hb * 97 | 0) % ROOF.length];
              const sub = 0.82 + 0.3 * hash2(Math.floor(bx * 3), Math.floor(by * 3) + 7);
              uc = [rf[0] * sub, rf[1] * sub, rf[2] * sub];
            }
            mixInto(col, col, uc, urb);
          }
          const snow = smooth(0.7, 0.78, hh + d1 * 0.05 - sl * 0.05);
          mixInto(col, col, SNOW, snow);
          const beach = (1 - smooth(0.004, 0.02, h + d2 * 0.006)) * (1 - urb);
          mixInto(col, col, SAND, beach);
          // hillshade
          let nx = -gxv * Z, ny = -gyv * Z;
          const nl = Math.hypot(nx, ny, 1);
          const diff = Math.max(0, (nx * lx + ny * ly + lz) / nl);
          const sh = Math.min(1.22, 0.4 + 0.6 * (diff / lz));
          r = col[0] * sh; g = col[1] * sh; b = col[2] * sh;
        } else {
          const wd = bl(D.WD);
          const depth = -h;
          mixInto(col, MID, DEEP, smooth(0.1, 0.75, depth));
          mixInto(col, col, SHAL, Math.exp(-wd * 0.32) * 0.95);
          mixInto(col, col, REEF, Math.exp(-wd * 1.1) * 0.75 * (0.7 + 0.3 * d2));
          const wave = 1 + d2 * 0.05 + d1 * 0.03;
          r = col[0] * wave; g = col[1] * wave; b = col[2] * wave;
          const foam = (1 - smooth(0.0, 0.5, wd + d2 * 0.25)) * 0.55;
          r += (235 - r) * foam; g += (240 - g) * foam; b += (238 - b) * foam;
        }
        const o = (py * MW + px) * 4;
        d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
      }
    }
    c.putImageData(img, 0, 0);
    // rivers + roads as vector overlays
    c.lineCap = c.lineJoin = 'round';
    for (const rv of D.rivers) {
      const pts = Lab.chaikin(rv, 2);
      for (let i = 1; i < pts.length; i++) {
        const t = i / pts.length;
        c.strokeStyle = `rgba(28,70,92,${0.55 + t * 0.3})`;
        c.lineWidth = (0.25 + t * 0.6) * k * 0.5;
        c.beginPath();
        c.moveTo((pts[i - 1][0] + 0.5) * k, (pts[i - 1][1] + 0.5) * k);
        c.lineTo((pts[i][0] + 0.5) * k, (pts[i][1] + 0.5) * k);
        c.stroke();
      }
    }
    const road = (w, col) => {
      c.strokeStyle = col;
      c.lineWidth = w;
      for (const r of D.roads) {
        c.beginPath();
        r.forEach(([x, y], i) => (i ? c.lineTo((x + 0.5) * k, (y + 0.5) * k) : c.moveTo((x + 0.5) * k, (y + 0.5) * k)));
        c.stroke();
      }
    };
    road(Math.max(1.4, k * 0.42), 'rgba(60,56,50,0.35)');
    road(Math.max(0.8, k * 0.22), 'rgba(226,220,206,0.8)');
    // clouds (periodic → seamless scroll)
    const n = Lab.Noise(D.seed + 44), CWc = 192, CHc = 144;
    const mk = (rgb, amul) => {
      const cc = Lab.canvas(CWc, CHc), x = cc.getContext('2d'), im = x.createImageData(CWc, CHc);
      for (let y = 0; y < CHc; y++)
        for (let xx = 0; xx < CWc; xx++) {
          const v = n.fbmp((xx / CWc) * 4, (y / CHc) * 3, 4, 3, 5);
          const a = smooth(0.06, 0.5, v + 0.05);
          const o = (y * CWc + xx) * 4;
          im.data[o] = rgb[0]; im.data[o + 1] = rgb[1]; im.data[o + 2] = rgb[2]; im.data[o + 3] = a * 255 * amul;
        }
      x.putImageData(im, 0, 0);
      return cc;
    };
    clouds = { white: mk([255, 255, 255], 0.5), shadow: mk([8, 18, 30], 0.42) };
    return cvA;
  }
  function drawAerial(t) {
    const img = cache.aerial;
    c2.setTransform(1, 0, 0, 1, 0, 0);
    c2.fillStyle = '#05070d';
    c2.fillRect(0, 0, cv2.width, cv2.height);
    if (!img) return;
    const X = rect.x * dpr, Y = rect.y * dpr, Wd = rect.w * dpr, Hd = rect.h * dpr;
    c2.drawImage(img, X, Y, Wd, Hd);
    c2.save();
    c2.beginPath();
    c2.rect(X, Y, Wd, Hd);
    c2.clip();
    const tw = Wd * 1.3, th = tw * 0.75;
    const tile = (cvs, ox, oy, a) => {
      c2.globalAlpha = a;
      let x0 = ((ox % tw) + tw) % tw - tw, y0 = ((oy % th) + th) % th - th;
      for (let y = y0; y < Hd; y += th) for (let x = x0; x < Wd; x += tw) c2.drawImage(cvs, X + x, Y + y, tw, th);
    };
    const ox = t * 9 * dpr, oy = t * 3.5 * dpr;
    c2.globalCompositeOperation = 'multiply';
    tile(clouds.shadow, ox + Wd * 0.035, oy + Hd * 0.05, 1);
    c2.globalCompositeOperation = 'source-over';
    tile(clouds.white, ox, oy, 1);
    c2.restore();
    c2.globalAlpha = 1;
    c2.strokeStyle = 'rgba(255,255,255,0.12)';
    c2.lineWidth = 1;
    c2.strokeRect(X + 0.5, Y + 0.5, Wd - 1, Hd - 1);
    // HUD-ish annotation
    c2.font = `${10 * dpr}px ui-monospace,Menlo,monospace`;
    c2.fillStyle = 'rgba(255,255,255,0.55)';
    c2.fillText(`SAT-IMG  ${D.names ? '' : ''}${(GW * 0.25).toFixed(0)} km  ·  SUN AZ 315° EL 35°`, X + 8 * dpr, Y + Hd - 8 * dpr);
  }

  /* ======================= VOXEL (WebGL) ======================= */
  let P = {}, vbo = null, vcount = 0, planeBuf, bgBuf, beamBuf, beamCount = 0, VW = 0, VH = 0;
  const cam = { yaw: 0.7, pitch: 0.75, dist: 190, tYaw: 0.7, tPitch: 0.75, tDist: 190, idle: 0 };
  const HU = 0.75, BASE = -7;
  function initGL() {
    gl = glcv.getContext('webgl', { antialias: true, alpha: false });
    if (!gl) return;
    gl.getExtension('OES_standard_derivatives');
    const VS = `attribute vec3 p;attribute vec3 n;attribute vec2 uv;attribute float h;
      uniform mat4 mvp;varying vec3 vP;varying vec3 vN;varying vec2 vUV;varying float vH;
      void main(){vP=p;vN=n;vUV=uv;vH=h;gl_Position=mvp*vec4(p,1.0);}`;
    const FS = `#extension GL_OES_standard_derivatives : enable
      precision highp float;varying vec3 vP;varying vec3 vN;varying vec2 vUV;varying float vH;
      uniform float uT;uniform vec3 uCam;uniform float uScan;
      vec3 heat(float t){vec3 c=mix(vec3(0.0,0.95,1.0),vec3(0.2,0.35,1.0),smoothstep(0.0,0.35,t));
        c=mix(c,vec3(0.95,0.2,0.95),smoothstep(0.35,0.72,t));return mix(c,vec3(1.0,0.82,1.0),smoothstep(0.82,1.0,t));}
      void main(){
        vec2 f=fract(vUV);vec2 fw=fwidth(vUV)*1.4+0.015;
        vec2 e2=smoothstep(vec2(0.0),fw,f)*smoothstep(vec2(0.0),fw,1.0-f);
        float edge=1.0-e2.x*e2.y;
        vec3 base=vH<0.0?mix(vec3(0.02,0.05,0.25),vec3(0.0,0.35,0.6),clamp(1.0+vH*1.2,0.0,1.0)):heat(vH);
        float diff=0.35+0.65*max(dot(vN,normalize(vec3(-0.4,0.85,0.3))),0.0);
        vec3 col=base*0.14*diff+base*edge*(vH<0.0?0.55:1.35);
        float band=fract(vP.y*0.06-uT*0.18);col+=base*smoothstep(0.965,1.0,band)*0.9;
        float sw=exp(-abs(vP.x-uScan)*0.5);col+=vec3(0.55,0.95,1.0)*sw*(0.12+0.5*edge);
        vec3 V=normalize(uCam-vP);col+=base*pow(1.0-abs(dot(V,vN)),3.0)*0.3;
        col*=exp(-length(uCam-vP)*0.0022);
        gl_FragColor=vec4(col,1.0);}`;
    P.vox = Lab.GL.program(gl, VS, FS);
    const PV = `attribute vec3 p;uniform mat4 mvp;varying vec3 vP;void main(){vP=p;gl_Position=mvp*vec4(p,1.0);}`;
    const PF = `#extension GL_OES_standard_derivatives : enable
      precision highp float;varying vec3 vP;uniform float uMode;uniform float uT;uniform vec3 uCam;
      float grid(vec2 g){vec2 fw=fwidth(g);vec2 f=abs(fract(g-0.5)-0.5)/fw;return 1.0-min(min(f.x,f.y),1.0);}
      void main(){
        if(uMode<0.5){
          float r=length(vP.xz);float l=grid(vP.xz/4.0)*0.5+grid(vP.xz/16.0);
          float fade=exp(-r*r*0.00004);float ring=smoothstep(2.0,0.0,abs(fract(r*0.02-uT*0.12)-0.5)*60.0);
          vec3 c=vec3(0.1,0.55,1.0)*l*0.55*fade+vec3(0.6,0.2,1.0)*ring*0.15*fade;
          gl_FragColor=vec4(c,1.0);
        }else{
          float l=grid(vP.xz);vec3 V=normalize(uCam-vP);float fr=pow(1.0-abs(V.y),2.0);
          float wave=0.5+0.5*sin(vP.x*0.25+uT*1.3)*sin(vP.z*0.21-uT);
          vec3 c=vec3(0.0,0.55,0.9)*(0.05+l*0.32+wave*0.04)+vec3(0.3,0.8,1.0)*fr*0.25;
          gl_FragColor=vec4(c,0.55+fr*0.3);
        }}`;
    P.plane = Lab.GL.program(gl, PV, PF);
    const BV = `attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.999,1.0);}`;
    const BF = `precision highp float;varying vec2 v;uniform vec2 uRes;
      void main(){float r=length(v*vec2(uRes.x/uRes.y,1.0));
        vec3 c=mix(vec3(0.03,0.06,0.13),vec3(0.005,0.008,0.02),smoothstep(0.0,1.4,r));
        c+=vec3(0.0,0.08,0.12)*exp(-pow(v.y+0.15,2.0)*8.0);
        gl_FragColor=vec4(c,1.0);}`;
    P.bg = Lab.GL.program(gl, BV, BF);
    const LV = `attribute vec3 p;attribute float a;uniform mat4 mvp;varying float va;void main(){va=a;gl_Position=mvp*vec4(p,1.0);}`;
    const LF = `precision highp float;varying float va;uniform float uT;void main(){gl_FragColor=vec4(vec3(1.0,0.45,0.95)*va*(0.7+0.3*sin(uT*4.0)),1.0);}`;
    P.beam = Lab.GL.program(gl, LV, LF);
    bgBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, bgBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    planeBuf = gl.createBuffer();
    vbo = gl.createBuffer();
    beamBuf = gl.createBuffer();
    // interaction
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
        cam.tPitch = clamp(cam.tPitch + (e.clientY - prev[1]) * 0.005, 0.12, 1.45);
      } else if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        const dd = Math.hypot(a[0] - b[0], a[1] - b[1]);
        cam.tDist = clamp((dist0 * pinch0) / Math.max(dd, 1), 50, 420);
      }
    });
    const up = (e) => ptrs.delete(e.pointerId);
    glcv.addEventListener('pointerup', up);
    glcv.addEventListener('pointercancel', up);
    glcv.addEventListener('wheel', (e) => {
      e.preventDefault();
      cam.idle = 0;
      cam.tDist = clamp(cam.tDist * Math.exp(e.deltaY * 0.001), 50, 420);
    }, { passive: false });
  }

  function buildVoxels() {
    voxDirty = false;
    if (!gl) return;
    VW = { lo: 80, mid: 120, hi: 176 }[st.vres];
    VH = Math.round(VW * 0.75);
    const lv = new Int16Array(VW * VH), ht = new Float32Array(VW * VH);
    for (let j = 0; j < VH; j++)
      for (let i = 0; i < VW; i++) {
        const h = bilerp(D.H, GW, GH, ((i + 0.5) / VW) * GW - 0.5, ((j + 0.5) / VH) * GH - 0.5);
        const q = j * VW + i;
        if (h > 0) {
          lv[q] = 1 + Math.floor(h * 24);
          ht[q] = h;
        } else {
          lv[q] = -Math.min(5, Math.floor(-h * 9));
          ht[q] = -Math.min(1, -h * 1.3) - 0.001;
        }
      }
    const sc = 120 / VW; // keep world size constant
    const buf = new Float32Array(VW * VH * 5 * 6 * 9);
    let o = 0;
    const V = (x, y, z, nx, ny, nz, u, v, h) => {
      buf[o++] = x * sc; buf[o++] = y * HU; buf[o++] = z * sc;
      buf[o++] = nx; buf[o++] = ny; buf[o++] = nz; buf[o++] = u; buf[o++] = v; buf[o++] = h;
    };
    const quad = (a, b, c, d, n, uv, h) => {
      for (const [p, t] of [[a, uv[0]], [b, uv[1]], [c, uv[2]], [a, uv[0]], [c, uv[2]], [d, uv[3]]]) V(p[0], p[1], p[2], n[0], n[1], n[2], t[0], t[1], h);
    };
    const get = (i, j) => (i < 0 || j < 0 || i >= VW || j >= VH ? BASE : lv[j * VW + i]);
    for (let j = 0; j < VH; j++)
      for (let i = 0; i < VW; i++) {
        const t = lv[j * VW + i], h = ht[j * VW + i];
        const x = i - VW / 2, z = j - VH / 2;
        quad([x, t, z], [x + 1, t, z], [x + 1, t, z + 1], [x, t, z + 1], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], h);
        const sides = [
          [get(i + 1, j), [x + 1, z], [x + 1, z + 1], [1, 0, 0]],
          [get(i - 1, j), [x, z + 1], [x, z], [-1, 0, 0]],
          [get(i, j + 1), [x + 1, z + 1], [x, z + 1], [0, 0, 1]],
          [get(i, j - 1), [x, z], [x + 1, z], [0, 0, -1]],
        ];
        for (const [nb, a, b, n] of sides) {
          if (nb >= t) continue;
          const dv = t - nb;
          quad([a[0], nb, a[1]], [b[0], nb, b[1]], [b[0], t, b[1]], [a[0], t, a[1]], n, [[0, 0], [1, 0], [1, dv], [0, dv]], h);
        }
      }
    vcount = o / 9;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, buf.subarray(0, o), gl.STATIC_DRAW);
    const ex = (VW / 2) * sc, ez = (VH / 2) * sc;
    const pl = [];
    const big = 600, fy = BASE * HU - 0.05, wy = 0.45 * HU;
    pl.push(-big, fy, -big, big, fy, -big, big, fy, big, -big, fy, -big, big, fy, big, -big, fy, big);
    pl.push(-ex, wy, -ez, ex, wy, -ez, ex, wy, ez, -ex, wy, -ez, ex, wy, ez, -ex, wy, ez);
    gl.bindBuffer(gl.ARRAY_BUFFER, planeBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pl), gl.STATIC_DRAW);
    const bm = [];
    for (const c of D.cities) {
      const i = Math.floor((c.x / GW) * VW), j = Math.floor((c.y / GH) * VH);
      const t = lv[j * VW + i];
      const x = (i + 0.5 - VW / 2) * sc, z = (j + 0.5 - VH / 2) * sc;
      const top = (t + (c.cap ? 26 : 16)) * HU;
      for (const dx of [-0.25, 0, 0.25]) bm.push(x + dx, t * HU, z, 1, x + dx, top, z, 0);
    }
    beamCount = bm.length / 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, beamBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(bm), gl.STATIC_DRAW);
  }

  function drawVoxel(t, dt) {
    if (!gl) return;
    cam.idle += dt;
    if (cam.idle > 2.5) cam.tYaw += dt * 0.08;
    const f = 1 - Math.exp(-dt * 8);
    cam.yaw += (cam.tYaw - cam.yaw) * f;
    cam.pitch += (cam.tPitch - cam.pitch) * f;
    cam.dist += (cam.tDist - cam.dist) * f;
    const tg = [0, 3, 0];
    const eye = [tg[0] + cam.dist * Math.cos(cam.pitch) * Math.sin(cam.yaw), tg[1] + cam.dist * Math.sin(cam.pitch), tg[2] + cam.dist * Math.cos(cam.pitch) * Math.cos(cam.yaw)];
    const w = glcv.width, h = glcv.height;
    gl.viewport(0, 0, w, h);
    const mvp = Lab.GL.mul(Lab.GL.persp(0.75, w / h, 1, 1500), Lab.GL.lookAt(eye, tg, [0, 1, 0]));
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(P.bg.p);
    gl.uniform2f(P.bg.u.uRes, w, h);
    gl.bindBuffer(gl.ARRAY_BUFFER, bgBuf);
    let a = P.bg.a('p');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disableVertexAttribArray(a);
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    // floor
    gl.useProgram(P.plane.p);
    gl.uniformMatrix4fv(P.plane.u.mvp, false, mvp);
    gl.uniform1f(P.plane.u.uT, t);
    gl.uniform3fv(P.plane.u.uCam, eye);
    gl.uniform1f(P.plane.u.uMode, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, planeBuf);
    a = P.plane.a('p');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.disableVertexAttribArray(a);
    // voxels
    const pv = P.vox;
    gl.useProgram(pv.p);
    gl.uniformMatrix4fv(pv.u.mvp, false, mvp);
    gl.uniform1f(pv.u.uT, t);
    gl.uniform3fv(pv.u.uCam, eye);
    gl.uniform1f(pv.u.uScan, ((t * 22) % 220) - 110);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    const attrs = [['p', 3, 0], ['n', 3, 12], ['uv', 2, 24], ['h', 1, 32]];
    const locs = attrs.map(([nm, sz, off]) => {
      const l = pv.a(nm);
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, sz, gl.FLOAT, false, 36, off);
      return l;
    });
    gl.drawArrays(gl.TRIANGLES, 0, vcount);
    locs.forEach((l) => gl.disableVertexAttribArray(l));
    // water (blended)
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.useProgram(P.plane.p);
    gl.uniform1f(P.plane.u.uMode, 1);
    gl.bindBuffer(gl.ARRAY_BUFFER, planeBuf);
    a = P.plane.a('p');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 6, 6);
    gl.disableVertexAttribArray(a);
    // city beacons (additive)
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(P.beam.p);
    gl.uniformMatrix4fv(P.beam.u.mvp, false, mvp);
    gl.uniform1f(P.beam.u.uT, t);
    gl.bindBuffer(gl.ARRAY_BUFFER, beamBuf);
    const l1 = P.beam.a('p'), l2 = P.beam.a('a');
    gl.enableVertexAttribArray(l1);
    gl.enableVertexAttribArray(l2);
    gl.vertexAttribPointer(l1, 3, gl.FLOAT, false, 16, 0);
    gl.vertexAttribPointer(l2, 1, gl.FLOAT, false, 16, 12);
    gl.drawArrays(gl.LINES, 0, beamCount);
    gl.disableVertexAttribArray(l1);
    gl.disableVertexAttribArray(l2);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }
})();
