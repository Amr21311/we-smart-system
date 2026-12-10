/* Signed session tokens (Phase 4 security closure; Phase 9 M4).
   HMAC-SHA256 over base64url(payload); secret = AUTH_SECRET env,
   minimum 32 chars enforced. No secret (or too short) => enabled() false and
   every protected endpoint fails closed with 503. Role is read ONLY from the
   verified token server-side — the browser can never forge or elevate it.

   Token v2 (Phase 9): payload is JSON {v:2, role, exp, jti} — the jti
   makes sessions revocable. verify() accepts BOTH v2 and legacy v1
   ("role.exp") payloads during the grace window so live sessions are
   not cut off at deploy; new logins always mint v2. Revocation:
   KV key sess:deny:<jti> (TTL = remaining token life) checked by
   verifyAsync(); an in-instance memory denylist mirrors revocations
   made by this instance (and is the only store when KV is absent —
   tests/dev). On a KV transport error verifyAsync fails CLOSED for
   admin tokens and fail-open-with-log for viewer tokens. */
const crypto = require('crypto');
const kv = require('./_kv');

const MIN_SECRET = 32;
const TTL_SEC = 12 * 3600;
const DENY_PREFIX = 'sess:deny:';

function secret() {
  const s = process.env.AUTH_SECRET;
  return (typeof s === 'string' && s.length >= MIN_SECRET) ? s : null;
}

function enabled() { return secret() !== null; }

function b64u(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64uDecode(s) {
  return Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

/* In-instance denylist mirror: jti -> exp (unix sec). */
const memDeny = new Map();
function memDenyHas(jti) {
  const exp = memDeny.get(jti);
  if (exp == null) return false;
  if (exp < Math.floor(Date.now() / 1000)) { memDeny.delete(jti); return false; }
  return true;
}
function memDenyAdd(jti, exp) {
  memDeny.set(jti, exp);
  if (memDeny.size > 5000) { /* evict oldest-inserted */
    const it = memDeny.keys();
    while (memDeny.size > 5000) memDeny.delete(it.next().value);
  }
}

function sign(role, ttlSec) {
  const s = secret();
  if (!s) return null;
  const exp = Math.floor(Date.now() / 1000) + (typeof ttlSec === 'number' ? ttlSec : TTL_SEC);
  const payloadObj = { v: 2, role: String(role || 'viewer'), exp: exp, jti: crypto.randomBytes(16).toString('hex') };
  const payload = b64u(JSON.stringify(payloadObj));
  const sig = b64u(crypto.createHmac('sha256', s).update(payload).digest());
  return payload + '.' + sig;
}

/* Legacy v1 minting — tests only (grace-window verification coverage).
   Never used by login. */
function signV1(role, ttlSec) {
  const s = secret();
  if (!s) return null;
  const exp = Math.floor(Date.now() / 1000) + (typeof ttlSec === 'number' ? ttlSec : TTL_SEC);
  const payload = b64u(String(role || 'viewer') + '.' + exp);
  const sig = b64u(crypto.createHmac('sha256', s).update(payload).digest());
  return payload + '.' + sig;
}

/* Synchronous verification: signature + expiry + role allowlist +
   in-instance denylist. Returns {role, exp, jti, v} or null. */
function verify(token) {
  try {
    const s = secret();
    if (!s || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const expected = b64u(crypto.createHmac('sha256', s).update(parts[0]).digest());
    const a = Buffer.from(parts[1]); const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const decoded = b64uDecode(parts[0]);
    let role = null, exp = 0, jti = null, v = 1;
    if (decoded.charAt(0) === '{') {
      let obj = null;
      try { obj = JSON.parse(decoded); } catch (e) { return null; }
      if (!obj || obj.v !== 2) return null;
      role = obj.role; exp = parseInt(obj.exp, 10); jti = typeof obj.jti === 'string' && obj.jti ? obj.jti : null; v = 2;
      if (!jti) return null;
    } else {
      const dot = decoded.lastIndexOf('.');
      if (dot === -1) return null;
      role = decoded.slice(0, dot);
      exp = parseInt(decoded.slice(dot + 1), 10);
    }
    if (!exp || exp < Math.floor(Date.now() / 1000)) return null;
    if (role !== 'admin' && role !== 'viewer') return null;
    if (jti && memDenyHas(jti)) return null;
    return { role: role, exp: exp, jti: jti, v: v };
  } catch (e) { return null; }
}

/* Async verification incl. the shared KV denylist.
   Returns the auth object, null (invalid/revoked), or
   {kvError:true, role, exp, jti} when KV is configured but the
   denylist check could not be completed — callers fail closed for
   admin, fail open (with log) for viewer. */
async function verifyAsync(token) {
  const auth = verify(token);
  if (!auth) return null;
  if (!auth.jti || !kv.enabled()) return auth;
  const out = await kv.cmdResult(['GET', DENY_PREFIX + auth.jti]);
  if (!out.ok) return { kvError: true, role: auth.role, exp: auth.exp, jti: auth.jti, v: auth.v };
  if (out.result != null) { memDenyAdd(auth.jti, auth.exp); return null; }
  return auth;
}

/* Revoke one session by jti. Memory mirror is set synchronously so
   this instance rejects the token immediately; KV carries the
   revocation to every instance for the token's remaining life. */
async function revoke(jti, exp) {
  if (!jti) return false;
  const now = Math.floor(Date.now() / 1000);
  const ttl = Math.max(1, (parseInt(exp, 10) || now + TTL_SEC) - now);
  memDenyAdd(String(jti), now + ttl);
  if (kv.enabled()) {
    const out = await kv.cmdResult(['SET', DENY_PREFIX + String(jti), '1', 'EX', ttl]);
    return out.ok;
  }
  return true;
}

function bearerOf(req) {
  try {
    const h = (req && req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
    const m = String(h).match(/^Bearer\s+(.+)$/i);
    return m ? m[1].trim() : null;
  } catch (e) { return null; }
}

/* Never throws. Returns {role, exp, jti, v} or null (sync path). */
function fromRequest(req) {
  try {
    const t = bearerOf(req);
    return t ? verify(t) : null;
  } catch (e) { return null; }
}

/* Async request verification (denylist-aware). Same return contract
   as verifyAsync. */
async function fromRequestAsync(req) {
  try {
    const t = bearerOf(req);
    return t ? await verifyAsync(t) : null;
  } catch (e) { return null; }
}

function _reset() { memDeny.clear(); }

module.exports = {
  enabled: enabled, sign: sign, signV1: signV1, verify: verify, verifyAsync: verifyAsync,
  fromRequest: fromRequest, fromRequestAsync: fromRequestAsync, revoke: revoke,
  MIN_SECRET: MIN_SECRET, TTL_SEC: TTL_SEC, _reset: _reset
};
