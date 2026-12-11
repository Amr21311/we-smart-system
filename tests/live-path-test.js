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
  console.log('\nlive-path-test: ' + (failures.length ? failures.length + ' FAILURES' : 'ALL PASS'));
  failures.forEach(f => console.log('  - ' + f));
  process.exit(failures.length ? 1 : 0);
})();
