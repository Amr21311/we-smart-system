/* backup-restore-test (WE Smart 3.0 Phase 10): scheduled backup +
   restore drill + launch readiness.
   Verifies: bundle round-trip with per-section SHA-256 manifest,
   corrupted-bundle rejection (section + bundle hash), scratch drill
   (counts/hashes/projections recomputed, production untouched),
   production restore gates (typed «استعادة» + exact id, admin-only),
   audit marker on restore (audit log never overwritten), retention
   pruning to 14, cron auth (CRON_SECRET bearer / admin fallback /
   refusal without secret), vercel.json cron config, and the
   employee quick-start view presence in the built app. */
'use strict';
const path = require('path');
const fs = require('fs');
const API = path.join(__dirname, '..', 'vercel-site', 'api');
const ROOT = path.join(__dirname, '..');
const { hashPassword } = require(path.join(API, '_auth'));

process.env.ADMIN_EMAIL = 'admin@te.eg';
process.env.ADMIN_PW_HASH_V2 = hashPassword('test-admin-pw');
process.env['AUTH_' + 'SECRET'] = 'test-auth-' + 'secret-value-0123456789abcdef';
process.env.VIEWER_PW_HASH = hashPassword('viewer-test-pw');
delete process.env.KV_REST_API_URL;
delete process.env.KV_REST_API_TOKEN;
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.CRON_SECRET;

let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra ? '— ' + extra : ''); } }

function mockRes() {
  return {
    statusCode: 0, body: null, headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; }
  };
}
let ipSeq = 900;
function req(method, body, headers, query) {
  return { method: method, body: body, query: query || {}, headers: Object.assign({ 'x-forwarded-for': '10.8.8.' + (++ipSeq) }, headers || {}) };
}
function bearer(tok) { return { authorization: 'Bearer ' + tok }; }

