/* WE Smart 3.0 Phase 2 — unified fact-override store (closes H1).
   ONE server-side store for every admin data edit: classic package/system
   editor fields, numeric edits, text data-overrides, te.eg review accepts,
   billing corrections, added packages/systems, custom fields, visibility.
   Storage: Vercel KV hash `we:fact-overrides` + counter `we:kb-version`
   when KV envs exist; fallback Vercel Blob JSON; last resort memory.
   Legacy hashes `we:num-overrides` / `we:text-overrides` are read as a
   migration source only (unified records win; a unified record in ANY
   status shadows its legacy twin so archiving a legacy override sticks).
   Every record carries full history (nothing is hard-deleted — archive
   instead), approval status, source metadata and the kb_version it was
   published under. merged-v4.json / _kb-data.json are never mutated. */
'use strict';
const kv = require('./_kv');

const KV_HASH = 'we:fact-overrides';
const KV_VERSION = 'we:kb-version';
const BLOB_PATH = 'fact-overrides/store.json';
const LEGACY_NUM_HASH = 'we:num-overrides';
const LEGACY_TEXT_HASH = 'we:text-overrides';
const LEGACY_NUM_BLOB = 'num-overrides/overrides.json';
const LEGACY_TEXT_BLOB = 'text-overrides/overrides.json';
const SOURCE_TAG = 'تعديل أدمن — بيانات الشركة';

const STATUSES = ['Draft', 'Pending Review', 'Verified', 'Published', 'Expired', 'Archived'];
const TRANSITIONS = {
  'Draft': ['Pending Review', 'Archived'],
  'Pending Review': ['Verified', 'Draft', 'Archived'],
  'Verified': ['Published', 'Pending Review', 'Archived'],
  'Published': ['Expired', 'Archived'],
  'Expired': ['Archived', 'Draft'],
  'Archived': ['Draft']
};

const mem = { version: 0, records: {} };

function backend() {
  if (kv.enabled()) return 'kv';
  if (process.env.BLOB_READ_WRITE_TOKEN) return 'blob';
  return 'memory';
}

let _kbVersionBase = null;
function kbVersionBase() {
  if (_kbVersionBase != null) return _kbVersionBase;
  try {
    const doc = require('./_kb-metadata.json');
    _kbVersionBase = (doc && doc.kb_version_base) || 'kb-base';
  } catch (e) { _kbVersionBase = 'kb-base'; }
  return _kbVersionBase;
}
function kbVersionString(counter) { return kbVersionBase() + '.' + counter; }

/* ---------- low-level persistence ---------- */
async function blobReadPath(p) {
  const { list } = require('@vercel/blob');
  const r = await list({ prefix: p, limit: 1 });
  const b = (r.blobs || [])[0];
  if (!b) return null;
  const resp = await fetch(b.url);
  if (!resp.ok) return null;
  return await resp.json();
}
async function blobWritePath(p, obj) {
  const { put } = require('@vercel/blob');
  await put(p, JSON.stringify(obj), { access: 'public', contentType: 'application/json', allowOverwrite: true });
}
async function kvHashAll(hash) {
  const rows = await kv.cmd(['HGETALL', hash]);
  const out = {};
  if (Array.isArray(rows)) {
    for (let i = 0; i + 1 < rows.length; i += 2) {
      try { out[rows[i]] = JSON.parse(rows[i + 1]); } catch (e) {}
    }
  } else if (rows && typeof rows === 'object') {
    Object.keys(rows).forEach(function (k) {
      try { out[k] = typeof rows[k] === 'string' ? JSON.parse(rows[k]) : rows[k]; } catch (e) {}
    });
  }
  return out;
}

async function readStore() {
  const b = backend();
  if (b === 'kv') {
    const records = await kvHashAll(KV_HASH);
    const v = await kv.cmd(['GET', KV_VERSION]);
    return { version: parseInt(v, 10) || 0, records: records };
  }
  if (b === 'blob') {
    const j = await blobReadPath(BLOB_PATH);
    if (j && typeof j === 'object') return { version: j.version || 0, records: j.records || {} };
    return { version: 0, records: {} };
  }
  return { version: mem.version, records: JSON.parse(JSON.stringify(mem.records)) };
}

