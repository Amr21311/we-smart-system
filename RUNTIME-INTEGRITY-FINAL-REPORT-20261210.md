# WE Sales Hub — Production Runtime Integrity: Final Report (2026-12-10)

Builds: round-2 publish `wesmart-20261210143446` (device-verified
15:36–15:39 EET) → completion publish `wesmart-20261210154415`
(Request-ID copy button + resilience battery; answer-logic bytes
`js/chat.js`, `js/min/chat.js`, `js/query-core.js`,
`js/min/query-core.js`, `js/app.js.0–7` verified byte-identical to
143446 by SHA-256 against live; only admin copy UI + stamps changed).

## 1. Proven root causes (per defect)

1. **Device answers old after round-1 publish (Indigo leak, Mix Plus
   as priciest home, unnormalized comparison, Telephonet dodge,
   fake-name substitution):** the round-1 publish updated
   `js/chat.js` but **not `js/min/chat.js`** — the file `index.html`
   actually loads. Proof: BEFORE traces captured from live
   `js/min/chat.js` bytes (sha256 `e69e0c11…`, build 135156) reproduce
   every defective answer in the harness; the round-1 local tests ran
   the unminified source. Local-green ≠ live-correct because the
   tested artifact was not the served artifact. Fix: build now
   regenerates every `js/min/*` from source + **min-parity gate**
   (18/18) fails the build on any min↔source logic divergence.
2. **Gold 600 staff price headlined 375.93 (computed 50% of
   751.86) instead of table value 452.41:** Gemini phrasing introduced
   the computed figure and the numeric guard bound numbers to the
   displayed product without binding the staff-price slot to its
   table source. Fix: price Source-of-Truth — staff prices bind to
   stored table values (`staff50_price_incl`, source «جدول WE Gold
   الرسمي 2026-12-04»); the guard rejects a computed staff figure
   when a stored staff price exists; deterministic selection is
   locked before composition and `validateFinal` gates composed text.
3. **Superlative intent absent (round-1 root cause, retained):**
   neither understanding layer had a «priciest» intent; «اغلى» fell
   to text matching and «فاتورة» matched Indigo Open's description.
   Fix: computed superlative engine over sellable current packages
   only (Grandfather structurally excluded from sell/rank paths),
   strict billing filter, monthly-equivalent ranking.
4. **Telephonet sell-refusal miss:** Arabic alias spelling gap
   («تيليفونت» vs «تليفونت») on a regex guard. Fix: entity-based
   GF guard via unified system resolution (all GF systems, Arabic +
   English).

## 2. Before/after traces

- [RUNTIME-TRACE-BEFORE-20261210.json](RUNTIME-TRACE-BEFORE-20261210.json)
  — 12 traces from live 135156 `js/min/chat.js` bytes.
- [RUNTIME-TRACE-AFTER-20261210.json](RUNTIME-TRACE-AFTER-20261210.json)
  — 12 traces from live 143446 `js/min/chat.js` (`2fa40050…`) +
  `js/min/query-core.js` (`97b71d22…`) bytes, enriched with typed
  query object, locked selection, prices+sources, validation result,
  FE/BE/KB/SW versions, cache source.
- [RUNTIME-TRACE-DIFF-20261210.md](RUNTIME-TRACE-DIFF-20261210.md) —
  per-question diff (intent, selection, prices, verdict).

Headline diffs: Q1/Q1-old Indigo→WE Gold 2300 (2,847/1,697); Q3
Mix Plus 150→ELITE 3TB 3,990; Q4 dodge→GF refusal+OneHome; Q5 raw
4,611.70→monthly equivalents 421.83 vs 450.30; Q6 substitution→
honest not-found; Q9 staff headline 452.41 (375.93 absent).

Live trace facility: every assistant answer POSTs a trace to
`/api/trace` (session required; GET admin-only; unauthenticated
returns 401 — verified live). Traces carry requestId, conversation/
session ids, FE/BE build, KB version, SW version, cache source,
question, context, query object, retrieval/selection, prices with
sources, Gemini in/out, validation result, final text. No secrets,
passwords, or API keys are recorded.

## 3. Files & changes (round-2 + completion, vs consolidation 064748)

- `vercel-site/js/chat.js` (+494 lines) — superlative engine, GF
  exclusion, Arabic GF sell-refusal, comparison normalization,
  not-found lead, WE Air range, deterministic selection lock, typed
  context, trace emission, query-core integration.
- `vercel-site/js/query-core.js` (new), `scripts/query-core-source.js`
  — unified typed query analyzer (Phase أ).
- `vercel-site/js/search.js` (+110) — priciest intent/ranking parity.
- `vercel-site/js/store.js` (+24) — session/build identity.
- `app-v2-source.js` (+45) — deterministic pipeline wiring,
  `validateFinal` gate, trace POST, version-compat check.
- `vercel-site/api/_guard.js` (+11) — staff-price table binding.
- `vercel-site/api/_kb.js` (+55), `api/chat.js` (+23) — server facts
  + composer-only contract with locked selection + requestId.
- `vercel-site/api/_query-core.js` (new) — server query core.
- `vercel-site/api/_tracestore.js` (new), `api/fact-overrides.js`
  (+65), `api/_build.json` (new), `api/data.js` (+4) — /api/trace +
  /api/runtime merged actions, build identity envelope.
- `vercel-site/js/admin.js` (+63) — Runtime Diagnostics (FE/BE/KB/SW/
  compat/health, trace list/detail, Request-ID copy button).
- `scripts/build.js` (+24) — min regeneration + min-parity gate +
  `_build.json` stamping.
