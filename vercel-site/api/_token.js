/* Optional bearer-token gate for /api/chat (brief item 2.5).
   Enabled only when AUTH_SECRET (>=16 chars) is set in the server env.
   When disabled the app behaves exactly as before (no token required).
   Token format: base64url(role + '.' + expUnix) + '.' + base64url(HMAC-SHA256). */
const crypto = require('crypto');

function secret() {
  const s = process.env.AUTH_SECRET;
  return (typeof s === 'string' && s.length >= 16) ? s : null;
}

function enabled() { return secret() !== null; }

function b64u(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function sign(role) {
  const s = secret();
  if (!s) return null;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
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

module.exports = { enabled: enabled, sign: sign, verify: verify, fromRequest: fromRequest };
