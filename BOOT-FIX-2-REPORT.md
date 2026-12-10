# BOOT FIX ROUND 2 — old service worker trap on Amr's phone

## Root cause (reproduced headless, Amr's exact symptoms)

Fresh profiles booted the round-1 build to login in ~5s, so the build was healthy; the failure was device-persistent state. Reproduction with an old SW cache generation + old long-lived HTTP cache headers (`max-age=3600` on unversioned `/js/*`) + a chunk set mismatched with its manifest reproduced Amr's phone exactly: recovery card, «مسح الجلسة والكاش» clicked, recovery card again. Captured mechanism:

1. Mixed-generation chunks fail SHA verification in `verified()`.
2. Round-1 self-heal purged Cache Storage + unregistered SWs, then plain `location.reload()`.
3. On the next boot, the mismatch path fell back to the **legacy sequential loader, which booted the same unverified mixed chunks** → `SyntaxError: Unexpected string` in the blob script → no boot signal → watchdog → recovery card.
4. The purge could never win: the SW precache (`c.add(u)`) and its stale-while-revalidate background fetch both respect the HTTP cache, so the stale chunk (stored under `max-age=3600`) was re-precached/re-served after every purge. Reset looped forever.

## Fixes

- **app-loader**: every boot fetch is `cache:'no-store'` (one boot = one server generation). Chunk mismatch refetches the whole set no-store and re-verifies (up to 3 rounds); a mismatched set is **never** booted — legacy load is only for missing manifest/crypto, and a mid-sequence legacy failure heals instead of booting a partial set. Progress-aware watchdog (12s no-progress / 30s cap). Window `error`/`unhandledrejection` before the boot signal heal immediately; blob `onload` without boot signal heals in 3s. Self-heal purges session token + ALL Cache Storage + ALL SW registrations, then navigates with a cache-busting query (`?wesmart-heal=…`). Recovery card shows the captured boot reason.
- **sw.js**: precache with `cache:'reload'` requests; `/js/`+`/css/` are network-first with `cache:'no-cache'` revalidation (Cache Storage only as offline fallback); page `no-store`/`reload` fetches honored network-only. Activate already evicts non-current caches + `clients.claim()`.
- **vercel.json**: unversioned `/js/min/*`, `/js/app.js.*`, `/js/app.manifest.json` now `Cache-Control: no-cache` (was `max-age=3600, stale-while-revalidate=86400`).
- **app init**: `__wesmartBooted` set only after a successful render; init throw falls back to a bare login render, else surfaces `__wesmartBootError` to the watchdog.
- **store**: typed `LS.get` — shape-mismatched stored values fall back to defaults with the raw value preserved under `wesmart.<key>.shape-backup` (no silent data loss; Amr's 104/469 untouched).

## Permanent gate tests (new, run in `npm run gate` step 6b)

- `tests/boot-fresh-test.js` — real Chrome + real vercel.json CSP/headers, fresh profile: login ≤5s, zero CSP violations, zero console errors/exceptions; reload stability; corrupt localStorage shapes; stale admin token + data 401 → login with session cleared. **12/12.**
- `tests/boot-sw-heal-test.js` — old SW cache + old HTTP-cache headers + manifest-mismatched chunks → recovery card (unverified chunks never booted, no SyntaxError); current build + ONE reload → login with no clicks, old cache evicted, stable next reload. **9/9** (3 consecutive runs; one gate-run race on the 250ms heal-guard clear fixed by polling).
- `tests/boot-resilience-test.js` updated: **38/38** (no-store fetches, refetch-never-legacy, headers no-cache, SW reload-precache + network-first, typed LS guard).

## Gate

See COMMIT.txt for the final gate report id and per-suite numbers. Data 104 sale events / 469 payments untouched; `data/merged-v4.json` SHA unchanged (gate invariant). KB/data build outputs deliberately excluded from this staging (OneHome pins settle separately).
