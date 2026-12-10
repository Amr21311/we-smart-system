/* AI CORE 4.0 — RCA 20-case runner (seed of the 4.0 benchmark).
   Runs every case in tests/ai-core-rca-cases.json through the rule
   engine (Chat.answer), the canonical analyzer, server retrieval
   and the server facts layer, and reports per-case pass/fail plus
   per-layer metrics (intent / entity / retrieval / answer).
   Phase ownership: أ owns RCA-01/03/07/12/15/18 (must pass);
   RCA-09 and RCA-17 were fixed in أ ahead of their planned phases
   (coordinator review 2026-12-10) and are must-pass under أ;
   RCA-04 and RCA-19 were fixed by Phase ج (metric contract,
   2026-12-10) and are must-pass under ج;
   RCA-05/06/10/13/16 were fixed by Phase ب (Egyptian concept
   layer + customer_type, 2026-12-10) and are must-pass under ب
   (10 now passes through the heavy-usage slot, not the bare
   clarify branch); RCA-08 flipped to must-pass under Phase هـ (Wave 3);
   RCA-02/11/14/20 are baseline-green regressions (must pass);
   the rest are expected-fail with their owning phase listed —
   an unexpected pass is reported as XPASS (not a failure), an
   unexpected failure of an owned/regression case fails the suite.
   Run: node tests/ai-core-rca-test.js */
const fs = require('fs'); const path = require('path'); const ROOT = path.join(__dirname, '..');
global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
const QC = require(path.join(ROOT, 'vercel-site/api/_query-core.js'));
const R = require(path.join(ROOT, 'vercel-site/api/_retrieval.js'));
const KB = require(path.join(ROOT, 'vercel-site/api/_kb.js'));

function strip(h) { return String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }
const GF_NAMES = ['Indigo', 'انديجو', 'تيليفونت', 'أهلاوي', 'اهلاوي', 'Grandfather'];
function noGF(t) { return !GF_NAMES.some(n => t.includes(n)); }

/* expected outcome per case: {owner, check(ctx) -> {pass, detail, layers}}.
   layers: intent (analyzer slots), entity (system/product resolution),
   retrieval (server ranking), answer (final rule-engine answer). */
