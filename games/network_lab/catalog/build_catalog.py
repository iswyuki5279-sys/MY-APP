#!/usr/bin/env python3
"""catalog_data.js を作る（SPEC §4.6）。
入力：src/axis_base.json（AXIS・v7.5 の一覧）と src/<maker>_{camera,recorder,peripheral}.csv（詳細つき）。
使い方：python3 build_catalog.py  （このフォルダで実行）
"""
import csv, json, os, re

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, 'src')

# 「要確認:」の語 → 列名
VERIFY = {
    'ONVIF': ['onvif'], 'プロトコル': ['protocols'], 'セキュリティ': ['security'],
    'アラームIO': ['alarm_in', 'alarm_out'], 'HDD最大容量': ['hdd_max_tb_per_bay'],
    '寸法': ['size_mm'], '重量': ['weight_g'], '消費電力': ['power_w_max'], '消費電力W': ['power_w_max'],
    '本体消費電力W': ['power_w_max'], 'managed': ['managed'], 'max_distance_m': ['max_distance_m'],
    'poe_standard': ['poe_standard'], 'poe_budget_w': ['poe_budget_w'], '動作温度': ['temp_min_c', 'temp_max_c'],
    'ポート数': ['ports'], '製品URL': [],
}
SKIP = {'maker', 'model', 'source_url', 'checked_date', 'notes'}


def verify_cols(notes):
    out = []
    for m in re.finditer(r'要確認:([^;]*)', notes):
        for w in m.group(1).split('/'):
            w = re.sub(r'[（(].*', '', w).strip()
            if w not in VERIFY:
                raise SystemExit(f'要確認の語が対応表にない: {w!r}（build_catalog.py の VERIFY に足す）')
            out += VERIFY[w]
    return sorted(set(out))


def rows(name):
    p = os.path.join(SRC, name)
    if not os.path.exists(p):
        return []
    with open(p, encoding='utf-8') as f:
        return [r for r in csv.DictReader(f) if r.get('model')]


def detail(r, src):
    d = {k: v for k, v in r.items() if k not in SKIP and v != ''}
    it = {'maker': r['maker'], 'model': r['model'], 'url': r['source_url'], 'src': src,
          'checked': r['checked_date'], 'd': d, 'nt': r['notes'], 'vf': verify_cols(r['notes'])}
    return it


def main():
    base = json.load(open(os.path.join(SRC, 'axis_base.json'), encoding='utf-8'))
    out = {'updated': '2026-12-16', 'sources': base['sources'][:], 'notes': base['notes'][:],
           'items': base['items'][:], 'recorders': [], 'peripherals': []}
    makers = [('idis', {
        'maker': 'IDIS',
        't': '2026 IDIS Lineup Brochure（Americas・US 版 V17.0）と IDIS 公式の製品ページ',
        'url': 'https://idisglobal-admin.s3.amazonaws.com/support_mktdownload/Brochure/2026%20IDIS%20Lineup%20Brochure_IDIS%20Americas_US%20V17.0.pdf',
        'checked': '2026-12-16'}, [
        'IDIS：アメリカ向けの冊子から作ったため、日本で売っていない機種が含まれることがある。冊子と製品ページで値が違うときは製品ページの値にし、メモに違いを書いた。',
    ])]
    for key, srcinfo, notes in makers:
        cam, rec, per = rows(f'{key}_camera.csv'), rows(f'{key}_recorder.csv'), rows(f'{key}_peripheral.csv')
        if not (cam or rec or per):
            continue
        si = len(out['sources']); out['sources'].append(srcinfo); out['notes'] += notes
        for r in cam:
            it = detail(r, si)
            it.update({'shape': r['shape'], 'mp': r['mp'], 'outdoor': r['outdoor'] == 'TRUE', 'ir': r['ir'] == 'TRUE',
                       'vandal': r['vandal'] == 'TRUE', 'tier': r['series'], 'zoom': r['zoom_x'] or None,
                       'poe': ('Class ' + r['poe_class'].replace(';', '/')) if r['poe_class'] else (r['poe_standard'] or '')})
            out['items'].append(it)
        out['recorders'] += [detail(r, si) for r in rec]
        out['peripherals'] += [detail(r, si) for r in per]
    js = ('/* 実機の仕様（参考）。メーカーの公開資料から、数値の仕様だけを自前の表にまとめたもの（SPEC §4.6）。'
          '資料の文章・写真は使わない。build_catalog.py で作る（手で直さない） */\nwindow.NLCATALOG = '
          + json.dumps(out, ensure_ascii=False, separators=(',', ':')) + ';\n')
    open(os.path.join(HERE, 'catalog_data.js'), 'w', encoding='utf-8').write(js)
    print('cameras', len(out['items']), 'recorders', len(out['recorders']), 'peripherals', len(out['peripherals']), 'bytes', len(js.encode()))


if __name__ == '__main__':
    main()
