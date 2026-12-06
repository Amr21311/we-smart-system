# WE Sales Hub — UI Redesign Report (brief 2026-12-06, steps 1–10)

## 1. Per-step results

| Step | Scope | Status | Files changed | Build+test |
|---|---|---|---|---|
| 1 | Foundation: weIcons, displayPrice, trustState/trustPill/trustDot, priceBlock; accessible palette; 44px small targets | Done | app-v2-source.js, vercel-site/css/style.css, generated app.js.0–3 + app.manifest.json + sw.js | Green (see §2) |
| 2 | Unified pkgCard (system/search/compare); priceStrip → secondary facts; trustState audit refinement; noteBoxes Gold guard | Done | same set | Green |
| 3 | Dashboard: search hero first, 4 division tiles 2×2, most-used cards, GF dashed entry, quick services below; slim topbar | Done | same set | Green |
| 4 | Systems + division: big division tiles, systemCard with «من X ج», separate GF section | Done | same set | Green |
| 5 | System template: breadcrumb, status strip (one full trust summary), capacity chips + sort labels, empty-state reset | Done | same set | Green |
| 6 | Search: hero, result line (count/time), answerCard, compact groups; search.js untouched | Done | same set | Green |
| 7 | Compare: compareTable (price first/bigger, trust + source rows, best ✓, ex-VAT last/small) | Done | same set | Green |
| 8 | Advisor styling only (bubbles, header icons) | Done | same set | Green |
| 9 | Nav 4 SVG items, More organized, DIV_LABEL emoji stripped, dark-mode + contrast audit fixes | Done | same set | Green |
| 10 | New DOM test + full batteries + qa-sweep2 alone + this report | Done | tests/redesign-dom-test.js (new), REDESIGN-REPORT.md, app-v2-source.js (cheapest-pool add-on exclusion found by DOM test) | Green (see §2) |

Staging: `.brief-staging/redesign-step-N/` (COMMIT.txt + repo-relative files) for parent push/deploy. No push/deploy from this subagent. `vercel-site/index.html` was not modified (topbar slimmed via CSS only). No data/api/scripts/vercel.json/existing-test files touched; generated files changed only via `npm run build`.

## 2. Test numbers (per test, before → after)

