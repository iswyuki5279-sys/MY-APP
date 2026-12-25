/* ACCESS LAB 計算部 第2版（SPEC §2）。機器と配線の「つながり」だけから結果を計算する。画面には依存しない。
   順序：①電気 → ②錠と扉 → ③接点・通信 → ④端末の判断 → ⑤リレー → ① */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(require('./catalog.js'), require('./access.js')); else root.ENG = make(root.CAT, root.ACC); })(this, function (CAT, ACC) {
'use strict';
const T = CAT.T, clone = o => JSON.parse(JSON.stringify(o)), f1 = n => (Math.abs(n) < .05 ? 0 : n).toFixed(1);
const PEOPLE = [
  { id: 1, n: '佐藤', r: '社員', cred: ['face', 'finger', 'card', 'mobile', 'pin'], exp: false },
  { id: 2, n: '鈴木', r: '社員', cred: ['face', 'finger', 'card'], exp: false },
  { id: 3, n: '高橋', r: '来客', cred: ['qr', 'card'], exp: false },
  { id: 4, n: '田中', r: '退職者', cred: ['face', 'finger', 'card', 'pin'], exp: true }
];
const ANY = ['face', 'finger', 'card', 'mobile', 'qr', 'pin'];
function fresh() { return AC.fill({ v: 2, t: 0, seq: 0, lat: .5, mains: true, dev: {}, cab: [], msgs: [], ev: [], flow: [], srv: { dev: {}, sl: {}, doors: [], users: clone(PEOPLE), dirty: {}, log: [] } }); }
const ty = d => T[d.ty], D = (s, id) => s.dev[id], list = (s, p) => Object.values(s.dev).filter(p);
const vr = d => (ty(d).vars[d.va || 0] || ['', {}])[1];
const poeOf = d => vr(d).poe || (ty(d).poe || null), credOf = d => (ty(d).cred || []).concat(vr(d).cred || []);
const split = t => { const i = t.indexOf('.'); return [t.slice(0, i), t.slice(i + 1)]; };
const nm = (s, id) => s.dev[id] ? s.dev[id].n : '（撤去済み）';

/* ---- 設置と配線 ---- */
function add(s, type, x, y, o) {
  const t = T[type], id = 'd' + (++s.seq); let k = 1; const names = new Set(list(s, d => d.ty === type).map(d => d.n)); while (names.has(k > 1 ? t.n + ' ' + k : t.n)) k++;
  const d = { id, ty: type, x, y, n: k > 1 ? t.n + ' ' + k : t.n, va: 0 };
  if (t.reader || t.ctrl || t.slave) Object.assign(d, { on: false, boot: 0, term: false, relay: Array(t.relays).fill(false), img: {}, owner: null });
  if (t.host) Object.assign(d, { rs: 'default', net: { dhcp: true, ip: '192.168.10.' + (50 + s.seq), mask: '255.255.255.0', gw: '192.168.10.1', port: 51211, d2s: false, srvIp: '', srvPort: 51212 }, users: [], doors: [], sl: [], drt: {}, q: [] });
  if (t.reader) Object.assign(d, { side: 'out', lcd: '', lcdT: -9, lcdOk: 0 });
  if (t.psu) Object.assign(d, { sw: false, ups: t.ups || 'none', trip: false });
  if (t.box) d.sw = true; if (t.tb) d.bar = Array(t.tb - 1).fill(false);
  if (t.lcu) Object.assign(d, { sw: true, ups: 'none', kind: 'ue', trip: false, un: false, pulse: 0, pt: 0 });
  if (t.sw || t.rt || type === 'pc') d.ups = 'none';
  if (t.sw === 8 && t.pse) d.pse = t.pse;
  if (t.rt) Object.assign(d, { a: '192.168.10.1', b: '192.168.20.1', dhcp: true });
  if (type === 'pc') d.net = { ip: '192.168.10.10', mask: '255.255.255.0', gw: '192.168.10.1', port: 51212, fw: false };
  if (type === 'door') Object.assign(d, { open: false, jam: false, wait: false });
  if (t.lock) Object.assign(d, { fn: 'ue', panic: false, odd: false, cover: true, hold: true, dio: 'none', bolt: false, man: false, cur: 0 });
  if (type === 'btn') d.press = 0; if (type === 'fire') Object.assign(d, { on: false, kind: 'a' });
  if (mount(t)) { const q = list(s, z => z.ty === 'door').find(z => overDoor(z, x, y)); d.door = q ? q.id : null; }
  if (type === 'btn' || t.reader) { const ds = list(s, q => q.ty === 'door' && q !== d).sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y)); d.door = ds[0] ? ds[0].id : null; if (t.reader && ds[0]) d.side = x > ds[0].x + 20 ? 'in' : 'out'; }
  s.dev[id] = Object.assign(d, o); if (mount(t) && d.door) { const q = d.door; d.door = null; fit(s, id, q); }
  if (t.box) list(s, q => boxable(ty(q)) && !q.box && inBox(d, q.x, q.y)).forEach(q => stow(s, q.id, id)); else if (boxable(t)) { const q = d.box || (list(s, z => ty(z).box && inBox(z, x, y))[0] || {}).id; d.box = null; if (q) stow(s, id, q); } return id;
}
/* 錠とドアセンサーを扉に付ける・外す。はまっている錠だけが扉を押さえる。位置は扉に合わせる */
const SLOT = { sw: [30, 0], pulse: [30, 0], mag: [30, -85], sen: [-40, -85] }, mount = t => !!(t.lock || t.mount), slot = d => ty(d).lock || 'sen', overDoor = (q, x, y) => Math.abs(q.x - x) < T.door.w / 2 + 6 && Math.abs(q.y - y) < T.door.h / 2 + 12;
/* 電源盤：しまえる機器だけを、重ならない所に入れる。盤を動かすと中の機器も動く */
const boxable = t => !!(t.psu || t.lcu || t.tb || t.cat === 'unit' || t.ctrl || t.sw || t.rt), inBox = (b, x, y) => Math.abs(b.x - x) < ty(b).w / 2 && Math.abs(b.y - y) < ty(b).h / 2;
function stow(s, id, bid) {
  const d = D(s, id), b = bid && D(s, bid); if (!b) { if (d.box) ev(s, d.n + 'を電源盤から出した', '', id); d.box = null; return ''; } const t = ty(d), B = ty(b), mx = Math.max(0, (B.w - t.w) / 2 - 12), my = Math.max(0, (B.h - t.h) / 2 - 20), cl = (v, m) => Math.round(Math.max(-m, Math.min(m, v)) / 10) * 10, o = list(s, q => q.box === bid && q !== d), hit = (x, y) => o.some(q => Math.abs(b.x + x - q.x) < (t.w + ty(q).w) / 2 + 6 && Math.abs(b.y + y - q.y) < (t.h + ty(q).h) / 2 + 24);
  const X = cl(d.x - b.x, mx), Y = cl(d.y - b.y, my); let best = null, bz = 1e9; for (let y = -my; y <= my; y += 10) for (let x = -mx; x <= mx; x += 10) { const p = cl(x, mx), q = cl(y, my), z = Math.hypot(p - X, q - Y); if (z < bz && !hit(p, q)) { bz = z; best = [p, q]; } }
  if (!best) return b.n + 'に空きがない'; if (d.box !== bid) ev(s, d.n + 'を' + b.n + 'に入れた', '', id); d.box = bid; d.bo = best; seat(s); return '';
}
function seat(s) { for (const d of list(s, q => q.box)) { const b = D(s, d.box); if (!b) d.box = null; else { d.x = b.x + d.bo[0]; d.y = b.y + d.bo[1]; } } for (const l of list(s, d => mount(ty(d)) && d.door)) { const q = D(s, l.door); if (!q) { l.door = null; continue; } const o = SLOT[slot(l)]; l.x = q.x + o[0]; l.y = q.y + o[1]; } return s; }
function fit(s, id, dr) {
  const l = D(s, id), q = dr && D(s, dr), m = x => slot(x) === 'mag' ? 1 : slot(x) === 'sen' ? 2 : 0; if (!q) { if (l.door) ev(s, l.n + 'を扉から外した', '', id); l.door = null; if (ty(l).lock) l.bolt = false; return ''; }
  const o = list(s, d => mount(ty(d)) && d.door === dr).find(x => x !== l && m(x) === m(l)); if (o) return q.n + 'には、もう「' + o.n + '」が付いている'; if (l.door !== dr) ev(s, l.n + 'を' + q.n + 'に取り付けた', '', id); l.door = dr; seat(s); return '';
}
function remove(s, id) { s.cab = s.cab.filter(c => c.a !== id && c.b !== id); delete s.dev[id]; list(s, d => d.door === id).forEach(d => { d.door = null; }); list(s, d => d.box === id).forEach(d => { d.box = null; }); for (const k of ['dev', 'sl', 'dirty']) delete s.srv[k][id]; for (const k in s.srv.sl) if (s.srv.sl[k] === id) { delete s.srv.sl[k]; if (D(s, k)) D(s, k).owner = null; } list(s, d => d.sl).forEach(d => { d.sl = d.sl.filter(x => x !== id); }); }
const lanPorts = d => { const t = ty(d); return t.sw ? Array.from({ length: t.sw }, (_, i) => String(i + 1)) : t.rt ? ['A', 'B'] : t.lan ? ['LAN'] : []; };
const usedPort = (s, id, p) => s.cab.some(c => c.k === 'lan' && ((c.a === id && c.pa === p) || (c.b === id && c.pb === p)));
const freePort = (s, id, want) => { const p = lanPorts(D(s, id)); return want && p.includes(want) && !usedPort(s, id, want) ? want : p.find(q => !usedPort(s, id, q)); };
const near = (a, b) => a.box && a.box === b.box ? 1 : 10;   // 盤の中の線は短い
/* 端子台の中のつながり：同じ番号の左右と、短絡バー */
const jump = d => { const n = ty(d).tb; if (!n) return []; const o = []; for (let i = 1; i <= n; i++) { o.push(['a' + i, 'b' + i]); if (i < n && d.bar[i - 1]) o.push(['a' + i, 'a' + (i + 1)]); } return o; };
/* ケーブルを 1 本引く。o：{k:'lan',len} か {k:'cpev',d,p,sh,len}。失敗は {err} */
function lay(s, a, b, o) {
  if (a === b) return { err: '同じ機器どうしはつなげない' }; const da = D(s, a), db = D(s, b);
  if (o.k === 'lan') {
    for (const d of [da, db]) if (!lanPorts(d).length) return { err: d.n + 'に LAN ポートはない' + (ty(d).reader || ty(d).slave ? '（RS-485 でつなぐ子機）' : '') };
    const pa = freePort(s, a, o.pa), pb = freePort(s, b, o.pb); if (!pa || !pb) return { err: (!pa ? da : db).n + 'に空いている LAN ポートがない' };
    const c = { id: 'c' + (++s.seq), k: 'lan', a, b, pa, pb, len: o.len || near(da, db) }; s.cab.push(c); return { c };
  }
  for (const d of [da, db]) if (!ty(d).terms.length) return { err: d.n + 'に CPEV をつなぐ端子はない' };
  const m = o.m || 'cpev', W = CAT.WIRE[m], c = { id: 'c' + (++s.seq), k: 'cpev', m, d: o.d || W.d0, p: W.p.find(n => n >= (o.p || W.p0)) || W.p[W.p.length - 1], sh: !!o.sh && !!W.sh, a, b, len: o.len || near(da, db), w: [] }; s.cab.push(c); return { c };
}
/* 芯を端子へ。ta は c.a 側、tb は c.b 側の端子名 */
function join(s, c, ta, tb, core) {
  const used = new Set(c.w.map(w => w[0])); let k = core; if (k == null) { k = 0; while (used.has(k)) k++; }
  if (k >= c.p * 2 || used.has(k)) return '空いている芯がない（' + c.p * 2 + ' 芯）。芯の多いケーブルに替えるか、もう 1 本引く';
  if (c.w.some(w => w[1] === ta && w[2] === tb) && core == null) { /* 並列は許可（電圧降下を減らす） */ }
  c.w.push([k, ta, tb]); return '';
}
const wireOf = c => CAT.WIRE[c.m || 'cpev'], ohm = c => wireOf(c).r[c.d] * c.len / 1000 + .01;
const spec = c => { if (c.k === 'lan') return 'UTP'; const W = wireOf(c), m = c.m || 'cpev', n = W.c ? c.p * 2 + 'C' : c.p + 'P'; return m === 'cpev' ? 'CPEV' + (c.sh ? '-S' : '') + ' ' + (c.d === .65 ? '0.65' : c.d.toFixed(1)) + '-' + n : m === 'ae' ? 'AE ' + c.d.toFixed(1) + '-' + n : 'AWG' + c.d + (m === 'tp' ? (c.sh ? ' シールド' : '') + ' ツイスト' : '') + '-' + n; };
/* 芯 i の色。[色名, 白との 2 色か] */
const coreCol = (c, i) => { const k = wireOf(c).core; return k ? [k[i % k.length], false] : [CAT.PAIR[Math.floor(i / 2)], i % 2 === 1]; };
/* 2 台をつなぐのに合う線種 */
function suit(s, a, b) { const t = [ty(D(s, a)), ty(D(s, b))], has = f => t.some(f); if (has(x => x.id === 'fire')) return 'ae'; if (has(x => x.lock || x.lcu || /^(btn|sen)$/.test(x.id))) return 'cpev'; if (has(x => x.tb) && has(x => x.psu || x.v)) return 'pw'; if (has(x => x.psu)) return t.some(x => x.v) && !(t.some(x => x.psu === 24) && t.some(x => x.relays && !x.host && x.v[1] < 24)) ? 'pw' : 'cpev'; return 'tp'; }
const cut = (s, id) => { s.cab = s.cab.filter(c => c.id !== id); };
/* 標準の結線（学習の手本・シミュレータの「自動で結線」） */
function plan(s, a, b) {
  const da = D(s, a), db = D(s, b), A = ty(da), B = ty(db), flip = l => l && l.map(x => [x[1], x[0]]);
  const one = (x, y, X, Y, dx, dy) => {
    if (Y.tb) {                                          // 端子台：電源があればそこへ、なければ空いている番号へ
      if (X.tb) return null; const sd = X.psu ? 'a' : 'b', used = k => s.cab.some(c => c.k === 'cpev' && ((c.a === dy.id && c.w.some(w => w[1] === k)) || (c.b === dy.id && c.w.some(w => w[2] === k)))), N = Array.from({ length: Y.tb }, (_, i) => i + 1), free = N.filter(i => !used('a' + i) && !used('b' + i)), fed = (q, lo, hi) => { const m = i => Object.keys(net(s, dy.id + '.a' + i).seen).map(split).find(z => z[1] === q && D(s, z[0]) && ty(D(s, z[0])).psu >= lo && ty(D(s, z[0])).psu <= hi); return N.find(m); }, go = l => l.length <= free.length ? l.map((k, i) => [k, sd + free[i]]) : null;
      if (X.psu) return go(['+', '-']); if (X.v) { const p = fed('+', X.v[0], X.v[1]), n = fed('-', X.v[0], X.v[1]); return p && n && !net(s, dx.id + '.P+').cabs.size ? [['P+', 'b' + p], ['P-', 'b' + n]] : X.terms.some(q => q[0] === 'A0') ? go(['A0', 'B0', 'G0'].filter(k => X.terms.some(q => q[0] === k))) : null; }
      if (X.lock) { const p = fed('+', 20, 28); return p ? [['S+', 'b' + p]].concat(free.length ? [['S-', 'b' + free[0]]] : []) : go(['S+', 'S-']); } return /^(btn|sen|fire)$/.test(X.id) ? go(['1', '2']) : null;
    }
    if (X.tb) return null;
    if (X.psu && Y.v) return [['+', 'P+'], ['-', 'P-']];
    if (X.host && Y.slave && !Y.ctrl) { const n = X.ports || 1, free = i => !s.cab.some(c => c.k === 'cpev' && ((c.a === dx.id && c.w.some(w => w[1] === 'A' + i)) || (c.b === dx.id && c.w.some(w => w[2] === 'A' + i)))); let i = X.ctrl ? 1 : 0; while (i < n - 1 && !free(i)) i++; const l = [['A' + i, 'A0'], ['B' + i, 'B0']]; if (Y.terms.some(t => t[0] === 'G0') && X.terms.some(t => t[0] === 'G0')) l.push(['G' + i, 'G0']); return l; }
    if (X.slave && !X.host && Y.slave && !Y.host) return [['A0', 'A0'], ['B0', 'B0']].concat(X.terms.some(t => t[0] === 'G0') && Y.terms.some(t => t[0] === 'G0') ? [['G0', 'G0']] : []);
    const inUsed = (d, i) => s.cab.some(c => c.k === 'cpev' && ((c.a === d.id && c.w.some(w => w[1] === 'IN' + i)) || (c.b === d.id && c.w.some(w => w[2] === 'IN' + i)))), inFree = d => { for (let i = 0; i < ty(d).ins; i++) if (!inUsed(d, i)) return i; return -1; };
    if (/^(btn|sen|fire)$/.test(X.id) && Y.lcu) return X.id === 'fire' ? [['1', 'FI'], ['2', 'FC']] : X.id === 'btn' ? [['1', 'UN'], ['2', 'UC']] : [['1', 'DR1'], ['2', 'DR2']];
    if (/^(btn|sen|fire)$/.test(X.id) && Y.ins) { const i = X.id === 'btn' && Y.id === 'sio2' ? 0 : X.id === 'sen' && Y.id === 'sio2' ? 1 : inFree(dy); return i < 0 ? null : [['1', 'IN' + i], ['2', 'IG']]; }
    if (X.lock && Y.lcu) return X.lock === 'mag' ? [['S+', 'SOL+'], ['S-', 'SOL-']] : [['S+', 'SOL+'], ['S-', 'SOL-'], ['D1', 'DR1'], ['D2', 'DR2'], ['L1', 'LK1'], ['L2', 'LK2']];
    if (X.lcu && Y.relays) return [['UN', 'NO0'], ['UC', 'COM0']];
    if (X.lock && Y.relays) { const l = [['S-', (X.lock === 'mag' || dx.fn === 'us' ? 'NC' : 'NO') + relFree(s, dy)]], i = Y.id === 'sio2' ? (inUsed(dy, 1) ? -1 : 1) : inFree(dy); if (X.lock !== 'mag' && Y.ins && i >= 0 && !list(s, q => q.ty === 'sen' && q.door === dx.door).length) l.push(['D1', 'IN' + i], ['D2', 'IG']); return l; }
    if (X.psu && Y.lock) return [['+', 'S+']]; if (X.psu && Y.relays) return [['-', 'COM0']];
    return null;
  };
  /* 錠用電源 − → リレー COM は、電源の役目で決まるので plan では P± を優先し、relayCom を別に用意 */
  return one(a, b, A, B, da, db) || flip(one(b, a, B, A, db, da));
}
function relFree(s, d) { const n = ty(d).relays; for (let i = 0; i < n; i++) if (!s.cab.some(c => c.k === 'cpev' && ((c.a === d.id && c.w.some(w => w[1] === 'NC' + i || w[1] === 'NO' + i)) || (c.b === d.id && c.w.some(w => w[2] === 'NC' + i || w[2] === 'NO' + i))))) return i; return 0; }
function wire(s, a, b, pairs, o) { const r = lay(s, a, b, Object.assign({ k: 'cpev', m: pairs.some(p => /^(NO|NC|COM)\d/.test(p[0]) || /^(NO|NC|COM)\d/.test(p[1])) ? 'cpev' : suit(s, a, b), p: Math.max(1, Math.ceil(pairs.length / 2)), len: 10 }, o)); if (r.err) throw Error(r.err); pairs.forEach(p => { const e = join(s, r.c, p[0], p[1]); if (e) throw Error(e); }); return r.c; }

