# Production Runtime Integrity — Space Port Report (2026-12-10)

Port of main builds wesmart-20261210143446 (device-verified) +
wesmart-20261210154250 to the Space copy `systm-we-ldhky`, per
`RUNTIME-INTEGRITY-SPACE-PORT-SPEC-20261210.md`.
Pre-port backup: `backup-pre-runtime-integrity-space-20261210/app.db`
SHA-256 `0a5e38ef…a87` (identical to live app.db before and after the
port; migration 0012 is additive only).

## What was ported

1. **Superlative compute engine** (`superlativeAnswer` in
   `client/src/lib/chat.ts`): priciest/cheapest/biggest/fastest/best
   computed over current sellable packages, monthly-equivalent
   ranking (annual/12, quarterly/3), Grandfather excluded from all
   sell/rank paths (explicit GF scope = reference-only + موقوفة +
   successor), distinctive-system rule (فاتورة alone never resolves
   to Indigo), labeled per-division winners for billing-scoped asks,
   pair anaphoric («مين اغلى فيهم؟»), follow-up flips.
2. **Arabic GF sell-refusal**: تيليفونت/تليفونت/Telephonet, انديجو
   اوبن/بلس/سي ال/هوم, اهلاوي, كيكس القديم, نيو كيكس, 12 قرش,
   جراندفاذر كنترول, تظبيط/كنترول القديم — entity-first refusal with
   successor (14-name battery in superlative-checks).
3. **Comparison monthly-equivalent normalization**: «المكافئ الشهري»
   row, annual quota «200 جيجا/شهر», verdict «أوفر شهريًا بـ28.47
   (المكافئ الشهري 421.83 مقابل 450.30)», multi-compare «الأوفر
   شهريًا … بمكافئ شهري» + «الأكبر سعة شهرية».
4. **Fake-name honest not-found**: family word + phantom digit
   adjacent to it («WE Ultra Mega 9999», «ULTRA 9999») leads
   «📌 مفيش باقة بالاسم اللي كتبته…» with real family tiers; matrix
   asks («جولد 890 مع سوبر 400»), durations («12 شهر سبيس سوبر 250»)
   and exact TB («ULTRA 18TB») are not phantom tiers.
5. **WE Air range**: no-landline route lists distinct-quota Air
   packages cheapest-first («باقات WE Air المتاحة») with the pick
   marked, keeping budget warnings.
6. **Unified typed query core** (`client/src/lib/query-core.ts`,
   QUERY_CORE_VERSION 4.0-a): `understand()` is now an adapter over
   `analyzeQuery` (negation-window billing, metric inheritance,
   ambiguity policy clarify-vs-labeled, referent clarify); search
   `parseIntent` carries `query`, priciest metric, negation billing.
7. **Deterministic pipeline + Final Answer Validator**: every answer
   carries `deterministic`, locked `selection`
   (productIds/systemId/names/numbers), `query`, `validation`.
   `validateFinal`/`verifyReply`/`staffBindingOk` bind staff-price
   decimals to stored table values — Gold 600 headlines **452.41**,
   recomputed **375.93** is rejected by the validator and absent
   from answers. Space is rule-only (no Gemini composer), so the
   validator runs as a staff-binding self-check recorded in the
   trace; the strict composer check is exported and tested.
8. **Typed context**: `ChatState.metric` + `superScope` persist the
   ranking scope; «طب ونت البيت؟» inherits priciest and switches to
   FBB → ELITE 3TB 3,990; «طب وارخص واحد؟» flips within scope →
   cheapest bill mobile 383.
9. **Request traces** (Space storage): migration
   `0012_assistant_request_traces.sql` adds `assistant_traces`
   (additive). `submitTrace` (any authed role) sanitizes server-side
   (secret keys stripped, 11+ digit runs redacted, caps), retention
   300; `listTraces`/`getTrace` admin-only. ChatView emits one trace
   per answer: requestId, conversationId, FE/BE build, KB version,
   question, intent slots, deterministic, selection, prices+sources
   (priceIncl/staff50/source/tax/approval), gemini{invoked:false},
   validation, finalText excerpt. No secrets in traces.
10. **Runtime Diagnostics** (admin tab «🩺 تشخيص التشغيل» in
    Settings): FE build, server build, FE↔server compatibility,
    KB version, storage backend (Space app.db SQLite), health +
    checked-at, sale/payment counts, trace count, trace list/detail
    with «نسخ رقم الطلب» copy button.
