'use strict';
/* 教材レビュー（わかりやすさの評価）とレポート（SPEC §4.4）
 * 設問ごとに 3 段階で評価し、「ふつう」「わかりづらい」は原因（選択肢＋自由記述）を添える。
 * 記録は学習記録とは別のキー netlab.review.v1 に保存し、レポート画面で集計・書き出しする。 */
(function () {
  const KEY = 'netlab.review.v1';
  const VER = 'v3.1';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  // [[id|表示]] → 表示、[[id]] → 用語名、HTML タグを除く
  const plain = (t) => String(t == null ? '' : t)
    .replace(/\[\[([\w-]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([\w-]+)\]\]/g, (m, id) => (window.NLG && NLG.byId[id] ? NLG.byId[id].t : id))
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();

  const RATE = [
    { v: 3, t: 'わかりやすい', e: '😊' },
    { v: 2, t: 'ふつう', e: '😐' },
    { v: 1, t: 'わかりづらい', e: '😣' },
  ];
  const rateOf = (v) => RATE.find((r) => r.v === v) || RATE[1];
  // わかりづらさの原因。k = どの種類の設問で出すか（s 図解・t 操作課題・q 確認問題・p 練習問題）
  const CAUSES = [
    { id: 'term', t: '知らない用語が説明なしで出てきた', k: 'stqp' },
    { id: 'prereq', t: '前提の知識が足りない（前の内容とのつながりがわからない）', k: 'stqp' },
    { id: 'long', t: '説明の文章が長い・読みにくい', k: 'stqp' },
    { id: 'order', t: '説明の順番がわかりにくい・話が飛んでいる', k: 'st' },
    { id: 'fig', t: '図が何を表しているかわからない', k: 'st' },
    { id: 'howto', t: '操作のしかた（どこを押すか）がわからない', k: 'st' },
    { id: 'anim', t: 'アニメーションが速い・見落とした', k: 's' },
    { id: 'goal', t: '何をすれば達成なのかわからない', k: 't' },
    { id: 'qtext', t: '問題文の意味が取りにくい（何を聞かれているか）', k: 'qp' },
    { id: 'choice', t: '選択肢がまぎらわしい・違いがわからない', k: 'qp' },
    { id: 'exp', t: '解説を読んでも正解の理由がわからない', k: 'qp' },
    { id: 'calc', t: '計算の手順がわからない', k: 'tqp' },
    { id: 'jump', t: '難しすぎる（急にレベルが上がった）', k: 'stqp' },
    { id: 'why', t: '何のために学ぶのか（現場でどう役立つか）がわからない', k: 'stqp' },
    { id: 'wrong', t: '内容が正しくないと思う（誤り・矛盾）', k: 'stqp' },
    { id: 'ui', t: '表示が崩れている・文字が見切れている', k: 'stqp' },
    { id: 'other', t: 'その他（自由記述に書く）', k: 'stqp' },
  ];
  const KINDS = { scene: { k: 's', t: '図解' }, task: { k: 't', t: '操作課題' }, quiz: { k: 'q', t: '確認問題' }, practice: { k: 'p', t: '練習問題' } };

  let db = {};
  try { const j = JSON.parse(localStorage.getItem(KEY) || 'null'); if (j && typeof j === 'object') db = j; } catch (e) { /* 保存できない環境 */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { /* 無視 */ } };

  const draft = {}; // 入力途中（再描画しても消えないように）
  const items = {}; // 画面に出した設問の情報（id → item）

  // ---------- 設問の下に置くレビュー欄 ----------
  function bar(item) {
    items[item.id] = item;
    const r = db[item.id];
    const d = draft[item.id];
    const kind = KINDS[item.kind];
    if (r && !d) {
      const R = rateOf(r.rating);
      const cs = (r.causes || []).map((c) => (CAUSES.find((x) => x.id === c) || { t: c }).t);
      return `<div class="rv saved" data-rvid="${esc(item.id)}"><span class="rvh">レビュー済み：<b>${R.e} ${R.t}</b>${cs.length ? `（${esc(cs.join('、'))}）` : ''}${r.comment ? ` 「${esc(r.comment.length > 40 ? r.comment.slice(0, 40) + '…' : r.comment)}」` : ''}</span>
        <span class="rvb"><button data-rv="edit">直す</button><button data-rv="del">取り消す</button></span></div>`;
    }
    const cur = d ? d.rating : 0;
    const form = cur && cur < 3 ? `<div class="rvf">
        <div class="rvq">${cur === 1 ? 'どこがわかりづらかったですか？（当てはまるものをすべて）' : '少しでも気になった点があれば選んでください（任意）'}</div>
        <div class="rvc">${CAUSES.filter((c) => c.k.includes(kind.k)).map((c) => `<label><input type="checkbox" data-rvc="${c.id}" ${d.causes.includes(c.id) ? 'checked' : ''}> ${esc(c.t)}</label>`).join('')}</div>
        <textarea data-rvt rows="3" maxlength="1000" placeholder="具体的に教えてください（例：「デフォルトゲートウェイ」が何かわからないまま図が進んだ）">${esc(d.comment)}</textarea>
        ${d.err ? `<div class="rverr">${esc(d.err)}</div>` : ''}
        <div class="btns"><button data-rv="cancel">やめる</button><button class="pri" data-rv="save">レビューを保存</button></div></div>` : '';
    return `<div class="rv" data-rvid="${esc(item.id)}"><span class="rvh">この${kind.t}はわかりやすかった？</span>
      <span class="rvb">${RATE.map((R) => `<button data-rv="r${R.v}" class="${cur === R.v ? 'on' : ''}" aria-pressed="${cur === R.v}">${R.e} ${R.t}</button>`).join('')}</span>${form}</div>`;
  }

  function record(item, d) {
    db[item.id] = {
      id: item.id, kind: item.kind, lesson: item.lesson || '', li: item.li == null ? -1 : item.li, lessonTitle: item.lessonTitle || '',
      n: item.n || 0, title: item.title || '', text: item.text || '', extra: item.extra || '', result: item.result || '',
      rating: d.rating, causes: d.causes.slice(), comment: (d.comment || '').trim(), at: new Date().toISOString(), ver: VER,
    };
    save();
  }

  // クリックとチェック・入力の処理。処理したら true を返す
  function click(e) {
    const b = e.target.closest('[data-rv]');
    if (!b) return false;
    const box = b.closest('[data-rvid]');
    const id = box.dataset.rvid, item = items[id];
    if (!item) return true;
    const a = b.dataset.rv;
    if (a[0] === 'r') {
      const v = +a.slice(1);
      if (v === 3) { record(item, { rating: 3, causes: [], comment: '' }); delete draft[id]; toast('レビューを保存しました（わかりやすい）'); }
      else { const old = draft[id] || db[id] || {}; draft[id] = { rating: v, causes: (old.causes || []).slice(), comment: old.comment || '' }; }
    } else if (a === 'edit') {
      const r = db[id]; draft[id] = { rating: r.rating, causes: (r.causes || []).slice(), comment: r.comment || '' };
    } else if (a === 'del') {
      delete db[id]; delete draft[id]; save(); toast('レビューを取り消しました');
    } else if (a === 'cancel') {
      delete draft[id];
    } else if (a === 'save') {
      const d = draft[id];
      if (d.rating === 1 && !d.causes.length && !d.comment.trim()) { d.err = '原因を 1 つ以上選ぶか、自由記述に書いてください。'; }
      else if (d.causes.includes('other') && !d.comment.trim()) { d.err = '「その他」を選んだときは、自由記述に内容を書いてください。'; }
      else { record(item, d); delete draft[id]; toast('レビューを保存しました'); }
    }
    redraw(box, item);
    return true;
  }
  function input(e) {
    const box = e.target.closest('[data-rvid]');
    if (!box) return false;
    const d = draft[box.dataset.rvid];
    if (!d) return false;
    if (e.target.matches('[data-rvc]')) {
      const c = e.target.dataset.rvc;
      d.causes = d.causes.filter((x) => x !== c);
      if (e.target.checked) d.causes.push(c);
      d.err = '';
      const er = box.querySelector('.rverr'); if (er) er.remove();
    } else if (e.target.matches('[data-rvt]')) { d.comment = e.target.value; }
    return true;
  }
  function redraw(box, item) {
    const tmp = document.createElement('div');
    tmp.innerHTML = bar(item);
    const nb = tmp.firstElementChild;
    box.replaceWith(nb);
    const ta = nb.querySelector('textarea');
    if (ta && document.activeElement === document.body) { /* フォーカスは移さない */ }
  }
  const toast = (m) => window.NLtoast && window.NLtoast(m);

  // ---------- レポート ----------
  const ORDER = { scene: 0, task: 1, quiz: 2, practice: 3 };
  function list() {
    return Object.values(db).sort((a, b) => (a.li < 0 ? 999 : a.li) - (b.li < 0 ? 999 : b.li) || ORDER[a.kind] - ORDER[b.kind] || a.n - b.n || a.id.localeCompare(b.id));
  }
  const causeT = (c) => (CAUSES.find((x) => x.id === c) || { t: c }).t;
  function stats(rs) {
    const byR = { 1: 0, 2: 0, 3: 0 }; const byC = {}; const byL = {};
    rs.forEach((r) => {
      byR[r.rating]++;
      (r.causes || []).forEach((c) => { byC[c] = (byC[c] || 0) + 1; });
      const k = r.kind === 'practice' ? 'practice' : r.lesson;
      const L = (byL[k] = byL[k] || { li: r.kind === 'practice' ? 999 : r.li, t: r.kind === 'practice' ? '練習問題' : `レッスン ${r.li}：${r.lessonTitle}`, n: 0, r1: 0, r2: 0, r3: 0 });
      L.n++; L['r' + r.rating]++;
    });
    return { byR, byC, byL: Object.values(byL).sort((a, b) => a.li - b.li) };
  }
  const where = (r) => r.kind === 'practice' ? `練習問題「${r.lessonTitle}」` : `レッスン ${r.li}「${r.lessonTitle}」 ${KINDS[r.kind].t}${r.kind === 'task' ? '' : ' ' + r.n}`;

  function markdown() {
    const rs = list(), s = stats(rs);
    const L = [];
    L.push('# NETWORK LAB 教材レビューレポート', '');
    L.push(`- 書き出し日時：${new Date().toLocaleString('ja-JP')}`, `- 教材の版：${VER}`, `- レビュー件数：${rs.length}（わかりやすい ${s.byR[3]} ／ ふつう ${s.byR[2]} ／ わかりづらい ${s.byR[1]}）`, `- 画面幅：${window.innerWidth} px`, '');
    L.push('## 原因の集計', '');
    const cs = Object.entries(s.byC).sort((a, b) => b[1] - a[1]);
    if (cs.length) cs.forEach(([c, n]) => L.push(`- ${causeT(c)}：${n} 件`)); else L.push('- （なし）');
    L.push('', '## レッスン別', '', '| レッスン | 件数 | わかりやすい | ふつう | わかりづらい |', '|---|---|---|---|---|');
    s.byL.forEach((x) => L.push(`| ${x.t} | ${x.n} | ${x.r3} | ${x.r2} | ${x.r1} |`));
    L.push('', '## 個別のレビュー（わかりづらい → ふつう → わかりやすい の順）', '');
    [1, 2, 3].forEach((v) => rs.filter((r) => r.rating === v).forEach((r) => {
      L.push(`### ${rateOf(r.rating).t}｜${where(r)}`, '');
      L.push(`- ID：\`${r.id}\``);
      if (r.title) L.push(`- 見出し：${r.title}`);
      L.push(`- 内容：${r.text}`);
      if (r.extra) L.push(`- ${r.extra}`);
      if (r.result) L.push(`- 回答：${r.result}`);
      if (r.causes && r.causes.length) L.push(`- 原因：${r.causes.map(causeT).join('／')}`);
      if (r.comment) L.push(`- 自由記述：${r.comment.replace(/\n+/g, ' ')}`);
      L.push(`- 日時：${new Date(r.at).toLocaleString('ja-JP')}`, '');
    }));
    return L.join('\n');
  }
  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function copy(text) {
    const done = () => toast('レポートをコピーしました');
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
    function fallback() { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); done(); } catch (e) { toast('コピーできませんでした。ダウンロードを使ってください'); } t.remove(); }
  }

  const RP = { f: 'all', clear: false };
  function renderReport(el, ctx) {
    const all = list(), s = stats(all);
    const rs = RP.f === 'all' ? all : all.filter((r) => r.rating === +RP.f);
    const max = Math.max(1, ...Object.values(s.byC));
    const stamp = new Date().toISOString().slice(0, 10);
    el.innerHTML = `<div class="lwrap rvrep"><div class="lhead"><button data-rp="back">← 基礎ドリル</button><b>教材レビューレポート</b></div>
      <p class="dimt">レッスンの図解・操作課題・確認問題と練習問題の下にある「この〜はわかりやすかった？」で付けた評価の一覧です。記録はこの端末のこのブラウザだけに保存されます。改善に使うときは、下のボタンで書き出して渡してください。</p>
      <div class="btns"><button class="pri" data-rp="copy" ${all.length ? '' : 'disabled'}>Markdown をコピー</button><button data-rp="md" ${all.length ? '' : 'disabled'}>Markdown を保存</button><button data-rp="json" ${all.length ? '' : 'disabled'}>JSON を保存</button>
        <button data-rp="clear" class="${RP.clear ? 'danger' : ''}" ${all.length ? '' : 'disabled'}>${RP.clear ? '本当に全部消す（もう一度押す）' : 'レビューを全部消す'}</button></div>
      <div class="rvsum">${RATE.map((R) => `<div class="rvk r${R.v}"><span>${R.e} ${R.t}</span><b>${s.byR[R.v]}</b></div>`).join('')}<div class="rvk"><span>合計</span><b>${all.length}</b></div></div>
      ${all.length ? `<div class="card"><h3>わかりづらさの原因</h3>${Object.keys(s.byC).length ? `<div class="rvbars">${Object.entries(s.byC).sort((a, b) => b[1] - a[1]).map(([c, n]) => `<div class="rvbar"><span class="l">${esc(causeT(c))}</span><span class="g"><i style="width:${(n / max) * 100}%"></i></span><b>${n}</b></div>`).join('')}</div>` : '<p class="dimt">原因が選ばれたレビューはまだありません。</p>'}</div>
      <div class="card"><h3>レッスン別</h3><div class="rvtw"><table class="rvt"><thead><tr><th>レッスン</th><th>件数</th><th>😊 わかりやすい</th><th>😐 ふつう</th><th>😣 わかりづらい</th></tr></thead><tbody>${s.byL.map((x) => `<tr><td>${esc(x.t)}</td><td>${x.n}</td><td>${x.r3}</td><td>${x.r2}</td><td class="${x.r1 ? 'bad' : ''}">${x.r1}</td></tr>`).join('')}</tbody></table></div></div>
      <div class="card"><h3>個別のレビュー</h3><div class="btns rvfil">${[['all', 'すべて'], ['1', '😣 わかりづらい'], ['2', '😐 ふつう'], ['3', '😊 わかりやすい']].map(([k, t]) => `<button data-rpf="${k}" class="${RP.f === k ? 'on' : ''}">${t}</button>`).join('')}</div>
        ${rs.length ? rs.map((r) => `<div class="rvi r${r.rating}"><div class="rvih"><b>${rateOf(r.rating).e} ${rateOf(r.rating).t}</b><span>${esc(where(r))}</span>${r.kind === 'practice' ? '' : `<button data-rpo="${esc(r.id)}">開く</button>`}</div>
          ${r.title ? `<div class="rvit">${esc(r.title)}</div>` : ''}<div class="rvtx">${esc(r.text)}</div>${r.extra ? `<div class="rvtx dimt">${esc(r.extra)}</div>` : ''}${r.result ? `<div class="rvtx dimt">回答：${esc(r.result)}</div>` : ''}
          ${r.causes && r.causes.length ? `<div class="rvcs">${r.causes.map((c) => `<span>${esc(causeT(c))}</span>`).join('')}</div>` : ''}${r.comment ? `<div class="rvcm">${esc(r.comment)}</div>` : ''}<div class="rvat">${esc(new Date(r.at).toLocaleString('ja-JP'))}　ID ${esc(r.id)}</div></div>`).join('') : '<p class="dimt">該当するレビューはありません。</p>'}</div>`
      : '<div class="card"><p>まだレビューがありません。レッスンを進めながら、各設問の下のボタンで評価してください。</p></div>'}</div>`;
    el.onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.rp === 'back') { RP.clear = false; ctx.back(); return; }
      if (b.dataset.rp === 'copy') copy(markdown());
      if (b.dataset.rp === 'md') download(`network_lab_review_${stamp}.md`, markdown(), 'text/markdown');
      if (b.dataset.rp === 'json') download(`network_lab_review_${stamp}.json`, JSON.stringify({ app: 'NETWORK LAB', ver: VER, exported: new Date().toISOString(), causes: CAUSES.map(({ id, t }) => ({ id, t })), reviews: list() }, null, 2), 'application/json');
      if (b.dataset.rp === 'clear') { if (RP.clear) { db = {}; save(); RP.clear = false; toast('レビューを全部消しました'); } else { RP.clear = true; } renderReport(el, ctx); return; }
      if (b.dataset.rpf) { RP.f = b.dataset.rpf; renderReport(el, ctx); return; }
      if (b.dataset.rpo) { el.onclick = null; ctx.open(db[b.dataset.rpo]); return; }
      if (RP.clear && b.dataset.rp !== 'clear') { RP.clear = false; renderReport(el, ctx); }
    };
  }

  window.NLREV = { bar, click, input, renderReport, markdown, plain, count: () => Object.keys(db).length, CAUSES, KINDS, _db: () => db };
})();
