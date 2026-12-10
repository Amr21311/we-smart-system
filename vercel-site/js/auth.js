/* WE Sales Hub — server-first login (Phase 4 security closure).
   The browser NEVER compares passwords and holds NO password hash: login
   posts to /api/login, the server verifies against env hashes and returns
   an HMAC-signed token (role + 12h expiry). The client stores the token and
   sends it as Authorization on protected calls; the role shown in the UI is
   decoded from the token for display only — every server decision re-reads
   the role from the verified token. The public WE/WE password is retired. */
(function (root) {
  'use strict';

  var ADMIN_EMAIL = 'amr.a210758@te.eg';

  function b64uDecode(s) {
    try {
      var b = String(s).replace(/-/g, '+').replace(/_/g, '/');
      while (b.length % 4) b += '=';
      return decodeURIComponent(escape(atob(b)));
    } catch (e) { return null; }
  }

  /* Display-only session view decoded from the signed token payload.
     The server re-verifies the signature on every protected call.
     Token v2 payloads are JSON {v:2, role, exp, jti}; legacy v1
     "role.exp" payloads still parse during the grace window. */
  function getSession() {
    try {
      var t = sessionStorage.getItem('wesmart.token');
      if (!t) return null;
      var parts = t.split('.');
      if (parts.length !== 2) return null;
      var decoded = b64uDecode(parts[0]);
      if (!decoded) return null;
      var role = null, exp = 0;
      if (decoded.charAt(0) === '{') {
        var obj = null;
        try { obj = JSON.parse(decoded); } catch (e) { return null; }
        if (!obj || obj.v !== 2) return null;
        role = obj.role; exp = parseInt(obj.exp, 10);
      } else {
        var dot = decoded.lastIndexOf('.');
        if (dot === -1) return null;
        role = decoded.slice(0, dot);
        exp = parseInt(decoded.slice(dot + 1), 10);
      }
      if (role !== 'admin' && role !== 'viewer') return null;
      if (!exp || exp * 1000 < Date.now()) { logout(); return null; }
      return { role: role, exp: exp };
    } catch (e) { return null; }
  }

  function token() {
    try { return sessionStorage.getItem('wesmart.token') || null; } catch (e) { return null; }
  }

  function authHeaders(extra) {
    var h = extra || {};
    var t = token();
    if (t) h.Authorization = 'Bearer ' + t;
    return h;
  }

  function setToken(t) {
    try {
      if (t) sessionStorage.setItem('wesmart.token', t);
      else sessionStorage.removeItem('wesmart.token');
      sessionStorage.removeItem('wesmart.session');
    } catch (e) {}
  }

  /* Logout: revoke the session server-side (Phase 9 M4 — the token's
     jti is denylisted so a copied token dies immediately), then drop
     the token, the legacy local session/hash, and the cached
     knowledge data. The revoke call is best-effort: local logout
     always completes even offline. Amr's own local records (sales
     events, payments, settings, admin overrides in localStorage) are
     deliberately untouched. */
  function logout() {
    try {
      var t = token();
      if (t && typeof fetch === 'function') {
        fetch('api/login?action=logout', {
          method: 'POST', keepalive: true,
          headers: { 'Authorization': 'Bearer ' + t }
        }).catch(function () {});
      }
    } catch (e) {}
    setToken(null);
    try { localStorage.removeItem('wesmart.adminHash'); } catch (e) {}
    try {
      if (root.caches && caches.keys) {
        caches.keys().then(function (ks) {
          ks.forEach(function (k) { if (/-data$/.test(k)) caches.delete(k); });
        }).catch(function () {});
      }
    } catch (e) {}
    try { if (root.WEStore && WEStore.clearKnowledge) WEStore.clearKnowledge(); } catch (e) {}
  }

  /* POST /api/login. Resolves {ok:true, role} or {ok:false, error}. */
  function login(user, password) {
    var u = String(user == null ? '' : user).trim();
    var pw = String(password == null ? '' : password);
    if (!u || !pw.trim()) return Promise.resolve({ ok: false, error: 'اكتب اسم المستخدم وكلمة السر.' });
    if (typeof fetch !== 'function') return Promise.resolve({ ok: false, error: 'المتصفح ده مش بيدعم الدخول الآمن — جرّب متصفح حديث.' });
    return fetch('api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user: u, password: pw })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, j: j || {} }; });
    }).then(function (out) {
      var j = out.j;
      if (out.status === 200 && j.ok && j.token) {
        setToken(j.token);
        var s = getSession();
        return { ok: true, role: s ? s.role : j.role };
      }
      if (j.reason === 'locked') {
        var mins = Math.max(1, Math.ceil((j.retryAfterSec || 900) / 60));
        return { ok: false, error: 'محاولات دخول غلط كتير — الدخول مقفول مؤقتًا. جرّب بعد ' + mins + ' دقيقة.' };
      }
      if (j.reason === 'not_configured' || out.status === 503) {
        return { ok: false, error: 'النظام قيد الإعداد — جرّب تاني بعد شوية.' };
      }
      return { ok: false, error: 'بيانات الدخول غير صحيحة — تأكد إن الكيبورد إنجليزي وإن الحروف الكبيرة والصغيرة مظبوطة، وجرب زرار إظهار كلمة السر.' };
    }).catch(function () {
      return { ok: false, error: 'مش قادر أوصل للسيرفر — تأكد من الاتصال بالإنترنت وحاول تاني.' };
    });
  }

  /* Admin password now lives only in Vercel env (ADMIN_PW_HASH_V2); it is
     changed from the Vercel dashboard, never from the browser. */
  function changeAdminPassword() {
    return { ok: false, error: 'كلمة سر الأدمن بتتغير من متغيرات Vercel (ADMIN_PW_HASH_V2) بس — اطلب من Spark يجهزلك البصمة الجديدة ولصقها بنفسك.' };
  }

  var api = {
    getSession: getSession, login: login, logout: logout,
    token: token, authHeaders: authHeaders,
    changeAdminPassword: changeAdminPassword, ADMIN_EMAIL: ADMIN_EMAIL
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WEAuth = api;
})(typeof window !== 'undefined' ? window : globalThis);
