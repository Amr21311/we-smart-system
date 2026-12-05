# -*- coding: utf-8 -*-
"""Adopt Amr's confirmed WE wiki price tables (2026-12-05) into merged-v4.json.
Wiki = ground truth. Prints a reconciliation log; applies corrections."""
import json, copy, sys

BASE = '/home/hatch/workspace/we-smart-system/'
WIKI = json.load(open(BASE + 'data/wiki-prices-20261205.json', encoding='utf-8'))
d = json.load(open(BASE + 'data/merged-v4.json', encoding='utf-8'))
CONF = 'جدول الويكي الرسمي 2026-12-05'
log = []
def L(*a): log.append(' '.join(str(x) for x in a)); print(*a)

sysmap = {s['id']: s for s in d['systems']}
def pkgs(sid): return {p['id']: p for p in sysmap[sid].get('packages', [])}

def confirm(p, note=None):
    p['price_confirmed'] = CONF
    if note: p['wiki_note'] = note

def check(p, wiki, label):
    diffs = []
    for k in ('price_excl', 'price_incl', 'quota_gb', 'speed_mbps', 'deposit'):
        if k in wiki and wiki[k] is not None and p.get(k) != wiki[k]:
            diffs.append((k, p.get(k), wiki[k]))
    if diffs:
        for k, old, new in diffs:
            L('CORRECT', label, k, old, '->', new)
            p[k] = new
    else:
        L('CONFIRM', label, p.get('price_incl'))
    confirm(p)
    return diffs

# ---------- 1) WE Mix ----------
mp = pkgs('we-mix')
for w in WIKI['we_mix']:
    pid = 'mix-250' if '250' in w['name'] else 'mix-355'
    p = mp[pid]
    old = '357.15' if pid == 'mix-250' else '507.15'
    assert p['price_incl'] == w['price_incl'], (pid, p['price_incl'], w['price_incl'])
    for k in ('mobile_internet_mb','base_minutes_total','base_minutes_unit_based','base_minutes_normal',
              'group_minutes','home_internet_gb','home_internet_night_gb','night_window','group_members','consumption_rate'):
        assert p.get(k) == w[k], (pid, k, p.get(k), w[k])
    p['conflict_note'] = ('✅ مؤكد من جدول الويكي الرسمي (عمرو، 2026-12-05): ' + w['name'] + ' = ' +
                          str(w['price_incl']) + ' ج شامل الضريبة — قيم ص54 (' + old + ') قديمة ولا تُستخدم.')
    confirm(p)
    L('MIX resolved', pid, w['price_incl'])

# ---------- 2) WE Air ----------
ap = pkgs('we-air')
for w in WIKI['we_air_prepaid']:
    check(ap['air-pre-%d' % w['tier']], w, 'air-pre-%d' % w['tier'])
for w in WIKI['we_air_postpaid']:
    check(ap['air-post-%d' % w['tier']], w, 'air-post-%d' % w['tier'])
for w in WIKI['we_air_addons_prepaid']:
    tier = w['name'].split()[2]
    p = ap['airaddon-' + tier]
    assert p['price_incl'] == w['price_incl'] and p['quota_mb'] == w['quota_mb'] and p['price_excl'] == w['price_excl'], w
    confirm(p); L('CONFIRM addon', p['id'], w['price_incl'])
# official notes: package-only reference, not a conflict
for p in ap.values():
    if p.get('official'):
        p['official']['note'] = 'سعر الباقة فقط على te.eg (بدون ضريبة) — للمراجعة؛ سعر البيع المؤكد من جدول الويكي الرسمي هو المعروض عندنا'
# devices
devmap = {dv['name'].lower(): dv for dv in sysmap['we-air'].get('devices', [])}
for w in WIKI['we_air_devices']:
    key = w['name'].lower()
    dv = devmap.get(key)
    if dv is None:  # fuzzy: h155 naming
        for k, v in devmap.items():
            if 'h155' in key and 'h155' in k: dv = v
            if 'b320-923' in key and 'b320-923' in k: dv = v
    assert dv is not None, w['name']
    assert dv['price_incl'] == w['price_incl'], (w, dv['price_incl'])
    dv['price_confirmed'] = CONF
    L('CONFIRM device', dv['id'], w['price_incl'])
