/* fn-consolidation-test (2026-12-09): Vercel Hobby allows max 12
   serverless functions per deployment. Phase 2 reached 13 and the
   production deployment FAILED (exceeded_serverless_functions_per_
   deployment). /api/kb-meta and /api/num-overrides were merged into
   /api/fact-overrides behind vercel.json rewrites (?action=meta/num).
   This test permanently guards: function count <= 11, rewrites present,
   merged routes keep their exact auth gates + responses, and the base
   fact route is unaffected. */
'use strict';
const path = require('path');
const fs = require('fs');
const API = path.join(__dirname, '..', 'vercel-site', 'api');
const SITE = path.join(__dirname, '..', 'vercel-site');
const { hashPassword } = require(path.join(API, '_auth'));

process.env.ADMIN_EMAIL = 'admin@te.eg';
process.env.ADMIN_PW_HASH_V2 = hashPassword('test-admin-pw');
process.env.AUTH_SECRET = 'fn-consolidation-test-secret-0123456789abcdef';
process.env.VIEWER_PW_HASH = hashPassword('viewer-test-pw');
delete process.env.KV_REST_API_URL;
delete process.env.KV_REST_API_TOKEN;
delete process.env.BLOB_READ_WRITE_TOKEN;

function mockRes() {
  return {
    statusCode: 0, body: null, headers: {}, sent: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.sent = b; return this; }
  };
}
let ipSeq = 900;
function req(method, body, headers, query) {
  return { method: method, body: body, query: query || {}, headers: Object.assign({ 'x-forwarded-for': '10.9.0.' + (++ipSeq) }, headers || {}) };
}
function bearer(t) { return { authorization: 'Bearer ' + t }; }

let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra ? '— ' + extra : ''); } }

