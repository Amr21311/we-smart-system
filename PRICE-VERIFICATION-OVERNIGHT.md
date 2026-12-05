# إعادة التحقق من الأسعار مقابل ملف الشركة (PDF) — تقرير ليلي

> تقرير فحص فقط: لم يتم تعديل `data/merged-v4.json` ولم يتم أي نشر. المصدر: `data/pdf-pages/all.txt` (221 صفحة). التفاصيل الكاملة والأدلة في `data/price-verification-overnight.json`.

## الخلاصة بالأرقام

| البند | العدد |
|---|---|
| قيم أسعار مفحوصة (price_incl + price_excl) | 602 |
| موجودة على صفحة المصدر | 579 (منها 5 قيم صفرية لخدمات مجانية) |
| موجودة على صفحات أخرى فقط | 16 |
| غير موجودة حرفيًا | 7 (منها 5 محسوبة ضريبيًا بشكل صحيح من قيمة مطبوعة، و2 أخرى محسوبة وظهرت مصادفة على صفحات أخرى) |
| حقول أسعار ثانوية مفحوصة (setup/line/staff50/deposit/…) | 124 |
| قيم سعة/سرعة/دقائق مفحوصة في الأنظمة المستهدفة | 628 |
| ملاحظات أسعار (mismatches) | 60 |
| ملاحظات سعة/سرعة/دقائق | 7 |

**أهم نتيجة:** خطأ سعري واحد فقط من جهة البيانات: `onehome-mega-1500` السعر الشامل 2325.3 والصحيح من الملف 2325.60 (ص211/ص213). و6 باقات Sonic-OneHome سعتها المخزنة هي الحد الأقصى المضاعف بدل السعة الأساسية المضمونة. باقي الملاحظات تعارضات داخل ملف الشركة نفسه بين الصفحات التفصيلية والملخصات، والبيانات تتبع الصفحات التفصيلية في كل حالة عدا WE Mix حيث تتبع ملخص ص191 بانتظار تأكيد BSS.

## ملاحظات الأسعار

### خطأ في البيانات (data_wrong) — 1

| الباقة | الحقل | قيمة البيانات | الصفحة | الدليل |
|---|---|---|---|---|
| `onehome-mega-1500` WE OneHome MEGA 70 1500GB | price_incl | 2325.3 | p211 | p211 MEGA 1500GB row: "2,325.60 40) 2,040 صوت 2000 +إنترنت( 1500GB"; p213 repeats "2,325.60 ... 1500GB". VAT check: 2040 x 1.14 = 2325.60. Data 2325.3 appears on no page. |

### تعارض داخل ملف الشركة (pdf_conflict) — 50

