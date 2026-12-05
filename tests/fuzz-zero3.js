/* FRESH fuzz round 3 — final zero-confirmation phrasings (not in any prior battery).
   Run: node tests/fuzz-zero3.js */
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
  t('a01', 'العميل بيسال عن سوبر 750 تمنها', ['1,054.50']);
  t('a02', 'كام سعر باقة اللايف الف وميتين؟', [/مفيش باقة|1,254\.00/]);
  t('a03', 'جولد 890 ستاندالون اول دفعة كام', ['2,000.00']);
  t('a04', 'WE MIX 355 بكام', ['507.65']);
  t('a05', 'اير 1040 فاتورة سعرها', ['1,293.58']);
  t('a06', 'سعر باقة الطفل', [/طفل/]);
  t('a07', 'وان هوم ميجا 750 صوت اربعين', ['1,385.10']);
  t('a08', 'نيترو 58 فيها كام ميجا', ['3,250 ميجا']);
  t('a09', 'سرعة الاليت كام', ['1000']);
  t('a10', 'دقائق جولد 1500 كام', ['9,000']);
  t('b01', 'ارخص نت موبايل بالميجا', [/ج\/1000 ميجا|ميجا/]);
  t('b02', 'اكبر باقة مكالمات كارت', ['6,500']);
  t('b03', 'اسرع باقة وان هوم', ['200']);
  t('b04', 'قولي باقات السونيك', [/GAMERZ|741/]);
  t('c01', 'انهي ارخص سوبر 300 ولا وان هوم 250', ['524.40', '495.90']);
  t('c02', 'الفرق بين لايف 375 ولايف 570', ['428.00', '649.80']);
  t('c03', 'قارن اير 290 كارت باير 290 فاتورة', ['414.28', '370.18']);
  t('d01', 'عيلة 6 افراد كلهم بيتفرجوا ويلعبوا', [/جيجا/, txt => !/Indigo/.test(txt) || 'GF']);
  t('d02', 'طالب لوحده بيذاكر اونلاين', [/جيجا/]);
  t('d03', 'عاوز نت بيت بميزانية 450 بالظبط', [txt => /450\.30|مش هتغطي|376\.20/.test(txt) || 'budget edge wrong']);
  t('d04', 'محتاج 1000 جيجا للبيت', ['1,596.00']);
  t('d05', 'عاوز باقة موبايل 20 جيجا', [/ميجا|جيجا/]);
  t('d06', 'العميل عاوز يقلل من ميجا 750 لاقل', [/تقليل|أقل|توفير/]);
  t('d07', 'عاوز ارقي باقتي من لايف 375', [/ترقية|570/]);
  t('e01', 'جولد 300 مع سوبر 250 بكام', ['561']);
  t('e02', 'موظف عاوز جولد 2300 ستاندالون بعد الخصم', ['1,697']);
  t('e03', 'وان هوم 250 سنوي اوفر كام', [/سنوي/, txt => /توفير|أوفر|شهري/.test(txt) || 'no saving math']);
  t('f01', 'كود شحن كارت نيترو', [/\*/]);
  t('f02', 'ازاي اعرف رصيد المحفظة', [/\*7\*3\*1#|رصيد/]);
  t('f03', 'اوراق التعاقد على خط جديد', [/تعاقد|خط أرضي/]);
  t('f04', 'نموذج طلب نقل تليفون', [/نقل تليفون/]);
  t('f05', 'الخط بتاع جدي اتوفى اعمل ايه', ['55', /شهادة الوفاة|شهاده الوفاه/]);
  t('g01', 'ابيع انديجو اوبن للعميل', [/موقوفة|مش متاح/, /جولد|Gold/]);
  t('g02', 'سعر كيكس قديم 29', [/موقوفة/, /البديل الحالي/]);
  t('g03', 'احول العميل لتظبيط قديم', [/موقوفة|مش متاح/]);
  t('h01', 'سعر باقة سبرايت 100', [/مش لاقي|مفيش باقة/]);
  t('h02', 'ميجا 9999 بكام', [/مفيش باقة|مش لاقي/]);
  t('h03', 'رسوم شريحة eSIM الجديدة كام بالظبط', [/eSIM|شريحة/, txt => !/\d+\.\d{2} ج\/شهر/.test(txt) || 'invented eSIM fee']);
  t('h04', 'كود الغاء سوبر كيكس ايه', [/كيكس|Kix|مش موجودة|مش هقدر/]);
  t('i01', 'العميل بيقول الشبكة وحشة في اسوان', [/شبكة|تغطية|فحص/]);
  t('i02', 'العميل عاوز يروح فودافون عشان 5G', [/5G|تغطية|شبكة/]);
  t('j01', 'سعر سبيس 400', ['661.20']);
  let r = ask('سعر سبيس 400');
  r = t('j02', 'فيها كام جيجا', ['400'], r.ctx);
  r = t('j03', 'طب والاكبر منها؟', ['752.40'], r.ctx);
  r = t('j04', 'قارنها مع ميجا 750', ['752.40', '1,339.50'], r.ctx);
  r = t('j05', 'مين ارخص فيهم', [(txt, rr) => hid(rr) === 'space-super-500' || 'cheapest-of-pair wrong'], r.ctx);
  r = t('j06', 'عاوز باقة بيت 300 جيجا ميزانيتي 500', ['524.40']);
  r = t('j07', 'طب لو 450؟', [txt => /450\.30|مش هتغطي/.test(txt) || 'budget chain'], r.ctx);
  t('k01', 'سعرر سوبر 200', ['376.20']);
  t('k02', 'SUPER200GB price', ['376.20']);
  t('k03', 'بكام النيترو 29', ['41.43', '1,375 ميجا']);
  t('k04', 'سعر وان هوم 250 صوت خمسين', ['508.00']);
  console.log('attempts: ' + attempts + ' checks: ' + checks + ' failures: ' + failures.length);
  failures.forEach(f => console.log('FAIL ' + f));
  process.exit(failures.length ? 1 : 0);
}
main();
