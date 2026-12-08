/* POST /api/login — server-first login (Phase 4 security closure).
   Body: {user, password}. Credentials are verified ONLY on the server:
   admin against ADMIN_EMAIL + ADMIN_PW_HASH_V2, viewer (user «we») against
   VIEWER_PW_HASH. There is no shipped/default hash — the public WE/WE
   password is retired. Fail-closed: without AUTH_SECRET (>=32 chars) every
   login returns 503 «النظام قيد الإعداد»; a viewer attempt without
   VIEWER_PW_HASH also returns 503. Success issues an HMAC-signed 12h token
   carrying the role; the browser never compares passwords.
   Rate limiting: 5 failures per IP+account -> 15-min lockout (KV or memory). */
const { verifyAdmin, verifyViewer, viewerConfigured } = require('./_auth');
const token = require('./_token');
const ratelimit = require('./_ratelimit');
const audit = require('./_audit');

const VIEWER_USER = 'we';

function checkCredentials(user, password) {
  const u = String(user == null ? '' : user).trim().toLowerCase();
  const pw = String(password == null ? '' : password).trim();
  if (!u || !pw) return null;
  const adminEmail = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const asEmail = adminEmail && u === adminEmail.split('@')[0] ? adminEmail : u;
  if (adminEmail && verifyAdmin(asEmail, pw)) return 'admin';
  if (u === VIEWER_USER && verifyViewer(pw)) return 'viewer';
  return null;
}

function isViewerAttempt(user) {
  return String(user == null ? '' : user).trim().toLowerCase() === VIEWER_USER;
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ ok: false, reason: 'method' }); return; }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch (e) { res.status(400).json({ ok: false, reason: 'bad_json' }); return; } }
  body = body || {};

  /* fail-closed configuration gates — never fall back to any default */
  if (!token.enabled()) {
    res.status(503).json({ ok: false, reason: 'not_configured', error: 'النظام قيد الإعداد — جرّب تاني بعد شوية' });
    return;
  }
  if (isViewerAttempt(body.user) && !viewerConfigured()) {
    res.status(503).json({ ok: false, reason: 'not_configured', error: 'النظام قيد الإعداد — جرّب تاني بعد شوية' });
    return;
  }

  const ip = ratelimit.ipOf(req);
  const account = String(body.user == null ? '' : body.user).trim().toLowerCase();
  const gate = await ratelimit.check(ip, account);
  if (gate.locked) {
    res.status(429).json({ ok: false, reason: 'locked', retryAfterSec: gate.retryAfterSec, error: 'محاولات دخول غلط كتير — استنى شوية وحاول تاني' });
    return;
  }

  const role = checkCredentials(body.user, body.password);
  if (!role) {
    const r = await ratelimit.fail(ip, account);
    if (r.locked) {
      await audit.log('system', 'login_lockout', account);
      res.status(429).json({ ok: false, reason: 'locked', retryAfterSec: r.retryAfterSec, error: 'محاولات دخول غلط كتير — استنى شوية وحاول تاني' });
      return;
    }
    res.status(401).json({ ok: false, reason: 'bad_credentials' });
    return;
  }

  await ratelimit.success(ip, account);
  if (role === 'admin') await audit.log('admin', 'login', account);
  res.status(200).json({ ok: true, role: role, token: token.sign(role) });
}

module.exports = handler;
module.exports.checkCredentials = checkCredentials;
