'use strict';
/* 基礎ドリル（カリキュラム・図解レッスン）・練習問題・用語辞典・モード切り替え（SPEC §2・§4・§5） */
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const G = window.NLG;
  const L = window.NLLESSONS || [];
  const CH = window.NLCHAPTERS || [];
  const TH = window.NLPRACTICE || [];
  const KEY = 'netlab.v2';
  const LI = (id) => L.findIndex((l) => l.id === id);

  // ---------- 学習記録 ----------
  let store = { terms: {}, les3: {}, wrong: {}, prac: {} };
  try { const j = JSON.parse(localStorage.getItem(KEY) || 'null'); if (j && j.terms) store = Object.assign(store, j); } catch (e) { /* 保存できない環境では記録しない */ }
  store.les3 = store.les3 || {}; store.prac = store.prac || {}; store.wrong = store.wrong || {};
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { /* 無視 */ } };
  const tState = (id) => (store.terms[id] = store.terms[id] || {});
  function collect(id, quiet) {
    if (!G.byId[id]) return;
    const t = tState(id);
    if (!t.got) { t.got = 1; save(); if (window.NLtoast && !quiet) window.NLtoast(`📖 辞典に「${G.byId[id].t}」を登録しました`); }
  }
  const TERM_RE = /\[\[([\w-]+)(?:\|([^\]]+))?\]\]/g;
  function rich(t, opt = {}) {
    return esc(t).replace(TERM_RE, (m, id, lb) => {
      if (!G.byId[id]) return lb || id;
      if (opt.collect) collect(id, true);
      return `<a class="term" data-term="${id}">${lb || G.byId[id].t}</a>`;
    });
  }
  const NLL = (window.NLL = { store, collect, rich, save });

  // 「学べる場所」は手書きせず、教材とシナリオの本文から求める
  (function derive() {
    const Lm = {}, Sm = {};
    const add = (m, id, v) => { (m[id] = m[id] || new Set()).add(v); };
    const strings = (o, out = []) => { if (typeof o === 'string') out.push(o); else if (Array.isArray(o)) o.forEach((x) => strings(x, out)); else if (o && typeof o === 'object') Object.values(o).forEach((x) => strings(x, out)); return out; };
    L.forEach((l, i) => {
      (l.terms || []).forEach((t) => add(Lm, t, i));
      for (const m of strings([l.scenes, l.task, l.quiz]).join(' ').matchAll(TERM_RE)) add(Lm, m[1], i);
    });
    (window.NL && NL.SCENARIOS || []).forEach((sc) => {
      let txt = [sc.lead].concat(sc.body, sc.hints).join(' ');
      try { txt += sc.goals().map((g) => g.t + ' ' + g.subs.map((x) => x[0]).join(' ')).join(' '); } catch (e) { /* 続ける */ }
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
    if (a) { e.preventDefault(); e.stopPropagation(); showTerm(a.dataset.term); return; }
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
  }, true);

  // ---------- モード切り替え ----------
  let mode = 'sim';
  const learn = $('#learn');
  function setMode(m) {
    mode = m;
    if (P && P.scene) P.scene.stop();
    document.querySelectorAll('#modes button').forEach((b) => b.classList.toggle('on', b.dataset.m === m));
    $('#main').hidden = m !== 'sim';
    document.querySelectorAll('.simonly').forEach((x) => { x.hidden = m !== 'sim'; });
    learn.hidden = m === 'sim';
    if (m === 'dict') renderDict();
    if (m === 'drill') renderDrill();
    if (m === 'practice') renderPractice();
    window.scrollTo(0, 0);
  }
  NLL.setMode = setMode;
  document.querySelectorAll('#modes button').forEach((b) => b.addEventListener('click', () => { P = null; PR = null; setMode(b.dataset.m); }));
  const goSim = (st) => { P = null; PR = null; setMode('sim'); if (window.UI && UI.load) UI.load(st); };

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
      store.terms = {}; store.les3 = {}; store.wrong = {}; store.prac = {}; save(); renderDict();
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

  // ---------- 基礎ドリル：カリキュラム ----------
  const isOpen = (i) => i === 0 || (store.les3[L[i - 1].id] || 0) >= 1;
  const stars = (n) => '★'.repeat(n) + '☆'.repeat(3 - n);
  const pr = (id) => (store.prac[id] = store.prac[id] || { n: 0, ok: 0, streak: 0, best: 0 });
  const mastered = (id) => !!(store.prac[id] && store.prac[id].best >= 10);
  const thOpen = (th) => (store.les3[th.lesson] || 0) >= 1;
  function renderDrill() {
    const wrongN = Object.keys(store.wrong).filter((k) => findQ(k)).length;
    const done = L.filter((l) => store.les3[l.id]).length;
    learn.innerHTML = `<div class="lwrap"><h2>基礎ドリル（カリキュラム）</h2>
      <p class="dimt">ネットワークを知らなくても大丈夫です。各レッスンは「図を見て操作 → 操作課題 → 確認問題」の順に進みます。前のレッスンを終えると次が開きます。進み具合 ${done} ／ ${L.length}</p>
      <div class="btns"><button id="review" ${wrongN ? '' : 'disabled'}>復習（間違えた問題 ${wrongN} 問）</button><button data-go="practice">練習問題へ</button></div>
      <div class="curr">${CH.map((c) => {
        const ids = c.ids.map(LI);
        const ths = TH.filter((t) => c.ids.includes(t.lesson));
        const steps = [...new Set(c.ids.map((id) => L[LI(id)].step))];
        return `<div class="chap"><div class="chh"><b>${esc(c.t)}</b><span>${esc(c.d)}</span></div>
          <div class="lgrid">${ids.map((i) => {
            const l = L[i], open = isOpen(i), s = store.les3[l.id] || 0;
            return `<button class="lcard${open ? '' : ' lock'}${s ? ' done' : ''}" data-les="${i}" ${open ? '' : 'disabled'}><span class="ln">レッスン ${i}</span><b>${esc(l.title)}</b><span class="lgo">${esc(l.goal)}</span><span class="lst">${open ? stars(s) : '🔒 前のレッスンを終えると開きます'}</span></button>`;
          }).join('')}</div>
          <div class="prow">${ths.length ? '練習：' + ths.map((t) => `<span class="ptag${mastered(t.id) ? ' mast' : ''}" data-th="${t.id}">${thOpen(t) ? '' : '🔒'}${esc(t.t)}${mastered(t.id) ? ' ✓習熟' : ''}</span>`).join('') : ''}
            <span class="dimt">シミュレータ：</span>${steps.map((st) => `<span class="stag" data-sim="${st}">${st.replace('s', 'Step ')}</span>`).join('')}</div></div>`;
      }).join('')}</div></div>`;
    learn.querySelectorAll('[data-les]').forEach((b) => b.addEventListener('click', () => play(+b.dataset.les)));
    $('#review').addEventListener('click', review);
  }
  function findQ(qid) {
    for (const l of L) for (const q of l.quiz) if (q.id === qid) return q;
    return null;
  }

  // ---------- レッスンの進行：図解 → 操作 → 確認問題 → 結果 ----------
  let P = null;
  function play(i) {
    const l = L[i];
    P = { i, l, phase: 'scene', si: 0, sdone: l.scenes.map(() => false), subs: l.task.subs.map(() => false), qi: 0, miss: 0, answered: false, quiz: l.quiz };
    (l.terms || []).forEach((id) => collect(id, true));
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
    const ph = [['scene', `図解（${P.l.scenes.length}）`], ['task', '操作課題'], ['quiz', '確認問題'], ['done', '結果']];
    const idx = ph.findIndex((x) => x[0] === P.phase);
    return `<ol class="phase">${ph.map(([k, t], j) => `<li class="${j < idx ? 'past' : j === idx ? 'now' : ''}">${t}</li>`).join('')}</ol>`;
  }
  function renderPlayer() {
    if (P.scene) { P.scene.stop(); P.scene = null; }
    const l = P.l;
    let body = '';
    if (P.phase === 'scene') {
      const sc = l.scenes[P.si];
      body = `<div class="card"><div class="cn">図解 ${P.si + 1} ／ ${l.scenes.length}</div><h3>${esc(sc.t)}</h3><div id="sbox"></div>
        <div class="dots">${l.scenes.map((_, k) => `<i class="${k === P.si ? 'on' : P.sdone[k] ? 'done' : ''}"></i>`).join('')}</div>
        <div class="btns nav">${P.si ? '<button data-p="prev">← 前へ</button>' : '<span></span>'}<button class="pri" data-p="next" ${P.sdone[P.si] ? '' : 'disabled'}>${P.si < l.scenes.length - 1 ? '次へ →' : '操作課題へ →'}</button></div></div>`;
    } else if (P.phase === 'task') {
      const nxt = P.subs.indexOf(false);
      body = `<div class="card task"><h3>操作課題：${rich(l.task.title, { collect: true })}</h3>
        <ul class="goals">${l.task.subs.map((t, j) => `<li class="${P.subs[j] ? 'done' : ''}${j === nxt ? ' next' : ''}"><span class="ck">${P.subs[j] ? '✓' : ''}</span><span>${rich(t, { collect: true })}${j === nxt ? ' <em class="nx">← 次にやること</em>' : ''}</span></li>`).join('')}</ul>
        <div id="wbox" class="wbox"></div>
        <div class="btns nav"><button data-p="back">← 図解に戻る</button><button class="pri" data-p="toquiz" ${nxt === -1 ? '' : 'disabled'}>確認問題へ →</button></div></div>`;
    } else if (P.phase === 'quiz') {
      body = quizHtml();
    } else {
      const st = P.miss === 0 ? 3 : P.miss === 1 ? 2 : 1;
      if (!P.review) { store.les3[l.id] = Math.max(store.les3[l.id] || 0, st); save(); }
      const next = P.i + 1 < L.length ? P.i + 1 : -1;
      const th = TH.filter((t) => t.lesson === l.id);
      body = `<div class="card result"><div class="bigstar">${P.review ? '復習おわり' : stars(st)}</div>
        <p>${P.review ? `間違い ${P.miss} 問。正解した問題は復習の一覧から外しました。` : `確認問題 ${P.quiz.length} 問中、間違い ${P.miss} 問。`}</p>
        ${!P.review ? `<p class="dimt">到達目標：${esc(l.goal)}</p>` : ''}
        <div class="btns">${P.review ? '' : `<button data-p="again">もう一度</button>`}${!P.review && next >= 0 ? `<button class="pri" data-p="nextles">次のレッスンへ →</button>` : ''}
        ${th.map((t) => `<button data-th="${t.id}">練習：${esc(t.t)}</button>`).join('')}
        ${!P.review && l.step ? `<button data-sim="${l.step}">シミュレータで試す（${esc(l.step.replace('s', 'Step '))}）</button>` : ''}<button data-p="list">カリキュラムへ</button></div></div>`;
    }
    learn.innerHTML = `<div class="lwrap"><div class="lhead"><button data-p="list">← カリキュラム</button><b>${P.review ? '復習' : `レッスン ${P.i}：${esc(l.title)}`}</b></div>${phaseBar()}${body}</div>`;
    if (P.phase === 'scene') mountScene();
    if (P.phase === 'task') mountWidget();
    window.scrollTo(0, 0);
  }
  function mountScene() {
    const me = P, si = P.si;
    me.scene = NLSC.render($('#sbox'), me.l.scenes[si], {
      rich: (t) => rich(t, { collect: true }),
      done() { if (P !== me || me.si !== si) return; me.sdone[si] = true; const b = learn.querySelector('[data-p="next"]'); if (b) b.disabled = false; const d = learn.querySelectorAll('.dots i')[si]; if (d) d.className = 'on'; },
    });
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
        const lis = learn.querySelectorAll('.task .goals li');
        const nxt = me.subs.indexOf(false);
        lis.forEach((li, k) => {
          li.className = (me.subs[k] ? 'done' : '') + (k === nxt ? ' next' : '');
          li.querySelector('.ck').textContent = me.subs[k] ? '✓' : '';
          const em = li.querySelector('.nx'); if (em) em.remove();
          if (k === nxt) li.lastElementChild.insertAdjacentHTML('beforeend', ' <em class="nx">← 次にやること</em>');
        });
        if (nxt === -1) learn.querySelector('[data-p="toquiz"]').disabled = false;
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
      opts = `<p class="dimt">正しい順にタップしてください（選んだものをもう一度タップで取り消し）</p><div class="ordp">${P.ord.picked.map((k, n) => `<button data-ordx="${n}" class="picked">${n + 1}. ${esc(q.opts[k])}</button>`).join('')}</div>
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
      <div class="btns nav"><span></span><button class="pri" data-p="qnext">${P.qi < P.quiz.length - 1 ? '次の問題 →' : '結果を見る →'}</button></div>` : '';
    return `<div class="card quiz"><div class="cn">確認問題 ${P.qi + 1} ／ ${P.quiz.length}</div><h3>${rich(q.q, { collect: true })}</h3>${opts}${fb}</div>`;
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

  // ---------- 練習問題（SPEC §4.3） ----------
  let PR = null;
  function renderPractice() {
    if (PR) { renderPQ(); return; }
    learn.innerHTML = `<div class="lwrap"><h2>練習問題</h2>
      <p class="dimt">テーマを選ぶと、問題が自動で作られて出続けます。連続 10 問正解で「習熟」の印が付きます。テーマは対応するレッスンを終えると開きます。</p>
      ${CH.map((c) => { const ths = TH.filter((t) => c.ids.includes(t.lesson)); return ths.length ? `<h3>${esc(c.t)}</h3><div class="ptheme">${ths.map((t) => { const s = pr(t.id), open = thOpen(t), li = LI(t.lesson); return `<button data-th="${t.id}" ${open ? '' : 'disabled'}><span class="pt1">${open ? '' : '🔒 '}${esc(t.t)}${mastered(t.id) ? ' <span class="mast">✓ 習熟</span>' : ''}</span><span class="pt2">${open ? `正解 ${s.ok} ／ ${s.n} 問・最高連続 ${s.best}` : `レッスン ${li}「${esc(L[li].title)}」を終えると開きます`}</span></button>`; }).join('')}</div>` : ''; }).join('')}</div>`;
  }
  function startPractice(id, force) {
    const th = TH.find((t) => t.id === id);
    if (!th) return;
    if (!thOpen(th) && !force) { const li = LI(th.lesson); window.NLtoast && window.NLtoast(`レッスン ${li}「${L[li].title}」を終えると開きます`); return; }
    P = null;
    PR = { th, q: th.gen(), answered: false, pick: null, sess: 0, sessOk: 0 };
    if (mode !== 'practice') setMode('practice'); else renderPQ();
  }
  function renderPQ() {
    const { th, q } = PR, s = pr(th.id);
    learn.innerHTML = `<div class="lwrap"><div class="lhead"><button data-pp="list">← テーマ一覧</button><b>練習：${esc(th.t)}</b>${mastered(th.id) ? '<span class="mast">✓ 習熟</span>' : ''}</div>
      <div class="pstat"><span>今回 <b>${PR.sessOk}</b> ／ ${PR.sess} 問</span><span>連続正解 <b>${s.streak}</b></span><span>最高連続 <b>${s.best}</b></span><span>通算 ${s.ok} ／ ${s.n}</span></div>
      <div class="card"><div class="qbig">${q.q}</div>
      <div class="qopts" style="margin-top:10px">${q.opts.map((o, k) => { let c = ''; if (PR.answered) { if (k === q.ans) c = 'right'; else if (k === PR.pick) c = 'wrong'; } return `<button data-pa="${k}" class="${c}" ${PR.answered ? 'disabled' : ''}>${esc(o)}</button>`; }).join('')}</div>
      ${PR.answered ? `<div class="fb ${PR.pick === q.ans ? 'ok' : 'ng'}"><b>${PR.pick === q.ans ? '⭕ 正解' : '❌ 不正解'}</b><p>${esc(q.exp)}</p></div><div class="btns nav"><button data-pp="lesson">レッスンを見直す</button><button class="pri" data-pp="next">次の問題 →</button></div>` : ''}</div></div>`;
  }

  learn.addEventListener('click', (e) => {
    const b = e.target.closest('button, [data-th], [data-sim], [data-go]');
    if (!b) return;
    if (b.dataset.sim) { goSim(b.dataset.sim); return; }
    if (b.dataset.th) { startPractice(b.dataset.th); return; }
    if (b.dataset.go) { P = null; setMode(b.dataset.go); return; }
    if (b.dataset.pa != null && PR && !PR.answered) {
      PR.answered = true; PR.pick = +b.dataset.pa; PR.sess++;
      const s = pr(PR.th.id); s.n++;
      if (PR.pick === PR.q.ans) { s.ok++; s.streak++; PR.sessOk++; if (s.streak > s.best) { s.best = s.streak; if (s.best === 10) window.NLtoast && window.NLtoast(`✓「${PR.th.t}」を習熟しました（連続 10 問正解）`); } } else s.streak = 0;
      save(); renderPQ(); return;
    }
    if (b.dataset.pp) {
      if (b.dataset.pp === 'list') { PR = null; renderPractice(); }
      else if (b.dataset.pp === 'next') { PR.q = PR.th.gen(); PR.answered = false; PR.pick = null; renderPQ(); }
      else if (b.dataset.pp === 'lesson') { const i = LI(PR.th.lesson); PR = null; setMode('drill'); play(i); }
      return;
    }
    if (b.dataset.ans != null && P && !P.answered) { P.pick = +b.dataset.ans; answer(P.pick === P.quiz[P.qi].ans); return; }
    if (b.dataset.ord != null && P) { P.ord.picked.push(+b.dataset.ord); renderPlayer(); return; }
    if (b.dataset.ordx != null && P && !P.answered) { P.ord.picked.splice(+b.dataset.ordx, 1); renderPlayer(); return; }
    const a = b.dataset.p;
    if (!a) return;
    if (a === 'list') { P = null; renderDrill(); return; }
    if (!P) return;
    switch (a) {
      case 'prev': P.si--; break;
      case 'next': if (!P.sdone[P.si]) return; if (P.si < P.l.scenes.length - 1) P.si++; else P.phase = 'task'; break;
      case 'back': P.phase = 'scene'; P.si = P.l.scenes.length - 1; break;
      case 'toquiz': P.phase = 'quiz'; P.qi = 0; P.answered = false; P.ord = null; break;
      case 'ordok': answer(P.ord.picked.every((k, n) => k === n)); return;
      case 'qnext': if (P.qi < P.quiz.length - 1) { P.qi++; P.answered = false; P.ord = null; } else P.phase = 'done'; break;
      case 'again': play(P.i); return;
      case 'nextles': play(P.i + 1); return;
    }
    renderPlayer();
  });

  // 起動時のモード（?mode= ／ ?lesson=番号かID ／ ?practice=テーマID）
  try {
    const sp = new URLSearchParams(location.search);
    const m = sp.get('mode');
    if (m === 'drill' || m === 'dict' || m === 'practice') setMode(m);
    const ls = sp.get('lesson');
    if (ls != null) { const i = isNaN(+ls) ? LI(ls) : +ls; if (L[i]) { setMode('drill'); play(i); } }
    const pt = sp.get('practice');
    if (pt) startPractice(pt, true);
  } catch (e) { /* 既定はシミュレータ */ }
})();
