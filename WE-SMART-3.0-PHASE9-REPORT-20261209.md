# WE Smart System 3.0 — Phase 9 Report: Whole-Site Security / Performance / Mobile Review

**Date:** 2026-12-09/10 · **Build:** `wesmart-20261210023135` · **Status:** STAGED, not pushed (parent pushes)
**Gate:** PASS (exit 0, `tests/gate-report-20261210-024104.json`) · **Gold:** 391/391 · **Probe:** 155/155 · **Data:** 104/469 untouched, merged-v4 SHA `284e53c7…` unchanged, zero price changes, 11/11 functions
**Staging:** `.brief-staging/phase9-review/` (266 files) · **Backup:** `backup-pre-phase9-20261209/` · **Phase E plan:** `PHASE-E-ACCOUNT-PLAN-20261209.md`
**Audit sources:** `.phase9-scratch/security-findings.md` · `perf-findings.md` · `ux-findings.md`

## 1. Security review

**Findings: 0 critical, 2 high, 10 medium, 12 low (24 total). All fixed in code with permanent tests, except M3 (Phase E plan-only, by instruction).**

**No authentication bypass exists.** 177 unauthenticated live probes: every protected route 401 (all fact-overrides actions + rewrites), all forged tokens rejected (alg-none shape stopped at Vercel edge 403), retired `WE/WE` 401, static KB exposure 404, doc-upload traversal/nonce 400, lockout 429 at 5th failure (stable IP), chat limit 429 at 31st request/min. Genuine-viewer 403 paths are code-verified (no credentials held — stated limitation).

| ID | Finding | Fix |
|---|---|---|
| H1 | Internal stores silently downgrade KV → **public** Blob JSON (fixed pathnames) → volatile memory | `api/_storage.js`: production without KV refuses writes (503 `storage_unavailable`); memory only off-Vercel; `/api/health` reports backend + alarm |
| H2 | Forms/docs at public Blob URLs; `forms-list` returned raw URL to any viewer | pathname-only listing; downloads exclusively via authenticated proxy; 18-char random upload segments; doc payloads strip `blob_url`. **Amr action: re-upload existing forms/docs to rotate assumed-disclosed URLs** |
| M1 | pdf.js 3.11.174 CVE-2024-4367 in admin doc engine | pdf.js **4.2.67 self-hosted** (`js/vendor/`, ESM, `isEvalSupported:false`); Node smoke parsed a real PDF. Browser pdf.js parsing is not exercised by Node suites (stated) |
| M2 | SheetJS 0.18.5 CVE-2023-30533 / CVE-2024-22363 | SheetJS **0.20.3 self-hosted**, lazy SRI loader, `readWorkbookSafe` prototype-pollution guard + crafted-workbook regression fixture; BSS import awaits `WESMARTEnsureXlsx()` |
| M3 | Fast SHA-256 password hash + shared viewer password | **Plan only** (Phase E, Amr approval required) — scrypt per-account design in `PHASE-E-ACCOUNT-PLAN-20261209.md` |
| M4 | Non-revocable 12h bearer tokens | Token v2 `jti` (v1 grace-accepted), KV denylist `sess:deny:<jti>` (admin fail-closed, viewer fail-open+log), `POST /api/login?action=logout` revokes; client calls it on logout |
| M5 | Per-instance limiters, uncovered routes, IP-rotation bypass | Generalized KV limiter on every route (data 240, forms 120/30, text writes 60, audit 60, health 30, retrieval 120, feedback admin 60, doc-upload 30, num/meta 120, kb-admin/docs 120, chat 30 /min); per-account progressive login throttling; fallback maps capped 5000 |
| M6 | Forgeable/floodable/silently-lossy audit log | Client `POST /api/audit` removed (405; dead `auditPost()` deleted); retention 5000; `seq` + prev-hash chain with `verifyChain()`; retry-once + health alarm on write failure |
| M7 | CSV formula injection (unauthenticated via lockout username → audit CSV) | `'`-prefix sanitization in audit + health CSV writers; login user ≤254 |
| M8 | CSP whole-domain trust; lazy libs without SRI | `style-src-elem`/`style-src-attr` split, `script-src-attr 'none'`, `blob:` dropped from script-src; JSZip/Tesseract self-hosted; COOP/CORP `same-origin` |
| M9 | Chat `search` mode had no server env gate | Requires `WEB_SEARCH_ENABLED==='1'`, else `{ok:false,reason:'search_disabled'}` with no upstream call |
| M10 | Feedback PII redaction bypassable | Digit-space/dash/dot stripping, U+06F0–06F9 folding, landline + email patterns, cross-field check, export re-redaction; prices/dates survive (fixtures) |
| L1–L12 | decodeURIComponent, date validation, nonce replay, edited_value, KV timeout/INCR, RFC5987, SW r.ok caching (via perf P6), login hardening (caps, dummy-hash timing, aggregate viewer-login counter), audit coverage (update-candidate, token issuance), lockfile + `@vercel/blob` 2.0.1 pin, COOP/CORP, route-mode schema validation + roleplay digit stripping | All fixed; permanent tests in `security-test` (141/141), `api-test` (63/63), `ai-feedback-test` (70/70), `production-qa-security-extra` (34/34) |

