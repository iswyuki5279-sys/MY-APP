'use strict';
/* 機器の簡易イラスト（SPEC §2.1）。中心 (0,0)、幅およそ 64・高さおよそ 44 の単位で描く。 */
(function () {
  const C = { body: '#e9eef5', edge: '#7b8aa0', dark: '#2b3a4f', screen: '#1d4f91', glass: '#9cc3f0', led: '#1e8e3e', ledOff: '#b8c2cf', poe: '#e8710a', sfp: '#b06000', fiber: '#f2b705', white: '#ffffff' };
  const leds = (xs, y, on, col) => xs.map((x) => `<circle cx="${x}" cy="${y}" r="1.8" fill="${on ? col || C.led : C.ledOff}"/>`).join('');
  const ports = (n, x0, y, w, gap, col) => Array.from({ length: n }, (_, i) => `<rect x="${x0 + i * gap}" y="${y}" width="${w}" height="5" rx="0.8" fill="${col || C.dark}"/>`).join('');
  const ART = {
    laptop: (on) => `<rect x="-20" y="-20" width="40" height="27" rx="2.5" fill="${C.dark}"/><rect x="-17" y="-17" width="34" height="21" rx="1" fill="${on ? C.screen : '#5b6b7b'}"/><path d="M-17 -10 L-6 -17 M-10 -2 L5 -17" stroke="${C.glass}" stroke-width="1.2" opacity="0.5"/><path d="M-26 9 H26 L22 15 H-22 Z" fill="${C.body}" stroke="${C.edge}"/><rect x="-6" y="10" width="12" height="2" rx="1" fill="${C.edge}"/>`,
    pc: (on) => `<rect x="-20" y="-20" width="40" height="28" rx="2.5" fill="${C.dark}"/><rect x="-17" y="-17" width="34" height="22" rx="1" fill="${on ? C.screen : '#5b6b7b'}"/><rect x="-3" y="8" width="6" height="7" fill="${C.edge}"/><rect x="-12" y="14" width="24" height="3" rx="1.5" fill="${C.edge}"/>`,
    printer: () => `<rect x="-14" y="-20" width="28" height="10" fill="${C.white}" stroke="${C.edge}"/><rect x="-22" y="-11" width="44" height="20" rx="3" fill="${C.body}" stroke="${C.edge}"/><rect x="-14" y="5" width="28" height="12" fill="${C.white}" stroke="${C.edge}"/><path d="M-9 10 H9 M-9 13 H5" stroke="${C.edge}"/><circle cx="16" cy="-4" r="1.8" fill="${C.led}"/>`,
    camera: (on) => `<rect x="-6" y="6" width="5" height="10" fill="${C.edge}"/><rect x="-16" y="15" width="22" height="3" rx="1.5" fill="${C.edge}"/><rect x="-22" y="-12" width="36" height="18" rx="6" fill="${C.white}" stroke="${C.edge}" stroke-width="1.4"/><rect x="10" y="-14" width="14" height="22" rx="3" fill="${C.body}" stroke="${C.edge}"/><circle cx="17" cy="-3" r="5.5" fill="${C.dark}"/><circle cx="17" cy="-3" r="2.5" fill="${on ? C.glass : '#6b7a8c'}"/><circle cx="-16" cy="-6" r="1.8" fill="${on ? C.led : C.ledOff}"/>`,
    ptz: (on) => `<rect x="-20" y="-20" width="40" height="7" rx="2" fill="${C.body}" stroke="${C.edge}"/><path d="M-17 -13 A17 17 0 0 0 17 -13 Z" fill="${C.white}" stroke="${C.edge}" stroke-width="1.4"/><path d="M-12 -13 A12 12 0 0 0 12 -13 Z" fill="${C.dark}" opacity="0.85"/><circle cx="3" cy="-6" r="3.5" fill="${on ? C.glass : '#6b7a8c'}"/><circle cx="-14" cy="-16.5" r="1.6" fill="${on ? C.led : C.ledOff}"/>`,
    controller: (on) => `<rect x="-24" y="-18" width="48" height="36" rx="3" fill="${C.body}" stroke="${C.edge}" stroke-width="1.4"/><rect x="-26" y="-3" width="52" height="6" fill="${C.edge}" opacity="0.5"/><rect x="-18" y="-13" width="20" height="9" rx="1" fill="${on ? '#0b5d2a' : '#5b6b7b'}"/><path d="M-16 -9 H-2" stroke="${on ? '#7ef0a8' : '#9aa6b4'}" stroke-width="1.5"/>${leds([8, 13, 18], -9, on)}${Array.from({ length: 6 }, (_, i) => `<rect x="${-18 + i * 7}" y="7" width="5" height="7" fill="${C.dark}"/><circle cx="${-15.5 + i * 7}" cy="10.5" r="1.3" fill="#aab4c0"/>`).join('')}`,
    server: (on) => `<rect x="-26" y="-19" width="52" height="17" rx="2" fill="${C.body}" stroke="${C.edge}"/><rect x="-26" y="1" width="52" height="17" rx="2" fill="${C.body}" stroke="${C.edge}"/>${[-15, 5].map((y) => `<path d="M-20 ${y - 3} H4 M-20 ${y} H4 M-20 ${y + 3} H4" stroke="${C.edge}" stroke-width="1"/>`).join('')}${leds([12, 18], -10, on)}${leds([12, 18], 10, on)}`,
    sntp: (on) => `<rect x="-26" y="-4" width="52" height="18" rx="2" fill="${C.body}" stroke="${C.edge}"/><path d="M-20 2 H4 M-20 5 H4 M-20 8 H4" stroke="${C.edge}"/>${leds([12, 18], 5, on)}<path d="M14 -4 V-12" stroke="${C.edge}" stroke-width="2"/><path d="M6 -12 A8 5 0 0 1 22 -12 Z" fill="${C.white}" stroke="${C.edge}"/><text x="14" y="-15" font-size="6" text-anchor="middle" fill="${C.screen}" font-weight="700">GPS</text><circle cx="-12" cy="-12" r="7" fill="${C.white}" stroke="${C.edge}"/><path d="M-12 -16 V-12 L-9 -10" stroke="${C.dark}" stroke-width="1.3" fill="none"/>`,
    switch: (on) => `<rect x="-30" y="-12" width="60" height="22" rx="2.5" fill="${C.body}" stroke="${C.edge}" stroke-width="1.4"/>${ports(8, -26, -5, 4.5, 5.8)}${leds([-24, -18, -12, -6, 0, 6, 12, 18].map((x) => x + 0.5), 4, on)}`,
    poesw: (on) => `<rect x="-30" y="-12" width="60" height="22" rx="2.5" fill="${C.body}" stroke="${C.edge}" stroke-width="1.4"/>${ports(8, -27, -5, 4, 5)}${ports(2, 14, -5, 6, 7.5, C.sfp)}${leds([-25, -20, -15, -10, -5, 0, 5, 10], 4, on)}<text x="20" y="7" font-size="5.5" text-anchor="middle" fill="${C.poe}" font-weight="700">PoE</text>`,
    router: (on) => `<path d="M-16 -10 L-20 -24 M16 -10 L20 -24" stroke="${C.dark}" stroke-width="2.2" stroke-linecap="round"/><rect x="-28" y="-10" width="56" height="22" rx="4" fill="${C.body}" stroke="${C.edge}" stroke-width="1.4"/>${ports(2, -22, -3, 5, 7)}<rect x="10" y="-3" width="5" height="5" rx="0.8" fill="${C.screen}"/>${leds([-20, -14], 7, on)}${leds([12], 7, on, '#1565c0')}<text x="-15" y="-4.5" font-size="4" fill="${C.dark}" text-anchor="middle">LAN</text><text x="12.5" y="-4.5" font-size="4" fill="${C.dark}" text-anchor="middle">WAN</text>`,
    cloudgw: () => `<path d="M-24 12 H20 A10 10 0 0 0 18 -6 A14 14 0 0 0 -8 -10 A10 10 0 0 0 -24 12 Z" fill="${C.white}" stroke="${C.edge}" stroke-width="1.4"/><path d="M-8 2 H8 M3 -2 L8 2 L3 6" stroke="${C.screen}" stroke-width="2" fill="none"/>`,
    mgmt: (on) => ART.server(on),
    nvr: (on) => `<rect x="-28" y="-13" width="56" height="26" rx="3" fill="${C.body}" stroke="${C.edge}" stroke-width="1.4"/>${[-22, -10, 2].map((x) => `<rect x="${x}" y="-8" width="10" height="16" rx="1.2" fill="${C.white}" stroke="${C.edge}"/><path d="M${x + 2} -4 H${x + 8}" stroke="${C.edge}"/>`).join('')}${leds([18, 23], -6, on)}<circle cx="20.5" cy="5" r="3.2" fill="#d93025" opacity="${on ? 0.9 : 0.35}"/>`,
    onu: (on) => `<rect x="-18" y="-16" width="36" height="30" rx="3" fill="${C.white}" stroke="${C.edge}" stroke-width="1.4"/>${leds([-10, -4, 2], -9, on)}<rect x="-12" y="4" width="7" height="5" rx="0.8" fill="${C.dark}"/><path d="M12 14 C14 22 24 20 28 24" stroke="${C.fiber}" stroke-width="2" fill="none"/><text x="5" y="-6" font-size="5" fill="${C.dark}">ONU</text>`,
    injector: (on) => `<rect x="-20" y="-11" width="40" height="22" rx="4" fill="${C.dark}"/><rect x="-16" y="-2" width="7" height="6" rx="0.8" fill="#111"/><rect x="9" y="-2" width="7" height="6" rx="0.8" fill="#111"/><path d="M1 -8 L-3 0 H2 L-2 8" stroke="${on ? '#ffb74d' : '#7b8aa0'}" stroke-width="1.6" fill="none"/><text x="-12.5" y="-4" font-size="4" fill="#cfd8e3" text-anchor="middle">IN</text><text x="12.5" y="-4" font-size="4" fill="#cfd8e3" text-anchor="middle">OUT</text>`,
    mc: (on) => `<rect x="-22" y="-12" width="44" height="24" rx="3" fill="${C.body}" stroke="${C.edge}" stroke-width="1.4"/><rect x="-17" y="-3" width="9" height="6" rx="0.8" fill="${C.sfp}"/><rect x="8" y="-3" width="8" height="6" rx="0.8" fill="${C.dark}"/><path d="M-4 0 H4 M1 -3 L4 0 L1 3" stroke="${C.edge}" fill="none"/>${leds([-12, 12], -8, on)}<text x="-12.5" y="9" font-size="4" fill="${C.dark}" text-anchor="middle">SFP</text><text x="12" y="9" font-size="4" fill="${C.poe}" text-anchor="middle">PoE</text>`,
    cloud: () => `<path d="M-28 14 H24 A12 12 0 0 0 22 -8 A16 16 0 0 0 -8 -12 A12 12 0 0 0 -28 14 Z" fill="${C.white}" stroke="${C.edge}" stroke-width="1.4"/>`,
  };
  // シミュレータの機器 ID から絵の種類を選ぶ
  const KIND = { laptop: 'laptop', pc: 'pc', camera: 'camera', ptz: 'ptz', controller: 'controller', server: 'server', mgmt: 'server', nvr: 'nvr', sntp: 'sntp', switch: 'switch', router: 'router', cloudgw: 'cloudgw', onu: 'onu', injector: 'injector', mc: 'mc' };
  window.NLART = {
    C,
    // 絵だけ（中心 0,0）
    art(kind, on = true) { const f = ART[kind] || ART.pc; return f(on); },
    kindOf(dev) { return dev.item === 'poesw' ? 'poesw' : KIND[dev.type] || 'pc'; },
    // レッスンの図用：絵＋名前＋補足。hit を付けるとタップ対象になる
    dev(kind, x, y, o = {}) {
      const s = o.s || 1;
      const lab = o.label != null ? `<text class="al" y="${30 * s + 2}">${o.label}</text>` : '';
      const sub = o.sub != null ? `<text class="as" y="${30 * s + 15}">${o.sub}</text>` : '';
      const hit = o.hit ? ` data-hit="${o.hit}"` : '';
      const ring = o.hl ? `<rect class="aring" x="${-36 * s}" y="${-27 * s}" width="${72 * s}" height="${54 * s}" rx="10"/>` : '';
      return `<g class="adev${o.hit ? ' hit' : ''}${o.dim ? ' dim' : ''}"${hit} transform="translate(${x},${y})">${ring}<rect class="ahit" x="${-36 * s}" y="${-27 * s}" width="${72 * s}" height="${70 * s}" fill="transparent"/><g transform="scale(${s})">${ART[kind] ? ART[kind](o.on !== false) : ''}</g>${lab}${sub}</g>`;
    },
    // 小さなアイコン（インベントリ用）
    icon(kind, w = 38) { return `<svg viewBox="-34 -26 68 52" width="${w}" height="${Math.round(w * 52 / 68)}" aria-hidden="true">${(ART[kind] || ART.pc)(true)}</svg>`; },
  };
})();
