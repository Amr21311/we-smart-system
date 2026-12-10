/* Runtime-integrity trace capture (2026-12-10 brief): runs the acceptance
   questions through a chat engine module (live bytes or repo build) and
   emits one structured trace per question with every field the brief
   requires. Usage:
     node tests/trace-capture.js <chatModulePath> <label> <outJson>
   The trace records WHERE the answer diverged: loaded engine identity,
   intent slots, resolved selection, prices+sources, Gemini involvement,
   validation result, final text. No secrets are ever recorded. */
'use strict';
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const chatPath = process.argv[2] || path.join(ROOT, 'vercel-site/js/chat.js');
const label = process.argv[3] || 'repo';
const outPath = process.argv[4] || path.join(ROOT, 'RUNTIME-TRACE-' + label + '.json');
const storeMap = {};
global.localStorage = { getItem: k => (k in storeMap ? storeMap[k] : null), setItem: (k, v) => { storeMap[k] = String(v); }, removeItem: k => { delete storeMap[k]; } };
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.resolve(chatPath));
const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const sha = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const QUESTIONS = [
  { id: 'Q1', q: 'اغلى نظام فاتوره', ctx: {} },
  { id: 'Q1-old', q: 'اغلى نظام فاتوره', ctx: { lastSystem: 'indigo-open', lastPackages: ['indigo-open-5'] } },
  { id: 'Q2', q: 'ارخص نظام كارت', ctx: {} },
  { id: 'Q3', q: 'اغلى انترنت منزلى', ctx: {} },
  { id: 'Q4', q: 'عاوز ابيع باقة تيليفونت لعميل', ctx: {} },
  { id: 'Q5', q: 'قارن بين Space SUPER 250 و OneHome SUPER 2400', ctx: {} },
  { id: 'Q6', q: 'سعر باقة WE Ultra Mega 9999 كام', ctx: {} },
  { id: 'Q7', q: 'كود الغاء Nitro X ايه', ctx: {} },
  { id: 'Q8', q: 'ازاى افتح محفظة WE Pay وايه الرسوم', ctx: {} },
  { id: 'Q9', q: 'سعر WE Gold 600 كام قبل وبعد خصم الموظفين', ctx: {} },
  { id: 'Q10', q: 'عاوز باقة انترنت منزلى فى حدود 500 جنيه واحنا 4 افراد بنتفرج فيديو كتير', ctx: {} },
  { id: 'Q11', q: 'عاوز اشترى باقة انترنت منزلى بدون خط ارضى', ctx: {} }
];

(async () => {
  await S.loadKnowledge();
  const kbVersion = (S.state && S.state.K && S.state.K.meta && S.state.K.meta.kb_version) || null;
  const traces = [];
  for (const item of QUESTIONS) {
    const requestId = 'req-' + label + '-' + item.id.toLowerCase() + '-' + crypto.randomBytes(3).toString('hex');
    let U = null;
    try { U = Chat._understand ? Chat._understand(S, item.q, item.q, item.ctx) : null; } catch (e) { U = { error: String(e && e.message || e) }; }
    const r = Chat.answer(S, item.q, JSON.parse(JSON.stringify(item.ctx)));
    const finalText = strip(r.html);
    const selIds = (r.ctx && r.ctx.lastPackages) || [];
    const prices = selIds.map(id => {
      const p = S.getPackage(id); if (!p) return { productId: id, missing: true };
      return {
        productId: id, name: p.name,
        priceIncl: S.priceOf(p), staff50: p.staff50_price_incl != null ? p.staff50_price_incl : null,
        priceType: p.staff50_price_incl != null ? 'regular+staff50' : 'regular',
        source: p.price_confirmed || null, taxInclusion: 'incl. VAT (stored)',
        approvalStatus: p.price_confirmed ? 'confirmed' : 'unconfirmed'
      };
    });
    traces.push({
      requestId, label, questionId: item.id,
      conversationId: 'trace-' + label, sessionId: 'harness',
      frontendBuild: label === 'before' ? 'wesmart-20261210135156 (live sw stamp)' : 'repo build (see sw.js)',
      engineModule: path.basename(chatPath), engineSha256: sha(path.resolve(chatPath)),
      backendBuild: 'n/a (engine harness; live API requires auth)',
      kbVersion, swVersion: label === 'before' ? 'wesmart-20261210135156' : null,
      cacheUsed: label === 'before' ? 'live js/min/chat.js bytes (server-fetched, sha above)' : 'none (repo files)',
      question: item.q, contextIn: item.ctx,
      intent: U ? { intent: U.intent, superlative: U.superlative || null, category: U.category || null, division: U.division || null, billing: U.billing || null, system: U.system || null } : null,
      resolvedSelection: selIds, resolvedSystem: (r.ctx && r.ctx.lastSystem) || null,
      prices,
      gemini: { invoked: !!r.llm, note: r.llm ? 'rule answer flagged llm — composer may rephrase live' : 'not invoked; rule answer is final' },
      validation: { weak: !!r.weak, signals: r._signals || null },
      finalText: finalText.slice(0, 600)
    });
  }
  fs.writeFileSync(outPath, JSON.stringify({ label, capturedAt: new Date().toISOString(), traces }, null, 2));
  console.log('traces:', traces.length, '->', outPath);
  traces.forEach(t => console.log(t.questionId, '|', t.finalText.slice(0, 110)));
})();
