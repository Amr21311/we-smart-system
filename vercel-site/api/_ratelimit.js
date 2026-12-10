/* Rate limiting + login lockout (Phase 4; generalized Phase 9 M5).
   Login policy: 5 failed attempts per IP+account -> 15-minute lockout,
   PLUS a per-account global failure counter (all IPs) with progressive
   spacing after 10 failures — an attacker rotating IPs no longer gets
   unlimited guesses, while a named account is never hard-locked
   globally (no DoS-by-lockout beyond the IP+account 15-min lock).
   Generic per-route limiter: limit(req, route, maxPerMin) — KV fixed
   minute window shared across instances, in-memory fallback capped
   (oldest entries evicted past 5000 keys) when KV is absent/down.
   Store: Vercel KV REST when KV_REST_API_URL/KV_REST_API_TOKEN are set.
   LIMITATION (documented): without KV envs limiting is per-instance
   best-effort — a cold start or parallel instance resets counters. */
const kv = require('./_kv');

const MAX_FAILS = 5;
const LOCK_SEC = 15 * 60;
const WINDOW_SEC = 15 * 60;
const GLOBAL_THRESHOLD = 10;      /* global fails before spacing applies */
const GLOBAL_MAX_SPACING = 120;   /* seconds, progressive cap */
const MAP_CAP = 5000;

function ipOf(req) {
  try {
    const h = (req && req.headers) || {};
    const vff = h['x-vercel-forwarded-for'] || h['X-Vercel-Forwarded-For'];
    const xff = vff || h['x-forwarded-for'] || h['X-Forwarded-For'] || h['x-real-ip'] || '';
    const first = String(xff).split(',')[0].trim();
    if (first) return first;
    if (req && req.socket && req.socket.remoteAddress) return String(req.socket.remoteAddress);
  } catch (e) {}
  return 'unknown';
}

function capMap(map) {
  if (map.size <= MAP_CAP) return;
  const it = map.keys();
  while (map.size > MAP_CAP) map.delete(it.next().value);
}

/* ================= generic per-route limiter ================= */
const buckets = new Map(); /* `${route}:${ip}:${minute}` -> count */

async function limit(req, route, maxPerMin) {
  const ip = ipOf(req);
  const minute = Math.floor(Date.now() / 60000);
  const retryAfterSec = Math.max(1, 60 - Math.floor((Date.now() % 60000) / 1000));
  try {
    if (kv.enabled()) {
      const key = 'rl:' + route + ':' + ip + ':' + minute;
      const n = await kv.cmd(['INCR', key]);
      if (typeof n === 'number') {
        if (n === 1) await kv.cmd(['EXPIRE', key, 60]);
        return { limited: n > maxPerMin, retryAfterSec: retryAfterSec, count: n };
      }
    }
  } catch (e) {}
  const key = route + ':' + ip + ':' + minute;
  const n = (buckets.get(key) || 0) + 1;
  buckets.set(key, n);
  capMap(buckets);
  return { limited: n > maxPerMin, retryAfterSec: retryAfterSec, count: n };
}

/* Sends the standard 429 and returns true when the caller must stop. */
async function enforce(req, res, route, maxPerMin, error) {
  const out = await limit(req, route, maxPerMin);
  if (!out.limited) return false;
  res.status(429).json({
    ok: false, reason: 'rate_limited', retryAfterSec: out.retryAfterSec,
    error: error || 'محاولات كتير في وقت قصير — استنى دقيقة وحاول تاني'
  });
  return true;
}

/* ================= login lockout (IP+account + global) ================= */
function keyOf(ip, account) {
  return 'rl:login:' + String(ip) + ':' + String(account || '').toLowerCase().slice(0, 254);
}
function acctKeyOf(account) {
  return 'rl:login-acct:' + String(account || '').toLowerCase().slice(0, 254);
}

const mem = new Map(); /* key -> {count, firstAt, lockUntil} */
const memAcct = new Map(); /* account -> {count, firstAt, lastAt} */
function memEntry(key) {
  const now = Date.now();
  let e = mem.get(key);
  if (!e || (now - e.firstAt > WINDOW_SEC * 1000 && now > e.lockUntil)) {
    e = { count: 0, firstAt: now, lockUntil: 0 };
    mem.set(key, e);
    capMap(mem);
  }
  return e;
}
function memAcctEntry(account) {
  const now = Date.now();
  let e = memAcct.get(account);
  if (!e || now - e.firstAt > WINDOW_SEC * 1000) {
    e = { count: 0, firstAt: now, lastAt: 0 };
    memAcct.set(account, e);
    capMap(memAcct);
  }
  return e;
}
function spacingFor(fails) {
  if (fails < GLOBAL_THRESHOLD) return 0;
  return Math.min(GLOBAL_MAX_SPACING, (fails - GLOBAL_THRESHOLD + 1) * 5);
}

