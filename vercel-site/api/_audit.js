/* Append-only admin audit log (Phase 4 security closure).
   Storage choice: Vercel KV list `we:audit` (LPUSH + LTRIM to the newest
   500 entries) when KV envs exist — atomic appends, shared across instances.
   Fallback: Vercel Blob JSON at audit/audit-log.json (read-modify-write;
   concurrent admin actions could race — acceptable for a single-admin app,
   and documented here). Last resort: per-instance memory (entries lost on
   cold start — only when neither KV nor Blob is configured).
   Entries: {at, actor, action, target}. Actor always comes from the signed
   token server-side, never from the request body. */
const kv = require('./_kv');

const MAX_ENTRIES = 500;
const BLOB_PATH = 'audit/audit-log.json';
const memLog = [];

function backend() {
  if (kv.enabled()) return 'kv';
  if (process.env.BLOB_READ_WRITE_TOKEN) return 'blob';
  return 'memory';
}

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

/* Appends one entry. Never throws (auditing must not break the action).
   Phase 2: optional detail {old, new, why, kb_version, source_type} is
   stored alongside (closes L11 — every fact edit logs old→new with
   who/when/why). Existing 3-arg callers are unaffected. */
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
  try {
    const b = backend();
    if (b === 'kv') {
      await kv.cmd(['LPUSH', 'we:audit', JSON.stringify(entry)]);
      await kv.cmd(['LTRIM', 'we:audit', 0, MAX_ENTRIES - 1]);
    } else if (b === 'blob') {
      const entries = await blobRead();
      entries.unshift(entry);
      await blobWrite(entries.slice(0, MAX_ENTRIES));
    } else {
      memLog.unshift(entry);
      if (memLog.length > MAX_ENTRIES) memLog.length = MAX_ENTRIES;
    }
  } catch (e) {}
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
    return memLog.slice(0, n);
  } catch (e) { return []; }
}

function _reset() { memLog.length = 0; }

module.exports = { log: log, read: read, backend: backend, MAX_ENTRIES: MAX_ENTRIES, _reset: _reset };
