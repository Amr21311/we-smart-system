/* guard-test (brief 2.3): verifyReply / canonNum / numsIn behavior.
   Loads the guard from vercel-site/js/chat.js WEChat exports (single source of truth,
   fix2 item 4) and tests them. */
'use strict';
const path = require('path');

global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const WEChat = require(path.join(__dirname, '..', 'vercel-site/js/chat.js'));
const verifyReply = WEChat.verifyReply;
const canonNum = WEChat._canonNum;
const numsIn = WEChat._numsIn;
if (!verifyReply || !canonNum || !numsIn) { console.error('guard exports not found on WEChat'); process.exit(1); }

let pass = 0, fail = 0;
function t(name, cond) {
  if (cond) { pass++; } else { fail++; console.log('FAIL:', name); }
}

/* canonNum */
t('canon 1,200.00 = 1200', canonNum('1,200.00') === '1200');
t('canon 450.30 stays', canonNum('450.30') === '450.3');
t('canon arabic digits', canonNum('٤٥٠') === '450');
t('canon 672.60', canonNum('672.60') === '672.6');

/* numsIn */
t('numsIn finds decimals', numsIn('السعر 450.30 ج').length === 1 && numsIn('السعر 450.30 ج')[0].canon === '450.3');
t('numsIn strips commas', numsIn('1,200.00 جنيه')[0].canon === '1200');

/* verifyReply — grounded numbers pass */
const GROUND = 'باقة: SUPER 250GB | نظام: WE Space | السعر شامل الضريبة: 450.30 جنيه | السعة: 250 جيجا\nباقة: MEGA 250GB | نظام: WE Space | السعر شامل الضريبة: 672.60 جنيه | السعة: 250 جيجا\nباقة: WE Gold Home 600 | السعر شامل الضريبة: 751.86 جنيه';
t('grounded price passes', verifyReply('باقة SUPER 250GB سعرها 450.30 جنيه.', GROUND) === true);
t('trailing-zero canon passes (450.3)', verifyReply('باقة SUPER 250GB سعرها 450.3 جنيه.', GROUND) === true);
t('arabic digits grounded passes', verifyReply('باقة SUPER 250GB سعرها ٤٥٠.٣٠ جنيه.', GROUND) === true);
t('small counts pass', verifyReply('عندك 3 خيارات وكلها من البيانات.', GROUND) === true);
t('no numbers passes', verifyReply('الباقة دي مناسبة للاستخدام المنزلي.', GROUND) === true);

/* invented numbers fail */
t('invented price fails', verifyReply('باقة SUPER 250GB سعرها 499.99 جنيه.', GROUND) === false);
t('invented integer >=32 fails', verifyReply('السعة 999 جيجا.', GROUND) === false);
t('unit number >=10 invented fails', verifyReply('هتاخد 25 جيجا هدية.', GROUND) === false);

/* sentence-bound: right number, wrong package */
t('sentence-bound wrong package fails', verifyReply('باقة SUPER 250GB سعرها 672.60 جنيه.', GROUND) === false);
t('sentence-bound right package passes', verifyReply('باقة MEGA 250GB سعرها 672.60 جنيه.', GROUND) === true);
t('two packages one sentence both grounded', verifyReply('باقة SUPER 250GB بـ450.30 وباقة MEGA 250GB بـ672.60 جنيه.', GROUND) === true);
t('two packages swapped fails', verifyReply('باقة SUPER 250GB بـ672.60 وباقة MEGA 250GB بـ450.30 جنيه.', GROUND) === false);

/* competitor / web numbers are NOT exempt */
t('competitor number not exempt', verifyReply('عرض فودافون بـ299.99 جنيه بس.', GROUND) === false);
t('competitor grounded number passes only if in facts', verifyReply('باقة WE Gold Home 600 سعرها 751.86 جنيه، وهي أرخص من المنافسين.', GROUND) === true);

/* count words with units that exist in ground pass */
t('grounded quota passes', verifyReply('باقة SUPER 250GB سعتها 250 جيجا.', GROUND) === true);

console.log('guard-test: ' + pass + '/' + (pass + fail) + ' passed');
process.exit(fail ? 1 : 0);