async function writeRecord(key, record, newVersion) {
  const b = backend();
  if (b === 'kv') {
    const r = await kv.cmd(['HSET', KV_HASH, key, JSON.stringify(record)]);
    if (r === null) throw new Error('kv_unavailable');
    if (newVersion != null) await kv.cmd(['SET', KV_VERSION, String(newVersion)]);
    return;
  }
  if (b === 'blob') {
    const cur = await readStore();
    cur.records[key] = record;
    if (newVersion != null) cur.version = newVersion;
    await blobWritePath(BLOB_PATH, cur);
    return;
  }
  mem.records[key] = JSON.parse(JSON.stringify(record));
  if (newVersion != null) mem.version = newVersion;
}

async function readLegacy(kind) {
  try {
    const b = backend();
    if (b === 'kv') return await kvHashAll(kind === 'num' ? LEGACY_NUM_HASH : LEGACY_TEXT_HASH);
    if (b === 'blob') {
      const j = await blobReadPath(kind === 'num' ? LEGACY_NUM_BLOB : LEGACY_TEXT_BLOB);
      return (j && typeof j === 'object' && !Array.isArray(j)) ? j : {};
    }
    return {};
  } catch (e) { return {}; }
}

/* ---------- key grammar / kinds ---------- */
function kindOf(key) {
  const p = String(key).split(':');
  if (p[0] === 'text') return 'text';
  if (p[0] === 'pkg-add') return 'pkg-add';
  if (p[0] === 'sys-add') return 'sys-add';
  if (p[0] === 'code-add') return 'code-add';
  if (p[0] === 'fee-add') return 'fee-add';
  if (p[0] === 'proc-add') return 'proc-add';
  if (p[0] === 'custom') return 'custom-fields';
  if (p[0] === 'vis') return 'visibility';
  if (p[0] === 'meta') return 'meta';
  if (p[0] === 'sys') return 'sys-field';
  if (p[0] === 'pkg') return 'pkg-field';
  return 'num'; /* fee/genfee/inst/code/gencode/matrix */
}
const NUM_PKG_FIELDS = { price_incl: 1, price_egp: 1, price_excl: 1, price_excl_monthly: 1, price_incl_monthly: 1, setup_incl: 1, line_price_incl: 1, deposit: 1, deposit_egp: 1, staff50_price_incl: 1, quota_gb: 1, quota_total_gb: 1, quota_mb: 1, mobile_internet_gb: 1, mobile_internet_mb: 1, home_internet_gb: 1, home_internet_super_gb: 1, adsl_gb: 1, speed_mbps: 1, upload_mbps: 1, code: 1, cancel_code: 1 };
function isNumKey(key) {
  const p = String(key).split(':');
  if (['fee', 'genfee', 'inst', 'code', 'gencode', 'matrix'].indexOf(p[0]) !== -1) return true;
  if (p[0] === 'pkg' && p.length === 3 && NUM_PKG_FIELDS[p[2]]) return true;
  return false;
}
function deepEqual(a, b) {
  try { return JSON.stringify(a) === JSON.stringify(b); } catch (e) { return a === b; }
}
function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }

/* ---------- reads ---------- */
async function getAllRecords() {
  const s = await readStore();
  return s.records || {};
}
async function getVersion() {
  const s = await readStore();
  return s.version || 0;
}
async function kbVersion() { return kbVersionString(await getVersion()); }
function publishedRecords(records) {
  const out = {};
  Object.keys(records || {}).forEach(function (k) {
    const r = records[k];
    if (r && r.approval_status === 'Published') out[k] = r;
  });
  return out;
}

/* Numeric projection in the legacy _numstore shape {key:{value,...}}:
   unified Published num records merged over legacy entries that no
   unified record shadows. */
async function numProjection() {
  const records = await getAllRecords();
  const legacy = await readLegacy('num');
  const out = {};
  Object.keys(legacy).forEach(function (k) {
    if (!records[k]) out[k] = legacy[k];
  });
  Object.keys(publishedRecords(records)).forEach(function (k) {
    if (!isNumKey(k)) return;
    const r = records[k];
    out[k] = { value: r.value, source: r.source_type === 'te.eg' ? 'te.eg' : SOURCE_TAG, updated_at: r.updated_at, updated_by: r.updated_by };
  });
  return out;
}

