/* Novel-phrasing proactive battery — 2026-12-06. Run: node tests/novel-phrasings-20261206.js
   Fresh wordings not copied from existing suites; numbers checked against audited data. */
const fs = require('fs'); const path = require('path'); const ROOT = path.join(__dirname, '..');
const storeMap = {};
global.localStorage = { getItem: k => (k in storeMap ? storeMap[k] : null), setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
let pass = 0, fail = 0; const failures = [];
(async () => { await S.loadKnowledge();
function t(name, q, checks, ctx) {
  let r; try { r = Chat.answer(S, q, ctx || {}); } catch (e) { fail++; failures.push(name + ' [' + q + '] THREW ' + e.message); return null; }
  const txt = ((r && r.html) || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  let ok = true, why = '';
  for (const c of checks) {
    if (typeof c === 'string') { if (!txt.includes(c)) { ok = false; why = 'missing: ' + c; break; } }
    else if (c instanceof RegExp) { if (!c.test(txt)) { ok = false; why = 'no match: ' + c; break; } }
    else if (typeof c === 'function') { const v = c(txt, r); if (v !== true) { ok = false; why = v; break; } }
  }
  if (ok) pass++; else { fail++; failures.push(name + ' [' + q + '] ' + why + ' :: ' + txt.slice(0, 220)); }
  return r;
}
const ADMIT = 'المعلومة دي مش موجودة عندي';
const noInventedPrice = txt => !/\d{2,3}(\.\d{2})?\s*(جنيه|ج\/|ج شامل)/.test(txt) || 'invented price present';
/* Arabic-Indic digits + aliases */
t('arabic-digits-gold600', 'سعر جولد ٦٠٠', ['751.86', '452.41']);
t('arabic-digits-space250', 'سعر اسبيس سوبر ٢٥٠', ['450.30']);
t('arabic-digits-mega250', 'ميجا ٢٥٠ بكام', ['672.60']);
t('english-gold600', 'WE Gold 600 price', ['751.86']);
/* staff-price honesty: Gold 300 has no staff-50% price */
t('gold300-staff-none', 'جولد 300 بكام للموظفين', ['383', txt => !/1\d\d\.\d\d/.test(txt) || 'suspicious staff price invented']);
t('gold890-staff', 'جولد هوم 890 سعر الموظف', ['664.72']);
/* budget honesty */
t('budget-150-fbb', 'معايا 150 جنيه بس عايز نت بيت', [txt => /171/.test(txt) || 'cheapest 171 not headlined', txt => !/يغطي|يكفيك تمامًا|مناسب لميزانيتك/.test(txt) || 'false coverage claim']);
t('cheapest-fbb-novel', 'ايه ارخص نت ارضي عندكم', ['171', txt => !/32\.86/.test(txt) || 'Air add-on leaked as cheapest']);
/* scenario */
t('scenario-6-people-netflix', 'احنا 6 افراد بنتفرج نتفلكس كل يوم 4 ساعات ترشحلي ايه', [txt => /جيجا|GB/.test(txt) || 'no quota reasoning', txt => txt.length > 80 || 'answer too thin']);
t('elderly-ardy', 'عايز باقة لوالدتي عندها 70 سنة بتتكلم بس', [txt => /أرضي|Ardy|ارضي/.test(txt) || 'Ardy not recommended']);
t('kids-package', 'عايز باقة لابني الصغير', [txt => /الطفل/.test(txt) || 'kids package not recommended']);
t('voice-45000', 'عايز باقة فيها 45000 دقيقة', [txt => /45000|45,000|صوت/.test(txt) || 'voice routing missing']);
/* comparisons + variants */
t('compare-life-onehome', 'قارن لايف 375 ووان هوم 250', ['428.00', '495.90']);
t('life1450-speed', 'لايف 1450 سرعتها كام', [txt => /100/.test(txt) || 'speed 100 missing']);
t('biggest-home', 'اكبر باقة نت بيت عندكم ايه', [txt => /3,990|3990|ELITE|إيليت|3TB|3 تيرا/.test(txt) || 'ELITE not surfaced']);
t('onehome-super-annual', 'وان هوم سوبر 2400 سنوي بكام', [txt => /5,016|4,400|4400/.test(txt) || 'annual price missing']);
/* grandfather traps */
t('gf-subscribe-refuse', 'عايز اشترك في انديجو', [txt => /موقوفة|مش متاحة|لا يمكن|مش هقدر/.test(txt) || 'GF sale not refused', txt => /جولد|Gold/.test(txt) || 'successor not pushed']);
t('gf-price-reference', 'سعر تليفونت كام', [txt => /موقوفة/.test(txt) || 'stopped notice missing', txt => /وان هوم|OneHome/.test(txt) || 'successor missing']);
/* fake / unknown honesty */
t('fake-arabic-name', 'سعر باقة النسر 200', [txt => /مش لاقي|مش موجودة|مش موجود/.test(txt) || 'fake name not rejected']);
t('bare-price-no-context', 'سعرها كام', [txt => !/383|751\.86|450\.30/.test(txt) || 'price invented without context']);
/* known data gaps must admit, never invent */
t('gap-superkix-cancel', 'كود إلغاء سوبر كيكس ايه', [/مفيش كود إلغاء مستقل مسجل/, txt => !/الإلغاء بيتم من الكود الرئيسي/.test(txt) || 'ungrounded claim']);
t('gap-esim-fee', 'رسوم الشريحة الالكترونية كام', [/مش مسجلة عندي/]);
t('gap-wepay-steps', 'ازاي افتح محفظة WE Pay', [/مش موجودة في بياناتي|مش موجوده في بياناتي/]);
t('gap-space-onehome', 'ازاي احول من سبيس لوان هوم', [/مش مسجل عندي|تُؤكد من الفرع/]);
/* procedures + codes */
t('deceased-procedure', 'الخط صاحبه مات اعمل ايه', ['55', txt => /شهادة|وفاة|وراثة/.test(txt) || 'documents missing']);
t('mnp-code', 'كود تحويل الرقم لشبكة تانية', [txt => /MNP|تحويل الرقم|نقل الرقم/.test(txt) || 'MNP not first']);
/* MB-native + quota */
t('nitro29-mb', 'نيترو 29 فيها كام ميجا', ['1,375']);
t('quota-500', 'عايز 500 جيجا للبيت', [txt => !/مفيش باقة مطابقة/.test(txt) || 'no match claimed wrongly', txt => /جيجا/.test(txt) || 'quota missing']);
/* device installment framing */
t('air-device-installment', 'قسط راوتر اير 5G على جولد', [txt => /جهاز|تقسيط|مقدم/.test(txt) || 'device framing missing', txt => !/ج\/شهر.*جهاز|الجهاز.*شهريًا\s*فقط/.test(txt) || 'device priced as monthly-only']);
console.log('\n=== novel-phrasings-20261206: ' + pass + ' pass / ' + fail + ' fail ===');
failures.forEach(f => console.log('FAIL', f));
process.exit(fail ? 1 : 0);
})();
