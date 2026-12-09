# WE Smart System 3.0 — Phase 7 Report (2026-12-09)

**Scope:** Master Prompt Phase C — Data Health Center + AI Error & Feedback
Center. Main site first; Space port after publish.
**Build:** `wesmart-20261209182240` (staged in `.brief-staging/phase7-health/`,
NOT pushed — parent pushes). **Backup:** `backup-pre-phase7-20261209/`.
**Data integrity:** `data/merged-v4.json` SHA-256 unchanged
(`284e53c74633e35fa3787acad2073eb8a13e3a4d86934b4d86ede5da9abc8a30`); Amr's data
untouched (104 sale events / 469 payments); zero price changes; serverless
functions **11** (cap respected — both new routes merged into
`fact-overrides` behind rewrites).

## 1. Data Health Center (admin, `🏥 صحة البيانات`)

- New server module `vercel-site/api/_health.js` (pure computation) served
  through `fact-overrides?action=health` + rewrite `/api/health` (admin-only;
  viewer 403, unauthenticated 401). Everything is computed live from the
  fact store: Phase 4 fact rows (status/state/lifecycle), effective
  conflicts, te.eg diffs, doc-queue counts, base systems.
- **Health score 70.1** at build time — a plain mean of five displayed
  components, each with raw numerator/denominator (no hidden weights):
  price completeness 402/433 = 92.8% · fact currency 2507/2507 = 100% ·
  review freshness (≤180d) 2507/2507 = 100% · high-confidence facts
  1188/2507 = 47.4% · conflict resolution 7/67 = 10.4%. The two weak
  components are honest: most facts carry 0.7 confidence from extraction,
  and 60 conflicts wait on Amr's BSS numbers (Phase B).
- Facts: counts by approval status (Draft/Pending/Verified/Published/
  Expired/Archived) and lifecycle state, stale buckets (30/90/180d,
  window selectable 30/90/180/365), low-confidence (<0.75), conflicted,
  admin-overridden, expiring within 30 days (with days-left), expired list.
- Package completeness with definitions shown in the UI:
  - **Missing incl. price: 58** (same headline definition as Phase 4) —
    split honestly into **31 with no price fact at all** (fv-features,
    Life FMC legacy, Club 85/130…) and **27 excl-only** (Mobile packages
    priced before VAT with no incl. figure recorded: Business SMS,
    Grandfather Control, Club Control…). The completeness component
    counts any recorded price (402/433); the issue list shows both gaps.
  - Missing quota **48** (data categories home/air/mobile/gold only —
    voice/landline/devices excluded by definition), missing speed **36**
    (home/air), missing code **53** (mobile/addons/international only —
    home/Air subscribe by contracting, excluded by design).
- Conflicts: open 60 / resolved 7 (registry duplicates excluded, matching
  Phase 4), by group/scope, severity (price/staff/code = high **11**,
  billing/term/installment = medium **49**), age buckets (all ≤7d today —
  registry created 2026-12-05…08), oldest-open list.
- Queues: doc candidates pending (+ low-confidence + conflicts), te.eg
  diffs pending **15**, draft/withdrawn facts; AI-error summary (open
  feedback by class, 7-day abstentions / possible-false / injections).
- **One-click jumps** to Phase 4 surfaces: issue → Knowledge Manager with
  the matching quick-filter (missing_price/stale/low_confidence/expired),
  package → fact modal (excl-only) or manager search (no-fact), conflict →
  resolve modal in the worklist, queues → review queue / documents,
  AI summary → feedback center.
- **Export:** dated JSON + CSV (`we-data-health-<date>.*`, kb_version +
  generated_at inside), audit-logged (`health_export`).

## 2. AI Error & Feedback Center (`🤖 أخطاء المساعد` + chat button)

- Employee side: every real assistant answer (not roleplay personas, not
  error bubbles) carries an **«إجابة غلط؟»** button next to copy-answer.
  The form asks defect class (wrong price / wrong category / missing info /
  bad phrasing / other) + optional note, with an explicit no-customer-data
  warning. Submission stores question + plain-text answer excerpt.
- Server store `vercel-site/api/_healthstore.js` (KV hash `we:ai-feedback`,
  Blob fallback, memory for tests) behind `fact-overrides?action=feedback`
  + rewrite `/api/feedback` — no new function.
- Guardrails enforced server-side: reporter identity = **role only** from
  the signed token (body identity fields ignored); free text HTML-stripped
  and capped; Egyptian mobile / 14-digit national-id / 11+-digit runs
  **redacted before storage** (`pii_redacted` flagged); 10 submissions/min
  per IP; duplicate reports (same question+answer hash, 24h) deduped.
  **Feedback never edits the KB** — verified by test (kb_version and fact
  records unchanged across the full lifecycle).
