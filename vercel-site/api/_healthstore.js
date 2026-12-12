/* WE Smart 3.0 Phase 7 — AI Error & Feedback Center store.
   Holds employee feedback reports on assistant answers and automatic
   AI-event logs (abstentions / injection attempts). Storage mirrors
   _docstore: Vercel KV hash `we:ai-feedback` when KV envs exist;
   fallback Vercel Blob JSON; last resort memory (tests/dev).

   Guardrails (Amr's rules, enforced here + in the handler):
   - Feedback NEVER edits the KB or any price. It only queues a report;
     a confirmed defect becomes a permanent test case for admin review.
   - Reporter identity is stored as ROLE only ('viewer' | 'admin'),
     taken from the signed token server-side — never from the body.
   - No customer PII fields exist; free text is sanitized and Egyptian
     mobile / national-id shaped digit runs are redacted before storage.
   - Records are never hard-deleted by the API; retention pruning only
     drops the oldest closed records past the caps below. */
'use strict';
const crypto = require('crypto');
const kv = require('./_kv');
const storage = require('./_storage');

const KV_HASH = 'we:ai-feedback';
const BLOB_PATH = 'ai-feedback/store.json';
const MAX_FEEDBACK = 2000;
const MAX_EVENTS = 2000;
const mem = { feedback: {}, events: {}, snapshots: {}, bmCounter: 0 };

const DEFECT_CLASSES = ['wrong-price', 'wrong-category', 'missing-info', 'bad-phrasing', 'other'];
const FEEDBACK_STATUSES = ['new', 'confirmed', 'rejected', 'resolved'];
const EVENT_TYPES = ['abstention', 'injection'];

/* H1 (Phase 9): production without KV refuses writes (503) instead
   of downgrading employee feedback to a public Blob JSON. */
function backend() { return storage.backend(); }
function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }

async function blobRead() {
  const { list } = require('@vercel/blob');
  const r = await list({ prefix: BLOB_PATH, limit: 1 });
  const b = (r.blobs || [])[0];
  if (!b) return null;
  const resp = await fetch(b.url);
  if (!resp.ok) return null;
  return await resp.json();
}
async function blobWrite(obj) {
  const { put } = require('@vercel/blob');
  await put(BLOB_PATH, JSON.stringify(obj), { access: 'public', contentType: 'application/json', allowOverwrite: true });
}
async function kvHashAll() {
  const rows = await kv.cmd(['HGETALL', KV_HASH]);
  const out = {};
  if (Array.isArray(rows)) {
    for (let i = 0; i + 1 < rows.length; i += 2) { try { out[rows[i]] = JSON.parse(rows[i + 1]); } catch (e) {} }
  } else if (rows && typeof rows === 'object') {
    Object.keys(rows).forEach(function (k) { try { out[k] = typeof rows[k] === 'string' ? JSON.parse(rows[k]) : rows[k]; } catch (e) {} });
  }
  return out;
}
async function readAll() {
  const b = backend();
  if (b === 'kv') {
    const all = await kvHashAll();
    const feedback = {}, events = {}, snapshots = {};
    let bmCounter = 0;
    Object.keys(all).forEach(function (k) {
      if (k.indexOf('fb:') === 0) feedback[k.slice(3)] = all[k];
      else if (k.indexOf('evt:') === 0) events[k.slice(4)] = all[k];
      else if (k.indexOf('snap:') === 0) snapshots[k.slice(5)] = all[k];
      else if (k === 'bm:counter') bmCounter = parseInt(all[k] && all[k].n, 10) || 0;
    });
    return { feedback: feedback, events: events, snapshots: snapshots, bmCounter: bmCounter };
  }
  if (b === 'blob') {
    const j = await blobRead();
    return { feedback: (j && j.feedback) || {}, events: (j && j.events) || {}, snapshots: (j && j.snapshots) || {}, bmCounter: (j && j.bmCounter) || 0 };
  }
  if (b === 'unavailable') return { feedback: {}, events: {}, snapshots: {}, bmCounter: 0 };
  return clone(mem);
}
async function writeField(field, value) {
  storage.assertWritable();
  const b = backend();
  if (b === 'kv') {
    const r = await kv.cmd(['HSET', KV_HASH, field, JSON.stringify(value)]);
    if (r === null) throw new Error('kv_unavailable');
    return;
  }
  if (b === 'blob') {
    const cur = await readAll();
    if (field.indexOf('fb:') === 0) cur.feedback[field.slice(3)] = value;
    else if (field.indexOf('snap:') === 0) cur.snapshots[field.slice(5)] = value;
    else if (field === 'bm:counter') cur.bmCounter = (value && value.n) || 0;
    else cur.events[field.slice(4)] = value;
    await blobWrite(cur);
    return;
  }
  if (field.indexOf('fb:') === 0) mem.feedback[field.slice(3)] = clone(value);
  else if (field.indexOf('snap:') === 0) mem.snapshots[field.slice(5)] = clone(value);
  else if (field === 'bm:counter') mem.bmCounter = (value && value.n) || 0;
  else mem.events[field.slice(4)] = clone(value);
}
async function deleteField(field) {
  storage.assertWritable();
  const b = backend();
  if (b === 'kv') { await kv.cmd(['HDEL', KV_HASH, field]); return; }
  if (b === 'blob') {
    const cur = await readAll();
    if (field.indexOf('fb:') === 0) delete cur.feedback[field.slice(3)];
    else delete cur.events[field.slice(4)];
    await blobWrite(cur);
    return;
  }
  if (field.indexOf('fb:') === 0) delete mem.feedback[field.slice(3)];
  else delete mem.events[field.slice(4)];
}

