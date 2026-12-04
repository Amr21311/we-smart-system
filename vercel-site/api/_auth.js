/* Shared admin auth for forms API. Underscore-prefixed: not a route.
   Verifies email + salted SHA-256 password hash against server env vars.
   The plaintext password is never stored anywhere. */
const crypto = require('crypto');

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

module.exports = { hashPassword, verifyAdmin };
