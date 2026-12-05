# Chat fix — unknown Arabic brand gate (2026-12-05)

## Defect
Bare «كوكاكولا 100» (no price marker) priced SUPER 100GB (171.00) on Vercel; «بيبسي 250» priced SUPER 250GB (450.30).
The price path already required a distinctive name token (`_hasDistinct`) and the Latin guard covered Latin brands (XYZ),
but the generic strong-match path (`found[0].score >= 10 → priceAnswerFlagged`) priced on the bare digit alone —
pkgScore gives a same-number package ≥10 from digit tokens, so any unknown Arabic word + a real tier number slipped through.

## Fix (`vercel-site/js/chat.js` only, no data changes)
- New `unknownArabicBrand(S, q, cand)` gate, called before the generic strong-match return and guarding the generic
  search-summary package list as well. It fires only when a package would actually be priced/listed
  (found score ≥10, or search top score ≥8), so honest admission answers for unknown topics are untouched.
- A token is «explained» when it is: a question/unit/intent word (`_BRAND_GENERIC`, incl. prefix forms like سعرها/جيجات),
  a known system/package/family/variant token from the live data (cached set, rebuilt when package/system counts change),
  an ALIAS key/value (سوبر، سبيس، جولد، لايف، نيترو، كيكس، تظبيط، ميكس، اير، ساحل…), a manual concept keyword
  (رومينج، جيمنج، تلفزيون، مكالمات…), or a near-miss spelling of a known token (prefix, or Levenshtein ≤1 / ≤2 for length ≥7 —
  same tolerance pkgScore uses, so typo tolerance is preserved: الاسبيس، جولدد، سبيسس، نيتروو all still resolve).
- Glued and ال-prefixed forms are expanded before judging (سوبر250 → سوبر; الاسبيس → اسبيس → fuzzy سبيس).
- The gate fires only when some Arabic token is unexplained AND no explained distinctive token supports the matched
  package (exact / alias / fuzzy-alias / prefix / fuzzy against package+family+system name tokens).
  «سوبر 250 حلوة» still prices SUPER 250 (سوبر supports); «كوكاكولا 100» has no support → honest not-found.
- Generic quota phrasing without a brand still works: «باقة 100 جيجا للبيت» → SUPER 100GB 171.00 (باقة/جيجا/للبيت are generic words).
- The not-found return is rule-final (no llm flag), identical wording/chips to the existing Latin guard.

## Before → after
| Question | Before | After |
|---|---|---|
| كوكاكولا 100 | SUPER 100GB — 171.00 | مش لاقي باقة بالاسم ده… |
| بيبسي 250 | SUPER 250GB — 450.30 | مش لاقي باقة بالاسم ده… |
| سعر كوكاكولا | مش لاقي (already correct) | مش لاقي (unchanged) |
| الاسبيس ٢٥٠ جيجا سعرها كام | SUPER 250GB — 450.30 | 450.30 (unchanged) |
| سوبر250 | SUPER 250GB — 450.30 | 450.30 (unchanged) |
| باقة 100 جيجا للبيت | SUPER 100GB — 171.00 | 171.00 (unchanged) |
| سعر باقة XYZ 999 | مش لاقي | مش لاقي (unchanged) |
| مين كسب ماتش الاهلي | admission sentence | admission sentence (unchanged) |

## Permanent checks added (`tests/ai-eval.js`)
`brand-ar-bare` (كوكاكولا 100 → not-found, no 171.00/SUPER 100GB leak, rule-final), `brand-ar-pepsi`,
`brand-ar-price-nodigit`, `brand-ar-generic-quota`, `brand-ar-glued-super`, `brand-ar-known-with-filler`,
`brand-ar-dialect-space`. Existing `fz-unknown-brand-ar` (سعر باقة كوكاكولا 100) and `price-unknown` (XYZ) kept.

## Batteries — all green (19,126 checks)
- ai-eval 293/293 · fuzz-overnight 1,885/1,885 · qa-sweep 1,908/1,908 · qa-sweep2 14,985/14,985 · chat-test 55/55

## Files changed
- `vercel-site/js/chat.js` — brand gate helpers + call site before the generic strong-match
- `vercel-site/sw.js` — stamp bumped to `wesmart-20261205151149`
- `tests/ai-eval.js` — 7 permanent cases
- `CHAT-FIX-BRAND-20261205.md` — this report

## Known residual (out of scope, noted for parent)
Compare phrasings («قارن كوكاكولا 100 وسوبر 250») resolve each side via findPackages score ≥8 and can still
digit-match the unknown side; the defect brief scoped the generic strong-match path. Bare «كوكاكولا» with no digit
returns the admission sentence (no package is priced), which is honest.
