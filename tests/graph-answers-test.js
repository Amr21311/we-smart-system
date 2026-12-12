/* WE Sales Hub — Phase 5.0-4 Knowledge Graph answers suite.
   Relationship answers (Egyptian + Franco) through the live-path
   harness pattern: ONE threaded conversation per scenario (ctx
   threaded exactly like the UI), never fresh {} per turn inside a
   sequence. Asserts: GF successor reference-only framing (موقوفة
   notice, no sell CTA, no first-bill), code lookup + unconfirmed
   disclosure, product→system, same-system products, device links,
   procedure/fee titles, open-conflict disclosure, fake-entity
   honest not-found, comparison-set non-capture (graph route must
   never steal compare turns), and typed-referent follow-ups
   («طب وسعره؟» / «والكود بتاعها؟» / «وبديله؟») resolving through
   context-core after a graph answer.
   Run: node tests/graph-answers-test.js */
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
let failures = [], total = 0;
function check(name, cond, extra) {
  total++;
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures.push(name);
}
function ask(ctx, q) { const r = Chat.answer(S, q, ctx || {}); return { r, t: strip(r.html), ctx: r.ctx || ctx || {} }; }

(async () => {
  await S.loadKnowledge();

  /* ---- successor: GF system, reference-only ---- */
  let a = ask({}, 'ايه بديل تيليفونت؟');
  check('successor telephonet → OneHome + موقوفة', /موقوف/.test(a.t) && a.t.includes('OneHome'), a.t.slice(0, 160));
  check('successor telephonet → exemplar 342.00', a.t.includes('342.00'), a.t.slice(0, 160));
  check('successor GF: no sell CTA, no first-bill', !a.t.includes('اسألني «سعر') && !a.t.includes('أول فاتورة') && !a.t.includes('إجمالي 12 شهر'), a.t.slice(0, 160));
  check('successor answer is deterministic-locked', a.r.deterministic === true);

  a = ask({}, 'ايه بديل Indigo Open؟');
  check('successor indigo-open → Gold', /موقوف/.test(a.t) && /Gold|جولد/.test(a.t), a.t.slice(0, 160));

  a = ask({}, 'ايه بديل باقة WE Life 325 القديمة؟');
  check('successor Life legacy → current Life tiers', /موقوف/.test(a.t) && /Life/.test(a.t), a.t.slice(0, 160));

  /* current product successor ask → existing alternatives (reco), not graph */
  a = ask({}, 'سعر WE Space SUPER 250GB');
  a = ask(a.ctx, 'طب والبديل؟');
  check('current alternatives still reco (SUPER 200)', a.t.includes('SUPER 200') || a.t.includes('376.20'), a.t.slice(0, 160));

  /* English-named GF systems: analyzer system resolution wins
     over Kix-token package hijack (benchmark BM-GRAPH-0008/9) */
  a = ask({}, 'ايه بديل Old Control Kix؟');
  check('successor Old Control Kix → New Tazbeet (no Kix hijack)', /موقوف/.test(a.t) && a.t.includes('New Tazbeet') && a.t.includes('66.34'), a.t.slice(0, 200));
  a = ask({}, 'ايه بديل Grandfather Control؟');
  check('successor Grandfather Control → New Tazbeet', /موقوف/.test(a.t) && a.t.includes('New Tazbeet'), a.t.slice(0, 200));

  /* ---- code lookup ---- */
  a = ask({}, 'الكود *707*29# ده بتاع ايه؟');
  check('codeLookup *707*29# → Super Kix activation', /Super Kix|سوبر كيكس/.test(a.t) && /(اشتراك|تفعيل)/.test(a.t), a.t.slice(0, 200));
  a = ask({}, '*707*29#');
  check('bare code *707*29# answers', /Super Kix|سوبر كيكس/.test(a.t), a.t.slice(0, 160));
  a = ask({}, 'الكود *600*4# ده بتاع ايه؟');
  check('unconfirmed code *600*4# → قيد التأكيد disclosure', a.t.includes('قيد التأكيد'), a.t.slice(0, 200));
  a = ask({}, 'الكود *000*00# ده بتاع ايه؟');
  check('unknown code → honest not-found', /(مش لاقي|مش مسجل|مش موجود)/.test(a.t) && !/Super Kix/.test(a.t), a.t.slice(0, 160));

  /* ---- product → system ---- */
  a = ask({}, 'باقة WE Gold Home 600 تبع نظام ايه؟');
  check('systemOf Gold Home 600 → we-gold + division + billing', /Gold/.test(a.t) && /(فاتورة|آجل)/.test(a.t), a.t.slice(0, 200));
  a = ask({}, 'سعر WE Space SUPER 250GB');
  a = ask(a.ctx, 'الباقة دي تبع نظام ايه؟');
  check('systemOf deictic → WE Space', a.t.includes('Space'), a.t.slice(0, 160));
  a = ask(a.ctx, 'طب وسعرها؟');
  check('price follow-up after graph answer → 450.30', a.t.includes('450.30'), a.t.slice(0, 160));
  a = ask(a.ctx, 'والكود بتاعها؟');
  check('code follow-up after graph answer resolves', /(كود|اشتراك|مفيش كود|مش مسجل)/.test(a.t) && !a.t.includes(ADMISSION), a.t.slice(0, 200));

  /* ---- same-system products ---- */
  a = ask({}, 'سعر WE Gold 600');
  a = ask(a.ctx, 'ايه الباقات اللي على نفس النظام؟');
  check('same-system Gold lists Gold tiers', /Gold/.test(a.t) && (a.t.includes('383') || a.t.includes('452.41')), a.t.slice(0, 200));
  a = ask({}, 'سعر تيليفونت');
  a = ask(a.ctx, 'ايه الباقات اللي على نفس النظام؟');
  check('same-system GF → reference-only + successor', /موقوف/.test(a.t) && a.t.includes('OneHome') && !a.t.includes('أول فاتورة'), a.t.slice(0, 200));
  a = ask(a.ctx, 'وبديله؟');
  check('successor follow-up «وبديله؟» after GF system → OneHome', a.t.includes('OneHome'), a.t.slice(0, 160));

  /* ---- device ---- */
  a = ask({}, 'جهاز Huawei CAT4 Router B320-923 بيتركب مع ايه؟');
  check('device B320 → WE Air + stored installment', /Air|اير/.test(a.t) && /(تقسيط|113\.33|83\.33)/.test(a.t), a.t.slice(0, 240));
  check('device B320 → open-conflict disclosure (installment conflict)', /(تعارض|قيد التأكيد)/.test(a.t), a.t.slice(0, 240));

  /* ---- procedures / fees linked ---- */
  a = ask({}, 'ايه الإجراءات المرتبطة بنظام WE أرضي منزلي؟');
  check('proceduresFor ardy-home lists titles', a.t.includes('التعاقد على خط أرضي جديد'), a.t.slice(0, 200));
  check('procedure list shows no invented steps block', !/الخطوات:/.test(a.t), a.t.slice(0, 200));
  a = ask({}, 'ايه الرسوم المرتبطة بنظام WE أرضي منزلي؟');
  check('feesFor ardy-home lists fees', a.t.includes('ضريبة دمغة'), a.t.slice(0, 200));

  /* ---- conflict disclosure on graph answer ---- */
  a = ask({}, 'باقة WE Mix Plus 400 تبع نظام ايه؟');
  check('Mix Plus 400 systemOf → open-conflict disclosure', /(تعارض|قيد التأكيد)/.test(a.t), a.t.slice(0, 240));

  /* ---- fake entity ---- */
  a = ask({}, 'ايه بديل باقة النمر 200؟');
  check('fake successor subject → honest not-found', a.t.includes('مش لاقي باقة بالاسم ده') || a.t.includes(ADMISSION), a.t.slice(0, 160));
  check('fake successor: no nearest-family substitution', !a.t.includes('OneHome') && !/Gold/.test(a.t), a.t.slice(0, 160));

  /* ---- Franco set ---- */
  a = ask({}, 'eh badil telephonet?');
  check('Franco eh badil telephonet → OneHome موقوفة', a.t.includes('OneHome') && /موقوف/.test(a.t), a.t.slice(0, 160));
  a = ask({}, 'el code *707*29# da beta3 eh?');
  check('Franco el code da beta3 eh → Super Kix', /Super Kix|سوبر كيكس/.test(a.t), a.t.slice(0, 160));
  a = ask({}, 'سعر WE Space SUPER 250GB');
  a = ask(a.ctx, 'el ba2a di tab3 nezam eh?');
  check('Franco el ba2a di tab3 nezam eh → Space', a.t.includes('Space'), a.t.slice(0, 160));
  a = ask(a.ctx, 'eh el ba2at elly 3ala nafs el nezam?');
  check('Franco same-system → Space tiers', a.t.includes('SUPER'), a.t.slice(0, 160));
  a = ask({}, 'el gehaz Huawei CAT4 Router B320-923 byerkeb ma3 eh?');
  check('Franco device → WE Air', /Air|اير/.test(a.t), a.t.slice(0, 160));

  /* ---- comparison-set regression: graph never captures compare ---- */
  a = ask({}, 'قارن WE Space SUPER 250GB وWE Space SUPER 500GB');
  check('compare turn untouched (both prices)', a.t.includes('450.30') && a.t.includes('752.40'), a.t.slice(0, 200));
  a = ask(a.ctx, 'قارنهم بالسرعة');
  check('compare re-rank untouched (honest tie)', /(تعادل|نفس السرعة|متساو)/.test(a.t), a.t.slice(0, 200));
  a = ask({}, 'قارن بين تيليفونت وOneHome SUPER 150GB');
  check('compare with GF side stays comparison', a.t.includes('342.00') || /مقارنة|الفرق/.test(a.t), a.t.slice(0, 200));

  /* ---- GF sell guard still owns sell asks ---- */
  a = ask({}, 'عايز اشترك في Indigo Open');
  check('GF sell ask → refusal + successor push', /موقوف/.test(a.t) && /Gold|جولد/.test(a.t), a.t.slice(0, 200));

  /* ---- sequential graph chain: successor → price → code → system ---- */
  a = ask({}, 'ايه بديل تيليفونت؟');
  check('SEQ successor', a.t.includes('OneHome'));
  a = ask(a.ctx, 'طب وسعره؟');
  check('SEQ price follow-up → exemplar price 342.00', a.t.includes('342.00'), a.t.slice(0, 160));
  a = ask(a.ctx, 'والباقة دي تبع نظام ايه؟');
  check('SEQ system follow-up → OneHome', a.t.includes('OneHome'), a.t.slice(0, 160));
  a = ask(a.ctx, 'ايه الباقات اللي على نفس النظام؟');
  check('SEQ same-system → OneHome tiers', a.t.includes('SUPER') || a.t.includes('OneHome'), a.t.slice(0, 160));

  /* ---- gate regressions (qa-sweep): ranking + procedure asks
     keep their own routes, graph never captures them ---- */
  a = ask({}, 'سعر WE Space SUPER 250');
  a = ask(a.ctx, 'قارنها مع سوبر 400');
  a = ask(a.ctx, 'والأرخص في نفس النظام؟');
  check('cheapest-of-set «والأرخص في نفس النظام؟» → ranking verdict, not graph list', a.t.includes('أرخص') && !a.t.includes('باقات نظام'), a.t.slice(0, 200));
  a = ask({}, 'أوراق وخطوات الاتصال الدولي المباشر والكود السري PIN');
  check('named-procedure ask → procedure path (title shown)', a.t.includes('الاتصال الدولي المباشر'), a.t.slice(0, 200));

  /* ---- server graph guard ---- */
  const guard = require('../vercel-site/api/_guard.js');
  check('guard: real successor claim passes', guard.verifyGraphClaims('نظام Telephonet موقوف، والبديل الحالي هو WE OneHome.', '') === true);
  check('guard: invented successor claim rejected', guard.verifyGraphClaims('نظام Telephonet موقوف، والبديل الحالي هو WE Space — الإنترنت المنزلي.', '') === false);
  check('guard: real code operation passes', guard.verifyGraphClaims('كود الاشتراك في Super Kix 29 هو *707*29#.', '') === true);
  check('guard: invented code rejected', guard.verifyGraphClaims('كود الاشتراك هو *111*22#.', '') === false);
  check('guard: wrong code operation rejected', guard.verifyGraphClaims('كود إلغاء Super Kix 29 هو *707*29#.', '') === false);

  console.log('\ngraph-answers: ' + (total - failures.length) + '/' + total + ' PASS');
  process.exit(failures.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
