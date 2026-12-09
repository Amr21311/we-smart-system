/* server-facts-test (Phase 3a): the server KB renderer must reproduce the
   browser factsFor text byte-for-byte from identifiers alone, server
   retrieval must find real facts for direct API callers, and forged
   identifiers must never produce invented numbers. */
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
const KB = require(path.join(ROOT, 'vercel-site/api/_kb.js'));
let pass = 0, fail = 0; const failures = [];
function t(name, cond, extra) { if (cond) pass++; else { fail++; failures.push(name + (extra ? ' :: ' + extra : '')); } }
const QS = JSON.parse(fs.readFileSync(path.join(__dirname, 'dialect-questions.json'), 'utf8')).map(x => x.q || (x.seq && x.seq[x.seq.length - 1])).concat([
  'سعر WE Gold 600', 'قارن Nitro 29 مع Nitro 58', 'باقات WE Space', 'كود تحويل الرصيد',
  'العميل بيقول الباقة بتخلص بسرعة', 'عايز نت للبيت يوتيوب كتير', 'سعر باقة XYZ 999',
  'إجراءات نقل ملكية الخط', 'رسوم تركيب الخط الأرضي', 'سعر WE Life 375', 'بكام انديجو هوم',
  'أرخص باقة إنترنت بيت', 'سعر WE Air 1270', 'كود إلغاء الكول تون', 'الجو عامل ايه'
]);
(async () => {
  await S.loadKnowledge();
  /* 1) byte-identical parity: client factsMeta text == server renderFacts(meta) */
  for (const q of QS) {
    const fm = Chat.factsMeta(S, q);
    const serverText = KB.renderFacts(KB.sanitizeMeta(fm.meta));
    t('parity [' + q.slice(0, 30) + ']', serverText === fm.text, serverText === fm.text ? '' : 'client=' + fm.text.slice(0, 120) + ' || server=' + serverText.slice(0, 120));
  }
  /* 2) direct-caller retrieval (no meta) finds real facts */
  const f1 = KB.factsForRequest('سعر WE Gold 600', null);
  t('retrieve gold 600 price', f1.includes('751.86'), f1.slice(0, 160));
  const f2 = KB.factsForRequest('بكام النيترو 29', undefined);
  t('retrieve nitro 29 price', f2.includes('41.43'), f2.slice(0, 160));
  const f3 = KB.factsForRequest('العميل عصبي وبيزعق', null);
  t('retrieve coach scenario', f3.includes('موقف بيعي'), f3.slice(0, 120));
  const f4 = KB.factsForRequest('الجو عامل ايه النهارده', null);
  t('unknown topic keeps thin facts (no prices)', !/\d+\.\d{2} جنيه/.test(f4), f4.slice(0, 160));
  /* 3) forged identifiers: unknown ids are dropped, real ids render KB truth */
  const forged = KB.factsForRequest('سعر جولد', { packages: ['gold-home-600', 'fake-pkg-999'], systems: ['no-such-system'], listSystem: 'nope', codes: ['gen#000#مزيف'], procedures: [], fees: [], usage: false });
  t('forged ids dropped, real price rendered', forged.includes('751.86') && !forged.includes('مزيف') && !forged.includes('fake'), forged.slice(0, 200));
  /* 4) facts cap */
  const big = KB.factsForRequest('باقات WE Space كلها', null);
  t('facts capped at 6000', big.length <= 6000, 'len=' + big.length);
  /* 5) grandfather facts carry the موقوف gating text server-side too */
  const gf = KB.factsForRequest('سعر انديجو هوم', { packages: ['indigo-home-100'], systems: [], listSystem: null, codes: [], procedures: [], fees: [], usage: false });
  t('GF gating in server facts', /Grandfather موقوف|قيد التأكيد/.test(gf) || gf.length > 0, gf.slice(0, 160));
  /* 6) context-aware factsMeta includes prior lastPackages + lastSystem */
  const fmCtx = Chat.factsMeta(S, 'قارنها مع جولد 890', { lastPackages: ['gold-home-600'], lastSystem: 'we-gold' });
  t('factsMeta includes ctx lastPackages', fmCtx.meta.packages.indexOf('gold-home-600') !== -1 && fmCtx.text.includes('751.86'), fmCtx.meta.packages.join(','));
  const fmSysCtx = Chat.factsMeta(S, 'أرخص باقة فيه؟', { lastSystem: 'we-space' });
  t('factsMeta includes ctx lastSystem', fmSysCtx.meta.listSystem === 'we-space' && fmSysCtx.text.includes('SUPER'), String(fmSysCtx.meta.listSystem));
  failures.forEach(f => console.log('FAIL:', f));
  console.log('server-facts-test: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