Residual notes: Tesseract worker/core/lang and the blob browser client still load from jsdelivr at runtime (not simply self-hostable); server blob major aligned at 2.0.1. XFF-spoofing probe was inconclusive (audit egress proxy strips XFF) — Vercel platform populates XFF; flagged for dashboard confirmation, low risk.

## 2. Performance

Benchmark **46/46** (was 45/46 with the coldstart failure). Thresholds untouched; no baseline refresh.

| Metric | Before | After |
|---|---|---|
| coldstart.server_require_init_ms | 237.85 ❌ (threshold 230.15) | **115.58** |
| retrieval.cold_build_ms | 58.09 | **7.66** |
| assistant.p50 / p95 ms | 226.33 / 400.74 | **63.4 / 112.54** |
| search.p50 / p95 ms | 37.48 / 48.7 | **5.79 / 12.16** |
| weight.actual_first_load gzip | 423,939 | **306,436** (−28%) |
| weight.shell gzip | 333,415 | **301,136** |
| weight.precache gzip | 288,509 | 311,112 (complete shell, under 344,610 threshold) |

- **P1** Chart.js + SheetJS lazy (off critical path; SRI preserved). **P2** cached client index per kb_version — Gold answers **byte-identical** (0 diffs, verified 3×). **P3** admin bundle lazy — viewer boot fetches zero admin files (browser-verified). **P4** terser `js/min/` −73KB gzip. **P5** prebuilt server retrieval index (115KB gzip, KB-fingerprint-guarded runtime fallback — stale prices impossible). **P6** precache complete + offline boot verified after server kill; `r.ok`-only shell caching. **P8** SW stale-while-revalidate + vercel.json cache headers (vendor immutable; min/app.js SWR; index/sw must-revalidate). **P9** metric-matched Alexandria fallback `@font-face`. **P10** `/api/data?part=all` single-response envelope (client verifies chars+SHA-256; chunked fallback intact; 12 requests → 1).
- CWV proxy (local-serve, live Chrome blocked by sandbox egress — stated): desktop cold FCP/LCP 528ms, warm 236ms; mobile 390 Slow-4G+4×CPU LCP 3,068ms pre-optimization baseline (CDN excluded); Regular-4G LCP 1,084ms. Post-optimization wire weight −28% is the measured proxy improvement; real-device CWV remains Amr's phone pass.
- Benchmark flake honesty: under parallel-agent load on the shared 1.5-vCPU VM, latency metrics flaked (45/46); standalone 5/5 runs passed 46/46 (client coldstart 32–42ms vs 58.47 threshold) and the final quiet gate passed benchmark 46/46 ×3. No thresholds were loosened.

