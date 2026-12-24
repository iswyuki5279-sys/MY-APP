/* ACCESS LAB 単線結線図（SPEC §4）。ケーブル 1 本を 1 本の線で描き、線種・対数・長さを添える。
   図記号は「公共建築設備工事標準図（電気設備工事編）令和 7 年版」。標準図にない機器は、枠と文字で示す */
(function () {
'use strict';
const T = CAT.T, bx = (w, h) => `<rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}"/>`, tx = (t, z, x, y) => `<text x="${x || 0}" y="${y === undefined ? z * .36 : y}" font-size="${z}">${t}</text>`, sub = t => tx(t, 13, 25, 20);
const cross = bx(34, 34) + '<path d="M0 -17 V17 M-17 0 H17"/>', rec = bx(34, 34) + '<path d="M0 -17 V0 H17"/>';
const cr = d => { const c = ENG.credOf(d); return ['C', 'F', '顔', 'T'].filter((k, i) => c.includes(['card', 'finger', 'face', 'pin'][i])).join('・'); };
/* [図, 凡例の名前, 標準図にあるか] */
window.SYM = function (d) {
  const t = T[d.ty]; if (t.reader) return [rec + tx(cr(d), 12, 0, 32), '認識部（C カード・F 指紋・T テンキー・顔）', true]; if (t.ctrl) return [cross, '制御装置', true]; if (t.slave) return [cross + sub('S'), '副制御装置（入出力）', true]; if (t.lcu) return [cross + sub('L'), '電気錠制御盤', true];
  if (t.lock) return [bx(34, 34) + '<path d="M-17 17 L17 -17"/><circle class="f" cx="7" cy="-7" r="4"/>', '電気錠', true]; if (d.ty === 'sen') return ['<circle r="15"/><circle class="f" cx="7" cy="0" r="4"/>' + tx('M', 13, 21, 18), '検知器（磁気近接スイッチ）', true]; if (d.ty === 'btn') return [bx(32, 32) + '<rect class="f" x="-16" y="-16" width="6" height="32"/><circle class="f" cx="3" r="5"/>', '壁付押しボタン', true];
  if (d.ty === 'fire') return [bx(46, 26) + '<path d="M0 -13 V13 M-23 0 H23 M-23 -13 L23 13 M-23 13 L23 -13"/>', '受信機（火災報知）', true]; if (t.sw) return [bx(44, 24) + tx(t.pse ? 'SW PoE' : 'SW', t.pse ? 10 : 13), 'スイッチ', true]; if (t.rt) return [bx(44, 24) + tx('RT', 13), 'ルータ', true];
  if (t.box) return ['<rect class="ds" x="-210" y="-150" width="420" height="300"/>', '電源盤', false]; if (t.tb) return [bx(50, 26) + '<circle cx="-13" r="5"/><circle cx="0" r="5"/><circle cx="13" r="5"/>', '端子台', false];
  if (t.psu) return [bx(50, 26) + tx('DC' + t.psu + 'V', 12), '直流電源', false]; if (d.ty === 'pc') return [bx(50, 26) + tx('SV', 13), 'サーバー', false]; return ['<rect class="ds" x="-52" y="-92" width="104" height="184"/>', '扉', false];
};
const HS = d => { const t = T[d.ty]; return t.psu || t.tb || d.ty === 'pc' ? [25, 13] : t.sw || t.rt ? [22, 12] : d.ty === 'fire' ? [23, 13] : [17, 17]; };
/* 1 台から上下左右に 3 本ずつ出せる。どこから出すかも、道と一緒に決める */
let memo = ['', ''];
const ports = d => { const h = HS(d), G = 10, X = Math.round(d.x / G) * G, Y = Math.round(d.y / G) * G, rx = Math.ceil((h[0] + 5) / G) * G, ry = Math.ceil((h[1] + 5) / G) * G, o = []; for (const k of [0, -10, 10]) { const c = k ? 1.2 : 0; for (const s of [1, -1]) { o.push({ x: X + s * rx, y: Y + k, c, h: 1, tx: d.x + s * (d.ty === 'sen' && k ? 11 : h[0]), ty: Y + k }); o.push({ x: X + k, y: Y + s * ry, c: c + .3, h: 0, tx: X + k, ty: d.y + s * (d.ty === 'sen' && k ? 11 : h[1]) }); } } return o; };
window.ROUTE = function (s, quick) {
  const D = id => s.dev[id], O = [], dv = Object.values(s.dev).filter(d => d.ty !== 'door' && !T[d.ty].box), hard = []; for (const d of dv) { const h = HS(d), w = d.n.length * 5.6; hard.push([d.x - h[0] - 3, d.y - h[1] - 3, d.x + h[0] + 3, d.y + h[1] + 3]); O.push([d.x - h[0] - 5, d.y - h[1] - 5, d.x + h[0] + 5, d.y + h[1] + 5, d.id, 400]); const y = T[d.ty].lock && d.door ? -38 : T[d.ty].reader ? 20 : 22; O.push([d.x - w, d.y + y, d.x + w, d.y + y + (T[d.ty].reader ? 34 : 18), d.id, 60, true]); }
  const cutB = (p, q, o) => Math.min(p[0], q[0]) < o[2] && Math.max(p[0], q[0]) > o[0] && Math.min(p[1], q[1]) < o[3] && Math.max(p[1], q[1]) > o[1], segs = [], labs = [], jobs = s.cab.map(c => ({ c, a: D(c.a), b: D(c.b) })).sort((x, y) => Math.hypot(x.a.x - x.b.x, x.a.y - x.b.y) - Math.hypot(y.a.x - y.b.x, y.a.y - y.b.y)); if (!jobs.length) return [];
  const v = ROUTER({ G: 10, area: [Math.min(...O.map(o => o[0])), Math.min(...O.map(o => o[1])), Math.max(...O.map(o => o[2])), Math.max(...O.map(o => o[3]))], hard, soft: O.filter(o => o[6]).map(o => [o[0], o[1], o[2], o[3], 2.5]), jobs: jobs.map(j => ({ a: ports(j.a), b: ports(j.b) })), pass: quick ? 1 : 8 });
  return jobs.map((j, n) => { j.v = v[n]; for (let i = 1; i < j.v.length; i++) segs.push([j.v[i - 1], j.v[i], j.c.id]); return j;
  }).map(j => {                                          // 文字と斜線の置き場所
    const w = E.spec(j.c).length * 3.2 + 3; let best = null; for (let i = 1; i < j.v.length; i++) { const p = j.v[i - 1], q = j.v[i], hz = Math.abs(p[1] - q[1]) < 1, len = Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]); for (const f of [.5, .35, .65, .2, .8]) for (const sd of [1, -1]) { const x = p[0] + (q[0] - p[0]) * f, y = p[1] + (q[1] - p[1]) * f, lx = hz ? x : x + sd * (w + 9), ly = hz ? y + (sd > 0 ? 19 : -20) : y, r = [lx - w, ly - 10, lx + w, ly + 15]; let z = Math.abs(f - .5) * 20 + (sd < 0 ? 6 : 0) - Math.min(len, 120) * .2 + (len < 26 ? 50 : 0); for (const o of O) if (o[0] < r[2] && o[2] > r[0] && o[1] < r[3] && o[3] > r[1]) z += 200; for (const o of labs) if (o[0] < r[2] && o[2] > r[0] && o[1] < r[3] && o[3] > r[1]) z += 200; for (const u of segs) if (cutB(u[0], u[1], r)) z += 70; if (!best || z < best.z) best = { z, x, y, lx, ly, r, hz }; } }
    labs.push(best.r); return Object.assign(j, best, { w }); });
};
const E = window.ENG;
window.SINGLE = function (s, sel) {
  const key = Object.values(s.dev).map(d => [d.id, d.x, d.y, d.n, d.door].join()).join('|') + s.cab.map(c => [c.id, c.a, c.b, E.spec(c)].join()).join('|'); if (memo[0] !== key) memo = [key, ROUTE(s)];
  return memo[1].map(j => { const c = s.cab.find(q => q.id === j.c.id), { x, y, hz, lx, ly, w } = j, W = c.k === 'lan' ? null : E.wireOf(c), dd = 'M' + j.v.map(z => z.map(q => q.toFixed(1)).join(' ')).join(' L');
    const sl = W && !W.c ? Array.from({ length: c.p }, (_, z) => { const o = (z - (c.p - 1) / 2) * 6; return hz ? `<path class="sl" d="M${x + o - 4} ${y + 7} l8 -14"/>` : `<path class="sl" d="M${x - 7} ${y + o + 4} l14 -8"/>`; }).join('') + (c.sh ? `<text x="${x - 13}" y="${y - 6}">S</text>` : '') : '';
    return `<g class="cab one ${sel === c.id ? 'sel' : ''} ${W && !c.w.length ? 'empty' : ''}" data-cab="${c.id}"><path class="hit" d="${dd}"/><path class="w" d="${dd}"/>${sl}<g class="lb" transform="translate(${lx} ${ly})"><rect x="${-w}" y="-10" width="${w * 2}" height="25" rx="3"/><text y="0">${E.spec(c)}</text><text y="11">${c.len} m</text></g></g>`; }).join('');
};
window.LEGEND = function (s) { const m = new Map(); for (const d of Object.values(s.dev)) { const q = SYM(d); if (d.ty !== 'door' && !T[d.ty].box && !m.has(q[1])) m.set(q[1], q); } return [...m.values()].map(q => `<span><svg viewBox="-32 -22 64 58" width="34" height="30" class="sym">${q[0].replace(/<text x="0" y="32"[^>]*>[^<]*<\/text>/, '')}</svg>${q[1]}${q[2] ? '' : '<i>※</i>'}</span>`).join(''); };
})();
