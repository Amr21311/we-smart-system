# WE Sales Hub — Data Integrity Audit (overnight, 2026-12-05)

Scope: `data/merged-v4.json` (63 systems / 421 packages), live chunks
`vercel-site/data/systems.json.0-9`, `data/kb-index.json`, forms catalog vs
`vercel-site/forms/`. Non-price fixes only — **no existing price value was
changed** (verified by an automated price-diff guard: the only price-field
changes are the two sanctioned `price_incl` field-normalizations in §B).
Price verification remains the price worker's stream; every price question
found is flagged in §4 with candidates, not applied.

Method: full structural scan (duplicates, missing fields vs siblings, types,
refs, procedure/code/fee shapes, variant matrices, forms files, chunk/KB
consistency), fixes applied only where evidence exists **inside the data**
(sibling patterns, fields already present, text already in the record).
Baselines before changes: qa-sweep2 12,948✓ / qa-sweep 1,871✓ /
chat-test 55✓ / ai-eval 64✓ (all 0 failed).

---

## 1. Scan results by category (pre-fix)

| Category | Result |
|---|---|
| Duplicate system ids / package ids | **0** (63 systems, 421 packages, all unique; device ids also unique, no package collisions) |
| Packages with `price_incl` but no name; packages missing id/name | **0** |
| Numeric fields with wrong types (strings/bools) | **0** in packages (all price/quota/speed fields int/float/null). **6 system fees** had string `amount_incl` → fixed §F |
| Broken `successor` refs | **0** — all 12 grandfather systems point at existing systems |
| Grandfather systems missing `availability_note` | **0 missing**; 2 notes lacked page evidence → fixed §J |
| Grandfather packages missing note | **0** (6 FMC packages all carry evidence notes) |
| Systems missing description / name_ar / official_url | **0** (all 63 complete; 30 direct + 33 search te.eg URLs) |
| Codes missing service names | **0** (general 197 + system 254 all have `code`+`service`) |
| Duplicate general code | **1**: `*222*1*2#` twice (same service, 2 categories) → fixed §E |
| System codes absent from general master list | **6** (old-control-kix `*666*12/20/30/40/60#`, `*666*4#`) → fixed §E |
| Procedures malformed | **23** with `steps: []` (title carries full text) across 10 FBB systems → fixed §C. All other 65 system + 14 general procedures well-formed |
| Forms catalog → files | **0 defects**: 74/74 entries, `forms-catalog.json` ≡ `general.forms` (deep equal), every `.b64` part present & contiguous, part sizes sum to catalog `size`, no orphan files |
| Packages missing `price_incl` where siblings priced | **39** pre-fix (fv-features 23, fv-marketing 2, we-life FMC 5, tazbeet-old 4, we-club 4, biz-internet 1) + 18 SMS system-wide excl-only → 2 fixed §B, rest flagged §4.1 |
| Packages missing quota fields vs siblings | indigo-open-52 (by design, §4.4), gf-control ×4 + club-control ×2 (quota only in features text → fixed §G), OneHome voice50 minutes ×40 (→ fixed §H), Super Kix ×7 (social-restricted quota, §4.4) |
| `cross_refs` shape / targets | 13 string-form refs (app tolerates) → normalized §D; **6 refs target `GEN`** (a division, not a system) — app silently drops them → flagged §4.6 |
| Conflicts registry shape | #21/#22 used `title` while app renders `topic` (**blank headings in UI**), #22 missing `pages`, #1–20 missing `id`/`status` → fixed §A |
| Variant completeness — Gold | Home 6/6 + Standalone 6/6 ✓; staff50 present 600+ both variants, 300 correctly null (matrix note: staff discount from 600). Regular prices = matrix ✓. **staff50 package ≠ matrix on all 5 Home tiers** → flagged §4.3 |
| Variant completeness — OneHome | 73 = voice40 17M+16A, voice50 17M+16A, Sa7el 1, Sonic-OH 6 — symmetric ✓ except MAX+ annual + Sa7el voice50/monthly missing → flagged §4.5. `family` missing on 40 → fixed §H; `minutes_local_gov` missing on 40 → fixed §H |
| Variant completeness — Space | Speed-tier pairing complete except SUPER 100 annual + MAX+ 500 annual missing; Sa7el `speed_mbps` missing → flagged §4.5. (Annual ULTRA/MAX label swap is conflict #1, already registered) |
| Variant completeness — Air / Life / Nitro | Air 6 tiers × pre/post ✓ + 4 addons ✓. Life 7 current ✓ + 6 FMC legacy. Nitro/Nitro-X/Extra quota_mb complete ✓ |
| `kb-index.json` consistency | Counts matched except **`source_page: null` on all 63 systems** (generator read singular field; data has `source_pages[]`) → fixed on regen §3 |
| Chunk consistency | Pre-fix chunks already byte-exact (concat == merged, 60,000-char splits) ✓ |
| Encoding corruption | **0** U+FFFD / control chars in data (terminal `��` artifacts were display-only; verified by codepoint) |
| `source_pages` vs package pages | 4 systems missing package pages (fv-features 116/117, we-life 20, tazbeet-old 2, we-business-internet 66) → fixed §I |
| By-design nulls verified | Prepaid deposits null (postpaid-only pattern) ✓; Ardy pooled minutes nulls with `minutes_note` ✓; Gold 300 staff50/we_flight nulls ✓; free features `price_incl: 0` ✓ |

## 2. Fixes applied (all evidence-internal; titles/prices untouched)

- **§A Conflicts registry** (`conflicts`): #21/#22 `topic := title` (fixes blank
  UI headings — app renders `c.topic`); #22 `pages: [54,191]` (from its own
  detail text); #1–20 `id: conflict-01…20` + `status: open`; #21
  `status: resolved`. Registry now uniform: 22 entries, 21 open / 1 resolved.
