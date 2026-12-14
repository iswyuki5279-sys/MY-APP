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

  const SC = (NL.SCENARIOS = [
    {
      id: 's1', title: 'Step 1：現場機器の初期キッティング（リンクローカルとL2疎通）',
      lead: 'ルータも DHCP サーバもない新しい現場です。インベントリから機器とケーブルを取り出して設置・配線し、機器どうしがつながるまでを体験します。',
      body: [
        'インベントリの機器カードを選び、設置場所（正面入口・制御盤・事務所ラック）をタップすると設置できます。ケーブルのカードを選んでから、つなぐ 2 台を順にタップすると配線できます。',
        '[[camera|カメラ]]は[[poe|PoE]]で電気を受け取る機器です。PoE に対応しないスイッチだけにつなぐと電源が入りません。[[injector|PoEインジェクタ]]を間に入れるか、PoE対応スイッチを選びましょう。',
        '機器はすべて[[dhcp|DHCP]]（自動取得）の設定です。DHCP サーバがいないので、RFC 3927 の手順で[[linklocal|リンクローカルアドレス]]（169.254.x.x）を自分で決めます。',
      ],
      build() {
        site(['entrance', 'panel', 'pole', 'rack']);
        inv([{ item: 'laptop', n: 1 }, { item: 'camera', n: 1 }, { item: 'controller', n: 1 }, { item: 'switch', n: 1 }, { item: 'poesw', n: 1 }, { item: 'injector', n: 1 }, { item: 'utp', n: 5 }]);
      },
      goals: () => [
        { t: '機器を設置する', subs: [
          ['スイッチ（どちらか）を事務所ラックに置く', () => at(SWITCHES, 'rack').length > 0],
          ['カメラを正面入口に置く', () => at('camera', 'entrance').length > 0],
          ['制御コントローラを制御盤に置く', () => at('controller', 'panel').length > 0],
          ['ノートPCを事務所ラックに置く', () => at('laptop', 'rack').length > 0],
        ] },
        { t: '配線してリンクアップさせる', subs: [
          ['ノートPCをスイッチにつなぐ', () => linkedTo(first('laptop'), SWITCHES)],
          ['制御コントローラをスイッチにつなぐ', () => linkedTo(first('controller'), SWITCHES)],
          ['カメラに PoE で給電してつなぐ', () => { const c = first('camera'); return !!c && c.up; }],
        ] },
        { t: '[[linklocal|リンクローカル]]を観察する', subs: [
          ['3 台が 169.254.x.x を取得する', () => ['laptop', 'camera', 'controller'].every((i) => { const d = first(i); return d && d.src === 'linklocal'; })],
          ['スイッチの[[mac-table|MACアドレステーブル]]に 3 台分が学習される', () => devs(SWITCHES).some((s) => s.mt.size >= 3)],
        ] },
        { t: 'L2 の疎通を確かめる', subs: [
          ['ノートPCからカメラの 169.254.x.x へ [[ping|Ping]] が成功する', () => { const c = first('camera'); return !!c && !!c.ip && pinged(first('laptop'), n2ip(c.ip)); }],
        ] },
      ],
      hints: ['Ping は、ノートPCを選んで「通信テスト」にカメラの下のオレンジ色のアドレスを入れて実行します。', 'PoE 非対応スイッチを選んだ場合は、スイッチ → インジェクタの IN、インジェクタの OUT → カメラの順につなぎます。'],
    },
    {
      id: 's2', title: 'Step 2：固定IP設定とサブネットの壁／遠い場所への光配線',
      lead: 'Step 1 の機器に運用のアドレスを設定し、150 m 離れた駐車場ポールにカメラを増設します。',
      body: [
        '[[static|固定IP]]は、機器を選んで「固定IP」を選び、IP アドレスと[[subnetmask|サブネットマスク]]を入れて適用します。',
        '駐車場ポールまでは 150 m あり、[[utp|LANケーブル]]の上限（100 m）を超えます。[[fiber|光ファイバー]]と[[sfp|SFPモジュール]]、ポール側の[[mc|メディアコンバータ]]を使います。モジュールはスイッチの S1／S2 とメディアコンバータの SFP に、機器設定の「物理ポート」欄から挿します。',
        '増設するカメラは中古品で、前の現場の設定 192.168.20.12/24 が残っています。[[netpart|ネットワーク部]]が違うと、同じスイッチにつながっていても直接は通信できません。',
      ],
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
          { t: '[[static|固定IP]]を設定する', subs: [
            ['カメラA を 192.168.10.11/24 にする', () => isStatic(cam(), '192.168.10.11')],
            ['制御コントローラを 192.168.10.20/24 にする', () => isStatic(ctl(), '192.168.10.20')],
          ] },
          { t: '駐車場ポールにカメラを増設する', subs: [
            ['カメラB を駐車場ポールに置く', () => !!poleCam()],
            ['メディアコンバータを駐車場ポールに置く', () => !!mc()],
            ['スイッチとメディアコンバータに同じ種類の[[sfp|SFPモジュール]]を挿す', () => sameModules(first('poesw'), mc())],
            ['150 m を[[fiber|光ファイバー]]でつなぐ（リンクアップ）', () => fiberUp(first('poesw'), mc())],
            ['カメラB をメディアコンバータにつなぎ、[[poe|PoE]]で給電する', () => { const c = poleCam(); return !!c && c.up && linkedTo(c, 'mc'); }],
          ] },
          { t: '[[subnet|サブネット]]の壁を確かめる', subs: [
            ['ノートPC → 192.168.20.12 が「別ネットワーク」で失敗するのを確かめる', () => pingFailed(first('laptop'), '192.168.20.12')],
            ['カメラB を 192.168.10.12/24 に直す', () => isStatic(poleCam(), '192.168.10.12')],
            ['ノートPC → 192.168.10.12 の Ping が成功する', () => pinged(first('laptop'), '192.168.10.12')],
          ] },
        ];
      },
      hints: ['SX のモジュールはマルチモード（最大 550 m）、LX はシングルモード（最大 5 km）と組み合わせます。どちらでも 150 m には届きます。', '両端のモジュールの種類が違うと、波長が合わずにリンクアップしません。'],
    },
    {
      id: 's3', title: 'Step 3：デフォルトゲートウェイとデフォルトルート（0.0.0.0/0）',
      lead: 'オンプレの制御コントローラから、クラウド上の管理サーバ（198.51.100.10）へ定期ステータス通信を届けます。',
      body: [
        '事務所ラックには、通信事業者が設置した[[onu|ONU]]があります。インベントリの[[router|拠点ルータ]]（設定済み）を置き、LAN 側をスイッチに、WAN 側を ONU につなぎます。',
        '制御コントローラは[[gateway|デフォルトゲートウェイ]]が空欄なので、別のネットワーク宛てを送り出せません。ルータには[[default-route|デフォルトルート]]がまだありません。',
        'ルータを通るとき、送信元の[[private|プライベートアドレス]]が[[nat|NAT（NAPT）]]で[[global|グローバルアドレス]]に書き換わります。',
      ],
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
          { t: 'ルータを設置する', subs: [
            ['拠点ルータを事務所ラックに置く', () => !!first('router', 'rack')],
            ['ルータの LAN をスイッチにつなぐ', () => { const r = rt(); return !!r && r.portUp(0) && linkedTo(r, SWITCHES); }],
            ['ルータの WAN を ONU につなぐ', () => { const r = rt(); return !!r && r.portUp(1) && linkedTo(r, 'onu'); }],
          ] },
          { t: '端末の出口を決める', subs: [
            ['制御コントローラの[[gateway|デフォルトゲートウェイ]]を 192.168.10.1 にする', () => !!ctl() && ctl().gw === ip2n('192.168.10.1')],
          ] },
          { t: 'ルータの案内板を作る', subs: [
            ['ルータに[[default-route|デフォルトルート]] 0.0.0.0/0 → 203.0.113.1 を追加する', () => !!rt() && rt().hasDefault('203.0.113.1')],
          ] },
          { t: 'クラウドへ届ける', subs: [
            ['制御コントローラ → 管理サーバへ到達する（定期通信または Ping）', () => !!ctl() && (!!S.flags['status:' + ctl().id] || pinged(ctl(), '198.51.100.10'))],
            ['ルータでの[[nat|NAT]]変換をログで見る', () => !!S.flags.nat],
          ] },
        ];
      },
      hints: ['ゲートウェイがないときは端末の中で止まり、デフォルトルートがないときはルータで止まります。ログの文言の違いを見比べましょう。', 'PoE非対応の L2 スイッチは、この Step では使いません。'],
    },
    {
      id: 's4', title: 'Step 4：オンプレSNTPサーバによる閉域での時刻同期（UDP 123）',
      lead: 'インターネットにつながっていない[[closed|閉域網]]です。録画映像と制御ログの時刻を合わせるため、GPS 付きの[[sntp|SNTP]]サーバを設置します。',
      body: [
        'カメラは 1970 年、コントローラは数分ずれています。SNTP サーバ（設定済み 192.168.10.5、[[stratum|Stratum]] 1）を事務所ラックに置いてスイッチにつなぎます。',
        '各機器の「SNTP サーバ」に 192.168.10.5 を入れて「今すぐ同期」。要求は [[udp|UDP]] の[[port|ポート番号]] 123 へ送られます。',
        '機器は[[timestamp|T1〜T4]]から、ずれ θ = ((T2−T1)+(T3−T4))/2 を計算して時計を直します（RFC 5905）。',
      ],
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
          { t: '時刻の基準を置く', subs: [
            ['SNTP サーバを事務所ラックに置く', () => !!first('sntp', 'rack')],
            ['SNTP サーバをスイッチにつなぐ', () => !!srv() && srv().up],
          ] },
          { t: '機器に SNTP サーバを教える', subs: [
            ['カメラA の SNTP サーバを 192.168.10.5 にする', () => !!cam() && cam().sntpTarget() === ip2n('192.168.10.5')],
            ['制御コントローラの SNTP サーバを 192.168.10.5 にする', () => !!ctl() && ctl().sntpTarget() === ip2n('192.168.10.5')],
          ] },
          { t: '[[timesync|時刻同期]]させる', subs: [
            ['カメラA が同期済になる', () => synced(cam())],
            ['制御コントローラが同期済になる', () => synced(ctl())],
          ] },
          { t: '（任意）ポートが閉じていると失敗することを確かめる', opt: true, subs: [
            ['SNTP サーバの UDP 123 を CLOSED にして同期が失敗するのを見る', () => !!S.flags.sntpfail],
          ] },
        ];
      },
      hints: ['RFC 5905 のずれの式は、行きと帰りにかかる時間が同じとき正確になります。'],
    },
    {
      id: 's5', title: 'Step 5：クラウドSNTPへの同期とポート制御（UDP 123 遮断テスト）',
      lead: 'カメラとコントローラは、ルータの先のクラウド SNTP サーバ（198.51.100.123）に同期する設定です。ところが同期に失敗し続けています。',
      body: [
        'ルータの[[firewall|ファイアウォール]]に「UDP 123 → DROP」のルールがあり、内側から外へ出る SNTP の要求が捨てられています。ログで止まった場所を確かめましょう。',
        'ルータの設定でこのルールを ALLOW にする（または削除する）と、要求が通ります。戻りの応答は NAT の変換表に従って元の機器へ届きます。',
      ],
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
        const rt = () => first('router');
        return [
          { t: '止まっている場所を見つける', subs: [
            ['ルータを選んで[[firewall|ファイアウォール]]のルールを確かめる', () => inspected(rt())],
            ['ログで UDP 123 が DROP されたことを確かめる', () => !!S.flags.fwdrop],
          ] },
          { t: '[[port|ポート]]を開ける', subs: [
            ['UDP 123 のルールを ALLOW にする（または削除する）', () => !!rt() && !rt().fw.rules.some((r) => r.proto === 'udp' && +r.port === 123 && r.action === 'DROP')],
          ] },
          { t: '同期させる', subs: [
            ['カメラA がクラウド SNTP と同期する', () => synced(cam())],
            ['制御コントローラがクラウド SNTP と同期する', () => synced(ctl())],
          ] },
        ];
      },
      hints: ['ポート疎通テストで UDP 123 を試すと、遮断されているときは「応答なし（OPEN|FILTERED）」になります。'],
    },
    {
      id: 's6', title: 'Step 6：現場トラブルシューティング演習（障害の切り分け）',
      lead: '引き渡し直前の拠点で「カメラの時刻が合わない」「クラウドに状態が上がらない」と報告がありました。障害は 5 つです。機器を選んで状態を確かめ、直していきましょう。',
      body: [
        '最終目標：カメラA・カメラB・制御コントローラの 3 台が、オンプレ SNTP サーバ（192.168.10.5）と時刻同期し、コントローラが管理サーバ（198.51.100.10）へ届くこと。',
        '[[troubleshoot|切り分け]]は下の層から：① ランプ・ケーブル・電源 → ② IP アドレス → ③ ゲートウェイ → ④ ルータの経路 → ⑤ ポート。',
      ],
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
          { t: '① カメラA がつながらない', subs: [
            ['カメラA を選んで、リンクと電源の状態を見る', () => inspected(nm('カメラA'))],
            ['カメラA をリンクアップさせる', () => !!nm('カメラA') && nm('カメラA').up],
          ] },
          { t: '② カメラB のアドレスがおかしい', subs: [
            ['カメラB を選んで、IP アドレスを見る（169.254 になっている）', () => inspected(nm('カメラB'))],
            ['カメラB に 192.168.10.x の通常のアドレスを持たせる（ルータの DHCP を有効にする、または固定IP）', () => { const b = nm('カメラB'); return !!b && !!b.ip && !isLL(b.ip) && netOf(b.ip, 24) === ip2n('192.168.10.0'); }],
          ] },
          { t: '③ コントローラが外へ出られない', subs: [
            ['制御コントローラを選んで、ゲートウェイの設定を見る', () => inspected(nm('制御コントローラ'))],
            ['ゲートウェイを正しい値（ルータの LAN 側）に直す', () => !!nm('制御コントローラ') && nm('制御コントローラ').gw === ip2n('192.168.10.1')],
          ] },
          { t: '④ ルータの先へ進めない', subs: [
            ['ルータを選んで、ルーティングテーブルを見る', () => inspected(rt())],
            ['デフォルトルート 0.0.0.0/0 → 203.0.113.1 を追加する', () => !!rt() && rt().hasDefault('203.0.113.1')],
          ] },
          { t: '⑤ 時刻サーバが答えない', subs: [
            ['SNTP サーバを選んで、ポートの待ち受け状態を見る', () => inspected(ntp())],
            ['UDP 123 を OPEN にする', () => !!ntp() && ntp().svc['udp/123'] === 'open'],
          ] },
          { t: '最終確認', subs: [
            ['カメラA・カメラB・制御コントローラの 3 台が同期済になる', () => ['カメラA', 'カメラB', '制御コントローラ'].every((n) => synced(nm(n)))],
            ['制御コントローラ → 管理サーバへ到達する', () => { const c = nm('制御コントローラ'); return !!c && (!!S.flags['status:' + c.id] || pinged(c, '198.51.100.10')); }],
          ] },
        ];
      },
      hints: [
        '時計が合わない機器が複数あるときは、共通の SNTP サーバ側を疑います（ICMP ポート到達不能が返っていないか）。',
        'DHCP を有効にしたあと、カメラB は 30 秒ごとの再試行でアドレスを取り直します（機器設定の「DHCP を今すぐ再取得」でも可）。',
      ],
    },
    {
      id: 'free', title: 'フリー配置（白紙から構成を作る）',
      lead: 'インベントリの部材で、自由にネットワークを組めます。事業者の ONU とクラウド側の設備は設置済みです。',
      body: ['設置場所どうしの距離は、場所の名前の横に表示しています（事務所ラックからの距離）。距離が 100 m を超える場所には LAN ケーブルが届きません。'],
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
      hints: [],
    },
  ]);

  NL.loadScenario = function (id) {
    const sc = SC.find((s) => s.id === id) || SC[0];
    NL.reset(1000 + SC.indexOf(sc));
    sc.build();
    NL.cur = { sc, goals: sc.goals(), done: false };
    return NL.cur;
  };
  // 目標の評価：サブ目標がすべて満たされたら達成
  NL.evalGoals = function () {
    const c = NL.cur;
    if (!c) return [];
    return c.goals.map((g) => {
      const subs = g.subs.map(([t, f]) => { let ok = false; try { ok = !!f(); } catch (e) { ok = false; } return { t, ok }; });
      return { t: g.t, opt: !!g.opt, subs, ok: subs.every((x) => x.ok) };
    });
  };
})();
