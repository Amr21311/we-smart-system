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

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (denyUnlessAuthed(req, res, 'admin')) return;
  const auth = requireAuth(req, 'admin');
  if (req.method === 'GET') {
    const limit = (req.query && req.query.limit) || 100;
    res.status(200).json({ ok: true, backend: audit.backend(), entries: await audit.read(limit) });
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
