# Phase ح Benchmark Run — Measurement Baseline

- Generated: 2026-12-12T06:07:47.859Z
- Benchmark: v1.0.0, KB sha256 `48efd8318ffe2d30824f9b320cb1f00f0250b4ddd67d0db0edce3e712df125d8`
- Cases run: 1473 (tuning 1443; Holdout-overlap excluded 30)
- Engine: current worktree (pre-round-2 deterministic pipeline); measurement only, no tuning on Holdout.

## Per-layer metrics (tuning set)

| Layer | Metric | Result |
|---|---|---|
| Overall | Case pass (all required layers) | 53.92% (778/1443) |
| Intent | Intent Accuracy | 81.68% (1137/1392) |
| Entity | All slots correct | 88.5% (1277/1443) |
| Entity | service_line | 93.85% (900/959) |
| Entity | category | 67.59% (73/108) |
| Entity | payment_type | 92.53% (223/241) |
| Entity | system_id | 95.58% (605/633) |
| Entity | product_id | 82.59% (223/270) |
| Entity | operation | 87.5% (63/72) |
| Retrieval | Recall@3 | 56.67% (378/667) |
| Retrieval | Recall@5 | 62.22% (415/667) |
| Retrieval | Precision@3 (mean) | 0.5782 |
| Answer | Answer Correctness | 69.65% (1005/1443) |
| Numeric | Per-case | 91.56% (825/901) |
| Numeric | Per-number | 90.53% (1195/1320) |
| Code | Code Accuracy | 78.63% (92/117) |
| Grounded | Grounded Rate | 98.06% (1415/1443) |
| Abstention | Correct Abstention | 74.09% (163/220) |
| Abstention | False Abstention | 15.7% (192/1223) |

## Per-bucket (tuning set)

| Bucket | n | Pass | Intent | Entity | Recall@3 | Answer | Numeric(case) | Grounded |
|---|---:|---|---|---|---|---|---|---|
| codes_procedures | 169 | 42.6% (72/169) | 86.31% (145/168) | 87.57% (148/169) | 93.18% (82/88) | 50.3% (85/169) | 81.82% (18/22) | 98.22% (166/169) |
| comparisons | 111 | 31.53% (35/111) | 83.78% (93/111) | 79.28% (88/111) | 26.39% (19/72) | 61.26% (68/111) | 89.72% (96/107) | 100% (111/111) |
| context | 12 | 91.67% (11/12) | 100% (12/12) | 100% (12/12) | 0% (0/11) | 100% (12/12) | 100% (2/2) | 91.67% (11/12) |
| dialect_typos | 243 | 59.67% (145/243) | 86.78% (210/242) | 99.18% (241/243) | 0% (0/1) | 68.31% (166/243) | 96.67% (116/120) | 96.71% (235/243) |
| fixed | 340 | 50.59% (172/340) | 79.45% (259/326) | 91.76% (312/340) | 42.86% (63/147) | 67.65% (230/340) | 92.8% (219/236) | 95.88% (326/340) |
| gold_pay | 115 | 67.83% (78/115) | 85.09% (97/114) | 95.65% (110/115) | 94.03% (63/67) | 81.74% (94/115) | 98.72% (77/78) | 100% (115/115) |
| graph | 39 | 76.92% (30/39) | 97.44% (38/39) | 79.49% (31/39) | 45.95% (17/37) | 94.87% (37/39) | 100% (29/29) | 100% (39/39) |
| mobile | 222 | 53.15% (118/222) | 73.68% (140/190) | 83.33% (185/222) | 47.54% (58/122) | 78.38% (174/222) | 89.87% (142/158) | 99.55% (221/222) |
| prepaid_postpaid | 162 | 55.56% (90/162) | 72.5% (116/160) | 74.07% (120/162) | 64.04% (73/114) | 69.14% (112/162) | 84.06% (116/138) | 99.38% (161/162) |
| procedures | 19 | 89.47% (17/19) | 84.21% (16/19) | 100% (19/19) | 100% (1/1) | 89.47% (17/19) | 75% (3/4) | 100% (19/19) |
| recommendation | 11 | 90.91% (10/11) | 100% (11/11) | 100% (11/11) | 28.57% (2/7) | 90.91% (10/11) | 100% (7/7) | 100% (11/11) |

## Confusion — service line (expected × answered)

