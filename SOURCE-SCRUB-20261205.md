# Source Scrub — 2026-12-05

Amr's instruction (2026-12-05 10:53): «مش عاوز اثبت انى واخد المعلومات من الملف pdf مش عاوز إلى يفتح الموقع يعرف كده عشان انت عامل حوار كاتب ف بعض الأحيان رقم الصفحه وكده مش حابب كده انت ممكن نكتب جمله أن المعلومات قد لا تكون دقيقه وقم بمراجعه المواقع الرسميه للشركه مثل ال WIKi للتأكد من المعلومه».

Result: every user-visible trace of the PDF source (page numbers, «ملف الشركة», «الملف», «ملصق», printed-file phrasing, All In One) is removed from all surfaces. Source attribution now reads as official company data, with Amr's disclaimer wherever a source line used to be:

> **«المعلومات المعروضة قد لا تكون دقيقة بالكامل — يُرجى مراجعة المواقع الرسمية للشركة مثل WE Wiki للتأكد من المعلومة قبل التعاقد.»**

All prices, numbers, conflict facts, ✅/⚠️ semantics, te.eg links, wiki confirmations, and grandfather gating are preserved. Internal maintenance fields (`source_page`, `source_pages`, form `pages`, conflict ids) stay in the data but are provably never rendered (code exclusions + DOM audit below).

---

## 1. Data (`data/merged-v4.json`, `data/conflicts.json`, `data/kb-index.json`)

Scrubbed by `data/scrub_sources.py` (idempotent; full before→after log in `data/source-scrub-log.txt`): **598 strings changed** (merged-v4 568+8, conflicts.json 21, kb-index 1). Zero residuals on the leak patterns (PDF / ملف الشركة / ملف الأنظمة / All In One / صفحة+رقم / ص+رقم / الملف / ملصق).

Representative before → after:

| Before | After |
|---|---|
| «✅ مؤكد من BSS (عمرو، 2026-12-04): سعر البيع الفعلي 383 ج شامل الضريبة كما في جدول ص36. رقم 282.5 في ملخص ص190 غير صحيح/قديم ولا يُستخدم.» | «✅ مؤكد من BSS (عمرو، 2026-12-04): سعر البيع الفعلي 383 ج شامل الضريبة كما في الجدول التفصيلي. رقم 282.5 في الملخص غير صحيح/قديم ولا يُستخدم.» |
| «⚠️ بعض الأسعار السنوية في ملف الشركة متعارضة بين ملخص ص187 وجدول ص14 التفصيلي (المعتمد هنا)…» | «⚠️ بعض الأسعار السنوية في بيانات الشركة متعارضة بين الملخص والجدول التفصيلي (المعتمد هنا)…» |
| «السعر الشامل كما هو مطبوع في الملف (لا يساوي 14% فوق غير الشامل…)» (×79) | «السعر الشامل كما هو معروض في بيانات الشركة (لا يساوي 14% فوق غير الشامل…)» |
| «الـ PDF لا يذكر سرعة ما بعد استهلاك السعة…» (×34) | «سرعة ما بعد استهلاك السعة غير مذكورة في بيانات الشركة…» |
| «بانرات Indigo في صفحة GRANDFATHER PACKAGES (ص2) وتفاصيلها ص79» | «مصنف ضمن باقات Grandfather القديمة في بيانات الشركة — غير متاح للاشتراك الجديد أو التحويل إليه» |
| «الجدول التفصيلي ص36: 383 جنيه… الملخص ص190: 282.5 جنيه…» (conflict gold-home-300-price) | «الجدول التفصيلي: 383 جنيه… الملخص: 282.5 جنيه…» |
| meta.source «All In One 7-11-2026 (إعداد Mohamed Soliman) — مدققة نظامًا نظامًا مقابل جداول الملف» | «بيانات أنظمة الشركة الرسمية — مدققة نظامًا نظامًا» |
| «ملصق ص95 غير مستشهد، وميزات فئة 65 فارغة بينما الملصق يحددها بـ2200 دقيقة…» (internal audit leftover rendered as content) | «ميزات فئة 65: 2200 دقيقة محلية فقط دون محافظات/موبايل WE حسب ملخص الأسعار» |

