# GATE 5.0-5 Live Fixes — 2026-12-12

Live build `wesmart-20261212101128`: 16/17 PASS. One defect fixed.

## Defect (step 11)
«ازاي انقل ملكية الخط؟» → «ايه الورق المطلوب؟» → «والرسوم كام؟» lost procedure
context, answered K-10/Enterprise fees instead of transfer fee 60.31.

## Root cause (proven by bisection)
Phrasing, not position: «والرسوم كام؟» failed both directly after the procedure
answer and after the documents turn; «طب والرسوم؟» passed in both positions.
The `bareFollow` strip-token list in `scripts/procedures-glue-source.js` lacked
كام/بكام, so the turn was not classified as a bare fee follow-up and fell
through to fresh search (K-10 procedure + Enterprise fees). procedure_ref was
never dropped.

## Fix
Added `بكام|كام|قد ايه` to the bareFollow strip tokens — Main glue + Space
`client/src/lib/chat.ts` identically. Ledger ERR-20261212-023.

## Prove-It
Permanent LIVE505 cases in `tests/procedures-answers-test.js` (exact turns
9–11, direct-after-procedure, documents→fees→code chain): RED 2 FAIL
(K-10 dump, exact live shape) → GREEN 75/75. Space `procedures-checks.ts`
+1 check: 225/225.

## Gates
- Main gate (`tests/gate-report-20261212-143348.json`, build
  `wesmart-20261212143435`): procedures-answers 75/75, procedures-core 51/51,
  graph 55/55+48/48+76/76+33/33, live-path 138/138, context 63/63, reco 45/45,
  needs 57/57, superlative 99/99, deterministic 23/23, security 141/141,
  mobile probe 67/67, testset583-Dev 408/408, Gold PASS in gate suites.
  HARD FAILURES server-facts-test + feat-merge-test are PRE-EXISTING
  (66 parity FAILs reproduced identically with the fix reverted; weekly
  official-prices overlay build) — not this change; flagged for parent.
  benchmark-test FLAKY 2/3 (46/46 counts).
- Space gate: procedures 225/225, gold PASS, testset583 408/408,
  benchmark 37/37×3; redesign-phase5–8 hash pins re-pinned (chat.ts fix +
  app.db WAL checkpoint, rows verified 104/469) → all green.
- Precache within 450,000 cap (procedures bundle lazy). Holdout frozen.
- Invariants: 104/469 preserved, zero price/code changes, no deletions.
  Backup: `backup-pre-5.0-5-live-fixes-20261212/`.

## Review (multi-axis)
Correctness: strip tokens only widen bare-follow classification when a focus
(fees/documents/code) already matched and remaining text is empty — named
asks («رسوم نقل الملكية كام؟») keep content tokens and route normally.
No Critical/Required. Security/perf: no new surface, negligible regex cost.

## Publish
Main: chunked push-files (see manifest). Space: gate-green, parent
artifact.edit. Re-verification: steps 9–11 primary + step 8 regression.
