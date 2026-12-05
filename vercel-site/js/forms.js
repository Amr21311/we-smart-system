/* WE Smart V2 — forms library client.
   Built-in forms: local PDFs under forms/ (some split into parts, reassembled here).
   Cloud forms: /api/forms-* (Vercel Blob) — visible to all employees immediately.
   The upload password is sent per request and never persisted. */
(function (root) {
  'use strict';

  var ADMIN_EMAIL = 'amr.a210758@te.eg';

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
      return fetch('forms/' + file + '.b64.' + i).then(function (r) {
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
          return fetch('forms/' + p).then(function (r) {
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
    return apiJson('/api/forms-list', { method: 'GET', headers: { 'Accept': 'application/json' } })
      .then(function (rows) { return Array.isArray(rows) ? rows : []; });
  }

  function uploadCloudForm(o) {
    return fileToBase64(o.file).then(function (b64) {
      return apiJson('/api/forms-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: ADMIN_EMAIL, password: o.password,
          title: o.title, division: o.division, purpose: o.purpose || '',
          filename: o.file.name, contentBase64: b64
        })
      });
    });
  }

  function deleteCloudForm(o) {
    return apiJson('/api/forms-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: o.password, pathname: o.pathname, id: o.id })
    });
  }

  var api = {
    ADMIN_EMAIL: ADMIN_EMAIL,
    fmtSize: fmtSize,
    downloadBuiltin: downloadBuiltin,
    fileToBase64: fileToBase64,
    listCloudForms: listCloudForms,
    uploadCloudForm: uploadCloudForm,
    deleteCloudForm: deleteCloudForm
  };
  root.WEForms = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
