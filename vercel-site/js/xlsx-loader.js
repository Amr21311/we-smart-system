/* WE Sales Hub — lazy SheetJS loader (M2 + page-weight budget).
   SheetJS 0.20.3 is ~950KB and is only needed for BSS sheet import and
   document Excel extraction, so it is NOT part of first load: this
   loader injects the vendored, SRI-pinned build on demand —
   (a) as soon as any file picker fires (fetch runs parallel to the
       app's FileReader), and
   (b) at idle after window load, so the library is already cached by
       the time an employee reaches the import screen.
   Consumers that can await should call window.WESMARTEnsureXlsx(). */
(function () {
  'use strict';
  var SRC = 'js/vendor/xlsx.full.min.js';
  var SRI = 'sha384-EnyY0/GSHQGSxSgMwaIPzSESbqoOLSexfnSMN2AP+39Ckmn92stwABZynq1JyzdT';
  var promise = null;
  function ensure() {
    if (typeof window.XLSX !== 'undefined') return Promise.resolve(window.XLSX);
    if (promise) return promise;
    promise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = SRC;
      s.integrity = SRI;
      s.crossOrigin = 'anonymous';
      s.referrerPolicy = 'no-referrer';
      s.onload = function () { resolve(window.XLSX); };
      s.onerror = function () { promise = null; reject(new Error('xlsx_load_failed')); };
      document.head.appendChild(s);
    });
    return promise;
  }
  window.WESMARTEnsureXlsx = ensure;
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t && t.type === 'file') ensure().catch(function () { /* app surfaces its own error */ });
  }, true);
  function idlePreload() {
    if (window.requestIdleCallback) requestIdleCallback(function () { ensure().catch(function () {}); }, { timeout: 5000 });
    else setTimeout(function () { ensure().catch(function () {}); }, 3000);
  }
  if (document.readyState === 'complete') idlePreload();
  else window.addEventListener('load', idlePreload);
})();
