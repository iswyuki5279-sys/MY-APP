/* ACCESS LAB 機種データ（SPEC §3）。機種ごとの処理は書かず、違いはすべてここに置く。
   仕様・端子の線色は Suprema の公式文書（docs.supremainc.com の「はじめに」「製品仕様」「設置」）による */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.CAT = make(); })(this, function () {
'use strict';
const COL = { 赤: '#d13b32', 黒: '#2b2f36', 白: '#f3f3ee', 青: '#2264c7', 黄: '#e0b400', 橙: '#e67e22', 茶: '#8a5a33', 紫: '#7a4fb5', 灰: '#8d97a3', 緑: '#2c8f4e' };
/* 認証端末の端子。線色は [電源＋, 電源−, NO, COM, NC, TRXP, TRXN, GND, IN0, IN1, IN2, IN GND] */
const A = ['赤', '黒', '白', '青', '橙', '青', '黄', '黒', '赤', '黄', '橙', '黒'], F = ['赤', '黒', '灰', '緑', '橙', '青', '黄', '白', '紫', '茶', '橙', '灰'];
function terms(c, o) {
  const t = [['P+', '電源＋', c[0], '電源'], ['P-', '電源−', c[1], '電源'], ['A0', 'TRXP', c[5], 'RS-485'], ['B0', 'TRXN', c[6], 'RS-485'], ['G0', 'GND', c[7], 'RS-485']];
  for (let i = 0; i < o.ins; i++) t.push(['IN' + i, 'IN' + i, c[8 + i], 'TTL 入力']); if (o.ins) t.push(['IG', 'GND', c[11], 'TTL 入力']);
  if (o.relays) t.push(['NC0', 'NC', c[4], 'リレー'], ['COM0', 'COM', c[3], 'リレー'], ['NO0', 'NO', c[2], 'リレー']);
  return t;
}
const T = {};
const reader = (id, n, o) => { T[id] = Object.assign({ id, n, cat: 'reader', reader: true, host: true, slave: true, lan: true, relays: 1, ins: 2, rel: 1, w: 74, h: 96, vars: [['標準', {}]] }, o); T[id].terms = terms(o.col || A, T[id]); };
/* v:[最小,最大] a:{12:A,24:A} poe:'af'|'at' cred：対応する認証情報 */
const V12 = [10.8, 15], V1224 = [10.8, 26.4], V24 = [21.6, 26.4], base = ['card', 'mobile'];
reader('bs3', 'BioStation 3', { sub: '顔', cred: ['face', ...base, 'qr', 'pin'], ins: 3, v: V1224, a: { 12: 1, 24: .7 }, art: 'tall', out: true, vars: [['BS3-DB', {}], ['BS3-APWB（PoE＋）', { poe: 'at' }]], note: '顔認証の標準機。QR と PIN も使える。', src: 'biostation_3' });
reader('bs3m', 'BioStation 3 Max', { sub: '顔・指紋', cred: ['face', ...base, 'qr', 'pin'], ins: 3, v: V1224, a: { 12: 2.1, 24: 1 }, art: 'max', vars: [['BS3M-DB', {}], ['BS3M-APB（PoE＋）', { poe: 'at' }], ['BS3M-ODB（指紋つき）', { cred: ['finger'] }], ['BS3M-OAPB（指紋・PoE＋）', { cred: ['finger'], poe: 'at' }]], note: '7 インチ画面。指紋センサーつきの型番がある。', src: 'biostation_3_max' });
reader('bew3', 'BioEntry W3', { sub: '顔', cred: ['face', ...base], ins: 3, v: V1224, a: { 12: 1, 24: .6 }, col: ['赤', '黒', '灰', '緑', '橙', '青', '黄', '黒', '紫', '茶', '橙', '黒'], art: 'slim', vars: [['BEW3-DB', {}], ['BEW3-APB（PoE）', { poe: 'af' }]], note: '幅 50 mm の細型。方立（ドア枠）に付けられる。QR と PIN はない。', src: 'bioentry_w3' });
reader('fsf2', 'FaceStation F2', { sub: '顔・指紋', cred: ['face', ...base, 'pin'], v: V1224, a: { 12: 2.1, 24: 1 }, art: 'max', vars: [['FSF2-DB', {}], ['FSF2-ODB（指紋つき）', { cred: ['finger'] }]], note: '消費電流が 2.1 A と大きい（12 V）。PoE は使えない。', src: 'facestation_f2' });
reader('fs2', 'FaceStation 2', { sub: '顔', cred: ['face', ...base, 'pin'], v: V24, a: { 24: 1.2 }, art: 'wide', note: '電源は 24 V だけ。子機の組み合わせに制限が多い。', src: 'facestation_2' });
reader('bs2a', 'BioStation 2a', { sub: '指紋', cred: ['finger', ...base, 'pin'], ins: 3, v: V1224, a: { 12: .8, 24: .4 }, poe: 'af', art: 'wide', note: '指紋の据置型。全型番が PoE に対応。', src: 'biostation_2a' });
reader('bew2', 'BioEntry W2', { sub: '指紋', cred: ['finger', ...base], v: V12, a: { 12: .5 }, poe: 'af', col: F, art: 'finger', note: '屋外向けの細型指紋端末。PoE に対応。', src: 'bioentry_w2' });
reader('bep2', 'BioEntry P2', { sub: '指紋', cred: ['finger', ...base], v: V12, a: { 12: .2 }, rel: 1, art: 'finger', note: '小型・省電力。リレーは 1 A（抵抗負荷）まで。', src: 'bioentry_p2' });
reader('ber2', 'BioEntry R2', { sub: '指紋', cred: ['finger', ...base], host: false, lan: false, relays: 0, ins: 0, v: V12, a: { 12: .2 }, art: 'finger', note: '子機専用。LAN もリレーもなく、照合は親機がする。', src: 'bioentry_r2' });
reader('bln2', 'BioLite N2', { sub: '指紋', cred: ['finger', ...base, 'pin'], v: V12, a: { 12: .4 }, col: ['赤', '黒', '灰', '緑', '橙', '青', '黄', '白', '紫', '茶', '橙', '灰'], art: 'finger', note: 'テンキーつきの指紋端末。PoE はない。', src: 'biolite_n2' });
reader('xs2', 'X-Station 2', { sub: 'カード・QR', cred: [...base, 'qr', 'pin'], v: V1224, a: { 12: .8, 24: .5 }, poe: 'af', col: F, art: 'tall', vars: [['XS2-QDPB', {}], ['XS2-ODPB（指紋つき）', { cred: ['finger'] }]], note: 'カード・QR・PIN の画面つき端末。', src: 'xstation_2' });
reader('xp2', 'XPass 2', { sub: 'カード', cred: base, v: V1224, a: { 12: .5, 24: .3 }, poe: 'af', col: F, art: 'card', vars: [['XP2-MDPB', {}], ['XP2-GKDPB（テンキー）', { cred: ['pin'] }]], note: 'カード専用。親機にすると、子機でもカードしか使えない。', src: 'xpass_2' });
reader('xpq2', 'XPass Q2', { sub: 'カード・QR', cred: [...base, 'qr'], ins: 3, v: V1224, a: { 12: .5, 24: .3 }, art: 'card', vars: [['XPQ2-DB', {}], ['XPQ2-DPB（PoE）', { poe: 'af' }]], note: 'QR が読めるカード端末。', src: 'xpass_q2' });
reader('xps2', 'XPass S2', { sub: 'カード', cred: ['card'], v: V12, a: { 12: .4 }, col: F, art: 'card', note: 'カードだけの端末。スマホは使えない。', src: 'xpass_s2' });
reader('xpd2', 'XPass D2', { sub: 'カード', cred: base, host: false, lan: false, relays: 0, ins: 0, v: V12, a: { 12: .3 }, art: 'card', vars: [['XPD2-MDB', {}], ['XPD2-GKDB（テンキー）', { cred: ['pin'] }]], note: '子機専用のカードリーダー。', src: 'xpass_d2' });
T.xpd2.terms = T.xpd2.terms.filter(t => t[0] !== 'G0'); T.bew3.terms.forEach(t => { if (t[0] === 'G0') t[1] = 'GND'; });

const unit = (id, n, o) => { T[id] = Object.assign({ id, n, cat: 'unit', host: false, slave: true, lan: false, relays: 0, ins: 0, w: 96, h: 66, art: 'board', vars: [['標準', {}]] }, o); };
const p = [['P+', '＋', '赤', '電源'], ['P-', '−', '黒', '電源']], rs = (i, l) => [['A' + i, 'D＋', '青', l], ['B' + i, 'D−', '黄', l], ['G' + i, 'GND', '黒', l]], rl = (i, l) => [['NC' + i, 'NC', '橙', l || 'リレー ' + i], ['COM' + i, 'COM', '青', l || 'リレー ' + i], ['NO' + i, 'NO', '白', l || 'リレー ' + i]];
const inp = n => [...Array.from({ length: n }, (_, i) => ['IN' + i, 'IN' + i, '紫', '入力']), ['IG', 'GND', '黒', '入力']];
unit('sio2', 'Secure I/O 2', { relays: 1, ins: 2, v: [9, 18], a: { 12: .5 }, rel: 1, w: 70, h: 62, art: 'sio', terms: [...p, ['IN0', 'IN0', '紫', 'TTL 入力'], ['IG', 'GND', '黒', 'TTL 入力'], ['IN1', 'IN1', '紫', 'TTL 入力'], ...rs(0, 'RS-485'), ...rl(0, 'リレー')], note: '扉 1 枚分の入出力。扉の内側に置き、端末を外されても錠を動かせないようにする。', src: 'securemodule', init: true });
unit('dm20', 'Door Module DM-20', { relays: 4, ins: 4, v: V12, a: { 12: 3.1 }, rel: 1, terms: [...p, ...rs(0, 'RS-485'), ...inp(4), ...rl(0), ...rl(1), ...rl(2), ...rl(3)], note: '扉 2 枚分の入出力（リレー 4・入力 4）。', src: 'doormodule', init: true });
unit('di24', 'Door Interface DI-24', { relays: 4, ins: 6, v: V1224, a: { 12: 2.8, 24: 1.4 }, rel: 5, terms: [...p, ...rs(0, 'RS-485'), ...inp(6), ...rl(0), ...rl(1), ...rl(2), ...rl(3)], note: 'CoreStation 20 の増設用。数珠つなぎで最大 34 扉。', src: 'doorinterface', init: true });
unit('im120', 'Input Module IM-120', { relays: 2, ins: 12, v: V1224, a: { 12: .2, 24: .1 }, rel: 5, terms: [...p, ...rs(0, 'RS-485'), ...inp(12), ...rl(0), ...rl(1)], note: '入力を 12 点ふやす。', src: 'inputmodule', init: true });
unit('om120', 'Output Module OM-120', { relays: 12, ins: 0, v: V12, a: { 12: .6 }, rel: 5, terms: [...p, ...rs(0, 'RS-485'), ...Array.from({ length: 12 }, (_, i) => rl(i)).flat()], note: 'リレーを 12 点ふやす。エレベーターの階制御などに使う。', src: 'outputmodule', init: true });
unit('cs40', 'CoreStation 40', { cat: 'ctrl', host: true, slave: false, lan: true, ctrl: true, ports: 5, relays: 4, ins: 8, v: V12, a: { 12: 3 }, rel: 5, w: 116, h: 80, match: ['finger', 'card', 'mobile', 'pin', 'qr'], faceOnly: 'fs2', max: 64, terms: [...p, ...rs(0, 'HOST'), ...rs(1, 'RS-485 0'), ...rs(2, 'RS-485 1'), ...rs(3, 'RS-485 2'), ...rs(4, 'RS-485 3'), ...inp(8), ...rl(0), ...rl(1), ...rl(2), ...rl(3)], note: '集中型の制御盤（4 扉）。自分では読み取れず、認証端末を子機にして使う。顔照合に使える子機は FaceStation 2 だけ。', src: 'corestation_40' });
unit('cs20', 'CoreStation 20', { cat: 'ctrl', host: true, slave: false, lan: true, ctrl: true, ports: 3, relays: 4, ins: 6, v: V1224, a: { 12: 2.8, 24: 1.4 }, rel: 5, w: 110, h: 74, match: ['card', 'mobile', 'pin', 'qr'], max: 84, vars: [['CS-20', {}], ['CS-20P（PoE＋）', { poe: 'at' }]], terms: [...p, ...rs(0, 'HOST'), ...rs(1, 'RS-485 0'), ...rs(2, 'RS-485 1'), ...inp(6), ...rl(0), ...rl(1), ...rl(2), ...rl(3)], note: '2 扉用の制御盤。顔・指紋は照合できず、カードと PIN で使う。', src: 'corestation_20' });

const add = (id, n, cat, o) => { T[id] = Object.assign({ id, n, cat, terms: [], w: 70, h: 60, vars: [['標準', {}]] }, o); };
const lockT = [['S+', 'ソレノイド＋', '青', '錠を動かす'], ['S-', 'ソレノイド−', '茶', '錠を動かす'], ['D1', '開閉信号', '橙', '扉の開閉（閉で導通）'], ['D2', '開閉信号', '白', '扉の開閉（閉で導通）'], ['L1', '施錠信号', '赤', '施錠の確認（施錠で導通）'], ['L2', '施錠信号', '黒', '施錠の確認（施錠で導通）']];
add('door', '扉', 'door', { w: 150, h: 200, art: 'door', note: '電気錠をドラッグして、扉にはめる。' });
add('lock', '電気錠（切替型）', 'door', { lock: 'sw', ohm: 80, vmin: 21.6, amp: .3, w: 54, h: 92, art: 'lock', terms: lockT, note: 'フロント板の奥のスイッチで、停電したときの動きを選べる。' });
add('lockp', '電気錠（瞬時通電型）', 'door', { lock: 'pulse', ohm: 40, vmin: 20, amp: .6, w: 54, h: 92, art: 'lock', terms: lockT, note: '動かす瞬間だけ通電する。停電したら直前の状態のまま。電気錠制御盤で動かす。' });
add('lockm', '電磁ロック', 'door', { lock: 'mag', ohm: 96, vmin: 21.6, amp: .25, w: 86, h: 36, art: 'mag', terms: [['S+', '＋', '赤', '錠を動かす'], ['S-', '−', '黒', '錠を動かす']], note: '通電中だけ磁石で吸いつく。鍵もサムターンもない。' });
add('sen', 'ドアセンサー', 'door', { w: 46, h: 30, mount: true, art: 'sensor', terms: [['1', '接点', '白', '接点（閉扉で導通）'], ['2', '接点', '白', '接点（閉扉で導通）']], note: 'スイッチを上枠に、磁石を扉に付ける。扉が閉まると接点が閉じる。' });
add('btn', '退室ボタン', 'door', { w: 48, h: 60, art: 'button', terms: [['1', '接点', '白', '接点（押すと導通）'], ['2', '接点', '白', '接点（押すと導通）']], note: '押している間だけ接点が閉じる。' });
add('psu12', '電源 12 V', 'power', { psu: 12, max: 4, w: 78, h: 56, art: 'psu', terms: [['+', '＋', '赤', '出力 DC12V'], ['-', '−', '黒', '出力 DC12V']], note: '直流 12 V・4 A。' });
add('psu24', '電源 24 V', 'power', { psu: 24, max: 4, w: 78, h: 56, art: 'psu', terms: [['+', '＋', '赤', '出力 DC24V'], ['-', '−', '黒', '出力 DC24V']], note: '直流 24 V・4 A。電気錠はこちら。' });
add('encr', '収納箱 ENCR-10', 'power', { psu: 13.8, max: 11.6, ups: 'ok', w: 96, h: 90, art: 'encr', terms: [['+', '＋', '赤', '出力 DC13.8V'], ['-', '−', '黒', '出力 DC13.8V']], note: 'CoreStation 40 などを納める箱。電源（13.8 V）と停電用の電池つき。', src: 'enclosure' });
/* 電源盤：中に機器をしまう箱。主幹ブレーカを切ると、中の機器の交流 100 V がすべて切れる */
add('panel', '電源盤', 'power', { box: true, w: 420, h: 300, art: 'panel', note: '電源・Secure I/O 2・端子台などを納める箱。ドラッグして中に入れる。' });
/* 端子台：n 番の左右がつながっている。となりの番号とは短絡バーでつなぐ */
add('tb', '端子台', 'power', { tb: 12, w: 196, h: 56, art: 'tb', terms: [...Array.from({ length: 12 }, (_, i) => ['a' + (i + 1), i + 1 + ' 左', '灰', '左の列']), ...Array.from({ length: 12 }, (_, i) => ['b' + (i + 1), i + 1 + ' 右', '灰', '右の列'])], note: '線と線をつなぐ中継点（12 極）。同じ番号の左右がつながっている。' });
add('lcu', '電気錠制御盤', 'power', { lcu: true, w: 96, h: 74, art: 'lcu', terms: [['SOL+', '錠＋', '青', '電気錠へ'], ['SOL-', '錠−', '茶', '電気錠へ'], ['DR1', '開閉', '橙', '電気錠へ'], ['DR2', '開閉', '白', '電気錠へ'], ['LK1', '施錠', '赤', '電気錠へ'], ['LK2', '施錠', '黒', '電気錠へ'], ['UN', '解錠入力', '紫', '解錠の指示を受ける'], ['UC', '共通', '黒', '解錠の指示を受ける'], ['FI', '火報入力', '赤', '火報'], ['FC', '共通', '黒', '火報']], note: '錠の種類に合わせて電気の流し方を変える盤。錠用の電源を内蔵。' });
add('fire', '火災報知の接点', 'power', { w: 62, h: 56, art: 'fire', terms: [['1', '接点', '赤', '火報盤の接点'], ['2', '接点', '赤', '火報盤の接点']], note: '火災報知設備から借りる接点。' });
add('hub', 'スイッチングハブ', 'net', { sw: 8, w: 108, h: 40, art: 'hub', note: '8 ポート。電気は送れない。' });
add('poe', 'PoE ハブ', 'net', { sw: 8, pse: 'at', w: 108, h: 40, art: 'hub', vars: [['PoE＋（30 W）', { pse: 'at' }], ['PoE（15.4 W）', { pse: 'af' }]], note: 'LAN ケーブルで端末に電気も送る。' });
add('router', 'ルーター', 'net', { rt: 2, w: 90, h: 44, art: 'router', note: '2 つのネットワーク（町）の間の門。町の中だけなら、ハブで足りる。' });
add('pc', 'サーバー（BioStar X）', 'net', { lan: true, one: true, w: 92, h: 78, art: 'pc', note: 'BioStar X が動く PC。端末の登録・設定・記録をする。' });

/* 電線（SPEC §3.2）。r：導体 1 本の抵抗 Ω/km、d：選べる太さ、p：選べる対数（c なら芯数で表す） */
const WIRE = {
  pw: { n: '電源ケーブル', use: '端末・入出力の電源', d: [16, 18, 20], r: { 16: 13.2, 18: 21, 20: 33.3 }, p: [1], c: true, d0: 18, p0: 1, core: ['赤', '黒'] },
  tp: { n: 'RS-485 用ツイストペア', use: '端末 ⇄ 子機（120 Ω）', d: [24], r: { 24: 84.2 }, p: [1, 2], sh: true, d0: 24, p0: 2 },
  cpev: { n: 'CPEV', use: '電気錠・ボタン・センサー', d: [.65, .9, 1.2], r: { 0.65: 56.8, 0.9: 29.2, 1.2: 16.5 }, p: [1, 2, 3, 5], sh: true, d0: .9, p0: 1 },
  ae: { n: '警報用ケーブル AE', use: '火災報知の接点', d: [.9, 1.2], r: { 0.9: 29.2, 1.2: 16.5 }, p: [1, 2], c: true, d0: .9, p0: 1, core: ['赤', '白', '青', '黒'] }
}, PAIR = ['青', '黄', '緑', '赤', '紫'];
/* 教材ではつながない端子（SPEC §3.1。公式の製品仕様にあるものだけ）：w Wiegand、u USB、f USB（更新用）、t タンパー、x AUX 入力、o 信号の出力、s 監視付き入力 */
Object.entries({ bs3: 'wut', bs3m: 'wut', bew3: 'wft', fsf2: 'wut', fs2: 'wut', bs2a: 'wut', bew2: 'wt', bep2: 'wt', ber2: 't', bln2: 'wt', xs2: 'wut', xp2: 'wt', xpq2: 'wft', xps2: 'wt', xpd2: 'wt', dm20: 'wos', di24: 'wxos', im120: 'xts', om120: 'x', cs40: 'wxos', cs20: 'wxos' }).forEach(([k, v]) => { T[k].more = v; });
const CATS = [['reader', '認証端末'], ['ctrl', '制御盤'], ['unit', '入出力'], ['door', '扉まわり'], ['power', '電源・盤・火報'], ['net', 'ネットワーク'], ['cable', 'ケーブル']];
const CRED = { face: '顔', finger: '指紋', card: 'カード', mobile: 'スマホ', qr: 'QR', pin: 'PIN' };
return { T, COL, WIRE, PAIR, CATS, CRED };
});
