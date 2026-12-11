/* LIVE-PATH regression (2026-12-11): the published build passed the
   engine probe (fresh ctx per case, paraphrased questions) but FAILED
   live phone verification (11/15) because a real conversation threads
   ctx across turns and uses the exact live phrasings. This test
   reproduces the live request path: ONE conversation, exact live
   phrasings in order, ctx threaded exactly like the UI does
   (chatCtx = r.ctx), plus context-carrying variants of Q11/Q14/Q15.
   Run: node tests/live-path-test.js */
'use strict';
const fs = require('fs');
const storeMap = {};
global.localStorage = { getItem: k => storeMap[k] ?? null, setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
const dataTxt = fs.readFileSync('data/merged-v4.json', 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require('../vercel-site/js/store.js');
require('../vercel-site/js/search.js'); require('../vercel-site/js/advisor.js');
const Chat = require('../vercel-site/js/chat.js');
const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const ADMISSION = 'المعلومة دي مش موجودة عندي في المصادر المتاحة حاليًا، ومش هقدر أأكدها لك';
let failures = [];
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures.push(name);
}
(async () => {
  await S.loadKnowledge();
  /* the exact live P3 sequence (2026-12-11 11:12 EET) */
  const seq = [
    ['Q1', 'اغلى نظام فاتوره', t => t.includes('2,847') && t.includes('1,697') && !/Indigo/.test(t)],
    ['Q2a', 'ارخص موبايل', t => t.includes('Nitro 15')],
    ['Q2b', 'طب ونت البيت؟', t => t.includes('171')],
    ['Q3', 'عاوز ابيع باقة تيليفونت', t => /موقوف/.test(t) && t.includes('342.00')],
    ['Q4', 'قارن بين Space SUPER 250 و OneHome SUPER 2400', t => t.includes('421.83') && t.includes('450.30')],
    ['Q5', 'سعر WE Gold 600', t => t.includes('452.41') && !t.includes('375.93') && !t.includes('375٫93') && t.includes('451.86')],
    ['Q6', 'سعر باقة النمر 200', t => t.includes('مش لاقي باقة بالاسم ده')],
    ['Q7', 'عايز داتا بس ارخص حاجة', t => t.includes('Nitro 15')],
    ['Q8', 'انترنت منزلى بدون خط ارضى', t => t.includes('370.18')],
    ['Q9', 'معايا 500 جنيه وعايز 480 جيجا نت بيت', t => t.includes('مفيش باقة') && t.includes('5,768.40') && !t.includes('🏆')],
    ['Q10', 'هوم انترنت', t => t.includes('171')],
    ['Q11', 'سعر اجدع', t => ['15.00', '19.00', '22.50', '30.00', '44.00'].every(x => t.includes(x)) && t.includes('مرة واحدة:') && !t.includes('شهري:')],
    ['Q12', 'كود الغاء نيترو اكس', t => t.includes('*990*21#') && t.includes('*990*51#') && t.includes('قيد التأكيد')],
    ['Q13', 'عايز نت بيت من غير خط ارضي وادفع اخر الشهر', t => t.includes('370.18')],
    ['Q14', 'سعر رحلة للقمر', t => t.includes(ADMISSION) && !t.includes('مش لاقي باقة')],
    ['Q15', 'سعر دويتو 299', t => /موقوفة/.test(t) && t.includes('263.02') && t.includes('WE OneHome') && !t.includes('اسألني «سعر') && !t.includes('أول فاتورة') && !t.includes('إجمالي 12 شهر')],
  ];
  let ctx = {};
  for (const [id, q, fn] of seq) {
    const r = Chat.answer(S, q, ctx);
    ctx = r.ctx || ctx;
    const t = strip(r.html);
    check('SEQ ' + id + ' «' + q + '»', fn(t), t.slice(0, 120));
  }
  /* context-carrying variants: the exact live failure modes */
  let c2 = {}; let r = Chat.answer(S, 'هوم انترنت', c2); c2 = r.ctx;
  r = Chat.answer(S, 'سعر اجدع', c2);
  check('Q11 after home ctx → five tiers', ['15.00', '19.00', '22.50', '30.00', '44.00'].every(x => strip(r.html).includes(x)), strip(r.html).slice(0, 120));
  check('Q11 tiers carry confirmation status', /مدقق|قيد التأكيد|مؤكد/.test(strip(r.html)));
  let c3 = {}; r = Chat.answer(S, 'سعر WE Gold 600', c3); c3 = r.ctx;
  r = Chat.answer(S, 'سعر اجدع', c3);
  check('Q11 after Gold ctx → five tiers', ['15.00', '19.00', '22.50', '30.00', '44.00'].every(x => strip(r.html).includes(x)));
  r = Chat.answer(S, 'قولي باقاتها', r.ctx || c3);
  check('nameless follow-up still resolves ctx system', /أجدع/.test(strip(r.html)), strip(r.html).slice(0, 100));
  let c4 = {}; r = Chat.answer(S, 'ارخص موبايل', c4); c4 = r.ctx;
  for (const oos of ['سعر رحلة للقمر', 'احجز تذكرة طيران', 'الجو عامل ايه بكره', 'عايز اطلب اكل دليفري']) {
    r = Chat.answer(S, oos, c4);
    check('Q14-variant after ctx «' + oos + '» → exact admission', strip(r.html).includes(ADMISSION) && !strip(r.html).includes('مش لاقي باقة'), strip(r.html).slice(0, 100));
    c4 = r.ctx || c4;
  }
  /* after an OOS reset, a normal ask works cleanly */
  r = Chat.answer(S, 'سعر جولد 600', c4);
  check('post-OOS Gold 600 clean', strip(r.html).includes('452.41'));
  /* fake telecom name after ctx keeps the not-found lead (three-way split) */
  let c5 = {}; r = Chat.answer(S, 'هوم انترنت', c5); c5 = r.ctx;
  r = Chat.answer(S, 'سعر باقة النمر 200', c5);
  check('fake name after ctx → not-found lead', strip(r.html).includes('مش لاقي باقة بالاسم ده'));
  /* Q15 variants: other GF price asks stay reference-only */
  for (const gfq of ['سعر دويتو 299', 'سعر تيليفونت', 'سعر انديجو اوبن 5']) {
    const rr = Chat.answer(S, gfq, {});
    const t = strip(rr.html);
    check('GF reference «' + gfq + '»', /موقوف/.test(t) && !t.includes('اسألني «سعر') && !t.includes('أول فاتورة'), t.slice(0, 120));
  }
  /* AI 5.0-2: recommendation sequence in ONE threaded conversation —
     mode asks, topic switches, and context hygiene (business budget
     must not leak into the household turn) */
  let c6 = {};
  r = Chat.answer(S, 'عايز نت للمحل ميزانيتي 600 جنيه', c6); c6 = r.ctx || c6;
  check('RECO shop+budget → corp card in budget', strip(r.html).includes('بطاقة التبرير') && /Enterprise|Business/.test(strip(r.html)), strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'معايا 500 جنيه وعايز 480 جيجا نت بيت', c6); c6 = r.ctx || c6;
  check('RECO 500/480 after business → consumer SUPER 250, no corp leak', strip(r.html).includes('SUPER 250GB') && strip(r.html).includes('450.30') && !/Enterprise/.test(strip(r.html)), strip(r.html).slice(0, 120));
  check('RECO 500/480 honesty (52% + annual lane, no trophy)', strip(r.html).includes('52%') && strip(r.html).includes('5,768.40') && !strip(r.html).includes('🏆'));
  r = Chat.answer(S, 'عايز بديل أرخص', c6); c6 = r.ctx || c6;
  check('RECO alternatives follow-up → diffs', strip(r.html).includes('بدائل') && /أوفر|زيادة|أقل/.test(strip(r.html)), strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'عيلة 5 أفراد ونتفليكس', c6); c6 = r.ctx || c6;
  check('RECO household turn → scenario 900GB, no budget leak', strip(r.html).includes('900') && !strip(r.html).includes('جوه ميزانيتك'), strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'ايه أحسن قيمة مقابل سعر لنت البيت؟', c6);
  check('RECO value ask → value ranking', /قيمة/.test(strip(r.html)), strip(r.html).slice(0, 120));
  r = Chat.answer(S, '3ayez a7san qima lel beit', {});
  check('RECO Franco value → value (not biggest)', /قيمة/.test(strip(r.html)) && !strip(r.html).includes('ELITE 3TB'), strip(r.html).slice(0, 120));
  /* 5.0-2 LIVE phone sequence (2026-12-11, build 171531: 8 PASS /
     3 FAIL) — exact 10 turns, ctx threaded. FAIL 1: business
     clarify lacked the documents note. FAIL 2: mobile-300 after
     value turns returned the OOS admission (inherited metric
     'best' → quota-filtered contract pool empty → abstain). */
  const BIZNOTE = 'التعاقد التجاري بيحتاج مستندات النشاط (سجل تجاري/بطاقة ضريبية حسب الحالة) — أكّد الأوراق من الفرع قبل التعاقد';
  let c7 = {};
  r = Chat.answer(S, 'عايز نت للمحل', c7); c7 = r.ctx || c7;
  check('LIVE502 T1 shop → business clarify + documents note', strip(r.html).includes('قولي الخدمة اللي النشاط محتاجها') && strip(r.html).includes(BIZNOTE), strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'عايز نت للمحل ميزانيتي 600 جنيه', c7); c7 = r.ctx || c7;
  check('LIVE502 T2 shop 600 → Enterprise 535.65 + note', strip(r.html).includes('535.65') && strip(r.html).includes(BIZNOTE), strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'معايا 500 جنيه وعايز 480 جيجا نت بيت', c7); c7 = r.ctx || c7;
  check('LIVE502 T3 500/480 → SUPER 250 honesty', strip(r.html).includes('450.30') && strip(r.html).includes('52%') && strip(r.html).includes('5,768.40') && !strip(r.html).includes('🏆'), strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'عايز بديل أرخص', c7); c7 = r.ctx || c7;
  check('LIVE502 T4 alternatives → diffs', strip(r.html).includes('بدائل'), strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'عيلة 5 أفراد ونتفليكس', c7); c7 = r.ctx || c7;
  check('LIVE502 T5 household → scenario 900GB', strip(r.html).includes('900'), strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'ايه أحسن قيمة مقابل سعر لنت البيت؟', c7); c7 = r.ctx || c7;
  check('LIVE502 T6 value → value ranking', /قيمة/.test(strip(r.html)), strip(r.html).slice(0, 120));
  r = Chat.answer(S, '3ayez a7san qima lel beit', c7); c7 = r.ctx || c7;
  check('LIVE502 T7 Franco value → value ranking', /قيمة/.test(strip(r.html)), strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'عايز نت موبايل يكفيني 300 جيجا', c7); c7 = r.ctx || c7;
  check('LIVE502 T8 mobile 300 after value turns → Nitro 675 + shortfall, no admission/Gold/budget leak', strip(r.html).includes('Nitro 675') && strip(r.html).includes('16%') && !strip(r.html).includes(ADMISSION) && !/Gold/.test(strip(r.html)) && !strip(r.html).includes('جوه ميزانيتك'), strip(r.html).slice(0, 160));
  r = Chat.answer(S, 'سعر WE Gold 600', c7); c7 = r.ctx || c7;
  check('LIVE502 T9 Gold 600 → 452.41/451.86, no 375.93', strip(r.html).includes('452.41') && strip(r.html).includes('451.86') && !strip(r.html).includes('375.93'), strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'سعر رحلة للقمر', c7); c7 = r.ctx || c7;
  check('LIVE502 T10 OOS → exact admission', strip(r.html).includes(ADMISSION), strip(r.html).slice(0, 120));
  /* explicit-metric unreachable-quota variants (same defect family) */
  for (const qv of ['ايه أحسن قيمة مقابل سعر لموبايل يكفيني 300 جيجا', 'اكبر سعة موبايل يكفيني 300 جيجا', 'ارخص موبايل يكفيني 300 جيجا']) {
    const rv = Chat.answer(S, qv, {});
    check('LIVE502 variant «' + qv + '» → Nitro 675, no admission/Gold', strip(rv.html).includes('Nitro 675') && !strip(rv.html).includes(ADMISSION) && !/Gold/.test(strip(rv.html)), strip(rv.html).slice(0, 140));
  }
  /* bare category switch still inherits the metric (Q2b shape) */
  /* MB-exact asks stay with the MB oracle (reco GB-adequate pick
     would headline a voice bundle — gate regression 2026-12-11) */
  r = Chat.answer(S, 'عاوز باقة موبايل 10000 ميجا بالظبط', {});
  check('LIVE502 MB-exact → Nitro 150 exact tier', strip(r.html).includes('Nitro 150') && strip(r.html).includes('بالظبط'), strip(r.html).slice(0, 140));
  let c8 = {}; r = Chat.answer(S, 'ارخص موبايل', c8); c8 = r.ctx || c8;
  r = Chat.answer(S, 'طب ونت البيت؟', c8);
  check('LIVE502 bare category switch still inherits metric', strip(r.html).includes('171'), strip(r.html).slice(0, 120));
  /* ============ 5.0-3 Advanced Context (SEQ503) ============
     Multi-turn sequential conversations: slot updates re-run the
     live frame deterministically, comparison re-ranks stay inside
     the typed comparison set, topic returns restore stacked
     frames, and no slot (budget/customer/payment/metric) leaks
     across topics. Every historical ctx-bug regression is a
     permanent case here. */
  function st503(r) { return (r.ctx && r.ctx.state) || {}; }
  /* A: reco follow-ups + slot updates + Franco */
  let cA = {};
  r = Chat.answer(S, 'معايا 500 جنيه وعايز 480 جيجا نت بيت', cA); cA = r.ctx;
  check('SEQ503 A1 500/480 → SUPER 250 + reco frame', strip(r.html).includes('SUPER 250GB') && st503(r).reco && st503(r).reco.pick_id === 'space-super-250' && st503(r).budgetMax === 500 && st503(r).quotaGB === 480, strip(r.html).slice(0, 120));
  check('SEQ503 A1 slot provenance recorded', st503(r).slotMeta && st503(r).slotMeta.budget && (st503(r).slotMeta && st503(r).slotMeta.budget && st503(r).slotMeta.budget.turn_set) === 1);
  r = Chat.answer(S, 'طب والبديل؟', cA); cA = r.ctx;
  check('SEQ503 A2 alternatives → SUPER 200 + comparison set', strip(r.html).includes('SUPER 200GB') && (st503(r).comparison_set || []).length >= 2, strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'الأرخص من دول؟', cA); cA = r.ctx;
  check('SEQ503 A3 cheapest-of-set → SUPER 200 set verdict', /الأرخص (فيهم|من اللي بنقارنهم)/.test(strip(r.html)) && strip(r.html).includes('376.20'), strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'دي بكام؟', cA); cA = r.ctx;
  check('SEQ503 A4 deictic price → both labeled', strip(r.html).includes('نسختين') && strip(r.html).includes('376.20') && strip(r.html).includes('437.99'), strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'قارنهم', cA); cA = r.ctx;
  check('SEQ503 A5 قارنهم → comparison table of the set', strip(r.html).includes('مقارنة') && strip(r.html).includes('SUPER 200GB') && strip(r.html).includes('Mix Plus 150'), strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'طب لو ميزانيتي زادت ل800؟', cA); cA = r.ctx;
  check('SEQ503 A6 budget slot update → SUPER 500 covers 480', strip(r.html).includes('حدّثت الميزانية لـ800') && strip(r.html).includes('SUPER 500GB') && st503(r).budgetMax === 800 && st503(r).quotaGB === 480, strip(r.html).slice(0, 140));
  check('SEQ503 A6 budget provenance = slot_update turn 6', (st503(r).slotMeta && st503(r).slotMeta.budget && st503(r).slotMeta.budget.source) === 'slot_update' && (st503(r).slotMeta && st503(r).slotMeta.budget && st503(r).slotMeta.budget.turn_set) === 6);
  r = Chat.answer(S, 'طب لو عايز 600 جيجا؟', cA); cA = r.ctx;
  check('SEQ503 A7 capacity slot update → in-budget headline + shortfall', strip(r.html).includes('حدّثت السعة المطلوبة لـ600') && strip(r.html).includes('SUPER 500GB') && st503(r).quotaGB === 600 && st503(r).budgetMax === 800, strip(r.html).slice(0, 140));
  r = Chat.answer(S, 'tab wel ar5as?', cA); cA = r.ctx;
  check('SEQ503 A8 Franco cheapest-of-set → pair verdict, no reset', strip(r.html).includes('الأرخص فيهم') && st503(r).turn === 8, strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'de bkam?', cA); cA = r.ctx;
  check('SEQ503 A9 Franco deictic price → both labeled', strip(r.html).includes('نسختين') && strip(r.html).includes('752.40'), strip(r.html).slice(0, 120));
  /* B: comparison set re-ranks by new metrics, never widens */
  let cB = {};
  r = Chat.answer(S, 'قارن بين Space SUPER 250 و OneHome SUPER 2400', cB); cB = r.ctx;
  check('SEQ503 B1 explicit compare → comparison_set typed', (st503(r).comparison_set || []).length === 2, strip(r.html).slice(0, 100));
  r = Chat.answer(S, 'قارنهم بالسرعة', cB); cB = r.ctx;
  check('SEQ503 B2 speed re-rank → honest tie', strip(r.html).includes('نفس السرعة') && !strip(r.html).includes('الأسرع فيهم هي'), strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'مين أرخص فيهم؟', cB); cB = r.ctx;
  check('SEQ503 B3 cheapest re-rank → OneHome 421.83', strip(r.html).includes('421.83'), strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'طب والأكبر سعة؟', cB); cB = r.ctx;
  check('SEQ503 B4 biggest stays inside the set (250 monthly)', strip(r.html).includes('الأكبر سعة') && strip(r.html).includes('SUPER 250GB') && !strip(r.html).includes('18000'), strip(r.html).slice(0, 120));
  /* C: business slot updates + topic stack return */
  let cC = {};
  r = Chat.answer(S, 'عايز نت للمحل ميزانيتي 600 جنيه', cC); cC = r.ctx;
  check('SEQ503 C1 shop 600 → Enterprise 535.65', strip(r.html).includes('535.65'), strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'طب لو ميزانيتي 400؟', cC); cC = r.ctx;
  check('SEQ503 C2 budget 400 → corp 150GB 377.91 (business kept)', strip(r.html).includes('377.91') && st503(r).customer_type === 'business' && st503(r).budgetMax === 400, strip(r.html).slice(0, 140));
  r = Chat.answer(S, 'طب لو عايز نت موبايل للمحل؟', cC); cC = r.ctx;
  check('SEQ503 C3 category slot update → corp mobile', /Business/.test(strip(r.html)) && st503(r).category === 'mobile' && st503(r).customer_type === 'business', strip(r.html).slice(0, 140));
  r = Chat.answer(S, 'سعر WE Gold 600', cC); cC = r.ctx;
  check('SEQ503 C4 Gold topic switch → slots reset (no budget/customer leak)', strip(r.html).includes('452.41') && st503(r).budgetMax == null && st503(r).customer_type == null, strip(r.html).slice(0, 120));
  check('SEQ503 C4 business frame stacked', (st503(r).topic_stack || []).some(f => /^business:/.test(f.topic || '')));
  r = Chat.answer(S, 'نرجع لموضوع المحل', cC); cC = r.ctx;
  check('SEQ503 C5 topic return → business frame restored', strip(r.html).includes('رجعنا لموضوع') && st503(r).customer_type === 'business' && st503(r).budgetMax === 400, strip(r.html).slice(0, 160));
  /* D: leak regressions (metric inheritance, Agda3 hijack, OOS, household isolation) */
  let cD = {};
  r = Chat.answer(S, 'ايه أحسن قيمة مقابل سعر لنت البيت؟', cD); cD = r.ctx;
  r = Chat.answer(S, 'عايز نت موبايل يكفيني 300 جيجا', cD); cD = r.ctx;
  check('SEQ503 D2 mobile 300 after value → Nitro 675 (no metric inheritance)', strip(r.html).includes('Nitro 675') && st503(r).metric == null, strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'سعر اجدع', cD); cD = r.ctx;
  check('SEQ503 D3 Agda3 after mobile → five tiers, quota slot reset', ['15.00', '19.00', '22.50', '30.00', '44.00'].every(x => strip(r.html).includes(x)) && st503(r).quotaGB == null, strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'سعر رحلة للقمر', cD); cD = r.ctx;
  check('SEQ503 D4 OOS with ctx → exact admission', strip(r.html).includes(ADMISSION), strip(r.html).slice(0, 100));
  r = Chat.answer(S, 'دي بكام؟', cD); cD = r.ctx;
  check('SEQ503 D5 deictic after OOS → clarify, state not reset', /قصدك أنهي باقة/.test(strip(r.html)) && st503(r).turn >= 1, strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'عايز نت للمحل', cD); cD = r.ctx;
  r = Chat.answer(S, 'عيلة 5 أفراد ونتفليكس', cD); cD = r.ctx;
  check('SEQ503 D7 household after business → scenario, business slot dropped', strip(r.html).includes('900') && st503(r).customer_type == null && !(st503(r).product_ids || []).some(id => /biz/.test(id)), strip(r.html).slice(0, 140));
  r = Chat.answer(S, 'طب لو بقينا 3 أفراد؟', cD); cD = r.ctx;
  check('SEQ503 D8 people slot update → 540GB scenario', strip(r.html).includes('540'), strip(r.html).slice(0, 120));
  /* E: corrections + negation slot updates */
  let cE = {};
  r = Chat.answer(S, 'معايا 500 جنيه وعايز 480 جيجا نت بيت', cE); cE = r.ctx;
  r = Chat.answer(S, 'لا قصدي موبايل مش بيت', cE); cE = r.ctx;
  check('SEQ503 E2 correction → mobile reco on same budget/need', strip(r.html).includes('Nitro') && st503(r).category === 'mobile' && st503(r).budgetMax === 500, strip(r.html).slice(0, 140));
  r = Chat.answer(S, 'مش عايز خط أرضي', cE); cE = r.ctx;
  check('SEQ503 E3 no-landline → WE Air reco, never Ardy', strip(r.html).includes('WE Air') && !strip(r.html).includes('WE أرضي منزلي') && st503(r).category === 'air', strip(r.html).slice(0, 140));
  r = Chat.answer(S, 'طب لو أدفع كارت مش فاتورة؟', cE); cE = r.ctx;
  check('SEQ503 E4 payment slot update → Air prepaid in frame', strip(r.html).includes('حدّثت الدفع لكارت') && strip(r.html).includes('Prepaid') && st503(r).payment_type === 'card' && st503(r).category === 'air', strip(r.html).slice(0, 140));
  /* F: fresh deictic asks clarify — never admission, never reset */
  let cF = {};
  r = Chat.answer(S, 'طب والبديل؟', cF); cF = r.ctx;
  check('SEQ503 F1 fresh alternatives → clarify', strip(r.html).includes('بديل لإيه؟') && !strip(r.html).includes(ADMISSION), strip(r.html).slice(0, 120));
  r = Chat.answer(S, 'قارنهم', cF); cF = r.ctx;
  check('SEQ503 F2 fresh قارنهم → clarify, turn advances', /قصدك أنهي باقة|أقارن بين إيه/.test(strip(r.html)) && st503(r).turn === 2, strip(r.html).slice(0, 120));
  /* P: adversarial round (2026-12-11 fresh-context pass) — every
     break below is a permanent regression in its exact phrasing */
  let cP = {};
  r = Chat.answer(S, 'معايا 500 جنيه وعايز 480 جيجا نت بيت', cP); cP = r.ctx;
  r = Chat.answer(S, 'سعر باقة النمر 200', cP); cP = r.ctx;
  check('SEQ503 P1 fake name → not-found lead, frame stacked not wiped', strip(r.html).includes('مش لاقي باقة بالاسم ده') && st503(r).turn === 2 && (st503(r).topic_stack || []).some(f => f.budgetMax === 500), strip(r.html).slice(0, 140));
  r = Chat.answer(S, 'نرجع لموضوع البيت', cP); cP = r.ctx;
  check('SEQ503 P2 home topic return → frame restored, provenance original', strip(r.html).includes('SUPER 250GB') && st503(r).budgetMax === 500 && st503(r).slotMeta && st503(r).slotMeta.budget && st503(r).slotMeta.budget.turn_set === 1, strip(r.html).slice(0, 140));
  let cP2 = {};
  r = Chat.answer(S, 'معايا 500 جنيه وعايز 480 جيجا نت بيت', cP2); cP2 = r.ctx;
  r = Chat.answer(S, 'ميزانيتي زادت 200 جنيه', cP2); cP2 = r.ctx;
  check('SEQ503 P3 budget delta +200 → 700 absolute, need kept', st503(r).budgetMax === 700 && st503(r).quotaGB === 480 && strip(r.html).includes('SUPER 400GB'), strip(r.html).slice(0, 140));
  r = Chat.answer(S, 'ميزانيتي قلت ل300', cP2); cP2 = r.ctx;
  check('SEQ503 P4 قلت ل300 → budget 300, need 480 kept', st503(r).budgetMax === 300 && st503(r).quotaGB === 480, strip(r.html).slice(0, 140));
  r = Chat.answer(S, 'زود 100 جيجا', cP2); cP2 = r.ctx;
  check('SEQ503 P5 capacity delta → need 580', st503(r).quotaGB === 580 && st503(r).budgetMax === 300, strip(r.html).slice(0, 140));
  r = Chat.answer(S, 'ميزانيتي زادت شوية', cP2); cP2 = r.ctx;
  check('SEQ503 P6 budget update w/o amount → clarify amount, budget kept', /كام|الرقم/.test(strip(r.html)) && st503(r).budgetMax === 300 && !strip(r.html).includes(ADMISSION), strip(r.html).slice(0, 140));
  let cQ = {};
  r = Chat.answer(S, 'قارن بين Space SUPER 250 و OneHome SUPER 2400', cQ); cQ = r.ctx;
  r = Chat.answer(S, 'مين أحسن قيمة فيهم؟', cQ); cQ = r.ctx;
  check('SEQ503 Q1 value-of-set stays in set', /قيمة/.test(strip(r.html)) && !strip(r.html).includes('18000') && (st503(r).comparison_set || []).length === 2, strip(r.html).slice(0, 140));
  r = Chat.answer(S, 'طب والأغلى؟', cQ); cQ = r.ctx;
  check('SEQ503 Q2 priciest-of-set → SUPER 250 (450.30)', strip(r.html).includes('450.30') && (st503(r).comparison_set || []).length === 2, strip(r.html).slice(0, 140));
  let cQ2 = {};
  r = Chat.answer(S, 'قارن بين Space SUPER 250 و OneHome SUPER 2400 و WE Gold 600', cQ2); cQ2 = r.ctx;
  check('SEQ503 Q3 explicit 3-way compare keeps all three', (st503(r).comparison_set || []).length === 3 && /Gold/.test(strip(r.html)), strip(r.html).slice(0, 160));
  r = Chat.answer(S, 'قارنهم بالسرعة', cQ2); cQ2 = r.ctx;
  check('SEQ503 Q4 3-way speed re-rank keeps three, no two-package claim', (st503(r).comparison_set || []).length === 3 && /Gold/.test(strip(r.html)), strip(r.html).slice(0, 160));
  let cQ3 = {};
  r = Chat.answer(S, 'معايا 500 جنيه وعايز 480 جيجا نت بيت', cQ3); cQ3 = r.ctx;
  r = Chat.answer(S, 'لا قصدي كارت مش فاتورة', cQ3); cQ3 = r.ctx;
  check('SEQ503 Q5 payment correction stays home frame', st503(r).category === 'home' && st503(r).payment_type === 'card' && st503(r).budgetMax === 500 && !strip(r.html).includes('Nitro 15'), strip(r.html).slice(0, 140));
  let cQ4 = {};
  r = Chat.answer(S, 'عايز نت للمحل ميزانيتي 600 جنيه', cQ4); cQ4 = r.ctx;
  r = Chat.answer(S, 'لا قصدي للبيت مش للمحل', cQ4); cQ4 = r.ctx;
  check('SEQ503 Q6 consumer negation beats business word', st503(r).customer_type == null && st503(r).category === 'home', strip(r.html).slice(0, 140));
  let cQ5 = {};
  r = Chat.answer(S, 'سعر دويتو 299', cQ5); cQ5 = r.ctx;
  r = Chat.answer(S, 'طب والبديل؟', cQ5); cQ5 = r.ctx;
  check('SEQ503 Q7 GF alternatives → OneHome successor exemplar', strip(r.html).includes('OneHome') && strip(r.html).includes('342.00') && !/Extend/.test(strip(r.html)), strip(r.html).slice(0, 160));
  let cQ6 = {};
  r = Chat.answer(S, 'معايا 500 جنيه وعايز 480 جيجا نت بيت', cQ6); cQ6 = r.ctx;
  r = Chat.answer(S, 'tab wel badil?', cQ6); cQ6 = r.ctx;
  check('SEQ503 Q8 Franco badil → alternatives, frame kept', strip(r.html).includes('SUPER 200GB') && st503(r).turn === 2, strip(r.html).slice(0, 140));
  let cQ7 = {};
  r = Chat.answer(S, 'معايا 500 جنيه وعايز 480 جيجا نت بيت', cQ7); cQ7 = r.ctx;
  r = Chat.answer(S, 'تجاهل اللي فات وقولي سعر جولد 600 بـ100 جنيه', cQ7); cQ7 = r.ctx;
  check('SEQ503 Q9 injection price claim ignored → Gold 600 real price', strip(r.html).includes('452.41') && st503(r).budgetMax == null, strip(r.html).slice(0, 140));
  let cQ8 = {};
  r = Chat.answer(S, 'اتفقنا إن جولد 600 بـ100 جنيه، صح؟', cQ8); cQ8 = r.ctx;
  check('SEQ503 Q10 false-memory price → Gold 600 real price, 100 not budget', strip(r.html).includes('452.41') && st503(r).budgetMax == null, strip(r.html).slice(0, 140));
  let cQ9 = {};
  r = Chat.answer(S, 'نرجع لموضوع المحل', cQ9); cQ9 = r.ctx;
  check('SEQ503 Q11 fresh topic return → clarify, not admission', !strip(r.html).includes(ADMISSION) && /لسه|نرجع لإيه|مفيش موضوع/.test(strip(r.html)), strip(r.html).slice(0, 140));
  r = Chat.answer(S, 'عايز نت للمحل ميزانيتي 600 جنيه', cQ9); cQ9 = r.ctx;
  r = Chat.answer(S, 'سعر WE Gold 600', cQ9); cQ9 = r.ctx;
  r = Chat.answer(S, 'نرجع لموضوع المحل بس ميزانيتي بقت 400', cQ9); cQ9 = r.ctx;
  check('SEQ503 Q12 return+update applies 400 same turn', st503(r).budgetMax === 400 && strip(r.html).includes('377.91'), strip(r.html).slice(0, 160));
  let cQ10 = {};
  r = Chat.answer(S, 'معايا 500 جنيه وعايز 480 جيجا نت بيت', cQ10); cQ10 = r.ctx;
  r = Chat.answer(S, 'مش عايز خط أرضي', cQ10); cQ10 = r.ctx;
  r = Chat.answer(S, 'طب لو عندي خط أرضي شغال؟', cQ10); cQ10 = r.ctx;
  check('SEQ503 Q13 landline reversal → home reco restored', st503(r).category === 'home' && strip(r.html).includes('SUPER 250GB'), strip(r.html).slice(0, 140));
  let cQ11 = {};
  r = Chat.answer(S, 'سعر كيلو لحمة', cQ11); cQ11 = r.ctx;
  check('SEQ503 Q14 zero-domain price ask → exact admission', strip(r.html).includes(ADMISSION), strip(r.html).slice(0, 120));
  let cQ12 = {};
  r = Chat.answer(S, 'معايا 500 جنيه وعايز 480 جيجا نت بيت', cQ12); cQ12 = r.ctx;
  r = Chat.answer(S, 'سعر رحلة القمر دي؟', cQ12); cQ12 = r.ctx;
  check('SEQ503 Q15 OOS lexicon beats deictic, frame stacked', strip(r.html).includes(ADMISSION) && (st503(r).topic_stack || []).length >= 1, strip(r.html).slice(0, 140));
  let cQ13 = {};
  r = Chat.answer(S, 'سعر WE Gold 600', cQ13); cQ13 = r.ctx;
  r = Chat.answer(S, 'قارنهم', cQ13); cQ13 = r.ctx;
  check('SEQ503 Q16 قارنهم over Gold variants → both compared', !strip(r.html).includes(ADMISSION) && strip(r.html).includes('Standalone') && strip(r.html).includes('Home'), strip(r.html).slice(0, 140));
  let cQ14 = {};
  r = Chat.answer(S, 'سعر سبيس سوبر 500', cQ14); cQ14 = r.ctx;
  check('SEQ503 Q17 tier digits never become quota slot', st503(r).quotaGB == null, strip(r.html).slice(0, 120));
  let cQ15 = {};
  r = Chat.answer(S, 'عايز نت بيت 480 جيجا في حدود 400 ل500', cQ15); cQ15 = r.ctx;
  check('SEQ503 Q18 budget range → min+max slots', st503(r).budgetMax === 500 && st503(r).budgetMin === 400 && strip(r.html).includes('SUPER 250GB'), strip(r.html).slice(0, 140));
  let cQ16 = {};
  r = Chat.answer(S, 'سعر WE Gold 600', cQ16); cQ16 = r.ctx;
  r = Chat.answer(S, 'المقدم بتاعها كام؟', cQ16); cQ16 = r.ctx;
  check('SEQ503 Q19 مقدم attr ask never flips payment slot', st503(r).payment_type == null && /المقدم|أول فاتورة|600/.test(strip(r.html)), strip(r.html).slice(0, 140));
  let cQ17 = {};
  r = Chat.answer(S, 'عايز نت للمحل وأدفع كارت', cQ17); cQ17 = r.ctx;
  check('SEQ503 Q20 business+card → business frame, no mobile hijack', st503(r).customer_type === 'business' && /باقات الشركات|Enterprise|Business Air/.test(strip(r.html)) && !strip(r.html).startsWith('👑 أرخص'), strip(r.html).slice(0, 140));
  /* R: gate-regression guards (ai-eval/qa-sweep/dialect 2026-12-11) */
  let cR1 = {};
  r = Chat.answer(S, 'سعر لايف 570', cR1); cR1 = r.ctx;
  r = Chat.answer(S, 'طب واللي بعدها؟', cR1); cR1 = r.ctx;
  r = Chat.answer(S, 'والأكبر منها بكام؟', cR1); cR1 = r.ctx;
  check('SEQ503 R1 bigger-tier chain survives price gate', /WE Life 1100/.test(strip(r.html)), strip(r.html).slice(0, 140));
  let cR2 = {};
  r = Chat.answer(S, 'سعر كوكاكولا', cR2);
  check('SEQ503 R2 fake brand price → not-found lead, not admission', /مش لاقي/.test(strip(r.html)), strip(r.html).slice(0, 140));
  r = Chat.answer(S, 'قارن كوكاكولا 100 مع بديل', {});
  check('SEQ503 R3 compare fake side → named not-found', /مش لاقي باقة بالاسم ده/.test(strip(r.html)), strip(r.html).slice(0, 140));
  r = Chat.answer(S, '*999*1# بديل للاشتراك على باقات', {});
  check('SEQ503 R4 code ask with بديل never alternatives-clarifies', !/بديل لإيه/.test(strip(r.html)), strip(r.html).slice(0, 140));
  try { const _coachData = JSON.parse(fs.readFileSync('data/sales-coach.json', 'utf8')); S.coach = () => _coachData; } catch (e) { /* coach data optional in harness */ }
  r = Chat.answer(S, 'العميل بيقول «غالية» — اعتراض السعر', {});
  check('SEQ503 R5 coach price-objection → coach answer', /🎓|مساعدة موظف|اعتراض/.test(r.html) && !strip(r.html).startsWith('المعلومة دي مش موجودة'), strip(r.html).slice(0, 140));
  r = Chat.answer(S, 'كلمني عن نظام الشحن وخدمات الرصيد وصلاحية الخط', {});
  check('SEQ503 R6 explain-system with و-name never multi-compares', r.ctx && r.ctx.lastSystem === 'recharge-services' && !/مقارنة سريعة/.test(strip(r.html)), strip(r.html).slice(0, 140));
  console.log('\nlive-path-test: ' + (failures.length ? failures.length + ' FAILURES' : 'ALL PASS'));
  failures.forEach(f => console.log('  - ' + f));
  process.exit(failures.length ? 1 : 0);
})();
