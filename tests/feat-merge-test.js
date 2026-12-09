/* feat-merge-test — WE Smart System 3.0 Phase 5 × feat f2f17a5 merge guards.
   Covers the feat behaviors that must survive the merge:
   (1) cross-tier numeric guard (client verifyReply + server _guard parity),
   (2) multi-turn conversation context (factsMeta ctx packages/system,
       server facts ctx compat, chat index invalidation),
   (3) Gemini systemInstruction + history turns, route-mode history context,
   (4) KV-backed chat rate limit with in-memory fallback.
   Phase 5 semantics (KB binding, category filters, calc model) are covered
   by kb-phase5-e2e-test + gold-standard; this suite proves the feat layer
   composes with them. */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const API = path.join(ROOT, 'vercel-site', 'api');

let pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + extra : ''); }
}

/* ---------- (1) cross-tier guard, client + server parity ---------- */
const storeMap = {};
global.localStorage = {
  getItem: k => (k in storeMap ? storeMap[k] : null),
  setItem: (k, v) => { storeMap[k] = String(v); },
  removeItem: k => { delete storeMap[k]; }
};
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = url => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const WEChat = require(path.join(ROOT, 'vercel-site/js/chat.js'));
const SGuard = require(path.join(API, '_guard.js'));

const TIER_GROUND = [
  'باقة: WE Space SUPER 140GB | نظام: WE Space | السعر شامل الضريبة: 296.40 جنيه | السعة: 140 جيجا',
  'باقة: WE Space SUPER 250GB | نظام: WE Space | السعر شامل الضريبة: 450.30 جنيه | السعة: 250 جيجا',
  'باقات WE Space: SUPER 140 = 296.40 ج/شهر (140 جيجا)؛ SUPER 250 = 450.30 ج/شهر (250 جيجا)'
].join('\n');

for (const [label, vr] of [['client', WEChat.verifyReply], ['server', SGuard.verifyReply]]) {
  t(label + ' tier: correct 140 price passes', vr('باقة WE Space SUPER 140GB سعرها 296.40 جنيه.', TIER_GROUND) === true);
  t(label + ' tier: correct 250 price passes', vr('باقة WE Space SUPER 250GB سعرها 450.30 جنيه.', TIER_GROUND) === true);
  t(label + ' tier: 250 price on 140 tier fails', vr('باقة WE Space SUPER 140GB سعرها 450.30 جنيه.', TIER_GROUND) === false);
  t(label + ' tier: 140 price on 250 tier fails', vr('باقة WE Space SUPER 250GB سعرها 296.40 جنيه.', TIER_GROUND) === false);
  t(label + ' tier: both tiers one sentence correct passes', vr('باقة SUPER 140 بـ296.40 وباقة SUPER 250 بـ450.30 جنيه.', TIER_GROUND) === true);
  t(label + ' tier: both tiers swapped fails', vr('باقة SUPER 140 بـ450.30 وباقة SUPER 250 بـ296.40 جنيه.', TIER_GROUND) === false);
  t(label + ' tier: list-line only ground binds segments', vr('باقة SUPER 140 سعرها 450.30 جنيه.', 'باقات WE Space: SUPER 140 = 296.40 ج/شهر (140 جيجا)؛ SUPER 250 = 450.30 ج/شهر (250 جيجا)') === false);
  t(label + ' tier: list-line correct segment passes', vr('باقة SUPER 250 سعرها 450.30 جنيه.', 'باقات WE Space: SUPER 140 = 296.40 ج/شهر (140 جيجا)؛ SUPER 250 = 450.30 ج/شهر (250 جيجا)') === true);
  t(label + ' tier: unit-adjacent small tier number bound', vr('باقة SUPER 140 سعتها 250 جيجا.', TIER_GROUND) === false);
  t(label + ' tier: invented tier price fails', vr('باقة SUPER 140 سعرها 310.50 جنيه.', TIER_GROUND) === false);
}
t('guard parity: client/server agree on tier swap', WEChat.verifyReply('باقة SUPER 140 بـ450.30 وباقة SUPER 250 بـ296.40 جنيه.', TIER_GROUND) === SGuard.verifyReply('باقة SUPER 140 بـ450.30 وباقة SUPER 250 بـ296.40 جنيه.', TIER_GROUND));

