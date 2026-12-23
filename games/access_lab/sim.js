/* ACCESS LAB 計算部。画面に依存しない。仕様の正本は SPEC.md
   ①回路網 → ②錠・扉の機械 → ③接点・通信 → ④端末の論理 → ⑤リレー → ① */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.SIM = make(); })(this, function () {
'use strict';
const AWG = { 14: 8.29, 16: 13.17, 18: 20.95, 20: 33.31, 22: 52.96, 24: 84.2 };           // Ω/km（一般値）
const LOCKS = {
  AU: { name: '電気錠（機能切替型・美和 AUT／AUR 相当）', r: 80, a: 0.3, manual: true },
  EML: { name: '電磁ロック（美和 EML600 相当）', r: 96, a: 0.25, manual: false }
};
const V_LOCK_MIN = 21.6;   // 24 V −10 %（仮定。SPEC §3）
const PSU_MAX = 3;         // A（教材用の仮定）
const TERMS = {
  rt: ['A', 'B'], sw: ['1', '2', '3', '4'], pc: ['LAN'],
  bs3: ['LAN', 'P+', 'P-', 'IN0', 'IN1', 'IN2', 'IG', 'TRXP', 'TRXN', 'SG'],
  sio2: ['+', '-', 'IN0', 'IG', 'IN1', 'D+', 'D-', 'SG', 'NC', 'COM', 'NO'],
  psuT: ['+', '-'], psuS: ['+', '-'], psuL: ['+', '-'],
  lock: ['L+', 'L-'], dio: ['K', 'A'], sen: ['1', '2'], btn: ['1', '2'], fire: ['1', '2']
};
const LAN = new Set(['rt.A', 'rt.B', 'sw.1', 'sw.2', 'sw.3', 'sw.4', 'pc.LAN', 'bs3.LAN']);
const NAMES = { rt: 'ルーター', sw: 'スイッチングハブ', pc: 'サーバーPC（BioStar X）', bs3: '認証端末 BioStation 3', sio2: 'Secure I/O 2', psuT: '端末用電源', psuS: 'SIO2用電源', psuL: '錠用電源', lock: '電気錠', dio: 'ダイオード', sen: 'ドアセンサー', btn: '退室ボタン', fire: '火報の接点' };
const comp = t => t.split('.')[0];
const pairKey = (a, b) => [comp(a), comp(b)].sort().join('|');
const clone = o => JSON.parse(JSON.stringify(o));

function defDoor() { return { made: false, relay: 'none', exitDev: 'none', exitSw: 'NO', exitLogOnly: false, senDev: 'none', senSw: 'NO', openTime: 3, lockOnClose: false, heldTime: 10, heldAlarm: true, forcedAlarm: true, fire: { on: false, dev: 'bs3.IN0', sw: 'NO', act: 'unlock' } }; }
function fresh() {
  return {
    t: 0, wires: [], cables: {},
    mains: true, netUps: false,
    psu: { psuT: { v: 12, on: false, ups: 'none', trip: false }, psuS: { v: 12, on: false, ups: 'none', trip: false }, psuL: { v: 24, on: false, ups: 'none', trip: false } },
    term: { bs3: false, sio2: false },
    lock: { kind: 'AU', sw: 'AUT', bolt: false, manual: false },
    door: { open: false, jam: false }, btn: { press: false }, fire: { on: false, type: 'a' },
    rt: { a: '192.168.10.1', b: '192.168.20.1', dhcp: true },
    pc: { ip: '192.168.10.10', mask: '255.255.255.0', gw: '192.168.10.1', port: 51212, fw: true },
    bs3: { on: false, boot: 0, net: { dhcp: true, ip: '192.168.0.50', mask: '255.255.255.0', gw: '', port: 51211, d2s: false, srvIp: '', srvPort: 51212 }, rs: 'default',
      slave: false, users: [], door: defDoor(), op: 'none', until: -1, opened: false, lastExit: false, openAt: -1, wasOpened: false, unlockedPrev: false, held: false, fireAlarm: false, alarms: {}, inp: { exit: null, sen: null, fire: null }, lcd: '', lcdT: -9, q: [] },
    sio2: { on: false, relay: false, owner: null },
    srv: { reg: null, sio2: false, waiting: false, door: defDoor(), users: [{ id: 1, name: '佐藤（社員）', card: true, access: true }, { id: 2, name: '来客カード', card: true, access: false }], dirty: false, conn: false, log: [] },
    ev: [], el: null, stable: true
  };
}
function ev(s, m, k) { s.ev.push({ t: s.t, m, k: k || '' }); if (s.ev.length > 200) s.ev.shift(); }
/* 端末が記録し、サーバーへ送る（切断中は端末にためて、再接続時に送る） */
function dlog(s, m, k) { const e = { t: s.t, m, k: k || '' }; ev(s, '端末：' + m, k); if (s.srv.conn) s.srv.log.push(e); else s.bs3.q.push(e); if (s.srv.log.length > 200) s.srv.log.shift(); }

/* ---- 配線 ---- */
function has(s, a, b) { return s.wires.some(w => (w[0] === a && w[1] === b) || (w[0] === b && w[1] === a)); }
function connect(s, a, b) {
  if (a === b) return '同じ端子です';
  if (LAN.has(a) !== LAN.has(b)) return 'LAN ポートと電線の端子はつなげません';
  if (comp(a) === comp(b) && LAN.has(a)) return '同じ機器のポート同士はつなぎません（ループになります）';
  if (has(s, a, b)) return 'すでにつながっています';
  if (LAN.has(a) && s.wires.some(w => w.includes(a) || w.includes(b))) return 'LAN ポートにはケーブルを 1 本しか挿せません';
  s.wires.push([a, b]); Object.values(s.psu).forEach(p => { p.trip = false; }); return '';
}
function disconnect(s, i) { s.wires.splice(i, 1); Object.values(s.psu).forEach(p => { p.trip = false; }); }
function cable(s, k) { if (s.cables[k]) return s.cables[k]; return k === 'bs3|sio2' ? { awg: 24, len: 20 } : { awg: 18, len: 5 }; }

/* ---- ① 回路網（節点解析） ---- */
function psuLive(s, k) { const p = s.psu[k]; return p.on && !p.trip && (s.mains || p.ups === 'ok'); }
function gauss(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    if (p !== i) { [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]]; }
    for (let r = i + 1; r < n; r++) { const f = A[r][i] / A[i][i]; if (!f) continue; for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; }
  }
  const x = new Array(n); for (let i = n - 1; i >= 0; i--) { let v = b[i]; for (let c = i + 1; c < n; c++) v -= A[i][c] * x[c]; x[i] = v / A[i][i]; } return x;
}
const ELEC = []; for (const c in TERMS) for (const t of TERMS[c]) if (!LAN.has(c + '.' + t)) ELEC.push(c + '.' + t);
const IDX = Object.fromEntries(ELEC.map((t, i) => [t, i]));
const bs3Ok = v => v >= 10.8 && v <= 26.4, sioOk = v => v >= 9 && v <= 18;
function solve(s) {
  let dOn = false, bs = s.bs3.on, si = s.sio2.on, r = null;
  for (let it = 0; it < 14; it++) {
    const n = ELEC.length, A = Array.from({ length: n }, () => new Array(n).fill(0)), b = new Array(n).fill(0);
    for (let i = 0; i < n; i++) A[i][i] = 1e-7;
    const R = (x, y, o) => { const i = IDX[x], j = IDX[y], g = 1 / o; A[i][i] += g; A[j][j] += g; A[i][j] -= g; A[j][i] -= g; };
    const S = (p, m, v, o) => { R(p, m, o); b[IDX[p]] += v / o; b[IDX[m]] -= v / o; };
    for (const w of s.wires) if (!LAN.has(w[0])) { const c = cable(s, pairKey(w[0], w[1])); R(w[0], w[1], 0.01 + (comp(w[0]) === comp(w[1]) ? 0 : AWG[c.awg] * c.len / 1000)); }
    for (const k in s.psu) if (psuLive(s, k)) S(k + '.+', k + '.-', s.psu[k].v, 0.05);
    R('bs3.P+', 'bs3.P-', s.psu.psuT.v >= 20 ? 24 / 0.7 : 12);           // 最大消費電流から求めた等価抵抗
    R('sio2.+', 'sio2.-', 24);
    if (bs) for (const i of ['IN0', 'IN1', 'IN2']) S('bs3.' + i, 'bs3.IG', 5, 4700);
    if (si) for (const i of ['IN0', 'IN1']) S('sio2.' + i, 'sio2.IG', 5, 4700);
    const act = si && s.sio2.relay; R('sio2.COM', act ? 'sio2.NO' : 'sio2.NC', 0.02);
    R('lock.L+', 'lock.L-', LOCKS[s.lock.kind].r);
    if (!s.door.open) R('sen.1', 'sen.2', 0.05);
    if (s.btn.press) R('btn.1', 'btn.2', 0.05);
    if (s.fire.on === (s.fire.type === 'a')) R('fire.1', 'fire.2', 0.05);
    if (dOn) R('dio.A', 'dio.K', 0.05);
    const x = gauss(A, b), V = (p, q) => x[IDX[p]] - x[IDX[q]];
    const I = {}; let again = false;
    for (const k in s.psu) { I[k] = psuLive(s, k) ? (s.psu[k].v - V(k + '.+', k + '.-')) / 0.05 : 0; }
    const d = dOn ? V('dio.A', 'dio.K') > 0 : V('dio.A', 'dio.K') > 0.7;
    const nb = bs3Ok(V('bs3.P+', 'bs3.P-')), ns = sioOk(V('sio2.+', 'sio2.-'));
    if (d !== dOn) { dOn = d; again = true; }
    if (nb !== bs) { bs = nb; again = true; } if (ns !== si) { si = ns; again = true; }
    if (!again) for (const k in I) if (I[k] > PSU_MAX * 1.2) { s.psu[k].trip = true; ev(s, NAMES[k] + 'が過電流（短絡）で保護停止', 'ng'); again = true; }
    const vl = Math.abs(V('lock.L+', 'lock.L-'));
    const relI = (() => { let i = 0; for (const w of s.wires) if (w.includes('sio2.COM')) { const o = w[0] === 'sio2.COM' ? w[1] : w[0], c = cable(s, pairKey(w[0], w[1])); i += Math.abs(V('sio2.COM', o)) / (0.01 + AWG[c.awg] * c.len / 1000); } return i; })();
    r = { V, x, I, vb: V('bs3.P+', 'bs3.P-'), vs: V('sio2.+', 'sio2.-'), vl, relI, dio: dOn, inp: { 'sio2.IN0': V('sio2.IN0', 'sio2.IG'), 'sio2.IN1': V('sio2.IN1', 'sio2.IG'), 'bs3.IN0': V('bs3.IN0', 'bs3.IG'), 'bs3.IN1': V('bs3.IN1', 'bs3.IG'), 'bs3.IN2': V('bs3.IN2', 'bs3.IG') }, bs, si };
    if (!again) break;
  }
  return r;
}

