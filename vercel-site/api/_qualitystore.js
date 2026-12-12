/* AI 5.0-7 Quality & Learning Center store.
   KV hashes `we:quality` (measurement runs) and `we:errors`
   (structured 9-field error log / review queue) when KV envs exist;
   in-memory fallback for tests/dev, mirroring _healthstore patterns.
   Production without KV refuses writes (storage.assertWritable).

   Structural guardrail: this store has NO knowledge write path. It
   cannot edit facts, prices, codes or any official knowledge — a
   confirmed error only becomes a permanent test-case record that a
   human reviews. Learning = test case -> human fix -> re-measure.
   All free text is PII-scrubbed (healthstore.redactPii) before
   storage; reporter identity is role-only, never stored here. */
'use strict';
const crypto = require('crypto');
const kv = require('./_kv');
const storage = require('./_storage');
const healthstore = require('./_healthstore');
const QC = require('./_quality-core');

const KV_QUALITY = 'we:quality';
const KV_ERRORS = 'we:errors';
const MAX_ERRORS = 2000;
const MAX_RUNS = 100;
const mem = { errors: {}, runs: {}, qcCounter: 0 };
/* Caps are enforced on write (adversarial review 2026-12-12: they
   were declared but never checked, so the queue/runs grew without
   bound and every read scans the whole hash). Test-only shrink. */
let limits = { maxErrors: MAX_ERRORS, maxRuns: MAX_RUNS };
function _setLimitsForTest(v) {
  limits = v ? { maxErrors: v.maxErrors || MAX_ERRORS, maxRuns: v.maxRuns || MAX_RUNS }
             : { maxErrors: MAX_ERRORS, maxRuns: MAX_RUNS };
}

function backend() { return storage.backend(); }
function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }

async function kvHashAll(hash) {
  const rows = await kv.cmd(['HGETALL', hash]);
  const out = {};
  if (Array.isArray(rows)) {
    for (let i = 0; i + 1 < rows.length; i += 2) { try { out[rows[i]] = JSON.parse(rows[i + 1]); } catch (e) {} }
  } else if (rows && typeof rows === 'object') {
    Object.keys(rows).forEach(function (k) { try { out[k] = typeof rows[k] === 'string' ? JSON.parse(rows[k]) : rows[k]; } catch (e) {} });
  }
  return out;
}
async function readErrors() {
  const b = backend();
  if (b === 'kv') {
    const all = await kvHashAll(KV_ERRORS);
    const errors = {};
    let qcCounter = 0;
    Object.keys(all).forEach(function (k) {
      if (k.indexOf('err:') === 0) errors[k.slice(4)] = all[k];
      else if (k === 'qc:counter') qcCounter = parseInt(all[k] && all[k].n, 10) || 0;
    });
    return { errors: errors, qcCounter: qcCounter };
  }
  if (b === 'unavailable' || b === 'blob') return { errors: {}, qcCounter: 0 };
  return { errors: clone(mem.errors), qcCounter: mem.qcCounter };
}
async function readRuns() {
  const b = backend();
  if (b === 'kv') {
    const all = await kvHashAll(KV_QUALITY);
    const runs = {};
    Object.keys(all).forEach(function (k) { if (k.indexOf('run:') === 0) runs[k.slice(4)] = all[k]; });
    return runs;
  }
  if (b === 'unavailable' || b === 'blob') return {};
  return clone(mem.runs);
}
async function writeError(rec) {
  storage.assertWritable();
  const b = backend();
  if (b === 'kv') {
    const r = await kv.cmd(['HSET', KV_ERRORS, 'err:' + rec.id, JSON.stringify(rec)]);
    if (r === null) throw new Error('kv_unavailable');
    return;
  }
  mem.errors[rec.id] = clone(rec);
}
async function writeRun(run) {
  storage.assertWritable();
  const b = backend();
  if (b === 'kv') {
    const r = await kv.cmd(['HSET', KV_QUALITY, 'run:' + run.id, JSON.stringify(run)]);
    if (r === null) throw new Error('kv_unavailable');
    return;
  }
  mem.runs[run.id] = clone(run);
}
async function nextQcId() {
  storage.assertWritable();
  const cur = await readErrors();
  const n = cur.qcCounter + 1;
  const b = backend();
  if (b === 'kv') {
    const r = await kv.cmd(['HSET', KV_ERRORS, 'qc:counter', JSON.stringify({ n: n })]);
    if (r === null) throw new Error('kv_unavailable');
  } else {
    mem.qcCounter = n;
  }
  return 'QC-' + String(n).padStart(4, '0');
}

function scrub(v, max) {
  /* redact BEFORE truncating: a phone straddling the cap must not
     leak its first 10 digits as a sub-threshold partial. */
  const raw = String(v == null ? '' : v).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const r = healthstore.redactPii(raw);
  return { text: r.text.slice(0, max || 800), redacted: r.redacted };
}
/* A number split across the 4 text fields is scrubbed in pieces. */
function scrubRecordFields(rec) {
  const cross = healthstore.scrubCrossField([rec.phrasing, rec.expected, rec.actual, rec.root_cause]);
  if (cross.redacted) {
    rec.phrasing = cross.texts[0]; rec.expected = cross.texts[1];
    rec.actual = cross.texts[2]; rec.root_cause = cross.texts[3];
    rec.pii_redacted = true;
  }
  return rec;
}

