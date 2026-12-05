/* FRESH fuzz round 2 (expansion confirmation) — phrasings not in any prior battery.
   Run: node tests/fuzz-zero2.js */
const fs = require('fs'); const path = require('path'); const ROOT = path.join(__dirname, '..');
const storeMap = {};
global.localStorage = { getItem: k => (k in storeMap ? storeMap[k] : null), setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
S.coach = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'data/sales-coach.json'), 'utf8'));
const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
let attempts = 0, checks = 0; const failures = [];
function ask(q, ctx) { attempts++; return Chat.answer(S, q, ctx || {}); }
function hid(r) { return (r.ctx && r.ctx.lastPackages || [])[0]; }
function t(name, q, checksArr, ctx) {
  const r = ask(q, ctx); const txt = strip(r.html);
  checksArr.forEach(c => { checks++; let ok; if (typeof c === 'string') ok = txt.includes(c); else if (c instanceof RegExp) ok = c.test(txt); else { const v = c(txt, r); ok = v === true; if (!ok) failures.push(name + ' :: ' + v + ' :: ' + txt.slice(0, 170)); return; } if (!ok) failures.push(name + ' :: missing ' + c + ' :: ' + txt.slice(0, 170)); });
  if (/undefined|NaN|PDF|All In One|ملف الشركة/.test(txt)) failures.push(name + ' :: invariant :: ' + txt.slice(0, 120));
  return r;
}
async function main() {
  await S.loadKnowledge();
  // A: fresh price phrasings
  t('a01', 'يا باشا سوبر 150 بكام على بعضها', ['296.40']);
  t('a02', 'تمن الاليت كام يا هندسة', ['3,990']);
  t('a03', 'جولد الف وخمسمية ستاندالون سعرها', ['1,861.30']);
  t('a04', 'WE Air 1270 فاتورة تكلفتها ايه', ['1,576.76']);
  t('a05', 'سونك 375 بكام', ['741.00']);
  t('a06', 'باقة وان هوم الترا 750 صوت خمسين', ['1,682.00']);
  t('a07', 'لايف 2850 تمنها', ['3,249.00']);
  t('a08', 'نيترو اكس سوشيال بكام', ['41.43']);
  t('a09', 'ميجا 750 سعرها كام يا ريس', ['1,339.50']);
  t('a10', 'ارضي 50 ربع سنوي بكام', [txt => /ج/.test(txt) || 'no price']);
  // B: rankings fresh
  t('b01', 'ايه اغلى باقة موبايل عندنا', [/جولد|Gold|2,847/]);
  t('b02', 'اقل باقة نت بيت في الفلوس', ['171.00']);
  t('b03', 'اوسع سعة موبايل ممكنة', [/ميجا|جيجا/]);
  t('b04', 'احسن باقة مقابل كل جنيه في سبيس', [/ج\/جيجا|قيمة/]);
  // C: compares fresh
  t('c01', 'انهي احسن لايف 570 ولا وان هوم 250', ['649.80', '495.90']);
  t('c02', 'الفرق بين اير 290 كارت وفاتورة', ['414.28', '370.18']);
  t('c03', 'قارنلي ميجا 1500 بسبيس ووان هوم', ['2,280.00', '2,325.60']);
  t('c04', 'جولد 890 هوم ولا 1200 هوم', ['1,108.90', '1,490.58']);
  // D: recommendations fresh
  t('d01', 'عندي 3 عيال بيلعبوا فورتنايت طول اليوم', [/جيجا/, txt => !/Indigo|أهلاوي/.test(txt) || 'GF leaked']);
  t('d02', 'انا ومراتي بنتفرج مسلسلات بالليل بس', [/جيجا/]);
  t('d03', 'محتاج نت للشغل بس ايميلات وملفات خفيفة', [/جيجا|171/]);
  t('d04', 'عاوز نت موبايل بس للواتساب والفيس', [/ميجا|نيترو|Nitro/]);
  t('d05', 'ميزانيتي 200 جنيه وعاوز اكبر نت بيت', [txt => /171\.00|مش هتغطي/.test(txt) || 'budget dishonest']);
  t('d06', 'معايا 5000 جنيه عاوز احسن باقة بيت', [/3,990|ELITE/]);
  t('d07', 'باقة للجدة عاوزة تكلم ولادها بس', [/أرضي|اردي|مكالمات/]);
  t('d08', 'عاوز ازود 100 جيجا على باقتي الشهر ده', [/216\.60|إضاف/]);
  // E: money fresh
  t('e01', 'جولد 2300 هوم هيدفع كام اول مرة بالتامين', ['5,144.90']);
  t('e02', 'تقسيط راوتر 1500 على 6 شهور', ['250.00']);
  t('e03', 'سوبر 400 سنوي يوفر كام عن الشهري', [txt => /سنوي|شهري/.test(txt) || 'no annual compare']);
  t('e04', 'سعر جولد 1200 للموظف بعد الخصم', ['891.67']);
  // F: codes/procedures fresh
  t('f01', 'كود معرفة رصيد المحفظة', [/\*7\*3\*1#|رصيد/]);
  t('f02', 'ازاي الغي باقة نيترو اكس', ['*990*21#']);
  t('f03', 'اوراق نقل ملكية خط ارضي لاخويا', [/تنازل|نقل ملكية/]);
  t('f04', 'انهي نموذج لتنازل عن خط', [/تنازل/]);
  t('f05', 'خطوات التعاقد على خط ارضي جديد', [/خط أرضي|تعاقد/]);
  t('f06', 'رسوم تركيب الخط الارضي كام', ['233.43']);
  // G: GF traps fresh
  t('g01', 'العميل عاوز يشترك في انديجو بلاس', [/موقوفة|مش متاح/, /جولد|Gold|البديل/]);
  t('g02', 'سعر تليفونت 150', [/موقوفة/, /البديل الحالي/]);
  t('g03', 'كود اشتراك كيكس قديم', [/موقوفة|مرجع/]);
  t('g04', 'رشحلي باقة اهلاوي للعميل', [/موقوفة|مش متاح/]);
  // H: unknown traps fresh
  t('h01', 'سعر باقة فانتا 300', [/مش لاقي|مفيش باقة|مش موجودة/]);
  t('h02', 'سوبر 8888 بكام', [/مفيش باقة|مش لاقي/]);
  t('h03', 'عاوز باقة نت بيت 99999 جيجا', [txt => /مفيش|أكبر سعة|3,990/.test(txt) || 'no honest cap']);
  t('h04', 'مين رئيس الشركة', [/مش موجودة|مش هقدر|مش لاقي/]);
  // I: coach fresh
  t('i01', 'العميل بيقول النت عند الجيران اسرع', [/سرعة|فحص|خط/]);
  t('i02', 'العميل خايف من التزام الراوتر', [/راوتر|التزام|قسط/]);
  t('i03', 'ازاي اقنع عميل سعره غالي', [/قيمة|مقارنة|سعر/]);
  // J: chains fresh
  let r = t('j01', 'سعر ميجا 500', ['1,026.00']);
  r = t('j02', 'سرعتها كام', ['70'], r.ctx);
  r = t('j03', 'طب واول فاتورة؟', ['1,026.00'], r.ctx);
  r = t('j04', 'عاوز باقة بيت 400 جيجا ميزانيتي 800', ['661.20']);
  r = t('j05', 'طب لو 600؟', [txt => /مش هتغطي|524\.40/.test(txt) || 'budget chain broken'], r.ctx);
  r = t('j06', 'قارن سوبر 400 وميجا 500', ['661.20', '1,026.00']);
  r = t('j07', 'انهي اوفر للجيجا فيهم', [txt => /سوبر|SUPER|1\.65/.test(txt) || 'value-of-pair wrong'], r.ctx);
  r = t('j08', 'احنا 5 بنتفرج يوتيوب نجيب ايه', [/جيجا/]);
  r = t('j09', 'سعر اير 1040 كارت', ['1,485.71'], r.ctx);
  // K: language fresh
  t('k01', 's3r super 300', [txt => /524\.40|مش لاقي/.test(txt) || 'franco failed']);
  t('k02', 'سوووبر 250 بكااام', ['450.30']);
  t('k03', 'سعراللايف800', ['912.00']);
  t('k04', 'بكام باقة ال ONEHOME 150', ['342.00']);
  t('k05', 'عاوز اعرف سعر باقة النيترو 675 شامل الضريبة واول فاتورة وسعتها بالميجا', ['964.29', '50,000 ميجا']);
  console.log('attempts: ' + attempts + ' checks: ' + checks + ' failures: ' + failures.length);
  failures.forEach(f => console.log('FAIL ' + f));
  process.exit(failures.length ? 1 : 0);
}
main();
