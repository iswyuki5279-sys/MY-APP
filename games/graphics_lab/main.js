/* GRAPHICS LAB — scene manager: tabs, controls, single RAF loop (only the active scene runs), FPS */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const stage = $('stage'), tabs = $('tabs'), ctrl = $('controls'), panel = $('panel');
  const busyEl = $('busy'), fpsEl = $('fps'), seedEl = $('seed'), pfixC = $('pfixc');
  let active = null;

  Lab.busy = function (fn) {
    busyEl.classList.add('on');
    return new Promise((res) => {
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          try { fn(); } catch (e) { console.error(e); }
          busyEl.classList.remove('on');
          res();
        })
      );
    });
  };

  function rebuild(s, reason) {
    s._ready = false;
    return Lab.busy(() => {
      s.build(s._seed, reason);
      s._ready = true;
      seedEl.textContent = 'seed ' + s._seed.toString(16).padStart(8, '0');
    });
  }

  // one floating tooltip for every "?" bubble (fixed position → never clipped by the scrolling panel)
  const qtip = document.createElement('div');
  qtip.id = 'qtip';
  document.body.appendChild(qtip);
  const showTip = (q) => {
    qtip.textContent = q.dataset.tip;
    qtip.style.display = 'block';
    const r = q.getBoundingClientRect(), w = qtip.offsetWidth, h = qtip.offsetHeight;
    let x = r.right - w, y = r.bottom + 6;
    if (x < 6) x = 6;
    if (y + h > innerHeight - 6) y = r.top - h - 6;
    qtip.style.left = x + 'px'; qtip.style.top = y + 'px';
  };
  const hideTip = () => { qtip.style.display = 'none'; };
  panel.addEventListener('pointerover', (e) => { const q = e.target.closest && e.target.closest('.qh'); if (q) showTip(q); });
  panel.addEventListener('pointerout', (e) => { if (e.target.closest && e.target.closest('.qh')) hideTip(); });
  panel.addEventListener('focusin', (e) => { if (e.target.classList.contains('qh')) showTip(e.target); });
  panel.addEventListener('focusout', hideTip);
  panel.addEventListener('scroll', hideTip, true);

  function buildControls(s) {
    $('ptitle').textContent = s.name;
    $('pdesc').textContent = s.desc;
    seedEl.textContent = s._seed ? 'seed ' + s._seed.toString(16).padStart(8, '0') : '';
    ctrl.innerHTML = '';
    pfixC.innerHTML = '';
    // short label + "?" bubble: the long explanation lives in the tooltip (hover / tap)
    const labelEl = (c) => {
      const lb = document.createElement('label');
      lb.textContent = c.label;
      if (c.help) {
        const q = document.createElement('span');
        q.className = 'qh';
        q.textContent = '?';
        q.tabIndex = 0;
        q.dataset.tip = c.help;
        q.setAttribute('aria-label', c.help);
        lb.appendChild(q);
      }
      return lb;
    };
    // {type:'section'} starts a collapsible group; following controls go into it until the next section.
    // {pin:true} controls go to the fixed header next to [再生成] / seed.
    let into = ctrl;
    for (const c of s.controls) {
      if (c.type === 'section') {
        const sec = document.createElement('section');
        sec.className = 'csec' + (c.open === false ? ' shut' : '');
        const hd = document.createElement('button');
        hd.className = 'csec-h';
        hd.innerHTML = `<i></i><span>${c.label}</span>`;
        hd.onclick = () => sec.classList.toggle('shut');
        const body = document.createElement('div');
        body.className = 'csec-b';
        sec.append(hd, body);
        ctrl.appendChild(sec);
        into = body;
        c._row = sec;
        continue;
      }
      const row = document.createElement('div');
      row.className = 'row';
      if (c.type === 'select') {
        if (c.label) row.appendChild(labelEl(c));
        const seg = document.createElement('div');
        seg.className = 'seg';
        for (const [v, l] of c.options) {
          const b = document.createElement('button');
          b.textContent = l;
          b.classList.toggle('on', c.value === v);
          b.onclick = () => {
            if (c.value === v) return;
            c.value = v;
            seg.querySelectorAll('button').forEach((x) => x.classList.remove('on'));
            b.classList.add('on');
            s.set(c.key, v);
            if (s._vis) s._vis();
          };
          seg.appendChild(b);
        }
        row.appendChild(seg);
        c._set = (v) => { c.value = v; seg.querySelectorAll('button').forEach((x, k) => x.classList.toggle('on', c.options[k][0] === v)); };
      } else if (c.type === 'toggle') {
        const b = document.createElement('button');
        b.className = 'tog' + (c.value ? ' on' : '');
        b.innerHTML = `<span>${c.label}</span><i></i>`;
        if (c.help) { const q = labelEl({ label: '', help: c.help }).firstChild; b.firstChild.appendChild(q); q.onclick = (e) => e.stopPropagation(); }
        c._set = (v) => { c.value = v; b.classList.toggle('on', !!v); };
        b.onclick = () => {
          c.value = !c.value;
          b.classList.toggle('on', c.value);
          s.set(c.key, c.value);
          if (s._vis) s._vis();
        };
        row.appendChild(b);
      } else if (c.type === 'range') {
        row.appendChild(labelEl(c));
        const wrap = document.createElement('div');
        wrap.className = 'rng';
        const inp = document.createElement('input');
        inp.type = 'range';
        inp.min = c.min; inp.max = c.max; inp.step = c.step; inp.value = c.value;
        const out = document.createElement('output');
        const fmt = () => (out.textContent = (c.fmt ? c.fmt(c.value) : c.value));
        fmt();
        // scenes can push a value back into the control (e.g. wheel zoom → 縮尺 slider)
        c._set = (v) => { c.value = v; inp.value = v; fmt(); };
        // commit:true → heavy re-bakes only when the thumb is released
        inp.oninput = () => { c.value = +inp.value; fmt(); if (!c.commit) s.set(c.key, c.value); };
        if (c.commit) inp.onchange = () => s.set(c.key, c.value);
        wrap.append(inp, out);
        row.appendChild(wrap);
      } else if (c.type === 'custom') {
        if (c.label) row.appendChild(labelEl(c));
        c.build(row);
      } else if (c.type === 'button') {
        const b = document.createElement('button');
        b.className = 'btn';
        b.textContent = c.label;
        b.onclick = c.action;
        if (c.help) b.title = c.help;
        row.appendChild(b);
      }
      c._row = row;
      (c.pin ? pfixC : into).appendChild(row);
    }
    // controls with when() are shown only in the matching mode (e.g. 3D-only sliders)
    s._vis = () => { for (const c of s.controls) if (c._row && c.when) c._row.style.display = c.when() ? '' : 'none'; };
    s._vis();
  }

  function select(i) {
    const s = Lab.scenes[i];
    if (!s || s === active) return;
    if (active) {
      active.hide();
      active._tab.classList.remove('on');
    }
    active = s;
    s._tab.classList.add('on');
    // scenes with their own UI (ownUI) hide the shared panel / FPS read-out and skip the generic controls
    panel.style.display = fpsEl.style.display = s.ownUI ? 'none' : '';
    const ctlFor = (sc) => { if (!sc.ownUI) buildControls(sc); };
    Lab.wake();
    if (!s._init) {
      s.init(stage);
      s._init = true;
      s._seed = Lab.newSeed();
      s.layout();
      s._dirty = false;
      s.show();
      ctlFor(s);
      rebuild(s, 'init');
    } else {
      s.show();
      ctlFor(s);
      if (s._dirty) {
        s._dirty = false;
        if (s.layout()) rebuild(s, 'resize');
      }
    }
    history.replaceState(null, '', '#' + s.id);
  }

  Lab.scenes.forEach((s, i) => {
    const b = document.createElement('button');
    b.innerHTML = `<span class="n">0${i + 1}</span>${s.tab}`;
    b.onclick = () => select(i);
    tabs.appendChild(b);
    s._tab = b;
  });

  $('regen').onclick = () => {
    if (!active) return;
    active._seed = Lab.newSeed();
    rebuild(active, 'regen');
  };
  $('pfold').onclick = () => {
    panel.classList.toggle('folded');
    $('pfold').textContent = panel.classList.contains('folded') ? '+' : '–';
  };

  let rt = 0;
  window.addEventListener('resize', () => {
    clearTimeout(rt);
    rt = setTimeout(() => {
      for (const s of Lab.scenes) if (s._init && s !== active) s._dirty = true;
      if (active && active.layout()) rebuild(active, 'resize');
    }, 180);
  });
  window.addEventListener('keydown', (e) => {
    if (active && active.onKey && active.onKey(e)) return;
    if (e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
    const n = parseInt(e.key, 10);
    if (n >= 1 && n <= Lab.scenes.length) select(n - 1);
    if (e.key === 'r' || e.key === 'R') $('regen').click();
  });

  // single loop — only the active scene's frame() is called
  let last = performance.now(), frames = 0, acc = 0, worst = 0, running = true;
  Lab.wake = () => {
    if (running) return;
    running = true;
    last = performance.now();
    requestAnimationFrame(loop);
  };
  // scenes call this to apply a seed chosen in their own UI
  Lab.setSeed = (s, seed) => { s._seed = seed >>> 0; seedEl.textContent = 'seed ' + s._seed.toString(16).padStart(8, '0'); };
  function loop(now) {
    if (active && active._ready && active.sleeping && active.sleeping()) { running = false; return; }
    requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (active && active._ready) active.frame(now / 1000, dt);
    frames++;
    acc += dt;
    worst = Math.max(worst, dt);
    if (acc >= 0.5) {
      fpsEl.textContent = `${Math.round(frames / acc)} FPS · ${((acc / frames) * 1000).toFixed(1)} ms · max ${(worst * 1000).toFixed(0)} ms`;
      frames = 0; acc = 0; worst = 0;
    }
  }
  requestAnimationFrame(loop);

  if (innerWidth < 720) {
    panel.classList.add('folded');
    $('pfold').textContent = '+';
  }
  // #map / #landscape pick a scene; unknown or retired hashes (e.g. old #ink, #material) fall back to the first
  const fromHash = () => {
    const idx = Lab.scenes.findIndex((s) => s.id === location.hash.slice(1));
    if (idx < 0) history.replaceState(null, '', '#' + Lab.scenes[0].id);
    select(idx >= 0 ? idx : 0);
  };
  window.addEventListener('hashchange', fromHash);
  fromHash();
})();