## 3. Mobile / WCAG 2.2 AA

Matrix: **140/140 states** (10 surfaces × widths 360/390/430/768/1024/1366/1440 × light/dark) pass every numeric gate (overflow/clip/FAB/navOverlap 0; contrast ≥4.67; touch ≥44; font ≥11; zero unnamed icon buttons/labels/heading skips). Probe full run: **155/155** (132 + 20 UX checks + 3 drawer checks).

Defects fixed (D1–D13 + drawer): modal focus trap/inert/restore + accessible name; **drawer given the same focus contract**; search chips update in place (focus retained); `aria-pressed` on system/coach chips; feedback focus restore + label association + Escape; labelled filter groups; `th scope`; health `role=status` + score text band (70.1 → «يحتاج شغل»); progressbar roles; forced-colors-safe selected cue (✓ + underline, zero layout shift); results `role=status` announcements.

**Phone-only checks NOT verified** (Amr's device is the verdict): real Gboard keyboard-up/PWA viewport, TalkBack (chips/modal/chart-table/health order), device rotation mid-conversation, Android font scale 130–200%, forced-colors on device, real-finger FAB/scroll, 200% pinch-zoom reflow, Arabic voice dictation. Environment limit: probes ran on puppeteer chrome-headless-shell via CDP (`/opt/meta-chromium/chrome` refuses to start in this environment); contrast from computed styles.

## 4. Phase E account plan (document only)

`PHASE-E-ACCOUNT-PLAN-20261209.md` — KV `we:users`, scrypt N=32768 versioned hashes, token v2 `{sub,role,branch,jti,tv,iat,exp}`, denylist + `token_version` revoke-all, roles admin/branch_admin/viewer/auditor, dual-accept → pilot → `AUTH_SECRET` rotation cutover, rollback path, and **7 decisions for Amr** (role set, viewer-visible attribution, feedback reporter identity, admin TTL/step-up, username form, Space store sharing, per-user target namespacing). No account-model switch implemented; Phase 9 shipped only the compatible prerequisites (jti/denylist/logout, fail-closed storage, audit integrity, per-account throttling).

## 5. Test results (final gate `gate-report-20261210-024104.json`, exit 0)

build pass · ai-eval 410/410 · fuzz 1907/1907 · qa-sweep 2099/2099 · qa-sweep2 24845/24845 · chat 72/72 · guard 40/40 · api 63/63 · xss 34/34 · advisor-budget 35/35 · dialect 159/159 · server-facts 181/181 · gold-prices 173/173 · **security 141/141** · textedit 101/101 · numedit 56/56 · **Gold 391/391** · kb-unification 30/30 · provenance-leak 24/24 · billing 25/25 · conflict-registry 41/41 · update-pipeline 34/34 · fn-consolidation 47/47 · doc-intelligence 73/73 · kb-admin 114/114 · kb-phase5-e2e 75/75 · feat-merge 48/48 · forms-integrity 15/15 · retrieval 137/137 · health-center 62/62 · ai-feedback 70/70 · health-ui 12/12 · 583 Development 408/408 · probe-fixtures 15/15 · benchmark 46/46. Standalone: probe 155/155, production-qa-security-extra 34/34. Invariants: data SHA unchanged, 11/11 functions.

## 6. Remaining / next

1. **Parent pushes** `.brief-staging/phase9-review/` (chunked ≤3MB — vendor fonts/cmaps dominate), verifies READY + sw `wesmart-20261210023135` + 401 gates + CSP headers, then Space port.
2. **Amr:** re-upload existing forms/docs (H2 URL rotation); combined phone pass (incl. drawer/modal keyboard flow, offline boot, Targets lazy Chart, BSS import); BSS Tier-1 numbers; Phase E decisions (7 listed).
3. Deferred polish (documented, low value): CSS minification (~5–8KB gzip), textedit.js split (~11.6KB), `_kb.js` loadKb cold cost (~100ms of the 115.58ms server coldstart), Tesseract/blob-client self-hosting.