Also cleaned: 11 internal audit-leakage strings that had survived as user-visible content (e.g. forms[47] notes contained the instruction «استبدل purpose/notes بملخص البنود الثمانية» — replaced with the actual contract summary), `meta.cleaned` English internal note, `meta.wiki_adoption` local file path, kb-index source name. Legitimate «الملف التعريفي» (eSIM profile) and «ملف العميل» (customer file) were protected and kept.

Conflicts registry (23 entries, ids/status untouched): topics/details/adopted/resolution rewritten page-free, e.g. «أسعار WE Mix بين ص54 وص191» → «أسعار WE Mix»; detail «ص54: Mix 250 = 357.15… ملخص ص191: 357.5…» → «قيمتان متعارضتان: Mix 250 = 357.15 وMix 355 = 507.15 مقابل 357.5 و507.65 في الملخص.»

## 2. Chat (`vercel-site/js/chat.js`)

| Surface | Before | After |
|---|---|---|
| Conflict box label | «⚠️ تعارض في ملف الشركة: …» | «⚠️ ملاحظة على السعر: …» |
| Confirmed-price source | «✅ سعر البيع مؤكد من جدول الويكي الرسمي 2026-12-05 (وملف الشركة ص96).» | «✅ سعر البيع مؤكد من جدول الويكي الرسمي 2026-12-05.» |
| Unconfirmed-price source | «المصدر: ملف الشركة ص54 — الأسعار النهائية تُؤكد من السيستم الحي عند البيع.» | Amr's disclaimer |
| Scenario source line | «📚 المصدر: بيانات أنظمة WE المدققة — المصدر الرسمي te.eg (الأسعار شاملة الضريبة، والتأكيد النهائي عند التعاقد).» | Disclaimer + te.eg official link + «(الأسعار شاملة الضريبة)» |
| factsFor (→ Gemini) | «… \| مصدر: ص54» per package | Page segment removed; facts now open with: «مصادر البيانات: بيانات الشركة الرسمية والموقع الرسمي te.eg وWE Wiki — عند ذكر المصدر أشر إلى الموقع الرسمي te.eg أو WE Wiki فقط، ولا تذكر أي ملفات أو صفحات داخلية.» |

Client thin-facts threshold for web search adjusted 350 → 513 chars to exactly offset the new framing line, preserving search/grounded behavior.

Sample rendered answers (verified):
- «سعر WE Mix 250» → «…357.50 ج/شهر… ✅ سعر البيع مؤكد من جدول الويكي الرسمي 2026-12-05. ✅ مؤكد من جدول الويكي الرسمي (عمرو، 2026-12-05): WE Mix 250 = 357.5 ج شامل الضريبة — القيم (357.15) قديمة ولا تُستخدم.»
- «سعر نيترو 29» → «…41.43 ج/شهر… المعلومات المعروضة قد لا تكون دقيقة بالكامل — يُرجى مراجعة المواقع الرسمية للشركة مثل WE Wiki للتأكد من المعلومة قبل التعاقد.»

## 3. App (`app-v2-source.js` → rebuilt `app.js.0–3`)

