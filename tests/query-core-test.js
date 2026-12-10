/* AI CORE 4.0 Phase أ — canonical typed query analyzer tests.
   Parity: scripts/query-core-source.js, vercel-site/js/query-core.js
   and vercel-site/api/_query-core.js must be byte-identical (modulo
   the generated header), and browser/server analyze() must agree on
   every battery question. Battery covers the RCA turns plus the
   Phase أ slot contracts: negation («مش عايز فاتورة» -> card),
   «نت ارضي» -> FBB (never the Ardy system), «بره البيت» -> Mobile,
   priciest recognized server-side, ambiguity policy actions,
   deictic referent ambiguity, inherited metric (RCA-18), and
   forged client query objects rejected by validateClientQuery.
   Run: node tests/query-core-test.js */
const fs = require('fs'); const path = require('path'); const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + extra : ''); }
}

/* ---- source parity ---- */
const src = fs.readFileSync(path.join(ROOT, 'scripts/query-core-source.js'), 'utf8');
const browserCopy = fs.readFileSync(path.join(ROOT, 'vercel-site/js/query-core.js'), 'utf8');
const serverCopy = fs.readFileSync(path.join(ROOT, 'vercel-site/api/_query-core.js'), 'utf8');
check('browser/server copies byte-identical', browserCopy === serverCopy);
check('copies generated from canonical source', browserCopy.endsWith(src) && serverCopy.endsWith(src));

const QB = require(path.join(ROOT, 'vercel-site/js/query-core.js'));
const QS = require(path.join(ROOT, 'vercel-site/api/_query-core.js'));
const R = require(path.join(ROOT, 'vercel-site/api/_retrieval.js'));
const Search = require(path.join(ROOT, 'vercel-site/js/search.js'));

/* ---- schema shape + null discipline ---- */
const SCHEMA_KEYS = ['version', 'raw', 'normalized', 'tokens', 'intent', 'service_line', 'category', 'division', 'payment_type', 'system_id', 'product_id', 'customer_type', 'comparison_metric', 'operation', 'budget', 'quota', 'speed_mbps', 'validity', 'ambiguity', 'confidence', 'signals'];
const q0 = QB.analyze('ايه اغلى نظام عندنا؟');
check('schema keys present', SCHEMA_KEYS.every(k => k in q0), SCHEMA_KEYS.filter(k => !(k in q0)).join(','));
check('unstated category stays null (no invented default)', q0.category === null && q0.division === null && q0.product_id === null && q0.payment_type === null);
check('budget null when unstated', q0.budget === null && q0.quota === null && q0.speed_mbps === null);

/* ---- ambiguity policy (Amr decision) ---- */
check('RCA-01 unstated superlative -> clarify', q0.action === 'clarify' && q0.ambiguity.some(a => a.slot === 'category') && q0.comparison_metric === 'priciest');
const qBill = QB.analyze('اغلى نظام فاتوره');
check('billing-stated superlative -> labeled (partial)', qBill.action === 'labeled' && qBill.payment_type === 'bill');
const qScoped = QB.analyze('اغلى باقة موبايل');
check('scoped superlative -> answer', qScoped.action === 'answer' && qScoped.division === 'Mobile' && qScoped.ambiguity.length === 0);
const qBudget = QB.analyze('معايا 300 جنيه عايز نت');
check('budget-stated, category unstated -> labeled', qBudget.action === 'labeled' && qBudget.budget && qBudget.budget.max === 300);

