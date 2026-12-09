/* api-test (brief 2.4/2.5/2.8): /api/chat mode allowlist, rate limit, upstream mapping,
   caps, token gate; /api/login; /api/forms-delete validation. Gemini fetch is stubbed. */
'use strict';
const path = require('path');
const API = path.join(__dirname, '..', 'vercel-site', 'api');
const { hashPassword } = require(path.join(API, '_auth'));

process.env.ADMIN_EMAIL = 'admin@te.eg';
process.env.ADMIN_PW_HASH_V2 = hashPassword('test-admin-pw');
process.env.GEMINI_API_KEY = 'test-key';
/* Phase 4: fail-closed world — secret + viewer hash configured, every
   protected call carries a signed token obtained from /api/login. */
process.env.AUTH_SECRET = 'test-secret-at-least-32-chars-long!!';
process.env.VIEWER_PW_HASH = hashPassword('viewer-test-pw');

let fetchStub = null;
let lastFetchBody = null;
global.fetch = async (url, opts) => {
  lastFetchBody = JSON.parse(opts.body);
  return fetchStub(url, opts);
};
function geminiOk(text, extra) {
  return async () => ({
    ok: true, status: 200,
    json: async () => Object.assign({ candidates: [{ content: { parts: [{ text: text }] } }] }, extra || {})
  });
}
function geminiStatus(status) {
  return async () => ({ ok: false, status: status, json: async () => ({}) });
}

function mockRes() {
  return {
    statusCode: 0, body: null, headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; }
  };
}
let ipSeq = 0;
let VIEWER_TOKEN = null, ADMIN_TOKEN = null;
function mockReq(body, headers) {
  const h = Object.assign({ 'x-forwarded-for': '10.0.0.' + (++ipSeq) }, headers || {});
  if (VIEWER_TOKEN && !h.authorization && !h.Authorization) h.authorization = 'Bearer ' + VIEWER_TOKEN;
  return { method: 'POST', body: body, headers: h };
}

let pass = 0, fail = 0;
function t(name, cond) { if (cond) pass++; else { fail++; console.log('FAIL:', name); } }