/* Text projection in the legacy _textstore shape. */
async function textProjection() {
  const records = await getAllRecords();
  const legacy = await readLegacy('text');
  const out = {};
  Object.keys(legacy).forEach(function (k) {
    if (!records['text:' + k]) out[k] = legacy[k];
  });
  Object.keys(publishedRecords(records)).forEach(function (k) {
    if (k.indexOf('text:') !== 0) return;
    const r = records[k];
    out[k.slice(5)] = Object.assign({}, r.value, { updated_at: r.updated_at, updated_by: r.updated_by });
  });
  return out;
}

/* Client admin-layer projection (the shape js/store.js merges):
   classic kinds only — numeric pkg fields travel via numProjection and
   are mirrored client-side by textedit.js, exactly as before. */
function layerFromRecords(records) {
  const layer = { pkgOverrides: {}, pkgCustomFields: {}, sysCustomFields: {}, sysOverrides: {}, addedPackages: {}, addedSystems: [], addedCodes: {}, addedFees: {}, addedProcedures: {}, hiddenPackages: {}, hiddenSystems: {} };
  const pub = publishedRecords(records);
  Object.keys(pub).sort().forEach(function (key) {
    const r = pub[key];
    const p = key.split(':');
    if (p[0] === 'pkg' && p.length === 3) {
      if (isNumKey(key)) return;
      const e = layer.pkgOverrides[p[1]] || (layer.pkgOverrides[p[1]] = {});
      e[p[2]] = r.value;
      e._updated_at = String(r.updated_at || '').slice(0, 10);
      if (r.source_type === 'te.eg') e._source = 'te.eg';
    } else if (p[0] === 'sys' && p.length === 3) {
      const e = layer.sysOverrides[p[1]] || (layer.sysOverrides[p[1]] = {});
      e[p[2]] = r.value;
      e._updated_at = String(r.updated_at || '').slice(0, 10);
    } else if (p[0] === 'pkg-add' && p.length === 3) {
      (layer.addedPackages[p[1]] = layer.addedPackages[p[1]] || []).push(clone(r.value));
    } else if (p[0] === 'sys-add' && p.length === 2) {
      layer.addedSystems.push(clone(r.value));
    } else if (p[0] === 'code-add' && p.length === 3) {
      (layer.addedCodes[p[1]] = layer.addedCodes[p[1]] || []).push(clone(r.value));
    } else if (p[0] === 'fee-add' && p.length === 3) {
      (layer.addedFees[p[1]] = layer.addedFees[p[1]] || []).push(clone(r.value));
    } else if (p[0] === 'proc-add' && p.length === 3) {
      (layer.addedProcedures[p[1]] = layer.addedProcedures[p[1]] || []).push(clone(r.value));
    } else if (p[0] === 'custom' && p.length === 3) {
      if (p[1] === 'pkg') layer.pkgCustomFields[p[2]] = clone(r.value);
      else layer.sysCustomFields[p[2]] = clone(r.value);
    } else if (p[0] === 'vis' && p.length === 3) {
      if (r.value) { if (p[1] === 'pkg') layer.hiddenPackages[p[2]] = true; else layer.hiddenSystems[p[2]] = true; }
    }
  });
  return layer;
}
async function adminLayer() {
  return layerFromRecords(await getAllRecords());
}

/* Bundle consumed by api/_kb.js to overlay the server KB copy. */
async function getBundle() {
  const records = await getAllRecords();
  const pub = publishedRecords(records);
  const fields = [];
  const addedSystems = [];
  const addedPackages = {};
  const addedCodes = {};
  const addedFees = {};
  const addedProcedures = {};
  const hiddenPackages = [];
  const hiddenSystems = [];
  Object.keys(pub).sort().forEach(function (key) {
    const r = pub[key];
    const p = key.split(':');
    if (p[0] === 'sys-add') addedSystems.push(clone(r.value));
    else if (p[0] === 'pkg-add') (addedPackages[p[1]] = addedPackages[p[1]] || []).push(clone(r.value));
    else if (p[0] === 'code-add') (addedCodes[p[1]] = addedCodes[p[1]] || []).push(clone(r.value));
    else if (p[0] === 'fee-add') (addedFees[p[1]] = addedFees[p[1]] || []).push(clone(r.value));
    else if (p[0] === 'proc-add') (addedProcedures[p[1]] = addedProcedures[p[1]] || []).push(clone(r.value));
    else if (p[0] === 'vis') { if (r.value) (p[1] === 'pkg' ? hiddenPackages : hiddenSystems).push(p[2]); }
    else if ((p[0] === 'pkg' || p[0] === 'sys') && p.length === 3 && !isNumKey(key)) fields.push({ key: key, value: r.value });
  });
  return {
    num: await numProjection(),
    text: await textProjection(),
    fields: fields,
    addedSystems: addedSystems,
    addedPackages: addedPackages,
    addedCodes: addedCodes,
    addedFees: addedFees,
    addedProcedures: addedProcedures,
    hiddenPackages: hiddenPackages,
    hiddenSystems: hiddenSystems,
    kb_version: kbVersionString(await getVersion())
  };
}

