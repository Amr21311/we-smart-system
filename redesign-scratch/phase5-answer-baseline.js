/* Phase 5 answer baseline — captures WEChat.answer output byte-for-byte.
   Dialect battery: exactly as tests/dialect-eval.js (Chat.answer(S, item.q, item.ctx || {})).
   Fixed 30-question sample: fresh ctx {} per question.
   Usage: node redesign-scratch/phase5-answer-baseline.js <out.json>
   Run BEFORE edits -> phase5-answers-before.json, AFTER -> phase5-answers-after.json,
   then diff: any byte difference in html/ctx/chips = defect (logic is untouched). */
'use strict';
const fs = require('fs'); const path = require('path'); const ROOT = path.join(__dirname, '..');
const storeMap = {};
global.localStorage = { getItem: k => (k in storeMap ? storeMap[k] : null), setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
const coachData = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/sales-coach.json'), 'utf8'));
S.coach = () => coachData;
const QS = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/dialect-questions.json'), 'utf8'));

/* Fixed 30-question sample (Phase 5): price/compare/budget/fee/code/procedure/
   grandfather/unknown-package/scenario/household. Fresh ctx per question. */
const SAMPLE30 = [
  { id: 's01', cat: 'price', q: 'سعر WE Gold 600' },
  { id: 's02', cat: 'price', q: 'سعر WE Space SUPER 250' },
  { id: 's03', cat: 'price', q: 'سعر باقة سوبر كيكس 69' },
  { id: 's04', cat: 'price', q: 'سعر الموظفين جولد 890' },
  { id: 's05', cat: 'price', q: 'سعر WE Life 375' },
  { id: 's06', cat: 'compare', q: 'قارن بين WE Gold 600 و WE Gold 890' },
  { id: 's07', cat: 'compare', q: 'قارن بين سوبر 250 وميجا 250' },
  { id: 's08', cat: 'compare', q: 'الفرق بين النيترو 29 وسوبر كيكس 29' },
  { id: 's09', cat: 'compare', q: 'قارن بين WE Space SUPER 100 و WE Space SUPER 250' },
  { id: 's10', cat: 'budget', q: 'معايا 300 جنيه عايز نت للبيت' },
  { id: 's11', cat: 'budget', q: 'ميزانيتي 500 جنيه وعايز نت يكفي 480 جيجا' },
  { id: 's12', cat: 'budget', q: 'عايز باقة فيها 250 جيجا على الأقل' },
  { id: 's13', cat: 'fee', q: 'رسوم نقل الخط داخل العقار كام؟' },
  { id: 's14', cat: 'fee', q: 'رسوم تغيير الرقم الأرضي كام؟' },
  { id: 's15', cat: 'fee', q: 'رسوم نقل ملكية الخط كام؟' },
  { id: 's16', cat: 'code', q: 'كود الاستعلام عن الرصيد' },
  { id: 's17', cat: 'code', q: 'كود تحويل الرصيد ايه' },
  { id: 's18', cat: 'code', q: 'ازاي الغي تحويل المكالمات' },
  { id: 's19', cat: 'procedure', q: 'أوراق نقل ملكية خط' },
  { id: 's20', cat: 'procedure', q: 'الخط باسم والدي المتوفى عايز انقله ليا' },
  { id: 's21', cat: 'procedure', q: 'أوراق إنهاء الخط الأرضي' },
  { id: 's22', cat: 'grandfather', q: 'سعر باقة تليفونت' },
  { id: 's23', cat: 'grandfather', q: 'عايز اشترك في نظام Indigo' },
  { id: 's24', cat: 'grandfather', q: 'الباقات القديمة ايه هي' },
  { id: 's25', cat: 'unknown-package', q: 'سعر باقة زينو' },
  { id: 's26', cat: 'unknown-package', q: 'سعر باقة الكوكب المريخي' },
  { id: 's27', cat: 'scenario', q: 'عميل عصبي بيزعق أعمل إيه' },
  { id: 's28', cat: 'scenario', q: 'العميل بيقول إنتو بتسرقوا الجيجات' },
  { id: 's29', cat: 'household', q: 'إحنا 4 في البيت بنتفرج فيديوهات كتير وبنلعب أونلاين عايزين نت بيت' },
  { id: 's30', cat: 'household', q: 'بيت فيه 6 أفراد وميزانية 500 عايزين نت' }
];

function stable(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(stable);
  const o = {}; Object.keys(v).sort().forEach(k => { if (v[k] !== undefined) o[k] = stable(v[k]); });
  return o;
}
function capture(r) {
  return stable({
    html: (r && r.html) || '',
    ctx: (r && r.ctx) || {},
    chips: (r && r.chips) || null,
    weak: !!(r && r.weak), llm: !!(r && r.llm), webAppend: !!(r && r.webAppend)
  });
}

(async () => {
  await S.loadKnowledge();
  const out = { sample30: SAMPLE30, dialect: [], sample: [] };
  for (const item of QS) {
    const r = Chat.answer(S, item.q, item.ctx || {});
    out.dialect.push({ id: item.id, q: item.q, ctxIn: item.ctx || null, answer: capture(r) });
  }
  for (const item of SAMPLE30) {
    const r = Chat.answer(S, item.q, {});
    out.sample.push({ id: item.id, cat: item.cat, q: item.q, answer: capture(r) });
  }
  const dest = process.argv[2] || path.join(__dirname, 'phase5-answers-before.json');
  fs.writeFileSync(dest, JSON.stringify(out, null, 1), 'utf8');
  const fee = out.sample.find(x => x.id === 's13');
  console.log('wrote', dest, 'dialect=' + out.dialect.length, 'sample=' + out.sample.length);
  console.log('s13 fee leads with 115.65:', /115\.65/.test(fee.answer.html.replace(/<[^>]+>/g, ' ').slice(0, 80)));
  console.log('s25 zeno html head:', out.sample.find(x => x.id === 's25').answer.html.replace(/<[^>]+>/g, ' ').slice(0, 160));
})().catch(e => { console.error(e); process.exit(1); });
