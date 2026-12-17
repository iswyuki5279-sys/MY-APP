'use strict';
/* 画面の外枠：下部メニュー・続きから・実機の仕様（カタログ）・☰メニュー（教材レビュー・学習記録・設定・使い方・この教材について）（SPEC §2） */
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const NLL = window.NLL;
  const L = window.NLLESSONS || [];
  const TH = window.NLPRACTICE || [];
  const G = window.NLG;
  const toast = (m) => window.NLtoast && window.NLtoast(m);
  const KEYS = ['netlab.v2', 'netlab.review.v1', 'netlab.review.arch.v1', 'netlab.endless', 'netlab.settings', 'netlab.scn'];

  // ---------- 線のアイコン（下部メニュー・☰ メニュー） ----------
  const IC = {
    home: '<path d="M3.5 11 12 4l8.5 7"/><path d="M6 9.8V20h12V9.8"/><path d="M10 20v-5h4v5"/>',
    sim: '<rect x="9" y="3" width="6" height="5" rx="1.2"/><rect x="3" y="16" width="6" height="5" rx="1.2"/><rect x="15" y="16" width="6" height="5" rx="1.2"/><path d="M12 8v4M6 16v-4h12v4"/>',
    lesson: '<path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5Z"/><path d="M12 6.5v13"/>',
    practice: '<path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="m14.5 7.5 3 3"/>',
    dict: '<path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5Z"/><path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19"/><path d="m9.5 13 2-6 2 6M10.2 11h2.6"/>',
    catalog: '<rect x="3" y="7" width="13" height="10" rx="2"/><path d="m16 10.5 5-2.5v8l-5-2.5"/><circle cx="9.5" cy="12" r="2.2"/>',
    tool: '<path d="M14.5 6.5a3.5 3.5 0 0 0 4.6 4.6L21 13l-8 8-3-3 8-8"/><path d="M4 4l5 5M3 9l6-6"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    review: '<path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8Z"/><path d="M14 3v5h5M8.5 13h7M8.5 17h4.5"/>',
    backup: '<rect x="3" y="4" width="18" height="5" rx="1.2"/><path d="M5 9v10.5A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V9M10 13h4"/>',
    settings: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  };
  const icon = (k, cls = 'lic') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${IC[k] || ''}</svg>`;
  window.NLICON = icon;
  document.querySelectorAll('[data-ic]').forEach((el) => { el.innerHTML = icon(el.dataset.ic); });

  // ---------- 設定 ----------
  const SKEY = 'netlab.settings';
  const SET = (window.NLSET = { anim: 1, layer: 'need', font: 'm' });
  try { Object.assign(SET, JSON.parse(localStorage.getItem(SKEY) || '{}')); } catch (e) { /* 既定値 */ }
  const saveSet = () => { try { localStorage.setItem(SKEY, JSON.stringify(SET)); } catch (e) { /* 無視 */ } };
  function applySet() {
    document.documentElement.dataset.font = SET.font;
    const ls = $('#layer');
    if (ls && window.UI && UI.setLayer && !UI.layerTouched) UI.setLayer(SET.layer);
  }
  applySet();

  // ---------- 続きから（v7.8：ホームを廃止し、学習の画面の先頭に出す）----------
  function contCard() {
    const st = NLL.store;
    const sc = (window.NL && NL.SCENARIOS || []).filter((s) => !s.endless && s.goals().length);
    const next = L.findIndex((l, i) => NLL.isOpen(i) && !st.les3[l.id]);
    const today = TH.filter((t) => NLL.thOpen(t) && !NLL.mastered(t.id)).slice(0, 3);
    const last = st.last;
    let cont = '';
    if (last && last.k === 'lesson' && L[last.i]) cont = `<button class="pri" data-h="les:${last.i}">▶ レッスン ${last.i}「${esc(L[last.i].title)}」を続ける</button>`;
    else if (last && last.k === 'prac' && TH.find((t) => t.id === last.id)) cont = `<button class="pri" data-h="prac:${last.id}">▶ 練習「${esc(TH.find((t) => t.id === last.id).t)}」を続ける</button>`;
    else if (last && last.k === 'sim') { const s = sc.concat(NL.SCENARIOS).find((x) => x.id === last.id); if (s) cont = `<button class="pri" data-h="sim:${s.id}">▶ ${esc(s.title.split('：')[0])} を続ける</button>`; }
    if (!cont) cont = '<button class="pri" data-h="les:0">▶ レッスン 0 からはじめる</button>';
    return `<div class="card hcont"><h3>続きから</h3><div class="btns">${cont}${next >= 0 && !(last && last.k === 'lesson' && last.i === next) ? `<button data-h="les:${next}">次のレッスン ${next}：${esc(L[next].title)}</button>` : ''}</div>
      ${today.length ? `<p class="dimt" style="margin:8px 0 4px">まだ習熟していない練習</p><div class="btns">${today.map((t) => `<button data-h="prac:${t.id}">${esc(t.t)}</button>`).join('')}</div>` : ''}</div>`;
  }
  NLL.contCard = contCard;
  $('#learn').addEventListener('click', (e) => {
    const b = e.target.closest('[data-h]');
    if (!b || NLL.mode() !== 'drill') return;
    const [k, v] = b.dataset.h.split(':');
    if (k === 'case') { if (window.NLREV) NLREV.caseDialog(); return; }
    if (k === 'les') NLL.play(+v);
    else if (k === 'prac') NLL.startPractice(v);
    else if (k === 'sim') NLL.goSim(v);
  });

  // ---------- ☰ メニュー ----------
  const menu = $('#menu');
  let view = 'top', clearSure = false;
  function openMenu(v = 'top') { view = v; clearSure = false; renderMenu(); menu.hidden = false; document.body.classList.add('menuopen'); }
  function closeMenu() { menu.hidden = true; document.body.classList.remove('menuopen'); }
  NLL.openMenu = openMenu;
  $('#menuBtn').addEventListener('click', () => (menu.hidden ? openMenu() : closeMenu()));
  function sheet(title, body, back) {
    return `<div class="msheet" role="dialog" aria-label="${esc(title)}"><div class="mhead">${back ? '<button data-mn="top">← 戻る</button>' : ''}<b>${esc(title)}</b><button data-mn="close" aria-label="閉じる">✕</button></div><div class="mbody">${body}</div></div>`;
  }
  // ---------- 実機の仕様（参考）（v7.5・v7.7 で詳細と録画機・周辺機器・SPEC §4.6）----------
  // メーカーの公開資料から数値の仕様だけを自前の表にしたもの。データ（catalog/catalog_data.js）は開いたときに読み込む
  const CAT = { mk: 'all', tab: 'cam', shape: 'all', out: 'all', rt: 'all', pc: 'all', q: '', req: {}, fl: {}, ai: [], unk: false, sort: 'model', dir: 1, open: false, cmp: [], view: 'list', back: null, openKey: null, pick: null, pickSel: [] };
  const SHAPE = { box: ['ボックス', 'camera'], bullet: ['バレット', 'bullet'], dome: ['ドーム', 'dome'], pano: ['全方位・マルチセンサー', 'fisheye'], ptz: ['PTZ', 'ptz'] };
  const RTYPE = { nvr: ['NVR（IP カメラ用）', 'nvr'], dvr: ['DVR（アナログ用）', 'dvr'], hybrid: ['ハイブリッド（両方）', 'dvr'] };
  const PCAT = { poe_switch: ['PoE スイッチ', 'poesw'], injector: ['PoE インジェクタ', 'injector'], encoder: ['エンコーダ', 'encoder'], coax_lan: ['同軸 LAN 変換', 'mc'], media_converter: ['メディアコンバータ', 'mc'], other: ['その他', 'server'] };
  // PoE の Class ごとの受電側（PD）で使える電力の上限（IEEE 802.3af/at/bt。SPEC §4.6）
  const PDW = { 0: 12.95, 1: 3.84, 2: 6.49, 3: 12.95, 4: 25.5, 5: 40, 6: 51, 7: 62, 8: 71.3 };
  const catWait = [];
  function loadCatalog(cb) {
    if (window.NLCATALOG) { if (cb) cb(); return; }
    if (cb) catWait.push(cb);
    if (document.getElementById('catJs')) return;
    const sc = document.createElement('script');
    const v = (/[?&]v=([\d.]+)/.exec((document.querySelector('script[src*="shell.js"]') || {}).src || '') || [])[1] || '';
    sc.id = 'catJs'; sc.src = 'catalog/catalog_data.js' + (v ? '?v=' + v : '');
    sc.onload = () => { if (fpKind === 'catalog') renderCatalog(); catWait.splice(0).forEach((f) => { try { f(); } catch (e) { /* 呼び出し側の失敗は無視 */ } }); };
    sc.onerror = () => { const b = document.querySelector('#catList'); if (b) b.innerHTML = '<p class="note">データを読み込めませんでした。通信状態を確かめて、開き直してください。</p>'; };
    document.head.appendChild(sc);
  }
  const catAll = (tab) => { const C = window.NLCATALOG; if (!C) return []; tab = tab || CAT.tab; return tab === 'rec' ? (C.recorders || []) : tab === 'per' ? (C.peripherals || []) : C.items; };
  const catSet = () => catAll().filter((x) => CAT.mk === 'all' || x.maker === CAT.mk);
  // ---- 要件で絞り込む・並べ替える（v7.9）----
  const nmax = (v) => { if (v === undefined || v === null || v === '') return undefined; const a = String(v).split(/[;\/]/).map(parseFloat).filter((n) => !isNaN(n)); return a.length ? Math.max(...a) : undefined; };
  const nmin = (v) => { if (v === undefined || v === null || v === '') return undefined; const a = String(v).split(/[;\/]/).map(parseFloat).filter((n) => !isNaN(n)); return a.length ? Math.min(...a) : undefined; };
  const dd = (x) => x.d || {};
  const clsOf = (x) => nmax(dd(x).poe_class !== undefined ? dd(x).poe_class : (/Class ([\d\/]+)/.exec(x.poe || '') || [])[1]);
  // op：min＝この値以上、max＝この値以下。get が undefined を返す機種は「値が書かれていない」
  const REQ = {
    cam: [
      { k: 'mp', t: '画素数', u: 'MP 以上', op: 'min', get: (x) => nmax(x.mp) },
      { k: 'fps', t: '最大フレームレート', u: 'fps 以上', op: 'min', get: (x) => nmax(dd(x).max_fps) },
      { k: 'zoom', t: '光学ズーム', u: '倍以上', op: 'min', get: (x) => nmax(x.zoom != null ? x.zoom : dd(x).zoom_x) },
      { k: 'ir', t: '赤外線の距離', u: 'm 以上', op: 'min', get: (x) => nmax(dd(x).ir_m) },
      { k: 'wdr', t: 'WDR', u: 'dB 以上', op: 'min', get: (x) => nmax(dd(x).wdr_db) },
      { k: 'tmin', t: '動作温度の下限', u: '℃ 以下', op: 'max', get: (x) => nmin(dd(x).temp_min_c) },
      { k: 'tmax', t: '動作温度の上限', u: '℃ 以上', op: 'min', get: (x) => nmax(dd(x).temp_max_c) },
      { k: 'pw', t: '最大消費電力', u: 'W 以下', op: 'max', get: (x) => nmax(dd(x).power_w_max) },
      { k: 'cls', t: 'PoE Class', u: '以下', op: 'max', get: clsOf },
    ],
    rec: [
      { k: 'ch', t: 'つなげる台数', u: 'ch 以上', op: 'min', get: (x) => nmax(dd(x).max_ch) },
      { k: 'bw', t: '受信帯域', u: 'Mbps 以上', op: 'min', get: (x) => nmax(dd(x).max_throughput_mbps) },
      { k: 'bays', t: 'HDD を入れる台数', u: '台以上', op: 'min', get: (x) => nmax(dd(x).hdd_bays) },
      { k: 'poe', t: 'PoE ポート', u: 'ポート以上', op: 'min', get: (x) => nmax(dd(x).poe_ports) },
      { k: 'pw', t: '消費電力', u: 'W 以下', op: 'max', get: (x) => nmax(dd(x).power_w_max) },
    ],
    per: [
      { k: 'poe', t: 'PoE ポート', u: 'ポート以上', op: 'min', get: (x) => nmax(dd(x).poe_ports) },
      { k: 'budget', t: 'PoE で給電できる合計', u: 'W 以上', op: 'min', get: (x) => nmax(dd(x).poe_budget_w) },
      { k: 'sfp', t: 'SFP（光の差し込み口）', u: '個以上', op: 'min', get: (x) => nmax(dd(x).sfp_ports) },
      { k: 'dist', t: '伝送距離', u: 'm 以上', op: 'min', get: (x) => nmax(dd(x).max_distance_m) },
    ],
  };
  // はい／いいえの要件（チェックした要件を満たす機種だけ）
  const FLAG = {
    cam: [['outdoor', '屋外対応', (x) => x.outdoor], ['ir', '赤外線照明', (x) => x.ir], ['vandal', '耐衝撃', (x) => x.vandal], ['ik10', 'IK10', (x) => (x.d ? dd(x).ik_rating === 'IK10' : undefined)], ['audio', '音声', (x) => (x.d ? dd(x).audio === 'TRUE' : undefined)], ['sd', 'microSD', (x) => (x.d ? !!dd(x).sd_max_gb : undefined)], ['onvif', 'ONVIF（記載あり）', (x) => (x.d ? !!dd(x).onvif : undefined)]],
    rec: [['raid5', 'RAID 5', (x) => (x.d ? /RAID 5/.test(dd(x).raid || '') : undefined)], ['raid6', 'RAID 6', (x) => (x.d ? /RAID 6/.test(dd(x).raid || '') : undefined)], ['raid1', 'RAID 1', (x) => (x.d ? /RAID 1(?!0)/.test(dd(x).raid || '') : undefined)]],
    per: [['bt', 'IEEE 802.3bt', (x) => /802\.3bt/.test(dd(x).poe_standard || '')], ['at', 'IEEE 802.3at', (x) => /802\.3at/.test(dd(x).poe_standard || '')]],
  };
  const AIW = ['人', '車両', '顔', 'ナンバー', '侵入', 'ライン通過', 'うろつき', '混雑', '置き去り', '持ち去り', '転倒'];
  const SORT = {
    cam: [['model', '型番'], ['mp', '画素数'], ['fps', 'フレームレート'], ['zoom', '光学ズーム'], ['ir', '赤外線の距離'], ['tmin', '動作温度の下限'], ['pw', '消費電力']],
    rec: [['model', '型番'], ['ch', 'つなげる台数'], ['bw', '受信帯域'], ['bays', 'HDD の台数'], ['poe', 'PoE ポート']],
    per: [['model', '型番'], ['budget', 'PoE 給電の合計'], ['poe', 'PoE ポート'], ['dist', '伝送距離']],
  };
  const reqDef = (k) => REQ[CAT.tab].find((r) => r.k === k);
  function condCount() {
    return Object.keys(CAT.req).length + Object.keys(CAT.fl).length + CAT.ai.length + (CAT.q.trim() ? 1 : 0)
      + (CAT.tab === 'cam' ? (CAT.shape !== 'all') + (CAT.out !== 'all') : CAT.tab === 'rec' ? +(CAT.rt !== 'all') : +(CAT.pc !== 'all'));
  }
  const catItems = () => {
    const q = CAT.q.trim().toLowerCase();
    const ok = (v, pass) => (v === undefined ? CAT.unk : pass(v));
    let L = catSet().filter((x) => (!q || x.model.toLowerCase().includes(q)) && (
      CAT.tab === 'rec' ? (CAT.rt === 'all' || dd(x).rec_type === CAT.rt)
        : CAT.tab === 'per' ? (CAT.pc === 'all' || dd(x).category === CAT.pc)
          : (CAT.shape === 'all' || x.shape === CAT.shape) && (CAT.out === 'all' || (CAT.out === 'out') === x.outdoor)));
    Object.entries(CAT.req).forEach(([k, v]) => { const r = reqDef(k); if (!r) return; L = L.filter((x) => ok(r.get(x), (n) => (r.op === 'min' ? n >= v : n <= v))); });
    Object.keys(CAT.fl).forEach((k) => { const f = FLAG[CAT.tab].find((z) => z[0] === k); if (!f) return; L = L.filter((x) => ok(f[2](x), (b) => b)); });
    if (CAT.tab === 'cam' && CAT.ai.length) L = L.filter((x) => ok(x.d ? (dd(x).ai || '') : undefined, (s) => CAT.ai.every((w) => s.split(';').includes(w))));
    if (CAT.sort !== 'model') { const r = reqDef(CAT.sort); if (r) L = L.slice().sort((a, b) => { const va = r.get(a), vb = r.get(b); if (va === undefined && vb === undefined) return 0; if (va === undefined) return 1; if (vb === undefined) return -1; return (va - vb) * CAT.dir; }); }
    else L = L.slice().sort((a, b) => a.model.localeCompare(b.model, 'ja') * CAT.dir);
    return L;
  };
  // ---- 詳細の値の書き方 ----
  const sp = (v) => String(v).split(';');
  const num = (v, u) => (v === undefined ? '' : sp(v).join('／') + (u || ''));
  const rng = (v, u) => { if (v === undefined) return ''; const s = String(v); if (s.includes(';')) return sp(s).join('／') + u + ' から選択'; if (/^[\d.]+-[\d.]+$/.test(s)) return s.replace('-', '〜') + u; return s + u; };
  const dims = (v) => (v === undefined ? '' : String(v).replace(/x/g, ' × ') + ' mm');
  const wt = (v) => (v === undefined ? '' : +v >= 1000 ? `${+(v / 1000).toFixed(2)} kg` : `${v} g`);
  const yn = (v) => (v === undefined ? '' : v === 'TRUE' ? 'あり' : v === 'FALSE' ? 'なし' : v);
  const lan = (v) => (v === undefined ? '' : sp(v).map((x) => x.replace(/^(\d+)M$/, '$1 Mbps').replace(/^(\d+)G$/, '$1 Gbps')).join('／'));
  function poeTxt(d) {
    const std = d.poe_standard ? sp(d.poe_standard).map((x) => 'IEEE ' + x).join('・') : '';
    const cls = d.poe_class ? sp(d.poe_class).map((c) => `Class ${c}` + (PDW[c] !== undefined ? `（受電側 最大 ${PDW[c]}W）` : '')).join('・') : '';
    return [std, cls].filter(Boolean).join(' ');
  }
  function camRows(x) {
    const d = x.d, n = +d.sensors || 1;
    const res = d.max_resolution ? d.max_resolution.replace('x', ' × ') + `（${n > 1 ? n + ' 眼 × ' : ''}${d.mp}MP）` : '';
    const lux = d.min_lux_color ? `${d.min_lux_color} lx` + (d.min_lux_cond ? `（${sp(d.min_lux_cond).join('・')}）` : '') : '';
    const fl = d.focal_mm ? rng(d.focal_mm, 'mm') + (/^[\d.]+$/.test(d.focal_mm) ? '（固定）' : /-/.test(d.focal_mm) ? '（可変）' : '') : '';
    return [
      ['映像とレンズ', [['解像度', res, 'max_resolution'], ['最大フレームレート', num(d.max_fps, ' fps'), 'max_fps'], ['圧縮方式', num(d.codec).replace(/／/g, '・'), 'codec'], ['センサーの大きさ', d.sensor ? d.sensor + ' 型' : '', 'sensor'], ['焦点距離', fl, 'focal_mm'], ['水平画角', rng(d.hfov_deg, '°'), 'hfov_deg'], ['光学ズーム', num(d.zoom_x, ' 倍'), 'zoom_x']]],
      ['夜間と逆光', [['赤外線照明', d.ir === 'TRUE' ? (d.ir_m ? `あり（最大 ${d.ir_m}m）` : 'あり') : yn(d.ir), 'ir'], ['最低照度（カラー）', lux, 'min_lux_color'], ['WDR（逆光補正）', num(d.wdr_db, ' dB'), 'wdr_db']]],
      ['電源と接続', [['PoE', poeTxt(d), 'poe_standard'], ['最大消費電力', num(d.power_w_max, ' W'), 'power_w_max'], ['LAN', lan(d.lan), 'lan']]],
      ['設置・入出力・その他', [['防塵・防水', d.ip_rating || '', 'ip_rating'], ['耐衝撃', d.ik_rating || '', 'ik_rating'], ['動作温度', d.temp_min_c !== undefined ? `${d.temp_min_c}〜${d.temp_max_c}℃` : '', 'temp_min_c'], ['寸法', dims(d.size_mm), 'size_mm'], ['重量', wt(d.weight_g), 'weight_g'], ['音声', yn(d.audio), 'audio'], ['アラーム入力／出力', d.alarm_in !== undefined || d.alarm_out !== undefined ? `${d.alarm_in || '-'}／${d.alarm_out || '-'}` : '', 'alarm_in'], ['microSD', d.sd_max_gb ? `最大 ${d.sd_max_gb}GB` : '', 'sd_max_gb'], ['ONVIF', d.onvif ? 'Profile ' + sp(d.onvif).join('/') : '', 'onvif'], ['プロトコル', num(d.protocols).replace(/／/g, '・'), 'protocols'], ['セキュリティ', num(d.security).replace(/／/g, '・'), 'security'], ['AI 検知', num(d.ai).replace(/／/g, '・'), 'ai']]],
    ];
  }
  function recRows(x) {
    const d = x.d;
    return [
      ['録画', [['種類', RTYPE[d.rec_type] ? RTYPE[d.rec_type][0] : '', 'rec_type'], ['つなげる台数', num(d.max_ch, ' ch'), 'max_ch'], ['受信帯域', num(d.max_throughput_mbps, ' Mbps'), 'max_throughput_mbps'], ['圧縮方式', num(d.codec).replace(/／/g, '・'), 'codec'], ['最大の録画解像度', (d.max_rec_resolution || '').replace('x', ' × '), 'max_rec_resolution']]],
      ['保存', [['HDD を入れる台数', num(d.hdd_bays, ' 台'), 'hdd_bays'], ['1 台あたりの容量', num(d.hdd_max_tb_per_bay, ' TB'), 'hdd_max_tb_per_bay'], ['RAID', num(d.raid).replace(/RAID /g, '').replace(/／/g, '・'), 'raid']]],
      ['電源と接続', [['PoE ポート', d.poe_ports && d.poe_ports !== '0' ? d.poe_ports + ' ポート' : d.poe_ports === '0' ? 'なし' : '', 'poe_ports'], ['PoE の規格', d.poe_standard ? sp(d.poe_standard).map((v) => 'IEEE ' + v).join('・') : '', 'poe_standard'], ['PoE で給電できる合計', num(d.poe_budget_w, ' W'), 'poe_budget_w'], ['LAN ポート', num(d.lan_ports, ' 個'), 'lan_ports'], ['消費電力', num(d.power_w_max, ' W'), 'power_w_max']]],
      ['設置・互換', [['寸法', dims(d.size_mm), 'size_mm'], ['重量', wt(d.weight_g), 'weight_g'], ['ONVIF', d.onvif ? 'Profile ' + sp(d.onvif).join('/') : '', 'onvif'], ['プロトコル', num(d.protocols).replace(/／/g, '・'), 'protocols'], ['セキュリティ', num(d.security).replace(/／/g, '・'), 'security']]],
    ];
  }
  function perRows(x) {
    const d = x.d;
    return [
      ['ポートと給電', [['種類', PCAT[d.category] ? PCAT[d.category][0] : '', 'category'], ['ポート', d.ports ? sp(d.ports).map((p) => p.replace(':', ' ×')).join('・') : '', 'ports'], ['PoE ポート', d.poe_ports && d.poe_ports !== '0' ? d.poe_ports + ' ポート' : d.poe_ports === '0' ? 'なし' : '', 'poe_ports'], ['PoE の規格', d.poe_standard ? sp(d.poe_standard).map((v) => 'IEEE ' + v).join('・') : '', 'poe_standard'], ['PoE で給電できる合計', num(d.poe_budget_w, ' W'), 'poe_budget_w'], ['SFP（光の差し込み口）', d.sfp_ports && d.sfp_ports !== '0' ? d.sfp_ports + ' 個' : d.sfp_ports === '0' ? 'なし' : '', 'sfp_ports'], ['伝送距離', num(d.max_distance_m, ' m'), 'max_distance_m'], ['設定を変えられるスイッチ', yn(d.managed), 'managed']]],
      ['設置', [['消費電力', num(d.power_w_max, ' W'), 'power_w_max'], ['動作温度', d.temp_min_c !== undefined ? `${d.temp_min_c}〜${d.temp_max_c}℃` : '', 'temp_min_c'], ['寸法', dims(d.size_mm), 'size_mm'], ['重量', wt(d.weight_g), 'weight_g']]],
    ];
  }
  function catDetail(x, open) {
    const C = window.NLCATALOG, so = C.sources[x.src] || {};
    const pdf = /\.pdf($|\?)/i.test(x.url || '');
    const srcH = `<h5>出典</h5><p class="catsrc">${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${pdf ? '📄 カタログ（PDF）を開く' : '🔗 公式サイトの製品ページ'}</a><br>` : ''}${esc(so.t || '')}（確認日 ${esc(x.checked || so.checked || '')}）</p>`;
    const op = open ? ' open' : '';
    if (!x.d) return `<details class="catd"${op}><summary>詳細・出典</summary><p class="dimt">このメーカーは一覧の項目だけを載せています。詳しい仕様は公式サイトで確かめてください。</p>${srcH}</details>`;
    const vf = new Set(x.vf || []);
    const groups = CAT.tab === 'rec' ? recRows(x) : CAT.tab === 'per' ? perRows(x) : camRows(x);
    const warn = (k) => (vf.has(k) || (k === 'temp_min_c' && vf.has('temp_max_c')) || (k === 'alarm_in' && vf.has('alarm_out')) ? ' <span class="catw">⚠ 要確認</span>' : '');
    return `<details class="catd"${op}><summary>詳細・出典</summary>${groups.map(([g, rs]) => `<h5>${esc(g)}</h5><dl>${rs.map(([k, v, key]) => `<dt>${esc(k)}</dt><dd>${v ? esc(v) : '-'}${warn(key)}</dd>`).join('')}</dl>`).join('')}
      ${srcH}${x.nt ? `<details class="catnt"><summary>メモ</summary><p>${esc(x.nt).replace(/;/g, '<br>')}</p></details>` : ''}</details>`;
  }
  const ckey = (x, tab) => `${tab || CAT.tab}|${x.maker}|${x.model}`;
  function catalogList() {
    if (!window.NLCATALOG) return '<p class="note">読み込み中…</p>';
    const L = catItems();
    const sumEl = document.querySelector('#catSum'); if (sumEl) sumEl.textContent = condCount() ? `（条件 ${condCount()}）` : '';
    if (!L.length) return '<p class="note">条件に合う機種がありません。条件をゆるめるか、「値が書かれていない機種も表示する」を試してください。</p>';
    return `<p class="dimt">${L.length} 機種（機種名を押すとウェブで検索）</p>` + L.map((x) => {
      let ic, chips;
      if (CAT.tab === 'rec') {
        const d = x.d, t = RTYPE[d.rec_type] || ['', 'nvr']; ic = t[1];
        chips = [t[0], d.max_ch ? d.max_ch + ' ch' : '', d.max_throughput_mbps ? `受信 ${d.max_throughput_mbps} Mbps` : '', d.hdd_bays ? `HDD ${d.hdd_bays} 台` : '', +d.poe_ports ? `PoE ${d.poe_ports} ポート` : ''];
      } else if (CAT.tab === 'per') {
        const d = x.d, t = PCAT[d.category] || ['', 'server']; ic = t[1];
        chips = [t[0], d.ports ? sp(d.ports).map((p) => p.replace(':', '×')).join(' ') : '', d.poe_budget_w ? `給電 合計 ${d.poe_budget_w}W` : ''];
      } else {
        const sh = SHAPE[x.shape]; ic = sh[1];
        chips = [sh[0], `${x.mp} MP`, x.poe ? `PoE ${x.poe}` : 'PoE：公式で確認', x.outdoor ? '屋外対応' : '屋内用', x.ir ? '赤外線照明' : '', x.vandal ? '耐衝撃' : '', x.zoom ? `光学 ${x.zoom} 倍` : '', x.tier];
      }
      // 並べ替えに使った値も出す
      const r = CAT.sort !== 'model' && reqDef(CAT.sort); const sv = r ? r.get(x) : undefined;
      const q = encodeURIComponent((x.model.startsWith(x.maker) ? '' : x.maker + ' ') + x.model + ' 仕様');
      const k = ckey(x);
      return `<div class="catrow">${CAT.pick && CAT.tab === 'cam' ? `<label class="catck catpk" title="ツールに入れるカメラとして選ぶ"><input type="checkbox" data-pick="${esc(k)}" ${CAT.pickSel.includes(k) ? 'checked' : ''}>選ぶ</label>` : ''}<div class="catic">${window.NLART ? NLART.icon(ic, 40) : ''}</div><div class="catb"><a class="catname" href="https://www.google.com/search?q=${q}" target="_blank" rel="noopener" title="ウェブで検索">${esc(x.model)} <span>🔍</span></a> <small class="dimt">${esc(x.maker)}</small>${r ? ` <small class="catsv">${esc(r.t)}：${sv === undefined ? '-' : sv}</small>` : ''}<div class="catchips">${chips.filter(Boolean).map((c) => `<span>${esc(c)}</span>`).join('')}</div>${catDetail(x, CAT.openKey === k)}</div><label class="catck" title="比較に入れる"><input type="checkbox" data-cmp="${esc(k)}" ${CAT.cmp.includes(k) ? 'checked' : ''}>比較</label></div>`;
    }).join('');
  }
  // 絞り込み・並べ替え（一階層奥のドロップダウン）
  function catPanel() {
    const btn = (k, v, t) => `<button data-mn="cat:${k}:${v}" class="${CAT[k] === v ? 'on' : ''}">${esc(t)}</button>`;
    const quick = CAT.tab === 'rec' ? `<div class="btns catf">${btn('rt', 'all', 'すべての種類')}${Object.entries(RTYPE).filter(([k]) => catSet().some((x) => x.d.rec_type === k)).map(([k, v]) => btn('rt', k, v[0])).join('')}</div>`
      : CAT.tab === 'per' ? `<div class="btns catf">${btn('pc', 'all', 'すべての種類')}${Object.entries(PCAT).filter(([k]) => catSet().some((x) => x.d.category === k)).map(([k, v]) => btn('pc', k, v[0])).join('')}</div>`
        : `<div class="btns catf">${btn('shape', 'all', 'すべての形')}${Object.entries(SHAPE).map(([k, v]) => btn('shape', k, v[0])).join('')}</div><div class="btns catf">${btn('out', 'all', '屋内・屋外')}${btn('out', 'out', '屋外対応')}${btn('out', 'in', '屋内用')}</div>`;
    const reqs = REQ[CAT.tab].map((r) => `<label class="catrq"><span>${esc(r.t)}</span><input type="number" step="any" inputmode="decimal" data-rq="${r.k}" value="${CAT.req[r.k] != null ? CAT.req[r.k] : ''}" placeholder="指定なし"><small>${esc(r.u)}</small></label>`).join('');
    const flags = FLAG[CAT.tab].map(([k, t]) => `<label class="chk"><input type="checkbox" data-fl="${k}" ${CAT.fl[k] ? 'checked' : ''}> ${esc(t)}</label>`).join('');
    const ai = CAT.tab === 'cam' ? `<p class="dimt catsub">AI 検知（選んだものすべてに対応）</p><div class="catai">${AIW.map((w) => `<button data-ai="${w}" class="${CAT.ai.includes(w) ? 'on' : ''}">${w}</button>`).join('')}</div>` : '';
    return `<details class="catpanel" id="catPanel" ${CAT.open ? 'open' : ''}><summary>🔧 絞り込み・並べ替え<span id="catSum">${condCount() ? `（条件 ${condCount()}）` : ''}</span></summary>
      <input id="catQ" class="catq" placeholder="型番で絞り込む（例：M3215）" value="${esc(CAT.q)}" autocomplete="off">
      ${quick}
      <p class="dimt catsub">要件を満たす機器だけ表示（空欄は指定なし）</p><div class="catreq">${reqs}</div>
      <div class="catfl">${flags}</div>${ai}
      <label class="chk"><input type="checkbox" data-unk="1" ${CAT.unk ? 'checked' : ''}> 値が書かれていない機種も表示する</label>
      <p class="dimt catsub">並べ替え</p><div class="row"><select data-sort="1">${SORT[CAT.tab].map(([k, t]) => `<option value="${k}" ${CAT.sort === k ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select><button data-dir="1">${CAT.dir > 0 ? '小さい順 ↑' : '大きい順 ↓'}</button></div>
      <div class="btns"><button data-mn="cat:reset:1">条件をすべて外す</button></div></details>`;
  }
  function catalogBody() {
    loadCatalog();
    const C = window.NLCATALOG;
    const makers = C ? [...new Set([].concat(C.items, C.recorders || [], C.peripherals || []).map((x) => x.maker))] : [];
    const kinds = [['cam', '📷 カメラ'], ['rec', '💽 録画機'], ['per', '🔌 周辺機器']].filter(([k]) => catAll(k).some((x) => CAT.mk === 'all' || x.maker === CAT.mk));
    if (C && !kinds.some(([k]) => k === CAT.tab)) CAT.tab = kinds.length ? kinds[0][0] : 'cam';
    const tb = (k, v, t, on) => `<button data-mn="cat:${k}:${v}" class="${on ? 'on' : ''}" role="tab" aria-selected="${on}" ${CAT.pick && k === 'tab' && v !== 'cam' ? 'disabled title="カメラを選んでいるあいだは開けません"' : ''}>${esc(t)}</button>`;
    return `${CAT.pick ? '<p class="note pkn">🎯 ツールに入れるカメラを選んでいます。左端の「選ぶ」にチェックを入れて、下の「決定」を押してください（複数選ぶと、その数だけグループを作ります）。「比較」で比べることもできます。</p>' : ''}<p class="note">メーカーの公開資料から、主な仕様（数値）だけをまとめた参考の表です。特殊な用途の機種は載せていません。値は確認日の時点のもので、最新の情報は各社の公式サイトで確かめてください。機器の絵は種類の大まかな分類です。「-」は資料に書かれていない項目、「⚠ 要確認」は資料から確かめきれなかった項目です。</p>
      <div class="cattabs mk" role="tablist">${tb('mk', 'all', 'すべての会社', CAT.mk === 'all')}${makers.map((m) => tb('mk', m, m, CAT.mk === m)).join('')}</div>
      <div class="cattabs kd" role="tablist">${kinds.map(([k, t]) => tb('tab', k, t, CAT.tab === k)).join('')}</div>
      ${C ? catPanel() : ''}
      <div id="catList">${catalogList()}</div>
      ${C ? `<h4>出典</h4><ul class="howl">${C.sources.map((s) => `<li>${esc(s.maker)}：<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.t)}</a>（確認日 ${esc(s.checked)}）</li>`).join('')}</ul><ul class="howl">${C.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
      <p class="note">PoE の「受電側 最大」は、IEEE 802.3 が Class ごとに決めている、受電する機器が使える電力の上限です。AXIS は Axis AB の商標です。各社の製品名は各社の商標または登録商標です。この表は各社の公式資料ではありません。</p>` : ''}`;
  }
  // ---- 比較（v7.10）：チェックした機種を横に並べる ----
  function findKey(k) { const [tab, mk, md] = k.split('|'); const x = catAll(tab).find((y) => y.maker === mk && y.model === md); return x ? { x, tab } : null; }
  function cmpRows(x, tab) {
    const y = Object.assign({}, x, { d: x.d || {} });
    const base = tab === 'cam' ? [['一覧の項目', [['形', (SHAPE[x.shape] || [''])[0]], ['画素数', x.mp ? x.mp + ' MP' : ''], ['PoE', x.poe || ''], ['屋外対応', x.outdoor ? 'あり' : 'なし'], ['赤外線照明', x.ir ? 'あり' : 'なし'], ['耐衝撃', x.vandal ? 'あり' : 'なし'], ['光学ズーム', x.zoom ? x.zoom + ' 倍' : ''], ['シリーズ', x.tier || '']]]] : [];
    const det = tab === 'rec' ? recRows(y) : tab === 'per' ? perRows(y) : camRows(y);
    return base.concat(det.map(([g, rs]) => [g, rs.map(([t, v]) => [t, v])]));
  }
  function compareView() {
    const C = window.NLCATALOG; if (!C) return '<p class="note">読み込み中…</p>';
    const sel = CAT.cmp.map(findKey).filter(Boolean);
    if (!sel.length) return '<p class="note">比較する機種がありません。一覧の右端の「比較」にチェックを入れてください。</p>';
    const tabs = ['cam', 'rec', 'per'].filter((t) => sel.some((z) => z.tab === t));
    const TN = { cam: '📷 カメラ', rec: '💽 録画機', per: '🔌 周辺機器' };
    const savedTab = CAT.tab;
    const out = tabs.map((t) => {
      CAT.tab = t; // 詳細の行の作り方を種類に合わせる
      const xs = sel.filter((z) => z.tab === t).map((z) => z.x);
      const rows = xs.map((x) => cmpRows(x, t));
      const body = rows[0].map(([g, rs], gi) => `<tr class="grp"><td colspan="${xs.length + 1}">${esc(g)}</td></tr>` + rs.map(([lab], ri) => {
        const vals = rows.map((r) => (r[gi] && r[gi][1][ri] ? r[gi][1][ri][1] : '') || '-');
        const diff = new Set(vals).size > 1;
        return `<tr class="${diff ? 'diff' : ''}"><td>${esc(lab)}</td>${vals.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`;
      }).join('')).join('');
      return `<h3>${TN[t]}（${xs.length}）</h3><div class="cmpwrap"><table class="cmptbl"><thead><tr><th>項目</th>${xs.map((x) => `<th>${esc(x.maker)}<br><b>${esc(x.model)}</b><button data-cmpx="${esc(ckey(x, t))}" title="比較から外す">✕</button>${CAT.pick && t === 'cam' ? `<label class="cmppk"><input type="checkbox" data-pick="${esc(ckey(x, t))}" ${CAT.pickSel.includes(ckey(x, t)) ? 'checked' : ''}> 選ぶ</label>` : ''}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
    }).join('');
    CAT.tab = savedTab;
    return `<div class="btns"><button data-mn="cat:view:list">← 一覧へ戻る</button><button data-mn="cat:cmpclear:1">選択をすべて外す</button></div>
      <p class="dimt">黄色の行は、機種によって値が違う項目です。「-」は資料に書かれていない項目です。表は横にスクロールできます。</p>${out}`;
  }
  function renderCatalog(el) {
    el = el || fpBody;
    const C = window.NLCATALOG;
    el.innerHTML = `<div class="lwrap catwrap">${CAT.view === 'cmp' && C ? compareView() : catalogBody()}</div>${CAT.pick ? `<button class="tcalc" data-pickok="1" ${CAT.pickSel.length ? '' : 'disabled'}>決定（${CAT.pickSel.length}）</button>` : ''}`;
    fpTitleSet(CAT.view === 'cmp' ? 'カタログ：比較' : 'カタログ（参考）');
    updCmpBtn();
  }
  function updCmpBtn() {
    if (fpKind !== 'catalog') return;
    const n = CAT.cmp.length;
    fpAct.innerHTML = `${CAT.back === 'tool' ? `<button data-fpback="tool">${CAT.pick ? '← やめてツールへ' : '← ツール'}</button>` : ''}${CAT.view === 'cmp' ? '' : `<button class="cmpb" data-mn="cat:view:cmp" ${n >= 2 ? '' : 'disabled'} title="チェックした機種を並べて比べる（2 つ以上）">比較（${n}）</button>`}`;
  }
  NLL.renderCatalog = renderCatalog;
  NLL.loadCatalog = loadCatalog;
  NLL.catalogOpen = (o) => { Object.assign(CAT, o || {}); openFloat('catalog'); };
  // ツールのカメラのグループから「カタログから選択」（v7.11）：カメラだけ、「選ぶ」のチェックと「決定」
  NLL.catalogPick = (gi) => { Object.assign(CAT, { pick: { g: gi }, pickSel: [], tab: 'cam', view: 'list', back: 'tool', openKey: null }); openFloat('catalog'); fpBody.scrollTop = 0; };
  const updPick = () => { const b = fpBody.querySelector('[data-pickok]'); if (b) { b.textContent = `決定（${CAT.pickSel.length}）`; b.disabled = !CAT.pickSel.length; } fpBody.querySelectorAll('[data-pick]').forEach((el) => { el.checked = CAT.pickSel.includes(el.dataset.pick); }); };
  const relist = () => { const box = document.querySelector('#catList'); if (box) box.innerHTML = catalogList(); };

  // ---------- 重ねて開く画面（カタログ・ツール）（v7.10）----------
  const fpanel = $('#fpanel'), fpBody = $('#fpBody'), fpAct = $('#fpAct'), fpTop = $('#fpTop');
  let fpKind = null;
  const fpTitleSet = (t) => { $('#fpTitle').textContent = t; };
  function hlDock() {
    document.querySelectorAll('#dock [data-fp]').forEach((b) => b.classList.toggle('on', b.dataset.fp === fpKind));
    document.querySelectorAll('#dock [data-m]').forEach((b) => b.classList.toggle('on', !fpKind && (b.dataset.m === NLL.mode() || (['report', 'practice'].includes(NLL.mode()) && b.dataset.m === 'drill'))));
  }
  function openFloat(kind, o) {
    const same = fpKind === kind;
    fpKind = kind; fpanel.hidden = false; document.body.classList.add('fpopen');
    fpBody.onclick = null; fpBody.oninput = null; fpAct.innerHTML = '';
    if (kind === 'catalog') { loadCatalog(); renderCatalog(); }
    else if (kind === 'tool' && window.NLTOOL) { fpTitleSet('ツール：録画容量（HDD）の計算'); NLTOOL.render(fpBody, Object.assign({ inFloat: true }, o || {})); }
    if (!same) fpBody.scrollTop = 0;
    fpTop.hidden = fpBody.scrollTop < 400;
    hlDock();
  }
  function closeFloat() { if (!fpKind) return; CAT.pick = null; CAT.pickSel = []; fpKind = null; fpanel.hidden = true; document.body.classList.remove('fpopen'); fpBody.innerHTML = ''; fpBody.onclick = null; fpBody.oninput = null; hlDock(); }
  NLL.openFloat = openFloat; NLL.closeFloat = closeFloat; NLL.floatKind = () => fpKind; NLL.hlDock = hlDock;
  $('#fpClose').addEventListener('click', closeFloat);
  fpTop.addEventListener('click', () => { fpBody.scrollTo({ top: 0, behavior: 'smooth' }); });
  fpBody.addEventListener('scroll', () => { fpTop.hidden = fpBody.scrollTop < 400; }, { passive: true });
  document.querySelectorAll('#dock [data-fp]').forEach((b) => b.addEventListener('click', () => { if (fpKind === b.dataset.fp) closeFloat(); else { if (b.dataset.fp === 'catalog') { CAT.back = null; CAT.pick = null; CAT.pickSel = []; } openFloat(b.dataset.fp); } }));
  fpAct.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.fpback === 'tool') { CAT.back = null; CAT.pick = null; CAT.pickSel = []; openFloat('tool'); return; }
    if (b.dataset.mn === 'cat:view:cmp') { CAT.view = 'cmp'; renderCatalog(); fpBody.scrollTop = 0; }
  });
  NLL.openTool = (pre) => openFloat('tool', { prefill: pre || null });

  fpBody.addEventListener('click', (e) => {
    if (fpKind !== 'catalog') return;
    if (e.target.closest('[data-pickok]')) {
      const items = CAT.pickSel.map(findKey).filter((z) => z && z.tab === 'cam').map((z) => z.x);
      const g = CAT.pick ? CAT.pick.g : 0;
      Object.assign(CAT, { pick: null, pickSel: [], back: null });
      if (window.NLTOOL && items.length) NLTOOL.applyPick(g, items);
      openFloat('tool'); return;
    }
    const b = e.target.closest('[data-mn^="cat:"]');
    if (b) {
      if (CAT.pick && b.dataset.mn.startsWith('cat:tab:') && b.dataset.mn !== 'cat:tab:cam') return;
      const [, k, v] = b.dataset.mn.split(':');
      if (k === 'reset') Object.assign(CAT, { shape: 'all', out: 'all', rt: 'all', pc: 'all', q: '', req: {}, fl: {}, ai: [], unk: false, sort: 'model', dir: 1 });
      else if (k === 'tab' || k === 'mk') { CAT[k] = v; Object.assign(CAT, { req: {}, fl: {}, ai: [], sort: 'model', dir: 1, rt: 'all', pc: 'all', openKey: null }); } // 種類が変わると要件の項目も変わる
      else if (k === 'cmpclear') { CAT.cmp = []; CAT.view = 'list'; }
      else CAT[k] = v;
      renderCatalog(); return;
    }
    const x = e.target.closest('[data-cmpx]');
    if (x) { CAT.cmp = CAT.cmp.filter((z) => z !== x.dataset.cmpx); if (CAT.cmp.length < 1) CAT.view = 'list'; renderCatalog(); return; }
    const a = e.target.closest('[data-ai]');
    if (a) { const w = a.dataset.ai; CAT.ai = CAT.ai.includes(w) ? CAT.ai.filter((z) => z !== w) : CAT.ai.concat(w); a.classList.toggle('on'); relist(); return; }
    if (e.target.closest('[data-dir]')) { CAT.dir = -CAT.dir; e.target.closest('[data-dir]').textContent = CAT.dir > 0 ? '小さい順 ↑' : '大きい順 ↓'; relist(); }
  });
  const onCatInput = (e) => {
    if (fpKind !== 'catalog') return;
    const t = e.target;
    if (t.dataset.pick) { const k = t.dataset.pick; CAT.pickSel = t.checked ? [...new Set(CAT.pickSel.concat(k))] : CAT.pickSel.filter((z) => z !== k); updPick(); return; }
    if (t.dataset.cmp) { const k = t.dataset.cmp; CAT.cmp = t.checked ? [...new Set(CAT.cmp.concat(k))] : CAT.cmp.filter((z) => z !== k); updCmpBtn(); return; }
    if (t.id === 'catQ') CAT.q = t.value;
    else if (t.dataset.rq) { const v = parseFloat(t.value); if (t.value.trim() === '' || isNaN(v)) delete CAT.req[t.dataset.rq]; else CAT.req[t.dataset.rq] = v; }
    else if (t.dataset.fl) { if (t.checked) CAT.fl[t.dataset.fl] = 1; else delete CAT.fl[t.dataset.fl]; }
    else if (t.dataset.unk) CAT.unk = t.checked;
    else if (t.dataset.sort) CAT.sort = t.value;
    else return;
    relist();
  };
  fpBody.addEventListener('input', (e) => { if (e.target.type !== 'checkbox') onCatInput(e); });
  fpBody.addEventListener('change', (e) => { if (e.target.type === 'checkbox' || e.target.tagName === 'SELECT') onCatInput(e); });
  fpBody.addEventListener('toggle', (e) => { if (fpKind === 'catalog' && e.target.id === 'catPanel') CAT.open = e.target.open; }, true);
  function renderMenu() {
    const nrev = window.NLREV ? NLREV.count() : 0;
    if (view === 'top') {
      menu.innerHTML = sheet('メニュー', `
        <h4 class="mh">${icon('review')}教材レビュー（${nrev} 件）</h4>
        <div class="mlist"><button data-mn="rv:send" ${nrev ? '' : 'disabled'}>📤 レビューを送る（GitHub）</button><button data-mn="rv:open">レポートを見る</button><button data-mn="rv:copy" ${nrev ? '' : 'disabled'}>Markdown をコピー</button><button data-mn="rv:md" ${nrev ? '' : 'disabled'}>Markdown を保存</button><button data-mn="rv:json" ${nrev ? '' : 'disabled'}>JSON を保存</button></div>
        <h4 class="mh">📚 事例</h4>
        <div class="mlist"><button data-mn="case">📚 事例を追加（実際にあった現場の事例を送る）</button></div>
        <h4 class="mh">${icon('backup')}学習記録</h4>
        <div class="mlist"><button data-mn="bk:save">バックアップを保存</button><button data-mn="bk:load">バックアップから復元</button><button data-mn="bk:reset" class="${clearSure ? 'danger' : ''}">${clearSure ? '本当にリセットする（もう一度押す）' : '学習記録をリセット'}</button></div>
        <p class="note">記録はこの端末のこのブラウザだけに保存されています。端末を替えるときは、バックアップを保存して新しい端末で復元してください。リセットしても教材レビューは消えません。</p>
        <h4 class="mh">${icon('settings')}その他</h4>
        <div class="mlist"><button data-mn="settings">設定</button><button data-mn="howto">使い方</button><button data-mn="about">この教材について</button><a class="mlink" href="../../index.html">← アプリ集のメニューへ戻る</a></div>`);
    } else if (view === 'settings') {
      const opt = (k, v, t) => `<button data-set="${k}:${v}" class="${String(SET[k]) === String(v) ? 'on' : ''}">${t}</button>`;
      menu.innerHTML = sheet('設定', `
        <h4>レッスンの動画の速さ</h4><div class="btns">${opt('anim', 1.6, 'ゆっくり')}${opt('anim', 1, 'ふつう')}${opt('anim', 0.6, 'はやい')}</div>
        <h4>シミュレータの表示レイヤ（最初に開いたとき）</h4><div class="btns">${opt('layer', 'need', '必要な情報だけ')}${opt('layer', 'all', 'すべて')}</div>
        <h4>文字の大きさ</h4><div class="btns">${opt('font', 'm', 'ふつう')}${opt('font', 'l', '大きい')}</div>`, true);
    } else if (view === 'howto') {
      menu.innerHTML = sheet('使い方', `
        <ol class="howl">
          <li><b>下のメニュー</b>：シミュレータ・学習（レッスンと練習）・カタログ（実機の仕様）・辞典を切り替えます。最初はシミュレータが開きます。学習の画面の先頭の「続きから」で、前回の続きを再開できます。</li>
          <li><b>📘 学習（レッスン）</b>：図を見て操作 → 操作課題 → 確認問題の順に進みます。前のレッスンを終えると次が開きます。操作課題で困ったら「ヒント」を押します（使った数は結果に表示されます）。</li>
          <li><b>🖧 シミュレータ</b>：上の選択欄で Step を選びます。右（スマホでは下）の「シナリオ」に、状況・条件・手元の資料・完了条件が書いてあります。
            <ul><li>インベントリの機器カードを押してから設置場所を押すと置けます。</li><li>置いた機器はドラッグで動かせます（スマホは、タップして選んだ機器を指でなぞる）。タップすると設定と状態が開きます。</li><li>「↶ 元に戻す」「↷ やり直す」で、操作を 1 つずつ戻せます。</li><li>ケーブルのカードを押してから、つなぐ 2 台を順に押すと配線できます。</li><li>取り外すときは、機器やケーブルを選んで、設定欄の「取り外す」を押します。</li><li>「表示」で、画面に出す情報（必要な情報だけ・物理・アドレス・時刻・すべて）を切り替えられます。</li></ul></li>
          <li><b>✏️ 学習（練習）</b>：各章の「練習」のテーマを押すと、同じテーマの問題を続けて解けます。連続 10 問正解で「習熟」です。</li>
          <li><b>📖 辞典</b>：点線の下線の用語を押すと登録されます。</li>
          <li><b>📝 わかりづらい点を報告</b>：各設問の下から送れます。集めた報告は ☰ メニューの「教材レビュー」から書き出せます。</li>
        </ol>`, true);
    } else if (view === 'about') {
      menu.innerHTML = sheet('この教材について', `
        <p>学習教材のため、正確さを最優先しています。数値・用語・挙動は次の一次資料で確認したものを使っています。</p>
        <ul class="howl">
          <li>IPv4：RFC 791 ／ ARP：RFC 826 ／ プライベートアドレス：RFC 1918 ／ リンクローカル：RFC 3927</li>
          <li>DHCP：RFC 2131・2132 ／ SNTP・NTP：RFC 5905（§14 が SNTP）／ DNS：RFC 1034・1035（例の名前は RFC 2606 の .example）</li>
          <li>ラック：EIA-310（19 インチ・1U＝44.45 mm）</li>
          <li>ポート番号：RFC 6335 ／ TCP：RFC 9293 ／ UDP：RFC 768 ／ ICMP：RFC 792</li>
          <li>ケーブル・光・PoE：IEEE 802.3（802.3z・802.3af・802.3at。実機の仕様の PoE Class は 802.3bt も）</li>
          <li>例に使うアドレス：RFC 5737 の文書用アドレス（198.51.100.0/24・203.0.113.0/24）</li>
          <li>用語の表記：JPNIC インターネット用語集</li>
        </ul>
        <h4>シミュレータとして簡略化している点</h4>
        <ul class="howl">
          <li>電源は「電源プラグを挿したか」だけを扱います（壁のコンセントは口の数を数えず、電源タップは 8 口。消費電力・ブレーカー・UPS は扱いません）。ラックの機器の高さ（U）と HDMI ケーブルの長さ（15 m まで）は架空の値です。</li>
          <li>DNS は A レコード（名前 → IPv4 アドレス）だけを扱い、問い合わせ先の DNS サーバ 1 台が自分の対応表から答えます（ほかのサーバへの問い合わせ・答えの一時保存（キャッシュと TTL）は省いています）。</li>
          <li>時間はシミュレーション時間です。パケットが見えるよう、1 区間の伝送に約 0.5〜1.3 秒かけています（実際はマイクロ秒〜ミリ秒）。</li>
          <li>DHCP の待ち時間は短くしています。リンクローカルの手順（Probe・Announce）は RFC 3927 の値どおりです。</li>
          <li>SNTP の「同期済」は、誤差が往復遅延の半分以内（最低 1 秒）のときとしています。</li>
          <li>TCP は接続確立の最初の往復まで、HTTP・HTTPS の中身は扱いません。</li>
          <li>NAPT の外側ポートは 40000 番から順に割り当てます。</li>
          <li>光モジュールは SX＝マルチモード、LX＝シングルモード専用として扱います。PoE はポートごとの電力の上限だけを判定し、スイッチ全体の給電容量は扱いません。</li>
        </ul>
        <p class="note">例え話は理解を助けるためのもので、厳密な定義ではありません。</p>`, true);
    }
  }
  menu.addEventListener('click', (e) => {
    if (e.target === menu) { closeMenu(); return; }
    const s = e.target.closest('[data-set]');
    if (s) {
      const [k, v] = s.dataset.set.split(':');
      SET[k] = k === 'anim' ? +v : v; saveSet();
      if (k === 'layer' && window.UI && UI.setLayer) UI.setLayer(v);
      applySet(); renderMenu(); return;
    }
    const b = e.target.closest('[data-mn]');
    if (!b) { if (!e.target.closest('[data-mn="bk:reset"]') && clearSure) { clearSure = false; renderMenu(); } return; }
    const a = b.dataset.mn;
    if (a !== 'bk:reset') clearSure = false;
    if (a === 'close') return closeMenu();
    if (a === 'case') { closeMenu(); if (window.NLREV) NLREV.caseDialog(); return; }
    if (a === 'top' || a === 'settings' || a === 'howto' || a === 'about') { view = a; renderMenu(); return; }
    if (a === 'rv:open') { closeMenu(); NLL.setMode('report'); return; }
    if (a === 'rv:send') NLREV.sendGitHub();
    if (a === 'rv:copy') NLREV.copyMd();
    if (a === 'rv:md') NLREV.saveMd();
    if (a === 'rv:json') NLREV.saveJson();
    if (a === 'bk:save') backup();
    if (a === 'bk:load') $('#restoreFile').click();
    if (a === 'bk:reset') {
      if (!clearSure) { clearSure = true; renderMenu(); return; }
      try { localStorage.removeItem('netlab.v2'); localStorage.removeItem('netlab.scn'); } catch (err) { /* 無視 */ }
      location.reload();
    }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) closeMenu(); });

  // ---------- 学習記録のバックアップと復元 ----------
  function backup() {
    const data = {};
    KEYS.forEach((k) => { try { const v = localStorage.getItem(k); if (v != null) data[k] = v; } catch (e) { /* 無視 */ } });
    const out = JSON.stringify({ app: 'NETWORK LAB', kind: 'backup', ver: 'v4.0', exported: new Date().toISOString(), data }, null, 2);
    NLREV.download(`network_lab_backup_${new Date().toISOString().slice(0, 10)}.json`, out, 'application/json');
    toast('バックアップを保存しました');
  }
  $('#restoreFile').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      let j;
      try { j = JSON.parse(r.result); } catch (err) { toast('読み込めませんでした（JSON ではありません）'); return; }
      if (!j || j.app !== 'NETWORK LAB' || j.kind !== 'backup' || !j.data || typeof j.data !== 'object') { toast('NETWORK LAB のバックアップファイルではありません'); return; }
      try { KEYS.forEach((k) => { if (typeof j.data[k] === 'string') { JSON.parse(j.data[k] === '' ? '""' : (k === 'netlab.scn' ? JSON.stringify(j.data[k]) : j.data[k])); localStorage.setItem(k, j.data[k]); } }); } catch (err) { toast('バックアップの中身が壊れています'); return; }
      toast('復元しました。読み込み直します');
      setTimeout(() => location.reload(), 600);
    };
    r.readAsText(f);
  });

  // ---------- 入力欄の消去ボタン（SPEC §2：文字列をワンボタンで消す） ----------
  // 文字入力欄に ✕ を付ける。名前欄（.nmi）と短い数値欄（.pair）は除く
  const XSEL = 'input:not([type]),input[type=text],input[type=search],input[type=number],input[type=tel]';
  // v7.12：数値の欄は ✕ ではなく −／＋ ボタン（✕ がブラウザの ▲▼ に重なって 1 より大きくできなかったため）
  function addStep(inp) {
    if (inp.dataset.xc) return;
    inp.dataset.xc = '1';
    const w = document.createElement('span'); w.className = 'xnum';
    inp.parentNode.insertBefore(w, inp);
    const mk = (d, t) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'xstep'; b.tabIndex = -1; b.dataset.d = d; b.textContent = t; b.setAttribute('aria-label', d > 0 ? '1 つ増やす' : '1 つ減らす'); return b; };
    w.appendChild(mk(-1, '−')); w.appendChild(inp); w.appendChild(mk(1, '＋'));
  }
  function addClear(inp) {
    if (inp.type === 'number') { addStep(inp); return; }
    if (inp.dataset.xc || inp.closest('.pair, .xin') || inp.classList.contains('nmi') || inp.readOnly) return;
    inp.dataset.xc = '1';
    if (!inp.getAttribute('placeholder')) inp.setAttribute('placeholder', ' ');
    const w = document.createElement('span'); w.className = 'xin';
    inp.parentNode.insertBefore(w, inp); w.appendChild(inp);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'xclr'; b.tabIndex = -1;
    b.setAttribute('aria-label', '入力を消す'); b.title = '入力を消す'; b.textContent = '✕';
    w.appendChild(b);
  }
  const scanClear = (root) => { if (root.matches && root.matches(XSEL)) addClear(root); if (root.querySelectorAll) root.querySelectorAll(XSEL).forEach(addClear); };
  scanClear(document.body);
  new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) scanClear(n); }))).observe(document.body, { childList: true, subtree: true });
  // 押しても入力欄のフォーカスが外れないようにする
  document.addEventListener('mousedown', (e) => { if (e.target.closest('.xclr, .xstep')) e.preventDefault(); }, true);
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.xstep'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const inp = b.parentNode.querySelector('input'); if (!inp || inp.disabled) return;
    const st = parseFloat(inp.step) > 0 ? parseFloat(inp.step) : 1;
    const mn = inp.min !== '' ? parseFloat(inp.min) : -Infinity, mx = inp.max !== '' ? parseFloat(inp.max) : Infinity;
    const lo = mn === -Infinity ? 0 : mn;
    let v = inp.value === '' || isNaN(parseFloat(inp.value)) ? (+b.dataset.d > 0 ? Math.max(lo, st) : lo) : Math.round((parseFloat(inp.value) + st * +b.dataset.d) * 1000) / 1000;
    v = Math.min(mx, Math.max(mn, v));
    inp.value = String(v);
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  }, true);
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.xclr'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const inp = b.parentNode.querySelector('input'); if (!inp || inp.disabled || inp.value === '') return;
    inp.value = '';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    if (inp.isConnected) inp.focus();
  }, true);

  // 起動時に学習・カタログが開いていたら、ここで描き直す（続きから・カタログは learn.js より後で定義するため）
  // 起動時：?mode=catalog ／ tool は、シミュレータの上に重ねて開く。学習が開いていたら「続きから」を出すために描き直す
  { const m0 = new URLSearchParams(location.search).get('mode'); if (m0 === 'catalog' || m0 === 'tool') openFloat(m0); }
  if (NLL.mode() === 'drill' && new URLSearchParams(location.search).get('lesson') == null) NLL.setMode('drill');
})();
