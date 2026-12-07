/* GRAPHICS LAB — 01 架空地図 / simulation core ver 2.2 (pure data, no DOM).
   Spec (single source of truth): games/graphics_lab/SIMULATION_SPEC_V2.md
   One-way data flow (DAG):
     Layer 0  grid, geodesy   → gridMeta, lat_y, coriolis_y, beta_y, solarDecl_m
     Layer 1  tectonics       → z_base, z_base_pad, rock_hard, uplift_U, stress, plateId, btype, faultLines, volcanoes, geothermal
     Layer 2  atmosphere/ocean→ wind_m, curr_m (Stommel ψ + Ekman), sst_anom_m, upwelling_m, temp_m, precip_m, humidity_m, pet_m
     Layer 3  hydrology       → z_topo, z_water, water_type, slope, aspect, sediment_depth, soil_moisture, flow_acc, flow_dir,
                                riverGraph, coastal_feats, temp_m (lapse-corrected), ash, lava
     Layer 4  surface         → soil_comp, soil_fert, soil_whc, aridity_AI, pft_cover, phenology_m, snow_swe_m, ice_cover_m, biome_id
   Each layer reads the outputs of the layers above it and never writes into them.
   Units: metres, km, °C, mm/month (mm/year), m/s. Only dimensionless quantities are normalised to 0…1. */
