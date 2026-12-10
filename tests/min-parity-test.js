/* Min-parity battery (2026-12-10 runtime-integrity defect): the site
   loads js/min/chat.js, NOT js/chat.js. The round-1 publish shipped a
   fixed js/chat.js beside a stale js/min/chat.js and every live answer
   stayed defective while engine tests stayed green. This suite runs
   the acceptance battery against the MINIFIED engine the browser
   actually executes, so a stale min can never pass the gate again.
   Run: node tests/min-parity-test.js */
'use strict';
const fs = require('fs'); const path = require('path'); const ROOT = path.join(__dirname, '..');
const storeMap = {};
global.localStorage = { getItem: k => (k in storeMap ? storeMap[k] : null), setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/min/chat.js'));

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + extra : ''); }
}
const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const GF = ['Indigo', 'انديجو', 'تيليفونت', 'أهلاوي', 'Grandfather'];
const noGF = t => !GF.some(n => t.includes(n));

(async () => {
  await S.loadKnowledge();
  const ask = (q, ctx) => Chat.answer(S, q, ctx || {});
  let r, t;

  r = ask('اغلى نظام فاتوره'); t = strip(r.html);
  check('MIN Q1 اغلى نظام فاتوره → Gold 2300 2,847/1,697, no GF', t.includes('2,847') && t.includes('1,697') && noGF(t), t.slice(0, 200));
  r = ask('اغلى نظام فاتوره', { lastSystem: 'indigo-open', lastPackages: ['indigo-open-5'] }); t = strip(r.html);
  check('MIN Q1-old Indigo context does not leak', t.includes('2,847') && noGF(t), t.slice(0, 200));
  r = ask('ارخص نظام كارت'); t = strip(r.html);
  check('MIN Q2 ارخص نظام كارت → Nitro 15', t.includes('Nitro 15') && noGF(t), t.slice(0, 160));
  r = ask('اغلى انترنت منزلى'); t = strip(r.html);
  check('MIN Q3 اغلى انترنت منزلى → ELITE 3,990', t.includes('ELITE') && t.includes('3,990'), t.slice(0, 160));
  r = ask('عاوز ابيع باقة تيليفونت لعميل'); t = strip(r.html);
  check('MIN Q4 تيليفونت → GF refusal + OneHome', t.includes('موقوفة') && t.includes('OneHome'), t.slice(0, 200));
  r = ask('قارن بين Space SUPER 250 و OneHome SUPER 2400'); t = strip(r.html);
  check('MIN Q5 comparison monthly equivalents, no 4,611.70', t.includes('421.83') && !t.includes('4,611.70'), t.slice(0, 220));
  r = ask('سعر باقة WE Ultra Mega 9999 كام'); t = strip(r.html);
  check('MIN Q6 fake name → honest not-found lead, no أقرب باقة substitution', t.includes('مفيش باقة بالاسم') && !t.includes('أقرب باقة لطلبك'), t.slice(0, 200));
  r = ask('كود الغاء Nitro X ايه'); t = strip(r.html);
  check('MIN Q7 Nitro X codes + conflict warning', t.includes('*990*21#') && t.includes('*990*51#'), t.slice(0, 200));
  r = ask('ازاى افتح محفظة WE Pay وايه الرسوم'); t = strip(r.html);
  check('MIN Q8 WE Pay honest admission', t.includes('مش مسجلة') || t.includes('مش موجودة'), t.slice(0, 160));
  r = ask('سعر WE Gold 600 كام قبل وبعد خصم الموظفين'); t = strip(r.html);
  check('MIN Q9 Gold 600 staff headline 452.41, never 375.93/376.20', t.includes('452.41') && !t.includes('375.93') && !t.includes('376.20'), t.slice(0, 240));
  r = ask('عاوز باقة انترنت منزلى فى حدود 500 جنيه واحنا 4 افراد بنتفرج فيديو كتير'); t = strip(r.html);
  check('MIN Q10 budget honesty leads', t.includes('مفيش باقة في الميزانية دي'), t.slice(0, 200));
  r = ask('عاوز اشترى باقة انترنت منزلى بدون خط ارضى'); t = strip(r.html);
  check('MIN Q11 no-landline → WE Air range', t.includes('WE Air'), t.slice(0, 160));

  /* deterministic lock present on data answers */
  r = ask('اغلى نظام فاتوره');
  check('MIN deterministic lock on superlative', r.deterministic === true && r.selection && r.selection.productIds.includes('gold-standalone-2300'), JSON.stringify(r.selection && r.selection.productIds));
  r = ask('سعر WE Gold 600 كام قبل وبعد خصم الموظفين');
  check('MIN deterministic lock on price answer', r.deterministic === true && !!(r.selection && r.selection.numbers && r.selection.numbers['452.41']), '');

  /* two-turn follow-ups + topic switch + negation + correction */
  const r1 = ask('اغلى نظام فاتوره');
  const r2 = Chat.answer(S, 'طب وارخص واحد؟', r1.ctx); t = strip(r2.html);
  check('MIN follow-up cheapest inherits scope → 383', t.includes('383') && noGF(t), t.slice(0, 160));
  const r3 = Chat.answer(S, 'طب ونت البيت؟', r1.ctx); t = strip(r3.html);
  check('MIN topic switch → ELITE 3,990', t.includes('ELITE') && t.includes('3,990'), t.slice(0, 160));
  const r4 = Chat.answer(S, 'مش عايز فاتورة، عايز كارت', r1.ctx); t = strip(r4.html);
  check('MIN negation → card scope, no bill winner', !t.includes('2,847'), t.slice(0, 200));
  const r5 = Chat.answer(S, 'لا قصدي نت بيت مش موبايل', r1.ctx); t = strip(r5.html);
  check('MIN correction → home internet', t.includes('ELITE') || t.includes('إنترنت منزلي'), t.slice(0, 200));

  console.log('min-parity: ' + pass + ' pass, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})();
