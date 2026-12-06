/* FAB zero-overlap + round-3 layout probe (Amr 2026-12-06).
   Run in a real browser at 390px and 360px viewport widths, signed in (viewer is fine):
   paste this file into DevTools console, or evaluate it via a browser task.
   It navigates home / system / search results / compare / More / assistant in both themes,
   scrolls #view through several offsets, and measures VISIBLE intersections
   (content rects clipped to the #view scroll-container rect, exactly what the eye sees)
   against the FAB rect (expanded 13px for ring+bob) and the greeting bubble rect.
   Acceptance: every intersection area === 0; header logo <= 2 lines; compare price 1 line;
   compare row headers <= 2 lines; direct-answer values 1 line; no clipped hero chip.
   Output: window.__fabProbeResult + console line "FAB-PROBE-JSON:{...}". */
(async function fabOverlapProbe() {
  'use strict';
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var view = document.getElementById('view');
  function R(el) { var r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; }
  function inter(a, b) {
    var w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    var h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return (w > 0 && h > 0) ? Math.round(w * h) : 0;
  }
  function clip(r, b) {
    var left = Math.max(r.left, b.left), right = Math.min(r.right, b.right);
    var top = Math.max(r.top, b.top), bottom = Math.min(r.bottom, b.bottom);
    if (right <= left || bottom <= top) return null;
    return { left: left, right: right, top: top, bottom: bottom, width: right - left, height: bottom - top };
  }
  function expand(r, px) { return { left: r.left - px, right: r.right + px, top: r.top - px, bottom: r.bottom + px, width: r.width + 2 * px, height: r.height + 2 * px }; }
  function lineCount(el) {
    if (!el) return 0;
    var range = document.createRange(); range.selectNodeContents(el);
    var tops = [];
    Array.prototype.forEach.call(range.getClientRects(), function (r) {
      if (r.width === 0 && r.height === 0) return;
      if (!tops.some(function (t) { return Math.abs(t - r.top) <= 2; })) tops.push(r.top);
    });
    return tops.length;
  }
  var CONTENT_SEL = '.card,.we-div-tile,.we-pkg,.we-sys-card,.we-sys-row,.we-more-item,.we-hero,.we-answer,.we-status,.we-compare tr,.kv,.we-gf-entry,.gold-banner,.svc,.we-empty';
  function measure(label) {
    var fab = document.getElementById('aiFab');
    var greet = document.getElementById('fabGreet');
    var out = { screen: label, fabVisible: !!(fab && fab.style.display !== 'none' && R(fab).width > 0), maxFab: 0, maxBubble: 0, offenders: [] };
    if (!out.fabVisible) return out;
    var viewR = R(view);
    var fabR = expand(R(fab), 13); /* ring inset 6px + pulse scale + bob 6px */
    var bubR = (greet && greet.classList.contains('show')) ? R(greet) : null;
    view.querySelectorAll(CONTENT_SEL).forEach(function (el) {
      var vis = clip(R(el), viewR); if (!vis) return;
      var a = inter(vis, fabR);
      if (a > 0) { out.maxFab = Math.max(out.maxFab, a); out.offenders.push({ kind: 'fab', area: a, el: (el.className || el.tagName).toString().slice(0, 60) }); }
      if (bubR) {
        var b = inter(vis, bubR);
        if (b > 0) { out.maxBubble = Math.max(out.maxBubble, b); out.offenders.push({ kind: 'bubble', area: b, el: (el.className || el.tagName).toString().slice(0, 60) }); }
      }
    });
    out.fabRect = R(fab); out.viewRect = viewR; out.bubbleRect = bubR;
    return out;
  }
  async function scrollSweep(label, acc) {
    var max = Math.max(0, view.scrollHeight - view.clientHeight);
    var stops = [0, Math.round(max * 0.33), Math.round(max * 0.66), max];
    for (var i = 0; i < stops.length; i++) {
      view.scrollTop = stops[i];
      await sleep(160);
      acc.push(measure(label + ' @scroll ' + stops[i]));
    }
    view.scrollTop = 0; await sleep(80);
  }
  function click(sel) { var el = document.querySelector(sel); if (el) { el.click(); return true; } return false; }
  function headerMeasure() {
    var header = document.querySelector('header.topbar');
    var logo = document.querySelector('header.topbar .logo');
    var items = ['roleBadge', 'homeBtn', 'themeBtn', 'logoutBtn'].map(function (id) { return document.getElementById(id); }).filter(function (e) { return e && e.style.display !== 'none'; });
    var tops = items.map(function (e) { return Math.round(R(e).top); });
    return {
      headerHeight: header ? Math.round(R(header).height) : null,
      logoLines: logo ? lineCount(logo) : null,
      buttonsOneRow: tops.length ? (Math.max.apply(null, tops) - Math.min.apply(null, tops) <= 4) : null
    };
  }
  function chipsMeasure() {
    var hero = document.querySelector('.we-hero'); if (!hero) return null;
    var hr = R(hero); var clipped = 0;
    hero.querySelectorAll('.we-hero-chips .chip').forEach(function (c) { var r = R(c); if (r.left < hr.left - 1 || r.right > hr.right + 1) clipped++; });
    return { clippedChips: clipped };
  }
  function directMeasure() {
    var vals = Array.prototype.map.call(document.querySelectorAll('.card.direct .we-val'), lineCount);
    var prices = Array.prototype.map.call(document.querySelectorAll('.card.direct .we-price-cell'), lineCount);
    return { valueLinesMax: vals.length ? Math.max.apply(null, vals) : null, priceLinesMax: prices.length ? Math.max.apply(null, prices) : null };
  }
  function compareMeasure() {
    var tbl = document.querySelector('.we-compare'); if (!tbl) return null;
    var wrap = tbl.closest('.tblwrap');
    var priceLines = Array.prototype.map.call(tbl.querySelectorAll('.we-cmp-price'), lineCount);
    var headLines = Array.prototype.map.call(tbl.querySelectorAll('tr > th:first-child'), lineCount);
    return {
      tableWidth: Math.round(R(tbl).width),
      wrapClientWidth: wrap ? wrap.clientWidth : null,
      wrapScrollWidth: wrap ? wrap.scrollWidth : null,
      horizontalScroll: wrap ? (wrap.scrollWidth > wrap.clientWidth + 1) : null,
      priceLinesMax: priceLines.length ? Math.max.apply(null, priceLines) : null,
      rowHeaderLinesMax: headLines.length ? Math.max.apply(null, headLines) : null
    };
  }
  async function runTheme(themeName) {
    var acc = [];
    var extra = {};
    click('#logoBtn'); await sleep(350);
    extra.header = headerMeasure(); extra.chips = chipsMeasure();
    await scrollSweep(themeName + '/home', acc);
    /* force the greeting bubble visible to measure its reserved zone */
    var greet = document.getElementById('fabGreet');
    if (greet) { document.body.classList.add('fab-greet-open'); greet.classList.add('show'); await sleep(420); acc.push(measure(themeName + '/home-bubble')); greet.classList.remove('show'); document.body.classList.remove('fab-greet-open'); await sleep(350); }
    click('[data-nav="systems"]'); await sleep(300);
    click('.we-div-tile[data-div="FBB"]'); await sleep(350);
    click('.we-sys-card[data-sys="we-space"], .we-sys-card[data-sys]'); await sleep(450);
    await scrollSweep(themeName + '/system', acc);
    click('[data-nav="search"]'); await sleep(300);
    var inp = document.getElementById('searchInput');
    if (inp) { inp.value = 'سعر ميجا 250'; click('#searchBtn'); await sleep(500); }
    extra.direct = directMeasure();
    await scrollSweep(themeName + '/search', acc);
    var cmpBtns = document.querySelectorAll('[data-compare]');
    if (cmpBtns.length >= 2) { cmpBtns[0].click(); await sleep(120); cmpBtns[1].click(); await sleep(200); }
    click('[data-nav="more"]'); await sleep(300);
    click('[data-go="compare"]'); await sleep(450);
    extra.compare = compareMeasure();
    await scrollSweep(themeName + '/compare', acc);
    click('[data-nav="more"]'); await sleep(350);
    await scrollSweep(themeName + '/more', acc);
    click('[data-nav="advisor"]'); await sleep(450);
    acc.push(measure(themeName + '/assistant'));
    var maxFab = 0, maxBubble = 0, offenders = [];
    acc.forEach(function (m) { maxFab = Math.max(maxFab, m.maxFab || 0); maxBubble = Math.max(maxBubble, m.maxBubble || 0); (m.offenders || []).forEach(function (o) { offenders.push(m.screen + ': ' + o.kind + ' ' + o.area + 'px2 ' + o.el); }); });
    return { theme: themeName, maxFabIntersection: maxFab, maxBubbleIntersection: maxBubble, offenders: offenders, extra: extra, screens: acc };
  }
  var result = { width: window.innerWidth, height: window.innerHeight, runs: [] };
  result.runs.push(await runTheme(document.documentElement.dataset.theme || 'light'));
  click('#themeBtn'); await sleep(400);
  result.runs.push(await runTheme(document.documentElement.dataset.theme || 'dark'));
  result.pass = result.runs.every(function (r) {
    return r.maxFabIntersection === 0 && r.maxBubbleIntersection === 0 &&
      (!r.extra.header || (r.extra.header.logoLines <= 2 && r.extra.header.buttonsOneRow)) &&
      (!r.extra.chips || r.extra.chips.clippedChips === 0) &&
      (!r.extra.direct || ((r.extra.direct.valueLinesMax || 1) <= 1 && (r.extra.direct.priceLinesMax || 1) <= 1)) &&
      (!r.extra.compare || (r.extra.compare.priceLinesMax <= 1 && r.extra.compare.rowHeaderLinesMax <= 2 && !r.extra.compare.horizontalScroll));
  });
  window.__fabProbeResult = result;
  console.log('FAB-PROBE-JSON:' + JSON.stringify(result));
  return result;
})();
