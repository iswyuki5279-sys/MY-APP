/* ACCESS LAB 教材（SPEC §5）。1 手順＝1 行。しくみと理由は guide.js の STEP・FIX に置く。
   steps: [すること, ヒント, 判定(s, x), 光らせる機器の役割[]]。x は学習者の行動の記録 */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(require('./engine.js'), require('./cases.js')); else root.LES = make(root.ENG, root.CASES); })(this, function (E, CASES) {
'use strict';
const D = E.D, H = (s, a, b) => { const f = t => { const i = t.indexOf('.'); return s.I[t.slice(0, i)] + t.slice(i); }; return !!E.net(s, f(a)).seen[f(b)]; }, d = (s, r) => D(s, s.I[r]);
const either = (s, a, b, c, e) => (H(s, a, c) && H(s, b, e)) || (H(s, a, e) && H(s, b, c)), pass = s => { const r = E.accept(s); return r.length > 0 && r.every(x => x.ok); };
/* 「つくる」は実際の施工順：錠の準備 → 結線（電源は切ったまま）→ 通電前の確認 → 電源 → ネットワーク → 登録 → ドア設定 → 総合試験 */
const PW = [['+', 'P+'], ['-', 'P-']], SEE = { 1: ['door', 'lock', 'sen'], 2: ['door', 'lock', 'sio', 'pl', 'btn', 'sen'], 3: ['door', 'lock', 'sio', 'pl', 'btn', 'sen', 'rd'] };
/* 手順 n の直前までできた状態。前のレッスンの続きになる */
const BUILD = [
  0, s => { E.fit(s, s.I.lock, s.I.door); E.fit(s, s.I.sen, s.I.door); Object.assign(d(s, 'lock'), { fn: 'ue', dio: 'ok' }); },
  s => { const w = (a, b, p) => E.wire(s, s.I[a], s.I[b], p); w('pl', 'lock', [['+', 'S+']]); w('lock', 'sio', [['S-', 'NO0']]); w('pl', 'sio', [['-', 'COM0']]); w('btn', 'sio', [['1', 'IN0'], ['2', 'IG']]); w('sen', 'sio', [['1', 'IN1'], ['2', 'IG']]); },
  s => { E.wire(s, s.I.rd, s.I.sio, [['A0', 'A0'], ['B0', 'B0'], ['G0', 'G0']], { len: 20 }); d(s, 'rd').term = d(s, 'sio').term = true; },
  s => { E.wire(s, s.I.pt, s.I.rd, PW, { len: 3 }); E.wire(s, s.I.ps, s.I.sio, PW, { len: 3 }); for (const r of ['pc', 'rt', 'rd']) E.lay(s, s.I[r], s.I.hub, { k: 'lan', pa: r === 'rt' ? 'A' : undefined }); },
  s => { for (const r of ['pl', 'pt', 'ps']) d(s, r).sw = true; E.run(s, 3); },
  s => { Object.assign(d(s, 'rd').net, { dhcp: false, ip: '192.168.10.50' }); E.run(s, 1); },
  s => { E.register(s, s.I.rd, '192.168.10.50', 51211); E.addSlave(s, s.I.rd, s.I.sio); E.run(s, 1); },
  s => { Object.assign(E.addDoor(s, s.I.rd), { relay: s.I.sio + '.0', btn: s.I.sio + '.IN0', sen: s.I.sio + '.IN1', senSw: 'NC' }); E.sync(s, s.I.rd); E.run(s, 3); }];
function stage(n) { const s = E.sample({ n: 0, fn: 'us' }); E.remove(s, s.I.fire); delete s.I.fire; E.fit(s, s.I.lock, null); E.fit(s, s.I.sen, null); Object.assign(d(s, 'lock'), { x: 820, y: 370 }); Object.assign(d(s, 'sen'), { x: 820, y: 230 }); for (let i = 1; i < n; i++) BUILD[i](s); for (const r of Object.keys(s.I)) if (SEE[n] && !SEE[n].includes(r)) { E.remove(s, s.I[r]); delete s.I[r]; } s.ev = []; s.flow = []; return s; }
const L = [];
/* 「しくみ」は board.js（図解）。ここからは、覚えたことを本物の図で練習する */
const K = (id, t, goal, start, steps, end, watch, o) => L.push(Object.assign({ g: '図で練習', id, t, goal, start, steps, end, watch, inv: 'cred' }, o)), full = () => E.sample({ fire: false }), cabOf = (s, a, b) => s.cab.some(c => [c.a, c.b].includes(s.I[a]) && [c.a, c.b].includes(s.I[b]));
K('k1', '完成した扉を動かしてみる', '「しくみ」で見た部品が、全部つながった姿。', full, [
  ['佐藤さんの顔で解錠する', '上の「認証」で佐藤の「顔」を選び、BioStation 3 をタップ。', (s, x) => !!x.face, ['rd', 'door']],
  ['中から、退室ボタンで解錠する', '構成図の「退室ボタン」をタップ。', (s, x) => !!x.btn, ['btn', 'door']],
  ['速さを 1/10 にして、もう一度解錠する', '「速さ」は構成図の下。流れを番号の順に目で追う。', (s, x) => !!x.slow, ['rd', 'sio', 'lock']],
  ['停電させると、扉はどうなる？', '速さを「等倍」に戻し、上の「イベント」→ 停電させる。', (s, x) => !!x.out, ['door']]], '読み取る → 照合する → 指示する → リレー → 錠。この 5 つを、これから 1 つずつ見る。', (s, x) => {
  const o = !E.locked(s, s.I.door); if (o && s.mains && ran(s, /入室認証.*解錠/)) x.face = 1; if (o && s.mains && x.face && ran(s, /退室ボタン.*解錠/)) x.btn = 1; if (!o) x.idle = s.t; if (x.btn && o && s.mains && x.spd < 1 && s.t - (x.idle || 0) < .3) x.slow = 1; if (!s.mains && !o) x.out = 1; });
K('k2', '線をつなぐ練習', '実験なので電源は入れたまま。現場では、切ってからつなぐ。', () => { const s = E.fresh(), I = s.I = {}; I.door = E.add(s, 'door', 760, 300); I.lock = E.add(s, 'lock', 0, 0, { fn: 'ue', dio: 'ok', door: I.door }); E.fit(s, I.lock, I.door); I.pl = E.add(s, 'psu24', 380, 300, { sw: true }); E.run(s, 1); s.ev = []; s.flow = []; return s; }, [
  ['電源の ＋ と、錠のソレノイド＋をつなぐ', '「設置する」→ ケーブル → CPEV を選び、電源と錠を順にタップ。端子の画面で ＋ → ソレノイド＋。まだ動かないのを確かめる。', s => H(s, 'pl.+', 'lock.S+'), ['pl', 'lock']],
  ['錠のソレノイド−と、電源の − をつなぐ', 'さっきのケーブルをタップ →「端子を編集」。空いた芯でつなぐ。', (s, x) => !!x.lit, ['lock', 'pl']],
  ['線を 1 本外して、電気を止める', 'ケーブルをタップ →「端子を編集」→ 線をタップすると外れる。', (s, x) => !!x.cut, ['lock']]], 'つなぐ・外す・直す。この 3 つができれば、施工のレッスンに進める。', (s, x) => { const l = d(s, 'lock'); if (l.en) x.lit = 1; if (x.lit && !l.en && s.mains && d(s, 'pl').sw) x.cut = 1; }, { inv: 'cable' });
const ASK = [['pl', /^[+-]$/], ['sio', /^P[+-]$/], ['sio', /^[ABG]0$/], ['sio', /^I(N0|G)$/], ['sio', /^(NC|COM|NO)0$/], ['rd', /^LAN/]];
K('k6', '端子の役割を見分ける', '端子は、形が似ていても役目がちがう。', full, [
  ['電気を送り出す端子：電源 24 V の ＋ か −', '下の「複線図」に切り替えて、端子の名前をタップ。機器をタップ →「📖 この機器の働きと端子」でもよい。', (s, x) => x.n > 0, ['pl']],
  ['電気をもらう端子：Secure I/O 2 の電源', '「電源＋」か「電源−」。', (s, x) => x.n > 1, ['sio']],
  ['データを送り合う端子：シリアル通信', 'Secure I/O 2 の「RS-485」のまとまり。', (s, x) => x.n > 2, ['sio', 'rd']],
  ['開か閉かだけを見る端子：退室ボタンの TTL 入力', 'ボタンの線は IN0 と GND に来ている。', (s, x) => x.n > 3, ['sio', 'btn']],
  ['電気の道を切り替える端子：リレー出力', 'NC・COM・NO の 3 本組。', (s, x) => x.n > 4, ['sio', 'lock']],
  ['サーバーと話す端子：BioStation 3 の LAN', '', (s, x) => x.n > 5, ['rd', 'hub']]], '見分け方は「何を運ぶか」。力（電源）・データ（通信）・合図（TTL 入力）・スイッチ（リレー）。', (s, x) => { x.n = x.n || 0; const q = ASK[x.n]; if (q && x.port && x.port[0] === s.I[q[0]] && q[1].test(x.port[1])) x.n++; }, { inv: 'cred', quiz: true });
K('k7', 'NC・NO：扉とリレーとソフトの連携', '右の「連携表」で、扉・端子・ソフトを見くらべる。', full, [
  ['認証で解錠し、「電気錠」の行の変化を見る', '速さを 1/4 にすると見やすい。', (s, x) => !!x.ok, ['rd', 'sio', 'door']],
  ['錠の線を NC に移して、もう一度認証する', '錠と Secure I/O 2 の間の線をタップ →「端子を編集」。NO を外し、ソレノイド− → NC。', (s, x) => !!x.no, ['lock', 'sio', 'rd']],
  ['線を NO に戻す', '↶（1 つ戻す）でもよい。', (s, x) => !!x.no && H(s, 'lock.S-', 'sio.NO0') && !H(s, 'lock.S-', 'sio.NC0') && E.locked(s, s.I.door), ['lock', 'sio']],
  ['ドアセンサーの設定を N/O に変えて「適用」', '「BioStar X」→ 設定 → ドア。扉は閉めたまま、連携表のセンサーの行を見る。', (s, x) => !!x.sen, ['pc', 'sen']],
  ['センサーを N/C に戻し、退室ボタンを N/C にして「適用」', '扉はどうなる？', (s, x) => !!x.btn, ['pc', 'btn', 'door']],
  ['退室ボタンを N/O に戻し、受入試験に合格する', '変えたら「適用」。', pass, ['pc']]], '錠の NC・NO は配線で、入力の N/O・N/C はソフトで決める。扉・端子・ソフトの 3 つがそろって、正しく動く。', (s, x) => {
  const r = d(s, 'sio').relay[0], k = E.locked(s, s.I.door), nc = H(s, 'lock.S-', 'sio.NC0'), no = H(s, 'lock.S-', 'sio.NO0'), q = d(s, 'rd').doors[0], sh = !d(s, 'door').open; if (no && r && !k && d(s, 'sio').on) x.ok = 1; if (x.ok && nc && !no && r && k) x.no = 1; if (!q || !sh) return;
  if (q.senSw === 'NO' && q.sen) x.sen = 1; if (x.sen && q.senSw === 'NC' && q.btnSw === 'NC' && !k && !d(s, 'btn').press) x.btn = 1; }, { link: true });
const HOW = k => '「設置する」→ ケーブル → ' + k + ' を選び、つなぐ 2 台を順にタップ。端子の画面で芯をつなぐ。', pre = s => E.precheck(s).every(q => q.ok), ran = (s, r) => s.ev.some(e => r.test(e.m)), see = k => (s, x) => !!x[k];
const B = (id, t, goal, n, steps, end, o) => L.push(Object.assign({ g: 'つくる', id, t, goal, start: () => stage(n), steps, end }, o));
B('w1', '電気錠とセンサーを扉に付ける', '錠の中のスイッチを決めてから、扉に付ける。停電しても閉まったままの扉にする。', 1, [
  ['錠の設定スイッチを「通電で解錠」に合わせる', '錠をタップ →「設定スイッチ」。フロント板 → スイッチ押さえの順に外し、表の位置に合わせる。', s => d(s, 'lock').fn === 'ue' && !d(s, 'lock').panic && !d(s, 'lock').odd, ['lock']],
  ['スイッチ押さえとフロント板を戻す', '外した順と逆に戻す。', s => d(s, 'lock').cover && d(s, 'lock').hold, ['lock']],
  ['錠を扉までドラッグして、はめる', 'スマホは、錠を少し長押ししてから動かす。', s => d(s, 'lock').door === s.I.door, ['lock', 'door']],
  ['ドアセンサーを扉の上に付ける', '扉までドラッグ。スイッチは上枠に、磁石は扉に付く。', s => d(s, 'sen').door === s.I.door, ['sen', 'door']],
  ['錠に保護ダイオードを付ける', '錠をタップ →「保護ダイオード」→ 帯を＋側。', s => d(s, 'lock').dio === 'ok', ['lock']]], '錠の設定は、扉を閉める前、電源を入れる前に済ませる。閉まった扉では、スイッチに手が届かない。');
B('w2', '扉まわりを結線する', '錠の電気の一周と、ボタン・センサーの合図の線をつくる。', 2, [
  ['電源 24 V の ＋ → 錠のソレノイド＋', HOW('CPEV') + '必要なのは 1 芯だけ。', s => H(s, 'pl.+', 'lock.S+'), ['pl', 'lock']],
  ['錠のソレノイド− → Secure I/O 2 の NO', 'NO は、ふだん離れている接点。ふだん電気なし＝ふだん施錠。', s => H(s, 'lock.S-', 'sio.NO0'), ['lock', 'sio']],
  ['Secure I/O 2 の COM → 電源 24 V の −', 'これで一周の道ができる。途中のスイッチ（NO）だけが、ふだん開いている。', s => H(s, 'sio.COM0', 'pl.-'), ['sio', 'pl']],
  ['退室ボタン → IN0 と GND', HOW('CPEV'), s => either(s, 'btn.1', 'btn.2', 'sio.IN0', 'sio.IG'), ['btn', 'sio']],
  ['ドアセンサー → IN1 と GND', '扉が閉まると、接点も閉じる。', s => either(s, 'sen.1', 'sen.2', 'sio.IN1', 'sio.IG'), ['sen', 'sio']]], '錠のスイッチと接点（NC・NO）は、必ず組で決める。端末は、接点の開閉だけで扉のようすを知る。');
B('w3', '端末と Secure I/O 2 をつなぐ', '考える端末と、動かす Secure I/O 2 が話せるようにする。', 3, [
  ['TRXP → D＋、TRXN → D− をつなぐ', HOW('RS-485 用ツイストペア') + '逆にすると通信できない。', s => H(s, 'rd.A0', 'sio.A0') && H(s, 'rd.B0', 'sio.B0'), ['rd', 'sio']],
  ['GND どうしもつなぐ', 'ケーブルをタップ →「端子を編集」で追加できる。', s => H(s, 'rd.G0', 'sio.G0'), ['rd', 'sio']],
  ['両端の終端抵抗を入れる', '端末と Secure I/O 2 をそれぞれタップし、「終端抵抗」を入に。', s => d(s, 'rd').term && d(s, 'sio').term, ['rd', 'sio']]], '錠を動かすリレーを扉の内側に置くのは、室外の端末を外されても開けられないようにするため。');
B('w4', '電源線と LAN をつなぐ', '動くための電気と、サーバーと話す道。まだ電源は入れない。', 4, [
  ['電源 12 V と BioStation 3 をつなぐ', HOW('電源ケーブル') + '＋ → 電源＋（赤）、− → 電源−（黒）。', s => H(s, 'pt.+', 'rd.P+') && H(s, 'pt.-', 'rd.P-'), ['pt', 'rd']],
  ['もう 1 つの電源と Secure I/O 2 をつなぐ', '同じ手順。Secure I/O 2 は 12 V 専用。', s => H(s, 'ps.+', 'sio.P+') && H(s, 'ps.-', 'sio.P-'), ['ps', 'sio']],
  ['端末・サーバー・ルーターをハブにつなぐ', '「設置する」→ ケーブル → LAN。ルーターはポート A。', s => ['rd', 'pc'].every(r => E.l2(s, s.I[r], 'LAN', s.I.rt, 'A')), ['rd', 'pc', 'rt', 'hub']]], '端末・Secure I/O 2・錠の電源は分ける。メーカーの指定で、1 台の故障がほかに広がりにくい。');
B('w5', '確かめてから、電源を入れる', '入れる前に確かめる。短絡や逆接は、機器をこわす。', 5, [
  ['「通電前の確認」にすべて合格する', '下の「点検」にある。現場ではテスターで測り、配線の絶縁抵抗も測る。', pre, []],
  ['電源 24 V を入れる → 施錠のまま', '電源をタップして「電源」を入に。ここで開いたら、NC と NO が逆。', s => d(s, 'pl').sw && E.locked(s, s.I.door), ['pl', 'door']],
  ['12 V の電源を 2 つとも入れる → 起動', '', s => d(s, 'rd').on && d(s, 'sio').on && !d(s, 'rd').boot, ['pt', 'ps']]], '結線は電源を切って行い、確かめてから入れる。この順番を守る。');
B('w6', 'IP アドレスを決める', 'IP アドレスは機器の住所。線をつないだだけでは話せない。', 6, [
  ['端末を固定 IP 192.168.10.50 にする', '端末をタップ →「ネットワーク」→ 固定。', s => !d(s, 'rd').net.dhcp && d(s, 'rd').net.ip === '192.168.10.50', ['rd']],
  ['サーバーと互いに届くようにする', '届かないときは、端末の「ネットワーク」に理由が出る。', s => E.reach(s, d(s, 'rd')).ok, ['rd', 'pc']]], '自動（DHCP）のままだと、IP が変わったときにサーバーが端末を見失う。');
B('w7', 'BioStar X に登録する', 'サーバーの台帳に載せる。先に端末（親機）、次に Secure I/O 2（子機）。', 7, [
  ['「デバイスを検索」で端末を追加する', '右の「BioStar X」→ 設定 → デバイス。', s => E.online(s, d(s, 'rd')), ['pc', 'rd']],
  ['「子機を検索」で Secure I/O 2 を追加する', '登録した端末の行にある。', s => s.srv.sl[s.I.sio] === s.I.rd, ['rd', 'sio']]], '端末を登録すると、端末の中のユーザーは消える。運用中の端末では注意する。');
B('w8', 'ドアを設定する', 'どの線が何かを、端末に教える。', 8, [
  ['ドアを追加し、入室デバイスを端末にする', '「BioStar X」→ 設定 → ドア。', s => s.srv.doors.some(q => q.entry === s.I.rd), ['pc']],
  ['ドアリレーを Secure I/O 2 にする', '', s => s.srv.doors.some(q => q.relay === s.I.sio + '.0'), ['sio']],
  ['退室ボタン：IN0・N/O', '押すと閉じる接点なので N/O。', s => s.srv.doors.some(q => q.btn === s.I.sio + '.IN0' && q.btnSw === 'NO'), ['btn']],
  ['ドアセンサー：IN1・N/C', '正常（閉扉）のとき閉じている接点なので N/C。', s => s.srv.doors.some(q => q.sen === s.I.sio + '.IN1' && q.senSw === 'NC'), ['sen']],
  ['アクセスレベルに、このドアを入れる', '設定 → アクセス制御 → アクセスレベル。ドアの右を「いつも」にする。', s => { const i = s.srv.doors.filter(q => q.entry === s.I.rd).map(q => q.id); return s.srv.lv.some(l => s.srv.ag.some(g => g.lv.includes(l.id)) && l.items.some(q => i.includes(q[0]) && q[1])); }, ['pc']],
  ['「適用」で端末に送る', '送るまでは、サーバーの中だけの設定。', s => d(s, 'rd').doors.length > 0 && !s.srv.dirty[s.I.rd], ['pc', 'rd']]], '端末から扉まで、すべてつながった。次は、引き渡し前の試験。');
B('w9', '総合試験をして、引き渡す', '設計どおりに動くか、1 つずつ動かして確かめる。', 9, [
  ['社員の認証で解錠し、扉を開けて閉める', '「認証」で佐藤の「顔」を選び、端末をタップ。扉は 3D の窓で動かす。', see('pass'), ['rd', 'door']],
  ['退室ボタンで解錠する', 'ボタンをタップ →「ボタンを押す」。', see('btn'), ['btn']],
  ['停電させる → 施錠のまま', '「イベント」にある。中からは、サムターンで出られる。', see('out'), ['door']],
  ['復電して、受入試験にすべて合格する', '下の「点検」→ 受入試験。', pass, ['door']]], 'ここまでが 1 枚の扉の施工。引き渡しでは、この試験の結果を記録に残す。', { inv: 'cred', watch: (s, x) => {
  if (ran(s, /入室認証.*解錠/) && ran(s, /閉扉/)) x.pass = 1; if (ran(s, /退室ボタン.*解錠/)) x.btn = 1; if (!s.mains && E.locked(s, s.I.door)) x.out = 1; } });
B('w10', '入退室とも顔認証にする', '退室側にも BioStation 3 を付ける。退室側は「子機」。照合は親機がする。', 9, [
  ['退室側の BioStation 3 に電源をつなぐ', HOW('電源ケーブル') + '結線したら、電源を入れる。', s => d(s, 'r2').on, ['p2', 'r2']],
  ['退室側の BioStation 3 を「子機」にする', '機器をタップ →「RS-485」→ 役割。', s => d(s, 'r2').rs === 'slave', ['r2']],
  ['Secure I/O 2 から RS-485 を数珠つなぎにする', 'D＋ → TRXP、D− → TRXN、GND → GND。', s => E.link(s, d(s, 'rd'), d(s, 'r2')).ok && H(s, 'sio.G0', 'r2.G0'), ['sio', 'r2']],
  ['終端抵抗を、新しい両端に付け直す', '真ん中になった Secure I/O 2 は切、退室側の BioStation 3 は入。', s => !d(s, 'sio').term && d(s, 'r2').term && d(s, 'rd').term, ['sio', 'r2']],
  ['子機に追加し、退室デバイスにして「適用」', '「BioStar X」→ 設定 → デバイス → 子機を検索。次にドア。', s => d(s, 'rd').doors.some(q => q.exit === s.I.r2), ['pc']],
  ['退室側で、顔をかざして解錠する', '「認証」→ 佐藤の顔 → 退室側の BioStation 3 をタップ。', s => s.ev.some(e => /退室認証/.test(e.m)), ['r2']]], '入室と退室の両方に、名前の記録が残る。だれが中にいるかがわかる。', { start: () => { const s = stage(9); s.I.r2 = E.add(s, 'bs3', 900, 640, { side: 'in', door: s.I.door, n: 'BioStation 3（退室側）' }); s.I.p2 = E.add(s, 'psu12', 700, 640); return s; } });
B('w12', '入退室とも、顔以外の認証機にする', '指紋とカードの組。入室は BioEntry W2（親機）、退室は BioEntry R2（子機専用）。', 9, [
  ['BioEntry R2 を子機に追加し、退室デバイスにして「適用」', '線はつないである。「BioStar X」→ 設定 → デバイス → 子機を検索。次にドア。', s => d(s, 'rd').doors.some(q => q.exit === s.I.r2), ['pc', 'r2']],
  ['入室側で、指紋で解錠する', '「認証」→ 佐藤の指紋 → BioEntry W2。', s => ran(s, /入室認証.*解錠/), ['rd']],
  ['退室側で、指紋で解錠する', '同じ指紋で、BioEntry R2 へ。', (s, x) => !!x.fin, ['r2']],
  ['退室側で、顔をかざすと？', '「認証」→ 佐藤の顔 → BioEntry R2。', s => ran(s, /顔に対応していない/), ['r2']],
  ['退室側で、カードで解錠する', '指をけがした日や、手袋の日の代わり。', (s, x) => !!x.card, ['r2']]], '退室側は、入室側と同じ認証ができる機種を選ぶ。顔どうし、指紋どうし、カードどうし。', { inv: 'cred', watch: (s, x) => { const o = !E.locked(s, s.I.door), m = /：(.+) → .*R2/.exec(s.story || ''); if (o && m && ran(s, /退室認証.*解錠/)) { if (m[1] === '指紋') x.fin = 1; if (m[1] === 'カード') x.card = 1; } }, start: () => { const s = E.sample({ reader: 'bew2', fire: false }); s.I.r2 = E.add(s, 'ber2', 900, 640, { side: 'in', door: s.I.door, term: true }); s.I.p2 = E.add(s, 'psu12', 700, 640, { sw: true }); E.wire(s, s.I.p2, s.I.r2, PW, { len: 3 }); E.wire(s, s.I.sio, s.I.r2, E.plan(s, s.I.sio, s.I.r2), { len: 5, m: 'tp', p: 2 }); d(s, 'sio').term = false; E.run(s, 3); s.ev = []; s.flow = []; return s; } });
const via = (s, a, b) => { const p = i => s.I[a.split('.')[0]], n = E.net(s, s.I[a.split('.')[0]] + '.' + a.split('.')[1]).seen; return H(s, a, b) && Object.keys(n).some(k => k.startsWith(s.I.tb + '.')) && !cabOf(s, a.split('.')[0], b.split('.')[0]); };
B('w11', '電源盤と端子台でまとめる', 'ばらばらの電源と Secure I/O 2 を、1 つの盤に納める。', 2, [
  ['電源 2 台・Secure I/O 2・端子台を、電源盤に入れる', '盤の中までドラッグ。スマホは、少し長押ししてから動かす。', s => ['pl', 'ps', 'sio', 'tb'].every(r => d(s, r).box === s.I.panel), ['pl', 'ps', 'sio', 'tb', 'panel']],
  ['24 V の ＋ → 端子台 → 錠のソレノイド＋', '電源の線は 1 番の左、錠の線は 1 番の右。同じ番号の左右がつながっている。', s => via(s, 'pl.+', 'lock.S+'), ['pl', 'tb', 'lock']],
  ['ソレノイド− → 端子台 → NO、COM → 24 V の −', '錠の線は 2 番の右、NO への線は 2 番の左。COM は、端子台を通さず電源へ。', s => via(s, 'lock.S-', 'sio.NO0') && H(s, 'sio.COM0', 'pl.-'), ['lock', 'tb', 'sio', 'pl']],
  ['ボタンとセンサーを端子台へ。GND は短絡バーでまとめる', '3 番 → IN0、4 番 → IN1。GND は 5 番と 6 番の右につなぎ、端子台の設定で 5–6 の間に短絡バー。5 番の左 → GND。', s => d(s, 'tb').bar.some(Boolean) && ((via(s, 'btn.1', 'sio.IN0') && via(s, 'btn.2', 'sio.IG')) || (via(s, 'btn.2', 'sio.IN0') && via(s, 'btn.1', 'sio.IG'))) && ((via(s, 'sen.1', 'sio.IN1') && via(s, 'sen.2', 'sio.IG')) || (via(s, 'sen.2', 'sio.IN1') && via(s, 'sen.1', 'sio.IG'))), ['btn', 'sen', 'tb', 'sio']],
  ['「通電前の確認」にすべて合格する', '下の「点検」にある。', pre, []],
  ['主幹ブレーカ → 電源の順に入れる', '盤をタップして主幹ブレーカを入。次に 24 V と 12 V。', s => d(s, 'panel').sw && E.psuLive(s, d(s, 'pl')) && d(s, 'sio').on, ['panel', 'pl', 'ps']],
  ['主幹ブレーカを切ると、扉はどうなる？', '', see('cut'), ['panel', 'door']]], '電源・入出力・端子台は盤の中、錠・ボタン・センサーは扉のそば。その境目が端子台。', { inv: 'power', watch: (s, x) => { const k = E.locked(s, s.I.door), p = d(s, 'panel').sw; if (p && d(s, 'sio').on) x.on = 1; if (x.on && !p && s.mains && k && !d(s, 'sio').on) x.cut = 1; }, start: () => { const s = stage(2), I = s.I; Object.assign(d(s, 'pl'), { x: 170, y: 120 }); Object.assign(d(s, 'sio'), { x: 410, y: 120 }); I.ps = E.add(s, 'psu12', 290, 120, {}); E.wire(s, I.ps, I.sio, PW, { len: 1 }); I.panel = E.add(s, 'panel', 400, 400, { sw: false }); I.tb = E.add(s, 'tb', 600, 120); d(s, 'pl').sw = d(s, 'ps').sw = false; s.ev = []; return s; } });
const O = (id, t, goal, start, steps, end, watch) => L.push({ g: 'うごかす', id, t, goal, start, steps, end, watch });
O('o1', '通す・断る・警報', '画面の「流れ」を見ながら動かす。', () => E.sample({ fire: false }), [
  ['来客（高橋）のカードをかざす → 断られる', '「認証」で選び、端末をタップ。', see('deny'), ['rd']], ['社員の顔で解錠し、扉を開けて閉める', '扉は 3D の窓か、扉をタップして動かす。', see('pass'), ['rd', 'door']],
  ['扉を開けたまま待つ → 長時間開放', '10 秒を超えると警報。', see('held'), ['door']], ['「警報を解除」のあと、扉をこじ開ける → 強制開放', '「BioStar X」→ モニタリング。', see('forced'), ['door']]], '警報は、端末から見えたことだけで決まる。', (s, x) => {
  if (ran(s, /権限がない/)) x.deny = 1; if (ran(s, /入室認証.*解錠/) && ran(s, /閉扉/)) x.pass = 1; if (ran(s, /長時間開放/)) x.held = 1; if (ran(s, /強制開放/)) x.forced = 1; });
O('o2', '停電：どの電源が切れたか', '「通電で施錠」の扉。', () => E.sample({ fn: 'us', fire: false }), [
  ['端末の電源だけ切る → 施錠のまま', '錠への電気は続くから。', see('pt'), ['pt']], ['Secure I/O 2 の電源だけ切る → 施錠のまま', '端末の電源を戻してから。リレーは休止（NC が閉）のまま。', see('ps'), ['ps']],
  ['停電させる → 解錠', '「イベント」にある。', see('out'), ['pl']], ['24 V 電源に停電補償を付けて停電 → 施錠のまま', '復電させてから、電源をタップ。', see('ups'), ['pl']]], '電源を 1 つずつ切ったときの動きは、回路からの推論。現場では実際に切って確かめる。', (s, x) => {
  const on = r => E.psuLive(s, d(s, r)), k = E.locked(s, s.I.door), sure = k && !d(s, 'door').open; if (sure && !on('pt') && on('ps') && on('pl')) x.pt = 1; if (sure && on('pt') && !on('ps') && on('pl')) x.ps = 1; if (!s.mains && !k) x.out = 1; if (!s.mains && sure && d(s, 'pl').ups === 'ok') x.ups = 1; });
O('o3', '錠の種類と停電', '鍵とサムターンが効くかも試す。', () => { const s = E.sample({ fire: false }); return s; }, [
  ['「通電で解錠」の錠：停電 → 施錠のまま', '', see('ue'), ['door']], ['停電中に、サムターンで開ける', '扉をタップ → サムターン。', see('tt'), ['door']],
  ['「通電で施錠」に変え、線を NC へ移して復電 → 施錠', '扉を開けると、錠のフロント板に手が届く。線は錠と Secure I/O 2 の間のケーブル。終わったら扉を閉めて復電。', see('us'), ['lock', 'sio']], ['停電 → 解錠。鍵をかけようとする → かからない', '', see('key'), ['door']]], '停電で解錠する錠は、停電中は鍵でも閉められない。閉める手段を別に用意する。', (s, x) => {
  const l = d(s, 'lock'), k = E.locked(s, s.I.door); if (l.fn === 'ue' && !s.mains && k) x.ue = 1; if (l.fn === 'ue' && !s.mains && ran(s, /サムターンで解錠/)) x.tt = 1; if (l.fn === 'us' && s.mains && k && l.en) x.us = 1; if (l.fn === 'us' && !s.mains && ran(s, /鍵では施錠できない/)) x.key = 1; });
O('o4', '火災：信号線が切れていたら', '「通電で解錠」の扉を、火報で開ける。', () => E.sample({}), [
  ['火災を起こす → 解錠', '「イベント」。', see('f1'), ['fire', 'door']], ['火災を止め、警報を解除 → 施錠', '「BioStar X」→ モニタリング。', see('norm'), ['pc']], ['火報の線を撤去して、火災 → 開かない', '線が切れていても、だれも気づかない。', see('cut'), ['fire', 'rd']],
  ['火報を b 接点に、設定を N/C に変え、線を付け直す', '火災を止めてから。設定は、高度な制御 → 火災警報 → 火災の入力。変えたら「適用」。', see('nc'), ['fire']], ['もう一度、線を撤去 → 解錠される', '線が切れると、安全な側に倒れる。', see('safe'), ['fire', 'door']]], 'これが「フェイルセーフ」。火報盤が a・b どちらの接点を出せるか、着工前に確認する。', (s, x) => {
  const c = H(s, 'fire.1', 'rd.IN0') || H(s, 'fire.2', 'rd.IN0'), f = d(s, 'fire'), k = E.locked(s, s.I.door), q = ((d(s, 'rd').ac || {}).z || []).find(z => z.k === 'fire'), a = Object.values(d(s, 'rd').drt).some(r => r.zf); if (c && f.on && !k && f.kind === 'a') x.f1 = 1; if (x.f1 && !f.on && !a && k) x.norm = 1; if (!c && f.on && k) x.cut = 1; if (x.cut && c && f.kind === 'b' && q && q.ins[0][1] === 'NC' && !f.on && !a) x.nc = 1; if (x.nc && !c && !k) x.safe = 1; });
O('o5', 'サーバーが別のネットワークにあるとき', '端末のほうから、つなぎに行く。', () => { const s = E.sample({ n: 5, remote: true }); E.remove(s, s.I.fire); delete s.I.fire; Object.assign(d(s, 'pc').net, { ip: '192.168.20.10', gw: '192.168.20.1' }); d(s, 'rd').net.gw = ''; for (const r of ['pt', 'ps', 'pl']) d(s, r).sw = true; E.run(s, 3); return s; }, [
  ['端末にゲートウェイ 192.168.10.1 を入れる', '別のネットワークへの出口。', s => E.reach(s, d(s, 'rd')).ok, ['rd', 'rt']], ['接続方向を「端末 → サーバー」にし、サーバー 192.168.20.10 を入れる', 'ポートは 51212。', s => d(s, 'rd').net.d2s && d(s, 'rd').net.srvIp === '192.168.20.10' && +d(s, 'rd').net.srvPort === 51212, ['rd']],
  ['サーバーのファイアウォールで受信を許可する', 'サーバーをタップ。今度はサーバーが受ける側。', s => d(s, 'pc').net.fw, ['pc']], ['「接続待ちデバイス」から追加する', '', s => E.online(s, d(s, 'rd')), ['pc']]], '検索は同じ LAN の中だけ。ルーターの先には届かない。');
/* ⑤ きめる：入退室グループと、高度な入退室制御。設定を自分で変え、時計を進めて、ちがいを見る */
const AC = E.AC, tpl = n => { const s = CASES.TPL.find(q => q[0].includes(n))[1](), v = s.srv.doors, f = t => (E.list(s, t)[0] || {}).id, I = s.I = { pc: s.pcId, hub: f(q => /^(hub|poe)$/.test(q.ty)) }; v.forEach((q, i) => { const k = i ? i + 1 : ''; I['rd' + k] = q.entry; if (q.exit) I['x' + (k || 1)] = q.exit; I['door' + k] = E.physDoor(s, q); const b = E.list(s, z => z.ty === 'btn' && z.door === I['door' + k])[0]; if (b) I['btn' + k] = b.id; q.n = 'ドア ' + (i + 1); if (v.length > 1) D(s, I['door' + k]).n = q.n; }); s.ev = []; s.flow = []; return s; };
const X = (id, t, goal, start, steps, end, watch, o) => L.push(Object.assign({ g: 'きめる', id, t, goal, start, steps, end, watch, inv: 'cred' }, o)), Mm = s => E.masterOf(s, s.srv.doors[0].entry), zz = (s, k) => ((Mm(s).ac || { z: [] }).z).find(q => q.k === k), shut = (s, i) => E.locked(s, E.physDoor(s, s.srv.doors[i || 0])), hr = s => AC.clock(s), ADD = n => '「BioStar X」→ 設定 → 高度な制御 →「' + n + '」。最後に「適用」。';
/* いまの行動（story）の中で起きたかを見る。前の記録と混ざらない */
const now = (s, r) => s.flow.some(f => r.test(f.m)), who = (s, r) => r.test(s.story || '');
X('p1', 'だれが・どこを・いつ通れるか', 'アクセスグループを作り、時計を動かして確かめる。', () => tpl('入退室とも顔認証'), [
  ['高橋さんのカードをかざす → 断られる', '「認証」→ 高橋のカード → 入室側の端末。', see('no'), ['rd']],
  ['高橋さんを「社員のグループ」に入れて、「適用」', '「BioStar X」→ 設定 → アクセス制御 → アクセスグループ。高橋を押す。下の「適用」で端末へ送る。', s => Mm(s).ac.ag.some(g => g.us.includes(3) && g.lv.length), ['pc']],
  ['もう一度、高橋さんのカードで解錠する', '同じ人、同じカード。変えたのはグループだけ。', see('ok'), ['rd', 'door']],
  ['アクセスレベルの時間を「平日の昼」にして、「適用」', 'アクセス制御 → アクセスレベル。ドアの右の「いつも」を選び直す。', s => { const a = Mm(s).ac; return a.lv.length && a.lv.every(l => l.items.every(q => q[1] !== 'always')) && a.lv.some(l => l.items.length); }, ['pc']],
  ['時計を 20 時に進めて、佐藤さんで認証 → 断られる', '時計は「イベント」にある。「平日の昼」は 9 時から 18 時。', see('late'), ['rd']],
  ['翌日の 10 時にして、佐藤さんで解錠する', '月曜から金曜のどれか。', see('day'), ['rd', 'door']]], '「スケジュール＋ドア＝アクセスレベル」。それに人を足すと、グループになる。', (s, x) => {
  if (now(s, /権限がない/) && who(s, /高橋/)) x.no = 1; if (who(s, /高橋/) && now(s, /^解錠した$/)) x.ok = 1; if (who(s, /佐藤/) && now(s, /通れる時間ではない/)) x.late = 1; if (x.late && who(s, /佐藤/) && now(s, /^解錠した$/)) x.day = 1; });
X('p2', '続けて 2 回は入れない（アンチパスバック）', 'カードの貸し借りや、人の後ろについて入るのを防ぐ。', () => tpl('入退室とも顔認証'), [
  ['アンチパスバックを追加して、「適用」', ADD('アンチパスバック'), s => !!zz(s, 'apb'), ['pc']],
  ['佐藤さんで入室したあと、もう一度入室 → 断られる', '入室側の端末に 2 回。間は、施錠されるまで待つ。', see('hit'), ['rd']],
  ['佐藤さんで退室してから、入室する → 解錠', '退室側の端末 → 施錠を待つ → 入室側の端末。', see('back'), ['x1', 'rd']],
  ['「記録して通す」に変えて「適用」し、もう一度入室する', '高度な制御 → アンチパスバック → 違反したら。', see('soft'), ['pc', 'rd']],
  ['「扉が開いたとき」に変えて「適用」し、記録を消す', 'モニタリング →「全員の記録を消す」。', s => { const z = zz(s, 'apb'); return z && z.cf === 'door' && !Object.keys(AC.ST(Mm(s), z.id).u).length; }, ['pc']],
  ['扉を開けずに 2 回、続けて入室認証する', '1 回目のあと、扉は開けない。違反になる？', see('open'), ['rd', 'door']]], '端末は「最後に、入ったか・出たか」を覚えている。いつ数えるかで、結果が変わる。', (s, x) => {
  const z = zz(s, 'apb'), k = who(s, /佐藤/), u = now(s, /^解錠した$/), a = now(s, /出た記録がない/), last = s.ev.filter(e => /認証：佐藤 → 解錠/.test(e.m)).map(e => /退室/.test(e.m) ? 'o' : 'i').join('');
  if (z && a && !u && k) x.hit = 1; if (x.hit && /oi$/.test(last)) x.back = 1; if (z && !z.hard && ran(s, /記録して通す/)) x.soft = 1; if (z && z.cf === 'door' && Object.keys(AC.ST(Mm(s), z.id).u).length === 0) { if (x.c0 === undefined) x.c0 = last.length; } else if (z && z.cf !== 'door') delete x.c0; if (x.c0 !== undefined && last.slice(x.c0).endsWith('ii')) x.open = 1; });
X('p3', 'Local と Global のちがい', '扉が 2 枚。どちらから入っても、記録は 1 つにしたい。', () => { const s = tpl('FaceStation F2'); s.srv.doors.forEach(q => { q.apb = undefined; }); return s; }, [
  ['アンチパスバックを追加し、2 枚の扉の端末を全部選ぶ', '入室に「入る側」2 台、退室に「出る側」2 台。Local のままだと、どんな注意が出る？', s => { const z = s.srv.z.find(q => q.k === 'apb'); return !!z && z.en.length === 2 && z.ex.length === 2; }, ['pc']],
  ['範囲を「Global」にして、「適用」', '親機が 2 台あるので、サーバーがまとめて判断する。', s => { const z = zz(s, 'apb'); return !!z && z.scope === 'global' && z.en.length === 2; }, ['pc']],
  ['佐藤さんで、ドア 1 から入室する', '「情報の流れ」で、サーバーに聞いているのが見える。', see('in'), ['rd']],
  ['佐藤さんで、ドア 2 から入室 → 断られる', '別の端末なのに、なぜ知っている？', see('hit'), ['rd2']],
  ['サーバーの LAN を撤去して、もう一度ドア 2 → 開く', '線をタップ →「撤去する」。聞く相手がいないときは「認証だけで開ける」設定。', see('cut'), ['pc', 'hub', 'rd2']]], 'Global は、離れた扉もまとめられる。その代わり、サーバーと切れたときの動きを決めておく。', (s, x) => {
  const k = who(s, /佐藤/), on = E.online(s, d(s, 'rd2')), z = zz(s, 'apb'); if (!z || z.scope !== 'global') return; if (k && on && now(s, /通してよい/) && now(s, /^解錠した$/)) x.in = 1; if (x.in && k && now(s, /APB 違反/)) x.hit = 1; if (x.hit && k && !on && now(s, /^解錠した$/)) x.cut = 1; });
X('p4', '昼は開けておき、夜は閉める', 'スケジュール開放。時計を動かして見る。', () => { const s = tpl('扉 1 枚（端末'); AC.setClock(s, 0, 480); E.run(s, 1); s.ev = []; s.flow = []; return s; }, [
  ['スケジュール開放を追加して「適用」し、10 時にする', ADD('スケジュール開放') + '時計は 8 時から始まる。', see('open'), ['pc', 'door']],
  ['18 時にする → 自動で施錠', '「平日の昼」は 18 時まで。', see('close'), ['door']],
  ['「だれかが来てから開ける」にして、グループを選び「適用」', '台風の日に、だれもいない建物を開けないため。', s => { const z = zz(s, 'unlock'); return !!z && z.ua && z.by.length > 0; }, ['pc']],
  ['翌日の 10 時にする → まだ閉まっている', '1 秒ほど待つ。', see('wait'), ['door']],
  ['佐藤さんで認証 → そのまま開けっぱなしになる', '解錠時間の 3 秒を過ぎても、閉まらない。', see('start'), ['rd', 'door']],
  ['モニタリングで「施錠：ずっと」→ 管理者が勝つ', '「BioStar X」→ モニタリング。優先順は、火災 → 管理者 → スケジュール → 認証。', see('op'), ['pc', 'door']]], '同じ扉に指示が重なったら、順位の高いほうに従う。', (s, x) => {
  const z = zz(s, 'unlock'), c = hr(s), day = c.min >= 540 && c.min < 1080 && c.wd < 5, k = shut(s), m = Mm(s), r = m.drt[s.srv.doors[0].id] || {}; if (!z) return; if (day && !k) x.open = 1; if (x.open && !day && c.min >= 1080 && k) x.close = 1; if (z.ua && x.close && day && k && !AC.ST(m, z.id).go) x.wait = 1; if (x.wait && day && !k && AC.ST(m, z.id).go && s.t > r.until + .3) x.start = 1; if (x.start && day && r.op === 'lock' && k) x.op = 1; });
X('p5', '夜の見張り（警備）', '警備中に扉が開いたら、侵入とみなす。', () => tpl('扉 1 枚（端末'), [
  ['警備を追加して、「適用」', ADD('警備'), s => !!zz(s, 'intr'), ['pc']],
  ['警備カードを端末にかざす → 5 秒後に警備中', '「認証」に「警備カード」が増えている。モニタリングで様子が見える。', see('on'), ['rd']],
  ['佐藤さんで認証 → 断られる', '権限があっても、警備中は通れない。', see('no'), ['rd']],
  ['扉をこじ開けて、5 秒待つ → 侵入の警報', '3D の窓の下の「こじ開け」。', see('al'), ['door']],
  ['扉を閉め、警備カードで解除する', '解除すると、警報も止まる。', see('off'), ['door', 'rd']]], '開始の遅れは「出ていく時間」、警報の遅れは「入って解除する時間」。', (s, x) => {
  const z = zz(s, 'intr'); if (!z) return; const q = AC.ST(Mm(s), z.id); if (q.st === 'on') x.on = 1; if (x.on && who(s, /佐藤/) && now(s, /警備中なので/)) x.no = 1; if (x.no && q.st === 'alarm') x.al = 1; if (x.al && q.st === 'off' && !d(s, 'door').open) x.off = 1; });
X('p6', '2 枚を同時に開けない（インターロック）', '前室のある部屋。1 枚目を閉めるまで、2 枚目は開かない。', () => tpl('扉 2 枚（インター'), [
  ['インターロックを追加して、「適用」', ADD('インターロック') + '制御盤（CoreStation）につないだ扉だけで使える。', s => !!zz(s, 'inter'), ['pc']],
  ['佐藤さんでドア 1 を解錠し、扉を開けたままにする', '3D の窓の下の「開ける」。', see('open'), ['rd', 'door']],
  ['そのまま、ドア 2 で認証 → 断られる', 'ドア 1 が開いていることを、ドアセンサーで知っている。', see('no'), ['rd2']],
  ['ドア 1 を閉めてから、ドア 2 で認証 → 解錠', '施錠されるまで待つ。', see('ok'), ['door', 'rd2']]], 'ドアセンサーがないと使えない。扉の開閉を知ることが、すべての元になる。', (s, x) => {
  if (!zz(s, 'inter')) return; const o = d(s, 'door').open; if (o && !d(s, 'door2').open) x.open = 1; if (o && who(s, /佐藤/) && now(s, /インターロック/)) x.no = 1; if (x.no && !o && !shut(s, 1)) x.ok = 1; });
X('p7', '満員なら入れない（在室人数制限）', '人数は、サーバーが数える。', () => tpl('FaceStation F2'), [
  ['在室人数制限を追加し、定員を 1 人にして「適用」', ADD('在室人数制限') + '入退室の端末は、はじめから選んである。', s => { const z = zz(s, 'limit'); return !!z && z.lim === 1; }, ['pc']],
  ['佐藤さんで、ドア 1 から入室する', 'モニタリングで「1 / 1 人」になる。', see('one'), ['rd']],
  ['鈴木さんで、ドア 2 から入室 → 満員', 'ドアは別でも、同じ部屋として数える。', see('full'), ['rd2']],
  ['佐藤さんが退室し、鈴木さんが入室する', '佐藤さんは退室側の端末。どちらのドアでもよい。', see('next'), ['x1', 'rd2']]], '出るときの認証がないと、人数は減らない。退室側にも端末が要る。', (s, x) => {
  const z = zz(s, 'limit'); if (!z) return; const u = AC.SS(s, z.id).u; if (u[1]) x.one = 1; if (who(s, /鈴木/) && now(s, /満員/)) x.full = 1; if (x.full && u[2] && !u[1]) x.next = 1; });
const F = (id, t, voice, mut, hints, end, o) => L.push({ g: 'なおす', id, t, goal: '「' + voice + '」', trouble: true, hints, end, start: () => { const s = E.sample(Object.assign({ fire: false }, o)); mut(s, r => d(s, r)); E.run(s, 5); s.ev = []; s.flow = []; return s; }, steps: [['原因を直して、受入試験にすべて合格する', '', pass, []]] });
const cab = (s, a, b) => s.cab.find(c => c.k === 'cpev' && ((c.a === s.I[a] && c.b === s.I[b]) || (c.a === s.I[b] && c.b === s.I[a])));
F('t1', 'ふだんから鍵が掛からない', '認証しなくても開いてしまう', (s, g) => { g('lock').fn = 'us'; }, ['錠に電気は流れている？', '電気がないのに解錠している。錠の設定スイッチは？（電源を切り、扉を開けて見る）'], '施工中に「通電で施錠」にして、戻し忘れた例。');
F('t2', '閉まっているのに警報が出る', '扉は閉まっているのに、長時間開放の警報が出る', s => { s.srv.doors[0].senSw = 'NO'; E.sync(s, s.I.rd); }, ['端末から見て、扉は開いている？ 閉まっている？', 'センサーの N/C・N/O は？'], 'N/C と N/O が逆だと、開と閉が逆に見える。');
F('t3', '認証は成功するのに開かない', '端末は「どうぞ」と言うのに、鍵が開かない', s => { const w = cab(s, 'rd', 'sio').w; [w[0][2], w[1][2]] = [w[1][2], w[0][2]]; }, ['「流れ」はどこで止まる？', 'RS-485 の＋と−は？'], '照合は端末、錠を動かすのは Secure I/O 2。その間が切れていた。');
F('t4', '端末がサーバーから消えた', '顔認証では入れるのに、画面では切断になっている', (s, g) => { g('rd').net.dhcp = true; }, ['端末の今の IP と、登録した IP を比べる', 'DHCP で IP が変わった'], 'サーバーと切れても、端末は自分で照合できる。ただし記録は届かない。');
F('t5', '新しい設定が効かない', '退室ボタンを設定したのに、押しても開かない', s => { const q = s.srv.doors[0], b = q.btn; q.btn = ''; E.sync(s, s.I.rd); E.run(s, 2); q.btn = b; E.mark(s, q); }, ['ボタンの接点は動いている？', '画面の設定は、端末に送った？'], '動くのは、端末が持っている設定。画面の設定ではない。');
F('t6', 'Secure I/O 2 が動かない', '電源を交換したら、ランプがつかない', s => { E.remove(s, s.I.ps); const p = s.I.ps = E.add(s, 'psu24', 640, 480, { sw: true, n: '交換した電源' }); E.wire(s, p, s.I.sio, [['+', 'P+'], ['-', 'P-']], { len: 3 }); }, ['電源の端子は何 V？', 'Secure I/O 2 の定格は？'], '24 V をつないでいた。端末は両対応でも、Secure I/O 2 は 12 V 専用。実機では故障のおそれ。');
F('t7', '遠い扉だけ開かない', '電源から離れた扉だけ、認証しても開かない', s => { const c = cab(s, 'pl', 'lock'); c.d = .65; c.len = 250; }, ['解錠中の錠は何 V？', 'ケーブルの太さと長さは？'], '細く長い線で電圧が下がっていた。太くするか、電源を近くに置く。');
F('t8', '錠用の電源が落ちる', '電源を入れると、すぐ止まる', (s, g) => { g('lock').dio = 'rev'; }, ['どこかで短絡している', '保護ダイオードの向きは？'], '帯のある側が＋。逆だと電源を短絡する。', { fn: 'us' });
F('t9', '閉めても鍵が掛からない', '扉を閉めても、引くと開く。警報は出ていない', (s, g) => { g('door').jam = true; }, ['錠の電気とスイッチは正しい？', '電気が正しいなら、残りは機械。3D の「錠」で見る'], 'かんぬきが受けに入っていなかった。端末が知っているのは扉の開閉だけ。最後は手で引いて確かめる。');
F('t10', 'Secure I/O 2 を登録できない', '他の現場から持ってきたものが、検索に出ない', (s, g) => { E.removeSlave(s, s.I.sio); g('sio').owner = 'other'; }, ['配線は正常。前の端末を覚えている', '初期化（INIT ボタン）'], '別の端末と組んだ状態が残っていた。INIT ボタンで初期化してから登録する。');
/* 先に見ておくとよい図解 */
const PRE = { k1: 's9', k2: 's1', k6: 's4', k7: 's3', w1: 's2', w2: 's3', w3: 's6', w4: 's7', w5: 's1', w6: 's7', w7: 's7', w8: 's4', w9: 's9', w10: 's8', w12: 's8', w11: 's1', o1: 's5', o2: 's2', o3: 's2', o4: 's4', o5: 's7', p1: 's5', p2: 's8', p3: 's7', p4: 's2', p5: 's4', p6: 's4', p7: 's8', t1: 's2', t2: 's4', t3: 's6', t4: 's7', t5: 's4', t6: 's1', t7: 's1', t8: 's1', t9: 's2', t10: 's6' };
L.forEach((l, i) => { l.no = i + 1; l.pre = PRE[l.id]; });
const WORDS = [['アクセスレベル', 'ドアとスケジュールの組。「どこを・いつ」を決める。'], ['アクセスグループ', 'アクセスレベルに人を足したもの。「だれが」も決まる。本物の画面では Access Group。入退室グループともいう。'], ['アンチパスバック', '入った人は、出るまで次に入れないようにする機能。略して APB。'], ['ハード・ソフト', '違反したとき、通さないのがハード、記録だけして通すのがソフト。'], ['Local・Global', 'Local は端末（親機）が、Global はサーバーが判断する。Global は、サーバーと切れたときの動きも決める。'], ['インターロック', '1 枚の扉が開いている間、ほかの扉を開けない機能。'], ['スケジュール開放・ロック', '決めた時間に、開けておく・だれも通さない機能。'], ['ソレノイド', '電磁石のこと。電気が流れると磁石になり、錠を動かす。'], ['接点', 'くっつくと電気が通り、離れると止まる部分。'], ['GND', '0 V の基準。電気の帰り道にもなる。'], ['ポート', 'ケーブルの差し込み口。または、機器の中の窓口の番号（ポート番号）。'], ['親機・子機', 'RS-485 でつなぐ相手。照合と判断は親機がする。子機はかざすだけ。'], ['RS-485', '2 本の線（＋と−）で通信する方式。数珠つなぎにできる。'], ['終端抵抗', 'バスの両端に 1 つずつ付ける 120 Ω。信号の反射を防ぐ。'], ['CPEV', '錠・ボタン・センサーに使うケーブル。0.9-2P なら、直径 0.9 mm の芯が 2 対（4 芯）。S が付くとシールド入り。'], ['通電金具', '枠から扉へ線を渡す金具。扉にはめた錠の線は、蝶番の側からここを通る。'], ['フロント板', '錠の、扉の小口に見える板。奥に設定スイッチがある。'], ['NO・NC・COM', 'NC はふだん閉、NO は動いたとき閉。COM は共通。'], ['通電で解錠・通電で施錠', '前者は停電で施錠、後者は停電で解錠。'], ['瞬時通電型', '動かす瞬間だけ通電。停電したら直前の状態のまま。'], ['アンチパニック', '施錠中でも、内側のレバーで開けられる機能。'], ['保護ダイオード', '錠の電気を切った瞬間の逆電圧から、接点を守る部品。'], ['PoE', 'LAN ケーブルで電気も送る。PoE（15.4 W）と PoE＋（30 W）がある。'], ['DHCP', 'IP アドレスを自動で配るしくみ。'], ['ゲートウェイ', '別のネットワークへの出口。'], ['長時間開放・強制開放', '開けたまま放置・指示なしで開いた、の警報。'], ['a 接点・b 接点', 'a はふだん開、b はふだん閉。'], ['TTL 入力', '0〜5 V の電圧で、接点の開・閉だけを見る端子。IN0・IN1 など。'], ['シリアル通信', 'データを 1 列に並べて送る通信。ここでは RS-485 のこと。'], ['Wiegand', 'カード番号を片道で送る、昔からの方式。この教材では使わない。'], ['監視付き入力', '開・閉のほかに、断線とショートも見分ける入力。'], ['電源盤', '電源や Secure I/O 2 を納める、鍵の掛かる箱。'], ['主幹ブレーカ', '盤に入る交流 100 V を、まとめて入り切りするスイッチ。'], ['端子台', '線と線を番号でつなぐ中継点。'], ['短絡バー', '端子台のとなりどうしをつなぐ金具。']];
return { list: L, words: WORDS, pass, pre };
});
