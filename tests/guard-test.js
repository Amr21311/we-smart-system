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

/* Phase 3b strengthening: unit-bearing numbers checked at ANY size */
t('small unit number invented fails (5 جيجا)', verifyReply('هتاخد 5 جيجا هدية.', GROUND) === false);
t('small unit number grounded passes (250 جيجا)', verifyReply('السعة 250 جيجا.', GROUND) === true);
t('bare small count still passes', verifyReply('فيه 5 باقات في النظام.', GROUND) === true);
t('word-number invented fails (خمسة جيجا)', verifyReply('هتاخد خمسة جيجا هدية.', GROUND) === false);
t('word-number grounded passes (مية جيجا in ground 100)', verifyReply('السعة مية جيجا.', GROUND + '\nباقة: SUPER 100GB | السعة: 100 جيجا') === true);
t('word-number without unit passes', verifyReply('عندك خمسة اختيارات.', GROUND) === true);

/* server guard parity (api/_guard.js must agree with the browser guard) */
const ServerGuard = require(path.join(__dirname, '..', 'vercel-site/api/_guard.js'));
const TIER_GROUND = GROUND +
  '\nباقة: SUPER 140GB | نظام: WE Space | السعر شامل الضريبة: 239.40 جنيه | السعة: 140 جيجا' +
  '\nباقة: WE Gold Home 300 | السعر شامل الضريبة: 383.00 جنيه | السعة: 50 جيجا' +
  '\nباقة: WE Gold Standalone 600 | السعر شامل الضريبة: 752.40 جنيه | السعة: 30 جيجا' +
  '\nباقات WE Space: SUPER 140GB = 239.40 ج/شهر (140 جيجا)؛ SUPER 250GB = 450.30 ج/شهر (250 جيجا)';

/* cross-tier swap inside the same family MUST fail */
t('same-family tier swap fails (SUPER 140 with 450.30)', verifyReply('باقة SUPER 140GB سعرها 450.30 جنيه.', TIER_GROUND) === false);
t('same-family tier quota swap fails (SUPER 140 with 250 جيجا)', verifyReply('باقة SUPER 140GB سعتها 250 جيجا.', TIER_GROUND) === false);
t('same-family correct tier passes (SUPER 140 with 239.40)', verifyReply('باقة SUPER 140GB سعرها 239.40 جنيه.', TIER_GROUND) === true);
t('same-family two tiers in one sentence pass', verifyReply('باقة SUPER 140GB بـ239.40 وباقة SUPER 250GB بـ450.30 جنيه.', TIER_GROUND) === true);
t('same-family Gold Home vs Standalone small unit swap fails (30 جيجا on Home)', verifyReply('باقة WE Gold Home 600 سعتها 30 جيجا.', TIER_GROUND) === false);
t('same-family Gold 300 vs 600 swap fails', verifyReply('باقة WE Gold Home 300 سعرها 751.86 جنيه.', TIER_GROUND) === false);

const PARITY_CASES = [
  'باقة SUPER 250GB سعرها 450.30 جنيه.', 'باقة SUPER 250GB سعرها 499.99 جنيه.',
  'باقة SUPER 250GB سعرها 672.60 جنيه.', 'هتاخد 5 جيجا هدية.', 'هتاخد خمسة جيجا هدية.',
  'عندك 3 خيارات وكلها من البيانات.', 'السعة 999 جيجا.', 'عرض فودافون بـ299.99 جنيه بس.',
  'باقة SUPER 250GB بـ450.30 وباقة MEGA 250GB بـ672.60 جنيه.', 'الباقة دي مناسبة للاستخدام المنزلي.',
  'باقة SUPER 140GB سعرها 450.30 جنيه.', 'باقة SUPER 140GB سعرها 239.40 جنيه.',
  'باقة WE Gold Home 600 سعتها 30 جيجا.', 'باقة WE Gold Home 300 سعرها 751.86 جنيه.'
];
PARITY_CASES.forEach((c, i) => t('guard parity #' + i, ServerGuard.verifyReply(c, TIER_GROUND) === verifyReply(c, TIER_GROUND)));
t('server guard entityOnly: web number passes', ServerGuard.verifyReply('عرض المنافس بـ299.99 جنيه.', GROUND, { entityOnly: true }) === true);
t('server guard entityOnly: wrong-package number fails', ServerGuard.verifyReply('باقة SUPER 250GB سعرها 672.60 جنيه.', GROUND, { entityOnly: true }) === false);
t('server guard entityOnly: same-family cross-tier fails', ServerGuard.verifyReply('باقة SUPER 140GB سعرها 450.30 جنيه.', TIER_GROUND, { entityOnly: true }) === false);
t('server guard entityOnly: invented number on WE package fails', ServerGuard.verifyReply('باقة SUPER 250GB سعرها 499.99 جنيه.', GROUND, { entityOnly: true }) === false);

console.log('guard-test: ' + pass + '/' + (pass + fail) + ' passed');
process.exit(fail ? 1 : 0);
