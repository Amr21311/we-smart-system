/* WE Smart 3.0 Phase 3 — document-intelligence store (admin-only data).
   Holds source-document registrations and extraction review candidates.
   Storage mirrors _factstore: Vercel KV hash `we:kb-docs` when KV envs
   exist; fallback Vercel Blob JSON; last resort memory (tests/dev).
   Candidates are NEVER published from here — approval goes through the
   unified fact store in fact-overrides.js. Provenance stored here is
   internal and must never reach employee payloads. */
'use strict';
const kv = require('./_kv');
const storage = require('./_storage');

const KV_HASH = 'we:kb-docs';
const BLOB_PATH = 'doc-intelligence/store.json';
const mem = { docs: {}, candidates: {} };

/* H1 (Phase 9): production without KV refuses writes (503) instead
   of downgrading admin-only doc data to a public Blob JSON. */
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
    const docs = {}, candidates = {};
    Object.keys(all).forEach(function (k) {
      if (k.indexOf('doc:') === 0) docs[k.slice(4)] = all[k];
      else if (k.indexOf('cand:') === 0) candidates[k.slice(5)] = all[k];
    });
    return { docs: docs, candidates: candidates };
  }
  if (b === 'blob') {
    const j = await blobRead();
    return { docs: (j && j.docs) || {}, candidates: (j && j.candidates) || {} };
  }
  if (b === 'unavailable') return { docs: {}, candidates: {} };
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
    if (field.indexOf('doc:') === 0) cur.docs[field.slice(4)] = value;
    else cur.candidates[field.slice(5)] = value;
    await blobWrite(cur);
    return;
  }
  if (field.indexOf('doc:') === 0) mem.docs[field.slice(4)] = clone(value);
  else mem.candidates[field.slice(5)] = clone(value);
}
async function writeMany(entries) {
  storage.assertWritable();
  const b = backend();
  if (b === 'blob') {
    const cur = await readAll();
    entries.forEach(function (e) {
      if (e.field.indexOf('doc:') === 0) cur.docs[e.field.slice(4)] = e.value;
      else cur.candidates[e.field.slice(5)] = e.value;
    });
    await blobWrite(cur);
    return;
  }
  for (const e of entries) await writeField(e.field, e.value);
}

