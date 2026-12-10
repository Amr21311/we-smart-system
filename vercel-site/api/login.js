/* POST /api/login — server-first login (Phase 4 security closure).
   Body: {user, password}. Credentials are verified ONLY on the server:
   admin against ADMIN_EMAIL + ADMIN_PW_HASH_V2, viewer (user «we») against
   VIEWER_PW_HASH. There is no shipped/default hash — the public WE/WE
   password is retired. Fail-closed: without AUTH_SECRET (>=32 chars) every
   login returns 503 «النظام قيد الإعداد»; a viewer attempt without
   VIEWER_PW_HASH also returns 503. Success issues an HMAC-signed 12h v2
   token (role + exp + jti); the browser never compares passwords.
   Rate limiting: 5 failures per IP+account -> 15-min lockout, plus a
   per-account global failure counter with progressive spacing (M5).
   POST /api/login?action=logout revokes the caller's jti (M4) so the
   token dies server-side immediately, not just in the browser.
   Input caps (M7/L8): user <= 254 chars, password <= 1024 chars. */
const { verifyAdmin, verifyViewer, viewerConfigured } = require('./_auth');
const token = require('./_token');
const ratelimit = require('./_ratelimit');
const audit = require('./_audit');
const kv = require('./_kv');

const VIEWER_USER = 'we';
const MAX_USER = 254;
const MAX_PW = 1024;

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

/* L8: aggregate viewer-login counting (daily KV counter; no per-login
   audit flood, no PII — visibility into shared-account usage volume). */
const memViewerLogins = new Map();
async function countViewerLogin() {
  const day = new Date().toISOString().slice(0, 10);
  try {
    if (kv.enabled()) {
      const n = await kv.cmd(['INCR', 'we:viewer-logins:' + day]);
      if (typeof n === 'number') {
        if (n === 1) await kv.cmd(['EXPIRE', 'we:viewer-logins:' + day, 2 * 86400]);
        return n;
      }
    }
  } catch (e) {}
  const n = (memViewerLogins.get(day) || 0) + 1;
  memViewerLogins.set(day, n);
  return n;
}
async function viewerLoginCountToday() {
  const day = new Date().toISOString().slice(0, 10);
  try {
    if (kv.enabled()) {
      const n = await kv.cmd(['GET', 'we:viewer-logins:' + day]);
      if (n != null) return parseInt(n, 10) || 0;
    }
  } catch (e) {}
  return memViewerLogins.get(day) || 0;
}

function actionOf(req) {
  try {
    if (req.query && req.query.action) return String(req.query.action);
    const m = String(req.url || '').match(/[?&]action=([^&]+)/);
    if (m) { try { return decodeURIComponent(m[1]); } catch (e) { return ''; } }
  } catch (e) {}
  return '';
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ ok: false, reason: 'method' }); return; }

  /* M4: server-side logout — revoke the caller's jti. */
  if (actionOf(req) === 'logout') {
    if (await ratelimit.enforce(req, res, 'logout', 60)) return;
    if (!token.enabled()) { res.status(503).json({ ok: false, reason: 'not_configured', error: 'النظام قيد الإعداد — جرّب تاني بعد شوية' }); return; }
    const auth = await token.fromRequestAsync(req);
    if (!auth || auth.kvError) { res.status(401).json({ ok: false, reason: 'unauthorized', error: 'لازم تسجل دخول الأول' }); return; }
    let revoked = false;
    if (auth.jti) revoked = await token.revoke(auth.jti, auth.exp);
    await audit.log(auth.role, 'logout', auth.role);
    res.status(200).json({ ok: true, revoked: revoked });
    return;
  }

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch (e) { res.status(400).json({ ok: false, reason: 'bad_json' }); return; } }
  body = body || {};

  /* M7/L8 input caps — oversized values never reach KV keys or hashing */
  if (String(body.user == null ? '' : body.user).length > MAX_USER ||
      String(body.password == null ? '' : body.password).length > MAX_PW) {
    res.status(400).json({ ok: false, reason: 'bad_request', error: 'بيانات الدخول غير صالحة' });
    return;
  }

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
  else await countViewerLogin();
  res.status(200).json({ ok: true, role: role, token: token.sign(role) });
}

module.exports = handler;
module.exports.checkCredentials = checkCredentials;
module.exports.viewerLoginCountToday = viewerLoginCountToday;
