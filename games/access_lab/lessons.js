/* ACCESS LAB 教材（SPEC §5）。1 手順＝1 行。くわしい説明は「？」で開く。
   steps: [すること, ヒント, 判定(s, x), 光らせる機器の役割[]]。x は学習者の行動の記録 */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(require('./engine.js')); else root.LES = make(root.ENG); })(this, function (E) {
'use strict';
const D = E.D, H = (s, a, b) => { const f = t => { const i = t.indexOf('.'); return s.I[t.slice(0, i)] + t.slice(i); }; return !!E.net(s, f(a)).seen[f(b)]; }, d = (s, r) => D(s, s.I[r]);
const either = (s, a, b, c, e) => (H(s, a, c) && H(s, b, e)) || (H(s, a, e) && H(s, b, c)), pass = s => { const r = E.accept(s); return r.length > 0 && r.every(x => x.ok); };
const SEE = [['pt', 'ps', 'rd', 'sio'], ['pt', 'ps', 'rd', 'sio'], ['pt', 'ps', 'rd', 'sio', 'door', 'lock', 'pl'], ['pt', 'ps', 'rd', 'sio', 'door', 'lock', 'pl', 'btn', 'sen']];
function stage(n, o) { const s = E.sample(Object.assign({ n, fn: 'us', fire: false }, o)); const see = SEE[n]; for (const r of Object.keys(s.I)) if (see ? !see.includes(r) : r === 'fire' && !(o && o.fire)) { E.remove(s, s.I[r]); } if (n < 3 && s.I.lock && D(s, s.I.lock)) D(s, s.I.lock).fn = 'ue'; s.ev = []; return s; }
const CPEV = '下の「ケーブル」から CPEV を選び、つなぎたい 2 台を順にタップ。端子の画面で芯をつなぐ。';
const L = [];
const B = (id, t, goal, start, steps, end) => L.push({ g: 'つくる', id, t, goal, start, steps, end });
B('b1', '電源をつなぐ', '端末と Secure I/O 2 に、別々の電源を。', () => stage(0), [
  ['電源 12 V と BioStation 3 をつなぐ', CPEV + '電源の ＋ → 端末の電源＋（赤）、− → 電源−（黒）。', s => H(s, 'pt.+', 'rd.P+') && H(s, 'pt.-', 'rd.P-'), ['pt', 'rd']],
  ['もう 1 つの電源と Secure I/O 2 をつなぐ', '同じ手順。Secure I/O 2 は 12 V 専用。', s => H(s, 'ps.+', 'sio.P+') && H(s, 'ps.-', 'sio.P-'), ['ps', 'sio']],
  ['2 つの電源を入れる', '電源をタップして「電源」を入にする。', s => d(s, 'rd').on && d(s, 'sio').on && !d(s, 'rd').boot, ['pt', 'ps']]], '結線を確かめてから電源を入れる。この順番を守る。');
B('b2', '端末と Secure I/O 2 をつなぐ', '解錠の指示は RS-485 で送る。', () => stage(1), [
  ['TRXP → D＋、TRXN → D− をつなぐ', CPEV + '逆にすると通信できない。', s => E.link(s, d(s, 'rd'), d(s, 'sio')).ok, ['rd', 'sio']],
  ['GND どうしもつなぐ', 'ケーブルをタップ →「端子を編集」で追加できる。', s => H(s, 'rd.G0', 'sio.G0'), ['rd', 'sio']],
  ['両端の終端抵抗を入れる', '端末と Secure I/O 2 をそれぞれタップし、「終端抵抗」を入に。', s => d(s, 'rd').term && d(s, 'sio').term, ['rd', 'sio']]], '錠を動かすリレーを扉の内側に置くのは、室外の端末を外されても開けられないようにするため。');
B('b3', '電気錠をつなぐ', '停電したら開く扉にする。', () => { const s = stage(2); d(s, 'lock').fn = 'ue'; return s; }, [
  ['錠のスイッチを「通電で施錠」にする', '錠をタップ → 前面の板を外す → 切り替える → 板を戻す。', s => d(s, 'lock').fn === 'us' && d(s, 'lock').cover, ['lock']],
  ['電源 24 V の ＋ → 錠のソレノイド＋', CPEV + '必要なのは 1 芯だけ。', s => H(s, 'pl.+', 'lock.S+'), ['pl', 'lock']],
  ['錠のソレノイド− → Secure I/O 2 の NC', 'NC は、ふだんつながっている接点。ふだん通電＝ふだん施錠。', s => H(s, 'lock.S-', 'sio.NC0'), ['lock', 'sio']],
  ['Secure I/O 2 の COM → 電源 24 V の −', 'これで電気の道が一周する。', s => H(s, 'sio.COM0', 'pl.-'), ['sio', 'pl']],
  ['錠に保護ダイオードを付ける', '錠をタップ →「保護ダイオード」→ 帯を＋側。', s => d(s, 'lock').dio === 'ok', ['lock']],
  ['電源 24 V を入れて施錠する', '', s => E.locked(s, s.I.door), ['pl', 'door']]], '停電すると電気が切れて開く。錠のスイッチと接点（NC・NO）は必ず組で決める。');
B('b4', 'ボタンとセンサー', '端末に、外の出来事を知らせる線。', () => stage(3), [
  ['退室ボタン → IN0 と GND', CPEV, s => either(s, 'btn.1', 'btn.2', 'sio.IN0', 'sio.IG'), ['btn', 'sio']],
  ['ドアセンサー → IN1 と GND', '扉が閉まると、接点も閉じる。', s => either(s, 'sen.1', 'sen.2', 'sio.IN1', 'sio.IG'), ['sen', 'sio']]], '端末は扉を見ていない。接点が閉じているか開いているかだけで判断する。');
B('b5', 'ネットワークにつなぐ', 'LAN ケーブルと IP アドレスの両方が要る。', () => { const s = stage(4); return s; }, [
  ['端末・サーバー・ルーターをハブにつなぐ', '「ケーブル」→ LAN → 2 台をタップ。ルーターはポート A。', s => ['rd', 'pc'].every(r => E.l2(s, s.I[r], 'LAN', s.I.rt, 'A')), ['rd', 'pc', 'rt', 'hub']],
  ['端末を固定 IP 192.168.10.50 にする', '端末をタップ →「ネットワーク」→ 固定。', s => !d(s, 'rd').net.dhcp && d(s, 'rd').net.ip === '192.168.10.50', ['rd']],
  ['サーバーと互いに届くようにする', '届かないときは、端末の「ネットワーク」に理由が出る。', s => E.reach(s, d(s, 'rd')).ok, ['rd', 'pc']]], 'DHCP のままだと、IP が変わったときにサーバーが端末を見失う。');
B('b6', 'BioStar X に登録する', '先に端末（親機）、次に Secure I/O 2（子機）。', () => stage(5), [
  ['「デバイスを検索」で端末を追加する', '右の「BioStar X」→ デバイス。', s => E.online(s, d(s, 'rd')), ['pc', 'rd']],
  ['「子機を検索」で Secure I/O 2 を追加する', '登録した端末の行にある。', s => s.srv.sl[s.I.sio] === s.I.rd, ['rd', 'sio']]], '端末を登録すると、端末の中のユーザーは消える。運用中の端末では注意する。');
B('b7', 'ドアを設定して、試験する', 'どの線が何かを、端末に教える。', () => stage(6), [
  ['ドアを追加し、入室デバイスを端末にする', '「BioStar X」→ ドア。', s => s.srv.doors.some(q => q.entry === s.I.rd), ['pc']],
  ['ドアリレーを Secure I/O 2 にする', '', s => s.srv.doors.some(q => q.relay === s.I.sio + '.0'), ['sio']],
  ['退室ボタン：IN0・N/O', '押すと閉じる接点なので N/O。', s => s.srv.doors.some(q => q.btn === s.I.sio + '.IN0' && q.btnSw === 'NO'), ['btn']],
  ['ドアセンサー：IN1・N/C', '正常（閉扉）のとき閉じている接点なので N/C。', s => s.srv.doors.some(q => q.sen === s.I.sio + '.IN1' && q.senSw === 'NC'), ['sen']],
  ['「適用」で端末に送る', '送るまでは、サーバーの中だけの設定。', s => d(s, 'rd').doors.length > 0 && !s.srv.dirty[s.I.rd], ['pc', 'rd']],
  ['「点検」の受入試験にすべて合格する', '', pass, ['door']]], '端末から扉まで、すべてつながった。「認証」で実際に試してみよう。');
B('b8', '退室側にも認証機を付ける', '子機は「かざすだけ」。照合は親機がする。', () => { const s = stage(7); s.I.r2 = E.add(s, 'xpd2', 760, 600, { side: 'in', door: s.I.door }); s.I.p2 = E.add(s, 'psu12', 560, 620, { sw: true }); return s; }, [
  ['XPass D2 に電源をつなぐ', CPEV, s => d(s, 'r2').on, ['p2', 'r2']],
  ['Secure I/O 2 から RS-485 を数珠つなぎにする', 'D＋ → TRXP、D− → TRXN。XPass D2 に RS-485 の GND 端子はない。', s => E.link(s, d(s, 'rd'), d(s, 'r2')).ok, ['sio', 'r2']],
  ['終端抵抗を、新しい両端に付け直す', '真ん中になった Secure I/O 2 は切、XPass D2 は入。', s => !d(s, 'sio').term && d(s, 'r2').term && d(s, 'rd').term, ['sio', 'r2']],
  ['子機に追加し、退室デバイスにして「適用」', '「BioStar X」→ デバイス → 子機を検索。次にドア。', s => d(s, 'rd').doors.some(q => q.exit === s.I.r2), ['pc']],
  ['退室側でカードをかざして解錠する', '「認証」→ 佐藤のカード → XPass D2 をタップ。', s => s.ev.some(e => /退室認証/.test(e.m)), ['r2']]], '入室と退室の両方を記録できる。だれが中にいるかがわかる。');
const O = (id, t, goal, start, steps, end, watch) => L.push({ g: 'うごかす', id, t, goal, start, steps, end, watch });
const see = k => (s, x) => !!x[k], ran = (s, r) => s.ev.some(e => r.test(e.m));
O('o1', '通す・断る・警報', '画面の「流れ」を見ながら動かす。', () => E.sample({ fire: false }), [
  ['来客（高橋）のカードをかざす → 断られる', '「認証」で選び、端末をタップ。', see('deny'), ['rd']], ['社員のカードで解錠し、扉を開けて閉める', '扉は 3D の窓か、扉をタップして動かす。', see('pass'), ['rd', 'door']],
  ['扉を開けたまま待つ → 長時間開放', '10 秒を超えると警報。', see('held'), ['door']], ['「警報解除」のあと、扉をこじ開ける → 強制開放', '「BioStar X」→ 監視。', see('forced'), ['door']]], '警報は、端末から見えたことだけで決まる。', (s, x) => {
  if (ran(s, /権限がない/)) x.deny = 1; if (ran(s, /入室認証.*解錠/) && ran(s, /閉扉/)) x.pass = 1; if (ran(s, /長時間開放/)) x.held = 1; if (ran(s, /強制開放/)) x.forced = 1; });
O('o2', '停電：どの電源が切れたか', '「通電で施錠」の扉。', () => E.sample({ fn: 'us', fire: false }), [
  ['端末の電源だけ切る → 施錠のまま', '錠への電気は続くから。', see('pt'), ['pt']], ['Secure I/O 2 の電源だけ切る → 施錠のまま', '端末の電源を戻してから。リレーは休止（NC が閉）のまま。', see('ps'), ['ps']],
  ['停電させる → 解錠', '下の「できごと」にある。', see('out'), ['pl']], ['24 V 電源に停電補償を付けて停電 → 施錠のまま', '復電させてから、電源をタップ。', see('ups'), ['pl']]], '電源を 1 つずつ切ったときの動きは、回路からの推論。現場では実際に切って確かめる。', (s, x) => {
  const on = r => E.psuLive(s, d(s, r)), k = E.locked(s, s.I.door), sure = k && !d(s, 'door').open; if (sure && !on('pt') && on('ps') && on('pl')) x.pt = 1; if (sure && on('pt') && !on('ps') && on('pl')) x.ps = 1; if (!s.mains && !k) x.out = 1; if (!s.mains && sure && d(s, 'pl').ups === 'ok') x.ups = 1; });
O('o3', '錠の種類と停電', '鍵とサムターンが効くかも試す。', () => { const s = E.sample({ fire: false }); return s; }, [
  ['「通電で解錠」の錠：停電 → 施錠のまま', '', see('ue'), ['door']], ['停電中に、サムターンで開ける', '扉をタップ → サムターン。', see('tt'), ['door']],
  ['「通電で施錠」に変え、線を NC へ移して復電 → 施錠', '停電中のほうが安全に切り替えられる。線は錠と Secure I/O 2 の間のケーブル。', see('us'), ['lock', 'sio']], ['停電 → 解錠。鍵をかけようとする → かからない', '', see('key'), ['door']]], '停電で解錠する錠は、停電中は鍵でも閉められない。閉める手段を別に用意する。', (s, x) => {
  const l = d(s, 'lock'), k = E.locked(s, s.I.door); if (l.fn === 'ue' && !s.mains && k) x.ue = 1; if (l.fn === 'ue' && !s.mains && ran(s, /サムターンで解錠/)) x.tt = 1; if (l.fn === 'us' && s.mains && k && l.en) x.us = 1; if (l.fn === 'us' && !s.mains && ran(s, /鍵では施錠できない/)) x.key = 1; });
O('o4', '火災：信号線が切れていたら', '「通電で解錠」の扉を、火報で開ける。', () => E.sample({}), [
  ['火災を起こす → 解錠', '下の「できごと」。', see('f1'), ['fire', 'door']], ['火災を止め、警報を解除 → 施錠', '「BioStar X」→ 監視。', see('norm'), ['pc']], ['火報の線を撤去して、火災 → 開かない', '線が切れていても、だれも気づかない。', see('cut'), ['fire', 'rd']],
  ['火報を b 接点に、設定を N/C に変え、線を付け直す', '火災を止めてから。変えたら「適用」。', see('nc'), ['fire']], ['もう一度、線を撤去 → 解錠される', '線が切れると、安全な側に倒れる。', see('safe'), ['fire', 'door']]], 'これが「フェイルセーフ」。火報盤が a・b どちらの接点を出せるか、着工前に確認する。', (s, x) => {
  const c = H(s, 'fire.1', 'rd.IN0') || H(s, 'fire.2', 'rd.IN0'), f = d(s, 'fire'), k = E.locked(s, s.I.door), q = d(s, 'rd').doors[0], a = q && d(s, 'rd').drt[q.id] && d(s, 'rd').drt[q.id].fire; if (c && f.on && !k && f.kind === 'a') x.f1 = 1; if (x.f1 && !f.on && !a && k) x.norm = 1; if (!c && f.on && k) x.cut = 1; if (x.cut && c && f.kind === 'b' && q && q.fireSw === 'NC' && !f.on && !a) x.nc = 1; if (x.nc && !c && !k) x.safe = 1; });
O('o5', 'サーバーが別のネットワークにあるとき', '端末のほうから、つなぎに行く。', () => { const s = stage(5, { remote: true, fn: 'ue' }); Object.assign(d(s, 'pc').net, { ip: '192.168.20.10', gw: '192.168.20.1' }); d(s, 'rd').net.gw = ''; return s; }, [
  ['端末にゲートウェイ 192.168.10.1 を入れる', '別のネットワークへの出口。', s => E.reach(s, d(s, 'rd')).ok, ['rd', 'rt']], ['接続方向を「端末 → サーバー」にし、サーバー 192.168.20.10 を入れる', 'ポートは 51212。', s => d(s, 'rd').net.d2s && d(s, 'rd').net.srvIp === '192.168.20.10' && +d(s, 'rd').net.srvPort === 51212, ['rd']],
  ['サーバーのファイアウォールで受信を許可する', 'サーバーをタップ。今度はサーバーが受ける側。', s => d(s, 'pc').net.fw, ['pc']], ['「接続待ちデバイス」から追加する', '', s => E.online(s, d(s, 'rd')), ['pc']]], '検索は同じ LAN の中だけ。ルーターの先には届かない。');
const F = (id, t, voice, mut, hints, end, o) => L.push({ g: 'なおす', id, t, goal: '「' + voice + '」', trouble: true, hints, end, start: () => { const s = E.sample(Object.assign({ fire: false }, o)); mut(s, r => d(s, r)); E.run(s, 5); s.ev = []; s.flow = []; return s; }, steps: [['原因を直して、受入試験にすべて合格する', '', pass, []]] });
const cab = (s, a, b) => s.cab.find(c => c.k === 'cpev' && ((c.a === s.I[a] && c.b === s.I[b]) || (c.a === s.I[b] && c.b === s.I[a])));
F('t1', 'ふだんから鍵が掛からない', 'かざさなくても開いてしまう', (s, g) => { g('lock').fn = 'us'; }, ['錠に電気は流れている？', '電気がないのに解錠している。錠のスイッチは？'], '施工中に「通電で施錠」にして、戻し忘れた例。');
F('t2', '閉まっているのに警報が出る', '扉は閉まっているのに、長時間開放の警報が出る', s => { s.srv.doors[0].senSw = 'NO'; E.sync(s, s.I.rd); }, ['端末から見て、扉は開いている？ 閉まっている？', 'センサーの N/C・N/O は？'], 'N/C と N/O が逆だと、開と閉が逆に見える。');
F('t3', '認証は成功するのに開かない', '端末は「どうぞ」と言うのに、鍵が開かない', s => { const w = cab(s, 'rd', 'sio').w; [w[0][2], w[1][2]] = [w[1][2], w[0][2]]; }, ['「流れ」はどこで止まる？', 'RS-485 の＋と−は？'], '照合は端末、錠を動かすのは Secure I/O 2。その間が切れていた。');
F('t4', '端末がサーバーから消えた', 'カードでは入れるのに、画面では切断になっている', (s, g) => { g('rd').net.dhcp = true; }, ['端末の今の IP と、登録した IP を比べる', 'DHCP で IP が変わった'], 'サーバーと切れても、端末は自分で照合できる。ただし記録は届かない。');
F('t5', '新しい設定が効かない', '退室ボタンを設定したのに、押しても開かない', s => { const q = s.srv.doors[0], b = q.btn; q.btn = ''; E.sync(s, s.I.rd); E.run(s, 2); q.btn = b; E.mark(s, q); }, ['ボタンの接点は動いている？', '画面の設定は、端末に送った？'], '動くのは、端末が持っている設定。画面の設定ではない。');
F('t6', 'Secure I/O 2 が動かない', '電源を交換したら、ランプがつかない', s => { E.remove(s, s.I.ps); const p = s.I.ps = E.add(s, 'psu24', 640, 480, { sw: true, n: '交換した電源' }); E.wire(s, p, s.I.sio, [['+', 'P+'], ['-', 'P-']], { len: 3 }); }, ['電源の端子は何 V？', 'Secure I/O 2 の定格は？'], '24 V をつないでいた。端末は両対応でも、Secure I/O 2 は 12 V 専用。実機では故障のおそれ。');
F('t7', '遠い扉だけ開かない', '電源から離れた扉だけ、認証しても開かない', s => { const c = cab(s, 'pl', 'lock'); c.d = .65; c.len = 250; }, ['解錠中の錠は何 V？', 'ケーブルの太さと長さは？'], '細く長い線で電圧が下がっていた。太くするか、電源を近くに置く。');
F('t8', '錠用の電源が落ちる', '電源を入れると、すぐ止まる', (s, g) => { g('lock').dio = 'rev'; }, ['どこかで短絡している', '保護ダイオードの向きは？'], '帯のある側が＋。逆だと電源を短絡する。', { fn: 'us' });
F('t9', '閉めても鍵が掛からない', '扉を閉めても、引くと開く。警報は出ていない', (s, g) => { g('door').jam = true; }, ['錠の電気とスイッチは正しい？', '電気が正しいなら、残りは機械。3D の「錠」で見る'], 'かんぬきが受けに入っていなかった。端末が知っているのは扉の開閉だけ。最後は手で引いて確かめる。');
F('t10', 'Secure I/O 2 を登録できない', '他の現場から持ってきたものが、検索に出ない', (s, g) => { E.removeSlave(s, s.I.sio); g('sio').owner = 'other'; }, ['配線は正常。前の端末を覚えている', '初期化（INIT ボタン）'], '別の端末と組んだ状態が残っていた。INIT ボタンで初期化してから登録する。');
L.forEach((l, i) => { l.no = i + 1; });
const WORDS = [['親機・子機', 'RS-485 でつなぐ相手。照合と判断は親機がする。子機はかざすだけ。'], ['RS-485', '2 本の線（＋と−）で通信する方式。数珠つなぎにできる。'], ['終端抵抗', 'バスの両端に 1 つずつ付ける 120 Ω。信号の反射を防ぐ。'], ['CPEV', '通信・信号用のケーブル。心線を 2 本ずつより合わせてある。0.9-2P なら直径 0.9 mm が 2 対（4 芯）。'], ['NO・NC・COM', 'NC はふだん閉、NO は動いたとき閉。COM は共通。'], ['通電で解錠・通電で施錠', '前者は停電で施錠、後者は停電で解錠。'], ['瞬時通電型', '動かす瞬間だけ通電。停電したら直前の状態のまま。'], ['アンチパニック', '施錠中でも、内側のレバーで開けられる機能。'], ['保護ダイオード', '錠の電気を切った瞬間の逆電圧から、接点を守る部品。'], ['PoE', 'LAN ケーブルで電気も送る。PoE（15.4 W）と PoE＋（30 W）がある。'], ['DHCP', 'IP アドレスを自動で配るしくみ。'], ['ゲートウェイ', '別のネットワークへの出口。'], ['長時間開放・強制開放', '開けたまま放置・指示なしで開いた、の警報。'], ['a 接点・b 接点', 'a はふだん開、b はふだん閉。']];
return { list: L, words: WORDS, pass };
});
