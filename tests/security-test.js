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
  t('merged-v4 base file untouched (sha 48efd831…)', crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, '..', 'data', 'merged-v4.json'))).digest('hex').indexOf('48efd831') === 0);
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
  /* Phase 9 M6: client audit POST removed — entries are written only
     server-side at the real endpoints. POST is 405 for admins and
     still 403 for viewers (auth gate runs first). */
  r = mockRes(); await auditApi(req('POST', { action: 'price_edit', target: 'gold-home-600: price_incl' }, bearer(AT)), r);
  t('admin audit POST removed -> 405 (M6)', r.statusCode === 405);
  r = mockRes(); await auditApi(req('POST', { action: 'hack_everything', target: 'x' }, bearer(AT)), r);
  t('forged audit POST -> 405, nothing appended', r.statusCode === 405);
  r = mockRes(); await auditApi(req('GET', null, bearer(AT)), r);
  const entries = r.body.entries || [];
  t('forged entries absent from audit log', !entries.some(function (e) { return e.action === 'price_edit' && e.target.indexOf('gold-home-600') !== -1; }));
  t('admin login was audited server-side', entries.some(function (e) { return e.action === 'login' && e.actor === 'admin'; }));
  t('audit entries carry seq + hash chain (M6)', entries.length > 0 && entries.every(function (e) { return typeof e.seq === 'number' && typeof e.hash === 'string' && e.hash.length === 64; }));
  t('audit chain verifies', audit.verifyChain(entries).ok === true);
  t('audit retention raised to 5000 (M6)', audit.MAX_ENTRIES === 5000);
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

  /* ================= Phase 9 security fixes ================= */
  const factApi = require(path.join(API, 'fact-overrides.js'));
  const factstore = require(path.join(API, '_factstore.js'));
  const docstore = require(path.join(API, '_docstore.js'));
  const storage = require(path.join(API, '_storage.js'));
  const kvmod = require(path.join(API, '_kv.js'));

  /* M4: token v2 (jti) + v1 grace + logout revocation */
  const v2payload = JSON.parse(Buffer.from(VT.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  t('issued token is v2 with jti (M4)', v2payload.v === 2 && typeof v2payload.jti === 'string' && v2payload.jti.length >= 16);
  const v1tok = token.signV1('viewer');
  t('v1 token still verifies during grace (M4)', token.verify(v1tok) && token.verify(v1tok).role === 'viewer' && token.verify(v1tok).v === 1);
  r = mockRes(); await data(req('GET', null, bearer(v1tok), { part: 'manifest' }), r);
  t('v1 token works on /api/data (grace)', r.statusCode === 200);
  r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }), r);
  const VT2 = r.body.token;
  r = mockRes(); await login({ method: 'POST', body: {}, query: { action: 'logout' }, headers: Object.assign({ 'x-forwarded-for': '10.2.0.1' }, bearer(VT2)) }, r);
  t('logout revokes jti (M4)', r.statusCode === 200 && r.body.revoked === true);
  r = mockRes(); await data(req('GET', null, bearer(VT2), { part: 'manifest' }), r);
  t('revoked token -> 401 (M4)', r.statusCode === 401);
  t('revoked token fails verify', token.verify(VT2) === null);
  r = mockRes(); await data(req('GET', null, bearer(VT), { part: 'manifest' }), r);
  t('other session unaffected by revocation', r.statusCode === 200);

  /* H1: production without KV fails closed */
  process.env.VERCEL_ENV = 'production';
  t('prod-no-KV backend unavailable (H1)', factstore.backend() === 'unavailable' && storage.alarm() === true);
  let h1threw = false;
  try { await factstore.setFact('pkg:gold-home-600:price_incl', { value: 1 }, 'admin'); } catch (e) { h1threw = storage.isStorageError(e); }
  t('prod-no-KV fact write refused storage_unavailable (H1)', h1threw);
  r = mockRes(); await textApi(req('POST', { key: 't-h1', text: 'x' }, bearer(AT)), r);
  t('prod-no-KV text write -> 503 storage_unavailable (H1)', r.statusCode === 503 && r.body.reason === 'storage_unavailable');
  await audit.log('admin', 'h1_probe', 'x');
  t('prod-no-KV audit write raises alarm (H1/M6)', audit.alarm().alarm === true);
  r = mockRes(); await data(req('GET', null, bearer(VT), { part: 'manifest' }), r);
  t('prod-no-KV reads still serve base KB (H1)', r.statusCode === 200);
  delete process.env.VERCEL_ENV;
  audit._reset();
  t('non-prod backend returns to memory (H1)', factstore.backend() === 'memory');

  /* H1/M6: /api/health reports backend + alarm */
  r = mockRes(); await factApi._healthHandler(req('GET', null, bearer(AT), {}), r);
  t('health reports storage backend + alarm (H1)', r.statusCode === 200 && r.body.health.storage && r.body.health.storage.backend === 'memory' && r.body.health.storage.alarm === true && 'audit_alarm' in r.body.health.storage);

  /* H2: forms-list never returns raw blob url; random pathname ids */
  const merged = formsList.mergeForms(
    [{ pathname: 'forms/abcdef0123456789aa-form.pdf', url: 'https://store.public.blob.vercel-storage.com/forms/abcdef0123456789aa-form.pdf', size: 10, uploadedAt: '2026-12-09' }],
    [{ id: 'abcdef0123456789aa', pathname: 'forms/abcdef0123456789aa-form.pdf', title: 'نموذج', division: 'GEN' }]);
  t('forms-list merge returns pathname only, no url (H2)', merged.length === 1 && merged[0].pathname.indexOf('forms/') === 0 && !('url' in merged[0]));
  t('upload id has >=12 random chars (H2)', formsUpload.makeId().length >= 12 && formsUpload.makeId() !== formsUpload.makeId());
  t('publicDoc strips blob_url (H2)', !('blob_url' in factApi._publicDoc({ id: 'd1', blob_url: 'https://x.public.blob.vercel-storage.com/kb-docs/d1/a.pdf', upload_nonce_hash: 'h' })));

  /* M5: generalized limiter + per-account global login counter */
  ratelimit._reset();
  let lim = await ratelimit.limit(req('GET', null, { 'x-forwarded-for': '10.3.0.1' }), 'unit-route', 2);
  t('limiter allows under budget (M5)', lim.limited === false);
  await ratelimit.limit(req('GET', null, { 'x-forwarded-for': '10.3.0.1' }), 'unit-route', 2);
  lim = await ratelimit.limit(req('GET', null, { 'x-forwarded-for': '10.3.0.1' }), 'unit-route', 2);
  t('limiter blocks over budget (M5)', lim.limited === true && lim.retryAfterSec > 0);
  ratelimit._reset();
  for (let i = 0; i < 10; i++) await ratelimit.fail('10.4.0.' + i, 'victim@te.eg');
  const gcheck = await ratelimit.check('10.4.9.9', 'victim@te.eg');
  t('global per-account counter spaces rotating-IP attacks (M5)', gcheck.locked === true && gcheck.global === true && gcheck.retryAfterSec > 0 && gcheck.retryAfterSec <= 120);
  ratelimit._reset();

  /* M7/L8: login input caps + CSV formula injection */
  r = mockRes(); await login(req('POST', { user: 'a'.repeat(255), password: 'x' }), r);
  t('login user >254 -> 400 (M7/L8)', r.statusCode === 400);
  r = mockRes(); await login(req('POST', { user: 'we', password: 'x'.repeat(1025) }), r);
  t('login password >1024 -> 400 (L8)', r.statusCode === 400);
  await audit.log('system', 'login_lockout', '=2+5+cmd|calc');
  await audit.log('system', 'login_lockout', ' @SUM(A1:A9)');
  r = mockRes(); await auditApi(req('GET', null, bearer(AT), { format: 'csv' }), r);
  t('audit CSV neutralizes formula cells (M7)', String(r.sent).indexOf("'=2+5") !== -1 && String(r.sent).indexOf("' @SUM") !== -1);
  const healthMod = require(path.join(API, '_health.js'));
  const hcsv = healthMod.toCsv({ generated_at: 'x', kb_version: 'k', score: 1, components: [], facts: {}, packages: {}, conflicts: { oldest_open: [{ id: 'c1', topic: '=HYPERLINK("http://evil")', severity: 'high', age_days: 1 }] }, queue: {}, feedback: {} });
  t('health CSV neutralizes formula cells (M7)', hcsv.indexOf("'=HYPERLINK") !== -1);
  t('viewer logins aggregate-counted (L8)', (await login.viewerLoginCountToday()) >= 1);

  /* L1/L2/L5/L6 */
  t('routeAction malformed % -> empty, no throw (L1)', factApi._routeAction({ query: {}, url: '/api/fact-overrides?action=%E0%A4%A' }) === '');
  t('dateOk rejects impossible dates (L2)', factstore.dateOk('2026-02-30') === false && factstore.dateOk('2026-12-09') === true);
  r = mockRes(); await factApi(req('POST', { key: 'pkg:gold-home-600:price_incl', value: 700, valid_from: '2026-13-01' }, bearer(AT)), r);
  t('main fact POST bad valid_from -> 400 (L2)', r.statusCode === 400 && r.body.reason === 'bad_date');
  r = mockRes(); await factApi(req('POST', { key: 'pkg:gold-home-600:price_incl', value: 700, valid_from: '2027-01-01', valid_to: '2026-01-01' }, bearer(AT)), r);
  t('main fact POST from>to -> 400 (L2)', r.statusCode === 400 && r.body.reason === 'bad_date');
  const kvSrc = fs.readFileSync(path.join(API, '_kv.js'), 'utf8');
  t('KV fetch has 3s AbortSignal timeout (L5)', kvSrc.indexOf('AbortSignal.timeout(3000)') !== -1);
  const kvOff = await kvmod.cmdResult(['GET', 'x']);
  t('kv cmdResult distinguishes disabled (M4/L5)', kvOff.ok === false && kvOff.disabled === true);
  const cd = formsDownload.contentDisposition('نموذج "اختبار".pdf');
  t('Content-Disposition RFC5987 (L6)', cd.indexOf("filename*=UTF-8''") !== -1 && cd.indexOf('filename="___') !== -1 && cd.indexOf('"اختبار"') === -1);

  /* L3/L4/L9: doc nonce single-use + candidate edit caps + audit */
  docstore._reset();
  await docstore.putDoc({ id: 'doc-l3', file_name: 'a.pdf', ext: 'pdf', kind: 'pdf', size: 10, sha256: 'a'.repeat(64), pathname: 'kb-docs/doc-l3/a.pdf', status: 'uploading', uploaded_by: 'admin', created_at: new Date().toISOString(), upload_nonce_hash: crypto.createHash('sha256').update('nonce-l3').digest('hex'), upload_expires_at: Date.now() + 900000 });
  const docL3 = await docstore.getDoc('doc-l3');
  t('nonce wrong value rejected (L3)', (await factApi._consumeDocNonce(docL3, 'wrong')) === false);
  t('nonce correct value consumed (L3)', (await factApi._consumeDocNonce(docL3, 'nonce-l3')) === true);
  const docL3b = await docstore.getDoc('doc-l3');
  t('nonce burned after first use (L3)', docL3b.upload_nonce_hash === null);
  t('nonce replay rejected (L3)', (await factApi._consumeDocNonce(docL3b, 'nonce-l3')) === false);
  const auditEntries1 = await audit.read(50);
  t('doc token issuance audited (L9)', auditEntries1.some(function (e) { return e.action === 'doc_upload_token' && e.target === 'doc-l3'; }));
  await docstore.putCandidates(docL3b, [{ candidate_id: 'cand-l4', type: 'price', value: 100, confidence: 0.9, provenance: {} }]);
  r = mockRes(); await factApi._docsHandler(req('POST', { op: 'update-candidate', candidateId: 'cand-l4', value: { evil: 1 } }, bearer(AT)), r);
  t('update-candidate object edited_value -> 400 (L4)', r.statusCode === 400);
  r = mockRes(); await factApi._docsHandler(req('POST', { op: 'update-candidate', candidateId: 'cand-l4', value: 'x'.repeat(6000) }, bearer(AT)), r);
  t('update-candidate string capped at 5000 (L4)', r.statusCode === 200 && r.body.candidate.edited_value.length === 5000);
  const auditEntries2 = await audit.read(50);
  t('candidate update audited (L9)', auditEntries2.some(function (e) { return e.action === 'doc_candidate_update' && e.target.indexOf('cand-l4') === 0; }));

  /* M1/M2/M8: vendored libraries + CSP */
  const indexHtml = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
  const loaderMatch = indexHtml.match(/src="([^"]*xlsx-loader\.js)"/);
  const xlsxLoader = loaderMatch ? fs.readFileSync(path.join(SITE, loaderMatch[1]), 'utf8') : '';
  t('index lazy-loads vendored SheetJS via SRI loader, no eager tag, no 0.18.5 (M2)', !!loaderMatch && indexHtml.indexOf('src="js/vendor/xlsx.full.min.js"') === -1 && xlsxLoader.indexOf('js/vendor/xlsx.full.min.js') !== -1 && xlsxLoader.indexOf('sha384-EnyY0/GSHQGSxSgMwaIPzSESbqoOLSexfnSMN2AP+39Ckmn92stwABZynq1JyzdT') !== -1 && xlsxLoader.indexOf('WESMARTEnsureXlsx') !== -1 && indexHtml.indexOf('0.18.5') === -1 && xlsxLoader.indexOf('0.18.5') === -1);
  t('docengine awaits lazy SheetJS before parsing (M2)', fs.readFileSync(path.join(SITE, 'js', 'docengine.js'), 'utf8').indexOf('WESMARTEnsureXlsx') !== -1);
  const docengineSrc = fs.readFileSync(path.join(SITE, 'js', 'docengine.js'), 'utf8');
  t('docengine uses pdf.js 4.2.67 vendor ESM + isEvalSupported:false (M1)', docengineSrc.indexOf('js/vendor/pdf.min.mjs') !== -1 && docengineSrc.indexOf('isEvalSupported: false') !== -1 && docengineSrc.indexOf('3.11.174') === -1);
  t('docengine lazy loads carry SRI (M8)', docengineSrc.indexOf("loadScript('js/vendor/jszip.min.js', 'sha384-") !== -1 && docengineSrc.indexOf("loadScript('js/vendor/tesseract.min.js', 'sha384-") !== -1);
  const csp = (vj.headers[0].headers.find(function (h) { return h.key === 'Content-Security-Policy'; }) || {}).value || '';
  t('CSP split style-src + script-src-attr none (M8)', csp.indexOf("style-src-elem 'self'") !== -1 && csp.indexOf("style-src-attr 'unsafe-inline'") !== -1 && csp.indexOf("script-src-attr 'none'") !== -1);
  /* Boot-fix 2026-12-10: M8 originally dropped blob: too, but the app
     executes via a Blob URL (app-loader) — without blob: the browser
     silently blocks the whole app and the site strands on the loading
     card. blob: can only be minted by already-running same-origin
     scripts, so it is restored; cdnjs stays dropped. Guarded by
     tests/boot-resilience-test.js. */
  t('CSP drops cdnjs, keeps blob: for the Blob app loader (M8+boot-fix)', csp.indexOf('cdnjs') === -1 && /script-src[^;]*blob:/.test(csp));
  t('COOP/CORP headers present (L11)', JSON.stringify(vj).indexOf('Cross-Origin-Opener-Policy') !== -1 && JSON.stringify(vj).indexOf('Cross-Origin-Resource-Policy') !== -1);
  const XLSX = require(path.join(SITE, 'js', 'vendor', 'xlsx.full.min.js'));
  t('vendored SheetJS version >= 0.20.3 (M2)', XLSX.version === '0.20.3');
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([['__proto__', 'polluted'], ['a', 'b']]);
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const wbBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const wb2 = XLSX.read(wbBuf, { type: 'buffer' });
  const objRows = XLSX.utils.sheet_to_json(wb2.Sheets[wb2.SheetNames[0]]);
  objRows.forEach(function (row) { Object.assign({}, row); });
  t('crafted __proto__ workbook does not pollute Object.prototype (M2)', ({}).polluted === undefined && Object.prototype.polluted === undefined);
  t('docengine workbook wrapper guards pollution keys (M2)', docengineSrc.indexOf('readWorkbookSafe') !== -1 && docengineSrc.indexOf("'__proto__'") !== -1);

  /* L10: reproducible blob dependency */
  const sitePkg = JSON.parse(fs.readFileSync(path.join(SITE, 'package.json'), 'utf8'));
  t('@vercel/blob pinned to browser major 2.0.1 (L10)', sitePkg.dependencies['@vercel/blob'] === '2.0.1');
  t('vercel-site package-lock.json committed (L10)', fs.existsSync(path.join(SITE, 'package-lock.json')));

  console.log('security-test: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