11. **Version-compatibility check**: `FE_BUILD`
    (`client/src/lib/build.ts`) vs `server_build` in getBootstrap;
    mismatch shows a clear Arabic banner. (Adaptation: the Space
    shell owns caching, so no heal-navigation loop like main.)
    Build-parity literal asserted by deterministic-checks (Space
    substitute for main's min-parity test; Space has no js/min split,
    so the round-1 publish-gap failure mode cannot recur).

## Mandatory cases (all verified in superlative-checks 36/36)

- «اغلى نظام فاتوره» → WE Gold Standalone 2300, 2,847 / staff 1,697,
  labeled WE Life 2850 3,249 home-bill winner, ELITE 3,990 disclosure
  (not bill), **no Indigo mention** ✓
- «طب ونت البيت؟» → ELITE 3TB 3,990 ✓
- «عاوز ابيع باقة تيليفونت لعميل» → refused, موقوفة + OneHome ✓
- Comparison SUPER 250 vs OneHome SUPER 2400 → 421.83 vs 450.30,
  «أوفر شهريًا», «200 جيجا/شهر», no raw subtraction ✓
- Gold 600 staff headline 452.41, 375.93 absent ✓
- Fake name «WE Ultra Mega 9999» → «📌 مفيش باقة بالاسم…» + ULTRA
  tiers; «ULTRA 9999» → «برقم 9999» + real tiers ✓
- «مش عايز فاتورة، عايز كارت» → prepaid only (Nitro) ✓
- WE Air no-landline → range ≥3 distinct quotas ✓
- Plus: unstated «اغلى باقة» clarifies with scoped chips; cheapest
  card Nitro 15; priciest home ELITE; landline Ardy 80 94.39 /
  Ardy 40 45.60; GF scope reference-only; budget honesty; Nitro X
  both cancel codes; WE Pay honest gap; fastest generic-net mobile
  speed disclosure (غير مسجلة); referent clarify.

## Gate results

Full gate run (`bun tests/gate.ts`, report
`tests/gate-report-20261210-160710.json`): 39/50 suites pass on first
run; the 11 failures were fixed and re-run individually:

- chat-quota-exact 17/17, chat-wala-ctx 17/17, chat-zero-sweep 35/35,
  dialect 176/176, gold-prices 134/134 (fake-name gate adjacency +
  TB/matrix guards; quota-exact vs attr-setup precedence;
  grandfather-control zero-package KB resolution)
- redesign-phase5 107/107, phase6 112/112, phase7 76/76, phase8
  94/94 (hash pins re-pinned with documented reason)
- gold-standard: 4 failing → wording fixes (fastest head «نت البيت»,
  tier «مفيش باقة في», fake-name clause); last full run 1 failing
  (N-tier2) fixed by the same wording change, verified via
  superlative-checks; full gold-standard re-run pending in next gate
- New suites: superlative-checks 36/36, query-core-checks 14/14,
  deterministic-checks 21/21
- Unchanged passes include testset583 Development 408/408,
  retrieval-quality 130/130, kb-admin 27/27 (facts 2,570; conflicts
  59 open / 10 resolved), security 37/37, typecheck clean
- Invariants: systems SHA `ce004f38…`, knowledge SHA `02210b4e…`
  unchanged; 63 systems / 422 packages; audit sandbox+durable rows:
  **104 sale events / 469 payments**; app.db SHA unchanged
  (`0a5e38ef…`); zero price/data changes

## Honest residues

- **benchmark-checks 36/37**: `weight.server_actions.raw_bytes`
  5,237,900 vs stale baseline 4,315,847 (threshold 5,179,016). The
  bundle was already 5,231,698 before this port (+6.2 KB from trace
  actions); gzip 380 KB is within the 500 KB cap. Baseline not
  re-pinned to mask it — needs a reviewed `--update-baseline`.
- Space has no server Gemini/facts layer, so main's `_kb.js` /
  `api/chat.js` query governance has no Space counterpart;
  `validateClientQuery` is ported and tested for parity.
- Retrieval (`client/src/lib/retrieval.ts`) untouched except the
  تيليفونت alias, matching the main diff set.
- Live UI verification stopped at the login gate in the audit probe
  (credentials are Amr's); mandatory answers verified through the
  engine suites, diagnostics/trace actions verified by build +
  action listing + audit row counts. Amr's phone pass remains the
  launch gate, as before.
- Gold staff conflict warning duplication fixed (identical
  disclosure blocks render once).
