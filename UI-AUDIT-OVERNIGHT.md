# UI/UX + Functional Audit — WE Sales Hub (overnight, 2026-12-05)

Scope: curl audit of the live site (pre-fix deploy), code audit of `app-v2-source.js` + `vercel-site/css/style.css` + `vercel-site/index.html`, Node logic tests (parser, calculators, rate limiter), JSDOM smoke tests of the rebuilt bundle. No live browser was available to this worker — §6 lists what still needs one. **Nothing was deployed**; all fixes are local, bundle rebuilt, SW stamp bumped — ready for the coordinator to push.

SW stamp: `wesmart-20261205023029` (live) → `wesmart-20261205024518` (local, pending deploy).

---

## 1. Curl audit — live site (https://we-smart-system.vercel.app, pre-fix)

| Check | Result |
|---|---|
| `GET /` title | ✅ `<title>WE Sales Hub — منصة موظفي مبيعات WE</title>` |
| `GET /manifest.json` | ✅ 200, valid JSON, `name: WE Sales Hub — منصة موظفي مبيعات WE`, `short_name: WE Sales Hub` |
| `GET /sw.js` stamp | ✅ `wesmart-20261205023029` |
| `js/app.js.0..3` | ✅ 200 (43,847 / 44,737 / 44,991 / 331 B) |
| `js/app.js.4` | ✅ 404 (expected — loader stops) |
| `data/systems.json.0..9` | ✅ 200 (all) |
| `data/systems.json.10` | ✅ 404 (expected) |
| `css/style.css`, `js/{auth,store,search,advisor,chat,parser,admin,forms,app-loader}.js`, `data/sales-coach.json`, `icon.svg`, `sw.js` | ✅ 200 |
| **`icon-192.png`, `icon-512.png`** | ❌ **404 live** (valid PNGs exist locally) — see F1 |
| Forms (5 sampled, `.b64` parts): form-01 (2 parts, 137,648 B), form-03 (27,582 B), form-05 (48,132 B), form-31 (60,954 B), form-74 (6 parts, 448,539 B) | ✅ all decode to `%PDF-` |
| `POST /api/chat {}` | ✅ 400 `{"ok":false,"reason":"empty"}` — sane, no 500 |
| `POST /api/chat {"q":""}` | ✅ 400 `empty` |
| `POST /api/chat` malformed JSON | ✅ 400 (empty body, Vercel parse) — no 500 |
| `GET /api/chat` | ✅ 405 `{"ok":false,"reason":"method"}` |
| Rate limit: 35 sequential + 40 parallel empty-q POSTs | ⚠️ **no 429 observed** — see F2 |

### F1 — PWA icons 404 live → SW install was failing (FIXED locally, needs deploy + repo check)
`icon-192.png`/`icon-512.png` exist locally and are valid, but return 404 on Vercel — they are missing from the deployed tree (likely never landed in the GitHub repo the coordinator pushes from). Worse: `sw.js` used `cache.addAll(CORE)` with both icons in `CORE`; `addAll` rejects if **any** URL fails, so the service worker install has been failing entirely → no offline shell, no installability, despite the manifest looking correct.
- **Fixed locally:** SW install now caches CORE items one-by-one with per-item catch — a missing asset can no longer abort installation.
- **Coordinator must:** ensure `vercel-site/icon-192.png` and `icon-512.png` are committed in the GitHub repo (binary files — verify they actually upload), then deploy. Until then the manifest/apple-touch-icon point at 404s (degraded install prompt; SW now survives it).

