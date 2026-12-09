/* /api/audit — admin audit log (Phase 4 security closure).
   GET  (admin token): newest-first entries [{at, actor, action, target}].
   POST (admin token): append a client-reported admin operation
        {action, target}; the server stamps time + actor from the token.
   Viewer tokens get 403; missing/forged tokens get 401. */
const { denyUnlessAuthed, requireAuth } = require('./_auth');
const audit = require('./_audit');

const ACTIONS = {
  price_accept: 1, price_edit: 1, override_change: 1, custom_fields: 1,
  package_add: 1, package_delete: 1, package_reset: 1,
  system_add: 1, system_edit: 1, system_delete: 1, system_reset: 1,
  visibility_change: 1, reset_all: 1, form_upload: 1, form_delete: 1
};

/* Phase 4: filterable audit viewer + export. Filters run server-side
   over the retained window (newest 500): action, fact (fact_key or
   target substring), date range (from/to, YYYY-MM-DD), free text q.
   format=csv returns a downloadable CSV; default JSON. */
function filterEntries(entries, q) {
  let out = entries;
  if (q.action) out = out.filter(function (e) { return e.action === q.action; });
  if (q.fact) {
    const f = String(q.fact).toLowerCase();
    out = out.filter(function (e) {
      return String(e.fact_key || '').toLowerCase().indexOf(f) !== -1 || String(e.target || '').toLowerCase().indexOf(f) !== -1;
    });
  }
  if (q.q) {
    const t = String(q.q).toLowerCase();
    out = out.filter(function (e) {
      return JSON.stringify(e).toLowerCase().indexOf(t) !== -1;
    });
  }
  if (q.from) out = out.filter(function (e) { return String(e.at || '').slice(0, 10) >= q.from; });
  if (q.to) out = out.filter(function (e) { return String(e.at || '').slice(0, 10) <= q.to; });
  return out;
}
function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCsv(entries) {
  const cols = ['at', 'actor', 'action', 'target', 'fact_key', 'conflict_id', 'old', 'new', 'why', 'kb_version', 'source_type'];
  const lines = [cols.join(',')];
  entries.forEach(function (e) { lines.push(cols.map(function (c) { return csvCell(e[c]); }).join(',')); });
  return '﻿' + lines.join('\n');
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (denyUnlessAuthed(req, res, 'admin')) return;
  const auth = requireAuth(req, 'admin');
  if (req.method === 'GET') {
    const q = req.query || {};
    const limit = Math.min(Math.max(parseInt(q.limit, 10) || 100, 1), 500);
    const all = await audit.read(500);
    const filtered = filterEntries(all, q);
    if (String(q.format || '') === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="we-audit-log.csv"');
      res.status(200).send(toCsv(filtered.slice(0, limit)));
      return;
    }
    const actions = {};
    all.forEach(function (e) { actions[e.action] = (actions[e.action] || 0) + 1; });
    res.status(200).json({ ok: true, backend: audit.backend(), entries: filtered.slice(0, limit), total: filtered.length, retained: all.length, actions: actions });
    return;
  }
  if (req.method === 'POST') {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch (e) { res.status(400).json({ ok: false, reason: 'bad_json' }); return; } }
    body = body || {};
    const action = String(body.action || '');
    if (!ACTIONS[action]) { res.status(400).json({ ok: false, reason: 'bad_action' }); return; }
    const entry = await audit.log(auth.role, action, String(body.target || '').slice(0, 200));
    res.status(200).json({ ok: true, entry: entry });
    return;
  }
  res.status(405).json({ ok: false, reason: 'method' });
}

module.exports = handler;
module.exports.ACTIONS = ACTIONS;
