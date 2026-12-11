/* 5.0-3 context-core unit tests: follow-up classification, slot
   extraction, inheritance matrix, topic stack, slot provenance,
   browser/server byte parity. Run: node tests/context-core-test.js */
'use strict';
const fs = require('fs');
const path = require('path');
const CC = require('../vercel-site/js/context-core.js');
const NC = require('../vercel-site/js/needs-core.js');
let failures = [];
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures.push(name);
}
function eq(name, got, want) { check(name, JSON.stringify(got) === JSON.stringify(want), 'got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want)); }

/* --- follow-up classification --- */
eq('classify قارنهم', CC.classifyFollowUp('قارنهم').kind, 'compare_set');
eq('classify قارنهم بالسرعة metric', CC.classifyFollowUp('قارنهم بالسرعة').metric, 'fastest');
eq('classify قارنهم بسعر الجيجا metric', CC.classifyFollowUp('قارنهم بسعر الجيجا').metric, 'perGB');
eq('classify الأرخص من دول', CC.classifyFollowUp('الأرخص من دول؟').kind, 'cheapest_of_set');
eq('classify مين أرخص فيهم', CC.classifyFollowUp('مين أرخص فيهم؟').metric, 'cheapest');
eq('classify طب والأكبر سعة', CC.classifyFollowUp('طب والأكبر سعة؟').metric, 'biggest');
eq('classify طب والبديل', CC.classifyFollowUp('طب والبديل؟').kind, 'alternatives');
eq('classify دي بكام', CC.classifyFollowUp('دي بكام؟').kind, 'deictic_attr');
eq('classify نرجع لموضوع المحل', CC.classifyFollowUp('نرجع لموضوع المحل').topicHint, 'business');
eq('classify fresh ask → null', CC.classifyFollowUp('سعر WE Gold 600').kind, null);
eq('classify Franco mapped tab wel ar5as', CC.classifyFollowUp(NC.arabiziToArabic('tab wel ar5as?')).kind, 'cheapest_of_set');
eq('classify Franco mapped de bkam', CC.classifyFollowUp(NC.arabiziToArabic('de bkam?')).kind, 'deictic_attr');
eq('classify Franco mapped 2arenhom bel sor3a', CC.classifyFollowUp(NC.arabiziToArabic('2arenhom bel sor3a')).metric, 'fastest');

/* --- slot extraction --- */
let u = CC.extractSlotUpdates('طب لو ميزانيتي زادت ل800؟', {});
eq('slot budget زادت ل800', u.budget && u.budget.value.max, 800);
u = CC.extractSlotUpdates('طب لو ميزانيتي 400؟', {});
eq('slot budget bare 400', u.budget && u.budget.value.max, 400);
u = CC.extractSlotUpdates('طب لو عايز 600 جيجا؟', {});
eq('slot capacity 600', u.capacity && u.capacity.value.gb, 600);
check('slot capacity: bare quota mention is not an update', !CC.extractSlotUpdates('فيها كام جيجا؟', {}).capacity);
u = CC.extractSlotUpdates('لا قصدي موبايل مش بيت', {});
eq('slot category correction mobile (negated home loses)', u.category && u.category.value, 'mobile');
u = CC.extractSlotUpdates('مش عايز خط أرضي', {});
check('slot noLandline → air', u.noLandline && u.noLandline.value === true && u.category && u.category.value === 'air');
u = CC.extractSlotUpdates('طب لو أدفع كارت مش فاتورة؟', {});
eq('slot payment card (first positive wins)', u.payment && u.payment.value, 'card');
u = CC.extractSlotUpdates('طب لو عايز نت موبايل للمحل؟', {});
check('slot category mobile + customer business', u.category.value === 'mobile' && u.customer.value === 'business');
u = CC.extractSlotUpdates('طب لو بقينا 3 أفراد؟', {});
eq('slot people 3', u.people && u.people.value, 3);
check('hasSlotUpdate empty', !CC.hasSlotUpdate(CC.extractSlotUpdates('سعر WE Gold 600', {})));
check('hasSlotUpdate budget', CC.hasSlotUpdate(CC.extractSlotUpdates('طب لو ميزانيتي 400؟', {})));

/* --- inheritance matrix (structural leak prevention) --- */
const inhClear = CC.inheritanceFor('clear');
check('inheritance clear: nothing rides', !inhClear.needs && !inhClear.metric && !inhClear.scenario && !inhClear.referents && !inhClear.comparison);
const inhSlot = CC.inheritanceFor('slot_update');
check('inheritance slot_update: frame rides, metric never', inhSlot.needs && inhSlot.scenario && inhSlot.referents && !inhSlot.metric);
const inhEll = CC.inheritanceFor('elliptical');
check('inheritance elliptical: metric only', inhEll.metric && !inhEll.needs);
const inhRef = CC.inheritanceFor('reference');
check('inheritance reference: frame needs ride, metric does not', inhRef.needs && !inhRef.metric && inhRef.comparison);
const inhRet = CC.inheritanceFor('topic_return');
check('inheritance topic_return: frame restored', inhRet.needs && inhRet.scenario && inhRet.comparison);

/* --- topic stack --- */
const stBiz = { category: null, division: 'FBB', customer_type: 'business', payment_type: null, budgetMax: 400, budgetSoft: false, quotaGB: null, metric: null, system_id: 'we-business-internet', scenario: null, reco: { mode: 'within_budget', pick_id: 'biznitro-150', alternative_ids: [] }, comparison_set: ['biznitro-150'], referents: [{ product_id: 'biznitro-150' }], turn: 3 };
eq('topicKey business', CC.topicKeyOf(stBiz), 'business:any');
eq('topicKey mobile', CC.topicKeyOf({ category: 'mobile', division: 'Mobile' }), 'cat:mobile');
eq('topicKey household scenario', CC.topicKeyOf({ scenario: { activities: ['video'], people: 5 } }), 'scenario');
const frame = CC.frameSnapshot(stBiz, { service_category: { value: 'mobile' } }, 3);
check('frameSnapshot carries slots+reco', frame.topic === 'business:any' && frame.budgetMax === 400 && frame.reco.pick_id === 'biznitro-150');
let stack = CC.pushTopic([], frame);
eq('pushTopic 1', stack.length, 1);
stack = CC.pushTopic(stack, frame);
eq('pushTopic dedupes same topic', stack.length, 1);
check('findTopicFrame business hint', CC.findTopicFrame(stack, 'business').topic === 'business:any');
check('findTopicFrame no match → null', CC.findTopicFrame(stack, 'we-gold') === null);
check('findTopicFrame null hint → latest', CC.findTopicFrame(stack, null).topic === 'business:any');

/* --- slot provenance --- */
let meta = CC.stampSlotMeta({}, { budget: null, quotaGB: null, category: null, customer_type: null, payment_type: null, metric: null }, { budget: 500, quotaGB: 480, category: 'home', customer_type: null, payment_type: null, metric: null }, 1, 'explicit');
eq('stamp budget turn 1 explicit', meta.budget, { turn_set: 1, source: 'explicit' });
meta = CC.stampSlotMeta(meta, { budget: 500, quotaGB: 480, category: 'home', customer_type: null, payment_type: null, metric: null }, { budget: 800, quotaGB: 480, category: 'home', customer_type: null, payment_type: null, metric: null }, 6, 'slot_update');
eq('stamp budget updated turn 6 slot_update', meta.budget, { turn_set: 6, source: 'slot_update' });
eq('stamp quota unchanged keeps turn 1', meta.quotaGB.turn_set, 1);
meta = CC.stampSlotMeta(meta, { budget: 800, quotaGB: 480, category: 'home', customer_type: null, payment_type: null, metric: null }, { budget: null, quotaGB: null, category: 'gold', customer_type: null, payment_type: null, metric: null }, 7, 'explicit');
check('stamp cleared slots drop provenance', !meta.budget && !meta.quotaGB && meta.category.turn_set === 7);

/* --- adversarial-round additions (P/Q defects) --- */
u = CC.extractSlotUpdates('طب لو ميزانيتي زادت 200 جنيه؟', {});
check('slot budget delta +200 (not absolute 200)', u.budget && u.budget.value.delta === 200 && u.budget.value.max == null);
u = CC.extractSlotUpdates('قلت ل300', {});
eq('slot budget absolute قلت ل300', u.budget && u.budget.value.max, 300);
u = CC.extractSlotUpdates('ميزانيتي زادت شوية', {});
check('slot budget needsAmount (no digits → clarify)', u.budget && u.budget.value.needsAmount === true);
u = CC.extractSlotUpdates('في حدود 400 ل500 جنيه', { budget: { min: 400, max: 500, soft: true } });
check('slot budget range min400 max500 (via qo)', u.budget && u.budget.value.min === 400 && u.budget.value.max === 500);
u = CC.extractSlotUpdates('زود 100 جيجا', {});
check('slot capacity delta +100', u.capacity && u.capacity.value.deltaGB === 100);
u = CC.extractSlotUpdates('المقدم بتاعها كام؟', {});
check('slot مقدم attr never flips payment', !u.payment);
u = CC.extractSlotUpdates('عايز نت للبيت مش للمحل', {});
eq('slot consumer negation beats business', u.customer && u.customer.value, 'consumer');
eq('classify priciest طب والأغلى', CC.classifyFollowUp('طب والأغلى؟').metric, 'priciest');
eq('classify value-of-set مين أحسن قيمة فيهم', CC.classifyFollowUp('مين أحسن قيمة فيهم؟').metric, 'perGB');
eq('classify Franco badil tab wel badil', CC.classifyFollowUp(NC.arabiziToArabic('tab wel badil?')).kind, 'alternatives');
const frameMeta = CC.frameSnapshot(Object.assign({}, stBiz, { budgetMin: 300, slotMeta: { budget: { turn_set: 2, source: 'explicit' } } }), null, 3);
check('frameSnapshot carries budgetMin+slotMeta', frameMeta.budgetMin === 300 && frameMeta.slotMeta.budget.turn_set === 2);
check('findTopicFrame home hint never resurrects business frame', CC.findTopicFrame(stack, 'home') === null);

/* --- byte parity + version --- */
const jsCopy = fs.readFileSync(path.join(__dirname, '../vercel-site/js/context-core.js'), 'utf8');
const apiCopy = fs.readFileSync(path.join(__dirname, '../vercel-site/api/_context-core.js'), 'utf8');
check('context-core js/api byte parity', jsCopy === apiCopy);
eq('context-core VERSION', CC.VERSION, '5.0-3');
check('chat exposes context core', typeof require('../vercel-site/js/chat.js')._contextCore === 'function');

console.log('\ncontext-core-test: ' + (failures.length ? failures.length + ' FAILURES' : 'ALL PASS'));
failures.forEach(f => console.log('  - ' + f));
process.exit(failures.length ? 1 : 0);
