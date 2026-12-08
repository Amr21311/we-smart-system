/* security-test (Phase 4 security closure): server-first login, signed
   sessions, lockout, authenticated content delivery, admin-only endpoints,
   magic-byte upload validation, audit log, and static-output hygiene.
   Every bypass attempt must be rejected. */
'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const API = path.join(__dirname, '..', 'vercel-site', 'api');
const SITE = path.join(__dirname, '..', 'vercel-site');
const { hashPassword } = require(path.join(API, '_auth'));

process.env.ADMIN_EMAIL = 'admin@te.eg';
process.env.ADMIN_PW_HASH_V2 = hashPassword('test-admin-pw');
process.env.AUTH_SECRET = 'security-test-secret-at-least-32-chars';
process.env.VIEWER_PW_HASH = hashPassword('viewer-test-pw');
delete process.env.KV_REST_API_URL;
delete process.env.KV_REST_API_TOKEN;

function mockRes() {
  return {
    statusCode: 0, body: null, headers: {}, sent: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.sent = b; return this; }
  };
}
let ipSeq = 100;
function req(method, body, headers, query) {
  return { method: method, body: body, query: query || {}, headers: Object.assign({ 'x-forwarded-for': '10.1.0.' + (++ipSeq) }, headers || {}) };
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
  const formsList = require(path.join(API, 'forms-list.js'));
  const formsUpload = require(path.join(API, 'forms-upload.js'));
  const formsDelete = require(path.join(API, 'forms-delete.js'));
  const formsDownload = require(path.join(API, 'forms-download.js'));
  audit._reset(); ratelimit._reset();

  /* ---------- login: correct / wrong / retired default ---------- */
  let r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }), r);
  t('viewer login ok', r.statusCode === 200 && r.body.role === 'viewer' && !!r.body.token);
  const VT = r.body.token;
  r = mockRes(); await login(req('POST', { user: 'admin@te.eg', password: 'test-admin-pw' }), r);
  t('admin login ok', r.statusCode === 200 && r.body.role === 'admin' && !!r.body.token);
  const AT = r.body.token;
  r = mockRes(); await login(req('POST', { user: 'we', password: 'WE' }), r);
  t('retired WE/WE rejected', r.statusCode === 401);
  r = mockRes(); await login(req('POST', { user: 'we', password: 'nope' }), r);
  t('wrong viewer password rejected', r.statusCode === 401);
  r = mockRes(); await login(req('POST', { user: 'admin@te.eg', password: 'viewer-test-pw' }), r);
  t('viewer password does not open admin', r.statusCode === 401);
  r = mockRes(); await login(req('POST', { user: 'nobody', password: 'x' }), r);
  t('unknown user rejected', r.statusCode === 401);

  /* ---------- token forgery / tampering / expiry ---------- */
  t('verify accepts issued viewer token', token.verify(VT) && token.verify(VT).role === 'viewer');
  const parts = VT.split('.');
  const forgedPayload = Buffer.from('admin.' + (Math.floor(Date.now() / 1000) + 3600)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const forged = forgedPayload + '.' + parts[1];
  t('tampered role (viewer->admin, old sig) rejected', token.verify(forged) === null);
  const wrongSecretSig = crypto.createHmac('sha256', 'attacker-secret-32-chars-long-xxxx').update(forgedPayload).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  t('forged HMAC with wrong secret rejected', token.verify(forgedPayload + '.' + wrongSecretSig) === null);
  t('garbage token rejected', token.verify('not.a.token') === null && token.verify('') === null);
  const expired = token.sign('admin', -60);
  t('expired token rejected', token.verify(expired) === null);
  r = mockRes(); await data(req('GET', null, bearer(forged), { part: 'manifest' }), r);
  t('tampered token on /api/data -> 401', r.statusCode === 401);
  r = mockRes(); await data(req('GET', null, bearer(expired), { part: 'manifest' }), r);
  t('expired token on /api/data -> 401', r.statusCode === 401);

  /* ---------- authenticated content delivery ---------- */
  r = mockRes(); await data(req('GET', null, {}, { part: 'manifest' }), r);
  t('/api/data without token -> 401', r.statusCode === 401);
  r = mockRes(); await data(req('GET', null, bearer(VT), { part: 'manifest' }), r);
  t('/api/data manifest with viewer token -> 200, 10 parts', r.statusCode === 200 && r.body.parts.length === 10);
  const manifest = r.body;
  let joined = '';
  for (let i = 0; i < 10; i++) {
    const rr = mockRes(); await data(req('GET', null, bearer(VT), { part: String(i) }), rr);
    t('chunk ' + i + ' length matches manifest', rr.statusCode === 200 && String(rr.sent).length === manifest.parts[i].chars);
    joined += String(rr.sent);
  }
  const K = JSON.parse(joined);
  t('reassembled KB parses: 63 systems', K.systems.length === 63);
  /* Phase 2: the served payload is the provenance-scrubbed employee KB
     plus the unified fact-store overlay — it is no longer byte-identical
     to merged-v4 (that identity WAS the L1 provenance leak). The contract
     now: served text matches its own manifest sha, carries kb_version +
     overlay keys, contains zero provenance markers, and the merged-v4
     base file itself stays untouched. */
  t('reassembled KB sha256 == manifest sha256', crypto.createHash('sha256').update(Buffer.from(joined, 'utf8')).digest('hex') === manifest.sha256);
  t('manifest + payload carry kb_version', !!manifest.kb_version && K.kb_version === manifest.kb_version);
  t('payload carries unified overlay keys', K.admin_layer && typeof K.admin_layer === 'object' && K.num_overrides && typeof K.num_overrides === 'object');
  t('employee payload zero provenance markers', !/"source_page"\s*:/.test(joined) && !/"source_ref"\s*:/.test(joined) && !/صفحة\s*\d/.test(joined) && !/merged-v4/.test(joined));
  t('merged-v4 base file untouched (sha 284e53c7…)', crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, '..', 'data', 'merged-v4.json'))).digest('hex').indexOf('284e53c7') === 0);
  r = mockRes(); await data(req('GET', null, bearer(VT), { part: 'coach' }), r);
  t('coach with token -> 200', r.statusCode === 200 && r.body && Array.isArray(r.body.scenarios));
  r = mockRes(); await data(req('GET', null, bearer(VT), { part: '../../etc' }), r);
  t('bogus part -> 404', r.statusCode === 404);
  r = mockRes(); await data(req('GET', null, bearer(VT), { part: 'blocked' }), r);
  t('redirect target part=blocked -> 404', r.statusCode === 404);

  /* static output hygiene: no public KB files, redirects guard old paths */
  t('vercel-site/data has no systems chunks', !fs.existsSync(path.join(SITE, 'data', 'systems.json.0')) && !fs.existsSync(path.join(SITE, 'data', 'systems.manifest.json')));
  const vj = JSON.parse(fs.readFileSync(path.join(SITE, 'vercel.json'), 'utf8'));
  const redirs = (vj.redirects || []).map(function (x) { return x.source; });
  t('vercel.json redirects /data/* and /forms/*', redirs.indexOf('/data/:path*') !== -1 && redirs.indexOf('/forms/:path*') !== -1);
  const sw = fs.readFileSync(path.join(SITE, 'sw.js'), 'utf8');
  t('SW precaches no data files', sw.indexOf('systems.json') === -1 && sw.indexOf('/data/') === -1);
  t('SW caches /api/data only on 200', sw.indexOf("endsWith('/api/data')") !== -1 && sw.indexOf('r.ok') !== -1);

  /* shipped code contains no default viewer hash / client password compare */
  const clientAuth = fs.readFileSync(path.join(SITE, 'js', 'auth.js'), 'utf8');
  t('client auth.js has no shipped hash', clientAuth.indexOf('aff2f903') === -1 && clientAuth.indexOf('3d975fe9') === -1);
  t('client auth.js has no password comparison', clientAuth.indexOf('hashPassword') === -1 && clientAuth.indexOf('sha256') === -1);
  const serverLogin = fs.readFileSync(path.join(API, 'login.js'), 'utf8');
  t('server login has no default hash fallback', serverLogin.indexOf('aff2f903') === -1 && serverLogin.indexOf('VIEWER_HASH_DEFAULT') === -1);

  /* ---------- forms endpoints authorization ---------- */
  r = mockRes(); await formsList(req('GET', null, {}), r);
  t('forms-list without token -> 401', r.statusCode === 401);
  r = mockRes(); await formsDownload(req('GET', null, {}, { file: 'x.pdf' }), r);
  t('forms-download without token -> 401', r.statusCode === 401);
  r = mockRes(); await formsDownload(req('GET', null, bearer(VT), { file: '../api/login.js' }), r);
  t('forms-download traversal -> 400', r.statusCode === 400);
  const someForm = fs.readdirSync(path.join(SITE, 'forms')).filter(function (f) { return /\.b64\.0$/.test(f); })[0];
  r = mockRes(); await formsDownload(req('GET', null, bearer(VT), { file: someForm }), r);
  t('forms-download builtin part with token -> 200 bytes', r.statusCode === 200 && r.sent && r.sent.length > 0);
  r = mockRes(); await formsDownload(req('GET', null, bearer(VT), { file: 'no-such-form.pdf' }), r);
  t('forms-download missing file -> 404', r.statusCode === 404);

  /* upload: viewer forbidden, magic bytes enforced (admin) */
  const pdfB64 = Buffer.from('%PDF-1.4 fake-pdf-body').toString('base64');
  const exeB64 = Buffer.from('MZ\x90\x00 fake-exe-body').toString('base64');
  r = mockRes(); await formsUpload(req('POST', { title: 'x', filename: 'a.pdf', contentBase64: pdfB64 }, bearer(VT)), r);
  t('upload with viewer token -> 403', r.statusCode === 403);
  r = mockRes(); await formsUpload(req('POST', { title: 'x', filename: 'a.pdf', contentBase64: pdfB64 }, {}), r);
  t('upload without token -> 401', r.statusCode === 401);
  r = mockRes(); await formsUpload(req('POST', { title: 'x', filename: 'evil.pdf', contentBase64: exeB64 }, bearer(AT)), r);
  t('upload EXE renamed .pdf -> 400 magic mismatch', r.statusCode === 400);
  r = mockRes(); await formsUpload(req('POST', { title: 'x', filename: 'a.exe', contentBase64: exeB64 }, bearer(AT)), r);
  t('upload .exe extension -> 400', r.statusCode === 400);
  t('magicOk pdf/png/jpg/zip signatures', formsUpload.magicOk('pdf', Buffer.from('%PDF-')) && formsUpload.magicOk('png', Buffer.from([0x89, 0x50, 0x4e, 0x47])) && formsUpload.magicOk('jpg', Buffer.from([0xff, 0xd8, 0xff, 0x00])) && formsUpload.magicOk('docx', Buffer.from([0x50, 0x4b, 0x03, 0x04])) && !formsUpload.magicOk('pdf', Buffer.from('MZxx')));
  r = mockRes(); await formsDelete(req('POST', { pathname: 'forms/x.pdf' }, bearer(VT)), r);
  t('delete with viewer token -> 403', r.statusCode === 403);

  /* ---------- audit log ---------- */
  r = mockRes(); await auditApi(req('GET', null, bearer(VT)), r);
  t('viewer cannot read audit log -> 403', r.statusCode === 403);
  r = mockRes(); await auditApi(req('GET', null, {}), r);
  t('audit without token -> 401', r.statusCode === 401);
  r = mockRes(); await auditApi(req('POST', { action: 'price_edit', target: 'gold-home-600: price_incl' }, bearer(AT)), r);
  t('admin audit append ok', r.statusCode === 200 && r.body.entry.action === 'price_edit');
  r = mockRes(); await auditApi(req('POST', { action: 'hack_everything', target: 'x' }, bearer(AT)), r);
  t('unknown audit action -> 400', r.statusCode === 400);
  r = mockRes(); await auditApi(req('GET', null, bearer(AT)), r);
  const entries = r.body.entries || [];
  t('admin reads audit log with the new entry', r.statusCode === 200 && entries.some(function (e) { return e.action === 'price_edit' && e.target.indexOf('gold-home-600') !== -1; }));
  t('admin login was audited server-side', entries.some(function (e) { return e.action === 'login' && e.actor === 'admin'; }));
  r = mockRes(); await auditApi(req('POST', { action: 'price_edit', target: 'x' }, bearer(VT)), r);
  t('viewer cannot append audit -> 403', r.statusCode === 403);

  /* ---------- lockout: 6th attempt locked ---------- */
  ratelimit._reset();
  const lockIp = { 'x-forwarded-for': '10.5.5.5' };
  let lastStatus = 0;
  for (let i = 0; i < 5; i++) {
    r = mockRes(); await login(req('POST', { user: 'we', password: 'wrong-' + i }, lockIp), r);
    lastStatus = r.statusCode;
  }
  t('5th failure locks (429)', lastStatus === 429);
  r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }, lockIp), r);
  t('6th attempt (even correct) locked -> 429', r.statusCode === 429 && r.body.reason === 'locked');
  r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }, { 'x-forwarded-for': '10.6.6.6' }), r);
  t('different IP unaffected by lockout', r.statusCode === 200);
  t('ratelimit backend is memory without KV envs (documented)', ratelimit.backend() === 'memory');

  /* ---------- fail-closed configuration ---------- */
  const savedSecret = process.env.AUTH_SECRET;
  delete process.env.AUTH_SECRET;
  r = mockRes(); await login(req('POST', { user: 'admin@te.eg', password: 'test-admin-pw' }), r);
  t('no AUTH_SECRET: login 503 «النظام قيد الإعداد»', r.statusCode === 503 && r.body.error.indexOf('قيد الإعداد') !== -1);
  r = mockRes(); await data(req('GET', null, bearer(VT), { part: 'manifest' }), r);
  t('no AUTH_SECRET: /api/data 503', r.statusCode === 503);
  process.env.AUTH_SECRET = 'short';
  r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }), r);
  t('short AUTH_SECRET (<32): login 503', r.statusCode === 503);
  process.env.AUTH_SECRET = savedSecret;
  delete process.env.VIEWER_PW_HASH;
  r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }), r);
  t('no VIEWER_PW_HASH: viewer 503, never default', r.statusCode === 503);
  process.env.VIEWER_PW_HASH = hashPassword('viewer-test-pw');

  /* ---------- text overrides (universal admin text editing) ---------- */
  const textApi = require(path.join(API, 'text-overrides.js'));
  const textStore = require(path.join(API, '_textstore.js'));
  textStore._reset();
  r = mockRes(); await textApi(req('GET', null, {}), r);
  t('/api/text-overrides GET without token -> 401', r.statusCode === 401);
  r = mockRes(); await textApi(req('GET', null, bearer(VT)), r);
  t('/api/text-overrides GET as viewer -> 200', r.statusCode === 200 && r.body.ok === true);
  r = mockRes(); await textApi(req('POST', { key: 't-sec', text: 'x' }, bearer(VT)), r);
  t('/api/text-overrides viewer POST -> 403', r.statusCode === 403);
  r = mockRes(); await textApi(req('POST', { key: 't-sec', text: 'x' }, bearer(forged)), r);
  t('/api/text-overrides forged-token POST -> 401', r.statusCode === 401);
  r = mockRes(); await textApi(req('POST', { key: 't-sec', text: '<script>alert(1)</script>', size: 2, color: '#5125A8' }, bearer(AT)), r);
  t('/api/text-overrides admin POST ok, size floor 11 enforced', r.statusCode === 200 && r.body.value.size === 11);
  r = mockRes(); await textApi(req('POST', { key: 't-sec2', color: 'javascript:alert(1)' }, bearer(AT)), r);
  t('/api/text-overrides rejects non-color style value -> 400', r.statusCode === 400);
  r = mockRes(); await textApi(req('DELETE', { key: 't-sec' }, bearer(VT)), r);
  t('/api/text-overrides viewer DELETE -> 403', r.statusCode === 403);
  r = mockRes(); await textApi(req('DELETE', { key: 't-sec' }, bearer(AT)), r);
  t('/api/text-overrides admin DELETE ok', r.statusCode === 200 && r.body.removed === true);
  r = mockRes(); await auditApi(req('GET', null, bearer(AT), { limit: '50' }), r);
  /* Phase 2 (L11): text audit targets now carry old→new, and entries
     carry structured old/new/why/kb_version detail */
  t('text override changes land in audit log with old->new', (r.body.entries || []).some(function (e) { return e.action === 'text_override_set' && e.target.indexOf('t-sec ') === 0 && e.target.includes('->') && e.kb_version; }) && (r.body.entries || []).some(function (e) { return e.action === 'text_override_reset' && e.target.indexOf('t-sec ') === 0; }));

  /* ---------- numeric overrides (admin number editing) ---------- */
  const factApiNum = require(path.join(API, 'fact-overrides.js'));
  const numApi = (rq, rs) => factApiNum(Object.assign({}, rq, { query: Object.assign({}, rq.query, { action: 'num' }) }), rs);
  const numStore = require(path.join(API, '_numstore.js'));
  numStore._reset();
  r = mockRes(); await numApi(req('GET', null, {}), r);
  t('/api/num-overrides GET without token -> 401', r.statusCode === 401);
  r = mockRes(); await numApi(req('GET', null, bearer(VT)), r);
  t('/api/num-overrides GET as viewer -> 200', r.statusCode === 200 && r.body.ok === true);
  r = mockRes(); await numApi(req('POST', { key: 'pkg:gold-home-600:price_incl', value: 1 }, bearer(VT)), r);
  t('/api/num-overrides viewer POST -> 403', r.statusCode === 403);
  r = mockRes(); await numApi(req('POST', { key: 'pkg:gold-home-600:price_incl', value: 1 }, bearer(forged)), r);
  t('/api/num-overrides forged-token POST -> 401', r.statusCode === 401);
  r = mockRes(); await numApi(req('POST', { key: 'pkg:gold-home-600:price_incl', value: '751.86; DROP' }, bearer(AT)), r);
  t('/api/num-overrides rejects non-numeric payload -> 400', r.statusCode === 400);
  r = mockRes(); await numApi(req('POST', { key: 'pkg:gold-home-600:price_incl', value: -1 }, bearer(AT)), r);
  t('/api/num-overrides rejects negative -> 400', r.statusCode === 400);
  r = mockRes(); await numApi(req('POST', { key: 'pkg:gold-home-600:price_incl', value: 700 }, bearer(AT)), r);
  t('/api/num-overrides admin POST ok', r.statusCode === 200 && r.body.value.value === 700);
  r = mockRes(); await numApi(req('DELETE', { key: 'pkg:gold-home-600:price_incl' }, bearer(VT)), r);
  t('/api/num-overrides viewer DELETE -> 403', r.statusCode === 403);
  r = mockRes(); await numApi(req('DELETE', { key: 'pkg:gold-home-600:price_incl' }, bearer(AT)), r);
  t('/api/num-overrides admin DELETE ok', r.statusCode === 200 && r.body.removed === true);
  r = mockRes(); await auditApi(req('GET', null, bearer(AT), { limit: '50' }), r);
  t('numeric override changes land in audit log with old->new', (r.body.entries || []).some(function (e) { return e.action === 'num_override_set' && /751\.86 -> 700/.test(e.target || ''); }));

  console.log('security-test: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
