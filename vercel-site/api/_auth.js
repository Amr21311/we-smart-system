/* Server-side credential verification + token authorization (Phase 4).
   Passwords are checked ONLY here, against env-var hashes:
   admin = ADMIN_EMAIL + ADMIN_PW_HASH_V2, viewer = VIEWER_PW_HASH.
   There is NO shipped/default hash anywhere in client or server code —
   the public WE/WE viewer password is retired. Underscore-prefixed: not a route. */
const crypto = require('crypto');
const token = require('./_token');

function hashPassword(pw) {
  return crypto.createHash('sha256').update('wesmart-salt-v1:' + String(pw == null ? '' : pw)).digest('hex');
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function verifyAdmin(email, password) {
  const expectedEmail = process.env.ADMIN_EMAIL;
  const expectedHash = process.env.ADMIN_PW_HASH_V2 || process.env.ADMIN_PW_HASH;
  if (!expectedEmail || !expectedHash) return false;
  if (String(email || '').trim().toLowerCase() !== String(expectedEmail).trim().toLowerCase()) return false;
  return safeEqual(hashPassword(password), String(expectedHash).trim().toLowerCase());
}

function viewerConfigured() {
  return /^[0-9a-f]{64}$/i.test(String(process.env.VIEWER_PW_HASH || '').trim());
}

function verifyViewer(password) {
  if (!viewerConfigured()) return false;
  return safeEqual(hashPassword(password), String(process.env.VIEWER_PW_HASH).trim().toLowerCase());
}

/* Authorization gate for protected endpoints.
   Returns {role, exp} when the request carries a valid signed token
   (and, when `role` is given, that exact role); otherwise null.
   The role comes from the HMAC-verified token only. */
function requireAuth(req, role) {
  const auth = token.fromRequest(req);
  if (!auth) return null;
  if (role && auth.role !== role) return null;
  return auth;
}

/* Sends the standard fail-closed / unauthorized responses. Returns true when
   a response was sent (caller must stop). */
function denyUnlessAuthed(req, res, role) {
  if (!token.enabled()) {
    res.status(503).json({ ok: false, reason: 'not_configured', error: 'النظام قيد الإعداد — جرّب تاني بعد شوية' });
    return true;
  }
  const auth = token.fromRequest(req);
  if (!auth) {
    res.status(401).json({ ok: false, reason: 'unauthorized', error: 'لازم تسجل دخول الأول' });
    return true;
  }
  if (role && auth.role !== role) {
    res.status(403).json({ ok: false, reason: 'forbidden', error: 'الصلاحية دي للأدمن بس' });
    return true;
  }
  return false;
}

module.exports = { hashPassword, verifyAdmin, verifyViewer, viewerConfigured, requireAuth, denyUnlessAuthed };