- `store.SOURCE_NOTE` (single source of truth, renders on system-page footers, WhatsApp summaries, calculator copy, Settings, About): «الأسعار الأساسية من ملف All In One (نوفمبر 2026)…» → Amr's disclaimer. All six placements updated by this one change.
- Package-card/modal source line: «📚 ملف All In One ص54 · السعر مؤكد: …» → «📚 السعر مؤكد: … · المصدر الرسمي te.eg» (page part removed).
- Modal badge: «البيانات من ملف All In One» → «بيانات الشركة الرسمية». Disclaimer paragraph added to the modal footer.
- System header: «— صفحات الملف: 36، 57» removed.
- Field label `conflict_note`: «تعارض في ملف الشركة» → «ملاحظة على السعر» (detail rows on cards/modals). `source_page` label removed (field was already excluded from rendering in `specRows` and the admin editor).
- Settings «📌 مصادر البيانات وتعارضات ملف الشركة» → «📌 مصادر البيانات وملاحظات الأسعار»; conflict rows now show a status badge (✅ محسوم / ⏳ قيد التأكيد) + resolution text instead of «ص54، ص191»; source line reads «المصدر: بيانات أنظمة الشركة الرسمية — مدققة نظامًا نظامًا». Official-review card: «ولا يغير ملف الشركة الأصلي» → «ولا يغير البيانات الأصلية».
- Forms: «(صفحة 98)» in search results and «صفحة 98 في الملف» badges on form cards/modal removed.
- Smart-reply footers: «أسعار WE من بياناتنا المدققة» → «أسعار WE من بيانات الشركة الرسمية»; «✨ رد ذكي مبني على بيانات الأنظمة المدققة» → «✨ رد ذكي مبني على بيانات الشركة الرسمية».
- BSS-import notes: «تكلفة التعاقد في الملف» → «في الشيت» (refers to the user's Excel sheet; reworded to avoid any ambiguity).
- Advisor pitch line: «الأسعار من ملف All In One (نوفمبر 2026) — التأكيد النهائي عند التعاقد في الفرع.» → disclaimer.

## 4. Gemini prompts (`vercel-site/api/chat.js`)

- Search + grounded prompts: facts header «حقائق قاعدة بيانات الأنظمة» → «حقائق بيانات الشركة الرسمية»; added rule to both: «لا تذكر أبدًا ملفات PDF أو أرقام صفحات أو ملفات داخلية كمصدر؛ عند ذكر المصدر أشر إلى الموقع الرسمي te.eg أو WE Wiki فقط.» Numeric grounding rules unchanged. te.eg citation rule («المصدر الرسمي: <الرابط>») kept.

## 5. Coach data (`data/sales-coach.json`)

Checked: 0 PDF/page/file hits. Coach «المصدر:» lines are research citations (NTRA/Opensignal/SPIN) — kept as-is. The vercel-site copy is byte-identical.

---

## Audit

### Grep on built outputs (`vercel-site/js/*.js`, `app.js.0–3`, `data/systems.json.0–9`, `api/chat.js`, `data/sales-coach.json`, `index.html`, `manifest.json`, `sw.js`)

- «ملف الشركة» / «ملف الأنظمة» / «All In One» / «المصدر: بيانات»: **0 hits everywhere.**
- Data string values: PDF 0 · صفحة+رقم 0 · ص+رقم 0 · الملف 0 · ملصق 0.
- Remaining hits, each justified:
  - `PDF` in app.js.3 (7): forms-download UI — «نزّله PDF», «⬇️ تنزيل النموذج PDF», «ملف النموذج (PDF أو PNG أو JPG)» — the downloadable form files themselves, not our source. `forms.js:2` code comment. `api/chat.js` (2): the new prompt rule forbidding PDF mentions.
  - «صفحة» in JS (app/chat/admin): app navigation labels — «📍 صفحة النظام», «صفحة الباقة», «حدّث الصفحة», admin «هتظهر في صفحة الباقة» — the site's own pages, no numbers.
  - «صفحة» in data (17, no numbers): te.eg web page («لا توجد صفحة رسمية مخصصة على te.eg»), BSS screens («صفحة إنشاء FMC», «صفحة الدفع»), and form documents describing their own pages («صفحة الشروط والأحكام», «الصفحة الأولى من عقد…»).
  - «مطبوع» in data (12): printed card photos/numbers («صورة الكارت مطبوعة أو ملونة», «أرقام مطبوعة على الكارت») and text printed on the downloadable forms themselves («مطبوع بالنموذج: سوف يصلكم رد…», «الأسعار المطبوعة» on the email-accounts form).
  - `p54-p191`: conflict registry id `mix-prices-p54-p191` — internal id, never rendered (Settings renders topic/detail/resolution/status only).
  - `source_page` field names/values in data chunks: internal maintenance data. Provably never rendered — `store.specRows` excludes the key, the admin editor excludes it from editable fields, every render point that used it was removed, and the DOM audit below shows no page numbers on any rendered surface.
  - «المصدر:» lines that remain: coach research citations, «🔗 المصدر الرسمي على te.eg» official links (endorsed by Amr), Settings «المصدر: بيانات أنظمة الشركة الرسمية».

### Rendered-text audits

- **Chat engine:** sweep2 section 25 asks the price of **every one of the 364 priced packages** and asserts no leak pattern in the answer — all clean; plus scenario + price disclaimer presence and facts cleanliness.
- **DOM render check** (jsdom, built app parts + real chunks, viewer session): dashboard, WE Gold system page + Gold 600 modal, WE Mix page + Mix 250 modal, WE Space page, Settings, Forms, and a live chat question («سعر WE Mix 250») — **24/24 PASS**: no leak strings anywhere; disclaimer present on system pages, modals, Settings; Gold 383 / staff 452.41 / Mix 357.5 / ELITE 3,990 intact; Settings shows ✅ محسوم badges and generic source.

## Tests

New/updated checks:
- `tests/ai-eval.js`: +8 scrub cases (Mix/Gold300/grandfather/scenario/procedure/OneHome-annual prices + price disclaimer + facts cleanliness); `rec-conditions` now asserts the disclaimer («WE Wiki») instead of «المصدر».
- `tests/qa-sweep2.js`: +section 25 (367 checks — every package price answer leak-free, scenario/price disclaimers, facts clean).
- `tests/qa-sweep.js` + `tests/chat-test.js`: conflict expectations updated from the old «تعارض» wording to assert the warning box renders (`chat-warn`/`chat-ok`) with the 220-vs-200 fact intact.

Batteries (all green):

| Battery | Result |
|---|---|
| ai-eval | 193/193 |
| chat-test | 55/55 |
| qa-sweep | 1,908/1,908 |
| fuzz-overnight | 1,851/1,851 |
| qa-sweep2 | 13,425/13,425 |
| DOM render check | 24/24 |

Total 17,432 checks green (was 17,057; +375 new).

## Rebuild

- `vercel-site/data/systems.json.0–9`: regenerated by char-splitting `data/merged-v4.json` at 60,000 chars; joined chunks byte-identical to the file; JSON parses.
- `vercel-site/js/app.js.0–3`: terser on `app-v2-source.js`, char-split 40,000; reassembled output passes `node --check`.
- `vercel-site/sw.js`: stamp bumped to `wesmart-20261205110334`.

## Files changed (for push)

Data: `data/merged-v4.json`, `data/conflicts.json`, `data/kb-index.json`, `data/scrub_sources.py` (new), `data/source-scrub-log.txt` (new).
Site: `vercel-site/js/store.js`, `vercel-site/js/chat.js`, `vercel-site/js/advisor.js`, `vercel-site/api/chat.js`, `app-v2-source.js`, `vercel-site/js/app.js.0–3`, `vercel-site/data/systems.json.0–9`, `vercel-site/sw.js`.
Tests: `tests/ai-eval.js`, `tests/qa-sweep2.js`, `tests/qa-sweep.js`, `tests/chat-test.js`.
Report: `SOURCE-SCRUB-20261205.md` (this file).

## Notes for parent

- Not pushed/deployed (per task). Suggested live verification after push: Mix 250 chat (357.50 + green ✅, no pages), Gold Home 300 (383), an Indigo price (موقوفة notice, no pages), a scenario answer (disclaimer + te.eg link), Mix 250 modal (disclaimer + «ملاحظة على السعر» label), Settings conflicts card (status badges), forms view (no page badges).
- Space copy (`systm-we-ldhky`) still carries the old source wording — needs the same scrub sync after the Vercel deploy: data notes (page-free), «ملاحظة على السعر» label, source lines → disclaimer, facts framing, forms badges.
- `SPEC.md`/`README.md` and internal reports still mention the PDF — they are repo/internal docs, not user-facing site surfaces; left untouched.