/* ---------- writes ---------- */
function cleanWhy(w) { return w == null ? '' : String(w).slice(0, 300); }
function cleanSourceType(s) {
  return ['pdf', 'wiki', 'te.eg', 'bss', 'admin-manual', 'excel', 'word', 'document', 'ocr'].indexOf(s) !== -1 ? s : 'admin-manual';
}
/* Phase 3: internal extraction provenance. Admin-only — projections to
   employees (num/text/layer) never include it; the provenance-leak test
   guards that. Whitelisted + capped so a client cannot smuggle payloads. */
function cleanProvenance(p, prev) {
  const src = (p && typeof p === 'object') ? p : (prev && typeof prev === 'object' ? prev : null);
  if (!src) return null;
  function s(v, max) { return v == null ? null : String(v).slice(0, max || 300); }
  function n(v) { const x = Number(v); return isFinite(x) ? x : null; }
  function arr(v, maxItems, maxLen) {
    if (!Array.isArray(v)) return [];
    return v.slice(0, maxItems).map(function (x) { return String(x == null ? '' : x).slice(0, maxLen); });
  }
  return {
    document_id: s(src.document_id, 80), file_name: s(src.file_name, 200),
    page: src.page != null ? n(src.page) : null, sheet: s(src.sheet, 120),
    table_id: s(src.table_id, 80),
    row_index: src.row_index != null ? n(src.row_index) : null,
    col_index: src.col_index != null ? n(src.col_index) : null,
    row_context: arr(src.row_context, 12, 400), header_context: arr(src.header_context, 12, 200),
    label: s(src.label, 300), cell_text: s(src.cell_text, 500), heading: s(src.heading, 300),
    method: s(src.method, 40), extractor: s(src.extractor, 40),
    confidence: src.confidence != null ? n(src.confidence) : null,
    ocr_confidence: src.ocr_confidence != null ? n(src.ocr_confidence) : null,
    candidate_id: s(src.candidate_id, 100),
    reviewer: s(src.reviewer, 60), reviewed_at: s(src.reviewed_at, 40),
    edited: !!src.edited
  };
}

/* Set (create or update) one fact record. opts: {value, old_value, why,
   source_type, source_ref, approval_status, valid_from, valid_to}.
   Bumps kb_version when the served (Published) set changes. */
async function setFact(key, opts, actor) {
  opts = opts || {};
  const store = await readStore();
  const prev = store.records[key] || null;
  const status = STATUSES.indexOf(opts.approval_status) !== -1 ? opts.approval_status : (prev ? prev.approval_status : 'Published');
  const prevPublished = prev && prev.approval_status === 'Published';
  const nowPublished = status === 'Published';
  const servedChanged = nowPublished || prevPublished;
  const newVersion = servedChanged ? (store.version || 0) + 1 : (store.version || 0);
  const now = new Date().toISOString();
  const oldValue = opts.old_value !== undefined ? opts.old_value : (prev ? prev.value : null);
  const record = {
    key: key,
    kind: kindOf(key),
    value: opts.value === undefined ? (prev ? prev.value : null) : opts.value,
    old_value: oldValue === undefined ? null : oldValue,
    source_type: cleanSourceType(opts.source_type || (prev && prev.source_type)),
    source_ref: opts.source_ref != null ? String(opts.source_ref).slice(0, 200) : (prev ? prev.source_ref || null : null),
    provenance: cleanProvenance(opts.provenance, prev ? prev.provenance : null),
    why: cleanWhy(opts.why),
    updated_by: String(actor || 'admin').slice(0, 60),
    updated_at: now,
    approval_status: status,
    valid_from: opts.valid_from !== undefined ? opts.valid_from : (prev ? prev.valid_from : null),
    valid_to: opts.valid_to !== undefined ? opts.valid_to : (prev ? prev.valid_to : null),
    kb_version: kbVersionString(newVersion),
    history: (prev && Array.isArray(prev.history) ? prev.history.slice() : [])
  };
  record.history.push({
    value: record.value, old_value: record.old_value, by: record.updated_by, at: now,
    why: record.why, status: status, kb_version: record.kb_version,
    provenance: record.provenance ? {
      document_id: record.provenance.document_id, page: record.provenance.page,
      confidence: record.provenance.confidence, candidate_id: record.provenance.candidate_id,
      reviewer: record.provenance.reviewer, reviewed_at: record.provenance.reviewed_at
    } : null
  });
  await writeRecord(key, record, servedChanged ? newVersion : null);
  return { record: record, kb_version: kbVersionString(newVersion), version: newVersion, changed: !prev || !deepEqual(prev.value, record.value) || prev.approval_status !== status };
}

