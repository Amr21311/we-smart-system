/* /api/audit — admin audit log viewer (Phase 4; hardened Phase 9 M6).
   GET (admin token): newest-first entries with server-side filters
   (action, fact, date range, free text) and CSV export.
   The client audit POST was REMOVED (M6): it let any admin-token
   holder forge indistinguishable entries and flood the 500-entry
   retention to erase real history. Every mutation now logs
   server-side at its real endpoint (fact/text/num/forms/docs/
   feedback/login/logout/health export). The one client call site
   (admin.js auditPost) had no callers — it was dead code — so no
   operation lost its audit trail. POST now returns 405.
   Viewer tokens get 403; missing/forged tokens get 401. */
const { denyUnlessAuthed } = require('./_auth');
const audit = require('./_audit');
const ratelimit = require('./_ratelimit');
const loginApi = require('./login');

/* Phase 4: filterable audit viewer + export. Filters run server-side
   over the retained window (newest 5000): action, fact (fact_key or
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
  let s = String(v == null ? '' : v);
  /* M7: neutralize spreadsheet formula injection — a cell whose first
     non-space char is = + - @ tab or CR gets a leading single quote
     so Excel/Sheets never evaluate it (attacker-planted usernames in
     login_lockout targets reach this export). */
  if (/^[=+\-@\t\r]/.test(s.replace(/^ +/, ''))) s = "'" + s;
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCsv(entries) {
  const cols = ['at', 'actor', 'action', 'target', 'fact_key', 'conflict_id', 'old', 'new', 'why', 'kb_version', 'source_type', 'seq', 'hash'];
  const lines = [cols.join(',')];
  entries.forEach(function (e) { lines.push(cols.map(function (c) { return csvCell(e[c]); }).join(',')); });
  return '﻿' + lines.join('\n');
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (await denyUnlessAuthed(req, res, 'admin')) return;
  if (req.method !== 'GET') { res.status(405).json({ ok: false, reason: 'method' }); return; }
  if (await ratelimit.enforce(req, res, 'audit', 60)) return;
  const q = req.query || {};
  const limit = Math.min(Math.max(parseInt(q.limit, 10) || 100, 1), 500);
  const all = await audit.read(audit.MAX_ENTRIES);
  const filtered = filterEntries(all, q);
  if (String(q.format || '') === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="we-audit-log.csv"');
    res.status(200).send(toCsv(filtered.slice(0, limit)));
    return;
  }
  const actions = {};
  all.forEach(function (e) { actions[e.action] = (actions[e.action] || 0) + 1; });
  const chain = audit.verifyChain(all.slice(0, 200));
  res.status(200).json({
    ok: true, backend: audit.backend(), entries: filtered.slice(0, limit),
    total: filtered.length, retained: all.length, actions: actions,
    audit_alarm: audit.alarm(), chain_ok: chain.ok,
    viewer_logins_today: await loginApi.viewerLoginCountToday()
  });
}

module.exports = handler;
module.exports._csvCell = csvCell;
module.exports._toCsv = toCsv;
module.exports._filterEntries = filterEntries;