# installments: verify + tag
inst = sysmap['we-air'].get('installments', [])
assert len(inst) == len(WIKI['we_air_installments_12m'])
for row, w in zip(inst, WIKI['we_air_installments_12m']):
    for k in ('cash_incl','down20','monthly12_down20','down50','monthly12_down50'):
        assert row[k] == w[k], (row, w, k)
    row['source'] = CONF
L('CONFIRM installments 4 rows (printed values incl. 83.33/113.33 oddities kept)')
# conditions: resolve addon conflict line + wiki installment note
conds = sysmap['we-air'].get('conditions', [])
conds = ['✅ أسعار الإضافيات مؤكدة من جدول الويكي الرسمي (2026-12-05) — قيم ص55 هي المعتمدة' if 'تعارض أسعار الإضافيات' in c else c for c in conds]
conds.append('جدول تقسيط الأجهزة مؤكد من جدول الويكي الرسمي (2026-12-05): مقدم 20% أو 50% والباقي على 12 شهرًا — ملحوظة: قسط B320-923 عند 50% مطبوع 83.33 وقسطا MF296R مطبوعان 113.33/70.83 في الجدول رغم اختلافهما حسابيًا — تُؤكد من السيستم الحي قبل التعاقد')
conds.append('تقسيط أجهزة الإنترنت على WE Gold: بدءًا من Gold 260 بعد مرور 12 شهرًا، وبدءًا من Gold 775 بعد مرور 6 شهور (جدول الويكي الرسمي)')
sysmap['we-air']['conditions'] = conds

# ---------- 3) WE OneHome ----------
op = pkgs('we-onehome')
def oh_id(prefix, fam, q, annual=False):
    if fam == 'MAX+':
        fam = 'max+' if prefix == 'onehome' else 'maxplus'
    else:
        fam = fam.lower()
    return '%s%s-%s-%d' % (prefix, '-a' if annual else '', fam, q)
for w in WIKI['we_onehome_monthly_voice600']:
    check(op[oh_id('onehome', w['family'], w['quota_gb'])], w, 'oh600 ' + w['family'] + str(w['quota_gb']))
for w in WIKI['we_onehome_monthly_voice3750']:
    check(op[oh_id('onehome50', w['family'], w['quota_gb'])], w, 'oh3750 ' + w['family'] + str(w['quota_gb']))
for w in WIKI['we_onehome_annual_voice7200']:
    check(op[oh_id('onehome', w['family'], w['quota_gb'], True)], w, 'ohA7200 ' + w['family'] + str(w['quota_gb']))
for w in WIKI['we_onehome_annual_voice45000']:
    check(op[oh_id('onehome50', w['family'], w['quota_gb'], True)], w, 'ohA45000 ' + w['family'] + str(w['quota_gb']))
# ULTRA 3000 annual conflict resolved
p = op['onehome-a-ultra-3000']
p['conflict_note'] = '✅ مؤكد من جدول الويكي الرسمي (عمرو، 2026-12-05): السعر الشامل 10,312 ج (7200 دقيقة) — حساب المكونات 9075×1.14 = 10,346 غير معتمد؛ المعروض هو سعر البيع المؤكد.'
confirm(p)
p50 = op['onehome50-a-ultra-3000']
p50['conflict_note'] = '✅ مؤكد من جدول الويكي الرسمي (عمرو، 2026-12-05): السعر الشامل 10,419 ج (45,000 دقيقة).'
confirm(p50)
# Sa7el annual
w = WIKI['we_space_addons']['sa7el_annual_onehome']
check(op['onehome-sa7el-annual'], {'price_excl': w['price_excl'], 'price_incl': w['price_incl'], 'quota_gb': w['quota_gb'], 'speed_mbps': w['speed_mbps']}, 'oh sa7el annual')
# Sonic OneHome variants
sonic_ids = {('GAMERZ','voice600'):'sonic-oh-gamerz-voice40', ('STREAMERZ','voice600'):'sonic-oh-streamerz-voice40',
             ('PLUS','voice600'):'sonic-oh-plus-voice40', ('GAMERZ','voice3750'):'sonic-oh-gamerz-voice50',
             ('STREAMERZ','voice3750'):'sonic-oh-streamerz-voice50', ('PLUS','voice3750'):'sonic-oh-plus-voice50'}
