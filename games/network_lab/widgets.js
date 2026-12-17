'use strict';
/* 基礎ドリルの操作課題（サブ目標つき）。W[名前](要素, api) で動く。api.done(i) でサブ目標 i を達成にする。 */
(function () {
  // ================== 操作課題（ウィジェット） ==================
  const W = (window.NLWIDGETS = {});
  const n2b = (n) => n.toString(2).padStart(8, '0');
  const ip2n = (s) => s.split('.').reduce((a, x) => a * 256 + +x, 0) >>> 0;
  const n2ip = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
  const mask = (p) => (p ? (0xffffffff << (32 - p)) >>> 0 : 0);
  const net = (ip, p) => (ip & mask(p)) >>> 0;
  const say = (el, html, cls = '') => { const m = el.querySelector('.wmsg'); if (m) { m.className = 'wmsg ' + cls; m.innerHTML = html; } };

  // レッスン「net」：ケーブルでつないで送る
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
      if (k === 'cable') { st.wiring = !st.wiring; st.from = null; draw(); return; }
      if (k === 'send') {
        if (!(st.pc && st.pr)) { draw(); say(el, '届きませんでした。プリンタまでの道がまだつながっていません。', 'ng'); return; }
        st.sent = true; draw(); say(el, '届きました！ ケーブルでつながり（リンクアップ）、スイッチがフレームをプリンタへ渡しました。', 'ok'); setTimeout(() => api.done(2), 1400); return;
      }
      if (k.startsWith('n:')) {
        const id = k.slice(2);
        if (!st.wiring) { say(el, '先に「LANケーブル」を取り出してください。', 'ng'); return; }
        if (!st.from) { st.from = id; draw(); say(el, 'もう 1 台をタップ'); return; }
        const pair = [st.from, id].sort().join('-');
        st.from = null;
        if (pair === 'pc-sw' && !st.pc) { st.pc = true; st.cable--; api.done(0); }
        else if (pair === 'pr-sw' && !st.pr) { st.pr = true; st.cable--; api.done(1); }
        else if (pair === 'pc-pr') { draw(); say(el, '条件を見直しましょう：この課題では、ケーブルはスイッチを中心につなぎます。', 'ng'); return; }
        else { draw(); say(el, 'その 2 台はつなげません。', 'ng'); return; }
        if (!st.cable) st.wiring = false;
        draw(); say(el, '両端のランプが点きました（リンクアップ）。', 'ok');
      }
    };
  };

  // レッスン「mac」：MACアドレステーブルの学習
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

  // レッスン「ip」：IPアドレスの書き方と封筒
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
      if (k === 'dst' || k === 'src') { env[k] = e.target.value; }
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
        if (!env.dst || !env.src) return draw('宛先と送信元の両方を書いてください。', 'ng');
        if (env.dst !== 'pr') return draw(`封筒は ${devs[env.dst][0]} に届きました。プリンタには届いていません。`, 'ng');
        api.done(1);
        if (env.src !== 'pc') return draw(`プリンタに届きました。でも返事は送信元の ${devs[env.src][1]}（${devs[env.src][0]}）へ返るので、PC には戻りません。`, 'warn');
        api.done(2);
        draw('届きました。プリンタは送信元 192.168.10.20 を見て、PC に返事を返せます。', 'ok');
      }
    };
  };

  // レッスン「mask」：サブネットマスクと判定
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
      el.innerHTML = `<div class="sub3"><div><b class="mono">${n2ip(A)}</b><div class="bin">${bits(A)}</div></div>
        <div><b class="mono">${n2ip(B)}</b><div class="bin">${bits(B)}</div></div>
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
        if (phase === 0 && p === 24) { api.done(0); phase = 1; }
        else if (phase === 1 && p === 16) { api.done(1); phase = 2; msg += ' ここからランダム問題です。'; rnd(); }
        else if (phase === 2) { score++; if (score >= 3) { api.done(2); msg += ' 3 問正解！'; } else rnd(); }
      } else if (phase === 2) rnd();
      draw();
    };
  };

  // レッスン「arp」：ARP
  W.arp = function (el, api) {
    const H = [['B', '192.168.1.20', '02:00:00:00:00:0b'], ['C', '192.168.1.30', '02:00:00:00:00:0c'], ['D', '192.168.1.40', '02:00:00:00:00:0d']];
    let stage = 0, lit = [], msg = '', cls = '', table = [];
    const draw = () => {
      el.innerHTML = `<svg viewBox="0 0 520 200" class="wsvg"><g class="wn" transform="translate(70,100)"><rect x="-60" y="-24" width="120" height="48" rx="8"/><text y="-3">PC A</text><text class="s" y="13">192.168.1.10</text></g>
        ${H.map(([n, ip, m], i) => `<line x1="130" y1="100" x2="340" y2="${40 + i * 60}" class="wl ${lit.includes(n) ? 'hot' : ''}"/><g class="wn${stage === 1 ? ' tap' : ''}" data-a="h:${n}" transform="translate(420,${40 + i * 60})"><rect x="-80" y="-22" width="160" height="44" rx="8"/><text y="-3">PC ${n}　${ip}</text><text class="s" y="13">MAC ${table.some((t) => t[0] === ip) ? m : '？（PC A は知らない）'}</text></g>`).join('')}</svg>
        <div class="btns"><button data-a="req" ${stage === 0 ? '' : 'disabled'}>ARP 要求を送る</button><button class="pri" data-a="data" ${stage === 3 ? 'disabled' : ''}>データを送る</button></div>
        <table class="tbl mono"><tr><th colspan="2">PC A の ARP テーブル</th></tr>${table.length ? table.map(([ip, m]) => `<tr><td>${ip}</td><td>${m}</td></tr>`).join('') : '<tr><td colspan="2" class="dimt">（空）</td></tr>'}</table><p class="wmsg ${cls}">${msg}</p>`;
    };
    draw();
    el.onclick = (e) => {
      const a = e.target.closest('[data-a]');
      if (!a) return;
      const k = a.dataset.a;
      if (k === 'req') { stage = 1; lit = ['B', 'C', 'D']; msg = '「192.168.1.30 の人はいますか？」がブロードキャストで全員に届きました。応答するのはどの機器？ タップしてください。'; cls = ''; }
      else if (k.startsWith('h:') && stage === 1) {
        const h = H.find((x) => x[0] === k.slice(2));
        if (h[1] !== '192.168.1.30') { msg = `PC ${h[0]} は ${h[1]} なので、要求を受け取っても答えません。`; cls = 'ng'; }
        else { stage = 2; lit = ['C']; table = [[h[1], h[2]]]; msg = `PC C が「192.168.1.30 は ${h[2]} です」と、PC A だけに応答しました。ARP テーブルに登録されました。`; cls = 'ok'; api.done(0); }
      } else if (k === 'data') {
        if (stage < 2) { msg = '送れませんでした。宛先の MAC アドレスがわからないので、フレームを作れません。'; cls = 'ng'; }
        else { stage = 3; lit = ['C']; msg = '宛先 MAC を 02:00:00:00:00:0c にして、PC C だけにデータを送りました。'; cls = 'ok'; api.done(1); }
      }
      draw();
    };
  };

  // レッスン「dhcp」：DHCP とリンクローカル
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
        if (t !== ORDER[picked.length]) { picked = []; msg = `「${t}」は ${picked.length + 1} 番目ではありません。最初から並べ直しましょう。`; cls = 'ng'; }
        else { picked.push(t); msg = ''; if (picked.length === 4) { msg = '正解！ DISCOVER → OFFER → REQUEST → ACK（RFC 2131）'; cls = 'ok'; api.done(0); } }
        draw(); return;
      }
      if (k === 'srv') { srv = !srv; draw(); return; }
      if (k === 'boot' && !busy) {
        ll = false; cam = '取得中…';
        if (srv) run(['DHCP DISCOVER（ブロードキャスト）', 'DHCP OFFER：192.168.1.100 を提案', 'DHCP REQUEST', 'DHCP ACK：192.168.1.100/24・GW 192.168.1.1'], () => { cam = '192.168.1.100/24（DHCP）'; msg = 'DHCP サーバが動いているので、通常のアドレスをもらえました。'; cls = ''; });
        else run(['DHCP DISCOVER（1 回目）… 応答なし', 'DHCP DISCOVER（2 回目）… 応答なし', 'DHCP DISCOVER（3 回目）… 応答なし', 'DHCP をあきらめ、候補 169.254.37.142 を選ぶ（169.254.1.0〜169.254.254.255 から）', 'ARP Probe 1/3（送信元IP 0.0.0.0）', 'ARP Probe 2/3', 'ARP Probe 3/3', '誰も使っていない → 169.254.37.142/16 を使用開始', 'ARP Announce 1/2', 'ARP Announce 2/2'], () => { cam = '169.254.37.142/16（リンクローカル）'; ll = true; msg = 'DHCP サーバがいないので、リンクローカルアドレスになりました。'; cls = 'warn'; api.done(1); });
        return;
      }
      if (k === 'out') { msg = 'カメラはゲートウェイを持たないので宛先を直接 ARP しますが、誰も答えません。たとえルータに届いても、ルータはリンクローカルを送信元に持つパケットを転送しません（RFC 3927）。→ 届きません'; cls = 'ng'; api.done(2); draw(); return; }
      if (k === 'near') { msg = '同じ L2 の相手には、リンクローカル同士で ARP して直接届きました。'; cls = 'ok'; draw(); }
    };
  };

  // レッスン「gw」：デフォルトゲートウェイ
  W.gateway = function (el, api) {
    let gw = '', mac = '', msg = '', cls = '', stage = 0;
    const draw = () => {
      el.innerHTML = `<svg viewBox="0 0 520 120" class="wsvg"><g class="wn" transform="translate(70,60)"><rect x="-62" y="-28" width="124" height="56" rx="8"/><text y="-8">PC</text><text class="s" y="8">192.168.10.20/24</text><text class="s" y="22">GW ${gw || '未設定'}</text></g>
        <line x1="132" y1="60" x2="208" y2="60" class="wl on"/><g class="wn" transform="translate(270,60)"><rect x="-62" y="-28" width="124" height="56" rx="8"/><text y="-8">ルータ</text><text class="s" y="8">LAN 192.168.10.1</text><text class="s" y="22">02:00:00:00:10:01</text></g>
        <line x1="332" y1="60" x2="388" y2="60" class="wl on dash"/><g class="wn" transform="translate(450,60)"><rect x="-62" y="-28" width="124" height="56" rx="8"/><text y="-8">サーバ</text><text class="s" y="8">198.51.100.10</text><text class="s" y="22">02:00:00:00:99:10</text></g>
        ${stage === 3 ? '<circle r="8" class="wpk"><animateMotion dur="1.6s" fill="freeze" path="M70,60 L450,60"/></circle>' : ''}</svg>
        <div class="env"><span>宛先IP：<b class="mono">198.51.100.10</b>（最終目的地）</span><span>宛先MAC：</span>
        ${[['02:00:00:00:99:10', 'サーバの MAC'], ['02:00:00:00:10:01', 'ルータ（LAN 側）の MAC'], ['ff:ff:ff:ff:ff:ff', 'ブロードキャスト']].map(([m, t]) => `<button data-a="m:${m}" class="${mac === m ? 'on' : ''}">${t}<br><span class="mono">${m}</span></button>`).join('')}</div>
        <div class="row"><input data-a="gwin" placeholder="デフォルトゲートウェイ x.x.x.x" value="${gw}" inputmode="decimal"><button data-a="setgw">設定</button></div>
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
        else if (v !== '192.168.10.1') { msg = `${v} は同じネットワークですが、そのアドレスの機器はいません（ARP に誰も答えず、送れません）。`; cls = 'ng'; }
        else { gw = v; msg = 'ゲートウェイを設定しました。'; cls = 'ok'; stage = Math.max(stage, 2); api.done(1); }
        draw(); return;
      }
      if (k === 'send') {
        if (!gw) { msg = '宛先は別のネットワーク（198.51.100.0/24）です。ゲートウェイがないので、PC は送り出せません。'; cls = 'ng'; }
        else if (!mac) { msg = 'フレームの宛先 MAC が決まっていません。'; cls = 'ng'; }
        else if (mac === 'ff:ff:ff:ff:ff:ff') { msg = 'ブロードキャストはルータを越えないので、サーバには届きません。'; cls = 'ng'; }
        else if (mac !== '02:00:00:00:10:01') { msg = '届きませんでした。その MAC アドレスの機器は LAN の中にいないので、フレームを受け取る機器がありません。'; cls = 'ng'; }
        else { stage = 3; msg = 'ルータ経由でサーバに届きました！'; cls = 'ok'; setTimeout(() => api.done(2), 1600); }
        draw();
      }
    };
  };

  // レッスン「route」：ルーティングテーブル
  W.route = function (el, api) {
    const R = [['192.168.10.0', 24, 'LAN1 へ直接'], ['192.168.20.0', 24, 'LAN2 へ直接'], ['10.0.0.0', 8, 'ネクストホップ 192.168.20.254'], ['0.0.0.0', 0, 'ネクストホップ 203.0.113.1（WAN）']];
    const Q = ['192.168.20.7', '10.1.2.3', '198.51.100.10', '192.168.10.50'];
    let qi = 0, del = false, msg = '', cls = '';
    const best = (d, rows) => rows.filter((r) => net(ip2n(d), r[1]) === ip2n(r[0])).sort((a, b) => b[1] - a[1])[0];
    const draw = () => {
      const rows = R.filter((r, i) => !(del && i === 3));
      el.innerHTML = `${qi < Q.length ? `<p>届いたパケット：宛先 <b class="mono big">${Q[qi]}</b>（${qi + 1}/${Q.length}）→ 使う経路をタップ</p>` : `<p>4 つの振り分けが完了しました。</p>`}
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

  // レッスン「nat」：NAPT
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

  // レッスン「port」：ポート番号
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

  // レッスン「sntp」：SNTP の T1〜T4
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
        ${shown === 4 && stage === 0 ? `<p>ずれ θ を求める式は？</p><div class="btns">${['(T4−T1)−(T3−T2)', '((T2−T1)+(T3−T4))/2', '(T1+T4)/2'].map((f, i) => `<button data-a="f:${i}">${f}</button>`).join('')}</div>` : ''}
        ${stage === 1 ? `<p>式 θ = ((T2−T1)+(T3−T4))/2 に T1〜T4 を入れると、θ はいくつ？</p><div class="btns">${['＋5 分', '−5 分', '＋100 ms', '＋50 ms'].map((v, i) => `<button data-a="v:${i}">${v}</button>`).join('')}</div>` : ''}
        ${stage >= 2 ? `<p>θ = ((T2−T1)+(T3−T4))/2 = ((5分0.050秒)+(4分59.950秒))/2 = <b>+5分0.000秒</b>（カメラは 5 分遅れ）<br>δ = (T4−T1)−(T3−T2) = 110 ms − 10 ms = <b>100 ms</b>（往復の遅延）</p><div class="btns"><button class="pri" data-a="fix" ${fixed ? 'disabled' : ''}>時計を θ だけ進めて補正</button></div>` : ''}
        <p class="wmsg ${cls}">${msg}</p>`;
    };
    draw();
    el.onclick = (e) => {
      const a = e.target.closest('[data-a]');
      if (!a) return;
      const k = a.dataset.a;
      if (k === 'send') { for (let i = 1; i <= 4; i++) setTimeout(() => { shown = i; if (i === 4) api.done(0); draw(); }, 500 * i); return; }
      if (k.startsWith('f:')) {
        if (k === 'f:1') { stage = Math.max(stage, 1); msg = '正しい式です（RFC 5905）。'; cls = 'ok'; }
        else if (k === 'f:0') { msg = 'それは往復の遅延 δ の式です。'; cls = 'ng'; }
        else { msg = 'その式では、時計のずれは求まりません。'; cls = 'ng'; }
        draw(); return;
      }
      if (k.startsWith('v:') && stage === 1) {
        const i = +k.slice(2);
        if (i === 0) { stage = 2; msg = '正解。カメラの時計は 5 分遅れています。'; cls = 'ok'; api.done(1); }
        else if (i === 1) { msg = '符号に注意。T2−T1 はプラス（サーバの時刻の方が進んでいる）です。'; cls = 'ng'; }
        else if (i === 2) { msg = '100 ms は往復の遅延 δ の値です。'; cls = 'ng'; }
        else { msg = '50 ms は片道にかかった時間です。'; cls = 'ng'; }
        draw(); return;
      }
      if (k === 'fix') { fixed = true; msg = '受信時点のカメラの時計 10:00:00.110 に 5 分を足し、正しい時刻 10:05:00.110 になりました。'; cls = 'ok'; api.done(2); draw(); }
    };
  };

  // レッスン「dns」：名前解決（RFC 1034・1035）。DNS サーバ 192.168.10.53 の対応表に、最初は録画機だけ。
  W.dns = function (el, api) {
    const rec = { 'nvr.site.example': '192.168.10.200' };
    let dns = '', out = [], msg = '', cls = '', nm = '', ip = '';
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const draw = () => {
      el.innerHTML = `<p>ノートPC 192.168.10.30 ／ DNS サーバ 192.168.10.53 ／ 録画機 192.168.10.200 ／ カメラA 192.168.10.11</p>
        <label class="row">ノートPC の DNS サーバ <input class="mono" data-f="dns" value="${esc(dns)}" placeholder="例：192.168.10.53" style="width:12em"></label>
        <p><b>DNS サーバの対応表（A レコード）</b></p><table class="tbl mono ts"><tr><th>名前</th><th>IP アドレス</th></tr>${Object.entries(rec).map(([n, a]) => `<tr><td>${n}</td><td>${a}</td></tr>`).join('')}</table>
        <div class="btns"><input class="mono" data-f="nm" value="${esc(nm)}" placeholder="名前" style="width:13em"><input class="mono" data-f="ip" value="${esc(ip)}" placeholder="IP アドレス" style="width:9em"><button data-a="add">追加</button></div>
        <div class="btns"><button data-a="p:nvr.site.example">nvr.site.example に Ping</button><button data-a="p:camera-a.site.example">camera-a.site.example に Ping</button></div>
        <div class="mono ts">${out.map((t) => `<div>${t}</div>`).join('')}</div>
        <p>DNS の問い合わせに使うのは？</p><div class="btns">${['UDP 53', 'UDP 123', 'TCP 80', 'UDP 67'].map((v, i) => `<button data-a="q:${i}">${v}</button>`).join('')}</div>
        <p class="wmsg ${cls}">${msg}</p>`;
    };
    draw();
    el.oninput = (e) => { const f = e.target.dataset.f; if (f === 'dns') dns = e.target.value.trim(); if (f === 'nm') nm = e.target.value.trim().toLowerCase(); if (f === 'ip') ip = e.target.value.trim(); };
    el.onclick = (e) => {
      const a = e.target.closest('[data-a]');
      if (!a) return;
      const k = a.dataset.a;
      if (k.startsWith('p:')) {
        const n = k.slice(2);
        if (!dns) { out = [`✕ ${n}：DNS サーバが設定されていません（どこに聞けばよいかわからない）`]; msg = 'まず、ノートPC に DNS サーバの IP アドレスを入れます。'; cls = 'ng'; }
        else if (dns !== '192.168.10.53') { out = [`→ ${dns} へ問い合わせ（UDP 53）…`, `✕ 返事がありません（そのアドレスに DNS サーバはいない）`]; msg = 'DNS サーバの IP アドレスを確かめましょう。'; cls = 'ng'; }
        else if (!rec[n]) { out = [`→ 192.168.10.53 へ「${n} の A は？」（UDP 53）`, `← 「その名前はない（NXDOMAIN）」`]; msg = '対応表にない名前です。DNS サーバに登録しましょう。'; cls = 'ng'; }
        else if (rec[n] !== { 'nvr.site.example': '192.168.10.200', 'camera-a.site.example': '192.168.10.11' }[n]) { out = [`→ 192.168.10.53 へ「${n} の A は？」（UDP 53）`, `← 「${rec[n]}」`, `→ ${rec[n]} へ Ping … ✕ 応答なし（その住所にカメラA はいない）`]; msg = '対応表の IP アドレスが違います。正しい IP アドレスで登録し直しましょう。'; cls = 'ng'; }
        else {
          out = [`→ 192.168.10.53 へ「${n} の A は？」（UDP 53）`, `← 「${rec[n]}」`, `→ ${rec[n]} へ Ping … ✓ 応答あり`];
          if (n === 'nvr.site.example') { msg = '名前から IP アドレスがわかり、録画機に届きました。'; cls = 'ok'; api.done(0); }
          else { msg = '登録した名前で、カメラにも届きました。'; cls = 'ok'; api.done(1); }
        }
        draw(); return;
      }
      if (k === 'add') {
        if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(nm)) { msg = '名前は「camera-a.site.example」のように「.」で区切って入れます。'; cls = 'ng'; }
        else if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(ip) || ip.split('.').some((x) => +x > 255)) { msg = 'IP アドレスの形が正しくありません。'; cls = 'ng'; }
        else if (nm === 'camera-a.site.example' && ip !== '192.168.10.11') { rec[nm] = ip; msg = '登録しました。ただし、カメラA の IP アドレスは 192.168.10.11 です。間違った対応は、違う機器に届いてしまいます。'; cls = 'ng'; }
        else { rec[nm] = ip; msg = `${nm} → ${ip} を登録しました。`; cls = 'ok'; nm = ''; ip = ''; }
        draw(); return;
      }
      if (k.startsWith('q:')) {
        const i = +k.slice(2);
        if (i === 0) { msg = '正解。DNS は UDP 53 を使います（RFC 1035）。'; cls = 'ok'; api.done(2); }
        else { msg = ['', '123 は NTP・SNTP です。', '80 は HTTP（Web）です。', '67 は DHCP サーバです。'][i]; cls = 'ng'; }
        draw();
      }
    };
  };

  // レッスン「trouble」：症例で切り分け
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

  // レッスン「parts」：部材を選ぶ
  W.parts = function (el, api) {
    const A = window.NLART;
    const jobs = [
      { t: '正面入口のカメラ（事務所ラックから 35 m、PoE 受電 802.3af）', fig: () => `${A.dev('switch', 70, 50, { label: 'スイッチ', s: 0.9 })}<line class="ln" x1="110" y1="50" x2="400" y2="50"/><text class="ts" x="255" y="40" text-anchor="middle">35 m</text>${A.dev('camera', 450, 50, { label: '固定カメラ', s: 0.9 })}`,
        opts: [['LAN ケーブル＋PoE 対応スイッチ', 1, '35 m は LAN ケーブルの上限 100 m 以内。PoE 対応スイッチならカメラに電気も届きます。'], ['LAN ケーブル＋PoE 非対応スイッチ', 0, 'データは届いても電気が届かないので、PoE 受電専用のカメラは起動しません。'], ['光ファイバー＋SFP をカメラに直接', 0, 'このカメラには SFP スロットがなく、光ファイバーでは電気（PoE）も送れません。']] },
      { t: '駐車場ポールのカメラ（事務所ラックから 150 m、PoE 受電 802.3af）', fig: () => `${A.dev('poesw', 70, 50, { label: '事務所ラック', s: 0.9 })}<line class="ln off" x1="110" y1="50" x2="430" y2="50" stroke-dasharray="6 5"/><text class="ts" x="270" y="40" text-anchor="middle">150 m（何でつなぐ？）</text>${A.dev('camera', 470, 50, { label: '駐車場ポール', s: 0.9 })}`,
        opts: [['LAN ケーブル 1 本で直接', 0, '150 m は LAN ケーブル 1 区間の上限 100 m を超えます。'], ['マルチモード光＋SFP-SX を両端に＋PoE 対応メディアコンバータ', 1, 'SX とマルチモードで最大 550 m。メディアコンバータの PoE 給電ポートからカメラへ電気も送れます。'], ['マルチモード光＋SFP-SX と SFP-LX を 1 つずつ', 0, 'SX（850 nm）と LX（1310 nm）は波長が違うので通信できません。両端を同じ規格にします。']] },
      { t: 'PTZ カメラ（最大 20 W を使う例）を PoE 非対応スイッチの先につなぐ', fig: () => `${A.dev('switch', 70, 50, { label: 'PoE非対応スイッチ', s: 0.9 })}<line class="ln" x1="110" y1="50" x2="225" y2="50"/><rect class="boxw" x="225" y="28" width="90" height="44" rx="8" stroke-dasharray="5 4"/><text class="tb" x="270" y="56" text-anchor="middle">？</text><line class="ln" x1="315" y1="50" x2="420" y2="50"/>${A.dev('ptz', 470, 50, { label: 'PTZ（最大 20 W）', s: 0.9 })}`,
        opts: [['802.3af のインジェクタ', 0, '802.3af で受電側が使えるのは 12.95 W まで。20 W には足りません。'], ['802.3at（PoE+）のインジェクタ', 1, '802.3at なら受電側で 25.5 W まで使えるので、20 W の機器が動きます。'], ['LAN ケーブルを 2 本つなぐ', 0, 'ケーブルを増やしても電力は増えません。給電の規格で決まります。']] },
    ];
    const pick = jobs.map(() => null);
    const draw = () => {
      el.innerHTML = jobs.map((j, i) => `<div class="case${pick[i] != null && j.opts[pick[i]][1] ? ' done' : ''}"><h4>現場 ${i + 1}：${j.t}</h4><svg class="wsvg fg" viewBox="0 0 540 100">${j.fig()}</svg>
        <div class="btns col">${j.opts.map((o, k) => `<button data-a="${i}:${k}" class="${pick[i] === k ? (o[1] ? 'on' : 'bad') : ''}">${o[0]}</button>`).join('')}</div>
        ${pick[i] != null ? `<p class="wmsg ${j.opts[pick[i]][1] ? 'ok' : 'ng'}">${j.opts[pick[i]][1] ? '⭕ ' : '❌ '}${j.opts[pick[i]][2]}</p>` : ''}</div>`).join('');
    };
    draw();
    el.onclick = (e) => {
      const a = e.target.closest('[data-a]');
      if (!a) return;
      const [i, k] = a.dataset.a.split(':').map(Number);
      pick[i] = k;
      if (jobs[i].opts[k][1]) api.done(i);
      draw();
    };
  };

  // レッスン「bits」：2進数
  W.bits = function (el, api) {
    const targets = [10, 192];
    let ti = 0, v = 0, msg = '', cls = '', read = null;
    const sum = (n) => [128, 64, 32, 16, 8, 4, 2, 1].filter((p) => n & p);
    const draw = () => {
      const parts = sum(v);
      el.innerHTML = `${ti < targets.length ? `<h4>電球を押して <b class="mono">${targets[ti]}</b> を作ろう（${ti + 1}/${targets.length}）</h4>` : '<h4>電球の課題はクリア！</h4>'}
        <div class="bitrow">${[128, 64, 32, 16, 8, 4, 2, 1].map((p, i) => `<button data-a="b:${i}" class="${v & p ? 'on' : ''}" ${ti >= targets.length ? 'disabled' : ''}><b>${v & p ? 1 : 0}</b><span>${p}</span></button>`).join('')}</div>
        <p class="mono">2 進数 ${v.toString(2).padStart(8, '0')} ＝ ${parts.length ? parts.join(' + ') : '0'} ＝ <b>${v}</b></p>
        <h4>2 進数 <b class="mono">10101000</b> は 10 進数でいくつ？</h4>
        <div class="btns">${[168, 170, 138, 160].map((n) => `<button data-a="r:${n}" class="${read === n ? (n === 168 ? 'on' : 'bad') : ''}">${n}</button>`).join('')}</div>
        <p class="wmsg ${cls}">${msg}</p>`;
    };
    draw();
    el.onclick = (e) => {
      const a = e.target.closest('[data-a]');
      if (!a) return;
      const [k, x] = a.dataset.a.split(':');
      if (k === 'b' && ti < targets.length) {
        v ^= 128 >> +x;
        if (v === targets[ti]) { api.done(ti); msg = `⭕ ${targets[ti]} ができました！`; cls = 'ok'; ti++; v = 0; } else { msg = ''; }
      } else if (k === 'r') {
        read = +x;
        if (read === 168) { msg = '⭕ 128 + 32 + 8 = 168'; cls = 'ok'; api.done(2); } else { msg = '❌ 1 の位置の重み（128, 64, 32, 16, 8, 4, 2, 1）を足してみましょう。'; cls = 'ng'; }
      }
      draw();
    };
  };
})();
