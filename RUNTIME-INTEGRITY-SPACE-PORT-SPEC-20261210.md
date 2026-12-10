# Runtime Integrity — Space Port Spec (2026-12-10)

Source of truth: main site build wesmart-20261210143446 (device-verified
15:36–15:39 EET) + completion build wesmart-20261210154250 (adds the
Request-ID copy button + resilience battery; same answer logic).
Space target: systm-we-ldhky (currently at consolidation 064748 port).

## What must be ported (main changes since consolidation 064748)

Changed-line counts vs `.brief-staging/consolidation/`:

- `vercel-site/js/chat.js` (494) — superlative compute engine
  (`superlativeAnswer`), GF exclusion from sell/rank paths, Arabic GF
  sell-refusal (تيليفونت alias + entity-based guard), comparison
  monthly-equivalent normalization, fake-name honest not-found lead,
  WE Air range, deterministic selection lock (`r.selection`),
  typed context state, trace emission (`r._reqId`), query-core
  integration (`queryCoreChat`, `_analyzeQuery`).
- `vercel-site/js/query-core.js` (NEW) + `scripts/query-core-source.js`
  — unified typed query analyzer (Phase أ).
- `vercel-site/js/search.js` (110) — priciest intent + ranking parity.
- `vercel-site/js/store.js` (24) — session/build identity state.
- `app-v2-source.js` (45) — deterministic pipeline wiring: rule
  selection locked before Gemini composition, `validateFinal` gate on
  composed text, trace POST per answer, version-compat check.
- `vercel-site/api/_guard.js` (11) — Gold staff-price binding: staff
  numbers bind to table values (452.41), computed 50% (375.93) can
  never headline.
- `vercel-site/api/_kb.js` (55), `api/chat.js` (23) — server facts +
  composer-only contract (locked selection, requestId passthrough).
- `vercel-site/api/_query-core.js` (NEW) — server query core.
- `vercel-site/api/_tracestore.js` (NEW) + `api/fact-overrides.js`
  (65) — /api/trace (POST any session; GET admin) + /api/runtime
  (admin build identities + health) merged actions; `api/_build.json`
  build identity; `api/data.js` (4) build/KB version envelope.
- `vercel-site/js/admin.js` (53+10) — Runtime Diagnostics admin
  section (FE/BE/KB/SW/compat/health + trace list/detail + Request-ID
  copy button `data-copy-trace`).
- `scripts/build.js` (24) — min-parity: every js/min/* regenerated
  from source each build + parity gate; build stamp + `_build.json`.
- `vercel-site/vercel.json` (8) — /api/trace + /api/runtime rewrites.
- `vercel-site/sw.js` (2) — generation stamp; SW update semantics
  (network-first js/css, precache reload, hard-heal) already ported
  in consolidation; keep stamp discipline.
- Tests: `tests/superlative-test.js` (92→95), Gold SUP cases
  (403→411 with Phase أ), `tests/query-core-test.js`,
  `tests/deterministic-test.js`, `tests/min-parity-test.js`,
  `tests/livepath-browser-test.js`, `tests/livepath-resilience-test.js`,
  `tests/trace-capture.js`, gate wiring (`tests/gate.js`).

## Space adaptations

- Space has no js/min split and no Vercel functions: apply the same
  answer logic to the Space chat module (single source, no min gap —
  the round-1 root cause cannot recur; still add a parity/self-check
  that the served module matches the tested module).
- Trace facility: store traces in Space app storage (new table,
  additive migration; retention cap; admin-only read; POST on answer).
  No secrets in traces.
- Diagnostics: admin screen with FE build id, KB version, storage
  backend, health check, FE↔KB compat, trace list/detail + copy.
- Gemini on Space: rule-only path already; keep deterministic
  selection + validator semantics (composer absent → rule text final).
- Data: zero price/data changes; Amr data 104/469 untouched; KB
  facts 2,570; conflicts 69/59/10.

## Acceptance (Space)

- Gate PASS on Space incl. superlative battery, Gold SUP cases,
  deterministic + livepath-equivalent checks adapted to Space harness.
- Mandatory cases: «اغلى نظام فاتوره» → WE Gold 2300 2,847/1,697 no
  Indigo; «طب ونت البيت؟» → ELITE 3,990; Telephonet refused +
  OneHome; comparison monthly equivalents 421.83 vs 450.30; Gold 600
  staff headline 452.41 (375.93 absent); fake-name honest not-found;
  negation prepaid-only; WE Air range.
- Publish + verify live; report per-suite numbers + honest residues.
