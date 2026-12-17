'use strict';
/*
 * ネットワーク基礎シミュレータ — エンジン
 * 準拠: RFC 791 (IPv4) / RFC 826 (ARP) / RFC 1918 (プライベートIP) / RFC 3927 (IPv4 リンクローカル)
 *       RFC 4330・5905 (SNTPv4 / NTPv4) / RFC 6335 (ポート番号の区分)
 * 時間は「シミュレーション時間（ms）」で進む。表示速度は倍速で変えられる。
 */
(function () {
  const NL = (window.NL = {});
  const BC = 'ff:ff:ff:ff:ff:ff';
  const ZMAC = '00:00:00:00:00:00';
  const BCIP = 0xffffffff;
  NL.BC = BC;
  NL.ZONE_X = 840; // これより右がクラウド／インターネット側

  // 1ホップの伝送演出時間（シミュレーション ms）
  const HOP = { utp: 650, mmf: 520, smf: 520, carrier: 1300, dc: 520 };
  // タイマー。RFC 3927 §9 の定数はそのまま、DHCP の待ち時間だけシミュレータ用に短縮。
  const T = {
    ARP_TIMEOUT: 6000,
    PING_TIMEOUT: 30000,
    DHCP_TRY: [0, 3000, 6000],
    DHCP_GIVEUP: 9000,
    DHCP_RETRY_BG: 30000,
    PROBE_WAIT: 1000, PROBE_NUM: 3, PROBE_MIN: 1000, PROBE_MAX: 2000,
    ANNOUNCE_WAIT: 2000, ANNOUNCE_NUM: 2, ANNOUNCE_INTERVAL: 2000,
    MAX_CONFLICTS: 10, RATE_LIMIT_INTERVAL: 60000,
    SNTP_POLL: 64000, // 2^6 秒。RFC 5905 の MINPOLL は 2^4=16 秒、RFC 4330 は 15 秒未満を禁止
    SNTP_TIMEOUT: 30000,
    STATUS_INTERVAL: 30000,
    REC_INTERVAL: 20000, // 録画機がカメラへの接続（RTSP・TCP 554）を確かめる間隔（シミュレーション用）
  };
  NL.T = T;
  NL.HOP = HOP;

  // ---------- アドレス計算 ----------
  function ip2n(s) {
    if (s == null) return null;
    const p = String(s).trim().split('.');
    if (p.length !== 4) return null;
    let n = 0;
    for (const x of p) {
      if (!/^\d{1,3}$/.test(x)) return null;
      const v = +x;
      if (v > 255) return null;
      n = n * 256 + v;
    }
    return n >>> 0;
  }
  function n2ip(n) {
    if (n == null) return '—';
    return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
  }
  function pmask(p) { return p <= 0 ? 0 : (0xffffffff << (32 - p)) >>> 0; }
  function netOf(ip, p) { return (ip & pmask(p)) >>> 0; }
  function isLL(ip) { return ip >>> 16 === 0xa9fe; }
  function isPrivate(ip) {
    return ip >>> 24 === 10 || ip >>> 20 === 0xac1 || ip >>> 16 === 0xc0a8;
  }
  function parsePrefix(s) {
    s = String(s == null ? '' : s).trim();
    if (s.startsWith('/')) s = s.slice(1);
    if (/^\d{1,2}$/.test(s)) { const p = +s; return p <= 32 ? p : null; }
    const m = ip2n(s);
    if (m == null) return null;
    let p = 0, zero = false;
    for (let i = 31; i >= 0; i--) {
      if ((m >>> i) & 1) { if (zero) return null; p++; } else zero = true;
    }
    return p;
  }
  // 名前（ホスト名・ドメイン名）の形：英数字・ハイフン・ドットで、英字を 1 つ以上含む（RFC 1034 §3.5 の形を簡略化）
  const isName = (s) => /^(?=.*[a-z])[a-z0-9-]+(\.[a-z0-9-]+)*\.?$/i.test(String(s || '').trim());
  NL.u = { ip2n, n2ip, pmask, netOf, isLL, isPrivate, parsePrefix, isName, mask: (p) => n2ip(pmask(p)) };

  function mulberry(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function fnv(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return h >>> 0;
  }
  const clone = (o) => JSON.parse(JSON.stringify(o));

  // ---------- シミュレーション状態 ----------
  const S = (NL.S = {
    t: 0, speed: 1, paused: false,
    devs: [], links: [], q: [], flights: [], fx: [], log: [],
    logId: 0, uid: 1, flags: {}, T0: Date.now(), rng: Math.random, ver: 0, listeners: [],
  });
  let seq = 0;

  NL.reset = function (seed) {
    S.t = 0; S.q = []; S.flights = []; S.fx = []; S.log = []; S.flags = {};
    S.devs = []; S.links = []; S.rng = mulberry(seed || 12345); S.T0 = Date.now(); S.ver++;
    NL.inv = []; NL.places = []; NL.dists = {};
    for (const k in nameCount) delete nameCount[k];
  };
  NL.now = () => S.T0 + S.t;

  NL.at = function (dt, fn) {
    const e = { t: S.t + Math.max(0, dt), fn, dead: false };
    let lo = 0, hi = S.q.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (S.q[m].t <= e.t) lo = m + 1; else hi = m; }
    S.q.splice(lo, 0, e);
    return e;
  };
  NL.advance = function (dt) {
    const end = S.t + dt;
    let guard = 0;
    while (S.q.length && S.q[0].t <= end && guard++ < 5000) {
      const e = S.q.shift();
      S.t = Math.max(S.t, e.t);
      if (!e.dead) { try { e.fn(); } catch (err) { console.error(err); } }
    }
    S.t = end;
    if (NL.onTick) { try { NL.onTick(S.t); } catch (err) { console.error(err); } } // 問題ごとの計測（録画のロスなど。loadScenario で外す）
  };

  NL.log = function (dev, kind, text, frame, meta) {
    const e = {
      id: ++S.logId, t: S.t, dev: dev ? dev.name : '', devId: dev ? dev.id : null,
      kind, text, frame: frame ? clone(frame) : null, meta: meta ? clone(meta) : null,
    };
    S.log.push(e);
    if (S.log.length > 600) S.log.splice(0, S.log.length - 600);
    return e;
  };
  NL.emit = function (ev, data, key) {
    S.flags[ev] = true;
    if (key != null) S.flags[ev + ':' + key] = true;
    for (const l of S.listeners) l(ev, data);
  };
  NL.fx = function (dev, kind, text) {
    if (NL.onFx) { try { NL.onFx(dev, kind, text); } catch (e) { console.error(e); } }
    S.fx.push({ devId: dev.id, kind, text, at: performance.now() });
    if (S.fx.length > 40) S.fx.shift();
  };

  function pad(n, w = 2) { return String(n).padStart(w, '0'); }
  NL.fmtClock = function (ms) {
    const d = new Date(ms);
    return {
      date: `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`,
      time: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
      ms: pad(d.getMilliseconds(), 3),
    };
  };
  NL.fmtTs = function (ms) { const c = NL.fmtClock(ms); return `${c.date} ${c.time}.${c.ms}`; };
  NL.fmtSpan = function (ms) {
    const a = Math.abs(ms);
    if (a < 1000) return `${a.toFixed(0)} ms`;
    if (a < 60000) return `${(a / 1000).toFixed(1)} 秒`;
    if (a < 3600000) return `${(a / 60000).toFixed(1)} 分`;
    if (a < 86400000 * 2) return `${(a / 3600000).toFixed(1)} 時間`;
    if (a < 86400000 * 400) return `${(a / 86400000).toFixed(0)} 日`;
    return `${(a / 86400000 / 365.25).toFixed(1)} 年`;
  };
  NL.fmtOff = (ms) => (ms >= 0 ? '+' : '−') + NL.fmtSpan(ms);

  function genMac() {
    const b = [0x02];
    for (let i = 0; i < 5; i++) b.push(Math.floor(S.rng() * 256));
    return b.map((x) => pad(x.toString(16))).join(':');
  }
  const eph = () => 49152 + Math.floor(S.rng() * 16384); // ダイナミック／プライベートポート番号（RFC 6335・JPNIC）

  // ---------- 機器の種類 ----------
  const TYPES = (NL.TYPES = {
    laptop: { label: 'キッティング用ノートPC', cls: 'host' },
    pc: { label: 'PC', cls: 'host' },
    camera: { label: 'ネットワークカメラ', cls: 'host', auto: true, watch: true },
    ptz: { label: 'PTZネットワークカメラ', cls: 'host', auto: true, watch: true },
    injector: { label: 'PoEインジェクタ', cls: 'rep' },
    mc: { label: 'PoE対応メディアコンバータ', cls: 'rep' },
    onu: { label: 'ONU（回線終端装置）', cls: 'rep' },
    controller: { label: '制御コントローラ', cls: 'host', auto: true, watch: true },
    nvr: { label: 'ネットワーク録画機（NVR）', cls: 'host', auto: true, watch: true },
    // アナログの機器（SPEC §3.10。方式・距離は架空のカタログ）
    acam: { label: 'アナログカメラ', cls: 'analog' },
    psu: { label: 'DC電源ユニット', cls: 'analog' },
    dvr: { label: 'DVR（アナログ録画機）', cls: 'host', auto: true, watch: true },
    encoder: { label: 'ビデオエンコーダ', cls: 'host', auto: true, watch: true },
    server: { label: 'オンプレサーバ', cls: 'host' },
    sntp: { label: 'SNTPサーバ', cls: 'host' },
    dns: { label: 'DNSサーバ', cls: 'host' },
    mgmt: { label: '管理サーバ', cls: 'host' },
    switch: { label: 'L2スイッチ', cls: 'switch' },
    router: { label: '拠点ルータ', cls: 'router' },
    cloudgw: { label: 'クラウド側GW（ISP網）', cls: 'router' },
    rack: { label: '19 インチラック', cls: 'passive' },
    pdu: { label: '電源タップ（PDU）', cls: 'passive' },
    monitor: { label: 'モニタ', cls: 'passive' },
  });
  NL.SVC_NAMES = {
    icmp: 'Ping応答（ICMP Echo）', 'tcp/22': 'SSH', 'tcp/80': 'HTTP（設定画面）', 'tcp/443': 'HTTPS',
    'tcp/554': 'RTSP（映像配信）', 'tcp/502': 'Modbus/TCP', 'udp/123': 'SNTP / NTP', 'udp/67': 'DHCP サーバ', 'udp/53': 'DNS（名前解決）',
  };
  const SVC_BY = {
    camera: { 'tcp/80': 'open', 'tcp/443': 'open', 'tcp/554': 'open' },
    ptz: { 'tcp/80': 'open', 'tcp/443': 'open', 'tcp/554': 'open' },
    controller: { 'tcp/22': 'open', 'tcp/502': 'open' },
    nvr: { 'tcp/80': 'open', 'tcp/443': 'open' },
    dvr: { 'tcp/80': 'open', 'tcp/443': 'open' },
    encoder: { 'tcp/80': 'closed', 'tcp/443': 'open', 'tcp/554': 'closed' },
    sntp: { 'udp/123': 'open' },
    dns: { 'udp/53': 'open' },
    mgmt: { 'tcp/443': 'open', 'tcp/22': 'open' },
    server: { 'tcp/22': 'open', 'tcp/443': 'open' },
  };

  // ---------- 物理部材（SPEC §3.1.1） ----------
  const RJ = (n, pse) => ({ name: n, kind: 'rj45', pse: pse || null });
  const SF = (n) => ({ name: n, kind: 'sfp' });
  NL.ITEMS = {
    laptop: { type: 'laptop', cat: 'dev', label: 'キッティング用ノートPC', short: 'ノートPC', power: 'battery', spec: 'RJ45×1 ／ バッテリー駆動 ／ 初期設定は DHCP' },
    camera: { type: 'camera', cat: 'dev', label: '固定ネットワークカメラ', short: '固定カメラ', power: 'poe', pd: 'af', res: '1920x1080', br: 4, spec: '最大解像度 1920×1080（架空）／ 録画時の平均ビットレート 4 Mbps（例）／ RJ45×1 ／ PoE 受電専用 IEEE 802.3af（12.95 W 以下）' },
    camll: { type: 'camera', cat: 'dev', label: 'ネットワークカメラ（リンクローカル動作）', short: 'LLカメラ', power: 'poe', pd: 'af', res: '1920x1080', br: 4, llOnly: true, art: 'camera', use: 'アドレスの設定を持たず、169.254 で自分で名乗るカメラ', spec: '最大解像度 1920×1080（架空）／ 録画時の平均ビットレート 4 Mbps（例）／ RJ45×1 ／ PoE 受電専用 IEEE 802.3af ／ IP アドレスはリンクローカル（169.254.0.0/16。RFC 3927）だけ。固定 IP・DHCP の設定はない ／ 映像を RTSP（TCP 554）で配信' },
    ptz: { type: 'ptz', cat: 'dev', label: 'PTZネットワークカメラ', short: 'PTZカメラ', power: 'poe', res: '1920x1080', br: 6, pd: 'at', spec: '最大解像度 1920×1080（架空）／ 録画時の平均ビットレート 6 Mbps（例）／ RJ45×1 ／ PoE 受電専用 IEEE 802.3at（25.5 W 以下）。旋回・ズームのモーターがあるため 802.3af では電力が足りない' },
    // ネットワークカメラの形（ビットレート・PoE の規格は例。SPEC §1.1）
    dome: { type: 'camera', cat: 'dev', label: 'ドーム型ネットワークカメラ', short: 'ドームカメラ', art: 'dome', power: 'poe', pd: 'af', res: '1920x1080', br: 4, use: '屋内の天井に付ける。目立ちにくく、向きがわかりにくい', spec: '最大解像度 1920×1080（架空）／ 屋内・天井用 ／ 録画時の平均ビットレート 4 Mbps（例）／ RJ45×1 ／ PoE 受電 IEEE 802.3af' },
    bullet: { type: 'camera', cat: 'dev', label: 'バレット型ネットワークカメラ（赤外線付き）', short: 'バレットカメラ', art: 'bullet', power: 'poe', pd: 'at', res: '2560x1920', br: 5, use: '屋外の壁やポールに付ける。赤外線で夜も撮れる（防水）', spec: '最大解像度 2560×1920（架空）／ 屋外用・赤外線照明付き ／ 録画時の平均ビットレート 5 Mbps（例）／ RJ45×1 ／ PoE 受電 IEEE 802.3at（PoE+。赤外線とヒーターのため）' },
    fisheye: { type: 'camera', cat: 'dev', label: '全方位（魚眼）ネットワークカメラ', short: '全方位カメラ', art: 'fisheye', power: 'poe', pd: 'af', res: '2560x1920', br: 8, use: '屋内の天井から、部屋全体を 1 台で見渡す', spec: '最大解像度 2560×1920（架空）／ 屋内・天井用・360 度 ／ 録画時の平均ビットレート 8 Mbps（例。高画素のため多い）／ RJ45×1 ／ PoE 受電 IEEE 802.3af' },
    acam: { type: 'acam', cat: 'dev', label: 'アナログカメラ（DC 12 V 別配線・架空）', short: 'アナログ(DC)', art: 'acam', power: 'dc', ports: [{ name: 'VIDEO', kind: 'bnc' }, { name: 'DC IN', kind: 'dc' }], use: '既設の古い方式。映像は同軸、電源は別の DC 電源ケーブル', spec: '映像出力 BNC×1（同軸ケーブル）／ 電源 DC 12 V（DC 電源ユニットから電源ケーブルで別に引く）／ HD-A 方式は架空の規格 ／ ネットワークにはつながらない（IP アドレスがない）' },
    acamp: { type: 'acam', cat: 'dev', label: 'アナログカメラ（同軸給電 PoC・架空）', short: 'アナログ(PoC)', art: 'acam', power: 'poc', ports: [{ name: 'VIDEO', kind: 'bnc' }], use: '既設の古い方式。同軸ケーブル 1 本で映像と電源を送る（PoC）', spec: '映像出力 BNC×1（同軸ケーブル）／ 電源は同軸ケーブルで受け取る（PoC：Power over Coax。同軸 300 m まで・架空）／ PoC で給電できる録画機・変換器につなぐ ／ ネットワークにはつながらない' },
    psu: { type: 'psu', cat: 'dev', ru: 1, label: 'DC 電源ユニット（12 V・4 回路・架空）', short: 'DC電源', art: 'psu', power: 'ac', ports: [1, 2, 3, 4].map((k) => ({ name: 'DC' + k, kind: 'dc' })), spec: 'AC 電源 → DC 12 V 出力×4 ／ アナログカメラ（別配線）に DC 電源ケーブルで給電する（100 m まで・架空）' },
    dvr4: { type: 'dvr', cat: 'dev', hdmi: true, ru: 1, label: 'DVR-4（アナログ録画機・4ch・2 TB）', short: 'DVR-4', power: 'ac', bnc: 4, poc: true, ch: 4, tb: 2, spec: 'BNC 入力×4（HD-A 方式・架空。同軸給電 PoC 対応）／ RJ45×1（設定・時刻同期用）／ HDMI 出力×1（モニタ用）／ AC 電源 ／ アナログカメラを同軸ケーブルでつないで録画する' },
    encoder: { type: 'encoder', cat: 'dev', label: 'ビデオエンコーダ（HD-A → IP・架空。PoC 給電なし）', short: 'エンコーダ', power: 'poe', pd: 'af', bnc: 1, br: 4, spec: 'BNC 入力×1（HD-A 方式・架空。カメラへの同軸給電 PoC はできない）→ RJ45×1 ／ PoE 受電 IEEE 802.3af ／ アナログの映像を IP で配信（RTSP・TCP 554。平均 4 Mbps の例）。録画機からはネットワークカメラと同じに見える' },
    encoderp: { type: 'encoder', cat: 'dev', label: 'ビデオエンコーダ PoC 給電対応（HD-A → IP・架空）', short: 'エンコーダ(PoC)', art: 'encoder', power: 'poe', pd: 'at', bnc: 1, poc: true, br: 4, spec: 'BNC 入力×1（HD-A 方式・架空。同軸でカメラへ給電できる PoC 対応）→ RJ45×1 ／ PoE 受電 IEEE 802.3at（PoE+。カメラへ送る電力の分）／ アナログの映像を IP で配信（RTSP・TCP 554。平均 4 Mbps の例）' },
    controller: { type: 'controller', cat: 'dev', label: '制御コントローラ', short: 'コントローラ', power: 'ac', spec: 'RJ45×1 ／ AC 電源' },
    nvr4: { type: 'nvr', cat: 'dev', hdmi: true, ru: 1, label: 'ネットワーク録画機 NVR-4（4ch・2 TB）', short: 'NVR-4', power: 'ac', ch: 4, tb: 2, price: 1, spec: 'RJ45×1 ／ HDMI 出力×1（モニタ用）／ AC 電源 ／ 録画できるカメラ 4 台まで ／ HDD 2 TB ／ カメラの映像を RTSP（TCP 554）で受け取る' },
    nvr8: { type: 'nvr', cat: 'dev', hdmi: true, ru: 1, label: 'ネットワーク録画機 NVR-8（8ch・4 TB）', short: 'NVR-8', power: 'ac', ch: 8, tb: 4, price: 2, spec: 'RJ45×1 ／ HDMI 出力×1（モニタ用）／ AC 電源 ／ 録画できるカメラ 8 台まで ／ HDD 4 TB ／ カメラの映像を RTSP（TCP 554）で受け取る' },
    nvr8l: { type: 'nvr', cat: 'dev', hdmi: true, ru: 1, label: 'ネットワーク録画機 NVR-8L（8ch・8 TB）', short: 'NVR-8L', power: 'ac', ch: 8, tb: 8, price: 3, spec: 'RJ45×1 ／ HDMI 出力×1（モニタ用）／ AC 電源 ／ 録画できるカメラ 8 台まで ／ HDD 8 TB ／ カメラの映像を RTSP（TCP 554）で受け取る' },
    nvr16: { type: 'nvr', cat: 'dev', hdmi: true, ru: 2, label: 'ネットワーク録画機 NVR-16（16ch・12 TB）', short: 'NVR-16', power: 'ac', ch: 16, tb: 12, price: 4, spec: 'RJ45×1 ／ HDMI 出力×1（モニタ用）／ AC 電源 ／ 録画できるカメラ 16 台まで ／ HDD 12 TB ／ カメラの映像を RTSP（TCP 554）で受け取る' },
    sntp: { type: 'sntp', cat: 'dev', ru: 1, label: 'SNTPサーバ（GPS受信機付き）', short: 'SNTPサーバ', power: 'ac', spec: 'RJ45×1 ／ AC 電源 ／ GPS から時刻を得る Stratum 1' },
    dns: { type: 'dns', cat: 'dev', ru: 1, label: 'DNSサーバ（社内・名前解決）', short: 'DNSサーバ', art: 'server', power: 'ac', spec: 'RJ45×1 ／ AC 電源 ／ 名前と IP アドレスの対応表（A レコード）を持ち、UDP 53 で問い合わせに答える（RFC 1034・1035）' },
    switch: { type: 'switch', cat: 'dev', ru: 1, label: 'L2スイッチ（PoE非対応）', short: 'L2スイッチ', power: 'ac', ports: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => RJ('P' + i)), spec: 'RJ45×8 ／ PoE 給電なし ／ AC 電源' },
    coresw: { type: 'switch', cat: 'dev', ru: 1, label: 'コアスイッチ（L2・SFP×4）', short: 'コアスイッチ', power: 'ac', ports: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => RJ('P' + i)).concat([SF('S1'), SF('S2'), SF('S3'), SF('S4')]), spec: 'RJ45×8 ＋ SFP スロット×4 ／ PoE 給電なし ／ AC 電源。各階のスイッチをまとめる幹線用' },
    segsw: { type: 'switch', cat: 'dev', ru: 1, label: 'セグメント切替スイッチ（PoE・8 ポート）', short: 'セグメント切替SW', power: 'ac', seg: true, ports: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => RJ('P' + i, 'at')), spec: 'RJ45×8（PoE+ IEEE 802.3at 給電）／ ポートごとにセグメント A・B・C を選ぶ（違うセグメントのポートどうしは通信できない。ポートベース VLAN と同じ考え方）／ AC 電源' },
    poesw: { type: 'switch', cat: 'dev', ru: 1, label: 'PoE対応L2スイッチ', short: 'PoEスイッチ', power: 'ac', ports: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => RJ('P' + i, 'at')).concat([SF('S1'), SF('S2')]), spec: 'RJ45×8（PoE+ IEEE 802.3at 給電）＋ SFP スロット×2 ／ AC 電源' },
    injector: { type: 'injector', cat: 'dev', label: 'PoEインジェクタ', short: 'インジェクタ', power: 'ac', ports: [RJ('IN'), RJ('OUT', 'af')], spec: 'IN（データのみ）→ OUT（データ＋PoE 給電 IEEE 802.3af）／ AC 電源。フレームはそのまま中継する' },
    mc: { type: 'mc', cat: 'dev', label: 'PoE対応メディアコンバータ', short: 'メディアコンバータ', power: 'ac', ports: [SF('SFP'), RJ('LAN', 'at')], spec: 'SFP スロット×1 ⇔ RJ45×1（PoE+ IEEE 802.3at 給電）／ AC 電源。光と LAN の信号を変換して中継する' },
    router: { type: 'router', cat: 'dev', ru: 1, label: '拠点ルータ', short: 'ルータ', power: 'ac', spec: 'LAN（RJ45）／ WAN（RJ45）／ AC 電源' },
    onu: { type: 'onu', cat: 'dev', label: 'ONU（回線終端装置）', short: 'ONU', power: 'ac', ports: [RJ('LAN'), { name: '回線', kind: 'pon' }], spec: '通信事業者の設備。光回線と LAN をつなぐ' },
    // v7.14：ラック・電源タップ・モニタ（SPEC §3.11）
    rack: { type: 'rack', cat: 'dev', label: '19 インチラック（12U）', short: 'ラック', power: 'none', ports: [], u: 12, spec: '19 インチ幅（EIA-310）／ 高さ 12U（1U＝44.45 mm）／ スイッチ・録画機などを上から順に載せる ／ 電源は不要' },
    pdu: { type: 'pdu', cat: 'dev', label: '電源タップ（PDU・ラック用・8 口）', short: '電源タップ', power: 'ac', ports: [], outlets: 8, ru: 0, spec: 'AC 100 V のコンセント×8 口（架空）／ 自分のプラグを壁のコンセントに挿して使う ／ ラックの背面に縦に付ける（0U）。同じ場所の機器の電源プラグを挿せる' },
    monitor: { type: 'monitor', cat: 'dev', label: 'モニタ（HDMI 入力）', short: 'モニタ', power: 'none', ports: [{ name: 'HDMI', kind: 'hdmi' }], spec: 'HDMI 入力×1 ／ 録画機の HDMI 出力につなぐと、録画機の画面が映る（このシミュレータでは電源・出力の設定は扱わない）' },
    hdmi: { cat: 'cable', label: 'HDMI ケーブル', short: 'HDMIケーブル', spec: 'HDMI ⇔ HDMI ／ 録画機とモニタをつなぐ（映像・音声）／ このシミュレータでは 15 m まで（架空。HDMI 規格は長さの上限を決めていない）／ ネットワーク（LAN）にはつなげない' },
    'sfp-sx': { cat: 'mod', mod: 'sx', label: 'SFPモジュール 1000BASE-SX', short: 'SFP-SX', spec: '波長 850 nm ／ マルチモード光ファイバー用（最大 550 m）' },
    'sfp-lx': { cat: 'mod', mod: 'lx', label: 'SFPモジュール 1000BASE-LX', short: 'SFP-LX', spec: '波長 1310 nm ／ シングルモード光ファイバー用（最大 5 km）' },
    utp: { cat: 'cable', label: 'LANケーブル（Cat6 UTP）', short: 'LANケーブル', spec: 'RJ45 ⇔ RJ45 ／ 最大 100 m（IEEE 802.3）／ PoE の電力も通る' },
    mmf: { cat: 'cable', label: '光ファイバー（マルチモード 50/125 µm）', short: '光ファイバーMM', spec: 'SFP ⇔ SFP ／ 1000BASE-SX と組み合わせて最大 550 m' },
    dcw: { cat: 'cable', label: 'DC 電源ケーブル（12 V・架空）', short: 'DC電源ケーブル', spec: 'DC 電源ユニット ⇔ アナログカメラ（別配線）の DC IN ／ 最大 100 m（架空）／ 映像・LAN は通らない' },
    coax: { cat: 'cable', label: '同軸ケーブル（HD-A 用・架空）', short: '同軸ケーブル', spec: 'BNC ⇔ BNC ／ アナログの映像を送る ／ HD-A 方式（架空）で最大 500 m ／ ネットワーク（LAN）にはつなげない' },
    smf: { cat: 'cable', label: '光ファイバー（シングルモード 9/125 µm）', short: '光ファイバーSM', spec: 'SFP ⇔ SFP ／ 1000BASE-LX と組み合わせて最大 5 km' },
  };
  // 部材の概要（何をするための機器か）。ⓘ とカタログの先頭に出す（SPEC §3.1・Issue #7）
  const ABOUT = {"laptop": "設定や確認に使う作業用のパソコン。機器の設定画面を開いたり、Ping で通信を確かめたりする", "camll": "IP アドレスの設定を持たず、つないだネットワークの中で 169.254.x.x を自分で選んで名乗るカメラ。同じセグメントの機器とだけ通信できる", "segsw": "ポートを A・B・C のグループ（セグメント）に分けられる PoE スイッチ。違うセグメントどうしは通信できず、ポートの所属を切り替えて使い分ける", "camera": "映像を撮って、ネットワーク（LAN）で録画機に送るカメラ。壁に付けて決まった方向を撮る", "ptz": "遠隔操作で向き（パン・チルト）と倍率（ズーム）を変えられるネットワークカメラ。広い場所を 1 台で見回す", "dome": "半球のカバーに入った天井付けのネットワークカメラ。目立ちにくく、どこを撮っているかわかりにくい", "bullet": "筒形で屋外向きのネットワークカメラ。赤外線で夜も撮れる", "fisheye": "魚眼レンズで、天井から部屋全体を 1 台で見渡すネットワークカメラ", "acam": "IP アドレスを持たない古い方式のカメラ。映像は同軸ケーブル、電源は DC 電源ケーブルで別に送る", "acamp": "IP アドレスを持たない古い方式のカメラ。同軸ケーブル 1 本で、映像と電源（同軸給電）を送る", "psu": "コンセントの電気を DC 12 V に変えて、DC 別配線のアナログカメラに電源を送る装置", "dvr4": "アナログカメラの映像を同軸ケーブルで受けて録画する、古い方式の録画機", "encoder": "アナログカメラの映像を IP（ネットワーク）の映像に変える変換器。録画機（NVR）からはネットワークカメラに見える", "encoderp": "アナログカメラの映像を IP の映像に変える変換器。同軸給電でカメラに電源も送れる", "controller": "工場の機械などを動かす制御機器。状態をクラウドの管理サーバへ送る", "nvr4": "ネットワークカメラの映像を LAN 経由で受けて、HDD に録画する機器（4 台まで）", "nvr8": "ネットワークカメラの映像を LAN 経由で受けて、HDD に録画する機器（8 台まで）", "nvr8l": "ネットワークカメラの映像を LAN 経由で受けて、HDD に録画する機器（8 台まで・大容量）", "nvr16": "ネットワークカメラの映像を LAN 経由で受けて、HDD に録画する機器（16 台まで）", "dns": "機器の名前（例：nvr.site.example）を IP アドレスに変える問い合わせに答えるサーバ。名前と IP アドレスの対応表を持つ", "sntp": "ネットワーク上の機器に正しい時刻を配るサーバ。機器はここに時刻を問い合わせて合わせる", "switch": "LAN ケーブルで機器どうしをつなぎ、同じネットワークの中で通信を届ける機器（電源は送らない）", "coresw": "各階・各場所のスイッチを 1 か所にまとめる幹線用のスイッチ。光ファイバーの口（SFP）が多い", "poesw": "LAN ケーブルで機器どうしをつなぎ、カメラなどに電源（PoE）も送るスイッチ。光ファイバーの口（SFP）も持つ", "injector": "PoE に対応していないスイッチとカメラの間に入れて、LAN ケーブルに電源を足す機器", "mc": "光ファイバーと LAN ケーブルの信号を変換する中継器。100 m より遠い場所へ延ばすときに使い、LAN 側に PoE で電源も送る", "router": "別のネットワーク（拠点の LAN とインターネットなど）の間で通信を中継する機器。NAT・ファイアウォール・DHCP も受け持つ", "onu": "通信事業者の光回線の終端装置。ここからインターネットへつながる", "sfp-sx": "スイッチなどの SFP スロットに挿して、マルチモード光ファイバーをつなげるようにする部品（550 m まで）", "sfp-lx": "スイッチなどの SFP スロットに挿して、シングルモード光ファイバーをつなげるようにする部品（5 km まで）", "utp": "機器どうしをつなぐ一般的なケーブル。PoE の電源も通る（100 m まで）", "mmf": "光で信号を送るケーブル。LAN ケーブルが届かない数百 m の距離に使う（SFP-SX と組み合わせる）", "smf": "光で信号を送るケーブル。km 単位の長い距離に使う（SFP-LX と組み合わせる）", "dcw": "DC 電源ユニットからアナログカメラへ電源だけを送るケーブル", "coax": "アナログカメラの映像を送るケーブル。同軸給電のカメラには電源も送る", "rack": "スイッチや録画機などをまとめて載せる棚。載せた機器の並びはラック図で確かめられる", "pdu": "コンセントの口を増やす電源タップ。ラックの機器の電源プラグをまとめて挿す", "monitor": "録画機の HDMI 出力につないで、カメラの映像や録画機の画面を映す", "hdmi": "録画機とモニタをつなぐ映像用のケーブル"};
  Object.keys(ABOUT).forEach((k) => { if (NL.ITEMS[k]) NL.ITEMS[k].about = ABOUT[k]; });
  NL.CABLE = {
    utp: { label: 'LANケーブル', port: 'rj45', max: 100 },
    mmf: { label: 'マルチモード光ファイバー', port: 'sfp', mod: 'sx', max: 550 },
    smf: { label: 'シングルモード光ファイバー', port: 'sfp', mod: 'lx', max: 5000 },
    carrier: { label: '通信事業者の光回線', port: 'pon' },
    dc: { label: 'データセンター内の配線', port: 'rj45' },
    coax: { label: '同軸ケーブル', port: 'bnc', max: 500 }, // 架空の HD-A 方式での最大距離（SPEC §1.1）
    dcw: { label: 'DC電源ケーブル', port: 'dc', max: 100 }, // 架空（12 V の電圧降下を考えた目安）
    hdmi: { label: 'HDMIケーブル', port: 'hdmi', max: 15 }, // 架空（HDMI 規格は長さの上限を決めていない。SPEC §1.1）
  };
  NL.POC_MAX = 300; // 同軸給電（PoC）で届く距離（架空）
  const PORTK = { rj45: 'RJ45（LAN）ポート', sfp: 'SFP（光）スロット', pon: '光回線ポート', bnc: 'BNC（映像）端子', dc: 'DC 電源端子', hdmi: 'HDMI 端子' };
  NL.PORTK = PORTK;
  const MODN = { sx: '1000BASE-SX（850 nm）', lx: '1000BASE-LX（1310 nm）' };
  NL.MODN = MODN;

  // 設置場所と距離（SPEC §3.1.2）
  NL.places = [];
  NL.dists = {};
  NL.placeAt = function (x, y) {
    let best = null, bd = Infinity;
    for (const p of NL.places) {
      if (x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h) return p;
      const cx = p.x + p.w / 2, cy = p.y + p.h / 2, d = Math.hypot(x - cx, y - cy);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  };
  NL.placeOf = (d) => {
    const r = d.rack && S.devs.find((x) => x.id === d.rack);
    if (r) return NL.placeOf(r); // ラックに載せた機器は、ラックのある場所にある
    return (d.fixedPlace ? NL.places.find((p) => p.id === d.fixedPlace) : NL.placeAt(d.x, d.y)) || null;
  };
  NL.distance = function (a, b) {
    const pa = NL.placeOf(a), pb = NL.placeOf(b);
    if (!pa || !pb || pa === pb) return 2;
    return NL.dists[pa.id + '|' + pb.id] || NL.dists[pb.id + '|' + pa.id] || 2;
  };

  // ケーブル・モジュール・距離の判定（SPEC §3.1.3）。問題なければ null
  NL.linkCheck = function (l) {
    if (l.fixed) return null;
    const C = NL.CABLE[l.kind];
    const pa = l.a.dev.ports[l.a.port], pb = l.b.dev.ports[l.b.port];
    for (const [d, p] of [[l.a.dev, pa], [l.b.dev, pb]]) {
      if (p.kind !== C.port) return `${C.label}は${PORTK[C.port]}にしか挿せません（${d.name} の ${p.name} は${PORTK[p.kind]}）`;
    }
    if (C.mod) {
      if (!pa.sfp || !pb.sfp) return `光ファイバーの両端に SFP モジュールが必要です（${!pa.sfp ? l.a.dev.name + ' の ' + pa.name : l.b.dev.name + ' の ' + pb.name} が空）`;
      if (pa.sfp !== pb.sfp) return `両端の SFP モジュールの種類が違います（${MODN[pa.sfp]} と ${MODN[pb.sfp]}）。波長が合わないため通信できません`;
      if (pa.sfp !== C.mod) return C.mod === 'sx' ? 'マルチモード光ファイバーには 1000BASE-SX モジュールを組み合わせます（このシミュレータでは LX はシングルモード専用として扱います）' : 'シングルモード光ファイバーには 1000BASE-LX モジュールを組み合わせます（1000BASE-SX はマルチモード用）';
    }
    const dist = NL.distance(l.a.dev, l.b.dev);
    if (C.max && dist > C.max) return `配線距離 ${dist} m が${C.label}の最大 ${C.max} m を超えるため届きません`;
    return null;
  };
  // 電源と PoE（SPEC §3.1.4）
  NL.powerInfo = function (d) {
    // アナログカメラ（架空の仕様。SPEC §3.10）：別配線の DC 12 V か、同軸給電（PoC）
    if (d.power === 'dc') {
      const pi = d.ports.findIndex((p) => p.kind === 'dc'); const l = pi >= 0 && d.ports[pi].link;
      if (!l || !l.plugged) return { on: false, why: 'DC 電源ケーブルがつながっていません（このカメラは電源を別に引く方式）' };
      const peer = l.a.dev === d ? l.b.dev : l.a.dev;
      if (NL.linkCheck(l)) return { on: false, why: NL.linkCheck(l) };
      if (peer.type !== 'psu') return { on: false, why: `${peer.name} からは DC 12 V を受け取れません` };
      if (!NL.powerInfo(peer).on) return { on: false, why: `${peer.name} に電源がありません（${NL.powerInfo(peer).why}）` };
      return { on: true, src: `${peer.name} から DC 12 V（別配線）` };
    }
    if (d.power === 'poc') {
      const pi = d.ports.findIndex((p) => p.kind === 'bnc'); const l = pi >= 0 && d.ports[pi].link;
      if (!l || !l.plugged) return { on: false, why: '同軸ケーブルがつながっていません（このカメラは同軸で電源を受け取る PoC 方式）' };
      const pe = l.a.dev === d ? l.b : l.a, pp = pe.dev.ports[pe.port];
      if (NL.linkCheck(l)) return { on: false, why: NL.linkCheck(l) };
      if (pp.pse !== 'poc') return { on: false, why: `${pe.dev.name} の ${pp.name} は同軸給電（PoC）に対応していません` };
      if (!NL.powerInfo(pe.dev).on) return { on: false, why: `給電側の ${pe.dev.name} に電源がありません` };
      const dist = NL.distance(l.a.dev, l.b.dev);
      if (dist > NL.POC_MAX) return { on: false, why: `同軸給電（PoC）は ${NL.POC_MAX} m までです（いまは ${dist} m・架空の仕様）` };
      return { on: true, src: `${pe.dev.name}（${pp.name}）から同軸給電（PoC）` };
    }
    if (d.power === 'none') return { on: true, src: '電源は不要' };
    if (d.power === 'battery') return { on: true, src: 'バッテリー' };
    if (d.power === 'ac') return NL.acInfo(d);
    const l = d.ports[0] && d.ports[0].link;
    if (!l || !l.plugged) return { on: false, why: 'LANケーブルがつながっていないため、PoE の電力を受け取れません' };
    const peer = l.a.dev === d ? l.b : l.a;
    const pp = peer.dev.ports[peer.port];
    if (l.kind !== 'utp') return { on: false, why: 'PoE は LAN ケーブルでしか送れません' };
    if (!pp.pse) return { on: false, why: `${peer.dev.name} の ${pp.name} は PoE 給電に対応していません（この機器は PoE 受電専用）` };
    if (!pp.admin) return { on: false, why: `給電側のポート（${peer.dev.name} ${pp.name}）が無効化されています` };
    if (peer.dev.power === 'poe' || !NL.powerInfo(peer.dev).on) return { on: false, why: `給電側の ${peer.dev.name} に電源がありません` };
    if (NL.linkCheck(l)) return { on: false, why: NL.linkCheck(l) };
    if (d.pd === 'at' && pp.pse === 'af') return { on: false, why: `電力不足: この機器は IEEE 802.3at（受電側 最大 25.5 W）が必要ですが、${peer.dev.name} は 802.3af（受電側 12.95 W まで）です` };
    return { on: true, src: `${peer.dev.name}（${pp.name}）から PoE 給電（IEEE 802.3${pp.pse}）` };
  };
  // AC 電源（v7.14・SPEC §3.11）：電源プラグを壁のコンセントか、同じ場所の電源タップ（PDU）に挿す。
  // d.acSrc：null（抜けている）／'wall'（壁のコンセント）／電源タップの機器 ID
  NL.acInfo = function (d) {
    const s = d.acSrc;
    if (!s) return { on: false, why: '電源プラグがコンセントに挿さっていません', unplugged: true };
    if (s === 'wall') return { on: true, src: '壁のコンセント（AC 100 V）' };
    const t = S.devs.find((x) => x.id === s);
    if (!t) return { on: false, why: '電源プラグを挿していた電源タップがありません', unplugged: true };
    if (NL.placeOf(t) !== NL.placeOf(d)) return { on: false, why: `${t.name} は別の場所にあるため、電源コードが届きません` };
    const ti = NL.acInfo(t);
    if (!ti.on) return { on: false, why: `${t.name} に電源がありません（${ti.why}）` };
    return { on: true, src: `${t.name} から AC 100 V` };
  };
  // 電源プラグを挿せる先（同じ場所の電源タップ。空きの口の数つき）
  NL.acTargets = function (d) {
    const pl = NL.placeOf(d);
    return S.devs.filter((t) => t.type === 'pdu' && t !== d && NL.placeOf(t) === pl).map((t) => ({ dev: t, free: (NL.ITEMS[t.item] || NL.ITEMS.pdu).outlets - S.devs.filter((x) => x.acSrc === t.id && x !== d).length }));
  };
  // 電源ボタン（v7.15）：挿し先は自動。同じラックに口の空いた電源タップがあればそこ、なければ壁のコンセント
  NL.autoAcTarget = function (d) {
    const r = NL.rackOf(d);
    const t = r && NL.acTargets(d).find((x) => NL.rackOf(x.dev) === r && x.free > 0);
    return t ? t.dev.id : 'wall';
  };
  NL.toggleAc = (d) => NL.setAc(d, d.acSrc ? null : NL.autoAcTarget(d));
  NL.setAc = function (d, src) {
    if (d.power !== 'ac') return { err: 'この機器は AC 電源ではありません' };
    if (src && src !== 'wall') {
      const t = NL.acTargets(d).find((x) => x.dev.id === src);
      if (!t) return { err: '同じ場所にある電源タップにだけ挿せます' };
      if (t.free <= 0) return { err: `${t.dev.name}の口がすべて使われています` };
    }
    const before = !!d.acSrc;
    d.acSrc = src || null;
    const tname = src && src !== 'wall' ? NL.byId(src).name : '';
    NL.log(d, src ? 'ok' : 'err', src ? `電源プラグを${src === 'wall' ? '壁のコンセント' : tname}に挿しました` : '電源プラグを抜きました');
    if (!src && d.type === 'pdu') S.devs.forEach((x) => { if (x.acSrc === d.id) NL.log(x, 'err', `${d.name}の電源が切れました`); });
    NL.powerSync();
    NL.topo(before && !src ? 'acoff' : 'acon', d);
    return {};
  };
  // 電源が変わったあと：リンクを判定し直し、リンクに関係なく電源の表示（phase）を合わせる
  NL.powerSync = function () {
    NL.refreshLinks();
    for (const d of S.devs) {
      if (!(d instanceof Host)) continue;
      if (!powered(d)) d.phase = 'off';
      else if (d.phase === 'off') d.phase = 'down';
    }
    NL.analogSync();
    S.ver++;
  };
  // ラック（v7.14）：高さ ru（U）の機器を、上の空きから順に載せる。電源タップ（0U）は背面に付ける
  NL.rackOf = (d) => (d.rack ? S.devs.find((x) => x.id === d.rack) || null : null);
  NL.rackDevs = (r) => S.devs.filter((x) => x.rack === r.id).sort((a, b) => b.u - a.u);
  NL.rackFits = function (r, ru, top, skip) {
    const U = (NL.ITEMS[r.item] || NL.ITEMS.rack).u;
    if (top > U || top - ru + 1 < 1) return false;
    for (const x of NL.rackDevs(r)) { if (x === skip) continue; const h = NL.ruOf(x); if (h <= 0) continue; for (let k = 0; k < h; k++) for (let j = 0; j < ru; j++) if (x.u - k === top - j) return false; }
    return true;
  };
  // 空きの段（上端）。pref があれば、それにいちばん近い空き
  NL.rackFree = function (r, ru, skip, pref) {
    const U = (NL.ITEMS[r.item] || NL.ITEMS.rack).u;
    const c = [];
    for (let top = U; top - ru + 1 >= 1; top--) if (NL.rackFits(r, ru, top, skip)) c.push(top);
    if (!c.length) return 0;
    if (pref == null) return c[0];
    return c.sort((a, b) => Math.abs(a - pref) - Math.abs(b - pref) || b - a)[0];
  };
  // ラック図で段を変える（v7.15）
  NL.setU = function (d, top) {
    const r = NL.rackOf(d), ru = NL.ruOf(d);
    if (!r || ru <= 0) return { err: 'ラックに載せた機器だけ動かせます' };
    if (top === d.u) return {};
    if (!NL.rackFits(r, ru, top, d)) return { err: `${top}U${ru > 1 ? '〜' + (top - ru + 1) + 'U' : ''} には、ほかの機器があるか、ラックからはみ出します` };
    const from = d.u; d.u = top;
    NL.log(d, 'info', `ラック ${r.name} の ${from}U から ${top}U へ移しました`);
    S.ver++;
    return {};
  };
  NL.ruOf = (d) => { const it = d.item && NL.ITEMS[d.item]; return it && it.ru != null ? it.ru : -1; };
  NL.mount = function (d, r, pref) {
    const ru = NL.ruOf(d);
    if (ru < 0) return { err: 'この機器はラックに載せられません' };
    if (!r || r.type !== 'rack') return { err: 'ラックを選んでください' };
    const top = ru === 0 ? 0 : NL.rackFree(r, ru, d, pref);
    if (ru > 0 && !top) return { err: `ラック ${r.name} に ${ru}U の空きがありません` };
    if (ru === 0 && NL.rackDevs(r).some((x) => x !== d && NL.ruOf(x) === 0)) return { err: `ラック ${r.name} には、もう電源タップが付いています` };
    d.rack = r.id; d.u = top;
    NL.log(d, 'ok', ru === 0 ? `ラック ${r.name} の背面に取り付けました` : `ラック ${r.name} の ${top}U${ru > 1 ? '〜' + (top - ru + 1) + 'U' : ''} に載せました`);
    NL.powerSync();
    return {};
  };
  NL.unmount = function (d, keepPos) {
    const r = NL.rackOf(d);
    if (!r) return {};
    d.rack = null; d.u = 0;
    if (!keepPos) { d.x = r.x + 190; d.y = r.y; }
    NL.log(d, 'info', `ラック ${r.name} から降ろしました`);
    NL.powerSync();
    return {};
  };
  // モニタ：HDMI でつながった録画機（電源が入っていてリンクが上がっているとき）
  NL.monitorSrc = function (m) {
    const p = m.ports[0]; const l = p && p.link;
    if (!l || !linkUp(l)) return null;
    const o = l.a.dev === m ? l.b.dev : l.a.dev;
    return o.type === 'nvr' || o.type === 'dvr' ? o : null;
  };
  const powered = (d) => NL.powerInfo(d).on;

  // ---------- インベントリ（SPEC §3.1） ----------
  NL.inv = [];
  NL.invGet = (key) => NL.inv.find((e) => e.key === key);
  // NL.unlimited（無限モード）：在庫の概念なし。取り出しても減らず、外しても増えない（SPEC §3.1・Issue #7）
  NL.invTake = function (key) { const e = NL.invGet(key); if (!e || (!NL.unlimited && e.n <= 0)) return null; if (!NL.unlimited) e.n--; S.ver++; return e; };
  NL.invGive = function (key) { const e = NL.invGet(key); if (e && !NL.unlimited) { e.n++; S.ver++; } };
  const nameCount = {};
  NL.autoName = function (item) {
    const base = NL.ITEMS[item].short;
    nameCount[base] = (nameCount[base] || 0) + 1;
    const used = new Set(S.devs.map((d) => d.name));
    let n = nameCount[base], nm = base + n;
    while (used.has(nm)) nm = base + ++n;
    nameCount[base] = n;
    return nm;
  };
  NL.placeItem = function (key, x, y) {
    const e = NL.invGet(key);
    if (!e || e.n <= 0) return { err: '在庫がありません' };
    const it = NL.ITEMS[e.item];
    if (it.cat !== 'dev') return { err: 'この部材は機器ではありません' };
    const pl = NL.placeAt(x, y);
    if (!pl || pl.cloud) return { err: 'クラウド側（通信事業者・クラウド事業者の設備）には設置できません。オンプレの設置場所をタップしてください' };
    NL.invTake(key);
    const o = Object.assign({ name: NL.autoName(e.item) }, JSON.parse(JSON.stringify(e.preset || {})), { x: Math.round(x), y: Math.round(y), item: e.item });
    const d = NL.add(it.type, o);
    d.invKey = key;
    // 新しく置いた AC 電源の機器は、電源プラグが抜けた状態（v7.14。シナリオの最初からある機器は挿してある）
    if (d.power === 'ac' && !window.NL_AUTOPLUG) d.acSrc = null;
    NL.log(d, 'ok', `インベントリから「${it.label}」を取り出し、${pl.name}に設置${d.power === 'ac' && !d.acSrc ? '（電源プラグはまだ挿していません）' : ''}`);
    if (d.power === 'ac') NL.powerSync();
    return d;
  };
  NL.setSfp = function (d, pi, mod) {
    const p = d.ports[pi];
    if (p.kind !== 'sfp') return { err: 'SFP スロットではありません' };
    if (p.sfp === mod) return {};
    if (mod) {
      const key = 'sfp-' + mod;
      if (!NL.invTake(key)) return { err: `${NL.ITEMS[key].label} の在庫がありません` };
    }
    if (p.sfp) NL.invGive('sfp-' + p.sfp);
    p.sfp = mod || null;
    NL.log(d, 'info', mod ? `${p.name} に ${NL.ITEMS['sfp-' + mod].label} を挿しました` : `${p.name} の SFP モジュールを抜きました`);
    NL.refreshLinks();
    return {};
  };

  // ---------- リンク ----------
  function linkUp(l) {
    if (!l || !l.plugged || !l.a.dev.ports[l.a.port].admin || !l.b.dev.ports[l.b.port].admin) return false;
    if (NL.linkCheck(l)) return false;
    return powered(l.a.dev) && powered(l.b.dev);
  }
  NL.linkUp = linkUp;
  NL.refreshLinks = function () {
    for (const l of S.links) {
      const up = linkUp(l);
      if (up !== l.was) {
        l.was = up;
        for (const end of [l.a, l.b]) end.dev.onLink(end.port, up);
      }
    }
    S.ver++;
  };
  function pickPort(d, kind, peer) {
    const C = NL.CABLE[kind];
    const free = d.ports.map((p, i) => ({ p, i })).filter((x) => !x.p.link && x.p.kind === C.port);
    if (!free.length) return -1;
    if (d.type === 'router') {
      const wantWan = !!peer && (peer.type === 'onu' || peer.type === 'cloudgw');
      const f = free.find((x) => (x.p.name === 'WAN') === wantWan);
      return f ? f.i : -1;
    }
    if (d.type === 'injector') {
      const wantOut = !!peer && peer.power === 'poe';
      const f = free.find((x) => (x.p.name === 'OUT') === wantOut);
      return f ? f.i : free[0].i;
    }
    if (peer && peer.power === 'poe') { const f = free.find((x) => x.p.pse); if (f) return f.i; }
    if (peer && peer.power !== 'poe') { const f = free.find((x) => !x.p.pse); if (f && d.type !== 'switch') return f.i; }
    return free[0].i;
  }
  // opt: { inv: ケーブルの在庫キー, fixed: 事業者設備の固定配線, pa/pb: ポート番号の指定 }
  NL.connect = function (a, b, kind = 'utp', plugged = true, pa, pb, opt = {}) {
    if (a === b) return { err: '同じ機器どうしは接続できません' };
    const C = NL.CABLE[kind];
    const ia = pa != null ? pa : pickPort(a, kind, b);
    const ib = pb != null ? pb : pickPort(b, kind, a);
    if (ia < 0) return { err: `${a.name} に、${C.label}を挿せる空きの${PORTK[C.port]}がありません` };
    if (ib < 0) return { err: `${b.name} に、${C.label}を挿せる空きの${PORTK[C.port]}がありません` };
    const l = { id: 'l' + ++seq, a: { dev: a, port: ia }, b: { dev: b, port: ib }, kind, plugged: false, was: false, fixed: !!opt.fixed };
    const err = NL.linkCheck(l);
    if (err && !opt.force) return { err };
    if (opt.inv) {
      if (!NL.invTake(opt.inv)) return { err: `${NL.ITEMS[opt.inv].label} の在庫がありません` };
      l.inv = opt.inv;
    }
    a.ports[ia].link = l;
    b.ports[ib].link = l;
    S.links.push(l);
    if (plugged) NL.setPlug(l, true);
    else S.ver++;
    return l;
  };
  NL.setPlug = function (l, v) {
    l.plugged = v;
    const k = NL.CABLE[l.kind].label;
    NL.log(null, v ? 'ok' : 'err', `${k}（${l.a.dev.name} ${l.a.dev.ports[l.a.port].name} ⇔ ${l.b.dev.name} ${l.b.dev.ports[l.b.port].name}）を${v ? '接続' : '抜線'}`);
    NL.refreshLinks();
    NL.topo('plug', l);
  };
  NL.unlink = function (l) {
    if (l.plugged) { l.plugged = false; NL.refreshLinks(); }
    l.a.dev.ports[l.a.port].link = null;
    l.b.dev.ports[l.b.port].link = null;
    S.links = S.links.filter((x) => x !== l);
    if (l.inv) NL.invGive(l.inv);
    NL.refreshLinks();
    NL.topo('unlink', l);
  };
  NL.setAdmin = function (dev, pi, v) { dev.ports[pi].admin = v; NL.refreshLinks(); NL.topo('admin', dev); };
  NL.removeDev = function (d) {
    for (const p of d.ports) {
      if (p.link) NL.unlink(p.link);
      if (p.sfp) { NL.invGive('sfp-' + p.sfp); p.sfp = null; }
    }
    d.removed = true;
    S.devs.forEach((x) => { if (x.acSrc === d.id) x.acSrc = null; if (x.rack === d.id) { x.rack = null; x.u = 0; } });
    S.devs = S.devs.filter((x) => x !== d);
    if (d.invKey) NL.invGive(d.invKey);
    NL.refreshLinks();
    NL.topo('remove', d);
  };
  // 配線・機器の変化を、無限モードの「作業の順番」の判定に知らせる（SPEC §3.7）
  NL.topo = function (kind, obj) { if (NL.onTopo) { try { NL.onTopo(kind, obj); } catch (e) { console.error(e); } } };
  NL.byId = (id) => S.devs.find((d) => d.id === id);
  NL.byMac = function (mac) {
    if (mac === BC) return 'ブロードキャスト';
    for (const d of S.devs) {
      if (d.mac === mac && d.type !== 'router' && d.type !== 'cloudgw') return d.name;
      if (d.ifs) for (const i of d.ifs) if (i.mac === mac) return `${d.name}（${i.name}）`;
    }
    return '';
  };

  NL.tx = function (dev, pi, f) {
    const p = dev.ports[pi];
    const l = p && p.link;
    if (!l || !linkUp(l)) return false;
    const fromA = l.a.dev === dev && l.a.port === pi;
    const to = fromA ? l.b : l.a;
    const fr = clone(f);
    fr.uid = S.uid++;
    const dur = HOP[l.kind] || 650;
    const fl = { f: fr, l, fromA, t0: S.t, t1: S.t + dur };
    S.flights.push(fl);
    NL.at(dur, () => {
      const i = S.flights.indexOf(fl);
      if (i >= 0) S.flights.splice(i, 1);
      if (!S.links.includes(l) || !linkUp(l)) {
        NL.log(dev, 'err', '伝送中にリンクが切れ、フレームは失われました');
        return;
      }
      if (!to.dev.removed) to.dev.recv(to.port, fr);
    });
    return true;
  };

  NL.proto = function (f) {
    if (f.type === 'ARP') return 'arp';
    const ip = f.ip;
    if (ip.udp && ip.udp.dhcp) return 'dhcp';
    if (ip.udp && ip.udp.sntp) return 'sntp';
    if (ip.proto === 'ICMP') return ip.icmp.type === 3 || ip.icmp.type === 11 ? 'icmperr' : 'icmp';
    if (ip.proto === 'TCP') return 'tcp';
    return 'udp';
  };
  NL.label = function (f) {
    if (f.type === 'ARP') {
      const a = f.arp;
      if (a.op === 1) { if (!a.spa) return 'ARP Probe'; if (a.spa === a.tpa) return 'ARP Announce'; return 'ARP 要求'; }
      return 'ARP 応答';
    }
    const ip = f.ip;
    if (ip.proto === 'ICMP') {
      const t = ip.icmp.type;
      return t === 8 ? 'Ping 要求' : t === 0 ? 'Ping 応答' : t === 3 ? 'ICMP 到達不能' : t === 11 ? 'ICMP 時間超過' : 'ICMP';
    }
    if (ip.proto === 'UDP') {
      const u = ip.udp;
      if (u.dhcp) return 'DHCP ' + u.dhcp.op;
      if (u.sntp) return u.sntp.mode === 3 ? 'SNTP 要求' : 'SNTP 応答';
      if (u.dns) return u.dns.qr ? 'DNS 応答' : 'DNS 問い合わせ';
      return 'UDP :' + u.dp;
    }
    if (ip.proto === 'TCP') return 'TCP ' + ip.tcp.flags;
    return '?';
  };

  // ---------- ARP（RFC 826） ----------
  // ifc: { ip, mac, pi, arp: Map, pend: Map }
  function arpSend(node, ifc, op, tha, tpa, spa, dstMac) {
    const f = {
      src: ifc.mac, dst: dstMac || BC, type: 'ARP',
      arp: { op, sha: ifc.mac, spa: spa === undefined ? ifc.ip : spa, tha: tha || ZMAC, tpa },
    };
    NL.tx(node, ifc.pi, f);
    return f;
  }
  function arpIn(node, ifc, a) {
    let merged = false;
    if (a.spa && ifc.arp.has(a.spa)) { ifc.arp.set(a.spa, { mac: a.sha, t: S.t }); merged = true; }
    if (ifc.ip && a.tpa === ifc.ip && a.spa !== a.tpa) {
      if (!merged && a.spa) ifc.arp.set(a.spa, { mac: a.sha, t: S.t });
      if (a.op === 1) {
        const f = arpSend(node, ifc, 2, a.sha, a.spa, ifc.ip, a.sha);
        NL.log(node, 'tx', `ARP 応答（ユニキャスト）: 「${n2ip(ifc.ip)} は ${ifc.mac} です」`, f);
      }
    }
    if (a.spa) {
      const p = ifc.pend.get(a.spa);
      if (p) {
        ifc.pend.delete(a.spa);
        p.timer.dead = true;
        if (!ifc.arp.has(a.spa)) ifc.arp.set(a.spa, { mac: a.sha, t: S.t });
        const mac = ifc.arp.get(a.spa).mac;
        p.cbs.forEach((c) => c(mac));
      }
    }
  }
  function arpResolve(node, ifc, ipn, cb) {
    const e = ifc.arp.get(ipn);
    if (e) { cb(e.mac); return; }
    let p = ifc.pend.get(ipn);
    if (!p) {
      p = { cbs: [] };
      ifc.pend.set(ipn, p);
      const f = arpSend(node, ifc, 1, null, ipn);
      NL.log(node, 'tx', `ARP 要求（ブロードキャスト）: 「${n2ip(ipn)} のMACアドレスを持つ機器は?」`, f);
      p.timer = NL.at(T.ARP_TIMEOUT, () => {
        if (ifc.pend.get(ipn) !== p) return;
        ifc.pend.delete(ipn);
        NL.log(node, 'err', `ARP 応答なし: ${n2ip(ipn)} は同じセグメント（L2）上に見つかりません`);
        NL.fx(node, 'err', 'ARP 応答なし');
        p.cbs.forEach((c) => c(null));
      });
    }
    p.cbs.push(cb);
  }

  // ---------- 機器の基底 ----------
  class Dev {
    constructor(type, o) {
      this.id = 'd' + ++seq;
      this.type = type;
      this.name = o.name || TYPES[type].label;
      this.x = o.x != null ? o.x : 200;
      this.y = o.y != null ? o.y : 200;
      this.ports = [];
      this.gens = {};
      this.mac = null;
      const it = o.item ? NL.ITEMS[o.item] : null;
      this.item = o.item || null;
      this.label = (it && it.label) || TYPES[type].label;
      this.power = o.power || (it && it.power) || 'ac';
      this.pd = o.pd || (it && it.pd) || null;
      this.fixed = !!o.fixed;
      this.fixedPlace = o.place || null;
      this.acSrc = o.acSrc !== undefined ? o.acSrc : this.power === 'ac' ? 'wall' : null;
      this.rack = o.rack || null; this.u = o.u || 0;
    }
    addPort(name, o = {}) { this.ports.push({ name, link: null, admin: true, kind: o.kind || 'rj45', pse: o.pse || null, sfp: o.sfp || null }); }
    timer(sub, dt, fn) {
      const g = this.gens[sub] || 0;
      return NL.at(dt, () => { if ((this.gens[sub] || 0) === g && !this.removed) fn(); });
    }
    bump(sub) { this.gens[sub] = (this.gens[sub] || 0) + 1; }
    freePort() { return this.ports.findIndex((p) => !p.link); }
    portUp(i) { const p = this.ports[i]; return !!p && linkUp(p.link); }
    get zone() { return this.x > NL.ZONE_X ? 'cloud' : 'onprem'; }
    onLink() {}
    recv() {}
  }

  // ---------- 端末（PC・カメラ・コントローラ・サーバ） ----------
  class Host extends Dev {
    constructor(type, o) {
      super(type, o);
      this.addPort('eth0');
      const itB = o.item && NL.ITEMS[o.item];
      if (itB && itB.bnc) for (let i = 1; i <= itB.bnc; i++) this.addPort(itB.bnc > 1 ? 'CH' + i : 'VIDEO IN', { kind: 'bnc', pse: itB.poc ? 'poc' : null });
      if (itB && itB.hdmi) this.addPort('HDMI', { kind: 'hdmi' });
      this.mac = genMac();
      this.pi = 0;
      this.cfg = Object.assign({ mode: o.item && NL.ITEMS[o.item].llOnly ? 'll' : 'dhcp', ip: '', mask: '255.255.255.0', gw: '', sntp: '', mgmt: '', dns: '' }, o.cfg || {});
      if (o.item && NL.ITEMS[o.item].llOnly) this.cfg.mode = 'll'; // 設定の項目を持たないカメラ
      this.ip = 0; this.prefix = 0; this.gw = 0; this.src = null; this.phase = 'down';
      this.arp = new Map(); this.pend = new Map(); this.ops = new Map();
      this.svc = Object.assign({ icmp: 'open', 'tcp/22': 'closed', 'tcp/80': 'closed', 'tcp/443': 'closed', 'udp/123': 'closed' }, SVC_BY[type] || {}, o.svc || {});
      this.clockOff = 0; this.synced = !!o.synced;
      this.sntpLast = null; this.sntpErr = null; this.mgmtOk = null; this.mgmtErr = null;
      this.dhcpOpt = {}; this.dhcp = null; this.ll = { conflicts: 0, probe: 0, cand: 0 };
      this.stratum = o.stratum || 1; this.refId = o.refId || 'GPS';
      this.lastTest = null;
      if (type === 'laptop' || type === 'pc') { if (this.cfg.tz == null) this.cfg.tz = 9; this.clockOff += (this.cfg.tz - 9) * 3600000; }
      if (type === 'dvr') { const it = NL.ITEMS[o.item] || NL.ITEMS.dvr4; this.ch = it.ch; this.tb = it.tb; }
      if (type === 'nvr') { const it = NL.ITEMS[o.item] || NL.ITEMS.nvr8; this.ch = it.ch; this.tb = it.tb; this.cfg.cams = this.cfg.cams || ''; this.rec = {}; }
    }
    get up() { return this.portUp(0); }
    // 録画機：登録したカメラの IP（1 行に 1 つ、または読点・カンマ区切り）
    recList() { return String(this.cfg.cams || '').split(/[\s,、]+/).map((x) => x.trim()).filter(Boolean); }
    // 録画機：登録したカメラそれぞれに RTSP（TCP 554）で接続できるかを確かめる（SPEC §3.8。映像そのものは扱わない）
    recCheck() {
      if (this.type !== 'nvr' || !this.ip) return;
      const list = this.recList();
      const prev = this.rec || {};
      const rec = {}; // 確認中は前回の結果を残す（結果が届いたら置き換える）
      let left = 0, okN = 0;
      const done = () => { if (--left === 0) { NL.fx(this, okN === list.length ? 'ok' : 'err', `録画 ${okN}/${list.length}`); S.ver++; } };
      list.forEach((s, i) => {
        if (i >= this.ch) { rec[s] = { st: 'over', msg: `チャンネル不足（この機種は ${this.ch} 台まで）` }; return; }
        const dst = ip2n(s);
        if (dst == null) { rec[s] = { st: 'bad', msg: 'IP アドレスの形式が正しくありません' }; return; }
        rec[s] = prev[s] && prev[s].st !== 'over' && prev[s].st !== 'bad' ? prev[s] : { st: 'wait', msg: '接続を確認中' };
        left++;
        const sp = eph();
        const o = this.op('tcp:' + sp, T.PING_TIMEOUT, {
          ok: (ip) => {
            if (ip.tcp.flags === 'SYN/ACK') { rec[s] = { st: 'ok', msg: '録画中（RTSP 接続 OK）', at: S.t, okFrom: prev[s] && prev[s].st === 'ok' && prev[s].okFrom != null ? prev[s].okFrom : S.t }; okN++; NL.log(this, 'ok', `カメラ ${s} の RTSP（TCP 554）に接続しました → 録画中`); }
            else { rec[s] = { st: 'ng', msg: '接続を拒否（RST：554 が CLOSED）', at: S.t }; NL.log(this, 'err', `カメラ ${s} の TCP 554 が CLOSED（RST）→ 録画できません`); }
            done();
          },
          fail: (m) => { rec[s] = { st: 'ng', msg: m, at: S.t }; NL.log(this, 'err', `カメラ ${s} に接続できません: ${m}`); done(); },
          timeoutMsg: '応答なし（タイムアウト）',
        });
        this.sendIp(dst, { proto: 'TCP', tcp: { sp, dp: 554, flags: 'SYN' } }, { onFail: (m) => o.fail(m) });
      });
      this.rec = rec;
      if (!left) { NL.fx(this, okN === list.length && list.length ? 'ok' : 'err', `録画 ${okN}/${list.length}`); S.ver++; }
      NL.log(this, 'info', `録画機：登録したカメラ ${list.length} 台へ RTSP（TCP 554）で接続を確認します`);
    }
    // 管理PC：タイムゾーンを変えると、画面に出る時刻（この機器の時計）がその分ずれる（SPEC §3.9）
    setTz(h) { const old = this.cfg.tz == null ? 9 : this.cfg.tz; this.cfg.tz = h; this.clockOff += (h - old) * 3600000; NL.log(this, 'info', `タイムゾーンを UTC${h >= 0 ? '+' : '−'}${String(Math.abs(h)).padStart(2, '0')}:00 に変更しました（画面の時刻が ${h - old >= 0 ? '+' : '−'}${Math.abs(h - old)} 時間変わります）`); S.ver++; }
    // カメラ・録画機：管理PCのブラウザから設定画面（HTTPS・TCP 443）を開き、管理PCの画面の時刻をそのまま書き込む（SPEC §3.9）
    pcSync(pcIpS) {
      const pc = S.devs.find((d) => (d.type === 'laptop' || d.type === 'pc') && d.ip && d.ip === ip2n(pcIpS));
      if (!pc) { NL.log(this, 'err', `管理PC ${pcIpS || '（未入力）'} が見つかりません（IP アドレスを確かめてください）`); NL.fx(this, 'err', '時刻設定 ✕'); return; }
      if (!this.ip) { NL.log(this, 'err', 'この機器に IP アドレスがないため、管理PCから設定画面を開けません'); NL.fx(this, 'err', '時刻設定 ✕'); return; }
      const sp = eph();
      const o = pc.op('tcp:' + sp, T.PING_TIMEOUT, {
        ok: (ip) => {
          if (ip.tcp.flags !== 'SYN/ACK') { NL.log(this, 'err', '設定画面（HTTPS・TCP 443）に接続できません（RST）'); NL.fx(this, 'err', '時刻設定 ✕'); return; }
          const before = this.clock();
          this.clockOff = pc.clockOff; this.synced = true; this.sntpLast = null; this.sntpErr = null; this.timeSrc = 'pc';
          NL.log(this, 'ok', `管理PC（${pc.name}）の画面の時刻 ${NL.fmtTs(pc.clock())} を書き込みました（補正 ${NL.fmtSpan(this.clock() - before)}）`);
          NL.fx(this, Math.abs(this.clockOff) <= 1000 ? 'ok' : 'warn', '時刻設定 ✓');
          S.ver++;
        },
        fail: (m) => { NL.log(this, 'err', `管理PCから設定画面に接続できません: ${m}`); NL.fx(this, 'err', '時刻設定 ✕'); },
        timeoutMsg: '応答なし（タイムアウト）',
      });
      NL.log(pc, 'info', `ブラウザで ${this.name}（${n2ip(this.ip)}）の設定画面を開きます（HTTPS・TCP 443）`);
      pc.sendIp(this.ip, { proto: 'TCP', tcp: { sp, dp: 443, flags: 'SYN' } }, { onFail: (m) => o.fail(m) });
    }
    recOk(ipS, since) { const r = this.rec && this.rec[ipS]; return !!r && r.st === 'ok' && (since == null || r.at > since); }
    clock() { return NL.now() + this.clockOff; }

    onLink(pi, up) {
      if (this.ports[pi].kind === 'hdmi') { NL.log(this, up ? 'ok' : 'info', up ? 'HDMI：モニタに映像を出力' : 'HDMI：モニタへの出力なし'); return; }
      if (this.ports[pi].kind === 'bnc') { NL.log(this, up ? 'ok' : 'err', `${this.ports[pi].name}：${up ? 'アナログの映像を受信' : '映像入力なし'}`); NL.analogSync(); return; }
      if (up) {
        NL.log(this, 'ok', 'リンクアップ（ポートLED 緑点灯）');
        this.startAddr();
      } else {
        NL.log(this, 'err', 'リンクダウン（LED 消灯）: このポートからはフレームが一切流れません');
        ['addr', 'dhcp', 'sntp', 'status', 'rec'].forEach((s) => this.bump(s));
        this.arp.clear(); this.pend.clear(); this.cancelOps();
        if (this.cfg.mode === 'dhcp') { this.ip = 0; this.prefix = 0; this.gw = 0; this.src = null; }
        this.phase = powered(this) ? 'down' : 'off';
        if (this.phase === 'off') NL.log(this, 'err', `電源が入っていません: ${NL.powerInfo(this).why}`);
      }
    }
    cancelOps() { for (const o of this.ops.values()) o.tm.dead = true; this.ops.clear(); }
    startAddr() {
      this.cancelOps(); // アドレスが変わると、応答待ちの要求は意味を失う
      ['addr', 'dhcp', 'sntp', 'status', 'rec'].forEach((s) => this.bump(s));
      this.arp.clear(); this.pend.clear(); this.dhcpOpt = {}; this.dhcp = null;
      if (!this.up) {
        this.phase = powered(this) ? 'down' : 'off';
        if (this.cfg.mode === 'dhcp') { this.ip = 0; this.src = null; }
        return;
      }
      // アドレスの取り方「リンクローカル」（v7.4）：DHCP を待たず、最初から RFC 3927 の手順で 169.254 を自分で選ぶ
      if (this.cfg.mode === 'll') { this.ip = 0; this.src = null; this.apipaStart(); return; }
      if (this.cfg.mode === 'static') {
        const ip = ip2n(this.cfg.ip), p = parsePrefix(this.cfg.mask);
        const gwS = String(this.cfg.gw || '').trim();
        const gw = gwS ? ip2n(gwS) : 0;
        let err = null;
        if (ip == null) err = 'IPアドレスの形式が不正です';
        else if (p == null || p < 1 || p > 30) err = 'サブネットマスクが不正です（例: 255.255.255.0 または /24）';
        else if ((ip & ~pmask(p)) >>> 0 === 0 || (ip | ~pmask(p)) >>> 0 === BCIP) err = 'ホスト部がすべて0（ネットワークアドレス）またはすべて1（ブロードキャスト）のIPは使えません';
        else if (gw == null) err = 'デフォルトゲートウェイの形式が不正です';
        if (err) {
          this.ip = 0; this.src = null; this.phase = 'noip';
          NL.log(this, 'err', `固定IPを適用できません: ${err}`);
          return;
        }
        this.ip = ip; this.prefix = p; this.gw = gw || 0; this.src = 'static'; this.phase = 'ok';
        NL.log(this, 'ok', `固定IP ${n2ip(ip)}/${p}（マスク ${NL.u.mask(p)}）を設定 ${this.gw ? `／ デフォルトGW ${n2ip(this.gw)}` : '／ デフォルトGW なし'}`);
        if (this.gw && netOf(this.gw, p) !== netOf(ip, p)) NL.log(this, 'warn', `注意: ゲートウェイ ${n2ip(this.gw)} は自分のサブネット（${n2ip(netOf(ip, p))}/${p}）の外にあります`);
        this.announce(1);
        this.services();
        NL.emit('addr', this);
      } else {
        this.ip = 0; this.src = null;
        this.dhcpStart(false);
      }
    }
    announce(n) {
      let k = 0;
      const go = () => {
        if (!this.ip) return;
        k++;
        const f = arpSend(this, this, 1, null, this.ip, this.ip);
        NL.log(this, 'tx', `ARP Announce（Gratuitous ARP）${n > 1 ? `${k}/${n}` : ''}: 「${n2ip(this.ip)} は私（${this.mac}）です」`, f);
        if (k < n) this.timer('addr', T.ANNOUNCE_INTERVAL, go);
      };
      this.timer('addr', 200, go);
    }

    // --- DHCP クライアント ---
    dhcpStart(bg) {
      this.bump('dhcp');
      const xid = (S.rng() * 0xffffffff) >>> 0;
      this.dhcp = { xid, st: 'discover', bg };
      if (!bg) {
        this.phase = 'dhcp';
        NL.log(this, 'info', '自動取得（DHCP）: DHCP DISCOVER をブロードキャストして DHCP サーバを探します');
      }
      T.DHCP_TRY.forEach((dt, i) => this.timer('dhcp', dt, () => {
        if (this.dhcp && this.dhcp.st === 'discover') this.dhcpSend('DISCOVER', 0, bg ? 0 : i + 1);
      }));
      this.timer('dhcp', T.DHCP_GIVEUP, () => {
        if (this.dhcp && this.dhcp.st === 'bound') return;
        if (!bg) {
          NL.log(this, 'err', 'DHCP サーバから応答がありません → RFC 3927 に従い、リンクローカルアドレス（169.254.0.0/16）を自分で割り当てます');
          NL.fx(this, 'warn', 'DHCP 応答なし');
          this.apipaStart();
        }
        this.timer('dhcp', T.DHCP_RETRY_BG, () => this.dhcpStart(true));
      });
    }
    dhcpSend(op, req, n) {
      const f = {
        src: this.mac, dst: BC, type: 'IPv4',
        ip: { src: 0, dst: BCIP, ttl: 64, proto: 'UDP', udp: { sp: 68, dp: 67, dhcp: { op, xid: this.dhcp.xid, chaddr: this.mac, req: req || 0 } } },
      };
      if (NL.tx(this, 0, f)) {
        const bg = this.dhcp.bg ? '（バックグラウンドで再試行）' : n ? `（${n}回目）` : '';
        NL.log(this, 'tx', `DHCP ${op}${bg}: 0.0.0.0:68 → 255.255.255.255:67`, f);
      }
    }
    onDhcp(d) {
      if (!this.dhcp || d.xid !== this.dhcp.xid || this.cfg.mode !== 'dhcp') return;
      if (d.op === 'OFFER' && this.dhcp.st === 'discover') {
        this.dhcp.st = 'request';
        NL.log(this, 'info', `DHCP OFFER 受信: ${n2ip(d.yiaddr)} の割り当て提案`);
        this.dhcpSend('REQUEST', d.yiaddr);
      } else if (d.op === 'ACK' && this.dhcp.st === 'request') {
        this.dhcp.st = 'bound';
        this.bump('addr');
        const wasLL = this.src === 'linklocal';
        this.cancelOps();
        this.ip = d.yiaddr; this.prefix = d.prefix; this.gw = d.router || 0;
        this.dhcpOpt = { sntp: d.ntp || 0, dns: d.dns || 0 };
        this.src = 'dhcp'; this.phase = 'ok';
        this.arp.clear();
        NL.log(this, 'ok', `DHCP ACK: ${n2ip(this.ip)}/${this.prefix}・GW ${n2ip(this.gw)} を取得${d.ntp ? `・NTPサーバ ${n2ip(d.ntp)}（オプション42）` : ''}${d.dns ? `・DNSサーバ ${n2ip(d.dns)}（オプション6）` : ''}${wasLL ? '（リンクローカルから切り替え）' : ''}`);
        NL.fx(this, 'ok', 'DHCP 取得');
        this.announce(1);
        this.services();
        NL.emit('addr', this);
      }
    }

    // --- RFC 3927 リンクローカル ---
    apipaStart() {
      this.bump('addr');
      this.phase = 'll-probe'; this.ip = 0; this.src = null; this.gw = 0;
      const h = fnv(this.mac + '#' + this.ll.conflicts);
      const c = ((169 << 24) | (254 << 16) | ((1 + (h % 254)) << 8) | ((h >>> 8) & 255)) >>> 0;
      this.ll.cand = c; this.ll.probe = 0;
      NL.log(this, 'info', `リンクローカル候補 ${n2ip(c)} を選択（169.254.1.0〜169.254.254.255 から、MACアドレスを種にした擬似乱数）`);
      const probe = () => {
        this.ll.probe++;
        const f = arpSend(this, this, 1, null, c, 0);
        NL.log(this, 'tx', `ARP Probe ${this.ll.probe}/${T.PROBE_NUM}: 「${n2ip(c)} を使っている機器はいますか?」（送信元IPは 0.0.0.0）`, f);
        if (this.ll.probe < T.PROBE_NUM) this.timer('addr', T.PROBE_MIN + S.rng() * (T.PROBE_MAX - T.PROBE_MIN), probe);
        else this.timer('addr', T.ANNOUNCE_WAIT, claim);
      };
      const claim = () => {
        this.ip = c; this.prefix = 16; this.gw = 0; this.src = 'linklocal'; this.phase = 'ok';
        NL.log(this, 'ok', `競合なし → リンクローカル ${n2ip(c)} / 255.255.0.0 を使用開始（ゲートウェイなし）`);
        NL.fx(this, 'warn', '169.254 を取得');
        this.announce(T.ANNOUNCE_NUM);
        this.services();
        NL.emit('addr', this);
      };
      this.timer('addr', S.rng() * T.PROBE_WAIT, probe);
    }
    arpIn(a) {
      if (this.phase === 'll-probe' && this.ll.probe > 0) {
        const c = this.ll.cand;
        if (a.sha !== this.mac && (a.spa === c || (a.spa === 0 && a.tpa === c))) {
          this.ll.conflicts++;
          NL.log(this, 'err', `アドレス競合を検出: ${n2ip(c)} は他の機器が使用中 → 別の候補を選び直します`);
          NL.fx(this, 'err', 'IP 競合');
          if (this.ll.conflicts >= T.MAX_CONFLICTS) {
            this.phase = 'll-wait';
            this.timer('addr', T.RATE_LIMIT_INTERVAL, () => this.apipaStart());
          } else this.apipaStart();
          return;
        }
      }
      if (this.ip && a.spa === this.ip && a.sha !== this.mac) {
        NL.log(this, 'err', `IPアドレス競合: ${n2ip(this.ip)} を ${a.sha}（${NL.byMac(a.sha) || '不明'}）も使っています`);
        NL.fx(this, 'err', 'IP 競合');
        if (this.src === 'linklocal') { this.ll.conflicts++; this.apipaStart(); return; }
      }
      arpIn(this, this, a);
    }

    // --- IP 送信（同一サブネット判定 → ARP → フレーム送出） ---
    route(dst) {
      const p = this.prefix;
      const myNet = netOf(this.ip, p), dNet = netOf(dst, p);
      const judge = { src: this.ip, dst, prefix: p, gw: this.gw };
      if (dst === BCIP) return { ok: true, nh: dst, explain: 'ブロードキャスト', judge };
      if (isLL(dst)) return { ok: true, nh: dst, same: true, judge, explain: `宛先 ${n2ip(dst)} はリンクローカル（169.254/16）→ ルータは使わず直接 ARP（RFC 3927）` };
      if (this.src === 'linklocal') return { ok: true, nh: dst, same: myNet === dNet, llOut: true, judge, explain: `自分はリンクローカルのみ → すべての宛先を直接 ARP します（RFC 3927 "ARP for everything"）。ゲートウェイは持たず、ルータもリンクローカルを転送しません` };
      if (myNet === dNet) return { ok: true, nh: dst, same: true, judge, explain: `同一サブネット判定: 自分 ${n2ip(myNet)}/${p} ＝ 宛先 ${n2ip(dNet)}/${p} → 宛先へ直接 ARP` };
      if (!this.gw) return { ok: false, judge, reason: `宛先 ${n2ip(dst)} は別ネットワーク（自分 ${n2ip(myNet)}/${p} ≠ 宛先 ${n2ip(dNet)}/${p}）。デフォルトゲートウェイが未設定のため送り出せません` };
      if (netOf(this.gw, p) !== myNet) return { ok: false, judge, reason: `デフォルトゲートウェイ ${n2ip(this.gw)} が自分のサブネット（${n2ip(myNet)}/${p}）の外にあるため使えません` };
      return { ok: true, nh: this.gw, viaGw: true, same: false, judge, explain: `別ネットワーク判定: 自分 ${n2ip(myNet)}/${p} ≠ 宛先 ${n2ip(dNet)}/${p} → 宛先IPは ${n2ip(dst)} のまま、宛先MACだけをデフォルトゲートウェイ ${n2ip(this.gw)} にして送出` };
    }
    sendIp(dst, l4, opt = {}) {
      const fail = (m) => {
        if (!opt.quiet) { NL.log(this, 'err', m); NL.fx(this, 'err', '送信不可'); }
        if (opt.onFail) opt.onFail(m);
        return false;
      };
      if (!this.up) return fail('リンクダウン（ケーブル未接続・断線）のため送信できません');
      if (!this.ip) {
        return fail(this.phase === 'll-probe' ? 'リンクローカルアドレスを確認中（ARP Probe）のため、まだ送信できません'
          : this.phase === 'dhcp' ? 'DHCP でアドレスを取得中のため、まだ送信できません' : 'IPアドレスが未設定のため送信できません');
      }
      const r = this.route(dst);
      if (!r.ok) return fail(r.reason);
      if (!opt.quiet) NL.log(this, r.same ? 'info' : 'route', r.explain, null, { judge: r.judge });
      arpResolve(this, this, r.nh, (mac) => {
        if (!mac) {
          return fail(r.viaGw ? `デフォルトゲートウェイ ${n2ip(r.nh)} が ARP に応答しません。GW の IP が間違っているか、ルータまで届いていません`
            : r.llOut && !r.same ? `${n2ip(dst)} を直接 ARP しましたが応答がありません。リンクローカルのままではルータの先（別ネットワーク・クラウド）へは出られません`
              : `宛先 ${n2ip(dst)} の MAC アドレスを解決できません（同じセグメントに応答する機器がない）`);
        }
        const f = { src: this.mac, dst: mac, type: 'IPv4', ip: Object.assign({ src: this.ip, dst, ttl: 64 }, typeof l4 === 'function' ? l4() : l4) };
        if (NL.tx(this, 0, f)) {
          if (!opt.quietTx) NL.log(this, 'tx', `${NL.label(f)} を送出: 宛先IP ${n2ip(dst)} ／ 宛先MAC ${mac}${r.viaGw ? '（＝ゲートウェイ）' : ''}`, f);
        } else fail('リンクダウンのため送出できません');
      });
      return true;
    }

    op(key, timeout, h) {
      const o = { key };
      const fin = () => { this.ops.delete(key); o.tm.dead = true; };
      const wrap = (fn) => (...a) => { if (this.ops.get(key) !== o) return; fin(); if (fn) fn(...a); };
      o.ok = wrap(h.ok);
      o.fail = wrap(h.fail);
      o.icmpErr = wrap(h.icmpErr || ((code, msg) => h.fail(msg)));
      o.tm = NL.at(timeout, () => o.fail(h.timeoutMsg || 'タイムアウト（応答なし）'));
      this.ops.set(key, o);
      return o;
    }

    ping(dstS) {
      if (ip2n(dstS) == null && isName(dstS)) { this.resolve(dstS, (ip) => { this._byName = dstS; this.ping(n2ip(ip)); this._byName = null; }); return; }
      const byName = this._byName;
      const dst = ip2n(dstS);
      if (dst == null) { NL.log(this, 'err', `宛先「${dstS}」は IP アドレスでも名前でもありません`); return; }
      const id = 1 + Math.floor(S.rng() * 65000);
      const t0 = S.t;
      NL.log(this, 'info', `Ping 開始: ${this.ip ? n2ip(this.ip) : '(IPなし)'} → ${n2ip(dst)}`);
      const o = this.op('icmp:' + id, T.PING_TIMEOUT, {
        ok: () => {
          NL.log(this, 'ok', `Ping 成功: ${n2ip(dst)} から応答（往復 ${(S.t - t0).toFixed(0)} ms ※シミュレーション時間）`);
          NL.fx(this, 'ok', 'Ping OK');
          this.lastTest = { kind: 'ping', dst, ok: true, name: byName };
          NL.emit('ping', { src: this, dst }, this.id + '>' + dst);
          if (byName) NL.emit('pingname', { src: this, dst, name: byName }, this.id + '>' + byName.toLowerCase());
        },
        fail: (m) => {
          NL.log(this, 'err', `Ping 失敗: ${m}`);
          NL.fx(this, 'err', 'Ping NG');
          this.lastTest = { kind: 'ping', dst, ok: false, msg: m };
          NL.emit('pingfail', { src: this, dst, msg: m }, this.id + '>' + dst);
        },
        timeoutMsg: '応答なし（タイムアウト）',
      });
      this.sendIp(dst, { proto: 'ICMP', icmp: { type: 8, code: 0, id, seq: 1 } }, { onFail: (m) => o.fail(m), quiet: false });
    }
    portTest(proto, port, dstS) {
      if (ip2n(dstS) == null && isName(dstS)) { this.resolve(dstS, (ip) => this.portTest(proto, port, n2ip(ip))); return; }
      const dst = ip2n(dstS);
      port = +port;
      if (dst == null || !(port > 0 && port < 65536)) { NL.log(this, 'err', '宛先IP またはポート番号が不正です'); return; }
      const sp = eph();
      const P = proto.toUpperCase();
      NL.log(this, 'info', `ポート疎通テスト: ${P} ${n2ip(dst)}:${port}（送信元ポート ${sp} はダイナミック／プライベートポート番号 49152〜65535 から選択）`);
      const done = (ok, res) => {
        NL.log(this, ok ? 'ok' : 'err', `ポート疎通テスト ${P} ${n2ip(dst)}:${port} → ${res}`);
        NL.fx(this, ok ? 'ok' : 'err', `${P} ${port} ${ok ? 'OPEN' : 'NG'}`);
        this.lastTest = { kind: 'port', dst, port, proto, ok, msg: res };
        NL.emit(ok ? 'portok' : 'portng', { src: this, dst, port }, `${this.id}>${dst}:${proto}/${port}`);
      };
      const o = this.op(proto + ':' + sp, T.PING_TIMEOUT, {
        ok: (ip) => {
          if (proto === 'tcp') {
            if (ip.tcp.flags === 'SYN/ACK') done(true, 'OPEN（SYN/ACK 応答あり）');
            else done(false, 'CLOSED（RST 応答: 待ち受けしていない）');
          } else done(true, 'OPEN（UDP 応答あり）');
        },
        icmpErr: (code, msg) => done(false, code === 3 ? 'CLOSED（ICMP ポート到達不能）' : msg),
        fail: (m) => done(false, m.startsWith('タイムアウト') ? (proto === 'tcp' ? 'FILTERED（応答なし: ファイアウォールで遮断されている可能性）' : 'OPEN|FILTERED（応答なし: 遮断か無応答）') : m),
        timeoutMsg: 'タイムアウト',
      });
      const l4 = proto === 'tcp' ? { proto: 'TCP', tcp: { sp, dp: port, flags: 'SYN' } } : { proto: 'UDP', udp: { sp, dp: port, probe: true } };
      this.sendIp(dst, l4, { onFail: (m) => o.fail(m) });
    }

    // --- DNS（名前解決。RFC 1034・1035）：名前 → IP アドレス（A レコード）。UDP 53 で DNS サーバに問い合わせる ---
    dnsTarget() {
      const s = String(this.cfg.dns || '').trim();
      if (s) return ip2n(s) || 0;
      return this.dhcpOpt.dns || 0;
    }
    resolve(name, ok) {
      const q = String(name).trim().replace(/\.$/, '').toLowerCase();
      const srv = this.dnsTarget();
      if (!srv) { NL.log(this, 'err', `名前「${q}」を調べられません：DNSサーバが設定されていません（DHCP でも配られていません）`); NL.fx(this, 'err', 'DNS 未設定'); this.lastTest = { kind: 'dns', name: q, ok: false, msg: 'DNSサーバ未設定' }; NL.emit('dnsfail', { src: this, name: q }, this.id + '>' + q); return; }
      const sp = eph(), id = 1 + Math.floor(S.rng() * 65000);
      const fail = (m) => { NL.log(this, 'err', `名前解決に失敗：${q} → ${m}`); NL.fx(this, 'err', 'DNS ✕'); this.lastTest = { kind: 'dns', name: q, ok: false, msg: m }; NL.emit('dnsfail', { src: this, name: q }, this.id + '>' + q); };
      const o = this.op('udp:' + sp, T.PING_TIMEOUT, {
        ok: (ip) => {
          const r = ip.udp.dns;
          if (!r || !r.qr) return;
          if (r.rcode === 0 && r.a) { NL.log(this, 'ok', `名前解決：${q} → ${n2ip(r.a)}（DNS サーバ ${n2ip(ip.src)} の A レコード）`); NL.fx(this, 'ok', 'DNS ✓'); NL.emit('dnsok', { src: this, name: q, ip: r.a }, this.id + '>' + q); ok(r.a); }
          else fail(r.rcode === 3 ? 'その名前は登録されていません（NXDOMAIN）' : 'DNS サーバがエラーを返しました');
        },
        icmpErr: (code, msg) => { if (code === 3) NL.emit('dnsportclosed', { src: this }, this.id); fail(msg); },
        fail: (m) => fail(m),
        timeoutMsg: '応答なし（タイムアウト）: DNS サーバの IP・経路・UDP 53 を確認してください',
      });
      NL.log(this, 'info', `DNS 問い合わせ：「${q} の IP アドレスは？」（A レコード）${this.ip ? n2ip(this.ip) : '(IPなし)'}:${sp} → ${n2ip(srv)}:53（UDP）`);
      this.sendIp(srv, { proto: 'UDP', udp: { sp, dp: 53, dns: { id, qr: 0, q, qtype: 'A' } } }, { onFail: (m) => o.fail(m) });
    }
    dnsRecords() {
      const m = new Map();
      String(this.cfg.records || '').split(/\n/).forEach((ln) => { const [n, a] = ln.trim().split(/[\s,、]+/); if (n && a && ip2n(a) != null) m.set(n.replace(/\.$/, '').toLowerCase(), ip2n(a)); });
      return m;
    }
    dnsServe(ip) {
      const u = ip.udp, q = u.dns.q;
      const a = this.dnsRecords().get(q);
      NL.log(this, a ? 'info' : 'warn', a ? `DNS 問い合わせを受信（UDP 53 OPEN）：${q} → ${n2ip(a)} を応答` : `DNS 問い合わせを受信：${q} は登録がない → NXDOMAIN（名前がない）を応答`);
      this.timer('dns', 40, () => {
        this.sendIp(ip.src, { proto: 'UDP', udp: { sp: 53, dp: u.sp, dns: { id: u.dns.id, qr: 1, q, qtype: 'A', rcode: a ? 0 : 3, a: a || 0 } } }, { quiet: true });
      });
    }

    // --- SNTP クライアント（RFC 4330） ---
    sntpTarget() {
      if (this.cfg.tmode === 'pc') return 0; // 時刻を管理PCから合わせる設定のときは SNTP を使わない
      const s = String(this.cfg.sntp || '').trim();
      if (s) return ip2n(s) || 0;
      return this.dhcpOpt.sntp || 0;
    }
    sntpSync(manual) {
      const srv = this.sntpTarget();
      if (!srv) { if (manual) NL.log(this, 'err', 'SNTPサーバのIPアドレスが設定されていません'); return; }
      for (const [k, o] of this.ops) {
        if (!o.sntp) continue;
        if (!manual) return; // 自動同期は前回の応答待ちが終わるまで送らない
        o.tm.dead = true; this.ops.delete(k); // 手動同期は前回の要求を取り消して送り直す
      }
      const sp = eph();
      let T1 = this.clock();
      const o = this.op('udp:' + sp, T.SNTP_TIMEOUT, {
        ok: (ip) => {
          const s = ip.udp.sntp;
          if (!s || s.mode !== 4) return;
          const T4 = this.clock();
          const T2 = s.recv, T3 = s.xmt;
          const d = T4 - T1 - (T3 - T2);
          const t = (T2 - T1 + (T3 - T4)) / 2;
          const before = this.clock();
          this.clockOff += t;
          this.synced = true; this.sntpErr = null;
          this.sntpLast = { T1, T2, T3, T4, d, t, srv, stratum: s.stratum, ref: s.ref, at: S.t, before };
          NL.log(this, 'ok', `SNTP 同期成功: 時計を ${NL.fmtOff(t)} 補正（往復遅延 d=${d.toFixed(0)} ms、サーバ Stratum ${s.stratum}）`, null, { sntp: this.sntpLast });
          NL.fx(this, 'ok', '時刻同期 ✓');
          NL.emit('sntp', { src: this }, this.id);
        },
        icmpErr: (code, msg) => {
          this.sntpErr = msg;
          NL.log(this, 'err', `SNTP 同期失敗: ${msg}`);
          NL.fx(this, 'err', '同期失敗');
          NL.emit('sntpfail', { src: this }, this.id);
        },
        fail: (m) => {
          this.sntpErr = m;
          NL.log(this, 'err', `SNTP 同期失敗: ${m}`);
          NL.fx(this, 'err', '同期失敗');
          NL.emit('sntpfail', { src: this }, this.id);
        },
        timeoutMsg: '応答なし（タイムアウト）: 経路・ゲートウェイ・UDP 123 の遮断を確認してください',
      });
      o.sntp = true;
      NL.log(this, 'info', `SNTP 要求（mode 3）: ${this.ip ? n2ip(this.ip) : '(IPなし)'}:${sp} → ${n2ip(srv)}:123（T1 は送出した瞬間の自分の時計）`);
      this.sendIp(srv, () => { T1 = this.clock(); return { proto: 'UDP', udp: { sp, dp: 123, sntp: { mode: 3, vn: 4, xmt: T1 } } }; }, { onFail: (m) => o.fail(m) });
    }
    sntpServe(ip) {
      const T2 = this.clock();
      NL.log(this, 'info', `SNTP 要求を受信（UDP 123 OPEN）: T2=${NL.fmtTs(T2)} を記録して応答（mode 4）`);
      const req = ip.udp;
      this.timer('srv', 40, () => {
        this.sendIp(ip.src, () => ({ proto: 'UDP', udp: { sp: 123, dp: req.sp, sntp: { mode: 4, vn: 4, stratum: this.stratum, ref: this.refId, org: req.sntp.xmt, recv: T2, xmt: this.clock() } } }), { quiet: true });
      });
    }
    statusSend() {
      const dst = ip2n(this.cfg.mgmt);
      if (dst == null) return;
      const sp = eph();
      const o = this.op('tcp:' + sp, T.PING_TIMEOUT, {
        ok: (ip) => {
          if (ip.tcp.flags === 'SYN/ACK') {
            this.mgmtOk = true; this.mgmtErr = null;
            NL.log(this, 'ok', `${this.type === 'controller' ? '管理サーバ' : 'クラウドのサービス'} ${n2ip(dst)}:443 へ到達OK（TCP SYN → SYN/ACK）`);
            NL.fx(this, 'ok', this.type === 'controller' ? '管理通信 ✓' : 'クラウド ✓');
            NL.emit('status', { src: this }, this.id);
          } else {
            this.mgmtOk = false; this.mgmtErr = 'RST（443 が CLOSED）';
            NL.log(this, 'err', `管理サーバへの接続が拒否されました（RST）`);
          }
        },
        fail: (m) => {
          this.mgmtOk = false; this.mgmtErr = m;
          NL.log(this, 'err', `管理サーバへの定期通信に失敗: ${m}`);
          NL.fx(this, 'err', this.type === 'controller' ? '管理通信 ✕' : 'クラウド ✕');
          NL.emit('statusfail', { src: this }, this.id);
        },
        timeoutMsg: '応答なし（タイムアウト）',
      });
      NL.log(this, 'info', `定期ステータス通信: 管理サーバ ${n2ip(dst)}:443 へ接続開始（TCP SYN。中身のデータは扱いません）`);
      this.sendIp(dst, { proto: 'TCP', tcp: { sp, dp: 443, flags: 'SYN' } }, { onFail: (m) => o.fail(m) });
    }
    services() {
      this.bump('sntp'); this.bump('status');
      if (TYPES[this.type].auto && this.sntpTarget()) {
        const loop = () => { this.sntpSync(false); this.timer('sntp', T.SNTP_POLL, loop); };
        this.timer('sntp', 1800 + S.rng() * 800, loop);
      }
      if (this.type === 'nvr') {
        this.bump('rec');
        const loop = () => { this.recCheck(); this.timer('rec', T.REC_INTERVAL, loop); };
        this.timer('rec', 2500 + S.rng() * 800, loop);
      }
      if ((this.type === 'controller' || this.type === 'camera' || this.type === 'ptz' || this.type === 'encoder') && ip2n(this.cfg.mgmt) != null) {
        const loop = () => { this.statusSend(); this.timer('status', T.STATUS_INTERVAL, loop); };
        this.timer('status', 3500 + S.rng() * 800, loop);
      }
    }

    // --- 受信 ---
    recv(pi, f) {
      if (f.dst !== this.mac && f.dst !== BC) return; // NIC は自分宛て以外を捨てる
      if (f.type === 'ARP') { this.arpIn(f.arp); return; }
      const ip = f.ip;
      if (ip.udp && ip.udp.dhcp) {
        if (ip.udp.dp === 68 && ip.udp.dhcp.chaddr === this.mac) this.onDhcp(ip.udp.dhcp);
        return;
      }
      if (ip.dst === BCIP) return;
      if (!this.ip || ip.dst !== this.ip) {
        NL.log(this, 'info', `宛先IP ${n2ip(ip.dst)} は自分ではないため破棄（端末はルーティングしません）`);
        return;
      }
      if (ip.proto === 'ICMP') this.icmpIn(ip);
      else if (ip.proto === 'UDP') this.udpIn(ip);
      else if (ip.proto === 'TCP') this.tcpIn(ip);
    }
    icmpErrTo(ip, type, code) {
      const l4 = ip.udp || ip.tcp || {};
      this.sendIp(ip.src, { proto: 'ICMP', icmp: { type, code, orig: { proto: ip.proto, src: ip.src, dst: ip.dst, sp: l4.sp, dp: l4.dp, id: ip.icmp ? ip.icmp.id : 0 } } }, { quiet: true });
    }
    icmpIn(ip) {
      const m = ip.icmp;
      if (m.type === 8) {
        if (this.svc.icmp === 'filtered') { NL.log(this, 'err', 'Ping 要求を受信FWで遮断（応答しない）'); NL.fx(this, 'err', 'ICMP 遮断'); return; }
        NL.log(this, 'info', `Ping 要求を受信 → 応答を返送（宛先 ${n2ip(ip.src)}）`);
        this.sendIp(ip.src, { proto: 'ICMP', icmp: { type: 0, code: 0, id: m.id, seq: m.seq } }, { quiet: true });
        return;
      }
      if (m.type === 0) { const op = this.ops.get('icmp:' + m.id); if (op) op.ok(ip); return; }
      if (m.type === 3 || m.type === 11) {
        const o = m.orig || {};
        const key = o.proto === 'ICMP' ? 'icmp:' + o.id : String(o.proto || '').toLowerCase() + ':' + o.sp;
        const msg = m.type === 11 ? 'TTL 超過' : ({ 0: 'ネットワーク到達不能（途中のルータに経路がない）', 1: 'ホスト到達不能', 3: 'ポート到達不能（相手のポートが CLOSED）', 13: '管理上禁止（FW）' })[m.code] || '到達不能';
        const op = this.ops.get(key);
        const full = `${msg}（ICMP 通知元 ${n2ip(ip.src)}）`;
        if (op) op.icmpErr(m.code, full);
        else NL.log(this, 'err', `ICMP: ${full}`);
      }
    }
    udpIn(ip) {
      const u = ip.udp;
      const op = this.ops.get('udp:' + u.dp);
      if (op) { op.ok(ip); return; }
      const st = this.svc['udp/' + u.dp] || 'closed';
      if (st === 'filtered') { NL.log(this, 'err', `UDP ${u.dp} 宛てを受信FWで遮断（応答なし）`); NL.fx(this, 'err', `UDP ${u.dp} 遮断`); return; }
      if (st === 'closed') {
        NL.log(this, 'err', `UDP ${u.dp} は CLOSED（待ち受けなし）→ ICMP ポート到達不能を返送`);
        NL.fx(this, 'err', `UDP ${u.dp} CLOSED`);
        this.icmpErrTo(ip, 3, 3);
        return;
      }
      if (u.dp === 123 && u.sntp && u.sntp.mode === 3 && this.type === 'sntp') { this.sntpServe(ip); return; }
      if (u.dp === 53 && u.dns && !u.dns.qr && this.type === 'dns') { this.dnsServe(ip); return; }
      NL.log(this, 'info', `UDP ${u.dp} で受信（OPEN）`);
      if (u.probe) this.sendIp(ip.src, { proto: 'UDP', udp: { sp: u.dp, dp: u.sp, reply: true } }, { quiet: true });
    }
    tcpIn(ip) {
      const t = ip.tcp;
      const op = this.ops.get('tcp:' + t.dp);
      if (op) { op.ok(ip); return; }
      if (t.flags !== 'SYN') return;
      const st = this.svc['tcp/' + t.dp] || 'closed';
      const back = (flags) => this.sendIp(ip.src, { proto: 'TCP', tcp: { sp: t.dp, dp: t.sp, flags } }, { quiet: true });
      if (st === 'filtered') { NL.log(this, 'err', `TCP ${t.dp} 宛てを受信FWで遮断（応答なし）`); NL.fx(this, 'err', `TCP ${t.dp} 遮断`); return; }
      if (st === 'closed') { NL.log(this, 'err', `TCP ${t.dp} は CLOSED → RST を返送`); back('RST'); return; }
      NL.log(this, 'info', `TCP ${t.dp} は OPEN → SYN/ACK を返送`);
      back('SYN/ACK');
    }
    applyCfg(c) {
      Object.assign(this.cfg, c);
      if (this.up) this.startAddr();
      else { this.ip = 0; this.src = null; this.phase = powered(this) ? 'down' : 'off'; S.ver++; }
    }
    skew() {
      const m = (3 + S.rng() * 12) * 60000 * (S.rng() < 0.5 ? -1 : 1);
      this.clockOff += m; this.synced = false;
      NL.log(this, 'warn', `内部時計を ${NL.fmtOff(m)} ずらしました`);
    }
  }

  // ---------- L2 スイッチ ----------
  class Switch extends Dev {
    constructor(type, o) {
      super(type, o);
      const defs = (o.item && NL.ITEMS[o.item].ports) || o.portsDef || Array.from({ length: o.ports || 8 }, (_, i) => ({ name: 'P' + (i + 1) }));
      defs.forEach((p) => this.addPort(p.name, p));
      this.mac = genMac();
      this.mt = new Map();
      this.flash = {};
      // セグメント（v7.4。セグメント切替スイッチだけ）：ポートごとに A・B・C。違うセグメントのポートへは、ブロードキャストも含めて転送しない
      this.seg = o.item && NL.ITEMS[o.item].seg ? this.ports.map((p, i) => (o.seg && o.seg[i]) || 'A') : null;
    }
    segOf(pi) { return this.seg ? this.seg[pi] : ''; }
    setSeg(pi, v) {
      if (!this.seg || this.seg[pi] === v) return;
      const was = this.seg[pi];
      this.seg[pi] = v;
      let n = 0;
      for (const [m, e] of this.mt) if (e.port === pi) { this.mt.delete(m); n++; }
      NL.log(this, 'l2', `ポート ${this.ports[pi].name} をセグメント ${was} → ${v} に切り替え${n ? `（このポートで学習した MAC ${n} 件を削除）` : ''}`);
      S.ver++;
      if (NL.onTopo) NL.onTopo('seg', this);
    }
    onLink(pi, up) {
      if (!up) {
        let n = 0;
        for (const [m, e] of this.mt) if (e.port === pi) { this.mt.delete(m); n++; }
        NL.log(this, 'l2', `ポート ${this.ports[pi].name} リンクダウン${n ? ` → このポートで学習したMAC ${n}件を削除` : ''}`);
      } else NL.log(this, 'l2', `ポート ${this.ports[pi].name} リンクアップ`);
    }
    recv(pi, f) {
      const e = this.mt.get(f.src);
      if (!e || e.port !== pi) {
        this.mt.set(f.src, { port: pi, t: S.t });
        this.flash[f.src] = performance.now();
        NL.log(this, 'l2', `MACアドレス学習: ${f.src}（${NL.byMac(f.src) || '?'}）はポート ${this.ports[pi].name} の先にいる`);
      } else e.t = S.t;
      const lbl = NL.label(f);
      const sg = this.segOf(pi), segT = this.seg ? `（セグメント ${sg} の中だけ）` : '';
      const known = this.mt.has(f.dst) && this.segOf(this.mt.get(f.dst).port) === sg;
      if (f.dst === BC || !known) {
        const outs = this.ports.map((p, i) => i).filter((i) => i !== pi && this.portUp(i) && this.segOf(i) === sg);
        NL.log(this, 'l2', `${lbl}: ${f.dst === BC ? 'ブロードキャスト' : '宛先MAC未学習'} → 受信ポート以外の ${outs.length} ポートへフラッディング${segT}`, f);
        outs.forEach((i) => NL.tx(this, i, f));
      } else {
        const o = this.mt.get(f.dst).port;
        if (o === pi) return;
        NL.log(this, 'l2', `${lbl}: 宛先MAC学習済み → ポート ${this.ports[o].name} だけへ転送`, f);
        NL.tx(this, o, f);
      }
    }
  }

  // ---------- ルータ ----------
  const KIND = { C: '直接接続', S: 'スタティック', D: 'デフォルトルート' };
  NL.ROUTE_KIND = KIND;
  class Router extends Dev {
    constructor(type, o) {
      super(type, o);
      const names = o.ifnames || (type === 'cloudgw' ? ['WAN', 'DC'] : ['LAN', 'WAN']);
      this.ifs = names.map((n, i) => {
        this.addPort(n, { kind: type === 'cloudgw' && n.startsWith('WAN') ? 'pon' : 'rj45' });
        const c = (o.ifs || [])[i] || {};
        return { name: n, pi: i, mac: genMac(), cfgIp: c.ip || '', cfgMask: c.mask || '255.255.255.0', nat: c.nat || '', ip: 0, prefix: 0, arp: new Map(), pend: new Map() };
      });
      this.ifs.forEach((i) => this.applyIf(i, true));
      this.mac = this.ifs[0].mac;
      this.routes = (o.routes || []).map((r) => Object.assign({}, r));
      this.nat = { on: !!o.nat, map: [], next: 40000 };
      this.fw = { rules: (o.fw || []).map((r) => Object.assign({}, r)) };
      this.dhcp = Object.assign({ on: false, start: 100, end: 199, ntp: '', leases: {} }, o.dhcp || {});
      this.svc = { icmp: 'open', 'tcp/22': 'closed', 'udp/123': 'closed' };
    }
    applyIf(i, quiet) {
      const ip = ip2n(i.cfgIp), p = parsePrefix(i.cfgMask);
      if (ip == null || p == null || p < 1) { i.ip = 0; i.prefix = 0; } else { i.ip = ip; i.prefix = p; }
      i.arp.clear(); i.pend.clear();
      if (!quiet) {
        NL.log(this, i.ip ? 'ok' : 'err', i.ip ? `${i.name} に ${n2ip(i.ip)}/${i.prefix} を設定` : `${i.name} のIP設定が不正です`);
        if (i.ip && this.portUp(i.pi)) this.gratuitous(i);
      }
    }
    gratuitous(i) {
      const f = arpSend(this, i, 1, null, i.ip, i.ip);
      NL.log(this, 'l2', `${i.name}: ARP Announce（Gratuitous ARP）「${n2ip(i.ip)} は ${i.mac}」`, f);
    }
    onLink(pi, up) {
      const i = this.ifs[pi];
      NL.log(this, up ? 'ok' : 'err', `インターフェース ${i.name} ${up ? 'リンクアップ' : 'リンクダウン'}`);
      if (!up) { i.arp.clear(); i.pend.clear(); } else if (i.ip) NL.at(300, () => { if (this.portUp(pi)) this.gratuitous(i); });
    }
    table() {
      const rows = [];
      for (const i of this.ifs) if (i.ip) rows.push({ dst: netOf(i.ip, i.prefix), prefix: i.prefix, nh: 0, ifc: i, kind: 'C', up: this.portUp(i.pi) });
      this.routes.forEach((r, idx) => {
        const d = ip2n(r.dst), p = parsePrefix(r.mask), nh = ip2n(r.nh);
        if (d == null || p == null || nh == null) { rows.push({ bad: true, idx, r }); return; }
        const ifc = this.ifs.find((i) => i.ip && netOf(nh, i.prefix) === netOf(i.ip, i.prefix));
        rows.push({ dst: netOf(d, p), prefix: p, nh, ifc, kind: p === 0 ? 'D' : 'S', idx, up: !!ifc && this.portUp(ifc.pi) });
      });
      return rows;
    }
    hasDefault(nhS) {
      return this.table().some((r) => r.kind === 'D' && !r.bad && (nhS == null || r.nh === ip2n(nhS)));
    }
    lookup(dst) {
      let best = null;
      for (const r of this.table()) {
        if (r.bad || !r.ifc || !r.up) continue;
        if (netOf(dst, r.prefix) === r.dst && (!best || r.prefix > best.prefix)) best = r;
      }
      return best;
    }
    fwMatch(ip) {
      const pr = ip.proto.toLowerCase();
      return this.fw.rules.find((r) => r.proto === pr && (pr === 'icmp' || (ip.udp || ip.tcp).dp === +r.port));
    }
    recv(pi, f) {
      const i = this.ifs[pi];
      if (!i || !i.ip) return;
      if (f.dst !== i.mac && f.dst !== BC) return;
      if (f.type === 'ARP') { arpIn(this, i, f.arp); return; }
      const ip = f.ip;
      if (ip.udp && ip.udp.dhcp) { if (ip.udp.dp === 67) this.dhcpIn(i, ip.udp.dhcp); return; }
      if (ip.dst === BCIP) return;
      if (this.nat.on && i.nat === 'outside' && ip.dst === i.ip) {
        const back = this.natIn(ip);
        if (back) { this.forward(i, back, true); return; }
      }
      if (this.ifs.some((x) => x.ip === ip.dst)) { this.local(i, ip); return; }
      this.forward(i, ip, false);
    }
    local(i, ip) {
      if (ip.proto === 'ICMP' && ip.icmp.type === 8) {
        if (this.svc.icmp !== 'open') return;
        NL.log(this, 'info', `Ping 要求（宛先 ${n2ip(ip.dst)}）を受信 → 応答`);
        this.originate({ src: ip.dst, dst: ip.src, ttl: 64, proto: 'ICMP', icmp: { type: 0, code: 0, id: ip.icmp.id, seq: ip.icmp.seq } });
        return;
      }
      if (ip.proto === 'UDP') { this.icmpErr(ip, 3, 3); return; }
      if (ip.proto === 'TCP' && ip.tcp.flags === 'SYN') {
        this.originate({ src: ip.dst, dst: ip.src, ttl: 64, proto: 'TCP', tcp: { sp: ip.tcp.dp, dp: ip.tcp.sp, flags: 'RST' } });
      }
    }
    forward(inIf, ip0, natted) {
      if (isLL(ip0.src) || isLL(ip0.dst)) {
        NL.log(this, 'err', `リンクローカル（169.254.0.0/16）を含むパケットは転送しません（RFC 3927）: ${n2ip(ip0.src)} → ${n2ip(ip0.dst)}`);
        NL.fx(this, 'err', 'LL は転送不可');
        NL.emit('lldrop');
        return;
      }
      const ip = clone(ip0);
      ip.ttl--;
      if (ip.ttl <= 0) { NL.log(this, 'err', 'TTL が 0 になったため破棄'); this.icmpErr(ip0, 11, 0); return; }
      const r = this.lookup(ip.dst);
      if (!r) {
        const hint = isPrivate(ip.dst) && this.type === 'cloudgw' ? ' ※RFC 1918 のプライベートIPはインターネット側に経路がありません → 拠点ルータの NAT が必要' : this.type === 'router' ? ' ※デフォルトルート 0.0.0.0/0 がありません' : '';
        NL.log(this, 'err', `宛先 ${n2ip(ip.dst)} に一致する経路がルーティングテーブルにない → 破棄${hint}`, null, { route: { dst: ip.dst, rows: this.tableSnap() } });
        NL.fx(this, 'err', '経路なし');
        NL.emit('noroute', { dev: this }, this.id);
        this.icmpErr(ip0, 3, 0);
        return;
      }
      const out = r.ifc;
      NL.log(this, 'route', `ルーティング: 宛先 ${n2ip(ip.dst)} → 経路 ${n2ip(r.dst)}/${r.prefix}（${KIND[r.kind]}）に一致 → ${out.name} から${r.nh ? `ネクストホップ ${n2ip(r.nh)} へ` : '宛先へ直接'}転送（TTL ${ip0.ttl}→${ip.ttl}）`, null, { route: { dst: ip.dst, hit: { dst: r.dst, prefix: r.prefix, kind: r.kind }, rows: this.tableSnap() } });
      if (!natted && inIf.nat === 'inside' && out.nat === 'outside') {
        const rule = this.fwMatch(ip);
        if (rule && rule.action === 'DROP') {
          NL.log(this, 'err', `ファイアウォール: ルール「${rule.proto.toUpperCase()}${rule.proto === 'icmp' ? '' : ' ' + rule.port} → DROP」に一致したため破棄`);
          NL.fx(this, 'err', `FW DROP ${rule.proto.toUpperCase()} ${rule.port || ''}`);
          NL.emit('fwdrop', { rule });
          return;
        }
        if (this.nat.on) this.natOut(ip, out);
        else NL.log(this, 'warn', 'NAT が無効: プライベートIPのまま外へ送出します（戻りのパケットの経路がありません）');
      }
      const nh = r.nh || ip.dst;
      arpResolve(this, out, nh, (mac) => {
        if (!mac) { NL.log(this, 'err', `ネクストホップ ${n2ip(nh)} の MAC を解決できず破棄`); return; }
        const f = { src: out.mac, dst: mac, type: 'IPv4', ip };
        NL.tx(this, out.pi, f);
      });
    }
    tableSnap() {
      return this.table().filter((r) => !r.bad).map((r) => ({ dst: r.dst, prefix: r.prefix, nh: r.nh, kind: r.kind, ifn: r.ifc ? r.ifc.name : '-' }));
    }
    originate(ip) {
      const r = this.lookup(ip.dst);
      if (!r) return;
      if (!ip.src) ip.src = r.ifc.ip;
      const nh = r.nh || ip.dst;
      arpResolve(this, r.ifc, nh, (mac) => { if (mac) NL.tx(this, r.ifc.pi, { src: r.ifc.mac, dst: mac, type: 'IPv4', ip }); });
    }
    icmpErr(orig, type, code) {
      if (!orig.src || isLL(orig.src) || (orig.proto === 'ICMP' && orig.icmp.type !== 8 && orig.icmp.type !== 0)) return;
      const r = this.lookup(orig.src);
      if (!r) return;
      const l4 = orig.udp || orig.tcp || {};
      this.originate({ src: r.ifc.ip, dst: orig.src, ttl: 64, proto: 'ICMP', icmp: { type, code, orig: { proto: orig.proto, src: orig.src, dst: orig.dst, sp: l4.sp, dp: l4.dp, id: orig.icmp ? orig.icmp.id : 0 } } });
    }
    natOut(ip, out) {
      const proto = ip.proto;
      const l4 = ip.udp || ip.tcp;
      const key = proto === 'ICMP' ? ip.icmp.id : l4.sp;
      let m = this.nat.map.find((x) => x.proto === proto && x.inIp === ip.src && x.inPort === key);
      if (!m) {
        m = { proto, inIp: ip.src, inPort: key, outIp: out.ip, outPort: proto === 'ICMP' ? key : this.nat.next++, t: S.t };
        this.nat.map.push(m);
        if (this.nat.map.length > 30) this.nat.map.shift();
      }
      const before = `${n2ip(ip.src)}${proto === 'ICMP' ? '' : ':' + key}`;
      ip.nat = { from: ip.src, fromPort: proto === 'ICMP' ? null : key, dir: 'out' };
      ip.src = out.ip;
      if (proto !== 'ICMP') l4.sp = m.outPort;
      const after = `${n2ip(out.ip)}${proto === 'ICMP' ? '' : ':' + m.outPort}`;
      NL.log(this, 'nat', `NAT（NAPT）変換: 送信元 ${before} → ${after}（プライベートIP → グローバルIP）`, null, { nat: { before, after, dir: 'out' } });
      NL.fx(this, 'ok', 'NAT 変換');
      NL.emit('nat');
    }
    natIn(ip) {
      const proto = ip.proto;
      let m = null;
      if (proto === 'ICMP') {
        if (ip.icmp.type === 0) m = this.nat.map.find((x) => x.proto === 'ICMP' && x.outPort === ip.icmp.id);
        else if (ip.icmp.orig) {
          const o = ip.icmp.orig;
          m = this.nat.map.find((x) => x.proto === o.proto && x.outPort === (o.proto === 'ICMP' ? o.id : o.sp));
        }
      } else {
        const l4 = ip.udp || ip.tcp;
        m = this.nat.map.find((x) => x.proto === proto && x.outPort === l4.dp);
      }
      if (!m) return null;
      const b = clone(ip);
      const before = `${n2ip(ip.dst)}${proto === 'ICMP' ? '' : ':' + (ip.udp || ip.tcp).dp}`;
      b.dst = m.inIp;
      if (proto !== 'ICMP') (b.udp || b.tcp).dp = m.inPort;
      else if (b.icmp.orig) { b.icmp.orig.src = m.inIp; if (b.icmp.orig.proto !== 'ICMP') b.icmp.orig.sp = m.inPort; }
      const after = `${n2ip(m.inIp)}${proto === 'ICMP' ? '' : ':' + m.inPort}`;
      b.nat = { to: ip.dst, toPort: proto === 'ICMP' ? null : (ip.udp || ip.tcp).dp, dir: 'in' };
      NL.log(this, 'nat', `NAT 戻り変換: 宛先 ${before} → ${after}（変換表で元の端末へ戻す）`, null, { nat: { before, after, dir: 'in' } });
      return b;
    }
    dhcpIn(i, d) {
      if (!this.dhcp.on || i.nat === 'outside') {
        NL.log(this, 'info', `DHCP ${d.op} を受信しましたが、DHCPサーバ機能が無効のため応答しません`);
        return;
      }
      const base = netOf(i.ip, i.prefix);
      let ip = this.dhcp.leases[d.chaddr];
      if (!ip) {
        const used = new Set(Object.values(this.dhcp.leases));
        for (const h of S.devs) if (h.ip) used.add(h.ip);
        for (let n = +this.dhcp.start; n <= +this.dhcp.end; n++) {
          const c = (base + n) >>> 0;
          if (c !== i.ip && !used.has(c) && netOf(c, i.prefix) === base) { ip = c; break; }
        }
      }
      if (!ip) { NL.log(this, 'err', 'DHCP: 割り当て可能なアドレスがありません（プール枯渇）'); return; }
      const op = d.op === 'DISCOVER' ? 'OFFER' : d.op === 'REQUEST' ? 'ACK' : null;
      if (!op) return;
      if (op === 'ACK') this.dhcp.leases[d.chaddr] = ip;
      const ntp = ip2n(this.dhcp.ntp) || 0;
      const dns = ip2n(this.dhcp.dns || '') || 0;
      const f = { src: i.mac, dst: BC, type: 'IPv4', ip: { src: i.ip, dst: BCIP, ttl: 64, proto: 'UDP', udp: { sp: 67, dp: 68, dhcp: { op, xid: d.xid, chaddr: d.chaddr, yiaddr: ip, prefix: i.prefix, router: i.ip, ntp, dns } } } };
      NL.tx(this, i.pi, f);
      NL.log(this, 'tx', `DHCP ${op}: ${n2ip(ip)}/${i.prefix}、GW ${n2ip(i.ip)}${ntp ? `、NTP ${n2ip(ntp)}` : ''}${dns ? `、DNS ${n2ip(dns)}` : ''} を${op === 'OFFER' ? '提案' : '割り当て'}`, f);
    }
  }

  // ---------- L1 中継器（PoEインジェクタ・メディアコンバータ・ONU） ----------
  class Repeater extends Dev {
    constructor(type, o) {
      super(type, o);
      const defs = (o.item && NL.ITEMS[o.item].ports) || NL.ITEMS[type].ports;
      defs.forEach((p) => this.addPort(p.name, p));
    }
    onLink(pi, up) { NL.log(this, 'l2', `${this.ports[pi].name} ${up ? 'リンクアップ' : 'リンクダウン'}`); }
    recv(pi, f) {
      const out = this.ports.findIndex((p, i) => i !== pi);
      if (out < 0 || !this.portUp(out)) { NL.log(this, 'err', `${this.ports[out].name} 側がリンクダウンのため中継できません`); return; }
      NL.tx(this, out, f); // L1 の中継器は中身を見ずにそのまま送り出す
    }
  }

  // アナログカメラ：BNC から映像を出すだけ。ネットワークの機能はない（SPEC §3.10）
  class Analog extends Dev {
    constructor(type, o) { super(type, o); const defs = (o.item && NL.ITEMS[o.item] && NL.ITEMS[o.item].ports) || [{ name: 'VIDEO', kind: 'bnc' }]; defs.forEach((p) => this.addPort(p.name, p)); }
    onLink(pi, up) { const p = this.ports[pi]; NL.log(this, up ? 'ok' : 'err', p.kind === 'dc' ? `電源（${p.name}）${up ? 'を接続' : 'が外れた'}` : `映像（同軸 ${p.name}）${up ? 'を接続' : 'が外れた'}`); NL.analogSync(); }
    recv() { /* 映像だけ。フレームは扱わない */ }
  }
  // BNC 端子に、電源の入ったアナログカメラが同軸でつながっているか
  NL.analogFeed = function (d, pi) {
    const p = d.ports[pi]; const l = p && p.link;
    if (!l || !linkUp(l) || l.kind !== 'coax' || NL.linkCheck(l)) return null;
    const o = l.a.dev === d ? l.b.dev : l.a.dev;
    return o.type === 'acam' && NL.powerInfo(o).on ? o : null;
  };
  // エンコーダは、映像が入っているときだけ RTSP（TCP 554）で配信する
  NL.analogSync = function () {
    for (const d of S.devs) if (d.type === 'encoder') d.svc['tcp/554'] = d.ports.some((p, i) => p.kind === 'bnc' && NL.analogFeed(d, i)) ? 'open' : 'closed';
    S.ver++;
  };
  // DVR：つながっているアナログカメラ（チャンネルごと）
  NL.dvrFeeds = (d) => d.ports.map((p, i) => (p.kind === 'bnc' ? { ch: p.name, cam: NL.analogFeed(d, i) } : null)).filter(Boolean);

  // ラック・電源タップ・モニタ（v7.14）：通信はしない
  class Passive extends Dev {
    constructor(type, o) { super(type, o); const defs = (o.item && NL.ITEMS[o.item] && NL.ITEMS[o.item].ports) || (NL.ITEMS[type] && NL.ITEMS[type].ports) || []; defs.forEach((p) => this.addPort(p.name, p)); }
    onLink(pi, up) { if (this.type === 'monitor') NL.log(this, up ? 'ok' : 'info', up ? 'HDMI：映像を受信' : 'HDMI：信号なし'); }
    recv() {}
  }
  NL.add = function (type, o = {}) {
    const k = TYPES[type].cls;
    const d = k === 'host' ? new Host(type, o) : k === 'switch' ? new Switch(type, o) : k === 'rep' ? new Repeater(type, o) : k === 'analog' ? new Analog(type, o) : k === 'passive' ? new Passive(type, o) : new Router(type, o);
    if (d.type === 'encoder') NL.analogSync();
    if (o.clock === '1970') d.clockOff = new Date(1970, 0, 1, 0, 0, 0).getTime() - NL.now();
    else if (typeof o.skew === 'number') d.clockOff = o.skew;
    S.devs.push(d);
    S.ver++;
    return d;
  };

  // SNTP の補正誤差は往復遅延 d の半分以内（RFC 4330 §5）。それを許容範囲として「同期済」と判定する。
  NL.isSynced = function (h) {
    if (!h.synced) return false;
    const tol = Math.max(1000, h.sntpLast ? h.sntpLast.d / 2 + 50 : 0);
    return Math.abs(h.clockOff) <= tol;
  };
  NL.clockState = function (h) {
    const off = h.clockOff, a = Math.abs(off);
    if (h.type === 'sntp') return { cls: 'ok', tag: `基準 Stratum ${h.stratum}` };
    if (!NL.powerInfo(h).on) return { cls: 'plain', tag: '電源なし' };
    if (NL.isSynced(h)) return { cls: 'ok', tag: '✓ 同期済' };
    if (a >= 86400000 * 300) return { cls: 'err', tag: '✕ 時刻未同期' };
    if (a >= 1000) return { cls: 'warn', tag: `⚠ ${NL.fmtSpan(off)}${off > 0 ? '進み' : '遅れ'}` };
    if (TYPES[h.type].watch) return { cls: 'warn', tag: '⚠ 未同期' };
    return { cls: '', tag: '時計' };
  };
})();