/* ---- 記録 ---- */
function ev(s, m, k, id) { s.ev.push({ t: s.t, m, k: k || '', id }); if (s.ev.length > 400) s.ev.shift(); }
const story = (s, ti) => { s.flow = []; s.story = ti; s.storyT = s.t; };
function fl(s, ic, m, ok, id) { if (s.t - (s.storyT || 0) > 25) return; const l = s.flow[s.flow.length - 1]; if (l && l.m === m) return; if (s.flow.length < 14) s.flow.push({ t: s.t, ic, m, ok: ok !== false, id }); }
function dlog(s, h, m, k, x) { const e = { t: s.t, dev: h.id, m, k: k || '' }; if (x) e.x = x; ev(s, h.n + '：' + m, k, h.id); const p = lanMsg(s, h, 'up', '記録', m, { log: e }); if (!p) h.q.push(e); }
function send(s, k, from, to, path, lab, det, act, lat) { s.msgs.push({ id: ++s.seq, k, from, to, path, lab, det, act, t0: s.t, t1: s.t + (lat || s.lat) }); }

/* ---- ① 電気 ---- */
const brk = (s, d) => { const b = d.box && D(s, d.box); return !b || b.sw; };   // 電源盤の主幹ブレーカ
const acOk = (s, d) => (s.mains && brk(s, d)) || d.ups === 'ok';
const psuLive = (s, d) => !!d.sw && !d.trip && acOk(s, d);
const swOf = d => (d.ty === 'sen' || ty(d).lock) ;
function doorOpen(s, d) { const q = D(s, d.door); return q ? q.open : true; }
function gauss(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) { let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r; if (p !== i) { const q = A[i]; A[i] = A[p]; A[p] = q; const u = b[i]; b[i] = b[p]; b[p] = u; }
    const Ai = A[i], nz = []; for (let c = i; c < n; c++) if (Ai[c]) nz.push(c);
    for (let r = i + 1; r < n; r++) { const Ar = A[r]; if (!Ar[i]) continue; const f = Ar[i] / Ai[i]; for (const c of nz) Ar[c] -= f * Ai[c]; b[r] -= f * b[i]; } }
  const x = new Array(n); for (let i = n - 1; i >= 0; i--) { let v = b[i]; for (let c = i + 1; c < n; c++) if (A[i][c]) v -= A[i][c] * x[c]; x[i] = v / A[i][i]; } return x;
}
const cache = new Map();
/* 電気に関わる状態だけを抜き出した鍵。同じなら計算し直さない */
function sig(s) {
  let k = s.mains ? 'M' : 'm'; for (const id in s.dev) { const d = s.dev[id], t = T[d.ty]; k += '|' + id + d.ty; if (t.psu) k += psuLive(s, d); else if (t.v) k += (d.on ? 1 : 0) + (poeLive(s, d) ? 'E' : '') + ':' + d.relay.map(Number).join(''); else if (t.lock) k += d.dio + d.bolt + doorOpen(s, d); else if (d.ty === 'sen') k += doorOpen(s, d); else if (d.ty === 'btn') k += d.press > 0; else if (d.ty === 'fire') k += d.on + d.kind; else if (t.lcu) k += psuLive(s, d) + ':' + d.pulse; else if (t.tb) k += d.bar.map(Number).join(''); }
  for (const c of s.cab) if (c.k === 'cpev') k += '/' + c.id + c.m + c.d + ',' + c.len + c.a + c.b + c.w.join(';'); return k;
}
function solve(s) {
  const key = sig(s); if (cache.has(key)) return cache.get(key);
  const idx = {}, nodes = []; for (const id in s.dev) for (const t of T[s.dev[id].ty].terms) { idx[id + '.' + t[0]] = nodes.length; nodes.push(id + '.' + t[0]); }
  const n = nodes.length, live = {}, on = {}, load = {}, diode = {}; for (const id in s.dev) { on[id] = !!s.dev[id].on; load[id] = 12; }
  let out = null, x = null;
  for (let it = 0; it < 16; it++) {
    const A = Array.from({ length: n }, () => new Float64Array(n)), b = new Array(n).fill(0); for (let i = 0; i < n; i++) A[i][i] = 1e-7;
    const R = (p, q, o) => { const i = idx[p], j = idx[q]; if (i === undefined || j === undefined) return; const g = 1 / o; A[i][i] += g; A[j][j] += g; A[i][j] -= g; A[j][i] -= g; };
    const S = (p, m, v, o) => { R(p, m, o); b[idx[p]] += v / o; b[idx[m]] -= v / o; };
    for (const c of s.cab) if (c.k === 'cpev') { const r = ohm(c); for (const w of c.w) R(c.a + '.' + w[1], c.b + '.' + w[2], r); }
    for (const id in s.dev) {
      const d = s.dev[id], t = T[d.ty], p = id + '.', H = k => idx[p + k] !== undefined;
      for (const j of jump(d)) R(p + j[0], p + j[1], .002);
      if (t.psu && psuLive(s, d)) S(p + '+', p + '-', t.psu, .05);
      if (t.v) {
        for (let i = 0; i < 5; i++) if (H('G' + i)) R(p + 'P-', p + 'G' + i, .005); if (H('IG')) R(p + 'P-', p + 'IG', .005);
        const a = t.a, o = load[id] >= 18 ? (a[24] ? 24 / a[24] : 12 / a[12]) : (a[12] ? 12 / a[12] : 24 / a[24]); R(p + 'P+', p + 'P-', o);
        if (on[id]) for (let i = 0; i < t.ins; i++) S(p + 'IN' + i, p + 'IG', 5, 4700);
        for (let i = 0; i < t.relays; i++) R(p + 'COM' + i, p + (on[id] && d.relay[i] ? 'NO' : 'NC') + i, .02);
      }
      if (t.lock) { R(p + 'S+', p + 'S-', t.ohm); if (t.lock !== 'mag') { if (!doorOpen(s, d)) R(p + 'D1', p + 'D2', .05); if (d.bolt) R(p + 'L1', p + 'L2', .05); } if (diode[id]) R(p + 'S+', p + 'S-', .05); }
      if (d.ty === 'sen' && !doorOpen(s, d)) R(p + '1', p + '2', .05);
      if (d.ty === 'btn' && d.press > 0) R(p + '1', p + '2', .05);
      if (d.ty === 'fire' && d.on === (d.kind === 'a')) R(p + '1', p + '2', .05);
      if (t.lcu) { R(p + 'UC', p + 'FC', .005); R(p + 'UC', p + 'DR2', .005); R(p + 'UC', p + 'LK2', .005); if (psuLive(s, d)) { for (const k of ['UN', 'FI', 'DR1', 'LK1']) S(p + k, p + 'UC', 5, 4700); if (d.pulse) S(p + 'SOL+', p + 'SOL-', 24 * d.pulse, .3); } }
    }
    x = gauss(A, b); const V = (p, q) => x[idx[p]] - x[idx[q]]; let again = false; const I = {}, trip = [];
    for (const id in s.dev) {
      const d = s.dev[id], t = T[d.ty], p = id + '.';
      if (t.v) { const v = V(p + 'P+', p + 'P-'), k = v >= 18 ? 24 : 12, u = v >= t.v[0] && v <= t.v[1]; if (k !== load[id]) { load[id] = k; again = true; } if (u !== on[id] && !(on[id] && poeLive(s, d))) { on[id] = u || poeLive(s, d); if (on[id] !== !!(out && out.on[id])) again = true; } }
      if (t.lock && d.dio !== 'none') { const v = V(p + 'S+', p + 'S-') * (d.dio === 'ok' ? -1 : 1), c = diode[id] ? v > 0 : v > .7; if (c !== !!diode[id]) { diode[id] = c; again = true; } }
      if (t.psu) { I[id] = psuLive(s, d) ? (t.psu - V(p + '+', p + '-')) / .05 : 0; if (I[id] > t.max * 1.2) trip.push(id); }
      if (t.lcu && d.pulse && psuLive(s, d)) { I[id] = Math.abs(24 * d.pulse - V(p + 'SOL+', p + 'SOL-')) / .3; if (I[id] > 2) trip.push(id); }
    }
    out = { idx, x, I, on: Object.assign({}, on), trip, dio: Object.assign({}, diode) }; if (!again) break;
  }
  if (cache.size > 400) cache.clear(); cache.set(key, out); return out;
}
const volt = (s, a, b) => { const e = solve(s); return (e.x[e.idx[a]] || 0) - (e.x[e.idx[b]] || 0); };
const coreI = (s, c, w) => volt(s, c.a + '.' + w[1], c.b + '.' + w[2]) / ohm(c);    // a→b を正とする

