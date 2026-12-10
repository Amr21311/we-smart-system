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
const storage = require('./_storage');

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

/* H1 (Phase 9): backend policy lives in _storage — production without
   KV is 'unavailable' (writes refused), never a public-Blob downgrade. */
function backend() { return storage.backend(); }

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
  if (b === 'unavailable') return { version: 0, records: {} }; /* reads degrade to base KB; writes refuse */
  return { version: mem.version, records: JSON.parse(JSON.stringify(mem.records)) };
}

/* Writes one record. When newVersion != null the kb_version counter
   is bumped ATOMICALLY (KV INCR, L5) and the actual counter value is
   returned so setFact can correct the record's kb_version stamp if a
   concurrent write moved the counter first. */
async function writeRecord(key, record, newVersion) {
  storage.assertWritable();
  const b = backend();
  if (b === 'kv') {
    const r = await kv.cmd(['HSET', KV_HASH, key, JSON.stringify(record)]);
    if (r === null) throw new Error('kv_unavailable');
    if (newVersion != null) {
      const n = await kv.cmd(['INCR', KV_VERSION]);
      if (typeof n !== 'number') throw new Error('kv_unavailable');
      return n;
    }
    return null;
  }
  if (b === 'blob') {
    const cur = await readStore();
    cur.records[key] = record;
    if (newVersion != null) cur.version = newVersion;
    await blobWritePath(BLOB_PATH, cur);
    return newVersion;
  }
  mem.records[key] = JSON.parse(JSON.stringify(record));
  if (newVersion != null) mem.version = newVersion;
  return newVersion;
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
  if (p[0] === 'conflict') return 'conflict';
  if (p[0] === 'teeg') return 'teeg';
  if (p[0] === 'text') return 'text';
  if (p[0] === 'pkg-add') return 'pkg-add';
  if (p[0] === 'sys-add') return 'sys-add';
  if (p[0] === 'code-add') return 'code-add';
  if (p[0] === 'fee-add') return 'fee-add';
  if (p[0] === 'proc-add') return 'proc-add';
  if (p[0] === 'custom') return 'custom-fields';
  if (p[0] === 'vis') return 'visibility';
  if (p[0] === 'meta') return 'meta';
  /* editability audit (2026-12-10): general content, divisions, usage
     profiles, synonyms, coach texts, KB meta (VAT), package moves */
  if (p[0] === 'gen') return 'gen-field';
  if (p[0] === 'div') return 'div-field';
  if (p[0] === 'prof') return 'prof-field';
  if (p[0] === 'syn') return 'synonym';
  if (p[0] === 'coach') return 'coach-field';
  if (p[0] === 'kbmeta') return 'kbmeta';
  if (p[0] === 'pkg-move') return 'pkg-move';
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

/* ---------- Phase 4: validity windows + effective status ----------
   A fact is SERVED AS CURRENT only when Published AND inside its
   validity window. Dates are YYYY-MM-DD strings compared against the
   Africa/Cairo calendar day, so an offer expiring "2026-12-31" stops
   being current on 2027-01-01 Cairo time. Effective status is computed
   on every read (correct even before materialization); sweepExpired()
   materializes Published→Expired transitions (audit + version bump)
   when an admin or /api/data read observes a new day. */
function todayCairo(now) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now || new Date());
  } catch (e) { return new Date().toISOString().slice(0, 10); }
}
function dateOk(d) {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const p = d.split('-');
  const y = +p[0], m = +p[1], day = +p[2];
  if (m < 1 || m > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, day));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === day;
}
function inWindow(validFrom, validTo, today) {
  if (dateOk(validFrom) && today < validFrom) return 'future';
  if (dateOk(validTo) && today > validTo) return 'expired';
  return 'current';
}
/* meta: records carry base-fact approval/validity overrides:
   value {approval_status, valid_from, valid_to}. The meta record itself
   is a Published container; the VALUE is the base fact's lifecycle. */
function metaOverrides(records) {
  const out = {};
  Object.keys(records || {}).forEach(function (k) {
    if (k.indexOf('meta:') !== 0) return;
    const r = records[k];
    const v = (r && r.value) || {};
    out[k.slice(5)] = {
      approval_status: STATUSES.indexOf(v.approval_status) !== -1 ? v.approval_status : null,
      valid_from: dateOk(v.valid_from) ? v.valid_from : null,
      valid_to: dateOk(v.valid_to) ? v.valid_to : null,
      admin_set: true,
      updated_at: r.updated_at, updated_by: r.updated_by
    };
  });
  return out;
}
/* Effective lifecycle of one fact.
   - Override record present: its status/validity govern.
   - Else meta override present: admin-set status/validity govern
     (admin-managed facts serve only when Published + in window).
   - Else base metadata status: the audited base serves as-is
     (Published/Verified/Pending Review base facts are the audited KB);
     only an admin-set validity window or status changes that.
   Returns {status, state: current|expired|future|withdrawn,
   valid_from, valid_to, admin_set}. */