Baseline = pre-redesign greens (brief's printed numbers 55/16/26/310/1885/1908 are stale; actual baseline below). Every step ran `npm run build && npm test`; no step regressed.

| Test | Baseline | Step 1 | Step 2 | Final |
|---|---|---|---|---|
| ai-eval | 401/0 | 401/0 | 401/0 | 401/0 |
| fuzz-overnight | 1899/0 | 1899/0 | 1899/0 | 1899/0 |
| qa-sweep | 1908/0 | 1908/0 | 1908/0 | 1908/0 |
| qa-sweep2 | 24854/0 | 24854/0 | 24854/0 | 24854/0 (also alone in step 10) |
| chat-test | 55/0 | 55/0 | 55/0 | 55/0 |
| guard-test | 21/21 | 21/21 | 21/21 | 21/21 |
| api-test | 35/35 | 35/35 | 35/35 | 35/35 |
| xss-test | 33/0 | 33/0 | 33/0 | 33/0 |
| redesign-dom-test (new) | — | — | — | 138/0 |
| zero-sweep | 0 failures | — | — | 5,722 attempts, 0 failures |
| zero-sweep2 | 527/0 | — | — | 527 attempts, 0 failures |
| fuzz-zero | 78·70·63 | — | — | 78 passed, 0 failed (62 attempts) |

Steps 3–9 each reproduced the baseline exactly (ai-eval 401/0, fuzz-overnight 1899/0, qa-sweep 1908/0, qa-sweep2 24854/0, chat-test 55/0, guard-test 21/21, api-test 35/35, xss-test 33/0). Step 10's DOM test found one real defect before finalizing: the FBB cheapest pool initially ranked a 32.86 EGP Air add-on as the division's cheapest package; add-on/recharge categories are now excluded from cheapest pools (search answerCard pool intentionally unchanged — it is scoped to the user's own query and labeled as such), after which the FBB pick is WE Space SUPER 100GB at 171 EGP.

## 3. Spec deviations and why

- **Card actions:** brief names two actions («احسب للعميل» primary, «قارن» secondary). Cards also keep small utility actions (WhatsApp copy, system link, favorite/share/admin-edit icon buttons) because removing them would remove existing functions; the primary pair is visually dominant (48px, primary flexes).
- **Full cards keep v8 complete detail sections** under the unified pkgCard (Amr's standing v8 requirement: every package complete in one card). Compact cards show the spec's specs line.
- **priceStrip** now renders only secondary facts (first payment, staff price, monthly equivalent, official fallback); the main incl-VAT price is priceBlock (32px) so no number competes with it.
- **Most-used packages:** no per-package usage data exists (favorites are an unordered id list; sales events carry no package id). Dashboard shows favorites when present; otherwise a labeled «للبدء السريع» set (cheapest monthly package per division + WE Gold 300 BSS-confirmed). No usage claim is made.
- **GEN tile** opens the GEN division (its 5 systems) with a general-hub link card inside; the general hub remains reachable from the systems page and More. Previously the dashboard GEN button jumped straight to the general hub.
- **answerCard** is suppressed when the direct answer already headlines the same cheapest package (avoids duplicating the 3-second answer); it appears when there is no direct package answer or a cheaper alternative exists (e.g. price intent for Nitro 29 → direct 41.43 + answerCard Nitro 15 at 21.43).
- **Compare ex-VAT row** kept (information preserved) but moved last, small and muted, labeled «قبل الضريبة (مرجعي)» — never primary. Compare trust row shows the full trustPill (decision surface); list cards show the dot (§12.4 reading below).
- **Capacity filter** excludes packages with no quota value while a capacity chip is active (they cannot be classified); «الكل» restores them.
- **trustState additions** beyond the brief §7 table, from the data audit, preserving brief precedence otherwise: (a) derived-price state (ex-VAT×1.14 shown as «محسوب», warn) — mirrors chat effPrice; (b) official_reference state — when te.eg's official note says the published price is a base/reference price not comparable to our incl-VAT price (all WE Gold), the state is «سعر te.eg الأساسي للمراجعة فقط» instead of a false «فرق عن te.eg» (previous UI mislabeled 11/12 Gold packages); (c) date chain official.checked → confirmation date inside price_confirmed → admin _updated_at (20 confirmed packages have no official record and would otherwise lose their date); edited packages show the edit date.
- **System status strip derivation (§12.4):** headline = worst trust state among current (non-grandfather) packages, always with per-state counts; grandfather counted separately; «أسعار مؤكدة» only when every priced current package is confirmed/matched/resolved, else «مؤكدة جزئيًا (X من Y)»; date = latest official.checked («آخر فحص رسمي») else latest confirmation date («آخر تأكيد مسجل») else «بدون فحص te.eg مسجل»; source = modal price_confirmed when it covers ≥50% of priced current packages, else «مصادر متعددة». The old raw price range (which mixed monthly and annual prices, e.g. Space 171–26,790) was replaced by an honest «أرخص باقة: من X ج/شهر» line.
- **Cheapest claims** («من X ج») rank by incl-VAT monthly equivalent over sellable packages only (grandfather, devices, one-time and <28-day validity excluded; target-category gate), with annual/quarterly picks labeled with their period + monthly equivalent. Ranking never uses official.incl (reference-only).
- **Header (§12.3):** topbar slimmed via CSS (reduced padding, subtitle hidden ≤640px, 44px icon buttons); page name remains the per-screen view title. Search hero is the largest element on the home screen (56px input).
- **Text-bearing gradients** use --grad-aa (#5B2C83→#7A379E→#B01E63) for buttons/active states/user bubbles: white on the brand magenta #D63384 is 4.5007:1 (passes with zero margin and fails on tinted backgrounds); --grad-aa's worst stop is 6.54:1. Brand tokens --purple/--purple2/--magenta/--grad are preserved unchanged; --grad remains for decorative use.
- **Advisor first-line emphasis** uses CSS ::first-line on bot bubbles (styling only; sendChat/apiChat/verifyReply untouched).

## 4. Section 12 amendments

1. **Contrast ≥4.5:1:** every text/background pair introduced or touched was computed (WCAG relative luminance); all 39 asserted pairs pass in tests/redesign-dom-test.js. Worst pairs after fixes: white on brand magenta #D63384 = 4.50 (brand token only — no text-bearing surface uses it anymore; grad-aa worst stop 6.54), amber badge 4.82, green badge 5.41, disabled button 5.44, best-unit badge 5.64; trust badges 7.72–11.19, muted text 7.01–10.17, prices 9.85/11.77. Pre-existing failures fixed: dark links/ghost buttons (2.85 → 9.72), best-unit badge (4.44 → 5.64), staff price (3.16 → 5.66), danger button (4.38 → 6.54), disabled buttons (2.76 → 5.44), dimmed rows (opacity .45 → full-contrast desaturated), dark semantic badges (specificity collapse → explicit dark variants 7.42–9.64), modal close/checkbox/table-select targets.
2. **First screen:** search hero first, then divisions, then picks; sections separated with 22px spacing; no card pile-up above the fold beyond hero + tiles.
3. **Header:** slimmed (see §3); search box is the largest element on home.
4. **Trust badge:** full text once in the system status strip; package cards/rows show a dot with aria-label/title; detail modal and compare table keep the full pill. Reading of §2.4/§10 («no number without trustPill or written source»): every price sits next to its dot (whose accessible name is the full trust text + date), the system screen carries the full written summary at top, and detail/compare surfaces carry the full pill — satisfied without repeating badge text per row.
5. **Bottom bar:** exactly 4 SVG items (بحث · الأنظمة · المساعد · المزيد); Forms/Target/etc. inside More (MORE_VIEWS = forms, compare, general, target, calculators, settings, admin, coach); active logic preserved (division/system light الأنظمة; More views light المزيد).

## 5. Verification (§10) — method and results

- Build+test green per step with per-test numbers (§2). After each build only generated files changed (app parts/manifest/sw stamp; data chunks byte-identical content).
- DOM test (tests/redesign-dom-test.js, 138 passed / 0 failed): drives the real app source in a fake DOM — nav=4, pkgCard DOM order name→price→dot, trust pill exactly once on system screen vs dots on cards, capacity filter behavior (Gold 12→8 cards at ≤200GB), deep links #sys/#pkg, search answerCard + price-intent alternative, XSS probe renders as text, compare ordering/highlight, advisor rule answer (WE Gold 600 = 751.86) with no api/chat call, offline search proof, console-error capture (zero), untouched-screen byte comparison vs pre-redesign baseline, 39 contrast assertions, 44px CSS audit, no fixed width >320px in redesign CSS.
- Widths 320/390/1280 no-horizontal-scroll: verified here by CSS audit (no fixed widths >320px in redesign CSS, table wrappers scroll, body overflow-x clip, audit-identified guards: badge wrap, codes scroll, bigcode clamp, header min-width) — real-device rendering is parent's live check + 390px screenshot (unverified here).
- Dark mode: every new class uses theme variables with dark equivalents; contrast asserted for both themes.
- No new libraries/fonts/network requests: redesign components contain no fetch; DOM test asserts all runtime fetches are pre-existing relative data/api paths.
- Untouched screens (target/general/forms/calculators/settings/coach + WEAdmin file) behavior-identical: function bodies byte-compared to the pre-redesign staged baseline in the DOM test.

## 6. Unverified items

- Real-device rendering at 320/390/1280 and the 390px screenshot (parent, post-deploy).
- Amr's phone verdicts: card readability at mobile width, chat home button (pre-existing pending checks; home button kept, now SVG).
- Space copy sync of the redesign (parent).
- Screen-reader pass beyond aria labels on trust dots/nav/icon buttons.
- Gemini live behavior unchanged (quota state pre-existing; web search remains gated off per fix2).

## 7. Decisions for Amr

- Quick-start picks: keep the labeled fallback, or should «المفضلة» be seeded differently?
- Capacity filter excluding no-quota packages while active — acceptable?
- Compare trust row full pill (vs dot) — acceptable as decision surface?
- Carried over (pre-existing): AUTH_SECRET enablement, Gemini key rotation, Life IPTV add-ons, Sunday BSS captures.
