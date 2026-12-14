'use strict';
/* ネットワーク基礎シミュレータ — 画面 */
(function () {
  const S = NL.S;
  const { ip2n, n2ip, netOf, isLL, pmask, parsePrefix } = NL.u;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const UI = (window.UI = { sel: null, selLink: null, mode: 'select', wireFrom: null, cable: 'lan', tab: 'scn', pkt: null, pktMeta: null, l2: true, lastLog: 0, dirty: true });
  const svg = $('#stage');
  const W = 1280, H = 760, BW = 140, BH = 50;

  // ---------- 文字幅（バッジの幅計算） ----------
  function tw(s, size = 11) {
    let w = 0;
    for (const ch of String(s)) w += ch.charCodeAt(0) > 255 ? size : size * 0.62;
    return w;
  }

  // ---------- アイコン ----------
  function icon(t) {
    const c = 'class="ic"';
    switch (t) {
      case 'camera': return `<g ${c}><rect x="-12" y="-8" width="18" height="14" rx="3"/><circle cx="-3" cy="-1" r="4"/><path d="M6 -4 L13 -8 L13 6 L6 2 Z"/><path d="M-3 6 V11 M-8 11 H2"/></g>`;
      case 'controller': return `<g ${c}><rect x="-12" y="-11" width="24" height="22" rx="3"/><path d="M-7 -5 H7 M-7 0 H3 M-7 5 H7"/><circle cx="8" cy="0" r="1.6"/></g>`;
      case 'laptop': return `<g ${c}><rect x="-11" y="-10" width="22" height="14" rx="2"/><path d="M-14 7 H14 L12 10 H-12 Z"/></g>`;
      case 'pc': return `<g ${c}><rect x="-12" y="-11" width="24" height="16" rx="2"/><path d="M-5 9 H5 M0 5 V9"/></g>`;
      case 'server': case 'mgmt': return `<g ${c}><rect x="-11" y="-12" width="22" height="7" rx="1.5"/><rect x="-11" y="-3" width="22" height="7" rx="1.5"/><rect x="-11" y="6" width="22" height="7" rx="1.5"/><circle cx="6" cy="-8.5" r="1.3"/><circle cx="6" cy="0.5" r="1.3"/><circle cx="6" cy="9.5" r="1.3"/></g>`;
      case 'sntp': return `<g ${c}><circle cx="0" cy="0" r="11"/><path d="M0 -7 V0 L5 4"/></g>`;
      case 'switch': return `<g ${c}><rect x="-14" y="-7" width="28" height="14" rx="2"/><path d="M-9 -2 H-5 M-2 -2 H2 M5 -2 H9 M-9 3 H-5 M-2 3 H2 M5 3 H9"/></g>`;
      case 'router': return `<g ${c}><circle cx="0" cy="0" r="12"/><path d="M-7 -3 H5 L2 -6 M7 3 H-5 L-2 6"/></g>`;
      case 'cloudgw': return `<g ${c}><path d="M-11 6 H9 A6 6 0 0 0 8 -5 A8 8 0 0 0 -7 -3 A5 5 0 0 0 -11 6 Z"/><path d="M-4 1 H4 M1 -2 L4 1 L1 4"/></g>`;
    }
    return '';
  }

  // ---------- バッジ ----------
  function hostIpBadge(h) {
    if (h.phase === 'down') return { t: `⛔ リンクダウン${h.cfg.mode === 'static' && h.cfg.ip ? ' ' + h.cfg.ip : ''}`, c: 'off' };
    if (h.phase === 'dhcp') return { t: 'DHCP 要求中…', c: 'pend' };
    if (h.phase === 'll-probe') return { t: `169.254 確認中 ${h.ll.probe}/${NL.T.PROBE_NUM}`, c: 'll' };
    if (h.phase === 'll-wait') return { t: '競合多発・待機中', c: 'err' };
    if (h.phase === 'noip' || !h.ip) return { t: 'IP 未設定', c: 'err' };
    if (h.src === 'linklocal') return { t: `${n2ip(h.ip)}/16 リンクローカル`, c: 'll' };
    return { t: `${n2ip(h.ip)}/${h.prefix}${h.src === 'dhcp' ? ' DHCP' : ''}`, c: h.src === 'dhcp' ? 'dhcp' : 'ip' };
  }
  function clockBadge(h) {
    const st = NL.clockState(h);
    const c = NL.fmtClock(h.clock());
    const today = NL.fmtClock(NL.now()).date;
    return { t: `${st.tag} ${c.date === today ? c.time : c.date + ' ' + c.time.slice(0, 5)}`, c: 'clk ' + (st.cls || 'plain') };
  }
  function badges(d) {
    const k = NL.TYPES[d.type].cls;
    const out = [];
    if (k === 'host') {
      out.push(hostIpBadge(d));
      out.push(clockBadge(d));
      if (d.type === 'controller' && d.cfg.mgmt) out.push(d.mgmtOk == null ? { t: '管理通信 —', c: 'plain' } : d.mgmtOk ? { t: '管理通信 ✓', c: 'okb' } : { t: '管理通信 ✕', c: 'err' });
    } else if (k === 'router') {
      for (const i of d.ifs) out.push({ t: `${i.name} ${i.ip ? n2ip(i.ip) + '/' + i.prefix : '未設定'}`, c: d.portUp(i.pi) ? 'ip' : 'off' });
      const flags = [];
      if (d.type === 'router') {
        flags.push(d.hasDefault() ? '0.0.0.0/0 あり' : '0.0.0.0/0 なし');
        if (d.nat.on) flags.push('NAT');
        if (d.dhcp.on) flags.push('DHCP');
      }
      const drop = d.fw.rules.filter((r) => r.action === 'DROP');
      if (flags.length) out.push({ t: flags.join('・'), c: d.hasDefault() || d.type !== 'router' ? 'plain' : 'warnb' });
      if (drop.length) out.push({ t: `FW DROP: ${drop.map((r) => r.proto.toUpperCase() + (r.port ? ' ' + r.port : '')).join(', ')}`, c: 'err' });
    } else if (k === 'switch') {
      out.push({ t: `MACテーブル ${d.mt.size}件`, c: 'plain' });
    }
    return out;
  }
  function pill(x, y, b) {
    const w = Math.max(40, tw(b.t) + 16);
    return `<g class="pill ${b.c}" transform="translate(${x - w / 2},${y})"><rect width="${w}" height="17" rx="8.5"/><text x="${w / 2}" y="12.2">${esc(b.t)}</text></g>`;
  }

  // ---------- 図形 ----------
  function clip(a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const tx = dx ? (BW / 2 + 4) / Math.abs(dx) : Infinity;
    const ty = dy ? (BH / 2 + 4) / Math.abs(dy) : Infinity;
    const t = Math.min(tx, ty, 0.5);
    return [a.x + dx * t, a.y + dy * t];
  }
  function ends(l) {
    const a = l.a.dev, b = l.b.dev;
    return [clip(a, b), clip(b, a)];
  }

  function devSVG(d) {
    const sel = UI.sel === d;
    let s = `<g class="dev t-${d.type}${sel ? ' sel' : ''}${UI.wireFrom === d ? ' wiring' : ''}" data-dev="${d.id}" transform="translate(${d.x},${d.y})">`;
    s += `<rect class="box" x="${-BW / 2}" y="${-BH / 2}" width="${BW}" height="${BH}" rx="10"/>`;
    s += `<g transform="translate(${-BW / 2 + 22},0)">${icon(d.type)}</g>`;
    s += `<text class="nm" x="${-BW / 2 + 42}" y="-3">${esc(d.name)}</text>`;
    s += `<text class="ty" x="${-BW / 2 + 42}" y="14">${esc(NL.TYPES[d.type].label)}</text>`;
    if (d.type === 'switch') {
      const n = d.ports.length, gap = 12, x0 = -((n - 1) * gap) / 2;
      d.ports.forEach((p, i) => {
        const up = d.portUp(i);
        s += `<rect class="sled ${up ? 'on' : p.link ? 'down' : ''}" x="${x0 + i * gap - 4}" y="${BH / 2 - 7}" width="8" height="4" rx="1"/>`;
      });
    }
    let y = BH / 2 + 6;
    for (const b of badges(d)) { s += pill(0, y, b); y += 20; }
    return s + '</g>';
  }
  function linkSVG(l) {
    const [p, q] = ends(l);
    const up = NL.linkUp(l);
    const st = up ? 'up' : l.plugged ? 'admindown' : 'unplugged';
    const sel = UI.selLink === l ? ' sel' : '';
    let s = `<g class="cable k-${l.kind} ${st}${sel}" data-link="${l.id}">`;
    s += `<line class="hit" x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}"/>`;
    s += `<line class="wire" x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}"/>`;
    const lab = (pt, other, end) => {
      const dx = other[0] - pt[0], dy = other[1] - pt[1], L = Math.hypot(dx, dy) || 1;
      const x = pt[0] + (dx / L) * 16, y = pt[1] + (dy / L) * 16;
      return `<circle class="led ${up ? 'on' : ''}" cx="${pt[0]}" cy="${pt[1]}" r="5"/><text class="pl" x="${x - (dy / L) * 10}" y="${y + (dx / L) * 10 + 3}">${esc(end.dev.ports[end.port].name)}</text>`;
    };
    s += lab(p, q, l.a) + lab(q, p, l.b);
    if (!l.plugged) {
      const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
      s += `<g class="unp" transform="translate(${mx},${my})"><rect x="-58" y="-11" width="116" height="22" rx="11"/><text y="4">✕ 未接続（タップで接続）</text></g>`;
    } else if (!up) {
      const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
      s += `<g class="unp" transform="translate(${mx},${my})"><rect x="-44" y="-11" width="88" height="22" rx="11"/><text y="4">ポート無効</text></g>`;
    }
    return s + '</g>';
  }
  function zonesSVG() {
    const X = NL.ZONE_X;
    return `<g class="zones">
      <rect class="z-on" x="8" y="8" width="${X - 20}" height="${H - 16}" rx="16"/>
      <rect class="z-cl" x="${X + 12}" y="8" width="${W - X - 20}" height="${H - 16}" rx="16"/>
      <text class="zt" x="26" y="36">オンプレ（拠点LAN・プライベートIP）</text>
      <text class="zt cl" x="${X + 30}" y="36">クラウド／インターネット側（グローバルIP）</text>
      <line class="zb" x1="${X + 2}" y1="20" x2="${X + 2}" y2="${H - 20}"/>
      <text class="zbt" transform="translate(${X - 4},${H / 2}) rotate(-90)">WAN 境界</text>
    </g>`;
  }
  function renderStatic() {
    let s = zonesSVG();
    s += '<g class="links">' + S.links.map(linkSVG).join('') + '</g>';
    s += '<g class="devs">' + S.devs.map(devSVG).join('') + '</g>';
    $('#static').innerHTML = s;
  }
  const PCOL = { arp: 'arp', dhcp: 'dhcp', icmp: 'icmp', icmperr: 'icmperr', sntp: 'sntp', tcp: 'tcp', udp: 'udp' };
  function renderDynamic() {
    let s = '';
    for (const fl of S.flights) {
      const A = fl.fromA ? fl.l.a.dev : fl.l.b.dev, B = fl.fromA ? fl.l.b.dev : fl.l.a.dev;
      const p = clip(A, B), q = clip(B, A);
      const k = Math.min(1, Math.max(0, (S.t - fl.t0) / (fl.t1 - fl.t0)));
      const x = p[0] + (q[0] - p[0]) * k, y = p[1] + (q[1] - p[1]) * k;
      const lb = NL.label(fl.f);
      const w = tw(lb, 10.5) + 14;
      const nat = fl.f.ip && fl.f.ip.nat ? ' nat' : '';
      s += `<g class="pk ${PCOL[NL.proto(fl.f)]}${nat}${UI.pkt && UI.pkt.uid === fl.f.uid ? ' sel' : ''}" data-uid="${fl.f.uid}" transform="translate(${x},${y})"><rect x="${-w / 2}" y="-9" width="${w}" height="18" rx="9"/><text y="4">${esc(lb)}</text></g>`;
    }
    const now = performance.now();
    S.fx = S.fx.filter((f) => now - f.at < 2400);
    for (const f of S.fx) {
      const d = NL.byId(f.devId);
      if (!d) continue;
      const k = (now - f.at) / 2400;
      const w = tw(f.text, 11) + 18;
      s += `<g class="fx ${f.kind}" transform="translate(${d.x},${d.y - BH / 2 - 16 - k * 22})" opacity="${(1 - k * k).toFixed(2)}"><rect x="${-w / 2}" y="-10" width="${w}" height="20" rx="10"/><text y="4">${esc(f.text)}</text></g>`;
    }
    if (UI.mode === 'wire' && UI.wireFrom && UI.ptr) {
      s += `<line class="wireguide" x1="${UI.wireFrom.x}" y1="${UI.wireFrom.y}" x2="${UI.ptr.x}" y2="${UI.ptr.y}"/>`;
    }
    $('#dyn').innerHTML = s;
  }

  // ---------- ポインタ操作 ----------
  function svgPt(e) {
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const m = svg.getScreenCTM();
    return m ? pt.matrixTransform(m.inverse()) : { x: 0, y: 0 };
  }
  let drag = null;
  svg.addEventListener('pointerdown', (e) => {
    const pt = svgPt(e);
    const pk = e.target.closest('[data-uid]');
    if (pk) {
      const fl = S.flights.find((f) => String(f.f.uid) === pk.dataset.uid);
      if (fl) showPkt(fl.f, null);
      return;
    }
    const de = e.target.closest('[data-dev]');
    const le = e.target.closest('[data-link]');
    if (de) {
      const d = NL.byId(de.dataset.dev);
      if (!d) return;
      if (UI.mode === 'del') { if (UI.sel === d) UI.sel = null; NL.removeDev(d); paneDev(); UI.dirty = true; return; }
      if (UI.mode === 'wire') {
        if (!UI.wireFrom) UI.wireFrom = d;
        else if (UI.wireFrom !== d) {
          const r = NL.connect(UI.wireFrom, d, UI.cable);
          if (r && r.err) toast(r.err);
          UI.wireFrom = null;
        }
        UI.dirty = true;
        return;
      }
      select(d);
      if (e.pointerType === 'touch' && matchMedia('(max-width: 900px)').matches) return; // スマホは画面のスクロールを優先
      drag = { d, ox: pt.x - d.x, oy: pt.y - d.y, sx: e.clientX, sy: e.clientY, moved: false };
      svg.setPointerCapture(e.pointerId);
      return;
    }
    if (le) {
      const l = S.links.find((x) => x.id === le.dataset.link);
      if (!l) return;
      if (UI.mode === 'del') { NL.unlink(l); if (UI.selLink === l) UI.selLink = null; UI.dirty = true; return; }
      if (!l.plugged) NL.setPlug(l, true);
      selectLink(l);
      return;
    }
    if (UI.mode === 'wire') { UI.wireFrom = null; UI.dirty = true; }
  });
  svg.addEventListener('pointermove', (e) => {
    const pt = svgPt(e);
    UI.ptr = pt;
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return;
    drag.moved = true;
    drag.d.x = Math.round(Math.min(W - BW / 2 - 10, Math.max(BW / 2 + 10, pt.x - drag.ox)));
    drag.d.y = Math.round(Math.min(H - 70, Math.max(BH / 2 + 40, pt.y - drag.oy)));
    UI.dirty = true;
  });
  const endDrag = () => { drag = null; };
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', endDrag);

  function select(d) {
    UI.selLink = null;
    if (UI.sel !== d) { UI.sel = d; paneDev(); $('#pane-dev').scrollTop = 0; }
    setTab('dev');
    if (matchMedia('(max-width: 900px)').matches) $('#side').scrollIntoView({ behavior: 'smooth', block: 'start' });
    UI.dirty = true;
  }
  function selectLink(l) {
    UI.sel = null;
    UI.selLink = l;
    paneDev();
    setTab('dev');
    UI.dirty = true;
  }

  // ---------- ツール ----------
  document.querySelectorAll('#tools [data-mode]').forEach((b) => b.addEventListener('click', () => {
    UI.mode = b.dataset.mode; UI.wireFrom = null;
    document.querySelectorAll('#tools [data-mode]').forEach((x) => x.classList.toggle('on', x === b));
    $('#toolHint').textContent = { select: '機器をタップで選択・ドラッグで移動。破線ケーブルをタップで接続', wire: '接続する2台を順にタップ', del: '機器またはケーブルをタップで削除' }[UI.mode];
    UI.dirty = true;
  }));
  $('#cable').addEventListener('change', (e) => { UI.cable = e.target.value; });
  const addSel = $('#addDev');
  addSel.innerHTML = '<option value="">＋ 機器を追加</option>' + Object.entries(NL.TYPES).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('');
  addSel.addEventListener('change', () => {
    const t = addSel.value;
    addSel.value = '';
    if (!t) return;
    const cloud = t === 'mgmt' || t === 'cloudgw';
    const n = S.devs.length;
    const d = NL.add(t, { x: cloud ? 1000 + (n % 3) * 70 : 180 + (n % 5) * 120, y: 140 + ((n * 97) % 480) });
    if (NL.TYPES[t].cls === 'host' && t !== 'laptop' && t !== 'pc') d.cfg.mode = 'static';
    select(d);
  });

  // ---------- 再生制御・シナリオ ----------
  const scn = $('#scn');
  scn.innerHTML = NL.SCENARIOS.map((s) => `<option value="${s.id}">${esc(s.title.split('：')[0])}：${esc(s.title.split('：')[1] || '')}</option>`).join('');
  function load(id) {
    NL.loadScenario(id);
    UI.sel = null; UI.selLink = null; UI.pkt = null; UI.pktMeta = null; UI.lastLog = 0; UI.wireFrom = null;
    $('#logList').innerHTML = '';
    paneScn(); paneDev(); panePkt();
    setTab('scn');
    UI.dirty = true;
    try { localStorage.setItem('netlab.scn', id); } catch (e) { /* 保存できない環境では無視 */ }
  }
  scn.addEventListener('change', () => load(scn.value));
  $('#play').addEventListener('click', () => {
    S.paused = !S.paused;
    $('#play').textContent = S.paused ? '▶ 再生' : '⏸ 一時停止';
  });
  $('#speed').addEventListener('change', (e) => { S.speed = +e.target.value; });

  // ---------- タブ ----------
  function setTab(t) {
    UI.tab = t;
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('on', p.id === 'pane-' + t));
  }
  document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

  function toast(m) {
    const t = $('#toast');
    t.textContent = m;
    t.classList.add('on');
    clearTimeout(toast.h);
    toast.h = setTimeout(() => t.classList.remove('on'), 2600);
  }

  // ---------- シナリオ欄 ----------
  function paneScn() {
    const c = NL.cur;
    if (!c) return;
    const sc = c.sc;
    $('#pane-scn').innerHTML = `
      <h2>${esc(sc.title)}</h2>
      <p class="lead">${esc(sc.lead)}</p>
      ${sc.body.map((b) => `<p>${esc(b)}</p>`).join('')}
      ${c.goals.length ? '<h3>達成目標</h3><ul class="goals" id="goals"></ul><div id="clear"></div>' : ''}
      ${sc.hints.length ? `<details><summary>ヒント</summary><ul>${sc.hints.map((h) => `<li>${esc(h)}</li>`).join('')}</ul></details>` : ''}
      <div class="btns"><button data-act="reset">このシナリオを最初から</button></div>
      <details class="howto"><summary>使い方・色の見かた</summary>
        <ul>
          <li>機器をタップ → 「機器設定」タブで IP・GW・SNTP・ポートを変更、Ping やポート疎通テストを実行。</li>
          <li>ケーブルをタップ → 抜く／挿す。ポートの丸が緑ならリンクアップ、灰色はリンクダウン。</li>
          <li>流れているパケットをタップ（またはログの行をタップ）→ 「パケット」タブでヘッダの中身を確認。</li>
          <li>IP バッジ: <span class="sw ip">固定IP</span> <span class="sw dhcp">DHCP</span> <span class="sw ll">リンクローカル 169.254</span> <span class="sw err">未設定</span></li>
          <li>パケット: <span class="sw p-arp">ARP</span> <span class="sw p-dhcp">DHCP</span> <span class="sw p-icmp">ICMP</span> <span class="sw p-sntp">SNTP</span> <span class="sw p-tcp">TCP</span> <span class="sw p-icmperr">ICMPエラー</span></li>
          <li>時間はシミュレーション時間です。右上の倍速で早送りできます（DHCPの待ち時間は短縮、RFC 3927 の Probe/Announce 間隔は規定どおり）。</li>
        </ul>
      </details>`;
    updGoals(true);
  }
  function updGoals(force) {
    const c = NL.cur;
    const ul = $('#goals');
    if (!c || !ul) return;
    const st = c.goals.map(([, f]) => { try { return !!f(); } catch (e) { return false; } });
    const html = c.goals.map(([t], i) => `<li class="${st[i] ? 'done' : ''}"><span class="ck">${st[i] ? '✓' : ''}</span>${esc(t)}</li>`).join('');
    if (force || ul.dataset.h !== html) { ul.innerHTML = html; ul.dataset.h = html; }
    const req = c.goals.map((g, i) => (g[0].startsWith('（任意）') ? true : st[i]));
    const all = req.every(Boolean);
    if (all && !c.done) { c.done = true; toast('🎉 このステップの目標をすべて達成しました'); }
    $('#clear').innerHTML = c.done ? '<div class="clear">🎉 クリア！ 次のステップへ進みましょう</div>' : '';
  }

  // ---------- 機器設定欄 ----------
  const SVC_STATE = { open: 'OPEN', closed: 'CLOSED', filtered: '遮断（FW）' };
  function ipBits(ipn, p) {
    let s = '';
    for (let i = 31; i >= 0; i--) {
      const b = (ipn >>> i) & 1;
      s += `<i class="${31 - i < p ? 'n' : 'h'}">${b}</i>`;
      if (i % 8 === 0 && i) s += '<b>.</b>';
    }
    return s;
  }
  function dotted(ipn, p) {
    const o = [ipn >>> 24, (ipn >>> 16) & 255, (ipn >>> 8) & 255, ipn & 255];
    return o.map((v, k) => {
      const nb = Math.max(0, Math.min(8, p - k * 8));
      const cls = nb === 8 ? 'n' : nb === 0 ? 'h' : 'm';
      return `<span class="${cls}">${v}</span>`;
    }).join('.');
  }
  function bitsBlock(ipn, p, title) {
    if (ipn == null || p == null) return '';
    const net = netOf(ipn, p), bc = (net | ~pmask(p)) >>> 0;
    return `<div class="bits"><div class="bt">${esc(title || '')} <span class="dot">${dotted(ipn, p)}</span>/${p}</div>
      <div class="bin">${ipBits(ipn, p)}</div>
      <div class="bin mask">${ipBits(pmask(p), p)}</div>
      <div class="bk"><span class="sw n">ネットワーク部 ${p}bit</span><span class="sw h">ホスト部 ${32 - p}bit</span></div>
      <div class="bk2">ネットワークアドレス ${n2ip(net)} ／ ブロードキャスト ${n2ip(bc)} ／ マスク ${NL.u.mask(p)}</div></div>`;
  }

  function paneDev() {
    const p = $('#pane-dev');
    const d = UI.sel;
    if (UI.selLink) { p.innerHTML = linkPane(UI.selLink); return; }
    if (!d) { p.innerHTML = '<p class="empty">キャンバス上の機器かケーブルをタップすると、ここに設定と状態が表示されます。</p>'; return; }
    const k = NL.TYPES[d.type].cls;
    let s = `<div class="dh"><div class="dic"><svg viewBox="-16 -16 32 32">${icon(d.type)}</svg></div><div><input class="nmi" data-f="name" value="${esc(d.name)}"><div class="sub">${esc(NL.TYPES[d.type].label)} ・ ${d.zone === 'cloud' ? 'クラウド側' : 'オンプレ側'}</div></div></div>`;
    if (k === 'host') s += hostPane(d);
    else if (k === 'router') s += routerPane(d);
    else s += switchPane(d);
    p.innerHTML = s;
    updDyn(true);
  }
  function portsSection() {
    return '<section><h4>物理ポート（L1）</h4><div data-dyn="ports"></div></section>';
  }
  function hostPane(d) {
    const c = d.cfg;
    const svcRows = Object.keys(d.svc).map((k) => `<tr><td>${esc(NL.SVC_NAMES[k] || k)}</td><td class="mono">${k === 'icmp' ? 'ICMP' : k.toUpperCase().replace('/', ' ')}</td><td><select data-svc="${k}">${Object.entries(SVC_STATE).map(([v, t]) => `<option value="${v}" ${d.svc[k] === v ? 'selected' : ''}>${t}</option>`).join('')}</select></td></tr>`).join('');
    return `
    <section><h4>状態</h4><div data-dyn="hstat"></div></section>
    <section><h4>IPアドレス設定（L3）</h4>
      <div class="seg"><label><input type="radio" name="mode" value="static" ${c.mode === 'static' ? 'checked' : ''}> 固定IP（Static）</label><label><input type="radio" name="mode" value="dhcp" ${c.mode === 'dhcp' ? 'checked' : ''}> 自動取得（DHCP）</label></div>
      <div class="frm ${c.mode === 'dhcp' ? 'dim' : ''}" id="staticFrm">
        <label>IPアドレス<input data-c="ip" value="${esc(c.ip)}" placeholder="192.168.10.11" inputmode="decimal"></label>
        <label>サブネットマスク<input data-c="mask" value="${esc(c.mask)}" placeholder="255.255.255.0 または /24"></label>
        <label>デフォルトGW<input data-c="gw" value="${esc(c.gw)}" placeholder="192.168.10.1（空欄可）" inputmode="decimal"></label>
      </div>
      <div class="btns"><button class="pri" data-act="apply">設定を適用</button>${c.mode === 'dhcp' ? '<button data-act="renew">DHCP を今すぐ再取得</button>' : ''}</div>
      <div data-dyn="bits"></div>
    </section>
    <section><h4>内部時計と SNTP（UDP 123）</h4>
      <div data-dyn="clock"></div>
      ${d.type === 'sntp' ? `<p class="note">この機器は SNTP サーバです（Stratum ${d.stratum}・参照 ${esc(d.refId)}）。UDP 123 が OPEN のとき要求に応答します。</p>` : `
      <label class="one">SNTPサーバ<input data-c="sntp" value="${esc(c.sntp)}" placeholder="192.168.10.5" inputmode="decimal"></label>
      <div class="btns"><button class="pri" data-act="sync">今すぐ同期</button><button data-act="skew">時計をずらす</button></div>`}
      <div data-dyn="sntp"></div>
    </section>
    ${d.type === 'controller' ? `<section><h4>管理サーバへの定期ステータス通信</h4>
      <label class="one">管理サーバIP<input data-c="mgmt" value="${esc(c.mgmt)}" placeholder="198.51.100.10" inputmode="decimal"></label>
      <div class="btns"><button data-act="status">今すぐ送信（TCP 443）</button></div><div data-dyn="mgmt"></div></section>` : ''}
    <section><h4>通信テスト</h4>
      <div class="row"><input id="tDst" placeholder="宛先IP 例: 192.168.10.11" value="${esc(UI.lastDst || '')}" inputmode="decimal"><button class="pri" data-act="ping">Ping</button></div>
      <div class="row"><select id="tProto"><option value="tcp">TCP</option><option value="udp">UDP</option></select><input id="tPort" placeholder="ポート 例: 443" value="${esc(UI.lastPort || '')}" inputmode="numeric"><button data-act="port">ポート疎通</button></div>
      <div data-dyn="test"></div>
    </section>
    <section><h4>ポート番号（待ち受け状態）</h4>
      <p class="note">1台の機器の中で、届いたデータをどの機能に渡すかを決める番号です。0〜1023 はウェルノウンポート、49152〜65535 はクライアントが一時的に使う動的ポート（RFC 6335）。</p>
      <table class="svc">${svcRows}</table></section>
    <section><h4>ARP テーブル（IP → MAC）</h4><div data-dyn="arp"></div></section>
    ${portsSection()}`;
  }
  function routerPane(d) {
    const ifRows = d.ifs.map((i, k) => `<div class="ifrow"><b>${esc(i.name)}</b>
      <input data-if="${k}" data-k="cfgIp" value="${esc(i.cfgIp)}" placeholder="IP" inputmode="decimal">
      <input data-if="${k}" data-k="cfgMask" value="${esc(i.cfgMask)}" placeholder="マスク">
      <select data-if="${k}" data-k="nat"><option value="">NAT: 対象外</option><option value="inside" ${i.nat === 'inside' ? 'selected' : ''}>NAT: 内側</option><option value="outside" ${i.nat === 'outside' ? 'selected' : ''}>NAT: 外側</option></select></div>`).join('');
    const fwRows = d.fw.rules.map((r, k) => `<div class="fwrow">
      <select data-fw="${k}" data-k="proto"><option value="udp" ${r.proto === 'udp' ? 'selected' : ''}>UDP</option><option value="tcp" ${r.proto === 'tcp' ? 'selected' : ''}>TCP</option><option value="icmp" ${r.proto === 'icmp' ? 'selected' : ''}>ICMP</option></select>
      <input data-fw="${k}" data-k="port" value="${esc(r.port || '')}" placeholder="宛先ポート" inputmode="numeric">
      <select data-fw="${k}" data-k="action" class="${r.action === 'DROP' ? 'bad' : 'good'}"><option value="DROP" ${r.action === 'DROP' ? 'selected' : ''}>DROP（遮断）</option><option value="ALLOW" ${r.action === 'ALLOW' ? 'selected' : ''}>ALLOW（許可）</option></select>
      <button data-act="fwdel" data-k="${k}">削除</button></div>`).join('') || '<p class="note">ルールなし（すべて許可）</p>';
    return `
    <section><h4>インターフェース</h4>${ifRows}<div class="btns"><button class="pri" data-act="ifapply">インターフェース設定を適用</button></div></section>
    <section><h4>ルーティングテーブル</h4><div data-dyn="rtable"></div>
      <div class="addrt"><input id="rDst" placeholder="宛先 0.0.0.0" inputmode="decimal"><input id="rMask" placeholder="マスク 0.0.0.0 または /0"><input id="rNh" placeholder="次ホップ" inputmode="decimal"><button data-act="radd">追加</button></div>
      ${d.type === 'router' ? '<div class="btns"><button class="pri" data-act="rdef">デフォルトルート 0.0.0.0/0 → 203.0.113.1 を追加</button></div>' : ''}
      <p class="note">宛先IPと各経路を「マスクで切り出したネットワーク部」で比べ、一致した中で最も長いマスク（ロンゲストマッチ）を使います。0.0.0.0/0 はどの宛先にも一致する最後の受け皿です。</p></section>
    ${d.type === 'router' ? `<section><h4>NAT（NAPT）</h4><label class="chk"><input type="checkbox" data-act="nat" ${d.nat.on ? 'checked' : ''}> 内側→外側の通信で送信元をWAN側アドレスに変換する</label><div data-dyn="nat"></div></section>
    <section><h4>ファイアウォール（内側 → 外側の転送に適用）</h4>${fwRows}<div class="btns"><button data-act="fwadd">ルールを追加</button></div></section>
    <section><h4>DHCP サーバ（LAN 側）</h4><label class="chk"><input type="checkbox" data-act="dhcp" ${d.dhcp.on ? 'checked' : ''}> DHCP サーバ機能を有効にする</label>
      <div class="frm"><label>割り当て範囲（ホスト番号）<span class="pair"><input data-dh="start" value="${d.dhcp.start}" inputmode="numeric"> 〜 <input data-dh="end" value="${d.dhcp.end}" inputmode="numeric"></span></label><label>NTPサーバ（オプション42）<input data-dh="ntp" value="${esc(d.dhcp.ntp)}" inputmode="decimal"></label></div><div data-dyn="leases"></div></section>` : ''}
    <section><h4>ARP テーブル</h4><div data-dyn="rarp"></div></section>
    ${portsSection()}`;
  }
  function switchPane() {
    return `<section><h4>MACアドレステーブル（L2）</h4><p class="note">受信したフレームの送信元MACと受信ポートを覚えます。宛先MACが表にあればそのポートだけへ、ない／ブロードキャストなら他の全ポートへ流します（フラッディング）。</p>
      <div data-dyn="mt"></div><div class="btns"><button data-act="mtclear">テーブルをクリア</button></div></section>${portsSection()}`;
  }
  function linkPane(l) {
    const k = { lan: 'LANケーブル（UTP）', fiber: '光ファイバー', wan: 'WAN回線' }[l.kind];
    const up = NL.linkUp(l);
    return `<div class="dh"><div><div class="nmi ro">${k}</div><div class="sub">${esc(l.a.dev.name)}（${esc(l.a.dev.ports[l.a.port].name)}） ⇔ ${esc(l.b.dev.name)}（${esc(l.b.dev.ports[l.b.port].name)}）</div></div></div>
      <section><h4>リンク状態</h4><p class="lstate ${up ? 'ok' : 'err'}">${up ? '● リンクアップ（両端のLEDが緑）' : l.plugged ? '○ リンクダウン（ポートが無効化されている）' : '○ 未接続（ケーブルが抜けている）'}</p>
      <p class="note">物理的につながっていない、またはリンクダウンのときは、どんなフレームも流れません。</p>
      <div class="btns">${l.plugged ? '<button class="pri" data-act="unplug">ケーブルを抜く</button>' : '<button class="pri" data-act="plug">ケーブルを挿す</button>'}
      <select data-act="lkind"><option value="lan" ${l.kind === 'lan' ? 'selected' : ''}>LANケーブル</option><option value="fiber" ${l.kind === 'fiber' ? 'selected' : ''}>光ファイバー</option><option value="wan" ${l.kind === 'wan' ? 'selected' : ''}>WAN回線</option></select>
      <button data-act="ldel">ケーブルを取り外す</button></div></section>`;
  }

  // 動的部分（入力欄は再描画しない）
  function setDyn(key, html) {
    const el = document.querySelector(`#pane-dev [data-dyn="${key}"]`);
    if (el && el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; }
  }
  function portsHtml(d) {
    return '<table class="tbl">' + d.ports.map((p, i) => {
      const up = d.portUp(i);
      const peer = p.link ? (p.link.a.dev === d && p.link.a.port === i ? p.link.b : p.link.a) : null;
      return `<tr><td><span class="ledi ${up ? 'on' : ''}"></span>${esc(p.name)}</td><td>${peer ? esc(peer.dev.name) + '（' + esc(peer.dev.ports[peer.port].name) + '）' : '<span class="dimt">未接続</span>'}</td>
        <td>${p.link ? (p.link.plugged ? `<button data-act="punplug" data-k="${i}">抜く</button>` : `<button data-act="pplug" data-k="${i}">挿す</button>`) : ''}<button data-act="padmin" data-k="${i}">${p.admin ? '無効化' : '有効化'}</button></td></tr>`;
    }).join('') + '</table>';
  }
  function arpHtml(map) {
    if (!map.size) return '<p class="dimt">（空）</p>';
    return '<table class="tbl mono">' + [...map].map(([ip, e]) => `<tr><td>${n2ip(ip)}</td><td>${e.mac}</td><td class="dimt">${esc(NL.byMac(e.mac))}</td></tr>`).join('') + '</table>';
  }
  function updDyn() {
    const d = UI.sel;
    if (UI.selLink) {
      if (!S.links.includes(UI.selLink)) { UI.selLink = null; paneDev(); }
      return;
    }
    if (!d) return;
    if (d.removed) { UI.sel = null; paneDev(); return; }
    const k = NL.TYPES[d.type].cls;
    setDyn('ports', portsHtml(d));
    if (k === 'host') {
      const b = hostIpBadge(d);
      setDyn('hstat', `<table class="tbl"><tr><th>リンク</th><td>${d.up ? '<span class="ok">● リンクアップ</span>' : '<span class="err">○ リンクダウン</span>'}</td></tr>
        <tr><th>MAC</th><td class="mono">${d.mac}</td></tr>
        <tr><th>現在のIP</th><td><span class="pilli ${b.c}">${esc(b.t)}</span></td></tr>
        <tr><th>取得方法</th><td>${{ static: '固定IP', dhcp: 'DHCP', linklocal: 'リンクローカル（RFC 3927 自己割り当て）' }[d.src] || '—'}</td></tr>
        <tr><th>デフォルトGW</th><td class="mono">${d.gw ? n2ip(d.gw) : '<span class="dimt">なし</span>'}</td></tr></table>
        ${d.src === 'linklocal' ? '<p class="note warn">リンクローカルは同じL2セグメント内でだけ使えるアドレスです。ルータはこのアドレスを転送しません（RFC 3927）。</p>' : ''}`);
      setDyn('bits', d.ip ? bitsBlock(d.ip, d.prefix, '現在のアドレス') : (() => { const ip = ip2n(d.cfg.ip), p = parsePrefix(d.cfg.mask); return d.cfg.mode === 'static' && ip != null && p != null ? bitsBlock(ip, p, '入力中の設定') : ''; })());
      const cs = NL.clockState(d), c = NL.fmtClock(d.clock()), tr = NL.fmtClock(NL.now());
      setDyn('clock', `<div class="clockbox ${cs.cls}"><div class="big">${c.date} <b>${c.time}</b></div><div>${esc(cs.tag)}（正確な時刻との差 ${NL.fmtOff(d.clockOff)}）</div><div class="dimt">正確な時刻 ${tr.date} ${tr.time}</div></div>`);
      if (d.type !== 'sntp') {
        const L = d.sntpLast;
        setDyn('sntp', (d.sntpErr ? `<p class="err">直近の失敗: ${esc(d.sntpErr)}</p>` : '') + (L ? `<table class="tbl mono ts">
          <tr><th>T1 送信（端末の時計）</th><td>${NL.fmtTs(L.T1)}</td></tr><tr><th>T2 受信（サーバ）</th><td>${NL.fmtTs(L.T2)}</td></tr>
          <tr><th>T3 返信（サーバ）</th><td>${NL.fmtTs(L.T3)}</td></tr><tr><th>T4 受信（端末の時計）</th><td>${NL.fmtTs(L.T4)}</td></tr>
          <tr><th>ズレ t=((T2−T1)+(T3−T4))/2</th><td>${NL.fmtOff(L.t)}</td></tr><tr><th>往復遅延 d=(T4−T1)−(T3−T2)</th><td>${L.d.toFixed(0)} ms</td></tr>
          <tr><th>サーバ</th><td>${n2ip(L.srv)}（Stratum ${L.stratum}・${esc(L.ref)}）</td></tr></table>` : '<p class="dimt">まだ同期していません。</p>'));
      }
      if (d.type === 'controller') setDyn('mgmt', d.mgmtOk == null ? '<p class="dimt">未送信</p>' : d.mgmtOk ? '<p class="ok">✓ 管理サーバへ到達しています</p>' : `<p class="err">✕ ${esc(d.mgmtErr || '失敗')}</p>`);
      const lt = d.lastTest;
      setDyn('test', lt ? `<p class="${lt.ok ? 'ok' : 'err'}">${lt.ok ? '✓' : '✕'} ${lt.kind === 'ping' ? 'Ping' : lt.proto.toUpperCase() + ' ' + lt.port} → ${n2ip(lt.dst)}：${esc(lt.ok ? (lt.msg || '成功') : lt.msg)}</p>` : '');
      setDyn('arp', arpHtml(d.arp));
    } else if (k === 'router') {
      const rows = d.table();
      setDyn('rtable', '<p class="note">C=直接接続 ／ S=スタティック ／ D=デフォルトルート</p><table class="tbl mono rt"><tr><th>種別</th><th>宛先/マスク</th><th>次ホップ</th><th>IF</th><th></th></tr>' + rows.map((r) => r.bad
        ? `<tr class="bad"><td>?</td><td colspan="3">不正な経路 ${esc(r.r.dst)} ${esc(r.r.mask)} → ${esc(r.r.nh)}</td><td><button data-act="rdel" data-k="${r.idx}">削除</button></td></tr>`
        : `<tr class="${r.kind === 'D' ? 'def' : ''} ${r.up ? '' : 'down'}"><td title="${NL.ROUTE_KIND[r.kind]}">${r.kind}</td><td>${n2ip(r.dst)}/${r.prefix}</td><td>${r.nh ? n2ip(r.nh) : '直接'}</td><td>${r.ifc ? esc(r.ifc.name) : '<span class="err">到達不可</span>'}</td><td>${r.kind !== 'C' ? `<button data-act="rdel" data-k="${r.idx}">削除</button>` : ''}</td></tr>`).join('') + '</table>');
      if (d.type === 'router') {
        setDyn('nat', d.nat.map.length ? '<table class="tbl mono"><tr><th>種別</th><th>内側（変換前）</th><th>外側（変換後）</th></tr>' + d.nat.map.slice(-8).reverse().map((m) => `<tr><td>${m.proto}</td><td>${n2ip(m.inIp)}${m.proto === 'ICMP' ? '' : ':' + m.inPort}</td><td>${n2ip(m.outIp)}${m.proto === 'ICMP' ? '' : ':' + m.outPort}</td></tr>`).join('') + '</table>' : '<p class="dimt">変換表は空です</p>');
        const ls = Object.entries(d.dhcp.leases);
        setDyn('leases', ls.length ? '<table class="tbl mono">' + ls.map(([m, ip]) => `<tr><td>${n2ip(ip)}</td><td>${m}</td><td class="dimt">${esc(NL.byMac(m))}</td></tr>`).join('') + '</table>' : '');
      }
      setDyn('rarp', d.ifs.map((i) => `<div class="sub">${esc(i.name)}</div>${arpHtml(i.arp)}`).join(''));
    } else {
      const now = performance.now();
      setDyn('mt', d.mt.size ? '<table class="tbl mono"><tr><th>MACアドレス</th><th>ポート</th><th>機器</th></tr>' + [...d.mt].map(([m, e]) => `<tr class="${now - (d.flash[m] || 0) < 1500 ? 'flash' : ''}"><td>${m}</td><td>${esc(d.ports[e.port].name)}</td><td class="dimt">${esc(NL.byMac(m))}</td></tr>`).join('') + '</table>' : '<p class="dimt">（まだ何も学習していません）</p>');
    }
  }

  // パネル内のイベント（委譲）
  const pd = $('#pane-dev');
  pd.addEventListener('change', (e) => {
    const t = e.target, d = UI.sel;
    if (t.matches('input[name=mode]')) { $('#staticFrm').classList.toggle('dim', t.value === 'dhcp'); return; }
    if (UI.selLink && t.dataset.act === 'lkind') { UI.selLink.kind = t.value; UI.dirty = true; paneDev(); return; }
    if (!d) return;
    if (t.dataset.f === 'name') { d.name = t.value.trim() || d.name; UI.dirty = true; return; }
    if (t.dataset.svc) {
      d.svc[t.dataset.svc] = t.value;
      NL.log(d, t.value === 'open' ? 'ok' : 'warn', `${NL.SVC_NAMES[t.dataset.svc] || t.dataset.svc} を ${SVC_STATE[t.value]} に変更`);
      return;
    }
    if (t.dataset.act === 'nat') { d.nat.on = t.checked; NL.log(d, 'info', `NAT を${t.checked ? '有効' : '無効'}にしました`); UI.dirty = true; return; }
    if (t.dataset.act === 'dhcp') { d.dhcp.on = t.checked; NL.log(d, 'info', `DHCP サーバ機能を${t.checked ? '有効' : '無効'}にしました${t.checked ? '（DHCP 設定の端末は再試行時に取得します）' : ''}`); UI.dirty = true; return; }
    if (t.dataset.dh) { d.dhcp[t.dataset.dh] = t.value.trim(); return; }
    if (t.dataset.fw != null) {
      const r = d.fw.rules[+t.dataset.fw];
      r[t.dataset.k] = t.dataset.k === 'port' ? +t.value || '' : t.value;
      NL.log(d, r.action === 'DROP' ? 'warn' : 'ok', `FW ルールを「${r.proto.toUpperCase()} ${r.port || ''} → ${r.action}」に変更`);
      paneDev(); UI.dirty = true;
      return;
    }
    if (t.dataset.c === 'sntp' || t.dataset.c === 'mgmt') {
      d.cfg[t.dataset.c] = t.value.trim();
      NL.log(d, 'info', `${t.dataset.c === 'sntp' ? 'SNTPサーバ' : '管理サーバ'}を ${t.value.trim() || '（なし）'} に設定`);
      if (d.ip) d.services();
    }
  });
  pd.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.tagName === 'SELECT' || b.type === 'checkbox') return;
    const a = b.dataset.act, d = UI.sel, l = UI.selLink;
    if (l) {
      if (a === 'unplug') NL.setPlug(l, false);
      if (a === 'plug') NL.setPlug(l, true);
      if (a === 'ldel') { NL.unlink(l); UI.selLink = null; }
      paneDev(); UI.dirty = true;
      return;
    }
    if (!d) return;
    const val = (sel) => { const el = pd.querySelector(sel); return el ? el.value.trim() : ''; };
    switch (a) {
      case 'apply': {
        const mode = pd.querySelector('input[name=mode]:checked').value;
        d.applyCfg({ mode, ip: val('[data-c=ip]'), mask: val('[data-c=mask]') || '255.255.255.0', gw: val('[data-c=gw]'), sntp: val('[data-c=sntp]') || d.cfg.sntp, mgmt: pd.querySelector('[data-c=mgmt]') ? val('[data-c=mgmt]') : d.cfg.mgmt });
        paneDev();
        break;
      }
      case 'renew': d.startAddr(); break;
      case 'sync': d.cfg.sntp = val('[data-c=sntp]'); d.sntpSync(true); break;
      case 'skew': d.skew(); break;
      case 'status': d.cfg.mgmt = val('[data-c=mgmt]'); d.statusSend(); break;
      case 'ping': UI.lastDst = val('#tDst'); d.ping(UI.lastDst); break;
      case 'port': UI.lastDst = val('#tDst'); UI.lastPort = val('#tPort'); d.portTest(val('#tProto'), UI.lastPort, UI.lastDst); break;
      case 'punplug': NL.setPlug(d.ports[+b.dataset.k].link, false); break;
      case 'pplug': NL.setPlug(d.ports[+b.dataset.k].link, true); break;
      case 'padmin': NL.setAdmin(d, +b.dataset.k, !d.ports[+b.dataset.k].admin); NL.log(d, 'info', `ポート ${d.ports[+b.dataset.k].name} を${d.ports[+b.dataset.k].admin ? '有効化' : '無効化'}`); break;
      case 'ifapply':
        pd.querySelectorAll('[data-if]').forEach((el) => { d.ifs[+el.dataset.if][el.dataset.k] = el.value.trim(); });
        d.ifs.forEach((i) => d.applyIf(i));
        paneDev();
        break;
      case 'radd': {
        const r = { dst: val('#rDst'), mask: val('#rMask'), nh: val('#rNh') };
        if (ip2n(r.dst) == null || parsePrefix(r.mask) == null || ip2n(r.nh) == null) { toast('宛先・マスク・次ホップを正しく入力してください'); break; }
        d.routes.push(r);
        NL.log(d, 'ok', `経路を追加: ${r.dst}/${parsePrefix(r.mask)} → ${r.nh}`);
        paneDev();
        break;
      }
      case 'rdef':
        if (d.hasDefault('203.0.113.1')) { toast('デフォルトルートはすでにあります'); break; }
        d.routes.push({ dst: '0.0.0.0', mask: '0.0.0.0', nh: '203.0.113.1' });
        NL.log(d, 'ok', 'デフォルトルート 0.0.0.0/0 → 203.0.113.1（WAN側）を追加');
        paneDev();
        break;
      case 'rdel': { const r = d.routes.splice(+b.dataset.k, 1)[0]; if (r) NL.log(d, 'warn', `経路を削除: ${r.dst} ${r.mask} → ${r.nh}`); paneDev(); break; }
      case 'fwadd': d.fw.rules.push({ proto: 'tcp', port: 22, action: 'DROP' }); NL.log(d, 'warn', 'FW ルールを追加: TCP 22 → DROP'); paneDev(); break;
      case 'fwdel': { const r = d.fw.rules.splice(+b.dataset.k, 1)[0]; if (r) NL.log(d, 'ok', `FW ルール「${r.proto.toUpperCase()} ${r.port || ''} ${r.action}」を削除`); paneDev(); break; }
      case 'mtclear': d.mt.clear(); NL.log(d, 'l2', 'MACアドレステーブルをクリア'); break;
    }
    UI.dirty = true;
  });
  $('#pane-scn').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act=reset]');
    if (b) load(NL.cur.sc.id);
  });

  // ---------- ログ ----------
  const KCLS = { ok: 'ok', err: 'err', warn: 'warn', tx: 'tx', info: 'info', route: 'route', nat: 'nat', l2: 'l2' };
  function updLog() {
    const list = $('#logList');
    const fresh = S.log.filter((e) => e.id > UI.lastLog);
    if (!fresh.length) return;
    UI.lastLog = fresh[fresh.length - 1].id;
    const frag = document.createDocumentFragment();
    for (const e of fresh) {
      const li = document.createElement('li');
      li.className = 'lg ' + (KCLS[e.kind] || '') + (e.frame || e.meta ? ' clk' : '');
      li.dataset.id = e.id;
      li.innerHTML = `<span class="lt">${(e.t / 1000).toFixed(1)}s</span><span class="ld">${esc(e.dev || '—')}</span><span class="lx">${esc(e.text)}${e.frame ? ' <span class="lk">▸詳細</span>' : e.meta ? ' <span class="lk">▸判定</span>' : ''}</span>`;
      frag.prepend(li);
    }
    list.prepend(frag);
    while (list.children.length > 400) list.lastChild.remove();
  }
  $('#logList').addEventListener('click', (e) => {
    const li = e.target.closest('li.clk');
    if (!li) return;
    const en = S.log.find((x) => x.id === +li.dataset.id);
    if (en) showPkt(en.frame, en.meta, en);
  });
  $('#l2toggle').addEventListener('change', (e) => { $('#logList').classList.toggle('nol2', !e.target.checked); });
  $('#logClear').addEventListener('click', () => { $('#logList').innerHTML = ''; });

  // ---------- パケット詳細 ----------
  function showPkt(f, meta, en) {
    UI.pkt = f; UI.pktMeta = meta; UI.pktEntry = en || null;
    panePkt();
    setTab('pkt');
  }
  const mac = (m) => `<span class="mono">${m}</span>${NL.byMac(m) ? ` <span class="dimt">${esc(NL.byMac(m))}</span>` : ''}`;
  const ipd = (n) => `<span class="mono">${n2ip(n)}</span>${n === 0xffffffff ? ' <span class="dimt">（ブロードキャスト）</span>' : isLL(n) ? ' <span class="llt">リンクローカル</span>' : NL.u.isPrivate(n) ? ' <span class="dimt">プライベート</span>' : n ? ' <span class="dimt">グローバル</span>' : ' <span class="dimt">（未設定）</span>'}`;
  const portName = (p) => ({ 22: 'SSH', 53: 'DNS', 67: 'DHCP サーバ', 68: 'DHCP クライアント', 80: 'HTTP', 123: 'NTP/SNTP', 443: 'HTTPS', 502: 'Modbus/TCP', 554: 'RTSP' })[p] || (p >= 49152 ? '動的ポート' : '');
  function panePkt() {
    const p = $('#pane-pkt');
    const f = UI.pkt, m = UI.pktMeta;
    if (!f && !m) { p.innerHTML = '<p class="empty">流れているパケット、またはログの「▸詳細」「▸判定」をタップすると、ここにヘッダの中身が表示されます。</p>'; return; }
    let s = UI.pktEntry ? `<p class="pctx"><b>${esc(UI.pktEntry.dev || '')}</b>：${esc(UI.pktEntry.text)}</p>` : '';
    if (m && m.judge) {
      const j = m.judge, same = netOf(j.src, j.prefix) === netOf(j.dst, j.prefix);
      s += `<div class="layer jd"><h5>同一サブネット判定（端末の中で行う計算）</h5>${bitsBlock(j.src, j.prefix, '自分')}${bitsBlock(j.dst, j.prefix, '宛先')}
        <p>自分のマスク /${j.prefix} で両方のネットワーク部を切り出すと、${same ? `<b class="ok">一致 → 同一サブネット。宛先へ直接 ARP</b>` : `<b class="warn">不一致 → 別ネットワーク。${j.gw ? `ゲートウェイ ${n2ip(j.gw)} へ送る` : 'ゲートウェイがないので送れない'}</b>`}${isLL(j.dst) || isLL(j.src) ? '（リンクローカルは RFC 3927 により常に直接 ARP）' : ''}</p></div>`;
    }
    if (m && m.route) {
      const r = m.route;
      s += `<div class="layer rt"><h5>ルーティングテーブルの照合（宛先 ${n2ip(r.dst)}）</h5><table class="tbl mono">${(r.rows || []).map((x) => {
        const hit = r.hit && x.dst === r.hit.dst && x.prefix === r.hit.prefix;
        const match = netOf(r.dst, x.prefix) === x.dst;
        return `<tr class="${hit ? 'hit' : ''}"><td>${x.kind}</td><td>${n2ip(x.dst)}/${x.prefix}</td><td>${x.nh ? n2ip(x.nh) : '直接'}</td><td>${esc(x.ifn)}</td><td>${hit ? '◀ 採用（最長一致）' : match ? '一致' : '不一致'}</td></tr>`;
      }).join('')}</table>${r.hit ? '' : '<p class="err">一致する経路がないため破棄されました。</p>'}</div>`;
    }
    if (m && m.nat) s += `<div class="layer nat"><h5>NAT（NAPT）変換</h5><p class="mono big">${esc(m.nat.before)} <b>→</b> ${esc(m.nat.after)}</p><p>${m.nat.dir === 'out' ? '内側（プライベートIP）から外側へ出るとき、送信元IPとポートをルータの WAN 側アドレスに書き換え、対応を変換表に記録します。' : '戻ってきたパケットの宛先を、変換表をもとに元の端末のIPとポートへ戻します。'}</p></div>`;
    if (m && m.sntp) {
      const L = m.sntp;
      s += `<div class="layer sntp"><h5>SNTP の時刻計算（RFC 4330）</h5><table class="tbl mono ts"><tr><th>T1</th><td>${NL.fmtTs(L.T1)}</td></tr><tr><th>T2</th><td>${NL.fmtTs(L.T2)}</td></tr><tr><th>T3</th><td>${NL.fmtTs(L.T3)}</td></tr><tr><th>T4</th><td>${NL.fmtTs(L.T4)}</td></tr></table>
        <p>ズレ t = ((T2−T1)+(T3−T4))/2 = <b>${NL.fmtOff(L.t)}</b> ／ 往復遅延 d = (T4−T1)−(T3−T2) = <b>${L.d.toFixed(0)} ms</b></p></div>`;
    }
    if (f) {
      s += `<div class="layer l2"><h5>L2 イーサネットヘッダ</h5><table class="tbl"><tr><th>宛先MAC</th><td>${mac(f.dst)}</td></tr><tr><th>送信元MAC</th><td>${mac(f.src)}</td></tr><tr><th>タイプ</th><td class="mono">${f.type === 'ARP' ? '0x0806（ARP）' : '0x0800（IPv4）'}</td></tr></table></div>`;
      if (f.type === 'ARP') {
        const a = f.arp;
        const kind = a.op === 2 ? '応答（op=2）' : !a.spa ? 'Probe（op=1・送信元IP 0.0.0.0／RFC 3927）' : a.spa === a.tpa ? 'Announce（op=1・送信元IP＝対象IP）' : '要求（op=1）';
        s += `<div class="layer arp"><h5>ARP（RFC 826）— ${kind}</h5><table class="tbl"><tr><th>送信元MAC (sha)</th><td>${mac(a.sha)}</td></tr><tr><th>送信元IP (spa)</th><td>${ipd(a.spa)}</td></tr><tr><th>対象MAC (tha)</th><td class="mono">${a.tha}${a.op === 1 ? ' <span class="dimt">（要求時は不明）</span>' : ''}</td></tr><tr><th>対象IP (tpa)</th><td>${ipd(a.tpa)}</td></tr></table></div>`;
      } else {
        const ip = f.ip;
        const pn = { ICMP: 1, TCP: 6, UDP: 17 }[ip.proto];
        s += `<div class="layer l3"><h5>L3 IPv4 ヘッダ（RFC 791）</h5><table class="tbl"><tr><th>送信元IP</th><td>${ipd(ip.src)}${ip.nat && ip.nat.dir === 'out' ? ` <span class="natt">NAT前: ${n2ip(ip.nat.from)}${ip.nat.fromPort ? ':' + ip.nat.fromPort : ''}</span>` : ''}</td></tr><tr><th>宛先IP</th><td>${ipd(ip.dst)}${ip.nat && ip.nat.dir === 'in' ? ` <span class="natt">NAT前: ${n2ip(ip.nat.to)}${ip.nat.toPort ? ':' + ip.nat.toPort : ''}</span>` : ''}</td></tr><tr><th>TTL</th><td class="mono">${ip.ttl}</td></tr><tr><th>プロトコル番号</th><td class="mono">${pn}（${ip.proto}）</td></tr></table>
          ${ip.dst !== 0xffffffff && f.dst !== NL.BC && NL.byMac(f.dst) && ip.dst ? '<p class="note">宛先MACは「次に渡す機器」、宛先IPは「最終目的地」です。ルータを越えるたびにMACは書き換わり、IPは（NAT以外では）変わりません。</p>' : ''}</div>`;
        if (ip.proto === 'ICMP') {
          const i = ip.icmp;
          const tn = { 8: 'Echo Request（Ping 要求）', 0: 'Echo Reply（Ping 応答）', 3: '宛先到達不能', 11: '時間超過' }[i.type] || '';
          s += `<div class="layer l4"><h5>ICMP</h5><table class="tbl"><tr><th>タイプ/コード</th><td class="mono">${i.type}/${i.code}（${tn}${i.type === 3 ? ['：ネットワーク', '：ホスト', '', '：ポート'][i.code] || '' : ''}）</td></tr>${i.id ? `<tr><th>識別子</th><td class="mono">${i.id}</td></tr>` : ''}${i.orig ? `<tr><th>元のパケット</th><td class="mono">${i.orig.proto} ${n2ip(i.orig.src)}${i.orig.sp ? ':' + i.orig.sp : ''} → ${n2ip(i.orig.dst)}${i.orig.dp ? ':' + i.orig.dp : ''}</td></tr>` : ''}</table></div>`;
        } else {
          const l4 = ip.udp || ip.tcp;
          s += `<div class="layer l4"><h5>L4 ${ip.proto} ヘッダ</h5><table class="tbl"><tr><th>送信元ポート</th><td class="mono">${l4.sp} <span class="dimt">${portName(l4.sp)}</span></td></tr><tr><th>宛先ポート</th><td class="mono">${l4.dp} <span class="dimt">${portName(l4.dp)}</span></td></tr>${ip.tcp ? `<tr><th>フラグ</th><td class="mono">${ip.tcp.flags}</td></tr>` : ''}</table></div>`;
          if (l4.dhcp) {
            const h = l4.dhcp;
            s += `<div class="layer pay"><h5>DHCP ${h.op}</h5><table class="tbl mono"><tr><th>トランザクションID</th><td>${h.xid.toString(16)}</td></tr><tr><th>クライアントMAC</th><td>${h.chaddr}</td></tr>${h.yiaddr ? `<tr><th>割り当てIP</th><td>${n2ip(h.yiaddr)}/${h.prefix}</td></tr><tr><th>ルータ（GW）</th><td>${n2ip(h.router)}</td></tr>${h.ntp ? `<tr><th>NTPサーバ</th><td>${n2ip(h.ntp)}</td></tr>` : ''}` : ''}</table></div>`;
          }
          if (l4.sntp) {
            const n = l4.sntp;
            s += `<div class="layer pay"><h5>SNTP（NTPv4 形式）</h5><table class="tbl mono"><tr><th>モード</th><td>${n.mode}（${n.mode === 3 ? 'クライアント要求' : 'サーバ応答'}）・VN ${n.vn}</td></tr>${n.mode === 4 ? `<tr><th>Stratum</th><td>${n.stratum}（${n.stratum === 1 ? '一次参照' : '二次参照'}・${esc(n.ref)}）</td></tr><tr><th>Originate（=T1）</th><td>${NL.fmtTs(n.org)}</td></tr><tr><th>Receive（=T2）</th><td>${NL.fmtTs(n.recv)}</td></tr><tr><th>Transmit（=T3）</th><td>${NL.fmtTs(n.xmt)}</td></tr>` : `<tr><th>Transmit（=T1）</th><td>${NL.fmtTs(n.xmt)}</td></tr>`}</table></div>`;
          }
          if (ip.tcp && l4.dp === 443) s += '<p class="note">このシミュレータは接続の確立（SYN → SYN/ACK）までを扱い、HTTPS の中身（アプリケーション層）は扱いません。</p>';
        }
      }
    }
    p.innerHTML = s;
  }

  // ---------- メインループ ----------
  let last = performance.now(), acc = 0;
  function frame(now) {
    const dt = Math.min(100, now - last);
    last = now;
    if (!S.paused) NL.advance(dt * S.speed);
    acc += dt;
    if (UI.dirty || acc > 250) {
      renderStatic();
      UI.dirty = false;
      if (acc > 250) { acc = 0; updDyn(); updGoals(); updLog(); }
    }
    renderDynamic();
    requestAnimationFrame(frame);
  }

  // 起動
  let first = 's1';
  try { first = new URLSearchParams(location.search).get('step') || localStorage.getItem('netlab.scn') || 's1'; } catch (e) { /* 既定値 */ }
  if (!NL.SCENARIOS.some((s) => s.id === first)) first = 's1';
  scn.value = first;
  load(first);
  requestAnimationFrame(frame);
})();
