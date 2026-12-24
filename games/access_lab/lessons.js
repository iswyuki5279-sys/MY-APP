/* ACCESS LAB 教材（SPEC §5）。1 手順＝1 行。しくみと理由は guide.js の STEP・FIX に置く。
   steps: [すること, ヒント, 判定(s, x), 光らせる機器の役割[]]。x は学習者の行動の記録 */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(require('./engine.js')); else root.LES = make(root.ENG); })(this, function (E) {
'use strict';
const D = E.D, H = (s, a, b) => { const f = t => { const i = t.indexOf('.'); return s.I[t.slice(0, i)] + t.slice(i); }; return !!E.net(s, f(a)).seen[f(b)]; }, d = (s, r) => D(s, s.I[r]);
const either = (s, a, b, c, e) => (H(s, a, c) && H(s, b, e)) || (H(s, a, e) && H(s, b, c)), pass = s => { const r = E.accept(s); return r.length > 0 && r.every(x => x.ok); };
/* 「つくる」は実際の施工順：錠の準備 → 結線（電源は切ったまま）→ 通電前の確認 → 電源 → ネットワーク → 登録 → ドア設定 → 総合試験 */
const PW = [['+', 'P+'], ['-', 'P-']], SEE = { 1: ['door', 'lock', 'sen'], 2: ['door', 'lock', 'sio', 'pl', 'btn', 'sen'], 3: ['door', 'lock', 'sio', 'pl', 'btn', 'sen', 'rd'] };
/* 手順 n の直前までできた状態。前のレッスンの続きになる */
const BUILD = [
  0, s => { E.fit(s, s.I.lock, s.I.door); E.fit(s, s.I.sen, s.I.door); Object.assign(d(s, 'lock'), { fn: 'us', dio: 'ok' }); },
  s => { const w = (a, b, p) => E.wire(s, s.I[a], s.I[b], p); w('pl', 'lock', [['+', 'S+']]); w('lock', 'sio', [['S-', 'NC0']]); w('pl', 'sio', [['-', 'COM0']]); w('btn', 'sio', [['1', 'IN0'], ['2', 'IG']]); w('sen', 'sio', [['1', 'IN1'], ['2', 'IG']]); },
  s => { E.wire(s, s.I.rd, s.I.sio, [['A0', 'A0'], ['B0', 'B0'], ['G0', 'G0']], { len: 20 }); d(s, 'rd').term = d(s, 'sio').term = true; },
  s => { E.wire(s, s.I.pt, s.I.rd, PW, { len: 3 }); E.wire(s, s.I.ps, s.I.sio, PW, { len: 3 }); for (const r of ['pc', 'rt', 'rd']) E.lay(s, s.I[r], s.I.hub, { k: 'lan', pa: r === 'rt' ? 'A' : undefined }); },
  s => { for (const r of ['pl', 'pt', 'ps']) d(s, r).sw = true; E.run(s, 3); },
  s => { Object.assign(d(s, 'rd').net, { dhcp: false, ip: '192.168.10.50' }); E.run(s, 1); },
  s => { E.register(s, s.I.rd, '192.168.10.50', 51211); E.addSlave(s, s.I.rd, s.I.sio); E.run(s, 1); },
  s => { Object.assign(E.addDoor(s, s.I.rd), { relay: s.I.sio + '.0', btn: s.I.sio + '.IN0', sen: s.I.sio + '.IN1', senSw: 'NC' }); E.sync(s, s.I.rd); E.run(s, 3); }];
function stage(n) { const s = E.sample({ n: 0, fn: 'ue' }); E.remove(s, s.I.fire); delete s.I.fire; E.fit(s, s.I.lock, null); E.fit(s, s.I.sen, null); Object.assign(d(s, 'lock'), { x: 820, y: 370 }); Object.assign(d(s, 'sen'), { x: 820, y: 230 }); for (let i = 1; i < n; i++) BUILD[i](s); for (const r of Object.keys(s.I)) if (SEE[n] && !SEE[n].includes(r)) { E.remove(s, s.I[r]); delete s.I[r]; } s.ev = []; s.flow = []; return s; }
const L = [];
/* 「はじめに」：施工の前に、完成した扉を触って、回路・リレー・入力・通信を 1 つずつ覚える */
const K = (id, t, goal, start, steps, end, watch, o) => L.push(Object.assign({ g: 'はじめに', id, t, goal, start, steps, end, watch, inv: 'cred' }, o)), full = () => E.sample({ fn: 'us', fire: false }), cabOf = (s, a, b) => s.cab.some(c => [c.a, c.b].includes(s.I[a]) && [c.a, c.b].includes(s.I[b]));
K('k1', '完成した扉を動かしてみる', 'まず、できあがりの動きを知る。', full, [
  ['佐藤さんの顔で解錠する', '上の「認証」で佐藤の「顔」を選び、BioStation 3 をタップ。', (s, x) => !!x.face, ['rd', 'door']],
  ['中から、退室ボタンで解錠する', '構成図の「退室ボタン」をタップ。', (s, x) => !!x.btn, ['btn', 'door']],
  ['速さを 1/10 にして、もう一度解錠する', '「速さ」は構成図の下。流れを番号の順に目で追う。', (s, x) => !!x.slow, ['rd', 'sio', 'lock']],
  ['停電させると、扉はどうなる？', '速さを「等倍」に戻し、上の「イベント」→ 停電させる。', (s, x) => !!x.out, ['door']]], '読み取る → 照合する → 指示する → リレー → 錠。この 5 つを、これから 1 つずつ見る。', (s, x) => {
  const o = !E.locked(s, s.I.door); if (o && s.mains && ran(s, /入室認証.*解錠/)) x.face = 1; if (o && s.mains && x.face && ran(s, /退室ボタン.*解錠/)) x.btn = 1; if (!o) x.idle = s.t; if (x.btn && o && s.mains && x.spd < 1 && s.t - (x.idle || 0) < .3) x.slow = 1; if (!s.mains && o) x.out = 1; });
K('k2', '電気は、一周すると流れる', '実験なので電源は入れたまま。現場では、切ってからつなぐ。', () => { const s = E.fresh(), I = s.I = {}; I.door = E.add(s, 'door', 760, 300); I.lock = E.add(s, 'lock', 0, 0, { fn: 'us', dio: 'ok', door: I.door }); E.fit(s, I.lock, I.door); I.pl = E.add(s, 'psu24', 380, 300, { sw: true }); E.run(s, 1); s.ev = []; s.flow = []; return s; }, [
  ['電源の ＋ と、錠のソレノイド＋をつなぐ', '「設置する」→ ケーブル → CPEV を選び、電源と錠を順にタップ。端子の画面で ＋ → ソレノイド＋。まだ動かないのを確かめる。', s => H(s, 'pl.+', 'lock.S+'), ['pl', 'lock']],
  ['錠のソレノイド−と、電源の − をつなぐ', 'さっきのケーブルをタップ →「端子を編集」。空いた芯でつなぐ。', (s, x) => !!x.lit, ['lock', 'pl']],
  ['線を 1 本外して、電気を止める', 'ケーブルをタップ →「端子を編集」→ 線をタップすると外れる。', (s, x) => !!x.cut, ['lock']]], '一周の道＝回路。どこか 1 か所で切れば、全体が止まる。', (s, x) => { const l = d(s, 'lock'); if (l.en) x.lit = 1; if (x.lit && !l.en && s.mains && d(s, 'pl').sw) x.cut = 1; }, { inv: 'cable' });
K('k3', 'リレー：電気で動くスイッチ', '錠の一周の途中にある、スイッチを見る。', full, [
  ['図を「複線図」に切り替える', '構成図の下にある。', (s, x) => !!x.dia, ['sio']],
  ['社員の認証で解錠し、NC が離れるのを見る', '速さを 1/10 にすると見やすい。Secure I/O 2 の右下。', (s, x) => !!x.open, ['rd', 'sio']],
  ['錠の線を、NC から NO に移す', '錠と Secure I/O 2 の間の線をタップ →「端子を編集」。NC の線を外し、ソレノイド− → NO でつなぐ。', (s, x) => !!x.no, ['lock', 'sio']],
  ['NC に戻して、施錠されるのを確かめる', '↶（1 つ戻す）でもよい。', s => H(s, 'lock.S-', 'sio.NC0') && !H(s, 'lock.S-', 'sio.NO0') && E.locked(s, s.I.door), ['lock', 'sio']]], 'NC は「ふだんつながる」、NO は「動くとつながる」。錠の種類と、かならず組で決める。', (s, x) => {
  const r = d(s, 'sio').relay[0]; if (x.multi) x.dia = 1; if (x.dia && r && d(s, 'sio').on) x.open = 1; if (H(s, 'lock.S-', 'sio.NO0') && !H(s, 'lock.S-', 'sio.NC0') && !r && !E.locked(s, s.I.door)) x.no = 1; }, { inv: 'cred' });
K('k4', '入力：接点の開閉を、電圧で知る', '端末は、ボタンや扉をどうやって知る？', full, [
  ['退室ボタンを押し、IN0 の電圧を見る', '右の「解説」に出る IN0 の電圧を見ながら、構成図の退室ボタンを押す。', (s, x) => !!x.btn, ['btn', 'sio']],
  ['扉を開け、IN1 の電圧を見る', '認証かボタンで解錠し、右の「開ける」。', (s, x) => !!x.open, ['door', 'sio']],
  ['扉を閉め、ドアセンサーの線を撤去する', 'センサーと Secure I/O 2 の間の線をタップ →「撤去する」。', (s, x) => !!x.cut, ['sen', 'sio']],
  ['線を戻す', '↶（1 つ戻す）か、CPEV でつなぎ直す。', (s, x) => !!x.cut && !d(s, 'door').open && E.volt(s, s.I.sio + '.IN1', s.I.sio + '.IG') < 1, ['sen', 'sio']]], '端末が見ているのは、扉ではなく端子の電圧。5 V なら開、0 V なら閉。', (s, x) => {
  const v = k => E.volt(s, s.I.sio + '.' + k, s.I.sio + '.IG'), o = d(s, 'door').open; if (d(s, 'btn').press > 0 && v('IN0') < 1) x.btn = 1; if (o && v('IN1') > 4) x.open = 1; if (!o && x.open && v('IN1') > 4 && !cabOf(s, 'sen', 'sio')) x.cut = 1; });
K('k5', '2 つの通信：LAN と RS-485', '切ってみると、役目の違いがわかる。', full, [
  ['端末の LAN を撤去して、カードで解錠する', '端末とハブの間の線をタップ →「撤去する」。そのあと認証。', (s, x) => !!x.lan, ['rd', 'hub']],
  ['LAN を戻すと、記録はどうなる？', '「設置する」→ ケーブル → LAN で、端末とハブをつなぐ。', (s, x) => !!x.back, ['rd', 'hub', 'pc']],
  ['RS-485 の線を撤去して、カードで認証する', '端末と Secure I/O 2 の間の線。', (s, x) => !!x.rs, ['rd', 'sio']],
  ['RS-485 を戻して、解錠する', '↶（1 つ戻す）か、RS-485 用の線で「標準の結線」。', (s, x) => !!x.ok, ['rd', 'sio']]], 'LAN は設定と記録の道。RS-485 は扉を動かす道。', (s, x) => {
  const o = !E.locked(s, s.I.door), r = d(s, 'rd'), k = E.slOk(s, r, s.I.sio).ok; if (!r.cn && o && k) x.lan = 1; if (x.lan && r.cn && !r.q.length) x.back = 1; if (x.back && !k && s.flow.some(f => /^照合/.test(f.m)) && s.flow.some(f => /届かない/.test(f.m))) x.rs = 1; if (x.rs && k && o) x.ok = 1; });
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
  ['錠の線を NO に移して、もう一度認証する', '錠と Secure I/O 2 の間の線をタップ →「端子を編集」。NC を外し、ソレノイド− → NO。', (s, x) => !!x.no, ['lock', 'sio', 'rd']],
  ['線を NC に戻す', '↶（1 つ戻す）でもよい。', (s, x) => !!x.no && H(s, 'lock.S-', 'sio.NC0') && !H(s, 'lock.S-', 'sio.NO0') && E.locked(s, s.I.door), ['lock', 'sio']],
  ['ドアセンサーの設定を N/O に変えて「適用」', '「BioStar X」→ ドア。扉は閉めたまま、連携表のセンサーの行を見る。', (s, x) => !!x.sen, ['pc', 'sen']],
  ['センサーを N/C に戻し、退室ボタンを N/C にして「適用」', '扉はどうなる？', (s, x) => !!x.btn, ['pc', 'btn', 'door']],
  ['退室ボタンを N/O に戻し、受入試験に合格する', '変えたら「適用」。', pass, ['pc']]], '錠の NC・NO は配線で、入力の N/O・N/C はソフトで決める。扉・端子・ソフトの 3 つがそろって、正しく動く。', (s, x) => {
  const r = d(s, 'sio').relay[0], k = E.locked(s, s.I.door), nc = H(s, 'lock.S-', 'sio.NC0'), no = H(s, 'lock.S-', 'sio.NO0'), q = d(s, 'rd').doors[0], sh = !d(s, 'door').open; if (nc && r && !k && d(s, 'sio').on) x.ok = 1; if (x.ok && no && !nc && r && k) x.no = 1; if (!q || !sh) return;
  if (q.senSw === 'NO' && q.sen) x.sen = 1; if (x.sen && q.senSw === 'NC' && q.btnSw === 'NC' && !k && !d(s, 'btn').press) x.btn = 1; }, { link: true });
