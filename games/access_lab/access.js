/* ACCESS LAB アクセス制御部（SPEC §2.6）。アクセスグループ・スケジュール・高度な入退室制御。
   Local は端末（親機）、Global は BioStar X サーバーが判断する。engine.js から呼ばれ、画面には依存しない */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make; else root.ACC = make; })(this, function (h) {
'use strict';
const { D, ty, split, list, volt, active, dlog, fl, ev, lanMsg, online, masterOf, readIn, RT, reason, acOk, pcOf } = h;
const WD = ['月', '火', '水', '木', '金', '土', '日'], DAY = 1440;
/* k: [名前, マニュアルの英語名, 使える範囲, 1 行の説明, 絵] */
const KIND = {
  apb: ['アンチパスバック', 'Anti-passback', ['local', 'global'], '入ったら、出るまで次は入れない', '🔁'],
  fire: ['火災警報', 'Fire Alarm', ['local', 'global'], '1 つの火災入力で、扉をまとめて動かす', '🔥'],
  lock: ['スケジュールロック', 'Scheduled Lock', ['local'], '決めた時間は、権限があっても通さない', '🔒'],
  unlock: ['スケジュール開放', 'Scheduled Unlock', ['local'], '決めた時間は、認証なしで開けておく', '🔓'],
  intr: ['警備', 'Intrusion Alarm', ['local'], '警備中に開いたら、侵入とみなす', '🛡'],
  inter: ['インターロック', 'Interlock', ['local'], '1 枚が開いている間、ほかは開かない', '🚪'],
  muster: ['点呼招集', 'Muster', ['global'], '避難場所に着いた人を数える', '📣'],
  limit: ['在室人数制限', 'Occupancy Limit', ['global'], '満員なら入れない', '👥'],
  roll: ['出席確認', 'Roll Call', ['global'], '名簿の人が来たかを確かめる', '📋']
};
const SEQ = Object.keys(KIND), LIMIT_OK = ['fs2', 'fsf2'], LCD = ['bs3', 'bs3m', 'bs2a', 'fs2', 'fsf2', 'bln2', 'xs2'];

/* ---- 時計とスケジュール ---- */
const wall = s => (s.clk === undefined ? 600 : s.clk) * 60 + s.t, dayN = w => Math.floor(w / 86400), minN = w => Math.floor(w % 86400 / 60), hm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(Math.floor(m % 60)).padStart(2, '0');
const clock = s => { const w = wall(s), d = dayN(w); return { day: d, wd: d % 7, min: minN(w), txt: WD[d % 7] + '曜 ' + hm(minN(w)), hol: (s.srv.hols || []).includes(d) }; };
/* 時計は進めるだけ。過ぎた時刻を選んだら、次の週のその時刻になる */
function setClock(s, wd, min) { const c = clock(s); let add = (wd - c.wd) * DAY + (min - c.min); if (add < 0) add += 7 * DAY; if (add) skip(s, add); }
function skip(s, m) { if (s.clk === undefined) s.clk = 600; s.clk += m; ev(s, '時計が ' + clock(s).txt + ' になった'); }
const inP = (l, m) => l.some(p => m >= p[0] && m < p[1]);
function sched(cf, id, w) {
  if (id === 'always') return true; const q = (cf.sch || []).find(z => z.id === id); if (!q) return false; const d = dayN(w), m = minN(w);
  if (q.hol && (cf.hols || []).includes(d)) return inP(q.hol, m); if (q.kind === 'day') return d >= q.start && inP(q.days[(d - q.start) % q.days.length] || [], m); return inP(q.w[d % 7] || [], m);
}
const schN = (cf, id) => id === 'always' ? 'いつも' : ((cf.sch || []).find(z => z.id === id) || { n: '未設定' }).n;
const ptxt = l => l.length ? l.map(p => hm(p[0]) + '〜' + hm(p[1])).join('、') : 'なし';

/* ---- 初めの状態・送る設定 ---- */
/* 権限の初めの状態：グループとアクセスレベルは 1 つずつ用意してあるが、ドアはまだ入っていない（練習用のデータ） */
const init = () => ({ sch: [{ id: 's1', n: '平日の昼', kind: 'week', w: [0, 1, 2, 3, 4, 5, 6].map(i => i < 5 ? [[540, 1080]] : []), hol: [], start: 0, days: [[[540, 1080]]] }], hols: [], ug: [{ id: 'g1', n: '社員' }, { id: 'g2', n: '来客' }], lv: [{ id: 'L1', n: '社員が通るドア', items: [] }], ag: [{ id: 'G1', n: '社員のグループ', lv: ['L1'], ug: [], us: [1, 2, 4] }], z: [], zs: {} });
function fill(s) { if (s.clk === undefined) s.clk = 600; const q = init(); for (const k in q) if (s.srv[k] === undefined) s.srv[k] = q[k]; s.srv.users.forEach(u => { if (!u.g) u.g = u.id === 3 ? 'g2' : 'g1'; }); return old(s); }
/* 人ごとの許可 { 人の番号: 'すべて'なら true、またはドアの番号の並び } から、同じ意味のレベルとグループを作る */
function permit(doors, by) {
  const all = {}, lv = [], ag = []; Object.keys(by).forEach(u => { const l = by[u] === true ? doors : doors.filter(d => (by[u] || []).includes(d.id)); if (l.length) (all[l.map(d => d.id).join()] = all[l.map(d => d.id).join()] || []).push(+u); });
  Object.keys(all).forEach((k, i) => { const ds = k.split(','), f = ds.length === doors.length; lv.push({ id: 'L' + (i + 1), n: f ? '社員が通るドア' : ds.map(q => doors.find(d => d.id === q).n).join('・'), items: ds.map(q => [q, 'always']) }); ag.push({ id: 'G' + (i + 1), n: f ? '社員のグループ' : 'グループ ' + (i + 1), lv: ['L' + (i + 1)], ug: [], us: all[k] }); }); return { lv, ag };
}
/* 3.0 より前の保存を直す：人ごとの権限 → グループ、ドアの火災の入力 → 火災警報、ドアの APB 1 つ → 2 種類 */
function old(s) {
  const v = s.srv, was = v.users.some(u => u.acc !== undefined), by = l => Object.fromEntries(l.map(u => [u.id, u.acc])), hs = list(s, d => d.users && d.doors), D1 = d => { if (d.apb === 'timed') { d.apb = 'none'; d.tapb = d.exit ? 'both' : 'in'; } if (d.dualG && !d.dualA) d.dualA = 'last'; };
  if (was) { if (v.acg !== true) Object.assign(v, permit(v.doors, by(v.users))); hs.forEach(m => { if (m.ac && m.ac.g) return; m.ac = Object.assign({ z: [], sch: v.sch, hols: v.hols }, m.ac, permit(m.doors, by(m.users))); }); v.users.concat(...hs.map(m => m.users)).forEach(u => { delete u.acc; }); }
  delete v.acg; v.doors.concat(...hs.map(m => m.doors)).forEach(D1);
  const conv = (doors, z, on) => { const g = {}; doors.forEach(d => { if (d.fire) { const m = on || (mOf(s, d.id) || {}).id, k = [d.fire, d.fireSw, d.fireAct, m].join(); (g[k] = g[k] || []).push(d); } }); Object.keys(g).forEach(k => { const a = g[k], d = a[0], id = 'F' + a[0].id; if (!z.some(q => q.id === id)) z.push({ id, k: 'fire', n: KIND.fire[0] + (Object.keys(g).length > 1 ? '（' + a.map(q => q.n).join('・') + '）' : ''), on: true, scope: 'local', doors: a.map(q => q.id), ins: [[d.fire, d.fireSw || 'NO']], act: d.fireAct || 'unlock' }); }); doors.forEach(d => { delete d.fire; delete d.fireSw; delete d.fireAct; }); };
  hs.forEach(m => { const F = m.doors.filter(d => d.fire).map(d => [d.id, d.fireAct !== 'lock']); m.ac = m.ac || { z: [] }; m.ac.z = m.ac.z || []; conv(m.doors, m.ac.z, m.id); F.forEach(([i, on]) => { const r = m.drt && m.drt[i], z = m.ac.z.find(q => q.k === 'fire' && q.doors.includes(i)); if (r && r.fire && z) { r.zf = { on, z: z.id }; ST(m, z.id).al = wall(s) || 1; } }); for (const i in m.drt || {}) delete m.drt[i].fire; }); conv(v.doors, v.z, ''); return s;
}
const markAll = s => { for (const k in s.srv.dev) s.srv.dirty[k] = true; }, nid = (s, p) => p + (++s.seq);
const devsOf = z => [...(z.en || []), ...(z.ex || [])], doorOf = (s, id) => s.srv.doors.find(d => d.id === id), mOf = (s, door) => { const d = doorOf(s, door), e = d && d.entry && D(s, d.entry); return e ? masterOf(s, d.entry) : null; };
/* この設定に関わる親機 */
function hosts(s, z) { const o = new Set(), a = m => m && o.add(m.id); (z.doors || []).forEach(d => a(mOf(s, d))); devsOf(z).concat(z.arm || []).forEach(d => D(s, d) && a(masterOf(s, d))); (z.ins || []).forEach(q => D(s, split(q[0])[0]) && a(masterOf(s, split(q[0])[0]))); return [...o]; }
/* ドアごとのアンチパスバックも、同じ判断を使う（SDK：ゾーン番号＝ドア番号） */
function doorZones(d) { const o = [], T = d.tapb || 'none'; if (T !== 'none') { const en = d.entry && T !== 'out' ? [d.entry] : [], ex = d.exit && T !== 'in' ? [d.exit] : []; if (en.length + ex.length) o.push({ id: 'T' + d.id, k: 'tapb', n: d.n, scope: 'local', en, ex, reset: d.apbT || 10, hard: true, by: d.tapbG ? [d.tapbG] : [], cf: 'auth', door: d.id }); } else if (/soft|hard/.test(d.apb) && d.exit && d.entry) o.push({ id: 'A' + d.id, k: 'apb', n: d.n, scope: 'local', en: [d.entry], ex: [d.exit], reset: d.apbR || 0, hard: d.apb === 'hard', by: [], cf: d.apbS && d.sen ? 'door' : 'auth', door: d.id }); return o; }
const conf = (s, mid, doors) => ({ sch: s.srv.sch, hols: s.srv.hols, lv: s.srv.lv, ag: s.srv.ag, z: s.srv.z.filter(z => z.on && !bad(s, z).length && hosts(s, z).includes(mid)).concat(...doors.map(doorZones)) });

/* ---- 設定のまちがい（1 つでもあれば、送らない） ---- */
function bad(s, z) {
  const o = [], P = t => o.push(t), en = (z.en || []).filter(i => D(s, i)), ex = (z.ex || []).filter(i => D(s, i)), ds = (z.doors || []).filter(i => doorOf(s, i)), H = hosts(s, z), loc = z.scope === 'local', nd = i => doorOf(s, i).n;
  if (/^(apb|muster|limit|roll)$/.test(z.k)) { if (!en.length) P('入室デバイスを選ぶ'); if (en.some(i => ex.includes(i))) P('同じ端末は、入室と退室の両方に使えない'); }
  if (/^(fire|lock|unlock|intr)$/.test(z.k) && !ds.length) P('ドアを選ぶ'); if (loc && H.length > 1) P('Local は、1 台の親機と、その子機だけで組む');
  if (z.k === 'fire' && !(z.ins || []).some(q => q[0])) P('火災の入力を選ぶ'); if ((z.k === 'lock' || z.k === 'unlock') && !z.sch) P('スケジュールを選ぶ'); if (z.k === 'unlock' && z.ua && !(z.by || []).length) P('開放を始められるグループを選ぶ');
  if (z.k === 'intr') { if (!(z.arm || []).length) P('警備を始める端末を選ぶ'); if (z.how !== 'card') { (z.arm || []).filter(i => D(s, i) && !LCD.includes(D(s, i).ty)).forEach(i => P(D(s, i).n + 'は画面がないので、警備カードだけ')); if (!(z.by || []).length) P('警備できるグループを選ぶ'); } ds.filter(i => !doorOf(s, i).sen).forEach(i => P(nd(i) + 'にドアセンサーがない')); }
  if (z.k === 'inter') { if (ds.length < 2 || ds.length > 4) P('ドアを 2〜4 枚選ぶ'); H.forEach(i => { if (!ty(D(s, i)).ctrl) P(D(s, i).n + 'では使えない。CoreStation につないだドアだけ'); }); ds.filter(i => !doorOf(s, i).sen).forEach(i => P(nd(i) + 'にドアセンサーがない')); s.srv.z.filter(q => q !== z && q.on && q.k !== 'fire' && ((q.doors || []).some(i => ds.includes(i)) || devsOf(q).some(i => ds.some(k => [doorOf(s, k).entry, doorOf(s, k).exit].includes(i))))).forEach(q => P('「' + q.n + '」と同じドアは使えない')); }
  if (z.k === 'limit') { en.concat(ex).filter(i => !LIMIT_OK.includes(D(s, i).ty)).forEach(i => P(D(s, i).n + 'は対応していない。FaceStation F2 か FaceStation 2 を使う')); if (s.srv.doors.some(d => d.dual && d.dual !== 'none' && [d.entry, d.exit].some(i => i && en.concat(ex).includes(i)))) P('二重認証のドアの端末は使えない'); if (z.lim && z.al1 && z.al1 >= z.lim) P('お知らせの人数は、定員より小さくする'); }
  if (z.k === 'apb' && z.cf === 'door') s.srv.doors.filter(d => devsOf(z).some(i => i === d.entry || i === d.exit) && !d.sen).forEach(d => P(d.n + 'にドアセンサーがないので、「扉が開いたとき」に数えられない'));
  if (z.k === 'muster' && !(z.by || []).length) P('集まる人のアクセスグループを選ぶ'); if (z.k === 'roll' && !(z.us || []).length) P('名簿の人を選ぶ'); return [...new Set(o)];
}
function add(s, k) {
  const z = { id: nid(s, 'Z'), k, n: KIND[k][0] + (s.srv.z.filter(q => q.k === k).length ? ' ' + (s.srv.z.filter(q => q.k === k).length + 1) : ''), on: true, scope: KIND[k][2][0] }, d0 = s.srv.doors[0], one = d0 ? [d0.id] : [];
  Object.assign(z, { apb: { en: d0 && d0.entry ? [d0.entry] : [], ex: d0 && d0.exit ? [d0.exit] : [], hard: true, reset: 0, cf: 'auth', nf: 'auth', by: [] }, fire: { doors: s.srv.doors.map(d => d.id), ins: [['', 'NO']], act: 'unlock' }, lock: { doors: one, sch: '', dir: 'in', by: [] }, unlock: { doors: one, sch: 's1', ua: false, by: [] }, intr: { doors: one, arm: d0 && d0.entry ? [d0.entry] : [], how: 'card', by: [], ad: 5, ld: 5 }, inter: { doors: s.srv.doors.slice(0, 4).map(d => d.id), occ: ['', 'NO'] }, muster: { en: [], ex: [], by: s.srv.ag.map(g => g.id), max: 0 }, limit: { en: s.srv.doors.map(d => d.entry).filter(i => D(s, i) && LIMIT_OK.includes(D(s, i).ty)), ex: s.srv.doors.map(d => d.exit).filter(i => D(s, i) && LIMIT_OK.includes(D(s, i).ty)), lim: 2, al1: 0, rst: '', nf: 'open', by: [] }, roll: { en: [], ex: [], us: s.srv.users.filter(u => !u.exp).map(u => u.id), site: false } }[k]); s.srv.z.push(z); markAll(s); return z;
}
/* ---- だれが・どこを・いつ ---- */
const inG = (cf, u, ids) => (cf.ag || []).some(g => ids.includes(g.id) && (g.us.includes(u.id) || g.ug.includes(u.g)));
function allow(cf, u, door, w) {
  const gs = ((cf || {}).ag || []).filter(g => g.us.includes(u.id) || g.ug.includes(u.g)); if (!gs.length) return { ok: false, lcd: '権限なし', why: 'の権限がない（どのアクセスグループにも入っていない）' };
  const it = cf.lv.filter(l => gs.some(g => g.lv.includes(l.id))).flatMap(l => l.items.filter(q => q[0] === door && q[1])); if (!it.length) return { ok: false, lcd: '権限なし', why: 'の権限がない（アクセスレベルに、このドアがない）' };
  return it.some(q => sched(cf, q[1], w)) ? { ok: true } : { ok: false, lcd: '時間外', why: 'を通れる時間ではない（' + [...new Set(it.map(q => schN(cf, q[1])))].join('・') + '）' };
}

/* ---- 端末（親機）の判断 ---- */
const Zs = m => (m.ac && m.ac.z) || [], ST = (m, id) => (m.zs = m.zs || {})[id] || (m.zs[id] = { u: {}, st: 'off', go: false, al: 0 });
const dirOf = (z, rd) => (z.en || []).includes(rd) ? 'in' : (z.ex || []).includes(rd) ? 'out' : '', name = z => /^[AT]D/.test(z.id) ? (z.k === 'tapb' ? '時間制限 APB' : 'ドアの APB') : z.n;
/* 最後の向きと同じ向きで認証したら違反。違反から reset 分で、その人の記録を消す */
function apbHit(z, st, uid, dir, w) { const q = st.u[uid]; if (!q) return false; if (z.k === 'tapb') { if (q[dir] !== undefined && w - q[dir] < z.reset * 60) return true; delete q[dir]; return false; } if (q.v && z.reset && w - q.v >= z.reset * 60) { delete st.u[uid]; return false; } if (q.d !== dir) return false; q.v = q.v || w; return true; }
const apbSet = (z, st, uid, dir, w) => { if (z.k === 'tapb') (st.u[uid] = st.u[uid] || {})[dir] = w; else st.u[uid] = { d: dir }; };
const apbT = (z, dir) => name(z) + ' 違反（' + (z.k === 'tapb' ? z.reset + ' 分以内に、同じ端末でもう一度' : dir === 'in' ? '出た記録がないのに、また入室' : '入った記録がないのに、また退室') + '）';
const zal = (s, m, z, t) => { ST(m, z.id).al = wall(s); dlog(s, m, z.n + '：' + t, 'al'); fl(s, '🚨', t, false, m.id); };
const lockOn = (s, m, d) => Zs(m).find(z => z.k === 'lock' && z.doors.includes(d.id) && sched(m.ac, z.sch, wall(s)));
const armed = (m, d) => Zs(m).find(z => z.k === 'intr' && z.doors.includes(d.id) && ['on', 'pre', 'alarm'].includes(ST(m, z.id).st));
/* インターロック：ほかのドアが開いているか、解錠中 */
function busy(s, m, d) { for (const z of Zs(m)) if (z.k === 'inter' && z.doors.includes(d.id)) { for (const i of z.doors) if (i !== d.id) { const o = m.doors.find(q => q.id === i); if (!o) continue; const r = RT(m)(i); if (r.opened) return o.n + 'が開いている'; if (reason(s, m, o).on) return o.n + 'が解錠中'; } } return ''; }
/* 認証でも退室ボタンでも通る関所。戻り値 no＝通さない、ask＝サーバーに聞く */
function gate(s, m, rd, u, d, dir) {
  const w = wall(s), a = armed(m, d); if (a) return { no: ['警備中', a.n + '：警備中なので通れない'], al: a };
  const l = lockOn(s, m, d); if (l && (dir === 'in' || l.dir === 'both') && !(u && inG(m.ac, u, l.by))) return { no: ['施錠時間', l.n + '：施錠の時間なので通れない'], al: l };
  const b = busy(s, m, d); if (b) return { no: ['お待ちください', 'インターロック：' + b + 'ので、開けられない'] }; const oc = dir === 'in' && Zs(m).find(z => z.k === 'inter' && z.doors.includes(d.id) && z.occ && z.occ[0] && active(nz(readIn(s, m, z.occ[0])), z.occ[1])); if (oc) return { no: ['滞在中', 'インターロック：中に人がいるので、入れない'] };
  if (!u) return {}; const soft = [];
  for (const z of Zs(m)) if ((z.k === 'apb' && z.scope === 'local') || z.k === 'tapb') { const q = dirOf(z, rd.id); if (!q || inG(m.ac, u, z.by)) continue; if (apbHit(z, ST(m, z.id), u.id, q, w)) { if (z.hard) return { no: ['APB 違反', u.n + '：' + apbT(z, q)], al: z }; soft.push([z, u.n + '：' + apbT(z, q)]); } }
  soft.forEach(q => zal(s, m, q[0], q[1] + '。記録して通す')); return { ask: Zs(m).filter(z => z.scope === 'global' && (z.k === 'apb' || z.k === 'limit') && dirOf(z, rd.id)) };
}
const nz = v => v === null ? 99 : v;
/* 通った（認証した・扉が開いた）ことを、端末の中のアンチパスバックに書く */
function mark(s, m, x, how) { for (const z of Zs(m)) if (((z.k === 'apb' && z.scope === 'local') || z.k === 'tapb') && z.cf === how) { const q = dirOf(z, x.rd); if (q) apbSet(z, ST(m, z.id), x.u, q, wall(s)); } }
/* サーバーに聞けないときの決まり */
function offline(s, m, u, l, dir) { for (const z of l) { if (inG(m.ac, u, z.by)) continue; if (z.k === 'limit') { if (dir === 'in' && z.nf === 'lock') return ['通信なし', z.n + '：サーバーに人数を聞けないので、入れない']; continue; } if (z.nf === 'lock') { zal(s, m, z, 'サーバーに聞けない。違反として記録'); return ['通信なし', z.n + '：サーバーに聞けないので、開けない']; } if (z.nf === 'log') zal(s, m, z, 'サーバーに聞けない。違反として記録し、開ける'); } return null; }
/* スケジュール開放を、対象の人の認証で始める */
function starter(s, m, u, d) { for (const z of Zs(m)) if (z.k === 'unlock' && z.ua && z.doors.includes(d.id) && !ST(m, z.id).go && sched(m.ac, z.sch, wall(s)) && inG(m.ac, u, z.by)) { ST(m, z.id).go = true; dlog(s, m, z.n + '：' + u.n + 'の認証で始まった'); } }
/* 警備の開始・解除。by は人または「警備カード」 */
function arm(s, m, z, by) {
  const st = ST(m, z.id); if (st.st === 'off') { const o = z.doors.filter(i => RT(m)(i).opened).map(i => (m.doors.find(d => d.id === i) || {}).n); if (o.length) { dlog(s, m, z.n + '：' + o.join('・') + 'が開いているので、始められない', 'ng'); return '開始できない'; } st.st = z.ad > 0 ? 'arming' : 'on'; st.t = s.t + z.ad; dlog(s, m, z.n + '：' + by + 'で警備を開始' + (z.ad > 0 ? '（' + z.ad + ' 秒後から）' : '')); fl(s, '🛡', '警備を開始', true, m.id); return '警備開始'; }
  st.st = 'off'; st.al = 0; dlog(s, m, z.n + '：' + by + 'で警備を解除'); fl(s, '🛡', '警備を解除', true, m.id); return '警備解除';
}
const armZ = (m, rd) => Zs(m).find(z => z.k === 'intr' && z.arm.includes(rd));
/* スケジュールと警備から決まる、解錠・施錠の状態。順位は 火災 > 管理者 > ここ > 解錠時間 */
function hold(s, m, d) { const a = armed(m, d); if (a) return { on: false, why: '警備中' }; return null; }
function hold2(s, m, d) { const l = lockOn(s, m, d); if (l) return { on: false, why: 'スケジュールロックの時間' }; const z = Zs(m).find(z => z.k === 'unlock' && z.doors.includes(d.id) && sched(m.ac, z.sch, wall(s)) && (!z.ua || ST(m, z.id).go)); if (z) return { on: true, why: 'スケジュール開放の時間', keep: true }; return null; }
/* 0.1 秒ごと：火災の入力、警備の遅れ、開放の終わり、答え待ち */
function tick(s, m) {
  for (const z of Zs(m)) { const st = ST(m, z.id);
    if (z.k === 'fire' && !st.al) for (const q of z.ins) if (q[0] && (split(q[0])[0] === m.id || m.sl.includes(split(q[0])[0]))) { const v = readIn(s, m, q[0]); if (v !== null && active(v, q[1])) { st.al = wall(s) || 1; dlog(s, m, z.n + '：火災の入力を検知', 'al', { k: 'fire', z: z.id }); fl(s, '🔥', z.n + '：' + (z.act === 'unlock' ? '解錠' : '施錠'), true, m.id); setFire(m, z); break; } }
    if (z.k === 'unlock' && st.go && !sched(m.ac, z.sch, wall(s))) st.go = false;
    if (z.k === 'intr') { if (st.st === 'arming' && s.t >= st.t) { const o = z.doors.some(i => RT(m)(i).opened); if (o) { st.st = 'off'; dlog(s, m, z.n + '：扉が開いたままなので、警備を始められない', 'ng'); } else { st.st = 'on'; dlog(s, m, z.n + '：警備中'); } } if (st.st === 'on' && z.doors.some(i => RT(m)(i).opened)) { st.st = z.ld > 0 ? 'pre' : 'alarm0'; st.t = s.t + z.ld; dlog(s, m, z.n + '：侵入を検知', 'al'); fl(s, '🛡', '侵入を検知', false, m.id); } if ((st.st === 'pre' && s.t >= st.t) || st.st === 'alarm0') { st.st = 'alarm'; zal(s, m, z, '侵入の警報'); } } }
}
/* そのドアに効く火災の入力 [端子, N/O・N/C, ゾーン] */
const firesOf = (l, door) => l.filter(z => z.k === 'fire' && z.on && z.doors.includes(door)).flatMap(z => z.ins.filter(q => q[0]).map(q => [q[0], q[1], z]));
const setFire = (m, z) => m.doors.filter(d => z.doors.includes(d.id)).forEach(d => { RT(m)(d.id).zf = { on: z.act === 'unlock', z: z.id }; });
/* 監視画面からの操作（Local） */
function zop(s, m, a) { const z = Zs(m).find(q => q.id === a.z); if (a.op === 'zfire') { m.doors.filter(d => a.doors.includes(d.id)).forEach(d => { RT(m)(d.id).zf = { on: a.act === 'unlock', z: a.z }; }); dlog(s, m, a.n + '：サーバーから火災の知らせ', 'al'); fl(s, '🔥', '火災の知らせ → ' + (a.act === 'unlock' ? '解錠' : '施錠'), true, m.id); return; } const st = ST(m, a.z); if (a.op === 'zclear') { st.al = 0; m.doors.forEach(d => { const r = RT(m)(d.id); if (r.zf && r.zf.z === a.z) r.zf = null; }); if (st.st === 'alarm') st.st = 'on'; dlog(s, m, '管理者の操作：警報を解除'); } if (a.op === 'zapb') { if (a.u) delete st.u[a.u]; else st.u = {}; st.al = 0; dlog(s, m, '管理者の操作：APB の記録を消した'); } if (a.op === 'zarm' && z) arm(s, m, z, '管理者'); }

/* ---- サーバーの判断（Global） ---- */
const SS = (s, id) => s.srv.zs[id] || (s.srv.zs[id] = { u: {}, b: {}, adj: 0, al: 0 }), usr = (s, id) => s.srv.users.find(u => u.id === id), gconf = s => ({ ag: s.srv.ag, lv: s.srv.lv, sch: s.srv.sch, hols: s.srv.hols });
const slog = (s, m, k) => { s.srv.log.push({ t: s.t, dev: 'srv', m, k: k || '' }); if (s.srv.log.length > 400) s.srv.log.shift(); ev(s, 'BioStar X：' + m, k); };
const count = (s, z) => Math.max(0, Object.keys(SS(s, z.id).u).length + SS(s, z.id).adj);
function judge(s, q) {
  const u = usr(s, q.u), w = wall(s); if (!u) return { ok: true }; const Z = s.srv.z.filter(z => z.on && z.scope === 'global' && dirOf(z, q.rd) && !inG(gconf(s), u, z.by || [])), apb = Z.filter(z => z.k === 'apb'), lim = Z.filter(z => z.k === 'limit'); let note = '';
  for (const z of apb) { const dir = dirOf(z, q.rd), st = SS(s, z.id); if (apbHit(z, st, u.id, dir, w)) { st.al = w; slog(s, z.n + '：' + u.n + '：' + apbT(z, dir) + (z.hard ? '' : '。記録して通す'), 'al'); if (z.hard) return { ok: false, lcd: 'APB 違反', txt: u.n + '：' + apbT(z, dir) }; note = 'soft'; } }
  for (const z of lim) if (dirOf(z, q.rd) === 'in' && z.lim > 0 && !SS(s, z.id).u[u.id] && count(s, z) >= z.lim) { slog(s, z.n + '：満員なので ' + u.n + ' を断った', 'ng'); return { ok: false, lcd: '満員', txt: z.n + '：満員（' + count(s, z) + ' / ' + z.lim + ' 人）' }; } return { ok: true, note };
}
/* 届いた記録から、いる人を数える。通信断の間の記録も、あとで届けば数える */
function tally(s, x, m) {
  if (x.k === 'fire') { const z = s.srv.z.find(q => q.id === x.z); if (!z || z.scope !== 'global') return; SS(s, z.id).al = wall(s) || 1; for (const i of hosts(s, z)) if (i !== m && D(s, i)) { const ds = z.doors.filter(d => (mOf(s, d) || {}).id === i); if (ds.length && !lanMsg(s, D(s, i), 'down', '火災', z.n, { zop: { op: 'zfire', z: z.id, doors: ds, act: z.act, n: z.n } })) slog(s, z.n + '：' + D(s, i).n + 'に知らせが届かない', 'ng'); } return; }
  const u = usr(s, x.u), w = wall(s); if (!u) return; if (x.k === 'auth') (s.srv.last = s.srv.last || {})[u.id] = { rd: x.rd, t: w };
  for (const z of s.srv.z) { const dir = z.on && z.scope === 'global' && dirOf(z, x.rd); if (!dir || x.k !== (z.k === 'apb' ? z.cf : 'auth')) continue; const st = SS(s, z.id), by = inG(gconf(s), u, z.by || []);
    if (z.k === 'apb') { if (!by) apbSet(z, st, u.id, dir, w); }
    else if (z.k === 'limit') { const t = by ? st.b : st.u, n0 = count(s, z); if (dir === 'in') t[u.id] = 1; else delete t[u.id]; const n = count(s, z); if (n > n0) { if (z.lim && n >= z.lim) slog(s, z.n + '：満員になった（' + n + ' / ' + z.lim + ' 人）', 'al'); else if (z.al1 && n >= z.al1 && n0 < z.al1) slog(s, z.n + '：' + n + ' 人になった（お知らせ）', 'al'); } }
    else if (z.k === 'muster') { if (!by) continue; if (dir === 'in') st.u[u.id] = w || 1; else delete st.u[u.id]; }
    else if (z.k === 'roll' && st.run && st.l.includes(u.id)) { if (dir === 'in') st.u[u.id] = 'd'; else delete st.u[u.id]; if (st.l.every(i => st.u[i])) slog(s, z.n + '：全員そろった'); } }
}
function serve(s) {
  const w = wall(s), pc = pcOf(s), w0 = s.srv.w0 === undefined ? w : s.srv.w0; if (!pc || !acOk(s, pc)) return; s.srv.w0 = w;
  for (const z of s.srv.z) if (z.on) { const st = SS(s, z.id);
    if (z.k === 'muster' && z.max > 0 && !st.al) for (const i in st.u) if (w - st.u[i] > z.max * 60) { st.al = w; slog(s, z.n + '：' + (usr(s, +i) || {}).n + 'が ' + z.max + ' 分を超えて滞在', 'al'); break; }
    if (z.k === 'limit' && /^\d+$/.test(z.rst) && w > w0) { const at = +z.rst * 60, n = Math.floor((w - at) / 86400), n0 = Math.floor((w0 - at) / 86400); if (n > n0 && (count(s, z) || Object.keys(st.b).length)) { reset(s, z); slog(s, z.n + '：' + hm(+z.rst) + ' になり、人数を 0 に戻した'); } } }
}
const reset = (s, z) => { const st = SS(s, z.id); st.u = {}; st.b = {}; st.adj = 0; };
/* 監視画面からの操作。Global はサーバーの中で、Local は端末へ送って行う */
function op(s, id, o, a) {
  const z = s.srv.z.find(q => q.id === id) || s.srv.doors.flatMap(doorZones).find(q => q.id === id); if (!z) return 'その設定がない'; const st = SS(s, z.id), send = (k, x) => { const H = z.door ? [(mOf(s, z.door) || {}).id].filter(Boolean) : hosts(s, z), l = H.filter(i => !lanMsg(s, D(s, i), 'down', { zclear: '警報を解除', zapb: 'APB 解除', zarm: '警備' }[k], z.n, { zop: Object.assign({ op: k, z: z.id }, x) })); return l.length ? l.map(i => D(s, i).n).join('・') + 'と通信できない' : ''; };
  if (o === 'clear') { st.al = 0; return z.scope === 'global' && z.k !== 'fire' ? '' : send('zclear'); } if (o === 'apb') { if (z.scope === 'global') { if (a) delete st.u[a]; else st.u = {}; st.al = 0; slog(s, z.n + '：APB の記録を消した'); return ''; } return send('zapb', { u: a }); }
  if (o === 'arm') return send('zarm'); if (o === 'plus') { st.adj++; return ''; } if (o === 'minus') { if (count(s, z) > 0) st.adj--; return ''; } if (o === 'reset') { reset(s, z); slog(s, z.n + '：人数を 0 に戻した'); return ''; }
  if (o === 'start') { const l = roster(s, z); if (!l.length) return '確認する人がいない'; st.run = true; st.l = l; st.u = {}; slog(s, z.n + '：出席確認を開始（' + l.length + ' 人）'); return ''; } if (o === 'end') { st.run = false; slog(s, z.n + '：出席確認を終了（' + Object.keys(st.u).length + ' / ' + (st.l || []).length + ' 人）'); return ''; } if (o === 'hand') { if (st.u[a]) delete st.u[a]; else st.u[a] = 'm'; return ''; } return '';
}
/* 現場にいる人だけ：過去 7 日の、現場の最後の認証が「入室」の人 */
const roster = (s, z) => z.us.filter(i => { if (!z.site) return true; const q = (s.srv.last || {})[i]; return q && wall(s) - q.t < 7 * 86400 && s.srv.doors.some(d => d.entry === q.rd); });
/* 設定を消した・変えたときに、参照を片づける */
function clean(s) { const v = s.srv, dv = i => !!D(s, i), dr = i => !!doorOf(s, i), ag = i => v.ag.some(g => g.id === i); v.lv.forEach(l => { l.items = l.items.filter(q => dr(q[0])); }); v.ag.forEach(g => { g.lv = g.lv.filter(i => v.lv.some(l => l.id === i)); g.ug = g.ug.filter(i => v.ug.some(q => q.id === i)); }); v.z.forEach(z => { for (const k of ['en', 'ex', 'arm']) if (z[k]) z[k] = z[k].filter(dv); if (z.doors) z.doors = z.doors.filter(dr); if (z.by) z.by = z.by.filter(ag); if (z.ins) z.ins = z.ins.map(q => dv(split(q[0])[0]) ? q : ['', q[1]]); if (z.occ && !dv(split(z.occ[0])[0])) z.occ[0] = ''; }); }
/* 端末が知っている状態。通信できないときは null */
function look(s, z) { if (z.scope === 'global' && z.k !== 'fire') return SS(s, z.id); const m = D(s, z.door ? (mOf(s, z.door) || {}).id : hosts(s, z)[0]); return m && online(s, m) && Zs(m).some(q => q.id === z.id) ? ST(m, z.id) : null; }
return { KIND, SEQ, WD, LCD, LIMIT_OK, wall, clock, setClock, skip, sched, schN, ptxt, hm, init, fill, markAll, nid, hosts, doorZones, conf, bad, add, permit, firesOf, inG, allow, gate, mark, offline, starter, arm, armZ, hold, hold2, tick, zop, judge, tally, serve, op, count, roster, clean, look, dirOf, SS, ST, mOf, zal };
});
