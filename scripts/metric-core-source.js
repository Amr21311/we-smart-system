/* WE Sales Hub — AI CORE 4.0 Phase ج: the ONE metric contract.
   SINGLE SOURCE OF TRUTH for every price/quota/speed/voice number used
   in ranking, comparison, budget and superlative answers.
   scripts/build.js copies this file byte-identically to:
     - vercel-site/js/metric-core.js   (browser: window.WEMetric)
     - vercel-site/api/_metric-core.js (server: require)
   tests/metric-core-test.js enforces copy parity + contract behavior.

   Contract (METRIC-CONTRACT-DESIGN-20261210.md):
   - Every price comparison uses monthlyEquivalentIncl (incl. VAT);
     every quota comparison uses quotaMonthlyGB; the 12-month total
     is always stated separately, never subtracted across periods.
   - Raw incl prices (price_incl/price_egp) are display values only,
     never ranking keys across periods.
   - A metric that is not recorded returns null — never 0 — and
     ranking over a pool with zero coverage of the metric abstains
     explicitly instead of crowning a winner.
   - WE Gold selling prices come from Amr's table only: an incl.
     price is NEVER derived for Gold (or any Mobile-division
     package) by multiplying the excl. price by 1.14. Staff prices
     come from the recorded staff50_price_incl field only, never
     computed as half of any price.
   - Period normalization at read time: 'yearly' is treated as
     'annual' for monthly-equivalent purposes (documented mapping;
     the stored data keeps 'yearly'). Missing period = monthly.
     'once' (devices/one-time fees) has no monthly equivalent.
   - All money results are round2; ranking uses the rounded value
     that is displayed, never a hidden unrounded one.
   - Pools are typed by kind (package/addon/device/recharge): a
     sellable-package pool excludes add-ons, devices, recharge,
     grandfather and expired packages by construction unless the
     caller explicitly targets that kind.

   Inputs: an effective package object (after the store override
   layer) plus its system object. Pure and deterministic: no DOM,
   no network, no store access. vatRate is passed in by the caller
   (KB meta.vat_rate via the store); default 0.14. */
