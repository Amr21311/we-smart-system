/* Numeric-override storage — Phase 2 adapter over the unified fact store
   (api/_factstore.js, closes H1). The legacy KV hash `we:num-overrides`
   is read by the fact store as a migration source only; every write now
   lands in the unified store with history + kb_version. The exported
   shape is unchanged so existing callers keep working. */
'use strict';
const factstore = require('./_factstore');

async function getAll() {
  try { return await factstore.numProjection(); } catch (e) { return {}; }
}

async function set(key, value) {
  const v = value && typeof value === 'object' ? value : { value: value };
  await factstore.setFact(key, {
    value: v.value,
    source_type: v.source === 'te.eg' ? 'te.eg' : 'admin-manual',
    why: v.why || ''
  }, v.updated_by || 'admin');
}

async function remove(key) {
  const out = await factstore.archiveFact(key, 'admin', 'استعادة الرقم الأصلي');
  return !!out.removed;
}

function backend() { return factstore.backend(); }
function _reset() { factstore._reset(); }

module.exports = { getAll: getAll, set: set, remove: remove, backend: backend, KV_HASH: 'we:num-overrides', _reset: _reset };
