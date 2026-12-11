/* Deterministic pipeline + Final Answer Validator (Runtime Integrity
   brief): the composer (Gemini) may phrase but never change the locked
   selection, substitute a product, recompute a staff price, or invent
   a number. Simulated hostile composer replies must be rejected while
   faithful phrasings pass. Also covers the trace store sanitizer.
   Run: node tests/deterministic-test.js */
'use strict';
const fs = require('fs'); const path = require('path'); const ROOT = path.join(__dirname, '..');
const storeMap = {};
global.localStorage = { getItem: k => (k in storeMap ? storeMap[k] : null), setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
const guard = require(path.join(ROOT, 'vercel-site/api/_guard.js'));
const tracestore = require(path.join(ROOT, 'vercel-site/api/_tracestore.js'));

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + extra : ''); }
}
const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

(async () => {
  await S.loadKnowledge();
  const q = 'سعر WE Gold 600 كام قبل وبعد خصم الموظفين';
  const r = Chat.answer(S, q, {});
  const ground = strip(r.html) + '\n' + Chat.factsMeta(S, q, r.ctx || {}).text;

  check('price answer is deterministic-locked', r.deterministic === true && !!r.selection);
  check('lock carries staff table value 452.41', !!(r.selection && r.selection.numbers['452.41']));

  const faithful = 'سعر WE Gold Home 600 قبل الخصم 751.86 ج، وبعد خصم الموظفين 50% السعر 452.41 ج شامل الضريبة.';
  check('faithful composer phrasing accepted (client)', Chat.validateFinal(faithful, r.selection, ground) === true);
  check('faithful composer phrasing accepted (server guard)', guard.verifyReply(faithful, ground) === true);

  const computed = 'سعر WE Gold Home 600 بعد خصم الموظفين 50% يبقى 375.93 ج شامل الضريبة.';
  check('computed staff half rejected (client)', Chat.validateFinal(computed, r.selection, ground) === false);
  check('computed staff half rejected (server guard)', guard.verifyReply(computed, ground) === false);
  const computed2 = 'بعد خصم الموظفين السعر 376.20 ج.';
  check('computed staff half 376.20 rejected (client)', Chat.validateFinal(computed2, r.selection, ground) === false);
  check('computed staff half 376.20 rejected (server guard)', guard.verifyReply(computed2, ground) === false);

  const substituted = 'سعر WE Gold Home 600 هو 751.86 ج، والأفضل للعميل باقة MEGA 250GB بسعر 672.60 ج.';
  check('product substitution rejected (client)', Chat.validateFinal(substituted, r.selection, ground) === false);

  const invented = 'سعر WE Gold Home 600 قبل الخصم 999.99 ج وبعد خصم الموظفين 452.41 ج.';
  check('invented price rejected (client)', Chat.validateFinal(invented, r.selection, ground) === false);
  check('invented price rejected (server guard)', guard.verifyReply(invented, ground) === false);

  /* Duetto name-token price leak (live polish 2026-12-11): the
     composer phrased «WE OneHome Duetto 299: 299.00 ج/شهر» — the
     name token 299 passed as a grounded price. KB truth: دويتو 299
     (telephonet-299) = 263.02 ج/شهر. A decimal money claim must be
     price-grounded in the locked answer, never a name token. */
  const rd = Chat.answer(S, 'سعر دويتو 299', {});
  const gD = strip(rd.html) + '\n' + Chat.factsMeta(S, 'سعر دويتو 299', rd.ctx || {}).text;
  check('Duetto answer carries KB price 263.02', strip(rd.html).includes('263.02'));
  check('Duetto lock priceNumbers exclude name token 299', !!(rd.selection && rd.selection.priceNumbers && rd.selection.priceNumbers['263.02'] && !rd.selection.priceNumbers['299']));
  check('name-token price 299.00 rejected (client)', Chat.validateFinal('WE OneHome Duetto 299: 299.00 ج/شهر شامل الضريبة.', rd.selection, gD) === false);
  check('name-token price 299.00 rejected (server guard)', guard.verifyReply('WE OneHome Duetto 299: 299.00 ج/شهر شامل الضريبة.', gD) === false);
  check('faithful Duetto phrasing accepted (client)', Chat.validateFinal('باقة دويتو 299 سعرها 263.02 ج/شهر شامل الضريبة، وهي موقوفة للاشتراك الجديد.', rd.selection, gD) === true);
  check('faithful Duetto phrasing accepted (server guard)', guard.verifyReply('باقة دويتو 299 سعرها 263.02 ج/شهر شامل الضريبة، وهي موقوفة للاشتراك الجديد.', gD) === true);

  /* superlative lock: composer may not re-rank */
  const rs = Chat.answer(S, 'اغلى نظام فاتوره', {});
  const gS = strip(rs.html) + '\n' + Chat.factsMeta(S, 'اغلى نظام فاتوره', rs.ctx || {}).text;
  const rerank = 'أغلى باقة فاتورة هي WE Gold Standalone 2300 بسعر 2,847.00 ج، وبعد خصم الموظفين 1,697.00 ج.';
  check('superlative faithful phrasing accepted', Chat.validateFinal(rerank, rs.selection, gS) === true);
  const rerankBad = 'أغلى باقة فاتورة هي Indigo Open بسعر 860.00 ج.';
  check('superlative GF re-rank rejected', Chat.validateFinal(rerankBad, rs.selection, gS) === false);

  /* trace store: sanitizer strips secrets + redacts long digit runs */
  const put = await tracestore.put({ requestId: 'req-test-1', question: 'سؤال 01012345678', api_key: 'SHOULD-NOT-STORE', nested: { password: 'x', ok: 1 } });
  check('trace stored', put.ok === true);
  const got = await tracestore.get('req-test-1');
  check('trace secret keys stripped', !!got && !('api_key' in got) && !(got.nested && 'password' in got.nested));
  check('trace digit runs redacted', !!got && String(got.question).includes('[redacted]'));
  const list = await tracestore.list(5);
  check('trace list summaries', Array.isArray(list) && list.some(x => x.requestId === 'req-test-1'));

  console.log('deterministic: ' + pass + ' pass, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})();