/* Build a validated 9-field error record from untrusted input.
   Every text field is PII-scrubbed before it can reach storage. */
function sanitizeError(input, opts) {
  input = input && typeof input === 'object' ? input : {};
  opts = opts || {};
  const phrasing = scrub(input.phrasing, 500);
  if (!phrasing.text) return { error: 'الصياغة مطلوبة عشان الخطأ يبقى قابل للمراجعة' };
  const layer = QC.ERROR_LAYERS.indexOf(input.layer) !== -1 ? input.layer : null;
  if (input.layer != null && input.layer !== '' && !layer) return { error: 'طبقة الفشل غير صالحة' };
  /* approved/resolved are reachable only through the approve flow /
     lifecycle, never stamped at creation (approve-bypass guard). */
  if (input.status === 'approved' || input.status === 'resolved') {
    return { error: 'الحالة دي ما تتسجلش عند الإنشاء — الاعتماد من مسار اعتماد التصحيح بس' };
  }
  const status = QC.ERROR_STATUSES.indexOf(input.status) !== -1 ? input.status : 'review';
  const shape = QC.CONVERSATION_SHAPES.indexOf(input.conversation_shape) !== -1 ? input.conversation_shape : 'unknown';
  const expected = scrub(input.expected, 800);
  const actual = scrub(input.actual, 800);
  const rootCause = scrub(input.root_cause, 800);
  const now = new Date().toISOString();
  const rec = {
    id: opts.id || ('err-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex')),
    timestamp: now,
    phrasing: phrasing.text,
    conversation_shape: shape,
    expected: expected.text,
    actual: actual.text,
    root_cause: rootCause.text,
    layer: layer || 'unclassified',
    status: status,
    feedback_id: /^fb-[a-z0-9-]+$/i.test(String(opts.feedback_id || '')) ? String(opts.feedback_id) : null,
    source: opts.source === 'feedback' ? 'feedback' : 'manual',
    pii_redacted: !!(phrasing.redacted || expected.redacted || actual.redacted || rootCause.redacted),
    regression_test_id: null,
    test_case: null,
    history: [{ at: now, by: opts.by === 'viewer' ? 'viewer' : 'admin', action: 'created',
      detail: opts.source === 'feedback' ? 'feedback' : 'manual' }]
  };
  scrubRecordFields(rec);
  const v = QC.validateErrorRecord(rec);
  if (!v.ok) return { error: 'سجل خطأ غير صالح: ' + v.errors.join(', ') };
  return { record: rec };
}

async function createError(input, opts) {
  const built = sanitizeError(input, opts);
  if (built.error) return built;
  const cur = await readErrors();
  if (Object.keys(cur.errors).length >= limits.maxErrors) {
    return { error: 'سجل الأخطاء وصل للحد الأقصى — راجع واقفل القديم الأول' };
  }
  await writeError(built.record);
  return { record: built.record };
}

/* «إجابة غلط؟» feedback -> review queue. Deduped by feedback_id so a
   report can never queue twice; failure here must never block the
   employee report itself (caller wraps non-throwing). */
async function queueFromFeedback(fb) {
  const cur = await readErrors();
  const existing = Object.values(cur.errors).find(function (e) { return e.feedback_id === fb.id; });
  if (existing) return { record: existing, duplicate: true };
  return createError({
    phrasing: fb.question,
    conversation_shape: 'unknown',
    expected: '',
    actual: fb.answer_excerpt || '',
    root_cause: '',
    layer: 'unclassified',
    status: 'review'
  }, { feedback_id: fb.id, source: 'feedback', by: fb.role || 'viewer' });
}

