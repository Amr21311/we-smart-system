# FIX2 Report — 6 fixes (2026-12-06)

Executed in order. After every item: `npm run build && npm test` (full chain, exit 0 every time).
Staging: `.brief-staging/fix2-item-1` … `fix2-item-6`, each with `COMMIT.txt` (parent pushes in order).

## Test numbers (per battery, pass/fail)

| Battery | Before | After item 1 | After item 2 | After item 3 | After item 4 | After item 5 | After item 6 (final) |
|---|---|---|---|---|---|---|---|
| chat-test | 55/0 | 55/0 | 55/0 | 55/0 | 55/0 | 55/0 | 55/0 |
| guard-test | 21/0 | 21/0 | 21/0 | 21/0 | 21/0 | 21/0 | 21/0 |
| api-test | 35/0 | 35/0 | 35/0 | 35/0 | 35/0 | 35/0 | 35/0 |
| ai-eval | 401/0 | 401/0 | 401/0 | 401/0 | 401/0 | 401/0 | 401/0 |
| fuzz-overnight | 1879/0 | 1879/0 | 1879/0 | 1879/0 | 1879/0 | 1879/0 | **1899/0** |
| qa-sweep | 1908/0 | 1908/0 | 1908/0 | 1908/0 | 1908/0 | 1908/0 | 1908/0 |
| qa-sweep2 | 24854/0 | 24854/0 | 24854/0 | 24854/0 | 24854/0 | 24854/0 | 24854/0 |
| xss-test | 33/0 | 33/0 | 33/0 | 33/0 | 33/0 | 33/0 | 33/0 |
| zero-sweep | 5722 attempts/0 | — | — | — | — | — | 0 failures (0 distinct patterns) |
| zero-sweep2 | 527/0 | — | — | — | — | — | 527 attempts/0 |
| fuzz-zero | 78/0 | — | — | — | — | — | 78/0 |
| fuzz-zero2 | 70/0 | — | — | — | — | — | 70/0 |
| fuzz-zero3 | 63/0 | — | — | — | — | — | 63/0 |