async function transitionFact(key, toStatus, actor, why) {
  const store = await readStore();
  const prev = store.records[key];
  if (!prev) return { error: 'not_found' };
  if (STATUSES.indexOf(toStatus) === -1) return { error: 'bad_status' };
  const allowed = TRANSITIONS[prev.approval_status] || [];
  if (allowed.indexOf(toStatus) === -1) return { error: 'bad_transition', from: prev.approval_status, to: toStatus, allowed: allowed };
  return setFact(key, { value: prev.value, old_value: prev.value, approval_status: toStatus, why: why || ('حالة الاعتماد: ' + prev.approval_status + ' → ' + toStatus) }, actor);
}

async function archiveFact(key, actor, why) {
  const store = await readStore();
  const prev = store.records[key];
  if (!prev) {
    /* shadow a legacy-only override so archiving it actually sticks */
    let legacyVal;
    if (key.indexOf('text:') === 0) {
      const lt = await readLegacy('text');
      legacyVal = lt[key.slice(5)];
    } else if (isNumKey(key)) {
      const ln = await readLegacy('num');
      legacyVal = ln[key] && ln[key].value !== undefined ? ln[key].value : undefined;
    }
    if (legacyVal === undefined) return { removed: false, kb_version: kbVersionString(store.version || 0) };
    const out = await setFact(key, { value: clone(legacyVal), old_value: clone(legacyVal), approval_status: 'Archived', why: why || 'أرشفة تعديل قديم (ترحيل)' }, actor);
    return { removed: true, record: out.record, kb_version: out.kb_version };
  }
  if (prev.approval_status === 'Archived') return { removed: false, record: prev, kb_version: kbVersionString(store.version || 0) };
  const out = await setFact(key, { value: prev.value, old_value: prev.value, approval_status: 'Archived', why: why || 'أرشفة (استعادة القيمة الأصلية)' }, actor);
  return { removed: true, record: out.record, kb_version: out.kb_version };
}

async function restoreFact(key, historyIndex, actor) {
  const store = await readStore();
  const prev = store.records[key];
  if (!prev || !Array.isArray(prev.history)) return { error: 'not_found' };
  const idx = Number(historyIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx >= prev.history.length) return { error: 'bad_history_index' };
  const target = prev.history[idx];
  return setFact(key, { value: clone(target.value), old_value: prev.value, approval_status: 'Published', why: 'استعادة نسخة سابقة (#' + idx + ' بتاريخ ' + String(target.at || '').slice(0, 10) + ')' }, actor);
}

function _reset() {
  mem.version = 0;
  mem.records = {};
}

module.exports = {
  backend: backend, getAllRecords: getAllRecords, getVersion: getVersion, kbVersion: kbVersion,
  kbVersionString: kbVersionString, kbVersionBase: kbVersionBase,
  numProjection: numProjection, textProjection: textProjection,
  adminLayer: adminLayer, layerFromRecords: layerFromRecords, getBundle: getBundle,
  setFact: setFact, transitionFact: transitionFact, archiveFact: archiveFact, restoreFact: restoreFact,
  kindOf: kindOf, isNumKey: isNumKey, deepEqual: deepEqual, publishedRecords: publishedRecords,
  cleanProvenance: cleanProvenance, cleanSourceType: cleanSourceType,
  STATUSES: STATUSES, TRANSITIONS: TRANSITIONS, SOURCE_TAG: SOURCE_TAG, KV_HASH: KV_HASH,
  _reset: _reset
};
