/* POST /api/login — server-side credential check issuing a bearer token for /api/chat (brief item 2.5).
   Body: {user, password}. Admin verified against ADMIN_EMAIL/ADMIN_PW_HASH_V2 envs (same as forms API);
   viewer verified against VIEWER_PW_HASH env, defaulting to the public WE/WE hash already shipped in the client.
   When AUTH_SECRET is absent the login still verifies and returns {ok:true, token:null, warning:'auth_off'},
   so the app behaves exactly as before until the secret is set. */
const { verifyAdmin, hashPassword } = require('./_auth');
const token = require('./_token');

const VIEWER_USER = 'we';
const VIEWER_HASH_DEFAULT = 'aff2f903464cd7a06baf2c4f190792991a7ebd5635a72fce93a6bc2c4ae888c9';

function checkCredentials(user, password) {
  const u = String(user == null ? '' : user).trim().toLowerCase();
  const pw = String(password == null ? '' : password).trim();
  if (!u || !pw) return null;
  const adminEmail = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const asEmail = adminEmail && u === adminEmail.split('@')[0] ? adminEmail : u;
  if (adminEmail && verifyAdmin(asEmail, pw)) return 'admin';
  const viewerHash = String(process.env.VIEWER_PW_HASH || VIEWER_HASH_DEFAULT).trim().toLowerCase();
  if (u === VIEWER_USER && hashPassword(pw) === viewerHash) return 'viewer';
  return null;
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ ok: false, reason: 'method' }); return; }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch (e) { res.status(400).json({ ok: false, reason: 'bad_json' }); return; } }
  body = body || {};
  const role = checkCredentials(body.user, body.password);
  if (!role) { res.status(401).json({ ok: false, reason: 'bad_credentials' }); return; }
  if (!token.enabled()) { res.status(200).json({ ok: true, role: role, token: null, warning: 'auth_off' }); return; }
  res.status(200).json({ ok: true, role: role, token: token.sign(role) });
}

module.exports = handler;
module.exports.checkCredentials = checkCredentials;
