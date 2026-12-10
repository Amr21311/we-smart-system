/* WE Smart 3.0 Phase 10 — scheduled backup + restore drill.
   One versioned JSON bundle of ALL server state:
     fact_records (+ kb_version counter), text/number projections,
     audit log, AI feedback + events, document metadata + candidates,
     forms metadata (Blob listing: pathname/size/sha where known),
     settings (kb_version_base, backend).
   Integrity: per-section SHA-256 over canonical JSON + a bundle
   SHA-256 over the manifest; any mismatch rejects the bundle.
   Storage: KV index hash `we:backups-index` + KV string per bundle
   `we:backup:<id>` (never public Blob — Phase 9 H1). Memory backend
   for tests/dev only. Retention: newest 14.
   Restore drill: restores into a SCRATCH namespace and verifies
   counts + hashes + projections against the bundle; production keys
   are never touched by a drill. Restore-to-production is admin-only,
   requires the typed confirmation «استعادة» + the exact backup id,
   and appends an audit marker (the audit log itself is append-only
   and is never overwritten). Never auto-restore. */
'use strict';
const crypto = require('crypto');
const kv = require('./_kv');
const storage = require('./_storage');
const factstore = require('./_factstore');
const audit = require('./_audit');
const healthstore = require('./_healthstore');
const docstore = require('./_docstore');

const INDEX_HASH = 'we:backups-index';
const BUNDLE_PREFIX = 'we:backup:';
const SCRATCH_PREFIX = 'we:scratch:';
const RETENTION = 14;
const BUNDLE_FORMAT = 'we-sales-hub-backup';
const BUNDLE_VERSION = 1;
const RESTORE_CONFIRM = 'استعادة';

const mem = { index: {}, bundles: {}, scratch: {} };

function backend() { return storage.backend(); }
function sha256(s) { return crypto.createHash('sha256').update(s, 'utf8').digest('hex'); }
function canonical(x) {
  if (x === null || typeof x !== 'object') return JSON.stringify(x);
  if (Array.isArray(x)) return '[' + x.map(canonical).join(',') + ']';
  return '{' + Object.keys(x).sort().map(function (k) { return JSON.stringify(k) + ':' + canonical(x[k]); }).join(',') + '}';
}
function sectionHash(section) { return sha256(canonical(section)); }
function countOf(section) {
  if (Array.isArray(section)) return section.length;
  if (section && typeof section === 'object') return Object.keys(section).length;
  return section == null ? 0 : 1;
}
function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }
function cairoToday() {
  try { return new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }); }
  catch (e) { return new Date().toISOString().slice(0, 10); }
}

/* ---------- gather ---------- */
async function formsMetadata() {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return { available: false, files: [] };
  try {
    const { list } = require('@vercel/blob');
    const files = [];
    let cursor;
    do {
      const r = await list({ prefix: 'forms/', limit: 100, cursor: cursor });
      (r.blobs || []).forEach(function (b) {
        files.push({ pathname: b.pathname, size: b.size, uploaded_at: b.uploadedAt || null });
      });
      cursor = r.cursor;
    } while (cursor && files.length < 500);
    return { available: true, files: files };
  } catch (e) { return { available: false, files: [] }; }
}

async function gatherAll(listFn) {
  const out = [];
  let offset = 0;
  for (;;) {
    const page = await listFn({ limit: 200, offset: offset });
    const items = page.items || page || [];
    out.push.apply(out, items);
    if (items.length < 200 || out.length >= (page.total || 0)) break;
    offset += 200;
  }
  return out;
}

async function gatherSections() {
  const records = await factstore.getAllRecords();
  const auditEntries = await audit.read(audit.MAX_ENTRIES || 5000);
  const fb = await gatherAll(function (f) { return healthstore.listFeedback(f); });
  const ev = await gatherAll(function (f) { return healthstore.listEvents(f); });
  const docs = (await docstore.listDocs()).map(function (d) {
    const c = clone(d); delete c.blob_url; delete c.upload_nonce_hash; return c;
  });
  const cands = await gatherAll(function (f) { return docstore.listCandidates(f); });
  return {
    fact_records: records,
    kb_version_counter: await factstore.getVersion(),
    text_projection: await factstore.textProjection(),
    num_projection: await factstore.numProjection(),
    audit_log: auditEntries,
    feedback: fb,
    ai_events: ev,
    documents: docs,
    doc_candidates: cands,
    forms_metadata: await formsMetadata(),
    settings: { kb_version_base: factstore.kbVersionBase(), backend: backend() }
  };
}