/* ---- ネットワーク ---- */
const ipn = a => { const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec((a || '').trim()); if (!m) return null; const p = m.slice(1).map(Number); return p.some(x => x > 255) ? null : ((p[0] << 24 | p[1] << 16 | p[2] << 8 | p[3]) >>> 0); };
const maskOk = m => { const n = ipn(m); if (!n) return false; const inv = (~n) >>> 0; return ((inv + 1) & inv) >>> 0 === 0; };
const same = (a, b, m) => ((ipn(a) & ipn(m)) >>> 0) === ((ipn(b) & ipn(m)) >>> 0);
const netPower = s => s.mains || s.netUps;
function segs(s) {
  const p = {}; LAN.forEach(t => { p[t] = t; }); const f = t => { while (p[t] !== t) t = p[t]; return t; };
  s.wires.forEach(w => { if (LAN.has(w[0])) p[f(w[0])] = f(w[1]); });
  if (netPower(s)) ['2', '3', '4'].forEach(k => { p[f('sw.' + k)] = f('sw.1'); });
  return (a, b) => f(a) === f(b);
}
function devIp(s) {
  const n = s.bs3.net; if (!s.bs3.on || s.bs3.boot > 0) return null;
  if (!n.dhcp) return { ip: n.ip, mask: n.mask, gw: n.gw, how: '固定' };
  const L = segs(s);
  if (s.rt.dhcp && netPower(s)) for (const [q, g] of [['rt.A', s.rt.a], ['rt.B', s.rt.b]]) if (L('bs3.LAN', q) && ipn(g) !== null) return { ip: g.replace(/\.\d+$/, '.100'), mask: '255.255.255.0', gw: g, how: 'DHCP' };
  return { ip: '169.254.77.3', mask: '255.255.0.0', gw: '', how: '自動割り当て（DHCP 失敗）' };
}
/* from から to へ 1 方向に届くか。届かなければ理由 */
function oneWay(s, from, fp, to, tp, L) {
  if (ipn(from.ip) === null || !maskOk(from.mask)) return 'IP アドレスかサブネットマスクの形式が正しくない（' + from.ip + '）';
  if (ipn(to.ip) === null) return '宛先の IP アドレスが正しくない';
  if (same(from.ip, to.ip, from.mask)) return L(fp, tp) ? '' : from.n + 'は' + to.n + 'を「同じネットワーク」と判断して直接探すが、LAN ケーブルでつながった範囲にいない';
  if (!from.gw) return from.n + '（' + from.ip + '）から見て' + to.n + '（' + to.ip + '）は別のネットワーク。デフォルトゲートウェイが未設定なので送れない';
  const ifs = [['rt.A', s.rt.a], ['rt.B', s.rt.b]];
  const g = ifs.find(i => i[1] === from.gw); if (!g || !netPower(s)) return from.n + 'のデフォルトゲートウェイ（' + from.gw + '）にルーターがいない';
  if (!same(from.ip, from.gw, from.mask) || !L(fp, g[0])) return from.n + 'からデフォルトゲートウェイ（' + from.gw + '）に届かない';
  const o = ifs.find(i => same(i[1], to.ip, '255.255.255.0')); if (!o) return 'ルーターは ' + to.ip + ' のネットワークへの経路を持たない';
  return L(o[0], tp) ? '' : 'ルーターの先に' + to.n + 'がつながっていない';
}
function reach(s) {
  const d = devIp(s); if (!s.bs3.on) return { ok: false, why: '認証端末の電源が入っていない' };
  if (s.bs3.boot > 0) return { ok: false, why: '認証端末が起動中' };
  if (!netPower(s)) return { ok: false, why: 'ネットワーク機器・サーバーが停電している' };
  if (!s.wires.some(w => w.includes('bs3.LAN'))) return { ok: false, why: '認証端末に LAN ケーブルが挿さっていない' };
  if (!s.wires.some(w => w.includes('pc.LAN'))) return { ok: false, why: 'サーバー PC に LAN ケーブルが挿さっていない' };
  const L = segs(s), D = Object.assign({ n: '端末' }, d), P = { ip: s.pc.ip, mask: s.pc.mask, gw: s.pc.gw, n: 'サーバー' };
  if (d.ip === P.ip) return { ok: false, why: 'IP アドレスが重複している（端末とサーバーが同じ ' + d.ip + '）' };
  if ((d.ip === s.rt.a && L('bs3.LAN', 'rt.A')) || (d.ip === s.rt.b && L('bs3.LAN', 'rt.B'))) return { ok: false, why: 'IP アドレスが重複している（端末とルーターが同じ ' + d.ip + '）' };
  const w1 = oneWay(s, P, 'pc.LAN', D, 'bs3.LAN', L), w2 = oneWay(s, D, 'bs3.LAN', P, 'pc.LAN', L);
  return { ok: !w1 && !w2, why: w1 || (w2 ? '行きは届くが、返事が戻れない：' + w2 : ''), dev: d };
}
function connState(s) {
  const r = reach(s), n = s.bs3.net, reg = s.srv.reg; if (!r.ok) return r;
  if (n.d2s) {
    if (n.srvIp !== s.pc.ip) return { ok: false, why: '端末に設定した Server Address（' + (n.srvIp || '空欄') + '）がサーバーの IP（' + s.pc.ip + '）と違う' };
    if (+n.srvPort !== +s.pc.port) return { ok: false, why: '端末の Server Port（' + n.srvPort + '）がサーバーの待ち受けポート（' + s.pc.port + '）と違う' };
    if (!s.pc.fw) return { ok: false, why: 'サーバー PC のファイアウォールが受信（TCP ' + s.pc.port + '）を止めている' };
    return { ok: true, wait: !reg, why: reg ? '' : 'Waiting Device に表示中（登録待ち）', dev: r.dev };
  }
  if (!reg) return { ok: false, why: 'BioStar X に端末が未登録' };
  if (reg.d2s) return { ok: false, why: '登録は Device→Server だが、端末側の設定が Server→Device になっている' };
  if (reg.ip !== r.dev.ip) return { ok: false, why: 'BioStar X に登録した IP（' + reg.ip + '）と端末の今の IP（' + r.dev.ip + '）が違う' };
  if (+reg.port !== +n.port) return { ok: false, why: '登録した Device Port（' + reg.port + '）と端末のポート（' + n.port + '）が違う' };
  return { ok: true, why: '', dev: r.dev };
}
/* 検索は同じ L2 の中だけ（UDP 51210 のブロードキャスト） */
function searchDevice(s) {
  if (!s.bs3.on || s.bs3.boot > 0) return { ok: false, why: '端末が起動していない' };
  if (!netPower(s)) return { ok: false, why: 'ネットワーク機器が停電している' };
  if (!segs(s)('bs3.LAN', 'pc.LAN')) return { ok: false, why: '端末とサーバーが同じ LAN（ルーターを越えない範囲）につながっていない。検索はブロードキャストなので、別ネットワークには届かない' };
  return { ok: true, dev: devIp(s), port: s.bs3.net.port };
}
function register(s, ip, port) {                    // Search Device／Advanced Search → Add
  const r = reach(s); if (!r.ok) return r.why;
  if (s.bs3.net.d2s) return '端末は Device→Server 接続に設定されている。Waiting Device から追加する';
  if (r.dev.ip !== ip) return ip + ' に端末がいない（端末の今の IP は ' + r.dev.ip + '）'; if (+port !== +s.bs3.net.port) return 'ポート ' + port + ' に応答がない';
  s.srv.reg = { ip, port: +port, d2s: false }; afterReg(s); return '';
}
function addWaiting(s) { const c = connState(s); if (!c.ok || !c.wait) return c.why || '待機中の端末がない'; s.srv.reg = { ip: c.dev.ip, port: +s.bs3.net.port, d2s: true }; afterReg(s); return ''; }
function afterReg(s) { s.bs3.users = []; s.srv.conn = true; s.srv.dirty = true; ev(s, 'BioStar X に端末を登録（端末内のユーザーデータは消去される）'); }
function unregister(s) { s.srv.reg = null; s.srv.sio2 = false; s.srv.conn = false; s.bs3.slave = false; if (s.sio2.owner === 'bs3') s.sio2.owner = null; ev(s, 'BioStar X から端末を削除'); }

