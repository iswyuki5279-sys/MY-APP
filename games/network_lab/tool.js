'use strict';
/* ツール：録画容量（HDD）の計算（v7.9・SPEC §4.7）。
   下部メニューの「ツール」と、シミュレータの録画機の欄の「容量を計算」から開く。
   単位は 10 進（1 MB＝10^6 バイト、1 GB＝10^9、1 TB＝10^12）。ビットレートは Mbps（1 秒あたり 10^6 ビット）。 */
(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const RES = [['', '指定なし'], ['1920x1080', '1920×1080（2MP）'], ['2560x1440', '2560×1440（4MP）'], ['2688x1520', '2688×1520（4MP）'], ['2592x1944', '2592×1944（5MP）'], ['3840x2160', '3840×2160（8MP・4K）']];
  const FPS = [30, 25, 20, 15, 12.5, 10, 5, 1];
  const HDD = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20];
  // ビットレートの目安の表（メーカーの公開資料の推奨値）。一次資料を確認できたものだけを入れる。
  // 形式：{ codec: { 'WxH': { fps: kbps } } }。未確認のあいだは空（目安は出さず、入力してもらう）。
  const BRT = { src: '', table: {} };
  const brHint = (g) => { const t = BRT.table[g.codec]; const r = t && t[g.res]; const v = r && r[g.fps]; return v ? v / 1000 : null; };

  const newGroup = (o) => Object.assign({ name: '', n: 4, res: '1920x1080', fps: 15, codec: 'H.265', br: '', mode: 'cont', cont: 24, ev: 0, rate: 10 }, o || {});
  const T = (window.NLTOOL_STATE = { groups: [newGroup({ name: 'カメラ' })], days: 30, margin: 20, raid: 'none', hdd: 8, from: '' });
  const MODES = { cont: 'ベタ録り（24 時間ずっと）', time: '時間指定（決めた時間だけ録画）', ev: 'モーション検知・イベント（動きがあったときだけ）', mix: '組み合わせ（時間指定＋それ以外はイベント）' };

  // 1 日に録画する秒数（イベントは「対象の時間 × 発生率」）
  function recSec(g) {
    const c = g.mode === 'cont' ? 24 : g.mode === 'time' ? +g.cont : g.mode === 'mix' ? +g.cont : 0;
    const e = g.mode === 'ev' ? 24 : g.mode === 'mix' ? Math.max(0, 24 - +g.cont) : 0;
    return { c, e, sec: (c + e * (+g.rate || 0) / 100) * 3600 };
  }
  function calc() {
    const rows = T.groups.map((g) => {
      const br = g.br !== '' ? +g.br : brHint(g);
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

  function groupHtml(g, i) {
    const h = brHint(g);
    const r = recSec(g);
    return `<div class="tgrp" data-g="${i}">
      <div class="tgh"><input data-k="name" value="${esc(g.name)}" placeholder="グループの名前（例：出入口）"><button data-del="${i}" ${T.groups.length > 1 ? '' : 'disabled'} title="このグループを消す">✕</button></div>
      <div class="tgrid">
        <label>台数<input type="number" min="0" step="1" inputmode="numeric" data-k="n" value="${esc(g.n)}"></label>
        <label>解像度<select data-k="res">${RES.map(([v, t]) => `<option value="${v}" ${g.res === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label>フレームレート<select data-k="fps">${FPS.map((v) => `<option value="${v}" ${+g.fps === v ? 'selected' : ''}>${v} fps</option>`).join('')}</select></label>
        <label>圧縮方式<select data-k="codec">${['H.265', 'H.264'].map((v) => `<option ${g.codec === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="wide">ビットレート（1 台・Mbps）<input type="number" min="0" step="any" inputmode="decimal" data-k="br" value="${esc(g.br)}" placeholder="${h != null ? '目安 ' + h + '（空欄なら目安を使う）' : '例：4'}"></label>
      </div>
      <p class="dimt tbrn">${h != null ? `目安：${h} Mbps（${esc(BRT.src)}）。映るものの動きや明るさで増減します。` : 'ビットレートは、カメラの設定画面か仕様書の値を入れてください（解像度・フレームレートから出す目安の表は、メーカーの公開資料を確認してから載せます）。'}</p>
      <label class="one">録画の方式<select data-k="mode">${Object.entries(MODES).map(([k, t]) => `<option value="${k}" ${g.mode === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <div class="tgrid">
        ${g.mode === 'time' || g.mode === 'mix' ? `<label>${g.mode === 'mix' ? '時間指定でずっと録画する時間' : '録画する時間'}（1 日）<span class="pair"><input type="number" min="0" max="24" step="0.5" inputmode="decimal" data-k="cont" value="${esc(g.cont)}"> 時間</span></label>` : ''}
        ${g.mode === 'ev' || g.mode === 'mix' ? `<label>イベントの発生率<span class="pair"><input type="number" min="0" max="100" step="any" inputmode="decimal" data-k="rate" value="${esc(g.rate)}"> ％</span></label>` : ''}
      </div>
      <p class="dimt">1 日に録画する時間：${g.mode === 'cont' ? '24 時間' : g.mode === 'time' ? `${f1(r.c)} 時間` : g.mode === 'ev' ? `24 時間 × ${f1(g.rate)}％ ＝ ${f1(24 * g.rate / 100, 2)} 時間` : `${f1(r.c)} 時間 ＋ 残り ${f1(r.e)} 時間 × ${f1(g.rate)}％ ＝ ${f1(r.c + r.e * g.rate / 100, 2)} 時間`}</p>
    </div>`;
  }
  function recorderMatch(R) {
    const C = window.NLCATALOG;
    if (!C) { if (window.NLL && NLL.loadCatalog) NLL.loadCatalog(); return '<p class="dimt">カタログを読み込み中…</p>'; }
    const recs = C.recorders || [];
    if (!recs.length) return '';
    const raidRe = { raid1: /RAID 1(?!0)/, raid5: /RAID 5/, raid6: /RAID 6/ }[T.raid];
    const rows = recs.map((x) => {
      const d = x.d, why = [];
      const ch = +d.max_ch, bw = +d.max_throughput_mbps, bays = +d.hdd_bays;
      if (d.max_ch && ch < R.cams) why.push(`台数 ${ch} ch`);
      if (d.max_throughput_mbps && bw < R.mbps) why.push(`受信帯域 ${bw} Mbps`);
      if (d.hdd_bays && bays < R.disks) why.push(`HDD ${bays} 台まで`);
      if (raidRe && !raidRe.test(d.raid || '')) why.push(`${T.raid.replace('raid', 'RAID ')} 非対応`);
      const unk = !d.max_throughput_mbps;
      return { x, why, unk };
    });
    const ok = rows.filter((r) => !r.why.length);
    return `<p class="dimt">台数・受信帯域・HDD の台数${raidRe ? '・RAID' : ''}で絞り込んだ結果（${ok.length} 機種）。HDD 1 台あたりの最大容量はカタログに書かれていないので、公式資料で確かめてください。</p>
      <ul class="tmatch">${ok.map((r) => `<li><b>${esc(r.x.maker)} ${esc(r.x.model)}</b>（${esc(r.x.d.max_ch)} ch・受信 ${r.unk ? '<span class="catw">⚠ 記載なし</span>' : esc(r.x.d.max_throughput_mbps) + ' Mbps'}・HDD ${esc(r.x.d.hdd_bays || '-')} 台）</li>`).join('') || '<li>条件を満たす機種はありません。台数を分けて録画機を 2 台にする、保存日数を短くする、などを考えます。</li>'}</ul>`;
  }
  function explain(R) {
    const x = R.rows[0];
    if (!x || x.br == null || isNaN(x.br)) return '<p>ビットレートを入れると、ここに計算の流れが数字つきで出ます。</p>';
    const g = x.g, mbs = x.br / 8, sec = x.r.sec;
    return `<ol class="texp">
      <li><b>ビットレート</b>は、カメラが 1 秒間に送るデータの量です。「${f1(x.br, 2)} Mbps」は、1 秒に ${f1(x.br, 2)} メガ（100 万）ビットという意味です。決める要素は、解像度（画素の数）・フレームレート（1 秒のコマ数）・圧縮方式（H.265 は H.264 より少なく済む）・画質の設定・映るものの動きと細かさ（人通り、木の揺れ、夜のざらつき）です。</li>
      <li><b>8 で割る</b>：通信の速さは「ビット」、HDD の容量は「バイト」で数えます。1 バイト＝8 ビットなので、${f1(x.br, 2)} ÷ 8 ＝ <b>${f1(mbs, 3)} MB／秒</b>（メガバイト）。</li>
      <li><b>1 日に録画する秒数</b>：${f1(sec / 3600, 2)} 時間 × 3,600 秒 ＝ ${f1(sec, 0)} 秒。</li>
      <li><b>1 台の 1 日分</b>：${f1(mbs, 3)} MB × ${f1(sec, 0)} 秒 ＝ ${f1(mbs * sec, 0)} MB ＝ <b>${f1(mbs * sec / 1000, 1)} GB</b>（1 GB＝1,000 MB）。</li>
      <li><b>台数分</b>：× ${f1(g.n, 0)} 台 ＝ ${f1(x.day / 1e9, 1)} GB／日${R.rows.length > 1 ? `（全グループの合計 ${f1(R.day / 1e9, 1)} GB／日）` : ''}。</li>
      <li><b>保存日数分</b>：× ${f1(T.days, 0)} 日 ＝ ${f1(R.raw / 1e12, 2)} TB（1 TB＝1,000 GB）。</li>
      <li><b>余裕</b>：映像の中身によってビットレートは目安より増えることがあるので、${f1(T.margin, 0)}％ を足して <b>${f1(R.tb, 2)} TB</b>。</li>
      <li><b>HDD の台数</b>：${f1(R.tb, 2)} TB ÷ ${T.hdd} TB ＝ ${f1(R.tb / T.hdd, 2)} → 切り上げて ${R.data} 台分。${T.raid === 'none' ? '' : T.raid === 'raid1' ? 'RAID 1 は同じ内容を 2 台に書くので × 2。' : T.raid === 'raid5' ? 'RAID 5 は 1 台分を復旧用の情報に使うので ＋1（3 台以上）。' : 'RAID 6 は 2 台分を復旧用の情報に使うので ＋2（4 台以上）。'}→ <b>${R.disks} 台</b>。</li>
    </ol>
    <p class="note">ここでは 10 進の単位（1 TB＝10<sup>12</sup> バイト。HDD の表示と同じ）で計算しています。パソコンは 2 進数で数えるため、1 TB の HDD が約 0.91 TB と表示されることがあります。録画の前後を少し長く残す設定（プリ・ポスト録画）や、音声の分は含めていません。</p>`;
  }
  function render(root, opts) {
    opts = opts || {};
    if (opts.prefill) { Object.assign(T, opts.prefill); }
    const R = calc();
    root.innerHTML = `<div class="lwrap tool">${opts.inSheet ? '' : '<h2>ツール：録画容量（HDD）の計算</h2>'}
      ${T.from ? `<p class="note">${esc(T.from)}</p>` : ''}
      <p class="dimt">カメラの台数・ビットレート・録画の方式と保存日数から、必要な HDD の容量と、録画機に必要なスペック（台数・受信帯域）を計算します。</p>
      <h3>カメラ</h3>${T.groups.map(groupHtml).join('')}
      <div class="btns"><button data-add="1">＋ カメラのグループを足す（設定が違うカメラ）</button></div>
      <h3>保存と HDD</h3>
      <div class="tgrid">
        <label>保存日数<span class="pair"><input type="number" min="1" step="1" inputmode="numeric" data-t="days" value="${esc(T.days)}"> 日</span></label>
        <label>余裕<span class="pair"><input type="number" min="0" step="1" inputmode="numeric" data-t="margin" value="${esc(T.margin)}"> ％</span></label>
        <label>HDD 1 台の容量（例）<select data-t="hdd">${HDD.map((v) => `<option value="${v}" ${+T.hdd === v ? 'selected' : ''}>${v} TB</option>`).join('')}</select></label>
        <label>RAID<select data-t="raid">${Object.entries(RAIDN).map(([k, t]) => `<option value="${k}" ${T.raid === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      </div>
      <div class="card tres"><h3>結果</h3>
        ${R.ok ? `<table class="tbl">
          <tr><th>録画機がつなぐカメラ</th><td><b>${R.cams} 台</b> → ${R.cams} ch 以上</td></tr>
          <tr><th>合計のビットレート</th><td><b>${f1(R.mbps, 2)} Mbps</b> → 録画機の受信帯域が ${f1(R.mbps, 2)} Mbps 以上</td></tr>
          <tr><th>1 日あたり</th><td>${f1(R.day / 1e9, 1)} GB</td></tr>
          <tr><th>${f1(T.days, 0)} 日分</th><td>${f1(R.raw / 1e12, 2)} TB</td></tr>
          <tr><th>余裕 ${f1(T.margin, 0)}％ を足す</th><td><b>${f1(R.tb, 2)} TB</b></td></tr>
          <tr><th>HDD（${T.hdd} TB）</th><td><b>${R.disks} 台</b>（${RAIDN[T.raid]}）</td></tr></table>
          <h4>条件を満たす録画機（カタログより）</h4>${recorderMatch(R)}` : '<p>すべてのグループにビットレートを入れると計算します。</p>'}
      </div>
      <details class="texpd" ${T.explainOpen ? 'open' : ''}><summary>計算の考え方（初めての方へ）</summary>${explain(R)}</details>
    </div>`;
    const re = () => render(root, Object.assign({}, opts, { prefill: null }));
    root.oninput = (e) => {
      const t = e.target, gi = t.closest('[data-g]');
      if (gi && t.dataset.k) { const g = T.groups[+gi.dataset.g]; g[t.dataset.k] = t.type === 'number' ? (t.value === '' ? '' : t.value) : t.value; }
      else if (t.dataset.t) T[t.dataset.t] = t.tagName === 'SELECT' && t.dataset.t !== 'raid' ? +t.value : t.value;
      else return;
      if (t.tagName === 'SELECT') { re(); return; }
      // 入力中は描き直さず、結果だけを入れ替える（入力欄のフォーカスを保つ）
      clearTimeout(root._tm); root._tm = setTimeout(() => { const y = window.scrollY, foc = document.activeElement, sel = foc && foc.dataset ? [foc.dataset.k, foc.dataset.t, foc.closest && foc.closest('[data-g]') ? foc.closest('[data-g]').dataset.g : null] : null; re(); window.scrollTo(0, y); if (sel) { const q = sel[0] ? `[data-g="${sel[2]}"] [data-k="${sel[0]}"]` : `[data-t="${sel[1]}"]`; const el = root.querySelector(q); if (el) { el.focus(); try { const v = el.value; el.setSelectionRange(v.length, v.length); } catch (er) { /* number は選択不可 */ } } } }, 500);
    };
    root.onclick = (e) => {
      const a = e.target.closest('[data-add]'); if (a) { T.groups.push(newGroup({ name: 'カメラ ' + (T.groups.length + 1) })); re(); return; }
      const d = e.target.closest('[data-del]'); if (d && T.groups.length > 1) { T.groups.splice(+d.dataset.del, 1); re(); }
    };
    const ex = root.querySelector('.texpd'); if (ex) ex.ontoggle = () => { T.explainOpen = ex.open; };
    if (!window.NLCATALOG && window.NLL && NLL.loadCatalog) { let n = 0; const w = () => { if (window.NLCATALOG) { if (root.isConnected) re(); } else if (++n < 20) setTimeout(w, 300); }; setTimeout(w, 300); }
  }
  window.NLTOOL = { render, calc, state: T, newGroup, BRT };
})();