- **§B fv-marketing-calls price fields**: `commercial-name-fv`,
  `commercial-marketing-call-fv`: `price_incl := price_incl_monthly` (68.4).
  Evidence: sibling `cnam-marketing-fv` carries `price_incl ==
  price_incl_monthly`; `priceOf()` ignores `price_incl_monthly`, so both
  packages displayed “—” despite a known incl-VAT price in the record.
  Field normalization, not a price derivation.
- **§C Procedures**: filled `steps` for the 23 empty-steps procedures by
  splitting their own title text (`:` / `←` / `+` / `؛` structure; single-
  sentence titles become one verbatim step). Titles unchanged (all
  title-keyed search/tests unaffected). Fixes the “جهّز للعميل” copy output,
  which previously produced an empty steps list for these 23.
- **§D cross_refs**: 13 string refs → `{system, note:""}` (uniform shape).
- **§E Codes**: removed duplicate general `*222*1*2#` (kept `شركات` copy;
  the WE Business Value system listing remains); added the 6 missing
  old-control-kix codes to `general.codes` under the existing
  `Old Control Kix` category (service text verbatim from system entries);
  dropped redundant `purpose` key from 17 system codes (`purpose == service`
  in all 17; app reads `service` only). General codes: 197 → **202**.
- **§F Fees**: 6 fees with string `amount_incl` (ranges/explanations) rendered
  as “—” (`fmtMoney` rejects strings) and their text was invisible. Moved the
  text into `notes` (merged with existing notes), removed `amount_incl` key —
  app now shows “حسب الشروط” + the full text. Fees: we-ardy-home &
  we-ardy-business setup costs, fv-features & fv-line-services مقايسة,
  fv-international deposit, fv-line-services call rates.
- **§G quota_mb from features text**: gf-control-25/40/65/100 →
  400/700/800/800; club-control-32/50 → 1000/2000 (exact MB figures already
  in their `features`; `quotaGB()` now sees them).
- **§H Sibling-pattern structural fills** (unanimous sibling patterns only):
  gf-control ×4 + club-control ×4: `billing: prepaid, period: monthly,
  category: mobile-prepaid`, family (`Tazbeet` / `WE Club`), sibling tags —
  every other Control/Kix/Tazbeet package in the dataset is prepaid/monthly;
  without `period` they vanished under the UI period filter.
  bizair add-ons ×6: `period: once` (their notes: “Onetime & Renewable”),
  `billing: postpaid`, family `WE Business Air Add-Ons`, sibling tags,
  `quota_gb = quota_mb/1000` (main bizair packages carry both fields at
  /1000). `biz-internet-500`: `period: monthly` (features: renews with the
  bill date). OneHome: `family` on 40 (voice50 → `WE OneHome`, sonic-oh →
  `WE Sonic`, Sa7el → `WE OneHome Sa7el`); `minutes_local_gov` on 40 from
  `voice_scope` (voice50 monthly 2500 + `minutes_we_mobile` 1250; annual
  30000/15000; voice40 = `voice_minutes` 600/7200) — voice50 cards
  previously showed no minutes. `dev-huawei-cat4-home4g`:
  family/category/billing/period/tags from the 10 sibling devices.
- **§I source_pages**: appended package pages missing from system lists
  (fv-features +116,117; we-life +20; tazbeet-old +2; we-business-internet +66).
- **§J GF evidence**: `grandfather-control` note += `(ص71–72)`,
  `system-12pt` note += `(ص68، ص71)` — page refs from their own
  `source_pages`.
- **§K** Deceased-line general procedure: added `id: proc-deceased-line`,
  `category: خط أرضي`, `keywords` from its own title/documents (was the only
  general procedure without id/category/keywords).
- `meta.cleaned` provenance appended.

