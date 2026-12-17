'use strict';
/* ネットワーク基礎シミュレータ — 画面 */
(function () {
  const S = NL.S;
  const { ip2n, n2ip, netOf, isLL, pmask, parsePrefix } = NL.u;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // [[用語ID|表示]] を辞典リンクにする（用語集にない ID は普通の文字にする）
  const rich = (t) => esc(t).replace(/\[\[([\w-]+)(?:\|([^\]]+))?\]\]/g, (m, id, lb) => (window.NLG && NLG.byId[id] ? `<a class="term" data-term="${id}">${lb || NLG.byId[id].t}</a>` : (lb || id)));
  const plain = (t) => String(t).replace(/\[\[([\w-]+)(?:\|([^\]]+))?\]\]/g, (m, id, lb) => lb || (window.NLG && NLG.byId[id] ? NLG.byId[id].t : id));
  window.NLrich = rich;
  // IP アドレスをタップでコピーできるようにする（タグの属性は変えず、文字の部分だけを包む。SPEC §3.4）
  const IPRE = /(^|[^\d.])(\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?)(?![\d.])/g;
  // 「/24」などのプレフィックス長はコピーに含めない（表示はそのまま）
  const wrapIPs = (html) => html.split(/(<textarea[\s\S]*?<\/textarea>)/).map((seg) => (seg.startsWith('<textarea') ? seg : wrapIPs0(seg))).join('');
  const wrapIPs0 = (html) => html.replace(/>([^<]+)</g, (m, t) => '>' + t.replace(IPRE, (x, pre, ip) => { const [a4, pl] = ip.split('/'); return `${pre}<span class="cpy" data-copy="${a4}" title="タップでコピー">${a4}</span>${pl ? '/' + pl : ''}`; }) + '<');
  function copyText(t) {
    const ok = () => toast(`📋 ${t} をコピーしました`);
    const fallback = () => { const ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); ok(); } catch (e) { toast('コピーできませんでした'); } ta.remove(); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(ok, fallback); else fallback();
  }
  document.addEventListener('click', (e) => {
    const c = e.target.closest && e.target.closest('.cpy[data-copy]');
    if (!c) return;
    e.preventDefault(); e.stopPropagation();
    copyText(c.dataset.copy);
  }, true);
  // 貼り付けた「192.168.10.11/24」などを、アドレスとプレフィックスに分ける
  const ipOnly = (v) => String(v || '').trim().split('/')[0].trim();
  const UI = (window.UI = { sel: null, selLink: null, mode: 'select', wireFrom: null, cable: 'utp', placing: null, tab: 'scn', pkt: null, pktMeta: null, l2: true, lastLog: 0, dirty: true, drafts: {}, open: {}, layer: (window.NLSET && NLSET.layer) || 'need' });
  // 表示レイヤ（SPEC §3.4）：need はシナリオが必要とする種類だけ。異常（電源なし・未接続など）はどのレイヤでも表示する
  const LAYER_CATS = { phys: ['phys'], addr: ['addr'], time: ['time'], all: ['phys', 'addr', 'time', 'l2'] };
  function cats() {
    if (UI.layer === 'need') return (NL.cur && NL.cur.sc.layers) || LAYER_CATS.all;
    return LAYER_CATS[UI.layer] || LAYER_CATS.all;
  }
  const shows = (cat) => cats().includes(cat);
  UI.setLayer = (v) => { UI.layer = v; const el = $('#layer'); if (el) el.value = v; UI.dirty = true; };
  const svg = $('#stage');
  // キャンバスの大きさ（シナリオが NL.canvas で広げることがある。SPEC §3.4）
  let W = 1280, H = 760;
  const BW = 140, BH = 50;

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
      case 'nvr': return `<g ${c}><rect x="-13" y="-8" width="26" height="16" rx="2"/><path d="M-9 -4 V4 M-5 -4 V4 M-1 -4 V4"/><circle cx="8" cy="0" r="2.2"/></g>`;
      case 'switch': return `<g ${c}><rect x="-14" y="-7" width="28" height="14" rx="2"/><path d="M-9 -2 H-5 M-2 -2 H2 M5 -2 H9 M-9 3 H-5 M-2 3 H2 M5 3 H9"/></g>`;
      case 'router': return `<g ${c}><circle cx="0" cy="0" r="12"/><path d="M-7 -3 H5 L2 -6 M7 3 H-5 L-2 6"/></g>`;
      case 'ptz': return `<g ${c}><path d="M-10 -10 H10 V-6 H-10 Z"/><circle cx="0" cy="3" r="8"/><circle cx="0" cy="3" r="3.5"/></g>`;
      case 'injector': return `<g ${c}><rect x="-12" y="-8" width="24" height="16" rx="3"/><path d="M-2 -5 L-5 1 H1 L-2 6"/><path d="M5 -3 V3"/></g>`;
      case 'mc': return `<g ${c}><rect x="-13" y="-7" width="26" height="14" rx="3"/><path d="M-9 0 H-3 M3 0 H9 M-3 -3 L3 3 M-3 3 L3 -3"/></g>`;
      case 'onu': return `<g ${c}><rect x="-12" y="-9" width="24" height="18" rx="3"/><circle cx="-5" cy="0" r="2.5"/><path d="M1 -3 H8 M1 3 H8"/></g>`;
      case 'cloudgw': return `<g ${c}><path d="M-11 6 H9 A6 6 0 0 0 8 -5 A8 8 0 0 0 -7 -3 A5 5 0 0 0 -11 6 Z"/><path d="M-4 1 H4 M1 -2 L4 1 L1 4"/></g>`;
    }
    return '';
  }

  // ---------- バッジ ----------
  function hostIpBadge(h) {
    if (!NL.powerInfo(h).on) return { t: '⚡ 電源なし', c: 'err' };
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
    const pw0 = NL.powerInfo(d);
    if (!pw0.on) { out.push({ t: pw0.unplugged ? '🔌 電源プラグ未接続' : '⚡ 電源なし', c: 'err', cat: 'alert' }); return out; }
    if (k === 'passive') {
      if (d.type === 'monitor') { const src = NL.monitorSrc(d); out.push(src ? { t: `🖥 ${src.name} の画面を表示中`, c: 'okb', cat: 'alert' } : { t: '🖥 信号なし', c: 'plain', cat: 'alert' }); }
      if (d.type === 'pdu') { const n = S.devs.filter((x) => x.acSrc === d.id).length; out.push({ t: `コンセント ${n}／${(NL.ITEMS[d.item] || NL.ITEMS.pdu).outlets} 口使用`, c: 'plain', cat: 'phys' }); }
      if (d.type === 'rack') { const n = NL.rackDevs(d).length; out.push({ t: `${n} 台・空き ${rackFreeU(d)}U（タップでラック図）`, c: 'plain', cat: 'alert' }); }
      return out.filter((b) => b.cat === 'alert' || shows(b.cat));
    }
    if (k === 'rep') { out.push({ t: d.type === 'onu' ? '通信事業者の設備' : 'L1 中継器', c: 'plain', cat: 'phys' }); return out; }
    if (k === 'host') {
      const ib = hostIpBadge(d);
      ib.cat = d.phase === 'down' ? 'alert' : 'addr';
      out.push(ib);
      out.push(Object.assign(clockBadge(d), { cat: 'time' }));
      if (d.type === 'controller' && d.cfg.mgmt) out.push(Object.assign(d.mgmtOk == null ? { t: '管理通信 —', c: 'plain' } : d.mgmtOk ? { t: '管理通信 ✓', c: 'okb' } : { t: '管理通信 ✕', c: 'err' }, { cat: 'addr' }));
    } else if (k === 'router') {
      for (const i of d.ifs) out.push({ t: `${i.name} ${i.ip ? n2ip(i.ip) + '/' + i.prefix : '未設定'}`, c: d.portUp(i.pi) ? 'ip' : 'off', cat: 'addr' });
      const flags = [];
      if (d.type === 'router') {
        flags.push(d.hasDefault() ? '0.0.0.0/0 あり' : '0.0.0.0/0 なし');
        if (d.nat.on) flags.push('NAT');
        if (d.dhcp.on) flags.push('DHCP');
      }
      const drop = d.fw.rules.filter((r) => r.action === 'DROP');
      if (flags.length) out.push({ t: flags.join('・'), c: d.hasDefault() || d.type !== 'router' ? 'plain' : 'warnb', cat: 'addr' });
      if (drop.length) out.push({ t: `FW DROP: ${drop.map((r) => r.proto.toUpperCase() + (r.port ? ' ' + r.port : '')).join(', ')}`, c: 'err', cat: 'addr' });
    } else if (k === 'switch') {
      out.push({ t: `MACテーブル ${d.mt.size}件`, c: 'plain', cat: 'l2' });
    }
    return out.filter((b) => b.cat === 'alert' || shows(b.cat));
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

  // ---------- ラック（v7.14・SPEC §3.11）：載せた機器はラックの下に上から順に並べ、枠で囲む ----------
  function rackFreeU(r) {
    const U = (NL.ITEMS[r.item] || NL.ITEMS.rack).u; let used = 0;
    NL.rackDevs(r).forEach((x) => { used += Math.max(0, NL.ruOf(x)); });
    return U - used;
  }
  function layoutRacks() {
    for (const r of S.devs) {
      if (r.type !== 'rack') continue;
      const ds = NL.rackDevs(r).sort((a, b) => (NL.ruOf(a) === 0) - (NL.ruOf(b) === 0) || b.u - a.u);
      let y = r.y + BH + 14 + badges(r).length * 20;
      for (const d of ds) { if (d !== UI.dragDev) { d.x = r.x; d.y = y; } y += BH + 14 + badges(d).length * 20; }
      r._rb = y - 14;
      const fx = r.x - BW / 2 - 12, fy = r.y - BH / 2 - 10;
      r._fb = { x: fx, y: fy, w: BW + 24, h: Math.max(r._rb - fy + 4, BH + 60) };
    }
  }
  function rackFrameSVG(r) {
    const x = r.x - BW / 2 - 12, y = r.y - BH / 2 - 10, h = r._fb ? r._fb.h : (r._rb || r.y + BH / 2) - y + 4;
    return `<g class="rackf"><rect x="${x}" y="${y}" width="${BW + 24}" height="${h}" rx="6"/><line x1="${x + 6}" y1="${y + 4}" x2="${x + 6}" y2="${y + h - 4}"/><line x1="${x + BW + 18}" y1="${y + 4}" x2="${x + BW + 18}" y2="${y + h - 4}"/></g>`;
  }
  function devSVG(d) {
    const sel = UI.sel === d;
    let s = `<g class="dev t-${d.type}${sel ? ' sel' : ''}${UI.wireFrom === d ? ' wiring' : ''}" data-dev="${d.id}" transform="translate(${d.x},${d.y})">`;
    s += `<rect class="box" x="${-BW / 2}" y="${-BH / 2}" width="${BW}" height="${BH}" rx="10"/>`;
    s += `<g transform="translate(${-BW / 2 + 25},1) scale(0.64)">${NLART.art(NLART.kindOf(d), NL.powerInfo(d).on)}</g>`;
    s += `<text class="nm" x="${-BW / 2 + 49}" y="-3">${esc(d.name)}</text>`;
    s += `<text class="ty" x="${-BW / 2 + 49}" y="13">${esc(d.label.length > 9 ? d.label.slice(0, 9) + '…' : d.label)}</text>`;
    if (d.fixed) s += `<text class="lock" x="${BW / 2 - 12}" y="-10">🔒</text>`;
    else if (plugable(d)) s += `<g class="plugb ${plugSt(d)}" data-plug="${d.id}" transform="translate(${BW / 2 - 4},${-BH / 2 + 4})"><circle r="10"/><text y="4" text-anchor="middle">🔌</text></g>`;
    if (d.rack && d.u) s += `<text class="ulab" x="${-BW / 2 - 15}" y="4" text-anchor="end">${d.u}U</text>`;
    if (d.type === 'switch') {
      const n = d.ports.length, gap = n > 8 ? 11 : 12, x0 = -((n - 1) * gap) / 2;
      d.ports.forEach((p, i) => {
        const up = d.portUp(i);
        s += `<rect class="sled ${up ? 'on' : p.link ? 'down' : ''} ${p.kind === 'sfp' ? 'sfp' : ''}" x="${x0 + i * gap - 4}" y="${BH / 2 - 7}" width="8" height="4" rx="1"/>`;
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
    if (shows('phys')) s += lab(p, q, l.a) + lab(q, p, l.b);
    else s += `<circle class="led ${up ? 'on' : ''}" cx="${p[0]}" cy="${p[1]}" r="5"/><circle class="led ${up ? 'on' : ''}" cx="${q[0]}" cy="${q[1]}" r="5"/>`;
    if (!l.plugged) {
      const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
      s += `<g class="unp" transform="translate(${mx},${my})"><rect x="-58" y="-11" width="116" height="22" rx="11"/><text y="4">✕ 未接続（タップで接続）</text></g>`;
    } else if (!up) {
      const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
      const why = NL.linkCheck(l) ? '✕ 規格・距離の不一致' : (!l.a.dev.ports[l.a.port].admin || !l.b.dev.ports[l.b.port].admin) ? 'ポート無効' : '⚡ 電源なし';
      const w = tw(why) + 20;
      s += `<g class="unp" transform="translate(${mx},${my})"><rect x="${-w / 2}" y="-11" width="${w}" height="22" rx="11"/><text y="4">${why}</text></g>`;
    }
    if (l.kind !== 'utp' && l.kind !== 'dc') {
      const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
      const tag = l.kind === 'carrier' ? '事業者回線' : `${l.kind === 'mmf' ? 'MM' : l.kind === 'coax' ? '同軸' : l.kind === 'dcw' ? 'DC電源' : l.kind === 'hdmi' ? 'HDMI' : 'SM'} ${NL.distance(l.a.dev, l.b.dev)} m`;
      if (l.plugged && up && shows('phys')) s += `<text class="ctag" x="${mx}" y="${my - 8}">${tag}</text>`;
    }
    return s + '</g>';
  }
  function zonesSVG() {
    const X = NL.ZONE_X;
    let s = `<g class="zones"><text class="zt" x="26" y="34">${esc(NL.zoneLabel || 'オンプレ（拠点LAN・プライベートアドレス）')}</text>
      <line class="zb" x1="${X + 4}" y1="20" x2="${X + 4}" y2="${H - 20}"/>
      <text class="zbt" transform="translate(${X - 2},${H / 2}) rotate(-90)">WAN 境界</text>${NL.compass ? `<g class="compass" transform="translate(${X - 30},30)"><path d="M0 -14 L7 6 L0 2 L-7 6 Z"/><text y="20" text-anchor="middle">北</text></g>` : ''}`;
    for (const p of NL.places) {
      const hot = UI.placing && !p.cloud ? ' hot' : '';
      s += `<g class="place${p.cloud ? ' cl' : ''}${hot}" data-place="${p.id}"><rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="14"/>
        <text class="pt" x="${p.x + 12}" y="${p.y + 20}">${esc(p.cloud ? 'クラウド／インターネット側（グローバルアドレス）' : p.name)}${p.dist && shows('phys') ? (p.dir ? `<tspan class="pd" x="${p.x + 12}" dy="16">${esc(p.dir)}・${p.dist} m</tspan>` : `<tspan class="pd">　事務所ラックから ${p.dist} m</tspan>`) : ''}</text></g>`;
    }
    return s + '</g>';
  }
  function renderStatic() {
    layoutRacks();
    let s = zonesSVG();
    s += '<g class="racks">' + S.devs.filter((d) => d.type === 'rack').map(rackFrameSVG).join('') + '</g>';
    s += '<g class="links">' + S.links.map(linkSVG).join('') + '</g>';
    s += '<g class="devs">' + S.devs.map(devSVG).join('') + '</g>';
    // 中身が変わらないときは作り直さない（指の下の機器の絵が入れ替わると、タップが届かないことがあるため）
    const st = $('#static');
    if (st.dataset.h !== s) { st.innerHTML = s; st.dataset.h = s; }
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
    const m = $('#world').getScreenCTM(); // 拡大・縮小（#world の変換）を含めて、キャンバスの座標に直す
    return m ? pt.matrixTransform(m.inverse()) : { x: 0, y: 0 };
  }
  // 押した瞬間ではなく「タップ（指やマウスを動かさずに離した）」で操作する（SPEC §3.4）。
  // 指で画面をスクロールしたときに、機器が置かれたり選択や配線が解除されたりしないようにするため。
  let drag = null, press = null;
  const TAP_PX = 8;
  svg.addEventListener('pointerdown', (e) => {
    if (e.button > 0 || UI.pinching) return;
    const pt = svgPt(e);
    press = { x: e.clientX, y: e.clientY, pt, target: e.target, moved: false };
    const de = e.target.closest('[data-dev]');
    if (de && UI.mode !== 'wire' && !UI.placing) {
      const d = NL.byId(de.dataset.dev);
      // マウスはそのままドラッグできる。タッチは、選択中の機器だけをドラッグできる（ほかはスクロール）
      if (d && !d.fixed && (e.pointerType === 'mouse' || UI.sel === d)) {
        drag = { d, ox: pt.x - d.x, oy: pt.y - d.y, sx: e.clientX, sy: e.clientY, moved: false, ox0: d.x, oy0: d.y };
        try { svg.setPointerCapture(e.pointerId); } catch (err) { /* 無視 */ }
      }
    }
  });
  svg.addEventListener('pointermove', (e) => {
    const pt = svgPt(e);
    UI.ptr = pt;
    if (press && !press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) > TAP_PX) press.moved = true;
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6) return;
    if (!drag.moved) { HIST.pend = null; beginAction(`${drag.d.name} を移動`); clearTimeout(HIST.t); HIST.dragging = true; }
    drag.moved = true;
    UI.dragDev = drag.d;
    drag.cx = e.clientX; drag.cy = e.clientY;
    const iw = $('#invWrap').getBoundingClientRect();
    drag.overInv = e.clientX >= iw.left && e.clientX <= iw.right && e.clientY >= iw.top && e.clientY <= iw.bottom;
    $('#invWrap').classList.toggle('droptrash', drag.overInv);
    drag.d.x = Math.round(Math.min(W - BW / 2 - 10, Math.max(BW / 2 + 10, pt.x - drag.ox)));
    drag.d.y = Math.round(Math.min(H - 70, Math.max(BH / 2 + 40, pt.y - drag.oy)));
    UI.dirty = true;
  });
  // ラックの枠の中か（v7.15）
  const rackAt = (x, y) => S.devs.find((r) => r.type === 'rack' && r._fb && x >= r._fb.x && x <= r._fb.x + r._fb.w && y >= r._fb.y && y <= r._fb.y + r._fb.h);
  function finishDrag() {
    const d = drag.d;
    UI.dragDev = null;
    $('#invWrap').classList.remove('droptrash');
    // インベントリへ落とした：取り外してインベントリに戻す（v7.15）
    if (drag.overInv) {
      NL.removeDev(d); NL.log(null, 'info', `${d.name} を取り外し、インベントリに戻しました`); toast(`${d.name} をインベントリに戻しました`);
      if (UI.sel === d) UI.sel = null; paneDev(); renderInv(); UI.dirty = true; HIST.dragging = false; endAction(); return;
    }
    // ラックの枠へ落とした：載せる。ラックの枠の外へ出した：降ろす（v7.15）
    if (d.type !== 'rack' && NL.ruOf(d) >= 0) {
      const r = rackAt(d.x, d.y);
      if (r && d.rack !== r.id) {
        const near = NL.rackDevs(r).filter((x) => NL.ruOf(x) > 0).sort((a, b) => Math.abs(a.y - d.y) - Math.abs(b.y - d.y))[0];
        const res = NL.mount(d, r, near ? near.u : undefined);
        if (res.err) { toast(res.err); d.x = drag.ox0; d.y = drag.oy0; } else toast(`${d.name} をラック ${r.name} に載せました`);
      } else if (!r && d.rack) { NL.unmount(d, true); toast(`${d.name} をラックから降ろしました`); }
    }
    const pl = NL.placeOf(d);
    if (!pl || pl.cloud) { toast('クラウド側には置けません'); d.x = drag.ox0; d.y = drag.oy0; }
    NL.refreshLinks();
    for (const p of d.ports) if (p.link && NL.linkCheck(p.link)) { NL.log(d, 'err', `移動により配線が成り立たなくなりました: ${NL.linkCheck(p.link)}`); toast(NL.linkCheck(p.link)); }
    // 動かしただけのときは、右側のタブを切り替えない（SPEC §3.4）。選択だけ移す
    if (UI.sel !== d) { UI.sel = d; UI.selLink = null; paneDev(); }
    UI.dirty = true;
    HIST.dragging = false; endAction();
  }
  svg.addEventListener('pointerup', () => {
    if (drag && drag.moved) finishDrag();
    else if (press && !press.moved && !UI.pinching && !UI.panning) tapAt(press);
    drag = null; press = null;
  });
  svg.addEventListener('pointercancel', () => { // ブラウザがスクロールを始めた
    if (drag && drag.moved) { drag.overInv = false; finishDrag(); }
    drag = null; press = null;
  });
  // スマホ：選択中の機器の上から始めた指の動きだけは、スクロールではなく移動にする
  svg.addEventListener('touchstart', (e) => {
    const de = e.target.closest && e.target.closest('[data-dev]');
    if (!de || UI.mode === 'wire' || UI.placing) return;
    const d = NL.byId(de.dataset.dev);
    if (d && !d.fixed && UI.sel === d) e.preventDefault();
  }, { passive: false });
  // 2 本指のときは、ブラウザ全体の拡大ではなく、キャンバスの拡大・縮小にする
  svg.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });

  function tapAt(p) {
    const t = p.target, pt = p.pt;
    const pg = t.closest('[data-plug]');
    if (pg && !UI.placing && UI.mode !== 'wire') { const d = NL.byId(pg.dataset.plug); if (d) { beginAction(`${d.name}：電源プラグを挿す／抜く`); NL.toggleAc(d); if (UI.sel === d) paneDev(); UI.dirty = true; } return; }
    const pk = t.closest('[data-uid]');
    if (pk) {
      const fl = S.flights.find((f) => String(f.f.uid) === pk.dataset.uid);
      if (fl) showPkt(fl.f, null);
      return;
    }
    const de = t.closest('[data-dev]');
    const le = t.closest('[data-link]');
    if (UI.placing && !de) {
      beginAction(`「${NL.ITEMS[NL.invGet(UI.placing).item].short}」を設置`);
      const r = NL.placeItem(UI.placing, pt.x, pt.y);
      if (r && r.err) { toast(r.err); return; }
      setPlacing(null); // 1 台置いたら通常の操作に戻る（続けて置くときは、もう一度カードを押す）
      select(r, true);
      return;
    }
    if (de) {
      const d = NL.byId(de.dataset.dev);
      if (!d) return;
      if (UI.mode === 'wire') {
        if (!UI.wireFrom) UI.wireFrom = d;
        else if (UI.wireFrom !== d) {
          const e2 = NL.invGet(UI.cable);
          if (!e2 || e2.n <= 0) { toast(`${NL.ITEMS[UI.cable].label} の在庫がありません`); UI.wireFrom = null; UI.dirty = true; return; }
          beginAction(`${NL.ITEMS[UI.cable].short}で ${UI.wireFrom.name} と ${d.name} を配線`);
          const r = NL.connect(UI.wireFrom, d, UI.cable, true, null, null, { inv: UI.cable });
          UI.wireFrom = null;
          if (r && r.err) { toast(r.err); NL.log(null, 'err', `接続できません: ${r.err}`); }
          else { setMode('select'); toast('つなぎました。続けて配線するときは、もう一度ケーブルのカードを押します'); } // 1 本つないだら通常の操作に戻る
        }
        hint();
        UI.dirty = true;
        return;
      }
      select(d, true);
      showDetailChip(d.name);
      return;
    }
    if (le) {
      const l = S.links.find((x) => x.id === le.dataset.link);
      if (!l) return;
      if (UI.mode === 'wire') return; // 配線中にケーブルをタップしても配線は続ける
      if (!l.plugged) { beginAction('ケーブルを挿す'); NL.setPlug(l, true); }
      selectLink(l);
      showDetailChip('ケーブル');
      return;
    }
    // 何もないところをタップしたら、配線・設置をやめる
    hideDetailChip();
    if (UI.mode === 'wire' || UI.placing) setMode('select');
  }
  // ネクストホップに指定できるネットワーク（インターフェースごと）
  function nhNets(d) {
    const L = (d.ifs || []).filter((i) => i.ip && i.prefix).map((i) => `${i.name} 側 ${NL.u.n2ip(NL.u.netOf ? NL.u.netOf(i.ip, i.prefix) : i.ip)}/${i.prefix}`);
    return L.length ? `（このルータでは ${L.join('・')} の中の相手）` : '';
  }
  // スマホで Ping・ポート疎通・今すぐ同期・今すぐ送信・アドレスの取り直しを押したら、キャンバスへ自動でスクロールして
  // パケットの流れを見せ、結果（機器の上に出る ✓・✕ の表示）が出たら元の位置へ戻す（SPEC §3.4）。途中で利用者が画面を触ったら戻さない
  let testWatch = null;
  function watchTest(d, dst, endRe) {
    if (!matchMedia('(max-width: 900px)').matches) return;
    if (dst == null) return;
    if (testWatch) testWatch.stop();
    const sc = $('#scroller'), box = $('#canvasBox'), bar = $('#bar');
    const back = { y: window.scrollY, x: sc.scrollLeft };
    // 送信元と宛先の中間が見えるよう横にもスクロールする
    const to = dst ? NL.S.devs.find((x) => x !== d && (x.ip === dst || (x.ifs || []).some((i) => i.ip === dst))) : null;
    const cx = to ? (d.x + to.x) / 2 : d.x;
    const k = sc.scrollWidth / 1280;
    sc.scrollTo({ left: Math.max(0, cx * k - sc.clientWidth / 2), behavior: 'smooth' });
    window.scrollTo({ top: Math.max(0, box.getBoundingClientRect().top + window.scrollY - (bar ? bar.offsetHeight : 0) - 4), behavior: 'smooth' });
    const t0 = Date.now(), p0 = performance.now();
    let cancelled = false, timer = 0, ret = 0, quiet = Date.now();
    const onUser = () => { cancelled = true; stop(); };
    const stop = () => { clearInterval(timer); clearTimeout(ret); ['touchstart', 'wheel', 'keydown'].forEach((ev) => window.removeEventListener(ev, onUser, true)); testWatch = null; };
    // スクロールの動きが落ち着いてから、利用者の操作を見張る
    setTimeout(() => { if (testWatch === w) ['touchstart', 'wheel', 'keydown'].forEach((ev) => window.addEventListener(ev, onUser, { capture: true, passive: true })); }, 700);
    timer = setInterval(() => {
      const done = NL.S.fx.some((f) => f.devId === d.id && f.at >= p0 && endRe.test(f.text));
      // 途中で捨てられたとき（応答待ちのタイムアウトは 30 秒）は、パケットの動きが 3 秒止まった時点で戻す
      if (NL.S.flights.length || S.paused) quiet = Date.now();
      if (!done && Date.now() - quiet < 3000 && Date.now() - t0 < 20000) return;
      clearInterval(timer);
      // 結果（✓・✕ の表示）を少し見せてから戻す
      ret = setTimeout(() => {
        if (cancelled) return;
        sc.scrollTo({ left: back.x, behavior: 'smooth' });
        window.scrollTo({ top: back.y, behavior: 'smooth' });
        stop();
      }, done ? 1600 : 0);
    }, 150);
    const w = { stop, back };
    testWatch = w;
  }
  UI._testWatch = () => testWatch;
  function revealPane() {
    hideDetailChip();
    if (matchMedia('(max-width: 900px)').matches) $('#side').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  // スマホ：キャンバスで機器やケーブルを選んでも詳細へ自動でスクロールしない。代わりに画面の下に「詳細を見る」を出す（Issue #10・SPEC §3.4）
  function showDetailChip(name) {
    if (!matchMedia('(max-width: 900px)').matches) return;
    let c = $('#detailChip');
    if (!c) { c = document.createElement('button'); c.id = 'detailChip'; c.type = 'button'; c.addEventListener('click', revealPane); document.body.appendChild(c); }
    c.textContent = `▼ ${name} の詳細を見る`;
    c.hidden = false;
  }
  function hideDetailChip() { const c = $('#detailChip'); if (c) c.hidden = true; }
  UI.hideDetailChip = hideDetailChip;
  UI.select = (d) => { select(d); setTab("dev"); };
  // 詳細欄が画面に入ったら、ボタンを消す
  window.addEventListener('scroll', () => { const c = $('#detailChip'); if (c && !c.hidden && $('#side').getBoundingClientRect().top < innerHeight * 0.6) c.hidden = true; }, { passive: true });

  function select(d, quiet) {
    UI.selLink = null;
    if (d) NL.emit('inspect', d, d.id);
    if (UI.sel !== d) { UI.sel = d; paneDev(); $('#pane-dev').scrollTop = 0; }
    setTab('dev');
    if (!quiet) revealPane();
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
  function setMode(m) {
    UI.mode = m; UI.wireFrom = null;
    if (m !== 'place') UI.placing = null;
    hint();
    renderInv();
    UI.dirty = true;
  }
  function hint() {
    let t = '機器はタップで選んで設定、ドラッグで移動。部材はインベントリからドラッグで出し入れします';
    const act = !!UI.placing || UI.mode === 'wire';
    if (UI.placing) t = `「${NL.ITEMS[NL.invGet(UI.placing).item].label}」を置く設置場所をタップ`;
    if (UI.mode === 'wire') t = UI.wireFrom ? `${UI.wireFrom.name} から — つなぐ相手をタップ` : `「${NL.ITEMS[UI.cable].label}」でつなぐ 1 台目をタップ`;
    $('#toolHint').textContent = t;
    $('#toolHint').classList.toggle('act', act);
    $('#toolCancel').hidden = !act;
    // 設置中・配線中は、浮かべたインベントリを 1 行に縮めて、キャンバスをタップしやすくする
    const iw = $('#invWrap'); if (iw) iw.classList.toggle('busy', act);
  }
  function setPlacing(key) { UI.placing = key; UI.mode = key ? 'place' : 'select'; UI.wireFrom = null; hint(); renderInv(); UI.dirty = true; }
  $('#toolCancel').addEventListener('click', () => setMode('select'));
  // シミュレーションの報告（自由記述のみ。SPEC §4.4）
  $('#simRv').addEventListener('click', () => {
    if (!window.NLREV || !NL.cur) return;
    const sc = NL.cur.sc, id = $('#scn').value;
    let goals = '';
    try { const ev = NL.evalGoals(); if (ev.length) goals = `完了条件 ${ev.filter((g) => g.ok).length}/${ev.length} 達成`; } catch (e) { /* 評価できないときは省く */ }
    const LN = { need: '必要な情報だけ', phys: '物理', addr: 'アドレス', time: '時刻', all: 'すべて' };
    const extra = [UI.sel ? `選択中の機器：${UI.sel.name}` : '', `表示：${LN[UI.layer] || UI.layer}`, goals, `画面幅 ${window.innerWidth} px`].filter(Boolean).join(' ／ ');
    NLREV.simDialog({ scn: id, li: Math.max(0, NL.SCENARIOS.findIndex((x) => x.id === id)), title: sc.title, text: plain(sc.situation), extra });
  });
  $('#layer').value = UI.layer;
  $('#layer').addEventListener('change', (e) => { UI.layerTouched = true; UI.setLayer(e.target.value); });

  // ---------- 元に戻す／やり直す（SPEC §3.4） ----------
  // 構成（機器・位置・設定・配線・在庫）が変わるたびに、変わる直前の状態を記録する。
  // 戻すときは記録から構成を組み立て直す。アドレスの取得などの動きは、組み立て直したあとにやり直される。
  const HIST = { undo: [], redo: [], pend: null, base: null, restoring: false };
  const HIST_MAX = 200;
  const cp = (o) => JSON.parse(JSON.stringify(o));
  function snapshot() {
    const devs = S.devs.map((d) => {
      const k = NL.TYPES[d.type].cls;
      const c = { id: d.id, type: d.type, cls: k, item: d.item, name: d.name, x: d.x, y: d.y, fixed: d.fixed, place: d.fixedPlace, invKey: d.invKey || null, power: d.power, pd: d.pd,
        ports: d.ports.map((p) => [p.name, p.kind, p.pse, p.sfp, p.admin]), acSrc: d.acSrc || null, rack: d.rack || null, u: d.u || 0 };
      if (k === 'host') Object.assign(c, { hcfg: cp(d.cfg), svc: cp(d.svc), stratum: d.stratum, refId: d.refId });
      if (k === 'switch' && d.seg) c.seg = d.seg.slice();
      if (k === 'router') Object.assign(c, { ifs: d.ifs.map((i) => ({ name: i.name, ip: i.cfgIp, mask: i.cfgMask, nat: i.nat })), routes: cp(d.routes), nat: d.nat.on, fw: cp(d.fw.rules), dhcp: { on: d.dhcp.on, start: d.dhcp.start, end: d.dhcp.end, ntp: d.dhcp.ntp, dns: d.dhcp.dns || '' }, svc: cp(d.svc) });
      return c;
    });
    const links = S.links.map((l) => [l.id, l.a.dev.id, l.a.port, l.b.dev.id, l.b.port, l.kind, l.plugged, l.fixed, l.inv || null]);
    const inv = NL.inv.map((e) => [e.key, e.n]);
    const dyn = {};
    S.devs.forEach((d) => { dyn[d.id] = { mac: d.mac, clockOff: d.clockOff, synced: d.synced, sntpLast: d.sntpLast || null, ifmacs: d.ifs ? d.ifs.map((i) => i.mac) : null }; });
    return { cfg: { devs, links, inv }, dyn };
  }
  const sigOf = (sn, noName) => JSON.stringify(noName ? sn.cfg.devs.map((d) => Object.assign({}, d, { name: '' })).concat([sn.cfg.links, sn.cfg.inv]) : sn.cfg);
  function restore(sn) {
    HIST.restoring = true;
    S.devs.forEach((d) => { d.removed = true; }); // 古い機器のタイマーを止める
    S.q = []; S.flights = []; S.fx = [];
    S.devs = []; S.links = [];
    for (const c of sn.cfg.devs) {
      const o = { name: c.name, x: c.x, y: c.y, item: c.item, fixed: c.fixed, place: c.place, power: c.power, pd: c.pd, acSrc: c.acSrc === undefined ? undefined : c.acSrc, rack: c.rack, u: c.u };
      if (c.cls === 'host') Object.assign(o, { cfg: cp(c.hcfg), svc: cp(c.svc), stratum: c.stratum, refId: c.refId });
      if (c.cls === 'router') Object.assign(o, { ifnames: c.ifs.map((i) => i.name), ifs: c.ifs.map((i) => ({ ip: i.ip, mask: i.mask, nat: i.nat })), routes: cp(c.routes), nat: c.nat, fw: cp(c.fw), dhcp: cp(c.dhcp) });
      if (c.cls === 'switch') o.portsDef = c.ports.map(([name, kind, pse]) => ({ name, kind, pse }));
      if (c.cls === 'switch' && c.seg) o.seg = c.seg.slice();
      const d = NL.add(c.type, o);
      d.id = c.id; d.invKey = c.invKey;
      if (c.cls === 'router') d.svc = cp(c.svc);
      d.ports.forEach((p, i) => { const q = c.ports[i]; if (q) { p.sfp = q[3]; p.admin = q[4]; } });
      const y = sn.dyn[c.id];
      if (y) {
        if (y.mac) d.mac = y.mac;
        if (d.ifs && y.ifmacs) { d.ifs.forEach((i, k) => { if (y.ifmacs[k]) i.mac = y.ifmacs[k]; }); d.mac = d.ifs[0].mac; }
        if (typeof y.clockOff === 'number') d.clockOff = y.clockOff;
        if ('synced' in d) { d.synced = !!y.synced; d.sntpLast = y.sntpLast; }
      }
    }
    for (const [id, a, pa, b, pb, kind, plugged, fixed, inv] of sn.cfg.links) {
      const A = NL.byId(a), B = NL.byId(b);
      if (!A || !B) continue;
      const l = { id, a: { dev: A, port: pa }, b: { dev: B, port: pb }, kind, plugged: !!plugged, was: false, fixed: !!fixed, inv: inv || undefined };
      A.ports[pa].link = l; B.ports[pb].link = l;
      S.links.push(l);
    }
    for (const [key, n] of sn.cfg.inv) { const e = NL.invGet(key); if (e) e.n = n; }
    NL.refreshLinks();
    S.ver++;
    UI.sel = UI.sel ? NL.byId(UI.sel.id) || null : null;
    UI.selLink = UI.selLink ? S.links.find((x) => x.id === UI.selLink.id) || null : null;
    UI.pkt = null; UI.pktMeta = null; drag = null; press = null;
    UI.wireFrom = null; UI.placing = null; UI.mode = 'select';
    paneDev(); hint(); renderInv(); updGoals(true);
    UI.dirty = true;
    HIST.restoring = false;
  }
  // ユーザーの操作 1 回ごとに、操作の直前の状態を記録する（SPEC §3.4）
  function histReset() { HIST.undo = []; HIST.redo = []; HIST.pend = null; HIST.base = null; setTimeout(() => { if (!HIST.base && NL.cur) HIST.base = snapshot(); }, 0); updHistBtns(); }
  // label：操作の名前。force：構成が変わらなくても記録する（同期・時計・再取得など、動きが変わる操作）。key：同じ key の操作が 2 秒以内に続いたら 1 回にまとめる（名前の入力）
  function beginAction(label, o = {}) {
    if (HIST.restoring || HIST.pend) return;
    HIST.pend = { sn: snapshot(), label, force: !!o.force, key: o.key || null };
    setTimeout(endAction, 0);
  }
  function endAction() {
    if (HIST.dragging) return; // 移動の途中は、指を離すまで待つ
    const p = HIST.pend; HIST.pend = null;
    if (!p) return;
    if (!p.force && sigOf(snapshot()) === sigOf(p.sn)) return; // 何も変わらなかった
    const top = HIST.undo[HIST.undo.length - 1], now = performance.now();
    if (p.key && top && top.key === p.key && now - top.at < 2000) { top.at = now; return; }
    HIST.undo.push({ sn: p.sn, label: p.label, key: p.key, at: now });
    if (HIST.undo.length > HIST_MAX) HIST.undo.shift();
    HIST.redo = [];
    updHistBtns();
  }
  UI.beginAction = beginAction;
  // テストや外部からの操作を 1 回分として記録する
  UI.record = (label, fn, o) => { beginAction(label, o); const r = fn(); endAction(); return r; };
  function histTick() { endAction(); }
  function updHistBtns() {
    const u = $('#undoBtn'), r = $('#redoBtn'), a = $('#resetBtn');
    const tu = HIST.undo[HIST.undo.length - 1], tr = HIST.redo[HIST.redo.length - 1];
    if (u) { u.disabled = !HIST.undo.length; u.title = tu ? `元に戻す：${tu.label}（Ctrl+Z）` : '元に戻す（Ctrl+Z）'; u.querySelector('.n').textContent = HIST.undo.length ? `（${HIST.undo.length}）` : ''; }
    if (r) { r.disabled = !HIST.redo.length; r.title = tr ? `進める：${tr.label}（Ctrl+Shift+Z）` : '進める（Ctrl+Shift+Z）'; }
    if (a) a.disabled = !HIST.undo.length;
  }
  function histStep(dir) {
    endAction();
    const from = dir < 0 ? HIST.undo : HIST.redo, to = dir < 0 ? HIST.redo : HIST.undo;
    if (!from.length) return;
    const e = from.pop();
    to.push({ sn: snapshot(), label: e.label, key: null, at: 0 });
    restore(e.sn);
    NL.log(null, 'info', dir < 0 ? `「${e.label}」を元に戻しました` : `「${e.label}」をもう一度行いました`);
    toast(dir < 0 ? `↶ 「${e.label}」を元に戻しました` : `↷ 「${e.label}」を進めました`);
    updHistBtns();
  }
  // 全てやり直す：このステップを始めたときの状態に戻す（「進める」で、戻す前の状態に戻れる）
  function histReset0() {
    endAction();
    if (!HIST.base || !HIST.undo.length) return;
    HIST.redo = [{ sn: snapshot(), label: '全てやり直す前の状態', key: null, at: 0 }];
    HIST.undo = [];
    restore(HIST.base);
    NL.log(null, 'info', 'このステップを始めたときの状態に戻しました');
    toast('⟲ 始めたときの状態に戻しました（「進める」で元に戻せます）');
    updHistBtns();
  }
  UI.undo = () => histStep(-1); UI.redo = () => histStep(1); UI.resetAll = histReset0; UI.histTick = histTick;
  $('#undoBtn').addEventListener('click', UI.undo);
  $('#redoBtn').addEventListener('click', UI.redo);
  $('#resetBtn').addEventListener('click', UI.resetAll);
  document.addEventListener('keydown', (e) => {
    if (document.body.dataset.mode !== 'sim' || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (e.target.closest && e.target.closest('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); UI.undo(); }
    else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); UI.redo(); }
  });

  // ---------- インベントリ（SPEC §3.1） ----------
  const CAT_N = { dev: '機器', mod: 'SFP', cable: 'ケーブル' };
  const INV_TABS = [['cam', 'カメラ'], ['rec', '録画・アナログ'], ['net', 'ネットワーク機器'], ['site', 'ラック・電源'], ['cable', 'ケーブル'], ['mod', 'SFP モジュール']];
  function invGroup(key) {
    const it = NL.ITEMS[key];
    if (it.cat !== 'dev') return it.cat;
    if (['camera', 'ptz', 'acam'].includes(it.type)) return 'cam';
    if (['nvr', 'dvr', 'encoder', 'psu', 'monitor'].includes(it.type)) return 'rec';
    if (['rack', 'pdu'].includes(it.type)) return 'site';
    return 'net';
  }
  function renderInv() {
    const box = $('#inv');
    if (!box) return;
    if (!NL.inv.length) { box.innerHTML = '<span class="dimt">このシナリオで取り出せる部材はありません</span>'; return; }
    // 分類タブ（部材が多いときに切り替える。SPEC §3.1）
    const grp = (e) => invGroup(e.item);
    const has = INV_TABS.filter(([k]) => NL.inv.some((e) => grp(e) === k));
    const tabs = has.length > 1 && NL.inv.length > 8;
    if (!tabs || !has.some(([k]) => k === UI.invTab)) UI.invTab = tabs ? has[0][0] : null;
    const tabH = tabs ? `<div class="invtabs" role="tablist">${has.map(([k, n]) => `<button role="tab" class="invtab${UI.invTab === k ? ' on' : ''}" data-invtab="${k}" aria-selected="${UI.invTab === k}">${n}<span>${NL.inv.filter((e) => grp(e) === k).length}</span></button>`).join('')}<button class="invcat" data-invcat="${UI.invTab}" title="この分類の全品目を一覧で見比べる">📖 カタログ</button></div>` : '';
    const html = tabH + '<div class="invcards">' + NL.inv.filter((e) => !UI.invTab || grp(e) === UI.invTab).map((e) => {
      const it = NL.ITEMS[e.item];
      const on = (UI.placing === e.key) || (UI.mode === 'wire' && UI.cable === e.key);
      const art = it.cat === 'dev' ? NLART.icon(e.item === 'poesw' ? 'poesw' : NLART.kindOf({ type: it.type, item: e.item }), 36)
        : it.cat === 'mod' ? `<svg viewBox="0 0 36 28" width="36" height="28"><rect x="4" y="8" width="28" height="12" rx="2" fill="#e9eef5" stroke="#7b8aa0"/><rect x="24" y="10" width="7" height="8" fill="${e.item === 'sfp-sx' ? '#e8710a' : '#c9a000'}"/></svg>`
          : `<svg viewBox="0 0 36 28" width="36" height="28"><path d="M4 20 C12 4 24 24 32 8" stroke="${e.item === 'utp' ? '#2f80d1' : e.item === 'mmf' ? '#e8710a' : '#c9a000'}" stroke-width="3.5" fill="none"/><rect x="1" y="17" width="7" height="6" fill="#7b8aa0"/><rect x="28" y="5" width="7" height="6" fill="#7b8aa0"/></svg>`;
      return `<div class="icw"><button class="icard c-${it.cat}${on ? ' on' : ''}${!NL.unlimited && e.n <= 0 ? ' empty' : ''}" data-inv="${e.key}" title="${esc(it.label)}"><span class="iart">${art}</span><span class="ict">${CAT_N[it.cat]}</span><b>${esc(e.preset && e.preset.name ? e.preset.name : it.short)}</b>${NL.unlimited ? '' : `<span class="icn">×${e.n}</span>`}</button><button class="ispec" data-spec="${e.key}" title="${esc(it.label)} の仕様を見る" aria-label="仕様を見る">ⓘ</button></div>`;
    }).join('') + '</div>';
    if (box.dataset.h !== html) { box.innerHTML = html; box.dataset.h = html; }
  }
  // インベントリはキャンバスの上に浮かべる。たたんで、キャンバスを広く見られる（SPEC §3.1）
  const invWrap = $('#invWrap');
  function setInvFold(f) {
    invWrap.classList.toggle('fold', f);
    $('#invToggle').setAttribute('aria-expanded', String(!f));
    try { localStorage.setItem('netlab.invfold', f ? '1' : ''); } catch (e) { /* 無視 */ }
  }
  try { if (localStorage.getItem('netlab.invfold')) setInvFold(true); } catch (e) { /* 無視 */ }
  $('#invToggle').addEventListener('click', () => { setInvFold(!invWrap.classList.contains('fold')); fitCanvas(true); });
  // 浮かべたインベントリの高さの分だけ、キャンバスの上に空きを作る（機器がインベントリの下に隠れないように）
  let fitKey = '', invH = 0;
  function fitCanvas(force) {
    const box = $('#canvasBox');
    if (!box || !box.offsetParent) return; // 表示されていないときは測れない
    const busy = invWrap.classList.contains('busy');
    if (!busy || !invH) invH = invWrap.offsetHeight + 10; // 設置中（1 行に縮めている間）は、縮める前の高さを使う
    const mobile = matchMedia('(max-width: 900px)').matches;
    const key = [invH, mobile, box.clientWidth, box.clientHeight, svg.clientWidth, W, H].join('|');
    if (!force && key === fitKey) return;
    fitKey = key;
    let B;
    if (mobile) {
      const k = svg.clientWidth / W;
      B = Math.ceil(invH / k);
      svg.style.height = Math.round(k * (H + B)) + 'px';
      svg.setAttribute('viewBox', `0 ${-B} ${W} ${H + B}`);
    } else {
      svg.style.height = '';
      B = Math.ceil(invH / Math.max(0.3, Math.min(box.clientWidth / W, box.clientHeight / H)));
      svg.setAttribute('viewBox', `0 ${-B} ${W} ${H + B}`);
      const m = svg.getScreenCTM();
      if (m) { const py = m.f - box.getBoundingClientRect().top; if (py < invH) { B += Math.ceil((invH - py) / m.d); svg.setAttribute('viewBox', `0 ${-B} ${W} ${H + B}`); } }
    }
  }
  UI.fitCanvas = fitCanvas;
  window.addEventListener('resize', () => { fitCanvas(true); applyZoom(); });

  // ---------- 拡大・縮小（SPEC §3.4）----------
  // PC：#world を拡大・移動（ホイールで拡大縮小、何もないところをドラッグで移動）。
  // スマホ：キャンバスの表示サイズを変える（2 本指で広げる・つまむ。移動はふつうのスクロール）。
  const ZMIN = 0.5, ZMAX = 3;
  const Z = (UI.zoomState = { z: 1, tx: 0, ty: 0 });
  const isMob = () => matchMedia('(max-width: 900px)').matches;
  function applyZoom() {
    const w = $('#world');
    if (isMob()) {
      w.removeAttribute('transform');
      svg.style.width = Z.z === 1 ? '' : Math.round(940 * Z.z * (W / 1280)) + 'px';
      if (Z.z === 1 && W !== 1280) svg.style.width = Math.round(940 * W / 1280) + 'px';
      fitCanvas(true);
    } else {
      svg.style.width = '';
      if (Z.z === 1) { Z.tx = 0; Z.ty = 0; w.removeAttribute('transform'); } else w.setAttribute('transform', `translate(${Z.tx.toFixed(1)} ${Z.ty.toFixed(1)}) scale(${Z.z.toFixed(3)})`);
    }
    $('#zoomFit').disabled = Z.z === 1;
  }
  UI.applyZoom = applyZoom;
  // (cx, cy)：画面上で動かさない点（キャンバスの座標）
  function zoomTo(z, cx, cy) {
    z = Math.max(ZMIN, Math.min(ZMAX, z));
    if (isMob()) {
      const sc = $('#scroller'), r = svg.getBoundingClientRect();
      const fx = cx != null ? cx : (sc.scrollLeft + sc.clientWidth / 2 - 0) / r.width * W;
      const k = z / Z.z; Z.z = z; applyZoom();
      sc.scrollLeft = Math.max(0, fx / W * svg.getBoundingClientRect().width - sc.clientWidth / 2);
      return k;
    }
    // ワールド座標 (cx, cy) が同じ場所に見えるよう、移動量を直す
    if (cx == null) { cx = W / 2; cy = H / 2; }
    const sx = cx * Z.z + Z.tx, sy = cy * Z.z + Z.ty;
    Z.z = z; Z.tx = sx - cx * z; Z.ty = sy - cy * z;
    if (z === 1) { Z.tx = 0; Z.ty = 0; }
    applyZoom();
  }
  UI.zoomTo = zoomTo;
  $('#zoomIn').addEventListener('click', () => zoomTo(Z.z * 1.25));
  $('#zoomOut').addEventListener('click', () => zoomTo(Z.z / 1.25));
  $('#zoomFit').addEventListener('click', () => { resetTouches(); Z.z = 1; Z.tx = 0; Z.ty = 0; applyZoom(); const sc = $('#scroller'); if (sc) sc.scrollLeft = 0; });
  svg.addEventListener('wheel', (e) => {
    if (isMob()) return;
    e.preventDefault();
    const p = svgPt(e);
    zoomTo(Z.z * (e.deltaY < 0 ? 1.12 : 1 / 1.12), p.x, p.y);
  }, { passive: false });
  // 2 本指で広げる・つまむ（スマホ）。PC で何もないところをドラッグすると移動
  const touches = new Map();
  let pinch = null, pan = null;
  // 指の記録をすべて消す（ピンチ中・移動中の状態も）
  function resetTouches() { touches.clear(); pinch = null; pan = null; UI.pinching = false; UI.panning = false; }
  UI.resetTouches = resetTouches;
  // 新しい触れ始め（1 本目の指）で数え直す。描き直しで機器の絵が入れ替わると、iPhone の Safari では指を離した合図が
  // 消えた絵に送られてアプリに届かず、「ピンチ中のまま（タップが効かない）」や「幽霊の指で縮尺が変わる」が起きていたため（Issue #10）
  window.addEventListener('touchstart', (e) => { if (e.touches.length === 1) resetTouches(); }, { capture: true, passive: true });
  svg.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') {
      if (e.isPrimary) resetTouches();
      // 指を離した合図を、描き直しで消えることのないキャンバス自体が受け取る
      try { svg.setPointerCapture(e.pointerId); } catch (err) { /* 無視 */ }
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size === 2) {
        const [a, b] = [...touches.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: Z.z, mx: (a.x + b.x) / 2 };
        UI.pinching = true; drag = null; press = null;
      }
    } else if (e.button === 0 && Z.z !== 1 && !e.target.closest('[data-dev],[data-link],[data-uid],[data-port],[data-plc]')) {
      pan = { x: e.clientX, y: e.clientY, tx: Z.tx, ty: Z.ty, moved: false };
    }
  }, true);
  window.addEventListener('pointermove', (e) => {
    if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && touches.size === 2) {
      const [a, b] = [...touches.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.d > 10) {
        const r = svg.getBoundingClientRect();
        const fx = ((a.x + b.x) / 2 - r.left) / r.width * W;
        zoomTo(pinch.z * d / pinch.d, fx);
      }
      e.preventDefault();
      return;
    }
    if (pan) {
      const m = svg.getScreenCTM(); if (!m) return;
      const dx = (e.clientX - pan.x) / m.a, dy = (e.clientY - pan.y) / m.d;
      if (!pan.moved && Math.hypot(e.clientX - pan.x, e.clientY - pan.y) < TAP_PX) return;
      pan.moved = true; UI.panning = true;
      Z.tx = pan.tx + dx; Z.ty = pan.ty + dy; applyZoom();
    }
  }, { passive: false });
  const endTouch = (e) => {
    touches.delete(e.pointerId);
    if (touches.size < 2 && pinch) { pinch = null; setTimeout(() => { UI.pinching = false; }, 50); }
    if (pan) { const m = pan.moved; pan = null; if (m) setTimeout(() => { UI.panning = false; }, 0); }
  };
  UI._zoomDbg = () => ({ touches: [...touches.keys()], pinch: !!pinch, pan: !!pan }); // テスト用
  window.addEventListener('pointerup', endTouch, true);
  window.addEventListener('pointercancel', endTouch, true);
  // インベントリのカードをキャンバスへドラッグして置く（v7.15）。マウスはすぐ、タッチは少し長押ししてから動かす（横スクロールと区別する）
  let invDrag = null;
  $('#inv').addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-inv]'); if (!b || e.button > 0) return;
    const en = NL.invGet(b.dataset.inv), it = en && NL.ITEMS[en.item];
    if (!it || it.cat !== 'dev' || en.n <= 0) return;
    invDrag = { key: en.key, label: it.short || it.label, sx: e.clientX, sy: e.clientY, armed: e.pointerType === 'mouse', started: false };
    if (!invDrag.armed) { const me = invDrag; me.timer = setTimeout(() => { if (invDrag === me && !me.cancel) { me.armed = true; b.classList.add('invarm'); try { navigator.vibrate && navigator.vibrate(10); } catch (er) { /* 無視 */ } } }, 350); }
  });
  $('#inv').addEventListener('touchmove', (e) => { if (invDrag && invDrag.armed) e.preventDefault(); }, { passive: false });
  window.addEventListener('pointermove', (e) => {
    if (!invDrag) return;
    const far = Math.hypot(e.clientX - invDrag.sx, e.clientY - invDrag.sy) > 8;
    if (!invDrag.armed) { if (far) { invDrag.cancel = true; clearTimeout(invDrag.timer); invDrag = null; } return; }
    if (!invDrag.started && far) { invDrag.started = true; const g = document.createElement('div'); g.id = 'invGhost'; g.textContent = invDrag.label; document.body.appendChild(g); }
    if (invDrag.started) { const g = $('#invGhost'); g.style.left = e.clientX + 'px'; g.style.top = e.clientY + 'px'; }
  });
  const invDrop = (e, cancel) => {
    if (!invDrag) return;
    const me = invDrag; invDrag = null; clearTimeout(me.timer);
    document.querySelectorAll('.invarm').forEach((x) => x.classList.remove('invarm'));
    const g = $('#invGhost'); if (g) g.remove();
    if (!me.started || cancel) return;
    UI.suppressInvClick = true; setTimeout(() => { UI.suppressInvClick = false; }, 0);
    const sr = svg.getBoundingClientRect(), iw = $('#invWrap').getBoundingClientRect();
    const inInv = e.clientX >= iw.left && e.clientX <= iw.right && e.clientY >= iw.top && e.clientY <= iw.bottom;
    if (inInv || e.clientX < sr.left || e.clientX > sr.right || e.clientY < sr.top || e.clientY > sr.bottom) return;
    const pt = svgPt(e);
    beginAction(`「${NL.ITEMS[NL.invGet(me.key).item].short}」を設置`);
    const r = NL.placeItem(me.key, pt.x, pt.y);
    if (r && r.err) { toast(r.err); return; }
    setPlacing(null);
    // ラックの枠に落としたら、そのまま載せる
    UI.dirty = true;
    layoutRacks();
    const rk = NL.ruOf(r) >= 0 && r.type !== 'rack' && rackAt(r.x, r.y);
    if (rk) { const res = NL.mount(r, rk); if (res.err) toast(res.err); }
    select(r, true); renderInv();
  };
  window.addEventListener('pointerup', (e) => invDrop(e, false));
  window.addEventListener('pointercancel', (e) => invDrop(e, true));
  $('#inv').addEventListener('click', (ev) => {
    if (UI.suppressInvClick) return;
    const ct = ev.target.closest('[data-invcat]');
    if (ct) { catalogDialog(ct.dataset.invcat); return; }
    const tb = ev.target.closest('[data-invtab]');
    if (tb) { UI.invTab = tb.dataset.invtab; renderInv(); return; }
    const sp = ev.target.closest('[data-spec]');
    if (sp) { specDialog(sp.dataset.spec); return; }
    const b = ev.target.closest('[data-inv]');
    if (!b) return;
    const e = NL.invGet(b.dataset.inv);
    const it = NL.ITEMS[e.item];
    $('#invInfo').innerHTML = `<b>${esc(it.label)}</b>（在庫 ${e.n}）：${esc(it.spec)}${e.note ? `<br><span class="warn">${esc(e.note)}</span>` : ''}`;
    if (e.n <= 0) { toast('在庫がありません'); return; }
    if (it.cat === 'dev') setPlacing(UI.placing === e.key ? null : e.key);
    else if (it.cat === 'cable') { if (UI.mode === 'wire' && UI.cable === e.key) setMode('select'); else { UI.placing = null; UI.cable = e.key; setMode('wire'); } }
    else toast('SFPモジュールは、スイッチやメディアコンバータを選び、「物理ポート（L1）」欄の SFP スロットに挿します');
  });

  // インベントリの部材の仕様を、取り出さずに見る（SPEC §3.1）
  function specDialog(key) {
    const e = NL.invGet(key); if (!e) return;
    const it = NL.ITEMS[e.item];
    const rows = [['種類', CAT_N[it.cat]]].concat(NL.unlimited ? [] : [['在庫', `${e.n}`]]);
    if (it.cat === 'dev') rows.push(['電源', it.power === 'poe' ? `PoE 受電（IEEE 802.3${it.pd || 'af'}）` : it.power === 'battery' ? 'バッテリー' : 'AC 電源']);
    if (it.br) rows.push(['録画時の平均ビットレート（例）', `${it.br} Mbps`]);
    if (it.ch) rows.push(['録画できるカメラ', `${it.ch} 台まで`], ['HDD', `${it.tb} TB（1 TB＝10¹² バイト）`], ['価格', ['いちばん安い', '2 番目に安い', '3 番目に安い', 'いちばん高い'][it.price - 1] || '—']);
    if (NL.CABLE[e.item]) rows.push(['最大距離', `${NL.CABLE[e.item].max} m`]);
    let dlg = $('#specDlg');
    if (!dlg) { dlg = document.createElement('div'); dlg.id = 'specDlg'; dlg.className = 'mdlg'; dlg.setAttribute('role', 'dialog'); document.body.appendChild(dlg); }
    dlg.innerHTML = `<div class="box"><h3>${esc(it.label)}</h3>${it.about ? `<p class="about"><b>どんな機器か：</b>${esc(it.about)}</p>` : ''}<p>${esc(it.spec)}</p><table class="tbl">${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>${e.note ? `<p class="warn">${esc(e.note)}</p>` : ''}<div class="btns"><button class="pri" data-d="close">閉じる</button></div></div>`;
    dlg.hidden = false;
    dlg.onclick = (ev) => { if (ev.target === dlg || ev.target.closest('[data-d=close]')) dlg.hidden = true; };
  }
  UI.specDialog = specDialog;
  // 分類ごとのカタログ：インベントリのタブの分類の全品目を一覧で見比べる（SPEC §3.1・Issue #7）
  function catalogDialog(g) {
    const keys = NL.inv.filter((e) => invGroup(e.item) === g).map((e) => e.item);
    const it0 = (k) => NL.ITEMS[k];
    const extra = (k) => { const it = it0(k); return it.price ? `価格はシリーズの中で${['いちばん安い', '2 番目に安い', '3 番目に安い', 'いちばん高い'][it.price - 1]}` : ''; };
    let dlg = $('#specDlg');
    if (!dlg) { dlg = document.createElement('div'); dlg.id = 'specDlg'; dlg.className = 'mdlg'; dlg.setAttribute('role', 'dialog'); document.body.appendChild(dlg); }
    const name = (INV_TABS.find((t) => t[0] === g) || [, ''])[1];
    dlg.innerHTML = `<div class="box wide"><h3>カタログ：${esc(name)}</h3><p class="dimt">仕様の値は説明用の例です（架空のものを含む）。</p><div class="tblw"><table class="tbl cat"><tr><th>品目</th><th>どんな機器か</th><th>主な仕様</th></tr>${keys.map((k) => `<tr><td><b>${esc(it0(k).label)}</b></td><td>${esc(it0(k).about || '')}</td><td>${esc([extra(k), it0(k).spec].filter(Boolean).join(' ／ '))}</td></tr>`).join('')}</table></div><div class="btns"><button data-d="close">閉じる</button></div></div>`;
    dlg.hidden = false;
    dlg.onclick = (ev) => { if (ev.target === dlg || ev.target.closest('[data-d=close]')) dlg.hidden = true; };
  }
  UI.catalogDialog = catalogDialog;

  // ---------- 再生制御・シナリオ ----------
  const scn = $('#scn');
  scn.innerHTML = NL.SCENARIOS.map((s) => `<option value="${s.id}">${esc(s.title.split('：')[0])}：${esc(s.title.split('：')[1] || '')}</option>`).join('');
  function load(id) {
    hideDetailChip(); resetTouches();
    NL.loadScenario(id);
    W = (NL.canvas && NL.canvas.w) || 1280; H = (NL.canvas && NL.canvas.h) || 760;
    UI.zoomState.z = 1; UI.zoomState.tx = 0; UI.zoomState.ty = 0; UI.applyZoom(); fitCanvas(true);
    UI.sel = null; UI.selLink = null; UI.pkt = null; UI.pktMeta = null; UI.lastLog = 0; UI.wireFrom = null; UI.placing = null; UI.mode = 'select'; UI.drafts = {};
    $('#invInfo').textContent = 'カードを押すかドラッグして取り出す／機器をここへドラッグしてしまう（ⓘ で仕様を見る）';
    setMode('select');
    histReset();
    $('#logList').innerHTML = '';
    paneScn(); paneDev(); panePkt();
    setTab('scn');
    UI.dirty = true;
    try { localStorage.setItem('netlab.scn', id); } catch (e) { /* 保存できない環境では無視 */ }
  }
  scn.addEventListener('change', () => { load(scn.value); if (window.NLL && NLL.touch) NLL.touch({ k: 'sim', id: scn.value }); });
  UI.load = (id) => { scn.value = id; load(id); };
  $('#play').addEventListener('click', () => {
    S.paused = !S.paused;
    $('#play').textContent = S.paused ? '▶ 再生' : '⏸ 一時停止';
  });
  $('#speed').addEventListener('change', (e) => { S.speed = +e.target.value; });

  // ---------- タブ ----------
  // v7.14：インベントリに AC 電源の機器があるときは、電源プラグの約束ごとを補足の条件に足す
  const PLUG_NOTE = '新しく置いた AC 電源の機器（スイッチ・録画機・インジェクタなど）は、電源プラグを挿すまで動きません。機器の右上（または詳細欄の「状態」）の 🔌 を押すと挿します（灰＝抜けている、緑＝通電中、赤＝挿してあるのに電源が来ていない）。最初から置いてある機器は挿してあります。';
  const CONDS = (sc) => (sc.conditions || []).concat(NL.inv.some((e) => NL.ITEMS[e.item] && NL.ITEMS[e.item].cat === 'dev' && NL.ITEMS[e.item].power === 'ac') ? [PLUG_NOTE] : []);
  function setTab(t) {
    UI.tab = t;
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('on', p.id === 'pane-' + t));
  }
  document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

  window.NLtoast = (m) => toast(m);
  function toast(m) {
    const t = $('#toast');
    t.textContent = m;
    t.classList.add('on');
    clearTimeout(toast.h);
    toast.h = setTimeout(() => t.classList.remove('on'), 2600);
  }

  // ---------- シナリオ欄 ----------
  const LAYER_T = { phys: '物理', addr: 'アドレス', time: '時刻', l2: 'MACテーブル' };
  function paneScn() {
    const c = NL.cur;
    if (!c) return;
    const sc = c.sc;
    const docs = wrapIPs('<i></i>' + (sc.docs || []).map((d) => `<div class="sdoc"><h4>${esc(d.t)}</h4><div class="tblw"><table class="tbl"><tr>${d.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${d.rows.map((r) => `<tr>${r.map((x) => `<td>${rich(x)}</td>`).join('')}</tr>`).join('')}</table></div>${d.note ? `<p class="note">${rich(d.note)}</p>` : ''}</div>`).join('')).replace(/^<i><\/i>/, '');
    $('#pane-scn').innerHTML = `
      <h2>${esc(sc.title)}</h2>
      ${sc.endless ? infHead() : ''}
      <section class="ssec sit"><h3>状況</h3><p>${rich(sc.situation)}</p></section>
      ${docs ? `<section class="ssec"><h3>手元の資料</h3>${docs}</section>` : ''}
      ${sc.form ? ansForm(sc.form) : ''}
      ${c.goals.length ? `<details class="ssec goalsd" ${sc.endless ? '' : 'open'}><summary><h3>完了条件 <span id="goalsN" class="gn"></span></h3><span class="dimt">${sc.endless ? '（タップで開く。まずは資料と現場から考えましょう）' : ''}</span></summary><p class="note">すべて満たすとクリアです。困ったら各目標の「ヒント」を押してください（使った数はクリア時に表示されます）。</p><div id="goals"></div></details><div id="clear"></div>` : ''}
      ${CONDS(sc) && CONDS(sc).length ? `<details class="ssec condd"><summary><h3>補足の条件 <span class="gn">${CONDS(sc).length} 件</span></h3><span class="dimt">（作業の前提・表示の約束ごと。タップで開く）</span></summary><ul class="conds">${CONDS(sc).map((x) => `<li>${rich(x)}</li>`).join('')}</ul></details>` : ''}
      <p class="note">画面の表示：「必要な情報だけ」では、この Step に関係する ${cats().map((k) => LAYER_T[k]).join('・')} の情報と、異常（電源なし・未接続など）を表示します。</p>
      <div class="btns"><button data-act="reset">${sc.endless ? 'この問題を最初から' : 'このシナリオを最初から'}</button>${sc.endless ? '<button class="pri" data-act="nextinf">🎲 次の問題</button>' : ''}</div>
      <details class="howto"><summary>操作のしかた・色の見かた</summary>
        <ul>
          <li>インベントリの機器カード → 設置場所をタップで設置。置いた機器はドラッグで移動できます（スマホは、機器をタップして選んでから指でなぞる。選んでいない機器の上をなぞると画面がスクロールします）。</li>
          <li>「↶ 元に戻す」「↷ やり直す」で、設置・配線・移動・設定の変更を 1 つずつ戻せます（Ctrl+Z／Ctrl+Shift+Z）。戻したあと、アドレスの取得などはもう一度行われます。</li>
          <li>ケーブルのカード → つなぐ 2 台を順にタップで配線。途中でやめるときは「やめる」。</li>
          <li>機器をタップ → 「機器設定」タブで IP・GW・SNTP・ポート・SFP モジュールの変更、Ping やポート疎通テスト、取り外し。</li>
          <li>ケーブルをタップ → 抜く／挿す／取り外す。ポートの丸が緑ならリンクアップ、灰色はリンクダウン。</li>
          ${(sc.howto || []).map((x) => `<li>${rich(x)}</li>`).join('')}
          <li>流れているパケットをタップ（またはログの行をタップ）→ 「パケット」タブでヘッダの中身を確認。</li>
          <li>「表示」で、画面に出す情報（必要な情報だけ・物理・アドレス・時刻・すべて）を切り替えられます。</li>
          <li>IP バッジ: <span class="sw ip">固定IP</span> <span class="sw dhcp">DHCP</span> <span class="sw ll">リンクローカル 169.254</span> <span class="sw err">未設定</span></li>
          <li>パケット: <span class="sw p-arp">ARP</span> <span class="sw p-dhcp">DHCP</span> <span class="sw p-icmp">ICMP</span> <span class="sw p-sntp">SNTP</span> <span class="sw p-tcp">TCP</span> <span class="sw p-icmperr">ICMPエラー</span></li>
          <li>時間はシミュレーション時間です。上の倍速で早送りできます（DHCPの待ち時間は短縮、RFC 3927 の Probe/Announce 間隔は規定どおり）。</li>
          <li>簡略化：1 区間の伝送時間を見やすく長くしています。TCP は接続確立の最初の往復までを扱います。PoE はスイッチ全体の給電容量を扱いません。光モジュールは SX＝マルチモード、LX＝シングルモード専用として扱います。</li>
        </ul>
      </details>`;
    updGoals(true);
  }
  // 回答欄（v7.12・机上の問題）：入れた値は答え合わせを押すまで判定しない
  function ansForm(f) {
    const A = NL.endless.ans || { v: {}, checked: {} };
    const row = (x) => `<label class="ansr"><span>${esc(x.t)}</span>${x.opts ? `<select data-ans="${x.k}">${x.opts.map(([v, t]) => `<option value="${esc(v)}" ${String(A.v[x.k] || '') === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>` : `<span class="ansn"><input type="number" step="any" inputmode="decimal" data-ans="${x.k}" value="${esc(A.v[x.k] == null ? '' : A.v[x.k])}"><small>${esc(x.u || '')}</small></span>`}</label>`;
    return `<section class="ssec ansf"><h3>${esc(f.title || '回答')}</h3>${f.fields.map(row).join('')}
      <div class="btns"><button class="pri" data-act="anscheck">答え合わせ</button><span class="unap" id="ansUn" ${Object.keys(A.v).some((k) => String(A.v[k]) !== String(A.checked[k] == null ? '' : A.checked[k])) ? '' : 'hidden'}>未判定の入力あり</span></div>
      <p class="dimt">カタログとツールは下部メニューから開けます（開いても、この問題はそのまま残ります）。</p></section>`;
  }
  // まだ見つかっていない障害を 1 件、ヒントとして出す（並び順の早いものから）
  function revealFault(gi) {
    const c = NL.cur; if (!c) return;
    const g = NL.evalGoals()[gi]; if (!g || !g.found) return;
    c.rev = c.rev || {}; c.rev[gi] = c.rev[gi] || {};
    const si = g.subs.findIndex((x, k) => !x.ok && !c.rev[gi][k]);
    if (si < 0) return;
    c.rev[gi][si] = 1; c.hint[gi] = (c.hint[gi] || 0) + 1;
    updGoals(true);
  }
  UI.revealFault = revealFault;
  // 無限モードの記録（クリア数・ヒントなしのクリア数・ヒントなしの連続クリア）
  const INF_KEY = 'netlab.endless';
  const infStat = () => { try { return Object.assign({ n: 0, clean: 0, streak: 0, best: 0 }, JSON.parse(localStorage.getItem(INF_KEY) || '{}')); } catch (e) { return { n: 0, clean: 0, streak: 0, best: 0 }; } };
  function infCleared() {
    const r = infStat(), clean = hintsUsed() === 0;
    r.n++; if (clean) { r.clean++; r.streak++; r.best = Math.max(r.best, r.streak); } else r.streak = 0;
    try { localStorage.setItem(INF_KEY, JSON.stringify(r)); } catch (e) { /* 保存できない環境では無視 */ }
    const h = document.querySelector('#pane-scn .infhead'); if (h) h.outerHTML = infHead();
  }
  function infHead() {
    const r = infStat();
    const E = NL.endless, T = E.TYPES;
    return `<div class="infhead"><label>問題の種類 <select id="infType"><option value="auto" ${E.pick === 'auto' ? 'selected' : ''}>おまかせ（ランダム）</option>${Object.keys(T).map((k) => `<option value="${k}" ${E.pick === k ? 'selected' : ''}>${T[k]}</option>`).join('')}</select></label><span>問題 <b>#${E.seed}</b>・${T[E.type]}${E.type === 'trouble' ? `（障害 ${(E.faults || []).length} つ）` : ''}</span><span>クリア ${r.n} 回（ヒントなし ${r.clean} 回）</span><span>ヒントなしの連続 ${r.streak}（最高 ${r.best}）</span><button class="infcase" data-case="1" title="実際にあった現場の事例を送ると、次の更新で問題として作ります">📚 事例を追加</button></div>`;
  }
  const hintsUsed = () => Object.values((NL.cur && NL.cur.hint) || {}).reduce((a, b) => a + b, 0);
  function updGoals(force) {
    const c = NL.cur;
    const box = $('#goals');
    if (!c || !box) return;
    const ev = NL.evalGoals();
    const gN = $('#goalsN'); if (gN) gN.textContent = `${ev.filter((g) => g.ok).length} / ${ev.length} 達成`;
    const html = ev.map((g, gi) => {
      // 障害の切り分け（found）：まだ見つかっていない障害を 1 件ずつヒントとして出し、その直し方も別に出せる（SPEC §3.6）
      const rv = (c.rev && c.rev[gi]) || {};
      const subs = g.subs.map((x, si) => {
        let body;
        if (!g.found) body = rich(x.t);
        else if (x.ok) body = rich(x.t) + (rv[si] ? ' <span class="hintused">💡 ヒント</span>' : '');
        else if (rv[si]) body = `<span class="fhint">💡 ${rich(x.t)}<span class="dimt">（ヒントで判明・まだ直っていません）</span></span>${x.fix ? (rv[si] >= 2 ? `<span class="fix">🔧 ${rich(x.fix)}</span>` : `<button class="sm" data-fix="${gi}:${si}">🔧 直し方を見る</button>`) : ''}`;
        else body = '<span class="dimt">？？？（まだ見つかっていない）</span>';
        return `<li class="${x.ok ? 'done' : ''}"><span class="ck">${x.ok ? '✓' : ''}</span><span>${body}</span></li>`;
      }).join('');
      const n = g.subs.filter((x) => x.ok).length;
      const hn = c.hint[gi] || 0;
      const left = g.found ? g.subs.filter((x, si) => !x.ok && !rv[si]).length : 0;
      const fh = g.found && left ? `<div class="hints"><button data-fhint="${gi}">💡 障害のヒントを見る（まだ見つかっていない障害 ${left} 件）</button></div>` : '';
      const hs = fh ? fh : g.hints.length ? `<div class="hints">${g.hints.slice(0, hn).map((h, k) => `<p class="hint"><b>ヒント ${k + 1}</b>${rich(h)}</p>`).join('')}${hn < g.hints.length && !g.ok ? `<button data-hint="${gi}">💡 ヒント ${hn + 1} を見る（${['考え方', '見る場所', '答え'][hn] || ''}）</button>` : ''}</div>` : '';
      return `<div class="goal${g.ok ? ' done' : ''}${g.opt ? ' opt' : ''}${g.found ? ' found' : ''}"><div class="gh"><span class="gk">${g.ok ? '✓' : g.found ? '🔎' : gi + 1}</span><b>${rich(g.t)}</b><span class="gc">${n}/${g.subs.length}</span></div><ul class="goals">${subs}</ul>${hs}</div>`;
    }).join('');
    if (force || box.dataset.h !== html) { box.innerHTML = html; box.dataset.h = html; }
    const all = ev.every((g) => g.opt || g.ok);
    if (all && !c.done) { c.done = true; toast('🎉 このステップの完了条件をすべて満たしました'); if (window.NLL && NLL.simDone) NLL.simDone(c.sc.id); if (c.sc.endless) infCleared(); }
    $('#clear').innerHTML = !c.done ? '' : c.sc.endless ? `<div class="clear">🎉 クリア！（問題 #${NL.endless.seed}・使ったヒント ${hintsUsed()}）<div class="btns"><button class="pri" data-act="nextinf">🎲 次の問題へ</button></div></div>` : `<div class="clear">🎉 クリア！（使ったヒント ${hintsUsed()}）次のステップへ進みましょう</div>`;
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
    let s = `<div class="dh"><div class="dic">${NLART.icon(NLART.kindOf(d), 56)}</div><div><input class="nmi" data-f="name" value="${esc(d.name)}"><div class="sub">${esc(d.label)} ・ ${esc((NL.placeOf(d) || {}).name || '')}${d.fixed ? ' ・ 🔒 事業者の設備' : ''}</div></div></div>`;
    const itm = d.item && NL.ITEMS[d.item];
    if (itm) s += `<p class="note">仕様：${esc(itm.spec)}</p>`;
    if (!d.fixed) s += '<p class="dimt">取り外すときは、キャンバスの機器を下のインベントリへドラッグします。</p>';
    if (k === 'host') s += hostPane(d);
    else if (k === 'router') s += routerPane(d);
    else if (k === 'rep') s += statusSection('');
    else if (k === 'passive') s += passivePane(d);
    else if (k === 'analog') s += statusSection('') + (d.type === 'psu' ? '<p class="note">AC 電源から DC 12 V を作り、アナログカメラ（別配線の方式）へ DC 電源ケーブルで送ります（架空の仕様）。</p>' : `<p class="note">アナログカメラは IP アドレスを持たず、同軸ケーブルで映像を送ります（HD-A 方式は架空の規格）。DVR（アナログ録画機）か、ビデオエンコーダ（IP に変える）の BNC 端子につなぎます。電源は${d.power === 'poc' ? '同軸ケーブル 1 本で受け取ります（PoC。給電できる機器の BNC 端子につなぐ・' + NL.POC_MAX + ' m まで）' : 'DC 電源ユニットから DC 電源ケーブルで別に引きます'}。</p>`);
    else s += switchPane(d);
    p.innerHTML = wrapIPs(s.replace(/\[\[([\w-]+)(?:\|([^\]]+))?\]\]/g, (m, id, lb) => (window.NLG && NLG.byId[id] ? `<a class="term" data-term="${id}">${lb || NLG.byId[id].t}</a>` : (lb || id))));
    updDyn(true);
    restoreDraft(d);
  }
  // ---------- 入力途中の内容（v7.8）：ほかの機器を選んでも残し、「適用」までは機器に反映しない ----------
  const DGROUP = (k) => (['mode', 'ip', 'mask', 'gw', 'dns'].includes(k) ? 'ip' : k === 'dnsrec' ? 'dnsrec' : ['sntp', 'tpc'].includes(k) ? 'sntp' : k === 'rec' ? 'rec' : k.startsWith('if:') ? 'if' : '');
  function draftKey(t) {
    if (t.matches('input[name=mode]')) return 'mode';
    if (t.id === 'recCams') return 'rec';
    if (t.id === 'dnsRec') return 'dnsrec';
    if (t.dataset.if != null && t.dataset.k) return `if:${t.dataset.if}:${t.dataset.k}`;
    if (t.dataset.c && t.dataset.c !== 'mgmt') return t.dataset.c;
    return '';
  }
  function cfgVal(d, k) {
    if (k === 'rec') return d.recList ? d.recList().join('\n') : '';
    if (k === 'dnsrec') return String(d.cfg.records || '');
    if (k.startsWith('if:')) { const [, i, f] = k.split(':'); return d.ifs && d.ifs[+i] ? String(d.ifs[+i][f] == null ? '' : d.ifs[+i][f]) : ''; }
    return String(d.cfg && d.cfg[k] != null ? d.cfg[k] : '');
  }
  function draftEl(k) {
    if (k === 'mode') return null;
    if (k === 'rec') return $('#recCams');
    if (k === 'dnsrec') return $('#dnsRec');
    if (k.startsWith('if:')) { const [, i, f] = k.split(':'); return pd.querySelector(`[data-if="${i}"][data-k="${f}"]`); }
    return pd.querySelector(`[data-c="${k}"]`);
  }
  function noteDraft(t) {
    const d = UI.sel, k = d && draftKey(t);
    if (!k) return;
    const v = k === 'mode' ? t.value : t.value;
    const D = (UI.drafts[d.id] = UI.drafts[d.id] || {});
    if (v === cfgVal(d, k)) delete D[k]; else D[k] = v;
    updUnap(d);
  }
  function updUnap(d) {
    const D = (d && UI.drafts[d.id]) || {};
    const gs = new Set(Object.keys(D).map(DGROUP));
    pd.querySelectorAll('[data-unap]').forEach((el) => { el.hidden = !gs.has(el.dataset.unap); });
  }
  function restoreDraft(d) {
    if (!d) return;
    const D = UI.drafts[d.id];
    if (D) {
      Object.keys(D).forEach((k) => { if (D[k] === cfgVal(d, k)) delete D[k]; }); // 適用して設定と同じになったものは消す
      Object.entries(D).forEach(([k, v]) => {
        if (k === 'mode') { const r = pd.querySelector(`input[name=mode][value="${v}"]`); if (r) { r.checked = true; const f = $('#staticFrm'); if (f) f.classList.toggle('dim', v !== 'static'); } return; }
        const el = draftEl(k); if (el) el.value = v;
      });
    }
    updUnap(d);
  }
  const dropDraft = (d, g) => { const D = d && UI.drafts[d.id]; if (D) Object.keys(D).forEach((k) => { if (DGROUP(k) === g) delete D[k]; }); };
  // v7.8：「状態」欄。電源・物理ポートの図（つながり具合をひと目で）・物理ポートの詳細（ドロップダウン）
  function statusSection(extra) {
    return `<section><h4>状態</h4><div data-dyn="power"></div><div data-dyn="acctl"></div><div data-dyn="rackctl"></div>${extra}<div data-dyn="pmini"></div>
      <details class="portd" data-keep="ports" ${UI.open.ports ? 'open' : ''}><summary>物理ポートの詳細（L1：配線・抜き挿し・有効／無効）</summary><div data-dyn="ports"></div></details></section>`;
  }
  const unap = (g) => `<span class="unap" data-unap="${g}" hidden>未適用</span>`;
  // v7.15：録画機の録画設定（カメラごと・メインストリーム）。HDD の容量（保存日数）を見積もるための設定（SPEC §3.12）
  const camByIp = (ip) => NL.S.devs.find((x) => (x.ip && NL.u.n2ip(x.ip) === ip) || (x.cfg && x.cfg.mode === 'static' && x.cfg.ip === ip));
  const camMax = (c) => { const it = c && c.item && NL.ITEMS[c.item]; return (it && it.res) || '1920x1080'; };
  const pxOf = (r) => (/^\d+x\d+$/.test(r) ? r.split('x').reduce((a, b) => a * b, 1) : 0);
  function rqOf(d, ip) {
    const c = camByIp(ip);
    const def = { res: camMax(c), fps: 15, codec: 'H.264', brt: 'vbr', q: 'better', br: '', motion: 2 };
    d.cfg.rq = d.cfg.rq || {};
    return Object.assign(def, d.cfg.rq[ip] || {});
  }
  function rqMbps(o) { if (o.br !== '' && o.br != null && !isNaN(+o.br)) return { mbps: +o.br, how: 'input' }; return window.NLTOOL ? NLTOOL.estimate(o) : { mbps: null }; }
  function recqHtml(d) {
    const L = d.recList();
    if (!L.length || !window.NLTOOL) return `<h4>録画の設定（メインストリーム）</h4><p class="dimt">カメラを登録すると、カメラごとに録画の解像度・フレームレート・画質を決めて、HDD に何日分残せるかの目安が出ます。</p>`;
    const T = NLTOOL;
    let sum = 0, ok = true;
    const cards = L.map((ip) => {
      const c = camByIp(ip), o = rqOf(d, ip), mx = camMax(c), e = rqMbps(o);
      if (e.mbps == null) ok = false; else sum += e.mbps;
      const resOpts = T.RES.filter(([v]) => pxOf(v) && pxOf(v) <= pxOf(mx));
      const sel = (k, opts) => `<select data-rq="${ip}" data-rqk="${k}">${opts.map(([v, t]) => `<option value="${v}" ${String(o[k]) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
      return `<div class="rqc"><div class="rqh"><b>${esc(c ? c.name : 'カメラ')}</b> <span class="mono">${esc(ip)}</span> <span class="dimt">（最大 ${mx.replace('x', '×')}）</span></div>
        <div class="tgrid">
          <label>解像度${sel('res', resOpts.map(([v, t]) => [v, t + (v === mx ? '・最大' : '')]))}</label>
          <label>フレームレート${sel('fps', T.FPS.filter((v) => v <= 30).map((v) => [v, v + ' fps']))}</label>
          <label>圧縮方式${sel('codec', [['H.264', 'H.264'], ['H.265', 'H.265']])}</label>
          <label>ビットレートの種類${sel('brt', [['vbr', '可変（VBR）'], ['cbr', '固定（CBR）']])}</label>
          ${o.brt === 'vbr' ? `<label>画質${sel('q', Object.entries(T.BRT.q))}</label>` : ''}
          ${e.how === 'kush' ? `<label>映るものの動き${sel('motion', Object.entries(T.MOTION))}</label>` : ''}
          <label>${o.brt === 'vbr' ? '最大ビットレート' : 'ビットレート'}（Mbps）<input type="number" min="0" step="any" inputmode="decimal" data-rq="${ip}" data-rqk="br" value="${esc(o.br)}" placeholder="${e.how === 'input' || e.mbps == null ? '例：4' : '空欄なら目安 ' + e.mbps}"></label>
        </div>
        <p class="dimt">${e.mbps == null ? esc(e.note || '') : e.how === 'input' ? `入力した ${e.mbps} Mbps で見積もります。` : `目安 <b>${e.mbps} Mbps</b>（${esc(e.note)}）${e.how === 'kush' ? '<span class="catw">目安（経験則）</span>' : ''}`}</p></div>`;
    }).join('');
    const perDay = (sum * 1e6) / 8 * 86400, days = perDay ? (d.tb * 1e12) / perDay : 0;
    return `<h4>録画の設定（メインストリーム）</h4>
      <p class="note">録画機に保存されるのはメインストリームです。解像度・フレームレート・圧縮方式・画質で 1 秒あたりのデータ量（ビットレート）が決まり、ビットレートで HDD の必要な容量が決まります。解像度の初期値はカメラの最大です。可変（VBR）は映るものに合わせて増減し、ここでは最大ビットレートで多めに見積もります。</p>
      ${cards}
      <div class="rqsum">${ok ? `合計 <b>${f2(sum)} Mbps</b> → 1 日 ${f2(perDay / 1e9)} GB → HDD ${d.tb} TB に <b>約 ${Math.floor(days * 10) / 10} 日分</b>（24 時間ずっと録画・余裕なしの目安）` : 'ビットレートが決まらないカメラがあります（H.265 で目安の表がないなど）。ビットレートを入れてください。'}</div>
      <div class="btns"><button data-act="hddcalc">💾 この設定で容量を計算（ツール）</button></div>`;
  }
  const f2 = (v) => (Math.round(v * 100) / 100).toLocaleString('ja-JP');
  // v7.14：ラック・電源タップ・モニタの詳細欄
  function passivePane(d) {
    if (d.type === 'rack') return `<section><h4>ラック図（前から見た図）</h4><p class="note">上が 12U、下が 1U です（1U＝44.45 mm。EIA-310）。機器を上下にドラッグすると段を移せます（下の表の ▲▼ でも移せます）。タップすると、その機器の詳細を開きます。右の縦の帯は電源タップ、<span class="pwc">橙の線</span>は電源コード、左の<span class="lanc">青い線</span>はラックの中の LAN ケーブルです。</p><div data-dyn="rackfig"></div></section>
      <section><h4>載っている機器と配線</h4><div data-dyn="racktbl"></div><p class="note">機器をラックに載せるには、キャンバスでラックの枠の中へドラッグします（その機器の詳細欄の「ラック」でも選べます）。枠の外へドラッグすると降ろします。</p></section>`;
    if (d.type === 'pdu') return statusSection('') + '<section><h4>挿してある電源プラグ</h4><div data-dyn="pduout"></div><p class="note">ラックに載せた機器の 🔌 を押すと、同じラックの電源タップ（口が空いていれば）に挿します。この電源タップの電源が切れると、挿してある機器もすべて止まります。</p></section>';
    return statusSection('') + '<section><h4>画面</h4><div data-dyn="mon"></div><p class="note">録画機（NVR・DVR）の HDMI 出力と、このモニタの HDMI 入力を HDMI ケーブルでつなぐと、録画機の画面が映ります（このシミュレータでは、モニタの電源や出力の設定は扱いません）。</p></section>';
  }
  // 電源ボタン（v7.15）：🔌 1 つで挿す／抜く。灰＝抜けている、緑＝通電中、赤＝挿してあるのに電源が来ていない。挿し先は自動
  const plugable = (d) => d.power === 'ac' && !d.fixed && !(NL.placeOf(d) || {}).cloud;
  const plugSt = (d) => (!d.acSrc ? 'off' : NL.powerInfo(d).on ? 'on' : 'ng');
  function acCtl(d) {
    if (!plugable(d)) return '';
    const st = plugSt(d), src = d.acSrc === 'wall' ? '壁のコンセント' : d.acSrc ? ((NL.byId(d.acSrc) || {}).name || '') : '';
    const next = d.acSrc ? '' : NL.autoAcTarget(d) === 'wall' ? '壁のコンセント' : NL.byId(NL.autoAcTarget(d)).name;
    return `<div class="acctl"><button class="plugbtn ${st}" data-act="actoggle" aria-label="電源プラグを${d.acSrc ? '抜く' : '挿す'}" title="押すたびに挿す／抜く">🔌</button><span class="dimt">${st === 'off' ? `電源プラグが抜けています（押すと ${esc(next)} に挿します）` : st === 'on' ? `${esc(src)} に挿してあります（押すと抜きます）` : `${esc(src)} に挿してありますが、電源が来ていません`}</span></div>`;
  }
  function rackCtl(d) {
    if (NL.ruOf(d) < 0 || d.fixed) return '';
    const r = NL.rackOf(d);
    if (r) return `<div class="acctl"><span>🗄 ラック ${esc(r.name)}${d.u ? ` の ${d.u}U${NL.ruOf(d) > 1 ? '〜' + (d.u - NL.ruOf(d) + 1) + 'U' : ''}` : ' の背面（0U）'}</span><button data-act="rackdown">ラックから降ろす</button></div>`;
    const R = S.devs.filter((x) => x.type === 'rack');
    if (!R.length) return '';
    return `<div class="acctl"><label>ラック<select id="rackSel">${R.map((x) => `<option value="${x.id}">${esc(x.name)}（${esc((NL.placeOf(x) || {}).name || '')}・空き ${rackFreeU(x)}U）</option>`).join('')}</select></label><button data-act="rackup">ラックに載せる（${NL.ruOf(d) || '0'}U）</button></div>`;
  }
  // ラック図：U の段・機器・電源タップ（縦）・電源コード・ラック内の LAN ケーブル
  function rackFig(r) {
    const U = (NL.ITEMS[r.item] || NL.ITEMS.rack).u, uh = 22, top = 16, X0 = 92, BWr = 150, PX = 280;
    const yOf = (u) => top + (U - u) * uh;
    const ds = NL.rackDevs(r), body = ds.filter((d) => NL.ruOf(d) > 0), pdu = ds.find((d) => NL.ruOf(d) === 0);
    let g = `<rect class="rk-frame" x="${X0 - 14}" y="${top - 6}" width="${BWr + 28}" height="${U * uh + 12}" rx="4"/>`;
    for (let u = 1; u <= U; u++) g += `<text class="rk-u" x="${X0 - 4}" y="${yOf(u) + 20}" text-anchor="end">${u}</text><line class="rk-row" x1="${X0}" y1="${yOf(u) + uh}" x2="${X0 + BWr}" y2="${yOf(u) + uh}"/>`;
    const H = top + U * uh, wallY = H + 36;
    // 電源タップ（縦・8 口）
    const OUT = pdu ? (NL.ITEMS[pdu.item] || NL.ITEMS.pdu).outlets : 0;
    const oy = (i) => top + 10 + i * ((U * uh - 20) / Math.max(1, OUT - 1));
    if (pdu) {
      const on = NL.powerInfo(pdu).on;
      g += `<g class="rk-dev${UI.sel === pdu ? ' sel' : ''}" data-seldev="${pdu.id}"><rect class="rk-pdu ${on ? 'on' : 'off'}" x="${PX}" y="${top}" width="16" height="${U * uh}" rx="3"/>${Array.from({ length: OUT }, (_, i) => `<circle class="rk-out" cx="${PX + 8}" cy="${oy(i)}" r="3.2"/>`).join('')}<text class="rk-pl" x="${PX + 16}" y="${top - 4}" text-anchor="end">${esc(pdu.name)}</text></g>`;
      if (pdu.acSrc === 'wall') g += `<path class="rk-cord" d="M${PX + 8} ${top + U * uh} V${wallY - 8}"/>`;
    }
    // 機器
    let wallK = 0, used = 0;
    body.forEach((d) => {
      const h = NL.ruOf(d) * uh, y = yOf(d.u), on = NL.powerInfo(d).on;
      g += `<g class="rk-dev${UI.sel === d ? ' sel' : ''}" data-seldev="${d.id}" data-rkd="${d.id}"><rect class="rk-box ${on ? 'on' : 'off'}" x="${X0 + 2}" y="${y + 2}" width="${BWr - 4}" height="${h - 4}" rx="3"/><circle cx="${X0 + 12}" cy="${y + h / 2}" r="3.5" class="rk-led ${on ? 'on' : ''}"/><text class="rk-nm" x="${X0 + 22}" y="${y + h / 2 + 4}">${esc(d.name)}</text></g>`;
      const cy = y + h / 2;
      if (pdu && d.acSrc === pdu.id) { const oyy = oy(used++); g += `<path class="rk-cord" d="M${X0 + BWr} ${cy} C${X0 + BWr + 40} ${cy} ${PX - 30} ${oyy} ${PX + 4} ${oyy}"/>`; }
      else if (d.acSrc === 'wall' || (d.acSrc && d.acSrc !== (pdu && pdu.id))) { const xx = X0 + BWr + 10 + (wallK++ % 4) * 7; g += `<path class="rk-cord" d="M${X0 + BWr} ${cy} H${xx} V${wallY - 8}"/>`; }
      else g += `<text class="rk-unp" x="${X0 + BWr + 6}" y="${cy + 4}">🔌✕</text>`;
    });
    g += `<text class="rk-wall" x="316" y="${wallY + 4}" text-anchor="end">⏚ 壁のコンセント</text>`;
    // ラックの中の LAN ケーブル（両端がこのラックの機器）：左側に弧で描く
    const inR = new Set(body.map((d) => d.id)); let k = 0;
    S.links.forEach((l) => {
      if (!inR.has(l.a.dev.id) || !inR.has(l.b.dev.id)) return;
      const ya = yOf(l.a.dev.u) + (NL.ruOf(l.a.dev) * uh) / 2, yb = yOf(l.b.dev.u) + (NL.ruOf(l.b.dev) * uh) / 2, bx = X0 - 30 - (k++ % 5) * 9;
      g += `<path class="rk-lan ${NL.linkUp(l) ? 'up' : ''}" d="M${X0 + 2} ${ya} H${bx + 6} Q${bx} ${ya} ${bx} ${(ya + yb) / 2} Q${bx} ${yb} ${bx + 6} ${yb} H${X0 + 2}"/>`;
    });
    return `<svg class="rackfig" data-rack="${r.id}" data-u="${U}" data-uh="${uh}" data-top="${top}" viewBox="0 0 320 ${wallY + 14}" width="100%" style="max-width:360px">${g}<rect id="rkGhost" x="${X0 + 1}" width="${BWr - 2}" rx="3" visibility="hidden"/></svg>`;
  }
  function rackTable(r) {
    const ds = NL.rackDevs(r);
    if (!ds.length) return '<p class="dimt">まだ何も載せていません。</p>';
    const pw = (d) => { const i = NL.powerInfo(d); return !d.acSrc && d.power === 'ac' ? '<span class="err">🔌 未接続</span>' : d.acSrc === 'wall' ? (i.on ? '壁のコンセント' : `<span class="err">${esc(i.why)}</span>`) : d.acSrc ? (i.on ? esc((NL.byId(d.acSrc) || {}).name || '') : `<span class="err">${esc(i.why)}</span>`) : esc(i.src || ''); };
    const lan = (d) => d.ports.map((p, i) => (p.link ? { p, l: p.link, o: p.link.a.dev === d && p.link.a.port === i ? p.link.b : p.link.a } : null)).filter(Boolean).map((x) => `<span class="${NL.linkUp(x.l) ? 'ok' : 'err'}">${esc(x.p.name)} → ${esc(x.o.dev.name)} ${esc(x.o.dev.ports[x.o.port].name)}</span>`).join('<br>') || '<span class="dimt">—</span>';
    return `<table class="tbl rk-tbl"><tr><th>位置</th><th>機器</th><th>電源</th><th>配線</th></tr>${ds.map((d) => `<tr><td class="nw">${NL.ruOf(d) ? d.u + 'U' + (NL.ruOf(d) > 1 ? '〜' + (d.u - NL.ruOf(d) + 1) + 'U' : '') + `<br><button class="rkmv" data-rkmv="${d.id}|1" aria-label="1 段上へ">▲</button><button class="rkmv" data-rkmv="${d.id}|-1" aria-label="1 段下へ">▼</button>` : '背面'}</td><td><a class="lnk" data-seldev="${d.id}">${esc(d.name)}</a></td><td>${pw(d)}</td><td class="mono ts">${lan(d)}</td></tr>`).join('')}</table>`;
  }
  const TZS = [[9, '(UTC+09:00) 大阪、札幌、東京'], [0, '(UTC+00:00) 協定世界時'], [-8, '(UTC-08:00) 太平洋標準時（米国・カナダ）'], [8, '(UTC+08:00) 北京、香港、シンガポール']];
  function hostPane(d) {
    const c = d.cfg;
    // v7.8：OPEN ⇄ CLOSED を切り替えるボタン（「遮断（FW）」は受信FWで止めている状態。押すと OPEN にする）
    const svcRows = Object.keys(d.svc).map((k) => `<tr><td>${esc(NL.SVC_NAMES[k] || k)}</td><td class="mono">${k === 'icmp' ? 'ICMP' : k.toUpperCase().replace('/', ' ')}</td><td><button class="svct ${d.svc[k]}" data-svct="${k}" aria-pressed="${d.svc[k] === 'open'}" title="押すと切り替わります">${SVC_STATE[d.svc[k]]}</button></td></tr>`).join('');
    return `
    ${statusSection('<div data-dyn="hstat"></div>')}
    <section><h4>IPアドレス設定（L3）</h4>
      ${d.item && NL.ITEMS[d.item].llOnly ? `<p class="note">このカメラは IP アドレスの設定を持ちません。つないだネットワークの中で、169.254.0.0/16 から自分でアドレスを選びます（[[linklocal|リンクローカル]]・RFC 3927）。いまのアドレスは上の「状態」で確かめます。</p><div hidden><input type="radio" name="mode" value="ll" checked></div>` : `<div class="seg"><label><input type="radio" name="mode" value="static" ${c.mode === 'static' ? 'checked' : ''}> 固定IP（Static）</label><label><input type="radio" name="mode" value="dhcp" ${c.mode === 'dhcp' ? 'checked' : ''}> 自動取得（DHCP）</label><label><input type="radio" name="mode" value="ll" ${c.mode === 'll' ? 'checked' : ''}> リンクローカル（169.254 を自分で選ぶ）</label></div>`}
      <div class="frm ${c.mode !== 'static' ? 'dim' : ''}" id="staticFrm" ${d.item && NL.ITEMS[d.item].llOnly ? 'hidden' : ''}>
        <label>IPアドレス<input data-c="ip" value="${esc(c.ip)}" placeholder="x.x.x.x" inputmode="decimal"></label>
        <label>サブネットマスク<input data-c="mask" value="${esc(c.mask)}" placeholder="x.x.x.x または /nn"></label>
        <label>デフォルトGW<input data-c="gw" value="${esc(c.gw)}" placeholder="x.x.x.x（空欄可）" inputmode="decimal"></label>
      </div>
      <div class="frm">${d.type === 'dns' ? '' : `<label>[[dns-server|DNSサーバ]]<input data-c="dns" value="${esc(c.dns || '')}" placeholder="x.x.x.x（空欄なら DHCP で配られたもの）" inputmode="decimal"></label>`}</div>
      <div class="btns"><button class="pri" data-act="apply">設定を適用</button>${unap('ip')}${c.mode === 'dhcp' ? '<button data-act="renew">DHCP を今すぐ再取得</button>' : ''}</div>
      <div data-dyn="bits"></div>
    </section>
    <section><h4>内部時計と SNTP（UDP 123）</h4>
      <div data-dyn="clock"></div>
      ${d.type === 'laptop' || d.type === 'pc' ? `<label class="one">タイムゾーン<select data-tz="1">${TZS.map(([h, n]) => `<option value="${h}" ${(c.tz == null ? 9 : c.tz) === h ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
      <p class="note">画面の時刻は、タイムゾーンで変わります。日本の現場では (UTC+09:00) にします。カメラ・録画機の「管理PCの時刻に合わせる」は、この画面の時刻を書き込みます。</p>` : ''}
      ${d.type === 'sntp' ? `<p class="note">この機器は SNTP サーバです（Stratum ${d.stratum}・参照 ${esc(d.refId)}）。UDP 123 が OPEN のとき要求に応答します。</p>` : ['camera', 'ptz', 'nvr'].includes(d.type) && c.tmode === 'pc' ? `
      <label class="one">時刻の合わせ方<select data-tmode="1"><option value="sntp">SNTP サーバから（自動）</option><option value="pc" selected>管理PCの時刻に合わせる（手動）</option></select></label>
      <label class="one">管理PCの IP<input data-c="tpc" value="${esc(c.tpc || '')}" placeholder="x.x.x.x" inputmode="decimal"></label>
      <div class="btns"><button class="pri" data-act="pcsync">管理PCの時刻に合わせる</button>${unap('sntp')}</div>
      <p class="note">管理PCのブラウザでこの機器の設定画面（HTTPS・TCP 443）を開き、管理PCの画面の時刻を書き込みます。SNTP と違い、その後は自動で合わせ直しません。</p>` : `
      ${['camera', 'ptz', 'nvr'].includes(d.type) ? '<label class="one">時刻の合わせ方<select data-tmode="1"><option value="sntp" selected>SNTP サーバから（自動）</option><option value="pc">管理PCの時刻に合わせる（手動）</option></select></label>' : ''}
      <label class="one">SNTPサーバ<input data-c="sntp" value="${esc(c.sntp)}" placeholder="x.x.x.x" inputmode="decimal"></label>
      <div class="btns"><button class="pri" data-act="sync">設定</button>${unap('sntp')}</div>
      <p class="note">「設定」で SNTP サーバを保存し、すぐに時刻を問い合わせます（その後も定期的に問い合わせます）。</p>`}
      <div data-dyn="sntp"></div>
    </section>
    ${d.type === 'controller' || (['camera', 'ptz', 'encoder'].includes(d.type) && (NL.cloudCams || c.mgmt)) ? `<section><h4>${d.type === 'controller' ? '管理サーバへの定期ステータス通信' : 'クラウド録画サービスへの接続（HTTPS・TCP 443）'}</h4>
      ${d.type === 'controller' ? '' : '<p class="note">カメラから、クラウドのサービスへ外向きに接続して映像を送ります（このシミュレータでは TCP 443 の接続ができるかだけを確かめます）。ルータの NAT で外へ出るので、拠点の LAN がほかの拠点と同じアドレスでもかまいません。</p>'}
      <label class="one">${d.type === 'controller' ? '管理サーバIP' : 'クラウドの接続先 IP'}<input data-c="mgmt" value="${esc(c.mgmt)}" placeholder="x.x.x.x" inputmode="decimal"></label>
      <div class="btns"><button data-act="status">今すぐ送信（TCP 443）</button></div><div data-dyn="mgmt"></div></section>` : ''}
    ${d.type === 'dvr' || d.type === 'encoder' ? `<section><h4>${d.type === 'dvr' ? '録画（アナログカメラの入力）' : '映像入力と配信'}</h4><p class="note">${d.type === 'dvr' ? `BNC 端子に同軸ケーブルでつないだアナログカメラを、そのまま録画します（${d.ch} 台まで・HDD ${d.tb || ''} TB）。` : 'BNC 端子に入ったアナログの映像を IP に変え、RTSP（TCP 554）で配信します。録画機には、このエンコーダの IP アドレスを登録します。'}HD-A 方式は架空の規格です。</p><div data-dyn="analog"></div></section>` : ''}
    ${d.type === 'nvr' ? `<section><h4>録画（カメラの登録）</h4>
      <p class="note">機種：${esc(d.label)}。録画できるカメラは <b>${d.ch} 台</b>まで、HDD は <b>${d.tb} TB</b>（1 TB＝10<sup>12</sup> バイト）。登録したカメラへ [[rtsp|RTSP]]（TCP 554）で接続し、映像を受け取って録画します（このシミュレータでは接続できるかだけを確かめます）。</p>
      <label class="recl">録画するカメラの IP（1 行に 1 台。改行・カンマ・スペースのどれで区切ってもよい）<textarea id="recCams" rows="4" placeholder="x.x.x.x" inputmode="text" autocapitalize="off" autocomplete="off" spellcheck="false">${esc(d.recList().join('\n'))}</textarea></label>
      <div class="btns"><button class="pri" data-act="recset">登録を保存</button>${unap('rec')}<button data-act="reccheck">今すぐ接続を確認</button></div>
      <div data-dyn="rec"></div></section>
      <section id="recqSec">${recqHtml(d)}</section>` : ''}
    ${d.type === 'dns' ? `<section><h4>名前の対応表（[[a-record|A レコード]]）</h4>
      <p class="note">1 行に「名前 IP アドレス」を書きます（例：nvr.site.example 192.168.10.200）。名前の問い合わせ（[[udp|UDP]] 53）に、この表で答えます。表にない名前には「その名前はない（NXDOMAIN）」と答えます。</p>
      <textarea id="dnsRec" rows="5" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="nvr.site.example 192.168.10.200">${esc(c.records || '')}</textarea>
      <div class="btns"><button class="pri" data-act="dnsset">登録を保存</button>${unap('dnsrec')}</div></section>` : ''}
    <section><h4>通信テスト</h4>
      <div class="row"><input id="tDst" placeholder="宛先 IP か名前（例：nvr.site.example）" autocapitalize="off" spellcheck="false" value="${esc(UI.lastDst || '')}" inputmode="decimal"><button class="pri" data-act="ping">Ping</button></div>
      <div class="row"><select id="tProto"><option value="tcp">TCP</option><option value="udp">UDP</option></select><input id="tPort" placeholder="ポート番号" value="${esc(UI.lastPort || '')}" inputmode="numeric"><button data-act="port">ポート疎通</button></div>
      <div data-dyn="test"></div>
    </section>
    <section><h4>ポート番号（待ち受け状態）<button class="qm" data-qm="1" aria-label="説明を表示">？</button></h4>
      <p class="note qmn" hidden>1 台の機器の中で、届いたデータをどのプログラムに渡すかを決める番号（0〜65535）です。0〜1023 は[[wellknown|ウェルノウンポート番号]]、1024〜49151 は登録ポート番号、49152〜65535 は[[dynamicport|ダイナミック／プライベートポート番号]]（RFC 6335・JPNIC）。</p>
      <table class="svc">${svcRows}</table></section>
    <section><h4>ARP テーブル（IP → MAC）</h4><div data-dyn="arp"></div></section>`;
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
    return `${statusSection('')}
    <section><h4>インターフェース</h4>${ifRows}<div class="btns"><button class="pri" data-act="ifapply">インターフェース設定を適用</button>${unap('if')}</div></section>
    <section><h4>ルーティングテーブル</h4><div data-dyn="rtable"></div>
      <h5 class="sub">経路を追加</h5>
      <div class="addrt"><label>宛先ネットワーク<input id="rDst" placeholder="x.x.x.x" inputmode="decimal"></label><label>マスク<input id="rMask" placeholder="x.x.x.x または /nn"></label><label>ネクストホップ<input id="rNh" placeholder="隣のルータの x.x.x.x" inputmode="decimal"></label><button data-act="radd">追加</button></div>
      <p class="note"><b>[[nexthop|ネクストホップ]]</b>：その宛先へ送るとき、このルータが次にパケットを渡す相手（隣のルータ）の IP アドレス。ARP で MAC アドレスを調べて渡すので、このルータのインターフェースと同じネットワークにいる相手しか指定できません${nhNets(d)}。</p>
      <p class="note">宛先IPと各経路を「マスクで切り出したネットワーク部」で比べ、一致した中で最も長いマスク（ロンゲストマッチ）を使います。0.0.0.0/0 はどの宛先にも一致する最後の受け皿です（[[default-route|デフォルトルート]]）。</p></section>
    ${d.type === 'router' ? `<section><h4>NAT（NAPT）</h4><label class="chk"><input type="checkbox" data-act="nat" ${d.nat.on ? 'checked' : ''}> 内側→外側の通信で送信元をWAN側アドレスに変換する</label><div data-dyn="nat"></div></section>
    <section><h4>ファイアウォール（内側 → 外側の転送に適用）</h4>${fwRows}<div class="btns"><button data-act="fwadd">ルールを追加</button></div></section>
    <section><h4>DHCP サーバ（LAN 側）</h4><label class="chk"><input type="checkbox" data-act="dhcp" ${d.dhcp.on ? 'checked' : ''}> DHCP サーバ機能を有効にする</label>
      <div class="frm"><label>割り当て範囲（ホスト番号）<span class="pair"><input data-dh="start" value="${d.dhcp.start}" inputmode="numeric"> 〜 <input data-dh="end" value="${d.dhcp.end}" inputmode="numeric"></span></label><label>NTPサーバ（オプション42）<input data-dh="ntp" value="${esc(d.dhcp.ntp)}" inputmode="decimal"></label><label>DNSサーバ（オプション6）<input data-dh="dns" value="${esc(d.dhcp.dns || '')}" inputmode="decimal"></label></div><div data-dyn="leases"></div></section>` : ''}
    <section><h4>ARP テーブル</h4><div data-dyn="rarp"></div></section>`;
  }
  function switchPane() {
    return `${statusSection('')}<section><h4>MACアドレステーブル（L2）</h4><p class="note">受信したフレームの送信元MACと受信ポートを覚えます。宛先MACが表にあればそのポートだけへ、ない／ブロードキャストなら他の全ポートへ流します（フラッディング）。</p>
      <div data-dyn="mt"></div><div class="btns"><button data-act="mtclear">テーブルをクリア</button></div></section>${segSection()}`;
  }
  // セグメント切替スイッチ（v7.4）：ポートごとのセグメント
  function segSection() {
    const d = UI.sel;
    if (!d || !d.seg) return '';
    return `<section><h4>セグメント（ポートの所属）</h4><p class="note">同じセグメントのポートどうしだけが通信できます（ブロードキャストも ARP もセグメントの中だけ）。[[vlan|ポートベース VLAN]] と同じ考え方です。運用に合わせて所属を切り替えます。</p>
      <div class="segtbl">${d.ports.map((p, i) => { const l = p.link; const o = l ? (l.a.dev === d ? l.b.dev : l.a.dev) : null;
        return `<label class="segrow"><span class="mono">${esc(p.name)}</span><span class="dimt">${o ? esc(o.name) : '（空き）'}</span><select data-seg="${i}">${['A', 'B', 'C'].map((v) => `<option value="${v}" ${d.seg[i] === v ? 'selected' : ''}>セグメント ${v}</option>`).join('')}</select></label>`; }).join('')}</div></section>`;
  }
  function linkPane(l) {
    const k = NL.CABLE[l.kind].label;
    const up = NL.linkUp(l);
    return `<div class="dh"><div><div class="nmi ro">${k}</div><div class="sub">${esc(l.a.dev.name)}（${esc(l.a.dev.ports[l.a.port].name)}） ⇔ ${esc(l.b.dev.name)}（${esc(l.b.dev.ports[l.b.port].name)}）</div></div></div>
      <section><h4>リンク状態</h4><p class="lstate ${up ? 'ok' : 'err'}">${up ? '● リンクアップ（両端のLEDが緑）' : l.plugged ? '○ リンクダウン（ポートが無効化されている）' : '○ 未接続（ケーブルが抜けている）'}</p>
      ${NL.linkCheck(l) ? `<p class="err">✕ ${esc(NL.linkCheck(l))}</p>` : ''}
      <p class="note">配線距離 ${l.fixed ? '—' : NL.distance(l.a.dev, l.b.dev) + ' m'}${NL.CABLE[l.kind].max ? `（このケーブルの上限 ${NL.CABLE[l.kind].max} m）` : ''}。物理的につながっていない、またはリンクダウンのときは、どんなフレームも流れません。</p>
      ${l.fixed ? '<p class="note">🔒 事業者の配線のため変更できません。</p>' : `<div class="btns">${l.plugged ? '<button class="pri" data-act="unplug">ケーブルを抜く</button>' : '<button class="pri" data-act="plug">ケーブルを挿す</button>'}
      <button data-act="ldel">ケーブルを取り外す（在庫に戻す）</button></div>`}</section>`;
  }

  // 動的部分（入力欄は再描画しない）
  function setDyn(key, html) {
    const el = document.querySelector(`#pane-dev [data-dyn="${key}"]`);
    if (el && el.dataset.h !== html) { el.innerHTML = wrapIPs(html); el.dataset.h = html; }
  }
  // v7.8：現在のアドレスはドロップダウン（見出しにアドレス、開くと 2 進数）
  const bitsDrop = (ipn, p, title) => `<details class="addrd" data-keep="bits" ${UI.open.bits ? 'open' : ''}><summary>${esc(title)} <span class="mono">${n2ip(ipn)}/${p}</span></summary>${bitsBlock(ipn, p, '')}</details>`;
  // v7.8：物理ポートの図（緑＝リンクアップ・橙＝つながっているがリンクダウン・灰＝空き・赤＝無効化。⚡＝PoE 給電できるポート）
  function portMini(d) {
    if (!d.ports || !d.ports.length) return '';
    return `<div class="pmini" aria-label="物理ポートの図">${d.ports.map((p, i) => {
      const up = d.portUp(i);
      const peer = p.link ? (p.link.a.dev === d && p.link.a.port === i ? p.link.b : p.link.a) : null;
      const st = !p.admin ? 'off' : up ? 'up' : p.link && p.link.plugged ? 'dn' : p.link ? 'un' : 'em';
      const tip = `${p.name}：${{ off: '無効化', up: 'リンクアップ', dn: 'つながっているがリンクダウン', un: 'ケーブルが抜けている', em: '空き' }[st]}${peer ? '（' + peer.dev.name + '）' : ''}`;
      return `<div class="pm ${st} k-${p.kind}" title="${esc(tip)}"><span class="pmj">${p.pse ? '⚡' : ''}</span><b>${esc(p.name)}</b><small>${peer ? esc(peer.dev.name.length > 7 ? peer.dev.name.slice(0, 7) + '…' : peer.dev.name) : '—'}</small></div>`;
    }).join('')}</div><p class="pmk dimt"><i class="pm up"></i>リンクアップ <i class="pm dn"></i>リンクダウン <i class="pm un"></i>抜けている <i class="pm em"></i>空き <i class="pm off"></i>無効 ⚡PoE 給電</p>`;
  }
  function portsHtml(d) {
    return '<table class="tbl">' + d.ports.map((p, i) => {
      const up = d.portUp(i);
      const peer = p.link ? (p.link.a.dev === d && p.link.a.port === i ? p.link.b : p.link.a) : null;
      const kind = p.kind === 'sfp' ? 'SFP' : p.kind === 'pon' ? '光回線' : 'RJ45';
      const pse = p.pse ? `<span class="pse">PoE ${p.pse === 'at' ? '802.3at' : '802.3af'}</span>` : '';
      const why = p.link && !up ? (NL.linkCheck(p.link) || (!NL.powerInfo(p.link.a.dev).on ? NL.powerInfo(p.link.a.dev).why : !NL.powerInfo(p.link.b.dev).on ? NL.powerInfo(p.link.b.dev).why : '')) : '';
      const sfp = p.kind === 'sfp' ? `<div class="sfpsel">モジュール <select data-sfp="${i}"><option value="">なし</option><option value="sx" ${p.sfp === 'sx' ? 'selected' : ''}>1000BASE-SX（在庫 ${(NL.invGet('sfp-sx') || { n: 0 }).n}）</option><option value="lx" ${p.sfp === 'lx' ? 'selected' : ''}>1000BASE-LX（在庫 ${(NL.invGet('sfp-lx') || { n: 0 }).n}）</option></select></div>` : '';
      const fixedL = p.link && p.link.fixed;
      return `<tr><td><span class="ledi ${up ? 'on' : ''}"></span>${esc(p.name)}<div class="dimt">${kind} ${pse}</div></td><td>${peer ? esc(peer.dev.name) + '（' + esc(peer.dev.ports[peer.port].name) + '）' + `<div class="dimt">${esc(NL.CABLE[p.link.kind].label)}${p.link.fixed ? '' : '・' + NL.distance(p.link.a.dev, p.link.b.dev) + ' m'}</div>` : '<span class="dimt">未接続</span>'}${why ? `<div class="err">${esc(why)}</div>` : ''}${sfp}</td>
        <td>${p.link && !fixedL ? (p.link.plugged ? `<button data-act="punplug" data-k="${i}">抜く</button>` : `<button data-act="pplug" data-k="${i}">挿す</button>`) : ''}${fixedL ? '' : `<button data-act="padmin" data-k="${i}">${p.admin ? '無効化' : '有効化'}</button>`}</td></tr>`;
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
    setDyn('pmini', portMini(d));
    const pw = NL.powerInfo(d);
    setDyn('power', `<p class="${pw.on ? 'ok' : 'err'}">${pw.on ? '⚡ 通電中：' + esc(pw.src) : (pw.unplugged ? '🔌 ' : '⚡ 電源なし：') + esc(pw.why)}</p>`);
    setDyn('acctl', acCtl(d));
    setDyn('rackctl', rackCtl(d));
    if (d.type === 'rack') { if (!UI.rkDrag) setDyn('rackfig', rackFig(d)); setDyn('racktbl', rackTable(d)); }
    if (d.type === 'pdu') { const L = S.devs.filter((x) => x.acSrc === d.id); setDyn('pduout', L.length ? `<ul class="plain">${L.map((x) => `<li><a class="lnk" data-seldev="${x.id}">${esc(x.name)}</a>${NL.powerInfo(x).on ? '' : ' <span class="err">（電源なし）</span>'}</li>`).join('')}</ul>` : '<p class="dimt">まだ何も挿していません。</p>'); }
    if (d.type === 'monitor') { const src = NL.monitorSrc(d); setDyn('mon', src ? `<div class="monscr on"><b>${esc(src.name)}</b> の画面${src.type === 'nvr' ? `<br>ライブ映像：録画を登録したカメラ ${src.recList().length} 台（${Object.values(src.rec || {}).filter((x) => x.st === 'ok').length} 台は接続を確認済み）` : `<br>アナログカメラ ${NL.dvrFeeds(src).filter((x) => x.cam).length} 台の映像`}</div>` : `<div class="monscr">信号なし</div><p class="dimt">${pw.on ? 'HDMI ケーブルで、電源の入った録画機につないでください。' : ''}</p>`); }
    if (k === 'host') {
      const b = hostIpBadge(d);
      setDyn('hstat', `<table class="tbl"><tr><th>リンク</th><td>${d.up ? '<span class="ok">● リンクアップ</span>' : '<span class="err">○ リンクダウン</span>'}</td></tr>
        <tr><th>MAC</th><td class="mono">${d.mac}</td></tr>
        <tr><th>現在のIP</th><td><span class="pilli ${b.c}">${esc(b.t)}</span></td></tr>
        <tr><th>取得方法</th><td>${{ static: '固定IP', dhcp: 'DHCP', linklocal: 'リンクローカル（RFC 3927 自己割り当て）' }[d.src] || '—'}</td></tr>
        <tr><th>デフォルトGW</th><td class="mono">${d.gw ? n2ip(d.gw) : '<span class="dimt">なし</span>'}</td></tr>
        ${d.type === 'dns' ? '' : `<tr><th>DNSサーバ</th><td class="mono">${d.dnsTarget && d.dnsTarget() ? n2ip(d.dnsTarget()) + (String(d.cfg.dns || '').trim() ? '' : ' <span class="dimt">（DHCP）</span>') : '<span class="dimt">なし</span>'}</td></tr>`}</table>
        ${d.src === 'linklocal' ? '<p class="note warn">リンクローカルは同じL2セグメント内でだけ使えるアドレスです。ルータはこのアドレスを転送しません（RFC 3927）。</p>' : ''}`);
      setDyn('bits', d.ip ? bitsDrop(d.ip, d.prefix, '現在のアドレス') : (() => { const ip = ip2n(d.cfg.ip), p = parsePrefix(d.cfg.mask); return d.cfg.mode === 'static' && ip != null && p != null ? bitsDrop(ip, p, '設定したアドレス（まだ使われていない）') : ''; })());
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
      if (d.type === 'dvr' || d.type === 'encoder') {
        const F = NL.dvrFeeds(d);
        setDyn('analog', `<table class="tbl rec"><tr><th>入力</th><th>つないだカメラ</th><th>状態</th></tr>${F.map((x) => `<tr><td>${esc(x.ch)}</td><td>${x.cam ? esc(x.cam.name) : '—'}</td><td class="${x.cam ? 'ok' : 'dimt'}">${x.cam ? (d.type === 'dvr' ? '録画中' : 'RTSP で配信中') : '映像なし'}</td></tr>`).join('')}</table>`);
      }
      if (d.type === 'nvr') {
        const L = d.recList();
        setDyn('rec', !L.length ? '<p class="dimt">まだカメラを登録していません</p>' : `<table class="tbl mono rec"><tr><th>カメラ</th><th>状態</th></tr>${L.map((x, i) => { const r = (d.rec || {})[x]; const cls = !r ? 'dimt' : r.st === 'ok' ? 'ok' : r.st === 'wait' ? 'dimt' : 'err'; return `<tr><td>${i + 1}. ${esc(x)}</td><td class="${cls}">${r ? esc(r.msg) : '未確認'}</td></tr>`; }).join('')}</table>`);
      }
      if (d.type === 'controller' || d.type === 'camera' || d.type === 'ptz' || d.type === 'encoder') setDyn('mgmt', d.mgmtOk == null ? '<p class="dimt">未送信</p>' : d.mgmtOk ? `<p class="ok">✓ ${d.type === 'controller' ? '管理サーバ' : 'クラウドのサービス'}へ到達しています</p>` : `<p class="err">✕ ${esc(d.mgmtErr || '失敗')}</p>`);
      const lt = d.lastTest;
      setDyn('test', lt ? (lt.kind === 'dns' ? `<p class="err">✕ 名前解決 ${esc(lt.name)}：${esc(lt.msg)}</p>` : `<p class="${lt.ok ? 'ok' : 'err'}">${lt.ok ? '✓' : '✕'} ${lt.kind === 'ping' ? 'Ping' : lt.proto.toUpperCase() + ' ' + lt.port} → ${lt.name ? esc(lt.name) + '（' + n2ip(lt.dst) + '）' : n2ip(lt.dst)}：${esc(lt.ok ? (lt.msg || '成功') : lt.msg)}</p>`) : '');
      setDyn('arp', arpHtml(d.arp));
    } else if (k === 'router') {
      const rows = d.table();
      setDyn('rtable', '<p class="note">C=直接接続 ／ S=スタティック ／ D=デフォルトルート</p><table class="tbl mono rt"><tr><th>種別</th><th>宛先/マスク</th><th>ネクストホップ</th><th>IF</th><th></th></tr>' + rows.map((r) => r.bad
        ? `<tr class="bad"><td>?</td><td colspan="3">不正な経路 ${esc(r.r.dst)} ${esc(r.r.mask)} → ${esc(r.r.nh)}</td><td><button data-act="rdel" data-k="${r.idx}">削除</button></td></tr>`
        : `<tr class="${r.kind === 'D' ? 'def' : ''} ${r.up ? '' : 'down'}"><td title="${NL.ROUTE_KIND[r.kind]}">${r.kind}</td><td>${n2ip(r.dst)}/${r.prefix}</td><td>${r.nh ? n2ip(r.nh) : '直接'}</td><td>${r.ifc ? esc(r.ifc.name) : '<span class="err">到達不可</span>'}</td><td>${r.kind !== 'C' ? `<button data-act="rdel" data-k="${r.idx}">削除</button>` : ''}</td></tr>`).join('') + '</table>');
      if (d.type === 'router') {
        setDyn('nat', d.nat.map.length ? '<table class="tbl mono"><tr><th>種別</th><th>内側（変換前）</th><th>外側（変換後）</th></tr>' + d.nat.map.slice(-8).reverse().map((m) => `<tr><td>${m.proto}</td><td>${n2ip(m.inIp)}${m.proto === 'ICMP' ? '' : ':' + m.inPort}</td><td>${n2ip(m.outIp)}${m.proto === 'ICMP' ? '' : ':' + m.outPort}</td></tr>`).join('') + '</table>' : '<p class="dimt">変換表は空です</p>');
        const ls = Object.entries(d.dhcp.leases);
        setDyn('leases', ls.length ? '<table class="tbl mono">' + ls.map(([m, ip]) => `<tr><td>${n2ip(ip)}</td><td>${m}</td><td class="dimt">${esc(NL.byMac(m))}</td></tr>`).join('') + '</table>' : '');
      }
      setDyn('rarp', d.ifs.map((i) => `<div class="sub">${esc(i.name)}</div>${arpHtml(i.arp)}`).join(''));
    } else if (d.mt) { // スイッチだけが MAC アドレステーブルを持つ（メディアコンバータ・インジェクタ・ONU は持たない）
      const now = performance.now();
      setDyn('mt', d.mt.size ? '<table class="tbl mono"><tr><th>MACアドレス</th><th>ポート</th><th>機器</th></tr>' + [...d.mt].map(([m, e]) => `<tr class="${now - (d.flash[m] || 0) < 1500 ? 'flash' : ''}"><td>${m}</td><td>${esc(d.ports[e.port].name)}</td><td class="dimt">${esc(NL.byMac(m))}</td></tr>`).join('') + '</table>' : '<p class="dimt">（まだ何も学習していません）</p>');
    }
  }

  // パネル内のイベント（委譲）
  const pd = $('#pane-dev');
  pd.addEventListener('change', (e) => {
    const t = e.target, d = UI.sel;
    if (t.matches('input[name=mode]')) { $('#staticFrm').classList.toggle('dim', t.value !== 'static'); noteDraft(t); return; }
    if (!d) return;
    if (t.dataset.f !== 'name' && !(t.dataset.c && t.dataset.c !== 'mgmt') && !t.dataset.if && t.id !== 'recCams' && t.id !== 'dnsRec') beginAction(t.dataset.sfp != null ? `${d.name} の SFP モジュール` : t.dataset.svc ? `${d.name} の待ち受けポート` : t.dataset.fw != null ? `${d.name} のファイアウォール` : t.dataset.act === 'nat' ? `${d.name} の NAT` : t.dataset.act === 'dhcp' || t.dataset.dh ? `${d.name} の DHCP サーバ` : t.dataset.c === 'sntp' ? `${d.name} の SNTP サーバ` : t.dataset.c === 'mgmt' ? `${d.name} の管理サーバ` : `${d.name} の設定`);
    if (t.dataset.f === 'name') { beginAction('名前の変更', { key: 'name:' + d.id }); d.name = t.value.trim() || d.name; UI.dirty = true; return; }
    if (t.dataset.seg != null) { d.setSeg(+t.dataset.seg, t.value); UI.dirty = true; paneDev(); return; }
    if (t.dataset.sfp != null) {
      const r = NL.setSfp(d, +t.dataset.sfp, t.value || null);
      if (r.err) toast(r.err);
      setDyn('ports', ''); updDyn(); renderInv(); UI.dirty = true;
      return;
    }
    if (t.dataset.tz) { d.setTz(+t.value); paneDev(); UI.dirty = true; return; }
    if (t.dataset.tmode) {
      d.cfg.tmode = t.value === 'pc' ? 'pc' : '';
      NL.log(d, 'info', `時刻の合わせ方を「${t.value === 'pc' ? '管理PCの時刻に合わせる' : 'SNTP サーバから'}」にしました`);
      if (d.ip) d.services();
      paneDev(); UI.dirty = true; return;
    }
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
    if (t.dataset.c === 'mgmt') {
      d.cfg.mgmt = ipOnly(t.value);
      NL.log(d, 'info', `管理サーバを ${t.value.trim() || '（なし）'} に設定`);
      if (d.ip) d.services();
    }
  });
  pd.addEventListener('input', (e) => noteDraft(e.target));
  // 開いたドロップダウン（現在のアドレス・物理ポートの詳細）は、描き直しても開いたままにする
  pd.addEventListener('toggle', (e) => { const k = e.target.dataset && e.target.dataset.keep; if (k) UI.open[k] = e.target.open; }, true);
  pd.addEventListener('change', (e) => {
    const t = e.target; if (!t.dataset || !t.dataset.rqk) return;
    const d = UI.sel; if (!d || d.type !== 'nvr') return;
    beginAction(`${d.name}：録画設定`);
    d.cfg.rq = d.cfg.rq || {};
    const o = rqOf(d, t.dataset.rq); o[t.dataset.rqk] = t.dataset.rqk === 'fps' || t.dataset.rqk === 'motion' ? +t.value : t.value.trim();
    d.cfg.rq[t.dataset.rq] = o;
    const sec = pd.querySelector('#recqSec'); if (sec) { const y = pd.scrollTop; sec.innerHTML = recqHtml(d); pd.scrollTop = y; }
  });
  // ラック図の機器を上下にドラッグして段を変える（v7.15）
  let rkd = null;
  const rkU = (svgEl, cy) => { const m = svgEl.getScreenCTM(); if (!m) return null; const y = (cy - m.f) / m.d; return { y, row: Math.floor((y - +svgEl.dataset.top) / +svgEl.dataset.uh) }; };
  pd.addEventListener('pointerdown', (e) => {
    const g = e.target.closest('[data-rkd]'); if (!g || e.button > 0) return;
    const svgEl = g.closest('svg.rackfig'), d = NL.byId(g.dataset.rkd), r = svgEl && NL.byId(svgEl.dataset.rack);
    if (!d || !r) return;
    const p = rkU(svgEl, e.clientY); if (!p) return;
    const U = +svgEl.dataset.u;
    rkd = { d, r, svgEl, U, sy: e.clientY, off: p.row - (U - d.u), moved: false, top: d.u, pid: e.pointerId };
  });
  pd.addEventListener('pointermove', (e) => {
    if (!rkd) return;
    if (!rkd.moved && Math.abs(e.clientY - rkd.sy) < 6) return;
    if (!rkd.moved) { try { rkd.svgEl.setPointerCapture(rkd.pid); } catch (er) { /* 無視 */ } } // 動かし始めてから捕まえる（タップは機器の選択のまま）
    rkd.moved = true; UI.rkDrag = true;
    const p = rkU(rkd.svgEl, e.clientY); if (!p) return;
    const ru = NL.ruOf(rkd.d), uh = +rkd.svgEl.dataset.uh;
    const top = Math.max(ru, Math.min(rkd.U, rkd.U - (p.row - rkd.off)));
    rkd.top = top;
    const gh = rkd.svgEl.querySelector('#rkGhost');
    gh.setAttribute('y', +rkd.svgEl.dataset.top + (rkd.U - top) * uh + 1); gh.setAttribute('height', ru * uh - 2);
    gh.setAttribute('class', NL.rackFits(rkd.r, ru, top, rkd.d) ? 'ok' : 'ng'); gh.setAttribute('visibility', 'visible');
  });
  const rkEnd = () => {
    if (!rkd) return;
    const st = rkd; rkd = null; UI.rkDrag = false;
    if (!st.moved) return;
    UI.rkJustDragged = true; setTimeout(() => { UI.rkJustDragged = false; }, 0);
    if (st.top !== st.d.u) { beginAction(`${st.d.name}：ラックの段を移す`); const r = NL.setU(st.d, st.top); if (r.err) toast(r.err); }
    paneDev(); UI.dirty = true;
  };
  pd.addEventListener('pointerup', rkEnd);
  pd.addEventListener('pointercancel', rkEnd);
  pd.addEventListener('click', (e) => {
    const q = e.target.closest('[data-qm]');
    if (q) { const n = q.closest('section').querySelector('.qmn'); if (n) n.hidden = !n.hidden; return; }
    const sv = e.target.closest('[data-svct]');
    if (sv && UI.sel) {
      const d = UI.sel, k = sv.dataset.svct, nv = d.svc[k] === 'open' ? 'closed' : 'open';
      beginAction(`${d.name} の待ち受けポート`);
      d.svc[k] = nv;
      NL.log(d, nv === 'open' ? 'ok' : 'warn', `${NL.SVC_NAMES[k] || k} を ${SVC_STATE[nv]} に変更`);
      sv.className = `svct ${nv}`; sv.textContent = SVC_STATE[nv]; sv.setAttribute('aria-pressed', nv === 'open'); UI.dirty = true;
      return;
    }
  });
  pd.addEventListener('click', (e) => {
    if (UI.rkJustDragged) return;
    const mv = e.target.closest('[data-rkmv]');
    if (mv) {
      const [id, dir] = mv.dataset.rkmv.split('|'); const x = NL.byId(id), r = x && NL.rackOf(x);
      if (!x || !r) return;
      const U = (NL.ITEMS[r.item] || NL.ITEMS.rack).u, ru = NL.ruOf(x); let t = 0;
      for (let k = x.u + +dir; k >= ru && k <= U; k += +dir) if (NL.rackFits(r, ru, k, x)) { t = k; break; }
      if (!t) { toast(+dir > 0 ? 'これより上には動かせません' : 'これより下には動かせません'); return; }
      beginAction(`${x.name}：ラックの段を移す`); NL.setU(x, t); paneDev(); UI.dirty = true; return;
    }
    const sdv = e.target.closest('[data-seldev]');
    if (sdv) { const x = NL.byId(sdv.dataset.seldev); if (x) UI.select(x); return; }
    const b = e.target.closest('[data-act]');
    if (!b || b.tagName === 'SELECT' || b.type === 'checkbox') return;
    const a = b.dataset.act, d = UI.sel, l = UI.selLink;
    // 元に戻せる操作として記録する（Ping・ポート疎通・定期通信の送信は、構成も時計も変えないので記録しない）
    const ACT_LABEL = { actoggle: '電源プラグを挿す／抜く', rqset: '録画設定', rackup: 'ラックに載せる', rackdown: 'ラックから降ろす', pcsync: '管理PCの時刻に合わせる', recset: '録画するカメラの登録', dnsset: 'DNS の対応表の保存', unplug: 'ケーブルを抜く', plug: 'ケーブルを挿す', ldel: 'ケーブルを取り外す', devdel: '機器を取り外す', apply: 'IP アドレスの設定', renew: 'DHCP の再取得', sync: 'SNTP の設定', punplug: 'ケーブルを抜く', pplug: 'ケーブルを挿す', padmin: 'ポートの有効／無効', ifapply: 'インターフェースの設定', radd: '経路の追加', rdel: '経路の削除', fwadd: 'ファイアウォールのルール追加', fwdel: 'ファイアウォールのルール削除', mtclear: 'MAC アドレステーブルのクリア' };
    if (ACT_LABEL[a]) beginAction((d && !l ? d.name + '：' : '') + ACT_LABEL[a], { force: ['renew', 'sync', 'mtclear', 'pcsync'].includes(a) });
    if (l) {
      if (a === 'unplug') NL.setPlug(l, false);
      if (a === 'plug') NL.setPlug(l, true);
      if (a === 'ldel') { if (l.fixed) { toast('事業者の配線は取り外せません'); return; } NL.unlink(l); UI.selLink = null; }
      paneDev(); UI.dirty = true;
      return;
    }
    if (!d) return;
    const val = (sel) => { const el = pd.querySelector(sel); return el ? el.value.trim() : ''; };
    switch (a) {
      case 'actoggle': { const r = NL.toggleAc(d); if (r.err) toast(r.err); paneDev(); UI.dirty = true; break; }
      case 'rackup': { const r = NL.mount(d, NL.byId(val('#rackSel'))); if (r.err) toast(r.err); paneDev(); break; }
      case 'rackdown': NL.unmount(d); paneDev(); break;
      case 'devdel':
        NL.removeDev(d); NL.log(null, 'info', `${d.name} を取り外し、インベントリに戻しました`); UI.sel = null; paneDev(); break;
      case 'apply': {
        dropDraft(d, 'ip');
        const mode = pd.querySelector('input[name=mode]:checked').value;
        const ipIn = val('[data-c=ip]'), cidr = ipIn.includes('/') ? '/' + ipIn.split('/')[1].trim() : '';
        d.applyCfg({ mode, ip: ipOnly(ipIn), mask: val('[data-c=mask]') || cidr || '255.255.255.0', gw: ipOnly(val('[data-c=gw]')), dns: pd.querySelector('[data-c=dns]') ? ipOnly(val('[data-c=dns]')) : d.cfg.dns, sntp: ipOnly(val('[data-c=sntp]')) || d.cfg.sntp, mgmt: pd.querySelector('[data-c=mgmt]') ? ipOnly(val('[data-c=mgmt]')) : d.cfg.mgmt });
        paneDev();
        break;
      }
      case 'renew': if (d.cfg.mode === 'dhcp') { const r = NL.S.devs.find((x) => x.type === 'router'); watchTest(d, r ? r.ifs[0].ip : 0, /DHCP 取得|169\.254|IP 競合/); } d.startAddr(); break;
      case 'sync': d.cfg.sntp = ipOnly(val('[data-c=sntp]')); dropDraft(d, 'sntp'); NL.log(d, 'info', `SNTPサーバを ${d.cfg.sntp || '（なし）'} に設定`); updUnap(d); watchTest(d, d.sntpTarget(), /時刻同期|同期失敗|送信不可/); d.sntpSync(true); break;
      case 'recset': {
        const v = ($('#recCams') || {}).value || '';
        d.cfg.cams = v.split(/[\s,、]+/).map((x) => ipOnly(x.trim())).filter(Boolean).join('\n');
        NL.log(d, 'info', `録画するカメラを登録しました（${d.recList().length} 台）`);
        d.rec = {}; d.bump('rec'); dropDraft(d, 'rec');
        if (d.ip) { watchTest(d, 0, /録画/); d.recCheck(); const loop = () => { d.recCheck(); d.timer('rec', NL.T.REC_INTERVAL, loop); }; d.timer('rec', NL.T.REC_INTERVAL, loop); }
        paneDev(); break;
      }
      case 'reccheck': watchTest(d, 0, /録画/); d.recCheck(); break;
      case 'dnsset': {
        d.cfg.records = (($('#dnsRec') || {}).value || '').split('\n').map((x) => x.trim()).filter(Boolean).join('\n');
        dropDraft(d, 'dnsrec');
        NL.log(d, 'info', `名前の対応表を保存しました（${d.dnsRecords().size} 件）`);
        paneDev(); break;
      }
      case 'hddcalc': {
        // 登録したカメラのビットレート（シミュレータの部材の値）から、容量の計算ツールに入れる
        // 録画の設定（v7.15）が同じカメラを 1 グループにまとめて、容量の計算ツールに入れる
        const by = new Map();
        d.recList().forEach((ip) => { const o = rqOf(d, ip); const k = [o.res, o.fps, o.codec, o.q, o.br, o.motion].join('|'); const x = by.get(k) || { o, n: 0, names: [] }; x.n++; const c = camByIp(ip); x.names.push(c ? c.name : ip); by.set(k, x); });
        const gs = [...by.values()].map((x) => NLTOOL.newGroup({ name: x.names.slice(0, 3).join('・') + (x.names.length > 3 ? ' ほか' : ''), n: x.n, res: x.o.res, fps: x.o.fps, codec: x.o.codec, q: x.o.q, motion: x.o.motion, br: x.o.br === '' ? '' : String(x.o.br), mode: 'cont', open: false }));
        NLL.openTool({ groups: gs.length ? gs : [NLTOOL.newGroup({ name: 'カメラ', n: d.ch || 4, res: '' })], hdd: d.tb,
          from: `${d.name}（${d.ch} 台まで・HDD ${d.tb} TB）${gs.length ? `の録画の設定（カメラ ${d.recList().length} 台）を入れました。` : 'から開きました。カメラを登録すると、その録画の設定が入ります。'}` });
        break;
      }
      case 'pcsync': d.cfg.tpc = ipOnly(val('[data-c=tpc]')); dropDraft(d, 'sntp'); updUnap(d); watchTest(d, NL.u.ip2n(d.cfg.tpc), /時刻設定/); d.pcSync(d.cfg.tpc); break;
      case 'status': d.cfg.mgmt = ipOnly(val('[data-c=mgmt]')); watchTest(d, NL.u.ip2n(d.cfg.mgmt), /管理通信|送信不可/); d.statusSend(); break;
      case 'ping': UI.lastDst = ipOnly(val('#tDst')); watchTest(d, NL.u.ip2n(UI.lastDst) || 0, /^Ping |送信不可|名前解決に失敗|名前「/); d.ping(UI.lastDst); break;
      case 'port': UI.lastDst = ipOnly(val('#tDst')); UI.lastPort = val('#tPort'); watchTest(d, NL.u.ip2n(UI.lastDst) || 0, / (OPEN|NG)$|送信不可|名前解決に失敗|名前「/); d.portTest(val('#tProto'), UI.lastPort, UI.lastDst); break;
      case 'punplug': NL.setPlug(d.ports[+b.dataset.k].link, false); break;
      case 'pplug': NL.setPlug(d.ports[+b.dataset.k].link, true); break;
      case 'padmin': NL.setAdmin(d, +b.dataset.k, !d.ports[+b.dataset.k].admin); NL.log(d, 'info', `ポート ${d.ports[+b.dataset.k].name} を${d.ports[+b.dataset.k].admin ? '有効化' : '無効化'}`); break;
      case 'ifapply':
        pd.querySelectorAll('[data-if]').forEach((el) => { d.ifs[+el.dataset.if][el.dataset.k] = el.value.trim(); });
        d.ifs.forEach((i) => d.applyIf(i));
        dropDraft(d, 'if'); paneDev();
        break;
      case 'radd': {
        const dIn = val('#rDst'), r = { dst: ipOnly(dIn), mask: val('#rMask') || (dIn.includes('/') ? '/' + dIn.split('/')[1].trim() : ''), nh: ipOnly(val('#rNh')) };
        if (ip2n(r.dst) == null || parsePrefix(r.mask) == null || ip2n(r.nh) == null) { toast('宛先・マスク・ネクストホップを正しく入力してください'); break; }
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
    if (e.target.closest('[data-case]')) { if (window.NLREV) NLREV.caseDialog(); return; }
    const h = e.target.closest('[data-hint]');
    if (h) { const gi = +h.dataset.hint; NL.cur.hint[gi] = (NL.cur.hint[gi] || 0) + 1; updGoals(true); return; }
    const fh = e.target.closest('[data-fhint]');
    if (fh) { revealFault(+fh.dataset.fhint); return; }
    const fx = e.target.closest('[data-fix]');
    if (fx) {
      const [gi, si] = fx.dataset.fix.split(':').map(Number), c = NL.cur;
      c.rev = c.rev || {}; c.rev[gi] = c.rev[gi] || {};
      if ((c.rev[gi][si] || 0) < 2) { c.rev[gi][si] = 2; c.hint[gi] = (c.hint[gi] || 0) + 1; }
      updGoals(true); return;
    }
    if (e.target.closest('[data-act=anscheck]')) {
      const A = NL.endless.ans; if (!A) return;
      A.checked = Object.assign({}, A.v); const u = $('#ansUn'); if (u) u.hidden = true;
      UI.dirty = true; updGoals(true);
      const g = $('#pane-scn .goalsd'); if (g) g.open = true;
      toast('答え合わせしました。完了条件の ✓ を確かめてください'); return;
    }
    const b = e.target.closest('[data-act=reset]');
    if (b) load(NL.cur.sc.id);
    if (e.target.closest('[data-act=nextinf]')) { NL.endless.seed = NL.endless.newSeed(); load('inf'); }
  });
  $('#pane-scn').addEventListener('input', (e) => {
    const k = e.target.dataset && e.target.dataset.ans; const A = NL.endless.ans;
    if (!k || !A) return;
    A.v[k] = e.target.value; const u = $('#ansUn'); if (u) u.hidden = false;
  });
  $('#pane-scn').addEventListener('change', (e) => {
    if (e.target.dataset && e.target.dataset.ans) { const A = NL.endless.ans; if (A) { A.v[e.target.dataset.ans] = e.target.value; const u = $('#ansUn'); if (u) u.hidden = false; } return; }
    if (e.target.id !== 'infType') return;
    NL.endless.pick = e.target.value;
    try { const r = JSON.parse(localStorage.getItem(INF_KEY) || '{}'); r.pick = e.target.value; localStorage.setItem(INF_KEY, JSON.stringify(r)); } catch (er) { /* 保存できない環境では無視 */ }
    NL.endless.seed = NL.endless.newSeed(); load('inf');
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
      li.innerHTML = wrapIPs(`<span class="lt">${(e.t / 1000).toFixed(1)}s</span><span class="ld">${esc(e.dev || '—')}</span><span class="lx">${esc(plain(e.text))}${e.frame ? ' <span class="lk">▸詳細</span>' : e.meta ? ' <span class="lk">▸判定</span>' : ''}</span>`);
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
  const portName = (p) => ({ 22: 'SSH', 53: 'DNS', 67: 'DHCP サーバ', 68: 'DHCP クライアント', 80: 'HTTP', 123: 'NTP/SNTP', 443: 'HTTPS', 502: 'Modbus/TCP', 554: 'RTSP' })[p] || (p >= 49152 ? 'ダイナミック／プライベートポート番号' : p <= 1023 ? 'ウェルノウンポート番号' : '');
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
      s += `<div class="layer sntp"><h5>SNTP の時刻計算（RFC 5905）</h5><table class="tbl mono ts"><tr><th>T1</th><td>${NL.fmtTs(L.T1)}</td></tr><tr><th>T2</th><td>${NL.fmtTs(L.T2)}</td></tr><tr><th>T3</th><td>${NL.fmtTs(L.T3)}</td></tr><tr><th>T4</th><td>${NL.fmtTs(L.T4)}</td></tr></table>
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
          if (l4.dns) {
            const n = l4.dns;
            s += `<div class="layer pay"><h5>DNS ${n.qr ? '応答' : '問い合わせ'}（RFC 1035）</h5><table class="tbl mono"><tr><th>ID</th><td>${n.id}</td></tr><tr><th>問い合わせる名前</th><td>${esc(n.q)}</td></tr><tr><th>種類</th><td>${n.qtype}（IPv4 アドレス）</td></tr>${n.qr ? `<tr><th>結果</th><td>${n.rcode === 0 ? '0（成功）' : n.rcode === 3 ? '3（NXDOMAIN：その名前はない）' : n.rcode}</td></tr>${n.a ? `<tr><th>答え</th><td>${n2ip(n.a)}</td></tr>` : ''}` : ''}</table></div>`;
          }
          if (ip.tcp && l4.dp === 443) s += '<p class="note">このシミュレータは接続の確立（SYN → SYN/ACK）までを扱い、HTTPS の中身（アプリケーション層）は扱いません。</p>';
        }
      }
    }
    p.innerHTML = wrapIPs(s);
  }

  // ---------- メインループ ----------
  let last = performance.now(), acc = 0;
  function frame(now) {
    // 画面の更新で例外が起きても、シミュレーションの時間は止めない（次のフレームを必ず予約する）
    requestAnimationFrame(frame);
    const dt = Math.min(100, now - last);
    last = now;
    if (!S.paused) NL.advance(dt * S.speed);
    acc += dt;
    const safe = (f) => { try { f(); } catch (e) { console.error('[NETWORK LAB] 画面の更新に失敗', e); } };
    if (UI.dirty || acc > 250) {
      safe(renderStatic);
      UI.dirty = false;
      if (acc > 250) { acc = 0; safe(fitCanvas); safe(updDyn); safe(updGoals); safe(updLog); safe(renderInv); }
    }
    safe(renderDynamic);
  }

  // 起動
  let first = 's1';
  try { first = new URLSearchParams(location.search).get('step') || localStorage.getItem('netlab.scn') || 's1'; } catch (e) { /* 既定値 */ }
  if (!NL.SCENARIOS.some((s) => s.id === first)) first = 's1';
  scn.value = first;
  load(first);
  requestAnimationFrame(frame);
})();
