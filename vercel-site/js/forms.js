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

  /* ---- download integrity (P0 audit fix C2) ----
     A multi-part PDF must never be saved truncated behind a success
     toast. Every download is verified BEFORE saving: %PDF header,
     %%EOF trailer, exact byte length against form.size when known,
     and per-part Content-Length against the bytes actually received.
     Any mismatch rejects with an Arabic error (callers toast it and
     re-enable the button, so the employee can retry) — success is
     claimed only for a verified file. */
  var ERR_TRUNCATED = 'النموذج وصل ناقص (انقطع التحميل قبل ما يكتمل) — ما اتحفظش حاجة. حاول التنزيل تاني.';
  var ERR_BAD_PDF = 'الملف اللي وصل مش PDF سليم — ما اتحفظش حاجة. حاول التنزيل تاني، ولو اتكررت بلغ مدير النظام.';
  function verifyPdfBytes(buf, expectedSize) {
    var bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf || []);
    if (bytes.length < 5 || bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46) {
      throw new Error(ERR_BAD_PDF);
    }
    var exp = Number(expectedSize);
    if (exp > 0 && bytes.length !== exp) throw new Error(ERR_TRUNCATED);
    var tail = '';
    for (var i = Math.max(0, bytes.length - 2048); i < bytes.length; i++) tail += String.fromCharCode(bytes[i]);
    if (tail.indexOf('%%EOF') === -1) throw new Error(ERR_TRUNCATED);
    return true;
  }
  function verifyLength(actual, expected) {
    var exp = Number(expected);
    if (exp > 0 && Number(actual) !== exp) throw new Error(ERR_TRUNCATED);
    return true;
  }
  function partLengthOk(r, receivedBytes) {
    var cl = null;
    try { cl = r.headers && r.headers.get ? r.headers.get('content-length') : null; } catch (e) {}
    if (cl != null && cl !== '' && Number(cl) !== receivedBytes) throw new Error(ERR_TRUNCATED);
  }
  function concatBufs(bufs) {
    var total = bufs.reduce(function (a, b) { return a + b.byteLength; }, 0);
    var out = new Uint8Array(total); var off = 0;
    bufs.forEach(function (b) { out.set(new Uint8Array(b), off); off += b.byteLength; });
    return out.buffer;
  }

  /* built-in: fetch parts in order → verify → Blob → download named by
     form title. Parts may be stored base64-encoded (<file>.b64.N,
     Git-friendly) or as raw binary chunks (<file>.N); try base64
     first, fall back to binary only when part 0 is absent. A missing
     or short part AFTER part 0 is an integrity failure, never a
     silent truncation. */
  function b64ToBuf(b64) {
    var bin;
    try { bin = atob(String(b64).replace(/\s/g, '')); }
    catch (e) { throw new Error(ERR_BAD_PDF); }
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }
  function downloadBuiltin(form) {
    var file = form.file;
    var expectedParts = (form.parts && form.parts.length) ? form.parts.length : 0;
    function tryB64(i, acc) {
      return fetch(dlUrl(file + '.b64.' + i), { headers: authHeaders({}) }).then(function (r) {
        if (!r.ok) {
          if (i === 0) return null; /* no b64 storage — binary fallback */
          if (expectedParts && i < expectedParts) throw new Error(ERR_TRUNCATED);
          return acc;
        }
        return r.text().then(function (t) {
          partLengthOk(r, new Blob([t]).size);
          acc.push(t); return tryB64(i + 1, acc);
        });
      }).catch(function (e) {
        if (e && e.message === ERR_TRUNCATED) throw e;
        if (i === 0) return null;
        if (expectedParts && i < expectedParts) throw new Error(ERR_TRUNCATED);
        throw new Error(ERR_TRUNCATED);
      });
    }
    return tryB64(0, []).then(function (bparts) {
      if (bparts && bparts.length) {
        if (expectedParts && bparts.length !== expectedParts) throw new Error(ERR_TRUNCATED);
        var buf = b64ToBuf(bparts.join(''));
        verifyPdfBytes(buf, form.size);
        var blob = new Blob([buf], { type: 'application/pdf' });
        triggerDownload(blob, form.title + '.pdf');
        return blob;
      }
      var parts = (form.parts && form.parts.length) ? form.parts : [form.file];
      var chain = Promise.resolve([]);
      parts.forEach(function (p) {
        chain = chain.then(function (bufs) {
          return fetch(dlUrl(p), { headers: authHeaders({}) }).then(function (r) {
            if (!r.ok) throw new Error('تعذر تحميل جزء من النموذج (' + p + ') — حاول التنزيل تاني.');
            return r.arrayBuffer().then(function (b) { partLengthOk(r, b.byteLength); return b; });
          }).then(function (b) { bufs.push(b); return bufs; });
        });
      });
      return chain.then(function (bufs) {
        var buf = concatBufs(bufs);
        verifyPdfBytes(buf, form.size);
        var blob = new Blob([buf], { type: 'application/pdf' });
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
      .then(function (rows) {
        /* H2: pathname only — strip any raw blob url defensively so
           no client code path can ever link to it directly. */
        return (Array.isArray(rows) ? rows : []).map(function (r) {
          var out = Object.assign({}, r);
          delete out.url;
          return out;
        });
      });
  }

  /* Cloud download goes through the token-checked proxy, never the raw
     URL. Verified before saving (P0 C2): Content-Length and the
     recorded form.size must match the bytes received; PDFs must also
     pass the %PDF/%%EOF checks. */
  function downloadCloud(form) {
    return fetch('/api/forms-download?blob=' + encodeURIComponent(form.pathname || ''), { headers: authHeaders({}) })
      .then(function (r) {
        if (!r.ok) throw new Error('تعذر تنزيل النموذج — سجل دخولك وحاول تاني');
        return r.arrayBuffer().then(function (buf) { partLengthOk(r, buf.byteLength); return buf; });
      }).then(function (buf) {
        var name = form.filename || (form.title || 'نموذج');
        if (!/\.[a-z0-9]+$/i.test(name)) name += '.pdf';
        if (/\.pdf$/i.test(name)) verifyPdfBytes(buf, form.size);
        else verifyLength(buf.byteLength, form.size);
        var blob = new Blob([buf], { type: /\.pdf$/i.test(name) ? 'application/pdf' : 'application/octet-stream' });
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
    deleteCloudForm: deleteCloudForm,
    verifyPdfBytes: verifyPdfBytes,
    verifyLength: verifyLength
  };
  root.WEForms = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
