# Coordination note — AI CORE 4.0 × Production Runtime Integrity (round-2)

Date: 2026-12-10 ~14:19 EET (Amr priority brief). Round-2 agent owns: end-to-end Request Traces, deterministic pipeline (rule engine final decision; Gemini composer-only with locked selection), price Source-of-Truth (Gold 600 staff 452.41 never recomputed), context separation, cache-layer audit + version compatibility, admin Runtime Diagnostics screen, 10 live reproduction cases, 7 mandatory acceptance cases.

## State at coordination point
- Phase أ (unified typed query core) implemented in worktree, merged into main tree 2026-12-10 ~14:14 EET (build wesmart-20261210141432; gate build wesmart-20261210141443). Merged batteries green in worktree: superlative 95/95, chat 72/72, query-core 46/46, RCA must-pass 12/12, ai-eval 410/410, fuzz 1899/1899, dialect 159/159, Gold PASS (403/403), qa-sweep2 24833/24833, 583-Dev 408/408 (pre-merge run).
- Defect-fix round 1 is LIVE (wesmart-20261210135156) but FAILED Amr's phone verification (device answers old; Gold 600 staff headlined computed 375.93). Live ≠ correct until runtime-integrity acceptance passes on device.
- Round-2 began editing main answer-path files at 12:19 UTC (chat.js, _kb.js, _guard.js) building ON Phase أ (queryCoreChat present). Coordinator's main gate run was stopped (concurrent edits invalidate gate evidence); Phase أ publish is DEFERRED — round-2's runtime-integrity publish carries Phase أ + traces as one generation. No separate Phase أ publish.

## File ownership until round-2 acceptance lands
- Round-2 owns (4.0 coordinator/children must NOT edit): vercel-site/js/chat.js, js/search.js, js/query-core.js, scripts/query-core-source.js, vercel-site/api/_retrieval.js, api/_kb.js, api/chat.js, api/_guard.js, api/_query-core.js, js/store.js (answer-path), scripts/build.js (build wiring), vercel-site/sw.js + generated outputs.
- 4.0 coordinator proceeds in worktree on: د schema materialization (new scripts/modules + build-kb-metadata + tests; build wiring deferred), ه Code DB data layer (generation scripts + lookup modules + tests; display wiring deferred), ح benchmark + metrics harness (tests only), و/ز mapping design onto round-2 pipeline, ط admin-loop design against the trace spec.
- After round-2 lands (traces + deterministic pipeline + diagnostics + acceptance evidence): coordinator re-syncs worktree answer-path files from main, wires د/ه modules into build + answer paths, implements و/ز gaps on the round-2 baseline, runs full gate, publishes per phase, live-verifies Amr scenarios + the 7 mandatory acceptance cases on device (via parent browser delegation).

## Acceptance alignment
- 4.0 per-phase reports will cite runtime-integrity evidence (before/after traces, cache audit, device results) once landed.
- Mandatory cases shared by both tracks: ELITE 3,990 priciest home; Gold 600 staff 452.41 (never 375.93); no Indigo/GF leak in rankings; «طب ونت البيت؟» category switch keeps intent; «اغلى نظام فاتوره» → WE Gold 2300; comparison monthly-equivalent; fake-name honest not-found.
- Holdout remains frozen; the 30 Holdout∩Dev overlaps are disclosed, never tuned on; final gate uses the non-overlapped frozen subset.

## Completion state (2026-12-10 ~16:10 EET)
- Runtime Integrity LIVE-VERIFIED on device (143446, 15:36–15:39) and completion build 154415 published (Request-ID copy button + resilience battery; answer-logic bytes SHA-identical to 143446; gate 51/51, report tests/gate-report-20261210-160347.json).
- AFTER traces: RUNTIME-TRACE-AFTER-20261210.json (live min chat 2fa40050… + live min query-core 97b71d22…); diff: RUNTIME-TRACE-DIFF-20261210.md. Harness note: trace-capture must run with query-core.js beside the min chat module or QC falls back (documented in final report).
- Resilience battery tests/livepath-resilience-test.js 16/16 (slow-3G, offline mid-session/reload/reconnect, repeat ×3 distinct request ids, correction both directions, persistent-profile restart, diagnostics + copy). Physical-phone PWA restart remains Amr's hand.
- Final report: RUNTIME-INTEGRITY-FINAL-REPORT-20261210.md (9 conditions). Space port in flight via artifact edit on systm-we-ldhky per RUNTIME-INTEGRITY-SPACE-PORT-SPEC-20261210.md; report RUNTIME-INTEGRITY-SPACE-PORT-REPORT-20261210.md on completion.
- File ownership released back to 4.0 coordinator on Space port completion; re-sync answer-path files from main build 154415 before wiring د/ه.