### F2 — `/api/chat` rate limit never triggers live (flagged — chat worker's file)
The limiter (`vercel-site/api/chat.js`) is an in-memory per-instance `Map` (30 req/min/IP). Unit-tested in Node: correct in-process (429 at request #31). Live, 75 requests produced zero 429s — Vercel spreads requests across instances, each with its own bucket, so the effective limit is far above 30/min and unenforceable as a global cap. Not edited (another worker owns `chat.js`/`api/chat.js`). Recommendation: shared store (Upstash/Vercel KV) or accept best-effort and lower per-instance max. Note the limiter runs before the empty-q check, so empty requests do consume budget per instance.

---

## 2. Code audit — `app-v2-source.js` (fixed)

All `data-act`/`data-*` emitters were cross-checked against handlers — **no dead buttons found** (7 `data-act` values, ~50 `data-*` attributes, all wired; every `$('#id')` target exists). Defects found and fixed:

| # | Defect | Fix |
|---|---|---|
| J1 | **Manual-add crash:** `openManualAdd` read `$('#maDate').value` *after* `closeModal()` wiped the form → TypeError; sale saved but target view never refreshed | Capture `saleDate` before closing (smoke-verified) |
| J2 | **Roleplay race:** exiting training while a Gemini reply was in flight → `roleplay.history` on null → TypeError in `.then` | Null-guards in `rpTurn`/`rpScripted` |
| J3 | **Logout left stale topbar:** `renderNav` returned early when logged out without clearing `#roleBadge`/`#logoutBtn` → login screen showed "🛠️ مدير النظام" + 🚪 button | Reset both when `!session` |
| J4 | **Wizard trapped in chat-mode:** switching chat→wizard called `renderAdvisor` directly, leaving `body.chat-mode` on (nav+topbar hidden ≤900px, full-bleed wizard) | `renderAdvisor` now toggles `chat-mode` by mode |
| J5 | **FAB greeting consumed on login screen:** `_fabGreeted` was set while FAB was hidden (no session) → greeting never showed after login | Greet only when `session` exists |
| J6 | **Stale deep-link hash:** leaving a system page kept `#sys/<id>` in the URL (reload/share reopened the system) | `go()`/`goDivision()` clear `#sys|pkg` hash via `replaceState` |
| J7 | **Forms refetch per keystroke:** every character in the forms search re-fetched the cloud list (flicker + races) | Cache cloud list; typing redraws locally; forced refresh after upload/delete |
| J8 | **Chart.js leaks:** month switches re-rendered target view without destroying charts | `destroyCharts()` at top of `renderTarget` |
| J9 | **Compare toggle nuked the page:** full `render()` on every ⚖️ tap lost scroll + in-page filters | In-place button/counter update + toast |
| J10 | **Compare "best price" compared annual vs monthly head-on** (misleading highlight); used raw (un-edited) package names | Best computed on monthly-equivalent (annual/12, quarterly/3), ≈/شهر shown, mixed-period warning, effective names used |
| J11 | **Scroll jumps** on system filter/search and coach search re-renders (long pages jumped to top while typing) | `keepScroll()` preserves scroll position |
| J12 | **Official-price note lied when price missing:** `Math.abs(null - incl) > 1` is false → "✅ مطابق" for priceless packages | Null-price branch shows an honest warning |
| J13 | **Capacity calculator crash risk:** `prof` used without null-check if `usage_profiles` missing | Guard + message |
| J14 | **Calculator extras could go negative** (negative "first payment") | Clamp `extra ≥ 0` (down-payment was already clamped 0–90) |
| J15 | **CSV formula injection:** exported cells starting with `= + - @` would execute as formulas in Excel | Prefix `'` neutralization |
| J16 | **Import error was raw English** ("XLSX is not defined") if the SheetJS CDN failed | Arabic message when `XLSX` is undefined |
| J17 | **"Best day: 1 (0 units)"** insight on empty months | Shows "لسه مفيش مبيعات الشهر ده" |
| J18 | **Theme flash + ignored device preference:** theme applied only after the async bundle loaded (light flash for dark users every load); first visit always light | Inline head script in `index.html` applies saved/system theme pre-paint; `initTheme` respects it; `theme-color` meta syncs on toggle |
| J19 | **Modal:** no Esc-to-close, background page scrolled behind modal | Esc closes; `body.modal-open{overflow:hidden}`; `role="dialog"`/`aria-modal` |
| J20 | **Backup re-pick blocked:** file input kept its value, so re-selecting the same backup file fired no `change` | Reset input value after read |
| J21 | `visualViewport` **scroll** events forced chat to bottom, fighting user scroll-up while keyboard open | Scroll only updates `--vvh`; resize pins to bottom |

### Native `confirm()` → in-app modal (known minor item — DONE)
New promise-based `confirmModal(msg, {title, okLabel, danger})` reusing the existing modal CSS; destructive dialogs focus **Cancel**, Esc/backdrop = cancel, Enter confirms only non-destructive. Wired everywhere (zero native `confirm(` left in app + admin):
- `app-v2-source.js`: delete sale, delete cloud form, wipe all data, restore backup, **+ clear chat** (previously one-tap destructive with no confirm at all).
- `vercel-site/js/admin.js` (edited as part of this item; exposed via `WEUI.confirmModal`): delete package, delete system, reset all admin data.

### Verified OK (no change)
- `applyHash` on login/init/`hashchange` — correct; `#pkg` opens detail, `#sys` navigates; guarded by `session` + knowledge-loaded.
- FAB visibility rules (hidden logged-out and in advisor view; shown elsewhere) — correct after J5.
- Theme persistence (`wesmart.theme` in localStorage) — correct after J18.
- Chat async reply replacement is id-scoped (late smart replies can't overwrite newer answers) — good.
- `chatClear` now also resets `roleplay` state.

### Target-center import (Node-verified)
`parser.js` against `tests/test-sheet.xlsx`: header row 0, 28 rows → **FV 2, FBB 1, Mobile 2, GoldCandidates 1, Device 1, Service 2 (incl. Transfer 1), Total 2,837.99** (sales 2,427.99 + prepay 410) — exactly the expected figures. Re-import with known txn ids: **0 new events, 28 duplicates skipped**. Full UI flow (preview → Gold-confirm checkbox → save → re-import dedupe) passed in JSDOM (§5).

### Calculator math (spot-checked)
VAT 100→114, 114→100, 171→150 ✓. Installment: 2,400 with 20% down / 12 mo → 480 + 160×12 = 2,400 ✓; 999/6 → 166.50×6 = 999 (no rounding drift) ✓. Annual saving 171×12−1500 = 552 ✓. `twelveMonth`: monthly ×12, annual ×1, quarterly ×4, once ×1 ✓. `firstPayment` = setup + price ✓. Note: the installment calculator models **zero interest/fees** — it is labeled as a plain split; if WE installments carry fees, the copy should say so (flagged, §6).

---

## 3. CSS audit — `vercel-site/css/style.css` (fixed in new v8 section)

Contrast computed from hex values (WCAG ratios):

| Pair | Before | After |
|---|---|---|
| badge amber `#e08a00` on `#fdf0dc` | **2.39 FAIL** | `#9a5b00` → 4.82 ✅ |
| badge green `#1e9e62` on `#e2f5ec` | 3.02 | `#14703f` → 5.41 ✅ |
| badge red `#d64545` on `#fde7e7` | 3.70 | `#b3261e` → 5.53 ✅ |
| badge blue `#2f6fd6` on `#e3edfd` | 4.08 | `#1d4e9e` → 6.75 ✅ |
| light placeholder `#8a82a3` on white | 3.62 | `#6f6a7d` → 5.21 ✅ |
| coach-avoid `#b3261e` on dark card | **2.71 FAIL** | `#ff9d94` → 8.85 ✅ |
| logo-sub `#4b2a85` on dark topbar | **1.70 FAIL** | `#c9a8ff` → 9.10 ✅ |
| login input text (dark theme: `#f5f3fb` on forced-light field) | **1.00 invisible** | `color:#1d1430` ✅ |
| coach-say (dark text on light fallback bg in dark theme) | **1.01 invisible** | dark bg `#2a2440` ✅ |
| muted text (both themes), dark placeholder, buttons, nav, alerts | 4.96–12.81 ✅ | unchanged |

Other CSS defects fixed:
- **C1 `.kv b{white-space:nowrap}`** — long spec values overflowed/clipped on narrow screens (masked by `overflow-x:hidden`). Now wraps (`overflow-wrap:anywhere`).
- **C2 `.suggest-box` scroll dead:** `overflow:hidden` shorthand after `overflow-y:auto` killed scrolling of the suggestion list. Fixed to `overflow-x:hidden;overflow-y:auto`.
- **C3 Chat tables** could widen bubbles/page on mobile → `.msg-body{overflow-x:auto}`.
- **C4 iOS focus zoom:** form text was 15px (<16px triggers Safari auto-zoom, incl. chat input + login). ≤900px inputs/selects/textarea now 16px (table selects keep 13px density).
- **C5 Modal:** `max-height:92vh` → `92dvh` (+vh fallback), safe-area bottom padding; print hides modal/toast roots.
- **C6 FAB greeting/label** `nowrap` could overflow the right edge on ~320px screens → `max-width:calc(100vw - 104px)` + wrap. FAB bottom offset (92px + safe-area) vs nav pill (~62px + safe-area): ~30px clearance — **no overlap**, unchanged.
- **C7 Bottom nav ≤380px:** 6 nowrap labels ("المساعد الذكي" ≈70px) totaled ~357px > 320–360px viewports → overflow. Buttons now `flex:1 1 0;min-width:0` with ellipsis labels (`.navlbl` span added in `renderNav`).
- **C8 Role badge** used `rgba(255,255,255,.2)` from the old gradient topbar — invisible on the current light topbar. Now solid pill both themes.
- Chat heights audited: chat-mode uses `height:var(--vvh,100dvh)` (correct with keyboard); desktop `calc(100dvh - 215px)` + `min-height:430px` is fine (page scrolls on short windows). `.tblwrap{overflow-x:auto}` correctly contains wide tables (package table scrolls horizontally by design). Dead CSS from earlier design generations (`.hero`, `.tiles`, `.tile`) left in place — harmless, flagged for a future cleanup only.

`index.html` fixes: pre-paint theme script (J18), `fonts.gstatic.com` preconnect, PWA metas (`mobile-web-app-capable`, apple status-bar/title), `<noscript>` notice.

---

## 4. Files changed

| File | Change |
|---|---|
| `app-v2-source.js` | J1–J21 + `confirmModal` + `.navlbl` |
| `vercel-site/js/app.js.0..3` | Rebuilt: terser (compress+mangle) → 40,000-code-point split; 4 parts (43,834 / 44,998 / 45,044 / 4,234 B); reassembly byte-identical, `node --check` ✅ |
| `vercel-site/js/admin.js` | 3 native confirms → `WEUI.confirmModal` |
| `vercel-site/css/style.css` | v8 audit-fix section appended |
| `vercel-site/index.html` | Theme pre-paint script, preconnect, PWA metas, noscript |
| `vercel-site/sw.js` | Tolerant CORE caching + stamp `wesmart-20261205024518` |

Not touched: `vercel-site/js/chat.js`, `vercel-site/api/chat.js` (chat worker), data chunks, forms.

## 5. Tests run

- `node --check`: `app-v2-source.js`, `admin.js`, `sw.js`, reassembled minified bundle — all ✅.
- Parser Node test + dedupe re-import — ✅ exact expected figures (§2).
- Rate-limiter Node unit test — 429 at #31 in-process (live behavior = F2).
- Calculator arithmetic checks — ✅ (§2).
- **JSDOM smoke (rebuilt bundle, 34 checks): all pass, 0 window errors** — login (viewer+admin), dashboard, FAB rules, chat↔wizard `chat-mode` toggling, confirm-modal open/cancel/scroll-lock, chat answer, compare in-place toggle + counter, deep-link set/clear, logout badge reset, manual-add save→log→delete via modal, wipe cancel, calculators (VAT 114, capacity), forms render + search filter.
- **JSDOM import flow (9 checks): all pass** — preview totals (2,837.99, FV 2, Gold cand 1, 8 events), Gold-confirm checkbox → "Gold مؤكد", re-import dedupe (28 skipped, 0 new).

Note: `tests/node/test-c-target.js` harness loads `js/app.js` (pre-split path) and is stale — my smoke tests above supersede it for this audit; coordinator may want to update that harness to eval the concatenated parts.

## 6. Still needs a live browser (parent/coordinator)

1. **Deploy, then re-curl:** icons 200 (F1), `app.js.4` still 404, SW stamp `wesmart-20261205024518` served; confirm SW activates (DevTools → Application) and offline reload works.
2. **Real-device mobile (≤900px, esp. 320–380px):** bottom-nav labels (ellipsis at 320px acceptable?), FAB greeting fits, chat immersive mode with keyboard open/close (input stays visible, no jump), wizard reachable + 🏠 exit path, import-preview modal table scroll + confirm buttons reachable.
3. **iOS Safari specifically:** no focus-zoom on login/chat inputs now; `100dvh`/`--vvh` behavior with URL-bar collapse; PWA install prompt + icon.
4. **Dark theme visual pass:** login screen (typed text visible), coach "تجنب" lines, badges, topbar logo — contrast fixed by numbers, needs an eyeball.
5. **Confirm-modal UX:** focus order, backdrop tap, Esc, destructive focus-on-Cancel; modal over chat-mode; long modal (import preview) scrolling with `modal-open` lock.
6. **Chat autofocus:** chat input auto-focuses on entry (keyboard opens immediately on mobile) — decide if that's desired or should be removed.
7. **Package table horizontal scroll** discoverability on mobile (`.tblwrap` — consider a scroll hint/shadow if users miss columns).
8. **Print report** (target center 🖨️) on desktop + mobile share/print.
9. **Installment calculator copy:** confirm whether WE device installments include fees/interest — if yes, label the calculator as an estimate without fees or add the fee input.
10. **`/api/chat` rate limit (F2):** decide on shared-store limiter; re-test 429 live after any change.
11. **Back-button behavior:** deep links use `replaceState` (no history entries) — hardware back exits rather than returning to the previous view; confirm acceptable for the PWA, or switch `goSystem` to `pushState` + `popstate` handling.