(function (root) {
  'use strict';

  var VERSION = '4.0-c';

  function round2(n) { return Math.round(n * 100) / 100; }
  function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }

  /* ---------- period normalization ---------- */
  /* Documented mapping: 'yearly' (9 Business-SMS packages in the KB)
     is read as 'annual' so monthly equivalents divide by 12. The
     stored period value is never rewritten here. */
  function periodOf(pkg) {
    var p = pkg && pkg.period;
    if (p === 'yearly' || p === 'annual') return 'annual';
    if (p === 'quarterly') return 'quarterly';
    if (p === 'once') return 'once';
    return 'monthly';
  }
  function periodMonths(pkg) {
    var p = periodOf(pkg);
    if (p === 'annual') return 12;
    if (p === 'quarterly') return 3;
    if (p === 'once') return null; /* no monthly equivalent exists */
    return 1;
  }
  function periodRank(pkg) { /* tie-break: lighter payment commitment first */
    var p = periodOf(pkg);
    return p === 'annual' ? 2 : p === 'quarterly' ? 1 : 0;
  }
  function periodLabel(pkg) {
    var p = periodOf(pkg);
    if (p === 'annual') return '/سنة';
    if (p === 'quarterly') return '/3 شهور';
    if (p === 'once' || (pkg && pkg.category === 'device')) return ' مرة واحدة';
    return '/شهر';
  }

  /* ---------- incl.-VAT price resolution ---------- */
  /* Returns {value, derived} or null. Step 1: recorded incl. price.
     Step 2: derive from excl. ONLY outside Mobile division (Mobile
     prepaid ratios are printed per system, never derived) and never
     for WE Gold (Amr's table prices are the selling prices; a Gold
     package without a recorded incl. price yields null + disclosure,
     never excl×1.14). derived:true must travel with the number so
     surfaces can label it «محسوب من السعر قبل الضريبة». */
  function inclPrice(pkg, sys, vatRate) {
    if (!pkg) return null;
    var incl = num(pkg.price_incl);
    if (incl == null) incl = num(pkg.price_egp);
    if (incl != null) return { value: incl, derived: false };
    var excl = num(pkg.price_excl);
    if (excl == null) excl = num(pkg.price_excl_monthly);
    if (excl == null) return null;
    var div = sys && sys.division;
    if (div === 'Mobile' || (sys && sys.id === 'we-gold')) return null;
    var rate = typeof vatRate === 'number' && vatRate > 0 ? vatRate : 0.14;
    return { value: round2(excl * (1 + rate)), derived: true };
  }
  function exclPrice(pkg, sys, vatRate) {
    if (!pkg) return null;
    var excl = num(pkg.price_excl);
    if (excl == null) excl = num(pkg.price_excl_monthly);
    if (excl != null) return excl;
    var inc = inclPrice(pkg, sys, vatRate);
    if (inc == null || (sys && sys.division === 'Mobile')) return null;
    var rate = typeof vatRate === 'number' && vatRate > 0 ? vatRate : 0.14;
    return round2(inc.value / (1 + rate)); /* display-only reverse derivation */
  }
  function setupIncl(pkg) { var s = pkg && num(pkg.setup_incl); return s == null ? 0 : s; }
  function depositIncl(pkg) {
    if (!pkg) return 0;
    var d = num(pkg.deposit_egp);
    if (d == null) d = num(pkg.deposit);
    return d == null ? 0 : d;
  }
  function linePriceIncl(pkg) { return pkg ? num(pkg.line_price_incl) : null; }

  /* ---------- the contract metrics ---------- */
  function monthlyEquivalentIncl(pkg, sys, vatRate) {
    var inc = inclPrice(pkg, sys, vatRate);
    var m = periodMonths(pkg);
    if (inc == null || m == null) return null;
    return round2(inc.value / m);
  }
  function annualTotalIncl(pkg, sys, vatRate) {
    var inc = inclPrice(pkg, sys, vatRate);
    var m = periodMonths(pkg);
    if (inc == null || m == null) return null;
    return round2(inc.value * (12 / m)); /* 12 months of subscription, no setup/deposit */
  }
  function annualCostIncl(pkg, sys, vatRate) {
    var t = annualTotalIncl(pkg, sys, vatRate);
    return t == null ? null : round2(t + setupIncl(pkg)); /* first-year cost incl. setup */
  }
  /* Staff price: the recorded table field ONLY. Never computed as a
     fraction of the base price (Gold 600 staff = 452.41 from Amr's
     table, never 752.40×0.5). */
  function staffMonthlyIncl(pkg) {
    if (!pkg) return null;
    var s = num(pkg.staff50_price_incl);
    var m = periodMonths(pkg);
    if (s == null || m == null) return null;
    return round2(s / m);
  }
  function staffIncl(pkg) { return pkg ? num(pkg.staff50_price_incl) : null; }
  function firstInvoiceIncl(pkg, sys, vatRate) {
    var inc = inclPrice(pkg, sys, vatRate);
    return inc == null ? null : round2(inc.value + setupIncl(pkg)); /* deposit is NOT in the first invoice */
  }
  function staffFirstInvoiceIncl(pkg) {
    var s = staffIncl(pkg);
    return s == null ? null : round2(s + setupIncl(pkg));
  }
  function dueAtContractingIncl(pkg, sys, vatRate) {
    var inc = inclPrice(pkg, sys, vatRate);
    var line = linePriceIncl(pkg);
    if (inc == null && line == null) return null;
    return round2((line != null ? line : inc.value) + setupIncl(pkg) + depositIncl(pkg));
  }

  /* Quota field precedence — identical to the historical store
     quotaGB() order (changing it would change displayed numbers).
     serviceLine 'mobile' reads the mobile line of dual-quota
     packages (Gold Home: 5.5GB mobile vs 150GB home). */
  function quotaTotalGB(pkg, serviceLine) {
    if (!pkg) return null;
    if (serviceLine === 'mobile') {
      if (num(pkg.mobile_internet_gb) != null) return pkg.mobile_internet_gb;
      if (num(pkg.mobile_internet_mb) != null) return pkg.mobile_internet_mb / 1024;
    }
    if (num(pkg.quota_total_gb) != null) return pkg.quota_total_gb;
    if (num(pkg.quota_gb) != null) return pkg.quota_gb;
    if (num(pkg.home_internet_super_gb) != null) return pkg.home_internet_super_gb;
    if (num(pkg.home_internet_gb) != null) return pkg.home_internet_gb;
    if (num(pkg.quota_mb) != null) return pkg.quota_mb / 1024;
    if (num(pkg.mobile_internet_gb) != null) return pkg.mobile_internet_gb;
    if (num(pkg.mobile_internet_mb) != null) return pkg.mobile_internet_mb / 1024;
    if (num(pkg.adsl_gb) != null) return pkg.adsl_gb;
    return null;
  }
  function quotaMonthlyGB(pkg, serviceLine) {
    var q = quotaTotalGB(pkg, serviceLine);
    var m = periodMonths(pkg);
    if (q == null || m == null) return null;
    return q / m; /* full precision for ranking; surfaces round for display */
  }
  function isMBNative(pkg) { return !!pkg && (num(pkg.quota_mb) != null || num(pkg.mobile_internet_mb) != null); }
  function quotaMonthlyMB(pkg, serviceLine) {
    if (!pkg) return null;
    var mb = null;
    if (serviceLine === 'mobile' && num(pkg.mobile_internet_mb) != null) mb = pkg.mobile_internet_mb;
    else if (num(pkg.quota_mb) != null) mb = pkg.quota_mb;
    else if (num(pkg.mobile_internet_mb) != null) mb = pkg.mobile_internet_mb;
    var m = periodMonths(pkg);
    if (mb == null || m == null) return null;
    return mb / m;
  }
  function speedMbps(pkg) { return pkg ? num(pkg.speed_mbps) : null; }
  /* One voice precedence (merges the two historical lists):
     voice_minutes first, then the local-minutes family. */
  var VOICE_FIELDS = ['voice_minutes', 'minutes_local_gov', 'minutes_local', 'local_minutes_and_sms', 'units', 'base_minutes_total', 'company_minutes', 'minutes_free'];
  function voiceUnitsTotal(pkg) {
    if (!pkg) return null;
    for (var i = 0; i < VOICE_FIELDS.length; i++) {
      var v = num(pkg[VOICE_FIELDS[i]]);
      if (v != null) return v;
    }
    return null;
  }
  function voiceUnitsMonthly(pkg) {
    var v = voiceUnitsTotal(pkg);
    var m = periodMonths(pkg);
    if (v == null || m == null) return null;
    return v / m;
  }
  /* One basis only: monthlyEquivalent / quotaMonthly (mathematically
     annualTotal / quotaTotal). The caller never supplies a price, so
     basis mixing (the historical 12× error) is impossible. basis:
     'base' (default) or 'staff' (explicit staff-basis asks only). */
  function pricePerGB(pkg, sys, vatRate, serviceLine, basis) {
    var q = quotaMonthlyGB(pkg, serviceLine);
    if (q == null || q <= 0) return null;
    var pr = basis === 'staff' ? staffMonthlyIncl(pkg) : monthlyEquivalentIncl(pkg, sys, vatRate);
    if (pr == null) return null;
    return round2(pr / q);
  }
  function pricePer1000MB(pkg, sys, vatRate, serviceLine, basis) {
    var mb = quotaMonthlyMB(pkg, serviceLine);
    if (mb == null || mb <= 0) return null;
    var pr = basis === 'staff' ? staffMonthlyIncl(pkg) : monthlyEquivalentIncl(pkg, sys, vatRate);
    if (pr == null) return null;
    return round2(pr * 1000 / mb);
  }

  /* Full breakdown in the historical store.priceBreakdown shape,
     plus contract fields. The store wraps this and adds category
     metadata; every number here comes from the contract above. */
  function breakdown(pkg, sys, vatRate) {
    var rate = typeof vatRate === 'number' && vatRate > 0 ? vatRate : 0.14;
    var inc = inclPrice(pkg, sys, rate);
    var incl = inc ? inc.value : null;
    var excl = exclPrice(pkg, sys, rate);
    var setup = setupIncl(pkg), deposit = depositIncl(pkg), line = linePriceIncl(pkg);
    var staff = staffIncl(pkg);
    var yearSub = annualTotalIncl(pkg, sys, rate);
    /* a one-time purchase has no 12-month SUBSCRIPTION, but its
       12-month TOTAL cost is its price (+ setup) — the historical
       breakdown shape the gold gate reads */
    var yearTotal = yearSub != null ? round2(setup + yearSub) : (periodOf(pkg) === 'once' && incl != null ? round2(setup + incl) : null);
    return {
      incl: incl, excl: excl, derived_incl: inc ? inc.derived : false, vat_rate: rate,
      vat_amount: (incl != null && excl != null) ? round2(incl - excl) : null,
      setup: setup, deposit: deposit, line_price: line,
      first_invoice: firstInvoiceIncl(pkg, sys, rate),
      due_at_contracting: dueAtContractingIncl(pkg, sys, rate),
      staff_incl: staff,
      staff_due_at_contracting: staff == null ? null : round2(staff + setup + deposit),
      staff_monthly_equivalent: staffMonthlyIncl(pkg),
      staff_first_invoice: staffFirstInvoiceIncl(pkg),
      monthly_equivalent: monthlyEquivalentIncl(pkg, sys, rate),
      twelve_month_subscription: yearSub,
      twelve_month_total: yearTotal,
      twelve_month_with_deposit: yearTotal == null ? null : round2(yearTotal + deposit),
      period: (pkg && pkg.period) || 'monthly',
      period_normalized: periodOf(pkg),
      quota_monthly_gb: quotaMonthlyGB(pkg),
      quota_total_gb: quotaTotalGB(pkg)
    };
  }

  /* ---------- typed pools ---------- */
  /* kind derivation order (design §6): device → addon → recharge →
     package. kbCat is the store's kbCategory() result when known. */
  function kindOf(pkg, sys, kbCat) {
    if (!pkg) return 'package';
    var cat = pkg.category || '';
    var sid = (sys && sys.id) || '';
    if (cat === 'device' || kbCat === 'devices') return 'device';
    if (cat === 'addon' || kbCat === 'addons' || kbCat === 'features' || /^feat-/.test(pkg.id || '') || /add-?on/i.test(pkg.name || '') ||
        sid === 'internet-addons' || sid === 'nitro-extra' || sid === 'we-extra-addons' || sid === 'we-extra-minutes' || sid === 'fv-features') return 'addon';
    if (cat === 'recharge' || kbCat === 'offers') return 'recharge';
    return 'package';
  }
  function slOf(x, ctx) {
    if (ctx && ctx.serviceLine) return ctx.serviceLine;
    /* Gold is a dual-line bundle: its main quota line is per-variant
       (Home → home quota, Standalone → mobile quota), which the
       default precedence already yields; forcing 'mobile' would
       misrank Home variants on their small mobile allowance. */
    return x.sys && x.sys.division === 'Mobile' && x.sys.id !== 'we-gold' ? 'mobile' : undefined;
  }
  function metricValue(x, metric, ctx) {
    ctx = ctx || {};
    var sl = slOf(x, ctx);
    if (metric === 'cheapest' || metric === 'priciest') {
      var v = ctx.basis === 'staff' ? staffMonthlyIncl(x.p) : monthlyEquivalentIncl(x.p, x.sys, ctx.vatRate);
      if (v == null || v < 0) return null;
      if (v === 0 && !(ctx.allowZero && metric === 'cheapest')) return null; /* a 0 price is an included service, not a data package */
      return v;
    }
    if (metric === 'biggest') return quotaMonthlyGB(x.p, sl);
    if (metric === 'fastest') return speedMbps(x.p);
    if (metric === 'bestValue') return pricePerGB(x.p, x.sys, ctx.vatRate, sl, ctx.basis);
    if (metric === 'mostVoice') return voiceUnitsMonthly(x.p);
    return null;
  }
  /* Typed pool: filters items [{p, sys, kbCat?, sellable?}] by kind
     and metric availability. Sellability/grandfather/billing stay
     with the caller's store-backed filters (poolFilter/billingOk);
     this layer owns kind + metric + quota-floor typing so add-ons
     and devices can never leak into a package ranking. */
  function pool(all, spec, ctx) {
    spec = spec || {}; ctx = ctx || {};
    var kind = spec.kind || 'package';
    return (all || []).filter(function (x) {
      if (spec.sellableOnly && x.sellable === false) return false;
      if (kind !== 'any' && kindOf(x.p, x.sys, x.kbCat) !== kind) return false;
      if (periodOf(x.p) === 'once' && kind !== 'device') return false;
      if (spec.monthlyOnly && periodOf(x.p) !== 'monthly') return false;
      if (spec.quotaFloorGB != null) {
        var q = quotaMonthlyGB(x.p, spec.serviceLine || ctx.serviceLine);
        if (q == null || q < spec.quotaFloorGB) return false;
      }
      if (spec.metric && metricValue(x, spec.metric, ctx) == null) return false;
      return true;
    });
  }

  /* ---------- ranking contract ---------- */
  function cmpId(a, b) { return a.p.id < b.p.id ? -1 : a.p.id > b.p.id ? 1 : 0; }
  function rankComparator(metric, ctx) {
    return function (a, b) {
      var va = metricValue(a, metric, ctx), vb = metricValue(b, metric, ctx);
      var d = 0;
      if (metric === 'cheapest' || metric === 'bestValue') d = va - vb;
      else d = vb - va;
      if (d !== 0) return d;
      /* deterministic tie-breaks (design §7) */
      if (metric === 'cheapest' || metric === 'priciest') {
        d = periodRank(a.p) - periodRank(b.p); if (d) return d;
        var qa = quotaMonthlyGB(a.p, slOf(a, ctx)), qb = quotaMonthlyGB(b.p, slOf(b, ctx));
        d = (qb || 0) - (qa || 0); if (d) return d;
      } else if (metric === 'biggest') {
        var ma = monthlyEquivalentIncl(a.p, a.sys, ctx.vatRate), mb = monthlyEquivalentIncl(b.p, b.sys, ctx.vatRate);
        d = (ma == null ? Infinity : ma) - (mb == null ? Infinity : mb); if (d) return d;
        d = periodRank(a.p) - periodRank(b.p); if (d) return d;
      } else if (metric === 'fastest') {
        var q2a = quotaMonthlyGB(a.p, slOf(a, ctx)), q2b = quotaMonthlyGB(b.p, slOf(b, ctx));
        d = (q2b || 0) - (q2a || 0); if (d) return d;
        var m2a = monthlyEquivalentIncl(a.p, a.sys, ctx.vatRate), m2b = monthlyEquivalentIncl(b.p, b.sys, ctx.vatRate);
        d = (m2a == null ? Infinity : m2a) - (m2b == null ? Infinity : m2b); if (d) return d;
      } else if (metric === 'bestValue') {
        var q3a = quotaMonthlyGB(a.p, slOf(a, ctx)), q3b = quotaMonthlyGB(b.p, slOf(b, ctx));
        d = (q3b || 0) - (q3a || 0); if (d) return d;
        var m3a = monthlyEquivalentIncl(a.p, a.sys, ctx.vatRate), m3b = monthlyEquivalentIncl(b.p, b.sys, ctx.vatRate);
        d = (m3a == null ? Infinity : m3a) - (m3b == null ? Infinity : m3b); if (d) return d;
      } else if (metric === 'mostVoice') {
        var m4a = monthlyEquivalentIncl(a.p, a.sys, ctx.vatRate), m4b = monthlyEquivalentIncl(b.p, b.sys, ctx.vatRate);
        d = (m4a == null ? Infinity : m4a) - (m4b == null ? Infinity : m4b); if (d) return d;
      }
      return cmpId(a, b);
    };
  }
  /* rank(poolItems, metric, ctx) → {winner, runnerUp, ties, ranked,
     poolSize, coverage:{pool, withMetric}, abstain}. Abstention:
     when no pool member carries the metric, winner is null and
     abstain=true — the caller must disclose, never headline. */
  function rank(items, metric, ctx) {
    ctx = ctx || {};
    var all = items || [];
    var withM = all.filter(function (x) { return metricValue(x, metric, ctx) != null; });
    var coverage = { pool: all.length, withMetric: withM.length };
    if (!withM.length) return { winner: null, runnerUp: null, ties: [], ranked: [], poolSize: all.length, coverage: coverage, abstain: true };
    var ranked = withM.slice().sort(rankComparator(metric, ctx));
    var wv = metricValue(ranked[0], metric, ctx);
    var ties = ranked.filter(function (x) { var v = metricValue(x, metric, ctx); return v != null && Math.abs(v - wv) <= 0.005; });
    var runnerUp = ranked.filter(function (x) { return metricValue(x, metric, ctx) !== wv; })[0] || null;
    return { winner: ranked[0], runnerUp: runnerUp, ties: ties, ranked: ranked, poolSize: all.length, coverage: coverage, abstain: false };
  }

  /* ---------- comparison contract ---------- */
  function comparePair(a, b, ctx) {
    ctx = ctx || {};
    function side(x) {
      var sl = slOf(x, ctx);
      return {
        item: x,
        incl: (function () { var i = inclPrice(x.p, x.sys, ctx.vatRate); return i ? i.value : null; })(),
        derived: (function () { var i = inclPrice(x.p, x.sys, ctx.vatRate); return i ? i.derived : false; })(),
        monthlyEq: monthlyEquivalentIncl(x.p, x.sys, ctx.vatRate),
        annualTotal: annualTotalIncl(x.p, x.sys, ctx.vatRate),
        staffMonthlyEq: staffMonthlyIncl(x.p),
        quotaTotal: quotaTotalGB(x.p, sl),
        quotaMonthly: quotaMonthlyGB(x.p, sl),
        speed: speedMbps(x.p),
        pricePerGB: pricePerGB(x.p, x.sys, ctx.vatRate, sl, ctx.basis),
        firstInvoice: firstInvoiceIncl(x.p, x.sys, ctx.vatRate),
        period: periodOf(x.p)
      };
    }
    var A = side(a), B = side(b);
    function win(va, vb, lowerWins) {
      if (va == null || vb == null) return null;
      if (va === vb) return 'tie';
      return (lowerWins ? va < vb : va > vb) ? 'a' : 'b';
    }
    return {
      a: A, b: B,
      mixedPeriod: A.period !== B.period,
      priceWinner: win(A.monthlyEq, B.monthlyEq, true),
      priceDiffMonthly: (A.monthlyEq != null && B.monthlyEq != null) ? round2(Math.abs(A.monthlyEq - B.monthlyEq)) : null,
      annualWinner: win(A.annualTotal, B.annualTotal, true),
      quotaWinner: win(A.quotaMonthly, B.quotaMonthly, false),
      valueWinner: win(A.pricePerGB, B.pricePerGB, true),
      speedWinner: (A.speed != null && B.speed != null) ? win(A.speed, B.speed, false) : null,
      speedKnown: { a: A.speed != null, b: B.speed != null }
    };
  }
  function compareSet(list, ctx) {
    ctx = ctx || {};
    var sellableList = (list || []).filter(function (x) { return x.sellable !== false; });
    return {
      byPrice: rank(sellableList, 'cheapest', ctx),
      byQuota: rank(sellableList, 'biggest', ctx),
      byValue: rank(sellableList, 'bestValue', ctx)
    };
  }

  /* ---------- budget contract ---------- */
  /* Amr decision 2026-12-10 (Option B): «الميزانية شهرية فقط —
     السنوية تظهر مقارنة خارج الميزانية». A MONTHLY budget contains
     MONTHLY-period packages only (containment: monthlyEquivalentIncl
     <= budgetMax, >= budgetMin when given). Non-monthly packages
     (quarterly/semiannual/annual/yearly) NEVER count as within a
     monthly budget; they are returned in the annualComparison lane
     (monthlyEq + annualTotal for upfront disclosure) for labeled
     comparison-only display — no trophy, no match-%. An explicitly
     ANNUAL budget (ctx.budgetPeriod==='annual') contains by
     annualTotalIncl <= budgetMax over all periods.
     States: ok (a covering package fits), shortfall (fits exist
     but none covers the need), none (nothing fits). */
  function budgetPartition(items, budget, needGB, ctx) {
    ctx = ctx || {};
    var max = budget && budget.max != null ? budget.max : null;
    var min = budget && budget.min != null ? budget.min : null;
    var annualBudget = ctx.budgetPeriod === 'annual' || !!ctx.annualBudget;
    var typed = pool(items, { kind: ctx.kind || 'package' }, ctx);
    var priced = typed.map(function (x) {
      return { item: x, monthlyEq: monthlyEquivalentIncl(x.p, x.sys, ctx.vatRate), annualTotal: annualTotalIncl(x.p, x.sys, ctx.vatRate), quotaMonthly: quotaMonthlyGB(x.p, ctx.serviceLine), period: periodOf(x.p) };
    }).filter(function (r) { return r.monthlyEq != null && r.monthlyEq > 0; });
    function byPriceAsc(list) { return list.slice().sort(function (a, b) { return a.monthlyEq - b.monthlyEq || periodRank(a.item.p) - periodRank(b.item.p) || cmpId(a.item, b.item); }); }
    function byQuotaDesc(list) { return list.slice().sort(function (a, b) { return (b.quotaMonthly || 0) - (a.quotaMonthly || 0) || a.monthlyEq - b.monthlyEq || cmpId(a.item, b.item); }); }
    function byAnnualAsc(list) { return list.slice().sort(function (a, b) { return (a.annualTotal == null ? Infinity : a.annualTotal) - (b.annualTotal == null ? Infinity : b.annualTotal) || cmpId(a.item, b.item); }); }
    if (annualBudget) {
      var aWithin = max == null ? priced.slice() : priced.filter(function (r) { return r.annualTotal != null && r.annualTotal <= max && (min == null || r.annualTotal >= min); });
      var aCovering = needGB == null ? [] : priced.filter(function (r) { return r.quotaMonthly != null && r.quotaMonthly >= needGB; });
      var aCoveringWithin = needGB == null ? aWithin.slice() : aWithin.filter(function (r) { return r.quotaMonthly != null && r.quotaMonthly >= needGB; });
      var aState = max == null ? 'ok' : (!aWithin.length ? 'none' : (needGB == null || aCoveringWithin.length ? 'ok' : 'shortfall'));
      return {
        state: aState, budgetPeriod: 'annual',
        within: byAnnualAsc(aWithin),
        covering: byAnnualAsc(aCovering),
        cheapestCovering: byAnnualAsc(aCovering)[0] || null,
        cheapestCoveringWithin: byAnnualAsc(aCoveringWithin)[0] || null,
        largestWithin: byQuotaDesc(aWithin.filter(function (r) { return r.quotaMonthly != null; }))[0] || null,
        nearestOver: max == null ? null : (byAnnualAsc(priced.filter(function (r) { return r.annualTotal != null && r.annualTotal > max; }))[0] || null),
        annualComparison: [], annualCovering: null, annualLargestEqWithin: null,
        poolSize: priced.length, monthlyPoolSize: priced.filter(function (r) { return r.period === 'monthly'; }).length
      };
    }
    var monthly = priced.filter(function (r) { return r.period === 'monthly'; });
    var nonMonthly = priced.filter(function (r) { return r.period !== 'monthly'; });
    var within = max == null ? monthly.slice() : monthly.filter(function (r) { return r.monthlyEq <= max && (min == null || r.monthlyEq >= min); });
    var covering = needGB == null ? [] : monthly.filter(function (r) { return r.quotaMonthly != null && r.quotaMonthly >= needGB; });
    var coveringWithin = needGB == null ? within.slice() : within.filter(function (r) { return r.quotaMonthly != null && r.quotaMonthly >= needGB; });
    var annualCoveringList = needGB == null ? [] : nonMonthly.filter(function (r) { return r.quotaMonthly != null && r.quotaMonthly >= needGB; });
    var annualEqWithin = max == null ? nonMonthly.slice() : nonMonthly.filter(function (r) { return r.monthlyEq <= max && (min == null || r.monthlyEq >= min); });
    var state = max == null ? 'ok' : (!within.length ? 'none' : (needGB == null || coveringWithin.length ? 'ok' : 'shortfall'));
    return {
      state: state, budgetPeriod: 'monthly',
      within: byPriceAsc(within),
      covering: byPriceAsc(covering),
      cheapestCovering: byPriceAsc(covering)[0] || null,
      cheapestCoveringWithin: byPriceAsc(coveringWithin)[0] || null,
      largestWithin: byQuotaDesc(within.filter(function (r) { return r.quotaMonthly != null; }))[0] || null,
      nearestOver: max == null ? null : (byPriceAsc(monthly.filter(function (r) { return r.monthlyEq > max; }))[0] || null),
      annualComparison: byPriceAsc(nonMonthly),
      annualCovering: byPriceAsc(annualCoveringList)[0] || null,
      annualLargestEqWithin: byQuotaDesc(annualEqWithin.filter(function (r) { return r.quotaMonthly != null; }))[0] || null,
      poolSize: priced.length, monthlyPoolSize: monthly.length
    };
  }

  var api = {
    VERSION: VERSION,
    round2: round2,
    periodOf: periodOf, periodMonths: periodMonths, periodRank: periodRank, periodLabel: periodLabel,
    inclPrice: inclPrice, exclPrice: exclPrice, setupIncl: setupIncl, depositIncl: depositIncl, linePriceIncl: linePriceIncl,
    monthlyEquivalentIncl: monthlyEquivalentIncl, annualTotalIncl: annualTotalIncl, annualCostIncl: annualCostIncl,
    staffMonthlyIncl: staffMonthlyIncl, staffIncl: staffIncl,
    firstInvoiceIncl: firstInvoiceIncl, staffFirstInvoiceIncl: staffFirstInvoiceIncl, dueAtContractingIncl: dueAtContractingIncl,
    quotaTotalGB: quotaTotalGB, quotaMonthlyGB: quotaMonthlyGB, quotaMonthlyMB: quotaMonthlyMB, isMBNative: isMBNative,
    speedMbps: speedMbps, voiceUnitsTotal: voiceUnitsTotal, voiceUnitsMonthly: voiceUnitsMonthly,
    pricePerGB: pricePerGB, pricePer1000MB: pricePer1000MB,
    breakdown: breakdown,
    kindOf: kindOf, metricValue: metricValue, pool: pool,
    rank: rank, comparePair: comparePair, compareSet: compareSet, budgetPartition: budgetPartition
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WEMetric = api;
})(typeof window !== 'undefined' ? window : globalThis);
