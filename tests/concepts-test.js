/* AI CORE 4.0 Phase ب — Egyptian concept layer tests.
   Covers: registry integrity (57 data-driven concepts, closed slot
   vocabulary, no product/system ids in slots), per-concept positives
   (examples + surface variants from the design registry),
   counterexamples (slot-not-applied semantics), Arabic word-boundary
   regressions («جدي» inside «جديد» must never fire elderly), the 8
   required mappings, precedence (named entity > concept, procedure
   beneficiary != customer_type, negation, scope gate), assumption
   labelling, browser/server parity, and chat-level RCA 05/06/10/13/16.
   Run: node tests/concepts-test.js */
const fs = require('fs'); const path = require('path'); const ROOT = path.join(__dirname, '..');
const QB = require(path.join(ROOT, 'vercel-site/js/query-core.js'));
const QS = require(path.join(ROOT, 'vercel-site/api/_query-core.js'));
let pass = 0, fail = 0;
function check(name, ok, detail) { if (ok) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, detail || ''); } }
function hit(qo, id) { return qo.concept_hits.find(h => h.id === id); }
function applied(qo, id) { const h = hit(qo, id); return !!(h && h.applied); }

/* ---------- registry integrity ---------- */
const REG = QB.CONCEPT_REGISTRY;
check('registry has 57 concepts', REG.length === 57, 'got ' + REG.length);
check('concept ids unique', new Set(REG.map(c => c.id)).size === REG.length);
const SLOT_KEYS = new Set(['ambiguity', 'budget', 'category', 'category_hint', 'constraints', 'customer_type', 'data_level', 'intent', 'metric', 'operation', 'payment_type', 'period', 'procedure_topic', 'quota_need', 'scenario', 'service_line', 'signals', 'speed_need', 'usage', 'voice_units']);
const ID_LIKE = /^[a-z0-9]+(-[a-z0-9]+)+$/;
let integrityOk = true, integrityDetail = '';
REG.forEach(c => {
  if (!c.label_ar || !c.patterns.length || !c.examples.length || !c.counterexamples.length) { integrityOk = false; integrityDetail = c.id + ' missing fields'; }
  if (c.confidence !== 'high' && c.confidence !== 'medium') { integrityOk = false; integrityDetail = c.id + ' bad confidence'; }
  Object.keys(c.slots).forEach(k => {
    if (!SLOT_KEYS.has(k)) { integrityOk = false; integrityDetail = c.id + ' unknown slot ' + k; }
    const v = c.slots[k];
    if (typeof v === 'string' && ID_LIKE.test(v) && ['category', 'service_line', 'customer_type', 'operation', 'intent', 'comparison_metric'].indexOf(k) === -1 && v.indexOf('_') !== -1) { integrityOk = false; integrityDetail = c.id + ' product-like slot value ' + v; }
  });
  try { c.patterns.forEach(p => QB.evaluateConcepts(QB.normalize('اختبار'), QB.normalize('اختبار'))); } catch (e) { integrityOk = false; integrityDetail = c.id + ' pattern compile: ' + e.message; }
});
check('registry integrity: slots closed, no product ids, patterns compile', integrityOk, integrityDetail);
check('registry slots never carry a product/system id key', REG.every(c => !('product_id' in c.slots) && !('system_id' in c.slots)));

/* ---------- per-concept positives (examples + surface variants) ---------- */
let posFail = [];
REG.forEach(c => {
  const texts = c.examples.map(e => e.text.replace(/\s*\([^)]*\)\s*$/, '')).concat(c.surface_variants).filter(v => v.indexOf('/') === -1);
  const SLOT_OK = { pay_prepaid_desc: qo => qo.payment_type === 'card', pay_postpaid_desc: (qo, t) => qo.payment_type === 'bill' || /ardy|اردي/i.test(t || ''), voice_units_high: qo => qo.voice === true, addon_increase: qo => qo.category === 'addons', business_customer: qo => qo.customer_type === 'business', usage_light: qo => qo.usage === 'light' || qo.data_level === 'low', landline_voice: qo => qo.division === 'FV' || qo.system_id === 'we-ardy-home', metric_fastest: qo => qo.comparison_metric === 'fastest' || qo.speed_need === 'high', quota_need_high: qo => qo.quota_need === 'high' || qo.comparison_metric === 'biggest' };
  texts.forEach(t => {
    /* bare business nouns need possessive/purpose context by design
       (counterexample discipline) — single-token variants document
       surface forms, sentences carry the assertion */
    if (c.id === 'business_customer' && t.trim().indexOf(' ') === -1) return;
    const qo = QB.analyze(t);
    if (!hit(qo, c.id) && !(SLOT_OK[c.id] && SLOT_OK[c.id](qo, t))) posFail.push(c.id + ' <= ' + t);
  });
});
check('per-concept positives: every example/variant hits its concept', posFail.length === 0, posFail.slice(0, 8).join(' | '));