/* ---- LAN と PoE ---- */
const netLive = (s, d) => ty(d).sw || ty(d).rt || d.ty === 'pc' ? acOk(s, d) : true;
const lanOf = (s, id, p) => s.cab.filter(c => c.k === 'lan' && c.len <= 100 && ((c.a === id && (!p || c.pa === p)) || (c.b === id && (!p || c.pb === p))));
function poeSrc(s, d) {
  if (!poeOf(d)) return null; const c = lanOf(s, d.id)[0]; if (!c) return null; const h = D(s, c.a === d.id ? c.b : c.a);
  if (!ty(h).pse) return null; return { h, c, ok: acOk(s, h) && !(poeOf(d) === 'at' && (vr(h).pse || 'at') === 'af'), weak: poeOf(d) === 'at' && (vr(h).pse || 'at') === 'af' };
}
const poeLive = (s, d) => { const p = poeSrc(s, d); return !!(p && p.ok); };
/* 同じ L2 の中をたどる。戻り値は通ったケーブルの列、届かなければ null */
function l2(s, a, pa, b, pb) {
  const q = [[a, pa, []]], seen = new Set(); while (q.length) { const [id, p, path] = q.shift(); for (const c of lanOf(s, id, p)) { if (seen.has(c.id)) continue; seen.add(c.id); const fw = c.a === id, o = fw ? c.b : c.a, op = fw ? c.pb : c.pa, np = path.concat([[c.id, fw ? 1 : -1]]); if (o === b && (!pb || op === pb)) return np; const od = D(s, o); if (ty(od).sw && acOk(s, od)) lanPorts(od).forEach(k => { if (k !== op) q.push([o, k, np]); }); } } return null;
}
const ipn = a => { const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec((a || '').trim()); if (!m) return null; const p = m.slice(1).map(Number); return p.some(x => x > 255) ? null : ((p[0] << 24 | p[1] << 16 | p[2] << 8 | p[3]) >>> 0); };
const maskOk = m => { const n = ipn(m); if (!n) return false; const i = (~n) >>> 0; return ((i + 1) & i) >>> 0 === 0; };
const same = (a, b, m) => ((ipn(a) & ipn(m)) >>> 0) === ((ipn(b) & ipn(m)) >>> 0);
const pcOf = s => list(s, d => d.ty === 'pc')[0], up = d => d.on && d.boot <= 0;
const rtIfs = s => list(s, d => ty(d).rt && acOk(s, d)).flatMap(r => [[r, 'A', r.a], [r, 'B', r.b]]);
function ipOf(s, d) {
  if (d.ty === 'pc') return acOk(s, d) ? { ip: d.net.ip, mask: d.net.mask, gw: d.net.gw, how: '固定' } : null;
  if (!up(d)) return null; const n = d.net; if (!n.dhcp) return { ip: n.ip, mask: n.mask, gw: n.gw, how: '固定' };
  for (const [r, p, g] of rtIfs(s)) if (r.dhcp && ipn(g) !== null && l2(s, d.id, 'LAN', r.id, p)) return { ip: g.replace(/\.\d+$/, '.' + (100 + (+d.id.slice(1) % 100))), mask: '255.255.255.0', gw: g, how: 'DHCP' };
  return { ip: '169.254.77.' + (2 + +d.id.slice(1) % 200), mask: '255.255.0.0', gw: '', how: '自動（DHCP なし）' };
}
function hop(s, X, x, Y, y) {                     // 1 方向の経路。{path} か {why}
  if (ipn(x.ip) === null || !maskOk(x.mask)) return { why: X.n + 'の IP アドレスかサブネットマスクの形が正しくない' }; if (ipn(y.ip) === null) return { why: '宛先の IP アドレスが正しくない' };
  if (same(x.ip, y.ip, x.mask)) { const p = l2(s, X.id, 'LAN', Y.id, 'LAN'); return p ? { path: p } : { why: X.n + 'は' + Y.n + 'を同じネットワークと判断したが、LAN がつながっていない' }; }
  if (!x.gw) return { why: X.n + 'から見て' + Y.n + '（' + y.ip + '）は別のネットワーク。ゲートウェイが未設定' };
  const ifs = rtIfs(s), g = ifs.find(i => i[2] === x.gw); if (!g) return { why: X.n + 'のゲートウェイ ' + x.gw + ' にルーターがいない' };
  const p1 = same(x.ip, x.gw, x.mask) && l2(s, X.id, 'LAN', g[0].id, g[1]); if (!p1) return { why: X.n + 'からゲートウェイ ' + x.gw + ' に届かない' };
  const o = ifs.find(i => i[0] === g[0] && same(i[2], y.ip, '255.255.255.0')); if (!o) return { why: 'ルーターは ' + y.ip + ' への道を知らない' };
  const p2 = l2(s, o[0].id, o[1], Y.id, 'LAN'); return p2 ? { path: p1.concat(p2) } : { why: 'ルーターの先に' + Y.n + 'がいない' };
}
function reach(s, d) {
  const pc = pcOf(s); if (!pc) return { why: 'サーバー（BioStar X）がない' }; if (!d.on) return { why: d.n + 'の電源が入っていない' }; if (d.boot > 0) return { why: d.n + 'が起動中' }; if (!acOk(s, pc)) return { why: 'サーバーが停電している' };
  const lk = lanOf(s, d.id)[0], raw = s.cab.find(c => c.k === 'lan' && (c.a === d.id || c.b === d.id)); if (!lk) return { why: raw ? 'LAN ケーブルが 100 m を超えている' : d.n + 'に LAN ケーブルが挿さっていない' }; if (!lanOf(s, pc.id)[0]) return { why: 'サーバーに LAN ケーブルが挿さっていない' };
  const x = ipOf(s, d), y = ipOf(s, pc); const dup = list(s, q => q !== d && (q.ty === 'pc' || (ty(q).lan && q.net))).find(q => { const z = ipOf(s, q); return z && z.ip === x.ip; }) || (rtIfs(s).find(i => i[2] === x.ip) || [])[0]; if (dup) return { why: 'IP アドレスが重複：' + d.n + 'と' + dup.n + 'が同じ ' + x.ip };
  const a = hop(s, pc, y, d, x); if (!a.path) return a; const b = hop(s, d, x, pc, y); if (!b.path) return { why: '行きは届くが返事が戻れない。' + b.why }; return { ok: true, ip: x, down: a.path, up: b.path };
}
function conn(s, d) {
  const r = reach(s, d); if (!r.ok) return r; const n = d.net, pc = pcOf(s), g = s.srv.dev[d.id];
  if (n.d2s) { if (n.srvIp !== pc.net.ip) return { why: '端末に入れたサーバーの IP（' + (n.srvIp || '空欄') + '）が違う' }; if (+n.srvPort !== +pc.net.port) return { why: '端末に入れたサーバーのポートが違う' }; if (!pc.net.fw) return { why: 'サーバーのファイアウォールが TCP ' + pc.net.port + ' の受信を止めている' }; return Object.assign({}, r, { wait: !g }, g && !g.d2s ? { ok: false, why: '登録の向きが違う' } : {}); }
  if (!g) return { why: 'BioStar X に未登録', path: r }; if (g.d2s) return { why: '端末の設定が「サーバー → 端末」に変わっている' };
  if (g.ip !== r.ip.ip) return { why: '登録した IP（' + g.ip + '）と今の IP（' + r.ip.ip + '）が違う' }; if (+g.port !== +n.port) return { why: '登録したポート（' + g.port + '）と端末のポート（' + n.port + '）が違う' }; return r;
}
const online = (s, d) => { const c = conn(s, d); return !!(c.ok && !c.wait && s.srv.dev[d.id]); };
function lanMsg(s, d, dir, lab, det, act, lat) { const c = conn(s, d), pc = pcOf(s); if (!c.ok || c.wait || !s.srv.dev[d.id]) return false; const p = d.net.d2s ? pc.net.port : d.net.port, u = dir === 'up'; send(s, 'lan', u ? d.id : pc.id, u ? pc.id : d.id, u ? c.up : c.down, lab, { txt: det, src: (u ? c.ip.ip : pc.net.ip), dst: (u ? pc.net.ip : c.ip.ip), port: p }, act, lat); return true; }

