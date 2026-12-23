/* ACCESS LAB 結線図の線の道（SPEC §4）。格子の上で機器を避け、全部の線を引いたあと、1 本ずつ外して引き直す。
   交差・重なり・曲がりがいちばん少ない組み合わせを残す。単線結線図と複線図で共用 */
(function () {
'use strict';
/* o：G 格子、area [x0,y0,x1,y1]、hard 通れない四角、soft 避けたい四角 [..,点]、
   jobs [{a, b}]。a・b は出口の候補 [{x, y, c 余分な点, h 横向きに出るなら 1・縦なら 0, tx, ty 端子の位置}]。
   share：同じ出口に集まってよい（複線図の端子）、pass：引き直す回数 */
window.ROUTER = function (o) {
  const G = o.G, M = 8, x0 = Math.floor(o.area[0] / G) * G - M * G, y0 = Math.floor(o.area[1] / G) * G - M * G, W = Math.ceil((o.area[2] - x0) / G) + M, H = Math.ceil((o.area[3] - y0) / G) + M, N = W * H, blk = new Uint8Array(N), soft = new Float32Array(N), use = [new Int16Array(N), new Int16Array(N)], own = new Int32Array(N), cell = (x, y) => Math.round((y - y0) / G) * W + Math.round((x - x0) / G), C = Object.assign({ cross: 20, over: 400, bend: 4, near: .8 }, o.cost);
  const each = (r, f) => { for (let j = Math.max(0, Math.ceil((r[1] - y0) / G)); j <= Math.min(H - 1, Math.floor((r[3] - y0) / G)); j++) for (let i = Math.max(0, Math.ceil((r[0] - x0) / G)); i <= Math.min(W - 1, Math.floor((r[2] - x0) / G)); i++) f(j * W + i); };
  o.hard.forEach(r => { each([r[0] - G, r[1] - G, r[2] + G, r[3] + G], c => { soft[c] = Math.max(soft[c], C.near); }); }); (o.soft || []).forEach(r => each(r, c => { soft[c] += r[4]; })); o.hard.forEach(r => each(r, c => { blk[c] = 1; }));
  const jobs = o.jobs.map(j => ({ j, a: j.a.map(p => Object.assign({ k: cell(p.x, p.y) }, p)), b: j.b.map(p => Object.assign({ k: cell(p.x, p.y) }, p)) })); jobs.forEach(q => q.a.concat(q.b).forEach(p => { blk[p.k] = 0; if (o.share) own[p.k] = 1; }));
  const g = new Float32Array(N * 2), from = new Int32Array(N * 2), mk = new Int32Array(N * 2), dn = new Int32Array(N * 2), hk = [], hv = []; let run = 0, hn = 0;
  const push = (k, v) => { let i = hn++; while (i > 0) { const p = (i - 1) >> 1; if (hv[p] <= v) break; hv[i] = hv[p]; hk[i] = hk[p]; i = p; } hv[i] = v; hk[i] = k; }, pop = () => { const r = hk[0]; hn--; if (hn > 0) { const k = hk[hn], v = hv[hn]; let i = 0; for (;;) { let c = i * 2 + 1; if (c >= hn) break; if (c + 1 < hn && hv[c + 1] < hv[c]) c++; if (hv[c] >= v) break; hv[i] = hv[c]; hk[i] = hk[c]; i = c; } hv[i] = v; hk[i] = k; } return r; };
  /* 状態＝マス×向き（0 横・1 縦）。交差と曲がりに点を付けて、いちばん安い道を返す */
  const find = q => {
    run++; hn = 0; const X = q.b.map(p => p.k % W), Y = q.b.map(p => (p.k / W) | 0), bx0 = Math.min(...X), bx1 = Math.max(...X), by0 = Math.min(...Y), by1 = Math.max(...Y), est = c => { const i = c % W, j = (c / W) | 0; return Math.max(bx0 - i, 0, i - bx1) + Math.max(by0 - j, 0, j - by1); }, end = new Map(q.b.map(p => [p.k, p]));
    for (const p of q.a) { const d = p.h ? 0 : 1, z = p.k * 2 + d, v = (p.c || 0) + (o.share ? 0 : (use[0][p.k] || use[1][p.k] ? C.over : 0)); if (mk[z] === run && g[z] <= v) continue; g[z] = v; mk[z] = run; from[z] = -1; push(z, v + est(p.k)); }
    let bestE = -1, bestV = 1e9; while (hn) { if (hv[0] >= bestV) break; const z = pop(); if (dn[z] === run) continue; dn[z] = run; const c = z >> 1, d = z & 1, e = end.get(c), i = c % W, j = (c / W) | 0;
      if (e) { const v = g[z] + (e.c || 0) + (d === (e.h ? 0 : 1) ? 0 : C.bend) + (o.share ? 0 : (use[0][c] || use[1][c] ? C.over : 0)); if (v < bestV) { bestV = v; bestE = z; } if (o.share) continue; }
      for (let m = 0; m < 4; m++) { const nd = m >> 1, n = m === 0 ? (i + 1 < W ? c + 1 : -1) : m === 1 ? (i > 0 ? c - 1 : -1) : m === 2 ? (j + 1 < H ? c + W : -1) : (j > 0 ? c - W : -1); if (n < 0 || blk[n] || (from[z] >= 0 && (from[z] >> 1) === n)) continue; let v = g[z] + 1 + soft[n]; if (nd !== d) { v += C.bend; if (from[z] >= 0) v += (use[0][c] || use[1][c]) ? C.over : 0; } const isE = end.has(n); if (own[n] && !isE) v += 70; if (!(isE && o.share)) v += (use[nd][n] ? C.over : 0) + (use[1 - nd][n] ? C.cross : 0); const y = n * 2 + nd; if (mk[y] !== run || v < g[y]) { mk[y] = run; g[y] = v; from[y] = z; push(y, v + est(n)); } } }
    if (bestE < 0) return null; const r = []; for (let z = bestE; z >= 0; z = from[z]) r.push(z); return r.reverse();
  };
  const paint = (r, s) => { if (r) r.forEach((z, k) => { if (o.share && (!k || k === r.length - 1)) return; const c = z >> 1, d = z & 1; use[d][c] += s; if (k < r.length - 1 && (r[k + 1] & 1) !== d) use[1 - d][c] += s; }); };
  const total = () => { let v = 0; for (let c = 0; c < N; c++) { const h = use[0][c], w = use[1][c]; if (h && w) v += C.cross; if (h > 1) v += C.over * (h - 1); if (w > 1) v += C.over * (w - 1); } for (const q of jobs) if (!q.r) v += 999; else { v += q.r.length; for (let k = 1; k < q.r.length; k++) { v += soft[q.r[k] >> 1]; if ((q.r[k] ^ q.r[k - 1]) & 1) v += C.bend; } } return v; };
  let best = 1e9, keep = []; const save = () => { const v = total(); if (v < best - .01) { best = v; keep = jobs.map(q => q.r); return true; } return false; };
  /* 引く順番を変えて数回やり直す。順番は決まっているので、同じ構成なら必ず同じ図になる */
  const N0 = jobs.length, orders = [jobs, jobs.slice().reverse(), jobs.map((q, i) => jobs[(i * 7 + 3) % N0]), jobs.map((q, i) => jobs[(i * 5 + 1) % N0])].filter((l, i) => !i || new Set(l).size === N0).slice(0, o.tries || (o.pass < 3 ? 1 : 4));
  for (const base of orders) { for (const q of jobs) { paint(q.r, -1); q.r = null; } for (const q of base) { q.r = find(q); paint(q.r, 1); } save(); let calm = 0; for (let p = 0; p < (o.pass === undefined ? 8 : o.pass) && calm < 2; p++) { const l = p % 2 ? base.slice().reverse() : base; for (const q of l) { paint(q.r, -1); q.r = find(q); paint(q.r, 1); } if (save()) calm = 0; else calm++; } }
  return jobs.map((q, n) => { const r = keep[n], P = c => [x0 + (c % W) * G, y0 + ((c / W) | 0) * G]; if (!r) { const a = q.a[0], b = q.b[0]; return [[a.tx, a.ty], [b.tx, a.ty], [b.tx, b.ty]]; } const a = q.a.find(p => p.k === r[0] >> 1 && (p.h ? 0 : 1) === (r[0] & 1)) || q.a.find(p => p.k === r[0] >> 1), b = q.b.find(p => p.k === r[r.length - 1] >> 1), v = [[a.tx, a.ty]].concat(r.map(z => P(z >> 1)), [[b.tx, b.ty]]); return v.filter((w, k) => !k || k === v.length - 1 || !((v[k - 1][0] === w[0] && w[0] === v[k + 1][0]) || (v[k - 1][1] === w[1] && w[1] === v[k + 1][1]))); });
};
})();
