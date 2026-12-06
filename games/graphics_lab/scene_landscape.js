/* EXPERIMENT 2 — serene generative parallax landscape (illustrated / paper-cut style).
   Mountains are built as MASSIFS (one main peak + shoulders) whose geometry is a gap-free list of facets cut
   by summits, main ridges, spur ridges and valley creases. Every facet carries virtual orientation variables
   (facing −1…+1, steepness 0…1) so the sun/moon direction can light it in 3–4 tone steps with a ridge→valley
   gradient. Five cloud genera (cirrus, stratocumulus, cumulus, stratus, lenticular) are generated from internal
   wind / humidity. Everything is vector (Path2D) baked into one offscreen canvas per layer and only re-tinted
   when the palette moves (≤3 ms per frame); a frame is a sky gradient + parallax drawImage blits + particles. */
(function () {
  'use strict';
  const { clamp, smooth, css, mix3 } = Lab;
  const lerp = Lab.lerp;
  const KEYS = [
    { top: [58, 74, 148], mid: [212, 138, 160], hor: [255, 196, 158], sun: [255, 222, 186], sunPos: [0.2, 0.5], sunA: 1, moonPos: [0.85, 0.75], moonA: 0, fog: [234, 176, 170], shadow: [98, 86, 132], lit: [255, 200, 176], tree: [46, 36, 68], cloud: [246, 200, 204], cloudSh: [146, 112, 152], rim: [255, 236, 210], stars: 0.12, light: 0.95, bloom: 0.5 },
    { top: [48, 116, 204], mid: [122, 178, 232], hor: [210, 232, 246], sun: [255, 252, 238], sunPos: [0.64, 0.13], sunA: 1, moonPos: [0.85, 0.8], moonA: 0, fog: [198, 220, 240], shadow: [94, 122, 168], lit: [242, 246, 252], tree: [30, 54, 74], cloud: [255, 255, 255], cloudSh: [178, 194, 218], rim: [255, 255, 255], stars: 0, light: 0.8, bloom: 0.16 },
    { top: [36, 34, 94], mid: [194, 84, 110], hor: [255, 156, 86], sun: [255, 196, 128], sunPos: [0.8, 0.5], sunA: 1, moonPos: [0.15, 0.8], moonA: 0, fog: [226, 128, 114], shadow: [76, 42, 86], lit: [255, 156, 108], tree: [34, 16, 42], cloud: [238, 138, 132], cloudSh: [110, 60, 102], rim: [255, 214, 152], stars: 0.2, light: 1, bloom: 0.65 },
    { top: [4, 7, 22], mid: [14, 24, 58], hor: [40, 60, 102], sun: [255, 200, 150], sunPos: [0.95, 0.95], sunA: 0, moonPos: [0.3, 0.17], moonA: 1, fog: [40, 54, 94], shadow: [16, 22, 48], lit: [104, 126, 180], tree: [6, 9, 22], cloud: [58, 68, 108], cloudSh: [20, 24, 50], rim: [182, 202, 240], stars: 1, light: 0.55, bloom: 0.12 },
  ];
  const TODS = { dawn: 0, day: 1, dusk: 2, night: 3 };
  const SPEEDS = { stop: 0, slow: 16, normal: 42, fast: 120 };
  const st = { tod: 'dusk', auto: true, weather: 'clear', speed: 'normal', subs: 2, cplx: 0.5, steep: 0.5 };

  let cv, ctx, W = 0, H = 0, dpr = 1, k = 1, TW = 0, seedNow = 1;
  let mtns = [], hills = [], layers = [], clouds = {}, lents = [], order = [];
  let stars = null, twinkle = [], moonSpr = null, flake = null, vign = null;
  let flakes = [], drops = [], flocks = [], nextFlock = 3;
  let camX = 0, tod = 2, todTarget = 2, pal = null, mtnDirty = false;
  // weather blend weights (animated) + internal environment parameters
  let oc = 0, wClear = 1, wSnow = 0, wRain = 0, wStorm = 0, wBliz = 0;
  let wind = 0.3, humidity = 0.5;
  const env0 = { wind: 0.3, hum: 0.5, snowWind: 0.3, stormWind: 0.85, rainWind: 0.4 };
  let lensA = null, lensB = null, lensTick = 0;
  const storm = { next: 2, t: 9, x: 0, y: 0, bolt: null };
  let drag = null;

  const scene = {
    id: 'landscape', tab: '2D風景', name: 'ジェネラティブ・パララックス風景',
    desc: '山岳は「主峰＋副峰（肩）」の山塊単位で構図を作り、山塊の間には低い裾野と空の抜けを確保。山頂・主尾根・支尾根・谷線で隙間なく分割した多角形面（ファセット）に、仮想の向き（−1〜+1）と急さ（0〜1）を持たせ、太陽／月の方向からトーンカーブで「ハイライト・中間・影・深い影」の4階調に塗り分け、各面を尾根→谷のグラデーションで描画します。内部パラメータ（風・湿度）はシードと天候で決まり、晴天時は巻雲・層積雲・積雲・層雲・レンズ雲（主峰に追従）の5種を高度別レイヤーに生成。雨・雪の角度と速度は風に連動し、強風の雪は吹雪に。悪天候は空の暗さと厚い霧、雨・雷雨は画面端の揺らぎで表現し、稲妻は空と山肌を照らします。ジオメトリと雲はベクターで一度だけベイクし、毎フレームは drawImage のパララックス転送のみ。ドラッグでスクロール。',
    controls: [
      { type: 'select', key: 'tod', label: '時間帯', value: 'dusk', options: [['dawn', '朝焼け'], ['day', '昼'], ['dusk', '夕暮れ'], ['night', '月夜']] },
      { type: 'toggle', key: 'auto', label: '時間帯を自動で遷移', value: true },
      { type: 'select', key: 'weather', label: '天候（雪は強風時に吹雪）', value: 'clear', options: [['clear', '晴れ'], ['snow', '雪'], ['rain', '雨'], ['storm', '雷雨']] },
      { type: 'range', key: 'subs', label: '副峰の数', value: 2, min: 0, max: 4, step: 1, fmt: (v) => String(v) },
      { type: 'range', key: 'cplx', label: '尾根線の複雑度', value: 0.5, min: 0, max: 1, step: 0.05, fmt: (v) => (v < 0.34 ? '低' : v < 0.67 ? '中' : '高') },
      { type: 'range', key: 'steep', label: '急峻度', value: 0.5, min: 0, max: 1, step: 0.05, fmt: (v) => (v < 0.34 ? '緩やか' : v < 0.67 ? '標準' : '険しい') },
      { type: 'select', key: 'speed', label: 'スクロール', value: 'normal', options: [['stop', '停止'], ['slow', 'ゆっくり'], ['normal', '普通'], ['fast', '速い']] },
    ],
    init(stage) {
      cv = document.createElement('canvas');
      ctx = cv.getContext('2d', { alpha: false });
      cv.style.display = 'none';
      stage.appendChild(cv);
      cv.addEventListener('pointerdown', (e) => { drag = e.clientX; cv.setPointerCapture(e.pointerId); });
      cv.addEventListener('pointermove', (e) => { if (drag !== null) { camX -= (e.clientX - drag) * 1.0; drag = e.clientX; } });
      const end = () => (drag = null);
      cv.addEventListener('pointerup', end);
      cv.addEventListener('pointercancel', end);
    },
    show() { cv.style.display = 'block'; },
    hide() { cv.style.display = 'none'; },
    layout() {
      const w = innerWidth, h = innerHeight, d = Lab.dpr();
      if (w === W && h === H && d === dpr) return false;
      W = w; H = h; dpr = d;
      k = Math.min(dpr, 1.5);
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      return true;
    },
    build(seed) { build(seed); },
    set(key, v) {
      st[key] = v;
      if (key === 'tod') {
        todTarget = TODS[v];
        let d = todTarget - (tod % 4);
        if (d > 2) d -= 4;
        if (d < -2) d += 4;
        todTarget = tod + d;
      }
      if (key === 'weather' && v === 'storm') storm.next = 0.8;
      if (key === 'subs' || key === 'cplx' || key === 'steep') mtnDirty = true; // rebuilt once in the next frame
    },
    frame(t, dt) { frame(t, dt); },
    // read-only peek at the internal environment (handy from the console)
    env: () => ({ wind: +wind.toFixed(3), humidity: +humidity.toFixed(3), snowWind: +env0.snowWind.toFixed(3), blizzard: wBliz > 0.5 }),
  };
  Lab.register(scene);

  /* ---------- palette (time of day × weather) ---------- */
  const CKEYS = ['top', 'mid', 'hor', 'sun', 'fog', 'shadow', 'lit', 'tree', 'cloud', 'cloudSh', 'rim'];
  function palette(t, oc) {
    const tt = ((t % 4) + 4) % 4;
    const i = Math.floor(tt), j = (i + 1) % 4, f = smooth(0.15, 0.85, tt - i);
    const a = KEYS[i], b = KEYS[j], o = {};
    for (const key in a) {
      const va = a[key], vb = b[key];
      o[key] = Array.isArray(va) ? va.map((v, n) => v + (vb[n] - v) * f) : va + (vb - va) * f;
    }
    o.sunA0 = o.sunA;
    o.moonA0 = o.moonA;
    if (oc > 0.001) {
      // overcast: desaturate toward a cool grey, darken, flatten the light
      for (const key of CKEYS) {
        const c = o[key], l = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11, dk = 1 - oc * (key === 'top' || key === 'mid' ? 0.5 : 0.36);
        o[key] = [(c[0] + (l * 0.93 - c[0]) * oc * 0.9) * dk, (c[1] + (l * 0.97 - c[1]) * oc * 0.9) * dk, (c[2] + (l * 1.05 - c[2]) * oc * 0.9) * dk];
      }
      o.lit = mix3(o.lit, o.shadow, oc * 0.5);
      o.light *= 1 - oc * 0.72;
      o.bloom *= 1 - oc;
      o.sunA *= 1 - Math.min(1, oc * 1.6);
      o.moonA *= 1 - Math.min(1, oc * 1.6);
      o.stars *= 1 - Math.min(1, oc * 2);
      const dk = 1 - 0.38 * smooth(0.74, 0.9, oc); // thunderstorm: a much darker sky
      if (dk < 1) for (const key of CKEYS) o[key] = o[key].map((v) => v * dk);
    }
    const w = o.sunA0 + o.moonA0 + 1e-4;
    o.lx = (o.sunA0 * o.sunPos[0] + o.moonA0 * o.moonPos[0]) / w; // 0..1 screen x of the light
    o.ly = (o.sunA0 * o.sunPos[1] + o.moonA0 * o.moonPos[1]) / w;
    o.low = o.sunA * smooth(0.35, 0.55, o.sunPos[1]); // sun near the horizon
    return o;
  }
  const sig = () => tod + oc * 7.13;

  /* ---------- build ---------- */
  const MDEFS = () => [
    { depth: 0.05, top: H * 0.13, base: H * 0.52, fog: 0.52, snow: 0.42, n: [2, 3] },
    { depth: 0.1, top: H * 0.25, base: H * 0.6, fog: 0.34, snow: 0.3, n: [2, 3] },
    { depth: 0.19, top: H * 0.38, base: H * 0.68, fog: 0.18, snow: 0.18, n: [3, 4] },
  ];
  function build(seed) {
    seedNow = seed;
    const rng = Lab.RNG(seed), nz = Lab.Noise(seed);
    TW = Math.ceil(Math.max(W * 1.4, 1600));
    k = Math.min(dpr, 1.5, 4096 / TW);
    // internal environment (seeded)
    env0.wind = rng.range(0.08, 0.6);
    env0.hum = rng.range(0.2, 0.9);
    env0.snowWind = rng() < 0.45 ? rng.range(0.66, 0.92) : rng.range(0.15, 0.5);
    env0.stormWind = rng.range(0.75, 1);
    env0.rainWind = rng.range(0.15, 0.6);
    const hdefs = [
      { kind: 'hill', depth: 0.33, top: H * 0.56, base: H * 0.78, feat: 1300, fog: 0.22, trees: { size: H * 0.034, dens: 0.5 } },
      { kind: 'hill', depth: 0.56, top: H * 0.66, base: H * 0.88, feat: 1500, fog: 0.12, trees: { size: H * 0.062, dens: 0.55 } },
      { kind: 'hill', depth: 1.0, top: H * 0.79, base: H * 1.0, feat: 1800, fog: 0.03, trees: { size: H * 0.12, dens: 0.45 } },
    ];
    hills = hdefs.map((d, i) => buildHill(d, i + 3, rng, nz));
    buildCloudLayers(rng, nz);
    buildMountains();
    buildSky(rng);
    const tg = weatherTargets();
    wind = tg.wind;
    humidity = tg.hum;
    flakes = [];
    for (let i = 0; i < 560; i++) flakes.push({ x: rng() * W, y: rng() * H, z: rng.range(0.15, 1), ph: rng() * 6.28, vx: 0, vy: 1 });
    drops = [];
    const nd = Math.round(380 * clamp((W * H) / (1280 * 800), 0.4, 1.6));
    for (let i = 0; i < nd; i++) drops.push({ x: rng() * W * 1.4 - W * 0.2, y: rng() * H, z: rng.range(0.05, 1) });
    flocks = [];
    nextFlock = 12 + rng() * 15;
    pal = palette(tod, oc);
    for (const L of order) retint(L, pal);
  }
  // mountains + lenticular clouds depend on the three mountain sliders → rebuilt on their own
  function buildMountains() {
    const defs = MDEFS();
    mtns = defs.map((d, i) => buildRange(d, i, Lab.RNG((seedNow ^ (0x9e37 * (i + 1))) >>> 0), mtns[i]));
    layers = [...mtns, ...hills];
    layers.forEach((L, i) => {
      const bottom = i < layers.length - 1 ? Math.min(H, layers[i + 1].maxY + 4) : H;
      const h = Math.max(4, bottom - L.oy);
      if (!L.tint || L.h !== h || L.tint.width !== Math.ceil(TW * k)) { L.h = h; L.tint = Lab.canvas(Math.ceil(TW * k), Math.ceil(h * k)); L.ver = -99; }
      if (L.kind === 'mtn') L.ver = -99;
    });
    lents = mtns.slice(0, 2).map((M, i) => buildLenticular(M, Lab.RNG((seedNow * 31 + i * 977) >>> 0)));
    order = [clouds.ci, clouds.sc, clouds.cu, lents[0], mtns[0], clouds.st1, lents[1], mtns[1], clouds.st2, mtns[2], ...hills].filter(Boolean);
  }

  function poly(P, pts, ox) {
    P.moveTo(pts[0][0] + ox, pts[0][1]);
    for (let i = 1; i < pts.length; i++) P.lineTo(pts[i][0] + ox, pts[i][1]);
    P.closePath();
  }

  function mdLine(a, b, levels, amp, rng, lo, hi) {
    let pts = [a, b], A = amp;
    for (let l = 0; l < levels; l++) {
      const out = [pts[0]];
      for (let i = 1; i < pts.length; i++) {
        const p = pts[i - 1], q = pts[i], dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy) || 1;
        const t = rng.range(0.38, 0.62), o = rng.range(-1, 1) * A * len;
        let mx = p[0] + dx * t - (dy / len) * o, my = p[1] + dy * t + (dx / len) * o;
        mx = clamp(mx, Math.min(p[0], q[0]), Math.max(p[0], q[0]));
        if (lo !== undefined) my = clamp(my, lo, hi);
        out.push([mx, my], q);
      }
      pts = out;
      A *= 0.55;
    }
    return pts;
  }

  /* ---------- massif mountain ranges ---------- */
  // A range is a periodic chain of key nodes (feet, peaks, saddles, foothill humps). Every node drops a line to the
  // ground (main ridge under a peak, crease under a saddle); consecutive lines bound a "region" which is cut into rows by
  // spur lines (node k of the left line → node k of the right line) and each row optionally split by a diagonal, so the
  // facets tile the silhouette without gaps.
  function buildRange(def, li, rng, old) {
    const span = def.base - def.top, steep = st.steep, cx = st.cplx;
    const s = 0.8 + 1.25 * steep; // slope ratio (height / horizontal run)
    const hs = 0.78 + 0.45 * steep; // massif height scale
    const fh = span * (0.05 + 0.1 * (1 - steep)); // foothill height in the gaps between massifs
    const levels = 1 + Math.round(cx * 3), amp = 0.05 + 0.13 * cx;
    const yb = def.base + span * 0.12, gY = H * 1.05;
    // 1. massifs (local x, starting at the left foot)
    const makeMassif = () => {
      const hM = Math.min(span * hs * rng.range(0.8, 1), def.base - H * 0.05);
      let nl = 0;
      for (let i = 0; i < st.subs; i++) if (rng() < 0.5) nl++;
      const nr = st.subs - nl;
      const L = [], R = [];
      for (let d = 0; d < nl; d++) L.push(hM * rng.range(0.5, 0.8) * Math.pow(0.86, d));
      for (let d = 0; d < nr; d++) R.push(hM * rng.range(0.5, 0.8) * Math.pow(0.86, d));
      const hsq = [...L.reverse(), hM, ...R];
      const mainIdx = L.length;
      const nodes = [];
      let x = 0;
      const footL = (hsq[0] - fh) / s * rng.range(0.95, 1.25);
      nodes.push({ x: 0, y: def.base - fh, type: 'foot' });
      x = footL;
      for (let i = 0; i < hsq.length; i++) {
        nodes.push({ x, y: def.base - hsq[i], type: 'peak', h: hsq[i], main: i === mainIdx });
        if (i < hsq.length - 1) {
          const hA = hsq[i], hB = hsq[i + 1], hS = Math.min(hA, hB) * rng.range(0.5, 0.76);
          const dA = (hA - hS) / s * rng.range(0.9, 1.25), dB = (hB - hS) / s * rng.range(0.9, 1.25);
          nodes.push({ x: x + dA, y: def.base - hS, type: 'saddle' });
          x += dA + dB;
        }
      }
      x += (hsq[hsq.length - 1] - fh) / s * rng.range(0.95, 1.25);
      nodes.push({ x, y: def.base - fh, type: 'foot' });
      return { nodes, w: x, hM, snowY: def.base - hM + hM * def.snow * rng.range(0.75, 1.3) * (1.15 - 0.3 * steep) };
    };
    let n = rng.int(def.n[0], def.n[1]);
    let ms = [];
    for (let j = 0; j < n; j++) ms.push(makeMassif());
    let Wm = ms.reduce((a, m) => a + m.w, 0);
    while (Wm > TW * 0.8 && ms.length > 1) { ms.pop(); Wm = ms.reduce((a, m) => a + m.w, 0); }
    if (Wm > TW * 0.8) { const f = (TW * 0.8) / Wm; for (const m of ms) { m.w *= f; for (const nd of m.nodes) nd.x *= f; } Wm = TW * 0.8; }
    const gw = ms.map(() => rng.range(0.6, 1.4)), gs = gw.reduce((a, b) => a + b, 0);
    const gaps = gw.map((g) => ((TW - Wm) * g) / gs);
    // 2. key nodes along [phase, phase+TW)
    const N = [];
    let cur = rng() * TW * 0.25;
    const phase = cur;
    ms.forEach((m, j) => {
      for (const nd of m.nodes) N.push(Object.assign({}, nd, { x: nd.x + cur, m }));
      cur += m.w;
      // low foothill humps in the gap, the sky shows between massifs
      const g = gaps[j], nh = Math.min(3, Math.floor(g / 120));
      for (let q = 0; q < nh; q++) {
        const hx = cur + (g * (q + 1)) / (nh + 1) + rng.range(-0.12, 0.12) * g / (nh + 1);
        N.push({ x: hx, y: def.base - fh * rng.range(0.6, 2.4), type: 'hump', m: null });
      }
      cur += g;
    });
    const NN = N.length;
    N.push(Object.assign({}, N[0], { x: N[0].x + TW }));
    // 3. silhouette segments between nodes
    const segs = [];
    for (let i = 0; i < NN; i++) {
      const a = N[i], b = N[i + 1];
      const big = a.type === 'peak' || b.type === 'peak';
      segs.push(mdLine([a.x, a.y], [b.x, b.y], big ? levels : Math.max(2, levels), big ? amp : amp * 0.9, rng, Math.min(a.y, b.y), Math.max(a.y, b.y)));
    }
    const silY = (x) => {
      // silhouette height at x (x within [phase, phase+TW])
      let i = 0;
      while (i < NN - 1 && N[i + 1].x < x) i++;
      const pts = segs[i];
      for (let q = 1; q < pts.length; q++) {
        if (pts[q][0] >= x) {
          const p0 = pts[q - 1], p1 = pts[q], t = (x - p0[0]) / Math.max(1e-6, p1[0] - p0[0]);
          return p0[1] + (p1[1] - p0[1]) * t;
        }
      }
      return pts[pts.length - 1][1];
    };
    // 4. lines dropped from every node; all lines share the same number of interior nodes
    const m = 2 + Math.round(cx * 1.6);
    const lines = [];
    for (let i = 0; i < NN; i++) {
      const a = N[i], pl = i > 0 ? a.x - N[i - 1].x : a.x - (N[NN - 1].x - TW), pr = N[i + 1].x - a.x;
      const room = Math.min(pl, pr);
      // foot lines slant outward into the gap (a spur running down), others drop almost straight
      const bx = a.type === 'foot' ? a.x + (N[i + 1].type === 'peak' ? -1 : 1) * rng.range(0.25, 0.4) * room : a.x + rng.range(-0.12, 0.12) * room;
      const nodes = [[a.x, a.y]];
      for (let q = 1; q <= m; q++) {
        let t = (q + rng.range(-0.28, 0.28)) / (m + 1);
        t = Math.pow(t, 1.15);
        nodes.push([lerp(a.x, bx, t) + rng.range(-0.07, 0.07) * room, a.y + (yb - a.y) * t]);
      }
      nodes.push([bx, yb]);
      const parts = [];
      for (let q = 0; q <= m; q++) parts.push(mdLine(nodes[q], nodes[q + 1], Math.max(1, levels - 1), amp * 0.5, rng));
      lines.push({ nodes, parts });
    }
    const shift = (pts, dx) => pts.map((p) => [p[0] + dx, p[1]]);
    lines.push({ nodes: shift(lines[0].nodes, TW), parts: lines[0].parts.map((p) => shift(p, TW)) });
    // 5. facets
    const facets = [];
    const add = (pts, dir, stp, mass) => facets.push({ pts, dir, steep: clamp(stp, 0, 1), jit: rng.range(-0.08, 0.08), mass });
    const rev = (p) => p.slice().reverse();
    const clampUnder = (pts) => pts.map((p, q) => (q === 0 || q === pts.length - 1 ? p : [p[0], Math.max(p[1], silY(((p[0] - phase) % TW + TW) % TW + phase) + 1.5)]));
    for (let i = 0; i < NN; i++) {
      const A = lines[i], B = lines[i + 1], na = N[i], nb = N[i + 1];
      const peakA = na.type === 'peak' || na.type === 'hump', peakB = nb.type === 'peak' || nb.type === 'hump';
      const mount = na.type === 'peak' || nb.type === 'peak';
      let baseDir = peakA && !peakB ? 1 : peakB && !peakA ? -1 : nb.y < na.y ? -0.5 : 0.5;
      const mag = mount ? 1 : 0.4;
      const stBase = mount ? 0.5 + 0.45 * steep : 0.3 + 0.12 * steep;
      const mass = na.m || nb.m;
      if (!mount) {
        const Bfull = [].concat(...B.parts.map((p, q) => (q ? p.slice(1) : p)));
        const Afull = rev([].concat(...A.parts.map((p, q) => (q ? p.slice(1) : p))));
        add([...segs[i], ...Bfull.slice(1), [Bfull[Bfull.length - 1][0], gY], [Afull[0][0], gY], ...Afull.slice(0, -1)], baseDir * mag * rng.range(0.4, 1), stBase, mass);
        continue;
      }
      const cross = [segs[i]];
      for (let q = 1; q <= m; q++) cross.push(clampUnder(mdLine(A.nodes[q], B.nodes[q], 1, amp * 0.35, rng)));
      for (let r = 0; r <= m; r++) {
        const top = cross[r], Bp = B.parts[r], Ap = rev(A.parts[r]);
        const rowSt = stBase - r * 0.12 + rng.range(-0.08, 0.08);
        if (r === m) {
          // last row reaches down to the ground
          add([...top, ...Bp.slice(1), [Bp[Bp.length - 1][0], gY], [Ap[0][0], gY], ...Ap.slice(0, -1)], baseDir * mag * rng.range(0.3, 0.7), rowSt * 0.7, mass);
          continue;
        }
        const bot = rev(cross[r + 1]);
        const wide = Math.abs(nb.x - na.x) > 30;
        if (wide && rng() < 0.45 + 0.5 * cx) {
          const ridgeOnB = baseDir < 0;
          const dirR = baseDir * mag * rng.range(0.75, 1), dirC = baseDir * mag * rng.range(-0.15, 0.5);
          if (rng() < 0.5) {
            // diagonal TL → BR
            const TL = top[0], BR = Bp[Bp.length - 1];
            const d = mdLine(BR, TL, 1, amp * 0.25, rng);
            add([...top, ...Bp.slice(1), ...d.slice(1, -1)], ridgeOnB ? dirR : dirC, rowSt + 0.05, mass);
            add([...rev(d), ...bot.slice(1), ...Ap.slice(1, -1)], ridgeOnB ? dirC : dirR, rowSt - 0.06, mass);
          } else {
            // diagonal TR → BL
            const TR = top[top.length - 1], BL = Ap[0];
            const d = mdLine(TR, BL, 1, amp * 0.25, rng);
            add([...top, ...d.slice(1), ...Ap.slice(1, -1)], ridgeOnB ? dirC : dirR, rowSt + 0.05, mass);
            add([...Bp, ...bot.slice(1, -1), ...rev(d).slice(0, -1)], ridgeOnB ? dirR : dirC, rowSt - 0.06, mass);
          }
        } else {
          add([...top, ...Bp.slice(1), ...bot.slice(1), ...Ap.slice(1, -1)], baseDir * mag * rng.range(0.5, 1), rowSt, mass);
        }
      }
    }
    // 6. paths (copies at −TW and 0 cover the periodic [0, TW] canvas)
    const P = { sil: new Path2D(), top: new Path2D(), ridge: new Path2D() };
    const silPts = [];
    for (const ox of [-TW, 0]) for (const sg of segs) for (let q = ox === -TW && sg === segs[0] ? 0 : 1; q < sg.length; q++) silPts.push([sg[q][0] + ox, sg[q][1]]);
    P.sil.moveTo(silPts[0][0], gY);
    for (const p of silPts) P.sil.lineTo(p[0], p[1]);
    P.sil.lineTo(silPts[silPts.length - 1][0], gY);
    P.sil.closePath();
    P.top.moveTo(silPts[0][0], silPts[0][1]);
    for (const p of silPts) P.top.lineTo(p[0], p[1]);
    // main ridges (upper half of the line under each peak) for a faint crisp line
    for (let i = 0; i < NN; i++) {
      if (N[i].type !== 'peak') continue;
      for (const ox of [-TW, 0, TW]) {
        const pts = lines[i].parts[0].concat(lines[i].parts[1].slice(1));
        P.ridge.moveTo(pts[0][0] + ox, pts[0][1]);
        for (const p of pts) P.ridge.lineTo(p[0] + ox, p[1]);
      }
    }
    const fl = [];
    for (const f of facets) {
      let x0 = 1e9, x1 = -1e9, tx = 0, ty = 1e9, bx = 0, by = -1e9;
      for (const p of f.pts) {
        if (p[0] < x0) x0 = p[0];
        if (p[0] > x1) x1 = p[0];
        if (p[1] < ty) { ty = p[1]; tx = p[0]; }
        const yy = Math.min(p[1], yb);
        if (yy > by) { by = yy; bx = p[0]; }
      }
      if (by - ty < 4) by = ty + 4;
      for (const ox of [-TW, 0, TW]) {
        if (x1 + ox < 0 || x0 + ox > TW) continue;
        const path = new Path2D();
        poly(path, f.pts, ox);
        let snowT = 2;
        if (f.mass) snowT = (f.mass.snowY + rng.range(-0.06, 0.06) * f.mass.hM - ty) / (by - ty);
        fl.push({ path, x0: tx + ox, y0: ty, x1: bx + ox, y1: by, dir: f.dir, steep: f.steep, jit: f.jit, snowT });
      }
    }
    let minY = 1e9, maxY = 0;
    for (const p of silPts) { minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
    const peaks = [];
    for (let i = 0; i < NN; i++) if (N[i].main) peaks.push({ x: N[i].x % TW, y: N[i].y, h: N[i].h });
    const L = { kind: 'mtn', def, depth: def.depth, fog: def.fog, P, facets: fl, peaks, oy: Math.floor(minY - 6), maxY };
    if (old && old.tint) L.tint = old.tint, L.h = old.h;
    return L;
  }

  /* long, gentle hills: very low-frequency periodic noise + pines scattered in natural clusters */
  function buildHill(def, idx, rng, nz) {
    const P0 = Math.max(1, Math.round(TW / def.feat)), row = idx * 17.3 + 5;
    const f = (x) => {
      const u = x / TW;
      let s = 0, a = 1, n = 0, p = P0;
      for (let o = 0; o < 3; o++) { s += a * nz.n2p(u * p, row + o * 3.7, p, 256); n += a; a *= 0.3; p *= 2; }
      // a little mid/high-frequency texture on top of the long swells (uneven ground, no sine-wave look)
      const pm = P0 * 9, ph2 = P0 * 37;
      const mid = nz.n2p(u * pm, row + 21.3, pm, 256), hi = nz.n2p(u * ph2, row + 33.1, ph2, 256);
      return clamp(0.5 + (s / n) * 0.95 + mid * 0.07 + hi * 0.022, 0, 1);
    };
    const step = 3, NS = Math.ceil(TW / step);
    const prof = new Float32Array(NS + 1);
    for (let i = 0; i <= NS; i++) prof[i] = def.base - (def.base - def.top) * f((i * step) % TW);
    prof[NS] = prof[0];
    const yAt = (x) => {
      const u = ((((x % TW) + TW) % TW) / step), i = Math.floor(u), t = u - i;
      return prof[i] + (prof[Math.min(i + 1, NS)] - prof[i]) * t;
    };
    const P = { sil: new Path2D(), top: new Path2D(), trees: new Path2D() };
    const gy = H * 1.05;
    P.sil.moveTo(-TW, gy);
    let minY = 1e9, maxY = 0;
    for (let x = -TW; x <= 2 * TW; x += step) {
      const y = yAt(x);
      P.sil.lineTo(x, y);
      if (x === -TW) P.top.moveTo(x, y); else P.top.lineTo(x, y);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    P.sil.lineTo(2 * TW, gy);
    P.sil.closePath();
    // small rocky outcrops breaking the silhouette
    P.rock = new Path2D();
    P.rockL = new Path2D();
    P.rockR = new Path2D();
    const sc = (def.base - def.top) / (H * 0.22);
    for (let i = 0, nr = Math.round((TW / 300) * rng.range(0.7, 1.3)); i < nr; i++) {
      const x = rng() * TW, w = rng.range(14, 46) * sc * (0.6 + 0.6 * (idx - 2) / 3), hgt = w * rng.range(0.25, 0.55);
      const y0 = Math.max(yAt(x - w / 2), yAt(x + w / 2)) + 2;
      const pts = [[x - w / 2, y0]];
      const nv = rng.int(3, 5);
      for (let v = 1; v <= nv; v++) {
        const t = v / (nv + 1), env = Math.sin(t * Math.PI);
        pts.push([x - w / 2 + w * t + rng.range(-0.06, 0.06) * w, Math.min(yAt(x - w / 2 + w * t), y0) - hgt * env * rng.range(0.55, 1.1)]);
      }
      pts.push([x + w / 2, y0]);
      let ti = 1;
      for (let v = 1; v < pts.length - 1; v++) if (pts[v][1] < pts[ti][1]) ti = v;
      const lpts = [...pts.slice(0, ti + 1), [pts[ti][0] + w * rng.range(-0.05, 0.1), y0]];
      const rpts = [[pts[ti][0] + w * rng.range(-0.05, 0.1), y0], ...pts.slice(ti)];
      for (const ox of [-TW, 0, TW]) { poly(P.rock, pts, ox); poly(P.rockL, lpts, ox); poly(P.rockR, rpts, ox); }
      minY = Math.min(minY, y0 - hgt * 1.2);
    }
    // pines: clustered by low-freq noise, sparser on steeper slopes
    const ts = def.trees.size, Pt = Math.max(1, Math.round(TW / 420));
    const list = [];
    for (let x = rng() * 30; x < TW; x += ts * rng.range(0.18, 0.5)) {
      const cl = smooth(0.42, 0.68, nz.n2p((x / TW) * Pt, idx * 9.1 + 50, Pt, 256) * 0.5 + 0.5);
      const slope = Math.abs(yAt(x + 8) - yAt(x - 8)) / 16;
      if (rng() > cl * def.trees.dens * 1.8 * (1 - smooth(0.25, 0.6, slope))) continue;
      const sz = ts * rng.range(0.5, 1.2) * (0.75 + 0.25 * cl);
      list.push({ x, y: yAt(x) + sz * 0.02, sz, bare: rng.chance(0.06), seed: (rng() * 1e9) | 0 });
    }
    // a few lone trees on the open slopes
    for (let i = 0; i < Math.round(TW / 500); i++) {
      const x = rng() * TW, sz = ts * rng.range(0.7, 1.1);
      list.push({ x, y: yAt(x) + sz * 0.02, sz, bare: rng.chance(0.3), seed: (rng() * 1e9) | 0 });
    }
    let treeTop = minY;
    for (const t of list) {
      treeTop = Math.min(treeTop, t.y - t.sz);
      for (const ox of [-TW, 0, TW]) {
        if (t.x + ox < -t.sz || t.x + ox > TW + t.sz) continue;
        const r = Lab.RNG(t.seed);
        if (t.bare) bareTree(P.trees, t.x + ox, t.y, t.sz, r);
        else pine(P.trees, t.x + ox, t.y, t.sz, r);
      }
    }
    return { kind: 'hill', def, depth: def.depth, fog: def.fog, P, oy: Math.floor(treeTop - 4), maxY };
  }

  function pine(c, x, y, h, r) {
    const w = h * r.range(0.24, 0.34), tiers = r.int(6, 10), top = y - h, lean = r.range(-0.04, 0.04) * h;
    const R = [], Lf = [];
    const crown = h * 0.88;
    for (let i = 0; i < tiers; i++) {
      const t0 = (i + 1) / tiers;
      const ty = top + crown * t0;
      const step = crown / tiers;
      const sx = x + lean * (1 - t0);
      for (const [arr, sgn] of [[R, 1], [Lf, -1]]) {
        const tw = w * Math.pow(t0, 0.85) * r.range(0.75, 1.15);
        arr.push([sx + sgn * tw * r.range(0.22, 0.42), ty - step * r.range(0.45, 0.7)]);
        arr.push([sx + sgn * tw * r.range(0.8, 0.95), ty - step * 0.05]);
        arr.push([sx + sgn * tw, ty + r.range(0, h * 0.025)]);
      }
    }
    c.moveTo(x + lean, top);
    for (const p of R) c.lineTo(p[0], p[1]);
    c.lineTo(x + h * 0.022, y - h * 0.1);
    c.lineTo(x + h * 0.022, y + h * 0.04);
    c.lineTo(x - h * 0.022, y + h * 0.04);
    c.lineTo(x - h * 0.022, y - h * 0.1);
    for (let i = Lf.length - 1; i >= 0; i--) c.lineTo(Lf[i][0], Lf[i][1]);
    c.closePath();
  }
  // bare tree as tapered quads (so it can live in the same fill path)
  function bareTree(c, x, y, h, r) {
    const br = (x0, y0, a, len, w, d) => {
      const x1 = x0 + Math.cos(a) * len, y1 = y0 + Math.sin(a) * len, nx = -Math.sin(a), ny = Math.cos(a), w1 = w * 0.62;
      c.moveTo(x0 + nx * w / 2, y0 + ny * w / 2);
      c.lineTo(x1 + nx * w1 / 2, y1 + ny * w1 / 2);
      c.lineTo(x1 - nx * w1 / 2, y1 - ny * w1 / 2);
      c.lineTo(x0 - nx * w / 2, y0 - ny * w / 2);
      c.closePath();
      if (d > 0) {
        const n = r.int(2, 3);
        for (let i = 0; i < n; i++) br(x1, y1, a + r.range(-0.65, 0.65), len * r.range(0.6, 0.78), w1, d - 1);
      }
    };
    br(x, y + h * 0.04, -Math.PI / 2 + r.range(-0.1, 0.1), h * 0.34, h * 0.06, 4);
  }


  /* ---------- clouds (five genera, baked once per seed; only shown in clear weather) ---------- */
  function lens(P, xa, xb, y, up, down) {
    // thin lens / wedge with sharp tips
    const mx = (xa + xb) / 2, q = (xb - xa) * 0.25;
    P.moveTo(xa, y);
    P.bezierCurveTo(mx - q, y - up, mx + q, y - up, xb, y);
    P.bezierCurveTo(mx + q, y + down, mx - q, y + down, xa, y);
    P.closePath();
  }
  function cloudLayer(type, depth, speed, list, y0, y1) {
    const h = Math.max(8, y1 - y0);
    return { kind: 'cloud', type, depth, speed, pos: 0, list, oy: Math.floor(y0), h, tint: Lab.canvas(Math.ceil(TW * k), Math.ceil(h * k)), ver: -99, alpha: 0 };
  }
  function buildCloudLayers(rng, nz) {
    const wnd = env0.wind, hum = env0.hum, str = 1 + 0.8 * wnd, sH = H / 800;
    // cirrus: fibrous streaks, ends fading (alpha buckets), hooked tails
    {
      const P = [0, 1].map(() => [0, 1, 2, 3].map(() => new Path2D()));
      let y0 = 1e9, y1 = 0;
      const np = Math.round((TW / 330) * rng.range(0.8, 1.2));
      for (let i = 0; i < np; i++) {
        const cx = rng() * TW, cy = H * rng.range(0.04, 0.19), Lp = rng.range(150, 420) * str * Math.max(0.7, sH);
        const tilt = rng.range(-0.07, 0.07), hook = rng.chance(0.5) ? 1 : -1, nf = rng.int(5, 12);
        for (let f = 0; f < nf; f++) {
          const fy = cy + rng.range(-1, 1) * Lp * 0.06, xs = cx + rng.range(-0.3, 0.3) * Lp, len = Lp * rng.range(0.35, 1);
          const wc = rng() < 0.3 ? 1 : 0, bend = rng.range(-1, 1), seg = 10, pk = rng.range(0.7, 1);
          const pt = (t) => [xs + len * t, fy + tilt * len * t + bend * Math.sin(Math.PI * t) * len * 0.03 - (t > 0.78 ? (t - 0.78) * (t - 0.78) * len * 0.9 * hook : 0)];
          for (let q = 0; q < seg; q++) {
            const a = Math.pow(Math.sin(Math.PI * (q + 0.5) / seg), 0.8) * pk, b = Math.min(3, Math.floor(a * 4));
            if (a < 0.08) continue;
            const p0 = pt(q / seg), p1 = pt((q + 1) / seg);
            for (const ox of [-TW, 0, TW]) {
              if (p1[0] + ox < -5 || p0[0] + ox > TW + 5) continue;
              P[wc][b].moveTo(p0[0] + ox, p0[1]);
              P[wc][b].lineTo(p1[0] + ox, p1[1]);
            }
            y0 = Math.min(y0, p0[1]); y1 = Math.max(y1, p0[1]);
          }
        }
      }
      clouds.ci = cloudLayer('ci', 0.01, 0.6, P, y0 - 8, y1 + 8);
    }
    // stratocumulus: 2-sheet horizontal bands (4–8× wider than tall), dark body, lens highlights along the base
    {
      const list = [];
      let y0 = 1e9, y1 = 0;
      const n = Math.round((TW / 520) * rng.range(0.8, 1.3));
      for (let i = 0; i < n; i++) {
        const big = rng() < 0.7;
        const w = (big ? rng.range(260, 620) : rng.range(60, 140)) * str * Math.max(0.7, sH), h = w / rng.range(4, 8);
        const x0 = rng() * TW, baseY = H * rng.range(0.14, 0.27);
        const front = cloudShape(x0, w, baseY, h, rng, nz, i * 3.1 + 1);
        const bw = w * rng.range(0.55, 0.85), bx = x0 + w * rng.range(0.04, 0.3), bBase = baseY - h * rng.range(0.22, 0.38);
        const back = big ? cloudShape(bx, bw, bBase, h * 0.8, rng, nz, i * 3.1 + 2) : null;
        const hlL = new Path2D(), hlR = new Path2D(), th = Math.max(1.6, h * 0.05);
        let a = x0 + w * rng.range(0.04, 0.16);
        lens(hlL, a, a + w * rng.range(0.18, 0.34), baseY - 0.8, th, th * 0.15);
        a = x0 + w * (1 - rng.range(0.04, 0.16));
        lens(hlR, a - w * rng.range(0.18, 0.34), a, baseY - 0.8, th, th * 0.15);
        if (back) {
          // step edges of the upper sheet
          lens(hlL, bx + bw * 0.03, bx + bw * rng.range(0.2, 0.35), bBase - 0.6, th * 0.8, th * 0.1);
          lens(hlR, bx + bw * rng.range(0.65, 0.8), bx + bw * 0.97, bBase - 0.6, th * 0.8, th * 0.1);
        }
        list.push({ front, back, hlL, hlR, x0, x1: x0 + w, baseY, bBase, top: Math.min(front.top, back ? back.top : 1e9) });
        y0 = Math.min(y0, list[list.length - 1].top); y1 = Math.max(y1, baseY + th);
      }
      clouds.sc = cloudLayer('sc', 0.02, 1.5, list, y0 - 8, y1 + 8);
    }
    // cumulus: flat base, bumpy tiered tops; taller when the air is calm
    {
      const list = [];
      let y0 = 1e9, y1 = 0;
      const sx = Math.sqrt(str);
      for (let x = rng() * 200; x < TW; ) {
        const big = rng() < 0.5;
        const w = (big ? rng.range(130, 270) : rng.range(36, 90)) * Math.max(0.7, sH);
        const baseY = H * rng.range(0.3, 0.38) - (big ? 0 : rng.range(0, H * 0.06));
        const tiers = big ? 1 + Math.round((1 - wnd) * 2.4 * rng.range(0.6, 1.2) + (hum > 0.7 ? 1 : 0)) : 1;
        const circ = [];
        let tw = w, tx = x, tb = baseY;
        for (let tI = 0; tI < tiers; tI++) {
          const cnt = Math.max(2, Math.round(tw / 26));
          let hiTop = tb;
          for (let q = 0; q < cnt; q++) {
            const r = (tw / cnt) * rng.range(0.75, 1.25) * (0.75 + 0.5 * Math.sin(Math.PI * (q + 0.5) / cnt));
            const cx = tx + (tw * (q + 0.5)) / cnt + rng.range(-0.15, 0.15) * r, cy = tb - r * rng.range(0.25, 0.55);
            circ.push([cx, cy, r * sx * 1.05, r]);
            hiTop = Math.min(hiTop, cy - r);
          }
          tx += tw * rng.range(0.12, 0.3);
          tw *= rng.range(0.55, 0.75);
          tb = hiTop + (tb - hiTop) * rng.range(0.35, 0.5);
        }
        let top = baseY;
        for (const c of circ) top = Math.min(top, c[1] - c[3]);
        list.push({ circ, baseY, x0: x - w * 0.3, x1: x + w * 1.3 * sx, top });
        y0 = Math.min(y0, top); y1 = Math.max(y1, baseY);
        x += w * sx * rng.range(1.1, 3.2) * lerp(1.8, 0.8, hum);
      }
      clouds.cu = cloudLayer('cu', 0.035, 3, list, y0 - 6, y1 + 4);
    }
    // stratus: soft thin bands threaded through the far ranges (two layers)
    const stratus = (name, yc, depth) => {
      const list = [];
      const n = Math.round((TW / 200) * rng.range(0.8, 1.2));
      for (let i = 0; i < n; i++) list.push({ x: rng() * TW, y: yc + rng.range(-1, 1) * H * 0.035, rx: rng.range(110, 320) * str * Math.max(0.7, sH), ry: rng.range(5, 13) * sH, a: rng.range(0.35, 0.8) });
      clouds[name] = cloudLayer('st', depth, 4.5, list, yc - H * 0.07, yc + H * 0.07);
    };
    stratus('st1', H * 0.46, 0.075);
    stratus('st2', H * 0.56, 0.14);
  }
  function buildLenticular(M, rng) {
    const list = [];
    let y0 = 1e9, y1 = 0;
    for (const pk of M.peaks) {
      if (rng() < 0.2) continue;
      const w = clamp(pk.h * rng.range(0.9, 1.4), 110, 420) * (1 + 0.5 * env0.wind);
      const nl = rng.int(1, 3);
      const cx0 = pk.x + w * rng.range(0.05, 0.4), cy0 = pk.y - H * rng.range(0.04, 0.09);
      let cy = cy0;
      for (let j = 0; j < nl; j++) {
        const ww = w * (1 - j * 0.22) * rng.range(0.9, 1.05), th = ww * rng.range(0.06, 0.1), cx = cx0 + rng.range(-0.08, 0.08) * w;
        for (const ox of [-TW, 0, TW]) {
          if (cx + ww / 2 + ox < 0 || cx - ww / 2 + ox > TW) continue;
          const body = new Path2D(), rim = new Path2D(), xa = cx - ww / 2 + ox, xb = cx + ww / 2 + ox, q = ww * 0.25;
          body.moveTo(xa, cy);
          body.bezierCurveTo(cx + ox - q, cy - th * 1.3, cx + ox + q, cy - th * 1.3, xb, cy);
          body.bezierCurveTo(cx + ox + q, cy + th * 0.5, cx + ox - q, cy + th * 0.5, xa, cy);
          body.closePath();
          rim.moveTo(xa, cy);
          rim.bezierCurveTo(cx + ox - q, cy - th * 1.3, cx + ox + q, cy - th * 1.3, xb, cy);
          list.push({ body, rim, cy, th, xa, xb });
        }
        y0 = Math.min(y0, cy - th * 1.2); y1 = Math.max(y1, cy + th * 0.5);
        cy -= th * rng.range(1.1, 1.6);
      }
    }
    if (!list.length) return null;
    const L = cloudLayer('lent', M.depth, 0, list, y0 - 6, y1 + 6);
    L.kind = 'lent';
    return L;
  }

  function cloudShape(x0, w, baseY, h, rng, nz, row) {
    const pts = [], nseg = Math.max(10, Math.round(w / 7));
    const bumps = [];
    for (let b = 0, nb = rng.int(2, 5); b < nb; b++) bumps.push([rng.range(0.12, 0.88), rng.range(0.05, 0.18), rng.range(0.25, 0.7)]);
    for (let q = 0; q <= nseg; q++) {
      const t = q / nseg, x = x0 + w * t;
      let env = Math.pow(Math.sin(Math.PI * t), 0.55) * (1 - 0.35 * Math.abs(t - 0.45));
      for (const [bc, bw, ba] of bumps) env += ba * Math.exp(-((t - bc) ** 2) / (2 * bw * bw)) * Math.sin(Math.PI * t);
      const rough = 0.6 + 0.3 * nz.n2(t * 5 + row, row * 1.7) + 0.16 * nz.n2(t * 19 + row, row * 2.3) + 0.08 * nz.n2(t * 53, row);
      pts.push([x, baseY - h * clamp(env * rough, 0.04, 1.3) * 0.5]);
    }
    const path = new Path2D();
    path.moveTo(x0, baseY);
    path.lineTo(pts[0][0], pts[0][1]);
    for (let q = 1; q < pts.length - 1; q++) {
      const mx = (pts[q][0] + pts[q + 1][0]) / 2, my = (pts[q][1] + pts[q + 1][1]) / 2;
      path.quadraticCurveTo(pts[q][0], pts[q][1], mx, my);
    }
    path.lineTo(x0 + w, baseY);
    path.closePath();
    let top = baseY;
    for (const p of pts) top = Math.min(top, p[1]);
    return { path, top };
  }
  function buildSky(rng) {
    stars = Lab.canvas(W * dpr, H * 0.8 * dpr);
    const s = stars.getContext('2d');
    s.scale(dpr, dpr);
    const n = Math.floor((W * H) / 1700);
    for (let i = 0; i < n; i++) {
      const x = rng() * W, y = rng() * H * 0.8;
      const r = Math.pow(rng(), 3) * 1.1 + 0.25;
      const tint = rng.pick([[255, 255, 255], [200, 215, 255], [255, 230, 200]]);
      s.fillStyle = css(tint, rng.range(0.35, 0.95) * (1 - y / (H * 0.85)));
      s.beginPath();
      s.arc(x, y, r, 0, 6.2832);
      s.fill();
    }
    twinkle = [];
    for (let i = 0; i < 40; i++) twinkle.push([rng() * W, rng() * H * 0.55, rng.range(2, 4.5), rng() * 6.28, rng.range(1, 3)]);
    flake = Lab.canvas(32, 32);
    const f = flake.getContext('2d'), g = f.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    f.fillStyle = g;
    f.fillRect(0, 0, 32, 32);
    const ms = 160;
    moonSpr = Lab.canvas(ms, ms);
    const m = moonSpr.getContext('2d');
    const mg = m.createRadialGradient(ms * 0.44, ms * 0.42, 0, ms / 2, ms / 2, ms / 2);
    mg.addColorStop(0, '#fbfaf2');
    mg.addColorStop(0.8, '#e5e6e0');
    mg.addColorStop(1, '#cfd3d6');
    m.fillStyle = mg;
    m.beginPath();
    m.arc(ms / 2, ms / 2, ms / 2 - 1, 0, 6.2832);
    m.fill();
    m.globalCompositeOperation = 'source-atop';
    for (let i = 0; i < 16; i++) {
      const a = rng() * 6.28, d = Math.sqrt(rng()) * ms * 0.4, r = rng.range(3, 16);
      m.fillStyle = `rgba(150,156,170,${rng.range(0.12, 0.3)})`;
      m.beginPath();
      m.arc(ms / 2 + Math.cos(a) * d, ms / 2 + Math.sin(a) * d, r, 0, 6.2832);
      m.fill();
    }
    vign = null;
  }


  /* ---------- re-tint (only when the palette moved) ---------- */
  function retint(L, p) {
    const c = L.tint.getContext('2d'), w = L.tint.width, h = L.tint.height;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.clearRect(0, 0, w, h);
    c.setTransform(k, 0, 0, k, 0, -L.oy * k);
    L.ver = sig();
    if (L.kind === 'mtn') retintMtn(L, c, p);
    else if (L.kind === 'hill') retintHill(L, c, p);
    else if (L.kind === 'lent') retintLent(L, c, p);
    else if (L.type === 'ci') retintCirrus(L, c, p);
    else if (L.type === 'sc') retintStrato(L, c, p);
    else if (L.type === 'cu') retintCumulus(L, c, p);
    else retintStratus(L, c, p);
  }
  const lightDir = (p) => clamp((p.lx - 0.5) * 3, -1, 1);
  const sides = (p) => {
    const r = smooth(0.25, 0.75, p.lx);
    return [(1 - r) * p.light, r * p.light];
  };
  // facet lighting: orientation × light direction → tone curve → 4 steps
  function retintMtn(L, c, p) {
    const f = L.fog, P = L.P, lxd = lightDir(p), lt = p.light;
    const raw = [mix3(p.shadow, [0, 0, 0], 0.3), mix3(p.shadow, p.lit, 0.2), mix3(p.shadow, p.lit, 0.5), mix3(p.lit, [255, 255, 255], 0.18)];
    // snow keeps its value in clear air but greys out under heavy overcast
    const sw = mix3([232, 238, 248], p.fog, 0.3 * oc).map((v) => v * (1 - 0.55 * smooth(0.45, 0.9, oc)));
    const rawS = [mix3(p.shadow, sw, 0.42), mix3(p.shadow, sw, 0.6), mix3(p.lit, sw, 0.5), mix3(p.lit, sw, 0.78)];
    const fogA = Math.pow(f, 0.85) * 0.85, comp = clamp(lt * 1.1, 0.15, 1);
    const T = raw.map((col) => mix3(mix3(raw[1], col, comp), p.fog, fogA));
    const S = rawS.map((col) => mix3(mix3(rawS[1], col, comp), p.fog, fogA * 0.8));
    c.fillStyle = css(T[1]);
    c.fill(P.sil);
    const lowF = 1 - Math.abs(lxd);
    for (const fc of L.facets) {
      const shade = fc.dir * lxd * (0.55 + 0.45 * fc.steep) + (0.45 - fc.steep) * 0.35 * lowF + fc.jit;
      const lv = shade < -0.26 ? 0 : shade < 0.06 ? 1 : shade < 0.38 ? 2 : 3;
      const col = T[lv];
      const top = mix3(col, T[Math.min(3, lv + 1)], 0.3), bot = mix3(mix3(col, T[Math.max(0, lv - 1)], 0.35), p.fog, 0.1 + f * 0.2);
      const g = c.createLinearGradient(fc.x0, fc.y0, fc.x1, fc.y1);
      if (fc.snowT > 0.02) {
        const sc = S[lv], t = Math.min(1, fc.snowT);
        g.addColorStop(0, css(mix3(sc, S[Math.min(3, lv + 1)], 0.35)));
        if (t < 1) {
          g.addColorStop(t, css(sc));
          g.addColorStop(Math.min(1, t + 0.004), css(top));
          g.addColorStop(1, css(bot));
        } else g.addColorStop(1, css(mix3(sc, T[lv], 0.25)));
      } else {
        g.addColorStop(0, css(top));
        g.addColorStop(1, css(bot));
      }
      c.fillStyle = g;
      c.fill(fc.path);
    }
    // crisp main ridges and rim light along the silhouette
    c.globalAlpha = 0.1 + 0.14 * lt;
    c.strokeStyle = css(T[3]);
    c.lineWidth = 0.8;
    c.stroke(P.ridge);
    c.globalAlpha = (0.3 + 0.5 * lt) * 0.85;
    c.strokeStyle = css(mix3(p.rim, p.fog, f * 0.6));
    c.lineWidth = 1.2;
    c.stroke(P.top);
    c.globalAlpha = 1;
    const d = L.def, y0 = d.top + (d.base - d.top) * 0.5, y1 = d.base + (H - d.base) * 0.3;
    const g = c.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0, css(p.fog, 0));
    g.addColorStop(1, css(p.fog, 0.15 + 0.5 * f));
    c.globalCompositeOperation = 'source-atop';
    c.fillStyle = g;
    c.fillRect(-TW, L.oy, 3 * TW, L.h);
    c.globalCompositeOperation = 'source-over';
  }
  function retintHill(L, c, p) {
    const f = L.fog, P = L.P, [aL, aR] = sides(p);
    c.fillStyle = css(mix3(p.shadow, p.fog, Math.pow(f, 0.8)));
    c.fill(P.sil);
    const litC = css(mix3(p.lit, p.fog, f * 0.8));
    c.save();
    c.clip(P.sil);
    c.lineJoin = 'round';
    c.strokeStyle = litC;
    for (const [lw, al] of [[70, 0.06], [26, 0.08]]) { c.globalAlpha = al * (0.4 + p.light); c.lineWidth = lw; c.stroke(P.top); }
    const la = Math.max(aL, aR);
    for (const [lw, al] of [[110, 0.08], [48, 0.12], [16, 0.16]]) { c.globalAlpha = la * al; c.lineWidth = lw; c.stroke(P.top); }
    c.lineJoin = 'miter';
    c.restore();
    c.globalAlpha = 1;
    c.fillStyle = css(mix3(mix3(p.shadow, p.tree, 0.35), p.fog, Math.pow(f, 0.8)));
    c.fill(P.rock);
    const rl = css(mix3(mix3(p.shadow, p.lit, 0.55), p.fog, f * 0.8));
    if (aL > 0.01) { c.globalAlpha = aL * 0.8; c.fillStyle = rl; c.fill(P.rockL); }
    if (aR > 0.01) { c.globalAlpha = aR * 0.8; c.fillStyle = rl; c.fill(P.rockR); }
    c.globalAlpha = 1;
    c.fillStyle = css(mix3(p.tree, p.fog, f * 0.95));
    c.fill(P.trees);
    c.globalAlpha = (0.35 + 0.5 * p.light) * 0.6;
    c.strokeStyle = css(mix3(p.rim, p.fog, f * 0.7));
    c.lineWidth = 1.1;
    c.stroke(P.top);
    c.globalAlpha = 1;
    const d = L.def, y0 = d.top + (d.base - d.top) * 0.45, y1 = d.base + (H - d.base) * 0.4;
    const g = c.createLinearGradient(0, y0, 0, Math.max(y0 + 1, y1));
    g.addColorStop(0, css(p.fog, 0));
    g.addColorStop(1, css(p.fog, 0.2 + 0.65 * f));
    c.globalCompositeOperation = 'source-atop';
    c.fillStyle = g;
    c.fillRect(-TW, L.oy, 3 * TW, L.h);
    c.globalCompositeOperation = 'source-over';
  }
  function retintCirrus(L, c, p) {
    const vivid = p.low;
    const col = mix3(mix3(p.cloud, [255, 255, 255], 0.25), mix3(p.sun, p.rim, 0.4), vivid * 0.7);
    c.strokeStyle = css(col);
    c.lineCap = 'round';
    L.list.forEach((byB, wc) => byB.forEach((path, b) => {
      c.globalAlpha = ((b + 1) / 4) * (0.42 + 0.45 * vivid);
      c.lineWidth = wc ? 2.4 : 1.1;
      c.stroke(path);
    }));
    c.globalAlpha = 1;
    c.lineCap = 'butt';
  }
  function retintStrato(L, c, p) {
    const [aL, aR] = sides(p), boost = 0.55 + 0.45 * Math.max(p.light, p.low);
    const backC = css(mix3(p.cloudSh, p.cloud, 0.38));
    const rimC = css(mix3(p.cloud, p.rim, 0.5 + 0.5 * p.light));
    for (const cl of L.list) {
      if (cl.x1 < -TW || cl.x0 > 2 * TW) continue;
      for (const ox of [-TW, 0, TW]) {
        if (cl.x1 + ox < 0 || cl.x0 + ox > TW) continue;
        c.save();
        c.translate(ox, 0);
        if (cl.back) { c.globalAlpha = 0.9; c.fillStyle = backC; c.fill(cl.back.path); }
        c.globalAlpha = 1;
        const g = c.createLinearGradient(0, cl.top, 0, cl.baseY);
        g.addColorStop(0, css(mix3(p.cloudSh, p.cloud, 0.42)));
        g.addColorStop(1, css(mix3(p.cloudSh, p.shadow, 0.3)));
        c.fillStyle = g;
        c.fill(cl.front.path);
        c.fillStyle = rimC;
        if (aL > 0.02) { c.globalAlpha = Math.min(1, aL * boost * 1.3); c.fill(cl.hlL); }
        if (aR > 0.02) { c.globalAlpha = Math.min(1, aR * boost * 1.3); c.fill(cl.hlR); }
        c.restore();
      }
    }
    c.globalAlpha = 1;
  }
  function retintCumulus(L, c, p) {
    const lxd = lightDir(p), body = css(mix3(p.cloudSh, p.cloud, 0.3)), lit = css(mix3(p.cloud, p.rim, 0.25 * p.light));
    const contrast = 0.55 + 0.45 * Math.max(p.light, p.low);
    for (const cl of L.list) {
      for (const ox of [-TW, 0, TW]) {
        if (cl.x1 + ox < 0 || cl.x0 + ox > TW) continue;
        const bodyP = new Path2D(), litP = new Path2D();
        for (const [x, y, rx, ry] of cl.circ) {
          bodyP.moveTo(x + ox + rx, y);
          bodyP.ellipse(x + ox, y, rx, ry, 0, 0, 6.2832);
          const lx = x + ox + lxd * rx * 0.3, ly = y - ry * 0.22;
          litP.moveTo(lx + rx * 0.9, ly);
          litP.ellipse(lx, ly, rx * 0.9, ry * 0.9, 0, 0, 6.2832);
        }
        c.save();
        c.beginPath();
        c.rect(cl.x0 + ox - 40, cl.top - 10, cl.x1 - cl.x0 + 80, cl.baseY - cl.top + 10);
        c.clip();
        c.fillStyle = body;
        c.fill(bodyP);
        c.clip(bodyP);
        c.globalAlpha = contrast;
        c.fillStyle = lit;
        c.fill(litP);
        c.globalAlpha = 1;
        const hh = cl.baseY - cl.top, g = c.createLinearGradient(0, cl.baseY - hh * 0.45, 0, cl.baseY);
        g.addColorStop(0, css(p.cloudSh, 0));
        g.addColorStop(1, css(mix3(p.cloudSh, p.shadow, 0.3), 0.75));
        c.fillStyle = g;
        c.fillRect(cl.x0 + ox - 40, cl.baseY - hh * 0.45, cl.x1 - cl.x0 + 80, hh * 0.45);
        c.restore();
      }
    }
  }
  function retintStratus(L, c, p) {
    const col = mix3(p.fog, p.cloud, 0.45);
    for (const b of L.list) {
      for (const ox of [-TW, 0, TW]) {
        if (b.x + b.rx + ox < 0 || b.x - b.rx + ox > TW) continue;
        c.save();
        c.translate(b.x + ox, b.y);
        c.scale(b.rx / b.ry, 1);
        const g = c.createRadialGradient(0, 0, 0, 0, 0, b.ry);
        g.addColorStop(0, css(col, b.a));
        g.addColorStop(0.5, css(col, b.a * 0.55));
        g.addColorStop(1, css(col, 0));
        c.fillStyle = g;
        c.fillRect(-b.ry, -b.ry, b.ry * 2, b.ry * 2);
        c.restore();
      }
    }
  }
  function retintLent(L, c, p) {
    const [aL, aR] = sides(p);
    const top = css(mix3(p.cloud, p.rim, 0.25)), bot = css(mix3(p.cloudSh, p.cloud, 0.35));
    const rimA = 0.6 + 0.4 * Math.max(p.light, p.low);
    for (const ln of L.list) {
      const g = c.createLinearGradient(0, ln.cy - ln.th, 0, ln.cy + ln.th * 0.4);
      g.addColorStop(0, top);
      g.addColorStop(1, bot);
      c.globalAlpha = 0.95;
      c.fillStyle = g;
      c.fill(ln.body);
      // strong rim light along the upper curve, brighter on the sun side
      c.save();
      c.clip(ln.body);
      const rg = c.createLinearGradient(ln.xa, 0, ln.xb, 0);
      rg.addColorStop(0, css(p.rim, rimA * (0.35 + 0.65 * aL)));
      rg.addColorStop(1, css(p.rim, rimA * (0.35 + 0.65 * aR)));
      c.strokeStyle = rg;
      c.globalAlpha = 1;
      c.lineWidth = 4;
      c.stroke(ln.rim);
      c.restore();
    }
    c.globalAlpha = 1;
  }

  /* ---------- birds ---------- */
  function spawnFlock() {
    const dir = Math.random() < 0.5 ? 1 : -1, n = 3 + Math.floor(Math.random() * 6);
    const sz = (3 + Math.random() * 3.5) * Math.min(1.4, H / 800);
    const birds = [];
    for (let i = 0; i < n; i++) {
      // loose V / ragged line
      const row = i === 0 ? 0 : Math.ceil(i / 2) * (i % 2 ? 1 : -1);
      birds.push({ dx: -Math.abs(row) * sz * 3.2 * (1 + Math.random() * 0.4) + Math.random() * sz, dy: row * sz * 1.6 + (Math.random() - 0.5) * sz * 2, ph: Math.random() * 6.28, sp: 7 + Math.random() * 3, s: sz * (0.8 + Math.random() * 0.4) });
    }
    flocks.push({ dir, x: dir > 0 ? -60 : W + 60, y: H * (0.22 + Math.random() * 0.22), vx: (26 + Math.random() * 26) * dir, vy: (Math.random() - 0.5) * 6, birds, t: 0 });
  }
  function drawBirds(t, dt, p) {
    nextFlock -= dt;
    if (nextFlock <= 0) { spawnFlock(); nextFlock = 35 + Math.random() * 50; }
    if (!flocks.length) return;
    ctx.strokeStyle = css(mix3(p.tree, p.fog, 0.42), 0.85);
    ctx.lineWidth = 1.15;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const f of flocks) {
      f.t += dt;
      f.x += f.vx * dt;
      f.y += f.vy * dt + Math.sin(f.t * 0.6) * 0.06;
      for (const b of f.birds) {
        const x = f.x + b.dx * f.dir, y = f.y + b.dy + Math.sin(f.t * 1.3 + b.ph) * 1.5;
        const fl = Math.sin(t * b.sp + b.ph), s = b.s, wy = -fl * s * 0.7;
        ctx.moveTo(x - s, y + wy);
        ctx.quadraticCurveTo(x - s * 0.45, y + wy * 0.2 - s * 0.25, x, y);
        ctx.quadraticCurveTo(x + s * 0.45, y + wy * 0.2 - s * 0.25, x + s, y + wy);
      }
    }
    ctx.stroke();
    flocks = flocks.filter((f) => (f.dir > 0 ? f.x < W + 300 : f.x > -300));
  }

  function genBolt(x, y0, y1) {
    const segs = [];
    const rec = (ax, ay, bx, by, d, w, lvl) => {
      if (d < 3) { segs.push([ax, ay, bx, by, w]); return; }
      const mx = (ax + bx) / 2 + (Math.random() - 0.5) * d, my = (ay + by) / 2 + (Math.random() - 0.5) * d * 0.25;
      rec(ax, ay, mx, my, d / 2, w, lvl);
      rec(mx, my, bx, by, d / 2, w, lvl);
      if (lvl < 2 && d > 8 && Math.random() < 0.3) {
        const a = Math.atan2(by - ay, bx - ax) + (Math.random() < 0.5 ? -1 : 1) * (0.35 + Math.random() * 0.6);
        const len = Math.hypot(bx - ax, by - ay) * (0.8 + Math.random() * 0.9);
        rec(mx, my, mx + Math.cos(a) * len, my + Math.sin(a) * len, d / 2, w * 0.5, lvl + 1);
      }
    };
    rec(x, y0, x + (Math.random() - 0.5) * 140, y1, (y1 - y0) * 0.32, 1, 0);
    return segs;
  }
  function stormEnv() {
    const a = storm.t;
    if (a > 1.2) return 0;
    const flick = a < 0.05 ? 1 : a < 0.1 ? 0.3 : a < 0.17 ? 0.95 : a < 0.22 ? 0.45 : 0.8;
    return Math.exp(-a * 6) * flick * wStorm;
  }
  function drawBolt(env) {
    if (!storm.bolt || env < 0.02) return;
    ctx.lineCap = 'round';
    for (const [lw, col, al] of [[7, [170, 190, 255], 0.22], [3, [210, 222, 255], 0.5], [1.3, [255, 255, 255], 1]]) {
      ctx.strokeStyle = css(col, al * Math.min(1, env * 1.6));
      for (const wsel of [1, 0]) {
        ctx.lineWidth = lw * (wsel ? 1 : 0.5);
        ctx.beginPath();
        for (const [ax, ay, bx, by, w] of storm.bolt) if ((w >= 1) === !!wsel) { ctx.moveTo(ax, ay); ctx.lineTo(bx, by); }
        ctx.stroke();
      }
    }
  }

  /* ---------- precipitation (angle and speed follow the wind) ---------- */
  function drawRain(p, z0, z1) {
    if (wRain < 0.01) return;
    const col = mix3(p.fog, [222, 230, 240], 0.55), slant = 0.1 + 0.95 * wind;
    const buckets = [[0, 0.4, 0.7, 0.22], [0.4, 0.7, 1, 0.3], [0.7, 1.01, 1.4, 0.42]];
    for (const [a, b, lw, al] of buckets) {
      if (b <= z0 || a >= z1) continue;
      ctx.strokeStyle = css(col, al * wRain);
      ctx.lineWidth = lw;
      ctx.beginPath();
      for (const d of drops) {
        if (d.z < a || d.z >= b) continue;
        const len = (8 + 22 * d.z) * (1 + 0.6 * wind), n = Math.hypot(1, slant);
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x - (len * slant) / n, d.y - len / n);
      }
      ctx.stroke();
    }
  }
  function stepRain(dt) {
    const slant = 0.1 + 0.95 * wind;
    for (const d of drops) {
      const v = (650 + 850 * d.z) * (1 + 0.7 * wind);
      d.y += v * dt;
      d.x += v * slant * dt;
      if (d.y > H + 30) { d.y = -Math.random() * 60; d.x = Math.random() * (W + H * slant) - H * slant; }
      if (d.x > W + 40) { d.x -= W + H * slant + 80; }
    }
  }
  function drawFlakes(t, dt, p, z0, z1) {
    if (wSnow < 0.01) return;
    const nAct = Math.round(170 + 350 * wBliz);
    const col = mix3(p.fog, [255, 255, 255], 0.75);
    ctx.strokeStyle = css(col, 0.35 * wSnow * wBliz);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < nAct; i++) {
      const q = flakes[i];
      if (q.z < z0 || q.z >= z1) continue;
      if (dt > 0) {
        const vx = wind * (40 + 260 * q.z) * (1 + 1.8 * wBliz) + Math.sin(t * 0.7 + q.ph) * 14 * (1 - wBliz);
        const vy = (12 + 30 * q.z) * (1 + 1.4 * wBliz);
        q.x += vx * dt;
        q.y += vy * dt;
        q.vx = vx; q.vy = vy;
        if (q.y > H + 10) { q.y -= H + 20; q.x = Math.random() * W; }
      }
      const s = 1 + q.z * 3.2;
      const x = (((q.x - camX * q.z * 0.9) % W) + W) % W, y = q.y;
      ctx.globalAlpha = (0.25 + 0.55 * q.z) * wSnow;
      ctx.drawImage(flake, x - s, y - s, s * 2, s * 2);
      if (wBliz > 0.05 && q.z > 0.35) {
        const sp = Math.hypot(q.vx, q.vy) || 1, l = 6 + 26 * q.z;
        ctx.moveTo(x, y);
        ctx.lineTo(x - (q.vx / sp) * l, y - (q.vy / sp) * l);
      }
    }
    ctx.globalAlpha = 1;
    if (wBliz > 0.05) ctx.stroke();
  }

  /* ---------- frame ---------- */
  function weatherTargets() {
    const w = st.weather;
    if (w === 'snow') return { wind: env0.snowWind, hum: Math.max(0.6, env0.hum), oc: env0.snowWind >= 0.65 ? 0.72 : 0.45 };
    if (w === 'rain') return { wind: Math.min(0.7, env0.rainWind + 0.15), hum: 0.9, oc: 0.62 };
    if (w === 'storm') return { wind: env0.stormWind, hum: 0.95, oc: 0.9 };
    return { wind: env0.wind, hum: env0.hum, oc: 0 };
  }
  function cloudVis(L, tw) {
    const h = humidity, wd = wind;
    if (L.kind === 'lent') return smooth(0.38, 0.52, h) * smooth(0.45, 0.62, wd);
    switch (L.type) {
      case 'ci': return smooth(0.08, 0.22, h) * (1 - smooth(0.58, 0.78, h));
      case 'sc': return smooth(0.28, 0.42, h) * (1 - smooth(0.78, 0.92, h));
      case 'cu': return smooth(0.4, 0.55, h);
      default: return smooth(0.55, 0.7, h) * (1 - smooth(0.35, 0.6, wd)) * (0.4 + 0.6 * tw);
    }
  }
  const CNAME = { ci: '巻雲', sc: '層積雲', cu: '積雲', st: '層雲', lent: 'レンズ雲' };

  function frame(t, dt) {
    if (mtnDirty) {
      mtnDirty = false;
      buildMountains();
      for (const L of [...mtns, ...lents]) if (L) retint(L, pal);
    }
    if (st.auto) todTarget += dt / 22;
    const dd = todTarget - tod;
    tod += Math.sign(dd) * Math.min(Math.abs(dd), dt * (st.auto ? 1 : 0.55));
    const tg = weatherTargets(), fw = Math.min(1, dt * 1.4);
    oc += (tg.oc - oc) * fw;
    if (Math.abs(tg.oc - oc) < 0.002) oc = tg.oc;
    wind += (tg.wind - wind) * Math.min(1, dt * 0.9);
    humidity += (tg.hum - humidity) * Math.min(1, dt * 0.9);
    const W_ = st.weather;
    wClear += ((W_ === 'clear' ? 1 : 0) - wClear) * fw;
    wSnow += ((W_ === 'snow' ? 1 : 0) - wSnow) * fw;
    wRain += ((W_ === 'rain' ? 0.8 : W_ === 'storm' ? 1 : 0) - wRain) * fw;
    wStorm += ((W_ === 'storm' ? 1 : 0) - wStorm) * fw;
    const wRainOnly = Math.max(0, wRain - wStorm), wWet = Math.min(1, wRainOnly / 0.8 + wStorm);
    wBliz = wSnow * smooth(0.6, 0.68, wind);
    pal = palette(tod, oc);
    const p = pal;
    camX += SPEEDS[st.speed] * dt;
    // time-of-day weights (for fog and stratus)
    const tt = ((tod % 4) + 4) % 4;
    const dayW = Math.max(0, 1 - Math.abs(tt - 1)), dawnW = Math.max(0, 1 - Math.min(tt, 4 - tt)), nightW = Math.max(0, 1 - Math.abs(tt - 3));
    // cloud visibility (clear weather only)
    for (const L of order) {
      if (L.kind === 'cloud' || L.kind === 'lent') {
        L.alpha = wClear < 0.01 ? 0 : cloudVis(L, Math.min(1, dawnW + nightW)) * wClear;
        if (L.kind === 'cloud') L.pos += dt * L.speed * (0.3 + 2.2 * wind);
      }
    }
    // re-tint the most out-of-date layers first, ≤3 layers and ~3 ms per frame (hidden clouds skipped)
    const s = sig();
    const t0 = performance.now();
    for (let done = 0; done < 3 && (done === 0 || performance.now() - t0 < 3); done++) {
      let best = null, bd = 0.005;
      for (const L of order) {
        if (L.alpha !== undefined && L.alpha <= 0.005) continue;
        const d = Math.abs(L.ver - s) + (L.kind === 'mtn' || L.kind === 'hill' ? 0.002 : 0);
        if (d > bd) { bd = d; best = L; }
      }
      if (!best) break;
      retint(best, pal);
    }
    // storm timing
    if (wStorm > 0.05) {
      storm.t += dt;
      storm.next -= dt;
      if (storm.next <= 0) {
        storm.t = 0;
        storm.next = 2.5 + Math.random() * 5.5;
        storm.x = W * (0.1 + Math.random() * 0.8);
        storm.y = H * (0.04 + Math.random() * 0.1);
        storm.bolt = Math.random() < 0.7 ? genBolt(storm.x, storm.y, H * (0.44 + Math.random() * 0.08)) : null;
      }
    } else storm.t = 9;
    const env = stormEnv();

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    const sky = ctx.createLinearGradient(0, 0, 0, H * 0.7);
    sky.addColorStop(0, css(p.top));
    sky.addColorStop(0.55, css(p.mid));
    sky.addColorStop(1, css(p.hor));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);
    const starA = p.stars * wClear;
    if (starA > 0.01) {
      ctx.globalAlpha = starA;
      ctx.drawImage(stars, 0, 0, W, H * 0.8);
      for (const [x, y, sz, ph, sp] of twinkle) {
        ctx.globalAlpha = starA * (0.3 + 0.7 * (0.5 + 0.5 * Math.sin(t * sp + ph)));
        ctx.drawImage(flake, x - sz, y - sz, sz * 2, sz * 2);
      }
      ctx.globalAlpha = 1;
    }
    const mn = Math.min(W, H);
    // sun: small disk (2/3 of before) with a wider, stronger glow; in snow/rain only a big blurred smudge; none in storms
    const sunDisk = p.sunA0 * wClear, sunHaze = p.sunA0 * (wSnow + wRainOnly) * (1 - wStorm);
    if (sunDisk > 0.01 || sunHaze > 0.01) {
      const sx = p.sunPos[0] * W, sy = p.sunPos[1] * H, R = mn * 0.035 * (2 / 3);
      if (sunDisk > 0.01) {
        const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, H * 0.8);
        g.addColorStop(0, css(p.sun, 0.8 * sunDisk));
        g.addColorStop(0.04, css(p.sun, 0.5 * sunDisk));
        g.addColorStop(0.16, css(p.sun, 0.2 * sunDisk));
        g.addColorStop(0.45, css(p.sun, 0.06 * sunDisk));
        g.addColorStop(1, css(p.sun, 0));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = css(mix3(p.sun, [255, 255, 255], 0.55), sunDisk);
        ctx.beginPath();
        ctx.arc(sx, sy, R, 0, 6.2832);
        ctx.fill();
      }
      if (sunHaze > 0.01) {
        const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, H * 0.55);
        g.addColorStop(0, css(mix3(p.sun, p.fog, 0.4), 0.22 * sunHaze));
        g.addColorStop(0.35, css(mix3(p.sun, p.fog, 0.6), 0.09 * sunHaze));
        g.addColorStop(1, css(p.fog, 0));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      }
    }
    const moonDisk = p.moonA0 * wClear, moonHaze = p.moonA0 * wSnow * 0.5;
    if (moonDisk > 0.01 || moonHaze > 0.01) {
      const mx = p.moonPos[0] * W, my = p.moonPos[1] * H, R = mn * 0.04 * (2 / 3);
      const ga = moonDisk + moonHaze * 0.4, gr = R * (14 + 10 * moonHaze);
      const g = ctx.createRadialGradient(mx, my, R * 0.6, mx, my, gr);
      g.addColorStop(0, `rgba(205,218,255,${0.42 * ga})`);
      g.addColorStop(0.2, `rgba(190,206,255,${0.14 * ga})`);
      g.addColorStop(1, 'rgba(190,206,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(mx - gr, my - gr, gr * 2, gr * 2);
      if (moonDisk > 0.01) {
        ctx.globalAlpha = moonDisk;
        ctx.drawImage(moonSpr, mx - R, my - R, R * 2, R * 2);
        ctx.globalAlpha = 1;
      }
    }
    if (env > 0.01) {
      // the whole cloud deck lights up
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = `rgba(150,160,200,${0.55 * env})`;
      ctx.fillRect(0, 0, W, H);
      const g = ctx.createRadialGradient(storm.x, storm.y, 0, storm.x, storm.y, W * 0.7);
      g.addColorStop(0, `rgba(225,232,255,${0.85 * env})`);
      g.addColorStop(1, 'rgba(225,232,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
    }
    // fog strength by time of day and weather
    const fogClear = lerp(0.38, 0.18, dayW);
    const fogA = wClear * fogClear + wSnow * lerp(0.55, 0.85, smooth(0.6, 0.68, wind)) + wRainOnly / 0.8 * 0.72 + wStorm * 0.85;
    const fogCut = 1 - 0.6 * Math.min(1, env * 1.5); // a flash punches through the murk
    const heavy = fogCut * Math.max(wSnow * 0.3 + (wRainOnly / 0.8) * 0.6 + wStorm * 0.92, wBliz * 0.92);
    for (const L of order) {
      const isCl = L.kind === 'cloud' || L.kind === 'lent';
      if (isCl && L.alpha < 0.01) continue; // bad weather: cloud layers skipped entirely
      let off = camX * L.depth + (L.pos || 0);
      off = ((off % TW) + TW) % TW;
      const x0 = -off, y = L.oy + (L.kind === 'lent' ? Math.sin(t * 0.35 + L.depth * 40) * 2.2 : 0);
      if (isCl) ctx.globalAlpha = L.alpha;
      if (L.kind === 'hill') fogBand(L, p, layers.indexOf(L), wWet);
      ctx.drawImage(L.tint, x0, y, TW, L.h);
      if (x0 + TW < W) ctx.drawImage(L.tint, x0 + TW, y, TW, L.h);
      ctx.globalAlpha = 1;
      if (isCl) continue;
      const mi = mtns.indexOf(L);
      if (mi >= 0) {
        // fog rising from the base of each range, fading upward
        const d = L.def, fa = fogA * fogCut * [1, 0.8, 0.6][mi];
        const g = ctx.createLinearGradient(0, d.top - (d.base - d.top) * 0.1, 0, d.base);
        g.addColorStop(0, css(p.fog, 0));
        g.addColorStop(1, css(p.fog, Math.min(0.95, fa)));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
        if (heavy > 0.01) {
          ctx.fillStyle = css(p.fog, heavy * [0.85, 0.6, 0.35][mi]);
          ctx.fillRect(0, 0, W, H);
        }
      }
      if (env > 0.02) {
        // lightning bounces off the facets: the layer's own colours added back on (lit facets brighten most)
        ctx.globalCompositeOperation = 'lighter';
        for (let r = 0, nr = mi >= 0 ? 2 : 1; r < nr; r++) {
          ctx.globalAlpha = Math.min(1, env * (mi >= 0 ? 1.4 : 0.8));
          ctx.drawImage(L.tint, x0, y, TW, L.h);
          if (x0 + TW < W) ctx.drawImage(L.tint, x0 + TW, y, TW, L.h);
        }
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
      }
      if (mi === 1) drawBolt(env);
      if (L === mtns[1] && wClear > 0.3) drawBirds(t, dt, p);
      if (L === mtns[2]) drawRain(p, 0, 0.4);
      if (L === hills[1]) drawFlakes(t, dt, p, 0, 0.55);
    }
    stepRain(dt);
    drawFlakes(t, dt, p, 0.55, 1.01);
    drawRain(p, 0.4, 1.01);
    if (p.bloom > 0.01 && sunDisk > 0.01) {
      const sx = p.sunPos[0] * W, sy = p.sunPos[1] * H;
      ctx.globalCompositeOperation = 'screen';
      const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, Math.max(W, H) * 0.75);
      g.addColorStop(0, css(p.sun, 0.5 * p.bloom * sunDisk));
      g.addColorStop(0.4, css(p.sun, 0.14 * p.bloom * sunDisk));
      g.addColorStop(1, css(p.sun, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
    }
    if (env > 0.01) {
      ctx.fillStyle = `rgba(225,232,255,${0.12 * env})`;
      ctx.fillRect(0, 0, W, H);
    }
    if (wWet > 0.01) edgeWobble(t, (wRainOnly / 0.8) * 3 + wStorm * 6, wWet);
    if (!vign) {
      vign = Lab.canvas(256, 256);
      const v = vign.getContext('2d'), g = v.createRadialGradient(128, 128, 60, 128, 128, 182);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,0.32)');
      v.fillStyle = g;
      v.fillRect(0, 0, 256, 256);
    }
    ctx.drawImage(vign, 0, 0, W, H);
    // HUD: internal environment parameters
    const kinds = [];
    for (const L of order) if ((L.kind === 'cloud' || L.kind === 'lent') && L.alpha > 0.05) { const nm = CNAME[L.kind === 'lent' ? 'lent' : L.type]; if (!kinds.includes(nm)) kinds.push(nm); }
    const tag = wBliz > 0.5 ? ' · 吹雪' : '';
    ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 3;
    ctx.fillText(`WIND ${wind.toFixed(2)} · HUMIDITY ${humidity.toFixed(2)}${tag}`, W - 12, H - 26);
    ctx.fillText(kinds.length ? '雲: ' + kinds.join(' / ') : (wClear > 0.5 ? '雲: なし' : '雲: 悪天候（雲層は霧に置換）'), W - 12, H - 10);
    ctx.shadowBlur = 0;
    ctx.textAlign = 'left';
  }

  // pale fog pooled in the valley floor between the previous layer and this hill
  function fogBand(L, p, li, wWet) {
    const d = L.def, a = (li < 3 ? 0.32 : 0.26 - (li - 3) * 0.06) + 0.35 * wWet + 0.2 * wSnow + 0.25 * wBliz;
    if (a < 0.01) return;
    const y0 = d.top - H * 0.07, y1 = d.top + (d.base - d.top) * 0.55;
    const g = ctx.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0, css(p.fog, 0));
    g.addColorStop(1, css(p.fog, Math.min(0.9, a)));
    ctx.fillStyle = g;
    ctx.fillRect(0, y0, W, H - y0);
  }
  /* rain / storm: the frame edges only wobble — a cheap blurred copy (shrunk twice), masked to the rim and laid back
     twice with opposite-phase offsets (no droplets) */
  function edgeWobble(t, ampPx, a) {
    const cw = cv.width, ch = cv.height;
    const aw = Math.max(8, Math.round(cw / 5)), ah = Math.max(8, Math.round(ch / 5));
    const bw = Math.max(4, Math.round(cw / 10)), bh = Math.max(4, Math.round(ch / 10));
    if (!lensA || lensA.width !== aw || lensA.height !== ah) { lensA = Lab.canvas(aw, ah); lensB = Lab.canvas(bw, bh); }
    if (lensTick++ % 2 === 0) {
      const la = lensA.getContext('2d'), lb = lensB.getContext('2d');
      la.globalCompositeOperation = 'source-over';
      la.drawImage(cv, 0, 0, aw, ah);
      lb.globalCompositeOperation = 'source-over';
      lb.clearRect(0, 0, bw, bh);
      lb.drawImage(lensA, 0, 0, bw, bh);
      lb.globalCompositeOperation = 'destination-in';
      const r0 = Math.min(bw, bh) * 0.3, r1 = Math.hypot(bw, bh) * 0.52;
      const m = lb.createRadialGradient(bw / 2, bh / 2, r0, bw / 2, bh / 2, r1);
      m.addColorStop(0, 'rgba(0,0,0,0)');
      m.addColorStop(0.5, 'rgba(0,0,0,0.6)');
      m.addColorStop(1, 'rgba(0,0,0,1)');
      lb.fillStyle = m;
      lb.fillRect(0, 0, bw, bh);
    }
    const A = ampPx * dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 0.6 * a;
    ctx.drawImage(lensB, Math.sin(t * 1.3) * A - A, Math.cos(t * 0.9) * A - A, cw + A * 2, ch + A * 2);
    ctx.globalAlpha = 0.5 * a;
    ctx.drawImage(lensB, -Math.sin(t * 1.1 + 1) * A - A, -Math.cos(t * 1.7) * A - A, cw + A * 2, ch + A * 2);
    ctx.globalAlpha = 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
})();