**Chat fixes (battery gate — see §5):** two surgical hunks in
`vercel-site/js/chat.js`, both fixing chat answering defects my data exposed,
**not** data defects: (1) named-system cheapest pool no longer excludes
0-price packages when intent is `cheapest` (free CNAM was hidden behind
68.40 “cheapest”); (2) `priceAnswerFlagged` now hedges when the query names
a Latin family word (MEGA/ULTRA/SUPER/MAX) absent from the matched package
(“سعر MEGA 100GB” silently returned SUPER 100GB; pre-existing, reproduced
verbatim on pre-fix data). Exact diffs are in the coordinator report;
chat.js was under concurrent edit by the chat stream — **preserve these two
hunks on merge**.

## 3. Chunks & KB index

- Chunks regenerated: 10 parts (`systems.json.0–9`, 60,000-char splits, last
  part 23,585), concatenation byte-identical to `merged-v4.json`
  (563,585 chars), JSON parses. No stale parts.
- `kb-index.json` regenerated, same schema: totals
  `{systems 63, packages 421, priced 356, official_prices 87, codes 202,
  procedures 14, forms 74}`, conflicts 21 open / 1 resolved,
  `source_page` now populated from `source_pages[0]` (was null ×63).
  Note: existing KB semantics preserved — `totals.codes/procedures/forms`
  count the `general.*` collections (system-level codes 254 / procedures 88
  are additional).

## 4. Flagged — needs PDF / BSS / price-worker evidence (not fixed)

### 4.1 Missing `price_incl` (58 packages have no displayable price)
- **fv-features 23**: 17 with excl figures (×1.14 candidates: auto-transfer
  5→5.70, civil-defense-135 100/yr→114, smart-business 10→11.40,
  nonres-tracking 1.67→1.90, callerid/conference 4→4.56, waiting/hotline/
  shortnums/codeblock 2→2.28, polarity 8.33→9.50, hide-callerid 2.5→2.85,
  keep-connected 90/75/60→102.60/85.50/68.40, silver 5→5.70, fav-number
  10→11.40, intl-premium 3→3.42). Not applied: no fv-features sibling pair
  proves the ×1.14 rule, and conflict #18 (p6 vs p209 feature prices) is
  open. 6 are price-note-only by design (baqty −25% bundle, secret/public,
  CPE-connect, directory-140, civil-hotline).
- **we-business-sms 18**: `price_excl` only (60→68.40 … 16,800,000→
  19,152,000 at ×1.14; per-SMS rates internally consistent). VAT treatment
  to confirm — whole system currently displays “—” prices.
- **tazbeet-old gf-control 4**: excl 25/40/65/100. Candidates ×1.14
  (28.50/45.60/74.10/114) vs prepaid ratio ≈1.4286 from oldtaz/club
  (35.72/57.14/92.86/142.86) — ratio not uniform dataset-wide (Super Kix
  ≈1.45), so BSS/PDF must decide.
- **we-club club-control-32/50**: excl 32/50 → ×1.14 (36.48/57) vs ×1.4286
  (45.72/71.43). club-control-85/130: no price/content in PDF (notes say so).
- **we-life FMC 5**: `price_incl: null` by design (“يُؤكد من السيستم الحي”;
  FMC 950 example proves nominal ≠ incl). Keep flagged until BSS check.
- **price_egp ambiguity (7)**: roaming ×6 + biz-internet-500 carry
  `price_egp`, which `priceOf()` displays as the incl price. Incl-vs-excl
  unverified.

### 4.2 Name/price inconsistency
- **bizair-add-on-780**: name/id say 780, price 98.50. Sibling add-ons price
  at incl/nominal ≈1.231 (17→20.94, 52→64.03, 115→141.59, 1040→1280.45,
  1270→1563.63); 98.50/1.231 ≈ 80. Likely “80” misprinted/extracted as
  “780” — verify PDF p65 before touching name/id (id change breaks links).

### 4.3 Gold staff50 package vs matrix
Package `staff50_price_incl` exceeds the staff50 matrix cell at the same
Super tier on all 5 Home tiers (600: 452.41 vs 451.86; 890: 664.72 vs
663.90; 1200: 891.67 vs 890.58; 1500: 1111.30 vs 1109.94; 2300: 1697 vs
1695). Regular prices match the matrix exactly. Both claim p36 — price
worker to resolve against the PDF lower table / BSS. Standalone staff50
values equal the Home package values.

### 4.4 Quota gaps judged by-design (no fix)
- **Super Kix ×7**: data quota is social-app-restricted and split (social
  units + FB/WA/IG MB + streaming units); a single `quota_mb` would
  misrepresent it as general quota. Left quota-less (advisor already
  excludes quota-less bundles for ≥50GB needs).
- **indigo-open-52**: no included GB — 200MB/5EGP is the out-of-bundle
  rate (`mobile_internet` field, labelled in UI). Correctly quota-less.