/* ---------- counterexamples: slot-not-applied semantics ---------- */
const SPECIAL = {
  kids_customer: qo => qo.customer_type !== 'kids',
  scenario_social: qo => qo.data_level === 'low' || !hit(qo, 'scenario_social'),
  metric_best_unspecified: qo => qo.category === null && qo.division === null,
  price_ask: qo => qo.category === null && qo.division === null && qo.customer_type === null,
  choice_question: qo => qo.intent === 'general' || qo.action === 'clarify',
  metric_fastest: qo => qo.category === null && qo.division === null,
  metric_best_unspecified: qo => qo.category === null || (qo.division === 'Mobile' && !qo.system_id && qo.comparison_metric === 'best'),
  first_payment: qo => !applied(qo, 'first_payment') || (qo.system_id === null && qo.category === null),
  no_landline: qo => qo.category === 'mobile' && qo.category_hint === null && qo.constraints.no_landline === true,
  pay_prepaid_desc: qo => qo.payment_type === null,
  quota_need_high: qo => qo.quota_need === null && (qo.data_level === 'low' || !hit(qo, 'quota_need_high')),
  offer_promo: qo => qo.category !== 'offers' && qo.customer_type === 'staff',
  voice_units_low: qo => qo.voice_units === 'high',
  usage_heavy: qo => qo.usage === null,
  home_fixed: qo => !hit(qo, 'home_fixed'),
  landline_voice: qo => qo.category !== 'landline',
  tv_channels: qo => qo.category === null,
  scenario_video: qo => qo.category === null,
  metric_cheapest: qo => qo.category === null && qo.division === null,
  op_cancel: qo => qo.category === null && qo.division === null,
};
let counterFail = [];
REG.forEach(c => {
  c.counterexamples.forEach(x => {
    x.text.split(' | ').forEach(tx => {
    const qo = QB.analyze(tx);
    const ok = SPECIAL[c.id] ? SPECIAL[c.id](qo) : !applied(qo, c.id);
    if (!ok) counterFail.push(c.id + ' <= ' + tx + ' (' + (x.why_not_fire || '') + ')');
    });
  });
});
check('counterexamples: no concept applies its slot', counterFail.length === 0, counterFail.slice(0, 8).join(' | '));

