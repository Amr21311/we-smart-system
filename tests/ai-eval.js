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
t('rec-family4', 'أحنا اربع اشخاص بنذاكر على النت ترشحلي ايه', ['440', '752.40', '741']); /* headline SUPER 500 (cheapest quota-adequate); faster alt Sonic GAMERZ 741 — same 375GB/80Mbps as the old 787 landline-voice bundle pick, cheaper and without an unneeded voice bundle */
t('rec-mother', 'والدتي بتستخدم سوشيال خفيف اجيب ايه', ['171', 'Ardy']);
t('rec-gaming', 'ابني بيلعب ألعاب وبيحمل كتير اجيب ايه', [/ميجا|الترشيح/]);
t('rec-budget', 'احنا 3 أشخاص بنتفرج على مسلسلات ميزانيتي 500', [/500|ميزانية|الترشيح/]);
t('rec-clarify', 'عايز باقة نت للبيت', ['استهلاك العميل']);
t('rec-conditions', 'أنا لوحدي بفتح يوتيوب 4 ساعات', ['240', '450.30', 'الشروط', 'WE Wiki']);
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
t('followup-arabic-digits-new-pkg', 'لايف٥٧٠ سعرها كام', ['649.80'], { lastPackages: ['space-super-250'], lastSystem: 'we-space' });
/* chained-context regressions (2026-12-05): real two-turn sequences, ctx fed from the first answer */
t('chain-super-life570', 'لايف٥٧٠ سعرها كام', ['649.80', (txt, r) => r.ctx.lastPackages.includes('life-570') || 'ctx not updated'], t('chain-super-life570-q1', 'سعر SUPER 250', ['450.30']).ctx);
t('chain-gold-super400', 'سوبر٤٠٠ سعرها كام', ['661.20', (txt, r) => r.ctx.lastPackages.includes('space-super-400') || 'ctx not updated'], t('chain-gold-super400-q1', 'سعر WE Gold 600', ['751.86']).ctx);
t('chain-life-nitro58', 'نيترو٥٨ بكام', ['82.86', (txt, r) => r.ctx.lastPackages.includes('nitro-58') || 'ctx not updated'], t('chain-life-nitro58-q1', 'سعر WE Life 375', ['428.00']).ctx);
t('chain-nitro-gold890', 'جولد٨٩٠ سعرها كام', ['1,108.90', (txt, r) => r.ctx.lastPackages.includes('gold-home-890') || 'ctx not updated'], t('chain-nitro-gold890-q1', 'سعر نيترو 29', ['41.43']).ctx);
t('chain-super-life800', 'لايف٨٠٠ سعرها كام', ['912.00', (txt, r) => r.ctx.lastPackages.includes('life-800') || 'ctx not updated'], t('chain-super-life800-q1', 'سعر SUPER 250', ['450.30']).ctx);
t('chain-life570-elite', 'سعر ايليت الجديدة', ['3,990', (txt, r) => r.ctx.lastPackages.includes('space-elite-3000') || 'ctx not updated'], t('chain-life570-elite-q1', 'سعر WE Life 570', ['649.80']).ctx);
t('chain-gold-followup890', 'طب وال٨٩٠؟', ['1,108.90', (txt, r) => r.ctx.lastPackages.includes('gold-home-890') || 'ctx not updated'], t('chain-gold-followup890-q1', 'سعر WE Gold 600', ['751.86']).ctx);
t('chain-super-followup400', 'وال٤٠٠ بكام؟', ['661.20', (txt, r) => r.ctx.lastPackages.includes('space-super-400') || 'ctx not updated'], t('chain-super-followup400-q1', 'سعر SUPER 250', ['450.30']).ctx);
/* fuzz-overnight regressions (2026-12-05): defects found by tests/fuzz-overnight.js */
t('fz-glued-super', 'سعر سوبر250', ['450.30']);
t('fz-glued-nitro', 'نيترو29 بكام', ['41.43']);
t('fz-glued-arabic-digits', 'سعر لايف٥٧٠', ['649.80']);
t('fz-typo-nitro', 'سعر نيتروو 29', ['41.43']);
t('fz-air-postpaid', 'سعر اير 290 فاتورة', ['370.18']);
t('fz-air-prepaid', 'سعر اير 290 كارت', ['414.28']);
t('fz-ardy-quarterly', 'سعر ارضي 80 مسبق ربع سنوي', ['283.18']);
t('fz-ardy-40', 'سعر الارضي 40', ['45.60']);
t('fz-mixplus', 'سعر ميكس بلس 250', ['591.89']);
t('fz-sonic-gamerz', 'سعر سونيك جيمرز', ['741.00']);
t('fz-price-system-gold', 'سعر جولد', ['383']);
t('fz-price-system-ardy', 'اسعار الارضي', ['45.60']);
t('fz-price-child', 'سعر باقة الطفل', ['باقة الطفل']);
t('fz-list-air', 'باقات الاير واسعارها', ['WE Air 290']);
t('fz-list-club', 'باقات الكلوب', ['WE Club 37']);
t('fz-list-mixplus', 'قولي كل باقات الميكس بلس', ['Mix Plus 150']);
t('fz-cmp-anhy', 'انهي احسن سوبر 200 ولا سوبر 250', ['376.20', '450.30']);
t('fz-cmp-vs', 'Nitro 29 vs Nitro 58', ['41.43', '82.86']);
t('fz-cmp-bare-tier', 'قارن بين سوبر 200 و250', ['376.20', '450.30']);
t('fz-cmp-standalone', 'الفرق بين جولد هوم 600 وستاندر 600', ['751.86', '752.40']);
t('fz-cmp-alt', 'قارنها مع بديل', ['مقارنة', '41.43'], { lastPackages: ['nitro-29'], lastSystem: 'nitro' });
t('fz-cmp-systems', 'الفرق بين الاير والسبيس', ['مقارنة', '171.00']);
t('fz-rec-seven', 'احنا سبع اشخاص بنتفرج على النت', ['الترشيح', 'جيجا']);
t('fz-rec-wfh', 'بشتغل ريموت اجتماعات زووم طول اليوم', ['الترشيح', '120']);
t('fz-rec-student-mobile', 'انا طالب بذاكر على الموبايل بس', ['الترشيح', '110']);
t('fz-rec-acts-persist', 'طب لو بقينا 6 اشخاص؟', ['660 جيجا', 'مذاكرة'], { scenario: { people: 4, acts: ['study'] } });
t('fz-rec-budget-oracle', 'عايز باقة موبايل تحت 50 جنيه', [/21\.43|41\.43/]);
t('fz-rec-quota-budget', 'عايز 400 جيجا نت بيت بميزانية 900', ['400 جيجا', /606\.10|661\.20/]);
t('fz-rec-landline-owned', 'العميل عنده خط ارضي وعايز نت بيت لعيلته', ['الترشيح', 'خط أرضي']);
t('fz-code-wallet-transfer', 'كود تحويل فلوس من المحفظة', ['*7*2']);
t('fz-code-wallet-balance', 'كود رصيد المحفظة', ['*7*1*2']);
t('fz-code-nitrox', 'كود اشتراك نيترو اكس', ['*990#']);
t('fz-proc-cancel-home', 'ازاي الغي النت الارضي', ['إلغاء']);
t('fz-proc-wallet-reactivate', 'ازاي اعادة تفعيل المحفظة', ['إعادة تفعيل المحفظة']);
t('fz-proc-child', 'ازاي اشترك في باقة الطفل', ['باقة الطفل']);
t('fz-proc-air-coverage', 'فحص تغطية WE Air قبل التعاقد', ['تغطية']);
t('fz-proc-bein', 'ازاي افعل beIN Connect', ['beIN']);
t('fz-proc-staff-discount', 'طلب خصم الموظفين 50% جولد', ['خصم الموظفين']);
t('fz-coach-bill', 'الفاتورة زادت فجأة والعميل زعلان', ['الفاتورة زادت']);
t('fz-coach-cancel', 'العميل عايز يلغي ومش عارف', ['ألغي']);
t('fz-coach-ramadan', 'ازاي ابيع في رمضان', ['رمضان']);
t('fz-competitor-price', 'سعر باقة فودافون 200', [/الشركة التانية|فودافون/, (txt) => /أول فاتورة \(مع رسوم التفعيل\)/.test(txt) ? 'WE price leaked' : true]);
t('fz-gf-recommend-refuse', 'رشحلي انديجو للعميل', ['مش متاح للبيع']);
t('fz-mnp', 'تحويل الرقم لWE', ['نقل الرقم']);
t('fz-mnp-from-vodafone', 'عايز احول رقمي من فودافون ل WE', ['نقل الرقم']);
t('fz-esim', 'عايز احول شريحتي ل eSIM', [/eSIM|شريحة/]);
t('fz-sim-lost', 'شريحتي ضاعت اعمل ايه', ['استبدال شريحة']);
t('fz-router-installment', 'قسط الراوتر كام في الشهر', ['57', 'راوتر']);
t('fz-cheapest-space', 'ارخص باقة في سبيس', ['SUPER 100GB', '171.00']);
t('fz-cheapest-voice', 'ارخص باقة موبايل للمكالمات', ['Super Kix 29', '42.05']);
t('fz-cheapest-mobile-data', 'اقل سعر باقة موبايل انترنت', ['Nitro 15', '21.43']);
t('fz-biggest-space', 'اكبر باقة في سبيس', ['SUPER 1500GB']);
t('fz-unknown-brand-ar', 'سعر باقة كوكاكولا 100', [/مش لاقي/]);
t('fz-unknown-football', 'مين كسب ماتش الاهلي امبارح', [/مش موجودة عندي في المصادر/]);
t('fz-unknown-cooking', 'ازاي اعمل مكرونة بشاميل', [/مش موجودة عندي في المصادر/]);
t('fz-tier-9999', 'سعر جولد 9999', ['مفيش باقة', '9999']);
t('fz-tier-999', 'سعر سوبر 999', ['مفيش باقة', '999']);
t('fz-gold-standalone-staff', 'سعر جولد ستاندالون 2300 للموظفين', ['1,697']);
t('fz-firstpay-super', 'اول فاتورة سوبر 250 كام', ['450.30']);
/* fuzz round 2: system-alias precedence + procedure/coach ordering (qa-sweep regressions) */
t('fz2-list-tazbeet-old', 'قولي كل باقات Old Tazbeet — تظبيط القديم وأسعارها', ['Old Tazbeet', '52.85']);
t('fz2-explain-fv-features', 'كلمني عن نظام خواص وخدمات الخط الأرضي الإضافية', ['خواص وخدمات الخط الأرضي']);
t('fz2-explain-fv-line-services', 'كلمني عن نظام خدمات ورسوم الخط الأرضي (نقل وتغيير وتحويل فئة)', ['خدمات ورسوم الخط الأرضي']);
t('fz2-explain-indigo-plus', 'كلمني عن نظام Indigo Plus — موبايل وإنترنت وأرضي في نظام واحد', ['Indigo Plus']);
t('fz2-explain-onehome', 'كلمني عن نظام WE OneHome — خطك الأرضي وإنترنت البيت في اشتراك واحد', ['OneHome', '342.00']);
t('fz2-explain-new-kix', 'كلمني عن نظام New Kix — كيكس الجديد', ['New Kix']);
t('fz2-explain-old-kix', 'كلمني عن نظام Old Kix — كيكس القديم (Grandfather)', ['Old Kix']);
t('fz2-explain-old-control-kix', 'كلمني عن نظام Old Control Kix — كيكس كنترول القديم', ['Old Control Kix']);
t('fz2-explain-onehome-enterprise', 'كلمني عن نظام WE OneHome Enterprise — باقات الشركات', ['OneHome Enterprise']);
t('fz2-explain-business-air', 'كلمني عن نظام WE Business Air — هوائي الشركات', ['Business Air']);
t('fz2-explain-nitro-extra', 'كلمني عن نظام Nitro Extra — باقات إضافية', ['Nitro Extra']);
t('fz2-explain-extra-minutes', 'كلمني عن نظام باقات إكسترا (دقائق إضافية)', ['دقائق إضافية']);
t('fz2-list-extra-bare', 'باقات الاكسترا', ['دقائق إضافية']);
t('fz2-cheapest-onehome-name', 'أرخص باقة في WE OneHome — خطك الأرضي وإنترنت البيت في اشتراك واحد', ['SUPER 30 150GB', '342.00']);
t('fz2-nitro-subscribe-code', 'ازاي اشترك في باقة نيترو', [/\*999/]);
t('fz2-coach-speed-cuts', 'العميل بيقول السرعة اقل من المتعاقد عليها', ['بيقطع والسرعة أقل']);
t('fz2-proc-etit', 'تعاقد تتبع مركبات ETIT', ['ETIT']);
t('fz2-system-etit-bare', 'تتبع مركبات ETIT', ['ETIT']);
t('fz2-facts-nitro-list', 'باقات النت الموبايل', [(txt, r) => Chat.factsFor(S, 'باقات النت الموبايل').includes('428.58') || 'facts missing Nitro 300 price']);
t('fz2-facts-super250', 'سعر سوبر 250', [(txt, r) => Chat.factsFor(S, 'سعر سوبر 250').includes('450.3') || 'facts missing SUPER 250 price']);
t('fz2-indigo-cl-120', 'سعر Indigo 120 CL', ['Indigo 120 CL', '160.99', (txt, r) => (r.ctx.lastPackages[0] === 'indigo-cl-120') || 'ctx leads with wrong twin']);
t('fz2-bizair-typo', 'سعر WE Busiess Air 690', ['WE Business Air 690', '850.36']);
t('fz2-bizair-typo2', 'سعرر WE usiness Air 1270', ['WE Business Air 1270']);

