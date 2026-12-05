/* WE Smart V2 — client-side login gate (admin / viewer) with salted SHA-256.
   Passwords are never stored in plaintext; only hashes are compared. */
(function (root) {
  'use strict';

  var SALT = 'wesmart-salt-v1:';
  var ADMIN_EMAIL = 'amr.a210758@te.eg';
  var ADMIN_HASH_DEFAULT = '3d975fe91a38146ecc6a7a1273834d4b322bcc76bde55e7a2fc54c80ac926fc1';
  var VIEWER_USER = 'we';
  var VIEWER_HASH = 'aff2f903464cd7a06baf2c4f190792991a7ebd5635a72fce93a6bc2c4ae888c9';

  /* ---- compact SHA-256 (works in any context, incl. non-secure/jsdom) ---- */
  function sha256(ascii) {
    function rr(v, a) { return (v >>> a) | (v << (32 - a)); }
    var mathPow = Math.pow, maxWord = mathPow(2, 32);
    var result = '';
    var words = [], asciiBitLength = ascii.length * 8;
    var hash = sha256.h = sha256.h || [];
    var k = sha256.k = sha256.k || [];
    var primeCounter = k.length, isComposite = {};
    for (var candidate = 2; primeCounter < 64; candidate++) {
      if (!isComposite[candidate]) {
        for (var i = 0; i < 313; i += candidate) isComposite[i] = candidate;
        hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
        k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
      }
    }
    ascii += '\x80';
    while (ascii.length % 64 - 56) ascii += '\x00';
    for (var i = 0; i < ascii.length; i++) {
      var j = ascii.charCodeAt(i);
      if (j >> 8) return sha256(unescape(encodeURIComponent(arguments[0])));
      words[i >> 2] |= j << ((3 - i) % 4) * 8;
    }
    words[words.length] = (asciiBitLength / maxWord) | 0;
    words[words.length] = asciiBitLength;
    for (var j = 0; j < words.length;) {
      var w = words.slice(j, j += 16), oldHash = hash;
      hash = hash.slice(0, 8);
      for (var i = 0; i < 64; i++) {
        var w15 = w[i - 15], w2 = w[i - 2];
        var a = hash[0], e = hash[4];
        var temp1 = hash[7]
          + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25))
          + ((e & hash[5]) ^ ((~e) & hash[6]))
          + k[i]
          + (w[i] = (i < 16) ? w[i] : (
            w[i - 16]
            + (rr(w15, 7) ^ rr(w15, 18) ^ (w15 >>> 3))
            + w[i - 7]
            + (rr(w2, 17) ^ rr(w2, 19) ^ (w2 >>> 10))
          ) | 0);
        var temp2 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22))
          + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash = [(temp1 + temp2) | 0].concat(hash);
        hash[4] = (hash[4] + temp1) | 0;
      }
      for (var i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
    }
    for (var i = 0; i < 8; i++) {
      for (var j = 3; j + 1; j--) {
        var b = (hash[i] >> (j * 8)) & 255;
        result += ((b < 16) ? '0' : '') + b.toString(16);
      }
    }
    return result;
  }

  function hashPassword(pw) { return sha256(SALT + String(pw == null ? '' : pw)); }

  function adminHash() {
    try {
      var h = localStorage.getItem('wesmart.adminHash');
      if (h && /^[0-9a-f]{64}$/.test(h)) return h;
    } catch (e) {}
    return ADMIN_HASH_DEFAULT;
  }

  function getSession() {
    try {
      var s = sessionStorage.getItem('wesmart.session');
      if (!s) return null;
      var o = JSON.parse(s);
      return (o && (o.role === 'admin' || o.role === 'viewer')) ? o : null;
    } catch (e) { return null; }
  }
  function setSession(role) {
    try { sessionStorage.setItem('wesmart.session', JSON.stringify({ role: role, at: new Date().toISOString() })); } catch (e) {}
  }
  function logout() { try { sessionStorage.removeItem('wesmart.session'); sessionStorage.removeItem('wesmart.token'); } catch (e) {} }

  /* Best-effort: ask the server for a chat bearer token (brief 2.5). Tolerates a null token
     (AUTH_SECRET unset server-side) and any network failure — the local session is unaffected. */
  function fetchToken(user, password) {
    try {
      if (typeof fetch !== 'function') return;
      fetch('api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: user, password: password }) })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          try {
            if (j && j.ok && j.token) sessionStorage.setItem('wesmart.token', j.token);
            else sessionStorage.removeItem('wesmart.token');
          } catch (e) {}
        }).catch(function () {});
    } catch (e) {}
  }

  /* Returns {ok:true, role} or {ok:false, error} */
  function login(user, password) {
    var u = String(user == null ? '' : user).trim().toLowerCase();
    var pw = String(password == null ? '' : password).trim();
    var h = hashPassword(pw);
    var isAdminUser = (u === ADMIN_EMAIL || u === ADMIN_EMAIL.split('@')[0]);
    if (isAdminUser && h === adminHash()) { setSession('admin'); fetchToken(u, pw); return { ok: true, role: 'admin' }; }
    if (u === VIEWER_USER && h === VIEWER_HASH) { setSession('viewer'); fetchToken(u, pw); return { ok: true, role: 'viewer' }; }
    if (isAdminUser || u === VIEWER_USER) return { ok: false, error: 'كلمة السر غير صحيحة — تأكد إن الكيبورد إنجليزي وإن الحروف الكبيرة والصغيرة مظبوطة، وجرب زرار إظهار كلمة السر.' };
    return { ok: false, error: 'الإيميل أو اسم المستخدم غير صحيح — راجع اللي كتبته وحاول تاني.' };
  }

  function changeAdminPassword(currentPw, newPw) {
    if (hashPassword(currentPw) !== adminHash()) return { ok: false, error: 'كلمة السر الحالية غير صحيحة.' };
    if (!newPw || String(newPw).length < 6) return { ok: false, error: 'كلمة السر الجديدة لازم تكون 6 حروف على الأقل.' };
    try { localStorage.setItem('wesmart.adminHash', hashPassword(newPw)); } catch (e) { return { ok: false, error: 'مش قادر أحفظ — مساحة التخزين ممتلئة.' }; }
    return { ok: true };
  }

  var api = {
    sha256: sha256, hashPassword: hashPassword, adminHash: adminHash,
    getSession: getSession, login: login, logout: logout, fetchToken: fetchToken,
    changeAdminPassword: changeAdminPassword, ADMIN_EMAIL: ADMIN_EMAIL
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WEAuth = api;
})(typeof window !== 'undefined' ? window : globalThis);