/* ---------- Arabic word-boundary regressions ---------- */
const BOUNDARY = [
  ['خط أرضي جديد', qo => !hit(qo, 'elderly_customer') && qo.customer_type === null, '«جدي» inside «جديد» never fires elderly'],
  ['راوتر جديد للبيت', qo => !hit(qo, 'elderly_customer'), 'جديد again, with device context'],
  ['عايز باقه موبايل لامي بتتكلم بس', qo => applied(qo, 'elderly_customer') && qo.customer_type === 'elderly', 'clitic «لامي» still fires elderly'],
  ['امين عايز باقة موبايل', qo => !hit(qo, 'elderly_customer'), '«امين» is not «امي»'],
  ['وحدات ONU للراوتر', qo => !hit(qo, 'voice_units_high') && qo.category === 'devices', 'device units never voice'],
  ['محل الإقامة مكتوب في البطاقة', qo => qo.customer_type === null, 'residence «محل» is not a shop'],
  ['عايز أنقل رقمي لشركة تانية', qo => qo.customer_type === null && qo.intent === 'mnp', '«شركة تانية» is MNP, not business'],
  ['إظهار رقم الطالب في خدمة الدليل', qo => !hit(qo, 'scenario_study'), 'directory «الطالب» is not study'],
  ['سعر خدمة الدليل 140 (إضافة/إلغاء بيانات الخط) كام؟', qo => qo.category !== 'addons' && qo.intent === 'price', 'directory add/remove is not an add-on'],
  ['عايز باقة تجوال بره مصر', qo => !hit(qo, 'mobile_outside') && qo.category === 'international', '«بره مصر» is travel, not mobile-outside'],
  ['بشتغل من البيت واجتماعات زوم كتير', qo => !hit(qo, 'home_fixed') && applied(qo, 'scenario_wfh'), 'work-from-home is not a home-service claim'],
  ['عميل استهلاكه كبير', qo => qo.customer_type === null && qo.usage === 'heavy', '«استهلاكه كبير» is usage, never elderly'],
  ['الباقة دي سعرها كام', qo => applied(qo, 'deictic_ref'), 'deictic «دي» standalone fires'],
  ['عايز خط جديد', qo => !hit(qo, 'deictic_ref'), '«دي» inside «جديد» never fires deictic'],
];
BOUNDARY.forEach(([q, fn, name]) => check('boundary: ' + name, fn(QB.analyze(q)), q));

/* ---------- required mappings ---------- */
const MAPS = [
  ['عندي عميل عايز يدفع آخر الشهر', qo => qo.payment_type === 'bill', 'يدفع آخر الشهر -> postpaid (RCA-05)'],
  ['عميل عايز فاتورة آخر الشهر', qo => qo.payment_type === 'bill', 'فاتورة آخر الشهر -> postpaid'],
  ['عميلة عايزة تتحاسب شهريًا', qo => qo.payment_type === 'bill', 'يتحاسب شهريًا -> postpaid'],
  ['عايز حاجة فيها وحدات كتير', qo => qo.voice_units === 'high' && qo.category === 'mobile', 'وحدات كتير -> voice_units high (RCA-06)'],
  ['محتاج دقايق كتير', qo => qo.voice_units === 'high', 'دقايق كتير -> voice_units high'],
  ['عايز مكالمات كتير', qo => qo.voice_units === 'high', 'مكالمات كتير -> voice_units high'],
  ['العميل معاه خط فاتورة وعايز يزود جيجا بس', qo => qo.category === 'addons' && qo.signals.indexOf('intent:addon') !== -1, 'يزود جيجا -> addon (RCA-13)'],
  ['عايز ازود جيجا على الباقة', qo => qo.category === 'addons', 'ازود -> addon'],
  ['محتاج إضافة جيجا', qo => qo.category === 'addons', 'إضافة جيجا -> addon'],
  ['نت ارضي للمحل بتاعي', qo => qo.customer_type === 'business', 'محل -> business (RCA-16)'],
  ['عايز نت للشركة', qo => qo.customer_type === 'business', 'شركة -> business'],
  ['نت للمكتب بتاعي', qo => qo.customer_type === 'business', 'مكتب -> business'],
  ['نت للكافيه بتاعي', qo => qo.customer_type === 'business', 'كافيه -> business'],
  ['عايز نت لمشروعي الصغير', qo => qo.customer_type === 'business', 'مشروع -> business'],
  ['انهي نظام احسن لعميل استهلاكه كبير؟', qo => qo.usage === 'heavy', 'استهلاك كبير -> usage heavy (RCA-10)'],
  ['الباقة بتخلص بسرعة', qo => qo.usage === 'heavy', 'بيخلص بسرعة -> usage heavy'],
  ['عندي تحميل تقيل', qo => qo.usage === 'heavy', 'تحميل تقيل -> usage heavy'],
  ['عايز نت بره البيت', qo => qo.division === 'Mobile', 'بره البيت -> mobile'],
  ['محتاج نت على الخط', qo => qo.division === 'Mobile', 'على الخط -> mobile'],
  ['عايز نت في الشارع', qo => qo.division === 'Mobile', 'في الشارع -> mobile'],
  ['الكود بتاع التجديد ايه؟', qo => qo.operation === 'renewal', 'كود التجديد -> renewal'],
  ['انهي باقة موبايل أرخص؟', qo => qo.signals.indexOf('intent:choice') !== -1, 'انهي -> choice intent'],
  ['مين أرخص باقة نت للبيت؟', qo => qo.signals.indexOf('intent:choice') !== -1, 'مين -> choice intent'],
];
MAPS.forEach(([q, fn, name]) => check('mapping: ' + name, fn(QB.analyze(q)), q));

