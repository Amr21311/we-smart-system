/* Chat engine tests — run: node tests/chat-test.js */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

const storeMap = {};
global.localStorage = {
  getItem: k => (k in storeMap ? storeMap[k] : null),
  setItem: (k, v) => { storeMap[k] = String(v); },
  removeItem: k => { delete storeMap[k]; }
};
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = url => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });

const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + extra : ''); }
}
function strip(h) { return String(h || '').replace(/<[^>]+>/g, ' '); }

(async () => {
  await S.loadKnowledge();
  const ask = (q, ctx) => Chat.answer(S, q, ctx || {});

  let r = ask('سعر WE Gold 300');
  check('gold300 price 383', strip(r.html).includes('383'), strip(r.html).slice(0, 160));
  check('gold300 BSS confirmation (not warning)', r.html.includes('chat-ok') && !r.html.includes('chat-warn'), strip(r.html).slice(0, 200));

  r = ask('جولد 890 مع سوبر 400 بكام');
  check('gold matrix 890x400=1337', strip(r.html).includes('1,337'), strip(r.html).slice(0, 160));

  r = ask('سعر الموظفين جولد 600 مع سوبر 250');
  check('gold staff matrix 557.99', strip(r.html).includes('557.99'), strip(r.html).slice(0, 160));

  r = ask('أرخص باقة إنترنت للبيت');
  check('cheapest FBB has price', /ج\/شهر|ج شامل/.test(strip(r.html)) && strip(r.html).includes('الأرخص'), strip(r.html).slice(0, 160));

  r = ask('معايا 300 جنيه عايز نت للبيت');
  check('budget 300 answer', strip(r.html).includes('300'), strip(r.html).slice(0, 160));

  r = ask('عايز باقة فيها 250 جيجا على الأقل');
  check('quota 250 answer', strip(r.html).length > 30 && !strip(r.html).includes('مفيش باقة مطابقة'), strip(r.html).slice(0, 160));

  r = ask('قارن بين WE Gold 600 و WE Gold 890');
  check('compare gold 600 vs 890', r.html.includes('مقارنة') && strip(r.html).includes('751.86') && strip(r.html).includes('1,108.90'), strip(r.html).slice(0, 200));

  r = ask('كود الاستعلام عن الرصيد');
  check('code answer has USSD', /\*\d+/.test(strip(r.html)), strip(r.html).slice(0, 160));

  r = ask('أوراق نقل ملكية خط');
  check('procedure docs answer', strip(r.html).includes('الأوراق') || strip(r.html).includes('نقل'), strip(r.html).slice(0, 200));

  /* ownership transfer vs child package (2026-12-07 defect): «لابني» must not hijack
     a نقل ملكية procedure ask into باقة الطفل, and باسم must not hit address transfer */
  r = ask('عايز انقل ملكية الخط لابني اعمل ايه');
  check('ownership لابني → procedure not child pkg', strip(r.html).includes('نقل ملكية') && strip(r.html).includes('توكيل خاص') && strip(r.html).includes('الأوراق') && !strip(r.html).includes('باقة الطفل — التحكم الأبوي'), strip(r.html).slice(0, 220));
  r = ask('انقل ملكية الخط لمراتي');
  check('ownership لمراتي → procedure', strip(r.html).includes('نموذج نقل الملكية') && !strip(r.html).includes('باقة الطفل — التحكم الأبوي'), strip(r.html).slice(0, 220));
  r = ask('نقل الخط باسم ابني');
  check('ownership باسم → تنازل not address transfer', strip(r.html).includes('تنازل') && !strip(r.html).includes('نقل مسلسل'), strip(r.html).slice(0, 220));
  r = ask('عايز خط لابني الصغير');
  check('buying line for child → child pkg still', strip(r.html).includes('باقة الطفل'), strip(r.html).slice(0, 220));
  r = ask('باقة الطفل بكام');
  check('child pkg price ask → child pkg still', strip(r.html).includes('باقة الطفل'), strip(r.html).slice(0, 220));
  r = ask('الخط باسم والدي المتوفى عايز انقله ليا');
  check('deceased owner → 55-day procedure', strip(r.html).includes('55') && strip(r.html).includes('NTRA_Death_Suspension') && strip(r.html).includes('إعلام وراثة'), strip(r.html).slice(0, 220));

  r = ask('فاضلي كام في التارجت');
  check('target answer', strip(r.html).includes('تارجت') && strip(r.html).includes('Mobile'), strip(r.html).slice(0, 160));

  r = ask('قسط 6000 جنيه على 12 شهر');
  check('installment 500', strip(r.html).includes('500'), strip(r.html).slice(0, 160));

  r = ask('كلمني عن نظام WE Space');
  check('system info Space', strip(r.html).includes('WE Space') || strip(r.html).includes('سبيس'), strip(r.html).slice(0, 160));

  r = ask('سعر سوبر 200');
  check('super 200 price', /3\d\d\.\d\d|342/.test(strip(r.html)) || strip(r.html).includes('SUPER'), strip(r.html).slice(0, 200));

  r = ask('أول فاتورة WE Life 375');
  check('life 375 first payment + conflict', strip(r.html).includes('أول فاتورة') && r.html.includes('chat-warn') && strip(r.html).includes('220') && strip(r.html).includes('200'), strip(r.html).slice(0, 200));

  // recommendation flow
  let f = ask('رشحلي باقة');
  check('flow starts with chips', (f.chips || []).length >= 4, '');
  f = Chat.answer(S, '__need:home', f.ctx);
  check('flow asks users', strip(f.html).includes('كام واحد'), strip(f.html).slice(0, 120));
  f = Chat.answer(S, '__users:4', f.ctx);
  check('flow asks budget', strip(f.html).includes('ميزانيت'), strip(f.html).slice(0, 120));
  f = Chat.answer(S, '__budget:500', f.ctx);
  /* Amr 2026-12-07: 4 users × 120GB = 480GB need on a 500 budget is a shortfall —
     the answer must lead with «مفيش باقة في الميزانية دي», never a trophy pick */
  check('flow recommends (budget-honest shortfall)', strip(f.html).includes('مفيش باقة في الميزانية دي') && !f.html.includes('🏆') && strip(f.html).includes('أكبر سعة جوه ميزانيتك'), strip(f.html).slice(0, 300));

  // follow-up
  let c1 = ask('كلمني عن نظام WE Gold');
  let c2 = Chat.answer(S, 'والأرخص؟', c1.ctx);
  check('follow-up cheapest in Gold', strip(c2.html).includes('أرخص'), strip(c2.html).slice(0, 160));

  // autocomplete
  let s1 = Chat.suggest(S, 'جو', 7);
  check('suggest جو has Gold', s1.some(x => /Gold|جولد/.test(x.label)), JSON.stringify(s1.map(x => x.label)));
  let s2 = Chat.suggest(S, 'سع', 7);
  check('suggest سع has سعر', s2.some(x => x.label.includes('سعر')), JSON.stringify(s2.map(x => x.label)));
  let s3 = Chat.suggest(S, 'كود ال', 7);
  check('suggest كود has codes', s3.some(x => x.kind === 'كود'), JSON.stringify(s3.map(x => x.label)));

  // context-leak regression (Amr live find 2026-12-07): an explicit unknown package
  // name must win over active context — never the context system's list
  let lk1 = ask('رسوم نقل الخط داخل العقار كام؟');
  check('ctx-leak setup: fee leads 115.65', strip(lk1.html).includes('115.65'), strip(lk1.html).slice(0, 160));
  let lk2 = Chat.answer(S, 'سعر باقة زينو', lk1.ctx);
  check('ctx-leak: fee→زينو honest not-found', strip(lk2.html).includes('مش لاقي باقة بالاسم ده') && !strip(lk2.html).includes('115.65'), strip(lk2.html).slice(0, 200));
  check('ctx-leak: unknown-name answer clears ctx', !lk2.ctx.lastSystem && !(lk2.ctx.lastPackages || []).length, JSON.stringify(lk2.ctx));
  let lk3 = Chat.answer(S, 'سعرها كام؟', lk2.ctx);
  check('ctx-leak: سعرها after زينو does not price old system', !strip(lk3.html).includes('115.65') && !strip(lk3.html).includes('751.86'), strip(lk3.html).slice(0, 200));
  let lk4 = ask('كلمني عن نظام WE Gold');
  let lk5 = Chat.answer(S, 'سعر باقة النسر', lk4.ctx);
  check('ctx-leak: gold→النسر honest not-found', strip(lk5.html).includes('مش لاقي باقة بالاسم ده') && !strip(lk5.html).includes('باقات WE Gold'), strip(lk5.html).slice(0, 200));
  let lk6 = Chat.answer(S, 'سعر باقة سوبر كيكس', lk1.ctx);
  check('ctx-leak: known name after fee ctx still prices', strip(lk6.html).includes('42.05'), strip(lk6.html).slice(0, 200));
  let lk7 = ask('سعر WE Gold 600');
  let lk8 = Chat.answer(S, 'قارنها مع جولد 890', lk7.ctx);
  check('ctx-leak: قارنها follow-up still compares', lk8.html.includes('مقارنة') && strip(lk8.html).includes('1,108.90'), strip(lk8.html).slice(0, 200));
  let lk9 = Chat.answer(S, 'سعرها كام؟', lk7.ctx);
  check('ctx-leak: سعرها follow-up still prices ctx pkg', strip(lk9.html).includes('751.86'), strip(lk9.html).slice(0, 200));
  let lk10 = Chat.answer(S, 'والأرخص؟', lk7.ctx);
  check('ctx-leak: الأرخص follow-up still uses ctx system', strip(lk10.html).includes('أرخص') && strip(lk10.html).includes('383'), strip(lk10.html).slice(0, 200));
  let lk11 = ask('كلمني عن نظام WE Space');
  let lk12 = Chat.answer(S, 'زينو 400', lk11.ctx);
  check('ctx-leak: unknown name+tier digit not a tier follow-up', strip(lk12.html).includes('مش لاقي باقة بالاسم ده') && !strip(lk12.html).includes('SUPER 400GB'), strip(lk12.html).slice(0, 200));
  let lk13 = Chat.answer(S, 'اول فاتورة باقة زينو', lk7.ctx);
  check('ctx-leak: اول فاتورة زينو not ctx first payment', strip(lk13.html).includes('مش لاقي باقة بالاسم ده') && !strip(lk13.html).includes('751.86'), strip(lk13.html).slice(0, 200));

  // did-you-mean
  let d1 = Chat.didYouMean(S, 'سعر جولد 30');
  check('dym returns something or null-safe', d1 === null || typeof d1 === 'string', String(d1));
  let r2 = ask('باقة الكوكب المريخي الخيالية');
  check('unknown falls back gracefully', strip(r2.html).includes('مش لاقي') || strip(r2.html).length > 40, strip(r2.html).slice(0, 160));


// --- sales coach tests ---
const coachData = JSON.parse(fs.readFileSync(__dirname + '/../data/sales-coach.json', 'utf8'));
S.coach = () => coachData;
let rc1 = WEChat.answer(S, 'عميل عصبي بيزعق أعمل إيه', {});
check('coach angry', rc1.html.includes('عميل عصبي') && rc1.html.includes('قول كده'), strip(rc1.html).slice(0,120));
let rc2 = WEChat.answer(S, 'العميل بيشتكي الباقة بتخلص بسرعة', {});
check('coach quota', rc2.html.includes('بتخلص بسرعة'), strip(rc2.html).slice(0,120));
let rc3 = WEChat.answer(S, 'مساعدة موظف المبيعات', {});
check('coach menu', rc3.html.includes('مساعدة موظف المبيعات'), strip(rc3.html).slice(0,120));
let rc4 = WEChat.answer(S, 'ازاي نقنع العميل إن احنا أفضل شركة اتصالات في مصر', {});
check('coach competitor', rc4.html.includes('المنافس') || rc4.html.includes('مزايا'), strip(rc4.html).slice(0,120));

  // --- advisor regression: heavy data need must never land on a calls/social bundle ---
  const Adv = global.WEAdvisor;
  let adv1 = Adv.recommend(S, { need: 'home', customer: 'new', users: 6, profileId: 'video', hasLandline: 'yes', tech: 'vdsl', budget: 500, billing: 'any', calls: 'mid', familyLines: 1, gaming: false, tv: false, intl: false });
  check('advisor heavy home: FBB top', adv1.top && adv1.top.system.division === 'FBB', adv1.top && adv1.top.p.name);
  /* budget honesty (Amr 2026-12-07): budget 500 cannot cover a 720GB need —
     top is the largest in-budget quota with an explicit shortfall headline,
     and the cheapest covering option is offered labeled over-budget */
  check('advisor heavy home: budget-honest shortfall', adv1.top && adv1.top.price <= 500 && adv1.budgetState === 'shortfall' && (adv1.budgetHeadline || '').includes('مفيش باقة في الميزانية دي') && adv1.overBudget.some(o => o.coversNeed), adv1.top && (adv1.top.p.name + ' q=' + adv1.top.quota + ' need=' + adv1.neededGB + ' state=' + adv1.budgetState));
  let adv2 = Adv.recommend(S, { need: 'mobile', customer: 'new', users: 6, profileId: 'video', hasLandline: 'yes', tech: 'vdsl', budget: 500, billing: 'any', calls: 'mid', familyLines: 1, gaming: false, tv: false, intl: false });
  check('advisor heavy mobile: top has real data quota, budget-honest', adv2.top && adv2.top.quota != null && adv2.top.price <= 500 && (adv2.top.quota >= adv2.neededGB * 0.5 || (adv2.budgetState !== 'ok' && (adv2.budgetHeadline || '').includes('مفيش باقة في الميزانية دي'))), adv2.top && (adv2.top.p.name + ' q=' + adv2.top.quota + ' need=' + adv2.neededGB + ' state=' + adv2.budgetState));
  check('advisor heavy mobile: not Super Kix 29', adv2.top && adv2.top.p.id !== 'superkix-29', adv2.top && adv2.top.p.name);
  check('advisor mobile need capped per line', adv2.neededGB <= 360, 'need=' + adv2.neededGB);
  // chat flow end-to-end (Amr screenshot scenario): home, 6 users, budget 500
  let ctxF = {};
  let rf = ask('رشحلي باقة', ctxF); ctxF = rf.ctx;
  rf = ask('__need:home', ctxF); ctxF = rf.ctx;
  rf = ask('__users:6', ctxF); ctxF = rf.ctx;
  rf = ask('__budget:500', ctxF);
  check('chat flow heavy home: no Super Kix', !strip(rf.html).includes('Super Kix 29'), strip(rf.html).slice(0, 200));
  check('chat flow heavy home: recommends FBB', /Space|Life|OneHome|سوبر|لايف/.test(strip(rf.html)), strip(rf.html).slice(0, 200));

  // --- budget honesty regression (Amr screenshot: mobile 4 users, budget 500) ---
  let ctxB = {};
  let rb = ask('رشحلي باقة', ctxB); ctxB = rb.ctx;
  rb = ask('__need:mobile', ctxB); ctxB = rb.ctx;
  rb = ask('__users:4', ctxB); ctxB = rb.ctx;
  rb = ask('__budget:500', ctxB);
  let rbTxt = strip(rb.html);
  check('budget honesty: warns budget cannot cover need', rbTxt.includes('مفيش باقة في الميزانية دي') || rbTxt.includes('مش هتغطي') || rbTxt.includes('مفيش باقة جوه ميزانية'), rbTxt.slice(0, 300));
  check('budget honesty: Gold 2300 not headlined as main pick', !/ترشيحي:[^<]*Gold Standalone 2300/.test(rb.html) && !rb.html.includes('🏆'), rbTxt.slice(0, 300));
  check('budget honesty: math shows per-line cap', rbTxt.includes('60 جيجا للخط') || rbTxt.includes('= 240'), rbTxt.slice(0, 200));
  let advB = Adv.recommend(S, { need: 'mobile', users: 4, profileId: 'video', budget: 500 });
  check('budget honesty: withinBest exists within 500', advB.withinBest && advB.withinBest.price <= 500, advB.withinBest && advB.withinBest.p.name);
  let pitchB = Adv.pitchFor(S, advB.top, { _neededGB: advB.neededGB });
  check('pitch honesty: no false covers claim', advB.top.quota >= advB.neededGB || !pitchB.includes('بيغطي احتياجك الشهري التقديري.'), pitchB.slice(0, 200));

  // --- list/context rework (Amr screenshots 2026-12-04 19:39) ---
  let rl1 = ask('اشرحلي باقات النت الموبايل');
  check('explain mobile internet lists Nitro', strip(rl1.html).includes('Nitro') && strip(rl1.html).includes('ج/شهر'), strip(rl1.html).slice(0, 200));
  check('explain mobile internet is structured (no llm prose)', !rl1.llm, '');
  let rl2 = Chat.answer(S, 'قولي ايه هي كل باقة وسعرها كام', rl1.ctx);
  check('follow-up list keeps Nitro context', strip(rl2.html).includes('Nitro') && !strip(rl2.html).includes('1800GB'), strip(rl2.html).slice(0, 200));
  let rl3 = ask('قولي كل باقات جولد وأسعارها');
  check('list gold packages', strip(rl3.html).includes('Gold') && strip(rl3.html).includes('383'), strip(rl3.html).slice(0, 200));
  let rl4 = ask('باقات نت البيت ايه هي');
  check('list home internet = Space', strip(rl4.html).includes('Space'), strip(rl4.html).slice(0, 200));
  let rl5 = ask('سعر باقة سوبر 250');
  check('specific price still priceAnswer', strip(rl5.html).includes('أول فاتورة'), strip(rl5.html).slice(0, 200));
  let rl6 = Chat.answer(S, 'والأرخص؟', rl3.ctx);
  check('cheapest follow-up after list', strip(rl6.html).includes('أرخص'), strip(rl6.html).slice(0, 200));
  let rl7 = ask('كلمني عن نظام وان هوم');
  check('explain OneHome lists packages', strip(rl7.html).includes('OneHome') && strip(rl7.html).includes('ج/شهر'), strip(rl7.html).slice(0, 200));
  let rl8 = ask('ايه هي باقات النت الموبايل كلها باسعارها');
  check('dialect list mobile', strip(rl8.html).includes('Nitro'), strip(rl8.html).slice(0, 200));
  let rl9 = ask('عاوز اعرف اسعار باقات لايف');
  check('list Life prices', strip(rl9.html).includes('Life'), strip(rl9.html).slice(0, 200));

  // --- objections coach v3 ---
  let ro1 = WEChat.answer(S, 'العميل بيقول إنتو بتسرقوا الجيجات', {});
  check('objection quota-theft', ro1.html.includes('يوم بيوم'), strip(ro1.html).slice(0,120));
  let ro2 = WEChat.answer(S, 'العميل بيقول الفاتورة زادت فجأة', {});
  check('objection bill-jump', ro2.html.includes('بند بند'), strip(ro2.html).slice(0,120));
  let ro3 = WEChat.answer(S, 'ليه مفيش إنترنت غير محدود', {});
  check('objection no-unlimited', ro3.html.includes('256'), strip(ro3.html).slice(0,120));
  let ro4 = WEChat.answer(S, 'العميل بيقول التطبيق بيهنج ومش عارف يشحن', {});
  check('objection app-broken', ro4.html.includes('1.67') || ro4.html.includes('فوري'), strip(ro4.html).slice(0,120));
  let ro5 = WEChat.answer(S, 'العميل بيقول الباقة غالية اوي', {});
  check('objection dialect price-objection', ro5.html.includes('اعتراض السعر'), strip(ro5.html).slice(0,120));
  let ro6 = WEChat.answer(S, 'العميل متردد ولسه بيفكر شوية', {});
  check('objection dialect closing', ro6.html.includes('إغلاق البيع'), strip(ro6.html).slice(0,120));
  let ro7 = WEChat.answer(S, 'العميل بيقول النت بيطير ومبتكفيش', {});
  check('objection dialect quota-runs-out', ro7.html.includes('بتخلص بسرعة'), strip(ro7.html).slice(0,120));
  let ro8 = WEChat.answer(S, 'العميل بيشتكي السرعة واقعة والنت تقيل', {});
  check('objection dialect speed-cuts', ro8.html.includes('السرعة أقل'), strip(ro8.html).slice(0,120));
  check('WEChat.invalidateIndex exported', typeof WEChat.invalidateIndex === 'function', '');

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
