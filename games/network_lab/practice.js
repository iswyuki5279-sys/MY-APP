'use strict';
/*
 * 練習問題（SPEC §4.3）：同じテーマの問題を自動で作り続ける。
 * gen() は { q, opts[], ans, exp } を返す。正解はちょうど 1 つ、選択肢は重複させない。
 */
(function () {
  const R = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
  const P = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const shuf = (a) => { const r = a.slice(); for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };
  const n2b = (n) => n.toString(2).padStart(8, '0');
  const ip2n = (s) => s.split('.').reduce((a, x) => a * 256 + +x, 0) >>> 0;
  const n2ip = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
  const mask = (p) => (p ? (0xffffffff << (32 - p)) >>> 0 : 0);
  const net = (ip, p) => (ip & mask(p)) >>> 0;
  const W8 = [128, 64, 32, 16, 8, 4, 2, 1];
  const parts = (n) => W8.filter((w) => n & w);
  const M = (s) => `<span class="mono">${s}</span>`;
  // 正解 c と候補 ds から、重ならない選択肢を作る
  function mkOpts(c, ds, n = 4) {
    const set = [String(c)];
    for (const d of ds) { const s = String(d); if (!set.includes(s)) set.push(s); if (set.length >= n) break; }
    const opts = shuf(set);
    return { opts, ans: opts.indexOf(String(c)) };
  }
  const fmtT = (ms) => { const p = (v, w = 2) => String(v).padStart(w, '0'); const s = Math.floor(ms / 1000); return `${p(Math.floor(s / 3600) % 24)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}.${p(((ms % 1000) + 1000) % 1000, 3)}`; };

  const THEMES = [
    { id: 'b2d', t: '2進数 → 10進数', lesson: 'bits', gen() {
      const n = R(1, 255);
      const ds = [n ^ (1 << R(0, 7)), n ^ (1 << R(0, 7)), n ^ (1 << R(0, 7)), (n + 1) & 255, Math.max(0, n - 1), n ^ 255].filter((x) => x !== n);
      const o = mkOpts(n, ds);
      return { q: `2 進数 ${M(n2b(n))} を 10 進数にすると？`, ...o, exp: `1 の位置の重みを足します：${parts(n).join(' + ')} ＝ ${n}` };
    } },
    { id: 'd2b', t: '10進数 → 2進数', lesson: 'bits', gen() {
      const n = R(1, 255);
      const ds = [n ^ (1 << R(0, 7)), n ^ (1 << R(0, 7)), n ^ (1 << R(0, 7)), n ^ 255, (n << 1) & 255, n >> 1].filter((x) => x !== n).map(n2b);
      const o = mkOpts(n2b(n), ds);
      return { q: `10 進数 ${M(n)} を 8 ビットの 2 進数にすると？`, ...o, exp: `${n} ＝ ${parts(n).join(' + ')}。この重みの位置が 1 なので ${n2b(n)} です。` };
    } },
    { id: 'ipfmt', t: 'IPv4 の書き方', lesson: 'ip', gen() {
      const o4 = () => R(0, 255);
      const good = `${R(1, 223)}.${o4()}.${o4()}.${R(1, 254)}`;
      const bad = shuf([
        [`${R(1, 223)}.${o4()}.${R(256, 299)}.${R(1, 254)}`, '255 を超える数がある'],
        [`${R(1, 223)}.${o4()}.${R(1, 254)}`, '数が 3 つしかない'],
        [`${R(1, 223)}.${o4()}.${o4()}.${o4()}.${R(1, 254)}`, '数が 5 つある'],
        [`${R(1, 223)}.${o4()}.${R(256, 400)}.${o4()}`, '255 を超える数がある'],
      ]).slice(0, 3);
      const o = mkOpts(good, bad.map((b) => b[0]));
      return { q: '正しい IPv4 アドレスはどれ？', ...o, exp: `${good} は数が 4 つで、どれも 0〜255。ほかは：${bad.map((b) => `${b[0]}（${b[1]}）`).join('、')}` };
    } },
    { id: 'mask', t: 'マスクとプレフィックス長', lesson: 'mask', gen() {
      const p = R(8, 30);
      const near = shuf([p - 1, p + 1, p - 8, p + 8, p - 2, p + 2].filter((x) => x >= 1 && x <= 32 && x !== p));
      if (Math.random() < 0.5) {
        const o = mkOpts('/' + p, near.map((x) => '/' + x));
        return { q: `サブネットマスク ${M(n2ip(mask(p)))} をプレフィックス長で書くと？`, ...o, exp: `2 進数にすると先頭から 1 が ${p} 個並ぶので /${p} です。` };
      }
      const o = mkOpts(n2ip(mask(p)), near.map((x) => n2ip(mask(x))));
      return { q: `/${p} をサブネットマスク（10 進数）で書くと？`, ...o, exp: `先頭 ${p} ビットが 1 のマスクは ${n2ip(mask(p))} です。` };
    } },
    { id: 'same', t: '同じネットワーク判定', lesson: 'mask', gen() {
      const p = P([16, 20, 22, 23, 24, 25, 26, 27, 28]);
      const base = P([ip2n('192.168.0.0'), ip2n('10.0.0.0'), ip2n('172.16.0.0')]);
      const span = base === ip2n('10.0.0.0') ? 24 : base === ip2n('172.16.0.0') ? 20 : 16;
      const host = () => R(1, 2 ** (32 - p) - 2); // ホスト部が全部 0／全部 1 にならないように
      const A = (net((base + R(0, 2 ** span - 1)) >>> 0, p) + host()) >>> 0;
      let B;
      if (Math.random() < 0.5) { do { B = (net(A, p) + host()) >>> 0; } while (B === A); }
      else { const bit = Math.min(31, 32 - p + R(0, 2)); B = (net((A ^ (1 << bit)) >>> 0, p) + host()) >>> 0; } // ネットワーク部の 1 ビットを変える
      const isSame = net(A, p) === net(B, p);
      const opts = ['同じネットワーク', '別のネットワーク'];
      return { q: `マスク /${p} のとき、${M(n2ip(A))} と ${M(n2ip(B))} は？`, opts, ans: isSame ? 0 : 1, exp: `/${p} で切り出すと ${n2ip(net(A, p))} と ${n2ip(net(B, p))}。${isSame ? '一致するので同じネットワークです。' : '違うので別のネットワークです。'}` };
    } },
    { id: 'calc', t: 'ネットワークアドレスの計算', lesson: 'mask', gen() {
      const p = R(20, 30);
      const ip = (ip2n('192.168.0.0') + R(0, 65535)) >>> 0;
      const nw = net(ip, p), bc = (nw | ~mask(p)) >>> 0, h = 32 - p;
      const kind = P(['net', 'bc', 'hosts']);
      if (kind === 'hosts') {
        const c = 2 ** h - 2;
        const o = mkOpts(c, [2 ** h, 2 ** h - 1, 2 ** (h - 1) - 2, 2 ** (h + 1) - 2].filter((x) => x > 0));
        return { q: `/${p} のネットワークで、機器に付けられるアドレスはいくつ？`, ...o, exp: `ホスト部は ${h} ビットで 2^${h} ＝ ${2 ** h} 個。ネットワークアドレスとブロードキャストアドレスの 2 つを除いて ${c} 個です。` };
      }
      const c = kind === 'net' ? nw : bc;
      const o = mkOpts(n2ip(c), [kind === 'net' ? bc : nw, ip, c + 1, c - 1, c + 2 ** h, c - 2 ** h].map((x) => n2ip(x >>> 0)));
      return { q: `${M(n2ip(ip) + '/' + p)} の${kind === 'net' ? 'ネットワークアドレス' : 'ブロードキャストアドレス'}は？`, ...o, exp: `マスク ${n2ip(mask(p))} で切り出すとネットワークアドレス ${n2ip(nw)}、ホスト部を全部 1 にするとブロードキャストアドレス ${n2ip(bc)}。` };
    } },
    { id: 'dstmac', t: '宛先MACの選び方', lesson: 'gw', gen() {
      const same = Math.random() < 0.5;
      let h; do { h = R(2, 254); } while (h === 20);
      const d = same ? `192.168.10.${h}` : P([`198.51.100.${R(1, 254)}`, `192.168.${R(11, 99)}.${R(1, 254)}`, `10.${R(0, 255)}.${R(0, 255)}.${R(1, 254)}`]);
      const opts = ['宛先の機器の MAC（ARP で調べる）', 'ゲートウェイ 192.168.10.1 の MAC', 'ff:ff:ff:ff:ff:ff（全員宛て）'];
      const isSame = net(ip2n(d), 24) === net(ip2n('192.168.10.20'), 24);
      return { q: `PC（192.168.10.20/24、ゲートウェイ 192.168.10.1）が ${M(d)} に送る。フレームの宛先 MAC は？`, opts, ans: isSame ? 0 : 1, exp: isSame ? `${d} は同じ 192.168.10.0/24 にいるので、ARP で相手の MAC を調べて直接送ります。` : `${d} は別のネットワークなので、宛先 IP はそのままで、宛先 MAC をゲートウェイにします。` };
    } },
    { id: 'lpm', t: '経路の選び方（ロンゲストマッチ）', lesson: 'route', gen() {
      const rows = shuf([['10.0.0.0', 8, 'ルータA'], ['10.20.0.0', 16, 'ルータB'], ['10.20.30.0', 24, 'ルータC'], ['192.168.10.0', 24, 'LAN へ直接']]).slice(0, 3).concat([['0.0.0.0', 0, 'WAN（デフォルトルート）']]);
      const tgt = P(rows);
      let d, tries = 0;
      do {
        d = (ip2n(tgt[0]) + R(1, Math.min(2 ** (32 - tgt[1]) - 2, 2 ** 31))) >>> 0;
        if (tgt[1] === 0) d = P([ip2n('198.51.100.0'), ip2n('172.16.0.0'), ip2n('203.0.113.0')]) + R(1, 200);
        tries++;
      } while (rows.some((r) => r[1] > tgt[1] && net(d, r[1]) === ip2n(r[0])) && tries < 50);
      const best = rows.filter((r) => net(d, r[1]) === ip2n(r[0])).sort((a, b) => b[1] - a[1])[0];
      const opts = rows.map((r) => `${r[0]}/${r[1]} → ${r[2]}`);
      const hits = rows.filter((r) => net(d, r[1]) === ip2n(r[0]));
      return { q: `宛先 ${M(n2ip(d))} のパケット。ルータが使う経路は？`, opts, ans: rows.indexOf(best), exp: `一致する経路は ${hits.map((r) => `${r[0]}/${r[1]}`).join('、')}。そのうちプレフィックスがいちばん長い ${best[0]}/${best[1]} を使います。` };
    } },
    { id: 'ttl', t: 'TTL の計算', lesson: 'route', gen() {
      const t = P([64, 128, 255]), n = R(1, 12);
      const o = mkOpts(t - n, [t - n + 1, t - n - 1, t, t + n, t - 2 * n].filter((x) => x >= 0 && x <= 255));
      return { q: `TTL ${t} で送ったパケットが、ルータを ${n} 台通って相手に届いた。届いたときの TTL は？`, ...o, exp: `ルータは転送のたびに TTL を 1 減らします。${t} − ${n} ＝ ${t - n}。` };
    } },
    { id: 'kind', t: 'アドレスの種類', lesson: 'nat', gen() {
      const g = P(['priv', 'priv', 'll', 'none', 'none']);
      let ip;
      if (g === 'priv') ip = P([`10.${R(0, 255)}.${R(0, 255)}.${R(1, 254)}`, `172.${R(16, 31)}.${R(0, 255)}.${R(1, 254)}`, `192.168.${R(0, 255)}.${R(1, 254)}`]);
      else if (g === 'll') ip = `169.254.${R(1, 254)}.${R(1, 254)}`;
      else ip = P([`172.${P([R(0, 15), R(32, 47)])}.${R(0, 255)}.${R(1, 254)}`, `192.169.${R(0, 255)}.${R(1, 254)}`, `169.253.${R(0, 255)}.${R(1, 254)}`, `${R(11, 99)}.${R(0, 255)}.${R(0, 255)}.${R(1, 254)}`, `198.51.100.${R(1, 254)}`]);
      const opts = ['プライベートアドレス（RFC 1918）', 'リンクローカル（RFC 3927）', 'どちらでもない'];
      return { q: `${M(ip)} はどれ？`, opts, ans: g === 'priv' ? 0 : g === 'll' ? 1 : 2, exp: 'プライベートは 10.0.0.0/8・172.16.0.0/12（172.16〜172.31）・192.168.0.0/16、リンクローカルは 169.254.0.0/16 です。' };
    } },
    { id: 'port', t: 'ポート番号', lesson: 'port', gen() {
      const S = [['SSH', 'TCP 22'], ['HTTP', 'TCP 80'], ['HTTPS', 'TCP 443'], ['NTP／SNTP', 'UDP 123'], ['DHCP サーバ', 'UDP 67'], ['DHCP クライアント', 'UDP 68']];
      if (Math.random() < 0.5) {
        const s = P(S);
        const o = mkOpts(s[1], shuf(S.filter((x) => x !== s).map((x) => x[1])));
        return { q: `${s[0]} が待ち受けるポートは？`, ...o, exp: S.map((x) => `${x[0]} ＝ ${x[1]}`).join('、') };
      }
      const r = P([[0, 1023], [1024, 49151], [49152, 65535]]);
      const n = R(r[0], r[1]);
      const opts = ['ウェルノウンポート番号（0〜1023）', '登録ポート番号（1024〜49151）', 'ダイナミック／プライベートポート番号（49152〜65535）'];
      return { q: `ポート ${M(n)} はどの範囲？`, opts, ans: r[0] === 0 ? 0 : r[0] === 1024 ? 1 : 2, exp: '境目は 1023／1024 と 49151／49152 です（RFC 6335・JPNIC）。' };
    } },
    { id: 'switch', t: 'スイッチの動き', lesson: 'mac', gen() {
      const macs = ['aa', 'bb', 'cc', 'dd'].map((x) => `02:00:00:00:00:${x}`);
      const ports = shuf([1, 2, 3, 4]);
      const known = R(1, 3);
      const table = macs.slice(0, known).map((m, i) => [m, ports[i]]);
      const src = table[0];
      const kind = P(['known', 'unknown', 'bc']);
      let dst, ans;
      const opts = ['P1 だけへ送る', 'P2 だけへ送る', 'P3 だけへ送る', 'P4 だけへ送る', '受信ポート以外の全ポートへ流す（フラッディング）'];
      if (kind === 'known' && table.length > 1) { const t = P(table.slice(1)); dst = t[0]; ans = t[1] - 1; }
      else if (kind === 'bc') { dst = 'ff:ff:ff:ff:ff:ff'; ans = 4; }
      else { dst = macs[3]; ans = 4; }
      return { q: `MAC アドレステーブル：${table.map(([m, p]) => `${M(m)}→P${p}`).join('、')}。<br>P${src[1]} から、宛先 ${M(dst)} のフレームが届いた。スイッチは？`, opts, ans, exp: ans === 4 ? (dst === 'ff:ff:ff:ff:ff:ff' ? 'ブロードキャストなので、受信ポート以外の全ポートへ流します。' : '宛先 MAC がテーブルにないので、フラッディングします。') : `宛先 MAC はテーブルで P${ans + 1} にあるので、そのポートだけへ送ります。` };
    } },
    { id: 'parts', t: '部材選び', lesson: 'parts', gen() {
      const k = P(['utp', 'fiber', 'poe', 'sfp']);
      const yn = ['できる', 'できない'];
      if (k === 'utp') {
        const d = P([20, 35, 60, 90, 100, 105, 120, 150, 200]);
        return { q: `LAN ケーブル（より対線）1 本で、${d} m 先の機器とつなげる？`, opts: yn, ans: d <= 100 ? 0 : 1, exp: `1 区間の上限は 100 m（IEEE 802.3）。${d} m は${d <= 100 ? '上限以内' : '上限を超える'}です。` };
      }
      if (k === 'fiber') {
        const c = P([['マルチモード', 'SX', 550], ['シングルモード', 'LX', 5000]]);
        const d = c[2] === 550 ? P([150, 300, 500, 550, 600, 800]) : P([150, 800, 2000, 5000, 6000]);
        return { q: `${c[0]}光ファイバーと 1000BASE-${c[1]} の組み合わせで、${d} m 先とつなげる？`, opts: yn, ans: d <= c[2] ? 0 : 1, exp: `この組み合わせの上限は ${c[2] === 550 ? '550 m' : '5 km'}（IEEE 802.3z）。${d} m は${d <= c[2] ? '上限以内' : '上限を超える'}です。` };
      }
      if (k === 'poe') {
        const pd = P([['802.3af のカメラ', 'af'], ['802.3at の PTZ カメラ', 'at']]);
        const pse = P([['802.3af の給電', 'af'], ['802.3at の給電', 'at'], ['PoE 非対応のスイッチ', null]]);
        const ok = pse[1] && (pd[1] === 'af' || pse[1] === 'at');
        return { q: `${pd[0]}（PoE 受電専用）を、${pse[0]}につないだ。起動する？`, opts: ['起動する', '起動しない'], ans: ok ? 0 : 1, exp: !pse[1] ? '電気が来ないので起動しません。' : ok ? (pd[1] === 'af' && pse[1] === 'at' ? '802.3at の給電側は、802.3af の機器にも給電できます。' : '規格が合っているので起動します。') : '802.3af の受電側上限は 12.95 W。802.3at の機器（25.5 W まで）には足りません。' };
      }
      const a = P(['SX', 'LX']), b = P(['SX', 'LX']);
      return { q: `光ファイバーの両端の SFP モジュールが 1000BASE-${a} と 1000BASE-${b}。通信できる？`, opts: yn, ans: a === b ? 0 : 1, exp: a === b ? '同じ規格どうしなので通信できます。' : 'SX は 850 nm、LX は 1310 nm。波長が違うので通信できません。' };
    } },
    { id: 'sntp', t: 'SNTP の計算', lesson: 'sntp', gen() {
      const c = P([-1, 1]) * R(1, 9) * 60000; // カメラの時計の誤差（+ は進み）
      const d = R(1, 20) * 10, p = R(1, 9) * 5;
      const t0 = (R(8, 17) * 3600 + R(0, 59) * 60) * 1000;
      const T1 = t0 + c, T2 = t0 + d, T3 = T2 + p, T4 = T3 + d + c;
      const fm = (ms) => `${ms > 0 ? '＋' : '−'}${Math.abs(ms) % 60000 === 0 ? Math.abs(ms) / 60000 + ' 分' : Math.abs(ms) + ' ms'}`;
      const ts = `T1 ${fmtT(T1)} ／ T2 ${fmtT(T2)} ／ T3 ${fmtT(T3)} ／ T4 ${fmtT(T4)}`;
      if (Math.random() < 0.5) {
        const o = mkOpts(fm(-c), [fm(c), d * 2 + ' ms', fm(-2 * c), fm(c * 2)]);
        return { q: `${M(ts)}<br>時計のずれ θ（直す量）は？`, ...o, exp: `θ ＝ ((T2−T1)+(T3−T4))/2 ＝ ${fm(-c)}。カメラの時計は ${Math.abs(c) / 60000} 分${c > 0 ? '進んでいる' : '遅れている'}ので、${c > 0 ? '戻し' : '進め'}ます。` };
      }
      const o = mkOpts(`${2 * d} ms`, [`${d} ms`, `${p} ms`, `${2 * d + p} ms`]);
      return { q: `${M(ts)}<br>往復の遅延 δ は？`, ...o, exp: `δ ＝ (T4−T1)−(T3−T2) ＝ ${2 * d + p} ms − ${p} ms ＝ ${2 * d} ms。サーバの中の処理時間（T3−T2）は引きます。` };
    } },
  ];
  window.NLPRACTICE = THEMES;
})();
