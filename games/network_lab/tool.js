'use strict';
/* ツール：録画容量（HDD）の計算（v7.9・SPEC §4.7）。
   下部メニューの「ツール」と、シミュレータの録画機の欄の「容量を計算」から開く。
   単位は 10 進（1 MB＝10^6 バイト、1 GB＝10^9、1 TB＝10^12）。ビットレートは Mbps（1 秒あたり 10^6 ビット）。 */
(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const RES = [['', '指定なし'], ['mp', '画素数（MP）で入れる'], ['640x480', '640×480（VGA）'], ['704x480', '704×480（4CIF）'], ['800x600', '800×600（SVGA）'], ['1024x768', '1024×768（XGA）'], ['1280x720', '1280×720（1MP・720p）'], ['1280x960', '1280×960（1.3MP）'], ['1600x912', '1600×912（1.3MP）'], ['1600x1200', '1600×1200（2MP・UXGA）'], ['1920x1080', '1920×1080（2MP・1080p）'], ['2048x1536', '2048×1536（3MP）'], ['2560x1440', '2560×1440（4MP）'], ['2688x1520', '2688×1520（4MP）'], ['2560x1920', '2560×1920（5MP）'], ['2592x1944', '2592×1944（5MP）'], ['3840x2160', '3840×2160（8MP・4K）']];
  const FPS = [30, 25, 20, 15, 12.5, 10, 8, 5, 1];
  const HDD = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20];
  // ビットレートの目安（v7.15・SPEC §4.7）。
  // ① メーカーの推奨値の表：Hikvision「Recommended Bitrate in Kbps」（2012 年の技術資料。NVR・ハイブリッド DVR 向け）。
  //    画質 Best／Better／Good（元の 6 段階 Highest・High・Medium…の上位 3 つ）× 解像度 × 30・15・8 fps。
  //    資料に圧縮方式の記載はない（H.265 が普及する前の資料）ため、H.264 のときだけ使う。値は資料の Kbps を 1,000 で割って Mbps にする。
  // ② 表にない H.264 の組み合わせ：経験則（Kush gauge：幅×高さ×fps×動きの係数 1・2・4×0.07 ビット／秒）。「目安（経験則）」と表示する。
  // ③ H.265 で表にないもの：一次資料で確かめた換算がないため推定しない（入力してもらう）。
  const BRT = {
    src: 'Hikvision の推奨ビットレート表（2012 年の技術資料）',
    q: { best: '最高（Best）', better: '高（Better）', good: '中（Good）' },
    table: {
      '2560x1920': { 30: [16384, 16062, 12047], 15: [10039, 8031, 6023], 8: [5701, 4560, 3420] },
      '2048x1536': { 30: [15360, 10240, 8192], 15: [7680, 5120, 4096], 8: [4361, 2907, 2326] },
      '1920x1080': { 30: [10240, 7168, 5120], 15: [5120, 3584, 2560], 8: [2907, 2035, 1453] },
      '1600x1200': { 30: [9481, 6637, 4740], 15: [4740, 3318, 2370], 8: [2692, 1884, 1345] },
      '1600x912': { 30: [9728, 6485, 4864], 15: [4864, 3242, 2432], 8: [2725, 1817, 1362] },
      '1280x960': { 30: [8192, 5461, 4096], 15: [4096, 2730, 2048], 8: [2326, 1550, 1163] },
      '1280x720': { 30: [6144, 4096, 3072], 15: [3072, 2048, 1536], 8: [1744, 1163, 872] },
      '1024x768': { 30: [5242, 3495, 2621], 15: [2621, 1747, 1310], 8: [1488, 992, 744] },
      '800x600': { 30: [4363, 2909, 2181], 15: [2181, 1454, 1090], 8: [1238, 826, 619] },
      '704x480': { 30: [3072, 2048, 1536], 15: [1536, 1024, 768], 8: [872, 581, 436] },
      '640x480': { 30: [2048, 1536, 1280], 15: [1024, 768, 640], 8: [581, 436, 363] },
    },
  };
  const QI = { best: 0, better: 1, good: 2 };
  const MOTION = { 1: '少ない（係数 1）', 2: '普通（係数 2）', 4: '多い（係数 4）' };
  // 目安のビットレート（Mbps）。how：'table'（メーカー表）／'kush'（経験則）／null（出せない）
  function estimate(o) {
    const q = o.q || 'better';
    const row = BRT.table[o.res], v = row && row[+o.fps];
    if (o.codec === 'H.264' && v) return { mbps: v[QI[q]] / 1000, how: 'table', note: `${BRT.src}・画質 ${BRT.q[q]}・${o.res.replace('x', '×')}・${o.fps} fps` };
    const px = o.res === 'mp' ? (+o.mp || 0) * 1e6 : /^\d+x\d+$/.test(o.res || '') ? o.res.split('x').reduce((a, b) => a * b, 1) : 0;
    if (o.codec === 'H.264' && px > 0 && +o.fps > 0) {
      const m = +o.motion || 2;
      return { mbps: Math.round((px * +o.fps * m * 0.07) / 1e4) / 100, how: 'kush', note: `経験則（Kush gauge）：${o.res === 'mp' ? o.mp + 'MP' : o.res.replace('x', '×')} × ${o.fps} fps × 動き ${m} × 0.07。メーカー表にない組み合わせのための目安で、画質の設定は反映しません` };
    }
    if (o.codec === 'H.265') return { mbps: null, how: null, note: 'H.265 の目安の表は一次資料で確認できていないため、ビットレートを入れてください（カメラの設定画面や仕様書の値）。' };
    return { mbps: null, how: null, note: '解像度とフレームレートを選ぶと、目安を出せることがあります。' };
  }
  const brHint = (g) => estimate(g).mbps;

  const newGroup = (o) => Object.assign({ name: '', n: '', res: '1920x1080', mp: '', open: true, fps: 15, codec: 'H.265', q: 'better', motion: 2, br: '', sub: '', mode: 'cont', cont: 24, ev: 0, rate: 10 }, o || {});
  const T = (window.NLTOOL_STATE = { groups: [newGroup({ name: 'カメラ' })], days: 30, margin: 20, raid: 'none', hdd: 8, from: '', R: null, dirty: false });
  const MODES = { cont: 'ベタ録り（24 時間ずっと）', time: '時間指定（決めた時間だけ録画）', ev: 'モーション検知・イベント（動きがあったときだけ）', mix: '組み合わせ（時間指定＋それ以外はイベント）' };

  // 1 日に録画する秒数（イベントは「対象の時間 × 発生率」）
  function recSec(g) {
    const c = g.mode === 'cont' ? 24 : g.mode === 'time' ? +g.cont : g.mode === 'mix' ? +g.cont : 0;
    const e = g.mode === 'ev' ? 24 : g.mode === 'mix' ? Math.max(0, 24 - +g.cont) : 0;
    return { c, e, sec: (c + e * (+g.rate || 0) / 100) * 3600 };
  }
  function calc() {
    const rows = T.groups.map((g) => {
      const main = g.br !== '' && g.br != null ? +g.br : brHint(g);
      const br = main == null ? null : main + (+g.sub || 0); // サブストリームも録画するときは足す
      const r = recSec(g);
      const perCamDay = br != null && !isNaN(br) ? br * 1e6 / 8 * r.sec : null; // バイト
      return { g, br, r, perCamDay, day: perCamDay == null ? null : perCamDay * (+g.n || 0) };
    });
    const ok = rows.every((x) => x.day != null);
    const cams = rows.reduce((a, x) => a + (+x.g.n || 0), 0);
    const mbps = rows.reduce((a, x) => a + (x.br || 0) * (+x.g.n || 0), 0);
    const day = rows.reduce((a, x) => a + (x.day || 0), 0);
    const raw = day * (+T.days || 0);
    const need = raw * (1 + (+T.margin || 0) / 100);
    const tb = need / 1e12;
    const data = Math.max(1, Math.ceil(tb / T.hdd - 1e-9));
    const disks = T.raid === 'raid1' ? data * 2 : T.raid === 'raid5' ? Math.max(3, data + 1) : T.raid === 'raid6' ? Math.max(4, data + 2) : data;
    return { rows, ok, cams, mbps, day, raw, need, tb, data, disks };
  }
  const f1 = (v, d = 1) => (v == null || isNaN(v) ? '-' : (+v).toLocaleString('ja-JP', { maximumFractionDigits: d }));
  const RAIDN = { none: 'RAID なし', raid1: 'RAID 1（2 台ずつ同じ内容を書く）', raid5: 'RAID 5（1 台分を復旧用に使う）', raid6: 'RAID 6（2 台分を復旧用に使う）' };

  const MODE_S = { cont: 'ベタ録り', time: '時間指定', ev: 'イベント', mix: '時間指定＋イベント' };
  const resTxt = (g) => (g.res === 'mp' ? (g.mp ? `${g.mp}MP` : '画素数？') : g.res ? g.res.replace('x', '×') : '解像度の指定なし');
  function groupHtml(g, i) {
    const es = estimate(g), h = es.mbps;
    const r = recSec(g);
    const br = g.br !== '' ? g.br : h;
    return `<details class="tgrp" data-g="${i}" ${g.open ? 'open' : ''}>
      <summary><span class="tgsum"><b>${esc(g.name || 'カメラ ' + (i + 1))}</b>${g.n === '' ? '<span class="catw">台数未入力</span>' : esc(g.n) + ' 台'}・${esc(resTxt(g))}・${esc(g.fps)} fps・${br != null && br !== '' ? esc(br) + ' Mbps' : '<span class="catw">ビットレート未入力</span>'}・${MODE_S[g.mode]}</span><button class="tpick" data-pick="${i}" title="カタログからカメラを選んで入れる">＞カタログから選択</button><button data-del="${i}" ${T.groups.length > 1 ? '' : 'disabled'} title="このグループを消す">✕</button></summary>
      <label class="one">グループの名前<input data-k="name" value="${esc(g.name)}" placeholder="例：出入口"></label>
      <div class="tgrid">
        <label>台数<input type="number" min="0" step="1" inputmode="numeric" data-k="n" value="${esc(g.n)}"></label>
        <label>解像度<select data-k="res">${RES.map(([v, t]) => `<option value="${v}" ${g.res === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        ${g.res === 'mp' ? `<label>画素数<span class="pair"><input type="number" min="0" step="any" inputmode="decimal" data-k="mp" value="${esc(g.mp)}" placeholder="例：4"> MP</span></label>` : ''}
        <label>フレームレート<select data-k="fps">${FPS.map((v) => `<option value="${v}" ${+g.fps === v ? 'selected' : ''}>${v} fps</option>`).join('')}</select></label>
        <label>圧縮方式<select data-k="codec">${['H.265', 'H.264'].map((v) => `<option ${g.codec === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label>画質<select data-k="q">${Object.entries(BRT.q).map(([k, t]) => `<option value="${k}" ${g.q === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        ${es.how === 'kush' ? `<label>映るものの動き<select data-k="motion">${Object.entries(MOTION).map(([k, t]) => `<option value="${k}" ${+g.motion === +k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>` : ''}
        <label class="wide">ビットレート（1 台・Mbps）<input type="number" min="0" step="any" inputmode="decimal" data-k="br" value="${esc(g.br)}" placeholder="${h != null ? '目安 ' + h + '（空欄なら目安を使う）' : '例：4'}"></label>
        <label class="wide">サブストリームも録画する（1 台・Mbps）<input type="number" min="0" step="any" inputmode="decimal" data-k="sub" value="${esc(g.sub)}" placeholder="録画しないなら空欄"></label>
      </div>
      <p class="dimt tbrn">${h != null ? `目安：<b>${h} Mbps</b>（${esc(es.note)}）${es.how === 'kush' ? '<span class="catw">目安（経験則）</span>' : ''}。映るものの動きや明るさ・夜のざらつきで増減します。可変ビットレート（VBR）のカメラは、最大ビットレートを入れると多めの見積もりになります。` : esc(es.note)}</p>
      <label class="one">録画の方式<select data-k="mode">${Object.entries(MODES).map(([k, t]) => `<option value="${k}" ${g.mode === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <div class="tgrid">
        ${g.mode === 'time' || g.mode === 'mix' ? `<label>${g.mode === 'mix' ? '時間指定でずっと録画する時間' : '録画する時間'}（1 日）<span class="pair"><input type="number" min="0" max="24" step="0.5" inputmode="decimal" data-k="cont" value="${esc(g.cont)}"> 時間</span></label>` : ''}
        ${g.mode === 'ev' || g.mode === 'mix' ? `<label>イベントの発生率<span class="pair"><input type="number" min="0" max="100" step="any" inputmode="decimal" data-k="rate" value="${esc(g.rate)}"> ％</span></label>` : ''}
      </div>
      <p class="dimt">1 日に録画する時間：${g.mode === 'cont' ? '24 時間' : g.mode === 'time' ? `${f1(r.c)} 時間` : g.mode === 'ev' ? `24 時間 × ${f1(g.rate)}％ ＝ ${f1(24 * g.rate / 100, 2)} 時間` : `${f1(r.c)} 時間 ＋ 残り ${f1(r.e)} 時間 × ${f1(g.rate)}％ ＝ ${f1(r.c + r.e * g.rate / 100, 2)} 時間`}</p>
    </details>`;
  }
  function recorderMatch(R) {
    const C = window.NLCATALOG;
    if (!C) { if (window.NLL && NLL.loadCatalog) NLL.loadCatalog(); return '<p class="dimt">カタログを読み込み中…</p>'; }
    const recs = C.recorders || [];
    if (!recs.length) return '';
    const raidRe = { raid1: /RAID 1(?!0)/, raid5: /RAID 5/, raid6: /RAID 6/ }[R.raid];
    const rows = recs.map((x) => {
      const d = x.d, why = [];
      const ch = +d.max_ch, bw = +d.max_throughput_mbps, bays = +d.hdd_bays;
      if (d.max_ch && ch < R.cams) why.push(`台数 ${ch} ch`);
      if (d.max_throughput_mbps && bw < R.mbps) why.push(`受信帯域 ${bw} Mbps`);
      if (d.hdd_bays && bays < R.disks) why.push(`HDD ${bays} 台まで`);
      if (raidRe && !raidRe.test(d.raid || '')) why.push(`${R.raid.replace('raid', 'RAID ')} 非対応`);
      const unk = !d.max_throughput_mbps;
      return { x, why, unk };
    });
    const ok = rows.filter((r) => !r.why.length);
    T.matchKeys = ok.map((r) => `rec|${r.x.maker}|${r.x.model}`);
    return `${ok.length >= 2 ? `<div class="btns"><button class="pri" data-cmpall="1">この ${ok.length} 機種をカタログで比較</button></div>` : ''}<p class="dimt">台数・受信帯域・HDD の台数${raidRe ? '・RAID' : ''}で絞り込んだ結果（${ok.length} 機種）。HDD 1 台あたりの最大容量はカタログに書かれていないので、公式資料で確かめてください。</p>
      <ul class="tmatch">${ok.map((r, i) => `<li><b>${esc(r.x.maker)} ${esc(r.x.model)}</b>（${esc(r.x.d.max_ch)} ch・受信 ${r.unk ? '<span class="catw">⚠ 記載なし</span>' : esc(r.x.d.max_throughput_mbps) + ' Mbps'}・HDD ${esc(r.x.d.hdd_bays || '-')} 台）<button data-catone="${i}">カタログで開く</button></li>`).join('') || '<li>条件を満たす機種はありません。台数を分けて録画機を 2 台にする、保存日数を短くする、などを考えます。</li>'}</ul>`;
  }
  function explain(R) {
    const x = R.rows[0];
    if (!x || x.br == null || isNaN(x.br)) return '<p>ビットレートを入れると、ここに計算の流れが数字つきで出ます。</p>';
    const g = x.g, mbs = x.br / 8, sec = x.r.sec;
    return `<ol class="texp">
      <li><b>ビットレート</b>は、カメラが 1 秒間に送るデータの量です${+g.sub ? `（このグループはメイン ${f1(x.br - g.sub, 2)} ＋ サブストリーム ${f1(+g.sub, 2)} Mbps を録画）` : ''}。「${f1(x.br, 2)} Mbps」は、1 秒に ${f1(x.br, 2)} メガ（100 万）ビットという意味です。決める要素は、解像度（画素の数）・フレームレート（1 秒のコマ数）・圧縮方式（H.265 は H.264 より少なく済む）・画質の設定・映るものの動きと細かさ（人通り、木の揺れ、夜のざらつき）です。</li>
      <li><b>8 で割る</b>：通信の速さは「ビット」、HDD の容量は「バイト」で数えます。1 バイト＝8 ビットなので、${f1(x.br, 2)} ÷ 8 ＝ <b>${f1(mbs, 3)} MB／秒</b>（メガバイト）。</li>
      <li><b>1 日に録画する秒数</b>：${f1(sec / 3600, 2)} 時間 × 3,600 秒 ＝ ${f1(sec, 0)} 秒。</li>
      <li><b>1 台の 1 日分</b>：${f1(mbs, 3)} MB × ${f1(sec, 0)} 秒 ＝ ${f1(mbs * sec, 0)} MB ＝ <b>${f1(mbs * sec / 1000, 1)} GB</b>（1 GB＝1,000 MB）。</li>
      <li><b>台数分</b>：× ${f1(g.n, 0)} 台 ＝ ${f1(x.day / 1e9, 1)} GB／日${R.rows.length > 1 ? `（全グループの合計 ${f1(R.day / 1e9, 1)} GB／日）` : ''}。</li>
      <li><b>保存日数分</b>：× ${f1(R.days, 0)} 日 ＝ ${f1(R.raw / 1e12, 2)} TB（1 TB＝1,000 GB）。</li>
      <li><b>余裕</b>：映像の中身によってビットレートは目安より増えることがあるので、${f1(R.margin, 0)}％ を足して <b>${f1(R.tb, 2)} TB</b>。</li>
      <li><b>HDD の台数</b>：${f1(R.tb, 2)} TB ÷ ${R.hdd} TB ＝ ${f1(R.tb / R.hdd, 2)} → 切り上げて ${R.data} 台分。${R.raid === 'none' ? '' : R.raid === 'raid1' ? 'RAID 1 は同じ内容を 2 台に書くので × 2。' : R.raid === 'raid5' ? 'RAID 5 は 1 台分を復旧用の情報に使うので ＋1（3 台以上）。' : 'RAID 6 は 2 台分を復旧用の情報に使うので ＋2（4 台以上）。'}→ <b>${R.disks} 台</b>。</li>
    </ol>
    <p class="note">ここでは 10 進の単位（1 TB＝10<sup>12</sup> バイト。HDD の表示と同じ）で計算しています。録画機のマニュアルには 1,024 で割る（2 進の）式もあり、その場合は約 1 割大きな数字になります。フォーマットで使える容量も 1 割ほど減ることがあるので、「余裕」で吸収します。録画の前後を少し長く残す設定（プリ・ポスト録画）や、音声の分は含めていません。</p>
    <p class="note">ビットレートの目安は「設計の目安」です。同じ設定でも、映るもの（人や車の動き、木の揺れ、夜のざらつき）で実際の値は大きく変わります。可変ビットレート（VBR）なら最大ビットレートで見積もると多めになり、安全側です。</p>`;
  }
  function render(root, opts) {
    opts = opts || {};
    if (opts.prefill) { Object.assign(T, opts.prefill); T.R = null; T.dirty = false; }
    const R = T.R;
    root.innerHTML = `<div class="lwrap tool">
      ${T.from ? `<p class="note">${esc(T.from)}</p>` : ''}
      <div class="card tres"><h3>結果</h3>
        ${!R ? '<p>カメラと保存の条件を入れて、下の「計算」を押してください。</p>' : `${T.dirty ? '<p class="tstale">入力が変わりました。「計算」を押すと結果を更新します（下は前回の結果）。</p>' : ''}
        ${R.ok ? `<table class="tbl">
          <tr><th>録画機がつなぐカメラ</th><td><b>${R.cams} 台</b> → ${R.cams} ch 以上</td></tr>
          <tr><th>合計のビットレート</th><td><b>${f1(R.mbps, 2)} Mbps</b> → 録画機の受信帯域が ${f1(R.mbps, 2)} Mbps 以上</td></tr>
          <tr><th>1 日あたり</th><td>${f1(R.day / 1e9, 1)} GB</td></tr>
          <tr><th>${f1(R.days, 0)} 日分</th><td>${f1(R.raw / 1e12, 2)} TB</td></tr>
          <tr><th>余裕 ${f1(R.margin, 0)}％ を足す</th><td><b>${f1(R.tb, 2)} TB</b></td></tr>
          <tr><th>HDD（${R.hdd} TB）</th><td><b>${R.disks} 台</b>（${RAIDN[R.raid]}）</td></tr></table>
          <h4>条件を満たす録画機（カタログより）</h4>${recorderMatch(R)}` : '<p class="tstale">ビットレートが入っていないグループがあります。開いて入れてから「計算」を押してください。</p>'}`}
      </div>
      <h3>保存と HDD</h3>
      <div class="tgrid">
        <label>保存日数<span class="pair"><input type="number" min="1" step="1" inputmode="numeric" data-t="days" value="${esc(T.days)}"> 日</span></label>
        <label>余裕<span class="pair"><input type="number" min="0" step="1" inputmode="numeric" data-t="margin" value="${esc(T.margin)}"> ％</span></label>
        <label>HDD 1 台の容量（例）<select data-t="hdd">${HDD.map((v) => `<option value="${v}" ${+T.hdd === v ? 'selected' : ''}>${v} TB</option>`).join('')}</select></label>
        <label>RAID<select data-t="raid">${Object.entries(RAIDN).map(([k, t]) => `<option value="${k}" ${T.raid === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      </div>
      <h3>カメラ（グループごと）</h3>
      ${T.groups.map(groupHtml).join('')}
      <div class="btns"><button data-add="1">＋ カメラのグループを足す（設定が違うカメラ）</button></div>
      <details class="texpd" ${T.explainOpen ? 'open' : ''}><summary>計算の考え方（初めての方へ）</summary>${R && R.ok ? explain(R) : '<p>「計算」を押すと、ここに計算の流れが数字つきで出ます。</p>'}</details>
    </div>
    <button class="tcalc ${T.dirty || !R ? 'dirty' : ''}" data-calc="1">計算</button>`;
    const re = () => { const y = root.scrollTop; render(root, Object.assign({}, opts, { prefill: null })); root.scrollTop = y; };
    const markDirty = () => { if (T.R) { T.dirty = true; const h = root.querySelector('.tres h3'); if (h && !root.querySelector('.tres .tstale')) h.insertAdjacentHTML('afterend', '<p class="tstale">入力が変わりました。「計算」を押すと結果を更新します（下は前回の結果）。</p>'); } const st = root.querySelector('.tcalc'); if (st) st.classList.add('dirty'); };
    root.oninput = (e) => {
      const t = e.target, gi = t.closest('[data-g]');
      if (gi && t.dataset.k) { const g = T.groups[+gi.dataset.g]; g[t.dataset.k] = t.value; }
      else if (t.dataset.t) T[t.dataset.t] = t.tagName === 'SELECT' && t.dataset.t !== 'raid' ? +t.value : t.value;
      else return;
      markDirty();
      // 入る欄が変わるもの（解像度・録画の方式）だけ描き直す。計算は「計算」を押したときだけ
      if (['res', 'mode', 'codec', 'fps', 'q', 'motion', 'mp'].includes(t.dataset.k)) { if (T.R) T.dirty = true; re(); }
    };
    root.onclick = (e) => {
      if (e.target.closest('[data-calc]')) {
        const r = calc(); Object.assign(r, { days: +T.days, margin: +T.margin, hdd: +T.hdd, raid: T.raid });
        T.R = r; T.dirty = false;
        T.groups.forEach((g, i) => { const x = r.rows[i]; if (x && x.day != null) g.open = false; else g.open = true; }); // 入力済みのグループはたたむ
        re(); root.scrollTop = 0; return;
      }
      const a = e.target.closest('[data-add]'); if (a) { T.groups.forEach((g) => { g.open = false; }); T.groups.push(newGroup({ name: 'カメラ ' + (T.groups.length + 1) })); markDirty(); re(); return; }
      const d = e.target.closest('[data-del]'); if (d) { e.preventDefault(); if (T.groups.length > 1) { T.groups.splice(+d.dataset.del, 1); markDirty(); re(); } return; }
      const pk = e.target.closest('[data-pick]');
      if (pk) { e.preventDefault(); if (window.NLL && NLL.catalogPick) NLL.catalogPick(+pk.dataset.pick); return; }
      const one = e.target.closest('[data-catone]');
      if (one && window.NLL && NLL.catalogOpen) { const [, mk, md] = T.matchKeys[+one.dataset.catone].split('|'); NLL.catalogOpen({ pick: null, mk, tab: 'rec', q: md, view: 'list', back: 'tool', openKey: T.matchKeys[+one.dataset.catone], req: {}, fl: {}, ai: [], rt: 'all' }); return; }
      if (e.target.closest('[data-cmpall]') && window.NLL && NLL.catalogOpen) { NLL.catalogOpen({ pick: null, cmp: T.matchKeys.slice(), view: 'cmp', back: 'tool' }); }
    };
    root.querySelectorAll('.tgrp').forEach((el) => { el.ontoggle = () => { const g = T.groups[+el.dataset.g]; if (g) g.open = el.open; }; });
    const ex = root.querySelector('.texpd'); if (ex) ex.ontoggle = () => { T.explainOpen = ex.open; };
    if (T.R && !window.NLCATALOG && window.NLL && NLL.loadCatalog) { let n = 0; const w = () => { if (window.NLCATALOG) { if (root.isConnected && root.querySelector('.tool')) re(); } else if (++n < 20) setTimeout(w, 300); }; setTimeout(w, 300); }
  }
  // カタログで選んだカメラをグループに入れる（v7.11）。1 台目は選んだグループに、2 台目からは新しいグループを後ろに足す
  function fromCam(g, x) {
    const d = x.d || {};
    g.name = (x.model.startsWith(x.maker) ? '' : x.maker + ' ') + x.model;
    const r = (d.max_resolution || '').replace(/\s/g, '');
    if (r && RES.some(([v]) => v === r)) { g.res = r; g.mp = x.mp || ''; } else { g.res = 'mp'; g.mp = x.mp || ''; }
    const mf = parseFloat(d.max_fps);
    if (!isNaN(mf)) { const f = FPS.filter((v) => v <= mf); g.fps = f.length ? f[0] : FPS[FPS.length - 1]; }
    if (d.codec) g.codec = /H\.265/.test(d.codec) ? 'H.265' : 'H.264';
    g.cam = `${x.maker}|${x.model}`;
    return g;
  }
  function applyPick(gi, items) {
    if (!items.length) return;
    const base = T.groups[gi] || (T.groups.push(newGroup()), T.groups[T.groups.length - 1]);
    fromCam(base, items[0]); base.open = true;
    const extra = items.slice(1).map((x) => fromCam(newGroup({ open: true }), x));
    T.groups.splice(gi + 1, 0, ...extra);
    T.groups.forEach((g, i) => { if (i < gi || i > gi + extra.length) g.open = false; });
    if (T.R) T.dirty = true;
  }
  window.NLTOOL = { render, calc, state: T, newGroup, BRT, applyPick, estimate, RES, FPS, MOTION };
})();
