/* FAB zero-overlap probe — ROUND 4-FIX (Amr 2026-12-06): VISIBLE intersection acceptance.
   The 84px gutter column is REMOVED; the reserved strip above the bottom nav is what stops
   the FAB covering content (#view ends above the FAB strip, so content is clipped there).
   Run in a real browser at 390px and 360px viewport widths, signed in (viewer is fine):
   paste this file into DevTools console, or evaluate it via a browser task / puppeteer.
   It navigates home / system (Space + Gold) / search results / compare (empty, 2, 3 and 4
   packages) / More / assistant in both themes, scrolls #view through 6 positions (0 -> end),
   and at each position measures intersections between the FAB zone and every element inside
   #view (plus #view, header and nav), CLIPPED to #view's visible box (visible intersection).
   Raw (unclipped) intersections are reported too for transparency — a partially scrolled
   element's raw rect extends below #view's bottom edge but is invisible there by construction.
   FAB zone = union of the FAB rect, the live pulse-ring rect, and the theoretical max ring
   expansion ((half+5px)*1.25, bob +6px up), so the result holds at every animation phase.
   Acceptance: (a) every VISIBLE (clipped) FAB intersection === 0; (b) FAB rect fully inside
   the viewport; (c) elementFromPoint at the FAB center returns the FAB;
   bubble visible (clipped) intersection 0 + one line; header logo <= 2 lines, buttons one row;
   compare price+unit 1 line, row headers <= 2 lines, no horizontal scroll, trust pill contained;
   item-2: FBB tile cheapest line 1 line, «حتى 200» chip 1 line; direct-answer values 1 line.
   Output: window.__fabProbeResult + console line "FAB-PROBE-JSON:{...}". */
