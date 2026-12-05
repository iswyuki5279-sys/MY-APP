/* EXPERIMENT 4 — serene generative parallax landscape.
   Every mountain / hill / cloud layer is baked ONCE into offscreen canvases as colour-agnostic channels
   (silhouette mask, left-lit & right-lit highlight maps at half res, tree mask). The time-of-day palette is
   applied by "retinting" with GPU composite ops, round-robin (time-budgeted, only when the palette moved).
   A frame is: one sky gradient + ~20 drawImage blits + a few dozen particles. */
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
  const st = { tod: 'dusk', auto: true, speed: 'normal', particles: true };

  let cv, ctx, W = 0, H = 0, dpr = 1, k = 1, TW = 0;
  let layers = [], order = [], stars = null, twinkle = [], moonSpr = null, flake = null, vign = null;
  let tmpF = null, tmpH = null, parts = [];
  let camX = 0, tod = 2, todTarget = 2, rr = 0, pal = null, palVer = 0;
  let drag = null;

  const scene = {
    id: 'landscape', tab: '2D風景', name: 'ジェネラティブ・パララックス風景',
    desc: '山脈（リッジノイズ＋尾根の陰陽面）、層雲（逆光のリムライト）、針葉樹シルエット（枝葉の段を不規則生成）を各レイヤーのオフスクリーンCanvasに一度だけベイク。毎フレームは空のグラデーションとレイヤー転送（drawImage）、少数のパーティクルのみ。時間帯の色は合成演算でレイヤーを再着色し、色が動いたレイヤーだけを1フレーム数枚ずつ（3ms予算内で）更新します。ドラッグでスクロール。',
    controls: [
      { type: 'select', key: 'tod', label: '時間帯', value: 'dusk', options: [['dawn', '朝焼け'], ['day', '昼'], ['dusk', '夕暮れ'], ['night', '月夜']] },
      { type: 'toggle', key: 'auto', label: '時間帯を自動で遷移', value: true },
      { type: 'select', key: 'speed', label: 'スクロール', value: 'normal', options: [['stop', '停止'], ['slow', 'ゆっくり'], ['normal', '普通'], ['fast', '速い']] },
      { type: 'toggle', key: 'particles', label: '雪・塵のパーティクル', value: true },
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
    },
    frame(t, dt) { frame(t, dt); },
  };
  Lab.register(scene);

  /* ---------- palette ---------- */
  function palette(t) {
    const tt = ((t % 4) + 4) % 4;
    const i = Math.floor(tt), j = (i + 1) % 4, f = smooth(0.15, 0.85, tt - i);
    const a = KEYS[i], b = KEYS[j], o = {};
    for (const key in a) {
      const va = a[key], vb = b[key];
      o[key] = Array.isArray(va) ? va.map((v, n) => v + (vb[n] - v) * f) : va + (vb - va) * f;
    }
    // light-source side for face lighting
    const w = o.sunA + o.moonA + 1e-4;
    o.lx = (o.sunA * o.sunPos[0] + o.moonA * o.moonPos[0]) / w;
    return o;
  }

  /* ---------- build ---------- */
  function build(seed) {
    const rng = Lab.RNG(seed), nz = Lab.Noise(seed);
    TW = Math.ceil(Math.max(W, 1100));
    const defs = [
      { kind: 'mtn', depth: 0.05, top: H * 0.17, base: H * 0.56, feat: 460, fog: 0.74 },
      { kind: 'mtn', depth: 0.1, top: H * 0.3, base: H * 0.64, feat: 360, fog: 0.58 },
      { kind: 'mtn', depth: 0.19, top: H * 0.42, base: H * 0.72, feat: 290, fog: 0.42, trees: { size: H * 0.022, dens: 0.45 } },
      { kind: 'hill', depth: 0.33, top: H * 0.56, base: H * 0.8, feat: 330, fog: 0.28, trees: { size: H * 0.04, dens: 0.55 } },
      { kind: 'hill', depth: 0.56, top: H * 0.66, base: H * 0.9, feat: 420, fog: 0.15, trees: { size: H * 0.07, dens: 0.6 } },
      { kind: 'hill', depth: 1.0, top: H * 0.8, base: H * 1.02, feat: 560, fog: 0.03, trees: { size: H * 0.13, dens: 0.5 } },
    ];
    const cdefs = [
      { kind: 'cumulus', depth: 0.02, drift: 5, y0: H * 0.06, y1: H * 0.4, every: 330 },
      { kind: 'stratus', depth: 0.07, drift: 3, y0: H * 0.32, y1: H * 0.56, every: 260 },
      { kind: 'mist', depth: 0.26, drift: 2, y0: H * 0.56, y1: H * 0.76, every: 300 },
    ];
    layers = defs.map((d, i) => buildLayer(d, i, rng, nz));
    const cl = cdefs.map((d, i) => buildCloud(d, i, rng));
    order = [cl[0], layers[0], cl[1], layers[1], layers[2], cl[2], layers[3], layers[4], layers[5]];
    let mw = 0, mh = 0, hw = 0, hh = 0;
    for (const L of order) {
      mw = Math.max(mw, L.mask.width); mh = Math.max(mh, L.mask.height);
      if (L.hiL) { hw = Math.max(hw, L.hiL.width); hh = Math.max(hh, L.hiL.height); }
      if (L.rim) { hw = Math.max(hw, L.rim.width); hh = Math.max(hh, L.rim.height); }
    }
    tmpF = Lab.canvas(mw, mh);
    tmpH = Lab.canvas(hw, hh);
    buildSky(rng);
    parts = [];
    for (let i = 0; i < 170; i++) parts.push({ x: rng() * W, y: rng() * H, z: rng.range(0.15, 1), ph: rng() * 6.28 });
    pal = palette(tod);
    for (const L of order) retint(L, pal);
    palVer = tod;
  }

  function profileFn(def, nz, row) {
    const P = Math.max(1, Math.round(TW / def.feat));
    return (x) => {
      const u = x / TW;
      let s = 0, a = 1, n = 0, p = P;
      if (def.kind === 'mtn') {
        for (let o = 0; o < 7; o++) {
          if (p > 256) break;
          const v = nz.n2p(u * p, row + o * 3.7, p, 256);
          const r = o === 0 ? v * 0.5 + 0.5 : (1 - Math.abs(v)) ** 2;
          s += a * r; n += a; a *= o === 0 ? 0.6 : 0.48; p *= 2;
        }
        return Math.pow(clamp((s / n - 0.2) / 0.66, 0, 1), 1.3);
      }
      for (let o = 0; o < 5; o++) {
        if (p > 256) break;
        s += a * (nz.n2p(u * p, row + o * 3.7, p, 256) * 0.5 + 0.5); n += a; a *= 0.42; p *= 2;
      }
      return clamp((s / n - 0.18) / 0.62, 0, 1);
    };
  }

  function buildLayer(def, idx, rng, nz) {
    const f = profileFn(def, nz, idx * 17.3 + 5);
    const prof = new Float32Array(TW + 8);
    let minY = 1e9;
    for (let x = 0; x < prof.length; x++) {
      prof[x] = def.base - (def.base - def.top) * f(x % TW);
      minY = Math.min(minY, prof[x]);
    }
    const treeH = def.trees ? def.trees.size * 1.35 : 0;
    const oy = Math.floor(minY - treeH - 6), hh = Math.ceil(H - oy) + 2;
    const L = { kind: def.kind, depth: def.depth, fog: def.fog, oy, h: hh, def, ver: -99 };
    const pw = Math.ceil(TW * k), ph = Math.ceil(hh * k);
    L.mask = Lab.canvas(pw, ph);
    const m = L.mask.getContext('2d');
    m.fillStyle = '#fff';
    m.beginPath();
    m.moveTo(0, ph);
    for (let x = 0; x <= TW; x += 2) m.lineTo(x * k, (prof[x] - oy) * k);
    m.lineTo(pw, ph);
    m.closePath();
    m.fill();
    if (def.trees) {
      L.trees = Lab.canvas(pw, ph);
      const tc = L.trees.getContext('2d');
      const ts = def.trees.size, Pt = Math.max(1, Math.round(TW / 380));
      for (let x = rng() * 20; x < TW; x += ts * rng.range(0.16, 0.48)) {
        const d = smooth(0.4, 0.66, nz.n2p((x / TW) * Pt, idx * 9.1 + 50, Pt, 256) * 0.5 + 0.5) * def.trees.dens * 1.6;
        if (rng() > d) continue;
        const sz = ts * rng.range(0.55, 1.25);
        const y = Math.max(prof[Math.max(0, (x - sz * 0.03) | 0)], prof[(x + sz * 0.03) | 0]) + sz * 0.015;
        const bare = def.kind === 'hill' && rng.chance(0.08);
        const tseed = (rng() * 1e9) | 0;
        for (const ox of [0, -TW, TW]) {
          if (x + ox < -ts * 1.5 || x + ox > TW + ts * 1.5) continue;
          for (const c of [m, tc]) {
            const r = Lab.RNG(tseed);
            if (bare) bareTree(c, (x + ox) * k, (y - oy) * k, sz * k, r);
            else pine(c, (x + ox) * k, (y - oy) * k, sz * k, r);
          }
        }
      }
    }
    // half-res highlight channels (left-facing / right-facing)
    const dk = 0.5, DW = Math.ceil(TW * dk), DH = Math.ceil(hh * dk);
    const iL = new ImageData(DW, DH), iR = new ImageData(DW, DH);
    const span = def.base - def.top + 40;
    if (def.kind === 'mtn') {
      const peaks = [];
      const win = 26;
      for (let x = 0; x < TW; x++) {
        let pk = true;
        for (let d = 1; d <= win && pk; d++) {
          if (prof[(x + d) % TW] <= prof[x] || prof[(x - d + TW) % TW] < prof[x]) pk = false;
        }
        if (pk) {
          const p = { x, y: prof[x], dr: rng.range(-0.35, 0.35), s: rng.range(0.6, 1.15), sd: rng() * 100 };
          peaks.push(p, { ...p, x: x - TW }, { ...p, x: x + TW });
        }
      }
      peaks.sort((a, b) => a.x - b.x);
      const snowBase = (def.base - def.top) * 0.33;
      for (let dy = 0; dy < DH; dy++) {
        const y = dy / dk + oy;
        // per-row ridge x for each peak
        const rx = peaks.map((p) => (y < p.y ? p.x : p.x + (y - p.y) * p.dr + nz.n2(p.sd, y / 34) * Math.min((y - p.y) * 0.4, 30)));
        let lo = 0;
        for (let dx = 0; dx < DW; dx++) {
          const x = dx / dk;
          const top = prof[x | 0];
          if (y < top - 1 || y - top > span) continue;
          while (lo < peaks.length - 1 && peaks[lo].x < x - 420) lo++;
          let best = 1e9, bi = -1;
          for (let q = lo; q < peaks.length && peaks[q].x < x + 420; q++) {
            const cy = peaks[q].y + Math.abs(x - rx[q]) * peaks[q].s;
            if (cy < best) { best = cy; bi = q; }
          }
          let left = 0.5;
          let depthBelow = y - top;
          if (bi >= 0) {
            left = clamp(0.5 + (rx[bi] - x) / 3, 0, 1);
            depthBelow = y - peaks[bi].y;
          }
          const sl = snowBase * (0.6 + 0.8 * (nz.n2(x / 70, idx * 3.3) * 0.5 + 0.5));
          const snow = 1 - smooth(sl * 0.45, sl, depthBelow + nz.n2(x / 9, y / 22) * 10);
          const streak = 0.8 + 0.26 * (nz.n2(x / 7 + y / 30, y / 45) * 0.5 + 0.5);
          const fade = 1 - smooth(0.2, 0.95, (y - top) / span);
          const lit = (0.42 + 0.5 * snow) * streak * fade;
          const rim = 0;
          const shade = snow * 0.22 * fade;
          const o = (dy * DW + dx) * 4 + 3;
          iL.data[o] = clamp(left * lit + rim + shade * (1 - left), 0, 1) * 255;
          iR.data[o] = clamp((1 - left) * lit + rim + shade * left, 0, 1) * 255;
        }
      }
    } else {
      const sl = new Float32Array(TW + 8);
      for (let x = 0; x < TW; x++) {
        let a = 0;
        for (let q = -8; q <= 8; q += 2) a += prof[(x + q + 2 + TW) % TW] - prof[(x + q - 2 + TW) % TW];
        sl[x] = a / 36;
      }
      for (let dy = 0; dy < DH; dy++) {
        const y = dy / dk + oy;
        for (let dx = 0; dx < DW; dx++) {
          const x = dx / dk, xi = x | 0;
          const top = prof[xi];
          if (y < top - 1 || y - top > span) continue;
          const slope = sl[xi];
          const left = clamp(0.5 - slope * 1.6, 0, 1);
          const d = y - top;
          const tex = 0.82 + 0.25 * (nz.n2(x / 13, y / 7 + idx * 10) * 0.5 + 0.5);
          const lit = 0.7 * Math.exp(-d / (10 + idx * 3)) * tex;
          const amb = 0.12 * Math.exp(-d / 60) * tex;
          const rim = 0;
          const o = (dy * DW + dx) * 4 + 3;
          iL.data[o] = clamp(left * lit + rim + amb, 0, 1) * 255;
          iR.data[o] = clamp((1 - left) * lit + rim + amb, 0, 1) * 255;
        }
      }
    }
    for (const im of [iL, iR]) for (let i = 0; i < im.data.length; i += 4) im.data[i] = im.data[i + 1] = im.data[i + 2] = 255;
    L.hiL = Lab.canvas(DW, DH);
    L.hiL.getContext('2d').putImageData(iL, 0, 0);
    L.hiR = Lab.canvas(DW, DH);
    L.hiR.getContext('2d').putImageData(iR, 0, 0);
    L.rimF = Lab.canvas(pw, ph);
    const rc = L.rimF.getContext('2d');
    rc.drawImage(L.mask, 0, 0);
    rc.globalCompositeOperation = 'destination-out';
    rc.drawImage(L.mask, 0, Math.max(1.5, 1.8 * k));
    L.tint = Lab.canvas(pw, ph);
    return L;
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
    c.fillStyle = '#fff';
    c.beginPath();
    c.moveTo(x + lean, top);
    for (const p of R) c.lineTo(p[0], p[1]);
    c.lineTo(x + h * 0.022, y - h * 0.1);
    c.lineTo(x + h * 0.022, y);
    c.lineTo(x - h * 0.022, y);
    c.lineTo(x - h * 0.022, y - h * 0.1);
    for (let i = Lf.length - 1; i >= 0; i--) c.lineTo(Lf[i][0], Lf[i][1]);
    c.closePath();
    c.fill();
  }
  function bareTree(c, x, y, h, r) {
    c.strokeStyle = '#fff';
    c.lineCap = 'round';
    const br = (x0, y0, a, len, w, d) => {
      const x1 = x0 + Math.cos(a) * len, y1 = y0 + Math.sin(a) * len;
      c.lineWidth = w;
      c.beginPath();
      c.moveTo(x0, y0);
      c.lineTo(x1, y1);
      c.stroke();
      if (d > 0) {
        const n = r.int(2, 3);
        for (let i = 0; i < n; i++) br(x1, y1, a + r.range(-0.65, 0.65), len * r.range(0.6, 0.78), w * 0.66, d - 1);
      }
    };
    br(x, y + h * 0.03, -Math.PI / 2 + r.range(-0.1, 0.1), h * 0.34, h * 0.055, 5);
  }

  function buildCloud(def, idx, rng) {
    const cr = 0.5;
    const ch = def.y1 - def.y0;
    const CW = Math.ceil(TW * cr), CH = Math.ceil(ch * cr);
    const body = Lab.canvas(CW, CH), b = body.getContext('2d');
    const n = Math.max(2, Math.round((TW / def.every) * rng.range(0.7, 1.05)));
    for (let i = 0; i < n; i++) {
      const cum = def.kind === 'cumulus', mist = def.kind === 'mist';
      const cw = (cum ? rng.range(160, 420) : mist ? rng.range(380, 900) : rng.range(280, 650)) * cr;
      const chh = (cum ? rng.range(46, 110) : mist ? rng.range(26, 56) : rng.range(16, 38)) * cr;
      const sw = Math.ceil(cw * 1.4), sh = Math.ceil(chh * 2.2);
      const sc = Lab.canvas(sw, sh), s = sc.getContext('2d');
      const baseY = sh * 0.78;
      const np = cum ? rng.int(18, 34) : rng.int(20, 34);
      for (let p = 0; p < np; p++) {
        const t = clamp(rng.gauss() * 0.42, -1, 1), dome = Math.sqrt(1 - t * t);
        const r = (0.24 + 0.3 * dome * rng()) * chh * (cum ? 1 : 1.25);
        const px = sw / 2 + (t * cw) / 2, py = baseY - rng() * chh * 0.55 * dome - r * 0.25;
        s.save();
        s.translate(px, py);
        s.scale(cum ? 1 : rng.range(2.2, 3.6), 1);
        const g = s.createRadialGradient(0, 0, 0, 0, 0, r);
        const a = mist ? 0.32 : 0.85;
        g.addColorStop(0, `rgba(255,255,255,${a})`);
        g.addColorStop(0.55, `rgba(255,255,255,${a * 0.6})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        s.fillStyle = g;
        s.beginPath();
        s.arc(0, 0, r, 0, 6.2832);
        s.fill();
        s.restore();
      }
      if (!mist) {
        s.globalCompositeOperation = 'destination-out';
        const g = s.createLinearGradient(0, baseY - chh * 0.08, 0, baseY + chh * 0.25);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, 'rgba(0,0,0,1)');
        s.fillStyle = g;
        s.fillRect(0, baseY - chh * 0.08, sw, sh);
      }
      const cx = rng() * TW * cr, cy = (rng.range(0.25, 0.85) * ch) * cr;
      for (const ox of [0, -CW, CW]) b.drawImage(sc, cx + ox - sw / 2, cy - baseY);
    }
    const shift = (src, dy) => {
      const c = Lab.canvas(CW, CH), x = c.getContext('2d');
      x.drawImage(src, 0, 0);
      x.globalCompositeOperation = 'destination-out';
      x.drawImage(src, 0, dy);
      return c;
    };
    const L = { kind: 'cloud', mist: def.kind === 'mist', depth: def.depth, drift: def.drift, oy: def.y0, h: ch, ver: -99, cr };
    L.mask = body;
    L.rim = shift(body, 3);
    L.under = shift(body, -5);
    L.tint = Lab.canvas(CW, CH);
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

  /* ---------- retint: apply palette to colour-agnostic baked channels ---------- */
  function tinted(src, tmp, color) {
    const t = tmp.getContext('2d');
    t.globalCompositeOperation = 'source-over';
    t.globalAlpha = 1;
    t.clearRect(0, 0, src.width, src.height);
    t.drawImage(src, 0, 0);
    t.globalCompositeOperation = 'source-in';
    t.fillStyle = color;
    t.fillRect(0, 0, src.width, src.height);
    return tmp;
  }
  function retint(L, p) {
    const c = L.tint.getContext('2d'), w = L.tint.width, h = L.tint.height;
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.clearRect(0, 0, w, h);
    c.drawImage(L.mask, 0, 0);
    c.globalCompositeOperation = 'source-in';
    if (L.kind === 'cloud') {
      c.fillStyle = css(L.mist ? mix3(p.fog, p.cloud, 0.4) : p.cloud);
      c.fillRect(0, 0, w, h);
      c.globalCompositeOperation = 'source-atop';
      c.globalAlpha = L.mist ? 0.25 : 0.6;
      c.drawImage(tinted(L.under, tmpH, css(p.cloudSh)), 0, 0, w, h, 0, 0, w, h);
      if (!L.mist) {
        c.globalAlpha = 0.9 * p.light;
        c.drawImage(tinted(L.rim, tmpH, css(p.rim)), 0, 0, w, h, 0, 0, w, h);
      }
      c.globalAlpha = 1;
      L.ver = tod;
      return;
    }
    const f = L.fog;
    c.fillStyle = css(mix3(p.shadow, p.fog, Math.pow(f, 0.8)));
    c.fillRect(0, 0, w, h);
    c.globalCompositeOperation = 'source-atop';
    if (L.trees) c.drawImage(tinted(L.trees, tmpF, css(mix3(p.tree, p.fog, f * 0.95))), 0, 0, w, h, 0, 0, w, h);
    const litC = css(mix3(p.lit, p.fog, f * 0.8));
    const aR = smooth(0.25, 0.75, p.lx) * p.light, aL = (1 - smooth(0.25, 0.75, p.lx)) * p.light;
    const hw = L.hiL.width, hh = L.hiL.height;
    if (aL > 0.01) { c.globalAlpha = aL; c.drawImage(tinted(L.hiL, tmpH, litC), 0, 0, hw, hh, 0, 0, w, h); }
    if (aR > 0.01) { c.globalAlpha = aR; c.drawImage(tinted(L.hiR, tmpH, litC), 0, 0, hw, hh, 0, 0, w, h); }
    c.globalAlpha = 0.55 + 0.45 * p.light;
    c.drawImage(tinted(L.rimF, tmpF, css(mix3(p.rim, p.fog, f * 0.7))), 0, 0, w, h, 0, 0, w, h);
    c.globalAlpha = 1;
    const d = L.def;
    const y0 = (d.top + (d.base - d.top) * 0.5 - L.oy) * k, y1 = (d.base + (H - d.base) * 0.4 - L.oy) * k;
    const g = c.createLinearGradient(0, y0, 0, Math.max(y0 + 1, y1));
    const mist = 0.2 + 0.65 * f;
    g.addColorStop(0, css(p.fog, 0));
    g.addColorStop(1, css(p.fog, mist));
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    L.ver = tod;
  }

  /* ---------- frame ---------- */
  function frame(t, dt) {
    if (st.auto) todTarget += dt / 22;
    const dd = todTarget - tod;
    tod += Math.sign(dd) * Math.min(Math.abs(dd), dt * (st.auto ? 1 : 0.55));
    pal = palette(tod);
    camX += SPEEDS[st.speed] * dt;
    // round-robin retint (≤2 per frame) only when the palette moved
    let done = 0;
    const t0 = performance.now();
    for (let n = 0; n < order.length && done < 3 && (done === 0 || performance.now() - t0 < 3); n++) {
      const L = order[(rr + n) % order.length];
      if (Math.abs(L.ver - tod) > 0.005) {
        retint(L, pal);
        done++;
        rr = (order.indexOf(L) + 1) % order.length;
      }
    }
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
      for (const [x, y, s, ph, sp] of twinkle) {
        ctx.globalAlpha = p.stars * (0.3 + 0.7 * (0.5 + 0.5 * Math.sin(t * sp + ph)));
        ctx.drawImage(flake, x - s, y - s, s * 2, s * 2);
      }
      ctx.globalAlpha = 1;
    }
    // sun & moon (behind everything)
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
    // parallax layers
    for (const L of order) {
      let off = camX * L.depth + (L.drift ? t * L.drift : 0);
      off = ((off % TW) + TW) % TW;
      const x0 = -off;
      ctx.drawImage(L.tint, x0, L.oy, TW, L.h);
      if (x0 + TW < W) ctx.drawImage(L.tint, x0 + TW, L.oy, TW, L.h);
      if (L === layers[4] && st.particles) drawParticles(t, dt, p, 0, 0.55);
    }
    if (st.particles) drawParticles(t, dt, p, 0.55, 1.01);
    // bloom from the light source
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

  function drawParticles(t, dt, p, z0, z1) {
    const warm = Math.max(0, p.bloom - 0.3);
    for (const q of parts) {
      if (q.z < z0 || q.z >= z1) continue;
      const s = 1 + q.z * 3.2;
      const x = ((((q.x - camX * q.z * 0.9 + Math.sin(t * 0.7 + q.ph) * 12) % W) + W) % W);
      const y = ((q.y + t * (10 + 28 * q.z)) % (H + 20)) - 10;
      ctx.globalAlpha = (0.25 + 0.55 * q.z) * (warm > 0.1 ? 0.8 : 1);
      ctx.drawImage(flake, x - s, y - s, s * 2, s * 2);
    }
    ctx.globalAlpha = 1;
  }
})();
