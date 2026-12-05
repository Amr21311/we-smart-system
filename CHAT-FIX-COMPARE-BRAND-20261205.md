# Chat fix — compare-path unknown-brand gate (2026-12-05)

## Defect (residual of the unknown-brand gate, CHAT-FIX-BRAND-20261205.md)
Compare phrasings digit-matched the unknown side: «قارن كوكاكولا 100 وسوبر 250» compared SUPER 100GB vs
SUPER 250GB; «قارن بين بيبسي 250 وسوبر 250» compared SUPER 250GB vs OneHome SUPER 30 250GB. The splitter's
`sidePkg` accepted any `findPackages` hit with score ≥8, and a bare tier digit scores ≥8 on its own.

## Fix (`vercel-site/js/chat.js` only, no data changes; builds on `unknownArabicBrand`)
- New `brandSideInfo(S, txt, cand)`: reuses the brand gate's explained-token machinery (generic words, live
  system/package/family tokens, aliases, concept keywords, typo tolerance) and extends it to Latin tokens
  (`pepsi`, `vodafone`…; glued forms like `super250`/`sa7el` stay explained). A side is «unknown» when it
  carries an unexplained distinctive token with no explained support for the matched candidate.
- `sidePkg` now returns an `{unknown, label}` sentinel for such sides — including unknown brands with no
  digit match at all («قارن بين كوكاكولا وسوبر 250») — instead of the digit-matched impostor.
- `tryPair` records one-unknown partials and both-unknown pairs alongside legit pairs (legit still wins).
  Partial answer: «مش لاقي باقة بالاسم ده: «كوكاكولا 100»…» + the known side's real price line + «قولي الاسم
  الصح للباقة التانية وأنا أقارنلك بينهم على طول». Both-unknown: not-found naming both sides, no prices.
- Fallback compare paths (top-2 candidates, ctx single-candidate, search-direct compare, anaphoric «قارنها»,
  «مع بديل» base) are guarded by `compareImpostors`: digit-closed phrase attribution — each phrase can claim
  one candidate it supports; a candidate left with only unknown-brand phrases is an impostor and yields the
  same partial/both-unknown answers. This covers glued no-separator phrasings («قارن كوكاكولا100 سوبر250»).
- Compare trigger broadened: «X ولا Y احسن/افضل/ارخص/اوفر» (without انهي) now enters the compare path, so
  «كوكاكولا 100 ولا سوبر 250 احسن» gets the partial answer instead of pricing SUPER 100GB. If the compare
  block finds nothing it falls through exactly as before.
- Partial/both-unknown answers are rule-final (no llm flag), same chips as the brand gate.

## Before → after
| Question | Before | After |
|---|---|---|
| قارن كوكاكولا 100 وسوبر 250 | SUPER 100GB vs SUPER 250GB table | not-found كوكاكولا 100 + SUPER 250GB 450.30 |
| قارن بين بيبسي 250 وسوبر 250 | SUPER 250GB vs OneHome 250GB table | not-found بيبسي 250 + SUPER 250GB 450.30 |
| قارن كوكاكولا 100 وبيبسي 250 | SUPER 100GB vs SUPER 250GB table | not-found both, no prices |
| compare pepsi 250 and super 250 | SUPER 250GB vs OneHome table | not-found pepsi 250 + SUPER 250GB 450.30 |
| قارن كوكاكولا100 سوبر250 | SUPER 100GB vs SUPER 250GB table | not-found + SUPER 250GB 450.30 |
| كوكاكولا 100 ولا سوبر 250 احسن | SUPER 100GB priced 171.00 | not-found + SUPER 250GB 450.30 |
| قارن كوكاكولا 100 مع بديل | SUPER 100GB vs alternative | not-found كوكاكولا 100 |
| قارنها مع كوكاكولا 100 (ctx SUPER 250) | SUPER 250GB vs SUPER 100GB table | not-found + SUPER 250GB 450.30 |
| قارن بين سوبر 250 ولايف 570 | comparison table | unchanged |
| قارن بين نيترو ١٥٠ ونيترو ٣٠٠ | comparison table | unchanged |
| قارن جولد 600 و890 / قارن سوبر 200 و250 | comparison table | unchanged (bare-tier inheritance kept) |
| الفرق بين الاير والسبيس | system comparison | unchanged |
| الفرق بين جولد وريد | competitor coach | unchanged |

## Permanent checks added (`tests/ai-eval.js`, 17 cases)
`brand-cmp-coca`, `brand-cmp-pepsi`, `brand-cmp-known-first`, `brand-cmp-both-unknown`, `brand-cmp-latin`,
`brand-cmp-glued`, `brand-cmp-wala`, `brand-cmp-nodigit`, `brand-cmp-alt-base`, `brand-cmp-anaphoric-unknown`
(+ctx), and legit guards `brand-cmp-legit-super-life`, `brand-cmp-legit-nitro-arabic-digits`,
`brand-cmp-legit-gold-bare-tier`, `brand-cmp-legit-bare-tier`, `brand-cmp-legit-typo`,
`brand-cmp-legit-systems`, `brand-cmp-anaphoric-legit` (+ctx).

## Batteries — all green (19,143 checks)
- ai-eval 310/310 · fuzz-overnight 1,885/1,885 · qa-sweep 1,908/1,908 · qa-sweep2 14,985/14,985 · chat-test 55/55

## Files changed
- `vercel-site/js/chat.js` — brandSideInfo + partial/both-unknown answers + phrase attribution + splitter/fallback guards + ولا-compare trigger
- `vercel-site/sw.js` — stamp bumped to `wesmart-20261205152239`
- `tests/ai-eval.js` — 17 permanent cases
- `CHAT-FIX-COMPARE-BRAND-20261205.md` — this report

## Known residual (noted for parent)
«قارن بين ساحل وسبيس 250» still answers with the Sa7el explainer (early Sa7el intent preempts compare) —
pre-existing behavior, honest and informative, not a brand defect. A compare side naming a competitor in
Arabic («قارن فودافون 100 وسوبر 250») still routes to the competitor coach playbook by design.
