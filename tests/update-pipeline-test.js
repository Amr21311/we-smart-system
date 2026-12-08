/* update-pipeline-test (WE Smart 3.0 Phase 2, deliverables 5+6):
   every approved write bumps kb_version and both /api/data and server
   facts serve the new version; approval-status transitions are
   enforced (Draft is not served until Published); history is retained
   and previous values are restorable; archive never hard-deletes;
   the regression hook runs and exits nonzero on failure. */
'use strict';
const path = require('path');
const fs = require('fs');
const cp = require('child_process');
const API = path.join(__dirname, '..', 'vercel-site', 'api');
const ROOT = path.join(__dirname, '..');
const { hashPassword } = require(path.join(API, '_auth'));

process.env.ADMIN_EMAIL = 'admin@te.eg';
process.env.ADMIN_PW_HASH_V2 = hashPassword('test-admin-pw');
process.env.AUTH_SECRET = 'update-pipeline-test-secret-32-chars-x';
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
let ipSeq = 500;
function req(method, body, headers, query) {
  return { method: method, body: body, query: query || {}, headers: Object.assign({ 'x-forwarded-for': '10.5.0.' + (++ipSeq) }, headers || {}) };
}
function bearer(t) { return { authorization: 'Bearer ' + t }; }

let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra ? '— ' + extra : ''); } }

async function manifestVersion(data, tok) {
  const r = mockRes(); await data(req('GET', null, bearer(tok), { part: 'manifest' }), r);
  return r.body;
}