/* ---- RCA slot contracts ---- */
const q03 = QB.analyze('عايز ارخص نت ارضي');
check('RCA-03 نت ارضي -> FBB, never Ardy system', q03.division === 'FBB' && q03.category === 'home' && q03.system_id === null && q03.comparison_metric === 'cheapest', JSON.stringify({ d: q03.division, s: q03.system_id }));
const q07 = QB.analyze('ازاي الغي الباقة دي؟');
check('RCA-07 deictic cancel, no referent -> referent clarify', q07.operation === 'cancellation' && q07.action === 'clarify' && q07.ambiguity.some(a => a.slot === 'referent'));
const q07ctx = QB.analyze('ازاي الغي الباقة دي؟', { context: { has_referent: true } });
check('RCA-07 with referent -> no referent ambiguity', !q07ctx.ambiguity.some(a => a.slot === 'referent'));
const q12 = QB.analyze('عاوز باقة كارت فيها دقايق كتير ومش عايز فاتورة');
check('RCA-12 negation window -> card', q12.payment_type === 'card' && q12.division === 'Mobile', q12.payment_type);
check('negation «مش عايز فاتورة» -> card', QB.analyze('مش عايز فاتورة').payment_type === 'card');
check('negation «مش كارت» -> bill', QB.analyze('عايز باقة مش كارت').payment_type === 'bill');
check('negation «من غير فاتورة» -> card', QB.analyze('باقة من غير فاتورة').payment_type === 'card');
const q15 = QB.analyze('عايز نت للموبايل بره البيت');
check('RCA-15 بره البيت -> Mobile, never FBB', q15.division === 'Mobile' && q15.category === 'mobile' && q15.service_line === 'mobile');
check('«بره البيت» alone -> Mobile', QB.analyze('عايز نت بره البيت').division === 'Mobile');
check('«نت البيت» -> FBB', QB.analyze('عايز نت البيت').division === 'FBB');

/* ---- inherited metric (RCA-18 exposure) ---- */
const q18 = QB.analyze('طب ونت البيت؟', { context: { metric: 'cheapest', has_referent: true } });
check('RCA-18 category switch inherits cheapest', q18.comparison_metric === 'cheapest' && q18.inherited.comparison_metric === 'cheapest' && q18.division === 'FBB');
const qFlip = QB.analyze('طب وارخص واحد؟', { context: { has_referent: true, superScope: { billing: 'bill', division: null, category: null, system: null, metric: 'priciest' } } });
check('metric flip exposes inherited scope', qFlip.inherited.payment_type === 'bill' && qFlip.comparison_metric === 'cheapest');

/* ---- typed slots ---- */
const qSlots = QB.analyze('عايز باقة بيت 250 جيجا سرعة 100 في حدود 500 جنيه');
check('quota/speed/budget slots typed', qSlots.quota && qSlots.quota.value === 250 && qSlots.quota.unit === 'GB' && qSlots.speed_mbps === 100 && qSlots.budget && qSlots.budget.max === 500 && qSlots.budget.soft === true, JSON.stringify({ q: qSlots.quota, s: qSlots.speed_mbps, b: qSlots.budget }));
check('MB quota stays MB', (() => { const m = QB.analyze('باقة 625 ميجا'); return m.quota && m.quota.value === 625 && m.quota.unit === 'MB'; })());
check('operation renewal', QB.analyze('الكود بتاع التجديد ايه؟').operation === 'renewal');
check('operation inquiry', QB.analyze('كود الاستعلام عن الرصيد').operation === 'inquiry');
check('customer_type business slot (محل)', QB.analyze('نت ارضي للمحل بتاعي').customer_type === 'business');
check('system hint gold', QB.analyze('سعر WE Gold 600').system_id === 'we-gold');
check('system hint telephonet (تيليفونت)', QB.analyze('عاوز ابيع باقة تيليفونت لعميل').system_id === 'telephonet');
check('validity grandfather on GF system', QB.analyze('عاوز ابيع باقة تيليفونت لعميل').validity === 'grandfather');
check('english mobile priciest', (() => { const e = QB.analyze('most expensive mobile package'); return e.comparison_metric === 'priciest' && e.division === 'Mobile'; })());

/* ---- server priciest + adapter parity ---- */
check('server retrieval recognizes priciest', R.parseIntent('ايه اغلى نظام عندنا؟').sort === 'priciest');
check('server retrieval نت ارضي system null', R.parseIntent('عايز ارخص نت ارضي').system_id === null && R.parseIntent('عايز ارخص نت ارضي').division === 'FBB');
check('server retrieval RCA-12 billing card', R.parseIntent('عاوز باقة كارت فيها دقايق كتير ومش عايز فاتورة').billing === 'card');
check('server retrieval RCA-15 division Mobile', R.parseIntent('عايز نت للموبايل بره البيت').division === 'Mobile');
check('browser search adapter priciest', Search.parseIntent('اغلى نظام فاتوره').type === 'priciest' && Search.parseIntent('اغلى نظام فاتوره').billing === 'bill');

