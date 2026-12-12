/* WE Sales Hub — 5.0-4 LIVE verification regression (2026-12-12,
   build wesmart-20261212034012: 10 PASS / 6 FAIL on Amr's phone).
   The exact 16-turn sequential conversation, ctx threaded through
   the real chat path (never fresh {} for follow-ups), KB = live
   client projection. Live failures locked here:
   T1 «ايه بديل التيليفونت؟» system dump, successor exemplar missing
      (graph-core lazy-load race on first graph ask in the browser;
      engine loads it synchronously, so the load contract is also
      asserted structurally below)
   T2 «طب وسعره؟» dump repeated, 342.00 only in footer
   T3/T4 referent stayed Telephonet instead of OneHome successor
   T6 stray code/exemplar carryover lines on «ايه بديل WE Gold؟»
   T9 «طب والرسوم؟» after «اجراءات WE Gold» → Enterprise fees
   T15 «tab wel ar5as?» in business-600 frame → 459.71 instead of
      WE Business Air 290 357.88 (cheapest comparable FBB corp)
   Run: node tests/graph-live504-test.js */
'use strict';
const fs = require('fs');
const storeMap = {};
global.localStorage = { getItem: k => storeMap[k] ?? null, setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
const dataTxt = JSON.parse(fs.readFileSync('vercel-site/api/_client-kb.json', 'utf8')).text;
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require('../vercel-site/js/store.js');
require('../vercel-site/js/search.js'); require('../vercel-site/js/advisor.js');
const Chat = require('../vercel-site/js/chat.js');
const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
let failures = [], total = 0;
function check(name, cond, answerText) {
  total++;
  console.log((cond ? 'PASS ' : 'FAIL ') + name);
  if (!cond) { failures.push(name); console.log('  ANSWER: ' + String(answerText || '').slice(0, 500)); }
}
function ask(ctx, q) { const r = Chat.answer(S, q, ctx || {}); return { r, t: strip(r.html), ctx: r.ctx || ctx || {} }; }
function count(hay, needle) { return hay.split(needle).length - 1; }

(async () => {
  await S.loadKnowledge();

  /* ---- exact live 16-turn sequence (T16 = UI robot, browser) ---- */
  let a = ask({}, 'ايه بديل التيليفونت؟');
  check('LIVE504 T1 successor exemplar present, no system dump', a.t.includes('OneHome') && a.t.includes('342.00') && a.t.includes('SUPER 30 150GB') && /موقوف/.test(a.t) && !/باقات تليفونت — \d+ باقة/.test(a.t) && a.t.length < 1500, a.t);
  a = ask(a.ctx, 'طب وسعره؟');
  check('LIVE504 T2 price follow-up direct 342.00 (no dump)', a.t.includes('342.00') && a.t.includes('SUPER 30 150GB') && a.t.length < 1500 && count(a.t, 'ج/شهر') <= 3 && !/باقات .* — \d+ باقة/.test(a.t), a.t);
  a = ask(a.ctx, 'الباقة دي تبع نظام ايه؟');
  check('LIVE504 T3 referent = OneHome successor system', a.t.includes('OneHome') && !/تبع نظام تليفونت|تبع نظام Telephonet/.test(a.t), a.t);
  a = ask(a.ctx, 'ايه الباقات اللي على نفس النظام؟');
  check('LIVE504 T4 same-system = OneHome tiers', /باقات نظام WE OneHome/.test(a.t) && !/باقات نظام تليفونت/.test(a.t), a.t);
  a = ask(a.ctx, 'الكود *414# بتاع ايه؟');
  check('LIVE504 T5 *414# all systems listed', a.t.includes('WE Gold') && a.t.includes('Super Kix') && a.t.includes('الشحن وخدمات الرصيد'), a.t);
  a = ask(a.ctx, 'ايه بديل WE Gold؟');
  check('LIVE504 T6 current-system honest, no stray code carryover', /نظام حالي/.test(a.t) && !a.t.includes('*414#') && !a.t.includes('الكود ده'), a.t);
  a = ask(a.ctx, 'علاقة WE Gold بـ WE Space؟');
  check('LIVE504 T7 relation honest no-direct', /مفيش علاقة مباشرة/.test(a.t), a.t);
  a = ask(a.ctx, 'اجراءات WE Gold');
  check('LIVE504 T8 Gold procedures + system referent set', /Gold/.test(a.t) && a.ctx.lastSystem === 'we-gold', a.t + ' lastSystem=' + a.ctx.lastSystem);
  a = ask(a.ctx, 'طب والرسوم؟');
  check('LIVE504 T9 bare fees resolve to Gold (never Enterprise)', /WE Gold/.test(a.t) && a.t.includes('المبلغ التأميني') && !/OneHome Enterprise/.test(a.t), a.t);
  a = ask(a.ctx, 'سعر WE Mix Plus 400');
  check('LIVE504 T10 Mix Plus 400 802.70 + conflict disclosure', a.t.includes('802.70') && /(تعارض|قيد التأكيد)/.test(a.t), a.t);
  a = ask(a.ctx, 'eh badil el telephonet?');
  check('LIVE504 T11 Franco successor OneHome 342.00', a.t.includes('OneHome') && a.t.includes('342.00') && /موقوف/.test(a.t), a.t);
  a = ask(a.ctx, 'عايز اشتري تيليفونت');
  check('LIVE504 T12 GF sell-guard refusal + successor push', /موقوف/.test(a.t) && a.t.includes('OneHome') && /مش متاح للبيع|مش هقدر/.test(a.t), a.t);
  a = ask(a.ctx, 'معايا 500 جنيه وعايز 480 جيجا نت بيت');
  check('LIVE504 T13 home 500/480 SUPER 250 450.30 52%', a.t.includes('SUPER 250GB') && a.t.includes('450.30') && a.t.includes('52%'), a.t);
  a = ask(a.ctx, 'عايز نت للمحل ميزانيتي 600 جنيه');
  check('LIVE504 T14 business 600 Enterprise 535.65 + documents note', a.t.includes('535.65') && /مستندات|سجل تجاري/.test(a.t), a.t);
  a = ask(a.ctx, 'tab wel ar5as?');
  check('LIVE504 T15 Franco cheapest business-600 → Business Air 290 357.88', a.t.includes('WE Business Air 290') && a.t.includes('357.88') && !a.t.includes('459.71'), a.t);

  /* ---- spots: successor asks with/without الـ, 3 GF systems ---- */
  const succSpots = [
    ['ايه بديل التيليفونت؟', 'OneHome'], ['ايه بديل تيليفونت؟', 'OneHome'],
    ['ايه خليفة التيليفونت؟', 'OneHome'], ['التيليفونت اللي حل محله ايه؟', 'OneHome'],
    ['ايه بديل الانديجو اوبن؟', 'Gold'], ['ايه بديل انديجو اوبن؟', 'Gold'],
    ['ايه خليفة الانديجو هوم؟', 'OneHome'], ['ايه بديل الكيكس القديم؟', 'Super Kix'],
    ['ايه بديل كيكس القديم؟', 'Super Kix']
  ];
  succSpots.forEach(([q, exp]) => {
    const s = ask({}, q);
    check('SPOT successor «' + q + '» → ' + exp, s.t.includes(exp) && /موقوف/.test(s.t) && s.t.length < 1500, s.t);
  });

  /* ---- spots: bare fee follow-up after procedure answers, 2 systems ---- */
  let b = ask({}, 'اجراءات WE Space');
  b = ask(b.ctx, 'طب والرسوم؟');
  check('SPOT fees after Space procedures → Space fees', /WE Space/.test(b.t) && !/OneHome Enterprise/.test(b.t), b.t);
  b = ask({}, 'رسوم WE Gold');
  b = ask(b.ctx, 'طب والإجراءات؟');
  check('SPOT procedures after Gold fees → Gold procedures', /Gold/.test(b.t) && !b.t.startsWith('المعلومة دي مش موجودة'), b.t);

  /* ---- spots: business cheapest Arabic + Franco at budget 600 ---- */
  let c = ask({}, 'عايز نت للمحل ميزانيتي 600 جنيه');
  c = ask(c.ctx, 'الأرخص من دول؟');
  check('SPOT Arabic cheapest business-600 → Business Air 290 357.88', c.t.includes('WE Business Air 290') && c.t.includes('357.88'), c.t);
  c = ask({}, 'عايز نت للمحل ميزانيتي 600 جنيه');
  c = ask(c.ctx, 'طب والبديل؟');
  check('SPOT alternatives business-600 stays business (no home SUPER)', /Enterprise|Business|شركات/.test(c.t) && !c.t.includes('SUPER 200GB'), c.t);
  c = ask({}, 'معايا 500 جنيه وعايز 480 جيجا نت بيت');
  c = ask(c.ctx, 'tab wel ar5as?');
  check('SPOT Franco cheapest HOME frame regression (SUPER, no Enterprise)', /SUPER (250|200)GB/.test(c.t) && !/Enterprise/.test(c.t), c.t);

  /* ---- load contract: first graph ask must never race the lazy
     graph-core/code-db load (live T1 root cause). Engine require()
     is synchronous, so assert the browser contract structurally:
     chat.js starts the load at init and exposes graphReady();
     the UI send path awaits it before answering. ---- */
  const chatSrc = fs.readFileSync('vercel-site/js/chat.js', 'utf8');
  const appSrc = fs.readFileSync('app-v2-source.js', 'utf8');
  check('CONTRACT chat.js exposes graphReady + init preload', /graphReady/.test(chatSrc) && /lazyReady|graphCoreChat\(\);\s*if \(WS\.preloadCodeDb\)/.test(chatSrc), 'graphReady/preload missing in chat.js');
  check('CONTRACT UI sendChat awaits graphReady before answer', /graphReady/.test(appSrc), 'graphReady missing in app-v2-source.js');
  check('CONTRACT graphReady resolves in engine', typeof Chat.graphReady === 'function', typeof Chat.graphReady);
  if (typeof Chat.graphReady === 'function') {
    const okReady = await Promise.race([Chat.graphReady().then(() => true), new Promise(res => setTimeout(() => res(false), 2000))]);
    check('CONTRACT graphReady() resolves', okReady === true, String(okReady));
  }

  console.log('\ngraph-live504-test: ' + total + ' checks, ' + (failures.length ? failures.length + ' FAILURES' : 'ALL PASS'));
  failures.forEach(f => console.log('  - ' + f));
  process.exit(failures.length ? 1 : 0);
})();
