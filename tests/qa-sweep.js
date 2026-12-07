/* QA sweep — human-style scenario battery with data-oracle checks. Run: node tests/qa-sweep.js */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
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

let pass = 0, fail = 0; const failures = [];
function strip(h) { return String(h || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' '); }
function check(name, cond, extra) {
  if (cond) pass++; else { fail++; failures.push(name + (extra ? ' :: ' + String(extra).slice(0, 220) : '')); }
}
function ask(q, ctx) { return Chat.answer(S, q, ctx || {}); }
function moneyStr(v) { return S.fmtMoney(v); }

(async () => {
  await S.loadKnowledge();
  const systems = S.getSystems(false);

  /* ---------- A. every system: list intent returns that system, prices ascending, count right ---------- */
  systems.forEach(sys => {
    const r = ask('قولي كل باقات ' + sys.name_ar + ' وأسعارها');
    const txt = strip(r.html);
    const pkgs = S.visiblePackages(sys).filter(p => S.priceOf(p) != null);
    if (!pkgs.length) return;
    check('A list ' + sys.id, r.ctx && r.ctx.lastSystem === sys.id, txt.slice(0, 120));
    /* zero-error sweep: lists are complete (excl-only/unpriced shown honestly), header count = visible rows */
    check('A list-count ' + sys.id, txt.includes(S.visiblePackages(sys).length + ' باقة'), txt.slice(0, 120));
    // cheapest package name appears
    const cheap = pkgs.slice().sort((a, b) => S.priceOf(a) - S.priceOf(b))[0];
    check('A list-cheapest ' + sys.id, txt.includes(cheap.name), txt.slice(0, 160));
    check('A list-price ' + sys.id, txt.includes(moneyStr(S.priceOf(cheap))), txt.slice(0, 160));
  });

  /* ---------- B. price questions: sampled packages across all systems (oracle: exact price + first payment) ---------- */
  let sampled = 0;
  systems.forEach(sys => {
    const pkgs = S.visiblePackages(sys).filter(p => S.priceOf(p) != null);
    pkgs.forEach((p, i) => {
      if (i % 7 !== 0 && i !== pkgs.length - 1) return;
      sampled++;
      const r = ask('سعر ' + p.name);
      const txt = strip(r.html);
      check('B price ' + p.id, txt.includes(moneyStr(S.priceOf(p))), txt.slice(0, 160));
      check('B firstpay ' + p.id, txt.includes(moneyStr(S.firstPayment(p))), txt.slice(0, 160));
      check('B ctx ' + p.id, r.ctx && r.ctx.lastPackages && r.ctx.lastPackages.indexOf(p.id) !== -1, JSON.stringify(r.ctx));
      if (p.conflict_note && !p.price_confirmed) check('B conflict ' + p.id, r.html.includes('chat-warn') || r.html.includes('chat-ok'), txt.slice(0, 160));
      if (p.price_confirmed) check('B confirmed-note ' + p.id, r.html.includes('chat-ok'), txt.slice(0, 160));
    });
  });

  /* ---------- C. dialect + phrasing variants for price ---------- */
  const variants = [
    ['باقة WE Gold 600 بكام', '751.86'], ['عاوز اعرف سعر جولد 600', '751.86'], ['ايه سعر WE Life 800', '912'],
    ['سعر سوبر 250 كام', null], ['بكام باقة سبيس 200', null], ['سعر نيترو 150', '214.29'],
    ['سعر باقة ٣٠٠ جولد', '383'], ['gold 890 price', '1,108.90'], ['سعر وان هوم 400 جيجا', '706.80']
  ];
  variants.forEach(([q, expect]) => {
    const r = ask(q); const txt = strip(r.html);
    check('C variant: ' + q, expect ? txt.includes(expect) : /ج\/شهر|شامل الضريبة/.test(txt), txt.slice(0, 160));
  });

  /* ---------- D. cheapest / biggest / fastest per division & system ---------- */
  const all = []; systems.forEach(s => S.visiblePackages(s).forEach(p => { if (S.priceOf(p) != null) all.push({ p, sys: s }); }));
  function oracleCheapest(filter) {
    const pool = all.filter(x => filter(x) && !/(extra|addons|features)/.test(x.sys.id) && !/add-?on/i.test(x.p.name) && x.p.category !== 'device' && x.p.category !== 'addon' && !/(routers|devices)/.test(x.sys.id));
    return pool.sort((a, b) => S.priceOf(a.p) - S.priceOf(b.p))[0];
  }
  let oc = oracleCheapest(x => x.sys.division === 'FBB' && (S.quotaGB(x.p) == null || S.quotaGB(x.p) >= 1));
  let r = ask('أرخص باقة إنترنت للبيت');
  check('D cheapest FBB', strip(r.html).includes(oc.p.name), strip(r.html).slice(0, 160) + ' oracle=' + oc.p.name);
  oc = oracleCheapest(x => x.sys.division === 'Mobile' && S.quotaGB(x.p) != null && S.quotaGB(x.p) >= 1);
  r = ask('أرخص باقة موبايل فيها نت');
  check('D cheapest Mobile', strip(r.html).includes(oc.p.name), strip(r.html).slice(0, 160) + ' oracle=' + oc.p.name);
  r = ask('أكبر سعة إنترنت بيت');
  check('D biggest home has quota', /جيجا/.test(strip(r.html)) && strip(r.html).includes('أكبر'), strip(r.html).slice(0, 160));
  r = ask('أسرع باقة إنترنت');
  check('D fastest', strip(r.html).includes('ميجا'), strip(r.html).slice(0, 160));
  r = ask('عايز باقة فيها 500 جيجا على الأقل للبيت');
  check('D quota500', strip(r.html).length > 40 && !strip(r.html).includes('مفيش باقة مطابقة'), strip(r.html).slice(0, 200));
  r = ask('معايا 200 جنيه عايز نت موبايل');
  check('D budget200 mobile', strip(r.html).includes('200') || /ج\/شهر/.test(strip(r.html)), strip(r.html).slice(0, 200));

  /* ---------- E. comparisons ---------- */
  r = ask('قارن بين WE Gold 600 و WE Gold 890');
  check('E compare gold', r.html.includes('مقارنة') && strip(r.html).includes('751.86') && strip(r.html).includes('1,108.90'), strip(r.html).slice(0, 200));
  r = ask('ايه الفرق بين سبيس 200 وسوبر 250');
  check('E compare space/super', strip(r.html).length > 60, strip(r.html).slice(0, 200));
  let c1 = ask('سعر WE Life 800');
  let c2 = Chat.answer(S, 'قارنها مع WE Life 1100', c1.ctx);
  check('E compare follow-up', c2.html.includes('مقارنة') || strip(c2.html).includes('Life'), strip(c2.html).slice(0, 200));

  /* ---------- F. codes ---------- */
  const codeQs = [['كود الاستعلام عن الرصيد', '*'], ['كود شحن الكارت', '*'], ['كود معرفة رقم الخط', '*'], ['أكواد نيترو', '999'], ['كود الاشتراك في باقات الإنترنت', '999']];
  codeQs.forEach(([q, expect]) => {
    const rr = ask(q);
    check('F code: ' + q, strip(rr.html).includes(expect) || /\*\d+/.test(strip(rr.html)), strip(rr.html).slice(0, 160));
  });

  /* ---------- G. procedures / docs / fees ---------- */
  const procQs = ['أوراق نقل ملكية خط', 'خطوات تحويل الرقم لشركة تانية', 'رسوم تركيب الخط الأرضي', 'أوراق التعاقد على إنترنت بيت', 'ازاي الغي الباقة', 'إجراءات استبدال الشريحة'];
  procQs.forEach(q => {
    const rr = ask(q);
    check('G proc: ' + q, strip(rr.html).length > 50 && !strip(rr.html).includes('مش لاقي إجابة أكيدة'), strip(rr.html).slice(0, 160));
  });

  /* ---------- H. Gold matrix: all combos + staff (oracle from data matrices) ---------- */
  const goldSys = S.getSystem('we-gold');
  const mx = goldSys.matrices.gold_home_regular_price_incl, mxS = goldSys.matrices.gold_home_staff50_price_incl;
  Object.keys(mx.rows_super_gb).forEach(sup => Object.keys(mx.rows_super_gb[sup]).forEach(tier => {
    const cell = mx.rows_super_gb[sup][tier]; if (cell == null) return;
    const rr = ask('جولد ' + tier + ' مع سوبر ' + sup + ' بكام');
    check('H matrix ' + tier + 'x' + sup, strip(rr.html).includes(moneyStr(cell)), strip(rr.html).slice(0, 140));
  }));
  Object.keys(mxS.rows_super_gb).slice(0, 2).forEach(sup => Object.keys(mxS.rows_super_gb[sup]).slice(0, 2).forEach(tier => {
    const cell = mxS.rows_super_gb[sup][tier]; if (cell == null) return;
    const rr = ask('سعر الموظفين جولد ' + tier + ' مع سوبر ' + sup);
    check('H staff-matrix ' + tier + 'x' + sup, strip(rr.html).includes(moneyStr(cell)), strip(rr.html).slice(0, 140));
  }));

  /* ---------- I. recommendation flows: all needs x users x budgets (oracle: honesty rules) ---------- */
  const needs = [['home', 'FBB'], ['mobile', 'Mobile'], ['bundle', null], ['landline', 'FV'], ['business', null]];
  needs.forEach(([need, div]) => {
    [1, 4, 6].forEach(users => {
      [200, 500, 1000, 3000].forEach(budget => {
        let ctx = {}; let fr = ask('رشحلي باقة', ctx); ctx = fr.ctx;
        fr = Chat.answer(S, '__need:' + need, ctx); ctx = fr.ctx;
        fr = Chat.answer(S, '__users:' + users, ctx); ctx = fr.ctx;
        fr = Chat.answer(S, '__budget:' + budget, ctx);
        const txt = strip(fr.html);
        const tag = 'I flow ' + need + '/' + users + '/' + budget;
        check(tag + ' recommends', txt.includes('ترشيحي') || txt.includes('مفيش باقة'), txt.slice(0, 160));
        if (fr.ctx && fr.ctx.lastPackages && fr.ctx.lastPackages.length) {
          const mp = S.getPackage(fr.ctx.lastPackages[0]); const msys = S.systemOfPackage(mp.id);
          const price = S.priceOf(mp); const needGB = parseFloat((txt.match(/=\s*([\d.]+)\s*جيجا\/شهر/) || [])[1]);
          const quota = S.quotaGB(mp, need === 'mobile' ? 'mobile' : undefined);
          if (div) check(tag + ' division', msys.division === div, msys.id + ' ' + mp.name);
          if (price > budget * 1.25) check(tag + ' budget-warning', /مش هتغطي|مفيش باقة جوه ميزانية|فوق الميزانية/.test(txt), txt.slice(0, 200));
          if (quota != null && needGB && quota < needGB) check(tag + ' no-false-covers', !txt.includes('بيغطي احتياجك الشهري التقديري.'), txt.slice(0, 240));
          check(tag + ' pitch-price', txt.includes(moneyStr(price)), txt.slice(0, 200));
        }
        check(tag + ' no-nan', !/NaN|undefined/.test(txt), txt.slice(0, 160));
      });
    });
  });

  /* ---------- J. follow-ups after price/list ---------- */
  let f1 = ask('سعر WE Gold 600');
  let f2 = Chat.answer(S, 'والأرخص؟', f1.ctx);
  check('J cheapest follow-up', strip(f2.html).includes('أرخص'), strip(f2.html).slice(0, 160));
  let f3 = Chat.answer(S, 'تفاصيلها', f1.ctx);
  check('J details follow-up', strip(f3.html).includes('751.86'), strip(f3.html).slice(0, 160));
  let f4 = ask('قولي كل باقات لايف وأسعارها');
  let f5 = Chat.answer(S, 'وسعرها كام', f4.ctx);
  check('J price-after-list keeps Life', strip(f5.html).includes('Life'), strip(f5.html).slice(0, 160));

  /* ---------- K. coach: every scenario reachable by a natural trigger ---------- */
  const coachPhrases = {
    'angry-customer': 'عندي عميل عصبي بيزعق في الفرع اعمل ايه', 'quota-runs-out': 'العميل بيقول الباقة بتخلص بسرعة',
    'price-objection': 'العميل شايف الباقة غالية', 'competitor': 'العميل بيقارن بفودافون وبيقول ارخص',
    'complaint-service': 'العميل بيشتكي النت بيقطع', 'needs-discovery': 'ازاي اكتشف احتياج العميل قبل ما ارشحله',
    'closing': 'العميل متردد وبيقول هفكر', 'follow-up': 'ازاي اعمل متابعة بعد البيع على واتساب العميل',
    'elderly-customer': 'عميل كبير في السن مش فاهم النت', 'family-decision': 'العميل بيقول هيسأل في البيت الاول',
    'upsell-ethical': 'ازاي ازود البيع بترقية اخلاقية', 'why-we': 'ليه WE احسن شركة اتصالات',
    'spin-questions': 'ايه هي اسئلة البيع SPIN', 'ramadan': 'ازاي ابيع في رمضان',
    'professional': 'ازاي اكون موظف محترف في التعامل', 'quota-theft': 'العميل بيقول انتو بتسرقوا الجيجات',
    'no-unlimited': 'ليه مفيش انترنت غير محدود', 'speed-cuts': 'العميل بيقول السرعة اقل من المتعاقد عليها',
    'support-unreachable': 'العميل بيقول خدمة العملاء مش بترد', 'installation-delay': 'العميل بيقول الفني مجاش والتركيب اتاخر',
    'bill-jump': 'العميل بيقول الفاتورة زادت فجأة', 'landline-forced': 'العميل مش عايز خط ارضي وعايز نت بس',
    'router-commitment': 'العميل خايف يبقى مربوط بالراوتر سنة', 'app-broken': 'العميل بيقول التطبيق بيهنج ومش عارف اشحن',
    'coverage-5g': 'العميل بيقول مفيش شبكة 5G عندنا', 'router-red-light': 'العميل بيقول لمبة الراوتر حمرا',
    'cancel-difficulty': 'العميل عايز يلغي الخدمة ومش عارف', 'upper-egypt': 'العميل من اسوان بيقول الصعيد منسيين'
  };
  (coachData.scenarios || []).forEach(sc => {
    const trig = coachPhrases[sc.id] || sc.title;
    const rr = ask(trig);
    check('K coach ' + sc.id, rr.html.includes('قول كده'), strip(rr.html).slice(0, 140));
  });

  /* ---------- L. misc intents ---------- */
  r = ask('فاضلي كام في التارجت');
  check('L target', strip(r.html).includes('Mobile') && strip(r.html).includes('تارجت'), strip(r.html).slice(0, 160));
  r = ask('تقسيط 5000 على 12 شهر');
  check('L installment', strip(r.html).includes('416.67'), strip(r.html).slice(0, 160));
  r = ask('أهلا');
  check('L greeting', strip(r.html).includes('المساعد الذكي'), strip(r.html).slice(0, 120));
  r = ask('باقة الكوكب المريخي');
  check('L nonsense graceful', strip(r.html).length > 30 && !/NaN|undefined/.test(strip(r.html)), strip(r.html).slice(0, 160));
  r = ask('سعر الباقة');
  check('L ambiguous price asks/helps', strip(r.html).length > 30, strip(r.html).slice(0, 160));
  r = ask('ايه هي باقات الشركات');
  check('L business list', strip(r.html).length > 60, strip(r.html).slice(0, 200));
  r = ask('عاوز باقة للعيلة كلها موبايل');
  check('L family mobile', strip(r.html).length > 40, strip(r.html).slice(0, 200));
  r = ask('أحدث عروض فودافون');
  check('L web-intent flagged', r.webAppend === true || r.llm === true, JSON.stringify({ llm: r.llm, webAppend: r.webAppend }));

  /* ---------- M. explain-system for every system returns that system ---------- */
  systems.forEach(sys => {
    const rr = ask('كلمني عن نظام ' + sys.name_ar);
    check('M explain ' + sys.id, rr.ctx && rr.ctx.lastSystem === sys.id, strip(rr.html).slice(0, 140));
  });

  /* ---------- N. UI-sent texts & multi-turn conversations ---------- */
  r = ask('قارن WE Gold 600 مع بديل');
  check('N compare-with-alternative button', strip(r.html).length > 60, strip(r.html).slice(0, 200));
  ['we-space', 'nitro', 'we-life', 'we-onehome'].forEach(id => {
    const sys = S.getSystem(id);
    const rr = ask('أرخص باقة في ' + sys.name_ar);
    const cheap = S.visiblePackages(sys).filter(p => S.priceOf(p) != null && p.category !== 'addon' && p.category !== 'device').sort((a, b) => S.priceOf(a) - S.priceOf(b))[0];
    check('N cheapest-in ' + id, strip(rr.html).includes(cheap.name), strip(rr.html).slice(0, 160));
  });
  let m1 = ask('سعر WE Space SUPER 250');
  let m2 = Chat.answer(S, 'قارنها مع سوبر 400', m1.ctx);
  check('N multi-turn compare', m2.html.includes('مقارنة'), strip(m2.html).slice(0, 200));
  let m3 = Chat.answer(S, 'والأرخص في نفس النظام؟', m2.ctx);
  check('N multi-turn cheapest', strip(m3.html).includes('أرخص'), strip(m3.html).slice(0, 200));
  let m4 = Chat.answer(S, 'قولي كل الباقات', m3.ctx);
  check('N multi-turn list keeps system', m4.ctx && m4.ctx.lastSystem === 'we-space', strip(m4.html).slice(0, 160));
  r = ask('انا بتفرج يوتيوب كتير تنصحني بايه');
  check('N advice -> grounded recommendation (rule-final, no llm overwrite)', strip(r.html).includes('180 جيجا') && strip(r.html).includes('SUPER') && !r.llm && Chat.factsFor(S, 'انا بتفرج يوتيوب كتير تنصحني بايه').length > 100, strip(r.html).slice(0, 160));
  r = ask('ايه الفرق بين جولد هوم وجولد ستاندالون');
  check('N gold variants explained', strip(r.html).includes('Gold') && (strip(r.html).includes('383') || strip(r.html).includes('752') || r.llm), strip(r.html).slice(0, 200));
  r = ask('عندي عميل عايز نت للبيت وميزانيته 300');
  check('N natural budget sentence', strip(r.html).length > 50, strip(r.html).slice(0, 200));
  r = ask('ازاي اشترك في باقة نيترو');
  check('N nitro subscribe code', /999/.test(strip(r.html)), strip(r.html).slice(0, 200));
  r = ask('رسوم تفعيل WE Life');
  check('N life fees', strip(r.html).length > 50, strip(r.html).slice(0, 200));
  r = ask('نموذج نقل ملكية');
  check('N form request', strip(r.html).length > 40, strip(r.html).slice(0, 200));

  /* ---------- O. round 2: typos, ambiguity, edge cases, domain procedures ---------- */
  const oCases = [
    ['سعر جولد ٦٠٠؟', '751.86'], ['جولد 600 بكام؟؟', '751.86'], ['price of nitro 300', '428.58'],
    ['سعر سوبر ٢٥٠', null], ['باقة بـ150 جنيه نت موبايل', null], ['ميزانيتي ١٠٠٠ عايز نت بيت', null],
    ['سعر باقة مش موجودة XYZ', null], ['نقل ملكية خط متوفى ايه الاوراق', null], ['الشريحة ضاعت اعمل ايه', null],
    ['تفعيل eSIM ازاي', null], ['تحويل الرقم من فودافون لوي', null], ['الغاء الخط الارضي', null],
    ['نموذج نقل ملكية', null], ['رسوم تامين جولد', null], ['سعر الراوتر', null],
    ['ايه ارخص باقة فيها 100 جيجا', null], ['باقة نت بيت سرعة 100 ميجا', null],
    ['كود الغاء الباقة', null], ['محفظة WE ايه هي', null], ['باقات التجوال الدولي', null],
    ['مساعدة موظف المبيعات', null], ['ازاي اشترك في سوبر', null], ['عايز اشترك', null],
    ['سعر 300', null], ['باقة 250', null], ['قارن بين سبيس ولايف', null],
    ['ايه احسن باقة للالعاب', null], ['نت للبيت من غير خط ارضي', null], ['باقة لطالب جامعة', null],
    ['العميل عايز يلغي ويروح فودافون', null], ['سعر باقة الاطفال', null], ['ايه هي خدمة eSIM', null]
  ];
  oCases.forEach(([q, expect]) => {
    const rr = ask(q); const txt = strip(rr.html);
    check('O: ' + q, (expect ? txt.includes(expect) : txt.length > 40) && !/NaN|undefined|\[object/.test(txt), txt.slice(0, 180));
  });
  /* multi-turn chain */
  let t1 = ask('سعر WE Gold 890');
  check('O chain price', strip(t1.html).includes('1,108.90'), strip(t1.html).slice(0, 140));
  let t2 = Chat.answer(S, 'واول فاتورة كام؟', t1.ctx);
  check('O chain first-payment follow-up', strip(t2.html).includes('أول فاتورة') || strip(t2.html).includes('1,108.90'), strip(t2.html).slice(0, 160));
  let t3 = Chat.answer(S, 'قارنها مع جولد 600', t2.ctx);
  check('O chain compare follow-up', t3.html.includes('مقارنة'), strip(t3.html).slice(0, 160));
  let t4 = Chat.answer(S, 'قولي كل الباقات', t3.ctx);
  check('O chain list keeps Gold', t4.ctx && t4.ctx.lastSystem === 'we-gold', strip(t4.html).slice(0, 140));
  /* facts sanity for llm path */
  const facts = Chat.factsFor(S, 'سعر WE Gold 600');
  check('O facts contain exact price', facts.includes('751.86') || facts.includes('751'), facts.slice(0, 200));
  const facts2 = Chat.factsFor(S, 'باقات النت الموبايل');
  check('O facts list nitro prices', facts2.includes('Nitro') && facts2.includes('428.58'), facts2.slice(0, 200));

  /* ---------- P. round 3: every code/procedure/form in data + advisor grid + suggest round-trip ---------- */
  const allCodes = [];
  systems.forEach(s => (s.codes || []).forEach(c => allCodes.push({ c, s })));
  (S.state.K.general.codes || []).forEach(c => allCodes.push({ c, s: null }));
  allCodes.forEach(({ c }) => {
    if (!c.service || !c.code) { check('P code-data complete', false, JSON.stringify(c)); return; }
    const rr = ask('كود ' + c.service);
    check('P code ' + c.service.slice(0, 24), strip(rr.html).includes(c.code.replace(/\s/g, '') ) || strip(rr.html).includes(c.code), strip(rr.html).slice(0, 140));
  });
  const allProcs = [];
  systems.forEach(s => (s.procedures || []).forEach(pr => allProcs.push({ pr, s })));
  (S.state.K.general.procedures || []).forEach(pr => allProcs.push({ pr, s: null }));
  allProcs.forEach(({ pr }) => {
    const rr = ask('أوراق وخطوات ' + pr.title);
    check('P proc ' + pr.title.slice(0, 24), strip(rr.html).includes(pr.title.slice(0, 14)), strip(rr.html).slice(0, 140));
  });
  const Adv = global.WEAdvisor;
  ['home', 'mobile', 'bundle', 'landline', 'business'].forEach(need => {
    ['light', 'video', 'gaming', 'social'].forEach(profileId => {
      [150, 400, 800, 2000].forEach(budget => {
        const rec = Adv.recommend(S, { need, users: 3, profileId, budget, hasLandline: 'yes', tech: 'vdsl', billing: 'any', calls: 'mid', familyLines: 1, gaming: profileId === 'gaming', tv: false, intl: false });
        const tag = 'P adv ' + need + '/' + profileId + '/' + budget;
        /* budget honesty (Amr 2026-12-07): top exists only when an in-budget
           pick exists; the lead for pitch/division checks is top, else the
           labeled closest over-budget option */
        const lead = rec.top || (rec.overBudget && rec.overBudget[0]);
        check(tag + ' has lead', !!lead, '');
        check(tag + ' top within budget when present', !rec.top || rec.top.price <= budget, rec.top && String(rec.top.price));
        check(tag + ' headline iff not ok', (rec.budgetState === 'ok') === !rec.budgetHeadline, rec.budgetState);
        if (lead) {
          check(tag + ' price sane', lead.price > 0 && isFinite(lead.price), String(lead.price));
          const pitch = Adv.pitchFor(S, lead, { _neededGB: rec.neededGB, budget });
          if (lead.quota != null && rec.neededGB && lead.quota < rec.neededGB) check(tag + ' pitch honest', !pitch.includes('بيغطي احتياجك الشهري التقديري.'), pitch.slice(0, 160));
          if (lead.price > budget) check(tag + ' pitch budget-honest', pitch.includes('مفيش باقة في حدود ميزانيتك'), pitch.slice(0, 160));
          check(tag + ' pitch price', pitch.includes(moneyStr(lead.price)), pitch.slice(0, 160));
          if (need === 'home') check(tag + ' home division', lead.system.division === 'FBB', lead.system.id);
          if (need === 'mobile') check(tag + ' mobile division', lead.system.division === 'Mobile', lead.system.id);
        }
        if (rec.withinBest) check(tag + ' withinBest<=budget', rec.withinBest.price <= budget, String(rec.withinBest.price));
      });
    });
  });
  const sugg = Chat.suggest(S, 'جو', 7).concat(Chat.suggest(S, 'سعر ', 7)).concat(Chat.suggest(S, 'كود', 7));
  sugg.forEach(it => {
    const rr = ask(it.send);
    check('P suggest round-trip: ' + it.send.slice(0, 28), strip(rr.html).length > 30 && !/NaN|undefined/.test(strip(rr.html)), strip(rr.html).slice(0, 140));
  });

  /* ---------- Q. live-session regressions (2026-12-04 20:04) ---------- */
  let q1 = ask('سعر WE Gold 600');
  let q2 = Chat.answer(S, 'واول فاتورة كام؟', q1.ctx);
  check('Q first-payment follow-up', strip(q2.html).includes('751.86'), strip(q2.html).slice(0, 160));
  let q3 = Chat.answer(S, 'قارنها مع جولد 890', q2.ctx);
  check('Q compare 600 vs 890 (not 890 variants)', q3.html.includes('مقارنة') && strip(q3.html).includes('751.86') && strip(q3.html).includes('1,108.90'), strip(q3.html).slice(0, 220));
  let q7 = ask('أوراق نقل ملكية خط متوفى');
  check('Q deceased transfer docs', strip(q7.html).includes('شهادة الوفاة') && strip(q7.html).includes('55'), strip(q7.html).slice(0, 220));
  let q11 = ask('إيه أحدث عروض أورنج للنت الأرضي؟');
  check('Q orange web routing', q11.webAppend === true && q11.llm === true, JSON.stringify({ llm: q11.llm, webAppend: q11.webAppend }) + strip(q11.html).slice(0, 120));
  let q15 = ask('سعر باقة مش موجودة XYZ');
  check('Q not-found honest', strip(q15.html).includes('مش لاقي باقة بالاسم ده'), strip(q15.html).slice(0, 180));
  let q15b = ask('سعر راوتر CPE');
  check('Q once item not monthly', !strip(q15b.html).includes('إجمالي 12 شهر: 20,520'), strip(q15b.html).slice(0, 180));

  console.log('\nQA SWEEP: ' + pass + ' passed, ' + fail + ' failed (sampled ' + sampled + ' price cases)');
  failures.slice(0, 80).forEach(f => console.log('FAIL', f));
  if (failures.length > 80) console.log('... and ' + (failures.length - 80) + ' more');
  process.exit(fail ? 1 : 0);
})();
