'use strict';
/* 画面の外枠：下部メニュー・ホーム画面・☰メニュー（教材レビュー・学習記録・設定・使い方・この教材について）（SPEC §2） */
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

  // ---------- ホーム ----------
  function renderHome(el) {
    const st = NLL.store;
    const done = L.filter((l) => st.les3[l.id]).length;
    const sc = (window.NL && NL.SCENARIOS || []).filter((s) => !s.endless && s.goals().length);
    const simN = sc.filter((s) => st.sim && st.sim[s.id]).length;
    const mast = TH.filter((t) => NLL.mastered(t.id)).length;
    const terms = G.list.filter((g) => st.terms[g.id] && st.terms[g.id].got).length;
    const next = L.findIndex((l, i) => NLL.isOpen(i) && !st.les3[l.id]);
    const today = TH.filter((t) => NLL.thOpen(t) && !NLL.mastered(t.id)).slice(0, 3);
    const last = st.last;
    let cont = '';
    if (last && last.k === 'lesson' && L[last.i]) cont = `<button class="pri big" data-h="les:${last.i}">▶ レッスン ${last.i}「${esc(L[last.i].title)}」を続ける</button>`;
    else if (last && last.k === 'prac' && TH.find((t) => t.id === last.id)) cont = `<button class="pri big" data-h="prac:${last.id}">▶ 練習「${esc(TH.find((t) => t.id === last.id).t)}」を続ける</button>`;
    else if (last && last.k === 'sim') { const s = sc.concat(NL.SCENARIOS).find((x) => x.id === last.id); if (s) cont = `<button class="pri big" data-h="sim:${s.id}">▶ ${esc(s.title.split('：')[0])} を続ける</button>`; }
    if (!cont) cont = `<button class="pri big" data-h="les:0">▶ レッスン 0 からはじめる</button>`;
    el.innerHTML = `<div class="lwrap home">
      <div class="hhero">${window.NLART ? NLART.icon('router', 64) : ''}<div><h2>NETWORK LAB</h2><p class="dimt">ケーブル 1 本の接続から、IP アドレス・ゲートウェイ・NAT・ポート番号・時刻同期までを、手を動かして学ぶ教材です。</p></div></div>
      <div class="card hcont"><h3>続きから</h3>${cont}</div>
      <div class="hstat">
        <button data-h="go:drill"><span>レッスン</span><b>${done}<small> ／ ${L.length}</small></b></button>
        <button data-h="go:sim"><span>シミュレータ</span><b>${simN}<small> ／ ${sc.length} Step</small></b></button>
        <button data-h="go:practice"><span>練習の習熟</span><b>${mast}<small> ／ ${TH.length}</small></b></button>
        <button data-h="go:dict"><span>集めた用語</span><b>${terms}<small> ／ ${G.list.length}</small></b></button>
      </div>
      <div class="card"><h3>次にやること</h3>
        ${next >= 0 ? `<button class="hrow" data-h="les:${next}"><b>${icon('lesson', 'lic hic')}レッスン ${next}：${esc(L[next].title)}</b><span>${esc(L[next].goal)}</span></button>` : '<p>すべてのレッスンを終えました。シミュレータの Step で腕試しをしましょう。</p>'}
        ${today.length ? `<p class="dimt" style="margin:10px 0 4px">今日の練習（まだ習熟していないテーマ）</p>${today.map((t) => `<button class="hrow" data-h="prac:${t.id}"><b>${icon('practice', 'lic hic')}${esc(t.t)}</b><span>連続 10 問正解で習熟</span></button>`).join('')}` : ''}
      </div>
      <div class="card hcase"><h3>📚 現場の事例を追加</h3><p>実際にあった現場の事例（構成・起きたこと・対応）を書いて送ると、次の更新でシミュレータの問題として作ります。</p><div class="btns"><button class="pri" data-h="case">事例を書く</button></div></div>
      <div class="card"><h3>はじめての方へ</h3><p>レッスンで図を見て操作しながら基礎を学び、シミュレータで現場の機器を設置・設定して試します。わかりづらいところは、各設問の下の「📝 わかりづらい点を報告」から送れます。</p>
        <div class="btns"><button data-h="menu:howto">使い方を見る</button><button data-h="menu:about">この教材について</button></div></div>
    </div>`;
  }
  NLL.renderHome = renderHome;
  $('#learn').addEventListener('click', (e) => {
    const b = e.target.closest('[data-h]');
    if (!b || NLL.mode() !== 'home') return;
    const [k, v] = b.dataset.h.split(':');
    if (k === 'case') { if (window.NLREV) NLREV.caseDialog(); return; }
    if (k === 'les') NLL.play(+v);
    else if (k === 'prac') NLL.startPractice(v);
    else if (k === 'sim') NLL.goSim(v);
    else if (k === 'go') NLL.setMode(v);
    else if (k === 'menu') openMenu(v);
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
  const CAT = { tab: 'cam', shape: 'all', out: 'all', maker: 'all', rt: 'all', pc: 'all', q: '' };
  const SHAPE = { box: ['ボックス', 'camera'], bullet: ['バレット', 'bullet'], dome: ['ドーム', 'dome'], pano: ['全方位・マルチセンサー', 'fisheye'], ptz: ['PTZ', 'ptz'] };
  const RTYPE = { nvr: ['NVR（IP カメラ用）', 'nvr'], dvr: ['DVR（アナログ用）', 'dvr'], hybrid: ['ハイブリッド（両方）', 'dvr'] };
  const PCAT = { poe_switch: ['PoE スイッチ', 'poesw'], injector: ['PoE インジェクタ', 'injector'], encoder: ['エンコーダ', 'encoder'], coax_lan: ['同軸 LAN 変換', 'mc'], media_converter: ['メディアコンバータ', 'mc'], other: ['その他', 'server'] };
  // PoE の Class ごとの受電側（PD）で使える電力の上限（IEEE 802.3af/at/bt。SPEC §4.6）
  const PDW = { 0: 12.95, 1: 3.84, 2: 6.49, 3: 12.95, 4: 25.5, 5: 40, 6: 51, 7: 62, 8: 71.3 };
  function loadCatalog() {
    if (window.NLCATALOG || document.getElementById('catJs')) return;
    const sc = document.createElement('script');
    const v = (/[?&]v=([\d.]+)/.exec((document.querySelector('script[src*="shell.js"]') || {}).src || '') || [])[1] || '';
    sc.id = 'catJs'; sc.src = 'catalog/catalog_data.js' + (v ? '?v=' + v : '');
    sc.onload = () => { if (view === 'catalog' && !menu.hidden) renderMenu(); };
    sc.onerror = () => { const b = menu.querySelector('#catList'); if (b) b.innerHTML = '<p class="note">データを読み込めませんでした。通信状態を確かめて、開き直してください。</p>'; };
    document.head.appendChild(sc);
  }
  const catSet = () => { const C = window.NLCATALOG; if (!C) return []; return CAT.tab === 'rec' ? (C.recorders || []) : CAT.tab === 'per' ? (C.peripherals || []) : C.items; };
  const catItems = () => {
    const q = CAT.q.trim().toLowerCase();
    return catSet().filter((x) => (CAT.maker === 'all' || x.maker === CAT.maker) && (!q || x.model.toLowerCase().includes(q)) && (
      CAT.tab === 'rec' ? (CAT.rt === 'all' || x.d.rec_type === CAT.rt)
        : CAT.tab === 'per' ? (CAT.pc === 'all' || x.d.category === CAT.pc)
          : (CAT.shape === 'all' || x.shape === CAT.shape) && (CAT.out === 'all' || (CAT.out === 'out') === x.outdoor)));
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
  function catDetail(x) {
    if (!x.d) return '';
    const vf = new Set(x.vf || []);
    const groups = CAT.tab === 'rec' ? recRows(x) : CAT.tab === 'per' ? perRows(x) : camRows(x);
    const warn = (k) => (vf.has(k) || (k === 'temp_min_c' && vf.has('temp_max_c')) || (k === 'alarm_in' && vf.has('alarm_out')) ? ' <span class="catw">⚠ 要確認</span>' : '');
    const src = (window.NLCATALOG.sources[x.src] || {}).t || '';
    return `<details class="catd"><summary>詳細</summary>${groups.map(([g, rs]) => `<h5>${esc(g)}</h5><dl>${rs.map(([k, v, key]) => `<dt>${esc(k)}</dt><dd>${v ? esc(v) : '-'}${warn(key)}</dd>`).join('')}</dl>`).join('')}
      <h5>出典</h5><p class="catsrc">${esc(src)}（確認日 ${esc(x.checked || '')}）</p>${x.nt ? `<details class="catnt"><summary>メモ</summary><p>${esc(x.nt).replace(/;/g, '<br>')}</p></details>` : ''}</details>`;
  }
  function catalogList() {
    if (!window.NLCATALOG) return '<p class="note">読み込み中…</p>';
    const L = catItems();
    if (!L.length) return '<p class="note">条件に合う機種がありません。</p>';
    return `<p class="dimt">${L.length} 機種</p>` + L.map((x) => {
      let ic, chips;
      if (CAT.tab === 'rec') {
        const d = x.d, t = RTYPE[d.rec_type] || ['', 'nvr']; ic = t[1];
        chips = [t[0], d.max_ch ? d.max_ch + ' ch' : '', d.max_throughput_mbps ? `受信 ${d.max_throughput_mbps} Mbps` : '', +d.poe_ports ? `PoE ${d.poe_ports} ポート` : ''];
      } else if (CAT.tab === 'per') {
        const d = x.d, t = PCAT[d.category] || ['', 'server']; ic = t[1];
        chips = [t[0], d.ports ? sp(d.ports).map((p) => p.replace(':', '×')).join(' ') : '', d.poe_budget_w ? `給電 合計 ${d.poe_budget_w}W` : ''];
      } else {
        const sh = SHAPE[x.shape]; ic = sh[1];
        chips = [sh[0], `${x.mp} MP`, x.poe ? `PoE ${x.poe}` : 'PoE：公式で確認', x.outdoor ? '屋外対応' : '屋内用', x.ir ? '赤外線照明' : '', x.vandal ? '耐衝撃' : '', x.zoom ? `光学 ${x.zoom} 倍` : '', x.tier];
      }
      const pdf = /\.pdf($|\?)/i.test(x.url);
      return `<div class="catrow"><div class="catic">${window.NLART ? NLART.icon(ic, 40) : ''}</div><div class="catb"><b>${esc(x.model)}</b> <small class="dimt">${esc(x.maker)}</small><div class="catchips">${chips.filter(Boolean).map((c) => `<span>${esc(c)}</span>`).join('')}</div>
        <div class="catlk"><a href="${esc(x.url)}" target="_blank" rel="noopener">${pdf ? '出典（カタログ PDF）' : '公式ページ'}</a><a href="https://www.google.com/search?q=${encodeURIComponent((x.model.startsWith(x.maker) ? '' : x.maker + ' ') + x.model + ' 仕様')}" target="_blank" rel="noopener">ウェブで検索</a></div>${catDetail(x)}</div></div>`;
    }).join('');
  }
  function catalogBody() {
    loadCatalog();
    const C = window.NLCATALOG;
    const makers = C ? [...new Set(catSet().map((x) => x.maker))] : [];
    if (CAT.maker !== 'all' && !makers.includes(CAT.maker)) CAT.maker = 'all';
    const btn = (k, v, t) => `<button data-mn="cat:${k}:${v}" class="${CAT[k] === v ? 'on' : ''}">${esc(t)}</button>`;
    const filters = CAT.tab === 'rec' ? `<div class="btns catf">${btn('rt', 'all', 'すべての種類')}${Object.entries(RTYPE).map(([k, v]) => btn('rt', k, v[0])).join('')}</div>`
      : CAT.tab === 'per' ? `<div class="btns catf">${btn('pc', 'all', 'すべての種類')}${Object.entries(PCAT).filter(([k]) => catSet().some((x) => x.d.category === k)).map(([k, v]) => btn('pc', k, v[0])).join('')}</div>`
        : `<div class="btns catf">${btn('shape', 'all', 'すべての形')}${Object.entries(SHAPE).map(([k, v]) => btn('shape', k, v[0])).join('')}</div><div class="btns catf">${btn('out', 'all', '屋内・屋外')}${btn('out', 'out', '屋外対応')}${btn('out', 'in', '屋内用')}</div>`;
    return `<p class="note">メーカーの公開資料から、主な仕様（数値）だけをまとめた参考の表です。防爆・サーマル・車載など特殊な用途の機種は載せていません（「ウェブで検索」から探せます）。値は確認日の時点のもので、最新の情報・詳しい仕様は各社の公式ページで確かめてください。機器の絵は種類の大まかな分類で、実物の外観ではありません。「-」は資料に書かれていない項目、「⚠ 要確認」は資料から確かめきれなかった項目です。</p>
      <div class="btns catf cattab">${btn('tab', 'cam', '📷 カメラ')}${btn('tab', 'rec', '💽 録画機')}${btn('tab', 'per', '🔌 周辺機器')}</div>
      ${filters}${makers.length > 1 ? `<div class="btns catf">${btn('maker', 'all', 'すべてのメーカー')}${makers.map((m) => btn('maker', m, m)).join('')}</div>` : ''}
      <input id="catQ" class="catq" placeholder="型番で絞り込む（例：M3215）" value="${esc(CAT.q)}" autocomplete="off">
      <div id="catList">${catalogList()}</div>
      ${C ? `<h4>出典</h4><ul class="howl">${C.sources.map((s) => `<li>${esc(s.maker)}：<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.t)}</a>（確認日 ${esc(s.checked)}）</li>`).join('')}</ul><ul class="howl">${C.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
      <p class="note">PoE の「受電側 最大」は、IEEE 802.3 が Class ごとに決めている、受電する機器が使える電力の上限です。AXIS は Axis AB の商標です。各社の製品名は各社の商標または登録商標です。この表は各社の公式資料ではありません。</p>` : ''}`;
  }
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
        <div class="mlist"><button data-mn="settings">設定</button><button data-mn="howto">使い方</button><button data-mn="about">この教材について</button><button data-mn="catalog">📷 実機の仕様（カメラ・録画機・周辺機器）（参考）</button><a class="mlink" href="../../index.html">← アプリ集のメニューへ戻る</a></div>`);
    } else if (view === 'settings') {
      const opt = (k, v, t) => `<button data-set="${k}:${v}" class="${String(SET[k]) === String(v) ? 'on' : ''}">${t}</button>`;
      menu.innerHTML = sheet('設定', `
        <h4>レッスンの動画の速さ</h4><div class="btns">${opt('anim', 1.6, 'ゆっくり')}${opt('anim', 1, 'ふつう')}${opt('anim', 0.6, 'はやい')}</div>
        <h4>シミュレータの表示レイヤ（最初に開いたとき）</h4><div class="btns">${opt('layer', 'need', '必要な情報だけ')}${opt('layer', 'all', 'すべて')}</div>
        <h4>文字の大きさ</h4><div class="btns">${opt('font', 'm', 'ふつう')}${opt('font', 'l', '大きい')}</div>`, true);
    } else if (view === 'howto') {
      menu.innerHTML = sheet('使い方', `
        <ol class="howl">
          <li><b>🏠 ホーム</b>：続きから再開できます。進み具合と、次にやることが表示されます。</li>
          <li><b>📘 レッスン</b>：図を見て操作 → 操作課題 → 確認問題の順に進みます。前のレッスンを終えると次が開きます。操作課題で困ったら「ヒント」を押します（使った数は結果に表示されます）。</li>
          <li><b>🖧 シミュレータ</b>：上の選択欄で Step を選びます。右（スマホでは下）の「シナリオ」に、状況・条件・手元の資料・完了条件が書いてあります。
            <ul><li>インベントリの機器カードを押してから設置場所を押すと置けます。</li><li>置いた機器はドラッグで動かせます（スマホは、タップして選んだ機器を指でなぞる）。タップすると設定と状態が開きます。</li><li>「↶ 元に戻す」「↷ やり直す」で、操作を 1 つずつ戻せます。</li><li>ケーブルのカードを押してから、つなぐ 2 台を順に押すと配線できます。</li><li>取り外すときは、機器やケーブルを選んで、設定欄の「取り外す」を押します。</li><li>「表示」で、画面に出す情報（必要な情報だけ・物理・アドレス・時刻・すべて）を切り替えられます。</li></ul></li>
          <li><b>✏️ 練習</b>：同じテーマの問題を続けて解けます。連続 10 問正解で「習熟」です。</li>
          <li><b>📖 辞典</b>：点線の下線の用語を押すと登録されます。</li>
          <li><b>📝 わかりづらい点を報告</b>：各設問の下から送れます。集めた報告は ☰ メニューの「教材レビュー」から書き出せます。</li>
        </ol>`, true);
    } else if (view === 'catalog') {
      menu.innerHTML = sheet('実機の仕様（参考）', catalogBody(), true);
      const q = menu.querySelector('#catQ');
      if (q) { q.oninput = () => { CAT.q = q.value; const box = menu.querySelector('#catList'); if (box) box.innerHTML = catalogList(); }; }
    } else if (view === 'about') {
      menu.innerHTML = sheet('この教材について', `
        <p>学習教材のため、正確さを最優先しています。数値・用語・挙動は次の一次資料で確認したものを使っています。</p>
        <ul class="howl">
          <li>IPv4：RFC 791 ／ ARP：RFC 826 ／ プライベートアドレス：RFC 1918 ／ リンクローカル：RFC 3927</li>
          <li>DHCP：RFC 2131・2132 ／ SNTP・NTP：RFC 5905（§14 が SNTP）</li>
          <li>ポート番号：RFC 6335 ／ TCP：RFC 9293 ／ UDP：RFC 768 ／ ICMP：RFC 792</li>
          <li>ケーブル・光・PoE：IEEE 802.3（802.3z・802.3af・802.3at。実機の仕様の PoE Class は 802.3bt も）</li>
          <li>例に使うアドレス：RFC 5737 の文書用アドレス（198.51.100.0/24・203.0.113.0/24）</li>
          <li>用語の表記：JPNIC インターネット用語集</li>
        </ul>
        <h4>シミュレータとして簡略化している点</h4>
        <ul class="howl">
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
    if (a === 'top' || a === 'settings' || a === 'howto' || a === 'about' || a === 'catalog') { view = a; renderMenu(); return; }
    if (a.startsWith('cat:')) { const [, k, v] = a.split(':'); CAT[k] = v; renderMenu(); return; }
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
  function addClear(inp) {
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
  document.addEventListener('mousedown', (e) => { if (e.target.closest('.xclr')) e.preventDefault(); }, true);
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.xclr'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const inp = b.parentNode.querySelector('input'); if (!inp || inp.disabled || inp.value === '') return;
    inp.value = '';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    if (inp.isConnected) inp.focus();
  }, true);

  // ホームが既定の画面のときは、ここで描き直す（learn.js より後に読み込むため）
  if (NLL.mode() === 'home') renderHome($('#learn'));
})();