- **New/Old Kix ×10, Old Tazbeet ×4**: price-only in the PDF (no quota/
  minutes content in data) — content gap for PDF audit.
- **club-control-85/130 quota**: content absent from PDF per notes.

### 4.5 Variant gaps (need PDF confirmation, prices cannot be invented)
- Space: SUPER 100 annual (1200GB) missing; MAX+ 500Mbps annual missing;
  Sa7el `speed_mbps` missing.
- OneHome: MAX+ annual missing; Sa7el voice50 + monthly missing.
- OneHome annual voice-component multipliers vary (voice40 annual 440 ×14 /
  480 ×3; voice50 annual 500) while component sums check out exactly —
  verify against the PDF annual table (price stream).

### 4.6 App-visible data issues needing app-side support
- **6 `cross_refs` target `GEN`** (fv-marketing-calls, fv-line-services,
  we-gold, we-pay ×2, child-parental-control): notes reference the forms
  section; the app filters refs to real systems, so these notes never
  render. Data cannot express a forms-view link in the current schema
  without mislinking — needs app support for division/forms refs (or a
  coordinator decision to repoint).
- **30 system-vs-general code service wordings differ** (mostly legitimate
  system-specific phrasing). One real meaning conflict beyond registered
  #16: old-control-kix `*414#` = “الباقات الإضافية” vs general “الاستعلام
  عن الباقة / المتبقي” — PDF check.
- **7 systems lack `system_features` and/or `conditions`** (grandfather-
  control, nitro-extra, we-business, we-business-internet, mobile-vas,
  mobile-line-lifecycle, migration-rules, gen-service-contract,
  email-accounts) — PDF content gaps; cards simply don't render.
- we-life FMC stubs lack category/tags/features (minimal legacy records;
  adding bundle-home category could make unpriced legacy bundles
  recommendable — left as-is).
- we-air add-ons lack `features` (info carried by quota_mb/notes/tags).
- `fee-check-avail` `source_page: null` (BSS-sheet sourced, notes explain);
  4 fees use `amount` instead of `amount_incl` (app handles both; VAT
  semantics unverified, left).
- 135 packages where `price_incl ≠ price_excl×1.14` — known fee-inclusive
  pricing across the dataset, price-stream territory, not structural defects.
- Installment arithmetic conflicts #4/#20 already registered (B320-923,
  MF296R) — unchanged.

## 5. Batteries

Baseline (pre-change, chat.js before concurrent chat-stream edits):
qa-sweep2 **12,948✓ 0✗** · qa-sweep **1,871✓ 0✗** · chat-test **55✓** ·
ai-eval **64✓**.

Post-data-fix run 1: qa-sweep2 2✗ — (a) fv-marketing cheapest (chat pr>0
filter hiding free CNAM; fixed in chat, §2), (b) typo `MEGA 100GB`
(pre-existing chat family-matching gap, reproduced verbatim on pre-fix
data; fixed in chat, §2). Both spot-checks pass after the chat hunks.

Subsequent runs overlapped the **concurrent chat stream's** in-progress
`findSystem` tuning (chat.js edited repeatedly 00:53–01:09 during this
audit). Its intermediate wrong-system regressions (qa-sweep2 §3 /
qa-sweep §A: fv-features→Ardy, OneHome→Space, indigo-plus→Ardy,
new-kix→Super Kix, tazbeet-old→New Tazbeet, facts-nitro→Extra) reproduced
**identically on pre-fix data** — verified query-by-query — and were
fixed by the chat stream's own later edits.

Final battery state (2026-12-05 ~01:12, chat.js @01:08:54):
- qa-sweep: **1,879✓ 0✗**
- chat-test: **55✓ 0✗**
- ai-eval: **143✓ 0✗** (expanded by the chat stream from 64)
- qa-sweep2: **12,997✓ 4✗** — remaining failures are chat-stream matching
  items, each reproduced verbatim on pre-fix data: §9 indigo-cl chain
  (twin-system context resolves to Indigo Open's 120 instead of CL's) ×3,
  §10 typo `سعر WE Busiess Air 690` → consumer WE Air 690 unhedged ×1.
  Reverting this data pass would not change them (they fail identically
  without it); they belong to the chat stream's tuning. Coordinator:
  re-run qa-sweep2 after the chat stream settles, before deploy.

## 6. Files changed

- `data/merged-v4.json` — fixes §A–K (553,587 → 563,585 chars)
- `vercel-site/data/systems.json.0–9` — regenerated chunks (verified)
- `data/kb-index.json` — regenerated (verified)
- `vercel-site/js/chat.js` — 2 surgical hunks (§2, battery gate; merge-preserve)
- `DATA-INTEGRITY-OVERNIGHT.md` — this report

Not deployed, not pushed (coordinator deploys).
