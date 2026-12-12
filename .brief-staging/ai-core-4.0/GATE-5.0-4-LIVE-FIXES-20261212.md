# GATE 5.0-4 — Live-Verification Fixes (2026-12-12)

Live build `wesmart-20261212034012` scored **10 PASS / 6 FAIL** on the
sequential 16-step conversation. This round fixes all six families,
locks them in permanent sequential tests on both copies, and
re-publishes Main. Space is ported gate-green for the parent
`artifact.edit`. Phase closure still requires the live re-verification
below + Amr's phone verdict. 5.0-5 not started.

## Root causes (proven, not guessed)

1. **T1–T4 successor dump / wrong referent — lazy-bundle race, not
   Arabic routing.** `graph-core.js` only started loading on the
   first graph ask; that ask fell through to system-listing before
   the bundle landed, and the referent stayed on the GF subject for
   T2–T4. Engine tests passed because Node `require()` is
   synchronous; Franco T11 passed live because the bundle had landed
   by then. Fix: preload graph-core + code-db at chat init, UI send
   path awaits `graphReady()` (bounded 2.4s, offline fallback to
   existing routes), load-error resets the loading flag for retry.
   Graph-core stays lazy/runtime-cached (precache discipline).
2. **«خليفة» phrasing missing.** Successor regexes covered
   بديل/حل محل only; «ايه خليفة التيليفونت؟» dumped. Fix: خليف added
   to successor route, deictic (خليفته/خليفتها), and explicit forms.
   Successor asks now win over system listing in all phrasings,
   with/without الـ (spots: Telephonet, Indigo Open, Indigo Home,
   Old Kix).
3. **T6 stray code carryover.** After «الكود *414#», «ايه بديل
   WE Gold؟» hit the code-referent branch before the named-current-
   system branch. Fix: named system wins; code framing only for
   deictic asks (بديله/خليفته). Exemplar label «أقرب باقة» →
   «باقة الدخول في نفس النظام» (entry tier, not a closeness claim).
4. **T8/T9 bare-fee drift to Enterprise.** «اجراءات WE Gold»
   rendered from a general system-less procedure duplicate, so no
   `lastSystem` was stamped and the explicit-empty-ctx branch
   cleared the frame; «طب والرسوم؟» had no referent. Fix:
   procedure/fee/code answers about a named system stamp the
   analyzer's system as typed referent; explicit-empty-ctx no
   longer clears such turns. Space parity additionally routes
   «اجراءات <named system>» to the linked-procedures graph answer
   (it previously returned a lone form block, no referent).
5. **T15 business cheapest regression (459.71 vs 357.88).** Not a
   graph-pool change: single-referent `cheapest_of_set` delegated
   to alternatives mode (same-system closest-cheaper). At budget
   400 the referent price excluded the same-system option and
   Business Air 290 won coincidentally; at 600 it did not. Fix:
   explicit cheapest in a business frame ranks the comparable corp
   pool of the frame division (FBB → Business Air 290, 357.88)
   via reco-core `opts.division`; alternatives asks keep
   alternatives mode. Consumer cheapest unchanged (home Franco
   regression spot green).
6. **Steps 13–14 style («🏆 أرشحلك»).** Deterministic lock verified:
   engine answers keep established titles/selections/prices
   (SUPER 250 450.30 52%; Enterprise 535.65); the wrong T15
   selection reproduced in the deterministic engine itself, proving
   Gemini phrasing did not change selection/numbers. No phrasing-
   layer defect found.

## Prove-It RED → GREEN

- Main `tests/graph-live504-test.js` (new, in `npm test` chain):
  exact T1–T15 sequential ctx + successor spots (الـ/بدون،
  بديل/خليفة/اللي حل محله) + fee/procedure follow-ups for 2 systems
  + business cheapest Arabic/Franco + alternatives/home regressions
  + lazy-load contract checks. **RED 11 failures → GREEN 33/33.**
- Space `tests/graph-live504-checks.ts` (new): same sequence.
  **RED 16/21 → GREEN 21/21** (incl. Space-only Franco-after-Mix
  capture and Space-procedures referent, fixed in port).

## Gate numbers