function search(s) {                              // 同じ L2 だけに届く（UDP 51210 のブロードキャスト）
  const pc = pcOf(s); if (!pc || !acOk(s, pc)) return { why: 'サーバーが動いていない', l: [] }; const l = [];
  for (const d of list(s, q => ty(q).host && ty(q).lan)) { const p = l2(s, pc.id, 'LAN', d.id, 'LAN'); if (!p) continue; send(s, 'lan', pc.id, d.id, p, '検索', { txt: 'だれかいますか', src: pc.net.ip, dst: '255.255.255.255', port: 51210, udp: true }, null); if (up(d)) { l.push({ id: d.id, ip: ipOf(s, d).ip, port: d.net.port, reg: !!s.srv.dev[d.id] }); send(s, 'lan', d.id, pc.id, p.slice().reverse().map(q => [q[0], -q[1]]), '応答', { txt: d.n, src: ipOf(s, d).ip, dst: pc.net.ip, port: 51210, udp: true }, null, s.lat * 2); } }
  return { l, why: l.length ? '' : '見つからない。検索は同じ LAN の中だけに届く。端末の電源・LAN ケーブルを確認' };
}
function register(s, id, ip, port) { const d = D(s, id), r = reach(s, d); if (!r.ok) return r.why; if (d.net.d2s) return 'この端末は「端末 → サーバー」で接続する設定。接続待ちデバイスから追加する'; if (r.ip.ip !== ip || +port !== +d.net.port) return ip + ':' + port + ' に応答がない'; s.srv.dev[id] = { ip, port: +port, d2s: false }; after(s, d); return ''; }
function registerIp(s, ip, port) { const d = list(s, q => ty(q).host && ty(q).lan && up(q)).find(q => ipOf(s, q).ip === ip); return d ? register(s, d.id, ip, port) : ip + ' に応答がない'; }
const waiting = s => list(s, q => ty(q).host && ty(q).lan && q.net.d2s && conn(s, q).wait);
function addWaiting(s, id) { const c = conn(s, D(s, id)); if (!c.ok || !c.wait) return c.why || '接続待ちではない'; s.srv.dev[id] = { ip: c.ip.ip, port: D(s, id).net.port, d2s: true }; after(s, D(s, id)); return ''; }
function after(s, d) { d.users = []; d.doors = []; d.drt = {}; s.srv.dirty[d.id] = true; ev(s, d.n + 'を BioStar X に登録（端末内のユーザーは消去）', '', d.id); }
function unregister(s, id) { delete s.srv.dev[id]; const d = D(s, id); for (const k in s.srv.sl) if (s.srv.sl[k] === id) { delete s.srv.sl[k]; if (D(s, k)) D(s, k).owner = null; } if (d) d.sl = []; }

/* ---- RS-485 ---- */
/* 端子から芯だけをたどって、つながる端子とケーブルを集める */
function net(s, t0) { const seen = { [t0]: [] }, q = [t0], cabs = new Set(); while (q.length) { const t = q.shift(), [id, k] = split(t), dv = D(s, id); if (dv && ty(dv).tb) for (const j of jump(dv)) { const o = j[0] === k ? j[1] : j[1] === k ? j[0] : null; if (o && !seen[id + '.' + o]) { seen[id + '.' + o] = seen[t]; q.push(id + '.' + o); } } for (const c of s.cab) if (c.k === 'cpev') for (const w of c.w) { const o = c.a === id && w[1] === k ? c.b + '.' + w[2] : c.b === id && w[2] === k ? c.a + '.' + w[1] : null; if (!o) continue; cabs.add(c.id); if (!seen[o]) { seen[o] = seen[t].concat([[c.id, c.a === id && w[1] === k ? 1 : -1]]); q.push(o); } } } return { seen, cabs }; }
function link(s, m, d) {
  if (!m.on) return { why: m.n + 'の電源が入っていない' }; if (m.boot > 0) return { why: m.n + 'が起動中' }; if (!d.on) return { why: d.n + 'の電源が入っていない' }; if (d.boot > 0) return { why: d.n + 'が起動中' };
  let why = m.n + 'と' + d.n + 'の RS-485（TRXP・TRXN）がつながっていない';
  for (let i = 0; i < (ty(m).ports || 1); i++) { const p = net(s, m.id + '.A' + i), n = net(s, m.id + '.B' + i), a = d.id + '.A0', b = d.id + '.B0'; if (p.seen[b] && n.seen[a]) return { why: 'RS-485 の＋（TRXP）と−（TRXN）が逆' }; if (p.seen[a] && !n.seen[b]) why = 'TRXN がつながっていない'; if (!p.seen[a] && n.seen[b]) why = 'TRXP がつながっていない';
    if (p.seen[a] && n.seen[b]) { const len = s.cab.filter(c => p.cabs.has(c.id)).reduce((q, c) => q + c.len, 0); if (len > 1200) return { why: 'RS-485 が合計 1.2 km を超えている' }; if (m.rs === 'slave') return { why: m.n + 'の RS-485 が「子機」になっている' }; if (ty(d).host && d.rs !== 'slave') return { why: d.n + 'の RS-485 を「子機」にする' }; return { ok: true, path: p.seen[a], port: i, g: !!net(s, m.id + '.G' + i).seen[d.id + '.G0'] }; } }
  return { why };
}
/* 機種の組み合わせ（設置ガイドの制限） */
function compat(s, m, d) {
  const M = ty(m), S = ty(d), sl = m.sl.map(x => D(s, x)).filter(Boolean), fin = q => credOf(q).includes('finger'), nw = ['bs3', 'bs3m', 'fsf2'];
  if (!S.slave) return d.n + 'は子機にできない'; if ((M.id === 'fs2' && nw.includes(S.id)) || (S.id === 'fs2' && nw.includes(M.id))) return 'FaceStation 2 と ' + (M.id === 'fs2' ? S.n : M.n) + ' は、親機・子機の組み合わせにできない';
  if (sl.length >= (M.max || 31)) return '子機は最大 ' + (M.max || 31) + ' 台まで'; if (!M.ctrl && fin(d) && S.reader && sl.filter(q => ty(q).reader && fin(q)).length >= 7) return '指紋端末の子機は最大 7 台まで';
  if (S.id === 'fs2' && !M.ctrl) { if (fin(m)) return '指紋端末が親機のとき、FaceStation 2 は子機にできない'; if (M.id === 'fs2' && sl.some(q => q.ty === 'fs2')) return '子機にできる FaceStation 2 は 1 台だけ'; if (sl.some(q => ty(q).reader && fin(q))) return '指紋端末の子機がいるため、FaceStation 2 を追加できない'; }
  if (M.id === 'fs2' && sl.some(q => q.ty === 'fs2') && (S.id === 'om120' || (/^(sio2|dm20)$/.test(S.id) && sl.some(q => q.ty === S.id)))) return 'FaceStation 2 どうしの構成では、' + S.n + 'を' + (S.id === 'om120' ? '' : 'これ以上') + '追加できない';
  if (S.id === 'di24' && M.id !== 'cs20') return 'Door Interface は CoreStation 20 の増設用'; return '';
}
function searchSlave(s, mid) { const m = D(s, mid), l = [], no = []; if (!online(s, m)) return { l, no: [m.n + 'がサーバーと未接続'] }; for (const d of list(s, q => ty(q).slave && q !== m && !s.srv.sl[q.id] && !s.srv.dev[q.id])) { const n = net(s, d.id + '.A0').seen, touch = Array.from({ length: ty(m).ports || 1 }, (_, i) => i).some(i => n[m.id + '.A' + i] || n[m.id + '.B' + i]); const k = link(s, m, d); if (!k.ok) { if (touch || list(s, q => ty(q).slave).length <= 3) no.push(k.why); continue; } if (d.owner && d.owner !== mid) { no.push(d.n + 'は別の親機に登録されたまま。INIT で初期化する'); continue; } l.push(d.id); } return { l, no }; }
function addSlave(s, mid, id) { const m = D(s, mid), d = D(s, id), k = link(s, m, d); if (!k.ok) return k.why; const e = compat(s, m, d); if (e) return e; if (d.owner && d.owner !== mid) return d.n + 'は別の親機に登録されたまま'; s.srv.sl[id] = mid; d.owner = mid; m.sl.push(id); s.srv.dirty[mid] = true; ev(s, d.n + 'を' + m.n + 'の子機に登録', '', id); return ''; }
function removeSlave(s, id) { const m = D(s, s.srv.sl[id]); if (m) m.sl = m.sl.filter(x => x !== id); delete s.srv.sl[id]; if (D(s, id)) D(s, id).owner = null; }
const masterOf = (s, id) => { const m = s.srv.sl[id]; return m ? D(s, m) : ty(D(s, id)).host ? D(s, id) : null; };
const slOk = (s, m, id) => { const d = D(s, id); if (!d || d.owner !== m.id || !m.sl.includes(id)) return { why: nm(s, id) + 'が子機として登録されていない' }; return link(s, m, d); };
const group = (s, mid) => [mid, ...Object.keys(s.srv.sl).filter(k => s.srv.sl[k] === mid)];

/* ---- ドア設定（サーバー側） ---- */
/* bare＝画面の「ドアを追加」。アクセスレベルには入れない（本物と同じ）。ひな形・手本は、はじめのレベルに入れる */
function addDoor(s, entry, bare) { const e = D(s, entry), id = 'D' + (++s.seq), d = { id, n: 'ドア ' + (s.srv.doors.length + 1), entry, exit: '', relay: '', btn: '', btnSw: 'NO', btnLog: false, sen: '', senSw: 'NO', open: 3, close: false, held: 10, heldA: true, forcedA: true }; s.srv.doors.push(d); mark(s, d); if (!bare && s.srv.lv[0]) s.srv.lv[0].items.push([id, 'always']); return d; }
const mark = (s, d) => { const m = d.entry && D(s, d.entry) && masterOf(s, d.entry); if (m) s.srv.dirty[m.id] = true; };
const doorsOf = (s, mid) => s.srv.doors.filter(d => d.entry && D(s, d.entry) && (masterOf(s, d.entry) || {}).id === mid);
function sync(s, id) { const m = D(s, id); if (!online(s, m)) return m.n + 'と通信できないので送れない：' + (conn(s, m).why || ''); lanMsg(s, m, 'down', '設定', 'ドア設定とユーザー ' + s.srv.users.length + ' 人', { sync: { users: clone(s.srv.users), doors: clone(doorsOf(s, id)), ac: clone(AC.conf(s, id, doorsOf(s, id))) } }); s.srv.dirty[id] = false; return ''; }
const syncAll = s => { const r = []; for (const id in s.srv.dev) if (s.srv.dirty[id] !== false && D(s, id)) { const e = sync(s, id); if (e) r.push(e); } return r.join('／'); };
/* 遠隔操作（マニュアル：ドアの Unlock・Lock・Normalize・Clear Alarm） */
const CMD = { once: '開放（1 回）', unlock: '開放（ずっと）', unlockT: '開放（時間指定）', lock: '施錠（ずっと）', lockT: '施錠（時間指定）', none: '通常に戻す', clear: '警報を解除' };
function command(s, doorId, op, sec) { if (op === 'clear') s.srv.z.filter(z => z.k === 'fire' && z.on && z.scope === 'global' && z.doors.includes(doorId)).forEach(z => AC.op(s, z.id, 'clear')); const d = s.srv.doors.find(x => x.id === doorId), m = d && D(s, d.entry) && masterOf(s, d.entry); if (!m) return '入室デバイスがない'; story(s, '遠隔操作'); if (!lanMsg(s, m, 'down', CMD[op] + (/T$/.test(op) ? ' ' + sec + ' 秒' : ''), d.n, { op, door: doorId, sec: +sec || 10 })) return m.n + 'と通信できない'; return ''; }