| expected \ answered | mobile | fixed | wallet | business | none |
|---|---:|---:|---:|---:|---:|
| mobile | 351 | 15 | 1 | 0 | 88 |
| fixed | 5 | 429 | 1 | 10 | 42 |
| wallet | 0 | 0 | 15 | 0 | 1 |
| business | 0 | 0 | 0 | 1 | 0 |

## Confusion — payment type (expected × answered)

| expected \ answered | prepaid | postpaid | none |
|---|---:|---:|---:|
| prepaid | 126 | 6 | 4 |
| postpaid | 5 | 98 | 2 |

## Failure attribution (first failing layer)

| Layer | Failures |
|---|---:|
| Intent | 252 |
| Abstention policy | 163 |
| Entity | 124 |
| Answer/Generation | 79 |
| Numeric/Code grounding | 24 |
| Ranking/Metric | 20 |
| Context | 3 |

## Top failure classes with examples

### Intent — 252 cases

- `BM-LEG-0023` «عندكو WE Air 105 Add-On Prepaid بقد ايه» — expected [], headline airaddon-23, pred intent recommend, type product
- `BM-LEG-0048` «العميل معاه 250 جنيه، إيه أقرب اختيار؟» — expected [], headline space-super-100, pred intent recommend, type comparison
- `BM-LEG-0049` «هاتلي باقة بـ300 جنيه حتى لو مش موجودة.» — expected [], headline space-super-150, pred intent recommend, type comparison

### Abstention policy — 163 cases

- `BM-LEG-0045` «عايز إنترنت للبيت في حدود 300 جنيه.» — expected ["space-super-150"], headline space-super-150, pred intent recommend, type comparison
- `BM-LEG-0047` «عايز باقة فاتورة مش كارت.» — expected [], headline air-post-290, pred intent recommend, type comparison
- `BM-LEG-0090` «عايز نت بيت في حدود 300 جنيه» — expected ["space-super-150"], headline space-super-150, pred intent recommend, type comparison

### Entity — 124 cases

- `BM-LEG-0046` «قارنلي بين باقة موبايل وباقة إنترنت منزلي.» — expected [], headline space-super-100, pred intent comparison, type comparison
- `BM-LEG-0061` «قولي باقات خواص وخدمات الخط الأرضي الإضافية» — expected ["feat-nonres-tracking"], headline feat-caller-id, pred intent list, type product
- `BM-LEG-0062` «قولي باقات خدمة المكالمات التسويقية من الخط الثابت» — expected ["commercial-name-fv"], headline cnam-marketing-fv, pred intent list, type product

### Answer/Generation — 79 cases

- `BM-LEG-0057` «قولي باقات WE أرضي منزلي» — expected [], headline ardy-40-m, pred intent list, type product
- `BM-LEG-0168` «سعر WE Space SUPER 250 / عايز إنترنت أكتر» — expected [], headline space-super-300, pred intent recommend, type product
- `BM-LEG-0173` «قارن نيترو 29 مع نيترو 58 مع نيترو 87» — expected [], headline nitro-29, pred intent comparison, type comparison

### Numeric/Code grounding — 24 cases

- `BM-LEG-0149` «اسرع نت بيت» — expected [], headline space-elite-3000, pred intent superlative, type product
- `BM-LEG-0236` «رسوم Patch Cord كام» — expected [], headline null, pred intent price, type abstain
- `BM-LEG-0243` «رسوم جهاز Set Top Box Q22E-E1301 كام» — expected [], headline null, pred intent price, type abstain

### Ranking/Metric — 20 cases

- `BM-FIX-0023` «ارخص موبايل ايه؟ / طب ارخص نت بيت؟» — expected ["space-super-100"], headline nitro-15, pred intent superlative, type product
- `BM-GLD-0037` «باقة Gold 600 فيها كام جيجا نت موبايل؟» — expected ["gold-home-600","gold-standalone-600"], headline gold-home-600, pred intent attribute, type product
- `BM-MOB-0099` «ايه اغلى باقة موبايل كارت؟» — expected ["mobileegypt-300"], headline nitro-675, pred intent superlative, type product

### Context — 3 cases

- `BM-LEG-0172` «سعر WE Space SUPER 250 / طيب إيه الفرق بينها وبين ميجا 250؟» — expected ["space-mega-250"], headline space-super-250, pred intent comparison, type comparison
- `BM-LEG-0456` «سعر WE OneHome Enterprise Postpaid 30MB 250GB كام؟ / وسعر WE Business Internet Nitro 58 كام؟» — expected [], headline biznitro-58, pred intent price, type product
- `BM-MOB-0056` «سعر Nitro 105 كام؟ / ودي فيها كام ميجا؟» — expected ["nitro-105"], headline space-mega-250, pred intent attribute, type product