t('elite-price', 'سعر WE Space ELITE', ['3,990']);
t('elite-arabic', 'سعر ايليت', ['3,990']);
t('marketing-cheapest', 'ارخص باقة في المكالمات التسويقية', ['0.00', 'CNAM']);
t('biggest-elite', 'اكبر باقة نت', ['ELITE']);
t('mega1500-price', 'سعر OneHome MEGA 1500', ['2,325.60']);
t('sonic-oh-base', 'سعر Sonic GAMERZ صوت 40', ['375']);

/* wiki price adoption 2026-12-05 */
t('wiki-mix-250', 'سعر WE Mix 250', ['357.50', 'جدول الويكي الرسمي', (txt) => txt.indexOf('يحتاج تأكيدًا من BSS') === -1 || 'mix still warns BSS']);
t('wiki-mix-355', 'سعر WE Mix 355', ['507.65', (txt) => txt.indexOf('357.15') === -1 || 'old p54 value leaked as price']);
t('wiki-air-290-pre', 'سعر WE Air 290 Prepaid', ['414.28', 'سعر البيع المؤكد', (txt) => txt.indexOf('أكّد من السيستم الحي') === -1 || 'air still warns']);
t('wiki-air-1270-post', 'سعر WE Air 1270 Postpaid', ['1,576.76']);
t('wiki-onehome-ultra3000-annual', 'سعر OneHome ULTRA 3000 سنوي', ['10,312', (txt) => txt.indexOf('يُؤكد من BSS قبل البيع') === -1 || 'ultra3000 still warns']);
t('wiki-onehome-ultra3000-50', 'سعر OneHome ULTRA 3000 سنوي صوت 50', ['10,419']);
t('wiki-space-annual-max-speed', 'سعر WE Space MAX 3000 سنوي', ['9,843.90', '200 ميجا']);
t('wiki-space-annual-ultra-speed', 'سعر WE Space ULTRA 18000 سنوي', ['26,790', '100 ميجا']);
t('wiki-space-sa7el', 'سعر Sa7el 1TB', ['1,710']);
t('wiki-giga-tank', 'سعر Giga Tank 400GB', ['570']);
t('wiki-level-up', 'سعر LEVEL UP 150GB', ['136.80']);
t('wiki-game-on', 'سعر GAME ON 40GB', ['45.60']);
t('wiki-option-pack', 'سعر Option Pack 5 IP ثابت', ['376.20']);
t('wiki-extra-100', 'سعر Extra Package 100GB', ['216.60']);
t('wiki-sonic-plus-voice50', 'سعر Sonic PLUS صوت 50', ['1,654']);
t('wiki-sonic-excl-basis', 'سعر سونيك جيمرز', ['741.00', '650']);