function factLifecycle(factKey, recordKey, records, baseFact, today) {
  today = today || todayCairo();
  const metas = metaOverrides(records);
  const meta = metas[factKey] || null;
  const rec = recordKey ? records[recordKey] : null;
  let status, validFrom = null, validTo = null, adminSet = false;
  if (rec) {
    status = rec.approval_status;
    validFrom = dateOk(rec.valid_from) ? rec.valid_from : null;
    validTo = dateOk(rec.valid_to) ? rec.valid_to : null;
    adminSet = true;
    if (meta) { /* meta validity can narrow the window further */
      if (meta.valid_from && (!validFrom || meta.valid_from > validFrom)) validFrom = meta.valid_from;
      if (meta.valid_to && (!validTo || meta.valid_to < validTo)) validTo = meta.valid_to;
    }
  } else if (meta) {
    status = meta.approval_status || (baseFact ? baseFact.approval_status : 'Published');
    validFrom = meta.valid_from; validTo = meta.valid_to; adminSet = true;
  } else {
    status = baseFact ? baseFact.approval_status : 'Published';
    validFrom = baseFact && dateOk(baseFact.valid_from) ? baseFact.valid_from : null;
    validTo = baseFact && dateOk(baseFact.valid_to) ? baseFact.valid_to : null;
  }
  const win = inWindow(validFrom, validTo, today);
  let state;
  /* Phase 5 strict lifecycle: only Published + in-window is current.
     A non-Published override proposal does not withdraw the audited base;
     a meta status/window or a previously-published expired/future record does. */
  const recWasPublished = rec && Array.isArray(rec.history) && rec.history.some(function (h) { return h.status === 'Published'; });
  if (rec && status !== 'Published' && status !== 'Expired' && status !== 'Archived' && !meta && !recWasPublished) {
    const bStatus = baseFact ? baseFact.approval_status : 'Published';
    const bWin = inWindow(baseFact && dateOk(baseFact.valid_from) ? baseFact.valid_from : null, baseFact && dateOk(baseFact.valid_to) ? baseFact.valid_to : null, today);
    state = bStatus === 'Published' && bWin === 'current' ? 'current' : (bWin === 'expired' || bStatus === 'Expired' ? 'expired' : bWin === 'future' ? 'future' : 'withdrawn');
    return { status: bStatus, state: state, valid_from: baseFact ? baseFact.valid_from : null, valid_to: baseFact ? baseFact.valid_to : null, admin_set: false, proposal_status: status };
  }
  if (status === 'Expired' || win === 'expired') state = 'expired';
  else if (win === 'future') state = 'future';
  else if (status !== 'Published') state = 'withdrawn';
  else state = 'current';
  return { status: status, state: state, valid_from: validFrom, valid_to: validTo, admin_set: adminSet };
}
/* Serving projection: only records whose lifecycle is current reach
   employees/assistant as current values. Expired/future/withdrawn
   override records fall back to the base value (which the validity
   projection then marks non-current at the entity level). */
function servedRecords(records, today) {
  today = today || todayCairo();
  const out = {};
  Object.keys(records || {}).forEach(function (k) {
    const r = records[k];
    if (!r || r.approval_status !== 'Published') return;
    if (inWindow(r.valid_from, r.valid_to, today) !== 'current') return;
    out[k] = r;
  });
  return out;
}
/* Employee-safe validity projection (no provenance): non-current
   packages + non-current facts, keyed for client/server marking. */