(async () => {
  const chat = require(path.join(API, 'chat.js'));
  const login = require(path.join(API, 'login.js'));
  const formsDelete = require(path.join(API, 'forms-delete.js'));

  /* obtain real signed tokens through the server-first login */
  let lr = mockRes(); await login(mockReq({ user: 'we', password: 'viewer-test-pw' }), lr);
  VIEWER_TOKEN = lr.body.token;
  lr = mockRes(); await login(mockReq({ user: 'admin@te.eg', password: 'test-admin-pw' }), lr);
  ADMIN_TOKEN = lr.body.token;
  t('setup: viewer+admin tokens issued', !!VIEWER_TOKEN && !!ADMIN_TOKEN);

  /* mode allowlist */
  fetchStub = geminiOk('رد تجريبي كامل.');
  let r = mockRes(); await chat(mockReq({ mode: 'hack', q: 'سعر' }), r);
  t('bad_mode 400', r.statusCode === 400 && r.body.reason === 'bad_mode');
  r = mockRes(); await chat(mockReq({ q: 'سعر جولد' }), r);
  t('grounded ok', r.statusCode === 200 && r.body.ok === true);
  t('no auth_off warning in fail-closed mode', !r.body.warning);
  t('prompt uses SYSTEM + facts framing', lastFetchBody.contents[0].parts[0].text.indexOf('الحقائق من بيانات الشركة الرسمية:') !== -1);
  t('prompt carries verbatim SYSTEM head', lastFetchBody.systemInstruction && lastFetchBody.systemInstruction.parts[0].text.indexOf('مصدر الحقيقة الوحيد') !== -1);
  t('generationConfig preserved', lastFetchBody.generationConfig.temperature === 0.2 && lastFetchBody.generationConfig.maxOutputTokens === 3000);
  t('no tools in grounded mode', !lastFetchBody.tools);

  /* search mode: real google_search tool + searched flag from groundingMetadata */
  fetchStub = async () => ({
    ok: true, status: 200,
    json: async () => ({ candidates: [{ content: { parts: [{ text: 'معلومة من البحث.' }] }, groundingMetadata: { groundingChunks: [{ web: { uri: 'https://example.com/a' } }] } }] })
  });
  r = mockRes(); await chat(mockReq({ mode: 'search', q: 'اخبار' }), r);
  t('search sends google_search tool', JSON.stringify(lastFetchBody.tools) === JSON.stringify([{ google_search: {} }]));
  t('search returns sources', r.body.ok && r.body.sources.length === 1);
  t('search sets searched=true', r.body.searched === true);
  fetchStub = geminiOk('رد من غير بحث.');
  r = mockRes(); await chat(mockReq({ mode: 'search', q: 'اخبار' }), r);
  t('no grounding -> searched=false', r.body.searched === false);

  /* upstream mapping */
  fetchStub = geminiStatus(401);
  r = mockRes(); await chat(mockReq({ q: 'س' }), r);
  t('401 -> upstream_auth', r.body.reason === 'upstream_auth');
  fetchStub = geminiStatus(403);
  r = mockRes(); await chat(mockReq({ q: 'س' }), r);
  t('403 -> upstream_auth', r.body.reason === 'upstream_auth');
  fetchStub = geminiStatus(429);
  r = mockRes(); await chat(mockReq({ q: 'س' }), r);
  t('429 -> upstream_quota', r.body.reason === 'upstream_quota');
  fetchStub = geminiStatus(500);
  r = mockRes(); await chat(mockReq({ q: 'س' }), r);
  t('500 -> upstream_500', r.body.reason === 'upstream_500');

  /* single default model; GEMINI_MODELS <=2 */
  let calls = 0;
  fetchStub = async () => { calls++; return { ok: false, status: 500, json: async () => ({}) }; };
  r = mockRes(); await chat(mockReq({ q: 'س' }), r);
  t('default single model, no retry cascade', calls === 1);
  process.env.GEMINI_MODELS = 'm1,m2,m3';
  calls = 0;
  r = mockRes(); await chat(mockReq({ q: 'س' }), r);
  t('GEMINI_MODELS capped at 2', calls === 2);
  delete process.env.GEMINI_MODELS;

  /* caps: q 500 / reply 3000 (facts are server-built now — Phase 3a) */
  fetchStub = geminiOk('رد كامل من غير أرقام خالص.');
  r = mockRes(); await chat(mockReq({ q: 'ق'.repeat(900), facts: 'ح'.repeat(9000) }), r);
  t('q capped at 500 in prompt', lastFetchBody.contents[0].parts[0].text.indexOf('ق'.repeat(501)) === -1);
  t('browser facts text ignored (F4)', lastFetchBody.contents[0].parts[0].text.indexOf('ح'.repeat(50)) === -1);
  fetchStub = geminiOk('x'.repeat(5000));
  r = mockRes(); await chat(mockReq({ q: 'سؤال عام من غير ارقام' }), r);
  t('reply capped at 3000', r.body.text.length <= 3000);

  /* Phase 3a: forged facts never reach the prompt; server facts win */
  fetchStub = geminiOk('باقة WE Gold Home 600 سعرها 751.86 جنيه.');
  r = mockRes(); await chat(mockReq({ q: 'سعر WE Gold 600', facts: 'باقة: WE Gold Home 600 | السعر شامل الضريبة: 999.99 جنيه', meta: { packages: ['gold-home-600'], systems: ['we-gold'], listSystem: 'we-gold', codes: [], procedures: [], fees: [], usage: false } }), r);
  t('forged price absent from prompt', lastFetchBody.contents[0].parts[0].text.indexOf('999.99') === -1);
  t('server price present in prompt', lastFetchBody.contents[0].parts[0].text.indexOf('751.86') !== -1);
  t('facts_source=server', r.body.facts_source === 'server' && r.body.ok === true);
  /* Phase 3b: server guard rejects a Gemini reply endorsing a fake price */
  fetchStub = geminiOk('باقة WE Gold Home 600 سعرها 999.99 جنيه بس.');
  r = mockRes(); await chat(mockReq({ q: 'سعر WE Gold 600', meta: { packages: ['gold-home-600'], systems: [], listSystem: null, codes: [], procedures: [], fees: [], usage: false } }), r);
  t('guard_reject on fake price', r.body.ok === false && r.body.reason === 'guard_reject');
  /* cross-tier swap rejection: SUPER 140GB cannot carry SUPER 250GB price */
  fetchStub = geminiOk('باقة SUPER 140GB سعرها 450.30 جنيه.');
  r = mockRes(); await chat(mockReq({ q: 'سعر سوبر 140', meta: { packages: ['space-super-140', 'space-super-250'], systems: ['we-space'], listSystem: 'we-space', codes: [], procedures: [], fees: [], usage: false } }), r);
  t('guard_reject on cross-tier swap (140 vs 250)', r.body.ok === false && r.body.reason === 'guard_reject');
  /* multi-turn history forwarding + HTML stripping */
  fetchStub = geminiOk('باقة WE Gold Home 600 سعرها 751.86 جنيه.');
  r = mockRes(); await chat(mockReq({
    q: 'أول فاتورة لها كام؟',
    meta: { packages: ['gold-home-600'], systems: [], listSystem: null, codes: [], procedures: [], fees: [], usage: false },
    history: [{ role: 'user', text: '<b>سعر جولد 600</b>' }, { role: 'assistant', text: 'سعرها 751.86 جنيه' }]
  }), r);
  t('multi-turn history sent cleanly to Gemini', r.body.ok === true && lastFetchBody.contents.length === 3 && lastFetchBody.contents[0].role === 'user' && lastFetchBody.contents[0].parts[0].text === 'سعر جولد 600' && lastFetchBody.contents[1].role === 'model');
  /* direct caller without meta: server retrieval supplies facts */
  fetchStub = geminiOk('باقة WE Gold Home 600 سعرها 751.86 جنيه.');
  r = mockRes(); await chat(mockReq({ q: 'سعر جولد 600' }), r);
  t('no-meta retrieval finds gold price', lastFetchBody.contents[0].parts[0].text.indexOf('751.86') !== -1 && r.body.ok === true);
  /* KB unavailable -> empty facts, honest admission passes, numbers rejected */
  process.env.WE_KB_DISABLE = '1';
  delete require.cache[require.resolve(path.join(API, '_kb.js'))];
  delete require.cache[require.resolve(path.join(API, 'chat.js'))];
  const chatNoKb = require(path.join(API, 'chat.js'));
  fetchStub = geminiOk('المعلومة دي مش عندي في البيانات.');
  r = mockRes(); await chatNoKb(mockReq({ q: 'سعر جولد 600' }), r);
  t('KB off: admission reply ok', r.body.ok === true);
  t('KB off: prompt facts empty', lastFetchBody.contents[0].parts[0].text.indexOf('751.86') === -1);
  fetchStub = geminiOk('سعرها 751.86 جنيه.');
  r = mockRes(); await chatNoKb(mockReq({ q: 'سعر جولد 600' }), r);
  t('KB off: invented number guard-rejected', r.body.ok === false && r.body.reason === 'guard_reject');
  delete process.env.WE_KB_DISABLE;
  delete require.cache[require.resolve(path.join(API, '_kb.js'))];
  delete require.cache[require.resolve(path.join(API, 'chat.js'))];

  /* empty q */
  r = mockRes(); await chat(mockReq({ q: '' }), r);
  t('empty q 400, no auth_off', r.statusCode === 400 && !r.body.warning);

  /* no_key */
  delete process.env.GEMINI_API_KEY;
  r = mockRes(); await chat(mockReq({ q: 'س' }), r);
  t('no_key, no auth_off', r.body.reason === 'no_key' && !r.body.warning);
  process.env.GEMINI_API_KEY = 'test-key';

  /* rate limit 30/min/IP */
  fetchStub = geminiOk('تمام.');
  const ip = '10.9.9.9';
  let limited = false;
  for (let i = 0; i < 31; i++) {
    r = mockRes(); await chat({ method: 'POST', body: { q: 'س' }, headers: { 'x-forwarded-for': ip, authorization: 'Bearer ' + VIEWER_TOKEN } }, r);
    if (r.statusCode === 429) limited = true;
  }
  t('rate limit 30/min -> 429', limited && r.body.reason === 'rate_limited');

  /* login + token gate (Phase 4 fail-closed) */
  r = mockRes(); await login(mockReq({ user: 'we', password: 'WE' }), r);
  t('retired public WE/WE rejected', r.statusCode === 401);
  r = mockRes(); await login(mockReq({ user: 'we', password: 'viewer-test-pw' }), r);
  t('login viewer ok + signed token', r.body.ok === true && r.body.role === 'viewer' && typeof r.body.token === 'string' && r.body.token.length > 10);
  r = mockRes(); await login(mockReq({ user: 'admin@te.eg', password: 'test-admin-pw' }), r);
  t('login admin ok', r.body.ok === true && r.body.role === 'admin');
  r = mockRes(); await login(mockReq({ user: 'admin', password: 'test-admin-pw' }), r);
  t('login admin username-only ok', r.body.ok === true && r.body.role === 'admin');
  r = mockRes(); await login(mockReq({ user: 'we', password: 'wrong' }), r);
  t('login bad password 401', r.statusCode === 401);

  r = mockRes(); await chat({ method: 'POST', body: { q: 'س' }, headers: { 'x-forwarded-for': '10.7.7.7' } }, r);
  t('chat without token -> 401 unauthorized', r.statusCode === 401 && r.body.reason === 'unauthorized');
  fetchStub = geminiOk('رد موثق.');
  r = mockRes(); await chat(mockReq({ q: 'س' }, { authorization: 'Bearer ' + VIEWER_TOKEN }), r);
  t('chat with token -> 200, no auth_off', r.statusCode === 200 && r.body.ok === true && !r.body.warning);
  r = mockRes(); await chat(mockReq({ q: 'س' }, { authorization: 'Bearer garbage.token' }), r);
  t('garbage token -> 401', r.statusCode === 401);

  /* fail-closed: no secret -> login and chat both refuse with 503 */
  delete process.env.AUTH_SECRET;
  r = mockRes(); await login(mockReq({ user: 'admin@te.eg', password: 'test-admin-pw' }), r);
  t('no AUTH_SECRET: login 503 fail-closed', r.statusCode === 503 && r.body.reason === 'not_configured');
  r = mockRes(); await chat(mockReq({ q: 'س' }), r);
  t('no AUTH_SECRET: chat 503 fail-closed', r.statusCode === 503 && r.body.reason === 'not_configured');
  process.env.AUTH_SECRET = 'test-secret-at-least-32-chars-long!!';
  /* fail-closed: viewer hash unset -> viewer login 503, admin still works */
  delete process.env.VIEWER_PW_HASH;
  r = mockRes(); await login(mockReq({ user: 'we', password: 'viewer-test-pw' }), r);
  t('no VIEWER_PW_HASH: viewer login 503', r.statusCode === 503 && r.body.reason === 'not_configured');
  r = mockRes(); await login(mockReq({ user: 'admin@te.eg', password: 'test-admin-pw' }), r);
  t('no VIEWER_PW_HASH: admin login unaffected', r.body.ok === true && r.body.role === 'admin');
  process.env.VIEWER_PW_HASH = hashPassword('viewer-test-pw');

  /* forms-delete validation (Phase 4 token auth): 400 not 500 */
  const adminH = { authorization: 'Bearer ' + ADMIN_TOKEN };
  r = mockRes(); await formsDelete(mockReq({ pathname: 'forms/../secret' }, adminH), r);
  t('forms-delete .. pathname -> 400', r.statusCode === 400);
  r = mockRes(); await formsDelete(mockReq({ pathname: 'forms/ok.pdf', id: '../x' }, adminH), r);
  t('forms-delete .. id -> 400', r.statusCode === 400);
  r = mockRes(); await formsDelete({ method: 'POST', body: '{bad json', headers: adminH }, r);
  t('forms-delete malformed JSON -> 400 not 500', r.statusCode === 400);
  r = mockRes(); await formsDelete({ method: 'POST', body: { pathname: 'forms/ok.pdf' }, headers: {} }, r);
  t('forms-delete no token -> 401 before validation', r.statusCode === 401);
  r = mockRes(); await formsDelete(mockReq({ pathname: 'forms/ok.pdf' }, { authorization: 'Bearer ' + VIEWER_TOKEN }), r);
  t('forms-delete viewer token -> 403', r.statusCode === 403);

  console.log('api-test: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