/* source scrub 2026-12-05 — no PDF/page/file leakage in answers; official-source disclaimer instead */
const noLeak = txt => !/PDF|ملف الشركة|ملف الأنظمة|All In One|ص\d|صفحة \d/.test(txt) || 'source leaked';
t('scrub-mix-price', 'سعر WE Mix 250', ['357.50', noLeak]);
t('scrub-gold300', 'سعر WE Gold Home 300', ['383', noLeak]);
t('scrub-gf-price', 'سعر Indigo Open 52', ['موقوفة', noLeak]);
t('scrub-scenario', 'أحنا اربع اشخاص بنذاكر على النت ترشحلي ايه', ['WE Wiki', noLeak]);
t('scrub-procedure', 'أوراق نقل ملكية خط متوفى', ['شهادة الوفاة', noLeak]);
t('scrub-onehome-annual', 'سعر OneHome ULTRA 3000 سنوي', ['10,312', noLeak]);
t('scrub-price-disclaimer', 'سعر نيترو 29', ['WE Wiki', noLeak]);
t('scrub-facts-clean', 'سعر WE Mix 250', [(txt, r) => { const f = Chat.factsFor(S, 'سعر WE Mix 250'); return !/PDF|ملف الشركة|ص\d|All In One/.test(f) ? true : 'facts leaked: ' + f.slice(0, 160); }]);

