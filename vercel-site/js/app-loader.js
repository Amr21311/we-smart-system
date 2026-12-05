/* App loader (brief 2.9): reads js/app.manifest.json, fetches each part, verifies byte size +
   SHA-256 (crypto.subtle) before executing. Falls back to the legacy sequential fetch
   (app.js.0, app.js.1, ... until 404) when the manifest is missing or crypto is unavailable. */
(function () {
  function fail() {
    document.body.insertAdjacentHTML('beforeend', '<div style="padding:16px;color:#b00">حصلت مشكلة في تحميل السيستم، حدّث الصفحة</div>');
  }
  function run(bufs) {
    var blob = new Blob(bufs, { type: 'text/javascript' });
    var s = document.createElement('script');
    s.src = URL.createObjectURL(blob);
    document.body.appendChild(s);
  }
  function hex(buf) {
    return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  function legacy() {
    var bufs = [];
    (function next(i) {
      fetch('js/app.js.' + i).then(function (r) {
        if (!r.ok) { if (i === 0) throw 0; run(bufs); return null; }
        return r.arrayBuffer();
      }).then(function (b) { if (b) { bufs.push(b); next(i + 1); } })
        .catch(function () { if (i === 0) fail(); else run(bufs); });
    })(0);
  }
  function verified(manifest) {
    var parts = manifest.parts || [];
    if (!parts.length || !(window.crypto && crypto.subtle)) { legacy(); return; }
    var bufs = new Array(parts.length);
    var jobs = parts.map(function (p, i) {
      return fetch('js/' + p.file).then(function (r) {
        if (!r.ok) throw new Error('part ' + p.file);
        return r.arrayBuffer();
      }).then(function (b) {
        if (b.byteLength !== p.bytes) throw new Error('size ' + p.file);
        return crypto.subtle.digest('SHA-256', b).then(function (h) {
          if (hex(h) !== p.sha256) throw new Error('sha ' + p.file);
          bufs[i] = b;
        });
      });
    });
    Promise.all(jobs).then(function () { run(bufs); }).catch(function () { legacy(); });
  }
  fetch('js/app.manifest.json').then(function (r) {
    if (!r.ok) throw 0;
    return r.json();
  }).then(verified).catch(function () { legacy(); });
})();