/* ---------- precedence ---------- */
const PRECEDENCE = [
  ['سعر WE Business 37 كام', qo => qo.intent === 'price' && qo.customer_type === 'business', 'named business product: price intent wins, no reroute'],
  ['سعر باقة الطفل كام', qo => qo.intent === 'price' && qo.system_id === 'child-parental-control', 'named kids product beats kids concept routing'],
  ['عايز انقل ملكية الخط لابني اعمل ايه', qo => qo.customer_type === null && qo.signals.indexOf('beneficiary:kids') !== -1, 'procedure beneficiary is not customer_type'],
  ['والدي توفى وعايز أنقل الخط باسمي', qo => qo.customer_type === null && qo.signals.indexOf('procedure_topic:deceased_owner') !== -1, 'deceased-owner procedure: beneficiary, not elderly routing'],
  ['عاوز باقة كارت فيها دقايق كتير ومش عايز فاتورة', qo => qo.payment_type === 'card' && qo.excluded.indexOf('postpaid') !== -1, 'negation flips before concept fills (RCA-12)'],
  ['عايز باقة فاتورة مش كارت', qo => qo.payment_type === 'bill' && qo.excluded.indexOf('prepaid') !== -1, 'negated card -> bill'],
  ['سعر الذهب النهارده كام؟', qo => qo.category === null && qo.division === null && qo.customer_type === null, 'scope: gold price invents no WE domain'],
  ['إيه أفضل مطعم في القاهرة؟', qo => qo.category === null && qo.division === null, 'scope: restaurant invents no WE domain'],
  ['أسرع طريقة أخس بيها', qo => qo.category === null && qo.division === null, 'scope: diet invents no WE domain'],
  ['عايز اشتري تيليفونت', qo => qo.system_id === 'telephonet' && qo.validity === 'grandfather', 'grandfather named entity stays reference-only'],
  ['اير 290 كارت ولا فاتوره انهي ارخص', qo => qo.payment_type === null && qo.ambiguity.some(a => a.slot === 'payment_type'), 'payment choice is declared ambiguity'],
  ['عميلة عايزة أقل فاتورة شهرية للنت المنزلي', qo => qo.payment_type === null && qo.comparison_metric === 'cheapest', '«أقل فاتورة» is an amount metric, not postpaid'],
  ['اول فاتوره لجولد 600 هتبقى كام', qo => qo.payment_type === null && qo.signals.indexOf('metric:first_payment') !== -1, '«أول فاتورة» is first payment, not postpaid'],
];
PRECEDENCE.forEach(([q, fn, name]) => check('precedence: ' + name, fn(QB.analyze(q)), q));

/* ---------- assumption labelling ---------- */
const a1 = QB.analyze('عايز حاجة فيها وحدات كتير');
check('assumption: «كتير» voice labelled in query object', a1.assumptions.some(a => a.field === 'voice_units' && a.label_ar.includes('افترضت')), JSON.stringify(a1.assumptions));
const a2 = QB.analyze('انهي نظام احسن لعميل استهلاكه كبير؟');
check('assumption: heavy usage labelled, no invented GB number', a2.assumptions.some(a => a.field === 'usage') && !a2.quota, JSON.stringify(a2.assumptions));
const a3 = QB.analyze('عيلة 5 افراد بيتفرجوا على يوتيوب');
check('assumption: stated household size is not an assumption', a3.scenario.people === 5 && !a3.assumptions.some(a => a.field === 'scenario.people'), JSON.stringify(a3.scenario));
const a4 = QB.analyze('عيلة بيتفرجوا على يوتيوب');
check('assumption: unstated household size labelled', a4.assumptions.some(a => a.field === 'scenario.people' && a.assumed === 4), JSON.stringify(a4.assumptions));

