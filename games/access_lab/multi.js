/* ACCESS LAB 複線図（SPEC §4）。芯を 1 本ずつ描き、端子・接点・コイルのいまの状態を重ねる。
   状態はすべて engine.js の計算結果。ここでは判定しない。配置と配線の道は自動で決める */
(function () {
'use strict';
const E = window.ENG, T = CAT.T, G = 12, ROW = 24, HEAD = 48, D = (s, id) => s.dev[id], esc = x => String(x).replace(/[&<>"]/g, m => '&#' + m.charCodeAt(0) + ';');
const SIDE = 172, kids = (s, id) => E.list(s, d => E.mount(T[d.ty]) && d.door === id), side = c => c.k === 'lan' ? [[c.a, 'LAN:' + c.pa, c.b, 'LAN:' + c.pb, -1]] : c.w.map(w => [c.a, w[1], c.b, w[2], w[0]]);

/* ---- 端子の並び：機種ごとに固定。配線や置き場所が変わっても動かない ---- */
const LEFT = (t, g) => t.tb ? g === '左の列' : t.lcu ? g !== '電気錠へ' : t.lock || /^(sen|btn)$/.test(t.id) || (t.reader && !t.host) ? true : t.ctrl ? !/^(TTL 入力|入力|リレー)/.test(g) : t.relays ? /^(電源|LAN)/.test(g) || (!t.reader && /485/.test(g)) : false;
function panel(d) {
  const t = T[d.ty], gs = [], add = (g, q) => { let z = gs.find(k => k.g === g); if (!z) gs.push(z = { g, l: [] }); z.l.push(q); }; for (const q of t.terms) add(q[3], { k: q[0], n: q[1], cl: q[2] }); for (const p of E.lanPorts(d)) add('LAN', { k: 'LAN:' + p, n: t.sw || t.rt ? 'ポート ' + p : 'LAN', cl: '緑' });
  const L = gs.filter(g => LEFT(t, g.g)), R = gs.filter(g => !L.includes(g)), n = l => l.reduce((z, g) => z + g.l.length, 0) + Math.max(0, l.length - 1) * .5; while (R.length > 8 && n(R) - n(L) > 6) L.push(R.shift()); const up = v => Math.ceil(v / G) * G;
  return { id: d.id, L, R, w: up(Math.max(204, SIDE * ((L.length ? 1 : 0) + (R.length ? 1 : 0)) + (L.length && R.length ? 0 : t.psu || d.ty === 'btn' ? 60 : 34))), h: up(HEAD + Math.ceil(Math.max(n(L), n(R), 1)) * ROW + 12) };
}
/* ---- 配置：構成図・単線結線図と同じ位置関係。機器が大きいぶんだけ、重ならないように間を広げる。
   pin：ドラッグ中の機器 [id, x, y] は、指の位置に置く ---- */
const SX = 1.3, SY = 1.45, rd = v => Math.round(v / G) * G, own = (s, id) => { const d = D(s, id); return E.mount(T[d.ty]) && d.door && D(s, d.door) ? d.door : d.box && D(s, d.box) ? d.box : id; };
function spread(s, top, face, cnt, pin) {
  for (const b of top) { const d = D(s, b.id); b.mx = d.x; b.my = d.y; b.cx = d.x * SX; b.cy = d.y * SY; b.m = 1; if (pin && pin[0] === b.id) { b.cx = pin[1]; b.cy = pin[2]; b.m = 0; } }
  /* 2 台ごとに、左右か上下のどちらで離すかを、元の図の位置関係で決める */
  const K = []; for (let i = 0; i < top.length; i++) for (let j = 0; j < i; j++) { const a = top[i], b = top[j], dx = b.mx - a.mx, dy = b.my - a.my, f = dx > 0 ? face[a.id + '>' + b.id] : face[b.id + '>' + a.id], u = Math.abs(dx) * SX * (f ? 2.6 : 1) / ((a.w + b.w) / 2), v = Math.abs(dy) * SY / ((a.h + b.h) / 2); if (u >= v) K.push([dx >= 0 ? a : b, dx >= 0 ? b : a, 0, (a.w + b.w) / 2 + Math.min(200, 60 + 9 * Math.min(14, Math.max(cnt[a.id] || 0, cnt[b.id] || 0) * (f ? 1 : .4)))]); else K.push([dy >= 0 ? a : b, dy >= 0 ? b : a, 1, (a.h + b.h) / 2 + 48 + 4 * Math.min(10, Math.min(cnt[a.id] || 0, cnt[b.id] || 0))]); }
  for (let it = 0; it < 400; it++) { let mv = 0; for (const [a, b, ax, need] of K) { const k = ax ? 'cy' : 'cx', gap = need - (b[k] - a[k]); if (gap > .5) { const w = a.m + b.m || 1; a[k] -= gap * a.m / w; b[k] += gap * b.m / w; mv = Math.max(mv, gap); } } if (mv < 1) break; }
  for (const b of top) { b.x = rd(b.cx - b.w / 2); b.y = rd(b.cy - b.h / 2); }
}
function place(s, pin) {
  const dv = Object.values(s.dev), box = {}; dv.forEach(d => { if (d.ty !== 'door' && !T[d.ty].box) box[d.id] = panel(d); }); for (const c of s.cab) for (const [a, x, b, y] of side(c)) for (const [i, k, o] of [[a, x, b], [b, y, a]]) for (const g of box[i].L.concat(box[i].R)) for (const q of g.l) if (q.k === k) (q.u = q.u || []).push(o); Object.values(box).forEach(b => b.L.concat(b.R).forEach(g => g.l.forEach(q => { q.u = q.u || []; })));
  for (const d of dv) if (d.ty === 'door') { const k = kids(s, d.id).sort((a, b) => a.y - b.y); let h = 60; for (const q of k) { box[q.id].in = [12, h, d.id]; h += box[q.id].h + 24; } box[d.id] = { id: d.id, door: true, L: [], R: [], w: Math.ceil((Math.max(204, ...k.map(q => box[q.id].w)) + 132) / G) * G, h: Math.ceil(Math.max(h, 252) / G) * G }; }
  const face = {}, cnt = {}, chain = id => { const k = E.mount(T[D(s, id).ty]) && D(s, id).door && D(s, D(s, id).door) ? D(s, id).door : id, q = D(s, k).box; return q && box[q] ? [k, q] : [k]; };
  for (const d of dv) if (T[d.ty].box) box[d.id] = { id: d.id, panel: true, L: [], R: [], w: 420, h: 264 };
  for (const c of s.cab) for (const [a, x, b, y] of side(c)) { const A = chain(a), B = chain(b), ra = box[a].R.some(g => g.l.some(q => q.k === x)), rb = box[b].R.some(g => g.l.some(q => q.k === y)); A.concat(B).forEach(k => { cnt[k] = (cnt[k] || 0) + 1; }); for (const p of A) for (const q of B) { if (p === q) continue; if (ra && !rb) face[p + '>' + q] = 1; if (rb && !ra) face[q + '>' + p] = 1; } }
  /* 電源盤は 2 段：中の機器を並べて盤の大きさを決め、次に盤を 1 台として全体に並べる */
  for (const p of Object.values(box)) if (p.panel) { const k = Object.values(box).filter(b => D(s, b.id).box === p.id); if (!k.length) continue; spread(s, k, face, cnt); const x0 = Math.min(...k.map(b => b.x)) - 72, y0 = Math.min(...k.map(b => b.y)) - 72; k.forEach(b => { b.in = [b.x - x0, b.y - y0, p.id]; }); p.w = Math.max(420, Math.max(...k.map(b => b.in[0] + b.w)) + 72); p.h = Math.max(...k.map(b => b.in[1] + b.h)) + 60; }
  spread(s, Object.values(box).filter(b => !b.in), face, cnt, pin); for (const b of Object.values(box)) if (b.in) { const p = box[b.in[2]]; b.x = p.x + b.in[0]; b.y = p.y + b.in[1]; }
  const term = {}; for (const b of Object.values(box)) for (const [l, dir] of [[b.L, -1], [b.R, 1]]) { let y = b.y + HEAD + ROW / 2; l.forEach((g, i) => { if (i) y += ROW / 2; g.l.forEach(q => { q.y = y; q.x = dir < 0 ? b.x : b.x + b.w; q.dir = dir; term[b.id + '.' + q.k] = q; y += ROW; }); }); }
  return { box, term };
}

/* ---- 配線：端子の並びは動かさず、道だけを選ぶ ---- */
function route(s, P, quick) {
  const B = Object.values(P.box), hard = [], jobs = []; for (const b of B) { if (b.panel) hard.push([b.x, b.y, b.x + b.w, b.y + 40]); else if (!b.door) hard.push([b.x, b.y, b.x + b.w, b.y + b.h]); else hard.push([b.x, b.y, b.x + b.w, b.y + 48], [b.x + b.w - 108, b.y, b.x + b.w, b.y + b.h]); }
  for (const c of s.cab) side(c).forEach((q, i) => { const a = P.term[q[0] + '.' + q[1]], b = P.term[q[2] + '.' + q[3]]; if (a && b) jobs.push({ c: c.id, i, core: q[4], a, b, l: Math.abs(a.x - b.x) + Math.abs(a.y - b.y) }); }); if (!jobs.length) return []; const len = {}; jobs.forEach(j => { len[j.c] = Math.min(len[j.c] || 1e9, j.l); }); jobs.sort((p, q) => len[p.c] - len[q.c] || (p.c < q.c ? -1 : p.c > q.c ? 1 : p.a.y - q.a.y));
  const e = q => [{ x: q.x + q.dir * G, y: q.y, h: 1, tx: q.x, ty: q.y }], v = ROUTER({ G, share: true, area: [Math.min(...B.map(b => b.x)), Math.min(...B.map(b => b.y)), Math.max(...B.map(b => b.x + b.w)), Math.max(...B.map(b => b.y + b.h))], hard, jobs: jobs.map(j => ({ a: e(j.a), b: e(j.b) })), pass: quick ? 0 : 8 }); jobs.forEach((j, n) => { j.v = v[n]; }); return jobs;
}
/* 複線図の位置（機器の中心）→ 構成図の位置。まわりの機器との位置関係から見積もり、実際に並べて、ずれを数回直す */
function unmap(s, id, x, y) {
  const P = place(s); let w = 0, X = 0, Y = 0; for (const b of Object.values(P.box)) if (!b.in && b.id !== id) { const d = D(s, b.id), cx = b.x + b.w / 2, cy = b.y + b.h / 2, k = 1 / (400 + (x - cx) ** 2 + (y - cy) ** 2) ** 1.5; w += k; X += k * (d.x + (x - cx) / 1.7); Y += k * (d.y + (y - cy) / 1.7); }
  const ten = v => Math.round(v / 10) * 10; let q = w ? [ten(X / w), ten(Y / w)] : [ten(x / 1.7), ten(y / 1.7)]; const d = id && D(s, id); if (!d || !w) return q;
  const was = [d.x, d.y]; let best = null, bz = 1e9; for (let i = 0; i < 8; i++) { d.x = q[0]; d.y = q[1]; const b = place(s).box[id], ex = x - b.x - b.w / 2, ey = y - b.y - b.h / 2, z = Math.hypot(ex, ey); if (z < bz) { bz = z; best = q; } if (z < 14) break; q = [ten(q[0] + ex / 2), ten(q[1] + ey / 2)]; if (q[0] === d.x && q[1] === d.y) break; }
  d.x = was[0]; d.y = was[1]; return best;
}
/* その点にある扉 */
const doorAt = (s, x, y) => { const b = Object.values(layout(s).box).find(q => q.door && x > q.x && x < q.x + q.w && y > q.y && y < q.y + q.h); return b ? b.id : null; };
const boxAt = (s, x, y) => { const b = Object.values(layout(s).box).find(q => q.panel && x > q.x && x < q.x + q.w && y > q.y && y < q.y + q.h); return b ? b.id : null; };
const mid = (s, id) => { const b = layout(s).box[id]; return b && [b.x + b.w / 2, b.y + b.h / 2]; };
let memo = ['', null];
let pinned = null;
const layout = s => { const key = (pinned ? pinned.join() : '') + Object.values(s.dev).map(d => [d.id, d.ty, d.va, d.x, d.y, d.door, d.box, d.side].join()).join('|') + '/' + s.cab.map(c => c.id + c.a + c.b + c.pa + c.pb + c.k + (c.w || []).map(w => w.join('.')).join('-')).join('|'); if (memo[0] !== key) { const P = place(s, pinned); P.wires = route(s, P, !!pinned); memo = [key, P]; } return memo[1]; };
const bounds = s => { const p = layout(s), X = [], Y = []; for (const b of Object.values(p.box)) { X.push(b.x, b.x + b.w); Y.push(b.y, b.y + b.h); } for (const j of p.wires) for (const q of j.v) { X.push(q[0]); Y.push(q[1]); } return X.length ? [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)] : null; };

/* ---- 端子のまとまりごとの、いまの状態。[文字, 色, 図, 変化を見る鍵] ---- */
const f1 = v => (Math.abs(v) < .05 ? 0 : v).toFixed(1), tx = (x, y, t, k, a) => `<text x="${x}" y="${y}" class="ms ${k || ''}" text-anchor="${a}">${t}</text>`;
/* 接点：2 つの端子の行の間に描く */
const sw = (x, a, b, on, k) => `<g class="ct ${on ? 'on' : ''} ${k || ''}"><circle cx="${x}" cy="${a}" r="3"/><circle cx="${x}" cy="${b}" r="3"/><path d="M${x} ${b} L${on ? x : x + 11} ${on ? a : a + (b > a ? 4 : -4)}"/></g>`;
function inside(s, d, g, dir) {
  const t = T[d.ty], q = k => g.l.find(z => z.k === k), V = (a, b) => E.volt(s, d.id + '.' + a, d.id + '.' + b), out = [], ix = g.l[0].x - dir * 94, tt = ix - dir * 12, an = dir < 0 ? 'start' : 'end', mid = (a, b) => (a.y + b.y) / 2 + 4; let key = '';
  const con = (a, b, on, yes, no) => { const A = q(a), Z = q(b); if (!A || !Z) return; out.push(sw(ix, A.y, Z.y, on) + tx(tt + (dir < 0 ? 4 : 0), mid(A, Z), on ? yes || '閉' : no || '開', on ? 'ok' : '', an)); key += on; };
  if (q('P+') && q('P-')) { const v = V('P+', 'P-'), A = q('P+'), Z = q('P-'); out.push(`<circle cx="${ix}" cy="${(A.y + Z.y) / 2}" r="6.5" class="lp ${d.on ? 'on' : ''}"/>` + tx(tt, mid(A, Z), Math.abs(v) < 1 ? (d.on ? 'PoE' : '電源なし') : f1(v) + ' V', d.on ? 'ok' : 'ng', an)); key += d.on; }
  if (t.psu && q('+')) { const on = E.psuLive(s, d), I = (E.solve(s).I || {})[d.id] || 0; out.push(sw(ix, q('+').y, q('-').y, on, 'pw') + tx(tt + (dir < 0 ? 4 : 0), q('+').y + 4, on ? f1(V('+', '-')) + ' V' : E.dead(s, d), on ? 'ok' : 'ng', an) + (on ? tx(tt + (dir < 0 ? 4 : 0), q('-').y + 4, I.toFixed(2) + ' A', '', an) : '')); key += on; }
  if (t.lock && q('S+')) { const A = q('S+'), Z = q('S-'); out.push(`<rect x="${ix - 6}" y="${A.y - 3}" width="12" height="${Z.y - A.y + 6}" rx="2" class="coil ${d.en ? 'on' : ''}"/>` + tx(tt, A.y + 4, f1(V('S+', 'S-')) + ' V', d.en ? 'hot' : '', an) + tx(tt, Z.y + 4, d.en ? '通電' : '無通電', d.en ? 'hot' : '', an)); key += d.en; }
  if (t.lock && q('D1')) con('D1', 'D2', !(D(s, d.door) ? D(s, d.door).open : true)); if (t.lock && q('L1')) con('L1', 'L2', !!d.bolt);
  if (d.ty === 'btn') con('1', '2', d.press > 0, '閉（押）'); if (d.ty === 'sen') con('1', '2', !(D(s, d.door) ? D(s, d.door).open : true)); if (d.ty === 'fire') con('1', '2', d.on === (d.kind === 'a'));
  if (t.relays) for (const c of g.l.filter(z => /^COM/.test(z.k))) { const i = c.k.slice(3), a = q('NC' + i), b = q('NO' + i), on = !!(d.on && d.relay[+i]); if (!a || !b) continue; const z = on ? b : a; out.push(`<g class="ct on ${on ? 'act' : ''}">${[a, c, b].map(w => `<circle cx="${ix}" cy="${w.y}" r="3"/>`).join('')}<path d="M${ix} ${c.y} L${ix} ${z.y}"/></g>` + tx(tt, c.y + 4, on ? '動作' : '休止', on ? 'hot' : '', an)); key += on; }
  if (t.ins && !t.lcu) for (const c of g.l.filter(z => /^IN\d/.test(z.k))) { const v = q('IG') || T[d.ty].terms.some(z => z[0] === 'IG') ? V(c.k, 'IG') : 0, on = d.on && v < 1; out.push(`<circle cx="${ix}" cy="${c.y}" r="5" class="lp ${on ? 'on' : ''}"/>` + tx(tt, c.y + 4, d.on ? f1(v) + ' V ' + (on ? '閉' : '開') : '—', on ? 'ok' : '', an)); key += on; }
  const A = g.l.find(z => /^A\d/.test(z.k)); if (A) { const used = g.l.some(z => z.u.length), sl = d.owner ? E.slOk(s, D(s, d.owner), d.id).ok : (d.sl || []).some(x => E.slOk(s, d, x).ok), bz = s.msgs.some(m => m.k === '485' && (m.from === d.id || m.to === d.id)); if (used) { out.push(`<circle cx="${ix}" cy="${A.y}" r="5" class="lp ${sl ? 'on' : d.on ? 'ng' : ''} ${bz ? 'bz' : ''}"/>` + tx(tt, A.y + 4, sl ? (bz ? '送受信' : '通信中') : '通信なし', sl ? 'ok' : 'ng', an) + (d.term ? tx(tt, A.y + ROW + 4, '終端 入', '', an) : '')); key += sl; } }
  if (t.lcu) { if (q('SOL+')) { const v = V('SOL+', 'SOL-'); out.push(tx(tt, q('SOL+').y + 4, f1(v) + ' V', Math.abs(v) > 3 ? 'hot' : '', an)); key += Math.sign(Math.round(v)); } for (const [a, b] of [['DR1', 'DR2'], ['LK1', 'LK2'], ['UN', 'UC'], ['FI', 'FC']]) if (q(a)) { const on = E.psuLive(s, d) && V(a, b) < 1; out.push(tx(tt, q(a).y + 4, on ? '閉' : '開', on ? 'ok' : '', an)); key += on; } }
  if (t.tb) { const w = dir < 0 ? g.l[0].x + 172 : g.l[0].x - 172; for (const c of g.l) { const n = +c.k.slice(1), on = c.u.length; out.push(`<path d="M${c.x - dir * 52} ${c.y} H${w}" class="tbl ${on ? 'on' : ''}"/>`); if (dir < 0 && d.bar[n - 1]) out.push(`<path d="M${w} ${c.y} V${c.y + ROW}" class="tbb"/>`); if (dir < 0) out.push(`<circle cx="${w}" cy="${c.y}" r="${d.bar[n - 1] || d.bar[n - 2] ? 5 : 3}" class="tbd"/>`); } key += d.bar.map(Number).join(''); }
  for (const c of g.l.filter(z => /^LAN/.test(z.k))) if (c.u.length) { const o = D(s, c.u[0]), up = w => T[w.ty].v ? w.on : E.acOk(s, w), on = up(o) && up(d); out.push(`<circle cx="${ix}" cy="${c.y}" r="5" class="lp ${on ? 'on' : ''}"/>` + tx(tt, c.y + 4, on ? 'リンク' : '切断', on ? 'ok' : 'ng', an)); key += on; }
  return { svg: out.join(''), key };
}
/* ---- 描画 ---- */
const seen = new Map(); let lastT = 0;
const path = v => 'M' + v.map(q => q[0] + ' ' + q[1]).join(' L');
/* o：画面の側の関数と選択の状態 */
function wires(s, o) {
  const P = layout(s); return P.wires.map(j => { const c = s.cab.find(q => q.id === j.c); if (!c) return ''; const w = c.k === 'lan' ? null : c.w[j.i], r = w ? o.role(c, w) : 'lan', dim = o.layer && o.layer !== r, dd = path(j.v), [cn, mate] = w ? E.coreCol(c, w[0]) : ['', false], cl = w ? CAT.COL[cn] : 'var(--lan)', I = w ? E.coreI(s, c, w) : 0, on = Math.abs(I) > (r === 'bus' ? 9 : .0004);
    return `<g class="cab mw ${dim ? 'dim' : ''} ${o.cab === c.id ? 'sel' : ''} ${on ? 'live' : ''}" data-cab="${c.id}" data-i="${j.i}"><path class="hit" d="${dd}"/><path class="hl ${r}" d="${dd}"/><path class="edge" d="${dd}"/><path class="co" d="${dd}" style="stroke:${cl}" ${w ? '' : 'stroke-width="5"'}/>${mate ? `<path class="mt" d="${dd}"/>` : ''}${on ? `<path class="el ${r} ${I > 0 ? 'f' : 'r'} ${Math.abs(I) > .2 ? 'q' : ''}" d="${dd}"/>` : ''}</g>`; }).join('');
}
function boxes(s, o, panels) {
  const P = layout(s); if (s.t < lastT || seen.size > 900) seen.clear(); lastT = s.t; const flash = (k, v) => { const q = seen.get(k); if (!q) { seen.set(k, [v, -9]); return false; } if (q[0] !== v) { q[0] = v; q[1] = s.t; } return s.t - q[1] < 1.2; };
  return Object.values(P.box).filter(b => !!b.panel === !!panels).sort((a, b) => (b.door ? 1 : 0) - (a.door ? 1 : 0)).map(b => { const d = D(s, b.id), t = T[d.ty], g = o.tag(d), nums = o.num(d.id), tl = g ? [...g[1]].reduce((z, q) => z + (q < '~' ? 7 : 12), 14) : 0; let h = '';
    if (b.door) { const k = E.locked(s, d.id), q = E.locksOf(s, d.id); h = `<g transform="translate(${b.x + b.w - 56} ${b.y + 150}) scale(.6)">${ART(d, s)}${kids(s, d.id).map(z => `<g transform="translate(${z.x - d.x} ${z.y - d.y})">${ART(z, s)}</g>`).join('')}</g>`; flash(d.id, d.open + '' + k); g || (h += `<g class="tag ${d.open ? 'ng' : k ? 'ok' : 'hot'}" transform="translate(${b.x + 200} ${b.y + 24})"><rect x="-44" y="-11" width="88" height="22" rx="11"/><text y="5" style="font-size:13px">${d.open ? '開いている' : !q.length ? '錠なし' : k ? '🔒 施錠' : '🔓 解錠'}</text></g>`); }
    else if (b.panel) { const on = E.acOk(s, { box: d.id }); flash(d.id, on); h = tx(b.x + b.w - 14, b.y + 26, '⚡ AC 100 V → 主幹ブレーカ ' + (d.sw ? '入' : '切') + ' → 盤の中の電源へ', on ? 'ok' : 'ng', 'end'); }
    else for (const [l, dir] of [[b.L, -1], [b.R, 1]]) for (const gr of l) { const i = inside(s, d, gr, dir), y0 = gr.l[0].y - 11, hh = gr.l.length * ROW - 2; h += `<rect class="gb ${flash(d.id + gr.g + dir, i.key) ? 'chg' : ''}" x="${dir < 0 ? b.x + 3 : b.x + b.w - SIDE - 1}" y="${y0}" width="${SIDE - 2}" height="${hh}" rx="5"/>` + gr.l.map(q => `<g class="tn ${q.u.length ? '' : 'nu'} ${o.port === d.id + '.' + q.k ? 'pt' : ''}" data-port="${d.id}.${q.k}"><rect class="th" x="${dir < 0 ? q.x - 10 : q.x - 88}" y="${q.y - ROW / 2}" width="98" height="${ROW}"/><rect x="${q.x - 6}" y="${q.y - 6}" width="12" height="12" rx="2.5" style="fill:${q.u.length ? CAT.COL[q.cl] || '#8d97a3' : '#fff'}"/><text x="${q.x - dir * 12}" y="${q.y + 4.5}" text-anchor="${dir < 0 ? 'start' : 'end'}">${esc(q.n.replace('ソレノイド', 'コイル'))}</text>${q.u.length > 1 ? `<circle class="jn" cx="${q.x + dir * G}" cy="${q.y}" r="4"/>` : ''}</g>`).join('') + i.svg; }
    if (d.ty === 'btn') h += `<g class="tap" transform="translate(${b.x + b.w - 34} ${b.y + HEAD + ROW - 4})">${`<circle r="21" fill="${d.press > 0 ? '#1b5e20' : '#2e9e50'}" stroke="#17652f" stroke-width="${d.press > 0 ? 5 : 2}"/><text y="5" text-anchor="middle" style="fill:#fff;font-size:13px;font-weight:700">押す</text>`}</g>`; 
    return `<g class="dev mb ${b.door ? 'dr' : b.panel ? 'pn' : ''} ${o.cls(d)}" data-id="${d.id}"><rect class="halo" x="${b.x - 7}" y="${b.y - 7}" width="${b.w + 14}" height="${b.h + 14}" rx="13"/><rect class="ring" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="8"/><text class="hd" x="${b.x + 12}" y="${b.y + 20}">${esc(d.n)}</text>${g ? `<g class="tag ${g[0]}" transform="translate(${b.x + 10 + tl / 2} ${b.y + 34})"><rect x="${-tl / 2}" y="-8" width="${tl}" height="16" rx="8"/><text y="4">${g[1]}</text></g>` : ''}${h}${nums.map((z, i) => `<g class="no ${z[1] ? '' : 'ng'}" transform="translate(${b.x + b.w - 14 - (nums.length - 1 - i) * 21} ${b.y + 2})"><circle r="10"/><text y="4">${z[0]}</text></g>`).join('')}</g>`; }).join('');
}
const at = (v, u) => { const l = v.slice(1).map((q, i) => Math.abs(q[0] - v[i][0]) + Math.abs(q[1] - v[i][1])); let r = u * l.reduce((a, b) => a + b, 0); for (let i = 0; i < l.length; i++) { if (r <= l[i] || i === l.length - 1) { const k = l[i] ? Math.min(1, r / l[i]) : 0; return [v[i][0] + (v[i + 1][0] - v[i][0]) * k, v[i][1] + (v[i + 1][1] - v[i][1]) * k]; } r -= l[i]; } return v[0]; };
/* 送られている知らせ。RS-485 は D＋ の線の上、LAN は LAN の線の上を動く */
function packets(s, al, o) {
  const P = layout(s), t = s.t + al, w = id => { const c = s.cab.find(q => q.id === id), l = c ? P.wires.filter(j => j.c === id) : []; return l.find(j => c.k !== 'lan' && (c.w[j.i] || []).slice(1).some(k => /^A\d/.test(k))) || l[0]; };
  return s.msgs.filter(m => m.path && m.path.length).map(m => { const f = Math.max(0, Math.min(.999, (t - m.t0) / (m.t1 - m.t0))) * m.path.length, i = Math.floor(f), j = w(m.path[i][0]); if (!j) return ''; const p = at(j.v, m.path[i][1] > 0 ? f - i : 1 - f + i), r = m.k === 'lan' ? 'lan' : 'bus', l = (r === 'lan' ? '✉ ' : '〰 ') + m.lab, wd = l.length * 13 + 14; return `<g class="pk ${r} ${o.layer && o.layer !== r ? 'dim' : ''}" transform="translate(${p[0].toFixed(1)} ${p[1].toFixed(1)})"><rect class="${r}" x="${-wd / 2}" y="-14" width="${wd}" height="28" rx="${r === 'lan' ? 4 : 14}"/><text y="5" style="font-size:14px">${esc(l)}</text></g>`; }).join('');
}
window.MULTI = { layout, bounds, wires, boxes, packets, unmap, doorAt, boxAt, mid, owner: own, pin: p => { pinned = p; } };
})();