const HOW = k => '「設置する」→ ケーブル → ' + k + ' を選び、つなぐ 2 台を順にタップ。端子の画面で芯をつなぐ。', pre = s => E.precheck(s).every(q => q.ok), ran = (s, r) => s.ev.some(e => r.test(e.m)), see = k => (s, x) => !!x[k];
const B = (id, t, goal, n, steps, end, o) => L.push(Object.assign({ g: 'つくる', id, t, goal, start: () => stage(n), steps, end }, o));
B('w1', '電気錠とセンサーを扉に付ける', '錠の中のスイッチを決めてから、扉に付ける。停電したら開く扉にする。', 1, [
  ['錠の設定スイッチを「通電で施錠」に合わせる', '錠をタップ →「設定スイッチ」。フロント板 → スイッチ押さえの順に外し、表の位置に合わせる。', s => d(s, 'lock').fn === 'us' && !d(s, 'lock').panic && !d(s, 'lock').odd, ['lock']],
  ['スイッチ押さえとフロント板を戻す', '外した順と逆に戻す。', s => d(s, 'lock').cover && d(s, 'lock').hold, ['lock']],
  ['錠を扉までドラッグして、はめる', 'スマホは、錠を少し長押ししてから動かす。', s => d(s, 'lock').door === s.I.door, ['lock', 'door']],
  ['ドアセンサーを扉の上に付ける', '扉までドラッグ。スイッチは上枠に、磁石は扉に付く。', s => d(s, 'sen').door === s.I.door, ['sen', 'door']],
  ['錠に保護ダイオードを付ける', '錠をタップ →「保護ダイオード」→ 帯を＋側。', s => d(s, 'lock').dio === 'ok', ['lock']]], '錠の設定は、扉を閉める前、電源を入れる前に済ませる。閉まった扉では、スイッチに手が届かない。');
