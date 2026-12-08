/* provenance-leak-test (WE Smart 3.0 Phase 2, L1): the employee payload
   carries ZERO internal provenance (source_page/source_ref/page numbers/
   confidence/internal file names). The build-time leak check fails on an
   injected marker. Admin metadata (with source_ref) is served only by
   the admin-gated /api/kb-meta — viewers get 403. */
'use strict';
const path = require('path');
const fs = require('fs');
const API = path.join(__dirname, '..', 'vercel-site', 'api');
const SITE = path.join(__dirname, '..', 'vercel-site');
const ROOT = path.join(__dirname, '..');
const { hashPassword } = require(path.join(API, '_auth'));
const scrub = require(path.join(ROOT, 'scripts', 'kb-scrub.js'));

process.env.ADMIN_EMAIL = 'admin@te.eg';
process.env.ADMIN_PW_HASH_V2 = hashPassword('test-admin-pw');
process.env.AUTH_SECRET = 'provenance-leak-test-secret-32-chars-x';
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
let ipSeq = 300;
function req(method, body, headers, query) {
  return { method: method, body: body, query: query || {}, headers: Object.assign({ 'x-forwarded-for': '10.3.0.' + (++ipSeq) }, headers || {}) };
}
function bearer(t) { return { authorization: 'Bearer ' + t }; }

let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra ? '— ' + extra : ''); } }

function deepHasKey(node, keys) {
  if (Array.isArray(node)) return node.some(n => deepHasKey(n, keys));
  if (!node || typeof node !== 'object') return false;
  return Object.keys(node).some(k => keys[k] || deepHasKey(node[k], keys));
}