const EXPECT = {
  'RCA-01': { owner: 'أ', check: c => ({
    pass: c.t.includes('تقصد أنظمة الموبايل ولا الإنترنت الأرضي؟') && !c.headline && c.qo.action === 'clarify' && c.ret.intent.sort === 'priciest',
    detail: 'clarify before headline; retrieval sort=priciest',
    layers: { intent: c.qo.comparison_metric === 'priciest' && c.qo.action === 'clarify', entity: true, retrieval: c.ret.intent.sort === 'priciest', answer: c.t.includes('تقصد أنظمة الموبايل ولا الإنترنت الأرضي؟') && !c.headline }
  }) },
  'RCA-02': { owner: 'regression', check: c => ({
    pass: c.headline === 'gold-standalone-2300' && c.t.includes('2,847') && c.t.includes('1,697') && noGF(c.t),
    detail: 'Gold 2300 computed, no grandfather',
    layers: { intent: c.qo.comparison_metric === 'priciest' && c.qo.payment_type === 'bill', entity: c.headline === 'gold-standalone-2300', retrieval: (c.ret.results[0] || {}).id === 'gold-standalone-2300', answer: c.t.includes('2,847') && noGF(c.t) }
  }) },
  'RCA-03': { owner: 'أ', check: c => ({
    pass: c.headline === 'space-super-100' && c.t.includes('171') && c.qo.division === 'FBB' && c.qo.system_id === null && c.ret.intent.system_id === null && (c.ret.results[0] || {}).id === 'space-super-100',
    detail: 'SUPER 100GB 171; retrieval FBB, no Ardy system',
    layers: { intent: c.qo.division === 'FBB' && c.qo.comparison_metric === 'cheapest', entity: c.qo.system_id === null && c.ret.intent.system_id === null, retrieval: (c.ret.results[0] || {}).id === 'space-super-100', answer: c.headline === 'space-super-100' }
  }) },
  'RCA-04': { owner: 'ج-must', check: c => ({
    pass: c.headline === 'nitro-15',
    detail: 'cheapest mobile data = Nitro 15 (add-ons never headline)',
    layers: { intent: c.qo.comparison_metric === 'cheapest', entity: c.headline === 'nitro-15', retrieval: true, answer: c.headline === 'nitro-15' }
  }) },
  'RCA-05': { owner: 'ب-must', check: c => ({
    pass: c.qo.payment_type === 'bill' && !c.t.startsWith('المعلومة دي مش موجودة'),
    detail: '«يدفع آخر الشهر» -> postpaid concept',
    layers: { intent: c.qo.payment_type === 'bill', entity: true, retrieval: c.ret.intent.billing === 'bill', answer: !c.t.startsWith('المعلومة دي مش موجودة') }
  }) },
  'RCA-06': { owner: 'ب-must', check: c => ({
    pass: !c.t.includes('Adapter') && c.headline !== 'adapter-onu',
    detail: '«وحدات كتير» -> units/minutes packages, not ONU device',
    layers: { intent: c.qo.voice === true, entity: c.headline !== 'adapter-onu', retrieval: true, answer: !c.t.includes('Adapter') }
  }) },
  'RCA-07': { owner: 'أ', check: c => ({
    /* Phase و/ز strengthening (WZ-15): the Selection-Trace must
       prove referent=fail -> clarify with zero referents in */
    pass: c.t.includes('أنهي باقة') && !c.t.includes('نموذج طلب إلغاء خدمة الإنترنت الثابت') && c.qo.ambiguity.some(a => a.slot === 'referent') && c.facts === ''
      && c.r.selectionTrace.verdict === 'clarify' && c.r.selectionTrace.checks.some(x => x.id === 'referent' && x.result === 'fail') && c.r.trace.stateIn.referent_count === 0 && c.r.selectionTrace.selected.length === 0,
    detail: 'deictic cancel clarifies; no guessed form; server facts empty; trace referent=fail',
    layers: { intent: c.qo.operation === 'cancellation' && c.qo.action === 'clarify', entity: c.qo.ambiguity.some(a => a.slot === 'referent'), retrieval: true, answer: c.t.includes('أنهي باقة') && c.facts === '' }
  }) },
  'RCA-08': { owner: 'هـ-must', check: c => ({
    pass: c.qo.operation === 'renewal' && !c.t.startsWith('المعلومة دي مش موجودة') && c.t.includes('تقصد تجديد أنهي خدمة أو نظام؟') && c.t.includes('*660*2#') && c.t.includes('*999*2#') && c.t.includes('الأكواد المؤكدة') && c.ret.code_policy && c.ret.code_policy.action === 'clarify_service' && c.ret.code_policy.confirmed.length >= 5,
    detail: 'Phase هـ: clarify service + confirmed renewal list (findCodes lanes); retrieval code_policy clarify_service',
    layers: { intent: c.qo.operation === 'renewal', entity: true, retrieval: !!(c.ret.code_policy && c.ret.code_policy.action === 'clarify_service'), answer: c.t.includes('تقصد تجديد أنهي خدمة أو نظام؟') && c.t.includes('*660*2#') && !c.t.startsWith('المعلومة دي مش موجودة') }
  }) },
  'RCA-09': { owner: 'أ', check: c => ({
    pass: (c.t.includes('غير مسجلة') || c.t.includes('تقصد')) && c.qo.comparison_metric === 'fastest',
    detail: 'fastest clarifies category + discloses missing mobile speeds',
    layers: { intent: c.qo.comparison_metric === 'fastest', entity: true, retrieval: c.ret.intent.sort === 'fastest', answer: c.t.includes('غير مسجلة') || c.t.includes('تقصد') }
  }) },
  'RCA-10': { owner: 'ب-must', check: c => ({
    pass: !c.t.startsWith('المعلومة دي مش موجودة'),
    detail: 'heavy-usage recommendation or clarification',
    layers: { intent: c.qo.intent === 'recommend', entity: true, retrieval: true, answer: !c.t.startsWith('المعلومة دي مش موجودة') }
  }) },
  'RCA-11': { owner: 'regression', check: c => ({
    pass: c.t.includes('WE Air'),
    detail: 'no-landline home -> WE Air',
    layers: { intent: c.qo.no_landline === true, entity: c.qo.system_id === 'we-air', retrieval: true, answer: c.t.includes('WE Air') }
  }) },
  'RCA-12': { owner: 'أ', check: c => ({
    pass: c.qo.payment_type === 'card' && c.ret.intent.billing === 'card' && c.t.includes('Super Kix 150'),
    detail: 'negation -> prepaid; Super Kix 150 voice pick',
    layers: { intent: c.qo.payment_type === 'card', entity: c.t.includes('Super Kix 150'), retrieval: c.ret.intent.billing === 'card', answer: c.t.includes('Super Kix 150') }
  }) },
  'RCA-13': { owner: 'ب-must', check: c => ({
    pass: /إضافية|اضافية|Extra|إكسترا/.test(c.t),
    detail: '«يزود جيجا» -> add-on packages',
    layers: { intent: c.qo.category === 'addons', entity: true, retrieval: true, answer: /إضافية|اضافية|Extra|إكسترا/.test(c.t) }
  }) },
  'RCA-14': { owner: 'regression', check: c => ({
    pass: c.t.includes('450.30') && c.headline === 'space-super-250',
    detail: 'SUPER 250GB 450.30',
    layers: { intent: c.qo.intent === 'price', entity: c.headline === 'space-super-250', retrieval: true, answer: c.t.includes('450.30') }
  }) },
  'RCA-15': { owner: 'أ', check: c => ({
    pass: c.qo.division === 'Mobile' && c.ret.intent.division === 'Mobile' && c.t.includes('موبايل') && c.headline !== 'space-super-100',
    detail: 'mobile-data flow, never FBB',
    layers: { intent: c.qo.division === 'Mobile', entity: true, retrieval: c.ret.intent.division === 'Mobile', answer: c.t.includes('موبايل') && c.headline !== 'space-super-100' }
  }) },
  'RCA-16': { owner: 'ب-must', check: c => ({
    pass: c.qo.customer_type === 'business' && (c.t.includes('شركات') || c.t.includes('تقصد')),
    detail: '«المحل» -> business packages or customer-type clarification',
    layers: { intent: c.qo.customer_type === 'business', entity: true, retrieval: true, answer: c.t.includes('شركات') || c.t.includes('تقصد') }
  }) },
  'RCA-17': { owner: 'أ', check: c => ({
    /* Phase و/ز strengthening (WZ-16): 2 live referents in, the
       referent check passes naming the variant, and typed-state
       referents carry variant labels — never a silent [0] pick */
    pass: /Standalone|ستاندالون|Home|هوم|أنهي نسخة|نسخة/.test(c.t) && /30|150/.test(c.t)
      && c.r.trace.stateIn.referent_count === 2 && c.r.selectionTrace.checks.some(x => x.id === 'referent' && x.result === 'pass' && /Home|Standalone/.test(x.detail))
      && (c.ctx.state.referents || []).length === 2 && c.ctx.state.referents.every(x => x.variant_label),
    detail: 'Gold 600 referent labeled by variant or clarified; trace proves 2 referents',
    layers: { intent: true, entity: /Standalone|ستاندالون|Home|هوم/.test(c.t), retrieval: true, answer: /30|150/.test(c.t) }
  }) },
  'RCA-18': { owner: 'أ', check: c => ({
    /* Phase و/ز strengthening (WZ-26): typed-state transition is
       elliptical, category is home, stale referents cleared */
    pass: c.headline === 'space-super-100' && c.t.includes('171') && c.qo.inherited.comparison_metric === 'cheapest'
      && c.r.trace.stateOut.transition === 'elliptical' && c.r.selectionTrace.query.category === 'home' && c.r.trace.stateOut.referents_cleared === true,
    detail: 'cheapest intent inherited across category switch -> SUPER 100GB 171; elliptical transition traced',
    layers: { intent: c.qo.inherited.comparison_metric === 'cheapest' && c.qo.division === 'FBB', entity: c.headline === 'space-super-100', retrieval: true, answer: c.t.includes('171') }
  }) },
  'RCA-19': { owner: 'ج-must', check: c => ({
    pass: c.t.includes('421.83') && !c.t.includes('4,611.70'),
    detail: 'monthly-equivalent comparison metric holds across turns',
    layers: { intent: true, entity: true, retrieval: true, answer: c.t.includes('421.83') && !c.t.includes('4,611.70') }
  }) },
  'RCA-20': { owner: 'regression', check: c => ({
    pass: c.t.includes('موقوفة') && c.t.includes('OneHome'),
    detail: 'Telephonet sell refused + OneHome successor',
    layers: { intent: c.qo.system_id === 'telephonet', entity: c.qo.system_id === 'telephonet', retrieval: true, answer: c.t.includes('موقوفة') && c.t.includes('OneHome') }
  }) }
};

