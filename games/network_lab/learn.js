'use strict';
/* 基礎ドリル・用語辞典・モード切り替え（SPEC §2・§4・§5） */
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const G = window.NLG;
  const L = window.NLLESSONS || [];
  const KEY = 'netlab.v2';

  // ---------- 学習記録 ----------
  let store = { terms: {}, les: {}, wrong: {} };
  try { const j = JSON.parse(localStorage.getItem(KEY) || 'null'); if (j && j.terms) store = Object.assign(store, j); } catch (e) { /* 保存できない環境では記録しない */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { /* 無視 */ } };
  const tState = (id) => (store.terms[id] = store.terms[id] || {});
  function collect(id) {
    if (!G.byId[id]) return;
    const t = tState(id);
    if (!t.got) { t.got = 1; save(); if (window.NLtoast && !collect.quiet) window.NLtoast(`📖 辞典に「${G.byId[id].t}」を登録しました`); }
  }
  const TERM_RE = /\[\[([\w-]+)(?:\|([^\]]+))?\]\]/g;
  // 教材文を表示する。collect=true なら、出てきた用語を辞典に登録する
  function rich(t, opt = {}) {
    return esc(t).replace(TERM_RE, (m, id, lb) => {
      if (!G.byId[id]) return lb || id;
      if (opt.collect) { collect.quiet = true; collect(id); collect.quiet = false; }
      return `<a class="term" data-term="${id}">${lb || G.byId[id].t}</a>`;
    });
  }
  const NLL = (window.NLL = { store, collect, rich, save });

  // 「学べる場所」は手書きせず、教材とシナリオに実際に出てくる箇所から求める（ずれを防ぐ）
  (function derive() {
    const Lm = {}, Sm = {};
    const add = (m, id, v) => { (m[id] = m[id] || new Set()).add(v); };
    L.forEach((l, i) => {
      (l.terms || []).forEach((t) => add(Lm, t, i));
      const txt = [].concat(...l.cards.map((c) => [c.h].concat(c.body)), [l.task.title], l.task.subs, ...l.quiz.map((q) => [q.q, q.exp])).join(' ');
      for (const m of txt.matchAll(TERM_RE)) add(Lm, m[1], i);
    });
    (window.NL && NL.SCENARIOS || []).forEach((sc) => {
      let txt = [sc.lead].concat(sc.body, sc.hints).join(' ');
      try { txt += sc.goals().map((g) => g.t + ' ' + g.subs.map((x) => x[0]).join(' ')).join(' '); } catch (e) { /* 目標文が取れなくても続ける */ }
      for (const m of txt.matchAll(TERM_RE)) add(Sm, m[1], sc.id);
    });
    G.list.forEach((g) => { g.l = [...(Lm[g.id] || [])].sort((a, b) => a - b); g.st = [...(Sm[g.id] || [])]; });
  })();

  // ---------- 用語の小窓 ----------
  const pop = $('#termPop');
  function where(g) {
    const a = [];
    if (g.l && g.l.length) a.push(g.l.map((i) => `レッスン ${i}`).join('・'));
    if (g.st && g.st.length) a.push(g.st.map((s) => s.replace('s', 'Step ')).join('・'));
    return a.join(' ／ ') || '—';
  }
  function termCard(g, full) {
    const t = tState(g.id);
    return `<div class="tc">
      <div class="th"><b>${esc(g.t)}</b><span class="ty">${esc(g.y)}</span><span class="tcat">${esc(G.cats[g.c])}</span></div>
      <p class="ts">${esc(g.s)}</p>
      <p class="ta">💡 例えるなら：${esc(g.a)}</p>
      ${full ? `<p class="td">${esc(g.d)}</p>
      ${g.r && g.r.length ? `<p class="tr">関連：${g.r.filter((x) => G.byId[x]).map((x) => `<a class="term" data-term="${x}">${esc(G.byId[x].t)}</a>`).join('　')}</p>` : ''}
      <p class="tw">学べる場所：${esc(where(g))} ／ 根拠：${esc(g.src)}</p>` : ''}
      <div class="tb"><button data-tact="known" data-id="${g.id}" class="${t.known ? 'on' : ''}">${t.known ? '✓ 覚えた' : '覚えた'}</button><button data-tact="fav" data-id="${g.id}" class="${t.fav ? 'on' : ''}">${t.fav ? '★' : '☆'} お気に入り</button></div>
    </div>`;
  }
  function showTerm(id) {
    const g = G.byId[id];
    if (!g) return;
    collect(id);
    pop.innerHTML = `<div class="pin">${termCard(g, true)}<div class="btns"><button data-tact="dict" data-id="${id}">辞典で見る</button><button data-tact="close" class="pri">閉じる</button></div></div>`;
    pop.hidden = false;
  }
  NLL.showTerm = showTerm;
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a.term');
    if (a) { e.preventDefault(); showTerm(a.dataset.term); return; }
    const b = e.target.closest('[data-tact]');
    if (!b) { if (e.target === pop) pop.hidden = true; return; }
    const id = b.dataset.id, act = b.dataset.tact;
    if (act === 'close') { pop.hidden = true; return; }
    if (act === 'dict') { pop.hidden = true; dictQ.focus = id; setMode('dict'); return; }
    if (act === 'known' || act === 'fav') {
      const t = tState(id);
      t[act] = t[act] ? 0 : 1;
      save();
      const card = b.closest('.tc');
      if (card) card.outerHTML = termCard(G.byId[id], !!card.querySelector('.td'));
      if (mode === 'dict') updDictHead();
    }
  });

  // ---------- モード切り替え ----------
  let mode = 'sim';
  const learn = $('#learn');
  function setMode(m) {
    mode = m;
    document.querySelectorAll('#modes button').forEach((b) => b.classList.toggle('on', b.dataset.m === m));
    $('#main').hidden = m !== 'sim';
    document.querySelectorAll('.simonly').forEach((x) => { x.hidden = m !== 'sim'; });
    learn.hidden = m === 'sim';
    if (m === 'dict') renderDict();
    if (m === 'drill') renderDrill();
    window.scrollTo(0, 0);
  }
  NLL.setMode = setMode;
  document.querySelectorAll('#modes button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.m)));

  // ---------- 用語辞典 ----------
  const dictQ = { q: '', cat: '', fav: false, focus: null, open: {} };
  function updDictHead() {
    const got = G.list.filter((g) => tState(g.id).got).length;
    const known = G.list.filter((g) => tState(g.id).known).length;
    const h = $('#dictCount');
    if (h) h.innerHTML = `収集 <b>${got}</b> ／ ${G.list.length}　・　覚えた ${known}`;
  }
  function renderDict() {
    learn.innerHTML = `<div class="lwrap">
      <h2>用語辞典</h2>
      <p class="dimt">レッスンやシミュレータで出会った用語が登録されていきます。<span id="dictCount"></span></p>
      <div class="dctl"><input id="dq" placeholder="検索（用語・読み・説明）" value="${esc(dictQ.q)}"><label class="chk"><input type="checkbox" id="dfav" ${dictQ.fav ? 'checked' : ''}> ★だけ</label></div>
      <div class="chips" id="dcat"><button data-c="" class="${dictQ.cat ? '' : 'on'}">すべて</button>${Object.entries(G.cats).map(([k, v]) => `<button data-c="${k}" class="${dictQ.cat === k ? 'on' : ''}">${esc(v)}</button>`).join('')}</div>
      <div id="dlist"></div>
      <p class="note">例え話は理解を助けるためのもので、厳密な定義ではありません。定義は「詳しく」と根拠（RFC・IEEE・JPNIC）を確認してください。学習記録はこの端末のこのブラウザだけに保存されます。</p>
      <div class="btns"><button id="dreset">学習記録をリセット</button></div></div>`;
    updDictHead();
    renderDictList();
    $('#dq').addEventListener('input', (e) => { dictQ.q = e.target.value; renderDictList(); });
    $('#dfav').addEventListener('change', (e) => { dictQ.fav = e.target.checked; renderDictList(); });
    $('#dcat').addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (!b) return; dictQ.cat = b.dataset.c; renderDict(); });
    $('#dreset').addEventListener('click', (e) => {
      if (!e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = '本当にリセットしますか？（もう一度押す）'; return; }
      store.terms = {}; store.les = {}; store.wrong = {}; save(); renderDict();
    });
    $('#dlist').addEventListener('click', (e) => {
      if (e.target.closest('[data-tact]') || e.target.closest('a.term')) return;
      const it = e.target.closest('[data-tid]');
      if (!it) return;
      const g = G.byId[it.dataset.tid];
      if (!tState(g.id).got) { window.NLtoast && window.NLtoast(`まだ出会っていない用語です。${where(g)} で出会えます`); return; }
      dictQ.open[g.id] = !dictQ.open[g.id];
      renderDictList();
    });
    if (dictQ.focus) {
      const id = dictQ.focus; dictQ.focus = null; dictQ.open[id] = true; renderDictList();
      const el = learn.querySelector(`[data-tid="${id}"]`);
      if (el) el.scrollIntoView({ block: 'center' });
    }
  }
  function renderDictList() {
    const q = dictQ.q.trim().toLowerCase();
    const list = G.list.slice().sort((a, b) => a.y.localeCompare(b.y, 'ja')).filter((g) => {
      const t = tState(g.id);
      if (dictQ.cat && g.c !== dictQ.cat) return false;
      if (dictQ.fav && !t.fav) return false;
      if (q) { if (!t.got) return false; return (g.t + g.y + g.s + g.d).toLowerCase().includes(q); }
      return true;
    });
    $('#dlist').innerHTML = list.map((g) => {
      const t = tState(g.id);
      if (!t.got) return `<div class="dit lock" data-tid="${g.id}"><b>？？？</b><span class="dimt">${esc(G.cats[g.c])} ・ ${esc(where(g))} で出会えます</span></div>`;
      return `<div class="dit${dictQ.open[g.id] ? ' open' : ''}${t.known ? ' known' : ''}" data-tid="${g.id}">${termCard(g, !!dictQ.open[g.id])}</div>`;
    }).join('') || '<p class="dimt">見つかりません</p>';
  }

  // ---------- 基礎ドリル ----------
  const isOpen = (i) => i === 0 || (store.les[i - 1] || 0) >= 1;
  const stars = (n) => '★'.repeat(n) + '☆'.repeat(3 - n);
  function renderDrill() {
    const wrongN = Object.keys(store.wrong).filter((k) => findQ(k)).length;
    learn.innerHTML = `<div class="lwrap"><h2>基礎ドリル</h2>
      <p class="dimt">ネットワークを知らなくても大丈夫。解説を読んで、手を動かして、確認問題で確かめます。前のレッスンを終えると次が開きます。</p>
      <div class="btns"><button id="review" ${wrongN ? '' : 'disabled'}>復習（間違えた問題 ${wrongN} 問）</button></div>
      <div class="lgrid">${L.map((l, i) => {
        const open = isOpen(i), s = store.les[i] || 0;
        return `<button class="lcard${open ? '' : ' lock'}${s ? ' done' : ''}" data-les="${i}" ${open ? '' : 'disabled'}><span class="ln">レッスン ${i}</span><b>${esc(l.title)}</b><span class="lst">${open ? stars(s) : '🔒'}</span></button>`;
      }).join('')}</div></div>`;
    learn.querySelectorAll('[data-les]').forEach((b) => b.addEventListener('click', () => play(+b.dataset.les)));
    $('#review').addEventListener('click', review);
  }
  function findQ(qid) {
    for (const l of L) for (const q of l.quiz) if (q.id === qid) return q;
    return null;
  }

  // レッスンの進行：解説 → 操作 → 確認問題 → 結果
  let P = null;
  function play(i) {
    const l = L[i];
    P = { i, l, phase: 'card', card: 0, subs: l.task.subs.map(() => false), qi: 0, miss: 0, answered: false, quiz: l.quiz };
    (l.terms || []).forEach((id) => { collect.quiet = true; collect(id); collect.quiet = false; });
    renderPlayer();
  }
  function review() {
    const qs = Object.keys(store.wrong).map(findQ).filter(Boolean);
    if (!qs.length) return;
    P = { i: -1, l: { title: '復習', quiz: qs }, phase: 'quiz', qi: 0, miss: 0, answered: false, quiz: qs, review: true };
    renderPlayer();
  }
  function phaseBar() {
    if (P.review) return '';
    const ph = [['card', '解説'], ['task', '操作'], ['quiz', '確認問題'], ['done', '結果']];
    const idx = ph.findIndex((x) => x[0] === P.phase);
    return `<ol class="phase">${ph.map(([k, t], j) => `<li class="${j < idx ? 'past' : j === idx ? 'now' : ''}">${t}</li>`).join('')}</ol>`;
  }
  function renderPlayer() {
    const l = P.l;
    let body = '';
    if (P.phase === 'card') {
      const c = l.cards[P.card];
      body = `<div class="lcardv"><div class="cn">${P.card + 1} ／ ${l.cards.length}</div><h3>${rich(c.h, { collect: true })}</h3>${c.fig ? `<div class="fig">${c.fig}</div>` : ''}${c.body.map((b) => `<p>${rich(b, { collect: true })}</p>`).join('')}</div>
        <div class="btns nav">${P.card ? '<button data-p="prev">← 前へ</button>' : ''}<button class="pri" data-p="next">${P.card < l.cards.length - 1 ? '次へ →' : '操作してみる →'}</button></div>`;
    } else if (P.phase === 'task') {
      const nxt = P.subs.indexOf(false);
      body = `<div class="task"><h3>操作課題：${rich(l.task.title, { collect: true })}</h3>
        <ul class="goals">${l.task.subs.map((t, j) => `<li class="${P.subs[j] ? 'done' : ''}${j === nxt ? ' next' : ''}"><span class="ck">${P.subs[j] ? '✓' : ''}</span><span>${rich(t, { collect: true })}${j === nxt ? ' <em class="nx">← 次にやること</em>' : ''}</span></li>`).join('')}</ul>
        <div id="wbox" class="wbox"></div>
        <div class="btns nav"><button data-p="back">← 解説に戻る</button><button class="pri" data-p="toquiz" ${nxt === -1 ? '' : 'disabled'}>確認問題へ →</button></div></div>`;
    } else if (P.phase === 'quiz') {
      body = quizHtml();
    } else {
      const st = P.miss === 0 ? 3 : P.miss === 1 ? 2 : 1;
      if (!P.review) { store.les[P.i] = Math.max(store.les[P.i] || 0, st); save(); }
      const next = P.i + 1 < L.length ? P.i + 1 : -1;
      body = `<div class="result"><div class="bigstar">${P.review ? '復習おわり' : stars(st)}</div>
        <p>${P.review ? `間違い ${P.miss} 問。正解した問題は復習の一覧から外しました。` : `確認問題 ${P.quiz.length} 問中、間違い ${P.miss} 問。`}</p>
        <div class="btns">${P.review ? '' : `<button data-p="again">もう一度</button>`}${!P.review && next >= 0 ? `<button class="pri" data-p="nextles">次のレッスンへ →</button>` : ''}
        ${!P.review && l.step ? `<button data-p="sim">シミュレータで試す（${esc(l.step.replace('s', 'Step '))}）</button>` : ''}<button data-p="list">レッスン一覧</button><button data-p="dict">辞典を見る</button></div></div>`;
    }
    learn.innerHTML = `<div class="lwrap"><div class="lhead"><button data-p="list">← 一覧</button><b>${P.review ? '復習' : `レッスン ${P.i}：${esc(l.title)}`}</b></div>${phaseBar()}${body}</div>`;
    if (P.phase === 'task') mountWidget();
    window.scrollTo(0, 0);
  }
  function mountWidget() {
    const box = $('#wbox');
    const W = window.NLWIDGETS && window.NLWIDGETS[P.l.task.widget];
    if (!W) { box.textContent = '（操作課題を読み込めませんでした）'; return; }
    const me = P;
    W(box, {
      done(j) {
        if (P !== me || me.subs[j]) return;
        me.subs[j] = true;
        const keep = box;
        // 課題の画面は作り直さず、チェック欄とボタンだけ更新する
        const lis = learn.querySelectorAll('.task .goals li');
        const nxt = me.subs.indexOf(false);
        lis.forEach((li, k) => {
          li.className = (me.subs[k] ? 'done' : '') + (k === nxt ? ' next' : '');
          li.querySelector('.ck').textContent = me.subs[k] ? '✓' : '';
          const em = li.querySelector('.nx'); if (em) em.remove();
          if (k === nxt) li.lastElementChild.insertAdjacentHTML('beforeend', ' <em class="nx">← 次にやること</em>');
        });
        if (nxt === -1) learn.querySelector('[data-p="toquiz"]').disabled = false;
        void keep;
      },
      rich: (t) => rich(t, { collect: true }),
      esc,
      toast: (m) => window.NLtoast && window.NLtoast(m),
    });
  }
  function quizHtml() {
    const q = P.quiz[P.qi];
    let opts = '';
    if (q.type === 'order') {
      if (!P.ord) P.ord = { pool: shuffle(q.opts.map((t, k) => k)), picked: [] };
      opts = `<p class="dimt">正しい順にタップしてください（もう一度タップで取り消し）</p><div class="ordp">${P.ord.picked.map((k, n) => `<button data-ordx="${n}" class="picked">${n + 1}. ${esc(q.opts[k])}</button>`).join('')}</div>
        <div class="ordq">${P.ord.pool.filter((k) => !P.ord.picked.includes(k)).map((k) => `<button data-ord="${k}" ${P.answered ? 'disabled' : ''}>${esc(q.opts[k])}</button>`).join('')}</div>
        ${!P.answered ? `<div class="btns"><button class="pri" data-p="ordok" ${P.ord.picked.length === q.opts.length ? '' : 'disabled'}>答える</button></div>` : ''}`;
    } else {
      const list = q.type === 'tf' ? ['○（正しい）', '×（誤り）'] : q.opts;
      opts = `<div class="qopts">${list.map((t, k) => {
        let cls = '';
        if (P.answered) { if (k === q.ans) cls = 'right'; else if (k === P.pick) cls = 'wrong'; }
        return `<button data-ans="${k}" class="${cls}" ${P.answered ? 'disabled' : ''}>${esc(t)}</button>`;
      }).join('')}</div>`;
    }
    const fb = P.answered ? `<div class="fb ${P.ok ? 'ok' : 'ng'}"><b>${P.ok ? '⭕ 正解' : '❌ 不正解'}</b>${q.type === 'order' && !P.ok ? `<p>正しい順：${q.opts.map((t, n) => `${n + 1}. ${esc(t)}`).join(' → ')}</p>` : ''}<p>${rich(q.exp, { collect: true })}</p></div>
      <div class="btns nav"><button class="pri" data-p="qnext">${P.qi < P.quiz.length - 1 ? '次の問題 →' : '結果を見る →'}</button></div>` : '';
    return `<div class="quiz"><div class="cn">確認問題 ${P.qi + 1} ／ ${P.quiz.length}</div><h3>${rich(q.q, { collect: true })}</h3>${opts}${fb}</div>`;
  }
  function shuffle(a) {
    const r = a.slice();
    for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; }
    if (r.every((v, i) => v === i) && r.length > 1) [r[0], r[1]] = [r[1], r[0]];
    return r;
  }
  function answer(ok) {
    const q = P.quiz[P.qi];
    P.answered = true; P.ok = ok;
    if (!ok) { P.miss++; store.wrong[q.id] = 1; } else if (P.review) delete store.wrong[q.id];
    save();
    renderPlayer();
  }
  learn.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !P && !b.dataset.p) return;
    if (b.dataset.ans != null && P && !P.answered) { P.pick = +b.dataset.ans; answer(P.pick === P.quiz[P.qi].ans); return; }
    if (b.dataset.ord != null && P) { P.ord.picked.push(+b.dataset.ord); renderPlayer(); return; }
    if (b.dataset.ordx != null && P && !P.answered) { P.ord.picked.splice(+b.dataset.ordx, 1); renderPlayer(); return; }
    const a = b.dataset.p;
    if (!a) return;
    if (a === 'list') { P = null; renderDrill(); return; }
    if (a === 'dict') { P = null; setMode('dict'); return; }
    if (!P) return;
    switch (a) {
      case 'prev': P.card--; break;
      case 'next': if (P.card < P.l.cards.length - 1) P.card++; else P.phase = 'task'; break;
      case 'back': P.phase = 'card'; P.card = P.l.cards.length - 1; break;
      case 'toquiz': P.phase = 'quiz'; P.qi = 0; P.answered = false; P.ord = null; break;
      case 'ordok': { const q = P.quiz[P.qi]; answer(P.ord.picked.every((k, n) => k === n)); return; }
      case 'qnext': if (P.qi < P.quiz.length - 1) { P.qi++; P.answered = false; P.ord = null; } else P.phase = 'done'; break;
      case 'again': play(P.i); return;
      case 'nextles': play(P.i + 1); return;
      case 'sim': { const st = P.l.step; P = null; setMode('sim'); if (window.UI && UI.load) { document.querySelector('#scn').value = st; UI.load(st); } return; }
    }
    renderPlayer();
  });

  // 起動時のモード
  try {
    const sp = new URLSearchParams(location.search);
    const m = sp.get('mode');
    if (m === 'drill' || m === 'dict') setMode(m);
    if (sp.get('lesson') != null && L[+sp.get('lesson')]) { setMode('drill'); play(+sp.get('lesson')); }
  } catch (e) { /* 既定はシミュレータ */ }
})();