function validityProjection(records, metaFacts, recordKeyFor, today) {
  today = today || todayCairo();
  const packages = {};
  const facts = {};
  const confirmations = {};
  const resolutions = conflictResolutions(records);
  const AGG = { price: 1, quota: 1, billing: 1, category: 1 };
  (metaFacts || []).forEach(function (f) {
    const rk = recordKeyFor ? recordKeyFor(f) : null;
    const lc = factLifecycle(f.fact_key, rk, records, f, today);
    if (lc.state !== 'current') {
      facts[f.fact_key] = { state: lc.state, status: lc.status, valid_from: lc.valid_from, valid_to: lc.valid_to, kind: f.kind };
      if (f.entity_type === 'package' && AGG[f.kind] && !packages[f.entity_id]) {
        packages[f.entity_id] = { state: lc.state, status: lc.status, valid_from: lc.valid_from, valid_to: lc.valid_to, kind: f.kind };
      }
    }
    if (f.entity_type === 'package') {
      const open = (f.conflict_ids || []).filter(function (id) { return !(resolutions[id] && resolutions[id].status === 'resolved'); });
      if (open.length) {
        const cur = confirmations[f.entity_id] || { state: 'audited', conflict_ids: [], scopes: [] };
        cur.conflict_ids = Array.from(new Set(cur.conflict_ids.concat(open)));
        if (cur.scopes.indexOf(f.kind) === -1) cur.scopes.push(f.kind);
        cur.state = cur.scopes.length === 1 && cur.scopes[0] === 'staff' ? 'staff-conflicted' : cur.scopes.length === 1 && cur.scopes[0] === 'billing' ? 'billing-uncertain' : cur.scopes.length === 1 && cur.scopes[0] === 'installment' ? 'installment-conflicted' : cur.scopes.length === 1 && cur.scopes[0] === 'code' ? 'code-conflicted' : 'conflicted';
        confirmations[f.entity_id] = cur;
      } else if (f.confirmation_status === 'confirmed' && !confirmations[f.entity_id]) {
        confirmations[f.entity_id] = { state: 'confirmed', conflict_ids: [], scopes: [] };
      }
    }
  });
  /* admin-added packages: lifecycle from their pkg-add record */
  Object.keys(records || {}).forEach(function (k) {
    if (k.indexOf('pkg-add:') !== 0) return;
    const r = records[k];
    const pkgId = k.split(':')[2];
    if (!pkgId || packages[pkgId]) return;
    const win = inWindow(r.valid_from, r.valid_to, today);
    let state = null;
    if (r.approval_status === 'Expired' || win === 'expired') state = 'expired';
    else if (win === 'future') state = 'future';
    else if (r.approval_status !== 'Published') state = 'withdrawn';
    if (state) packages[pkgId] = { state: state, status: r.approval_status, valid_from: dateOk(r.valid_from) ? r.valid_from : null, valid_to: dateOk(r.valid_to) ? r.valid_to : null };
  });
  return { packages: packages, facts: facts, confirmations: confirmations, today: today };
}
/* Conflict-resolution records (Phase 4): conflict:<id> → resolution. */
function conflictResolutions(records) {
  const out = {};
  Object.keys(records || {}).forEach(function (k) {
    if (k.indexOf('conflict:') !== 0) return;
    const r = records[k];
    if (r && r.value && r.value.status) out[k.slice(9)] = Object.assign({}, r.value, { updated_at: r.updated_at, updated_by: r.updated_by });
  });
  return out;
}
function teegDismissals(records) {
  const out = {};
  Object.keys(records || {}).forEach(function (k) {
    if (k.indexOf('teeg:') !== 0) return;
    const r = records[k];
    if (r && r.approval_status === 'Published' && r.value && r.value.dismissed) out[k.slice(5)] = r.value;
  });
  return out;
}
/* Materialize expiry: Published records / meta statuses past valid_to
   become Expired (history + version bump). Returns swept keys. */
async function sweepExpired(actor) {
  const today = todayCairo();
  const records = await getAllRecords();
  const swept = [];
  for (const k of Object.keys(records)) {
    const r = records[k];
    if (!r) continue;
    if (k.indexOf('meta:') === 0) {
      const v = r.value || {};
      if (dateOk(v.valid_to) && today > v.valid_to && v.approval_status !== 'Expired' && v.approval_status !== 'Archived') {
        await setFact(k, {
          value: { approval_status: 'Expired', valid_from: v.valid_from || null, valid_to: v.valid_to },
          old_value: clone(v), approval_status: 'Published',
          why: 'انتهاء صلاحية تلقائي — تجاوز تاريخ النهاية ' + v.valid_to
        }, actor || 'system');
        swept.push(k);
      }
      continue;
    }
    if (r.approval_status === 'Published' && dateOk(r.valid_to) && today > r.valid_to) {
      const out = await transitionFact(k, 'Expired', actor || 'system', 'انتهاء صلاحية تلقائي — تجاوز تاريخ النهاية ' + r.valid_to);
      if (!out.error) swept.push(k);
    }
  }
  return swept;
}