for w in WIKI['we_sonic_with_voice']:
    p = op[sonic_ids[(w['name'], w['variant'])]]
    check(p, {'price_excl': w['price_excl'], 'price_incl': w['price_incl'], 'speed_mbps': w['speed_mbps']}, 'sonic-oh ' + w['name'] + ' ' + w['variant'])
    p['quota_note_wiki'] = w['quota_note']
    if w['name'] == 'PLUS':
        p['quota_split'] = '500 أساسي + 500 جيمنج وستريمنج (تصل 1,000)'
# OneHome call-rate fees verify
fees = sysmap['we-onehome'].get('fees', [])
assert any(f.get('amount_incl') == 0.03 for f in fees) and any(f.get('amount_incl') == 0.14 for f in fees)
for f in fees: f['source'] = CONF
L('CONFIRM onehome out-of-bundle call rates 3pt/14pt + 10pt setup')

# ---------- 4) WE Space ----------
sp = pkgs('we-space')
def sp_id(fam, q, annual=False):
    fam = fam.lower().replace('+', 'plus')
    return 'space-%s%s-%d' % ('a-' if annual else '', fam, q)
for w in WIKI['we_space_monthly']:
    check(sp[sp_id(w['family'], w['quota_gb'])], w, 'space ' + w['family'] + str(w['quota_gb']))
for w in WIKI['we_space_annual']:
    check(sp[sp_id(w['family'], w['quota_gb'], True)], w, 'spaceA ' + w['family'] + str(w['quota_gb']))
# resolve annual conflict notes
for pid, p in sp.items():
    if p.get('conflict_note') and p.get('period') == 'annual':
        if pid == 'space-a-max-6000':
            p['conflict_note'] = '✅ مؤكد من جدول الويكي الرسمي (عمرو، 2026-12-05): MAX 6000GB سنوي بسعر 13,765.50 ج وسرعة حتى 200 ميجا — اختلاف تسمية ص187 (Ultra 100) غير معتمد.'
        else:
            p['conflict_note'] = '✅ مؤكد من جدول الويكي الرسمي (عمرو، 2026-12-05): السعر مطابق لجدول ص14 التفصيلي — قيم ملخص ص187 قديمة ولا تُستخدم.'
        confirm(p)
        L('SPACE annual conflict resolved', pid)
# ELITE + Sa7el monthly
w = WIKI['we_space_addons']['elite_3tb']
check(sp['space-elite-3000'], {'price_excl': w['price_excl'], 'price_incl': w['price_incl'], 'quota_gb': w['quota_gb']}, 'elite')
w = WIKI['we_space_addons']['sa7el_monthly']
check(sp['addon-we-space-sa7el-1tb'], {'price_excl': w['price_excl'], 'price_incl': w['price_incl'], 'quota_gb': w['quota_gb'], 'speed_mbps': w['speed_mbps']}, 'sa7el monthly')
# addons already exist in internet-addons system with identical prices -> wiki-confirm them (no duplicates)
iap = pkgs('internet-addons')
addon_wiki = {'addon-giga-tank-400gb': 570, 'addon-giga-tank-2tb': 2280, 'addon-extra-20gb': 68.4, 'addon-extra-50gb': 136.8,
              'addon-extra-100gb': 216.6, 'addon-game-on-40gb': 45.6, 'addon-level-up-150gb': 136.8, 'addon-level-up-300gb': 273.6,
              'addon-elite-3tb': 3990, 'ip-1': 76.4, 'ip-2': 376.2, 'ip-3': 855}
for pid, incl in addon_wiki.items():
    p = iap[pid]
    assert p['price_incl'] == incl, (pid, p['price_incl'], incl)
    confirm(p)
    L('CONFIRM existing addon', pid, incl)