(async () => {
  const login = require(path.join(API, 'login.js'));
  const data = require(path.join(API, 'data.js'));
  const facts = require(path.join(API, 'fact-overrides.js'));
  const factstore = require(path.join(API, '_factstore.js'));
  const audit = require(path.join(API, '_audit.js'));
  const ratelimit = require(path.join(API, '_ratelimit.js'));
  const KB = require(path.join(API, '_kb.js'));
  factstore._reset(); audit._reset(); ratelimit._reset(); await KB.refreshFactOverrides(true);

  let r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }), r);
  const VT = r.body.token;
  r = mockRes(); await login(req('POST', { user: 'admin@te.eg', password: 'test-admin-pw' }), r);
  const AT = r.body.token;

  const m0 = await manifestVersion(data, VT);
  const v0 = m0.kb_version;
  t('baseline kb_version present', !!v0, String(v0));

  /* approved write → version bump → fresh facts + fresh payload */
  r = mockRes(); await facts(req('POST', { key: 'pkg:gold-home-600:price_incl', value: 770.25, why: 'pipeline_test' }, bearer(AT)), r);
  t('published write ok', r.statusCode === 200 && r.body.ok === true, JSON.stringify(r.body).slice(0, 200));
  const v1 = r.body.kb_version;
  t('kb_version bumped on write', v1 !== v0, v0 + ' -> ' + v1);
  const m1 = await manifestVersion(data, VT);
  t('/api/data manifest serves new version', m1.kb_version === v1);
  t('served text changed (sha differs)', m1.sha256 !== m0.sha256);
  await KB.refreshFactOverrides(true);
  t('server facts fresh after write', KB.factsForRequest('سعر WE Gold 600').includes('770.25'));

  /* Draft write is NOT served */
  r = mockRes(); await facts(req('POST', { key: 'pkg:gold-home-890:price_incl', value: 1200, approval_status: 'Draft', why: 'draft_test' }, bearer(AT)), r);
  t('draft write accepted as Draft', r.statusCode === 200 && r.body.record.approval_status === 'Draft', JSON.stringify(r.body).slice(0, 200));
  const mDraft = await manifestVersion(data, VT);
  t('draft write does not bump served version', mDraft.kb_version === v1, mDraft.kb_version + ' vs ' + v1);
  await KB.refreshFactOverrides(true);
  t('draft value not in server facts', /السعر قبل الخصم شامل الضريبة: 1108\.9/.test(KB.factsForRequest('سعر WE Gold 890')));
  r = mockRes(); await facts(req('GET', null, bearer(VT), { key: 'pkg:gold-home-890:price_incl' }), r);
  t('viewer cannot see Draft record', r.statusCode === 404, String(r.statusCode));
  r = mockRes(); await facts(req('GET', null, bearer(AT), { key: 'pkg:gold-home-890:price_incl' }), r);
  t('admin sees Draft record', r.statusCode === 200 && r.body.record.approval_status === 'Draft');

  /* transitions enforced: Draft→Published direct is illegal */
  r = mockRes(); await facts(req('POST', { action: 'transition', key: 'pkg:gold-home-890:price_incl', to_status: 'Published' }, bearer(AT)), r);
  t('Draft->Published direct -> 400', r.statusCode === 400, String(r.statusCode) + ' ' + JSON.stringify(r.body).slice(0, 160));
  r = mockRes(); await facts(req('POST', { action: 'transition', key: 'pkg:gold-home-890:price_incl', to_status: 'Pending Review' }, bearer(AT)), r);
  t('Draft->Pending Review ok', r.statusCode === 200, String(r.statusCode));
  r = mockRes(); await facts(req('POST', { action: 'transition', key: 'pkg:gold-home-890:price_incl', to_status: 'Verified' }, bearer(AT)), r);
  t('Pending Review->Verified ok', r.statusCode === 200, String(r.statusCode));
  r = mockRes(); await facts(req('POST', { action: 'transition', key: 'pkg:gold-home-890:price_incl', to_status: 'Published' }, bearer(AT)), r);
  t('Verified->Published ok', r.statusCode === 200, String(r.statusCode));
  const v2 = r.body.kb_version;
  t('publish transition bumps kb_version', v2 !== v1, v1 + ' -> ' + v2);
  await KB.refreshFactOverrides(true);
  t('published value now served in facts', /السعر قبل الخصم شامل الضريبة: 1200/.test(KB.factsForRequest('سعر WE Gold 890')));
  r = mockRes(); await facts(req('POST', { action: 'transition', key: 'pkg:gold-home-890:price_incl', to_status: 'Draft' }, bearer(AT)), r);
  t('Published->Draft illegal -> 400', r.statusCode === 400, String(r.statusCode));
  r = mockRes(); await facts(req('POST', { action: 'transition', key: 'pkg:gold-home-890:price_incl', to_status: 'Pending Review' }, bearer(VT)), r);
  t('viewer transition -> 403', r.statusCode === 403, String(r.statusCode));

  /* base-fact approval status via meta records */
  r = mockRes(); await facts(req('POST', { action: 'transition', key: 'pkg:life-375:price', to_status: 'Expired' }, bearer(AT)), r);
  t('base fact Published->Expired via meta record', r.statusCode === 200, String(r.statusCode) + ' ' + JSON.stringify(r.body).slice(0, 160));
  r = mockRes(); await facts(req('POST', { action: 'transition', key: 'pkg:life-375:price', to_status: 'Verified' }, bearer(AT)), r);
  t('base fact Expired->Verified illegal -> 400', r.statusCode === 400, String(r.statusCode));

  /* history + restore */
  r = mockRes(); await facts(req('POST', { key: 'pkg:gold-home-600:price_incl', value: 780, why: 'second_edit' }, bearer(AT)), r);
  t('second edit ok', r.statusCode === 200);
  r = mockRes(); await facts(req('GET', null, bearer(AT), { key: 'pkg:gold-home-600:price_incl' }), r);
  const hist = (r.body.record && r.body.record.history) || [];
  t('history retains previous values', hist.length >= 2, 'history=' + hist.length);
  t('history entry carries old/new + who/when', hist.some(h => h.value === 770.25 && h.by && h.at), JSON.stringify(hist).slice(0, 260));
  const idx770 = hist.findIndex(h => h.value === 770.25);
  r = mockRes(); await facts(req('POST', { action: 'restore', key: 'pkg:gold-home-600:price_incl', history_index: idx770 }, bearer(AT)), r);
  t('restore previous value ok', r.statusCode === 200 && r.body.record.value === 770.25, JSON.stringify(r.body).slice(0, 200));
  await KB.refreshFactOverrides(true);
  t('facts show restored value', KB.factsForRequest('سعر WE Gold 600').includes('770.25'));
  r = mockRes(); await facts(req('POST', { action: 'restore', key: 'pkg:gold-home-600:price_incl', history_index: 999 }, bearer(AT)), r);
  t('restore bad index -> 400', r.statusCode === 400, String(r.statusCode));

  /* archive: value stops serving, record survives (no hard delete) */
  r = mockRes(); await facts(req('DELETE', { key: 'pkg:gold-home-600:price_incl', why: 'archive_test' }, bearer(AT)), r);
  t('archive ok', r.statusCode === 200 && r.body.ok === true, JSON.stringify(r.body).slice(0, 160));
  await KB.refreshFactOverrides(true);
  t('base value back in facts after archive', KB.factsForRequest('سعر WE Gold 600').includes('751.86'));
  r = mockRes(); await facts(req('GET', null, bearer(AT), { key: 'pkg:gold-home-600:price_incl' }), r);
  t('archived record still retrievable (not hard-deleted)', r.statusCode === 200 && r.body.record.approval_status === 'Archived' && (r.body.record.history || []).length >= 2, JSON.stringify(r.body).slice(0, 200));
  r = mockRes(); await facts(req('GET', null, bearer(VT), { key: 'pkg:gold-home-600:price_incl' }), r);
  t('viewer cannot see archived record', r.statusCode === 404, String(r.statusCode));

  /* client cache keying: chunk URLs carry kb_version (static contract) */
  const storeSrc = fs.readFileSync(path.join(ROOT, 'vercel-site/js/store.js'), 'utf8');
  t('client keys chunk URLs by kb_version', storeSrc.includes('&v=') && storeSrc.includes('kb_version'));

  /* regression hook: passes on green suites, fails nonzero on red */
  const okRun = cp.spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'kb-regression.js')], {
    cwd: ROOT, encoding: 'utf8',
    env: Object.assign({}, process.env, { KB_REGRESSION_SUITES: 'tests/gold-prices-test.js,tests/conflict-registry-test.js' })
  });
  t('regression hook exits 0 on green suites', okRun.status === 0, String(okRun.stdout || '').slice(-300));
  const tmpFail = path.join(ROOT, 'tests', '_kb-regression-fail-fixture.js');
  fs.writeFileSync(tmpFail, "'use strict'; console.log('fixture failure'); process.exit(1);\n");
  try {
    const badRun = cp.spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'kb-regression.js')], {
      cwd: ROOT, encoding: 'utf8',
      env: Object.assign({}, process.env, { KB_REGRESSION_SUITES: 'tests/_kb-regression-fail-fixture.js' })
    });
    t('regression hook exits nonzero on failing suite', badRun.status !== 0, 'exit=' + badRun.status);
  } finally {
    fs.unlinkSync(tmpFail);
  }

  console.log('update-pipeline-test: ' + pass + ' pass, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('update-pipeline-test crashed:', e); process.exit(1); });
