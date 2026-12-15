/* GRAPHICS LAB — shared utilities (PRNG, noise, paper, contours, pathfinding, GL helpers) */
(function () {
  'use strict';
  const Lab = (window.Lab = {});
  Lab.scenes = [];
  Lab.register = (s) => Lab.scenes.push(s);
  Lab.dpr = () => Math.min(window.devicePixelRatio || 1, 2);
  Lab.newSeed = () => (Math.random() * 0xffffffff) >>> 0;

  /* ---------- math ---------- */
  const clamp = (Lab.clamp = (v, a, b) => (v < a ? a : v > b ? b : v));
  Lab.lerp = (a, b, t) => a + (b - a) * t;
  Lab.smooth = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  Lab.mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  Lab.css = (c, a) =>
    a === undefined
      ? `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`
      : `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  Lab.hash2 = (x, y) => {
    let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };

  /* ---------- PRNG ---------- */
  function mulberry32(a) {
    const f = function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    // read (and with an argument restore) the generator state — the sequence itself is unchanged (MapSim V3.4.2c cache)
    f.state = function (s) { if (s !== undefined) a = s; return a; };
    return f;
  }
  Lab.RNG = function (seed) {
    const r = mulberry32(seed >>> 0);
    r.range = (a, b) => a + (b - a) * r();
    r.int = (a, b) => a + Math.floor((b - a + 1) * r());
    r.pick = (arr) => arr[Math.floor(r() * arr.length)];
    r.chance = (p) => r() < p;
    r.gauss = () => {
      let u = 0;
      while (!u) u = r();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.283185307 * r());
    };
    return r;
  };

  /* ---------- Perlin gradient noise (with optional periodicity) ---------- */
  Lab.Noise = function (seed) {
    const r = mulberry32((seed >>> 0) ^ 0x5bd1e995);
    const perm = new Uint8Array(256);
    for (let i = 0; i < 256; i++) perm[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      const t = perm[i];
      perm[i] = perm[j];
      perm[j] = t;
    }
    const p = new Uint8Array(512);
    for (let i = 0; i < 512; i++) p[i] = perm[i & 255];
    const gx = new Float32Array(256), gy = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const a = r() * Math.PI * 2;
      gx[i] = Math.cos(a);
      gy[i] = Math.sin(a);
    }
    const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
    function grad4(aa, ba, ab, bb, x, y) {
      const u = fade(x), v = fade(y);
      const g00 = gx[aa] * x + gy[aa] * y;
      const g10 = gx[ba] * (x - 1) + gy[ba] * y;
      const g01 = gx[ab] * x + gy[ab] * (y - 1);
      const g11 = gx[bb] * (x - 1) + gy[bb] * (y - 1);
      const x1 = g00 + u * (g10 - g00), x2 = g01 + u * (g11 - g01);
      return (x1 + v * (x2 - x1)) * 1.414;
    }
    function n2(x, y) {
      const xf = Math.floor(x), yf = Math.floor(y);
      const X = xf & 255, Y = yf & 255;
      const a = p[X] + Y, b = p[X + 1] + Y;
      return grad4(p[a], p[b], p[a + 1], p[b + 1], x - xf, y - yf);
    }
    // periodic in x with period px, in y with period py (lattice units, <=256)
    function n2p(x, y, px, py) {
      const xf = Math.floor(x), yf = Math.floor(y);
      const X0 = ((xf % px) + px) % px, X1 = (X0 + 1) % px;
      const Y0 = ((yf % py) + py) % py, Y1 = (Y0 + 1) % py;
      return grad4(p[p[X0] + Y0], p[p[X1] + Y0], p[p[X0] + Y1], p[p[X1] + Y1], x - xf, y - yf);
    }
    function fbm(x, y, oct = 5, lac = 2, gain = 0.5) {
      let s = 0, a = 1, f = 1, n = 0;
      for (let i = 0; i < oct; i++) {
        s += a * n2(x * f + i * 31.7, y * f + i * 17.3);
        n += a;
        a *= gain;
        f *= lac;
      }
      return s / n;
    }
    function fbmp(x, y, px, py, oct = 4, gain = 0.5) {
      let s = 0, a = 1, n = 0, f = 1;
      for (let i = 0; i < oct; i++) {
        if (px * f > 256 || py * f > 256) break;
        s += a * n2p(x * f, y * f, px * f, py * f);
        n += a;
        a *= gain;
        f *= 2;
      }
      return s / n;
    }
    function ridged(x, y, oct = 5) {
      let s = 0, a = 1, f = 1, n = 0, w = 1;
      for (let i = 0; i < oct; i++) {
        let v = 1 - Math.abs(n2(x * f + i * 11.1, y * f - i * 7.7));
        v *= v;
        v *= w;
        w = clamp(v * 1.6, 0, 1);
        s += a * v;
        n += a;
        a *= 0.5;
        f *= 2.03;
      }
      return s / n;
    }
    return { n2, n2p, fbm, fbmp, ridged };
  };

  /* ---------- canvases ---------- */
  Lab.canvas = function (w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  };

  /* Procedural paper: parchment / washi / map — layered mottling, fibers, grain, stains */
  Lab.paper = function (w, h, seed, kind, scale) {
    scale = scale || 1;
    const rng = Lab.RNG(seed ^ 0x9e3779b9);
    const nz = Lab.Noise(seed + 77);
    const cv = Lab.canvas(w, h), c = cv.getContext('2d');
    w = cv.width;
    h = cv.height;
    const P =
      kind === 'washi'
        ? { base: [246, 242, 231], tint: [196, 182, 150], vig: 0.08, mot: 0.45 }
        : kind === 'map'
        ? { base: [238, 223, 186], tint: [150, 108, 60], vig: 0.55, mot: 1 }
        : { base: [236, 219, 182], tint: [150, 110, 62], vig: 0.48, mot: 1 };
    // low-res mottling (cheap), upscaled with smoothing
    const lw = Math.max(48, Math.ceil(w / 5)), lh = Math.max(48, Math.ceil(h / 5));
    const lc = Lab.canvas(lw, lh), lx = lc.getContext('2d');
    const img = lx.createImageData(lw, lh), d = img.data;
    const f = 1 / (Math.max(lw, lh) * 0.22);
    for (let y = 0; y < lh; y++) {
      for (let x = 0; x < lw; x++) {
        const u = x * f, v = y * f;
        const m = nz.fbm(u, v, 5);
        const m2 = nz.fbm(u * 3.3 + 7, v * 3.3 + 3, 3);
        const dx = x / lw - 0.5, dy = y / lh - 0.5;
        const vg = Math.pow(Math.min(1, Math.sqrt(dx * dx + dy * dy) * 1.42), 2.4);
        const a = clamp(0.16 + (m * 0.42 + m2 * 0.18) * P.mot + vg * P.vig, 0, 1) * 0.6;
        const i = (y * lw + x) * 4;
        d[i] = P.base[0] + (P.tint[0] - P.base[0]) * a;
        d[i + 1] = P.base[1] + (P.tint[1] - P.base[1]) * a;
        d[i + 2] = P.base[2] + (P.tint[2] - P.base[2]) * a;
        d[i + 3] = 255;
      }
    }
    lx.putImageData(img, 0, 0);
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    c.drawImage(lc, 0, 0, w, h);

    // fibers: batched into a few paths
    const washi = kind === 'washi';
    const nF = Math.floor((w * h) / (washi ? 520 : 2200) / (scale * scale));
    const batches = washi
      ? [['rgba(120,100,70,0.07)', 0.5], ['rgba(255,255,250,0.35)', 0.8], ['rgba(140,120,90,0.11)', 0.35], ['rgba(90,70,50,0.05)', 1.1]]
      : [['rgba(110,80,45,0.07)', 0.5], ['rgba(255,245,220,0.18)', 0.6], ['rgba(90,60,35,0.1)', 0.35]];
    for (const [col, lw0] of batches) {
      c.beginPath();
      const n = nF / batches.length;
      for (let i = 0; i < n; i++) {
        const x = rng() * w, y = rng() * h;
        const len = (washi ? rng.range(6, 46) : rng.range(2, 12)) * scale;
        const a = washi ? rng() * Math.PI * 2 : rng.range(-0.6, 0.6) + (rng.chance(0.5) ? 0 : Math.PI / 2);
        const bx = Math.cos(a) * len, by = Math.sin(a) * len;
        const ca = a + rng.range(-0.8, 0.8);
        c.moveTo(x, y);
        c.quadraticCurveTo(x + Math.cos(ca) * len * 0.5, y + Math.sin(ca) * len * 0.5, x + bx, y + by);
      }
      c.strokeStyle = col;
      c.lineWidth = lw0 * scale;
      c.stroke();
    }
    if (washi) {
      // dark inclusions (bark flecks)
      c.fillStyle = 'rgba(80,60,40,0.25)';
      for (let i = 0; i < (w * h) / (60000 * scale * scale); i++) {
        c.beginPath();
        c.ellipse(rng() * w, rng() * h, rng.range(0.3, 1.4) * scale, rng.range(0.2, 0.6) * scale, rng() * 3, 0, 6.3);
        c.fill();
      }
    }
    // grain
    const g = Lab.canvas(128, 128), gc = g.getContext('2d'), gi = gc.createImageData(128, 128);
    for (let i = 0; i < gi.data.length; i += 4) {
      const v = 205 + rng() * 50;
      gi.data[i] = gi.data[i + 1] = gi.data[i + 2] = v;
      gi.data[i + 3] = 255;
    }
    gc.putImageData(gi, 0, 0);
    c.save();
    c.globalCompositeOperation = 'multiply';
    c.globalAlpha = washi ? 0.16 : 0.28;
    c.fillStyle = c.createPattern(g, 'repeat');
    c.fillRect(0, 0, w, h);
    c.restore();
    // stains (coffee-ring style)
    if (!washi) {
      c.save();
      c.globalCompositeOperation = 'multiply';
      const ns = rng.int(1, 3);
      for (let i = 0; i < ns; i++) {
        const x = rng() * w, y = rng() * h, r = rng.range(0.025, 0.07) * Math.max(w, h);
        const gr = c.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, 'rgba(170,120,60,0)');
        gr.addColorStop(0.7, 'rgba(170,120,60,0.03)');
        gr.addColorStop(0.94, 'rgba(140,90,40,0.09)');
        gr.addColorStop(1, 'rgba(140,90,40,0)');
        c.fillStyle = gr;
        c.fillRect(x - r, y - r, r * 2, r * 2);
      }
      // burnt edges
      const eg = c.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.55);
      eg.addColorStop(0, 'rgba(255,255,255,0)');
      eg.addColorStop(1, `rgba(120,80,40,${0.35 * P.vig})`);
      c.fillStyle = eg;
      c.fillRect(0, 0, w, h);
      c.restore();
    }
    return cv;
  };

  /* ---------- grid helpers ---------- */
  Lab.bilerp = function (g, w, h, x, y) {
    x = clamp(x, 0, w - 1.001);
    y = clamp(y, 0, h - 1.001);
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
    const a = g[i] + (g[i + 1] - g[i]) * fx;
    const b = g[i + w] + (g[i + w + 1] - g[i + w]) * fx;
    return a + (b - a) * fy;
  };

  /* Marching squares → linked polylines [[x,y,x,y,...], ...] (grid coords) */
  Lab.contours = function (g, w, h, level) {
    const segE = [], pos = new Map();
    const ep = (id, x, y) => {
      if (!pos.has(id)) pos.set(id, [x, y]);
      return id;
    };
    const T = (x, y) => {
      const a = g[y * w + x], b = g[y * w + x + 1];
      return ep((y * w + x) * 2, x + (level - a) / (b - a), y);
    };
    const Lf = (x, y) => {
      const a = g[y * w + x], b = g[(y + 1) * w + x];
      return ep((y * w + x) * 2 + 1, x, y + (level - a) / (b - a));
    };
    for (let y = 0; y < h - 1; y++) {
      for (let x = 0; x < w - 1; x++) {
        const tl = g[y * w + x] > level, tr = g[y * w + x + 1] > level;
        const br = g[(y + 1) * w + x + 1] > level, bl = g[(y + 1) * w + x] > level;
        const cs = (tl ? 8 : 0) | (tr ? 4 : 0) | (br ? 2 : 0) | (bl ? 1 : 0);
        if (cs === 0 || cs === 15) continue;
        const t = () => T(x, y), b = () => T(x, y + 1), l = () => Lf(x, y), r = () => Lf(x + 1, y);
        switch (cs) {
          case 1: case 14: segE.push(l(), b()); break;
          case 2: case 13: segE.push(b(), r()); break;
          case 3: case 12: segE.push(l(), r()); break;
          case 4: case 11: segE.push(t(), r()); break;
          case 6: case 9: segE.push(t(), b()); break;
          case 7: case 8: segE.push(l(), t()); break;
          case 5: segE.push(t(), r(), l(), b()); break;
          case 10: segE.push(l(), t(), b(), r()); break;
        }
      }
    }
    const ns = segE.length / 2;
    const adj = new Map();
    for (let i = 0; i < ns; i++) {
      for (const e of [segE[i * 2], segE[i * 2 + 1]]) {
        const a = adj.get(e);
        if (a) a.push(i);
        else adj.set(e, [i]);
      }
    }
    const used = new Uint8Array(ns), out = [];
    const walk = (start, seg) => {
      const chain = [];
      let cur = start;
      for (;;) {
        const list = adj.get(cur);
        let nx = -1;
        for (const j of list) if (!used[j]) { nx = j; break; }
        if (nx < 0) break;
        used[nx] = 1;
        cur = segE[nx * 2] === cur ? segE[nx * 2 + 1] : segE[nx * 2];
        chain.push(cur);
      }
      return chain;
    };
    for (let i = 0; i < ns; i++) {
      if (used[i]) continue;
      used[i] = 1;
      const a = segE[i * 2], b = segE[i * 2 + 1];
      const fw = walk(b), bw = walk(a);
      const ids = bw.reverse().concat([a, b], fw);
      const pts = [];
      for (const id of ids) {
        const q = pos.get(id);
        pts.push(q[0], q[1]);
      }
      out.push(pts);
    }
    return out;
  };

  /* Chamfer distance transform; src[i]=1 marks sources */
  Lab.distField = function (src, w, h) {
    const d = new Float32Array(w * h), INF = 1e9, D = 1.4142;
    for (let i = 0; i < w * h; i++) d[i] = src[i] ? 0 : INF;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        let v = d[i];
        if (v === 0) continue;
        if (x > 0) v = Math.min(v, d[i - 1] + 1);
        if (y > 0) {
          v = Math.min(v, d[i - w] + 1);
          if (x > 0) v = Math.min(v, d[i - w - 1] + D);
          if (x < w - 1) v = Math.min(v, d[i - w + 1] + D);
        }
        d[i] = v;
      }
    for (let y = h - 1; y >= 0; y--)
      for (let x = w - 1; x >= 0; x--) {
        const i = y * w + x;
        let v = d[i];
        if (v === 0) continue;
        if (x < w - 1) v = Math.min(v, d[i + 1] + 1);
        if (y < h - 1) {
          v = Math.min(v, d[i + w] + 1);
          if (x < w - 1) v = Math.min(v, d[i + w + 1] + D);
          if (x > 0) v = Math.min(v, d[i + w - 1] + D);
        }
        d[i] = v;
      }
    return d;
  };

  /* Binary min-heap keyed by float */
  Lab.Heap = function () {
    const k = [], v = [];
    return {
      get size() { return k.length; },
      push(key, val) {
        k.push(key); v.push(val);
        let i = k.length - 1;
        while (i > 0) {
          const p = (i - 1) >> 1;
          if (k[p] <= k[i]) break;
          [k[p], k[i]] = [k[i], k[p]];
          [v[p], v[i]] = [v[i], v[p]];
          i = p;
        }
      },
      pop() {
        const top = v[0];
        const lk = k.pop(), lv = v.pop();
        if (k.length) {
          k[0] = lk; v[0] = lv;
          let i = 0;
          for (;;) {
            const l = i * 2 + 1, r = l + 1;
            let m = i;
            if (l < k.length && k[l] < k[m]) m = l;
            if (r < k.length && k[r] < k[m]) m = r;
            if (m === i) break;
            [k[m], k[i]] = [k[i], k[m]];
            [v[m], v[i]] = [v[i], v[m]];
            i = m;
          }
        }
        return top;
      },
    };
  };

  /* A* on an 8-connected grid; cost(i) returns per-cell cost (Infinity = blocked) */
  Lab.astar = function (w, h, cost, start, goal) {
    const g = new Float32Array(w * h).fill(Infinity), from = new Int32Array(w * h).fill(-1);
    const closed = new Uint8Array(w * h), heap = Lab.Heap();
    const gx = goal % w, gy = (goal / w) | 0;
    const hf = (i) => {
      const dx = Math.abs((i % w) - gx), dy = Math.abs(((i / w) | 0) - gy);
      return Math.max(dx, dy) + 0.4142 * Math.min(dx, dy);
    };
    g[start] = 0;
    heap.push(hf(start), start);
    const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1];
    while (heap.size) {
      const i = heap.pop();
      if (i === goal) break;
      if (closed[i]) continue;
      closed[i] = 1;
      const x = i % w, y = (i / w) | 0;
      for (let k = 0; k < 8; k++) {
        const nx = x + DX[k], ny = y + DY[k];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (closed[j]) continue;
        const c = cost(j);
        if (c === Infinity) continue;
        const ng = g[i] + c * (k < 4 ? 1 : 1.4142);
        if (ng < g[j]) {
          g[j] = ng;
          from[j] = i;
          heap.push(ng + hf(j), j);
        }
      }
    }
    if (from[goal] < 0 && goal !== start) return null;
    const path = [];
    for (let c = goal; c >= 0; c = from[c]) path.push(c);
    return path.reverse();
  };

  /* Chaikin smoothing on [[x,y],...] */
  Lab.chaikin = function (pts, iters, closed) {
    for (let it = 0; it < iters; it++) {
      const out = [];
      const n = pts.length;
      if (!closed) out.push(pts[0]);
      for (let i = 0; i < (closed ? n : n - 1); i++) {
        const a = pts[i], b = pts[(i + 1) % n];
        out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
        out.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
      }
      if (!closed) out.push(pts[n - 1]);
      pts = out;
    }
    return pts;
  };

  /* ---------- WebGL helpers ---------- */
  Lab.GL = {
    program(gl, vs, fs) {
      const mk = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) + '\n' + src);
        return s;
      };
      const p = gl.createProgram();
      gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
      gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u = {};
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) {
        const info = gl.getActiveUniform(p, i);
        u[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, info.name);
      }
      return { p, u, a: (name) => gl.getAttribLocation(p, name) };
    },
    persp(fov, asp, n, f) {
      const t = 1 / Math.tan(fov / 2);
      return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, (2 * f * n) / (n - f), 0]);
    },
    lookAt(e, c, up) {
      let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2];
      let l = Math.hypot(zx, zy, zz);
      zx /= l; zy /= l; zz /= l;
      let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
      l = Math.hypot(xx, xy, xz);
      xx /= l; xy /= l; xz /= l;
      const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
      return new Float32Array([
        xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
        -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1,
      ]);
    },
    mul(a, b) {
      const o = new Float32Array(16);
      for (let i = 0; i < 4; i++)
        for (let j = 0; j < 4; j++) {
          let s = 0;
          for (let k = 0; k < 4; k++) s += a[i + k * 4] * b[k + j * 4];
          o[i + j * 4] = s;
        }
      return o;
    },
  };
})();