(async function fabOverlapProbe() {
  'use strict';
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var view = document.getElementById('view');
  function R(el) { var r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; }
  function inter(a, b) {
    var w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    var h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return (w > 0 && h > 0) ? Math.round(w * h * 100) / 100 : 0;
  }
  function clip(r, b) {
    var left = Math.max(r.left, b.left), right = Math.min(r.right, b.right);
    var top = Math.max(r.top, b.top), bottom = Math.min(r.bottom, b.bottom);
    if (right <= left || bottom <= top) return null;
    return { left: left, right: right, top: top, bottom: bottom, width: right - left, height: bottom - top };
  }
  function union(a, b) {
    if (!a) return b; if (!b) return a;
    return { left: Math.min(a.left, b.left), right: Math.max(a.right, b.right), top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) };
  }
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
  function fabZone() {
    var fab = document.getElementById('aiFab');
    if (!fab || fab.style.display === 'none') return null;
    var fr = R(fab); if (!fr.width) return null;
    var zone = { left: fr.left, right: fr.right, top: fr.top, bottom: fr.bottom };
    var ring = fab.querySelector('.fab-ring');
    if (ring) zone = union(zone, R(ring));
    /* theoretical max: ring inset -5px scaled 1.25 about center, bob lifts 6px */
    var cx = (fr.left + fr.right) / 2, cy = (fr.top + fr.bottom) / 2;
    var half = (fr.width / 2 + 5) * 1.25;
    zone = union(zone, { left: cx - half, right: cx + half, top: cy - half - 6, bottom: cy + half });
    return { zone: zone, fab: fr };
  }
  function contentEls() {
    var els = [view];
    view.querySelectorAll('*').forEach(function (el) { els.push(el); });
    var header = document.querySelector('header.topbar'); if (header) els.push(header);
    var nav = document.getElementById('bottomnav'); if (nav) els.push(nav);
    return els;
  }
  function measure(label) {
    var fz = fabZone();
    var greet = document.getElementById('fabGreet');
    var out = { screen: label, fabVisible: !!fz, maxFabRaw: 0, maxFabVisible: 0, maxBubbleRaw: 0, maxBubbleVisible: 0, maxFabInteractive: 0, maxBubbleInteractive: 0, fabNavInter: 0, fabHeaderInter: 0, bandGap: null, fabInViewport: null, fabHit: null, offenders: [] };
    /* Amr 2026-12-10 movable-FAB model: the robot floats at an edge and
       dodges interactive elements; acceptance = zero intersection with
       nav/header/interactive elements at every scroll stop + no white
       band (view bottom edge to nav top <= 8px). Raw card-area overlap
       while content scrolls beneath the movable icon is reported, not
       gated — Amr can drag the icon anywhere. */
    var navEl = document.querySelector('nav.bottomnav');
    if (navEl) out.bandGap = Math.round(R(navEl).top - viewR.bottom);
    if (fz) {
      if (navEl) out.fabNavInter = inter(R(navEl), fz.zone);
      var hdrEl = document.querySelector('header.topbar');
      if (hdrEl) out.fabHeaderInter = inter(R(hdrEl), fz.zone);
      view.querySelectorAll('button, a, input, select, textarea, summary').forEach(function (el) {
        var r = R(el); if (!r.width || !r.height || r.height > 160) return;
        var vis = clip(r, viewR); if (!vis) return;
        var a = inter(vis, fz.zone);
        if (a > 0) { out.maxFabInteractive = Math.max(out.maxFabInteractive, a); if (out.offenders.length < 8) out.offenders.push({ kind: 'fab-interactive', area: a, el: (el.className || el.tagName).toString().slice(0, 60), left: Math.round(r.left), top: Math.round(r.top) }); }
        if (bubR) { var ba = inter(vis, bubR); if (ba > 0) out.maxBubbleInteractive = Math.max(out.maxBubbleInteractive, ba); }
      });
    }
    var viewR = R(view);
    var bubR = (greet && greet.classList.contains('show')) ? R(greet) : null;
    contentEls().forEach(function (el) {
      var r = R(el);
      if (!r.width || !r.height) return;
      if (fz) {
        var a = inter(r, fz.zone);
        if (a > 0) out.maxFabRaw = Math.max(out.maxFabRaw, a);
        var vis = clip(r, viewR);
        if (vis) {
          var av = inter(vis, fz.zone);
          if (av > 0) { out.maxFabVisible = Math.max(out.maxFabVisible, av); if (out.offenders.length < 8) out.offenders.push({ kind: 'fab-visible', area: av, el: (el.className && el.className.baseVal !== undefined ? '' : el.className || el.tagName).toString().slice(0, 60), left: Math.round(r.left), top: Math.round(r.top) }); }
        }
      }
      if (bubR) {
        var b = inter(r, bubR);
        if (b > 0) out.maxBubbleRaw = Math.max(out.maxBubbleRaw, b);
        var vis = clip(r, viewR);
        if (vis) { var bv = inter(vis, bubR); if (bv > 0) out.maxBubbleVisible = Math.max(out.maxBubbleVisible, bv); }
      }
    });
    if (fz) {
      out.fabRect = fz.fab; out.zoneRect = fz.zone;
      out.fabInViewport = fz.fab.left >= 0 && fz.fab.top >= 0 && fz.fab.right <= window.innerWidth && fz.fab.bottom <= window.innerHeight;
      var cx = (fz.fab.left + fz.fab.right) / 2, cy = (fz.fab.top + fz.fab.bottom) / 2;
      var hit = document.elementFromPoint(cx, cy);
      out.fabHit = !!(hit && hit.closest && hit.closest('#aiFab'));
    }
    out.bubbleRect = bubR;
    out.bubbleLines = bubR ? lineCount(greet) : null;
    return out;
  }
  async function scrollSweep(label, acc) {
    var max = Math.max(0, view.scrollHeight - view.clientHeight);
    var stops = [0, 0.2, 0.4, 0.6, 0.8, 1].map(function (f) { return Math.round(max * f); });
    for (var i = 0; i < stops.length; i++) {
      view.scrollTop = stops[i];
      await sleep(650); /* let scroll-shrink + dodge settle before measuring */
      acc.push(measure(label + ' @scroll ' + stops[i]));
    }
    view.scrollTop = 0; await sleep(80);
  }
  function click(sel) { var el = document.querySelector(sel); if (el) { el.click(); return true; } return false; }
  function headerMeasure() {
    var header = document.querySelector('header.topbar');
    var logo = document.querySelector('header.topbar .logo');
    var items = ['roleBadge', 'homeBtn', 'themeBtn', 'logoutBtn'].map(function (id) { return document.getElementById(id); }).filter(function (e) { return e && e.style.display !== 'none'; });
    var centers = items.map(function (e) { var r = R(e); return Math.round(r.top + r.height / 2); });
    return {
      headerHeight: header ? Math.round(R(header).height) : null,
      logoLines: logo ? lineCount(logo) : null,
      buttonsOneRow: centers.length ? (Math.max.apply(null, centers) - Math.min.apply(null, centers) <= 4) : null
    };
  }
  function chipsMeasure() {
    var hero = document.querySelector('.we-hero'); if (!hero) return null;
    var hr = R(hero); var clipped = 0;
    hero.querySelectorAll('.we-hero-chips .chip').forEach(function (c) { var r = R(c); if (r.left < hr.left - 1 || r.right > hr.right + 1) clipped++; });
    return { clippedChips: clipped };
  }
  function item2Measure() {
    var cheap = document.querySelector('.we-div-tile[data-div="FBB"] .we-div-cheap');
    var chip = document.querySelector('[data-fcapacity="le200"]');
    return {
      fbbCheapLines: cheap ? lineCount(cheap) : null,
      fbbCheapText: cheap ? cheap.textContent : null,
      capChipLines: chip ? lineCount(chip) : null
    };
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
    var trustOk = true;
    tbl.querySelectorAll('.we-cmp-trust .we-trust-label').forEach(function (pill) {
      var td = pill.closest('td'); if (!td) return;
      var pr = R(pill), tr = R(td);
      if (pr.left < tr.left - 1 || pr.right > tr.right + 1) trustOk = false;
    });
    /* font floor (Amr 2026-12-06): no computed font below 11px in the compare table;
       unit values may split cleanly into 2 whole parts (<=2 lines, parts never split) */
    var minFont = 1e9;
    tbl.querySelectorAll('*').forEach(function (el) {
      if (el.children.length === 0 && el.textContent.trim()) minFont = Math.min(minFont, parseFloat(getComputedStyle(el).fontSize));
    });
    var valLines = Array.prototype.map.call(tbl.querySelectorAll('.we-valwrap'), lineCount);
    var partLines = Array.prototype.map.call(tbl.querySelectorAll('.we-valp'), lineCount);
    return {
      tableLeft: Math.round(R(tbl).left),
      tableWidth: Math.round(R(tbl).width),
      wrapClientWidth: wrap ? wrap.clientWidth : null,
      wrapScrollWidth: wrap ? wrap.scrollWidth : null,
      horizontalScroll: wrap ? (wrap.scrollWidth > wrap.clientWidth + 1) : null,
      priceLinesMax: priceLines.length ? Math.max.apply(null, priceLines) : null,
      rowHeaderLinesMax: headLines.length ? Math.max.apply(null, headLines) : null,
      trustContained: trustOk,
      minFont: minFont === 1e9 ? null : minFont,
      valueLinesMax: valLines.length ? Math.max.apply(null, valLines) : null,
      partLinesMax: partLines.length ? Math.max.apply(null, partLines) : null
    };
  }
  async function clearCompare() {
    click('[data-nav="more"]'); await sleep(250);
    click('[data-go="compare"]'); await sleep(350);
    for (var i = 0; i < 6; i++) {
      var rm = document.querySelector('[data-rm]');
      if (!rm) break;
      rm.click(); await sleep(200);
    }
  }
  async function runTheme(themeName) {
    var acc = [];
    var extra = {};
    await clearCompare();
    click('#logoBtn'); await sleep(350);
    extra.header = headerMeasure(); extra.chips = chipsMeasure();
    extra.item2home = item2Measure();
    await scrollSweep(themeName + '/home', acc);
    /* greeting bubble: prefer the app's own armed show (verifies auto-hide on scroll);
       if already seen this session, force-show for the geometry measure only */
    var greet = document.getElementById('fabGreet');
    if (greet) {
      var armed = greet.classList.contains('show');
      if (!armed) { for (var w = 0; w < 10 && !greet.classList.contains('show'); w++) await sleep(250); armed = greet.classList.contains('show'); }
      extra.bubbleArmedNaturally = armed;
      if (!armed) { greet.classList.add('show'); await sleep(420); }
      acc.push(measure(themeName + '/home-bubble'));
      view.scrollTop = 60; await sleep(250);
      extra.bubbleHiddenOnScroll = armed ? !greet.classList.contains('show') : null;
      greet.classList.remove('show'); view.scrollTop = 0; await sleep(300);
    }
    click('[data-nav="more"]'); await sleep(300);
    click('[data-go="compare"]'); await sleep(400);
    await scrollSweep(themeName + '/compare-empty', acc);
    click('[data-nav="systems"]'); await sleep(300);
    click('.we-div-tile[data-div="FBB"]'); await sleep(350);
    click('.we-sys-card[data-sys="we-space"]'); await sleep(450);
    extra.item2sys = item2Measure();
    await scrollSweep(themeName + '/system-space', acc);
    click('#logoBtn'); await sleep(300);
    click('[data-gold]'); await sleep(450);
    await scrollSweep(themeName + '/system-gold', acc);
    click('[data-nav="search"]'); await sleep(300);
    var inp = document.getElementById('searchInput');
    if (inp) { inp.value = 'سعر ميجا 250'; click('#searchBtn'); await sleep(500); }
    extra.direct = directMeasure();
    await scrollSweep(themeName + '/search', acc);
    var cmpBtns = document.querySelectorAll('#searchResults [data-compare]');
    if (cmpBtns.length >= 2) { cmpBtns[0].click(); await sleep(120); cmpBtns[1].click(); await sleep(200); }
    click('[data-nav="more"]'); await sleep(300);
    click('[data-go="compare"]'); await sleep(450);
    extra.compare2 = compareMeasure();
    await scrollSweep(themeName + '/compare-2', acc);
    click('[data-nav="search"]'); await sleep(300);
    inp = document.getElementById('searchInput');
    if (inp) { inp.value = 'ميجا'; click('#searchBtn'); await sleep(500); }
    var cmpBtns4 = document.querySelectorAll('#searchResults [data-compare]');
    var added = 0;
    for (var i = 0; i < cmpBtns4.length && added < 1; i++) {
      if (!cmpBtns4[i].classList.contains('active') && cmpBtns4[i].textContent.indexOf('✓') === -1) { cmpBtns4[i].click(); added++; await sleep(150); }
    }
    click('[data-nav="more"]'); await sleep(300);
    click('[data-go="compare"]'); await sleep(450);
    extra.compare3 = compareMeasure();
    await scrollSweep(themeName + '/compare-3', acc);
    click('[data-nav="search"]'); await sleep(300);
    inp = document.getElementById('searchInput');
    if (inp) { inp.value = 'ميجا'; click('#searchBtn'); await sleep(500); }
    cmpBtns4 = document.querySelectorAll('#searchResults [data-compare]');
    added = 0;
    for (var j = 0; j < cmpBtns4.length && added < 1; j++) {
      if (!cmpBtns4[j].classList.contains('active') && cmpBtns4[j].textContent.indexOf('✓') === -1) { cmpBtns4[j].click(); added++; await sleep(150); }
    }
    click('[data-nav="more"]'); await sleep(300);
    click('[data-go="compare"]'); await sleep(450);
    extra.compare4 = compareMeasure();
    await scrollSweep(themeName + '/compare-4', acc);
    click('[data-nav="more"]'); await sleep(350);
    await scrollSweep(themeName + '/more', acc);
    click('[data-nav="advisor"]'); await sleep(450);
    acc.push(measure(themeName + '/assistant'));
    var maxFab = 0, maxFabV = 0, maxBubV = 0, maxBubR = 0, maxFabI = 0, maxBubI = 0, maxNavI = 0, maxHdrI = 0, maxBand = -999, offenders = [], hitFail = [], vpFail = [];
    acc.forEach(function (m) {
      maxFab = Math.max(maxFab, m.maxFabRaw || 0);
      maxFabV = Math.max(maxFabV, m.maxFabVisible || 0);
      maxBubV = Math.max(maxBubV, m.maxBubbleVisible || 0);
      maxBubR = Math.max(maxBubR, m.maxBubbleRaw || 0);
      maxFabI = Math.max(maxFabI, m.maxFabInteractive || 0);
      maxBubI = Math.max(maxBubI, m.maxBubbleInteractive || 0);
      maxNavI = Math.max(maxNavI, m.fabNavInter || 0);
      maxHdrI = Math.max(maxHdrI, m.fabHeaderInter || 0);
      if (m.bandGap != null) maxBand = Math.max(maxBand, m.bandGap);
      if (m.fabVisible && m.fabHit === false) hitFail.push(m.screen);
      if (m.fabVisible && m.fabInViewport === false) vpFail.push(m.screen);
      (m.offenders || []).forEach(function (o) { offenders.push(m.screen + ': ' + o.kind + ' ' + o.area + 'px2 ' + o.el + ' @' + o.left + ',' + o.top); });
    });
    return { theme: themeName, maxFabVisibleIntersection: maxFabV, maxFabRawIntersection: maxFab, maxBubbleVisibleIntersection: maxBubV, maxBubbleRawIntersection: maxBubR, maxFabInteractiveIntersection: maxFabI, maxBubbleInteractiveIntersection: maxBubI, maxFabNavIntersection: maxNavI, maxFabHeaderIntersection: maxHdrI, maxBandGap: maxBand, fabHitFailures: hitFail, fabViewportFailures: vpFail, offenders: offenders, extra: extra, screens: acc };
  }
  var result = { width: window.innerWidth, height: window.innerHeight, runs: [] };
  result.runs.push(await runTheme(document.documentElement.dataset.theme || 'light'));
  click('#themeBtn'); await sleep(400);
  result.runs.push(await runTheme(document.documentElement.dataset.theme || 'dark'));
  result.pass = result.runs.every(function (r) {
    return r.maxFabInteractiveIntersection === 0 && r.maxBubbleInteractiveIntersection === 0 &&
      r.maxFabNavIntersection === 0 && r.maxFabHeaderIntersection === 0 && r.maxBandGap <= 8 &&
      r.fabHitFailures.length === 0 && r.fabViewportFailures.length === 0 &&
      (!r.extra.header || (r.extra.header.logoLines <= 2 && r.extra.header.buttonsOneRow)) &&
      (!r.extra.chips || r.extra.chips.clippedChips === 0) &&
      (!r.extra.direct || ((r.extra.direct.valueLinesMax || 1) <= 1 && (r.extra.direct.priceLinesMax || 1) <= 1)) &&
      (!r.extra.compare2 || (r.extra.compare2.priceLinesMax <= 1 && r.extra.compare2.rowHeaderLinesMax <= 2 && !r.extra.compare2.horizontalScroll && r.extra.compare2.trustContained && r.extra.compare2.minFont >= 11 && r.extra.compare2.valueLinesMax <= 2 && r.extra.compare2.partLinesMax <= 1)) &&
      (!r.extra.compare3 || (r.extra.compare3.priceLinesMax <= 1 && r.extra.compare3.rowHeaderLinesMax <= 2 && !r.extra.compare3.horizontalScroll && r.extra.compare3.trustContained && r.extra.compare3.minFont >= 11 && r.extra.compare3.valueLinesMax <= 2 && r.extra.compare3.partLinesMax <= 1)) &&
      (!r.extra.compare4 || (r.extra.compare4.priceLinesMax <= 1 && r.extra.compare4.rowHeaderLinesMax <= 2 && !r.extra.compare4.horizontalScroll && r.extra.compare4.trustContained && r.extra.compare4.minFont >= 11 && r.extra.compare4.valueLinesMax <= 2 && r.extra.compare4.partLinesMax <= 1)) &&
      (r.extra.bubbleHiddenOnScroll !== false) &&
      (!r.extra.item2home || r.extra.item2home.fbbCheapLines == null || r.extra.item2home.fbbCheapLines <= 1) &&
      (!r.extra.item2sys || r.extra.item2sys.capChipLines == null || r.extra.item2sys.capChipLines <= 1);
  });
  window.__fabProbeResult = result;
  console.log('FAB-PROBE-JSON:' + JSON.stringify(result));
  return result;
})();