/* ---------- sanitization (server never trusts client text) ---------- */
function toLatinDigits(s) {
  return String(s == null ? '' : s)
    .replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); })
    .replace(/[۰-۹]/g, function (d) { return String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)); })
    .replace(/[０-９]/g, function (d) { return String('０１２３４５６７８９'.indexOf(d)); })
    .replace(/[⓪①-⑨]/g, function (d) { return String('⓪①②③④⑤⑥⑦⑧⑨'.indexOf(d)); });
}
/* Redact customer PII (Phase 9 M10 — formatting-proof):
   - emails
   - Egyptian mobiles (01[0125] + 8 digits, optional +20/0020)
   - Egyptian landlines (02/03 + 7-8 digits, optional +20/0020)
   - 14-digit national ids and any digit run of 11+ digits
   Digit sequences are matched WITH spaces/dashes/dots between digits
   (0101 234 5678, 02-3456-7890) and separators are stripped before
   the pattern checks, so formatting cannot bypass redaction. Both
   Arabic digit blocks (U+0660-0669, U+06F0-06F9) are folded first.
   Prices/codes/dates are short digit groups and survive. */
function isPiiDigits(digits) {
  if (/^(?:0020|20)?01[0125]\d{8}$/.test(digits)) return true;
  if (/^1[0125]\d{8}$/.test(digits)) return true; /* mobile without trunk 0 */
  if (/^(?:0020|20)?0?[23]\d{7,8}$/.test(digits) && digits.length >= 9) return true;
  if (/^\d{14}$/.test(digits)) return true;
  if (digits.length >= 11) return true;
  return false;
}
function redactPii(text) {
  let s = toLatinDigits(text);
  let hit = false;
  s = s.replace(/[A-Za-z0-9._%+-]+\s*@\s*[A-Za-z0-9.-]+\s*\.\s*[A-Za-z]{2,}/g, function () { hit = true; return '[بريد محذوف]'; });
  /* separators include parentheses/slash/underscore/comma/Arabic comma
     and zero-width chars — formatting must not bypass redaction
     (adversarial review 2026-12-12). Prices/dates/codes are short
     groups and still survive via isPiiDigits. */
  s = s.replace(/\+?\d[\d\s.\-_\/(),،\u200b-\u200f\ufeff]{6,}\d/g, function (seq) {
    const digits = seq.replace(/\D/g, '');
    if (isPiiDigits(digits)) { hit = true; return '[رقم محذوف]'; }
    return seq;
  });
  s = s.replace(/\b\d{11,}\b/g, function () { hit = true; return '[رقم محذوف]'; });
  return { text: s, redacted: hit };
}
/* Cross-field PII: a number split across text fields (tail of one,
   head of another) must not survive in pieces. If the full
   concatenation or any ordered pair exposes a PII sequence that no
   single field exposes alone, hard-scrub digit runs in EVERY field
   (partial digits are the leak). Returns {texts, redacted}. */