/* Global per-account spacing state: {limited, retryAfterSec, fails}. */
async function globalCheck(account) {
  const acct = String(account || '').toLowerCase().slice(0, 254);
  try {
    if (kv.enabled()) {
      const n = await kv.cmd(['GET', acctKeyOf(acct)]);
      const fails = parseInt(n, 10) || 0;
      const spacing = spacingFor(fails);
      if (!spacing) return { limited: false, retryAfterSec: 0, fails: fails };
      const last = parseInt(await kv.cmd(['GET', acctKeyOf(acct) + ':last']), 10) || 0;
      const wait = spacing - Math.floor((Date.now() - last) / 1000);
      if (last && wait > 0) return { limited: true, retryAfterSec: wait, fails: fails };
      return { limited: false, retryAfterSec: 0, fails: fails };
    }
  } catch (e) {}
  const e = memAcctEntry(acct);
  const spacing = spacingFor(e.count);
  if (!spacing) return { limited: false, retryAfterSec: 0, fails: e.count };
  const wait = spacing - Math.floor((Date.now() - e.lastAt) / 1000);
  if (e.lastAt && wait > 0) return { limited: true, retryAfterSec: wait, fails: e.count };
  return { limited: false, retryAfterSec: 0, fails: e.count };
}

async function globalFail(account) {
  const acct = String(account || '').toLowerCase().slice(0, 254);
  try {
    if (kv.enabled()) {
      const n = await kv.cmd(['INCR', acctKeyOf(acct)]);
      if (typeof n === 'number') {
        if (n === 1) await kv.cmd(['EXPIRE', acctKeyOf(acct), WINDOW_SEC]);
        await kv.cmd(['SET', acctKeyOf(acct) + ':last', String(Date.now()), 'EX', WINDOW_SEC]);
        return n;
      }
    }
  } catch (e) {}
  const e = memAcctEntry(acct);
  e.count++;
  e.lastAt = Date.now();
  return e.count;
}

/* Returns {locked, retryAfterSec}. Never throws. Covers the
   IP+account lock and the per-account global progressive spacing. */
async function check(ip, account) {
  const key = keyOf(ip, account);
  try {
    if (kv.enabled()) {
      const ttl = await kv.cmd(['TTL', key + ':lock']);
      if (typeof ttl === 'number' && ttl > 0) return { locked: true, retryAfterSec: ttl };
    } else {
      const e = memEntry(key);
      const now = Date.now();
      if (e.lockUntil > now) return { locked: true, retryAfterSec: Math.ceil((e.lockUntil - now) / 1000) };
    }
  } catch (e) {}
  const g = await globalCheck(account);
  if (g.limited) return { locked: true, retryAfterSec: g.retryAfterSec, global: true, fails: g.fails };
  return { locked: false, retryAfterSec: 0 };
}

/* Records one failed attempt; returns {locked, retryAfterSec, fails}. */
async function fail(ip, account) {
  const key = keyOf(ip, account);
  const globalFails = await globalFail(account);
  try {
    if (kv.enabled()) {
      const n = await kv.cmd(['INCR', key]);
      if (typeof n === 'number') {
        if (n === 1) await kv.cmd(['EXPIRE', key, WINDOW_SEC]);
        if (n >= MAX_FAILS) {
          await kv.cmd(['SET', key + ':lock', '1', 'EX', LOCK_SEC]);
          return { locked: true, retryAfterSec: LOCK_SEC, fails: n, globalFails: globalFails };
        }
        return { locked: false, retryAfterSec: 0, fails: n, globalFails: globalFails };
      }
    }
  } catch (e) {}
  const e = memEntry(key);
  e.count++;
  if (e.count >= MAX_FAILS) {
    e.lockUntil = Date.now() + LOCK_SEC * 1000;
    return { locked: true, retryAfterSec: LOCK_SEC, fails: e.count, globalFails: globalFails };
  }
  return { locked: false, retryAfterSec: 0, fails: e.count, globalFails: globalFails };
}

/* Clears the failure counters after a successful login. */
async function success(ip, account) {
  const key = keyOf(ip, account);
  const acct = String(account || '').toLowerCase().slice(0, 254);
  try {
    if (kv.enabled()) await kv.cmd(['DEL', key, key + ':lock', acctKeyOf(acct), acctKeyOf(acct) + ':last']);
  } catch (e) {}
  mem.delete(key);
  memAcct.delete(acct);
}

function backend() { return kv.enabled() ? 'kv' : 'memory'; }
function _reset() { mem.clear(); memAcct.clear(); buckets.clear(); }

module.exports = {
  check: check, fail: fail, success: success, ipOf: ipOf, backend: backend,
  limit: limit, enforce: enforce, globalCheck: globalCheck,
  MAX_FAILS: MAX_FAILS, LOCK_SEC: LOCK_SEC, GLOBAL_THRESHOLD: GLOBAL_THRESHOLD,
  _reset: _reset
};
