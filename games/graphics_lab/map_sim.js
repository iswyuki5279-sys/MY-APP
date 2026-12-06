/* GRAPHICS LAB — climate & vegetation simulator behind the 架空地図 scene.
   Pure data (TypedArrays only, no DOM), shared by every map style:
     Step 1  uplift (macro landform + ridged fBm) → particle hydraulic erosion → z, θ, N, D_sea
     Step 2  seasonal heat budget: latitude, ICAO lapse rate, slope insolation, continentality
     Step 3  wind field (planetary belts + monsoon + pressure cells, routed around relief) and
             semi-Lagrangian moisture transport → orographic rain / rain shadow (P)
     Step 4  P-fed runoff → priority-flood, D8 flow accumulation (F), lakes, deltas → soil moisture S
     Step 5  Holdridge PET, aridity index AI = (P + S) / PET
     Step 6  continuous biome memberships from (T, AI, ΔT, θ), seasonal appearance channels
   Also: viewport detail grids (finer relief, tributaries, local climate) for zoomed-in rendering.
   See SIMULATION_RULES.md for the rules and references. */
(function () {
  'use strict';
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const GW = 384, GH = 288, N = GW * GH;
  const CELL_KM = 1, ZMAX = 4000; // one base cell = 1 km, H = 1 ↔ 4000 m
  const KZ = ZMAX / (CELL_KM * 1000); // H-gradient per cell → dz/dx (m/m)
  const CF = 3, CW = GW / CF, CH = GH / CF, CN = CW * CH; // climate grid (3 km)
  const LAT_SPAN = (GH * CELL_KM) / 111;
  const DECL = [0, 23.44, 0, -23.44]; // solar declination at noon of each season (春 夏 秋 冬)
  const BELT = [0, 1, 0, -1]; // seasonal migration of the planetary belts
  const SEASONS = ['spring', 'summer', 'autumn', 'winter', 'annual'];
  const B = { OCEAN: 0, LAKE: 1, ICE: 2, TUNDRA: 3, TAIGA: 4, TEMPERATE: 5, RAINFOREST: 6, GRASS: 7, SAVANNA: 8, DESERT: 9, WETLAND: 10, ROCK: 11 };
  const BIOMES = [
    { id: 0, name: '海洋', col: [28, 52, 84] },
    { id: 1, name: '湖沼（塩湖）', col: [60, 110, 160] },
    { id: 2, name: '氷雪・氷河', col: [236, 242, 248] },
    { id: 3, name: 'ツンドラ・高山帯', col: [150, 160, 132] },
    { id: 4, name: 'タイガ（針葉樹林）', col: [38, 92, 74] },
    { id: 5, name: '温帯落葉広葉樹林・混交林', col: [92, 160, 64] },
    { id: 6, name: '熱帯雨林', col: [16, 110, 46] },
    { id: 7, name: '草原・ステップ', col: [196, 204, 102] },
    { id: 8, name: 'サバンナ', col: [214, 172, 84] },
    { id: 9, name: '砂漠・荒野', col: [236, 214, 156] },
    { id: 10, name: '湿地・氾濫原', col: [64, 150, 150] },
    { id: 11, name: '岩肌・断崖', col: [132, 112, 104] },
  ];
  const NB = BIOMES.length;

  /* ---------- small numeric helpers ---------- */
  const esat = (T) => 6.112 * Math.exp((17.67 * T) / (T + 243.5)); // Magnus (hPa)
  function samp(a, w, h, x, y) {
    x = x < 0 ? 0 : x > w - 1.001 ? w - 1.001 : x;
    y = y < 0 ? 0 : y > h - 1.001 ? h - 1.001 : y;
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
    const p = a[i] + (a[i + 1] - a[i]) * fx, q = a[i + w] + (a[i + w + 1] - a[i + w]) * fx;
    return p + (q - p) * fy;
  }
  // Catmull-Rom bicubic: C1-smooth upsampling of the relief for detail grids (no bilinear creases)
  function cubic(a, w, h, x, y) {
    x = clamp(x, 0, w - 1); y = clamp(y, 0, h - 1);
    const xi = Math.floor(x), yi = Math.floor(y), tx = x - xi, ty = y - yi;
    const wx0 = ((-tx + 2) * tx - 1) * tx * 0.5, wx1 = ((3 * tx - 5) * tx * tx + 2) * 0.5, wx2 = ((-3 * tx + 4) * tx + 1) * tx * 0.5, wx3 = (tx - 1) * tx * tx * 0.5;
    const wy0 = ((-ty + 2) * ty - 1) * ty * 0.5, wy1 = ((3 * ty - 5) * ty * ty + 2) * 0.5, wy2 = ((-3 * ty + 4) * ty + 1) * ty * 0.5, wy3 = (ty - 1) * ty * ty * 0.5;
    const X0 = Math.max(0, xi - 1), X1 = xi, X2 = Math.min(w - 1, xi + 1), X3 = Math.min(w - 1, xi + 2);
    let s = 0;
    const WY = [wy0, wy1, wy2, wy3];
    for (let k = 0; k < 4; k++) {
      const r = clamp(yi - 1 + k, 0, h - 1) * w;
      s += WY[k] * (a[r + X0] * wx0 + a[r + X1] * wx1 + a[r + X2] * wx2 + a[r + X3] * wx3);
    }
    return s;
  }
  // separable box blur (r cells), n passes ≈ gaussian
  function blur(src, w, h, r, passes) {
    let a = Float32Array.from(src), b = new Float32Array(w * h);
    const inv = 1 / (2 * r + 1);
    for (let p = 0; p < passes; p++) {
      for (let y = 0; y < h; y++) {
        const o = y * w;
        let s = 0;
        for (let k = -r; k <= r; k++) s += a[o + clamp(k, 0, w - 1)];
        for (let x = 0; x < w; x++) {
          b[o + x] = s * inv;
          s += a[o + Math.min(w - 1, x + r + 1)] - a[o + Math.max(0, x - r)];
        }
      }
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += b[clamp(k, 0, h - 1) * w + x];
        for (let y = 0; y < h; y++) {
          a[y * w + x] = s * inv;
          s += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x];
        }
      }
    }
    return a;
  }
  // descending order of a float field via a counting sort on quantised values (O(n), no comparator sort)
  function orderDesc(F, idx, lo, hi) {
    const NBK = 16384, cnt = new Uint32Array(NBK + 1), sc = NBK / Math.max(1e-9, hi - lo);
    const key = new Uint16Array(idx.length);
    for (let j = 0; j < idx.length; j++) {
      const k = NBK - 1 - Math.min(NBK - 1, Math.max(0, ((F[idx[j]] - lo) * sc) | 0));
      key[j] = k;
      cnt[k + 1]++;
    }
    for (let k = 0; k < NBK; k++) cnt[k + 1] += cnt[k];
    const out = new Int32Array(idx.length);
    for (let j = 0; j < idx.length; j++) out[cnt[key[j]]++] = idx[j];
    return out;
  }
  // priority-flood (Barnes et al. 2014) with a typed-array binary heap: fills pits so every cell drains
  // to an open edge or the sea; eps gives flats a gradient. seed[k] = 1 marks outlets.
  function pfFill(Hs, w, h, seed, eps) {
    const n = w * h, F = Float32Array.from(Hs), done = new Uint8Array(n), order = new Int32Array(n);
    let no = 0;
    const hk = new Float32Array(n + 1), hv = new Int32Array(n + 1);
    let sz = 0;
    const push = (key, v) => {
      let i = sz++;
      while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= key) break; hk[i] = hk[p]; hv[i] = hv[p]; i = p; }
      hk[i] = key; hv[i] = v;
    };
    const pop = () => {
      const top = hv[0], lk = hk[--sz], lv = hv[sz];
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        if (l >= sz) break;
        const m = l + 1 < sz && hk[l + 1] < hk[l] ? l + 1 : l;
        if (hk[m] >= lk) break;
        hk[i] = hk[m]; hv[i] = hv[m]; i = m;
      }
      hk[i] = lk; hv[i] = lv;
      return top;
    };
    for (let k = 0; k < n; k++) if (seed[k]) { done[k] = 1; push(F[k], k); }
    while (sz) {
      const k = pop(), x = k % w, y = (k / w) | 0;
      order[no++] = k;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if ((!dx && !dy) || xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (done[j]) continue;
          done[j] = 1;
          if (F[j] <= F[k]) F[j] = F[k] + eps;
          push(F[j], j);
        }
    }
    F.order = order.subarray(0, no); // ascending pop order = a valid drainage (topological) order
    return F;
  }
  const latAt = (D, y) => D.phiC + (0.5 - (y + 0.5) / GH) * LAT_SPAN;
  const T0 = (phi) => { const a = Math.max(0, Math.abs(phi) - 12); return 27 - 0.32 * a - 0.002 * a * a; };
  const Rlat = (phi) => 4 + 0.36 * Math.max(0, Math.abs(phi) - 10);
  const ASPECT_K = [4.5, 3.5, 4.5, 6]; // °C per unit of (N·s − sinβ): winter sun is lower → stronger contrast
  function sunVec(phi, s) {
    const b = ((90 - phi + DECL[s]) * Math.PI) / 180;
    return [Math.cos(b), Math.sin(b)]; // horizontal component toward +y (south), vertical
  }

  /* ======================= STEP 1: uplift + hydraulic erosion ======================= */
  const TTYPES = ['island', 'coast', 'bay', 'archi', 'strait'];
  function uplift(seed, typeSel, mount) {
    const rng = Lab.RNG(seed), n = Lab.Noise(seed), n2 = Lab.Noise(seed + 101);
    const type = typeSel && typeSel !== 'random' ? typeSel : TTYPES[rng.int(0, TTYPES.length - 1)];
    const Hm = new Float32Array(N);
    const A = GW / GH, cx = A / 2 + rng.range(-0.08, 0.08), cy = 0.5 + rng.range(-0.05, 0.05);
    const ang = rng() * 6.2832, dx = Math.cos(ang), dy = Math.sin(ang);
    const px = -dy, py = dx;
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
        case 'island': { const a = ru / ex, b = rv / ey, d = Math.sqrt(a * a + b * b) + 0.28 * w; return 0.42 - d * d * 0.95; }
        case 'coast': return (s + 0.05 + 0.12 * w) * 1.5;
        case 'bay': {
          let g = (s + 0.12 + 0.1 * w) * 1.4;
          const q = -(s + 0.12) / pLen;
          if (q > 0 && q < 1.4) {
            const dt = (t - pOff - 0.06 * Math.sin(q * 4)) / pW;
            g = Math.max(g, 0.4 * (1 - dt * dt) - q * q * 0.32 + 0.05 * w);
          }
          const bs = s - 0.2, bt = t - bOff;
          g -= 0.95 * Math.exp(-(bs * bs) / (2 * 0.17 * 0.17) - (bt * bt) / (2 * 0.12 * 0.12));
          return g;
        }
        case 'archi': {
          let g = -0.3;
          for (const [ix, iy, r] of isl) { const d = Math.hypot(u - ix, v - iy) / r + 0.9 * w; g = Math.max(g, 0.45 * (1 - d * d)); }
          return g;
        }
        case 'strait': { const lineT = s + 0.06 * Math.sin(t * 7 + ang) + 0.05 * w; return Math.abs(lineT) * 3.4 - 0.05 + 0.05 * Math.abs(t); }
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
        Hm[y * GW + x] = base + rid * rid * (0.3 + 0.8 * mount) * smooth(0.06, 0.45, base) + rid * 0.1 * smooth(0, 0.2, base);
      }
    const LANDF = { island: 0.42, coast: 0.5, bay: 0.5, archi: 0.27, strait: 0.6 }[type];
    const sorted = Float32Array.from(Hm).sort();
    const thr = sorted[Math.floor(N * (1 - LANDF))], mx = sorted[N - 1], mn = sorted[0];
    for (let i = 0; i < N; i++) {
      const h = Hm[i] - thr;
      Hm[i] = h > 0 ? Math.pow(h / (mx - thr), 2.3 - 1.75 * mount) : h / (thr - mn);
    }
    if (type === 'archi') for (let i = 0; i < N; i++) if (Hm[i] > 0) Hm[i] *= 0.62;
    if (type === 'island' || type === 'archi')
      for (let y = 0; y < GH; y++)
        for (let x = 0; x < GW; x++) {
          const b = Math.min(x, y, GW - 1 - x, GH - 1 - y);
          if (b < 14) { const i = y * GW + x; Hm[i] = -0.35 + (Hm[i] + 0.35) * smooth(0, 14, b); }
        }
    return { H: Hm, type, rng };
  }

  // particle (droplet) hydraulic erosion: each droplet follows the gradient with inertia, erodes while its
  // sediment capacity (∝ slope · speed · water) exceeds its load and deposits where it slows → V-valleys, fans
  function erode(H, seed, mount) {
    const rng = Lab.RNG(seed ^ 0x2f6b1e3d);
    const drops = Math.round(42000 + 38000 * mount);
    const INERTIA = 0.06, CAP = 4, MINCAP = 0.004, DEP = 0.3, ERO = 0.32, EVAP = 0.02, GRAV = 4, LIFE = 34;
    const R = 2, bo = [], bw = [];
    let ws = 0;
    for (let y = -R; y <= R; y++)
      for (let x = -R; x <= R; x++) {
        const d = Math.hypot(x, y);
        if (d < R) { bo.push([x, y]); bw.push(R - d); ws += R - d; }
      }
    for (let k = 0; k < bw.length; k++) bw[k] /= ws;
    const hAt = (x, y) => {
      const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * GW + x0;
      return H[i] * (1 - fx) * (1 - fy) + H[i + 1] * fx * (1 - fy) + H[i + GW] * (1 - fx) * fy + H[i + GW + 1] * fx * fy;
    };
    for (let d = 0; d < drops; d++) {
      let x = 1 + rng() * (GW - 3), y = 1 + rng() * (GH - 3);
      if (hAt(x, y) < 0.015) continue;
      let dx = 0, dy = 0, sp = 1, water = 1, sed = 0;
      for (let life = 0; life < LIFE; life++) {
        const nx = x | 0, ny = y | 0, ci = ny * GW + nx, ox = x - nx, oy = y - ny;
        const h00 = H[ci], h10 = H[ci + 1], h01 = H[ci + GW], h11 = H[ci + GW + 1];
        const gx = (h10 - h00) * (1 - oy) + (h11 - h01) * oy, gy = (h01 - h00) * (1 - ox) + (h11 - h10) * ox;
        const h = h00 * (1 - ox) * (1 - oy) + h10 * ox * (1 - oy) + h01 * (1 - ox) * oy + h11 * ox * oy;
        dx = dx * INERTIA - gx * (1 - INERTIA);
        dy = dy * INERTIA - gy * (1 - INERTIA);
        const len = Math.hypot(dx, dy);
        if (len < 1e-10) break;
        dx /= len; dy /= len;
        x += dx; y += dy;
        if (x < 1 || y < 1 || x >= GW - 2 || y >= GH - 2) break;
        const nh = hAt(x, y), dh = nh - h;
        if (h <= 0) { // reached the sea: drop the whole load (coastal plains / deltas)
          const a = sed;
          H[ci] += a * (1 - ox) * (1 - oy); H[ci + 1] += a * ox * (1 - oy); H[ci + GW] += a * (1 - ox) * oy; H[ci + GW + 1] += a * ox * oy;
          break;
        }
        const cap = Math.max(-dh * sp * water * CAP, MINCAP);
        if (sed > cap || dh > 0) {
          const a = dh > 0 ? Math.min(dh, sed) : (sed - cap) * DEP;
          sed -= a;
          H[ci] += a * (1 - ox) * (1 - oy); H[ci + 1] += a * ox * (1 - oy); H[ci + GW] += a * (1 - ox) * oy; H[ci + GW + 1] += a * ox * oy;
        } else {
          const a = Math.min((cap - sed) * ERO, -dh);
          for (let k = 0; k < bo.length; k++) {
            const j = (ny + bo[k][1]) * GW + nx + bo[k][0];
            const e = Math.min(a * bw[k], Math.max(0, H[j] - 0.0015));
            H[j] -= e;
            sed += e;
          }
        }
        sp = Math.sqrt(Math.max(0, sp * sp - dh * GRAV * 60));
        water *= 1 - EVAP;
      }
    }
  }

  function gradients(D) {
    const H = D.H;
    D.GX = D.GX || new Float32Array(N); D.GY = D.GY || new Float32Array(N); D.SL = D.SL || new Float32Array(N);
    for (let y = 0; y < GH; y++)
      for (let x = 0; x < GW; x++) {
        const i = y * GW + x;
        const xl = H[y * GW + Math.max(0, x - 1)], xr = H[y * GW + Math.min(GW - 1, x + 1)];
        const yu = H[Math.max(0, y - 1) * GW + x], yd = H[Math.min(GH - 1, y + 1) * GW + x];
        D.GX[i] = (Math.max(0, xr) - Math.max(0, xl)) / 2;
        D.GY[i] = (Math.max(0, yd) - Math.max(0, yu)) / 2;
        D.SL[i] = Math.hypot(D.GX[i], D.GY[i]);
      }
  }

  /* ======================= STEP 2 + 3: heat budget, wind field, moisture & precipitation ======================= */
  function seasonalT(D, opt) {
    const { H, Dsea, GX, GY } = D;
    // 気温 slider → central latitude: 0 → 66°N (subarctic), 0.5 → 42°N (temperate), 1 → 8°N (tropics)
    D.phiC = opt.temp < 0.5 ? 66 - 48 * opt.temp : 42 - 68 * (opt.temp - 0.5);
    D.Ts = [0, 1, 2, 3].map(() => new Float32Array(N));
    D.Tann = new Float32Array(N);
    D.dT = new Float32Array(N);
    D.cont = new Float32Array(N);
    for (let y = 0; y < GH; y++) {
      const phi = latAt(D, y), t0 = T0(phi), rl = Rlat(phi);
      const sv = [0, 1, 2, 3].map((s) => sunVec(phi, s));
      for (let x = 0; x < GW; x++) {
        const i = y * GW + x;
        const c = 1 - Math.exp(-(Dsea[i] * CELL_KM) / 120); // continentality
        const z = Math.max(0, H[i]) * ZMAX;
        const R = rl * (0.55 + c); // annual range ΔT
        const tz = t0 - 0.0065 * z; // ICAO lapse rate 6.5 K/km
        const nx = -GX[i] * KZ, ny = -GY[i] * KZ, nn = 1 / Math.sqrt(nx * nx + ny * ny + 1);
        const ph = [-0.04 - 0.05 * (1 - c), 0.5, 0.04 + 0.05 * (1 - c), -0.5]; // maritime lag: autumn > spring
        let sum = 0;
        for (let s = 0; s < 4; s++) {
          const [cb, sb] = sv[s];
          const ins = (ny * cb + sb) * nn - sb; // N·ŝ − sinβ : 0 on flat ground, + sunny slope, − shaded slope
          const t = tz + R * ph[s] + ins * ASPECT_K[s];
          D.Ts[s][i] = t;
          sum += t;
        }
        D.Tann[i] = sum / 4;
        D.dT[i] = R;
        D.cont[i] = c;
      }
    }
  }

  function windAndRain(D, opt) {
    const rng = Lab.RNG(D.seed ^ 0x51ed2701), nz = Lab.Noise(D.seed + 909);
    const wetF = 0.45 + 1.1 * opt.wet;
    // coarse (3 km) copies of relief, land and temperature
    const hc = new Float32Array(CN), lc = new Float32Array(CN), tc = [0, 1, 2, 3].map(() => new Float32Array(CN));
    for (let cy = 0; cy < CH; cy++)
      for (let cx = 0; cx < CW; cx++) {
        let h = 0, l = 0, t0 = 0, t1 = 0, t2 = 0, t3 = 0;
        for (let q = 0; q < CF; q++)
          for (let p = 0; p < CF; p++) {
            const i = (cy * CF + q) * GW + cx * CF + p;
            h += Math.max(0, D.H[i]); l += D.land[i];
            t0 += D.Ts[0][i]; t1 += D.Ts[1][i]; t2 += D.Ts[2][i]; t3 += D.Ts[3][i];
          }
        const j = cy * CW + cx, k = 1 / (CF * CF);
        hc[j] = h * k; lc[j] = l * k;
        tc[0][j] = t0 * k; tc[1][j] = t1 * k; tc[2][j] = t2 * k; tc[3][j] = t3 * k;
      }
    const hs = blur(hc, CW, CH, 3, 2); // smoothed massif → blocking
    const lb = blur(lc, CW, CH, 10, 3); // large-scale land fraction → thermal (monsoon) contrast
    const hz = blur(hc, CW, CH, 1, 1);
    const dzx = new Float32Array(CN), dzy = new Float32Array(CN), lgx = new Float32Array(CN), lgy = new Float32Array(CN);
    const sc = ZMAX / (CF * CELL_KM * 1000);
    for (let y = 0; y < CH; y++)
      for (let x = 0; x < CW; x++) {
        const j = y * CW + x, xl = j - (x > 0 ? 1 : 0), xr = j + (x < CW - 1 ? 1 : 0), yu = j - (y > 0 ? CW : 0), yd = j + (y < CH - 1 ? CW : 0);
        dzx[j] = ((hz[xr] - hz[xl]) / Math.max(1, (xr - xl))) * sc;
        dzy[j] = ((hz[yd] - hz[yu]) / Math.max(1, (yd - yu) / CW)) * sc;
        lgx[j] = (lb[xr] - lb[xl]) / Math.max(1, xr - xl);
        lgy[j] = (lb[yd] - lb[yu]) / Math.max(1, (yd - yu) / CW);
      }
    D.wind = []; D.Ps = []; D.lowF = [];
    const psi = new Float32Array(CN), div = new Float32Array(CN), pr = new Float32Array(CN), pr2 = new Float32Array(CN);
    const MONS = [0.3, 1, -0.3, -1];
    for (let s = 0; s < 4; s++) {
      const u = new Float32Array(CN), v = new Float32Array(CN), low = new Float32Array(CN);
      const sys = [];
      const ns = rng.int(2, 4);
      for (let k = 0; k < ns; k++) sys.push({ x: rng.range(0.1, 0.9) * CW, y: rng.range(0.1, 0.9) * CH, R: rng.range(16, 34), V: rng.range(2.5, 5.5), sg: rng() < (s === 1 ? 0.45 : 0.6) ? 1 : -1 });
      for (let y = 0; y < CH; y++)
        for (let x = 0; x < CW; x++) psi[y * CW + x] = nz.fbm(x / 34 + s * 7.3, y / 34 - s * 3.1, 3);
      for (let y = 0; y < CH; y++) {
        const pe = latAt(D, y * CF + 1) - 6 * BELT[s];
        const wTr = smooth(31, 25, pe), wWe = smooth(29, 37, pe) * smooth(67, 60, pe), wPo = smooth(60, 67, pe);
        const we = 6 * (s === 3 ? 1.3 : s === 1 ? 0.75 : 1);
        for (let x = 0; x < CW; x++) {
          const j = y * CW + x;
          let uu = -5 * wTr + we * wWe - 4 * wPo, vv = 2.2 * wTr - 2 * wWe + 1.6 * wPo;
          for (const P of sys) {
            const dx = x - P.x, dy = y - P.y, r2 = (dx * dx + dy * dy) / (P.R * P.R);
            const f = (P.V * Math.exp(0.5 * (1 - r2))) / P.R;
            // NH: lows turn counter-clockwise (screen y points south), highs clockwise
            uu += P.sg * dy * f; vv -= P.sg * dx * f;
            low[j] += P.sg * Math.exp(-r2);
          }
          const xl = x > 0 ? j - 1 : j, xr = x < CW - 1 ? j + 1 : j, yu = y > 0 ? j - CW : j, yd = y < CH - 1 ? j + CW : j;
          uu += (psi[yd] - psi[yu]) * 32; vv -= (psi[xr] - psi[xl]) * 32; // curl noise: small eddies
          const perm = 1 - 0.8 * smooth(0.08, 0.45, hs[j]); // high massifs block the flow
          u[j] = uu * perm; v[j] = vv * perm;
        }
      }
      // Helmholtz projection (Jacobi): remove the divergence the blocking created → air detours around relief
      for (let y = 1; y < CH - 1; y++)
        for (let x = 1; x < CW - 1; x++) { const j = y * CW + x; div[j] = 0.5 * (u[j + 1] - u[j - 1] + v[j + CW] - v[j - CW]); }
      pr.fill(0); pr2.fill(0);
      let a = pr, b = pr2;
      for (let it = 0; it < 90; it++) {
        for (let y = 1; y < CH - 1; y++)
          for (let x = 1; x < CW - 1; x++) { const j = y * CW + x; b[j] = (a[j - 1] + a[j + 1] + a[j - CW] + a[j + CW] - div[j]) * 0.25; }
        const t = a; a = b; b = t;
      }
      for (let y = 1; y < CH - 1; y++)
        for (let x = 1; x < CW - 1; x++) { const j = y * CW + x; u[j] -= 0.5 * (a[j + 1] - a[j - 1]); v[j] -= 0.5 * (a[j + CW] - a[j - CW]); }
      // monsoon (thermal low over land in summer, outflow in winter), surface roughness, ridge-top speed-up
      for (let j = 0; j < CN; j++) {
        u[j] += lgx[j] * 220 * MONS[s];
        v[j] += lgy[j] * 220 * MONS[s];
        const f = (1 - 0.32 * lc[j]) * (1 + 0.4 * smooth(0.25, 0.7, hc[j]));
        u[j] *= f; v[j] *= f;
      }
      D.wind.push({ u, v });
      D.lowF.push(low);

      // ---- moisture transport (semi-Lagrangian) → precipitation.
      // The wind is steady within a season, so back-trace positions and per-cell coefficients are precomputed.
      const msat = new Float32Array(CN);
      for (let j = 0; j < CN; j++) msat[j] = esat(tc[s][j]) * 0.1;
      let maxSp = 0.5;
      for (let j = 0; j < CN; j++) maxSp = Math.max(maxSp, Math.sqrt(u[j] * u[j] + v[j] * v[j]));
      const dt = 0.9 / maxSp;
      const bi0 = new Int32Array(CN), bfx = new Float32Array(CN), bfy = new Float32Array(CN), bin = new Float32Array(CN);
      const cKm = new Float32Array(CN), cKb = new Float32Array(CN), cKo = new Float32Array(CN), cEv = new Float32Array(CN), cEt = new Float32Array(CN);
      for (let y = 0; y < CH; y++) {
        const pe = latAt(D, y * CF + 1) - 6 * BELT[s];
        // planetary belts: subtropical-high subsidence (dry), mid-latitude storm track, ITCZ convection
        const belt = 1 - 0.78 * smooth(17, 25, pe) * smooth(38, 31, pe) + 0.55 * smooth(38, 46, pe) * smooth(66, 56, pe) * (s === 3 ? 1.4 : s === 1 ? 0.6 : 1) + 1.3 * smooth(15, 6, pe);
        for (let x = 0; x < CW; x++) {
          const j = y * CW + x, uu = u[j], vv = v[j];
          const bx = x - uu * dt, by = y - vv * dt;
          if (bx < 0 || by < 0 || bx > CW - 1.001 || by > CH - 1.001) {
            bi0[j] = -1;
            const e = clamp(Math.round(by), 0, CH - 1) * CW + clamp(Math.round(bx), 0, CW - 1);
            bin[j] = msat[e] * (lc[e] > 0.5 ? 0.55 : 0.8) * wetF; // air entering from beyond the map edge
          } else {
            const x0 = bx | 0, y0 = by | 0;
            bi0[j] = y0 * CW + x0; bfx[j] = bx - x0; bfy[j] = by - y0;
          }
          const km = Math.sqrt(uu * uu + vv * vv) * dt * CF * CELL_KM;
          cKm[j] = km;
          const lift = uu * dzx[j] + vv * dzy[j]; // m/s of forced ascent
          let kb = 0.0042 * belt * (1 + 0.6 * clamp(low[j], -1, 1));
          if (lift < 0) kb *= Math.max(0.22, 1 + lift * 4); // descending (foehn) air dries out → rain shadow
          cKb[j] = kb * km;
          cKo[j] = (0.07 * Math.max(0, lift) + 0.006 * smooth(20, 28, tc[s][j]) * (lift < 0 ? 0.3 : 1)) * km; // orographic + convective
          cEv[j] = lc[j] < 0.5 ? km / (km + 25) : -(km / (km + 160)); // + open-water evaporation / − land recycling
          cEt[j] = (lc[j] < 0.5 ? 0.85 : 0.58) * wetF * msat[j];
        }
      }
      let M = new Float32Array(CN), M2 = new Float32Array(CN);
      for (let j = 0; j < CN; j++) M[j] = msat[j] * 0.6 * wetF;
      const Pacc = new Float32Array(CN);
      const STEPS = 200, AVG = 30;
      for (let st = 0; st < STEPS; st++) {
        const rec = st >= STEPS - AVG;
        for (let j = 0; j < CN; j++) {
          const i0 = bi0[j];
          let m;
          if (i0 < 0) m = bin[j];
          else {
            const fx = bfx[j], a = M[i0] + (M[i0 + 1] - M[i0]) * fx, b = M[i0 + CW] + (M[i0 + CW + 1] - M[i0 + CW]) * fx;
            m = a + (b - a) * bfy[j];
          }
          const ev = cEv[j], tg = cEt[j];
          if (ev > 0) m += (tg - m) * ev;
          else if (m < tg) m -= (tg - m) * ev;
          const ms = msat[j], rh = m / ms;
          const t = clamp((rh - 0.2) / 0.6, 0, 1), sr = t * t * (3 - 2 * t);
          const x2 = cKb[j] * sr + cKo[j] * (0.35 + 0.65 * sr);
          let rem = m * (x2 / (1 + x2));
          if (m - rem > ms) rem += (m - rem - ms) * 0.6; // supersaturation condenses
          M2[j] = m - rem;
          if (rec) Pacc[j] += rem / dt;
        }
        const t = M; M = M2; M2 = t;
      }
      // hydrometeors drift ~5–10 km downwind of where they formed: soften the field (spill-over past crests)
      const Pd = blur(Pacc, CW, CH, 1, 2);
      for (let j = 0; j < CN; j++) Pacc[j] = Pd[j];
      // seasonal total (mm per season) on the base grid + sub-grid windward correction
      const CAL = 2600 / AVG;
      const Pb = new Float32Array(N);
      for (let y = 0; y < GH; y++)
        for (let x = 0; x < GW; x++) {
          const fx = (x + 0.5) / CF - 0.5, fy = (y + 0.5) / CF - 0.5, i = y * GW + x;
          const p = samp(Pacc, CW, CH, fx, fy) * CAL;
          const wu = samp(u, CW, CH, fx, fy), wv = samp(v, CW, CH, fx, fy);
          const dl = (wu * D.GX[i] + wv * D.GY[i]) * KZ - (wu * samp(dzx, CW, CH, fx, fy) + wv * samp(dzy, CW, CH, fx, fy));
          Pb[i] = p * clamp(1 + dl * 1.6, 0.45, 2.2);
        }
      D.Ps.push(Pb);
    }
    D.Pann = new Float32Array(N);
    for (let i = 0; i < N; i++) D.Pann[i] = D.Ps[0][i] + D.Ps[1][i] + D.Ps[2][i] + D.Ps[3][i];
    D.windAnn = { u: new Float32Array(CN), v: new Float32Array(CN) };
    for (let j = 0; j < CN; j++)
      for (let s = 0; s < 4; s++) { D.windAnn.u[j] += D.wind[s].u[j] / 4; D.windAnn.v[j] += D.wind[s].v[j] / 4; }
    D.dzx = dzx; D.dzy = dzy;
  }

  // Holdridge: PET (mm/yr) = 58.93 × biotemperature; per season a quarter of it
  const petS = (T) => (58.93 * clamp(T, 0, 30)) / 4;

  /* ======================= STEP 4: precipitation-fed hydrology ======================= */
  function hydrology(D) {
    const { H, rng } = D;
    const nb8 = [1, -1, GW, -GW, GW + 1, GW - 1, -GW + 1, -GW - 1];
    const inb = (i, j) => j >= 0 && j < N && Math.abs((j % GW) - (i % GW)) <= 1;
    let land = D.land;
    // runoff Q = P − AET (Turc–Pike), AET = P / √(1 + (P/PET)²)
    const Q = new Float32Array(N), PET = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      let pet = 0;
      for (let s = 0; s < 4; s++) pet += petS(D.Ts[s][i]);
      PET[i] = pet;
      const P = D.Pann[i];
      Q[i] = pet < 1 ? P : P - P / Math.sqrt(1 + (P / pet) * (P / pet));
    }
    D.PET = PET; D.Q = Q;
    // priority-flood: fill depressions (deep, wide ones become lakes)
    const F = new Float32Array(N), done = new Uint8Array(N), heap = Lab.Heap();
    for (let i = 0; i < N; i++) if (!land[i]) { F[i] = H[i]; done[i] = 1; }
    for (let i = 0; i < N; i++) {
      if (!land[i]) continue;
      const x = i % GW, y = (i / GW) | 0;
      const edge = x === 0 || y === 0 || x === GW - 1 || y === GH - 1;
      if (edge || !land[i - 1] || !land[i + 1] || !land[i - GW] || !land[i + GW]) { F[i] = H[i]; done[i] = 1; heap.push(F[i], i); }
    }
    while (heap.size) {
      const i = heap.pop();
      for (const o of nb8) {
        const j = i + o;
        if (!inb(i, j) || done[j]) continue;
        done[j] = 1;
        F[j] = Math.max(H[j], F[i] + 1e-6);
        heap.push(F[j], j);
      }
    }
    const lake = new Uint8Array(N);
    {
      const cand = new Uint8Array(N);
      for (let i = 0; i < N; i++) if (land[i] && F[i] - H[i] > 0.012) cand[i] = 1;
      const seen = new Uint8Array(N), comps = [];
      for (let i = 0; i < N; i++) {
        if (!cand[i] || seen[i]) continue;
        const comp = [i];
        seen[i] = 1;
        for (let h = 0; h < comp.length; h++)
          for (const o of nb8) { const j = comp[h] + o; if (inb(comp[h], j) && cand[j] && !seen[j]) { seen[j] = 1; comp.push(j); } }
        if (comp.length >= 14) comps.push(comp);
      }
      comps.sort((a, b) => b.length - a.length);
      for (const comp of comps.slice(0, 6)) {
        // endorheic basins in arid climates evaporate down to salt pans
        let p = 0, e = 0;
        for (const j of comp) { p += D.Pann[j]; e += PET[j]; }
        const salt = p / Math.max(1, e) < 0.3;
        for (const j of comp) lake[j] = salt ? 2 : 1;
      }
    }
    const down = new Int32Array(N).fill(-1);
    const landIdx = [];
    for (let i = 0; i < N; i++) {
      if (!land[i]) continue;
      landIdx.push(i);
      let bv = F[i], best = -1;
      for (const o of nb8) {
        const j = i + o;
        if (!inb(i, j)) continue;
        const v = F[j] + (o === 1 || o === -1 || o === GW || o === -GW ? 0 : 2e-7);
        if (v < bv) { bv = v; best = j; }
      }
      down[i] = best;
    }
    let fmax = 0;
    for (const i of landIdx) fmax = Math.max(fmax, F[i]);
    const ord = orderDesc(F, landIdx, 0, fmax + 1e-6);
    // flow accumulation (m³/s): each 1 km² cell contributes its runoff Q (mm/yr)
    const acc = new Float32Array(N), QS = 1e3 / 3.156e7;
    for (const i of ord) {
      acc[i] += Q[i] * QS;
      const j = down[i];
      if (j >= 0 && land[j]) acc[j] += acc[i];
    }
    const accs = Float32Array.from(ord, (i) => acc[i]).sort();
    const Fth = clamp(accs[Math.floor(accs.length * 0.99)] || 1, 0.4, 2.6);
    D.Fth = Fth;
    const RV = new Float32Array(N);
    for (const i of ord) if (acc[i] >= Fth) RV[i] = acc[i] / Fth;
    // fluvial incision: rivers deepen their beds, banks are softened
    for (const i of ord) {
      if (!RV[i] || lake[i]) continue;
      const dep = 0.006 + 0.018 * Math.min(1, Math.log(1 + RV[i]) / 2.6);
      const x = i % GW, y = (i / GW) | 0;
      for (let r = -2; r <= 2; r++)
        for (let q = -2; q <= 2; q++) {
          const xx = x + q, yy = y + r;
          if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue;
          const j = yy * GW + xx;
          if (!land[j] || lake[j]) continue;
          const f = Math.exp(-(q * q + r * r) / 2.2);
          H[j] = Math.max(0.002, Math.min(H[j], H[j] - dep * f));
        }
    }
    for (let i = 0; i < N; i++) if (lake[i]) H[i] = -0.02;
    const ocean = new Uint8Array(N);
    for (let i = 0; i < N; i++) ocean[i] = H[i] <= 0 && !lake[i] ? 1 : 0;
    land = new Uint8Array(N);
    for (let i = 0; i < N; i++) land[i] = H[i] > 0 ? 1 : 0;
    D.land = land;
    // river polylines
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
    gradients(D);
    const n3 = Lab.Noise(D.seed + 202);
    const meander = (x, y) => {
      const a = (1 - smooth(0.004, 0.016, samp(D.SL, GW, GH, x, y))) * 1.5;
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
    // deltas + floodplain wetlands at the larger river mouths on low ground
    const WET = new Float32Array(N);
    mouths.sort((a, b) => b.f - a.f);
    for (const m of mouths.slice(0, 4)) {
      if (m.f < 4 || H[m.i] > 0.06) continue;
      const seg = m.seg, nP = seg.length;
      const bi = Math.max(0, nP - 1 - rng.int(7, 12));
      const [bx, by] = seg[bi], [ex2, ey2] = seg[nP - 1];
      const base = Math.atan2(ey2 - by, ex2 - bx), L = Math.hypot(ex2 - bx, ey2 - by);
      for (const sgn of [-1, 1]) {
        let a = base + sgn * rng.range(0.4, 0.8), x = bx, y = by;
        const br = [[x, y]];
        for (let g = 0; g < 60; g++) {
          a += rng.range(-0.15, 0.15) - sgn * 0.02;
          x += Math.cos(a) * 0.8; y += Math.sin(a) * 0.8;
          br.push([x, y]);
          const xi = Math.round(x), yi = Math.round(y);
          if (xi < 0 || yi < 0 || xi >= GW || yi >= GH || H[yi * GW + xi] <= 0 || g > L * 2.2) break;
        }
        if (br.length > 3) rivers.push(Lab.chaikin(br, 2).map((p) => [p[0], p[1], m.f * 0.3]));
      }
      const R = 9;
      for (let r = -R; r <= R; r++)
        for (let q = -R; q <= R; q++) {
          const xx = Math.round(ex2 + (bx - ex2) * 0.4) + q, yy = Math.round(ey2 + (by - ey2) * 0.4) + r;
          if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue;
          const j = yy * GW + xx;
          if (!land[j] || H[j] > 0.08) continue;
          WET[j] = Math.max(WET[j], Math.exp(-(q * q + r * r) / (R * R * 0.5)) * (1 - H[j] / 0.08));
        }
    }
    {
      const lk = new Uint8Array(N);
      for (let i = 0; i < N; i++) lk[i] = lake[i] === 1 ? 1 : 0;
      const LKD = Lab.distField(lk, GW, GH);
      for (let i = 0; i < N; i++) if (land[i] && LKD[i] < 4 && H[i] < 0.12) WET[i] = Math.max(WET[i], (1 - LKD[i] / 4) * 0.7);
    }
    D.acc = acc; D.RV = RV; D.lake = lake; D.rivers = rivers; D.WET = WET; D.mouths = mouths; D.confl = confl;
    D.lakeF = new Float32Array(N);
    D.saltF = new Float32Array(N);
    for (let i = 0; i < N; i++) { D.lakeF[i] = lake[i] ? 1 : 0; D.saltF[i] = lake[i] === 2 ? 1 : 0; }
    // soften the binary masks a little so shores interpolate smoothly when rendered / upsampled
    D.lakeF = blur(D.lakeF, GW, GH, 1, 1);
    D.saltF = blur(D.saltF, GW, GH, 1, 1);
    for (let i = 0; i < N; i++) if (lake[i]) D.lakeF[i] = Math.max(D.lakeF[i], 0.55);
    D.RVm = blur(Float32Array.from(RV, (r) => (r > 0 ? 1 : 0)), GW, GH, 1, 1);
    // ---- soil moisture S (mm/yr equivalent): seepage from rivers & lakes spreads into the banks
    const src = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      if (RV[i]) src[i] = 260 + 340 * Math.min(1, Math.log(1 + RV[i]) / 2.2);
      if (lake[i] === 1) src[i] = 520;
      else if (lake[i] === 2) src[i] = 160;
      src[i] = Math.max(src[i], WET[i] * 500);
    }
    const sb = blur(src, GW, GH, 3, 2), sw = blur(src, GW, GH, 1, 1);
    D.S = new Float32Array(N);
    for (let i = 0; i < N; i++) D.S[i] = land[i] ? Math.max(sb[i] * 2.4, sw[i] * 0.9) : 0;
  }

  /* ======================= STEP 5 + 6: aridity index & biome memberships ======================= */
  // continuous memberships; w gets NB weights summing to 1 (land only)
  function memberships(w, Tann, Tw, Tc, dT, AI, slp, wetness) {
    w.fill(0);
    const ice = Math.max(smooth(1.5, -1.5, Tw), smooth(-7, -11, Tann));
    let rem = 1 - ice;
    const rock = smooth(17, 30, slp) * rem;
    rem -= rock;
    const wet = wetness * rem;
    rem -= wet;
    const cold = smooth(11.5, 8.5, Tw); // treeline ≈ 10 °C warmest-season isotherm
    const tundra = rem * cold;
    rem -= tundra;
    const arid = smooth(0.24, 0.12, AI), humid = smooth(0.5, 0.75, AI), semi = (1 - arid) * (1 - humid);
    const trop = smooth(13, 17, Tc);
    const desert = rem * arid;
    const grassAll = rem * semi;
    let forest = rem * humid;
    const rain = forest * trop * smooth(0.95, 1.35, AI);
    const savW = forest * trop - rain; // tropical but seasonally dry → wooded savanna
    forest -= rain + savW;
    // boreal: cold mean, or very cold continental winters (large ΔT)
    const boreal = Math.max(smooth(6, 2, Tann), smooth(-2, -9, Tc) * smooth(12, 22, dT));
    w[B.ICE] = ice; w[B.ROCK] = rock; w[B.WETLAND] = wet; w[B.TUNDRA] = tundra; w[B.DESERT] = desert;
    w[B.SAVANNA] = grassAll * trop + savW;
    w[B.GRASS] = grassAll * (1 - trop);
    w[B.RAINFOREST] = rain;
    w[B.TAIGA] = forest * boreal;
    w[B.TEMPERATE] = forest * (1 - boreal);
    return w;
  }
  const wetnessOf = (S, WET, slp, z, AI) => Math.max(WET * 0.9, smooth(420, 820, S) * smooth(3, 1, slp) * smooth(500, 120, z), smooth(2.6, 4.5, AI) * smooth(2, 0.6, slp) * 0.8);
  const slopeDeg = (gx, gy) => (Math.atan(Math.hypot(gx, gy) * KZ) * 180) / Math.PI;

  // annual AI + dominant biome for any field set (base or detail)
  function classify(FS) {
    const n = FS.w * FS.h, w = new Float32Array(NB);
    FS.AI = new Float32Array(n);
    FS.PET = new Float32Array(n);
    FS.bio = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const t0 = FS.Ts[0][i], t1 = FS.Ts[1][i], t2 = FS.Ts[2][i], t3 = FS.Ts[3][i];
      const pet = petS(t0) + petS(t1) + petS(t2) + petS(t3);
      FS.PET[i] = pet;
      const ai = (FS.Pann[i] + FS.S[i]) / Math.max(pet, 1);
      FS.AI[i] = ai;
      if (FS.H[i] <= 0) { FS.bio[i] = FS.lake[i] > 0.5 ? B.LAKE : B.OCEAN; continue; }
      const tw = Math.max(t0, t1, t2, t3), tc = Math.min(t0, t1, t2, t3), ta = (t0 + t1 + t2 + t3) / 4;
      const slp = slopeDeg(FS.GX[i], FS.GY[i]);
      memberships(w, ta, tw, tc, tw - tc, ai, slp, wetnessOf(FS.S[i], FS.WET[i], slp, FS.H[i] * ZMAX, ai));
      let bi = 0, bv = -1;
      for (let k = 2; k < NB; k++) if (w[k] > bv) { bv = w[k]; bi = k; }
      FS.bio[i] = bi;
    }
  }

  /* seasonal appearance: per cell colour + texture weights (stride 10):
     r g b | forest canopy | desert | rock | snow | wet pools | autumn variegation | frozen water */
  const STRIDE = 10;
  const PAL = {
    ice: [224, 230, 238], rock: [124, 114, 104], desert: [196, 170, 126], rain: [36, 70, 38],
    taiga: [[44, 62, 48], [38, 62, 42], [42, 60, 46], [48, 60, 54]],
    tFresh: [116, 150, 76], tDeep: [56, 88, 44], tAut: [160, 104, 46], tBare: [104, 94, 80],
    gGreen: [118, 146, 72], gDry: [170, 154, 106], gDorm: [138, 126, 98],
    sGreen: [124, 134, 72], sDry: [180, 158, 108],
    tuGreen: [116, 126, 86], tuAut: [150, 108, 76], tuDorm: [122, 114, 98],
    wGreen: [78, 108, 62], wBrown: [118, 104, 72], wFrozen: [150, 150, 140],
  };
  const mixc = (o, a, b, t) => { o[0] = a[0] + (b[0] - a[0]) * t; o[1] = a[1] + (b[1] - a[1]) * t; o[2] = a[2] + (b[2] - a[2]) * t; return o; };
  function appearance(FS, si) {
    const n = FS.w * FS.h, out = new Float32Array(n * STRIDE), w = new Float32Array(NB);
    const c = [0, 0, 0], tmp = [0, 0, 0], acc = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const one = (s, i, ta, tw, tc, ai, slp, wetn) => {
      // colour of one season s at cell i → acc (rgb + au)
      const T = FS.Ts[s][i], P = FS.Ps[s][i];
      const ais = (P + FS.S[i] / 4) / Math.max(petS(T), 0.5);
      const grow = smooth(2, 10, T) * smooth(0.25, 0.85, ais);
      let r = 0, g = 0, b = 0, au = 0;
      const add = (col, k) => { r += col[0] * k; g += col[1] * k; b += col[2] * k; };
      if (w[B.ICE]) add(PAL.ice, w[B.ICE]);
      if (w[B.ROCK]) add(PAL.rock, w[B.ROCK]);
      if (w[B.DESERT]) add(PAL.desert, w[B.DESERT]);
      if (w[B.RAINFOREST]) add(PAL.rain, w[B.RAINFOREST]);
      if (w[B.TAIGA]) add(PAL.taiga[s], w[B.TAIGA]);
      if (w[B.TEMPERATE]) {
        let col;
        if (s === 0) col = mixc(tmp, PAL.tBare, PAL.tFresh, smooth(5, 11, T));
        else if (s === 1) col = PAL.tDeep;
        else if (s === 2) { const sen = smooth(19, 10, T); col = mixc(tmp, PAL.tDeep, PAL.tAut, sen); au = sen * w[B.TEMPERATE]; }
        else col = mixc(tmp, PAL.tBare, PAL.tDeep, smooth(9, 14, T));
        add(col, w[B.TEMPERATE]);
      }
      if (w[B.GRASS]) add(T < 1 ? PAL.gDorm : mixc(tmp, PAL.gDry, PAL.gGreen, grow), w[B.GRASS]);
      if (w[B.SAVANNA]) add(mixc(tmp, PAL.sDry, PAL.sGreen, smooth(0.25, 0.9, ais)), w[B.SAVANNA]);
      if (w[B.TUNDRA]) add(T > 3 ? (s === 2 ? PAL.tuAut : PAL.tuGreen) : PAL.tuDorm, w[B.TUNDRA]);
      if (w[B.WETLAND]) add(T < -1 ? PAL.wFrozen : mixc(tmp, PAL.wBrown, PAL.wGreen, grow), w[B.WETLAND]);
      const snow = Math.max(w[B.ICE], smooth(0.5, -2.5, T) * smooth(3, 18, P));
      acc[0] += r; acc[1] += g; acc[2] += b; acc[8] += au;
      return snow;
    };
    for (let i = 0; i < n; i++) {
      const o = i * STRIDE;
      const t0 = FS.Ts[0][i], t1 = FS.Ts[1][i], t2 = FS.Ts[2][i], t3 = FS.Ts[3][i];
      const tw = Math.max(t0, t1, t2, t3), tc = Math.min(t0, t1, t2, t3), ta = (t0 + t1 + t2 + t3) / 4;
      const Tsel = si < 4 ? FS.Ts[si][i] : ta;
      if (FS.H[i] <= 0) {
        out[o + 9] = FS.lake[i] > 0.5 ? smooth(0, -3, Tsel) : smooth(-5, -9, Tsel); // lake / sea ice
        if (si === 4) out[o + 9] = FS.lake[i] > 0.5 ? smooth(-2, -6, ta) : smooth(-6, -10, ta);
        continue;
      }
      const slp = slopeDeg(FS.GX[i], FS.GY[i]);
      const ai = FS.AI[i];
      const wetn = wetnessOf(FS.S[i], FS.WET[i], slp, FS.H[i] * ZMAX, ai);
      memberships(w, ta, tw, tc, tw - tc, ai, slp, wetn);
      acc.fill(0);
      let snow;
      if (si < 4) snow = one(si, i, ta, tw, tc, ai, slp, wetn);
      else {
        for (let s = 0; s < 4; s++) one(s, i, ta, tw, tc, ai, slp, wetn);
        acc[0] /= 4; acc[1] /= 4; acc[2] /= 4; acc[8] = 0;
        snow = Math.max(w[B.ICE], smooth(2, -1, tw)); // perennial snow only
      }
      out[o] = acc[0]; out[o + 1] = acc[1]; out[o + 2] = acc[2];
      out[o + 3] = w[B.TAIGA] + w[B.TEMPERATE] * (si === 3 ? 0.55 : 1) + w[B.RAINFOREST] + w[B.SAVANNA] * 0.3;
      out[o + 4] = w[B.DESERT] + w[B.SAVANNA] * 0.25;
      out[o + 5] = w[B.ROCK] + w[B.TUNDRA] * 0.25;
      out[o + 6] = snow;
      out[o + 7] = w[B.WETLAND];
      out[o + 8] = acc[8];
    }
    return out;
  }

  /* ======================= settlements, roads, sea routes, names ======================= */
  function nameGen(rng) {
    const A = ['ar', 'bel', 'cor', 'dun', 'el', 'fen', 'gal', 'hal', 'is', 'kar', 'lor', 'mar', 'nor', 'os', 'per', 'quel', 'ros', 'sal', 'tor', 'ul', 'ven', 'wyn', 'yr', 'zan', 'tha', 'mir', 'ser', 'cal', 'dor', 'ves'];
    const Bv = ['a', 'e', 'i', 'o', 'an', 'en', 'ar', 'or', 'il', 'un', 'as'];
    const E = ['ia', 'ova', 'heim', 'port', 'mouth', 'ford', 'burg', 'is', 'ar', 'enne', 'ica', 'ona', 'um', 'avia'];
    const cap = (s) => s[0].toUpperCase() + s.slice(1);
    const word = () => cap(rng.pick(A) + (rng.chance(0.5) ? rng.pick(Bv) : '') + rng.pick(E));
    return {
      town: word,
      peak: () => 'Mt. ' + cap(rng.pick(A) + rng.pick(['on', 'ar', 'eth', 'ir', 'ul'])),
      island: () => word().toUpperCase(),
      sea: () => rng.pick(['MARE ', 'OCEANVS ', 'SINVS ', 'MARE ']) + (rng.pick(A) + rng.pick(['icum', 'anum', 'ivm', 'eum'])).toUpperCase(),
    };
  }
  function settle(D) {
    const { H, land, RV, lake, SL, rng } = D;
    const sea = new Uint8Array(N);
    for (let i = 0; i < N; i++) sea[i] = land[i] || lake[i] ? 0 : 1;
    D.WD = Lab.distField(land, GW, GH);
    D.LD = Lab.distField(sea, GW, GH);
    const LD = D.LD, WD = D.WD;
    const names = nameGen(rng);
    const feats = [];
    for (const m of D.mouths) feats.push([m.i, 3 + Math.min(m.f, 20) * 0.08]);
    for (const i of D.confl) feats.push([i, 2.2 + Math.min(RV[i], 20) * 0.06]);
    for (let t = 0; t < 2500; t++) {
      const i = rng.int(0, N - 1);
      if (!land[i] || LD[i] > 2) continue;
      const x = i % GW, y = (i / GW) | 0;
      let lc = 0, tot = 0;
      for (let r = -9; r <= 9; r += 3)
        for (let q = -9; q <= 9; q += 3) { lc += land[clamp(y + r, 0, GH - 1) * GW + clamp(x + q, 0, GW - 1)]; tot++; }
      if (lc / tot > 0.6) feats.push([i, 1.4 + (lc / tot - 0.6) * 5]);
    }
    // habitable: low, gentle, not frozen / barren unless water is at hand
    const good = (j) => land[j] && H[j] < 0.26 && SL[j] < 0.012 && !RV[j] && !lake[j] && D.bio[j] !== B.ICE && D.bio[j] !== B.ROCK && (D.AI[j] > 0.25 || D.S[j] > 150);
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
          const sc = SL[j] * 60 + H[j] * 2 + Math.hypot(q, r) * 0.08 - (D.bio[j] === B.TUNDRA ? -0.6 : 0);
          if (sc < bs) { bs = sc; best = j; }
        }
      if (best >= 0) cand.push([w - bs * 0.5 + rng() * 0.3, best]);
    }
    for (let t = 0; t < 1500; t++) {
      const j = rng.int(0, N - 1);
      if (good(j) && LD[j] < 6) cand.push([0.5 + rng() * 0.3 - SL[j] * 30, j]);
    }
    cand.sort((a, b) => b[0] - a[0]);
    const cities = [];
    for (const [, i] of cand) {
      const x = i % GW, y = (i / GW) | 0;
      if (cities.every((c) => Math.hypot(c.x - x, c.y - y) > 34)) {
        cities.push({ x, y, i, name: names.town(), size: cities.length === 0 ? 1.6 : rng.range(0.7, 1.2), port: LD[i] < 5, ang: rng() * Math.PI, cap: cities.length === 0 });
        if (cities.length >= 7) break;
      }
    }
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
    const RW = GW / 2, RH = GH / 2;
    const coarseCost = (j) => {
      const i = ((j / RW) | 0) * 2 * GW + (j % RW) * 2;
      if (!land[i]) return Infinity;
      return 1 + SL[i] * 400 + Math.max(0, H[i]) * 6;
    };
    const roads = [], connected = [0];
    for (let a = 1; a < cities.length; a++) {
      let best = -1, bd = 1e9;
      for (const b of connected) { const d = Math.hypot(cities[a].x - cities[b].x, cities[a].y - cities[b].y); if (d < bd) { bd = d; best = b; } }
      const ci = (c) => ((c.y / 2) | 0) * RW + ((c.x / 2) | 0);
      const p = Lab.astar(RW, RH, coarseCost, ci(cities[a]), ci(cities[best]));
      if (p) roads.push(Lab.chaikin(p.map((j) => [(j % RW) * 2 + 0.5, ((j / RW) | 0) * 2 + 0.5]), 2));
      connected.push(a);
    }
    const seaCost = (j) => {
      const i = ((j / RW) | 0) * 2 * GW + (j % RW) * 2;
      if (land[i]) return Infinity;
      return 1 + (WD[i] < 4 ? 3 : 0);
    };
    const routes = [], ports = cities.filter((c) => c.port);
    const seaNear = (c) => {
      let best = -1, bd = 1e9;
      for (let r = -8; r <= 8; r++)
        for (let q = -8; q <= 8; q++) {
          const j = clamp(((c.y / 2) | 0) + r, 0, RH - 1) * RW + clamp(((c.x / 2) | 0) + q, 0, RW - 1);
          if (seaCost(j) < Infinity && q * q + r * r < bd) { bd = q * q + r * r; best = j; }
        }
      return best;
    };
    for (let a = 0; a < ports.length; a++) {
      const s = seaNear(ports[a]);
      if (s < 0) continue;
      const targets = [];
      if (a + 1 < ports.length) targets.push(seaNear(ports[a + 1]));
      if (a < 2) {
        const ex = rng.chance(0.5) ? rng.int(2, RW - 3) : rng.pick([1, RW - 2]);
        const ey = ex === 1 || ex === RW - 2 ? rng.int(2, RH - 3) : rng.pick([1, RH - 2]);
        targets.push(ey * RW + ex);
      }
      for (const g of targets) {
        if (g < 0 || seaCost(g) === Infinity) continue;
        const p = Lab.astar(RW, RH, seaCost, s, g);
        if (p && p.length > 6) routes.push(Lab.chaikin(p.map((j) => [(j % RW) * 2 + 0.5, ((j / RW) | 0) * 2 + 0.5]), 3));
      }
    }
    Object.assign(D, { cities, roads, routes, names, U, CI });
    // initial place names: settlements, highest summits, the land mass, open seas
    const places = cities.map((c) => ({ x: c.x, y: c.y, name: c.name, kind: c.cap ? 'capital' : 'town' }));
    const peaks = [];
    for (let y = 8; y < GH - 8; y += 2)
      for (let x = 8; x < GW - 8; x += 2) {
        const h = H[y * GW + x];
        if (h < 0.45) continue;
        let top = true;
        for (let q = -6; q <= 6 && top; q += 2) for (let p = -6; p <= 6; p += 2) if (H[(y + q) * GW + x + p] > h) { top = false; break; }
        if (top && peaks.every((p) => Math.hypot(p[0] - x, p[1] - y) > 40)) peaks.push([x, y, h]);
      }
    peaks.sort((a, b) => b[2] - a[2]);
    for (const [x, y] of peaks.slice(0, 3)) places.push({ x, y, name: names.peak(), kind: 'peak' });
    let li = -1, lv = 0;
    for (let i = 0; i < N; i++) if (LD[i] > lv) { lv = LD[i]; li = i; }
    if (li >= 0) places.push({ x: li % GW, y: ((li / GW) | 0) + 9, name: names.island(), kind: 'region' });
    const used = [];
    for (let k = 0; k < 2; k++) {
      let bi = -1, bd = 0;
      for (let y = 24; y < GH - 24; y += 3)
        for (let x = 40; x < GW - 40; x += 3) {
          const i = y * GW + x, far = used.length ? Math.min(...used.map(([ux, uy]) => Math.hypot(ux - x, uy - y))) : 99;
          const v = Math.min(WD[i], 16) + Math.min(far, 70) * 0.12;
          if (WD[i] > 8 && far > 60 && v > bd) { bd = v; bi = i; }
        }
      if (bi < 0) break;
      used.push([bi % GW, (bi / GW) | 0]);
      places.push({ x: bi % GW, y: (bi / GW) | 0, name: names.sea(), kind: 'sea' });
    }
    D.places0 = places;
  }

  /* ======================= public: full generation ======================= */
  function generate(seed, opt) {
    const t0 = performance.now(), tm = {};
    const mark = (k) => { tm[k] = Math.round(performance.now() - t0); };
    const U0 = uplift(seed, opt.terrain, opt.mount);
    const D = { seed, type: U0.type, rng: U0.rng, H: U0.H, w: GW, h: GH, x0: 0, y0: 0, cs: 1 };
    mark('uplift');
    erode(D.H, seed, opt.mount);
    mark('erosion');
    D.land = new Uint8Array(N);
    for (let i = 0; i < N; i++) D.land[i] = D.H[i] > 0 ? 1 : 0;
    D.lake = new Uint8Array(N);
    const sea = new Uint8Array(N);
    for (let i = 0; i < N; i++) sea[i] = D.land[i] ? 0 : 1;
    D.Dsea = Lab.distField(sea, GW, GH);
    gradients(D);
    seasonalT(D, opt);
    mark('heat');
    windAndRain(D, opt);
    mark('wind+rain');
    hydrology(D);
    mark('hydro');
    // after incision the relief changed slightly: refresh slope-dependent temperatures
    seasonalT(D, opt);
    classify(D);
    mark('biome');
    settle(D);
    mark('settle');
    D.timing = tm;
    return D;
  }
  // recompute only climate → hydrology → biomes (湿潤度 / 気温 sliders) on an existing relief
  function reclimate(D0, opt) {
    return generate(D0.seed, opt);
  }

  /* ======================= viewport detail grid ======================= */
  // region (rx0, ry0, rw, rh) in base-cell coords, resolved at fw × fh cells.
  // Relief: bicubic base + band-limited fractal detail (ridged in mountains), suppressed along rivers;
  // tributaries: D8 accumulation of interpolated runoff on the fine relief; climate: base fields
  // corrected by the fine lapse rate, fine slope insolation and fine windward lift.
  function* detailGen(D, rx0, ry0, rw, rh, fw, fh) {
    const n = fw * fh, cs = rw / fw;
    const FS = { w: fw, h: fh, x0: rx0, y0: ry0, cs, detail: true };
    const H = new Float32Array(n), Hb = new Float32Array(n);
    const nzA = Lab.Noise(D.seed + 4242), nzB = Lab.Noise(D.seed + 4343);
    const nOct = clamp(Math.floor(Math.log2(2 / (2.2 * cs))) + 1, 1, 7);
    const lakeF = new Float32Array(n), saltF = new Float32Array(n), WET = new Float32Array(n), S = new Float32Array(n), U = new Float32Array(n), CI = new Uint8Array(n), RVm = new Float32Array(n);
    const bxs = new Float32Array(fw), bys = new Float32Array(fh);
    for (let i = 0; i < fw; i++) bxs[i] = rx0 + (i + 0.5) * cs - 0.5;
    for (let j = 0; j < fh; j++) bys[j] = ry0 + (j + 0.5) * cs - 0.5;
    for (let j = 0; j < fh; j++) {
      const by = bys[j];
      if ((j & 15) === 15) yield 'relief';
      for (let i = 0; i < fw; i++) {
        const bx = bxs[i], k = j * fw + i;
        const hb = cubic(D.H, GW, GH, bx, by);
        const lk = samp(D.lakeF, GW, GH, bx, by);
        lakeF[k] = lk;
        saltF[k] = samp(D.saltF, GW, GH, bx, by);
        WET[k] = samp(D.WET, GW, GH, bx, by);
        S[k] = samp(D.S, GW, GH, bx, by);
        U[k] = samp(D.U, GW, GH, bx, by);
        CI[k] = D.CI[clamp(Math.round(by), 0, GH - 1) * GW + clamp(Math.round(bx), 0, GW - 1)];
        const rvm = samp(D.RVm, GW, GH, bx, by);
        RVm[k] = rvm;
        Hb[k] = samp(D.H, GW, GH, bx, by);
        if (lk > 0.5) { H[k] = -0.02; continue; }
        const sl = samp(D.SL, GW, GH, bx, by);
        const mtn = smooth(0.12, 0.55, hb);
        const rough = (0.18 + 2.2 * smooth(0.002, 0.03, sl) + 1.4 * mtn) * (1 - 0.85 * rvm);
        let sum = 0, amp = 0.0055, f = 0.5, vall = 0;
        for (let o = 0; o < nOct; o++) {
          const a = nzA.n2(bx * f, by * f);
          const r = 0.5 - Math.abs(nzB.n2(bx * f + 3.1, by * f + 7.7));
          sum += amp * (a * (1 - mtn) + r * mtn * 1.7);
          // slope-proportional V-incisions along noise zero-lines: water converges into gullies (self-similar)
          vall += (sl + 0.0015) * (1 / f) * 0.5 * (Math.abs(nzA.n2(bx * f + 11.3, by * f - 4.1)) - 0.3);
          amp *= 0.56; f *= 2;
        }
        let h = hb + sum * rough + vall * (1 - 0.85 * rvm);
        // the coastline gains fractal detail within ~1.5 km of the shore; elsewhere land stays land, sea stays sea
        const ld = samp(D.LD, GW, GH, bx, by), wd = samp(D.WD, GW, GH, bx, by);
        if (ld > 1.5 || (hb > 0 && ld > 0.6)) h = Math.max(h, 0.0015 + Math.max(0, hb) * 0.3);
        else if (wd > 1.5) h = Math.min(h, -0.003);
        H[k] = h;
      }
    }
    FS.H = H; FS.lake = lakeF; FS.lakeF = lakeF; FS.saltF = saltF; FS.WET = WET; FS.U = U; FS.CI = CI;
    // gradients (per base cell, like the base grid)
    const GX = new Float32Array(n), GY = new Float32Array(n);
    for (let j = 0; j < fh; j++)
      for (let i = 0; i < fw; i++) {
        const k = j * fw + i;
        const xl = Math.max(0, H[j * fw + Math.max(0, i - 1)]), xr = Math.max(0, H[j * fw + Math.min(fw - 1, i + 1)]);
        const yu = Math.max(0, H[Math.max(0, j - 1) * fw + i]), yd = Math.max(0, H[Math.min(fh - 1, j + 1) * fw + i]);
        GX[k] = (xr - xl) / (2 * cs);
        GY[k] = (yd - yu) / (2 * cs);
      }
    FS.GX = GX; FS.GY = GY;
    // fine climate
    FS.Ts = [0, 1, 2, 3].map(() => new Float32Array(n));
    FS.Ps = [0, 1, 2, 3].map(() => new Float32Array(n));
    FS.Pann = new Float32Array(n);
    FS.Tann = new Float32Array(n);
    for (let j = 0; j < fh; j++) {
      const by = bys[j], phi = latAt(D, by);
      if ((j & 15) === 15) yield 'climate';
      const sv = [0, 1, 2, 3].map((s) => sunVec(phi, s));
      for (let i = 0; i < fw; i++) {
        const bx = bxs[i], k = j * fw + i;
        const zf = Math.max(0, H[k]) * ZMAX, zb = Math.max(0, Hb[k]) * ZMAX;
        const gbx = samp(D.GX, GW, GH, bx, by), gby = samp(D.GY, GW, GH, bx, by);
        const nfy = -GY[k] * KZ, nff = 1 / Math.sqrt(GX[k] * GX[k] * KZ * KZ + nfy * nfy + 1);
        const nby = -gby * KZ, nbb = 1 / Math.sqrt(gbx * gbx * KZ * KZ + nby * nby + 1);
        const cx = (bx + 0.5) / CF - 0.5, cy = (by + 0.5) / CF - 0.5;
        let ta = 0, pa = 0;
        for (let s = 0; s < 4; s++) {
          const [cb, sb] = sv[s];
          const dIns = (nfy * cb + sb) * nff - (nby * cb + sb) * nbb;
          const t = samp(D.Ts[s], GW, GH, bx, by) - 0.0065 * (zf - zb) + dIns * ASPECT_K[s];
          FS.Ts[s][k] = t;
          ta += t;
          const W = D.wind[s], wu = samp(W.u, CW, CH, cx, cy), wv = samp(W.v, CW, CH, cx, cy);
          const dl = (wu * (GX[k] - gbx) + wv * (GY[k] - gby)) * KZ;
          const p = samp(D.Ps[s], GW, GH, bx, by) * clamp(1 + dl * 1.6, 0.45, 2.2);
          FS.Ps[s][k] = p;
          pa += p;
        }
        FS.Tann[k] = ta / 4;
        FS.Pann[k] = pa;
      }
    }
    yield 'drainage';
    // fine drainage: interpolated runoff routed downhill (D8) on the fine relief → tributaries
    // routing surface: relief + a tiny jitter (≈ sub-cell micro-relief) so flat, smooth slopes drain
    // dendritically instead of in parallel grid-aligned lines
    const Hr = new Float32Array(n), jit = 0.002 * cs;
    for (let k = 0; k < n; k++) Hr[k] = H[k] + jit * nzB.n2(bxs[k % fw] * 3.7, bys[(k / fw) | 0] * 3.7) + jit * 0.5 * Lab.hash2(Math.round(bxs[k % fw] * 50), Math.round(bys[(k / fw) | 0] * 50));
    {
      const out = new Uint8Array(n);
      for (let k = 0; k < n; k++) {
        const x = k % fw, y = (k / fw) | 0;
        out[k] = H[k] <= 0 || x === 0 || y === 0 || x === fw - 1 || y === fh - 1 ? 1 : 0;
      }
      const Fd = pfFill(Hr, fw, fh, out, 1e-7);
      for (let k = 0; k < n; k++) Hr[k] = Fd[k];
      Hr.order = Fd.order;
    }
    const land = [];
    let hmax = 0;
    for (let k = 0; k < n; k++) if (H[k] > 0) { land.push(k); if (Hr[k] > hmax) hmax = Hr[k]; }
    const ord = [];
    for (let q = Hr.order.length - 1; q >= 0; q--) if (H[Hr.order[q]] > 0) ord.push(Hr.order[q]);
    const down = new Int32Array(n).fill(-1);
    const nbo = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
    for (const k of land) {
      const x = k % fw, y = (k / fw) | 0;
      let bv = Hr[k], best = -1;
      for (const [dx, dy] of nbo) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= fw || yy >= fh) continue;
        const kk = yy * fw + xx, v = Hr[k] - (Hr[k] - Hr[kk]) / (dx && dy ? 1.4142 : 1); // steepest (slope, not drop)
        if (v < bv) { bv = v; best = kk; }
      }
      down[k] = best;
    }
    const acc = new Float32Array(n);
    for (const k of ord) {
      acc[k] += Math.max(0.05, samp(D.Q, GW, GH, bxs[k % fw], bys[(k / fw) | 0]) / 300);
      const d2 = down[k];
      if (d2 >= 0 && H[d2] > 0) acc[d2] += acc[k];
    }
    const thr = 200;
    const isS = new Uint8Array(n);
    for (const k of land) if (acc[k] >= thr && RVm[k] < 0.35) isS[k] = 1;
    const upc = new Uint8Array(n);
    for (const k of land) if (isS[k] && down[k] >= 0 && isS[down[k]]) upc[down[k]]++;
    const traced = new Uint8Array(n), streams = [];
    const src = new Float32Array(n);
    for (const k of ord) {
      if (!isS[k] || upc[k] || traced[k]) continue;
      const pts = [];
      let c = k;
      for (let g = 0; g < 4000 && c >= 0; g++) {
        pts.push([rx0 + ((c % fw) + 0.5) * cs - 0.5, ry0 + (((c / fw) | 0) + 0.5) * cs - 0.5, acc[c] / thr]);
        src[c] = Math.min(1, Math.log(1 + acc[c] / thr) / 2.5);
        if (traced[c]) break;
        traced[c] = 1;
        const d2 = down[c];
        if (d2 < 0 || H[d2] <= 0) { if (d2 >= 0) pts.push([rx0 + ((d2 % fw) + 0.5) * cs - 0.5, ry0 + (((d2 / fw) | 0) + 0.5) * cs - 0.5, acc[c] / thr]); break; }
        if (!isS[d2]) { pts.push([rx0 + ((d2 % fw) + 0.5) * cs - 0.5, ry0 + (((d2 / fw) | 0) + 0.5) * cs - 0.5, acc[c] / thr]); break; }
        c = d2;
      }
      if (pts.length > 5) {
        const sm = Lab.chaikin(pts.map((p) => [p[0], p[1]]), 2);
        streams.push(sm.map(([x, y], q) => [x, y, pts[Math.min(pts.length - 1, Math.floor((q / sm.length) * pts.length))][2]]));
      }
    }
    FS.streams = streams;
    yield 'soil';
    // soil moisture: base S plus seepage from the newly resolved streams
    const sb = blur(src, fw, fh, 2, 2);
    for (let k = 0; k < n; k++) S[k] += sb[k] * 300;
    FS.S = S;
    // distance to the coast in base-cell units (beaches, shallow water)
    const lm = new Uint8Array(n), sm2 = new Uint8Array(n);
    for (let k = 0; k < n; k++) { lm[k] = H[k] > 0 ? 1 : 0; sm2[k] = H[k] > 0 || lakeF[k] > 0.5 ? 0 : 1; }
    const wd = Lab.distField(lm, fw, fh), ld = Lab.distField(sm2, fw, fh);
    for (let k = 0; k < n; k++) { wd[k] *= cs; ld[k] *= cs; }
    FS.WD = wd; FS.LD = ld;
    yield 'classify';
    classify(FS);
    return FS;
  }

  function detail(D, rx0, ry0, rw, rh, fw, fh) {
    const g = detailGen(D, rx0, ry0, rw, rh, fw, fh);
    for (;;) { const r = g.next(); if (r.done) return r.value; }
  }

  // wind sample at base coords for season index (0..3, 4 = annual mean)
  function windAt(D, si, x, y) {
    const W = si < 4 ? D.wind[si] : D.windAnn;
    const cx = (x + 0.5) / CF - 0.5, cy = (y + 0.5) / CF - 0.5;
    return [samp(W.u, CW, CH, cx, cy), samp(W.v, CW, CH, cx, cy)];
  }

  Lab.MapSim = { GW, GH, N, CF, CW, CH, CELL_KM, ZMAX, KZ, STRIDE, SEASONS, B, BIOMES, generate, reclimate, detail, detailGen, appearance, windAt, samp, cubic, slopeDeg, petS, latAt };
})();