/* ---- RS-485 ---- */
function rs485(s) {
  if (!s.bs3.on || s.bs3.boot > 0) return { ok: false, why: '認証端末が動いていない' };
  if (!s.sio2.on) return { ok: false, why: 'Secure I/O 2 の電源が入っていない' };
  if (has(s, 'bs3.TRXP', 'sio2.D-') && has(s, 'bs3.TRXN', 'sio2.D+')) return { ok: false, why: 'RS-485 の＋（TRXP）と−（TRXN）が逆につながっている' };
  if (!has(s, 'bs3.TRXP', 'sio2.D+')) return { ok: false, why: 'TRXP と D+ がつながっていない' };
  if (!has(s, 'bs3.TRXN', 'sio2.D-')) return { ok: false, why: 'TRXN と D− がつながっていない' };
  if (cable(s, 'bs3|sio2').len > 1200) return { ok: false, why: 'RS-485 が最長 1.2 km を超えている' };
  if (s.bs3.rs === 'slave') return { ok: false, why: '端末の RS-485 モードが Slave になっている（親は Master または Default）' };
  return { ok: true, why: '' };
}
function searchSlave(s) {
  if (!s.srv.conn) return '端末がサーバーと未接続'; const r = rs485(s); if (!r.ok) return r.why;
  if (s.sio2.owner === 'other') return 'Secure I/O 2 が別の端末に登録されたまま。INIT ボタンを 2 秒以上押して初期化する'; return '';
}
function addSlave(s) { const e = searchSlave(s); if (e) return e; s.srv.sio2 = true; s.bs3.slave = true; s.sio2.owner = 'bs3'; ev(s, 'Secure I/O 2 を子機として登録'); return ''; }
function slaveOk(s) { return rs485(s).ok && s.bs3.slave && s.sio2.owner === 'bs3'; }
function sync(s) { if (!s.srv.conn) return '端末と通信できないため、設定を送れない'; s.bs3.users = clone(s.srv.users); s.bs3.door = clone(s.srv.door); s.srv.dirty = false; dlog(s, '設定とユーザーを受信（Sync Device）'); return ''; }

