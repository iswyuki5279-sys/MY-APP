/* EXPERIMENT 4 — serene generative parallax landscape (low-poly / paper-cut style).
   All geometry is generated once as vector Path2D objects (faceted mountains with diagonal ridge lines,
   snow caps, long gentle hills, pines, flat-bottomed clouds). The time-of-day + weather palette is applied by
   "retinting" each layer into ONE offscreen canvas with plain vector fills, round-robin inside a 3 ms budget and
   only when the palette moved. A frame is: sky gradient + ~10 drawImage blits + birds + weather particles. */
(function () {
  'use strict';
  const { clamp, smooth, css, mix3 } = Lab;
  const KEYS = [
    { top: [58, 74, 148], mid: [212, 138, 160], hor: [255, 196, 158], sun: [255, 222, 186], sunPos: [0.2, 0.5], sunA: 1, moonPos: [0.85, 0.75], moonA: 0, fog: [234, 176, 170], shadow: [98, 86, 132], lit: [255, 200, 176], tree: [46, 36, 68], cloud: [246, 200, 204], cloudSh: [146, 112, 152], rim: [255, 236, 210], stars: 0.12, light: 0.95, bloom: 0.5 },
    { top: [48, 116, 204], mid: [122, 178, 232], hor: [210, 232, 246], sun: [255, 252, 238], sunPos: [0.64, 0.13], sunA: 1, moonPos: [0.85, 0.8], moonA: 0, fog: [198, 220, 240], shadow: [94, 122, 168], lit: [242, 246, 252], tree: [30, 54, 74], cloud: [255, 255, 255], cloudSh: [178, 194, 218], rim: [255, 255, 255], stars: 0, light: 0.8, bloom: 0.16 },
    { top: [36, 34, 94], mid: [194, 84, 110], hor: [255, 156, 86], sun: [255, 196, 128], sunPos: [0.8, 0.5], sunA: 1, moonPos: [0.15, 0.8], moonA: 0, fog: [226, 128, 114], shadow: [76, 42, 86], lit: [255, 156, 108], tree: [34, 16, 42], cloud: [238, 138, 132], cloudSh: [110, 60, 102], rim: [255, 214, 152], stars: 0.2, light: 1, bloom: 0.65 },
    { top: [4, 7, 22], mid: [14, 24, 58], hor: [40, 60, 102], sun: [255, 200, 150], sunPos: [0.95, 0.95], sunA: 0, moonPos: [0.3, 0.17], moonA: 1, fog: [40, 54, 94], shadow: [16, 22, 48], lit: [104, 126, 180], tree: [6, 9, 22], cloud: [58, 68, 108], cloudSh: [20, 24, 50], rim: [182, 202, 240], stars: 1, light: 0.55, bloom: 0.12 },
  ];
  const TODS = { dawn: 0, day: 1, dusk: 2, night: 3 };
  const SPEEDS = { stop: 0, slow: 16, normal: 42, fast: 120 };
  const OVERCAST = { clear: 0, snow: 0.18, rain: 0.62, storm: 0.86 };
  const st = { tod: 'dusk', auto: true, weather: 'snow', speed: 'normal' };

  let cv, ctx, W = 0, H = 0, dpr = 1, k = 1, TW = 0;
  let layers = [], clouds = [], order = [], stars = null, twinkle = [], moonSpr = null, flake = null, vign = null;
  let flakes = [], drops = [], flocks = [], nextFlock = 3;
  let camX = 0, tod = 2, todTarget = 2, rr = 0, pal = null;
  let oc = OVERCAST.snow, wSnow = 1, wRain = 0, wStorm = 0;
  const storm = { next: 2, t: 9, x: 0, y: 0, bolt: null };
  let drag = null;

  const scene = {
    id: 'landscape', tab: '2D風景', name: 'ジェネラティブ・パララックス風景',
    desc: '少ない頂点のローポリ山脈（山頂から対角線に下りる稜線で明暗の面をシャープに分割・ジグザグの雪冠）、低周波ノイズの長くなだらかな丘と松、丸い凹凸が連なる底の平らなイラスト調の雲（逆光リム）を、すべてベクター（Path2D）で一度だけ生成。時間帯と天候（晴れ／雪／雨／雷雨）の色は各レイヤー1枚のオフスクリーンCanvasへベクター塗りで再着色し、色が動いたレイヤーだけを3ms予算内で更新します。遠景を横切る鳥の群れ、奥行きで速度と長さが変わる斜めの雨、遠くの雲の明滅と枝分かれする稲妻。ドラッグでスクロール。',
    controls: [
      { type: 'select', key: 'tod', label: '時間帯', value: 'dusk', options: [['dawn', '朝焼け'], ['day', '昼'], ['dusk', '夕暮れ'], ['night', '月夜']] },
      { type: 'toggle', key: 'auto', label: '時間帯を自動で遷移', value: true },
      { type: 'select', key: 'weather', label: '天候', value: 'snow', options: [['clear', '晴れ'], ['snow', '雪'], ['rain', '雨'], ['storm', '雷雨']] },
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
    },
    frame(t, dt) { frame(t, dt); },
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
    if (oc > 0.001) {
      // overcast: desaturate toward a cool grey, darken, flatten the light
      for (const key of CKEYS) {
        const c = o[key], l = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11, dk = 1 - oc * (key === 'cloud' || key === 'rim' ? 0.45 : 0.36);
        o[key] = [(c[0] + (l * 0.93 - c[0]) * oc * 0.85) * dk, (c[1] + (l * 0.97 - c[1]) * oc * 0.85) * dk, (c[2] + (l * 1.05 - c[2]) * oc * 0.85) * dk];
      }
      o.lit = mix3(o.lit, o.shadow, oc * 0.45);
      o.light *= 1 - oc * 0.7;
      o.bloom *= 1 - oc;
      o.sunA *= 1 - oc * 0.95;
      o.moonA *= 1 - oc * 0.9;
      o.stars *= 1 - oc;
    }
    const w = o.sunA + o.moonA + 1e-4;
    o.lx = (o.sunA * o.sunPos[0] + o.moonA * o.moonPos[0]) / w;
    o.low = o.sunA * smooth(0.35, 0.55, o.sunPos[1]); // sun near the horizon → backlit cloud bottoms
    return o;
  }
  const sig = () => tod + oc * 7.13;

  /* ---------- build ---------- */
  function build(seed) {
    const rng = Lab.RNG(seed), nz = Lab.Noise(seed);
    TW = Math.ceil(Math.max(W, 1100));
    const defs = [
      { kind: 'mtn', depth: 0.05, top: H * 0.15, base: H * 0.5, feat: 330, fog: 0.72, snow: 0.5 },
      { kind: 'mtn', depth: 0.1, top: H * 0.27, base: H * 0.58, feat: 260, fog: 0.55, snow: 0.36 },
      { kind: 'mtn', depth: 0.19, top: H * 0.4, base: H * 0.67, feat: 210, fog: 0.4, snow: 0.2 },
      { kind: 'hill', depth: 0.33, top: H * 0.56, base: H * 0.78, feat: 1300, fog: 0.26, trees: { size: H * 0.034, dens: 0.5 } },
      { kind: 'hill', depth: 0.56, top: H * 0.66, base: H * 0.88, feat: 1500, fog: 0.14, trees: { size: H * 0.062, dens: 0.55 } },
      { kind: 'hill', depth: 1.0, top: H * 0.79, base: H * 1.0, feat: 1800, fog: 0.03, trees: { size: H * 0.12, dens: 0.45 } },
    ];
    layers = defs.map((d, i) => (d.kind === 'mtn' ? buildMountain(d, i, rng) : buildHill(d, i, rng, nz)));
    // each land layer only needs to reach down to where the next (opaque) layer fully covers it
    layers.forEach((L, i) => {
      const bottom = i < layers.length - 1 ? Math.min(H, layers[i + 1].maxY + 4) : H;
      L.h = Math.max(4, bottom - L.oy);
      L.tint = Lab.canvas(Math.ceil(TW * k), Math.ceil(L.h * k));
      L.ver = -99;
    });
    const cdefs = [
      { depth: 0.02, drift: 5, y0: H * 0.04, y1: H * 0.34, every: 380, w: [170, 380], h: [44, 92] },
      { depth: 0.07, drift: 3, y0: H * 0.24, y1: H * 0.5, every: 330, w: [220, 460], h: [24, 52] },
      { depth: 0.24, drift: 2, y0: H * 0.47, y1: H * 0.64, every: 300, w: [260, 560], h: [16, 32] },
    ];
    clouds = cdefs.map((d) => buildClouds(d, rng));
    order = [clouds[0], layers[0], clouds[1], layers[1], layers[2], clouds[2], layers[3], layers[4], layers[5]];
    buildSky(rng);
    flakes = [];
    for (let i = 0; i < 170; i++) flakes.push({ x: rng() * W, y: rng() * H, z: rng.range(0.15, 1), ph: rng() * 6.28 });
    drops = [];
    const nd = Math.round(340 * clamp((W * H) / (1280 * 800), 0.4, 1.6));
    for (let i = 0; i < nd; i++) drops.push({ x: rng() * W * 1.3, y: rng() * H, z: rng.range(0.05, 1) });
    flocks = [];
    nextFlock = 2;
    pal = palette(tod, oc);
    for (const L of order) retint(L, pal);
  }

  // add a polygon (array of [x,y]) to a Path2D, shifted by ox
  function poly(P, pts, ox) {
    P.moveTo(pts[0][0] + ox, pts[0][1]);
    for (let i = 1; i < pts.length; i++) P.lineTo(pts[i][0] + ox, pts[i][1]);
    P.closePath();
  }

  /* low-poly mountain range: alternating valley/peak vertices + a few shoulders; every peak gets a
     diagonal ridge (peak → bend → foot) that splits it into a left and a right face */
  function buildMountain(def, idx, rng) {
    const nP = Math.max(2, Math.round(TW / def.feat)), n2 = nP * 2;
    const wts = [];
    for (let i = 0; i < n2; i++) wts.push(rng.range(0.6, 1.4));
    const tot = wts.reduce((a, b) => a + b, 0);
    const xs = [0];
    for (let i = 0; i < n2; i++) xs.push(xs[i] + (wts[i] / tot) * TW);
    const span = def.base - def.top, ph = rng() * 6.28;
    const V = [];
    for (let i = 0; i < n2; i += 2) V[i + 1] = null;
    const peakY = [];
    for (let j = 0; j < nP; j++) {
      const x = xs[j * 2 + 1];
      const env = 0.78 + 0.22 * Math.sin((x / TW) * 6.2832 + ph);
      peakY.push(def.base - span * rng.range(0.5, 1) * env);
    }
    const verts = [];
    for (let i = 0; i <= n2; i++) {
      if (i % 2) verts.push([xs[i], peakY[(i - 1) / 2]]);
      else {
        const j = (i / 2) % nP, yl = peakY[(j - 1 + nP) % nP], yr = peakY[j], hi = Math.max(yl, yr);
        verts.push([xs[i], hi + (def.base + span * 0.1 - hi) * rng.range(0.25, 0.6)]);
      }
    }
    verts[n2][1] = verts[0][1]; // periodic seam
    // shoulders between consecutive vertices (keep the silhouette low-poly)
    const segs = [];
    for (let i = 0; i < n2; i++) {
      const a = verts[i], b = verts[i + 1], sh = [];
      const ns = rng() < 0.65 ? 1 : 2;
      for (let s = 1; s <= ns; s++) {
        const t = (s / (ns + 1)) * rng.range(0.8, 1.2);
        sh.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + rng.range(-0.13, 0.1) * Math.abs(b[1] - a[1])]);
      }
      segs.push(sh);
    }
    const gy = H * 1.05;
    const crease = [];
    for (let i = 0; i <= n2; i += 2) {
      const lo = i > 0 ? xs[i - 1] : xs[n2 - 1] - TW, hi = xs[i + 1] ?? xs[1] + TW;
      crease[i] = verts[i][0] + (rng() < 0.5 ? lo - verts[i][0] : hi - verts[i][0]) * rng.range(0.3, 0.6);
    }
    crease[n2] = crease[0] + TW;
    const sil = [];
    for (let i = 0; i < n2; i++) { sil.push(verts[i]); for (const p of segs[i]) sil.push(p); }
    const L = { kind: 'mtn', def, depth: def.depth, fog: def.fog };
    const P = { sil: new Path2D(), faceL: new Path2D(), faceR: new Path2D(), dark: new Path2D(), light: new Path2D(), snow: new Path2D(), ridge: new Path2D(), top: new Path2D() };
    let minY = 1e9, maxY = 0;
    for (const p of sil) { minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
    const peaks = [];
    for (let j = 0; j < nP; j++) {
      const iv = j * 2, ip = iv + 1;
      const VL = verts[iv], Pk = verts[ip], VR = verts[iv + 2];
      const left = [VL, ...segs[iv], Pk], right = [Pk, ...segs[ip], VR];
      const dir = rng() < 0.5 ? -1 : 1;
      const room = dir < 0 ? Pk[0] - crease[iv] : crease[iv + 2] - Pk[0];
      const vy = Math.max(VL[1], VR[1]);
      const B = [Pk[0] + dir * room * rng.range(0.22, 0.45), Pk[1] + (vy - Pk[1]) * rng.range(0.55, 0.95)];
      const G = [clamp(B[0] + dir * room * rng.range(0.1, 0.4), crease[iv] + 4, crease[iv + 2] - 4), gy];
      const CL = [crease[iv], gy], CR = [crease[iv + 2], gy];
      const fL = [...left, B, G, CL], fR = [...right, CR, G, B];
      // paper-cut sub facets: upper wedge of each face in a slightly different value
      const wedgeL = [...left, B], wedgeR = [Pk, B, ...right.slice(1)];
      const hv = vy - Pk[1];
      let snow = null;
      if (hv > span * 0.25 && def.snow > 0) {
        const sY = Pk[1] + hv * def.snow * rng.range(0.75, 1.25);
        const cross = (pts) => { // pts ordered from peak outward
          for (let q = 1; q < pts.length; q++) if (pts[q][1] >= sY) {
            const a = pts[q - 1], b = pts[q], t = (sY - a[1]) / (b[1] - a[1] || 1);
            return { p: [a[0] + (b[0] - a[0]) * t, sY], inner: pts.slice(1, q) };
          }
          return { p: pts[pts.length - 1], inner: pts.slice(1, -1) };
        };
        const cl = cross([...left].reverse()), cr = cross(right);
        const top = [cl.p, ...cl.inner.reverse(), Pk, ...cr.inner, cr.p];
        const zig = [], m = rng.int(4, 6);
        const ridgeT = 0.3, rx = Pk[0] + (B[0] - Pk[0]) * ((sY + hv * ridgeT - Pk[1]) / (B[1] - Pk[1]));
        for (let q = 1; q <= m; q++) {
          const x = cr.p[0] + (cl.p[0] - cr.p[0]) * (q / (m + 1));
          zig.push([x, sY + (q % 2 ? rng.range(0.06, 0.22) : rng.range(-0.04, 0.03)) * hv]);
        }
        zig.push([rx, sY + hv * ridgeT]);
        zig.sort((a, b) => b[0] - a[0]);
        snow = [...top, ...zig];
      }
      peaks.push({ fL, fR, wedgeL, wedgeR, snow, ridge: [Pk, B, G] });
    }
    for (const ox of [-TW, 0, TW]) {
      for (const pk of peaks) {
        poly(P.faceL, pk.fL, ox);
        poly(P.faceR, pk.fR, ox);
        poly(P.dark, pk.wedgeL, ox);
        poly(P.light, pk.wedgeR, ox);
        if (pk.snow) poly(P.snow, pk.snow, ox);
        P.ridge.moveTo(pk.ridge[0][0] + ox, pk.ridge[0][1]);
        P.ridge.lineTo(pk.ridge[1][0] + ox, pk.ridge[1][1]);
        P.ridge.lineTo(pk.ridge[2][0] + ox, pk.ridge[2][1]);
      }
    }
    P.sil.moveTo(-TW, gy);
    for (const ox of [-TW, 0, TW]) for (const p of sil) P.sil.lineTo(p[0] + ox, p[1]);
    P.sil.lineTo(2 * TW, sil[0][1]);
    P.sil.lineTo(2 * TW, gy);
    P.sil.closePath();
    P.top.moveTo(-TW, sil[0][1]);
    for (const ox of [-TW, 0, TW]) for (const p of sil) P.top.lineTo(p[0] + ox, p[1]);
    P.top.lineTo(2 * TW, sil[0][1]);
    L.P = P;
    L.oy = Math.floor(minY - 4);
    L.maxY = maxY;
    return L;
  }

  /* long, gentle hills: very low-frequency periodic noise + pines scattered in natural clusters */
  function buildHill(def, idx, rng, nz) {
    const P0 = Math.max(1, Math.round(TW / def.feat)), row = idx * 17.3 + 5;
    const f = (x) => {
      const u = x / TW;
      let s = 0, a = 1, n = 0, p = P0;
      for (let o = 0; o < 3; o++) { s += a * nz.n2p(u * p, row + o * 3.7, p, 256); n += a; a *= 0.3; p *= 2; }
      return clamp(0.5 + (s / n) * 0.95, 0, 1);
    };
    const step = 4, NS = Math.ceil(TW / step);
    const prof = new Float32Array(NS + 1);
    for (let i = 0; i <= NS; i++) prof[i] = def.base - (def.base - def.top) * f((i * step) % TW);
    prof[NS] = prof[0];
    const yAt = (x) => {
      const u = ((((x % TW) + TW) % TW) / step), i = Math.floor(u), t = u - i;
      return prof[i] + (prof[Math.min(i + 1, NS)] - prof[i]) * t;
    };
    const NB = 6;
    const P = { sil: new Path2D(), top: new Path2D(), crestL: [], crestR: [], trees: new Path2D() };
    for (let b = 0; b < NB; b++) { P.crestL.push(new Path2D()); P.crestR.push(new Path2D()); }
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
    // crest strokes split by which way the slope faces
    for (let x = -TW; x < 2 * TW; x += step) {
      const sl = (yAt(x + 14) - yAt(x - 14)) / 28; // <0: rising to the right → faces left
      for (const [arr, fac] of [[P.crestL, -sl], [P.crestR, sl]]) {
        const b = Math.round(smooth(0.0, 0.3, fac) * NB) - 1;
        if (b < 0) continue;
        arr[b].moveTo(x, yAt(x));
        arr[b].lineTo(x + step, yAt(x + step));
      }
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

  /* crisp, flat-bottomed illustration clouds: chains of round bumps (one or two tiers) */
  function buildClouds(def, rng) {
    const list = [];
    const n = Math.max(2, Math.round((TW / def.every) * rng.range(0.75, 1.05)));
    for (let i = 0; i < n; i++) {
      const cw = rng.range(def.w[0], def.w[1]), ch = rng.range(def.h[0], def.h[1]);
      const cx = rng() * TW, baseY = rng.range(def.y0 + ch * 1.1, def.y1 - 4);
      const bumps = [];
      const nb = Math.max(3, Math.round(cw / (ch * 0.42)));
      for (let b = 0; b <= nb; b++) {
        const t = (b / nb) * 2 - 1, dome = Math.sqrt(Math.max(0, 1 - t * t * 0.92));
        const r = ch * (0.26 + 0.36 * dome) * rng.range(0.82, 1.15);
        bumps.push([cx + (t * cw) / 2, baseY - r * rng.range(0.25, 0.5) - dome * ch * 0.18, r]);
      }
      const nt = rng.int(1, 3);
      for (let b = 0; b < nt; b++) {
        const r = ch * rng.range(0.42, 0.62);
        bumps.push([cx + rng.range(-0.28, 0.28) * cw, baseY - ch * rng.range(0.42, 0.6), r]);
      }
      let top = 1e9;
      for (const [, y, r] of bumps) top = Math.min(top, y - r);
      for (const ox of [-TW, 0, TW]) {
        const path = new Path2D();
        for (const [x, y, r] of bumps) { path.moveTo(x + ox + r, y); path.arc(x + ox, y, r, 0, 6.2832); }
        list.push({ path, baseY, top, x0: cx + ox - cw / 2 - ch, x1: cx + ox + cw / 2 + ch });
      }
    }
    let minY = 1e9, maxY = 0;
    for (const c of list) { minY = Math.min(minY, c.top); maxY = Math.max(maxY, c.baseY); }
    const L = { kind: 'cloud', depth: def.depth, drift: def.drift, list, oy: Math.floor(minY - 3), ver: -99 };
    L.h = Math.ceil(maxY + 3 - L.oy);
    L.tint = Lab.canvas(Math.ceil(TW * k), Math.ceil(L.h * k));
    return L;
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

  /* ---------- retint: vector fills into the layer's single canvas ---------- */
  function retint(L, p) {
    const c = L.tint.getContext('2d'), w = L.tint.width, h = L.tint.height;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.clearRect(0, 0, w, h);
    c.setTransform(k, 0, 0, k, 0, -L.oy * k);
    L.ver = sig();
    if (L.kind === 'cloud') return retintClouds(L, c, p);
    const f = L.fog, P = L.P;
    const aR = smooth(0.25, 0.75, p.lx) * p.light, aL = (1 - smooth(0.25, 0.75, p.lx)) * p.light;
    const baseC = css(mix3(p.shadow, p.fog, Math.pow(f, 0.8)));
    c.fillStyle = baseC;
    c.fill(P.sil);
    if (L.kind === 'mtn') {
      const litC = css(mix3(mix3(p.shadow, p.lit, 0.62), p.fog, f * 0.78));
      c.save();
      c.clip(P.sil);
      if (aL > 0.01) { c.globalAlpha = aL; c.fillStyle = litC; c.fill(P.faceL); }
      if (aR > 0.01) { c.globalAlpha = aR; c.fillStyle = litC; c.fill(P.faceR); }
      // paper-cut facets
      c.globalAlpha = 0.09;
      c.fillStyle = css(p.shadow);
      c.fill(P.dark);
      c.globalAlpha = 0.07 * (0.5 + p.light);
      c.fillStyle = css(p.lit);
      c.fill(P.light);
      // snow caps: shaded everywhere, lit on the face that sees the light
      c.globalAlpha = 1;
      c.fillStyle = css(mix3(mix3(p.shadow, [236, 240, 248], 0.42), p.fog, f * 0.7));
      c.fill(P.snow);
      const snowLit = css(mix3(mix3(p.lit, [255, 255, 255], 0.55), p.fog, f * 0.55));
      for (const [face, a] of [[P.faceL, aL], [P.faceR, aR]]) {
        if (a < 0.01) continue;
        c.save();
        c.clip(face);
        c.globalAlpha = Math.min(1, a * 1.15);
        c.fillStyle = snowLit;
        c.fill(P.snow);
        c.restore();
      }
      // fine ridge crease
      c.globalAlpha = 0.18 * p.light;
      c.strokeStyle = css(p.shadow);
      c.lineWidth = 1;
      c.stroke(P.ridge);
      c.restore();
    } else {
      // soft crest light on the side facing the light
      const litC = css(mix3(p.lit, p.fog, f * 0.8));
      c.save();
      c.clip(P.sil);
      c.lineJoin = c.lineCap = 'round';
      c.strokeStyle = litC;
      for (const [lw, al] of [[70, 0.06], [26, 0.08]]) {
        c.globalAlpha = al * (0.4 + p.light);
        c.lineWidth = lw;
        c.stroke(P.top);
      }
      for (const [paths, a] of [[P.crestL, aL], [P.crestR, aR]]) {
        if (a < 0.01) continue;
        paths.forEach((path, b) => {
          const q = (b + 1) / paths.length;
          for (const [lw, al] of [[80, 0.1], [34, 0.14], [12, 0.18]]) {
            c.globalAlpha = a * al * q;
            c.lineWidth = lw;
            c.stroke(path);
          }
        });
      }
      c.lineCap = 'butt';
      c.restore();
      c.globalAlpha = 1;
      c.fillStyle = css(mix3(p.tree, p.fog, f * 0.95));
      c.fill(P.trees);
    }
    // rim light along the silhouette
    c.globalAlpha = (0.35 + 0.5 * p.light) * (L.kind === 'mtn' ? 0.8 : 0.6);
    c.strokeStyle = css(mix3(p.rim, p.fog, f * 0.7));
    c.lineWidth = 1.1;
    c.stroke(P.top);
    c.globalAlpha = 1;
    // aerial perspective toward the base
    const d = L.def;
    const y0 = d.top + (d.base - d.top) * 0.45, y1 = d.base + (H - d.base) * 0.4;
    const g = c.createLinearGradient(0, y0, 0, Math.max(y0 + 1, y1));
    g.addColorStop(0, css(p.fog, 0));
    g.addColorStop(1, css(p.fog, 0.2 + 0.65 * f));
    c.globalCompositeOperation = 'source-atop';
    c.fillStyle = g;
    c.fillRect(-TW, L.oy, 3 * TW, L.h);
    c.globalCompositeOperation = 'source-over';
  }
  function retintClouds(L, c, p) {
    const rimC = css(mix3(p.cloud, p.rim, 0.35 + 0.6 * p.light));
    const topC = css(p.cloud), botC = css(mix3(p.cloud, p.cloudSh, 0.75));
    const d = 1.6;
    for (const cl of L.list) {
      if (cl.x1 < 0 || cl.x0 > TW) continue;
      c.save();
      c.beginPath();
      c.rect(cl.x0, cl.top - 2, cl.x1 - cl.x0, cl.baseY - cl.top + 2);
      c.clip();
      c.clip(cl.path);
      c.fillStyle = rimC;
      c.fill(cl.path);
      const g = c.createLinearGradient(0, cl.top, 0, cl.baseY);
      g.addColorStop(0, topC);
      g.addColorStop(0.55, css(mix3(p.cloud, p.cloudSh, 0.3)));
      g.addColorStop(1, botC);
      c.translate(0, d);
      c.fillStyle = g;
      c.fill(cl.path);
      c.translate(0, -d);
      if (p.low > 0.02) {
        // backlit underside when the sun is low
        const gb = c.createLinearGradient(0, cl.baseY - 7, 0, cl.baseY);
        gb.addColorStop(0, css(p.rim, 0));
        gb.addColorStop(1, css(p.rim, 0.75 * p.low));
        c.fillStyle = gb;
        c.fillRect(cl.x0, cl.baseY - 7, cl.x1 - cl.x0, 7);
      }
      c.restore();
    }
  }

  /* ---------- birds ---------- */
  function spawnFlock() {
    const dir = Math.random() < 0.5 ? 1 : -1, n = 5 + Math.floor(Math.random() * 10);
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
    if (nextFlock <= 0) { spawnFlock(); nextFlock = 8 + Math.random() * 12; }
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

  /* ---------- weather effects ---------- */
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
  function drawRain(dt, p, z0, z1) {
    if (wRain < 0.01) return;
    const col = mix3(p.fog, [222, 230, 240], 0.55), wind = 0.22;
    const buckets = [[0, 0.4, 0.7, 0.22], [0.4, 0.7, 1, 0.3], [0.7, 1.01, 1.4, 0.42]];
    for (const [a, b, lw, al] of buckets) {
      if (b <= z0 || a >= z1) continue;
      ctx.strokeStyle = css(col, al * wRain);
      ctx.lineWidth = lw;
      ctx.beginPath();
      for (const d of drops) {
        if (d.z < a || d.z >= b) continue;
        const len = 8 + 22 * d.z;
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x - len * wind, d.y - len);
      }
      ctx.stroke();
    }
  }
  function stepRain(dt) {
    for (const d of drops) {
      const v = 700 + 900 * d.z;
      d.y += v * dt;
      d.x += v * 0.22 * dt - camX * 0;
      if (d.y > H + 30) { d.y = -Math.random() * 60; d.x = Math.random() * W * 1.3 - W * 0.15; }
      if (d.x > W + 40) d.x -= W * 1.3;
    }
  }

  /* ---------- frame ---------- */
  function frame(t, dt) {
    if (st.auto) todTarget += dt / 22;
    const dd = todTarget - tod;
    tod += Math.sign(dd) * Math.min(Math.abs(dd), dt * (st.auto ? 1 : 0.55));
    const ocT = OVERCAST[st.weather], fw = Math.min(1, dt * 1.4);
    oc += (ocT - oc) * fw;
    if (Math.abs(ocT - oc) < 0.002) oc = ocT;
    wSnow += ((st.weather === 'snow' ? 1 : 0) - wSnow) * fw;
    wRain += ((st.weather === 'rain' || st.weather === 'storm' ? (st.weather === 'storm' ? 1 : 0.8) : 0) - wRain) * fw;
    wStorm += ((st.weather === 'storm' ? 1 : 0) - wStorm) * fw;
    pal = palette(tod, oc);
    camX += SPEEDS[st.speed] * dt;
    // round-robin retint, ≤3 layers and ~3 ms per frame, only layers whose palette moved
    const s = sig();
    let done = 0;
    const t0 = performance.now();
    for (let n = 0; n < order.length && done < 3 && (done === 0 || performance.now() - t0 < 3); n++) {
      const L = order[(rr + n) % order.length];
      if (Math.abs(L.ver - s) > 0.005) {
        retint(L, pal);
        done++;
        rr = (order.indexOf(L) + 1) % order.length;
      }
    }
    // storm timing
    if (wStorm > 0.05) {
      storm.t += dt;
      storm.next -= dt;
      if (storm.next <= 0) {
        storm.t = 0;
        storm.next = 2.5 + Math.random() * 5.5;
        storm.x = W * (0.1 + Math.random() * 0.8);
        storm.y = H * (0.06 + Math.random() * 0.12);
        storm.bolt = Math.random() < 0.65 ? genBolt(storm.x, storm.y, H * (0.46 + Math.random() * 0.08)) : null;
      }
    } else storm.t = 9;
    const env = stormEnv();
    const p = pal;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    const sky = ctx.createLinearGradient(0, 0, 0, H * 0.7);
    sky.addColorStop(0, css(p.top));
    sky.addColorStop(0.55, css(p.mid));
    sky.addColorStop(1, css(p.hor));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);
    if (p.stars > 0.01) {
      ctx.globalAlpha = p.stars;
      ctx.drawImage(stars, 0, 0, W, H * 0.8);
      for (const [x, y, sz, ph, sp] of twinkle) {
        ctx.globalAlpha = p.stars * (0.3 + 0.7 * (0.5 + 0.5 * Math.sin(t * sp + ph)));
        ctx.drawImage(flake, x - sz, y - sz, sz * 2, sz * 2);
      }
      ctx.globalAlpha = 1;
    }
    if (p.sunA > 0.01) {
      const sx = p.sunPos[0] * W, sy = p.sunPos[1] * H, R = Math.min(W, H) * 0.035;
      const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, H * 0.5);
      g.addColorStop(0, css(p.sun, 0.55 * p.sunA));
      g.addColorStop(0.12, css(p.sun, 0.2 * p.sunA));
      g.addColorStop(1, css(p.sun, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = css(mix3(p.sun, [255, 255, 255], 0.5), p.sunA);
      ctx.beginPath();
      ctx.arc(sx, sy, R, 0, 6.2832);
      ctx.fill();
    }
    if (p.moonA > 0.01) {
      const mx = p.moonPos[0] * W, my = p.moonPos[1] * H, R = Math.min(W, H) * 0.04;
      const g = ctx.createRadialGradient(mx, my, R * 0.8, mx, my, R * 6);
      g.addColorStop(0, `rgba(200,215,255,${0.22 * p.moonA})`);
      g.addColorStop(1, 'rgba(200,215,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(mx - R * 6, my - R * 6, R * 12, R * 12);
      ctx.globalAlpha = p.moonA;
      ctx.drawImage(moonSpr, mx - R, my - R, R * 2, R * 2);
      ctx.globalAlpha = 1;
    }
    if (env > 0.01) {
      // flash inside the distant cloud deck
      ctx.globalCompositeOperation = 'screen';
      const g = ctx.createRadialGradient(storm.x, storm.y, 0, storm.x, storm.y, W * 0.6);
      g.addColorStop(0, `rgba(205,214,240,${0.6 * env})`);
      g.addColorStop(1, 'rgba(205,214,240,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
    }
    for (const L of order) {
      let off = camX * L.depth + (L.drift ? t * L.drift : 0);
      off = ((off % TW) + TW) % TW;
      const x0 = -off;
      ctx.drawImage(L.tint, x0, L.oy, TW, L.h);
      if (x0 + TW < W) ctx.drawImage(L.tint, x0 + TW, L.oy, TW, L.h);
      if (L.kind === 'cloud' && env > 0.01) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = env * 0.55;
        ctx.drawImage(L.tint, x0, L.oy, TW, L.h);
        if (x0 + TW < W) ctx.drawImage(L.tint, x0 + TW, L.oy, TW, L.h);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
      }
      if (L === layers[0]) drawBolt(env);
      if (L === layers[1]) drawBirds(t, dt, p);
      if (L === layers[2]) drawRain(dt, p, 0, 0.4);
      if (L === layers[4]) drawFlakes(t, p, 0, 0.55);
    }
    stepRain(dt);
    drawFlakes(t, p, 0.55, 1.01);
    drawRain(dt, p, 0.4, 1.01);
    if (p.bloom > 0.01 && p.sunA > 0.01) {
      const sx = p.sunPos[0] * W, sy = p.sunPos[1] * H;
      ctx.globalCompositeOperation = 'screen';
      const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, Math.max(W, H) * 0.7);
      g.addColorStop(0, css(p.sun, 0.45 * p.bloom * p.sunA));
      g.addColorStop(0.4, css(p.sun, 0.12 * p.bloom * p.sunA));
      g.addColorStop(1, css(p.sun, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
    }
    if (env > 0.01) {
      ctx.fillStyle = `rgba(225,232,255,${0.09 * env})`;
      ctx.fillRect(0, 0, W, H);
    }
    if (!vign) {
      vign = Lab.canvas(256, 256);
      const v = vign.getContext('2d'), g = v.createRadialGradient(128, 128, 60, 128, 128, 182);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,0.32)');
      v.fillStyle = g;
      v.fillRect(0, 0, 256, 256);
    }
    ctx.drawImage(vign, 0, 0, W, H);
  }

  function drawFlakes(t, p, z0, z1) {
    if (wSnow < 0.01) return;
    for (const q of flakes) {
      if (q.z < z0 || q.z >= z1) continue;
      const s = 1 + q.z * 3.2;
      const x = (((q.x - camX * q.z * 0.9 + Math.sin(t * 0.7 + q.ph) * 12) % W) + W) % W;
      const y = ((q.y + t * (10 + 28 * q.z)) % (H + 20)) - 10;
      ctx.globalAlpha = (0.25 + 0.55 * q.z) * wSnow;
      ctx.drawImage(flake, x - s, y - s, s * 2, s * 2);
    }
    ctx.globalAlpha = 1;
  }
})();