No item regressed any battery; nothing was reverted. (Item 5's first test run was interrupted by a runtime restart after its build completed; the run was repeated in full and passed — noted for honesty.)

## Item 1 — Web search promise removed while grounding quota is dead
- Evidence: live `POST /api/chat {mode:"search"}` → `{"ok":false,"reason":"upstream_quota"}` (re-verified 2026-12-06, 4th confirmation); grounded mode same minute → `ok:true` with a correct reply. The Gemini key lives in Vercel env; its billing/quota console is not readable from here — stated plainly. The pattern (grounded works, google_search tool 429s) matches Google Search grounding's separate, much smaller free quota being exhausted.
- Fix (`app-v2-source.js`): `WEB_SEARCH_ENABLED = false` gate with re-enable condition in the comment (flip only after a live search request returns `searched:true` with sources). While off: UI never calls search mode, smart replies are grounded-only, `didSearch` can never be true so no «ببحث الإنترنت» label/sources/web header can render. Server search handling in `api/chat.js` untouched (dormant).
- What the user sees now for a live-info question: the rule answer immediately (primary, as always); then either a grounded smart reply («✨ رد ذكي مبني على بيانات الشركة الرسمية») if Gemini answers, or — when the question wanted live info / facts were thin and the smart layer is unavailable (quota etc.) — the rule answer plus one quiet muted line: «ℹ️ البحث الحي غير متاح حاليًا — الإجابة دي من بيانات الشركة الرسمية بس.» Never an error bubble: `showSmart` returns false on any non-ok reply and the rule bubble stays.
- Files: `app-v2-source.js`, generated `vercel-site/js/app.js.0–3`, `app.manifest.json`, `vercel-site/sw.js` (stamp).

## Item 2 — CSP hashes
- Was: theme-script hash `sha256-9Wwyo5jR…` missing from CSP; orphan hash `sha256-ddpdrfb/…` matched no script; only the serviceWorker hash was correct.
- Fix: moved both inline scripts to external files (`vercel-site/js/theme-init.js` — parser-blocking in `<head>`, still pre-paint; `vercel-site/js/sw-register.js`), removed all `sha256-…` entries from CSP `script-src`. Added `verifyCspHashes()` to `scripts/build.js`: recomputes inline-script hashes from the shipped `index.html` and fails the build on any missing/orphan hash. Build now prints `csp: inline-script hashes verified (0 inline script(s))`.
- Proof: a temp copy with a deliberately orphaned hash fails the check (exit 1, «BUILD WOULD FAIL: CSP hash mismatch»); the broken copy was not shipped.
- Files: `vercel-site/index.html`, `vercel-site/vercel.json`, `vercel-site/js/theme-init.js` (new), `vercel-site/js/sw-register.js` (new), `scripts/build.js`, `vercel-site/sw.js` (stamp).

## Item 3 — package.json
- Restored: `private: true`, real description (WE Sales Hub — WE sales employee system…), scripts `build`, `test`, `test:chat`, `test:guard`, `test:api`, `test:ai`, `test:fuzz`, `test:qa`, `terser` under `devDependencies`. `npm run build` verified working; `test:chat/guard/api` each verified running their battery.
- Discrepancy recorded honestly: the pre-brief GitHub `package.json` was already an npm-init default at version `1.0.0` with empty description — there is no evidence in the repo of a richer prior file or another version number. Version set to `2.0.0` for the current system generation per instructions.
- Files: `package.json`, `vercel-site/sw.js` (stamp).

## Item 4 — Number guard single source
- Reality check: the guard existed ONLY in `app-v2-source.js`; `chat.js` had no copy and no export. Moved the implementation verbatim into `vercel-site/js/chat.js`, exported as `WEChat.verifyReply` (+ `_canonNum`, `_numsIn`), deleted it from `app-v2-source.js`; the app now calls `window.WEChat.verifyReply`. `tests/guard-test.js` updated to load the guard from WEChat exports instead of extracting it from the app source (same 21 assertions, all green). App bundle shrank 149,591 → 147,710 bytes.
- Files: `app-v2-source.js`, `vercel-site/js/chat.js`, `tests/guard-test.js`, generated app parts + manifest, `vercel-site/sw.js` (stamp).

## Item 5 — referrerpolicy
- `referrerpolicy="no-referrer"` restored on both CDN scripts (xlsx, chart.js), integrity + crossorigin kept.
- Files: `vercel-site/index.html`, `vercel-site/sw.js` (stamp).

## Item 6 — fuzz-overnight 1879 vs 1885: the 6 checks explained
Method: fetched engine+data+fuzz at brief-baseline commit `78fc53cadc7c41ebe645ab5bdd8f5fca9e571b1f` (reproduces 1885/0 exactly) and at pre-brief `e01c34c3` (already 1879/0 — the drop predates the A-Z brief), instrumented `check()` to record every check name in both trees, diffed the multisets (old 1885, new 1879; net −6 = −16 +10).

The test file itself lost NO assertion: old-vs-current `tests/fuzz-overnight.js` differs only in the fz-gm04 assertion (282.5 removal). Every disappeared check is a **dynamic** invariant (`[price-exists X]` per «X ج/شهر» figure in an answer, `[pick-current id]` per recommendation pick) that vanished because answers changed during the zero-sweep/wala fixes:

| Phrasing | Lost checks | What they tested | Why they vanished |
|---|---|---|---|
| fz-c07 «Nitro 29 vs Nitro 58» | 5× price-exists (21.43, 150, 214.29, 428.58, 964.29) | each leaked tier figure exists in data | old compare answer leaked the whole Nitro tier list; fixed compare prices only the 2 named tiers |
| fz-c20 «نيترو 105 ولا نيترو 150» | 5× price-exists (21.43, 41.43, 82.86, 428.58, 964.29) | same | same leak, same fix |
| fz-r20 «400 جيجا بميزانية 900» | 3× price-exists (606.1, 706.8, 719), +1 (912) | figures in the recommendation | budget-honesty rewrite: exact-quota headline SUPER 400GB 661.20 + flagged faster Life 800 |
| fz-b14 «موبايل تحت 50 جنيه» | 2× pick-current + 2× price-exists, +2 +2 | picks are current packages; figures exist | picks changed (nitro-15→nitrox-social-29 etc.) — count-neutral, different ids |
| fz-p18/p19/p22/p33/p41/p43 | +1 price-exists each | figures in price answers | answers gained a figure (annual equivalents etc.) |

Every vanished figure is still covered elsewhere (21.43: 11 checks remain; 428.58/964.29: 8 each; etc.). Restoration: converted the lost dynamic coverage into stronger explicit assertions — `fz-c07x`/`fz-c20x` (compare answers contain the two named tiers' prices and do NOT contain the leaked tiers' prices) and `fz-r20x` (exact-quota headline within budget; faster alternative flagged). Result: **fuzz-overnight 1899/0** (317 phrasings), above the 1885 baseline with stricter semantics.
- Files: `tests/fuzz-overnight.js`, `vercel-site/sw.js` (stamp).

## Not verified / open
- Gemini grounding quota/billing console: not readable from here (key is in Vercel env). Search re-enable is gated on a live `searched:true` proof, which cannot be produced while quota is exhausted.
- Live browser verification of the new UI behavior (item 1 note rendering, item 2 theme/SW external scripts, CSP console cleanliness) — parent to verify after push; local build + batteries are green, and CSP was verified by recomputation, not by a browser console.
- Space sync of these changes: parent's step after push (Space has no api/chat search path; items 2/3/5 are Vercel-only surfaces; item 4 guard location and item 6 assertions are engine/test-level).
- Amr's data untouched (no data files changed in any of the 6 items).