/* defect round 2026-12-05 (Amr's «جرب محاولات تانى») — one permanent check per defect */
t('d01-gaming-rec', 'باقه للجيمنج سريعه متقطعش', ['GAMERZ', '741', 'تحميلات', txt => !/إجراءات التعاقد/.test(txt) || 'procedure leaked']);
t('d02-mobile-quota-100', 'باقه موبايل 100 جيجا بكام', ['110 جيجا', '1,861.30', '50,000 ميجا', txt => !/Mobile Egypt/.test(txt) || 'foreigners pack leaked']);
t('d03-landline-no-fabrication', 'عندي خط ارضي وعاوز اشترك في نت البيت اعمل ايه', ['مباشرة على نفس الخط', txt => !/360 جيجا|2 أشخاص/.test(txt) || 'fabricated household']);
t('d04-child-package', 'عاوز باقة طفل لابني', ['باقة الطفل', 'التحكم الأبوي', 'إقرار ولي الأمر']);
t('d05-nitro-early-renewal-code', 'كود تجديد باقه النيترو بدري', [(txt) => txt.indexOf('*999*2#') !== -1 && txt.indexOf('*999*2#') < (txt.indexOf('*666*') === -1 ? 1e9 : txt.indexOf('*666*')) ? true : 'nitro early renewal not leading']);
t('d06-air-router-price', 'سعر الراوتر الهوائي', ['ZTE CAT4 Router K-10', '1,100', '2,500', txt => !/راوتر CPE لخطوط/.test(txt) || 'CPE leaked']);
t('d07-wallet-subscribe', 'ازاي اشترك في محفظه وي باي', ['WE Pay', '*7#', 'فتح محفظة جديدة']);
t('d08-cancel-line', 'عاوز الغي الاشتراك واقفل الخط', ['طلب إلغاء خدمة الإنترنت الثابت', 'إنهاء واستغناء', txt => !/WE Extra|إكسترا/.test(txt) || 'add-on cancel leaked']);
t('d09-social-cheap-mobile', 'باقه نت موبايل للسوشيال بس رخيصه', ['Nitro X Social', '41.43', '3,500 ميجا', txt => !/2,847/.test(txt) || 'expensive bundle headlined']);
t('d10-tv-sports', 'عاوز باقة تلفزيون وقنوات رياضيه', ['WE Life 800', 'beIN Premium', '912']);
t('d11-annual-home', 'باقه سنويه للبيت اوفر', ['سنوي', 'ج/شهر', 'بتوفر']);
t('d12-add-gb', 'عاوز ازود جيجات الباقه خلصت', ['Extra 20GB', '68.40', 'Giga Tank 400GB', '570']);
t('d13-sa7el-explain', 'ايه هي باقة ساحل', ['Sa7el', '1,710', '2,258', '30 ميجا']);
t('d14-sa7el-summer', 'عاوز نت في الساحل الشمالي في الصيف', ['Sa7el', 'WE Air']);
t('d15-esim-price-honest', 'سعر الشريحه الالكترونيه esim', ['eSIM', 'مش مسجلة عندي']);

