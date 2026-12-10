/* production-qa-security-extra: gaps NOT covered by tests/security-test.js
   (63/63). Covers: chat auth gate, login missing/bad-JSON/method, viewer
   price_accept via /api/audit, real-PDF admin upload accepted (Blob stubbed),
   cross-type magic mismatches, oversize/empty upload, no-token delete,
   unknown-role signed token, per-account lockout isolation, /api/data POST.
   Local harness only — no network, no real credentials. */
'use strict';
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const API = path.join(__dirname, '..', 'vercel-site', 'api');
const { hashPassword } = require(path.join(API, '_auth'));

process.env.ADMIN_EMAIL = 'admin@te.eg';
process.env.ADMIN_PW_HASH_V2 = hashPassword('test-admin-pw');
process.env.AUTH_SECRET = 'security-test-secret-at-least-32-chars';
process.env.VIEWER_PW_HASH = hashPassword('viewer-test-pw');
delete process.env.KV_REST_API_URL;
delete process.env.KV_REST_API_TOKEN;
delete process.env.GEMINI_API_KEY;
delete process.env.WE_GEMINI_KEY;

/* Stub @vercel/blob so a valid admin upload can complete locally. */
const blobStore = new Map();
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === '@vercel/blob') {
    return {
      put: async (pathname, buf) => { blobStore.set(pathname, buf); return { url: 'https://stub.blob/' + pathname, pathname }; },
      del: async (targets) => { (Array.isArray(targets) ? targets : [targets]).forEach((p) => blobStore.delete(p)); },
      list: async () => ({ blobs: [] })
    };
  }
  return origLoad.apply(this, arguments);
};

function mockRes() {
  return {
    statusCode: 0, body: null, headers: {}, sent: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.sent = b; return this; }
  };
}
let ipSeq = 500;
function req(method, body, headers, query) {
  return { method, body, query: query || {}, headers: Object.assign({ 'x-forwarded-for': '10.9.0.' + (++ipSeq) }, headers || {}) };
}
function bearer(t) { return { authorization: 'Bearer ' + t }; }

let pass = 0, fail = 0;
function t(name, cond) { if (cond) pass++; else { fail++; console.log('FAIL:', name); } }

