/* GRAPHICS LAB — 01 架空地図 / simulation core ver 3.0 (pure data, TypedArrays only, no DOM).
   Single source of truth: SIMULATION_SPEC_V3.md.  ver 3.0 = the 10th-edition models and constants, organised
   as a one-way layer DAG (each layer reads only the layers above it and never writes them back):
     L0 空間基盤      grid 384 × 288 (climate grid 128 × 96, CF = 3), map size L_map, ZU / ZTOP / kz / hs,
                      25 % virtual padding, latitude
     L1 地殻・地形    terrain type (5 kinds), plates, stress, uplift, volcanoes, dynamic relief dyn, rock hardness R,
                      craton / orogen / plateau / foreland basin, droplet erosion (Beyer 2015)
     L2 大気・海洋    12-month global wind, currents + SST anomaly + upwelling, heat budget & local wind,
                      semi-Lagrangian moisture transport → precipitation, sea fog
     L3 水文・地形形成 Turc–Pike runoff, Priority-Flood + D∞, stream power + Exner, rias, deltas (DeltaRCM),
                      sea cliffs, spits & lagoons, lakes with surface z_lake, Finnegan widths, braided reaches,
                      estuaries (Savenije), river corridors, soil water; volcanic ash / lava fields
     L4 地表          Holdridge PET, aridity AI, wind-aware degree-day snow, biome memberships, 3 surface layers
                      (soil composition, vegetation probability, wind-blown snow)
     L5 人間地理      reserved interface only (empty: no settlements, roads or routes in ver 3.0)
     (L6 rendering lives in scene_map.js; detailGen re-resolves a viewport for its zoom LOD.)
   toContract(D) maps the layer outputs onto the UI data contract (z_topo, z_water, water_type, temp_m, …). */
(function () {
  'use strict';
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const GW = 384, GH = 288, N = GW * GH;
  const ZU = 4000; // elevation unit: H = 1 ↔ 4000 m (all thresholds in H are fixed metres); D.km is the cell size
  const ZTOP = 7200; // elevation ceiling (m): peaks approach it through a tanh soft knee, never a hard cap
  const HTOP = ZTOP / ZU;
  // soft clamp: identity below the knee k, then k + (top − k)·tanh((h − k)/(top − k)) → summits stay sharp
  const softTop = (h, k, top) => (h <= k ? h : k + (top - k) * Math.tanh((h - k) / (top - k)));
  const CF = 3, CW = GW / CF, CH = GH / CF, CN = CW * CH; // climate grid (3 base cells)
  const MONTHS = 12, ANNUAL = 12;
  const MJP = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月', '年平均'];
  // season of each month (0 spring, 1 summer, 2 autumn, 3 winter) — only used for labels / colours
  const MSEASON = [3, 3, 0, 0, 0, 1, 1, 1, 2, 2, 2, 3];
  const ph = (m) => (2 * Math.PI * (m + 0.5)) / 12; // phase of mid-month
  // solar declination at mid-month (Cooper 1969): δ = 23.44° · sin(2π (284 + d) / 365)
  const declM = (m) => 23.44 * Math.sin((2 * Math.PI * (284 + 15 + 30.44 * m)) / 365);
  // annual cycle of the general circulation (belts follow the sun with ~1 month lag): +1 ≈ late July, −1 ≈ late January
  const PHC = Float64Array.from({ length: 12 }, (_, m) => Math.cos(ph(m))), PHS = Float64Array.from({ length: 12 }, (_, m) => Math.sin(ph(m)));
  const beltM = (m) => Math.cos(ph(m) - (2 * Math.PI * 6.9) / 12);
  const B = { OCEAN: 0, LAKE: 1, ICE: 2, TUNDRA: 3, TAIGA: 4, TEMPERATE: 5, RAINFOREST: 6, GRASS: 7, SAVANNA: 8, DESERT: 9, WETLAND: 10, ROCK: 11, VOLCANIC: 12 };
  const BIOMES = [
    { id: 0, name: '海洋', col: [28, 52, 84] },
    { id: 1, name: '湖沼・潟湖（塩湖）', col: [60, 110, 160] },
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
    { id: 12, name: '火山荒原（溶岩・火山礫）', col: [74, 62, 64] },
  ];
  const NB = BIOMES.length;

  /* ---------- small numeric helpers ---------- */
  // V3.4.2a (SPEC 11.1): 2-D length with V8's own Math.hypot procedure (divide by the larger magnitude, Kahan-
  // compensated sum of squares, √ × max) — bit-identical results at ≈ 2× the speed. A plain √(x² + y²) rounds
  // differently and the difference is amplified by the erosion / channel thresholds, so it is not used.
  function hyp2(x, y) {
    const ax = x < 0 ? -x : x, ay = y < 0 ? -y : y, m = ax > ay ? ax : ay;
    if (m === 0 || m !== m || m === Infinity) return Math.hypot(x, y);
    const a = ax / m, b = ay / m, s1 = a * a, p = 0 + s1, c = (p - 0) - s1;
    return Math.sqrt(p + (b * b - c)) * m;
  }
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
  let colSum = null, blurTmp = null;
  function blur(src, w, h, r, passes) { return blurOwn(Float32Array.from(src), w, h, r, passes); }
  // V3.4.2a (SPEC 11): blur a Float32Array the caller owns, in place (no copy); an all-zero field is returned as is
  // (its blur is exactly 0 — empty masks such as "no salt lake on this map" cost nothing)
  function blurOwn(a, w, h, r, passes) {
    const n = w * h;
    let nz = false;
    for (let i = 0; i < n; i++) if (a[i] !== 0) { nz = true; break; }
    if (!nz) return a;
    if (!blurTmp || blurTmp.length < n) blurTmp = new Float32Array(n);
    const b = blurTmp;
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
      // column pass row by row with per-column running sums (cache-friendly; same summation order per column)
      const cs = colSum || (colSum = new Float64Array(w));
      if (cs.length < w) colSum = null;
      const S = cs.length >= w ? cs : new Float64Array(w);
      S.fill(0, 0, w);
      for (let k = -r; k <= r; k++) { const o = clamp(k, 0, h - 1) * w; for (let x = 0; x < w; x++) S[x] += b[o + x]; }
      for (let y = 0; y < h; y++) {
        const o = y * w, oa = Math.min(h - 1, y + r + 1) * w, os = Math.max(0, y - r) * w;
        for (let x = 0; x < w; x++) { a[o + x] = S[x] * inv; S[x] += b[oa + x] - b[os + x]; }
      }
    }
    return a;
  }
  // V3.4.2a (SPEC 11): element-wise maps into a fresh typed array (TypedArray.from(src, fn) takes V8's slow generic path)
  function fmap(src, fn) { const n = src.length, o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = fn(src[i], i); return o; }
  function u8map(src, fn) { const n = src.length, o = new Uint8Array(n); for (let i = 0; i < n; i++) o[i] = fn(src[i], i); return o; }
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

  // D∞ flow directions (Tarboton 1997). Each of the 8 triangular facets around a cell (a cardinal neighbour e1
  // and the adjacent diagonal e2) gives a plane; the steepest downslope direction r ∈ [0, π/4] inside the best
  // facet is the continuous flow angle. Flow is split between e1 and e2 in proportion to the angle
  // (e1: 1 − r/(π/4), e2: r/(π/4)), so drainage and channels are no longer forced onto the 8 grid directions.
  // Output: r1, r2 (receivers, −1 = none), w1 (share of r1), vx, vy (unit flow vector), sl (steepest slope).
  // Cells where wet(i) is false (sea, lakes when asked) are not processed.
  // surface elevation: land H, lake water surface z_lake (lake cells), sea 0 (H ≤ 0 elsewhere is kept for bathymetry)
  function surfaceOf(H, zl, lake, out) {
    const n = H.length, o = out || new Float32Array(n);
    for (let i = 0; i < n; i++) o[i] = H[i] > 0 ? H[i] : lake[i] > 0.5 && zl[i] > 0 ? zl[i] : H[i];
    return o;
  }
  const DINF_F = [[1, 0, 1, -1], [0, -1, 1, -1], [0, -1, -1, -1], [-1, 0, -1, -1], [-1, 0, -1, 1], [0, 1, -1, 1], [0, 1, 1, 1], [1, 0, 1, 1]];
  function dinf(F, w, h, active, out) {
    const n = w * h, q4 = Math.PI / 4;
    const o = out || { r1: new Int32Array(n), r2: new Int32Array(n), w1: new Float32Array(n), vx: new Float32Array(n), vy: new Float32Array(n), sl: new Float32Array(n) };
    const { r1, r2, w1, vx, vy, sl } = o;
    r1.fill(-1); r2.fill(-1); vx.fill(0); vy.fill(0); sl.fill(0); w1.fill(1);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!active(i)) continue;
        const e0 = F[i];
        let bs = 0, bk = -1, bcs = 0, bs1 = 0, bs2 = 0;
        for (let k = 0; k < 8; k++) {
          const f = DINF_F[k], x1 = x + f[0], y1 = y + f[1], x2 = x + f[2], y2 = y + f[3];
          if (x1 < 0 || y1 < 0 || x1 >= w || y1 >= h || x2 < 0 || y2 < 0 || x2 >= w || y2 >= h) continue;
          const e1 = F[y1 * w + x1], e2 = F[y2 * w + x2], s1 = e0 - e1, s2 = e1 - e2;
          if (s1 <= 0 && e0 - e2 <= 0) continue; // no descent across this facet
          // facet angle r = atan2(s2, s1) clamped to [0, π/4]; the angle itself is only needed for the winner
          let s, cs;
          if (s2 <= 0) { s = s1; cs = 0; }
          else if (s2 >= s1) { s = (e0 - e2) / Math.SQRT2; cs = 2; }
          else { s = Math.sqrt(s1 * s1 + s2 * s2); cs = 1; }
          if (s > bs) { bs = s; bk = k; bcs = cs; bs1 = s1; bs2 = s2; }
        }
        if (bk < 0) continue;
        const br = bcs === 0 ? 0 : bcs === 2 ? q4 : Math.atan2(bs2, bs1); // the angle is needed for the flow split only
        const f = DINF_F[bk], j1 = (y + f[1]) * w + x + f[0], j2 = (y + f[3]) * w + x + f[2];
        let a = 1 - br / q4;
        if (a > 0.999) a = 1; else if (a < 0.001) a = 0;
        r1[i] = a > 0 ? j1 : j2; r2[i] = a > 0 && a < 1 ? j2 : -1; w1[i] = a > 0 ? a : 1;
        // unit vector: cos r along e1, sin r along the perpendicular step e1 → e2
        const c = Math.cos(br), s = Math.sin(br);
        vx[i] = c * f[0] + s * (f[2] - f[0]); vy[i] = c * f[1] + s * (f[3] - f[1]);
        sl[i] = bs;
      }
    return o;
  }
  // dominant D∞ receiver (larger share) and its distance, for single-receiver solvers (FastScape, Strahler)
  function dinfMain(o, w, n) {
    const rec = new Int32Array(n).fill(-1), rl = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const j = o.w1[i] >= 0.5 || o.r2[i] < 0 ? o.r1[i] : o.r2[i];
      rec[i] = j;
      if (j >= 0) rl[i] = (j % w) !== (i % w) && ((j / w) | 0) !== ((i / w) | 0) ? Math.SQRT2 : 1;
    }
    return { rec, rl };
  }
  // Sub-cell streamline of the D∞ flow field: the flow vector is interpolated bilinearly between cell centres
  // and integrated in half-cell steps (so channels bend continuously and tributaries meet at natural angles).
  // stop(c) → true ends the line in cell c (sea, lake, an already traced channel); if the field stalls
  // (flats, saddles) the walker hops to the dominant receiver so every line reaches its outlet.
  let slSeen = null; const slTouched = [];
  function streamline(x, y, w, h, vx, vy, rec, stop, push, maxSteps) {
    if (!slSeen || slSeen.length < w * h) slSeen = new Uint8Array(w * h);
    const seen = slSeen;
    try { return slWalk(x, y, w, h, vx, vy, rec, stop, push, maxSteps, seen); } finally { for (const c of slTouched) seen[c] = 0; slTouched.length = 0; }
  }
  function slWalk(x, y, w, h, vx, vy, rec, stop, push, maxSteps, seen) {
    let c = Math.round(y) * w + Math.round(x), stay = 0;
    for (let s = 0; s < maxSteps; s++) {
      if (stop(c, x, y)) return c;
      push(x, y, c);
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      let ux = 0, uy = 0;
      for (let q = 0; q < 4; q++) {
        const xx = x0 + (q & 1), yy = y0 + (q >> 1);
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const k = yy * w + xx, wt = ((q & 1) ? fx : 1 - fx) * ((q >> 1) ? fy : 1 - fy);
        ux += vx[k] * wt; uy += vy[k] * wt;
      }
      const L = hyp2(ux, uy), vc = seen[c] + 1;
      if (vc === 1) slTouched.push(c);
      if (vc < 255) seen[c] = vc;
      if (L < 0.25 || vc > 6 || stay > 4) {
        const r = rec[c];
        if (r < 0) return -1;
        x = r % w; y = (r / w) | 0; stay = 0;
      } else {
        x += (0.5 * ux) / L; y += (0.5 * uy) / L;
        // keep the line inside the receiving cells' corridor (no drifting onto an interfluve)
        if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return -1;
      }
      const c2 = Math.round(y) * w + Math.round(x);
      stay = c2 === c ? stay + 1 : 0;
      c = c2;
    }
    return -1;
  }
  const TTYPES = ['island', 'coast', 'bay', 'archi', 'strait', 'continent'];
  // typeSel: one type id, 'random' (any of the six), or an array of allowed ids (the 生成 tab checkboxes) →
  // the same seed picks one of them with the seed's own RNG
  function uplift(seed, typeSel, dyn) {
    const rng = Lab.RNG(seed), n = Lab.Noise(seed), n2 = Lab.Noise(seed + 101);
    const pool = Array.isArray(typeSel) ? typeSel.filter((t) => TTYPES.includes(t)) : typeSel && typeSel !== 'random' ? [typeSel] : TTYPES;
    const type = pool.length ? pool[pool.length > 1 ? rng.int(0, pool.length - 1) : 0] : TTYPES[rng.int(0, TTYPES.length - 1)];
    // V3.2 continent: independent continent (80 %, ringed by open ocean) or sub-continent (20 %, one side runs on
    // beyond the map edge), decided by the same seed
    const sub = type === 'continent' && rng() < 0.2;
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
    // continent (V3.2.1): 2–4 craton nuclei = asymmetric (egg-shaped) elliptical lobes, free rotation 0–2π, centres
    // scattered around the middle (u ∈ cx ± 0.26, v ∈ cy ± 0.22), joined by a smooth maximum; plus 2–4 subsiding
    // troughs (inland / marginal seas, gulfs) as smoothstep basins along random chords
    const lobes = [];
    if (type === 'continent') for (let k = 0, nk = rng.int(2, 4); k < nk; k++) {
      const a = rng.range(0.2, 0.4);
      lobes.push([cx + rng.range(-0.26, 0.26), cy + rng.range(-0.22, 0.22), a, a * rng.range(0.45, 0.85), rng() * 6.2832, rng.range(0.12, 0.32), rng() * 6.2832]);
    }
    const smax = (a, b, k) => 0.5 * (a + b + Math.sqrt((a - b) * (a - b) + k * k)); // smooth union (C¹)
    const sinks = [];
    if (type === 'continent') for (let k = 0, nk = rng.int(2, 4); k < nk; k++) sinks.push([rng.range(0.15, A - 0.15), rng.range(0.15, 0.85), rng.range(0.07, 0.16), rng.range(0.03, 0.06), rng() * 3.1416, rng.range(0.25, 0.45)]);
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
          for (const [ix, iy, r] of isl) { const d = hyp2(u - ix, v - iy) / r + 0.9 * w; g = Math.max(g, 0.45 * (1 - d * d)); }
          return g;
        }
        case 'strait': { const lineT = s + 0.06 * Math.sin(t * 7 + ang) + 0.05 * w; return Math.abs(lineT) * 3.4 - 0.05 + 0.05 * Math.abs(t); }
        case 'continent': {
          let g;
          if (sub) g = (s + 0.16 + 0.14 * w) * 1.25; // sub-continent: one coast, the land runs on beyond the edge
          else {
            g = -0.4;
            for (const [lx, ly, la, lb, lr, egg, eth] of lobes) {
              const du = u - lx, dv = v - ly, c = Math.cos(lr), sn = Math.sin(lr);
              const a = (du * c + dv * sn) / la, b = (-du * sn + dv * c) / lb, th = Math.atan2(b, a);
              const d = hyp2(a, b) / (1 + egg * Math.cos(th - eth)); // egg: one blunt end, one tapering end
              g = smax(g, 0.45 - 0.75 * d - 0.2 * w, 0.08);
            }
          }
          // inland / marginal seas: elongated subsiding basins (smoothstep profile, flat floor, no Gaussian bell)
          for (const [sx, sy, len, wid, th, dep] of sinks) {
            const du = u - sx, dv = v - sy, al = du * Math.cos(th) + dv * Math.sin(th), ac = -du * Math.sin(th) + dv * Math.cos(th);
            g -= dep * smooth(1, 0.55, Math.abs(al) / len + 0.25 * w) * smooth(1, 0.45, Math.abs(ac) / wid + 0.3 * w);
          }
          return g;
        }
      }
      return 0;
    };
    const n3 = Lab.Noise(seed + 211), n4 = Lab.Noise(seed + 317);
    // Multi-stage domain warping (Quilez 2002 "warped fBm": f(p + k·g(p + k·h(p)))): the coordinates are bent twice,
    // so shapes inherit folds at several scales instead of the radial symmetry of the base shape functions.
    // Rock hardness R (0 = soft sediments … 1 = resistant basement / lava caprock) is a warped low-frequency field
    // with sharp lithological contacts. It is the shared variable of all large landforms:
    //   · broad uplift of hard blocks whose small-scale relief is subdued (flat-lying caprock) → plateaus once the
    //     soft rock around them is stripped by erosion (the erodibility K ∝ 1 − R in the droplet & stream-power laws)
    //   · subsidence troughs ringed by uplift belts → basins, later floored by Exner sediment infill
    //   · soft, low ground → depositional plains
    const field = (u, v) => {
      const qx = n.fbm(u * 2.0, v * 2.0, 4), qy = n.fbm(u * 2.0 + 5.2, v * 2.0 + 1.3, 4);
      const rx = n.fbm(u * 2.6 + 1.7 * qx + 1.7, v * 2.6 + 1.7 * qy + 9.2, 4), ry = n.fbm(u * 2.6 + 1.7 * qx + 8.3, v * 2.6 + 1.7 * qy + 2.8, 4);
      const R = clamp(0.5 + 0.95 * n3.fbm(u * 1.7 + 0.35 * rx, v * 1.7 + 0.35 * ry, 4), 0, 1);
      return [qx, qy, rx, ry, R];
    };
    const raw = (x, y, out) => {
      const u = x / GH, v = y / GH;
      const [qx, qy, rx, ry, R] = field(u, v);
      const e = n.fbm(u * 3 + rx * 0.55, v * 3 + ry * 0.55, 6);
      const rid = n2.ridged(u * 3.4 + rx * 0.35, v * 3.4 + ry * 0.35, 5);
      let base = e * 0.85 + shape(u + 0.1 * rx, v + 0.1 * ry, n2.fbm(u * 2.2 + 3 + qx, v * 2.2 + qy, 3));
      const land = smooth(0.02, 0.22, base);
      const blk = smooth(0.6, 0.67, R); // hard block (sharp lithological contact)
      base += blk * (0.08 + 0.12 * dyn) * land; // isostatic / epeirogenic uplift of the resistant block
      const bf = n4.fbm(u * 1.5 + 0.2 * rx + 3.3, v * 1.5 + 0.2 * ry, 3);
      const inl = smooth(0.1, 0.32, base) * (1 - blk);
      base -= smooth(-0.2, -0.42, bf) * (0.1 + 0.1 * dyn) * inl; // subsiding trough
      base += Math.exp(-(((bf + 0.1) / 0.08) ** 2)) * (0.06 + 0.1 * dyn) * inl; // flanking uplift belts
      if (out) out[0] = R;
      return base + rid * rid * (0.25 + 0.9 * dyn) * smooth(0.06, 0.45, base) * (1 - 0.75 * blk) + rid * 0.1 * smooth(0, 0.2, base) * (1 - 0.5 * blk);
    };
    // fractal roughening right at sea level (|z| ≲ 300 m): ridged high-frequency noise along warped coordinates
    // raises the fractal dimension of the shoreline → sharp headlands, narrow inlets, chains of small capes
    const coastRough = (x, y, h) => {
      const g = Math.exp(-((h / 0.07) ** 2));
      if (g < 0.01) return h;
      const u = x / GH, v = y / GH;
      const wx = n4.fbm(u * 9 + 1.1, v * 9, 3), wy = n4.fbm(u * 9, v * 9 + 4.4, 3);
      const r = n2.ridged(u * 16 + wx * 0.9, v * 16 + wy * 0.9, 4);
      return h + g * (0.075 * (r - 0.55) + 0.03 * n3.fbm(u * 34, v * 34, 3));
    };
    const Rk = new Float32Array(N), tmp = [0];
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) { Hm[y * GW + x] = raw(x, y, tmp); Rk[y * GW + x] = tmp[0]; }

    // V3.3.1: islands / archipelagos keep the V3.1 14-cell taper (they lie in open ocean). The independent continent no
    // longer has a drowned rim (the V3.2.1 edgeMask is abolished, D.emask = null): its lobes sit near the centre, and
    // land that reaches the frame simply continues beyond it — the padding evaluates the same field `raw` (2.1),
    // so peninsulas run on past the edge instead of being cut along a frame-parallel line
    const fade = type === 'island' || type === 'archi';
    const emask = null;
    const LANDF = type === 'continent' ? (sub ? rng.range(0.48, 0.65) : rng.range(0.32, 0.48)) : { island: 0.42, coast: 0.5, bay: 0.5, archi: 0.27, strait: 0.6 }[type];
    const sorted = Float32Array.from(Hm).sort();
    const thr = sorted[Math.floor(N * (1 - LANDF))], mx = sorted[N - 1], mn = sorted[0];
    // dynamic terrain: the land hypsometry exponent and the relief gain grow together → higher peaks AND
    // lower, broader lowlands (larger elevation variance), instead of uniformly raising everything
    const ex2 = 1.55 + 0.75 * dyn, gain = 0.72 + 0.62 * dyn;
    const tf = (h0) => {
      const h = h0 - thr;
      // soft clamp (tanh knee) instead of min(1, ·): high dyn steepens the summits rather than flattening them
      let o = h > 0 ? softTop(gain * Math.pow(h / (mx - thr), ex2), 0.7, 1.45) : h / (thr - mn);
      if (type === 'archi' && o > 0) o *= 0.62;
      return o;
    };
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) { const i = y * GW + x; Hm[i] = coastRough(x, y, tf(Hm[i])); }
    if (fade)
      for (let y = 0; y < GH; y++)
        for (let x = 0; x < GW; x++) {
          const b = Math.min(x, y, GW - 1 - x, GH - 1 - y);
          if (b < 14) { const i = y * GW + x; Hm[i] = -0.35 + (Hm[i] + 0.35) * smooth(0, 14, b); }
        }
    // the same seed's macro landform evaluated anywhere (also outside the window → climate padding):
    // islands and archipelagos lie in open ocean, coasts / bays / straits continue beyond the map edge
    const at = (x, y) => {
      if (fade && (x < 0 || y < 0 || x > GW - 1 || y > GH - 1)) return -0.35;
      return coastRough(x, y, tf(raw(x, y)));
    };
    // target land-fraction band of the type (continent only; the V3.1 types carry none)
    const landR = type === 'continent' ? (sub ? [0.48, 0.65] : [0.32, 0.48]) : null;
    return { H: Hm, type, sub, rng, at, R: Rk, landR, emask };
  }

  // particle (droplet) hydraulic erosion: each droplet follows the gradient with inertia, erodes while its
  // sediment capacity (∝ slope · speed · water) exceeds its load and deposits where it slows → V-valleys, fans
  function erode(H, seed, dyn, Rh) {
    const rng = Lab.RNG(seed ^ 0x2f6b1e3d);
    const drops = Math.round(40000 + 42000 * dyn);
    const INERTIA = 0.06, CAP = 4, MINCAP = 0.004, DEP = 0.3, ERO = 0.32, EVAP = 0.02, GRAV = 4, LIFE = 34;
    const R = 2, bo = [], bw = [];
    let ws = 0;
    for (let y = -R; y <= R; y++)
      for (let x = -R; x <= R; x++) {
        const d = hyp2(x, y);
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
        const len = hyp2(dx, dy);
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
          const a = Math.min((cap - sed) * ERO * (1.35 - 1.1 * Rh[ci]), -dh); // erodibility ∝ 1 − hardness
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

  /* ======================= L1 地殻・地形: plate tectonics, stress, uplift & volcanoes ======================= */
  // real map width per terrain type (km); one base cell = L_map / GW
  const LMAP = { island: [90, 120], archi: [300, 500], bay: [300, 500], coast: [1200, 1800], strait: [1200, 1800], continent: [3000, 6000] };
  const BT = { NONE: 0, CONV: 1, DIV: 2, TRANS: 3, COLL: 4 };
  const BT_JP = ['—', '収束（沈み込み）', '発散（リフト）', 'トランスフォーム（横ずれ）', '収束（大陸衝突）'];

  // Plates are warped-Voronoi cells around seeds placed in real km so that the primary boundary has a
  // physically sensible position for the map's scale (e.g. a 100 km island sits on the volcanic arc
  // ~150 km behind a trench that lies off the map). Relative plate velocity resolved on the local boundary
  // normal gives convergence / divergence / shear, from which uplift profiles across the boundary follow.
  function tectonics(D, opt) {
    const { rng, H, km } = D;
    const nzT = Lab.Noise(D.seed + 777), nzW = Lab.Noise(D.seed + 778);
    const Lx = GW * km, Ly = GH * km, cx = Lx / 2, cy = Ly / 2, big = Lx >= 1000;
    const dyn = opt.dyn;
    const r0 = rng();
    let style;
    if (D.type === 'island') style = r0 < 0.5 ? 'arc' : r0 < 0.8 ? 'hotspot' : 'rift';
    else if (D.type === 'archi') style = r0 < 0.6 ? 'arc' : r0 < 0.85 ? 'hotspot' : 'transform';
    else style = r0 < 0.38 ? 'arc' : r0 < 0.68 ? 'collision' : r0 < 0.86 ? 'rift' : 'transform';
    // direction toward land (sea centroid → land centroid) orients subduction under the continent
    let lx = 0, ly = 0, ln = 0, sx = 0, sy = 0, sn = 0;
    for (let y = 0; y < GH; y += 2)
      for (let x = 0; x < GW; x += 2) {
        if (H[y * GW + x] > 0) { lx += x; ly += y; ln++; } else { sx += x; sy += y; sn++; }
      }
    let gx = ln && sn ? lx / ln - sx / sn : 1, gy = ln && sn ? ly / ln - sy / sn : 0;
    const gl = hyp2(gx, gy) || 1;
    gx /= gl; gy /= gl;
    let nx, ny;
    if (style === 'arc' && (D.type === 'coast' || D.type === 'bay' || D.type === 'strait' || D.type === 'continent')) {
      const a = Math.atan2(gy, gx) + rng.range(-0.45, 0.45);
      nx = Math.cos(a); ny = Math.sin(a);
    } else { const a = rng() * 6.2832; nx = Math.cos(a); ny = Math.sin(a); }
    const tx = -ny, ty = nx;
    // projections of land cells on n (km from centre) → boundary offset o
    const proj = [];
    for (let y = 0; y < GH; y += 2) for (let x = 0; x < GW; x += 2) if (H[y * GW + x] > 0) proj.push(((x + 0.5) * km - cx) * nx + ((y + 0.5) * km - cy) * ny);
    proj.sort((a, b) => a - b);
    const q = (f) => (proj.length ? proj[Math.floor(clamp(f, 0, 0.999) * proj.length)] : 0);
    // V3.2 scale adaptation, anchored on V3.1: every width is max(V3.1 constant, a multiple of the cell size km), so the
    // five V3.1 types (km ≤ 4.7) keep their constants and continents (km 7.8–15.6) never draw one-cell-wide belts
    const kS = Math.max(1, km / 10); // = 4.5·km / 45
    const ARC_D = Math.max(150, 12.5 * km); // km from trench to volcanic front (typical 100–200 km); s_P = 0.8·ARC_D
    let o;
    if (style === 'arc') o = big || D.type === 'bay' ? q(0.04) - rng.range(70, 120) * kS : -ARC_D + rng.range(-25, 25);
    else if (style === 'rift') o = big ? q(rng.range(0.3, 0.7)) : rng.range(-0.15, 0.15) * Lx;
    else if (style === 'transform') o = q(rng.range(0.25, 0.75));
    else if (style === 'collision') o = q(rng.range(0.35, 0.6)); // suture through the continent
    else o = Math.max(Lx, Ly) * 2.5; // hotspot: the nearest boundary is far away
    const S = Math.max(900, 1.2 * Lx);
    const seeds = [
      { x: cx + nx * (o - S), y: cy + ny * (o - S) },
      { x: cx + nx * (o + S), y: cy + ny * (o + S) },
    ];
    // V3.2 plate count (continuous in L_map): N = round(clamp(1.6 + 0.9·log2(L_map / 100), 2, 6)).
    // Extra plates sit around the primary pair, 0.75–1.05 L_map out along the strike, so their boundaries cross
    // the map flanks and the primary boundary keeps its V3.1 role.
    const NPL = Math.round(clamp(1.6 + 0.9 * Math.log2(Lx / 100), 2, 6));
    for (let k = 2; k < NPL; k++) {
      const sg = rng() < 0.5 ? -1 : 1, side = k % 2 ? -1 : 1, f = rng.range(0.75, 1.05), sh = rng.range(-0.35, 0.35) * Lx;
      seeds.push({ x: cx + nx * (o + sg * S * 0.25 + sh) + tx * side * Lx * f, y: cy + ny * (o + sg * S * 0.25 + sh) + ty * side * Lx * f });
    }
    // velocities (cm/yr)
    const va = rng.range(1, 3), aa = rng() * 6.2832;
    seeds[0].vx = va * Math.cos(aa); seeds[0].vy = va * Math.sin(aa);
    let rx = 0, ry = 0;
    if (style === 'arc' || style === 'collision') { const v = rng.range(4, 9); rx = -nx * v + tx * v * rng.range(-0.3, 0.3); ry = -ny * v + ty * v * rng.range(-0.3, 0.3); }
    else if (style === 'rift') { const v = rng.range(2, 5); rx = nx * v; ry = ny * v; }
    else if (style === 'transform') { const v = rng.range(3, 6) * (rng() < 0.5 ? -1 : 1); rx = tx * v + nx * rng.range(-0.6, 0.6); ry = ty * v + ny * rng.range(-0.6, 0.6); }
    else { const v = rng.range(4, 9), a = rng() * 6.2832; rx = Math.cos(a) * v; ry = Math.sin(a) * v; }
    seeds[1].vx = seeds[0].vx + rx; seeds[1].vy = seeds[0].vy + ry;
    for (let k = 2; k < seeds.length; k++) { const v = rng.range(2, 6), a = rng() * 6.2832; seeds[k].vx = Math.cos(a) * v; seeds[k].vy = Math.sin(a) * v; }
    const NP = seeds.length;
    // Boundary wobble (V3.2): ONE low-frequency octave, amplitude 4 % of the map width, wavelength 0.45·L_map — the
    // boundaries keep large-scale arcs (no marbled swirls); the multi-stage domain warp stays in relief / R / land shape
    const Ww = 0.45 * Lx, Wa = 0.04 * Lx;
    // V3.3.1 (SPEC 3.1): + one mid-wavelength undulation (λ_m = 0.14–0.24·L_map, amplitude 0.012·L_map, displacing
    // across the strike only, so it bends the trace without swirling it) and transform steps: along the strike, every
    // 0.18–0.35·L_map the boundary axis is offset sideways by ±(0.025–0.06)·L_map, the offset switching over a short
    // ramp 0.02·L_map wide (the ramp becomes a transform segment). Own RNG: the plate seeds and velocities are unchanged.
    const rgB = Lab.RNG((D.seed ^ 0x51ed270b) >>> 0), nzM = Lab.Noise(D.seed + 4127);
    const Wm = rgB.range(0.14, 0.24) * Lx, Am = 0.012 * Lx, ramp = 0.02 * Lx;
    const mkSteps = () => {
      const K = [], O = [];
      for (let a = -0.9 * Lx - rgB.range(0, 0.3) * Lx; a < 0.9 * Lx; a += rgB.range(0.18, 0.35) * Lx) { K.push(a); O.push((rgB() < 0.5 ? -1 : 1) * rgB.range(0.025, 0.06) * Lx); }
      return (a) => { let o = 0; for (let k = 0; k < K.length; k++) o += O[k] * smooth(K[k] - ramp, K[k] + ramp, a); return o; };
    };
    // two step / undulation sets: along t (offsets ⟂ the primary boundary) and along n (offsets ⟂ boundaries that run
    // across the primary one, e.g. those of the extra plates), so every boundary gets bends and transform steps
    const stepT = mkSteps(), stepN = mkSteps();
    const WXc = new Float32Array(N), WYc = new Float32Array(N);
    for (let y = 0; y < GH; y++)
      for (let x = 0; x < GW; x++) {
        const i = y * GW + x, X = (x + 0.5) * km, Y = (y + 0.5) * km;
        const al0 = (X - cx) * tx + (Y - cy) * ty, an0 = (X - cx) * nx + (Y - cy) * ny;
        const dn = Am * nzM.n2(al0 / Wm, 4.3) + stepT(al0), dt = Am * nzM.n2(an0 / Wm, 8.9) + stepN(an0);
        WXc[i] = X + Wa * nzW.n2(X / Ww, Y / Ww) + nx * dn + tx * dt; WYc[i] = Y + Wa * nzW.n2(X / Ww + 7.7, Y / Ww + 3.1) + ny * dn + ty * dt;
      }
    const p1 = new Uint8Array(N), p2 = new Uint8Array(N), sraw = new Float32Array(N), alongA = new Float32Array(N);
    const dist = new Float32Array(NP);
    const landCnt = new Float32Array(NP), cnt = new Float32Array(NP);
    let pair = {};
    const voronoi = () => {
      landCnt.fill(0); cnt.fill(0); pair = {};
      for (let i = 0; i < N; i++) {
        const wx = WXc[i], wy = WYc[i];
        let a = 0, b = 1;
        for (let k = 0; k < NP; k++) dist[k] = hyp2(wx - seeds[k].x, wy - seeds[k].y);
        if (dist[b] < dist[a]) { a = 1; b = 0; }
        for (let k = 2; k < NP; k++) { if (dist[k] < dist[a]) { b = a; a = k; } else if (dist[k] < dist[b]) b = k; }
        p1[i] = a; p2[i] = b;
        sraw[i] = (dist[b] - dist[a]) / 2; // ≈ distance to the a|b boundary (km), ≥ 0
        alongA[i] = (wx - cx) * tx + (wy - cy) * ty;
        cnt[a]++;
        if (H[i] > 0) landCnt[a]++;
      }
    };
    voronoi();
    // classify each plate pair from the relative velocity on the pair's normal
    const pairOf = (a, b) => { // (pair cache is reset by voronoi())
      const key = a < b ? a * 8 + b : b * 8 + a;
      if (pair[key]) return pair[key];
      const A = seeds[Math.min(a, b)], Bp = seeds[Math.max(a, b)];
      let ux = Bp.x - A.x, uy = Bp.y - A.y;
      const ul = hyp2(ux, uy); ux /= ul; uy /= ul;
      const dvx = Bp.vx - A.vx, dvy = Bp.vy - A.vy;
      const conv = -(dvx * ux + dvy * uy), shear = dvx * -uy + dvy * ux;
      let type = Math.abs(conv) > Math.abs(shear) * 0.7 ? (conv > 0 ? BT.CONV : BT.DIV) : BT.TRANS;
      const fa = landCnt[Math.min(a, b)] / Math.max(1, cnt[Math.min(a, b)]), fb = landCnt[Math.max(a, b)] / Math.max(1, cnt[Math.max(a, b)]);
      let over = fa >= fb ? Math.min(a, b) : Math.max(a, b);
      if (type === BT.CONV && style === 'arc' && !big && D.type !== 'bay') over = 1; // the map's centre rides on the arc
      if (type === BT.CONV && ((fa > 0.38 && fb > 0.38 && style !== 'arc') || style === 'collision')) type = BT.COLL;
      return (pair[key] = { type, conv, shear, over, ux, uy });
    };
    // Convergence guarantee (V3.2): with ≥ 3 plates and a non-hotspot style, at least one convergent / collision
    // boundary must run through the land or along its edge (|s| ≤ max(150 km, 12·km) from a land cell). If none does,
    // an extra plate k is moved so that its boundary with the owner j of a random land cell L passes through L
    // (|k − L| = |j − L|), and k is given a velocity converging on j. Up to 8 tries.
    const convBand = Math.max(150, 12 * km);
    const hasConv = () => {
      for (let i = 0; i < N; i += 3) {
        if (H[i] <= 0 || sraw[i] > convBand) continue;
        const ty = pairOf(p1[i], p2[i]).type;
        if (ty === BT.CONV || ty === BT.COLL) return true;
      }
      return false;
    };
    if (NP >= 3 && style !== 'hotspot' && !hasConv()) {
      const landI = [];
      for (let i = 0; i < N; i += 5) if (H[i] > 0.02) landI.push(i);
      for (let tr = 0; tr < 8 && landI.length; tr++) {
        const i = landI[rng.int(0, landI.length - 1)], LX = WXc[i], LY = WYc[i];
        const k = 2 + (tr % (NP - 2)), j = p1[i] === k ? p2[i] : p1[i];
        const r = hyp2(LX - seeds[j].x, LY - seeds[j].y), a = rng() * 6.2832;
        seeds[k].x = LX + Math.cos(a) * r; seeds[k].y = LY + Math.sin(a) * r;
        let ux = seeds[k].x - seeds[j].x, uy = seeds[k].y - seeds[j].y;
        const ul = hyp2(ux, uy) || 1; ux /= ul; uy /= ul;
        const v = rng.range(4, 8);
        seeds[k].vx = seeds[j].vx - ux * v; seeds[k].vy = seeds[j].vy - uy * v; // k closes on j
        voronoi();
        if (hasConv()) break;
      }
    }
    const btype = new Uint8Array(N), sdist = new Float32Array(N), stress = new Float32Array(N), Ut = new Float32Array(N);
    const craton = new Float32Array(N), plat = new Float32Array(N), fore = new Float32Array(N);
    // orogen height scale: full height on continental maps, reduced with the land mass on small maps
    const hT = big ? 1 : D.hScale || 1, cratonic = D.type === 'coast' || D.type === 'bay' || D.type === 'strait' || D.type === 'continent';
    const bigArc = big && style === 'arc';
    const Wp = clamp(0.24 * Lx, 120, 900); // plateau width (km); = V3.1 (≤ 420 km) for L_map ≤ 1800 km
    // belt widths (km): V3.1 constant or a multiple of the cell size, whichever is larger
    const cvF = big ? Math.max(45, 4.5 * km) : 35, cvB = big ? Math.max(140, 12 * km) : 85; // subduction cordillera front / back
    const clF = Math.max(40, 4.5 * km), clB = Math.max(110, 11 * km); // collision range front / back
    const dvW = Math.max(22, 2.2 * km), kD = dvW / 22; // rift master-fault offset; rift scale factor
    const kC = clF / 40, kB = cvB / 140; // foreland / trench scale factors (1 on V3.1 maps)
    const d1 = Math.max(220, 0.14 * Lx), d2 = Math.max(650, 0.36 * Lx); // craton transition from active margins
    const Ap = clamp(3300 * hT * (0.65 + 0.55 * dyn), 2000, 4500); // plateau surface (m)
    const plate = p1;
    // V3.3.1 (SPEC 3.5): along-strike segmentation of the orogens, from the along-strike coordinate a (km):
    // massifs A(a) = clamp(0.75 + 0.8·n(a/λ_A), 0.3, 1.3), λ_A = clamp(0.22·L_map, 180, 1400) km (summit groups and
    // lower stretches); saddles 1 − 0.6·smooth(0.3, 0.6, n(a/λ_P)), λ_P = clamp(0.09·L_map, 70, 500) km (deep passes);
    // crest shift δ(a) = 0.35·w·n(1.7a/λ_A) (the main divide wanders inside the belt); en-echelon rows: where
    // e(a) = smooth(0.1, 0.4, n(a/λ_A + 21)) the strike-parallel ridges are mixed with oblique ridges (s + 0.45a);
    // spurs: where b(a) = smooth(0.2, 0.5, n(a/(0.6λ_A) + 31)) a branch range of 0.55 relative height splits off
    // 1.6·w behind the crest. n = one octave of gradient noise (≈ [−1, 1]).
    const nzG = Lab.Noise(D.seed + 4231), lamA = clamp(0.22 * Lx, 180, 1400), lamP = clamp(0.09 * Lx, 70, 500);
    const segm = (al, s, sC, wF, wB) => {
      const A = clamp(0.75 + 0.8 * nzG.n2(al / lamA, 3.1), 0.3, 1.3);
      const sad = 1 - 0.6 * smooth(0.3, 0.6, nzG.n2(al / lamP + 0.3 * nzG.n2(al / lamA, 9.4), 7.7));
      const dC = 0.35 * wB * nzG.n2((1.7 * al) / lamA, 11.3);
      const sp = smooth(0.2, 0.5, nzG.n2(al / (0.6 * lamA) + 31, 2.2));
      const ds = s - sC - dC;
      const g = Math.exp(-((ds / (ds < 0 ? wF : wB)) ** 2)), gs = sp * 0.55 * Math.exp(-(((ds - 1.6 * wB) / (0.7 * wB)) ** 2));
      return { g: Math.max(g, gs) * A * sad, e: smooth(0.1, 0.4, nzG.n2(al / lamA + 21, 5.5)) };
    };
    for (let i = 0; i < N; i++) {
      const P = pairOf(p1[i], p2[i]);
      const s = P.type === BT.CONV || P.type === BT.COLL ? (p1[i] === P.over ? sraw[i] : -sraw[i]) : sraw[i] * (p1[i] < p2[i] ? 1 : -1);
      btype[i] = P.type; sdist[i] = s;
      const fall = Math.exp(-Math.abs(s) / 250);
      stress[i] = (P.type === BT.TRANS ? 0.25 * Math.sign(P.conv) : clamp(P.conv / 6, -1.2, 1.4)) * fall;
      const x = i % GW, y = (i / GW) | 0, X = (x + 0.5) * km, Y = (y + 0.5) * km;
      // ridges elongated parallel to the boundary (fold-and-thrust belts)
      const al = alongA[i];
      let rid = nzT.ridged(s / (38 * kS), al / (95 * kS), 4);
      let u = 0, pl = 0, fb = 0;
      if (P.type === BT.CONV) {
        const cv = clamp(P.conv / 6, 0.35, 1.4), sP = ARC_D * 0.8; // s_P = max(120, 10·km)
        if (s < 0) u = -2600 * cv * Math.exp(-(((s + 30 * kS) / (30 * kS)) ** 2)) * (H[i] < 0.03 ? 1 : 0.25) + 160 * Math.exp(-(((s + 120 * kS) / (50 * kS)) ** 2));
        else {
          // asymmetric cordillera: steep trench-facing front (w 45 km), long gentle back slope (w 140 km);
          // weakly modulated by the ridges so the belt stays continuous along strike
          const sg = segm(al, s, sP, cvF, cvB), g = sg.g;
          if (sg.e > 0) rid = (1 - 0.45 * sg.e) * rid + 0.45 * sg.e * nzT.ridged((s + 0.45 * al) / (26 * kS), (al - 0.45 * s) / (70 * kS), 3);
          u = (big ? 4300 : 1500) * hT * (0.6 + 0.6 * dyn) * Math.sqrt(cv) * g * (0.72 + 0.56 * rid) - 500 * cv * Math.exp(-(((s - 45 * kS) / (25 * kS)) ** 2)) * (H[i] < 0.02 ? 1 : 0.3);
          if (bigArc) {
            // back-arc plateau (Altiplano): crust thickened by shortening floats high (Airy isostasy)
            const pw = smooth(sP - 10 * kB, sP + 45 * kB, s) * smooth(sP + Wp + 70 * kB, sP + Wp - 20 * kB, s);
            pl = pw;
            u = Math.max(u, Ap * 0.85 * pw * (1 - 0.22 * clamp((s - sP) / Wp, 0, 1)) * (1 + 0.05 * nzT.n2(al / 140, s / 90)));
            // retro-arc foreland basin: the plateau's load flexes the plate down in front of the back-thrust belt
            fb = smooth(sP + Wp + 30 * kB, sP + Wp + 110 * kB, s) * smooth(sP + Wp + 420 * kB, sP + Wp + 250 * kB, s);
          }
        }
      } else if (P.type === BT.COLL) {
        const cv = clamp(P.conv / 6, 0.35, 1.4);
        // suture range: abrupt wall toward the down-going plate (w 40 km), broad on the over-riding side
        const sg = segm(al, s, 0, clF, clB), g = sg.g;
        if (sg.e > 0) rid = (1 - 0.45 * sg.e) * rid + 0.45 * sg.e * nzT.ridged((s + 0.45 * al) / (26 * kS), (al - 0.45 * s) / (70 * kS), 3);
        u = 5600 * hT * (0.6 + 0.6 * dyn) * Math.sqrt(cv) * g * (0.78 + 0.44 * rid);
        // Tibet-type plateau behind the range: doubled crust, an elevated surface 2000–4500 m
        const pw = smooth(10 * kC, 70 * kC, s) * smooth(Wp + 90 * kC, Wp - 10 * kC, s);
        pl = pw;
        // the surface tilts gently away from the range (≈ 22 % over its width) so it drains outward
        u = Math.max(u, Ap * pw * (1 - 0.22 * clamp(s / Wp, 0, 1)) * (1 + 0.05 * nzT.n2(al / 160, s / 110)));
        // foreland basin (Indo-Gangetic type): flexural moat right at the foot of the wall on the down-going plate
        fb = smooth(-35 * kC, -85 * kC, s) * smooth(-380 * kC, -230 * kC, s); // moat scales with the front width
      } else if (P.type === BT.DIV) {
        const dv = clamp(-P.conv / 3, 0.35, 1.3), as = Math.abs(s);
        if (H[i] > 0.01) u = -950 * dv * Math.exp(-((s / dvW) ** 2)) * (0.8 + 0.4 * nzT.n2(al / (60 * kD), 1.7)) + 650 * dv * Math.exp(-(((as - 58 * kD) / (26 * kD)) ** 2)) * (0.6 + 0.6 * rid);
        else u = 1100 * dv * Math.exp(-((s / (70 * kD)) ** 2)) - 500 * dv * Math.exp(-((s / (8 * kD)) ** 2));
      } else if (P.type === BT.TRANS) {
        const sv = clamp(Math.abs(P.shear) / 4, 0.35, 1.2);
        u = -320 * sv * Math.exp(-((s / (4.5 * kD)) ** 2)) + 260 * sv * nzT.n2(al / (30 * kD), s / (12 * kD)) * Math.exp(-((s / (20 * kD)) ** 2));
      }
      // stable craton far from active margins: the inherited relief is planed down to broad low plains
      const as = Math.abs(s), cr = cratonic ? (P.type === BT.CONV || P.type === BT.COLL ? smooth(d1, d2, as) : smooth(30, 170, as)) * (1 - pl) : 0;
      craton[i] = cr; plat[i] = pl; fore[i] = fb;
      Ut[i] = u;
    }
    const blkR = D.R;
    // Old orogens / shields inside the craton (V3.2, Condie 2016): independent of the present plate boundaries, a
    // low-frequency belt mask (1–2 Appalachian / Ural-type belts along a random strike, wavelength λ_o) times a
    // strike-parallel ridged field. In them the craton keeps dissected uplands of 350–1400 m (dyn-linked);
    // elsewhere the craton is a broad sedimentary platform / plain (0–280 m).
    const nzO = Lab.Noise(D.seed + 1597), aO = rng() * 3.1416, cO = Math.cos(aO), sO = Math.sin(aO);
    const lamO = clamp(0.1 * Lx, 60, 450), oldOrog = new Float32Array(N), ooTop = (350 + 1050 * (0.3 + 0.7 * dyn)) / ZU;
    for (let i = 0; i < N; i++) {
      if (craton[i] <= 0 || H[i] <= 0) continue;
      const X = ((i % GW) + 0.5) * km, Y = (((i / GW) | 0) + 0.5) * km;
      const ac = (X * cO + Y * sO) / lamO, al = (-X * sO + Y * cO) / (3.5 * lamO);
      const env = smooth(0.08, 0.32, nzO.fbm(ac * 0.22 + 3.1, al * 0.6, 2)); // where the old belts run
      oldOrog[i] = env * (0.35 + 0.65 * nzO.ridged(ac + 0.4 * nzO.n2(al * 2, ac * 0.3), al, 3));
    }
    for (let i = 0; i < N; i++) {
      let h = H[i];
      if (h > 0) {
        const c = craton[i];
        // craton: the relief is planed toward 0.06·tanh(h/0.3) (≤ 240 m, still ordered like before), and hard
        // flat-lying caprock keeps low mesas / cuestas (+240 m); old-orogen belts keep 350–1400 m uplands
        if (c > 0) {
          const plain = 0.06 * Math.tanh(h / 0.3) + 0.06 * smooth(0.6, 0.67, blkR[i]) * smooth(0, 0.02, h), oo = oldOrog[i];
          const upl = (350 / ZU + (ooTop - 350 / ZU) * oo) * (0.85 + 0.15 * Math.tanh(h / 0.3)); // keeps the inherited order
          h += c * ((oo > 0.05 ? plain + (upl - plain) * smooth(0.05, 0.35, oo) : plain) - h);
        }
        h *= 1 - 0.9 * plat[i]; // the plateau surface replaces the inherited relief
      }
      h += (Ut[i] > 0 && D.emask ? D.emask[i] : 1) * Ut[i] / ZU; // V3.2.1: no uplift in the drowned rim
      const f = fore[i];
      // foreland moat filled with the orogen's debris → flat lowland 10–40 m above sea level
      if (f > 0 && h > 0) h = h * (1 - 0.88 * f) + f * (0.003 + 0.004 * nzT.n2((i % GW) * km / 90, ((i / GW) | 0) * km / 90) ** 2);
      H[i] = h > 0 ? softTop(h, 1.0, HTOP) : h;
    }
    D.craton = craton; D.plat = plat; D.fore = fore; D.oldOrog = oldOrog;
    // Structural grain: anisotropic ridged noise stretched ×4 along the plate-boundary strike (folds, fault blocks
    // and tilted strata run parallel to the boundary). The strike field is the pair tangent, smoothed in the doubled-
    // angle representation (axial data) so it turns continuously across plates. Applied mostly near sea level, where
    // it carves elongated peninsulas, inlets and straits parallel to the structures (Dalmatian / ria-type coasts).
    {
      const c2 = new Float32Array(N), s2 = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        const P = pairOf(p1[i], p2[i]), a = Math.atan2(P.ux, -P.uy);
        c2[i] = Math.cos(2 * a); s2[i] = Math.sin(2 * a);
      }
      const rb = clamp(Math.round(60 / km), 3, 40), cb = blur(c2, GW, GH, rb, 2), sb = blur(s2, GW, GH, rb, 2);
      const nzG = Lab.Noise(D.seed + 977), Lw = Math.max(2.5, D.Lx / 45); // across-strike wavelength (km)
      for (let i = 0; i < N; i++) {
        const g = Math.exp(-((H[i] / 0.08) ** 2));
        if (g < 0.02) continue;
        const a = 0.5 * Math.atan2(sb[i], cb[i]), tx = Math.cos(a), ty = Math.sin(a);
        const X = ((i % GW) + 0.5) * km, Y = (((i / GW) | 0) + 0.5) * km;
        const al = (X * tx + Y * ty) / (Lw * 4), ac = (-X * ty + Y * tx) / Lw;
        const r = nzG.ridged(al, ac, 4);
        H[i] += g * 0.055 * (0.45 + 0.55 * Math.min(1, Math.abs(stress[i]) * 1.6 + 0.3)) * (r - 0.5);
      }
    }

    // boundary & fault polylines (vector, base-cell coords) for the tectonic overlay
    const lines = [];
    const traceLevel = (field, level, keep, kind) => {
      for (const flat of Lab.contours(field, GW, GH, level)) {
        let cur = [];
        for (let k = 0; k < flat.length; k += 2) {
          const xi = clamp(Math.round(flat[k]), 0, GW - 1), yi = clamp(Math.round(flat[k + 1]), 0, GH - 1);
          if (keep(yi * GW + xi)) cur.push([flat[k], flat[k + 1]]);
          else { if (cur.length > 2) lines.push({ kind, pts: cur }); cur = []; }
        }
        if (cur.length > 2) lines.push({ kind, pts: cur });
      }
    };
    if (style !== 'hotspot') {
      const sf = new Float32Array(N);
      for (let i = 0; i < N; i++) sf[i] = sraw[i] * (p1[i] < p2[i] ? 1 : -1);
      traceLevel(sf, 0, (i) => sraw[i] < km * 3 + 1, 'boundary');
      // graben master faults (±22 km) and the strike-slip trace
      traceLevel(sf, dvW, (i) => btype[i] === BT.DIV && H[i] > -0.02, 'fault');
      traceLevel(sf, -dvW, (i) => btype[i] === BT.DIV && H[i] > -0.02, 'fault');
      for (const L of lines) if (L.kind === 'boundary') {
        const [x, y] = L.pts[L.pts.length >> 1], i = clamp(Math.round(y), 0, GH - 1) * GW + clamp(Math.round(x), 0, GW - 1);
        L.type = btype[i];
      }
    }
    // ---- volcanoes
    const volc = [];
    // V3.2 radius (all types): R_km = clamp(R_base, 2.2·km, min(max(32, 3.5·km), 0.11·L_map)) — a 100 km island caps
    // at 11 km, a continent resolves every edifice over ≥ 2.2 cells; spacing ≥ max(45 km, 4.5·km)
    const RVmin = 2.2 * km, RVmax = Math.max(RVmin, Math.min(Math.max(32, 3.5 * km), 0.11 * Lx)), vSp = Math.max(45, 4.5 * km);
    const addV = (x, y, kind, act, sizeF, sat) => {
      if (x < 4 || y < 4 || x > GW - 5 || y > GH - 5) return;
      const Rb = kind === 'shield' ? Math.min(34, Lx * 0.22) * sizeF : kind === 'caldera' ? rng.range(12, 19) * sizeF : rng.range(8, 14) * sizeF;
      const Rkm = clamp(Rb, RVmin, RVmax);
      const hm = (D.hScale || 1) * (kind === 'shield' ? rng.range(2000, 3300) : kind === 'caldera' ? rng.range(1200, 2000) : rng.range(1500, 2700)) * sizeF;
      // shape: ellipse (axis ratio 1.0–1.3, random orientation), 6–12 radial gullies, own warp phase
      volc.push({ x, y, kind, act, R: Rkm / km, Rkm, hm, rc: kind === 'caldera' ? rng.range(0.26, 0.36) : kind === 'shield' ? 0.07 : 0.07,
        el: rng.range(1, 1.3), th: rng() * 3.1416, ng: rng.int(6, 12), ph: rng() * 6.2832, sat: !!sat });
      // continental scale (the clamp lifted a small cone to ≥ 2.2 cells): a compound edifice — 1–2 parasitic
      // cones on the flank make a volcanic group / caldera cluster instead of one oversized stamp
      if (!sat && km > 4.8 && Rb < RVmin && kind !== 'shield') {
        for (let k = 0, nk = rng.int(1, 2); k < nk; k++) {
          const a = rng() * 6.2832, d = rng.range(0.55, 0.9) * (Rkm / km);
          addV(x + Math.cos(a) * d, y + Math.sin(a) * d, rng() < 0.3 ? 'caldera' : 'strato', act * rng.range(0.2, 0.7), sizeF * 0.55, true);
        }
      }
    };
    const pickAlong = (cands, spacing, cap) => {
      cands.sort((a, b) => a[2] - b[2]);
      const out = [];
      let last = -1e9;
      for (const c of cands) if (c[2] - last >= spacing) { out.push(c); last = c[2] + rng.range(-0.2, 0.25) * spacing; if (out.length >= cap) break; }
      return out;
    };
    if (style === 'arc') {
      const cands = [];
      for (let i = 0; i < N; i++) if (btype[i] === BT.CONV && Math.abs(sdist[i] - ARC_D) < Math.max(km * 0.75, 2)) cands.push([i % GW, (i / GW) | 0, alongA[i]]);
      let span = 0;
      if (cands.length) { let a = 1e9, b = -1e9; for (const c of cands) { a = Math.min(a, c[2]); b = Math.max(b, c[2]); } span = b - a; }
      const spacing = Math.max(rng.range(45, 70), span / 12, vSp);
      for (const [x, y] of pickAlong(cands, spacing, 12)) addV(x, y, rng() < 0.25 ? 'caldera' : 'strato', Math.pow(rng(), 1.4), 1);
    } else if (style === 'rift') {
      const cands = [];
      for (let i = 0; i < N; i++) if (btype[i] === BT.DIV && Math.abs(sdist[i]) < Math.max(km * 0.75, 2)) cands.push([i % GW, (i / GW) | 0, alongA[i]]);
      for (const [x, y] of pickAlong(cands, Math.max(90, Lx * 0.18, vSp), 4)) addV(x, y, rng() < 0.5 ? 'shield' : 'strato', Math.pow(rng(), 1.2), big ? 0.8 : 0.6);
    } else if (style === 'hotspot') {
      // chain: the hotspot is fixed in the mantle, the plate drifts over it → older, lower, extinct volcanoes downstream
      const P = seeds[p1[(GH >> 1) * GW + (GW >> 1)]], vl = hyp2(P.vx, P.vy) || 1;
      const hx = GW * rng.range(0.4, 0.6), hy = GH * rng.range(0.4, 0.6), n = rng.int(2, 4);
      const step = (D.type === 'island' ? rng.range(18, 26) : Math.max(rng.range(45, 70), vSp)) / km;
      for (let k = 0; k < n; k++) addV(hx + (P.vx / vl) * step * k, hy + (P.vy / vl) * step * k, 'shield', [1, 0.45, 0.12, 0][k], 1 - k * 0.18);
    }
    if (volc.length && !volc.some((v) => v.act > 0.6)) volc[rng.int(0, volc.length - 1)].act = rng.range(0.65, 0.95);
    // build the edifices (added to the relief before erosion, so gullies cut their flanks)
    const nzV = Lab.Noise(D.seed + 31337);
    for (const v of volc) {
      // V3.2 no round stamps: (1) the offset (dx, dy) is domain-warped (±12 % of R) and stretched into an ellipse
      // (axis ratio el along θ), (2) 6–12 radial gullies plus fine noise score the mid-flank (r 0.18–0.85),
      // (3) all of this is added before the droplet erosion, which then integrates the cone with its surroundings
      const R = v.R * v.el, x0 = Math.max(0, Math.floor(v.x - R * 1.35)), x1 = Math.min(GW - 1, Math.ceil(v.x + R * 1.35));
      const y0 = Math.max(0, Math.floor(v.y - R * 1.35)), y1 = Math.min(GH - 1, Math.ceil(v.y + R * 1.35));
      const hz = v.hm / ZU, ct = Math.cos(v.th), st = Math.sin(v.th);
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const ox = x - v.x, oy = y - v.y, wq = 0.12 * v.R, sx = ox / (0.6 * v.R), sy = oy / (0.6 * v.R);
          const dx = ox + wq * nzV.n2(sx + v.ph, sy), dy = oy + wq * nzV.n2(sx + 4.1, sy + v.ph);
          const a1 = (dx * ct + dy * st) / v.el, a2 = -dx * st + dy * ct;
          const r = hyp2(a1, a2) / v.R;
          if (r >= 1.25) continue;
          let p;
          if (v.kind === 'shield') p = r < 1 ? Math.pow(1 - r * r, 1.5) : 0;
          else p = r < 1 ? Math.pow(1 - r, 1.7) : 0;
          p += 0.04 * Math.exp(-(r - 1) * (r - 1) * 18); // apron
          const th = Math.atan2(a2, a1), env = smooth(0.18, 0.4, r) * smooth(0.85, 0.6, r);
          const gul = Math.pow(0.5 + 0.5 * Math.cos(v.ng * th + v.ph + 0.9 * nzV.n2(r * 3 + v.ph, th * 1.3)), 3); // radial valleys
          p *= 1 - env * (0.26 * gul + 0.06 * (0.5 + 0.5 * nzV.n2(th * 9, r * 14))) + 0.08 * nzV.n2(th * 2.5, r * 4); // gullies + ribs
          if (r < v.rc) { // crater / caldera floor
            const pr = v.kind === 'caldera' ? Math.pow(1 - v.rc, 1.7) * 0.55 : Math.pow(1 - v.rc, 1.7) - 0.08 * (1 - (r / v.rc) ** 2);
            p = Math.min(p, pr);
          }
          H[y * GW + x] += hz * p;
        }
    }
    // geothermal heat around active vents (local warming, convective plumes)
    const geo = new Float32Array(N);
    for (const v of volc) {
      const rr = Math.ceil(v.R * 1.3);
      for (let y = Math.max(0, Math.floor(v.y - rr)); y <= Math.min(GH - 1, Math.ceil(v.y + rr)); y++)
        for (let x = Math.max(0, Math.floor(v.x - rr)); x <= Math.min(GW - 1, Math.ceil(v.x + rr)); x++)
          geo[y * GW + x] = Math.min(1, geo[y * GW + x] + v.act * Math.exp(-((hyp2(x - v.x, y - v.y) / (0.55 * v.R)) ** 2)));
    }
    D.geo = geo;
    D.tect = { style, seeds, NP, lines, volc, plate, btype, sdist, stress, Ut, pairOf, BT_JP };
    D.btype = btype; D.stress = stress; D.Ut = Ut;
  }

  // after the final relief and the wind are known: lava flows (steepest descent), ash fall (downwind),
  // geothermal heat, summit barrens — the volcano variables used by climate and vegetation
  function volcanicFields(D) {
    const { H, km } = D, volc = D.tect.volc;
    const rng = Lab.RNG(D.seed ^ 0x7a1a);
    const lava = new Float32Array(N), ash = new Float32Array(N), bare = new Float32Array(N);
    for (const v of volc) {
      const R = v.R, Ra = (25 + 25 * v.act) / km;
      const [wu, wv] = windAt(D, ANNUAL, v.x, v.y), wl = hyp2(wu, wv) || 1;
      const ax = v.x + (wu / wl) * Ra * 0.45, ay = v.y + (wv / wl) * Ra * 0.45;
      const rr = Math.ceil(Math.max(R * 1.6, Ra * 3));
      for (let y = Math.max(0, Math.floor(v.y - rr)); y <= Math.min(GH - 1, Math.ceil(v.y + rr)); y++)
        for (let x = Math.max(0, Math.floor(v.x - rr)); x <= Math.min(GW - 1, Math.ceil(v.x + rr)); x++) {
          const i = y * GW + x, d = hyp2(x - v.x, y - v.y), da = hyp2(x - ax, y - ay);
          ash[i] += (0.25 + 0.75 * v.act) * Math.exp(-da / Ra) * 0.9 + 0.2 * Math.exp(-d / R);
          bare[i] = Math.max(bare[i], (0.35 + 0.65 * v.act) * Math.exp(-((d / (0.32 * R)) ** 2)));
        }
      // lava flows: follow the steepest descent from the rim with a little lateral wander
      const nf = v.act > 0.25 ? 1 + Math.round(v.act * 3) : 0;
      for (let f = 0; f < nf; f++) {
        const a = rng() * 6.2832;
        let x = v.x + Math.cos(a) * R * v.rc * 1.2, y = v.y + Math.sin(a) * R * v.rc * 1.2;
        const len = (4 + 18 * v.act * rng.range(0.5, 1)) / km, wid = Math.max(0.7, 0.45 / km);
        for (let s = 0; s < len * 1.5; s++) {
          const xi = Math.round(x), yi = Math.round(y);
          if (xi < 1 || yi < 1 || xi >= GW - 1 || yi >= GH - 1) break;
          const i = yi * GW + xi;
          if (H[i] <= 0) break;
          const age = s / (len * 1.5);
          for (let q = -2; q <= 2; q++) for (let p = -2; p <= 2; p++) {
            const j = (yi + q) * GW + xi + p, w = Math.exp(-(p * p + q * q) / (wid * wid));
            if (j >= 0 && j < N) lava[j] = Math.max(lava[j], w * (1 - age * 0.4) * (0.5 + 0.5 * v.act));
          }
          let bx = 0, by = 0, bd = 0;
          for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) {
            if (!p && !q) continue;
            const dd = (H[i] - H[(yi + q) * GW + xi + p]) / hyp2(p, q) + rng() * 0.0006;
            if (dd > bd) { bd = dd; bx = p; by = q; }
          }
          if (!bd) break;
          x += bx * 0.9 + rng.range(-0.25, 0.25); y += by * 0.9 + rng.range(-0.25, 0.25);
        }
      }
    }
    // V3.3.4: the monogenetic field is a young basaltic lava / scoria surface (cones: fresh lava 0.55, field 0.3, tephra
    // 0.35); maar tuff rings add tephra 0.4 — the same volcanic components the V3.2 edifices feed to L4
    if (D.featMonoVolc) for (let i = 0; i < N; i++) {
      const f = D.featMonoVolc[i];
      if (f) { lava[i] = Math.max(lava[i], f === 2 ? 0.55 : 0.3); ash[i] += 0.35; }
      if (D.featMaar[i]) ash[i] += 0.4;
    }
    for (let i = 0; i < N; i++) ash[i] = Math.min(1, ash[i]);
    D.lava = blur(lava, GW, GH, 1, 1); D.ash = ash; D.vbare = bare;
  }

  /* ---------- latitude / zonal climate ---------- */
  /* ---- L0 geodesy (V3.1): continuous per-cell latitude, Coriolis f, beta, smooth hemisphere sign ----
     φ(y) = φ_c + (0.5 − (y + 0.5)/GH)·latSpan, clamped to ±85°; f = 2Ω sin φ, β = 2Ω cos φ / R_E;
     s_hemi = tanh(φ / 6°) (no sign jump at the equator); |f|_eff = max(|f|, 2Ω sin 8°). */
  const OMEGA = 7.2921e-5, R_E = 6.371e6, DEG = Math.PI / 180;
  const latAt = (D, y) => clamp(D.phiC + (0.5 - (y + 0.5) / GH) * D.latSpan, -85, 85);
  const latAtXY = (D, x, y) => latAt(D, y); // equirectangular strip: φ depends on y only (hook for a later projection)
  const sHemi = (phi) => Math.tanh(phi / 6);
  const corF = (phi) => 2 * OMEGA * Math.sin(phi * DEG);
  const corFeff = (phi) => Math.max(Math.abs(corF(phi)), 2 * OMEGA * Math.sin(8 * DEG));
  const betaOf = (phi) => (2 * OMEGA * Math.cos(phi * DEG)) / R_E;
  // slope-insolation weight per month: larger in the hemisphere's winter (low sun)
  const KMof = (m, s) => 4.75 - 1.25 * s * Math.cos(ph(m) - (2 * Math.PI * 6.2) / 12);
  const T0 = (phi) => { const a = Math.max(0, Math.abs(phi) - 12); return 27 - 0.32 * a - 0.002 * a * a; };
  const Rlat = (phi) => 4 + 0.36 * Math.max(0, Math.abs(phi) - 10);
  function sunVec(phi, decl) {
    const b = ((90 - phi + decl) * Math.PI) / 180; // noon solar elevation
    return [Math.cos(b), Math.sin(b)]; // horizontal component toward +y (south), vertical
  }
  // zonal-mean surface wind of the three-cell circulation at (belt-shifted) latitude pe (m/s; +u east, +v south)
  // V3.3.4 (SPEC 4.2.1): bands relative to the thermal equator — ITCZ 0–10° (doldrums: trades damped to 30 %),
  // trades 10–22°, subtropical high 22–34°, westerlies 34–55°, subpolar low 55–68°, polar easterlies 68–90°
  function beltWind(pe, we) {
    const dold = 0.3 + 0.7 * smooth(2, 11, pe);
    const wTr = smooth(31, 25, pe) * dold, wWe = smooth(29, 37, pe) * smooth(63, 55, pe), wPo = smooth(62, 69, pe);
    return [-5 * wTr + we * wWe - 4 * wPo, 2.2 * wTr - 2 * wWe + 1.6 * wPo];
  }
  // V3.3.4 (SPEC 4.2.1): analytic relative vertical motion of the three-cell circulation w_merid(|Δφ|) ∈ [−1, 1]
  // (+ ascent: ITCZ +1 → +0.7 at 10°, subpolar low ≈ +0.45; − descent: subtropical high −0.65…−0.9, polar high ≈ −0.35);
  // knots joined by smoothstep segments (C1 at the knots)
  const HK_A = [0, 5, 10, 16, 22, 28, 34, 42, 50, 56, 66, 72, 80, 90], HK_W = [1, 0.92, 0.7, 0.05, -0.65, -0.9, -0.65, -0.1, 0.25, 0.45, 0.45, -0.3, -0.35, -0.35];
  function hadleyW(a) {
    if (a >= 90) return HK_W[HK_W.length - 1];
    let k = 0;
    while (HK_A[k + 1] < a) k++;
    const t = (a - HK_A[k]) / (HK_A[k + 1] - HK_A[k]), s = t * t * (3 - 2 * t);
    return HK_W[k] + (HK_W[k + 1] - HK_W[k]) * s;
  }
  // V3.3.4 (SPEC 4.2.2): upper-level (≈ 200–300 hPa) wind W_high of the three cells, not blocked by the relief:
  // anti-trades (poleward + eastward) over |Δφ| < 30°, the westerly jet at |Δφ| ≈ 28–52° (core 40°, stronger in
  // winter), weaker upper westerlies poleward. m/s; +u east, +v south (screen)
  function upperWind(dp, winter) {
    const a = Math.abs(dp), anti = smooth(3, 10, a) * smooth(31, 21, a);
    const jet = (15 + 4 * winter) * Math.exp(-(((a - 40) / 9) ** 2));
    return [2 + 5 * anti + jet + 4 * smooth(50, 62, a), -sHemi(dp) * 4.5 * anti];
  }
  // both hemispheres: the belt pattern is shifted north by sh (sun-following) and mirrored about the equator —
  // the meridional component points equatorward / poleward with the smooth sign s_hemi of the shifted latitude
  function beltWindH(phi, sh, we) {
    const pe = phi - sh, [bu, bv] = beltWind(Math.abs(pe), we);
    return [bu, bv * sHemi(pe)];
  }
  function gradients(D) {
    // on the surface elevation: lakes at their water level z_lake, the sea at 0 m (no false rims round highland lakes)
    const H = D.zl ? surfaceOf(D.H, D.zl, D.lake) : D.H;
    D.GX = D.GX || new Float32Array(N); D.GY = D.GY || new Float32Array(N); D.SL = D.SL || new Float32Array(N);
    for (let y = 0; y < GH; y++)
      for (let x = 0; x < GW; x++) {
        const i = y * GW + x;
        const xl = H[y * GW + Math.max(0, x - 1)], xr = H[y * GW + Math.min(GW - 1, x + 1)];
        const yu = H[Math.max(0, y - 1) * GW + x], yd = H[Math.min(GH - 1, y + 1) * GW + x];
        D.GX[i] = (Math.max(0, xr) - Math.max(0, xl)) / 2;
        D.GY[i] = (Math.max(0, yd) - Math.max(0, yu)) / 2;
        D.SL[i] = hyp2(D.GX[i], D.GY[i]);
      }
  }
  function coarse(D, f) { // block mean of a base field on the climate grid
    const o = new Float32Array(CN), k = 1 / (CF * CF);
    for (let cy = 0; cy < CH; cy++)
      for (let cx = 0; cx < CW; cx++) {
        let s = 0;
        for (let q = 0; q < CF; q++) for (let p = 0; p < CF; p++) s += f((cy * CF + q) * GW + cx * CF + p);
        o[cy * CW + cx] = s * k;
      }
    return o;
  }
  // make a coarse vector field divergence-free with obstacles (Jacobi pressure solve, Neumann at blocked cells)
  // make a vector field divergence-free with obstacles (Jacobi pressure solve, Neumann at blocked cells), W × H grid
  // V3.4.2a (SPEC 11): the Neumann neighbour (open ? a : p) is written branch-free as o·a + (1 − o)·p with the 0 / 1
  // float mask o of the open cells (cached per mask); the same Jacobi sweeps, the same values
  const omCache = new WeakMap();
  function project(u, v, open, iters, W, H) {
    const n = W * H, div = new Float32Array(n);
    let om = omCache.get(open);
    if (!om) { om = new Float32Array(n); for (let j = 0; j < n; j++) om[j] = open[j] ? 1 : 0; omCache.set(open, om); }
    let a = new Float32Array(n), b = new Float32Array(n);
    for (let y = 1; y < H - 1; y++)
      for (let x = 1; x < W - 1; x++) { const j = y * W + x; if (open[j]) div[j] = 0.5 * (u[j + 1] - u[j - 1] + v[j + W] - v[j - W]); }
    for (let it = 0; it < iters; it++) {
      for (let y = 1; y < H - 1; y++)
        for (let x = 1; x < W - 1; x++) {
          const j = y * W + x;
          if (!open[j]) { b[j] = 0; continue; }
          const p = a[j], oL = om[j - 1], oR = om[j + 1], oU = om[j - W], oD = om[j + W];
          b[j] = ((oL * a[j - 1] + (1 - oL) * p) + (oR * a[j + 1] + (1 - oR) * p) + (oU * a[j - W] + (1 - oU) * p) + (oD * a[j + W] + (1 - oD) * p) - div[j]) * 0.25;
        }
      const t = a; a = b; b = t;
    }
    for (let y = 1; y < H - 1; y++)
      for (let x = 1; x < W - 1; x++) {
        const j = y * W + x;
        if (!open[j]) continue;
        const p = a[j], oL = om[j - 1], oR = om[j + 1], oU = om[j - W], oD = om[j + W];
        u[j] -= 0.5 * ((oR * a[j + 1] + (1 - oR) * p) - (oL * a[j - 1] + (1 - oL) * p));
        v[j] -= 0.5 * ((oD * a[j + W] + (1 - oD) * p) - (oU * a[j - W] + (1 - oU) * p));
      }
  }
  // the same projection with every cell open (the regional wind): no mask at all
  function projectAll(u, v, iters, W, H) {
    const n = W * H, div = new Float32Array(n);
    let a = new Float32Array(n), b = new Float32Array(n);
    for (let y = 1; y < H - 1; y++)
      for (let x = 1; x < W - 1; x++) { const j = y * W + x; div[j] = 0.5 * (u[j + 1] - u[j - 1] + v[j + W] - v[j - W]); }
    for (let it = 0; it < iters; it++) {
      for (let y = 1; y < H - 1; y++) {
        const r = y * W;
        for (let j = r + 1; j < r + W - 1; j++) b[j] = (a[j - 1] + a[j + 1] + a[j - W] + a[j + W] - div[j]) * 0.25;
      }
      const t = a; a = b; b = t;
    }
    for (let y = 1; y < H - 1; y++)
      for (let x = 1; x < W - 1; x++) {
        const j = y * W + x;
        u[j] -= 0.5 * (a[j + 1] - a[j - 1]);
        v[j] -= 0.5 * (a[j + W] - a[j - W]);
      }
  }

  /* ======================= L0 空間基盤: virtual wide domain (padding) ======================= */
  // The climate grid is extended by ~25 % on every side. Inside the window it holds the block means of the final
  // relief; outside it continues the same seed's macro landform (D.Uat: the uplift function evaluated beyond the
  // window → open ocean around islands, the continuing coast / strait / neighbouring land elsewhere). Winds,
  // currents and moisture are solved on the whole padded domain and cropped back to the window afterwards, so
  // stream lines do not start at the map edge and inflowing air has already crossed real sea or land.
  const PADF = 0.25;
  function buildPad(D) {
    const pX = Math.round(CW * PADF), pY = Math.round(CH * PADF), W = CW + 2 * pX, H = CH + 2 * pY, n = W * H;
    const hcv = coarse(D, (i) => Math.max(0, D.H[i])), lcv = coarse(D, (i) => (D.H[i] > 0 ? 1 : 0)), gcv = coarse(D, (i) => D.geo[i]);
    const h = new Float32Array(n), l = new Float32Array(n), g = new Float32Array(n), inside = new Uint8Array(n);
    for (let py = 0; py < H; py++)
      for (let px = 0; px < W; px++) {
        const j = py * W + px, cx = px - pX, cy = py - pY;
        if (cx >= 0 && cy >= 0 && cx < CW && cy < CH) { const k = cy * CW + cx; h[j] = hcv[k]; l[j] = lcv[k]; g[j] = gcv[k]; inside[j] = 1; continue; }
        const v = D.Uat((cx + 0.5) * CF - 0.5, (cy + 0.5) * CF - 0.5);
        h[j] = Math.max(0, v); l[j] = v > 0 ? 1 : 0;
      }
    const crop = (a) => { const o = new Float32Array(CN); for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) o[y * CW + x] = a[(y + pY) * W + x + pX]; return o; };
    const latP = (py) => latAt(D, (py - pY) * CF + 1);
    D.pad = { pX, pY, W, H }; // geometry only (the padded fields are dropped after generation)
    return { pX, pY, W, H, n, h, l, g, inside, crop, latP };
  }

  /* ======================= L2 大気・海洋 (a): 12-month global seasonal wind ======================= */
  // Planetary belts shifted with the sun, drifting pressure systems, curl noise, and the monsoon (thermal low
  // over the land mass in summer, outflow in winter). No local terrain blocking yet (that is step 4).
  function* globalWind(D, P) {
    const rng = Lab.RNG(D.seed ^ 0x51ed2701);
    const { W, H, n, pX, pY } = P, ck = CF * D.km;
    const lb = blur(P.l, W, H, clamp(Math.round(30 / ck), 2, 30), 3); // large-scale land fraction → monsoon
    const lgx = new Float32Array(n), lgy = new Float32Array(n);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const j = y * W + x, xl = j - (x > 0 ? 1 : 0), xr = j + (x < W - 1 ? 1 : 0), yu = j - (y > 0 ? W : 0), yd = j + (y < H - 1 ? W : 0);
        lgx[j] = (lb[xr] - lb[xl]) / Math.max(1, xr - xl);
        lgy[j] = (lb[yd] - lb[yu]) / Math.max(1, (yd - yu) / W);
      }
    const sys = [];
    const ns = rng.int(3, 5);
    for (let k = 0; k < ns; k++) sys.push({ x: pX + rng.range(0.1, 0.9) * CW, y: pY + rng.range(0.1, 0.9) * CH, ax: rng.range(4, 14), ay: rng.range(3, 9), p: rng() * 6.28, R: rng.range(16, 34), V: rng.range(2.5, 5.5), sg: rng() < 0.55 ? 1 : -1 });
    P.wg = []; P.low = []; P.lb = lb;
    // V3.3.4 (SPEC 4.2.1): ITCZ latitude per padded column x and month m. L_land(x) = column mean of the land mask over
    // the padded rows, box-blurred along x (r ≈ 1000 km); shiftAmp = 6 + 9·smoothstep(0.15, 0.75, L_land) degrees
    // (±6° over the sea … ±15° over a land-dominated longitude band); φ_ITCZ(x, m) = shiftAmp(x)·beltM(m)
    const Lc = new Float32Array(W);
    for (let x = 0; x < W; x++) { let s = 0; for (let y = 0; y < H; y++) s += P.l[y * W + x]; Lc[x] = s / H; }
    const Lb = blur(Lc, W, 1, clamp(Math.round(1000 / ck), 1, W >> 1), 2);
    P.itczAmp = fmap(Lb, (L) => 6 + 9 * smooth(0.15, 0.75, L));
    P.itcz = []; P.wmer = []; D.windHi = []; D.wmerid = []; D.itczLat = [];
    // V3.4.2c (SPEC 11.1): the 12 months are one pure kernel (gwMonth) on the shared inputs K → yielded like the other
    // month sections; the results are stored in month order
    const K = { W, H, n, pX, pY, phiC: D.phiC, latSpan: D.latSpan, seed: D.seed, itczAmp: P.itczAmp, sys, lgx, lgy };
    const res = yield { kind: 'gw', K, KM: Array.from({ length: MONTHS }, (_, m) => m) };
    for (let m = 0; m < MONTHS; m++) {
      const o = res[m];
      P.wg.push({ u: o.u, v: o.v, mu: o.mu, mv: o.mv });
      P.low.push(o.low);
      P.itcz.push(o.itz); P.wmer.push(o.wmr);
      D.windHi.push({ u: o.hu, v: o.hv });
      D.wmerid.push(o.wm);
      D.itczLat.push(o.il);
    }
    D.windHiAnn = { u: new Float32Array(CN), v: new Float32Array(CN) }; D.wmeridAnn = new Float32Array(CN);
    for (let m = 0; m < MONTHS; m++) for (let j = 0; j < CN; j++) { D.windHiAnn.u[j] += D.windHi[m].u[j] / MONTHS; D.windHiAnn.v[j] += D.windHi[m].v[j] / MONTHS; D.wmeridAnn[j] += D.wmerid[m][j] / MONTHS; }
  }

  // one month of the global wind (pure: K + m → fields); the curl-noise source is rebuilt from the seed (Lab.Noise is
  // deterministic) and cached per seed in each thread
  let gwNz = null, gwNzSeed = NaN;
  function gwMonth(K, _km, m) {
    const { W, H, n, pX, pY, sys, lgx, lgy } = K;
    if (gwNzSeed !== K.seed) { gwNz = Lab.Noise(K.seed + 909); gwNzSeed = K.seed; }
    const nz = gwNz, Dl = { phiC: K.phiC, latSpan: K.latSpan };
    const latP = (py) => latAt(Dl, (py - pY) * CF + 1);
    const crop = (a) => { const o = new Float32Array(CN); for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) o[y * CW + x] = a[(y + pY) * W + x + pX]; return o; };
    const psi = new Float32Array(n);
    const bm = beltM(m), itz = fmap(K.itczAmp, (A) => A * bm);
    const wmr = new Float32Array(n), uh = new Float32Array(n), vh = new Float32Array(n);
    const u = new Float32Array(n), v = new Float32Array(n), mu = new Float32Array(n), mv = new Float32Array(n), low = new Float32Array(n);
    const ca = Math.cos((2 * Math.PI * m) / 12), sa = Math.sin((2 * Math.PI * m) / 12);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) psi[y * W + x] = nz.fbm((x - pX) / 34 + 1.6 * ca + 2.3, (y - pY) / 34 + 1.6 * sa, 3);
    const SC = sys.map((S) => { const py = S.y + S.ay * Math.sin((2 * Math.PI * m) / 12 + S.p), s = sHemi(latP(py)); return { px: S.x + S.ax * Math.cos((2 * Math.PI * m) / 12 + S.p), py, s, bh: bm * s }; });
    for (let y = 0; y < H; y++) {
      const phi = latP(y), sr = sHemi(phi), we = 6 * (1.025 - 0.275 * bm * sr); // westerlies strengthen in each hemisphere's winter
      for (let x = 0; x < W; x++) {
        const j = y * W + x, dp = phi - itz[x], [bu, bv] = beltWindH(phi, itz[x], we);
        wmr[j] = hadleyW(Math.abs(dp));
        const [hu, hv] = upperWind(dp, Math.max(0, -bm * sr));
        uh[j] = hu; vh[j] = hv;
        let uu = bu, vv = bv;
        for (let q = 0; q < sys.length; q++) {
          const S = sys[q], C = SC[q];
          const dx = x - C.px, dy = y - C.py, r2 = (dx * dx + dy * dy) / (S.R * S.R);
          const Vm = S.V * (S.sg > 0 ? 1 - 0.35 * C.bh : 1 + 0.35 * C.bh);
          const f = (Vm * Math.exp(0.5 * (1 - r2))) / S.R, rot = S.sg * C.s;
          uu += rot * dy * f; vv -= rot * dx * f; // lows counter-clockwise in the NH, clockwise in the SH (s_hemi)
          low[j] += S.sg * Math.exp(-r2);
        }
        const xl = x > 0 ? j - 1 : j, xr = x < W - 1 ? j + 1 : j, yu = y > 0 ? j - W : j, yd = y < H - 1 ? j + W : j;
        uu += (psi[yd] - psi[yu]) * 32; vv -= (psi[xr] - psi[xl]) * 32; // curl noise
        // upper flow: the same curl noise, doubled, as long waves (jet meanders); no blocking, no monsoon, no friction
        uh[j] += (psi[yd] - psi[yu]) * 64; vh[j] -= (psi[xr] - psi[xl]) * 64;
        u[j] = uu; v[j] = vv;
        mu[j] = lgx[j] * 220 * bm * sr; mv[j] = lgy[j] * 220 * bm * sr; // monsoon (irrotational): local summer sea → land, winter land → sea
      }
    }
    return { u, v, mu, mv, low, itz, wmr, hu: crop(uh), hv: crop(vh), wm: crop(wmr), il: itz.slice(pX, pX + CW) };
  }

  /* ======================= L2 大気・海洋 (b): 12-month ocean currents & SST anomaly (V3.1) =======================
     Screen axes: x east, y south; u = +x (east), v = +y (south).
     ① Steady wind-driven circulation: Stommel (1948) on the padded grid, r∇²Ψ + β(y) ∂Ψ/∂x = curl τ / (ρ0 H0),
        curl τ = −∂τ_v/∂x + ∂τ_u/∂y (annual-mean stress τ = ρa C_D |U| U), r(y) = β(y) δ_S, δ_S = max(1.8 Δx, 0.06 L_pad)
        → cell Péclet number Pe = Δx/δ_S ≤ 0.56: centred differences, SOR (ω = 1.65, 140 sweeps) converge.
        Boundary: land Ψ = 0; outer sea ring Ψ = Ψ_bg(y), the Sverdrup (1947) stream function of the open basin
        driven by the zonal-mean belt winds (no artificial U-turns along the padding edge). u = +∂Ψ/∂y, v = −∂Ψ/∂x.
     ② Monthly: Ekman (1905) transport of the PREVIOUS month's wind, M_E = s_hemi/|f|_eff · (−τ_v, +τ_u) (right of
        the wind in the NH, left in the SH), surface drift ≈ 2 % of the wind, coastal upwelling
        upw = clamp(M_E·n_off / M0, 0, 1)·exp(−d/70 km); then a non-divergent projection with no-flow coasts (Jacobi 55).
     ③ SST anomaly ΔT_sea by semi-Lagrangian advection along C_m with thermal relaxation toward the zonal
        equilibrium T_eq(φ) = T0(φ) (70 steps), upwelling cooling, and basin-scale inflow anomalies at the open edges. */
  const RHO_A = 1.2, C_D = 1.3e-3, RHO_0 = 1025, H_0 = 1000, L_BASIN = 4.0e6, M_0 = 700;
  function* currents(D, P) {
    const { km } = D, ck = CF * km, dx = ck * 1000, { W, H, n } = P;
    const lc = P.l;
    const rSm = clamp(Math.round(45 / ck), 1, 8);
    const Lsm = blur(lc, W, H, rSm, 2);
    const landM = new Uint8Array(n);
    for (let j = 0; j < n; j++) landM[j] = lc[j] > 0.5 ? 1 : 0;
    const open = u8map(landM, (l) => 1 - l);
    const dC = Lab.distField(landM, W, H);
    const nX = new Float32Array(n), nY = new Float32Array(n), cw = new Float32Array(n);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const j = y * W + x;
        if (landM[j]) continue;
        const xl = x > 0 ? j - 1 : j, xr = x < W - 1 ? j + 1 : j, yu = y > 0 ? j - W : j, yd = y < H - 1 ? j + W : j;
        let nx = -(Lsm[xr] - Lsm[xl]), ny = -(Lsm[yd] - Lsm[yu]);
        const nl = hyp2(nx, ny);
        if (nl > 1e-4) { nX[j] = nx / nl; nY[j] = ny / nl; cw[j] = Math.exp(-(dC[j] * ck) / 70) * smooth(0.02, 0.2, Lsm[j] + 0.05); } // offshore normal, coastal weight
      }
    // per-row geodesy
    const phiR = new Float32Array(H), betaR = new Float32Array(H), sR = new Float32Array(H), feR = new Float32Array(H);
    for (let y = 0; y < H; y++) { const p = P.latP(y); phiR[y] = p; betaR[y] = betaOf(p); sR[y] = sHemi(p); feR[y] = corFeff(p); }
    const stress = (wu, wv, out, j) => { const s = RHO_A * C_D * hyp2(wu, wv); out[0][j] = s * wu; out[1][j] = s * wv; };
    // ① annual-mean wind stress and its curl
    const tu = new Float32Array(n), tv = new Float32Array(n), tmp = [new Float32Array(n), new Float32Array(n)];
    for (let m = 0; m < MONTHS; m++) {
      const G = P.wg[m];
      for (let j = 0; j < n; j++) { stress(G.u[j] + G.mu[j], G.v[j] + G.mv[j], tmp, j); tu[j] += tmp[0][j] / MONTHS; tv[j] += tmp[1][j] / MONTHS; }
    }
    // gyre-scale forcing: zonal-mean stress of each row + 0.3 × the regional departure smoothed over ≈ 300 km
    // (transient cyclones and curl noise do not set the sense of a basin's gyre; the belts and the monsoon do)
    const rG = clamp(Math.round(300 / ck), 1, 40), tuS = blur(tu, W, H, rG, 2), tvS = blur(tv, W, H, rG, 2);
    for (let y = 0; y < H; y++) {
      let mu = 0, mv = 0;
      for (let x = 0; x < W; x++) { mu += tu[y * W + x] / W; mv += tv[y * W + x] / W; }
      for (let x = 0; x < W; x++) { const j = y * W + x; tu[j] = mu + 0.3 * (tuS[j] - mu); tv[j] = mv + 0.3 * (tvS[j] - mv); }
    }
    const F = new Float32Array(n);
    for (let y = 1; y < H - 1; y++)
      for (let x = 1; x < W - 1; x++) { const j = y * W + x; F[j] = (-(tv[j + 1] - tv[j - 1]) + (tu[j + W] - tu[j - W])) / (2 * dx) / (RHO_0 * H_0); }
    // open-basin background Ψ_bg(y): Sverdrup transport accumulated over L_BASIN from the (virtual) eastern boundary
    const tuBg = new Float32Array(H), psiBg = new Float32Array(H);
    for (let y = 0; y < H; y++) { const [bu, bv] = beltWindH(phiR[y], 0, 6 * 1.025); tuBg[y] = RHO_A * C_D * hyp2(bu, bv) * bu; }
    for (let y = 0; y < H; y++) {
      const curl = (tuBg[Math.min(H - 1, y + 1)] - tuBg[Math.max(0, y - 1)]) / (((Math.min(H - 1, y + 1) - Math.max(0, y - 1)) || 1) * dx);
      psiBg[y] = (-L_BASIN * curl) / (Math.max(betaR[y], 2e-12) * RHO_0 * H_0);
    }
    const dS = Math.max(1.8 * dx, 0.06 * W * dx), Pe = dx / dS, cE = 0.25 * (1 + Pe / 2), cW = 0.25 * (1 - Pe / 2), OM = 1.65;
    const psi = new Float32Array(n);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const j = y * W + x; psi[j] = landM[j] ? 0 : psiBg[y]; }
    for (let it = 0; it < 140; it++)
      for (let y = 1; y < H - 1; y++) {
        const k = (dx * dx) / (betaR[y] * dS) * 0.25;
        for (let x = 1; x < W - 1; x++) {
          const j = y * W + x;
          if (landM[j]) continue;
          const gs = cE * psi[j + 1] + cW * psi[j - 1] + 0.25 * (psi[j - W] + psi[j + W]) - k * F[j];
          psi[j] += OM * (gs - psi[j]);
        }
      }
    const u0 = new Float32Array(n), v0 = new Float32Array(n);
    const spd = [];
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const j = y * W + x;
        if (landM[j]) continue;
        const xl = x > 0 ? j - 1 : j, xr = x < W - 1 ? j + 1 : j, yu = y > 0 ? j - W : j, yd = y < H - 1 ? j + W : j;
        u0[j] = (psi[yd] - psi[yu]) / (((yd - yu) / W) * dx);
        v0[j] = -(psi[xr] - psi[xl]) / ((xr - xl) * dx);
        spd.push(hyp2(u0[j], v0[j]));
      }
    // relative speed units: the 97th-percentile steady current of the map = 1 (particles, advection and Ekman share it)
    spd.sort((a, b) => a - b);
    const p97 = spd.length ? spd[Math.floor(spd.length * 0.97)] : 0, ks = p97 > 1e-9 ? 1 / p97 : 0;
    for (let j = 0; j < n; j++) { u0[j] *= ks; v0[j] *= ks; }
    // nearest sea cell of every land cell (multi-source BFS) for upstream clamping
    const nearSea = new Int32Array(n).fill(-1), q = new Int32Array(n);
    let qh = 0, qt = 0;
    for (let j = 0; j < n; j++) if (!landM[j]) { nearSea[j] = j; q[qt++] = j; }
    while (qh < qt) {
      const j = q[qh++], x = j % W;
      for (const k of [x > 0 ? j - 1 : -1, x < W - 1 ? j + 1 : -1, j - W, j + W]) if (k >= 0 && k < n && nearSea[k] < 0) { nearSea[k] = nearSea[j]; q[qt++] = k; }
    }
    const gam = openness(landM, dC, W, H, ck);
    const dphi = H > 1 ? phiR[1] - phiR[0] : 0;
    const rx = clamp(Math.round(110 / ck), 1, 30);
    const den = blur(Float32Array.from(open), W, H, rx, 2);
    // one step moves the p97 current DISP cells; relaxation e-folds over L_RELAX ≈ 1200 km of travel
    const STEPS = 70, DISP = clamp(W / 60, 1, 4), LAM = clamp((DISP * ck) / 1200, 0.004, 0.08), LAMU = 3.8 * LAM; // stagnant upwelling cell → −3.8·upw
    D.curM = []; D.dTseaM = []; D.dTxM = []; D.upwM = [];
    P.dTxM = []; P.dTseaM = []; P.upwM = [];
    const seaIdx = new Int32Array(n), teqR = fmap(phiR, (p) => T0(p));
    let nSea = 0;
    for (let j = 0; j < n; j++) if (!landM[j]) seaIdx[nSea++] = j;
    // V3.4.2b (SPEC 11.1): the 12 months are independent — shared inputs K, per-month inputs KM[m], kernel curMonth;
    // run inline (sync driver) or split over sub-workers (generation worker), results merged in month order
    const K = { W, H, n, pX: P.pX, pY: P.pY, u0, v0, sR, feR, landM, cw, nX, nY, gam, open, phiR, DISP, nearSea, seaIdx: seaIdx.slice(0, nSea), teqR, dphi, LAM, LAMU, rx, den, STEPS };
    const KM = [];
    for (let m = 0; m < MONTHS; m++) { const Wp = P.wg[(m + 11) % 12]; KM.push({ wu: Wp.u, wv: Wp.v, wmu: Wp.mu, wmv: Wp.mv }); } // ② the ocean answers last month's wind
    const RES = yield { kind: 'cur', K, KM };
    for (let m = 0; m < MONTHS; m++) {
      const r = RES[m];
      P.dTxM.push(r.dTx); P.dTseaM.push(r.dTs); P.upwM.push(r.upw);
      D.curM.push({ u: r.cu, v: r.cv });
      D.dTseaM.push(cropP(r.dTs, K)); D.dTxM.push(cropP(r.dTx, K)); D.upwM.push(cropP(r.upw, K));
    }
    const mean = (arr) => { const o = new Float32Array(CN); for (const a of arr) for (let j = 0; j < CN; j++) o[j] += a[j] / MONTHS; return o; };
    D.cur = { u: mean(D.curM.map((c) => c.u)), v: mean(D.curM.map((c) => c.v)) };
    D.dTsea = mean(D.dTseaM); D.upw = mean(D.upwM);
  }
  // V3.4.2b (SPEC 11.1): one month of the ocean surface layer (Ekman drift, upwelling, projection, SST anomaly
  // advection) — a pure function of (K, km): the same operations in the same order as the V3.4.2a month loop.
  const kScr = {};
  function kBuf(name, T, len) { let b = kScr[name]; if (!b || b.length !== len || !(b instanceof T)) b = kScr[name] = new T(len); return b; }
  function cropP(a, K) { const o = new Float32Array(CN), W = K.W, pX = K.pX, pY = K.pY; for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) o[y * CW + x] = a[(y + pY) * W + x + pX]; return o; }
  function curMonth(K, km, m) {
    const { W, H, n, u0, v0, sR, feR, landM, cw, nX, nY, gam, open, phiR, DISP, nearSea, seaIdx, teqR, dphi, LAM, LAMU, rx, den, STEPS } = K;
    const nSea = seaIdx.length;
    const Wp = { u: km.wu, v: km.wv, mu: km.wmu, mv: km.wmv };
    const tmp = [kBuf('cT0', Float32Array, n), kBuf('cT1', Float32Array, n)];
    const stress = (wu, wv, out, j) => { const s = RHO_A * C_D * hyp2(wu, wv); out[0][j] = s * wu; out[1][j] = s * wv; };
    const SW = kBuf('cSW', Float32Array, 4 * n), SK = kBuf('cSK', Int32Array, 4 * n), SC = kBuf('cSC', Float32Array, n);
    let T = kBuf('cTa', Float32Array, n), T2 = kBuf('cTb', Float32Array, n);
    const u = Float32Array.from(u0), v = Float32Array.from(v0), upw = new Float32Array(n);
    for (let y = 0; y < H; y++) {
      const s = sR[y], fe = feR[y];
      for (let x = 0; x < W; x++) {
        const j = y * W + x;
        if (landM[j]) continue;
        const wu = Wp.u[j] + Wp.mu[j], wv = Wp.v[j] + Wp.mv[j];
        stress(wu, wv, tmp, j);
        const mx = (s * -tmp[1][j]) / fe, my = (s * tmp[0][j]) / fe; // Ekman transport (kg m⁻¹ s⁻¹)
        u[j] += 0.016 * -wv * s + 0.006 * wu; v[j] += 0.016 * wu * s + 0.006 * wv; // surface drift ≈ 2 % of the wind, turned by Ekman
        if (cw[j] > 0) {
          const up = clamp((mx * nX[j] + my * nY[j]) / M_0, 0, 1) * cw[j];
          upw[j] = up;
          u[j] += nX[j] * 0.08 * up; v[j] += nY[j] * 0.08 * up;
        }
      }
    }
    for (let j = 0; j < n; j++) if (gam[j] < 1) { u[j] *= gam[j]; v[j] *= gam[j]; upw[j] *= gam[j]; } // V3.3.1 inland / marginal seas
    project(u, v, open, 55, W, H);
    for (let j = 0; j < n; j++) if (!open[j]) u[j] = v[j] = 0;
    // ③ SST anomaly: semi-Lagrangian advection + relaxation (70 steps)
    // upstream stencil of each sea cell for this month (fixed C_m): 4 sea-only bilinear weights, or at the open edge
    // the basin-scale inflow anomaly from ≈ 10° of meridional travel (warm poleward / cold equatorward currents)
    for (let q2 = 0; q2 < nSea; q2++) {
      const j = seaIdx[q2], x = j % W, y = (j / W) | 0, o = 4 * j, p = phiR[y];
      SW[o] = SW[o + 1] = SW[o + 2] = SW[o + 3] = 0; SK[o] = SK[o + 1] = SK[o + 2] = SK[o + 3] = j;
      const vy = clamp(v[j], -1.5, 1.5) * DISP, ux = clamp(u[j], -1.5, 1.5) * DISP, bx = x - ux, by = y - vy;
      if (bx < 0 || by < 0 || bx > W - 1 || by > H - 1) {
        const sp = hyp2(u[j], v[j]), s = sR[y];
        SC[j] = sp < 1e-6 ? 0 : clamp(T0(p - (s * ((-v[j] * s) / sp) * 10 * Math.min(1, sp / 0.5))) - T0(p), -5, 5);
        continue;
      }
      const x0 = Math.min(W - 2, bx | 0), y0 = Math.min(H - 2, by | 0), fx = bx - x0, fy = by - y0, k0 = y0 * W + x0;
      let sw = 0;
      if (!landM[k0]) { SW[o] = (1 - fx) * (1 - fy); SK[o] = k0; sw += SW[o]; }
      if (!landM[k0 + 1]) { SW[o + 1] = fx * (1 - fy); SK[o + 1] = k0 + 1; sw += SW[o + 1]; }
      if (!landM[k0 + W]) { SW[o + 2] = (1 - fx) * fy; SK[o + 2] = k0 + W; sw += SW[o + 2]; }
      if (!landM[k0 + W + 1]) { SW[o + 3] = fx * fy; SK[o + 3] = k0 + W + 1; sw += SW[o + 3]; }
      if (sw > 1e-6) { const r = 1 / sw; SW[o] *= r; SW[o + 1] *= r; SW[o + 2] *= r; SW[o + 3] *= r; }
      else { SW[o] = 1; SK[o] = nearSea[Math.round(by) * W + Math.round(bx)]; } // upstream on land → nearest sea cell
      SC[j] = T0(p - vy * dphi) - teqR[y]; // T_eq(φ_up) − T_eq(φ)
    }
    T.fill(0); T2.fill(0);
    const K1 = 1 - LAM;
    for (let st = 0; st < STEPS; st++) {
      for (let q2 = 0; q2 < nSea; q2++) {
        const j = seaIdx[q2], o = 4 * j;
        T2[j] = clamp(K1 * (SC[j] + SW[o] * T[SK[o]] + SW[o + 1] * T[SK[o + 1]] + SW[o + 2] * T[SK[o + 2]] + SW[o + 3] * T[SK[o + 3]]) - LAMU * upw[j], -6, 6);
      }
      const sw = T; T = T2; T2 = sw;
    }
    const dTs = blur(T, W, H, 1, 2);
    const num = blurOwn(fmap(dTs, (t, j) => clamp(t, -5, 5) * open[j]), W, H, rx, 2);
    const dTx = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      dTs[j] = clamp(dTs[j], -5, 5) * open[j];
      dTx[j] = open[j] ? dTs[j] : den[j] > 0.01 ? num[j] / den[j] : 0; // carried ≈ 110 km inland
    }
    return { cu: cropP(u, K), cv: cropP(v, K), dTx, dTs, upw };
  }
  // V3.3.1 (SPEC 4.2 ④): open-ocean coupling γ_open ∈ [0, 1] of every sea cell of the padded grid.
  // Sea components (4-neighbour) that never touch the padded frame are closed inland seas: representative diameter
  // D_basin = 2·√(area/π); γ = 0.03 if D_basin < 250 km (no steady circulation, a faint wind drift only), else 0.2
  // (a weak local wind-driven gyre, 15–25 % of the open ocean; Ψ_bg never enters a closed basin: its coast is Ψ = 0).
  // Seas joined to the frame: the bottleneck width W_open = 2·b·Δx of the widest route to the frame (b = the largest
  // distance-to-land threshold at which the cell is still connected to the frame: union–find over sea cells added in
  // descending distance-to-land order). Cells reached only through W_open < 80 km (a strait) get
  // γ = 0.15 + 0.3·W_open / 80 km (0.15–0.45); the open sea keeps 1. γ is smoothed over 1 cell (2 passes).
  function openness(landM, dC, W, H, ck) {
    const n = W * H, g = new Float32Array(n).fill(1), comp = new Int32Array(n).fill(-1), q = new Int32Array(n);
    const sizes = [], touch = [];
    for (let s0 = 0; s0 < n; s0++) {
      if (landM[s0] || comp[s0] >= 0) continue;
      const id = sizes.length;
      let qh = 0, qt = 0, edge = 0;
      comp[s0] = id; q[qt++] = s0;
      while (qh < qt) {
        const j = q[qh++], x = j % W, y = (j / W) | 0;
        if (x === 0 || y === 0 || x === W - 1 || y === H - 1) edge = 1;
        for (const k of [x > 0 ? j - 1 : -1, x < W - 1 ? j + 1 : -1, y > 0 ? j - W : -1, y < H - 1 ? j + W : -1]) if (k >= 0 && !landM[k] && comp[k] < 0) { comp[k] = id; q[qt++] = k; }
      }
      sizes.push(qt); touch.push(edge);
    }
    for (let j = 0; j < n; j++) {
      const c = comp[j];
      if (c < 0 || touch[c]) continue;
      const Db = 2 * Math.sqrt(sizes[c] / Math.PI) * ck;
      g[j] = Db < 250 ? 0.03 : 0.2;
    }
    // widest route to the frame (bottleneck b per cell)
    const idx = [];
    for (let j = 0; j < n; j++) if (!landM[j] && touch[comp[j]]) idx.push(j);
    idx.sort((a, b) => dC[b] - dC[a]);
    const par = new Int32Array(n).fill(-1), oc = new Uint8Array(n), bn = new Float32Array(n).fill(-1), nxt = new Int32Array(n).fill(-1), tail = new Int32Array(n), sz = new Int32Array(n);
    const find = (a) => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
    const mark = (r, t) => { for (let k = r; k >= 0; k = nxt[k]) if (bn[k] < 0) bn[k] = t; };
    for (const j of idx) {
      const x = j % W, y = (j / W) | 0, t = dC[j];
      par[j] = j; nxt[j] = -1; tail[j] = j; sz[j] = 1;
      oc[j] = x === 0 || y === 0 || x === W - 1 || y === H - 1 ? 1 : 0;
      if (oc[j]) bn[j] = 1e9; // the frame itself is open ocean
      for (const k of [x > 0 ? j - 1 : -1, x < W - 1 ? j + 1 : -1, y > 0 ? j - W : -1, y < H - 1 ? j + W : -1]) {
        if (k < 0 || par[k] < 0) continue;
        let a = find(j), b = find(k);
        if (a === b) continue;
        if (oc[a] !== oc[b]) {
          const cl = oc[a] ? b : a;
          if (cl === j && sz[cl] === 1) bn[j] = 1e9; // a cell joining the ocean directly (not behind a strait)
          else mark(cl, t); // the closed side joins the ocean through a passage of half-width t
        }
        if (sz[a] < sz[b]) { const tt = a; a = b; b = tt; }
        par[b] = a; nxt[tail[a]] = b; tail[a] = tail[b]; sz[a] += sz[b]; oc[a] = oc[a] | oc[b];
      }
    }
    for (const j of idx) {
      const Wo = 2 * Math.max(0, bn[j]) * ck;
      if (bn[j] >= 0 && Wo < 80) g[j] = 0.15 + (0.3 * Wo) / 80;
    }
    const gb = blur(g, W, H, 1, 2);
    for (let j = 0; j < n; j++) g[j] = landM[j] ? 1 : Math.min(1, gb[j]);
    return g;
  }
  // L3 → L2 exception: after L3 has fixed the final coastline (drowned valleys, deltas, spits), re-project the
  // monthly and annual currents onto the final sea mask of the window (coarse sea fraction ≥ 0.5; Jacobi 15)
  function reprojectCurrents(D) {
    const sea = coarse(D, (i) => (D.H[i] <= 0 && !D.lake[i] ? 1 : 0)), open = u8map(sea, (s) => (s >= 0.5 ? 1 : 0));
    for (const C of D.curM) {
      for (let j = 0; j < CN; j++) if (!open[j]) C.u[j] = C.v[j] = 0;
      project(C.u, C.v, open, 15, CW, CH);
      for (let j = 0; j < CN; j++) if (!open[j]) C.u[j] = C.v[j] = 0;
    }
    D.cur.u.fill(0); D.cur.v.fill(0);
    for (const C of D.curM) for (let j = 0; j < CN; j++) { D.cur.u[j] += C.u[j] / MONTHS; D.cur.v[j] += C.v[j] / MONTHS; }
  }

  /* ======================= L2 大気・海洋 (c): 12-month local heat budget ======================= */
  // V3.4.2a (SPEC 11): the first call (L2) keeps its per-cell inputs and the SST samples samp(ΔT_x,m); the refresh
  // after L3 recomputes only the cells whose inputs (H, z_lake / lake, Dsea, ∇H, geo) changed — the others keep the
  // identical values of the first call
  function monthlyT(D, opt) {
    const { H, Dsea, GX, GY, km, kz } = D;
    const prev = D._mT, Ts0 = D.Ts, Tann0 = D.Tann;
    D.Ts = Array.from({ length: MONTHS }, (_, m) => (prev ? Float32Array.from(Ts0[m]) : new Float32Array(N)));
    D.Tann = prev ? Float32Array.from(Tann0) : new Float32Array(N);
    const sst = prev ? prev.sst : new Float64Array(MONTHS * N);
    const dts = new Float32Array(MONTHS);
    const lkOf = (i) => !!(D.zl && D.lake[i] && D.zl[i] > 0);
    for (let y = 0; y < GH; y++) {
      const phi = latAt(D, y), t0 = T0(phi), rl = Rlat(phi), sh = sHemi(phi);
      const KM = Array.from({ length: MONTHS }, (_, m) => KMof(m, sh));
      const sv = KM.map((_, m) => sunVec(phi, declM(m)));
      const cyc = (y + 0.5) / CF - 0.5;
      for (let x = 0; x < GW; x++) {
        const i = y * GW + x;
        if (prev && H[i] === prev.H[i] && Dsea[i] === prev.Dsea[i] && GX[i] === prev.GX[i] && GY[i] === prev.GY[i] && D.geo[i] === prev.geo[i] && !lkOf(i)) continue;
        const c = 1 - Math.exp(-(Dsea[i] * km) / 120); // continentality
        const lk = D.zl && D.lake[i] && D.zl[i] > 0; // lakes sit at their own water level z_lake
        const sea = H[i] <= 0 && !lk;
        const z = (lk ? D.zl[i] : Math.max(0, H[i])) * ZU;
        const R = rl * (0.55 + c);
        const reach = sea ? 1 : 0.85 * Math.exp(-(Dsea[i] * km) / 150); // ocean heat reaches the coast
        if (!prev) for (let m = 0; m < MONTHS; m++) sst[m * N + i] = samp(D.dTxM[m], CW, CH, (x + 0.5) / CF - 0.5, cyc);
        for (let m = 0; m < MONTHS; m++) dts[m] = sst[m * N + i] * reach;
        const tz = t0 - 0.0065 * z + 2.5 * D.geo[i]; // ICAO lapse rate 6.5 K/km
        const nxv = -GX[i] * kz, nyv = -GY[i] * kz, nn = 1 / Math.sqrt(nxv * nxv + nyv * nyv + 1);
        const lag = 0.9 + 1.1 * (1 - c), lagA = (2 * Math.PI * (5.7 + lag)) / 12, cL = Math.cos(lagA), sL = Math.sin(lagA);
        let sum = 0;
        for (let m = 0; m < MONTHS; m++) {
          const [cb, sb] = sv[m];
          const ins = sea ? 0 : (nyv * cb + sb) * nn - sb;
          // V3.4.2a (SPEC 4.5): cos(ph(m) − lag angle) by the addition theorem (cos / sin of ph(m) per month, of the lag per cell)
          const t = tz + dts[m] + sh * R * 0.5 * (PHC[m] * cL + PHS[m] * sL) + ins * KM[m]; // annual cycle in phase with the hemisphere
          D.Ts[m][i] = t;
          sum += t;
        }
        D.Tann[i] = sum / MONTHS;
      }
    }
    if (!prev) D._mT = { H: H.slice(), Dsea: Dsea.slice(), GX: GX.slice(), GY: GY.slice(), geo: D.geo.slice(), sst };
    else delete D._mT;
  }
  // V3.4.2c (SPEC 11.1): the first call (L2) as row bands — every cell is independent, so 12 bands of rows run as one
  // pure kernel (mtRows) on the shared inputs and are pasted back in row order (the same values in every path)
  function* monthlyT0(D) {
    const K = { H: D.H, Dsea: D.Dsea, GX: D.GX, GY: D.GY, geo: D.geo, zl: D.zl || null, lake: D.lake, dTxM: D.dTxM, km: D.km, kz: D.kz, phiC: D.phiC, latSpan: D.latSpan };
    const NBAND = 12, rows = GH / NBAND, bands = Array.from({ length: NBAND }, (_, b) => [b * rows, (b + 1) * rows]);
    const res = yield { kind: 'mt', K, KM: bands };
    D.Ts = Array.from({ length: MONTHS }, () => new Float32Array(N));
    D.Tann = new Float32Array(N);
    const sst = new Float64Array(MONTHS * N);
    for (let b = 0; b < NBAND; b++) {
      const r = res[b], base = bands[b][0] * GW, nb = r.Tann.length;
      for (let m = 0; m < MONTHS; m++) { D.Ts[m].set(r.Ts[m], base); sst.set(r.sst.subarray(m * nb, (m + 1) * nb), m * N + base); }
      D.Tann.set(r.Tann, base);
    }
    const { H, Dsea, GX, GY } = D;
    D._mT = { H: H.slice(), Dsea: Dsea.slice(), GX: GX.slice(), GY: GY.slice(), geo: D.geo.slice(), sst };
  }
  function mtRows(K, band) {
    const { H, Dsea, GX, GY, geo, zl, lake, km, kz } = K, Dl = { phiC: K.phiC, latSpan: K.latSpan };
    const ya = band[0], yb = band[1], base = ya * GW, nb = (yb - ya) * GW;
    const Ts = Array.from({ length: MONTHS }, () => new Float32Array(nb)), Tann = new Float32Array(nb), sst = new Float64Array(MONTHS * nb);
    const dts = new Float32Array(MONTHS);
    for (let y = ya; y < yb; y++) {
      const phi = latAt(Dl, y), t0 = T0(phi), rl = Rlat(phi), sh = sHemi(phi);
      const KM = Array.from({ length: MONTHS }, (_, m) => KMof(m, sh));
      const sv = KM.map((_, m) => sunVec(phi, declM(m)));
      const cyc = (y + 0.5) / CF - 0.5;
      for (let x = 0; x < GW; x++) {
        const i = y * GW + x, k = i - base;
        const c = 1 - Math.exp(-(Dsea[i] * km) / 120); // continentality
        const lk = zl && lake[i] && zl[i] > 0; // lakes sit at their own water level z_lake
        const sea = H[i] <= 0 && !lk;
        const z = (lk ? zl[i] : Math.max(0, H[i])) * ZU;
        const R = rl * (0.55 + c);
        const reach = sea ? 1 : 0.85 * Math.exp(-(Dsea[i] * km) / 150); // ocean heat reaches the coast
        for (let m = 0; m < MONTHS; m++) sst[m * nb + k] = samp(K.dTxM[m], CW, CH, (x + 0.5) / CF - 0.5, cyc);
        for (let m = 0; m < MONTHS; m++) dts[m] = sst[m * nb + k] * reach;
        const tz = t0 - 0.0065 * z + 2.5 * geo[i]; // ICAO lapse rate 6.5 K/km
        const nxv = -GX[i] * kz, nyv = -GY[i] * kz, nn = 1 / Math.sqrt(nxv * nxv + nyv * nyv + 1);
        const lag = 0.9 + 1.1 * (1 - c), lagA = (2 * Math.PI * (5.7 + lag)) / 12, cL = Math.cos(lagA), sL = Math.sin(lagA);
        let sum = 0;
        for (let m = 0; m < MONTHS; m++) {
          const [cb, sb] = sv[m];
          const ins = sea ? 0 : (nyv * cb + sb) * nn - sb;
          const t = tz + dts[m] + sh * R * 0.5 * (PHC[m] * cL + PHS[m] * sL) + ins * KM[m];
          Ts[m][k] = t;
          sum += t;
        }
        Tann[k] = sum / MONTHS;
      }
    }
    return { Ts, Tann, sst };
  }
  // padded coarse temperature for month m: the window from D.Ts, the padding from the zonal / lapse / SST terms
  function padTemp(D, P, m) {
    const { W, H, n, inside, pX, pY } = P, o = new Float32Array(n), tw = coarse(D, (i) => D.Ts[m][i]);
    const lbig = P.lb;
    for (let y = 0; y < H; y++) {
      const phi = P.latP(y), t0 = T0(phi), rl = Rlat(phi), sh = sHemi(phi);
      for (let x = 0; x < W; x++) {
        const j = y * W + x;
        if (inside[j]) { o[j] = tw[(y - pY) * CW + x - pX]; continue; }
        const c = P.l[j] ? 0.25 + 0.6 * lbig[j] : 0, lag = 0.9 + 1.1 * (1 - c);
        o[j] = t0 - 0.0065 * P.h[j] * ZU + P.dTxM[m][j] * (P.l[j] ? 0.5 : 1) + sh * rl * (0.55 + c) * 0.5 * Math.cos(ph(m) - (2 * Math.PI * (5.7 + lag)) / 12);
      }
    }
    return o;
  }

  /* ======================= L2 大気・海洋 (d): local airflow, moisture transport & precipitation ======================= */
  function* windAndRain(D, P) {
    const { km, kz } = D, ck = CF * km, { W, H, n, pX, pY } = P;
    const hc = P.h, lc = P.l, geoC = P.g;
    const hs = blur(hc, W, H, clamp(Math.round(9 / ck), 1, 6), 2); // smoothed massif → blocking
    const hz = blur(hc, W, H, 1, 1);
    const dzx = new Float32Array(n), dzy = new Float32Array(n);
    const sc = kz / CF;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const j = y * W + x, xl = j - (x > 0 ? 1 : 0), xr = j + (x < W - 1 ? 1 : 0), yu = j - (y > 0 ? W : 0), yd = j + (y < H - 1 ? W : 0);
        dzx[j] = ((hz[xr] - hz[xl]) / Math.max(1, xr - xl)) * sc;
        dzy[j] = ((hz[yd] - hz[yu]) / Math.max(1, (yd - yu) / W)) * sc;
      }
    const landM = new Uint8Array(n), coastKm = new Float32Array(n);
    for (let j = 0; j < n; j++) landM[j] = lc[j] > 0.5 ? 1 : 0;
    { const sm = u8map(landM, (l) => 1 - l), d = Lab.distField(sm, W, H); for (let j = 0; j < n; j++) coastKm[j] = d[j] * ck; }
    D.wind = []; D.Ps = []; D.fog = [];
    const dzxC = P.crop(dzx), dzyC = P.crop(dzy);
    // V3.3.1: gradient of the smoothed massif H_s (≈ 80 km box blur, 2 passes): the forcing of the condensation and of
    // the vertical-flow field windW_m. On this scale a one-cell coastal ramp (sea 0 m → coastal land) is diluted,
    // while real mountain fronts keep their slope — the 1-cell lift (dzx) made every shore a "windward slope" (SPEC 4.4)
    const hL = blur(hc, W, H, clamp(Math.round(80 / ck), 2, 6), 2);
    const hsx = new Float32Array(n), hsy = new Float32Array(n);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const j = y * W + x, xl = j - (x > 0 ? 1 : 0), xr = j + (x < W - 1 ? 1 : 0), yu = j - (y > 0 ? W : 0), yd = j + (y < H - 1 ? W : 0);
        hsx[j] = ((hL[xr] - hL[xl]) / Math.max(1, xr - xl)) * sc;
        hsy[j] = ((hL[yd] - hL[yu]) / Math.max(1, (yd - yu) / W)) * sc;
      }
    const bW = blurOwn(Float32Array.from(landM), W, H, 1, 2), bWS = blurOwn(fmap(landM, (l) => 1 - l), W, H, 1, 2);
    D.windW = [];
    // V3.3.4: wide land fraction (r = R_E ≈ 250 km, 2 passes) → "east coast" index eastN = smoothstep(0.05, 0.3, −∂x L·(2R_E+1))
    const RE = clamp(Math.round(250 / ck), 2, 20), LE = blurOwn(Float32Array.from(landM), W, H, RE, 2), wSea = blurOwn(fmap(landM, (l) => 1 - l), W, H, RE, 2);
    // and the mirror "west coast" index westN (sea to the west)
    const eastN = new Float32Array(n), westN = new Float32Array(n);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const j = y * W + x, xl = x > 0 ? j - 1 : j, xr = x < W - 1 ? j + 1 : j, g = ((LE[xr] - LE[xl]) / Math.max(1, xr - xl)) * (2 * RE + 1); eastN[j] = smooth(0.05, 0.3, -g); westN[j] = smooth(0.05, 0.3, g); }
    // V3.4.2b (SPEC 11.1): the 12 months are independent — shared inputs K, per-month inputs KM[m], kernel rainMonth
    const latR = new Float64Array(H);
    for (let y = 0; y < H; y++) latR[y] = P.latP(y);
    const K = { W, H, n, pX, pY, km, kz, ck, hs, hc, lc, geoC, hsx, hsy, landM, coastKm, bW, bWS, RE, wSea, eastN, westN, latR, Hb: D.H, GX: D.GX, GY: D.GY, dzxC, dzyC };
    const KM = [];
    for (let m = 0; m < MONTHS; m++) { const G = P.wg[m]; KM.push({ gu: G.u, gv: G.v, gmu: G.mu, gmv: G.mv, low: P.low[m], itz: P.itcz[m], wmr: P.wmer[m], tc: padTemp(D, P, m), dTx: P.dTxM[m], dTsea: P.dTseaM[m], upw: P.upwM[m] }); }
    const RES = yield { kind: 'rain', K, KM };
    for (let m = 0; m < MONTHS; m++) { const r = RES[m]; D.wind.push({ u: r.wu, v: r.wv }); D.windW.push(r.wW); D.fog.push(r.fog); D.Ps.push(r.Pb); }
    D.Pann = new Float32Array(N);
    for (let m = 0; m < MONTHS; m++) { const Pm = D.Ps[m]; for (let i = 0; i < N; i++) D.Pann[i] += Pm[i]; }
    D.windAnn = { u: new Float32Array(CN), v: new Float32Array(CN) };
    D.windWAnn = new Float32Array(CN);
    for (let m = 0; m < MONTHS; m++) for (let j = 0; j < CN; j++) { D.windAnn.u[j] += D.wind[m].u[j] / MONTHS; D.windAnn.v[j] += D.wind[m].v[j] / MONTHS; D.windWAnn[j] += D.windW[m][j] / MONTHS; }
    D.fogAnn = new Float32Array(CN);
    for (let m = 0; m < MONTHS; m++) for (let j = 0; j < CN; j++) D.fogAnn[j] += D.fog[m][j] / MONTHS;
  }

  // V3.4.2b (SPEC 11.1): one month of the local airflow, vertical flow, moisture transport, fog and precipitation —
  // a pure function of (K, km): the same operations in the same order as the V3.4.2a month loop (scratch reused).
  const RSTEPS = 150, AVG = 20, CAPR = 0.1, LK = 0.14, TB = 0.6, CONV_EVERY = 10, CONV_TOL = 1e-4;
  const cw4 = (t) => [((-t + 2) * t - 1) * t * 0.5, ((3 * t - 5) * t * t + 2) * 0.5, ((-3 * t + 4) * t + 1) * t * 0.5, (t - 1) * t * t * 0.5];
  let upTab = null;
  function upTables() {
    if (upTab) return upTab;
    const UXI = new Int32Array(GW * 4), UXW = new Float32Array(GW * 4), UYI = new Int32Array(GH * 4), UYW = new Float32Array(GH * 4);
    for (let x = 0; x < GW; x++) { const f = clamp((x + 0.5) / CF - 0.5, 0, CW - 1), xi = Math.floor(f), w4 = cw4(f - xi); for (let k = 0; k < 4; k++) { UXI[x * 4 + k] = clamp(xi - 1 + k, 0, CW - 1); UXW[x * 4 + k] = w4[k]; } }
    for (let y = 0; y < GH; y++) { const f = clamp((y + 0.5) / CF - 0.5, 0, CH - 1), yi = Math.floor(f), w4 = cw4(f - yi); for (let k = 0; k < 4; k++) { UYI[y * 4 + k] = clamp(yi - 1 + k, 0, CH - 1) * CW; UYW[y * 4 + k] = w4[k]; } }
    return (upTab = { UXI, UXW, UYI, UYW });
  }
  function rainMonth(K, km, m) {
    const { W, H, n, kz, ck, hs, hc, lc, geoC, hsx, hsy, landM, coastKm, bW, bWS, RE, wSea, eastN, westN, latR, Hb, GX, GY, dzxC, dzyC } = K, kmD = K.km;
    const STEPS = RSTEPS;
    const { UXI, UXW, UYI, UYW } = upTables();
    const up = (a, x, y) => {
      let s = 0;
      for (let q = 0; q < 4; q++) { const r = UYI[y * 4 + q]; s += UYW[y * 4 + q] * (a[r + UXI[x * 4]] * UXW[x * 4] + a[r + UXI[x * 4 + 1]] * UXW[x * 4 + 1] + a[r + UXI[x * 4 + 2]] * UXW[x * 4 + 2] + a[r + UXI[x * 4 + 3]] * UXW[x * 4 + 3]); }
      return s;
    };
    const F = (name) => kBuf(name, Float32Array, n);
    const cnv = F('rcnv'), ww = F('rww'), absS = F('rabs'), ut = F('rut'), vt = F('rvt'), smp = kBuf('rsmp', Float32Array, (n >> 2) + 1);
    const eastE = F('reE'), msE = F('rmsE');
    const u = F('ru'), v = F('rv'), msat = F('rmsat'), fog = F('rfog');
    const bi0 = kBuf('rbi0', Int32Array, n), bfx = F('rbfx'), bfy = F('rbfy'), bin = F('rbin');
    const cKb = F('rcKb'), cKo = F('rcKo'), cEv = F('rcEv'), cEt = F('rcEt');
    const Pacc = F('rPacc'), RH = F('rRH'), MA = F('rMA'), MB = F('rMB'), MS = F('rMS');
    const bhR = kBuf('rbhR', Float64Array, H);
    const bm = beltM(m), G = { u: km.gu, v: km.gv, mu: km.gmu, mv: km.gmv }, low = km.low, itz = km.itz, wmr = km.wmr;
    // ---- STEP 4b local airflow: blocking by the massifs, detour (Helmholtz projection), monsoon, land friction
    for (let j = 0; j < n; j++) { const perm = 1 - 0.8 * smooth(0.08, 0.45, hs[j]); u[j] = G.u[j] * perm; v[j] = G.v[j] * perm; }
    projectAll(u, v, 50, W, H);
    for (let j = 0; j < n; j++) {
      // monsoon kept out of the projection; damped by the massifs (≈ 480–2200 m: 1 − 0.72·smoothstep(0.12, 0.55, H_s))
      const md = 1 - 0.72 * smooth(0.12, 0.55, hs[j]);
      u[j] += G.mu[j] * md; v[j] += G.mv[j] * md;
      const f = (1 - 0.32 * lc[j]) * (1 + 0.4 * smooth(0.25, 0.7, hc[j]));
      u[j] *= f; v[j] *= f;
    }
    const wu = cropP(u, K), wv = cropP(v, K);
    // V3.3.1 (SPEC 4.3.2): relative vertical flow windW_m = clamp((W·∇H_s + k_c·(−∇·W)) / p95, −1, 1)
    // (+ = ascent: windward slopes, convergence; − = descent: lee slopes, divergence / high pressure).
    // k_c = 0.3·p95(W·∇H_s) / p95(−∇·W) balances the two terms; p95 over the padded domain of this month.
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const j = y * W + x, xl = j - (x > 0 ? 1 : 0), xr = j + (x < W - 1 ? 1 : 0), yu = j - (y > 0 ? W : 0), yd = j + (y < H - 1 ? W : 0);
        cnv[j] = -((u[xr] - u[xl]) / Math.max(1, xr - xl) + (v[yd] - v[yu]) / Math.max(1, (yd - yu) / W));
      }
    const p95 = (f, g) => { let k = 0; for (let j = 0; j < n; j += 4) smp[k++] = Math.abs(g ? g(j) : f[j]); const t = smp.subarray(0, k).sort(); return t[Math.floor(0.95 * (k - 1))] || 1e-6; };
    const pL = p95(null, (j) => u[j] * hsx[j] + v[j] * hsy[j]), pC = p95(cnv);
    const kcv = (0.3 * pL) / pC;
    for (let j = 0; j < n; j++) ww[j] = u[j] * hsx[j] + v[j] * hsy[j] + kcv * cnv[j];
    const pW = p95(ww);
    for (let j = 0; j < n; j++) ww[j] = clamp(ww[j] / pW, -1, 1);
    const wW = cropP(blur(ww, W, H, 1, 1), K);
    // ---- STEP 5 moisture transport (semi-Lagrangian on the padded domain)
    const tc = km.tc, dTx = km.dTx, dTsea = km.dTsea, upw = km.upw;
    for (let j = 0; j < n; j++) msat[j] = esat(tc[j]) * 0.1;
    let maxSp = 0.5;
    // V3.3.1 (SPEC 4.4): moisture rides the lower-tropospheric (≈ 850 hPa) flow, which surface friction and massif
    // blocking slow far less than the surface wind: transport wind W_t = W_m + 0.6·(W_G + W_mon − W_m) (W_G: the
    // unblocked regional wind). The displayed / surface wind D.wind stays W_m.
    for (let j = 0; j < n; j++) { ut[j] = u[j] + TB * (G.u[j] + G.mu[j] - u[j]); vt[j] = v[j] + TB * (G.v[j] + G.mv[j] - v[j]); }
    for (let j = 0; j < n; j++) maxSp = Math.max(maxSp, hyp2(ut[j], vt[j]));
    const dt = 0.9 / maxSp;
    // V3.3.4 (SPEC 4.4): east-coast moistening E ∈ [0, 1] of the subtropical descent: an "east" coast (sea to the
    // east within ≈ R_E = 250 km, from the x-gradient of the wide land fraction) with a warm current offshore
    // (sea-normalised ΔT_sea ≥ 0.2 °C) or a summer sea→land monsoon; continental interiors and west coasts keep E = 0
    for (let j = 0; j < n; j++) { absS[j] = landM[j] ? 0 : dTsea[j]; }
    const wS = blur(absS, W, H, RE, 2);
    // V3.4.2a (SPEC 11): latitude and the hemisphere-signed season of each padded row, once per row (not per cell)
    for (let y = 0; y < H; y++) bhR[y] = bm * sHemi(latR[y]);
    for (let y = 0; y < H; y++) {
      const onY = smooth(0.15, 0.6, bhR[y]);
      for (let j = y * W; j < (y + 1) * W; j++) {
        const warm = smooth(0.2, 1.8, wSea[j] > 0.03 ? wS[j] / wSea[j] : 0), on = onY * smooth(0.3, 1.5, hyp2(G.mu[j], G.mv[j]));
        eastE[j] = eastN[j] * Math.max(0.4, warm, on); // (0.4: the moist western flank of the subtropical high on any east coast)
      }
    }
    for (let y = 0; y < H; y++) {
      const bh = bhR[y], latY = latR[y];
      for (let x = 0; x < W; x++) {
        const j = y * W + x, uu = ut[j], vv = vt[j];
        // V3.3.4 (SPEC 4.4): belts relative to the thermal equator of this column; subtropical descent drying
        // D_sub = max(smoothstep(19, 24, |Δφ|)·smoothstep(35, 30, |Δφ|)·clamp(−w_merid / 0.8, 0, 1),
        //             westN·smoothstep(13, 18, |Δφ|)·smoothstep(36, 31, |Δφ|)) × (1 − 0.75·E)
        // (the second term: the eastern flank of the subtropical high over a west coast — equatorward flow along
        //  the cold, upwelling side — keeps the drying 6° closer to the thermal equator: no summer monsoon there)
        const pe = Math.abs(latY - itz[x]);
        const dsub = Math.max(smooth(19, 24, pe) * smooth(35, 30, pe) * clamp(-wmr[j] / 0.8, 0, 1), westN[j] * smooth(13, 18, pe) * smooth(36, 31, pe)) * (1 - 0.75 * eastE[j]);
        const belt = 1 - 0.84 * dsub + 0.55 * smooth(38, 46, pe) * smooth(66, 56, pe) * (1 - 0.4 * bh) + 1.3 * smooth(15, 6, pe);
        const bx = x - uu * dt, by = y - vv * dt;
        if (bx < 0 || by < 0 || bx > W - 1.001 || by > H - 1.001) {
          bi0[j] = -1;
          const e = clamp(Math.round(by), 0, H - 1) * W + clamp(Math.round(bx), 0, W - 1);
          bin[j] = msat[e] * (landM[e] ? 0.55 : 0.8);
        } else {
          const x0 = bx | 0, y0 = by | 0;
          bi0[j] = y0 * W + x0; bfx[j] = bx - x0; bfy[j] = by - y0;
        }
        const kmS = hyp2(uu, vv) * dt * ck;
        const lift = uu * hsx[j] + vv * hsy[j]; // V3.3.1: W·∇H_s (was the 1-cell slope dzx)
        const stab = clamp(1 + 0.09 * dTx[j], 0.45, 1.3); // air over cold water is stable
        let kb = 0.0042 * belt * (1 + 0.6 * clamp(low[j], -1, 1)) * stab;
        if (lift < 0) kb *= Math.max(0.22, 1 + lift * 4); // descending air → rain shadow
        // V3.3.1 (SPEC 4.4): the unconditional background / land-friction condensation over land is cut to 45 %;
        // forced ascent (windward slopes, ×1.4) and convergence ascent (k_c·(−∇·W) / p95(W·∇H_s)) carry the rain
        if (landM[j]) kb *= 0.45;
        cKb[j] = kb * kmS;
        // V3.3.4: subsidence opposes forced / convergence ascent (× 1 − 0.85·D_sub)
        const asc = (LK * Math.max(0, lift) + 0.03 * clamp((kcv * cnv[j]) / pL, 0, 2)) * (1 - 0.85 * dsub);
        // the trade inversion of the subtropical high caps the warm-air convection as well (× 1 − 0.75·D_sub)
        cKo[j] = (asc + (0.006 * smooth(20, 28, tc[j]) * stab * (1 - 0.75 * dsub) + 0.004 * geoC[j]) * (lift < 0 ? 0.3 : 1)) * kmS;
        cEv[j] = !landM[j] ? (kmS / (kmS + 25)) * clamp(1 + 0.07 * dTsea[j], 0.55, 1.45) : -(kmS / (kmS + 90));
        cEt[j] = (!landM[j] ? 0.85 : 0.7 * (1 - 0.6 * dsub)) * msat[j];
        msE[j] = msat[j] * (1 + 0.8 * dsub); // V3.3.4: subsiding air is warmed adiabatically → effective saturation × (1 + 0.8·D_sub) // V3.3.4: warm dry subsiding air → less recycling over land
      }
    }
    let M = MA, M2 = MB;
    for (let j = 0; j < n; j++) { M[j] = msat[j] * 0.6; Pacc[j] = RH[j] = 0; }
    const rate = 1 / (dt * kmD);
    // V3.4.2a (SPEC 4.6): convergence stop — every CONV_EVERY steps the largest change of M since the previous check
    // is measured; below CONV_TOL the column field is stationary, so only the AVG recording steps are still run
    let stop = STEPS, conv = false;
    MS.set(M);
    for (let s = 0; s < stop; s++) {
      const rec = s >= stop - AVG;
      for (let j = 0; j < n; j++) {
        const i0 = bi0[j];
        let mm;
        if (i0 < 0) mm = bin[j];
        else {
          const fx = bfx[j], a = M[i0] + (M[i0 + 1] - M[i0]) * fx, b = M[i0 + W] + (M[i0 + W + 1] - M[i0 + W]) * fx;
          mm = a + (b - a) * bfy[j];
        }
        const ev = cEv[j], tg = cEt[j];
        if (ev > 0) mm += (tg - mm) * ev;
        else if (mm < tg) mm -= (tg - mm) * ev;
        const ms = msE[j], rh = mm / ms;
        const t = clamp((rh - 0.2) / 0.6, 0, 1), sr = t * t * (3 - 2 * t);
        const x2 = cKb[j] * sr + cKo[j] * (0.35 + 0.65 * sr);
        let rem = mm * (x2 / (1 + x2));
        if (mm - rem > ms) rem += (mm - rem - ms) * 0.6;
        if (rem > CAPR * mm) rem = CAPR * mm; // V3.3.1: ≤ 10 % of the column's vapour per advection step
        M2[j] = mm - rem;
        if (rec) { Pacc[j] += rem * rate; RH[j] += rh / AVG; }
      }
      const t = M; M = M2; M2 = t;
      if (!conv && (s + 1) % CONV_EVERY === 0 && s + 1 + AVG < stop) {
        let dmax = 0;
        for (let j = 0; j < n; j++) { const d = M[j] - MS[j]; if (d > dmax) dmax = d; else if (-d > dmax) dmax = -d; MS[j] = M[j]; }
        if (dmax < CONV_TOL) { conv = true; stop = s + 1 + AVG; }
      }
    }
    // V3.3.1: the smoothing is a normalised convolution within land and within sea separately, so the heavy rain over
    // warm sea is no longer smeared 2 coarse cells (≈ 6 base cells) inland as a coastal band
    for (let j = 0; j < n; j++) absS[j] = landM[j] ? Pacc[j] : 0;
    const bL = blur(absS, W, H, 1, 2);
    for (let j = 0; j < n; j++) absS[j] = landM[j] ? 0 : Pacc[j];
    const bS = blur(absS, W, H, 1, 2);
    // land-only extension (sea cells take the normalised land value): base land cells interpolate this one, so the
    // bicubic upsampling does not pull the sea rain onto the shore either
    for (let j = 0; j < n; j++) absS[j] = landM[j] ? (bW[j] > 1e-4 ? bL[j] / bW[j] : Pacc[j]) : bW[j] > 0.02 ? bL[j] / bW[j] : Pacc[j]; // (no land nearby: tiny islets keep the local value)
    for (let j = 0; j < n; j++) Pacc[j] = landM[j] ? absS[j] : bWS[j] > 1e-4 ? bS[j] / bWS[j] : Pacc[j];
    const Pd = cropP(Pacc, K), PdL = cropP(absS, K);
    // advection fog: warm moist air over cold (upwelled) water in the warm season, and the coast just inland
    for (let j = 0; j < n; j++) fog[j] = smooth(-2.2, -4.6, dTx[j]) * (0.45 + 0.55 * smooth(0.05, 0.4, upw[j])) * smooth(0.6, 0.9, RH[j]) * (landM[j] ? Math.exp(-coastKm[j] / 25) : 1) * smooth(6, 16, tc[j]);
    const fogC = cropP(blur(fog, W, H, 1, 1), K);
    const CAL = 2600 / AVG / 3; // mm per month
    const Pb = new Float32Array(N), uC = wu, vC = wv;
    for (let y = 0; y < GH; y++)
      for (let x = 0; x < GW; x++) {
        const fx = (x + 0.5) / CF - 0.5, fy = (y + 0.5) / CF - 0.5, i = y * GW + x;
        const p = up(Hb[i] > 0 ? PdL : Pd, x, y) * CAL;
        const wu = samp(uC, CW, CH, fx, fy), wv = samp(vC, CW, CH, fx, fy);
        const dl = (wu * GX[i] + wv * GY[i]) * kz - (wu * samp(dzxC, CW, CH, fx, fy) + wv * samp(dzyC, CW, CH, fx, fy));
        Pb[i] = Math.max(0, p) * clamp(1 + dl * 1.6, 0.45, 2.2);
      }

    return { wu, wv, wW, fog: fogC, Pb };
  }
  // Holdridge: PET (mm/yr) = 58.93 × biotemperature; per month a twelfth of it
  const petM = (T) => (58.93 * clamp(T, 0, 30)) / 12;

  // V3.3.1 (SPEC 5.3): one channel-width law for the base rivers and the detail-grid tributaries, with a stronger
  // response to discharge and slope: W = 1.83·Q^0.55·S^−0.3 m (Q ≥ 0.05, S ∈ [1e-4, 0.5], W ≤ 3000 m). It equals the
  // V3.3 law 4.6·Q^0.5·S^−0.2 at Q = 100, S = 1e-3; a steep headwater is now ≈ 13× narrower than the same discharge
  // on a plain (was ≈ 5.5×) and the trunk widens faster downstream.
  const chanW0 = (Q, S) => 1.83 * Math.pow(Math.max(0.05, Q), 0.55) * Math.pow(clamp(S, 1e-4, 0.5), -0.3);
  // V3.3.5 (SPEC 5.7): large-basin scale factor. The base law keeps its Q / S response (gorges stay narrow), but on
  // maps beyond ~250 km the headwaters are narrowed and the largest trunk widened toward real big-river widths:
  //   F(Q) = F_h · (max(Q, Q_h) / Q_h)^γ,  F_h = W_h(L) / chanW0(Q_h, S_h),  F(Q_max) = W_t(L) / chanW0(Q_max, S_t)
  // (Q_h, S_h: median discharge / slope at the channel heads; Q_max: the map's largest river). W_h / W_t are
  // log-interpolated in the map length L (km); below 120 km F ≡ 1 (the island scale is kept). W ≤ 5.5 km.
  // The factor is a function of Q only (per map), so the wide view and the detail grid share one width law.
  const WSC_L = [120, 330, 1750, 4800], WSC_H = [8, 10, 15, 25], WSC_T = [160, 260, 900, 3600];
  const lerpLog = (L, xs, ys) => {
    const l = Math.log(clamp(L, xs[0], xs[xs.length - 1]));
    for (let k = 1; k < xs.length; k++) if (l <= Math.log(xs[k])) {
      const t = (l - Math.log(xs[k - 1])) / (Math.log(xs[k]) - Math.log(xs[k - 1]));
      return Math.exp(Math.log(ys[k - 1]) + t * (Math.log(ys[k]) - Math.log(ys[k - 1])));
    }
    return ys[ys.length - 1];
  };
  function widthScale(D, Qh, Sh, Qm, Sm) {
    const L = D.Lx, w = smooth(Math.log(120), Math.log(250), Math.log(L));
    if (w <= 0 || !(Qm > Qh * 1.5)) return { Fh: 1, g: 0, Qh: 1 };
    const Fh = Math.exp(w * Math.log(lerpLog(L, WSC_L, WSC_H) / chanW0(Qh, Sh)));
    const Fm = Math.exp(w * Math.log(lerpLog(L, WSC_L, WSC_T) / chanW0(Qm, Sm)));
    return { Fh, g: clamp(Math.log(Fm / Fh) / Math.log(Qm / Qh), -0.3, 2.6), Qh };
  }
  const chanWD = (D, Q, S) => {
    const c = D.wsc || { Fh: 1, g: 0, Qh: 1 };
    const W0 = chanW0(Q, S);
    if (c.Fh === 1 && c.g === 0) return Math.min(3000, W0);
    return Math.min(5500, W0 * c.Fh * Math.pow(Math.max(Q, c.Qh) / c.Qh, c.g));
  };

  /* ======================= L3 水文・地形形成: hydrology, fluvial & coastal landforms ======================= */
  const NB8 = [1, -1, GW, -GW, GW + 1, GW - 1, -GW + 1, -GW - 1];
  const inb = (i, j) => j >= 0 && j < N && Math.abs((j % GW) - (i % GW)) <= 1;
  const DL8 = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];
  function outletsOf(H) {
    const out = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const x = i % GW, y = (i / GW) | 0;
      out[i] = H[i] <= 0 || x === 0 || y === 0 || x === GW - 1 || y === GH - 1 ? 1 : 0;
    }
    return out;
  }
  // steepest-descent receivers on a filled surface
  function receivers(F, H) {
    const rec = new Int32Array(N).fill(-1), rl = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      if (H[i] <= 0) continue;
      let bs = 0, best = -1, bd = 1;
      for (let k = 0; k < 8; k++) {
        const j = i + NB8[k];
        if (!inb(i, j)) continue;
        const s = (F[i] - F[j]) / DL8[k];
        if (s > bs) { bs = s; best = j; bd = DL8[k]; }
      }
      rec[i] = best; rl[i] = bd;
    }
    return { rec, rl };
  }

  // Stream-power incision E = K A^m S^n (m = 0.5, n = 1), solved implicitly downstream→upstream
  // (Braun & Willett 2013, "FastScape"), with Exner sediment continuity: the eroded load is routed down the
  // network and deposited where the transport capacity (∝ A^0.5 · S) drops below the load (alluvial fans at
  // the mountain front); what reaches the sea builds deltas.
  function fluvial(D, wq) {
    const { H, km } = D, area = km * km, Rk = D.R;
    const NIT = 5, Kd = 0.012, Kc = 0.0016, nC = D.noCut;
    const fan = new Float32Array(N), basinFill = new Float32Array(N), mouthSed = new Float32Array(N), ero = new Float32Array(N), qs = new Float32Array(N), Aw = new Float32Array(N);
    let F = null, R = null, Dn = null;
    const isLand = (i) => H[i] > 0;
    for (let it = 0; it < NIT; it++) {
      F = pfFill(H, GW, GH, outletsOf(H), 1e-7);
      // D∞ routing (Tarboton 1997) on the priority-flooded surface: discharge is split between the two facet
      // receivers; the dominant one carries the implicit incision step (FastScape needs a single receiver)
      Dn = dinf(F, GW, GH, isLand, Dn);
      R = dinfMain(Dn, GW, N);
      const { rec, rl } = R, ord = F.order, { r1, r2, w1 } = Dn;
      Aw.fill(0);
      for (let q = ord.length - 1; q >= 0; q--) {
        const i = ord[q];
        if (H[i] <= 0) continue;
        Aw[i] += wq[i];
        const a = r1[i], b = r2[i];
        if (a >= 0 && H[a] > 0) Aw[a] += Aw[i] * w1[i];
        if (b >= 0 && H[b] > 0) Aw[b] += Aw[i] * (1 - w1[i]);
      }
      ero.fill(0);
      for (let q = 0; q < ord.length; q++) {
        const i = ord[q], r = rec[i];
        if (H[i] <= 0 || r < 0 || F[i] - H[i] > 1e-5 || (nC && nC[i])) continue; // lake floors are not incised (V3.3.4: nor dams / maars)
        const hr = Math.max(0, H[r]);
        if (H[i] <= hr) continue;
        const f = (Kd * (0.2 + 1.6 * (1 - Rk[i])) * Math.sqrt(Aw[i])) / rl[i]; // K = K0·(soft … hard)
        const hn = (H[i] + f * hr) / (1 + f);
        ero[i] = H[i] - hn;
        H[i] = hn;
      }
      qs.fill(0);
      for (let q = ord.length - 1; q >= 0; q--) {
        const i = ord[q];
        if (H[i] <= 0) continue;
        qs[i] += ero[i];
        // closed depression (below its spill level): the incoming load settles here first → flat basin floors
        const pit = F[i] - H[i];
        if (pit > 0.0015 && qs[i] > 0 && !(nC && nC[i])) { const d = Math.min(pit, qs[i] * 0.9); H[i] += d; qs[i] -= d; basinFill[i] += d; }
        const r = rec[i];
        if (r < 0 || H[r] <= 0) { mouthSed[i] += qs[i]; continue; }
        const slope = Math.max(0, H[i] - H[r]) / rl[i];
        const cap = Kc * Math.sqrt(Aw[i]) * slope * 60;
        if (qs[i] > cap && !(nC && nC[i])) {
          const dep = Math.min((qs[i] - cap) * 0.5, 0.004);
          H[i] += dep; fan[i] += dep; qs[i] -= dep;
        }
        // the load follows the D∞ split as the water does
        const a = r1[i], b = r2[i];
        if (b >= 0 && H[b] > 0) { qs[b] += qs[i] * (1 - w1[i]); qs[a >= 0 && H[a] > 0 ? a : b] += qs[i] * w1[i]; }
        else qs[r] += qs[i];
      }
    }
    D.fan = blur(fan, GW, GH, 1, 1);
    D.basinFill = basinFill;
    D.mouthSed = mouthSed;
    R.dinf = Dn;
    return R;
  }

  // post-glacial sea-level rise (~120 m) floods incised valley floors near the coast → rias / estuaries
  function drownValleys(D) {
    const { H, km } = D;
    const sea = new Uint8Array(N);
    for (let i = 0; i < N; i++) sea[i] = H[i] <= 0 ? 1 : 0;
    const LDc = Lab.distField(sea, GW, GH);
    const Hb = blur(H, GW, GH, clamp(Math.round(2.5 / km), 2, 6), 2);
    const rise = 120 / ZU;
    const nh = new Float32Array(N).fill(1), ria = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      if (H[i] <= 0) continue;
      const v = Hb[i] - H[i], dk = LDc[i] * km;
      if (H[i] < rise && dk < 30) nh[i] = H[i] - rise * smooth(0.0015, 0.008, v) * smooth(30, 6, dk);
    }
    // only valley floors connected to the sea are flooded (no isolated pits)
    const q = new Int32Array(N), seen = new Uint8Array(N);
    let qh = 0, qt = 0, n = 0;
    for (let i = 0; i < N; i++) if (H[i] <= 0) { seen[i] = 1; q[qt++] = i; }
    while (qh < qt) {
      const i = q[qh++];
      for (let k = 0; k < 8; k++) {
        const j = i + NB8[k];
        if (!inb(i, j) || seen[j] || nh[j] > 0) continue;
        seen[j] = 1; H[j] = nh[j]; n++; q[qt++] = j; ria[j] = 1;
      }
    }
    D.riaCells = n; D.ria = ria;
  }

  // deltas (coarse sediment budget): walkers carry the load out of each mouth and build lobes of new land on the shelf
  // (the distributary channel network itself comes from DeltaRCM, below);
  // wave-exposed mouths lose most of their load to longshore drift
  function buildDeltas(D, rec) {
    const { H, km, mouthSed } = D, rng = Lab.RNG(D.seed ^ 0xde17a);
    const mouths = [];
    for (let i = 0; i < N; i++) {
      const x = i % GW, y = (i / GW) | 0;
      if (mouthSed[i] > 0 && H[i] > 0 && x > 2 && y > 2 && x < GW - 3 && y < GH - 3) mouths.push([mouthSed[i], i]); // (not at the map edge)
    }
    mouths.sort((a, b) => b[0] - a[0]);
    const delta = new Uint8Array(N);
    const vol0 = 3.2; // H·cells of load per unit of routed sediment that ends up as subaerial delta (incl. the cell-scale bulking)
    for (const [sed, i] of mouths.slice(0, 8)) {
      if (sed < 0.02) break;
      const ex = D.expo ? D.expo[i] : 0.3;
      let budget = sed * vol0 * (1 - 0.7 * ex);
      const r = rec[i];
      let dx = 0, dy = 1;
      if (r >= 0) { dx = (r % GW) - (i % GW); dy = ((r / GW) | 0) - ((i / GW) | 0); }
      const a0 = Math.atan2(dy, dx);
      const nw = clamp(Math.round(budget / 0.02), 2, 60);
      const per = budget / nw;
      for (let w = 0; w < nw; w++) {
        let x = i % GW, y = (i / GW) | 0, a = a0 + rng.range(-1.1, 1.1), b = per;

        for (let s = 0; s < 90 && b > 0; s++) {
          a += rng.range(-0.35, 0.35);
          x += Math.cos(a); y += Math.sin(a);
          const xi = Math.round(x), yi = Math.round(y);
          if (xi < 1 || yi < 1 || xi >= GW - 1 || yi >= GH - 1) break;
          const j = yi * GW + xi;

          if (H[j] > 0) continue;
          if (H[j] < -0.06) break; // shelf edge: the load is lost to deep water
          const need = 0.0012 - H[j];
          if (b >= need) { H[j] = 0.0012 + rng() * 0.0006; delta[j] = 1; b -= need; }
          else { H[j] += b; b = 0; }
        }
      }
    }
    D.delta = delta;
  }

  // wave exposure: fetch over open water in 16 directions, weighted toward the onshore wind (0..1)
  function waveExposure(D) {
    const { H, km } = D;
    const expo = new Float32Array(N);
    const Fmax = Math.min(500, GW * km * 1.2) / km;
    const dirs = [];
    for (let k = 0; k < 16; k++) dirs.push([Math.cos((k / 16) * 6.2832), Math.sin((k / 16) * 6.2832)]);
    for (let y = 1; y < GH - 1; y++)
      for (let x = 1; x < GW - 1; x++) {
        const i = y * GW + x;
        if (H[i] <= 0 || (H[i - 1] > 0 && H[i + 1] > 0 && H[i - GW] > 0 && H[i + GW] > 0)) continue;
        const [wu, wv] = windAt(D, ANNUAL, x, y), wl = hyp2(wu, wv) || 1;
        let sw = 0, se = 0;
        for (const [dx, dy] of dirs) {
          let d = 1, step = 1, f = Fmax;
          while (d < Fmax) {
            const xi = Math.round(x + dx * d), yi = Math.round(y + dy * d);
            if (xi < 0 || yi < 0 || xi >= GW || yi >= GH) break;
            if (H[yi * GW + xi] > 0 && d > 1.5) { f = d; break; }
            d += step; step = 1 + d * 0.12;
          }
          const w = 0.35 + 0.65 * Math.max(0, -(wu * dx + wv * dy) / wl) * Math.min(1.4, wl / 6);
          sw += w; se += w * Math.sqrt(Math.min(f, Fmax) / Fmax);
        }
        expo[i] = se / sw;
      }
    D.expo = expo;
  }

  // sea cliffs: exposed headlands retreat (wave-cut), leaving a steep face behind
  function seaCliffs(D) {
    const { H, expo } = D;
    const cliff = new Float32Array(N);
    for (let pass = 0; pass < 2; pass++) {
      const cut = [];
      for (let y = 3; y < GH - 3; y++)
        for (let x = 3; x < GW - 3; x++) {
          const i = y * GW + x;
          if (H[i] <= 0 || expo[i] < 0.42 || H[i] < 0.006) continue;
          let lf = 0;
          for (let q = -3; q <= 3; q++) for (let p = -3; p <= 3; p++) lf += H[i + q * GW + p] > 0 ? 1 : 0;
          if (lf / 49 < 0.58 && Lab.hash2(x * 7 + pass, y * 13) < (expo[i] - 0.35) * 1.6) cut.push(i);
        }
      for (const i of cut) { H[i] = -0.006; expo[i] = 0; }
      if (pass === 0) waveExposure(D);
    }
    for (let i = GW; i < N - GW; i++) {
      if (H[i] <= 0) continue;
      let coast = false;
      for (let k = 0; k < 8; k++) if (H[i + NB8[k]] <= 0) coast = true;
      if (coast) cliff[i] = smooth(0.3, 0.6, D.expo[i]) * smooth(0.005, 0.03, H[i]);
    }
    D.cliff = blur(cliff, GW, GH, 1, 1);
    for (let i = 0; i < N; i++) D.cliff[i] = Math.min(1, D.cliff[i] * 2.2);
  }

  // longshore drift (CERC: Q ∝ H_b^{5/2} sin 2α_b): where drift runs past a sharp landward bend of the coast it
  // keeps building straight ahead over the shelf → spits (recurved at the tip) or bay-mouth barriers with lagoons
  function spitsAndLagoons(D) {
    const { H, km, expo } = D;
    const sand = new Uint8Array(N), lagoon = new Uint8Array(N), spits = [];
    const lines = Lab.contours(H, GW, GH, 0);
    const cands = [];
    for (const fl of lines) {
      const n = fl.length / 2;
      if (n < 12) continue;
      const P = (k) => [fl[k * 2], fl[k * 2 + 1]];
      const look = Math.max(3, Math.round(3 / km));
      for (let k = look; k < n - look; k += 2) {
        const [x, y] = P(k), [xa, ya] = P(k - 1), [xb, yb] = P(k + 1);
        let tx = xb - xa, ty = yb - ya;
        const tl = hyp2(tx, ty) || 1; tx /= tl; ty /= tl;
        // seaward normal: the side with lower relief
        let nx = -ty, ny = tx;
        if (samp(H, GW, GH, x + nx * 1.5, y + ny * 1.5) > samp(H, GW, GH, x - nx * 1.5, y - ny * 1.5)) { nx = -nx; ny = -ny; }
        const [wu, wv] = windAt(D, ANNUAL, x, y), wl = hyp2(wu, wv) || 1;
        const wx = wu / wl, wy = wv / wl;
        if (wx * nx + wy * ny > -0.1) continue; // waves must approach from the sea
        const e = samp(expo, GW, GH, x, y);
        const al = Math.atan2(wx * tx + wy * ty, -(wx * nx + wy * ny)); // breaker angle to the shore normal
        const Q = Math.pow(e, 1.5) * Math.sin(2 * al);
        if (Math.abs(Q) < 0.12) continue;
        const sg = Math.sign(Q);
        // coastline direction a few km down-drift
        const k2 = k + sg * look, [x2, y2] = P(k2), [x3, y3] = P(k2 + sg);
        let ux = (x3 - x2) * sg, uy = (y3 - y2) * sg;
        const ul = hyp2(ux, uy) || 1; ux /= ul; uy /= ul;
        const dx = tx * sg, dy = ty * sg;
        const turn = Math.acos(clamp(dx * ux + dy * uy, -1, 1));
        const landward = (ux - dx) * -nx + (uy - dy) * -ny > 0;
        if (turn > 0.95 && landward) cands.push({ x, y, dx, dy, nx, ny, Q: Math.abs(Q) });
      }
    }
    cands.sort((a, b) => b.Q - a.Q);
    const minSep = 18 / km;
    for (const c of cands) {
      if (spits.length >= 8) break;
      if (spits.some((s) => hyp2(s.x - c.x, s.y - c.y) < minSep)) continue;
      const L = clamp((4 + 22 * c.Q) / km, 3, 70);
      let x = c.x, y = c.y, a = Math.atan2(c.dy, c.dx);
      const turnTo = Math.atan2(-c.ny, -c.nx);
      const pts = [[x, y]], cells = [];
      let barrier = false;
      for (let s = 0; s < L * 2; s++) {
        if (s > L * 1.6) { // recurved tip bends landward
          let da = turnTo - a; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
          a += clamp(da, -0.12, 0.12);
        }
        x += Math.cos(a) * 0.5; y += Math.sin(a) * 0.5;
        const xi = Math.round(x), yi = Math.round(y);
        if (xi < 2 || yi < 2 || xi >= GW - 2 || yi >= GH - 2) break;
        const j = yi * GW + xi;
        pts.push([x, y]);
        if (H[j] > 0) { if (s > 4) barrier = true; if (s > 4) break; else continue; }
        if (H[j] < -0.05) break; // deep water: the spit cannot advance
        cells.push(j);
      }
      if (cells.length < 3) continue;
      for (const j of cells) { H[j] = 0.0012; sand[j] = 1; }
      spits.push({ x: c.x, y: c.y, pts, barrier });
    }
    // lagoons: sea cells no longer connected to the open sea once barriers are in place
    const reach = new Uint8Array(N), qq = new Int32Array(N);
    let qh = 0, qt = 0;
    const sea = new Uint8Array(N);
    for (let i = 0; i < N; i++) sea[i] = H[i] <= 0 ? 1 : 0;
    const LD = Lab.distField(u8map(sea, (s) => 1 - s), GW, GH);
    for (let i = 0; i < N; i++) {
      const x = i % GW, y = (i / GW) | 0;
      if (sea[i] && (x === 0 || y === 0 || x === GW - 1 || y === GH - 1 || LD[i] > 12)) { reach[i] = 1; qq[qt++] = i; }
    }
    while (qh < qt) {
      const i = qq[qh++];
      for (let k = 0; k < 8; k++) { const j = i + NB8[k]; if (inb(i, j) && sea[j] && !reach[j]) { reach[j] = 1; qq[qt++] = j; } }
    }
    let nl = 0;
    for (let i = 0; i < N; i++) if (sea[i] && !reach[i]) { lagoon[i] = 1; nl++; }
    // tidal inlets: reopen one gap per closed barrier so the lagoon stays brackish
    for (const s of spits) if (s.barrier) {
      const [x, y] = s.pts[Math.max(0, s.pts.length - 4)], j = Math.round(y) * GW + Math.round(x);
      if (sand[j]) { H[j] = -0.004; sand[j] = 0; }
    }
    D.sand = sand; D.lagoon = lagoon;
  }

  // Catmull-Rom (centripetal-free, uniform) resampling of a polyline of cell centres
  function catmull(pts, sub) {
    const out = [], n = pts.length;
    if (n < 3) return pts.slice();
    for (let i = 0; i < n - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n - 1, i + 2)];
      for (let s = 0; s < sub; s++) {
        const t = s / sub, t2 = t * t, t3 = t2 * t;
        const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        const q = [f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])];
        for (let k = 2; k < p1.length; k++) q.push(p1[k] + (p2[k] - p1[k]) * t);
        out.push(q);
      }
    }
    out.push(pts[n - 1].slice());
    return out;
  }

  // sine-generated meanders (Langbein & Leopold 1966): channel heading θ(s) = ω sin(2πs/M) about the valley
  // axis, wavelength λ ≈ 11 W (Leopold & Wolman 1960), ω grows on gentle floodplains; tight bends are cut off
  // and left as ox-bow lakes beside the channel.
  function meander(D, river, rng, oxbows) {
    const { km } = D, kz = D.kz;
    const n = river.length;
    if (n < 6) return river;
    let len = 0;
    for (let i = 1; i < n; i++) len += hyp2(river[i][0] - river[i - 1][0], river[i][1] - river[i - 1][1]);
    const fpAt = (x, y) => smooth(0.012, 0.0035, samp(D.SL, GW, GH, x, y) * kz) * smooth(0.0004, 0.004, samp(D.H, GW, GH, x, y) + 0.004);
    const Wm = river[n - 1][2];
    let lam = (11 * Wm) / 1000 / km; // base cells
    if (lam < 0.02) return river;
    const ds0 = lam / 14;
    const ds = Math.max(ds0, len / 9000);
    if (ds > lam / 5) return river; // too long a river to resolve its meanders: keep the axis
    const nz = Lab.Noise((rng() * 1e9) | 0);
    const out = [[river[0][0], river[0][1], river[0][2], river[0][3], river[0][4] || 0]];
    let x = river[0][0], y = river[0][1], k = 0, s = 0, phase = rng() * 6.28, lastApex = 0;
    for (let guard = 0; guard < 200000 && k < n - 1; guard++) {
      // progress on the axis
      while (k < n - 1) {
        const ax = river[k + 1][0] - river[k][0], ay = river[k + 1][1] - river[k][1], al2 = ax * ax + ay * ay || 1e-9;
        const t = ((x - river[k][0]) * ax + (y - river[k][1]) * ay) / al2;
        if (t > 1) k++; else break;
      }
      if (k >= n - 1) break;
      const A = river[k], Bp = river[k + 1];
      let ax = Bp[0] - A[0], ay = Bp[1] - A[1];
      const al = hyp2(ax, ay) || 1e-9; ax /= al; ay /= al;
      const lamk = Math.max(lam * 0.3, (11 * A[2]) / 1000 / km);
      const fp = A[4] ? 0 : fpAt(x, y); // braided reaches do not meander
      const wraw = 1.9 * fp * (0.7 + 0.55 * nz.n2(s / (lamk * 3.5), 0.5));
      const omega = Math.min(wraw, 1.35);
      const M = lamk * (1 + 0.55 * omega);
      const arg = (2 * Math.PI * s) / M + phase;
      const e = (x - A[0]) * -ay + (y - A[1]) * ax; // lateral offset from the axis (left +)
      const steer = -clamp(e / (lamk * (A[4] ? 0.06 : 0.25 + 0.5 * omega) + 1e-6), -1.2, 1.2) * 0.55; // (braided: held on the plain axis)
      const head = Math.atan2(ay, ax) + omega * Math.sin(arg) + steer;
      x += Math.cos(head) * ds; y += Math.sin(head) * ds; s += ds;
      const fr = clamp(al > 0 ? ((x - A[0]) * ax + (y - A[1]) * ay) / al : 0, 0, 1);
      out.push([x, y, A[2] + (Bp[2] - A[2]) * fr, A[3], A[4] || 0]);
      // apex of a bend that "wanted" a cut-off → ox-bow lake just outside the bend
      const apexPhase = Math.abs(Math.cos(arg)) < 0.12 && s - lastApex > M * 0.4;
      if (apexPhase && wraw > 1.55 && rng() < 0.5 && oxbows.length < 160) {
        lastApex = s;
        const sgn = Math.sign(Math.sin(arg)) || 1;
        const ox = -ay * sgn, oy = ax * sgn; // outward side of the bend
        const R = M * 0.22, cx = x + ox * (R * 1.5), cy = y + oy * (R * 1.5);
        const a0 = Math.atan2(-oy, -ox), loop = [];
        for (let q = 0; q <= 18; q++) { const a = a0 + 0.55 + (q / 18) * (2 * Math.PI - 1.1); loop.push([cx + Math.cos(a) * R, cy + Math.sin(a) * R]); }
        oxbows.push({ pts: loop, w: A[2] * 0.9 });
      }
    }
    out.push(river[n - 1].slice());
    return out;
  }

  // River corridors from the channel geometry (real width W in metres): every land cell takes the nearest channel
  // point (8-neighbour relaxation of Euclidean distance to the source point), whose width sets the belt sizes:
  //   meander belt / floodplain  B = W·(2 + 13·f), f = flatness (0 on bedrock slopes, 1 below S ≈ 0.002)
  //   natural levee  0.6 W … 2.5 W (overbank sand drops where the flow leaves the channel; height ∝ log W)
  //   back swamp     beyond the levees on lowland floodplains (fines settle in ponded water)
  //   terraces       where the crust rises (U > 0) the river cut down in steps: older, higher floodplains remain as
  //                  1–2 benches beyond B (each step = uplift per aggradation–incision cycle)
  //   valley floor   a floodplain inside mountain terrain (bed above ≈ 160 m) — the flat bottom of a confined valley
  //   seepage        soil moisture source A(W) decaying over Ls = 0.6·(B + 4W): broad, strong supply along big rivers
  // Cells within the belt are aggraded / planed to the bed level (lateral erosion + overbank deposition) only
  // when they lie less than ≈ 50 m above it, so valley walls stay.
  const NBX = [-1, 0, 1, -1, 1, -1, 0, 1], NBY = [-1, -1, -1, 0, 0, 1, 1, 1];
  // Bake the finished channels into the base relief H: the bed is cut by d = 1.2·√W + 2 m along every river,
  // and a valley of half-width max(3 W, 0.6 cell) is lowered with it (stronger for big rivers); toward a sea mouth
  // the bed falls linearly to sea level over L_m = max(2 km, 12 W) so the terrain itself opens into the sea.
  // Land stays land on the base grid (≥ 2.4 m); the detail grid carves the last reach below sea level.
  function bakeRivers(D, rivers, land, lake) {
    const H = D.H, cellM = D.km * 1000, cut = new Float32Array(N), tgt = new Float32Array(N).fill(9);
    for (const r of rivers) {
      const ce = r.ce;
      for (let k = 0; k < r.length; k += 2) {
        const [x, y, W] = r[k];
        if (W < 8) continue;
        const dep = Math.min(60, 1.2 * Math.sqrt(W) + 2) / ZU, R = Math.max(0.6, (3 * W) / cellM), Rc = Math.ceil(R);
        const dl = ce ? ce[k] * cellM : 1e9, Lm = Math.max(3000, 20 * W);
        for (let yy = Math.max(0, Math.round(y) - Rc); yy <= Math.min(GH - 1, Math.round(y) + Rc); yy++)
          for (let xx = Math.max(0, Math.round(x) - Rc); xx <= Math.min(GW - 1, Math.round(x) + Rc); xx++) {
            const i = yy * GW + xx;
            if (!land[i] || lake[i]) continue;
            const d = hyp2(xx - x, yy - y);
            if (d > R) continue;
            const pr = 1 - (d / R) * (d / R), c = dep * pr * (0.5 + 0.5 * smooth(30, 400, W));
            if (c > cut[i]) cut[i] = c;
            if (dl < Lm) tgt[i] = Math.min(tgt[i], 0.0006 + 0.004 * (dl / Lm) * pr + (1 - pr) * 0.002);
          }
      }
    }
    for (let i = 0; i < N; i++) {
      if (!cut[i]) continue;
      let h = Math.max(H[i] - cut[i], Math.min(H[i], 0.0006));
      if (tgt[i] < 9) h = Math.min(h, Math.max(tgt[i], 0.0006));
      H[i] = h;
    }
  }
  function riverCorridors(D, rivers, land, lake) {
    const { H, km } = D, cellM = km * 1000;
    const sx = new Float32Array(N).fill(-1e9), sy = new Float32Array(N), sW = new Float32Array(N), sZ = new Float32Array(N), sB = new Float32Array(N), sStep = new Float32Array(N), sLim = new Float32Array(N);
    const dist = new Float64Array(N).fill(1e9), q = new Int32Array(N * 4);
    let qh = 0, qt = 0;
    const Sr = D.SL;
    for (const r of rivers) {
      for (let k = 0; k < r.length; k += 2) {
        const [x, y, W] = r[k];
        if (W < 6) continue;
        const xi = Math.round(x), yi = Math.round(y);
        if (xi < 1 || yi < 1 || xi >= GW - 1 || yi >= GH - 1) continue;
        const i = yi * GW + xi;
        if (!land[i] || lake[i]) continue;
        const sl = Sr[i] * D.kz, f = smooth(0.02, 0.002, sl);
        // corridor (floodplain / valley floor) width, widened in v10; V3.3.5: sub-linear beyond W = 600 m so the
        // km-wide continental trunks get 20–50 km floodplains (not 100 km)
        const B = W * (3 + 22 * f) * Math.min(1, Math.sqrt(600 / W));
        const up = Math.max(0, D.Ut[i]);
        // terrace step: tectonic uplift per aggradation–incision cycle, or (inland reaches above ≈ 60 m) the climatic
        // cycles of glacial aggradation and interglacial down-cutting (≈ 6–10 m per cycle)
        const step = up > 60 ? clamp((up / ZU) * 0.02, 0.0015, 0.006) : H[i] > 0.015 && f < 0.9 ? 0.0018 + 0.0008 * smooth(0.015, 0.08, H[i]) : 0;
        const lim = Math.max(Math.max(B, cellM * 1.1) * (step ? 2.3 : 1.15), 0.8 * (B + 4 * W) * 2.2, 300);
        if (dist[i] === 0 && sW[i] >= W) continue;
        dist[i] = 0; sx[i] = x; sy[i] = y; sW[i] = W; sZ[i] = H[i]; sB[i] = B; sStep[i] = step; sLim[i] = lim;
        q[qt++ % q.length] = i;
      }
    }
    // relaxation (each cell inherits its neighbour's source if that source is nearer); bounded by the source's reach
    while (qh < qt) {
      const i = q[qh++ % q.length];
      const x = i % GW, y = (i / GW) | 0;
      for (let k = 0; k < 8; k++) {
        const xx = x + NBX[k], yy = y + NBY[k];
        if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue;
        const j = yy * GW + xx;
        if (!land[j] || lake[j]) continue;
        const d = hyp2(xx - sx[i], yy - sy[i]) * cellM;
        if (d >= dist[j] - 0.5 || d > sLim[i]) continue; // (0.5 m tolerance → terminates)
        dist[j] = d; sx[j] = sx[i]; sy[j] = sy[i]; sW[j] = sW[i]; sZ[j] = sZ[i]; sB[j] = sB[i]; sStep[j] = sStep[i]; sLim[j] = sLim[i];
        if (qt - qh < q.length - 1) q[qt++ % q.length] = j;
      }
    }
    const fp = new Uint8Array(N), levee = new Float32Array(N), seep = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      if (dist[i] > 1e8) continue;
      const d = dist[i], W = sW[i], B = sB[i], z0 = sZ[i], st = sStep[i], Bt = Math.max(B, cellM * 1.1);
      // soil-moisture supply grows with the channel size (log W) and reaches farther along big rivers
      const A = 220 + 380 * clamp(Math.log10(W) / 3, 0, 1), Ls = 0.8 * (B + 4 * W);
      seep[i] = A * Math.exp(-d / Math.max(Ls, 150));
      if (d < B && H[i] - z0 < 0.012 + 0.012 * smooth(80, 600, W)) { // (big rivers flatten higher ground)
        const t = z0 + 0.00025 + 0.0003 * (d / Math.max(B, 1)); // gentle cross-slope of the plain
        H[i] = d < W * 0.5 ? Math.min(H[i], z0) : t;
        fp[i] = z0 > 0.04 ? 1 : 2; // 1 = valley-floor plain, 2 = floodplain
        if (fp[i] === 2 && d > 2.5 * W && d > cellM * 0.7) { fp[i] = 4; H[i] -= 0.00025; } // back swamp
        const lvH = 0.0003 + 0.00025 * Math.log10(Math.max(10, W)); // levee crest ≈ 1–4 m
        const lv = Math.exp(-(((d - 1.4 * W) / Math.max(1.1 * W, 1)) ** 2));
        if (d > 0.5 * W) H[i] += lv * lvH;
        // coverage of the levee belt (≈ 2 W each bank) within the cell, so it also exists where W ≪ cell size
        if (W >= 15 && fp[i] >= 2) levee[i] = Math.max(levee[i], d < cellM * 0.75 ? clamp((4 * W) / cellM, 0.3, 1) : lv);
      } else if (st > 0 && d < Bt * 2.3) {
        const k = d < Bt * 1.6 ? 1 : 2, lvl = z0 + k * st;
        if (H[i] > z0 + st * 0.4 && H[i] < lvl + st * 2.5) { H[i] = lvl + 0.0002 * (d / Bt); fp[i] = 3; } // terrace bench
      }
    }
    D.fp = fp; D.levee = blur(levee, GW, GH, 2, 1); D.seep = seep;
  }

  // Braided reaches — cellular model of Murray & Paola (1994), run only on reaches that qualify: discharge ≥ ~20 m³/s,
  // gentle to moderate slope (S ≤ 0.012), on an alluvial fan or valley-floor / flood plain, and above the
  // braiding threshold of Leopold & Wolman (1957), S ≥ 0.012·Q^−0.44 (here ≥ 0.55 of it). Each reach gets a local
  // grid laid along the channel (28 cells across a braid plain of 5–10 W, ≤ 150 rows). Water is routed row by row
  // to the three downstream neighbours in proportion to S^0.5; sediment flux Qs = K·(Q·S + C·S)^1.5 per link;
  // the divergence of Qs raises or lowers the bed (Exner), plus a weak lateral (bank) diffusion. Where flow
  // concentrates the bed is scoured, where it spreads it aggrades into bars → threads split and rejoin around
  // mid-channel bars. ~40 iterations; scratch arrays are shared between reaches.
  function markBraids(D, axes, acc) {
    // Leopold–Wolman / Parker braiding index on the smooth axis; short gaps (< 30 W) between braided runs are
    // bridged and only reaches ≥ 120 W long are kept (an isolated short braid inside a meandering river is not
    // a stable channel pattern)
    const kmU = D.km * 1000;
    for (const r of axes) {
      const n = r.length, ok = new Uint8Array(n), s = new Float32Array(n);
      for (let k = 0; k < n; k++) {
        const [x, y, W] = r[k];
        if (k) s[k] = s[k - 1] + hyp2(x - r[k - 1][0], y - r[k - 1][1]) * kmU;
        r[k][4] = 0;
        const xi = clamp(Math.round(x), 0, GW - 1), yi = clamp(Math.round(y), 0, GH - 1), i = yi * GW + xi;
        if (W < 30 || D.H[i] <= 0.002 || D.Dsea[i] <= 3) continue;
        const S = D.SL[i] * D.kz, Q = Math.max(1, acc[i]);
        const bi = S / (0.012 * Math.pow(Q, -0.44));
        ok[k] = S >= 0.0008 && S <= 0.012 && bi >= 0.8 && ((D.fan && D.fan[i] > 2e-4) || D.H[i] < 0.15) ? 1 : 0;
      }
      // bridge short gaps
      let last = -1;
      for (let k = 0; k < n; k++) {
        if (!ok[k]) continue;
        if (last >= 0 && k - last > 1 && s[k] - s[last] < 30 * r[k][2]) for (let q = last + 1; q < k; q++) ok[q] = 1;
        last = k;
      }
      let run = -1;
      for (let k = 0; k <= n; k++) {
        const o = k < n && ok[k];
        if (o && run < 0) run = k;
        if (!o && run >= 0) {
          if (s[k - 1] - s[run] >= 120 * r[k - 1][2]) for (let q = run; q < k; q++) r[q][4] = 1;
          run = -1;
        }
      }
    }
  }
  function braidPlains(D, rivers) {
    const { km } = D, kmU = km * 1000, out = [];
    const cand = [];
    const NX = 28, NYM = 360, T = 48;
    let budget = 1400; // total rows over all reaches (cost ∝ rows × T)
    for (let ri = 0; ri < rivers.length; ri++) {
      const r = rivers[ri];
      let run = -1;
      for (let k = 0; k <= r.length; k++) {
        const ok = k < r.length && r[k][4] > 0.5;
        if (ok && run < 0) run = k;
        if (!ok && run >= 0) {
          if (k - run > 4) { let L = 0; for (let q = run + 1; q < k; q++) L += hyp2(r[q][0] - r[q - 1][0], r[q][1] - r[q - 1][1]); cand.push({ ri, a: run, b: k - 1, W: r[k - 1][2], L }); }
          run = -1;
        }
      }
    }
    cand.sort((p, q) => q.W - p.W);
    const rng = Lab.RNG(D.seed ^ 0xb4a1d);
    const h = new Float32Array(NX * NYM), Qw = new Float32Array(NX * NYM), dh = new Float32Array(NX * NYM);
    for (const cd of cand) {
      if (budget < 40) break;
      const r = rivers[cd.ri], W = cd.W;
      const S0 = clamp(D.SL[clamp(Math.round(r[cd.a][1]), 0, GH - 1) * GW + clamp(Math.round(r[cd.a][0]), 0, GW - 1)] * D.kz, 2e-4, 0.012);
      const Bw = Math.min(20000, W * clamp(5 + 400 * S0, 5, 10)); // braid-plain width (m; V3.3.5: ≤ 20 km)
      const c = Bw / NX; // local cell (m)
      // resample the reach axis every c metres (≤ NYM rows)
      const ax = [], ay = [];
      let k = cd.a, t = 0, carry = 0;
      ax.push(r[k][0]); ay.push(r[k][1]);
      const stepU = (2 * c) / kmU; // cells elongated 2:1 along the flow
      while (k < cd.b && ax.length < Math.min(NYM, budget)) {
        const sx = r[k + 1][0] - r[k][0], sy = r[k + 1][1] - r[k][1], sl = hyp2(sx, sy);
        if (sl < 1e-9) { k++; t = 0; continue; }
        const need = stepU - carry;
        if ((1 - t) * sl >= need) { t += need / sl; carry = 0; ax.push(r[k][0] + sx * t); ay.push(r[k][1] + sy * t); }
        else { carry += (1 - t) * sl; k++; t = 0; }
      }
      const NY = ax.length;
      if (NY < 20) continue;
      budget -= NY;
      // smoothed normals of the axis
      const nxA = new Float32Array(NY), nyA = new Float32Array(NY);
      for (let y = 0; y < NY; y++) {
        const y0 = Math.max(0, y - 3), y1 = Math.min(NY - 1, y + 3);
        const tx = ax[y1] - ax[y0], ty = ay[y1] - ay[y0], tl = hyp2(tx, ty) || 1;
        nxA[y] = -ty / tl; nyA[y] = tx / tl;
      }
      // initial bed (in units of the valley drop per row): down-valley slope, weak confinement toward the plain
      // edges, random roughness of a few tenths of a row-drop
      for (let y = 0; y < NY; y++)
        for (let x = 0; x < NX; x++) {
          const e = (x - (NX - 1) / 2) / (NX / 2);
          h[y * NX + x] = 0.3 * (NY - y) + 0.6 * e * e * e * e + (rng() - 0.5);
        }
      const K = 3, Cs = 0.05;
      // one routing pass (rows top → bottom); with sed, Exner bed change from the flux divergence
      const route = (sed, inflow) => {
        Qw.fill(0, 0, NX * NY); dh.fill(0, 0, NX * NY);
        for (let x = 0; x < NX; x++) Qw[x] = inflow[x];
        for (let y = 0; y < NY - 1; y++) {
          const row = y * NX;
          for (let x = 0; x < NX; x++) {
            const i = row + x, q = Qw[i];
            if (q < 1e-7) continue;
            const hi = h[i], j = i + NX;
            const sl = x > 0 ? (hi - h[j - 1]) * 0.7071 : 0, sc = hi - h[j], sr = x < NX - 1 ? (hi - h[j + 1]) * 0.7071 : 0;
            const wl = sl > 0 ? Math.sqrt(sl) : 0, wc = sc > 0 ? Math.sqrt(sc) : 0, wr = sr > 0 ? Math.sqrt(sr) : 0, sw = wl + wc + wr;
            if (sw <= 0) { Qw[j] += q; continue; }
            const ql = (q * wl) / sw, qc = (q * wc) / sw, qr = (q * wr) / sw;
            Qw[j - (x > 0 ? 1 : 0)] += x > 0 ? ql : 0; Qw[j] += qc; if (x < NX - 1) Qw[j + 1] += qr;
            if (!sed) continue;
            // Murray & Paola rule: Qs = K (Q·S + C·S)^m, m = 2.5 (strongly non-linear → flow splitting deposits)
            let t;
            if (ql > 0) { t = Math.max(0, (ql + Cs) * sl); t = K * t * t * Math.sqrt(t); dh[i] -= t; dh[j - 1] += t; }
            if (qc > 0) { t = Math.max(0, (qc + Cs) * sc); t = K * t * t * Math.sqrt(t); dh[i] -= t; dh[j] += t; }
            if (qr > 0) { t = Math.max(0, (qr + Cs) * sr); t = K * t * t * Math.sqrt(t); dh[i] -= t; dh[j + 1] += t; }
          }
        }
      };
      const inflow = new Float32Array(NX);
      const setInflow = () => {
        // the reach is fed across the middle third of the plain with fluctuating shares (unsteady supply)
        inflow.fill(0);
        let tot = 0;
        for (let x = (NX / 3) | 0; x < ((2 * NX) / 3) | 0; x++) { inflow[x] = 0.3 + rng(); tot += inflow[x]; }
        for (let x = 0; x < NX; x++) inflow[x] /= tot;
      };
      for (let it = 0; it < T; it++) {
        setInflow();
        route(true, inflow);
        for (let x = 0; x < NX; x++) { dh[x] = 0; dh[(NY - 1) * NX + x] = 0; } // graded in- and outflow rows
        for (let i = NX; i < (NY - 1) * NX; i++) h[i] += dh[i];
      }
      setInflow();
      route(false, inflow);
      // channels: discharge averaged along the flow (±3 rows, ±1 column) → 2 = main threads (≥ 15 %),
      // 1 = secondary anabranches (≥ 7 %); the dry cells of the plain between them are bars
      const wet = new Uint8Array(NX * NY);
      let threads = 0;
      for (let y = 0; y < NY; y++) {
        let inRun = false;
        for (let x = 0; x < NX; x++) {
          let sm = 0, cw = 0;
          for (let d = -3; d <= 3; d++) {
            const yy = y + d;
            if (yy < 0 || yy >= NY) continue;
            for (let e = -1; e <= 1; e++) { const xx = x + e; if (xx < 0 || xx >= NX) continue; const w8 = e ? 0.5 : 1; sm += Qw[yy * NX + xx] * w8; cw += w8; }
          }
          const v = (sm / cw) * 2; // (normalised to the 1-cell share of the ±1 column window)
          const lv = v >= 0.15 ? 2 : v >= 0.07 ? 1 : 0;
          wet[y * NX + x] = lv;
          if (lv === 2 && !inRun) threads++;
          inRun = lv === 2;
        }
      }
      for (let q = cd.a; q <= Math.min(k, cd.b); q++) r[q][4] = 2 + out.length; // points drawn by this braid plain
      out.push({ ax: Float32Array.from(ax), ay: Float32Array.from(ay), nx: nxA, ny: nyA, NX, NY, c: c / kmU, Bw: Bw / kmU, W, wet, threads: threads / NY });
    }
    for (const r of rivers) for (const p of r) if (p[4] === 1) p[4] = 0; // flagged but not simulated: ordinary channel
    return out;
  }

  // Delta networks — reduced-complexity DeltaRCM (Liang, Voller & Paola 2015) on a local grid at each main mouth
  // (order ≥ 3, W ≥ 30 m, not wave-dominated; at most 5). Grid 48 × 48 cells covering ≈ 2.6× the delta radius,
  // axis = river direction, shoreline at row 10. Bed η from the base relief (m), inlet channel h0 deep.
  // Per iteration: water parcels walk from the inlet to neighbouring wet cells with probability
  // ∝ depth · max(0, d̂·F) / distance, F = 0.25·seaward + 0.75·previous step (inertia), sideways steps kept at a small weight; their visits give the unit
  // discharge. Sediment parcels walk the same way and deposit where the flow velocity (≈ discharge / depth) falls
  // below the deposition threshold (mouth bars, levees, lobes) and erode where it exceeds the erosion
  // threshold. Bars that reach the surface block the water, which splits around them → bifurcating distributaries
  // and bird-foot / fan lobes. The final water pass records parcel transitions; links used by ≥ 4 % of the parcels
  // form the distributary network (width ∝ √share). New land also raises the base relief where it covers a cell.
  function deltaRCM(D, rivers) {
    const { km } = D, kmU = km * 1000, H = D.H, out = [];
    const NG = 48, IV0 = 10, T = 18, NP = 56;
    const rng = Lab.RNG(D.seed ^ 0xde17c);
    const cands = [];
    for (const r of rivers) {
      const n = r.length, e = r[n - 1];
      if (n < 8 || e[3] < 3 || e[2] < 30) continue;
      const xi = Math.round(e[0]), yi = Math.round(e[1]);
      if (xi < 3 || yi < 3 || xi >= GW - 3 || yi >= GH - 3 || H[yi * GW + xi] > 0) continue;
      cands.push(r);
    }
    cands.sort((a, b) => b[b.length - 1][2] - a[a.length - 1][2]);
    const eta = new Float32Array(NG * NG), qw = new Float32Array(NG * NG), base = new Float32Array(NG * NG);
    const used = [];
    for (const r of cands) {
      if (out.length >= 5) break;
      const n = r.length, e = r[n - 1], W = e[2];
      // shoreline crossing on the base relief
      let k = n - 1;
      while (k > 0 && samp(H, GW, GH, r[k][0], r[k][1]) <= 0) k--;
      if (k <= 2 || k >= n - 1) continue; // (the channel must actually cross the shoreline)
      let lo = 0, hi = 1;
      const A = r[k], B = r[k + 1];
      for (let q = 0; q < 8; q++) { const m = (lo + hi) / 2; if (samp(H, GW, GH, A[0] + (B[0] - A[0]) * m, A[1] + (B[1] - A[1]) * m) > 0) lo = m; else hi = m; }
      const mx = A[0] + (B[0] - A[0]) * lo, my = A[1] + (B[1] - A[1]) * lo;
      if (used.some(([ux, uy]) => hyp2(ux - mx, uy - my) < 6)) continue;
      const P = r[Math.max(0, k - 6)];
      let dx = mx - P[0], dy = my - P[1];
      const dl = hyp2(dx, dy) || 1; dx /= dl; dy /= dl;
      const xi = clamp(Math.round(mx), 0, GW - 1), yi = clamp(Math.round(my), 0, GH - 1);
      let ex = 0, sed = 0;
      for (let oy = -2; oy <= 2; oy++) for (let ox = -2; ox <= 2; ox++) { const j = clamp(yi + oy, 0, GH - 1) * GW + clamp(xi + ox, 0, GW - 1); ex = Math.max(ex, D.expo[j] || 0); sed = Math.max(sed, D.mouthSed[j]); }
      if (ex > 0.6) continue; // wave-dominated: no delta (an estuary or a cuspate mouth instead)
      // V3.3.5 (SPEC 5.7): a km-wide trunk with a small sediment yield at the mouth is tide-dominated — it keeps a
      // Savenije funnel estuary (Río de la Plata / Amazon type) instead of building a delta
      if (W >= 800 && sed < 0.015) continue;
      const rd = Math.min(40000, 70 * W * (1 - 0.65 * ex) * (0.6 + 0.4 * smooth(0, 0.04, sed)));
      const c = Math.max(2.6 * rd, 30 * W) / NG, cu = c / kmU; // local cell (m, base units)
      used.push([mx, my]);
      const px = -dy, py = dx;
      const toB = (iu, iv) => [mx + dx * (iv - IV0) * cu + px * (iu - NG / 2) * cu, my + dy * (iv - IV0) * cu + py * (iu - NG / 2) * cu];
      const h0 = clamp(0.6 * Math.pow(W, 0.45), 2, 15), hw = Math.max(1, Math.round((0.5 * W) / c));
      for (let iv = 0; iv < NG; iv++)
        for (let iu = 0; iu < NG; iu++) {
          const [bx, by] = toB(iu, iv), j = iv * NG + iu;
          let z = samp(H, GW, GH, bx, by) * ZU;
          if (z < 0) z = Math.max(z, -80);
          if (iv <= IV0 + 1 && Math.abs(iu - NG / 2) <= hw) z = Math.min(z, -h0); // inlet channel
          eta[j] = z; base[j] = z;
        }
      const depth = (j) => Math.max(0, -eta[j]);
      const NB = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
      const wts = new Float32Array(8);
      // one parcel walk: visit(j, from) per step; returns at the domain edge / open deep water
      const walk = (visit, gamma) => {
        let iu = NG / 2 + Math.round((rng() * 2 - 1) * hw), iv = IV0 - 1, fx = 0, fy = 1;
        for (let st = 0; st < NG * 2; st++) {
          const j = iv * NG + iu;
          let sw = 0;
          for (let q = 0; q < 8; q++) {
            const uu = iu + NB[q][0], vv = iv + NB[q][1];
            wts[q] = 0;
            if (uu < 0 || vv < 0 || uu >= NG || vv >= NG) continue;
            const dpt = depth(vv * NG + uu);
            if (dpt < 0.1) continue;
            const dd = q < 4 ? 1 : 1.4142, ux = NB[q][0] / dd, uy = NB[q][1] / dd;
            const Fx = (1 - gamma) * fx, Fy = gamma + (1 - gamma) * fy, Fl = hyp2(Fx, Fy) || 1;
            const cosv = (ux * Fx + uy * Fy) / Fl;
            if (cosv < -0.2) continue; // no backward steps; sideways ones keep a small weight (lateral spreading)
            wts[q] = (dpt * (Math.max(0, cosv) + 0.12)) / dd; sw += wts[q];
          }
          if (sw <= 0) return;
          let t = rng() * sw, q = 0;
          for (; q < 7; q++) { t -= wts[q]; if (t <= 0) break; }
          const nu = iu + NB[q][0], nv = iv + NB[q][1], j2 = nv * NG + nu;
          if (visit(j, j2) === false) return;
          const dd = q < 4 ? 1 : 1.4142;
          fx = NB[q][0] / dd; fy = NB[q][1] / dd;
          iu = nu; iv = nv;
          if (iu <= 0 || iv >= NG - 1 || iu >= NG - 1 || eta[j2] < -3.5 * h0 - 20) return;
        }
      };
      const Uin = 1 / ((2 * hw + 1) * (h0 + 0.5));
      // sediment volume per iteration: the delta fills ≈ half a disc of radius rd to the shelf depth around it
      let shelf = 0, ns = 0;
      for (let j = 0; j < NG * NG; j++) if (eta[j] < 0) { shelf += Math.min(-eta[j], 40); ns++; }
      shelf = ns ? shelf / ns : 10;
      const Vit = (0.5 * Math.PI * rd * rd * (shelf + 0.8)) / T / (c * c); // in cell-area · m
      for (let it = 0; it < T; it++) {
        qw.fill(0);
        for (let p = 0; p < NP; p++) walk((j, j2) => { qw[j2] += 1 / NP; }, 0.25);
        const vp = Vit / NP;
        for (let p = 0; p < NP; p++) {
          // sand (60 %) settles where the jet slows; mud (40 %) only in slack water but over the whole lobe
          const mud = p % 5 < 2;
          let load = vp;
          walk((j, j2) => {
            const dpt = depth(j2), U = qw[j2] / (dpt + 0.5);
            if (mud ? U < 0.15 * Uin : U < 0.5 * Uin) { const dep = Math.min(load * (mud ? 0.2 : 0.35), dpt + 0.8); eta[j2] += dep; load -= dep; }
            else if (!mud && U > 1.6 * Uin && j2 > (IV0 + 1) * NG) { const er = Math.min(0.15 * vp, 0.5); eta[j2] -= er; load += er; }
            return load > vp * 0.02;
          }, 0.25);
        }
        for (let j = 0; j < NG * NG; j++) if (eta[j] > 0.8) eta[j] = 0.8;
      }
      // final water pass → transitions (distributary links)
      const links = new Map();
      qw.fill(0);
      const NF = 180;
      for (let p = 0; p < NF; p++) walk((j, j2) => { qw[j2] += 1 / NF; const key = j * 4096 + j2; links.set(key, (links.get(key) || 0) + 1); }, 0.25);
      const L = [];
      for (const [key, cnt] of links) if (cnt >= NF * 0.04) { const j = Math.floor(key / 4096), j2 = key % 4096; L.push(j % NG, (j / NG) | 0, j2 % NG, (j2 / NG) | 0, cnt / NF); }
      // land / bars of the delta (cells, local), and feedback to the base relief
      const land = new Uint8Array(NG * NG);
      const cov = new Map();
      for (let j = 0; j < NG * NG; j++) {
        const iv = (j / NG) | 0;
        land[j] = eta[j] > 0 && base[j] <= 0 ? 2 : eta[j] <= 0 && eta[j] > -1.2 && eta[j] > base[j] + 0.3 ? 1 : 0; // 2 = new land, 1 = bar
        const [bx, by] = toB(j % NG, iv), bi = clamp(Math.round(by), 0, GH - 1) * GW + clamp(Math.round(bx), 0, GW - 1);
        const cv = cov.get(bi) || [0, 0];
        cv[0]++; if (land[j] === 2 && base[j] <= 0) cv[1]++;
        cov.set(bi, cv);
      }
      for (const [bi, [a, b2]] of cov) if (b2 / a > 0.5 && H[bi] <= 0) { H[bi] = 0.0008; D.delta[bi] = 1; }
      out.push({ mx, my, dx, dy, cu, NG, IV0, W, land, eta: Float32Array.from(eta), links: Float32Array.from(L), h0 });
    }
    return out;
  }

  // Delta plains: at the mouth of every large river (order ≥ 3, W ≥ 30 m) the low ground (< 24 m) within a radius
  // that grows with the channel size and the sediment load — and shrinks on wave-exposed coasts, where longshore drift
  // removes the load — is a delta plain built of distributary deposits (lowered to ≤ 12 m, flat, wet).
  function deltaPlains(D, rivers, land, lake) {
    const { H, km } = D, cellM = km * 1000, delta = D.delta;
    for (const r of rivers) {
      const e = r[r.length - 1], W = e[2], o = e[3];
      if (o < 3 || W < 30) continue;
      const xi = Math.round(e[0]), yi = Math.round(e[1]);
      if (xi < 3 || yi < 3 || xi >= GW - 3 || yi >= GH - 3) continue;
      let sea = false, sed = 0, ex = 0;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const j = (yi + dy) * GW + xi + dx;
          if (!land[j] && !lake[j]) { sea = true; ex = Math.max(ex, D.expo[j] || 0); }
          sed = Math.max(sed, D.mouthSed[j]);
        }
      if (!sea) continue;
      const rd = Math.min(40000, 70 * W * (1 - 0.65 * clamp(ex, 0, 1)) * (0.6 + 0.4 * smooth(0, 0.04, sed))); // m
      const rc = rd / cellM;
      if (rc < 0.6) continue;
      const R = Math.ceil(rc) + 1;
      for (let dy = -R; dy <= R; dy++)
        for (let dx = -R; dx <= R; dx++) {
          const x = xi + dx, y = yi + dy;
          if (x < 0 || y < 0 || x >= GW || y >= GH) continue;
          const j = y * GW + x, d = hyp2(dx, dy);
          if (!land[j] || lake[j] || H[j] > 0.006 || d > Math.max(rc, 0.75)) continue;
          delta[j] = 1;
          H[j] = Math.min(H[j], 0.0008 + 0.0022 * (d / Math.max(rc, 1)));
        }
    }
  }

  // Coastal dunes: sand from the beach blown inland by onshore wind (exposure) builds a dune ridge a few hundred
  // metres to ~3 km wide; the low ground right behind it is ponded (back-dune swamp, lagoon margins).
  function coastalDunes(D, land, lake) {
    const { H, km } = D, cellM = km * 1000;
    const beach = D.beach, sea = new Uint8Array(N);
    for (let i = 0; i < N; i++) sea[i] = !land[i] && !lake[i] ? 1 : 0;
    const Ds = Lab.distField(sea, GW, GH);
    const bs = blur(beach, GW, GH, clamp(Math.round(1.5 / km), 1, 6), 1), ex = D.expo;
    const dune = new Float32Array(N), back = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      if (!land[i] || lake[i] || D.cliff[i] > 0.3 || bs[i] < 0.05) continue;
      const wd = (500 + 2600 * smooth(0.1, 0.5, ex[i])) * clamp(bs[i] * 2.5, 0, 1); // dune belt width (m)
      const d = (Ds[i] - 0.5) * cellM; // distance of the cell centre from the shoreline
      if (H[i] >= 0.03) continue;
      if (d < Math.max(wd, cellM * 0.5)) {
        // belt narrower than a cell → partial coverage of the coastal cell
        const v = wd >= cellM ? smooth(0, 0.3 * wd, d + 0.15 * wd) * smooth(wd, 0.6 * wd, d) : clamp(wd / cellM, 0.15, 1);
        dune[i] = v; H[i] += 0.0025 * v;
      } else if (d < wd + Math.max(1800, cellM) && H[i] < 0.007) back[i] = 1;
    }
    D.dune = blur(dune, GW, GH, 1, 1); D.backDune = back;
  }
  function hydrology(D) {
    const { H, rng, km } = D, area = km * km;
    // runoff Q = P − AET (Turc–Pike), AET = P / √(1 + (P/PET)²)
    const Q = new Float32Array(N), PET = new Float32Array(N), wq = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      let pet = 0;
      for (let m = 0; m < MONTHS; m++) pet += petM(D.Ts[m][i]);
      PET[i] = pet;
      const P = D.Pann[i];
      Q[i] = pet < 1 ? P : P - P / Math.sqrt(1 + (P / pet) * (P / pet));
      wq[i] = clamp(Q[i] / 600, 0.15, 2); // runoff-weighted contributing cells (effective drainage area)
    }
    D.PET = PET; D.Q = Q;
    const R0 = fluvial(D, wq);
    gradients(D);
    drownValleys(D);
    waveExposure(D);
    buildDeltas(D, R0.rec);
    seaCliffs(D);
    spitsAndLagoons(D);
    gradients(D);
    // ---- final routing on the finished relief
    const land0 = new Uint8Array(N);
    for (let i = 0; i < N; i++) land0[i] = H[i] > 0 ? 1 : 0;
    const F = pfFill(H, GW, GH, outletsOf(H), 1e-6);
    const lake = new Uint8Array(N), zl = new Float32Array(N); // zl: lake water surface (spill level), H units
    // V3.3 lake slots (SPEC 5.8): 1 = general lakes (≤ 8, area ≤ 8 % / 6 % of the land, depth ≤ 150 m),
    // 2 = glacial kettle lakes inside the kettle-field domain (≤ 80, 1–14 cells, deeper than 8 m),
    // 3 = special structural lakes — impact-crater ring trough, rift lake chains and (V3.3.4) the landslide-dammed lake (≤ 6, depth ≤ 450 m);
    // V3.3.4: maar craters are filled through slot 2
    const slot = new Uint8Array(N), capD = new Float32Array(N);
    {
      const kz = D.featGlacDep, lm = D.featLandmark, rf = D.featRift;
      // V3.3.4: maar craters join slot 2 (small deep lakes), the landslide-dammed basin joins the special slot 3
      const mr = D.featMaar, fc = D.featCollapse;
      const isK = (i) => (!!kz && kz[i] === 3) || (!!mr && mr[i] > 0), isS = (i) => (!!lm && lm[i] === 1) || (!!rf && rf[i] > 0) || (!!fc && fc[i] === 2);
      const cand = new Uint8Array(N);
      let landN = 0;
      for (let i = 0; i < N; i++) {
        if (!land0[i]) continue;
        landN++;
        const dF = F[i] - H[i];
        if (dF > 0.008 || ((isK(i) || (!!fc && fc[i] === 2)) && dF > 0.002)) cand[i] = 1;
      }
      const seen = new Uint8Array(N), comps = [], basins = [];
      D._basins = basins;
      const minC = clamp(Math.round(1.5 / area), 6, 40);
      for (let i = 0; i < N; i++) {
        if (!cand[i] || seen[i]) continue;
        const comp = [i];
        seen[i] = 1;
        for (let h = 0; h < comp.length; h++)
          for (const o of NB8) { const j = comp[h] + o; if (inb(comp[h], j) && cand[j] && !seen[j]) { seen[j] = 1; comp.push(j); } }
        let nk = 0, ns = 0, nd = 0;
        for (const j of comp) { if (isK(j)) nk++; if (isS(j)) ns++; if (fc && fc[j] === 2) nd++; }
        comp.slot = ns >= Math.max(3, 0.5 * comp.length) || nd >= 0.5 * comp.length ? 3 : nk >= 0.6 * comp.length ? 2 : 1; // (a dammed lake may be 1–2 cells)
        if (comp.slot === 1 && comp.length < minC) { basins.push({ comp, keep: 0 }); continue; }
        comps.push(comp);
      }
      comps.sort((a, b) => b.length - a.length);
      const big = D.type === 'continent' || D.type === 'coast';
      const maxCells = Math.max(minC, Math.round((big ? 0.08 : 0.06) * landN));
      const take = { 1: 8, 2: 80, 3: 6 }, used = { 1: 0, 2: 0, 3: 0 };
      for (const comp of comps) {
        const sl = comp.slot;
        if (used[sl] >= take[sl]) { basins.push({ comp, keep: 0 }); continue; }
        used[sl]++;
        let p = 0, e = 0;
        for (const j of comp) { p += D.Pann[j]; e += PET[j]; }
        const ai = p / Math.max(1, e), salt = ai < 0.3; // endorheic & arid → salt pan
        // water balance of a closed basin: the lake grows only until evaporation from its surface balances the
        // inflow, so in dry climates it covers just the lowest part of the depression (the rest is a dry flat)
        let keep = Math.max(sl === 1 ? minC : 1, Math.round(comp.length * clamp(1.3 * ai - 0.15, 0.08, 1)));
        // size caps: a general lake larger than its area cap stands at a lower level, as if its outlet had cut down
        // (the drowned rest of the depression becomes a dry basin floor); a kettle lake fills at most 14 cells
        if (sl !== 2) keep = Math.min(keep, maxCells);
        if (sl === 2) keep = Math.min(keep, 14);
        if (keep < comp.length) comp.sort((a, b) => H[a] - H[b]);
        // water surface z_lake: the spill point (Priority-Flood level F of the depression) for an overflowing lake;
        // a lake that fills only part of its depression stands at the level of its highest wet cell
        let zs = 0;
        if (keep >= comp.length) { for (const j of comp) zs = Math.max(zs, F[j]); }
        else for (let k = 0; k < keep; k++) zs = Math.max(zs, H[comp[k]] + 0.0008);
        const cap = sl === 3 ? 0.1125 : 0.0375; // 450 m / 150 m
        for (let k = 0; k < Math.min(keep, comp.length); k++) { const j = comp[k]; lake[j] = salt ? 2 : 1; zl[j] = zs; slot[j] = sl; capD[j] = cap; }
        basins.push({ comp, keep });
      }
    }
    for (let i = 0; i < N; i++) if (D.lagoon[i]) lake[i] = 3;
    const Dn = dinf(F, GW, GH, (i) => land0[i] === 1);
    const { rec } = dinfMain(Dn, GW, N);
    const ord = F.order;
    const A = new Float32Array(N), acc = new Float32Array(N), QS = 1e3 / 3.156e7;
    for (let q = ord.length - 1; q >= 0; q--) {
      const i = ord[q];
      if (!land0[i]) continue;
      A[i] += area; acc[i] += Q[i] * QS * area * 1e6 / 1e6; // m³/s from Q (mm/yr) over area km²
      const a = Dn.r1[i], b = Dn.r2[i], f = Dn.w1[i];
      if (a >= 0 && land0[a]) { A[a] += A[i] * f; acc[a] += acc[i] * f; }
      if (b >= 0 && land0[b]) { A[b] += A[i] * (1 - f); acc[b] += acc[i] * (1 - f); }
    }
    // rivers: the top ~1.3 % of land cells by discharge
    const landIdx = [];
    for (let i = 0; i < N; i++) if (land0[i] && !lake[i]) landIdx.push(i);
    const accs = fmap(landIdx, (i) => acc[i]).sort();
    const Fth = Math.max(0.05, accs[Math.floor(accs.length * 0.987)] || 1);
    D.Fth = Fth;
    const RV = new Float32Array(N);
    for (const i of landIdx) if (acc[i] >= Fth) RV[i] = acc[i] / Fth;
    // Strahler order on the river network (sources first)
    const strahler = new Uint8Array(N), maxUp = new Uint8Array(N), cntUp = new Uint8Array(N);
    const netT = Fth * 0.04, inNet = (i) => land0[i] && !lake[i] && acc[i] >= netT;
    for (let q = ord.length - 1; q >= 0; q--) {
      const i = ord[q];
      if (!inNet(i)) continue;
      const o = maxUp[i] ? (cntUp[i] >= 2 ? maxUp[i] + 1 : maxUp[i]) : 1;
      strahler[i] = Math.min(9, o);
      const r = rec[i];
      if (r >= 0 && inNet(r)) { if (o > maxUp[r]) { maxUp[r] = o; cntUp[r] = 1; } else if (o === maxUp[r]) cntUp[r]++; }
    }
    // water cells keep H ≤ 0 (the hydrology's "water" test); in a lake H is the depth below its own surface
    // z_lake (≥ 3 m, at most 300 m), so the lake bed lies at z_lake + H — never dropped to sea level
    for (let i = 0; i < N; i++) {
      if (!lake[i]) continue;
      if (lake[i] === 3) { H[i] = Math.min(H[i], -0.002); zl[i] = 0; continue; } // lagoons: sea level
      H[i] = -clamp(zl[i] - H[i], 0.0008, capD[i] || 0.0375);
    }
    D.zl = zl;
    const land = new Uint8Array(N);
    for (let i = 0; i < N; i++) land[i] = H[i] > 0 ? 1 : 0;
    D.land = land;
    // ---- vector rivers: trace from heads, Catmull-Rom smoothing, width W = 5 √Q (m) ∝ A^0.5, meanders
    const up = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (RV[i] && rec[i] >= 0 && RV[rec[i]]) up[rec[i]]++;
    const raw = [], mouths = [], confl = [];
    for (let i = 0; i < N; i++) if (RV[i] && up[i] >= 2) confl.push(i);
    const heads = [];
    for (let i = 0; i < N; i++) if (RV[i] && !up[i]) heads.push(i);
    heads.sort((a, b) => F[b] - F[a]);
    // channel width (Finnegan-type, V3.3.1 shared chanW): at equal discharge a channel is narrow where steep (bedrock
    // gorge) and wide where gentle (alluvial plain). S is the reach-averaged channel slope (blurred so single cells
    // do not make it jump)
    const Sr = blurOwn(fmap(D.SL, (v) => v * D.kz), GW, GH, 1, 2);
    // W = chanW(Q, S) = 1.83·Q^0.55·S^(−0.3) m (V3.3.1: stronger Q / S sensitivity than Finnegan's 3/8, −3/16 — narrow
    // steep headwaters, wide lower reaches), the same function as the detail streams below
    {
      const hq = [], hs = [];
      let im = -1;
      for (let i = 0; i < N; i++) if (RV[i] && land[i] && !lake[i]) {
        if (!up[i]) { hq.push(acc[i]); hs.push(Sr[i]); }
        if (im < 0 || acc[i] > acc[im]) im = i;
      }
      const med = (a) => { const b = Float64Array.from(a).sort(); return b.length ? b[b.length >> 1] : 1; };
      // trunk slope: the median slope over the lower half of the largest river's discharge range
      const st = [];
      if (im >= 0) for (let i = 0; i < N; i++) if (RV[i] && land[i] && acc[i] > 0.3 * acc[im]) st.push(Sr[i]);
      D.wsc = im >= 0 && hq.length ? widthScale(D, Math.max(0.05, med(hq)), med(hs), acc[im], Math.sqrt(med(st) * Sr[im])) : { Fh: 1, g: 0, Qh: 1 };
    }
    const Wof = (i) => chanWD(D, acc[i], Sr[i]);
    // vector rivers = streamlines of the D∞ flow field from every channel head (highest first). A line ends at the
    // sea (one point past the shore, clipped exactly at render time), passes through lakes along the dominant
    // receivers, or joins the first river that already occupies the cell it enters (confluence vertex shared).
    const ownX = new Float32Array(N).fill(-1), ownY = new Float32Array(N);
    const VX = Dn.vx, VY = Dn.vy;
    // valley-scale sinuosity on plains: a smooth sub-cell displacement field (≤ 0.34 cell, fading on slopes)
    // warps the streamline geometry; it is a function of position only, so joining rivers still coincide
    const jn = Lab.Noise(D.seed ^ 0x5151);
    const warp = (x, y) => {
      const a = 0.34 * smooth(0.03, 0.006, samp(D.SL, GW, GH, x, y) * D.kz);
      return a > 0 ? [x + a * jn.n2(x * 0.3 + 3.3, y * 0.3), y + a * jn.n2(x * 0.3, y * 0.3 - 7.1)] : [x, y];
    };
    for (const h of heads) {
      if (ownX[h] >= 0) continue;
      let seg = [], qa = acc[h], so = strahler[h] || 1, last = h, done = false;
      let x = h % GW, y = (h / GW) | 0;
      for (let pass = 0; pass < 40 && !done; pass++) {
        const stop = (c) => c < 0 || c >= N || !land[c] || lake[c] || (ownX[c] >= 0 && c !== last && seg.length > 0);
        const push = (px, py, c) => {
          qa = Math.max(qa, acc[c]); so = Math.max(so, strahler[c] || 1);
          const [qx, qy] = warp(px, py);
          if (ownX[c] < 0) { ownX[c] = qx; ownY[c] = qy; }
          last = c;
          seg.push([qx, qy, Wof(c) * Math.pow(Math.max(qa, 0.05) / Math.max(acc[c], 0.05), 0.5), so, 0]);
        };
        const c = streamline(x, y, GW, GH, VX, VY, rec, stop, push, 6000);
        if (c < 0 || c >= N) { done = true; break; }
        if (ownX[c] >= 0 && land[c] && !lake[c]) { // confluence: end on the existing channel's vertex
          seg.push([ownX[c], ownY[c], seg.length ? seg[seg.length - 1][2] : Wof(c), so, 1]);
          done = true;
        } else if (!land[c] && !lake[c]) { // the sea: one point past the shoreline
          const e = seg.length ? seg[seg.length - 1] : [x, y, Wof(last), so], e0 = seg.length > 2 ? seg[seg.length - 3] : e;
          // continue one cell along the last flow direction (the render clips it exactly at the shoreline)
          let ux = e[0] - e0[0], uy = e[1] - e0[1];
          const ul = hyp2(ux, uy);
          if (ul < 1e-6) { ux = (c % GW) - e[0]; uy = ((c / GW) | 0) - e[1]; } else { ux /= ul; uy /= ul; }
          seg.push([e[0] + ux * 1.2, e[1] + uy * 1.2, e[2], so, 0]);
          mouths.push({ i: last, j: c, f: RV[last], seg });
          done = true;
        } else { // a lake: close this run, follow the dominant receivers across it, restart on the far shore
          if (seg.length > 1) raw.push(seg);
          seg = [];
          let k = c, g = 0;
          while (k >= 0 && lake[k] && g++ < 4000) k = rec[k];
          if (k < 0 || !land[k] || ownX[k] >= 0) { done = true; seg = []; break; }
          x = k % GW; y = (k / GW) | 0; last = -1;
        }
      }
      if (seg.length > 1) raw.push(seg);
    }
    D.dinf = Dn;
    const mrng = Lab.RNG(D.seed ^ 0x0b0b), oxbows = [];
    // streamline points are half a cell apart: keep every 4th (≈ 2 cells) plus ends and confluences, then Catmull-Rom
    const dec = (r) => r.filter((p, q) => q === 0 || q === r.length - 1 || q % 4 === 0 || p[4]).map((p) => [p[0], p[1], p[2], p[3]]);
    // along-channel smoothing of the width (5-point window; W only grows downstream at confluences)
    for (const r of raw) {
      const w0 = r.map((p) => p[2]);
      for (let q = 0; q < r.length; q++) { let a = 0, c = 0; for (let k = -2; k <= 2; k++) { const t = q + k; if (t >= 0 && t < r.length) { a += w0[t]; c++; } } r[q][2] = a / c; }
      for (let q = 1; q < r.length; q++) r[q][2] = Math.max(r[q][2], r[q - 1][2] * 0.97);
    }
    // drop fragments shorter than 1.5 cells that join nothing (restart stubs on lake shores / flats)
    const plen = (r) => { let L = 0; for (let k = 1; k < r.length; k++) L += hyp2(r[k][0] - r[k - 1][0], r[k][1] - r[k - 1][1]); return L; };
    const axes = raw.filter((r) => plen(r) >= 1.5).map((r) => catmull(dec(r), 4));
    markBraids(D, axes, acc); // braided reaches are decided and simulated on the smooth axis, before meandering
    D.braids = braidPlains(D, axes);
    const rivers = axes.map((r) => meander(D, r, mrng, oxbows));
    D.oxbows = oxbows.filter((o) => { const j = Math.round(o.pts[9][1]) * GW + Math.round(o.pts[9][0]); return j >= 0 && j < N && land[j]; });
    // V3.3: an ox-bow lake lies on the floodplain, clear of the active channel — every point must be farther than
    // 1.45·W from the centre line of the nearest channel point (W of that point); others would touch the river ribbon
    {
      // V3.4.2a (SPEC 11): flat bucket grid (CSR over the cell key ⌊y⌋·GW + ⌊x⌋) and squared distances
      const m2c = 1 / (km * 1000);
      let wmax = 0, nP = 0, k0 = Infinity, k1 = -Infinity;
      for (const r of rivers) for (const p of r) { if (p[2] > wmax) wmax = p[2]; const kk = Math.floor(p[1]) * GW + Math.floor(p[0]); if (kk < k0) k0 = kk; if (kk > k1) k1 = kk; nP++; }
      const nK = nP ? k1 - k0 + 1 : 0, cnt = new Int32Array(nK + 1), PX = new Float64Array(nP), PY = new Float64Array(nP), PW = new Float64Array(nP);
      for (const r of rivers) for (const p of r) cnt[Math.floor(p[1]) * GW + Math.floor(p[0]) - k0 + 1]++;
      for (let k = 1; k <= nK; k++) cnt[k] += cnt[k - 1];
      { const fill = cnt.slice(0, nK); for (const r of rivers) for (const p of r) { const q = fill[Math.floor(p[1]) * GW + Math.floor(p[0]) - k0]++; PX[q] = p[0]; PY[q] = p[1]; PW[q] = p[2]; } }
      const R = Math.ceil(1.45 * wmax * m2c + 1);
      const clear = (x, y, ow) => {
        const cx = Math.floor(x), cy = Math.floor(y), o2 = 0.5 * ow;
        for (let yy = cy - R; yy <= cy + R; yy++)
          for (let xx = cx - R; xx <= cx + R; xx++) {
            const kk = yy * GW + xx - k0;
            if (kk < 0 || kk >= nK) continue;
            for (let q = cnt[kk], e = cnt[kk + 1]; q < e; q++) {
              const dx = PX[q] - x, dy = PY[q] - y, t = (1.45 * PW[q] + o2) * m2c;
              if (dx * dx + dy * dy <= t * t) return false;
            }
          }
        return true;
      };
      // the arms of a cut-off loop reach back to the neck of its channel: keep the longest clear stretch of the arc
      // (≥ 7 of its 19 points) as the ox-bow lake, drop the loop if none is left
      const kept = [];
      for (const o of D.oxbows) {
        let best = null, cur = [];
        for (const q of o.pts) {
          if (clear(q[0], q[1], o.w)) cur.push(q);
          else { if (!best || cur.length > best.length) best = cur; cur = []; }
        }
        if (!best || cur.length > best.length) best = cur;
        if (best.length >= 7) kept.push({ pts: best, w: o.w });
      }
      D.oxbows = kept;
    }
    riverCorridors(D, rivers, land, lake);
    deltaPlains(D, rivers, land, lake);
    D.deltas = deltaRCM(D, rivers);
    // estuaries (Savenije 2005): every sea mouth without a DeltaRCM delta gets an exponential funnel
    //   W(x) = W_r + (W_m − W_r)·exp(−x / L_b), W_m = 3.4 W_r (V3.3.5; 2.9 before), L_b = 0.3 L_e, L_e = max(6 km, 25 W_r)
    // used for the drawn channel and carved below sea level where the detail grid resolves it
    D.estuaries = [];
    for (let ri = 0; ri < rivers.length; ri++) {
      const r = rivers[ri], n = r.length, e = r[n - 1];
      if (n < 3 || (e[3] < 2 && e[2] < 25)) continue;
      if (samp(D.H, GW, GH, e[0], e[1]) > 0) continue; // ends in a lake or at the map edge
      // distance to the mouth along the channel (base cells), measured from the shoreline crossing (the traced
      // line itself runs on past the coast into the sea)
      const ce = new Float32Array(n);
      for (let k = n - 2; k >= 0; k--) ce[k] = ce[k + 1] + hyp2(r[k + 1][0] - r[k][0], r[k + 1][1] - r[k][1]);
      let ks = n - 1;
      while (ks > 0 && samp(D.H, GW, GH, r[ks][0], r[ks][1]) <= 0) ks--;
      const c0 = ce[ks];
      for (let k = 0; k < n; k++) ce[k] = Math.max(0, ce[k] - c0);
      r.ce = ce;
      if (D.deltas.some((d) => hyp2(d.mx - e[0], d.my - e[1]) < 4)) continue;
      D.estuaries.push({ ri, x: e[0], y: e[1], W: e[2], Le: Math.max(6000, 25 * e[2]) });
    }
    bakeRivers(D, rivers, land, lake);
    gradients(D);
    // ---- wetlands: deltas, floodplains, lagoon and lake margins
    const WET = new Float32Array(N);
    for (let i = 0; i < N; i++) if (D.delta[i] && land[i]) WET[i] = 0.85;
    const fpl = blurOwn(fmap(RV, (r, i) => (r > 3 && D.SL[i] * D.kz < 0.01 ? 1 : 0)), GW, GH, clamp(Math.round(3.5 / km), 1, 6), 1);
    for (let i = 0; i < N; i++) if (land[i] && H[i] < 0.03) WET[i] = Math.max(WET[i], smooth(0.12, 0.45, fpl[i]) * 0.6);
    for (let i = 0; i < N; i++) if (D.fp[i] === 4) WET[i] = Math.max(WET[i], 0.75); else if (D.fp[i] === 2) WET[i] = Math.max(WET[i], 0.25);
    {
      const lk = new Uint8Array(N);
      for (let i = 0; i < N; i++) lk[i] = lake[i] === 1 || lake[i] === 3 ? 1 : 0;
      const LKD = Lab.distField(lk, GW, GH), rr = Math.max(2, 3 / km);
      for (let i = 0; i < N; i++) if (land[i] && LKD[i] < rr && H[i] < 0.12) WET[i] = Math.max(WET[i], (1 - LKD[i] / rr) * 0.7);
    }
    Object.assign(D, { A, acc, RV, strahler, lake, rivers, WET: blur(WET, GW, GH, 1, 1), mouths, confl, rec });
    D.lakeF = blurOwn(fmap(lake, (l) => (l ? 1 : 0)), GW, GH, 1, 1);
    D.saltF = blurOwn(fmap(lake, (l) => (l === 2 ? 1 : 0)), GW, GH, 1, 1);
    D.lagF = blurOwn(fmap(lake, (l) => (l === 3 ? 1 : 0)), GW, GH, 1, 1);
    for (let i = 0; i < N; i++) if (lake[i]) D.lakeF[i] = Math.max(D.lakeF[i], 0.55);
    // soil moisture S (mm/yr equivalent): seepage from rivers, lakes and wetlands into the banks
    const src = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      src[i] = D.seep[i]; // width-dependent river seepage (riverCorridors)
      if (lake[i] === 1) src[i] = 520;
      else if (lake[i] === 2) src[i] = 160;
      else if (lake[i] === 3) src[i] = 300;
      src[i] = Math.max(src[i], D.WET[i] * 500);
    }
    const rs = clamp(Math.round(3 / km), 1, 8);
    const sb = blur(src, GW, GH, rs, 2), sw = blur(src, GW, GH, 1, 1);
    D.S = new Float32Array(N);
    for (let i = 0; i < N; i++) D.S[i] = land[i] ? Math.max(sb[i] * 2.4, sw[i] * 0.9, D.seep[i]) : 0;
    // beaches: gentle, wave-washed shores and every sand spit
    const beach = new Float32Array(N);
    for (let i = GW; i < N - GW; i++) {
      if (!land[i]) continue;
      let coast = false;
      for (let k = 0; k < 4; k++) if (H[i + NB8[k]] <= 0 && !lake[i + NB8[k]]) coast = true;
      if (coast) beach[i] = Math.max(D.sand[i], smooth(0.12, 0.35, D.expo[i]) * smooth(0.014, 0.004, H[i]) * (1 - D.cliff[i]));
    }
    D.beach = beach;
    coastalDunes(D, land, lake);
    for (let i = 0; i < N; i++) if (D.backDune[i]) { D.WET[i] = Math.max(D.WET[i], 0.6); D.S[i] = Math.max(D.S[i], 400); }
    D.terF = blurOwn(fmap(D.fp, (v) => (v === 3 ? 1 : 0)), GW, GH, 1, 1);
    D.bswF = blurOwn(fmap(D.fp, (v, i) => (v === 4 || D.backDune[i] ? 1 : 0)), GW, GH, 1, 1);
    hydroForms(D, ord);
  }
  // V3.3 (SPEC 3.9) hydrological & coastal landforms on the finished L3 relief and drainage:
  //   ① coral reefs — fringing / barrier reef / atoll (Darwin 1842; Kleypas et al. 1999)
  //   ② barrier islands and tombolos, ③ tidal flats and creek networks (Woodroffe 2002)
  //   ④ playas and wadi networks (Shaw & Thomas 1997), ⑤ outwash plains / sandar (Maizels 1997)
  //   ⑥ inland deltas and wide swamps (McCarthy 1993)
  // They change only sea-floor depths (reef flats, atoll lagoons) and the wetness / soil water of inland deltas — never
  // the land / lake cells, the drainage (rec, acc) or the traced rivers, so the river network stays exactly as it was.
  function hydroForms(D, ord) {
    const { H, land, lake, km } = D, rec = D.rec, area = km * km;
    const rg = Lab.RNG((D.seed ^ 0x6a09e667) >>> 0), nz = Lab.Noise(D.seed + 3701), zU = (m) => m / ZU;
    const featReef = new Uint8Array(N), featCoast = new Uint8Array(N), featArid2 = new Uint8Array(N);
    const reefF = new Float32Array(N), rlagF = new Float32Array(N), barF = new Float32Array(N), tidF = new Float32Array(N);
    const playF = new Float32Array(N);
    let owF = new Float32Array(N), idF = new Float32Array(N);
    const sea = new Uint8Array(N);
    for (let i = 0; i < N; i++) sea[i] = !land[i] && !lake[i] ? 1 : 0;
    const WDs = Lab.distField(land, GW, GH), LDs = Lab.distField(sea, GW, GH); // cells to land / to the sea
    const aiOf = (i) => D.Pann[i] / Math.max(1, D.PET[i]);
    const phiOf = (i) => Math.abs(latAt(D, (i / GW) | 0));
    const z = (i) => H[i] * ZU, slp = (i) => D.SL[i] * D.kz;
    const mouthM = new Uint8Array(N);
    for (const m of D.mouths) if (m.j >= 0 && m.j < N) mouthM[m.j] = 1;
    const DM = Lab.distField(mouthM, GW, GH);
    // ③ tidal flats (40 % of maps): sheltered (wave exposure < 0.28), shallow (> −20 m) water next to gentle low coasts,
    // bay heads and river mouths; the dendritic creek network is drawn by L6 from the mask
    if (rg() < 0.4) {
      const dt = clamp(4 / km, 1, 6), ph = rg() * 100;
      for (let i = 0; i < N; i++) {
        if (!sea[i] || WDs[i] > dt || z(i) < -20 || D.expo[i] >= 0.28) continue;
        const x = i % GW, y = (i / GW) | 0, p = nz.n2((x * km) / 60 + ph, (y * km) / 60);
        const w = smooth(dt, 0.4 * dt, WDs[i]) * smooth(-20, -6, z(i)) * smooth(0.28, 0.16, D.expo[i]) * smooth(-0.35, 0.05, p);
        if (w <= 0.05) continue;
        tidF[i] = w;
        if (w > 0.4) featCoast[i] = 3;
      }
    }
    // ① coral reefs: |φ| ≤ 28°, 0–55 m deep, ΔT_sea ≥ −1.2 °C and annual upwelling < 0.2 (no cold upwelling), away from muddy river mouths
    const cI = (i) => Math.min(CH - 1, (((i / GW) | 0) / CF) | 0) * CW + Math.min(CW - 1, ((i % GW) / CF) | 0); // climate-grid cell
    const dTc = (i) => D.dTsea[cI(i)];
    const warm = (i) => phiOf(i) <= 28 && dTc(i) >= -1.2 && D.upw[cI(i)] < 0.2 && DM[i] * km > Math.max(15, 2 * km) && tidF[i] < 0.3;
    {
      const wf = Math.max(0.75, 1.2 / km), ph = rg() * 100; // fringing reef width (cells)
      D.reefWf = wf; D.reefDb = 0; D.reefWb = 0; D.atolls = [];
      for (let i = 0; i < N; i++) {
        if (!sea[i] || WDs[i] > wf || z(i) < -55 || !warm(i)) continue;
        const x = i % GW, y = (i / GW) | 0;
        if (nz.n2((x * km) / 35 + ph, (y * km) / 35 - ph) < -0.25) continue; // patchy along the coast
        featReef[i] = 1; reefF[i] = 1;
        // reef flat: the sea floor rises to −6 m, but not in the cells next to the shore — the 0 m coastline must not move
        // (and the zoom grid's sub-cell relief must not turn reef into land); the bright flat itself is drawn by L6
        if (WDs[i] > 1.5) H[i] = Math.max(H[i], zU(-6));
      }
      // barrier reef (40 % of maps with a warm shelf): a reef line db offshore with a lagoon behind it
      if (rg() < 0.4) {
        const db = clamp(12 / km, 1.5, 6), wb = Math.max(0.35, 0.8 / km);
        D.reefDb = db; D.reefWb = wb;
        for (let i = 0; i < N; i++) {
          if (!sea[i] || WDs[i] > db + wb || !warm(i) || z(i) < -70) continue;
          const x = i % GW, y = (i / GW) | 0;
          if (nz.n2((x * km) / 80 + 9.1, (y * km) / 80) < -0.1) continue;
          if (Math.abs(WDs[i] - db) < wb) { featReef[i] = 2; reefF[i] = 1; if (WDs[i] > 1.5) H[i] = Math.max(H[i], zU(-6)); }
          else if (WDs[i] < db - wb && !featReef[i]) { rlagF[i] = Math.max(rlagF[i], 0.7); featReef[i] = 2; if (WDs[i] > 1.5) H[i] = Math.max(H[i], zU(-35)); }
        }
      }
      // atolls on drowned seamount / guyot summits 40–180 m deep (35 % each, Darwin's subsidence sequence)
      const sf = D.featSeafloor;
      if (sf)
        for (let y = 1; y < GH - 1; y++)
          for (let x = 1; x < GW - 1; x++) {
            const i = y * GW + x;
            if ((sf[i] !== 1 && sf[i] !== 2) || z(i) < -180 || z(i) > -40 || !warm(i) || WDs[i] * km < 30) continue;
            let top = true;
            for (const o of NB8) if (H[i + o] > H[i]) top = false;
            if (!top || rg() >= 0.35) continue;
            const Ra = clamp(rg.range(4, 18) / km, 1.2, 12), wr = Math.max(0.45, 0.8 / km), dl = zU(-rg.range(20, 60));
            D.atolls.push({ x, y, Ra, wr: Math.max(0.04, 0.6 / km), ph: rg() * 100 }); // (drawn analytically by L6: crisp ring at any zoom)
            for (let yy = Math.max(0, Math.floor(y - Ra - 2)); yy <= Math.min(GH - 1, Math.ceil(y + Ra + 2)); yy++)
              for (let xx = Math.max(0, Math.floor(x - Ra - 2)); xx <= Math.min(GW - 1, Math.ceil(x + Ra + 2)); xx++) {
                const j = yy * GW + xx, r = hyp2(xx - x, yy - y);
                if (!sea[j] || r > Ra + wr) continue;
                featReef[j] = 3;
                if (Math.abs(r - Ra) < wr) { reefF[j] = 1; H[j] = zU(-6); } // reef rim (motu islets drawn by L6)
                else { rlagF[j] = 1; H[j] = Math.max(H[j], dl); } // lagoon
                H[j] = Math.min(H[j], zU(-6)); // the atoll stays water (no new land cells, also on the zoom grid)
              }
          }
    }
    // ② barrier islands (35 % of maps): a chain of sand islands db offshore, parallel to a gentle, wave-exposed coast,
    // with tidal inlets (L6 draws the strip from the distance to land, so it stays continuous at every zoom)
    D.barD0 = clamp(3 / km, 0.55, 2.2); D.barW = Math.max(0.06, 0.45 / km);
    // landmasses (8-connected) — barrier islands front the low, gentle coastal plain of a large landmass (not rocky
    // islets or glaciated coasts); the same labels find the small islands of tombolos
    const lab = new Int32Array(N).fill(-1), sizes = [];
    for (let i = 0; i < N; i++) {
      if (!land[i] || lab[i] >= 0) continue;
      const id = sizes.length, st = [i];
      lab[i] = id;
      let n = 0;
      while (st.length) { const j = st.pop(); n++; for (const o of NB8) { const q = j + o; if (inb(j, q) && land[q] && lab[q] < 0) { lab[q] = id; st.push(q); } } }
      sizes.push(n);
    }
    if (rg() < 0.35) {
      const landN = sizes.reduce((a, b) => a + b, 0), plain = new Uint8Array(N), rough = new Uint8Array(N);
      for (let i = 0; i < N; i++) {
        if (!land[i]) continue;
        const ok = sizes[lab[i]] >= 0.05 * landN && z(i) < 40 && slp(i) < 0.02 && !(D.featGlac && D.featGlac[i] > 0.3);
        if (ok) plain[i] = 1; else rough[i] = 1;
      }
      const DP = Lab.distField(plain, GW, GH), DR = Lab.distField(rough, GW, GH); // nearest gentle / other coast
      const cand = [];
      for (let i = 0; i < N; i++) if (sea[i] && WDs[i] <= D.barD0 + 0.5 && z(i) > -25 && D.expo[i] > 0.25 && !featReef[i] && DP[i] + 0.5 < DR[i]) cand.push(i);
      if (cand.length) {
        const c = cand[rg.int(0, cand.length - 1)], cx = c % GW, cy = (c / GW) | 0, Rd = clamp((0.12 * D.Lx) / km, 8, 120);
        for (let y = Math.max(0, Math.floor(cy - Rd)); y <= Math.min(GH - 1, Math.ceil(cy + Rd)); y++)
          for (let x = Math.max(0, Math.floor(cx - Rd)); x <= Math.min(GW - 1, Math.ceil(cx + Rd)); x++) {
            const i = y * GW + x, r = hyp2(x - cx, y - cy) / Rd;
            if (r >= 1 || !sea[i] || WDs[i] > D.barD0 + 1.2 || z(i) < -30 || featReef[i]) continue;
            barF[i] = smooth(1, 0.7, r) * smooth(0, 1.5, DR[i] - DP[i]); // fades out where rough coast is as near
            if (barF[i] <= 0) continue;
            if (Math.abs(WDs[i] - D.barD0) < 0.75 && barF[i] > 0.3) featCoast[i] = 1;
          }
      }
    }
    // tombolos: a sand bar joins a small island to the mainland across shallow (< 25 m) water (35 % each, ≤ 6)
    D.tombolos = [];
    {
      const big = Math.max(...sizes, 0), dmax = Math.max(1.5, 5 / km), done = new Uint8Array(sizes.length);
      for (let i = 0; i < N && D.tombolos.length < 6; i++) {
        const id = lab[i];
        if (id < 0 || done[id] || sizes[id] > Math.max(3, 0.01 * big) || sizes[id] >= big) continue;
        done[id] = 1;
        if (rg() >= 0.35) continue;
        // nearest cell of a larger landmass from this island cell
        const x = i % GW, y = (i / GW) | 0, R = Math.ceil(dmax);
        let best = null, bd = 1e9;
        for (let yy = Math.max(0, y - R); yy <= Math.min(GH - 1, y + R); yy++)
          for (let xx = Math.max(0, x - R); xx <= Math.min(GW - 1, x + R); xx++) {
            const j = yy * GW + xx, d = hyp2(xx - x, yy - y);
            if (lab[j] >= 0 && lab[j] !== id && sizes[lab[j]] > 4 * sizes[id] && d < bd && d <= dmax) { bd = d; best = [xx, yy]; }
          }
        if (!best) continue;
        let ok = true;
        const ns = Math.max(2, Math.ceil(bd * 3));
        for (let k = 1; k < ns; k++) {
          const q = Math.round(y + ((best[1] - y) * k) / ns) * GW + Math.round(x + ((best[0] - x) * k) / ns);
          if (sea[q] && z(q) < -25) ok = false;
        }
        if (!ok) continue;
        D.tombolos.push({ x0: x, y0: y, x1: best[0], y1: best[1], w: rg.range(250, 900) });
        for (let k = 0; k <= ns; k++) {
          const q = Math.round(y + ((best[1] - y) * k) / ns) * GW + Math.round(x + ((best[0] - x) * k) / ns);
          if (sea[q]) featCoast[q] = 2;
        }
      }
    }
    // ④ playas (45 % of maps): the dry floor of arid closed basins (AI < 0.18, |φ| ≤ 50°) — the part of the depression the water
    // balance leaves dry, with a salt crust; wadis: the dry, dendritic valleys draining towards them
    let anyPlaya = false;
    const playaMap = rg() < 0.45;
    for (const b of playaMap ? D._basins || [] : []) {
      let p = 0, e = 0;
      for (const j of b.comp) { p += D.Pann[j]; e += D.PET[j]; }
      if (p / Math.max(1, e) >= 0.18 || phiOf(b.comp[0]) > 50) continue;
      for (const j of b.comp) if (land[j] && !lake[j]) { featArid2[j] = 1; playF[j] = 1; anyPlaya = true; }
    }
    delete D._basins;
    D.wadis = [];
    if (anyPlaya) {
      const reach = new Uint8Array(N), wad = new Uint8Array(N);
      for (let q = 0; q < ord.length; q++) { const i = ord[q]; reach[i] = featArid2[i] === 1 || lake[i] === 2 || (rec[i] >= 0 && reach[rec[i]]) ? 1 : 0; }
      const Aw = Math.max(6 * area, 150);
      for (let i = 0; i < N; i++) if (reach[i] && land[i] && !lake[i] && !featArid2[i] && !D.RV[i] && D.A[i] >= Aw && aiOf(i) < 0.25) wad[i] = 1;
      const up = new Uint8Array(N);
      for (let i = 0; i < N; i++) if (wad[i] && rec[i] >= 0 && wad[rec[i]]) up[rec[i]] = 1;
      const heads = [];
      for (let i = 0; i < N; i++) if (wad[i] && !up[i]) heads.push(i);
      heads.sort((a, b) => H[b] - H[a]);
      const own = new Uint8Array(N), lines = [];
      for (const h of heads) {
        const pts = [];
        let c = h, g = 0;
        while (c >= 0 && g++ < 2000) {
          const W = clamp(6 * Math.pow(D.A[c], 0.3), 10, 400);
          pts.push([c % GW, (c / GW) | 0, W]);
          if (own[c] || !wad[c]) break; // joins a wadi already traced, or reaches the playa / salt lake
          own[c] = 1;
          featArid2[c] = 2;
          c = rec[c];
        }
        if (pts.length >= 3) lines.push(pts);
      }
      lines.sort((a, b) => b.length - a.length);
      D.wadis = lines.slice(0, 140).map((l) => catmull(l, 3));
    }
    // ⑤ outwash plains (45 % of maps with glacial sources): low-gradient gravel fans spreading from glaciated valleys
    // and moraines down-valley (≤ max(60 km, 3 cells) along the drainage), braided by meltwater
    {
      const gl = D.featGlac, gd = D.featGlacDep;
      const src = (i) => land[i] && ((gl && gl[i] > 0.3) || (gd && gd[i] === 1));
      let any = false;
      for (let i = 0; i < N && !any; i++) if (src(i)) any = true;
      if (any && rg() < 0.45) {
        const Lo = clamp(60 / km, 3, 40), ds = new Float32Array(N).fill(1e9), ch = new Float32Array(N);
        for (let q = ord.length - 1; q >= 0; q--) {
          const i = ord[q];
          if (!land[i]) continue;
          if (src(i)) ds[i] = 0;
          const r = rec[i];
          if (r >= 0 && land[r] && ds[i] + 1 < ds[r]) ds[r] = ds[i] + 1;
        }
        for (let i = 0; i < N; i++)
          if (land[i] && !lake[i] && !src(i) && ds[i] <= Lo && D.A[i] >= 3 * area && slp(i) < 0.05 && z(i) < 900) ch[i] = 1 - 0.6 * (ds[i] / Lo);
        const rb = clamp(Math.round(6 / km), 1, 4), bl = blur(ch, GW, GH, rb, 2);
        for (let i = 0; i < N; i++) if (land[i] && !lake[i] && !src(i) && slp(i) < 0.06) owF[i] = clamp(bl[i] * 3, 0, 1) * smooth(0.06, 0.03, slp(i));
      }
    }
    // ⑥ inland deltas (35 % each, ≤ 2): a medium / large river (order ≥ 3, W ≥ 40 m) that enters a flat (S < 0.0025),
    // dry-to-semi-arid (AI < 0.45) inland basin far from the sea splays into a fan of distributaries and swamps
    D.inDeltas = [];
    for (const r of D.rivers) {
      if (D.inDeltas.length >= 2) break;
      for (let k = 8; k < r.length - 4; k++) {
        const p = r[k];
        if (p[3] < 3 || p[2] < 40) continue;
        const i = clamp(Math.round(p[1]), 0, GH - 1) * GW + clamp(Math.round(p[0]), 0, GW - 1);
        if (!land[i] || lake[i] || LDs[i] * km < Math.max(120, 8 * km) || aiOf(i) >= 0.45 || z(i) < 40) continue;
        const sNow = samp(D.SL, GW, GH, p[0], p[1]) * D.kz, sUp = samp(D.SL, GW, GH, r[k - 8][0], r[k - 8][1]) * D.kz;
        if (sNow >= 0.0025 || sUp < 2 * sNow + 0.001) continue;
        if (D.inDeltas.some((d) => hyp2(d.x - p[0], d.y - p[1]) < 20)) break;
        if (rg() >= 0.35) break;
        const q = r[Math.min(r.length - 1, k + 4)];
        let dx = q[0] - p[0], dy = q[1] - p[1];
        const dl = hyp2(dx, dy) || 1;
        dx /= dl; dy /= dl;
        const R = Math.max(2.5, clamp(0.9 * p[2], 25, 160) / km), z0 = z(i);
        D.inDeltas.push({ x: p[0], y: p[1], dx, dy, R, W: p[2] });
        for (let y = Math.max(0, Math.floor(p[1] - R)); y <= Math.min(GH - 1, Math.ceil(p[1] + R)); y++)
          for (let x = Math.max(0, Math.floor(p[0] - R)); x <= Math.min(GW - 1, Math.ceil(p[0] + R)); x++) {
            const j = y * GW + x;
            if (!land[j] || lake[j]) continue;
            const ux = x - p[0], uy = y - p[1], rr = hyp2(ux, uy) / R;
            if (rr >= 1) continue;
            const c = rr < 0.05 ? 1 : (ux * dx + uy * dy) / (hyp2(ux, uy) || 1); // cos of the angle to the flow
            const w = Math.sqrt(1 - rr) * smooth(0.3, 0.75, c) * smooth(z0 + 60, z0 + 10, z(j));
            if (w > idF[j]) idF[j] = w;
          }
        break;
      }
    }
    idF = blur(idF, GW, GH, 1, 1);
    for (let i = 0; i < N; i++) {
      if (idF[i] <= 0.05 || !land[i]) continue;
      D.WET[i] = Math.max(D.WET[i], 0.85 * idF[i]);
      D.S[i] = Math.max(D.S[i], 700 * idF[i]);
    }
    D.featReef = featReef; D.featCoast = featCoast; D.featArid2 = featArid2; D.featOutwash = owF; D.featInDelta = idF;
    D.reefF = blur(reefF, GW, GH, 1, 1); D.rlagF = blur(rlagF, GW, GH, 1, 1); D.barF = barF; D.tidF = blur(tidF, GW, GH, 1, 1);
    D.playF = blur(playF, GW, GH, 1, 1); D.owF = owF; D.idF = idF;
  }

  /* ======================= L4 地表: aridity index, snow pack & biome memberships ======================= */
  // continuous memberships; w gets NB weights summing to 1 (land only)
  function memberships(w, Tann, Tw, Tc, dT, AI, slp, wetness, volc, perennial) {
    w.fill(0);
    const ice = Math.max(smooth(1.5, -1.5, Tw), smooth(-7, -11, Tann), perennial);
    let rem = 1 - ice;
    const vol = volc * rem; // fresh lava fields and scoria near active vents
    rem -= vol;
    const rock = smooth(17, 30, slp) * rem;
    rem -= rock;
    const wet = wetness * rem;
    rem -= wet;
    const cold = smooth(11.5, 8.5, Tw); // treeline ≈ 10 °C warmest-month isotherm (Köppen)
    const tundra = rem * cold;
    rem -= tundra;
    const arid = smooth(0.24, 0.12, AI), humid = smooth(0.5, 0.75, AI), semi = (1 - arid) * (1 - humid);
    const trop = smooth(13, 17, Tc);
    const desert = rem * arid;
    const grassAll = rem * semi;
    let forest = rem * humid;
    const rain = forest * trop * smooth(0.95, 1.35, AI);
    const savW = forest * trop - rain;
    forest -= rain + savW;
    const boreal = Math.max(smooth(6, 2, Tann), smooth(-2, -9, Tc) * smooth(14, 26, dT));
    w[B.ICE] = ice; w[B.VOLCANIC] = vol; w[B.ROCK] = rock; w[B.WETLAND] = wet; w[B.TUNDRA] = tundra; w[B.DESERT] = desert;
    w[B.SAVANNA] = grassAll * trop + savW;
    w[B.GRASS] = grassAll * (1 - trop);
    w[B.RAINFOREST] = rain;
    w[B.TAIGA] = forest * boreal;
    w[B.TEMPERATE] = forest * (1 - boreal);
    return w;
  }
  const wetnessOf = (S, WET, slp, z, AI) => Math.max(WET * 0.9, smooth(420, 820, S) * smooth(3, 1, slp) * smooth(500, 120, z), smooth(2.6, 4.5, AI) * smooth(2, 0.6, slp) * 0.8);
  const slopeDeg = (gx, gy, kz) => (Math.atan(hyp2(gx, gy) * kz) * 180) / Math.PI;

  /* ---- surface layers (v10): ① soil ② vegetation probability ③ snow, stacked from the ground up ----
     ① soil from slope θ, rock hardness R, river / fan / delta deposits, coastal & aeolian sand, volcanics
       → shares of fertile soil, sand & gravel, bare rock, volcanic (ash / lava) + fertility and water-holding
     ② trees as a probability p_veg (biome suitability × soil × soil water), spread into the neighbouring
       open land with distance (ecotone) and held down inside dry surroundings; multi-scale noise then turns the
       probability into groves, open woodland and sparse gallery trees instead of solid fills
     ③ snow: degree-day pack whose snowfall is raised on windward slopes (moist air forced up), stripped from
       wind-exposed ridges (scour) and drifted into the lee just below a ridge (cornices, drift basins) */
  const SOIL = new Float32Array(6); // scratch: fertile, coarse, rock, volcanic, fertility, water-holding
  function soilLayer(FS, i, slp, ai) {
    const R = FS.R ? FS.R[i] : 0.5, ash = FS.ash[i], lava = FS.lava[i], vb = FS.vbare[i];
    const fan = smooth(0.0006, 0.006, FS.fan[i]), coast = Math.max(FS.beach[i] * 0.9, FS.sand[i], FS.dune[i]);
    const allu = Math.max(FS.levee[i], FS.delta[i] > 0 ? 0.8 : 0, smooth(300, 800, FS.S[i]) * smooth(6, 2, slp));
    let rock = smooth(20, 40, slp) * (0.55 + 0.45 * R) + smooth(0.72, 0.95, R) * smooth(8, 24, slp) * 0.45;
    let volc = Math.max(lava, vb * 0.85, smooth(0.25, 0.9, ash) * 0.5);
    let coarse = Math.max(coast, fan * 0.8, smooth(0.25, 0.08, ai) * smooth(12, 3, slp) * 0.85, smooth(8, 22, slp) * 0.45);
    rock = Math.min(rock, 1); volc = Math.min(volc, 1 - rock); coarse = Math.min(coarse * (1 - allu * 0.7), 1 - rock - volc);
    const fert = Math.max(0, 1 - rock - volc - coarse);
    // fertility & water-holding capacity (0…1): alluvium and andosols best, fresh lava and rock poorest
    const andosol = volc * (1 - smooth(0.2, 0.7, lava));
    const fertI = fert * (0.6 + 0.4 * allu) + andosol * 0.75 + coarse * 0.22 + rock * 0.04;
    const whc = fert * (0.85 + 0.15 * allu) + andosol * 0.6 + coarse * 0.3 + rock * 0.05;
    SOIL[0] = fert; SOIL[1] = coarse; SOIL[2] = rock; SOIL[3] = volc; SOIL[4] = fertI; SOIL[5] = whc;
    return SOIL;
  }
  // annual AI, wind-aware degree-day snow pack, soil, vegetation probability and dominant biome
  function classifyAlloc(FS, n) {
    FS.AI = new Float32Array(n); FS.PET = new Float32Array(n); FS.bio = new Uint8Array(n);
    FS.snow = Array.from({ length: MONTHS }, () => new Uint8Array(n));
    FS.perm = new Uint8Array(n);
    FS.soilF = new Float32Array(n); FS.soilC = new Float32Array(n); FS.soilR = new Float32Array(n); FS.soilV = new Float32Array(n);
    FS.fert = new Float32Array(n); FS.soilT = new Uint8Array(n);
    if (!FS.swe) FS.swe = Array.from({ length: MONTHS }, () => new Float32Array(n));
    FS.sx = new Float32Array(n); FS.snowCV = new Float32Array(n); FS.sweMin = new Float32Array(n);
  }
  const CL_OUT = ['PET', 'AI', 'bio', 'sweMin', 'sx', 'snowCV', 'perm', 'soilF', 'soilC', 'soilR', 'soilV', 'fert', 'soilT'];
  function classify(FS, D) {
    const n = FS.w * FS.h;
    classifyAlloc(FS, n);
    const fpot = new Float32Array(n), dpot = new Float32Array(n), O = { snow: FS.snow, swe: FS.swe, fpot, dpot };
    for (const f of CL_OUT) O[f] = FS[f];
    classifyRows(FS, D, 0, FS.h, O, 0);
    classifyVeg(FS, D, fpot, dpot);
  }
  // L4 on the base grid: 12 row bands as one pure kernel (clRows), pasted back in row order
  const CL_IN = ['w', 'h', 'kz', 'cs', 'x0', 'y0', 'Ts', 'Ps', 'Pann', 'S', 'H', 'Hs', 'lake', 'GX', 'GY', 'ash', 'lava', 'vbare', 'WET', 'R', 'fan', 'beach', 'sand', 'dune', 'levee', 'delta'];
  function* classifyL4(D) {
    classifyAlloc(D, N);
    const fpot = new Float32Array(N), dpot = new Float32Array(N), I = {};
    for (const f of CL_IN) I[f] = D[f];
    const NBAND = 12, rows = GH / NBAND, bands = Array.from({ length: NBAND }, (_, b) => [b * rows, (b + 1) * rows]);
    const res = yield { kind: 'cl', K: { I, Dl: { km: D.km, phiC: D.phiC, latSpan: D.latSpan, wind: D.wind } }, KM: bands };
    for (let b = 0; b < NBAND; b++) {
      const O = res[b], base = bands[b][0] * GW;
      for (const f of CL_OUT) D[f].set(O[f], base);
      for (let m = 0; m < MONTHS; m++) { D.snow[m].set(O.snow[m], base); D.swe[m].set(O.swe[m], base); }
      fpot.set(O.fpot, base); dpot.set(O.dpot, base);
    }
    classifyVeg(D, D, fpot, dpot);
  }
  function clRows(K, band) {
    const I = K.I, nb = (band[1] - band[0]) * I.w, O = { snow: [], swe: [], fpot: new Float32Array(nb), dpot: new Float32Array(nb) };
    for (const f of CL_OUT) O[f] = f === 'bio' || f === 'perm' || f === 'soilT' ? new Uint8Array(nb) : new Float32Array(nb);
    for (let m = 0; m < MONTHS; m++) { O.snow.push(new Uint8Array(nb)); O.swe.push(new Float32Array(nb)); }
    classifyRows(I, K.Dl, band[0], band[1], O, band[0] * I.w);
    return O;
  }
  // V3.4.2c (SPEC 11.1): the per-cell part of classify for the rows ya…yb − 1. FS / D are read only (inputs); the
  // outputs go to O at index i − base (O = FS itself with base 0 on the sync path, band-sized arrays in the L4 kernel)
  function classifyRows(FS, D, ya, yb, O, base) {
    const fw = FS.w, fh = FS.h, w = new Float32Array(NB), kz = FS.kz;
    const cs = FS.cs || 1, x0 = FS.x0 || 0, y0 = FS.y0 || 0, cellKm = cs * D.km;
    const T = new Float32Array(MONTHS);
    const Hs = FS.Hs || FS.H;
    // wind per month at the cell (climate grid, bilinear) and relief probes for exposure / lee
    const rr = Math.max(1, Math.round(1 / cellKm)), Lu = Math.max(1, Math.round(1.5 / cellKm));
    const hAt = (x, y) => Hs[clamp(Math.round(y), 0, fh - 1) * fw + clamp(Math.round(x), 0, fw - 1)];
    const sfac = new Float32Array(MONTHS), scr = new Float32Array(MONTHS), sadd = new Float32Array(MONTHS), mfac = new Float32Array(MONTHS), moff = new Float32Array(MONTHS);
    // V3.4.1 (SPEC 6.2): Winstral Sx — the upwind horizon (max upwind slope, tan) out to d_max ≈ 300 m (≥ 1 cell),
    // averaged over the wind direction ± 25°; > 0 sheltered (drifts, cornices), < 0 exposed (scoured)
    const dmaxC = Math.max(1, 0.3 / cellKm), KSX = Math.min(5, Math.ceil(dmaxC)), stSX = dmaxC / KSX, mSX = 1 / (cellKm * 1000);
    const CA25 = Math.cos(0.436), SA25 = Math.sin(0.436);
    const sxDir = (xi, yi, h0, ex, ey) => {
      let best = -1e9;
      for (let k = 1; k <= KSX; k++) {
        const d = k * stSX, s = ((hAt(xi + ex * d, yi + ey * d) - h0) * ZU * mSX) / d;
        if (s > best) best = s;
      }
      return best;
    };
    // V3.4.1 (SPEC 6.2, Hock 1999; Pellicciotti et al. 2005): radiation-weighted degree-day melt — potential noon insolation
    // on the slope relative to the flat, I_rel (effective sun elevation 0.75·h_noon ≈ the daily mean); melt factor
    // × (0.5 + 0.5·I_rel) and the radiative melt as an equivalent temperature offset 2.5 °C·(I_rel − 1)
    const sinD = new Float32Array(MONTHS);
    for (let m = 0; m < MONTHS; m++) sinD[m] = declM(m);
    let sunY = -1;
    const sunOK = new Uint8Array(MONTHS), sunS = new Float64Array(MONTHS), sunC = new Float64Array(MONTHS), sunSy = new Float64Array(MONTHS);
    for (let i = ya * fw, iEnd = yb * fw; i < iEnd; i++) {
      const k = i - base;
      let pet = 0, tw = -99, tc = 99, ta = 0;
      for (let m = 0; m < MONTHS; m++) { const t = FS.Ts[m][i]; T[m] = t; pet += petM(t); ta += t; if (t > tw) tw = t; if (t < tc) tc = t; }
      ta /= MONTHS;
      O.PET[k] = pet;
      const ai = (FS.Pann[i] + FS.S[i]) / Math.max(pet, 1);
      O.AI[k] = ai;
      const xi = i % fw, yi = (i / fw) | 0, land = FS.H[i] > 0;
      if (!land) { O.bio[k] = FS.lake[i] > 0.5 ? B.LAKE : B.OCEAN; continue; } // (no snow pack on water)
      // V3.4 (SPEC 6.2, Gruber 2007; Blöschl & Kirnbauer 1992): snow does not stay on steep slopes — the share that
      // stays keep = 1 − smoothstep(30°, 46°, θ)·0.97 (≥ 46°: avalanches / sloughing strip the face to bare rock)
      const slp0 = slopeDeg(FS.GX[i], FS.GY[i], kz), keep = 1 - 0.97 * smooth(30, 46, slp0);
      // ③ snow redistribution by the wind (only where it can snow at all)
      // per-month melt factor from the slope aspect / sun (flat ground: 1)
      {
        // V3.4.2a (SPEC 6.2): the sun terms depend on the row only — computed once per row
        if (yi !== sunY) {
          sunY = yi;
          const byL = y0 + (yi + 0.5) * cs - 0.5, phiL = clamp(D.phiC + (0.5 - (byL + 0.5) / GH) * D.latSpan, -85, 85);
          for (let m = 0; m < MONTHS; m++) {
            const hN = 90 - Math.abs(phiL - sinD[m]);
            sunOK[m] = hN <= 2 ? 0 : 1;
            if (!sunOK[m]) continue;
            const he = (0.75 * hN * Math.PI) / 180;
            sunS[m] = Math.sin(he); sunC[m] = Math.cos(he); sunSy[m] = phiL >= sinD[m] ? 1 : -1;
          }
        }
        const gxk = FS.GX[i] * kz, gyk = FS.GY[i] * kz, nrm = Math.sqrt(1 + gxk * gxk + gyk * gyk);
        for (let m = 0; m < MONTHS; m++) {
          if (!sunOK[m]) { mfac[m] = 1; moff[m] = 0; continue; }
          const sH = sunS[m], cH = sunC[m], sy = sunSy[m];
          const ir = clamp((sH - gyk * sy * cH) / nrm / sH, 0, 3);
          mfac[m] = 0.5 + 0.5 * ir; moff[m] = 2.5 * (ir - 1);
        }
      }
      let sxSum = 0, sxN = 0, scSum = 0;
      if (land && tc < 2) {
        const h0 = Hs[i];
        const conv = (h0 - (hAt(xi - rr, yi) + hAt(xi + rr, yi) + hAt(xi, yi - rr) + hAt(xi, yi + rr)) / 4) * ZU; // m, + = ridge
        const ridge = smooth(4, 40, conv);
        const bx = x0 + (xi + 0.5) * cs - 0.5, by = y0 + (yi + 0.5) * cs - 0.5, cx = (bx + 0.5) / CF - 0.5, cy = (by + 0.5) / CF - 0.5;
        for (let m = 0; m < MONTHS; m++) {
          if (T[m] > 1.5) { sfac[m] = 1; scr[m] = 0; sadd[m] = 0; continue; }
          const W = D.wind[m], u = samp(W.u, CW, CH, cx, cy), v = samp(W.v, CW, CH, cx, cy), sp = hyp2(u, v) + 1e-6;
          const sw = ((u * FS.GX[i] + v * FS.GY[i]) / sp) * kz; // slope along the wind (+ = uphill / windward)
          const moist = smooth(15, 120, FS.Ps[m][i]);
          const wind = smooth(0.006, 0.08, sw), lee = smooth(0.006, 0.08, -sw);
          const ux = clamp(Math.round(xi - (u / sp) * Lu), 0, fw - 1), uy = clamp(Math.round(yi - (v / sp) * Lu), 0, fh - 1);
          const ex = -u / sp, ey = -v / sp; // upwind unit vector (cells)
          const Sx = (sxDir(xi, yi, h0, ex, ey) + sxDir(xi, yi, h0, ex * CA25 - ey * SA25, ex * SA25 + ey * CA25) + sxDir(xi, yi, h0, ex * CA25 + ey * SA25, -ex * SA25 + ey * CA25)) / 3;
          const shelter = smooth(0.02, 0.2, Sx), expo = smooth(0.01, 0.15, -Sx), ex2 = Math.max(ridge, expo);
          const drift = Math.max(shelter, 0.6 * lee) * smooth(3, 8, sp);
          const scour = smooth(6, 13, sp * (1 + 0.8 * ex2)) * (0.35 + 0.65 * ex2);
          sfac[m] = (1 + 1.1 * wind * moist) * (1 - 0.8 * scour) * (1 + 1.5 * clamp(Sx, -0.2, 0.3) * smooth(2, 6, sp));
          scr[m] = scour;
          if (T[m] < 0.5) { sxSum += Sx; sxN++; scSum += scour; }
          // lee drift: snow blown over the ridge settles where the wind slows (fed by the upwind snowfall)
          sadd[m] = drift * 0.5 * FS.Ps[m][uy * fw + ux] * smooth(1.5, -1.5, FS.Ts[m][uy * fw + ux]);
        }
      } else for (let m = 0; m < MONTHS; m++) { sfac[m] = 1; scr[m] = 0; sadd[m] = 0; }
      // snow pack: two passes over the year reach the periodic state
      let swe = 0, minS = 1e9;
      for (let pass = 0; pass < 2; pass++)
        for (let m = 0; m < MONTHS; m++) {
          const t = T[m], p = FS.Ps[m][i];
          swe += (p * smooth(1.5, -1.5, t) * sfac[m] + sadd[m]) * keep;
          swe = Math.max(0, swe - 3.5 * mfac[m] * 30.4 * Math.max(0, t + 0.5 + moff[m])) * (1 - 0.25 * scr[m]) * (0.35 + 0.65 * keep); // + wind-borne loss, sloughing
          if (pass) { O.snow[m][k] = Math.round(255 * smooth(4, 45, swe)); O.swe[m][k] = swe; if (swe < minS) minS = swe; }
        }
      O.sweMin[k] = minS;
      // V3.4.1 (SPEC 6.2, Liston 2004): sub-grid CV of the snow pack — calm / flat 0.15, wind-scoured rough terrain up to ≈ 0.9
      const sxM = sxN ? sxSum / sxN : 0, scM = sxN ? scSum / sxN : 0;
      O.sx[k] = sxM;
      O.snowCV[k] = clamp(0.15 + 0.55 * scM + 0.3 * smooth(0.03, 0.25, Math.abs(sxM)) + 0.15 * smooth(20, 35, slp0), 0.1, 0.95);
      const perennial = smooth(30, 120, minS);
      O.perm[k] = Math.round(255 * perennial);
      if (!land) { O.bio[k] = FS.lake[i] > 0.5 ? B.LAKE : B.OCEAN; continue; }
      const slp = slopeDeg(FS.GX[i], FS.GY[i], kz);
      // ① soil
      soilLayer(FS, i, slp, ai);
      const sf = SOIL[0], sc = SOIL[1], sr = SOIL[2], sv = SOIL[3], fertI = SOIL[4], whc = SOIL[5];
      O.soilF[k] = sf; O.soilC[k] = sc; O.soilR[k] = sr; O.soilV[k] = sv; O.fert[k] = fertI;
      O.soilT[k] = sr >= sf && sr >= sc && sr >= sv ? 2 : sv >= sf && sv >= sc ? 3 : sc > sf ? 1 : 0;
      const aiE = ai * (1 + 0.25 * FS.ash[i]); // volcanic (andosol) soils hold water and nutrients
      const volc = Math.max(FS.lava[i], FS.vbare[i] * 0.85);
      memberships(w, ta, tw, tc, tw - tc, aiE, slp, wetnessOf(FS.S[i], FS.WET[i], slp, FS.H[i] * ZU, ai), volc, perennial);
      let bi = 0, bv = -1;
      for (let k = 2; k < NB; k++) if (w[k] > bv) { bv = w[k]; bi = k; }
      O.bio[k] = bi;
      // ② tree suitability limited by the soil (fertility, water-holding), and the dryness of the cell
      // (+ scattered groves in semi-humid grassland: a low base probability the noise turns into clumps)
      const forest = w[B.TAIGA] + w[B.TEMPERATE] + w[B.RAINFOREST] + 0.25 * w[B.SAVANNA] + 0.16 * w[B.GRASS] * smooth(0.3, 0.65, ai);
      O.fpot[k] = forest * (0.3 + 0.7 * smooth(0.12, 0.65, fertI)) * (0.45 + 0.55 * smooth(0.08, 0.55, whc));
      O.dpot[k] = w[B.DESERT] + 0.6 * w[B.ROCK] + 0.5 * w[B.VOLCANIC] + 0.35 * smooth(0.45, 0.2, ai) * w[B.GRASS];
    }
  }
  function classifyVeg(FS, D, fpot, dpot) {
    const n = FS.w * FS.h, fw = FS.w, fh = FS.h;
    const cs = FS.cs || 1, x0 = FS.x0 || 0, y0 = FS.y0 || 0, cellKm = cs * D.km;
    // ② neighbourhood: forest seeds into open land with distance (≈ 2.5 km), dry surroundings (≈ 6 km) hold
    // riverside and oasis woods down; then multi-scale noise (patches ≈ 4 km, crowns ≈ 0.7 km) → cover
    const rF = clamp(Math.round(2.5 / cellKm), 1, 12), rD = clamp(Math.round(6 / cellKm), 1, 24);
    const Fn = blur(fpot, fw, fh, rF, 2), Dn = blur(dpot, fw, fh, rD, 2);
    const nz = Lab.Noise(D.seed + 777), nz2 = Lab.Noise(D.seed + 778);
    const kmc = D.km; // km per base cell
    const f1 = kmc / 4, f2 = kmc / 0.7, g1 = smooth(2.2, 0.9, 4 / cellKm), g2 = smooth(2.2, 0.9, 0.7 / cellKm); // (octaves the grid cannot resolve fade to their mean)
    FS.pveg = new Float32Array(n); FS.veg = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (FS.H[i] <= 0) continue;
      const own = fpot[i], nb = Fn[i], dry = clamp(Dn[i], 0, 1);
      // ecotone: open land beside forest receives trees with distance (blurred potential ≈ distance decay)
      let p = Math.max(own, 0.8 * nb * smooth(0.12, 0.4, FS.AI[i]));
      p *= 1 - 0.8 * dry * (1 - smooth(0.6, 0.95, own) * 0.5); // dry surroundings suppress (gallery woods stay sparse)
      p = clamp(p, 0, 1);
      FS.pveg[i] = p;
      const xi = i % fw, yi = (i / fw) | 0, bx = x0 + (xi + 0.5) * cs - 0.5, by = y0 + (yi + 0.5) * cs - 0.5;
      const resolve = Math.max(1 - g1, 1 - g2); // 0 on coarse grids → expected cover p
      if (resolve === 0 || p <= 0.01 || p >= 0.99) { FS.veg[i] = p <= 0.01 ? 0 : p >= 0.99 ? 1 : p; continue; } // V3.4.2a: no noise where it has no weight
      const n1 = 0.5 + 0.5 * nz.n2(bx * f1, by * f1), n2 = 0.5 + 0.5 * nz2.n2(bx * f2 + 13.7, by * f2 - 5.1);
      const nv = 0.5 + (n1 - 0.5) * (1 - g1) * 1.25 + (n2 - 0.5) * (1 - g2) * 0.75;
      const edge = 0.08 + 0.17 * (1 - p) * p * 4; // soft threshold, widest in the middle of the range
      const thr = smooth(1 - p - edge, 1 - p + edge, nv);
      FS.veg[i] = p + (thr - p) * resolve;
    }
  }

  /* 12-month appearance: per cell colour + texture weights (stride 15):
     0–2 ground r g b (soil + herb layer, no tree crowns) | 3 tree cover | 4 desert | 5 rock | 6 snow | 7 wet pools |
     8 autumn variegation | 9 frozen water | 10–12 crown r g b | 13 conifer share | 14 dominant rock type (0–4) |
     15 σ of the sub-grid snow pack (log-normal, from the CV) | 16 snow drift / shelter / cornice | 17 wind direction (rad) |
     18 mean SWE (mm) | 19 snow load on the crowns (0–1) | 20 snow freshness (0 old … 1 new) | 21 leafless share of the crowns
     V3.4 (SPEC 6.4): crowns are drawn by L6 as discrete opaque elements whose spacing follows the tree cover, so the
     ground colour no longer contains the crowns. Vegetation in six types (annual grasses, perennial grasses / meadows,
     evergreen broadleaf, deciduous broadleaf, evergreen conifer, shrubs) mixed by climate × soil × slope and a
     multi-scale mosaic (15–40 / 3–8 / 0.5–2 km patches); the biome is only the prior. Southern-hemisphere phenology:
     the seasonal phase is shifted by 6 months with weight ½(1 − tanh(φ/12°)) (Zhang et al. 2003). */
  const STRIDE = 22;
  const PAL = {
    ice: [224, 230, 238], rock: [124, 114, 104], desert: [196, 170, 126], rain: [30, 62, 34], lava: [58, 52, 52], scoria: [104, 84, 74],
    taiga: [[40, 58, 48], [34, 58, 42], [38, 56, 46], [44, 56, 52]],
    tFresh: [120, 156, 72], tDeep: [52, 86, 40], tAut: [168, 104, 42], tBare: [108, 96, 80],
    agGreen: [134, 162, 70], agGold: [206, 176, 96], agDorm: [156, 140, 102],
    pgGreen: [70, 108, 50], pgDry: [104, 116, 66], pgDorm: [112, 106, 80],
    shGreen: [108, 114, 80], shAut: [150, 98, 70], shDorm: [118, 110, 94],
    wGreen: [74, 104, 58], wBrown: [118, 104, 72], wFrozen: [150, 150, 140],
  };
  // bedrock colours (V3.4, SPEC 6.3): granite light pinkish grey, basalt black-brown, sandstone ochre / red-brown,
  // limestone cream white, schist blue-green grey
  const ROCKC = [[176, 164, 158], [64, 60, 62], [164, 128, 96], [214, 206, 184], [98, 110, 110]];
  const mixc = (o, a, b, t) => { o[0] = a[0] + (b[0] - a[0]) * t; o[1] = a[1] + (b[1] - a[1]) * t; o[2] = a[2] + (b[2] - a[2]) * t; return o; };
  const SOILC = { fert: [104, 86, 64], wetSoil: [84, 72, 56], gravel: [150, 140, 118] };
  // multi-scale mosaic noise (cached per field set): 0 moisture patches, 1–3 tree-species patches, 4 rock-type noise,
  // 5 disturbance, 6 local climate jitter
  function mosaic(FS) {
    if (FS._mos) return FS._mos;
    const n = FS.w * FS.h, fw = FS.w, cs = FS.cs || 1, x0 = FS.x0 || 0, y0 = FS.y0 || 0, km = FS.km || 1, cellKm = cs * km;
    const nz = Lab.Noise((FS.seed || 1) + 8181), out = new Float32Array(n * 7);
    // an octave the grid cannot resolve fades to its mean (no aliasing on the coarse whole-map grid)
    const res = (L) => 1 - smooth(2.2, 0.9, L / cellKm);
    const gL = res(25), gM = res(5), gS = res(1.1);
    const fL = km / 25, fM = km / 5, fS = km / 1.1;
    // V3.4.2a (SPEC 11): an octave whose weight is exactly 0 at this cell size is not evaluated, and water cells
    // (appearance never reads their mosaic) are skipped
    const uL = gL !== 0, uM = gM !== 0, uS = gS !== 0, Hm = FS.H;
    for (let i = 0; i < n; i++) {
      if (Hm[i] <= 0) continue;
      const bx = x0 + ((i % fw) + 0.5) * cs - 0.5, by = y0 + (((i / fw) | 0) + 0.5) * cs - 0.5, o = i * 7;
      const wx = uM ? bx + 0.6 * gM * nz.n2(bx * fM + 3.1, by * fM) : bx, wy = uM ? by + 0.6 * gM * nz.n2(bx * fM, by * fM + 7.7) : by; // domain warp
      out[o] = (uL ? 0.55 * gL * nz.n2(wx * fL, wy * fL) : 0) + (uM ? 0.3 * gM * nz.n2(wx * fM + 11, wy * fM) : 0) + (uS ? 0.25 * gS * nz.n2(wx * fS - 4, wy * fS + 9) : 0);
      for (let k = 1; k < 4; k++) out[o + k] = (uM ? 0.6 * gM * nz.n2(wx * fM * 0.8 + 37 * k, wy * fM * 0.8 - 13 * k) : 0) + (uL ? 0.4 * gL * nz.n2(wx * fL + 21 * k, wy * fL) : 0);
      out[o + 4] = (uM ? 0.6 * gM * nz.n2(wx * fM * 1.3 - 51, wy * fM * 1.3) : 0) + (uS ? 0.4 * gS * nz.n2(wx * fS + 77, wy * fS - 3) : 0);
      // 5 disturbance (fire / windthrow / landslide scars, 3–8 km patches with ragged edges), 6 local climate jitter
      out[o + 5] = (uM ? 0.7 * gM * nz.n2(wx * fM * 1.1 + 91, wy * fM * 1.1 - 44) : 0) + (uS ? 0.3 * gS * nz.n2(wx * fS * 0.8 - 17, wy * fS * 0.8 + 61) : 0);
      out[o + 6] = (uL ? 0.65 * gL * nz.n2(wx * fL * 0.9 - 63, wy * fL * 0.9 + 25) : 0) + (uM ? 0.35 * gM * nz.n2(wx * fM * 0.7 + 5, wy * fM * 0.7 + 83) : 0);
    }
    FS._mos = out;
    return out;
  }
  function appearance(FS, mi) {
    const n = FS.w * FS.h, out = new Float32Array(n * STRIDE), w = new Float32Array(NB), kz = FS.kz, fw = FS.w;
    const tmp = [0, 0, 0], tmp2 = [0, 0, 0], tA = [0, 0, 0], tB = [0, 0, 0], acc = new Float32Array(9);
    const FC = [0, 0, 0], HC = [0, 0, 0], SC = [0, 0, 0], RC = [0, 0, 0];
    const MOS = mosaic(FS), cs = FS.cs || 1, y0 = FS.y0 || 0;
    const vegT = new Uint8Array(n), rockT = new Uint8Array(n);
    const phase = (m) => (m >= 2 && m <= 6 ? 0 : m >= 7 && m <= 10 ? 1 : 2); // NH: 0 green-up / summer, 1 senescence, 2 dormancy
    let wN = 1, mos = 0, sp1 = 0, sp2 = 0, sp3 = 0, slpC = 0, sunF = 0, distC = 0;
    // deciduous crown colour for a phase (T: this month's temperature)
    const tempCol = (o, ph, T) => {
      if (ph === 0) return T < 13 ? mixc(o, PAL.tBare, PAL.tFresh, smooth(5, 11, T)) : mixc(o, PAL.tFresh, PAL.tDeep, smooth(13, 19, T));
      if (ph === 2) return mixc(o, PAL.tBare, PAL.tDeep, smooth(9, 14, T)); // leafless unless the winter is subtropical
      const sen = smooth(17, 9, T), fall = smooth(6, 2, T);
      return mixc(o, mixc(tmp, PAL.tDeep, PAL.tAut, sen), PAL.tBare, fall);
    };
    const W6 = new Float32Array(6);
    const one = (m, i, veg, hcov, ta, tc, ai) => {
      const T = FS.Ts[m][i], P = FS.Ps[m][i];
      const mS = (m + 6) % 12, phN = phase(m), phS = phase(mS);
      const ais = (P + FS.S[i] / 12) / Math.max(petM(T), 0.4);
      const grow = smooth(2, 10, T) * smooth(0.25, 0.85, ais);
      const senes = wN * (phN === 1 ? 1 : 0) + (1 - wN) * (phS === 1 ? 1 : 0); // autumn of this hemisphere
      // ---- tree crowns: evergreen broadleaf / deciduous broadleaf / conifer, species patches from the mosaic
      const warm = smooth(2, 8, tc + 2.5 * sp1) * smooth(12, 16, ta + 2 * sp1); // laurel / subtropical evergreen forest (fuzzy, patchy limit)
      const poor = smooth(0.45, 0.15, FS.fert[i]) + 0.6 * smooth(22, 35, slpC);
      let eb = (w[B.RAINFOREST] + w[B.TEMPERATE] * warm + 0.35 * w[B.SAVANNA]) * Math.exp(1.3 * sp1);
      let db = (w[B.TEMPERATE] * (1 - warm) + 0.25 * w[B.TAIGA] * distC) * Math.exp(1.3 * sp2); // birch / aspen pioneers on burns
      let co = (w[B.TAIGA] + (0.35 * Math.min(1, poor) + 0.45 * Math.max(0, -sunF)) * w[B.TEMPERATE] * (1 - warm)) * Math.exp(1.3 * sp3);
      eb = Math.max(0, eb); db = Math.max(0, db); co = Math.max(0, co);
      let fs = eb + db + co;
      if (fs < 0.05) { // trees that seeded in from neighbouring forest (ecotone): the regional forest type by climate
        const bo = smooth(6, 2, ta), tr = smooth(13, 17, ta + 6);
        co = bo; db = (1 - bo) * (1 - tr); eb = (1 - bo) * tr; fs = 1;
      }
      // deciduous colour, hemisphere-blended
      let dc = tA;
      if (wN > 0.995) tempCol(tA, phN, T);
      else if (wN < 0.005) tempCol(tA, phS, T);
      else { tempCol(tA, phN, T); tempCol(tB, phS, T); mixc(tA, tB, tA, wN); }
      const tg = PAL.taiga[MSEASON[m]], tgS = PAL.taiga[MSEASON[mS]];
      FC[0] = (eb * PAL.rain[0] + db * dc[0] + co * (tg[0] * wN + tgS[0] * (1 - wN))) / fs;
      FC[1] = (eb * PAL.rain[1] + db * dc[1] + co * (tg[1] * wN + tgS[1] * (1 - wN))) / fs;
      FC[2] = (eb * PAL.rain[2] + db * dc[2] + co * (tg[2] * wN + tgS[2] * (1 - wN))) / fs;
      const au = senes * smooth(17, 9, T) * (1 - smooth(6, 2, T)) * (db / fs);
      // ---- herb layer: annual (dry) grasses, perennial grasses / meadows / wetland, shrubs
      const dry = smooth(0.8, 0.35, ai), forestW = w[B.TAIGA] + w[B.TEMPERATE] + w[B.RAINFOREST];
      let ag = (w[B.GRASS] * (0.25 + 0.75 * dry) + w[B.SAVANNA] + 0.15 * forestW * dry) * (1 + 0.6 * mos);
      let pg = (w[B.GRASS] * (1 - dry) + 0.6 * forestW * (1 - 0.5 * dry) + 0.5 * w[B.TUNDRA] + 0.04) * (1 - 0.6 * mos);
      let sh = 0.9 * w[B.TUNDRA] + 0.7 * w[B.DESERT] + 0.6 * smooth(0.1, 0.4, ai) * smooth(0.75, 0.4, ai) * (1 - forestW) + 0.35 * smooth(18, 34, slpC) + 0.5 * w[B.TAIGA] * smooth(1, -3, ta);
      sh = (sh + 0.9 * distC * (1 - dry * 0.5)) * Math.exp(0.9 * sp3);
      ag += 0.5 * distC * (0.4 + dry);
      const wet = w[B.WETLAND] * 1.5;
      ag = Math.max(0, ag); pg = Math.max(0, pg); sh = Math.max(0, sh);
      const hs = ag + pg + sh + wet || 1;
      const agC = T < 1 ? PAL.agDorm : mixc(tmp2, mixc(tmp, PAL.agGold, PAL.agGreen, grow), PAL.agGold, 0.45 * senes * (1 - grow));
      const pgC = T < 1 ? PAL.pgDorm : mixc(tB, PAL.pgDry, PAL.pgGreen, smooth(0.15, 0.6, ais) * smooth(0, 6, T));
      HC[0] = (ag * agC[0] + pg * pgC[0]) / hs; HC[1] = (ag * agC[1] + pg * pgC[1]) / hs; HC[2] = (ag * agC[2] + pg * pgC[2]) / hs;
      const shC = T < -2 ? PAL.shDorm : mixc(tmp, PAL.shGreen, PAL.shAut, senes * smooth(12, 4, T) * 0.7);
      HC[0] += (sh * shC[0]) / hs; HC[1] += (sh * shC[1]) / hs; HC[2] += (sh * shC[2]) / hs;
      if (wet) { const wc = T < -1 ? PAL.wFrozen : mixc(tmp, PAL.wBrown, PAL.wGreen, grow); HC[0] += (wet * wc[0]) / hs; HC[1] += (wet * wc[1]) / hs; HC[2] += (wet * wc[2]) / hs; }
      // ---- soil (bare ground) by composition; bedrock coloured by its lithology
      const sf = FS.soilF[i], sc = FS.soilC[i], sr = FS.soilR[i], sv = FS.soilV[i], st = sf + sc + sr + sv || 1;
      const coarseC = mixc(tmp, SOILC.gravel, PAL.desert, smooth(0.5, 0.15, FS.AI[i]) * 0.8 + 0.2 * smooth(0.3, 0.8, FS.beach[i] + FS.sand[i]));
      const volcC = mixc(tmp2, PAL.scoria, PAL.lava, smooth(0.2, 0.7, FS.lava[i]));
      const fertC = mixc(tA, SOILC.fert, SOILC.wetSoil, clamp(0.5 + 0.6 * mos, 0, 1));
      for (let c = 0; c < 3; c++) SC[c] = (fertC[c] * sf + coarseC[c] * sc + RC[c] * sr + volcC[c] * sv) / st;
      // stack: ground = mix(soil, herbs, herb cover)
      let r = SC[0] + (HC[0] - SC[0]) * hcov, g = SC[1] + (HC[1] - SC[1]) * hcov, b = SC[2] + (HC[2] - SC[2]) * hcov;
      if (w[B.ICE]) { r += (PAL.ice[0] - r) * w[B.ICE]; g += (PAL.ice[1] - g) * w[B.ICE]; b += (PAL.ice[2] - b) * w[B.ICE]; }
      const a = FS.ash[i] * 0.12 * (1 - sv); // volcanic ash soils: lusher vegetation
      acc[0] += r * (1 - a); acc[1] += g * (1 + a * 0.4); acc[2] += b * (1 - a); acc[3] += au;
      acc[4] += FC[0]; acc[5] += FC[1]; acc[6] += FC[2]; acc[7] += co / fs; acc[8] += db / fs;
      // dominant vegetation type (for the inspector): trees where the cover is high, else the herb / shrub layer
      W6[0] = ag * hcov * (1 - veg); W6[1] = (pg + wet) * hcov * (1 - veg); W6[2] = (eb / fs) * veg; W6[3] = (db / fs) * veg; W6[4] = (co / fs) * veg; W6[5] = sh * hcov * (1 - veg) / Math.max(0.3, hs / (ag + pg + sh + wet + 1e-6));
    };
    // V3.4.1 (SPEC 6.4): how the snow lies — σ of the log-normal sub-grid pack (Liston 2004) from the L4 CV, the lee
    // shelter (Winstral Sx > 0), cornices on crests just upwind of a sheltered lee, heavy fresh snowfall (smooth, bright),
    // snow age (freshness → albedo), and the snow held on the crowns (Hedstrom & Pomeroy 1998: cold and calm keeps it,
    // warmth and wind unload it)
    const WND = FS.wind || (FS.D0 && FS.D0.wind), WAN = FS.windAnn || (FS.D0 && FS.D0.windAnn);
    const snowWind = (i, m, psn, T, swe, o) => {
      const W = m < 12 ? WND && WND[m] : WAN;
      let u = 0, v = 0;
      if (W) {
        const bx = (FS.x0 || 0) + ((i % fw) + 0.5) * cs - 0.5, by = y0 + (((i / fw) | 0) + 0.5) * cs - 0.5;
        const cx = (bx + 0.5) / CF - 0.5, cy = (by + 0.5) / CF - 0.5;
        u = samp(W.u, CW, CH, cx, cy); v = samp(W.v, CW, CH, cx, cy);
      }
      const sp = hyp2(u, v) + 1e-6, cv = FS.snowCV ? FS.snowCV[i] : 0.4, sx = FS.sx ? FS.sx[i] : 0;
      const xi = i % fw, yi = (i / fw) | 0, dx = Math.round(u / sp), dy = Math.round(v / sp);
      const j = clamp(yi + dy, 0, FS.h - 1) * fw + clamp(xi + dx, 0, fw - 1), sxD = FS.sx ? FS.sx[j] : 0;
      const heavy = smooth(8, 110, psn), shelter = smooth(0.02, 0.2, sx);
      const cornice = smooth(0, 0.06, -sx) * smooth(0.05, 0.2, sxD) * smooth(3, 9, sp);
      out[o + 15] = Math.sqrt(Math.log(1 + cv * cv));
      out[o + 16] = clamp(0.5 * heavy + 0.7 * shelter + 0.7 * cornice - 0.3 * smooth(0.01, 0.15, -sx) * smooth(5, 12, sp), 0, 1);
      out[o + 17] = Math.atan2(v, u);
      out[o + 18] = swe;
      if (m < 12) {
        const calm = 1 - 0.8 * smooth(4, 9, sp);
        out[o + 19] = clamp(Math.max(smooth(5, 40, psn) * smooth(0, -6, T), 0.55 * smooth(20, 100, swe) * smooth(-4, -12, T)) * calm, 0, 1);
        out[o + 20] = clamp((1.5 * psn) / Math.max(swe, 5), 0, 1) * (1 - 0.6 * smooth(-1, 3, T));
      } else { out[o + 19] = 0; out[o + 20] = 0.5; }
    };
    for (let i = 0; i < n; i++) {
      const o = i * STRIDE;
      if (FS.H[i] <= 0) {
        const lk = FS.lake[i] > 0.5;
        if (mi < 12) {
          const Tl = (FS.Ts[mi][i] + FS.Ts[(mi + 11) % 12][i]) / 2; // ice lags the air temperature
          out[o + 9] = lk ? smooth(0, -3, Tl) : smooth(-6, -10, Tl);
        } else {
          let tc = 99;
          for (let m = 0; m < MONTHS; m++) tc = Math.min(tc, FS.Ts[m][i]);
          out[o + 9] = lk ? smooth(-3, -10, tc) * 0.6 : smooth(-12, -18, tc) * 0.6;
        }
        continue;
      }
      let tw = -99, tc = 99, ta = 0;
      for (let m = 0; m < MONTHS; m++) { const t = FS.Ts[m][i]; ta += t; if (t > tw) tw = t; if (t < tc) tc = t; }
      ta /= MONTHS;
      const slp = slopeDeg(FS.GX[i], FS.GY[i], kz);
      slpC = slp;
      const ai = FS.AI[i] * (1 + 0.25 * FS.ash[i]);
      const wetn = wetnessOf(FS.S[i], FS.WET[i], slp, FS.H[i] * ZU, FS.AI[i]);
      const perennial = FS.perm[i] / 255;
      const mo = i * 7;
      mos = MOS[mo]; sp1 = MOS[mo + 1]; sp2 = MOS[mo + 2]; sp3 = MOS[mo + 3];
      const phi = clamp(FS.phiC + (0.5 - (y0 + (((i / fw) | 0) + 0.5) * cs) / GH) * FS.latSpan, -85, 85);
      wN = 0.5 + 0.5 * Math.tanh(phi / 12);
      // V3.4.0b randomizer (SPEC 6.2): the biome is only a prior — the vegetation sees a jittered local climate:
      // ① a smooth ±1.6 °C temperature / ±40 % moisture field (cold-air pools, fog belts, rain shadows below the grid),
      // ② slope aspect: equator-facing slopes warmer and drier, pole-facing slopes cooler and moister (conifers),
      // ③ disturbance patches (fire, windthrow, landslides) that open the canopy into shrub / grass succession,
      // ④ species dominance per stand (log-normal weights) instead of a fixed share per biome
      const gxk = FS.GX[i] * kz, gyk = FS.GY[i] * kz, gl = hyp2(gxk, gyk);
      sunF = gl > 1e-6 ? clamp((-gyk / gl) * Math.sign(phi || 1), -1, 1) * smooth(4, 25, slp) : 0;
      const dT = 1.6 * MOS[mo + 6] + 0.9 * sunF;
      const aiJ = ai * (1 + 0.4 * clamp(mos - 0.6 * MOS[mo + 6], -1, 1)) * (1 - 0.22 * sunF);
      distC = smooth(0.28, 0.55, MOS[mo + 5]);
      memberships(w, ta + dT, tw + dT, tc + dT, tw - tc, aiJ, slp, wetn, Math.max(FS.lava[i], FS.vbare[i] * 0.85), perennial);
      // bedrock lithology: weights × local noise → colour mix and the dominant type
      let rbest = 0, rbw = -1; RC[0] = RC[1] = RC[2] = 0;
      if (FS.rk0) {
        let rt = 0;
        for (let k = 0; k < 5; k++) {
          const wk = FS['rk' + k][i] * (1 + 0.8 * (k === 0 ? MOS[mo + 4] : k === 2 ? -MOS[mo + 4] : 0.5 * Math.sin(MOS[mo + 4] * 6 + k)));
          if (wk > rbw) { rbw = wk; rbest = k; }
          const v = Math.max(0, wk) ** 2;
          RC[0] += ROCKC[k][0] * v; RC[1] += ROCKC[k][1] * v; RC[2] += ROCKC[k][2] * v; rt += v;
        }
        RC[0] /= rt || 1; RC[1] /= rt || 1; RC[2] /= rt || 1;
        if (!rt) { RC[0] = PAL.rock[0]; RC[1] = PAL.rock[1]; RC[2] = PAL.rock[2]; }
      } else { RC[0] = PAL.rock[0]; RC[1] = PAL.rock[1]; RC[2] = PAL.rock[2]; }
      // tree cover with the mosaic: groves / clearings on top of the L4 probability (cover stays in 0…1)
      const veg = clamp(FS.veg[i] * (1 + 0.35 * mos + 0.2 * MOS[mo + 6]) * (1 - 0.8 * distC) + 0.12 * MOS[mo + 2] * FS.veg[i] * (1 - FS.veg[i]) * 4, 0, 1) * (1 - w[B.ICE]);
      // herb cover: climate (water) × soil (fertility, water-holding), thinned on rock / scree and fresh lava; the
      // moisture mosaic opens dry gravel patches and closes wet swards
      const herbPot = (w[B.GRASS] + w[B.SAVANNA] + w[B.TUNDRA] + w[B.WETLAND] + 0.9 * (w[B.TAIGA] + w[B.TEMPERATE] + w[B.RAINFOREST]) + 0.35 * w[B.DESERT]) / Math.max(0.05, 1 - w[B.ICE]);
      const hcov = clamp(herbPot * smooth(0.05, 0.4, FS.AI[i]) * (0.25 + 0.75 * smooth(0.05, 0.5, FS.fert[i])) * (1 - 0.85 * FS.soilR[i]) * (1 - 0.9 * FS.lava[i]) * (1 + 0.55 * mos), 0, 1);
      acc.fill(0);
      let snow, leaf;
      if (mi < 12) {
        one(mi, i, veg, hcov, ta + dT, tc + dT, aiJ);
        snow = Math.max(w[B.ICE] * 0.9, FS.snow[mi][i] / 255);
        leaf = smooth(2, 8, FS.Ts[mi][i]);
        if (snow > 0.01) snowWind(i, mi, FS.Ps[mi][i] * smooth(1.5, -1.5, FS.Ts[mi][i]), FS.Ts[mi][i], FS.swe ? FS.swe[mi][i] : 45 * snow, o);
      } else {
        for (const m of [0, 3, 6, 9]) one(m, i, veg, hcov, ta + dT, tc + dT, aiJ);
        for (let k = 0; k < 9; k++) acc[k] /= 4;
        acc[3] = 0;
        snow = Math.max(w[B.ICE] * 0.9, perennial);
        leaf = 1;
        if (snow > 0.01) snowWind(i, mi, FS.Pann[i] / 12, ta, FS.sweMin ? Math.max(FS.sweMin[i], 120 * w[B.ICE]) : 45 * snow, o);
      }
      const bare = (1 - veg) * (1 - hcov);
      out[o] = acc[0]; out[o + 1] = acc[1]; out[o + 2] = acc[2];
      out[o + 3] = veg; // crown cover (V3.4.1: leafless crowns are see-through, ch 21, instead of sparser)
      out[o + 21] = clamp(acc[8] * (1 - leaf), 0, 1) * (mi < 12 ? 1 : 0);
      out[o + 4] = FS.soilC[i] * bare + w[B.SAVANNA] * 0.2 * (1 - veg); // sand / gravel texture
      out[o + 5] = (FS.soilR[i] + FS.soilV[i] * 0.6) * bare + w[B.TUNDRA] * 0.2; // rock texture
      out[o + 6] = snow;
      out[o + 7] = w[B.WETLAND];
      out[o + 8] = acc[3] * veg;
      out[o + 10] = acc[4]; out[o + 11] = acc[5]; out[o + 12] = acc[6]; out[o + 13] = acc[7];
      out[o + 14] = rbest;
      let vb = 0;
      for (let k = 1; k < 6; k++) if (W6[k] > W6[vb]) vb = k;
      vegT[i] = vb; rockT[i] = rbest;
    }
    FS.vegT = vegT; FS.rockT = rockT;
    return out;
  }
  /* ======================= initial place names (shared label list; not settlements) ======================= */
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
  function placeNames(D) {
    const { H, land, lake, rng } = D;
    const sea = new Uint8Array(N);
    for (let i = 0; i < N; i++) sea[i] = land[i] || lake[i] ? 0 : 1;
    D.WD = Lab.distField(land, GW, GH);
    D.LD = Lab.distField(sea, GW, GH);
    const LD = D.LD, WD = D.WD;
    const names = nameGen(rng);
    D.names = names;
    // initial place names: active volcanoes, highest summits, the land mass, open seas (no settlements: Layer 5 is reserved)
    const places = [];
    const peaks = [];
    for (let y = 8; y < GH - 8; y += 2)
      for (let x = 8; x < GW - 8; x += 2) {
        const h = H[y * GW + x];
        if (h < 0.45) continue;
        let top = true;
        for (let q = -6; q <= 6 && top; q += 2) for (let p = -6; p <= 6; p += 2) if (H[(y + q) * GW + x + p] > h) { top = false; break; }
        if (top && peaks.every((p) => hyp2(p[0] - x, p[1] - y) > 40)) peaks.push([x, y, h]);
      }
    peaks.sort((a, b) => b[2] - a[2]);
    const volc = D.tect.volc.slice().sort((a, b) => b.act - a.act).slice(0, 3);
    for (const v of volc) if (D.H[Math.round(v.y) * GW + Math.round(v.x)] > 0) places.push({ x: v.x, y: v.y, name: names.peak(), kind: 'volcano' });
    for (const [x, y] of peaks.filter((p) => volc.every((v) => hyp2(v.x - p[0], v.y - p[1]) > 20)).slice(0, 3)) places.push({ x, y, name: names.peak(), kind: 'peak' });
    let li = -1, lv = 0;
    for (let i = 0; i < N; i++) if (LD[i] > lv) { lv = LD[i]; li = i; }
    if (li >= 0) places.push({ x: li % GW, y: ((li / GW) | 0) + 9, name: names.island(), kind: 'region' });
    const used = [];
    for (let k = 0; k < 2; k++) {
      let bi = -1, bd = 0;
      for (let y = 24; y < GH - 24; y += 3)
        for (let x = 40; x < GW - 40; x += 3) {
          const i = y * GW + x, far = used.length ? Math.min(...used.map(([ux, uy]) => hyp2(ux - x, uy - y))) : 99;
          const v = Math.min(WD[i], 16) + Math.min(far, 70) * 0.12;
          if (WD[i] > 8 && far > 60 && v > bd) { bd = v; bi = i; }
        }
      if (bi < 0) break;
      used.push([bi % GW, (bi / GW) | 0]);
      places.push({ x: bi % GW, y: (bi / GW) | 0, name: names.sea(), kind: 'sea' });
    }
    D.places0 = places;
  }
  /* ======================= L5 人間地理 — reserved interface (ver 3.0: empty) =======================
     Contract for V4.0: habitability U (0…1 per base cell), settlement index CI per cell, cities[{x,y,name,size,port,ang,cap}],
     roads[[x,y]…], routes[[x,y]…]. ver 3.0 fills them empty so every reader (aerial farmland / towns, old-map roads and
     sea routes) draws nothing. */
  function L5_human(D) {
    Object.assign(D, { cities: [], roads: [], routes: [], U: new Float32Array(N), CI: new Uint8Array(N), L5: { reserved: true } });
  }

  /* ======================= layer functions (one-way DAG) ======================= */
  // L0 空間基盤: map size, scale factors, latitude; L1 provides the uplift field U0 the size draws from
  const phiOf = (opt) => clamp(Number.isFinite(opt.latDeg) ? opt.latDeg : 42, -75, 75);
  function L0_space(seed, opt) {
    const U0 = uplift(seed, opt.terrain, opt.dyn);
    const lr = LMAP[U0.type], Lx = Math.round(U0.rng.range(lr[0], lr[1]) / 10) * 10;
    const km = Lx / GW;
    const D = { seed, type: U0.type, sub: !!U0.sub, rng: U0.rng, H: U0.H, w: GW, h: GH, x0: 0, y0: 0, cs: 1, km, Lx };
    // effective slope factor: dz/dx (m/m) per H-gradient, with the DEM-resolution scaling of slope (∝ res^-0.4)
    D.kz = clamp(4 * Math.pow(km, -0.6), 1.4, 8);
    D.dyn = opt.dyn;
    D.latSpan = (GH * km) / 111;
    D.phiC = phiOf(opt); // −75° (75°S) … +75° (75°N)
    // relief scales with the land mass (a 100 km island rarely tops ~3 km)
    D.hScale = { island: 0.62, archi: 0.72, bay: 0.72, coast: 0.62, strait: 0.62, continent: 0.65 }[D.type];
    D.U0 = U0; D.landR = U0.landR; D.emask = U0.emask; // emask: independent continent only (else null)
    return D;
  }
  // Eustatic correction (V3.2): plate uplift and trenches move the coast after the land threshold was set. If the
  // land fraction left the type's target band D.landR, shift the lowlands toward the nearest band edge:
  // h' = h − q·w(h), w(h) = 1 / (1 + (h/0.25)²) (lowlands move, summits barely), q = h_q / w(h_q) where h_q is the
  // elevation quantile at the wanted fraction (|q| ≤ 0.3 keeps h' monotone in h). No band → nothing changes.
  function seaLevelBand(D) {
    if (!D.landR) return;
    const H = D.H, em = D.emask, w = (h) => 1 / (1 + (h / 0.25) ** 2);
    // V3.2.1: aim 4.5 points inside the band (glacial carving, the rim and L3 estuaries still nibble the coast), and
    // repeat once: with the drowned rim held down (em < 1 is never lifted) one shift can fall short
    const lo = D.landR[0] + 0.045, hi = D.landR[1] - 0.01;
    for (let it = 0; it < 2; it++) {
      let land = 0;
      for (let i = 0; i < N; i++) if (H[i] > 0) land++;
      const f = land / N, want = clamp(f, lo, hi);
      if (Math.abs(want - f) < 0.005) return;
      const sorted = Float32Array.from(H).sort(), hq = sorted[clamp(Math.floor(N * (1 - want)), 0, N - 1)];
      const q = clamp(hq / w(hq), -0.3, 0.3);
      for (let i = 0; i < N; i++) H[i] -= q * w(H[i]) * (q < 0 && em ? em[i] : 1); // never lift the drowned rim
    }
  }
  // independent continent: the warped drowned rim stays sea after uplift / erosion / the sea-level band
  function edgeRim(D) {
    const em = D.emask;
    if (!em) return;
    for (let i = 0; i < N; i++) if (em[i] < 1 && D.H[i] > -0.35) D.H[i] = Math.min(D.H[i], -0.35 + (D.H[i] + 0.35) * em[i]);
  }
  const refreshLand = (D) => {
    D.land = new Uint8Array(N);
    for (let i = 0; i < N; i++) D.land[i] = D.H[i] > 0 ? 1 : 0;
    D.Dsea = Lab.distField(u8map(D.land, (l) => 1 - l), GW, GH);
    gradients(D);
  };
  // L1 地殻・地形: plates, volcanoes, craton / orogen / plateau / foreland, droplet erosion
  // ───────────── V3.2.1 非プレート境界起源の地形 (SPEC 3.7) ─────────────
  // Seven landforms that do not come from the plate boundaries, placed in spatially separate domains (a candidate is
  // rejected if its disc overlaps a volcano or an earlier domain). ①②③⑤⑥⑦ run before the droplet erosion so the
  // erosion weathers them; ④ (glacial) runs after it. Own RNG / noise streams: the V3.2 plates are unchanged.
  function landforms(D, opt) {
    const H = D.H, R = D.R, km = D.km, L = D.Lx, dyn = opt.dyn, em = D.emask, T = D.tect;
    const rg = Lab.RNG((D.seed ^ 0x3c6ef372) >>> 0), nz = Lab.Noise(D.seed + 3301);
    const featBlock = new Float32Array(N), featGraben = new Uint8Array(N), featFold = new Float32Array(N);
    const featDome = new Float32Array(N), featCuesta = new Float32Array(N), featInsel = new Float32Array(N), featCrater = new Float32Array(N);
    const craters = [];
    const sea = new Uint8Array(N);
    for (let i = 0; i < N; i++) sea[i] = H[i] <= 0 ? 1 : 0;
    const LD = Lab.distField(sea, GW, GH); // cells from the sea
    const doms = T.volc.map((v) => ({ x: v.x, y: v.y, R: v.R * 1.2 }));
    const free = (x, y, Rc) => doms.every((d) => hyp2(x - d.x, y - d.y) > 0.85 * (Rc + d.R));
    // best of 90 random land cells under a score (score null = inadmissible; null if none is admissible)
    const pick = (Rc, minLD, score) => {
      let best = null, bs = -1e9;
      for (let k = 0; k < 90; k++) {
        const x = rg.int(0, GW - 1), y = rg.int(0, GH - 1), i = y * GW + x;
        if (H[i] <= 0 || LD[i] < minLD || !free(x, y, Rc)) continue;
        const s0 = score(i);
        if (s0 === null) continue; // inadmissible centre
        const s = s0 + 0.25 * rg();
        if (s > bs) { bs = s; best = { x, y, i }; }
      }
      return best;
    };
    const up = (i, dh) => (dh > 0 && em ? dh * em[i] : dh); // the independent continent's drowned rim is not lifted
    const box = (cx, cy, Rc, f) => {
      const r = Math.ceil(Rc);
      for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(GH - 1, Math.ceil(cy + r)); y++)
        for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(GW - 1, Math.ceil(cx + r)); x++) f(x, y, y * GW + x);
    };
    const CONVL = (i) => T.btype[i] === 1 || T.btype[i] === 4;
    const zU = (m) => m / ZU;
    // ③ mantle-plume dome + trap great escarpment (Cox 1989; Ollier 1985)
    if (L >= 400 && rg() < 0.55) {
      const nd = D.type === 'continent' && rg() < 0.3 ? 2 : 1;
      for (let n = 0; n < nd; n++) {
        const Rk = clamp(0.16 * L * rg.range(0.85, 1.1), 80, 650), Rc = Rk / km;
        const c = pick(Rc, 0.25 * Rc, (i) => (D.craton ? D.craton[i] : 0) + Math.min(1, Math.abs(T.sdist[i]) / (2.2 * Rk)) - (T.btype[i] && Math.abs(T.sdist[i]) < 0.8 * Rk ? 1.5 : 0));
        if (!c) continue;
        doms.push({ x: c.x, y: c.y, R: Rc });
        const crest = zU(rg.range(1200, 2800)), el = rg.range(1, 1.4), th = rg() * 6.2832, ct = Math.cos(th), st = Math.sin(th);
        const nT = rg.int(2, 3), nC = rg.int(4, 8), ph = rg() * 6.2832, cw = rg.range(0.06, 0.1);
        box(c.x, c.y, Rc * 1.05 * el, (x, y, i) => {
          const dx = x - c.x, dy = y - c.y, a1 = (dx * ct + dy * st) / (Rc * el), a2 = (-dx * st + dy * ct) / Rc;
          const r = hyp2(a1, a2) * (1 + 0.1 * nz.fbm(x / Rc * 2.2 + 7, y / Rc * 2.2, 2));
          if (r >= 1) return;
          const q = (Math.min(r, 0.65) / 0.65) * nT, k = Math.floor(q); // 2–3 soft-step trap terraces
          let p = 1 - (0.32 / nT) * (k + smooth(0.62, 0.98, q - k));
          p *= smooth(0.95, 0.65, r); // the great escarpment r ∈ [0.65, 0.95]
          const ang = Math.atan2(a2, a1); // 4–8 radial canyons cutting the plateau rim
          let cn = 0;
          for (let j = 0; j < nC; j++) { let da = Math.abs(ang - ph - (j * 6.2832) / nC + 0.25 * nz.n2(r * 3, j)) % 6.2832; da = Math.min(da, 6.2832 - da); cn = Math.max(cn, Math.exp(-(((da * r) / cw) ** 2))); }
          p *= 1 - 0.55 * cn * smooth(0.25, 0.75, r);
          const w = smooth(-0.04, 0.02, H[i]);
          H[i] += up(i, w * crest * p);
          const m = smooth(1, 0.85, r);
          featDome[i] = Math.max(featDome[i], m * w);
          R[i] = Math.max(R[i], 0.72 * m);
        });
      }
    }
    // ① tilted fault blocks / Basin & Range (Stewart 1978; Burbank & Anderson 2011)
    if (L >= 250 && rg() < 0.65) {
      const nb = rg() < 0.5 ? 1 : 2, lam = Math.max(28, 5.5 * km);
      for (let n = 0; n < nb; n++) {
        const Rk = rg.range(0.08, 0.15) * L, Rc = Rk / km; // V3.3.1: 0.08–0.15·L_map (was 0.15–0.26)
        const c = pick(Rc, 0.15 * Rc, (i) => (T.btype[i] === 2 ? 1 : 0) + (CONVL(i) && T.sdist[i] > 1.3 * Math.max(150, 12.5 * km) ? 0.8 : 0) + (D.craton && D.craton[i] > 0.15 && D.craton[i] < 0.85 ? 0.6 : 0));
        if (!c) continue;
        doms.push({ x: c.x, y: c.y, R: Rc });
        const th = rg() * 3.1416, top = zU(Math.min(1650, 450 + 1200 * (0.25 + 0.75 * dyn) * rg.range(0.75, 1)));
        // V3.3.1: sub-blocks = cells of a warped grid of size 3.2·λ_b; each has its own strike θ + (±18°) and
        // wavelength (0.65–1.45)·λ_b from a hash of the cell index; a dropout mask lets blocks die out into flats
        const sbs = 3.2 * lam, hsh = (a, b, k) => { const v = Math.sin(a * 127.1 + b * 311.7 + k * 74.7 + n * 19.3 + (D.seed % 9973)) * 43758.5453; return v - Math.floor(v); };
        box(c.x, c.y, Rc, (x, y, i) => {
          const h = H[i];
          if (h <= 0) return;
          const r = hyp2(x - c.x, y - c.y) / Rc + 0.15 * nz.fbm(x / Rc * 2 + 1.3, y / Rc * 2 + 4.4, 2);
          if (r >= 1) return;
          const X = x * km, Y = y * km;
          const ci = Math.floor((X + 0.35 * sbs * nz.n2(X / sbs + 0.5, Y / sbs)) / sbs), cj = Math.floor((Y + 0.35 * sbs * nz.n2(X / sbs, Y / sbs + 7.5)) / sbs);
          const th2 = th + (hsh(ci, cj, 1) * 2 - 1) * 0.314, lm = lam * (0.65 + 0.8 * hsh(ci, cj, 2)), ct = Math.cos(th2), st = Math.sin(th2);
          const al = (-X * st + Y * ct) / lm;
          const seg = Math.floor(al / 2.6 + 0.6 * nz.n2(al * 0.2, 3.3)); // along-strike segments, en-echelon offsets
          const u = (X * ct + Y * st) / lm + 0.37 * seg + hsh(ci, cj, 3);
          let f = u + 0.18 * nz.fbm(u * 0.35, al * 0.35, 2);
          f -= Math.floor(f);
          const S = f < 0.22 ? f / 0.22 : (1 - f) / 0.78; // steep scarp, gentle back-tilted slope
          const drop = smooth(-0.12, 0.18, nz.fbm(X / (2.2 * lam) + 9.1, Y / (2.2 * lam) + 2.7, 2)); // intermittent blocks
          const env = smooth(1, 0.6, r) * drop, amp = 0.6 + 0.4 * (0.5 + 0.5 * nz.n2(al * 0.4, seg * 1.7));
          const hb = Math.max(zU(15), 0.55 * h); // flat graben / bolson floor
          H[i] = h + up(i, env * (hb + top * amp * smooth(0.28, 1, S) - h));
          featBlock[i] = env;
          if (S < 0.28 && env > 0.35) featGraben[i] = 1;
        });
      }
    }
    // ② parallel fold belt (Zagros / Jura type; Davis, Reynolds & Kluth 2011)
    if (L >= 250 && rg() < 0.65) {
      const nf = rg() < 0.5 ? 1 : 2, lam = Math.max(18, 3.8 * km);
      for (let n = 0; n < nf; n++) {
        const nr = rg.int(3, 7), Rb = (nr * lam) / 2 / km, Ra = Math.max(2.5 * Rb, (rg.range(0.16, 0.28) * L) / km);
        const c = pick(Ra, 0.1 * Rb, (i) => (D.fore ? 1.2 * D.fore[i] : 0) + (CONVL(i) && T.sdist[i] > 0.8 * Math.max(150, 12.5 * km) && T.sdist[i] < 3.5 * Math.max(150, 12.5 * km) ? 0.9 : 0) + (D.oldOrog && D.oldOrog[i] > 0.3 ? 0.7 : 0));
        if (!c) continue;
        doms.push({ x: c.x, y: c.y, R: Ra });
        // strike ∥ the plate boundary (compression ⟂ to it): the across-strike axis is ∇s_dist
        const ix = clamp(c.x, 2, GW - 3), iy = clamp(c.y, 2, GH - 3), sd = T.sdist;
        let gx = sd[iy * GW + ix + 2] - sd[iy * GW + ix - 2], gy = sd[(iy + 2) * GW + ix] - sd[(iy - 2) * GW + ix];
        if (!(hyp2(gx, gy) > 1e-6)) { const a = rg() * 6.2832; gx = Math.cos(a); gy = Math.sin(a); }
        const gl = hyp2(gx, gy), ct = gx / gl, st = gy / gl;
        const top = zU(rg.range(500, 1900) * (0.6 + 0.4 * dyn));
        box(c.x, c.y, Ra, (x, y, i) => {
          const h = H[i];
          if (h <= 0) return;
          const dx = x - c.x, dy = y - c.y, a = (dx * ct + dy * st) / Rb, b = (-dx * st + dy * ct) / Ra;
          const r = hyp2(a, b) + 0.12 * nz.fbm(x / Ra * 3 + 2.2, y / Ra * 3, 2);
          if (r >= 1) return;
          const X = x * km, Y = y * km, al = (-X * st + Y * ct) / lam;
          const uw = (X * ct + Y * st) / lam + 0.9 * nz.fbm(al * 0.12 + 5.5, 1.7, 2) + 0.15 * nz.n2(al * 0.5, 8.8); // wavy, hairpin bends
          const fold = Math.pow(0.5 + 0.5 * Math.cos(6.2832 * uw), 1.4);
          const env = smooth(1, 0.55, r), hard = 0.55 + 0.45 * smooth(0.35, 0.7, R[i]); // competent / incompetent beds
          const plunge = smooth(0, 0.35, 1 - Math.abs(b)); // anticlines plunge out at the belt ends
          H[i] = h + up(i, env * (Math.max(0.6 * h, zU(60)) + top * hard * fold * plunge - h));
          featFold[i] = env;
        });
      }
    }
    // ⑥ inselbergs (Twidale & Vidal Romani 2005)
    if (L >= 300 && rg() < 0.65) {
      const ncl = rg.int(1, 2), Rcl = clamp(0.04 * L, 40, 250) / km;
      const plain = (i) => { const z = H[i] * ZU; return z >= 40 && z <= 320; };
      const gentle = (x, y) => { const i = y * GW + x; if (x < 1 || y < 1 || x > GW - 2 || y > GH - 2) return false; return hyp2(H[i + 1] - H[i - 1], H[i + GW] - H[i - GW]) * ZU / (2 * km) < 6; };
      for (let n = 0; n < ncl; n++) {
        let c = null;
        for (let k = 0; k < 4 && !c; k++) c = pick(Rcl, 2, (i) => (plain(i) ? 1 + (D.craton ? 0.6 * D.craton[i] : 0) : null)); // plains are rare on rugged maps: up to 4×90 draws
        if (!c) continue;
        doms.push({ x: c.x, y: c.y, R: Rcl });
        for (let k = 0, nk = rg.int(3, 7); k < nk; k++) {
          const a = rg() * 6.2832, d = Math.sqrt(rg()) * Rcl, x0 = Math.round(c.x + d * Math.cos(a)), y0 = Math.round(c.y + d * Math.sin(a));
          if (x0 < 1 || y0 < 1 || x0 > GW - 2 || y0 > GH - 2 || !plain(y0 * GW + x0) || !gentle(x0, y0)) continue;
          const rc = clamp(rg.range(6, 18), 1.4 * km, 3.2 * km) / km, hz = zU(rg.range(180, 550)), el = rg.range(1, 1.5), th = rg() * 3.1416;
          box(x0, y0, rc * el * 1.1, (x, y, i) => {
            const dx = x - x0, dy = y - y0, a1 = (dx * Math.cos(th) + dy * Math.sin(th)) / el, a2 = -dx * Math.sin(th) + dy * Math.cos(th);
            const r = (hyp2(a1, a2) / rc) * (1 + 0.12 * nz.n2(x * 0.7 + k * 3.1, y * 0.7));
            if (r >= 1 || H[i] <= 0) return;
            H[i] += up(i, hz * Math.pow(1 - r * r, 0.45));
            R[i] = Math.max(R[i], 0.92);
            featInsel[i] = Math.max(featInsel[i], smooth(1, 0.7, r));
          });
        }
      }
    }
    // ═════════════ V3.2.2 (SPEC 3.8): non-plate landform groups 2–5 (pre-erosion part) + exclusive landmarks ═════════════
    // λ floor: every new periodic form keeps a wavelength ≥ 2.2 cells (Nyquist on the 384 × 288 grid)
    const lamF = (l) => Math.max(l, 2.2 * km);
    const featBadland = new Float32Array(N), featBajada = new Float32Array(N), featStructDom = new Uint8Array(N);
    const featAridWind = new Uint8Array(N), featGlacDep = new Uint8Array(N), featLandmark = new Uint8Array(N);
    const slp = new Float32Array(N); // slope (°) of the current relief
    for (let y = 1; y < GH - 1; y++)
      for (let x = 1; x < GW - 1; x++) { const i = y * GW + x; slp[i] = Math.atan((hyp2(H[i + 1] - H[i - 1], H[i + GW] - H[i - GW]) * ZU) / (2000 * km)) * 57.2958; }
    const phiY = Float32Array.from({ length: GH }, (_, y) => latAt(D, y));
    const zELA = (y) => clamp(4600 * (1 - smooth(15, 68, Math.abs(phiY[y]))) - 200, 0, 4600); // = ④ (DAG: L0 φ only)
    const used = (i) => featBlock[i] > 0.35 || featFold[i] > 0.35 || featDome[i] > 0.35 || featInsel[i] > 0.4 || featCrater[i] > 0.3 || featStructDom[i] || featAridWind[i] || featBadland[i] > 0.35 || featBajada[i] > 0.35 || featLandmark[i];
    const tries = (Rc, minLD, score) => { let c = null; for (let k = 0; k < 4 && !c; k++) c = pick(Rc, minLD, score); return c; };
    // ── G4-1 eroded structural dome (Black Hills type; Davis, Reynolds & Kluth 2011; Thornbury 1969)
    if (L >= 300 && rg() < 0.55) {
      const Rk = clamp(0.11 * L, 35, 220), Rc = Math.max(Rk / km, 7);
      const c = tries(Rc, 0.4 * Rc, (i) => (D.craton ? (D.craton[i] > 0.1 && D.craton[i] < 0.9 ? 1 : 0.4 * D.craton[i]) : 0) - (T.btype[i] && Math.abs(T.sdist[i]) < Rk * 1.2 ? 1 : 0) - (H[i] * ZU > 1500 ? 1 : 0));
      if (c) {
        doms.push({ x: c.x, y: c.y, R: Rc * 1.2 });
        const top = zU(rg.range(650, 1850)), el = rg.range(1, 1.45), th = rg() * 3.1416, ct = Math.cos(th), st = Math.sin(th), nr = rg.int(2, 3);
        box(c.x, c.y, Rc * el * 1.05, (x, y, i) => {
          if (H[i] <= 0) return;
          const dx = x - c.x, dy = y - c.y, a1 = (dx * ct + dy * st) / (Rc * el), a2 = (-dx * st + dy * ct) / Rc;
          const r = hyp2(a1, a2) * (1 + 0.08 * nz.fbm(x * 0.15 + 2.3, y * 0.15, 2));
          if (r >= 1) return;
          // crystalline core (r < 0.32), racetrack valley (0.32–0.42), nr hogback / cuesta rings: gentle inward dip slope,
          // steep outward scarp
          let p = r < 0.32 ? 0.85 + 0.15 * (1 - (r / 0.32) ** 2) : 0.22 * smooth(0.42, 0.32, r), ridge = 0;
          for (let k = 0; k < nr; k++) {
            const w = 0.5 / nr, q = (r - 0.44 - k * w) / w;
            if (q >= 0 && q < 1) ridge = Math.max(ridge, (0.7 - 0.18 * k) * (q < 0.8 ? q / 0.8 : (1 - q) / 0.2));
          }
          p = Math.max(p, ridge);
          const env = smooth(1, 0.86, r);
          H[i] += up(i, env * top * p);
          R[i] = r < 0.32 ? Math.max(R[i], 0.88) : ridge > 0.3 ? Math.max(R[i], 0.78) : r < 0.44 ? Math.min(R[i], 0.3) : R[i];
          if (r < 0.95) featStructDom[i] = 1;
        });
      }
    }
    // ── G4-2 hogbacks along the orogen front (steeply dipping beds; Davis, Reynolds & Kluth 2011)
    // front belt: the foreland edge (fore) or the orogen's foothills (plate uplift U_t ≈ 150–1,500 m)
    const front = (i) => (CONVL(i) ? Math.max(D.fore ? smooth(0.04, 0.22, D.fore[i]) : 0, smooth(150, 400, T.Ut[i]) * smooth(1500, 900, T.Ut[i])) : 0);
    if (rg() < 0.6) {
      const Rh = clamp(0.12 * L, 30, 400) / km, lam = lamF(Math.max(10, 2.4 * km));
      const c = tries(Rh, 1, (i) => (front(i) > 0.5 ? 1 + front(i) : null));
      if (c) {
        doms.push({ x: c.x, y: c.y, R: Rh });
        const top = zU(rg.range(250, 750));
        box(c.x, c.y, Rh, (x, y, i) => {
          if (H[i] <= 0 || !CONVL(i) || featStructDom[i]) return;
          const r = hyp2(x - c.x, y - c.y) / Rh;
          if (r >= 1) return;
          let q = T.sdist[i] / lam + 0.12 * nz.n2(x * 0.08, y * 0.08);
          q -= Math.floor(q);
          const tri = Math.pow(1 - Math.abs(2 * q - 1), 1.6); // near-symmetric sharp ridge (both flanks steep)
          const env = smooth(1, 0.7, r) * front(i);
          if (env <= 0) return;
          H[i] += up(i, env * top * tri);
          if (tri > 0.5) R[i] = Math.max(R[i], 0.75);
          if (env > 0.35) featStructDom[i] = 2;
        });
      }
    }
    // ── G3-2 bajada: coalescing alluvial fans along a mountain foot (Bull 1977)
    if (rg() < 0.6) {
      const steep = new Uint8Array(N);
      let ns = 0;
      for (let i = 0; i < N; i++) if (H[i] * ZU > 500 && slp[i] > 4 && (CONVL(i) || featBlock[i] > 0.35)) { steep[i] = 1; ns++; }
      if (ns > 30) {
        const dF = Lab.distField(steep, GW, GH), Lb = Math.max(18, 2.5 * km), Rb = clamp(0.14 * L, 40, 600) / km, lamFan = lamF(Math.max(25, 3.5 * km));
        const c = tries(Rb, 1, (i) => (!steep[i] && dF[i] * km < Lb && H[i] * ZU < 1500 ? 1 + smooth(10, 22, Math.abs(phiY[(i / GW) | 0])) * smooth(44, 32, Math.abs(phiY[(i / GW) | 0])) : null));
        if (c) {
          doms.push({ x: c.x, y: c.y, R: Rb });
          const apex = zU(rg.range(90, 260));
          box(c.x, c.y, Rb, (x, y, i) => {
            if (H[i] <= 0 || steep[i] || x < 1 || y < 1 || x > GW - 2 || y > GH - 2 || used(i)) return;
            const r = hyp2(x - c.x, y - c.y) / Rb, dk = dF[i] * km;
            if (r >= 1 || dk > 3 * Lb) return;
            const gx = dF[i + 1] - dF[i - 1], gy = dF[i + GW] - dF[i - GW], gl = hyp2(gx, gy) || 1;
            const s = (x * -gy + y * gx) / gl * km; // along the mountain foot
            const e = Math.exp(-dk / Lb), env = smooth(1, 0.75, r);
            H[i] += up(i, env * apex * e * (1 + 0.18 * Math.cos((6.2832 * s) / lamFan + 0.8 * nz.n2(x * 0.05, y * 0.05))));
            featBajada[i] = env * e;
          });
        }
      }
    }
    // ── G3-1 badlands: dense gullies on soft rock (Howard 1994)
    if (rg() < 0.6) {
      const Rb = clamp(0.08 * L, 15, 300) / km, lam = lamF(Math.max(2.5, 2.2 * km));
      const ok = (i) => H[i] > 0 && R[i] < 0.35 && Math.abs(phiY[(i / GW) | 0]) < 48 && slp[i] >= 4 && slp[i] <= 24;
      const c = tries(Rb, 1, (i) => (ok(i) ? 1 : null));
      if (c) {
        doms.push({ x: c.x, y: c.y, R: Rb });
        const Ab = zU(rg.range(60, 180));
        box(c.x, c.y, Rb, (x, y, i) => {
          if (H[i] <= 0 || used(i)) return;
          const r = hyp2(x - c.x, y - c.y) / Rb;
          if (r >= 1 || Math.abs(phiY[y]) >= 48) return;
          const X = (x * km) / lam, Y = (y * km) / lam;
          const nw = nz.n2(X + 0.9 * nz.n2(X * 0.5 + 7, Y * 0.5), Y + 0.9 * nz.n2(X * 0.5, Y * 0.5 + 3)); // high-frequency warp
          const soft = Math.max(0, 1 - R[i]) ** 2 * smooth(0.4, 0.3, R[i]), env = smooth(1, 0.7, r);
          const d = Ab * soft * smooth(4, 22, slp[i]) * Math.pow(1 - Math.min(1, Math.abs(nw)), 1.8) * env;
          if (d <= 0) return;
          H[i] = Math.max(H[i] - d, Math.min(H[i], zU(5)));
          featBadland[i] = env * smooth(0.4, 0.3, R[i]) * smooth(2, 5, slp[i]);
        });
      }
    }
    // ── G5 arid aeolian forms in the subtropical high belt |φ| ∈ [15°, 34°] (L1 approximation of the trade-wind direction)
    const aridOK = (i, y) => H[i] > 0 && Math.abs(phiY[y]) >= 15 && Math.abs(phiY[y]) <= 34 && slp[i] < 3 && H[i] * ZU < 1400;
    const tradeW = (y) => { const s = phiY[y] >= 0 ? 1 : -1; return [-0.94, 0.34 * s]; }; // toward W and the equator (y = south)
    if (L >= 300 && rg() < 0.6) { // ① erg: asymmetric dune trains (Bagnold 1941; Lancaster 1995)
      const Re = clamp(0.12 * L, 30, 500) / km, lam = lamF(Math.max(3.5, 1.6 * km));
      const c = tries(Re, 0.15 * Re, (i) => (aridOK(i, (i / GW) | 0) ? 1 + Math.min(1, LD[i] / Re) : null));
      if (c) {
        doms.push({ x: c.x, y: c.y, R: Re });
        const hd = zU(rg.range(25, 95)), [wx, wy] = tradeW(c.y);
        box(c.x, c.y, Re, (x, y, i) => {
          if (H[i] <= 0 || used(i)) return;
          const r = hyp2(x - c.x, y - c.y) / Re + 0.15 * nz.fbm(x / Re * 2 + 9.1, y / Re * 2, 2);
          if (r >= 1) return;
          const pa = Math.abs(phiY[y]), env = smooth(1, 0.65, r) * smooth(13, 17, pa) * smooth(36, 32, pa) * smooth(6, 2.5, slp[i]) * smooth(1600, 1000, H[i] * ZU);
          if (env <= 0) return;
          const X = x * km, Y = y * km, a = (X * wx + Y * wy) / lam, cc = (-X * wy + Y * wx) / lam;
          let q = a + 0.35 * nz.fbm(cc * 0.25, a * 0.12, 2); q -= Math.floor(q);
          let q2 = a / 0.38 + 0.5 * nz.n2(cc * 0.7, 3.3); q2 -= Math.floor(q2);
          const S = q < 0.78 ? q / 0.78 : (1 - q) / 0.22, S2 = q2 < 0.78 ? q2 / 0.78 : (1 - q2) / 0.22; // stoss / slip face
          H[i] += up(i, env * hd * (0.75 * S + 0.25 * S2 * (0.5 + 0.5 * nz.n2(cc * 0.3, a * 0.3))));
          if (env > 0.35) featAridWind[i] = 1;
        });
      }
    }
    if (L >= 300 && rg() < 0.5) { // ② yardangs on soft rock (Ward & Greeley 1984)
      const Ry = clamp(0.07 * L, 20, 300) / km, lam = lamF(Math.max(2.5, 1.4 * km));
      const c = tries(Ry, 1, (i) => (aridOK(i, (i / GW) | 0) && R[i] < 0.32 ? 1 : null));
      if (c) {
        doms.push({ x: c.x, y: c.y, R: Ry });
        const dep = zU(rg.range(20, 65)), [wx, wy] = tradeW(c.y);
        box(c.x, c.y, Ry, (x, y, i) => {
          if (H[i] <= 0 || used(i)) return;
          const r = hyp2(x - c.x, y - c.y) / Ry;
          if (r >= 1) return;
          const env = smooth(1, 0.7, r) * smooth(0.36, 0.28, R[i]) * smooth(6, 2.5, slp[i]);
          if (env <= 0) return;
          const X = x * km, Y = y * km, a = (X * wx + Y * wy) / (20 * lam), cc = (-X * wy + Y * wx) / lam; // 20 : 1
          const groove = 0.5 - 0.5 * Math.cos(6.2832 * cc + 1.2 * nz.n2(a, cc * 0.33));
          const seg = smooth(0.25, 0.55, 0.5 + 0.5 * nz.n2(a * 1.7 + 4, cc * 0.7));
          H[i] = Math.max(H[i] - env * dep * groove * seg, Math.min(H[i], zU(5)));
          if (env > 0.35) featAridWind[i] = 2;
        });
      }
    }
    // ── G2 ice-sheet deposits around the glacial ELA band (Benn & Evans 2010; Clark et al. 2009; Chorley 1959)
    {
      const ice = new Uint8Array(N);
      let ni = 0;
      for (let y = 0; y < GH; y++) { const ze = zELA(y); for (let x = 0; x < GW; x++) { const i = y * GW + x; if (H[i] * ZU > ze - 350 && H[i] > 0) { ice[i] = 1; ni++; } } }
      if (ni > 20 && rg() < 0.7) { // ① moraine belts: arcs parallel to the ice margin, 2–3 ridges (terminal + recessional)
        const dI = Lab.distField(ice, GW, GH), Dm = Math.max(8, 2.5 * km), sg = Math.max(3, 1.1 * km), Hm = zU(rg.range(35, 110));
        for (let y = 0; y < GH; y++) {
          const ze = zELA(y);
          for (let x = 0; x < GW; x++) {
            const i = y * GW + x, z = H[i] * ZU;
            if (H[i] <= 0 || ice[i] || slp[i] >= 14 || used(i)) continue;
            const dk = dI[i] * km;
            if (dk > 2.6 * Dm + 3 * sg) continue;
            let m = 0;
            for (const f of [1, 1.6, 2.3]) m = Math.max(m, Math.exp(-(((dk - f * Dm) / sg) ** 2)));
            const band = smooth(ze - 900, ze - 700, z) * smooth(ze - 50, ze - 200, z) + smooth(0.5, 1.5, dI[i]) * smooth(3 * Dm, 2 * Dm, dk) * 0.6;
            const hum = clamp(0.5 + 1.2 * nz.fbm(x * 0.35 + 1.7, y * 0.35 + 8.2, 3), 0, 1);
            const d = Math.min(1, band) * m * smooth(14, 9, slp[i]);
            if (d <= 0.02) continue;
            H[i] += up(i, Hm * d * (0.35 + 0.65 * hum));
            if (d > 0.35) featGlacDep[i] = 1;
          }
        }
      }
      // ② drumlin field / ③ kettle domain: deglaciated till plains, |φ| ≥ 46°, 20–350 m
      const till = (i) => { const z = H[i] * ZU; return H[i] > 0 && z >= 20 && z <= 350 && Math.abs(phiY[(i / GW) | 0]) >= 46 && slp[i] < 4; };
      if (L >= 300 && rg() < 0.7) {
        const Rd = clamp(0.12 * L, 30, 450) / km, lam = lamF(Math.max(4.5, 1.8 * km));
        const c = tries(Rd, 1, (i) => (till(i) ? 1 : null));
        if (c) {
          doms.push({ x: c.x, y: c.y, R: Rd });
          let gx = 0, gy = 0; // ice flow = down the regional slope of the domain (else equatorward)
          box(c.x, c.y, Rd, (x, y, i) => { if (x > 0 && y > 0 && x < GW - 1 && y < GH - 1) { gx -= H[i + 1] - H[i - 1]; gy -= H[i + GW] - H[i - GW]; } });
          let gl = hyp2(gx, gy);
          if (gl < 1e-6) { gx = 0; gy = phiY[c.y] >= 0 ? 1 : -1; gl = 1; }
          const fx = gx / gl, fy = gy / gl, hdm = zU(rg.range(18, 48));
          box(c.x, c.y, Rd, (x, y, i) => {
            if (!till(i) || used(i)) return;
            const r = hyp2(x - c.x, y - c.y) / Rd;
            if (r >= 1) return;
            const X = x * km, Y = y * km;
            const cc = (-X * fy + Y * fx) / lam, cr = Math.floor(cc);
            let a = (X * fx + Y * fy) / (3.5 * lam) + 0.5 * (cr & 1) + 0.3 * nz.n2(cr * 1.7, 2.2);
            const fa = a - Math.floor(a) - 0.5, fc = cc - cr - 0.5;
            const rr = hyp2(fa / (fa < 0 ? 0.3 : 0.46), fc / 0.36); // blunt stoss end up-ice, tapering lee tail
            if (rr >= 1) return;
            H[i] += up(i, smooth(1, 0.6, r) * hdm * (0.6 + 0.4 * nz.n2(cr, Math.floor(a) * 1.3)) * Math.pow(1 - rr * rr, 0.8));
            featGlacDep[i] = 2;
          });
        }
      }
      if (L >= 300 && rg() < 0.65) { // ③ kettle domain chosen now, carved right after the droplet erosion
        const Rk = clamp(0.08 * L, 20, 300) / km;
        const c = tries(Rk, 2, (i) => (till(i) ? 1 : null));
        if (c) { doms.push({ x: c.x, y: c.y, R: Rk }); D.ketDom = { x: c.x, y: c.y, R: Rk, dep: rg.range(34, 42) }; }
      }
    }
    // ── exclusive landmark slot (one draw u per map, total 10.5 %; no re-draw when the chosen one cannot be placed)
    const uLM = rg(), lmKind = uLM < 0.035 ? 1 : uLM < 0.06 ? 2 : uLM < 0.085 ? 3 : uLM < 0.105 ? 4 : 0;
    D.landmarkType = 0; // drawn slot (0 = none); landmarkType = the one actually placed
    const edgeOK = (i, Rc) => { const x = i % GW, y = (i / GW) | 0; return Math.min(x, y, GW - 1 - x, GH - 1 - y) >= 1.3 * Rc; };
    if (lmKind === 2 && L >= 300) { // Richat-type multi-ring eroded dome (Matton et al. 2005)
      const nr = rg.int(4, 7), Rc = Math.max(clamp(0.045 * L, 18, 95) / km, 2.2 * nr), Rk = Rc * km;
      const c = tries(Rc, 0.6 * Rc, (i) => (edgeOK(i, Rc) && H[i] * ZU < 1500 ? (D.craton ? D.craton[i] : 0) + 0.5 - slp[i] / 10 : null));
      if (c) {
        doms.push({ x: c.x, y: c.y, R: Rc });
        const Hr = zU(rg.range(220, 580));
        box(c.x, c.y, Rc * 1.05, (x, y, i) => {
          const r = (hyp2(x - c.x, y - c.y) / Rc) * (1 + 0.06 * nz.n2(x * 0.3 + 4, y * 0.3));
          if (r >= 1.05 || H[i] <= 0) return;
          const ring = Math.pow(0.5 + 0.5 * Math.cos(6.2832 * r * nr), 2.5), env = smooth(1.05, 0.9, r);
          H[i] += up(i, Hr * env * (0.3 * (1 - r * r) + 0.7 * ring));
          R[i] = R[i] + env * (0.45 + 0.45 * ring - R[i]);
          featLandmark[i] = 2;
        });
        D.landmarkType = 2; D.landmark = { kind: 2, x: c.x, y: c.y, R_km: Rk };
      }
    } else if (lmKind === 3 && L >= 400) { // incised meander canyon on a plateau / dome (Harden 1990)
      const hl = (0.18 * L) / km, W = Math.max(12, 1.8 * km) / km, lamM = Math.max(40, 9 * km) / km, Am = lamM * rg.range(0.22, 0.35);
      const c = tries(hl * 0.6, 3, (i) => (edgeOK(i, hl * 0.5) ? ((D.plat && D.plat[i] > 0.3) || featDome[i] > 0.35 || featStructDom[i] ? 1.5 : H[i] * ZU > 900 && slp[i] < 6 ? 1 : null) : null));
      if (c) {
        doms.push({ x: c.x, y: c.y, R: hl * 0.6 });
        const dep = zU(rg.range(550, 1400)), th = rg() * 6.2832, ct = Math.cos(th), st = Math.sin(th);
        box(c.x, c.y, hl + Am + W, (x, y, i) => {
          if (H[i] <= 0) return;
          const dx = x - c.x, dy = y - c.y, s = dx * ct + dy * st, v = -dx * st + dy * ct;
          if (Math.abs(s) > hl) return;
          const w = 0.4 * lamM * nz.n2(s / (2 * lamM) + 5, 1.1), yc = Am * Math.sin((6.2832 * s) / lamM) + w;
          const dydx = (Am * 6.2832 / lamM) * Math.cos((6.2832 * s) / lamM), d = Math.abs(v - yc) / Math.sqrt(1 + dydx * dydx);
          if (d >= W) return;
          const t = clamp((d / W - 0.22) / 0.78, 0, 1), f = 1 - (Math.floor(t * 3) + smooth(0.72, 1, t * 3 - Math.floor(t * 3))) / 3; // inner gorge + stepped walls
          const tap = smooth(hl, 0.85 * hl, Math.abs(s));
          H[i] = Math.max(H[i] - dep * f * tap, Math.min(H[i], zU(30)));
          if (f * tap > 0.2) featLandmark[i] = 3;
        });
        D.landmarkType = 3; D.landmark = { kind: 3, x: c.x, y: c.y, R_km: hl * km };
      }
    } else if (lmKind === 4 && L >= 200) { // volcanic neck + radial dyke swarm (Delaney & Pollard 1981)
      const Rn = Math.max(2.5, 1.3 * km) / km, ld = clamp(0.05 * L, 8, 250) / km, wd = Math.max(0.6, 0.7 * km) / km;
      const c = tries(ld, 2, (i) => (edgeOK(i, ld) && H[i] * ZU >= 20 && H[i] * ZU <= 600 && slp[i] < 5 ? 1 : null));
      if (c) {
        doms.push({ x: c.x, y: c.y, R: ld });
        const Hn = zU(rg.range(280, 620)), Hd = zU(rg.range(80, 220)), nd = rg.int(3, 6), a0 = rg() * 6.2832;
        const ang = Array.from({ length: nd }, (_, k) => a0 + (k * 6.2832) / nd + rg.range(-0.35, 0.35));
        box(c.x, c.y, ld * 1.05, (x, y, i) => {
          if (H[i] <= 0) return;
          const dx = x - c.x, dy = y - c.y, r = hyp2(dx, dy);
          let p = Hn * Math.exp(-((r / Rn) ** 3)), dk = 0;
          for (const a of ang) {
            const s = dx * Math.cos(a) + dy * Math.sin(a), e = -dx * Math.sin(a) + dy * Math.cos(a);
            if (s < 0 || s > ld) continue;
            dk = Math.max(dk, Math.exp(-((e / wd) ** 2)) * Math.sqrt(Math.max(0, 1 - (s / ld) ** 2)) * (0.65 + 0.35 * nz.n2(s * 0.4, a * 3)));
          }
          p = Math.max(p, Hd * dk);
          if (p < zU(8)) return;
          H[i] += up(i, p);
          R[i] = Math.max(R[i], 0.95);
          featLandmark[i] = 4;
        });
        D.landmarkType = 4; D.landmark = { kind: 4, x: c.x, y: c.y, R_km: ld * km };
      }
    }
    // ⑦ giant impact crater (Melosh 1989): landmark slot 1 (V3.2.2: 0 ≤ u < 0.035)
    if (lmKind === 1 && L >= 300) {
      const Rc = clamp(clamp(0.055 * L, 15, 160) / km, 3.5, 18), Rk = Rc * km;
      // whole rim inside the map; prefer low relief (plains, plateaus) so the ring is not lost in a mountain range
      const relief = (cx, cy) => {
        let lo = Infinity, hi = -Infinity;
        box(cx, cy, 1.2 * Rc, (x, y, i) => { if (((x + y) & 1) === 0) { lo = Math.min(lo, H[i]); hi = Math.max(hi, H[i]); } });
        return (hi - lo) * ZU;
      };
      const c = pick(Rc * 1.3, 0.5 * Rc, (i) => { const x = i % GW, y = (i / GW) | 0; return Math.min(x, y, GW - 1 - x, GH - 1 - y) < 1.4 * Rc ? null : Math.min(1, LD[i] / (2 * Rc)) - relief(x, y) / 1500; });
      if (c) {
        doms.push({ x: c.x, y: c.y, R: Rc * 1.3 });
        const age = rg.range(0.15, 0.75), kA = 1 - 0.55 * age;
        const rim = zU(rg.range(350, 950)) * kA, tr = zU(rg.range(250, 600)) * kA, pk = zU(rg.range(200, 600)) * kA;
        const nbr = rg.int(1, 3), bph = rg() * 6.2832;
        let hm = 0, nm = 0;
        box(c.x, c.y, Rc, (x, y, i) => { if (hyp2(x - c.x, y - c.y) <= Rc) { hm += H[i]; nm++; } });
        hm = Math.max(hm / Math.max(1, nm), zU(120));
        const ci = [], cw = [];
        box(c.x, c.y, Rc * 1.6, (x, y, i) => {
          const dx = x - c.x, dy = y - c.y, r = (hyp2(dx, dy) / Rc) * (1 + 0.05 * nz.n2(x * 0.4 + 9, y * 0.4));
          if (r >= 1.6) return;
          const ang = Math.atan2(dy, dx), brc = Math.pow(0.5 + 0.5 * Math.cos(nbr * ang + bph), 6); // breached rim sectors
          let p = rim * Math.exp(-(((r - 1) / (r < 1 ? 0.16 : 0.34)) ** 2)) * (1 - 0.75 * brc); // rim: steep inner wall, ejecta-blanket outer flank
          p -= tr * smooth(0.28, 0.4, r) * smooth(0.94, 0.82, r); // annular trough r ≈ 0.35–0.85 (ring lake in L3)
          p += pk * Math.pow(Math.max(0, 1 - (r / 0.3) ** 2), 1.5);
          const inn = smooth(1.05, 0.85, r), base = H[i] + 0.95 * inn * (hm - H[i]); // the impact erases the older relief inside
          H[i] = r < 1 ? Math.max(base + p, zU(15)) : H[i] + up(i, p);
          featCrater[i] = Math.max(featCrater[i], smooth(1.35, 1.1, r));
          ci.push(i); cw.push(smooth(1.5, 1.15, r));
          R[i] = Math.max(R[i], 0.9 * Math.max(smooth(0.6, 0.85, r) * smooth(1.3, 1.05, r), smooth(0.35, 0.2, r))); // shocked / melt-sheet rock: rim and central peak resist the erosion
        });
        craters.push({ x: c.x, y: c.y, R_km: Rk, age });
        for (let i = 0; i < N; i++) if (featCrater[i] > 0.3) featLandmark[i] = 1;
        D.landmarkType = 1; D.landmark = { kind: 1, x: c.x, y: c.y, R_km: Rk };
        D.crPre = { age, idx: Int32Array.from(ci), w: Float32Array.from(cw), h: null }; // pre-erosion form, taken after softTop
      }
    }
    // ⑤ tilted cuesta / multi-step mesa / tepui on the hard block (Young, Wray & Young 2009): R_tilt = R + 0.14·(x·d_c),
    // 2–3 sharp step terraces; outside the other domains
    {
      const a = rg() * 6.2832, dcx = Math.cos(a), dcy = Math.sin(a), nS = rg.int(2, 3), cH = zU(140 + 260 * dyn);
      const Rt = new Float32Array(N), rl = [];
      for (let y = 0; y < GH; y++)
        for (let x = 0; x < GW; x++) {
          const i = y * GW + x;
          Rt[i] = R[i] + 0.14 * ((x / GW - 0.5) * dcx + (y / GH - 0.5) * dcy);
          if (H[i] > 0 && (y & 1) === 0 && (x & 1) === 0) rl.push(Rt[i]);
        }
      rl.sort((p, q) => p - q);
      // the block's lower contact: blk's 0.60, raised to the land's 93rd percentile of R_tilt where the hard block is
      // widespread (≤ ≈ 7 % of the land becomes cuesta / mesa country)
      const t0 = Math.max(0.6, rl.length ? rl[Math.floor(0.93 * (rl.length - 1))] : 1);
      for (let y = 0; y < GH; y++)
        for (let x = 0; x < GW; x++) {
          const i = y * GW + x, h = H[i];
          if (h <= 0) continue;
          const rt = Rt[i];
          if (rt < t0 - 0.015) continue;
          const other = Math.max(featBlock[i], featFold[i], featDome[i], featInsel[i], featCrater[i], featBadland[i], featBajada[i], featStructDom[i] || featAridWind[i] || featGlacDep[i] || featLandmark[i] ? 1 : 0);
          let st = 0;
          for (let k = 0; k < nS; k++) st += smooth(t0 + 0.035 * k, t0 + 0.012 + 0.035 * k, rt); // sharp step scarps
          const m = smooth(t0 - 0.015, t0 + 0.015, rt) * (1 - other) * smooth(0.55, 0.3, h);
          if (m <= 0) continue;
          H[i] = h + up(i, m * cH * st);
          featCuesta[i] = m;
        }
    }
    for (let i = 0; i < N; i++) if (H[i] > 0) H[i] = softTop(H[i], 1.0, HTOP);
    if (D.crPre) D.crPre.h = fmap(D.crPre.idx, (i) => H[i]);
    Object.assign(D, { featBlock, featGraben, featFold, featDome, featCuesta, featInsel, featCrater, craters, featBadland, featBajada, featStructDom, featAridWind, featGlacDep, featLandmark });
  }
  // V3.2.2 (SPEC 3.8) — after the droplet erosion: ③ kettle lakes (small closed pits the erosion must not fill; L3 then
  // fills them with water) and Group 1, the seafloor (seamount chains / guyots, submarine canyons, ridge fracture zones)
  function postErosionForms(D) {
    const H = D.H, km = D.km, L = D.Lx, T = D.tect, zU = (m) => m / ZU;
    const featGlacDep = D.featGlacDep || new Uint8Array(N), featSeafloor = new Uint8Array(N);
    D.featGlacDep = featGlacDep; D.featSeafloor = featSeafloor;
    const rg = Lab.RNG((D.seed ^ 0x1f83d9ab) >>> 0), nz = Lab.Noise(D.seed + 3517);
    const K = D.ketDom;
    if (K) { // kettle pits: local minima of a band-pass noise (Benn & Evans 2010), 12–42 m deep, never below +3 m
      const lam = Math.max(3, 6 * km), dep = zU(K.dep);
      for (let y = Math.max(0, Math.floor(K.y - K.R)); y <= Math.min(GH - 1, Math.ceil(K.y + K.R)); y++)
        for (let x = Math.max(0, Math.floor(K.x - K.R)); x <= Math.min(GW - 1, Math.ceil(K.x + K.R)); x++) {
          const i = y * GW + x, r = hyp2(x - K.x, y - K.y) / K.R;
          if (r >= 1 || H[i] <= 0) continue;
          const X = (x * km) / lam, Y = (y * km) / lam, f = nz.n2(X, Y) - 0.5 * nz.n2(X * 0.25 + 3, Y * 0.25); // band-pass
          // pit profile: 12 m at the rim of a pit → 34–42 m at its centre (L3 fills hollows ≥ 0.008·ZU = 32 m deep)
          const q = smooth(-0.3, -0.6, f) * smooth(1, 0.75, r);
          if (q > 0) H[i] = Math.max(H[i] - (zU(12) + (dep - zU(12)) * q) * smooth(0, 0.15, q), Math.min(H[i], zU(3)));
          featGlacDep[i] = 3;
        }
      delete D.ketDom;
    }
    // ── Group 1: seafloor (only sea cells; nothing rises above −150 m, so no island and no coast changes)
    const land = new Uint8Array(N);
    for (let i = 0; i < N; i++) land[i] = H[i] > 0 ? 1 : 0;
    const DL = Lab.distField(land, GW, GH); // cells to the nearest land
    // ① seamount chain (hotspot track) or isolated group; ≈ 40 % guyots (Wessel 2001; Parsons & Sclater 1977)
    if (rg() < 0.7) {
      const R0 = rg.range(8, 35), chain = rg() < 0.65, n = rg.int(3, 8), dir = rg() * 6.2832;
      let s0 = null;
      for (let k = 0; k < 120 && !s0; k++) {
        const x = rg.int(0, GW - 1), y = rg.int(0, GH - 1), i = y * GW + x;
        if (H[i] * ZU < -800 && DL[i] * km >= Math.max(60, 3 * R0)) s0 = { x, y };
      }
      if (s0)
        for (let k = 0; k < n; k++) {
          const Rs = clamp(R0 * rg.range(0.7, 1.2), 1.8 * km, 45) / km; // cells
          const step = chain ? k * rg.range(1.6, 2.6) * Rs : 0;
          const cx = s0.x + (chain ? step * Math.cos(dir) : rg.range(-6, 6) * Rs), cy = s0.y + (chain ? step * Math.sin(dir) : rg.range(-6, 6) * Rs);
          const ci = Math.round(cy) * GW + Math.round(cx);
          if (cx < 0 || cy < 0 || cx > GW - 1 || cy > GH - 1 || H[ci] * ZU > -800 || DL[ci] * km < 2 * Rs * km) continue;
          const z0 = H[ci] * ZU, Hs = Math.min(rg.range(800, 3200), -z0 - 150), guyot = rg() < 0.4;
          if (Hs < 400) continue;
          const zt = guyot ? rg.range(-1400, -250) : 0, ng = rg.int(5, 9), ph = rg() * 6.2832;
          for (let y = Math.max(0, Math.floor(cy - 1.6 * Rs)); y <= Math.min(GH - 1, Math.ceil(cy + 1.6 * Rs)); y++)
            for (let x = Math.max(0, Math.floor(cx - 1.6 * Rs)); x <= Math.min(GW - 1, Math.ceil(cx + 1.6 * Rs)); x++) {
              const i = y * GW + x;
              if (H[i] > -0.05) continue;
              const dx = x - cx, dy = y - cy, rr = (hyp2(dx, dy) / Rs) * (1 + 0.08 * nz.n2(x * 0.4 + k, y * 0.4));
              if (rr > 1.6) continue;
              let dz = (rr < 1 ? Hs * Math.pow(1 - Math.pow(rr, 1.3), 1.7) : 0) - 0.06 * Hs * Math.exp(-(((rr - 1.15) / 0.25) ** 2)); // cone + flexural moat
              dz *= 1 - 0.12 * Math.pow(0.5 + 0.5 * Math.cos(ng * Math.atan2(dy, dx) + ph), 4) * smooth(0.3, 0.8, rr); // radial gullies
              let z = H[i] * ZU + dz;
              if (guyot) z = 0.5 * (z + zt - Math.sqrt((z - zt) ** 2 + 120 * 120)); // softMin(z, z_t): wave-planed, subsided flat top
              H[i] = Math.min(z, -150) / ZU;
              if (rr < 1) featSeafloor[i] = guyot ? 2 : 1;
            }
        }
    }
    // ② submarine canyons from the shelf break (−130 m) down the slope to −2,800 m (Pratson & Coakley 1996)
    if (rg() < 0.75) {
      const starts = [];
      for (let i = 0; i < N; i++) { const z = H[i] * ZU; if (z < -100 && z > -170) starts.push(i); }
      if (starts.length > 20) {
        const Hb = blur(H, GW, GH, 3, 2), W = Math.max(2.5, 1.1 * km) / km, nc = rg.int(2, 5), best = new Float32Array(N).fill(1e9);
        const Dc = new Float32Array(N), touched = [];
        for (let k = 0; k < nc; k++) {
          const s = starts[rg.int(0, starts.length - 1)], dc = rg.range(250, 750);
          let px = s % GW, py = (s / GW) | 0;
          for (let st = 0; st < 260; st++) {
            const ix = clamp(Math.round(px), 1, GW - 2), iy = clamp(Math.round(py), 1, GH - 2), i = iy * GW + ix;
            if (H[i] > 0 || H[i] * ZU < -2900) break;
            const r = Math.ceil(2.5 * W);
            for (let y = Math.max(0, iy - r); y <= Math.min(GH - 1, iy + r); y++)
              for (let x = Math.max(0, ix - r); x <= Math.min(GW - 1, ix + r); x++) {
                const j = y * GW + x, d = hyp2(x - px, y - py);
                if (d < best[j]) { if (best[j] === 1e9) touched.push(j); best[j] = d; Dc[j] = dc; }
              }
            let gx = -(Hb[i + 1] - Hb[i - 1]), gy = -(Hb[i + GW] - Hb[i - GW]);
            const gl = hyp2(gx, gy) || 1, a = Math.atan2(gy / gl, gx / gl) + 0.7 * nz.n2(st * 0.12, k * 3.7); // meander about the fall line
            px += 0.7 * Math.cos(a); py += 0.7 * Math.sin(a);
            if (px < 0 || py < 0 || px > GW - 1 || py > GH - 1) break;
          }
        }
        for (const j of touched) {
          const z = H[j] * ZU;
          if (z >= 0) continue;
          const e = Math.exp(-((best[j] / W) ** 2));
          H[j] = (z - Dc[j] * e * Math.sin(Math.PI * smooth(-120, -3000, z))) / ZU;
          if (e > 0.3 && z < -120) featSeafloor[j] = 3;
        }
      }
    }
    // ③ ridge transform fracture zones: stepped offsets every λ_fz, troughs and thermal-subsidence steps (Sandwell & Smith 2009)
    {
      let gxs = 0, gys = 0, nd = 0;
      const sd = T.sdist, lim = 0.3 * L;
      for (let y = 2; y < GH - 2; y++)
        for (let x = 2; x < GW - 2; x++) {
          const i = y * GW + x;
          if (T.btype[i] !== 2 || H[i] > -0.05 || Math.abs(sd[i]) > lim) continue;
          const gx = sd[i + 2] - sd[i - 2], gy = sd[i + 2 * GW] - sd[i - 2 * GW], g = hyp2(gx, gy);
          if (g > 1e-6) { gxs += gx / g; gys += gy / g; nd++; }
        }
      if (nd > 150 && rg() < 0.85) {
        const gl = hyp2(gxs, gys) || 1, tx = -gys / gl, ty = gxs / gl;
        const lam = Math.max(90, 10 * km), wfz = Math.max(8, 0.9 * km), Tz = rg.range(450, 900), hs = rg() * 1000;
        const off = (k) => (Math.sin(k * 12.9898 + hs) * 43758.5453) % 1; // per-segment ridge offset (hash)
        for (let i = 0; i < N; i++) {
          if (T.btype[i] !== 2 || H[i] > -0.05 || Math.abs(sd[i]) > lim) continue;
          const X = (i % GW) * km, Y = ((i / GW) | 0) * km, al = X * tx + Y * ty + 0.05 * lam * nz.n2(X / (3 * lam), Y / (3 * lam)), k = Math.floor(al / lam), dfz = Math.min(al - k * lam, (k + 1) * lam - al); // segment k between fracture zones k, k + 1
          const s = Math.abs(sd[i]), o = off(k) * 0.6 * lam, t0 = s / 25, t1 = Math.abs(sd[i] + o) / 25; // age (Myr) at 2.5 cm/yr
          const env = smooth(lim, 0.6 * lim, s) * smooth(-1000, -1800, H[i] * ZU) * smooth(40, 120, DL[i] * km), tr = Math.exp(-((dfz / wfz) ** 2)); // deep ocean floor only (no notches in the shelf)
          const dz = env * (-350 * (Math.sqrt(t1) - Math.sqrt(t0)) - Tz * tr); // age step d = d0 + 350·√t changes across each fracture zone
          H[i] = Math.min((H[i] * ZU + dz) / ZU, -150 / ZU);
          if (tr * env > 0.35) featSeafloor[i] = 4;
        }
      }
    }
    riftLakes(D);
  }
  // V3.3 (SPEC 3.9 ⑦) structural rift-lake chain / pull-apart basins: along a divergent (DIV) or transform (TRANS)
  // boundary on land, 3–6 elongated, very deep (120–420 m) closed basins in a row along the fault strike
  // (East African rift lakes, Dead Sea pull-apart). L3 fills them through the special lake slot 3.
  function riftLakes(D) {
    const H = D.H, km = D.km, L = D.Lx, T = D.tect, zU = (m) => m / ZU;
    const featRift = new Uint8Array(N);
    D.featRift = featRift;
    const rg = Lab.RNG((D.seed ^ 0x2545f491) >>> 0);
    if (rg() >= 0.35 || L < 300) return;
    const sd = T.sdist, sea = new Uint8Array(N);
    for (let i = 0; i < N; i++) sea[i] = H[i] <= 0 ? 1 : 0;
    const DS = Lab.distField(sea, GW, GH); // cells to the sea
    const Lb = clamp(0.07 * L, 30, 260), bw = Math.max(1.3 * km, clamp(0.16 * Lb, 6, 45)); // basin length / half-width (km)
    const cand = [];
    for (let y = 2; y < GH - 2; y++)
      for (let x = 2; x < GW - 2; x++) {
        const i = y * GW + x;
        if ((T.btype[i] === 2 || T.btype[i] === 3) && Math.abs(sd[i]) < Math.max(25, 2 * km) && H[i] * ZU > 450 && DS[i] * km > Lb * 0.7) cand.push(i);
      }
    if (!cand.length) return;
    const c0 = cand[rg.int(0, cand.length - 1)], cx = c0 % GW, cy = (c0 / GW) | 0;
    // strike = along the boundary (perpendicular to the gradient of the signed distance s)
    let gx = sd[c0 + 1] - sd[c0 - 1], gy = sd[c0 + GW] - sd[c0 - GW];
    const gl = hyp2(gx, gy) || 1;
    gx /= gl; gy /= gl;
    const tx = -gy, ty = gx, n = rg.int(3, 6), a = Lb / 2 / km, b = bw / km;
    for (let k = 0; k < n; k++) {
      const off = (k - (n - 1) / 2) * (2 * a + 0.35 * a) + rg.range(-0.15, 0.15) * a; // basins in a row, short sills between
      const bx = cx + tx * off + gx * rg.range(-0.4, 0.4) * b, by = cy + ty * off + gy * rg.range(-0.4, 0.4) * b; // en-échelon step
      const bi = clamp(Math.round(by), 0, GH - 1) * GW + clamp(Math.round(bx), 0, GW - 1);
      if (H[bi] * ZU < 250 || DS[bi] * km < 1.5 * bw) continue;
      const dep = rg.range(120, 420), asym = rg() < 0.5 ? 1 : -1; // half-graben: the deep side lies along the master fault
      const R = Math.max(a, b) + 2;
      for (let y = Math.max(0, Math.floor(by - R)); y <= Math.min(GH - 1, Math.ceil(by + R)); y++)
        for (let x = Math.max(0, Math.floor(bx - R)); x <= Math.min(GW - 1, Math.ceil(bx + R)); x++) {
          const i = y * GW + x;
          if (H[i] <= 0) continue;
          const u = ((x - bx) * tx + (y - by) * ty) / a, v = ((x - bx) * gx + (y - by) * gy) / b, r2 = u * u + v * v;
          if (r2 >= 1) continue;
          const prof = Math.pow(1 - r2, 0.6) * (1 + 0.35 * asym * v) / 1.35; // steeper on the master-fault side
          const z = H[i] * ZU, dz = Math.min(dep * prof, z - 25); // bed stays above sea level (the lake is a land basin)
          if (dz > 0) H[i] = zU(z - dz);
          featRift[i] = 1;
        }
    }
  }
  // ⑦ erosion age of the crater: the droplet erosion fills the ring trough with sediment and lowers the rim; a crater
  // of erosion age a keeps the weight (1 − a) of its pre-erosion form: H = H_eroded + (1 − a)·w(r)·(H_pre − H_eroded)
  function craterAge(D) {
    const C = D.crPre;
    if (!C) return;
    for (let k = 0; k < C.idx.length; k++) { const i = C.idx[k]; D.H[i] += (1 - C.age) * C.w[k] * (C.h[k] - D.H[i]); }
    delete D.crPre;
  }
  // ④ glacial mountains / fjords (Benn & Evans 2010; MacGregor et al. 2000) — after the droplet erosion. Uses only the
  // L0 latitude φ(y) and the L1 relief (no L2 temperature): z_ELA(φ) = clamp(4600·(1 − smoothstep(15°, 68°, |φ|)) − 200,
  // 0, 4600) m, glacIntensity = smoothstep(z_ELA − 350, z_ELA + 900, z). Ice spreads down-valley (blurred intensity);
  // valleys are widened to a U, deepened and their walls steepened; peaks above cirque heads sharpen to horns; at
  // |φ| ≥ 54° glacial valleys reaching the coast are drowned to −150 … −550 m (fjords), only where connected to the sea.
  function glacial(D) {
    const H = D.H, km = D.km, featGlac = new Float32Array(N);
    D.featGlac = featGlac;
    const gi = new Float32Array(N);
    let any = 0;
    for (let y = 0; y < GH; y++) {
      const ph = Math.abs(latAt(D, y)), zE = clamp(4600 * (1 - smooth(15, 68, ph)) - 200, 0, 4600);
      for (let x = 0; x < GW; x++) { const i = y * GW + x, z = H[i] * ZU; if (z > 0) { gi[i] = smooth(zE - 350, zE + 900, z); if (gi[i] > 0) any = 1; } }
    }
    if (!any) return;
    const rG = clamp(Math.round(25 / km), 1, 5), G = blur(gi, GW, GH, rG, 2), Hb = blur(H, GW, GH, Math.max(2, rG), 2);
    const Hmin = new Float32Array(N);
    for (let y = 0; y < GH; y++)
      for (let x = 0; x < GW; x++) {
        let m = 1e9;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = clamp(x + dx, 0, GW - 1), yy = clamp(y + dy, 0, GH - 1); m = Math.min(m, H[yy * GW + xx]); }
        Hmin[y * GW + x] = m;
      }
    const vd = 220 / ZU;
    for (let i = 0; i < N; i++) {
      const h = H[i];
      if (h <= 0) continue;
      const g = Math.min(1, Math.max(gi[i], 1.6 * G[i]));
      if (g <= 0.02) continue;
      const cav = Hb[i] - h; // > 0: valley, < 0: ridge / peak
      let hn = h;
      if (cav > 0) hn = h + g * 0.75 * (Hmin[i] - h) - g * vd * smooth(0, 0.08, cav); // U-trough: flat wide floor, deeper
      else hn = h - g * 0.35 * cav; // horns / arêtes: ridges sharpen relative to the smoothed surface
      H[i] = Math.max(hn, 2 / ZU); // no inland pit below sea level (fjords only via the sea-connected pass below)
      featGlac[i] = Math.min(0.98, g); // land ≤ 0.98; 1 marks the drowned fjord cells
    }
    // fjords: BFS from the sea through glacial valleys at |φ| ≥ 54°, up to Lf cells inland
    const Lf = clamp(Math.round(90 / km), 4, 18), dist = new Int16Array(N).fill(-1), q = [];
    const fd = (160 + 390 * Lab.RNG((D.seed ^ 0x6a09e667) >>> 0)()) / ZU; // floor −150 … −550 m near the mouth
    for (let i = 0; i < N; i++) {
      if (H[i] > 0) continue;
      const x = i % GW, y = (i / GW) | 0;
      if (Math.abs(latAt(D, y)) < 54) continue;
      for (const j of [i - 1, i + 1, i - GW, i + GW]) if (j >= 0 && j < N && Math.abs((j % GW) - x) <= 1 && H[j] > 0) { dist[i] = 0; q.push(i); break; }
    }
    for (let k = 0; k < q.length; k++) {
      const i = q[k], x = i % GW, d = dist[i];
      if (d >= Lf) continue;
      for (const j of [i - 1, i + 1, i - GW, i + GW]) {
        if (j < 0 || j >= N || Math.abs((j % GW) - x) > 1 || dist[j] >= 0 || H[j] <= 0) continue;
        if (featGlac[j] < 0.35 || Hb[j] - H[j] <= 0.004 || H[j] * ZU > 900 || Math.abs(latAt(D, (j / GW) | 0)) < 54) continue;
        dist[j] = d + 1; q.push(j);
      }
    }
    for (const i of q) {
      if (dist[i] <= 0) continue;
      const t = dist[i] / Lf;
      H[i] = Math.min(H[i], -Math.max(150 / ZU, fd * (1 - 0.7 * t)));
      featGlac[i] = 1;
    }
  }
  // V3.3.4 (SPEC 3.10) volcanic & dam landforms, after the droplet erosion (so their small forms are not smoothed away):
  // ① ignimbrite plateau (Sparks, Self & Walker 1973), ② monogenetic scoria-cone field (Wood 1980), ③ maars (Lorenz
  // 1986), ④ sector collapse / debris avalanche with hummocks and a landslide-dammed lake (Siebert 1984).
  // Outputs: featIgnimbrite (Float32, sheet weight 0–1), featMonoVolc (1 field, 2 cone), featMaar (1 crater + ring),
  // featCollapse (1 scarp / deposit / hummocks, 2 dammed-lake basin). L3 fills the maars through lake slot 2 and the
  // dammed lake through the special slot 3; each draw uses its own random stream (independent probabilities).
  // Below one base cell a form is drawn at R_eff = max(R, 0.9–1.1 cells) so it stays resolvable on the 384 × 288 grid.
  function d8Acc(H) {
    const F = pfFill(H, GW, GH, outletsOf(H), 1e-6), ord = F.order, rec = new Int32Array(N).fill(-1), acc = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      if (H[i] <= 0) continue;
      const x = i % GW, y = (i / GW) | 0;
      let b = -1, bs = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if ((!dx && !dy) || xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue;
        const j = yy * GW + xx, s = (F[i] - F[j]) / (dx && dy ? Math.SQRT2 : 1);
        if (s > bs) { bs = s; b = j; }
      }
      rec[i] = b;
    }
    for (let q = ord.length - 1; q >= 0; q--) { const i = ord[q]; if (H[i] <= 0) continue; acc[i] += 1; if (rec[i] >= 0) acc[rec[i]] += acc[i]; }
    return { F, rec, acc };
  }
  function volcanicLandforms(D) {
    const H = D.H, km = D.km, L = D.Lx, T = D.tect, R = D.R, zU = (m) => m / ZU, nz = Lab.Noise(D.seed + 7741);
    const featIgnimbrite = new Float32Array(N), featMonoVolc = new Uint8Array(N), featMaar = new Uint8Array(N), featCollapse = new Uint8Array(N);
    // noCut: young closed basins (maars, the dammed lake) and the dam body — L3's fluvial incision / pit filling skips them
    const noCut = new Uint8Array(N);
    Object.assign(D, { featIgnimbrite, featMonoVolc, featMaar, featCollapse, noCut });
    D.monoVolc = []; D.maars = []; D.collapses = [];
    const rI = Lab.RNG((D.seed ^ 0x3c6ef372) >>> 0), rM = Lab.RNG((D.seed ^ 0xa54ff53a) >>> 0), rA = Lab.RNG((D.seed ^ 0x510e527f) >>> 0), rC = Lab.RNG((D.seed ^ 0x9b05688c) >>> 0);
    const doI = rI() < 0.4 && L >= 300, doM = rM() < 0.4 && L >= 250, doA = rA() < 0.35 && L >= 250, doC = rC() < 0.35 && L >= 200;
    if (!doI && !doM && !doA && !doC) return;
    const volc = T.volc.filter((v) => !v.sat || v.kind === 'caldera');
    const inMap = (x, y, m) => x >= m && y >= m && x < GW - m && y < GH - m;
    const at = (x, y) => clamp(Math.round(y), 0, GH - 1) * GW + clamp(Math.round(x), 0, GW - 1);
    const strike = (i) => { const x = i % GW, y = (i / GW) | 0, sd = T.sdist, a = sd[at(x + 1, y)] - sd[at(x - 1, y)], b = sd[at(x, y + 1)] - sd[at(x, y - 1)], l = hyp2(a, b) || 1; return [a / l, b / l]; }; // unit ∇s
    const nearVolc = (x, y, rc) => volc.some((v) => hyp2(x - v.x, y - v.y) < v.R * rc);
    const area = km * km;
    let A = d8Acc(H); // drainage of the eroded relief (gorge network, dam sites)

    // ① ignimbrite plateau: around a large caldera (else an arc / caldera-type volcano), sheet radius
    //    R_g = clamp(0.11·L, 30, 320) km, thickness 120–380 m with an escarpment margin (warped edge), thinning outward;
    //    the existing valley network (A ≥ a₀ = max(4 cells, 40 km²)) is NOT buried: narrow dendritic gorges with steep walls
    if (doI) {
      const cs = volc.filter((v) => v.kind === 'caldera' && H[at(v.x, v.y)] > 0), arcs = T.style === 'arc' ? volc.filter((v) => H[at(v.x, v.y)] > 0) : [];
      const src = cs.length ? cs[rI.int(0, cs.length - 1)] : arcs.length ? arcs[rI.int(0, arcs.length - 1)] : null;
      if (src) {
        const Rg = clamp(0.11 * L, 30, 320) / km, hp = zU(rI.range(120, 380)), a = rI() * 6.2832, ox = src.x + Math.cos(a) * 0.3 * Rg, oy = src.y + Math.sin(a) * 0.3 * Rg;
        const a0 = Math.max(4, 40 / area), Rv = rI.range(0.72, 0.82), ph = rI() * 50;
        let n = 0;
        for (let y = Math.max(1, Math.floor(oy - 1.3 * Rg)); y <= Math.min(GH - 2, Math.ceil(oy + 1.3 * Rg)); y++)
          for (let x = Math.max(1, Math.floor(ox - 1.3 * Rg)); x <= Math.min(GW - 2, Math.ceil(ox + 1.3 * Rg)); x++) {
            const i = y * GW + x;
            if (H[i] <= 0 || hyp2(x - src.x, y - src.y) < 0.75 * src.R) continue; // the caldera edifice itself stays
            const ang = Math.atan2(y - oy, x - ox), rr = hyp2(x - ox, y - oy) / (Rg * (1 + 0.28 * nz.n2(Math.cos(ang) * 1.6 + ph, Math.sin(ang) * 1.6) + 0.08 * nz.n2(x * 0.15 + ph, y * 0.15)));
            const w = smooth(1, 0.86, rr) * (1 - 0.3 * rr);
            if (w <= 0.01) continue;
            // gorge: the channel cell keeps its level (+ a 10 m cut), its banks get half the sheet → steep inner walls
            const g = smooth(a0, 3 * a0, A.acc[i]);
            let gb = 0;
            for (const o of [-1, 1, -GW, GW]) gb = Math.max(gb, smooth(a0, 3 * a0, A.acc[i + o]));
            H[i] += hp * w * (1 - g) * (1 - 0.45 * gb * (1 - g)) - zU(10) * g * w;
            if (H[i] <= 0) H[i] = zU(2);
            R[i] += (Rv - R[i]) * smooth(0.1, 0.5, w);
            featIgnimbrite[i] = w; n++;
          }
      }
    }
    // ② monogenetic field: near a divergent boundary / rift, a hotspot, behind the arc (back-arc), else intraplate;
    //    domain R_d = clamp(0.08·L, 20, 220) km (ellipse 1 : 0.6 along the structural strike), 12–35 scoria cones
    //    R_c = clamp(U(1.5, 4.5), 1.3, 3.2) km, h_c = 60–240 m with a summit crater, on 2–4 strike-parallel fissures
    if (doM) {
      const Rd = clamp(0.08 * L, 20, 220) / km;
      let c = null;
      for (let k = 0; k < 60 && !c; k++) {
        let x, y;
        if (T.style === 'rift' || T.style === 'transform') {
          const cand = []; for (let t = 0; t < 400; t++) { const i = rM.int(0, N - 1); if (T.btype[i] === 2 && H[i] > 0) { cand.push(i); break; } }
          if (!cand.length) { x = rM.range(0.15, 0.85) * GW; y = rM.range(0.15, 0.85) * GH; } else { const i = cand[0], a = rM() * 6.2832; x = (i % GW) + Math.cos(a) * 0.6 * Rd; y = ((i / GW) | 0) + Math.sin(a) * 0.6 * Rd; }
        } else if (volc.length) {
          const v = volc[rM.int(0, volc.length - 1)], i = at(v.x, v.y);
          let [gx, gy] = T.style === 'arc' ? strike(i) : [Math.cos(rM() * 6.2832), Math.sin(rM() * 6.2832)]; // back-arc: s increases away from the trench
          const d = rM.range(1.2, 2.0) * Rd + v.R; x = v.x + gx * d; y = v.y + gy * d;
        } else { x = rM.range(0.15, 0.85) * GW; y = rM.range(0.15, 0.85) * GH; }
        const i = at(x, y);
        if (inMap(x, y, 6) && H[i] > zU(20) && H[i] < zU(2200) && !nearVolc(x, y, 1.6)) c = { x, y };
      }
      if (c) {
        const [gx, gy] = strike(at(c.x, c.y)), tx = -gy, ty = gx, nf = rM.int(2, 4), nc = rM.int(12, 35), cones = [];
        const fis = Array.from({ length: nf }, () => rM.range(-0.5, 0.5) * Rd * 0.6);
        for (let t = 0; t < nc * 12 && cones.length < nc; t++) {
          const f = fis[rM.int(0, nf - 1)], s = rM.range(-1, 1) * Rd, x = c.x + tx * s + gx * (f + rM.range(-0.06, 0.06) * Rd), y = c.y + ty * s + gy * (f + rM.range(-0.06, 0.06) * Rd);
          if ((s / Rd) ** 2 + ((f / Rd) / 0.6) ** 2 > 1 || !inMap(x, y, 3)) continue;
          const i = at(x, y);
          if (H[i] <= zU(5)) continue;
          const Rc = Math.max(clamp(rM.range(1.5, 4.5), 1.3, 3.2) / km, 0.9), hc = zU(rM.range(60, 240));
          if (cones.some((o) => hyp2(o.x - x, o.y - y) < 1.1 * (o.R + Rc))) continue;
          cones.push({ x, y, R: Rc, h: hc * ZU });
          for (let yy = Math.max(0, Math.floor(y - Rc * 1.2)); yy <= Math.min(GH - 1, Math.ceil(y + Rc * 1.2)); yy++)
            for (let xx = Math.max(0, Math.floor(x - Rc * 1.2)); xx <= Math.min(GW - 1, Math.ceil(x + Rc * 1.2)); xx++) {
              const j = yy * GW + xx, r = hyp2(xx - x, yy - y) / Rc;
              if (r >= 1.15 || H[j] <= 0) continue;
              let p = r < 1 ? Math.pow(1 - r, 1.1) : 0;
              if (r < 0.3) p = Math.min(p, Math.pow(0.7, 1.1) - 0.3 * (1 - (r / 0.3) ** 2)); // summit crater
              p += 0.05 * Math.exp(-((r - 1) ** 2) * 30); // tephra apron
              H[j] += hc * Math.max(0, p);
              R[j] = Math.max(R[j], 0.72);
              featMonoVolc[j] = 2;
            }
        }
        if (cones.length) {
          for (let y = Math.max(0, Math.floor(c.y - Rd)); y <= Math.min(GH - 1, Math.ceil(c.y + Rd)); y++)
            for (let x = Math.max(0, Math.floor(c.x - Rd)); x <= Math.min(GW - 1, Math.ceil(c.x + Rd)); x++) {
              const i = y * GW + x, s = ((x - c.x) * tx + (y - c.y) * ty) / Rd, f = ((x - c.x) * gx + (y - c.y) * gy) / (0.6 * Rd);
              if (H[i] <= 0 || s * s + f * f > 1) continue;
              R[i] = Math.min(0.9, R[i] + 0.06); // lava flows between the cones
              if (!featMonoVolc[i]) featMonoVolc[i] = 1;
            }
          D.monoVolc = cones;
        }
      }
    }
    // ③ maars: a low-relief plain / coastal lowland (5–400 m, slope ≤ 2 %) within 3·R_m of a volcano or a rift;
    //    domain R_m = clamp(0.07·L, 18, 180) km, 4–12 craters R = clamp(U(1.2, 3.5), 1.2, 2.8) km (≥ 1.6 cells),
    //    22–55 m deep, cut into the pre-eruptive surface, tuff ring +8–25 m
    if (doA) {
      const Rm = clamp(0.07 * L, 18, 180) / km;
      let c = null;
      for (let k = 0; k < 400 && !c; k++) {
        const x = rA.int(6, GW - 7), y = rA.int(6, GH - 7), i = y * GW + x, z = H[i] * ZU;
        if (z < 5 || z > 400 || D.SL && D.SL[i] * D.kz > 0.02) continue;
        if (Math.abs(H[i + 3] - H[i - 3]) * ZU > 0.04 * 6 * km * 1000 || Math.abs(H[i + 3 * GW] - H[i - 3 * GW]) * ZU > 0.04 * 6 * km * 1000) continue;
        const nv = volc.some((v) => hyp2(x - v.x, y - v.y) < 3 * Rm + v.R) || (T.btype[i] === 2 && Math.abs(T.sdist[i]) < 3 * Rm * km) || (featMonoVolc[i] > 0);
        if (nv && !nearVolc(x, y, 1.2)) c = { x, y };
      }
      if (c) {
        const n = rA.int(4, 12), ms = [];
        for (let t = 0; t < n * 15 && ms.length < n; t++) {
          const a = rA() * 6.2832, d = Math.sqrt(rA()) * Rm, x = c.x + Math.cos(a) * d, y = c.y + Math.sin(a) * d;
          if (!inMap(x, y, 4)) continue;
          const Rr = Math.max(clamp(rA.range(1.2, 3.5), 1.2, 2.8) / km, 1.6), i = at(x, y);
          if (H[i] <= zU(4) || H[i] * ZU > 700 || ms.some((o) => hyp2(o.x - x, o.y - y) < 1.6 * (o.R + Rr))) continue;
          ms.push({ x, y, R: Rr, d: rA.range(22, 55), ring: rA.range(8, 25) });
        }
        for (const m of ms) {
          const z0 = H[at(m.x, m.y)]; // pre-eruptive surface (centre)
          for (let y = Math.max(0, Math.floor(m.y - 1.7 * m.R)); y <= Math.min(GH - 1, Math.ceil(m.y + 1.7 * m.R)); y++)
            for (let x = Math.max(0, Math.floor(m.x - 1.7 * m.R)); x <= Math.min(GW - 1, Math.ceil(m.x + 1.7 * m.R)); x++) {
              const i = y * GW + x, r = hyp2(x - m.x, y - m.y) / m.R;
              if (r >= 1.7 || H[i] <= 0) continue;
              const ring = zU(m.ring) * Math.exp(-(((r - 1.08) / 0.28) ** 2));
              if (r < 1) H[i] = Math.max(Math.min(H[i], z0) - zU(m.d) * Math.pow(1 - r * r, 0.6), zU(3)) + ring * smooth(0.6, 1, r);
              else H[i] += ring;
              if (r < 1.45) { featMaar[i] = 1; noCut[i] = 1; }
            }
        }
        D.maars = ms;
      }
    }
    // ④ sector collapse: a steep stratovolcano (else a high orogen flank); horseshoe amphitheatre opening downslope
    //    (half-angle ≈ 26°, removal ≤ 0.5·h_m), a lobate debris-avalanche deposit (runout 6–40 km, ≈ 7 km per km of
    //    height) with 15–65 m hummocks (流れ山); where the deposit front crosses a valley (A ≥ a₀) a 25–80 m dam blocks
    //    it and the basin upstream becomes a landslide-dammed lake (L3 special slot 3)
    if (doC) {
      A = d8Acc(H);
      const nCol = rC() < 0.3 ? 2 : 1, srcs = volc.filter((v) => v.kind === 'strato' && v.hm >= 1200 && H[at(v.x, v.y)] > 0);
      for (let q = 0; q < nCol; q++) {
        let s = null;
        if (srcs.length) { const v = srcs.splice(rC.int(0, srcs.length - 1), 1)[0]; s = { x: v.x, y: v.y, R: v.R, hm: v.hm, th: rC() * 6.2832 }; }
        else {
          let best = 0;
          for (let t = 0; t < 500; t++) {
            const x = rC.int(8, GW - 9), y = rC.int(8, GH - 9), i = y * GW + x, z = H[i] * ZU;
            if (z < 1500) continue;
            const gx = H[i + 2] - H[i - 2], gy = H[i + 2 * GW] - H[i - 2 * GW], g = hyp2(gx, gy) * ZU / (4 * km * 1000);
            if (g > best && g > 0.08) { best = g; s = { x, y, R: clamp(8 / km, 2.5, 10), hm: Math.min(z, 2500), th: Math.atan2(-gy, -gx) }; }
          }
        }
        if (!s) continue;
        const al = 0.46, thk = zU(rC.range(30, 60)), Ld = clamp((7 * s.hm) / 1000 * rC.range(1, 1.6), 6, 40) / km, dmax = zU(0.5 * s.hm), ct = Math.cos(s.th), st = Math.sin(s.th), Rt = s.R + Ld;
        for (let y = Math.max(0, Math.floor(s.y - Rt - 2)); y <= Math.min(GH - 1, Math.ceil(s.y + Rt + 2)); y++)
          for (let x = Math.max(0, Math.floor(s.x - Rt - 2)); x <= Math.min(GW - 1, Math.ceil(s.x + Rt + 2)); x++) {
            const i = y * GW + x;
            if (H[i] <= 0) continue;
            const dx = x - s.x, dy = y - s.y, u = dx * ct + dy * st, v = -dx * st + dy * ct, r = hyp2(dx, dy) / s.R, ang = Math.abs(Math.atan2(v, u));
            // amphitheatre (horseshoe scarp): steep side walls, open toward θ
            const aw = al * (1 + 0.5 * r);
            if (r < 1 && ang < aw * 1.15) {
              const side = smooth(1.15, 0.85, ang / aw), cut = dmax * Math.pow(1 - r, 0.7) * side * smooth(0.02, 0.15, r);
              if (cut > 0) { H[i] = Math.max(zU(5), H[i] - cut); featCollapse[i] = 1; }
            }
            // deposit lobe from the foot (0.8 R) out to R + L_d, widening ±(0.45 + 0.35 t) rad, warped lobate front
            const t = (hyp2(dx, dy) - 0.8 * s.R) / (Ld + 0.2 * s.R);
            if (u > 0 && t > 0) {
              const wa = 0.45 + 0.35 * t, sv = Math.abs(Math.atan2(v, u)) / wa, edge = 1 + 0.18 * nz.n2(Math.atan2(v, u) * 4 + s.th, 3.3);
              if (t < edge && sv < 1) {
                const th = thk * Math.pow(1 - t / edge, 0.4) * smooth(1, 0.7, sv);
                H[i] += th * (0.7 + 0.3 * nz.n2(x * 0.7, y * 0.7));
                featCollapse[i] = 1;
              }
            }
          }
        // hummocks (流れ山): 15–40 mounds 15–65 m on the deposit
        const nh = rC.int(15, 40);
        for (let k = 0; k < nh; k++) {
          const t = rC.range(0.1, 0.95), a = rC.range(-1, 1) * (0.45 + 0.35 * t), d = 0.8 * s.R + t * Ld, hx = s.x + Math.cos(s.th + a) * d, hy = s.y + Math.sin(s.th + a) * d;
          if (!inMap(hx, hy, 2)) continue;
          const hr = Math.max(0.6, rC.range(0.3, 0.9) / km), hh = zU(rC.range(15, 65) * (1 - 0.5 * t));
          for (let y = Math.max(0, Math.floor(hy - 2 * hr)); y <= Math.min(GH - 1, Math.ceil(hy + 2 * hr)); y++)
            for (let x = Math.max(0, Math.floor(hx - 2 * hr)); x <= Math.min(GW - 1, Math.ceil(hx + 2 * hr)); x++) {
              const i = y * GW + x;
              if (H[i] > 0 && featCollapse[i]) H[i] += hh * Math.exp(-((x - hx) ** 2 + (y - hy) ** 2) / (hr * hr));
            }
        }
        D.collapses.push({ x: s.x, y: s.y, R: s.R, th: s.th, Ld, dam: null });
        // landslide dam: the valleys (A ≥ a₀) crossing the deposit outside the edifice, largest first (≤ 8 tried). A
        // flat-topped dam (crest z_b + h_d, h_d = 25–80 m; crest radius d_in = max(1.05 cells, 0.8·r_d), toe d_in + max(1, r_d),
        // r_d = 0.12·L_d) on a gentle reach (valley rise ≤ h_d/4 per cell) on or
        // within 2 cells of the deposit is
        // kept only if it encloses a basin: cells upstream that drained freely before and now lie ≥ 3 m below the
        // spill level of a local priority flood — that basin is the dammed lake (2)
        const a0 = Math.max(6, 60 / area), cands = [], hd = zU(rC.range(25, 80)), rd = 0.12 * Ld, dIn = Math.max(1.05, 0.8 * rd), dOut = dIn + Math.max(1, rd), Rb = 3 * Ld + 2 * dOut;
        for (let y = Math.max(1, Math.floor(s.y - Rt)); y <= Math.min(GH - 2, Math.ceil(s.y + Rt)); y++)
          for (let x = Math.max(1, Math.floor(s.x - Rt)); x <= Math.min(GW - 2, Math.ceil(s.x + Rt)); x++) {
            const i = y * GW + x;
            if (!(hyp2(x - s.x, y - s.y) >= s.R && A.acc[i] >= a0)) continue;
            let near = featCollapse[i] === 1; // on the deposit or within 2 cells of its edge
            for (let dy = -2; dy <= 2 && !near; dy++) for (let dx = -2; dx <= 2 && !near; dx++) near = featCollapse[i + clamp(dy, -y, GH - 1 - y) * GW + clamp(dx, -x, GW - 1 - x)] === 1;
            if (!near) continue;
            let dn = -1, da = 0; // valley gradient at the site: rise to the main donor ≤ h_d / 4 per cell
            for (const o of NB8) { const j = i + o; if (j >= 0 && j < N && A.rec[j] === i && A.acc[j] > da) { da = A.acc[j]; dn = j; } }
            if (dn >= 0 && H[dn] - H[i] <= hd / 4) cands.push(i);
          }
        cands.sort((a, b) => A.acc[b] - A.acc[a]);
        let dam = false;
        for (let k = 0, tried = 0; k < cands.length && tried < 8 && !dam; k++) {
          const dc = cands[k], dx0 = dc % GW, dy0 = (dc / GW) | 0;
          if (k && hyp2(dx0 - (cands[0] % GW), dy0 - ((cands[0] / GW) | 0)) < 0.5 * rd && tried) continue;
          tried++;
          // walk up the main valley (largest-drainage donor) to the first cell beyond the dam crest (r > d_in); a valley
          // steeper than the dam is high there is skipped (the water would stand only on the dam itself)
          let up = dc;
          for (let g = 0; g < 40 && hyp2((up % GW) - dx0, ((up / GW) | 0) - dy0) <= dIn + 0.05; g++) {
            let b = -1, ba = 0;
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const j = up + dy * GW + dx; if (j !== up && j >= 0 && j < N && A.rec[j] === up && A.acc[j] > ba) { ba = A.acc[j]; b = j; } }
            if (b < 0) { up = -1; break; }
            up = b;
          }
          const zb = H[dc], crest = zb + hd, Rr = Math.ceil(dOut), old = [];
          if (up < 0 || up === dc || H[up] > crest - zU(4)) continue;
          for (let y = Math.max(0, dy0 - Rr); y <= Math.min(GH - 1, dy0 + Rr); y++)
            for (let x = Math.max(0, dx0 - Rr); x <= Math.min(GW - 1, dx0 + Rr); x++) {
              const i = y * GW + x, r = hyp2(x - dx0, y - dy0);
              if (r >= dOut || H[i] <= 0) continue;
              old.push(i, H[i]);
              H[i] = Math.max(H[i], zb + hd * smooth(dOut, dIn, r));
            }
          // basin test: priority flood of a window round the dam (outlets: window border and sea); the dammed lake is the
          // set of cells newly enclosed ≥ 3 m deep (they drained freely before) connected to the cell upstream
          const wx0 = Math.max(0, Math.floor(dx0 - Rb - Rr)), wy0 = Math.max(0, Math.floor(dy0 - Rb - Rr)), wx1 = Math.min(GW - 1, Math.ceil(dx0 + Rb + Rr)), wy1 = Math.min(GH - 1, Math.ceil(dy0 + Rb + Rr));
          const ww = wx1 - wx0 + 1, wh = wy1 - wy0 + 1, Hw = new Float32Array(ww * wh), ow = new Uint8Array(ww * wh);
          for (let y = 0; y < wh; y++) for (let x = 0; x < ww; x++) { const i = (y + wy0) * GW + x + wx0, k = y * ww + x; Hw[k] = H[i]; ow[k] = H[i] <= 0 || !x || !y || x === ww - 1 || y === wh - 1 ? 1 : 0; }
          const Fw = pfFill(Hw, ww, wh, ow, 1e-7), q = [];
          const wet = (i) => { const x = (i % GW) - wx0, y = ((i / GW) | 0) - wy0; return x >= 0 && y >= 0 && x < ww && y < wh && Fw[y * ww + x] - H[i] > zU(3) && A.F[i] - H[i] < 0.0005 && H[i] > 0; };
          if (wet(up)) {
            const seen = new Set([up]);
            q.push(up);
            for (let h = 0; h < q.length; h++) {
              const i = q[h];
              for (const o of NB8) { const j = i + o; if (j >= 0 && j < N && Math.abs((j % GW) - (i % GW)) <= 1 && !seen.has(j) && wet(j)) { seen.add(j); q.push(j); } }
            }
          }
          if (q.length < 3) { for (let t = 0; t < old.length; t += 2) H[old[t]] = old[t + 1]; continue; }
          for (let t = 0; t < old.length; t += 2) { featCollapse[old[t]] = 1; noCut[old[t]] = 1; }
          for (const i of q) { featCollapse[i] = 2; noCut[i] = 1; }
          dam = true;
          D.collapses[D.collapses.length - 1].dam = { x: dx0, y: dy0, h: hd * ZU, cells: q.length };
        }
      }
    }
  }
  // L1 (a): relief scale + plate tectonics — the last stage that reads no latitude (V3.4.2c cache cut, SPEC 11.1)
  function L1_tect(D, opt, mark) {
    const hs = D.hScale, U0 = D.U0;
    for (let i = 0; i < N; i++) if (D.H[i] > 0) D.H[i] *= hs;
    D.R = U0.R;
    tectonics(D, opt);
    mark('L1 tectonics');
  }
  function L1_crust(D, opt, mark) {
    const hs = D.hScale, U0 = D.U0;
    landforms(D, opt); // V3.2.1 ①②③⑤⑥⑦ + V3.2.2 groups 2–5 and the landmark slot (before the droplet erosion)
    edgeRim(D);
    mark('L1 landforms');
    erode(D.H, D.seed, opt.dyn, D.R);
    craterAge(D);
    seaLevelBand(D);
    glacial(D); // V3.2.1 ④ (after the erosion and the sea-level band, so the fjord depths stand as set)
    postErosionForms(D); // V3.2.2: kettle pits + seafloor (Group 1)
    volcanicLandforms(D); // V3.3.4: ignimbrite plateau, monogenetic field, maars, sector collapse + dammed lake
    edgeRim(D);
    mark('L1 erosion');
    refreshLand(D);
    D.lake = new Uint8Array(N);
    // padded macro relief for the climate solvers (same seed, continued beyond the window)
    D.Uat = (x, y) => { const h = U0.at(x, y); return h > 0 ? h * hs : h; };
  }
  // L2 大気・海洋: wide padded domain → wind, currents, heat budget, moisture & precipitation, fog
  function* L2_atmosOcean(D, opt, mark) {
    const P = buildPad(D);
    yield* globalWind(D, P);
    mark('L2 global wind');
    yield* currents(D, P);
    mark('L2 currents');
    yield* monthlyT0(D);
    mark('L2 heat');
    yield* windAndRain(D, P);
    mark('L2 wind+rain');
  }
  // L3 水文・地形形成: drainage, landforms, lakes (z_lake), rivers; then the lapse-rate refresh and volcanic fields
  function L3_hydro(D, opt, mark) {
    hydrology(D);
    mark('L3 hydro');
    refreshLand(D);
    for (let i = 0; i < N; i++) if (D.lake[i]) D.land[i] = 0;
    D.Hs = surfaceOf(D.H, D.zl, D.lake);
    D.Eb = fmap(D.H, (h, i) => (D.lake[i] && D.zl[i] > 0 ? D.zl[i] + h : h)); // bed elevation (lake floors)
    // lake surface spread a few cells beyond each shore (bicubic resampling of the detail grid needs it there)
    // V3.4.2a (SPEC 11): only the cells within 3 cells of a lake can change — the 3 dilation passes run on that list
    D.zlX = new Float32Array(N);
    {
      const zl = D.zl, near = new Uint8Array(N), cand = [];
      for (let i = 0; i < N; i++) {
        if (!(zl[i] > 0)) continue;
        D.zlX[i] = zl[i];
        const x = i % GW, y = (i / GW) | 0;
        for (let yy = Math.max(0, y - 3); yy <= Math.min(GH - 1, y + 3); yy++)
          for (let xx = Math.max(0, x - 3); xx <= Math.min(GW - 1, x + 3); xx++) { const j = yy * GW + xx; if (!near[j]) { near[j] = 1; cand.push(j); } }
      }
      cand.sort((p, q) => p - q);
      const z0 = new Float32Array(N);
      for (let pass = 0; pass < 3; pass++) {
        for (const i of cand) z0[i] = D.zlX[i];
        for (const i of cand) {
          if (z0[i] > 0) continue;
          const x = i % GW, y = (i / GW) | 0;
          let m = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < GW && yy < GH) m = Math.max(m, z0[yy * GW + xx]); }
          D.zlX[i] = m;
        }
      }
    }
    reprojectCurrents(D); // DAG exception ①: currents onto the final coastline
    monthlyT(D, opt); // DAG exception ②: the relief changed (incision, deltas, cliffs): refresh lapse-rate & aspect terms
    volcanicFields(D);
    mark('L3 volcanic fields');
  }
  // L4 地表: AI, snow, soil, vegetation probability, biome
  /* V3.4 (SPEC 6.3): five bedrock lithologies from the L1 history + large patches (15–40 km)
       0 granite / felsic basement — cratons, inselbergs, old orogens (hard R)
       1 basalt / mafic volcanic    — lava, volcanic bare ground, geothermal fields, rifts, monogenetic fields, ash
       2 sedimentary / sandstone    — foreland basins, cuestas, badlands, plateaus, soft rock
       3 limestone / carbonate      — platforms and cuesta / plateau tops in carbonate belts (patchy, a minority)
       4 metamorphic / schist       — orogen cores (uplift, folds, compression), old orogen roots
     Stored as weights D.rk0 … D.rk4 (sum 1) so the detail grid resamples them like any field. */
  const ROCK_JP = ['花崗岩質（珪長質）', '玄武岩質（苦鉄質）', '堆積岩質（砂岩・赤色岩）', '石灰岩質（炭酸塩岩）', '変成岩質（片麻岩・片岩）'];
  const VEG_JP = ['一年草・乾性草本', '多年草・湿性草本', '常緑広葉樹', '落葉広葉樹', '常緑針葉樹', '低木・灌木'];
  function rockLayer(D) {
    // patch noise (≈ 25 km, at least 5 cells) sampled on a half-resolution lattice and interpolated — 8× fewer noise calls
    const nz = Lab.Noise(D.seed + 6161), f = Math.min(D.km / 25, 0.2), LW = (GW >> 1) + 2, LH = (GH >> 1) + 2;
    const L1n = new Float32Array(LW * LH), L2n = new Float32Array(LW * LH), L3n = new Float32Array(LW * LH);
    for (let v = 0; v < LH; v++) for (let u = 0; u < LW; u++) {
      const x = u * 2, y = v * 2, k = v * LW + u;
      L1n[k] = nz.n2(x * f, y * f); L2n[k] = nz.n2(x * f + 17.3, y * f - 9.7); L3n[k] = nz.n2(x * f * 0.7 + 31.7, y * f * 0.7 - 8.1);
    }
    const lat2 = (A, x, y) => { const u = x >> 1, v = y >> 1, fx = (x & 1) * 0.5, fy = (y & 1) * 0.5, k = v * LW + u; return A[k] * (1 - fx) * (1 - fy) + A[k + 1] * fx * (1 - fy) + A[k + LW] * (1 - fx) * fy + A[k + LW + 1] * fx * fy; };
    const rk0 = new Float32Array(N), rk1 = new Float32Array(N), rk2 = new Float32Array(N), rk3 = new Float32Array(N), rk4 = new Float32Array(N);
    const Z0 = new Float32Array(N), A = (a) => a || Z0; // missing feature fields read as 0 (monomorphic loop)
    const cr = A(D.craton), ins = A(D.featInsel), old = A(D.oldOrog), geo = A(D.geo), mono = A(D.featMonoVolc), maar = A(D.featMaar), ign = A(D.featIgnimbrite);
    const rift = A(D.featRift), fore = A(D.fore), cue = A(D.featCuesta), bad = A(D.featBadland), plat = A(D.plat), bf = A(D.basinFill), fold = A(D.featFold), Ut = A(D.Ut);
    const lava = D.lava, vb = D.vbare, ash = D.ash, Rr = D.R, Hh = D.H, sig = D.stress;
    const tropY = Float32Array.from({ length: GH }, (_, y) => smooth(34, 22, Math.abs(latAt(D, y))));
    const p15 = (v) => (v > 0 ? v * Math.sqrt(v) : 0);
    for (let i = 0; i < N; i++) {
      const x = i % GW, y = (i / GW) | 0, R = Rr[i], ut = Math.max(0, Ut[i]) / ZU, c = cr[i], pl = plat[i], oo = old[i], cu = cue[i] > 0 ? 1 : 0;
      let w0 = 0.15 + c * (0.6 + 0.6 * R) + 0.8 * ins[i] + 0.45 * oo + 0.3 * smooth(0.7, 0.95, R);
      let w1 = 0.05 + 1.4 * Math.max(lava[i], vb[i], 0.8 * geo[i], 0.5 * ash[i], mono[i] > 0 ? 0.7 : 0, maar[i] > 0 ? 0.8 : 0, 0.6 * ign[i], rift[i] > 0 ? 0.5 : 0);
      let w2 = 0.2 + 0.9 * fore[i] + 0.7 * cu + (bad[i] > 0 ? 0.8 : 0) + 0.45 * pl + 0.4 * (1 - R) + 0.5 * smooth(0, 0.004, bf[i]);
      // carbonate platforms: shelf / lowland sediments, mostly in the warm belt (|φ| < 30°), in patches
      let w3 = (0.1 + 0.5 * pl + 0.45 * cu + 0.7 * smooth(0.15, 0.03, Hh[i]) * (0.3 + 0.7 * tropY[y]) * (1 - 0.7 * c)) * smooth(0.05, 0.45, lat2(L3n, x, y));
      // metamorphic: exhumed orogenic cores (deep uplift × compression), folds, old orogens
      let w4 = 0.06 + 1.1 * smooth(0.35, 0.9, ut) * smooth(0.1, 0.6, Math.max(0, sig[i])) + 0.6 * fold[i] + 0.35 * oo;
      // oceanic islands / arcs without continental crust: basaltic basement
      w1 += 0.3 * (1 - c) * (1 - pl) * (1 - fore[i]) * (1 - oo) * smooth(0.6, 0.2, ut);
      // two noise fields shared by the five weights (±, sum), then ^1.5 and normalisation
      const n1 = lat2(L1n, x, y), n2 = lat2(L2n, x, y);
      w0 = p15(w0 * (1 + 0.55 * n1)); w1 = p15(w1 * (1 + 0.55 * n2)); w2 = p15(w2 * (1 - 0.55 * n1)); w3 = p15(w3 * (1 - 0.55 * n2)); w4 = p15(w4 * (1 + 0.4 * (n1 + n2)));
      const t = w0 + w1 + w2 + w3 + w4 || 1;
      rk0[i] = w0 / t; rk1[i] = w1 / t; rk2[i] = w2 / t; rk3[i] = w3 / t; rk4[i] = w4 / t;
    }
    const rk = [rk0, rk1, rk2, rk3, rk4];
    D.rk0 = rk[0]; D.rk1 = rk[1]; D.rk2 = rk[2]; D.rk3 = rk[3]; D.rk4 = rk[4];
  }
  function* L4_surface(D, mark) {
    D.swe = Array.from({ length: MONTHS }, () => new Float32Array(N));
    rockLayer(D);
    mark('L4 rock');
    yield* classifyL4(D);
    mark('L4 surface');
  }

  /* ======================= public: full generation (seed-fixed layers L0–L4, L5 reserved) ======================= */
  // V3.4.2c: further kernels — gw (global wind, 12 months), mt (first heat budget, 12 row bands), cl (L4 surface, 12 row
  // bands); the worker spreads only cur / rain over its pool and runs the light ones inline (SPEC 11.1).
  // V3.4.2b (SPEC 11.1): the pipeline is a generator. At the two 12-month sections of L2 it yields a request
  // { kind, K, KM } (shared inputs, per-month inputs) and resumes with the 12 month results in month order. The sync
  // driver (generate) runs the kernels inline; the generation worker (map_worker.js) splits the months over a pool
  // of sub-workers. Either way every month is the same pure function of the same inputs → bit-identical output.
  const KERNELS = { gw: gwMonth, cur: curMonth, mt: mtRows, rain: rainMonth, cl: clRows };
  function runMonths(req, months) { return months.map((m) => KERNELS[req.kind](req.K, req.KM[m], m)); }
  function generate(seed, opt) {
    const g = generateSteps(seed, opt);
    let r = g.next();
    while (!r.done) r = g.next(runMonths(r.value, r.value.KM.map((_, m) => m)));
    return r.value;
  }
  // V3.4.2c (SPEC 11.1): intermediate cache of L0 + L1 (a). With opt.reuse the state after tectonics is kept (one
  // entry: deep copy of D + the RNG state); a later call with the same seed and the same options except the latitude
  // starts from a fresh deep copy of it, sets φ_c, restores the RNG state and continues → the same numbers as a full run
  let L1C = [], lastReuse = false; // up to 2 entries (the current map and a prefetched / previous one), newest first
  const L1C_MAX = 2;
  const l1Store = (key, D) => { L1C = [{ key, D: cloneDeep(D, new Map()), st: D.rng.state() }, ...L1C.filter((e) => e.key !== key)].slice(0, L1C_MAX); };
  function cloneDeep(v, memo) {
    if (v === null || typeof v !== 'object') return v; // numbers, strings, functions (pure closures) by reference
    let o = memo.get(v);
    if (o !== undefined) return o; // aliases (D.H ≡ D.U0.H, D.R ≡ D.U0.R) stay aliases
    if (ArrayBuffer.isView(v)) { o = v.slice(); memo.set(v, o); return o; }
    o = Array.isArray(v) ? new Array(v.length) : {};
    memo.set(v, o);
    for (const k of Object.keys(v)) o[k] = cloneDeep(v[k], memo);
    return o;
  }
  const reuseKey = (seed, opt) => JSON.stringify([seed, Object.keys(opt).filter((k) => k !== 'latDeg' && k !== 'reuse').sort().map((k) => [k, opt[k]])]);
  // fill the cache for (seed, opt) without generating (a map that arrived from elsewhere, e.g. the prefetch worker)
  function primeReuse(seed, opt) {
    const key = reuseKey(seed, opt);
    if (L1C.some((e) => e.key === key)) return false;
    const D = L0_space(seed, opt);
    L1_tect(D, opt, () => {});
    l1Store(key, D);
    return true;
  }
  function* generateSteps(seed, opt) {
    const t0 = performance.now(), tm = {};
    const mark = (k) => { tm[k] = Math.round(performance.now() - t0); };
    const key = opt.reuse ? reuseKey(seed, opt) : null;
    let D;
    const hit = key ? L1C.find((e) => e.key === key) : null;
    lastReuse = !!hit;
    if (hit) {
      D = cloneDeep(hit.D, new Map());
      D.rng.state(hit.st);
      D.phiC = phiOf(opt);
      mark('L1 tectonics');
      L1C = [hit, ...L1C.filter((e) => e !== hit)];
    } else {
      D = L0_space(seed, opt);
      L1_tect(D, opt, mark);
      if (key) l1Store(key, D);
    }
    L1_crust(D, opt, mark);
    yield* L2_atmosOcean(D, opt, mark);
    L3_hydro(D, opt, mark);
    yield* L4_surface(D, mark);
    placeNames(D);
    L5_human(D);
    mark('names');
    delete D.U0;
    D.timing = tm;
    return D;
  }

  /* ======================= viewport detail grid (zoom-dependent layer) ======================= */
  // Region (rx0, ry0, rw, rh) in base-cell coords at fw × fh cells. Everything seed-fixed (relief skeleton,
  // climate, rivers, coast) is resampled with C1-smooth bicubic weights (separable, shared by all fields → no
  // bilinear creases / block patterns); only sub-cell relief noise and small tributaries above a fixed
  // drainage-area threshold are added here.
  function* detailGen(D, rx0, ry0, rw, rh, fw, fh) {
    const n = fw * fh, cs = rw / fw;
    const FS = { w: fw, h: fh, x0: rx0, y0: ry0, cs, detail: true, kz: D.kz, km: D.km, phiC: D.phiC, latSpan: D.latSpan, seed: D.seed, wind: D.wind, windAnn: D.windAnn };
    const nzA = Lab.Noise(D.seed + 4242), nzB = Lab.Noise(D.seed + 4343);
    const nOct = clamp(Math.floor(Math.log2(2 / (2.2 * cs))) + 1, 1, 7);
    const bxs = new Float32Array(fw), bys = new Float32Array(fh);
    for (let i = 0; i < fw; i++) bxs[i] = rx0 + (i + 0.5) * cs - 0.5;
    for (let j = 0; j < fh; j++) bys[j] = ry0 + (j + 0.5) * cs - 0.5;
    // separable Catmull-Rom weights + clamped indices per column / row
    const cw = (t) => [((-t + 2) * t - 1) * t * 0.5, ((3 * t - 5) * t * t + 2) * 0.5, ((-3 * t + 4) * t + 1) * t * 0.5, (t - 1) * t * t * 0.5];
    const XI = new Int32Array(fw * 4), XW = new Float32Array(fw * 4), YI = new Int32Array(fh * 4), YW = new Float32Array(fh * 4);
    for (let i = 0; i < fw; i++) {
      const x = clamp(bxs[i], 0, GW - 1), xi = Math.floor(x), w4 = cw(x - xi);
      for (let k = 0; k < 4; k++) { XI[i * 4 + k] = clamp(xi - 1 + k, 0, GW - 1); XW[i * 4 + k] = w4[k]; }
    }
    for (let j = 0; j < fh; j++) {
      const y = clamp(bys[j], 0, GH - 1), yi = Math.floor(y), w4 = cw(y - yi);
      for (let k = 0; k < 4; k++) { YI[j * 4 + k] = clamp(yi - 1 + k, 0, GH - 1) * GW; YW[j * 4 + k] = w4[k]; }
    }
    const bc = (a, i, j) => {
      let s = 0;
      for (let q = 0; q < 4; q++) {
        const r = YI[j * 4 + q], wy = YW[j * 4 + q];
        s += wy * (a[r + XI[i * 4]] * XW[i * 4] + a[r + XI[i * 4 + 1]] * XW[i * 4 + 1] + a[r + XI[i * 4 + 2]] * XW[i * 4 + 2] + a[r + XI[i * 4 + 3]] * XW[i * 4 + 3]);
      }
      return s;
    };
    // V3.4.2a (SPEC 11): separable, field-major evaluation of bc — the horizontal 4-tap sums of every base row the
    // region needs are computed once per field (float64 row buffer) and combined vertically in the order of bc
    // (s = 0 + wy0·h0 + wy1·h1 + wy2·h2 + wy3·h3): bit-identical to bc(a, i, j) at every fine cell
    const rowSlot = new Int32Array(GH).fill(-1), rowsU = [];
    for (let j = 0; j < fh * 4; j++) { const r = YI[j] / GW; if (rowSlot[r] < 0) { rowSlot[r] = rowsU.length; rowsU.push(YI[j]); } }
    const nSl = rowsU.length, hbuf = new Float64Array(nSl * fw), YS = new Int32Array(fh * 4);
    for (let j = 0; j < fh * 4; j++) YS[j] = rowSlot[YI[j] / GW] * fw;
    const interp = (a, out) => {
      for (let sl = 0; sl < nSl; sl++) {
        const r = rowsU[sl], o = sl * fw;
        for (let i = 0; i < fw; i++) { const i4 = i * 4; hbuf[o + i] = a[r + XI[i4]] * XW[i4] + a[r + XI[i4 + 1]] * XW[i4 + 1] + a[r + XI[i4 + 2]] * XW[i4 + 2] + a[r + XI[i4 + 3]] * XW[i4 + 3]; }
      }
      for (let j = 0; j < fh; j++) {
        const j4 = j * 4, s0 = YS[j4], s1 = YS[j4 + 1], s2 = YS[j4 + 2], s3 = YS[j4 + 3], w0 = YW[j4], w1 = YW[j4 + 1], w2 = YW[j4 + 2], w3 = YW[j4 + 3], ok = j * fw;
        for (let i = 0; i < fw; i++) out[ok + i] = 0 + w0 * hbuf[s0 + i] + w1 * hbuf[s1 + i] + w2 * hbuf[s2 + i] + w3 * hbuf[s3 + i];
      }
      return out;
    };
    const fields = ['R', 'lakeF', 'saltF', 'lagF', 'WET', 'S', 'ash', 'lava', 'vbare', 'cliff', 'beach', 'fan', 'Q', 'delta', 'sand', 'levee', 'dune', 'terF', 'bswF', 'reefF', 'rlagF', 'barF', 'tidF', 'playF', 'owF', 'idF', 'rk0', 'rk1', 'rk2', 'rk3', 'rk4'];
    if (D.cities && D.cities.length) fields.push('U'); // L5 habitability: only once settlements exist (frozen until V4.0: U ≡ 0)
    for (const f of fields) FS[f] = new Float32Array(n);
    const H = new Float32Array(n), Hb = new Float32Array(n), CI = new Uint8Array(n), ZL = new Float32Array(n);
    const deltaF = Float32Array.from(D.delta), sandF = Float32Array.from(D.sand);
    const src = { ...D, delta: deltaF, sand: sandF };
    // distance to the seed-fixed vector rivers (fine cells) — channels & floodplains follow them exactly
    const rmask = new Uint8Array(n), rW = new Float32Array(n), cellM0 = cs * D.km * 1000;
    const CV = new Float32Array(n), WV = new Float32Array(n), MB = new Float32Array(n).fill(9);
    for (const r of D.rivers) {
      for (let k = 1; k < r.length; k++) {
        const ax = (r[k - 1][0] + 0.5 - rx0) / cs - 0.5, ay = (r[k - 1][1] + 0.5 - ry0) / cs - 0.5;
        const bx = (r[k][0] + 0.5 - rx0) / cs - 0.5, by = (r[k][1] + 0.5 - ry0) / cs - 0.5;
        if (Math.max(ax, bx) < -2 || Math.min(ax, bx) > fw + 1 || Math.max(ay, by) < -2 || Math.min(ay, by) > fh + 1) continue;
        const steps = Math.ceil(hyp2(bx - ax, by - ay)) + 1;
        for (let s = 0; s <= steps; s++) {
          const xi = Math.round(ax + ((bx - ax) * s) / steps), yi = Math.round(ay + ((by - ay) * s) / steps);
          if (xi < 0 || yi < 0 || xi >= fw || yi >= fh) continue;
          rmask[yi * fw + xi] = 1; rW[yi * fw + xi] = Math.max(rW[yi * fw + xi], r[k][2]);
        }
        // channel baked into the fine relief: bed cut d = 1.2·√W + 2 m over the channel core (half-width
        // max(0.6 cell, W/2)), a valley of half-width 3 W lowered by 0.35 d, and toward a sea mouth the bed target
        // falls below sea level, linearly over L_m = max(2 km, 12 W): the river opens into the sea in the terrain
        const W = r[k][2];
        if (W < 8) continue;
        const dep = Math.min(60, 1.2 * Math.sqrt(W) + 2) / ZU, Rc = Math.max(0.6, (0.5 * W) / cellM0), Rv = clamp((3 * W) / cellM0, Rc + 0.5, 14);
        const dl = r.ce ? r.ce[k] * D.km * 1000 : 1e9, Lm = Math.max(3000, 20 * W), mouth = dl < Lm;
        const zt = mouth ? -dep * (1 - dl / Lm) + 0.0006 * (dl / Lm) : 9;
        const sp = Math.max(0.7, Rv / 3), ns = Math.max(1, Math.ceil(hyp2(bx - ax, by - ay) / sp)), Ri = Math.ceil(Rv);
        for (let s = 1; s <= ns; s++) {
          const cx = ax + ((bx - ax) * s) / ns, cy = ay + ((by - ay) * s) / ns;
          if (cx < -Ri || cy < -Ri || cx > fw + Ri || cy > fh + Ri) continue;
          for (let yy = Math.max(0, Math.floor(cy - Rv)); yy <= Math.min(fh - 1, Math.ceil(cy + Rv)); yy++)
            for (let xx = Math.max(0, Math.floor(cx - Rv)); xx <= Math.min(fw - 1, Math.ceil(cx + Rv)); xx++) {
              const d = hyp2(xx - cx, yy - cy);
              if (d > Rv) continue;
              const q = yy * fw + xx, c = d <= Rc ? dep : dep * 0.35 * (1 - ((d - Rc) / (Rv - Rc)) ** 2);
              if (c > CV[q]) CV[q] = c;
              if (W > WV[q]) WV[q] = W;
              if (mouth && d <= Rc + 0.5 && zt < MB[q]) MB[q] = zt;
            }
        }
      }
    }
    // estuary funnels (Savenije): bed carved below sea level over the tidal reach x < 0.64 L_e (W ≥ 1.26 W_r)
    const est = new Float32Array(n);
    for (const E of D.estuaries || []) {
      const r = D.rivers[E.ri], ce = r.ce, kmU = D.km * 1000, Lb = 0.3 * E.Le;
      for (let k = r.length - 1; k >= 0; k--) {
        const dl = ce[k] * kmU;
        if (dl > 0.64 * E.Le) break;
        const f = Math.exp(-dl / Lb), R = (E.W * (1 + 2.4 * f)) / 2 / cellM0; // half-width (fine cells)
        const cx = (r[k][0] + 0.5 - rx0) / cs - 0.5, cy = (r[k][1] + 0.5 - ry0) / cs - 0.5, Rc = Math.ceil(R);
        if (cx < -Rc - 1 || cy < -Rc - 1 || cx > fw + Rc || cy > fh + Rc) continue;
        for (let yy = Math.max(0, Math.floor(cy - Rc)); yy <= Math.min(fh - 1, Math.ceil(cy + Rc)); yy++)
          for (let xx = Math.max(0, Math.floor(cx - Rc)); xx <= Math.min(fw - 1, Math.ceil(cx + Rc)); xx++) {
            const d = hyp2(xx - cx, yy - cy);
            if (d <= R + 0.5) { const q = yy * fw + xx, v = f * smooth(R + 0.5, R - 0.5, d); if (v > est[q]) est[q] = v; }
          }
      }
    }
    yield 'relief';
    for (let q = 0; q < fields.length; q++) { interp(src[fields[q]], FS[fields[q]]); if ((q & 7) === 7) yield 'relief'; }
    const HbI = interp(D.Eb, new Float64Array(n));
    const dRiv = Lab.distField(rmask, fw, fh);
    const cellM = cs * D.km * 1000; // metres per fine cell
    for (let j = 0; j < fh; j++) {
      const by = bys[j];
      if ((j & 15) === 15) yield 'relief';
      for (let i = 0; i < fw; i++) {
        const bx = bxs[i], k = j * fw + i;
        CI[k] = D.CI[clamp(Math.round(by), 0, GH - 1) * GW + clamp(Math.round(bx), 0, GW - 1)];
        // bed elevation: lake floors at z_lake − depth (resampled together with the surrounding land, so a highland
        // lake sits in a shallow basin instead of a pit down to sea level)
        const hb = HbI[k];
        Hb[k] = hb;
        // V3.3 continuous lake shore: inside the shore band of the (bicubic) lake mask the shoreline follows the
        // contour z_topo = z_water of the bicubic bed and the bicubic water surface, shifted by at most ±0.3 of the
        // mask (≈ half a base cell), so a zoomed lake keeps its extent and never floods the land beyond its basin
        const lf = FS.lakeF[k];
        if (lf > 0.15 && lf < 0.85) {
          const zw = bc(D.zlX, i, j);
          if (zw > 0.0004) FS.lakeF[k] = clamp(lf + clamp((zw - hb) / 0.004, -1, 1) * 0.3 * smooth(0.15, 0.4, lf) * smooth(0.85, 0.6, lf), 0, 1);
        }
        if (FS.lakeF[k] > 0.5) {
          const zs = bc(D.zlX, i, j);
          if (zs > 0.0004) { ZL[k] = zs; H[k] = Math.min(-0.0008, hb - zs); }
          else H[k] = Math.min(-0.002, hb);
          continue;
        }
        const sl = samp(D.SL, GW, GH, bx, by);
        const mtn = smooth(0.12, 0.55, hb);
        const dm = dRiv[k] * cellM, wr = Math.max(30, WV[k] || rW[k] || 60);
        const flood = Math.exp(-((dm / (wr * 8 + cellM)) ** 2)); // floodplain around the fixed channels (wider in v10)
        const rough = (0.18 + 2.2 * smooth(0.002, 0.03, sl) + 1.4 * mtn) * (1 - 0.9 * flood) * (1 - 0.6 * FS.beach[k]);
        let sum = 0, amp = 0.0055, f = 0.5, vall = 0;
        for (let o = 0; o < nOct; o++) {
          const a = nzA.n2(bx * f, by * f);
          const r = 0.5 - Math.abs(nzB.n2(bx * f + 3.1, by * f + 7.7));
          sum += amp * (a * (1 - mtn) + r * mtn * 1.7);
          vall += (sl + 0.0015) * (1 / f) * 0.5 * (Math.abs(nzA.n2(bx * f + 11.3, by * f - 4.1)) - 0.3);
          amp *= 0.56; f *= 2;
        }
        // near the shoreline the sub-cell noise is scaled down with |hb|, so the coast follows the smooth bicubic
        // zero line of the base relief plus a small fractal wiggle (no blocky distance-field contours on low,
        // gently sloping coasts)
        const ld = samp(D.LD, GW, GH, bx, by), wd = samp(D.WD, GW, GH, bx, by);
        const cz = ld < 2.5 && wd < 2.5 ? clamp(0.3 + Math.abs(hb) / 0.006, 0, 1) : 1;
        let h = hb + (sum * rough + vall * (1 - flood)) * cz;
        // channel incision along the fixed rivers, never below sea level on land (the coast stays where it is)
        let inc = Math.max(CV[k], 0.002 * Math.exp(-((dm / Math.max(wr, cellM * 0.7)) ** 2)));
        if (hb > 0) inc = Math.min(inc, Math.max(0, h - 0.0008));
        h -= inc;
        if (ld > 2.5 || (hb > 0.004 && ld > 0.6)) h = Math.max(h, 0.0015 + Math.max(0, hb) * 0.3);
        else if (wd > 1.5) h = Math.min(h, -0.003);
        if (FS.sand[k] > 0.5 && hb > -0.002) h = Math.max(h, 0.001);
        if (est[k] > 0.12 && ld < 2.5) h = Math.min(h, -(0.0003 + 0.0022 * est[k])); // estuary funnel bed (2–10 m)
        if (MB[k] < 9 && ld < 3) h = Math.min(h, MB[k]); // channel bed sloping into the sea at the mouth
        H[k] = h;
      }
    }
    FS.H = H; FS.lake = FS.lakeF; FS.CI = CI; FS.zl = ZL; FS.Hs = surfaceOf(H, ZL, FS.lakeF);
    const GX = new Float32Array(n), GY = new Float32Array(n);
    for (let j = 0; j < fh; j++)
      for (let i = 0; i < fw; i++) {
        const k = j * fw + i;
        const Hs = FS.Hs;
        const xl = Math.max(0, Hs[j * fw + Math.max(0, i - 1)]), xr = Math.max(0, Hs[j * fw + Math.min(fw - 1, i + 1)]);
        const yu = Math.max(0, Hs[Math.max(0, j - 1) * fw + i]), yd = Math.max(0, Hs[Math.min(fh - 1, j + 1) * fw + i]);
        GX[k] = (xr - xl) / (2 * cs);
        GY[k] = (yd - yu) / (2 * cs);
      }
    FS.GX = GX; FS.GY = GY;
    // fine climate: bicubic monthly fields + sub-grid lapse rate, aspect and windward corrections
    FS.Ts = Array.from({ length: MONTHS }, () => new Float32Array(n));
    FS.Ps = Array.from({ length: MONTHS }, () => new Float32Array(n));
    FS.Pann = new Float32Array(n); FS.Tann = new Float32Array(n);
    const kz = D.kz;
    // V3.4.2a (SPEC 11): month-major — per-cell terms once, then per month the two separable bicubic fields; every
    // value is formed with the same operations in the same order as the former cell-major loop
    {
      const gbxA = interp(D.GX, new Float64Array(n)), gbyA = interp(D.GY, new Float64Array(n));
      const ZD = new Float64Array(n), NFY = new Float64Array(n), NFF = new Float64Array(n), NBY = new Float64Array(n), NBB = new Float64Array(n);
      const KMr = new Float64Array(fh * MONTHS), CBr = new Float64Array(fh * MONTHS), SBr = new Float64Array(fh * MONTHS);
      const CXc = new Float64Array(fw), CYr = new Float64Array(fh);
      for (let i = 0; i < fw; i++) CXc[i] = (bxs[i] + 0.5) / CF - 0.5;
      for (let j = 0; j < fh; j++) {
        const by = bys[j], phi = latAt(D, by), KM = Array.from({ length: MONTHS }, (_, m) => KMof(m, sHemi(phi)));
        const sv = KM.map((_, m) => sunVec(phi, declM(m)));
        CYr[j] = (by + 0.5) / CF - 0.5;
        for (let m = 0; m < MONTHS; m++) { KMr[j * MONTHS + m] = KM[m]; CBr[j * MONTHS + m] = sv[m][0]; SBr[j * MONTHS + m] = sv[m][1]; }
        for (let i = 0; i < fw; i++) {
          const k = j * fw + i;
          const zf = Math.max(0, FS.Hs[k]) * ZU, zb = Math.max(0, ZL[k] > 0 ? ZL[k] : Hb[k]) * ZU;
          ZD[k] = zf - zb;
          const gbx = gbxA[k], gby = gbyA[k];
          const nfy = -GY[k] * kz, nff = 1 / Math.sqrt(GX[k] * GX[k] * kz * kz + nfy * nfy + 1);
          const nby = -gby * kz, nbb = 1 / Math.sqrt(gbx * gbx * kz * kz + nby * nby + 1);
          NFY[k] = nfy; NFF[k] = nff; NBY[k] = nby; NBB[k] = nbb;
        }
      }
      yield 'climate';
      const TI = new Float64Array(n), PI = new Float64Array(n), TA = new Float64Array(n), PA = new Float64Array(n);
      for (let m = 0; m < MONTHS; m++) {
        interp(D.Ts[m], TI); interp(D.Ps[m], PI);
        const W = D.wind[m], Tm = FS.Ts[m], Pm = FS.Ps[m];
        for (let j = 0; j < fh; j++) {
          const cb = CBr[j * MONTHS + m], sb = SBr[j * MONTHS + m], km = KMr[j * MONTHS + m], cy = CYr[j];
          for (let i = 0; i < fw; i++) {
            const k = j * fw + i, cx = CXc[i];
            const dIns = H[k] > 0 ? (NFY[k] * cb + sb) * NFF[k] - (NBY[k] * cb + sb) * NBB[k] : 0;
            const t = TI[k] - 0.0065 * ZD[k] + dIns * km;
            Tm[k] = t; TA[k] += t;
            const wu = samp(W.u, CW, CH, cx, cy), wv = samp(W.v, CW, CH, cx, cy);
            const dl = (wu * (GX[k] - gbxA[k]) + wv * (GY[k] - gbyA[k])) * kz;
            const p = Math.max(0, PI[k]) * clamp(1 + dl * 1.6, 0.45, 2.2);
            Pm[k] = p; PA[k] += p;
          }
        }
        yield 'climate';
      }
      for (let k = 0; k < n; k++) { FS.Tann[k] = TA[k] / MONTHS; FS.Pann[k] = PA[k]; }
    }
    yield 'drainage';
    // fine drainage: jittered routing surface, priority-flood, D8 → tributaries above a FIXED drainage area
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
    for (let k = 0; k < n; k++) if (H[k] > 0) land.push(k);
    const ord = [];
    for (let q = Hr.order.length - 1; q >= 0; q--) if (H[Hr.order[q]] > 0) ord.push(Hr.order[q]);
    // D∞ (Tarboton 1997) on the filled fine surface: flow angle per cell, area split between the two receivers
    const Dn = dinf(Hr, fw, fh, (i) => H[i] > 0, null);
    const rec = dinfMain(Dn, fw, n).rec;
    const fineA = (cs * D.km) ** 2; // km² per fine cell
    const acc = new Float32Array(n);
    for (const k of ord) {
      acc[k] += fineA * clamp(FS.Q[k] / 600, 0.15, 2); // runoff-weighted area (km²)
      const a = Dn.r1[k], b2 = Dn.r2[k], w1 = Dn.w1[k];
      if (a >= 0 && H[a] > 0) acc[a] += acc[k] * w1;
      if (b2 >= 0 && H[b2] > 0) acc[b2] += acc[k] * (1 - w1);
    }
    // stream initiation: a fixed physical area (km²); the cell-count floor only hides what the grid cannot resolve
    const A_T = 2.5;
    const thr = Math.max(A_T, 36 * fineA);
    FS.streamThr = thr;
    const isS = new Uint8Array(n), mainC = new Uint8Array(n);
    // no channels across filled pits / flats: there the priority-flood routing is artificial (parallel straight runs)
    for (const k of land) {
      mainC[k] = dRiv[k] * cellM <= Math.max(60, rW[k] * 1.5) + cellM * 1.5 ? 1 : 0; // corridor of a fixed river
      if (acc[k] >= thr && Hr[k] - H[k] < 2e-5 && !mainC[k]) isS[k] = 1;
    }
    const upc = new Uint8Array(n);
    for (const k of land) if (isS[k] && rec[k] >= 0 && isS[rec[k]]) upc[rec[k]]++;
    const owner = new Int32Array(n).fill(-1), streams = [];
    const ssrc = new Float32Array(n);
    // sub-cell streamlines of the D∞ field (half-cell steps) → tributaries bend continuously and meet at natural
    // angles; real channel width (m): the shared chanW(Q, S) of the wide view, Q ≈ runoff-weighted area × 600 mm/yr
    const Pt = (x, y, a) => {
      const bx = rx0 + (x + 0.5) * cs - 0.5, by = ry0 + (y + 0.5) * cs - 0.5;
      const Qs = Math.max(0.005, a * 0.019), Sl = clamp(samp(D.SL, GW, GH, bx, by) * D.kz, 1e-4, 0.5);
      return [bx, by, chanWD(D, Qs, Sl), 1];
    };
    for (const k of ord) {
      if (!isS[k] || upc[k] || owner[k] >= 0) continue;
      const id = streams.length, pts = [];
      let qa = 0;
      streamline(k % fw, (k / fw) | 0, fw, fh, Dn.vx, Dn.vy, rec,
        (c, x, y) => {
          if (H[c] <= 0 || mainC[c] || (owner[c] >= 0 && owner[c] !== id)) { pts.push(Pt(x, y, Math.max(qa, acc[c]))); return true; }
          return false;
        },
        (x, y, c) => {
          qa = Math.max(qa, acc[c]);
          if (owner[c] < 0) owner[c] = id;
          ssrc[c] = Math.min(1, Math.log(1 + qa / thr) / 2.5);
          pts.push(Pt(x, y, qa));
        }, 8000);
      if (pts.length > 10) streams.push(catmull(pts.filter((_, q) => q % 3 === 0 || q === pts.length - 1), 3));
      else streams.push([]); // (keeps ids aligned with owner)
    }
    for (let q = streams.length - 1; q >= 0; q--) if (!streams[q].length) streams.splice(q, 1);
    FS.streams = streams;
    yield 'soil';
    const sb = blur(ssrc, fw, fh, 2, 2);
    for (let k = 0; k < n; k++) FS.S[k] += sb[k] * 300;
    const lm = new Uint8Array(n), sm2 = new Uint8Array(n);
    for (let k = 0; k < n; k++) { lm[k] = H[k] > 0 ? 1 : 0; sm2[k] = H[k] > 0 || FS.lakeF[k] > 0.5 ? 0 : 1; }
    const wd = Lab.distField(lm, fw, fh), ld = Lab.distField(sm2, fw, fh);
    for (let k = 0; k < n; k++) { wd[k] *= cs; ld[k] *= cs; }
    FS.WD = wd; FS.LD = ld;
    yield 'classify';
    classify(FS, D);
    return FS;
  }
  function detail(D, rx0, ry0, rw, rh, fw, fh) {
    const g = detailGen(D, rx0, ry0, rw, rh, fw, fh);
    for (;;) { const r = g.next(); if (r.done) return r.value; }
  }

  // wind sample at base coords for month index (0..11, 12 = annual mean)
  function windAt(D, mi, x, y) {
    const W = mi < 12 ? D.wind[mi] : D.windAnn;
    const cx = (x + 0.5) / CF - 0.5, cy = (y + 0.5) / CF - 0.5;
    // [u, v, windW] (windW: relative vertical flow, + ascent / − descent; SPEC 4.3.2)
    return [samp(W.u, CW, CH, cx, cy), samp(W.v, CW, CH, cx, cy), samp(mi < 12 ? D.windW[mi] : D.windWAnn, CW, CH, cx, cy)];
  }
  // V3.3.4 (SPEC 4.2.2): upper-level wind W_high (anti-trades / jet; not blocked by the relief) → [u, v]
  function windHiAt(D, mi, x, y) {
    const W = mi < 12 ? D.windHi[mi] : D.windHiAnn;
    const cx = (x + 0.5) / CF - 0.5, cy = (y + 0.5) / CF - 0.5;
    return [samp(W.u, CW, CH, cx, cy), samp(W.v, CW, CH, cx, cy)];
  }
  // V3.3.4 (SPEC 4.2.1): three-cell circulation at a base cell → [w_merid, Δφ = φ − φ_ITCZ(x, m)] (annual: mean ITCZ)
  function circAt(D, mi, x, y) {
    const cx = (x + 0.5) / CF - 0.5, cy = (y + 0.5) / CF - 0.5, ix = clamp(Math.round(cx), 0, CW - 1);
    let it = 0;
    if (mi < 12) it = D.itczLat[mi][ix]; else for (let m = 0; m < MONTHS; m++) it += D.itczLat[m][ix] / MONTHS;
    return [samp(mi < 12 ? D.wmerid[mi] : D.wmeridAnn, CW, CH, cx, cy), latAt(D, y) - it];
  }
  function currentAt(D, x, y, m) {
    const cx = (x + 0.5) / CF - 0.5, cy = (y + 0.5) / CF - 0.5;
    // m = month index (0–11) → that month's currents & SST anomaly; otherwise the annual mean
    const ok = m !== undefined && m < 12 && D.curM;
    const C = ok ? D.curM[m] : D.cur, T = ok ? D.dTseaM[m] : D.dTsea, U = ok ? D.upwM[m] : D.upw;
    return [samp(C.u, CW, CH, cx, cy), samp(C.v, CW, CH, cx, cy), samp(T, CW, CH, cx, cy), samp(U, CW, CH, cx, cy)];
  }

  /* ======================= UI data contract (L0–L4 → names the UI reads) =======================
     A read-only view of the layer outputs for the UI (inspector, status line, legends). Large fields are shared
     with D (zero-copy) where the layout already matches; monthly base-grid fields are packed month-major
     (index m·N + i), climate-grid fields month-major with u / v planes (index (2m + k)·NC + c). Units: m, °C, mm,
     m/s (v = +y, i.e. toward the bottom of the map), km². Built once per generation (≈ 20 ms). */
  const WT = { LAND: 0, SEA: 1, LAKE: 2, SALT: 3, LAGOON: 4, RIVER: 5 };
  const TTYPE_JP = { island: '孤島', archi: '群島', bay: '半島・湾', coast: '大陸沿岸', strait: '海峡', continent: '大陸' };
  const SOIL_JP = ['肥沃土', '砂礫', '裸岩', '火山性'];
  const PFT_JP = ['常緑広葉樹', '落葉広葉樹', '針葉樹', '草本', '低木・ツンドラ', '湿地植生'];
  // V3.4.2a (SPEC 9): PFT cover of one base cell from the biome memberships × vegetation probability (the same split
  // the aerial colours use), written as float32 into out[0..5] (evergreen broadleaf, deciduous broadleaf, conifer,
  // grass, tundra, wetland herb); 0 off land. Replaces the whole-map A.pft_cover.
  const pftW = new Float32Array(NB);
  function pftAt(D, i, out) {
    const o = out || new Float32Array(6);
    o.fill(0);
    if (!D.land[i]) return o;
    const w = pftW;
    let tw = -99, tc = 99, ta = 0;
    for (let m = 0; m < MONTHS; m++) { const t = D.Ts[m][i]; ta += t; if (t > tw) tw = t; if (t < tc) tc = t; }
    ta /= MONTHS;
    const slp = slopeDeg(D.GX[i], D.GY[i], D.kz), ai = D.AI[i] * (1 + 0.25 * D.ash[i]);
    memberships(w, ta, tw, tc, tw - tc, ai, slp, wetnessOf(D.S[i], D.WET[i], slp, D.H[i] * ZU, D.AI[i]), Math.max(D.lava[i], D.vbare[i] * 0.85), D.perm[i] / 255);
    const veg = D.veg[i] * (1 - w[B.ICE]);
    let ev = w[B.RAINFOREST] + 0.3 * w[B.SAVANNA], de = w[B.TEMPERATE], co = w[B.TAIGA];
    if (ev + de + co < 0.05) { const bo = smooth(6, 2, ta), tr = smooth(13, 17, ta + 6); co = bo; de = (1 - bo) * (1 - tr); ev = (1 - bo) * tr; }
    const ts = ev + de + co;
    const herbPot = (w[B.GRASS] + w[B.SAVANNA] + w[B.TUNDRA] + w[B.WETLAND] + 0.9 * (w[B.TAIGA] + w[B.TEMPERATE] + w[B.RAINFOREST])) / Math.max(0.05, 1 - w[B.ICE]);
    const hcov = clamp(herbPot * smooth(0.05, 0.4, D.AI[i]) * (0.25 + 0.75 * smooth(0.05, 0.5, D.fert[i])) * (1 - 0.85 * D.soilR[i]) * (1 - 0.9 * D.lava[i]), 0, 1) * (1 - veg);
    const gw = w[B.GRASS] + w[B.SAVANNA] + 0.9 * (w[B.TAIGA] + w[B.TEMPERATE] + w[B.RAINFOREST]) + 1e-6, hs = gw + w[B.TUNDRA] + w[B.WETLAND];
    o[0] = (veg * ev) / ts; o[1] = (veg * de) / ts; o[2] = (veg * co) / ts;
    o[3] = (hcov * gw) / hs; o[4] = (hcov * w[B.TUNDRA]) / hs; o[5] = (hcov * w[B.WETLAND]) / hs;
    return o;
  }
  function toContract(D) {
    const NC = CN, A = { D, type: D.type, seed: D.seed, timing: D.timing, names: D.places0, lat: D.phiC };
    A.gridMeta = { GW, GH, N, CF, Wc: CW, Hc: CH, NC, dx_m: D.km * 1000, L_map_km: D.Lx, Ly_km: GH * D.km, ZU, ZTOP, kz: D.kz, hs: D.hScale, dyn: D.dyn };
    const wt = new Uint8Array(N), zt = new Float32Array(N), zw = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const lake = D.lake[i], h = D.H[i];
      zt[i] = (lake && D.zl[i] > 0 ? D.zl[i] + h : h) * ZU; // bed elevation: lake floors at z_lake − depth
      if (lake) { wt[i] = lake === 3 ? WT.LAGOON : lake === 2 ? WT.SALT : WT.LAKE; zw[i] = D.zl[i] * ZU; }
      else if (h <= 0) { wt[i] = WT.SEA; zw[i] = 0; }
      else { wt[i] = D.RV[i] > 0 ? WT.RIVER : WT.LAND; zw[i] = h * ZU; }
    }
    // V3.4.2a (SPEC 9): the monthly / soil / lake fields are D's own typed arrays, shared (no copies): temp_m[m][i],
    // precip_m[m][i], snow_swe_m[m][i], soil_comp[k][i] (k: fine / clay / rock / volcanic), z_lake = D.zl (× ZU → m)
    Object.assign(A, { water_type: wt, z_topo: zt, z_water: zw, z_lake: D.zl });
    A.temp_m = D.Ts; A.precip_m = D.Ps; A.snow_swe_m = D.swe;
    A.soil_comp = [D.soilF, D.soilC, D.soilR, D.soilV];
    Object.assign(A, { soil_fert: D.fert, biome_id: D.bio, aridity_AI: D.AI, perm: D.perm, rock_hard: D.R, stress: D.stress, btype: D.tect.btype, plate: D.tect.plate, uplift_U: D.tect.Ut, flow_acc: D.A, strahler: D.strahler, soil_water: D.S });
    // PFT cover: computed per cell on demand (pftAt) — the inspector's one cell and the river tint along the channels
    // true channel width per base cell (max over the vector river points in it), for the inspector
    const rw = new Float32Array(N);
    for (const r of D.rivers) for (const p of r) { const i = clamp(Math.round(p[1]), 0, GH - 1) * GW + clamp(Math.round(p[0]), 0, GW - 1); if (p[2] > rw[i]) rw[i] = p[2]; }
    A.river_w = rw;
    A.volcanoes = D.tect.volc; A.lines = D.tect.lines; A.rivers = D.rivers; A.lakes = D.lakeList || null;
    A.L5 = D.L5;
    return A;
  }

  Lab.MapSim = { GW, GH, N, CF, CW, CH, NC: CN, ZU, ZTOP, STRIDE, MONTHS, ANNUAL, MJP, MSEASON, B, BIOMES, pftAt, BT, BT_JP, WT, TTYPE_JP, TTYPES, SOIL_JP, PFT_JP, ROCK_JP, VEG_JP, LMAP, L0_space, generate, generateSteps, runMonths, KERNELS, lastReuse: () => lastReuse, primeReuse, dropReuse: () => { L1C = []; }, toContract, detail, detailGen, appearance, windAt, windHiAt, circAt, currentAt, samp, cubic, slopeDeg, petM, latAt, latAtXY, sHemi, corF, betaOf, blur };
})();