/* Metadata fact → override record key (Phase 4 knowledge manager). */
function recordKeyForFact(f) {
  if (!f || !f.fact_key) return null;
  if (f.kind === 'price') return 'pkg:' + f.entity_id + ':' + (f.field || 'price_incl');
  if (f.kind === 'quota') return 'pkg:' + f.entity_id + ':' + ((f.field === 'quota_mb' || f.field === 'mobile_internet_mb') ? 'quota_mb' : 'quota_gb');
  if (f.kind === 'billing' || f.kind === 'billing-system' || f.kind === 'fee' || f.kind === 'code' || f.kind === 'category' || f.kind === 'staff' || f.kind === 'setup' || f.kind === 'deposit' || f.kind === 'line_price' || f.kind === 'installment') return f.fact_key;
  return null; /* procedure/term facts are governed by meta + text/sys facts */
}
let _metaFactsCache = null;
function metaFacts() {
  if (_metaFactsCache) return _metaFactsCache;
  try {
    const doc = require('./_kb-metadata.json');
    _metaFactsCache = (doc && doc.metadata && doc.metadata.facts) || [];
  } catch (e) { _metaFactsCache = []; }
  return _metaFactsCache;
}

/* Numeric projection in the legacy _numstore shape {key:{value,...}}:
   unified Published num records merged over legacy entries that no
   unified record shadows. Phase 4: only records inside their validity
   window are served as current. */