/* ---- ④ 端末の論理 ---- */
const active = (v, sw) => (v <= 1) === (sw === 'NO');                       // NO：閉で作動、NC：開で作動
function readIn(s, e, dev) { if (dev === 'none') return null; if (dev.startsWith('sio2.') ? !slaveOk(s) : !(s.bs3.on && s.bs3.boot <= 0)) return null; return e.inp[dev]; }
function unlockReason(s) {
  const b = s.bs3, d = b.door;
  if (b.fireAlarm && d.fire.on) return d.fire.act === 'unlock' ? { on: true, why: '火災警報（優先度：非常）' } : { on: false, why: '火災警報の設定が「施錠」（優先度：非常）' };
  if (b.op === 'lock') return { on: false, why: '管理者が Lock した（優先度：管理者）' };
  if (b.op === 'unlock') return { on: true, why: '管理者が Unlock した（優先度：管理者）' };
  if (s.t < b.until) return { on: true, why: '一時解錠中（Open Time ' + d.openTime + ' 秒）' };
  return { on: false, why: '解錠の指示がない（待機中）' };
}
function grant(s, m) {
  const b = s.bs3; if (!b.door.made) { dlog(s, m + '。ただし端末にドアの設定がなく、何も動かない', 'ng'); return false; }
  if (b.op === 'lock') { dlog(s, m + 'が、管理者が Lock 中のため解錠しない', 'ng'); return false; }
  b.until = s.t + b.door.openTime; b.wasOpened = false; dlog(s, m + ' → 解錠'); return true;
}
function auth(s, uid) {
  const b = s.bs3; if (!b.on || b.boot > 0) { ev(s, '認証端末が動いていないので反応がない', 'ng'); return; }
  const u = b.users.find(x => x.id === uid), say = m => { b.lcd = m; b.lcdT = s.t; };
  if (!u) { say('未登録'); dlog(s, '認証失敗：端末にユーザーがいない（同期していない）', 'ng'); return; }
  if (!u.card) { say('認証失敗'); dlog(s, '認証失敗：カード未登録', 'ng'); return; }
  if (!u.access) { say('権限なし'); dlog(s, '入室拒否：' + u.name + ' はこの扉の権限がない', 'ng'); return; }
  say(grant(s, '認証成功：' + u.name) ? 'どうぞ' : '通行不可');
}
function alarm(s, k, m) { if (!s.bs3.alarms[k]) { s.bs3.alarms[k] = s.t; dlog(s, '警報：' + m, 'al'); } }
function logic(s, e) {
  const b = s.bs3, d = b.door; if (!b.on || b.boot > 0) return;
  const vx = readIn(s, e, d.exitDev), vs = readIn(s, e, d.senDev), vf = d.fire.on ? readIn(s, e, d.fire.dev) : null;
  b.inp = { exit: vx, sen: vs, fire: vf };
  if (d.made && vf !== null && active(vf, d.fire.sw) && !b.fireAlarm) { b.fireAlarm = true; dlog(s, '火災警報（入力 ' + d.fire.dev + '）', 'al'); }
  if (d.made && vx !== null) { const a = active(vx, d.exitSw); if (a && !b.lastExit) { if (d.exitLogOnly) dlog(s, '退室ボタン（ログのみ・リレーは動かさない設定）'); else grant(s, '退室ボタン'); } b.lastExit = a; }
  const r = unlockReason(s);
  if (d.made && vs !== null) {
    const op = active(vs, d.senSw);
    if (op && !b.opened) { b.openAt = s.t; b.wasOpened = true; if (!r.on && !b.unlockedPrev && d.forcedAlarm) alarm(s, 'forced', '強制開放（解錠していないのに扉が開いた）'); else if (r.on || b.unlockedPrev) dlog(s, '開扉'); }
    if (!op && b.opened) { dlog(s, '閉扉'); if (d.lockOnClose && b.wasOpened) b.until = s.t; }
    b.opened = op;
    if (op && d.heldAlarm && s.t - b.openAt > d.heldTime && !(b.op === 'unlock' || b.fireAlarm)) alarm(s, 'held', '長時間開放（' + d.heldTime + ' 秒を超えた）');
  }
  b.unlockedPrev = unlockReason(s).on;
  if (slaveOk(s)) s.sio2.relay = d.made && d.relay === 'sio2' && unlockReason(s).on;
}