/* voice-packages routing fix 2026-12-05 (Amr screenshot: «قولى باقات المكالمات للموبايل» listed Nitro data) */
const noNitroHead = txt => !/Nitro 15|باقات إنترنت الموبايل الشهرية/.test(txt) || 'nitro headlined a voice question';
t('v01-voice-list-mobile', 'قولى باقات المكالمات للموبايل', ['Super Kix 29', '750 دقيقة', '42.05', 'New Tazbeet', 'WE Mix', '10,000', noNitroHead, noGF]);
t('v02-voice-list-bare', 'باقات مكالمات', ['Super Kix', '42.05', noNitroHead]);
t('v03-voice-sawt-mobile', 'باقات صوت موبايل', ['Super Kix 29', '42.05', noNitroHead]);
t('v04-voice-rec-minutes', 'عاوز باقة دقائق للموبايل', ['مكالمات خفيفة', '42.05', (txt, r) => (r.chips || []).some(c => /دقائق/.test(c.label)) ? true : 'no minutes chips']);
t('v05-voice-cheap', 'باقة مكالمات رخيصة', ['الأرخص', 'Super Kix 29', '42.05', txt => txt.indexOf('42.05') < txt.indexOf('53.48') ? true : 'cheapest not first']);
t('v06-voice-cheapest', 'ارخص باقة مكالمات', ['Super Kix 29', '42.05']);
t('v07-voice-rec-cheapest', 'رشحلي ارخص باقة موبايل للمكالمات', ['Super Kix 29', '42.05', (txt, r) => (r.ctx.lastPackages && r.ctx.lastPackages[0] === 'superkix-29') ? true : 'ctx pick not cheapest voice']);
t('v08-voice-plus-data', 'عاوز باقة مكالمات ونت مع بعض', ['WE Mix 250', '357.50', 'New Tazbeet']);
t('v09-voice-need-3000', 'عاوز باقة مكالمات 3000 دقيقة', ['Super Kix 98', '4,200', '140.62']);
t('v10-voice-need-huge', 'عاوز باقة مكالمات 20000 دقيقة', ['مفيش باقة موبايل واحدة', '10,000']);
t('v11-voice-landline', 'باقات المكالمات للأرضي', ['WE Ardy 40', '45.60', txt => !/Super Kix 29/.test(txt) || 'mobile voice leaked into landline']);
t('v12-voice-guard-nitro', 'باقات انترنت الموبايل', ['Nitro 15', '625 ميجا']);
t('v13-voice-guard-coach', 'العميل بيقول المكالمات بتقطع', [/شكوى من الخدمة/]);
t('v14-voice-guard-code', 'كود تشغيل انتظار المكالمات', ['*43#']);
t('v15-voice-guard-sonic', 'سعر Sonic GAMERZ صوت 40', ['375']);
t('v16-voice-guard-scenario', 'والدتي بتستخدم النت مكالمات وسوشيال بس', ['الترشيح', 'Ardy']);

console.log('AI-EVAL: ' + pass + ' passed, ' + fail + ' failed, total ' + (pass + fail));
failures.forEach(f => console.log('FAIL', f));
process.exit(fail ? 1 : 0); })();