- Admin queue grouped by defect class with status/class/search filters.
  Lifecycle: classify → confirm (عيب مؤكد) / reject (ليس عيبًا) →
  **export permanent test case** → resolve (note required; optional
  linked fact key / conflict id, both validated to exist). Every admin
  action is audit-logged; closed reports reject further transitions (409).
- **Test-case export:** gold-standard shape `{id: FB-…, cat: 'FB', q:
  <employee phrasing verbatim>, expect: {inc, not, abstain}}` + dialect
  shape `{id, q, inc}`. The expected answer must be KB-grounded: the
  server suggests grounded numbers (hybrid retrieval first, then fact
  lines) and **rejects ungrounded expected numbers** unless the admin
  writes an explicit why (audited). The exported case is proven in-test to
  pass against the live chat engine.
- **Automatic event logs:** `chat.js` now tags answers with additive
  `_signals` (abstained — exact admission or named not-found — and
  injection-pattern match; answer html/ctx byte-identical, Gold 387/387
  unchanged). The UI posts abstention/injection events fire-and-forget;
  the server checks abstentions against hybrid retrieval and flags
  **possible false abstentions** (retrieval confidence not low + top
  score ≥ 8) with the top hit stored. Events dedupe per hour.
- **Weekly digest:** new/resolved this week vs previous, by class
  (total/open/new/resolved), exported-case count, repeated open
  questions, abstention/false-abstention/injection counts.

## 3. Tests (per-suite, actually run)

| Suite | Result |
|---|---|
| health-center (new) | 62/62 — every dashboard number recomputed independently from raw KB files; validity→expiring→expired→restore through real Phase 4 writes; export JSON/CSV + audit; auth matrix |
| ai-feedback (new) | 59/59 — submission sanitization/PII/dedupe/rate-limit; lifecycle + linkage validation; grounded export + exported case passes the chat engine; false-abstention detection; digest; KB-untouched guardrail; audit trail |
| health-ui (new) | 12/12 — both admin renderers over real `_health` payloads; role-only display; zero provenance in HTML |
| gold-standard | 387/387 (signals are additive; answers unchanged) |
| fn-consolidation | 47/47 (11 functions; health/feedback rewrites + auth gates) |
| redesign-dom | 850/850 (chat hash pin moved with documented note; hex-literal fix in new CSS) |
| textedit | 101/101 (registry 2233 keys, coverage 2459/2459 = 100%) |
| security / kb-admin | 86/86 · 114/114 |
| full `npm test` (31 suites) | see COMMIT.txt — final run recorded there |

Notable test-driven fixes during the phase:
- Missing-price headline reconciled to Phase 4's 58 with the honest
  31/27 split (an early draft counted 31 only).
- Conflict totals exclude the registry duplicate alias (68 entries →
  67 real, matching Phase 4).
- Abstention signals cover the named not-found form («مش لاقي باقة
  بالاسم ده») in addition to the exact admission — Gold abstain cases
  use both.
- Grounded-number suggestions are retrieval-first so the direct answer's
  price (751.86) is never sliced away.
- Expiry restore follows the Phase 4 lifecycle (direct publish with
  reason); the health test now proves the full expire→restore round-trip.

## 4. Files staged (`.brief-staging/phase7-health/`)

- `vercel-site/api/_health.js` (new), `vercel-site/api/_healthstore.js`
  (new), `vercel-site/api/fact-overrides.js`, `vercel-site/vercel.json`
- `vercel-site/js/kbadmin.js`, `vercel-site/js/admin.js`,
  `vercel-site/js/chat.js`, `vercel-site/js/app.js.0–6`,
  `vercel-site/js/app.manifest.json`, `vercel-site/js/text-registry.js`,
  `vercel-site/css/style.css`, `vercel-site/sw.js`
- `app-v2-source.js`, `package.json`
- `tests/health-center-test.js`, `tests/ai-feedback-test.js`,
  `tests/health-ui-test.js` (new), `tests/fn-consolidation-test.js`,
  `tests/redesign-dom-test.js`
- This report + `COMMIT.txt`

## 5. Remaining risks / gates

- Logged-in surfaces (health dashboard, feedback queue, chat
  «إجابة غلط؟» button) need Amr's phone pass on both copies after
  publish + Space port — builder-side UI smoke (12/12) covers rendering,
  not his device.
- The 117-check probe was not re-run in this phase (needs a working
  Chrome + phone); the new admin sections render through the same
  guarded paths and fail soft offline.
- Feedback volume is unbounded by design up to store caps (2000 reports /
  2000 events, open reports never pruned); KV usage is one hash field per
  record — negligible at employee scale.
- No BSS-gated numbers were touched; the 60 open conflicts and 58
  price gaps still wait on Amr's BSS session (Phase B). The health
  center now surfaces exactly that worklist with ages and severities.