/* ---- ② 錠・扉 ---- */
const coil = (s, e) => e.vl >= V_LOCK_MIN;
function lockWants(s, e) { return s.lock.kind === 'EML' ? coil(s, e) : (s.lock.sw === 'AUT' ? !coil(s, e) : coil(s, e)); }
function mech(s, e) {
  const w = lockWants(s, e), was = s.lock.bolt;
  if (!w && s.lock.kind !== 'EML' && s.lock.manual && !s.door.open) s.lock.manual = false;
  s.lock.bolt = !s.door.open && w && !s.lock.manual && !(s.door.jam && s.lock.kind === 'AU');
  if (was !== s.lock.bolt) ev(s, s.lock.bolt ? '錠：施錠した' : '錠：解錠した');
}
const locked = s => s.lock.bolt;
function openDoor(s, force) {
  if (s.door.open) return ''; if (s.lock.bolt && !force) { ev(s, '扉を引いたが、施錠されていて開かない', 'ng'); return '施錠されていて開かない'; }
  if (s.lock.bolt) ev(s, 'こじ開けた', 'al'); s.door.open = true; s.lock.bolt = false; ev(s, '扉が開いた'); return '';
}
function closeDoor(s) { if (!s.door.open) return; s.door.open = false; s.lock.manual = false; ev(s, '扉が閉まった'); }
function thumb(s) { if (!LOCKS[s.lock.kind].manual) return '電磁ロックにはサムターンがない'; if (s.door.open) return '扉が開いている'; s.lock.manual = !s.lock.manual; ev(s, 'サムターンを' + (s.lock.manual ? '回して解錠側へ' : '施錠側へ戻した')); return ''; }