Main full gate **GREEN, exit 0** (`tests/gate-report-20261212-053522.json`,
build `wesmart-20261212050657`, 61-suite chain + explicit + flake runs):
Gold 403/403 (x2), 583-Development 408/408, graph-integrity 55/55,
graph-answers 48/48, graph-adversarial 76/76, graph-live504 33/33,
live-path 138/138, context-core 63/63, reco-core 45/45,
needs-core 57/57, superlative 99/99, deterministic 23/23,
security 141/141 (x3), gate-mobile-probe 67/67, dialect 159/159,
ai-eval 410/410, fuzz 1917/1917, qa-sweep2 25993/25993,
benchmark 46/46 (x3). Holdout NOT run (frozen).
_Precache: 449,965 / 450,000 gzip (margin 35 bytes — the fix code
was offset by factoring two repeated button-markup literals in
chat.js; graph-core remains lazy, not precached)._
Space full gate **PASS, exit 0** (`tests/gate-report-20261212-061301.json`):
typecheck clean, graph-checks 166/166, graph-live504 21/21,
context 152/152, reco-core 72/72, dialect 176/176,
Gold Standard PASS, 583-Development 408/408, benchmark 37/37 (x3),
invariants unchanged (63 systems / 422 packages). First Space gate
run caught the generic proc/fee route hijacking specific fee asks
(«رسوم فتح محفظة كام», transfer fee) — narrowed to generic shape
only, re-run green; redesign hash pins re-pinned with note.

## Multi-axis review of the fix diff

- Correctness: named-subject-beats-referent ordering; referent
  stamping gated to procedure/fee/code + non-clarify/abstain;
  cheapest scoped to business frame + frame division only.
- Architecture: canonical cores edited (graph-core/reco-core
  sources), generated copies rebuilt; Space verbatim bodies
  re-synced from Main sources.
- Security: no new inputs/routes; `_division` is internal typed
  state, never wire-supplied; no provenance text added.
- Performance: preload at init (runtime cache), bounded await;
  precache margin 35 bytes disclosed.
- Required findings fixed pre-publish: `graphReady()` load calls
  wrapped in try/catch (a throw would strand the typing indicator);
  خليفته added to deictic-only set; Space reco wrapper type gained
  `division` (tsc error caught and fixed).

## Ledger

ERR-20261212-009 (lazy-bundle first-ask race, critical, promoted),
-010 (خليفة phrasing, high, promoted), -011 (named-system procedure
referent, critical, promoted), -012 (business cheapest division
pool, high, promoted), -013 (code-referent carryover, medium).
Promoted rules copied into `~/AGENTS.md`.

## Publish

**BLOCKED on approval:** GitHub push-files approval card expired
(`approval_expired`, action not performed) — main publish still
needs Amr's approval on the card before the 21 changed files +
this report go to `Amr21311/we-smart-system` main and live SHAs
are verified. Space is gate-green ready for parent `artifact.edit`
(slug `systm-we-ldhky`); not published by this subagent.
Data invariants: 104 sale events / 469 payments untouched (device
localStorage; no data files changed), zero price/code changes
(`data/merged-v4.json` SHA unchanged), no deletions, Holdout frozen.

## Re-verification checklist (exact 16 steps, sequential, one conversation)

1. «ايه بديل التيليفونت؟» → OneHome successor + exemplar 342.00, no dump.
2. «طب وسعره؟» → direct 342.00.
3. «الباقة دي تبع نظام ايه؟» → OneHome.
4. «ايه الباقات اللي على نفس النظام؟» → OneHome tiers.
5. «الكود *414# بتاع ايه؟» → all recorded systems.
6. «ايه بديل WE Gold؟» → «نظام حالي», no *414# line, no «أقرب باقة».
7. «علاقة WE Gold بـ WE Space؟» → honest relation answer.
8. «اجراءات WE Gold» → Gold procedures.
9. «طب والرسوم؟» → Gold fees (never Enterprise).
10. «سعر WE Mix Plus 400» → 802.70 + conflict disclosure.
11. «eh badil el telephonet?» → OneHome 342.00.
12. «عايز اشتري تيليفونت» → GF sell-guard refusal + successor.
13. «معايا 500 جنيه وعايز 480 جيجا نت بيت» → SUPER 250 450.30, 52%.
14. «عايز نت للمحل ميزانيتي 600 جنيه» → Enterprise 535.65.
15. «tab wel ar5as?» → WE Business Air 290, 357.88.
16. UI: robot/Wallet ring zero-overlap at rest + scrolled.
Plus first-ask-after-load shape: hard-refresh, sign in, ask step 1
as the very first question.