function scrubCrossField(texts) {
  const arr = (texts || []).map(function (x) { return String(x == null ? '' : x); });
  const singles = arr.map(function (x) { return redactPii(x).redacted; });
  let cross = false;
  const combos = [arr.join(' ')];
  for (let i = 0; i < arr.length; i++) {
    for (let j = 0; j < arr.length; j++) {
      if (i !== j) combos.push(arr[i] + ' ' + arr[j]);
    }
  }
  for (const c of combos) { if (redactPii(c).redacted) { cross = true; break; } }
  if (!cross || singles.every(Boolean)) return { texts: arr, redacted: false };
  const hard = function (s) {
    return s.replace(/\d[\d\s.\-_\/(),،\u200b-\u200f\ufeff]{1,}\d|\d{2,}/g, '[رقم محذوف]');
  };
  return { texts: arr.map(hard), redacted: true };
}
function cleanText(v, max) {
  const raw = String(v == null ? '' : v).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 500);
  const r = redactPii(raw);
  return { text: r.text, redacted: r.redacted };
}
function qhashOf(question, answerExcerpt) {
  const norm = toLatinDigits(question).toLowerCase().replace(/\s+/g, ' ').trim() + '|' +
    toLatinDigits(answerExcerpt || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 200);
  return crypto.createHash('sha256').update(norm, 'utf8').digest('hex').slice(0, 24);
}

/* Validate + sanitize one employee feedback submission. `role` comes
   from the signed token (handler), never from the body. */
function sanitizeFeedback(body, role) {
  body = body && typeof body === 'object' ? body : {};
  const q = cleanText(body.question, 500);
  if (!q.text) return { error: 'السؤال مطلوب عشان البلاغ يبقى قابل للمراجعة' };
  const a = cleanText(body.answer_excerpt, 1200);
  const n = cleanText(body.note, 500);
  /* M10: a number split across fields (question tail + note head)
     must not survive — re-check the concatenated text and redact
     every field again if the combination exposes a PII sequence. */
  const cross = scrubCrossField([q.text, a.text, n.text]);
  const crossRedacted = cross.redacted;
  if (crossRedacted) { q.text = cross.texts[0]; a.text = cross.texts[1]; n.text = cross.texts[2]; }
  const hint = DEFECT_CLASSES.indexOf(body.class_hint) !== -1 ? body.class_hint : null;
  const now = new Date().toISOString();
  return {
    record: {
      id: 'fb-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex'),
      at: now, updated_at: now,
      role: role === 'admin' ? 'admin' : 'viewer',
      question: q.text,
      answer_excerpt: a.text,
      note: n.text,
      class_hint: hint,
      defect_class: null,
      status: 'new',
      resolution_note: null,
      linked_fact_key: null,
      linked_conflict_id: null,
      case_exported_at: null,
      case_id: null,
      pii_redacted: !!(q.redacted || a.redacted || n.redacted || crossRedacted),
      qhash: qhashOf(q.text, a.text),
      history: [{ at: now, by: role === 'admin' ? 'admin' : 'viewer', action: 'submitted', detail: hint || '' }]
    }
  };
}
function sanitizeEvent(body, role) {
  body = body && typeof body === 'object' ? body : {};
  if (EVENT_TYPES.indexOf(body.type) === -1) return { error: 'نوع الحدث غير صالح' };
  const q = cleanText(body.question, 500);
  if (!q.text) return { error: 'السؤال مطلوب' };
  return {
    record: {
      id: 'evt-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex'),
      at: new Date().toISOString(),
      role: role === 'admin' ? 'admin' : 'viewer',
      type: body.type,
      question: q.text,
      possible_false_abstention: false,
      retrieval_top: null,
      pii_redacted: !!q.redacted,
      qhash: qhashOf(q.text, body.type)
    }
  };
}