/* ---------- sanitizers (server never trusts client candidate shape) ---------- */
function sStr(v, max) { return v == null ? null : String(v).slice(0, max || 500); }
function sNum(v) { const n = Number(v); return isFinite(n) ? n : null; }
function sStrArr(v, maxItems, maxLen) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, maxItems).map(function (x) { return String(x == null ? '' : x).slice(0, maxLen); });
}
const CAND_TYPES = ['price', 'quota', 'code', 'fee', 'term', 'procedure', 'deposit', 'speed', 'minutes'];
function sanitizeProvenance(p, doc) {
  p = p && typeof p === 'object' ? p : {};
  return {
    document_id: doc ? doc.id : sStr(p.document_id, 80),
    file_name: doc ? doc.file_name : sStr(p.file_name, 200),
    page: p.page != null ? sNum(p.page) : null,
    sheet: sStr(p.sheet, 120),
    table_id: sStr(p.table_id, 80),
    row_index: p.row_index != null ? sNum(p.row_index) : null,
    col_index: p.col_index != null ? sNum(p.col_index) : null,
    row_context: sStrArr(p.row_context, 12, 400),
    header_context: sStrArr(p.header_context, 12, 200),
    label: sStr(p.label, 300),
    cell_text: sStr(p.cell_text, 500),
    heading: sStr(p.heading, 300),
    method: sStr(p.method, 40) || 'table',
    extractor: sStr(p.extractor, 40),
    ocr_confidence: p.ocr_confidence != null ? sNum(p.ocr_confidence) : null,
    manual_review: !!p.manual_review
  };
}
function sanitizeCandidate(raw, doc) {
  if (!raw || typeof raw !== 'object') return null;
  const type = CAND_TYPES.indexOf(raw.type) !== -1 ? raw.type : 'term';
  let value = raw.value;
  if (typeof value === 'string') value = value.slice(0, 5000);
  else if (typeof value === 'number') { if (!isFinite(value)) return null; }
  else if (value != null) value = String(value).slice(0, 5000);
  const confRaw = Number(raw.confidence);
  const confidence = isFinite(confRaw) ? Math.max(0.05, Math.min(0.99, Math.round(confRaw * 1000) / 1000)) : 0.5;
  const matchCands = Array.isArray(raw.match_candidates) ? raw.match_candidates.slice(0, 6).map(function (m) {
    return { package_id: sStr(m && m.package_id, 80), system_id: sStr(m && m.system_id, 80), name: sStr(m && m.name, 200), score: sNum(m && m.score) };
  }).filter(function (m) { return m.package_id; }) : [];
  return {
    id: sStr(raw.candidate_id || raw.id, 100) || ('cand-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)),
    document_id: doc.id,
    type: type,
    value: value,
    title: sStr(raw.title, 300),
    field: sStr(raw.field, 60),
    field_label: sStr(raw.field_label, 300),
    fee_name: sStr(raw.fee_name, 200),
    target_key: typeof raw.target_key === 'string' && raw.target_key.length <= 200 ? raw.target_key : null,
    package_id: sStr(raw.package_id, 80),
    system_id: sStr(raw.system_id, 80),
    match_status: ['matched', 'ambiguous', 'unmatched'].indexOf(raw.match_status) !== -1 ? raw.match_status : 'unmatched',
    match_candidates: matchCands,
    confidence: confidence,
    low_confidence: confidence < 0.75,
    merged_cell: !!raw.merged_cell,
    multiple_numbers: !!raw.multiple_numbers,
    append: !!raw.append,
    status: 'Pending Review',
    comparison: ['duplicate', 'conflict', 'new', 'ambiguous', 'unmatched'].indexOf(raw.comparison) !== -1 ? raw.comparison : 'unmatched',
    current_value: (typeof raw.current_value === 'number' || typeof raw.current_value === 'string') ? raw.current_value : null,
    provenance: sanitizeProvenance(raw.provenance, doc),
    created_at: new Date().toISOString(),
    reviewed_by: null, reviewed_at: null, review_note: null,
    published_key: null, edited_value: null
  };
}
function sanitizeCoverage(cov) {
  if (!Array.isArray(cov)) return [];
  return cov.slice(0, 400).map(function (c) {
    c = c && typeof c === 'object' ? c : {};
    return {
      page: c.page != null ? sNum(c.page) : null,
      sheet: sStr(c.sheet, 120),
      char_count: sNum(c.char_count) || 0,
      item_count: sNum(c.item_count) || 0,
      image_count: sNum(c.image_count) || 0,
      status: sStr(c.status, 30) || 'text',
      ocr_confidence: c.ocr_confidence != null ? sNum(c.ocr_confidence) : null,
      note: sStr(c.note, 200) || ''
    };
  });
}

/* ---------- documents ---------- */
async function putDoc(doc) { await writeField('doc:' + doc.id, doc); return doc; }
async function getDoc(id) { const all = await readAll(); return all.docs[id] || null; }
async function listDocs() {
  const all = await readAll();
  return Object.keys(all.docs).map(function (k) { return all.docs[k]; })
    .sort(function (a, b) { return String(b.created_at || '').localeCompare(String(a.created_at || '')); });
}
async function updateDoc(id, patch) {
  const doc = await getDoc(id);
  if (!doc) return null;
  Object.assign(doc, patch || {});
  doc.updated_at = new Date().toISOString();
  await putDoc(doc);
  return doc;
}

/* ---------- candidates ---------- */
async function putCandidates(doc, rawList) {
  const entries = [], clean = [];
  (rawList || []).forEach(function (raw) {
    const c = sanitizeCandidate(raw, doc);
    if (!c) return;
    clean.push(c);
    entries.push({ field: 'cand:' + c.id, value: c });
  });
  if (entries.length) await writeMany(entries);
  return clean;
}
async function getCandidate(id) { const all = await readAll(); return all.candidates[id] || null; }
async function updateCandidate(id, patch) {
  const c = await getCandidate(id);
  if (!c) return null;
  Object.assign(c, patch || {});
  await writeField('cand:' + id, c);
  return c;
}
async function listCandidates(filter) {
  filter = filter || {};
  const all = await readAll();
  let list = Object.keys(all.candidates).map(function (k) { return all.candidates[k]; });
  if (filter.document_id) list = list.filter(function (c) { return c.document_id === filter.document_id; });
  if (filter.status) list = list.filter(function (c) { return c.status === filter.status; });
  if (filter.comparison) list = list.filter(function (c) { return c.comparison === filter.comparison; });
  if (filter.type) list = list.filter(function (c) { return c.type === filter.type; });
  if (filter.low_confidence) list = list.filter(function (c) { return c.low_confidence; });
  if (filter.q) {
    const q = String(filter.q).toLowerCase();
    list = list.filter(function (c) {
      return JSON.stringify([c.value, c.field_label, c.package_id, c.system_id, c.target_key, c.title]).toLowerCase().indexOf(q) !== -1;
    });
  }
  list.sort(function (a, b) {
    const rank = function (c) { return c.status === 'Pending Review' ? 0 : 1; };
    return rank(a) - rank(b) || String(a.created_at || '').localeCompare(String(b.created_at || ''));
  });
  const total = list.length;
  const offset = Math.max(0, Number(filter.offset) || 0);
  const limit = Math.min(200, Math.max(1, Number(filter.limit) || 50));
  return { total: total, items: list.slice(offset, offset + limit) };
}
async function candidateCounts() {
  const all = await readAll();
  const counts = { total: 0, pending: 0, approved: 0, rejected: 0, low_confidence_pending: 0, conflicts_pending: 0, duplicates_pending: 0 };
  Object.keys(all.candidates).forEach(function (k) {
    const c = all.candidates[k]; counts.total++;
    if (c.status === 'Pending Review') {
      counts.pending++;
      if (c.low_confidence) counts.low_confidence_pending++;
      if (c.comparison === 'conflict') counts.conflicts_pending++;
      if (c.comparison === 'duplicate') counts.duplicates_pending++;
    } else if (c.status === 'Approved') counts.approved++;
    else if (c.status === 'Rejected') counts.rejected++;
  });
  return counts;
}
/* Phase 10: raw candidate write for backup restore — preserves the
   reviewed status/history exactly (putCandidates sanitizes new
   extractions back to Pending Review, which restore must not do). */
async function putCandidateRaw(c) { await writeField('cand:' + c.id, c); return c; }
function _reset() { mem.docs = {}; mem.candidates = {}; }

module.exports = {
  backend: backend, KV_HASH: KV_HASH,
  putDoc: putDoc, getDoc: getDoc, listDocs: listDocs, updateDoc: updateDoc,
  putCandidates: putCandidates, putCandidateRaw: putCandidateRaw, getCandidate: getCandidate, updateCandidate: updateCandidate,
  listCandidates: listCandidates, candidateCounts: candidateCounts,
  sanitizeCandidate: sanitizeCandidate, sanitizeCoverage: sanitizeCoverage, sanitizeProvenance: sanitizeProvenance,
  _reset: _reset
};
