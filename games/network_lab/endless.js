'use strict';
/*
 * 無限モード（SPEC §3.7）：新規構築・機器設定・リプレイス・障害切り分けの問題を、問題番号（シード）から作り続ける。
 * 拠点の部品・判定の道具は scenarios.js の NL._sc を使う。
 */
(function () {
  const { ip2n, n2ip, isLL, netOf } = NL.u;
  const S = NL.S;
  const { site, mk, wire, inv, provider, ROUTER_PRESET, st, linkedTo, synced } = NL._sc;
  // 再現できるように、問題番号（シード）から擬似乱数を作る
  const rng32 = (seed) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const E = (NL.endless = { seed: 0, pick: 'auto', type: 'trouble', faults: [], goalsList: [], track: null });
  E.newSeed = () => 1000 + Math.floor(Math.random() * 9000);
  // 複数拠点（クラウド）と顧客LANとの接続は、専用の種類にせず、各種類の中のステージとして出す（SPEC §3.7）
  const TYPES = { design: '新規構築', config: '機器設定', replace: 'リプレイス', trouble: '障害切り分け' };
  E.TYPES = TYPES;
  try { const p = JSON.parse(localStorage.getItem('netlab.endless') || '{}').pick; if (p === 'auto' || TYPES[p]) E.pick = p; } catch (e) { /* 既定はおまかせ */ }

  const nmd = (n) => S.devs.find((d) => d.name === n);
  const cfgIs = (d, k, v) => !!d && ip2n(String(d.cfg[k] || '').trim()) === ip2n(v);
  const linkOk = (d) => !!d && d.ports.some((p) => p.link && NL.linkUp(p.link));
  const placeId = (d) => { const p = NL.placeOf(d); return p ? p.id : null; };
  const isCam = (d) => d.type === 'camera' || d.type === 'ptz';
  const cams = () => S.devs.filter(isCam);
  const nvrs = () => S.devs.filter((d) => d.type === 'nvr');
  const camOn = (d) => d.up && NL.powerInfo(d).on;
  const peerOf = (d) => { const l = d.ports[0] && d.ports[0].link; return l ? (l.a.dev === d ? l.b.dev : l.a.dev) : null; };
  // ---------- 敷地（SPEC §3.7）：方角だけを大まかに合わせた構成図。距離は縮尺ではなく、場所の見出しに書く ----------
  // オンプレ側を 3×3 に分け、北を上にする。サーバ室（ラック）は中央の列の中段〜下段（機器を 2 列に置けるよう中央の列を広くする）
  const COLS = [{ x: 24, w: 200 }, { x: 236, w: 368 }, { x: 616, w: 200 }];
  const SLOT = (c, r) => ({ x: COLS[c].x, y: 56 + r * 229, w: COLS[c].w, h: 218 });
  const RACK_RECT = { x: 236, y: 285, w: 368, h: 447 };
  const DIR_N = { '0,0': '北西', '1,0': '北', '2,0': '北東', '0,1': '西', '2,1': '東', '0,2': '南西', '2,2': '南東' };
  // d：サーバ室からの距離の候補（m）。out：屋外。office：顧客の事務所（カメラは置かない）
  const LAYOUTS = [
    { id: 'factory', name: '工場', rack: '事務所棟のサーバ室', places: [
      { id: 'gate', n: '正門', s: [0, 2], d: [40, 60, 90], out: true }, { id: 'park', n: '従業員駐車場', s: [2, 2], d: [80, 150, 700], out: true },
      { id: 'line', n: '製造棟の入口', s: [2, 1], d: [35, 60, 120] }, { id: 'yard', n: '資材置き場', s: [0, 0], d: [150, 300, 700], out: true },
      { id: 'panel', n: '制御盤室', s: [1, 0], d: [20, 40] }, { id: 'office', n: '事務所棟 2F（顧客の事務所）', s: [0, 1], d: [15, 30], office: true } ] },
    { id: 'shop', name: '店舗', rack: 'バックヤードのラック', places: [
      { id: 'door', n: '店舗入口', s: [0, 2], d: [30, 50], out: true }, { id: 'floor', n: '売り場', s: [0, 1], d: [20, 40] },
      { id: 'register', n: 'レジ', s: [1, 0], d: [25, 45] }, { id: 'park', n: '駐車場', s: [2, 2], d: [80, 150, 700], out: true },
      { id: 'dock', n: '搬入口', s: [2, 0], d: [30, 60, 110], out: true }, { id: 'office', n: '店長室（顧客の事務所）', s: [2, 1], d: [10, 20], office: true } ] },
    { id: 'warehouse', name: '倉庫', rack: '事務所のラック', places: [
      { id: 'truck', n: 'トラックヤード', s: [0, 2], d: [60, 90, 150], out: true }, { id: 'aisle', n: '倉庫内の通路', s: [1, 0], d: [40, 80] },
      { id: 'back', n: '倉庫の奥', s: [2, 0], d: [90, 150, 300] }, { id: 'fence', n: '外周フェンス', s: [2, 2], d: [150, 300, 700], out: true },
      { id: 'park', n: '駐車場', s: [0, 0], d: [70, 150, 700], out: true }, { id: 'office', n: '倉庫事務所（顧客の事務所）', s: [2, 1], d: [10, 20], office: true } ] },
    { id: 'building', name: 'ビル', rack: '1F の電気室', places: [
      { id: 'lobby', n: '1F エントランス', s: [0, 2], d: [20, 40], out: true }, { id: 'f2', n: '2F 通路', s: [0, 1], d: [25, 45] },
      { id: 'roof', n: '屋上', s: [1, 0], d: [50, 80] }, { id: 'park', n: '平面駐車場', s: [2, 2], d: [80, 150, 700], out: true },
      { id: 'exit', n: '非常口', s: [0, 0], d: [40, 70] }, { id: 'office', n: '3F テナント事務所（顧客の事務所）', s: [2, 0], d: [35, 60], office: true } ] },
  ];
  const lay = () => LAYOUTS.find((l) => l.id === (E.req && E.req.layout)) || LAYOUTS[0];
  const placeN = (id) => (id === 'rack' ? lay().rack : (lay().places.find((p) => p.id === id) || {}).n || id);
  const RACK_N = () => lay().rack;
  const distOf = (req, id) => req.dists[id];
  // 敷地を組む：場所の枠・見出し（サーバ室から 方角へ n m）・距離の表
  // キッティング台（機器設定の問題）：敷地の下に広げる作業場所
  const BENCH = { x: 24, y: 770, w: 812, h: 310 };
  const benchPos = (i) => [BENCH.x + 110 + (i % 4) * 196, BENCH.y + 92 + Math.floor(i / 4) * 120];
  function layoutSite(req, o = {}) {
    const L = lay();
    const pl = [Object.assign({ id: 'rack', name: L.rack + '（機器を置く場所）' }, RACK_RECT)];
    const dists = {};
    L.places.forEach((p) => {
      const d = req.dists[p.id];
      pl.push(Object.assign({ id: p.id, name: p.n, dist: d, dir: DIR_N[p.s.join(',')], from: L.rack }, SLOT(p.s[0], p.s[1])));
      dists['rack|' + p.id] = d;
    });
    // 場所どうしの距離は、サーバ室を経由した長さとして扱う（構成図のため）
    L.places.forEach((a) => L.places.forEach((b) => { if (a.id < b.id) dists[a.id + '|' + b.id] = req.dists[a.id] + req.dists[b.id]; }));
    if (o.bench) { pl.push(Object.assign({ id: 'bench', name: 'キッティング台（設置する前に設定する作業場所）' }, BENCH)); L.places.forEach((p) => { dists['bench|' + p.id] = 2; }); dists['bench|rack'] = 2; NL.canvas = { w: 1280, h: BENCH.y + BENCH.h + 10 }; }
    NL.places = pl.concat([Object.assign({}, NL._sc.PLACES.cloud, o.bench ? { h: BENCH.y + BENCH.h - NL._sc.PLACES.cloud.y } : {})]);
    NL.dists = dists;
    NL.compass = true;
    NL.zoneLabel = `${L.name}の敷地（拠点LAN・プライベートアドレス）`;
  }
  // ラックの中の置き場所（2 列 × 4 段）と、場所の中の置き場所（c：中央／top・bot：2 台を上下に）
  const rk = (i) => [RACK_RECT.x + 92 + (i % 2) * 184, RACK_RECT.y + 70 + Math.floor(i / 2) * 106];
  const inPlace = (id, at) => { const p = NL.places.find((x) => x.id === id); return [p.x + p.w / 2, p.y + (at === 'top' ? 68 : at === 'bot' ? 158 : 105)]; };
  E.geom = { rk, inPlace };
  // カメラの種類（インベントリの品目）。USE は要件書に書く「使い方」（SPEC §3.10）
  const KINDS = ['camera', 'dome', 'bullet', 'fisheye', 'ptz'];
  const KIND_N = { camera: '固定カメラ（ボックス型）', dome: 'ドームカメラ', bullet: 'バレットカメラ', fisheye: '全方位カメラ', ptz: 'PTZ カメラ', acam: 'アナログカメラ', camll: 'リンクローカルで動くカメラ' };
  const USE = { camera: '屋内の壁に付けて、決まった方向を撮る（目立たせて抑止にも）', dome: '天井に、目立たないように付けたい', bullet: '屋外で、夜も撮りたい', fisheye: '1 台で全体を見渡したい', ptz: '動く人や車を追って、ズームして見たい' };

  // ---------- 要件（お客様の要望）をつくる ----------
  // カメラの平均ビットレート（常時録画時）は説明用の例（SPEC §1.1）
  const BR = Object.fromEntries(KINDS.map((k) => [k, NL.ITEMS[k].br]).concat([['acam', NL.ITEMS.encoder.br], ['camll', NL.ITEMS.camll.br]]));
  const NVRS = ['nvr4', 'nvr8', 'nvr8l', 'nvr16'];
  const tbNeed = (mbps, days) => (mbps * 1e6 / 8) * 86400 * days / 1e12;
  const fmtTB = (x) => (Math.ceil(x * 100) / 100).toFixed(2);
  function nvrFor(chNeed, tb) { return NVRS.find((k) => NL.ITEMS[k].ch >= chNeed && NL.ITEMS[k].tb >= tb); }
  function genReq(R, o = {}) {
    const pick = (a) => a[Math.floor(R() * a.length)];
    const L = o.layout ? LAYOUTS.find((x) => x.id === o.layout) : pick(LAYOUTS);
    // 距離：場所ごとに候補から選ぶ（o.maxDist があればそれ以下だけ）
    const dists = {};
    L.places.forEach((p) => { const c = o.maxDist ? p.d.filter((x) => x <= o.maxDist) : p.d; dists[p.id] = c.length ? pick(c) : Math.min(...p.d); });
    // カメラを置く場所を 2〜3 か所。光が要る（100 m を超える）場所は 2 か所まで（PoE スイッチの SFP スロットが 2 つ）
    let cand = L.places.filter((p) => !p.office && (!o.maxDist || dists[p.id] <= o.maxDist));
    for (let i = cand.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [cand[i], cand[j]] = [cand[j], cand[i]]; }
    // 1 か所に 1 台。2〜4 か所
    const want = Math.min(o.maxCams || 4, 2 + Math.floor(R() * 3));
    const chosen = [];
    for (const p of cand) { if (chosen.length >= want) break; if (dists[p.id] > 100 && chosen.filter((q) => dists[q.id] > 100).length >= 2) continue; chosen.push(p); }
    const list = chosen.map((p) => ({ place: p.id, kind: 'camera' }));
    // 場所に合う形を選ぶ：屋外はバレットか PTZ、屋内はドーム・全方位・固定。o.afOnly（インジェクタの旧構成）は 802.3af の形だけ
    list.forEach((c) => {
      const out = L.places.find((p) => p.id === c.place).out;
      let k = out ? (R() < 0.6 ? 'bullet' : 'ptz') : ['dome', 'dome', 'fisheye', 'camera'][Math.floor(R() * 4)];
      if (o.noPtz && k === 'ptz') k = 'bullet';
      if (o.afOnly && NL.ITEMS[k].pd !== 'af') k = 'camera';
      c.kind = k;
    });
    // 新規構築の一部：既設のアナログカメラを 1 台、エンコーダで新しい録画機につなぐ
    if (o.legacy && R() < 0.35) {
      const pw = R() < 0.5 ? 'dc' : 'poc'; // 既設の給電方式：DC 別配線（100 m まで）か同軸給電 PoC（300 m まで）。どちらも架空の仕様
      const lp = L.places.find((p) => !p.office && !list.some((c) => c.place === p.id) && dists[p.id] <= (pw === 'dc' ? 100 : NL.POC_MAX));
      if (lp) list.push({ place: lp.id, kind: 'acam', legacy: true, pw });
    }
    const days = o.days || pick([7, 14, 30]);
    const grow = o.grow != null ? o.grow : R() < 0.4 ? 2 : 0;
    const base = pick([11, 21, 101]);
    const http = R() < 0.5;
    // アドレスの割り当て（固定 IP／DHCP）と、時刻の合わせ方（SNTP サーバ／管理PC）。リプレイス・切り分けは固定 IP＋SNTP
    const addr = o.addr || (R() < 0.4 ? 'dhcp' : 'static');
    const time = o.time || (R() < 0.35 ? 'pc' : 'sntp');
    const tzWrong = R() < 0.7;
    const req = { layout: L.id, dists, list, days, grow, base, http, addr, time, tzWrong };
    req.ipList = list.filter((c) => !c.legacy);
    calcReq(req);
    return req;
  }
  function calcReq(req) {
    req.mbps = req.list.reduce((a, c) => a + BR[c.kind], 0) + req.grow * BR.camera;
    req.tb = tbNeed(req.mbps, req.days);
    req.ch = req.list.length + req.grow;
    req.nvr = nvrFor(req.ch, req.tb);
  }
  const camIp = (req, i) => `192.168.10.${req.base + i}`;
  const encIp = (req) => `192.168.10.${req.base + 15}`; // アナログカメラ用エンコーダ（カメラの範囲の後ろ）
  const poleMedia = (d) => (d <= 100 ? 'utp' : d <= 550 ? 'mmf' : 'smf');
  function reqRows(req) {
    const rows = [['敷地', `${lay().name}（機器はサーバ室＝${RACK_N()}にまとめる）`]];
    [...new Set(req.list.map((c) => c.place))].forEach((p) => {
      const L = req.list.filter((c) => c.place === p); const pp = NL.places && NL.places.find((x) => x.id === p);
      const what = L.map((c) => (c.legacy ? `既設のアナログカメラ（同軸ケーブルで映像を送る古い方式。電源は${c.pw === 'dc' ? ' DC 電源ユニットから別配線で、いまもつながっている' : '同軸ケーブル 1 本で受け取る PoC 方式（いまは電源なし）'}）を、新しい録画機でも録画したい` : req.showKind ? `${KIND_N[c.kind]} 1 台` : `${USE[c.kind]}（1 台）`)).join('・');
      rows.push([`${placeN(p)}（${RACK_N()}から${pp && pp.dir ? pp.dir + 'へ ' : ''}${req.dists[p]} m）`, what]);
    });
    rows.push(['録画', `全カメラを常時録画し、${req.days} 日間保存する`]);
    if (req.grow) rows.push(['増設の予定', `来年、固定カメラを ${req.grow} 台増やす。録画機はその分（台数・容量）も見込んでおく`]);
    rows.push(['予算', '録画機は、条件を満たす中でいちばん安い機種にする']);
    if (req.addr === 'dhcp') rows.push(['アドレス', 'カメラのアドレスは、拠点ルータの DHCP サーバで自動で割り当てる（録画機は固定 IP）' + (req.time === 'sntp' ? '。SNTP サーバの IP も DHCP で配る' : '')]);
    rows.push(['時刻', req.time === 'pc' ? 'この拠点には SNTP サーバがない。全カメラと録画機の時刻を、管理PC（192.168.10.50）の時刻に合わせる。管理PCは日本時間（UTC+09:00）にしておく' : '全カメラと録画機の時刻を、拠点の SNTP サーバ（192.168.10.5）に合わせる']);
    if (req.http) rows.push(['セキュリティ', 'カメラの設定画面は HTTPS（TCP 443）だけを使う。HTTP（TCP 80）は CLOSED にする']);
    return rows;
  }
  const planRows = (req) => [
    req.addr === 'dhcp' ? ['カメラ', 'DHCP で自動割り当て（拠点ルータ 192.168.10.1 の DHCP サーバ。ホスト番号 100〜199）'] : ['カメラ', `${camIp(req, 0)} から順に（どのカメラに何番を割り当ててもよい）・固定 IP`],
    ['録画機', '192.168.10.200（固定 IP）'], ...(req.list.some((c) => c.legacy) ? [['エンコーダ（アナログカメラ用）', `${encIp(req)}（固定 IP）`]] : []), ['マスク', '255.255.255.0（/24）'], ['ゲートウェイ', '192.168.10.1（拠点ルータ）'],
    req.time === 'pc' ? ['管理PC', '192.168.10.50（固定 IP・設置済み）'] : ['SNTP サーバ', '192.168.10.5（設置済み）'],
  ];
  const calcDoc = (req) => ({ t: '録画容量の計算', head: ['項目', '式・値'], rows: [
    ['この問題のカメラ', req.hideKinds ? `${req.list.length} 台（形ごとのビットレートはインベントリの「📖 カタログ」や、インベントリの ⓘ で確かめる${req.list.some((c) => c.legacy) ? '。既設のアナログカメラはエンコーダのビットレート' : ''}）` : req.list.map((c) => `${KIND_N[c.kind]} ${BR[c.kind]} Mbps`).join('、') + (req.grow ? `、増設予定の固定カメラ ${req.grow} 台 × ${BR.camera} Mbps` : '')],['1 秒あたりのバイト数', 'ビットレート（bit/s）÷ 8'], ['必要な容量', '（全カメラのビットレートの合計 ÷ 8）× 86,400 秒 × 保存日数'], ['単位', '1 Mbps ＝ 1,000,000 bit/s ／ 1 TB ＝ 1,000,000,000,000 バイト（HDD の表記）']], note: 'ビットレートは画質・フレームレート・映りの動きで変わります。ここでは平均値の例で計算します。カメラの仕様は、インベントリのカードの ⓘ でも見られます。' });
  function nvrAnswer(req) {
    const it = NL.ITEMS[req.nvr];
    return `合計 ${req.mbps} Mbps（${req.list.map((c) => BR[c.kind]).join('＋')}${req.grow ? `＋増設 ${req.grow}×${BR.camera}` : ''}）÷ 8 × 86,400 × ${req.days} 日 ＝ 約 ${fmtTB(req.tb)} TB、台数は ${req.ch} 台。両方を満たすいちばん安い機種は ${it.short}（${it.ch} 台・${it.tb} TB）です。`;
  }
  // 場所ごとの距離から、ケーブルと機器の選び方を説明する
  function distAnswer(req) {
    const ptz = req.list.some((c) => NL.ITEMS[c.kind] && NL.ITEMS[c.kind].pd === 'at');
    const L = [...new Set(req.list.map((c) => c.place))].map((p) => {
      const d = req.dists[p], m = poleMedia(d);
      if (req.list.some((c) => c.place === p && c.legacy)) return `${placeN(p)}（${d} m）の既設アナログカメラは、同軸ケーブル（架空の HD-A 方式で 500 m まで）で ${RACK_N()} のビデオエンコーダへ。`;
      if (m === 'utp') return `${placeN(p)}（${d} m）は LAN ケーブル（100 m まで）で PoE スイッチから直接。`;
      if (m === 'mmf') return `${placeN(p)}（${d} m）は LAN では届かないので、PoE スイッチの SFP スロットに SFP-SX、現地にメディアコンバータ（SFP-SX）を付け、マルチモード光ファイバー（550 m まで）で。`;
      return `${placeN(p)}（${d} m）はマルチモード光（550 m）でも届かないので、SFP-LX とシングルモード光ファイバー（5 km まで）、現地にメディアコンバータ（SFP-LX）で。`;
    });
    if (ptz) L.push('PTZ カメラ・バレットカメラは 802.3at（PoE+）が必要なので、インジェクタ（802.3af）ではなく、PoE スイッチかメディアコンバータの LAN ポート（802.3at）から給電します。');
    return L.join(' ');
  }

  // 事務所ラックに最初から置いておく機器（SNTP サーバ／管理PC、DHCP のときは拠点ルータ）。sw を渡すとつなぐ
  function preDevs(req, sw) {
    if (req.time === 'pc') { const pc = mk('laptop', ...rk(2), { name: '管理PC', cfg: { mode: 'static', ip: '192.168.10.50', mask: '255.255.255.0', gw: '192.168.10.1', sntp: '', tz: req.tzWrong ? 0 : 9 } }); if (sw) wire(pc, sw); }
    else { const ntp = mk('sntp', ...rk(2), { name: 'SNTPサーバ', stratum: 1, refId: 'GPS', cfg: st('192.168.10.5', '192.168.10.1') }); if (sw) wire(ntp, sw); }
    if (req.addr === 'dhcp') { const rt = mk('router', ...rk(3), ROUTER_PRESET({ dhcp: { on: false, ntp: '' } })); if (sw) wire(rt, sw); }
  }
  // ---------- 拠点を組む（機器設定・リプレイスの開始状態）----------
  const camName = (c, i, req) => { const same = req.list.filter((x) => x.place === c.place); const k = same.indexOf(c); return `${c.kind === 'ptz' ? 'PTZカメラ' : c.kind === 'acam' ? 'アナログカメラ' : 'カメラ'}（${placeN(c.place)}${same.length > 1 ? k + 1 : ''}）`; };
  // o.cfg：true＝アドレス計画どおりに設定済み／false＝工場出荷時（DHCP）。o.oldSwitch：L2 スイッチ＋インジェクタの旧構成
  // o.bench：カメラと録画機をキッティング台に置き、つながない（遠い場所のメディアコンバータと光は敷設済み）
  function buildSite(req, o = {}) {
    layoutSite(req, o);
    const sw = o.oldSwitch ? mk('switch', ...rk(0), { name: 'L2スイッチ（旧）' }) : mk('poesw', ...rk(0), { name: 'PoEスイッチ1' });
    preDevs(req, sw);
    const ntp = nmd('SNTPサーバ');
    const nvrItem = o.nvrItem || req.nvr;
    const nvr = mk(nvrItem, ...(o.bench ? benchPos(req.list.length) : rk(1)), { name: o.nvrName || '録画機', cfg: o.cfg ? st('192.168.10.200', '192.168.10.1', { sntp: '192.168.10.5', cams: req.list.map((c, i) => camIp(req, i)).join('\n') }) : { mode: 'dhcp', mask: '255.255.255.0', sntp: '' } });
    if (!o.bench) wire(nvr, sw);
    const used = {};
    const out = { sw, ntp, nvr, cams: [] };
    let sfp = 8, nmc = 0, ninj = 0;
    req.list.forEach((c, i) => {
      const far = !o.oldSwitch && poleMedia(req.dists[c.place]) !== 'utp';
      const [x, y] = o.bench ? benchPos(i) : inPlace(c.place, far ? 'bot' : 'c');
      const cfg = o.cfg ? st(camIp(req, i), '192.168.10.1', { sntp: '192.168.10.5' }) : { mode: 'dhcp', mask: '255.255.255.0', sntp: '' };
      const d = mk(c.kind, x, y, { name: camName(c, i, req), cfg, clock: o.cfg ? undefined : '1970' });
      if (o.cfg) d.clockOff = 0, d.synced = false;
      out.cams.push(d);
      if (o.oldSwitch) {
        const inj = mk('injector', ...rk(3 + ninj++), { name: `インジェクタ${i + 1}` });
        wire(sw, inj, 'utp', true, null, 0); wire(inj, d, 'utp', true, 1, 0);
      } else if (far) {
        const md = poleMedia(req.dists[c.place]), mod = md === 'mmf' ? 'sx' : 'lx';
        const mc = mk('mc', ...inPlace(c.place, 'top'), { name: `メディアコンバータ${++nmc}` });
        sw.ports[sfp].sfp = mod; mc.ports[0].sfp = mod;
        wire(sw, mc, md, true, sfp++, 0); if (!o.bench) wire(mc, d);
      } else if (!o.bench) wire(sw, d);
    });
    return out;
  }

  // ---------- 判定の部品 ----------
  // 要件の場所ごとに、種類と台数のカメラが置かれ、電源が入ってリンクアップしているか
  function placedOk(req, p) {
    const need = req.list.filter((c) => c.place === p);
    const here = cams().filter((d) => placeId(d) === p && camOn(d));
    return here.length >= need.length && KINDS.every((k) => here.filter((d) => d.item === k).length >= need.filter((c) => c.kind === k).length);
  }
  const inPlan = (req, d) => { const n = d.ip, lo = ip2n(camIp(req, 0)); return d.src === 'static' && n >= lo && n < lo + 20; };
  const inDhcp = (d) => d.src === 'dhcp' && d.ip >= ip2n('192.168.10.100') && d.ip <= ip2n('192.168.10.199');
  function addrOk(req) {
    const C = cams(); if (!C.length) return false;
    if (req.addr === 'dhcp') return C.every((d) => inDhcp(d) && d.prefix === 24);
    const ips = C.map((d) => d.ip);
    return C.every((d) => inPlan(req, d) && d.prefix === 24 && cfgIs(d, 'gw', '192.168.10.1')) && new Set(ips).size === ips.length;
  }
  const encFeeds = () => S.devs.filter((d) => d.type === 'encoder' && NL.powerInfo(d).on && d.ports.some((p, i) => p.kind === 'bnc' && NL.analogFeed(d, i)));
  const recAllOk = (nv) => { const C = cams(); return !!nv && C.length > 0 && C.every((c) => c.ip && nv.recOk(n2ip(c.ip))); };
  const allSynced = () => { const L = cams().concat(nvrs()); return L.length > 0 && L.every((d) => synced(d)); };
  const httpClosed = () => cams().every((d) => d.svc['tcp/80'] === 'closed');
  const HINT_TIME = ['時刻は各機器の「SNTP サーバ」の設定で合わせます。', '見る場所：カメラと録画機の設定欄の「SNTPサーバ」と、「設定」（SNTP）を押した結果。', '全カメラと録画機の SNTP サーバを 192.168.10.5 にして「設定を適用」→「設定」。'];
  function addrHints(req) { return ['アドレス計画の表に、カメラと録画機の IP アドレス・マスク・ゲートウェイが決まっています。', '見る場所：各機器の「IPアドレス設定」。固定IP（Static）を選んで入力します。', `カメラは ${camIp(req, 0)}、${camIp(req, 1)}… と 1 台ずつ違う番号に、録画機は 192.168.10.200 に。マスクは 255.255.255.0、ゲートウェイは 192.168.10.1 にして「設定を適用」を押します。`]; }
  function recHints(req) { return ['録画機は、登録したカメラの IP アドレスへ RTSP（TCP 554）で接続して映像を受け取ります。', '見る場所：録画機の「録画（カメラの登録）」。カメラの IP を 1 行に 1 台ずつ書いて「登録を保存」。', `カメラの IP（${req.list.map((c, i) => camIp(req, i)).join('、')} など、実際に設定したもの）を全部登録し、「今すぐ接続を確認」ですべて「録画中」になれば完了です。`]; }

  const rtr = () => S.devs.find((d) => d.type === 'router');
  const mpc = () => nmd('管理PC');
  // アドレスの目標（固定 IP／DHCP）
  function addrGoal(req, nvrOk) {
    if (req.addr === 'dhcp') return { t: 'アドレスを計画どおりに割り当てる', subs: [
      ['拠点ルータの DHCP サーバが有効で、LAN（スイッチ）につながっている', () => !!rtr() && rtr().dhcp.on && rtr().portUp(0)],
      ['全カメラが DHCP で 192.168.10.100〜199 のアドレスを受け取っている', () => addrOk(req)],
      ['録画機が 192.168.10.200（固定 IP）', nvrOk],
    ], hints: ['カメラは DHCP（自動）にしておき、ルータの DHCP サーバから受け取らせます。録画機は登録先として変わらない固定 IP にします。', '見る場所：拠点ルータの「DHCP サーバ（LAN 側）」と、各カメラの「IPアドレス設定」（自動（DHCP）になっているか）。', '拠点ルータを PoE スイッチにつなぎ、「DHCP サーバ機能を有効にする」にチェック。カメラは自動（DHCP）のまま（取れないときは「DHCP を今すぐ再取得」）。録画機は固定IP 192.168.10.200・マスク 255.255.255.0・GW 192.168.10.1。'] };
    return { t: 'アドレス計画どおりに設定する', subs: [['全カメラが計画の範囲の固定 IP（重複なし・/24・GW 192.168.10.1）', () => addrOk(req)], ['録画機が 192.168.10.200（固定 IP）', nvrOk]], hints: addrHints(req) };
  }
  // 時刻の目標（SNTP サーバ／管理PC）
  function timeGoal(req) {
    if (req.time === 'pc') return { t: '全カメラと録画機の時刻を、管理PCに合わせる', subs: [
      ['管理PCのタイムゾーンが日本時間（UTC+09:00）', () => !!mpc() && mpc().cfg.tz === 9],
      ['全カメラと録画機の時刻が合っている（ずれ 1 秒以内）', () => allSynced()],
    ], hints: ['SNTP サーバがないので、各機器の設定画面から管理PCの時刻を書き込みます。管理PCの画面の時刻が正しいかを先に確かめます。', '見る場所：管理PCの「タイムゾーン」と画面の時刻。カメラ・録画機の「時刻の合わせ方」。', `管理PCのタイムゾーンを (UTC+09:00) にします${req.tzWrong ? '（最初は (UTC+00:00) になっていて、9 時間ずれています）' : ''}。次に各カメラと録画機で「時刻の合わせ方」を「管理PCの時刻に合わせる」にし、管理PCの IP 192.168.10.50 を入れて「管理PCの時刻に合わせる」を押します。`] };
    const subs = [['全カメラと録画機が同期済', () => allSynced()]];
    if (req.addr === 'dhcp') subs.unshift(['拠点ルータの DHCP で、SNTP サーバ 192.168.10.5 を配っている', () => !!rtr() && ip2n(String(rtr().dhcp.ntp || '').trim()) === ip2n('192.168.10.5')]);
    return { t: '全カメラと録画機の時刻を合わせる', subs, hints: req.addr === 'dhcp' ? ['DHCP で受け取る機器には、SNTP サーバの IP も DHCP で配れます（オプション 42）。', '見る場所：拠点ルータの DHCP サーバの「NTPサーバ（オプション42）」。録画機（固定 IP）は自分で設定します。', '拠点ルータの「NTPサーバ（オプション42）」を 192.168.10.5 に。カメラは「DHCP を今すぐ再取得」で受け取り直します。録画機は SNTP サーバを 192.168.10.5 にして「設定を適用」。'] : HINT_TIME };
  }
  const recHintsFor = (req) => (req.addr === 'dhcp' ? ['録画機は、登録したカメラの IP アドレスへ RTSP（TCP 554）で接続します。DHCP のカメラは、受け取ったアドレスを確かめてから登録します。', '見る場所：各カメラの「状態」に出ているアドレス（DHCP で受け取ったもの）と、録画機の「録画（カメラの登録）」。', 'カメラが受け取ったアドレス（192.168.10.100 から順に割り当てられます）を録画機に 1 行ずつ登録し、「今すぐ接続を確認」ですべて「録画中」にします。実際の現場では、DHCP の予約（MAC アドレスごとに同じ IP を割り当てる）を使って、アドレスが変わらないようにすることが多いです。'] : recHints(req));

  // ---------- 新規構築（設計・配線・機器選定・設定）----------
  // stage：'custnet' のとき、顧客の事務所の監視用PC から録画機を見られるようにするところまで作る
  function buildDesign(sc, R, stage) {
    const req = genReq(R, stage === 'custnet' ? { legacy: true, addr: 'static', time: 'sntp' } : { legacy: true }); E.req = req; req.hideKinds = true;
    E.variant = stage || 'single';
    layoutSite(req);
    preDevs(req, null);
    const leg = req.list.find((c) => c.legacy);
    if (leg) {
      const a = mk(leg.pw === 'dc' ? 'acam' : 'acamp', ...inPlace(leg.place, 'c'), { name: `アナログカメラ（${placeN(leg.place)}・既設）` });
      if (leg.pw === 'dc') { const psu = mk('psu', ...rk(5), { name: 'DC電源ユニット（既設）' }); wire(psu, a, 'dcw', true, 0, 1); }
    }
    // カメラは、使う形の台数＋どの形も 1 台ずつ多めに（形を選ぶ問題にする）
    inv(KINDS.map((k) => ({ item: k, n: req.ipList.filter((c) => c.kind === k).length + 1 })).concat(req.list.some((c) => c.legacy) ? [{ item: 'encoder', n: 1 }, { item: 'encoderp', n: 1 }, { item: 'coax', n: 1 }, { item: 'dvr4', n: 1 }] : []).concat([
      { item: 'nvr4', n: 1 }, { item: 'nvr8', n: 1 }, { item: 'nvr8l', n: 1 }, { item: 'nvr16', n: 1 },
      { item: 'switch', n: 1 }, { item: 'poesw', n: 1 }, { item: 'injector', n: 2 }, { item: 'mc', n: 2 },
      { item: 'sfp-sx', n: 4 }, { item: 'sfp-lx', n: 4 }, { item: 'utp', n: req.list.length + 4 }, { item: 'mmf', n: 2 }, { item: 'smf', n: 2 },
    ]));
    sc.situation = `お客様の拠点に、防犯カメラと[[nvr|録画機]]を新しく入れます。要件書（手元の資料）を満たすように、機器を選んで設置・配線し、設定までを仕上げます。${RACK_N()}には ${[req.time === 'sntp' ? 'SNTP サーバ' : '管理PC', req.addr === 'dhcp' ? '拠点ルータ' : ''].filter(Boolean).join('と')}が設置済みです（まだどこにもつないでいません）。`;
    sc.conditions = [`場所の見出しの「方角・距離」は、${RACK_N()}から見た方角と、ケーブルを引く長さです（図は縮尺どおりではありません）。`, '機器はインベントリから選んで使います。使わない機器があってもかまいません。', `録画機・スイッチは ${RACK_N()} に置きます。`, '距離と給電（PoE の規格）に注意して、ケーブルと機器を選びます。'];
    sc.docs = [{ t: '要件書（お客様の要望）', head: ['項目', '内容'], rows: reqRows(req) }, { t: 'アドレス計画', head: ['機器', '設定'], rows: planRows(req) }, calcDoc(req)];
    const places = [...new Set(req.list.map((c) => c.place))];
    const G = [
      { t: 'カメラを要件どおりに選んで設置し、電源を入れる', subs: places.filter((p) => !req.list.some((c) => c.place === p && c.legacy)).map((p) => { const c = req.list.find((x) => x.place === p); return [`${placeN(p)}に、要件（${USE[c.kind]}）に合う形のカメラがあり、電源が入ってリンクアップしている`, () => placedOk(Object.assign({}, req, { list: req.ipList }), p)]; }), hints: ['カメラの形は使い方で選びます。設置場所（屋内・屋外）、夜も撮るか、1 台で広く見るか、動くものを追うか。PoE の規格と、距離ごとに使えるケーブルも確かめます。', `見る場所：インベントリの「📖 カタログ」（形ごとの使い方・PoE・ビットレート）、インベントリの ⓘ、場所の見出しの「${RACK_N()}から … m」。`, '形：' + req.ipList.map((c) => `${placeN(c.place)}は${KIND_N[c.kind]}`).join('、') + '。' + distAnswer(req) + ` スイッチ・録画機は ${RACK_N()} に置きます。`] },
      { t: '[[nvr|録画機]]を選び、全カメラを録画する', subs: [
        [`要件（台数・保存日数・予算）に合う録画機が ${RACK_N()} にある`, () => nvrs().some((d) => d.item === req.nvr && placeId(d) === 'rack')],
        ['録画機が全カメラに接続して録画できている（[[rtsp|RTSP]]）', () => recAllOk(nvrs().find((d) => d.item === req.nvr))],
      ], hints: ['録画機は「何台まで録画できるか」と「HDD の容量」で選びます。増設の予定も見込みます。', '見る場所：要件書の台数・保存日数、インベントリの「📖 カタログ」のビットレート、録画容量の計算式。', nvrAnswer(req) + ` 録画機を ${RACK_N()} に置いて PoE スイッチにつなぎ、IP を 192.168.10.200 にして全カメラを登録します。`] },
      addrGoal(req, () => nvrs().some((d) => d.item === req.nvr && d.src === 'static' && d.ip === ip2n('192.168.10.200'))),
      timeGoal(req),
    ];
    if (leg) G.splice(2, 0, { t: '既設のアナログカメラも、新しい録画機で録画する', subs: [
      ['アナログカメラが同軸ケーブルでビデオエンコーダにつながり、エンコーダに電源が入っている', () => encFeeds().length > 0],
      [`エンコーダが ${encIp(req)}（固定 IP）`, () => S.devs.some((d) => d.type === 'encoder' && d.src === 'static' && d.ip === ip2n(encIp(req)))],
      ['録画機がエンコーダの映像を録画できている（RTSP）', () => { const nv = nvrs().find((d) => d.item === req.nvr); return !!nv && nv.recOk(encIp(req)); }],
    ], hints: ['アナログカメラは IP アドレスを持ちません。新しい録画機（NVR）で録画するには、映像を IP に変える機器が要ります。カメラの電源の取り方（別配線か同軸給電か）も確かめます。', '見る場所：インベントリの「📖 カタログ」（録画・アナログ）の「ビデオエンコーダ」「PoC 給電対応」と、同軸ケーブルの最大距離。アナログカメラの「電源」。DVR はアナログ専用の録画機です。', `${leg.pw === 'dc' ? 'ビデオエンコーダ（どちらの型でもよい。電源は既設の DC 電源ユニットから来ている）' : 'カメラは同軸で電源を受け取る PoC 方式なので、ビデオエンコーダ PoC 給電対応（PoE+ が必要）'}を ${RACK_N()} に置いて PoE スイッチにつなぎ、アナログカメラと同軸ケーブルでつなぎます。エンコーダを ${encIp(req)}（GW 192.168.10.1）にし、録画機にこの IP を登録します。`] });
    if (req.http) G.push({ t: 'セキュリティ要件', subs: [['全カメラの HTTP（TCP 80）が CLOSED', () => cams().length > 0 && httpClosed()]], hints: ['使わない待ち受けポートは閉じておきます。', '見る場所：カメラの「ポート番号（待ち受け状態）」。', '各カメラの HTTP（TCP 80）を CLOSED にします。HTTPS（TCP 443）と RTSP（TCP 554）は OPEN のままにします。'] });
    if (stage === 'custnet') addCustomer(sc, req, G);
    E.goalsList = G;
  }

  // ---------- 新規構築：複数フロアのビル（SPEC §3.10）----------
  // 各階に PoE スイッチ（フロアスイッチ）、1F 電気室のラックにコアスイッチと録画機。100 m を超える階は光ファイバーで幹線を引く
  const FLOOR_RACK = { x: 616, y: 56, w: 220, h: 676 };
  const frk = (i) => [FLOOR_RACK.x + FLOOR_RACK.w / 2, FLOOR_RACK.y + 110 + i * 130];
  function buildFloors(sc, R) {
    const pick = (a) => a[Math.floor(R() * a.length)];
    const FL = [
      { id: 'f1', n: '1F', d: pick([10, 20, 30]) },
      { id: 'f2', n: '2F', d: pick([40, 60, 80, 120, 150]) },
      { id: 'f3', n: '3F', d: R() < 0.7 ? pick([130, 180, 250]) : pick([70, 90]) },
    ];
    let ip = 11, fish = false;
    FL.forEach((f) => {
      const n = 2 + Math.floor(R() * 2);
      f.cams = [];
      for (let j = 0; j < n; j++) { let k = pick(['dome', 'dome', 'camera', 'fisheye']); if (k === 'fisheye') { if (fish) k = 'dome'; fish = true; } f.cams.push({ kind: k, ip: '192.168.10.' + ip++ }); }
      f.fiber = f.d > 100;
    });
    const all = FL.flatMap((f) => f.cams);
    let days = pick([7, 14, 30]), mbps = all.reduce((a, c) => a + BR[c.kind], 0);
    while (!nvrFor(all.length, tbNeed(mbps, days)) && days > 7) days = days === 30 ? 14 : 7;
    const nvr = nvrFor(all.length, tbNeed(mbps, days));
    E.req = { layout: null, list: [], ipList: all, floors: FL, days, nvr };
    E.variant = 'floors';
    NL.places = FL.map((f, i) => ({ id: f.id, name: `${f.n} フロア`, x: 24, y: 56 + (2 - i) * 229, w: 580, h: 218, dist: f.d, dir: '1F 電気室から' }))
      .concat([Object.assign({ id: 'rack', name: '1F 電気室（ラック）' }, FLOOR_RACK), Object.assign({}, NL._sc.PLACES.cloud)]);
    const dists = {};
    FL.forEach((f, i) => { dists['rack|' + f.id] = f.d; FL.forEach((g, j) => { if (i < j) dists[f.id + '|' + g.id] = f.d + g.d; }); });
    NL.dists = dists; NL.compass = false;
    NL.zoneLabel = '3 階建てのビル（拠点LAN・プライベートアドレス）';
    const cnt = (f) => Object.entries(f.cams.reduce((a, c) => (a[c.kind] = (a[c.kind] || 0) + 1, a), {})).map(([k, n]) => `${KIND_N[k]} ×${n}`).join('、');
    const kinds = [...new Set(all.map((c) => c.kind))];
    const nFiber = FL.filter((f) => f.fiber).length;
    inv(kinds.map((k) => ({ item: k, n: all.filter((c) => c.kind === k).length })).concat([
      { item: 'nvr4', n: 1 }, { item: 'nvr8', n: 1 }, { item: 'nvr8l', n: 1 }, { item: 'nvr16', n: 1 },
      { item: 'coresw', n: 1 }, { item: 'switch', n: 1 }, { item: 'poesw', n: 3 },
      { item: 'sfp-sx', n: 4 }, { item: 'sfp-lx', n: 4 }, { item: 'mmf', n: 2 }, { item: 'smf', n: 2 }, { item: 'utp', n: all.length + 5 },
    ]));
    sc.situation = `3 階建てのビルに、防犯カメラと[[nvr|録画機]]を新しく入れます。各階にフロアスイッチ（PoE スイッチ）を置いてカメラをつなぎ、1F 電気室のラックのコアスイッチへ幹線を引いてまとめます。録画機もラックに置きます。`;
    sc.conditions = ['フロアの見出しの距離は、1F 電気室のラックからその階のフロアスイッチまで、幹線ケーブルを引く長さです（図は縮尺どおりではありません）。', 'カメラは、同じ階のフロアスイッチにつなぎます（PoE で給電）。LAN ケーブル（UTP）は 100 m までです。', '機器はインベントリから選んで使います。使わない機器が残ってもかまいません。'];
    const plan = [['録画機', '192.168.10.200/24（固定）']].concat(FL.map((f) => [`${f.n} のカメラ`, `${f.cams[0].ip} 〜 ${f.cams[f.cams.length - 1].ip}（固定・/24）`]));
    sc.docs = [
      { t: '要件書（お客様の要望）', head: ['フロア', 'カメラ', '電気室からの距離'], rows: FL.map((f) => [f.n, cnt(f), `${f.d} m`]).concat([['録画', `全 ${all.length} 台を常時録画・${days} 日分保存`, '']]) },
      { t: 'アドレス計画', head: ['機器', '設定'], rows: plan.concat([['ゲートウェイ・時刻', 'なし（このネットワークの中だけで録画する）']]) },
      { t: '幹線の選び方', head: ['距離', 'ケーブル', '両端に要るもの'], rows: [['100 m まで', 'LAN ケーブル（UTP）', 'RJ45 ポート'], ['550 m まで', 'マルチモード光ファイバー', 'SFP スロットに 1000BASE-SX モジュール（両端とも同じ種類）'], ['5 km まで', 'シングルモード光ファイバー', 'SFP スロットに 1000BASE-LX モジュール']] },
      calcDoc({ ipList: all, list: all, days, hideKinds: true }),
    ];
    const fsw = (f) => S.devs.find((d) => d.item === 'poesw' && placeId(d) === f.id);
    const core = () => S.devs.find((d) => d.item === 'coresw' && placeId(d) === 'rack');
    const between = (a, b) => !!a && !!b && S.links.find((l) => (l.a.dev === a && l.b.dev === b) || (l.a.dev === b && l.b.dev === a));
    const cabTxt = (f) => (f.fiber ? '光ファイバー（SFP）' : 'LAN ケーブル');
    E.goalsList = [
      { t: '各階にフロアスイッチを置き、カメラをつなぐ', subs: FL.map((f) => [`${f.n}：PoE スイッチがあり、カメラ ${f.cams.length} 台（${cnt(f)}）がそのスイッチにつながって電源が入っている`, () => {
        const sw = fsw(f); if (!sw) return false;
        const C = cams().filter((c) => placeId(c) === f.id);
        return C.length >= f.cams.length && C.every((c) => camOn(c) && peerOf(c) === sw) && kinds.every((k) => C.filter((c) => c.item === k).length >= f.cams.filter((x) => x.kind === k).length);
      }]), hints: ['カメラから 1F まで、各階のカメラを 1 本ずつ引くと長くなります。各階にフロアスイッチを置けば、電気室までは幹線 1 本ですみます。', '見る場所：要件書のフロアごとのカメラの種類と台数。インベントリの PoE スイッチ。', 'PoE スイッチを各フロアの枠に置き、そのフロアのカメラを LAN ケーブルでつなぎます。'] },
      { t: 'コアスイッチと各階を幹線でつなぐ', subs: [['1F 電気室のラックにコアスイッチがある', () => !!core()]].concat(FL.map((f) => [`${f.n}（${f.d} m）のフロアスイッチ ⇔ コアスイッチが${cabTxt(f)}でつながっている`, () => {
        const l = between(fsw(f), core()); return !!l && NL.linkUp(l) && (f.fiber ? l.kind === 'mmf' || l.kind === 'smf' : l.kind === 'utp');
      }])), hints: ['幹線は、距離でケーブルを選びます。LAN ケーブルは 100 m までなので、それより遠い階は光ファイバーにします。', '見る場所：フロアの見出しの距離、手元の資料「幹線の選び方」、コアスイッチと PoE スイッチの SFP スロット。', `コアスイッチをラックに置きます。${FL.filter((f) => !f.fiber).map((f) => f.n).join('・') || 'なし'}は LAN ケーブルで、${FL.filter((f) => f.fiber).map((f) => f.n).join('・') || 'なし'}は両端の SFP スロットに 1000BASE-SX を挿してマルチモード光ファイバーでつなぎます。`] },
      { t: '[[nvr|録画機]]を選び、全カメラを録画する', subs: [
        [`要件（${all.length} 台・${days} 日分）に合う録画機がラックにあり、コアスイッチにつながっている`, () => { const nv = nvrs().find((d) => d.item === nvr && placeId(d) === 'rack'); return !!nv && !!between(nv, core()); }],
        ['全カメラが、アドレス計画どおりの固定 IP', () => all.every((c) => cams().some((d) => d.src === 'static' && d.ip === ip2n(c.ip)))],
        ['録画機が 192.168.10.200（固定）で、全カメラを録画できている（[[rtsp|RTSP]]）', () => { const nv = nvrs().find((d) => d.item === nvr); return !!nv && nv.src === 'static' && nv.ip === ip2n('192.168.10.200') && recAllOk(nv); }],
      ], hints: ['録画機は「何台まで録画できるか」と「HDD の容量」で選びます。', '見る場所：要件書の台数・保存日数、録画容量の計算、アドレス計画。', `${NL.ITEMS[nvr].short} をラックに置いてコアスイッチにつなぎ、192.168.10.200/24 に。カメラをアドレス計画どおりに設定し、録画機の「録画するカメラ」に全カメラの IP を入れます。`] },
    ];
    void nFiber;
  }
  E.geom.frk = frk;

  // ---------- リンクローカルで動くカメラ＋セグメント切替スイッチ（SPEC §3.10・Issue #8）----------
  // mode：'design'（新規構築。カメラ系統をセグメント A に組み、事務所の LAN（セグメント B）と分ける）／'trouble'（運用中の切り替えのあとで見られない）
  function buildLL(sc, R, mode) {
    const pick = (a) => a[Math.floor(R() * a.length)];
    const req = genReq(R, { maxDist: 100, maxCams: 3, addr: 'static', time: 'sntp' });
    req.list.forEach((c) => { c.kind = 'camll'; });
    req.days = pick([7, 14, 30]); calcReq(req);
    E.req = req; req.showKind = true; E.variant = 'linklocal';
    layoutSite(req);
    const n = req.list.length;
    const ssw = mk('segsw', ...rk(0), { name: 'セグメント切替SW', seg: ['B', 'B', 'A', 'A', 'A', 'A', 'A', 'A'] });
    const rt = mk('router', ...rk(3), { name: '事務所ルータ', nat: false, ifs: [{ ip: '192.168.10.1', mask: '255.255.255.0', nat: '' }, { ip: '', mask: '255.255.255.0', nat: '' }], routes: [], fw: [], dhcp: { on: false } });
    const opc = mk('laptop', ...inPlace('office', 'top'), { name: '事務用PC', cfg: { mode: 'static', ip: '192.168.10.30', mask: '255.255.255.0', gw: '192.168.10.1', sntp: '' } });
    wire(rt, ssw, 'utp', true, 0, 0); wire(opc, ssw, 'utp', true, 0, 1);
    const SEG = (d) => { const p = d && d.ports.findIndex((q) => q.link && (q.link.a.dev === ssw || q.link.b.dev === ssw)); if (p == null || p < 0) return null; const l = d.ports[p].link; const sp = l.a.dev === ssw ? l.a.port : l.b.port; return nmd('セグメント切替SW') ? nmd('セグメント切替SW').seg[sp] : null; };
    const segOf = (d) => { const sw = nmd('セグメント切替SW'); if (!d || !sw) return null; const l = d.ports[0] && d.ports[0].link; if (!l || !NL.linkUp(l)) return null; const o = l.a.dev === d ? l.b : l.a; return o.dev === sw ? sw.seg[o.port] : null; };
    void SEG;
    const llCams = () => cams().filter((c) => c.item === 'camll');
    const recAll = (nv) => { const C = llCams(); return !!nv && C.length >= n && C.every((c) => c.ip && c.src === 'linklocal' && nv.recOk(n2ip(c.ip))); };
    const memo = {};
    const sticky = (k, f) => () => memo[k] || (memo[k] = !!f());
    const viewOk = () => { const p0 = nmd('監視用PC'); const nv = nvrs()[0]; const t = p0 && p0.lastTest; return !!t && !!nv && t.kind === 'port' && t.ok && t.dst === nv.ip && +t.port === 443; };
    const segDoc = { t: 'セグメント切替SW の設定（いま）', head: ['ポート', 'つながっている機器', 'セグメント'], rows: [['P1', '事務所ルータ（事務所の LAN）', 'B'], ['P2', '事務用PC', 'B'], ['P3〜P8', '（空き）', 'A']] };
    const llDoc = { t: 'リンクローカルで動くカメラ', head: ['項目', '内容'], rows: [['アドレス', '169.254.0.0/16 から自分で選ぶ（RFC 3927）。固定 IP・DHCP の設定はない'], ['通信できる範囲', '同じセグメントの中だけ（ルータは 169.254 のアドレスを転送しない）'], ['録画機への登録', 'カメラが選んだアドレス（カメラの「状態」に出る）を登録する']] };
    if (mode === 'design') {
      sc.situation = `${lay().name}に、防犯カメラ ${n} 台と録画機を新しく入れます。今回のカメラは、IP アドレスの設定を持たず、[[linklocal|リンクローカル]]（169.254.x.x）だけで動くタイプです。${RACK_N()}のセグメント切替スイッチには、事務所の LAN（ルータ・事務用PC）がセグメント B でつながっています。カメラの系統はセグメント A に組み、事務所の LAN とは分けます。事務所に、カメラ系統専用の監視用PC も置きます。`;
      sc.conditions = ['カメラ・録画機・監視用PC はセグメント A、事務所の LAN はセグメント B のまま。', 'カメラは PoE で給電します（セグメント切替SW は PoE+ 給電あり）。LAN ケーブルは 100 m まで。', '監視用PC は事務所に置きます（インベントリのノートPC）。'];
      sc.docs = [{ t: '要件書（お客様の要望）', head: ['項目', '内容'], rows: reqRows(req).filter((r) => !/^時刻|^セキュリティ|^アドレス/.test(r[0])) }, segDoc, llDoc, calcDoc(req)];
      E.goalsList = [
        { t: 'リンクローカルのカメラを設置する', subs: req.list.map((c, i) => [`${placeN(c.place)}：${NL.ITEMS.camll.short}が電源オン・リンクローカルのアドレスを持ち、セグメント A のポートにつながっている`, () => llCams().some((d) => placeId(d) === c.place && camOn(d) && d.src === 'linklocal' && segOf(d) === 'A')]),
          hints: ['このカメラは、つないだネットワークの中で 169.254.x.x を自分で選びます。設定は要りません。', '見る場所：インベントリの「📖 カタログ」（カメラ）。セグメント切替SW の「セグメント（ポートの所属）」。', `インベントリの「${NL.ITEMS.camll.label}」を各場所に置き、セグメント切替SW の空きポート（P3〜、セグメント A）につなぎます。`] },
        { t: '録画機で全カメラを録画する', subs: [
          [`要件（台数・保存日数・予算）に合う録画機が ${RACK_N()} にあり、セグメント A につながっている`, () => nvrs().some((d) => d.item === req.nvr && placeId(d) === 'rack' && segOf(d) === 'A')],
          ['録画機が、全カメラのリンクローカルのアドレスを録画できている（RTSP）', () => recAll(nvrs().find((d) => d.item === req.nvr))],
        ], hints: ['録画機も同じセグメントにいて、169.254.0.0/16 のアドレスを持てば、カメラと ARP で直接通信できます。', '見る場所：録画機の「IPアドレス設定」（リンクローカルを選べる）、各カメラの「状態」に出ているアドレス。', `${NL.ITEMS[req.nvr].short} を置いてセグメント A のポートにつなぎ、アドレスを「リンクローカル」にして適用。各カメラの状態のアドレス（169.254.x.x）を、録画機の「録画するカメラ」に登録します。`] },
        { t: '監視用PC から録画機を見られるようにし、事務所の LAN と分ける', subs: [
          ['監視用PC が事務所にあり、セグメント A のポートにつながっている', () => { const p0 = nmd('監視用PC') || S.devs.find((d) => d.type === 'laptop' && d.name !== '事務用PC'); return !!p0 && placeId(p0) === 'office' && segOf(p0) === 'A'; }],
          ['監視用PC → 録画機の画面（HTTPS・TCP 443）に接続できる（通信テストのポート疎通）', sticky('view', () => { const p0 = S.devs.find((d) => d.type === 'laptop' && d.name !== '事務用PC'); const nv = nvrs()[0]; const t = p0 && p0.lastTest; return !!t && !!nv && t.kind === 'port' && t.ok && t.dst === nv.ip && +t.port === 443; })],
          ['事務所ルータと事務用PC は、セグメント B のまま', () => segOf(nmd('事務所ルータ')) === 'B' && segOf(nmd('事務用PC')) === 'B'],
        ], hints: ['セグメントが違うと、ブロードキャストも ARP も届きません。カメラ系統と事務所の LAN は、同じスイッチでも別々のネットワークになります。', '見る場所：セグメント切替SW のセグメントの表、監視用PC のアドレスの取り方。', 'ノートPC を事務所に置いて名前を「監視用PC」にし、セグメント A のポートにつないでアドレスを「リンクローカル」に。通信テストで録画機の 169.254.x.x の TCP 443 を確かめます。'] },
      ];
      return;
    }
    // ---- 障害切り分け：運用中のセグメント切り替えのあとで ----
    const POOL = ['g_pcseg', 'g_camseg', 'g_nvrseg', 'g_reg'];
    for (let i = POOL.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [POOL[i], POOL[j]] = [POOL[j], POOL[i]]; }
    const F = new Set(E.forceLL || POOL.slice(0, 1 + Math.floor(R() * 3)));
    E.faults = [...F];
    const nv = mk(req.nvr, ...rk(2), { name: '録画機', cfg: { mode: 'll', ip: '', mask: '255.255.255.0', gw: '', sntp: '' } });
    const pc = mk('laptop', ...inPlace('office', 'bot'), { name: '監視用PC', cfg: { mode: 'll', ip: '', mask: '255.255.255.0', gw: '', sntp: '' } });
    const camN = req.list.map((c, i) => camName(Object.assign({}, c, { kind: 'camera' }), i, req));
    const C = req.list.map((c, i) => mk('camll', ...inPlace(c.place, 'c'), { name: camN[i] }));
    wire(nv, ssw, 'utp', true, 0, 2); wire(pc, ssw, 'utp', true, 0, 3);
    C.forEach((c, i) => wire(c, ssw, 'utp', true, 0, 4 + i));
    const bad = C[Math.floor(R() * n)];
    if (F.has('g_pcseg')) ssw.seg[3] = 'B';
    if (F.has('g_nvrseg')) ssw.seg[2] = 'C';
    if (F.has('g_camseg')) ssw.seg[C.indexOf(bad) + 4] = 'C';
    // 録画機の登録：カメラがアドレスを決めたあとで入れる（g_reg は、重複で選び直す前の古いアドレスを残す）
    const T = (E.track = { reg: false, stale: null });
    NL.onTick = () => {
      if (T.reg) return;
      const cs = C.map((c) => nmd(c.name));
      if (!cs.every((c) => c && c.ip && c.src === 'linklocal')) return;
      const ips = cs.map((c) => n2ip(c.ip));
      const k = C.indexOf(bad);
      if (F.has('g_reg')) { const o = ips[k].split('.'); o[3] = String((+o[3] + 37) % 254 + 1); T.stale = o.join('.'); ips[k] = T.stale; }
      const v = nmd('録画機'); if (v) { v.cfg.cams = ips.join('\n'); v.rec = {}; } // 録画機の定期確認（20 秒ごと）がこの登録を使う
      T.reg = true;
    };
    const FX = {
      g_pcseg: ['監視用PC のポート（P4）がセグメント B になっていた（事務所の LAN 側）', () => segOf(nmd('監視用PC')) === 'A', 'セグメント切替SW を選び、P4（監視用PC）をセグメント A にします。'],
      g_nvrseg: ['録画機のポート（P3）がセグメント C になっていた（カメラとも監視用PC とも別）', () => segOf(nmd('録画機')) === 'A', 'セグメント切替SW を選び、P3（録画機）をセグメント A にします。'],
      g_camseg: [`${bad.name} のポートがセグメント C になっていた`, () => segOf(nmd(bad.name)) === 'A', `セグメント切替SW を選び、${bad.name} のポートをセグメント A にします。`],
      g_reg: [`録画機に登録した ${bad.name} のアドレスが古かった（切り替えのときにアドレスが重なり、カメラが選び直していた）`, () => { const c = nmd(bad.name), v = nmd('録画機'); return !!c && !!v && c.ip && v.recList().includes(n2ip(c.ip)); }, `${bad.name} の「状態」でいまのアドレスを確かめ、録画機の「録画するカメラ」の古いアドレスを書き換えて「登録を保存」。`],
    };
    const sym = [];
    if (F.has('g_pcseg') || F.has('g_nvrseg')) sym.push('「監視用PC から録画機の画面が開かない」');
    if (F.has('g_camseg') || F.has('g_reg') || F.has('g_nvrseg')) sym.push(F.has('g_nvrseg') ? '「どのカメラも録画されていない」' : `「${bad.name} が録画されていない」`);
    sc.situation = `${pick(['保守のためにセグメント切替スイッチのポートを切り替えて作業したあと', '別の業者が事務所の LAN の工事でセグメントを付け替えたあと', '停電から復旧したあと'])}、お客様から${sym.join('、')}と連絡がありました。カメラ・録画機・監視用PC は[[linklocal|リンクローカル]]（169.254.x.x）だけで動き、セグメント A に、事務所の LAN はセグメント B にあります。原因を見つけて直します。`;
    sc.conditions = [`原因は ${F.size} つあります（セグメントの所属か、録画機の登録）。`, 'リンクローカルのアドレスはルータを越えないので、同じセグメントの中でだけ通信できます。'];
    sc.docs = [{ t: 'あるべき構成（設計書）', head: ['機器', 'つなぎ先・アドレス'], rows: [['事務所ルータ・事務用PC', 'セグメント切替SW の P1・P2（セグメント B）・192.168.10.0/24'], ['録画機', 'P3（セグメント A）・リンクローカル。全カメラのいまのアドレスを登録'], ['監視用PC', 'P4（セグメント A）・リンクローカル'], ['カメラ', `P5〜P${4 + n}（セグメント A）・リンクローカル`]] }, llDoc];
    const goals = [];
    if (F.has('g_pcseg') || F.has('g_nvrseg')) goals.push({ t: '報告：監視用PC から録画機の画面が開かない', subs: [['監視用PC → 録画機の画面（HTTPS・TCP 443）に接続できる（通信テストのポート疎通）', () => viewOk()]], hints: ['リンクローカルの相手は、ARP（ブロードキャスト）で探します。セグメントが違うと ARP が届きません。', '見る場所：セグメント切替SW の「セグメント（ポートの所属）」と設計書。監視用PC から録画機へ Ping。'] });
    if (F.has('g_camseg') || F.has('g_reg') || F.has('g_nvrseg')) goals.push({ t: '報告：録画が止まっている', subs: [['録画機が、全カメラのいまのアドレスを録画できている（RTSP）', () => recAll(nmd('録画機'))]], hints: ['録画機は、登録したアドレスに 20 秒ごとに接続します。カメラのアドレスは、カメラが自分で選んだものです（重なると選び直す）。', '見る場所：録画機の「録画するカメラ」の状態の表、各カメラの「状態」のアドレス、セグメントの表。'] });
    goals.push({ t: '原因（見つけて直したもの）', found: true, subs: [...F].map((f) => FX[f]) });
    E.goalsList = goals;
  }

  // 新規構築に「顧客 LAN との接続」を足す：拠点ルータ（LAN 側だけ設定済み）・顧客スイッチ・顧客ルータ・監視用PC を置き、要件と目標を加える
  function addCustomer(sc, req, G) {
    const rt = mk('router', ...rk(3), { name: '拠点ルータ', nat: false, ifs: [{ ip: '192.168.10.1', mask: '255.255.255.0', nat: '' }, { ip: '', mask: '255.255.255.0', nat: '' }], routes: [], fw: [], dhcp: { on: false } });
    const csw = mk('switch', ...rk(6), { name: '顧客スイッチ' });
    const crt = mk('router', ...rk(7), { name: '顧客ルータ', nat: false, ifs: [{ ip: '192.168.1.1', mask: '255.255.255.0', nat: '' }, { ip: '', mask: '255.255.255.0', nat: '' }], routes: [], fw: [], dhcp: { on: false } });
    const pc = mk('laptop', ...inPlace('office', 'c'), { name: '監視用PC', cfg: { mode: 'static', ip: '192.168.1.50', mask: '255.255.255.0', gw: '192.168.1.1', sntp: '' } });
    wire(crt, csw, 'utp', true, 0); wire(pc, csw);
    void rt;
    const docs = sc.docs || [];
    docs[0].rows.push(['顧客の事務所', `事務所の監視用PC（顧客 LAN 192.168.1.0/24）から、録画機の画面（HTTPS）を見られるようにする。顧客の機器で変えてよいのは「顧客ルータに経路を足すこと」だけ`]);
    docs.splice(2, 0, { t: '顧客 LAN の資料', head: ['ネットワーク・機器', 'アドレス'], rows: [['顧客 LAN（お客様のネットワーク）', '192.168.1.0/24'], ['顧客ルータ（顧客 LAN の GW）', '192.168.1.1'], ['監視用PC（顧客の事務所）', '192.168.1.50'], ['拠点ルータの顧客 LAN 側（お客様から割り当て）', '192.168.1.254/24'], ['拠点ルータの LAN 側（カメラ LAN の GW）', '192.168.10.1/24（設定済み）']] });
    sc.situation += ' さらに、お客様の事務所の監視用PC（顧客 LAN）から録画機を見られるようにします。拠点ルータ（LAN 側だけ設定済み）・顧客スイッチ・顧客ルータは、機器を置く場所に設置済みです。';
    const memo = {};
    const sticky = (k, f) => () => memo[k] || (memo[k] = !!f());
    const nv = '192.168.10.200';
    G.push({ t: '顧客 LAN の監視用PC から録画機を見られるようにする', subs: [
      ['拠点ルータの LAN 側が PoE スイッチに、顧客 LAN 側（192.168.1.254/24）が顧客スイッチにつながっている', () => { const r = nmd('拠点ルータ'); return !!r && r.portUp(0) && r.portUp(1) && r.ifs[1].ip === ip2n('192.168.1.254') && r.ifs[1].prefix === 24; }],
      ['顧客ルータに、192.168.10.0/24 → 192.168.1.254 の経路がある', () => hasRoute(nmd('顧客ルータ'), '192.168.10.0', 24, '192.168.1.254')],
      [`監視用PC → 録画機（${nv}）へ Ping が届く`, sticky('ping', () => { const p = nmd('監視用PC'); return !!p && !!S.flags['ping:' + p.id + '>' + ip2n(nv)]; })],
      ['監視用PC → 録画機の設定画面（HTTPS・TCP 443）に接続できる（通信テストのポート疎通）', sticky('https', () => { const p = nmd('監視用PC'); const t = p && p.lastTest; return !!t && t.kind === 'port' && t.ok && t.dst === ip2n(nv) && +t.port === 443; })],
    ], hints: ['拠点ルータは、カメラ LAN と顧客 LAN の 2 つのネットワークをつなぎます。行き（監視用PC → 顧客ルータ → 拠点ルータ → 録画機）と帰りの道を考えます。', '見る場所：手元の資料の「顧客 LAN の資料」。拠点ルータのインターフェース（WAN を顧客 LAN 側として使う）と、顧客ルータのルーティングテーブル。録画機のゲートウェイ。', '拠点ルータの WAN を 192.168.1.254・255.255.255.0 にして顧客スイッチへつなぎ、LAN を PoE スイッチへつなぎます。顧客ルータに 宛先 192.168.10.0・マスク /24・ネクストホップ 192.168.1.254 の経路を追加。監視用PC から 192.168.10.200 へ Ping と TCP 443 のポート疎通で確かめます。'] });
  }

  // ---------- 機器設定（配線済み・工場出荷時の機器を設定する）----------
  function buildConfig(sc, R) {
    const req = genReq(R); E.req = req;
    buildSite(req, { cfg: false, bench: true });
    inv([{ item: 'utp', n: req.list.length + 2 }]);
    sc.situation = `カメラと録画機（要件に合う機種）が、キッティング台に届いています。どれも工場出荷時のまま（DHCP）です。キッティング台で要件書とアドレス計画のとおりに設定を済ませてから、決められた場所に設置し、LAN ケーブルでつなぎます。${RACK_N()}のスイッチ${req.addr === 'dhcp' ? '・拠点ルータ（DHCP サーバはまだ無効）' : ''}${req.time === 'pc' ? '・管理PC' : '・SNTP サーバ'}と、遠い場所のメディアコンバータ・光ファイバーは設置・配線済みです。`;
    sc.conditions = ['カメラの名前の（ ）が、設置する場所です。録画機は機器を置く場所（ラック）に設置します。', 'このシミュレータでは、つなぐ前の機器も設定欄から設定できます（実際の現場では、キッティング用の PoE インジェクタやスイッチで給電して設定します）。', `${req.addr === 'dhcp' ? 'DHCP のカメラは、つないだあとでアドレスを受け取ります。録画機への登録は、受け取ったアドレスを確かめてから行います。' : '固定 IP は、つなぐ前に設定しておけます。'}`];
    sc.docs = [{ t: '要件書（お客様の要望）', head: ['項目', '内容'], rows: reqRows(req) }, { t: 'アドレス計画', head: ['機器', '設定'], rows: planRows(req) }];
    const G = [
      { t: '設置して配線する', subs: [...new Set(req.list.map((c) => c.place))].map((p) => [`${placeN(p)}に${KIND_N[req.list.find((c) => c.place === p).kind]}を設置し、電源が入ってリンクアップしている`, () => placedOk(req, p)]).concat([[`録画機を ${RACK_N()} に設置してつないだ`, () => nvrs().some((d) => placeId(d) === 'rack' && linkOk(d))]]), hints: ['カメラは PoE で給電されるので、LAN ケーブルでつなぐと電源が入ります。', '見る場所：カメラの名前の（ ）にある設置場所と、遠い場所に置いてあるメディアコンバータ。', '各カメラを名前の場所へドラッグし、近い場所はスイッチへ、遠い場所はメディアコンバータへ LAN ケーブルでつなぎます。録画機はラックへ動かしてスイッチにつなぎます。'] },
      addrGoal(req, () => nvrs().some((d) => d.src === 'static' && d.ip === ip2n('192.168.10.200'))),
      { t: '全カメラを録画する', subs: [['録画機が全カメラに接続して録画できている（RTSP）', () => recAllOk(nvrs()[0])]], hints: recHintsFor(req) },
      timeGoal(req),
    ];
    if (req.http) G.push({ t: 'セキュリティ要件', subs: [['全カメラの HTTP（TCP 80）が CLOSED', () => httpClosed()]], hints: ['使わない待ち受けポートは閉じておきます。', '見る場所：カメラの「ポート番号（待ち受け状態）」。', '各カメラの HTTP（TCP 80）を CLOSED にします。HTTPS（TCP 443）と RTSP（TCP 554）は OPEN のままにします。'] });
    E.goalsList = G;
  }

  // ---------- リプレイス ----------
  // 作業の順番を見る：旧機器が止まった瞬間に、新しい機器の設定が済んでいたか／同じ IP の機器を同時につながなかったか
  function startTrack(oldName, isNew, cfgOk, recIp) {
    const T = (E.track = { oldName, downAt: null, pre: null, conflict: false, recAt: null, isNew, cfgOk, recIp });
    NL.onFx = (d, k, t) => { if (t === 'IP 競合') T.conflict = true; };
    NL.onTopo = () => {
      if (T.downAt != null) return;
      const o = nmd(oldName);
      if (o && linkOk(o)) return;
      T.downAt = S.t;
      const n = S.devs.find(T.isNew);
      T.pre = !!n && T.cfgOk(n);
    };
    return T;
  }
  const secs = (ms) => Math.max(0, Math.round(ms / 1000));
  function orderGoal(T, what) {
    return { t: '作業の順番', subs: [
      [() => (T.downAt != null && T.pre === false ? `✕ ${what.old}を外した時点で、${what.neu}の設定が済んでいませんでした（「この問題を最初から」でやり直せます）` : `${what.old}を外す前に、${what.neu}の設定を済ませておいた`), () => T.downAt != null && T.pre === true],
      [() => (T.conflict ? '✕ 同じ IP アドレスの機器が同時につながり、IP 競合が起きました（「この問題を最初から」でやり直せます）' : '同じ IP アドレスの機器を、同時にネットワークにつながなかった（IP 競合なし）'), () => !T.conflict && T.recAt != null],
      [() => (T.recAt != null ? `録画が止まっていた時間：${secs(T.recAt - T.downAt)} 秒（シミュレーション時間。短いほどよい）` : '録画が止まっていた時間を計る（入れ替えが終わると表示）'), () => T.recAt != null],
    ], hints: ['入れ替えのあいだ録画が止まります。止まる時間を短くする順番を考えます。', `${what.neu}は、ネットワークにつなぐ前でも設定欄で設定できます。同じ IP の機器が 2 台同時につながると IP 競合が起きます。`, `① ${what.neu}を置いて（まだつながずに）設定を済ませる → ② ${what.old}を外す → ③ ${what.neu}をつなぐ、の順にします。`] };
  }
  function buildReplace(sc, R) {
    const v = ['cam', 'nvr', 'poe', 'analog', 'fullip', 'overlap', 'cloud'][Math.floor(R() * 7)];
    E.variant = v;
    if (v === 'fullip') return buildFullIp(sc, R);
    if (v === 'overlap') return buildCust(sc, R, 'overlap');
    if (v === 'cloud') return buildCloud(sc, R, 'move');
    if (v === 'poe') return buildMigrate(sc, R);
    if (v === 'analog') return buildAnalog(sc, R);
    const req = genReq(R, Object.assign({ addr: 'static', time: 'sntp' }, v === 'nvr' ? { days: 7, grow: 0 } : {}));
    if (v === 'nvr') { // 今の録画機は NVR-4 で足りている → 保存日数を延ばしたい・増設したいという要望で入れ替える
      req.nvr = 'nvr4'; const old = { days: req.days };
      let tries = 0;
      do { req.days = [14, 30][Math.floor(R() * 2)]; req.grow = R() < 0.5 ? 2 : 0; calcReq(req); } while (req.nvr === 'nvr4' && ++tries < 10);
      if (req.nvr === 'nvr4') { req.days = 30; req.grow = 2; calcReq(req); }
      E.req = req;
      const s0 = buildSite(Object.assign({}, req, { nvr: 'nvr4' }), { cfg: true, nvrItem: 'nvr4', nvrName: '録画機（旧）' });
      inv([{ item: 'nvr8', n: 1 }, { item: 'nvr8l', n: 1 }, { item: 'nvr16', n: 1 }, { item: 'utp', n: 1 }]);
      const camList = req.list.map((c, i) => camIp(req, i));
      const T = startTrack('録画機（旧）', (d) => d.type === 'nvr' && d.name !== '録画機（旧）', (d) => d.cfg.mode === 'static' && cfgIs(d, 'ip', '192.168.10.200') && cfgIs(d, 'sntp', '192.168.10.5') && camList.every((x) => d.recList().includes(x)), null);
      sc.situation = `今の録画機（NVR-4）は ${old.days} 日分を保存しています。お客様から「保存を ${req.days} 日に延ばしたい」${req.grow ? `「来年カメラを ${req.grow} 台増やす」` : ''}という要望がありました。要件に合う録画機に入れ替えます。録画機の IP アドレス・SNTP・登録しているカメラは、今と同じにします。`;
      sc.conditions = ['入れ替えのあいだも、できるだけ録画を止めないようにします。', 'カメラ・スイッチの設定は変えません。'];
      sc.docs = [{ t: '要件書（新しい要望）', head: ['項目', '内容'], rows: reqRows(req).filter((r) => !/^時刻|^セキュリティ/.test(r[0])) }, { t: '今の録画機の設定', head: ['項目', '設定'], rows: [['機種', 'NVR-4（4 台まで・HDD 2 TB）'], ['IP アドレス', '192.168.10.200/24 ・GW 192.168.10.1'], ['SNTP サーバ', '192.168.10.5'], ['登録しているカメラ', camList.join('、')]] }, calcDoc(req)];
      const isNew = T.isNew;
      E.goalsList = [
        { t: '要件に合う録画機に入れ替える', subs: [
          [`要件（台数・保存日数・予算）に合う機種の新しい録画機が、${RACK_N()} にある`, () => S.devs.some((d) => isNew(d) && d.item === req.nvr && placeId(d) === 'rack')],
          ['旧録画機を取り外した', () => !nmd('録画機（旧）')],
          ['新しい録画機が全カメラを録画できている（IP 192.168.10.200）', () => { const n = S.devs.find(isNew); const ok = !!n && n.ip === ip2n('192.168.10.200') && recAllOk(n); if (ok && T.downAt != null && T.recAt == null) T.recAt = Math.max(...Object.values(n.rec).map((r) => r.okFrom || 0)); return ok; }],
          ['新しい録画機の時刻が合っている', () => { const n = S.devs.find(isNew); return !!n && synced(n); }],
        ], hints: ['保存日数が延びると必要な容量が増え、増設するとチャンネル数も増えます。', '見る場所：要件書・インベントリの「📖 カタログ」・録画容量の計算式。今の録画機の設定も控えておきます。', nvrAnswer(req) + ` 新しい録画機を ${RACK_N()} に置き、IP 192.168.10.200・SNTP 192.168.10.5・登録カメラを今と同じに設定してから入れ替えます。`] },
        orderGoal(T, { old: '旧録画機', neu: '新しい録画機' }),
      ];
      return;
    }
    // カメラの入れ替え（老朽化）
    E.req = req;
    const s0 = buildSite(req, { cfg: true });
    const k = Math.floor(R() * req.list.length), c0 = s0.cams[k], kind = c0.type, ipS = camIp(req, k);
    const oldName = c0.name.replace('）', '・旧）');
    c0.name = oldName;
    inv([{ item: c0.item, n: 1, note: '交換用（工場出荷時：DHCP）' }, { item: 'utp', n: 1, note: '新しいカメラ用' }]);
    const before = new Set(S.devs.map((d) => d.name)); // 元に戻す（undo）で機器が作り直されても変わらないよう、名前で見分ける
    const isNew = (d) => isCam(d) && !before.has(d.name);
    const T = startTrack(oldName, isNew, (d) => d.cfg.mode === 'static' && cfgIs(d, 'ip', ipS) && cfgIs(d, 'gw', '192.168.10.1') && cfgIs(d, 'sntp', '192.168.10.5') && (String(d.cfg.mask).trim() === '255.255.255.0' || String(d.cfg.mask).trim() === '/24'), ipS);
    sc.situation = `${placeN(req.list[k].place)}の${KIND_N[c0.item]}（${oldName}）が古くなったので、新しい同じ種類のカメラに入れ替えます。録画機の設定は変えずに録画を続けたいので、新しいカメラには旧カメラと同じ設定を入れます。`;
    sc.conditions = ['入れ替えのあいだも、できるだけ録画を止めないようにします。', '旧カメラは取り外してインベントリに戻します。', '録画機・スイッチの設定は変えません。'];
    sc.docs = [{ t: '旧カメラの設定（台帳）', head: ['項目', '設定'], rows: [['IP アドレス', `${ipS}/24（固定）`], ['ゲートウェイ', '192.168.10.1'], ['SNTP サーバ', '192.168.10.5'], ['つながっている先', `${peerOf(c0) ? peerOf(c0).name : ''}`]] }, { t: 'アドレス計画', head: ['機器', '設定'], rows: planRows(req) }];
    E.goalsList = [
      { t: '新しいカメラに入れ替える', subs: [
        ['旧カメラを取り外した', () => !nmd(oldName)],
        [`新しいカメラが${placeN(req.list[k].place)}にあり、電源が入ってリンクアップしている`, () => S.devs.some((d) => isNew(d) && placeId(d) === req.list[k].place && camOn(d))],
        [`新しいカメラが旧カメラと同じ設定（${ipS}）で録画されている`, () => { const n = S.devs.find(isNew); const nv = nvrs()[0]; const ok = !!n && !!nv && n.ip === ip2n(ipS) && T.downAt != null && nv.recOk(ipS, T.downAt); if (ok && T.recAt == null) T.recAt = nv.rec[ipS].okFrom; return ok; }],
        ['新しいカメラの時刻が合っている', () => { const n = S.devs.find(isNew); return !!n && synced(n); }],
      ], hints: ['録画機は IP アドレスでカメラを見分けます。同じ IP にすれば、録画機の設定を変えずに済みます。', '見る場所：手元の資料の「旧カメラの設定」と、新しいカメラの設定欄。', `新しいカメラを${placeN(req.list[k].place)}に置き、固定IP ${ipS}・マスク 255.255.255.0・GW 192.168.10.1・SNTP 192.168.10.5 に設定してから、旧カメラを外してつなぎ替えます。`] },
      orderGoal(T, { old: '旧カメラ', neu: '新しいカメラ' }),
    ];
  }
  // アナログの DVR を NVR に替え、アナログカメラはビデオエンコーダで IP にして使い続ける（SPEC §3.10。HD-A 方式は架空）
  function buildAnalog(sc, R) {
    const pw = R() < 0.5 ? 'dc' : 'poc'; // 既設の給電方式（架空の仕様）
    const req = genReq(R, { maxDist: pw === 'dc' ? 100 : NL.POC_MAX, maxCams: 3, addr: 'static', time: 'sntp' });
    req.list.forEach((c) => { c.kind = 'acam'; c.pw = pw; });
    const pick = (a) => a[Math.floor(R() * a.length)];
    req.days = pick([14, 30]); calcReq(req);
    E.req = req; req.showKind = true;
    layoutSite(req);
    const sw = mk('poesw', ...rk(0), { name: 'PoEスイッチ1' });
    const ntp = mk('sntp', ...rk(2), { name: 'SNTPサーバ', stratum: 1, refId: 'GPS', cfg: st('192.168.10.5', '192.168.10.1') });
    wire(ntp, sw);
    const dvr = mk('dvr4', ...rk(1), { name: 'DVR（旧）', cfg: st('192.168.10.199', '192.168.10.1', { sntp: '192.168.10.5' }) });
    wire(dvr, sw);
    const psu = pw === 'dc' ? mk('psu', ...rk(3), { name: 'DC電源ユニット' }) : null;
    req.list.forEach((c, i) => { const a = mk(pw === 'dc' ? 'acam' : 'acamp', ...inPlace(c.place, 'c'), { name: camName(c, i, req) }); wire(a, dvr, 'coax', true, 0, 1 + i); if (psu) wire(psu, a, 'dcw', true, i, 1); });
    const n = req.list.length;
    inv([{ item: 'encoder', n: n }, { item: 'encoderp', n: n }, { item: 'coax', n: n, note: '入れ替え用' }, { item: 'nvr4', n: 1 }, { item: 'nvr8', n: 1 }, { item: 'nvr8l', n: 1 }, { item: 'nvr16', n: 1 }, { item: 'utp', n: n + 3 }]);
    const encIps = req.list.map((c, i) => camIp(req, i));
    sc.situation = `この拠点では、アナログカメラ ${n} 台を同軸ケーブルで DVR（アナログ録画機）につないで録画しています。DVR が古くなったので、ネットワーク録画機（NVR）に入れ替えます。お客様から「カメラはまだ使えるので、そのまま活かしたい」「保存は ${req.days} 日にしたい」という要望がありました。`;
    sc.conditions = ['アナログカメラと同軸ケーブルの配線（カメラ側）は、そのまま使います。', `カメラの電源は${pw === 'dc' ? '、DC 電源ユニットから DC 電源ケーブルで別に引いています（そのまま使えます）' : '、同軸ケーブル 1 本で DVR から受け取っています（PoC）。DVR を外すと、カメラの電源も切れます'}。`, 'アナログの方式（HD-A）・同軸ケーブルと PoC・DC 電源の距離は、架空のカタログの値です。', 'DVR（旧）は取り外してインベントリに戻します。'];
    sc.docs = [{ t: '要件書（お客様の要望）', head: ['項目', '内容'], rows: reqRows(req).filter((r) => !/^時刻|^セキュリティ/.test(r[0])) }, { t: 'アドレス計画', head: ['機器', '設定'], rows: [['エンコーダ', `${encIps[0]} から順に（カメラ 1 台に 1 台）・固定 IP・GW 192.168.10.1・SNTP 192.168.10.5`], ['録画機（NVR）', '192.168.10.200（固定 IP）・SNTP 192.168.10.5'], ['SNTP サーバ', '192.168.10.5（設置済み）']] }, calcDoc(req)];
    E.goalsList = [
      { t: 'アナログカメラを IP にして、新しい録画機で録画する', subs: [
        ['DVR（旧）を取り外した', () => !nmd('DVR（旧）')],
        [`アナログカメラ ${n} 台が、それぞれビデオエンコーダにつながっている（エンコーダに電源あり）`, () => encFeeds().length >= n],
        [`要件（台数・保存日数・予算）に合う録画機が ${RACK_N()} にある`, () => nvrs().some((d) => d.item === req.nvr && placeId(d) === 'rack')],
        ['録画機が、全エンコーダの映像を録画できている（RTSP）', () => { const nv = nvrs().find((d) => d.item === req.nvr); const E2 = encFeeds(); return !!nv && E2.length >= n && E2.every((e) => e.ip && nv.recOk(n2ip(e.ip))); }],
        ['エンコーダがアドレス計画の固定 IP、録画機が 192.168.10.200', () => { const E2 = S.devs.filter((d) => d.type === 'encoder' && linkOk(d)); return E2.length >= n && E2.every((e) => e.src === 'static' && encIps.includes(n2ip(e.ip))) && nvrs().some((d) => d.src === 'static' && d.ip === ip2n('192.168.10.200')); }],
      ], hints: ['NVR はネットワークカメラの映像（RTSP）を録画します。アナログカメラの映像は、そのままでは NVR に入りません。カメラの電源の取り方も確かめます。', '見る場所：インベントリの「📖 カタログ」（録画・アナログ）の「ビデオエンコーダ」「PoC 給電対応」（アナログ → IP）と、録画容量の計算（エンコーダのビットレート）。アナログカメラの「電源」。', `${pw === 'poc' ? 'カメラは同軸で電源を受け取る PoC 方式なので、DVR を外したら PoC 給電対応のエンコーダが要ります。' : 'カメラの電源は DC 電源ユニットから来ているので、エンコーダはどちらの型でもかまいません。'}カメラごとにビデオエンコーダを ${RACK_N()} に置き、PoE スイッチにつないで ${encIps.join('、')} に設定します。同軸ケーブルを DVR から外し、エンコーダの BNC 端子へつなぎ替えます。${nvrAnswer(req)} 録画機を 192.168.10.200 にして、エンコーダの IP を登録します。`] },
      { t: '時刻を合わせる', subs: [['録画機が同期済', () => nvrs().some((d) => synced(d))]], hints: HINT_TIME },
    ];
  }
  // アナログ（DVR）から IP（NVR）への全面更新。工事中の映像のロス（DVR でも NVR でも録画されていない時間）を少なくする段取りを問う（SPEC §3.10・Issue #9）
  // 正しい段取り：DVR は動かしたまま、カメラを 1 台ずつ IP にして NVR で録画を始める → 全台が済んだら監視用PC を DVR から NVR 側へつなぎ替え → DVR を撤去
  const LOSS_OK = 30; // 秒（シミュレーション時間）。録画機の確認は 20 秒ごとなので、その分の余裕
  function buildFullIp(sc, R) {
    const pw = R() < 0.5 ? 'dc' : 'poc';
    const req = genReq(R, { maxDist: 100, maxCams: 3, addr: 'static', time: 'sntp' });
    const pick = (a) => a[Math.floor(R() * a.length)];
    req.days = pick([14, 30]); calcReq(req);
    E.req = req; req.showKind = true;
    layoutSite(req);
    const n = req.list.length, places = req.list.map((c) => c.place);
    const ipOf = (i) => camIp(req, i);
    const dvr = mk('dvr4', ...rk(1), { name: 'DVR（旧）', cfg: st('192.168.10.199', '192.168.10.1', {}) });
    const pc = mk('laptop', ...inPlace('office', 'c'), { name: '監視用PC', cfg: { mode: 'static', ip: '192.168.10.50', mask: '255.255.255.0', gw: '', sntp: '' } });
    wire(pc, dvr, 'utp', true, 0, 0);
    const psu = pw === 'dc' ? mk('psu', ...rk(3), { name: 'DC電源ユニット' }) : null;
    const aName = (i) => `アナログカメラ（${placeN(req.list[i].place)}）`;
    req.list.forEach((c, i) => { const a = mk(pw === 'dc' ? 'acam' : 'acamp', ...inPlace(c.place, 'top'), { name: aName(i) }); wire(a, dvr, 'coax', true, 0, 1 + i); if (psu) wire(psu, a, 'dcw', true, i, 1); });
    // 計測：場所ごとに「DVR か NVR のどちらかで録画されているか」を毎ステップ確かめる
    const T = (E.track = { loss: places.map(() => 0), last: S.t, allNvrAt: null, dvrGoneAt: null, pcMovedAt: null });
    const dvrRec = (p) => { const d = nmd('DVR（旧）'); return !!d && NL.powerInfo(d).on && NL.dvrFeeds(d).some((f) => f.cam && placeId(f.cam) === p); };
    const nvRec = (i) => { const nv = nvrs()[0]; const ip = ipOf(i); return !!nv && NL.powerInfo(nv).on && cams().some((c) => placeId(c) === places[i] && c.ip === ip2n(ip)) && nv.recOk(ip); };
    NL.onTick = (t) => {
      const dt = Math.max(0, t - T.last); T.last = t;
      const allNvr = places.every((p, i) => nvRec(i));
      if (allNvr && T.allNvrAt == null) T.allNvrAt = t;
      if (T.dvrGoneAt == null && !nmd('DVR（旧）')) T.dvrGoneAt = t;
      const p0 = nmd('監視用PC');
      if (T.pcMovedAt == null && p0 && !(peerOf(p0) && peerOf(p0).name === 'DVR（旧）')) T.pcMovedAt = t;
      places.forEach((p, i) => { if (!dvrRec(p) && !nvRec(i)) T.loss[i] += dt; });
    };
    const kinds = req.list.map((c) => c.kind);
    sc.situation = `この拠点では、アナログカメラ ${n} 台を同軸ケーブルで DVR（アナログ録画機）につないで録画し、事務所の監視用PC で DVR の映像を見ています。DVR とカメラが古くなったので、カメラを IP カメラに、録画機を NVR に入れ替えます。お客様から「工事のあいだも、録画が止まる時間（映像のロス）をできるだけ少なくしてほしい」という依頼がありました。`;
    sc.conditions = ['新しい IP カメラは、今のアナログカメラと同じ場所に付けます（LAN ケーブルは 100 m まで）。', '監視用PC は、いま DVR の LAN ポートに直接つないでいます。工事のあとは NVR の画面を見られるようにします。', 'NVR にたまった録画データを、つなぎ替えのときにお客様と共有する作業は、このシミュレーションでは扱いません（説明だけ）。', '録画機は、登録したカメラに 20 秒ごとに接続を確かめます。'];
    sc.docs = [
      { t: '要件書（お客様の要望）', head: ['項目', '内容'], rows: reqRows(req).filter((r) => !/^時刻|^セキュリティ/.test(r[0])).concat([['工事中', '録画が止まる時間（映像のロス）をできるだけ少なくする']]) },
      { t: '今の構成', head: ['機器', '状態'], rows: [['DVR（旧）', `192.168.10.199/24・アナログカメラ ${n} 台を録画中（${pw === 'dc' ? 'カメラの電源は DC 電源ユニットから別配線' : 'カメラの電源は DVR から同軸給電（PoC）'}）`], ['監視用PC', '192.168.10.50/24・DVR の LAN ポートに直接つないで映像を見ている']] },
      { t: 'アドレス計画（新しい構成）', head: ['機器', '設定'], rows: req.list.map((c, i) => [`${KIND_N[c.kind]}（${placeN(c.place)}）`, `${ipOf(i)}/24（固定）`]).concat([['NVR', '192.168.10.200/24（固定）'], ['監視用PC', '192.168.10.50/24（そのまま）']]) },
      calcDoc(req),
    ];
    const kindOk = (i) => cams().some((c) => placeId(c) === places[i] && c.item === kinds[i] && camOn(c));
    const memo = {};
    const sticky = (k, f) => () => memo[k] || (memo[k] = !!f());
    const fmt = (i) => `${placeN(places[i])} ${secs(T.loss[i])} 秒`;
    E.goalsList = [
      { t: 'IP カメラと NVR に入れ替える', subs: [
        [`要件（台数・保存日数・予算）に合う NVR が ${RACK_N()} にある`, () => nvrs().some((d) => d.item === req.nvr && placeId(d) === 'rack')],
        ...req.list.map((c, i) => [`${placeN(c.place)}：${KIND_N[c.kind]}（${ipOf(i)}）が NVR で録画されている`, () => kindOk(i) && nvRec(i)]),
        ['アナログカメラと DVR（旧）を取り外した', () => !nmd('DVR（旧）') && !S.devs.some((d) => d.type === 'acam')],
      ], hints: ['IP カメラは PoE スイッチから給電し、NVR が RTSP（TCP 554）で録画します。アナログカメラは DVR が録画しています。', '見る場所：要件書・インベントリの「📖 カタログ」・アドレス計画。NVR の「録画するカメラ」の状態の表。', `PoE スイッチと ${NL.ITEMS[req.nvr].short}（192.168.10.200）を ${RACK_N()} に置き、IP カメラを各場所に付けてアドレス計画どおりに設定し、NVR に登録します。録画できたのを確かめてから、その場所のアナログカメラを外します。`] },
      { t: '監視用PC から NVR を見られるようにする', subs: [
        ['監視用PC が、DVR ではなく新しいネットワーク（スイッチ）につながっている', () => { const p0 = nmd('監視用PC'); return !!p0 && linkOk(p0) && !!peerOf(p0) && peerOf(p0).type === 'switch'; }],
        ['監視用PC → NVR の画面（HTTPS・TCP 443）に接続できる（通信テストのポート疎通）', sticky('https', () => { const p0 = nmd('監視用PC'); const t = p0 && p0.lastTest; return !!t && t.kind === 'port' && t.ok && t.dst === ip2n('192.168.10.200') && +t.port === 443; })],
      ], hints: ['監視用PC は、いまは DVR の LAN ポートに直接つながっています。NVR は新しいスイッチの先にあります。', '見る場所：「今の構成」と監視用PC のつながっている先。', '全カメラが NVR で録画できるようになってから、監視用PC のケーブルを DVR から PoE スイッチにつなぎ替え、通信テストで 192.168.10.200 の TCP 443 を確かめます。実際の現場では、このとき NVR にたまった録画をお客様と共有します（シミュレーションでは扱いません）。'] },
      { t: '映像のロスを少なくする（作業の段取り）', subs: [
        [() => (T.dvrGoneAt != null && (T.allNvrAt == null || T.allNvrAt > T.dvrGoneAt) ? '✕ 全カメラを NVR で録画できるようになる前に、DVR を外しました（「この問題を最初から」でやり直せます）' : 'DVR は、全カメラを NVR で録画できるようになってから外した'), () => T.dvrGoneAt != null && T.allNvrAt != null && T.allNvrAt <= T.dvrGoneAt],
        [() => (T.pcMovedAt != null && (T.allNvrAt == null || T.allNvrAt > T.pcMovedAt) ? '✕ 全カメラが NVR に移る前に、監視用PC を DVR から外しました（そのあいだお客様が映像を見られません）' : '監視用PC のつなぎ替えは、全カメラが NVR に移ってから'), () => T.pcMovedAt != null && T.allNvrAt != null && T.allNvrAt <= T.pcMovedAt],
        [() => `映像のロス（DVR でも NVR でも録画されていなかった時間）：${places.map((p, i) => fmt(i)).join('・')}（どのカメラも ${LOSS_OK} 秒以内なら達成）`, () => T.dvrGoneAt != null && T.loss.every((x) => secs(x) <= LOSS_OK)],
      ], hints: ['アナログカメラを外すと、その場所は DVR で録画されなくなります。NVR で録画が始まるまでのあいだが「映像のロス」です。', 'IP カメラは、アナログカメラを外す前に付けて、NVR で録画できるようにしておけます（同じ場所に 2 台あってよい）。DVR は最後まで動かしておきます。', '① PoE スイッチ・NVR を置いて設定 ② 1 台ずつ：IP カメラを付けて設定 → NVR に登録 → 録画を確かめる → アナログカメラを外す ③ 全台済んだら監視用PC をスイッチにつなぎ替え ④ DVR（と DC 電源ユニット）を撤去。'] },
    ];
  }

  // 旧構成（PoE 非対応の L2 スイッチ＋カメラごとのインジェクタ）を、PoE スイッチ 1 台にまとめる
  function buildMigrate(sc, R) {
    const req = genReq(R, { maxDist: 100, maxCams: 3, noPtz: true, afOnly: true, addr: 'static', time: 'sntp' });
    E.req = req;
    buildSite(req, { cfg: true, oldSwitch: true });
    inv([{ item: 'poesw', n: 1 }, { item: 'utp', n: req.list.length + 3 }]);
    sc.situation = `この拠点は、PoE に対応していない L2 スイッチと、カメラごとの PoE インジェクタで組まれています。お客様から「機器を減らして、ラックをすっきりさせたい」という要望がありました。PoE スイッチ 1 台にまとめ、インジェクタを撤去します。`;
    sc.conditions = ['カメラ・録画機・SNTP サーバの設定は変えません。', '旧 L2 スイッチとインジェクタは取り外してインベントリに戻します。'];
    sc.docs = [{ t: '今の構成', head: ['機器', '内容'], rows: [['L2スイッチ（旧）', 'PoE 非対応。録画機・SNTP サーバ・各インジェクタをつないでいる'], ['インジェクタ', `カメラ ${req.list.length} 台に 1 台ずつ（802.3af で給電）`], ['カメラ', req.list.map((c, i) => `${camName(c, i, req)} ${camIp(req, i)}`).join('、')]] }, { t: 'アドレス計画', head: ['機器', '設定'], rows: planRows(req) }];
    E.goalsList = [
      { t: 'PoE スイッチ 1 台にまとめる', subs: [
        [`PoE スイッチが ${RACK_N()} にある`, () => S.devs.some((d) => d.item === 'poesw' && placeId(d) === 'rack')],
        ['旧 L2 スイッチとインジェクタをすべて取り外した', () => !S.devs.some((d) => d.item === 'switch' || d.type === 'injector')],
        ['全カメラが PoE スイッチから直接給電されている', () => cams().length === req.list.length && cams().every((d) => camOn(d) && peerOf(d) && peerOf(d).item === 'poesw')],
      ], hints: ['PoE スイッチは、データと電力を同じ LAN ケーブルで送れます。インジェクタは要らなくなります。', '見る場所：各カメラの「状態」（どこから給電されているか）と、配線。', `PoE スイッチを ${RACK_N()} に置き、録画機・SNTP サーバ・各カメラを PoE スイッチにつなぎ替えます。旧 L2 スイッチとインジェクタは取り外します。`] },
      { t: '入れ替えたあとも、今までどおり動く', subs: [['録画機が全カメラを録画できている', () => recAllOk(nvrs()[0])], ['全カメラと録画機の時刻が合っている', () => allSynced()]], hints: ['設定は変えていないので、つなぎ直せば元どおり動くはずです。', '見る場所：録画機の「録画（カメラの登録）」と、各機器の時刻。', '全機器が PoE スイッチにつながっていれば、録画と時刻同期は自動で戻ります（録画機の「今すぐ接続を確認」で早く確かめられます）。'] },
    ];
  }

  const TROUBLE_DOCS = [
    { t: 'あるべき設定（設計書）', head: ['機器', 'アドレス・設定'], rows: [
      ['拠点ルータ', 'LAN 192.168.10.1/24 ／ WAN 203.0.113.2/30（事業者側 203.0.113.1）'],
      ['拠点ルータの経路', 'デフォルトルート 0.0.0.0/0 → ネクストホップ 203.0.113.1'],
      ['拠点ルータの機能', 'NAT 有効 ／ ファイアウォールのルールなし ／ DHCP サーバ有効（NTP サーバのオプション 192.168.10.5）'],
      ['カメラA', '192.168.10.11/24（固定）・SNTP サーバ 192.168.10.5'],
      ['カメラB', 'DHCP で取得（アドレスと SNTP サーバをルータから受け取る）・光ファイバー経由（スイッチ・メディアコンバータとも 1000BASE-SX）'],
      ['カメラC', '192.168.10.12/24（固定）・SNTP サーバ 192.168.10.5・RTSP（TCP 554）で待ち受け'],
      ['録画機', '192.168.10.200/24（固定）・録画するカメラ 192.168.10.11 と 192.168.10.12（RTSP）'],
      ['制御コントローラ', '192.168.10.20/24（固定）・SNTP サーバ 192.168.10.5・管理サーバ 198.51.100.10（TCP 443）'],
      ['オンプレ SNTP サーバ', '192.168.10.5/24（UDP 123 で待ち受け）'],
      ['全機器のゲートウェイ', '192.168.10.1'],
    ] },
    { t: '切り分けの手順書', head: ['順番', '確かめること'], rows: [['①', 'ランプ・ケーブル・ポートの有効／無効・光の両端のモジュール'], ['②', 'IP アドレス・マスク（ほかの機器と重なっていないか）'], ['③', 'ゲートウェイ・SNTP サーバの設定'], ['④', 'ルータの経路・NAT・ファイアウォール・DHCP'], ['⑤', 'ポート（待ち受け）'], ['⑥', '録画機に登録したカメラ']] },
  ];
  // 障害の一覧。aff は症状（A=カメラA の時刻／B=カメラB の時刻／C=コントローラの時刻／S=管理サーバへの定期通信）
  const FAULTS = [
    { id: 'a_cable', aff: 'Aa', t: () => 'カメラA のケーブルが抜けていた', fix: 'カメラA とスイッチの間のケーブルをタップし、「挿す」を押します。', ok: () => linkOk(nmd('カメラA')) },
    { id: 'a_ip', aff: 'Aa', t: (v) => `カメラA の IP アドレスが ${v.aip} になっていた（別のネットワーク）`, fix: 'カメラA を選び、IP アドレスを設計書のとおり 192.168.10.11 にして「設定を適用」を押します。', ok: () => cfgIs(nmd('カメラA'), 'ip', '192.168.10.11') },
    { id: 'a_sntp', aff: 'A', t: (v) => `カメラA の SNTP サーバが ${v.asntp} になっていた`, fix: 'カメラA を選び、SNTP サーバを 192.168.10.5 にして「設定を適用」を押します。', ok: () => cfgIs(nmd('カメラA'), 'sntp', '192.168.10.5') },
    { id: 'c_gw', aff: 'S', t: (v) => `制御コントローラのゲートウェイが ${v.cgw} になっていた`, fix: '制御コントローラを選び、デフォルトGW を 192.168.10.1 にして「設定を適用」を押します。', ok: () => cfgIs(nmd('制御コントローラ'), 'gw', '192.168.10.1') },
    { id: 'c_port', aff: 'CS', t: () => '制御コントローラがつながるスイッチのポートが「無効」になっていた', fix: 'PoEスイッチ1 を選び、ポートの一覧で制御コントローラのつながるポートを「有効化」します。', ok: () => linkOk(nmd('制御コントローラ')) },
    { id: 'fiber', aff: 'B', t: () => 'スイッチとメディアコンバータの間の光ファイバーが抜けていた', fix: 'PoEスイッチ1 とメディアコンバータ1 の間の光ファイバーをタップし、「挿す」を押します。', ok: () => { const m = nmd('メディアコンバータ1'); return !!m && linkedTo(m, ['poesw', 'switch']); } },
    { id: 'r_def', aff: 'S', t: () => '拠点ルータにデフォルトルートがなかった', fix: '拠点ルータを選び、「経路を追加」に 宛先ネットワーク 0.0.0.0・マスク /0・ネクストホップ 203.0.113.1 を入れて「追加」を押します。', ok: () => !!nmd('拠点ルータ') && nmd('拠点ルータ').hasDefault('203.0.113.1') },
    { id: 'r_fw', aff: 'S', t: () => '拠点ルータのファイアウォールに TCP 443 を遮断（DROP）するルールがあった', fix: '拠点ルータを選び、ファイアウォールの TCP 443・DROP のルールを「削除」します。', ok: () => { const r = nmd('拠点ルータ'); return !!r && !r.fw.rules.some((x) => x.action === 'DROP' && x.proto === 'tcp' && +x.port === 443); } },
    { id: 'r_nat', aff: 'S', t: () => '拠点ルータの NAT が無効になっていた（送信元がプライベートアドレスのまま外へ出ていた）', fix: '拠点ルータを選び、NAT（NAPT）の「内側→外側の通信で送信元をWAN側アドレスに変換する」にチェックを入れます。', ok: () => !!nmd('拠点ルータ') && nmd('拠点ルータ').nat.on },
    { id: 'r_wan', aff: 'S', t: () => '拠点ルータの WAN 側のケーブル（ONU との間）が抜けていた', fix: '拠点ルータと ONU の間のケーブルをタップし、「挿す」を押します。', ok: () => !!nmd('拠点ルータ') && nmd('拠点ルータ').portUp(1) },
    { id: 'r_dhcp', aff: 'B', t: () => '拠点ルータの DHCP サーバが無効だった（カメラB が 169.254 になっていた）', fix: '拠点ルータを選び、「DHCP サーバ機能を有効にする」にチェックを入れます。次にカメラB を選び、「DHCP を今すぐ再取得」を押します。', ok: () => !!nmd('拠点ルータ') && nmd('拠点ルータ').dhcp.on },
    { id: 'r_dntp', aff: 'B', t: (v) => `拠点ルータの DHCP で配る NTP サーバが ${v.dntp} になっていた`, fix: '拠点ルータを選び、DHCP サーバの「NTPサーバ（オプション42）」を 192.168.10.5 にします。次にカメラB を選び、「DHCP を今すぐ再取得」を押して、新しい設定を受け取らせます。', ok: () => { const r = nmd('拠点ルータ'); return !!r && ip2n(String(r.dhcp.ntp || '').trim()) === ip2n('192.168.10.5'); } },
    { id: 'n_closed', aff: 'ABC', t: () => 'SNTP サーバが UDP 123 で待ち受けていなかった（CLOSED）', fix: 'オンプレSNTPサーバを選び、「ポート番号（待ち受け状態）」の UDP 123 を OPEN にします。', ok: () => !!nmd('オンプレSNTPサーバ') && nmd('オンプレSNTPサーバ').svc['udp/123'] === 'open' },
    { id: 'n_cable', aff: 'ABC', t: () => 'SNTP サーバのケーブルが抜けていた', fix: 'オンプレSNTPサーバとスイッチの間のケーブルをタップし、「挿す」を押します。', ok: () => linkOk(nmd('オンプレSNTPサーバ')) },
    { id: 'n_ip', aff: 'ABC', t: (v) => `SNTP サーバの IP アドレスが ${v.nip} になっていた`, fix: 'オンプレSNTPサーバを選び、IP アドレスを設計書のとおり 192.168.10.5 にして「設定を適用」を押します。', ok: () => cfgIs(nmd('オンプレSNTPサーバ'), 'ip', '192.168.10.5') },
    // v7.2（Issue #7）：録画のまわりと光の区間の原因を追加
    { id: 'v_cable', aff: 'ac', t: () => '録画機のケーブルが抜けていた', fix: '録画機とスイッチの間のケーブルをタップし、「挿す」を押します。', ok: () => linkOk(nmd('録画機')) },
    { id: 'v_ip', aff: 'ac', t: (v) => `録画機の IP アドレスが ${v.vip} になっていた（別のネットワーク）`, fix: '録画機を選び、IP アドレスを設計書のとおり 192.168.10.200 にして「設定を適用」を押します。', ok: () => cfgIs(nmd('録画機'), 'ip', '192.168.10.200') },
    { id: 'v_reg', aff: 'c', t: (v) => `録画機に登録したカメラC の IP アドレスが ${v.vreg} になっていた`, fix: '録画機を選び、「録画するカメラ」の 2 行目を 192.168.10.12 にして「登録を保存」を押します。', ok: () => { const d = nmd('録画機'); return !!d && String(d.cfg.cams || '').split(/\s+/).includes('192.168.10.12'); } },
    { id: 'k_rtsp', aff: 'c', t: () => 'カメラC の RTSP（TCP 554）が待ち受けていなかった（CLOSED）', fix: 'カメラC を選び、「ポート番号（待ち受け状態）」の TCP 554 を OPEN にします。', ok: () => !!nmd('カメラC') && nmd('カメラC').svc['tcp/554'] === 'open' },
    { id: 'k_dup', aff: 'c', t: () => 'カメラC の IP アドレスが、カメラA と同じ 192.168.10.11 になっていた（IP アドレスの重複）', fix: 'カメラC を選び、IP アドレスを設計書のとおり 192.168.10.12 にして「設定を適用」を押します。', ok: () => cfgIs(nmd('カメラC'), 'ip', '192.168.10.12') },
    { id: 'mc_sfp', aff: 'B', t: () => 'メディアコンバータ1 の SFP モジュールが 1000BASE-LX だった（スイッチ側は SX。波長が合わない）', fix: 'メディアコンバータ1 を選び、SFP スロットのモジュールを 1000BASE-SX に替えます。', ok: () => { const m = nmd('メディアコンバータ1'); return !!m && m.ports[0].sfp === 'sx' && linkOk(nmd('カメラB')); } },
  ];
  E.FAULTS = FAULTS;
  // ---------- 顧客LANとの接続：顧客の事務所の監視用PCから、カメラ LAN の録画機を見られるようにする ----------
  // 顧客の機器（顧客ルータ・顧客スイッチ・監視用PC）は、顧客ルータに経路を足すことだけが許されている
  const { parsePrefix } = NL.u;
  const hasRoute = (r, net, p, nh) => !!r && r.routes.some((x) => ip2n(x.dst) === ip2n(net) && parsePrefix(x.mask) === p && ip2n(x.nh) === ip2n(nh));
  // mode：'route'（つないだあとで見られない：原因探し）／'overlap'（アドレスが重なる：カメラ LAN を付け替えてからつなぐ）
  function buildCust(sc, R, mode) {
    const overlap = mode === 'overlap';
    E.variant = overlap ? 'overlap' : 'route';
    const req = genReq(R, { addr: 'static', time: 'sntp', maxCams: 3 }); E.req = req;
    const s0 = buildSite(req, { cfg: true });
    const cust = overlap ? '192.168.10' : '192.168.1';
    const camNet = overlap ? '192.168.20' : '192.168.10';
    // 経路の問題では、経路の不足に加えて 0〜2 個の原因を入れる
    const pool = ['n_gw', 'w_ip', 'w_cable'];
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    const F = new Set(overlap ? [] : ['c_route'].concat(pool.slice(0, Math.floor(R() * 3))));
    E.faults = [...F];
    const rt = mk('router', ...rk(3), { name: '拠点ルータ', nat: false, ifs: [{ ip: '192.168.10.1', mask: '255.255.255.0', nat: '' }, { ip: overlap ? '' : F.has('w_ip') ? '192.168.2.254' : '192.168.1.254', mask: '255.255.255.0', nat: '' }], routes: [], fw: [], dhcp: { on: false } });
    const csw = mk('switch', ...rk(4), { name: '顧客スイッチ' });
    const crt = mk('router', ...rk(5), { name: '顧客ルータ', nat: false, ifs: [{ ip: cust + '.1', mask: '255.255.255.0', nat: '' }, { ip: '', mask: '255.255.255.0', nat: '' }], routes: [], fw: [], dhcp: { on: false } });
    const pc = mk('laptop', ...inPlace('office', 'c'), { name: '監視用PC', cfg: { mode: 'static', ip: cust + '.50', mask: '255.255.255.0', gw: cust + '.1', sntp: '' } });
    wire(rt, s0.sw, 'utp', true, 0); wire(rt, csw, 'utp', !F.has('w_cable'), 1); wire(crt, csw, 'utp', true, 0); wire(pc, csw);
    if (F.has('n_gw')) s0.nvr.cfg.gw = '';
    inv([{ item: 'utp', n: 2 }]);
    const nvrIp = `${camNet}.200`, wanIp = `${cust}.254`;
    // 監視用PC からの到達（一度届いたら達成のまま）
    const memo = {};
    const sticky = (k, f) => () => memo[k] || (memo[k] = !!f());
    const pcPing = sticky('ping', () => { const p = nmd('監視用PC'); return !!p && !!S.flags['ping:' + p.id + '>' + ip2n(nvrIp)]; });
    const pcHttps = sticky('https', () => { const p = nmd('監視用PC'); const t = p && p.lastTest; return !!t && t.kind === 'port' && t.ok && t.dst === ip2n(nvrIp) && +t.port === 443; });
    const docsNet = { t: 'ネットワークの資料', head: ['ネットワーク・機器', 'アドレス'], rows: [
      ['顧客 LAN（お客様のネットワーク）', `${cust}.0/24`], ['顧客ルータ（顧客 LAN の GW）', `${cust}.1`], ['監視用PC（顧客の事務所）', `${cust}.50`],
      ['拠点ルータの顧客 LAN 側（お客様から割り当て）', `${wanIp}/24`],
      ['カメラ LAN', `${camNet}.0/24（拠点ルータ ${camNet}.1 が GW）`], ['録画機', nvrIp], ['SNTP サーバ', `${camNet}.5`],
    ], note: '顧客の機器（顧客ルータ・顧客スイッチ・監視用PC）で変えてよいのは、「顧客ルータに経路を追加すること」だけです。' };
    if (!overlap) {
      sc.situation = `カメラ LAN（${camNet}.0/24）を、お客様の事務所の LAN（${cust}.0/24）につなぎました。ところが、事務所の監視用PC から録画機（${nvrIp}）の画面が見られないと連絡がありました。原因を見つけて直します。`;
      sc.conditions = ['カメラの録画と時刻同期は、今も問題なく動いています。', `原因は ${F.size} つあります。`];
      sc.docs = [docsNet];
      const FX = {
        c_route: ['顧客ルータに、カメラ LAN（192.168.10.0/24）への経路がなかった', () => hasRoute(nmd('顧客ルータ'), '192.168.10.0', 24, wanIp), `顧客ルータを選び、「経路を追加」に 宛先ネットワーク 192.168.10.0・マスク /24・ネクストホップ ${wanIp}（拠点ルータの顧客 LAN 側）を入れて「追加」を押します。`],
        n_gw: ['録画機のデフォルトゲートウェイが空欄だった（返事を顧客 LAN に返せない）', () => cfgIs(nvrs()[0], 'gw', '192.168.10.1'), '録画機を選び、デフォルトGW を 192.168.10.1（拠点ルータ）にして「設定を適用」を押します。'],
        w_ip: [`拠点ルータの顧客 LAN 側の IP が 192.168.2.254 になっていた（顧客 LAN の外）`, () => { const r = nmd('拠点ルータ'); return !!r && r.ifs[1].ip === ip2n(wanIp) && r.ifs[1].prefix === 24; }, `拠点ルータを選び、インターフェースの WAN を ${wanIp}・255.255.255.0 にして「インターフェース設定を適用」を押します。`],
        w_cable: ['拠点ルータと顧客スイッチの間のケーブルが抜けていた', () => { const r = nmd('拠点ルータ'); return !!r && r.portUp(1); }, '拠点ルータと顧客スイッチの間のケーブルをタップし、「挿す」を押します。'],
      };
      E.goalsList = [
        { t: '監視用PC から録画機を見られるようにする', subs: [[`監視用PC → 録画機（${nvrIp}）へ Ping が届く`, pcPing], ['監視用PC → 録画機の設定画面（HTTPS・TCP 443）に接続できる（通信テストのポート疎通）', pcHttps]], hints: ['行き（監視用PC → 録画機）と帰り（録画機 → 監視用PC）の両方の道があるか考えます。監視用PC は、別のネットワーク宛てを顧客ルータ（GW）に渡します。', '見る場所：監視用PC から Ping してログでどこで止まるか。顧客ルータのルーティングテーブル、拠点ルータのインターフェース、録画機のゲートウェイ。', '下の「原因」の「障害のヒント」で、原因を 1 件ずつ確かめられます。'] },
        { t: '録画と時刻同期は今までどおり動く', subs: [['録画機が全カメラを録画できている', () => recAllOk(nvrs()[0])], ['全カメラと録画機が同期済', () => allSynced()]], hints: ['カメラ LAN の中の設定は、つなぐ前から動いていました。', '見る場所：録画機の「録画（カメラの登録）」。', 'カメラ LAN 側の設定を変えすぎていなければ、そのまま動きます。'] },
        { t: '原因（見つけて直したもの）', found: true, subs: [...F].map((k) => FX[k]) },
      ];
      return;
    }
    // アドレスが重なる：カメラ LAN を 192.168.20.0/24 に変えてからつなぐ
    sc.situation = `カメラ LAN を、お客様の事務所の LAN につなぎます。ところが、お客様の LAN も 192.168.10.0/24 で、カメラ LAN と同じアドレスでした。このままでは、どちら宛てかを区別できず、ルータでつなげません。カメラ LAN を 192.168.20.0/24 に変えてからつなぎ、監視用PC から録画機を見られるようにします。`;
    sc.conditions = ['カメラ LAN の機器は、下の「新しいアドレス計画」のとおりに変えます。', '拠点ルータと顧客スイッチの間のケーブルはつないであります（拠点ルータの顧客 LAN 側は、まだ IP がありません）。'];
    const camIps = req.list.map((c, i) => `${camNet}.${req.base + i}`);
    sc.docs = [docsNet, { t: '新しいアドレス計画（カメラ LAN）', head: ['機器', '今', '新しい'], rows: [['拠点ルータの LAN 側', '192.168.10.1/24', `${camNet}.1/24`], ['SNTP サーバ', '192.168.10.5', `${camNet}.5`], ['録画機', '192.168.10.200', `${nvrIp}（GW ${camNet}.1、登録するカメラも新しい IP に）`]].concat(req.list.map((c, i) => [camName(c, i, req), camIp(req, i), `${camIps[i]}（GW ${camNet}.1、SNTP ${camNet}.5）`])) }];
    const inNet = (d) => !!d && d.src === 'static' && netOf(d.ip, 24) === ip2n(camNet + '.0') && cfgIs(d, 'gw', camNet + '.1');
    E.goalsList = [
      { t: 'カメラ LAN を 192.168.20.0/24 に変える', subs: [
        [`拠点ルータの LAN 側が ${camNet}.1/24`, () => { const r = nmd('拠点ルータ'); return !!r && r.ifs[0].ip === ip2n(camNet + '.1') && r.ifs[0].prefix === 24; }],
        ['カメラ・録画機・SNTP サーバが新しいアドレス（GW も新しく）', () => cams().concat(nvrs()).every(inNet) && inNet(nmd('SNTPサーバ'))],
        ['録画機が全カメラを録画できている', () => recAllOk(nvrs()[0])],
        ['全カメラと録画機が同期済', () => allSynced()],
      ], hints: ['ネットワークの番号を変えるときは、その中の全機器（ルータの LAN 側・ゲートウェイ・SNTP サーバの指定・録画機の登録）をそろえて変えます。', '見る場所：手元の資料の「新しいアドレス計画」と、各機器の設定欄。', `拠点ルータの LAN 側を ${camNet}.1/24 に。SNTP サーバを ${camNet}.5、録画機を ${nvrIp}（GW ${camNet}.1・SNTP ${camNet}.5・登録カメラ ${camIps.join('、')}）、各カメラを計画の IP（GW ${camNet}.1・SNTP ${camNet}.5）にします。`] },
      { t: '顧客 LAN とつないで、監視用PC から録画機を見られるようにする', subs: [
        [`拠点ルータの顧客 LAN 側が ${wanIp}/24`, () => { const r = nmd('拠点ルータ'); return !!r && r.ifs[1].ip === ip2n(wanIp) && r.ifs[1].prefix === 24; }],
        [`顧客ルータに、${camNet}.0/24 → ${wanIp} の経路がある`, () => hasRoute(nmd('顧客ルータ'), camNet + '.0', 24, wanIp)],
        [`監視用PC → 録画機（${nvrIp}）へ Ping が届く`, pcPing],
        ['監視用PC → 録画機の設定画面（HTTPS・TCP 443）に接続できる（通信テストのポート疎通）', pcHttps],
      ], hints: ['拠点ルータは、カメラ LAN と顧客 LAN の 2 つのネットワークにつながります。顧客ルータには、カメラ LAN へはどこに渡せばよいかを教えます。', '見る場所：拠点ルータのインターフェース（WAN を顧客 LAN 側として使う）と、顧客ルータのルーティングテーブル。', `拠点ルータの WAN を ${wanIp}・255.255.255.0 に。顧客ルータに 宛先 ${camNet}.0・マスク /24・ネクストホップ ${wanIp} の経路を追加します。監視用PC から ${nvrIp} へ Ping と TCP 443 のポート疎通で確かめます。`] },
    ];
  }

  // ---------- クラウドで複数拠点：各店のカメラを、クラウド録画サービスにまとめる（SPEC §3.7）----------
  // どの店も LAN は 192.168.10.0/24（NAT で外へ出るので重なってよい）。カメラから外向きに HTTPS（TCP 443）で接続する
  const CLOUD_IP = '198.51.100.20';
  // mode：'design'（各店を新しく組む）／'move'（本店の録画機をやめてクラウドへ移す）／'trouble'（つながらない店の原因探し）
  function buildCloud(sc, R, mode) {
    const pick = (a) => a[Math.floor(R() * a.length)];
    const nS = mode === 'design' ? 2 : 2 + Math.floor(R() * 2);
    const SITES = [['A', '本店'], ['B', '駅前店'], ['C', '郊外店']].slice(0, nS);
    E.req = { layout: null, sites: nS, list: [], ipList: [] };
    E.variant = 'cloud';
    const pl = SITES.map(([k, n], i) => ({ id: 'site' + k, name: `${n}（拠点 ${k}）`, x: 24, y: 56 + i * 229, w: 812, h: 218 }));
    NL.places = pl.concat([Object.assign({}, NL._sc.PLACES.cloud)]);
    NL.dists = {}; NL.compass = false; NL.cloudCams = true;
    NL.zoneLabel = `${SITES.map((x) => x[1]).join('・')}（店ごとの拠点LAN・プライベートアドレス）`;
    const gw = NL.add('cloudgw', { name: 'クラウド側GW（ISP網）', x: 1000, y: 140, fixed: true, place: 'cloud', ifnames: SITES.map(([k]) => 'WAN-' + k).concat(['DC']), ifs: SITES.map((x, i) => ({ ip: `203.0.113.${i * 4 + 1}`, mask: '255.255.255.252' })).concat([{ ip: '198.51.100.1', mask: '255.255.255.0' }]) });
    const csw = NL.add('switch', { name: 'クラウド内スイッチ', x: 1060, y: 380, fixed: true, place: 'cloud', ports: 4 });
    NL.connect(gw, csw, 'dc', true, nS, null, { fixed: true });
    const svc = NL.add('mgmt', { name: 'クラウド録画サービス', x: 1060, y: 600, fixed: true, place: 'cloud', cfg: { mode: 'static', ip: CLOUD_IP, mask: '255.255.255.0', gw: '198.51.100.1' } });
    NL.connect(svc, csw, 'dc', true, null, null, { fixed: true });
    // 原因（切り分けのとき）：1〜3 個を、ランダムな店に入れる
    const POOL = ['s_def', 's_nat', 's_fw', 's_gw', 's_wan'];
    for (let i = POOL.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [POOL[i], POOL[j]] = [POOL[j], POOL[i]]; }
    const F = mode === 'trouble' ? POOL.slice(0, 1 + Math.floor(R() * 3)).map((id) => ({ id, site: SITES[Math.floor(R() * nS)][0] })) : [];
    const has = (id, k) => F.some((f) => f.id === id && f.site === k);
    const camsBy = {}, nCam = {};
    const wanOf = (i) => `203.0.113.${i * 4 + 2}`, ispOf = (i) => `203.0.113.${i * 4 + 1}`;
    SITES.forEach(([k, n], i) => {
      const y = pl[i].y + 120;
      const onu = NL.add('onu', { item: 'onu', name: `ONU（${n}）`, x: 760, y, fixed: true, place: 'site' + k });
      NL.connect(onu, gw, 'carrier', true, 1, i, { fixed: true });
      nCam[k] = 1 + Math.floor(R() * 2);
      camsBy[k] = [];
      if (mode === 'design') return; // 新規：ルータ・スイッチ・カメラは学習者が置く
      const rt = mk('router', 590, y, { name: `ルータ（${n}）`, nat: !has('s_nat', k), ifs: [{ ip: '192.168.10.1', mask: '255.255.255.0', nat: 'inside' }, { ip: wanOf(i), mask: '255.255.255.252', nat: 'outside' }], routes: has('s_def', k) ? [] : [{ dst: '0.0.0.0', mask: '0.0.0.0', nh: ispOf(i) }], fw: has('s_fw', k) ? [{ proto: 'tcp', port: 443, action: 'DROP' }] : [], dhcp: { on: false } });
      const sw = mk('poesw', 420, y, { name: `PoEスイッチ（${n}）` });
      wire(rt, sw, 'utp', true, 0); wire(rt, onu, 'utp', !has('s_wan', k), 1, 0);
      const local = mode === 'move' && k === 'A';
      for (let j = 0; j < nCam[k]; j++) {
        const kind = pick(['dome', 'bullet', 'camera', 'fisheye']);
        const bad = has('s_gw', k) && j === 0;
        const c = mk(kind, 110 + j * 150, y, { name: `カメラ${k}${j + 1}（${n}）`, cfg: st(`192.168.10.${11 + j}`, bad ? '192.168.10.254' : '192.168.10.1', { sntp: '', mgmt: local ? '' : CLOUD_IP }) });
        wire(c, sw); camsBy[k].push(c.name);
      }
      if (local) { const nv = mk('nvr4', 300, y - 70, { name: '録画機（本店）', cfg: st('192.168.10.200', '192.168.10.1', { sntp: '', cams: camsBy[k].map((x, j) => `192.168.10.${11 + j}`).join('\n') }) }); wire(nv, sw); }
    });
    E.faults = F.map((f) => f.id + ':' + f.site);
    const sN = (k) => SITES.find((x) => x[0] === k)[1];
    const siteDoc = { t: '各店の資料', head: ['店', 'LAN', 'インターネット側（WAN）'], rows: SITES.map(([k, n], i) => [`${n}（拠点 ${k}）`, `192.168.10.0/24（ルータ 192.168.10.1・カメラ 192.168.10.11〜${mode === 'design' ? `・カメラ ${nCam[k]} 台` : ''}）`, `${wanOf(i)}/30（事業者側 ${ispOf(i)}。インターネットへはここへ渡す）`]) };
    const cloudDoc = { t: 'クラウド録画サービス', head: ['項目', '値'], rows: [['接続先', `${CLOUD_IP}（HTTPS・TCP 443）`], ['つなぎ方', 'カメラから外向きに接続する（クラウドからカメラへは接続しない）'], ['ルータに必要なもの', 'デフォルトルート（事業者側へ）・NAT・TCP 443 を通すこと']] };
    sc.docs = [siteDoc, cloudDoc];
    const camOk = (cn) => () => { const c = nmd(cn); return !!c && cfgIs(c, 'mgmt', CLOUD_IP) && c.mgmtOk === true; };
    const HINTS = ['カメラにクラウドの接続先を設定すると、定期的に TCP 443 で接続します。つながらないときは、どこで止まるかをログで見ます。', '見る場所：カメラの「クラウドの接続先 IP」とゲートウェイ、店のルータの経路・NAT・ファイアウォール、ONU との配線。', `各カメラの「クラウドの接続先 IP」を ${CLOUD_IP} にして「設定を適用」→「今すぐ送信」。つながらない店は、原因の障害のヒントで確かめます。`];
    if (mode === 'design') {
      inv([{ item: 'router', n: nS, preset: { nat: false, ifs: [{ ip: '', mask: '255.255.255.0', nat: 'inside' }, { ip: '', mask: '255.255.255.252', nat: 'outside' }], routes: [], fw: [], dhcp: { on: false } }, note: '工場出荷時（アドレス・経路なし・NAT 無効）' }, { item: 'poesw', n: nS }, { item: 'dome', n: SITES.reduce((a, [k]) => a + nCam[k], 0) }, { item: 'utp', n: SITES.reduce((a, [k]) => a + nCam[k] + 2, 0) }]);
      sc.situation = `${SITES.map((x) => x[1]).join('・')}に防犯カメラを新しく入れ、クラウド録画サービス（${CLOUD_IP}）でまとめて録画します。各店には光回線の ONU だけが来ています。店ごとにルータ・PoE スイッチ・カメラ（店内の天井に付けるドームカメラ）を設置して、カメラがクラウドへつながるように設定します。`;
      sc.conditions = ['どの店も LAN は 192.168.10.0/24 にします。各店のルータの NAT（NAPT）で外へ出るので、店どうしでアドレスが重なっていてもかまいません。', 'インターネット側（WAN）のアドレスは、手元の資料のとおり事業者から割り当てられています。'];
      E.goalsList = SITES.map(([k, n], i) => ({ t: `${n}：ルータを設定し、全カメラをクラウドにつなぐ`, subs: [
        [`${n}にルータがあり、LAN 側 192.168.10.1/24・WAN 側 ${wanOf(i)}/30`, () => { const r = S.devs.find((d) => d.type === 'router' && placeId(d) === 'site' + k); return !!r && r.ifs[0].ip === ip2n('192.168.10.1') && r.ifs[0].prefix === 24 && r.ifs[1].ip === ip2n(wanOf(i)) && r.ifs[1].prefix === 30; }],
        [`ルータにデフォルトルート（→ ${ispOf(i)}）があり、NAT が有効`, () => { const r = S.devs.find((d) => d.type === 'router' && placeId(d) === 'site' + k); return !!r && r.hasDefault(ispOf(i)) && r.nat.on; }],
        [`カメラ ${nCam[k]} 台が設置され、クラウド録画サービスにつながっている`, () => { const C = cams().filter((d) => placeId(d) === 'site' + k); return C.length >= nCam[k] && C.every((c) => cfgIs(c, 'mgmt', CLOUD_IP) && c.mgmtOk === true); }],
      ], hints: ['店の中（LAN）はプライベートアドレス、インターネット側（WAN）は事業者から割り当てられたアドレスです。ルータは LAN と WAN をつなぎ、外へ出るときに NAT で送信元を WAN のアドレスに変えます。', '見る場所：手元の資料の各店の WAN アドレスと事業者側のアドレス。ルータのインターフェース・経路・NAT。カメラの IP・ゲートウェイ・クラウドの接続先。', `ルータを ${n} に置き、LAN（P1 側）をスイッチ、WAN を ONU につなぎます。インターフェースを LAN 192.168.10.1/24・WAN ${wanOf(i)}・255.255.255.252 にし、経路 0.0.0.0/0 → ${ispOf(i)} を追加、NAT を有効にします。カメラは 192.168.10.11 から（GW 192.168.10.1）、クラウドの接続先 ${CLOUD_IP}。`] }));
      return;
    }
    if (mode === 'move') {
      sc.situation = `${SITES.slice(1).map((x) => x[1]).join('・')}は、カメラの映像をクラウド録画サービス（${CLOUD_IP}）で録画しています。本店だけは店内の録画機（NVR）で録画しています。お客様から「本店もクラウドにそろえて、録画機は撤去したい」という要望がありました。`;
      sc.conditions = ['どの店も LAN は 192.168.10.0/24 です（NAT で外へ出るので重なってよい）。', '本店のルータは、ほかの店と同じくインターネットにつながっています。', '録画機（本店）は取り外してインベントリに戻します。'];
      E.goalsList = [
        { t: '本店をクラウド録画に移す', subs: [['録画機（本店）を取り外した', () => !nmd('録画機（本店）')]].concat(camsBy.A.map((cn) => [`${cn} → ${CLOUD_IP}:443 に接続できている`, camOk(cn)])), hints: ['クラウド録画では、カメラから外向きにクラウドへ接続します。店の中の録画機は要らなくなります。', '見る場所：ほかの店のカメラの「クラウドの接続先 IP」と、本店のカメラの設定。', `本店のカメラの「クラウドの接続先 IP」を ${CLOUD_IP} にして「設定を適用」し、つながったら録画機（本店）を取り外します。`] },
        { t: 'ほかの店は今までどおり', subs: SITES.slice(1).flatMap(([k]) => camsBy[k].map((cn) => [`${cn} がつながっている`, camOk(cn)])), hints: HINTS },
      ];
      return;
    }
    const FX = {
      s_def: (k) => [`${sN(k)}のルータにデフォルトルートがなかった`, () => { const r = nmd(`ルータ（${sN(k)}）`); const i = SITES.findIndex((x) => x[0] === k); return !!r && r.hasDefault(ispOf(i)); }, `${sN(k)}のルータを選び、「経路を追加」に 宛先ネットワーク 0.0.0.0・マスク /0・ネクストホップ ${ispOf(SITES.findIndex((x) => x[0] === k))}（事業者側）を入れて「追加」。`],
      s_nat: (k) => [`${sN(k)}のルータの NAT が無効だった（プライベートアドレスのまま外へ出ていた）`, () => { const r = nmd(`ルータ（${sN(k)}）`); return !!r && r.nat.on; }, `${sN(k)}のルータを選び、NAT（NAPT）の「内側→外側の通信で送信元をWAN側アドレスに変換する」にチェック。`],
      s_fw: (k) => [`${sN(k)}のルータのファイアウォールに、TCP 443 を遮断（DROP）するルールがあった`, () => { const r = nmd(`ルータ（${sN(k)}）`); return !!r && !r.fw.rules.some((x) => x.action === 'DROP' && x.proto === 'tcp' && +x.port === 443); }, `${sN(k)}のルータを選び、ファイアウォールの TCP 443・DROP のルールを「削除」。`],
      s_gw: (k) => [`${sN(k)}のカメラ ${camsBy[k][0]} のゲートウェイが 192.168.10.254 になっていた`, () => cfgIs(nmd(camsBy[k][0]), 'gw', '192.168.10.1'), `${camsBy[k][0]} を選び、デフォルトGW を 192.168.10.1 にして「設定を適用」。`],
      s_wan: (k) => [`${sN(k)}のルータと ONU の間のケーブルが抜けていた`, () => { const r = nmd(`ルータ（${sN(k)}）`); return !!r && r.portUp(1); }, `${sN(k)}のルータと ONU の間のケーブルをタップし、「挿す」。`],
    };
    const bad = SITES.filter(([k]) => F.some((f) => f.site === k));
    sc.situation = `${SITES.map((x) => x[1]).join('・')}のカメラは、クラウド録画サービス（${CLOUD_IP}）で録画しています。${bad.map((x) => x[1]).join('・')}から「カメラの映像がクラウドに届かない」と連絡がありました。原因を見つけて直します。`;
    sc.conditions = [`原因は ${F.length} つあります（設定か配線の問題）。`, 'どの店も LAN は 192.168.10.0/24 です。各店のルータの NAT（NAPT）で外へ出るので、店どうしでアドレスが重なっていてもかまいません。'];
    E.goalsList = bad.map(([k, n]) => ({ t: `${n}：全カメラがクラウド録画サービスにつながる`, subs: camsBy[k].map((cn) => [`${cn} → ${CLOUD_IP}:443 に接続できている`, camOk(cn)]), hints: HINTS }))
      .concat([{ t: '原因（見つけて直したもの）', found: true, subs: F.map((f) => FX[f.id](f.site)) }]);
  }

  // ---------- 障害切り分け ----------
  function buildTrouble(sc, R) {
    const pick = (a) => a[Math.floor(R() * a.length)];
    // 障害の数（2〜4）と種類をシードから決める
    const pool = FAULTS.slice();
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    const n = 2 + Math.floor(R() * 3);
    const F = new Set(E.force || pool.slice(0, n).map((f) => f.id)); // E.force はテスト用（障害を指定する）
    const v = { aip: pick(['192.168.11.11', '192.168.1.11', '10.0.10.11']), asntp: pick(['192.168.10.50', '192.168.10.55', '192.168.10.1']), cgw: pick(['192.168.10.2', '192.168.10.254', '192.168.1.1']), dntp: pick(['192.168.10.50', '192.168.10.15']), nip: pick(['192.168.10.15', '192.168.10.50']), vip: pick(['192.168.11.200', '192.168.1.200']), vreg: pick(['192.168.10.21', '192.168.10.112']) };
    E.faults = FAULTS.filter((f) => F.has(f.id)).map((f) => ({ id: f.id, aff: f.aff, t: f.t(v), fix: f.fix, ok: f.ok }));
    // 拠点の構成（Step 6 と同じ配置）
    site(['entrance', 'panel', 'pole', 'rack']);
    const sw = mk('poesw', 620, 430, { name: 'PoEスイッチ1' });
    sw.ports[8].sfp = 'sx';
    const camA = mk('camera', 100, 150, { name: 'カメラA', clock: '1970', cfg: st(F.has('a_ip') ? v.aip : '192.168.10.11', '192.168.10.1', { sntp: F.has('a_sntp') ? v.asntp : '192.168.10.5' }) });
    const ctl = mk('controller', 170, 370, { name: '制御コントローラ', skew: 6 * 60000, cfg: st('192.168.10.20', F.has('c_gw') ? v.cgw : '192.168.10.1', { sntp: '192.168.10.5', mgmt: '198.51.100.10' }) });
    const mc = mk('mc', 240, 560, { name: 'メディアコンバータ1' });
    mc.ports[0].sfp = 'sx'; // 原因 mc_sfp は、配線のあとで LX に差し替える（配線の時点で断られないように）
    const camC = mk('dome', 255, 150, { name: 'カメラC', svc: F.has('k_rtsp') ? { 'tcp/554': 'closed' } : {}, cfg: st(F.has('k_dup') ? '192.168.10.11' : '192.168.10.12', '192.168.10.1', { sntp: '192.168.10.5' }) });
    const nvr = mk('nvr8', 740, 300, { name: '録画機', cfg: st(F.has('v_ip') ? v.vip : '192.168.10.200', '192.168.10.1', { sntp: '192.168.10.5', cams: ['192.168.10.11', F.has('v_reg') ? v.vreg : '192.168.10.12'].join('\n') }) });
    const camB = mk('camera', 110, 660, { name: 'カメラB', clock: '1970', cfg: { mode: 'dhcp', mask: '255.255.255.0', sntp: '' } });
    const ntp = mk('sntp', 640, 640, { name: 'オンプレSNTPサーバ', stratum: 1, refId: 'GPS', svc: { 'udp/123': F.has('n_closed') ? 'closed' : 'open' }, cfg: st(F.has('n_ip') ? v.nip : '192.168.10.5', '192.168.10.1') });
    const p = provider({ mgmt: true });
    const rt = mk('router', 590, 150, ROUTER_PRESET({ noDefault: F.has('r_def'), fw: F.has('r_fw') ? [{ proto: 'tcp', port: 443, action: 'DROP' }] : [], dhcp: { on: !F.has('r_dhcp'), ntp: F.has('r_dntp') ? v.dntp : '192.168.10.5' } }));
    if (F.has('r_nat')) rt.nat.on = false;
    wire(camA, sw, 'utp', !F.has('a_cable'));
    wire(ctl, sw); wire(ntp, sw, 'utp', !F.has('n_cable')); wire(camC, sw); wire(nvr, sw, 'utp', !F.has('v_cable'));
    wire(sw, mc, 'mmf', !F.has('fiber'), 8, 0);
    wire(camB, mc);
    if (F.has('mc_sfp')) { mc.ports[0].sfp = 'lx'; NL.refreshLinks(); }
    wire(rt, sw); wire(rt, p.onu, 'utp', !F.has('r_wan'));
    if (F.has('c_port')) { const k = sw.ports.findIndex((x) => x.link && (x.link.a.dev === ctl || x.link.b.dev === ctl)); if (k >= 0) NL.setAdmin(sw, k, false); }
    inv([{ item: 'utp', n: 2 }, { item: 'camera', n: 1, note: '交換用' }]);
    // 報告（症状）と条件
    // 状況（場面）と症状の言い方をシードで変える（Issue #7）
    const has = (c) => E.faults.some((f) => f.aff.includes(c));
    const rep = [];
    const tm = ['A', 'B', 'C'].filter(has).map((c) => ({ A: 'カメラA', B: 'カメラB', C: '制御コントローラ' })[c]);
    const rc = ['a', 'c'].filter(has).map((c) => ({ a: 'カメラA', c: 'カメラC' })[c]);
    if (tm.length) rep.push(pick([`「${tm.join('・')}の時刻が合わない」`, `「${tm.join('・')}の時計がずれている」`]));
    if (has('S')) rep.push(pick(['「コントローラの状態がクラウドに上がらない」', '「クラウドの管理画面で、制御コントローラがオフラインのまま」']));
    if (rc.length) rep.push(pick([`「録画機に${rc.join('・')}の映像が録画されていない」`, `「${rc.join('・')}の録画が止まっている」`]));
    const FR = [
      `引き渡し前の点検で、${rep.join('、')}と報告されました。`,
      `お客様から電話があり、${rep.join('、')}とのことです。`,
      `月 1 回の定期点検で、${rep.join('、')}ことがわかりました。`.replace(/」ことが/, '」という状態であることが'),
      `昨夜の停電から復旧したあと、お客様から${rep.join('、')}と連絡がありました。`,
      `別の業者がネットワークの増設工事をしたあと、${rep.join('、')}と報告がありました。`,
      ...(rc.length ? [`過去の映像を見返そうとしたお客様から、${rep.join('、')}と連絡がありました。`] : []),
    ];
    sc.situation = `${pick(FR)}設計書（手元の資料）と見比べながら機器を調べ、すべて直します。`;
    sc.conditions = [`障害は ${E.faults.length} つあります。どれも設定か配線の問題で、機器の故障ではありません。`, 'あるべき設定は「手元の資料」の設計書のとおりです。'];
    sc.docs = TROUBLE_DOCS;
    E.goalsList = troubleGoals();
  }
  function troubleGoals() {
    const fs = E.faults || [];
    if (!fs.length) return [];
    const has = (c) => fs.some((f) => f.aff.includes(c));
    const goals = [];
    const tm = [['A', 'カメラA'], ['B', 'カメラB'], ['C', '制御コントローラ']].filter(([c]) => has(c));
    if (tm.length) goals.push({ t: '報告：' + tm.map((x) => x[1]).join('・') + ' の時刻が合わない', subs: tm.map(([, n]) => [`${n} が同期済になる`, () => synced(nmd(n))]), hints: [
      '何台も同じ症状なら共通の部分（時刻サーバ）を、1 台だけなら、その機器の配線・アドレス・設定を疑います。機器を選んで SNTP の「設定」を押し、ログでどこで止まるかを見ましょう。',
      '設計書と見比べる場所：ケーブルとランプ → IP アドレス → SNTP サーバの設定 → 時刻サーバの待ち受け（UDP 123）。DHCP の機器は、ルータの DHCP サーバと、そこで配る NTP サーバも確かめます。',
    ] });
    const rc = [['a', 'カメラA', '192.168.10.11'], ['c', 'カメラC', '192.168.10.12']].filter(([c]) => has(c));
    if (rc.length) goals.push({ t: '報告：' + rc.map((x) => x[1]).join('・') + ' が録画されていない', subs: rc.map(([, n, ip]) => [`録画機が ${n}（${ip}）を録画できている（RTSP）`, () => { const d = nmd('録画機'); return !!d && d.recOk(ip); }]), hints: [
      '録画機は、登録したカメラの TCP 554（RTSP）へ 20 秒ごとに接続します。録画機の「録画するカメラ」の状態の表で、カメラごとの結果（応答なし・接続を拒否など）を見ましょう。',
      '設計書と見比べる場所：録画機のケーブルと IP → 録画機に登録したカメラの IP → カメラの IP（ほかの機器と重なっていないか）→ カメラの TCP 554 の待ち受け。',
    ] });
    if (has('S')) goals.push({ t: '報告：コントローラの状態がクラウドに上がらない', subs: [['制御コントローラ → 管理サーバ（TCP 443）へ届く', () => { const c = nmd('制御コントローラ'); return !!c && !!S.flags['status:' + c.id] && !!c.mgmtOk; }]], hints: [
      'コントローラから管理サーバ（198.51.100.10）へ Ping し、「今すぐ送信」も押して、ログでどこで止まるかを見ます。端末の中・ルータ・ルータより先のどこで止まるかで切り分けます。',
      '設計書と見比べる場所：コントローラのゲートウェイ → ルータの経路・NAT・ファイアウォール → WAN 側のケーブル。Ping は通るのに定期通信（TCP 443）だけ失敗するなら、ポートの遮断を疑います。',
    ] });
    goals.push({ t: '見つけて直した障害', found: true, subs: fs.map((f) => [f.t, f.ok, f.fix]) });
    return goals;
  }


  // ---------- 新規構築：録画機のスペックを計算して選ぶ（机上の問題。v7.12・SPEC §3.11）----------
  // カタログ（実機の仕様）の値を使う。カメラは要件を満たす実機を、録画機は計算したスペックを満たす実機を選ぶ
  const SPEC_PLACES = [['出入口', true], ['駐車場', true], ['外周フェンス', true], ['搬入口', true], ['売り場', false], ['倉庫の通路', false], ['事務所', false], ['受付', false]];
  const SPEC_MODE = { cont: 'ベタ録り（24 時間ずっと録画）', time: '営業時間（9〜21 時の 12 時間）だけ録画', ev: '動きがあったときだけ録画（モーション検知）', mix: '営業時間（12 時間）はずっと録画し、夜間（12 時間）は動きがあったときだけ録画' };
  const specSec = (g) => (g.mode === 'cont' ? 24 : g.mode === 'time' ? 12 : g.mode === 'ev' ? 24 * g.rate / 100 : 12 + 12 * g.rate / 100) * 3600;
  const nmx = (v) => { if (v === undefined || v === null || v === '') return undefined; const a = String(v).split(/[;\/]/).map(parseFloat).filter((n) => !isNaN(n)); return a.length ? Math.max(...a) : undefined; };
  const nmn = (v) => { if (v === undefined || v === null || v === '') return undefined; const a = String(v).split(/[;\/]/).map(parseFloat).filter((n) => !isNaN(n)); return a.length ? Math.min(...a) : undefined; };
  // カメラが要件を満たすか（資料に書かれていない値は「満たすか確かめられない」として×）
  function camMeets(x, rq) {
    const d = x.d || {}, why = [];
    if (rq.mp && !(nmx(x.mp) >= rq.mp)) why.push(`画素数 ${rq.mp}MP 以上`);
    if (rq.out && !x.outdoor) why.push('屋外対応');
    if (rq.irm) { const v = nmx(d.ir_m); if (!x.ir || !(v >= rq.irm)) why.push(`赤外線 ${rq.irm}m 以上${x.ir && v === undefined ? '（距離が資料にない）' : ''}`); } else if (rq.ir && !x.ir) why.push('赤外線照明');
    if (rq.tmin != null) { const v = nmn(d.temp_min_c); if (!(v <= rq.tmin)) why.push(`${rq.tmin}℃ でも動く${v === undefined ? '（資料にない）' : ''}`); }
    if (rq.shape && x.shape !== rq.shape) why.push({ dome: 'ドーム型', bullet: 'バレット型', ptz: 'PTZ', box: 'ボックス型', pano: '全方位' }[rq.shape]);
    return why;
  }
  const recKey = (x) => `${x.maker} ${x.model}`;
  function recMeets(x, A, raid) {
    const d = x.d || {}, why = [];
    if (!(+d.max_ch >= A.ch)) why.push(`${A.ch} ch 以上`);
    if (d.max_throughput_mbps === undefined) why.push('受信帯域が資料にない'); else if (+d.max_throughput_mbps < A.mbps) why.push(`受信帯域 ${A.mbps} Mbps 以上`);
    if (!(+d.hdd_bays >= A.disks)) why.push(`HDD ${A.disks} 台以上`);
    if (raid !== 'none' && !new RegExp({ raid1: 'RAID 1(?!0)', raid5: 'RAID 5', raid6: 'RAID 6' }[raid]).test(d.raid || '')) why.push(`${raid.replace('raid', 'RAID ')} 対応`);
    if (d.rec_type === 'dvr') why.push('IP カメラを録画できない（DVR）');
    return why;
  }
  function buildSpec(sc, R) {
    E.variant = 'spec';
    const C = window.NLCATALOG;
    NL.places = [Object.assign({ id: 'rack', name: '机上の検討（機器は置かず、シナリオ欄の「回答」に答える）' }, { x: 120, y: 120, w: 600, h: 400 })];
    NL.dists = {}; NL.compass = false; NL.zoneLabel = '見積もり（録画機の選定）';
    NL.inv = [];
    if (!C) {
      // カタログを読み込んでから作り直す（同じ問題番号）
      sc.situation = '実機のカタログを読み込んでいます…（読み込めたら問題が出ます）';
      sc.docs = []; sc.conditions = []; E.goalsList = [];
      if (window.NLL && NLL.loadCatalog) NLL.loadCatalog(() => { if (window.UI && UI.load && NL.cur && NL.cur.sc && NL.cur.sc.endless) UI.load('inf'); });
      return;
    }
    const pick = (a) => a[Math.floor(R() * a.length)];
    const camsAll = C.items;
    const recs = C.recorders || [];
    let Q = null;
    for (let tries = 0; tries < 40 && !Q; tries++) {
      const ng = 1 + Math.floor(R() * 3);
      const pls = SPEC_PLACES.slice().sort(() => R() - 0.5).slice(0, ng);
      const groups = pls.map(([pn, out]) => {
        const pool = camsAll.filter((x) => (out ? x.outdoor && x.ir : !x.outdoor || R() < 0.3) && nmx(x.mp) >= 2);
        const s0 = pick(pool.length ? pool : camsAll);
        const mp = nmx(s0.mp) || 2;
        const rq = { mp: [8, 5, 4, 2].find((v) => v <= mp) || 2, out };
        const irm = nmx((s0.d || {}).ir_m);
        if (out) { if (irm && R() < 0.7) rq.irm = [100, 50, 30, 20].find((v) => v <= irm); else rq.ir = true; }
        const tmin = nmn((s0.d || {}).temp_min_c);
        if (out && tmin !== undefined && tmin <= -20 && R() < 0.5) rq.tmin = -20;
        if (!out && R() < 0.4) rq.shape = s0.shape;
        const n = 2 + Math.floor(R() * 11);
        const fps = pick([10, 15, 15, 30]);
        const br = rq.mp >= 8 ? pick([6, 8]) : rq.mp >= 5 ? pick([4, 5]) : rq.mp >= 4 ? pick([3, 4]) : pick([2, 3]);
        const mode = pick(['cont', 'cont', 'time', 'ev', 'mix']);
        const rate = pick([5, 10, 20, 30]);
        return { pn, out, rq, n, fps, br, mode, rate };
      });
      const days = pick([7, 14, 30, 31, 60, 90]), hdd = pick([4, 8, 10, 12, 16]), raid = pick(['none', 'none', 'raid5', 'raid6', 'raid1']), margin = 20;
      const ch = groups.reduce((a, g) => a + g.n, 0);
      const mbps = Math.round(groups.reduce((a, g) => a + g.br * g.n, 0) * 100) / 100;
      const day = groups.reduce((a, g) => a + g.br * 1e6 / 8 * specSec(g) * g.n, 0);
      const tb = day * days * (1 + margin / 100) / 1e12;
      const data = Math.max(1, Math.ceil(tb / hdd - 1e-9));
      const disks = raid === 'raid1' ? data * 2 : raid === 'raid5' ? Math.max(3, data + 1) : raid === 'raid6' ? Math.max(4, data + 2) : data;
      const A = { ch, mbps, tb, disks, data, day };
      const okRecs = recs.filter((x) => !recMeets(x, A, raid).length);
      if (okRecs.length) Q = { groups, days, hdd, raid, margin, A, okRecs };
    }
    if (!Q) { sc.situation = 'この問題番号では条件を満たす録画機がカタログにありませんでした。「🎲 次の問題」を押してください。'; sc.docs = []; sc.conditions = []; E.goalsList = []; return; }
    E.spec = Q;
    const RAIDN = { none: 'RAID なし', raid1: 'RAID 1（ミラー）', raid5: 'RAID 5', raid6: 'RAID 6' };
    const rqTxt = (rq) => [rq.out ? '屋外に付ける' : '屋内', `${rq.mp}MP 以上`, rq.irm ? `夜も撮る（赤外線 ${rq.irm}m 以上）` : rq.ir ? '夜も撮る（赤外線照明つき）' : '', rq.tmin != null ? `冬は ${rq.tmin}℃ になる` : '', rq.shape ? `${{ dome: 'ドーム型（天井に目立たなく）', bullet: 'バレット型', ptz: 'PTZ（旋回・ズーム）', box: 'ボックス型', pano: '全方位（1 台で見渡す）' }[rq.shape]}` : ''].filter(Boolean).join('・');
    sc.situation = 'お客様から防犯カメラの見積もりを頼まれました。要件書をもとに、カメラの機種を選び、録画機に必要なスペック（台数・受信帯域・HDD の容量と台数）を計算して、条件を満たす録画機の機種を選びます。機器は置かず、シナリオ欄の「回答」に入れて「答え合わせ」を押します。下部メニューの「カタログ」と「ツール（録画容量の計算）」を使ってかまいません（開いても、この問題はそのまま残ります）。';
    sc.conditions = ['カメラ・録画機は、カタログ（実機の仕様）にある機種から選びます。資料に値が書かれていない要件は、満たすと確かめられないので選べません。', 'ビットレートは、カメラの設定で決めた平均の値（要件書に書いたもの）を使います。', `容量は 10 進の単位（1 TB＝10^12 バイト）で、余裕 ${Q.margin}％ を足します。答えは小数第 1 位まで（±2％ まで正解）。`, 'HDD の台数は、必要な容量 ÷ HDD 1 台の容量を切り上げ、RAID の分を足します（RAID 1 は 2 倍、RAID 5 は ＋1 で 3 台以上、RAID 6 は ＋2 で 4 台以上）。'];
    sc.docs = [
      { t: '要件書（カメラ）', head: ['場所', '台数', 'カメラの要件', '映像の設定', '録画'], rows: Q.groups.map((g) => [g.pn, `${g.n} 台`, rqTxt(g.rq), `${g.fps} fps・H.265・平均 ${g.br} Mbps`, SPEC_MODE[g.mode] + (g.mode === 'ev' || g.mode === 'mix' ? `（動きがある時間は全体の ${g.rate}％ とみる）` : '')]) },
      { t: '要件書（録画）', head: ['項目', '内容'], rows: [['保存', `${Q.days} 日間`], ['余裕', `計算した容量に ${Q.margin}％ を足す`], ['HDD', `1 台 ${Q.hdd} TB の HDD を使う`], ['RAID', RAIDN[Q.raid] + (Q.raid === 'none' ? '' : '（HDD が 1 台壊れても録画を守る）')]] },
    ];
    const camOpts = [['', '（選ぶ）']].concat(C.items.map((x) => [`${x.maker}|${x.model}`, `${x.maker} ${x.model}`]));
    const recOpts = [['', '（選ぶ）']].concat(recs.map((x) => [`${x.maker}|${x.model}`, `${x.maker} ${x.model}`]));
    const findCam = (k) => C.items.find((x) => `${x.maker}|${x.model}` === k);
    const findRec = (k) => recs.find((x) => `${x.maker}|${x.model}` === k);
    E.ans = E.ans && E.ans.seed === E.seed ? E.ans : { seed: E.seed, v: {}, checked: {} };
    const V = (k) => (E.ans.checked[k] != null ? E.ans.checked[k] : '');
    sc.form = { title: '回答', fields: Q.groups.map((g, i) => ({ k: 'cam' + i, t: `${g.pn}のカメラ（機種）`, opts: camOpts }))
      .concat([{ k: 'ch', t: '録画機につなぐカメラの台数', u: 'ch' }, { k: 'mbps', t: '合計のビットレート（必要な受信帯域）', u: 'Mbps' }, { k: 'tb', t: `必要な容量（余裕 ${Q.margin}％ 込み）`, u: 'TB' }, { k: 'disks', t: `HDD（${Q.hdd} TB）の台数（${RAIDN[Q.raid]}）`, u: '台' }, { k: 'rec', t: '録画機（機種）', opts: recOpts }]) };
    const near = (a, b, rel) => a !== '' && !isNaN(+a) && Math.abs(+a - b) <= Math.max(0.05, b * rel);
    const camWhy = (i) => { const x = findCam(V('cam' + i)); return x ? camMeets(x, Q.groups[i].rq) : ['未回答']; };
    const recWhy = () => { const x = findRec(V('rec')); return x ? recMeets(x, Q.A, Q.raid) : ['未回答']; };
    const ansCalc = () => {
      const g = Q.groups.map((x) => `${x.pn}：${x.br} Mbps × ${x.n} 台 × ${f2(specSec(x) / 3600)} 時間`).join('、');
      return `台数 ${Q.A.ch} ch。合計ビットレート ${Q.groups.map((x) => `${x.br}×${x.n}`).join('＋')} ＝ ${Q.A.mbps} Mbps。1 日分は ${g} を ÷ 8 × 3,600 秒で合計して約 ${f2(Q.A.day / 1e9)} GB。× ${Q.days} 日 × 1.${String(Q.margin).padStart(2, '0')} ＝ 約 ${f2(Q.A.tb)} TB。HDD は ${f2(Q.A.tb)} ÷ ${Q.hdd} を切り上げて ${Q.A.data} 台${Q.raid === 'none' ? '' : `、${RAIDN[Q.raid]} の分を足して ${Q.A.disks} 台`}。`;
    };
    const f2 = (v) => (Math.round(v * 100) / 100).toLocaleString('ja-JP');
    E.goalsList = [
      { t: 'カメラを要件どおりに選ぶ', subs: Q.groups.map((g, i) => [`${g.pn}：${rqTxt(g.rq)} を満たす機種`, () => !camWhy(i).length]),
        hints: ['カタログの「🔧 絞り込み・並べ替え」で、要件（画素数・屋外・赤外線の距離・動作温度・形）を入れると、満たす機種だけが出ます。', '見る場所：カタログの「要件を満たす機器だけ表示」。値が書かれていない機種は、要件を満たすと確かめられないので選べません。', `例：${Q.groups.map((g, i) => { const ok = C.items.filter((x) => !camMeets(x, g.rq).length).slice(0, 3); return `${g.pn}は ${ok.map((x) => x.maker + ' ' + x.model).join('・')} など`; }).join('。')}。`] },
      { t: '録画機に必要なスペックを計算する', subs: [
        [`台数（ch）`, () => +V('ch') === Q.A.ch], [`合計のビットレート（Mbps）`, () => near(V('mbps'), Q.A.mbps, 0.001)], [`必要な容量（TB）`, () => near(V('tb'), Q.A.tb, 0.02)], ['HDD の台数', () => +V('disks') === Q.A.disks]],
        hints: ['台数は全グループの合計。ビットレートは「1 台の平均 × 台数」の合計です。容量は「ビットレート ÷ 8 × 1 日に録画する秒数 × 台数 × 保存日数 × 余裕」。', '見る場所：要件書の録画の方式（ずっと録画する時間と、動きがある割合）。下部メニューの「ツール」で、同じ値を入れて「計算」すると確かめられます。', ansCalc()] },
      { t: '条件を満たす録画機を選ぶ', subs: [['台数・受信帯域・HDD の台数・RAID を満たす機種', () => !recWhy().length]],
        hints: ['計算した台数（ch）・受信帯域・HDD の台数と、RAID に対応しているかで選びます。', '見る場所：カタログの「💽 録画機」で、要件（台数・受信帯域・HDD の台数・RAID）を入れて絞り込みます。ツールの「条件を満たす録画機」でも確かめられます。', `満たす機種：${Q.okRecs.map(recKey).join('・')}。`] },
    ];
    E.specWhy = { cam: camWhy, rec: recWhy };
  }

  // ---------- 出題 ----------
  // インベントリには、この問題で使わない部材も含めて全部材を入れる（Issue #5：分類はインベントリのタブで切り替える。SPEC §3.1）
  // 設定済みで渡すもの（ルータ・SNTP サーバ）と通信事業者の設備（ONU）は、問題が用意したときだけ入れる
  const FULL = { dev: 2, mod: 4, utp: 10, mmf: 2, smf: 2, coax: 3, dcw: 3 };
  const NO_FILL = ['onu', 'router', 'sntp'];
  function fillInv() {
    Object.keys(NL.ITEMS).forEach((k) => {
      const it = NL.ITEMS[k];
      if (NO_FILL.includes(k) || NL.inv.some((e) => e.key === k)) return;
      NL.inv.push({ key: k, item: k, n: FULL[k] || FULL[it.cat] || 2 });
    });
  }
  E.build = function (sc) {
    if (!E.seed) E.seed = E.newSeed();
    const R = rng32(E.seed);
    const keys = Object.keys(TYPES);
    const r0 = R();
    E.type = E.pick === 'auto' ? keys[Math.floor(r0 * keys.length)] : E.pick;
    E.goalsList = []; E.faults = []; E.track = null; E.req = null; E.variant = null; E.spec = null; sc.form = null;
    const STAGE = {
      design: () => { const r = R(); return E.forceSpec ? buildSpec(sc, R) : r < 0.32 ? buildDesign(sc, R) : r < 0.45 ? buildFloors(sc, R) : r < 0.58 ? buildLL(sc, R, 'design') : r < 0.71 ? buildDesign(sc, R, 'custnet') : r < 0.84 ? buildCloud(sc, R, 'design') : buildSpec(sc, R); },
      config: () => buildConfig(sc, R),
      replace: () => buildReplace(sc, R),
      trouble: () => { const r = R(); return E.forceLL ? buildLL(sc, R, 'trouble') : r < 0.4 || E.force ? buildTrouble(sc, R) : r < 0.6 ? buildCust(sc, R, 'route') : r < 0.8 ? buildCloud(sc, R, 'trouble') : buildLL(sc, R, 'trouble'); },
    };
    STAGE[E.type]();
    if (E.variant !== 'spec') fillInv();
    NL.unlimited = true;
    if (E.type === 'config' || (E.type === 'replace' && E.variant !== 'cloud') || (E.type === 'trouble' && E.variant === 'route')) sc.conditions.unshift(`場所の見出しの「方角・距離」は、${RACK_N()}から見た方角と、ケーブルを引く長さです（図は縮尺どおりではありません）。`);
    sc.conditions = (sc.conditions || []).concat([`問題番号 #${E.seed}（${TYPES[E.type]}）。「この問題を最初から」で同じ問題をやり直せます。`]);
  };
  E.goals = () => E.goalsList || [];
})();