/* ---------- (2) multi-turn context: factsMeta ctx + index invalidation ---------- */
(async () => {
  await S.loadKnowledge();

  t('chat exposes invalidateIndex', typeof WEChat.invalidateIndex === 'function');

  const ctx = { lastSystem: 'we-space', lastPackages: ['space-super-250'] };
  const fmCtx = WEChat.factsMeta(S, 'قارنهم ببعض', ctx);
  t('ctx: lastPackages folded into meta.packages', fmCtx.meta.packages.includes('space-super-250'), JSON.stringify(fmCtx.meta.packages));
  t('ctx: facts text carries ctx package price 450.3', /450\.3/.test(fmCtx.text));
  t('ctx: vague follow-up keeps ctx system as listSystem', fmCtx.meta.listSystem === 'we-space', String(fmCtx.meta.listSystem));

  const fmNoCtx = WEChat.factsMeta(S, 'قارنهم ببعض', {});
  t('ctx: without ctx no forced listSystem from context', fmNoCtx.meta.listSystem !== 'we-space' || !fmNoCtx.meta.packages.includes('space-super-250'));

  const fmExplicit = WEChat.factsMeta(S, 'باقات WE Gold فيه إيه؟', ctx);
  t('ctx: explicitly named system beats ctx system', fmExplicit.meta.listSystem === 'we-gold', String(fmExplicit.meta.listSystem));

  /* Phase 5 composition: ctx facts still carry breakdown + source line */
  t('ctx+p5: facts carry first-invoice breakdown', fmCtx.text.includes('أول فاتورة'));
  t('ctx+p5: facts carry Hub-safe source line', fmCtx.text.includes('بيانات الشركة الرسمية'));

  /* server facts ctx compat + parity on the ctx meta */
  const KB = require(path.join(API, '_kb.js'));
  const srvTxt = KB.factsForRequest('قارنهم ببعض', fmCtx.meta, ctx);
  t('server ctx: facts include ctx package', /450\.3/.test(srvTxt));
  t('server ctx: client/server facts byte-identical', srvTxt === fmCtx.text, 'client ' + fmCtx.text.length + ' vs server ' + srvTxt.length);
  const srvTxtNoMetaCtx = KB.factsForRequest('قارنهم ببعض', { packages: [], systems: [], listSystem: null, codes: [], procedures: [], fees: [], usage: false }, ctx);
  t('server ctx: ctx-only call appends ctx package', /450\.3/.test(srvTxtNoMetaCtx));

  /* index invalidation: after invalidate, factsMeta rebuilds identically */
  WEChat.invalidateIndex();
  const fmAfter = WEChat.factsMeta(S, 'قارنهم ببعض', ctx);
  t('invalidateIndex: facts rebuild identical', fmAfter.text === fmCtx.text);

  /* ---------- (3)+(4) api/chat: systemInstruction, history, KV rate limit ---------- */
  const { hashPassword } = require(path.join(API, '_auth'));
  process.env.ADMIN_EMAIL = 'admin@te.eg';
  process.env.ADMIN_PW_HASH_V2 = hashPassword('test-admin-pw');
  process.env.GEMINI_API_KEY = 'test-gemini-key';
  process.env.AUTH_SECRET = 'test-auth-secret-at-least-32-chars-long!!';
  process.env.VIEWER_PW_HASH = hashPassword('viewer-test-pw');
  delete process.env.KV_REST_API_URL; delete process.env.KV_REST_API_TOKEN;

  let lastBody = null, geminiCalls = 0;
  const kvCounters = {};
  global.fetch = async (url, opts) => {
    const u = String(url);
    if (u === 'https://kv.test') {
      const args = JSON.parse(opts.body);
      if (args[0] === 'INCR') { kvCounters[args[1]] = (kvCounters[args[1]] || 0) + 1; return { ok: true, json: async () => ({ result: kvCounters[args[1]] }) }; }
      if (args[0] === 'EXPIRE') return { ok: true, json: async () => ({ result: 1 }) };
      return { ok: true, json: async () => ({ result: null }) };
    }
    geminiCalls++;
    lastBody = JSON.parse(opts.body);
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'باقة WE Gold Home 600 سعرها 751.86 جنيه شامل الضريبة.' }] } }] }) };
  };

  function mockRes() {
    return { statusCode: 0, body: null, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  }
  const login = require(path.join(API, 'login.js'));
  let lr = mockRes();
  await login({ method: 'POST', body: { user: 'we', password: 'viewer-test-pw' }, headers: { 'x-forwarded-for': '10.9.9.1' } }, lr);
  const TOKEN = lr.body && lr.body.token;
  t('login token for chat tests', !!TOKEN);

  delete require.cache[require.resolve(path.join(API, 'chat.js'))];
  const chat = require(path.join(API, 'chat.js'));
  const req = (body, ip) => ({ method: 'POST', body, headers: { 'x-forwarded-for': ip, authorization: 'Bearer ' + TOKEN } });

  const HIST = [
    { role: 'user', text: 'سعر WE Gold 600 كام؟' },
    { role: 'assistant', text: 'باقة WE Gold Home 600 سعرها 751.86 جنيه.' },
    { role: 'user', text: 'طب وبعد خصم الموظفين؟' }
  ];
  let r = mockRes();
  await chat(req({ q: 'وبعد خصم الموظفين؟', history: HIST, meta: { packages: ['gold-home-600'], systems: ['we-gold'], listSystem: 'we-gold', codes: [], procedures: [], fees: [], usage: false } }, '10.9.9.2'), r);
  t('grounded: ok reply', r.body && r.body.ok === true, JSON.stringify(r.body).slice(0, 160));
  t('grounded: systemInstruction carries SYSTEM rules', !!(lastBody && lastBody.systemInstruction && /مصدر الحقيقة الوحيد/.test(lastBody.systemInstruction.parts[0].text)));
  t('grounded: SYSTEM not duplicated inside user prompt', !/مصدر الحقيقة الوحيد/.test(lastBody.contents[lastBody.contents.length - 1].parts[0].text));
  t('grounded: history turns precede final user turn', lastBody.contents.length === HIST.length + 1 && lastBody.contents[0].role === 'user' && lastBody.contents[1].role === 'model' && lastBody.contents[3].role === 'user');
  t('grounded: final turn carries server facts', /751\.86/.test(lastBody.contents[3].parts[0].text));

  r = mockRes();
  await chat(req({ q: 'سعر جولد 600', history: Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: 'دور رقم ' + i + ' ' + 'x'.repeat(400) })) }, '10.9.9.3'), r);
  t('history: capped at 8 turns + final', lastBody.contents.length === 9, String(lastBody.contents.length));
  t('history: turn text capped at 300 chars', lastBody.contents[0].parts[0].text.length <= 300);

  r = mockRes();
  await chat(req({ mode: 'route', q: 'طب الأرخص؟', history: HIST }, '10.9.9.4'), r);
  t('route: prompt carries conversation context', /سياق المحادثة الأخيرة/.test(lastBody.contents[lastBody.contents.length - 1].parts[0].text) && /WE Gold 600/.test(lastBody.contents[lastBody.contents.length - 1].parts[0].text));
  t('route: no systemInstruction on classifier', !lastBody.systemInstruction);
  t('route: history not duplicated as turns', lastBody.contents.length === 1);

  /* KV rate limit: shared counter via KV REST, 31st request in the minute -> 429.
     Phase 8 flake hardening: the limiter buckets by Math.floor(Date.now()/60000),
     so 35 sequential requests straddling a minute boundary reset the counter and
     flake under load. Pin Date.now for both rate-limit loops (token was minted
     above with a 12h expiry, so the pinned instant stays valid). */
  process.env.KV_REST_API_URL = 'https://kv.test';
  process.env.KV_REST_API_TOKEN = 'kv-test-token';
  const realNow = Date.now; const pinnedNow = realNow(); Date.now = () => pinnedNow;
  geminiCalls = 0;
  let limited = false, limitedBody = null;
  for (let i = 0; i < 35; i++) {
    r = mockRes();
    await chat(req({ q: 'سعر جولد 600' }, '10.9.9.5'), r);
    if (r.statusCode === 429) { limited = true; limitedBody = r.body; break; }
  }
  t('kv rate limit: 429 after 30/min', limited && limitedBody && limitedBody.reason === 'rate_limited');
  t('kv rate limit: KV counter was used', Object.keys(kvCounters).some(k => k.indexOf('rl:chat:10.9.9.5:') === 0));
  t('kv rate limit: limited request never reaches Gemini', geminiCalls === 30, String(geminiCalls));

  /* KV disabled again -> in-memory fallback still limits a fresh IP */
  delete process.env.KV_REST_API_URL; delete process.env.KV_REST_API_TOKEN;
  limited = false;
  for (let i = 0; i < 35; i++) {
    r = mockRes();
    await chat(req({ q: 'سعر جولد 600' }, '10.9.9.6'), r);
    if (r.statusCode === 429) { limited = true; break; }
  }
  t('memory fallback rate limit: 429 after 30/min', limited);
  Date.now = realNow;

  console.log('\nfeat-merge-test: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