async function listErrors(filter) {
  filter = filter || {};
  const cur = await readErrors();
  let items = Object.values(cur.errors);
  if (filter.status) items = items.filter(function (e) { return e.status === filter.status; });
  if (filter.layer) items = items.filter(function (e) { return e.layer === filter.layer; });
  items.sort(function (a, b) { return String(b.timestamp).localeCompare(String(a.timestamp)); });
  const total = items.length;
  const limit = Math.min(Math.max(parseInt(filter.limit, 10) || 100, 1), 200);
  const offset = Math.max(parseInt(filter.offset, 10) || 0, 0);
  return { items: items.slice(offset, offset + limit), total: total };
}
async function getError(id) {
  const cur = await readErrors();
  return Object.prototype.hasOwnProperty.call(cur.errors, id) ? cur.errors[id] : null;
}
async function updateError(id, patch, by, action, opts) {
  const rec = await getError(id);
  if (!rec) return null;
  patch = patch || {};
  /* approved is minted only by approveCorrection (internal flag);
     an approved record's text is immutable — it is the permanent
     test case's source, only lifecycle status may move. */
  if (patch.status === 'approved' && !(opts && opts.internalApprove)) {
    return { error: 'الاعتماد من مسار اعتماد التصحيح بس، مش تعديل حالة مباشر' };
  }
  if (rec.status === 'approved' &&
      ['phrasing', 'expected', 'actual', 'root_cause', 'layer', 'conversation_shape']
        .some(function (f) { return patch[f] !== undefined; })) {
    return { error: 'سجل معتمد — نصه ثابت لأنه مصدر حالة اختبار دائمة' };
  }
  const next = clone(rec);
  ['expected', 'actual', 'root_cause'].forEach(function (f) {
    if (patch[f] !== undefined) next[f] = scrub(patch[f], 800).text;
  });
  if (patch.phrasing !== undefined) next.phrasing = scrub(patch.phrasing, 500).text;
  if (patch.layer !== undefined) {
    if (QC.ERROR_LAYERS.indexOf(patch.layer) === -1) return { error: 'طبقة الفشل غير صالحة' };
    next.layer = patch.layer;
  }
  if (patch.conversation_shape !== undefined) {
    if (QC.CONVERSATION_SHAPES.indexOf(patch.conversation_shape) === -1) return { error: 'شكل المحادثة غير صالح' };
    next.conversation_shape = patch.conversation_shape;
  }
  if (patch.status !== undefined) {
    if (QC.ERROR_STATUSES.indexOf(patch.status) === -1) return { error: 'الحالة غير صالحة' };
    next.status = patch.status;
  }
  scrubRecordFields(next);
  const v = QC.validateErrorRecord(next);
  if (!v.ok) return { error: 'سجل خطأ غير صالح: ' + v.errors.join(', ') };
  next.history = (next.history || []).concat([{ at: new Date().toISOString(),
    by: by === 'viewer' ? 'viewer' : 'admin', action: action || 'updated', detail: next.status }]);
  await writeError(next);
  return { record: next };
}

/* Admin-approved correction -> permanent test-case record ONLY.
   This is the entire learning loop output: a case a human adds to
   the permanent suites. No knowledge value is written anywhere. */
async function approveCorrection(id, by) {
  const rec = await getError(id);
  if (!rec) return null;
  if (rec.status === 'approved' && rec.test_case) {
    return { record: rec, test_case: rec.test_case }; /* idempotent */
  }
  if (rec.status !== 'review' && rec.status !== 'confirmed') {
    return { error: 'الخطأ ده حالته «' + rec.status + '» — الاعتماد للمراجعة/المؤكد بس' };
  }
  if (!rec.expected || !rec.expected.trim()) return { error: 'اكتب الإجابة المتوقعة قبل اعتماد التصحيح' };
  const qcId = rec.regression_test_id || (await nextQcId());
  const testCase = {
    id: qcId,
    phrasing: rec.phrasing,
    conversation_shape: rec.conversation_shape,
    expected: rec.expected,
    layer: rec.layer,
    source_error_id: rec.id,
    approved_at: new Date().toISOString(),
    approved_by: by === 'viewer' ? 'viewer' : 'admin'
  };
  const out = await updateError(id, { status: 'approved' }, by, 'approve-correction', { internalApprove: true });
  if (!out || out.error) return out;
  out.record.regression_test_id = qcId;
  out.record.test_case = testCase;
  await writeError(out.record);
  return { record: out.record, test_case: testCase };
}

async function recordRun(snapshot, by) {
  const existing = await readRuns();
  if (Object.keys(existing).length >= limits.maxRuns) {
    return { error: 'سجل تشغيلات القياس وصل للحد الأقصى' };
  }
  const run = {
    id: 'run-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex'),
    at: new Date().toISOString(),
    by: by === 'viewer' ? 'viewer' : 'admin',
    benchmark_pass: snapshot.benchmark_pass,
    metrics: (snapshot.metrics || []).map(function (m) {
      return { id: m.id, num: m.num, den: m.den, pct: m.pct, p50_ms: m.p50_ms || null, p95_ms: m.p95_ms || null };
    })
  };
  await writeRun(run);
  return run;
}
async function listRuns(limit) {
  const runs = await readRuns();
  const items = Object.values(runs).sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
  return items.slice(0, Math.min(Math.max(parseInt(limit, 10) || 20, 1), MAX_RUNS));
}

function _reset() { mem.errors = {}; mem.runs = {}; mem.qcCounter = 0; }

module.exports = {
  backend: backend, sanitizeError: sanitizeError, createError: createError,
  queueFromFeedback: queueFromFeedback, listErrors: listErrors, getError: getError,
  updateError: updateError, approveCorrection: approveCorrection,
  recordRun: recordRun, listRuns: listRuns, _reset: _reset,
  _setLimitsForTest: _setLimitsForTest,
  MAX_ERRORS: MAX_ERRORS, MAX_RUNS: MAX_RUNS
};
