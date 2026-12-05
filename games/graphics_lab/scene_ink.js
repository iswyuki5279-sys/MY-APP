/* EXPERIMENT 1 — hand-inked magic circle with procedural rune glyphs.
   Strokes are resampled polylines wobbled by noise, with nib-angle + pressure width, wet-edge
   shading, ink pools at starts/ends/corners/crossings and fiber wicking. Finished strokes are baked
   into per-ring offscreen canvases; only the stroke being drawn is rendered live. */
(function () {
  'use strict';
  const { smooth, clamp, css, mix3 } = Lab;
  const TAU = Math.PI * 2;
  const INKS = {
    sumi: { c: [20, 18, 24], glow: [110, 215, 255] },
    iron: { c: [66, 38, 20], glow: [255, 176, 84] },
    shu: { c: [186, 44, 26], glow: [255, 104, 56] },
    gunjo: { c: [26, 46, 136], glow: [126, 160, 255] },
  };
  const st = { ink: 'sumi', paper: 'parchment', glow: false, rotate: false, circle: true };

  let cv, ctx, W = 0, H = 0, dpr = 1, k = 1;
  let paperCv = null, R = 100, S = 0, cx = 0, cy = 0, sc = 1;
  let groups = [], strokes = [], rng, nz, seedNow = 0;
  let handCv = null, hctx = null, handG = null, hand = [], cur = null, handSeq = 1, lastMove = 0;
  let animT = 0, commitIdx = 0, finished = true, glowAmt = 0, frameN = 0, needDraw = true, glowDirty = false;

  const scene = {
    id: 'ink', tab: 'インク魔法陣', name: '手書きインクの魔法陣',
    desc: 'ストロークはノイズで揺らいだポリラインを筆圧・ペン角度で肉付けした多角形。始点・終点・角・交差部にインクだまり、縁が濃い乾き跡、紙繊維への滲みを描画。架空文字はストローク結合ルールから生成。描き終えた線はリングごとのオフスクリーンCanvasにベイクされ、描画中の1本だけを毎フレーム描きます。キャンバスをドラッグ／タッチすると同じインク質感で自由に描けます（速く引くと細く、ゆっくりだと太く、止めた所・急カーブ・始点終点にインクだまり）。',
    controls: [
      { type: 'button', label: '✎ ペンで描き直す', action: () => replay() },
      { type: 'button', label: '↶ 1画戻す', action: () => undoHand() },
      { type: 'button', label: '手描きをクリア', action: () => clearHand() },
      { type: 'toggle', key: 'circle', label: '自動生成の魔法陣を表示', value: true },
      { type: 'select', key: 'ink', label: 'インク', value: 'sumi', options: [['sumi', '墨'], ['iron', '没食子インク'], ['shu', '朱'], ['gunjo', '群青']] },
      { type: 'select', key: 'paper', label: '紙', value: 'parchment', options: [['parchment', '羊皮紙'], ['washi', '和紙']] },
      { type: 'toggle', key: 'glow', label: '微弱な発光', value: false },
      { type: 'toggle', key: 'rotate', label: 'リング回転', value: false },
    ],
    init(stage) {
      cv = document.createElement('canvas');
      ctx = cv.getContext('2d');
      cv.style.display = 'none';
      stage.appendChild(cv);
      initPointer();
    },
    show() { cv.style.display = 'block'; needDraw = true; },
    hide() { cv.style.display = 'none'; },
    layout() {
      const w = innerWidth, h = innerHeight, d = Lab.dpr();
      if (w === W && h === H && d === dpr) return false;
      W = w; H = h; dpr = k = d;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      return true;
    },
    build(seed, reason) {
      seedNow = seed;
      R = Math.min(W - 16, H - 150) * 0.44;
      cx = W / 2;
      cy = H / 2 + 20;
      sc = R / 300;
      paperCv = Lab.paper(cv.width, cv.height, seed, st.paper, dpr);
      rng = Lab.RNG(seed);
      nz = Lab.Noise(seed);
      design();
      S = Math.ceil(R * 2.34 * k);
      groups = [0, 1, 2].map((i) => {
        const g = { cv: Lab.canvas(S, S), ang: 0, spd: [0.035, -0.018, 0.06][i] };
        g.ctx = g.cv.getContext('2d');
        g.t1 = Lab.canvas(S / 2, S / 2);
        g.t2 = Lab.canvas(S / 6, S / 6);
        g.t3 = Lab.canvas(S / 16, S / 16);
        return g;
      });
      if (reason === 'resize') {
        for (const s of strokes) commit(s);
        commitIdx = strokes.length;
        finished = true;
        updateGlow();
      } else replay();
      if (!handCv || handCv.width !== cv.width || handCv.height !== cv.height) {
        handCv = Lab.canvas(cv.width, cv.height);
        hctx = handCv.getContext('2d');
        handG = { cv: handCv, t1: Lab.canvas(cv.width / 2, cv.height / 2), t2: Lab.canvas(cv.width / 6, cv.height / 6), t3: Lab.canvas(cv.width / 16, cv.height / 16) };
        redrawHand();
      }
      needDraw = true;
    },
    set(key, v) {
      st[key] = v;
      if (key === 'ink') {
        recommitAll();
        redrawHand();
      } else if (key === 'paper') {
        Lab.busy(() => { paperCv = Lab.paper(cv.width, cv.height, seedNow, st.paper, dpr); });
      }
      needDraw = true;
    },
    frame(t, dt) { frame(t, dt); },
  };
  Lab.register(scene);

  /* ---------------- design ---------------- */
  const polar = (r, a) => [Math.cos(a) * r, Math.sin(a) * r];
  let phaseOf = 0;

  function design() {
    strokes = [];
    const W0 = 1.45 * Math.max(0.8, sc);
    const alphabet = [];
    for (let i = 0; i < 30; i++) alphabet.push(makeGlyph(rng));

    // ---- outer ring (group 0)
    phaseOf = 0;
    circle(0, R, W0 * 1.3);
    circle(0, R * 0.965, W0 * 0.75);
    circle(0, R * 0.83, W0 * 1.05);
    if (rng.chance(0.6)) circle(0, R * 0.812, W0 * 0.55);
    phaseOf = 4;
    if (rng.chance(0.65)) {
      const n = rng.pick([48, 60, 72]);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU, big = i % (n / 12) === 0;
        line(0, polar(R * 1.006, a), polar(R * (big ? 1.06 : 1.03), a), W0 * (big ? 0.9 : 0.6), { taper: true });
      }
    } else {
      const m = rng.pick([4, 6, 8]);
      for (let i = 0; i < m; i++) {
        const a = (i / m) * TAU - Math.PI / 2, p = polar(R * 1.055, a);
        circle(0, R * 0.04, W0 * 0.8, p);
        dot(0, p[0], p[1], W0 * 1.1);
      }
    }
    phaseOf = 6;
    runeRing(0, R * 0.897, (0.965 - 0.83) * R * 0.66, alphabet, W0);

    // ---- star geometry (group 1)
    const rS = R * 0.78;
    phaseOf = 1;
    circle(1, rS, W0 * 1.1);
    phaseOf = 2;
    const n = rng.pick([5, 6, 7, 7, 8, 9]);
    const kOpts = { 5: [2], 6: [2], 7: [2, 3], 8: [3], 9: [2, 4] }[n];
    const kk = rng.pick(kOpts), g = gcd(n, kk), a0 = -Math.PI / 2;
    for (let c = 0; c < g; c++) {
      const pts = [];
      for (let j = 0; j <= n / g; j++) pts.push(polar(rS, a0 + (((c + j * kk) % n) / n) * TAU));
      addPath(1, pts, W0 * 1.05, { corners: true });
    }
    const rIn = (rS * Math.cos((Math.PI * kk) / n)) / Math.cos((Math.PI * (kk - 1)) / n);
    if (rng.chance(0.5)) {
      const pts = [];
      for (let j = 0; j <= n; j++) pts.push(polar(rIn, a0 + Math.PI / n + (j / n) * TAU));
      addPath(1, pts, W0 * 0.8, { corners: true });
    } else circle(1, rIn * 0.97, W0 * 0.8);
    if (rng.chance(0.65)) {
      phaseOf = 3;
      const m = rng.pick([3, 4, 6]), rt = R * rng.range(0.4, 0.5);
      const off = rng.chance(0.5) ? Math.PI / n : 0;
      for (let j = 0; j < m; j++) {
        const th = a0 + off + (j / m) * TAU, da = Math.acos(rt / rS);
        line(1, polar(rS, th - da), polar(rS, th + da), W0 * 0.7, {});
      }
    }
    phaseOf = 5;
    const vr = R * 0.075;
    for (let j = 0; j < n; j++) {
      const a = a0 + (j / n) * TAU, p = polar(rS, a);
      circle(1, vr, W0 * 0.95, p);
      phaseOf = 8;
      glyphAt(1, rng.pick(alphabet), p[0], p[1], vr * 1.15, vr * 0.9, a + Math.PI / 2, W0 * 0.8);
      phaseOf = 5;
    }

    // ---- inner ring + core (group 2)
    const rI = R * 0.4;
    phaseOf = 1;
    circle(2, rI, W0 * 1.05);
    circle(2, rI * 0.8, W0 * 0.8);
    phaseOf = 7;
    runeRing(2, rI * 0.9, rI * 0.2 * 0.72, alphabet, W0 * 0.85);
    phaseOf = 9;
    const core = rng.int(0, 2);
    const rc = rI * 0.62;
    if (core === 0) {
      for (let c = 0; c < 2; c++) {
        const pts = [];
        for (let j = 0; j <= 3; j++) pts.push(polar(rc, a0 + c * Math.PI + (j / 3) * TAU));
        addPath(2, pts, W0 * 0.95, { corners: true });
      }
      circle(2, rc * 0.42, W0 * 0.9);
      dot(2, 0, 0, W0 * 2.2);
    } else if (core === 1) {
      circle(2, rc * 0.95, W0 * 0.7);
      const pts = [];
      for (let j = 0; j <= 4; j++) pts.push(polar(rc * 0.95, a0 + Math.PI / 4 + (j / 4) * TAU));
      addPath(2, pts, W0 * 0.9, { corners: true });
      glyphAt(2, rng.pick(alphabet), 0, 0, rc * 0.95, rc * 0.7, 0, W0 * 1.25);
    } else {
      const pts = [];
      for (let j = 0; j <= 3; j++) pts.push(polar(rc, a0 + (j / 3) * TAU));
      addPath(2, pts, W0, { corners: true });
      circle(2, rc * 0.5, W0 * 0.9);
      circle(2, rc * 0.16, W0 * 0.9);
      dot(2, 0, 0, W0 * 1.6);
      for (let j = 0; j < 3; j++) {
        const a = a0 + Math.PI + (j / 3) * TAU;
        line(2, polar(rc * 0.5, a), polar(rc * 1.12, a), W0 * 0.7, { taper: true });
      }
    }

    // stable sort by phase then compute timing
    strokes.forEach((s, i) => (s.ord = i));
    strokes.sort((a, b) => a.phase - b.phase || a.ord - b.ord);
    findCrossings();
    let total = 0;
    for (const s of strokes) total += s.L;
    const speed = Math.max(total / 15, 280);
    let t = 0.3;
    let lastPhase = -1;
    for (const s of strokes) {
      t += s.phase !== lastPhase ? 0.22 : s.glyph ? 0.018 : 0.06;
      lastPhase = s.phase;
      s.t0 = t;
      t += s.dot ? 0.04 : s.L / (speed * (s.glyph ? 1.5 : 1));
      s.t1 = t;
    }
    const sc2 = Math.min(1, 14 / t);
    for (const s of strokes) { s.t0 *= sc2; s.t1 *= sc2; }
  }

  function gcd(a, b) { return b ? gcd(b, a % b) : a; }

  function circle(g, r, w, c) {
    c = c || [0, 0];
    const nA = r > R * 0.5 ? rng.int(2, 3) : r > R * 0.1 ? rng.int(1, 2) : 1;
    let a = rng() * TAU;
    for (let i = 0; i < nA; i++) {
      const span = TAU / nA + rng.range(0.05, 0.14);
      const rr = r + rng.range(-0.7, 0.7) * sc;
      const n = Math.max(12, Math.ceil((span * rr) / 3));
      const pts = [];
      for (let j = 0; j <= n; j++) {
        const t = a + (span * j) / n;
        const rw = rr * (1 + 0.0035 * nz.n2(Math.cos(t) * 1.7 + r, Math.sin(t) * 1.7));
        pts.push([c[0] + Math.cos(t) * rw, c[1] + Math.sin(t) * rw]);
      }
      addPath(g, pts, w, { taper: true });
      a += TAU / nA;
    }
  }
  function line(g, a, b, w, o) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
    const ov = rng.range(-0.5, 2.5) * sc;
    const b2 = [b[0] + (dx / l) * ov, b[1] + (dy / l) * ov];
    addPath(g, [a, b2], w, o);
  }
  function dot(g, x, y, r) {
    strokes.push({ g, dot: true, x, y, r, L: 1, phase: phaseOf });
  }

  /* resample + wobble + width profile → stroke record */
  function addPath(g, raw, w, o = {}) {
    const step = 1.5;
    const cum = [0];
    for (let i = 1; i < raw.length; i++) cum.push(cum[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]));
    const L = cum[cum.length - 1];
    if (L < 0.5) return;
    const n = Math.max(2, Math.ceil(L / step) + 1);
    const x = new Float32Array(n), y = new Float32Array(n);
    const cornerS = [];
    if (o.corners)
      for (let i = 1; i < raw.length - 1; i++) {
        const ax = raw[i][0] - raw[i - 1][0], ay = raw[i][1] - raw[i - 1][1];
        const bx = raw[i + 1][0] - raw[i][0], by = raw[i + 1][1] - raw[i][1];
        const ang = Math.acos(clamp((ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by) + 1e-9), -1, 1));
        if (ang > 0.45) cornerS.push(cum[i]);
      }
    let seg = 0;
    for (let i = 0; i < n; i++) {
      const s = (i / (n - 1)) * L;
      while (seg < raw.length - 2 && cum[seg + 1] < s) seg++;
      const t = (s - cum[seg]) / Math.max(1e-6, cum[seg + 1] - cum[seg]);
      x[i] = raw[seg][0] + (raw[seg + 1][0] - raw[seg][0]) * t;
      y[i] = raw[seg][1] + (raw[seg + 1][1] - raw[seg][1]) * t;
    }
    const id = strokes.length * 7.31 + 3.7;
    const amp = (o.wob ?? 1) * 0.85 * Math.max(0.7, sc);
    const nx = new Float32Array(n), ny = new Float32Array(n);
    normals(x, y, nx, ny);
    for (let i = 0; i < n; i++) {
      const s = (i / (n - 1)) * L;
      const off = nz.n2(s * 0.012 + id, id * 0.37) * amp + nz.n2(s * 0.11, id + 3.3) * amp * 0.22;
      x[i] += nx[i] * off;
      y[i] += ny[i] * off;
    }
    normals(x, y, nx, ny);
    const wd = new Float32Array(n);
    const nib = 0.62;
    for (let i = 0; i < n; i++) {
      const s = (i / (n - 1)) * L;
      const a = 0.5 + 0.5 * smooth(0, 5 * sc, s);
      const e = o.taper ? 0.22 + 0.78 * smooth(0, Math.min(14 * sc, L * 0.4), L - s) : 0.85 + 0.15 * smooth(0, 4, L - s);
      const pw = 1 + 0.22 * nz.n2(s * 0.022 + id * 2, 7.7);
      const dir = Math.atan2(-nx[i], ny[i]);
      const f = 0.78 + 0.34 * Math.abs(Math.sin(dir - nib));
      wd[i] = w * a * e * pw * f;
    }
    const corners = cornerS.map((cs) => Math.round((cs / L) * (n - 1)));
    const feathers = [];
    const pf = st.paper === 'washi' ? 0.02 : 0.012;
    for (let i = 2; i < n - 2; i++)
      if (rng() < pf) {
        const side = rng.chance(0.5) ? 1 : -1;
        feathers.push([i, side, rng.range(0.8, 3.5) * Math.max(0.8, sc), rng.range(-0.6, 0.6)]);
      }
    strokes.push({
      g, x, y, nx, ny, w: wd, n, L, corners, feathers, phase: phaseOf, glyph: !!o.glyph,
      endPool: !o.taper, dens: rng.range(0.82, 1), cross: [],
    });
  }
  function normals(x, y, nx, ny) {
    const n = x.length;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
      const dx = x[b] - x[a], dy = y[b] - y[a], l = Math.hypot(dx, dy) || 1;
      nx[i] = -dy / l;
      ny[i] = dx / l;
    }
  }

  /* ---------------- glyphs ---------------- */
  function makeGlyph(r) {
    const out = [];
    const A = (c, row) => [(c - 1) * 0.38, -0.5 + row / 3];
    const curve = (p, q, b) => {
      const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2, dx = q[0] - p[0], dy = q[1] - p[1];
      const qx = mx - dy * b, qy = my + dx * b, o = [];
      for (let i = 0; i <= 10; i++) {
        const t = i / 10, u = 1 - t;
        o.push([u * u * p[0] + 2 * u * t * qx + t * t * q[0], u * u * p[1] + 2 * u * t * qy + t * t * q[1]]);
      }
      return o;
    };
    const seg = (p, q) => (r.chance(0.3) ? curve(p, q, r.range(-0.4, 0.4)) : [p, q]);
    const kind = r();
    if (kind < 0.42) {
      const c = r.pick([0, 1, 1, 2]);
      out.push(seg(A(c, 0), A(c, 3)));
    } else if (kind < 0.6) {
      const a = r.chance(0.5);
      out.push(seg(A(a ? 0 : 2, 0), A(a ? 2 : 0, 3)));
    } else if (kind < 0.82) {
      const c = r.pick([0, 2]);
      out.push(r.chance(0.5) ? [A(c, 0), A(c, 3), A(2 - c, 3)] : [A(2 - c, 0), A(c, 0), A(c, 3)]);
    } else out.push(curve(A(1, 0), A(1, 3), r.pick([-0.9, 0.9])));
    const nb = r.int(1, 3);
    for (let b = 0; b < nb; b++) {
      const base = out[r.int(0, out.length - 1)];
      const p = base[Math.floor(r.range(0.15, 0.85) * (base.length - 1))] || base[0];
      const start = r.chance(0.5) ? p : A(r.int(0, 2), r.int(0, 3));
      let q = A(r.int(0, 2), r.int(0, 3));
      for (let tries = 0; tries < 8 && Math.hypot(q[0] - start[0], q[1] - start[1]) < 0.35; tries++) q = A(r.int(0, 2), r.int(0, 3));
      const s = seg(start, q);
      if (r.chance(0.22)) {
        const e = s[s.length - 1];
        s.push([e[0] + r.pick([-0.14, 0.14]), e[1] - 0.12]);
      }
      out.push(s);
    }
    if (r.chance(0.38)) {
      const yy = r.chance(0.5) ? -0.7 : 0.7;
      if (r.chance(0.55)) out.push({ dot: [r.range(-0.25, 0.25), yy] });
      else out.push([[-0.16, yy], [0.16, yy]]);
    }
    return out;
  }
  function glyphAt(g, gl, x0, y0, gh, gw, rot, w) {
    const ca = Math.cos(rot), sa = Math.sin(rot);
    const tf = (p) => [x0 + ca * p[0] * gw - sa * p[1] * gh, y0 + sa * p[0] * gw + ca * p[1] * gh];
    for (const s of gl) {
      if (s.dot) {
        const q = tf(s.dot);
        dot(g, q[0], q[1], w * 1.05);
      } else addPath(g, s.map(tf), w, { glyph: true, taper: rng.chance(0.45), corners: true, wob: 0.45 });
    }
  }
  function runeRing(g, rm, gh, alphabet, W0) {
    const gw = gh * 0.62, slot = gw * 1.32;
    const count = Math.floor((TAU * rm) / slot);
    const a0 = rng() * TAU;
    let word = rng.int(3, 7);
    for (let i = 0; i < count; i++) {
      const th = a0 + (i / count) * TAU;
      const ox = Math.cos(th), oy = Math.sin(th);
      if (word-- <= 0) {
        word = rng.int(3, 7);
        const p = [ox * rm, oy * rm];
        if (rng.chance(0.5)) dot(g, p[0], p[1], W0 * 1.05);
        else {
          const s = gh * 0.18, tx = -oy, ty = ox;
          addPath(g, [[p[0] + ox * s, p[1] + oy * s], [p[0] + tx * s, p[1] + ty * s], [p[0] - ox * s, p[1] - oy * s], [p[0] - tx * s, p[1] - ty * s], [p[0] + ox * s, p[1] + oy * s]], W0 * 0.6, { corners: true, glyph: true, wob: 0.3 });
        }
        continue;
      }
      // glyph y axis points inward, x along the tangent (reading clockwise)
      glyphAt(g, rng.pick(alphabet), ox * rm, oy * rm, gh, gw, th + Math.PI / 2, Math.max(0.85, gh * 0.075));
    }
  }

  /* ink pools where strokes of different direction cross (spatial hash) */
  function findCrossings() {
    const cell = 5, grid = new Map();
    strokes.forEach((s, si) => {
      if (s.dot) return;
      for (let i = 0; i < s.n; i += 2) {
        const key = Math.floor(s.x[i] / cell) * 73856093 ^ Math.floor(s.y[i] / cell) * 19349663 ^ (s.g * 83492791);
        let b = grid.get(key);
        if (!b) grid.set(key, (b = []));
        b.push(si, i);
      }
    });
    const seen = new Set();
    for (const [key, b] of grid) {
      for (let a = 0; a < b.length; a += 2)
        for (let c = a + 2; c < b.length; c += 2) {
          const s1 = strokes[b[a]], s2 = strokes[b[c]];
          if (s1 === s2) continue;
          const i = b[a + 1], j = b[c + 1];
          const dx = s1.x[i] - s2.x[j], dy = s1.y[i] - s2.y[j];
          if (dx * dx + dy * dy > 2.2) continue;
          const dot = Math.abs(s1.nx[i] * s2.nx[j] + s1.ny[i] * s2.ny[j]);
          if (dot > 0.85) continue;
          const pk = key + ':' + Math.min(b[a], b[c]) + ':' + Math.max(b[a], b[c]);
          if (seen.has(pk)) continue;
          seen.add(pk);
          const later = b[a] > b[c] ? s1 : s2;
          later.cross.push([(s1.x[i] + s2.x[j]) / 2, (s1.y[i] + s2.y[j]) / 2, Math.max(s1.w[i], s2.w[j]) * 0.5]);
        }
    }
  }

  /* ---------------- rendering of strokes ---------------- */
  function inkCols(dens) {
    const c = INKS[st.ink].c;
    const paperW = [250, 246, 236];
    return {
      edge: css(c.map((v) => v * 0.82)),
      core: css(mix3(c, paperW, 0.12 + (1 - dens) * 0.9)),
      bleed: css(c, 0.13),
      dark: c.map((v) => v * 0.55),
      c,
    };
  }
  function poly(c, s, n, o, half, add) {
    const x = s.x, y = s.y, nx = s.nx, ny = s.ny, w = s.w;
    c.beginPath();
    for (let i = 0; i < n; i++) {
      const h = w[i] * half + add;
      c.lineTo(o + (x[i] + nx[i] * h) * k, o + (y[i] + ny[i] * h) * k);
    }
    for (let i = n - 1; i >= 0; i--) {
      const h = w[i] * half + add;
      c.lineTo(o + (x[i] - nx[i] * h) * k, o + (y[i] - ny[i] * h) * k);
    }
    c.closePath();
    c.fill();
  }
  function pool(c, o, x, y, r, dir, cols, strength) {
    c.save();
    c.translate(o + x * k, o + y * k);
    c.rotate(dir);
    c.scale(1.22, 0.92);
    const R2 = r * k * 1.9;
    const g = c.createRadialGradient(0, 0, 0, 0, 0, R2);
    g.addColorStop(0, css(cols.dark.map((v, i) => v * 0.7 + cols.c[i] * 0.3), 0.78 * strength));
    g.addColorStop(0.4, css(cols.dark, 0.95 * strength));
    g.addColorStop(0.5, css(cols.c, 0.32 * strength));
    g.addColorStop(1, css(cols.c, 0));
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, R2, 0, TAU);
    c.fill();
    c.restore();
  }
  function drawStroke(c, s, n, o, full) {
    const cols = inkCols(s.dens ?? 1);
    if (s.dot) {
      pool(c, o, s.x, s.y, s.r, 0.6, cols, 1);
      c.fillStyle = css(cols.dark);
      c.beginPath();
      c.arc(o + s.x * k, o + s.y * k, s.r * k * 0.62, 0, TAU);
      c.fill();
      return;
    }
    if (n < 2) return;
    c.fillStyle = cols.bleed;
    poly(c, s, n, o, 0.5, 0.75);
    c.fillStyle = cols.edge;
    poly(c, s, n, o, 0.5, 0);
    c.fillStyle = cols.core;
    poly(c, s, n, o, 0.26, 0);
    const dirAt = (i) => Math.atan2(-s.nx[i], s.ny[i]);
    pool(c, o, s.x[0], s.y[0], s.w[0] * 0.7, dirAt(0), cols, 0.85);
    for (const ci of s.corners) if (ci < n) pool(c, o, s.x[ci], s.y[ci], s.w[ci] * 0.62, dirAt(ci), cols, 0.7);
    if (s.stops) for (const [i, r] of s.stops) if (i < n) pool(c, o, s.x[i], s.y[i], r, dirAt(i), cols, 0.9);
    if (!full) return;
    if (s.endPool) pool(c, o, s.x[n - 1], s.y[n - 1], s.w[n - 1] * 0.72, dirAt(n - 1), cols, 0.9);
    for (const q of s.cross) pool(c, o, q[0], q[1], q[2], 0, cols, 0.55);
    if (s.feathers.length) {
      c.strokeStyle = css(cols.c, 0.32);
      c.lineWidth = 0.45 * k;
      c.beginPath();
      for (const [i, side, len, tw] of s.feathers) {
        const h = s.w[i] * 0.5 * side;
        const bx = o + (s.x[i] + s.nx[i] * h) * k, by = o + (s.y[i] + s.ny[i] * h) * k;
        const ax = s.nx[i] * side + s.ny[i] * tw, ay = s.ny[i] * side - s.nx[i] * tw;
        c.moveTo(bx, by);
        c.lineTo(bx + ax * len * k, by + ay * len * k);
      }
      c.stroke();
    }
  }
  function commit(s) {
    drawStroke(groups[s.g].ctx, s, s.n, S / 2, true);
    glowDirty = true;
  }
  function clearGroups() {
    for (const g of groups) g.ctx.clearRect(0, 0, S, S);
  }
  function replay() {
    clearGroups();
    animT = 0;
    commitIdx = 0;
    finished = false;
    needDraw = true;
  }
  function recommitAll() {
    clearGroups();
    for (let i = 0; i < commitIdx; i++) commit(strokes[i]);
    updateGlow();
  }
  function updateGlow() {
    const col = css(INKS[st.ink].glow);
    for (const g of handG ? groups.concat([handG]) : groups) {
      const steps = [[g.cv, g.t1], [g.t1, g.t2], [g.t2, g.t3]];
      for (const [src, dst] of steps) {
        const c = dst.getContext('2d');
        c.globalCompositeOperation = 'copy';
        c.drawImage(src, 0, 0, dst.width, dst.height);
        if (src === g.cv) {
          c.globalCompositeOperation = 'source-in';
          c.fillStyle = col;
          c.fillRect(0, 0, dst.width, dst.height);
        }
      }
    }
    glowDirty = false;
  }

  /* ---------------- freehand strokes ---------------- */
  function initPointer() {
    const pt = (e) => ({ x: e.clientX, y: e.clientY, t: e.timeStamp || performance.now(), dw: 0 });
    cv.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      cv.setPointerCapture(e.pointerId);
      cur = { raw: [pt(e)], id: handSeq++, dirty: true, pid: e.pointerId };
      lastMove = performance.now();
      needDraw = true;
    });
    cv.addEventListener('pointermove', (e) => {
      if (!cur || e.pointerId !== cur.pid) return;
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of evs.length ? evs : [e]) {
        const q = pt(ev), l = cur.raw[cur.raw.length - 1];
        if (Math.hypot(q.x - l.x, q.y - l.y) < 0.8) continue;
        cur.raw.push(q);
        cur.dirty = true;
      }
      lastMove = performance.now();
    });
    const end = (e) => {
      if (!cur || e.pointerId !== cur.pid) return;
      const rec = buildHand(cur.raw, cur.id, false);
      hand.push(rec);
      drawStroke(hctx, rec, rec.n || 1, 0, true);
      cur = null;
      updateGlow();
      needDraw = true;
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
  }
  function undoHand() { hand.pop(); redrawHand(); }
  function clearHand() { hand = []; redrawHand(); }
  function redrawHand() {
    if (!hctx) return;
    hctx.clearRect(0, 0, handCv.width, handCv.height);
    for (const r of hand) drawStroke(hctx, r, r.n || 1, 0, true);
    updateGlow();
    needDraw = true;
  }
  /* raw pointer samples → inked stroke record (same renderer as the generated circle) */
  function buildHand(raw, id, live) {
    const HW = 2.5;
    const hz = nz || Lab.Noise(7);
    const hr = Lab.RNG(id * 7919);
    const n = raw.length;
    if (n < 2) return { dot: true, x: raw[0].x, y: raw[0].y, r: HW * (1.3 + Math.min(raw[0].dw, 1.5) * 0.9) };
    // speed (px/ms), smoothed
    const sp = [0];
    for (let i = 1; i < n; i++) {
      const d = Math.hypot(raw[i].x - raw[i - 1].x, raw[i].y - raw[i - 1].y);
      const v = d / Math.max(4, raw[i].t - raw[i - 1].t);
      sp.push(sp[i - 1] * 0.55 + v * 0.45);
    }
    sp[0] = sp[1];
    // Catmull-Rom interpolation, resampled ~1.4px
    const X = [], Y = [], V = [], src = [];
    for (let i = 0; i < n - 1; i++) {
      const p0 = raw[Math.max(0, i - 1)], p1 = raw[i], p2 = raw[i + 1], p3 = raw[Math.min(n - 1, i + 2)];
      const m = Math.max(1, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / 1.4));
      for (let j = 0; j < m; j++) {
        const t = j / m, t2 = t * t, t3 = t2 * t;
        const cr = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        X.push(cr(p0.x, p1.x, p2.x, p3.x));
        Y.push(cr(p0.y, p1.y, p2.y, p3.y));
        V.push(sp[i] + (sp[i + 1] - sp[i]) * t);
        src.push(i);
      }
    }
    X.push(raw[n - 1].x); Y.push(raw[n - 1].y); V.push(sp[n - 1]); src.push(n - 1);
    const N = X.length;
    const x = Float32Array.from(X), y = Float32Array.from(Y), nx = new Float32Array(N), ny = new Float32Array(N);
    normals(x, y, nx, ny);
    let L = 0;
    const sArr = new Float32Array(N);
    for (let i = 1; i < N; i++) { L += Math.hypot(X[i] - X[i - 1], Y[i] - Y[i - 1]); sArr[i] = L; }
    for (let i = 0; i < N; i++) {
      const off = hz.n2(sArr[i] * 0.03 + id * 3.1, 3.1) * 0.4 + hz.n2(sArr[i] * 0.22, id + 8) * 0.12;
      x[i] += nx[i] * off;
      y[i] += ny[i] * off;
    }
    normals(x, y, nx, ny);
    // width from speed (fast → thin, slow → thick), smoothed
    const raw_w = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const f = clamp(1.95 - V[i] * 0.95, 0.26, 1.95);
      const dir = Math.atan2(-nx[i], ny[i]);
      raw_w[i] = HW * f * (0.85 + 0.25 * Math.abs(Math.sin(dir - 0.62))) * (1 + 0.15 * hz.n2(sArr[i] * 0.04, id));
    }
    const w = new Float32Array(N);
    const endFast = !live && sp[n - 1] > 1.1;
    for (let i = 0; i < N; i++) {
      let a = 0, c = 0;
      for (let j = Math.max(0, i - 4); j <= Math.min(N - 1, i + 4); j++) { a += raw_w[j]; c++; }
      const s0 = sArr[i];
      const start = 0.55 + 0.45 * smooth(0, 4, s0);
      const end = endFast ? 0.22 + 0.78 * smooth(0, Math.min(16, L * 0.4), L - s0) : 1;
      w[i] = (a / c) * start * end;
    }
    // sharp turns (also get a pool)
    const stops = [];
    const w0Of = (i) => (w[i] || HW) * 0.85;
    const corners = [];
    for (let i = 5; i < N - 5; i++) {
      const ax = X[i] - X[i - 5], ay = Y[i] - Y[i - 5], bx = X[i + 5] - X[i], by = Y[i + 5] - Y[i];
      const ang = Math.acos(clamp((ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by) + 1e-6), -1, 1));
      if (ang > 0.9) { corners.push(i); stops.push([i, w0Of(i)]); i += 9; }
    }
    // pen stops (dwell) → pools that grow with dwell time
    for (let ri = 0; ri < n; ri++) {
      const dw = raw[ri].dw;
      if (dw < 0.08) continue;
      let idx = src.indexOf(ri);
      if (idx < 0) idx = N - 1;
      stops.push([idx, (w[idx] || HW) * 0.62 + HW * Math.min(dw, 2) * 0.95]);
    }
    const feathers = [];
    const pf = st.paper === 'washi' ? 0.02 : 0.01;
    for (let i = 2; i < N - 2; i++) if (hr() < pf) feathers.push([i, hr.chance(0.5) ? 1 : -1, hr.range(0.8, 3.2), hr.range(-0.6, 0.6)]);
    return { x, y, nx, ny, w, n: N, L, corners, feathers, stops, endPool: !endFast, dens: 0.96, cross: [] };
  }

  /* ---------------- frame ---------------- */
  function frame(t, dt) {
    frameN++;
    let live = null;
    let handLive = null;
    if (cur) {
      if (performance.now() - lastMove > 90) {
        cur.raw[cur.raw.length - 1].dw += dt;
        cur.dirty = true;
      }
      if (cur.dirty) { cur.rec = buildHand(cur.raw, cur.id, true); cur.dirty = false; }
      handLive = cur.rec;
      needDraw = true;
    }
    if (!finished) {
      animT += dt;
      while (commitIdx < strokes.length && strokes[commitIdx].t1 <= animT) commit(strokes[commitIdx++]);
      if (commitIdx >= strokes.length) {
        finished = true;
        updateGlow();
      } else if (strokes[commitIdx].t0 <= animT) live = strokes[commitIdx];
      needDraw = true;
    }
    const target = st.glow ? 1 : 0;
    if (Math.abs(glowAmt - target) > 0.001) {
      glowAmt += (target - glowAmt) * Math.min(1, dt * 3);
      needDraw = true;
    } else glowAmt = target;
    if (st.rotate) {
      for (const g of groups) g.ang += g.spd * dt;
      needDraw = true;
    }
    if (glowAmt > 0.01) {
      needDraw = true;
      if (glowDirty && frameN % 8 === 0) updateGlow();
    }
    if (!needDraw) return;
    needDraw = false;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.drawImage(paperCv, 0, 0);
    if (glowAmt > 0.01) {
      ctx.fillStyle = `rgba(6,8,18,${0.8 * glowAmt})`;
      ctx.fillRect(0, 0, cv.width, cv.height);
    }
    const ox = cx * k, oy = cy * k;
    for (let gi = 0; gi < 3 && st.circle; gi++) {
      const g = groups[gi];
      ctx.setTransform(1, 0, 0, 1, ox, oy);
      ctx.rotate(g.ang);
      ctx.globalCompositeOperation = 'multiply';
      ctx.drawImage(g.cv, -S / 2, -S / 2);
      if (live && live.g === gi) {
        const n = live.dot ? 1 : Math.max(2, Math.min(live.n, Math.floor(((animT - live.t0) / (live.t1 - live.t0)) * live.n) + 1));
        drawStroke(ctx, live, n, 0, false);
        if (!live.dot) {
          ctx.globalCompositeOperation = 'source-over';
          const px = live.x[n - 1] * k, py = live.y[n - 1] * k;
          ctx.fillStyle = glowAmt > 0.5 ? css(INKS[st.ink].glow, 0.9) : css(INKS[st.ink].c, 0.9);
          ctx.beginPath();
          ctx.arc(px, py, 1.6 * k, 0, TAU);
          ctx.fill();
          ctx.strokeStyle = 'rgba(40,30,20,0.25)';
          ctx.lineWidth = 1.2 * k;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px + 26 * k, py - 44 * k);
          ctx.stroke();
        }
      }
    }
    // freehand layer + live stroke (screen space)
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'multiply';
    if (hand.length) ctx.drawImage(handCv, 0, 0);
    if (handLive) drawStroke(ctx, handLive, handLive.n || 1, 0, false);
    if (glowAmt > 0.01) {
      const pulse = (0.82 + 0.18 * Math.sin(t * 1.7)) * glowAmt;
      ctx.globalCompositeOperation = 'lighter';
      if (hand.length) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        const w = cv.width, h = cv.height;
        ctx.globalAlpha = 0.85 * pulse; ctx.drawImage(handG.t1, 0, 0, w, h);
        ctx.globalAlpha = 0.55 * pulse; ctx.drawImage(handG.t2, 0, 0, w, h);
        ctx.globalAlpha = 0.45 * pulse; ctx.drawImage(handG.t3, 0, 0, w, h);
      }
      for (const g of st.circle ? groups : []) {
        ctx.setTransform(1, 0, 0, 1, ox, oy);
        ctx.rotate(g.ang);
        ctx.globalAlpha = 0.85 * pulse;
        ctx.drawImage(g.t1, -S / 2, -S / 2, S, S);
        ctx.globalAlpha = 0.55 * pulse;
        ctx.drawImage(g.t2, -S / 2, -S / 2, S, S);
        ctx.globalAlpha = 0.45 * pulse;
        ctx.drawImage(g.t3, -S / 2, -S / 2, S, S);
      }
      ctx.globalAlpha = 1;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  }
})();