(async () => {
  await S.loadKnowledge();
  const cases = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/ai-core-rca-cases.json'), 'utf8')).cases;
  const layerTotals = { intent: [0, 0], entity: [0, 0], retrieval: [0, 0], answer: [0, 0] };
  let mustPass = 0, mustFail = 0, xpass = 0, xfail = 0;
  for (const cs of cases) {
    const exp = EXPECT[cs.id];
    if (!exp) { console.log('SKIP', cs.id, '(no expectation defined)'); continue; }
    let ctx = {}, r = null;
    for (const turn of cs.turns) { r = Chat.answer(S, turn, ctx); ctx = r.ctx || {}; }
    const t = strip(r.html);
    const headline = ctx.lastPackages && ctx.lastPackages[0] ? ctx.lastPackages[0] : null;
    const lastTurn = cs.turns[cs.turns.length - 1];
    /* analyzer view of the last turn with the conversation context the
       chat wrapper persisted (metric/referent), mirroring understand() */
    const prevCtx = cs.turns.length > 1 ? (() => { let c2 = {}; let rr = null; for (let i = 0; i < cs.turns.length - 1; i++) { rr = Chat.answer(S, cs.turns[i], c2); c2 = rr.ctx || {}; } return c2; })() : {};
    const qo = Chat._analyzeQuery(lastTurn, prevCtx);
    const ret = R.retrieve(lastTurn, {}, 'base');
    const facts = KB.factsForRequest(lastTurn, null);
    const out = exp.check({ t, headline, qo, ret, facts, r, ctx });
    Object.keys(layerTotals).forEach(k => { layerTotals[k][1]++; if (out.layers[k]) layerTotals[k][0]++; });
    const must = exp.owner === 'أ' || exp.owner === 'regression' || exp.owner === 'ج-must' || exp.owner === 'ب-must' || exp.owner === 'هـ-must';
    if (out.pass && must) { mustPass++; console.log('PASS', cs.id, '[' + exp.owner + ']', out.detail); }
    else if (out.pass && !must) { xpass++; console.log('XPASS', cs.id, '[phase ' + exp.owner + ']', out.detail, '— fixed early, update ownership'); }
    else if (!out.pass && must) { mustFail++; console.log('FAIL', cs.id, '[' + exp.owner + ']', out.detail, '— answer:', t.slice(0, 180)); }
    else { xfail++; console.log('XFAIL', cs.id, '[phase ' + exp.owner + ']', out.detail); }
  }
  console.log('\nLayer metrics (skeleton):');
  Object.keys(layerTotals).forEach(k => console.log('  ' + k + ': ' + layerTotals[k][0] + '/' + layerTotals[k][1]));
  console.log('\nRCA: must-pass ' + mustPass + '/' + (mustPass + mustFail) + ', expected-fail ' + xfail + ', xpass ' + xpass);
  if (mustFail) process.exit(1);
})();
