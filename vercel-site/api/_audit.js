/* Append-only admin audit log (Phase 4; hardened Phase 9 M6/H1).
   Storage: Vercel KV list `we:audit` (LPUSH + LTRIM to the newest
   5000 entries). In production without KV the store fails closed
   (H1): writes raise the audit alarm instead of downgrading to a
   public Blob JSON. Non-production Blob/memory fallbacks remain for
   preview/tests only.
   Tamper evidence: every entry carries a monotonic `seq` (KV INCR
   we:audit-seq) and a hash chain — `hash` = sha256(prev_hash + core
   fields), `prev_hash` = previous entry's hash. verifyChain() checks
   a newest-first window. Entries are written ONLY server-side at the
   real endpoints (the client audit POST was removed in Phase 9).
   log() retries a failed write once, then sets a health-visible
   alarm flag (alarm()) — auditing failure is loud, never silent.
   Entries: {at, actor, action, target, seq, prev_hash, hash, ...}.
   Actor always comes from the signed token server-side. */
'use strict';
const crypto = require('crypto');
const kv = require('./_kv');
const storage = require('./_storage');

const MAX_ENTRIES = 5000;
const BLOB_PATH = 'audit/audit-log.json';
const memLog = [];
let memSeq = 0;
let _alarm = false;
let _alarmAt = null;

function backend() { return storage.backend(); }
function alarm() { return { alarm: _alarm, at: _alarmAt, backend: backend() }; }
function setAlarm() { _alarm = true; _alarmAt = new Date().toISOString(); }

async function blobRead() {
  const { list } = require('@vercel/blob');
  const r = await list({ prefix: BLOB_PATH, limit: 1 });
  const b = (r.blobs || [])[0];
  if (!b) return [];
  const resp = await fetch(b.url);
  if (!resp.ok) return [];
  const j = await resp.json();
  return Array.isArray(j) ? j : [];
}

async function blobWrite(entries) {
  const { put } = require('@vercel/blob');
  await put(BLOB_PATH, JSON.stringify(entries), { access: 'public', contentType: 'application/json', allowOverwrite: true });
}

function entryHash(entry) {
  const core = JSON.stringify([
    entry.at, entry.actor, entry.action, entry.target, entry.seq,
    entry.old || '', entry.new || '', entry.why || '', entry.kb_version || '',
    entry.fact_key || '', entry.conflict_id || ''
  ]);
  return crypto.createHash('sha256').update(String(entry.prev_hash || '') + '|' + core, 'utf8').digest('hex');
}

/* Verify a newest-first entry window: each hashed entry's hash must
   recompute, and prev_hash must link to the next-older entry's hash.
   Legacy (pre-chain) entries without hash fields end the chain check. */
function verifyChain(entries) {
  const list = entries || [];
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!e || !e.hash) return { ok: i === 0 ? true : true, checked: i, legacy: true };
    if (entryHash(e) !== e.hash) return { ok: false, checked: i, at_seq: e.seq };
    const older = list[i + 1];
    if (older && older.hash && e.prev_hash !== older.hash) return { ok: false, checked: i, at_seq: e.seq };
  }
  return { ok: true, checked: list.length };
}

async function prevHashAndSeq(b) {
  if (b === 'kv') {
    const seq = await kv.cmd(['INCR', 'we:audit-seq']);
    if (typeof seq !== 'number') throw new Error('kv_unavailable');
    const rows = await kv.cmd(['LRANGE', 'we:audit', 0, 0]);
    let prev = '';
    if (Array.isArray(rows) && rows[0]) {
      try { const p = JSON.parse(rows[0]); prev = p.hash || ''; } catch (e) {}
    }
    return { seq: seq, prev_hash: prev };
  }
  if (b === 'blob') {
    const entries = await blobRead();
    const head = entries[0] || {};
    return { seq: (parseInt(head.seq, 10) || 0) + 1, prev_hash: head.hash || '', _blobEntries: entries };
  }
  return { seq: ++memSeq, prev_hash: (memLog[0] && memLog[0].hash) || '' };
}

async function writeEntry(entry, ctx) {
  const b = backend();
  if (b === 'kv') {
    const r = await kv.cmd(['LPUSH', 'we:audit', JSON.stringify(entry)]);
    if (r === null) throw new Error('kv_unavailable');
    await kv.cmd(['LTRIM', 'we:audit', 0, MAX_ENTRIES - 1]);
    return;
  }
  if (b === 'blob') {
    const entries = (ctx && ctx._blobEntries) || await blobRead();
    entries.unshift(entry);
    await blobWrite(entries.slice(0, MAX_ENTRIES));
    return;
  }
  if (b === 'memory') {
    memLog.unshift(entry);
    if (memLog.length > MAX_ENTRIES) memLog.length = MAX_ENTRIES;
    return;
  }
  throw storage.storageError ? storage.storageError() : new Error('storage_unavailable');
}

/* Appends one entry. Never throws (auditing must not break the
   action), but a failed write is retried once and then raises the
   alarm flag surfaced by /api/health and /api/audit. */
async function log(actor, action, target, detail) {
  const entry = {
    at: new Date().toISOString(),
    actor: String(actor || 'unknown').slice(0, 60),
    action: String(action || '').slice(0, 60),
    target: String(target == null ? '' : target).slice(0, 200)
  };
  if (detail && typeof detail === 'object') {
    if (detail.old !== undefined) entry.old = String(detail.old == null ? '—' : detail.old).slice(0, 200);
    if (detail.new !== undefined) entry.new = String(detail.new == null ? '—' : detail.new).slice(0, 200);
    if (detail.why) entry.why = String(detail.why).slice(0, 300);
    if (detail.kb_version) entry.kb_version = String(detail.kb_version).slice(0, 80);
    if (detail.source_type) entry.source_type = String(detail.source_type).slice(0, 40);
    if (detail.fact_key) entry.fact_key = String(detail.fact_key).slice(0, 200);
    if (detail.conflict_id) entry.conflict_id = String(detail.conflict_id).slice(0, 80);
  }
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const ctx = await prevHashAndSeq(backend());
      entry.seq = ctx.seq;
      entry.prev_hash = ctx.prev_hash;
      entry.hash = entryHash(entry);
      await writeEntry(entry, ctx);
      return entry;
    } catch (e) { lastErr = e; }
  }
  setAlarm();
  console.warn('[audit] write failed after retry:', lastErr && lastErr.message);
  return entry;
}

/* Newest-first entries (max `limit`). Never throws. */
async function read(limit) {
  const n = Math.min(Math.max(parseInt(limit, 10) || 100, 1), MAX_ENTRIES);
  try {
    const b = backend();
    if (b === 'kv') {
      const rows = await kv.cmd(['LRANGE', 'we:audit', 0, n - 1]);
      if (Array.isArray(rows)) {
        return rows.map(function (r) { try { return JSON.parse(r); } catch (e) { return null; } }).filter(Boolean);
      }
      return [];
    }
    if (b === 'blob') return (await blobRead()).slice(0, n);
    if (b === 'memory') return memLog.slice(0, n);
    return [];
  } catch (e) { return []; }
}

function _reset() { memLog.length = 0; memSeq = 0; _alarm = false; _alarmAt = null; }

module.exports = {
  log: log, read: read, backend: backend, MAX_ENTRIES: MAX_ENTRIES,
  alarm: alarm, verifyChain: verifyChain, entryHash: entryHash, _reset: _reset
};