(async () => {
  const merged = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'merged-v4.json'), 'utf8'));
  t('base merged-v4 really carries provenance (sanity)', deepHasKey(merged, { source_page: 1 }));

  /* scrub output: zero markers, zero strip keys */
  const meta = require(path.join(API, '_kb-metadata.json'));
  const billingByPkg = {};
  Object.keys(meta.metadata.packages || {}).forEach(function (id) {
    const p = meta.metadata.packages[id];
    if (p && p.billing_group) billingByPkg[id] = p.billing_group;
  });
  const projection = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'conflicts.json'), 'utf8'));
  const scrubbed = scrub.scrubKb(merged, { billingByPkg: billingByPkg, conflicts: projection });
  const scrubbedText = JSON.stringify(scrubbed);
  t('scrubbed payload: findLeaks empty', scrub.findLeaks(scrubbedText).length === 0, scrub.findLeaks(scrubbedText).join(','));
  t('scrubbed payload: no strip keys anywhere', !deepHasKey(scrubbed, scrub.STRIP_KEYS));
  t('scrubbed payload: meta reduced to employee-safe fields', Object.keys(scrubbed.meta).sort().join(',') === 'source,source_note,title,vat_rate', Object.keys(scrubbed.meta).join(','));
  t('scrubbed payload: forms keep page COUNT not refs', (scrubbed.general.forms || []).every(f => f.pages == null || typeof f.pages === 'number'));

  /* leak check fails the build on injected markers */
  let threw = false;
  try { scrub.leakCheck(scrubbedText.slice(0, 500) + '"source_page":36', 'test'); } catch (e) { threw = /PROVENANCE LEAK/.test(e.message); }
  t('leakCheck throws on injected source_page', threw);
  threw = false;
  try { scrub.leakCheck('{"x":"راجع صفحة 36 من المصدر"}', 'test'); } catch (e) { threw = true; }
  t('leakCheck throws on Arabic page-number reference', threw);
  threw = false;
  try { scrub.leakCheck('{"x":"صفحة النظام الرئيسية"}', 'test'); } catch (e) { threw = true; }
  t('leakCheck allows legitimate «صفحة النظام» text', !threw);

  /* build wiring: build.js calls leakCheck for payload + registry */
  const buildSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'build.js'), 'utf8');
  t('build.js leak-checks employee payload', /leakCheck/.test(buildSrc) && buildSrc.includes('_client-kb.json'));
  t('build.js leak-checks text registry', buildSrc.includes('text-registry'));
  t('build.js guards merged-v4 SHA', buildSrc.includes('284e53c74633e35fa3787acad2073eb8a13e3a4d86934b4d86ede5da9abc8a30'));

  /* shipped artifacts are clean */
  const clientKb = fs.readFileSync(path.join(API, '_client-kb.json'), 'utf8');
  t('_client-kb.json zero markers', scrub.findLeaks(clientKb).length === 0, scrub.findLeaks(clientKb).join(','));
  const kbData = fs.readFileSync(path.join(API, '_kb-data.json'), 'utf8');
  t('_kb-data.json zero markers', scrub.findLeaks(kbData).length === 0, scrub.findLeaks(kbData).join(','));
  const textReg = fs.readFileSync(path.join(SITE, 'js', 'text-registry.js'), 'utf8');
  t('text-registry.js zero markers', scrub.findLeaks(textReg).length === 0, scrub.findLeaks(textReg).join(','));

  /* live employee payload + server facts are clean */
  const login = require(path.join(API, 'login.js'));
  const data = require(path.join(API, 'data.js'));
  const factApiMeta = require(path.join(API, 'fact-overrides.js'));
  const kbMeta = (rq, rs) => factApiMeta(Object.assign({}, rq, { query: Object.assign({}, rq.query, { action: 'meta' }) }), rs);
  const factstore = require(path.join(API, '_factstore.js'));
  const KB = require(path.join(API, '_kb.js'));
  factstore._reset(); await KB.refreshFactOverrides(true);
  let r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }), r);
  const VT = r.body.token;
  r = mockRes(); await login(req('POST', { user: 'admin@te.eg', password: 'test-admin-pw' }), r);
  const AT = r.body.token;

  r = mockRes(); await data(req('GET', null, bearer(VT), { part: 'manifest' }), r);
  const manifest = r.body;
  let joined = '';
  for (let i = 0; i < manifest.parts.length; i++) {
    const rr = mockRes(); await data(req('GET', null, bearer(VT), { part: String(i) }), rr);
    joined += String(rr.sent);
  }
  t('/api/data employee payload zero markers', scrub.findLeaks(joined).length === 0, scrub.findLeaks(joined).join(','));

  ['سعر WE Gold 600', 'سعر WE Mix Plus 400', 'باقات الإنترنت المنزلي', 'كود الاستعلام عن الرصيد'].forEach(function (q) {
    const factsText = KB.factsForRequest(q);
    t('server facts clean for «' + q + '»', scrub.findLeaks(factsText).length === 0, scrub.findLeaks(factsText).join(','));
  });

  /* admin metadata is admin-only and DOES carry provenance (internal) */
  r = mockRes(); await kbMeta(req('GET', null, bearer(VT)), r);
  t('kb-meta viewer -> 403', r.statusCode === 403, String(r.statusCode));
  r = mockRes(); await kbMeta(req('GET', null, {}), r);
  t('kb-meta unauthenticated -> 401', r.statusCode === 401, String(r.statusCode));
  r = mockRes(); await kbMeta(req('GET', null, bearer(AT)), r);
  t('kb-meta admin -> 200', r.statusCode === 200 && r.body.ok === true);
  const factsWithRef = (r.body.facts || []).filter(f => f.source_ref);
  t('kb-meta facts carry internal source_ref (admin-only proof)', factsWithRef.length > 0, String(factsWithRef.length));
  const factShape = (r.body.facts || [])[0] || {};
  t('kb-meta facts carry full metadata model', ['source_type', 'source_ref', 'last_reviewed', 'confidence', 'approval_status', 'valid_from', 'valid_to', 'fact_type'].every(k => k in factShape), Object.keys(factShape).join(','));

  console.log('provenance-leak-test: ' + pass + ' pass, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('provenance-leak-test crashed:', e); process.exit(1); });