# ---------- 5) WE Sonic standalone: excl basis fix ----------
snp = pkgs('we-sonic')
for pid, excl in (('sonic-gamerz', 650), ('sonic-streamerz', 650), ('sonic-plus', 1400)):
    p = snp[pid]
    if p.get('price_excl') != excl:
        L('CORRECT', pid, 'price_excl', p.get('price_excl'), '->', excl)
        p['price_excl'] = excl
    p['notes'] = 'سعر الإنترنت قبل الضريبة مؤكد من مكونات جدول الويكي الرسمي (2026-12-05): ' + str(excl) + ' ج (الشامل ' + str(p['price_incl']) + ' = ×1.14) — قيمة 600/1200 المطبوعة في ص35 غير مطابقة للشامل ولا تُستخدم.'
    p['conflict_note'] = '✅ محسوم من جدول الويكي الرسمي (عمرو، 2026-12-05): مكون الإنترنت ' + str(excl) + ' ج قبل الضريبة (يظهر في باقات Sonic بالصوت: ' + str(excl) + ' + صوت 40/50).'
    confirm(p)
    if pid == 'sonic-plus':
        p['features'] = ['سعة أساسية 500GB + سعة جيمنج وستريمنج 500GB تصل إلى 1,000GB (الإجمالي 1000GB يصل 1500GB)'] + [f for f in p['features'] if not f.startswith('سعة 1000')]

# ---------- 6) Conflicts registry ----------
RES = {
 'mix-prices-p54-p191': ('357.5 / 507.65 ج (ص191)', 'حُسم: جدول الويكي الرسمي (عمرو، 2026-12-05) يؤكد 357.5/507.65؛ قيم ص54 (357.15/507.15) قديمة.'),
 'conflict-14': ('357.5 / 507.65 ج', 'حُسم: جدول الويكي الرسمي (2026-12-05) يؤكد قيم ص96/ص191.'),
 'onehome-ultra3000-annual-math': ('10,312 ج شامل الضريبة (7200 دقيقة) و10,419 ج (45,000 دقيقة)', 'حُسم: جدول الويكي الرسمي (عمرو، 2026-12-05) يطبع 10,312/10,419؛ حساب المكونات 10,346 غير معتمد.'),
 'conflict-01': ('قيم جدول ص14 التفصيلي', 'حُسم: جدول الويكي الرسمي (عمرو، 2026-12-05) يطابق ص14 بالكامل؛ MAX السنوية حتى 200 ميجا وULTRA 18TB السنوية حتى 100 ميجا؛ قيم ص187 قديمة.'),
 'conflict-03': ('قيم ص55', 'حُسم: جدول الويكي الرسمي (عمرو، 2026-12-05) يطابق ص55 (32.86/98.58/150/214.29 ج بسعات 3000/9500/12000/20000 ميجا).'),
 'conflict-11': ('مكون الإنترنت 650/650/1400 ج قبل الضريبة', 'حُسم: مكونات جدول الويكي الرسمي (2026-12-05) في باقات Sonic بالصوت (650+40/50 و1400+40/50) تؤكد أن الشامل 741/1596 = ×1.14 من 650/1400؛ قيم 600/1200 في ص35 غير مطابقة.'),
}
for x in d['conflicts']:
    if x['id'] in RES:
        x['adopted'], x['resolution'] = RES[x['id']]
        x['status'] = 'resolved'
        L('REGISTRY resolved', x['id'])
    if x['id'] in ('conflict-04', 'conflict-20'):
        x['detail'] += ' جدول الويكي الرسمي (2026-12-05) يعيد طباعة نفس القيم — تبقى موثقة كما هي مطبوعة مع تأكيد السيستم الحي قبل التعاقد.'

d['meta']['wiki_adoption'] = 'جداول الويكي الرسمي (عمرو، 2026-12-05) معتمدة أسعارًا أكيدة لأنظمة WE Mix وWE OneHome وWE Air وWE Space وWE Sonic — ملف المطابقة: data/wiki-prices-20261205.json'

json.dump(d, open(BASE + 'data/merged-v4.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
open(BASE + 'data/wiki-reconcile-log.txt', 'w', encoding='utf-8').write('\n'.join(log))
print('DONE. log lines:', len(log))