B('w2', '扉まわりを結線する', '錠の電気の一周と、ボタン・センサーの合図の線をつくる。', 2, [
  ['電源 24 V の ＋ → 錠のソレノイド＋', HOW('CPEV') + '必要なのは 1 芯だけ。', s => H(s, 'pl.+', 'lock.S+'), ['pl', 'lock']],
  ['錠のソレノイド− → Secure I/O 2 の NC', 'NC は、ふだんつながっている接点。ふだん通電＝ふだん施錠。', s => H(s, 'lock.S-', 'sio.NC0'), ['lock', 'sio']],
  ['Secure I/O 2 の COM → 電源 24 V の −', 'これで電気の道が一周する。', s => H(s, 'sio.COM0', 'pl.-'), ['sio', 'pl']],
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
  ['電源 24 V を入れる → 施錠', '電源をタップして「電源」を入に。', s => E.locked(s, s.I.door), ['pl', 'door']],
  ['12 V の電源を 2 つとも入れる → 起動', '', s => d(s, 'rd').on && d(s, 'sio').on && !d(s, 'rd').boot, ['pt', 'ps']]], '結線は電源を切って行い、確かめてから入れる。この順番を守る。');
B('w6', 'IP アドレスを決める', 'IP アドレスは機器の住所。線をつないだだけでは話せない。', 6, [
  ['端末を固定 IP 192.168.10.50 にする', '端末をタップ →「ネットワーク」→ 固定。', s => !d(s, 'rd').net.dhcp && d(s, 'rd').net.ip === '192.168.10.50', ['rd']],
  ['サーバーと互いに届くようにする', '届かないときは、端末の「ネットワーク」に理由が出る。', s => E.reach(s, d(s, 'rd')).ok, ['rd', 'pc']]], '自動（DHCP）のままだと、IP が変わったときにサーバーが端末を見失う。');
