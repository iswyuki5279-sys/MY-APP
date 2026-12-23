// 実行：node games/access_lab/sim.test.js
const S = require('./sim.js'); let n = 0, bad = 0; const ok = (c, m) => { n++; if (!c) { bad++; console.log('NG', m); } };
const all = s => S.accept(s).filter(x => !x.ok).map(x => x.t);
for (const o of [{}, { sw: 'AUR' }, { kind: 'EML' }, { remote: true }]) { const f = all(S.complete(o)); ok(!f.length, JSON.stringify(o) + f); }
/* 停電動作：錠の種類 × どの電源が切れたか */
const lk = (o, f) => { const s = S.complete(o); f(s); S.run(s, 3); return S.locked(s); };
for (const [o, m, l, t, si] of [[{ sw: 'AUT' }, true, true, true, true], [{ sw: 'AUR' }, false, false, true, true], [{ kind: 'EML' }, false, false, true, true]]) {
  ok(lk(o, s => { s.mains = false; }) === m, '全停電' + JSON.stringify(o)); ok(lk(o, s => { s.psu.psuL.on = false; }) === l, '錠電源のみ断');
  ok(lk(o, s => { s.psu.psuT.on = false; }) === t, '端末電源のみ断'); ok(lk(o, s => { s.psu.psuS.on = false; }) === si, 'SIO2電源のみ断');
}
ok(lk({ sw: 'AUR' }, s => { s.psu.psuL.ups = 'ok'; s.mains = false; }) === true, 'AUR+UPS は施錠保持');
/* 錠スイッチと接点の食い違い */
{ const s = S.complete({ sw: 'AUT' }); s.lock.sw = 'AUR'; S.run(s, 1); ok(!S.locked(s), 'AUR+NO は待機中に解錠'); ok(all(s).length, '受入で不合格'); }
/* 優先度 */
{ const s = S.complete({}); s.bs3.op = 'lock'; S.auth(s, 1); S.run(s, 1); ok(S.locked(s), 'Lock 中は正しいカードでも不可'); s.fire.on = true; S.run(s, 1); ok(!S.locked(s), '火災が管理者 Lock に勝つ'); }
{ const s = S.complete({ sw: 'AUR' }); s.fire.on = true; S.run(s, 1); ok(!S.locked(s), '火災で解錠'); s.fire.on = false; S.run(s, 5); ok(!S.locked(s), '復旧後も Clear まで解錠'); }
/* a接点の断線は気づけない／b接点は火災扱い */
{ const s = S.complete({}); S.disconnect(s, s.wires.findIndex(w => w.includes('fire.1'))); s.fire.on = true; S.run(s, 1); ok(S.locked(s), 'a接点断線で火災解錠しない'); }
{ const s = S.complete({}); s.fire.type = 'b'; s.srv.door.fire.sw = 'NC'; S.sync(s); S.run(s, 1); ok(S.locked(s), 'b接点 平常'); S.disconnect(s, s.wires.findIndex(w => w.includes('fire.1'))); S.run(s, 1); ok(!S.locked(s), 'b接点断線で解錠側'); }
/* 警報 */
{ const s = S.complete({}); S.openDoor(s, true); S.run(s, 1); ok(s.bs3.alarms.forced, 'こじ開け→強制開放'); }
{ const s = S.complete({}); S.auth(s, 1); S.run(s, .5); S.openDoor(s); S.run(s, 5); ok(!s.bs3.alarms.held && !s.bs3.alarms.forced, '10秒前は無警報'); S.run(s, 7); ok(s.bs3.alarms.held, '長時間開放'); }
{ const s = S.complete({}); S.thumb(s); S.run(s, .3); S.openDoor(s); S.run(s, .5); ok(s.bs3.alarms.forced, 'サムターン退室は強制開放になる'); S.closeDoor(s); S.run(s, 1); ok(S.locked(s), '閉めて再施錠'); }
/* ダイオード逆 → 短絡保護 */
{ const s = S.complete({ sw: 'AUR' }); s.wires = s.wires.filter(w => !w.join().includes('dio')); S.connect(s, 'dio.A', 'lock.L+'); S.connect(s, 'dio.K', 'lock.L-'); S.run(s, 1); ok(s.psu.psuL.trip && !S.locked(s), 'ダイオード逆で短絡'); ok(S.inspect(s).some(x => x.t.includes('ダイオード') && x.lv === 'ng'), '点検でも検出'); }
/* 電圧降下：手計算 24V・80Ω・往復 */
{ const s = S.complete({ sw: 'AUR' }); s.cables = { 'lock|psuL': { awg: 20, len: 100 }, 'lock|sio2': { awg: 20, len: 100 }, 'psuL|sio2': { awg: 20, len: 5 } }; S.run(s, .5); const R = 33.31 * .205, v = 24 * 80 / (80 + R + .1); ok(Math.abs(s.el.vl - v) < .1, '降下 ' + s.el.vl + ' / ' + v); }
{ const s = S.complete({ sw: 'AUR' }); s.cables = { 'lock|psuL': { awg: 24, len: 100 }, 'lock|sio2': { awg: 24, len: 100 } }; S.run(s, 1); ok(!S.locked(s), '細く長い線で電圧不足'); }
/* SIO2 に 24V、12Vの錠電源 */
{ const s = S.complete({}); s.psu.psuS.v = 24; S.run(s, 1); ok(!s.sio2.on, 'SIO2 24V 不可'); }
{ const s = S.complete({}); s.psu.psuL.v = 12; ok(all(s).includes('権限のあるカードで解錠する'), '錠12Vで解錠しない'); }
/* ネットワーク */
const cn = (o, f) => { const s = S.complete(o); f(s); S.run(s, 1); return s; };
{ const s = cn({}, s => { s.bs3.net.ip = '192.168.11.50'; }); ok(!s.srv.conn && !S.reach(s).ok, 'サブネット違い'); ok(S.searchDevice(s).ok, '同じ L2 なら検索では見える'); S.auth(s, 1); S.run(s, .5); ok(!S.locked(s), 'サーバー断でも端末だけで開く'); ok(s.bs3.q.length, '記録をためる'); s.bs3.net.ip = '192.168.10.50'; S.run(s, 1); ok(!s.bs3.q.length && s.srv.log.some(l => l.m.includes('認証成功')), '再接続で送信'); }
{ const s = cn({}, s => { s.bs3.net.dhcp = true; }); ok(!s.srv.conn, 'DHCP で IP が変わると切断'); s.rt.dhcp = false; ok(S.devIp(s).ip.startsWith('169.254.'), 'DHCP 失敗'); }
{ const s = cn({ remote: true }, s => { s.pc.fw = false; }); ok(!s.srv.conn, 'FW'); ok(!S.searchDevice(s).ok, '別ネットワークは検索不可'); }
{ const s = cn({ remote: true }, s => { s.bs3.net.gw = ''; }); ok(!s.srv.conn, 'GW なし'); } { const s = cn({}, s => { s.pc.fw = false; }); ok(s.srv.conn, 'Server→Device は受信規則に依存しない'); }
{ const s = cn({}, s => { s.bs3.net.ip = '192.168.10.10'; }); ok(/重複/.test(S.reach(s).why), 'IP 重複'); }
/* RS-485 */
{ const s = S.complete({}); s.wires = s.wires.filter(w => !/TRX/.test(w.join())); S.connect(s, 'bs3.TRXP', 'sio2.D-'); S.connect(s, 'bs3.TRXN', 'sio2.D+'); S.run(s, 1); ok(/逆/.test(S.rs485(s).why), '485 逆'); ok(all(s).length, ''); }
/* 全ての線を 1 本ずつ外す：例外なし・状態が矛盾しない。機能に効く線は受入で落ちる */
for (const o of [{}, { sw: 'AUR' }, { kind: 'EML' }]) { const base = S.complete(o); for (let i = 0; i < base.wires.length; i++) { const s = S.clone(base), w = s.wires[i].join('-'); S.disconnect(s, i); S.run(s, 1); const f = all(s); S.why(s); S.inspect(s); ok(Object.values(s.el.x).every(Number.isFinite), 'NaN ' + w); const harmless = /SG|dio|fire|rt\./.test(w); ok(harmless ? !f.length : f.length, JSON.stringify(o) + '断線 ' + w + ' → ' + f); ok(!(s.door.open && S.locked(s)), '矛盾'); } }
/* 何もつないでいない状態 */
{ const s = S.fresh(); S.run(s, 1); S.why(s); S.inspect(s); ok(!S.accept(s).every(x => x.ok), ''); }
{ const s = S.complete({}), t = Date.now(); S.run(s, 60); console.log('60秒分の計算', Date.now() - t, 'ms'); }
console.log(n - bad + '/' + n + ' 合格'); process.exit(bad ? 1 : 0);
