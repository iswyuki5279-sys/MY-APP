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
  const PLACE_N = { entrance: '正面入口', panel: '制御盤', pole: '駐車場ポール', rack: '事務所ラック' };
  const KIND_N = { camera: '固定カメラ', ptz: 'PTZ カメラ' };

  // ---------- 要件（お客様の要望）をつくる ----------
  // カメラの平均ビットレート（常時録画時）は説明用の例（SPEC §1.1）
  const BR = { camera: NL.ITEMS.camera.br, ptz: NL.ITEMS.ptz.br };
  const NVRS = ['nvr4', 'nvr8', 'nvr8l', 'nvr16'];
  const tbNeed = (mbps, days) => (mbps * 1e6 / 8) * 86400 * days / 1e12;
  const fmtTB = (x) => (Math.ceil(x * 100) / 100).toFixed(2);
  function nvrFor(chNeed, tb) { return NVRS.find((k) => NL.ITEMS[k].ch >= chNeed && NL.ITEMS[k].tb >= tb); }
  function genReq(R, o = {}) {
    const pick = (a) => a[Math.floor(R() * a.length)];
    const poleDist = o.poleDist || pick([80, 150, 700]);
    const ptz = o.noPtz ? false : R() < 0.5;
    const nE = 1 + Math.floor(R() * 2), nP = Math.floor(R() * 2);
    const list = [];
    for (let i = 0; i < nE; i++) list.push({ place: 'entrance', kind: 'camera' });
    for (let i = 0; i < nP; i++) list.push({ place: 'panel', kind: 'camera' });
    list.push({ place: 'pole', kind: ptz ? 'ptz' : 'camera' });
    const days = o.days || pick([7, 14, 30]);
    const grow = o.grow != null ? o.grow : R() < 0.4 ? 2 : 0;
    const base = pick([11, 21, 101]);
    const http = R() < 0.5;
    // アドレスの割り当て（固定 IP／DHCP）と、時刻の合わせ方（SNTP サーバ／管理PC）。リプレイス・切り分けは固定 IP＋SNTP
    const addr = o.addr || (R() < 0.4 ? 'dhcp' : 'static');
    const time = o.time || (R() < 0.35 ? 'pc' : 'sntp');
    const tzWrong = R() < 0.7;
    const req = { poleDist, list, days, grow, base, http, addr, time, tzWrong };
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
  const poleMedia = (d) => (d <= 100 ? 'utp' : d <= 550 ? 'mmf' : 'smf');
  function reqRows(req) {
    const by = (p) => req.list.filter((c) => c.place === p);
    const rows = [];
    ['entrance', 'panel', 'pole'].forEach((p) => { const L = by(p); if (L.length) rows.push([PLACE_N[p] + (p === 'pole' ? `（事務所ラックから ${req.poleDist} m）` : ''), L.map((c) => KIND_N[c.kind]).join('・') + ` ${L.length} 台`]); });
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
    ['録画機', '192.168.10.200（固定 IP）'], ['マスク', '255.255.255.0（/24）'], ['ゲートウェイ', '192.168.10.1（拠点ルータ）'],
    req.time === 'pc' ? ['管理PC', '192.168.10.50（固定 IP・設置済み）'] : ['SNTP サーバ', '192.168.10.5（設置済み）'],
  ];
  const SPEC_DOC = { t: '機器の仕様（カタログ・例）', head: ['機器', '仕様'], rows: [
    ['固定カメラ', `録画時の平均ビットレート ${BR.camera} Mbps ／ PoE 802.3af`], ['PTZ カメラ', `録画時の平均ビットレート ${BR.ptz} Mbps ／ PoE 802.3at（PoE+）`],
    ...NVRS.map((k) => [NL.ITEMS[k].short, `${NL.ITEMS[k].ch} 台まで ／ HDD ${NL.ITEMS[k].tb} TB ／ 価格は ${['いちばん安い', '2 番目に安い', '3 番目に安い', 'いちばん高い'][NL.ITEMS[k].price - 1]}`]),
  ] };
  const calcDoc = (req) => ({ t: '録画容量の計算', head: ['項目', '式・値'], rows: [
    ['この問題のカメラ', req.list.map((c) => `${KIND_N[c.kind]} ${BR[c.kind]} Mbps`).join('、') + (req.grow ? `、増設予定の固定カメラ ${req.grow} 台 × ${BR.camera} Mbps` : '')],['1 秒あたりのバイト数', 'ビットレート（bit/s）÷ 8'], ['必要な容量', '（全カメラのビットレートの合計 ÷ 8）× 86,400 秒 × 保存日数'], ['単位', '1 Mbps ＝ 1,000,000 bit/s ／ 1 TB ＝ 1,000,000,000,000 バイト（HDD の表記）']], note: 'ビットレートは画質・フレームレート・映りの動きで変わります。ここでは平均値の例で計算します。カメラの仕様は、インベントリのカードの ⓘ でも見られます。' });
  function nvrAnswer(req) {
    const it = NL.ITEMS[req.nvr];
    return `合計 ${req.mbps} Mbps（${req.list.map((c) => BR[c.kind]).join('＋')}${req.grow ? `＋増設 ${req.grow}×${BR.camera}` : ''}）÷ 8 × 86,400 × ${req.days} 日 ＝ 約 ${fmtTB(req.tb)} TB、台数は ${req.ch} 台。両方を満たすいちばん安い機種は ${it.short}（${it.ch} 台・${it.tb} TB）です。`;
  }
  function poleAnswer(req) {
    const m = poleMedia(req.poleDist), ptz = req.list.some((c) => c.kind === 'ptz');
    const pw = ptz ? 'PTZ カメラは 802.3at（PoE+）が必要なので、インジェクタ（802.3af）ではなく、PoE スイッチかメディアコンバータの LAN ポート（802.3at）から給電します。' : '';
    if (m === 'utp') return `駐車場ポールは ${req.poleDist} m なので、LAN ケーブル（100 m まで）で PoE スイッチから直接つなげます。${pw}`;
    if (m === 'mmf') return `駐車場ポールは ${req.poleDist} m。LAN ケーブル（100 m）では届かないので、PoE スイッチの SFP スロットに SFP-SX、ポール側にメディアコンバータ（SFP-SX）を付け、マルチモード光ファイバー（550 m まで）でつなぎます。${pw}`;
    return `駐車場ポールは ${req.poleDist} m。マルチモード光ファイバー（550 m）でも届かないので、SFP-LX とシングルモード光ファイバー（5 km まで）を使い、ポール側はメディアコンバータ（SFP-LX）でつなぎます。${pw}`;
  }

  // 事務所ラックに最初から置いておく機器（SNTP サーバ／管理PC、DHCP のときは拠点ルータ）。sw を渡すとつなぐ
  function preDevs(req, sw) {
    if (req.time === 'pc') { const pc = mk('laptop', 700, 600, { name: '管理PC', cfg: { mode: 'static', ip: '192.168.10.50', mask: '255.255.255.0', gw: '192.168.10.1', sntp: '', tz: req.tzWrong ? 0 : 9 } }); if (sw) wire(pc, sw); }
    else { const ntp = mk('sntp', 640, 650, { name: 'SNTPサーバ', stratum: 1, refId: 'GPS', cfg: st('192.168.10.5', '192.168.10.1') }); if (sw) wire(ntp, sw); }
    if (req.addr === 'dhcp') { const rt = mk('router', 590, 120, ROUTER_PRESET({ dhcp: { on: false, ntp: '' } })); if (sw) wire(rt, sw); }
  }
  // ---------- 拠点を組む（機器設定・リプレイスの開始状態）----------
  const POS = { entrance: [[110, 150], [240, 210]], panel: [[170, 370]], pole: [[110, 660]] };
  const camName = (c, i, req) => { const same = req.list.filter((x) => x.place === c.place); const k = same.indexOf(c); return `${c.kind === 'ptz' ? 'PTZカメラ' : 'カメラ'}（${PLACE_N[c.place]}${same.length > 1 ? k + 1 : ''}）`; };
  // o.cfg：true＝アドレス計画どおりに設定済み／false＝工場出荷時（DHCP）。o.oldSwitch：L2 スイッチ＋インジェクタの旧構成
  function buildSite(req, o = {}) {
    site(['entrance', 'panel', 'pole', 'rack']);
    NL.dists = Object.assign({}, NL.dists, { 'rack|pole': req.poleDist });
    NL.places.forEach((p) => { if (p.id === 'pole') p.dist = req.poleDist; });
    const sw = o.oldSwitch ? mk('switch', 620, 430, { name: 'L2スイッチ（旧）' }) : mk('poesw', 620, 430, { name: 'PoEスイッチ1' });
    preDevs(req, sw);
    const ntp = nmd('SNTPサーバ');
    const nvrItem = o.nvrItem || req.nvr;
    const nvr = mk(nvrItem, 640, 250, { name: o.nvrName || '録画機', cfg: o.cfg ? st('192.168.10.200', '192.168.10.1', { sntp: '192.168.10.5', cams: req.list.map((c, i) => camIp(req, i)).join('\n') }) : { mode: 'dhcp', mask: '255.255.255.0', sntp: '' } });
    wire(nvr, sw);
    const used = { entrance: 0, panel: 0, pole: 0 };
    const out = { sw, ntp, nvr, cams: [] };
    req.list.forEach((c, i) => {
      const [x, y] = POS[c.place][used[c.place]++];
      const cfg = o.cfg ? st(camIp(req, i), '192.168.10.1', { sntp: '192.168.10.5' }) : { mode: 'dhcp', mask: '255.255.255.0', sntp: '' };
      const d = mk(c.kind, x, y, { name: camName(c, i, req), cfg, clock: o.cfg ? undefined : '1970' });
      if (o.cfg) d.clockOff = 0, d.synced = false;
      out.cams.push(d);
      if (o.oldSwitch) {
        const inj = mk('injector', 520, 150 + i * 90, { name: `インジェクタ${i + 1}` });
        wire(sw, inj, 'utp', true, null, 0); wire(inj, d, 'utp', true, 1, 0);
      } else if (c.place === 'pole' && poleMedia(req.poleDist) !== 'utp') {
        const md = poleMedia(req.poleDist), mod = md === 'mmf' ? 'sx' : 'lx';
        const mc = mk('mc', 240, 560, { name: 'メディアコンバータ1' });
        sw.ports[8].sfp = mod; mc.ports[0].sfp = mod;
        wire(sw, mc, md, true, 8, 0); wire(mc, d);
      } else wire(sw, d);
    });
    return out;
  }

  // ---------- 判定の部品 ----------
  // 要件の場所ごとに、種類と台数のカメラが置かれ、電源が入ってリンクアップしているか
  function placedOk(req, p) {
    const need = req.list.filter((c) => c.place === p);
    const here = cams().filter((d) => placeId(d) === p && camOn(d));
    const nPtz = need.filter((c) => c.kind === 'ptz').length;
    return here.length >= need.length && here.filter((d) => d.type === 'ptz').length >= nPtz;
  }
  const inPlan = (req, d) => { const n = d.ip, lo = ip2n(camIp(req, 0)); return d.src === 'static' && n >= lo && n < lo + 20; };
  const inDhcp = (d) => d.src === 'dhcp' && d.ip >= ip2n('192.168.10.100') && d.ip <= ip2n('192.168.10.199');
  function addrOk(req) {
    const C = cams(); if (!C.length) return false;
    if (req.addr === 'dhcp') return C.every((d) => inDhcp(d) && d.prefix === 24);
    const ips = C.map((d) => d.ip);
    return C.every((d) => inPlan(req, d) && d.prefix === 24 && cfgIs(d, 'gw', '192.168.10.1')) && new Set(ips).size === ips.length;
  }
  const recAllOk = (nv) => { const C = cams(); return !!nv && C.length > 0 && C.every((c) => c.ip && nv.recOk(n2ip(c.ip))); };
  const allSynced = () => { const L = cams().concat(nvrs()); return L.length > 0 && L.every((d) => synced(d)); };
  const httpClosed = () => cams().every((d) => d.svc['tcp/80'] === 'closed');
  const HINT_TIME = ['時刻は各機器の「SNTP サーバ」の設定で合わせます。', '見る場所：カメラと録画機の設定欄の「SNTPサーバ」と、「今すぐ同期」の結果。', '全カメラと録画機の SNTP サーバを 192.168.10.5 にして「設定を適用」→「今すぐ同期」。'];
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
  function buildDesign(sc, R) {
    const req = genReq(R); E.req = req;
    site(['entrance', 'panel', 'pole', 'rack']);
    NL.dists = Object.assign({}, NL.dists, { 'rack|pole': req.poleDist });
    NL.places.forEach((p) => { if (p.id === 'pole') p.dist = req.poleDist; });
    preDevs(req, null);
    const nC = req.list.filter((c) => c.kind === 'camera').length, nZ = req.list.length - nC;
    inv([{ item: 'camera', n: nC }].concat(nZ ? [{ item: 'ptz', n: nZ }] : []).concat([
      { item: 'nvr4', n: 1 }, { item: 'nvr8', n: 1 }, { item: 'nvr8l', n: 1 }, { item: 'nvr16', n: 1 },
      { item: 'switch', n: 1 }, { item: 'poesw', n: 1 }, { item: 'injector', n: 2 }, { item: 'mc', n: 1 },
      { item: 'sfp-sx', n: 2 }, { item: 'sfp-lx', n: 2 }, { item: 'utp', n: req.list.length + 4 }, { item: 'mmf', n: 1 }, { item: 'smf', n: 1 },
    ]));
    sc.situation = `お客様の拠点に、防犯カメラと[[nvr|録画機]]を新しく入れます。要件書（手元の資料）を満たすように、機器を選んで設置・配線し、設定までを仕上げます。事務所ラックには ${[req.time === 'sntp' ? 'SNTP サーバ' : '管理PC', req.addr === 'dhcp' ? '拠点ルータ' : ''].filter(Boolean).join('と')}が設置済みです（まだどこにもつないでいません）。`;
    sc.conditions = ['機器はインベントリから選んで使います。使わない機器があってもかまいません。', '録画機・スイッチは事務所ラックに置きます。', '距離と給電（PoE の規格）に注意して、ケーブルと機器を選びます。'];
    sc.docs = [{ t: '要件書（お客様の要望）', head: ['項目', '内容'], rows: reqRows(req) }, { t: 'アドレス計画', head: ['機器', '設定'], rows: planRows(req) }, SPEC_DOC, calcDoc(req)];
    const places = ['entrance', 'panel', 'pole'].filter((p) => req.list.some((c) => c.place === p));
    const G = [
      { t: 'カメラを要件どおりに設置して、電源を入れる', subs: places.map((p) => { const L = req.list.filter((c) => c.place === p); return [`${PLACE_N[p]}に${L.map((c) => KIND_N[c.kind]).join('・')} ${L.length} 台があり、電源が入ってリンクアップしている`, () => placedOk(req, p)]; }), hints: ['カメラは PoE で電源を受け取ります。PoE で給電できる機器と、距離ごとに使えるケーブルを確かめます。', '見る場所：インベントリの仕様（PoE の規格・最大距離）と、設置場所の横の「事務所ラックから n m」。', poleAnswer(req) + ' 入口・制御盤は 100 m 以内なので、LAN ケーブルで PoE スイッチ（事務所ラック）につなぎます。'] },
      { t: '[[nvr|録画機]]を選び、全カメラを録画する', subs: [
        ['要件（台数・保存日数・予算）に合う録画機が事務所ラックにある', () => nvrs().some((d) => d.item === req.nvr && placeId(d) === 'rack')],
        ['録画機が全カメラに接続して録画できている（[[rtsp|RTSP]]）', () => recAllOk(nvrs().find((d) => d.item === req.nvr))],
      ], hints: ['録画機は「何台まで録画できるか」と「HDD の容量」で選びます。増設の予定も見込みます。', '見る場所：要件書の台数・保存日数、機器の仕様のビットレート、録画容量の計算式。', nvrAnswer(req) + ' 録画機を事務所ラックに置いて PoE スイッチにつなぎ、IP を 192.168.10.200 にして全カメラを登録します。'] },
      addrGoal(req, () => nvrs().some((d) => d.item === req.nvr && d.src === 'static' && d.ip === ip2n('192.168.10.200'))),
      timeGoal(req),
    ];
    if (req.http) G.push({ t: 'セキュリティ要件', subs: [['全カメラの HTTP（TCP 80）が CLOSED', () => cams().length > 0 && httpClosed()]], hints: ['使わない待ち受けポートは閉じておきます。', '見る場所：カメラの「ポート番号（待ち受け状態）」。', '各カメラの HTTP（TCP 80）を CLOSED にします。HTTPS（TCP 443）と RTSP（TCP 554）は OPEN のままにします。'] });
    E.goalsList = G;
  }

  // ---------- 機器設定（配線済み・工場出荷時の機器を設定する）----------
  function buildConfig(sc, R) {
    const req = genReq(R); E.req = req;
    buildSite(req, { cfg: false });
    inv([{ item: 'utp', n: 2 }]);
    sc.situation = `機器の設置と配線は終わっています。カメラと録画機は工場出荷時のまま（DHCP。${req.addr === 'dhcp' ? '拠点ルータの DHCP サーバはまだ無効なので、169.254 になっています' : 'この拠点には DHCP サーバがないので 169.254 になります'}）です。要件書とアドレス計画のとおりに設定します。`;
    sc.conditions = ['配線は変えずに、設定だけで仕上げます。', '録画機は要件に合う機種が設置済みです。'];
    sc.docs = [{ t: '要件書（お客様の要望）', head: ['項目', '内容'], rows: reqRows(req) }, { t: 'アドレス計画', head: ['機器', '設定'], rows: planRows(req) }];
    const G = [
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
    const v = ['cam', 'nvr', 'poe'][Math.floor(R() * 3)];
    E.variant = v;
    if (v === 'poe') return buildMigrate(sc, R);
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
      sc.docs = [{ t: '要件書（新しい要望）', head: ['項目', '内容'], rows: reqRows(req).filter((r) => !/^時刻|^セキュリティ/.test(r[0])) }, { t: '今の録画機の設定', head: ['項目', '設定'], rows: [['機種', 'NVR-4（4 台まで・HDD 2 TB）'], ['IP アドレス', '192.168.10.200/24 ・GW 192.168.10.1'], ['SNTP サーバ', '192.168.10.5'], ['登録しているカメラ', camList.join('、')]] }, SPEC_DOC, calcDoc(req)];
      const isNew = T.isNew;
      E.goalsList = [
        { t: '要件に合う録画機に入れ替える', subs: [
          ['要件（台数・保存日数・予算）に合う機種の新しい録画機が、事務所ラックにある', () => S.devs.some((d) => isNew(d) && d.item === req.nvr && placeId(d) === 'rack')],
          ['旧録画機を取り外した', () => !nmd('録画機（旧）')],
          ['新しい録画機が全カメラを録画できている（IP 192.168.10.200）', () => { const n = S.devs.find(isNew); const ok = !!n && n.ip === ip2n('192.168.10.200') && recAllOk(n); if (ok && T.downAt != null && T.recAt == null) T.recAt = Math.max(...Object.values(n.rec).map((r) => r.okFrom || 0)); return ok; }],
          ['新しい録画機の時刻が合っている', () => { const n = S.devs.find(isNew); return !!n && synced(n); }],
        ], hints: ['保存日数が延びると必要な容量が増え、増設するとチャンネル数も増えます。', '見る場所：要件書・機器の仕様・録画容量の計算式。今の録画機の設定も控えておきます。', nvrAnswer(req) + ' 新しい録画機を事務所ラックに置き、IP 192.168.10.200・SNTP 192.168.10.5・登録カメラを今と同じに設定してから入れ替えます。'] },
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
    inv([{ item: kind === 'ptz' ? 'ptz' : 'camera', n: 1, note: '交換用（工場出荷時：DHCP）' }, { item: 'utp', n: 1, note: '新しいカメラ用' }]);
    const before = new Set(S.devs.map((d) => d.name)); // 元に戻す（undo）で機器が作り直されても変わらないよう、名前で見分ける
    const isNew = (d) => isCam(d) && !before.has(d.name);
    const T = startTrack(oldName, isNew, (d) => d.cfg.mode === 'static' && cfgIs(d, 'ip', ipS) && cfgIs(d, 'gw', '192.168.10.1') && cfgIs(d, 'sntp', '192.168.10.5') && (String(d.cfg.mask).trim() === '255.255.255.0' || String(d.cfg.mask).trim() === '/24'), ipS);
    sc.situation = `${PLACE_N[req.list[k].place]}の${KIND_N[kind]}（${oldName}）が古くなったので、新しい同じ種類のカメラに入れ替えます。録画機の設定は変えずに録画を続けたいので、新しいカメラには旧カメラと同じ設定を入れます。`;
    sc.conditions = ['入れ替えのあいだも、できるだけ録画を止めないようにします。', '旧カメラは取り外してインベントリに戻します。', '録画機・スイッチの設定は変えません。'];
    sc.docs = [{ t: '旧カメラの設定（台帳）', head: ['項目', '設定'], rows: [['IP アドレス', `${ipS}/24（固定）`], ['ゲートウェイ', '192.168.10.1'], ['SNTP サーバ', '192.168.10.5'], ['つながっている先', `${peerOf(c0) ? peerOf(c0).name : ''}`]] }, { t: 'アドレス計画', head: ['機器', '設定'], rows: planRows(req) }];
    E.goalsList = [
      { t: '新しいカメラに入れ替える', subs: [
        ['旧カメラを取り外した', () => !nmd(oldName)],
        [`新しいカメラが${PLACE_N[req.list[k].place]}にあり、電源が入ってリンクアップしている`, () => S.devs.some((d) => isNew(d) && placeId(d) === req.list[k].place && camOn(d))],
        [`新しいカメラが旧カメラと同じ設定（${ipS}）で録画されている`, () => { const n = S.devs.find(isNew); const nv = nvrs()[0]; const ok = !!n && !!nv && n.ip === ip2n(ipS) && T.downAt != null && nv.recOk(ipS, T.downAt); if (ok && T.recAt == null) T.recAt = nv.rec[ipS].okFrom; return ok; }],
        ['新しいカメラの時刻が合っている', () => { const n = S.devs.find(isNew); return !!n && synced(n); }],
      ], hints: ['録画機は IP アドレスでカメラを見分けます。同じ IP にすれば、録画機の設定を変えずに済みます。', '見る場所：手元の資料の「旧カメラの設定」と、新しいカメラの設定欄。', `新しいカメラを${PLACE_N[req.list[k].place]}に置き、固定IP ${ipS}・マスク 255.255.255.0・GW 192.168.10.1・SNTP 192.168.10.5 に設定してから、旧カメラを外してつなぎ替えます。`] },
      orderGoal(T, { old: '旧カメラ', neu: '新しいカメラ' }),
    ];
  }
  // 旧構成（PoE 非対応の L2 スイッチ＋カメラごとのインジェクタ）を、PoE スイッチ 1 台にまとめる
  function buildMigrate(sc, R) {
    const req = genReq(R, { poleDist: 80, noPtz: true, addr: 'static', time: 'sntp' });
    E.req = req;
    buildSite(req, { cfg: true, oldSwitch: true });
    inv([{ item: 'poesw', n: 1 }, { item: 'utp', n: req.list.length + 3 }]);
    sc.situation = `この拠点は、PoE に対応していない L2 スイッチと、カメラごとの PoE インジェクタで組まれています。お客様から「機器を減らして、ラックをすっきりさせたい」という要望がありました。PoE スイッチ 1 台にまとめ、インジェクタを撤去します。`;
    sc.conditions = ['カメラ・録画機・SNTP サーバの設定は変えません。', '旧 L2 スイッチとインジェクタは取り外してインベントリに戻します。'];
    sc.docs = [{ t: '今の構成', head: ['機器', '内容'], rows: [['L2スイッチ（旧）', 'PoE 非対応。録画機・SNTP サーバ・各インジェクタをつないでいる'], ['インジェクタ', `カメラ ${req.list.length} 台に 1 台ずつ（802.3af で給電）`], ['カメラ', req.list.map((c, i) => `${camName(c, i, req)} ${camIp(req, i)}`).join('、')]] }, { t: 'アドレス計画', head: ['機器', '設定'], rows: planRows(req) }];
    E.goalsList = [
      { t: 'PoE スイッチ 1 台にまとめる', subs: [
        ['PoE スイッチが事務所ラックにある', () => S.devs.some((d) => d.item === 'poesw' && placeId(d) === 'rack')],
        ['旧 L2 スイッチとインジェクタをすべて取り外した', () => !S.devs.some((d) => d.item === 'switch' || d.type === 'injector')],
        ['全カメラが PoE スイッチから直接給電されている', () => cams().length === req.list.length && cams().every((d) => camOn(d) && peerOf(d) && peerOf(d).item === 'poesw')],
      ], hints: ['PoE スイッチは、データと電力を同じ LAN ケーブルで送れます。インジェクタは要らなくなります。', '見る場所：各カメラの「状態」（どこから給電されているか）と、配線。', 'PoE スイッチを事務所ラックに置き、録画機・SNTP サーバ・各カメラを PoE スイッチにつなぎ替えます。旧 L2 スイッチとインジェクタは取り外します。'] },
      { t: '入れ替えたあとも、今までどおり動く', subs: [['録画機が全カメラを録画できている', () => recAllOk(nvrs()[0])], ['全カメラと録画機の時刻が合っている', () => allSynced()]], hints: ['設定は変えていないので、つなぎ直せば元どおり動くはずです。', '見る場所：録画機の「録画（カメラの登録）」と、各機器の時刻。', '全機器が PoE スイッチにつながっていれば、録画と時刻同期は自動で戻ります（録画機の「今すぐ接続を確認」で早く確かめられます）。'] },
    ];
  }

  const TROUBLE_DOCS = [
    { t: 'あるべき設定（設計書）', head: ['機器', 'アドレス・設定'], rows: [
      ['拠点ルータ', 'LAN 192.168.10.1/24 ／ WAN 203.0.113.2/30（事業者側 203.0.113.1）'],
      ['拠点ルータの経路', 'デフォルトルート 0.0.0.0/0 → ネクストホップ 203.0.113.1'],
      ['拠点ルータの機能', 'NAT 有効 ／ ファイアウォールのルールなし ／ DHCP サーバ有効（NTP サーバのオプション 192.168.10.5）'],
      ['カメラA', '192.168.10.11/24（固定）・SNTP サーバ 192.168.10.5'],
      ['カメラB', 'DHCP で取得（アドレスと SNTP サーバをルータから受け取る）・光ファイバー経由'],
      ['制御コントローラ', '192.168.10.20/24（固定）・SNTP サーバ 192.168.10.5・管理サーバ 198.51.100.10（TCP 443）'],
      ['オンプレ SNTP サーバ', '192.168.10.5/24（UDP 123 で待ち受け）'],
      ['全機器のゲートウェイ', '192.168.10.1'],
    ] },
    { t: '切り分けの手順書', head: ['順番', '確かめること'], rows: [['①', 'ランプ・ケーブル・ポートの有効／無効'], ['②', 'IP アドレス・マスク'], ['③', 'ゲートウェイ・SNTP サーバの設定'], ['④', 'ルータの経路・NAT・ファイアウォール・DHCP'], ['⑤', 'ポート（待ち受け）']] },
  ];
  // 障害の一覧。aff は症状（A=カメラA の時刻／B=カメラB の時刻／C=コントローラの時刻／S=管理サーバへの定期通信）
  const FAULTS = [
    { id: 'a_cable', aff: 'A', t: () => 'カメラA のケーブルが抜けていた', fix: 'カメラA とスイッチの間のケーブルをタップし、「挿す」を押します。', ok: () => linkOk(nmd('カメラA')) },
    { id: 'a_ip', aff: 'A', t: (v) => `カメラA の IP アドレスが ${v.aip} になっていた（別のネットワーク）`, fix: 'カメラA を選び、IP アドレスを設計書のとおり 192.168.10.11 にして「設定を適用」を押します。', ok: () => cfgIs(nmd('カメラA'), 'ip', '192.168.10.11') },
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
  ];
  E.FAULTS = FAULTS;
  // ---------- 障害切り分け ----------
  function buildTrouble(sc, R) {
    const pick = (a) => a[Math.floor(R() * a.length)];
    // 障害の数（2〜4）と種類をシードから決める
    const pool = FAULTS.slice();
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    const n = 2 + Math.floor(R() * 3);
    const F = new Set(E.force || pool.slice(0, n).map((f) => f.id)); // E.force はテスト用（障害を指定する）
    const v = { aip: pick(['192.168.11.11', '192.168.1.11', '10.0.10.11']), asntp: pick(['192.168.10.50', '192.168.10.55', '192.168.10.1']), cgw: pick(['192.168.10.2', '192.168.10.254', '192.168.1.1']), dntp: pick(['192.168.10.50', '192.168.10.15']), nip: pick(['192.168.10.15', '192.168.10.50']) };
    E.faults = FAULTS.filter((f) => F.has(f.id)).map((f) => ({ id: f.id, aff: f.aff, t: f.t(v), fix: f.fix, ok: f.ok }));
    // 拠点の構成（Step 6 と同じ配置）
    site(['entrance', 'panel', 'pole', 'rack']);
    const sw = mk('poesw', 620, 430, { name: 'PoEスイッチ1' });
    sw.ports[8].sfp = 'sx';
    const camA = mk('camera', 170, 150, { name: 'カメラA', clock: '1970', cfg: st(F.has('a_ip') ? v.aip : '192.168.10.11', '192.168.10.1', { sntp: F.has('a_sntp') ? v.asntp : '192.168.10.5' }) });
    const ctl = mk('controller', 170, 370, { name: '制御コントローラ', skew: 6 * 60000, cfg: st('192.168.10.20', F.has('c_gw') ? v.cgw : '192.168.10.1', { sntp: '192.168.10.5', mgmt: '198.51.100.10' }) });
    const mc = mk('mc', 240, 560, { name: 'メディアコンバータ1' });
    mc.ports[0].sfp = 'sx';
    const camB = mk('camera', 110, 660, { name: 'カメラB', clock: '1970', cfg: { mode: 'dhcp', mask: '255.255.255.0', sntp: '' } });
    const ntp = mk('sntp', 640, 640, { name: 'オンプレSNTPサーバ', stratum: 1, refId: 'GPS', svc: { 'udp/123': F.has('n_closed') ? 'closed' : 'open' }, cfg: st(F.has('n_ip') ? v.nip : '192.168.10.5', '192.168.10.1') });
    const p = provider({ mgmt: true });
    const rt = mk('router', 590, 150, ROUTER_PRESET({ noDefault: F.has('r_def'), fw: F.has('r_fw') ? [{ proto: 'tcp', port: 443, action: 'DROP' }] : [], dhcp: { on: !F.has('r_dhcp'), ntp: F.has('r_dntp') ? v.dntp : '192.168.10.5' } }));
    if (F.has('r_nat')) rt.nat.on = false;
    wire(camA, sw, 'utp', !F.has('a_cable'));
    wire(ctl, sw); wire(ntp, sw, 'utp', !F.has('n_cable'));
    wire(sw, mc, 'mmf', !F.has('fiber'), 8, 0);
    wire(camB, mc);
    wire(rt, sw); wire(rt, p.onu, 'utp', !F.has('r_wan'));
    if (F.has('c_port')) { const k = sw.ports.findIndex((x) => x.link && (x.link.a.dev === ctl || x.link.b.dev === ctl)); if (k >= 0) NL.setAdmin(sw, k, false); }
    inv([{ item: 'utp', n: 2 }, { item: 'camera', n: 1, note: '交換用' }]);
    // 報告（症状）と条件
    const has = (c) => E.faults.some((f) => f.aff.includes(c));
    const rep = [];
    const tm = ['A', 'B', 'C'].filter(has).map((c) => ({ A: 'カメラA', B: 'カメラB', C: '制御コントローラ' })[c]);
    if (tm.length) rep.push(`「${tm.join('・')}の時刻が合わない」`);
    if (has('S')) rep.push('「コントローラの状態がクラウドに上がらない」');
    sc.situation = `引き渡し前の点検で、${rep.join('、')}と報告されました。設計書（手元の資料）と見比べながら機器を調べ、すべて直します。`;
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
      '何台も同じ症状なら共通の部分（時刻サーバ）を、1 台だけなら、その機器の配線・アドレス・設定を疑います。機器を選んで「今すぐ同期」を押し、ログでどこで止まるかを見ましょう。',
      '設計書と見比べる場所：ケーブルとランプ → IP アドレス → SNTP サーバの設定 → 時刻サーバの待ち受け（UDP 123）。DHCP の機器は、ルータの DHCP サーバと、そこで配る NTP サーバも確かめます。',
    ] });
    if (has('S')) goals.push({ t: '報告：コントローラの状態がクラウドに上がらない', subs: [['制御コントローラ → 管理サーバ（TCP 443）へ届く', () => { const c = nmd('制御コントローラ'); return !!c && !!S.flags['status:' + c.id] && !!c.mgmtOk; }]], hints: [
      'コントローラから管理サーバ（198.51.100.10）へ Ping し、「今すぐ送信」も押して、ログでどこで止まるかを見ます。端末の中・ルータ・ルータより先のどこで止まるかで切り分けます。',
      '設計書と見比べる場所：コントローラのゲートウェイ → ルータの経路・NAT・ファイアウォール → WAN 側のケーブル。Ping は通るのに定期通信（TCP 443）だけ失敗するなら、ポートの遮断を疑います。',
    ] });
    goals.push({ t: '見つけて直した障害', found: true, subs: fs.map((f) => [f.t, f.ok, f.fix]) });
    return goals;
  }


  // ---------- 出題 ----------
  E.build = function (sc) {
    if (!E.seed) E.seed = E.newSeed();
    const R = rng32(E.seed);
    const keys = Object.keys(TYPES);
    const r0 = R();
    E.type = E.pick === 'auto' ? keys[Math.floor(r0 * keys.length)] : E.pick;
    E.goalsList = []; E.faults = []; E.track = null; E.req = null; E.variant = null;
    ({ design: buildDesign, config: buildConfig, replace: buildReplace, trouble: buildTrouble })[E.type](sc, R);
    sc.conditions = (sc.conditions || []).concat([`問題番号 #${E.seed}（${TYPES[E.type]}）。「この問題を最初から」で同じ問題をやり直せます。`]);
  };
  E.goals = () => E.goalsList || [];
})();