B('w7', 'BioStar X に登録する', 'サーバーの台帳に載せる。先に端末（親機）、次に Secure I/O 2（子機）。', 7, [
  ['「デバイスを検索」で端末を追加する', '右の「BioStar X」→ デバイス。', s => E.online(s, d(s, 'rd')), ['pc', 'rd']],
  ['「子機を検索」で Secure I/O 2 を追加する', '登録した端末の行にある。', s => s.srv.sl[s.I.sio] === s.I.rd, ['rd', 'sio']]], '端末を登録すると、端末の中のユーザーは消える。運用中の端末では注意する。');
B('w8', 'ドアを設定する', 'どの線が何かを、端末に教える。', 8, [
  ['ドアを追加し、入室デバイスを端末にする', '「BioStar X」→ ドア。', s => s.srv.doors.some(q => q.entry === s.I.rd), ['pc']],
  ['ドアリレーを Secure I/O 2 にする', '', s => s.srv.doors.some(q => q.relay === s.I.sio + '.0'), ['sio']],
  ['退室ボタン：IN0・N/O', '押すと閉じる接点なので N/O。', s => s.srv.doors.some(q => q.btn === s.I.sio + '.IN0' && q.btnSw === 'NO'), ['btn']],
  ['ドアセンサー：IN1・N/C', '正常（閉扉）のとき閉じている接点なので N/C。', s => s.srv.doors.some(q => q.sen === s.I.sio + '.IN1' && q.senSw === 'NC'), ['sen']],
  ['「適用」で端末に送る', '送るまでは、サーバーの中だけの設定。', s => d(s, 'rd').doors.length > 0 && !s.srv.dirty[s.I.rd], ['pc', 'rd']]], '端末から扉まで、すべてつながった。次は、引き渡し前の試験。');
