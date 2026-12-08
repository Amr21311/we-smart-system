/* /api/kb-meta — admin-only KB metadata (WE Smart 3.0 Phase 2).
   GET (admin token): per-fact metadata (source/confidence/approval/
   validity — INTERNAL, never in the employee payload), the full
   conflict registry (incl. source_refs), runtime approval-status
   overrides, and the unified override records. Viewer tokens → 403.
   Phase 4 builds the knowledge-admin UI on top of this payload. */
'use strict';
const { denyUnlessAuthed, requireAuth } = require('./_auth');
const factstore = require('./_factstore');

let DOC = null;
function doc() {
  if (!DOC) {
    try { DOC = require('./_kb-metadata.json'); } catch (e) { DOC = null; }
  }
  return DOC;
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') { res.status(405).json({ ok: false, reason: 'method' }); return; }
  if (denyUnlessAuthed(req, res, 'admin')) return;
  requireAuth(req, 'admin');
  const d = doc();
  if (!d) { res.status(503).json({ ok: false, reason: 'metadata_unavailable', error: 'بيانات قاعدة المعرفة الوصفية غير متاحة' }); return; }
  try {
    const records = await factstore.getAllRecords();
    /* runtime approval-status overrides (meta records) merge over the
       generated base metadata */
    const statusOverrides = {};
    Object.keys(records).forEach(function (k) {
      if (k.indexOf('meta:') === 0 && records[k].value && records[k].value.approval_status) {
        statusOverrides[k.slice(5)] = records[k].value.approval_status;
      }
    });
    const facts = (d.metadata.facts || []).map(function (f) {
      const ov = statusOverrides[f.fact_key];
      return ov ? Object.assign({}, f, { approval_status: ov, approval_status_overridden: true }) : f;
    });
    res.status(200).json({
      ok: true,
      kb_version: await factstore.kbVersion(),
      kb_version_base: d.kb_version_base,
      counts: d.metadata.counts,
      packages: d.metadata.packages,
      facts: facts,
      registry: d.registry,
      records: records,
      backend: factstore.backend()
    });
  } catch (e) {
    res.status(500).json({ ok: false, reason: 'store_unavailable', error: 'تعذر تحميل البيانات الوصفية' });
  }
}

module.exports = handler;
