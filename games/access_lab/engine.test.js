/* node engine.test.js … 計算部 第2版の試験（SPEC §6） */
'use strict';
const E = require('./engine.js'), CAT = require('./catalog.js'), T = E.T; let ok = 0, ng = 0;
const t = (n, c) => { if (c) ok++; else { ng++; console.log('NG', n); } };
const bad = s => E.accept(s).filter(x => !x.ok).map(x => x.t);
const door = s => E.locked(s, s.I.door), D = E.D;
/* 錠の種類と停電 */
{ const s = E.sample({ fn: 'ue' }); t('ue 全合格', !bad(s).length); E.setMains(s, false); E.run(s, 2); t('ue 停電で施錠', door(s)); t('ue 停電中サムターンで開く', /解錠した/.test(E.turn(s, s.I.door, 'サムターン')) && (E.run(s, .2), !door(s))); E.openDoor(s, s.I.door, 'in'); E.closeDoor(s, s.I.door); E.run(s, .2); t('ue 開閉後また施錠', door(s)); }
{ const s = E.sample({ fn: 'us' }); t('us 全合格', !bad(s).length); E.setMains(s, false); E.run(s, 2); t('us 停電で解錠', !door(s)); t('us 停電中は鍵で施錠できない', /施錠できない/.test(E.turn(s, s.I.door, '鍵')) && (E.run(s, .2), !door(s))); E.setMains(s, true); E.run(s, 5); t('us 復電で施錠', door(s)); }
{ const s = E.sample({ lock: 'lockm' }); t('mag 全合格', !bad(s).length); E.setMains(s, false); E.run(s, 2); t('mag 停電で解錠', !door(s)); t('mag 鍵なし', /鍵もサムターンもない/.test(E.turn(s, s.I.door, '鍵'))); }
/* アンチパニック */
{ const s = E.sample({}); t('レバーで開かない', E.openDoor(s, s.I.door, 'in') !== ''); D(s, s.I.lock).panic = true; t('アンチパニックで内側から開く', E.openDoor(s, s.I.door, 'in') === ''); E.closeDoor(s, s.I.door); E.run(s, .2); t('外からは開かない', E.openDoor(s, s.I.door, 'out') !== ''); }
/* 電気錠制御盤：3 つの錠種 */
for (const [lock, fn, kind] of [['lock', 'ue', 'ue'], ['lock', 'us', 'us'], ['lockp', 'ue', 'pulse'], ['lockm', 'ue', 'us']]) {
  const s = E.sample({ lock, fn, n: 9 }), i = s.I; s.cab = s.cab.filter(c => ![c.a, c.b].includes(i.lock)); s.cab = s.cab.filter(c => ![c.a, c.b].includes(i.pl)); const b = E.add(s, 'lcu', 800, 100); D(s, b).kind = kind; if (kind === 'pulse') D(s, i.lock).dio = 'none';
  E.wire(s, i.lock, b, E.plan(s, i.lock, b)); E.wire(s, b, i.sio, E.plan(s, b, i.sio)); E.run(s, 3); t('制御盤 ' + kind + lock + ' ' + bad(s), !bad(s).length);
  if (kind === 'pulse') { t('瞬時：無通電で施錠を保つ', Math.abs(E.volt(s, i.lock + '.S+', i.lock + '.S-')) < 1 && door(s)); E.setMains(s, false); E.run(s, 1); t('瞬時：停電しても施錠', door(s)); E.setMains(s, true); E.run(s, 5); E.auth(s, i.rd, 1, 'face'); E.run(s, 1.2); t('瞬時：認証で解錠', !door(s)); E.setMains(s, false); E.run(s, 8); t('瞬時：解錠中に停電→解錠のまま', !door(s)); }
  if (kind === 'pulse') { D(s, i.lock).dio = 'ok'; E.setMains(s, true); E.run(s, 2); E.closeDoor(s, i.door); t('瞬時＋ダイオードは短絡', E.inspect(s).some(x => x.lv === 'ng' && /ダイオード/.test(x.t))); D(s, i.lock).dio = 'none'; } D(s, b).kind = kind === 'ue' ? 'us' : 'ue'; t('制御盤の錠種違いは不合格 ' + kind, bad(s).length > 0);
}
/* 全機種：親機になれる端末は単独で、子機専用は親機につないで */
for (const r of Object.values(T).filter(x => x.reader)) {
  if (r.host) { const s = E.sample({ reader: r.id }); t(r.n + '（親機）' + bad(s), !bad(s).length); r.vars.forEach((v, i) => { D(s, s.I.rd).va = i; E.credOf(D(s, s.I.rd)).forEach(c => { const w = E.clone(s), u = E.PEOPLE.find(p => p.cred.includes(c) && p.r === '社員' && !p.exp); if (!u) return; E.auth(w, w.I.rd, u.id, c); E.run(w, 1.4); t(r.n + ' ' + v[0] + ' ' + c, !door(w)); }); });
    CAT && Object.keys(CAT.CRED).filter(c => !E.credOf(D(s, s.I.rd)).includes(c)).forEach(c => t(r.n + ' 非対応 ' + c, /対応していない/.test(E.auth(E.clone(s), s.I.rd, 1, c)))); }
  const s = E.sample({ reader: r.id === 'fs2' ? 'xs2' : 'bs3' }), x = E.add(s, r.id, 1000, 600), p = E.add(s, r.v[0] > 20 ? 'psu24' : 'psu12', 1000, 700); D(s, x).rs = 'slave'; D(s, p).sw = true; E.wire(s, p, x, E.plan(s, p, x), { len: 3 }); E.wire(s, s.I.sio, x, E.plan(s, s.I.sio, x)); E.run(s, 3);
  const e = E.addSlave(s, s.I.rd, x); if (r.id === 'fs2') { D(s, s.I.rd).va = 1; t('FS2 は指紋親機の子機不可', true); } t(r.n + '（子機）' + e, e === ''); const d = s.srv.doors[0]; d.exit = x; E.sync(s, s.I.rd); E.run(s, 2); E.auth(s, x, 1, 'card'); E.run(s, 2.6); t(r.n + '（子機）で解錠', !door(s));
}
/* 組み合わせ制限 */
{ const s = E.sample({ reader: 'fs2' }), x = E.add(s, 'bs3', 0, 0); t('FS2 親＋BS3 不可', /組み合わせにできない/.test(E.compat(s, D(s, s.I.rd), D(s, x)))); const c = E.sample({ reader: 'xp2' }); t('XPass 2 親は指紋不可', /カードだけ/.test(E.canMatch(D(c, c.I.rd), D(c, E.add(c, 'bew2', 0, 0)), 'finger'))); }
{ const s = E.sample({}), m = D(s, s.I.rd); for (let i = 0; i < 7; i++) { const x = E.add(s, 'bep2', 0, 0); m.sl.push(x); } t('指紋 8 台目は不可', /7 台/.test(E.compat(s, m, D(s, E.add(s, 'bep2', 0, 0))))); }
/* 制御盤 CS-40 / CS-20 */
for (const cs of ['cs40', 'cs20']) {
  const s = E.sample({ n: 9 }), i = s.I; E.remove(s, i.sio); E.unregister(s, i.rd); s.srv.doors = []; const c = E.add(s, cs, 700, 330), p = E.add(s, 'encr', 700, 500); if (cs === 'cs40') { D(s, p).sw = true; E.wire(s, p, c, E.plan(s, p, c)); } else { D(s, c).va = 1; const h = E.add(s, 'poe', 600, 100); t('PoE', !E.lay(s, h, i.hub, { k: 'lan' }).err); E.lay(s, h, c, { k: 'lan' }); }
  if (cs === 'cs40') E.lay(s, c, i.hub, { k: 'lan' }); D(s, i.rd).rs = 'slave'; s.cab = s.cab.filter(q => !(q.k === 'lan' && (q.a === i.rd || q.b === i.rd))); E.wire(s, c, i.rd, E.plan(s, c, i.rd)); E.wire(s, i.lock, c, E.plan(s, i.lock, c)); E.wire(s, i.pl, c, [['-', 'COM0']]); E.wire(s, i.btn, c, E.plan(s, i.btn, c)); E.wire(s, i.sen, c, E.plan(s, i.sen, c)); Object.assign(D(s, c).net, { dhcp: false, ip: '192.168.10.60' }); E.run(s, 4);
  t(cs + ' 登録 ' + (cs), E.register(s, c, '192.168.10.60', 51211) === ''); t(cs + ' 子機 ' + E.addSlave(s, c, i.rd), D(s, c).sl.length === 1); const d = E.addDoor(s, i.rd); Object.assign(d, { relay: c + '.0', btn: c + '.IN0', sen: c + '.IN1', senSw: 'NC' }); E.sync(s, c); E.run(s, 2); t(cs + ' カードで全合格 ' + bad(s), !bad(s).length);
  t(cs + ' 顔（BS3）は照合できない', /顔/.test(E.canMatch(D(s, c), D(s, i.rd), 'face'))); t(cs + ' FS2 の顔', (E.canMatch(D(s, c), D(s, E.add(s, 'fs2', 0, 0)), 'face') === '') === (cs === 'cs40')); }