B('w9', '総合試験をして、引き渡す', '設計どおりに動くか、1 つずつ動かして確かめる。', 9, [
  ['社員の認証で解錠し、扉を開けて閉める', '「認証」で選び、端末をタップ。扉は 3D の窓で動かす。', see('pass'), ['rd', 'door']],
  ['退室ボタンで解錠する', 'ボタンをタップ →「ボタンを押す」。', see('btn'), ['btn']],
  ['停電させる → 解錠', '「イベント」にある。', see('out'), ['door']],
  ['復電して、受入試験にすべて合格する', '下の「点検」→ 受入試験。', pass, ['door']]], 'ここまでが 1 枚の扉の施工。引き渡しでは、この試験の結果を記録に残す。', { inv: 'cred', watch: (s, x) => {
  if (ran(s, /入室認証.*解錠/) && ran(s, /閉扉/)) x.pass = 1; if (ran(s, /退室ボタン.*解錠/)) x.btn = 1; if (!s.mains && !E.locked(s, s.I.door)) x.out = 1; } });
B('w10', '増設：退室側にも認証機を付ける', '子機は「かざすだけ」。照合は親機がする。', 9, [
  ['XPass D2 に電源をつなぐ', HOW('電源ケーブル') + '結線したら、電源を入れる。', s => d(s, 'r2').on, ['p2', 'r2']],
  ['Secure I/O 2 から RS-485 を数珠つなぎにする', 'D＋ → TRXP、D− → TRXN。XPass D2 に RS-485 の GND 端子はない。', s => E.link(s, d(s, 'rd'), d(s, 'r2')).ok, ['sio', 'r2']],
  ['終端抵抗を、新しい両端に付け直す', '真ん中になった Secure I/O 2 は切、XPass D2 は入。', s => !d(s, 'sio').term && d(s, 'r2').term && d(s, 'rd').term, ['sio', 'r2']],
  ['子機に追加し、退室デバイスにして「適用」', '「BioStar X」→ デバイス → 子機を検索。次にドア。', s => d(s, 'rd').doors.some(q => q.exit === s.I.r2), ['pc']],
  ['退室側でカードをかざして解錠する', '「認証」→ 佐藤のカード → XPass D2 をタップ。', s => s.ev.some(e => /退室認証/.test(e.m)), ['r2']]], '入室と退室の両方を記録できる。だれが中にいるかがわかる。', { start: () => { const s = stage(9); s.I.r2 = E.add(s, 'xpd2', 900, 640, { side: 'in', door: s.I.door }); s.I.p2 = E.add(s, 'psu12', 700, 640); return s; } });