async function numProjection() {
  const records = await getAllRecords();
  const legacy = await readLegacy('num');
  const out = {};
  Object.keys(legacy).forEach(function (k) {
    if (!records[k]) out[k] = legacy[k];
  });
  Object.keys(servedRecords(records)).forEach(function (k) {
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
  Object.keys(servedRecords(records)).forEach(function (k) {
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
  const layer = { pkgOverrides: {}, pkgCustomFields: {}, sysCustomFields: {}, sysOverrides: {}, addedPackages: {}, addedSystems: [], addedCodes: {}, addedFees: {}, addedProcedures: {}, hiddenPackages: {}, hiddenSystems: {}, generalOverrides: {}, divisionOverrides: {}, profileOverrides: {}, synonymOverrides: {}, coachOverrides: {}, kbmetaOverrides: {}, pkgMoves: {} };
  const pub = servedRecords(records);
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
    } else if (p[0] === 'gen' && p.length === 2) {
      layer.generalOverrides[p[1]] = clone(r.value);
    } else if (p[0] === 'div' && p.length === 3) {
      const de = layer.divisionOverrides[p[1]] || (layer.divisionOverrides[p[1]] = {});
      de[p[2]] = r.value;
    } else if (p[0] === 'prof' && p.length === 3) {
      const pe = layer.profileOverrides[p[1]] || (layer.profileOverrides[p[1]] = {});
      pe[p[2]] = r.value;
    } else if (p[0] === 'syn' && p.length === 2) {
      layer.synonymOverrides[p[1]] = clone(r.value);
    } else if (p[0] === 'coach' && p.length >= 2) {
      layer.coachOverrides[p.slice(1).join(':')] = clone(r.value);
    } else if (p[0] === 'kbmeta' && p.length === 2) {
      layer.kbmetaOverrides[p[1]] = r.value;
    } else if (p[0] === 'pkg-move' && p.length === 2) {
      layer.pkgMoves[p[1]] = r.value;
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
  const pub = servedRecords(records);
  const fields = [];
  const addedSystems = [];
  const addedPackages = {};
  const addedCodes = {};
  const addedFees = {};
  const addedProcedures = {};
  const hiddenPackages = [];
  const hiddenSystems = [];
  const extras = { gen: {}, div: {}, prof: {}, syn: {}, kbmeta: {}, moves: {} };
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
    else if (p[0] === 'gen' && p.length === 2) extras.gen[p[1]] = clone(r.value);
    else if (p[0] === 'div' && p.length === 3) (extras.div[p[1]] = extras.div[p[1]] || {})[p[2]] = r.value;
    else if (p[0] === 'prof' && p.length === 3) (extras.prof[p[1]] = extras.prof[p[1]] || {})[p[2]] = r.value;
    else if (p[0] === 'syn' && p.length === 2) extras.syn[p[1]] = clone(r.value);
    else if (p[0] === 'kbmeta' && p.length === 2) extras.kbmeta[p[1]] = r.value;
    else if (p[0] === 'pkg-move' && p.length === 2) extras.moves[p[1]] = r.value;
  });
  return {
    num: await numProjection(),
    text: await textProjection(),
    fields: fields,
    extras: extras,
    addedSystems: addedSystems,
    addedPackages: addedPackages,
    addedCodes: addedCodes,
    addedFees: addedFees,
    addedProcedures: addedProcedures,
    hiddenPackages: hiddenPackages,
    hiddenSystems: hiddenSystems,
    validity: validityProjection(records, metaFacts(), recordKeyForFact),
    conflicts: conflictResolutions(records),
    teeg_dismissals: teegDismissals(records),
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
  /* L2: validity dates are validated at the store boundary too (the
     main fact POST validates first for a clean 400; this is the
     backstop for every other caller). Only explicitly-passed dates
     are checked — inherited legacy dates never block a transition. */
  if (opts.valid_from !== undefined && opts.valid_from !== null && !dateOk(opts.valid_from)) throw new Error('bad_date');
  if (opts.valid_to !== undefined && opts.valid_to !== null && !dateOk(opts.valid_to)) throw new Error('bad_date');
  const effFrom = opts.valid_from !== undefined ? opts.valid_from : null;
  const effTo = opts.valid_to !== undefined ? opts.valid_to : null;
  if (effFrom && effTo && effFrom > effTo) throw new Error('bad_date');
  const store = await readStore();
  const prev = store.records[key] || null;
  const winFrom = opts.valid_from !== undefined ? opts.valid_from : (prev ? prev.valid_from : null);
  const winTo = opts.valid_to !== undefined ? opts.valid_to : (prev ? prev.valid_to : null);
  if (dateOk(winFrom) && dateOk(winTo) && winFrom > winTo) throw new Error('bad_date');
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
  const actualVersion = await writeRecord(key, record, servedChanged ? newVersion : null);
  let finalVersion = newVersion;
  if (servedChanged && typeof actualVersion === 'number' && actualVersion !== newVersion) {
    /* concurrent write moved the INCR counter first — restamp */
    finalVersion = actualVersion;
    record.kb_version = kbVersionString(finalVersion);
    if (record.history.length) record.history[record.history.length - 1].kb_version = record.kb_version;
    await writeRecord(key, record, null);
  }
  return { record: record, kb_version: kbVersionString(finalVersion), version: finalVersion, changed: !prev || !deepEqual(prev.value, record.value) || prev.approval_status !== status };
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

/* Phase 10: wholesale store replacement for backup restore ONLY.
   Replaces every record + the kb_version counter with the bundle's
   verified state. Callers must verify the bundle manifest first and
   audit-log the restore (api/_backup.js does both). */
async function replaceStore(records, version) {
  storage.assertWritable();
  const b = backend();
  const clean = clone(records || {});
  if (b === 'kv') {
    const old = await kvHashAll(KV_HASH);
    for (const k of Object.keys(old)) {
      if (!clean[k]) await kv.cmd(['HDEL', KV_HASH, k]);
    }
    for (const k of Object.keys(clean)) {
      const r = await kv.cmd(['HSET', KV_HASH, k, JSON.stringify(clean[k])]);
      if (r === null) throw new Error('kv_unavailable');
    }
    await kv.cmd(['SET', KV_VERSION, String(parseInt(version, 10) || 0)]);
    return;
  }
  if (b === 'blob') {
    await blobWritePath(BLOB_PATH, { version: parseInt(version, 10) || 0, records: clean });
    return;
  }
  mem.records = clean;
  mem.version = parseInt(version, 10) || 0;
}

module.exports = {
  backend: backend, getAllRecords: getAllRecords, getVersion: getVersion, kbVersion: kbVersion,
  kbVersionString: kbVersionString, kbVersionBase: kbVersionBase,
  numProjection: numProjection, textProjection: textProjection,
  adminLayer: adminLayer, layerFromRecords: layerFromRecords, getBundle: getBundle,
  setFact: setFact, transitionFact: transitionFact, archiveFact: archiveFact, restoreFact: restoreFact, replaceStore: replaceStore,
  kindOf: kindOf, isNumKey: isNumKey, deepEqual: deepEqual, publishedRecords: publishedRecords,
  cleanProvenance: cleanProvenance, cleanSourceType: cleanSourceType,
  STATUSES: STATUSES, TRANSITIONS: TRANSITIONS, SOURCE_TAG: SOURCE_TAG, KV_HASH: KV_HASH,
  todayCairo: todayCairo, dateOk: dateOk, inWindow: inWindow, metaOverrides: metaOverrides,
  factLifecycle: factLifecycle, servedRecords: servedRecords, validityProjection: validityProjection,
  conflictResolutions: conflictResolutions, teegDismissals: teegDismissals, sweepExpired: sweepExpired,
  recordKeyForFact: recordKeyForFact, metaFacts: metaFacts,
  _reset: _reset
};
