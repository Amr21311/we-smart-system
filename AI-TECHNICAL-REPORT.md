# WE Sales Hub — Intelligent Sales Assistant: Technical Report
Date: 2026-12-05 · Prepared for Amr (WE Aswan main central)

## 1. Architecture inspected (as found)
- **Frontend chat**: `vercel-site/js/chat.js` (WEChat rule engine: intents, scenario/usage recommenders, coach, context) + `app-v2-source.js` (chat UI, smart-reply replacement, LLM router on weak answers, roleplay retry + scripted fallback).
- **Backend AI endpoint**: `vercel-site/api/chat.js` (Vercel serverless, maxDuration 60). Provider: **Google Gemini** (`gemini-flash-latest` chain with fallbacks), key server-side only (`GEMINI_API_KEY` env, entered by Amr in Vercel dashboard; never in frontend code).
- **Modes**: grounded (facts from client retrieval, SYSTEM prompt installed verbatim per brief section 3), search (Gemini with the real `google_search` tool; sources extracted from `groundingMetadata.groundingChunks` and shown to the employee — the «مدعوم ببحث الإنترنت» label appears only when the server reports `searched:true`), route (intent JSON), roleplay (sales training). Model: `gemini-flash-latest` by default, overridable to at most 2 models via `GEMINI_MODELS`; 20s total deadline; upstream 401/403 → `upstream_auth`, 429 → `upstream_quota`; no retry cascade.
- **Knowledge source**: `data/merged-v4.json` — 63 systems / 421 packages (354 priced), 197 codes, 74 forms, conflicts registry; built from the official 220-page WE systems PDF + te.eg official prices (87 packages) + Amr's official WE Life/Gold tables + approved NTRA content. Delivered to browser as char-split chunks; retrieval happens client-side over the verified data.
- **Conversation history**: client-side ctx (lastPackages/lastSystem/scenario/usage) + chat history persisted locally; follow-ups resolved against ctx.
- **Error handling**: rule answer renders instantly; Gemini reply replaces it only after quality guards (length, completeness, meta-leak strip, **numeric grounding guard** (`verifyReply`/`canonNum`/`numsIn` in app-v2-source.js, tested by tests/guard-test.js): every decimal/≥32/unit-bearing number must exist in rule answer/facts (trailing-zero canonicalization: 1,200.00 = 1200), bound to the package named before it in its sentence; competitor/web numbers are not exempt). Fallbacks: grounded→search→rule answer (thin facts <513 chars or explicit live-info intent go search-first; weak answers skip the model entirely and use the route classifier); roleplay: client retry → scripted personas. Optional bearer-token gate on /api/chat when `AUTH_SECRET` (≥16 chars) is set (`api/_token.js` + `api/login.js`); otherwise responses carry `warning:'auth_off'` and behavior is unchanged.
- **Costs**: Gemini free tier (no per-token billing at current volume); Vercel free tier (Git auto-deploy). Estimated operating cost: **0 EGP/month** at current usage; risk = free-tier rate limits at peak (mitigated by rule-first design: most questions never call the LLM).

## 2. Root causes discovered (verified)
1. **Weak-answer generic fallback** showed nearest packages for unrelated questions (e.g. weather/promo) instead of admitting missing info — hallucination-adjacent. → Fixed: score threshold (≥8) else exact admission sentence + help.
2. **Distinct-token guard counted any digit** as a name match → «سعر باقة XYZ 999» priced a wrong package. → Fixed: digit must appear in the matched package name; unknown Latin brand tokens → honest not-found.
3. **Installment regex missed «12000 على 12 شهر»** (normalization maps على→علي; pattern also required قسط). → Fixed pattern; deterministic math.
4. **Consumption/save phrasings** («العميل بيستهلك كتير وعايز يوفر», «طب لو عايز أوفر؟») missed scenario routing. → Fixed triggers + heavy-consumption activity mapping + follow-up routing.
5. **Landline-owned context** («عنده خط أرضي وعايز إنترنت») hit the bare-recommendation path. → Fixed: landline signal routes to home scenario + explicit note.
6. **Competitor/persuasion phrasings** («الفرق بين جولد وريد», «أقنع العميل يغير نظامه») lacked coach aliases. → Fixed aliases (ريد→Vodafone competitor playbook; تغيير النظام→why-WE).
7. **No clarification step** for bare «عايز باقة نت للبيت» (assumed defaults silently). → Added one short clarification with tappable chips.
8. **No rate limiting / mode validation** on the AI endpoint. → Added per-IP bucket (30/min) + mode allowlist; input caps already present (q 500 chars, facts 6000).
9. **Recommendations lacked explicit conditions/comparison/source lines** in scenario answers. → Added conditions (landline/SIM), quick comparison vs alternative, and source citation (verified data + te.eg link).
10. **Knowledge metadata was implicit**. → Added `data/kb-index.json`: sources with type/dates/status, per-system source page + official URL + availability + successor, conflict counts (21 open / 1 resolved). Grandfather (expired) packages remain gated from all selling intents; conflicts surface on-package and in answers.

