/* Login attempt limiting + lockout (Phase 4 security closure).
   Policy: 5 failed attempts per IP+account -> 15-minute lockout.
   Store: Vercel KV REST when KV_REST_API_URL/KV_REST_API_TOKEN are set
   (shared across all function instances — the approved strong option).
   LIMITATION (documented): without KV envs this falls back to a per-instance
   in-memory map — a cold start or a parallel instance resets the counter,
   so lockout is best-effort until KV is linked. Login itself always works. */
const kv = require('./_kv');

const MAX_FAILS = 5;
const LOCK_SEC = 15 * 60;
const WINDOW_SEC = 15 * 60;

function ipOf(req) {
  try {
    const xff = (req && req.headers && (req.headers['x-forwarded-for'] || req.headers['X-Forwarded-For'])) || '';
    const first = String(xff).split(',')[0].trim();
    if (first) return first;
    if (req && req.socket && req.socket.remoteAddress) return String(req.socket.remoteAddress);
  } catch (e) {}
  return 'unknown';
}

function keyOf(ip, account) {
  return 'rl:login:' + String(ip) + ':' + String(account || '').toLowerCase();
}

/* ---- in-memory fallback ---- */
const mem = new Map(); // key -> {count, firstAt, lockUntil}
function memEntry(key) {
  const now = Date.now();
  let e = mem.get(key);
  if (!e || (now - e.firstAt > WINDOW_SEC * 1000 && now > e.lockUntil)) {
    e = { count: 0, firstAt: now, lockUntil: 0 };
    mem.set(key, e);
  }
  return e;
}

/* Returns {locked, retryAfterSec}. Never throws. */
async function check(ip, account) {
  const key = keyOf(ip, account);
  try {
    if (kv.enabled()) {
      const ttl = await kv.cmd(['TTL', key + ':lock']);
      if (typeof ttl === 'number' && ttl > 0) return { locked: true, retryAfterSec: ttl };
      return { locked: false, retryAfterSec: 0 };
    }
  } catch (e) {}
  const e = memEntry(key);
  const now = Date.now();
  if (e.lockUntil > now) return { locked: true, retryAfterSec: Math.ceil((e.lockUntil - now) / 1000) };
  return { locked: false, retryAfterSec: 0 };
}

/* Records one failed attempt; returns {locked, retryAfterSec, fails}. */
async function fail(ip, account) {
  const key = keyOf(ip, account);
  try {
    if (kv.enabled()) {
      const n = await kv.cmd(['INCR', key]);
      if (typeof n === 'number') {
        if (n === 1) await kv.cmd(['EXPIRE', key, WINDOW_SEC]);
        if (n >= MAX_FAILS) {
          await kv.cmd(['SET', key + ':lock', '1', 'EX', LOCK_SEC]);
          return { locked: true, retryAfterSec: LOCK_SEC, fails: n };
        }
        return { locked: false, retryAfterSec: 0, fails: n };
      }
    }
  } catch (e) {}
  const e = memEntry(key);
  e.count++;
  if (e.count >= MAX_FAILS) {
    e.lockUntil = Date.now() + LOCK_SEC * 1000;
    return { locked: true, retryAfterSec: LOCK_SEC, fails: e.count };
  }
  return { locked: false, retryAfterSec: 0, fails: e.count };
}

/* Clears the failure counter after a successful login. */
async function success(ip, account) {
  const key = keyOf(ip, account);
  try { if (kv.enabled()) await kv.cmd(['DEL', key, key + ':lock']); } catch (e) {}
  mem.delete(key);
}

/* Generic sliding-window rate limit (e.g. 30 req/60s for /api/chat).
   Uses Vercel KV when configured, falling back to per-instance in-memory buckets. */
const winMem = new Map();
async function checkWindow(prefix, id, max, windowSec) {
  const key = 'rl:' + String(prefix || 'win') + ':' + String(id || 'unknown');
  try {
    if (kv.enabled()) {
      const n = await kv.cmd(['INCR', key]);
      if (typeof n === 'number') {
        if (n === 1) await kv.cmd(['EXPIRE', key, windowSec]);
        return { limited: n > max, count: n };
      }
    }
  } catch (e) {}
  const now = Date.now(), winMs = windowSec * 1000;
  const fresh = (winMem.get(key) || []).filter(function (t) { return now - t < winMs; });
  if (fresh.length >= max) { winMem.set(key, fresh); return { limited: true, count: fresh.length }; }
  fresh.push(now);
  winMem.set(key, fresh);
  if (winMem.size > 5000) winMem.clear();
  return { limited: false, count: fresh.length };
}

function backend() { return kv.enabled() ? 'kv' : 'memory'; }
function _reset() { mem.clear(); winMem.clear(); }

module.exports = { check: check, fail: fail, success: success, checkWindow: checkWindow, ipOf: ipOf, backend: backend, MAX_FAILS: MAX_FAILS, LOCK_SEC: LOCK_SEC, _reset: _reset };