(function () {
  'use strict';
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
  const lerp = (a, b, t) => a + (b - a) * t;
  const DEG = Math.PI / 180;

  /* ---------- grid constants ---------- */
  const GW = 512, GH = 384, N = GW * GH;
  const CF = 4, Wc = GW / CF, Hc = GH / CF, NC = Wc * Hc;              // climate grid over the map
  const Px = Wc / 4, Py = Hc / 4, Wpad = Wc + 2 * Px, Hpad = Hc + 2 * Py, NP = Wpad * Hpad; // +25 % padding each side
  const MONTHS = 12;
  const MDAY = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const NDOY = [15, 46, 74, 105, 135, 166, 196, 227, 258, 288, 319, 349]; // day of year of the 15th
  const OMEGA = 7.2921e-5, R_E = 6.371e6, RHO_A = 1.225, RHO_0 = 1025, CD = 1.3e-3;
  const Z_KNEE = 4000, Z_TOP = 7200;
  const softTop = (z) => (z <= Z_KNEE ? z : Z_KNEE + (Z_TOP - Z_KNEE) * Math.tanh((z - Z_KNEE) / (Z_TOP - Z_KNEE)));
  const MJP = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月', '年平均'];

  /* water_type codes (Layer 3 contract) */
  const WT = { LAND: 0, SEA: 1, LAKE: 2, SALT: 3, LAGOON: 4, RIVER: 5 };
  const WT_JP = ['陸', '海', '淡水湖', '塩湖', '潟湖', '河道・河口'];
  /* PFT codes (Layer 4 contract) */
  const PFT_JP = ['常緑広葉樹', '落葉広葉樹', '針葉樹', '草原・ステップ', '湿地植生', 'ツンドラ・低木'];
  const SOIL_JP = ['肥沃土', '砂礫', '裸岩', '火山性'];

  /* ---------- numeric helpers ---------- */
  // bilinear sample, cell-centre coordinates (x = column index), clamped
  function samp(a, w, h, x, y) {
    x = clamp(x, 0, w - 1.0001); y = clamp(y, 0, h - 1.0001);
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
    const p = a[i] + (a[i + 1] - a[i]) * fx, q = a[i + w] + (a[i + w + 1] - a[i + w]) * fx;
    return p + (q - p) * fy;
  }
  // Catmull–Rom bicubic (separable), clamped borders
  function cubic(a, w, h, x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), tx = x - xi, ty = y - yi;
    const wx0 = ((-tx + 2) * tx - 1) * tx * 0.5, wx1 = ((3 * tx - 5) * tx * tx + 2) * 0.5, wx2 = ((-3 * tx + 4) * tx + 1) * tx * 0.5, wx3 = (tx - 1) * tx * tx * 0.5;
    const wy0 = ((-ty + 2) * ty - 1) * ty * 0.5, wy1 = ((3 * ty - 5) * ty * ty + 2) * 0.5, wy2 = ((-3 * ty + 4) * ty + 1) * ty * 0.5, wy3 = (ty - 1) * ty * ty * 0.5;
    let s = 0;
    for (let j = -1; j <= 2; j++) {
      const yy = clamp(yi + j, 0, h - 1) * w, wy = j === -1 ? wy0 : j === 0 ? wy1 : j === 1 ? wy2 : wy3;
      const x0 = clamp(xi - 1, 0, w - 1), x1 = clamp(xi, 0, w - 1), x2 = clamp(xi + 1, 0, w - 1), x3 = clamp(xi + 2, 0, w - 1);
      s += wy * (wx0 * a[yy + x0] + wx1 * a[yy + x1] + wx2 * a[yy + x2] + wx3 * a[yy + x3]);
    }
    return s;
  }
  // separable box blur (running sums, Float64 accumulators), `passes` ≈ Gaussian; returns a new array
  function blur(src, w, h, r, passes = 2, out) {
    let a = Float32Array.from(src), b = new Float32Array(w * h);
    r = Math.max(1, Math.round(r));
    for (let p = 0; p < passes; p++) {
      for (let y = 0; y < h; y++) {
        const o = y * w; let s = 0;
        for (let x = -r; x <= r; x++) s += a[o + clamp(x, 0, w - 1)];
        for (let x = 0; x < w; x++) {
          b[o + x] = s / (2 * r + 1);
          s += a[o + Math.min(w - 1, x + r + 1)] - a[o + Math.max(0, x - r)];
        }
      }
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let y = -r; y <= r; y++) s += b[clamp(y, 0, h - 1) * w + x];
        for (let y = 0; y < h; y++) {
          a[y * w + x] = s / (2 * r + 1);
          s += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x];
        }
      }
    }
    if (out) { out.set(a); return out; }
    return a;
  }
  // binary min-heap on (Float64 key, Int32 value), preallocated
  function Heap(cap) {
    const k = new Float64Array(cap), v = new Int32Array(cap);
    let n = 0;
    return {
      get size() { return n; },
      clear() { n = 0; },
      push(key, val) {
        let i = n++;
        while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
        k[i] = key; v[i] = val;
      },
      pop() {
        const top = v[0], lk = k[--n], lv = v[n];
        let i = 0;
        for (;;) {
          let c = 2 * i + 1;
          if (c >= n) break;
          if (c + 1 < n && k[c + 1] < k[c]) c++;
          if (k[c] >= lk) break;
          k[i] = k[c]; v[i] = v[c]; i = c;
        }
        k[i] = lk; v[i] = lv;
        return top;
      },
    };
  }
  const NB8X = [1, 1, 0, -1, -1, -1, 0, 1], NB8Y = [0, 1, 1, 1, 0, -1, -1, -1];
  const NB8D = [1, Math.SQRT2, 1, Math.SQRT2, 1, Math.SQRT2, 1, Math.SQRT2];
  // ocean = water cells (z ≤ 0) connected to the map border
  function oceanBFS(z, w, h, out, block) {
    out = out || new Uint8Array(w * h); out.fill(0);
    const q = new Int32Array(w * h); let qh = 0, qt = 0;
    const seed = (i) => { if (!out[i] && z[i] <= 0 && !(block && block[i])) { out[i] = 1; q[qt++] = i; } };
    for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
    while (qh < qt) {
      const i = q[qh++], x = i % w, y = (i / w) | 0;
      if (x > 0) seed(i - 1); if (x < w - 1) seed(i + 1); if (y > 0) seed(i - w); if (y < h - 1) seed(i + w);
    }
    return out;
  }
  /* Priority-Flood + ε (Barnes et al. 2014): fill depressions so that every land cell drains to an outlet
     (ocean cells or the map border). Returns the filled surface F (with ε = 0, F is the spill height of every
     depression = its lake surface z_lake). `order` receives the cells in pop order (outlets first → a valid
     upstream processing order). */
  function priorityFlood(z, w, h, outlet, eps, F, heap, order) {
    const n = w * h; F = F || new Float32Array(n);
    const done = new Uint8Array(n);
    heap = heap || Heap(n); heap.clear();
    for (let i = 0; i < n; i++) {
      const x = i % w, y = (i / w) | 0;
      if (outlet[i] || x === 0 || y === 0 || x === w - 1 || y === h - 1) { F[i] = z[i]; done[i] = 1; heap.push(z[i], i); }
    }
    let no = 0;
    while (heap.size) {
      const i = heap.pop(), x = i % w, y = (i / w) | 0, fi = F[i];
      if (order) order[no++] = i;
      for (let d = 0; d < 8; d++) {
        const xx = x + NB8X[d], yy = y + NB8Y[d];
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = yy * w + xx;
        if (done[j]) continue;
        done[j] = 1;
        const fj = Math.max(z[j], fi + eps * NB8D[d]);
        F[j] = fj; heap.push(fj, j);
      }
    }
    return F;
  }

  /* ======================= LAYER 0 — grid & geodesy ======================= */
  const LMAP = { island: [90, 120], archi: [300, 500], bay: [300, 500], coast: [1200, 1800], strait: [1200, 1800], continent: [3000, 6000] };
  const TTYPES = ['island', 'archi', 'bay', 'strait', 'coast', 'continent'];
  const HS = { island: 0.62, archi: 0.72, bay: 0.72, coast: 0.62, strait: 0.62, continent: 0.65 }; // V1 height scale hs
  const TTYPE_JP = { random: 'ランダム', island: '孤島', archi: '群島', bay: '半島・湾', strait: '海峡', coast: '大陸沿岸', continent: '大陸' };
  function layer0(type, latc, rng) {
    const L = LMAP[type], Lmap = rng.range(L[0], L[1]);
    const dx = (Lmap * 1000) / GW, dxc = dx * CF;          // m
    const LyPad = (Hpad * dxc) / 1000;                       // km
    // effective gradient factor (V1): kz = clamp(4·km^−0.6, 1.4, 8) applied to per-cell gradients in ZU (4 000 m) units;
    // relative to the true metric slope this is an exaggeration E = kz·Δx_km / 4 (never below 1)
    const km = dx / 1000, kz = clamp(4 * Math.pow(km, -0.6), 1.4, 8), kzE = Math.max(1, (kz * km) / 4);
    const gridMeta = { GW, GH, dx_m: dx, L_map_km: Lmap, Ly_km: (GH * dx) / 1000, CF, Wc, Hc, Px, Py, Wpad, Hpad, dxc_m: dxc, lat_c: latc,
      ZU: Z_KNEE, ZTOP: Z_TOP, kz, kzE, hs: HS[type] };
    const lat_y = new Float32Array(Hpad), coriolis_y = new Float32Array(Hpad), beta_y = new Float32Array(Hpad);
    for (let y = 0; y < Hpad; y++) {
      const phi = clamp(latc + (0.5 - (y + 0.5) / Hpad) * (LyPad / 111.32), -75, 75) * DEG;
      lat_y[y] = phi;
      coriolis_y[y] = 2 * OMEGA * Math.sin(phi);
      beta_y[y] = (2 * OMEGA * Math.cos(phi)) / R_E;
    }
    const solarDecl_m = new Float32Array(MONTHS);
    for (let m = 0; m < MONTHS; m++) solarDecl_m[m] = 23.45 * DEG * Math.sin((2 * Math.PI * (284 + NDOY[m])) / 365);
    return { gridMeta, lat_y, coriolis_y, beta_y, solarDecl_m };
  }
  // latitude (rad) of a base-grid row (fractional) through the padded row mapping
  const latOfBase = (L0, y) => {
    const yp = Py + (y + 0.5) / CF - 0.5, t = clamp(yp, 0, Hpad - 1.001), i = t | 0;
    return L0.lat_y[i] + (L0.lat_y[i + 1] - L0.lat_y[i]) * (t - i);
  };
  // daily-mean top-of-atmosphere insolation (W/m²) for latitude φ and declination δ (rad)
  function insolation(phi, dec) {
    const c = clamp(-Math.tan(phi) * Math.tan(dec), -1, 1), h0 = Math.acos(c);
    return (1361 / Math.PI) * (h0 * Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.sin(h0));
  }

  /* ======================= LAYER 1 — tectonics, structure, volcanoes ======================= */
  const BT = { NONE: 0, CONV: 1, DIV: 2, TRANS: 3, COLL: 4 };
  const BT_JP = ['—', '収束（沈み込み）', '発散（リフト）', 'トランスフォーム（横ずれ）', '収束（大陸衝突）'];
  const VTYPE_JP = { strato: '成層火山', shield: '楯状火山', caldera: 'カルデラ', rift: '割れ目火山（リフト）' };

  // distance from point to segment (all in km)
  function segDist(x, y, ax, ay, bx, by) {
    const vx = bx - ax, vy = by - ay, l2 = vx * vx + vy * vy || 1;
    const t = clamp(((x - ax) * vx + (y - ay) * vy) / l2, 0, 1);
    return Math.hypot(x - ax - vx * t, y - ay - vy * t);
  }

  /* land skeleton: a signed distance-like field (km, + = land) built only from segments and half-planes
     evaluated in domain-warped coordinates (no radial fall-off, no Gaussian bumps) */
  function makeSkeleton(type, rng, Lx, Ly) {
    const cx = Lx / 2, cy = Ly / 2, ang = rng() * Math.PI * 2, ux = Math.cos(ang), uy = Math.sin(ang);
    const segs = [], cuts = [], planes = [];
    const seg = (x0, y0, x1, y1, hw) => segs.push([x0, y0, x1, y1, hw]);
    if (type === 'island') {
      const L = Lx * rng.range(0.2, 0.3), hw = Lx * rng.range(0.13, 0.17);
      seg(cx - ux * L, cy - uy * L, cx + ux * L, cy + uy * L, hw);
      for (let k = 0; k < 3; k++) { // spurs → capes and bays
        const t = rng.range(-0.8, 0.8), a = ang + (rng() < 0.5 ? 1 : -1) * rng.range(0.9, 2.1), l = Lx * rng.range(0.12, 0.22);
        const bx = cx + ux * L * t, by = cy + uy * L * t;
        seg(bx, by, bx + Math.cos(a) * l, by + Math.sin(a) * l, hw * rng.range(0.35, 0.55));
      }
    } else if (type === 'archi') {
      // island arc: short segments strung along a gently curved line, plus a few strays
      const R = Lx * rng.range(0.9, 1.6), side = rng() < 0.5 ? 1 : -1, ccx = cx - uy * R * side, ccy = cy + ux * R * side;
      const a0 = Math.atan2(cy - ccy, cx - ccx), span = (Lx * 0.95) / R, k0 = rng.int(7, 11);
      for (let k = 0; k < k0; k++) {
        const a = a0 + span * ((k + rng.range(0.1, 0.9)) / k0 - 0.5), r = R + rng.range(-0.06, 0.06) * Lx;
        const x = ccx + Math.cos(a) * r, y = ccy + Math.sin(a) * r, ta = a + Math.PI / 2 + rng.range(-0.5, 0.5), l = Lx * rng.range(0.02, 0.07);
        seg(x - Math.cos(ta) * l, y - Math.sin(ta) * l, x + Math.cos(ta) * l, y + Math.sin(ta) * l, Lx * rng.range(0.018, 0.045));
      }
      for (let k = 0; k < 4; k++) { const x = rng.range(0.1, 0.9) * Lx, y = rng.range(0.1, 0.9) * Ly, a = rng() * 6.28, l = Lx * rng.range(0.01, 0.04); seg(x, y, x + Math.cos(a) * l, y + Math.sin(a) * l, Lx * rng.range(0.012, 0.03)); }
    } else if (type === 'bay') {
      planes.push([ux, uy, cx * ux + cy * uy - Lx * rng.range(0.05, 0.15)]);
      const px = cx - ux * Lx * 0.02 + uy * Lx * rng.range(-0.25, 0.25), py = cy - uy * Lx * 0.02 - ux * Lx * rng.range(-0.25, 0.25);
      const a = ang + Math.PI + rng.range(-0.35, 0.35), l = Lx * rng.range(0.3, 0.45);
      seg(px, py, px + Math.cos(a) * l, py + Math.sin(a) * l, Lx * rng.range(0.05, 0.08));
      const bx = cx + ux * Lx * 0.12 - uy * Lx * rng.range(0.12, 0.3) * (px > cx ? 1 : -1), by = cy + uy * Lx * 0.12 + ux * Lx * 0.2;
      cuts.push([bx - ux * Lx * 0.18, by - uy * Lx * 0.18, bx + ux * Lx * 0.06, by + uy * Lx * 0.06, Lx * rng.range(0.07, 0.11)]);
    } else if (type === 'strait') {
      const gap = Lx * rng.range(0.025, 0.06);
      planes.push([ux, uy, cx * ux + cy * uy + gap], [-ux, -uy, -(cx * ux + cy * uy) + gap]);
      for (let k = 0; k < 2; k++) { const t = rng.range(-0.3, 0.3) * Lx, x = cx - uy * t, y = cy + ux * t; seg(x, y, x + ux * gap * 0.4, y + uy * gap * 0.4, gap * rng.range(0.2, 0.45)); }
    } else if (type === 'coast') {
      planes.push([ux, uy, cx * ux + cy * uy + Lx * rng.range(-0.12, 0.08)]);
      for (let k = 0; k < 4; k++) {
        const t = rng.range(-0.45, 0.45) * Lx, d = Lx * rng.range(0.1, 0.25), x = cx - uy * t - ux * d, y = cy + ux * t - uy * d, a = rng() * 6.28, l = Lx * rng.range(0.01, 0.05);
        seg(x, y, x + Math.cos(a) * l, y + Math.sin(a) * l, Lx * rng.range(0.01, 0.03));
      }
    } else { // continent (L_map 3 000–6 000 km): one huge land mass spreading from the map centre toward one side
      // (it leaves the map there), surrounded by ocean on the other sides; marginal seas, peninsulas and gulfs
      const sa = rng() * Math.PI * 2, sx = Math.cos(sa), sy = Math.sin(sa);           // direction of the open interior
      const off = rng.range(0.08, 0.2), mx = cx + sx * Lx * off, my = cy + sy * Ly * off;
      const R0 = Lx * rng.range(0.3, 0.38);
      // core: two or three fat capsules from beyond the map edge to the centre (irregular, not a rectangle)
      const nCore = rng.int(2, 3);
      for (let k = 0; k < nCore; k++) {
        const a = sa + rng.range(-0.7, 0.7), l = Lx * rng.range(0.55, 0.9), b = sa + Math.PI + rng.range(-0.9, 0.9), l2 = Lx * rng.range(0.05, 0.22);
        seg(mx + Math.cos(b) * l2, my + Math.sin(b) * l2, mx + Math.cos(a) * l, my + Math.sin(a) * l, R0 * rng.range(0.75, 1.05));
      }
      // peninsulas toward the ocean side
      const nPen = rng.int(2, 4);
      for (let k = 0; k < nPen; k++) {
        const a = sa + Math.PI + rng.range(-1.6, 1.6), r = R0 * rng.range(0.6, 0.9), bx = mx + Math.cos(a) * r, by = my + Math.sin(a) * r;
        const l = Lx * rng.range(0.08, 0.2), a2 = a + rng.range(-0.5, 0.5);
        seg(bx, by, bx + Math.cos(a2) * l, by + Math.sin(a2) * l, Lx * rng.range(0.025, 0.05));
      }
      // gulfs and one marginal sea (an elongated cut parallel to the coast, closed by an island chain)
      for (let k = 0; k < 3; k++) {
        const a = sa + Math.PI + rng.range(-1.9, 1.9), r = R0 * rng.range(1.0, 1.3), x0 = mx + Math.cos(a) * r, y0 = my + Math.sin(a) * r;
        cuts.push([x0, y0, lerp(x0, mx, rng.range(0.25, 0.45)), lerp(y0, my, rng.range(0.25, 0.45)), Lx * rng.range(0.025, 0.06)]);
      }
      const am = sa + Math.PI + rng.range(-1.2, 1.2), rm = R0 * 0.92, ex = mx + Math.cos(am) * rm, ey = my + Math.sin(am) * rm, tx = -Math.sin(am), ty = Math.cos(am), lm = Lx * rng.range(0.12, 0.2);
      cuts.push([ex - tx * lm, ey - ty * lm, ex + tx * lm, ey + ty * lm, Lx * rng.range(0.04, 0.06)]);
      const ix = mx + Math.cos(am) * (rm + Lx * 0.07), iy = my + Math.sin(am) * (rm + Lx * 0.07);
      for (let k = 0; k < 5; k++) { const t = (k / 4 - 0.5) * 2 * lm + rng.range(-0.03, 0.03) * Lx, x = ix + tx * t, y = iy + ty * t; seg(x - tx * Lx * 0.015, y - ty * Lx * 0.015, x + tx * Lx * 0.015, y + ty * Lx * 0.015, Lx * rng.range(0.006, 0.014)); }
      segs.cutLast = true;
    }
    return function (x, y) {
      let d = -1e9;
      if (planes.length) {
        if (planes.intersect) { d = 1e9; for (const p of planes) d = Math.min(d, x * p[0] + y * p[1] - p[2]); }
        else for (const p of planes) d = Math.max(d, x * p[0] + y * p[1] - p[2]);
      }
      if (segs.cutLast) { // continent: carve the gulfs from the main mass first, then add the island chain
        const nI = 5;
        for (let k = 0; k < segs.length - nI; k++) { const s = segs[k]; d = Math.max(d, s[4] - segDist(x, y, s[0], s[1], s[2], s[3])); }
        for (const s of cuts) d = Math.min(d, segDist(x, y, s[0], s[1], s[2], s[3]) - s[4]);
        for (let k = segs.length - nI; k < segs.length; k++) { const s = segs[k]; d = Math.max(d, s[4] - segDist(x, y, s[0], s[1], s[2], s[3])); }
        return d;
      }
      for (const s of segs) d = Math.max(d, s[4] - segDist(x, y, s[0], s[1], s[2], s[3]));
      for (const s of cuts) d = Math.min(d, segDist(x, y, s[0], s[1], s[2], s[3]) - s[4]);
      return d;
    };
  }

  /* Beyer (2015) hydraulic droplet erosion on a height field (in place). Heights are normalised by Hn so that
     typical relief slopes per cell are comparable at every map scale; R (rock hardness) scales erodibility. */
  function dropletErosion(z, w, h, nDrops, rngE, Hn, R, minZ) {
    const n = w * h, hz = new Float32Array(n);
    for (let i = 0; i < n; i++) hz[i] = z[i] / Hn;
    const land = [];
    for (let y = 3; y < h - 3; y++) for (let x = 3; x < w - 3; x++) if (z[y * w + x] > 2) land.push(y * w + x);
    if (!land.length) return { eroded: 0 };
    const br = 2, bo = [], bw = [];
    let ws = 0;
    for (let dy = -br; dy <= br; dy++) for (let dx = -br; dx <= br; dx++) { const d = Math.hypot(dx, dy); if (d < br + 0.01) { bo.push(dy * w + dx); bw.push(br + 0.5 - d); ws += br + 0.5 - d; } }
    for (let k = 0; k < bw.length; k++) bw[k] /= ws;
    const NB = bo.length, boT = Int32Array.from(bo), bwT = Float32Array.from(bw);
    const inertia = 0.06, cap = 4, minS = 0.0015, eroS = 0.3, depS = 0.3, evap = 0.02, grav = 4, life = 32;
    let eroded = 0;
    for (let dI = 0; dI < nDrops; dI++) {
      const c0 = land[(rngE() * land.length) | 0];
      let x = (c0 % w) + rngE(), y = ((c0 / w) | 0) + rngE(), vx = 0, vy = 0, vel = 1, water = 1, sed = 0;
      for (let st = 0; st < life; st++) {
        const nx = x | 0, ny = y | 0, fx = x - nx, fy = y - ny, i = ny * w + nx;
        const h00 = hz[i], h10 = hz[i + 1], h01 = hz[i + w], h11 = hz[i + w + 1];
        const gx = (h10 - h00) * (1 - fy) + (h11 - h01) * fy, gy = (h01 - h00) * (1 - fx) + (h11 - h10) * fx;
        const hOld = h00 * (1 - fx) * (1 - fy) + h10 * fx * (1 - fy) + h01 * (1 - fx) * fy + h11 * fx * fy;
        vx = vx * inertia - gx * (1 - inertia); vy = vy * inertia - gy * (1 - inertia);
        const l = Math.sqrt(vx * vx + vy * vy);
        if (l < 1e-9) break;
        vx /= l; vy /= l;
        x += vx; y += vy;
        if (x < 3 || y < 3 || x >= w - 4 || y >= h - 4) break;
        const mx = x | 0, my = y | 0, gx2 = x - mx, gy2 = y - my, j = my * w + mx;
        const hNew = hz[j] * (1 - gx2) * (1 - gy2) + hz[j + 1] * gx2 * (1 - gy2) + hz[j + w] * (1 - gx2) * gy2 + hz[j + w + 1] * gx2 * gy2;
        const dh = hNew - hOld;
        const c = Math.max(-dh, minS) * vel * water * cap;
        if (sed > c || dh > 0) {
          const dep = dh > 0 ? Math.min(dh, sed) : (sed - c) * depS;
          sed -= dep;
          hz[i] += dep * (1 - fx) * (1 - fy); hz[i + 1] += dep * fx * (1 - fy); hz[i + w] += dep * (1 - fx) * fy; hz[i + w + 1] += dep * fx * fy;
        } else {
          const ero = Math.min((c - sed) * eroS * (0.3 + 1.1 * (1 - R[i])), -dh);
          for (let k = 0; k < NB; k++) hz[i + boT[k]] -= ero * bwT[k];
          sed += ero; eroded += ero;
        }
        if (hNew <= 0) break; // reached the sea: the load is lost offshore
        vel = Math.min(6, Math.sqrt(Math.max(0.01, vel * vel - dh * grav)));
        water *= 1 - evap;
      }
    }
    // on gentle ground parallel droplet tracks would leave straight grooves: there the change is spread laterally
    const dz = new Float32Array(n);
    for (let i = 0; i < n; i++) dz[i] = hz[i] * Hn - z[i];
    const dzB = blur(dz, w, h, 2, 2);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, g = Math.hypot(z[i + 1] - z[i - 1], z[i + w] - z[i - w]) / (2 * Hn);
      const k = smooth(0.012, 0.06, g);
      const zn = z[i] + dzB[i] + (dz[i] - dzB[i]) * k;
      z[i] = z[i] > 0 ? Math.max(zn, Math.min(z[i], minZ)) : Math.min(z[i], Math.max(zn, z[i] - 40));
    }
    return { eroded };
  }

  function layer1(seed, type, dyn, L0, rng) {
    const G = L0.gridMeta, Lx = G.L_map_km, Ly = G.Ly_km, dxk = G.dx_m / 1000, big = Lx >= 1000;
    const nzW = Lab.Noise(seed + 11), nzR = Lab.Noise(seed + 12), nzT = Lab.Noise(seed + 13), nzA = Lab.Noise(seed + 14), nzC = Lab.Noise(seed + 15);
    const nzP = Lab.Noise(seed + 16), nzO = Lab.Noise(seed + 17), nzV = Lab.Noise(seed + 18), nzB = Lab.Noise(seed + 20), nzK = Lab.Noise(seed + 21);
    const skel = makeSkeleton(type, rng, Lx, Ly);
    const lw = Lx / 2.2, w1 = 0.5, w2 = 0.28; // relief / rock warp wavelength (km) and weights (in p units)
    const dynF = 0.55 + 0.9 * dyn;
    // octave count limited so the finest wavelength stays ≥ 2.5 cells (no sub-cell aliasing → no per-cell bumps);
    // the zoom LOD adds the finer octaves (V1 scale-dependent nOct)
    const oc = (lam, mx) => clamp(Math.floor(Math.log2(lam / (2.5 * dxk))) + 1, 1, mx);
    const hS = big ? G.hs / 0.65 : G.hs * 1.12; // relief scale from the V1 height scale hs (continent = 1)
    const bigF = smooth(400, 1500, Lx);                  // 0 (islands) … 1 (continental scale): cratons, old orogens

    /* multi-stage domain warp q = fBm(p), r = fBm(2.6p + 1.7q), p' = p + w1 q + w2 r — ONLY for the coastline skeleton,
       the relief noise and the rock hardness R (never for the plate partition) */
    const W = { px: 0, py: 0, qx: 0, qy: 0, rx: 0, ry: 0 };
    function warp(X, Y) {
      const px = X / lw, py = Y / lw;
      const qx = nzW.fbm(px, py, 4), qy = nzW.fbm(px + 5.2, py + 1.3, 4);
      const rx = nzW.fbm(2.6 * px + 1.7 * qx + 1.7, 2.6 * py + 1.7 * qy + 9.2, 4), ry = nzW.fbm(2.6 * px + 1.7 * qx + 8.3, 2.6 * py + 1.7 * qy + 2.8, 4);
      W.px = px; W.py = py; W.qx = qx; W.qy = qy; W.rx = rx; W.ry = ry;
      return [(px + w1 * qx + w2 * rx) * lw, (py + w1 * qy + w2 * ry) * lw];
    }
    /* plate partition: ONE low-frequency, small-amplitude warp (|Δ| ≤ 4 % of the map width, wavelength 0.75 L_map)
       → boundaries keep their large-scale arcs and never swirl */
    const pwA = 0.04 * Lx / 0.75, pwL = 0.75 * Lx; // Perlin n2 peaks at ≈ ±0.75
    function pwarp(X, Y) { return [X + pwA * nzP.n2(X / pwL + 3.1, Y / pwL + 0.7), Y + pwA * nzP.n2(X / pwL + 8.9, Y / pwL + 5.3)]; }

    // ---- plate configuration from the skeleton's land distribution
    let lxs = 0, lys = 0, ln = 0, sxs = 0, sys = 0, sn = 0;
    for (let y = 0; y < 24; y++) for (let x = 0; x < 32; x++) {
      const X = ((x + 0.5) / 32) * Lx, Y = ((y + 0.5) / 24) * Ly, [wx, wy] = warp(X, Y);
      if (skel(wx, wy) > 0) { lxs += X; lys += Y; ln++; } else { sxs += X; sys += Y; sn++; }
    }
    const r0 = rng();
    let style;
    if (type === 'island') style = r0 < 0.5 ? 'arc' : r0 < 0.8 ? 'hotspot' : 'rift';
    else if (type === 'archi') style = r0 < 0.65 ? 'arc' : r0 < 0.85 ? 'hotspot' : 'transform';
    else if (type === 'continent') style = r0 < 0.45 ? 'collision' : r0 < 0.8 ? 'arc' : 'rift';
    else style = r0 < 0.38 ? 'arc' : r0 < 0.68 ? 'collision' : r0 < 0.86 ? 'rift' : 'transform';
    let gx = ln && sn ? lxs / ln - sxs / sn : 1, gy = ln && sn ? lys / ln - sys / sn : 0;
    const gl = Math.hypot(gx, gy) || 1; gx /= gl; gy /= gl;
    let a = style === 'arc' && (big || type === 'bay') ? Math.atan2(gy, gx) + rng.range(-0.4, 0.4) : rng() * Math.PI * 2;
    const nx = Math.cos(a), ny = Math.sin(a), tx = -ny, ty = nx, cx = Lx / 2, cy = Ly / 2;
    // scale-adaptive orogen geometry (km)
    const ARC = big ? clamp(0.035 * Lx, 120, 240) : Math.min(150, Lx * 0.9);       // trench → volcanic front
    const sigP = big ? Lx * rng.range(0.08, 0.14) : clamp(Lx * rng.range(0.16, 0.24), 12, 140); // back-arc (+) half-width
    const sigM = big ? clamp(0.45 * sigP, 60, 320) : clamp(0.5 * sigP, 8, 60);      // fore-arc (−) half-width
    const sC = style === 'collision' ? clamp(0.25 * sigP, 25, 160) : ARC;          // orogen axis distance from the boundary
    let o; // primary boundary offset along n from the map centre (km)
    if (style === 'arc') o = big || type === 'bay' ? -Lx * rng.range(0.25, 0.45) : -ARC * rng.range(0.8, 1.1);
    else if (style === 'collision') o = Lx * rng.range(-0.2, 0.15);
    else if (style === 'rift' || style === 'transform') o = Lx * rng.range(-0.2, 0.2);
    else o = Math.max(Lx, Ly) * 3;
    // plate count tied to the map size: island 2, archipelago / peninsula 2–3, coast / strait 3–4, continent 4–6
    const NPL = type === 'island' ? 2 : type === 'archi' || type === 'bay' ? rng.int(2, 3) : type === 'continent' ? rng.int(4, 6) : rng.int(3, 4);
    const kMinus = NPL === 2 ? 1 : type === 'continent' ? Math.floor(NPL / 2) : rng() < 0.5 ? 1 : NPL - 2 || 1, kPlus = NPL - kMinus;
    // far seeds on either side of the primary boundary; each side is split along the strike t into sub-plates whose
    // mutual bisectors cross the map (straight great-circle-like boundaries bent only by the gentle warp)
    const S = Math.max(900, 1.2 * Lx), seeds = [];
    const side = (k, sgn) => {
      const us = [];
      for (let j = 0; j < k; j++) us.push(k === 1 ? 0 : ((j + rng.range(0.25, 0.75)) / k - 0.5) * 1.9 * Lx);
      for (const u of us) { const dn = sgn * (S + (k > 1 ? rng.range(-0.25, 0.25) * Lx : 0)); seeds.push({ x: cx + nx * (o + dn) + tx * u, y: cy + ny * (o + dn) + ty * u, side: sgn }); }
    };
    side(kMinus, -1); side(kPlus, +1);
    // plate velocities (cm/yr): the + side is the overriding plate group
    const va = rng.range(1, 3), aa = rng() * 6.2832;
    let rvx = 0, rvy = 0;
    if (style === 'arc' || style === 'collision') { const v = rng.range(4, 9); rvx = nx * v; rvy = ny * v; }
    else if (style === 'rift') { const v = rng.range(2, 5); rvx = -nx * v; rvy = -ny * v; }
    else if (style === 'transform') { const v = rng.range(3, 6) * (rng() < 0.5 ? -1 : 1); rvx = tx * v; rvy = ty * v; }
    else { const v = rng.range(3, 8), b = rng() * 6.28; rvx = Math.cos(b) * v; rvy = Math.sin(b) * v; }
    for (const P of seeds) {
      const b = rng() * 6.2832, v = seeds.length > 2 ? rng.range(0.5, 3.5) : 0;
      P.vx = va * Math.cos(aa) + v * Math.cos(b) + (P.side < 0 ? rvx : 0);
      P.vy = va * Math.sin(aa) + v * Math.sin(b) + (P.side < 0 ? rvy : 0);
    }
    // continental fraction of every plate (coarse sampling) → overriding plate and collision vs subduction
    const plateOf = (qx, qy, out) => {
      let pa = -1, pb = -1, da = 1e18, db = 1e18;
      for (let k = 0; k < NPL; k++) { const d = (qx - seeds[k].x) ** 2 + (qy - seeds[k].y) ** 2; if (d < da) { db = da; pb = pa; da = d; pa = k; } else if (d < db) { db = d; pb = k; } }
      out[0] = pa; out[1] = pb; out[2] = (db - da) / (2 * Math.hypot(seeds[pa].x - seeds[pb].x, seeds[pa].y - seeds[pb].y)); // exact distance to the a|b bisector
      return out;
    };
    const tmp3 = [0, 0, 0], SMP = [];
    const landF = new Float32Array(NPL), cntF = new Float32Array(NPL);
    for (let y = 0; y < 48; y++) for (let x = 0; x < 64; x++) {
      const X = ((x + 0.5) / 64) * Lx, Y = ((y + 0.5) / 48) * Ly, [wx, wy] = warp(X, Y), q = pwarp(X, Y);
      plateOf(q[0], q[1], tmp3);
      const land = skel(wx, wy) > 0;
      cntF[tmp3[0]]++; if (land) landF[tmp3[0]]++;
      SMP.push(tmp3[0], tmp3[1], tmp3[2], land ? 1 : 0);
    }
    for (let k = 0; k < NPL; k++) landF[k] = cntF[k] ? landF[k] / cntF[k] : seeds[k].side > 0 ? 0.5 : 0;
    const pairInfo = {};
    function pairOf(i, j) {
      const key = i < j ? i * 8 + j : j * 8 + i;
      if (pairInfo[key]) return pairInfo[key];
      const A = seeds[Math.min(i, j)], B = seeds[Math.max(i, j)];
      let ex = B.x - A.x, ey = B.y - A.y; const el = Math.hypot(ex, ey); ex /= el; ey /= el;
      const dvx = A.vx - B.vx, dvy = A.vy - B.vy, conv = dvx * ex + dvy * ey, shear = -dvx * ey + dvy * ex;
      let t = Math.abs(conv) > Math.abs(shear) * 0.7 ? (conv > 0 ? BT.CONV : BT.DIV) : BT.TRANS;
      const ia = Math.min(i, j), ib = Math.max(i, j);
      const over = A.side !== B.side ? (A.side > 0 ? ia : ib) : landF[ia] >= landF[ib] ? ia : ib;
      const cross = A.side !== B.side;
      if (t === BT.CONV && ((cross && style === 'collision') || (landF[ia] > 0.3 && landF[ib] > 0.3))) t = BT.COLL;
      return (pairInfo[key] = { type: t, conv, over, ex, ey });
    }
    if (style === 'hotspot') for (let k = 0; k < NPL; k++) for (let l = k + 1; l < NPL; l++) pairOf(k, l).type = BT.TRANS;
    // guarantee at least one convergent / collisional belt on land (except oceanic hot-spot settings)
    if (style !== 'hotspot') {
      let ok = false;
      const near = {};
      for (let k = 0; k < SMP.length; k += 4) {
        if (!SMP[k + 3]) continue;
        const P_ = pairOf(SMP[k], SMP[k + 1]), sgn = SMP[k] === P_.over ? 1 : -1, s = SMP[k + 2] * sgn;
        if ((P_.type === BT.CONV || P_.type === BT.COLL) && s > -sigM && s < sC + 1.5 * sigP) ok = true;
        if (SMP[k + 2] < 0.18 * Lx + 2 * sigP) { const key = Math.min(SMP[k], SMP[k + 1]) * 8 + Math.max(SMP[k], SMP[k + 1]); near[key] = (near[key] || 0) + 1; }
      }
      if (!ok) {
        let bk = -1, bc = 0;
        for (const key in near) if (near[key] > bc) { bc = near[key]; bk = +key; }
        if (bk >= 0) {
          const P_ = pairInfo[bk] || pairOf(bk >> 3, bk & 7), ia = bk >> 3, ib = bk & 7;
          P_.conv = rng.range(4, 8);
          P_.type = landF[ia] > 0.3 && landF[ib] > 0.3 ? BT.COLL : BT.CONV;
          P_.forced = true;
        }
      }
    }

    const Wp = big ? clamp(0.9 * sigP, 150, 700) : clamp(0.24 * Lx, 20, 120);   // plateau width
    const Ap = clamp(3300 * dynF, 2000, 4500);
    const Hpk = (big ? 4300 : 1800) * hS * dynF;
    const plateau = (style === 'collision' && Lx >= 800) || (style === 'arc' && big);
    const shelfW = clamp(0.06 * Lx, 6, 90), slopeW = Math.max(30, 0.12 * Lx), Lr = clamp(0.12 * Lx, 8, 260);
    const lamA = clamp(Lx / 40, 2, 30); // anisotropic coastal noise wavelength (km)
    const lamB = clamp(0.3 * Lx, 30, 1400), subH = (big ? 650 : 220) * hS, rimH = (big ? 380 : 140) * hS; // basins / bulges
    const capH = 160 * hS * dynF, ridgeH = (big ? 900 : 520) * hS;
    const lamR = clamp(Lx / 6, 12, 500);
    const foldW = clamp(0.012 * Lx, 6, 60);               // fold wavelength across strike (km)
    const crat0 = Math.max(0.1 * Lx, sC + 1.1 * sigP), crat1 = crat0 + 0.14 * Lx; // craton transition (scale-adaptive)
    const fb0 = -Math.max(120, 0.09 * Lx), fb1 = -Math.max(35, 0.012 * Lx);      // foreland basin (s range, km)
    const stD = 1.5 * sigP + 60;
    const btW = Math.max(30, 0.07 * Lx);
    // old (Palaeozoic) orogenic belts preserved on the cratons: strike, wavelength
    const oA = rng() * Math.PI, oc_ = Math.cos(oA), os_ = Math.sin(oA), lamO = clamp(Lx / 24, 20, 180);
    const OC0 = oc(0.08 * Lx, 4), OC1 = oc(0.32 * lamR, 5), OC2 = oc(0.45 * lamA, 4), OC3 = oc(0.5 * lamR, 6), OC4 = oc(1.6 * lamO, 4), OC5 = oc(30, 3), OC6 = oc(foldW, 4), OC7 = oc(lamA, 3), OC8 = oc(lamO, 5), OC9 = oc(lamR / 1.7, 5); // octave counts (hoisted)
    const P = { z: 0, R: 0, U: 0, st: 0, pl: 0, bt: 0, s: 0, land: 0 };
    const pq = [0, 0, 0];

    // uplift and stress contributed by the boundary between plate pa and its neighbour k at signed distance s (km)
    const upl = { U: 0, st: 0, fm: 0 };
    function uplift(PI_, s, al, dl) {
      let U = 0, st = 0, fm = 0;
      const rid = nzT.ridged(s / foldW, al / (3 * foldW), OC6); // folds elongated along strike
      // along-strike segmentation: height ±30 %, width ±25 % over 2–3 σ+ (no uniform ribbon)
      const amp = 0.8 + 0.55 * nzT.fbm(al / (2.2 * sigP) + 17.3, 3.3 + PI_.ex, 3), wid = 0.82 + 0.5 * nzT.fbm(al / (2.8 * sigP) + 5.1, 9.1 + PI_.ey, 2);
      const sgP = sigP * wid, sgM = sigM * (0.6 + 0.4 * wid);
      if (PI_.type === BT.CONV) {
        const cv = clamp(PI_.conv / 6, 0.4, 1.4);
        st = clamp(PI_.conv / 6, 0, 1.4) * Math.exp(-Math.abs(s) / stD);
        U = Hpk * amp * Math.sqrt(cv) * Math.exp(-(((s - sC) / (s < sC ? sgM : sgP)) ** 2)) * (0.62 + 0.7 * rid);
        if (s < 40 && dl < 0) U -= 3200 * cv * Math.exp(-(((s + 25) / 28) ** 2)); // trench
        if (plateau) {
          const pw = smooth(sC - 0.2 * sigM, sC + 0.9 * sigM, s) * smooth(sC + Wp + 0.8 * sigM, sC + Wp - 0.3 * sigM, s);
          U = Math.max(U, Ap * 0.9 * pw * (1 - 0.2 * clamp((s - sC) / Wp, 0, 1)) * (1 + 0.05 * nzT.n2(al / 140, s / 90)));
          fm = smooth(sC + Wp + 30, sC + Wp + 110, s) * smooth(sC + Wp + 420, sC + Wp + 250, s);
          U -= 420 * fm; // retro-arc foreland
        }
      } else if (PI_.type === BT.COLL) {
        st = clamp(PI_.conv / 6, 0, 1.4) * Math.exp(-Math.abs(s) / (stD * 1.2));
        U = Hpk * amp * 1.05 * Math.exp(-(((s - sC) / (s < sC ? sgM : sgP)) ** 2)) * (0.6 + 0.75 * rid);
        if (plateau) {
          const pw = smooth(sC, sC + 1.1 * sigM, s) * smooth(sC + Wp + 0.9 * sigM, sC + Wp - 0.2 * sigM, s);
          U = Math.max(U, Ap * pw * (1 - 0.18 * clamp((s - sC) / Wp, 0, 1)) * (1 + 0.05 * nzT.n2(al / 150, s / 90)));
        }
        fm = smooth(fb0 - 0.4 * Math.abs(fb0), fb0, s) * smooth(fb1, 2.5 * fb1, s);
        U -= 480 * fm; // foreland basin in front of the orogen
      } else if (PI_.type === BT.DIV) {
        st = -clamp(-PI_.conv / 4, 0.2, 1) * Math.exp(-Math.abs(s) / 200);
        if (dl >= 0) { const rw = clamp(0.01 * Lx, 12, 45); U = (-700 * dynF * Math.exp(-((s / rw) ** 2)) + 600 * dynF * Math.exp(-(((Math.abs(s) - 2.2 * rw) / (1.2 * rw)) ** 2)) * (0.6 + 0.8 * rid)) * amp; }
        else U = 1800 * Math.exp(-((s / 110) ** 2)); // mid-ocean ridge
      } else if (PI_.type === BT.TRANS && style !== 'hotspot') {
        st = 0.2 * Math.sign(PI_.conv) * Math.exp(-Math.abs(s) / 120);
        U = 420 * dynF * Math.exp(-((s / 40) ** 2)) * (nzT.n2(al / 60, s / 18) + 0.3 * rid) - 160 * Math.exp(-((s / 6) ** 2));
      }
      upl.U = U; upl.st = st; upl.rid = rid; upl.fm = fm;
      return upl;
    }
    const reachC = sC + Math.max(Wp + 2 * sigM, 2.6 * sigP) + 200, reachO = 360; // influence range of a boundary (km)
    const d2 = new Float64Array(NPL);

    function evalPoint(X, Y) {
      const [wx, wy] = warp(X, Y);
      const q = pwarp(X, Y);
      let pa = 0;
      for (let k = 0; k < NPL; k++) { d2[k] = (q[0] - seeds[k].x) ** 2 + (q[1] - seeds[k].y) ** 2; if (d2[k] < d2[pa]) pa = k; }
      const dl = skel(wx, wy) + 0.06 * Lx * nzC.fbm(wx / (Lx * 0.08), wy / (Lx * 0.08), OC0); // land distance (km), fractal coast
      // every boundary of the host plate pa contributes (exact bisector distance) → orogens keep their full width
      // even where the second-nearest plate changes; U = strongest uplift + deepest subsidence
      let Umax = -1e9, Umin = 1e9, fmX = 0, st = 0, sMin = 1e9, sNear = 0, ptNear = null, sDom = 0, ptDom = null, uDom = -1e9, rid = 0.45, alN = 0;
      for (let k = 0; k < NPL; k++) {
        if (k === pa) continue;
        const A = seeds[pa], B = seeds[k], sr = (d2[k] - d2[pa]) / (2 * Math.hypot(A.x - B.x, A.y - B.y));
        const PI_ = pairOf(pa, k);
        const s = PI_.type === BT.CONV || PI_.type === BT.COLL ? (pa === PI_.over ? sr : -sr) : pa > k ? sr : -sr;
        if (sr < sMin) { sMin = sr; sNear = s; ptNear = PI_; alN = q[0] * -PI_.ey + q[1] * PI_.ex; }
        if (sr > (PI_.type === BT.CONV || PI_.type === BT.COLL ? reachC : reachO)) continue;
        const al = q[0] * -PI_.ey + q[1] * PI_.ex; // along-strike coordinate of this boundary
        const r = uplift(PI_, s, al, dl);
        if (r.U > Umax) Umax = r.U;
        if (r.U < Umin) Umin = r.U;
        if (r.fm > fmX) fmX = r.fm;
        if (Math.abs(r.st) > Math.abs(st)) st = r.st;
        if (r.U > uDom) { uDom = r.U; sDom = s; ptDom = PI_; rid = r.rid; }
      }
      let U = Umax > -1e8 ? Math.max(Umax, 0) + Math.min(Umin, 0) : 0;
      if (!ptDom || uDom < 300) { ptDom = ptNear; sDom = sNear; }
      const s = sDom, PI_ = ptDom, al = alN;
      const c = bigF * smooth(crat0, crat1, sMin); // craton coefficient: far from every boundary
      // rock hardness R = clamp(0.5 + 0.95·fBm(1.7p + 0.35r))
      const R = clamp(0.5 + 0.95 * nzR.fbm(1.7 * W.px * (lw / lamR) + 0.35 * W.rx, 1.7 * W.py * (lw / lamR) + 0.35 * W.ry, OC9), 0, 1);
      // strong uplift builds land: the coastline skeleton is pushed seaward under the orogen (continental backbone)
      const dlE = dl + (U > 0 ? 0.12 * Lx * smooth(700, 3000, U) : 0);
      let z;
      if (dlE >= 0) z = 6 + 240 * (1 - Math.exp(-dlE / Lr)) * (0.6 + 0.4 * c);
      else z = -12 - 190 * smooth(0, shelfW, -dlE) - 3600 * smooth(shelfW, shelfW + slopeW, -dlE);
      if (dlE < 0) U *= smooth(-slopeW * 2, 0, dlE) * 0.6 + 0.4 * (U < 0 ? 1 : smooth(-slopeW, 0, dlE));
      // young-orogen relief, damped on the cratons; cratons keep shields and low hills
      // hard-rock blocks: sharp lithological boundary blk = smoothstep(0.60, 0.67, R) → mesa / cuesta scarps,
      // small relief suppressed on the cap rock
      const blk = smooth(0.6, 0.67, R);
      const relief = (nzT.fbm(wx / (lamR * 0.5), wy / (lamR * 0.5), OC3) * (0.4 + 0.6 * (1 - R)) + 0.6 * (rid - 0.45) * R) * (1 - c) * 520 * dynF * hS * (1 - 0.6 * blk) + nzT.fbm(wx / 30 + 3, wy / 30, OC5) * 70 * c;
      z += U * (1 - 0.85 * c) + (dlE > -shelfW ? relief : relief * 0.3);
      if (dlE > 0) {
        const landIn = smooth(0, Math.max(6, 0.02 * Lx), dlE);
        z += blk * capH * landIn;
        // subsiding basins (trough of bf) and their peripheral bulge
        const bf = nzB.fbm(wx / lamB, wy / lamB, 4);
        z += landIn * (-subH * smooth(-0.2, -0.42, bf) + rimH * Math.exp(-(((bf + 0.1) / 0.08) ** 2)));
        // sharp ridge crests: (0.25 + 0.9·dyn)·ridge², on mountain belts (and weakly elsewhere)
        const rg = nzT.ridged(wx / (lamR * 0.32) + 4.4, wy / (lamR * 0.32) - 2.1, OC1);
        z += (0.25 + 0.9 * dyn) * rg * rg * ridgeH * (0.15 * (1 - c) + smooth(150, 1600, U));
      }
      // old orogenic belts (Appalachian / Ural type, 400–1 500 m): low-frequency strike-parallel ridges on the cratons,
      // separated by broad sedimentary plains
      if (c > 0.01 && dlE > 0) {
        const ou = wx * oc_ + wy * os_, ov = -wx * os_ + wy * oc_;
        const belt = smooth(0.1, 0.42, nzO.fbm(ou / (lamO * 9), ov / (lamO * 3), 3));
        const rr = nzO.ridged(ou / (lamO * 3.2), ov / lamO, OC8);
        const shield = 0.5 + 0.5 * nzO.fbm(wx / (lamO * 1.6) + 9, wy / (lamO * 1.6), OC4);
        const oldH = Math.min(1400, 350 * belt + belt * belt * 800 * (0.55 + 0.6 * rr)) + 160 * shield * shield * (1 - belt);
        z += c * oldH * smooth(0, Math.max(8, 0.03 * Lx), dlE) * dynF;
      }
      // anisotropic coastal ridges (4:1 along strike) near sea level → sharp peninsulas, narrow straits
      const an = nzA.fbm(al / (4 * lamA), (q[0] * nx + q[1] * ny) / lamA, OC7);
      z += 260 * an * (1 - smooth(0, 300, Math.abs(z))) * (1 - smooth(0.025 * Lx, 0.07 * Lx, Math.abs(dlE))); // only along the coast
      // coastRough: high-frequency ridged noise only near sea level (|h| < 0.07 ZU = 280 m) → rias, capes, skerries
      const cr = nzK.ridged(wx / (lamA * 0.45), wy / (lamA * 0.45), OC2);
      z += 150 * hS * (cr - 0.38) * (1 - smooth(0, 280, Math.abs(z)));
      // foreland basin floor 12–28 m (molasse plain in front of the orogen)
      if (dlE > 0 && fmX > 0.01) z = lerp(z, 12 + 16 * (0.5 + 0.5 * nzB.n2(wx / 90 + 7, wy / 90)), 0.9 * fmX);
      if (dlE >= 0) z = Math.max(z, 5); // dry land never below sea level (no sub-sea inland basins / lakes)
      P.z = softTop(z); P.R = R; P.U = U; P.st = st; P.pl = pa; P.bt = Math.abs(s) < btW || (PI_.type === BT.CONV || PI_.type === BT.COLL) && s > -sigM && s < sC + sigP ? PI_.type : BT.NONE; P.s = s; P.land = dlE;
      return P;
    }

    const n = N;
    const z_base = new Float32Array(n), rock_hard = new Float32Array(n), uplift_U = new Float32Array(n), stress = new Float32Array(n);
    const plateId = new Uint8Array(n), btype = new Uint8Array(n), sdist = new Float32Array(n);
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      const i = y * GW + x, p = evalPoint((x + 0.5) * dxk, (y + 0.5) * dxk);
      z_base[i] = p.z; rock_hard[i] = p.R; uplift_U[i] = p.U; stress[i] = p.st; plateId[i] = p.pl; btype[i] = p.bt; sdist[i] = p.s;
    }
    const z_base_pad = new Float32Array(NP), dxc = G.dxc_m / 1000;
    for (let y = 0; y < Hpad; y++) for (let x = 0; x < Wpad; x++) z_base_pad[y * Wpad + x] = evalPoint((x - Px + 0.5) * dxc, (y - Py + 0.5) * dxc).z;

    // ---- volcanoes (arc front, rift axis, hotspot); radius capped by the map size: R ≤ min(32 km, 0.11 L_map)
    const volcanoes = [];
    const Rcap = Math.min(32, 0.11 * Lx);
    const want = style === 'hotspot' ? rng.int(1, 3) : big ? rng.int(6, 11) : rng.int(2, 5);
    const minSep = big ? 70 : Math.max(6, Lx * 0.12);
    const arcBand = big ? clamp(0.25 * sigP, 25, 80) : 10;
    for (let tries = 0; tries < 4000 && volcanoes.length < want; tries++) {
      const x = rng.range(4, GW - 5), y = rng.range(4, GH - 5), i = (y | 0) * GW + (x | 0), s = sdist[i];
      if (z_base[i] < (style === 'hotspot' ? -400 : 20)) continue;
      let ok, vt;
      if (style === 'hotspot') { ok = skel(...warp(x * dxk, y * dxk)) > 0.4 * Lx * 0.05; vt = 'shield'; }
      else if (btype[i] === BT.CONV || btype[i] === BT.COLL || Math.abs(s - sC) < arcBand * 1.5) {
        ok = Math.abs(s - (sC + (big ? 25 : 8))) < arcBand && (style !== 'collision' || rng() < 0.15); vt = rng() < 0.2 ? 'caldera' : 'strato';
      }
      else if (btype[i] === BT.DIV) { ok = Math.abs(s) < 30; vt = z_base[i] > 0 && rng() < 0.5 ? 'rift' : rng() < 0.6 ? 'shield' : 'strato'; }
      else ok = false;
      if (!ok) continue;
      if (volcanoes.some((v) => Math.hypot(v.x - x, v.y - y) * dxk < minSep)) continue;
      let Rk = vt === 'rift' ? rng.range(10, 25) : vt === 'shield' ? (style === 'hotspot' ? Lx * rng.range(0.08, 0.12) : rng.range(12, 30)) : vt === 'caldera' ? rng.range(7, 16) : rng.range(5, 12) * (big ? 1.2 : 0.8);
      Rk = clamp(Rk, Math.min(3, Rcap), Rcap);
      const hm = vt === 'rift' ? rng.range(500, 1100) : vt === 'shield' ? rng.range(1200, 3200) * (style === 'hotspot' ? 1 : 0.6) : vt === 'caldera' ? rng.range(700, 1500) : rng.range(1300, 2800) * (big ? 1 : 0.7);
      const ea = rng() * 6.2832;
      volcanoes.push({ x, y, type: vt, R_km: Rk, h_m: hm * clamp(Rk / 8, 0.45, 1), act: rng() < 0.55 ? rng.range(0.5, 1) : rng.range(0, 0.35),
        ea: vt === 'rift' ? Math.atan2(nx, -ny) : ea, ee: vt === 'rift' ? rng.range(0.3, 0.42) : rng.range(0.62, 0.9), sx: rng.range(0, 100), sy: rng.range(0, 100), ng: rng.range(4.5, 7.5) });
    }
    // profile with a warped, asymmetric metric and radial gullies (ridge noise in the azimuth)
    const cone = (v, ox, oy) => {
      const R_ = v.R_km, wq = 0.16 * R_;
      const X = ox + wq * nzV.n2(ox / (0.45 * R_) + v.sx, oy / (0.45 * R_) + v.sy), Y = oy + wq * nzV.n2(ox / (0.45 * R_) + v.sy, oy / (0.45 * R_) - v.sx);
      const al = X * Math.cos(v.ea) + Y * Math.sin(v.ea), ac = -X * Math.sin(v.ea) + Y * Math.cos(v.ea);
      const d = Math.hypot(al > 0 || v.type === 'rift' ? al * v.ee : al, ac), t = d / R_;  // the flank toward ea is stretched (lava apron)
      if (t >= 1) return 0;
      let hgt;
      if (v.type === 'shield') hgt = v.h_m * Math.pow(1 - t * t, 1.5);
      else if (v.type === 'rift') hgt = v.h_m * Math.pow(1 - t * t, 1.5) * (1 - 0.35 * Math.exp(-((ac / (0.06 * R_)) ** 2))); // fissure ridge with an axial graben
      else if (v.type === 'caldera') { const rim = v.h_m * Math.pow(1 - t, 1.4); hgt = t < 0.38 ? rim - v.h_m * 0.55 * smooth(0.38, 0.25, t) : rim; }
      else hgt = v.h_m * Math.pow(1 - t, 1.7) - (t < 0.05 ? 60 * (1 - t / 0.05) : 0);
      const th = Math.atan2(ac, al), g = 1 - Math.abs(nzV.n2(Math.cos(th) * v.ng + v.sx + 0.9 * t, Math.sin(th) * v.ng + v.sy + 0.4 * t));
      const gully = g * g * g * g; // narrow radial valleys
      hgt *= 1 - 0.32 * gully * smooth(0.12, 0.5, t) * smooth(1, 0.8, t);
      return hgt * smooth(1, 0.82, t); // soft foot → no stamp rim
    };
    for (const v of volcanoes) {
      const rC = Math.ceil(v.R_km / dxk / 0.62) + 2;
      for (let y = Math.max(0, (v.y | 0) - rC); y <= Math.min(GH - 1, (v.y | 0) + rC); y++)
        for (let x = Math.max(0, (v.x | 0) - rC); x <= Math.min(GW - 1, (v.x | 0) + rC); x++) {
          const i = y * GW + x, h = cone(v, (x + 0.5 - v.x) * dxk, (y + 0.5 - v.y) * dxk);
          if (h) z_base[i] = softTop(Math.max(z_base[i], z_base[i] * 0.3) + h);
        }
      const vx = (v.x + 0.5) / CF - 0.5 + Px, vy = (v.y + 0.5) / CF - 0.5 + Py, rP = Math.ceil(v.R_km / dxc / 0.62) + 1;
      for (let y = Math.max(0, (vy | 0) - rP); y <= Math.min(Hpad - 1, (vy | 0) + rP); y++)
        for (let x = Math.max(0, (vx | 0) - rP); x <= Math.min(Wpad - 1, (vx | 0) + rP); x++) {
          const h = cone(v, (x - vx) * dxc, (y - vy) * dxc);
          if (h) z_base_pad[y * Wpad + x] = softTop(Math.max(z_base_pad[y * Wpad + x], z_base_pad[y * Wpad + x] * 0.3) + h);
        }
    }
    // ---- high-resolution hydraulic erosion (Beyer 2015) AFTER the volcanoes → dendritic ridges, dissected valleys
    const nDrops = Math.round(120000 + 80000 * dyn);
    const ero = dropletErosion(z_base, GW, GH, nDrops, Lab.RNG(seed + 19), (1000 * Math.sqrt(Math.max(0.05, dxk))) / Math.sqrt(G.kzE), rock_hard, 3); // kz: effective gradient
    // ---- geothermal heat (°C): active volcanoes and rift axes
    const geothermal = new Float32Array(n);
    for (let i = 0; i < n; i++) if (btype[i] === BT.DIV) geothermal[i] = 1.0 * Math.exp(-Math.abs(sdist[i]) / 60);
    for (const v of volcanoes) {
      const rC = Math.ceil((3 * v.R_km) / dxk);
      for (let y = Math.max(0, (v.y | 0) - rC); y <= Math.min(GH - 1, (v.y | 0) + rC); y++)
        for (let x = Math.max(0, (v.x | 0) - rC); x <= Math.min(GW - 1, (v.x | 0) + rC); x++) {
          const d = Math.hypot(x + 0.5 - v.x, y + 0.5 - v.y) * dxk;
          geothermal[y * GW + x] += 2.5 * v.act * Math.exp(-d / (2 * v.R_km));
        }
    }
    // ---- fault / boundary polylines: zero contour of the signed bisector distance between each plate pair
    const faultLines = [];
    if (style !== 'hotspot') {
      const f = new Float32Array(n);
      for (let pa = 0; pa < NPL; pa++) for (let pb = pa + 1; pb < NPL; pb++) {
        let any = false;
        for (let i = 0; i < n; i++) { const v = plateId[i] === pa ? -1 : plateId[i] === pb ? 1 : 3; if (v === 1) any = true; f[i] = v * Math.max(0.01, Math.abs(sdist[i])); }
        if (!any) continue;
        const PI_ = pairOf(pa, pb);
        for (const pl of Lab.contours(f, GW, GH, 0)) {
          let cur = [];
          for (let k = 0; k < pl.length; k += 2) {
            const i = clamp(Math.round(pl[k + 1]), 0, GH - 1) * GW + clamp(Math.round(pl[k]), 0, GW - 1);
            const okp = Math.abs(sdist[i]) < 3 * dxk + 2;
            if (okp) cur.push(pl[k], pl[k + 1]);
            if ((!okp || k + 2 >= pl.length) && cur.length >= 6) { faultLines.push({ pts: cur, type: PI_.type }); cur = []; }
            else if (!okp) cur = [];
          }
        }
      }
    }
    return { z_base, z_base_pad, rock_hard, uplift_U, stress, plateId, btype, sdist, faultLines, volcanoes, geothermal,
      style, nTect: { nx, ny, tx, ty }, nPlates: NPL, erodedDroplet: ero.eroded, scales: { sigP, sigM, sC, crat0, crat1 } };
  }

  /* ======================= LAYER 2 — atmosphere / ocean circulation, 12-month climate ======================= */
  // Vectors are geographic (u east, v north, m/s). Grid rows grow southward, so a northward step is −y.
  const esat = (T) => 6.112 * Math.exp((17.67 * T) / (T + 243.5)); // Magnus (hPa)
  const wsatOf = (T) => 2.2 * esat(clamp(T, -40, 40));            // column water-vapour capacity (mm)
  // zonal belts (trade winds / westerlies / polar easterlies) as continuous functions of latitude (deg)
  function belts(phiDeg) {
    const a = Math.abs(phiDeg), sg = phiDeg >= 0 ? 1 : -1;
    let u, v;
    if (a < 30) { const s = Math.sin((Math.PI * a) / 30); u = -6.5 * s; v = -sg * 2.6 * s; }
    else if (a < 60) { const s = Math.sin((Math.PI * (a - 30)) / 30); u = 9 * s; v = sg * 1.4 * s; }
    else { const s = Math.sin((Math.PI * (a - 60)) / 30); u = -4 * s; v = -sg * 1.2 * s; }
    return [u, v];
  }
  // mean annual sea-level temperature by latitude (°C) and its climatological meridional gradient (°C/m, northward)
  const Tzonal = (phi) => 27 - 32 * Math.sin(phi) ** 2;
  const dTzonal = (phi) => (-64 * Math.sin(phi) * Math.cos(phi)) / R_E;

  // distance (km) to the nearest cell where mask = 1 (chamfer 3-4)
  function chamfer(mask, w, h, cellKm) {
    const d = new Float32Array(w * h), BIG = 1e9;
    for (let i = 0; i < w * h; i++) d[i] = mask[i] ? 0 : BIG;
    const a = cellKm, b = cellKm * Math.SQRT2;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + a);
      if (y > 0) { v = Math.min(v, d[i - w] + a); if (x > 0) v = Math.min(v, d[i - w - 1] + b); if (x < w - 1) v = Math.min(v, d[i - w + 1] + b); }
      d[i] = v;
    }
    for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x; let v = d[i];
      if (x < w - 1) v = Math.min(v, d[i + 1] + a);
      if (y < h - 1) { v = Math.min(v, d[i + w] + a); if (x < w - 1) v = Math.min(v, d[i + w + 1] + b); if (x > 0) v = Math.min(v, d[i + w - 1] + b); }
      d[i] = v;
    }
    return d;
  }

  /* Non-divergent projection of a velocity field (u east, v north; grid rows grow southward) on the sea cells of a
     w×h grid: ∇²p = ∇·c with zero flux through every land face (Jacobi, `iters` sweeps), c ← c − ∇p, then c = 0 on land
     and the coast-normal component c·n removed (n = ∇(land fraction), pointing landward). In place. */
  function projectFlow(u, v, sea, w, h, iters, openEdge) {
    const n = w * h, div = new Float32Array(n), p = new Float32Array(n), p2 = new Float32Array(n);
    const fu = (i, j) => (sea[i] && sea[j] ? 0.5 * (u[i] + u[j]) : 0), fv = (i, j) => (sea[i] && sea[j] ? 0.5 * (v[i] + v[j]) : 0);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!sea[i]) continue;
      div[i] = fu(i, i + 1) - fu(i, i - 1) + fv(i, i - w) - fv(i, i + w); // east − west + north − south (grid units)
    }
    for (let it = 0; it < iters; it++) {
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (!sea[i]) { p2[i] = 0; continue; }
        let s = 0, c = 0;
        if (sea[i + 1]) { s += p[i + 1]; c++; } if (sea[i - 1]) { s += p[i - 1]; c++; }
        if (sea[i - w]) { s += p[i - w]; c++; } if (sea[i + w]) { s += p[i + w]; c++; }
        p2[i] = c ? (s - div[i]) / c : 0;
      }
      p.set(p2);
    }
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!sea[i]) { u[i] = 0; v[i] = 0; continue; }
      const pE = sea[i + 1] ? p[i + 1] : p[i], pW = sea[i - 1] ? p[i - 1] : p[i], pN = sea[i - w] ? p[i - w] : p[i], pS = sea[i + w] ? p[i + w] : p[i];
      u[i] -= (pE - pW) / 2; v[i] -= (pN - pS) / 2;
      // coast: remove the component toward land (c·n = 0 on the boundary)
      const lx = (sea[i - 1] ? 0 : -1) + (sea[i + 1] ? 0 : 1), ly = (sea[i - w] ? 0 : 1) + (sea[i + w] ? 0 : -1); // landward, north = +
      const ll = Math.hypot(lx, ly);
      if (ll > 0) { const nx = lx / ll, ny = ly / ll, cn = u[i] * nx + v[i] * ny; u[i] -= cn * nx; v[i] -= cn * ny; }
    }
    const edge = (i) => { if (!openEdge || !sea[i]) { u[i] = 0; v[i] = 0; } }; // open map border: keep the outer flow
    for (let x = 0; x < w; x++) { edge(x); edge((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { edge(y * w); edge(y * w + w - 1); }
  }

  function layer2(seed, L0, L1) {
    const G = L0.gridMeta, dxc = G.dxc_m, dxcK = dxc / 1000, dx = G.dx_m;
    const zP = L1.z_base_pad, nzC = Lab.Noise(seed + 21);
    const landP = new Float32Array(NP), seaP = new Uint8Array(NP);
    for (let i = 0; i < NP; i++) { landP[i] = zP[i] > 0 ? 1 : 0; seaP[i] = zP[i] <= 0 ? 1 : 0; }
    const rL = (km) => clamp(Math.round(km / dxcK), 1, 40);
    const Lland = blur(landP, Wpad, Hpad, rL(600), 2);                  // large-scale land fraction
    const cont = new Float32Array(NP);                                     // continentality 0…1
    const Lmid = blur(landP, Wpad, Hpad, rL(350), 2);
    for (let i = 0; i < NP; i++) cont[i] = landP[i] * smooth(0.35, 0.95, Lmid[i]);
    const dCoast = chamfer(landP, Wpad, Hpad, dxcK);                      // km from the nearest land (sea cells)
    const dSea = chamfer(seaP, Wpad, Hpad, dxcK);                         // km from the nearest sea (land cells)
    const latDeg = (y) => L0.lat_y[y] / DEG;
    // insolation, annual mean and seasonal anomaly (lagged ~1 month) per pad row
    const Qm = new Float32Array(MONTHS * Hpad), Qann = new Float32Array(Hpad);
    for (let y = 0; y < Hpad; y++) {
      let s = 0;
      for (let m = 0; m < MONTHS; m++) { const q = insolation(L0.lat_y[y], L0.solarDecl_m[m]); Qm[m * Hpad + y] = q; s += q; }
      Qann[y] = s / 12;
    }
    const Qlag = (m, y, k) => k * Qm[m * Hpad + y] + (1 - k) * Qm[((m + 11) % 12) * Hpad + y];

    /* ---- 1. 12-month global wind W_g,m (pad grid) ---- */
    const gU = Array.from({ length: MONTHS }, () => new Float32Array(NP)), gV = Array.from({ length: MONTHS }, () => new Float32Array(NP));
    const mU = Array.from({ length: MONTHS }, () => new Float32Array(NP)), mV = Array.from({ length: MONTHS }, () => new Float32Array(NP)); // monsoon part
    const gLx = new Float32Array(NP), gLy = new Float32Array(NP); // ∇L_land (per 600 km, north = −y)
    for (let y = 0; y < Hpad; y++) for (let x = 0; x < Wpad; x++) {
      const i = y * Wpad + x, xl = Math.max(0, x - 1), xr = Math.min(Wpad - 1, x + 1), yu = Math.max(0, y - 1), yd = Math.min(Hpad - 1, y + 1);
      gLx[i] = ((Lland[y * Wpad + xr] - Lland[y * Wpad + xl]) / ((xr - xl) * dxcK)) * 600;
      gLy[i] = -((Lland[yd * Wpad + x] - Lland[yu * Wpad + x]) / ((yd - yu) * dxcK)) * 600;
      const gm = Math.hypot(gLx[i], gLy[i]);
      if (gm > 1) { gLx[i] /= gm; gLy[i] /= gm; }
    }
    const monA = 6 * smooth(250, 1500, G.L_map_km); // monsoons need a large land mass
    const lamN = Math.max(400, 0.8 * G.L_map_km); // transient highs/lows wavelength (km)
    for (let m = 0; m < MONTHS; m++) {
      const dec = (0.5 * L0.solarDecl_m[m] + 0.5 * L0.solarDecl_m[(m + 11) % 12]) / DEG; // belts lag the sun
      for (let y = 0; y < Hpad; y++) {
        const ph = latDeg(y), [ub, vb] = belts(ph - 0.45 * dec);
        const sm = clamp((Qlag(m, y, 0.6) - Qann[y]) / 140, -1, 1); // + summer, − winter (hemisphere-aware)
        for (let x = 0; x < Wpad; x++) {
          const i = y * Wpad + x, X = (x - Px) * dxcK, Y = (y - Py) * dxcK;
          // curl noise (transient pressure systems): u = ∂ψ/∂y_n, v = −∂ψ/∂x
          const e = 0.15, sx = X / lamN, sy = Y / lamN, k = m * 0.37;
          const pc = nzC.n2(sx + k, sy), px = nzC.n2(sx + e + k, sy), py = nzC.n2(sx + k, sy + e);
          const cu = (-(py - pc) / e) * 1.6, cv = (-(px - pc) / e) * 1.6;
          mU[m][i] = monA * sm * gLx[i]; mV[m][i] = monA * sm * gLy[i];
          gU[m][i] = ub + mU[m][i] + cu;
          gV[m][i] = vb + mV[m][i] + cv;
        }
      }
    }

    /* ---- 2. steady wind-driven gyres: Stommel (1948)  −r∇²ψ − β ∂ψ/∂x = −(∇×τ)_z / (ρ0 H0), ψ = 0 on land.
       Non-dimensionalised by the padded domain width L (x' = x/L, ε = δ_S/L, ψ' = ψ / (F0 L²)), started from the
       Sverdrup interior solution (integrated westward from each eastern shore) and relaxed by SOR (140 sweeps). ---- */
    const H0 = 250, Ldom = Wpad * dxc, deltaS = Math.max(2 * dxc, 0.035 * Ldom); // western boundary-layer width δ_S = r/β (m)
    const tx = new Float32Array(NP), ty = new Float32Array(NP);
    for (let i = 0; i < NP; i++) {
      let u = 0, v = 0;
      for (let m = 0; m < MONTHS; m++) { u += gU[m][i]; v += gV[m][i]; }
      u /= 12; v /= 12;
      const sp = Math.hypot(u, v);
      tx[i] = RHO_A * CD * sp * u; ty[i] = RHO_A * CD * sp * v;
    }
    const F = new Float32Array(NP), psi = new Float32Array(NP);
    let F0 = 1e-30;
    for (let y = 1; y < Hpad - 1; y++) for (let x = 1; x < Wpad - 1; x++) {
      const i = y * Wpad + x;
      const curl = (ty[i + 1] - ty[i - 1]) / (2 * dxc) + (tx[i + Wpad] - tx[i - Wpad]) / (2 * dxc); // ∂τy/∂x − ∂τx/∂y_n
      const r = Math.max(L0.beta_y[y], 4e-12) * deltaS;
      F[i] = curl / (RHO_0 * H0 * r);
      if (seaP[i]) F0 = Math.max(F0, Math.abs(F[i]));
    }
    const hN = dxc / Ldom, eps = deltaS / Ldom, Fn = new Float32Array(NP);
    for (let i = 0; i < NP; i++) Fn[i] = F[i] / F0;                       // F' (dimensionless forcing)
    // Sverdrup start: ∂ψ'/∂x' = ε F'  →  ψ'(x) = −ε ∫_x^{x_E} F' dx'
    for (let y = 1; y < Hpad - 1; y++) {
      let acc = 0;
      for (let x = Wpad - 2; x >= 1; x--) {
        const i = y * Wpad + x;
        if (!seaP[i]) { acc = 0; continue; }
        acc -= eps * Fn[i] * hN; psi[i] = acc;
      }
    }
    const aw = hN / (2 * eps), h2e = hN * hN, om = 1.6; // ε∇'²ψ' + ∂ψ'/∂x' = εF'  (ω ≥ 1.8 diverges: non-symmetric)
    for (let it = 0; it < 140; it++) {
      for (let y = 1; y < Hpad - 1; y++) for (let x = 1; x < Wpad - 1; x++) {
        const i = y * Wpad + x;
        if (!seaP[i]) continue;
        const g = (psi[i + 1] * (1 + aw) + psi[i - 1] * (1 - aw) + psi[i - Wpad] + psi[i + Wpad] - Fn[i] * h2e) / 4;
        psi[i] += om * (g - psi[i]);
      }
    }
    const psiS = F0 * Ldom * Ldom; // back to m²/s
    for (let i = 0; i < NP; i++) psi[i] *= psiS;
    const cPu = new Float32Array(NP), cPv = new Float32Array(NP);
    for (let y = 1; y < Hpad - 1; y++) for (let x = 1; x < Wpad - 1; x++) {
      const i = y * Wpad + x;
      if (!seaP[i]) continue;
      cPu[i] = (psi[i + Wpad] - psi[i - Wpad]) / (2 * dxc);   // −∂ψ/∂y_n = +∂ψ/∂y_grid
      cPv[i] = (psi[i + 1] - psi[i - 1]) / (2 * dxc);         // ∂ψ/∂x
    }

    /* ---- 3. monthly Ekman drift & coastal upwelling (forced by the previous month's wind) ---- */
    const offx = new Float32Array(NP), offy = new Float32Array(NP);
    for (let i = 0; i < NP; i++) { const l = Math.hypot(gLx[i], gLy[i]) + 1e-9; offx[i] = -gLx[i] / l; offy[i] = -gLy[i] / l; }
    const fMin = 2.5e-5, M0 = 0.6, DE = 25;
    const curU = [], curV = [], dTs = [], upw = [];
    const tmpA = new Float32Array(NP);
    for (let m = 0; m < MONTHS; m++) {
      const pm = (m + 11) % 12, cu = new Float32Array(NP), cv = new Float32Array(NP), up = new Float32Array(NP), dT = new Float32Array(NP);
      for (let y = 0; y < Hpad; y++) {
        const f0 = L0.coriolis_y[y], f = (f0 >= 0 ? 1 : -1) * Math.max(Math.abs(f0), fMin);
        for (let x = 0; x < Wpad; x++) {
          const i = y * Wpad + x;
          if (!seaP[i]) continue;
          const u = gU[pm][i], v = gV[pm][i], sp = Math.hypot(u, v), tX = RHO_A * CD * sp * u, tY = RHO_A * CD * sp * v;
          const MEx = tY / (RHO_0 * f), MEy = -tX / (RHO_0 * f);
          cu[i] = cPu[i] + MEx / DE; cv[i] = cPv[i] + MEy / DE;
          up[i] = clamp((MEx * offx[i] + MEy * offy[i]) / M0, 0, 1) * Math.exp(-dCoast[i] / 70);
          dT[i] = -110 * 86400 * cv[i] * dTzonal(L0.lat_y[y]); // poleward flow carries warm water
        }
      }
      // c = c_ψ + Ekman(m−1) → non-divergent projection with no flow into land (Jacobi, 55 sweeps)
      projectFlow(cu, cv, seaP, Wpad, Hpad, 60);
      for (let y = 0; y < Hpad; y++) for (let x = 0; x < Wpad; x++) { const i = y * Wpad + x; if (seaP[i]) dT[i] = -110 * 86400 * cv[i] * dTzonal(L0.lat_y[y]); }
      // spread the anomaly along the stream lines (semi-Lagrangian smoothing), then add upwelling cooling
      const stepS = (1.2 * dxc) / 0.5;
      for (let it = 0; it < 6; it++) {
        tmpA.set(dT);
        for (let y = 0; y < Hpad; y++) for (let x = 0; x < Wpad; x++) {
          const i = y * Wpad + x;
          if (!seaP[i]) continue;
          const bx = x - (cu[i] * stepS) / dxc, by = y + (cv[i] * stepS) / dxc;
          dT[i] = 0.45 * tmpA[i] + 0.55 * samp(tmpA, Wpad, Hpad, bx, by);
        }
      }
      for (let i = 0; i < NP; i++) dT[i] = seaP[i] ? clamp(dT[i] - 3.8 * up[i], -5, 5) : 0;
      curU.push(cu); curV.push(cv); upw.push(up); dTs.push(dT);
    }

    /* ---- 4. temperature (pad grid for the moisture model; base grid for the surface) ---- */
    // sea-surface anomaly diffused onto the coast (decays inland over ~ 60–150 km)
    const dTland = dTs.map((d) => {
      const s = blur(d, Wpad, Hpad, rL(120), 2), wgt = blur(seaP, Wpad, Hpad, rL(120), 2);
      for (let i = 0; i < NP; i++) s[i] = wgt[i] > 0.02 ? (s[i] / wgt[i]) * Math.exp(-dSea[i] / 150) : 0;
      return s;
    });
    const Tpad = Array.from({ length: MONTHS }, () => new Float32Array(NP));
    const Tsl = (m, y, i) => {
      const k = seaP[i] ? 0.35 : 0.6 + 0.2 * cont[i];
      const kap = 0.022 + 0.06 * cont[i];
      return Tzonal(L0.lat_y[y]) + kap * (Qlag(m, y, k) - Qann[y]) - 2.5 * cont[i];
    };
    for (let m = 0; m < MONTHS; m++) for (let y = 0; y < Hpad; y++) for (let x = 0; x < Wpad; x++) {
      const i = y * Wpad + x;
      Tpad[m][i] = Tsl(m, y, i) + (seaP[i] ? dTs[m][i] : dTland[m][i]) - 0.0065 * Math.max(0, zP[i]);
    }
    // base grid: same terms, lapse rate on z_base, geothermal heat, slope insolation
    const zB = L1.z_base, temp_m = new Float32Array(MONTHS * N);
    const slopeIns = new Float32Array(N);
    for (let y = 1; y < GH - 1; y++) {
      const phi = latOfBase(L0, y), eqF = phi >= 0 ? 1 : -1, wl = smooth(8, 40, Math.abs(phi / DEG));
      for (let x = 1; x < GW - 1; x++) {
        const i = y * GW + x;
        const gyS = (zB[i + GW] - zB[i - GW]) / (2 * dx); // ∂z/∂(southward)
        // equator-facing slopes (south-facing in the north) receive more sun (≈ ±2 °C on steep slopes)
        slopeIns[i] = zB[i] > 0 ? 2.0 * wl * clamp(-eqF * gyS * 3, -1, 1) : 0;
      }
    }
    // mass-elevation effect (Massenerhebung): broad high plateaus heat the air above them, mostly in summer
    // ΔT = (1.0 + 0.6·summer)·10⁻³·max(0, z̄ − 1000) with z̄ the ≈ 60 km mean elevation (capped at 6 °C)
    const zMass = blur(Float32Array.from(zB, (v) => Math.max(0, v)), GW, GH, clamp(Math.round(60000 / dx), 2, 24), 2);
    const summ = new Float32Array(MONTHS);
    for (let m = 0; m < MONTHS; m++) summ[m] = 0.5 + 0.5 * Math.cos((2 * Math.PI * (m - (L0.gridMeta.lat_c >= 0 ? 6 : 0))) / 12);
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      const i = y * GW + x, px = Px + (x + 0.5) / CF - 0.5, py = Py + (y + 0.5) / CF - 0.5, zm = Math.max(0, zMass[i] - 1000);
      for (let m = 0; m < MONTHS; m++) {
        const tSea = samp(Tpad[m], Wpad, Hpad, px, py) + 0.0065 * Math.max(0, samp(zP, Wpad, Hpad, px, py));
        temp_m[m * N + i] = tSea - 0.0065 * Math.max(0, zB[i]) + L1.geothermal[i] + slopeIns[i] + Math.min(6, (1 + 0.6 * summ[m]) * 1e-3 * zm);
      }
    }

    /* ---- 5. local wind: the rotational part (planetary belts + transient highs/lows) is blocked by the mountains
       (transmittance 1 − 0.85·smoothstep(400, 2600, z)) and made non-divergent (Helmholtz, 60 Jacobi sweeps) → it
       detours around ranges; the divergent monsoon part is kept apart, only damped by elevation, then added back. ---- */
    const lU = [], lV = [], pr = new Float32Array(NP), pr2 = new Float32Array(NP), dv = new Float32Array(NP);
    const trans = new Float32Array(NP);
    for (let i = 0; i < NP; i++) trans[i] = 1 - 0.85 * smooth(400, 2600, zP[i]);
    for (let m = 0; m < MONTHS; m++) {
      const u = new Float32Array(NP), v = new Float32Array(NP);
      for (let i = 0; i < NP; i++) { const k = trans[i] * (landP[i] ? 0.8 : 1); u[i] = (gU[m][i] - mU[m][i]) * k; v[i] = (gV[m][i] - mV[m][i]) * k; }
      for (let y = 1; y < Hpad - 1; y++) for (let x = 1; x < Wpad - 1; x++) {
        const i = y * Wpad + x;
        dv[i] = (u[i + 1] - u[i - 1]) / 2 + (-(v[i - Wpad] - v[i + Wpad])) / 2; // ∂u/∂x + ∂v/∂y_n (grid units)
      }
      pr.fill(0);
      for (let it = 0; it < 60; it++) {
        for (let y = 1; y < Hpad - 1; y++) for (let x = 1; x < Wpad - 1; x++) {
          const i = y * Wpad + x;
          pr2[i] = (pr[i - 1] + pr[i + 1] + pr[i - Wpad] + pr[i + Wpad] - dv[i]) / 4;
        }
        pr.set(pr2);
      }
      for (let y = 1; y < Hpad - 1; y++) for (let x = 1; x < Wpad - 1; x++) {
        const i = y * Wpad + x, k = trans[i];
        u[i] -= ((pr[i + 1] - pr[i - 1]) / 2) * k;
        v[i] -= (-(pr[i + Wpad] - pr[i - Wpad]) / 2) * k; // ∂p/∂y_n = −∂p/∂y_grid
      }
      for (let i = 0; i < NP; i++) { const k = trans[i]; u[i] += mU[m][i] * k; v[i] += mV[m][i] * k; } // monsoon (elevation-damped only)
      lU.push(u); lV.push(v);
    }

    /* ---- 6. moisture transport: semi-Lagrangian advection, 150 steps per month ---- */
    let W = new Float32Array(NP), Wn = new Float32Array(NP); const Pacc = new Float32Array(NP);
    const precPad = [], humPad = [];
    const wsat = new Float32Array(NP), keep = new Float32Array(NP), relax = new Float32Array(NP), rate = new Float32Array(NP), lsk = new Float32Array(NP), effS = new Float32Array(NP);
    const bi = new Int32Array(NP), bfx = new Float32Array(NP), bfy = new Float32Array(NP), edge = new Uint8Array(NP);
    for (let y = 0; y < Hpad; y++) for (let x = 0; x < Wpad; x++) edge[y * Wpad + x] = x === 0 || y === 0 || x === Wpad - 1 || y === Hpad - 1 ? 1 : 0;
    const STEPS = 150, KO = 2e-6, EPS = 0.3; // EPS: precipitation efficiency of orographic / lapse condensation; // KO: column condensation per m/s of ascent (≈ few % extraction, Smith & Barstad 2004 efficiency)
    for (let m = 0; m < MONTHS; m++) {
      const u = lU[m], v = lV[m];
      let vmax = 1;
      for (let i = 0; i < NP; i++) vmax = Math.max(vmax, Math.abs(u[i]), Math.abs(v[i]));
      const dt = Math.min((1.4 * dxc) / vmax, 6 * 3600);
      for (let y = 0; y < Hpad; y++) for (let x = 0; x < Wpad; x++) {
        const i = y * Wpad + x, T = Tpad[m][i];
        // back-trace of the semi-Lagrangian step (fixed within a month) → precomputed bilinear stencil
        const bx = clamp(x - (u[i] * dt) / dxc, 0, Wpad - 1.0001), by = clamp(y + (v[i] * dt) / dxc, 0, Hpad - 1.0001);
        bi[i] = (by | 0) * Wpad + (bx | 0); bfx[i] = bx - (bx | 0); bfy[i] = by - (by | 0);
        const ws = (wsat[i] = wsatOf(T)), dT = dTs[m][i];
        effS[i] = clamp(1 + 0.09 * dT, 0.45, 1.3);                  // warm water → unstable, efficient rain; cold → stable
        keep[i] = ws * (seaP[i] ? 0.72 : 0.42);                       // evaporation target (sea 72 % / land 42 % RH)
        relax[i] = Math.min(1, ((seaP[i] ? 1 + 0.07 * dT : 0.25) / 86400) * dt);
        const xl = Math.max(0, x - 1), xr = Math.min(Wpad - 1, x + 1), yu = Math.max(0, y - 1), yd = Math.min(Hpad - 1, y + 1);
        const zx = (Math.max(0, zP[y * Wpad + xr]) - Math.max(0, zP[y * Wpad + xl])) / ((xr - xl) * dxc);
        const zy = -(Math.max(0, zP[yd * Wpad + x]) - Math.max(0, zP[yu * Wpad + x])) / ((yd - yu) * dxc);
        const oro = Math.min(1.2, Math.max(0, u[i] * zx + v[i] * zy)) * KO; // upslope ascent w (≤ 1.2 m/s) → condensation rate (1/s)
        const gdiv = (gU[m][y * Wpad + xr] - gU[m][y * Wpad + xl]) / ((xr - xl) * dxc) + (gV[m][yu * Wpad + x] - gV[m][yd * Wpad + x]) / ((yd - yu) * dxc);
        const aphi = Math.abs(latDeg(y));
        const syn = 1.5e-6 * smooth(28, 42, aphi) * (1.15 - 0.3 * clamp((Qlag(m, y, 0.6) - Qann[y]) / 140, -1, 1)); // mid-latitude cyclones (stronger in winter)
        const cnv = Math.min(2.5e-6, Math.max(0, -gdiv) * 0.8) + smooth(20, 28, T) * 0.8e-6 + syn; // convergence + tropical convection + synoptic ascent
        rate[i] = (1 - Math.exp(-(EPS * oro + cnv) * dt)) * effS[i];
        lsk[i] = (1 - Math.exp(-dt / 21600)) * effS[i] * EPS;
      }
      if (m === 0) for (let i = 0; i < NP; i++) W[i] = wsat[i] * 0.6;
      Pacc.fill(0);
      for (let st = 0; st < STEPS; st++) {
        const acc = st >= STEPS - 50;
        for (let i = 0; i < NP; i++) {
          let w;
          if (edge[i]) w = keep[i];
          else { const k = bi[i], fx = bfx[i], a = W[k] + (W[k + 1] - W[k]) * fx, b = W[k + Wpad] + (W[k + Wpad + 1] - W[k + Wpad]) * fx; w = a + (b - a) * bfy[i]; }
          const ws = wsat[i];
          if (w < keep[i]) w += (keep[i] - w) * relax[i];
          const ex = w - 0.78 * ws;
          const p = (ex > 0 ? ex * lsk[i] : 0) + w * rate[i];
          w -= p;
          Wn[i] = w;
          if (acc) Pacc[i] += p;
        }
        const tw = W; W = Wn; Wn = tw;
      }
      const secs = MDAY[m] * 86400, P = new Float32Array(NP), H = new Float32Array(NP);
      for (let i = 0; i < NP; i++) { P[i] = (Pacc[i] / (50 * dt)) * secs; H[i] = clamp(W[i] / wsat[i], 0, 1); }
      const rf = Math.round(15 / dxcK); // hydrometeor drift over the fall-out time (≈ 15 km)
      if (rf >= 1) blur(P, Wpad, Hpad, rf, 1, P);
      precPad.push(P); humPad.push(H);
    }
    // base-grid precipitation: bicubic from the pad grid × fine-scale orographic enhancement (windward / lee)
    const precip_m = new Float32Array(MONTHS * N), pet_m = new Float32Array(MONTHS * N);
    const zBc = blur(zB, GW, GH, CF, 1), ofac = new Float32Array(N), rfB = clamp(Math.round(6000 / dx), 1, 12);
    for (let m = 0; m < MONTHS; m++) {
      const u = lU[m], v = lV[m];
      // sub-grid orographic factor: windward ascent w (m/s) of the unresolved relief, drifted over ≈ 6 km of fall-out
      for (let y = 1; y < GH - 1; y++) for (let x = 1; x < GW - 1; x++) {
        const i = y * GW + x, px = Px + (x + 0.5) / CF - 0.5, py = Py + (y + 0.5) / CF - 0.5;
        const wu = samp(u, Wpad, Hpad, px, py), wv = samp(v, Wpad, Hpad, px, py);
        const zx = (Math.max(0, zB[i + 1]) - Math.max(0, zB[i - 1]) - (Math.max(0, zBc[i + 1]) - Math.max(0, zBc[i - 1]))) / (2 * dx);
        const zy = -(Math.max(0, zB[i + GW]) - Math.max(0, zB[i - GW]) - (Math.max(0, zBc[i + GW]) - Math.max(0, zBc[i - GW]))) / (2 * dx);
        ofac[i] = clamp(1 + 2.5 * (wu * zx + wv * zy), 0.65, 1.5);
      }
      blur(ofac, GW, GH, rfB, 2, ofac);
      for (let y = 1; y < GH - 1; y++) for (let x = 1; x < GW - 1; x++) {
        const i = y * GW + x, px = Px + (x + 0.5) / CF - 0.5, py = Py + (y + 0.5) / CF - 0.5;
        precip_m[m * N + i] = Math.max(0, cubic(precPad[m], Wpad, Hpad, px, py)) * ofac[i];
      }
      for (let i = 0; i < N; i++) pet_m[m * N + i] = (58.93 / 12) * clamp(temp_m[m * N + i], 0, 30);
    }
    // edge rows/columns copy their neighbour
    for (let m = 0; m < MONTHS; m++) {
      const o = m * N;
      for (let x = 0; x < GW; x++) { precip_m[o + x] = precip_m[o + GW + x]; precip_m[o + (GH - 1) * GW + x] = precip_m[o + (GH - 2) * GW + x]; }
      for (let y = 0; y < GH; y++) { precip_m[o + y * GW] = precip_m[o + y * GW + 1]; precip_m[o + y * GW + GW - 1] = precip_m[o + y * GW + GW - 2]; }
    }

    /* ---- crop the padded fields to the map (Wc × Hc) ---- */
    const crop = (src, dst, off) => { for (let y = 0; y < Hc; y++) for (let x = 0; x < Wc; x++) dst[off + y * Wc + x] = src[(y + Py) * Wpad + x + Px]; };
    const wind_m = new Float32Array(MONTHS * 2 * NC), curr_m = new Float32Array(MONTHS * 2 * NC);
    const sst_anom_m = new Float32Array(MONTHS * NC), upwelling_m = new Float32Array(MONTHS * NC), humidity_m = new Float32Array(MONTHS * NC);
    for (let m = 0; m < MONTHS; m++) {
      crop(lU[m], wind_m, (m * 2) * NC); crop(lV[m], wind_m, (m * 2 + 1) * NC);
      crop(curU[m], curr_m, (m * 2) * NC); crop(curV[m], curr_m, (m * 2 + 1) * NC);
      crop(dTs[m], sst_anom_m, m * NC); crop(upw[m], upwelling_m, m * NC); crop(humPad[m], humidity_m, m * NC);
    }
    const psi_c = new Float32Array(NC); crop(psi, psi_c, 0);
    // sea / advection fog (0…1): humid air over cold (upwelling) water, carried a few cells onshore by the wind
    const fog_m = new Float32Array(MONTHS * NC);
    for (let m = 0; m < MONTHS; m++) {
      const o = m * NC, f0 = new Float32Array(NC);
      for (let i = 0; i < NC; i++) f0[i] = smooth(-0.8, -3.5, sst_anom_m[o + i]) * smooth(0.55, 0.9, humidity_m[o + i]);
      for (let y = 0; y < Hc; y++) for (let x = 0; x < Wc; x++) {
        const i = y * Wc + x, u = wind_m[2 * m * NC + i], v = wind_m[(2 * m + 1) * NC + i], sp = Math.hypot(u, v) + 1e-6;
        const ux = x - (u / sp) * 1.5, uy = y + (v / sp) * 1.5;
        fog_m[o + i] = Math.max(f0[i], 0.6 * samp(f0, Wc, Hc, ux, uy));
      }
    }
    return { wind_m, curr_m, sst_anom_m, upwelling_m, temp_m, precip_m, humidity_m, pet_m, fog_m, psi: psi_c };
  }

  /* ======================= LAYER 3 — hydrology, landform evolution, coastal processes ======================= */
  // D∞ facets (Tarboton 1997): for facet k, e1 = cardinal neighbour, e2 = diagonal neighbour
  const DF = [[1, 0, 1, -1], [0, -1, 1, -1], [0, -1, -1, -1], [-1, 0, -1, -1], [-1, 0, -1, 1], [0, 1, -1, 1], [0, 1, 1, 1], [1, 0, 1, 1]];

  /* D∞ on surface F: for every cell the two receivers (r1, r2), the share of r1 (p1) and the flow angle θ
     (rad, 0 = east, counter-clockwise in map orientation, north up) */
  function dinf(F, w, h, dxm, sink, r1, r2, p1, theta, slp) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      r1[i] = -1; r2[i] = -1; p1[i] = 1; theta[i] = 0; slp[i] = 0;
      if (sink[i]) continue;
      const z0 = F[i];
      let best = -1, bs = 0, bk = 0, br = 0;
      for (let k = 0; k < 8; k++) {
        const f = DF[k], x1 = x + f[0], y1 = y + f[1], x2 = x + f[2], y2 = y + f[3];
        if (x1 < 0 || y1 < 0 || x1 >= w || y1 >= h || x2 < 0 || y2 < 0 || x2 >= w || y2 >= h) continue;
        const s1 = (z0 - F[y1 * w + x1]) / dxm, s2 = (F[y1 * w + x1] - F[y2 * w + x2]) / dxm;
        let r = Math.atan2(s2, s1), s;
        if (r < 0) { r = 0; s = s1; } else if (r > Math.PI / 4) { r = Math.PI / 4; s = (z0 - F[y2 * w + x2]) / (dxm * Math.SQRT2); } else s = Math.hypot(s1, s2);
        if (s > bs) { bs = s; best = k; br = r; bk = k; }
      }
      if (best < 0) { // flat or pit on the filled surface (should not happen with ε): drain to the lowest neighbour
        let lo = z0, lj = -1;
        for (let d = 0; d < 8; d++) { const xx = x + NB8X[d], yy = y + NB8Y[d]; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const j = yy * w + xx; if (F[j] < lo) { lo = F[j]; lj = j; } }
        r1[i] = lj; continue;
      }
      const f = DF[bk], a1 = (Math.PI / 4 - br) / (Math.PI / 4);
      r1[i] = (y + f[1]) * w + x + f[0]; r2[i] = (y + f[3]) * w + x + f[2]; p1[i] = a1;
      // angle of the flow vector in map orientation (y north = −row)
      const vx = a1 * f[0] + (1 - a1) * f[2], vy = -(a1 * f[1] + (1 - a1) * f[3]);
      let th = Math.atan2(vy, vx); if (th < 0) th += 2 * Math.PI;
      theta[i] = th; slp[i] = bs;
      if (a1 < 0.5) { const t = r1[i]; r1[i] = r2[i]; r2[i] = t; p1[i] = 1 - a1; } // r1 = main receiver
    }
  }

  function hydroLandforms(seed, L0, L1, L2) {
    const G = L0.gridMeta, dx = G.dx_m, dxk = dx / 1000, cellA = dxk * dxk, n = N;
    const nzH = Lab.Noise(seed + 31);
    const R = L1.rock_hard;
    /* ---- 1. annual climate sums and Turc–Pike runoff ---- */
    const Pyr = new Float32Array(n), PETyr = new Float32Array(n), Qyr = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let p = 0, e = 0;
      for (let m = 0; m < MONTHS; m++) { p += L2.precip_m[m * n + i]; e += L2.pet_m[m * n + i]; }
      Pyr[i] = p; PETyr[i] = e;
      const r = p / Math.max(e, 50);
      Qyr[i] = p / Math.sqrt(1 + 1 / (r * r + 1e-9)); // Q = P / (1 + (P/PET)^−2)^0.5  (mm/yr)
    }
    const m3s = (cellA * 1e6) / 1000 / 31557600; // (mm/yr over one cell) → m³/s
    /* ---- 2. landform evolution: implicit stream power (Braun & Willett 2013) + Exner deposition, 5 iterations ---- */
    const z = Float32Array.from(L1.z_base);
    const F = new Float32Array(n), order = new Int32Array(n), rec = new Int32Array(n), rdist = new Float32Array(n);
    const A = new Float32Array(n), Qc = new Float32Array(n), sed = new Float32Array(n), qs = new Float32Array(n), zOld = new Float32Array(n);
    const ocean = new Uint8Array(n), heap = Heap(n);
    const Ke = 0.035, Kc = 0.0025;
    for (let it = 0; it < 5; it++) {
      oceanBFS(z, GW, GH, ocean);
      priorityFlood(z, GW, GH, ocean, 0.02, F, heap, order);
      for (let i = 0; i < n; i++) {
        rec[i] = -1;
        if (ocean[i]) continue;
        const x = i % GW, y = (i / GW) | 0;
        let bs = 0;
        for (let d = 0; d < 8; d++) {
          const xx = x + NB8X[d], yy = y + NB8Y[d];
          if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue;
          const j = yy * GW + xx, s = (F[i] - F[j]) / NB8D[d];
          if (s > bs) { bs = s; rec[i] = j; rdist[i] = NB8D[d] * dxk; }
        }
      }
      for (let i = 0; i < n; i++) { A[i] = cellA; Qc[i] = Qyr[i] * m3s; }
      for (let k = n - 1; k >= 0; k--) { const i = order[k], r = rec[i]; if (r >= 0) { A[r] += A[i]; Qc[r] += Qc[i]; } }
      zOld.set(z);
      // implicit incision on the filled surface, lowest cells first
      for (let k = 0; k < n; k++) {
        const i = order[k], r = rec[i];
        if (r < 0 || z[i] <= 0 && ocean[i]) continue;
        const c = Ke * (0.2 + 1.6 * (1 - R[i])) * Math.sqrt(A[i]) / rdist[i];
        const fN = (F[i] + c * F[r]) / (1 + c);
        if (fN < z[i]) z[i] = Math.max(fN, F[r]);
        F[i] = Math.min(F[i], Math.max(fN, F[r] + 1e-3));
      }
      // Exner: carry the eroded volume downstream, deposit what exceeds the capacity Kc·A·S (fans), and 90 % in
      // depressions deeper than 6 m (basin floors); highest cells first
      qs.fill(0);
      for (let k = n - 1; k >= 0; k--) {
        const i = order[k], r = rec[i];
        let q = qs[i] + Math.max(0, zOld[i] - z[i]) * cellA;          // (m·km²)
        const dep = F[i] - z[i];
        if (!ocean[i] && dep > 6) { const d = Math.min(q * 0.9, dep * cellA); z[i] += d / cellA; sed[i] += d / cellA; q -= d; }
        else if (r >= 0 && !ocean[i]) {
          const S = Math.max(0, (z[i] - z[r]) / (rdist[i] * 1000)), cap = Kc * A[i] * S * cellA * 10;
          if (q > cap) { const room = Math.max(0, (z[r] + S * 0.4 * rdist[i] * 1000) - z[i] + 2); const d = Math.min((q - cap) * 0.5, room * cellA); z[i] += d / cellA; sed[i] += d / cellA; q -= d; }
        } else if (ocean[i]) { // shelf deposition near the coast (deltaic platform, feeds DeltaRCM below)
          const d = Math.min(q * 0.35, Math.max(0, -2 - z[i]) * cellA * 0.25); z[i] += d / cellA; sed[i] += d / cellA; q -= d;
        }
        if (r >= 0) qs[r] += q;
      }
      // hillslope diffusion above the threshold slope (≈ 35°)
      for (let y = 1; y < GH - 1; y++) for (let x = 1; x < GW - 1; x++) {
        const i = y * GW + x;
        if (z[i] <= 0) continue;
        const lap = (z[i - 1] + z[i + 1] + z[i - GW] + z[i + GW]) / 4 - z[i], s = Math.abs(lap) / dx;
        if (s > 0.25) z[i] += lap * 0.25;
      }
    }
    const sedFlux = qs; // last sediment flux (m·km²) — used for the delta / spit supply

    /* ---- 3. annual wind (climate grid) & wave exposure: 16-direction fetch × onshore wind ---- */
    const wAt = (x, y, m) => { // local wind at base coords (m/s), m = 0…11
      const cx = (x + 0.5) / CF - 0.5, cy = (y + 0.5) / CF - 0.5;
      return [samp(L2.wind_m.subarray((m * 2) * NC, (m * 2 + 1) * NC), Wc, Hc, cx, cy), samp(L2.wind_m.subarray((m * 2 + 1) * NC, (m * 2 + 2) * NC), Wc, Hc, cx, cy)];
    };
    oceanBFS(z, GW, GH, ocean);
    const expo = new Float32Array(n), cliff = new Float32Array(n), dune = new Float32Array(n), ria = new Float32Array(n), barrier = new Uint8Array(n);
    const DIRS = 16, fetchMax = Math.min(120, Math.round(400 / dxk));
    const coastal = (i) => { const x = i % GW, y = (i / GW) | 0; for (let d = 0; d < 8; d += 2) { const xx = x + NB8X[d], yy = y + NB8Y[d]; if (xx >= 0 && yy >= 0 && xx < GW && yy < GH && ocean[yy * GW + xx]) return true; } return false; };
    const exposure = () => {
      expo.fill(0);
      for (let i = 0; i < n; i++) {
        if (ocean[i] || !coastal(i)) continue;
        const x = i % GW, y = (i / GW) | 0;
        let e = 0;
        const wm = [];
        for (let m = 0; m < MONTHS; m += 3) wm.push(wAt(x, y, m));
        for (let k = 0; k < DIRS; k++) {
          const a = (2 * Math.PI * k) / DIRS, ux = Math.cos(a), uy = -Math.sin(a);
          let f = 0;
          for (let s = 1; s <= fetchMax; s++) {
            const xx = Math.round(x + ux * s), yy = Math.round(y + uy * s);
            if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) { f = fetchMax + 40; break; }
            if (!ocean[yy * GW + xx]) break;
            f = s;
          }
          if (!f) continue;
          let on = 0; // wind blowing from the sea toward the coast along −(ux, uy_north)
          for (const W of wm) on += Math.max(0, -(W[0] * ux + W[1] * -uy));
          e += (on / wm.length / 7 + 0.15) * Math.min(1, (f * dxk) / 300);
        }
        expo[i] = clamp(e / (DIRS * 0.45), 0, 1);
      }
    };
    exposure();
    // sea cliffs (Sunamura 1992): exposed soft headlands retreat, leaving a cliff on the new shore
    for (let pass = 0; pass < 2; pass++) {
      const cut = [];
      for (let i = 0; i < n; i++) if (expo[i] > 0.35 && z[i] > 12 && expo[i] * (1.1 - R[i]) > 0.3) cut.push(i);
      for (const i of cut) { z[i] = -6 - 10 * expo[i]; ocean[i] = 1; }
      oceanBFS(z, GW, GH, ocean);
      exposure();
    }
    for (let i = 0; i < n; i++) if (expo[i] > 0) cliff[i] = clamp(expo[i] * smooth(12, 90, z[i]) * (0.4 + R[i]), 0, 1);
    // rias: post-glacial transgression drowns rocky valleys with little sediment
    {
      const localMax = blur(z.map((v) => Math.max(0, v)), GW, GH, Math.max(1, Math.round(8 / dxk)), 1);
      const q = []; const seen = new Uint8Array(n);
      for (let i = 0; i < n; i++) if (ocean[i]) q.push(i);
      const Aria = Math.max(6 * cellA, 20);
      let qh = 0, lim = Math.round(25 / dxk) + 1;
      const depth = new Uint16Array(n);
      while (qh < q.length) {
        const i = q[qh++], x = i % GW, y = (i / GW) | 0;
        for (let d = 0; d < 8; d += 2) {
          const xx = x + NB8X[d], yy = y + NB8Y[d];
          if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue;
          const j = yy * GW + xx;
          if (seen[j] || ocean[j] || z[j] > 60 || A[j] < Aria || localMax[j] < 250 || sed[j] > 4 || depth[i] >= lim) continue;
          seen[j] = 1; depth[j] = depth[i] + 1; ria[j] = 1; q.push(j);
        }
      }
      for (let i = 0; i < n; i++) if (ria[i]) z[i] = -3 - 0.25 * (60 - z[i]);
      oceanBFS(z, GW, GH, ocean); exposure();
    }
    // longshore drift (CERC: Q ∝ H_b^2.5 sin 2α) builds barrier bars on gentle sandy shelves → lagoons behind them
    {
      const dOff = new Uint16Array(n).fill(65535), q = [];
      for (let i = 0; i < n; i++) if (!ocean[i]) { dOff[i] = 0; q.push(i); }
      for (let qh = 0; qh < q.length; qh++) {
        const i = q[qh], x = i % GW, y = (i / GW) | 0;
        for (let d = 0; d < 8; d += 2) { const xx = x + NB8X[d], yy = y + NB8Y[d]; if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue; const j = yy * GW + xx; if (dOff[j] > dOff[i] + 1) { dOff[j] = dOff[i] + 1; q.push(j); } }
      }
      const supply = blur(Float32Array.from(sedFlux, (v, i) => (ocean[i] ? Math.min(v, 50 * cellA) : 0)), GW, GH, Math.max(2, Math.round(30 / dxk)), 1);
      const expoS = blur(expo, GW, GH, 2, 1);
      const bw = Math.max(2, Math.min(4, Math.round(1.5 / dxk)));
      for (let i = 0; i < n; i++) {
        if (!ocean[i] || dOff[i] !== bw || z[i] < -14) continue;
        const Hb = expoS[i] * 3, drift = Math.pow(Hb, 2.5) * 0.5; // sin 2α ≈ 1/2 on average along a curved shore
        if (supply[i] * drift > 0.02 * cellA && nzH.n2((i % GW) * 0.05, ((i / GW) | 0) * 0.05) > -0.2) barrier[i] = 1;
      }
      for (let i = 0; i < n; i++) if (barrier[i]) z[i] = 1.5;
    }
    oceanBFS(z, GW, GH, ocean);
    const lagoon = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (z[i] <= 0 && !ocean[i]) {
      // enclosed sea-level water behind a barrier (only small enclosures next to a barrier count as lagoons)
      const x = i % GW, y = (i / GW) | 0;
      let nb = false;
      for (let r = 1; r <= 4 && !nb; r++) for (let d = 0; d < 8; d++) { const xx = x + NB8X[d] * r, yy = y + NB8Y[d] * r; if (xx >= 0 && yy >= 0 && xx < GW && yy < GH && barrier[yy * GW + xx]) { nb = true; break; } }
      if (nb) lagoon[i] = 1;
    }
    // coastal dunes: onshore winds on sandy, exposed shores
    for (let i = 0; i < n; i++) if (!ocean[i] && z[i] > 0 && z[i] < 40 && (expo[i] > 0.3 || barrier[i])) {
      const x = i % GW, y = (i / GW) | 0, Wn = wAt(x, y, 6), wl = Math.hypot(Wn[0], Wn[1]);
      dune[i] = clamp((expo[i] - 0.25) * 2 + (barrier[i] ? 0.6 : 0), 0, 1) * smooth(2, 7, wl) * (1 - R[i] * 0.6);
    }
    for (let i = 0; i < n; i++) if (dune[i] > 0) z[i] += dune[i] * (6 + 10 * (0.5 + 0.5 * nzH.n2((i % GW) * 0.7, ((i / GW) | 0) * 0.7)));

    /* ---- 4. lakes: Priority-Flood spill heights = z_lake; water balance decides open (fresh) or closed (salt) ---- */
    oceanBFS(z, GW, GH, ocean, lagoon);
    for (let i = 0; i < n; i++) if (lagoon[i]) ocean[i] = 1; // lagoons are sea-level outlets
    /* 4a. no giant "doughnut" lakes: a depression covering more than 8 % (continent / coast scale) or 6 % (islands,
       archipelagos) of the land is breached — its outlet path is cut down to the level at which the remaining lake
       fits the cap, so it drains toward the sea through a gorge */
    {
      const big = G.L_map_km >= 1000, cap = big ? 0.08 : 0.06;
      let landC = 0; for (let i = 0; i < n; i++) if (!ocean[i]) landC++;
      const capC = Math.max(4, Math.floor(cap * landC));
      for (let pass = 0; pass < 3; pass++) {
        const Fb = priorityFlood(z, GW, GH, ocean, 0, new Float32Array(n), heap, order);
        const seen = new Uint8Array(n), stack = new Int32Array(n);
        let breached = false;
        for (let s0 = 0; s0 < n; s0++) {
          if (seen[s0] || ocean[s0] || Fb[s0] - z[s0] <= 0.05) continue;
          const comp = [], lev = Fb[s0]; let sp = 0; stack[sp++] = s0; seen[s0] = 1;
          while (sp) {
            const i = stack[--sp]; comp.push(i);
            const x = i % GW, y = (i / GW) | 0;
            for (let d = 0; d < 8; d++) { const xx = x + NB8X[d], yy = y + NB8Y[d]; if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue; const j = yy * GW + xx; if (!seen[j] && !ocean[j] && Fb[j] - z[j] > 0.05 && Math.abs(Fb[j] - lev) < 0.5) { seen[j] = 1; stack[sp++] = j; } }
          }
          if (comp.length <= capC) continue;
          comp.sort((a, b) => z[a] - z[b]);
          const zt = z[comp[capC]];                        // lake level after breaching
          // outlet path: steepest descent on the ε-filled surface from the deepest cell out to the sea
          const Fe = priorityFlood(z, GW, GH, ocean, 0.01, new Float32Array(n), heap, null);
          let i = comp[0], cur = zt, guard = 0;
          while (!ocean[i] && guard++ < 4 * (GW + GH)) {
            if (z[i] > cur) { sed[i] -= z[i] - cur; z[i] = cur; }
            if (z[i] >= zt - 0.01 || z[i] > cur - 0.05) cur = Math.min(cur, z[i]) - 0.05;
            const x = i % GW, y = (i / GW) | 0; let lo = Fe[i], nj = -1;
            for (let d = 0; d < 8; d++) { const xx = x + NB8X[d], yy = y + NB8Y[d]; if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue; const j = yy * GW + xx; if (Fe[j] < lo) { lo = Fe[j]; nj = j; } }
            if (nj < 0) break;
            i = nj;
          }
          breached = true;
        }
        if (!breached) break;
      }
    }
    const Fs = priorityFlood(z, GW, GH, ocean, 0, new Float32Array(n), heap, order);
    // provisional accumulation of runoff on the filled surface (D8 on Fs with ε routing below)
    const Fr0 = priorityFlood(z, GW, GH, ocean, 0.01, new Float32Array(n), heap, order);
    for (let i = 0; i < n; i++) { rec[i] = -1; }
    for (let i = 0; i < n; i++) {
      if (ocean[i]) continue;
      const x = i % GW, y = (i / GW) | 0; let bs = 0;
      for (let d = 0; d < 8; d++) { const xx = x + NB8X[d], yy = y + NB8Y[d]; if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue; const j = yy * GW + xx, s = (Fr0[i] - Fr0[j]) / NB8D[d]; if (s > bs) { bs = s; rec[i] = j; } }
    }
    for (let i = 0; i < n; i++) Qc[i] = Qyr[i] * m3s;
    for (let k = n - 1; k >= 0; k--) { const i = order[k], r = rec[i]; if (r >= 0) Qc[r] += Qc[i]; }
    const lakeId = new Int32Array(n).fill(-1), lakes = [];
    {
      const minDepth = 15, minCells = Math.max(5, Math.ceil(4 / cellA)), cand = [];
      const stack = new Int32Array(n);
      for (let s0 = 0; s0 < n; s0++) {
        if (lakeId[s0] !== -1 || Fs[s0] - z[s0] <= 0.05 || ocean[s0]) continue;
        // flood the depression component (cells with Fs > z sharing the same spill height)
        const comp = [], lev = Fs[s0]; let sp = 0; stack[sp++] = s0; lakeId[s0] = -2;
        let maxD = 0;
        while (sp) {
          const i = stack[--sp]; comp.push(i); maxD = Math.max(maxD, lev - z[i]);
          const x = i % GW, y = (i / GW) | 0;
          for (let d = 0; d < 8; d++) { const xx = x + NB8X[d], yy = y + NB8Y[d]; if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue; const j = yy * GW + xx; if (lakeId[j] === -1 && !ocean[j] && Fs[j] - z[j] > 0.05 && Math.abs(Fs[j] - lev) < 0.5) { lakeId[j] = -2; stack[sp++] = j; } }
        }
        if (maxD < minDepth || comp.length < minCells) { for (const i of comp) { lakeId[i] = -3; sed[i] += Fs[i] - z[i]; z[i] = Fs[i]; } continue; } // small pits fill with sediment
        cand.push({ comp, lev, maxD });
      }
      // keep the largest basins (area × depth); the rest are filled by sediment
      cand.sort((a, b) => Math.sqrt(b.comp.length) * b.maxD - Math.sqrt(a.comp.length) * a.maxD);
      let landC = 0, lakeC = 0;
      for (let i = 0; i < n; i++) if (!ocean[i]) landC++;
      for (let ci = 0; ci < cand.length; ci++) {
        const { comp, lev } = cand[ci];
        lakeC += comp.length;
        if (ci >= 30 || (ci >= 3 && lakeC > 0.012 * landC)) { for (const i of comp) { lakeId[i] = -3; sed[i] += Fs[i] - z[i]; z[i] = Fs[i]; } continue; }
          // water balance: equilibrium area A_eq = Q_in / (E − P); the inflow is the largest accumulation in the basin
          let qin = 0, ev = 0, pr = 0;
          for (const i of comp) { qin = Math.max(qin, Qc[i]); ev += PETyr[i]; pr += Pyr[i]; }
          ev /= comp.length; pr /= comp.length;
          const Aeq = (qin * 31557600) / Math.max(1, (ev - pr) / 1000) / 1e6; // km²
          comp.sort((a, b) => z[a] - z[b]);
          let zl = lev, closed = false;
          if (ev > pr && Aeq < comp.length * cellA) {
            closed = true;
            const k = clamp(Math.floor(Aeq / cellA), 1, comp.length - 1);
            zl = Math.min(lev, z[comp[k]] + 0.5);
          }
          const id = lakes.length, cells = [];
          // realistic depth: tectonic (rift) and caldera lakes ≤ 450 m, other basin lakes ≤ 150 m (sediment infill)
          let tect = false;
          for (const i of comp) if (L1.btype[i] === BT.DIV) { tect = true; break; }
          if (!tect) for (const v of L1.volcanoes) if (v.type === 'caldera' && Math.hypot((comp[0] % GW) - v.x, ((comp[0] / GW) | 0) - v.y) * dxk < v.R_km) { tect = true; break; }
          const dCap = tect ? 450 : 150;
          for (const i of comp) {
            if (z[i] < zl - 0.3) { lakeId[i] = id; cells.push(i); if (z[i] < zl - dCap) { sed[i] += zl - dCap - z[i]; z[i] = zl - dCap; } } else lakeId[i] = -3;
          }
          if (!cells.length) continue;
          let dmax = 0; for (const i of cells) dmax = Math.max(dmax, zl - z[i]);
          lakes.push({ id, z_lake: zl, closed, salt: closed && pr / Math.max(ev, 1) < 0.6, cells: cells.length, depthMax: dmax, spill: lev, tectonic: tect });
      }
    }
    return { z, ocean, lagoon, barrier, lakeId, lakes, sed, sedFlux, Pyr, PETyr, Qyr, expo, cliff, dune, ria, m3s, wAt, heap, order, A };
  }

  /* ---- Murray & Paola (1994) cellular braided river on a local strip (rows along the reach, cols across) ---- */
  function braidStrip(nR, nC, S, rngB) {
    const bed = new Float32Array(nR * nC), q = new Float32Array(nR * nC), flux = new Float32Array(nR * nC);
    for (let r = 0; r < nR; r++) for (let c = 0; c < nC; c++) bed[r * nC + c] = -r * S + (rngB() - 0.5) * S * 0.8;
    const c0 = nC >> 1;
    for (let it = 0; it < 36; it++) {
      q.fill(0);
      q[c0] = 0.5; q[c0 - 1] = 0.25; q[c0 + 1] = 0.25;
      for (let r = 0; r < nR - 1; r++) {
        for (let c = 0; c < nC; c++) {
          const w = q[r * nC + c];
          if (w <= 1e-4) continue;
          const b0 = bed[r * nC + c];
          let s0 = 0, s1 = 0, s2 = 0;
          if (c > 0) s0 = Math.sqrt(Math.max(0, b0 - bed[(r + 1) * nC + c - 1]) / Math.SQRT2);
          s1 = Math.sqrt(Math.max(0, b0 - bed[(r + 1) * nC + c]));
          if (c < nC - 1) s2 = Math.sqrt(Math.max(0, b0 - bed[(r + 1) * nC + c + 1]) / Math.SQRT2);
          const t = s0 + s1 + s2 || 1;
          if (c > 0) q[(r + 1) * nC + c - 1] += (w * s0) / t;
          q[(r + 1) * nC + c] += (w * (s0 + s1 + s2 ? s1 : 1)) / t;
          if (c < nC - 1) q[(r + 1) * nC + c + 1] += (w * s2) / t;
        }
        // sediment flux ∝ (q·s − θ)^1.5 ; erosion where it diverges, lateral transport (bank collapse)
        for (let c = 0; c < nC; c++) {
          const i = r * nC + c, j = (r + 1) * nC + c, sl = Math.max(0, bed[i] - bed[j]);
          const qsOut = Math.pow(Math.max(0, q[i] * sl / S - 0.08), 1.5) * S * 0.12;
          bed[i] -= qsOut; bed[j] += qsOut * 0.92;
        }
        for (let c = 1; c < nC - 1; c++) { const i = (r + 1) * nC + c, l = bed[i - 1] - bed[i], rr = bed[i + 1] - bed[i]; bed[i] += 0.05 * (l + rr); }
      }
      for (let k = 0; k < nR * nC; k++) flux[k] = flux[k] * 0.6 + q[k] * 0.4;
    }
    return flux;
  }

  /* ---- reduced-complexity DeltaRCM (Liang, Voller & Paola 2015): water / sediment parcels on a local grid ---- */
  function deltaRCM(bed0, w, h, ix, iy, dirx, diry, rngD, iters) {
    const bed = Float32Array.from(bed0), flux = new Float32Array(w * h), tmp = new Float32Array(w * h);
    const DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, 1, 1, 1, 0, -1, -1, -1];
    const wt = new Float32Array(8);
    for (let it = 0; it < iters; it++) {
      tmp.fill(0);
      for (let p = 0; p < 40; p++) {
        let x = ix, y = iy, px = dirx, py = diry;
        for (let st = 0; st < w + h; st++) {
          const i = y * w + x;
          tmp[i] += 1;
          let tot = 0;
          for (let d = 0; d < 8; d++) {
            const xx = x + DX[d], yy = y + DY[d];
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) { wt[d] = 0; continue; }
            const dep = Math.max(0.05, -bed[yy * w + xx] + 0.3), dl = d & 1 ? Math.SQRT2 : 1;
            const dir = (DX[d] * px + DY[d] * py) / dl;
            wt[d] = dir > 0 ? Math.pow(dep, 1) * (0.3 + dir * dir) / dl : 0;
            tot += wt[d];
          }
          if (tot <= 0) break;
          let r = rngD() * tot, d = 0;
          while (d < 7 && r > wt[d]) { r -= wt[d]; d++; }
          const nx = x + DX[d], ny = y + DY[d];
          px = 0.7 * px + 0.3 * DX[d]; py = 0.7 * py + 0.3 * DY[d];
          const pl = Math.hypot(px, py) || 1; px /= pl; py /= pl;
          x = nx; y = ny;
          if (bed[y * w + x] < -6) break; // reached open water: the parcel spreads
        }
      }
      // sediment: deposit where the flow spreads (low flux), scour where it concentrates (channels)
      for (let i = 0; i < w * h; i++) {
        flux[i] = flux[i] * 0.7 + tmp[i] * 0.3;
        const f = tmp[i] / 40;
        if (f > 0.02) bed[i] += f > 0.35 ? -0.08 * f : 0.22 * f * (bed[i] < 0.6 ? 1 : 0.1);
      }
    }
    return { bed, flux };
  }

  function layer3(seed, L0, L1, L2, rng) {
    const G = L0.gridMeta, dx = G.dx_m, dxk = dx / 1000, cellA = dxk * dxk, n = N;
    const H = hydroLandforms(seed, L0, L1, L2);
    const { z, ocean, lagoon, lakeId, lakes, sed, sedFlux, Pyr, PETyr, Qyr, expo, m3s, wAt, heap, order } = H;
    const rngR = Lab.RNG(seed + 41);

    /* ---- 5. routing surface (lakes at their water level) and D∞ accumulation of A (km²) and Q (m³/s) ---- */
    const surf = Float32Array.from(z);
    for (let i = 0; i < n; i++) if (lakeId[i] >= 0) surf[i] = lakes[lakeId[i]].z_lake;
    const sink = new Uint8Array(n);
    for (let i = 0; i < n; i++) sink[i] = ocean[i] || lagoon[i] ? 1 : 0;
    const Fr = priorityFlood(surf, GW, GH, sink, 0.01, new Float32Array(n), heap, order);
    const r1 = new Int32Array(n), r2 = new Int32Array(n), p1 = new Float32Array(n), flow_dir = new Float32Array(n), sl = new Float32Array(n);
    dinf(Fr, GW, GH, dx, sink, r1, r2, p1, flow_dir, sl);
    const flow_acc = new Float32Array(n), Q = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      flow_acc[i] = cellA;
      Q[i] = lakeId[i] >= 0 ? ((Pyr[i] - PETyr[i]) * m3s) : Qyr[i] * m3s; // lakes lose (E − P) over their surface
    }
    for (let k = n - 1; k >= 0; k--) {
      const i = order[k];
      if (sink[i]) continue;
      const q = Math.max(0, Q[i]), a = flow_acc[i];
      if (r1[i] >= 0) { flow_acc[r1[i]] += a * p1[i]; Q[r1[i]] += q * p1[i]; }
      if (r2[i] >= 0) { flow_acc[r2[i]] += a * (1 - p1[i]); Q[r2[i]] += q * (1 - p1[i]); }
    }
    for (let i = 0; i < n; i++) if (Q[i] < 0) Q[i] = 0;
    for (const L of lakes) { L.outQ = 0; }
    // closed (endorheic) lakes have no outflow: their accumulation stops there
    const dOut = new Float32Array(n);
    for (let k = 0; k < n; k++) { const i = order[k], r = r1[i]; dOut[i] = r >= 0 && !sink[i] ? dOut[r] + dxk : 0; }

    /* ---- 6. river graph: D∞ sub-cell stream lines from channel heads, merging at confluences ---- */
    const Amin = Math.max(30, 22 * cellA);
    const isHead = new Uint8Array(n), hasUp = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (flow_acc[i] >= Amin && !sink[i] && r1[i] >= 0) hasUp[r1[i]] = 1;
    const heads = [];
    for (let i = 0; i < n; i++) if (flow_acc[i] >= Amin && !hasUp[i] && !sink[i] && lakeId[i] < 0) { isHead[i] = 1; heads.push(i); }
    // open lakes: a river leaves from the outlet (the highest-discharge rim cell that drains away from the lake)
    for (const L of lakes) {
      if (L.closed) continue;
      let best = -1, bq = 0;
      for (let i = 0; i < n; i++) {
        if (lakeId[i] !== L.id) continue;
        const r = r1[i];
        if (r >= 0 && lakeId[r] !== L.id && Q[r] > bq) { bq = Q[r]; best = r; }
      }
      if (best >= 0 && flow_acc[best] >= Amin * 0.5 && !sink[best]) { heads.push(best); L.outlet = best; L.outQ = bq; }
    }
    heads.sort((a, b) => dOut[b] - dOut[a]);
    const owner = new Int32Array(n).fill(-1), ownV = new Int32Array(n).fill(-1);
    const rivers = [];
    const vx = new Float32Array(n), vy = new Float32Array(n);
    for (let i = 0; i < n; i++) { if (r1[i] < 0 || sink[i]) continue; vx[i] = Math.cos(flow_dir[i]); vy[i] = -Math.sin(flow_dir[i]); }
    const zAt = (x, y) => samp(z, GW, GH, x, y);
    for (const h0 of heads) {
      if (owner[h0] >= 0) continue;
      const id = rivers.length, xs = [], ys = [];
      let x = h0 % GW, y = (h0 / GW) | 0, mouth = 'edge', joinTo = -1, joinV = -1, lake = -1, cell = h0, same = 0;
      for (let st = 0; st < 6 * (GW + GH); st++) {
        const cx = clamp(Math.round(x), 0, GW - 1), cy = clamp(Math.round(y), 0, GH - 1), i = cy * GW + cx;
        if (sink[i]) {
          // coastline crossing: bisect between the last vertex and here on z_topo (= 0)
          if (xs.length) { let ax = xs[xs.length - 1], ay = ys[ys.length - 1], bx = x, by = y; for (let k = 0; k < 8; k++) { const mx = (ax + bx) / 2, my = (ay + by) / 2; if (zAt(mx, my) > 0) { ax = mx; ay = my; } else { bx = mx; by = my; } } xs.push(bx); ys.push(by); }
          mouth = 'sea'; break;
        }
        if (lakeId[i] >= 0 && st > 0) { mouth = 'lake'; lake = lakeId[i]; xs.push(x); ys.push(y); break; }
        if (owner[i] >= 0 && owner[i] !== id) { mouth = 'join'; joinTo = owner[i]; joinV = ownV[i]; const R = rivers[joinTo]; xs.push(R.x[joinV]); ys.push(R.y[joinV]); break; }
        if (owner[i] < 0) { owner[i] = id; ownV[i] = xs.length; }
        xs.push(x); ys.push(y);
        if (i === cell) same++; else { same = 0; cell = i; }
        // D∞ stream line: bilinear flow vector; fall back to the main receiver when stalled or climbing
        let ux = samp(vx, GW, GH, x, y), uy = samp(vy, GW, GH, x, y);
        const ul = Math.hypot(ux, uy);
        let nx2, ny2;
        if (ul < 0.3 || same > 3) { const r = r1[i]; if (r < 0) break; nx2 = r % GW; ny2 = (r / GW) | 0; same = 0; }
        else { nx2 = x + (ux / ul) * 0.5; ny2 = y + (uy / ul) * 0.5; }
        const j = clamp(Math.round(ny2), 0, GH - 1) * GW + clamp(Math.round(nx2), 0, GW - 1);
        if (j !== i && Fr[j] > Fr[i] + 0.05 && !sink[j]) { const r = r1[i]; if (r < 0) break; nx2 = r % GW; ny2 = (r / GW) | 0; }
        if (nx2 < 0 || ny2 < 0 || nx2 > GW - 1 || ny2 > GH - 1) { mouth = 'edge'; break; }
        x = nx2; y = ny2;
      }
      if (xs.length < 3) { for (let k = 0; k < n; k++) if (owner[k] === id) owner[k] = -1; continue; }
      rivers.push({ id, x: Float32Array.from(xs), y: Float32Array.from(ys), n: xs.length, mouth, joinTo, joinV, lake, src: lakes.find((L) => L.outlet === h0) ? 'lake' : 'head' });
    }

    /* ---- 7. per-vertex hydraulics: A, Q (non-decreasing), slope, Finnegan width, depth, Strahler order ---- */
    const cellOf = (x, y) => clamp(Math.round(y), 0, GH - 1) * GW + clamp(Math.round(x), 0, GW - 1);
    for (const R of rivers) {
      const m = R.n;
      R.A = new Float32Array(m); R.Q = new Float32Array(m); R.S = new Float32Array(m); R.W = new Float32Array(m); R.h = new Float32Array(m);
      R.zb = new Float32Array(m); R.zw = new Float32Array(m); R.ord = new Uint8Array(m); R.s = new Float32Array(m);
      let a = 0, q = 0;
      for (let k = 0; k < m; k++) {
        const i = cellOf(R.x[k], R.y[k]);
        if (!sink[i]) { a = Math.max(a, flow_acc[i]); q = Math.max(q, Q[i]); }
        R.A[k] = a; R.Q[k] = q;
        R.s[k] = k ? R.s[k - 1] + Math.hypot(R.x[k] - R.x[k - 1], R.y[k] - R.y[k - 1]) * dx : 0;
      }
      for (let k = 0; k < m; k++) {
        const k0 = Math.max(0, k - 4), k1 = Math.min(m - 1, k + 4), d = Math.max(dx * 0.5, R.s[k1] - R.s[k0]);
        const S = clamp((samp(Fr, GW, GH, R.x[k0], R.y[k0]) - samp(Fr, GW, GH, R.x[k1], R.y[k1])) / d, 1e-5, 0.3);
        R.S[k] = S;
        const Qk = Math.max(0.02, R.Q[k]);
        R.W[k] = 4.3 * Math.pow(Qk, 0.42) * Math.pow(S, -0.22);       // Finnegan et al. (2005), widened dispersion
        R.h[k] = Math.max(0.3, 0.27 * Math.pow(Qk, 0.39));             // Leopold & Maddock (1953)
      }
    }
    // Strahler order: tributaries (traced later) first
    const joinsOf = rivers.map(() => []);
    for (const R of rivers) if (R.mouth === 'join') joinsOf[R.joinTo].push(R);
    const ordEnd = new Uint8Array(rivers.length);
    for (let r = rivers.length - 1; r >= 0; r--) {
      const R = rivers[r], js = joinsOf[r].slice().sort((a, b) => a.joinV - b.joinV);
      let cur = 1, jk = 0;
      if (R.src === 'lake') { const L = lakes.find((l) => l.outlet === cellOf(R.x[0], R.y[0])); cur = L && L.inOrd ? L.inOrd : 1; }
      for (let k = 0; k < R.n; k++) {
        while (jk < js.length && js[jk].joinV <= k) { const o = ordEnd[js[jk].id]; cur = o === cur ? cur + 1 : Math.max(cur, o); jk++; }
        R.ord[k] = cur;
      }
      ordEnd[r] = cur;
      if (R.mouth === 'lake' && lakes[R.lake]) lakes[R.lake].inOrd = Math.max(lakes[R.lake].inOrd || 0, cur);
    }

    /* ---- 8. river mouths: up to five DeltaRCM deltas (low wave energy, high sediment), Savenije estuaries elsewhere ---- */
    const seaRivers = rivers.filter((R) => R.mouth === 'sea' && R.Q[R.n - 1] > 1);
    const cand = seaRivers.map((R) => {
      const i = cellOf(R.x[R.n - 1], R.y[R.n - 1]), e = expo[cellOf(R.x[Math.max(0, R.n - 2)], R.y[Math.max(0, R.n - 2)])] || 0.3;
      return { R, e, score: R.Q[R.n - 1] * (1 + sedFlux[i] / (cellA * 50)) * (1 - e) };
    }).filter((c) => c.e < 0.45 && c.R.Q[c.R.n - 1] > 30).sort((a, b) => b.score - a.score).slice(0, 5);
    const deltas = [];
    for (const c of cand) {
      const R = c.R, k = R.n - 1, Wm = R.W[k];
      const Ld = clamp(70 * Wm, 3000, G.L_map_km * 1000 * 0.16);      // delta extent (m)
      const res = 72, cs = Ld / res / dx;                                // local cell in base cells
      let dxr = R.x[k] - R.x[Math.max(0, k - 6)], dyr = R.y[k] - R.y[Math.max(0, k - 6)];
      const dl = Math.hypot(dxr, dyr) || 1; dxr /= dl; dyr /= dl;
      const x0 = R.x[k] - (res * cs) / 2 + dxr * res * cs * 0.32, y0 = R.y[k] - (res * cs) / 2 + dyr * res * cs * 0.32;
      const bed0 = new Float32Array(res * res);
      for (let yy = 0; yy < res; yy++) for (let xx = 0; xx < res; xx++) bed0[yy * res + xx] = zAt(x0 + (xx + 0.5) * cs, y0 + (yy + 0.5) * cs);
      const ix = clamp(Math.round((R.x[k] - x0) / cs - 0.5), 1, res - 2), iy = clamp(Math.round((R.y[k] - y0) / cs - 0.5), 1, res - 2);
      const out = deltaRCM(bed0, res, res, ix, iy, dxr, dyr, Lab.RNG(seed + 51 + deltas.length), 46);
      const chan = new Uint8Array(res * res), land = new Uint8Array(res * res);
      let fm = 0; for (let i = 0; i < res * res; i++) fm = Math.max(fm, out.flux[i]);
      for (let i = 0; i < res * res; i++) { land[i] = out.bed[i] > 0.25 ? 1 : 0; chan[i] = out.flux[i] > fm * 0.12 && out.bed[i] < 1.2 ? 1 : 0; }
      deltas.push({ river: R.id, x0, y0, cs, w: res, h: res, bed: out.bed, chan, land, Q: R.Q[k], W: Wm });
      R.delta = deltas.length - 1;
      // the delta platform becomes land in z_topo (cell-average of the local land fraction)
      for (let yy = Math.floor(y0); yy <= Math.ceil(y0 + res * cs); yy++) for (let xx = Math.floor(x0); xx <= Math.ceil(x0 + res * cs); xx++) {
        if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue;
        let lf = 0, cnt = 0;
        for (let sy = 0; sy < 3; sy++) for (let sx = 0; sx < 3; sx++) {
          const lx = Math.floor((xx - 0.5 + (sx + 0.5) / 3 - x0) / cs), ly = Math.floor((yy - 0.5 + (sy + 0.5) / 3 - y0) / cs);
          if (lx < 0 || ly < 0 || lx >= res || ly >= res) continue;
          cnt++; lf += land[ly * res + lx];
        }
        if (cnt && lf / cnt > 0.5 && z[yy * GW + xx] < 0.8) { const i = yy * GW + xx; sed[i] += 0.8 - z[i]; z[i] = 0.8; }
      }
    }
    // Savenije (2005) exponential estuary funnel W(x) = W_r + (W_m − W_r)·exp(−x / L_b) on the other sea mouths
    for (const R of seaRivers) {
      if (R.delta !== undefined) continue;
      const k = R.n - 1, e = expo[cellOf(R.x[Math.max(0, k - 1)], R.y[Math.max(0, k - 1)])] || 0.3;
      const Wr = R.W[k], tid = clamp(1 - 0.8 * e, 0.2, 1) * rngR.range(0.6, 1.2);
      const Wm = Math.min(25000, Wr * (2 + 6 * tid)), Lb = clamp(3 * Wm, 2000, 80000);
      if (Wm < 2 * Wr) continue;
      R.estuary = { Wr, Wm, Lb };
      for (let j = k; j >= 0; j--) {
        const xd = R.s[k] - R.s[j];
        if (xd > 4 * Lb) break;
        R.W[j] = Math.max(R.W[j], Wr + (Wm - Wr) * Math.exp(-xd / Lb));
      }
    }

    /* ---- 9. braided reaches (Leopold & Wolman 1957 criterion S > 0.0125·Q^−0.44) → Murray–Paola strips ---- */
    const braids = [];
    let braidRows = 0;
    for (const R of rivers) {
      let k0 = -1;
      for (let k = 0; k <= R.n; k++) {
        const ok = k < R.n && R.W[k] > 15 && R.S[k] > 0.0125 * Math.pow(Math.max(1, R.Q[k]), -0.44) && R.S[k] < 0.02 && sed[cellOf(R.x[k], R.y[k])] > 0.5 && !R.estuary;
        if (ok && k0 < 0) k0 = k;
        if (!ok && k0 >= 0) {
          const len = k - k0;
          if (len >= 8 && braidRows + len < 1400) {
            const nC = 12, flux = braidStrip(len, nC, Math.max(1e-4, R.S[k0]) * dx * 0.5, Lab.RNG(seed + 61 + braids.length));
            braids.push({ river: R.id, v0: k0, v1: k - 1, nC, flux, hw: 1.6 }); // strip half-width = 1.6 W
            braidRows += len;
          }
          k0 = -1;
        }
      }
    }

    /* ---- 10. meanders (sine-generated curves, Langbein & Leopold 1966) and cut-off ox-bows on gentle reaches ---- */
    const oxbows = [];
    for (const R of rivers) {
      const m = R.n;
      if (m < 6) continue;
      let any = false;
      for (let k = 0; k < m; k++) if (R.S[k] < 8e-4 && R.W[k] > 10) { any = true; break; }
      if (!any) continue;
      // resample to ≤ λ/8 spacing where meandering
      const X = [], Y = [], keep = [];
      for (let k = 0; k < m - 1; k++) {
        const segm = (R.s[k + 1] - R.s[k]), lam = 11 * R.W[k], sub = R.S[k] < 8e-4 ? clamp(Math.ceil(segm / (lam / 8)), 1, 8) : 1;
        for (let t = 0; t < sub; t++) { X.push(lerp(R.x[k], R.x[k + 1], t / sub)); Y.push(lerp(R.y[k], R.y[k + 1], t / sub)); keep.push(k + t / sub); }
      }
      X.push(R.x[m - 1]); Y.push(R.y[m - 1]); keep.push(m - 1);
      const M = X.length, nX = new Float32Array(M), nY = new Float32Array(M);
      let ph = rngR() * 6.28, acc = 0, lastCrest = -99;
      for (let k = 0; k < M; k++) {
        const kf = keep[k], k0 = Math.floor(kf), t = kf - k0, kk = Math.min(m - 1, k0 + 1);
        const W = lerp(R.W[k0], R.W[kk], t), S = lerp(R.S[k0], R.S[kk], t);
        const a = Math.max(0, Math.max(0, kk - 2) - 0) >= 0 ? 1.3 * W * smooth(8e-4, 2e-4, S) * smooth(0, 3, k) * smooth(0, 3, M - 1 - k) : 0;
        const ka = Math.max(0, k - 2), kb = Math.min(M - 1, k + 2);
        let tx = X[kb] - X[ka], ty = Y[kb] - Y[ka]; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
        if (k) acc += Math.hypot(X[k] - X[k - 1], Y[k] - Y[k - 1]) * dx;
        const lam = 11 * Math.max(W, 1), arg = (2 * Math.PI * acc) / lam + ph;
        const off = (a * Math.sin(arg)) / dx;
        nX[k] = X[k] - ty * off; nY[k] = Y[k] + tx * off;
        // ox-bow: a cut-off loop beside a well-developed bend (crest of the sine)
        if (a > 40 && Math.cos(arg) < -0.97 && k - lastCrest > 6 && rngR() < 0.18 && oxbows.length < 160) {
          lastCrest = k;
          const side = Math.sign(Math.sin(arg)) || 1, cx = nX[k] - ty * side * (a * 1.6) / dx, cy = nY[k] + tx * side * (a * 1.6) / dx, rr = (lam / 4.5) / dx, pts = [];
          const a0 = Math.atan2(-tx * side, ty * side);
          for (let q = 0; q <= 12; q++) { const an = a0 - 1.9 + (3.8 * q) / 12; pts.push(cx + Math.cos(an) * rr, cy + Math.sin(an) * rr); }
          oxbows.push({ river: R.id, pts, W });
        }
      }
      // re-index the per-vertex attributes onto the resampled polyline
      const re = (arr, T) => { const o = new T(M); for (let k = 0; k < M; k++) { const kf = keep[k], k0 = Math.floor(kf), kk = Math.min(m - 1, k0 + 1); o[k] = T === Uint8Array ? arr[k0] : lerp(arr[k0], arr[kk], kf - k0); } return o; };
      const map = new Int32Array(m); { let j = 0; for (let k = 0; k < M; k++) if (keep[k] === Math.floor(keep[k])) map[keep[k]] = k, j++; }
      for (const key of ['A', 'Q', 'S', 'W', 'h', 's']) R[key] = re(R[key], Float32Array);
      R.ord = re(R.ord, Uint8Array); R.zb = new Float32Array(M); R.zw = new Float32Array(M);
      R.x = nX; R.y = nY; R.n = M; R.vmap = map;
    }
    // keep join indices / braid ranges valid after resampling
    for (const R of rivers) if (R.mouth === 'join' && rivers[R.joinTo].vmap) { R.joinV = rivers[R.joinTo].vmap[R.joinV]; R.x[R.n - 1] = rivers[R.joinTo].x[R.joinV]; R.y[R.n - 1] = rivers[R.joinTo].y[R.joinV]; }
    for (const B of braids) { const R = rivers[B.river]; if (R.vmap) { B.v0 = R.vmap[B.v0]; B.v1 = R.vmap[B.v1]; } }
    for (const R of rivers) delete R.vmap;
    // ox-bows only outside the main-channel polygon: every point farther than 1.3·W from the (resampled) channel
    // centre-line; otherwise pushed outward (up to 3 tries) or dropped
    for (let k = oxbows.length - 1; k >= 0; k--) {
      const O = oxbows[k], R = rivers[O.river], lim = (1.3 * O.W + 0.5 * O.W) / dx;
      let ok = false;
      // candidate segments: only those near the ox-bow (bbox grown by the largest possible push)
      let bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9;
      for (let p = 0; p < O.pts.length; p += 2) { bx0 = Math.min(bx0, O.pts[p]); bx1 = Math.max(bx1, O.pts[p]); by0 = Math.min(by0, O.pts[p + 1]); by1 = Math.max(by1, O.pts[p + 1]); }
      const gr = 4 * (lim + 0.3) + 2, segs = [];
      for (let v = 0; v < R.n - 1; v++) {
        const ax = R.x[v], ay = R.y[v], cx = R.x[v + 1], cy = R.y[v + 1];
        if (Math.max(ax, cx) < bx0 - gr || Math.min(ax, cx) > bx1 + gr || Math.max(ay, cy) < by0 - gr || Math.min(ay, cy) > by1 + gr) continue;
        segs.push(v);
      }
      if (!segs.length) continue;
      for (let tr = 0; tr < 4 && !ok; tr++) {
        let worst = 1e9, wx = 0, wy = 0;
        for (let p = 0; p < O.pts.length; p += 2) {
          let best = 1e9, bx = 0, by = 0;
          for (const v of segs) {
            const ax = R.x[v], ay = R.y[v], ux = R.x[v + 1] - ax, uy = R.y[v + 1] - ay, l2 = ux * ux + uy * uy || 1;
            const t = clamp(((O.pts[p] - ax) * ux + (O.pts[p + 1] - ay) * uy) / l2, 0, 1), qx = ax + ux * t, qy = ay + uy * t, d = Math.hypot(O.pts[p] - qx, O.pts[p + 1] - qy);
            if (d < best) { best = d; bx = qx; by = qy; }
          }
          if (best < worst) { worst = best; wx = O.pts[p] - bx; wy = O.pts[p + 1] - by; }
        }
        if (worst > lim) { ok = true; break; }
        const wl = Math.hypot(wx, wy) || 1, push = lim - worst + 0.3;
        for (let p = 0; p < O.pts.length; p += 2) { O.pts[p] += (wx / wl) * push; O.pts[p + 1] += (wy / wl) * push; }
      }
      if (!ok) oxbows.splice(k, 1);
    }

    /* ---- 11. bed and water levels along each river; mouths reach −2…−10 m so the river meets the sea at z_water = 0 ---- */
    const done = new Uint8Array(rivers.length);
    const solve = (R) => {
      if (done[R.id]) return; done[R.id] = 1;
      if (R.mouth === 'join') solve(rivers[R.joinTo]);
      const m = R.n;
      let zb = 1e9;
      for (let k = 0; k < m; k++) { zb = Math.min(zb, samp(Fr, GW, GH, R.x[k], R.y[k]) - R.h[k]); R.zb[k] = zb; }
      if (R.mouth === 'sea') {
        const Wr = R.estuary ? R.estuary.Wr : R.W[m - 1], hm = clamp(R.h[m - 1] + 2, 2, 10), Lm = Math.max(3000, 20 * Wr);
        for (let k = m - 1; k >= 0; k--) {
          const d = R.s[m - 1] - R.s[k];
          if (d > Lm) break;
          const t = d / Lm;
          R.zb[k] = Math.min(R.zb[k], lerp(-hm, R.zb[k], t * t * (3 - 2 * t)) );
        }
        R.zb[m - 1] = -hm;
      } else if (R.mouth === 'lake' && lakes[R.lake]) {
        const zl = lakes[R.lake].z_lake;
        for (let k = 0; k < m; k++) R.zb[k] = Math.max(R.zb[k], zl - R.h[k] - 0.5) ;
        R.zb[m - 1] = zl - R.h[m - 1] - 1;
      } else if (R.mouth === 'join') {
        const P = rivers[R.joinTo], zj = P.zb[R.joinV] + P.h[R.joinV] - R.h[m - 1];
        const L = Math.max(2 * dx, 10 * R.W[m - 1]);
        for (let k = m - 1; k >= 0; k--) { const d = R.s[m - 1] - R.s[k]; if (d > L) break; const t = d / L; R.zb[k] = lerp(Math.min(zj, R.zb[k]), R.zb[k], t); }
      }
      for (let k = 1; k < m; k++) R.zb[k] = Math.min(R.zb[k], R.zb[k - 1]); // monotone downstream
      for (let k = 0; k < m; k++) R.zw[k] = Math.max(0, R.zb[k] + R.h[k]);
    };
    for (const R of rivers) solve(R);

    /* ---- 12. carve z_topo: channel (cell-average by W/Δx), widened valley floor B = W(2 + 13f) (V1 river corridor) ---- */
    const water_type = new Uint8Array(n), z_water = new Float32Array(n).fill(NaN), rW = new Float32Array(n), rZw = new Float32Array(n).fill(NaN), rDist = new Float32Array(n).fill(1e9);
    const floodB = new Float32Array(n);
    for (const R of rivers) {
      for (let k = 0; k < R.n; k++) {
        const W = R.W[k], f = smooth(2e-3, 2e-4, R.S[k]), B = W * (2 + 13 * f), zw = R.zw[k], zb = R.zb[k];
        const rad = Math.min(12, (B / 2 + W) / dx + 0.75), x0 = R.x[k], y0 = R.y[k];
        for (let yy = Math.max(0, Math.floor(y0 - rad)); yy <= Math.min(GH - 1, Math.ceil(y0 + rad)); yy++)
          for (let xx = Math.max(0, Math.floor(x0 - rad)); xx <= Math.min(GW - 1, Math.ceil(x0 + rad)); xx++) {
            const i = yy * GW + xx, d = Math.hypot(xx - x0, yy - y0) * dx;
            if (d < rDist[i]) { rDist[i] = d; rW[i] = W; rZw[i] = zw; floodB[i] = B; }
            if (sink[i] || lakeId[i] >= 0) continue;
            const cov = clamp((W / 2 + dx / 2 - d) / dx, 0, 1) * Math.min(1, W / dx); // channel share of the cell
            // only channels wider than 0.6 Δx (great rivers, estuary funnels) may be cut below sea level; narrower
            // streams merely lower the valley floor (never under +1 m) and are drawn at true width by Layer 6
            const bigCh = W >= 0.6 * dx, zbT = bigCh ? zb : Math.max(zb, 1), kc = bigCh ? cov : cov * 0.6;
            if (kc > 0) { const zc = lerp(z[i], zbT, kc); if (zc < z[i]) { z[i] = zc; } }
            if (f > 0.15 && d < B / 2 && z[i] > zw + 1.5) { // valley-floor plain: relax toward the flood level
              const k2 = f * smooth(B / 2, B / 4, d) * smooth(zw + 60, zw + 4, z[i]);
              z[i] = lerp(z[i], zw + 1.5, k2 * 0.8);
            }
            if (W >= 0.6 * dx && d < W / 2 + dx * 0.35) { water_type[i] = WT.RIVER; z_water[i] = zw; z[i] = Math.min(z[i], zb); }
          }
      }
    }

    /* ---- 13. unified water surface z_water / water_type ---- */
    // remaining land below sea level stays land unless connected to the open sea; river cells keep their own level
    oceanBFS(z, GW, GH, ocean, water_type);
    for (let i = 0; i < n; i++) {
      if (water_type[i] === WT.RIVER) continue;
      if (lakeId[i] >= 0) { const L = lakes[lakeId[i]]; water_type[i] = L.salt ? WT.SALT : WT.LAKE; z_water[i] = L.z_lake; continue; }
      if (lagoon[i] && z[i] <= 0) { water_type[i] = WT.LAGOON; z_water[i] = 0; continue; }
      if (ocean[i]) { water_type[i] = WT.SEA; z_water[i] = 0; continue; }
      if (z[i] <= 0 && !ocean[i]) z[i] = 0.5; // isolated sub-sea-level pockets on land are dry ground
    }
    for (let i = 0; i < n; i++) if (water_type[i] === WT.LAND && z[i] < 0.5) z[i] = 0.5;

    for (let k = oxbows.length - 1; k >= 0; k--) { // no ox-bow may stick into the sea, a lake or a channel
      const P_ = oxbows[k].pts; let bad = false;
      for (let p = 0; p < P_.length && !bad; p += 2) { const t = water_type[cellOf(P_[p], P_[p + 1])]; if (t !== WT.LAND) bad = true; }
      if (bad) oxbows.splice(k, 1);
    }
    /* ---- 14. slope / aspect (Horn 1981) ---- */
    const slope = new Float32Array(n), aspect = new Float32Array(n);
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      const at = (xx, yy) => z[clamp(yy, 0, GH - 1) * GW + clamp(xx, 0, GW - 1)];
      const gx = ((at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1))) / (8 * dx);
      const gyS = ((at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1))) / (8 * dx);
      const i = y * GW + x;
      slope[i] = Math.atan(Math.hypot(gx, gyS));
      let as = Math.atan2(-gx, gyS); if (as < 0) as += 2 * Math.PI; // downslope azimuth from north, clockwise
      aspect[i] = as;
    }

    /* ---- 15. soil moisture supply S (mm/yr) from channels A_seep(W)·exp(−d / L_s(B, W)) and lake shores ---- */
    const soil_moisture = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (rDist[i] > 5e8) continue;
      const W = rW[i], B = floodB[i], Ls = Math.max(150, 0.8 * (B + 4 * W));
      const Aseep = 220 + 380 * clamp(Math.log10(Math.max(1, W)) / 3, 0, 1);
      soil_moisture[i] = Aseep * Math.exp(-rDist[i] / Ls);
    }
    {
      const lm = new Uint8Array(n); for (let i = 0; i < n; i++) lm[i] = water_type[i] >= WT.LAKE && water_type[i] <= WT.LAGOON ? 1 : 0;
      const dl = chamfer(lm, GW, GH, dxk);
      for (let i = 0; i < n; i++) if (water_type[i] === WT.LAND) soil_moisture[i] = Math.max(soil_moisture[i], 600 * Math.exp(-dl[i] / 1.5));
    }

    /* ---- 16. river landforms on the base grid: levees, back-swamps, terraces ---- */
    const levee = new Float32Array(n), backswamp = new Float32Array(n), terrace = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (water_type[i] !== WT.LAND || rDist[i] > 5e8) continue;
      const W = rW[i], B = floodB[i], d = rDist[i], hab = z[i] - rZw[i];
      const fpl = smooth(B / 2 + dx * 0.5, B / 4, d) * smooth(8, 2, hab);
      levee[i] = fpl * smooth(4 * W + dx * 0.5, W, d);
      backswamp[i] = fpl * smooth(1.5 * W, 6 * W, d) * smooth(0.2, 0.6, B / Math.max(dx, 1));
      terrace[i] = smooth(B / 2 + 4000, B / 2, d) * smooth(6, 12, hab) * smooth(70, 35, hab) * smooth(0.08, 0.03, slope[i]);
    }

    /* ---- 17. lapse-rate correction of temperature for the evolved surface; 18. volcanic ash & lava ---- */
    const temp_m = new Float32Array(MONTHS * n);
    for (let i = 0; i < n; i++) {
      const s0 = Math.max(0, L1.z_base[i]), s1 = Math.max(0, water_type[i] >= WT.LAKE && water_type[i] <= WT.SALT ? z_water[i] : z[i]);
      const d = -0.0065 * (s1 - s0);
      for (let m = 0; m < MONTHS; m++) temp_m[m * n + i] = L2.temp_m[m * n + i] + d;
    }
    const ash = new Float32Array(n), lava = new Float32Array(n);
    for (const v of L1.volcanoes) {
      let wu = 0, wv = 0;
      for (let m = 0; m < MONTHS; m++) { const w = wAt(v.x, v.y, m); wu += w[0]; wv += w[1]; }
      const wl = Math.hypot(wu, wv) || 1, ex = wu / wl, ey = -wv / wl; // downwind in grid coordinates
      const La = (30 + 70 * v.act) / dxk, Rv = v.R_km / dxk, rC = Math.ceil(La * 1.6 + Rv);
      for (let yy = Math.max(0, Math.floor(v.y - rC)); yy <= Math.min(GH - 1, Math.ceil(v.y + rC)); yy++)
        for (let xx = Math.max(0, Math.floor(v.x - rC)); xx <= Math.min(GW - 1, Math.ceil(v.x + rC)); xx++) {
          const ddx = xx + 0.5 - v.x, ddy = yy + 0.5 - v.y, al = ddx * ex + ddy * ey, cr = Math.abs(-ddx * ey + ddy * ex), r = Math.hypot(ddx, ddy);
          const plume = al > 0 ? Math.exp(-al / La) * Math.exp(-((cr / (0.3 * al + Rv)) ** 2)) : 0;
          ash[yy * GW + xx] = Math.max(ash[yy * GW + xx], v.act * Math.max(plume, Math.exp(-r / (Rv * 1.2))));
        }
      if (v.act > 0.45) { // lava flows follow the steepest descent from the summit
        const nFlows = 1 + (rngR() < 0.5 ? 1 : 0);
        for (let f = 0; f < nFlows; f++) {
          let i = cellOf(v.x + rngR.range(-1, 1), v.y + rngR.range(-1, 1)), len = 0;
          const L = (v.R_km * rngR.range(1.2, 2.6)) / dxk;
          while (len < L && i >= 0 && water_type[i] === WT.LAND) {
            lava[i] = Math.max(lava[i], v.act);
            const x = i % GW, y = (i / GW) | 0; let lo = z[i], nj = -1;
            for (let d = 0; d < 8; d++) { const xx = x + NB8X[d], yy = y + NB8Y[d]; if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue; const j = yy * GW + xx; if (z[j] < lo && !lava[j]) { lo = z[j]; nj = j; } }
            if (nj < 0) break;
            i = nj; len++;
          }
        }
      }
    }

    /* ---- 19. final-coastline reprojection of the monthly currents: the Layer 2 field was balanced against the
       Layer 1 coast; with the final water_type (climate grid, sea share > 1/2) the boundary projection is applied
       again (15 Jacobi sweeps) so that no current runs into land. Layer 2's own output is left untouched. ---- */
    const seaC = new Uint8Array(NC);
    for (let y = 0; y < Hc; y++) for (let x = 0; x < Wc; x++) {
      let c = 0;
      for (let a = 0; a < CF; a++) for (let b = 0; b < CF; b++) { const t = water_type[(y * CF + a) * GW + x * CF + b]; if (t === WT.SEA || t === WT.LAGOON) c++; }
      seaC[y * Wc + x] = 2 * c > CF * CF ? 1 : 0;
    }
    const curr_m = Float32Array.from(L2.curr_m);
    for (let m = 0; m < MONTHS; m++) projectFlow(curr_m.subarray(2 * m * NC, (2 * m + 1) * NC), curr_m.subarray((2 * m + 1) * NC, (2 * m + 2) * NC), seaC, Wc, Hc, 15, true);

    return {
      curr_m, seaC,
      z_topo: z, z_water, water_type, slope, aspect, sediment_depth: sed, soil_moisture, flow_acc, flow_dir, Q,
      riverGraph: { rivers, braids, deltas, oxbows }, lakes,
      coastal_feats: { expo, cliff: H.cliff, dune: H.dune, ria: H.ria, barrier: H.barrier, levee, backswamp, terrace },
      temp_m, ash, lava, Pyr, PETyr, Fr, riverDist: rDist, riverW: rW, Qyr, lakeId: Int32Array.from(lakeId, (v) => (v >= 0 ? v : -1)),
    };
  }

  /* ======================= LAYER 4 — soil, PFT vegetation, wind-blown snow, ice ======================= */
  const BIOME = [
    { name: '海洋', col: [28, 52, 84] }, { name: '湖沼', col: [62, 128, 150] }, { name: '氷河・万年雪', col: [236, 242, 248] },
    { name: 'ツンドラ・高山帯', col: [150, 160, 132] }, { name: 'タイガ（針葉樹林）', col: [40, 94, 76] },
    { name: '温帯落葉広葉樹林・混交林', col: [96, 160, 66] }, { name: '照葉樹林（温帯常緑）', col: [44, 124, 70] },
    { name: '熱帯雨林', col: [16, 110, 46] }, { name: '草原・ステップ', col: [196, 204, 104] }, { name: 'サバンナ・乾燥林', col: [214, 172, 84] },
    { name: '砂漠・荒野', col: [236, 214, 156] }, { name: '湿地', col: [70, 150, 146] }, { name: '岩肌・断崖', col: [134, 116, 108] },
    { name: '火山荒原（溶岩）', col: [78, 64, 66] },
  ];
  /* S: { w, h, dxm, x0, y0, cs (base cells per cell), z, zw, wt, slope, T (12n), P (12n), PET (12n), sm, sed, R, ash, lava,
          dune, levee, backswamp, seed, kmBase } — the same function runs on the base grid and on zoom detail grids. */
  function erfA(x) { const t = 1 / (1 + 0.3275911 * Math.abs(x)), y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return x >= 0 ? y : -y; }
  function pddOf(T) { const s = 4.5; return (s / Math.sqrt(2 * Math.PI)) * Math.exp(-(T * T) / (2 * s * s)) + (T / 2) * (1 + erfA(T / (s * Math.SQRT2))); }
  function surfaceLayer(S, L2) {
    const n = S.w * S.h, w = S.w, h = S.h, cellKm = S.dxm / 1000;
    const soil_comp = new Float32Array(4 * n), soil_fert = new Float32Array(n), soil_whc = new Float32Array(n), aridity_AI = new Float32Array(n);
    const pft_cover = new Float32Array(6 * n), phenology_m = new Float32Array(24 * n), snow_swe_m = new Float32Array(12 * n), ice_cover_m = new Float32Array(12 * n);
    const tcA = new Float32Array(n), biome_id = new Uint8Array(n), tree0 = new Float32Array(n), dpot = new Float32Array(n), pk0 = new Float32Array(6 * n), perm = new Uint8Array(n);
    const T = S.T, P = S.P, PET = S.PET;
    // riparian / lake-shore water supply acts on a strip ≈ 1.5 km wide: on coarse cells only that share of the cell
    const smK = Math.min(1, 1500 / S.dxm), smK2 = Math.min(1, 3000 / S.dxm);
    // kz (Layer 0): effective-gradient exaggeration on this grid, E = max(1, kz·Δx_km/4), kz = clamp(4·km^−0.6, 1.4, 8)
    const kzE = Math.max(1, (clamp(4 * Math.pow(cellKm, -0.6), 1.4, 8) * cellKm) / 4);
    const windAt = (m, bx, by, o) => {
      const cx = (bx + 0.5) / CF - 0.5, cy = (by + 0.5) / CF - 0.5;
      o[0] = samp(L2.wind_m.subarray(2 * m * NC, (2 * m + 1) * NC), Wc, Hc, cx, cy);
      o[1] = samp(L2.wind_m.subarray((2 * m + 1) * NC, (2 * m + 2) * NC), Wc, Hc, cx, cy);
    };
    // per-month wind on this grid at a coarse stride (wind varies on the climate grid only)
    const st = Math.max(1, Math.round(CF / S.cs)), gw = Math.ceil(w / st) + 1, gh = Math.ceil(h / st) + 1;
    const WU = new Float32Array(12 * gw * gh), WV = new Float32Array(12 * gw * gh), o2 = [0, 0];
    for (let m = 0; m < 12; m++) for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
      windAt(m, S.x0 + (Math.min(w - 1, gx * st) + 0.5) * S.cs - 0.5, S.y0 + (Math.min(h - 1, gy * st) + 0.5) * S.cs - 0.5, o2);
      WU[(m * gh + gy) * gw + gx] = o2[0]; WV[(m * gh + gy) * gw + gx] = o2[1];
    }
    const rr = Math.max(1, Math.round(1000 / S.dxm)), Lu = Math.max(1, Math.round(1500 / S.dxm));
    const zAt = (x, y) => S.z[clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)];
    const sfac = new Float32Array(12), sadd = new Float32Array(12), scr = new Float32Array(12), Tm = new Float32Array(12);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, land = S.wt[i] === WT.LAND;
      let tw = -99, tc = 99, ta = 0, pyr = 0, pet = 0;
      for (let m = 0; m < 12; m++) { const t = T[m * n + i]; Tm[m] = t; ta += t; if (t > tw) tw = t; if (t < tc) tc = t; pyr += P[m * n + i]; pet += PET[m * n + i]; }
      ta /= 12; tcA[i] = tc;
      const ai = ((pyr + (S.sm[i] * smK)) / Math.max(pet, 1)) * (1 + 0.25 * S.ash[i]);
      aridity_AI[i] = ai;
      // ---- ice on water (lakes, lagoons, rivers freeze; the sea at much lower air temperature)
      if (!land) {
        for (let m = 0; m < 12; m++) {
          const ta2 = (Tm[m] + Tm[(m + 11) % 12]) / 2;
          ice_cover_m[m * n + i] = S.wt[i] === WT.SEA ? smooth(-8, -16, Tm[m]) : smooth(-1, -6, ta2);
        }
        biome_id[i] = S.wt[i] === WT.SEA ? 0 : 1;
        continue;
      }
      const th = Math.atan(kzE * Math.tan(S.slope[i])) / DEG, R = S.R[i]; // effective slope (°) with kz
      // ---- L1 soil (Jenny 1941: climate, organisms, relief, parent material, time)
      const allu = Math.max(S.levee ? S.levee[i] * smK2 : 0, smooth(1, 8, S.sed[i]) * smooth(6, 2, th), smooth(300, 800, (S.sm[i] * smK)) * smooth(6, 2, th));
      let rock = smooth(20, 40, th) * (0.55 + 0.45 * R) + smooth(0.72, 0.95, R) * smooth(8, 24, th) * 0.45;
      let volc = Math.max(S.lava[i], smooth(0.25, 0.9, S.ash[i]) * 0.5);
      const fan = smooth(2, 15, S.sed[i]) * smooth(1, 4, th) * smooth(12, 5, th);
      let coarse = Math.max(S.dune ? S.dune[i] : 0, fan * 0.8, smooth(0.25, 0.08, ai) * smooth(12, 3, th) * 0.85, smooth(8, 22, th) * 0.45);
      rock = Math.min(rock, 1); volc = Math.min(volc, 1 - rock); coarse = Math.min(coarse * (1 - allu * 0.7), 1 - rock - volc);
      const fert = Math.max(0, 1 - rock - volc - coarse);
      soil_comp[i] = fert; soil_comp[n + i] = coarse; soil_comp[2 * n + i] = rock; soil_comp[3 * n + i] = volc;
      const andosol = volc * (1 - smooth(0.2, 0.7, S.lava[i]));
      const fI = fert * (0.6 + 0.4 * allu) + andosol * 0.75 + coarse * 0.22 + rock * 0.04;
      const whc = fert * (0.85 + 0.15 * allu) + andosol * 0.6 + coarse * 0.3 + rock * 0.05;
      soil_fert[i] = fI; soil_whc[i] = whc;
      // ---- L3 wind-shaped snow pack (degree-day melt, Hock 2003; redistribution, Liston & Sturm 1998; Sx, Winstral 2002)
      const h0 = S.z[i];
      const conv = h0 - (zAt(x - rr, y) + zAt(x + rr, y) + zAt(x, y - rr) + zAt(x, y + rr)) / 4; // m, + = ridge
      const ridge = smooth(4, 40, conv);
      const gx = (zAt(x + 1, y) - zAt(x - 1, y)) / (2 * S.dxm), gyN = -(zAt(x, y + 1) - zAt(x, y - 1)) / (2 * S.dxm);
      if (tc < 2) {
        // bilinear wind (no coarse-cell steps in the drift / scour pattern)
        const gxf = Math.min(gw - 1.001, x / st), gyf = Math.min(gh - 1.001, y / st), gx0 = gxf | 0, gy0 = gyf | 0, tx = gxf - gx0, ty = gyf - gy0;
        const wi = gy0 * gw + gx0, b00 = (1 - tx) * (1 - ty), b10 = tx * (1 - ty), b01 = (1 - tx) * ty, b11 = tx * ty;
        for (let m = 0; m < 12; m++) {
          if (Tm[m] > 1.5) { sfac[m] = 1; sadd[m] = 0; scr[m] = 0; continue; }
          const o = m * gw * gh + wi;
          const u = WU[o] * b00 + WU[o + 1] * b10 + WU[o + gw] * b01 + WU[o + gw + 1] * b11;
          const v = WV[o] * b00 + WV[o + 1] * b10 + WV[o + gw] * b01 + WV[o + gw + 1] * b11, sp = Math.hypot(u, v) + 1e-6;
          const sw = (u * gx + v * gyN) / sp;                      // Ŵ·∇z (+ = windward slope)
          const pm = P[m * n + i];
          const ux = clamp(Math.round(x - (u / sp) * Lu), 0, w - 1), uy = clamp(Math.round(y + (v / sp) * Lu), 0, h - 1);
          const Sx = S.z[uy * w + ux] - h0;                          // upwind relief (m)
          const lee = smooth(0.006, 0.08, -sw);
          const drift = lee * smooth(8, 60, Sx) * smooth(3, 8, sp);
          const scour = smooth(6, 13, sp * (1 + 0.8 * ridge)) * (0.35 + 0.65 * ridge);
          sfac[m] = (1 + 1.1 * smooth(0.006, 0.08, sw) * smooth(15, 120, pm)) * (1 - 0.8 * scour);
          scr[m] = scour;
          sadd[m] = drift * 0.7 * P[m * n + uy * w + ux] * smooth(1.5, -1.5, T[m * n + uy * w + ux]);
        }
        let swe = 0, mn = 1e9;
        const slideF = 1 - smooth(28, 48, th); // avalanching / sliding on steep slopes: dark rock walls and ridges stay bare
        for (let pass = 0; pass < 2; pass++) for (let m = 0; m < 12; m++) {
          const t = Tm[m];
          swe += P[m * n + i] * smooth(1.5, -1.5, t) * sfac[m] + sadd[m];
          swe -= 3.5 * pddOf(t) * MDAY[m];                    // degree-day melt 3.5 mm/(°C·day); PDD with σ = 4.5 °C daily spread (Calov & Greve 2005)
          swe = Math.max(0, swe) * (1 - 0.25 * scr[m]);
          if (pass) { snow_swe_m[m * n + i] = swe * slideF; mn = Math.min(mn, swe * slideF); }
        }
        if (mn > 5) perm[i] = 1;
      }
      // ---- L2 plant functional types: base suitability p_k^(0) (Prentice et al. 1992 style bioclimatic limits)
      const tl = smooth(9.5, 11.5, tw);                                   // tree line ≈ warmest month 10 °C
      const soilT = (0.3 + 0.7 * smooth(0.12, 0.65, fI)) * (0.45 + 0.55 * smooth(0.08, 0.55, whc));
      const p0 = smooth(-1, 6, tc) * smooth(0.55, 1.0, ai) * smooth(14, 20, tw);
      const p1 = smooth(14, 17, tw) * smooth(-30, -12, tc) * Math.max(smooth(8, 0, tc) * smooth(0.45, 0.8, ai), smooth(2, 10, tc) * smooth(0.3, 0.5, ai) * smooth(1.2, 0.6, ai));
      const p2 = smooth(6, -4, tc) * smooth(0.3, 0.6, ai) + 0.3 * smooth(0.3, 0.5, ai) * smooth(10, 16, tw) * smooth(8, 2, tc);
      const wet = Math.max(smooth(500, 1200, (S.sm[i] * smK)) * smooth(3, 0.5, th), S.backswamp ? S.backswamp[i] * smK2 : 0) * smooth(0, 5, tw);
      const p3 = smooth(0.04, 0.3, ai) * smooth(5, 9, tw);
      const p5 = smooth(1, 4, tw) * smooth(12.5, 9, tw) * smooth(0.05, 0.2, ai);
      const pt = Math.min(1, (p0 + p1 + clamp(p2, 0, 1)) * tl * soilT * (1 - wet * 0.6)) * (perm[i] ? 0 : 1);
      const sum = p0 + p1 + clamp(p2, 0, 1) || 1;
      pk0[i] = p0 / sum; pk0[n + i] = p1 / sum; pk0[2 * n + i] = clamp(p2, 0, 1) / sum;
      pk0[3 * n + i] = p3; pk0[4 * n + i] = wet; pk0[5 * n + i] = p5;
      tree0[i] = pt;
      dpot[i] = Math.max(smooth(0.25, 0.06, ai), rock * 0.8, S.lava[i]);
      // ---- phenology: leaf activity (winter cold / dry-season deciduousness) and herb dryness
      for (let m = 0; m < 12; m++) {
        const t = Tm[m], pr = P[m * n + i], pe = Math.max(PET[m * n + i], 1);
        const cold = smooth(3, 11, t), dry = smooth(0.15, 0.7, (pr + (S.sm[i] * smK) / 12) / pe);
        phenology_m[(2 * m) * n + i] = Math.min(cold, tc > 8 ? dry * 0.8 + 0.2 : 1);
        phenology_m[(2 * m + 1) * n + i] = Math.max(1 - smooth(0.25, 0.8, (pr + (S.sm[i] * smK) / 12) / pe), smooth(2, -3, t) * 0.7);
      }
      for (let m = 0; m < 12; m++) ice_cover_m[m * n + i] = perm[i] ? 1 : 0;
    }
    // ---- distance ecotone (Risser 1995): F_n (≈ 2.5 km) and D_n (≈ 6 km) neighbourhoods
    const nb = (src, km) => { const r = km / cellKm; if (r < 0.35) return src; const b = blur(src, w, h, Math.max(1, Math.round(r)), 2); if (r >= 1) return b; for (let i = 0; i < n; i++) b[i] = lerp(src[i], b[i], (r - 0.35) / 0.65); return b; };
    const Fn = nb(tree0, 2.5), Dn = nb(dpot, 6);
    for (let i = 0; i < n; i++) {
      if (S.wt[i] !== WT.LAND) continue;
      const own = tree0[i], ai = aridity_AI[i];
      let pt = Math.max(own, 0.8 * Fn[i] * smooth(0.12, 0.4, ai)) * (1 - 0.8 * clamp(Dn[i], 0, 1) * (1 - 0.5 * smooth(0.6, 0.95, own)));
      pt = clamp(pt, 0, 1) * (perm[i] ? 0 : 1);
      for (let k = 0; k < 3; k++) pft_cover[k * n + i] = pt * pk0[k * n + i];
      const open = 1 - pt, wetC = Math.min(open, pk0[4 * n + i]), tun = Math.min(open - wetC, pk0[5 * n + i]);
      const gr = Math.min(open - wetC - tun, pk0[3 * n + i] * (1 - pt * 0.3));
      pft_cover[3 * n + i] = Math.max(0, gr); pft_cover[4 * n + i] = wetC; pft_cover[5 * n + i] = Math.max(0, tun);
      // ---- biome label (overlay / hover only; never used to paint the aerial image)
      const c0 = pft_cover[i], c1 = pft_cover[n + i], c2 = pft_cover[2 * n + i], c3 = pft_cover[3 * n + i], c5 = pft_cover[5 * n + i];
      let b;
      if (perm[i]) b = 2;
      else if (S.lava[i] > 0.5) b = 13;
      else if (wetC > 0.35) b = 11;
      else if (soil_comp[2 * n + i] > 0.6 && pt < 0.25) b = 12;
      else if (pt > 0.45) {
        b = c2 >= c0 && c2 >= c1 ? 4 : c0 >= c1 ? (tcA[i] > 15 ? 7 : 6) : 5;
      } else if (c5 > 0.3) b = 3;
      else if (ai < 0.15 && pt < 0.15) b = 10;
      else if (pt > 0.15 && ai < 0.75 && (c0 + c1) > c2) b = 9;
      else b = c3 > 0.15 ? 8 : ai < 0.3 ? 10 : 8;
      biome_id[i] = b;
    }
    return { soil_comp, soil_fert, soil_whc, aridity_AI, pft_cover, phenology_m, snow_swe_m, ice_cover_m, biome_id, perm };
  }

  /* ======================= zoom LOD: viewport-limited re-simulation (Layer 6 §3) =======================
     Region (base-cell coords) → fine grid fw × fh. z_topo and climate fields are Catmull–Rom upsampled; micro
     relief fades to 0 at sea level and on lakes so the shore never moves; D∞ adds tributaries with A ≥ 2.5 km²
     that join the base river graph; Layer 4 then runs on the fine grid. Read-only on W. */
  function* detailGen(W, rx0, ry0, rw, rh, fw, fh) {
    const cs = rw / fw, n = fw * fh, dxB = W.gridMeta.dx_m, dxm = dxB * cs, cellKm = dxm / 1000, cellA = cellKm * cellKm;
    const nz = Lab.Noise(W.seed + 101);
    const bx = (x) => rx0 + (x + 0.5) * cs - 0.5, by = (y) => ry0 + (y + 0.5) * cs - 0.5;
    const z = new Float32Array(n), zw = new Float32Array(n).fill(NaN), wt = new Uint8Array(n), lakeF = new Int32Array(n).fill(-1);
    const zBase = new Float32Array(n);
    // ---- terrain: bicubic + attenuated micro relief (wavelengths between the base cell and the fine cell)
    const ampS = (1 - smooth(0.6, 1, cs));
    const nOct = clamp(Math.round(Math.log2(2 / (2.2 * cs)) + 1), 1, 7); // V1 scale-dependent octave count: finer zoom → more octaves
    for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
      const X = bx(x), Y = by(y), i = y * fw + x;
      const zb = cubic(W.z_topo, GW, GH, X, Y);
      zBase[i] = zb;
      const bi = clamp(Math.round(Y), 0, GH - 1) * GW + clamp(Math.round(X), 0, GW - 1), bt = W.water_type[bi];
      const lakeLike = bt === WT.LAKE || bt === WT.SALT || bt === WT.LAGOON;
      const sl = W.slope[bi], amp = ampS * (4 + 0.22 * Math.tan(sl) * dxB) * smooth(0, 40, Math.abs(zb)) * (lakeLike ? 0 : 1);
      const kx = (X * dxB) / 1000, ky = (Y * dxB) / 1000; // km
      const f0 = 1 / Math.max(0.2, dxB / 1000);
      // rotated, non-integer scaled coordinates: the noise lattice never lines up with the base grid (no checkerboard)
      const u = (kx * 0.8 - ky * 0.6) * f0 * 1.37 + 0.31, v = (kx * 0.6 + ky * 0.8) * f0 * 1.37 + 0.77;
      z[i] = zb + amp * (nz.fbm(u, v, nOct + 1) * 0.8 + nz.ridged(u * 2.11 + 3.3, v * 2.11 - 1.9, nOct) * 0.4 - 0.2);
    }
    yield 1;
    // ---- water: the shore is where z_topo meets the base water surface (lakes keep z_lake, sea 0). The shoreline is
    // placed on a shore-softened bicubic surface (water cells at most 12 m below their level), so the contour runs
    // between land and water cells instead of hugging the land cell centres (no base-cell staircase)
    if (!W._zShore) {
      const zs = Float32Array.from(W.z_topo);
      for (let j = 0; j < N; j++) {
        const t = W.water_type[j];
        if (t === WT.SEA || t === WT.LAGOON) zs[j] = Math.max(zs[j], -12);
        else if ((t === WT.LAKE || t === WT.SALT) && W.lakeId[j] >= 0) zs[j] = Math.max(zs[j], W.z_water[j] - 12);
      }
      Object.defineProperty(W, '_zShore', { value: zs, enumerable: false });
    }
    const zSh = W._zShore;
    const indAt = (X, Y, pred) => {
      const xa = clamp(Math.floor(X), 0, GW - 1), ya = clamp(Math.floor(Y), 0, GH - 1), xb = Math.min(GW - 1, xa + 1), yb = Math.min(GH - 1, ya + 1), tx = clamp(X - xa, 0, 1), ty = clamp(Y - ya, 0, 1);
      return (pred(ya * GW + xa) ? (1 - tx) * (1 - ty) : 0) + (pred(ya * GW + xb) ? tx * (1 - ty) : 0) + (pred(yb * GW + xa) ? (1 - tx) * ty : 0) + (pred(yb * GW + xb) ? tx * ty : 0);
    };
    for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
      const i = y * fw + x, X = bx(x), Y = by(y), zsI = cubic(zSh, GW, GH, X, Y) + (z[i] - zBase[i]);
      const bxI = clamp(Math.round(X), 0, GW - 1), byI = clamp(Math.round(Y), 0, GH - 1);
      // nearest lake / sea among the 3×3 base neighbours
      let lk = -1, lz = 0, seaN = false;
      for (let dy = -1; dy <= 1; dy++) for (let dx2 = -1; dx2 <= 1; dx2++) {
        const xx = clamp(bxI + dx2, 0, GW - 1), yy = clamp(byI + dy, 0, GH - 1), j = yy * GW + xx, t = W.water_type[j];
        if ((t === WT.LAKE || t === WT.SALT) && W.lakeId[j] >= 0) { lk = W.lakeId[j]; lz = W.z_water[j]; }
        if (t === WT.SEA || t === WT.LAGOON) seaN = true;
      }
      // membership score: bicubic-free bilinear water indicator of the base cells (its 0.5 contour is a smooth line
      // between land and water cells) combined with the continuous elevation below the water level
      if (lk >= 0 && 0.6 * (2 * indAt(X, Y, (j) => W.lakeId[j] === lk) - 1) + 0.4 * clamp((lz - zsI) / 10, -1, 1) > 0) { wt[i] = W.lakes[lk].salt ? WT.SALT : WT.LAKE; zw[i] = lz; lakeF[i] = lk; z[i] = Math.min(z[i], lz - 0.5); continue; }
      if (seaN && 0.6 * (2 * indAt(X, Y, (j) => W.water_type[j] === WT.SEA || W.water_type[j] === WT.LAGOON) - 1) + 0.4 * clamp(-zsI / 10, -1, 1) > 0) { const t = W.water_type[byI * GW + bxI]; wt[i] = t === WT.LAGOON ? WT.LAGOON : WT.SEA; zw[i] = 0; z[i] = Math.min(z[i], -0.5); continue; }
      if (lk >= 0) z[i] = Math.max(z[i], lz + 0.5);
      if (seaN) z[i] = Math.max(z[i], 0.5);
      if (z[i] <= 0) z[i] = 0.5;
    }
    yield 2;
    // ---- base rivers at fine resolution: carve the channel (true width) and the valley floor
    const rDist = new Float32Array(n).fill(1e9), rW = new Float32Array(n), rZw = new Float32Array(n), rB = new Float32Array(n);
    const stamp = (x0, y0, W0, zb0, zw0, S0) => {
      const fx = (x0 - rx0 + 0.5) / cs - 0.5, fy = (y0 - ry0 + 0.5) / cs - 0.5;
      const f = smooth(2e-3, 2e-4, S0), B = W0 * (2 + 13 * f), rad = Math.min(40, (B / 2 + W0) / dxm + 1);
      if (fx < -rad || fy < -rad || fx > fw + rad || fy > fh + rad) return;
      for (let yy = Math.max(0, Math.floor(fy - rad)); yy <= Math.min(fh - 1, Math.ceil(fy + rad)); yy++)
        for (let xx = Math.max(0, Math.floor(fx - rad)); xx <= Math.min(fw - 1, Math.ceil(fx + rad)); xx++) {
          const i = yy * fw + xx, d = Math.hypot(xx - fx, yy - fy) * dxm;
          if (d < rDist[i]) { rDist[i] = d; rW[i] = W0; rZw[i] = zw0; rB[i] = B; }
          if (wt[i] === WT.LAKE || wt[i] === WT.SALT) continue;
          if (wt[i] === WT.SEA && zw0 <= 0.01) continue;
          const cov = clamp((W0 / 2 + dxm / 2 - d) / dxm, 0, 1) * Math.min(1, W0 / dxm);
          const zbT = W0 >= 0.6 * dxB ? zb0 : Math.max(zb0, 1); // same rule as Layer 3: only great rivers go below sea level
          if (cov > 0) z[i] = Math.min(z[i], lerp(z[i], zbT, cov));
          if (f > 0.15 && d < B / 2 && z[i] > zw0 + 1.5) z[i] = lerp(z[i], zw0 + 1.5, f * smooth(B / 2, B / 4, d) * smooth(zw0 + 60, zw0 + 4, z[i]) * 0.8);
          // channels that are open water already on the base grid stay water; every other channel is drawn by
          // Layer 6 as a true-width vector polygon (no isolated water cells along small streams)
          if (W0 >= 0.6 * dxB && d < W0 / 2 + dxm * 0.35 && wt[i] !== WT.SEA) { wt[i] = WT.RIVER; zw[i] = zw0; z[i] = Math.min(z[i], zb0); }
        }
    };
    const pad = 4;
    for (const R of W.riverGraph.rivers) {
      for (let k = 0; k < R.n; k++) {
        if (R.x[k] < rx0 - pad || R.y[k] < ry0 - pad || R.x[k] > rx0 + rw + pad || R.y[k] > ry0 + rh + pad) continue;
        stamp(R.x[k], R.y[k], R.W[k], R.zb[k], R.zw[k], R.S[k]);
        if (k < R.n - 1) { // fill gaps between vertices at fine resolution
          const sp = Math.hypot(R.x[k + 1] - R.x[k], R.y[k + 1] - R.y[k]) / cs, sub = Math.min(400, Math.ceil(sp / 0.45));
          for (let t = 1; t <= sub; t++) { const u = t / (sub + 1); stamp(lerp(R.x[k], R.x[k + 1], u), lerp(R.y[k], R.y[k + 1], u), lerp(R.W[k], R.W[k + 1], u), lerp(R.zb[k], R.zb[k + 1], u), lerp(R.zw[k], R.zw[k + 1], u), R.S[k]); }
        }
      }
    }
    yield 3;
    // ---- D∞ tributaries with A ≥ 2.5 km² that join the base network
    const sink = new Uint8Array(n);
    for (let i = 0; i < n; i++) sink[i] = wt[i] !== WT.LAND || rDist[i] < Math.max(rW[i] / 2, dxm * 0.7) ? 1 : 0;
    const order = new Int32Array(n);
    const Fd = priorityFlood(z, fw, fh, sink, 0.005, new Float32Array(n), Heap(n), order);
    const r1 = new Int32Array(n), r2 = new Int32Array(n), p1 = new Float32Array(n), th = new Float32Array(n), sl = new Float32Array(n);
    dinf(Fd, fw, fh, dxm, sink, r1, r2, p1, th, sl);
    // fill closed pits of the fine grid (stamp seams, micro relief) so they do not bake as dark dots
    for (let i = 0; i < n; i++) if (!sink[i] && wt[i] === WT.LAND && Fd[i] > z[i]) z[i] = Fd[i];
    const A = new Float32Array(n), Qd = new Float32Array(n);
    for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
      const i = y * fw + x; A[i] = cellA; Qd[i] = samp(W.Qyr, GW, GH, bx(x), by(y)) * ((cellA * 1e6) / 1000 / 31557600);
    }
    for (let k = n - 1; k >= 0; k--) {
      const i = order[k]; if (sink[i]) continue;
      if (r1[i] >= 0) { A[r1[i]] += A[i] * p1[i]; Qd[r1[i]] += Qd[i] * p1[i]; }
      if (r2[i] >= 0) { A[r2[i]] += A[i] * (1 - p1[i]); Qd[r2[i]] += Qd[i] * (1 - p1[i]); }
    }
    const Amin = Math.max(2.5, 24 * cellA), hasUp = new Uint8Array(n), heads = [];
    for (let i = 0; i < n; i++) if (A[i] >= Amin && !sink[i] && r1[i] >= 0) hasUp[r1[i]] = 1;
    for (let i = 0; i < n; i++) if (A[i] >= Amin && !hasUp[i] && !sink[i]) heads.push(i);
    const own = new Int32Array(n).fill(-1), trib = [];
    const vx = new Float32Array(n), vy = new Float32Array(n);
    for (let i = 0; i < n; i++) if (r1[i] >= 0 && !sink[i]) { vx[i] = Math.cos(th[i]); vy[i] = -Math.sin(th[i]); }
    heads.sort((a, b) => A[a] - A[b]);
    for (const h0 of heads) {
      if (own[h0] >= 0) continue;
      const id = trib.length, xs = [], ys = [], as = [], qs = [];
      let x = h0 % fw, y = (h0 / fw) | 0, same = 0, cell = h0;
      for (let st = 0; st < 4 * (fw + fh); st++) {
        const i = clamp(Math.round(y), 0, fh - 1) * fw + clamp(Math.round(x), 0, fw - 1);
        xs.push(rx0 + (x + 0.5) * cs - 0.5); ys.push(ry0 + (y + 0.5) * cs - 0.5); as.push(A[i]); qs.push(Qd[i]);
        if (sink[i] || (own[i] >= 0 && own[i] !== id)) break;
        own[i] = id;
        if (i === cell) same++; else { same = 0; cell = i; }
        let ux = samp(vx, fw, fh, x, y), uy = samp(vy, fw, fh, x, y); const ul = Math.hypot(ux, uy);
        if (ul < 0.3 || same > 3) { const r = r1[i]; if (r < 0) break; x = r % fw; y = (r / fw) | 0; same = 0; }
        else { x += (ux / ul) * 0.5; y += (uy / ul) * 0.5; }
        if (x < 0 || y < 0 || x > fw - 1 || y > fh - 1) break;
      }
      if (xs.length < 4) continue;
      const m = xs.length, R = { x: Float32Array.from(xs), y: Float32Array.from(ys), n: m, A: Float32Array.from(as), Q: Float32Array.from(qs), W: new Float32Array(m), detail: true };
      for (let k = 0; k < m; k++) {
        const k0 = Math.max(0, k - 3), k1 = Math.min(m - 1, k + 3);
        const S = clamp((samp(Fd, fw, fh, (R.x[k0] - rx0 + 0.5) / cs - 0.5, (R.y[k0] - ry0 + 0.5) / cs - 0.5) - samp(Fd, fw, fh, (R.x[k1] - rx0 + 0.5) / cs - 0.5, (R.y[k1] - ry0 + 0.5) / cs - 0.5)) / Math.max(dxm, (k1 - k0) * 0.5 * dxm), 1e-4, 0.4);
        R.W[k] = 4.3 * Math.pow(Math.max(0.01, R.Q[k]), 0.42) * Math.pow(S, -0.22);
      }
      trib.push(R);
    }
    yield 4;
    // ---- fine-grid fields for Layer 4
    const T = new Float32Array(12 * n), P = new Float32Array(12 * n), PET = new Float32Array(12 * n);
    const sm = new Float32Array(n), sed = new Float32Array(n), Rr = new Float32Array(n), ash = new Float32Array(n), lava = new Float32Array(n), dune = new Float32Array(n), levee = new Float32Array(n), bsw = new Float32Array(n);
    for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
      const i = y * fw + x, X = bx(x), Y = by(y);
      const surfF = wt[i] === WT.LAKE || wt[i] === WT.SALT ? zw[i] : z[i], dz = Math.max(0, surfF) - Math.max(0, zBase[i]);
      for (let m = 0; m < 12; m++) {
        const t = cubic(W.temp_m.subarray(m * N, (m + 1) * N), GW, GH, X, Y) - 0.0065 * dz;
        T[m * n + i] = t; P[m * n + i] = Math.max(0, cubic(W.precip_m.subarray(m * N, (m + 1) * N), GW, GH, X, Y));
        PET[m * n + i] = (58.93 / 12) * clamp(t, 0, 30);
      }
      sed[i] = Math.max(0, samp(W.sediment_depth, GW, GH, X, Y)); Rr[i] = samp(W.rock_hard, GW, GH, X, Y);
      ash[i] = samp(W.ash, GW, GH, X, Y); lava[i] = samp(W.lava, GW, GH, X, Y); dune[i] = samp(W.coastal_feats.dune, GW, GH, X, Y);
      // soil moisture from channels at this resolution (base rivers + new tributaries) and lakes
      if (rDist[i] < 5e8) {
        const Wc0 = rW[i], Ls = Math.max(150, 0.8 * (rB[i] + 4 * Wc0));
        // a riparian strip narrower than the fine cell only wets that fraction of it (area-weighted, continuous along the channel)
        const fr = Math.min(1, (2 * Ls) / dxm), LsE = Math.max(Ls, 0.5 * dxm);
        sm[i] = fr * (220 + 380 * clamp(Math.log10(Math.max(1, Wc0)) / 3, 0, 1)) * Math.exp(-Math.max(0, rDist[i] - 0.5 * dxm * (1 - fr)) / LsE);
        const f = rB[i] / Math.max(1, Wc0) > 10 ? 1 : 0, hab = z[i] - rZw[i];
        levee[i] = f * smooth(4 * Wc0 + dxm, Wc0, rDist[i]) * smooth(8, 2, hab);
        bsw[i] = f * smooth(1.5 * Wc0, 6 * Wc0, rDist[i]) * smooth(rB[i] / 2, rB[i] / 4, rDist[i]) * smooth(6, 1, hab);
      }
      sm[i] = Math.max(sm[i], samp(W.soil_moisture, GW, GH, X, Y) * 0.6);
    }
    for (const R of trib) for (let k = 0; k < R.n; k++) {
      const fx = (R.x[k] - rx0 + 0.5) / cs - 0.5, fy = (R.y[k] - ry0 + 0.5) / cs - 0.5, Wd = R.W[k], Ls = Math.max(150, 0.8 * 7 * Wd), rad = Math.min(10, (3 * Math.max(Ls, 0.5 * dxm)) / dxm + 1);
      for (let yy = Math.max(0, Math.floor(fy - rad)); yy <= Math.min(fh - 1, Math.ceil(fy + rad)); yy++)
        for (let xx = Math.max(0, Math.floor(fx - rad)); xx <= Math.min(fw - 1, Math.ceil(fx + rad)); xx++) {
          const i = yy * fw + xx, d = Math.hypot(xx - fx, yy - fy) * dxm;
          const fr = Math.min(1, (2 * Ls) / dxm), LsE = Math.max(Ls, 0.5 * dxm);
          sm[i] = Math.max(sm[i], fr * (220 + 380 * clamp(Math.log10(Math.max(1, Wd)) / 3, 0, 1)) * Math.exp(-Math.max(0, d - 0.5 * dxm * (1 - fr)) / LsE));
        }
    }
    const slope = new Float32Array(n);
    for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
      const at = (xx, yy) => z[clamp(yy, 0, fh - 1) * fw + clamp(xx, 0, fw - 1)];
      const gx = ((at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1))) / (8 * dxm);
      const gy = ((at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1))) / (8 * dxm);
      slope[y * fw + x] = Math.atan(Math.hypot(gx, gy));
    }
    yield 5;
    const L4 = surfaceLayer({ w: fw, h: fh, dxm, x0: rx0, y0: ry0, cs, z, zw, wt, slope, T, P, PET, sm, sed, R: Rr, ash, lava, dune, levee, backswamp: bsw }, W);
    return Object.assign({ rx0, ry0, rw, rh, w: fw, h: fh, cs, dxm, z_topo: z, z_water: zw, water_type: wt, lakeF, slope, temp_m: T, precip_m: P, soil_moisture: sm, tribs: trib, flow_accF: A }, L4);
  }
  function detailRun(W, r) { const g = detailGen(W, r.x, r.y, r.w, r.h, r.fw, r.fh); for (;;) { const s = g.next(); if (s.done) return s.value; } }

  /* ======================= natural-feature names (labels; settlements are Layer 5, reserved) ======================= */
  const SYL_A = ['ka', 'lo', 'mi', 'ra', 'ven', 'sol', 'tar', 'el', 'dor', 'ny', 'qua', 'bri', 'ost', 'mar', 'zel', 'ki', 'vor', 'lun', 'san', 'tir', 'ae', 'gal', 'hel', 'ro'];
  const SYL_B = ['ria', 'thos', 'ven', 'mor', 'dal', 'ra', 'nis', 'gard', 'lon', 'tea', 'vik', 'mir', 'sus', 'land', 'ore', 'ka', 'ten', 'bel'];
  function nameGen(rng) {
    const used = new Set();
    return () => {
      for (let t = 0; t < 30; t++) {
        let s = rng.pick(SYL_A) + (rng() < 0.55 ? rng.pick(SYL_A) : '') + rng.pick(SYL_B);
        s = s[0].toUpperCase() + s.slice(1);
        if (!used.has(s) && s.length <= 11) { used.add(s); return s; }
      }
      return 'Nova' + used.size;
    };
  }
  function naturalNames(W, rng) {
    const nm = nameGen(rng), out = [], z = W.z_topo, wt = W.water_type;
    // peaks: highest local maxima, well apart
    const peaks = [];
    for (let y = 3; y < GH - 3; y += 2) for (let x = 3; x < GW - 3; x += 2) {
      const i = y * GW + x;
      if (wt[i] !== WT.LAND || z[i] < 600) continue;
      let top = true;
      for (let d = 0; d < 8 && top; d++) if (z[(y + NB8Y[d] * 2) * GW + x + NB8X[d] * 2] > z[i]) top = false;
      if (top) peaks.push(i);
    }
    peaks.sort((a, b) => z[b] - z[a]);
    const far = (x, y, d) => out.every((p) => Math.hypot(p.x - x, p.y - y) > d);
    for (const i of peaks) {
      if (out.length >= 6) break;
      const x = i % GW, y = (i / GW) | 0;
      if (!far(x, y, 40)) continue;
      out.push({ kind: 'peak', name: 'Mt. ' + nm(), x, y, h: Math.round(z[i]) });
    }
    for (const v of W.volcanoes.slice(0, 4)) if (far(v.x, v.y, 18)) out.push({ kind: 'volcano', name: 'Mt. ' + nm(), x: v.x, y: v.y, h: Math.round(z[clamp(Math.round(v.y), 0, GH - 1) * GW + clamp(Math.round(v.x), 0, GW - 1)]) });
    for (const L of W.lakes.slice(0, 4)) {
      let sx = 0, sy = 0, c = 0;
      for (let i = 0; i < N; i += 1) if (W.lakeId[i] === L.id) { sx += i % GW; sy += (i / GW) | 0; c++; }
      if (c > 3) out.push({ kind: 'lake', name: 'Lake ' + nm(), x: sx / c, y: sy / c });
    }
    // seas: far-from-land points of the sea
    const sea = new Uint8Array(N); for (let i = 0; i < N; i++) sea[i] = wt[i] === WT.SEA ? 0 : 1;
    const dl = chamfer(sea, GW, GH, 1);
    for (let k = 0; k < 3; k++) {
      let best = -1, bd = 12;
      for (let i = 0; i < N; i += 3) { const x = i % GW, y = (i / GW) | 0; if (dl[i] > bd && far(x, y, 90)) { bd = dl[i]; best = i; } }
      if (best < 0) break;
      out.push({ kind: 'sea', name: (k ? 'Sinus ' : 'Mare ') + nm(), x: best % GW, y: (best / GW) | 0 });
    }
    // great rivers: label at 60 % of the longest trunks
    const rv = W.riverGraph.rivers.filter((R) => R.mouth === 'sea').sort((a, b) => b.Q[b.n - 1] - a.Q[a.n - 1]).slice(0, 3);
    for (const R of rv) { const k = Math.floor(R.n * 0.6); if (far(R.x[k], R.y[k], 20)) out.push({ kind: 'river', name: nm() + ' R.', x: R.x[k], y: R.y[k] }); }
    // a region name for the largest land mass
    let lx = 0, ly = 0, lc = 0; for (let i = 0; i < N; i += 7) if (wt[i] === WT.LAND) { lx += i % GW; ly += (i / GW) | 0; lc++; }
    if (lc && far(lx / lc, ly / lc, 30)) out.push({ kind: 'region', name: nm().toUpperCase(), x: lx / lc, y: ly / lc });
    return out;
  }

  /* ======================= public API ======================= */
  function generate(seed, opt) {
    opt = opt || {};
    const t0 = performance.now(), rng = Lab.RNG(seed);
    const pick = opt.terrain && LMAP[opt.terrain] ? opt.terrain : TTYPES[rng.int(0, TTYPES.length - 1)];
    const lat = opt.lat === undefined ? 38 : opt.lat, dyn = opt.dyn === undefined ? 0.5 : opt.dyn;
    const tm = {};
    let t = performance.now();
    const L0 = layer0(pick, lat, rng); tm.L0 = performance.now() - t; t = performance.now();
    const L1 = layer1(seed, pick, dyn, L0, rng); tm.L1 = performance.now() - t; t = performance.now();
    const L2 = layer2(seed, L0, L1); tm.L2 = performance.now() - t; t = performance.now();
    const L3 = layer3(seed, L0, L1, L2, rng); tm.L3 = performance.now() - t; t = performance.now();
    const L4 = surfaceLayer({
      w: GW, h: GH, dxm: L0.gridMeta.dx_m, x0: 0, y0: 0, cs: 1, z: L3.z_topo, zw: L3.z_water, wt: L3.water_type, slope: L3.slope,
      T: L3.temp_m, P: L2.precip_m, PET: L2.pet_m, sm: L3.soil_moisture, sed: L3.sediment_depth, R: L1.rock_hard, ash: L3.ash, lava: L3.lava,
      dune: L3.coastal_feats.dune, levee: L3.coastal_feats.levee, backswamp: L3.coastal_feats.backswamp,
    }, L2);
    tm.L4 = performance.now() - t;
    const W = Object.assign({ seed, type: pick, dyn, lat }, L0, L1, L2, L3, L4);
    W.temp_m = L3.temp_m; // Layer 3's lapse-corrected temperature is the one exposed downstream
    W.temp_atm_m = L2.temp_m;
    W.names = naturalNames(W, Lab.RNG(seed + 91));
    W.timing = tm; tm.total = performance.now() - t0;
    return W;
  }

  // annual / monthly accessors (m = 0…11, 12 = annual mean / sum)
  function tempAt(W, i, m) { if (m < 12) return W.temp_m[m * N + i]; let s = 0; for (let k = 0; k < 12; k++) s += W.temp_m[k * N + i]; return s / 12; }
  function precAt(W, i, m) { if (m < 12) return W.precip_m[m * N + i]; let s = 0; for (let k = 0; k < 12; k++) s += W.precip_m[k * N + i]; return s; }

  Lab.MapSim = {
    GW, GH, N, CF, Wc, Hc, NC, MONTHS, MJP, WT, WT_JP, BT, BT_JP, PFT_JP, SOIL_JP, BIOME, VTYPE_JP, TTYPE_JP, LMAP,
    generate, detail: (W, r) => detailRun(W, r), detailGen, tempAt, precAt, samp, cubic, blur, clamp, smooth, lerp,
  };
})();