/* ---------- CRUD ---------- */
async function prune(kind) {
  const all = await readAll();
  const map = kind === 'feedback' ? all.feedback : all.events;
  const cap = kind === 'feedback' ? MAX_FEEDBACK : MAX_EVENTS;
  const ids = Object.keys(map);
  if (ids.length <= cap) return 0;
  const sorted = ids.map(function (id) { return map[id]; }).sort(function (a, b) { return String(a.at).localeCompare(String(b.at)); });
  let removed = 0;
  for (const rec of sorted) {
    if (ids.length - removed <= cap) break;
    if (kind === 'feedback' && (rec.status === 'new' || rec.status === 'confirmed')) continue; /* never prune open reports */
    await deleteField((kind === 'feedback' ? 'fb:' : 'evt:') + rec.id);
    removed++;
  }
  return removed;
}
async function putFeedback(rec) {
  await writeField('fb:' + rec.id, rec);
  await prune('feedback');
  return rec;
}
async function putEvent(rec) {
  await writeField('evt:' + rec.id, rec);
  await prune('events');
  return rec;
}
async function getFeedback(id) {
  const all = await readAll();
  return all.feedback[id] || null;
}
async function updateFeedback(id, patch, actor, action, detail) {
  const cur = await getFeedback(id);
  if (!cur) return null;
  const next = Object.assign({}, cur, patch || {});
  next.updated_at = new Date().toISOString();
  next.history = (cur.history || []).concat([{ at: next.updated_at, by: actor, action: action || 'updated', detail: String(detail || '').slice(0, 300) }]);
  await writeField('fb:' + id, next);
  return next;
}
function byAtDesc(a, b) { return String(b.at).localeCompare(String(a.at)); }
async function listFeedback(filters) {
  filters = filters || {};
  const all = await readAll();
  let items = Object.keys(all.feedback).map(function (k) { return all.feedback[k]; });
  if (filters.status) items = items.filter(function (r) { return r.status === filters.status; });
  if (filters.defect_class) items = items.filter(function (r) { return (r.defect_class || r.class_hint || 'other') === filters.defect_class; });
  if (filters.q) {
    const t = String(filters.q).toLowerCase();
    items = items.filter(function (r) { return (r.question + ' ' + r.note + ' ' + r.answer_excerpt).toLowerCase().indexOf(t) !== -1; });
  }
  items.sort(byAtDesc);
  const total = items.length;
  const limit = Math.min(Math.max(parseInt(filters.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(filters.offset, 10) || 0, 0);
  return { items: items.slice(offset, offset + limit), total: total };
}
async function listEvents(filters) {
  filters = filters || {};
  const all = await readAll();
  let items = Object.keys(all.events).map(function (k) { return all.events[k]; });
  if (filters.type) items = items.filter(function (r) { return r.type === filters.type; });
  if (filters.false_only) items = items.filter(function (r) { return r.possible_false_abstention; });
  items.sort(byAtDesc);
  const total = items.length;
  const limit = Math.min(Math.max(parseInt(filters.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(filters.offset, 10) || 0, 0);
  return { items: items.slice(offset, offset + limit), total: total };
}
async function findDuplicate(qhash, withinMs) {
  const all = await readAll();
  const cutoff = Date.now() - (withinMs || 24 * 3600000);
  const hit = Object.keys(all.feedback).map(function (k) { return all.feedback[k]; })
    .find(function (r) { return r.qhash === qhash && (r.status === 'new' || r.status === 'confirmed') && Date.parse(r.at) >= cutoff; });
  return hit || null;
}
async function findEventDuplicate(qhash, type, withinMs) {
  const all = await readAll();
  const cutoff = Date.now() - (withinMs || 3600000);
  const hit = Object.keys(all.events).map(function (k) { return all.events[k]; })
    .find(function (r) { return r.qhash === qhash && r.type === type && Date.parse(r.at) >= cutoff; });
  return hit || null;
}

/* ---------- aggregates (digest + health summary) ---------- */
function inWindow(iso, fromMs, toMs) {
  const t = Date.parse(iso || '');
  return isFinite(t) && t >= fromMs && t < toMs;
}
async function digest(nowMs) {
  const now = nowMs || Date.now();
  const D = 86400000;
  const all = await readAll();
  const fb = Object.keys(all.feedback).map(function (k) { return all.feedback[k]; });
  const ev = Object.keys(all.events).map(function (k) { return all.events[k]; });
  function cls(r) { return r.defect_class || r.class_hint || 'other'; }
  const byClass = {}, byStatus = {};
  DEFECT_CLASSES.forEach(function (c) { byClass[c] = { total: 0, open: 0, new_7d: 0, resolved_7d: 0 }; });
  fb.forEach(function (r) {
    const c = cls(r);
    byClass[c].total++;
    if (r.status === 'new' || r.status === 'confirmed') byClass[c].open++;
    if (inWindow(r.at, now - 7 * D, now)) byClass[c].new_7d++;
    if (r.status === 'resolved' && inWindow(r.updated_at, now - 7 * D, now)) byClass[c].resolved_7d++;
    byStatus[r.status] = (byStatus[r.status] || 0) + 1;
  });
  const qCount = {};
  fb.forEach(function (r) { if (r.status === 'new' || r.status === 'confirmed') qCount[r.question] = (qCount[r.question] || 0) + 1; });
  const repeated = Object.keys(qCount).filter(function (q) { return qCount[q] > 1; })
    .map(function (q) { return { question: q, count: qCount[q] }; })
    .sort(function (a, b) { return b.count - a.count; }).slice(0, 10);
  function evCount(type, from, to) { return ev.filter(function (r) { return r.type === type && inWindow(r.at, from, to); }).length; }
  return {
    generated_at: new Date(now).toISOString(),
    feedback_total: fb.length,
    by_status: byStatus,
    by_class: byClass,
    new_7d: fb.filter(function (r) { return inWindow(r.at, now - 7 * D, now); }).length,
    new_prev_7d: fb.filter(function (r) { return inWindow(r.at, now - 14 * D, now - 7 * D); }).length,
    resolved_7d: fb.filter(function (r) { return r.status === 'resolved' && inWindow(r.updated_at, now - 7 * D, now); }).length,
    resolved_prev_7d: fb.filter(function (r) { return r.status === 'resolved' && inWindow(r.updated_at, now - 14 * D, now - 7 * D); }).length,
    cases_exported: fb.filter(function (r) { return !!r.case_exported_at; }).length,
    repeated_open_questions: repeated,
    events: {
      abstentions_7d: evCount('abstention', now - 7 * D, now),
      abstentions_prev_7d: evCount('abstention', now - 14 * D, now - 7 * D),
      possible_false_abstentions_7d: ev.filter(function (r) { return r.type === 'abstention' && r.possible_false_abstention && inWindow(r.at, now - 7 * D, now); }).length,
      injections_7d: evCount('injection', now - 7 * D, now),
      injections_prev_7d: evCount('injection', now - 14 * D, now - 7 * D),
      total: ev.length
    }
  };
}
async function summary() {
  const all = await readAll();
  const fb = Object.keys(all.feedback).map(function (k) { return all.feedback[k]; });
  const ev = Object.keys(all.events).map(function (k) { return all.events[k]; });
  const now = Date.now(), D = 86400000;
  const byClass = {};
  fb.forEach(function (r) {
    if (r.status !== 'new' && r.status !== 'confirmed') return;
    const c = r.defect_class || r.class_hint || 'other';
    byClass[c] = (byClass[c] || 0) + 1;
  });
  return {
    feedback_total: fb.length,
    feedback_open: fb.filter(function (r) { return r.status === 'new' || r.status === 'confirmed'; }).length,
    feedback_open_by_class: byClass,
    abstentions_7d: ev.filter(function (r) { return r.type === 'abstention' && inWindow(r.at, now - 7 * D, now); }).length,
    possible_false_abstentions_7d: ev.filter(function (r) { return r.type === 'abstention' && r.possible_false_abstention && inWindow(r.at, now - 7 * D, now); }).length,
    injections_7d: ev.filter(function (r) { return r.type === 'injection' && inWindow(r.at, now - 7 * D, now); }).length
  };
}

/* ---------- Phase ط: benchmark ids + impact snapshots ----------
   BM-FBK-#### ids come from a sequential counter in the same hash
   (field bm:counter); metric snapshots from the benchmark harness
   live as snap:<id>. Both are additive: old readers ignore them. */
async function nextBmId() {
  const all = await readAll();
  let n = (all.bmCounter || 0) + 1;
  /* never reuse an id already present on a record (counter loss guard) */
  Object.keys(all.feedback).forEach(function (k) {
    const m = /^BM-FBK-(\d{4})$/.exec(String(all.feedback[k].benchmark_case_id || ''));
    if (m && parseInt(m[1], 10) >= n) n = parseInt(m[1], 10) + 1;
  });
  await writeField('bm:counter', { n: n });
  return 'BM-FBK-' + String(n).padStart(4, '0');
}
async function putSnapshot(snap) {
  await writeField('snap:' + snap.snapshot_id, snap);
  return snap;
}
async function listSnapshots(limit) {
  const all = await readAll();
  const items = Object.keys(all.snapshots || {}).map(function (k) { return all.snapshots[k]; })
    .sort(function (a, b) { return String(b.taken_at || b.stored_at || '').localeCompare(String(a.taken_at || a.stored_at || '')); });
  return items.slice(0, Math.min(Math.max(limit || 20, 1), 50));
}
async function getSnapshot(id) {
  const all = await readAll();
  return (all.snapshots || {})[id] || null;
}

function _reset() { mem.feedback = {}; mem.events = {}; mem.snapshots = {}; mem.bmCounter = 0; }

module.exports = {
  backend: backend, DEFECT_CLASSES: DEFECT_CLASSES, FEEDBACK_STATUSES: FEEDBACK_STATUSES, EVENT_TYPES: EVENT_TYPES,
  sanitizeFeedback: sanitizeFeedback, sanitizeEvent: sanitizeEvent, redactPii: redactPii, scrubCrossField: scrubCrossField, cleanText: cleanText, qhashOf: qhashOf,
  putFeedback: putFeedback, putEvent: putEvent, getFeedback: getFeedback, updateFeedback: updateFeedback,
  listFeedback: listFeedback, listEvents: listEvents, findDuplicate: findDuplicate, findEventDuplicate: findEventDuplicate,
  digest: digest, summary: summary, _reset: _reset,
  nextBmId: nextBmId, putSnapshot: putSnapshot, listSnapshots: listSnapshots, getSnapshot: getSnapshot
};
