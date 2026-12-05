# WE Smart Agent System — Build Spec

## Who / Why
Personal work system for Amr, WE (Telecom Egypt) sales employee at Aswan main central (سنترال أسوان الرئيسي). Arabic RTL, Egyptian dialect labels, WE purple identity (#5B2C83 / magenta gradient), mobile-first (he uses it on his phone at the branch), fast one-hand use. Replaces his old CodePen/Firebase site (manual target entry, generic CMS). Data source: `~/workspace/we-smart-system/data/knowledge.json` (259 packages, 85 USSD codes, 74 forms, 10 procedures, 12 fees — extracted from his "All In One" PDF, Nov 2026 prices). Embed this JSON as the app's built-in knowledge. Show source note: "الأسعار من ملف All In One نوفمبر 2026 — السيستم الحي هو المرجع عند أي اختلاف".

## Modules (bottom nav on mobile, sidebar on desktop)
1. **الرئيسية (Dashboard)**: today's target pace summary (rings per category), quick search bar, quick actions (استيراد شيت، إضافة بيع، مستشار، مقارنة), this-month numbers (units per category, revenue), alerts (category behind pace).
2. **البحث الذكي (Smart Search)**: one search box that understands Egyptian Arabic.
   - Normalization: strip diacritics, unify ة/ه, ي/ى, إ/أ/ا, Arabic-Indic digits → Western, lowercase Latin.
   - Synonyms from knowledge.json `synonyms`.
   - Intent parsing: budget ("تحت 500", "بـ 300", "أرخص"), superlatives ("أسرع", "أكبر سعة", "أوفر"), compare ("الفرق بين X و Y", "مقارنة"), code lookup ("كود إلغاء...", "ازاي اشترك"), procedure ("أوراق نقل ملكية", "خطوات"), price ("بكام").
   - Fuzzy matching: token overlap + edit-distance tolerance for typos.
   - Results ranked across packages/codes/procedures/forms/fees; package cards show price_incl prominently + key specs + actions (قارن، رشّح للعميل، انسخ ملخص).
   - Direct-answer card on top when intent is clear (e.g., code query → the code big with copy button; cheapest → top 3 by price with EGP/GB).
   - Recent searches + favorites (pinned packages).
3. **الباقات والمقارنة (Packages & Compare)**: browse by category chips + filters (billing كارت/فاتورة، budget slider، min quota، min speed، period شهري/سنوي). Sort by price, EGP/GB, quota, speed. Compare up to 4 side-by-side table with best-value highlighting per row (cheapest, most GB, fastest, best EGP/GB), total first-month cost (setup + first bill), 12-month total. Each package detail: all features, notes, code (copy), "إيه اللي العميل هيدفعه أول مرة" calculator, upsell suggestions (next tier), cross-sell (e.g., FV→FBB bundle savings vs OneHome).
4. **المستشار الذكي (AI Recommender)**: step wizard (max 6 steps, big tap cards):
   - العميل: جديد ولا حالي؟ / بيحتاج: إنترنت بيت، موبايل، خط أرضي، باقة شاملة، شركة؟
   - عدد المستخدمين + نوع الاستخدام (من usage_profiles) → estimated GB/month = users × profile GB (show the math, editable).
   - عنده خط أرضي؟ التكنولوجيا المتاحة (VDSL/FTTH/مش متأكد→رشّح Air كبديل) / ميزانية شهرية (slider) / مكالمات (قليلة/متوسطة/كتيرة، دولي؟) / تلفزيون وكورة؟ / عدد خطوط العيلة / كارت ولا فاتورة؟
   - Scoring (transparent, rule-based): hard filters (category match, tech feasibility, budget ≤ +25% stretch), score = quota fit (penalize < needed, reward 1.0–1.5×), speed fit, EGP/GB efficiency, feature matches (TV/gaming/intl/family), bundle savings. Show top pick + 2 alternatives with "ليه دي؟" bullet reasons in Egyptian Arabic, monthly + first-payment totals, savings vs buying separately, documents checklist, USSD/next steps, and a ready 30-second sales pitch + 3 objection replies (غالية/هفكر/عندي عرض من شركة تانية) + WhatsApp-ready summary copy button. Also show: "البيع ده بيتحسب في تارجت: FBB + FV" per target mapping.
5. **مركز التارجت (Target Center)**:
   - Monthly targets per category: Mobile 📱, WE Gold ⭐, FBB 🌐, FV ☎️, Wallet 💼 (his real categories from old site) + optional: أجهزة, إيراد (EGP), خدمات. Editable per month; carry-over prompt for new month.
   - **Excel import** (core feature): accept .xls/.xlsx/.csv via SheetJS (client-side parse only). Auto-detect header row by known headers (Transaction ID, Service Description, Service Number, Date, Payment Amount, Number Service Type, Service Type). Parse amounts ("10.00 LE" → 10), dates DD/MM/YYYY (also handle Excel serials). Build **sale events** by clustering (rules below). Show preview: detected events table (date, number, category, amount, components), counts per category, duplicates skipped (by Transaction ID vs stored), unclassified rows listed for manual mapping. User can reclassify/exclude any event, then confirm save. Never store customer names (privacy) — store service number, date, amount, category, txn ids.
   - **Clustering/classification rules** (validated on his real Feb-2026 sheet):
     - Group Sales rows by (normalized Service Number, Date); within group, same Time = one transaction cluster (a number may have 2 clusters same day = 2 sales).
     - FV new line: cluster contains FixedCreateSubscriber with NST=Fixed Voice (typically + Installation Fee 171 + VAT fee 119.70 + Line Stamp Tax 9.12) → 1 FV unit, amount = cluster sum. Fixed Voice Devices row in cluster → also device-attach flag.
     - FBB new: FixedCreateSubscriber NST=Fixed Broadband (+ Fixed-Line Offer Sale Fee) → 1 FBB unit. Service Number like "FBB972241755" → strip FBB prefix for pairing. Fixed-Line Terminal Sales Fee 1710 → router purchase device unit; 57 → CPE rental attach (count as device attach, not unit, configurable).
     - Mobile new: cluster contains Line Price → 1 Mobile unit. plan_component = largest Line Price ≠ 4.67. If plan_component ≥ gold_threshold (default 80, editable in settings) → flag "مرشح WE Gold" requiring one-tap confirm to count as Gold (else stays Mobile).
     - CAT4-model k10- ZTE / Terminal Sales Fee (Mobile) → device unit (WE Air router), IMEI from Item ID when present.
     - FixedTransferOwner cluster → service event نقل ملكية. FixedRelocation → نقل خط. CheckAvailability → paid service (revenue only). Rental CPE Buyout Fee → device buyout.
     - Prepayment rows → revenue only, split by NST (FBB/FV/Mobile). Never count as units.
     - Pairing insight: FV number == FBB number (digits) same date → bundle sale (cross-sell stat).
   - **Manual quick-add**: category + service number + date + amount (+ optional note/address for FBB/FV like his old site fields).
   - **Pace engine**: per category: achieved, target, remaining, % , elapsed working days vs total (working days configurable; default: all days except Fridays, editable), required per remaining day, projected month-end at current pace, status (متقدم/على المسار/متأخر) with colors. Daily bar chart (units), cumulative vs ideal pace line, category mix, revenue split (مبيعات vs مدفوعات), best day, cross-sell rate.
   - **Sales log**: searchable by number/date/category; edit/delete event; month switcher; export month report (CSV download + printable view + copy WhatsApp summary for supervisor).
   - **Incentive estimator**: per-category incentive rate (EGP/unit, editable, default 0) → estimated monthly incentive total. Label clearly as estimate from his own rates.
6. **الأكواد والإجراءات (Codes & Procedures)**: searchable USSD list (tap to copy, grouped), procedures with steps/documents checklists (checkboxes), forms catalog (74 forms: title, purpose, fields, documents, PDF page ref), fees table. "جهّز للعميل" checklist generator per procedure (copy/print).
7. **حاسبات (Calculators)**: (a) تكلفة التعاقد: package + router (cash/installments 6/12 with down payment %) + extras → first payment + monthly. (b) مقدّر السعة: users × usage → GB needed → cheapest fitting packages. (c) مقارنة سنوي vs شهري savings. (d) محوّل ضريبة (قبل/بعد 14%).

## Data model (fullstack actions + DB)
- settings: {month, targets{category: n}, incentive_rates{}, gold_threshold, working_days_mode}
- sale_events: {id, date, category (mobile/gold/fbb/fv/wallet/device/service), subtype, service_number, amount, source (import/manual), txn_ids[], components[], note, created_at}
- payments: {id, date, nst, amount, txn_id} (prepayment revenue; store aggregated per txn for dedupe)
- imports: {id, filename, imported_at, rows_total, events_created, duplicates_skipped}
- favorites/recent: client-side ok.
Actions: get_dashboard(month), set_targets, import_preview(parsed events from client), import_confirm, add_event, update_event, delete_event, list_events(month, filters), get_settings, set_settings, export_month(month).

## UX rules
- RTL, Cairo font, WE purple gradient headers, dark mode toggle, large touch targets, sticky search, copy buttons with toast, numbers in Western digits with EGP formatting, dates DD/MM/YYYY.
- Empty states guide next action. All money shown incl. tax by default with excl. as secondary.
- Performance: knowledge search instant (<100ms), import of ~1000 rows < 3s.

## Acceptance tests (must pass)
1. Import Amr's real sheet (Feb 2026, 730 rows): detects FV 24 events, FBB 22, Mobile 11, transfer-owner 2, relocation 1, CheckAvailability 23 (revenue), CAT4 devices 3; revenue total 136,339.80 (Sales 25,996.49 + Prepayment 110,343.31); re-import same file → 0 new events (dedupe).
2. Search "أرخص انترنت للبيت" → SUPER 100GB (171) first. Search "كود الغاء الباقة" → *999*4# / *913#. Search "نقل ملكية" → procedure + form p112/p143 + fee 60.31.
3. Compare SUPER 250 vs MEGA 250 vs OneHome SUPER 250 → correct prices (450.30 / 672.60 / 495.90) and best EGP/GB flagged.
4. Recommender: family 4 users, video+study, budget 500, has landline → recommends SUPER 300/400 or OneHome equivalent with quota math shown; gamer → Sonic GAMERZ; no landline + weak coverage → WE Air.
5. Target pace: set FBB target 30, import Feb sheet → shows 22/30, remaining 8, required/day & projection computed.

## V2 RESTRUCTURE (user-approved 2026-12-04) — systems taxonomy
User correction: packages were mixed in one list. Reorganize EVERYTHING by system. Top level = 3 divisions + general services. Each system is standalone with its own full details page. Nothing mixes.

### Navigation model
- Bottom nav: الرئيسية | الأنظمة | البحث | المستشار | التارجت (+ المزيد: مقارنة، أكواد، حاسبات، إعدادات)
- الأنظمة screen: 3 division cards (FV الخط الأرضي / FBB الإنترنت المنزلي / Mobile الموبايل) + قسم خدمات عامة منفصل. Tapping a division lists ONLY its systems (name, one-line desc, package count, price range). Tapping a system opens its page.
- System page sections: نبذة النظام | الباقات (جدول كامل: الاسم، الشهري شامل الضريبة، قبل الضريبة، تكلفة التعاقد، السعة/الدقائق، السرعة، الكود) | المزايا | الشروط والأحكام | الأكواد الخاصة بالنظام | الأوراق والإجراءات | رسوم مرتبطة | أسئلة شائعة | مقارنة داخل النظام | أنظمة مرتبطة (روابط واضحة، لا خلط).
- Package detail stays, but always shows its system + division breadcrumb (Mobile ← WE Gold ← Gold 890).
- Search results grouped by system with system headers; direct answers name the system. Compare allows cross-system but columns labeled with system names; default compare suggestions within same system.
- Advisor unchanged in logic but results name the system and link to its page; MUST surface at least one within-budget option when one exists (fix from live test).

### Divisions & systems (data: data/systems-fv.json, systems-fbb.json, systems-mobile.json — audited vs PDF)
FV: WE Ardy منزلي، WE Ardy Business، WE إكسترا، خدمات الخط الأرضي الإضافية، أجهزة الخط الأرضي (DEX) + رسوم وإجراءات FV
FBB: WE Space، WE Life، WE Sonic، WE OneHome، Telephonet، WE Air، Business Air، إضافات الإنترنت، راوترات وتقسيط
Mobile: WE Gold، Indigo، Super Kix/Kix، Tazbeet، WE Club، Ahlawy، Nitro، أجدع شحنة، Mobile Egypt، WE Mix، إنترنت الموبايل، الشحن والكروت، WE Business/Value
خدمات عامة: WE Pay (المحفظة)، النماذج، إجراءات عامة (أجانب/فاوتشرز)، أكواد عامة

### Fixes from live verification (2026-12-04)
1. USSD codes: wrap in dir=ltr spans everywhere (small pills rendered reversed).
2. Import preview category dropdowns clipped (FBB→BB): widen/fix RTL select styling.
3. Advisor: guarantee a within-budget pick in top 3 when exists; label over-budget clearly.
4. Services card count mismatch (preview 2 ops, card 1): count all service subtypes consistently.
5. Quota display rounding (0.0244140625 GB → round to sensible units, MB for small).
6. Month switch: prompt to carry targets to the new month instead of silently showing zeros.
7. Reversal clusters (negative amounts): keep «عكسية» badge + exclude option (already in static build; port to Space).


## Architecture update (2026-12-05, A-to-Z brief)
- Chat: rules-first engine answers instantly; the Gemini layer only rephrases/searches under the numeric grounding guard (`verifyReply`, sentence-bound, no competitor exemption). Search mode uses the real `google_search` tool and displays `groundingMetadata` sources; the web-search label shows only when the server reports `searched:true`. Grounded mode runs under the verbatim SYSTEM prompt (facts-only, no internet claim).
- API: single default model `gemini-flash-latest` (≤2 via `GEMINI_MODELS`), 20s deadline, `upstream_auth`/`upstream_quota` mapping, 30/min/IP rate limit, mode allowlist. Optional token gate (`AUTH_SECRET`): `/api/login` issues bearer tokens; without the secret, `warning:'auth_off'` and legacy behavior.
- Build: `npm run build` (scripts/build.js) minifies + splits the app with SHA-256 manifests; the loader verifies size+hash before executing; data stays exactly 10 chunks. `npm test` runs all batteries incl. guard-test/api-test/xss-test.
- Security headers via vercel.json (CSP with Google Fonts allowances + inline-script hashes, nosniff, DENY framing, HSTS, no-store on /api/*); external scripts carry SRI sha384.
