/* node content.test.js [lesson|1|2|3] … 教材と客先要件の試験（SPEC §6）。引数なしは全部。1〜3 は要件の級。分けて同時に走らせると速い */
'use strict';
const E = require('./engine.js'), L = require('./lessons.js'), C = require('./cases.js'), D = E.D; let ok = 0, ng = 0; const t = (n, c) => { if (c) ok++; else { ng++; console.log('NG', n); } };
const only = process.argv[2], cab = (s, a, b) => s.cab.find(c => c.k === 'cpev' && [c.a, c.b].includes(s.I[a]) && [c.a, c.b].includes(s.I[b])), g = (s, r) => D(s, s.I[r]), sat = (s, r, c) => E.auth(s, s.I[r], 1, c || 'card'), W = (s, a, b, p, o) => E.wire(s, s.I[a], s.I[b], p, o), PW = [['+', 'P+'], ['-', 'P-']];
const fnSet = (s, v) => { const l = g(s, 'lock'); l.cover = false; const e = E.setFn(s, l, 'fn', v); l.cover = true; if (e) throw Error(e); };
/* 手順ごとの解き方。各手順は「やる前は未達成・やると達成」であること */
const SOL = {
  b1: [s => W(s, 'pt', 'rd', PW, { len: 3 }), s => W(s, 'ps', 'sio', PW, { len: 3 }), s => { g(s, 'pt').sw = g(s, 'ps').sw = true; }],
  b2: [s => W(s, 'rd', 'sio', [['A0', 'A0'], ['B0', 'B0']]), s => E.join(s, cab(s, 'rd', 'sio'), 'G0', 'G0', 2) && W(s, 'rd', 'sio', [['G0', 'G0']]), s => { g(s, 'rd').term = g(s, 'sio').term = true; }],
  b3: [s => fnSet(s, 'us'), s => W(s, 'pl', 'lock', [['+', 'S+']]), s => W(s, 'lock', 'sio', [['S-', 'NC0']]), s => W(s, 'sio', 'pl', [['COM0', '-']]), s => { g(s, 'lock').dio = 'ok'; }, s => { g(s, 'pl').sw = true; }],
  b4: [s => W(s, 'btn', 'sio', [['1', 'IN0'], ['2', 'IG']]), s => W(s, 'sen', 'sio', [['1', 'IN1'], ['2', 'IG']])],
  b5: [s => { for (const r of ['rd', 'pc', 'rt']) E.lay(s, s.I[r], s.I.hub, { k: 'lan', pa: r === 'rt' ? 'A' : undefined }); }, s => { Object.assign(g(s, 'rd').net, { dhcp: false, ip: '192.168.10.50' }); }, () => {}],
  b6: [s => E.register(s, s.I.rd, '192.168.10.50', 51211), s => E.addSlave(s, s.I.rd, s.I.sio)],
  b7: [s => E.addDoor(s, s.I.rd), s => { s.srv.doors[0].relay = s.I.sio + '.0'; }, s => { s.srv.doors[0].btn = s.I.sio + '.IN0'; }, s => Object.assign(s.srv.doors[0], { sen: s.I.sio + '.IN1', senSw: 'NC' }), s => E.sync(s, s.I.rd), () => {}],
  b8: [s => W(s, 'p2', 'r2', PW, { len: 3 }), s => W(s, 'sio', 'r2', [['A0', 'A0'], ['B0', 'B0']]), s => { g(s, 'sio').term = false; g(s, 'r2').term = true; }, s => { E.addSlave(s, s.I.rd, s.I.r2); s.srv.doors[0].exit = s.I.r2; E.sync(s, s.I.rd); }, s => sat(s, 'r2')],
  o1: [s => E.auth(s, s.I.rd, 3, 'card'), s => { sat(s, 'rd'); E.run(s, 1.2); E.openDoor(s, s.I.door, 'out'); E.run(s, 1); E.closeDoor(s, s.I.door); }, s => { E.run(s, 4); sat(s, 'rd'); E.run(s, 1.2); E.openDoor(s, s.I.door, 'out'); E.run(s, 12); }, s => { E.closeDoor(s, s.I.door); E.command(s, s.srv.doors[0].id, 'clear'); E.run(s, 4); E.force(s, s.I.door); }],
  o2: [s => { g(s, 'pt').sw = false; }, s => { g(s, 'pt').sw = true; g(s, 'ps').sw = false; }, s => { g(s, 'ps').sw = true; E.setMains(s, false); }, s => { E.setMains(s, true); g(s, 'pl').ups = 'ok'; E.run(s, 5); E.setMains(s, false); }],
  o3: [s => E.setMains(s, false), s => E.turn(s, s.I.door, 'サムターン'), s => { fnSet(s, 'us'); cab(s, 'lock', 'sio').w[0][2] = 'NC0'; E.setMains(s, true); }, s => { E.setMains(s, false); E.run(s, 1); E.turn(s, s.I.door, '鍵'); }],
  o4: [s => E.setFire(s, true), s => { E.setFire(s, false); E.run(s, 1); E.command(s, s.srv.doors[0].id, 'clear'); }, s => { E.cut(s, cab(s, 'fire', 'rd').id); E.setFire(s, true); }, s => { E.setFire(s, false); g(s, 'fire').kind = 'b'; W(s, 'fire', 'rd', [['1', 'IN0'], ['2', 'IG']]); s.srv.doors[0].fireSw = 'NC'; E.sync(s, s.I.rd); E.run(s, 2); E.command(s, s.srv.doors[0].id, 'clear'); }, s => E.cut(s, cab(s, 'fire', 'rd').id)],
  o5: [s => { g(s, 'rd').net.gw = '192.168.10.1'; }, s => { Object.assign(g(s, 'rd').net, { d2s: true, srvIp: '192.168.20.10' }); }, s => { g(s, 'pc').net.fw = true; }, s => E.addWaiting(s, s.I.rd)],
  t1: [s => { E.setMains(s, false); E.run(s, 1); fnSet(s, 'ue'); E.setMains(s, true); }], t2: [s => { s.srv.doors[0].senSw = 'NC'; E.sync(s, s.I.rd); }], t3: [s => { const w = cab(s, 'rd', 'sio').w; [w[0][2], w[1][2]] = [w[1][2], w[0][2]]; }], t4: [s => { g(s, 'rd').net.dhcp = false; }], t5: [s => E.sync(s, s.I.rd)],
  t6: [s => { E.remove(s, s.I.ps); s.I.ps = E.add(s, 'psu12', 0, 0, { sw: true }); W(s, 'ps', 'sio', PW, { len: 3 }); }], t7: [s => { cab(s, 'pl', 'lock').d = .9; }], t8: [s => { g(s, 'lock').dio = 'ok'; }], t9: [s => { g(s, 'door').jam = false; }], t10: [s => { g(s, 'sio').owner = null; E.run(s, 1); E.addSlave(s, s.I.rd, s.I.sio); E.sync(s, s.I.rd); }]
};
if (!only || only === 'lesson') for (const l of L.list) {
  const s = l.start(), x = {}, go = n => { for (let i = 0; i < n * 10; i++) { E.step(s, .1); if (l.watch) l.watch(s, x); } }; go(2); const sol = SOL[l.id]; t(l.id + ' 手順の数', sol && sol.length === l.steps.length); let pre = 0;
  l.steps.forEach((p, i) => { if (!p[2](s, x)) pre++; else if (!['b5:2', 'b7:5'].includes(l.id + ':' + i)) t(l.id + ' 手順' + (i + 1) + ' は、やる前から達成', false); try { sol[i](s); } catch (e) { t(l.id + ' ' + e.message, false); } go(6); if (l.id === 'o1' && i === 1) go(2); t(l.id + ' 手順' + (i + 1), p[2](s, x)); p[3].forEach(r => t(l.id + ' 光る機器 ' + r, !!D(s, s.I[r]))); });
  for (const w of [l.t, l.goal, l.end, ...l.steps.flatMap(p => [p[0], p[1]])]) t(l.id + ' 型番なし', !/AUT|AUR|美和|MIWA|GOAL|型番/.test(w)); t(l.id + ' 1 手順は短い', l.steps.every(p => p[0].length <= 42));
}
/* 客先要件：何もしないと不合格、答えの例は合格 */
for (let lv = 1; lv <= 3; lv++) if (!only || +only === lv) for (let q = 1; q <= 60; q++) { const c = C.make(lv, q); t('要件 初期は不合格 ' + lv + '-' + q, C.check(c, C.start(c)).filter(x => x.ok).length === 0); const s = C.solve(c); if (!s) { t('要件 解なし ' + lv + '-' + q + JSON.stringify(c.R.map(x => x.v || x.k)), false); continue; } const b = C.check(c, s).filter(x => !x.ok); t('要件 ' + lv + '-' + q + ' ' + b.map(x => x.t + '：' + x.why), !b.length); }
if (!only || only === 'lesson') C.TPL.forEach(([n, f], i) => { const s = f(); if (i) t('ひな形 ' + n + ' ' + E.accept(s).filter(x => !x.ok).map(x => x.t), L.pass(s)); });
console.log('合格', ok, '不合格', ng); process.exit(ng ? 1 : 0);
