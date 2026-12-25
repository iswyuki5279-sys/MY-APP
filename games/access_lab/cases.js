/* ACCESS LAB 客先要件（SPEC §5.3）。シードから要件を作り、組んだシステムを実際に動かして判定する */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(require('./engine.js')); else root.CASES = make(root.ENG); })(this, function (E) {
'use strict';
const D = E.D, T = E.T, rng = n => { let a = (n * 2654435761) >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
const PLACE = [['マンションの共用玄関', '管理組合'], ['ビルの共用通路', '管理会社'], ['オフィスの入口', '総務部'], ['サーバー室', '情報システム部'], ['クリニックの薬品庫', '院長'], ['工場の事務所', '工場長'], ['研究室', '主任研究員'], ['コワーキングスペース', '運営会社'], ['倉庫の通用口', '物流課'], ['学習塾の教室', '塾長']];
const CR = { face: '社員は顔だけで入りたい（手ぶら）', finger: '社員は指紋で入りたい', card: '社員は IC カードで入りたい', mobile: '社員はスマホで入りたい', qr: '来客の高橋さんは QR コードで入りたい', pin: '社員は暗証番号でも入りたい' }, WHO = { qr: 3 };
const BASIC = 6;                                   // 1〜6 は基本の問題。7 から先は、番号ごとに新しい客（きりがない）
/* 無限の客先：[場所, 依頼主, 扉 1, 扉 2]。共用の扉は、停電で必ず施錠 */
const SITE = [['マンション', '管理組合', '共用玄関', '管理室'], ['テナントビル', '管理会社', '共用通路', '機械室'], ['オフィス', '総務部', '入口', '役員室'], ['データセンター', '運用部', '前室', 'サーバー室'], ['クリニック', '院長', '職員口', '薬品庫'], ['工場', '工場長', '事務所', '材料庫'], ['研究所', '主任研究員', '研究棟の入口', '試薬室'], ['コワーキングスペース', '運営会社', '共用入口', '会議室'], ['倉庫', '物流課', '通用口', '貴重品庫'], ['学習塾', '塾長', '講師室', '教材庫'], ['保育園', '園長', '職員口', '事務室'], ['図書館', '館長', '職員通用口', '閉架書庫'], ['ホテル', '支配人', '従業員口', '金庫室'], ['スポーツジム', '店長', '会員入口', 'スタッフ室'], ['美術館', '学芸課', '搬入口', '収蔵庫'], ['印刷会社', '品質管理部', '作業場', '原稿の保管室'], ['学生寮', '寮長', '共用玄関', '寮務室'], ['銀行の事務センター', '業務部', '事務室', '書庫']];
const readers = Object.values(T).filter(t => t.reader && t.host).flatMap(t => t.vars.map((v, i) => ({ t, i, cr: t.cred.concat(v[1].cred || []), poe: v[1].poe || t.poe })));
const forDoor = (c, k, i) => c.R.filter(x => x.k === k && (x.d === undefined || x.d === i)), reader = (c, i) => { const need = forDoor(c, 'cred', i).map(x => x.v), poe = has(c, 'poe'); return readers.find(x => need.every(k => x.cr.includes(k)) && (!poe || x.poe)); };
const BLACK = { lock: '停電しても、鍵は掛かったままにしたい', unlock: '停電したら、鍵が開くようにしたい', work: '停電しても、認証で入れるようにしたい' };
function endless(lv, seed) {
  const r = rng(seed * 7 + lv), pick = a => a[Math.floor(r() * a.length)], n = lv === 3 ? 2 : 1, S = pick(SITE), first = lv === 3 || r() < .6 ? 0 : 1, names = n > 1 ? S.slice(2) : [S[2 + first]];
  const c = { lv, seed, who: S[1], title: S[0] + (n > 1 ? '' : 'の' + names[0]), doors: n, names, R: [] }, R = c.R, ds = names.map((q, i) => i), N = d => d === undefined ? '' : `【${names[d]}】`, put = (k, ic, t, o) => R.push(Object.assign({ k, ic, t: N(o && o.d) + t }, o));
  const split = p => n > 1 && r() < p, own = (sp, f) => sp ? ds.forEach(d => f(d)) : f(undefined);   // 扉ごとに変えるか、全部同じか
  const CRS = lv === 1 ? ['face', 'face', 'face', 'face', 'card', 'finger', 'mobile'] : ['face', 'face', 'face', 'face', 'face', 'face', 'finger', 'card', 'mobile', 'pin'], cr = {};
  own(split(.5), d => { const v = pick(CRS); (d === undefined ? ds : [d]).forEach(i => { cr[i] = v; }); put('cred', '👤', CR[v], { v, d }); }); const vis = lv > 1 && r() < .45; if (vis) put('cred', '🔳', CR.qr, { v: 'qr', d: n > 1 ? 0 : undefined });
  const sh = names.some(q => /共用/.test(q)); own(split(.45), d => { const v = (d === undefined ? sh : /共用/.test(names[d])) ? 'lock' : pick(lv === 1 ? ['lock', 'lock', 'lock', 'unlock'] : ['lock', 'lock', 'lock', 'unlock', 'work']); put('black', '🌑', BLACK[v], { v, d }); });
  own(n > 1 && (cr[0] !== cr[1] || r() < .4), d => { const q = cr[d || 0]; if (lv > 1 && r() < .5) put('exit', '🚪', '出るときも' + ({ face: '顔', finger: '指紋' }[q] || 'カード') + 'で認証して、記録を残したい', { v: 'auth', c: /face|finger/.test(q) ? q : 'card', d }); else put('exit', '✋', '出るときはボタンで開けたい', { v: 'btn', d }); });
  put('secure', '🛡', '外の端末を壊されても、開けられないようにしたい'); if (lv > 1) put('fire', '🔥', '火災のときは、自動で開くようにしたい'); if (lv > 1 && r() < .4) put('poe', '🔌', '外の端末の近くに電源がない。LAN だけで動かしたい');
  if (lv === 3) { const u = vis && r() < .5 ? [3, '高橋'] : [2, '鈴木']; put('deny', '⛔', u[1] + 'さんは入れないでほしい', { u: u[0], d: 1 }); if (r() < .4) put('remote', '🌐', 'サーバーは本社（192.168.20.10）にある。変えられない'); }
  /* 運用の細かい注文を、1〜2 個 */
  const one = () => n > 1 ? pick(ds) : undefined, ex = { open: () => { const v = 4 + Math.floor(r() * 12); put('open', '⏱', pick(['荷物が多い', '台車を使う', '車いすの人が通る', '扉まで少し歩く']) + `ので、解錠を ${v} 秒にしたい`, { v, d: one() }); }, shut: () => put('shut', '🚪', '後ろの人がつづけて入らないよう、閉まったらすぐ施錠したい', { d: one() }), held: () => { const v = pick([15, 20, 25, 30, 40, 45, 50, 60]); put('held', '🚨', `扉を ${v} 秒開けたままにしたら、警報を出したい`, { v, d: one() }); }, ip: () => { const v = 10 * (2 + Math.floor(r() * 23)); put('ip', '🔢', `端末の IP は 192.168.10.${v}〜${v + 9} の中で、固定にしたい`, { v }); }, quit: () => put('quit', '👋', '鈴木さんは退職した。どの扉からも入れないようにしたい', { u: 2 }) };
  let l = Object.keys(ex).filter(k => k !== 'quit' || !R.some(x => x.k === 'deny' && x.u === 2)); for (let i = r() < .5 ? 1 : 2; i; i--) { const k = pick(l); l = l.filter(q => q !== k && !(k === 'open' && q === 'shut') && !(k === 'shut' && q === 'open')); ex[k](); }
  return ds.every(i => reader(c, i)) ? c : endless(lv, seed + 1e9 + 7);   // 合う機種がない組み合わせは作らない
}
function make(lv, seed) {
  if (seed > BASIC) { const c = endless(lv, seed); c.seed = seed; return c; }
  const r = rng(seed * 7 + lv), pick = a => a[Math.floor(r() * a.length)], pl = pick(PLACE), R = []; const c = { lv, seed, title: pl[0], who: pl[1], doors: lv === 3 ? 2 : 1, R };
  const cr = pick(lv === 1 ? ['face', 'face', 'face', 'face', 'card', 'finger'] : ['face', 'face', 'face', 'face', 'face', 'face', 'finger', 'card', 'mobile', 'pin']); R.push({ k: 'cred', v: cr, ic: '👤', t: CR[cr] }); if (lv > 1 && r() < .5) R.push({ k: 'cred', v: 'qr', ic: '🔳', t: CR.qr });
  const bl = /共用/.test(pl[0]) ? 'lock' : pick(lv === 1 ? ['lock', 'lock', 'lock', 'lock', 'unlock'] : ['lock', 'lock', 'lock', 'lock', 'unlock', 'work']); R.push({ k: 'black', v: bl, ic: '🌑', t: { lock: '停電しても、鍵は掛かったままにしたい', unlock: '停電したら、鍵が開くようにしたい', work: '停電しても、認証で入れるようにしたい' }[bl] });
  R.push(lv > 1 && r() < .5 ? { k: 'exit', v: 'auth', c: /face|finger/.test(cr) ? cr : 'card', ic: '🚪', t: '出るときも' + ({ face: '顔', finger: '指紋' }[cr] || 'カード') + 'で認証して、記録を残したい' } : { k: 'exit', v: 'btn', ic: '✋', t: '出るときはボタンで開けたい' });
  R.push({ k: 'secure', ic: '🛡', t: '外の端末を壊されても、開けられないようにしたい' });
  if (lv > 1) R.push({ k: 'fire', ic: '🔥', t: '火災のときは、自動で開くようにしたい' }); if (lv > 1 && r() < .45) R.push({ k: 'poe', ic: '🔌', t: '外の端末の近くに電源がない。LAN だけで動かしたい' });
  if (lv === 3) { R.push({ k: 'deny', ic: '⛔', t: '2 枚目の扉には、鈴木さんを入れないでほしい' }); if (r() < .5) R.push({ k: 'remote', ic: '🌐', t: 'サーバーは本社（192.168.20.10）にある。変えられない' }); } return c;
}
const has = (c, k, v) => c.R.find(x => x.k === k && (v === undefined || x.v === v));
/* 最初に現場にあるもの：扉・サーバー（別ネットワークならルーターも） */
function start(c) { const s = E.fresh(); s.site = []; for (let i = 0; i < c.doors; i++) s.site.push(E.add(s, 'door', 1040, 300 + i * 480, { n: c.names ? c.names[i] : c.doors > 1 ? '扉 ' + (i + 1) : '扉' })); s.pcId = E.add(s, 'pc', 90, 110); s.rtId = E.add(s, 'router', 260, 110); if (has(c, 'remote')) { Object.assign(D(s, s.pcId).net, { ip: '192.168.20.10', gw: '192.168.20.1' }); E.lay(s, s.pcId, s.rtId, { k: 'lan', pb: 'B' }); } return s; }
function check(c, s) {
  const o = [], add = (x, ok, why) => o.push({ ic: x.ic, t: x.t, ok: !!ok, why: ok ? '' : why || '' }), base = E.tester(s), map = s.site.map(id => s.srv.doors.find(d => E.physDoor(s, d) === id)), all = map.every(Boolean), mk = d => E.masterOf(s, d.entry);
  const acc = E.accept(s), bad = acc.filter(x => !x.ok); add({ ic: '✅', t: '受入試験（すべての扉）' }, all && acc.length && !bad.length, all ? bad.map(x => x.t).slice(0, 2).join('、') : '扉ごとに、錠・ドア設定が必要');
  const sato = (w, d) => { const g = E.goodCred(w, d, d.entry); if (g) E.auth(w, d.entry, g[0], g[1]); return !!g; };
  /* その人が、読める認証を全部試しても入れないこと */
  const shut = (d, id) => { const m = mk(d), u = E.PEOPLE.find(z => z.id === id), rd = D(s, d.entry); return !!m && u.cred.filter(k => E.credOf(rd).includes(k)).every(k => { const w = E.clone(base); E.auth(w, d.entry, id, k); E.run(w, .8); return E.locked(w, E.physDoor(s, d)); }); };
  for (const x of c.R) { const each = f => all && (x.d === undefined ? map.every(f) : f(map[x.d]));
    if (x.k === 'open') add(x, each(d => { const w = E.clone(base), p = E.physDoor(s, d); if (!sato(w, d)) return false; let n = 0; for (let i = 0; i < (x.v + 3) * 10; i++) { E.run(w, .1); if (!E.locked(w, p)) n++; } return Math.abs(n / 10 - x.v) <= .6; }), '解錠している時間が、注文とちがう');
    if (x.k === 'shut') add(x, each(d => { const w = E.clone(base), p = E.physDoor(s, d); if (!sato(w, d)) return false; E.run(w, .8); if (E.locked(w, p)) return false; E.openDoor(w, p, 'out'); E.run(w, .5); E.closeDoor(w, p); E.run(w, .7); return E.locked(w, p); }), '閉まっても、しばらく解錠のまま');
    if (x.k === 'held') add(x, each(d => { const w = E.clone(base), p = E.physDoor(s, d), al = () => { const m = E.masterOf(w, d.entry); return !!(m && m.drt[d.id] && m.drt[d.id].al.held); }; if (!sato(w, d)) return false; E.run(w, .8); E.openDoor(w, p, 'out'); E.run(w, x.v - 1); if (al()) return false; E.run(w, 2.5); return al(); }), '警報が出ないか、出る時間がちがう');
    if (x.k === 'ip') add(x, each(d => { const m = mk(d), q = m && m.net.ip.split('.'); return m && !m.net.dhcp && q.slice(0, 3).join('.') === '192.168.10' && +q[3] >= x.v && +q[3] <= x.v + 9 && E.online(s, m); }), '固定でないか、範囲の外の IP を使っている');
    if (x.k === 'quit') add(x, each(d => shut(d, x.u)), '鈴木さんがまだ入れる'); if (x.k === 'deny' && x.u) add(x, each(d => shut(d, x.u)), 'この人が入れてしまう');
    if (x.k === 'cred') add(x, each(d => { const w = E.clone(base); if (!E.credOf(D(w, d.entry)).includes(x.v)) return false; E.auth(w, d.entry, WHO[x.v] || 1, x.v); E.run(w, .8); return !E.locked(w, E.physDoor(s, d)); }), 'この認証で解錠しない。機種・照合・権限を確認');
    if (x.k === 'black') { const w = E.clone(base); E.setMains(w, false); E.run(w, 3); if (x.v === 'lock') add(x, each(d => E.locked(w, E.physDoor(s, d))), '停電で開いてしまう'); if (x.v === 'unlock') add(x, each(d => !E.locked(w, E.physDoor(s, d))) && all, '停電しても開かない'); if (x.v === 'work') add(x, each(d => { const p = E.physDoor(s, d), g = E.goodCred(w, d, d.entry), z = E.clone(w); if (!E.locked(z, p) || !g) return false; E.auth(z, d.entry, g[0], g[1]); E.run(z, .8); return !E.locked(z, p); }), '停電中に認証が動かない'); }
    if (x.k === 'exit') add(x, x.v === 'auth' ? each(d => { if (!d.exit) return false; const w = E.clone(base); if (!E.credOf(D(w, d.exit)).includes(x.c)) return false; E.auth(w, d.exit, 1, x.c); E.run(w, .8); return !E.locked(w, E.physDoor(s, d)); }) : each(d => d.btn && !d.btnLog), x.v === 'auth' ? '退室側の端末で、この認証ができない' : '退室ボタンの設定がない');
    if (x.k === 'secure') add(x, each(d => { const q = D(s, E.split(d.relay)[0]); return q && !(T[q.ty].reader && q.side === 'out'); }), '室外の端末のリレーを使っている');
    if (x.k === 'fire') { const w = E.clone(base); E.setFire(w, true); E.run(w, 1.5); add(x, each(d => !E.locked(w, E.physDoor(s, d)) && E.locked(base, E.physDoor(s, d))), '火災で開かない扉がある'); }
    if (x.k === 'poe') add(x, each(d => { const q = D(s, d.entry), p = E.poeSrc(s, q); return p && p.ok && Math.abs(E.volt(s, q.id + '.P+', q.id + '.P-')) < 3; }), '端末が PoE で動いていない');
    if (x.k === 'deny' && !x.u) { const d = map[1], ok = d && (() => { const m = mk(d), rd = D(s, d.entry), w = E.clone(base), u = m && m.users.find(z => z.id === 2), cr = u && ['card', 'face', 'finger'].find(z => E.credOf(rd).includes(z) && !E.canMatch(m, rd, z)); if (!cr) return false; E.auth(w, d.entry, 2, cr); E.run(w, .8); return E.locked(w, E.physDoor(s, d)); })(); add(x, ok, '鈴木さんが入れてしまう'); }
    if (x.k === 'remote') { const p = D(s, s.pcId); add(x, p && p.net.ip === '192.168.20.10' && each(d => mk(d) && E.online(s, mk(d))), 'サーバーと接続できていない'); }
  } return o;
}
/* 退室側に合う子機：顔の端末には顔、指紋の端末には指紋、カードの端末にはカード */
const pair = r => T[r].cred.includes('face') ? (r === 'fs2' ? 'fs2' : 'bs3') : T[r].cred.includes('finger') ? 'ber2' : 'xpd2';
/* 扉 1 枚分を組む（ひな形・答えの例・試験で共用） */
function buildDoor(s, doorId, o) {
  o = Object.assign({ reader: 'bs3', va: 0, fn: 'ue', exit: 'btn', fire: false, poe: false, ups: 'none', ip: '192.168.10.51' }, o); const q = D(s, doorId), y = q.y, A = (t, x, dy, p) => E.add(s, t, x, y + dy, Object.assign({ door: doorId }, p)), P = (t, x, dy) => A(t, x, dy, { sw: true, ups: o.ups, door: undefined });
  const rd = A(o.reader, 470, 0, { side: 'out', va: o.va }), sio = A('sio2', 760, 0), lock = A('lock', 890, -80, { fn: o.fn, dio: 'ok' }), sen = A('sen', 890, 70), ps = P('psu12', 640, -160), pl = P('psu24', 800, 110);
  E.wire(s, ps, sio, [['+', 'P+'], ['-', 'P-']], { len: 3 }); if (!o.poe) { const pt = P(T[o.reader].v[0] > 20 ? 'psu24' : 'psu12', 300, 0); E.wire(s, pt, rd, [['+', 'P+'], ['-', 'P-']], { len: 3 }); }
  E.wire(s, rd, sio, [['A0', 'A0'], ['B0', 'B0'], ['G0', 'G0']], { len: 20 }); D(s, rd).term = true; E.wire(s, pl, lock, [['+', 'S+']]); E.wire(s, lock, sio, [['S-', o.fn === 'us' ? 'NC0' : 'NO0']]); E.wire(s, pl, sio, [['-', 'COM0']]); E.wire(s, sen, sio, [['1', 'IN1'], ['2', 'IG']]);
  let btn, r2; if (o.exit === 'btn') { btn = A('btn', 1050, -280); E.wire(s, btn, sio, [['1', 'IN0'], ['2', 'IG']]); D(s, sio).term = true; } else { const x = o.exitReader || pair(o.reader); r2 = A(x, 900, 210, { side: 'in', term: true }); if (T[x].host) D(s, r2).rs = 'slave'; const p2 = P(T[x].v[0] > 20 ? 'psu24' : 'psu12', 720, 210); E.wire(s, p2, r2, [['+', 'P+'], ['-', 'P-']], { len: 3 }); E.wire(s, sio, r2, [['A0', 'A0'], ['B0', 'B0']].concat(T[x].terms.some(t => t[0] === 'G0') ? [['G0', 'G0']] : []), { m: 'tp', p: 2, len: 5 }); }
  const hub = o.hub; E.lay(s, rd, hub, { k: 'lan' }); Object.assign(D(s, rd).net, { dhcp: false, ip: o.ip }); let fire; if (o.fire) { fire = o.fire; E.wire(s, fire, rd, [['1', 'IN0'], ['2', 'IG']]); } E.run(s, 3);
  let e; if (o.remote) { Object.assign(D(s, rd).net, { d2s: true, srvIp: '192.168.20.10' }); D(s, s.pcId).net.fw = true; e = E.addWaiting(s, rd); } else e = E.register(s, rd, o.ip, 51211); if (e) throw Error(e); for (const x of [sio, r2]) if (x) { e = E.addSlave(s, rd, x); if (e) throw Error(e); }
  const d = E.addDoor(s, rd); Object.assign(d, { n: q.n, relay: sio + '.0', sen: sio + '.IN1', senSw: 'NC', btn: btn ? sio + '.IN0' : '', exit: r2 || '' }); return { rd, d };
}
/* 火報の接点は、各扉の端末の IN0 に来ている。火災警報（高度な制御）1 つで、すべての扉を開ける */
const fires = (s, L) => { const z = E.fireIn(s, L, L.map(d => d.entry + '.IN0')); if (L.length > 1) z.scope = 'global'; };
function site(s, o) { const hub = E.add(s, o.poe ? 'poe' : 'hub', 400, 110, { ups: o.ups || 'none' }); s.pcId = s.pcId || E.add(s, 'pc', 90, 110); s.rtId = s.rtId || E.add(s, 'router', 260, 110); if (!E.usedPort(s, s.pcId, 'LAN')) E.lay(s, s.pcId, hub, { k: 'lan' }); E.lay(s, s.rtId, hub, { k: 'lan', pa: 'A' }); return hub; }
function solve(c) {
  const s = start(c), poe = !!has(c, 'poe'), H = s.site.map((q, i) => reader(c, i)); if (!H.every(Boolean)) return null; const of = (k, i) => forDoor(c, k, i)[0], ip = has(c, 'ip');
  const hub = site(s, { poe, ups: has(c, 'black', 'work') ? 'ok' : 'none' }), fire = has(c, 'fire') ? E.add(s, 'fire', 300, 300 + 130) : false;
  const L = s.site.map((id, i) => { const b = of('black', i).v, x = of('exit', i), d = buildDoor(s, id, { reader: H[i].t.id, va: H[i].i, fn: b === 'unlock' ? 'us' : 'ue', exit: x.v, exitReader: { finger: 'ber2', card: 'xpd2' }[x.c], poe, ups: b === 'work' ? 'ok' : 'none', hub, fire, remote: !!has(c, 'remote'), ip: '192.168.10.' + ((ip ? ip.v : 51) + i) }).d; if (of('open', i)) d.open = of('open', i).v; if (of('held', i)) d.held = of('held', i).v; if (of('shut', i)) d.close = true; return d; });
  const U = n => s.srv.users.find(u => u.id === n), can = f => { const l = L.filter((d, i) => f(i)).map(d => d.id); return l.length === L.length ? true : l.length ? l : false; }, by = { 1: true, 2: true, 4: true }; by[3] = can(i => forDoor(c, 'cred', i).some(x => x.v === 'qr') && !forDoor(c, 'deny', i).some(x => x.u === 3)); const no2 = has(c, 'deny') && has(c, 'deny').u !== 3; if (no2) by[2] = [L[0].id]; if (has(c, 'quit')) U(2).exp = true; Object.assign(s.srv, E.AC.permit(s.srv.doors, by)); if (fire) fires(s, L);
  Object.keys(s.srv.dev).forEach(id => E.sync(s, id)); E.run(s, 3); return s;
}
/* シミュレータのひな形 */
const TPL = [['空の現場', () => E.fresh()], ['扉 1 枚（端末＋Secure I/O 2）', () => tpl(1, {})], ['入退室とも顔認証・扉 1 枚', () => tpl(1, { exit: 'auth' })], ['入退室とも顔以外（指紋・カード）・扉 1 枚', () => tpl(1, { reader: 'bew2', exit: 'auth' })], ['入室は顔、退室はカード・扉 1 枚', () => tpl(1, { exit: 'auth', exitReader: 'xpd2' })], ['扉 2 枚・PoE・火報つき', () => tpl(2, { poe: true, va: 1, fire: true })], ['制御盤 CoreStation 40・扉 1 枚', () => core()], ['電源盤と端子台つき・扉 1 枚', () => boxed()], ['制御盤 CoreStation 40・扉 2 枚（インターロック向き）', () => core(2)], ['扉 2 枚・入退室とも FaceStation F2（人数制限・Global 向き）', () => tpl(2, { reader: 'fsf2', exit: 'auth', exitReader: 'fsf2', fire: true })]];
/* 電源と Secure I/O 2 を盤に納め、扉へ行く線をすべて端子台に通す */
function boxed() {
  const s = tpl(1, {}), f = t => E.list(s, d => d.ty === t), [ps, pt] = f('psu12').map(d => d.id), pl = f('psu24')[0].id, sio = f('sio2')[0].id, rd = f('bs3')[0].id, lock = f('lock')[0].id, btn = f('btn')[0].id, sen = f('sen')[0].id; s.cab = s.cab.filter(c => c.k === 'lan');
  const box = E.add(s, 'panel', 640, 560); D(s, pt).n = '端末用 12 V'; D(s, ps).n = 'I/O 用 12 V'; D(s, pl).n = '錠用 24 V'; for (const [id, x, y] of [[pt, 500, 480], [ps, 590, 480], [pl, 680, 480], [sio, 800, 480]]) { Object.assign(D(s, id), { x, y }); const e = E.stow(s, id, box); if (e) throw Error(e); } const tb = E.add(s, 'tb', 640, 640); D(s, tb).bar[4] = true;
  const w = (a, b, p, o) => E.wire(s, a, b, p, o), P2 = [['+', 'P+'], ['-', 'P-']]; w(ps, sio, P2, { len: 1 }); w(pl, tb, [['+', 'a1']], { len: 1 }); w(sio, tb, [['NO0', 'a2']], { len: 1 }); w(sio, pl, [['COM0', '-']], { len: 1 }); w(sio, tb, [['IN0', 'a3'], ['IN1', 'a4'], ['IG', 'a5']], { len: 1, m: 'cpev', p: 2 }); w(pt, tb, [['+', 'a7'], ['-', 'a8']], { len: 1 }); w(sio, tb, [['A0', 'a9'], ['B0', 'a10'], ['G0', 'a11']], { len: 1, m: 'tp', p: 2 });
  w(tb, lock, [['b1', 'S+'], ['b2', 'S-']]); w(tb, btn, [['b3', '1'], ['b5', '2']]); w(tb, sen, [['b4', '1'], ['b6', '2']]); w(tb, rd, [['b7', 'P+'], ['b8', 'P-']], { len: 20 }); w(tb, rd, [['b9', 'A0'], ['b10', 'B0'], ['b11', 'G0']], { len: 20, m: 'tp', p: 2 }); E.run(s, 5); s.ev = []; s.flow = []; return s;
}
/* CoreStation 40 に扉 2 枚。扉 1 の内側と扉 2 の外側の間が、小部屋になる使い方 */
function core2() {
  const s = E.fresh(), dr = [0, 1].map(i => E.add(s, 'door', 1040, 330 + i * 480)), hub = site(s, {}), c = E.add(s, 'cs40', 660, 570), en = E.add(s, 'encr', 520, 700, { sw: true }), W = (a, b, l, o) => E.wire(s, a, b, l, o); W(en, c, [['+', 'P+'], ['-', 'P-']], { len: 1 }); E.lay(s, c, hub, { k: 'lan' }); D(s, c).term = true; Object.assign(D(s, c).net, { dhcp: false, ip: '192.168.10.60' });
  const L = dr.map((door, i) => { const y = 330 + i * 480, rd = E.add(s, 'fs2', 400, y, { side: 'out', rs: 'slave', term: true }), pt = E.add(s, 'psu24', 230, y, { sw: true }), lock = E.add(s, 'lock', 890, y - 80, { dio: 'ok', door }), pl = E.add(s, 'psu24', 800, y + 130, { sw: true }), sen = E.add(s, 'sen', 890, y + 80, { door }), btn = E.add(s, 'btn', 1050, y - 280 + i * 60, { door }), p = i + 1, a = 'IN' + i * 2, b = 'IN' + (i * 2 + 1);
    W(pt, rd, [['+', 'P+'], ['-', 'P-']], { len: 3 }); W(c, rd, [['A' + p, 'A0'], ['B' + p, 'B0'], ['G' + p, 'G0']], { len: 30 }); W(pl, lock, [['+', 'S+']]); W(lock, c, [['S-', 'NO' + i]]); W(pl, c, [['-', 'COM' + i]]); W(btn, c, [['1', a], ['2', 'IG']]); W(sen, c, [['1', b], ['2', 'IG']]); return { rd, a, b, i }; });
  E.run(s, 3); let e = E.register(s, c, '192.168.10.60', 51211); for (const q of L) e = e || E.addSlave(s, c, q.rd); if (e) throw Error(e); for (const q of L) Object.assign(E.addDoor(s, q.rd), { relay: c + '.' + q.i, btn: c + '.' + q.a, sen: c + '.' + q.b, senSw: 'NC' }); E.sync(s, c); E.run(s, 3); s.ev = []; s.flow = []; return s;
}
function tpl(n, o) { const s = E.fresh(), ds = []; for (let i = 0; i < n; i++) ds.push(E.add(s, 'door', 1040, 300 + i * 480)); const hub = site(s, o), fire = o.fire ? E.add(s, 'fire', 300, 430) : false; const L = ds.map((d, i) => buildDoor(s, d, Object.assign({}, o, { hub, fire, ip: '192.168.10.' + (51 + i) })).d); if (fire) fires(s, L); Object.keys(s.srv.dev).forEach(id => E.sync(s, id)); E.run(s, 3); s.ev = []; s.flow = []; return s; }
function core(n) {
  if (n === 2) return core2(); const s = E.fresh(), door = E.add(s, 'door', 1040, 330), hub = site(s, {}), c = E.add(s, 'cs40', 660, 330), en = E.add(s, 'encr', 560, 150, { sw: true }), rd = E.add(s, 'fs2', 400, 330, { side: 'out', rs: 'slave', term: true }), pt = E.add(s, 'psu24', 230, 330, { sw: true }), lock = E.add(s, 'lock', 890, 250, { dio: 'ok', door }), pl = E.add(s, 'psu24', 800, 500, { sw: true }), sen = E.add(s, 'sen', 890, 410, { door }), btn = E.add(s, 'btn', 1050, 50);
  E.wire(s, en, c, [['+', 'P+'], ['-', 'P-']], { len: 1 }); E.wire(s, pt, rd, [['+', 'P+'], ['-', 'P-']], { len: 3 }); E.wire(s, c, rd, [['A1', 'A0'], ['B1', 'B0'], ['G1', 'G0']], { len: 30 }); D(s, c).term = true; E.wire(s, pl, lock, [['+', 'S+']]); E.wire(s, lock, c, [['S-', 'NO0']]); E.wire(s, pl, c, [['-', 'COM0']]); E.wire(s, btn, c, [['1', 'IN0'], ['2', 'IG']]); E.wire(s, sen, c, [['1', 'IN1'], ['2', 'IG']]); E.lay(s, c, hub, { k: 'lan' }); Object.assign(D(s, c).net, { dhcp: false, ip: '192.168.10.60' }); E.run(s, 3);
  const e = E.register(s, c, '192.168.10.60', 51211) || E.addSlave(s, c, rd); if (e) throw Error(e); Object.assign(E.addDoor(s, rd), { relay: c + '.0', btn: c + '.IN0', sen: c + '.IN1', senSw: 'NC' }); E.sync(s, c); E.run(s, 3); s.ev = []; s.flow = []; return s;
}
return { BASIC, make, start, check, solve, buildDoor, site, TPL, has };
});