(async () => {
  const login = require(path.join(API, 'login.js'));
  const token = require(path.join(API, '_token.js'));
  const ratelimit = require(path.join(API, '_ratelimit.js'));
  const auditApi = require(path.join(API, 'audit.js'));
  const audit = require(path.join(API, '_audit.js'));
  const data = require(path.join(API, 'data.js'));
  const chat = require(path.join(API, 'chat.js'));
  const formsUpload = require(path.join(API, 'forms-upload.js'));
  const formsDelete = require(path.join(API, 'forms-delete.js'));
  audit._reset(); ratelimit._reset();

  let r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }), r);
  const VT = r.body.token;
  r = mockRes(); await login(req('POST', { user: 'admin@te.eg', password: 'test-admin-pw' }), r);
  const AT = r.body.token;
  t('setup: viewer+admin tokens issued', !!VT && !!AT);

  /* ---- login robustness: missing fields / bad JSON / wrong method ---- */
  r = mockRes(); await login(req('POST', {}), r);
  t('login empty body -> 401 (not 500)', r.statusCode === 401);
  r = mockRes(); await login(req('POST', { user: 'we' }), r);
  t('login missing password -> 401', r.statusCode === 401);
  r = mockRes(); await login(req('POST', { password: 'x' }), r);
  t('login missing user -> 401', r.statusCode === 401);
  r = mockRes(); await login(req('POST', '{not json'), r);
  t('login malformed JSON string -> 400', r.statusCode === 400);
  r = mockRes(); await login(req('GET', null), r);
  t('login GET -> 405', r.statusCode === 405);
  r = mockRes(); await login(req('POST', { user: '  WE  ', password: ' viewer-test-pw ' }), r);
  t('login trims spaces + case-insensitive viewer user', r.statusCode === 200 && r.body.role === 'viewer');

  /* ---- token edge cases beyond security-test ---- */
  const superTok = token.sign('superadmin');
  t('correctly-signed unknown role (superadmin) rejected', token.verify(superTok) === null);
  t('token with 3 segments rejected', token.verify(VT + '.extra') === null);
  t('token with empty signature rejected', token.verify(VT.split('.')[0] + '.') === null);
  t('fromRequest without Bearer prefix -> null', token.fromRequest({ headers: { authorization: VT } }) === null);
  t('fromRequest lowercase bearer accepted', !!token.fromRequest({ headers: { authorization: 'bearer ' + VT } }));

  /* ---- chat auth gate (not in security-test) ---- */
  r = mockRes(); await chat(req('POST', { q: 'سعر WE Gold 600' }), r);
  t('chat without token -> 401', r.statusCode === 401);
  const forgedPayload = Buffer.from('admin.' + (Math.floor(Date.now() / 1000) + 3600)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const forgedSig = crypto.createHmac('sha256', 'attacker-secret-32-chars-long-xxxx').update(forgedPayload).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  r = mockRes(); await chat(req('POST', { q: 'x' }, bearer(forgedPayload + '.' + forgedSig)), r);
  t('chat with forged admin token -> 401', r.statusCode === 401);
  r = mockRes(); await chat(req('POST', { q: 'سعر WE Gold 600' }, bearer(VT)), r);
  t('chat with viewer token passes gate (200 no_key locally, no GEMINI key)', r.statusCode === 200 && r.body.reason === 'no_key');
  r = mockRes(); await chat(req('GET', null, bearer(VT)), r);
  t('chat GET -> 405', r.statusCode === 405);

  /* ---- Phase 9 M6: client audit POST removed (forgeable history) —
     every POST is 405; price_accept is logged server-side at its real
     endpoint (fact-overrides teeg-accept), never via /api/audit ---- */
  r = mockRes(); await auditApi(req('POST', { action: 'price_accept', target: 'gold-home-600' }, bearer(VT)), r);
  t('viewer POST /api/audit -> 403 admin gate (client audit writes removed)', r.statusCode === 403);
  r = mockRes(); await auditApi(req('POST', { action: 'price_accept', target: 'gold-home-600' }, bearer(AT)), r);
  t('admin POST /api/audit -> 405 (no forgeable entries)', r.statusCode === 405);

  /* ---- upload: real PDF accepted (Blob stubbed), cross-type mismatches ---- */
  const pdfB64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF').toString('base64');
  const pngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64');
  const zipB64 = Buffer.from([0x50, 0x4b, 0x03, 0x04, 9, 9, 9, 9]).toString('base64');
  r = mockRes(); await formsUpload(req('POST', { title: 'qa-pdf', filename: 'real.pdf', contentBase64: pdfB64 }, bearer(AT)), r);
  t('admin upload real PDF -> 200 (magic ok, Blob stubbed)', r.statusCode === 200 && r.body.ok === true && blobStore.size >= 1);
  r = mockRes(); await formsUpload(req('POST', { title: 'qa', filename: 'fake.pdf', contentBase64: pngB64 }, bearer(AT)), r);
  t('admin upload PNG bytes as .pdf -> 400', r.statusCode === 400);
  r = mockRes(); await formsUpload(req('POST', { title: 'qa', filename: 'fake.png', contentBase64: pdfB64 }, bearer(AT)), r);
  t('admin upload PDF bytes as .png -> 400', r.statusCode === 400);
  r = mockRes(); await formsUpload(req('POST', { title: 'qa', filename: 'real.png', contentBase64: pngB64 }, bearer(AT)), r);
  t('admin upload real PNG -> 200', r.statusCode === 200);
  r = mockRes(); await formsUpload(req('POST', { title: 'qa', filename: 'real.docx', contentBase64: zipB64 }, bearer(AT)), r);
  t('admin upload real DOCX (ZIP magic) -> 200', r.statusCode === 200);
  r = mockRes(); await formsUpload(req('POST', { title: 'qa', filename: 'empty.pdf', contentBase64: '' }, bearer(AT)), r);
  t('admin upload empty content -> 400', r.statusCode === 400);
  const bigB64 = Buffer.alloc(Math.floor(3.3 * 1024 * 1024), 0x25).toString('base64'); // >3.2MB cap
  r = mockRes(); await formsUpload(req('POST', { title: 'qa', filename: 'big.pdf', contentBase64: bigB64 }, bearer(AT)), r);
  t('admin upload >3.2MB -> 413', r.statusCode === 413);
  r = mockRes(); await formsUpload(req('POST', { title: 'qa', filename: 'real.pdf', contentBase64: pdfB64 }, bearer(VT)), r);
  t('viewer upload real PDF -> 403 (auth before magic)', r.statusCode === 403);

  /* ---- delete: no-token + traversal shapes ---- */
  r = mockRes(); await formsDelete(req('POST', { pathname: 'forms/x.pdf' }), r);
  t('delete without token -> 401', r.statusCode === 401);
  r = mockRes(); await formsDelete(req('POST', { pathname: '../api/login.js' }, bearer(AT)), r);
  t('admin delete traversal pathname -> 400', r.statusCode === 400);
  r = mockRes(); await formsDelete(req('POST', { pathname: 'forms/ok.pdf', id: '../../etc' }, bearer(AT)), r);
  t('admin delete traversal id -> 400', r.statusCode === 400);

  /* ---- /api/data method + admin role also allowed ---- */
  r = mockRes(); await data(req('POST', null, bearer(VT), { part: 'manifest' }), r);
  t('/api/data POST -> 405', r.statusCode === 405);
  r = mockRes(); await data(req('GET', null, bearer(AT), { part: 'manifest' }), r);
  t('/api/data manifest with admin token -> 200', r.statusCode === 200 && r.body.parts.length === 10);

  /* ---- lockout isolation: different account, same IP unaffected ---- */
  ratelimit._reset();
  const sameIp = { 'x-forwarded-for': '10.7.7.7' };
  for (let i = 0; i < 5; i++) { r = mockRes(); await login(req('POST', { user: 'qa-acct-a', password: 'wrong-' + i }, sameIp), r); }
  t('account A 5th failure -> 429', r.statusCode === 429);
  r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }, sameIp), r);
  t('different account same IP still logs in -> 200', r.statusCode === 200);
  r = mockRes(); await login(req('POST', { user: 'qa-acct-a', password: 'whatever' }, sameIp), r);
  t('account A remains locked -> 429 retryAfterSec>0', r.statusCode === 429 && r.body.retryAfterSec > 0);

  console.log('production-qa-security-extra: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