const via = (s, a, b) => { const p = i => s.I[a.split('.')[0]], n = E.net(s, s.I[a.split('.')[0]] + '.' + a.split('.')[1]).seen; return H(s, a, b) && Object.keys(n).some(k => k.startsWith(s.I.tb + '.')) && !cabOf(s, a.split('.')[0], b.split('.')[0]); };
B('w11', '電源盤と端子台でまとめる', 'ばらばらの電源と Secure I/O 2 を、1 つの盤に納める。', 2, [
  ['電源 2 台・Secure I/O 2・端子台を、電源盤に入れる', '盤の中までドラッグ。スマホは、少し長押ししてから動かす。', s => ['pl', 'ps', 'sio', 'tb'].every(r => d(s, r).box === s.I.panel), ['pl', 'ps', 'sio', 'tb', 'panel']],
  ['24 V の ＋ → 端子台 → 錠のソレノイド＋', '電源の線は 1 番の左、錠の線は 1 番の右。同じ番号の左右がつながっている。', s => via(s, 'pl.+', 'lock.S+'), ['pl', 'tb', 'lock']],
  ['ソレノイド− → 端子台 → NC、COM → 24 V の −', '錠の線は 2 番の右、NC への線は 2 番の左。COM は、端子台を通さず電源へ。', s => via(s, 'lock.S-', 'sio.NC0') && H(s, 'sio.COM0', 'pl.-'), ['lock', 'tb', 'sio', 'pl']],
  ['ボタンとセンサーを端子台へ。GND は短絡バーでまとめる', '3 番 → IN0、4 番 → IN1。GND は 5 番と 6 番の右につなぎ、端子台の設定で 5–6 の間に短絡バー。5 番の左 → GND。', s => d(s, 'tb').bar.some(Boolean) && ((via(s, 'btn.1', 'sio.IN0') && via(s, 'btn.2', 'sio.IG')) || (via(s, 'btn.2', 'sio.IN0') && via(s, 'btn.1', 'sio.IG'))) && ((via(s, 'sen.1', 'sio.IN1') && via(s, 'sen.2', 'sio.IG')) || (via(s, 'sen.2', 'sio.IN1') && via(s, 'sen.1', 'sio.IG'))), ['btn', 'sen', 'tb', 'sio']],
  ['「通電前の確認」にすべて合格する', '下の「点検」にある。', pre, []],
  ['主幹ブレーカ → 電源の順に入れる → 施錠', '盤をタップして主幹ブレーカを入。次に 24 V と 12 V。', s => d(s, 'panel').sw && d(s, 'ps').sw && E.locked(s, s.I.door) && d(s, 'lock').en, ['panel', 'pl', 'ps']],
  ['主幹ブレーカを切ると、扉はどうなる？', '', see('cut'), ['panel', 'door']]], '電源・入出力・端子台は盤の中、錠・ボタン・センサーは扉のそば。その境目が端子台。', { inv: 'power', watch: (s, x) => { const k = E.locked(s, s.I.door), p = d(s, 'panel').sw; if (p && k && d(s, 'lock').en) x.on = 1; if (x.on && !p && s.mains && !k) x.cut = 1; }, start: () => { const s = stage(2), I = s.I; Object.assign(d(s, 'pl'), { x: 170, y: 120 }); Object.assign(d(s, 'sio'), { x: 410, y: 120 }); I.ps = E.add(s, 'psu12', 290, 120, {}); E.wire(s, I.ps, I.sio, PW, { len: 1 }); I.panel = E.add(s, 'panel', 400, 400, { sw: false }); I.tb = E.add(s, 'tb', 600, 120); d(s, 'pl').sw = d(s, 'ps').sw = false; s.ev = []; return s; } });
