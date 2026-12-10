/* Server-side credential verification + token authorization (Phase 4).
   Passwords are checked ONLY here, against env-var hashes:
   admin = ADMIN_EMAIL + ADMIN_PW_HASH_V2, viewer = VIEWER_PW_HASH.
   There is NO shipped/default hash anywhere in client or server code —
   the public WE/WE viewer password is retired. Underscore-prefixed: not a route.
   Phase 9 (M4/L8): authorization is denylist-aware (async); the admin
   email-mismatch path runs a dummy hash compare so timing does not
   reveal whether the email matched. */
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

const DUMMY_HASH = '0'.repeat(64);

function verifyAdmin(email, password) {
  const expectedEmail = process.env.ADMIN_EMAIL;
  const expectedHash = process.env.ADMIN_PW_HASH_V2 || process.env.ADMIN_PW_HASH;
  const emailOk = !!(expectedEmail && String(email || '').trim().toLowerCase() === String(expectedEmail).trim().toLowerCase());
  /* L8: always run the hash + constant-time compare (against a dummy
     hash on email mismatch) so the response time does not oracle the
     admin email. */
  const hashOk = safeEqual(hashPassword(password), String(expectedHash || DUMMY_HASH).trim().toLowerCase());
  if (!expectedEmail || !expectedHash) return false;
  return emailOk && hashOk;
}

function viewerConfigured() {
  return /^[0-9a-f]{64}$/i.test(String(process.env.VIEWER_PW_HASH || '').trim());
}

function verifyViewer(password) {
  if (!viewerConfigured()) return false;
  return safeEqual(hashPassword(password), String(process.env.VIEWER_PW_HASH).trim().toLowerCase());
}

/* Authorization gate for protected endpoints.
   Returns {role, exp, jti} when the request carries a valid signed
   token (and, when `role` is given, that exact role); otherwise null.
   The role comes from the HMAC-verified token only. Prefers the
   denylist-verified auth cached on the request by denyUnlessAuthed;
   the sync fallback still enforces signature + in-instance denylist. */
function requireAuth(req, role) {
  const auth = (req && req._wesmartAuth) || token.fromRequest(req);
  if (!auth || auth.kvError) return null;
  if (role && auth.role !== role) return null;
  return auth;
}

/* Sends the standard fail-closed / unauthorized responses. Returns true when
   a response was sent (caller must stop). Async since Phase 9: the KV
   session denylist is consulted on every protected call. KV transport
   failure fails CLOSED (503) for admin tokens and fail-open-with-log
   for viewer tokens (M4). */
async function denyUnlessAuthed(req, res, role) {
  if (!token.enabled()) {
    res.status(503).json({ ok: false, reason: 'not_configured', error: 'النظام قيد الإعداد — جرّب تاني بعد شوية' });
    return true;
  }
  let auth = await token.fromRequestAsync(req);
  if (auth && auth.kvError) {
    if (auth.role === 'admin') {
      res.status(503).json({ ok: false, reason: 'storage_unavailable', error: 'تعذر التحقق من الجلسة — حاول تاني بعد شوية' });
      return true;
    }
    console.warn('[auth] KV denylist unavailable — viewer session allowed (fail-open)');
    auth = { role: auth.role, exp: auth.exp, jti: auth.jti, v: auth.v };
  }
  if (!auth) {
    res.status(401).json({ ok: false, reason: 'unauthorized', error: 'لازم تسجل دخول الأول' });
    return true;
  }
  if (role && auth.role !== role) {
    res.status(403).json({ ok: false, reason: 'forbidden', error: 'الصلاحية دي للأدمن بس' });
    return true;
  }
  if (req) req._wesmartAuth = auth;
  return false;
}

module.exports = { hashPassword, verifyAdmin, verifyViewer, viewerConfigured, requireAuth, denyUnlessAuthed };