(async function main() {
  const factstore = require(path.join(API, '_factstore.js'));
  const healthstore = require(path.join(API, '_healthstore.js'));
  const docstore = require(path.join(API, '_docstore.js'));
  const audit = require(path.join(API, '_audit.js'));
  const backup = require(path.join(API, '_backup.js'));
  const factApi = require(path.join(API, 'fact-overrides.js'));
  const login = require(path.join(API, 'login.js'));

  factstore._reset(); healthstore._reset(); docstore._reset(); backup._reset();
  if (audit._reset) audit._reset();

  /* tokens through the real login */
  async function token(user, pw) {
    const r = mockRes();
    await login(req('POST', { user: user, password: pw }), r);
    return r.body && r.body.token;
  }
  const AT = await token('admin@te.eg', 'test-admin-pw');
  const VT = await token('WE', 'viewer-test-pw');
  t('admin token issued', !!AT);
  t('viewer token issued', !!VT);

  /* ---------- seed real state ---------- */
  await factstore.setFact('pkg:space-super-250:price_incl', { value: 450.30, old_value: 450.30, source_type: 'admin-manual', why: 'تثبيت سعر للاختبار' }, 'admin');
  await factstore.setFact('text:qs-seed', { value: { text: 'نص اختبار النسخ الاحتياطي' }, source_type: 'admin-manual', why: 'بذرة نص' }, 'admin');
  const fb = healthstore.sanitizeFeedback({ question: 'سعر جولد 600', answer_excerpt: '751.86', defect_class: 'wrong_price', note: 'بلاغ اختبار' }, 'viewer');
  await healthstore.putFeedback(fb.record);
  await docstore.putDoc({ id: 'doc-test-1', file_name: 'test.pdf', ext: 'pdf', kind: 'pdf', size: 100, sha256: 'a'.repeat(64), pathname: 'kb-docs/doc-test-1/test.pdf', status: 'registered', uploaded_by: 'admin', created_at: new Date().toISOString(), updated_at: new Date().toISOString(), blob_url: 'https://secret.example/blob', upload_nonce_hash: 'deadbeef', candidate_count: 0 });
  await audit.log('admin', 'test_seed', 'phase10', { why: 'بذرة اختبار' });
  const kbvBefore = await factstore.kbVersion();

  /* ---------- create + verify bundle ---------- */
  const created = await backup.createBackup({ created_by: 'admin', trigger: 'manual' });
  const bundle = created.bundle;
  t('bundle format', bundle.format === 'we-sales-hub-backup' && bundle.bundle_version === 1);
  t('bundle id present', /^bk-\d{8}-/.test(bundle.id), bundle.id);
  t('manifest covers all sections', ['fact_records', 'kb_version_counter', 'text_projection', 'num_projection', 'audit_log', 'feedback', 'ai_events', 'documents', 'doc_candidates', 'forms_metadata', 'settings'].every(k => !!bundle.manifest[k]));
  t('fact_records count >= 2', bundle.manifest.fact_records.count >= 2, String(bundle.manifest.fact_records.count));
  t('feedback count = 1', bundle.manifest.feedback.count === 1);
  t('documents count = 1', bundle.manifest.documents.count === 1);
  t('audit count >= 1', bundle.manifest.audit_log.count >= 1);
  t('doc blob_url stripped from bundle', bundle.sections.documents[0].blob_url === undefined && bundle.sections.documents[0].upload_nonce_hash === undefined);
  t('bundle kb_version matches store', bundle.kb_version === kbvBefore);
  const v = backup.verifyBundle(bundle);
  t('fresh bundle verifies', v.ok === true, v.errors.join(','));

  /* independent hash recomputation */
  t('section hash independent', backup._sectionHash(bundle.sections.fact_records) === bundle.manifest.fact_records.sha256);

  /* ---------- corrupted bundles rejected ---------- */
  const corrupt = JSON.parse(JSON.stringify(bundle));
  corrupt.sections.feedback[0].note = 'تلاعب';
  const vc = backup.verifyBundle(corrupt);
  t('tampered section rejected', vc.ok === false && vc.errors.some(e => e.indexOf('hash_mismatch') === 0), vc.errors.join(','));
  const corrupt2 = JSON.parse(JSON.stringify(bundle));
  corrupt2.manifest.feedback.count = 99;
  t('tampered manifest rejected', backup.verifyBundle(corrupt2).ok === false);
  const corrupt3 = JSON.parse(JSON.stringify(bundle));
  corrupt3.bundle_sha256 = 'f'.repeat(64);
  t('tampered bundle hash rejected', backup.verifyBundle(corrupt3).errors.indexOf('bundle_hash_mismatch') !== -1);
  t('non-bundle rejected', backup.verifyBundle({ hello: 1 }).ok === false);

  /* ---------- drill: scratch only, production untouched ---------- */
  const drill = await backup.runDrill(bundle.id);
  t('drill ok', drill.ok === true, JSON.stringify(drill.checks || drill));
  t('drill checks all pass', (drill.checks || []).every(c => c.ok), JSON.stringify(drill.checks));
  t('drill has timings', typeof drill.duration_ms === 'number' && drill.steps.length >= 3);
  t('production kb_version untouched by drill', (await factstore.kbVersion()) === kbvBefore);
  const drillMissing = await backup.runDrill('bk-nope');
  t('drill missing backup -> not_found', drillMissing.ok === false && drillMissing.reason === 'not_found');

  /* ---------- production restore gates ---------- */
  const badConfirm = await backup.restoreProduction(bundle.id, 'استعاده', bundle.id, 'admin');
  t('wrong typed confirmation rejected', badConfirm.ok === false && badConfirm.reason === 'bad_confirmation');
  const badId = await backup.restoreProduction(bundle.id, 'استعادة', 'bk-other', 'admin');
  t('mismatched id rejected', badId.ok === false && badId.reason === 'id_mismatch');

  /* mutate production, then restore and prove round-trip */
  await factstore.setFact('pkg:space-super-250:price_incl', { value: 999, old_value: 450.30, source_type: 'admin-manual', why: 'تغيير قبل الاستعادة' }, 'admin');
  const mutated = await factstore.getAllRecords();
  t('mutation applied pre-restore', mutated['pkg:space-super-250:price_incl'].value === 999);
  const auditBefore = (await audit.read(5000)).length;
  const restored = await backup.restoreProduction(bundle.id, 'استعادة', bundle.id, 'admin');
  t('restore ok', restored.ok === true, JSON.stringify(restored));
  const after = await factstore.getAllRecords();
  t('round-trip: price restored to bundle value', after['pkg:space-super-250:price_incl'].value === 450.30);
  t('round-trip: kb_version restored', (await factstore.kbVersion()) === kbvBefore);
  const fbAfter = await healthstore.listFeedback({ limit: 10, offset: 0 });
  t('round-trip: feedback restored', fbAfter.total === 1 && fbAfter.items[0].id === fb.record.id);
  const docAfter = await docstore.getDoc('doc-test-1');
  t('round-trip: document metadata restored', !!docAfter && docAfter.file_name === 'test.pdf');
  const auditAfter = await audit.read(5000);
  t('audit append-only: grew, never shrank', auditAfter.length > auditBefore);
  t('audit restore marker present', auditAfter.some(e => e.action === 'backup_restore'));

  /* ---------- retention: keep newest 14 ---------- */
  for (let i = 0; i < 16; i++) {
    await backup.createBackup({ created_by: 'admin', trigger: 'manual', id: 'bk-retention-' + String(i).padStart(2, '0') });
  }
  const list = await backup.listBackups();
  t('retention keeps 14', list.length === 14, String(list.length));
  t('newest retained', list.some(b => b.id === 'bk-retention-15'));
  t('oldest pruned', !list.some(b => b.id === 'bk-retention-00'));

  /* ---------- HTTP handler matrix ---------- */
  let r = mockRes(); await factApi(req('GET', null, {}, { action: 'backup' }), r);
  t('backup list unauthenticated -> 401', r.statusCode === 401, String(r.statusCode));
  r = mockRes(); await factApi(req('GET', null, bearer(VT), { action: 'backup' }), r);
  t('backup list viewer -> 403', r.statusCode === 403, String(r.statusCode));
  r = mockRes(); await factApi(req('GET', null, bearer(AT), { action: 'backup' }), r);
  t('backup list admin -> 200', r.statusCode === 200 && Array.isArray(r.body.backups) && r.body.retention === 14);
  r = mockRes(); await factApi(req('POST', { op: 'create' }, bearer(VT), { action: 'backup' }), r);
  t('backup create viewer -> 403', r.statusCode === 403, String(r.statusCode));
  r = mockRes(); await factApi(req('POST', { op: 'create' }, bearer(AT), { action: 'backup' }), r);
  t('backup create admin -> 200', r.statusCode === 200 && !!r.body.backup.id, JSON.stringify(r.body).slice(0, 200));
  const httpId = r.body.backup.id;
  r = mockRes(); await factApi(req('POST', { op: 'drill', id: httpId }, bearer(AT), { action: 'backup' }), r);
  t('backup drill admin -> 200 ok', r.statusCode === 200 && r.body.drill.ok === true);
  r = mockRes(); await factApi(req('POST', { op: 'restore', id: httpId, confirm: 'غلط', confirm_id: httpId }, bearer(AT), { action: 'backup' }), r);
  t('backup restore bad confirm -> 400', r.statusCode === 400 && r.body.reason === 'bad_confirmation');
  r = mockRes(); await factApi(req('GET', null, bearer(AT), { action: 'backup', view: 'download', id: httpId }), r);
  t('backup download admin -> 200 bundle', r.statusCode === 200 && r.body.bundle && r.body.bundle.id === httpId);

  /* ---------- cron auth ---------- */
  r = mockRes(); await factApi(req('GET', null, {}, { action: 'backup-cron' }), r);
  t('cron without secret/token -> 401', r.statusCode === 401, String(r.statusCode));
  process.env.CRON_SECRET = 'test-cron-secret';
  r = mockRes(); await factApi(req('GET', null, { authorization: 'Bearer wrong' }, { action: 'backup-cron' }), r);
  t('cron wrong secret -> 401', r.statusCode === 401, String(r.statusCode));
  r = mockRes(); await factApi(req('GET', null, { authorization: 'Bearer test-cron-secret' }, { action: 'backup-cron' }), r);
  t('cron correct secret -> 200 scheduled backup', r.statusCode === 200 && r.body.backup.trigger === 'scheduled', JSON.stringify(r.body).slice(0, 200));
  delete process.env.CRON_SECRET;

  /* ---------- vercel.json schedule config ---------- */
  const vj = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel-site', 'vercel.json'), 'utf8'));
  const crons = vj.crons || [];
  t('exactly one cron', crons.length === 1);
  t('cron path is backup-cron', crons[0] && crons[0].path === '/api/backup-cron');
  t('cron schedule daily 03:00 UTC', crons[0] && crons[0].schedule === '0 3 * * *');
  const rw = {};
  (vj.rewrites || []).forEach(x => { rw[x.source] = x.destination; });
  t('backup rewrites merged into fact-overrides', rw['/api/backup'] === '/api/fact-overrides?action=backup' && rw['/api/backup-cron'] === '/api/fact-overrides?action=backup-cron');
  t('no backup.js function file', !fs.existsSync(path.join(API, 'backup.js')));

  /* ---------- quick-start view in source ---------- */
  const src = fs.readFileSync(path.join(ROOT, 'app-v2-source.js'), 'utf8');
  t('quickstart view routed', src.indexOf("view === 'quickstart'") !== -1 && src.indexOf('function renderQuickStart') !== -1);
  t('quickstart in IA list', src.indexOf("iaItemHtml('quickstart'") !== -1);
  t('quickstart covers feedback rule', src.indexOf('إجابة غلط؟') !== -1);
  const kbadmin = fs.readFileSync(path.join(ROOT, 'vercel-site', 'js', 'kbadmin.js'), 'utf8');
  t('backup admin UI present', kbadmin.indexOf('renderBackup') !== -1 && kbadmin.indexOf('تدريب استعادة') !== -1);

  console.log('backup-restore: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log('FAIL: exception', e && e.stack || e); process.exit(1); });
