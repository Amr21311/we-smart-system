# Phase 3 Report — Assistant improvements (2026-12-07)

Scope executed from PLATFORM-PLAN-20261207.md §Phase 3: (3a) server-side facts retrieval closing audit F4, (3b) server-side numeric guard + guard strengthening, (3c) Egyptian-dialect eval battery with root-cause fixes, (3d) measurable quality items only. No KB content, prices, systems, offers or procedures changed. AI provider, model and base System Prompt unchanged (prompt text byte-identical). Rule engine stays primary and owns every number.

## 3a — Server-side facts retrieval (F4 closed)

- `vercel-site/js/chat.js`: `factsFor` refactored into `factsMeta(S,q)` returning `{text, meta}`. `meta` carries identifiers only: `{coach, packages:[ids], systems:[ids], listSystem, codes:[keys], procedures:[keys], fees:[keys], usage}`. `factsFor` behavior unchanged (`factsMeta().text`); `factsMeta` exported.
- New `vercel-site/api/_kb.js` + build-generated `vercel-site/api/_kb-data.json` (557,018 bytes; 63 systems, general codes/procedures/fees, synonyms, 28 coach scenarios). `renderFacts(meta)` reproduces the client facts text **byte-identically** (parity proven in tests). `retrieveMeta(q)` is the no-meta fallback (direct API callers): ported normalize/tokens/levenshtein/synonym scoring + coach keys + system hints. `sanitizeMeta` drops forged/unknown ids.
- `vercel-site/api/chat.js`: prompt facts now come from `_kb.factsForRequest(q, body.meta)`; **`body.facts` is ignored entirely** — browser-supplied facts are no longer prompt truth. Responses carry `facts_source:'server'`.
- `app-v2-source.js`: sends `{q, meta, mode}`; keeps the local facts text only for the browser-side guard grounding (defense in depth).
- `scripts/build.js`: new `buildKbData()` regenerates `_kb-data.json` from `data/merged-v4.json` + `data/sales-coach.json` on every build, so the server KB can never drift from the shipped data.

**Fallback contract (documented in `_kb.js` header):** if the server KB fails to load, facts = '' and the unchanged SYSTEM prompt yields the honest admission «المعلومة دي مش موجودة عندي في المصادر المتاحة حاليًا، ومش هقدر أأكدها لك» — never invented numbers, never a fall-back to browser facts. `WE_KB_DISABLE=1` forces this path (test hook).

**Accepted limitation:** the server KB is the base KB; Amr's local admin overrides live in the browser. If an override price differs, the browser guard grounds Gemini's reply on the rule answer + client facts, so a mismatch safely falls back to the rule answer — no wrong number can reach the user.

**Forged-facts test (api-test):** a direct API call whose payload carries fake prices («Gold 600 = 9.99») produces a prompt containing the server price 751.86 and NOT the forged text; a Gemini reply endorsing a fake 999.99 is rejected by the server guard (`guard_reject`). **F4 closed.**

## 3b — Guard strengthening

- Browser `verifyReply` strengthened: numbers carrying a unit (ج/شهر, جيجا, ميجا, دقيقة…) are checked at **any** size (previously bare numbers <32 were skipped — now only unit-less small numbers are); Arabic word-numbers with units («خمسة جيجا», WORD_NUMS واحد..الف) must be grounded.
- New `vercel-site/api/_guard.js`: the same guard server-side, run on every Gemini reply before returning (browser guard stays). Search mode uses `entityOnly` (numbers bound to a named WE entity must still be grounded; free web numbers allowed). Roleplay remains unguarded by design (its prompt forbids prices).
- Guard parity browser↔server proven on 10 shared cases (guard-test).

## 3c — Dialect eval battery (61 questions)

New `tests/dialect-questions.json` (d01–d61: typos, hamza-less, dialect, follow-ups with ctx, comparisons, budgets, codes, procedures, unknown/fake names) + `tests/dialect-eval.js` (includes a global invariant: any «ج/شهر» price in an answer must exist in the KB; labeled ≈ equivalents and installment computations exempt). Wired into `npm test`.

**Before → after: 52/60 → 61/61 (main), 46/60 → 61/61 (Space).** Root-cause fixes (all kept as permanent tests):

Main (`vercel-site/js/chat.js`, `search.js`):
1. Superlatives (اكبر/ارخص/اسرع…) bypass the bare-recommendation clarification → «عاوز اكبر باقه نت بيت موجوده» answers ELITE 3TB 3,990.
2. Child-answer gate excludes gaming signals → scenario engine answers gaming households.
3. Call-service codes (تحويل المكالمات/كول تون/الاحتفاظ بالمكالمات/عدم الازعاج) bypass the procedure branch; code matching: stem fold (الغي→الغاء), no substring hits for <3-char variants («غي» inside «غير»), cancel boost for general codes → «ازاي الغي تحويل المكالمات» leads with ##21#.
4. `feeAnswer` now scans `general.fees` (previously unreachable) with dialect synonyms (جوه/نفس البيت→داخل العقار, تغيير الرقم, نقل+ارضي), dedupe by name+amount; strong-fee check before the price branch; twelve-month questions («تكلفة سنة كاملة») answer with the price card incl. إجمالي 12 شهر. نقل داخل العقار 115.65, تغيير الرقم الأرضي 60.31.
5. Regression caught by qa-sweep2 during this phase and fixed at root: the strong-fee check hijacked «سعر WE Ardy 40 (مسبق ربع سنوي) كام؟» (fee note shares ربع سنوي tokens). Fix: a question digit appearing in the top package's name = named tier → price wins. Locked as dialect d61 on both copies.