function step(s, dt) {
  s.t = Math.round((s.t + dt) * 1000) / 1000; const b = s.bs3;
  let e = solve(s);
  if (e.bs && !b.on) { b.on = true; b.boot = 2; ev(s, '認証端末の電源が入り、起動を始めた'); }
  if (!e.bs && b.on) { b.on = false; b.until = -1; b.lastExit = false; b.inp = { exit: null, sen: null, fire: null }; ev(s, '認証端末の電源が切れた', 'ng'); }
  if (b.on && b.boot > 0) { b.boot = Math.max(0, b.boot - dt); if (!b.boot) ev(s, '認証端末が起動した'); }
  if (e.si !== s.sio2.on) { s.sio2.on = e.si; ev(s, 'Secure I/O 2 の電源が' + (e.si ? '入った' : '切れた'), e.si ? '' : 'ng'); }
  const so = slaveOk(s); if (!so && s.sio2.relay) s.sio2.relay = false;                     // 通信断：リレーは休止位置へ（未確認・SPEC §3）
  if (b.slave && b.on && !b.boot && so !== b.so) { if (b.so !== undefined) dlog(s, so ? 'RS-485 復旧（Secure I/O 2）' : 'RS-485 切断（Secure I/O 2）', so ? '' : 'ng'); b.so = so; }
  const c = connState(s), was = s.srv.conn; s.srv.waiting = !!(c.ok && c.wait); s.srv.conn = !!(c.ok && !c.wait);
  if (was !== s.srv.conn) ev(s, s.srv.conn ? 'BioStar X と端末が接続した' : 'BioStar X と端末の接続が切れた：' + c.why, s.srv.conn ? '' : 'ng');
  if (s.srv.conn && b.q.length) { s.srv.log.push(...b.q.splice(0)); }
  logic(s, e); e = solve(s); mech(s, e); e = solve(s);
  s.el = { vb: e.vb, vs: e.vs, vl: e.vl, relI: e.relI, I: e.I, dio: e.dio, inp: e.inp, x: e.x }; return s;
}
function run(s, sec) { for (let i = 0; i < Math.round(sec * 10); i++) step(s, 0.1); return s; }
const volt = (s, a, b) => s.el ? s.el.x[IDX[a]] - s.el.x[IDX[b]] : 0;

/* ---- 「なぜ？」計算結果を逆にたどる ---- */
function why(s) {
  const o = [], k = s.lock.kind, e = s.el, on = e.vl >= V_LOCK_MIN, f = n => n.toFixed(1);
  if (s.door.open) o.push(['扉が開いている', '開いている間は、錠は掛からない']); else o.push([locked(s) ? '扉は施錠されている' : '扉は解錠されている', '']);
  if (s.lock.manual) o.push(['サムターンで解錠側に回してある', '電気とは無関係に開く。扉を開けて閉めると元に戻る']);
  if (s.door.jam && k === 'AU') o.push(['デッドボルトが受けに入らない（建付け不良）', '電気の指示が正しくても施錠できない']);
  const ty = k === 'EML' ? '電磁ロックは、通電中だけ吸着して施錠する' : s.lock.sw === 'AUT' ? '錠の切替スイッチが「通電時解錠（AUT）」：通電で解錠、無通電で施錠' : '錠の切替スイッチが「通電時施錠（AUR）」：通電で施錠、無通電で解錠';
  o.push([on ? '錠に通電している（' + f(e.vl) + ' V）' : '錠に通電していない（' + f(e.vl) + ' V）', ty + (!on && e.vl > 3 ? '。電圧が足りず動作しない（この教材では 21.6 V 以上で動作）' : '')]);
  const act = s.sio2.on && s.sio2.relay, uses = c => s.wires.some(w => w.includes('sio2.' + c));
  if (!psuLive(s, 'psuL')) o.push(['錠用電源が出力していない', s.psu.psuL.trip ? '短絡で保護停止した。配線を直すと復帰する' : !s.psu.psuL.on ? '電源スイッチが OFF' : '停電し、停電補償（UPS）もない']);
  if (!uses('COM') || !(uses('NC') || uses('NO'))) o.push(['錠の回路が Secure I/O 2 のリレーを通っていない', 'COM と、NC か NO のどちらかを使う']);
  else o.push([act ? 'リレーは作動中：COM と NO がつながる' : 'リレーは休止中：COM と NC がつながる', uses('NC') && uses('NO') ? '錠の回路に NC と NO の両方を使っている' : uses('NC') ? '錠の回路は NC を使用 → ' + (act ? '回路は切れる' : '回路はつながる') : '錠の回路は NO を使用 → ' + (act ? '回路はつながる' : '回路は切れる')]);
  if (!s.sio2.on) o.push(['Secure I/O 2 に電源がない（' + f(e.vs) + ' V）', (e.vs > 18 ? '12 V 機器に過大な電圧。実機では故障のおそれ。' : e.vs < -1 ? '＋と−が逆。' : '') + 'リレーは必ず休止位置（COM–NC）になる']);
  else { const r = rs485(s); if (!r.ok) o.push(['端末から Secure I/O 2 へ指示が届かない', r.why]); else if (!slaveOk(s)) o.push(['Secure I/O 2 が端末の子機として登録されていない', 'BioStar X で端末を選び、Search Slave Device → Add']); else if (!s.bs3.door.made) o.push(['端末にドアの設定がない', s.srv.door.made ? 'BioStar X では作成済み。Sync がまだ' : 'BioStar X で ADD DOOR をしていない']); else if (s.bs3.door.relay !== 'sio2') o.push(['ドア設定の Door Relay が Secure I/O 2 のリレーではない', '端末は別のリレーを動かそうとしている']); else o.push(['端末の判断：' + (unlockReason(s).on ? '解錠' : '施錠'), unlockReason(s).why]); }
  return o;
}

