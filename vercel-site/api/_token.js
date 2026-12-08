/* Signed session tokens (Phase 4 security closure).
   HMAC-SHA256 over base64url(role + '.' + expUnix); secret = AUTH_SECRET env,
   minimum 32 chars enforced. No secret (or too short) => enabled() false and
   every protected endpoint fails closed with 503. Role is read ONLY from the
   verified token server-side — the browser can never forge or elevate it. */
const crypto = require('crypto');

const MIN_SECRET = 32;
const TTL_SEC = 12 * 3600;

function secret() {
  const s = process.env.AUTH_SECRET;
  return (typeof s === 'string' && s.length >= MIN_SECRET) ? s : null;
}

function enabled() { return secret() !== null; }

function b64u(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function sign(role, ttlSec) {
  const s = secret();
  if (!s) return null;
  const exp = Math.floor(Date.now() / 1000) + (typeof ttlSec === 'number' ? ttlSec : TTL_SEC);
  const payload = b64u(String(role || 'viewer') + '.' + exp);
  const sig = b64u(crypto.createHmac('sha256', s).update(payload).digest());
  return payload + '.' + sig;
}

function verify(token) {
  try {
    const s = secret();
    if (!s || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const expected = b64u(crypto.createHmac('sha256', s).update(parts[0]).digest());
    const a = Buffer.from(parts[1]); const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const decoded = Buffer.from(parts[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const dot = decoded.lastIndexOf('.');
    if (dot === -1) return null;
    const role = decoded.slice(0, dot);
    const exp = parseInt(decoded.slice(dot + 1), 10);
    if (!exp || exp < Math.floor(Date.now() / 1000)) return null;
    if (role !== 'admin' && role !== 'viewer') return null;
    return { role: role, exp: exp };
  } catch (e) { return null; }
}

/* Never throws. Returns {role, exp} or null. */
function fromRequest(req) {
  try {
    const h = (req && req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
    const m = String(h).match(/^Bearer\s+(.+)$/i);
    if (!m) return null;
    return verify(m[1].trim());
  } catch (e) { return null; }
}

module.exports = { enabled: enabled, sign: sign, verify: verify, fromRequest: fromRequest, MIN_SECRET: MIN_SECRET, TTL_SEC: TTL_SEC };