(async () => {
  /* ---- structure: function budget + rewrites ---- */
  const fns = fs.readdirSync(API).filter(f => f.endsWith('.js') && f.charAt(0) !== '_');
  t('serverless function count <= 11 (Hobby limit 12)', fns.length <= 11, fns.length + ': ' + fns.join(','));
  t('kb-meta.js merged away', !fs.existsSync(path.join(API, 'kb-meta.js')));
  t('num-overrides.js merged away', !fs.existsSync(path.join(API, 'num-overrides.js')));
  const vj = JSON.parse(fs.readFileSync(path.join(SITE, 'vercel.json'), 'utf8'));
  const rw = {};
  (vj.rewrites || []).forEach(r => { rw[r.source] = r.destination; });
  t('rewrite /api/kb-meta -> fact-overrides?action=meta', rw['/api/kb-meta'] === '/api/fact-overrides?action=meta', JSON.stringify(rw));
  t('rewrite /api/num-overrides -> fact-overrides?action=num', rw['/api/num-overrides'] === '/api/fact-overrides?action=num');
  t('rewrite /api/kb-docs -> fact-overrides?action=docs', rw['/api/kb-docs'] === '/api/fact-overrides?action=docs');
  t('rewrite /api/kb-doc-upload -> fact-overrides?action=doc-upload', rw['/api/kb-doc-upload'] === '/api/fact-overrides?action=doc-upload');
  t('rewrite /api/kb-admin -> fact-overrides?action=kb-admin (Phase 4)', rw['/api/kb-admin'] === '/api/fact-overrides?action=kb-admin');
  t('rewrite /api/retrieval -> fact-overrides?action=retrieval (Phase 6)', rw['/api/retrieval'] === '/api/fact-overrides?action=retrieval');
  t('retrieval.js merged away (no new function)', !fs.existsSync(path.join(API, 'retrieval.js')));
  t('rewrite /api/health -> fact-overrides?action=health (Phase 7)', rw['/api/health'] === '/api/fact-overrides?action=health');
  t('rewrite /api/feedback -> fact-overrides?action=feedback (Phase 7)', rw['/api/feedback'] === '/api/fact-overrides?action=feedback');
  t('health.js/feedback.js merged away (no new function)', !fs.existsSync(path.join(API, 'health.js')) && !fs.existsSync(path.join(API, 'feedback.js')));
  t('rewrite /api/backup -> fact-overrides?action=backup (Phase 10)', rw['/api/backup'] === '/api/fact-overrides?action=backup');
  t('rewrite /api/backup-cron -> fact-overrides?action=backup-cron (Phase 10)', rw['/api/backup-cron'] === '/api/fact-overrides?action=backup-cron');
  t('backup.js merged away (no new function)', !fs.existsSync(path.join(API, 'backup.js')));
  const crons = vj.crons || [];
  t('one daily backup cron configured', crons.length === 1 && crons[0].path === '/api/backup-cron' && crons[0].schedule === '0 3 * * *');
  t('security headers intact after vercel.json edit', JSON.stringify(vj).includes('Content-Security-Policy') && JSON.stringify(vj).includes('Strict-Transport-Security'));

  const login = require(path.join(API, 'login.js'));
  const factApi = require(path.join(API, 'fact-overrides.js'));
  const factstore = require(path.join(API, '_factstore.js'));
  const numStore = require(path.join(API, '_numstore.js'));
  const audit = require(path.join(API, '_audit.js'));
  const KB = require(path.join(API, '_kb.js'));
  factstore._reset(); numStore._reset(); audit._reset();
  await KB.refreshFactOverrides(true);

  let r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }), r);
  const VT = r.body.token;
  r = mockRes(); await login(req('POST', { user: 'admin@te.eg', password: 'test-admin-pw' }), r);
  const AT = r.body.token;
  t('tokens issued', !!VT && !!AT);

  /* ---- merged meta route (ex /api/kb-meta) ---- */
  r = mockRes(); await factApi(req('GET', null, {}, { action: 'meta' }), r);
  t('meta unauthenticated -> 401', r.statusCode === 401);
  r = mockRes(); await factApi(req('GET', null, bearer(VT), { action: 'meta' }), r);
  t('meta viewer -> 403', r.statusCode === 403);
  r = mockRes(); await factApi(req('GET', null, bearer('forged.token.value'), { action: 'meta' }), r);
  t('meta forged -> 401', r.statusCode === 401);
  r = mockRes(); await factApi(req('GET', null, bearer(AT), { action: 'meta' }), r);
  t('meta admin -> 200 with facts+registry', r.statusCode === 200 && r.body.ok === true && Array.isArray(r.body.facts) && !!r.body.registry);
  r = mockRes(); await factApi(req('POST', {}, bearer(AT), { action: 'meta' }), r);
  t('meta POST -> 405', r.statusCode === 405);

  /* ---- merged num route (ex /api/num-overrides) ---- */
  r = mockRes(); await factApi(req('GET', null, {}, { action: 'num' }), r);
  t('num GET unauthenticated -> 401', r.statusCode === 401);
  r = mockRes(); await factApi(req('GET', null, bearer(VT), { action: 'num' }), r);
  t('num GET viewer -> 200', r.statusCode === 200 && r.body.ok === true && typeof r.body.overrides === 'object');
  r = mockRes(); await factApi(req('POST', { key: 'pkg:gold-home-600:price_incl', value: 700 }, bearer(VT), { action: 'num' }), r);
  t('num viewer POST -> 403', r.statusCode === 403);
  r = mockRes(); await factApi(req('POST', { key: 'pkg:gold-home-600:price_incl', value: 700 }, bearer('forged.token.value'), { action: 'num' }), r);
  t('num forged POST -> 401', r.statusCode === 401);
  r = mockRes(); await factApi(req('POST', { key: 'pkg:gold-home-600:price_incl', value: 'abc' }, bearer(AT), { action: 'num' }), r);
  t('num rejects non-numeric -> 400', r.statusCode === 400);
  r = mockRes(); await factApi(req('POST', { key: 'pkg:gold-home-600:price_incl', value: 700 }, bearer(AT), { action: 'num' }), r);
  t('num admin POST ok (same response shape)', r.statusCode === 200 && r.body.value.value === 700 && r.body.value.source === factApi.SOURCE_TAG && !!r.body.kb_version);
  r = mockRes(); await factApi(req('GET', null, bearer(VT), { action: 'num' }), r);
  t('num GET reflects the edit', r.statusCode === 200 && r.body.overrides['pkg:gold-home-600:price_incl'] && r.body.overrides['pkg:gold-home-600:price_incl'].value === 700);
  r = mockRes(); await factApi(req('DELETE', { key: 'pkg:gold-home-600:price_incl' }, bearer(VT), { action: 'num' }), r);
  t('num viewer DELETE -> 403', r.statusCode === 403);
  r = mockRes(); await factApi(req('DELETE', { key: 'pkg:gold-home-600:price_incl' }, bearer(AT), { action: 'num' }), r);
  t('num admin DELETE ok', r.statusCode === 200 && r.body.removed === true);
  const entries = await audit.read(50);
  t('num mutations audit-logged old->new', entries.some(e => e.action === 'num_override_set' && /751\.86 -> 700/.test(e.target || '')) && entries.some(e => e.action === 'num_override_reset'));

  /* ---- url-parsed action (rewrite arrives as ?action= in url) ---- */
  r = mockRes(); await factApi({ method: 'GET', body: null, query: {}, url: '/api/fact-overrides?action=meta', headers: { 'x-forwarded-for': '10.9.1.1' } }, r);
  t('url action=meta unauthenticated -> 401 (dispatch works)', r.statusCode === 401);

  /* ---- Phase 4 merged kb-admin route ---- */
  r = mockRes(); await factApi(req('GET', null, {}, { action: 'kb-admin', view: 'counts' }), r);
  t('kb-admin unauthenticated -> 401', r.statusCode === 401);
  r = mockRes(); await factApi(req('GET', null, bearer(VT), { action: 'kb-admin', view: 'counts' }), r);
  t('kb-admin viewer -> 403', r.statusCode === 403);
  r = mockRes(); await factApi(req('POST', { op: 'set-fact', fact_key: 'pkg:nitro-29:price', value: 1, why: 'x' }, bearer(VT), { action: 'kb-admin' }), r);
  t('kb-admin viewer POST -> 403', r.statusCode === 403);
  r = mockRes(); await factApi(req('GET', null, bearer(AT), { action: 'kb-admin', view: 'counts' }), r);
  t('kb-admin admin counts -> 200', r.statusCode === 200 && r.body.ok === true && r.body.counts.facts_total === JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'kb-metadata.json'), 'utf8')).counts.facts); /* dynamic: facts_total grows with KB adoptions (2507 at Phase 7; 2570 after 2026-12-10 metadata regeneration) */

  /* ---- Phase 7 merged health + feedback routes ---- */
  r = mockRes(); await factApi(req('GET', null, {}, { action: 'health', view: 'summary' }), r);
  t('health unauthenticated -> 401', r.statusCode === 401);
  r = mockRes(); await factApi(req('GET', null, bearer(VT), { action: 'health', view: 'summary' }), r);
  t('health viewer -> 403', r.statusCode === 403);
  r = mockRes(); await factApi(req('GET', null, bearer(AT), { action: 'health', view: 'summary' }), r);
  t('health admin -> 200 with score', r.statusCode === 200 && r.body.ok === true && typeof r.body.health.score === 'number');
  r = mockRes(); await factApi(req('POST', { op: 'submit', question: 'سعر جولد 600', answer_excerpt: 'x' }, {}, { action: 'feedback' }), r);
  t('feedback submit unauthenticated -> 401', r.statusCode === 401);
  r = mockRes(); await factApi(req('POST', { op: 'submit', question: 'سعر جولد 600', answer_excerpt: 'x' }, bearer(VT), { action: 'feedback' }), r);
  t('feedback viewer submit -> 200', r.statusCode === 200 && !!r.body.id);
  r = mockRes(); await factApi(req('GET', null, bearer(VT), { action: 'feedback', view: 'list' }), r);
  t('feedback list viewer -> 403', r.statusCode === 403);
  r = mockRes(); await factApi(req('GET', null, bearer(AT), { action: 'feedback', view: 'list' }), r);
  t('feedback list admin -> 200', r.statusCode === 200 && r.body.total >= 1);

  /* ---- base fact route unaffected ---- */
  r = mockRes(); await factApi(req('GET', null, {}, {}), r);
  t('fact GET unauthenticated -> 401', r.statusCode === 401);
  r = mockRes(); await factApi(req('GET', null, bearer(VT), { view: 'layer' }), r);
  t('fact GET viewer layer -> 200', r.statusCode === 200 && r.body.ok === true && !!r.body.admin_layer);
  r = mockRes(); await factApi(req('POST', { key: 'pkg:gold-home-890:price_incl', value: 1000 }, bearer(VT), {}), r);
  t('fact viewer POST -> 403', r.statusCode === 403);
  r = mockRes(); await factApi(req('POST', { key: 'pkg:gold-home-890:price_incl', value: 1000 }, bearer(AT), {}), r);
  t('fact admin POST ok', r.statusCode === 200 && r.body.ok === true);
  r = mockRes(); await factApi(req('DELETE', { key: 'pkg:gold-home-890:price_incl' }, bearer(AT), {}), r);
  t('fact admin DELETE (archive) ok', r.statusCode === 200 && r.body.removed === true);

  console.log('fn-consolidation-test: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('fn-consolidation-test crashed:', e); process.exit(1); });