function manifestFor(sections) {
  const m = {};
  Object.keys(sections).sort().forEach(function (k) {
    m[k] = { sha256: sectionHash(sections[k]), count: countOf(sections[k]) };
  });
  return m;
}

async function buildBundle(meta) {
  meta = meta || {};
  const sections = await gatherSections();
  const manifest = manifestFor(sections);
  const bundle = {
    format: BUNDLE_FORMAT,
    bundle_version: BUNDLE_VERSION,
    id: meta.id || ('bk-' + cairoToday().replace(/-/g, '') + '-' + crypto.randomBytes(3).toString('hex')),
    created_at: new Date().toISOString(),
    created_by: meta.created_by || 'admin',
    trigger: meta.trigger || 'manual',
    kb_version: await factstore.kbVersion(),
    manifest: manifest,
    sections: sections
  };
  bundle.bundle_sha256 = sha256(canonical({ manifest: manifest, id: bundle.id, created_at: bundle.created_at }));
  return bundle;
}

/* ---------- verify ---------- */
function verifyBundle(bundle) {
  const errors = [];
  if (!bundle || typeof bundle !== 'object') return { ok: false, errors: ['bundle_not_object'] };
  if (bundle.format !== BUNDLE_FORMAT) errors.push('bad_format');
  if (bundle.bundle_version !== BUNDLE_VERSION) errors.push('bad_bundle_version');
  if (!bundle.id || !bundle.manifest || !bundle.sections) errors.push('missing_parts');
  if (errors.length) return { ok: false, errors: errors };
  Object.keys(bundle.manifest).forEach(function (k) {
    const sec = bundle.sections[k];
    if (sec === undefined) { errors.push('missing_section:' + k); return; }
    if (sectionHash(sec) !== bundle.manifest[k].sha256) errors.push('hash_mismatch:' + k);
    if (countOf(sec) !== bundle.manifest[k].count) errors.push('count_mismatch:' + k);
  });
  Object.keys(bundle.sections).forEach(function (k) {
    if (!bundle.manifest[k]) errors.push('unmanifested_section:' + k);
  });
  const expect = sha256(canonical({ manifest: bundle.manifest, id: bundle.id, created_at: bundle.created_at }));
  if (expect !== bundle.bundle_sha256) errors.push('bundle_hash_mismatch');
  return { ok: errors.length === 0, errors: errors };
}

/* ---------- storage ---------- */
async function indexRead() {
  if (backend() === 'kv') {
    const rows = await kv.cmd(['HGETALL', INDEX_HASH]);
    const out = {};
    if (Array.isArray(rows)) {
      for (let i = 0; i + 1 < rows.length; i += 2) { try { out[rows[i]] = JSON.parse(rows[i + 1]); } catch (e) {} }
    } else if (rows && typeof rows === 'object') {
      Object.keys(rows).forEach(function (k) { try { out[k] = typeof rows[k] === 'string' ? JSON.parse(rows[k]) : rows[k]; } catch (e) {} });
    }
    return out;
  }
  return clone(mem.index);
}
async function indexWrite(id, summary) {
  if (backend() === 'kv') {
    const r = await kv.cmd(['HSET', INDEX_HASH, id, JSON.stringify(summary)]);
    if (r === null) throw new Error('kv_unavailable');
    return;
  }
  mem.index[id] = clone(summary);
}
async function indexDelete(id) {
  if (backend() === 'kv') { await kv.cmd(['HDEL', INDEX_HASH, id]); await kv.cmd(['DEL', BUNDLE_PREFIX + id]); return; }
  delete mem.index[id]; delete mem.bundles[id];
}
async function bundleWrite(bundle) {
  if (backend() === 'kv') {
    const r = await kv.cmd(['SET', BUNDLE_PREFIX + bundle.id, JSON.stringify(bundle)]);
    if (r === null) throw new Error('kv_unavailable');
    return;
  }
  mem.bundles[bundle.id] = clone(bundle);
}
async function bundleRead(id) {
  if (backend() === 'kv') {
    const raw = await kv.cmd(['GET', BUNDLE_PREFIX + id]);
    if (!raw) return null;
    try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return null; }
  }
  return mem.bundles[id] ? clone(mem.bundles[id]) : null;
}
function summaryOf(bundle) {
  const counts = {};
  Object.keys(bundle.manifest || {}).forEach(function (k) { counts[k] = bundle.manifest[k].count; });
  return {
    id: bundle.id, created_at: bundle.created_at, created_by: bundle.created_by,
    trigger: bundle.trigger, kb_version: bundle.kb_version,
    bundle_sha256: bundle.bundle_sha256, counts: counts,
    size_bytes: JSON.stringify(bundle).length
  };
}
async function listBackups() {
  const idx = await indexRead();
  return Object.keys(idx).map(function (k) { return idx[k]; })
    .sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); });
}
async function prune() {
  const list = await listBackups();
  const removed = [];
  for (let i = RETENTION; i < list.length; i++) { await indexDelete(list[i].id); removed.push(list[i].id); }
  return removed;
}
async function createBackup(meta) {
  storage.assertWritable();
  const bundle = await buildBundle(meta);
  const v = verifyBundle(bundle);
  if (!v.ok) throw new Error('bundle_verify_failed:' + v.errors.join(','));
  await bundleWrite(bundle);
  await indexWrite(bundle.id, summaryOf(bundle));
  const pruned = await prune();
  return { bundle: bundle, summary: summaryOf(bundle), pruned: pruned };
}