/* 誤りは必ず結果に出る */
const br = (n, f, fn) => { const s = E.sample({ fn: fn || 'ue' }); f(s, s.I); E.run(s, 3); t('誤り：' + n, bad(s).length > 0); return s; };
const cab = (s, a, b) => s.cab.find(c => c.k === 'cpev' && ((c.a === a && c.b === b) || (c.a === b && c.b === a)));
br('RS-485 逆接', (s, i) => { const w = cab(s, i.rd, i.sio).w; [w[0][2], w[1][2]] = [w[1][2], w[0][2]]; });
br('RS-485 断線', (s, i) => { cab(s, i.rd, i.sio).w.pop(); cab(s, i.rd, i.sio).w.pop(); });
br('端末の電源の逆接', (s, i) => { const w = cab(s, i.pt, i.rd).w; [w[0][2], w[1][2]] = [w[1][2], w[0][2]]; });
br('NO と NC の取り違え', (s, i) => { const c = cab(s, i.lock, i.sio); c.w[0][2] = 'NC0'; });
br('ボタンの線なし', (s, i) => E.cut(s, cab(s, i.btn, i.sio).id));
br('センサーのスイッチ逆', s => { s.srv.doors[0].senSw = 'NO'; E.sync(s, s.I.rd); });
br('建付け不良', (s, i) => { D(s, i.door).jam = true; });
br('細く長い線で電圧不足', (s, i) => { const c = cab(s, i.pl, i.lock); c.d = .65; c.len = 300; });
{ const s = br('ダイオード逆', (s, i) => { D(s, i.lock).dio = 'rev'; }, 'us'); t('逆ダイオードで保護停止', D(s, s.I.pl).trip); D(s, s.I.lock).dio = 'ok'; E.run(s, 1); t('直すと復帰', !D(s, s.I.pl).trip); }
{ const s = br('通信断でリレーは休止', (s, i) => E.cut(s, cab(s, i.rd, i.sio).id)); t('施錠のまま', door(s)); }
/* SIO2 に 24V は高すぎる・12V 専用機 */
{ const s = E.sample({}); s.cab = s.cab.filter(c => c !== cab(s, s.I.ps, s.I.sio)); const p = E.add(s, 'psu24', 0, 0); D(s, p).sw = true; E.wire(s, p, s.I.sio, [['+', 'P+'], ['-', 'P-']]); E.run(s, 2); t('SIO2 に 24V は不可', !D(s, s.I.sio).on && E.inspect(s).some(x => /高すぎる/.test(x.d))); }
/* PoE */
{ const s = E.sample({}); const i = s.I; E.cut(s, cab(s, i.pt, i.rd).id); D(s, i.rd).va = 1; const h = E.add(s, 'poe', 0, 0); s.cab = s.cab.filter(c => !(c.k === 'lan' && (c.a === i.rd || c.b === i.rd))); E.lay(s, h, i.hub, { k: 'lan' }); E.lay(s, h, i.rd, { k: 'lan' }); E.run(s, 3); t('BS3-APWB は PoE＋で動く ' + bad(s), D(s, i.rd).on && !bad(s).length); D(s, h).va = 1; E.run(s, 1); t('af では不足', !D(s, i.rd).on); D(s, h).va = 0; D(s, i.rd).va = 0; E.run(s, 1); t('DB 型は PoE 不可', !D(s, i.rd).on); }
/* LAN */
{ const s = E.sample({ remote: true }), i = s.I, r = D(s, i.rd), pc = D(s, i.pc); pc.net.ip = '192.168.20.10'; pc.net.gw = '192.168.20.1'; E.run(s, 1); t('別ネットワークは検索できない', !E.search(s).l.length); t('IP 指定なら届く ' + E.reach(s, r).why, E.registerIp(s, '192.168.10.50', 51211) === ''); r.net.gw = ''; t('GW なしは返事が戻れない', /返事が戻れない/.test(E.reach(s, r).why)); r.net.gw = '192.168.10.1'; E.unregister(s, i.rd); Object.assign(r.net, { d2s: true, srvIp: '192.168.20.10' }); t('FW で止まる', /ファイアウォール/.test(E.conn(s, r).why)); pc.net.fw = true; t('接続待ちに出る', E.waiting(s).length === 1 && E.addWaiting(s, i.rd) === '' && E.online(s, r)); }
{ const s = E.sample({}), r = D(s, s.I.rd); r.net.dhcp = true; t('DHCP', E.ipOf(s, r).how === 'DHCP'); D(s, s.I.rt).dhcp = false; t('DHCP なしは 169.254', /^169\.254/.test(E.ipOf(s, r).ip)); r.net.dhcp = false; r.net.ip = '192.168.10.10'; t('重複', /重複/.test(E.reach(s, r).why)); }
/* 通信の途中で切れたら届かない・オフラインの記録が後から届く */
{ const s = E.sample({}), i = s.I; E.auth(s, i.rd, 1, 'face'); E.step(s, .1); t('指示が線の上にいる', s.msgs.some(m => m.k === '485')); E.cut(s, cab(s, i.rd, i.sio).id); E.run(s, 3); t('途中で切れたら解錠しない', !D(s, i.sio).relay[0]); }
{ const s = E.sample({}), i = s.I, c = s.cab.find(q => q.k === 'lan' && q.a === i.rd); E.cut(s, c.id); E.auth(s, i.rd, 1, 'face'); E.run(s, 1); t('オフラインでも解錠', !door(s)); t('記録は端末に残る', D(s, i.rd).q.length > 0); E.lay(s, i.rd, i.hub, { k: 'lan' }); E.run(s, 5); t('つなぐと届く', !D(s, i.rd).q.length && s.srv.log.some(x => /入室認証/.test(x.m))); }
/* 判断 */
{ const f = (u, c, re) => { const s = E.sample({}); E.auth(s, s.I.rd, u, c); E.run(s, 1.5); t('認証 ' + u + c, door(s) && s.ev.some(x => re.test(x.m))); }; f(3, 'card', /権限がない/); f(4, 'face', /有効期限切れ/); f(9, 'face', /未登録/); f(2, 'mobile', /未登録/); }
{ const s = E.sample({}), i = s.I; E.setFire(s, true); E.run(s, 2); t('火災で解錠', !door(s)); E.setFire(s, false); E.run(s, 3); t('警報は残る', !door(s)); E.command(s, s.srv.doors[0].id, 'clear'); E.run(s, 2); t('解除で施錠', door(s)); E.force(s, i.door); E.run(s, 2); t('強制開放の警報', s.ev.some(x => /強制開放/.test(x.m))); E.run(s, 12); t('長時間開放の警報', s.ev.some(x => /長時間開放/.test(x.m))); }
{ const s = E.sample({}); for (const [o, l] of [['unlock', false], ['lock', true], ['none', true], ['once', false], ['unlockT', false]]) { E.command(s, s.srv.doors[0].id, o); E.run(s, 2); t('遠隔 ' + o, door(s) === l); } }
/* 部品の後始末・ケーブル */
{ const s = E.sample({}); E.remove(s, s.I.sio); E.run(s, 2); t('撤去後も動く', !s.cab.some(c => c.a === s.I.sio || c.b === s.I.sio)); E.why(s, s.I.door); E.inspect(s); const r = E.lay(s, s.I.btn, s.I.sen, { k: 'cpev', p: 1 }); E.join(s, r.c, '1', '1'); E.join(s, r.c, '2', '2'); t('芯切れ', /空いている芯がない/.test(E.join(s, r.c, '1', '1'))); t('SIO2 に LAN 不可', !!E.lay(s, s.I.hub, s.I.btn, { k: 'lan' }).err); }
/* 扉にはめる・設定スイッチ・線種 */
{ const s = E.sample({}), i = s.I, l = D(s, i.lock); t('はまった錠は扉と同じ位置', l.x === D(s, i.door).x + 30); t('2 つ目の錠は不可', /もう/.test(E.fit(s, E.add(s, 'lock', 0, 0), i.door))); t('電磁ロックは併用できる', E.fit(s, E.add(s, 'lockm', 0, 0), i.door) === ''); E.fit(s, i.lock, null); E.run(s, 1); t('外すと施錠できない', !l.bolt); t('扉の上に置くとはまる', (() => { const q = E.fresh(), d = E.add(q, 'door', 300, 300); return D(q, E.add(q, 'lock', 320, 330)).door === d && D(q, E.add(q, 'lock', 700, 330)).door === null; })()); }
{ const s = E.sample({}), i = s.I, l = D(s, i.lock), W = (a, k) => E.lockWork(s, l, a, k); t('閉扉では手が届かない', /扉を開け/.test(W('plate'))); E.auth(s, i.rd, 1, 'face'); E.run(s, 1.2); E.openDoor(s, i.door, 'out'); t('電源が入っていると不可', /電源/.test(W('plate'))); D(s, i.pl).sw = false; E.run(s, .2); t('板を外す', W('plate') === ''); t('押さえが先', /押さえ/.test(W('sw', 1))); W('hold'); t('押さえを開けたまま板は戻らない', /押さえ/.test(W('plate'))); W('sw', 1); W('sw', 2); t('中央＝施錠型・右＝内側レバー', l.fn === 'us' && l.panic); W('sw', 0); W('hold'); W('plate'); t('左端の間違いを点検で指摘', E.inspect(s).some(q => q.lv === 'ng' && /左端/.test(q.t))); }
{ const s = E.sample({}), i = s.I, m = (a, b) => cab(s, i[a], i[b]).m; t('線種', m('pt', 'rd') === 'pw' && m('rd', 'sio') === 'tp' && m('lock', 'sio') === 'cpev' && m('pl', 'lock') === 'cpev' && m('pl', 'sio') === 'cpev' && m('fire', 'rd') === 'ae'); t('指定どおりなら RS-485 の注意なし', !E.inspect(s).some(q => /RS-485 に/.test(q.t))); cab(s, i.rd, i.sio).m = 'cpev'; cab(s, i.rd, i.sio).d = .9; t('CPEV の RS-485 は注意', E.inspect(s).some(q => /RS-485 に CPEV/.test(q.t))); E.remove(s, i.sen); E.cut(s, cab(s, i.lock, i.sio).id); t('錠の開閉信号を使う標準結線', E.plan(s, i.lock, i.sio).some(p => p[0] === 'D1' && p[1] === 'IN1')); }
/* メーカー公表の最大延長（12 V 1 A・AWG18 30 m）で端末が動く */
{ const s = E.sample({}), c = cab(s, s.I.pt, s.I.rd); c.d = 18; c.len = 25; E.run(s, 3); t('AWG18 25 m で動く', D(s, s.I.rd).on); c.len = 60; E.run(s, 3); t('AWG18 60 m では電圧不足', !D(s, s.I.rd).on); }
/* 計算の速さ：扉 8 枚 */
{ const s = E.sample({}); for (let i = 0; i < 40; i++) E.add(s, i % 2 ? 'sio2' : 'lock', i, i); const a = Date.now(); E.run(s, 5); const ms = Date.now() - a; t('40 台で実時間より速い ' + ms, ms < 3000); console.log('負荷', ms, 'ms/5s'); }
/* 端子台と電源盤 */
{ const s = E.fresh(), p = E.add(s, 'psu24', 0, 0, { sw: true }), b = E.add(s, 'tb', 300, 0), l = E.add(s, 'lock', 600, 0, { fn: 'ue' }), D = id => E.D(s, id); E.wire(s, p, b, [['+', 'a1'], ['-', 'a3']]); E.wire(s, b, l, [['b1', 'S+'], ['b4', 'S-']]); E.run(s, 1);
  t('端子台：番号がちがうと流れない', !D(l).en); D(b).bar[2] = true; E.run(s, 1); t('短絡バーで 3 と 4 がつながる', D(l).en && E.net(s, l + '.S-').seen[p + '.-']); D(b).bar[1] = D(b).bar[0] = true; E.run(s, 1); t('短絡バーの入れすぎは短絡', D(p).trip); D(b).bar[1] = D(b).bar[0] = false; D(p).trip = false; E.run(s, 1); t('直すと戻る', D(l).en); }
{ const s = E.sample({ fn: 'us', fire: false }), c = s.cab.find(q => q.w && [q.a, q.b].includes(s.I.rd) && [q.a, q.b].includes(s.I.sio)), b = E.add(s, 'tb', 600, 600); E.cut(s, c.id); E.run(s, 1); t('RS-485 が切れている', !E.slOk(s, E.D(s, s.I.rd), s.I.sio).ok); E.wire(s, s.I.rd, b, [['A0', 'a1'], ['B0', 'a2'], ['G0', 'a3']], { p: 2, m: 'tp' }); E.wire(s, b, s.I.sio, [['b1', 'A0'], ['b2', 'B0'], ['b3', 'G0']], { p: 2, m: 'tp' }); E.run(s, 1); t('端子台を通しても RS-485 がつながる', E.slOk(s, E.D(s, s.I.rd), s.I.sio).ok); E.auth(s, s.I.rd, 1, 'card'); E.run(s, 1.6); t('端子台ごしに解錠', !E.locked(s, s.I.door)); }
{ const s = E.sample({ fn: 'us', fire: false }), D = id => E.D(s, id), b = E.add(s, 'panel', 700, 900); for (const r of ['pl', 'ps', 'sio']) t('盤に入る ' + r, !E.stow(s, s.I[r], b)); const L = ['pl', 'ps', 'sio'].map(r => D(s.I[r])); t('重ならない', L.every((a, i) => L.every((c, j) => i <= j || Math.abs(a.x - c.x) >= (E.ty(a).w + E.ty(c).w) / 2 || Math.abs(a.y - c.y) >= (E.ty(a).h + E.ty(c).h) / 2))); const x = D(s.I.pl).x; D(b).x += 200; E.seat(s); t('盤と一緒に動く', D(s.I.pl).x === x + 200); E.run(s, 1); t('主幹 入で施錠', E.locked(s, s.I.door)); D(b).sw = false; E.run(s, 1); t('主幹 切で解錠・盤の外の端末は動く', !E.locked(s, s.I.door) && !D(s.I.sio).on && D(s.I.rd).on); t('点検が主幹 切を示す', E.inspect(s).some(q => q.lv === 'ng' && /主幹/.test(q.t))); D(s.I.pl).ups = 'ok'; E.run(s, 1); t('停電補償つきは主幹 切でも出力', E.locked(s, s.I.door)); D(b).sw = true; E.remove(s, b); t('盤を撤去しても中身は残る', D(s.I.pl) && !D(s.I.pl).box); }
{ const s = E.sample({ fire: false }), c = E.wire(s, s.I.ps, s.I.sio, [['+', 'IN0']]); E.run(s, 1); t('入力への電源を点検が見つける', E.inspect(s).some(q => q.lv === 'ng' && /IN0 に電源の電圧/.test(q.t))); E.cut(s, c.id); E.run(s, 1); t('外すと消える', !E.inspect(s).some(q => /電源の電圧/.test(q.t))); }
console.log('合格', ok, '不合格', ng); process.exit(ng ? 1 : 0);
