'use strict';
/* 学習用プリセット（SPEC §3.3）。文中の [[用語ID|表示]] は辞典へのリンクになる。 */
(function () {
  const { ip2n, isLL, netOf, n2ip } = NL.u;
  const S = NL.S;

  // ---------- 共通の部品 ----------
  const PLACES = {
    entrance: { id: 'entrance', name: '正面入口', x: 24, y: 56, w: 300, h: 200 },
    panel: { id: 'panel', name: '制御盤', x: 24, y: 276, w: 300, h: 200 },
    pole: { id: 'pole', name: '駐車場ポール', x: 24, y: 496, w: 300, h: 236 },
    rack: { id: 'rack', name: '事務所ラック', x: 470, y: 56, w: 352, h: 676 },
    cloud: { id: 'cloud', name: 'クラウド側', x: 852, y: 8, w: 420, h: 744, cloud: true },
  };
  const DISTS = { 'rack|entrance': 35, 'rack|panel': 20, 'rack|pole': 150, 'entrance|panel': 40, 'entrance|pole': 120, 'panel|pole': 140 };
  function site(ids) {
    NL.places = ids.map((k) => Object.assign({}, PLACES[k])).concat([Object.assign({}, PLACES.cloud)]);
    NL.dists = Object.assign({}, DISTS);
    NL.places.forEach((p) => { if (p.id !== 'rack' && !p.cloud) p.dist = NL.dists['rack|' + p.id]; });
  }
  const mk = (item, x, y, o = {}) => NL.add(NL.ITEMS[item].type, Object.assign({ item, x, y }, o));
  const wire = (a, b, kind = 'utp', plugged = true, pa, pb) => {
    const r = NL.connect(a, b, kind, plugged, pa, pb);
    if (r && r.err) console.error('preset wiring', r.err);
    return r;
  };
  const inv = (list) => { NL.inv = list.map((e) => Object.assign({ key: e.item }, e)); };
  // 通信事業者・クラウド事業者の設備（固定）
  function provider(o = {}) {
    const onu = NL.add('onu', { item: 'onu', name: 'ONU', x: 748, y: 120, fixed: true, place: 'rack' });
    const gw = NL.add('cloudgw', { name: 'クラウド側GW', x: 1000, y: 120, fixed: true, place: 'cloud', ifs: [{ ip: '203.0.113.1', mask: '255.255.255.252' }, { ip: '198.51.100.1', mask: '255.255.255.0' }] });
    NL.connect(onu, gw, 'carrier', true, 1, 0, { fixed: true });
    const csw = NL.add('switch', { name: 'クラウド内スイッチ', x: 1060, y: 350, fixed: true, place: 'cloud', ports: 4 });
    NL.connect(gw, csw, 'dc', true, 1, null, { fixed: true });
    const out = { onu, gw, csw };
    if (o.mgmt) {
      out.mgmt = NL.add('mgmt', { name: '管理サーバ', x: 990, y: 560, fixed: true, place: 'cloud', cfg: { mode: 'static', ip: '198.51.100.10', mask: '255.255.255.0', gw: '198.51.100.1' } });
      NL.connect(out.mgmt, csw, 'dc', true, null, null, { fixed: true });
    }
    if (o.sntp) {
      out.csntp = NL.add('sntp', { name: 'クラウドSNTPサーバ', x: 1150, y: 640, fixed: true, place: 'cloud', stratum: 2, refId: '上位NTP', cfg: { mode: 'static', ip: '198.51.100.123', mask: '255.255.255.0', gw: '198.51.100.1' } });
      NL.connect(out.csntp, csw, 'dc', true, null, null, { fixed: true });
    }
    return out;
  }
  const ROUTER_PRESET = (o = {}) => ({
    name: '拠点ルータ', nat: true,
    ifs: [{ ip: '192.168.10.1', mask: '255.255.255.0', nat: 'inside' }, { ip: '203.0.113.2', mask: '255.255.255.252', nat: 'outside' }],
    routes: o.noDefault ? [] : [{ dst: '0.0.0.0', mask: '0.0.0.0', nh: '203.0.113.1' }],
    fw: o.fw || [], dhcp: o.dhcp,
  });
  const st = (ip, gw, extra) => Object.assign({ mode: 'static', ip, mask: '255.255.255.0', gw: gw || '' }, extra || {});

  // ---------- 判定の道具 ----------
  const devs = (items) => S.devs.filter((d) => [].concat(items).includes(d.item));
  const at = (items, place) => devs(items).filter((d) => { const p = NL.placeOf(d); return p && p.id === place; });
  const first = (items, place) => (place ? at(items, place) : devs(items))[0];
  const peers = (d) => d.ports.filter((p) => p.link && NL.linkUp(p.link)).map((p) => (p.link.a.dev === d ? p.link.b.dev : p.link.a.dev));
  const linkedTo = (d, items) => !!d && peers(d).some((x) => [].concat(items).includes(x.item));
  const pinged = (src, ip) => !!src && !!S.flags['ping:' + src.id + '>' + ip2n(ip)];
  const pingFailed = (src, ip) => !!src && !!S.flags['pingfail:' + src.id + '>' + ip2n(ip)];
  const isStatic = (h, ip) => !!h && h.src === 'static' && h.ip === ip2n(ip) && h.prefix === 24;
  const synced = (h) => !!h && NL.isSynced(h);
  const inspected = (d) => !!d && !!S.flags['inspect:' + d.id];
  const SWITCHES = ['switch', 'poesw'];
  const fiberUp = (a, b) => !!a && !!b && S.links.some((l) => (l.kind === 'mmf' || l.kind === 'smf') && NL.linkUp(l) && ((l.a.dev === a && l.b.dev === b) || (l.a.dev === b && l.b.dev === a)));
  const sameModules = (sw, mc) => {
    if (!sw || !mc) return false;
    const m = mc.ports[0].sfp;
    return !!m && sw.ports.some((p) => p.kind === 'sfp' && p.sfp === m);
  };

  // ---------- 無限モードの問題づくり（SPEC §3.7） ----------
  // 再現できるように、問題番号（シード）から擬似乱数を作る
  const rng32 = (seed) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  NL.endless = NL.endless || { seed: 0, faults: [] };
  NL.endless.newSeed = () => 1000 + Math.floor(Math.random() * 9000);
  const INF_DOCS = [
    { t: 'あるべき設定（設計書）', head: ['機器', 'アドレス・設定'], rows: [
      ['拠点ルータ', 'LAN 192.168.10.1/24 ／ WAN 203.0.113.2/30（事業者側 203.0.113.1）'],
      ['拠点ルータの経路', 'デフォルトルート 0.0.0.0/0 → ネクストホップ 203.0.113.1'],
      ['拠点ルータの機能', 'NAT 有効 ／ ファイアウォールのルールなし ／ DHCP サーバ有効（NTP サーバのオプション 192.168.10.5）'],
      ['カメラA', '192.168.10.11/24（固定）・SNTP サーバ 192.168.10.5'],
      ['カメラB', 'DHCP で取得（アドレスと SNTP サーバをルータから受け取る）・光ファイバー経由'],
      ['制御コントローラ', '192.168.10.20/24（固定）・SNTP サーバ 192.168.10.5・管理サーバ 198.51.100.10（TCP 443）'],
      ['オンプレ SNTP サーバ', '192.168.10.5/24（UDP 123 で待ち受け）'],
      ['全機器のゲートウェイ', '192.168.10.1'],
    ] },
    { t: '切り分けの手順書', head: ['順番', '確かめること'], rows: [['①', 'ランプ・ケーブル・ポートの有効／無効'], ['②', 'IP アドレス・マスク'], ['③', 'ゲートウェイ・SNTP サーバの設定'], ['④', 'ルータの経路・NAT・ファイアウォール・DHCP'], ['⑤', 'ポート（待ち受け）']] },
  ];
  // 障害の一覧。aff は症状（A=カメラA の時刻／B=カメラB の時刻／C=コントローラの時刻／S=管理サーバへの定期通信）
  const nmd = (n) => S.devs.find((d) => d.name === n);
  const cfgIs = (d, k, v) => !!d && ip2n(String(d.cfg[k] || '').trim()) === ip2n(v);
  const linkOk = (d) => !!d && d.ports.some((p) => p.link && NL.linkUp(p.link));
  const FAULTS = [
    { id: 'a_cable', aff: 'A', t: () => 'カメラA のケーブルが抜けていた', fix: 'カメラA とスイッチの間のケーブルをタップし、「挿す」を押します。', ok: () => linkOk(nmd('カメラA')) },
    { id: 'a_ip', aff: 'A', t: (v) => `カメラA の IP アドレスが ${v.aip} になっていた（別のネットワーク）`, fix: 'カメラA を選び、IP アドレスを設計書のとおり 192.168.10.11 にして「設定を適用」を押します。', ok: () => cfgIs(nmd('カメラA'), 'ip', '192.168.10.11') },
    { id: 'a_sntp', aff: 'A', t: (v) => `カメラA の SNTP サーバが ${v.asntp} になっていた`, fix: 'カメラA を選び、SNTP サーバを 192.168.10.5 にして「設定を適用」を押します。', ok: () => cfgIs(nmd('カメラA'), 'sntp', '192.168.10.5') },
    { id: 'c_gw', aff: 'S', t: (v) => `制御コントローラのゲートウェイが ${v.cgw} になっていた`, fix: '制御コントローラを選び、デフォルトGW を 192.168.10.1 にして「設定を適用」を押します。', ok: () => cfgIs(nmd('制御コントローラ'), 'gw', '192.168.10.1') },
    { id: 'c_port', aff: 'CS', t: () => '制御コントローラがつながるスイッチのポートが「無効」になっていた', fix: 'PoEスイッチ1 を選び、ポートの一覧で制御コントローラのつながるポートを「有効化」します。', ok: () => linkOk(nmd('制御コントローラ')) },
    { id: 'fiber', aff: 'B', t: () => 'スイッチとメディアコンバータの間の光ファイバーが抜けていた', fix: 'PoEスイッチ1 とメディアコンバータ1 の間の光ファイバーをタップし、「挿す」を押します。', ok: () => { const m = nmd('メディアコンバータ1'); return !!m && linkedTo(m, ['poesw', 'switch']); } },
    { id: 'r_def', aff: 'S', t: () => '拠点ルータにデフォルトルートがなかった', fix: '拠点ルータを選び、「経路を追加」に 宛先ネットワーク 0.0.0.0・マスク /0・ネクストホップ 203.0.113.1 を入れて「追加」を押します。', ok: () => !!nmd('拠点ルータ') && nmd('拠点ルータ').hasDefault('203.0.113.1') },
    { id: 'r_fw', aff: 'S', t: () => '拠点ルータのファイアウォールに TCP 443 を遮断（DROP）するルールがあった', fix: '拠点ルータを選び、ファイアウォールの TCP 443・DROP のルールを「削除」します。', ok: () => { const r = nmd('拠点ルータ'); return !!r && !r.fw.rules.some((x) => x.action === 'DROP' && x.proto === 'tcp' && +x.port === 443); } },
    { id: 'r_nat', aff: 'S', t: () => '拠点ルータの NAT が無効になっていた（送信元がプライベートアドレスのまま外へ出ていた）', fix: '拠点ルータを選び、NAT（NAPT）の「内側→外側の通信で送信元をWAN側アドレスに変換する」にチェックを入れます。', ok: () => !!nmd('拠点ルータ') && nmd('拠点ルータ').nat.on },
    { id: 'r_wan', aff: 'S', t: () => '拠点ルータの WAN 側のケーブル（ONU との間）が抜けていた', fix: '拠点ルータと ONU の間のケーブルをタップし、「挿す」を押します。', ok: () => !!nmd('拠点ルータ') && nmd('拠点ルータ').portUp(1) },
    { id: 'r_dhcp', aff: 'B', t: () => '拠点ルータの DHCP サーバが無効だった（カメラB が 169.254 になっていた）', fix: '拠点ルータを選び、「DHCP サーバ機能を有効にする」にチェックを入れます。次にカメラB を選び、「DHCP を今すぐ再取得」を押します。', ok: () => !!nmd('拠点ルータ') && nmd('拠点ルータ').dhcp.on },
    { id: 'r_dntp', aff: 'B', t: (v) => `拠点ルータの DHCP で配る NTP サーバが ${v.dntp} になっていた`, fix: '拠点ルータを選び、DHCP サーバの「NTPサーバ（オプション42）」を 192.168.10.5 にします。次にカメラB を選び、「DHCP を今すぐ再取得」を押して、新しい設定を受け取らせます。', ok: () => { const r = nmd('拠点ルータ'); return !!r && ip2n(String(r.dhcp.ntp || '').trim()) === ip2n('192.168.10.5'); } },
    { id: 'n_closed', aff: 'ABC', t: () => 'SNTP サーバが UDP 123 で待ち受けていなかった（CLOSED）', fix: 'オンプレSNTPサーバを選び、「ポート番号（待ち受け状態）」の UDP 123 を OPEN にします。', ok: () => !!nmd('オンプレSNTPサーバ') && nmd('オンプレSNTPサーバ').svc['udp/123'] === 'open' },
    { id: 'n_cable', aff: 'ABC', t: () => 'SNTP サーバのケーブルが抜けていた', fix: 'オンプレSNTPサーバとスイッチの間のケーブルをタップし、「挿す」を押します。', ok: () => linkOk(nmd('オンプレSNTPサーバ')) },
    { id: 'n_ip', aff: 'ABC', t: (v) => `SNTP サーバの IP アドレスが ${v.nip} になっていた`, fix: 'オンプレSNTPサーバを選び、IP アドレスを設計書のとおり 192.168.10.5 にして「設定を適用」を押します。', ok: () => cfgIs(nmd('オンプレSNTPサーバ'), 'ip', '192.168.10.5') },
  ];
  NL.endless.FAULTS = FAULTS;
  function buildEndless(sc) {
    const E = NL.endless;
    if (!E.seed) E.seed = E.newSeed();
    const R = rng32(E.seed), pick = (a) => a[Math.floor(R() * a.length)];
    // 障害の数（2〜4）と種類をシードから決める
    const pool = FAULTS.slice();
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    const n = 2 + Math.floor(R() * 3);
    const F = new Set(E.force || pool.slice(0, n).map((f) => f.id)); // E.force はテスト用（障害を指定する）
    const v = { aip: pick(['192.168.11.11', '192.168.1.11', '10.0.10.11']), asntp: pick(['192.168.10.50', '192.168.10.55', '192.168.10.1']), cgw: pick(['192.168.10.2', '192.168.10.254', '192.168.1.1']), dntp: pick(['192.168.10.50', '192.168.10.15']), nip: pick(['192.168.10.15', '192.168.10.50']) };
    E.faults = FAULTS.filter((f) => F.has(f.id)).map((f) => ({ id: f.id, aff: f.aff, t: f.t(v), fix: f.fix, ok: f.ok }));
    // 拠点の構成（Step 6 と同じ配置）
    site(['entrance', 'panel', 'pole', 'rack']);
    const sw = mk('poesw', 620, 430, { name: 'PoEスイッチ1' });
    sw.ports[8].sfp = 'sx';
    const camA = mk('camera', 170, 150, { name: 'カメラA', clock: '1970', cfg: st(F.has('a_ip') ? v.aip : '192.168.10.11', '192.168.10.1', { sntp: F.has('a_sntp') ? v.asntp : '192.168.10.5' }) });
    const ctl = mk('controller', 170, 370, { name: '制御コントローラ', skew: 6 * 60000, cfg: st('192.168.10.20', F.has('c_gw') ? v.cgw : '192.168.10.1', { sntp: '192.168.10.5', mgmt: '198.51.100.10' }) });
    const mc = mk('mc', 240, 560, { name: 'メディアコンバータ1' });
    mc.ports[0].sfp = 'sx';
    const camB = mk('camera', 110, 660, { name: 'カメラB', clock: '1970', cfg: { mode: 'dhcp', mask: '255.255.255.0', sntp: '' } });
    const ntp = mk('sntp', 640, 640, { name: 'オンプレSNTPサーバ', stratum: 1, refId: 'GPS', svc: { 'udp/123': F.has('n_closed') ? 'closed' : 'open' }, cfg: st(F.has('n_ip') ? v.nip : '192.168.10.5', '192.168.10.1') });
    const p = provider({ mgmt: true });
    const rt = mk('router', 590, 150, ROUTER_PRESET({ noDefault: F.has('r_def'), fw: F.has('r_fw') ? [{ proto: 'tcp', port: 443, action: 'DROP' }] : [], dhcp: { on: !F.has('r_dhcp'), ntp: F.has('r_dntp') ? v.dntp : '192.168.10.5' } }));
    if (F.has('r_nat')) rt.nat.on = false;
    wire(camA, sw, 'utp', !F.has('a_cable'));
    wire(ctl, sw); wire(ntp, sw, 'utp', !F.has('n_cable'));
    wire(sw, mc, 'mmf', !F.has('fiber'), 8, 0);
    wire(camB, mc);
    wire(rt, sw); wire(rt, p.onu, 'utp', !F.has('r_wan'));
    if (F.has('c_port')) { const k = sw.ports.findIndex((x) => x.link && (x.link.a.dev === ctl || x.link.b.dev === ctl)); if (k >= 0) NL.setAdmin(sw, k, false); }
    inv([{ item: 'utp', n: 2 }, { item: 'camera', n: 1, note: '交換用' }]);
    // 報告（症状）と条件
    const has = (c) => E.faults.some((f) => f.aff.includes(c));
    const rep = [];
    const tm = ['A', 'B', 'C'].filter(has).map((c) => ({ A: 'カメラA', B: 'カメラB', C: '制御コントローラ' })[c]);
    if (tm.length) rep.push(`「${tm.join('・')}の時刻が合わない」`);
    if (has('S')) rep.push('「コントローラの状態がクラウドに上がらない」');
    sc.situation = `引き渡し前の点検で、${rep.join('、')}と報告されました。設計書（手元の資料）と見比べながら機器を調べ、すべて直します。`;
    sc.conditions = [`障害は ${E.faults.length} つあります。どれも設定か配線の問題で、機器の故障ではありません。`, 'あるべき設定は「手元の資料」の設計書のとおりです。', `問題番号 #${E.seed}。「最初から」で同じ問題をやり直せます。`];
  }
  function endlessGoals() {
    const E = NL.endless, fs = E.faults || [];
    if (!fs.length) return [];
    const has = (c) => fs.some((f) => f.aff.includes(c));
    const goals = [];
    const tm = [['A', 'カメラA'], ['B', 'カメラB'], ['C', '制御コントローラ']].filter(([c]) => has(c));
    if (tm.length) goals.push({ t: '報告：' + tm.map((x) => x[1]).join('・') + ' の時刻が合わない', subs: tm.map(([, n]) => [`${n} が同期済になる`, () => synced(nmd(n))]), hints: [
      '何台も同じ症状なら共通の部分（時刻サーバ）を、1 台だけなら、その機器の配線・アドレス・設定を疑います。機器を選んで「今すぐ同期」を押し、ログでどこで止まるかを見ましょう。',
      '設計書と見比べる場所：ケーブルとランプ → IP アドレス → SNTP サーバの設定 → 時刻サーバの待ち受け（UDP 123）。DHCP の機器は、ルータの DHCP サーバと、そこで配る NTP サーバも確かめます。',
    ] });
    if (has('S')) goals.push({ t: '報告：コントローラの状態がクラウドに上がらない', subs: [['制御コントローラ → 管理サーバ（TCP 443）へ届く', () => { const c = nmd('制御コントローラ'); return !!c && !!S.flags['status:' + c.id] && !!c.mgmtOk; }]], hints: [
      'コントローラから管理サーバ（198.51.100.10）へ Ping し、「今すぐ送信」も押して、ログでどこで止まるかを見ます。端末の中・ルータ・ルータより先のどこで止まるかで切り分けます。',
      '設計書と見比べる場所：コントローラのゲートウェイ → ルータの経路・NAT・ファイアウォール → WAN 側のケーブル。Ping は通るのに定期通信（TCP 443）だけ失敗するなら、ポートの遮断を疑います。',
    ] });
    goals.push({ t: '見つけて直した障害', found: true, subs: fs.map((f) => [f.t, f.ok, f.fix]) });
    return goals;
  }

  const SC = (NL.SCENARIOS = [
    {
      id: 's1', title: 'Step 1：現場機器の初期キッティング（リンクローカルとL2疎通）',
      situation: '新しく建てた倉庫の事務所です。まだルータも DHCP サーバもありません。引き渡しの前に、カメラと制御コントローラが同じ LAN の中で通信できるかを、キッティング用のノートPCで確かめます。',
      conditions: [
        '機器はすべて工場出荷時の状態で、IP アドレスは「自動取得（[[dhcp|DHCP]]）」の設定です。',
        'この現場には DHCP サーバがありません。',
        '[[camera|カメラ]]は [[poe|PoE]]（802.3af）で電気を受け取る機器です。電源アダプタはありません。',
        '使える部材はインベントリにあるものだけです。LAN ケーブルは 1 区間 100 m までです。',
      ],
      docs: [{ t: '設置場所の指示', head: ['機器', '設置場所', '事務所ラックからの距離'], rows: [['固定カメラ', '正面入口', '35 m'], ['制御コントローラ', '制御盤', '20 m'], ['スイッチ・ノートPC', '事務所ラック', '—']] }],
      layers: ['phys', 'addr', 'l2'],
      build() {
        site(['entrance', 'panel', 'pole', 'rack']);
        inv([{ item: 'laptop', n: 1 }, { item: 'camera', n: 1 }, { item: 'controller', n: 1 }, { item: 'switch', n: 1 }, { item: 'poesw', n: 1 }, { item: 'injector', n: 1 }, { item: 'utp', n: 5 }]);
      },
      goals: () => [
        { t: '3 台が同じ LAN につながる', subs: [
          ['スイッチ・カメラ・制御コントローラ・ノートPCが、指示どおりの場所にある', () => at(SWITCHES, 'rack').length > 0 && at('camera', 'entrance').length > 0 && at('controller', 'panel').length > 0 && at('laptop', 'rack').length > 0],
          ['ノートPCと制御コントローラが、スイッチとリンクアップしている', () => linkedTo(first('laptop'), SWITCHES) && linkedTo(first('controller'), SWITCHES)],
          ['カメラが起動して、リンクアップしている', () => { const c = first('camera'); return !!c && c.up; }],
        ], hints: [
          '設置場所は「手元の資料」の表のとおりです。インベントリのカードを押すと、部材の仕様が表示されます。',
          'カメラは PoE で電気を受け取ります。つなぐスイッチが PoE に対応しているか、仕様を確かめましょう。',
          'PoE スイッチにつなぐか、PoE 非対応のスイッチなら「スイッチ → インジェクタの IN」「インジェクタの OUT → カメラ」の順につなぎます。',
        ] },
        { t: '3 台のアドレスが決まり、スイッチが 3 台を覚える', subs: [
          ['3 台がそれぞれ、通信に使える IP アドレスを持っている', () => ['laptop', 'camera', 'controller'].every((i) => { const d = first(i); return d && d.src === 'linklocal'; })],
          ['スイッチの[[mac-table|MACアドレステーブル]]に 3 台分が学習されている', () => devs(SWITCHES).some((s) => s.mt.size >= 3)],
        ], hints: [
          'DHCP サーバがないとき、機器は自分でアドレスを決めます（レッスン 7）。少し待つと、機器の下のアドレス表示が変わります。',
          'スイッチは、届いたフレームの送信元 MAC アドレスを覚えます。機器がアドレスを確かめるときに流す ARP でも学習されます。',
          '3 台に [[linklocal|リンクローカルアドレス]]（169.254.x.x）が付けば正常です。スイッチを選ぶと MAC アドレステーブルが見られます。',
        ] },
        { t: 'ノートPCからカメラに届くことを確かめる', subs: [
          ['ノートPCからカメラへの [[ping|Ping]] が成功する', () => { const c = first('camera'); return !!c && !!c.ip && pinged(first('laptop'), n2ip(c.ip)); }],
        ], hints: [
          '宛先はカメラのアドレスです。カメラを選ぶと、いまの IP アドレスが見られます。',
          'ノートPCを選び、「通信テスト」から Ping を送ります。',
          'カメラの 169.254.x.x を、ノートPCの通信テストの宛先に入れて「Ping」を押します。',
        ] },
      ],
    },
    {
      id: 's2', title: 'Step 2：固定IP設定とサブネットの壁／遠い場所への光配線',
      situation: 'Step 1 の現場で、運用に使う決まったアドレス（[[static|固定IP]]）を機器に設定します。あわせて、150 m 離れた駐車場ポールに中古のカメラを 1 台増設します。',
      conditions: [
        'この現場の LAN は 192.168.10.0/24 です。アドレスは「手元の資料」の割り当て表に従います。',
        '駐車場ポールは事務所ラックから 150 m 離れています。',
        '増設するカメラB は中古品で、前の現場の設定 192.168.20.12/24 が残っています。',
        'カメラB も PoE（802.3af）で電気を受け取る機器です。',
      ],
      docs: [{ t: 'アドレス割り当て表', head: ['機器', 'IP アドレス／マスク', '備考'], rows: [['カメラA', '192.168.10.11/24', '正面入口'], ['カメラB', '192.168.10.12/24', '駐車場ポール（増設）'], ['制御コントローラ', '192.168.10.20/24', '制御盤'], ['ノートPC1', '192.168.10.100/24', '設定済み']] }],
      layers: ['phys', 'addr'],
      howto: ['SFP モジュールは、スイッチやメディアコンバータを選び、設定欄の「物理ポート（L1）」の SFP スロットで選んで挿します。'],
      build() {
        site(['entrance', 'panel', 'pole', 'rack']);
        const sw = mk('poesw', 620, 400, { name: 'PoEスイッチ1' });
        const lap = mk('laptop', 600, 640, { name: 'ノートPC1', cfg: st('192.168.10.100') });
        const cam = mk('camera', 170, 150, { name: 'カメラA', clock: '1970' });
        const ctl = mk('controller', 170, 370, { name: '制御コントローラ', skew: 7 * 60000 });
        [lap, cam, ctl].forEach((d) => wire(d, sw));
        inv([
          { item: 'camera', n: 1, preset: { name: 'カメラB', clock: '1970', cfg: st('192.168.20.12') }, note: '中古品：前の現場の設定 192.168.20.12/24 が残っている' },
          { item: 'mc', n: 1 }, { item: 'sfp-sx', n: 2 }, { item: 'sfp-lx', n: 2 }, { item: 'mmf', n: 1 }, { item: 'smf', n: 1 }, { item: 'utp', n: 3 },
        ]);
      },
      goals: () => {
        const cam = () => S.devs.find((d) => d.name === 'カメラA');
        const ctl = () => S.devs.find((d) => d.name === '制御コントローラ');
        const poleCam = () => first('camera', 'pole');
        const mc = () => first('mc', 'pole');
        return [
          { t: '今ある機器を運用のアドレスにする', subs: [
            ['カメラA が割り当て表のアドレスで動いている', () => isStatic(cam(), '192.168.10.11')],
            ['制御コントローラが割り当て表のアドレスで動いている', () => isStatic(ctl(), '192.168.10.20')],
          ], hints: [
            '機器を選ぶと、設定欄に「IPアドレス設定（L3）」があります。',
            '「固定IP」を選び、IP アドレスと[[subnetmask|サブネットマスク]]を入れて適用します。/24 は 255.255.255.0 のことです。',
            'カメラA は 192.168.10.11、制御コントローラは 192.168.10.20。マスクはどちらも 255.255.255.0（/24）です。',
          ] },
          { t: '駐車場ポールのカメラB を起動してつなぐ', subs: [
            ['カメラB が駐車場ポールにある', () => !!poleCam()],
            ['事務所ラックと駐車場ポールの間がリンクアップしている', () => fiberUp(first('poesw'), mc())],
            ['カメラB が起動して、リンクアップしている', () => { const c = poleCam(); return !!c && c.up && linkedTo(c, 'mc'); }],
          ], hints: [
            '150 m は、LAN ケーブルの上限（100 m）を超えます。[[fiber|光ファイバー]]と、その両端に挿す[[sfp|SFPモジュール]]が必要です（レッスン 1）。',
            'ポール側には、光を LAN に変えて PoE で給電できる[[mc|メディアコンバータ]]を置きます。両端のモジュールは同じ種類にします。',
            'スイッチの S1 とメディアコンバータの SFP に同じモジュール（SX どうし＋マルチモード、または LX どうし＋シングルモード）を挿して光ファイバーでつなぎ、カメラB をメディアコンバータの LAN につなぎます。',
          ] },
          { t: 'ノートPCからカメラB に届く', subs: [
            ['ノートPCからカメラB（割り当て表のアドレス）への Ping が成功する', () => isStatic(poleCam(), '192.168.10.12') && pinged(first('laptop'), '192.168.10.12')],
          ], hints: [
            'まず、カメラB のいまのアドレスに Ping してみて、結果を見ましょう。',
            'カメラB のアドレスとノートPCのアドレスの[[netpart|ネットワーク部]]を比べます。違うと、同じスイッチにいても直接は通信できません。',
            'カメラB を固定IP 192.168.10.12/24 に直してから、ノートPCで 192.168.10.12 に Ping します。',
          ] },
        ];
      },
    },
    {
      id: 's3', title: 'Step 3：デフォルトゲートウェイとデフォルトルート（0.0.0.0/0）',
      situation: '制御コントローラは、クラウドの管理サーバへ定期的に状態を送る設定になっています。ところがこの拠点にはまだインターネットへの出口がなく、届いていません。拠点ルータを設置して、届くようにします。',
      conditions: [
        '通信事業者の [[onu|ONU]] は事務所ラックに設置済みです（🔒 変更できません）。',
        'インベントリの[[router|拠点ルータ]]は設定済みです：LAN 側 192.168.10.1/24、WAN 側 203.0.113.2/30、[[nat|NAT]] 有効。経路は、直接つながっている 2 つのネットワークの分しか登録されていません。',
        '通信事業者から、WAN 側でつながる相手（事業者側の機器）は 203.0.113.1 と伝えられています。',
      ],
      docs: [{ t: 'ネットワークの資料', head: ['場所', 'アドレス'], rows: [['拠点 LAN', '192.168.10.0/24'], ['拠点ルータ（LAN 側）', '192.168.10.1'], ['拠点ルータ（WAN 側）', '203.0.113.2/30'], ['事業者側の機器（拠点ルータの WAN 側とつながる相手）', '203.0.113.1'], ['制御コントローラ', '192.168.10.20/24'], ['管理サーバ（クラウド）', '198.51.100.10']], note: 'インターネットへ出るパケットは、拠点ルータから事業者側の機器へ渡します。203.0.113.2/30 と 203.0.113.1 は同じ 203.0.113.0/30 のネットワークです。203.0.113.0/24 と 198.51.100.0/24 は、説明用に予約された例示のアドレスです（RFC 5737）。実際の現場では通信事業者やクラウド事業者から割り当てられたアドレスを使います。' }],
      layers: ['phys', 'addr'],
      build() {
        site(['entrance', 'panel', 'pole', 'rack']);
        const sw = mk('poesw', 620, 420, { name: 'PoEスイッチ1' });
        const cam = mk('camera', 170, 150, { name: 'カメラA', clock: '1970', cfg: st('192.168.10.11', '192.168.10.1') });
        const ctl = mk('controller', 170, 370, { name: '制御コントローラ', skew: 7 * 60000, cfg: st('192.168.10.20', '', { mgmt: '198.51.100.10' }) });
        [cam, ctl].forEach((d) => wire(d, sw));
        provider({ mgmt: true });
        inv([{ item: 'router', n: 1, preset: ROUTER_PRESET({ noDefault: true }), note: '設定済み：LAN 192.168.10.1/24・WAN 203.0.113.2/30・NAT 有効・デフォルトルートなし' }, { item: 'utp', n: 3 }, { item: 'switch', n: 1 }]);
      },
      goals: () => {
        const ctl = () => S.devs.find((d) => d.name === '制御コントローラ');
        const rt = () => first('router');
        return [
          { t: 'ルータを拠点 LAN と事業者回線の間に入れる', subs: [
            ['拠点ルータが事務所ラックにあり、LAN 側がスイッチとリンクアップしている', () => { const r = first('router', 'rack'); return !!r && r.portUp(0) && linkedTo(r, SWITCHES); }],
            ['拠点ルータの WAN 側が ONU とリンクアップしている', () => { const r = rt(); return !!r && r.portUp(1) && linkedTo(r, 'onu'); }],
          ], hints: [
            'ルータは事務所ラックに置きます。ルータには LAN 側と WAN 側の 2 つのポートがあります。',
            'LAN 側は拠点の中（スイッチ）、WAN 側は外（事業者の回線）につなぎます。',
            'ルータの LAN ポートをスイッチに、WAN ポートを ONU につなぎます。',
          ] },
          { t: 'コントローラの通信がクラウドの管理サーバに届く', subs: [
            ['制御コントローラが、別のネットワーク宛てをルータに渡せる', () => !!ctl() && ctl().gw === ip2n('192.168.10.1')],
            ['拠点ルータが、インターネット側の宛先を事業者側へ送れる', () => !!rt() && rt().hasDefault('203.0.113.1')],
            ['制御コントローラ → 管理サーバへ届く（定期通信または Ping）', () => !!ctl() && (!!S.flags['status:' + ctl().id] || pinged(ctl(), '198.51.100.10'))],
          ], hints: [
            '管理サーバは別のネットワーク（198.51.100.0/24）です。コントローラから Ping して、ログでどこで止まったかを見ましょう。',
            '端末の中で止まるなら[[gateway|デフォルトゲートウェイ]]、ルータで止まるならルータの経路（[[default-route|デフォルトルート]]）を確かめます（レッスン 8・9）。経路には「どこ宛てを（宛先・マスク）」「誰に渡すか（[[nexthop|ネクストホップ]]）」を書きます。渡す相手は、資料の「事業者側の機器」です。',
            'コントローラのデフォルトゲートウェイを 192.168.10.1 に。ルータにデフォルトルート 0.0.0.0/0 → 203.0.113.1 を追加します。',
          ] },
          { t: 'ルータでのアドレス変換を確かめる', subs: [
            ['外へ出るパケットの送信元が、ルータの WAN 側アドレスに書き換わったことを確かめる', () => !!S.flags.nat],
          ], hints: [
            '流れているパケットをタップすると、「パケット」タブで中身（ヘッダ）が見られます。',
            'ルータより外（ONU 側）を流れるパケットの、L3 IPv4 ヘッダの送信元を見ます。',
            '送信元が 203.0.113.2 になり、「NAT前: 192.168.10.20」と表示されます。ログの NAT の行でも確かめられます。',
          ] },
        ];
      },
    },
    {
      id: 's4', title: 'Step 4：オンプレSNTPサーバによる閉域での時刻同期（UDP 123）',
      situation: 'インターネットにつながっていない[[closed|閉域網]]の現場です。録画映像と制御ログの時刻を突き合わせたいのに、カメラの時計は 1970 年、制御コントローラは数分ずれています。GPS 付きの[[sntp|SNTP]]サーバを設置して、時刻を合わせます。',
      conditions: [
        'インターネットには出られません（クラウドの時刻サーバは使えません）。',
        'インベントリの SNTP サーバは設定済みです：192.168.10.5/24、GPS 受信（[[stratum|Stratum]] 1）。',
        'どの SNTP サーバに問い合わせるかは、機器ごとに設定します。',
      ],
      docs: [{ t: '機器の一覧', head: ['機器', 'IP アドレス', '設置場所'], rows: [['カメラA', '192.168.10.11/24', '正面入口'], ['制御コントローラ', '192.168.10.20/24', '制御盤'], ['SNTP サーバ（これから設置）', '192.168.10.5/24', '事務所ラック']] }],
      layers: ['phys', 'time'],
      build() {
        site(['entrance', 'panel', 'pole', 'rack']);
        const sw = mk('poesw', 620, 420, { name: 'PoEスイッチ1' });
        const cam = mk('camera', 170, 150, { name: 'カメラA', clock: '1970', cfg: st('192.168.10.11') });
        const ctl = mk('controller', 170, 370, { name: '制御コントローラ', skew: 7 * 60000 + 23000, cfg: st('192.168.10.20') });
        [cam, ctl].forEach((d) => wire(d, sw));
        inv([{ item: 'sntp', n: 1, preset: { name: 'オンプレSNTPサーバ', stratum: 1, refId: 'GPS', cfg: st('192.168.10.5') }, note: '設定済み：192.168.10.5/24・GPS 受信（Stratum 1）' }, { item: 'utp', n: 2 }]);
      },
      goals: () => {
        const cam = () => S.devs.find((d) => d.name === 'カメラA');
        const ctl = () => S.devs.find((d) => d.name === '制御コントローラ');
        const srv = () => first('sntp');
        return [
          { t: '時刻の基準を LAN に置く', subs: [
            ['SNTP サーバが事務所ラックにあり、リンクアップしている', () => !!first('sntp', 'rack') && srv().up],
          ], hints: [
            '時刻の基準になるサーバは、機器から届く場所に置きます。',
            'SNTP サーバは事務所ラックに置き、スイッチにつなぎます。',
            'インベントリの SNTP サーバを事務所ラックに置き、LAN ケーブルでスイッチにつなぎます。',
          ] },
          { t: 'カメラA と制御コントローラの時刻を合わせる', subs: [
            ['カメラA が同期済になる', () => synced(cam())],
            ['制御コントローラが同期済になる', () => synced(ctl())],
          ], hints: [
            '機器は、教えられた SNTP サーバに [[udp|UDP]] 123 番で時刻を問い合わせます（レッスン 12）。',
            '機器を選ぶと、設定欄に「内部時計と SNTP」があります。',
            'それぞれの「SNTPサーバ」に 192.168.10.5 を入れて「今すぐ同期」を押します。',
          ] },
          { t: '（任意）時刻サーバが待ち受けていないとどうなるか確かめる', opt: true, subs: [
            ['SNTP サーバの UDP 123 を CLOSED にして、同期が失敗するのを見る', () => !!S.flags.sntpfail],
          ], hints: [
            'SNTP サーバを選ぶと、「ポート番号（待ち受け状態）」の欄があります。',
            'UDP 123 を CLOSED にしてから、機器で「今すぐ同期」を押します。',
            'ログに ICMP「ポート到達不能」が返ってくるのが見えます。確かめたら OPEN に戻しましょう。',
          ] },
        ];
      },
    },
    {
      id: 's5', title: 'Step 5：クラウドSNTPへの同期とポート制御（UDP 123 遮断テスト）',
      situation: 'カメラA と制御コントローラは、ルータの先にあるクラウドの SNTP サーバ（198.51.100.123）に時刻を合わせる設定です。ところが、同期に失敗し続けています。原因を見つけて直します。',
      conditions: [
        '機器の IP アドレス・ゲートウェイ・SNTP サーバの設定は正しいので、変える必要はありません。',
        '拠点ルータの NAT とデフォルトルートは正しく設定されています。',
        '原因は 1 つです。',
      ],
      docs: [{ t: 'アドレス表', head: ['機器', 'アドレス'], rows: [['カメラA', '192.168.10.11/24（GW 192.168.10.1）'], ['制御コントローラ', '192.168.10.20/24（GW 192.168.10.1）'], ['拠点ルータ', 'LAN 192.168.10.1 ／ WAN 203.0.113.2'], ['クラウド SNTP サーバ', '198.51.100.123（UDP 123）']], note: '198.51.100.0/24・203.0.113.0/24 は説明用の例示アドレスです（RFC 5737）。' }],
      layers: ['addr', 'time'],
      build() {
        site(['entrance', 'panel', 'pole', 'rack']);
        const sw = mk('poesw', 620, 420, { name: 'PoEスイッチ1' });
        const x = { sntp: '198.51.100.123' };
        const cam = mk('camera', 170, 150, { name: 'カメラA', clock: '1970', cfg: st('192.168.10.11', '192.168.10.1', x) });
        const ctl = mk('controller', 170, 370, { name: '制御コントローラ', skew: -9 * 60000, cfg: st('192.168.10.20', '192.168.10.1', x) });
        const p = provider({ sntp: true });
        const rt = mk('router', 590, 150, ROUTER_PRESET({ fw: [{ proto: 'udp', port: 123, action: 'DROP' }] }));
        [cam, ctl].forEach((d) => wire(d, sw));
        wire(rt, sw); wire(rt, p.onu);
        inv([{ item: 'utp', n: 1 }]);
      },
      goals: () => {
        const cam = () => S.devs.find((d) => d.name === 'カメラA');
        const ctl = () => S.devs.find((d) => d.name === '制御コントローラ');
        return [
          { t: '止まっている場所を突き止める', subs: [
            // ログで DROP を見た、または（先に原因に気づいて）遮断のルールを直した
            ['SNTP の要求がどこで止まっているかを突き止める', () => !!S.flags.fwdrop || (!!first('router') && !first('router').fw.rules.some((r) => r.proto === 'udp' && +r.port === 123 && r.action === 'DROP'))],
          ], hints: [
            '機器を選んで「今すぐ同期」を押し、ログで要求がどこまで進んだかを見ます。',
            '内側から外へ出るときに通る機器（ルータ）の設定を確かめましょう。',
            'ルータの[[firewall|ファイアウォール]]に「UDP 123 → DROP」のルールがあり、要求が捨てられています。',
          ] },
          { t: 'クラウドの時刻に合わせる', subs: [
            ['カメラA がクラウド SNTP と同期する', () => synced(cam())],
            ['制御コントローラがクラウド SNTP と同期する', () => synced(ctl())],
          ], hints: [
            '原因になっている設定を直してから、もう一度同期します。',
            '遮断のルールを許可に変えるか、削除します。',
            'ルータの「ファイアウォール」で UDP 123 のルールを ALLOW にして（または削除して）、各機器で「今すぐ同期」を押します。',
          ] },
        ];
      },
    },
    {
      id: 's6', title: 'Step 6：現場トラブルシューティング演習（障害の切り分け）',
      situation: '引き渡し直前の拠点から「カメラの時刻が合わない」「コントローラの状態がクラウドに上がらない」と連絡がありました。現地で機器を調べ、すべて直します。',
      conditions: [
        '障害は 5 つあります。どれも設定か配線の問題で、機器の故障ではありません。',
        'アドレスの割り当ては「手元の資料」のとおりです。',
      ],
      docs: [
        { t: 'アドレス割り当て表', head: ['機器', 'アドレス・設定'], rows: [['拠点ルータ', 'LAN 192.168.10.1/24 ／ WAN 203.0.113.2/30（事業者側 203.0.113.1）'], ['カメラA', '192.168.10.11/24（固定）'], ['カメラB', 'DHCP で取得（ルータの DHCP サーバから）'], ['制御コントローラ', '192.168.10.20/24（固定）'], ['オンプレ SNTP サーバ', '192.168.10.5/24（UDP 123）'], ['全機器のゲートウェイ', '192.168.10.1'], ['全機器の SNTP サーバ', '192.168.10.5'], ['管理サーバ（クラウド）', '198.51.100.10']] },
        { t: '切り分けの手順書', head: ['順番', '確かめること'], rows: [['①', 'ランプ・ケーブル・電源'], ['②', 'IP アドレス'], ['③', 'ゲートウェイ'], ['④', 'ルータの経路'], ['⑤', 'ポート（待ち受け・遮断）']] },
      ],
      layers: ['phys', 'addr', 'time', 'l2'],
      build() {
        site(['entrance', 'panel', 'pole', 'rack']);
        const sw = mk('poesw', 620, 430, { name: 'PoEスイッチ1' });
        sw.ports[8].sfp = 'sx';
        const x = { sntp: '192.168.10.5' };
        const camA = mk('camera', 170, 150, { name: 'カメラA', clock: '1970', cfg: st('192.168.10.11', '192.168.10.1', x) });
        const ctl = mk('controller', 170, 370, { name: '制御コントローラ', skew: 6 * 60000, cfg: st('192.168.10.20', '192.168.10.2', Object.assign({ mgmt: '198.51.100.10' }, x)) });
        const mc = mk('mc', 240, 560, { name: 'メディアコンバータ1' });
        mc.ports[0].sfp = 'sx';
        const camB = mk('camera', 110, 660, { name: 'カメラB', clock: '1970', cfg: { mode: 'dhcp', mask: '255.255.255.0', sntp: '192.168.10.5' } });
        const ntp = mk('sntp', 640, 640, { name: 'オンプレSNTPサーバ', stratum: 1, refId: 'GPS', svc: { 'udp/123': 'closed' }, cfg: st('192.168.10.5', '192.168.10.1') });
        const p = provider({ mgmt: true });
        const rt = mk('router', 590, 150, ROUTER_PRESET({ noDefault: true, dhcp: { on: false, ntp: '192.168.10.5' } }));
        wire(camA, sw, 'utp', false);
        wire(ctl, sw); wire(ntp, sw);
        wire(sw, mc, 'mmf', true, 8, 0);
        wire(camB, mc);
        wire(rt, sw); wire(rt, p.onu);
        inv([{ item: 'utp', n: 2 }, { item: 'camera', n: 1, note: '交換用' }]);
      },
      goals: () => {
        const nm = (n) => S.devs.find((d) => d.name === n);
        const rt = () => first('router');
        const ntp = () => nm('オンプレSNTPサーバ');
        return [
          { t: '報告①：カメラA・カメラB・制御コントローラの時刻が合わない', subs: [
            ['カメラA が同期済になる', () => synced(nm('カメラA'))],
            ['カメラB が同期済になる', () => synced(nm('カメラB'))],
            ['制御コントローラが同期済になる', () => synced(nm('制御コントローラ'))],
          ], hints: [
            '何台も同じ症状なら、まず共通の部分（時刻サーバ）を疑います。1 台ずつ「今すぐ同期」を押して、ログを見ましょう。',
            'ICMP「ポート到達不能」が返るなら、相手がそのポートで待ち受けていません。ほかに、ランプが消えている機器や、アドレスが 169.254 になっている機器がないかも確かめます。',
            'SNTP サーバの UDP 123 を OPEN に。カメラA のケーブルを挿す。カメラB はルータの DHCP サーバを有効にして、アドレスを取り直します。',
          ] },
          { t: '報告②：コントローラの状態がクラウドに上がらない', subs: [
            ['制御コントローラ → 管理サーバへ届く', () => { const c = nm('制御コントローラ'); return !!c && (!!S.flags['status:' + c.id] || pinged(c, '198.51.100.10')); }],
          ], hints: [
            'コントローラから管理サーバへ Ping して、ログでどこで止まるかを見ます。',
            '設定欄でコントローラのゲートウェイを割り当て表と比べ、ルータのルーティングテーブルも確かめます。',
            'コントローラのゲートウェイを 192.168.10.1 に直し、ルータにデフォルトルート 0.0.0.0/0 → 203.0.113.1 を追加します。',
          ] },
          { t: '見つけて直した障害', found: true, subs: [
            ['カメラA のケーブルが抜けていた', () => !!nm('カメラA') && nm('カメラA').up, 'カメラA とスイッチの間のケーブルをタップし、「挿す」を押します。ポートの丸が緑（リンクアップ）になれば直っています。'],
            ['カメラB が DHCP でアドレスをもらえず、169.254 になっていた（ルータの DHCP サーバが無効）', () => { const b = nm('カメラB'); return !!b && !!b.ip && !isLL(b.ip) && netOf(b.ip, 24) === ip2n('192.168.10.0'); }, '拠点ルータを選び、「DHCP サーバ機能を有効にする」にチェックを入れます。次にカメラB を選び、「DHCP を今すぐ再取得」を押します。192.168.10.x のアドレスがもらえれば直っています。'],
            ['制御コントローラのゲートウェイが 192.168.10.2 になっていた', () => !!nm('制御コントローラ') && nm('制御コントローラ').gw === ip2n('192.168.10.1'), '制御コントローラを選び、デフォルトGW を割り当て表のとおり 192.168.10.1 に直して「設定を適用」を押します。'],
            ['ルータにデフォルトルートがなかった', () => !!rt() && rt().hasDefault('203.0.113.1'), '拠点ルータを選び、「経路を追加」に 宛先ネットワーク 0.0.0.0・マスク /0・ネクストホップ 203.0.113.1（事業者側）を入れて「追加」を押します。'],
            ['SNTP サーバが UDP 123 で待ち受けていなかった（CLOSED）', () => !!ntp() && ntp().svc['udp/123'] === 'open', 'オンプレSNTPサーバを選び、「ポート番号（待ち受け状態）」の UDP 123 を OPEN にします。'],
          ] },
        ];
      },
    },
    // ---------- 無限モード（SPEC §3.7）：Step 6 と同じ拠点に、ランダムな障害を 2〜4 個入れる ----------
    {
      id: 'inf', endless: true, title: 'Step ∞：無限モード（ランダムな障害の切り分け）',
      situation: '引き渡し前の点検で、不具合が報告されました。',
      conditions: [],
      docs: INF_DOCS,
      layers: ['phys', 'addr', 'time', 'l2'],
      build() { buildEndless(this); },
      goals: () => endlessGoals(),
    },
    {
      id: 'free', title: 'フリー配置（白紙から構成を作る）',
      situation: 'インベントリの部材で、自由にネットワークを組めます。通信事業者の ONU とクラウド側の設備は設置済みです。',
      conditions: ['設置場所どうしの距離は、場所の名前の横に表示しています（事務所ラックからの距離）。100 m を超える場所には LAN ケーブルが届きません。'],
      docs: [],
      layers: ['phys', 'addr', 'time', 'l2'],
      build() {
        site(['entrance', 'panel', 'pole', 'rack']);
        provider({ mgmt: true, sntp: true });
        inv([
          { item: 'laptop', n: 2 }, { item: 'camera', n: 4 }, { item: 'ptz', n: 2 }, { item: 'controller', n: 2 }, { item: 'sntp', n: 1, preset: { stratum: 1, refId: 'GPS', cfg: st('192.168.10.5') }, note: '設定済み：192.168.10.5/24' },
          { item: 'switch', n: 2 }, { item: 'poesw', n: 2 }, { item: 'injector', n: 2 }, { item: 'mc', n: 2 },
          { item: 'router', n: 1, preset: ROUTER_PRESET({ dhcp: { on: true, ntp: '192.168.10.5' } }), note: '設定済み：LAN 192.168.10.1/24・WAN 203.0.113.2/30・NAT・デフォルトルート・DHCP サーバ有効' },
          { item: 'sfp-sx', n: 4 }, { item: 'sfp-lx', n: 4 }, { item: 'utp', n: 14 }, { item: 'mmf', n: 2 }, { item: 'smf', n: 2 },
        ]);
      },
      goals: () => [],
    },
  ]);

  NL.loadScenario = function (id) {
    const sc = SC.find((s) => s.id === id) || SC[0];
    NL.reset(1000 + SC.indexOf(sc));
    sc.build();
    NL.cur = { sc, goals: sc.goals(), done: false, hint: {} };
    return NL.cur;
  };
  // 目標の評価：サブ目標がすべて満たされたら達成
  NL.evalGoals = function () {
    const c = NL.cur;
    if (!c) return [];
    return c.goals.map((g) => {
      const subs = g.subs.map(([t, f, fix]) => { let ok = false; try { ok = !!f(); } catch (e) { ok = false; } return { t, ok, fix: fix || '' }; });
      return { t: g.t, opt: !!g.opt, found: !!g.found, hints: g.hints || [], subs, ok: subs.every((x) => x.ok) };
    });
  };
})();