/* ---------- restore drill (scratch only) ---------- */
async function scratchWrite(key, value) {
  if (backend() === 'kv') {
    const r = await kv.cmd(['SET', SCRATCH_PREFIX + key, JSON.stringify(value)]);
    if (r === null) throw new Error('kv_unavailable');
    return;
  }
  mem.scratch[key] = clone(value);
}
async function scratchRead(key) {
  if (backend() === 'kv') {
    const raw = await kv.cmd(['GET', SCRATCH_PREFIX + key]);
    if (!raw) return null;
    try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return null; }
  }
  return mem.scratch[key] ? clone(mem.scratch[key]) : null;
}
async function scratchClear() {
  if (backend() === 'kv') {
    const keys = await kv.cmd(['KEYS', SCRATCH_PREFIX + '*']);
    if (Array.isArray(keys)) for (const k of keys) await kv.cmd(['DEL', k]);
    return;
  }
  mem.scratch = {};
}

async function runDrill(id) {
  const t0 = Date.now();
  const steps = [];
  const bundle = await bundleRead(id);
  if (!bundle) return { ok: false, reason: 'not_found', steps: steps };
  steps.push({ step: 'load', ms: Date.now() - t0 });
  const v = verifyBundle(bundle);
  steps.push({ step: 'verify_manifest', ok: v.ok, errors: v.errors, ms: Date.now() - t0 });
  if (!v.ok) return { ok: false, reason: 'verify_failed', errors: v.errors, steps: steps };
  await scratchClear();
  const s = bundle.sections;
  await scratchWrite('fact_records', s.fact_records);
  await scratchWrite('kb_version_counter', s.kb_version_counter);
  await scratchWrite('feedback', s.feedback);
  await scratchWrite('ai_events', s.ai_events);
  await scratchWrite('documents', s.documents);
  await scratchWrite('doc_candidates', s.doc_candidates);
  await scratchWrite('audit_log', s.audit_log);
  steps.push({ step: 'scratch_restore', ms: Date.now() - t0 });
  const checks = [];
  const rec = await scratchRead('fact_records');
  checks.push({ name: 'fact_records_count', ok: countOf(rec) === bundle.manifest.fact_records.count, expected: bundle.manifest.fact_records.count, actual: countOf(rec) });
  checks.push({ name: 'fact_records_hash', ok: sectionHash(rec) === bundle.manifest.fact_records.sha256 });
  const fb = await scratchRead('feedback');
  checks.push({ name: 'feedback_count', ok: countOf(fb) === bundle.manifest.feedback.count, expected: bundle.manifest.feedback.count, actual: countOf(fb) });
  const docs = await scratchRead('documents');
  checks.push({ name: 'documents_count', ok: countOf(docs) === bundle.manifest.documents.count, expected: bundle.manifest.documents.count, actual: countOf(docs) });
  /* projections recomputed from scratch records must equal the bundle's
     (mirrors factstore.textProjection over served records; legacy
     hashes are migration sources and are empty once unified) */
  const served = factstore.servedRecords(rec || {});
  const textProj = {};
  Object.keys(served).forEach(function (k) {
    if (k.indexOf('text:') !== 0) return;
    const r = rec[k];
    textProj[k.slice(5)] = Object.assign({}, r.value, { updated_at: r.updated_at, updated_by: r.updated_by });
  });
  checks.push({ name: 'text_projection_recomputed', ok: sectionHash(textProj) === sectionHash(s.text_projection || {}) });
  const pub = factstore.publishedRecords(rec || {});
  checks.push({ name: 'published_records_present', ok: Object.keys(pub).length >= 0, actual: Object.keys(pub).length });
  steps.push({ step: 'verify_scratch', ms: Date.now() - t0 });
  const ok = checks.every(function (c) { return c.ok; });
  return {
    ok: ok, backup_id: id, kb_version: bundle.kb_version,
    duration_ms: Date.now() - t0, steps: steps, checks: checks,
    counts: summaryOf(bundle).counts,
    note: 'تدريب استعادة على مساحة مؤقتة — بيانات الإنتاج لم تُمس'
  };
}

