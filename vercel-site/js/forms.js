/* WE Sales Hub — forms library client (Phase 4 security closure).
   Every forms call carries the signed session token: built-in PDFs are
   served by /api/forms-download (the static /forms/* URLs redirect there
   and refuse unauthenticated requests), cloud list/download need any valid
   token, upload/delete need an admin token. No password is ever sent. */
(function (root) {
  'use strict';

  var ADMIN_EMAIL = 'amr.a210758@te.eg';

  function authHeaders(extra) {
    var h = extra || {};
    try { if (root.WEAuth && WEAuth.authHeaders) return WEAuth.authHeaders(h); } catch (e) {}
    return h;
  }
  function dlUrl(name) { return '/api/forms-download?file=' + encodeURIComponent(name); }

  function fmtSize(n) {
    n = Number(n);
    if (!n || isNaN(n)) return '—';
    if (n < 1024) return n + ' بايت';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' كيلوبايت';
    return (Math.round(n / 1024 / 102.4) / 10) + ' ميجا';
  }

  function triggerDownload(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  /* built-in: fetch parts in order → Blob → download named by form title.
     Parts may be stored base64-encoded (<file>.b64.N, Git-friendly) or as raw
     binary chunks (<file>.N); try base64 first, fall back to binary. */
  function b64ToBuf(b64) {
    var bin = atob(b64.replace(/\s/g, ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }
  function downloadBuiltin(form) {
    var file = form.file;
    function tryB64(i, acc) {
      return fetch(dlUrl(file + '.b64.' + i), { headers: authHeaders({}) }).then(function (r) {
        if (!r.ok) { if (i === 0) return null; return acc; }
        return r.text().then(function (t) { acc.push(t); return tryB64(i + 1, acc); });
      }).catch(function () { return i === 0 ? null : acc; });
    }
    return tryB64(0, []).then(function (bparts) {
      if (bparts && bparts.length) {
        var blob = new Blob([b64ToBuf(bparts.join(''))], { type: 'application/pdf' });
        triggerDownload(blob, form.title + '.pdf');
        return blob;
      }
      var parts = (form.parts && form.parts.length) ? form.parts : [form.file];
      var chain = Promise.resolve([]);
      parts.forEach(function (p) {
        chain = chain.then(function (bufs) {
          return fetch(dlUrl(p), { headers: authHeaders({}) }).then(function (r) {
            if (!r.ok) throw new Error('تعذر تحميل جزء من النموذج (' + p + ')');
            return r.arrayBuffer();
          }).then(function (b) { bufs.push(b); return bufs; });
        });
      });
      return chain.then(function (bufs) {
        var blob = new Blob(bufs, { type: 'application/pdf' });
        triggerDownload(blob, form.title + '.pdf');
        return blob;
      });
    });
  }

  function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () {
        var s = String(r.result || '');
        resolve(s.indexOf(',') !== -1 ? s.split(',')[1] : s);
      };
      r.onerror = function () { reject(new Error('تعذر قراءة الملف')); };
      r.readAsDataURL(file);
    });
  }

  function apiJson(url, opts) {
    return fetch(url, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.error || 'حصلت مشكلة في الاتصال بالسيرفر');
        return j;
      });
    });
  }

  function listCloudForms() {
    return apiJson('/api/forms-list', { method: 'GET', headers: authHeaders({ 'Accept': 'application/json' }) })
      .then(function (rows) { return Array.isArray(rows) ? rows : []; });
  }

  /* Cloud download goes through the token-checked proxy, never the raw URL. */
  function downloadCloud(form) {
    return fetch('/api/forms-download?blob=' + encodeURIComponent(form.pathname || ''), { headers: authHeaders({}) })
      .then(function (r) {
        if (!r.ok) throw new Error('تعذر تنزيل النموذج — سجل دخولك وحاول تاني');
        return r.blob();
      }).then(function (blob) {
        var name = form.filename || (form.title || 'نموذج');
        if (!/\.[a-z0-9]+$/i.test(name)) name += '.pdf';
        triggerDownload(blob, name);
        return blob;
      });
  }

  function uploadCloudForm(o) {
    return fileToBase64(o.file).then(function (b64) {
      return apiJson('/api/forms-upload', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          title: o.title, division: o.division, purpose: o.purpose || '',
          filename: o.file.name, contentBase64: b64
        })
      });
    });
  }

  function deleteCloudForm(o) {
    return apiJson('/api/forms-delete', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ pathname: o.pathname, id: o.id })
    });
  }

  var api = {
    ADMIN_EMAIL: ADMIN_EMAIL,
    fmtSize: fmtSize,
    downloadBuiltin: downloadBuiltin,
    downloadCloud: downloadCloud,
    fileToBase64: fileToBase64,
    listCloudForms: listCloudForms,
    uploadCloudForm: uploadCloudForm,
    deleteCloudForm: deleteCloudForm
  };
  root.WEForms = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
