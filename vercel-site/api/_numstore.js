/* Numeric-override storage (universal admin number editing, 2026-12-08).
   Mirrors _textstore.js: Vercel KV hash `we:num-overrides` when KV envs
   exist; fallback Vercel Blob JSON at num-overrides/overrides.json;
   last resort per-instance memory.
   Values: {value (number|string for code fields), updated_at, updated_by,
   source}. Validation lives in num-overrides.js; this layer only persists.
   merged-v4.json / _kb-data.json are never mutated on disk — overrides are
   overlaid in memory by api/_kb.js (server facts) and mirrored client-side
   into the existing admin override system. */
const kv = require('./_kv');

const KV_HASH = 'we:num-overrides';
const BLOB_PATH = 'num-overrides/overrides.json';
const memStore = {};

function backend() {
  if (kv.enabled()) return 'kv';
  if (process.env.BLOB_READ_WRITE_TOKEN) return 'blob';
  return 'memory';
}

async function blobRead() {
  const { list } = require('@vercel/blob');
  const r = await list({ prefix: BLOB_PATH, limit: 1 });
  const b = (r.blobs || [])[0];
  if (!b) return {};
  const resp = await fetch(b.url);
  if (!resp.ok) return {};
  const j = await resp.json();
  return (j && typeof j === 'object' && !Array.isArray(j)) ? j : {};
}

async function blobWrite(obj) {
  const { put } = require('@vercel/blob');
  await put(BLOB_PATH, JSON.stringify(obj), { access: 'public', contentType: 'application/json', allowOverwrite: true });
}

/* All overrides as {key: value}. Never throws (empty object on failure). */
async function getAll() {
  try {
    const b = backend();
    if (b === 'kv') {
      const rows = await kv.cmd(['HGETALL', KV_HASH]);
      const out = {};
      if (Array.isArray(rows)) {
        for (let i = 0 + 0; i + 1 < rows.length; i += 2) {
          try { out[rows[i]] = JSON.parse(rows[i + 1]); } catch (e) {}
        }
      } else if (rows && typeof rows === 'object') {
        Object.keys(rows).forEach(function (k) {
          try { out[k] = typeof rows[k] === 'string' ? JSON.parse(rows[k]) : rows[k]; } catch (e) {}
        });
      }
      return out;
    }
    if (b === 'blob') return await blobRead();
    return Object.assign({}, memStore);
  } catch (e) { return {}; }
}

async function set(key, value) {
  const b = backend();
  if (b === 'kv') {
    const r = await kv.cmd(['HSET', KV_HASH, key, JSON.stringify(value)]);
    if (r === null) throw new Error('kv_unavailable');
    return;
  }
  if (b === 'blob') {
    const all = await blobRead();
    all[key] = value;
    await blobWrite(all);
    return;
  }
  memStore[key] = value;
}

async function remove(key) {
  const b = backend();
  if (b === 'kv') {
    const r = await kv.cmd(['HDEL', KV_HASH, key]);
    if (r === null) throw new Error('kv_unavailable');
    return r > 0;
  }
  if (b === 'blob') {
    const all = await blobRead();
    const had = Object.prototype.hasOwnProperty.call(all, key);
    delete all[key];
    await blobWrite(all);
    return had;
  }
  const had = Object.prototype.hasOwnProperty.call(memStore, key);
  delete memStore[key];
  return had;
}

function _reset() { Object.keys(memStore).forEach(function (k) { delete memStore[k]; }); }

module.exports = { getAll: getAll, set: set, remove: remove, backend: backend, KV_HASH: KV_HASH, _reset: _reset };
