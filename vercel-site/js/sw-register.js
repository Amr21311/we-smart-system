/* SW registration + update self-heal: when a new service worker takes
   control of an already-controlled page (a fresh deploy), reload ONCE
   so HTML, min scripts and app chunks all come from the same build —
   mixed generations are what strand the boot loader. The reload is
   sessionStorage-guarded against loops. */
(function () {
  if (!('serviceWorker' in navigator)) return;
  var hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (!hadController) return;
    try {
      if (sessionStorage.getItem('wesmart.swReload') === '1') return;
      sessionStorage.setItem('wesmart.swReload', '1');
    } catch (e) { return; }
    location.reload();
  });
  navigator.serviceWorker.register('sw.js').catch(function () {});
})();
