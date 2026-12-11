/* AI 5.0-1 Needs Engine tests (2026-12-11): NeedsProfile ten slots
   with {value, confidence, evidence_span, source}; the 8 brief
   acceptance examples; null-without-evidence proofs; Arabizi;
   clarify policy; scenario-capacity parity with chat.js math;
   RCA 05/06/10/13/16 needs slots; browser/server byte parity.
   Run: node tests/needs-core-test.js */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + extra : ''); }
}

const storeMap = {};
global.localStorage = { getItem: k => (k in storeMap ? storeMap[k] : null), setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = url => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });

const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const QC = require(path.join(ROOT, 'vercel-site/js/query-core.js'));
const NC = require(path.join(ROOT, 'vercel-site/js/needs-core.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
function strip(h) { return String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); }
function prof(q, ctx) {
  const analysis = NC.isArabizi(q) ? NC.arabiziToArabic(q) : q;
  const qo = QC.analyze(analysis, {});
  return NC.profile(q, qo, ctx || {});
}

(async () => {
  await S.loadKnowledge();
  const ask = (q, ctx) => Chat.answer(S, q, ctx || {});

  /* ---- parity: browser/server copies byte-identical ---- */
  const a = fs.readFileSync(path.join(ROOT, 'vercel-site/js/needs-core.js'), 'utf8');
  const b = fs.readFileSync(path.join(ROOT, 'vercel-site/api/_needs-core.js'), 'utf8');
  check('needs-core browser/server byte parity', a === b);
  check('needs-core version 5.0-1', NC.VERSION === '5.0-1');

  /* ---- the 8 brief acceptance examples (Architecture Review §12) ---- */
  let p = prof('عندي عميل عايز يدفع آخر الشهر');
  check('brief1 «يدفع آخر الشهر» → postpaid/bill', p.payment_type && p.payment_type.value === 'bill' && p.payment_type.confidence === 'high', JSON.stringify(p.payment_type));
  p = prof('عايز باقة فيها وحدات كتير');
  check('brief2 «وحدات كتير» → voice_units high (not a device)', p.required_capacity.voice_units && p.required_capacity.voice_units.value === 'high', JSON.stringify(p.required_capacity.voice_units));
  p = prof('عايز نت للمحل');
  check('brief3 «نت للمحل» → business', p.customer_type && p.customer_type.value === 'business', JSON.stringify(p.customer_type));
  p = prof('عايز نت من غير خط أرضي');
  check('brief4 «من غير خط أرضي» → air + no_landline constraint', p.service_category && p.service_category.value === 'air' && p.constraints.some(c => c.type === 'no_landline'), JSON.stringify(p.service_category));
  p = prof('عايز باقة تكفيني الشهر');
  check('brief5 «تكفيني الشهر» → monthly_sufficiency, gb null (no number guessed)', p.constraints.some(c => c.type === 'monthly_sufficiency') && p.required_capacity.gb === null, JSON.stringify(p.required_capacity.gb));
  p = prof('عايز أقل فاتورة للبيت');
  check('brief6 «أقل فاتورة» → cheapest requirement + postpaid inferred labelled', p.requirements.explicit.some(r => r.includes('أقل فاتورة')) && p.payment_type && p.payment_type.source === 'inferred' && p.assumptions.length > 0, JSON.stringify(p.payment_type));
  p = prof('عايز نت سريع للألعاب');
  check('brief7 «سريع للألعاب» → gaming purpose + speed 70 + capacity', p.usage_purpose && p.usage_purpose.value === 'gaming' && p.required_capacity.speed_mbps && p.required_capacity.speed_mbps.value === 70 && p.required_capacity.gb && p.required_capacity.gb.value === 190, JSON.stringify(p.required_capacity));
  p = prof('أجمع خدماتي في فاتورة واحدة');
  check('brief8 «فاتورة واحدة» → bundled constraint + category', p.constraints.some(c => c.type === 'bundled_services') && p.service_category && p.service_category.value === 'bundled', JSON.stringify(p.constraints));
  const rB = ask('أجمع خدماتي في فاتورة واحدة');
  check('brief8 answer: Gold + OneHome bundled entries, no mobile-only pick', strip(rB.html).includes('342') && strip(rB.html).includes('383') && strip(rB.html).includes('فاتورة واحدة'), strip(rB.html).slice(0, 180));

  /* ---- null-without-evidence proofs ---- */
  p = prof('سعر WE Gold 600');
  check('nulls: price ask invents no customer_type/budget/contract', p.customer_type === null && p.budget === null && p.contract_preference === null, JSON.stringify({ c: p.customer_type, b: p.budget }));
  p = prof('عايز باقة');
  check('nulls: bare «عايز باقة» → category null + clarify', p.service_category === null && p.completeness.clarify && p.completeness.clarify.slot === 'service_category');
  p = prof('كود الاستعلام عن الرصيد');
  check('nulls: code ask → no clarify, no invented needs', p.completeness.clarify === null && p.usage_level === null && p.required_capacity.gb === null);
  p = prof('سعر باقة سوبر 250');
  check('nulls: named price → no clarify', p.completeness.clarify === null);
  p = prof('عايز نت للبيت');
  check('clarify: home without usage → usage recorded missing (scenario engine asks)', p.completeness.clarify === null && p.completeness.missing_critical.includes('usage'));
  p = prof('أرخص باقة نت للبيت');
  check('clarify: cheapest stated → no usage clarify (metric answers)', p.completeness.clarify === null, JSON.stringify(p.completeness.clarify));

  /* ---- budget slots ---- */
  p = prof('معايا 500 جنيه عايز نت للبيت');
  check('budget hard 500', p.budget && p.budget.max === 500 && p.budget.soft === false, JSON.stringify(p.budget));
  p = prof('عايز باقة في حدود 300 جنيه للموبايل');
  check('budget soft 300', p.budget && p.budget.max === 300 && p.budget.soft === true, JSON.stringify(p.budget));
  p = prof('ميزانيتي من 200 ل 400 جنيه');
  check('budget range 200-400', p.budget && p.budget.min === 200 && p.budget.max === 400, JSON.stringify(p.budget));

  /* ---- capacity parity with chat scenario math (qa-sweep2 cases) ---- */
  const parity = [
    ['احنا اربع اشخاص بنذاكر ع النت ترشحلى ايه', 440],
    ['انا ومراتي بنتفرج على نتفليكس كتير', 360],
    ['بشتغل من البيت اجتماعات زووم كل يوم', 120],
    ['انا لوحدي طالب جامعة محتاج نت للمذاكرة على الموبايل', 110],
    ['احنا ٣ اشخاص بنلعب اونلاين وبنتفرج على افلام', 726]
  ];
  for (const [q, gb] of parity) {
    const pp = prof(q);
    check('capacity parity ' + gb + 'GB: ' + q.slice(0, 28), pp.required_capacity.gb && pp.required_capacity.gb.value === gb, JSON.stringify(pp.required_capacity.gb));
  }
  p = prof('احنا ٣ اشخاص بنلعب اونلاين وبنتفرج على افلام');
  check('capacity: speed 70 for gaming household', p.required_capacity.speed_mbps.value === 70);
  check('capacity: usage_level heavy at 726GB', p.usage_level && p.usage_level.value === 'heavy');
  check('capacity: assumption labelled (not a fact)', p.assumptions.some(x => x.includes('726')) && p.required_capacity.gb.source === 'inferred');
  p = prof('عايز باقة 250 جيجا للبيت');
  check('capacity: explicit 250GB high/explicit', p.required_capacity.gb && p.required_capacity.gb.value === 250 && p.required_capacity.gb.confidence === 'high' && p.required_capacity.gb.source === 'explicit', JSON.stringify(p.required_capacity.gb));

  /* ---- contract preference ---- */
  p = prof('عايز باقة موبايل من غير عقد ولا التزام');
  check('contract: no_contract + constraint', p.contract_preference && p.contract_preference.value === 'no_contract' && p.constraints.some(c => c.type === 'no_contract'));
  p = prof('عايز نت للبيت بعقد سنوي');
  check('contract: annual_ok', p.contract_preference && p.contract_preference.value === 'annual_ok');

  /* ---- constraints: keep number, kids, elderly ---- */
  p = prof('عايز احول لWE واحتفظ برقمي');
  check('constraint: keep_number', p.constraints.some(c => c.type === 'keep_number'));
  p = prof('عندي اطفال بيتفرجوا على يوتيوب كتير');
  check('constraint: kids + video capacity', p.constraints.some(c => c.type === 'kids') && p.required_capacity.gb && p.required_capacity.gb.value > 0);
  p = prof('والدتي بتستخدم النت مكالمات وسوشيال بس');
  check('constraint: elderly simplicity', p.constraints.some(c => c.type === 'simplicity'));

  /* ---- Arabizi ---- */
  check('arabizi detect', NC.isArabizi('3ayez net lel beit') === true && NC.isArabizi('عايز نت للبيت') === false && NC.isArabizi('salam') === false);
  check('arabizi map', NC.arabiziToArabic('3ayez net lel beit').includes('عايز') && NC.arabiziToArabic('3ayez net lel beit').includes('بيت'), NC.arabiziToArabic('3ayez net lel beit'));
  p = prof('3ayez net lel beit');
  check('arabizi profile: home category', p.service_category && p.service_category.value === 'home', JSON.stringify(p.service_category));
  const rA = ask('3ayez net lel beit');
  check('arabizi answer: no ELITE 3990 substitution, clarify/recommend home', !strip(rA.html).includes('3,990'), strip(rA.html).slice(0, 160));
  p = prof('3ayez baka bekamm lel mobile');
  check('arabizi profile: mobile', p.service_category && p.service_category.value === 'mobile', JSON.stringify(p.service_category));

  /* ---- evidence spans present on explicit slots ---- */
  p = prof('عايز نت للمحل بميزانية 800 جنيه');
  check('evidence: budget span present', p.budget && !!p.budget.evidence_span, JSON.stringify(p.budget));
  check('evidence: customer span present', p.customer_type && !!p.customer_type.evidence_span, JSON.stringify(p.customer_type));
  check('evidence: every filled slot has confidence+source', ['service_category', 'customer_type', 'payment_type'].every(k => !p[k] || (p[k].confidence && p[k].source)));

  /* ---- context inheritance labelled ---- */
  const p1 = prof('عايز نت للبيت بميزانية 400 جنيه');
  const p2 = prof('طب ولو ألعاب؟', { needs: p1 });
  check('context: budget inherited labelled context', p2.budget && p2.budget.max === 400 && p2.budget.source === 'context', JSON.stringify(p2.budget));
  check('context: gaming purpose from new turn', p2.usage_purpose && p2.usage_purpose.value === 'gaming');

  /* ---- RCA needs slots (05/06/10/13/16 themes) ---- */
  p = prof('عندي عميل عايز يدفع آخر الشهر ومحتاج وحدات كتير');
  check('RCA-05/13: postpaid + voice together', p.payment_type.value === 'bill' && p.required_capacity.voice_units.value === 'high');
  p = prof('عميل عايز باقة كارت فيها دقايق كتير ومش عايز فاتورة');
  check('RCA-12: negation → prepaid', p.payment_type && p.payment_type.value === 'card', JSON.stringify(p.payment_type));
  p = prof('عايز نت للموبايل من غير مكالمات');
  check('RCA: data-only mobile, no voice need', p.service_category.value === 'mobile' && p.required_capacity.voice_units === null);
  p = prof('محتاج نت سريع للشغل من البيت');
  check('RCA: wfh purpose + 120GB', p.usage_purpose.value === 'work_from_home' && p.required_capacity.gb.value === 120, JSON.stringify(p.required_capacity.gb));

  /* ---- answer-level integration ---- */
  const rT = ask('تكفيني الشهر');
  check('answer: «تكفيني الشهر» clarifies with monthly framing (no guessed number, no admission)', strip(rT.html).includes('تكفي الشهر') && strip(rT.html).includes('محتاج إيه') && !strip(rT.html).includes('المعلومة دي مش موجودة'), strip(rT.html).slice(0, 160));
  const rT2 = ask('عايز نت يكفيني الشهر');
  check('answer: «نت يكفيني الشهر» → monthly recommendation path (no admission)', !strip(rT2.html).includes('المعلومة دي مش موجودة') && strip(rT2.html).length > 40, strip(rT2.html).slice(0, 160));
  const rS = ask('احنا ٣ اشخاص بنلعب اونلاين وبنتفرج على افلام');
  check('answer: scenario still recommends (726GB)', strip(rS.html).includes('726') && strip(rS.html).includes('الترشيح'), strip(rS.html).slice(0, 160));
  const rC = ask('عايز باقة');
  check('answer: bare ask clarifies category with chips', strip(rC.html).includes('محتاج إيه') && Array.isArray(rC.chips) && rC.chips.length >= 3);
  const rN = ask('سعر WE Gold 600');
  check('answer: price ask unaffected (751.86)', strip(rN.html).includes('751.86'));
  check('answer: needsProfile attached for diagnostics', !!rN.needsProfile && rN.needsProfile.version === '5.0-1');
  const rQ14 = ask('سعر رحلة للقمر');
  check('answer: Q14 admission intact after needs wiring', strip(rQ14.html).includes('المعلومة دي مش موجودة عندي في المصادر المتاحة حاليًا، ومش هقدر أأكدها لك'));
  const rQ11 = ask('سعر اجدع');
  check('answer: Q11 five tiers intact', ['15.00', '19.00', '22.50', '30.00', '44.00'].every(x => strip(rQ11.html).includes(x)));

  /* multi-turn: clarify → answer flow keeps needs */
  const t1 = ask('عايز باقة');
  const t2 = ask('عايز باقة نت للبيت', t1.ctx);
  check('multi-turn: category answer after clarify progresses', strip(t2.html).length > 30 && !strip(t2.html).includes('محتاج إيه بالظبط'), strip(t2.html).slice(0, 140));

  console.log('\nneeds-core: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