/* ---- 施工点検（規則と計算） lv: ok / warn / ng ---- */
function inspect(s) {
  const o = [], e = s.el, add = (lv, t, d) => o.push({ lv, t, d }), f = n => n.toFixed(1);
  const load = { bs3: ['bs3.P+', 'bs3.P-', '認証端末'], sio2: ['sio2.+', 'sio2.-', 'Secure I/O 2'] };
  for (const c in load) { const v = c === 'bs3' ? e.vb : e.vs, ok = c === 'bs3' ? bs3Ok(v) : sioOk(v); add(ok ? 'ok' : 'ng', load[c][2] + 'の電源電圧', f(v) + ' V' + (ok ? '' : v < -1 ? '：極性が逆' : v > 18 ? '：過大。機器を壊すおそれ' : '：不足または未結線')); }
  /* どの電源がどの負荷へ行くか：線を±別にたどる */
  const src = t => { const seen = new Set([t]), q = [t], r = new Set(); while (q.length) { const a = q.pop(); if (/^psu.\.\+$/.test(a)) r.add(a.slice(0, 4)); for (const w of s.wires) if (w.includes(a) && !LAN.has(a)) { const n = w[0] === a ? w[1] : w[0]; if (!seen.has(n)) { seen.add(n); q.push(n); } } } return r; };
  const own = { 認証端末: src('bs3.P+'), 'Secure I/O 2': src('sio2.+'), 電気錠: new Set([...src('lock.L+'), ...src('lock.L-'), ...src('sio2.COM')]) }, cnt = {};
  for (const n in own) own[n].forEach(p => { (cnt[p] = cnt[p] || []).push(n); });
  const sh = Object.keys(cnt).filter(p => cnt[p].length > 1);
  add(sh.length ? 'warn' : 'ok', '電源を分けているか', sh.length ? sh.map(p => NAMES[p] + 'を ' + cnt[p].join('・') + ' で共用').join('、') + '。Suprema は端末・Secure I/O 2・錠の電源を別々にするよう求めている' : '共用なし');
  const r4 = rs485(s); add(r4.ok ? 'ok' : 'ng', 'RS-485 の通信', r4.ok ? '正常' : r4.why);
  add(has(s, 'bs3.SG', 'sio2.SG') ? 'ok' : 'warn', 'RS-485 の GND', has(s, 'bs3.SG', 'sio2.SG') ? '接続済み' : '未接続。公式の接続図では 3 本目として GND もつなぐ');
  const tn = s.term.bs3 + s.term.sio2; add(tn === 2 ? 'ok' : 'warn', '終端抵抗 120 Ω（両端）', tn === 2 ? '両端に取り付け済み' : '両端のうち ' + (2 - tn) + ' か所が未取り付け。短い距離では動いてしまうことがあるので、点検で見つける');
  const k = (() => { const n = t => { const S = new Set([t]), q = [t]; while (q.length) { const a = q.pop(); s.wires.forEach(w => { if (w.includes(a)) { const m = w[0] === a ? w[1] : w[0]; if (!S.has(m)) { S.add(m); q.push(m); } } }); } return S; }; const p = n('lock.L+'), m = n('lock.L-'); const pos = p.has('psuL.+') ? 1 : m.has('psuL.+') ? -1 : 0; if (p.has('dio.K') && m.has('dio.A')) return pos === -1 ? 'rev' : 'ok'; if (p.has('dio.A') && m.has('dio.K')) return pos === -1 ? 'ok' : 'rev'; return 'none'; })();
  add(k === 'ok' ? 'ok' : k === 'rev' ? 'ng' : 'warn', '錠のダイオード', k === 'ok' ? '帯（カソード K）が＋側。正しい' : k === 'rev' ? '向きが逆。通電すると電源を短絡する' : '未取り付け。錠を切った瞬間の逆電圧でリレー接点を傷める');
  add(e.vl < 0.5 ? 'ok' : e.vl >= V_LOCK_MIN && e.vl <= 26.4 ? 'ok' : 'ng', '錠の電圧（いま）', e.vl < 0.5 ? '通電していない（通電時に測る）' : f(e.vl) + ' V' + (e.vl < V_LOCK_MIN ? '：不足。線を太く・短く、または電源電圧を確認' : ''));
  const a = LOCKS[s.lock.kind].a; add('ok', 'リレー容量', '錠 ' + a + ' A ≦ Secure I/O 2 の誘導負荷 1 A');
  const kb = pairKey('bs3.P+', 'psuT.+'), cb = cable(s, kb), T = s.psu.psuT.v >= 20 ? { 16: 150, 18: 136, 20: 90 } : { 16: 50, 18: 30, 20: 20 };
  if (s.wires.some(w => pairKey(w[0], w[1]) === kb)) { const m = T[cb.awg]; add(!m ? 'warn' : cb.len <= m ? 'ok' : 'ng', '端末の電源線の長さ', 'AWG' + cb.awg + '・' + cb.len + ' m' + (m ? '（公式の上限 ' + m + ' m）' : '（公式の距離表にない太さ）')); }
  if (s.lock.kind === 'EML') add('warn', '避難経路', '電磁ロックは手で開ける機構がない。避難経路では内側に解錠スイッチが必要。所轄消防と協議する');
  else add(s.lock.sw === 'AUT' ? 'warn' : 'ok', '避難経路', s.lock.sw === 'AUT' ? '停電で施錠される。内側のサムターンで出られることを確認し、所轄消防と協議する' : '停電で解錠される。停電中の防犯は別に考える');
  return o;
}