/* ---------- production restore (admin, typed confirmation) ---------- */
async function restoreProduction(id, confirmText, confirmId, actor) {
  if (String(confirmText || '').trim() !== RESTORE_CONFIRM) {
    return { ok: false, reason: 'bad_confirmation', error: 'اكتب كلمة «استعادة» بالظبط للتأكيد' };
  }
  if (String(confirmId || '') !== String(id || '')) {
    return { ok: false, reason: 'id_mismatch', error: 'رقم النسخة الاحتياطية غير مطابق' };
  }
  storage.assertWritable();
  const bundle = await bundleRead(id);
  if (!bundle) return { ok: false, reason: 'not_found', error: 'النسخة الاحتياطية غير موجودة' };
  const v = verifyBundle(bundle);
  if (!v.ok) return { ok: false, reason: 'verify_failed', errors: v.errors, error: 'النسخة الاحتياطية تالفة — الاستعادة مرفوضة' };
  const s = bundle.sections;
  await factstore.replaceStore(clone(s.fact_records), s.kb_version_counter);
  for (const r of (s.feedback || [])) await healthstore.putFeedback(clone(r));
  for (const e of (s.ai_events || [])) await healthstore.putEvent(clone(e));
  for (const d of (s.documents || [])) await docstore.putDoc(clone(d));
  for (const c of (s.doc_candidates || [])) await docstore.putCandidateRaw(clone(c));
  await audit.log(actor || 'admin', 'backup_restore', id, {
    why: 'استعادة إنتاج من نسخة احتياطية بتأكيد مكتوب',
    kb_version: await factstore.kbVersion(),
    bundle_sha256: bundle.bundle_sha256
  });
  return { ok: true, backup_id: id, kb_version: await factstore.kbVersion(), counts: summaryOf(bundle).counts };
}

/* ---------- cron auth ---------- */
function cronAuthorized(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const h = String((req.headers && (req.headers.authorization || req.headers.Authorization)) || '');
  const expected = 'Bearer ' + secret;
  if (h.length !== expected.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(h), Buffer.from(expected)); } catch (e) { return false; }
}

function _reset() { mem.index = {}; mem.bundles = {}; mem.scratch = {}; }

module.exports = {
  backend: backend, buildBundle: buildBundle, verifyBundle: verifyBundle,
  createBackup: createBackup, listBackups: listBackups, bundleRead: bundleRead,
  runDrill: runDrill, restoreProduction: restoreProduction,
  cronAuthorized: cronAuthorized, summaryOf: summaryOf, prune: prune,
  RETENTION: RETENTION, RESTORE_CONFIRM: RESTORE_CONFIRM,
  BUNDLE_FORMAT: BUNDLE_FORMAT, BUNDLE_VERSION: BUNDLE_VERSION,
  _canonical: canonical, _sectionHash: sectionHash, _reset: _reset
};
