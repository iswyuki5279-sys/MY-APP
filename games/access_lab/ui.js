/* ACCESS LAB 画面。計算は sim.js、教材は lessons.js */
(function () {
'use strict';
const S = SIM, $ = q => document.querySelector(q), esc = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const KEY = 'accesslab.v1';
let prog = {}; try { prog = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { prog = {}; }
const saveProg = () => { try { localStorage.setItem(KEY, JSON.stringify(prog)); } catch (e) { /* 保存できない環境でも続行 */ } };
let L = LESSONS.list.find(l => l.id === prog.last) || LESSONS.list[0], s, seen, tab = 'lesson', view = 'term', mode = 'wire', sel = null, selW = -1, undo = [], hints = 0, result = null, found = null, slaveMsg = '', probe = [], zoom = 1, note = ['', ''], passed = new Set();

/* ---- 配置（端子の並びは公式の図に合わせる。SIO2 は左：電源・入力、右：RS-485・リレー） ---- */
const B = {
  rt: { x: 30, y: 34, w: 170, h: 74, n: 'ルーター', t: { A: [170, 26, 'r', 'A'], B: [170, 54, 'r', 'B'] } },
  sw: { x: 270, y: 34, w: 200, h: 74, n: 'スイッチングハブ', t: { 1: [34, 74, 'd', '1'], 2: [78, 74, 'd', '2'], 3: [122, 74, 'd', '3'], 4: [166, 74, 'd', '4'] } },
  pc: { x: 560, y: 34, w: 220, h: 74, n: 'サーバーPC（BioStar X）', t: { LAN: [0, 44, 'l', 'LAN'] } },
  psuT: { x: 30, y: 190, w: 140, h: 104, n: '端末用電源', t: { '+': [140, 36, 'r', '＋'], '-': [140, 72, 'r', '−'] } },
  bs3: { x: 270, y: 180, w: 230, h: 250, n: 'BioStation 3', t: { LAN: [115, 0, 'u', 'LAN'], 'P+': [0, 46, 'l', 'P＋'], 'P-': [0, 82, 'l', 'P−'], IN0: [0, 128, 'l', 'IN0'], IN1: [0, 160, 'l', 'IN1'], IN2: [0, 192, 'l', 'IN2'], IG: [0, 224, 'l', 'GND'], TRXP: [230, 56, 'r', 'TRXP'], TRXN: [230, 92, 'r', 'TRXN'], SG: [230, 128, 'r', 'GND'] } },
  fire: { x: 30, y: 330, w: 140, h: 100, n: '火報の接点', t: { 1: [140, 36, 'r', '1'], 2: [140, 72, 'r', '2'] } },
  sio2: { x: 650, y: 200, w: 200, h: 250, n: 'Secure I/O 2', t: { '+': [0, 56, 'l', '＋'], '-': [0, 86, 'l', '−'], IN0: [0, 132, 'l', 'IN0'], IG: [0, 164, 'l', 'GND'], IN1: [0, 196, 'l', 'IN1'], 'D+': [200, 48, 'r', 'D＋'], 'D-': [200, 78, 'r', 'D−'], SG: [200, 108, 'r', 'GND'], NC: [200, 146, 'r', 'NC'], COM: [200, 178, 'r', 'COM'], NO: [200, 210, 'r', 'NO'] } },
  psuS: { x: 270, y: 545, w: 140, h: 104, n: 'SIO2用電源', t: { '+': [140, 36, 'r', '＋'], '-': [140, 72, 'r', '−'] } },
  btn: { x: 480, y: 545, w: 120, h: 104, n: '退室ボタン', t: { 1: [34, 0, 'u', '1'], 2: [86, 0, 'u', '2'] } },
  sen: { x: 660, y: 545, w: 130, h: 104, n: 'ドアセンサー', t: { 1: [40, 0, 'u', '1'], 2: [92, 0, 'u', '2'] } },
  psuL: { x: 1030, y: 530, w: 150, h: 110, n: '錠用電源', t: { '+': [0, 38, 'l', '＋'], '-': [0, 76, 'l', '−'] } },
  dio: { x: 1010, y: 380, w: 180, h: 80, n: 'ダイオード', t: { K: [0, 40, 'l', 'K（帯）'], A: [0, 66, 'l', 'A'] } },
  lock: { x: 1010, y: 180, w: 190, h: 160, n: '電気錠', t: { 'L+': [0, 48, 'l', 'L＋'], 'L-': [0, 88, 'l', 'L−'] } }
};
const DIR = { l: [-1, 0], r: [1, 0], u: [0, -1], d: [0, 1] };
const pos = t => { const [c, k] = t.split('.'), b = B[c], p = b.t[k]; return { x: b.x + p[0], y: b.y + p[1], d: DIR[p[2]] }; };
const tname = t => { const [c, k] = t.split('.'); return B[c].n + ' ' + B[c].t[k][3]; };
function color(w) {
  const j = w.join(); if (S.LAN.has(w[0])) return '#2f7d4f'; if (/TRXP|D\+/.test(j)) return '#1f63c4'; if (/TRXN|D-/.test(j)) return '#c99700'; if (/dio/.test(j)) return '#8b949d';
  if (/btn|sen|fire/.test(j)) return /IG/.test(j) ? '#69747f' : '#7a4fb5'; if (/\.NC|\.NO/.test(j)) return '#d9731a'; if (/psu.\.\+/.test(j)) return '#c0302b'; return '#30363c';
}
function path(a, b, i) {
  const o = { TRXP: 0, TRXN: 1, SG: 2 }, m = [a, b].find(t => /^bs3\.(TRX|SG)/.test(t)), z = [a, b].find(t => /^sio2\.(D|SG)/.test(t));
  if (m && z) { const j = o[m.split('.')[1]], u = pos(m), v = pos(z), x1 = 552 + j * 11, x2 = 900 - j * 11, y = 164 + j * 10; return `M${u.x} ${u.y}H${x1}V${y}H${x2}V${v.y}H${v.x}`; }
  const p = pos(a), q = pos(b), n = Math.hypot(q.x - p.x, q.y - p.y), k = Math.min(130, 28 + n * .32) + (i % 5) * 6;
  return `M${p.x} ${p.y}C${p.x + p.d[0] * k} ${p.y + p.d[1] * k} ${q.x + q.d[0] * k} ${q.y + q.d[1] * k} ${q.x} ${q.y}`;
}
const tog = (x, y, w, txt, act, on, cls) => `<g class="tog ${on ? 'on' : ''} ${cls || ''}" data-a="${act}" tabindex="0" role="button" transform="translate(${x} ${y})"><rect width="${w}" height="24" rx="5"/><text x="${w / 2}" y="16.5">${txt}</text></g>`;
const lamp = (x, y, on, c) => `<circle cx="${x}" cy="${y}" r="5" fill="${on ? c : '#c6ccd2'}"/>`;
function inside(c) {
  const b = B[c], tx = (x, y, t, k) => `<text x="${x}" y="${y}" class="${k || 'sm'}">${t}</text>`, b3 = s.bs3;
  if (c.startsWith('psu')) { const p = s.psu[c], o = c === 'psuL' ? 42 : 12; return tog(o, 34, 62, p.on ? 'ON' : 'OFF', 'psu:' + c, p.on) + tx(o, 78, 'DC ' + p.v + ' V') + tx(o, 95, p.trip ? '<tspan fill="#c0302b">保護停止</tspan>' : S.psuLive(s, c) ? (s.el.I[c] || 0).toFixed(2) + ' A' : '出力なし'); }
  if (c === 'rt') return tx(12, 40, 'A ' + s.rt.a) + tx(12, 57, 'B ' + s.rt.b);
  if (c === 'sw') return lamp(184, 18, S.netPower(s), '#1a9c56') + tx(12, 42, S.netPower(s) ? '動作中' : '停電');
  if (c === 'pc') return tx(44, 48, 'IP ' + esc(s.pc.ip)) + lamp(204, 18, S.netPower(s), '#1a9c56') + tx(44, 65, s.srv.conn ? '端末と接続中' : '端末と未接続');
  if (c === 'bs3') {
    const on = b3.on, d = S.devIp(s), lcd = !on ? '' : b3.boot > 0 ? '起動中…' : s.t - b3.lcdT < 3 ? b3.lcd : '待機中';
    return `<rect x="62" y="44" width="104" height="112" rx="6" fill="${on ? '#14324c' : '#3a424a'}"/><text x="114" y="96" text-anchor="middle" style="fill:#fff;font-size:15px">${lcd}</text><text x="114" y="136" text-anchor="middle" style="fill:#a9cbe6;font-size:10.5px">${d ? esc(d.ip) : ''}</text>` + tog(70, 176, 92, s.term.bs3 ? '終端 あり' : '終端 なし', 'term:bs3', s.term.bs3) + tx(70, 218, Object.keys(b3.alarms).length || b3.fireAlarm ? '<tspan fill="#c0302b" font-weight="700">警報あり</tspan>' : '警報なし');
  }
  if (c === 'sio2') { const r = S.rs485(s).ok, on = s.sio2.on; return lamp(82, 56, on, '#1a9c56') + tx(92, 60, 'PWR') + lamp(82, 78, r, '#1a9c56') + tx(92, 82, 'RS-485') + lamp(82, 100, on && s.sio2.relay, '#d23a2e') + tx(92, 104, 'RELAY') + relayArt(on && s.sio2.relay) + tog(50, 214, 84, s.term.sio2 ? '終端 あり' : '終端 なし', 'term:sio2', s.term.sio2) + tog(62, 122, 56, 'INIT', 'init', false); }
  if (c === 'fire') { const cl = s.fire.on === (s.fire.type === 'a'); return tx(12, 44, s.fire.type + ' 接点') + tx(12, 64, cl ? '閉' : '開') + tx(12, 84, s.fire.on ? '<tspan fill="#c0302b" font-weight="700">火災発報中</tspan>' : '平常'); }
  if (c === 'btn') return `<circle cx="60" cy="58" r="17" fill="${s.btn.press ? '#1a9c56' : '#dfe5ea'}" stroke="#69747f"/>` + tx(12, 95, s.btn.press ? '押している：閉' : '離している：開');
  if (c === 'sen') return tx(12, 60, '扉 ' + (s.door.open ? '開' : '閉')) + tx(12, 82, '接点 ' + (s.door.open ? '開' : '閉'));
  if (c === 'dio') return `<g transform="translate(100 38)" stroke="#30363c" stroke-width="1.5"><path d="M0 0H60" /><rect x="12" y="-8" width="36" height="16" fill="#30363c"/><rect x="16" y="-8" width="5" height="16" fill="#fff" stroke="none"/></g>` + tx(100, 68, s.el.dio ? '<tspan fill="#c0302b">短絡中</tspan>' : '帯 K は＋側へ');
  if (c === 'lock') {
    const k = s.lock.kind, v = s.el.vl, bo = s.lock.bolt;
    return (k === 'AU' ? tx(52, 46, '機能切替スイッチ（前面）') + tog(52, 54, 128, s.lock.sw === 'AUT' ? '通電時解錠 AUT' : '通電時施錠 AUR', 'locksw', true) + tx(52, 94, s.lock.sw === 'AUT' ? '停電 → 施錠' : '停電 → 解錠') : tx(52, 46, '電磁ロック（切替なし）') + tx(52, 66, '停電 → 解錠'))
      + tx(52, 116, 'コイル ' + v.toFixed(1) + ' V') + `<text x="52" y="142" style="font-weight:700;font-size:15px;fill:${bo ? '#0b5cad' : '#1a7f4b'}">${bo ? '■ 施錠' : '□ 解錠'}</text>` + (s.lock.manual ? tx(112, 142, 'サムターン') : '');
  }
  return '';
}
function relayArt(on) { return `<g stroke="#30363c" stroke-width="1.8" fill="none"><path d="M144 178H128L${on ? '118 208' : '118 148'}"/><path d="M144 146H116M144 210H116"/></g>`; }
function drawTerm() {
  let h = `<rect class="zone" x="14" y="136" width="506" height="316" rx="10"/><text class="zl" x="26" y="154">室外側・端末まわり</text><rect class="zone" x="250" y="478" width="560" height="196" rx="10"/><rect class="zone" x="630" y="136" width="576" height="330" rx="10"/><text class="zl" x="642" y="154">室内側（安全な側）</text>`;
  for (const c in B) { const b = B[c]; h += `<g class="dev" transform="translate(${b.x} ${b.y})"><rect class="body" width="${b.w}" height="${b.h}" rx="8"/><text class="nm" x="12" y="22">${b.n}</text>${inside(c)}</g>`; }
  s.wires.forEach((w, i) => { const d = path(w[0], w[1], i); h += `<path class="wh" data-w="${i}" d="${d}"/><path class="w ${selW === i ? 'sel' : ''}" pointer-events="none" stroke="${color(w)}" d="${d}"/>`; });
  for (const c in B) for (const k in B[c].t) {
    const t = c + '.' + k, p = pos(t), q = B[c].t[k], cl = sel === t ? 'sel' : probe[0] === t ? 'p' : probe[1] === t ? 'q' : '', ub = q[2] === 'u' && c !== 'bs3', lx = q[2] === 'l' || ub ? 13 : q[2] === 'r' ? -13 : 0, ly = ub ? -5 : q[2] === 'u' ? 21 : q[2] === 'd' ? -11 : 4;
    h += `<g class="t ${cl}" data-t="${t}" tabindex="0" role="button" aria-label="${tname(t)}" transform="translate(${p.x} ${p.y})"><circle class="h" r="15"/><circle class="v" r="7"/><text x="${lx}" y="${ly}" text-anchor="${q[2] === 'l' ? 'start' : q[2] === 'r' ? 'end' : 'middle'}" style="font-size:11.5px" ${c === 'bs3' && k === 'LAN' ? 'dx="26" dy="1"' : ''}>${q[3]}</text></g>`;
  }
  return h;
}
const kindOf = (k, ws) => { const c = S.cable(s, k); return S.LAN.has(ws[0][0]) ? 'UTP CAT5e' : k === 'bs3|sio2' ? `AWG${c.awg} ツイスト ${ws.length} 芯・${c.len} m` : `AWG${c.awg}・${ws.length} 芯・${c.len} m`; };
function groups() { const g = {}; s.wires.forEach(w => { const k = S.pairKey(w[0], w[1]); (g[k] = g[k] || []).push(w); }); return g; }
function drawSingle() {
  const P = { rt: [100, 80], sw: [420, 80], pc: [800, 80], psuT: [100, 260], bs3: [420, 260], fire: [100, 420], sio2: [780, 330], psuS: [400, 480], btn: [650, 600], sen: [900, 600], lock: [1090, 230], dio: [1090, 80], psuL: [1090, 480] }, g = groups(); let h = '', lb = '';
  for (const k in g) { const [a, b] = k.split('|'); if (a === b) continue; const p = P[a], q = P[b], t = kindOf(k, g[k]), w = t.length * 9.2 + 18, m = /^(btn|sen)$/.test(a) || /^(btn|sen)$/.test(b) ? .42 : .5, x = p[0] + (q[0] - p[0]) * m, y = p[1] + (q[1] - p[1]) * m; h += `<path d="M${p}L${q}" stroke="${S.LAN.has(g[k][0][0]) ? '#2f7d4f' : '#30363c'}" stroke-width="2.5"/>`; lb += `<g class="lb" transform="translate(${x} ${y})"><rect x="${-w / 2}" y="-11" width="${w}" height="22" rx="4"/><text y="4.5">${t}</text></g>`; }
  for (const c in P) { const n = B[c].n, w = Math.max(110, n.length * 13.5 + 20); h += `<g class="dev" transform="translate(${P[c][0] - w / 2} ${P[c][1] - 24})"><rect class="body" width="${w}" height="48" rx="6"/><text class="nm" x="${w / 2}" y="21" text-anchor="middle">${n}</text><text class="sm" x="${w / 2}" y="38" text-anchor="middle">${{ psuT: 'DC' + s.psu.psuT.v + 'V', psuS: 'DC' + s.psu.psuS.v + 'V', psuL: 'DC' + s.psu.psuL.v + 'V', lock: s.lock.kind === 'EML' ? '電磁ロック' : s.lock.sw, bs3: '認証端末・室外', sio2: '室内側', fire: s.fire.type + ' 接点' }[c] || ''}</text></g>`; }
  return h + lb + '<text class="zl" x="24" y="668">ケーブル 1 本を 1 本の線で表示。端子結線から自動で作られます（線種・芯数・長さは「機器設定 → ケーブル」）。ダイオードは錠のそばに付ける部品です。</text>';
}
function door() {
  const o = s.door.open, k = s.lock.bolt;
  return `<svg width="74" height="84" viewBox="0 0 74 84" aria-hidden="true"><rect x="3" y="3" width="60" height="78" fill="#dfe5ea" stroke="#69747f" stroke-width="3"/>${o ? '<path d="M5 5L36 14V88L5 80Z" fill="#b98a55" stroke="#6b4a22" stroke-width="1.5"/>' : '<rect x="6" y="6" width="54" height="74" fill="#c99a63" stroke="#6b4a22"/><circle cx="51" cy="44" r="3.4" fill="#444"/>'}<rect x="${k ? 54 : 48}" y="52" width="13" height="7" fill="${k ? '#0b5cad' : '#9aa5b0'}" ${o ? 'opacity="0"' : ''}/></svg>`;
}
function ops() {
  const al = Object.keys(s.bs3.alarms).map(k => ({ forced: '強制開放', held: '長時間開放' }[k])).concat(s.bs3.fireAlarm ? '火災' : []);
  return door() + `<div class="st"><b style="color:${s.door.open ? '#8a5a00' : S.locked(s) ? '#0b5cad' : '#1a7f4b'}">${s.door.open ? '開扉中' : S.locked(s) ? '施錠' : '解錠'}</b><span style="color:${al.length ? '#c0302b' : '#5a6877'}">${al.length ? '警報 ' + al.join('・') : '警報なし'}</span></div>
  <div class="grp"><button data-a="auth:1">社員カード</button><button data-a="auth:2">来客カード（権限なし）</button></div>
  <div class="grp"><button data-a="exit">退室ボタン</button><button data-a="door">${s.door.open ? '扉を閉める' : '扉を開ける'}</button><button data-a="thumb">サムターン</button><button data-a="force">こじ開ける</button></div>
  <div class="grp"><button data-a="mains" class="${s.mains ? '' : 'on'}">${s.mains ? '停電させる' : '停電中 → 復電'}</button><button data-a="fire" class="${s.fire.on ? 'on' : ''}">${s.fire.on ? '火災を止める' : '火災を起こす'}</button></div>`;
}
/* ---- 右の欄 ---- */
const inp = (k, v, ty) => `<input type="${ty || 'text'}" data-f="${k}" value="${esc(v)}" ${ty === 'number' ? 'min="0"' : 'inputmode="decimal"'}>`;
const pick = (k, v, o) => `<select data-f="${k}">${o.map(([a, t]) => `<option value="${a}" ${String(v) === String(a) ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
const cb = (k, v, t) => `<label><input type="checkbox" data-f="${k}" ${v ? 'checked' : ''}> ${t}</label>`;
const row = (l, ...c) => `<div class="row"><label>${l}</label>${c.join('')}</div>`;
const P = {
  lesson() {
    const st = L.steps.map((p, i) => passed.has(i)), now = st.indexOf(false), all = now < 0, i = LESSONS.list.indexOf(L), nx = LESSONS.list[i + 1];
    return `<h2>${L.t}</h2><p>${L.intro}</p><ol class="steps">${L.steps.map((p, i) => `<li class="${st[i] ? 'ok' : i === now ? 'now' : ''}">${p[0]}${p[1] ? `<small>${p[1]}</small>` : ''}</li>`).join('')}</ol>` +
      (L.trouble ? `<div class="row"><button data-a="accept" class="pri">受入試験をする</button><button data-a="hint" ${hints >= L.hints.length ? 'disabled' : ''}>ヒント（${hints}/${L.hints.length}）</button></div>${L.hints.slice(0, hints).map(h => `<p class="box">${h}</p>`).join('')}${resHtml()}` : '') +
      (all ? `<div class="box ok"><b>できました</b><p>${L.end}</p>${nx ? '<button data-a="next" class="pri">次へ：' + nx.t + '</button>' : ''}</div>` : '') +
      `<p class="note">図の端子を 2 つ順にタップすると、線が引けます。線をタップすると外せます。</p>`;
  },
  bsx() {
    const c = S.connState(s), d = s.srv.door, x = s.srv, con = x.conn, dis = con ? '' : 'disabled', port = [['none', 'None'], ...(x.sio2 ? [['sio2.IN0', 'SIO2 - IN0'], ['sio2.IN1', 'SIO2 - IN1']] : []), ['bs3.IN0', 'BioStation 3 - IN0'], ['bs3.IN1', 'BioStation 3 - IN1'], ['bs3.IN2', 'BioStation 3 - IN2']];
    if (!S.netPower(s)) return '<h2>BioStar X</h2><p class="box ng">サーバー PC が停電しています。</p>';
    let h = `<h2>BioStar X</h2><p class="box ${con ? 'ok' : 'ng'}"><b>${con ? '端末と接続中' : x.waiting ? 'Waiting Device に端末がいます' : '端末と未接続'}</b>${con ? '' : '<br>' + esc(c.why)}</p><h3>Device（端末）</h3>`;
    if (x.waiting) h += `<div class="row">Waiting Device：BioStation 3 <button data-a="wait" class="pri">Add Waiting Device</button></div>`;
    if (!x.reg) h += `<div class="row"><button data-a="search">Search Device</button></div>${found ? found.ok ? `<div class="box">BioStation 3　${esc(found.dev.ip)}:${found.port}（${found.dev.how}） <button data-a="add">Add</button></div>` : `<p class="box ng">見つかりません。${esc(found.why)}</p>` : ''}${row('Advanced Search', '<input type="text" id="aip" placeholder="IP アドレス" inputmode="decimal">', '<input type="number" id="apt" value="51211">', '<button data-a="adv">Search → Add</button>')}`;
    else h += `<div class="row">BioStation 3　${esc(x.reg.ip)}:${x.reg.port}${x.reg.d2s ? '（Device→Server）' : ''} <button data-a="unreg" class="bad">削除</button></div><div class="row">${x.sio2 ? '└ 子機：Secure I/O 2（RS-485）' + (S.slaveOk(s) ? '' : ' <span style="color:#c0302b">通信なし</span>') : `<button data-a="slave" ${dis}>Search Slave Device</button>`}</div>${slaveMsg ? `<p class="box">${slaveMsg}</p>` : ''}`;
    if (!x.reg) return h + '<p class="note">端末を登録すると、ドアの設定に進めます。</p>';
    h += '<h3>Door（ドア）</h3>'; if (!d.made) h += '<button data-a="mkdoor">ADD DOOR</button>';
    else h += row('Door Relay', pick('srv.door.relay', d.relay, [['none', '選択してください'], ['bs3', 'BioStation 3 - Relay 0'], ...(x.sio2 ? [['sio2', 'SIO2 - Relay 0']] : [])])) + row('Exit Button', pick('srv.door.exitDev', d.exitDev, port), pick('srv.door.exitSw', d.exitSw, [['NO', 'N/O'], ['NC', 'N/C']])) + row('', cb('srv.door.exitLogOnly', d.exitLogOnly, 'Does not activate relay（ログのみ）')) + row('Door Sensor', pick('srv.door.senDev', d.senDev, port), pick('srv.door.senSw', d.senSw, [['NO', 'N/O'], ['NC', 'N/C']])) + row('Open Time', inp('srv.door.openTime', d.openTime, 'number'), '秒') + row('', cb('srv.door.lockOnClose', d.lockOnClose, 'Lock when door is closed')) + (d.senDev === 'none' ? '<p class="note">Door Sensor が None の間は、警報を設定できません。</p>' : row('Held Open', cb('srv.door.heldAlarm', d.heldAlarm, '警報'), inp('srv.door.heldTime', d.heldTime, 'number'), '秒') + row('Forced Open', cb('srv.door.forcedAlarm', d.forcedAlarm, '警報'))) + row('Fire Alarm', cb('srv.door.fire.on', d.fire.on, '使う')) + (d.fire.on ? row('　入力', pick('srv.door.fire.dev', d.fire.dev, port.slice(1)), pick('srv.door.fire.sw', d.fire.sw, [['NO', 'N/O'], ['NC', 'N/C']])) + row('　動作', pick('srv.door.fire.act', d.fire.act, [['unlock', '解錠する'], ['lock', '施錠する']])) : '');
    h += `<h3>User（ユーザー）</h3>${x.users.map((u, i) => `<div class="row">${esc(u.name)} ${cb('srv.users.' + i + '.access', u.access, 'この扉の権限')}</div>`).join('')}<p class="box ${x.dirty ? 'ng' : ''}">${x.dirty ? '<b>変更が端末に届いていません</b>' : '端末と同じ設定です'} <button data-a="sync" class="${x.dirty ? 'pri' : ''}" ${dis}>Apply（端末へ送る）</button></p>`;
    const op = s.bs3.op; h += `<h3>Monitoring（遠隔操作）</h3><p>状態：${{ none: '通常', unlock: 'Unlock 中（誰でも通れる）', lock: 'Lock 中（誰も通れない）' }[op]}</p><div class="row"><button data-a="op:unlock" ${dis}>Unlock</button><button data-a="op:none" ${dis}>Normalize</button><button data-a="op:lock" ${dis}>Lock</button><button data-a="clear" ${dis}>Clear Alarm</button></div>`;
    return h + '<p class="note">項目名は BioStar X のマニュアルに合わせ、画面の配置は簡略化しています。</p>';
  },
  dev() {
    const n = s.bs3.net, d = S.devIp(s), r = S.reach(s), g = groups();
    return `<h2>機器設定</h2><p class="box ${r.ok ? 'ok' : 'ng'}"><b>${r.ok ? 'サーバーと端末は互いに届きます' : 'サーバーと端末は通信できません'}</b>${r.ok ? '' : '<br>' + esc(r.why)}</p>
    <h3>認証端末 BioStation 3（本体メニュー）</h3>${s.bs3.on ? '' : '<p class="note">電源が入っていないため、操作できません。</p>'}<fieldset ${s.bs3.on ? '' : 'disabled'} style="border:0;padding:0;margin:0">${row('IP の決め方', pick('bs3.net.dhcp', n.dhcp, [['true', 'DHCP（自動）'], ['false', '固定']]))}${n.dhcp ? `<p class="note">今の IP：${d ? esc(d.ip) + '（' + d.how + '）' : 'なし'}</p>` : row('IP Address', inp('bs3.net.ip', n.ip)) + row('Subnet Mask', inp('bs3.net.mask', n.mask)) + row('Gateway', inp('bs3.net.gw', n.gw))}${row('Device Port', inp('bs3.net.port', n.port, 'number'))}${row('接続の向き', pick('bs3.net.d2s', n.d2s, [['false', 'Server→Device（標準）'], ['true', 'Device→Server']]))}${n.d2s ? row('Server Address', inp('bs3.net.srvIp', n.srvIp)) + row('Server Port', inp('bs3.net.srvPort', n.srvPort, 'number')) : ''}${row('RS-485', pick('bs3.rs', s.bs3.rs, [['default', 'Default'], ['master', 'Master'], ['slave', 'Slave']]))}</fieldset>
    <h3>サーバー PC</h3>${row('IP Address', inp('pc.ip', s.pc.ip))}${row('Subnet Mask', inp('pc.mask', s.pc.mask))}${row('Gateway', inp('pc.gw', s.pc.gw))}${row('Server Port', inp('pc.port', s.pc.port, 'number'))}${row('ファイアウォール', cb('pc.fw', s.pc.fw, '受信 TCP ' + s.pc.port + ' を許可'))}
    <h3>ルーター</h3><p class="note">A：${s.rt.a}／24　B：${s.rt.b}／24</p>${row('DHCP', cb('rt.dhcp', s.rt.dhcp, '各ネットワークに IP を配る'))}
    <h3>電気錠</h3>${row('種類', pick('lock.kind', s.lock.kind, [['AU', '電気錠（機能切替型）'], ['EML', '電磁ロック']]))}${s.lock.kind === 'AU' ? row('前面スイッチ', pick('lock.sw', s.lock.sw, [['AUT', '通電時解錠（停電で施錠）'], ['AUR', '通電時施錠（停電で解錠）']])) + row('建付け', pick('door.jam', s.door.jam, [['false', '正常'], ['true', 'ずれて受けに入らない']])) : ''}
    <h3>火報の接点</h3>${row('種類', pick('fire.type', s.fire.type, [['a', 'a 接点（火災で閉）'], ['b', 'b 接点（火災で開）']]))}
    <h3>電源</h3>${['psuT', 'psuS', 'psuL'].map(k => row(B[k].n, pick('psu.' + k + '.v', s.psu[k].v, [[12, 'DC 12 V'], [24, 'DC 24 V']]), pick('psu.' + k + '.ups', s.psu[k].ups, [['none', 'UPS なし'], ['ok', 'UPS あり'], ['empty', 'UPS 電池切れ']]))).join('')}${row('ネット機器・PC', cb('netUps', s.netUps, 'UPS あり'))}
    <h3>ケーブル</h3><table><tr><th>区間</th><th>太さ</th><th>長さ m</th></tr>${Object.keys(g).filter(k => !S.LAN.has(g[k][0][0]) && k.split('|')[0] !== k.split('|')[1]).map(k => { const c = S.cable(s, k); return `<tr><td>${k.split('|').map(x => B[x].n).join(' — ')}<br><span class="note">${g[k].length} 芯</span></td><td>${pick('cable:' + k + ':awg', c.awg, [14, 16, 18, 20, 22, 24].map(a => [a, 'AWG' + a]))}</td><td>${inp('cable:' + k + ':len', c.len, 'number')}</td></tr>`; }).join('') || '<tr><td colspan="3">配線するとここに出ます</td></tr>'}</table>`;
  },
  why() { return `<h2>なぜ、いまこの状態？</h2><p class="note">計算結果を、錠から原因へ向かってたどっています。</p><ul class="chain">${S.why(s).map(x => `<li><b>${esc(x[0])}</b><span>${esc(x[1])}</span></li>`).join('')}</ul><h3>端末から見えていること</h3>${seenHtml()}`; },
  chk() { return `<h2>点検</h2><h3>受入試験</h3><p>今の結線と設定のまま、認証・開閉・退室を実際に動かして判定します。</p><button data-a="accept" class="pri">受入試験をする</button>${resHtml()}<h3>施工点検</h3><ul class="chk">${S.inspect(s).map(x => `<li><span class="lv ${x.lv}">${{ ok: '良', warn: '注意', ng: '不良' }[x.lv]}</span><span>${x.t}<small>${esc(x.d)}</small></span></li>`).join('')}</ul>`; },
  log() { const T = a => `<table class="log">${a.slice(-60).reverse().map(e => `<tr><td>${clock(e.t)}</td><td class="${e.k}">${esc(e.m)}</td></tr>`).join('') || '<tr><td>まだありません</td></tr>'}</table>`; return `<h2>記録</h2><h3>現場で起きたこと</h3>${T(s.ev)}<h3>BioStar X に届いた記録</h3><p class="note">サーバーと切れている間は端末がため、つながると送ります。${s.bs3.q.length ? '<b>未送信 ' + s.bs3.q.length + ' 件</b>' : ''}</p>${T(s.srv.log)}`; },
  dic() { const g = {}; LESSONS.glossary.forEach(x => { (g[x[0]] = g[x[0]] || []).push(x); }); return '<h2>辞典</h2>' + Object.keys(g).map(k => `<h3>${k}</h3>${g[k].map(x => `<p><b>${x[1]}</b><br>${x[2]}</p>`).join('')}`).join('') + `<h3>この教材の簡略化</h3><p class="note">・錠の動作電圧は「21.6 V 以上」、電源の容量は 3 A と仮定しています。<br>・RS-485 が切れたとき SIO2 のリレーが休止位置に戻ること、火災警報が Clear Alarm まで続くこと、端末の電源だけが切れたときの錠の動きは、回路や資料からの推論で、実機では未確認です。<br>・終端抵抗がなくても通信できるものとして扱い、点検で「注意」を出します。<br>・BioStation 3 の内蔵リレー、PoE、顔認証の精度、暗号化通信は扱いません。<br>・法令や消防への適合は判定しません。施工の際は、必ず採用機種の最新の説明書を確認してください。</p>`; }
};
const clock = t => { const m = Math.floor(t / 60), x = Math.floor(t % 60); return m + ':' + String(x).padStart(2, '0'); };
function seenHtml() { const b = s.bs3, d = b.door; if (!b.on || b.boot > 0) return '<p>端末が動いていないので、何も見えていません。</p>'; const st = (dev, v, sw, a, z) => dev === 'none' ? '設定なし' : v === null ? '不明（SIO2 と通信できない）' : v.toFixed(1) + ' V → 接点' + (v <= 1 ? '閉' : '開') + ' → 設定 ' + sw.replace('N', 'N/') + ' なので「' + ((v <= 1) === (sw === 'NO') ? a : z) + '」'; return `<table><tr><th>扉（Door Sensor）</th><td>${st(d.senDev, b.inp.sen, d.senSw, '開', '閉')}<br><span class="note">実際の扉：${s.door.open ? '開' : '閉'}</span></td></tr><tr><th>退室ボタン</th><td>${st(d.exitDev, b.inp.exit, d.exitSw, '押された', '押されていない')}</td></tr><tr><th>錠が掛かったか</th><td>見えていない（この構成には入力がない）</td></tr></table>`; }
function resHtml() { if (!result) return ''; const n = result.filter(x => !x.ok).length; return `<div class="box ${n ? 'ng' : 'ok'}"><b>${n ? '不合格 ' + n + ' 項目' : '全項目合格'}</b></div><ul class="chk">${result.map(x => `<li><span class="lv ${x.ok ? 'ok' : 'ng'}">${x.ok ? '合格' : '不合格'}</span><span>${x.t}</span></li>`).join('')}</ul>`; }

/* ---- 描画 ---- */
const cache = {}; const put = (id, h) => { if (cache[id] !== h) { cache[id] = h; const el = $(id), f = document.activeElement, k = f && el.contains(f) ? ['data-a', 'data-t', 'data-f'].map(a => f.getAttribute(a) && `[${a}="${f.getAttribute(a)}"]`).find(Boolean) : null; el.innerHTML = h; if (k) { const n = [...el.querySelectorAll(k)][0]; if (n) n.focus({ preventScroll: true }); } } };
function draw(force) {
  put('#stage', view === 'term' ? drawTerm() : drawSingle()); put('#ops', ops());
  const f = document.activeElement; if (force || !(f && $('#pane').contains(f) && /INPUT|SELECT/.test(f.tagName) && f.type !== 'checkbox')) put('#pane', P[tab]());
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === tab));
  document.querySelectorAll('#view button').forEach(b => b.classList.toggle('on', b.dataset.v === view)); document.querySelectorAll('#mode button').forEach(b => b.classList.toggle('on', b.dataset.md === mode));
  $('#undo').disabled = !undo.length;
  let m = view === 'single' ? ['単線結線図：ケーブル単位の図です。配線の変更は「端子結線」で行います。', ''] : note; if (view === 'single') { /* 表示だけ */ } else if (mode === 'test') m = probe.length < 2 ? [(probe.length ? '次に黒のテスト棒を当てる端子' : '赤のテスト棒を当てる端子') + 'をタップ', ''] : [tname(probe[0]) + ' と ' + tname(probe[1]) + ' の間：' + S.volt(s, probe[0], probe[1]).toFixed(2) + ' V', '']; else if (selW >= 0 && s.wires[selW]) m = null;
  const h = m ? esc(m[0]) : esc(tname(s.wires[selW][0]) + ' — ' + tname(s.wires[selW][1])) + ' <button data-a="cut" class="bad">この線を外す</button>'; put('#msg', h); $('#msg').className = m && m[1] || '';
}
const say = (t, k) => { note = [t, k || '']; };
function snap() { undo.push(JSON.stringify(s)); if (undo.length > 40) undo.shift(); result = null; }
function load(l) { L = l; s = l.start(); seen = {}; passed = new Set(); sel = null; selW = -1; undo = []; hints = 0; result = null; found = null; slaveMsg = ''; probe = []; tab = 'lesson'; prog.last = l.id; saveProg(); say(l.trouble ? 'まず操作して、症状を確かめましょう。' : 'つなぐ端子を 2 つ、順にタップしてください。'); S.run(s, .2); check(); fill(); draw(true); $('#pane').scrollTop = 0; }
function fill() { const g = {}; LESSONS.list.forEach(l => { (g[l.g] = g[l.g] || []).push(l); }); $('#lesson').innerHTML = Object.keys(g).map(k => `<optgroup label="${k}">${g[k].map(l => `<option value="${l.id}" ${l === L ? 'selected' : ''}>${(prog.done || {})[l.id] ? '✓ ' : ''}${l.t}</option>`).join('')}</optgroup>`).join(''); }
/* 受入試験を含む手順は重いので、ボタンを押したときだけ判定する */
function check() {
  if (L.watch) L.watch(s, seen);
  L.steps.forEach((p, i) => { const heavy = L.trouble || /受入試験/.test(p[0]); if (heavy) { if (result && result.every(x => x.ok)) passed.add(i); else passed.delete(i); } else if (p[2](s, seen)) passed.add(i); else passed.delete(i); });
  if (passed.size === L.steps.length && !(prog.done || {})[L.id]) { prog.done = prog.done || {}; prog.done[L.id] = 1; saveProg(); fill(); }
}
function act(a) {
  const [k, v] = a.split(':'); const quiet = { accept: 1, hint: 1, next: 1, search: 1 }; if (!quiet[k]) snap();
  switch (k) {
    case 'psu': s.psu[v].on = !s.psu[v].on; s.psu[v].trip = false; break;
    case 'term': s.term[v] = !s.term[v]; break;
    case 'init': if (!s.sio2.on) say('SIO2 の電源が入っていないので、初期化できない', 'ng'); else { s.sio2.owner = null; S.ev(s, 'SIO2 の INIT を長押しして初期化した'); say('SIO2 を初期化しました。BioStar X で登録し直します。'); if (s.srv.sio2) { s.srv.sio2 = false; s.bs3.slave = false; } } break;
    case 'locksw': s.lock.sw = s.lock.sw === 'AUT' ? 'AUR' : 'AUT'; break;
    case 'auth': S.auth(s, +v); break;
    case 'exit': s.btn.press = true; setTimeout(() => { s.btn.press = false; }, 700); break;
    case 'door': { if (s.door.open) S.closeDoor(s); else { const e = S.openDoor(s, false); if (e) say(e, 'ng'); else say('扉を開けました。'); } break; }
    case 'thumb': { const e = S.thumb(s); if (e) say(e, 'ng'); else say(s.lock.manual ? 'サムターンで解錠側に回しました。' : 'サムターンを戻しました。'); break; }
    case 'force': S.openDoor(s, true); break;
    case 'mains': s.mains = !s.mains; break;
    case 'fire': s.fire.on = !s.fire.on; break;
    case 'cut': S.disconnect(s, selW); selW = -1; say('線を外しました。'); break;
    case 'accept': result = S.accept(s); break;
    case 'hint': hints++; break;
    case 'next': load(LESSONS.list[LESSONS.list.indexOf(L) + 1]); return;
    case 'search': found = S.searchDevice(s); break;
    case 'add': { const e = S.register(s, found.dev.ip, found.port); if (e) say(e, 'ng'); found = null; break; }
    case 'adv': { const e = S.register(s, $('#aip').value.trim(), +$('#apt').value); say(e || '端末を登録しました。', e ? 'ng' : ''); break; }
    case 'wait': { const e = S.addWaiting(s); if (e) say(e, 'ng'); break; }
    case 'unreg': S.unregister(s); slaveMsg = ''; break;
    case 'slave': { const e = S.searchSlave(s); slaveMsg = e ? '見つかりません。' + esc(e) : 'Secure I/O 2 <button data-a="addslave">Add</button>'; break; }
    case 'addslave': S.addSlave(s); slaveMsg = ''; break;
    case 'mkdoor': s.srv.door.made = true; s.srv.dirty = true; break;
    case 'sync': { const e = S.sync(s); say(e || '端末へ送りました。', e ? 'ng' : ''); break; }
    case 'op': s.bs3.op = v; S.dlog(s, '管理者の操作：' + { unlock: 'Unlock', lock: 'Lock', none: 'Normalize' }[v]); break;
    case 'clear': s.bs3.alarms = {}; s.bs3.fireAlarm = false; if (s.bs3.opened) s.bs3.openAt = s.t; S.dlog(s, '管理者の操作：Clear Alarm'); break;
  }
  S.step(s, .1); check(); draw(true);
}
function setField(f, el) {
  let v = el.type === 'checkbox' ? el.checked : el.value; if (v === 'true') v = true; if (v === 'false') v = false; if (el.type === 'number' || /\.v$|:awg$/.test(f)) { v = Math.max(0, parseFloat(v) || 0); }
  snap(); if (f.startsWith('cable:')) { const [, k, p] = f.split(':'); s.cables[k] = Object.assign({}, S.cable(s, k), { [p]: v }); }
  else { const ks = f.split('.'), last = ks.pop(); ks.reduce((o, k) => o[k], s)[last] = typeof v === 'string' ? v.trim() : v; if (ks[0] === 'srv') s.srv.dirty = true; if (ks[0] === 'psu') s.psu[ks[1]].trip = false; if (f === 'lock.kind') s.lock.manual = false; }
  S.step(s, .1); check(); draw(true);
}
function term(t) {
  if (mode === 'test') { if (S.LAN.has(t)) { say('LAN ポートはテスターでは測りません', 'ng'); return; } probe = probe.length >= 2 ? [t] : probe.concat(t); draw(); return; }
  selW = -1; if (!sel) { sel = t; say(tname(t) + ' から、つなぐ相手をタップ'); } else if (sel === t) { sel = null; say('選択をやめました。'); } else { snap(); const e = S.connect(s, sel, t); if (e) { undo.pop(); say(e, 'ng'); } else say(tname(sel) + ' — ' + tname(t) + ' をつなぎました。'); sel = null; S.step(s, .1); check(); } draw(true);
}
document.addEventListener('click', e => {
  const q = c => e.target.closest(c); let x;
  if ((x = q('[data-a]'))) { if (!x.disabled) act(x.dataset.a); } else if ((x = q('.t[data-t]'))) term(x.dataset.t); else if ((x = q('[data-w]'))) { sel = null; selW = +x.dataset.w; draw(true); }
  else if ((x = q('#tabs button'))) { tab = x.dataset.t; draw(true); $('#pane').scrollTop = 0; } else if ((x = q('#view button'))) { view = x.dataset.v; draw(); } else if ((x = q('#mode button'))) { mode = x.dataset.md; sel = null; selW = -1; probe = []; draw(); }
});
document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('svg [tabindex]')) { e.preventDefault(); const g = e.target.closest('[tabindex]'); if (g.dataset.a) act(g.dataset.a); else term(g.dataset.t); } if (e.key === 'Escape') { sel = null; selW = -1; draw(); } });
$('#pane').addEventListener('change', e => { if (e.target.dataset.f) setField(e.target.dataset.f, e.target); });
$('#undo').onclick = () => { if (undo.length) { s = JSON.parse(undo.pop()); sel = null; selW = -1; result = null; check(); draw(true); } };
$('#reset').onclick = () => load(L); $('#lesson').onchange = e => load(LESSONS.list.find(l => l.id === e.target.value));
const zf = d => { zoom = Math.min(2.2, Math.max(.6, zoom + d)); const m = innerWidth <= 900; $('#stage').style.width = m ? 1000 * zoom + 'px' : 100 * zoom + '%'; $('#stage').style.minWidth = '0'; }; $('#zi').onclick = () => zf(.2); $('#zo').onclick = () => zf(-.2);
load(L); setInterval(() => { if (document.hidden) return; S.step(s, .1); check(); draw(); }, 100);
})();