- `vercel-site/vercel.json` (+8) — /api/trace + /api/runtime rewrites.
- Tests: superlative (95), Gold SUP cases, query-core (46),
  deterministic (17), min-parity (18), livepath-browser (17),
  livepath-resilience (16, new), trace-capture; gate wiring.

## 4. Local results

Gate `tests/gate-report-20261210-160347.json`: **51/51 suites PASS,
0 flaky, 0 fail** (build 154415). Key suites: Gold Standard 411/411
(403 + Phase-أ cases), superlative 95/95, query-core 46/46,
deterministic 17/17, min-parity 18/18, security 141/141,
583-Development 408/408, qa-sweep2 24,833/24,833, dialect 159/159,
retrieval 137/137 ×3, benchmark 46/46 ×3, boot-fresh 12/12,
boot-sw-heal 9/9, boot-resilience 38/38, homepage-contrast 15/15.
Holdout not run (frozen by design).

## 5. Real-browser results

- `livepath-browser-test` **17/17** (real Chrome, real built site):
  fresh conversation, repeat, category switches both metric
  directions, negation, correction, Q9 staff price, Q4 refusal,
  Indigo-context conversation, refresh without cache clear, SW
  generation transition, trace emission with build identity.
- `livepath-resilience-test` **16/16** (new): slow-3G boot+Q1,
  repeat ×3 identical selection with distinct request ids,
  correction both directions, offline mid-session Q9 (452.41),
  offline reload renders shell via SW (never blank), reconnect Q1,
  browser restart with persistent profile (SW persists, Q1 correct),
  diagnostics screen (FE build, KB version, compat ✅, trace ids),
  Request-ID copy button copies the id, trace detail opens.

## 6. Live phone results (Amr's device, 15:36–15:39 EET, build 143446)

All criteria PASS in BOTH a fresh conversation and the existing
Indigo-context conversation: Q1/Q4 «اغلى نظام فاتوره» → WE Gold 2300
2,847/1,697, no Indigo; Q2 «طب ونت البيت؟» → ELITE 3,990; Q3
Telephonet refused + OneHome; Q5 ELITE; Q7 monthly equivalents
421.83 vs 450.30; Q8 Gold 600 staff headline 452.41 (375.93 absent);
Q9 honest not-found; Q10 negation prepaid-only; Q11 WE Air range.
Completion build 154415 changes only the admin copy button + stamps;
answer-logic bytes are SHA-identical to the device-verified build,
and live checks confirm sw stamp 154415, 8/8 app parts SHA-OK,
`/api/data` 401, `/api/trace` 401 unauthenticated.

## 7. Prices & data unchanged — proof

- `data/merged-v4.json` SHA-256 `48efd831…` before and after
  (gate invariant `data_sha_unchanged: true`).
- 63 systems / 422 packages; Gold 600 staff stored 452.41
  («جدول WE Gold الرسمي 2026-12-04»), Gold 2300 2,847/1,697 — read
  directly from the data file at completion time.
- Amr's data 104 sale events / 469 payments untouched (device +
  Space durable-row checks).
- Zero price values changed by round-2 or completion (fixes are
  selection/guard/publish-path only).

## 8. No-regression proof

Full gate 51/51 PASS with zero flaky/hard fails on the completion
build, including the pre-existing suites (583-Dev 408/408, security
141/141, boot battery, homepage contrast, login probes, editability
68/68, backup-restore 55/55). Six stabilization regressions found
during round-1 hardening were fixed at root and remain covered by
permanent tests.

## 9. Honest residues

- **Physical-phone PWA restart** (brief case 5) is simulated by a
  persistent-profile browser restart (SW persists, answers correct);
  the literal installed-PWA restart on Amr's phone still needs his
  hand — one open + one question.
- Slow/disconnect cases are CDP-emulated (slow-3G throttle, offline
  toggle) against the exact live bytes; real-network radio behavior
  on his phone is covered by the 15:36–15:39 device run for the
  answer criteria, not for throttling.
- AFTER traces are harness captures on the identical served bytes
  (live min chat + query-core, SHA-pinned) plus the device verdicts;
  server-stored traces from Amr's device session exist behind admin
  auth (`/api/trace` GET admin-only) and are viewable in Runtime
  Diagnostics.
- `validateFinal` raw check on deterministic rule text returns false
  for answers containing engine-derived numbers (monthly equivalents,
  codes) — by design the validator gates Gemini-composed text; rule
  answers are final and their derived numbers are engine-computed
  from stored values, recorded transparently in the AFTER traces.
- Space port: COMPLETE and published (systm-we-ldhky; platform audit
  PASS; durable rows 104/469; traces in Space storage via additive
  migration 0012, admin-only read; diagnostics + Request-ID copy;
  FE↔server compat banner). Space suites: superlative-checks 36/36,
  query-core-checks 14/14, deterministic-checks 21/21, 583-Dev
  408/408; full gate first run 39/50 with all 11 failing suites fixed
  and re-run green individually. Space residues: benchmark-checks
  36/37 (server bundle raw bytes vs stale baseline, +6.2KB from this
  port, gzip within cap, baseline not masked); gold-standard full
  re-run pending next gate (last run's single wording failure fixed
  and covered by superlative suite); in-app chat/diagnostics could
  not be driven live (login gate — Amr's credentials), mandatory
  answers verified via engine suites. Full detail:
  RUNTIME-INTEGRITY-SPACE-PORT-REPORT-20261210.md.
- Gemini live search remains OFF (Google grounding quota) — answers
  are deterministic rule-engine + composer-only phrasing; no live
  web facts are claimed.