Space (`client/src/lib/chat.ts`) — same battery, Space-specific roots:
6. Spelled-number table gained ميه-forms (ستمية/خمسمية/تسعمية…) + ة/ه fold loop (d01/d07 misrouted tiers).
7. Budget regex: معايا/معاي/معاه + replaced `\b` (broken after Arabic) with `(?=\s|$)` (d18 budget parsed null).
8. Compare split strip += انهي اوفر/اقوي/ايهما… (d17); `sidePhantom` explains via ال-stripped alias نيترو→nitro.
9. Deceased trigger += مات/ورثه (d28); procedure gate += فقد/ضاع/بدل فاقد/نقل ملكيه (d29); code gate += call-service trigger (d22); price branch skips code questions (d23).
10. «سعرها» added to the price-branch stop set — it was counted as a phantom brand token («ميجا 500 سعرها كام» → not-found). Ardy landline regex += اردي; list minutes formatted 3,750; off-topic questions get the exact honest admission instead of package-not-found (d59); fee synonyms + dedupe + minScore ported; named-tier fee guard ported.

## Answer-diff (zero-regression proof)

Rule-engine answers snapshotted before/after on the battery (main): **exactly 6 answers changed — d14, d22, d25, d26, d36, d47 — each is one of the fixes above; 54 answers byte-identical.** No other answer content moved. Grandfather gating, budget honesty (incl. advisor-budget), MB display, context rules and the exact admission all preserved (suites below).

## Test results (per suite, final code)

Main site (`npm test` chain extended with dialect-eval + server-facts-test):

| Suite | Before | After |
|---|---|---|
| ai-eval | 410 | 410 passed, 0 failed |
| fuzz-overnight | 1903 | 1903 passed, 0 failed |
| qa-sweep | 2097 | 2097 passed, 0 failed |
| qa-sweep2 | 24855 | 24855 passed, 0 failed (packages 364, codes 232, procedures 98) |
| chat-test | 55 | 55 passed, 0 failed |
| guard-test | 21 | **40/40** (small unit numbers, word numbers, server parity, entityOnly) |
| api-test | 35 | **43/43** (forged facts, guard_reject, no-meta retrieval, KB-off admission) |
| xss-test | 33 | 33 passed, 0 failed |
| advisor-budget-test | 35 | 35 pass, 0 fail |
| dialect-eval | — | **61/61** (new) |
| server-facts-test | — | **83/83** (new: byte-identical parity over 76 questions, forged ids dropped, 6000-char cap, GF gating in server facts) |
| redesign-dom-test | 463 | 463 passed, 0 failed (outside npm chain; confirms the app-v2-source meta change broke no UI contract) |

Space (rule-only chat; server retrieval N/A — no Gemini layer there): typecheck clean; dialect-checks **61/61** (new); advisor-budget-checks 26, az-brief-sync 42, chat-compare-phantom 12, chat-deviations 15, chat-quota-exact 17, chat-wala-ctx 17, chat-zero-sweep 35, groups-ui-checks 65, phase2-checks 111, price-surfaces 28, proactive-20261207 9, redesign-checks 337, round7-checks 44 — all 0 failed. Amr's data untouched (104 sale events / 469 payments; no data files changed).

## Files changed

Main: `vercel-site/js/chat.js`, `vercel-site/js/search.js`, `vercel-site/api/chat.js`, `vercel-site/api/_kb.js` (new), `vercel-site/api/_guard.js` (new), `vercel-site/api/_kb-data.json` (new, build-generated), `app-v2-source.js`, `scripts/build.js`, generated `vercel-site/js/app.js.0–4` + `app.manifest.json` + `vercel-site/sw.js` (stamp wesmart-20261207102750), `tests/dialect-eval.js` + `tests/dialect-questions.json` + `tests/server-facts-test.js` (new), `tests/api-test.js`, `tests/guard-test.js`, `package.json`. Staged in `.brief-staging/phase3/` at repo-relative paths with COMMIT.txt; parent pushes.

Space: `client/src/lib/chat.ts`, `tests/dialect-checks.ts` + `tests/dialect-questions.json` (new). Parent publishes via artifact.edit on slug systm-we-ldhky.

## Unresolved / notes

- Server KB = base KB (admin overrides handled safely by the browser guard, see 3a limitation). Syncing overrides server-side belongs to Phase 5 storage evolution, not this phase.
- Gemini live-search stays off (grounding quota) — unchanged; server guard applies to grounded/search/route replies when search is re-enabled.
- 3d: no «هل تقصد»/chip changes were made — no measurable improvement case presented itself beyond the dialect fixes; context handling already covered by d42–d44 follow-up tests (green).
- Live verification after push still owed (parent): forged-facts curl against production + one grounded chat question; Space publish + phone check.
