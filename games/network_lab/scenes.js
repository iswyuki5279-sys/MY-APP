'use strict';
/*
 * 図解ステップの仕組み（SPEC §4.2）
 * scene = { t: 見出し, cap: 説明（[[用語]]可）, h: 図の高さ, fig: (st) => SVG, act: 操作 }
 * act.k:
 *   'play'   … ▶ で st.k を 1→steps と進める（fig は st.k で絵を変える）。after: 見終わったあとの一言
 *   'tap'    … data-hit の部品を押す。notes[key] を表示。need のキーをすべて押したら完了
 *   'choose' … q と選択肢 opts、正解 ans。ok／ng の一言
 *   'toggle' … opts のボタンで st.v を切り替える。need の番号をすべて試したら完了。notes[i]
 *   'custom' … onHit(key, st) が { note, cls, done } を返す。prompt で指示を出す
 */
(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const tw = (s, size = 11) => { let w = 0; for (const ch of String(s)) w += ch.charCodeAt(0) > 255 ? size : size * 0.62; return w; };
  // ---- 図の部品 ----
  const F = {
    dev: (kind, x, y, o) => window.NLART.dev(kind, x, y, o),
    line: (x1, y1, x2, y2, cls = '') => `<line class="ln ${cls}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`,
    path: (d, cls = '', extra = '') => `<path class="ln ${cls}" d="${d}" fill="none" ${extra}/>`,
    text: (x, y, s, cls = 't', anchor = 'middle') => `<text class="${cls}" x="${x}" y="${y}" text-anchor="${anchor}">${s}</text>`,
    box: (x, y, w, h, cls = 'boxw', rx = 8, extra = '') => `<rect class="${cls}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" ${extra}/>`,
    pkt: (x, y, label, cls = '') => { const w = tw(label) + 16; return `<g class="pkt ${cls}" transform="translate(${x},${y})"><rect x="${-w / 2}" y="-11" width="${w}" height="22" rx="11"/><text y="4">${label}</text></g>`; },
    // (x1,y1) → (x2,y2) へ動くパケット
    move: (x1, y1, x2, y2, label, cls = '', dur = 0.9, delay = 0) => {
      const sp = (window.NLSET && NLSET.anim) || 1; dur *= sp; delay *= sp;
      const w = tw(label) + 16;
      return `<g class="pkt ${cls}" opacity="${delay ? 0 : 1}"><rect x="${-w / 2}" y="-11" width="${w}" height="22" rx="11"/><text y="4">${label}</text>
        <animateMotion dur="${dur}s" begin="${delay}s" fill="freeze" path="M${x1},${y1} L${x2},${y2}"/>${delay ? `<set attributeName="opacity" to="1" begin="${delay}s" fill="freeze"/>` : ''}</g>`;
    },
    x: (x, y, r = 12) => `<path class="x" d="M${x - r},${y - r} L${x + r},${y + r} M${x + r},${y - r} L${x - r},${y + r}"/>`,
    check: (x, y) => `<path d="M${x - 10},${y} L${x - 3},${y + 8} L${x + 11},${y - 9}" stroke="#1e8e3e" stroke-width="4.5" fill="none" stroke-linecap="round"/>`,
    hit: (key, inner, st, extra = '') => `<g class="hit${st && st.seen && st.seen[key] ? ' seen' : ''}" data-hit="${key}" ${extra}>${inner}</g>`,
    led: (x, y, on) => `<circle cx="${x}" cy="${y}" r="6" fill="${on ? '#34c759' : '#c9d1db'}" stroke="${on ? '#1e8e3e' : '#8a97a6'}" stroke-width="1.5"/>`,
    bolt: (x, y, on = true) => `<path d="M${x + 3},${y - 10} L${x - 4},${y + 1} H${x + 1} L${x - 3},${y + 11}" stroke="${on ? '#e8710a' : '#b8c2cf'}" stroke-width="2.6" fill="none" stroke-linejoin="round"/>`,
    ring: (x, y, r = 30) => `<circle class="pulse" cx="${x}" cy="${y}" r="${r}" fill="none" stroke="#c2185b" stroke-width="2.5" stroke-dasharray="5 4"/>`,
    // 8 ビットの並び（値 n、強調する桁 hi）
    bits: (x, y, n, o = {}) => {
      let s = '';
      for (let i = 0; i < 8; i++) {
        const b = (n >> (7 - i)) & 1, cx = x + i * (o.gap || 34);
        const cls = o.net != null ? (i < o.net ? 'boxp' : 'boxa') : b ? 'boxw2' : 'boxw';
        s += `<g ${o.hit ? `class="hit bulb" data-hit="b${i}"` : ''}><rect class="${cls}" x="${cx}" y="${y}" width="${(o.gap || 34) - 4}" height="30" rx="6"/><text class="tm" x="${cx + ((o.gap || 34) - 4) / 2}" y="${y + 20}" text-anchor="middle" style="font-size:16px;font-weight:700">${b}</text>${o.place ? `<text class="ts" x="${cx + ((o.gap || 34) - 4) / 2}" y="${y + 44}" text-anchor="middle">${128 >> i}</text>` : ''}</g>`;
      }
      return s;
    },
  };

  // ---- 実行 ----
  function render(el, sc, ctx) {
    const st = Object.assign({ k: 0, seen: {}, v: 0, tried: {}, done: false, note: '', cls: '' }, sc.init ? sc.init() : {});
    const a = sc.act || { k: 'none' };
    let timer = null;
    const finish = () => { if (!st.done) { st.done = true; ctx.done(); } };
    const draw = () => {
      const h = sc.h || 260;
      let actHtml = '';
      if (a.k === 'play') actHtml = `<button class="pri" data-sa="play">${st.k >= a.steps ? '↻ もう一度' : st.k ? '…再生中' : a.label || '▶ 再生'}</button>${a.prompt ? `<span class="hintline">${esc(a.prompt)}</span>` : ''}`;
      if (a.k === 'tap') { const rest = (a.need || []).filter((x) => !st.seen[x]).length; actHtml = `<span class="hintline">${rest ? '👆 ' + esc(a.prompt || '図の光っているところをタップ') + `（あと ${rest}）` : '✓ ぜんぶ見ました'}</span>`; }
      if (a.k === 'choose') actHtml = `<div style="width:100%"><b>${ctx.rich(a.q)}</b></div>${a.opts.map((o, i) => `<button data-sa="c${i}" class="${st.pick === i ? (i === a.ans ? 'on' : '') : ''}" ${st.done ? 'disabled' : ''}>${esc(o)}</button>`).join('')}`;
      if (a.k === 'toggle') actHtml = `${a.opts.map((o, i) => `<button data-sa="t${i}" class="${st.v === i ? 'on' : ''}">${esc(o)}</button>`).join('')}${a.prompt ? `<span class="hintline">${esc(a.prompt)}</span>` : ''}`;
      if (a.k === 'custom' && a.prompt) actHtml = `<span class="hintline">👆 ${esc(typeof a.prompt === 'function' ? a.prompt(st) : a.prompt)}</span>`;
      el.innerHTML = `<div class="scene"><div class="fig"><svg class="fg" viewBox="0 0 640 ${h}">${sc.fig(st, F)}</svg></div>
        <p class="cap">${ctx.rich(sc.cap)}</p><div class="act">${actHtml}</div>${st.note ? `<div class="note2 ${st.cls}">${ctx.rich(st.note)}</div>` : ''}</div>`;
    };
    el.onclick = (e) => {
      const b = e.target.closest('[data-sa]');
      const h = e.target.closest('[data-hit]');
      if (b) {
        const k = b.dataset.sa;
        if (k === 'play') {
          if (st.k && st.k < a.steps) return;
          st.k = 0; st.note = '';
          clearInterval(timer);
          const step = () => { st.k++; if (st.k >= a.steps) { clearInterval(timer); if (a.after) { st.note = a.after; st.cls = 'ok'; } finish(); } draw(); };
          step();
          if (st.k < a.steps) timer = setInterval(step, (a.ms || 1100) * ((window.NLSET && NLSET.anim) || 1));
          return;
        }
        if (k[0] === 'c' && a.k === 'choose') {
          const i = +k.slice(1);
          st.pick = i;
          if (i === a.ans) { st.note = a.ok; st.cls = 'ok'; finish(); } else { st.note = (a.ngs && a.ngs[i]) || a.ng || 'ちがいます。図をもう一度見てみましょう。'; st.cls = 'ng'; }
          draw(); return;
        }
        if (k[0] === 't' && a.k === 'toggle') {
          const i = +k.slice(1);
          st.v = i; st.tried[i] = true;
          st.note = (a.notes && a.notes[i]) || ''; st.cls = '';
          if ((a.need || []).every((x) => st.tried[x])) finish();
          draw(); return;
        }
      }
      if (h) {
        const key = h.dataset.hit;
        if (a.k === 'tap') {
          st.seen[key] = true;
          if (a.notes && a.notes[key]) { st.note = a.notes[key]; st.cls = ''; }
          if ((a.need || []).every((x) => st.seen[x])) finish();
          draw(); return;
        }
        if (a.k === 'custom' && a.onHit) {
          const r = a.onHit(key, st) || {};
          if (r.note != null) { st.note = r.note; st.cls = r.cls || ''; }
          if (r.done) finish();
          draw();
        }
      }
    };
    if (a.k === 'none') finish();
    draw();
    return { stop: () => clearInterval(timer) };
  }
  window.NLSC = { F, render, tw, esc };
})();
