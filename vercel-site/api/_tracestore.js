/* WE Sales Hub — Runtime Integrity request-trace store (2026-12-10 brief).
   One structured trace per assistant question, keyed by Request ID, so an
   admin can prove exactly which code/data/selection produced an answer.
   Storage mirrors _healthstore: KV hash `we:traces`, memory fallback in
   dev/tests. Traces NEVER contain secrets: keys matching credential
   patterns are stripped, long digit runs are redacted, fields are capped. */
'use strict';
const kv = require('./_kv');
const storage = require('./_storage');

const KV_HASH = 'we:traces';
const MAX_TRACES = 300;
const mem = {};

function backend() { return storage.backend(); }
function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }

const SECRET_KEY = /(pass|secret|token|api[_-]?key|auth|cookie|credential)/i;
function sanitize(v, depth) {
  if (depth > 6) return null;
  if (typeof v === 'string') {
    return v.replace(/\d{11,}/g, '[redacted]').slice(0, 4000);
  }
  if (typeof v === 'number' || typeof v === 'boolean' || v == null) return v;
  if (Array.isArray(v)) return v.slice(0, 40).map(x => sanitize(x, depth + 1));
  if (typeof v === 'object') {
    const out = {};
    Object.keys(v).slice(0, 60).forEach(k => {
      if (SECRET_KEY.test(k)) return;
      out[k] = sanitize(v[k], depth + 1);
    });
    return out;
  }
  return null;
}

async function kvAll() {
  const rows = await kv.cmd(['HGETALL', KV_HASH]);
  const out = {};
  if (Array.isArray(rows)) {
    for (let i = 0; i + 1 < rows.length; i += 2) { try { out[rows[i]] = JSON.parse(rows[i + 1]); } catch (e) {} }
  } else if (rows && typeof rows === 'object') {
    Object.keys(rows).forEach(k => { try { out[k] = typeof rows[k] === 'string' ? JSON.parse(rows[k]) : rows[k]; } catch (e) {} });
  }
  return out;
}

async function put(trace) {
  const clean = sanitize(trace, 0);
  if (!clean || !clean.requestId) return { ok: false, reason: 'bad_trace' };
  clean.storedAt = new Date().toISOString();
  if (backend() === 'kv') {
    await kv.cmd(['HSET', KV_HASH, clean.requestId, JSON.stringify(clean)]);
    const all = await kvAll();
    const ids = Object.keys(all).sort((a, b) => String(all[a].storedAt || '').localeCompare(String(all[b].storedAt || '')));
    while (ids.length > MAX_TRACES) { await kv.cmd(['HDEL', KV_HASH, ids.shift()]); }
  } else {
    mem[clean.requestId] = clean;
    const ids = Object.keys(mem).sort((a, b) => String(mem[a].storedAt || '').localeCompare(String(mem[b].storedAt || '')));
    while (ids.length > MAX_TRACES) delete mem[ids.shift()];
  }
  return { ok: true, requestId: clean.requestId };
}

async function get(id) {
  if (backend() === 'kv') {
    const raw = await kv.cmd(['HGET', KV_HASH, String(id || '')]);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (e) { return null; }
  }
  return clone(mem[String(id || '')] || null);
}

async function list(limit) {
  const all = backend() === 'kv' ? await kvAll() : mem;
  return Object.values(all)
    .sort((a, b) => String(b.storedAt || '').localeCompare(String(a.storedAt || '')))
    .slice(0, Math.min(Math.max(limit || 30, 1), 100))
    .map(t => ({
      requestId: t.requestId, storedAt: t.storedAt, question: String(t.question || '').slice(0, 120),
      feBuild: t.feBuild || null, beBuild: t.beBuild || null, kbVersion: t.kbVersion || null,
      deterministic: !!t.deterministic, validation: t.validation || null
    }));
}

module.exports = { put, get, list, backend, sanitize, _mem: mem };
