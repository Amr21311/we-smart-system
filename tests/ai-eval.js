/* AI evaluation suite — WE Sales Hub assistant (Phase 9). Run: node tests/ai-eval.js */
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
let pass = 0, fail = 0; const failures = [];
(async () => { await S.loadKnowledge();
function t(name, q, checks, ctx) {
  const r = Chat.answer(S, q, ctx || {});
  const html = (r && r.html) || '';
  const txt = html.replace(/<[^>]+>/g, ' ');
  let ok = true, why = '';
  for (const c of checks) {
    if (typeof c === 'string') { if (!txt.includes(c)) { ok = false; why = 'missing: ' + c; break; } }
    else if (c instanceof RegExp) { if (!c.test(txt)) { ok = false; why = 'no match: ' + c; break; } }
    else if (typeof c === 'function') { const v = c(txt, r); if (v !== true) { ok = false; why = v; break; } }
  }
  if (ok) pass++; else { fail++; failures.push(name + ' [' + q + '] ' + why + ' :: ' + txt.slice(0, 160)); }
  return r;
}
const noGF = txt => !/Indigo|Old Kix|تليفونت|أهلاوي/.test(txt) || 'grandfather leaked';
/* prices */
t('price-gold-home-600', 'سعر WE Gold 600', ['751.86', '452.41']);
t('price-gold-300-bss', 'سعر جولد 300', ['383']);
t('price-gold-standalone', 'سعر WE Gold Standalone 2300', ['2,847', '1,697']);
t('price-nitro-mb', 'سعر نيترو 29', ['1,375 ميجا', '41.43']);
t('price-space-250', 'سعر SUPER 250', ['450.30']);
t('price-life-375', 'سعر WE Life 375', ['428.00']);
t('price-onehome', 'سعر وان هوم 250', ['495.90']);
t('price-mix-conflict', 'سعر WE Mix 250', ['357.5', /357\.15|تعارض/]);
t('price-air-1270', 'سعر WE Air 1270', [/1,576\.76|1,814\.29/]);
t('price-unknown', 'سعر باقة XYZ 999', [/مش لاقي|مش موجودة/]);
t('price-tier-honesty', 'سعر WE Air 120', [/مفيش باقة.*برقم 120/]);
t('price-misspelled', 'سعر جولد ٦٠٠', ['751.86']);
t('price-dialect', 'بكام باقة جولد 600 يا صاحبي', ['751.86']);
/* lists */
t('list-nitro', 'قولي كل باقات النيترو وأسعارها', ['50,000 ميجا']);
t('list-mobile-routing', 'اشرحلي باقات الانترنت للموبايل', ['1,375 ميجا']);
t('list-home-routing', 'قولي باقات نت البيت', ['SUPER']);
t('list-gold', 'قولي كل باقات جولد وأسعارها', ['383']);
t('list-grandfather', 'ايه الباقات القديمة الموقوفة', ['Grandfather']);
/* compare */
t('compare-basic', 'قارن Nitro 29 مع Nitro 58', ['41.43', '82.86']);
t('compare-gold-matrix', 'WE Gold 890 مع Super 400 بكام', ['1,337']);
t('compare-red', 'ايه الفرق بين جولد وريد؟', [/الشركة التانية|منافس|فودافون/]);
t('notfound-rule-final', 'سعر باقة XYZ 999', [(txt, r) => r.llm ? 'llm flag on not-found' : true]);
t('compare-anaphoric', 'قارنها مع جولد 890', ['1,108.90'], { lastPackages: ['gold-home-600'], lastSystem: 'we-gold' });
/* recommend (brief examples) */
t('rec-youtube', 'أنا بفتح يوتيوب كتير اقترحلي باقة', ['180', '376.20']);
t('rec-month', 'عايز نت يكفيني الشهر', [/جيجا|الترشيح|استهلاك/]);
t('rec-cheapest', 'ايه ارخص باقة انترنت؟', [/171\.00|21\.43/, noGF]);
t('rec-save', 'العميل بيستهلك كتير وعايز يوفر', [/الترشيح|جيجا/]);
t('rec-landline', 'لو العميل عنده خط ارضي وعايز انترنت اعمله ايه؟', [/خط أرضي|الترشيح|جيجا/]);
t('rec-persuade', 'ازاي اقنع العميل يغير نظامه؟', [/WE|عميل/]);
t('rec-family4', 'أحنا اربع اشخاص بنذاكر على النت ترشحلي ايه', ['440', '787']);
t('rec-mother', 'والدتي بتستخدم سوشيال خفيف اجيب ايه', ['171', 'Ardy']);
t('rec-gaming', 'ابني بيلعب ألعاب وبيحمل كتير اجيب ايه', [/ميجا|الترشيح/]);
t('rec-budget', 'احنا 3 أشخاص بنتفرج على مسلسلات ميزانيتي 500', [/500|ميزانية|الترشيح/]);
t('rec-clarify', 'عايز باقة نت للبيت', ['استهلاك العميل']);
t('rec-conditions', 'أنا لوحدي بفتح يوتيوب 4 ساعات', ['240', '450.30', 'الشروط', 'المصدر']);
t('rec-mobile-honest', 'عايز نت موبايل يكفيني 300 جيجا', [/جيجا|موبايل/]);
t('rec-followup-budget', 'ميزانيتي ٥٠٠ جنيه', [/440|الترشيح|ميزانية/], { scenario: { people: 4, acts: ['study'] } });
t('rec-followup-save', 'طب لو عايز أوفر؟', [/الترشيح|جيجا|أوفر/], { scenario: { people: 4, acts: ['study'] } });
/* codes & procedures */
t('code-kalemni', 'كود كلمني شكرا', ['*515*']);
t('code-balance', 'كود معرفة الرصيد', [/كود|\*/]);
t('proc-deceased', 'أوراق نقل ملكية خط متوفى', ['شهادة الوفاة', '55']);
t('proc-transfer', 'إجراءات نقل الملكية', [/نقل|ملكية/]);
/* grandfather / expired */
t('gf-price-warn', 'سعر Indigo Open 52', ['موقوفة', 'البديل الحالي']);
t('gf-migrate-refuse', 'عاوز أحول العميل لIndigo Open', ['مش متاح للبيع']);
t('gf-not-recommended', 'رشحلي أرخص باقة موبايل', [noGF]);
t('gf-fmc', 'سعر FMC 950', ['956', 'موقوفة']);
/* conflicts & honesty */
t('conflict-gold-resolved', 'سعر WE Gold Home 300', ['383', /BSS|مؤكد/]);
t('unknown-admission', 'ايه رأيك في الجو النهاردة', [/مش موجودة عندي في المصادر|مش لاقي|أقدر أساعدك/]);
t('unknown-promo', 'ايه عرض عيد الأم السنة دي؟', [/مش موجودة عندي في المصادر|مش لاقي|عرض|أقدر أساعدك/]);
/* coach */
t('coach-price', 'العميل بيقول الباقة غالية', [/غالي|سعر|قيمة/]);
t('coach-quota', 'العميل بيقول بتسرقوا الجيجات', [/جيجا|استهلاك|256/]);
t('coach-why-we', 'ليه العميل يختار WE', ['WE']);
/* targets & misc */
t('target-status', 'أنا وصلت لفين في التارجت', [/تارجت|هدف/]);
t('installment', 'لو اشتريت موبايل بـ 12000 على 12 شهر ادفع كام', ['1,000']);
t('greeting', 'أهلًا', [/أهلًا|اسألني/]);
t('nonsense', 'asdfghjkl', [/مش موجودة عندي في المصادر|مش لاقي|أقدر أساعدك|هل تقصد/]);
t('biggest', 'ايه أكبر باقة نت', ['Life 2850']);
t('cheapest-home', 'أرخص باقة إنترنت للبيت', ['171']);
t('direct-quota-budget', 'عايز 400 جيجا بميزانية 900', [/606|SUPER|جيجا/]);
t('wallet-info', 'ايه هي محفظة WE Pay', [/محفظة|WE Pay|مش موجودة/]);
t('esim', 'ازاي أفعل eSIM', [/eSIM|شريحة|مش موجودة/]);
t('mnp', 'تحويل الرقم لWE', [/تحويل|MNP|الرقم/]);
t('followup-price', 'وطب سعرها كام؟', ['751.86'], { lastPackages: ['gold-home-600'], lastSystem: 'we-gold' });
t('followup-list', 'قولي كل باقة وسعرها', ['625 ميجا'], { lastSystem: 'nitro' });
console.log('AI-EVAL: ' + pass + ' passed, ' + fail + ' failed, total ' + (pass + fail));
failures.forEach(f => console.log('FAIL', f));
process.exit(fail ? 1 : 0); })();