/* ---- ④ 端末の判断 ---- */
const active = (v, sw) => (v <= 1) === (sw === 'NO');
const RT = m => id => m.drt[id] || (m.drt[id] = { until: -1, opened: null, openAt: 0, was: false, op: 'none', al: {}, btn: false, prev: false });
function say(d, m, ok, t) { d.lcd = m; d.lcdOk = ok; d.lcdT = t; }
function reason(s, m, d) {
  const r = RT(m)(d.id); if (r.zf) return { on: r.zf.on, why: '火災警報（最優先）' }; if (r.op === 'lock') return { on: false, why: '管理者が施錠中' }; if (r.op === 'unlock') return { on: true, why: '管理者が開放中' }; if (s.t < (r.once || -1)) return { on: true, why: '管理者が 1 回だけ開放' };
  const a = AC.hold(s, m, d); if (a) return a; if (s.t < r.until) return { on: true, why: '解錠時間 ' + d.open + ' 秒の間' }; return AC.hold2(s, m, d) || { on: false, why: '解錠の指示なし' };
}
function grant(s, m, d, txt, x) { const r = RT(m)(d.id); if (r.op === 'lock') { dlog(s, m, txt + '。管理者が施錠中なので解錠しない', 'ng'); fl(s, '⛔', '管理者が施錠中', false, m.id); return false; } r.until = s.t + d.open; r.was = false; dlog(s, m, txt + ' → 解錠', '', x); return true; }
/* どの認証情報を照合できるか */
function canMatch(m, rd, c) {
  const M = ty(m); if (m === rd) return '';
  if (M.ctrl) { if (c === 'face') return M.faceOnly === rd.ty ? '' : M.n + (M.faceOnly ? 'で顔照合できる子機は FaceStation 2 だけ' : 'は顔を照合できない'); return M.match.includes(c) ? '' : M.n + 'は' + CAT.CRED[c] + 'を照合できない'; }
  if (M.id === 'xp2' && !/card|mobile/.test(c)) return 'XPass 2 が親機のとき、使えるのはカードだけ'; if (M.id === 'xpq2' && !/card|mobile|qr/.test(c)) return 'XPass Q2 が親機のとき、使えるのはカードと QR だけ';
  return credOf(m).includes(c) || /card|mobile/.test(c) ? '' : '親機の ' + M.n + 'が' + CAT.CRED[c] + 'に対応していない';
}
function auth(s, rid, uid, c) {
  const rd = D(s, rid), u = PEOPLE.find(p => p.id === uid), who = u ? u.n : uid === 90 ? '警備カード' : '未登録の人', C = CAT.CRED[c]; story(s, who + '：' + C + ' → ' + rd.n);
  const no = m => { fl(s, '✕', m, false, rid); ev(s, rd.n + '：反応なし（' + m + '）', 'ng', rid); return m; };
  if (!rd.on) return no('電源が入っていない'); if (rd.boot > 0) return no('起動中'); if (!credOf(rd).includes(c)) return no('この機種は' + C + 'に対応していない');
  if (u && !ANY.includes(c)) return no('不明な認証情報'); fl(s, '👤', C + 'を読み取った', true, rid);
  const m = masterOf(s, rid); if (!m) { say(rd, '親機なし', 0, s.t); return no('子機専用。親機に登録しないと照合できない'); }
  if (m === rd) { decide(s, m, rd, uid, c); return ''; }
  const k = slOk(s, m, rid); if (!k.ok) { say(rd, '通信エラー', 0, s.t); return no('親機と通信できない：' + k.why); }
  say(rd, '照合中…', 1, s.t); send(s, '485', rid, m.id, k.path.slice().reverse().map(p => [p[0], -p[1]]), C, { txt: who + ' の' + C }, { au: [rid, uid, c], to: m.id }); fl(s, '📡', '読み取りを親機へ送った', true, rid); return '';
}
function decide(s, m, rd, uid, c) {
  const bad = (m1, t) => { say(rd, m1, 0, s.t); dlog(s, m, t, 'ng'); fl(s, '✕', t, false, m.id); }, C = CAT.CRED[c], nm1 = canMatch(m, rd, c); if (nm1) return bad('認証失敗', nm1);
  if (uid === 90) { const z = AC.armZ(m, rd.id); if (!z || z.how === 'key') return bad('認証失敗', '警備カードは、この端末では使えない'); return say(rd, AC.arm(s, m, z, '警備カード'), 1, s.t); }
  const u = m.users.find(x => x.id === uid); if (!m.users.length) return bad('未登録', '端末にユーザーがいない（まだ送っていない）'); if (!u || !u.cred.includes(c)) return bad('認証失敗', (u ? u.n + 'の' : '') + C + 'は未登録');
  if (u.exp) return bad('期限切れ', u.n + 'は有効期限切れ'); fl(s, '✓', '照合：' + u.n, true, m.id);
  if (rd.akey > s.t) { rd.akey = 0; const z = AC.armZ(m, rd.id); if (z && z.how !== 'card') { if (!AC.inG(m.ac, u, z.by)) return bad('権限なし', u.n + 'には、警備を操作する権限がない'); return say(rd, AC.arm(s, m, z, u.n), 1, s.t); } }
  const d = m.doors.find(x => x.entry === rd.id || x.exit === rd.id); if (!d) return bad('ドアなし', '認証は成功。ただし、この端末を使うドアの設定がない');
  const dir = d.exit === rd.id ? 'out' : 'in', al = AC.allow(m.ac, u, d.id, AC.wall(s)); if (!al.ok) return bad(al.lcd, (dir === 'in' ? '入室' : '退室') + '拒否：' + u.n + 'は' + d.n + al.why);
  const g = AC.gate(s, m, rd, u, d, dir); if (g.no) { bad(g.no[0], (dir === 'in' ? '入室' : '退室') + '拒否：' + g.no[1]); if (g.al) AC.ST(m, g.al.id).al = AC.wall(s); return; }
  if (g.ask && g.ask.length) { const w = { n: ++s.seq, rd: rd.id, u: uid, d: d.id, dir, z: g.ask.map(z => z.id), t: s.t + s.lat * 2 + 1 }; if (lanMsg(s, m, 'up', '確認', u.n + 'を通してよいか', { ask: w })) { m.wait = w; say(rd, '確認中…', 1, s.t); return fl(s, '❓', 'サーバーに聞く', true, m.id); } const no = AC.offline(s, m, u, g.ask, dir); if (no) return bad(no[0], no[1]); }
  pass(s, m, rd, u, d, dir);
}
/* すべての関所を通ったあと：二重認証 → 開放の開始 → 解錠 → 記録 */
function pass(s, m, rd, u, d, dir) {
  const r = RT(m)(d.id), x = { k: 'auth', u: u.id, rd: rd.id }, l = [x], w = (dir === 'in' ? '入室' : '退室') + '認証：', no = (a, t) => { say(rd, a, 0, s.t); dlog(s, m, t, 'ng'); fl(s, '✕', t, false, m.id); };
  if (d.dual && d.dual !== 'none' && (d.dual === 'both' || d.dual === dir) && AC.sched(m.ac || {}, d.dualS || 'always', AC.wall(s))) { const q = r.dual; if (!q || s.t > q.t || q.dir !== dir) { r.dual = { u: u.id, n: u.n, t: s.t + (d.dualT || 15), dir, rd: rd.id }; say(rd, '2 人目を認証', 1, s.t); dlog(s, m, w + u.n + '（1 人目）'); return fl(s, '👥', '2 人目を待つ（' + (d.dualT || 15) + ' 秒）', true, m.id); } if (q.u === u.id) return no('別の人を', '二重認証：同じ人が 2 回。別の人が要る'); if (d.dualA === 'last' && d.dualG && !AC.inG(m.ac, u, [d.dualG])) return no('承認者を', '二重認証：2 人目は、承認するグループの人だけ'); l.unshift({ k: 'auth', u: q.u, rd: q.rd }); r.dual = null; }
  if (!grant(s, m, d, w + u.n, x)) return say(rd, '通行不可', 1, s.t); say(rd, 'どうぞ', 1, s.t); AC.starter(s, m, u, d); if (l[1]) dlog(s, m, '二重認証の 1 人目も記録', '', l[0]); l.forEach(q => AC.mark(s, m, q, 'auth')); r.pend = { l, t: s.t + d.open };
}
/* 扉が開いた：「扉が開いたとき」に数える設定の分を書く */
function walked(s, m, d, r) { if (!r.pend) return; if (s.t <= r.pend.t + .5) for (const x of r.pend.l) { if (!((m.ac && m.ac.z) || []).some(z => z.k === 'apb' && z.cf === 'door' && AC.dirOf(z, x.rd))) continue; const q = { k: 'door', u: x.u, rd: x.rd }; AC.mark(s, m, q, 'door'); dlog(s, m, ((m.users.find(z => z.id === x.u)) || {}).n + 'が扉を開けて通った', '', q); } r.pend = null; }
/* 入力の見え方：自分の入力は直接、子機の入力は RS-485 の知らせで知る */
function readIn(s, m, ref) { const [id, k] = split(ref), d = D(s, id); if (!d) return null; if (id === m.id) return volt(s, ref, id + '.IG'); if (!slOk(s, m, id).ok) return null; const v = d.sent && d.sent[k]; return v === undefined ? null : v; }
function alarm(s, m, d, k, t) { const r = RT(m)(d.id); if (!r.al[k]) { r.al[k] = s.t || .1; dlog(s, m, d.n + ' 警報：' + t, 'al'); fl(s, '🚨', t, false, m.id); } }
function logic(s, m) {
  for (const id of m.sl) { const d = D(s, id); if (!d) continue; const k = slOk(s, m, id); if (!k.ok) { d.sent = {}; d.cmd = d.relay.slice().fill(false); continue; } d.sent = d.sent || {}; d.img = d.img || {};
    for (let i = 0; i < ty(d).ins; i++) { const v = volt(s, id + '.IN' + i, id + '.IG'), q = 'IN' + i, b = v <= 1; if (d.sent[q] === undefined) { d.sent[q] = v; d.img[q] = b; } else if (d.img[q] !== b) { d.img[q] = b; send(s, '485', id, m.id, k.path.slice().reverse().map(p => [p[0], -p[1]]), q + (b ? ' 閉' : ' 開'), { txt: d.n + ' ' + q + ' の接点が' + (b ? '閉じた' : '開いた') }, { inp: [id, q, v], to: m.id }); } } }
  const want = {};
  for (const d of m.doors) {
    const r = RT(m)(d.id), vb = d.btn ? readIn(s, m, d.btn) : null, vs = d.sen ? readIn(s, m, d.sen) : null; r.vb = vb; r.vs = vs; if (r.opT && s.t >= r.opT) { r.op = 'none'; r.opT = 0; dlog(s, m, d.n + '：指定した時間が過ぎ、通常に戻った'); }
    if (vb !== null) { const a = active(vb, d.btnSw); if (a && !r.btn) { fl(s, '✋', '退室ボタンを検知', true, m.id); if (d.btnLog) dlog(s, m, '退室ボタン（記録だけの設定）'); else { const g = AC.gate(s, m, null, null, d, 'out'); if (g.no) { dlog(s, m, '退室ボタン：' + g.no[1], 'ng'); fl(s, '✕', g.no[1], false, m.id); } else grant(s, m, d, '退室ボタン'); } } r.btn = a; }
    const q = reason(s, m, d);
    if (vs !== null) { const op = active(vs, d.senSw); if (r.opened === null) { r.opened = false; r.prev = r.prev || !op; } if (op && !r.opened) { r.openAt = s.t; r.was = true; walked(s, m, d, r); if (!q.on && !r.prev && d.forcedA) alarm(s, m, d, 'forced', '強制開放'); else dlog(s, m, d.n + ' 開扉'); } if (!op && r.opened) { dlog(s, m, d.n + ' 閉扉'); if (d.close && r.was) { r.until = s.t; r.once = -1; } } r.opened = op; if (op && d.heldA && s.t - r.openAt > d.held && r.op !== 'unlock' && !q.keep && !r.zf) alarm(s, m, d, 'held', '長時間開放'); }
    r.prev = reason(s, m, d).on || (r.prev && s.t - (r.lastOn || -9) < s.lat * 2 + .3); if (reason(s, m, d).on) r.lastOn = s.t;
    if (d.relay) want[d.relay] = want[d.relay] || reason(s, m, d).on;
  }
  for (const id of [m.id, ...m.sl]) { const d = D(s, id); if (!d) continue; for (let i = 0; i < ty(d).relays; i++) { const w = !!want[id + '.' + i]; if (id === m.id) { if (d.relay[i] !== w) { d.relay[i] = w; if (w) fl(s, '🔀', 'リレーが動いた', true, id); } continue; } const k = slOk(s, m, id); if (!k.ok) { if (w && !d.miss) { d.miss = 1; fl(s, '✕', '子機に指示が届かない：' + k.why, false, id); ev(s, d.n + 'に指示が届かない：' + k.why, 'ng', id); } continue; } d.miss = 0; d.cmd = d.cmd || []; if (!!d.cmd[i] !== w) { d.cmd[i] = w; send(s, '485', m.id, id, k.path, w ? '解錠' : '戻す', { txt: 'リレー ' + i + ' を' + (w ? '動かす' : '戻す') }, { rel: [id, i, w], to: id, fr: m.id }); if (w) fl(s, '📡', d.n + 'へ解錠の指示', true, m.id); } } }
}
/* サーバーの答え。来なければ、通信断のときの決まりに従う */
function answer(s, m, r, n) { const w = m.wait; if (!w || w.n !== n) return; m.wait = null; const rd = D(s, w.rd), u = m.users.find(q => q.id === w.u), d = m.doors.find(q => q.id === w.d); if (!rd || !u || !d) return; let no = r ? (r.ok ? null : [r.lcd, r.txt]) : AC.offline(s, m, u, ((m.ac && m.ac.z) || []).filter(z => w.z.includes(z.id)), w.dir); if (no) { say(rd, no[0], 0, s.t); dlog(s, m, (w.dir === 'in' ? '入室' : '退室') + '拒否：' + no[1], 'ng'); return fl(s, '✕', no[1], false, m.id); } pass(s, m, rd, u, d, w.dir); }
function deliver(s, g) {
  if (!g.act) return; const a = g.act;
  if (g.k === 'lan') { const h = D(s, g.from) && ty(D(s, g.from)).host ? D(s, g.from) : D(s, g.to); if (!h || !conn(s, h).ok) { if (a.log && h && h.q) h.q.push(a.log); if (a.sync && h) s.srv.dirty[h.id] = true; return; } if (a.log) { s.srv.log.push(a.log); if (s.srv.log.length > 400) s.srv.log.shift(); fl(s, '🗒', 'BioStar X に記録', true, g.to); if (a.log.x) AC.tally(s, a.log.x, h.id); } if (a.ask) { const r = AC.judge(s, a.ask); fl(s, r.ok ? '✓' : '✕', 'サーバーの答え：' + (r.ok ? '通してよい' : r.lcd), r.ok, g.to); lanMsg(s, h, 'down', r.ok ? '許可' : '拒否', r.txt || '通してよい', { ans: { n: a.ask.n, r } }); return; } if (a.ans) { answer(s, h, a.ans.r, a.ans.n); return; } if (a.zop) { AC.zop(s, h, a.zop); return; } if (a.sync) { h.users = a.sync.users; h.doors = a.sync.doors; h.ac = a.sync.ac || { z: [] }; for (const k in h.drt) { const f = h.drt[k].zf; if (f && !h.ac.z.some(z => z.id === f.z)) h.drt[k].zf = null; } if (h.zs) for (const k in h.zs) if (!h.ac.z.some(z => z.id === k)) delete h.zs[k]; for (const k in h.drt) if (!h.doors.some(d => d.id === k)) delete h.drt[k]; h.synced = s.t; ev(s, h.n + 'が設定を受け取った', '', h.id); } if (a.op) { const r = RT(h)(a.door); if (a.op === 'clear') { r.al = {}; if (r.zf) { AC.ST(h, r.zf.z).al = 0; for (const k in h.drt) if (h.drt[k] !== r && h.drt[k].zf && h.drt[k].zf.z === r.zf.z) h.drt[k].zf = null; r.zf = null; } r.openAt = s.t; } else if (a.op === 'once') { const dd = h.doors.find(q => q.id === a.door); r.once = s.t + (dd ? dd.open : 3); r.was = false; } else { r.op = a.op.replace('T', ''); r.opT = /T$/.test(a.op) ? s.t + a.sec : 0; if (a.op === 'none') r.once = -1; } dlog(s, h, '管理者の操作：' + g.lab); fl(s, '🖥', g.lab, true, h.id); } return; }
  const to = D(s, a.to), fr = D(s, g.from); if (!to || !fr) return; const m = a.rel ? fr : to, sl = a.rel ? to : fr, k = slOk(s, m, sl.id); if (!k.ok) return;
  if (a.au) decide(s, m, D(s, a.au[0]), a.au[1], a.au[2]); if (a.inp) sl.sent[a.inp[1]] = a.inp[2]; if (a.rel) { to.relay[a.rel[1]] = a.rel[2]; if (a.rel[2]) fl(s, '🔀', to.n + ' のリレーが動いた', true, to.id); }
}