/* ---- browser/server analyze parity over the battery ---- */
const BATTERY = [
  'ايه اغلى نظام عندنا؟', 'اغلى نظام فاتوره', 'عايز ارخص نت ارضي', 'انهي باقة موبايل أرخص؟',
  'عندي عميل عايز يدفع آخر الشهر', 'عايز حاجة فيها وحدات كتير', 'ازاي الغي الباقة دي؟',
  'الكود بتاع التجديد ايه؟', 'ايه أعلى سرعة نت؟', 'انهي نظام احسن لعميل استهلاكه كبير؟',
  'باقة منزلى بدون خط ارضى', 'عاوز باقة كارت فيها دقايق كتير ومش عايز فاتورة',
  'خط فاتورة وعايز يزود جيجا بس', 'سعر باقة سوبر ٢٥٠', 'عايز نت للموبايل بره البيت',
  'نت ارضي للمحل بتاعي', 'سعر Gold 600', 'ارخص باقة موبايل', 'قارن بين سوبر 250 وسوبر 400',
  'عاوز ابيع باقة تيليفونت لعميل', 'مش عايز فاتورة', 'معايا 300 جنيه عايز نت للبيت',
  'ازاي اشترك في WE Space', 'كود الغاء Nitro X ايه', 'most expensive mobile package',
  'عايز باقة فاتورة مش كارت', 'ارخص نت', 'احسن باقة', 'سعر WE Gold 600 كام قبل وبعد خصم الموظفين'
];
let parityOk = true, parityDetail = '';
BATTERY.forEach(q => {
  const a = JSON.stringify(QB.analyze(q));
  const b = JSON.stringify(QS.analyze(q));
  if (a !== b) { parityOk = false; parityDetail = q; }
  const si = Search.parseIntent(q);
  const ri = R.parseIntent(q);
  const qo = QB.analyze(q);
  if ((si.billing || null) !== qo.payment_type) { parityOk = false; parityDetail = 'search billing drift: ' + q; }
  if ((ri.billing || null) !== qo.payment_type) { parityOk = false; parityDetail = 'retrieval billing drift: ' + q; }
  if ((ri.division || null) !== qo.division) { parityOk = false; parityDetail = 'retrieval division drift: ' + q; }
});
check('browser/server parity battery (' + BATTERY.length + ' questions)', parityOk, parityDetail);

/* ---- forged client query objects ---- */
const forged = { version: '4.0-b', normalized: 'سعر we gold 600', system_id: 'we-space', product_id: 'space-elite-3000', category: 'home', division: 'FBB', payment_type: 'card', inherited: {} };
const validated = QS.validateClientQuery(forged, 'سعر WE Gold 600');
check('forged client system_id rejected (server re-derives)', validated.system_id === 'we-gold' && validated.product_id === null && validated.division === 'Mobile');
check('forged client payment rejected', validated.payment_type === null);
const wrongNorm = QS.validateClientQuery({ version: '4.0-b', normalized: 'حاجة تانية', inherited: { comparison_metric: 'priciest' } }, 'سعر WE Gold 600');
check('mismatched-normalized client object ignored entirely', wrongNorm.comparison_metric === null && !wrongNorm.signals.some(s => s.indexOf('client-inherited') === 0));
const legitInh = QS.validateClientQuery({ version: '4.0-b', normalized: 'طب ونت البيت؟', inherited: { comparison_metric: 'cheapest' } }, 'طب ونت البيت؟');
check('enum-checked inherited metric accepted', legitInh.comparison_metric === 'cheapest' && legitInh.inherited.comparison_metric === 'cheapest');

/* ---- named-variant price asks: intent=price, number = variant ---- */
['what is the price of SUPER 250GB', 'سعر سوبر 250', 'بكام باقة سبيس 250'].forEach(q => {
  const qo = QB.analyze(q);
  check('variant price intent: ' + q, qo.intent === 'price' && qo.quota && qo.quota.value === 250 && qo.signals.indexOf('quota:variant') !== -1, JSON.stringify({ intent: qo.intent, quota: qo.quota, signals: qo.signals }));
});