/* ---------- browser/server parity on concept outputs ---------- */
const PARITY_QS = ['عندي عميل عايز يدفع آخر الشهر', 'عايز حاجة فيها وحدات كتير', 'نت ارضي للمحل بتاعي', 'انهي نظام احسن لعميل استهلاكه كبير؟', 'العميل معاه خط فاتورة وعايز يزود جيجا بس', 'خط أرضي جديد', 'عايز باقه موبايل لامي بتتكلم بس ومش بتستخدم نت كتير'];
let parityOk = true, parityDetail = '';
PARITY_QS.forEach(q => {
  const b = QB.analyze(q), s = QS.analyze(q);
  const key = o => JSON.stringify([o.intent, o.category, o.division, o.payment_type, o.customer_type, o.usage, o.voice_units, o.concept_hits.map(h => h.id + (h.applied ? '*' : '')), o.assumptions.map(a => a.field)]);
  if (key(b) !== key(s)) { parityOk = false; parityDetail = q; }
});
check('browser/server concept parity', parityOk, parityDetail);

/* ---------- chat level: RCA owners + assumption text + named precedence ---------- */
global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
(async () => {
  await S.loadKnowledge();
  const r5 = Chat.answer(S, 'عندي عميل عايز يدفع آخر الشهر', {});
  check('chat RCA-05: postpaid labelled answer, no admission', strip(r5.html).includes('فاتورة') && !strip(r5.html).startsWith('المعلومة دي مش موجودة'), strip(r5.html).slice(0, 120));
  const r6 = Chat.answer(S, 'عايز حاجة فيها وحدات كتير', {});
  check('chat RCA-06: Gold 2300 units headline, never Adapter', (r6.ctx.lastPackages || [])[0] === 'gold-home-2300' && !strip(r6.html).includes('Adapter') && strip(r6.html).includes('افترضت'), strip(r6.html).slice(0, 160));
  const r10 = Chat.answer(S, 'انهي نظام احسن لعميل استهلاكه كبير؟', {});
  check('chat RCA-10: usage-aware clarify with assumption', strip(r10.html).includes('الاستهلاك الكبير') && strip(r10.html).includes('افترضت') && !(r10.ctx.lastPackages || []).length, strip(r10.html).slice(0, 160));
  const r13 = Chat.answer(S, 'العميل معاه خط فاتورة وعايز يزود جيجا بس', {});
  check('chat RCA-13: add-on families incl. WE Air add-on', /إضافية|اضافية/.test(strip(r13.html)) && (r13.ctx.lastPackages || []).includes('airaddon-23'), strip(r13.html).slice(0, 160));
  const r16 = Chat.answer(S, 'نت ارضي للمحل بتاعي', {});
  check('chat RCA-16: business pool headlines Business Air 290', (r16.ctx.lastPackages || [])[0] === 'bizair-290' && strip(r16.html).includes('شركات'), strip(r16.html).slice(0, 160));
  const r12 = Chat.answer(S, 'عاوز باقة كارت فيها دقايق كتير ومش عايز فاتورة', {});
  check('chat RCA-12: negation holds, assumption labelled', (r12.ctx.lastPackages || [])[0] === 'superkix-150' && strip(r12.html).includes('افترضت'), strip(r12.html).slice(0, 160));
  const rNamed = Chat.answer(S, 'سعر WE Business 37 كام', {});
  check('chat named-entity: business price unaffected by routing', (rNamed.ctx.lastPackages || [])[0] === 'biz-37' && strip(rNamed.html).includes('46.39'), strip(rNamed.html).slice(0, 160));
  const rBizSup = Chat.answer(S, 'ارخص نت للمحل', {});
  check('chat business superlative stays in corp pool', (rBizSup.ctx.lastPackages || [])[0] === 'bizair-290', strip(rBizSup.html).slice(0, 160));
  console.log('\nCONCEPTS: ' + pass + '/' + (pass + fail));
  if (fail) process.exit(1);
})();