const O = (id, t, goal, start, steps, end, watch) => L.push({ g: 'うごかす', id, t, goal, start, steps, end, watch });
O('o1', '通す・断る・警報', '画面の「流れ」を見ながら動かす。', () => E.sample({ fire: false }), [
  ['来客（高橋）のカードをかざす → 断られる', '「認証」で選び、端末をタップ。', see('deny'), ['rd']], ['社員のカードで解錠し、扉を開けて閉める', '扉は 3D の窓か、扉をタップして動かす。', see('pass'), ['rd', 'door']],
  ['扉を開けたまま待つ → 長時間開放', '10 秒を超えると警報。', see('held'), ['door']], ['「警報解除」のあと、扉をこじ開ける → 強制開放', '「BioStar X」→ 監視。', see('forced'), ['door']]], '警報は、端末から見えたことだけで決まる。', (s, x) => {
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
  ['火災を起こす → 解錠', '「イベント」。', see('f1'), ['fire', 'door']], ['火災を止め、警報を解除 → 施錠', '「BioStar X」→ 監視。', see('norm'), ['pc']], ['火報の線を撤去して、火災 → 開かない', '線が切れていても、だれも気づかない。', see('cut'), ['fire', 'rd']],
  ['火報を b 接点に、設定を N/C に変え、線を付け直す', '火災を止めてから。変えたら「適用」。', see('nc'), ['fire']], ['もう一度、線を撤去 → 解錠される', '線が切れると、安全な側に倒れる。', see('safe'), ['fire', 'door']]], 'これが「フェイルセーフ」。火報盤が a・b どちらの接点を出せるか、着工前に確認する。', (s, x) => {
  const c = H(s, 'fire.1', 'rd.IN0') || H(s, 'fire.2', 'rd.IN0'), f = d(s, 'fire'), k = E.locked(s, s.I.door), q = d(s, 'rd').doors[0], a = q && d(s, 'rd').drt[q.id] && d(s, 'rd').drt[q.id].fire; if (c && f.on && !k && f.kind === 'a') x.f1 = 1; if (x.f1 && !f.on && !a && k) x.norm = 1; if (!c && f.on && k) x.cut = 1; if (x.cut && c && f.kind === 'b' && q && q.fireSw === 'NC' && !f.on && !a) x.nc = 1; if (x.nc && !c && !k) x.safe = 1; });
O('o5', 'サーバーが別のネットワークにあるとき', '端末のほうから、つなぎに行く。', () => { const s = E.sample({ n: 5, remote: true }); E.remove(s, s.I.fire); delete s.I.fire; Object.assign(d(s, 'pc').net, { ip: '192.168.20.10', gw: '192.168.20.1' }); d(s, 'rd').net.gw = ''; for (const r of ['pt', 'ps', 'pl']) d(s, r).sw = true; E.run(s, 3); return s; }, [
  ['端末にゲートウェイ 192.168.10.1 を入れる', '別のネットワークへの出口。', s => E.reach(s, d(s, 'rd')).ok, ['rd', 'rt']], ['接続方向を「端末 → サーバー」にし、サーバー 192.168.20.10 を入れる', 'ポートは 51212。', s => d(s, 'rd').net.d2s && d(s, 'rd').net.srvIp === '192.168.20.10' && +d(s, 'rd').net.srvPort === 51212, ['rd']],
  ['サーバーのファイアウォールで受信を許可する', 'サーバーをタップ。今度はサーバーが受ける側。', s => d(s, 'pc').net.fw, ['pc']], ['「接続待ちデバイス」から追加する', '', s => E.online(s, d(s, 'rd')), ['pc']]], '検索は同じ LAN の中だけ。ルーターの先には届かない。');