/* ---- Phase ب concept layer: typed slots from descriptions ---- */
const b5 = QB.analyze('عندي عميل عايز يدفع آخر الشهر');
check('ب RCA-05 postpaid by description', b5.payment_type === 'bill' && b5.intent === 'recommend' && b5.action === 'labeled' && b5.concept_hits.some(h => h.id === 'pay_postpaid_desc' && h.applied), JSON.stringify(b5.payment_type));
const b6 = QB.analyze('عايز حاجة فيها وحدات كتير');
check('ب RCA-06 voice_units high, mobile, assumption labelled', b6.voice_units === 'high' && b6.category === 'mobile' && b6.assumptions.some(a => a.field === 'voice_units'), JSON.stringify({ vu: b6.voice_units, cat: b6.category }));
const b13 = QB.analyze('العميل معاه خط فاتورة وعايز يزود جيجا بس');
check('ب RCA-13 addon category from «يزود»', b13.category === 'addons' && b13.payment_type === 'bill' && b13.signals.indexOf('intent:addon') !== -1, JSON.stringify({ cat: b13.category, pay: b13.payment_type }));
const b16 = QB.analyze('نت ارضي للمحل بتاعي');
check('ب RCA-16 business customer_type', b16.customer_type === 'business' && b16.division === 'FBB', JSON.stringify({ cust: b16.customer_type, div: b16.division }));
const b10 = QB.analyze('انهي نظام احسن لعميل استهلاكه كبير؟');
check('ب RCA-10 usage heavy + choice + clarify', b10.usage === 'heavy' && b10.action === 'clarify' && b10.assumptions.some(a => a.field === 'usage') && b10.customer_type === null, JSON.stringify({ usage: b10.usage, action: b10.action }));
const b12 = QB.analyze('عاوز باقة كارت فيها دقايق كتير ومش عايز فاتورة');
check('ب RCA-12 negation holds over concepts', b12.payment_type === 'card' && b12.excluded.indexOf('postpaid') !== -1 && b12.voice_units === 'high', JSON.stringify({ pay: b12.payment_type, excl: b12.excluded }));
const bChoice = QB.analyze('اير 290 كارت ولا فاتوره انهي ارخص');
check('ب payment choice declared ambiguous, never picked', bChoice.payment_type === null && bChoice.ambiguity.some(a => a.slot === 'payment_type'), JSON.stringify(bChoice.ambiguity));
const bBen = QB.analyze('عايز انقل ملكية الخط لابني اعمل ايه');
check('ب procedure beneficiary is not customer_type', bBen.customer_type === null && bBen.signals.indexOf('beneficiary:kids') !== -1, JSON.stringify({ cust: bBen.customer_type }));
const bNamed = QB.analyze('سعر WE Business 37 كام');
check('ب named entity keeps price intent over business concept', bNamed.intent === 'price' && bNamed.customer_type === 'business', JSON.stringify({ intent: bNamed.intent }));
const bOut = QB.analyze('سعر الذهب النهارده كام؟');
check('ب out-of-scope: no concept invents a domain', bOut.category === null && bOut.division === null && bOut.customer_type === null && !bOut.usage && !bOut.voice_units, JSON.stringify({ cat: bOut.category }));
const bSchema = QB.analyze('عايز نت للموبايل بره البيت');
check('ب schema: concept fields present', Array.isArray(bSchema.concept_hits) && Array.isArray(bSchema.assumptions) && Array.isArray(bSchema.excluded) && bSchema.constraints && bSchema.scenario && bSchema.version === '4.0-b' && bSchema.division === 'Mobile', JSON.stringify({ div: bSchema.division }));
const bRenew = QB.analyze('الكود بتاع التجديد ايه؟');
check('ب كود التجديد -> operation renewal', bRenew.operation === 'renewal', JSON.stringify({ op: bRenew.operation }));

/* chat level: the named package's own price leads (never a scenario pick) */
(async () => {
  const fs2 = require('fs'); const path2 = require('path');
  global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const dataTxt = fs2.readFileSync(path2.join(ROOT, 'data/merged-v4.json'), 'utf8');
  global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
  const S2 = require(path2.join(ROOT, 'vercel-site/js/store.js'));
  require(path2.join(ROOT, 'vercel-site/js/advisor.js'));
  const Chat2 = require(path2.join(ROOT, 'vercel-site/js/chat.js'));
  await S2.loadKnowledge();
  const strip2 = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  ['what is the price of SUPER 250GB', 'سعر سوبر 250', 'بكام باقة سبيس 250'].forEach(q => {
    const t = strip2(Chat2.answer(S2, q, {}).html);
    check('named price leads: ' + q, t.indexOf('SUPER 250GB') === 0 && t.includes('450.30') && !t.includes('Sa7el'), t.slice(0, 160));
  });
  console.log('\nQUERY-CORE: ' + pass + '/' + (pass + fail));
  if (fail) process.exit(1);
})();