| الباقة | الحقل | قيمة البيانات | الصفحة | الدليل |
|---|---|---|---|---|
| `mix-250` WE Mix 250 | price_incl | 357.5 | p54 | p54 detailed: "357.15 الاشتراك الشهري شامل الرسوم والضريبة" (WE Mix 250). Summary p191: "357.5"; poster p96: "357.5 الاشتراك الشهري شامل الرسوم والضريبة". Data keeps 357.5 (summary). |
| `mix-355` WE Mix 355 | price_incl | 507.65 | p54 | p54 detailed: "507.15 الاشتراك الشهري شامل الرسوم والضريبة" (WE Mix 355). Summary p191: "507.65"; poster p96: "507.65". Data keeps 507.65 (summary). |
| `gold-home-300` WE Gold Home 300 | price_incl | 383 | p36 | p36 detailed table + price matrix: "383 السعر شامل الضريبة" and matrix row "150جيجا سوبر ... 383". Summary p190: "282.5 السعر شامل الضريبة" and matrix "150جيجا سوبر ... 282.5". Poster p96 agrees with p36 (383). |
| `superkix-69` Super Kix 69 | line_price_incl | 165.43 | p60 | p60 detailed line-price row: "281.14 238.28 206.85 165.42 141.14 119.71 108.28 سعر الخط بالضريبة". Poster p95 same row: "281.14 238.28 206.85 165.43 141.14 119.71 108.28". Data keeps 165.43 (p95). |
| `tazbeet-46` New Tazbeet 46 | price_incl | 66.34 | p61 | p61 detailed subscription row: "236.34 150.62 83.48 66.34 اشترك الباقة شهريا بالضريبة" (this tier 66.34). Summary p81: "235.71 150 82.85 65.71 الاشتراك بالضريبة" (this tier 65.71). Data keeps p61. |
| `tazbeet-58` New Tazbeet 58 | price_incl | 83.48 | p61 | p61 detailed subscription row: "236.34 150.62 83.48 66.34 اشترك الباقة شهريا بالضريبة" (this tier 83.48). Summary p81: "235.71 150 82.85 65.71 الاشتراك بالضريبة" (this tier 82.85). Data keeps p61. |
| `tazbeet-105` New Tazbeet 105 | price_incl | 150.62 | p61 | p61 detailed subscription row: "236.34 150.62 83.48 66.34 اشترك الباقة شهريا بالضريبة" (this tier 150.62). Summary p81: "235.71 150 82.85 65.71 الاشتراك بالضريبة" (this tier 150). Data keeps p61. |
| `tazbeet-165` New Tazbeet 165 | price_incl | 236.34 | p61 | p61 detailed subscription row: "236.34 150.62 83.48 66.34 اشترك الباقة شهريا بالضريبة" (this tier 236.34). Summary p81: "235.71 150 82.85 65.71 الاشتراك بالضريبة" (this tier 235.71). Data keeps p61. |
| `club-37` WE Club 37 | price_incl | 52.86 | p62 | p62 detailed: "214.29 140 82.86 52.86 اشترك الباقة شهريا بالضريبة" (this tier 52.86). Poster p95 WE CLUB row: "214.91 140.62 83.86 53.48" (this tier 53.48). Summary p81: "214.29 140 82.85 52.85" (this tier 52.85). Data keeps p62. |
| `club-58` WE Club 58 | price_incl | 82.86 | p62 | p62 detailed: "214.29 140 82.86 52.86 اشترك الباقة شهريا بالضريبة" (this tier 82.86). Poster p95 WE CLUB row: "214.91 140.62 83.86 53.48" (this tier 83.86). Summary p81: "214.29 140 82.85 52.85" (this tier 82.85). Data keeps p62. |
| `club-98` WE Club 98 | price_incl | 140 | p62 | p62 detailed: "214.29 140 82.86 52.86 اشترك الباقة شهريا بالضريبة" (this tier 140). Poster p95 WE CLUB row: "214.91 140.62 83.86 53.48" (this tier 140.62). Summary p81: "214.29 140 82.85 52.85" (this tier 140). Data keeps p62. |
| `club-150` WE Club 150 | price_incl | 214.29 | p62 | p62 detailed: "214.29 140 82.86 52.86 اشترك الباقة شهريا بالضريبة" (this tier 214.29). Poster p95 WE CLUB row: "214.91 140.62 83.86 53.48" (this tier 214.91). Summary p81: "214.29 140 82.85 52.85" (this tier 214.29). Data keeps p62. |
| `airaddon-23` WE Air 23 Add-On Prepaid | price_excl | 23 | p55 | p55 detailed add-on rows: "32.86/23/3000, 98.58/69/9.500, 150/105/12.000, 214.29/150/20.000" (incl/excl/MB); p204 repeats the p55 set ("WE Air 3 GBs 23/32.86 ... 20 GBs 150/214.29"). Summary p192 lists older tiers: "28.57/20/3000, 85.71/60/… |
| `airaddon-23` WE Air 23 Add-On Prepaid | price_incl | 32.86 | p55 | p55 detailed add-on rows: "32.86/23/3000, 98.58/69/9.500, 150/105/12.000, 214.29/150/20.000" (incl/excl/MB); p204 repeats the p55 set ("WE Air 3 GBs 23/32.86 ... 20 GBs 150/214.29"). Summary p192 lists older tiers: "28.57/20/3000, 85.71/60/… |
| `airaddon-69` WE Air 69 Add-On Prepaid | price_excl | 69 | p55 | p55 detailed add-on rows: "32.86/23/3000, 98.58/69/9.500, 150/105/12.000, 214.29/150/20.000" (incl/excl/MB); p204 repeats the p55 set ("WE Air 3 GBs 23/32.86 ... 20 GBs 150/214.29"). Summary p192 lists older tiers: "28.57/20/3000, 85.71/60/… |
| `airaddon-69` WE Air 69 Add-On Prepaid | price_incl | 98.58 | p55 | p55 detailed add-on rows: "32.86/23/3000, 98.58/69/9.500, 150/105/12.000, 214.29/150/20.000" (incl/excl/MB); p204 repeats the p55 set ("WE Air 3 GBs 23/32.86 ... 20 GBs 150/214.29"). Summary p192 lists older tiers: "28.57/20/3000, 85.71/60/… |
| `airaddon-105` WE Air 105 Add-On Prepaid | price_excl | 105 | p55 | p55 detailed add-on rows: "32.86/23/3000, 98.58/69/9.500, 150/105/12.000, 214.29/150/20.000" (incl/excl/MB); p204 repeats the p55 set ("WE Air 3 GBs 23/32.86 ... 20 GBs 150/214.29"). Summary p192 lists older tiers: "28.57/20/3000, 85.71/60/… |
| `airaddon-105` WE Air 105 Add-On Prepaid | price_incl | 150 | p55 | p55 detailed add-on rows: "32.86/23/3000, 98.58/69/9.500, 150/105/12.000, 214.29/150/20.000" (incl/excl/MB); p204 repeats the p55 set ("WE Air 3 GBs 23/32.86 ... 20 GBs 150/214.29"). Summary p192 lists older tiers: "28.57/20/3000, 85.71/60/… |
| `airaddon-150` WE Air 150 Add-On Prepaid | price_excl | 150 | p55 | p55 detailed add-on rows: "32.86/23/3000, 98.58/69/9.500, 150/105/12.000, 214.29/150/20.000" (incl/excl/MB); p204 repeats the p55 set ("WE Air 3 GBs 23/32.86 ... 20 GBs 150/214.29"). Summary p192 lists older tiers: "28.57/20/3000, 85.71/60/… |
| `airaddon-150` WE Air 150 Add-On Prepaid | price_incl | 214.29 | p55 | p55 detailed add-on rows: "32.86/23/3000, 98.58/69/9.500, 150/105/12.000, 214.29/150/20.000" (incl/excl/MB); p204 repeats the p55 set ("WE Air 3 GBs 23/32.86 ... 20 GBs 150/214.29"). Summary p192 lists older tiers: "28.57/20/3000, 85.71/60/… |
| `mixplus-400` WE Mix Plus 400 | price_excl | 591.89 | p204 | p204 table: excl row "591.89 / 519.20 / 454.20 / 384.20" and incl row "802.70 / 591.89 / 517.79 / 437.99" for Mix Plus 400/250/200/150. Tiers 150-250 satisfy incl = excl x 1.14 exactly; tier 400 gives 591.89 x 1.14 = 674.75, not 802.70 (rat… |
| `feat-nonres-callerid` غير منزلي — إظهار رقم الطالب | price_excl_monthly | 4 | p6 | p6 monthly-fee table (excl VAT) prints 4 EGP for this service (e.g. "غير منزلي-تتبع 1.67جنيه", "غير منزلي-اظهار رقم الطالب 4جنيه", "غير منزلي -انتظار 2جنيه", "غير منزلي -مؤتمر 4جنيه", "سمارت بيزنس شهري 10جنيه", "غير منزلي -العاكس القطبي 8.3… |
| `feat-nonres-tracking` غير منزلي — تتبع | price_excl_monthly | 1.67 | p6 | p6 monthly-fee table (excl VAT) prints 1.67 EGP for this service (e.g. "غير منزلي-تتبع 1.67جنيه", "غير منزلي-اظهار رقم الطالب 4جنيه", "غير منزلي -انتظار 2جنيه", "غير منزلي -مؤتمر 4جنيه", "سمارت بيزنس شهري 10جنيه", "غير منزلي -العاكس القطبي … |
| `feat-nonres-waiting` غير منزلي — انتظار | price_excl_monthly | 2 | p6 | p6 monthly-fee table (excl VAT) prints 2 EGP for this service (e.g. "غير منزلي-تتبع 1.67جنيه", "غير منزلي-اظهار رقم الطالب 4جنيه", "غير منزلي -انتظار 2جنيه", "غير منزلي -مؤتمر 4جنيه", "سمارت بيزنس شهري 10جنيه", "غير منزلي -العاكس القطبي 8.3… |
| `feat-nonres-conference` غير منزلي — مؤتمر | price_excl_monthly | 4 | p6 | p6 monthly-fee table (excl VAT) prints 4 EGP for this service (e.g. "غير منزلي-تتبع 1.67جنيه", "غير منزلي-اظهار رقم الطالب 4جنيه", "غير منزلي -انتظار 2جنيه", "غير منزلي -مؤتمر 4جنيه", "سمارت بيزنس شهري 10جنيه", "غير منزلي -العاكس القطبي 8.3… |
| `feat-nonres-codeblock` غير منزلي — المانع الكودي | price_excl_monthly | 2 | p6 | p6 monthly-fee table (excl VAT) prints 2 EGP for this service (e.g. "غير منزلي-تتبع 1.67جنيه", "غير منزلي-اظهار رقم الطالب 4جنيه", "غير منزلي -انتظار 2جنيه", "غير منزلي -مؤتمر 4جنيه", "سمارت بيزنس شهري 10جنيه", "غير منزلي -العاكس القطبي 8.3… |
| `feat-smart-business` سمارت بيزنس شهري | price_excl_monthly | 10 | p6 | p6 monthly-fee table (excl VAT) prints 10 EGP for this service (e.g. "غير منزلي-تتبع 1.67جنيه", "غير منزلي-اظهار رقم الطالب 4جنيه", "غير منزلي -انتظار 2جنيه", "غير منزلي -مؤتمر 4جنيه", "سمارت بيزنس شهري 10جنيه", "غير منزلي -العاكس القطبي 8.… |
| `feat-nonres-polarity` غير منزلي — العاكس القطبي | price_excl_monthly | 8.33 | p6 | p6 monthly-fee table (excl VAT) prints 8.33 EGP for this service (e.g. "غير منزلي-تتبع 1.67جنيه", "غير منزلي-اظهار رقم الطالب 4جنيه", "غير منزلي -انتظار 2جنيه", "غير منزلي -مؤتمر 4جنيه", "سمارت بيزنس شهري 10جنيه", "غير منزلي -العاكس القطبي … |
| `feat-keep-connected-4` استمر على اتصال 4 | price_excl_monthly | 90 | p6 | p6 monthly-fee table (excl VAT) prints 90 EGP for this service (e.g. "غير منزلي-تتبع 1.67جنيه", "غير منزلي-اظهار رقم الطالب 4جنيه", "غير منزلي -انتظار 2جنيه", "غير منزلي -مؤتمر 4جنيه", "سمارت بيزنس شهري 10جنيه", "غير منزلي -العاكس القطبي 8.… |
| `feat-keep-connected-5` استمر على اتصال 5 | price_excl_monthly | 75 | p6 | p6 monthly-fee table (excl VAT) prints 75 EGP for this service (e.g. "غير منزلي-تتبع 1.67جنيه", "غير منزلي-اظهار رقم الطالب 4جنيه", "غير منزلي -انتظار 2جنيه", "غير منزلي -مؤتمر 4جنيه", "سمارت بيزنس شهري 10جنيه", "غير منزلي -العاكس القطبي 8.… |
| `space-a-super-3000` SUPER 3000GB سنوي | price_excl | 4345 | p14 | p14 detailed annual table (incl/excl/quota): "4953.30 / 4345 / 3 TB". Summary p187 annual block: excl 3960 / incl 4514.4 / 3000 GB. Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7398.60/3TB, 26790/18TB p… |
| `space-a-super-3000` SUPER 3000GB سنوي | price_incl | 4953.3 | p14 | p14 detailed annual table (incl/excl/quota): "4953.30 / 4345 / 3 TB". Summary p187 annual block: excl 3960 / incl 4514.4 / 3000 GB. Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7398.60/3TB, 26790/18TB p… |
| `space-a-super-4800` SUPER 4800GB سنوي | price_excl | 6380 | p14 | p14 detailed annual table (incl/excl/quota): "7273.20 / 6380 / 4800GB". Summary p187 annual block: excl 6270 / incl 7147.8 / 4800 GB. Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7398.60/3TB, 26790/18TB… |
| `space-a-super-4800` SUPER 4800GB سنوي | price_incl | 7273.2 | p14 | p14 detailed annual table (incl/excl/quota): "7273.20 / 6380 / 4800GB". Summary p187 annual block: excl 6270 / incl 7147.8 / 4800 GB. Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7398.60/3TB, 26790/18TB… |
| `space-a-super-9000` SUPER 9000GB سنوي | price_excl | 9715 | p14 | p14 detailed annual table (incl/excl/quota): "11075.10 / 9715 / 9 TB". Summary p187 annual block: excl 8925 / incl 10174.5 / 9000 GB. Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7398.60/3TB, 26790/18TB… |
| `space-a-super-9000` SUPER 9000GB سنوي | price_incl | 11075.1 | p14 | p14 detailed annual table (incl/excl/quota): "11075.10 / 9715 / 9 TB". Summary p187 annual block: excl 8925 / incl 10174.5 / 9000 GB. Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7398.60/3TB, 26790/18TB… |
| `space-a-super-18000` SUPER 18000GB سنوي | price_excl | 16500 | p14 | p14 detailed annual table (incl/excl/quota): "18810 / 16500 / 18 TB". Summary p187 annual block: excl 13600 / incl 15504 / 18 TB. Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7398.60/3TB, 26790/18TB pre… |
| `space-a-super-18000` SUPER 18000GB سنوي | price_incl | 18810 | p14 | p14 detailed annual table (incl/excl/quota): "18810 / 16500 / 18 TB". Summary p187 annual block: excl 13600 / incl 15504 / 18 TB. Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7398.60/3TB, 26790/18TB pre… |
| `space-a-mega-3000` MEGA 3000GB سنوي | price_excl | 6490 | p14 | p14 detailed annual table (incl/excl/quota): "7398.60 / 6490 / 3 TB". Summary p187 annual block: excl 5830 / incl 6646.2 / 3000 GB. Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7398.60/3TB, 26790/18TB p… |
| `space-a-mega-3000` MEGA 3000GB سنوي | price_incl | 7398.6 | p14 | p14 detailed annual table (incl/excl/quota): "7398.60 / 6490 / 3 TB". Summary p187 annual block: excl 5830 / incl 6646.2 / 3000 GB. Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7398.60/3TB, 26790/18TB p… |
| `space-a-mega-9000` MEGA 9000GB سنوي | price_excl | 12340 | p14 | p14 detailed annual table (incl/excl/quota): "14067.60 / 12340 / 9 TB". Summary p187 annual block: excl 10920 / incl 12448.8 / 9000 GB. Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7398.60/3TB, 26790/18… |
| `space-a-mega-9000` MEGA 9000GB سنوي | price_incl | 14067.6 | p14 | p14 detailed annual table (incl/excl/quota): "14067.60 / 12340 / 9 TB". Summary p187 annual block: excl 10920 / incl 12448.8 / 9000 GB. Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7398.60/3TB, 26790/18… |
| `space-a-mega-18000` MEGA 18000GB سنوي | price_excl | 20000 | p14 | p14 detailed annual table (incl/excl/quota): "22800 / 20000 / 18 TB". Summary p187 annual block: excl 15600 / incl 17784 / 18 TB. Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7398.60/3TB, 26790/18TB pre… |
| `space-a-mega-18000` MEGA 18000GB سنوي | price_incl | 22800 | p14 | p14 detailed annual table (incl/excl/quota): "22800 / 20000 / 18 TB". Summary p187 annual block: excl 15600 / incl 17784 / 18 TB. Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7398.60/3TB, 26790/18TB pre… |
| `space-a-max-3000` MAX 3000GB سنوي | price_excl | 8635 | p14 | p14 detailed annual table (incl/excl/quota): "9843.90 / 8635 / 3 TB". Summary p187 annual block: excl 7700 / incl 8778 / 3000 GB (listed Ultra 100). Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7398.60/… |
| `space-a-max-3000` MAX 3000GB سنوي | price_incl | 9843.9 | p14 | p14 detailed annual table (incl/excl/quota): "9843.90 / 8635 / 3 TB". Summary p187 annual block: excl 7700 / incl 8778 / 3000 GB (listed Ultra 100). Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7398.60/… |
| `space-a-max-9000` MAX 9000GB سنوي | price_excl | 14965 | p14 | p14 detailed annual table (incl/excl/quota): "17060.10 / 14965 / 9 TB". Summary p187 annual block: excl 12915 / incl 14723.10 / 9000 GB (listed Ultra 100). Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7… |
| `space-a-max-9000` MAX 9000GB سنوي | price_incl | 17060.1 | p14 | p14 detailed annual table (incl/excl/quota): "17060.10 / 14965 / 9 TB". Summary p187 annual block: excl 12915 / incl 14723.10 / 9000 GB (listed Ultra 100). Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7… |
| `space-a-ultra-18000` ULTRA 18000GB سنوي | price_excl | 23500 | p14 | p14 detailed annual table (incl/excl/quota): "26790 / 23500 / 18 TB". Summary p187 annual block: excl 17600 / incl 20064 / 18 TB (listed Max 200). Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7398.60/3T… |
| `space-a-ultra-18000` ULTRA 18000GB سنوي | price_incl | 26790 | p14 | p14 detailed annual table (incl/excl/quota): "26790 / 23500 / 18 TB". Summary p187 annual block: excl 17600 / incl 20064 / 18 TB (listed Max 200). Poster p95 annual block agrees with p14 (7273.20/4800GB, 11075.10/9TB, 18810/18TB, 7398.60/3T… |

### غير موجود/غير قابل للتحقق من النص (not_found) — 9

| الباقة | الحقل | قيمة البيانات | الصفحة | الدليل |
|---|---|---|---|---|
| `life-fmc-950` FMC WE LIFE 950 (قديمة) | price_incl | 956.0 | p20 | Source page p20 has no extractable text in all.txt (66 chars, header only — image page); 956 appears on no page. Data notes cite a BSS naming example "950_2 = 956.00 جنيه/شهر" and mark the price for live-system confirmation (grandfather FMC… |
| `feat-silver` الباقة الفضية | price_excl | 5 | p116 | Source page p116 has zero extractable text in all.txt (image page); the value's appearances on other pages are coincidental small-number hits. System conditions record p116 residential feature pricing (waiting/conference/code-blocker/do-not… |
| `feat-fav-number` الرقم المفضل | price_excl | 10 | p116 | Source page p116 has zero extractable text in all.txt (image page); the value's appearances on other pages are coincidental small-number hits. System conditions record p116 residential feature pricing (waiting/conference/code-blocker/do-not… |
| `feat-intl-premium` باقة الدولي المميزة | price_excl | 3 | p117 | Source page p117 has zero extractable text in all.txt (image page); the value's appearances on other pages are coincidental small-number hits. System conditions record p116 residential feature pricing (waiting/conference/code-blocker/do-not… |
| `email-35` حساب بريد 35 جنيه | price_incl | 35 | p160 | Source page p160 has zero extractable text in all.txt (image page); appearances of the round value on other pages are coincidental. Whether the printed email-account prices are incl or excl VAT cannot be determined from the text dump. |
| `email-150` حساب بريد 150 جنيه | price_incl | 150 | p160 | Source page p160 has zero extractable text in all.txt (image page); appearances of the round value on other pages are coincidental. Whether the printed email-account prices are incl or excl VAT cannot be determined from the text dump. |
| `email-500` حساب بريد 500 جنيه | price_incl | 500 | p160 | Source page p160 has zero extractable text in all.txt (image page); appearances of the round value on other pages are coincidental. Whether the printed email-account prices are incl or excl VAT cannot be determined from the text dump. |
| `email-750` حساب بريد 750 جنيه | price_incl | 750 | p160 | Source page p160 has zero extractable text in all.txt (image page); appearances of the round value on other pages are coincidental. Whether the printed email-account prices are incl or excl VAT cannot be determined from the text dump. |
| `email-1000` حساب بريد 1000 جنيه | price_incl | 1000 | p160 | Source page p160 has zero extractable text in all.txt (image page); appearances of the round value on other pages are coincidental. Whether the printed email-account prices are incl or excl VAT cannot be determined from the text dump. |

## ملاحظات السعة / السرعة / الدقائق

تم فحص كل باقة في: WE Gold (Home + Standalone)، WE Space، WE Life، WE OneHome، Nitro / Nitro X / Nitro Extra، WE Air، WE Sonic، WE Mix، Super Kix، WE Ardy (منزلي + أعمال) — سعة وسرعة ودقائق مقابل جداول الصفحات. كل القيم مطابقة للجداول التفصيلية باستثناء ما يلي:

| الباقة | الحقل | قيمة البيانات | الصفحة | الدليل |
|---|---|---|---|---|
| `life-375` WE Life 375 | quota_gb | 200 | p16 | p16 download-capacity row: "جيجابايت200" for Life 375 with a separate streaming row "جيجابايت20" (200 base + 20 streaming). p96 capacity row: "220جيجابايت"; p188 capacity row: "220". Data quota_gb=200 (base) with streaming_rg_gb=20 stored s… |
| `sonic-oh-gamerz-voice40` WE Sonic GAMERZ + خط أرضي (صوت 40) | quota_gb | 500 | p212 | p212 Sonic-OneHome detail: "سعة أساسية 250 جيجا + سعة جيمنج 125 جيجا تصل إلى 250" / "سعة أساسية 200 جيجا + سعة ستريمنج 150 جيجا تصل إلى 300" / "سعة أساسية 500 جيجا + سعة جيمنج وستريمنج 500 جيجا تصل إلى 1,000" — guaranteed base total for thi… |
| `sonic-oh-streamerz-voice40` WE Sonic STREAMERZ + خط أرضي (صوت 40) | quota_gb | 500 | p212 | p212 Sonic-OneHome detail: "سعة أساسية 250 جيجا + سعة جيمنج 125 جيجا تصل إلى 250" / "سعة أساسية 200 جيجا + سعة ستريمنج 150 جيجا تصل إلى 300" / "سعة أساسية 500 جيجا + سعة جيمنج وستريمنج 500 جيجا تصل إلى 1,000" — guaranteed base total for thi… |
| `sonic-oh-plus-voice40` WE Sonic PLUS + خط أرضي (صوت 40) | quota_gb | 1500 | p212 | p212 Sonic-OneHome detail: "سعة أساسية 250 جيجا + سعة جيمنج 125 جيجا تصل إلى 250" / "سعة أساسية 200 جيجا + سعة ستريمنج 150 جيجا تصل إلى 300" / "سعة أساسية 500 جيجا + سعة جيمنج وستريمنج 500 جيجا تصل إلى 1,000" — guaranteed base total for thi… |
| `sonic-oh-gamerz-voice50` WE Sonic GAMERZ + خط أرضي (صوت 50) | quota_gb | 500 | p212 | p212 Sonic-OneHome detail: "سعة أساسية 250 جيجا + سعة جيمنج 125 جيجا تصل إلى 250" / "سعة أساسية 200 جيجا + سعة ستريمنج 150 جيجا تصل إلى 300" / "سعة أساسية 500 جيجا + سعة جيمنج وستريمنج 500 جيجا تصل إلى 1,000" — guaranteed base total for thi… |
| `sonic-oh-streamerz-voice50` WE Sonic STREAMERZ + خط أرضي (صوت 50) | quota_gb | 500 | p212 | p212 Sonic-OneHome detail: "سعة أساسية 250 جيجا + سعة جيمنج 125 جيجا تصل إلى 250" / "سعة أساسية 200 جيجا + سعة ستريمنج 150 جيجا تصل إلى 300" / "سعة أساسية 500 جيجا + سعة جيمنج وستريمنج 500 جيجا تصل إلى 1,000" — guaranteed base total for thi… |
| `sonic-oh-plus-voice50` WE Sonic PLUS + خط أرضي (صوت 50) | quota_gb | 1500 | p212 | p212 Sonic-OneHome detail: "سعة أساسية 250 جيجا + سعة جيمنج 125 جيجا تصل إلى 250" / "سعة أساسية 200 جيجا + سعة ستريمنج 150 جيجا تصل إلى 300" / "سعة أساسية 500 جيجا + سعة جيمنج وستريمنج 500 جيجا تصل إلى 1,000" — guaranteed base total for thi… |

## فحوصات الحساب (ضريبة / مكونات / دفع أول / سنوي مقابل شهري)

- **VAT: price_incl vs price_excl x 1.14** — 84 exact (<=0.05), 36 PDF integer-rounded, 14 prepaid gross-up ceil(excl/0.7), 7 gross-up + 0.62 stamp, 77 PDF-printed fee-inclusive, 1 unexplained
- **OneHome: price_excl = internet_component + voice_component; incl ~= excl x 1.14 (annual integer-rounded)** — FAIL 38
- **Sonic: quota_total = main + gaming + streaming; total_max with doubled bonuses** — PASS
- **Mix: base_minutes_total = unit-based + normal** — PASS
- **Ardy: setup_incl - price_incl (contract+order fee component) and period scaling** — PDF-printed values; see detail
- **First payment: line_price_incl - price_incl (new-line add-on)** — See detail
- **Space annual: quota = 12x monthly tier; annual price vs monthly x12** — Quotas all = 12x monthly tier; annual prices carry discounts except SUPER 1800/2400 (= monthly x12)
- **Gold Home price matrix increments (p36)** — PASS — 300 column increments match 600 column, confirming 383 base; p190 282.5 breaks the sequence
- **Installments: DEX D1005 (p3), MiFi/Wingle (p67), WE Air routers (p55)** — DEX/MiFi totals reconcile; PDF prints two slips (see detail); Air MF296R PDF math error confirmed, data stores no MF296R installment values
- **Life: quota_gb (p16 base row) + streaming_rg_gb; incl vs VAT** — Base+streaming totals: 220/290/450/640/950/1150/2200; only 375 total (220) is printed as quota on p96/p188
- **WE Air: prepaid incl = ceil(excl/0.7); postpaid incl PDF-printed** — PASS vs PDF p55; te.eg package-only prices differ (awaiting Amr BSS — not resolved here)
- **WE Mix Plus ratios (p204)** — Tiers 150/200/250 exact VAT; tier 400 internally inconsistent (see mismatches)
- **Prepaid stamp analysis: Super Kix / New Tazbeet / WE Club / Nitro / Nitro X+Extra / WE Air prepaid** — Uniform formulas confirmed; stamp treatment is the p61/p62 vs p81/p95 conflict axis
- **Sonic incl composition (p35) and Ardy Business ratios (p4)** — PDF-printed; data faithful — BSS confirmation items already in registry
- **FV features: auto-transfer and Baqty math (p6 vs p209)** — pdf_conflict (see mismatches); Baqty discount math consistent
- **WE Air router installments (p55): B320-923 and MF296R** — PDF installment table contains shifted values; data stores cash prices only — no data impact

## ما يحتاج تأكيد BSS قبل البيع (قائمة عملية)

1. **تصحيح بيانات (خطأ مؤكد من الملف):** `onehome-mega-1500` شامل 2325.60 بدل 2325.3؛ سعات Sonic-OneHome الأساسية 375/350/1000 بدل 500/500/1500 (مع حقول حد أقصى).
2. **تعارضات ملف مفتوحة:** WE Mix (357.15/507.15 ص54 مقابل 357.5/507.65 ص191 — البيانات على أرقام الملخص بانتظار BSS)؛ أسعار Space السنوية (البيانات على ص14 المدعومة بص95 وص211)؛ إضافات WE Air (ص55 مقابل ص192)؛ New Tazbeet وWE Club (دمغة 0.62 بين التفصيلي والملخص/الملصق)؛ Mix Plus 400 (591.89/802.70)؛ خواص الخط الأرضي غير المنزلي (ص6 مقابل ص9/ص209).
3. **شذوذ حسابي في الملف:** OneHome ULTRA 3000 سنوي شامل مطبوع 10312 بينما حساب المكونات يعطي 10346 — البيانات تنقل المطبوع، يُؤكد من BSS. أقساط راوترات WE Air (MF296R/B320) فيها قيم منقولة خطأ في جدول ص55 — البيانات لا تخزن أقساطًا فلا تأثر.
4. **غير قابل للتحقق من النص (صفحات صور):** أسعار حسابات البريد ص160، ثلاث خواص ص116/117، سعر FMC Life 950 القديم ص20 — تحتاج مراجعة بصرية لصور الصفحات.
5. **محسوم:** WE Gold Home 300 = 383 مؤكد BSS (رقم 282.5 في ص190 خاطئ) — لا إجراء. WE Air مقابل te.eg ما زال بانتظار حقيقة BSS كما هو مقرر.
6. **تحسينات توثيق مقترحة (بدون تغيير أسعار):** إعادة صياغة تنبيه تعارض Space MAX 6000 (الأسعار متفقة، اختلاف تصنيف فقط) وتصحيح وصف Ultra 18000؛ إضافة speed_mbps لباقة Sa7el الشهرية؛ تصحيح source_page لباقات Grandfather Control إلى 72. (حقول تقسيم دقائق OneHome صوت 50 الرقمية أضيفت أثناء الفحص بواسطة مرور سلامة البيانات وتم التحقق منها.)

## منهجية وحدود الفحص

- التطبيع: أرقام عربية مشرقية/مغربية → لاتينية، إزالة فواصل الآلاف (فاصلة ونقطة مثل 9.500)، معالجة .00 بالمقارنة العددية، تحويل TB→GB ×1000.
- «موجود» = ظهور عددي دقيق على صفحة المصدر أو أي صفحة؛ القيم المحسوبة ضريبيًا من قيمة مطبوعة (شامل = غير شامل ×1.14 أو gross-up مسبق الدفع ÷0.7) مصنفة منفصلة وليست أخطاء.
- الأنظمة المستهدفة فُحصت صفًا بصف مقابل الجداول؛ عناوين سرعات Space في ص14 غائبة من النص المستخرج فتم تأكيد السرعات من ص187 وص213. الصفحات 9/20/116/117/160/209 صور بلا نص قابل للاستخراج.
- وجود رقم صغير (<100) على صفحة دليل ضعيف وحده؛ لذلك اعتمد الفحص للأنظمة المستهدفة على مطابقة الصفوف، ولغيرها على الحضور + اتساق الضريبة والمكونات.

## ملخص لكل نظام

| النظام | باقات | قيم أسعار | على المصدر | صفحات أخرى | غير موجود |
|---|---|---|---|---|---|
| we-ardy-home | 9 | 18 | 18 | 0 | 0 |
| we-ardy-business | 6 | 12 | 12 | 0 | 0 |
| we-extra-minutes | 4 | 8 | 4 | 2 | 2 |
| we-extra-addons | 5 | 10 | 10 | 0 | 0 |
| fv-features | 27 | 7 | 4 | 3 | 0 |
| fv-marketing-calls | 3 | 3 | 3 | 0 | 0 |
| dex-cordless-d1005 | 1 | 1 | 1 | 0 | 0 |
| we-space | 35 | 70 | 70 | 0 | 0 |
| we-life | 13 | 15 | 14 | 0 | 1 |
| we-sonic | 3 | 6 | 6 | 0 | 0 |
| we-onehome | 73 | 146 | 145 | 0 | 1 |
| telephonet | 3 | 6 | 4 | 0 | 2 |
| we-air | 16 | 32 | 32 | 0 | 0 |
| we-business-air | 11 | 11 | 11 | 0 | 0 |
| internet-addons | 12 | 21 | 21 | 0 | 0 |
| routers-cpe | 15 | 16 | 15 | 0 | 1 |
| onehome-enterprise | 27 | 54 | 54 | 0 | 0 |
| we-mix-plus | 4 | 8 | 8 | 0 | 0 |
| mifi-devices | 4 | 4 | 4 | 0 | 0 |
| we-gold | 12 | 12 | 12 | 0 | 0 |
| indigo-open | 5 | 5 | 5 | 0 | 0 |
| indigo-cl | 2 | 2 | 2 | 0 | 0 |
| indigo-plus | 5 | 5 | 5 | 0 | 0 |
| indigo-home | 5 | 5 | 5 | 0 | 0 |
| super-kix | 7 | 14 | 14 | 0 | 0 |
| new-kix | 5 | 5 | 5 | 0 | 0 |
| old-kix | 5 | 5 | 5 | 0 | 0 |
| tazbeet-new | 4 | 4 | 4 | 0 | 0 |
| tazbeet-old | 8 | 8 | 4 | 4 | 0 |
| we-club | 8 | 6 | 6 | 0 | 0 |
| ahlawy | 2 | 2 | 2 | 0 | 0 |
| mobile-egypt | 2 | 2 | 2 | 0 | 0 |
| nitro | 7 | 7 | 7 | 0 | 0 |
| nitro-x | 2 | 4 | 4 | 0 | 0 |
| nitro-extra | 6 | 12 | 12 | 0 | 0 |
| we-mix | 2 | 2 | 0 | 2 | 0 |
| we-business-value | 6 | 6 | 6 | 0 | 0 |
| we-business | 5 | 5 | 5 | 0 | 0 |
| we-business-prepaid | 4 | 4 | 4 | 0 | 0 |
| we-business-internet | 8 | 7 | 7 | 0 | 0 |
| we-business-sms | 18 | 18 | 18 | 0 | 0 |
| agda3-shahna | 5 | 5 | 5 | 0 | 0 |
| recharge-services | 2 | 4 | 4 | 0 | 0 |
| email-accounts | 5 | 5 | 0 | 5 | 0 |

*أُنتج آليًا بواسطة `data/verify_prices_overnight.py` مع تحكيم يدوي صفًا بصف؛ الأدلة الكاملة في JSON.*
