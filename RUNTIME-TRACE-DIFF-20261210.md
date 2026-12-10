# Runtime Trace Diff — Before (135156) vs After (143446)

Before: live js/min/chat.js bytes of build wesmart-20261210135156 (round-1 publish gap: min/chat.js stale). After: live js/min/chat.js + js/min/query-core.js bytes of build wesmart-20261210143446 (min-parity enforced). Same 12 questions, same harness (tests/trace-capture.js). Device ground truth: Amr phone 15:36–15:39 EET all PASS.

| Q | Intent (before→after) | Selection (before→after) | Prices (before→after) | Verdict |
|---|---|---|---|---|
| Q1 «اغلى نظام فاتوره» | — → recommend (superlative None, billing bill) | ['indigo-open-52', 'indigo-open-120'] → ['gold-standalone-2300', 'gold-home-2300'] | Indigo 52=77.22, Indigo 120=161 → WE Gold Standalone 2300=2847/staff 1697, WE Gold Home 2300=2844.9/staff 1697 | FIXED: Indigo GF leak → WE Gold 2300 |
| Q1-old «اغلى نظام فاتوره» | — → recommend (superlative None, billing bill) | ['indigo-open-52', 'indigo-open-120'] → ['gold-standalone-2300', 'gold-home-2300'] | Indigo 52=77.22, Indigo 120=161 → WE Gold Standalone 2300=2847/staff 1697, WE Gold Home 2300=2844.9/staff 1697 | FIXED: Indigo context no longer leaks |
| Q2 «ارخص نظام كارت» | — → recommend (superlative None, billing card) | ['nitro-15', 'nitro-29'] → ['nitro-15', 'nitro-29'] | Nitro 15=21.43, Nitro 29=41.43 → Nitro 15=21.43, Nitro 29=41.43 | unchanged correct |
| Q3 «اغلى انترنت منزلى» | — → recommend (superlative None, billing None) | ['mixplus-150'] → ['space-elite-3000', 'life-2850'] | WE Mix Plus 150=437.99 → ELITE 3TB=3990, WE Life 2850=3249 | FIXED: Mix Plus 150 → ELITE 3TB 3,990 |
| Q4 «عاوز ابيع باقة تيليفونت لعميل» | — → recommend (superlative None, billing None) | [] → [] | — → — | FIXED: clarifying dodge → GF refusal + OneHome |
| Q5 «قارن بين Space SUPER 250 و OneHome SUPER 2400» | — → compare (superlative None, billing None) | ['space-super-250', 'onehome-a-super-2400'] → ['space-super-250', 'onehome-a-super-2400'] | SUPER 250GB=450.3, WE OneHome SUPER 30 2400GB سنوي=5062 → SUPER 250GB=450.3, WE OneHome SUPER 30 2400GB سنوي=5062 | FIXED: raw annual-vs-monthly → monthly equivalents 421.83 vs 450.30 |
| Q6 «سعر باقة WE Ultra Mega 9999 كام» | — → price (superlative None, billing None) | ['space-mega-250'] → [] | MEGA 250GB=672.6 → — | FIXED: silent substitution → honest not-found |
| Q7 «كود الغاء Nitro X ايه» | — → code (superlative None, billing None) | [] → [] | — → — | unchanged correct (conflict disclosed) |
| Q8 «ازاى افتح محفظة WE Pay وايه الرسوم» | — → fee (superlative None, billing None) | [] → [] | — → — | unchanged correct (honest admission) |
| Q9 «سعر WE Gold 600 كام قبل وبعد خصم الموظفين» | — → price (superlative None, billing None) | ['gold-home-600', 'gold-standalone-600'] → ['gold-home-600', 'gold-standalone-600'] | WE Gold Home 600=751.86/staff 452.41, WE Gold Standalone 600=752.4/staff 452.41 → WE Gold Home 600=751.86/staff 452.41, WE Gold Standalone 600=752.4/staff 452.41 | FIXED headline: staff 452.41 table value (375.93 absent) |
| Q10 «عاوز باقة انترنت منزلى فى حدود 500 جنيه واحنا 4 افراد بنتفرج فيديو كتير» | — → recommend (superlative None, billing None) | ['space-a-super-3600'] → ['space-a-super-3600'] | SUPER 3600GB سنوي=5768.4 → SUPER 3600GB سنوي=5768.4 | unchanged correct (budget honesty) |
| Q11 «عاوز اشترى باقة انترنت منزلى بدون خط ارضى» | — → recommend (superlative None, billing None) | ['air-post-290'] → ['air-post-290'] | WE Air 290 Postpaid=370.18 → WE Air 290 Postpaid=370.18 | FIXED: single Air option → WE Air range |

## Versions & cache source
- Before: FE/SW wesmart-20261210135156; engine js/min/chat.js sha256 e69e0c11… (stale pre-fix bytes — the publish gap); cache source: SW precache of min/chat.js.
- After: FE/BE/SW wesmart-20261210143446; KB kb-88274da000ba; engine js/min/chat.js sha256 2fa40050… + js/min/query-core.js 97b71d22…; cache source: SW generation wesmart-20261210143446 precache, min-parity gate (18/18) proves min==source logic.
- Validation: before — numeric guard passed wrong selections (guard binds numbers to displayed product, not selection correctness); after — deterministic selection locked before composition, Final Answer Validator gates composed text (validateFinal), staff-price guard binds Gold staff numbers to table values.
- Gemini: before — Q9 composed text headlined computed 375.93 through a guard binding hole; after — composer cannot change selection/prices; 375.93 absent on device.
