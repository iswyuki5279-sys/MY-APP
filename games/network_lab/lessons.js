'use strict';
/*
 * 基礎ドリルの教材（SPEC §4）
 * lesson: { title, step, terms, cards:[{h, body[]}], task:{title, subs[], widget}, quiz:[{id, type:'mc'|'tf'|'order', q, opts, ans, exp}] }
 *   type 'tf' の ans は 0=○、1=×。type 'order' の opts は正しい順に書く（画面ではシャッフルして出す）。
 * 文中の [[用語ID|表示]] は辞典へのリンク。表示された用語は辞典に登録される。
 */
(function () {
  const LESSONS = [
    {
      title: 'ネットワークってなに？', step: 's1', terms: ['network', 'packet', 'lan', 'utp', 'link', 'protocol', 'host'],
      cards: [
        { h: 'ネットワーク＝機器をつないだ町', body: ['[[network|ネットワーク]]は、PC やカメラなどの機器（[[host|ホスト]]）を線でつなぎ、データをやり取りできるようにしたしくみです。', '機器を建物、ケーブルを道路にたとえると、データは道路を走る荷物です。荷物には宛先が書かれていて、その送り方の約束ごとを[[protocol|プロトコル]]と呼びます。インターネットのプロトコルの多くは、[[rfc|RFC]] という公開文書で決められています。'] },
        { h: 'データは小分けにして送る', body: ['送りたいデータは小さく区切られ、宛先などの情報（[[header|ヘッダ]]）を付けた[[packet|パケット]]として送られます。', '建物や敷地の中の小さなネットワークを[[lan|LAN]]、離れた場所どうしを結ぶものを[[wan|WAN]]と呼びます。'] },
        { h: 'まずは「つながる」こと', body: ['いちばん下の土台は、ケーブルで機器を物理的につなぐことです（[[l1|物理層]]）。', '[[utp|LANケーブル]]を挿し、両端の機器が通信できる状態になることを[[link|リンクアップ]]と呼びます。多くの機器はポートのランプを点けて知らせます。リンクダウンのときは、どんな設定をしても何も流れません。'] },
        { h: '部材の選び方', body: ['機器の差し込み口（[[port-phy|ポート]]）には、LAN ケーブル用の[[rj45|RJ45]]と、光の部品を挿す SFP スロットがあります。LAN ケーブルは[[category|カテゴリ]]で性能が決まり、[[base-t|1000BASE-T]] では 1 区間 100 m までです（[[ieee|IEEE 802.3]]）。', '100 m を超える場所には[[fiber|光ファイバー]]を使います。芯の太い[[mmf|マルチモード]]と細い[[smf|シングルモード]]があり、両端に同じ規格の[[sfp|SFPモジュール]]（[[base-x|1000BASE-SX／LX]]）を挿します。LAN ケーブルにつなぎ直すには[[mc|メディアコンバータ]]を使います。', '[[camera|ネットワークカメラ]]の多くは[[poe|PoE]]で、LAN ケーブルから電気を受け取ります。電気を送る側と受け取る側を[[pse-pd|PSE／PD]]と呼びます。PoE に対応しないスイッチには、[[injector|PoEインジェクタ]]を足して電気を送ります。'] },
      ],
      task: { title: 'PC とプリンタをスイッチでつなぎ、データを送る', widget: 'connect', subs: ['インベントリから[[utp|LANケーブル]]を取り出す', 'PC とスイッチをつなぐ（ランプが点く）', 'プリンタとスイッチをつなぐ', 'PC からプリンタへデータを送る'] },
      quiz: [
        { id: 'q0-1', type: 'mc', q: 'ケーブルが抜けてリンクダウンしているポートについて、正しいものはどれ？', opts: ['設定が正しければ通信できる', 'どんなデータも流れない', 'ブロードキャストだけは流れる', '速度が遅くなるだけ'], ans: 1, exp: 'リンクダウンは[[l1|物理層]]で道が切れている状態です。上の層の設定が正しくても、フレームは一切流れません。' },
        { id: 'q0-2', type: 'tf', q: 'LANケーブル（より対線）の 1 区間は、規格上 100 m までである。', ans: 0, exp: 'IEEE 802.3 の 10BASE-T／100BASE-TX／1000BASE-T では、[[utp|より対線]] 1 区間の最大長は 100 m です。それより遠い場所には[[fiber|光ファイバー]]などを使います。' },
        { id: 'q0-3', type: 'mc', q: 'ネットワークでデータを送るときの「約束ごと（手順と形式）」を何と呼ぶ？', opts: ['プロトコル', 'パケット', 'ポート', 'ケーブル'], ans: 0, exp: '[[protocol|プロトコル]]です。IP・ARP・DHCP なども、それぞれ RFC という文書で定められたプロトコルです。' },
      ],
    },
    {
      title: 'MACアドレスとスイッチ', step: 's1', terms: ['mac', 'switch', 'mac-table', 'flooding', 'broadcast', 'frame', 'ethernet'],
      cards: [
        { h: '機器の名札＝MACアドレス', body: ['LAN の中で相手を区別するのに使う番号が[[mac|MACアドレス]]です。02:1a:2b:3c:4d:5e のように、16 進数 2 桁を 6 組並べて書きます（48 ビット）。', 'データは、宛先と送信元の MAC アドレスを書いた[[frame|フレーム]]に入れて送られます。この送り方の規格が[[ethernet|イーサネット]]です。'] },
        { h: 'スイッチは覚えながら配る', body: ['[[switch|L2スイッチ]]は、届いたフレームの送信元 MAC アドレスと、届いたポートを[[mac-table|MACアドレステーブル]]に覚えます。', '宛先の MAC アドレスが表にあればそのポートだけへ送ります。表にないとき、または全員宛ての[[broadcast|ブロードキャスト]]のときは、受け取ったポート以外の全ポートへ流します。これを[[flooding|フラッディング]]と呼びます。'] },
      ],
      task: { title: 'スイッチの学習を観察する', widget: 'mac', subs: ['まだ表にない宛先へ送り、フラッディングを見る（例：A → C）', 'すでに表にある宛先へ送り、1 ポートだけに届くのを見る（例：C → A）', 'MACアドレステーブルに 3 台分をそろえる'] },
      quiz: [
        { id: 'q1-1', type: 'mc', q: 'スイッチの MAC アドレステーブルに登録されるのは、受け取ったフレームのどの情報？', opts: ['宛先MACアドレスと受信ポート', '送信元MACアドレスと受信ポート', '宛先IPアドレスと受信ポート', '送信元IPアドレスと受信ポート'], ans: 1, exp: 'スイッチは「その送信元は、このポートの先にいる」と覚えます。IP アドレスは見ません。' },
        { id: 'q1-2', type: 'mc', q: '宛先MACアドレスがまだテーブルにないフレームを受け取ったとき、スイッチはどうする？', opts: ['捨てる', '送り元に返す', '受け取ったポート以外の全ポートへ流す', 'ルータへ送る'], ans: 2, exp: '[[flooding|フラッディング]]します。宛先の機器が返事をすれば、その機器の MAC アドレスも学習されます。' },
        { id: 'q1-3', type: 'tf', q: 'ff:ff:ff:ff:ff:ff を宛先にしたフレームは、同じ L2 ネットワークの全機器に届く。', ans: 0, exp: 'すべてのビットが 1 の MAC アドレスは[[broadcast|ブロードキャスト]]です。ルータはこれを別のネットワークへ転送しません。' },
      ],
    },
    {
      title: 'IPアドレス', step: 's2', terms: ['ip', 'ipaddr', 'ipv4', 'static', 'header'],
      cards: [
        { h: '住所にあたるのが IP アドレス', body: ['ネットワークをまたいで届けるには、名札（MAC アドレス）とは別に住所が必要です。それが[[ipaddr|IPアドレス]]です。', '[[ipv4|IPv4]] では 32 ビットの数を 8 ビットずつ 4 つに区切り、192.168.10.11 のように 10 進数で書きます。'] },
        { h: '4 つの数は、どれも 0〜255', body: ['8 ビットで表せる数は 0〜255 なので、256 以上は書けません。数は必ず 4 つです。', '[[ip|IP]] パケットの[[header|ヘッダ]]には、送信元と宛先の IP アドレスが入っています（RFC 791）。'] },
        { h: '手で決めるか、もらうか', body: ['人が機器に IP アドレスを直接入れることを[[static|固定IP]]と呼びます。カメラやサーバのように、アドレスが変わると困る機器でよく使い、現場で機器を使える状態に準備する作業（[[kitting|キッティング]]）でよく行います。', '自動で配ってもらう方法（DHCP）は、レッスン 5 で学びます。'] },
      ],
      task: { title: '正しい IP アドレスを見分け、封筒に書いて送る', widget: 'ip', subs: ['5 つの書き方を「正しい／誤り」に仕分ける', '封筒の宛先にプリンタの IP アドレスを書く', '送信元に自分（PC）の IP アドレスを書いて送る'] },
      quiz: [
        { id: 'q2-1', type: 'mc', q: 'IPv4 アドレスとして正しい書き方はどれ？', opts: ['192.168.10.256', '192.168.10', '10.0.0.1', '172.16.1.1.1'], ans: 2, exp: '数は 4 つで、それぞれ 0〜255 です。256 は範囲外、3 つや 5 つの数は IPv4 アドレスの形ではありません。' },
        { id: 'q2-2', type: 'mc', q: 'IPv4 アドレスは何ビット？', opts: ['8 ビット', '16 ビット', '32 ビット', '48 ビット'], ans: 2, exp: '32 ビットです（RFC 791）。48 ビットなのは[[mac|MACアドレス]]です。' },
        { id: 'q2-3', type: 'tf', q: 'IP パケットのヘッダには、送信元と宛先の両方の IP アドレスが入っている。', ans: 0, exp: '両方入っています。返事を返すときは、受け取ったパケットの送信元を宛先にして送ります。' },
      ],
    },
    {
      title: 'サブネットマスク', step: 's2', terms: ['subnetmask', 'prefix', 'netpart', 'subnet', 'netaddr', 'cidr'],
      cards: [
        { h: '住所の「町名」と「番地」', body: ['IP アドレスは、前半の[[netpart|ネットワーク部]]（どのネットワークか）と、後半のホスト部（その中のどの機器か）に分かれます。', 'その境目を示すのが[[subnetmask|サブネットマスク]]です。'] },
        { h: 'マスクは 1 の並び', body: ['255.255.255.0 を 2 進数にすると、1 が 24 個、0 が 8 個並びます。1 の部分がネットワーク部です。', 'これを /24 とも書きます（[[prefix|プレフィックス長]]、[[cidr|CIDR]] 表記）。'] },
        { h: '同じネットワークかの判定', body: ['送る前に、自分の IP と宛先の IP を自分のマスクで切り出し、ネットワーク部を比べます。同じなら直接届けられ、違えばルータに預けます。', 'ホスト部が全部 0 のアドレスと全部 1 のアドレスは、ネットワークそのものと全員宛て（[[netaddr|ネットワークアドレス／ブロードキャストアドレス]]）なので、機器には付けません。'] },
      ],
      task: { title: 'マスクを動かして、同じネットワークかを判定する', widget: 'subnet', subs: ['/24 のまま、2 台が同じネットワークか判定する', 'マスクを /16 にして、もう一度判定する', 'ランダムに出る問題に 3 問正解する'] },
      quiz: [
        { id: 'q3-1', type: 'mc', q: '255.255.255.0 をプレフィックス長で書くと？', opts: ['/8', '/16', '/24', '/32'], ans: 2, exp: '255 は 2 進数で 1 が 8 個。それが 3 つで 24 個なので /24 です。' },
        { id: 'q3-2', type: 'mc', q: 'マスク /24 のとき、192.168.10.20 と同じネットワークにあるのはどれ？', opts: ['192.168.11.20', '192.168.10.200', '192.168.1.20', '10.168.10.20'], ans: 1, exp: '/24 では先頭の 3 つの数（192.168.10）がネットワーク部です。一致するのは 192.168.10.200 だけです。' },
        { id: 'q3-3', type: 'mc', q: '192.168.10.0/24 で、機器に付けてはいけないアドレスはどれ？', opts: ['192.168.10.1', '192.168.10.100', '192.168.10.254', '192.168.10.255'], ans: 3, exp: 'ホスト部がすべて 1 の 192.168.10.255 はブロードキャストアドレスです。ホスト部がすべて 0 の 192.168.10.0 も機器には付けません。' },
      ],
    },
    {
      title: 'ARP（名札の調べ方）', step: 's1', terms: ['arp', 'arp-table', 'broadcast', 'mac'],
      cards: [
        { h: '住所はわかる、名札がわからない', body: ['同じネットワークの相手に送るとき、IP アドレスはわかっていても、フレームに書く[[mac|MACアドレス]]はまだわかりません。', 'そこで[[arp|ARP]]を使います（RFC 826）。'] },
        { h: '呼びかけて、本人が答える', body: ['送り手は「192.168.1.30 の人はいますか？」という ARP 要求を、[[broadcast|ブロードキャスト]]で全員に送ります。', 'そのアドレスを持つ機器だけが、自分の MAC アドレスを ARP 応答で送り手に返します。', 'わかった対応は[[arp-table|ARPテーブル]]に記録され、次からは呼びかけずに送れます。'] },
      ],
      task: { title: 'ARP で相手の MAC アドレスを調べてから送る', widget: 'arp', subs: ['ARP 要求をブロードキャストする', '応答する機器をタップする', 'ARP テーブルを使って、本番のデータを相手だけに送る'] },
      quiz: [
        { id: 'q4-1', type: 'mc', q: 'ARP で調べるのは何？', opts: ['MACアドレスからIPアドレス', 'IPアドレスからMACアドレス', 'IPアドレスからポート番号', '機器の名前からIPアドレス'], ans: 1, exp: '[[arp|ARP]]は、IP アドレスがわかっている相手の MAC アドレスを調べます。' },
        { id: 'q4-2', type: 'mc', q: 'ARP 要求の宛先MACアドレスは？', opts: ['相手のMACアドレス', 'ルータのMACアドレス', 'ff:ff:ff:ff:ff:ff（ブロードキャスト）', '00:00:00:00:00:00'], ans: 2, exp: '相手の MAC アドレスがわからないので、全員宛てのブロードキャストで送ります。応答は要求元だけに返ります（ユニキャスト）。' },
        { id: 'q4-3', type: 'order', q: 'ARP を使って、初めての相手にデータを送るまでを順に並べよう。', opts: ['ARP 要求をブロードキャストする', '相手が ARP 応答を返す', 'ARP テーブルに登録する', '相手の MAC アドレス宛てにデータを送る'], exp: 'RFC 826 の流れです。2 回目からは ARP テーブルを見るので、呼びかけは省けます。' },
      ],
    },
    {
      title: 'DHCPとリンクローカル', step: 's1', terms: ['dhcp', 'dhcp-server', 'linklocal', 'arp-probe'],
      cards: [
        { h: '住所を自動でもらう', body: ['[[dhcp|DHCP]]を使うと、機器は IP アドレス・サブネットマスク・ゲートウェイなどを[[dhcp-server|DHCPサーバ]]から自動でもらえます（RFC 2131）。', 'やり取りは DISCOVER（サーバを探す）→ OFFER（提案）→ REQUEST（申し込み）→ ACK（承認）の 4 つです。クライアントは UDP 68、サーバは UDP 67 を使います。'] },
        { h: 'もらえないときは「あだ名」', body: ['DHCP サーバが見つからないと、多くの機器は 169.254.0.0/16 の[[linklocal|リンクローカルアドレス]]を自分で決めます（RFC 3927）。', '169.254.1.0〜169.254.254.255 から 1 つ選び、[[arp-probe|ARP Probe]] を 3 回送って、誰も使っていないことを確かめてから使います。'] },
        { h: '近所でしか通じない', body: ['リンクローカルアドレスの機器は、同じ L2（同じスイッチの先）の機器とは通信できます。', 'しかし、ルータはリンクローカルを送信元や宛先に持つパケットを転送しません。169.254 の機器を見つけたら「DHCP サーバに届いていない」というサインです。'] },
      ],
      task: { title: 'DHCP の流れと、リンクローカルへの切り替わりを確かめる', widget: 'dhcp', subs: ['DHCP の 4 つのメッセージを正しい順にタップする', 'DHCP サーバを止めてカメラを再起動し、169.254 になるのを見る', '169.254 のカメラからルータの先へ送れないことを確かめる'] },
      quiz: [
        { id: 'q5-1', type: 'order', q: 'DHCP でアドレスをもらうまでのメッセージを順に並べよう。', opts: ['DISCOVER', 'OFFER', 'REQUEST', 'ACK'], exp: 'RFC 2131 の流れです。クライアントがサーバを探し（DISCOVER）、サーバが提案し（OFFER）、クライアントが申し込み（REQUEST）、サーバが承認します（ACK）。' },
        { id: 'q5-2', type: 'mc', q: 'DHCP サーバが見つからないとき、機器が自分で付けるアドレスの範囲は？', opts: ['192.168.0.0/16', '10.0.0.0/8', '169.254.0.0/16', '127.0.0.0/8'], ans: 2, exp: 'RFC 3927 のリンクローカルアドレス 169.254.0.0/16 です。' },
        { id: 'q5-3', type: 'tf', q: 'リンクローカルアドレスの機器は、ルータを越えてクラウドのサーバと通信できる。', ans: 1, exp: 'できません。RFC 3927 により、ルータはリンクローカルを送信元や宛先に持つパケットを転送しません。' },
      ],
    },
    {
      title: 'デフォルトゲートウェイ', step: 's3', terms: ['gateway', 'router', 'wan', 'onu', 'cloud'],
      cards: [
        { h: '町の外へは郵便局に預ける', body: ['宛先が自分と違うネットワークだと、ARP で呼びかけても相手は答えません（ARP は同じネットワークの中だけで使います）。', 'そこで、外へ出るパケットはまず[[router|ルータ]]に預けます。この預け先が[[gateway|デフォルトゲートウェイ]]です。'] },
        { h: 'IP はそのまま、MAC だけゲートウェイ', body: ['端末は、宛先 IP アドレスは最終目的地のままにして、フレームの宛先 MAC アドレスだけをゲートウェイ（ルータの LAN 側）にして送ります。', 'ゲートウェイは自分と同じネットワークにあるアドレスでなければなりません。設定がない、または間違っていると、外へは一切出られません。ルータの外側は[[onu|ONU]]を通って[[wan|WAN]]や[[cloud|クラウド]]へつながります。'] },
      ],
      task: { title: '別ネットワークのサーバへ送る', widget: 'gateway', subs: ['フレームの宛先 MAC アドレスを正しく選ぶ', 'PC にデフォルトゲートウェイを設定する', 'クラウドのサーバへ送って届ける'] },
      quiz: [
        { id: 'q6-1', type: 'mc', q: '192.168.10.20/24 の PC が 198.51.100.10 に送るとき、フレームの宛先MACアドレスは？', opts: ['198.51.100.10 の機器のMACアドレス', 'デフォルトゲートウェイ（ルータ LAN 側）のMACアドレス', 'ff:ff:ff:ff:ff:ff', '自分のMACアドレス'], ans: 1, exp: '別ネットワーク宛てなので、宛先 MAC はゲートウェイにします。宛先 IP は 198.51.100.10 のままです。' },
        { id: 'q6-2', type: 'mc', q: 'PC 192.168.10.20/24 のデフォルトゲートウェイとして使えるのは？', opts: ['192.168.10.1', '192.168.20.1', '198.51.100.1', '0.0.0.0'], ans: 0, exp: 'ゲートウェイは自分と同じネットワーク（192.168.10.0/24）になければなりません。' },
        { id: 'q6-3', type: 'tf', q: 'デフォルトゲートウェイが未設定でも、同じネットワークの機器とは通信できる。', ans: 0, exp: 'できます。同じネットワークの相手には ARP で直接届けるので、ゲートウェイは使いません。' },
      ],
    },
    {
      title: 'ルーティングとデフォルトルート', step: 's3', terms: ['routing', 'routing-table', 'default-route', 'longest', 'nexthop', 'ttl'],
      cards: [
        { h: 'ルータの案内板', body: ['ルータは[[routing-table|ルーティングテーブル]]を見て、パケットをどの出口から、次にどの相手（[[nexthop|ネクストホップ]]）へ送るかを決めます。これを[[routing|ルーティング]]と呼びます。'] },
        { h: 'いちばんくわしい案内を選ぶ', body: ['宛先 IP アドレスと各経路を、経路のマスクで切り出して比べます。', '一致する経路が複数あれば、プレフィックスが最も長い（くわしい）ものを選びます（[[longest|ロンゲストマッチ]]）。'] },
        { h: 'その他はすべてこちら', body: ['0.0.0.0/0 の経路は、どの宛先にも一致する「その他すべて」の案内です（[[default-route|デフォルトルート]]）。拠点ルータでは、インターネット側の次の相手を指すのが一般的です。', 'これがないと、ほかの経路に当てはまらない宛先は捨てられます。ルータは転送のたびに[[ttl|TTL]]を 1 減らします。'] },
      ],
      task: { title: 'パケットを一致する経路へ振り分ける', widget: 'route', subs: ['4 つのパケットを、正しい経路に振り分ける', 'デフォルトルートを消して、インターネット宛てが捨てられるのを見る'] },
      quiz: [
        { id: 'q7-1', type: 'mc', q: '経路 192.168.20.0/24 と 0.0.0.0/0 があるとき、192.168.20.7 宛てはどちらを使う？', opts: ['0.0.0.0/0', '192.168.20.0/24', 'どちらにも一致しないので破棄', '両方に送る'], ans: 1, exp: '両方に一致しますが、/24 の方が長い（くわしい）ので、[[longest|ロンゲストマッチ]]で 192.168.20.0/24 を使います。' },
        { id: 'q7-2', type: 'tf', q: 'デフォルトルート 0.0.0.0/0 は、どの宛先 IP アドレスとも一致する。', ans: 0, exp: 'プレフィックス長が 0 なので比べる部分がなく、すべての宛先に一致します。' },
        { id: 'q7-3', type: 'mc', q: 'ルータがパケットを転送するたびに、IP ヘッダの TTL はどうなる？', opts: ['1 増える', '1 減る', '変わらない', '0 に戻る'], ans: 1, exp: '1 減ります（RFC 791）。0 になったパケットは捨てられ、送り元に ICMP 時間超過が返ります。' },
      ],
    },
    {
      title: 'プライベート／グローバルとNAT', step: 's3', terms: ['private', 'global', 'nat', 'internet', 'dynamicport'],
      cards: [
        { h: '内線番号と代表番号', body: ['組織の中では、自由に使える[[private|プライベートアドレス]]（10.0.0.0/8、172.16.0.0/12、192.168.0.0/16）を使います（RFC 1918）。', '[[internet|インターネット]]にはプライベートアドレス宛ての経路がないので、そのままでは返事が戻ってきません。'] },
        { h: 'ルータが付け替える', body: ['外へ出るとき、ルータが送信元を、ルータ WAN 側の[[global|グローバルアドレス]]に書き換えます。これが[[nat|NAT]]です。', 'ポート番号まで書き換える方式を NAPT と呼び、1 つのグローバルアドレスを多くの機器で共有できます（JPNIC）。ルータは対応を変換表に記録し、戻ってきた返事の宛先を元に戻します。'] },
      ],
      task: { title: 'NAPT の変換表を作り、返事を正しく届ける', widget: 'nat', subs: ['PC1 の送信元を、ルータの WAN 側アドレスに変換する', 'PC2 の送信元ポートを、重ならない番号に変換する', '戻ってきた返事を、変換表を見て正しい PC へ届ける'] },
      quiz: [
        { id: 'q8-1', type: 'mc', q: 'RFC 1918 のプライベートアドレスはどれ？', opts: ['198.51.100.10', '172.20.1.5', '192.0.2.1', '203.0.113.2'], ans: 1, exp: '172.16.0.0/12（172.16.0.0〜172.31.255.255）に含まれる 172.20.1.5 です。ほかの 3 つは文書用に予約されたアドレス（RFC 5737）です。' },
        { id: 'q8-2', type: 'mc', q: 'NAPT が、アドレスだけを変換する NAT と違う点は？', opts: ['MACアドレスも変換する', 'TCP/UDP のポート番号も変換する', '通信を暗号化する', 'DHCP でアドレスを配る'], ans: 1, exp: 'NAPT は IP アドレスに加えてポート番号も変換し、1 つのグローバルアドレスを複数の機器で共有できます（JPNIC「NAT/NAPTとは」）。' },
        { id: 'q8-3', type: 'tf', q: 'NAT を使わずにプライベートアドレスのまま外へ送ると、返事は送り元まで戻ってこない。', ans: 0, exp: 'インターネット側にはプライベートアドレス宛ての経路がないため、返事は途中のルータで捨てられます（行きの通信が事業者のフィルタで捨てられることもあります）。' },
      ],
    },
    {
      title: 'ポート番号', step: 's5', terms: ['port', 'wellknown', 'dynamicport', 'tcp', 'udp', 'handshake', 'firewall'],
      cards: [
        { h: '建物の中の部屋番号', body: ['IP アドレスで機器が決まっても、その中のどのプログラムに渡すかは決まりません。それを決めるのが[[port|ポート番号]]（0〜65535）です。', '同じサーバでも、SSH は TCP 22、HTTPS は TCP 443、時刻（NTP/SNTP）は UDP 123 で待ち受けます。'] },
        { h: '番号の 3 つの範囲', body: ['0〜1023 は用途が決められた[[wellknown|ウェルノウンポート番号]]、1024〜49151 は登録ポート番号、49152〜65535 は誰でも使える[[dynamicport|ダイナミック／プライベートポート番号]]です（RFC 6335・JPNIC）。', '通信を始める側は、送信元ポートに一時的な番号を使うことが多く、返事はその番号に戻ってきます。'] },
        { h: 'TCP と UDP、開いている・閉じている', body: ['[[tcp|TCP]]は接続を確立してから送り（[[handshake|3ウェイハンドシェイク]]）、[[udp|UDP]]はすぐに送ります。', '待ち受けていない（CLOSED）ポートに届くと、TCP なら RST、UDP なら ICMP ポート到達不能が返ります。[[firewall|ファイアウォール]]で遮断されると、何も返ってきません。'] },
      ],
      task: { title: 'データを正しい部屋に届け、番号を仕分ける', widget: 'port', subs: ['届いた 4 つのパケットを、正しいポートへ渡す', 'ポート番号を 3 つの範囲に仕分ける'] },
      quiz: [
        { id: 'q9-1', type: 'mc', q: 'SNTP（時刻同期）のサーバが待ち受けるのは？', opts: ['TCP 22', 'UDP 67', 'UDP 123', 'TCP 443'], ans: 2, exp: 'NTP/SNTP は UDP 123 です（RFC 5905）。UDP 67 は DHCP サーバ、TCP 22 は SSH、TCP 443 は HTTPS です。' },
        { id: 'q9-2', type: 'mc', q: '50123 番はどの範囲？', opts: ['ウェルノウンポート番号', '登録ポート番号', 'ダイナミック／プライベートポート番号', 'ポート番号として使えない'], ans: 2, exp: '49152〜65535 はダイナミック／プライベートポート番号です。' },
        { id: 'q9-3', type: 'tf', q: 'ファイアウォールで DROP（遮断）されたとき、送った側には必ずエラーの知らせが返る。', ans: 1, exp: 'DROP は知らせずに捨てるので、送った側はタイムアウトで気づきます。ポートが閉じている（CLOSED）ときは、RST や ICMP ポート到達不能が返ります。' },
      ],
    },
    {
      title: '時刻同期（SNTP）', step: 's4', terms: ['ntp', 'sntp', 'stratum', 'timestamp', 'timesync', 'closed'],
      cards: [
        { h: 'なぜ時計を合わせる？', body: ['録画映像や制御ログは、時刻がそろっていないと出来事の順番を比べられません（[[timesync|時刻同期]]）。', '電源を入れてから一度も時刻を合わせていない機器の時計は、1970 年 1 月 1 日になっていることがよくあります。'] },
        { h: '時報サーバに聞く', body: ['[[sntp|SNTP]]は、[[ntp|NTP]]を簡単にした時計合わせのしくみです（RFC 5905 §14）。機器は UDP 123 へ要求（mode 3）を送り、サーバは応答（mode 4）します。', '時刻の元からの段数を[[stratum|Stratum]]と呼び、GPS から直接時刻を得るサーバは Stratum 1 です。インターネットに出られない[[closed|閉域網]]（[[onprem|オンプレミス]]だけのネットワーク）では、GPS 付きのサーバを敷地内に置きます。'] },
        { h: '4 つの時刻でずれを計算する', body: ['[[timestamp|T1]]：機器が送った時刻（機器の時計）、T2：サーバが受けた時刻、T3：サーバが返した時刻（サーバの時計）、T4：機器が受けた時刻（機器の時計）。', '時計のずれ θ = ((T2−T1)+(T3−T4))/2、往復の遅延 δ = (T4−T1)−(T3−T2) です（RFC 5905）。行きと帰りにかかる時間が同じなら、ずれは正確に求まります。'] },
      ],
      task: { title: 'T1〜T4 を集めて、時計のずれを直す', widget: 'sntp', subs: ['SNTP の要求を送り、T1〜T4 を集める', 'ずれを求める式を選ぶ', '時計を補正して、正しい時刻に合わせる'] },
      quiz: [
        { id: 'q10-1', type: 'mc', q: 'SNTP で時計のずれ θ を求める式は？', opts: ['(T4−T1)−(T3−T2)', '((T2−T1)+(T3−T4))/2', 'T3−T2', '(T1+T4)/2'], ans: 1, exp: 'RFC 5905 のとおり θ = ((T2−T1)+(T3−T4))/2 です。(T4−T1)−(T3−T2) は往復の遅延 δ です。' },
        { id: 'q10-2', type: 'mc', q: 'GPS から直接時刻を得ている NTP サーバの Stratum は？', opts: ['0', '1', '2', '16'], ans: 1, exp: 'Stratum 1 は一次参照（GPS など）です。2〜15 は二次参照、16 は同期していない状態です（RFC 5905）。' },
        { id: 'q10-3', type: 'tf', q: 'インターネットに出られない閉域網でも、敷地内に GPS 付きの SNTP サーバを置けば、機器の時刻を合わせられる。', ans: 0, exp: '合わせられます。シミュレータの Step 4 がこの構成です。' },
      ],
    },
    {
      title: 'トラブルの切り分け', step: 's6', terms: ['troubleshoot', 'layer', 'ping', 'icmp', 'l1'],
      cards: [
        { h: '下の層から順に', body: ['通信できないときは、下の層から順に確かめます（[[troubleshoot|切り分け]]、[[layer|階層]]）。下の層が壊れていると、上の層の設定が正しくても通りません。', '① ランプ・ケーブル・電源（[[l1|L1]]）→ ② IP アドレスとマスク → ③ ゲートウェイ → ④ ルータの経路 → ⑤ ポートとファイアウォール。'] },
        { h: 'Ping とログで「どこまで届いたか」', body: ['[[ping|Ping]]（[[icmp|ICMP]]）で、近い相手から順に届くかを試します。ゲートウェイには届くのに外に届かないなら、問題はルータより先です。', 'ICMP の「ネットワーク到達不能」は途中のルータに経路がないことを、「ポート到達不能」は相手のポートが閉じていることを知らせます。'] },
      ],
      task: { title: '3 つの症例の原因を当てる', widget: 'trouble', subs: ['症例 1 の原因を当てる', '症例 2 の原因を当てる', '症例 3 の原因を当てる'] },
      quiz: [
        { id: 'q11-1', type: 'order', q: '通信できないときの確認を、基本の順に並べよう。', opts: ['ランプ・ケーブル・電源', 'IPアドレスとマスク', 'デフォルトゲートウェイ', 'ルータの経路', 'ポートとファイアウォール'], exp: '下の層から順に確かめるのが基本です。下の層の問題は、上の層の確認結果をすべておかしく見せます。' },
        { id: 'q11-2', type: 'mc', q: 'カメラの IP が 169.254.33.7 になっていた。最も疑わしい原因は？', opts: ['ケーブルが長すぎる', 'DHCP サーバに届いていない（またはサーバがない）', 'ファイアウォールの設定', 'NAT の設定'], ans: 1, exp: '169.254 は DHCP でアドレスをもらえなかったときのリンクローカルアドレスです（RFC 3927）。DHCP サーバの有無と、そこまでの経路を確かめます。' },
        { id: 'q11-3', type: 'mc', q: 'PC からゲートウェイへの Ping は成功し、クラウドのサーバへの Ping には「ネットワーク到達不能（通知元 192.168.10.1）」が返った。原因は？', opts: ['PC のケーブルが抜けている', 'PC のゲートウェイ設定が間違っている', 'ルータに宛先への経路（デフォルトルートなど）がない', 'サーバのポートが閉じている'], ans: 2, exp: 'ゲートウェイまでは届いており、ルータ（192.168.10.1）が「経路がない」と知らせています。ルーティングテーブルを確かめます。' },
      ],
    },
  ];
  window.NLLESSONS = LESSONS;

  // ================== 操作課題（ウィジェット） ==================
  const W = (window.NLWIDGETS = {});
  const n2b = (n) => n.toString(2).padStart(8, '0');
  const ip2n = (s) => s.split('.').reduce((a, x) => a * 256 + +x, 0) >>> 0;
  const n2ip = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
  const mask = (p) => (p ? (0xffffffff << (32 - p)) >>> 0 : 0);
  const net = (ip, p) => (ip & mask(p)) >>> 0;
  const say = (el, html, cls = '') => { const m = el.querySelector('.wmsg'); if (m) { m.className = 'wmsg ' + cls; m.innerHTML = html; } };

  // レッスン 0：ケーブルでつないで送る
  W.connect = function (el, api) {
    const st = { cable: 2, wiring: false, from: null, pc: false, pr: false, sent: false };
    const node = (id, x, label, sub) => `<g class="wn${st.from === id ? ' sel' : ''}" data-a="n:${id}" transform="translate(${x},70)"><rect x="-52" y="-24" width="104" height="48" rx="9"/><text y="-3">${label}</text><text class="s" y="13">${sub}</text></g>`;
    const draw = () => {
      const led = (on, x) => `<circle cx="${x}" cy="70" r="5" class="wled${on ? ' on' : ''}"/>`;
      el.innerHTML = `<div class="winv"><button data-a="cable" class="${st.wiring ? 'on' : ''}" ${st.cable ? '' : 'disabled'}>LANケーブル ×${st.cable}</button><span class="dimt">${st.wiring ? 'つなぐ 2 台を順にタップ' : 'ケーブルを取り出してください'}</span></div>
        <svg viewBox="0 0 520 140" class="wsvg">
          ${st.pc ? '<line x1="112" y1="70" x2="208" y2="70" class="wl on"/>' : ''}${st.pr ? '<line x1="312" y1="70" x2="408" y2="70" class="wl on"/>' : ''}
          ${node('pc', 60, 'PC', '192.168.1.10')}${node('sw', 260, 'スイッチ', 'L2')}${node('pr', 460, 'プリンタ', '192.168.1.30')}
          ${led(st.pc, 112)}${led(st.pc, 208)}${led(st.pr, 312)}${led(st.pr, 408)}
          ${st.sent ? '<circle r="9" class="wpk"><animateMotion dur="1.4s" fill="freeze" path="M60,70 L460,70"/></circle>' : ''}
        </svg>
        <div class="btns"><button data-a="send" class="pri">PC からプリンタへ送る</button></div><p class="wmsg"></p>`;
    };
    draw();
    el.onclick = (e) => {
      const a = e.target.closest('[data-a]');
      if (!a) return;
      const k = a.dataset.a;
      if (k === 'cable') { st.wiring = !st.wiring; st.from = null; if (st.wiring) api.done(0); draw(); return; }
      if (k === 'send') {
        if (!(st.pc && st.pr)) { draw(); say(el, 'プリンタまでの道がまだつながっていません。両方の機器をスイッチにつなぎましょう。', 'ng'); return; }
        st.sent = true; draw(); say(el, '届きました！ ケーブルでつながり（リンクアップ）、スイッチがフレームをプリンタへ渡しました。', 'ok'); setTimeout(() => api.done(3), 1400); return;
      }
      if (k.startsWith('n:')) {
        const id = k.slice(2);
        if (!st.wiring) { say(el, '先に「LANケーブル」を取り出してください。', 'ng'); return; }
        if (!st.from) { st.from = id; draw(); say(el, 'もう 1 台をタップ'); return; }
        const pair = [st.from, id].sort().join('-');
        st.from = null;
        if (pair === 'pc-sw' && !st.pc) { st.pc = true; st.cable--; api.done(1); }
        else if (pair === 'pr-sw' && !st.pr) { st.pr = true; st.cable--; api.done(2); }
        else if (pair === 'pc-pr') { draw(); say(el, 'この課題では、スイッチを中心にしてつなぎます。', 'ng'); return; }
        else { draw(); say(el, 'その 2 台はつなげません。', 'ng'); return; }
        if (!st.cable) st.wiring = false;
        draw(); say(el, '両端のランプが点きました（リンクアップ）。', 'ok');
      }
    };
  };

  // レッスン 1：MACアドレステーブルの学習
  W.mac = function (el, api) {
    const H = { A: { mac: '02:00:00:00:00:0a', port: 1 }, B: { mac: '02:00:00:00:00:0b', port: 2 }, C: { mac: '02:00:00:00:00:0c', port: 3 } };
    const table = {};
    let lit = [], last = '';
    const draw = () => {
      const ys = { A: 40, B: 110, C: 180 };
      el.innerHTML = `<svg viewBox="0 0 520 220" class="wsvg">
        ${Object.entries(H).map(([k, h]) => `<line x1="150" y1="${ys[k]}" x2="330" y2="110" class="wl ${lit.includes(k) ? 'hot' : ''}"/><g class="wn" transform="translate(80,${ys[k]})"><rect x="-70" y="-20" width="140" height="40" rx="8"/><text y="-2">PC ${k}</text><text class="s" y="13">${h.mac}</text></g>`).join('')}
        <g class="wn" transform="translate(400,110)"><rect x="-70" y="-40" width="140" height="80" rx="9"/><text y="-12">スイッチ</text><text class="s" y="8">P1→A  P2→B  P3→C</text></g></svg>
        <div class="btns">${['A>C', 'C>A', 'B>A', 'A>B'].map((x) => `<button data-a="${x}">${x.replace('>', ' → ')} に送る</button>`).join('')}</div>
        <table class="tbl mono"><tr><th>MACアドレス</th><th>ポート</th></tr>${Object.keys(table).length ? Object.entries(table).map(([m, p]) => `<tr><td>${m}</td><td>P${p}</td></tr>`).join('') : '<tr><td colspan="2" class="dimt">（空）</td></tr>'}</table><p class="wmsg">${last}</p>`;
    };
    draw();
    el.onclick = (e) => {
      const a = e.target.closest('[data-a]');
      if (!a) return;
      const [s, d] = a.dataset.a.split('>');
      const learned = !table[H[s].mac];
      table[H[s].mac] = H[s].port;
      const known = !!table[H[d].mac];
      if (known) { lit = [s, d]; last = `<span class="ok">宛先 ${d} の MAC は表にあるので、P${H[d].port} だけへ転送しました。</span>`; api.done(1); }
      else { lit = ['A', 'B', 'C']; last = `<span class="warn">宛先 ${d} の MAC はまだ表にないので、受け取ったポート以外の全ポートへフラッディングしました。</span>`; api.done(0); }
      if (learned) last += `<br>送信元 ${s} の MAC（${H[s].mac}）を P${H[s].port} として学習しました。`;
      if (Object.keys(table).length === 3) api.done(2);
      draw();
    };
  };

  // レッスン 2：IPアドレスの書き方と封筒
  W.ip = function (el, api) {
    const items = [['192.168.10.5', true, '数が 4 つで、どれも 0〜255。'], ['192.168.1.300', false, '300 は 255 を超えています。'], ['172.16.0.1', true, '数が 4 つで、どれも 0〜255。'], ['10.20.30', false, '数が 3 つしかありません。'], ['192.168.10.1.5', false, '数が 5 つあります。']];
    const ans = {};
    const devs = { pc: ['PC（自分）', '192.168.10.20'], pr: ['プリンタ', '192.168.10.30'], sv: ['サーバ', '192.168.10.5'] };
    const env = { dst: '', src: '' };
    const draw = (msg = '', cls = '') => {
      el.innerHTML = `<h4>① 正しい書き方？</h4><table class="tbl">${items.map(([t], i) => `<tr><td class="mono">${t}</td><td><button data-a="v:${i}:1" class="${ans[i] === true ? 'on' : ''}">正しい</button><button data-a="v:${i}:0" class="${ans[i] === false ? 'on' : ''}">誤り</button></td><td class="${ans[i] == null ? '' : ans[i] === items[i][1] ? 'ok' : 'err'}">${ans[i] == null ? '' : (ans[i] === items[i][1] ? '✓ ' : '✕ ') + items[i][2]}</td></tr>`).join('')}</table>
        <h4>② 封筒（IP パケット）を書いて送る</h4><p class="dimt">PC からプリンタへ印刷データを送ります。</p>
        <div class="env"><label>宛先IP<select data-a="dst"><option value="">選ぶ</option>${Object.entries(devs).map(([k, v]) => `<option value="${k}" ${env.dst === k ? 'selected' : ''}>${v[1]}（${v[0]}）</option>`).join('')}</select></label>
        <label>送信元IP<select data-a="src"><option value="">選ぶ</option>${Object.entries(devs).map(([k, v]) => `<option value="${k}" ${env.src === k ? 'selected' : ''}>${v[1]}（${v[0]}）</option>`).join('')}</select></label></div>
        <div class="btns"><button class="pri" data-a="send">送る</button></div><p class="wmsg ${cls}">${msg}</p>`;
    };
    draw();
    el.onchange = (e) => {
      const k = e.target.dataset.a;
      if (k === 'dst' || k === 'src') { env[k] = e.target.value; if (env.dst === 'pr') api.done(1); }
    };
    el.onclick = (e) => {
      const a = e.target.closest('button[data-a]');
      if (!a) return;
      const k = a.dataset.a;
      if (k.startsWith('v:')) {
        const [, i, v] = k.split(':');
        ans[i] = v === '1';
        if (items.every((x, j) => ans[j] === x[1])) api.done(0);
        draw();
        return;
      }
      if (k === 'send') {
        if (env.dst !== 'pr') return draw('宛先がプリンタになっていません。', 'ng');
        if (env.src !== 'pc') return draw('送信元が自分（PC）ではありません。送信元が違うと、返事が別の機器に行ってしまいます。', 'ng');
        api.done(1); api.done(2);
        draw('届きました。プリンタは送信元 192.168.10.20 を見て、PC に返事を返せます。', 'ok');
      }
    };
  };

  // レッスン 3：サブネットマスクと判定
  W.subnet = function (el, api) {
    let p = 24, A = ip2n('192.168.10.20'), B = ip2n('192.168.20.30'), phase = 0, score = 0, msg = '', cls = '';
    const bits = (ip) => [24, 16, 8, 0].map((sh, k) => n2b((ip >>> sh) & 255).split('').map((b, j) => `<i class="${k * 8 + j < p ? 'n' : 'h'}">${b}</i>`).join('')).join('<b>.</b>');
    const rnd = () => {
      const ps = [16, 20, 24, 25, 26];
      p = ps[Math.floor(Math.random() * ps.length)];
      A = (ip2n('192.168.0.0') + Math.floor(Math.random() * 65536)) >>> 0;
      if (Math.random() < 0.5) B = (net(A, p) + Math.floor(Math.random() * (2 ** (32 - p)))) >>> 0;
      else B = (A ^ (1 << (32 - p + Math.floor(Math.random() * Math.min(8, p - 16 + 1))))) >>> 0;
    };
    const draw = () => {
      const same = net(A, p) === net(B, p);
      el.innerHTML = `<div class="sub3"><div><b class="mono">${n2ip(A)}</b><div class="bin">${bits(A)}</div><div class="dimt">ネットワーク部 → ${n2ip(net(A, p))}</div></div>
        <div><b class="mono">${n2ip(B)}</b><div class="bin">${bits(B)}</div><div class="dimt">ネットワーク部 → ${n2ip(net(B, p))}</div></div>
        <div class="mrow"><span>マスク /${p}（${n2ip(mask(p))}）</span>${phase < 2 ? `<input type="range" min="8" max="30" value="${p}" data-a="p">` : ''}</div>
        <div class="bk"><span class="sw n">ネットワーク部</span><span class="sw h">ホスト部</span></div></div>
        <div class="btns"><button data-a="same">同じネットワーク</button><button data-a="diff">別のネットワーク</button></div>
        ${phase === 2 ? `<p class="dimt">ランダム問題：正解 ${score} ／ 3</p>` : ''}<p class="wmsg ${cls}">${msg}</p>`;
      void same;
    };
    draw();
    el.oninput = (e) => { if (e.target.dataset.a === 'p') { p = +e.target.value; msg = ''; draw(); } };
    el.onclick = (e) => {
      const a = e.target.closest('button[data-a]');
      if (!a) return;
      const same = net(A, p) === net(B, p), say1 = a.dataset.a === 'same';
      const ok = say1 === same;
      msg = `${ok ? '正解' : '不正解'}：/${p} で切り出すと ${n2ip(net(A, p))} と ${n2ip(net(B, p))} → ${same ? '同じネットワーク' : '別のネットワーク'}です。`;
      cls = ok ? 'ok' : 'ng';
      if (ok) {
        if (phase === 0 && p === 24) { api.done(0); phase = 1; msg += ' 次はスライダーで /16 にして判定しましょう。'; }
        else if (phase === 1 && p === 16) { api.done(1); phase = 2; msg += ' ランダム問題に進みます。'; rnd(); }
        else if (phase === 2) { score++; if (score >= 3) { api.done(2); msg += ' 3 問正解！'; } else rnd(); }
      } else if (phase === 2) rnd();
      draw();
    };
  };

  // レッスン 4：ARP
  W.arp = function (el, api) {
    const H = [['B', '192.168.1.20', '02:00:00:00:00:0b'], ['C', '192.168.1.30', '02:00:00:00:00:0c'], ['D', '192.168.1.40', '02:00:00:00:00:0d']];
    let stage = 0, lit = [], msg = 'PC A（192.168.1.10）が 192.168.1.30 にデータを送りたいのですが、相手の MAC アドレスがわかりません。', cls = '', table = [];
    const draw = () => {
      el.innerHTML = `<svg viewBox="0 0 520 200" class="wsvg"><g class="wn" transform="translate(70,100)"><rect x="-60" y="-24" width="120" height="48" rx="8"/><text y="-3">PC A</text><text class="s" y="13">192.168.1.10</text></g>
        ${H.map(([n, ip, m], i) => `<line x1="130" y1="100" x2="340" y2="${40 + i * 60}" class="wl ${lit.includes(n) ? 'hot' : ''}"/><g class="wn${stage === 1 ? ' tap' : ''}" data-a="h:${n}" transform="translate(420,${40 + i * 60})"><rect x="-80" y="-22" width="160" height="44" rx="8"/><text y="-3">PC ${n}　${ip}</text><text class="s" y="13">${m}</text></g>`).join('')}</svg>
        <div class="btns"><button data-a="req" ${stage === 0 ? '' : 'disabled'}>ARP 要求を送る（ブロードキャスト）</button><button class="pri" data-a="data" ${stage === 2 ? '' : 'disabled'}>データを送る</button></div>
        <table class="tbl mono"><tr><th colspan="2">PC A の ARP テーブル</th></tr>${table.length ? table.map(([ip, m]) => `<tr><td>${ip}</td><td>${m}</td></tr>`).join('') : '<tr><td colspan="2" class="dimt">（空）</td></tr>'}</table><p class="wmsg ${cls}">${msg}</p>`;
    };
    draw();
    el.onclick = (e) => {
      const a = e.target.closest('[data-a]');
      if (!a) return;
      const k = a.dataset.a;
      if (k === 'req') { stage = 1; lit = ['B', 'C', 'D']; msg = '「192.168.1.30 の人はいますか？」が全員に届きました。応答するのはどの機器？ タップしてください。'; cls = ''; api.done(0); }
      else if (k.startsWith('h:') && stage === 1) {
        const h = H.find((x) => x[0] === k.slice(2));
        if (h[1] !== '192.168.1.30') { msg = `PC ${h[0]} は ${h[1]} なので、要求を受け取っても答えません。`; cls = 'ng'; }
        else { stage = 2; lit = ['C']; table = [[h[1], h[2]]]; msg = `PC C が「192.168.1.30 は ${h[2]} です」と、PC A だけに応答しました。ARP テーブルに登録されました。`; cls = 'ok'; api.done(1); }
      } else if (k === 'data' && stage === 2) { lit = ['C']; msg = '宛先 MAC を 02:00:00:00:00:0c にして、PC C だけにデータを送りました。'; cls = 'ok'; api.done(2); }
      draw();
    };
  };

  // レッスン 5：DHCP とリンクローカル
  W.dhcp = function (el, api) {
    const ORDER = ['DISCOVER', 'OFFER', 'REQUEST', 'ACK'];
    const pool = ['REQUEST', 'ACK', 'DISCOVER', 'OFFER'];
    let picked = [], srv = true, cam = '未起動', ll = false, log = [], busy = false, msg = '', cls = '';
    const draw = () => {
      el.innerHTML = `<h4>① DHCP の順番</h4><div class="ordp">${picked.map((t, i) => `<span class="chip on">${i + 1}. ${t}</span>`).join('')}</div>
        <div class="btns">${pool.filter((t) => !picked.includes(t)).map((t) => `<button data-a="o:${t}">${t}</button>`).join('')}</div>
        <h4>② DHCP サーバを止めて、カメラを再起動</h4>
        <div class="btns"><button data-a="srv" class="${srv ? 'on' : ''}">DHCP サーバ：${srv ? '動作中' : '停止'}</button><button class="pri" data-a="boot" ${busy ? 'disabled' : ''}>カメラを再起動</button></div>
        <p>カメラの IP：<b class="mono ${ll ? 'llt' : ''}">${cam}</b></p><ol class="wlog">${log.map((l) => `<li>${l}</li>`).join('')}</ol>
        <h4>③ ルータの先へ送ってみる</h4><div class="btns"><button data-a="out" ${ll ? '' : 'disabled'}>クラウドのサーバ 198.51.100.10 へ送る</button><button data-a="near" ${ll ? '' : 'disabled'}>同じスイッチの PC（169.254.200.9）へ送る</button></div>
        <p class="wmsg ${cls}">${msg}</p><p class="note">※ 待ち時間は短縮して表示しています。Probe と Announce の回数は RFC 3927 のとおりです。</p>`;
    };
    draw();
    const run = (lines, end) => {
      busy = true; log = []; draw();
      lines.forEach((l, i) => setTimeout(() => { log.push(l); draw(); if (i === lines.length - 1) { busy = false; end(); draw(); } }, 450 * (i + 1)));
    };
    el.onclick = (e) => {
      const a = e.target.closest('[data-a]');
      if (!a) return;
      const k = a.dataset.a;
      if (k.startsWith('o:')) {
        const t = k.slice(2);
        if (t !== ORDER[picked.length]) { picked = []; msg = `「${t}」はまだです。最初からやり直しましょう（ヒント：まずクライアントがサーバを探します）。`; cls = 'ng'; }
        else { picked.push(t); msg = ''; if (picked.length === 4) { msg = '正解！ DISCOVER → OFFER → REQUEST → ACK（RFC 2131）'; cls = 'ok'; api.done(0); } }
        draw(); return;
      }
      if (k === 'srv') { srv = !srv; draw(); return; }
      if (k === 'boot' && !busy) {
        ll = false; cam = '取得中…';
        if (srv) run(['DHCP DISCOVER（ブロードキャスト）', 'DHCP OFFER：192.168.1.100 を提案', 'DHCP REQUEST', 'DHCP ACK：192.168.1.100/24・GW 192.168.1.1'], () => { cam = '192.168.1.100/24（DHCP）'; msg = 'DHCP サーバが動いているので、通常のアドレスをもらえました。サーバを止めてから再起動してみましょう。'; cls = ''; });
        else run(['DHCP DISCOVER（1 回目）… 応答なし', 'DHCP DISCOVER（2 回目）… 応答なし', 'DHCP DISCOVER（3 回目）… 応答なし', 'DHCP をあきらめ、候補 169.254.37.142 を選ぶ（169.254.1.0〜169.254.254.255 から）', 'ARP Probe 1/3（送信元IP 0.0.0.0）', 'ARP Probe 2/3', 'ARP Probe 3/3', '誰も使っていない → 169.254.37.142/16 を使用開始', 'ARP Announce 1/2', 'ARP Announce 2/2'], () => { cam = '169.254.37.142/16（リンクローカル）'; ll = true; msg = 'DHCP サーバがいないので、リンクローカルアドレスになりました。'; cls = 'warn'; api.done(1); });
        return;
      }
      if (k === 'out') { msg = 'カメラはゲートウェイを持たないので宛先を直接 ARP しますが、誰も答えません。たとえルータに届いても、ルータはリンクローカルを送信元に持つパケットを転送しません（RFC 3927）。→ 届きません'; cls = 'ng'; api.done(2); draw(); return; }
      if (k === 'near') { msg = '同じ L2 の相手には、リンクローカル同士で ARP して直接届きました。'; cls = 'ok'; draw(); }
    };
  };

  // レッスン 6：デフォルトゲートウェイ
  W.gateway = function (el, api) {
    let gw = '', mac = '', msg = '', cls = '', stage = 0;
    const draw = () => {
      el.innerHTML = `<svg viewBox="0 0 520 120" class="wsvg"><g class="wn" transform="translate(70,60)"><rect x="-62" y="-28" width="124" height="56" rx="8"/><text y="-8">PC</text><text class="s" y="8">192.168.10.20/24</text><text class="s" y="22">GW ${gw || '未設定'}</text></g>
        <line x1="132" y1="60" x2="208" y2="60" class="wl on"/><g class="wn" transform="translate(270,60)"><rect x="-62" y="-28" width="124" height="56" rx="8"/><text y="-8">ルータ</text><text class="s" y="8">LAN 192.168.10.1</text><text class="s" y="22">02:00:00:00:10:01</text></g>
        <line x1="332" y1="60" x2="388" y2="60" class="wl on dash"/><g class="wn" transform="translate(450,60)"><rect x="-62" y="-28" width="124" height="56" rx="8"/><text y="-8">サーバ</text><text class="s" y="8">198.51.100.10</text><text class="s" y="22">02:00:00:00:99:10</text></g>
        ${stage === 3 ? '<circle r="8" class="wpk"><animateMotion dur="1.6s" fill="freeze" path="M70,60 L450,60"/></circle>' : ''}</svg>
        <div class="env"><span>宛先IP：<b class="mono">198.51.100.10</b>（最終目的地）</span><span>宛先MAC：</span>
        ${[['02:00:00:00:99:10', 'サーバの MAC'], ['02:00:00:00:10:01', 'ルータ（LAN 側）の MAC'], ['ff:ff:ff:ff:ff:ff', 'ブロードキャスト']].map(([m, t]) => `<button data-a="m:${m}" class="${mac === m ? 'on' : ''}">${t}<br><span class="mono">${m}</span></button>`).join('')}</div>
        <div class="row"><input data-a="gwin" placeholder="デフォルトゲートウェイ（例 192.168.10.1）" value="${gw}" inputmode="decimal"><button data-a="setgw">設定</button></div>
        <div class="btns"><button class="pri" data-a="send">送る</button></div><p class="wmsg ${cls}">${msg}</p>`;
    };
    draw();
    el.onclick = (e) => {
      const a = e.target.closest('button[data-a]');
      if (!a) return;
      const k = a.dataset.a;
      if (k.startsWith('m:')) {
        mac = k.slice(2);
        if (mac === '02:00:00:00:10:01') { msg = '正解。宛先 IP はサーバのまま、宛先 MAC だけをルータにします。ルータが受け取って先へ転送します。'; cls = 'ok'; stage = Math.max(stage, 1); api.done(0); }
        else if (mac === 'ff:ff:ff:ff:ff:ff') { msg = 'ブロードキャストは同じネットワークの中だけで、ルータは外へ転送しません。'; cls = 'ng'; }
        else { msg = 'サーバは別のネットワークにいるので、LAN の中にその MAC の機器はいません（ARP でも調べられません）。'; cls = 'ng'; }
        draw(); return;
      }
      if (k === 'setgw') {
        const v = el.querySelector('[data-a="gwin"]').value.trim();
        if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(v) || v.split('.').some((x) => +x > 255)) { msg = 'IPv4 アドレスの形で入力してください。'; cls = 'ng'; }
        else if (net(ip2n(v), 24) !== net(ip2n('192.168.10.20'), 24)) { msg = `${v} は自分のネットワーク（192.168.10.0/24）の外にあるので、ゲートウェイにできません。`; cls = 'ng'; }
        else if (v !== '192.168.10.1') { msg = `${v} は同じネットワークですが、ルータではありません（ARP に誰も答えず、送れません）。ルータの LAN 側アドレスを入れましょう。`; cls = 'ng'; }
        else { gw = v; msg = 'ゲートウェイを設定しました。'; cls = 'ok'; stage = Math.max(stage, 2); api.done(1); }
        draw(); return;
      }
      if (k === 'send') {
        if (!gw) { msg = '宛先は別のネットワーク（198.51.100.0/24）です。ゲートウェイがないので、PC は送り出せません。'; cls = 'ng'; }
        else if (mac !== '02:00:00:00:10:01') { msg = '宛先 MAC をルータにしてください。'; cls = 'ng'; }
        else { stage = 3; msg = 'ルータ経由でサーバに届きました！'; cls = 'ok'; setTimeout(() => api.done(2), 1600); }
        draw();
      }
    };
  };

  // レッスン 7：ルーティングテーブル
  W.route = function (el, api) {
    const R = [['192.168.10.0', 24, 'LAN1 へ直接'], ['192.168.20.0', 24, 'LAN2 へ直接'], ['10.0.0.0', 8, '次ホップ 192.168.20.254'], ['0.0.0.0', 0, '次ホップ 203.0.113.1（WAN）']];
    const Q = ['192.168.20.7', '10.1.2.3', '198.51.100.10', '192.168.10.50'];
    let qi = 0, del = false, msg = '', cls = '';
    const best = (d, rows) => rows.filter((r) => net(ip2n(d), r[1]) === ip2n(r[0])).sort((a, b) => b[1] - a[1])[0];
    const draw = () => {
      const rows = R.filter((r, i) => !(del && i === 3));
      el.innerHTML = `${qi < Q.length ? `<p>届いたパケット：宛先 <b class="mono big">${Q[qi]}</b>（${qi + 1}/${Q.length}）→ 使う経路をタップ</p>` : `<p>振り分け完了。次はデフォルトルートを消してみましょう。</p>`}
        <table class="tbl mono rtw">${R.map((r, i) => `<tr data-a="r:${i}" class="${del && i === 3 ? 'gone' : ''}"><td>${r[0]}/${r[1]}</td><td>${r[2]}</td></tr>`).join('')}</table>
        <div class="btns"><button data-a="del" ${qi < Q.length ? 'disabled' : ''}>${del ? 'デフォルトルートを戻す' : 'デフォルトルートを消す'}</button><button data-a="try" ${qi < Q.length || !del ? 'disabled' : ''}>198.51.100.10 宛てを送る</button></div><p class="wmsg ${cls}">${msg}</p>`;
      void rows;
    };
    draw();
    el.onclick = (e) => {
      const a = e.target.closest('[data-a]');
      if (!a) return;
      const k = a.dataset.a;
      if (k.startsWith('r:') && qi < Q.length) {
        const r = R[+k.slice(2)], d = Q[qi], b = best(d, R);
        const match = net(ip2n(d), r[1]) === ip2n(r[0]);
        if (r === b) { msg = `正解：${d} は ${r[0]}/${r[1]} に一致${r[1] === 0 ? '（ほかに一致する経路がないので、デフォルトルート）' : b[1] > 0 && net(ip2n(d), 0) === 0 ? '。0.0.0.0/0 にも一致しますが、長い方を使います' : ''}。`; cls = 'ok'; qi++; if (qi === Q.length) api.done(0); }
        else if (match) { msg = `${r[0]}/${r[1]} にも一致しますが、もっと長い（くわしい）経路があります。`; cls = 'ng'; }
        else { msg = `${d} を /${r[1]} で切り出すと ${n2ip(net(ip2n(d), r[1]))} で、${r[0]} と一致しません。`; cls = 'ng'; }
        draw(); return;
      }
      if (k === 'del') { del = !del; msg = ''; draw(); return; }
      if (k === 'try') { msg = '一致する経路がありません → パケットを捨て、送り元に ICMP「ネットワーク到達不能」を返します。'; cls = 'ng'; api.done(1); draw(); }
    };
  };

  // レッスン 8：NAPT
  W.nat = function (el, api) {
    let stage = 0, msg = '', cls = '';
    const tbl = [];
    const draw = () => {
      let q = '';
      if (stage === 0) q = `<p>PC1 <b class="mono">192.168.10.20:50001</b> → <b class="mono">198.51.100.10:443</b>。ルータは送信元 IP を何に変える？</p><div class="btns">${['192.168.10.1', '203.0.113.2', '198.51.100.10'].map((x) => `<button data-a="ip:${x}">${x}</button>`).join('')}</div>`;
      else if (stage === 1) q = `<p>続けて PC2 <b class="mono">192.168.10.21:50001</b> も同じサーバへ。送信元は 203.0.113.2 に変えます。ポート番号は何番にする？</p><div class="btns">${['40000', '40001'].map((x) => `<button data-a="pt:${x}">${x}</button>`).join('')}</div>`;
      else if (stage === 2) q = `<p>返事が届きました：<b class="mono">198.51.100.10:443 → 203.0.113.2:40001</b>。変換表を見て、どこへ届ける？</p><div class="btns">${['192.168.10.20:50001（PC1）', '192.168.10.21:50001（PC2）'].map((x, i) => `<button data-a="to:${i}">${x}</button>`).join('')}</div>`;
      else q = '<p class="ok">完了！ 1 つのグローバルアドレスを、ポート番号で区別して 2 台で共有できました。</p>';
      el.innerHTML = `${q}<table class="tbl mono"><tr><th>内側（変換前）</th><th>外側（変換後）</th></tr>${tbl.length ? tbl.map(([i, o]) => `<tr><td>${i}</td><td>${o}</td></tr>`).join('') : '<tr><td colspan="2" class="dimt">（変換表は空）</td></tr>'}</table><p class="wmsg ${cls}">${msg}</p>`;
    };
    draw();
    el.onclick = (e) => {
      const a = e.target.closest('[data-a]');
      if (!a) return;
      const [k, v] = a.dataset.a.split(':');
      if (k === 'ip') {
        if (v === '203.0.113.2') { tbl.push(['192.168.10.20:50001', '203.0.113.2:40000']); stage = 1; msg = 'ルータ WAN 側のグローバルアドレスに変換し、ポートは 40000 にして記録しました。'; cls = 'ok'; api.done(0); }
        else if (v === '192.168.10.1') { msg = '192.168.10.1 はルータの LAN 側（プライベートアドレス）です。インターネットでは使えません。'; cls = 'ng'; }
        else { msg = '198.51.100.10 は宛先（サーバ）のアドレスです。'; cls = 'ng'; }
      } else if (k === 'pt') {
        if (v === '40001') { tbl.push(['192.168.10.21:50001', '203.0.113.2:40001']); stage = 2; msg = '外側のポートを 40001 にしたので、PC1 と区別できます。'; cls = 'ok'; api.done(1); }
        else { msg = '40000 は PC1 がすでに使っています。同じ番号だと、返事を PC1 と PC2 のどちらへ戻すか区別できません。'; cls = 'ng'; }
      } else if (k === 'to') {
        if (v === '1') { stage = 3; msg = '変換表の「203.0.113.2:40001 ↔ 192.168.10.21:50001」を使って、宛先を元に戻しました。'; cls = 'ok'; api.done(2); }
        else { msg = '40001 番は PC2 の対応です。表をもう一度見ましょう。'; cls = 'ng'; }
      }
      draw();
    };
  };

  // レッスン 9：ポート番号
  W.port = function (el, api) {
    const doors = [['TCP', 22, 'SSH', true], ['TCP', 80, 'HTTP', false], ['UDP', 123, 'NTP/SNTP', true], ['TCP', 443, 'HTTPS', true]];
    const pk = [['TCP', 443], ['UDP', 123], ['TCP', 80], ['TCP', 22]];
    const nums = [22, 443, 1883, 3389, 50123, 61000];
    const cat = (n) => (n <= 1023 ? 'w' : n <= 49151 ? 'r' : 'd');
    let qi = 0, msg = '', cls = '';
    const sorted = {};
    const draw = () => {
      el.innerHTML = `<h4>① サーバ 192.168.10.5 に届いたパケット</h4>${qi < pk.length ? `<p>届いた：<b class="mono big">${pk[qi][0]} 宛先ポート ${pk[qi][1]}</b>（${qi + 1}/${pk.length}）→ 渡す部屋をタップ</p>` : '<p class="ok">すべて処理しました。</p>'}
        <div class="doors">${doors.map((d, i) => `<button data-a="d:${i}" class="door ${d[3] ? '' : 'closed'}"><b>${d[0]} ${d[1]}</b><span>${d[2]}</span><span>${d[3] ? 'OPEN' : 'CLOSED'}</span></button>`).join('')}</div>
        <h4>② 番号を範囲に仕分ける</h4><table class="tbl">${nums.map((n) => `<tr><td class="mono">${n}</td><td>${[['w', 'ウェルノウン'], ['r', '登録'], ['d', 'ダイナミック／プライベート']].map(([c, t]) => `<button data-a="c:${n}:${c}" class="${sorted[n] === c ? (c === cat(n) ? 'on' : 'bad') : ''}">${t}</button>`).join('')}</td></tr>`).join('')}</table>
        <p class="wmsg ${cls}">${msg}</p>`;
    };
    draw();
    el.onclick = (e) => {
      const a = e.target.closest('[data-a]');
      if (!a) return;
      const p = a.dataset.a.split(':');
      if (p[0] === 'd' && qi < pk.length) {
        const d = doors[+p[1]], q = pk[qi];
        if (d[0] !== q[0] || d[1] !== q[1]) { msg = `この部屋は ${d[0]} ${d[1]} です。プロトコル（TCP/UDP）と番号の両方が一致する部屋に渡します。`; cls = 'ng'; }
        else if (!d[3]) { msg = `TCP ${d[1]} は待ち受けていない（CLOSED）ので、サーバは RST を返して接続を断ります。`; cls = 'warn'; qi++; }
        else { msg = `${d[2]}（${d[0]} ${d[1]}）のプログラムに渡しました。`; cls = 'ok'; qi++; }
        if (qi === pk.length) api.done(0);
        draw(); return;
      }
      if (p[0] === 'c') {
        const n = +p[1];
        sorted[n] = p[2];
        msg = p[2] === cat(n) ? `${n} は ${{ w: '0〜1023 のウェルノウンポート番号', r: '1024〜49151 の登録ポート番号', d: '49152〜65535 のダイナミック／プライベートポート番号' }[cat(n)]}。` : `${n} はその範囲ではありません。境目は 1023／1024 と 49151／49152 です。`;
        cls = p[2] === cat(n) ? 'ok' : 'ng';
        if (nums.every((x) => sorted[x] === cat(x))) api.done(1);
        draw();
      }
    };
  };

  // レッスン 10：SNTP の T1〜T4
  W.sntp = function (el, api) {
    // カメラの時計は正確な時刻より 5 分遅れ。片道 50 ms、サーバ内の処理 10 ms。
    const ms = (h, m, s, x) => ((h * 60 + m) * 60 + s) * 1000 + x;
    const T = { T1: ms(10, 0, 0, 0), T2: ms(10, 5, 0, 50), T3: ms(10, 5, 0, 60), T4: ms(10, 0, 0, 110) };
    const fmt = (v) => { const p = (n, w = 2) => String(n).padStart(w, '0'); const s = Math.floor(v / 1000); return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}.${p(v % 1000, 3)}`; };
    let shown = 0, stage = 0, fixed = false, msg = '', cls = '';
    const draw = () => {
      el.innerHTML = `<p>カメラの時計：<b class="mono big ${fixed ? 'ok' : 'warn'}">${fixed ? fmt(T.T4 + 300000) + '（補正後）' : fmt(T.T4) + '（受信時点）'}</b></p>
        <table class="tbl mono ts">${['T1', 'T2', 'T3', 'T4'].map((k, i) => `<tr><th>${k} ${['カメラが送った（カメラの時計）', 'サーバが受けた（サーバの時計）', 'サーバが返した（サーバの時計）', 'カメラが受けた（カメラの時計）'][i]}</th><td>${i < shown ? fmt(T[k]) : '—'}</td></tr>`).join('')}</table>
        <div class="btns"><button data-a="send" ${shown ? 'disabled' : ''}>SNTP 要求を送る（UDP 123）</button></div>
        ${shown === 4 ? `<p>ずれ θ を求める式は？</p><div class="btns">${['(T4−T1)−(T3−T2)', '((T2−T1)+(T3−T4))/2', '(T1+T4)/2'].map((f, i) => `<button data-a="f:${i}">${f}</button>`).join('')}</div>` : ''}
        ${stage >= 1 ? `<p>θ = ((T2−T1)+(T3−T4))/2 = ((5分0.050秒)+(4分59.950秒))/2 = <b>+5分0.000秒</b>（カメラは 5 分遅れ）<br>δ = (T4−T1)−(T3−T2) = 110 ms − 10 ms = <b>100 ms</b>（往復の遅延）</p><div class="btns"><button class="pri" data-a="fix" ${fixed ? 'disabled' : ''}>時計を θ だけ進めて補正</button></div>` : ''}
        <p class="wmsg ${cls}">${msg}</p>`;
    };
    draw();
    el.onclick = (e) => {
      const a = e.target.closest('[data-a]');
      if (!a) return;
      const k = a.dataset.a;
      if (k === 'send') { for (let i = 1; i <= 4; i++) setTimeout(() => { shown = i; if (i === 4) api.done(0); draw(); }, 500 * i); return; }
      if (k.startsWith('f:')) {
        if (k === 'f:1') { stage = 1; msg = '正解（RFC 5905）。'; cls = 'ok'; api.done(1); }
        else if (k === 'f:0') { msg = 'それは往復の遅延 δ の式です。'; cls = 'ng'; }
        else { msg = 'その式では、時計のずれは求まりません。'; cls = 'ng'; }
        draw(); return;
      }
      if (k === 'fix') { fixed = true; msg = '受信時点のカメラの時計 10:00:00.110 に 5 分を足し、正しい時刻 10:05:00.110 になりました。'; cls = 'ok'; api.done(2); draw(); }
    };
  };

  // レッスン 11：症例で切り分け
  W.trouble = function (el, api) {
    const C = [
      { s: 'カメラの映像が見えない。カメラ本体のランプが消えている。', checks: [['① ランプ・ケーブル・電源', 'スイッチ側のポートも消灯。カメラは PoE 受電専用。つないでいるスイッチは PoE 非対応モデル。'], ['② IP アドレス', '電源が入っていないため確認できない。']], opts: ['カメラに電気が届いていない（PoE 非対応のスイッチ）', 'IP アドレスの重複', 'ルータのデフォルトルートがない', 'サーバの TCP 443 が閉じている'], ans: 0 },
      { s: 'カメラの時刻が 1970 年のまま。', checks: [['① ランプ・ケーブル・電源', '点灯。リンクアップしている。'], ['② IP アドレス', '192.168.10.11/24（固定）'], ['③ ゲートウェイ', '192.168.10.1 へ Ping 成功。'], ['⑤ ポート', 'SNTP サーバ 192.168.10.5 から「ICMP ポート到達不能」が返ってくる。']], opts: ['ケーブルが抜けている', 'SNTP サーバが UDP 123 で待ち受けていない（CLOSED）', 'ゲートウェイの設定ミス', 'NAT が無効'], ans: 1 },
      { s: '制御コントローラの状態が、クラウドの管理サーバに届かない。', checks: [['① ランプ・ケーブル・電源', '点灯。'], ['② IP アドレス', '192.168.10.20/24（固定）'], ['③ ゲートウェイ', '192.168.10.1 へ Ping 成功。'], ['④ ルータの経路', 'クラウドへの Ping に「ネットワーク到達不能（通知元 192.168.10.1）」。ルーティングテーブルには直接接続の 2 行だけ。']], opts: ['コントローラのケーブル不良', 'ルータにデフォルトルートがない', 'コントローラのサブネットマスク誤り', 'DHCP サーバがない'], ans: 1 },
    ];
    const open = C.map(() => []), solved = C.map(() => false);
    const msgs = C.map(() => ['', '']);
    const draw = () => {
      el.innerHTML = C.map((c, i) => `<div class="case${solved[i] ? ' done' : ''}"><h4>症例 ${i + 1}：${c.s}</h4>
        <div class="btns">${c.checks.map((x, j) => `<button data-a="k:${i}:${j}" class="${open[i].includes(j) ? 'on' : ''}">${x[0]} を確かめる</button>`).join('')}</div>
        ${open[i].map((j) => `<p class="chk1">🔎 ${c.checks[j][0]}：${c.checks[j][1]}</p>`).join('')}
        <p class="dimt">原因は？</p><div class="btns col">${c.opts.map((o, j) => `<button data-a="a:${i}:${j}" ${solved[i] ? 'disabled' : ''}>${o}</button>`).join('')}</div><p class="wmsg ${msgs[i][1]}">${msgs[i][0]}</p></div>`).join('');
    };
    draw();
    el.onclick = (e) => {
      const a = e.target.closest('[data-a]');
      if (!a) return;
      const [k, i, j] = a.dataset.a.split(':').map((x, n) => (n ? +x : x));
      if (k === 'k') { if (!open[i].includes(j)) open[i].push(j); }
      else if (k === 'a') {
        if (j === C[i].ans) { solved[i] = true; msgs[i] = ['正解！', 'ok']; api.done(i); }
        else msgs[i] = [open[i].length ? 'ちがいます。確かめた結果をもう一度見ましょう。' : 'まず下の層から確かめてみましょう。', 'ng'];
      }
      draw();
    };
  };
})();