/* ---- 受入試験：複製した状態で実際に動かして判定する ---- */
function accept(s0) {
  const s = clone(s0), o = [], add = (t, ok, d) => o.push({ t, ok, d: d || '' });
  Object.assign(s, { ev: [], mains: true }); s.fire.on = false; s.btn.press = false; if (s.door.open) closeDoor(s); s.lock.manual = false; s.bs3.op = 'none'; s.bs3.fireAlarm = false;
  run(s, 6 + s.bs3.door.openTime); s.bs3.alarms = {}; run(s, 1);
  add('待機中は施錠されている', locked(s)); add('待機中に警報が出ない', !Object.keys(s.bs3.alarms).length);
  auth(s, 2); run(s, 0.5); add('権限のないカードでは開かない', locked(s));
  run(s, 1); auth(s, 1); run(s, 0.5); add('権限のあるカードで解錠する', !locked(s));
  openDoor(s, false); run(s, 0.5); add('端末が開扉を検知する', s.bs3.opened && s.bs3.door.senDev !== 'none'); closeDoor(s); run(s, s.bs3.door.openTime + 1); add('閉めると再び施錠される', locked(s));
  add('通行後も警報が出ない', !Object.keys(s.bs3.alarms).length);
  s.btn.press = true; run(s, 0.5); const x = !locked(s); s.btn.press = false; run(s, 0.3); add('退室ボタンで解錠する', x); run(s, s.bs3.door.openTime + 1);
  add('BioStar X に記録が届く', s.srv.conn && s.srv.log.some(l => l.m.includes('認証成功')));
  return o;
}

/* 正しく完成した状態を作る（手本・トラブル演習・試験で使う） */
function complete(opt) {
  const o = Object.assign({ sw: 'AUT', kind: 'AU', remote: false }, opt), s = fresh(), C = (a, b) => { const e = connect(s, a, b); if (e) throw Error(a + '-' + b + e); };
  s.lock.kind = o.kind; s.lock.sw = o.sw; const ct = o.kind === 'EML' || o.sw === 'AUR' ? 'NC' : 'NO';
  C('psuT.+', 'bs3.P+'); C('psuT.-', 'bs3.P-'); C('psuS.+', 'sio2.+'); C('psuS.-', 'sio2.-');
  C('bs3.TRXP', 'sio2.D+'); C('bs3.TRXN', 'sio2.D-'); C('bs3.SG', 'sio2.SG');
  C('psuL.+', 'lock.L+'); C('lock.L-', 'sio2.' + ct); C('sio2.COM', 'psuL.-'); C('dio.K', 'lock.L+'); C('dio.A', 'lock.L-');
  C('btn.1', 'sio2.IN0'); C('btn.2', 'sio2.IG'); C('sen.1', 'sio2.IN1'); C('sen.2', 'sio2.IG'); C('fire.1', 'bs3.IN0'); C('fire.2', 'bs3.IG');
  C('bs3.LAN', 'sw.1'); C('sw.3', 'rt.A'); C('pc.LAN', o.remote ? 'rt.B' : 'sw.2');
  s.term.bs3 = s.term.sio2 = true; for (const k in s.psu) s.psu[k].on = true;
  Object.assign(s.bs3.net, { dhcp: false, ip: '192.168.10.50', gw: '192.168.10.1' });
  if (o.remote) { Object.assign(s.pc, { ip: '192.168.20.10', gw: '192.168.20.1' }); Object.assign(s.bs3.net, { d2s: true, srvIp: '192.168.20.10' }); }
  run(s, 3); let e = o.remote ? addWaiting(s) : register(s, '192.168.10.50', 51211); if (e) throw Error(e); e = addSlave(s); if (e) throw Error(e);
  Object.assign(s.srv.door, { made: true, relay: 'sio2', exitDev: 'sio2.IN0', exitSw: 'NO', senDev: 'sio2.IN1', senSw: 'NC' }); s.srv.door.fire.on = true; sync(s); run(s, 1); s.ev = []; return s;
}
return { AWG, LOCKS, TERMS, LAN, NAMES, V_LOCK_MIN, PSU_MAX, fresh, complete, connect, disconnect, cable, pairKey, comp, has, step, run, solve, volt, reach, connState, devIp, searchDevice, register, addWaiting, unregister, rs485, searchSlave, addSlave, slaveOk, sync, auth, openDoor, closeDoor, thumb, locked, why, inspect, accept, unlockReason, psuLive, netPower, clone, ipn, maskOk, ev, dlog, afterReg };
});