/* ---- ② 錠と扉 ---- */
const locksOf = (s, id) => list(s, d => ty(d).lock && d.door === id);
function mech(s, l) {
  const t = ty(l), v = volt(s, l.id + '.S+', l.id + '.S-'), en = Math.abs(v) >= t.vmin, q = D(s, l.door), closed = q && !q.open, was = l.bolt, wasEn = l.en; l.v = v; l.en = en;
  if (en !== wasEn && wasEn !== undefined) fl(s, '⚡', en ? '錠に電気が流れた（' + f1(Math.abs(v)) + ' V）' : '錠の電気が切れた', true, l.id);
  if (t.lock === 'pulse') { if (v >= t.vmin) l.st = 'open'; if (v <= -t.vmin && closed) l.st = 'lock'; if (!l.st) l.st = 'open'; l.bolt = !!closed && l.st === 'lock' && !q.jam; }
  else { const w = t.lock === 'mag' ? en : l.fn === 'ue' ? !en : en; if (!w || !l.pw) l.man = false; l.pw = w; l.bolt = !!closed && w && !l.man && !(q.jam && t.lock !== 'mag'); }
  if (was !== l.bolt) { ev(s, l.n + '：' + (l.bolt ? '施錠' : '解錠'), '', l.id); if (!l.bolt) fl(s, '🔓', '解錠した', true, l.id); else if (s.t - (s.storyT || 0) < 25) fl(s, '🔒', '施錠した', true, l.id); }
}
const locked = (s, id) => locksOf(s, id).some(l => l.bolt);
function openDoor(s, id, side) {
  const q = D(s, id); if (q.open) return ''; const ls = locksOf(s, id).filter(l => l.bolt);
  if (ls.length) { if (side === 'in' && ls.every(l => ty(l).lock !== 'mag' && l.panic)) { ls.forEach(l => { l.bolt = false; if (ty(l).lock === 'pulse') l.st = 'open'; }); ev(s, 'レバーで解錠（アンチパニック）', '', id); } else { ev(s, '施錠されていて開かない', 'ng', id); return '施錠されていて開かない'; } }
  q.open = true; ev(s, '扉が開いた', '', id); fl(s, '🚪', '扉が開いた', true, id); return '';
}
function force(s, id) { const q = D(s, id); if (q.open) return; if (locked(s, id)) { story(s, 'こじ開け'); ev(s, 'こじ開けられた', 'al', id); } locksOf(s, id).forEach(l => { l.bolt = false; }); q.open = true; fl(s, '🚪', '扉が開いた', true, id); }
function closeDoor(s, id) { const q = D(s, id); if (!q.open) return; q.open = false; locksOf(s, id).forEach(l => { l.man = false; }); ev(s, '扉が閉まった', '', id); fl(s, '🚪', '扉が閉まった', true, id); }
/* 鍵（外）・サムターン（内）。停電中の動きは美和ロックの公式案内に合わせる */
function turn(s, id, how) {
  const q = D(s, id), ls = locksOf(s, id).filter(l => ty(l).lock !== 'mag'); if (!ls.length) return locksOf(s, id).length ? '電磁ロックには鍵もサムターンもない' : '錠が付いていない'; if (q.open) return '扉が開いている'; let r = '';
  story(s, how); for (const l of ls) { if (ty(l).lock === 'pulse') { l.st = l.st === 'lock' ? 'open' : 'lock'; r = how + 'で' + (l.st === 'lock' ? '施錠' : '解錠') + 'した'; } else { const w = l.fn === 'ue' ? !l.en : l.en; if (!w) { r = '電気で解錠されているので、' + how + 'では施錠できない'; continue; } l.man = !l.man; r = how + 'で' + (l.man ? '解錠' : '施錠') + 'した'; } } ev(s, r, '', id); return r;
}
/* 設定スイッチ。実機の手順（電源を切る→フロント板を外す→スイッチ押さえを開く→切り替える→戻す）どおりにしか進めない。
   3 本のスイッチは、中央が「通電で解錠／施錠」、右が内側レバーでの解錠、左は鍵穴が反対側にある扉で使う */
const lockLive = (s, l) => [...srcOf(s, l.id + '.S+'), ...srcOf(s, l.id + '.S-')].some(id => psuLive(s, D(s, id)));
/* a：'plate' フロント板／'hold' スイッチ押さえ／'sw' スイッチ i（0〜2） */
function lockWork(s, l, a, i) {
  const q = l.door && D(s, l.door); if (ty(l).lock !== 'sw') return 'この錠に設定スイッチはない';
  if (a === 'plate') { if (l.cover) { if (q && !q.open) return '扉を開けないと、フロント板に手が届かない'; if (lockLive(s, l)) return '錠の電源が入っている。先に電源を切る'; l.cover = false; } else { if (!l.hold) return '先に、スイッチ押さえを閉じる'; l.cover = true; } return ''; }
  if (l.cover) return '先に、フロント板を外す'; if (a === 'hold') { l.hold = !l.hold; return ''; } if (l.hold) return '先に、スイッチ押さえを開く'; if (lockLive(s, l)) return '錠の電源が入っている。先に電源を切る';
  if (i === 1) l.fn = l.fn === 'ue' ? 'us' : 'ue'; else if (i === 2) l.panic = !l.panic; else l.odd = !l.odd; l.man = false; ev(s, l.n + 'の設定スイッチを変えた', '', l.id); return '';
}
/* 電気錠制御盤：解錠入力と錠種の設定から、錠への電気の流し方を決める */
function lcu(s, d, dt) {
  if (!psuLive(s, d)) { d.pulse = 0; d.un = null; return; } const un = volt(s, d.id + '.UN', d.id + '.UC') <= 1 || volt(s, d.id + '.FI', d.id + '.FC') <= 1, dr = volt(s, d.id + '.DR1', d.id + '.DR2') <= 1;
  if (d.kind === 'ue') d.pulse = un ? 1 : 0; else if (d.kind === 'us') d.pulse = un ? 0 : 1; else { d.pt = Math.max(0, d.pt - dt); if (un && d.un !== true) { d.pulse = 1; d.pt = .6; } else if (!un && dr && (d.un !== false || !d.drp)) { d.pulse = -1; d.pt = .6; } else if (!d.pt) d.pulse = 0; } d.un = un; d.drp = dr;
}

function step(s, dt) {
  s.t = Math.round((s.t + dt) * 1000) / 1000; let e = solve(s);
  if (e.trip.length) { e.trip.forEach(id => { const d = D(s, id); if (!d.trip) { d.trip = true; d.tk = wiresKey(s); ev(s, d.n + 'が過電流で保護停止した', 'ng', id); } }); e = solve(s); }
  for (const d of list(s, q => q.trip)) if (d.tk !== wiresKey(s)) { d.trip = false; }
  const conns = {};
  for (const d of list(s, q => ty(q).v)) { const on = e.on[d.id] || poeLive(s, d); if (on !== d.on) { d.on = on; d.boot = on ? 1.5 : 0; ev(s, d.n + (on ? '：起動' : '：電源断'), on ? '' : 'ng', d.id); if (!on) { d.relay = d.relay.map(() => false); d.cmd = []; d.sent = {}; if (d.drt) for (const k in d.drt) Object.assign(d.drt[k], { until: -1, btn: false, opened: null, prev: false }); } } else if (d.boot > 0) d.boot = Math.max(0, d.boot - dt);
    if (d.owner && !(D(s, d.owner) && slOk(s, D(s, d.owner), d.id).ok)) { d.relay = d.relay.map(() => false); d.cmd = []; } }
  for (const g of s.msgs.filter(q => q.t1 <= s.t)) deliver(s, g); s.msgs = s.msgs.filter(q => q.t1 > s.t);
  for (const d of list(s, q => ty(q).host)) { const c = online(s, d); if (c !== !!d.cn) { d.cn = c; if (s.srv.dev[d.id]) ev(s, d.n + 'と BioStar X が' + (c ? '接続した' : '切断：' + (conn(s, d).why || '')), c ? '' : 'ng', d.id); } if (c && d.q.length) d.q.splice(0, 3).forEach(x => lanMsg(s, d, 'up', '記録', x.m, { log: x })); if (up(d) && !s.srv.sl[d.id]) { AC.tick(s, d); if (d.wait && s.t > d.wait.t) answer(s, d, null, d.wait.n); logic(s, d); } }
  AC.serve(s);
  for (const d of list(s, q => ty(q).lcu)) lcu(s, d, dt);
  for (const l of list(s, q => ty(q).lock)) mech(s, l);
  for (const b of list(s, q => q.ty === 'btn' && q.press > 0)) b.press = Math.max(0, b.press - dt); return s;
}
const wiresKey = s => { let k = ''; for (const c of s.cab) if (c.k === 'cpev') k += c.id + c.w.join(); for (const d of list(s, q => ty(q).lock)) k += d.dio; for (const d of list(s, q => ty(q).tb)) k += d.bar.join(); return k; };
const run = (s, sec) => { for (let i = 0; i < Math.round(sec * 10); i++) step(s, .1); return s; };
const press = (s, id, t) => { story(s, '退室ボタン'); D(s, id).press = t || .8; fl(s, '✋', 'ボタンを押した（接点が閉じた）', true, id); };
const setMains = (s, v) => { story(s, v ? '復電' : '停電'); s.mains = v; ev(s, v ? '復電した' : '停電した', v ? '' : 'ng'); fl(s, v ? '💡' : '🌑', v ? '復電した' : '停電した', v); };
const setFire = (s, v) => { story(s, v ? '火災' : '火災の終わり'); list(s, d => d.ty === 'fire').forEach(d => { d.on = v; }); ev(s, v ? '火災が発生した' : '火災が収まった', v ? 'al' : ''); fl(s, '🔥', v ? '火災が発生した' : '火災が収まった', !v); };

