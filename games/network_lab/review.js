'use strict';
/* 教材レビュー（わかりづらい点の報告）とレポート（SPEC §4.4）
 * 改善のための仕組みなので、わかりづらかった設問だけを、原因（選択肢＋自由記述）つきで報告する。
 * 記録は学習記録とは別のキー netlab.review.v1 に保存し、レポート画面で集計・書き出しする。 */
(function () {
  const KEY = 'netlab.review.v1';
  // 教材の版は、index.html の読み込みの版番号（?v=…）から取る（書き換え忘れを防ぐ）
  const VER = (() => { try { const m = /[?&]v=([\d.]+)/.exec((document.querySelector('script[src*="review.js"]') || {}).src || ''); return m ? 'v' + m[1] : 'v?'; } catch (e) { return 'v?'; } })();
  const REPO = 'iswyuki5279-sys/MY-APP';
  const LABEL = 'network-lab-review';
  const ARCH_KEY = 'netlab.review.arch.v1';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  // [[id|表示]] → 表示、[[id]] → 用語名、HTML タグを除く
  const plain = (t) => String(t == null ? '' : t)
    .replace(/\[\[([\w-]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([\w-]+)\]\]/g, (m, id) => (window.NLG && NLG.byId[id] ? NLG.byId[id].t : id))
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();

  // わかりづらさの原因。k = どの種類の設問で出すか（s 図解・t 操作課題・q 確認問題・p 練習問題）
  const CAUSES = [
    { id: 'term', t: '知らない用語が説明なしで出てきた', k: 'stqp' },
    { id: 'prereq', t: '前提の知識が足りない（前の内容とのつながりがわからない）', k: 'stqp' },
    { id: 'long', t: '説明の文章が長い・読みにくい', k: 'stqp' },
    { id: 'order', t: '説明の順番がわかりにくい・話が飛んでいる', k: 'st' },
    { id: 'fig', t: '図が何を表しているかわからない', k: 'st' },
    { id: 'howto', t: '操作のしかた（どこを押すか）がわからない', k: 'st' },
    { id: 'video', t: '動画（▶ で再生する動き）の内容がわかりづらい', k: 'st' },
    { id: 'anim', t: '動画が速い・見落とした', k: 'st' },
    { id: 'nointer', t: '操作（タップ・切り替えなど）に意味を感じない', k: 'st' },
    { id: 'goal', t: '何をすれば達成なのかわからない', k: 't' },
    { id: 'qtext', t: '問題文の意味が取りにくい（何を聞かれているか）', k: 'qp' },
    { id: 'choice', t: '選択肢がまぎらわしい・違いがわからない', k: 'qp' },
    { id: 'exp', t: '解説を読んでも正解の理由がわからない', k: 'qp' },
    { id: 'calc', t: '計算の手順がわからない', k: 'tqp' },
    { id: 'jump', t: '難しすぎる（急にレベルが上がった）', k: 'stqp' },
    { id: 'why', t: '何のために学ぶのか（現場でどう役立つか）がわからない', k: 'stqp' },
    { id: 'wrong', t: '内容が正しくないと思う（誤り・矛盾）', k: 'stqp' },
    { id: 'ui', t: '表示が崩れている・文字が見切れている', k: 'stqp' },
    { id: 'vague', t: '説明・動画が大ざっぱで、具体的に何が起きているかわからない', k: 'stqp' },
    { id: 'spoon', t: 'ヒントや例で答えがわかってしまう（考える余地がない）', k: 'tqp' },
    { id: 'other', t: 'その他（自由記述に書く）', k: 'stqp' },
  ];
  const causeT = (c) => (CAUSES.find((x) => x.id === c) || { t: c }).t;
  // その設問で多そうな原因（最初から見せる）。残りはドロップダウンから追加する（SPEC §4.4）
  const CALC_LES = ['bits', 'mask', 'route', 'sntp'];
  const CALC_TH = ['b2d', 'd2b', 'mask', 'same', 'calc', 'lpm', 'ttl', 'sntp'];
  function topCauses(item) {
    let t;
    if (item.kind === 'scene') t = ({ play: ['video', 'anim', 'vague', 'fig'], tap: ['nointer', 'fig', 'why', 'vague'], choose: ['fig', 'prereq', 'vague', 'howto'], toggle: ['nointer', 'fig', 'vague', 'howto'], custom: ['howto', 'fig', 'nointer', 'vague'] })[item.act] || ['fig', 'vague', 'long', 'prereq'];
    else if (item.kind === 'task') t = ['goal', 'howto', 'spoon', 'prereq'].concat(CALC_LES.includes(item.lesson) ? ['calc'] : []);
    else if (item.kind === 'quiz') t = ['qtext', 'choice', 'exp', 'prereq'];
    else t = [CALC_TH.includes(item.lesson) ? 'calc' : 'qtext', 'exp', 'choice', 'spoon'];
    if (item.hasTerm || item.kind === 'quiz') t = ['term'].concat(t);
    const k = KINDS[item.kind].k;
    return [...new Set(t)].filter((c) => CAUSES.some((x) => x.id === c && x.k.includes(k))).slice(0, 5);
  }
  const KINDS = { scene: { k: 's', t: '図解' }, task: { k: 't', t: '操作課題' }, quiz: { k: 'q', t: '確認問題' }, practice: { k: 'p', t: '練習問題' }, sim: { k: 'm', t: 'シミュレーション' } };

  let db = {};
  try { const j = JSON.parse(localStorage.getItem(KEY) || 'null'); if (j && typeof j === 'object') db = j; } catch (e) { /* 保存できない環境 */ }
  // v3.1 の「わかりやすい」「ふつう」の記録は使わないので取り除く
  Object.keys(db).forEach((k) => { if (db[k].rating && db[k].rating !== 1) delete db[k]; else delete db[k].rating; });
  let arch = {};
  try { const j = JSON.parse(localStorage.getItem(ARCH_KEY) || 'null'); if (j && typeof j === 'object') arch = j; } catch (e) { /* 無視 */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); localStorage.setItem(ARCH_KEY, JSON.stringify(arch)); } catch (e) { /* 無視 */ } };

  // ---------- 対応済みのアーカイブ（SPEC §4.4） ----------
  // 修正が終わった報告は reviews/resolved.json に「ID」と「この日時より前の記録」を載せて公開する。
  // 読み込んだとき、当てはまる手元の報告をアーカイブへ移す（新しく出した同じ設問の報告は残る）。
  function applyResolved(entries) {
    let n = 0;
    for (const e of entries || []) {
      const r = db[e.id];
      if (!r || !e.before || new Date(r.at) > new Date(e.before)) continue;
      arch[r.id + '@' + r.at] = Object.assign({}, r, { resolved: { before: e.before, ver: e.ver || '', note: e.note || '', issue: e.issue || null } });
      delete db[e.id]; n++;
    }
    if (n) { save(); toast(`✓ 対応済みの報告 ${n} 件をアーカイブしました`); }
    return n;
  }
  if (/^https?:/.test(location.protocol)) {
    fetch(`./reviews/resolved.json?t=${Date.now()}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j) applyResolved(j.resolved); }).catch(() => { /* オフラインなど */ });
  }

  const draft = {}; // 入力途中（再描画しても消えないように）
  const items = {}; // 画面に出した設問の情報（id → item）

  // ---------- 設問の下に置くレビュー欄 ----------
  function bar(item) {
    items[item.id] = item;
    const r = db[item.id];
    const d = draft[item.id];
    const kind = KINDS[item.kind];
    if (r && !d) {
      const cs = (r.causes || []).map(causeT);
      return `<div class="rv saved" data-rvid="${esc(item.id)}"><span class="rvh">📝 報告済み${cs.length ? `：${esc(cs.join('、'))}` : ''}${r.comment ? ` 「${esc(r.comment.length > 40 ? r.comment.slice(0, 40) + '…' : r.comment)}」` : ''}</span>
        <span class="rvb"><button data-rv="edit">直す</button><button data-rv="del">取り消す</button></span></div>`;
    }
    // 何も選んでいないときも、よくある原因はそのまま見せる（ボタンを挟まない）。選ぶと自由記述と保存が開く
    const open = !!d;
    const dd = d || { causes: [], comment: '' };
    const top = topCauses(item);
    const extra = dd.causes.filter((c) => !top.includes(c));
    const rest = CAUSES.filter((c) => c.k.includes(kind.k) && !top.includes(c.id) && !dd.causes.includes(c.id));
    return `<div class="rv" data-rvid="${esc(item.id)}"><div class="rvf">
        <div class="rvq">📝 この${kind.t}でわかりづらかったところは？${open ? '（当てはまるものをすべて）' : '<span class="dimt">（当てはまるものがあれば選んでください）</span>'}</div>
        <div class="rvc">${top.map((id) => `<label><input type="checkbox" data-rvc="${id}" ${dd.causes.includes(id) ? 'checked' : ''}> ${esc(causeT(id))}</label>`).join('')}</div>
        ${extra.length ? `<div class="rvchips">${extra.map((id) => `<span class="rvchip">${esc(causeT(id))}<button data-rv="x:${id}" aria-label="外す">✕</button></span>`).join('')}</div>` : ''}
        ${rest.length ? `<select data-rvsel class="rvsel"><option value="">＋ ほかの原因を選んで追加（${rest.length}）</option>${rest.map((c) => `<option value="${c.id}">${esc(c.t)}</option>`).join('')}</select>` : ''}
        ${open ? `<textarea data-rvt rows="3" maxlength="1000" placeholder="具体的に教えてください（例：「デフォルトゲートウェイ」が何かわからないまま図が進んだ）">${esc(dd.comment)}</textarea>
        ${dd.err ? `<div class="rverr">${esc(dd.err)}</div>` : ''}
        <div class="btns"><button data-rv="cancel">やめる</button><button class="pri" data-rv="save">報告を保存</button></div>` : ''}</div></div>`;
  }

  function record(item, d) {
    db[item.id] = {
      id: item.id, kind: item.kind, lesson: item.lesson || '', li: item.li == null ? -1 : item.li, lessonTitle: item.lessonTitle || '',
      n: item.n || 0, title: item.title || '', text: item.text || '', extra: item.extra || '', result: item.result || '',
      causes: d.causes.slice(), comment: (d.comment || '').trim(), at: new Date().toISOString(), ver: VER,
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
    if (a === 'open') {
      draft[id] = { causes: [], comment: '' };
    } else if (a === 'edit') {
      const r = db[id]; draft[id] = { causes: (r.causes || []).slice(), comment: r.comment || '' };
    } else if (a === 'del') {
      delete db[id]; delete draft[id]; save(); toast('報告を取り消しました');
    } else if (a.startsWith('x:')) {
      const d = draft[id]; d.causes = d.causes.filter((c) => c !== a.slice(2));
    } else if (a === 'cancel') {
      delete draft[id];
    } else if (a === 'save') {
      const d = draft[id];
      if (!d.causes.length && !d.comment.trim()) { d.err = '原因を 1 つ以上選ぶか、自由記述に書いてください。'; }
      else if (d.causes.includes('other') && !d.comment.trim()) { d.err = '「その他」を選んだときは、自由記述に内容を書いてください。'; }
      else { record(item, d); delete draft[id]; toast('報告を保存しました。ありがとうございます'); }
    }
    redraw(box, item);
    return true;
  }
  function input(e) {
    const box = e.target.closest('[data-rvid]');
    if (!box) return false;
    const fresh = !draft[box.dataset.rvid];
    if (fresh && !(e.type === 'change' && (e.target.matches('[data-rvc]') || (e.target.matches('[data-rvsel]') && e.target.value)))) return false;
    const d = draft[box.dataset.rvid] || (draft[box.dataset.rvid] = { causes: [], comment: '' });
    if (e.target.matches('[data-rvc]')) {
      const c = e.target.dataset.rvc;
      d.causes = d.causes.filter((x) => x !== c);
      if (e.target.checked) d.causes.push(c);
      d.err = '';
      const er = box.querySelector('.rverr'); if (er) er.remove();
      if (fresh) redraw(box, items[box.dataset.rvid]);
    } else if (e.target.matches('[data-rvt]')) { d.comment = e.target.value; }
    else if (e.target.matches('[data-rvsel]') && e.type === 'change' && e.target.value) {
      const c = e.target.value;
      if (!d.causes.includes(c)) d.causes.push(c);
      d.err = '';
      const item = items[box.dataset.rvid];
      redraw(box, item);
      if (c === 'other') { const ta = document.querySelector(`[data-rvid="${CSS.escape(box.dataset.rvid)}"] textarea`); if (ta) ta.focus(); }
    }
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
  const ORDER = { scene: 0, task: 1, quiz: 2, practice: 3, sim: 4 };
  const archList = () => Object.values(arch).sort((a, b) => (b.resolved.before || '').localeCompare(a.resolved.before || ''));
  function list() {
    return Object.values(db).sort((a, b) => (a.li < 0 ? 999 : a.li) - (b.li < 0 ? 999 : b.li) || ORDER[a.kind] - ORDER[b.kind] || a.n - b.n || a.id.localeCompare(b.id));
  }
  function stats(rs) {
    const byC = {}; const byL = {}; const byK = { scene: 0, task: 0, quiz: 0, practice: 0, sim: 0 };
    rs.forEach((r) => {
      byK[r.kind]++;
      (r.causes || []).forEach((c) => { byC[c] = (byC[c] || 0) + 1; });
      const k = r.kind === 'practice' ? 'P:' + r.lesson : r.kind === 'sim' ? 'S:' + r.lesson : r.lesson;
      const L = (byL[k] = byL[k] || { li: r.kind === 'practice' ? 999 : r.li, t: r.kind === 'practice' ? `練習問題：${r.lessonTitle}` : r.kind === 'sim' ? `シミュレーション：${r.lessonTitle}` : `レッスン ${r.li}：${r.lessonTitle}`, n: 0, scene: 0, task: 0, quiz: 0, practice: 0, sim: 0 });
      L.n++; L[r.kind]++;
    });
    return { byC, byK, byL: Object.values(byL).sort((a, b) => a.li - b.li || a.t.localeCompare(b.t)) };
  }
  const where = (r) => r.kind === 'sim' ? `シミュレーション「${r.lessonTitle}」` : r.kind === 'practice' ? `練習問題「${r.lessonTitle}」` : `レッスン ${r.li}「${r.lessonTitle}」 ${KINDS[r.kind].t}${r.kind === 'task' ? '' : ' ' + r.n}`;

  function markdown() {
    const rs = list(), s = stats(rs);
    const L = [];
    L.push('# NETWORK LAB 教材レビューレポート（わかりづらい点の報告）', '');
    L.push('> 修正する人へ：対応が終わった報告は `games/network_lab/reviews/resolved.json` に ID と「記録日時（ISO）」以降の時刻を `before` として追記してください。利用者の端末で自動的にアーカイブされます。', '');
    L.push(`- 書き出し日時：${new Date().toLocaleString('ja-JP')}`, `- 教材の版：${VER}`, `- 報告件数：${rs.length}（図解 ${s.byK.scene} ／ 操作課題 ${s.byK.task} ／ 確認問題 ${s.byK.quiz} ／ 練習問題 ${s.byK.practice} ／ シミュレーション ${s.byK.sim}）`, `- 画面幅：${window.innerWidth} px`, '');
    L.push('## 原因の集計', '');
    const cs = Object.entries(s.byC).sort((a, b) => b[1] - a[1]);
    if (cs.length) cs.forEach(([c, n]) => L.push(`- ${causeT(c)}：${n} 件`)); else L.push('- （なし）');
    L.push('', '## レッスン別', '', '| レッスン | 件数 | 図解 | 操作課題 | 確認問題 | 練習問題 | シミュレーション |', '|---|---|---|---|---|---|---|');
    s.byL.forEach((x) => L.push(`| ${x.t} | ${x.n} | ${x.scene} | ${x.task} | ${x.quiz} | ${x.practice} | ${x.sim} |`));
    L.push('', '## 個別の報告（カリキュラム順）', '');
    rs.forEach((r) => {
      L.push(`### ${where(r)}`, '');
      L.push(`- ID：\`${r.id}\``);
      if (r.title) L.push(`- 見出し：${r.title}`);
      L.push(`- 内容：${r.text}`);
      if (r.extra) L.push(`- ${r.extra}`);
      if (r.result) L.push(`- 回答：${r.result}`);
      if (r.causes && r.causes.length) L.push(`- 原因：${r.causes.map(causeT).join('／')}`);
      if (r.comment) L.push(`- 自由記述：${r.comment.replace(/\n+/g, ' ')}`);
      L.push(`- 日時：${new Date(r.at).toLocaleString('ja-JP')}（記録日時 ISO：\`${r.at}\`）`, '');
    });
    return L.join('\n');
  }
  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function copy(text, quiet) {
    const done = () => { if (!quiet) toast('レポートをコピーしました'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
    function fallback() { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); done(); } catch (e) { toast('コピーできませんでした。ダウンロードを使ってください'); } t.remove(); }
  }

  // GitHub の Issue として送る（静的なサイトなのでサーバへ直接保存はできない。下書きを開き、送信は利用者が押す）
  function sendGitHub() {
    const rs = list();
    if (!rs.length) { toast('送る報告がありません'); return; }
    const md = markdown();
    const title = `NETWORK LAB 教材レビュー ${new Date().toLocaleDateString('ja-JP')}（${rs.length} 件）`;
    const base = `https://github.com/${REPO}/issues/new?labels=${encodeURIComponent(LABEL)}&title=${encodeURIComponent(title)}`;
    let url = `${base}&body=${encodeURIComponent(md)}`, viaClip = false;
    if (url.length > 7000) { // URL に入りきらないときは、クリップボード経由で貼ってもらう
      viaClip = true;
      copy(md, true);
      url = `${base}&body=${encodeURIComponent('<!-- この下に、コピーされたレビュー（' + rs.length + ' 件）の Markdown を貼り付けてから「Submit new issue」を押してください。この行は送信後の画面には表示されません -->\n\n')}`;
    }
    window.open(url, '_blank', 'noopener');
    const now = new Date().toISOString();
    rs.forEach((r) => { r.sent = now; });
    save();
    toast(viaClip ? '📋 レビューをコピーしました。開いた GitHub の画面に貼り付けて送信してください' : '📤 GitHub の画面を開きました。「Submit new issue」を押すと送信されます');
  }

  const RP = { f: 'all', clear: false, aclear: false };
  function renderReport(el, ctx) {
    const all = list(), s = stats(all);
    const rs = RP.f === 'all' ? all : all.filter((r) => r.kind === RP.f);
    const max = Math.max(1, ...Object.values(s.byC));
    const stamp = new Date().toISOString().slice(0, 10);
    el.innerHTML = `<div class="lwrap rvrep"><div class="lhead"><button data-rp="back">← レッスン</button><b>教材レビューレポート</b></div>
      <p class="dimt">各設問の下の「📝」と、シミュレーションの「📝 報告」で付けた報告の一覧です。記録はこの端末のこのブラウザに保存されます。「レビューを送る」で GitHub に送ると、改善のときにそれを元に直します。直し終わった報告は、次に開いたとき自動でアーカイブされます。</p>
      <div class="btns"><button class="pri" data-rp="send" ${all.length ? '' : 'disabled'}>📤 レビューを送る（GitHub）</button><button data-rp="copy" ${all.length ? '' : 'disabled'}>Markdown をコピー</button><button data-rp="md" ${all.length ? '' : 'disabled'}>Markdown を保存</button><button data-rp="json" ${all.length ? '' : 'disabled'}>JSON を保存</button>
        <button data-rp="clear" class="${RP.clear ? 'danger' : ''}" ${all.length ? '' : 'disabled'}>${RP.clear ? '本当に全部消す（もう一度押す）' : '報告を全部消す'}</button></div>
      <div class="rvsum">${Object.keys(KINDS).map((k) => `<div class="rvk"><span>${KINDS[k].t}</span><b>${s.byK[k]}</b></div>`).join('')}</div>
      ${all.length ? `<div class="card"><h3>わかりづらさの原因（全 ${all.length} 件）</h3>${Object.keys(s.byC).length ? `<div class="rvbars">${Object.entries(s.byC).sort((a, b) => b[1] - a[1]).map(([c, n]) => `<div class="rvbar"><span class="l">${esc(causeT(c))}</span><span class="g"><i style="width:${(n / max) * 100}%"></i></span><b>${n}</b></div>`).join('')}</div>` : '<p class="dimt">原因が選ばれた報告はまだありません。</p>'}</div>
      <div class="card"><h3>レッスン別</h3><div class="rvtw"><table class="rvt"><thead><tr><th>レッスン</th><th>件数</th><th>図解</th><th>操作課題</th><th>確認問題</th><th>練習問題</th><th>シミュ</th></tr></thead><tbody>${s.byL.map((x) => `<tr><td>${esc(x.t)}</td><td class="bad">${x.n}</td><td>${x.scene}</td><td>${x.task}</td><td>${x.quiz}</td><td>${x.practice}</td><td>${x.sim}</td></tr>`).join('')}</tbody></table></div></div>
      <div class="card"><h3>個別の報告</h3><div class="btns rvfil">${[['all', 'すべて'], ...Object.keys(KINDS).map((k) => [k, KINDS[k].t])].map(([k, t]) => `<button data-rpf="${k}" class="${RP.f === k ? 'on' : ''}">${t}</button>`).join('')}</div>
        ${rs.length ? rs.map((r) => `<div class="rvi"><div class="rvih"><b>${esc(where(r))}</b><span></span>${r.kind === 'practice' || r.kind === 'sim' ? '' : `<button data-rpo="${esc(r.id)}">開く</button>`}</div>
          ${r.title ? `<div class="rvit">${esc(r.title)}</div>` : ''}<div class="rvtx">${esc(r.text)}</div>${r.extra ? `<div class="rvtx dimt">${esc(r.extra)}</div>` : ''}${r.result ? `<div class="rvtx dimt">回答：${esc(r.result)}</div>` : ''}
          ${r.causes && r.causes.length ? `<div class="rvcs">${r.causes.map((c) => `<span>${esc(causeT(c))}</span>`).join('')}</div>` : ''}${r.comment ? `<div class="rvcm">${esc(r.comment)}</div>` : ''}<div class="rvat">${esc(new Date(r.at).toLocaleString('ja-JP'))}　ID ${esc(r.id)}${r.sent ? `　<span class="sent">送信済み ${esc(new Date(r.sent).toLocaleString('ja-JP'))}</span>` : ''}</div></div>`).join('') : '<p class="dimt">該当する報告はありません。</p>'}</div>`
      : '<div class="card"><p>未対応の報告はありません。レッスンを進めながら、わかりづらいところがあれば各設問の下の「📝」から選んでください。</p></div>'}
      ${archList().length ? `<details class="card rvarch"><summary>アーカイブ（対応済み ${archList().length} 件）</summary>${archList().map((r) => `<div class="rvi done"><div class="rvih"><b>${esc(where(r))}</b></div><div class="rvtx dimt">${esc((r.causes || []).map(causeT).join('／'))}${r.comment ? '　「' + esc(r.comment) + '」' : ''}</div><div class="rvat">対応：${esc(r.resolved.ver || '')} ${esc(r.resolved.note || '')}${r.resolved.issue ? `（Issue #${esc(r.resolved.issue)}）` : ''}</div></div>`).join('')}<div class="btns"><button data-rp="aclear" class="${RP.aclear ? 'danger' : ''}">${RP.aclear ? '本当にアーカイブを消す（もう一度押す）' : 'アーカイブを消す'}</button></div></details>` : ''}</div>`;
    el.onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.rp === 'back') { RP.clear = false; ctx.back(); return; }
      if (b.dataset.rp === 'send') { sendGitHub(); renderReport(el, ctx); return; }
      if (b.dataset.rp === 'aclear') { if (RP.aclear) { arch = {}; save(); RP.aclear = false; toast('アーカイブを消しました'); } else RP.aclear = true; renderReport(el, ctx); return; }
      if (b.dataset.rp === 'copy') copy(markdown());
      if (b.dataset.rp === 'md') download(`network_lab_review_${stamp}.md`, markdown(), 'text/markdown');
      if (b.dataset.rp === 'json') download(`network_lab_review_${stamp}.json`, JSON.stringify({ app: 'NETWORK LAB', ver: VER, exported: new Date().toISOString(), causes: CAUSES.map(({ id, t }) => ({ id, t })), reviews: list() }, null, 2), 'application/json');
      if (b.dataset.rp === 'clear') { if (RP.clear) { db = {}; save(); RP.clear = false; toast('報告を全部消しました'); } else { RP.clear = true; } renderReport(el, ctx); return; }
      if (b.dataset.rpf) { RP.f = b.dataset.rpf; renderReport(el, ctx); return; }
      if (b.dataset.rpo) { el.onclick = null; ctx.open(db[b.dataset.rpo]); return; }
      if (RP.clear && b.dataset.rp !== 'clear') { RP.clear = false; renderReport(el, ctx); }
    };
  }

  // シミュレーションの報告（自由記述のみ。SPEC §4.4）。ctx = { scn, title, li, text, extra }
  function simDialog(ctx) {
    let dlg = document.getElementById('rvDlg');
    if (!dlg) { dlg = document.createElement('div'); dlg.id = 'rvDlg'; dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true'); document.body.appendChild(dlg); }
    dlg.innerHTML = `<div class="box"><h3>📝 シミュレーションについて報告</h3>
      <div class="ctx">${esc(ctx.title)}${ctx.extra ? '<br>' + esc(ctx.extra) : ''}</div>
      <textarea id="rvDlgT" maxlength="1000" placeholder="わかりづらかった点・おかしな動き・直してほしいところを自由に書いてください（例：ルータを選んでも NAT の欄が見つからなかった）"></textarea>
      <div class="rverr" id="rvDlgE" hidden></div>
      <div class="btns"><button data-d="cancel">やめる</button><button class="pri" data-d="save">報告を保存</button></div></div>`;
    dlg.hidden = false;
    const ta = dlg.querySelector('textarea'); setTimeout(() => ta.focus(), 30);
    ta.oninput = () => { dlg.querySelector('#rvDlgE').hidden = true; };
    const close = () => { dlg.hidden = true; dlg.onclick = null; };
    dlg.onclick = (e) => {
      if (e.target === dlg) { if (!ta.value.trim()) close(); return; }
      const b = e.target.closest('[data-d]'); if (!b) return;
      if (b.dataset.d === 'cancel') { close(); return; }
      const c = ta.value.trim();
      if (!c) { const er = dlg.querySelector('#rvDlgE'); er.textContent = '内容を書いてください'; er.hidden = false; return; }
      record({ id: `S:${ctx.scn}:${Date.now().toString(36)}`, kind: 'sim', lesson: ctx.scn, li: 900 + (ctx.li || 0), lessonTitle: ctx.title, text: ctx.text || '', extra: ctx.extra || '' }, { causes: [], comment: c });
      close(); toast('報告を保存しました（☰ メニューの「レビューを送る」で送れます）');
    };
  }

  // ---------- 事例追加（v7.4）：実際にあった現場の事例を書いて送り、次の更新でシナリオにしてもらう（SPEC §4.5）----------
  const CASE_LABEL = 'network-lab-case';
  const CASE_KEY = 'netlab.case.draft';
  const CASE_F = [
    ['title', 'タイトル', 'input', '例：アナログから IP への更新で、映像のロスを少なくしたい'],
    ['kind', '問題の種類', 'select', ''],
    ['site', '現場と構成', 'textarea', '例：倉庫。アナログカメラ 4 台を同軸で DVR に。事務所の PC で DVR の映像を見ている'],
    ['what', '起きたこと・お客様の要望', 'textarea', '例：カメラと録画機を IP にしたい。工事中も録画をなるべく止めたくない'],
    ['fix', '原因・対応（わかっていれば）', 'textarea', '例：DVR は動かしたまま、1 台ずつ IP にして NVR で録画を始め、最後に PC のつなぎ先を NVR に替えた'],
    ['learn', 'シミュレーションで練習したいこと（任意）', 'textarea', '例：作業の順番で、映像のロスがどれだけ変わるか'],
  ];
  const CASE_KINDS = ['新規構築', '機器設定', 'リプレイス', '障害切り分け', 'その他・わからない'];
  function caseDialog() {
    let dlg = document.getElementById('rvDlg');
    if (!dlg) { dlg = document.createElement('div'); dlg.id = 'rvDlg'; dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true'); document.body.appendChild(dlg); }
    let dr = {}; try { dr = JSON.parse(localStorage.getItem(CASE_KEY) || '{}') || {}; } catch (e) { dr = {}; }
    dlg.innerHTML = `<div class="box casebox"><h3>📚 事例を追加</h3>
      <p class="dimt">実際にあった現場の事例を書いて送ると、次の更新でシミュレータの問題（シナリオ）として作ります。お客様の名前・住所など、個人や会社を特定できることは書かないでください。書きかけはこの端末に保存されます。</p>
      ${CASE_F.map(([k, t, ty, ph]) => `<label class="casef"><span>${esc(t)}${k === 'learn' || k === 'fix' ? '' : ' <em>必須</em>'}</span>${ty === 'select' ? `<select data-cf="${k}">${CASE_KINDS.map((x) => `<option ${dr[k] === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>` : ty === 'input' ? `<input data-cf="${k}" maxlength="80" placeholder="${esc(ph)}" value="${esc(dr[k] || '')}">` : `<textarea data-cf="${k}" maxlength="1500" placeholder="${esc(ph)}">${esc(dr[k] || '')}</textarea>`}</label>`).join('')}
      <div class="rverr" id="caseE" hidden></div>
      <div class="btns"><button data-d="cancel">閉じる</button><button data-d="copy">Markdown をコピー</button><button class="pri" data-d="send">📤 GitHub に送る</button></div></div>`;
    dlg.hidden = false;
    const val = () => { const o = {}; dlg.querySelectorAll('[data-cf]').forEach((e) => { o[e.dataset.cf] = e.value.trim(); }); return o; };
    const keep = () => { try { localStorage.setItem(CASE_KEY, JSON.stringify(val())); } catch (e) { /* 保存できなくても続ける */ } };
    dlg.oninput = keep; dlg.onchange = keep;
    const md = (o) => ['# NETWORK LAB 事例追加', '', '> 修正する人へ：この事例を、シミュレータの無限モードのシナリオ（問題の種類の中のステージ）として実装してください。実装したら、この Issue にコメントを付けて閉じます。', '',
      `- 問題の種類：${o.kind}`, `- 送った版：${VER}`, `- 送った日時：${new Date().toLocaleString('ja-JP')}`, '', '## 現場と構成', '', o.site, '', '## 起きたこと・お客様の要望', '', o.what, '', '## 原因・対応', '', o.fix || '（未記入）', '', '## シミュレーションで練習したいこと', '', o.learn || '（未記入）', ''].join('\n');
    const close = () => { dlg.hidden = true; dlg.onclick = null; dlg.oninput = null; dlg.onchange = null; };
    dlg.onclick = (e) => {
      if (e.target === dlg) { close(); return; }
      const b = e.target.closest('[data-d]'); if (!b) return;
      if (b.dataset.d === 'cancel') { close(); return; }
      const o = val();
      const miss = ['title', 'site', 'what'].filter((k) => !o[k]);
      if (miss.length) { const er = dlg.querySelector('#caseE'); er.textContent = `${miss.map((k) => CASE_F.find((f) => f[0] === k)[1]).join('・')}を書いてください`; er.hidden = false; return; }
      const text = md(o);
      if (b.dataset.d === 'copy') { copy(text, true); toast('事例を Markdown でコピーしました'); return; }
      const base = `https://github.com/${REPO}/issues/new?labels=${encodeURIComponent(CASE_LABEL)}&title=${encodeURIComponent('NETWORK LAB 事例追加：' + o.title)}`;
      let url = `${base}&body=${encodeURIComponent(text)}`, viaClip = false;
      if (url.length > 7000) { viaClip = true; copy(text, true); url = `${base}&body=${encodeURIComponent('<!-- この下に、コピーされた事例の Markdown を貼り付けてから「Submit new issue」を押してください。 -->')}`; }
      window.open(url, '_blank', 'noopener');
      try { localStorage.removeItem(CASE_KEY); } catch (er) { /* 続ける */ }
      close();
      toast(viaClip ? '📋 事例をコピーしました。開いた GitHub の画面に貼り付けて送信してください' : '📤 GitHub の画面を開きました。「Submit new issue」を押すと送信されます');
    };
  }

  const stampD = () => new Date().toISOString().slice(0, 10);
  const jsonOut = () => JSON.stringify({ app: 'NETWORK LAB', ver: VER, exported: new Date().toISOString(), causes: CAUSES.map(({ id, t }) => ({ id, t })), reviews: list() }, null, 2);
  window.NLREV = { bar, click, input, renderReport, markdown, plain, count: () => Object.keys(db).length, CAUSES, KINDS, _db: () => db, _arch: () => arch, applyResolved, sendGitHub, simDialog, caseDialog,
    copyMd: () => copy(markdown()), saveMd: () => download(`network_lab_review_${stampD()}.md`, markdown(), 'text/markdown'), saveJson: () => download(`network_lab_review_${stampD()}.json`, jsonOut(), 'application/json'), download };
})();