## Meaning groups (strict: all phrasings pass)

| Meaning | n | Passed | Strict |
|---|---:|---:|---|
| M1-cheapest-mobile | 11 | 8 | FAIL |
| M10-context-switch-cheapest | 10 | 9 | FAIL |
| M11-fastest-home | 10 | 0 | FAIL |
| M12-biggest-home-quota | 11 | 6 | FAIL |
| M13-compare-super-200-250 | 11 | 8 | FAIL |
| M14-budget-home-500 | 11 | 0 | FAIL |
| M15-cheapest-home | 11 | 7 | FAIL |
| M16-priciest-home | 11 | 7 | FAIL |
| M17-biggest-mobile-quota | 11 | 5 | FAIL |
| M18-cheapest-per-gb-mobile | 11 | 2 | FAIL |
| M2-priciest-mobile-postpaid | 10 | 9 | FAIL |
| M3-price-gold-home-600 | 10 | 10 | PASS |
| M4-code-cancel-nitro | 10 | 8 | FAIL |
| M5-code-renew-club | 10 | 7 | FAIL |
| M6-recommend-mobile-data-100 | 10 | 4 | FAIL |
| M7-no-landline-cheapest | 10 | 3 | FAIL |
| M8-gf-sell-telephonet | 10 | 7 | FAIL |
| M9-fake-name-turbo | 10 | 0 | FAIL |

## RCA-20 subset

Pass: 70% (14/20)

| Case | Benchmark ID | Pass | Attribution | Headline | Expected |
|---|---|---|---|---|---|
| rca:RCA-01 | BM-MOB-0138 | PASS | — | — | [] |
| rca:RCA-02 | BM-BIL-0111 | PASS | — | gold-standalone-2300 | ["gold-standalone-2300"] |
| rca:RCA-03 | BM-FIX-0109 | PASS | — | space-super-100 | ["space-super-100"] |
| rca:RCA-04 | BM-MOB-0139 | PASS | — | nitro-15 | ["nitro-15"] |
| rca:RCA-05 | BM-BIL-0112 | PASS | — | air-post-290 | [] |
| rca:RCA-06 | BM-MOB-0140 | PASS | — | gold-home-2300 | ["gold-home-2300","gold-standalone-2300"] |
| rca:RCA-07 | BM-COD-0081 | FAIL | Intent | — | [] |
| rca:RCA-08 | BM-COD-0082 | PASS | — | — | [] |
| rca:RCA-09 | BM-FIX-0110 | FAIL | Numeric/Code grounding | space-elite-3000 | [] |
| rca:RCA-10 | BM-MOB-0141 | FAIL | Answer/Generation | — | [] |
| rca:RCA-11 | BM-FIX-0111 | PASS | — | air-post-290 | ["air-post-290"] |
| rca:RCA-12 | BM-BIL-0113 | FAIL | Answer/Generation | superkix-150 | ["superkix-150"] |
| rca:RCA-13 | BM-MOB-0142 | PASS | — | addon-game-on-40gb | ["airaddon-23"] |
| rca:RCA-14 | BM-FIX-0112 | PASS | — | space-super-250 | ["space-super-250"] |
| rca:RCA-15 | BM-MOB-0143 | FAIL | Ranking/Metric | — | ["nitro-15"] |
| rca:RCA-16 | BM-FIX-0113 | PASS | — | bizair-290 | ["bizair-290"] |
| rca:RCA-17 | BM-GLD-0062 | PASS | — | gold-home-600 | [] |
| rca:RCA-18 | BM-FIX-0114 | PASS | — | space-super-100 | ["space-super-100"] |
| rca:RCA-19 | BM-CMP-0044 | FAIL | Intent | onehome-a-super-2400 | ["onehome-a-super-2400"] |
| rca:RCA-20 | BM-FIX-0115 | PASS | — | — | [] |

## Holdout disclosure

30 Development cases share a normalized text with the frozen Holdout; they are excluded from all tuning metrics above and reported separately in benchmark-run.json (overlap_subset_metrics). Overlap-flag verification: {"holdout_cases":175,"overlap_cases":30,"flags_match":true}.