const F = (id, t, voice, mut, hints, end, o) => L.push({ g: 'なおす', id, t, goal: '「' + voice + '」', trouble: true, hints, end, start: () => { const s = E.sample(Object.assign({ fire: false }, o)); mut(s, r => d(s, r)); E.run(s, 5); s.ev = []; s.flow = []; return s; }, steps: [['原因を直して、受入試験にすべて合格する', '', pass, []]] });
const cab = (s, a, b) => s.cab.find(c => c.k === 'cpev' && ((c.a === s.I[a] && c.b === s.I[b]) || (c.a === s.I[b] && c.b === s.I[a])));
F('t1', 'ふだんから鍵が掛からない', 'かざさなくても開いてしまう', (s, g) => { g('lock').fn = 'us'; }, ['錠に電気は流れている？', '電気がないのに解錠している。錠の設定スイッチは？（電源を切り、扉を開けて見る）'], '施工中に「通電で施錠」にして、戻し忘れた例。');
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
const WORDS = [['ソレノイド', '電磁石のこと。電気が流れると磁石になり、錠を動かす。'], ['接点', 'くっつくと電気が通り、離れると止まる部分。'], ['GND', '0 V の基準。電気の帰り道にもなる。'], ['ポート', 'ケーブルの差し込み口。または、機器の中の窓口の番号（ポート番号）。'], ['親機・子機', 'RS-485 でつなぐ相手。照合と判断は親機がする。子機はかざすだけ。'], ['RS-485', '2 本の線（＋と−）で通信する方式。数珠つなぎにできる。'], ['終端抵抗', 'バスの両端に 1 つずつ付ける 120 Ω。信号の反射を防ぐ。'], ['CPEV', '錠・ボタン・センサーに使うケーブル。0.9-2P なら、直径 0.9 mm の芯が 2 対（4 芯）。S が付くとシールド入り。'], ['通電金具', '枠から扉へ線を渡す金具。扉にはめた錠の線は、蝶番の側からここを通る。'], ['フロント板', '錠の、扉の小口に見える板。奥に設定スイッチがある。'], ['NO・NC・COM', 'NC はふだん閉、NO は動いたとき閉。COM は共通。'], ['通電で解錠・通電で施錠', '前者は停電で施錠、後者は停電で解錠。'], ['瞬時通電型', '動かす瞬間だけ通電。停電したら直前の状態のまま。'], ['アンチパニック', '施錠中でも、内側のレバーで開けられる機能。'], ['保護ダイオード', '錠の電気を切った瞬間の逆電圧から、接点を守る部品。'], ['PoE', 'LAN ケーブルで電気も送る。PoE（15.4 W）と PoE＋（30 W）がある。'], ['DHCP', 'IP アドレスを自動で配るしくみ。'], ['ゲートウェイ', '別のネットワークへの出口。'], ['長時間開放・強制開放', '開けたまま放置・指示なしで開いた、の警報。'], ['a 接点・b 接点', 'a はふだん開、b はふだん閉。'], ['TTL 入力', '0〜5 V の電圧で、接点の開・閉だけを見る端子。IN0・IN1 など。'], ['シリアル通信', 'データを 1 列に並べて送る通信。ここでは RS-485 のこと。'], ['Wiegand', 'カード番号を片道で送る、昔からの方式。この教材では使わない。'], ['監視付き入力', '開・閉のほかに、断線とショートも見分ける入力。'], ['電源盤', '電源や Secure I/O 2 を納める、鍵の掛かる箱。'], ['主幹ブレーカ', '盤に入る交流 100 V を、まとめて入り切りするスイッチ。'], ['端子台', '線と線を番号でつなぐ中継点。'], ['短絡バー', '端子台のとなりどうしをつなぐ金具。']];
return { list: L, words: WORDS, pass, pre };
});