/* ---- 「なぜ？」 [見出し, 説明, 機器, 良否] ---- */
/* 電源が出力していない理由 */
const dead = (s, d) => d.trip ? '保護停止' : !d.sw ? '切' : s.mains || d.ups === 'ok' ? brk(s, d) ? '切' : '主幹 切' : '停電';
function why(s, doorId) {
  const o = [], q = D(s, doorId); if (!q) return [['扉がない', 'インベントリから扉を置く', null, false]]; const l = locksOf(s, doorId)[0];
  o.push([q.open ? '扉が開いている' : locked(s, doorId) ? '施錠されている' : '解錠されている', '', doorId, true]); if (!l) { o.push(['錠が付いていない', 'だれでも開けられる', doorId, false]); return o; }
  const t = ty(l), v = Math.abs(l.v || 0); if (l.man) o.push(['鍵・サムターンで解錠した', '開けて閉めると元に戻る', l.id, true]); if (q.jam && t.lock !== 'mag') o.push(['かんぬきが受けに入らない', '建付けのずれ。電気の指示が正しくても施錠できない', doorId, false]);
  const lo = v > 3 && !l.en; o.push([(l.en ? '錠に通電中（' : lo ? '錠の電圧が足りない（' : '錠に通電していない（') + f1(v) + ' V）', t.lock === 'mag' ? '電磁ロック：通電中だけ施錠' : t.lock === 'pulse' ? '瞬時通電型：電気が切れても直前の状態のまま' : l.fn === 'ue' ? '通電で解錠・停電で施錠の設定' : '通電で施錠・停電で解錠の設定', l.id, !lo]);
  const a = net(s, l.id + '.S+').seen, b = net(s, l.id + '.S-').seen, all = Object.keys(a).concat(Object.keys(b)), rel = all.map(split).filter(x => /^(NC|NO|COM)\d/.test(x[1])), box = all.map(split).find(x => ty(D(s, x[0])).lcu);
  if (box) { const c = D(s, box[0]), need = { sw: l.fn, pulse: 'pulse', mag: 'us' }[t.lock]; if (!psuLive(s, c)) o.push([c.n + 'が動いていない', c.trip ? '短絡で保護停止' : '電源が入っていない', c.id, false]); if (c.kind !== need) o.push(['制御盤の錠種の設定が、錠と合っていない', '制御盤の設定を錠に合わせる', c.id, false]); o.push([c.n + (c.un ? '：解錠の指示あり' : '：解錠の指示なし'), '', c.id, true]); const u = net(s, c.id + '.UN').seen; rel.push(...Object.keys(u).map(split).filter(x => /^(NC|NO|COM)\d/.test(x[1]))); }
  if (!box) for (const p of new Set(all.map(z => split(z)[0]))) { const z = D(s, p); if (ty(z).psu && !psuLive(s, z)) o.push([z.n + 'が電気を出していない', dead(s, z), z.id, false]); }
  if (!rel.length) { o.push([box ? '制御盤の解錠入力に、リレーがつながっていない' : '錠の回路に、端末のリレーが入っていない', '', box ? box[0] : l.id, false]); return o; }
  const rd = D(s, rel[0][0]), i = rel[0][1].slice(-1), uses = k => { const n = net(s, rd.id + '.' + k + i).seen; return Object.keys(n).length > 1; }, act = rd.on && rd.relay[i];
  o.push([rd.n + ' のリレー：' + (act ? '作動（COM–NO）' : '休止（COM–NC）'), '回路は ' + (uses('NC') && uses('NO') ? 'NC と NO の両方' : uses('NC') ? 'NC' : uses('NO') ? 'NO' : 'どちらも未接続') + ' を使用', rd.id, uses('COM') && (uses('NC') || uses('NO'))]);
  if (!rd.on) { const pv = ty(rd).v ? volt(s, rd.id + '.P+', rd.id + '.P-') : 0; o.push([rd.n + 'の電源が入っていない（' + f1(pv) + ' V）', pv > ty(rd).v[1] ? '電圧が高すぎる。実機では故障のおそれ' : pv < -1 ? '＋と−が逆' : 'リレーは必ず休止側になる', rd.id, false]); return o; }
  const m = rd.owner ? D(s, rd.owner) : ty(rd).host ? rd : null; if (!m) { o.push([rd.n + 'が、どの親機にも登録されていない', 'BioStar X で子機として登録する', rd.id, false]); return o; }
  if (m !== rd) { const k = slOk(s, m, rd.id); o.push(k.ok ? [m.n + ' と通信できている（RS-485）', '', m.id, true] : ['親機の指示が届かない', k.why, rd.id, false]); if (!k.ok) return o; }
  const d = m.doors.find(x => x.relay === rd.id + '.' + i); if (!d) { o.push(['このリレーを使うドア設定が、端末にない', s.srv.doors.some(x => x.relay === rd.id + '.' + i) ? 'BioStar X では設定済み。「適用」で送る' : 'BioStar X でドアリレーを選ぶ', m.id, false]); return o; } const r = reason(s, m, d); o.push([m.n + ' の判断：' + (r.on ? '解錠' : '施錠'), r.why, m.id, true]); return o;
}
/* ---- 点検 {lv,t,d,id} ---- */
/* 端子から、リレーの接点も通って、つながる電源・電気錠制御盤を集める */
function srcOf(s, t0) { const r = new Set(), q = [t0], seen = new Set(); while (q.length) { const t = q.pop(); if (seen.has(t)) continue; seen.add(t); const [id, k] = split(t); if (ty(D(s, id)).psu || (ty(D(s, id)).lcu && /^SOL/.test(k))) { r.add(id); continue; } Object.keys(net(s, t).seen).forEach(x => q.push(x)); const m = /^(NC|NO|COM)(\d+)$/.exec(k); if (m) ['NC', 'NO', 'COM'].forEach(z => q.push(id + '.' + z + m[2])); } return r; }
function inspect(s) {
  const o = [], P = (lv, t, d, id) => o.push({ lv, t, d: d || '', id }), powers = {}, src = t => new Set([...srcOf(s, t)].filter(x => ty(D(s, x)).psu));
  for (const d of list(s, q => ty(q).v)) {
    const v = volt(s, d.id + '.P+', d.id + '.P-'), poe = poeSrc(s, d), ok = v >= ty(d).v[0] && v <= ty(d).v[1];
    if (poe && poe.ok && v > 3) P('ng', d.n + '：PoE と電源を同時につないでいる', 'どちらか一方だけにする', d.id); else if (poe && poe.weak && !ok) P('ng', d.n + '：PoE の電力が足りない', 'PoE＋（30 W）のハブが必要', d.id); else P(d.on ? 'ok' : 'ng', d.n + 'の電源', d.on ? (poe && poe.ok ? 'PoE' : f1(v) + ' V') : v > ty(d).v[1] ? f1(v) + ' V：高すぎる' : v < -1 ? '＋と−が逆' : f1(v) + ' V：足りないか、つながっていない', d.id);
    src(d.id + '.P+').forEach(p => (powers[p] = powers[p] || new Set()).add(d.id));
    if (ty(d).ctrl === undefined && ty(d).host && d.rs !== 'slave' && !s.srv.dev[d.id]) P('warn', d.n + 'が BioStar X に未登録', '', d.id);
  }
  for (const b of list(s, q => ty(q).box)) if (!b.sw && list(s, q => q.box === b.id).length) P('ng', b.n + 'の主幹ブレーカが「切」', '中の機器に交流 100 V が来ない', b.id);
  for (const d of list(s, q => ty(q).ins && !ty(q).lcu)) for (let i = 0; i < ty(d).ins; i++) { const v = volt(s, d.id + '.IN' + i, d.id + '.IG'); if (v > 5.5 || v < -.5) P('ng', d.n + ' の IN' + i + ' に電源の電圧（' + f1(v) + ' V）', '入力には無電圧の接点だけをつなぐ。実物は故障する', d.id); }
  for (const q of list(s, z => z.ty === 'sen' && !z.door)) P('ng', q.n + 'が扉に付いていない', '扉へドラッグして、上枠に付ける', q.id);
  for (const l of list(s, q => ty(q).lock)) { [...src(l.id + '.S+'), ...src(l.id + '.S-')].forEach(p => (powers[p] = powers[p] || new Set()).add(l.id)); if (!l.door) P('ng', l.n + 'が扉にはまっていない', '扉へドラッグして、はめる', l.id); if (!l.cover) P('ng', l.n + 'のフロント板が外れたまま', '', l.id); if (l.odd) P('ng', l.n + 'の設定スイッチ：左端の位置が違う', '左端を下げるのは、鍵穴が反対側にある扉だけ', l.id); if (l.dio === 'rev') P('ng', l.n + '：ダイオードが逆向き', '通電すると電源を短絡する', l.id); else if (ty(l).lock === 'pulse') P(l.dio === 'none' ? 'ok' : 'ng', l.n + 'のダイオード', l.dio === 'none' ? '電気の向きを逆にして動かすので付けない' : '施錠のとき短絡する。付けない', l.id); else { const direct = [...src(l.id + '.S+'), ...src(l.id + '.S-')].length; if (direct) P(l.dio === 'ok' ? 'ok' : 'warn', l.n + 'のダイオード', l.dio === 'ok' ? '帯が＋側' : 'なし。錠を切った瞬間の逆電圧で接点が傷む', l.id); } if (ty(l).lock === 'pulse' && [...src(l.id + '.S+')].length) P('ng', '瞬時通電型の錠をリレーに直結している', '施錠に戻せない。電気錠制御盤を使う', l.id); const v = Math.abs(l.v || 0); if (v > 3 && !l.en) P('ng', l.n + 'の電圧不足', f1(v) + ' V。太い線にするか短くする', l.id); }
  for (const z of s.srv.z || []) if (z.on) AC.bad(s, z).slice(0, 1).forEach(t => P('warn', z.n + '：設定が足りないので、動いていない', t));
  const sh = Object.keys(powers).filter(p => powers[p].size > 1 && !['encr'].includes(D(s, p).ty)); P(sh.length ? 'warn' : 'ok', '電源を分けているか', sh.length ? sh.map(p => D(s, p).n + '：' + [...powers[p]].map(x => nm(s, x)).join('・')).join('／') + '。メーカーは端末・Secure I/O 2・錠を別電源とするよう求めている' : '');
  for (const id in s.srv.sl) { const m = D(s, s.srv.sl[id]), d = D(s, id); if (!m || !d) continue; const k = link(s, m, d); P(k.ok ? 'ok' : 'ng', m.n + ' ⇄ ' + d.n, k.ok ? '通信できている' : k.why, id); if (k.ok && !k.g && ty(d).terms.some(t => t[0] === 'G0')) P('warn', d.n + '：RS-485 の GND が未接続', '', id); }
  const seen = new Set(); for (const m of list(s, q => ty(q).host)) for (let i = 0; i < (ty(m).ports || 1); i++) { const n = net(s, m.id + '.A' + i).seen, ids = [...new Set(Object.keys(n).map(x => split(x)[0]))]; if (ids.length < 2 || seen.has(m.id + i)) continue; if (ty(m).reader && m.rs === 'slave') continue; seen.add(m.id + i); const c = ids.filter(x => D(s, x).term).length; P(c === 2 ? 'ok' : 'warn', '終端抵抗（' + m.n + '）', c === 2 ? '両端に 2 つ' : c + ' 個。バスの両端に 1 つずつ付ける', m.id); }
  for (const c of s.cab) { if (c.k === 'lan' && c.len > 100) P('ng', 'LAN ケーブルが 100 m を超えている', nm(s, c.a) + '–' + nm(s, c.b), c.a); if (c.k === 'cpev' && !c.w.length) P('warn', '芯をつないでいないケーブル', nm(s, c.a) + '–' + nm(s, c.b), c.a); }
  for (const c of s.cab) if (c.k === 'cpev') { const bus = c.w.some(w => /^A\d/.test(w[1]) || /^A\d/.test(w[2])), pw = c.w.some(w => /^(P\+|\+|S\+)$/.test(w[1]) || /^(P\+|\+|S\+)$/.test(w[2])); if (bus && c.m !== 'tp') P('warn', 'RS-485 に ' + spec(c) + ' を使用', '指定は AWG24 のツイストペア・120 Ω', c.a); if (pw && c.m === 'tp') P('warn', '通信用の細い線で電気を送っている', nm(s, c.a) + '–' + nm(s, c.b), c.a); }
  for (const d of s.srv.doors) { const m = D(s, d.entry) && masterOf(s, d.entry); if (!s.srv.lv.some(l => l.items.some(q => q[0] === d.id) && s.srv.ag.some(g => g.lv.includes(l.id) && g.us.length + g.ug.length))) P('ng', d.n + '：だれも通れない', 'アクセスレベルにドアを入れ、グループにつなぐ'); if (!d.relay) P('ng', d.n + '：ドアリレーが未設定'); if (m && s.srv.dirty[m.id]) P('ng', '未送信の設定がある', m.n + 'に「適用」で送る', m.id); if (m && ty(m).reader && d.relay === m.id + '.0' && m.side === 'out') P('warn', d.n + '：室外の端末のリレーで錠を動かしている', '端末を外されると開けられる。Secure I/O 2 を室内側に置く', m.id); }
  for (const q of list(s, d => d.ty === 'door')) { const l = locksOf(s, q.id)[0]; if (l && ty(l).lock === 'mag') P('warn', q.n + '：電磁ロックは手で開けられない', '避難経路では、停電・火災・ボタンで開くことを確認', q.id); } return o;
}
/* ---- 通電前の確認：電源を入れたらどうなるかを、複製で先に調べる（現場ではテスターで測る） ---- */
function precheck(s0) {
  const o = [], add = (t, ok, d, id) => o.push({ t, ok: !!ok, d: d || '', id }), pw = list(s0, d => ty(d).psu); add('電源がすべて「切」', pw.every(d => !d.sw), '切ってから確かめる'); const s = clone(s0); s.mains = true; list(s, d => ty(d).psu || ty(d).box).forEach(d => { d.sw = true; d.trip = false; }); run(s, 1);
  const mv = clone(s); list(mv, d => d.relay).forEach(d => { d.relay = d.relay.map(() => true); }); const rt = solve(mv).trip;   // リレーが動いたときだけ起きる短絡（錠のダイオードの逆付けなど）
  for (const p of pw) { const w = Object.keys(net(s, p.id + '.+').seen).length > 1; add(p.n + '：つながっていて、短絡がない', w && !D(s, p.id).trip && !rt.includes(p.id), w ? !D(s, p.id).trip ? 'リレーが動くと、＋と−がつながる。ダイオードの向きを見る' : '＋と−がつながっている。ダイオードの向きも見る' : '線がない', p.id); }
  for (const d of list(s, q => ty(q).v)) { if (poeLive(s, d)) continue; const v = volt(s, d.id + '.P+', d.id + '.P-'); add(d.n + '：＋と−、電圧', v >= ty(d).v[0] && v <= ty(d).v[1], v < -1 ? '＋と−が逆' : v > ty(d).v[1] ? '電圧が高すぎる' : '電気が来ない', d.id); }
  for (const l of list(s, q => ty(q).lock)) add(l.n + '：2 本の線がつながっている', ['S+', 'S-'].every(k => Object.keys(net(s, l.id + '.' + k).seen).length > 1), '', l.id);
  for (const c of s.cab) if (c.k === 'cpev' && !c.w.length) add('芯をつないでいないケーブルがない', false, nm(s, c.a) + '–' + nm(s, c.b), c.a); return o;
}
/* ---- 受入試験：複製を実際に動かす ---- */
function tester(s0) { const s = clone(s0); s.lat = .1; s.mains = true; s.msgs = []; list(s, d => d.ty === 'fire').forEach(d => { d.on = false; }); list(s, d => d.ty === 'btn').forEach(d => { d.press = 0; }); list(s, d => d.ty === 'door').forEach(d => closeDoor(s, d.id)); list(s, d => ty(d).lock).forEach(d => { d.man = false; }); list(s, d => d.drt).forEach(m => { for (const k in m.drt) Object.assign(m.drt[k], { op: 'none', opT: 0, once: -1, zf: null, dual: null, pend: null, al: {}, until: -1 }); m.zs = {}; m.wait = null; }); s.srv.zs = {}; run(s, 4); return s; }
/* 物理の扉：ドア設定のリレーが動かす錠の付いた扉。実際に動かさず、結線をたどって求める */
function physDoor(s, d) { if (!d.relay) return null; const [id, i] = split(d.relay), q = ['NC', 'NO', 'COM'].map(k => id + '.' + k + i), seen = new Set(); while (q.length) { const t = q.pop(); if (seen.has(t)) continue; seen.add(t); const [x, k] = split(t), dv = D(s, x); if (!dv) continue; if (ty(dv).lock) return dv.door; if (ty(dv).lcu) { if (!/^SOL/.test(k)) ['SOL+', 'SOL-'].forEach(z => q.push(x + '.' + z)); } if (ty(dv).psu) continue; Object.keys(net(s, t).seen).forEach(z => q.push(z)); } return null; }
const TRY = [[1, 'card'], [1, 'face'], [1, 'finger'], [3, 'qr'], [1, 'pin'], [1, 'mobile'], [2, 'card']];
function goodCred(s, d, rid) { const m = masterOf(s, rid), rd = D(s, rid); if (!m) return null; return TRY.find(([u, c]) => { const x = m.users.find(z => z.id === u); return x && !x.exp && x.cred.includes(c) && AC.allow(m.ac, x, d.id, AC.wall(s)).ok && credOf(rd).includes(c) && !canMatch(m, rd, c); }) || null; }
function accept(s0, only) {
  const o = [], add = (t, ok) => o.push({ t, ok: !!ok }), base = tester(s0), many = s0.srv.doors.length > 1; if (!s0.srv.doors.length) { add('ドアの設定がある', false); return o; }
  for (const d of s0.srv.doors) { if (only && d.id !== only) continue; const N = many ? d.n + '：' : '', s = clone(base), pd = physDoor(s, d); if (!pd) { add(N + 'ドアリレーが錠につながっている', false); continue; } const m = masterOf(s, d.entry), al = () => m && m.drt[d.id] && Object.keys(m.drt[d.id].al).length; if (!m) { add(N + '入室デバイスがある', false); continue; }
    run(s, d.held + 2); add(N + '待機中は施錠', locked(s, pd)); add(N + '待機中に警報なし', !al()); auth(s, d.entry, 9, credOf(D(s, d.entry))[0]); run(s, .6); add(N + '未登録の人は入れない', locked(s, pd));
    const g = goodCred(s, d, d.entry); if (g) auth(s, d.entry, g[0], g[1]); run(s, .8); add(N + '登録した人の認証で解錠', g && !locked(s, pd)); openDoor(s, pd, 'out'); run(s, .5); const rt = m.drt[d.id]; add(N + '開扉を検知', d.sen && rt && rt.opened); closeDoor(s, pd); run(s, d.open + 2); add(N + '閉めると施錠', locked(s, pd)); add(N + '通行後に警報なし', !al());
    const b = list(s, q => q.ty === 'btn' && q.door === pd)[0]; if (d.exit) { const h = goodCred(s, d, d.exit); if (h) auth(s, d.exit, h[0], h[1]); run(s, .8); add(N + '退室側の認証で解錠', h && !locked(s, pd)); } else { if (b) press(s, b.id, .8); run(s, .9); add(N + '退室ボタンで解錠', b && !locked(s, pd)); }
    run(s, 2); add(N + '記録が BioStar X に届く', s.srv.log.some(x => /認証/.test(x.m) && x.t > base.t)); } return o;
}

