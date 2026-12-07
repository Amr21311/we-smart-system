/* api-test (brief 2.4/2.5/2.8): /api/chat mode allowlist, rate limit, upstream mapping,
   caps, token gate; /api/login; /api/forms-delete validation. Gemini fetch is stubbed. */
'use strict';
const path = require('path');
const API = path.join(__dirname, '..', 'vercel-site', 'api');
const { hashPassword } = require(path.join(API, '_auth'));

process.env.ADMIN_EMAIL = 'admin@te.eg';
process.env.ADMIN_PW_HASH_V2 = hashPassword('test-admin-pw');
process.env.GEMINI_API_KEY = 'test-key';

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
function mockReq(body, headers) {
  return { method: 'POST', body: body, headers: Object.assign({ 'x-forwarded-for': '10.0.0.' + (++ipSeq) }, headers || {}) };
}

let pass = 0, fail = 0;
function t(name, cond) { if (cond) pass++; else { fail++; console.log('FAIL:', name); } }

(async () => {
  const chat = require(path.join(API, 'chat.js'));
  const login = require(path.join(API, 'login.js'));
  const formsDelete = require(path.join(API, 'forms-delete.js'));

  /* mode allowlist */
  fetchStub = geminiOk('رد تجريبي كامل.');
  let r = mockRes(); await chat(mockReq({ mode: 'hack', q: 'سعر' }), r);
  t('bad_mode 400', r.statusCode === 400 && r.body.reason === 'bad_mode');
  r = mockRes(); await chat(mockReq({ q: 'سعر جولد' }), r);
  t('grounded ok', r.statusCode === 200 && r.body.ok === true);
  t('auth_off warning when secret unset', r.body.warning === 'auth_off');
  t('prompt uses SYSTEM + facts framing', lastFetchBody.contents[0].parts[0].text.indexOf('الحقائق من بيانات الشركة الرسمية:') !== -1);
  t('prompt carries verbatim SYSTEM head', lastFetchBody.contents[0].parts[0].text.indexOf('مصدر الحقيقة الوحيد') !== -1);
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
  t('empty q 400 + auth_off', r.statusCode === 400 && r.body.warning === 'auth_off');

  /* no_key */
  delete process.env.GEMINI_API_KEY;
  r = mockRes(); await chat(mockReq({ q: 'س' }), r);
  t('no_key + auth_off', r.body.reason === 'no_key' && r.body.warning === 'auth_off');
  process.env.GEMINI_API_KEY = 'test-key';

  /* rate limit 30/min/IP */
  fetchStub = geminiOk('تمام.');
  const ip = '10.9.9.9';
  let limited = false;
  for (let i = 0; i < 31; i++) {
    r = mockRes(); await chat({ method: 'POST', body: { q: 'س' }, headers: { 'x-forwarded-for': ip } }, r);
    if (r.statusCode === 429) limited = true;
  }
  t('rate limit 30/min -> 429', limited && r.body.reason === 'rate_limited');

  /* login + token gate (2.5) */
  r = mockRes(); await login(mockReq({ user: 'we', password: 'WE' }), r);
  t('login viewer ok, token null + auth_off when secret unset', r.body.ok === true && r.body.token === null && r.body.warning === 'auth_off' && r.body.role === 'viewer');
  r = mockRes(); await login(mockReq({ user: 'admin@te.eg', password: 'test-admin-pw' }), r);
  t('login admin ok', r.body.ok === true && r.body.role === 'admin');
  r = mockRes(); await login(mockReq({ user: 'admin', password: 'test-admin-pw' }), r);
  t('login admin username-only ok', r.body.ok === true && r.body.role === 'admin');
  r = mockRes(); await login(mockReq({ user: 'we', password: 'wrong' }), r);
  t('login bad password 401', r.statusCode === 401);

  process.env.AUTH_SECRET = 'test-secret-at-least-16-chars';
  r = mockRes(); await chat(mockReq({ q: 'س' }), r);
  t('secret set: chat without token -> 401 unauthorized', r.statusCode === 401 && r.body.reason === 'unauthorized');
  r = mockRes(); await login(mockReq({ user: 'we', password: 'WE' }), r);
  t('secret set: login issues token', r.body.ok === true && typeof r.body.token === 'string' && r.body.token.length > 10);
  const tok = r.body.token;
  fetchStub = geminiOk('رد موثق.');
  r = mockRes(); await chat(mockReq({ q: 'س' }, { authorization: 'Bearer ' + tok }), r);
  t('secret set: chat with token -> 200, no auth_off', r.statusCode === 200 && r.body.ok === true && !r.body.warning);
  r = mockRes(); await chat(mockReq({ q: 'س' }, { authorization: 'Bearer garbage.token' }), r);
  t('secret set: garbage token -> 401', r.statusCode === 401);
  delete process.env.AUTH_SECRET;

  /* forms-delete validation (2.8): 400 not 500 */
  r = mockRes(); await formsDelete(mockReq({ email: 'admin@te.eg', password: 'test-admin-pw', pathname: 'forms/../secret' }), r);
  t('forms-delete .. pathname -> 400', r.statusCode === 400);
  r = mockRes(); await formsDelete(mockReq({ email: 'admin@te.eg', password: 'test-admin-pw', pathname: 'forms/ok.pdf', id: '../x' }), r);
  t('forms-delete .. id -> 400', r.statusCode === 400);
  r = mockRes(); await formsDelete({ method: 'POST', body: '{bad json', headers: {} }, r);
  t('forms-delete malformed JSON -> 400 not 500', r.statusCode === 400);
  r = mockRes(); await formsDelete(mockReq({ email: 'x', password: 'y', pathname: 'forms/ok.pdf' }), r);
  t('forms-delete bad admin -> 401 before validation', r.statusCode === 401);

  console.log('api-test: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
