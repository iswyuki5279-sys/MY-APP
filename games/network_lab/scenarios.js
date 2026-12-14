'use strict';
/* 学習用プリセット（Step 1〜6 とフリー配置） */
(function () {
  const { ip2n, isLL, netOf } = NL.u;
  const S = NL.S;
  const pinged = (src, ip) => !!S.flags['ping:' + src.id + '>' + ip2n(ip)];
  const pingFailed = (src, ip) => !!S.flags['pingfail:' + src.id + '>' + ip2n(ip)];
  const hosts = () => S.devs.filter((d) => NL.TYPES[d.type].cls === 'host');
  const isStatic = (h, ip, p) => h.src === 'static' && h.ip === ip2n(ip) && h.prefix === p;
  const routable24 = (h) => h.ip && !isLL(h.ip) && netOf(h.ip, 24) === ip2n('192.168.10.0');

  // クラウド側の共通部品
  function cloudSide(o = {}) {
    const gw = NL.add('cloudgw', { name: 'クラウド側GW', x: 1000, y: 150, ifs: [{ ip: '203.0.113.1', mask: '255.255.255.252' }, { ip: '198.51.100.1', mask: '255.255.255.0' }] });
    const csw = NL.add('switch', { name: 'クラウド内スイッチ', x: 1060, y: 360, ports: 4 });
    NL.connect(gw, csw, 'fiber', true, 1);
    const out = { gw, csw };
    if (o.mgmt) {
      out.mgmt = NL.add('mgmt', { name: '管理サーバ', x: 990, y: 560, cfg: { mode: 'static', ip: '198.51.100.10', mask: '255.255.255.0', gw: '198.51.100.1' } });
      NL.connect(out.mgmt, csw, 'fiber');
    }
    if (o.sntp) {
      out.sntp = NL.add('sntp', { name: 'クラウドSNTPサーバ', x: 1150, y: 600, stratum: 2, refId: '上位NTP', cfg: { mode: 'static', ip: '198.51.100.123', mask: '255.255.255.0', gw: '198.51.100.1' } });
      NL.connect(out.sntp, csw, 'fiber');
    }
    return out;
  }
  function siteRouter(o = {}) {
    return NL.add('router', {
      name: '拠点ルータ', x: 720, y: 150, nat: true,
      ifs: [{ ip: '192.168.10.1', mask: '255.255.255.0', nat: 'inside' }, { ip: '203.0.113.2', mask: '255.255.255.252', nat: 'outside' }],
      routes: o.noDefault ? [] : [{ dst: '0.0.0.0', mask: '0.0.0.0', nh: '203.0.113.1' }],
      fw: o.fw || [], dhcp: o.dhcp,
    });
  }

  const SC = (NL.SCENARIOS = [
    {
      id: 's1', title: 'Step 1：現場機器の初期キッティング（リンクローカルとL2疎通）',
      lead: 'ルータもDHCPサーバもない現場。新品のカメラとコントローラ、作業用ノートPCをL2スイッチにつなぎます。',
      body: [
        '破線のケーブル（未接続）をタップすると挿さり、ポートLEDが緑に点灯します（リンクアップ）。',
        '全機器は「自動取得（DHCP）」です。DHCP DISCOVER に誰も答えないため、RFC 3927 の手順（ARP Probe ×3 → Announce ×2）で 169.254.x.x を自分で決めます。',
        'IPがそろったら、ノートPCを選んで「通信テスト」にカメラの 169.254.x.x を入れて Ping。ARP要求がスイッチでフラッディングされ、MACアドレステーブルが学習されていく様子を観察しましょう。',
      ],
      build() {
        const sw = NL.add('switch', { name: '現場L2スイッチ', x: 470, y: 380 });
        const lap = NL.add('laptop', { name: 'キッティングPC', x: 160, y: 160 });
        const cam = NL.add('camera', { name: 'カメラA', x: 160, y: 400, clock: '1970' });
        const ctl = NL.add('controller', { name: '制御コントローラ', x: 160, y: 620, skew: 7 * 60000 });
        NL.connect(lap, sw, 'lan', false);
        NL.connect(cam, sw, 'lan', false);
        NL.connect(ctl, sw, 'lan', false);
        return { sw, lap, cam, ctl };
      },
      goals: (d) => [
        ['3本のケーブルを挿して全ポートをリンクアップ', () => S.links.every(NL.linkUp)],
        ['3台すべてがリンクローカル 169.254.x.x を取得', () => [d.lap, d.cam, d.ctl].every((h) => h.src === 'linklocal')],
        ['スイッチのMACアドレステーブルに3台分が学習される', () => d.sw.mt.size >= 3],
        ['ノートPC → カメラA（169.254.x.x）へ Ping 成功', () => d.cam.ip && pinged(d.lap, NL.u.n2ip(d.cam.ip))],
      ],
      hints: ['Ping の宛先は、カメラの下に出ているオレンジ色の 169.254.x.x をそのまま入れます。', 'ログタブで「ARP Probe」「ARP Announce」の行をタップすると、送信元IPが 0.0.0.0 になっていることを確認できます。'],
    },
    {
      id: 's2', title: 'Step 2：固定IP設定とサブネット分離（L2スイッチだけでは越えられない壁）',
      lead: '機器に固定IPを入れて運用アドレスへ切り替えます。1台だけ別サブネットになっていると、同じスイッチにつながっていても直接は通信できません。',
      body: [
        'カメラAを選び「固定IP」で 192.168.10.11 ／ 255.255.255.0 を適用。コントローラも 192.168.10.20/24 にします（GW は空欄のまま）。',
        'カメラBは誤って 192.168.20.12/24 になっています。ノートPC（192.168.10.100/24）から 192.168.20.12 へ Ping すると、ネットワーク部が違うためARPすら送られずに止まります。',
        'カメラBを 192.168.10.12/24 に直すと通るようになります。設定パネルのビット表示で、ネットワーク部（水色）とホスト部（桃色）を見比べましょう。',
      ],
      build() {
        const sw = NL.add('switch', { name: '現場L2スイッチ', x: 470, y: 380 });
        const lap = NL.add('laptop', { name: 'キッティングPC', x: 150, y: 150, cfg: { mode: 'static', ip: '192.168.10.100', mask: '255.255.255.0' } });
        const camA = NL.add('camera', { name: 'カメラA', x: 150, y: 400, clock: '1970' });
        const camB = NL.add('camera', { name: 'カメラB', x: 150, y: 640, clock: '1970', cfg: { mode: 'static', ip: '192.168.20.12', mask: '255.255.255.0' } });
        const ctl = NL.add('controller', { name: '制御コントローラ', x: 760, y: 560, skew: 7 * 60000 });
        [lap, camA, camB, ctl].forEach((h) => NL.connect(h, sw, 'lan'));
        return { sw, lap, camA, camB, ctl };
      },
      goals: (d) => [
        ['カメラAを固定IP 192.168.10.11/24 に設定', () => isStatic(d.camA, '192.168.10.11', 24)],
        ['コントローラを固定IP 192.168.10.20/24 に設定', () => isStatic(d.ctl, '192.168.10.20', 24)],
        ['ノートPC → カメラA（192.168.10.11）Ping 成功', () => pinged(d.lap, '192.168.10.11')],
        ['ノートPC → 192.168.20.12 が「別ネットワーク」で失敗することを確認', () => pingFailed(d.lap, '192.168.20.12')],
        ['カメラBを 192.168.10.12/24 に直し、ノートPC → 192.168.10.12 Ping 成功', () => pinged(d.lap, '192.168.10.12')],
      ],
      hints: ['「サブネットマスク」は 255.255.255.0 と /24 のどちらの書き方でも入力できます。', 'カメラBの 192.168.20.12 宛ては、ノートPCの中で「GW未設定のため送り出せない」と判定され、ケーブルには何も流れません。'],
    },
    {
      id: 's3', title: 'Step 3：デフォルトゲートウェイとデフォルトルート（0.0.0.0/0）',
      lead: 'オンプレの制御コントローラから、クラウド上の管理サーバ（198.51.100.10）へ定期ステータス通信を届けます。',
      body: [
        'コントローラは GW が空欄なので、別ネットワーク宛てを送り出せません。GW に拠点ルータのLAN側 192.168.10.1 を設定します。',
        '次にルータを選ぶと、ルーティングテーブルには直接接続の2経路しかありません。「デフォルトルート 0.0.0.0/0 → 203.0.113.1」を追加すると、個別の経路に一致しない宛先がWAN側へ転送されます。',
        'ルータ通過時、送信元 192.168.10.20:xxxxx が NAT（NAPT）で 203.0.113.2:4000x に書き換わります。パケットタブで変換前後を比べましょう。',
      ],
      build() {
        const sw = NL.add('switch', { name: '拠点L2スイッチ', x: 420, y: 390 });
        const cam = NL.add('camera', { name: 'カメラA', x: 140, y: 250, clock: '1970', cfg: { mode: 'static', ip: '192.168.10.11', mask: '255.255.255.0', gw: '192.168.10.1' } });
        const ctl = NL.add('controller', { name: '制御コントローラ', x: 140, y: 560, skew: 7 * 60000, cfg: { mode: 'static', ip: '192.168.10.20', mask: '255.255.255.0', gw: '', mgmt: '198.51.100.10' } });
        const rt = siteRouter({ noDefault: true });
        const c = cloudSide({ mgmt: true });
        NL.connect(cam, sw); NL.connect(ctl, sw); NL.connect(rt, sw, 'lan', true, 0);
        NL.connect(rt, c.gw, 'wan', true, 1, 0);
        return { sw, cam, ctl, rt, ...c };
      },
      goals: (d) => [
        ['コントローラのデフォルトGWを 192.168.10.1 に設定', () => d.ctl.gw === ip2n('192.168.10.1')],
        ['ルータにデフォルトルート 0.0.0.0/0 → 203.0.113.1 を追加', () => d.rt.hasDefault('203.0.113.1')],
        ['コントローラ → 管理サーバ 198.51.100.10 へ到達（定期通信または Ping）', () => S.flags['status:' + d.ctl.id] || pinged(d.ctl, '198.51.100.10')],
        ['ルータでの NAT 変換（プライベート → グローバル）を観察', () => !!S.flags.nat],
      ],
      hints: ['GW 未設定のときと、デフォルトルートがないときで、止まる場所（端末の中／ルータ）とログの文言が違います。', 'ルータの NAT を無効にして試すと、行きは届くのに戻りが「クラウド側GW」で経路なしになって止まります。'],
    },
    {
      id: 's4', title: 'Step 4：オンプレSNTPサーバによる閉域時刻同期（UDP 123）',
      lead: 'インターネットに出られない閉域網。録画映像と制御ログの時刻を合わせるため、拠点内の SNTP サーバ（GPS 受信、Stratum 1）に同期させます。',
      body: [
        'カメラは 1970/01/01、コントローラは数分ズレています（時計バッジが警告表示）。',
        '各機器の「SNTPサーバ」に 192.168.10.5 を入れて「今すぐ同期」。UDP 123 宛ての要求（mode 3）に、サーバが T2・T3 を書き込んで応答（mode 4）します。',
        '端末は T1〜T4 から「ズレ t = ((T2−T1)+(T3−T4))/2」を計算して時計を補正します（RFC 4330）。補正値と往復遅延は SNTP の詳細で確認できます。',
      ],
      build() {
        const sw = NL.add('switch', { name: '閉域L2スイッチ', x: 440, y: 400 });
        const cam = NL.add('camera', { name: 'カメラA', x: 150, y: 220, clock: '1970', cfg: { mode: 'static', ip: '192.168.10.11', mask: '255.255.255.0' } });
        const ctl = NL.add('controller', { name: '制御コントローラ', x: 150, y: 580, skew: 7 * 60000 + 23000, cfg: { mode: 'static', ip: '192.168.10.20', mask: '255.255.255.0' } });
        const ntp = NL.add('sntp', { name: 'オンプレSNTPサーバ', x: 720, y: 400, stratum: 1, refId: 'GPS', cfg: { mode: 'static', ip: '192.168.10.5', mask: '255.255.255.0' } });
        [cam, ctl, ntp].forEach((h) => NL.connect(h, sw));
        return { sw, cam, ctl, ntp };
      },
      goals: (d) => [
        ['カメラAの SNTP サーバに 192.168.10.5 を設定', () => d.cam.sntpTarget() === ip2n('192.168.10.5')],
        ['カメラAの時刻同期に成功', () => NL.isSynced(d.cam)],
        ['制御コントローラの時刻同期に成功', () => NL.isSynced(d.ctl)],
        ['（任意）SNTPサーバの UDP 123 を CLOSED にして失敗（ポート到達不能）を確認', () => !!S.flags.sntpfail],
      ],
      hints: ['設定後は 64 秒ごとに自動で再同期します（RFC 4330 は 1 分未満の間隔での送信を禁じています）。'],
    },
    {
      id: 's5', title: 'Step 5：クラウドSNTPへの同期とポート制御（UDP 123 遮断テスト）',
      lead: 'カメラとコントローラは、ルータを越えてクラウド上の SNTP サーバ（198.51.100.123）に同期する設定です。ところが同期に失敗し続けています。',
      body: [
        'ルータのファイアウォールに「UDP 123 → DROP」のルールがあり、内側から外側へ出る SNTP 要求が捨てられています。ログで止まった場所を確認しましょう。',
        'ルータの設定で、このルールの動作を ALLOW に変えて（または削除して）から、各機器で「今すぐ同期」。',
        '戻りの応答は NAT の変換表に従って元の端末へ戻されます（行きで変換した送信元ポート宛て）。',
      ],
      build() {
        const sw = NL.add('switch', { name: '拠点L2スイッチ', x: 420, y: 400 });
        const cfg = (ip) => ({ mode: 'static', ip, mask: '255.255.255.0', gw: '192.168.10.1', sntp: '198.51.100.123' });
        const cam = NL.add('camera', { name: 'カメラA', x: 140, y: 250, clock: '1970', cfg: cfg('192.168.10.11') });
        const ctl = NL.add('controller', { name: '制御コントローラ', x: 140, y: 570, skew: -9 * 60000, cfg: cfg('192.168.10.20') });
        const rt = siteRouter({ fw: [{ proto: 'udp', port: 123, action: 'DROP' }] });
        const c = cloudSide({ sntp: true });
        NL.connect(cam, sw); NL.connect(ctl, sw); NL.connect(rt, sw, 'lan', true, 0);
        NL.connect(rt, c.gw, 'wan', true, 1, 0);
        return { sw, cam, ctl, rt, ...c };
      },
      goals: (d) => [
        ['ファイアウォールで UDP 123 が DROP されるのを確認', () => !!S.flags.fwdrop],
        ['ルータの UDP 123 ルールを ALLOW（または削除）', () => !d.rt.fw.rules.some((r) => r.proto === 'udp' && +r.port === 123 && r.action === 'DROP')],
        ['カメラAがクラウドSNTPと同期', () => NL.isSynced(d.cam)],
        ['制御コントローラがクラウドSNTPと同期', () => NL.isSynced(d.ctl)],
      ],
      hints: ['ポート疎通テストで UDP 123 を試すと、遮断時は「応答なし（OPEN|FILTERED）」になります。'],
    },
    {
      id: 's6', title: 'Step 6：現場トラブルシューティング演習（障害切り分け）',
      lead: '引き渡し直前の拠点で「カメラの時刻が合わない」「クラウドに状態が上がらない」と報告がありました。不具合は5つ。ログでパケットが止まった場所を探し、設定パネルで直しましょう。',
      body: [
        '目標: カメラA・カメラB・制御コントローラの3台すべてが、オンプレSNTPサーバ（192.168.10.5）と時刻同期し、クラウドの管理サーバ（198.51.100.10）へ到達できること。',
        '調べ方の例: 機器のバッジ（IP・時計）→ ポートLED → Ping（GW 192.168.10.1 → 管理サーバ）→ ルータのルーティングテーブル → ポートの待ち受け状態。',
      ],
      build() {
        const sw = NL.add('switch', { name: '拠点L2スイッチ', x: 410, y: 400 });
        const cfg = (ip, gw) => ({ mode: 'static', ip, mask: '255.255.255.0', gw, sntp: '192.168.10.5', mgmt: '198.51.100.10' });
        const camA = NL.add('camera', { name: 'カメラA', x: 130, y: 170, clock: '1970', cfg: cfg('192.168.10.11', '192.168.10.1') });
        const camB = NL.add('camera', { name: 'カメラB', x: 130, y: 400, clock: '1970', cfg: { mode: 'dhcp', sntp: '192.168.10.5', mask: '255.255.255.0' } });
        const ctl = NL.add('controller', { name: '制御コントローラ', x: 130, y: 630, skew: 6 * 60000, cfg: cfg('192.168.10.20', '192.168.10.2') });
        const ntp = NL.add('sntp', { name: 'オンプレSNTPサーバ', x: 470, y: 650, stratum: 1, refId: 'GPS', svc: { 'udp/123': 'closed' }, cfg: { mode: 'static', ip: '192.168.10.5', mask: '255.255.255.0', gw: '192.168.10.1' } });
        const rt = siteRouter({ noDefault: true, dhcp: { on: false, ntp: '192.168.10.5' } });
        const c = cloudSide({ mgmt: true });
        NL.connect(camA, sw, 'lan', false);
        NL.connect(camB, sw); NL.connect(ctl, sw); NL.connect(ntp, sw);
        NL.connect(rt, sw, 'lan', true, 0);
        NL.connect(rt, c.gw, 'wan', true, 1, 0);
        return { sw, camA, camB, ctl, ntp, rt, ...c };
      },
      goals: (d) => [
        ['① カメラAのリンクを復旧', () => d.camA.up],
        ['② カメラBが 192.168.10.x の通常アドレスを取得（固定IP、またはルータのDHCPを有効化）', () => routable24(d.camB)],
        ['③ コントローラのデフォルトGWを正しい値に修正', () => d.ctl.gw === ip2n('192.168.10.1')],
        ['④ ルータにデフォルトルート 0.0.0.0/0 を復旧', () => d.rt.hasDefault('203.0.113.1')],
        ['⑤ オンプレSNTPサーバの UDP 123 を OPEN に', () => d.ntp.svc['udp/123'] === 'open'],
        ['カメラA・カメラB・コントローラが全台時刻同期済み', () => [d.camA, d.camB, d.ctl].every((h) => NL.isSynced(h))],
        ['コントローラ → クラウド管理サーバへ到達', () => !!S.flags['status:' + d.ctl.id] || pinged(d.ctl, '198.51.100.10')],
      ],
      hints: [
        '時計が合わない機器が複数ある → まず共通の SNTP サーバ側を疑う（ポート到達不能の ICMP が返っていないか）。',
        'カメラBの IP がオレンジ（169.254）→ DHCPサーバがいない。ルータの DHCP サーバ機能を有効にすると、30 秒ごとの再試行で取得します。',
        'コントローラのログに「GW が ARP に応答しません」→ GW の IP を確認。',
        'ルータのログに「一致する経路がない」→ ルーティングテーブルを確認。',
      ],
    },
    {
      id: 'free', title: 'フリー配置（白紙から構成を作る）',
      lead: '「＋機器を追加」で機器を置き、「配線」モードで2台を順にタップしてケーブルをつなぎます。左側がオンプレ、右側がクラウド（インターネット側）です。',
      body: ['機器はドラッグで移動できます。ルータは LAN/WAN の2ポート、スイッチは8ポートです。'],
      build() { return {}; },
      goals: () => [],
      hints: [],
    },
  ]);

  NL.loadScenario = function (id) {
    const sc = SC.find((s) => s.id === id) || SC[0];
    NL.reset(1000 + SC.indexOf(sc));
    const d = sc.build();
    NL.cur = { sc, d, goals: sc.goals(d), done: false };
    return NL.cur;
  };
  NL.hostsList = hosts;
})();