/* 火災警報（高度な制御）を 1 つ足す。ひな形・手本用 */
function fireIn(s, doors, refs) { const z = AC.add(s, 'fire'); z.doors = doors.map(d => d.id); z.ins = refs.map(r => [r, 'NO']); return z; }
/* ---- 手本の構成 ---- */
function sample(o) {
  o = Object.assign({ fn: 'ue', lock: 'lock', reader: 'bs3', n: 9, remote: false }, o); const s = fresh(), I = {}, n = o.n, L = (a, b, x) => { const r = lay(s, a, b, Object.assign({ k: 'lan', len: 10 }, x)); if (r.err) throw Error(r.err); };
  const P = (k, t, x, y, q) => { I[k] = add(s, t, x, y, q); };
  P('door', 'door', 1050, 330); P('rd', o.reader, 480, 330, { side: 'out' }); P('sio', 'sio2', 760, 330); P('lock', o.lock, 0, 0, { fn: o.fn, door: I.door }); P('sen', 'sen', 0, 0, { door: I.door }); P('btn', 'btn', 1050, 50);
  P('pt', T[o.reader].v[0] > 20 ? 'psu24' : 'psu12', 300, 330); P('ps', 'psu12', 640, 160); P('pl', 'psu24', 800, 500); P('hub', 'hub', 400, 140); P('rt', 'router', 250, 140); P('pc', 'pc', 100, 140); P('fire', 'fire', 300, 480);
  if (n >= 1) { wire(s, I.pt, I.rd, [['+', 'P+'], ['-', 'P-']], { len: 3 }); wire(s, I.ps, I.sio, [['+', 'P+'], ['-', 'P-']], { len: 3 }); D(s, I.pt).sw = D(s, I.ps).sw = true; }
  if (n >= 2) { wire(s, I.rd, I.sio, [['A0', 'A0'], ['B0', 'B0'], ['G0', 'G0']], { len: 20 }); D(s, I.rd).term = D(s, I.sio).term = true; }
  if (n >= 3) { const c = o.lock === 'lockm' || o.fn === 'us' ? 'NC0' : 'NO0'; wire(s, I.pl, I.lock, [['+', 'S+']]); wire(s, I.lock, I.sio, [['S-', c]]); wire(s, I.pl, I.sio, [['-', 'COM0']]); D(s, I.lock).dio = 'ok'; D(s, I.pl).sw = true; }
  if (n >= 4) { wire(s, I.btn, I.sio, [['1', 'IN0'], ['2', 'IG']]); wire(s, I.sen, I.sio, [['1', 'IN1'], ['2', 'IG']]); }
  if (n >= 5) { L(I.rd, I.hub); L(I.rt, I.hub, { pa: 'A' }); if (o.remote) L(I.pc, I.rt, { pb: 'B' }); else L(I.pc, I.hub); Object.assign(D(s, I.rd).net, { dhcp: false, ip: '192.168.10.50' }); }
  run(s, 3); s.I = I; if (n >= 6 && !o.remote) { let e = register(s, I.rd, '192.168.10.50', 51211) || addSlave(s, I.rd, I.sio); if (e) throw Error(e); }
  if (n >= 7) { const d = addDoor(s, I.rd); Object.assign(d, { relay: I.sio + '.0', btn: I.sio + '.IN0', sen: I.sio + '.IN1', senSw: 'NC' }); if (o.fire !== false) { wire(s, I.fire, I.rd, [['1', 'IN0'], ['2', 'IG']]); fireIn(s, [d], [I.rd + '.IN0']); } else { remove(s, I.fire); delete I.fire; } sync(s, I.rd); run(s, 2); }
  s.ev = []; s.flow = []; s.srv.log = []; return s;
}
const AC = ACC({ D, ty, split, list, volt, active, dlog, fl, ev, lanMsg, online, masterOf, readIn, RT, reason: (...a) => reason(...a), acOk, pcOf });
return { AC, dead, boxable, inBox, stow, jump, brk, T, PEOPLE, fresh, ty, vr, D, list, credOf, poeOf, nm, split, add, remove, lay, join, cut, plan, relFree, wire, lanPorts, usedPort, freePort, ev, story, fl, acOk, psuLive, poeSrc, solve, volt, coreI, net, l2, ipn, maskOk, ipOf, pcOf, reach, conn, online, search, register, registerIp, waiting, addWaiting, unregister, link, compat, searchSlave, addSlave, removeSlave, masterOf, slOk, group, addDoor, mark, doorsOf, sync, syncAll, command, CMD, fireIn, active, reason, RT, canMatch, auth, locksOf, locked, openDoor, force, closeDoor, turn, lockWork, lockLive, mount, readIn, fit, seat, overDoor, spec, coreCol, wireOf, suit, step, run, press, setMains, setFire, why, inspect, precheck, accept, tester, physDoor, goodCred, hop, rtIfs, sample, clone, wiresKey, f1, up };
});