## 3. RAG workflow (as implemented)
Question → normalize (Egyptian Arabic: diacritics, digit forms, ة/ه, ى/ي, glued tokens) → intent routing (rules first; LLM route only on weak answers) → hybrid retrieval (keyword + fuzzy + metadata filters: division, availability, category; relevance ranking with rare-token tie-breaks) → deterministic answer construction (prices/comparisons/installments computed from data, never LLM arithmetic) → optional Gemini phrasing/search under numeric grounding guard → answer with source reference → explicit admission when sources lack the answer. WE prices always come from verified data; web search never overrides them and must cite source+date.

## 4. Knowledge sources indexed
| Source | Type | Status | Updated |
|---|---|---|---|
| All In One 7-11-2026 (WE systems file, 220 pp) | PDF | active | 2026-11-07 |
| te.eg official site (prices + links, 87 packages) | web | active, weekly refresh cron | 2026-12-04 |
| WE Life + WE Gold official tables (Amr) | image tables | active | 2026-12-04 |
| NTRA/WE approved deceased-line content | approved content | active | 2026-12-01 |
| Sales playbook + objections research (sourced reports) | research | active | 2026-12-04 |
Missing/not yet available: larger BSS Excel (price ground-truth updates), WE Air + WE Mix BSS price confirmations (flagged in-app as open conflicts), NTRA originals for two coach statistics (summaries used, flagged), Aswan governorate-level NTRA data (not found). Admin update path: in-app admin panel (edit any field/package/system, cloud forms upload) + weekly te.eg price-review queue + this KB index regeneration.

## 5. Test results
- New dedicated evaluation suite `tests/ai-eval.js`: 63 cases (prices, lists, comparisons, brief's Arabic examples, recommendations, clarification, follow-ups, misspellings, unknown-info admission, grandfather/expired gating, conflicts, codes, procedures, coach, installments, wallet/eSIM/MNP). First run: 51/63 — 12 failures, 9 real engine defects (fixed above), 3 test-expectation corrections. Final run: 64/64 after fixes; overnight fuzzing 2026-12-05 extended the suite to 152 eval cases + 314 fuzz phrasings (1,850 checks).
- Batteries after overnight integration (2026-12-05): ai-eval 152, fuzz-overnight 1,850, qa-sweep 1,882, qa-sweep2 13,044, chat-test 55 — 16,983 checks, all green. Numeric guard hardened: whole-token matching, unit-carrying numbers >=10 checked, web replies guarded with competitor-context exemption.
- Global invariant retained: every «ج/شهر» price in any answer must exist in the data.

## 6. Remaining limitations (honest)
- Gemini free tier can be busy → smart replies fall back to rule answers / scripted roleplay (by design; numbers never degrade).
- Space copy runs the rule engine only (no Gemini/web search/router) — same grounded numbers, less flexible phrasing.
- WE Air prices (ours vs te.eg package-only) and WE Mix 357.15/357.5 conflict await Amr's BSS ground truth; flagged, never auto-changed.
- New phrasings can still miss routing; each reported failure becomes a permanent eval case (process in place since 2026-12-04).
- Voice/OCR inputs not in scope of this rebuild; image-based sources were transcribed manually with verification.

## 7. Recommendations
1. Send the larger BSS Excel when back at work → price/classification refresh from real transactions.
2. Confirm WE Air + WE Mix prices on BSS → close 2 open conflicts.
3. Rotate the Gemini key (advised 2026-12-04; unconfirmed) — new key entered by Amr in Vercel only.
4. Keep sending failing questions from real customer conversations; each becomes a regression test.
