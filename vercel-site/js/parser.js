/* WE Smart — BSS Excel parser & sale-event classifier.
   Works in browser (global XLSX from SheetJS CDN) and Node (module.exports). */
(function (root) {
  'use strict';

  var KNOWN_HEADERS = ['transaction id', 'service description', 'service number', 'date', 'payment amount', 'number service type', 'service type'];

  function normHeader(h) {
    return String(h == null ? '' : h).trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function detectHeaderRow(aoa) {
    var best = -1, bestScore = 0;
    for (var i = 0; i < Math.min(aoa.length, 15); i++) {
      var row = (aoa[i] || []).map(normHeader);
      var score = 0;
      KNOWN_HEADERS.forEach(function (kh) { if (row.indexOf(kh) !== -1) score++; });
      if (score > bestScore) { bestScore = score; best = i; }
    }
    return bestScore >= 3 ? best : -1;
  }

  function parseAmount(v) {
    if (v == null || v === '') return 0;
    if (typeof v === 'number') return Math.round(v * 100) / 100;
    var s = String(v).replace(/[^0-9.\-]/g, '');
    var n = parseFloat(s);
    return isNaN(n) ? 0 : Math.round(n * 100) / 100;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function parseDate(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date && !isNaN(v)) return v.getFullYear() + '-' + pad2(v.getMonth() + 1) + '-' + pad2(v.getDate());
    if (typeof v === 'number' && v > 20000 && v < 80000) { // Excel serial
      var d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
      return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
    }
    var s = String(v).trim();
    var m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);
    if (m) return m[3] + '-' + pad2(+m[2]) + '-' + pad2(+m[1]); // DD/MM/YYYY
    m = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
    if (m) return m[1] + '-' + pad2(+m[2]) + '-' + pad2(+m[3]);
    var d2 = new Date(s);
    if (!isNaN(d2)) return d2.getFullYear() + '-' + pad2(d2.getMonth() + 1) + '-' + pad2(d2.getDate());
    return null;
  }

  function parseTime(v) {
    if (v == null || v === '') return '';
    if (v instanceof Date && !isNaN(v)) return pad2(v.getHours()) + ':' + pad2(v.getMinutes()) + ':' + pad2(v.getSeconds());
    if (typeof v === 'number' && v >= 0 && v < 1) {
      var sec = Math.round(v * 86400);
      return pad2(Math.floor(sec / 3600)) + ':' + pad2(Math.floor(sec % 3600 / 60)) + ':' + pad2(sec % 60);
    }
    var s = String(v).trim();
    var m = s.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (m) return pad2(+m[1]) + ':' + m[2] + ':' + (m[3] || '00');
    return s;
  }

  function normNumber(v) {
    return String(v == null ? '' : v).trim().toUpperCase().replace(/\s+/g, '');
  }
  function digitsOf(v) { return String(v == null ? '' : v).replace(/\D/g, ''); }

  function rowsFromAOA(aoa) {
    var hi = detectHeaderRow(aoa);
    if (hi === -1) return { rows: [], headerRow: -1 };
    var headers = (aoa[hi] || []).map(normHeader);
    var idx = {};
    headers.forEach(function (h, i) { if (h && idx[h] === undefined) idx[h] = i; });
    function col(row, name) { var i = idx[name]; return i === undefined ? '' : row[i]; }
    var rows = [];
    for (var r = hi + 1; r < aoa.length; r++) {
      var row = aoa[r] || [];
      var txn = String(col(row, 'transaction id') == null ? '' : col(row, 'transaction id')).trim();
      var desc = String(col(row, 'service description') || '').trim();
      var amtRaw = col(row, 'payment amount');
      if (!txn && !desc && (amtRaw === '' || amtRaw == null)) continue;
      rows.push({
        txn: txn,
        num: normNumber(col(row, 'service number')),
        stype: String(col(row, 'service type') || '').trim(),
        desc: desc,
        item: String(col(row, 'item id') || '').trim(),
        amount: parseAmount(amtRaw),
        date: parseDate(col(row, 'date')),
        time: parseTime(col(row, 'time')),
        nst: String(col(row, 'number service type') || '').trim()
      });
    }
    return { rows: rows, headerRow: hi };
  }

  function nstCat(nst) {
    var s = String(nst || '').toLowerCase();
    if (s.indexOf('broadband') !== -1) return 'fbb';
    if (s.indexOf('fixed voice') !== -1 || s === 'fv') return 'fv';
    if (s.indexOf('mobile') !== -1) return 'mobile';
    return 'other';
  }

  function descNorm(d) { return String(d || '').trim().toLowerCase().replace(/\s+/g, ' '); }

  function classifyCluster(cluster, opts) {
    // returns array of event objects (may be empty -> unclassified)
    var events = [];
    var descs = cluster.rows.map(function (r) { return descNorm(r.desc); });
    function has(sub) { return descs.some(function (d) { return d.indexOf(sub) !== -1; }); }
    function rowsWith(sub) { return cluster.rows.filter(function (r) { return descNorm(r.desc).indexOf(sub) !== -1; }); }
    function sum(rows) { return Math.round(rows.reduce(function (a, r) { return a + r.amount; }, 0) * 100) / 100; }
    var signedTotal = sum(cluster.rows);
    var total = Math.abs(signedTotal); // validated model: every create-cluster counts as an event; amounts/revenue use absolute values
    var cat = nstCat(cluster.rows[0].nst);
    var components = cluster.rows.map(function (r) { return { desc: r.desc, amount: r.amount }; });
    var txnIds = cluster.rows.map(function (r) { return r.txn; }).filter(Boolean);
    var base = { date: cluster.date, time: cluster.time, service_number: cluster.num, txn_ids: txnIds, components: components, source: 'import', signed_amount: signedTotal, reversed: signedTotal < 0 };

    var fvDeviceRows = rowsWith('fixed voice devices');
    var terminalRows = rowsWith('terminal sales fee');
    var routerPurchase = terminalRows.filter(function (r) { return r.amount >= 1000; });
    var cpeAttach = terminalRows.filter(function (r) { return r.amount < 1000; });
    var cat4 = cluster.rows.filter(function (r) { return /cat4|k10/i.test(r.desc); });

    /* Amount attribution: rows that get their own device event are excluded from
       the main event amount, so Σ|event.amount| == Σ|sales rows| (no double count). */
    var routerAttr = routerPurchase.filter(function (r) { return cat4.indexOf(r) === -1; });
    var mobileDevAttr = (has('terminal sales fee') && cat === 'mobile' && !cat4.length) ? terminalRows.slice() : [];
    var attributed = cat4.concat(cat !== 'mobile' ? routerAttr : []).concat(mobileDevAttr);
    var mainTotal = Math.abs(Math.round((signedTotal - sum(attributed)) * 100) / 100);

    if (has('fixedcreatesubscriber') && cat === 'fv') {
      var ev = Object.assign({}, base, { category: 'fv', subtype: 'خط أرضي جديد', amount: mainTotal });
      if (fvDeviceRows.length) ev.device_attach = true;
      events.push(ev);
    }
    if (has('fixedcreatesubscriber') && cat === 'fbb') {
      var ev2 = Object.assign({}, base, { category: 'fbb', subtype: 'إنترنت منزلي جديد', amount: mainTotal });
      if (cpeAttach.length) ev2.device_attach = true;
      events.push(ev2);
    }
    if (has('line price')) {
      var lp = rowsWith('line price').map(function (r) { return Math.abs(r.amount); });
      var bases = lp.filter(function (a) { return Math.abs(a - 4.67) <= 0.005; }).length;
      var units = Math.max(1, bases); // two SIMs can share one timestamp: one 4.67 base row per line
      var planVals = lp.filter(function (a) { return Math.abs(a - 4.67) > 0.005; }).sort(function (a, b) { return b - a; });
      var perUnit = Math.round((mainTotal / units) * 100) / 100;
      for (var u = 0; u < units; u++) {
        var plan = planVals.length ? planVals[Math.min(u, planVals.length - 1)] : 0;
        events.push(Object.assign({}, base, {
          category: 'mobile', subtype: 'خط موبايل جديد',
          amount: u === units - 1 ? Math.round((mainTotal - perUnit * (units - 1)) * 100) / 100 : perUnit,
          plan_component: plan, gold_candidate: plan >= opts.goldThreshold, gold_confirmed: false
        }));
      }
    }
    if (cat4.length) {
      events.push(Object.assign({}, base, {
        category: 'device', subtype: 'راوتر WE Air', amount: Math.abs(sum(cat4)),
        imei: (cat4.find(function (r) { return r.item; }) || {}).item || ''
      }));
    }
    if (routerAttr.length && cat !== 'mobile') {
      events.push(Object.assign({}, base, { category: 'device', subtype: 'شراء راوتر', amount: Math.abs(sum(routerAttr)) }));
    }
    if (mobileDevAttr.length) {
      events.push(Object.assign({}, base, { category: 'device', subtype: 'جهاز موبايل/هوائي', amount: Math.abs(sum(mobileDevAttr)) }));
    }
    if (has('fixedtransferowner')) events.push(Object.assign({}, base, { category: 'service', subtype: 'نقل ملكية', amount: mainTotal }));
    if (has('fixedrelocation')) events.push(Object.assign({}, base, { category: 'service', subtype: 'نقل خط', amount: mainTotal }));
    if (has('checkavailability')) events.push(Object.assign({}, base, { category: 'service', subtype: 'استعلام إمكانية فنية', amount: mainTotal, revenue_only: true }));
    if (has('rental cpe buyout')) events.push(Object.assign({}, base, { category: 'device', subtype: 'شراء راوتر مستأجر (Buyout)', amount: mainTotal }));
    if (!events.length && terminalRows.length && !has('fixedcreatesubscriber')) {
      // standalone CPE terminal fee (separate timestamp from the FBB create)
      events.push(Object.assign({}, base, {
        category: 'device', subtype: routerPurchase.length ? 'شراء راوتر' : 'CPE — إيجار راوتر',
        amount: Math.abs(sum(terminalRows)), attach_only: !routerPurchase.length
      }));
    }
    if (!events.length && fvDeviceRows.length) {
      events.push(Object.assign({}, base, { category: 'device', subtype: 'جهاز تليفون أرضي', amount: Math.abs(sum(fvDeviceRows)), attach_only: true }));
    }

    if (!events.length) {
      // persistent mapping rules: desc -> {category, subtype} ; category 'revenue' = revenue only, 'ignore' = skip
      var mapped = null;
      cluster.rows.forEach(function (r) {
        var m = opts.descMappings[descNorm(r.desc)];
        if (m && !mapped) mapped = m;
      });
      if (mapped && mapped.category !== 'ignore') {
        events.push(Object.assign({}, base, {
          category: mapped.category, subtype: mapped.subtype || cluster.rows[0].desc,
          amount: mainTotal, revenue_only: mapped.category === 'revenue'
        }));
      } else if (mapped && mapped.category === 'ignore') {
        events.push(Object.assign({}, base, { category: 'ignore', subtype: cluster.rows[0].desc, amount: mainTotal }));
      }
    }
    return events;
  }

  function classifyRows(rows, opts) {
    opts = opts || {};
    opts.goldThreshold = opts.goldThreshold == null ? 80 : opts.goldThreshold;
    opts.knownTxnIds = opts.knownTxnIds || {};
    opts.descMappings = opts.descMappings || {};

    var payments = [], salesRows = [], duplicatesSkipped = 0, rowsTotal = rows.length;
    rows.forEach(function (r) {
      if (r.txn && opts.knownTxnIds[r.txn]) { duplicatesSkipped++; return; }
      if (/prepayment/i.test(r.stype)) {
        payments.push({ txn: r.txn, date: r.date, nst: r.nst, nst_cat: nstCat(r.nst), amount: r.amount, service_number: r.num });
      } else {
        salesRows.push(r);
      }
    });

    // cluster sales by number+date+time
    var clusters = {}, order = [];
    salesRows.forEach(function (r) {
      var key = r.num + '|' + (r.date || '') + '|' + (r.time || '');
      if (!clusters[key]) { clusters[key] = { num: r.num, date: r.date, time: r.time, rows: [] }; order.push(key); }
      clusters[key].rows.push(r);
    });

    var events = [], unclassified = [];
    order.forEach(function (key) {
      var cl = clusters[key];
      var evs = classifyCluster(cl, opts);
      if (!evs.length) {
        unclassified.push({
          key: key, date: cl.date, time: cl.time, service_number: cl.num,
          descs: cl.rows.map(function (r) { return r.desc; }),
          amount: Math.round(cl.rows.reduce(function (a, r) { return a + r.amount; }, 0) * 100) / 100,
          txn_ids: cl.rows.map(function (r) { return r.txn; }).filter(Boolean),
          components: cl.rows.map(function (r) { return { desc: r.desc, amount: r.amount }; })
        });
      } else {
        evs.forEach(function (e) { if (e.category !== 'ignore') events.push(e); });
      }
    });

    var salesRevenue = Math.round(salesRows.reduce(function (a, r) { return a + Math.abs(r.amount); }, 0) * 100) / 100;
    var prepayRevenue = Math.round(payments.reduce(function (a, r) { return a + Math.abs(r.amount); }, 0) * 100) / 100;

    var counts = { fv: 0, fbb: 0, mobile: 0, goldCandidates: 0, device: 0, deviceAttach: 0, service: 0, transfer: 0, relocation: 0, checkAvail: 0, cat4: 0, reversed: 0 };
    events.forEach(function (e) {
      if (e.reversed) counts.reversed++;
      if (e.category === 'fv') counts.fv++;
      else if (e.category === 'fbb') counts.fbb++;
      else if (e.category === 'mobile') { counts.mobile++; if (e.gold_candidate) counts.goldCandidates++; }
      else if (e.category === 'device') { if (e.attach_only) counts.deviceAttach++; else counts.device++; if (/WE Air/.test(e.subtype)) counts.cat4++; }
      else if (e.category === 'service') {
        counts.service++;
        if (e.subtype === 'نقل ملكية') counts.transfer++;
        if (e.subtype === 'نقل خط') counts.relocation++;
        if (e.subtype === 'استعلام إمكانية فنية') counts.checkAvail++;
      }
    });

    // cross-sell pairs: same digits + date in fv & fbb
    var fvKeys = {}, pairs = 0;
    events.forEach(function (e) { if (e.category === 'fv') fvKeys[digitsOf(e.service_number) + '|' + e.date] = true; });
    var seenPair = {};
    events.forEach(function (e) {
      if (e.category !== 'fbb') return;
      var k = digitsOf(e.service_number) + '|' + e.date;
      if (fvKeys[k] && !seenPair[k]) { pairs++; seenPair[k] = true; }
    });

    // observed price patterns
    var observed = { mobilePlans: {}, fbbOfferFees: {}, fvClusterTotals: {}, deviceAmounts: {} };
    events.forEach(function (e) {
      if (e.category === 'mobile' && e.plan_component != null) observed.mobilePlans[e.plan_component] = (observed.mobilePlans[e.plan_component] || 0) + 1;
      if (e.category === 'fv') observed.fvClusterTotals[e.amount] = (observed.fvClusterTotals[e.amount] || 0) + 1;
      if (e.category === 'device') observed.deviceAmounts[e.amount] = (observed.deviceAmounts[e.amount] || 0) + 1;
      e.components.forEach(function (c) {
        if (/offer sale fee/i.test(c.desc)) { var av = Math.abs(c.amount); observed.fbbOfferFees[av] = (observed.fbbOfferFees[av] || 0) + 1; }
      });
    });

    return {
      events: events, payments: payments, unclassified: unclassified,
      stats: {
        rowsTotal: rowsTotal, duplicatesSkipped: duplicatesSkipped,
        salesRevenue: salesRevenue, prepayRevenue: prepayRevenue,
        totalRevenue: Math.round((salesRevenue + prepayRevenue) * 100) / 100,
        counts: counts, crossSellPairs: pairs
      },
      observed: observed
    };
  }

  function parseWorkbookAOA(aoa, opts) {
    var parsed = rowsFromAOA(aoa);
    if (parsed.headerRow === -1) throw new Error('لم يتم العثور على صف العناوين في الشيت');
    return classifyRows(parsed.rows, opts);
  }

  var api = {
    detectHeaderRow: detectHeaderRow, rowsFromAOA: rowsFromAOA, classifyRows: classifyRows,
    parseWorkbookAOA: parseWorkbookAOA, parseAmount: parseAmount, parseDate: parseDate,
    parseTime: parseTime, nstCat: nstCat, descNorm: descNorm, digitsOf: digitsOf
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WEParser = api;
})(typeof window !== 'undefined' ? window : globalThis);
