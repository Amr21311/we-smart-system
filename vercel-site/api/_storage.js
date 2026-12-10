/* Storage backend policy (Phase 9 security fix H1 — fail closed).
   Internal stores (fact overrides incl. admin-only provenance, audit
   log, doc-intelligence candidates, AI feedback) must NEVER silently
   downgrade to public Vercel Blob JSON or volatile memory:
   - KV configured            -> 'kv' (the only production backend)
   - VERCEL_ENV=production    -> 'unavailable' (writes refused, 503)
   - Vercel non-production    -> 'blob' only when a Blob token exists,
                                 else 'unavailable' (memory is NOT a
                                 Vercel backend — cold starts lose it)
   - not on Vercel (tests/dev)-> 'blob' if token, else 'memory'
   Reads on 'unavailable' degrade to the empty store (the static
   employee KB still serves); writes throw storage_unavailable so
   handlers answer 503 instead of persisting to a public URL. */
'use strict';
const kv = require('./_kv');

function isProduction() { return process.env.VERCEL_ENV === 'production'; }
function onVercel() { return !!process.env.VERCEL; }

function backend() {
  if (kv.enabled()) return 'kv';
  if (isProduction()) return 'unavailable';
  if (process.env.BLOB_READ_WRITE_TOKEN) return 'blob';
  if (!onVercel()) return 'memory';
  return 'unavailable';
}

/* Alarm = internal data is not on the durable KV backend. Surfaced in
   /api/health so a misconfigured deployment is loud, never silent. */
function alarm() { return backend() !== 'kv'; }

function storageError() {
  const e = new Error('storage_unavailable');
  e.code = 'storage_unavailable';
  e.status = 503;
  return e;
}

/* Throws storage_unavailable when writes must be refused. */
function assertWritable() {
  if (backend() === 'unavailable') throw storageError();
}

function isStorageError(e) {
  return !!(e && (e.code === 'storage_unavailable' || e.message === 'storage_unavailable'));
}

module.exports = {
  backend: backend, alarm: alarm, assertWritable: assertWritable,
  storageError: storageError,
  isStorageError: isStorageError, isProduction: isProduction, onVercel: onVercel
};
