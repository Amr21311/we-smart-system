/* WE Smart 3.0 Phase 7 — Data Health Center computation.
   Pure function over a context assembled by fact-overrides.js from the
   live fact store (buildFactRow rows, effective conflicts, te.eg diffs,
   doc-queue counts, base systems). Every number here is a count over
   that context — the health score shows its components with raw
   numerator/denominator, never fake precision.

   Completeness definitions (shown verbatim in the admin UI):
   - missing price: effective price (price fact, else base price_incl /
     price_egp) is null.
   - missing quota: data-bearing categories only (home/air/mobile/gold)
     with no quota field and no quota fact. Voice-only/landline/device
     packages legitimately carry no data quota and are excluded.
   - missing speed: home/air only, no speed_mbps/adsl_speed recorded.
   - missing code: code-subscribed categories only (mobile/addons/
     international) where neither the package nor its system records a
     subscription/cancel code. Home/Air subscribe by contracting and
     are excluded by design.
   Conflict severity: price/staff/code scopes are customer-facing
   numbers → high; billing/term/installment → medium. */
'use strict';

const QUOTA_FIELDS = ['quota_gb', 'quota_total_gb', 'quota_main_gb', 'quota_mb', 'mobile_internet_gb', 'mobile_internet_mb', 'home_internet_super_gb', 'home_internet_gb', 'we_air_quota_gb', 'units', 'adsl_gb', 'quota_split', 'quota_gaming_gb'];
const SPEED_FIELDS = ['speed_mbps', 'adsl_speed'];
const QUOTA_CATS = { home: 1, air: 1, mobile: 1, gold: 1 };
const SPEED_CATS = { home: 1, air: 1 };
const CODE_CATS = { mobile: 1, addons: 1, international: 1 };
const SAMPLE_CAP = 8;

function daysBetween(fromIso, toIso) {
  const a = Date.parse(fromIso || ''), b = Date.parse(toIso || '');
  if (!isFinite(a) || !isFinite(b)) return null;
  return Math.floor((b - a) / 86400000);
}
function pct(num, den) {
  if (!den) return null;
  return Math.round((num / den) * 1000) / 10;
}
function conflictScopeOf(c) {
  if (c.group === 'gold-staff') return 'staff';
  if (c.group === 'billing') return 'billing';
  if (c.scopes && c.scopes.length) return c.scopes[0];
  return 'price';
}
function severityOf(scope) {
  return (scope === 'price' || scope === 'staff' || scope === 'code') ? 'high' : 'medium';
}
function ageBucket(ageDays) {
  if (ageDays == null) return 'unknown';
  if (ageDays <= 7) return 'le7';
  if (ageDays <= 30) return 'd8_30';
  return 'gt30';
}

function buildHealth(ctx) {
  const rows = ctx.rows || [];
  const conflicts = ctx.conflicts || [];
  const systems = ctx.systems || [];
  const today = ctx.today;
  const staleDays = ctx.staleDays || 180;
  const priceOf = ctx.priceOf || function (p) { return p.price_incl != null ? p.price_incl : (p.price_egp != null ? p.price_egp : null); };

  /* ---------- facts ---------- */
  const byStatus = {}, byState = {}, byKind = {};
  let stale = 0, stale30 = 0, stale90 = 0, lowConf = 0, conflicted = 0, overridden = 0;
  const expiring30 = [], expiredList = [];
  rows.forEach(function (r) {
    byStatus[r.status] = (byStatus[r.status] || 0) + 1;
    byState[r.state] = (byState[r.state] || 0) + 1;
    byKind[r.kind] = (byKind[r.kind] || 0) + 1;
    const age = daysBetween(r.last_reviewed, today);
    if (age == null || age > staleDays) stale++;
    if (age == null || age > 30) stale30++;
    if (age == null || age > 90) stale90++;
    if (r.low_confidence) lowConf++;
    if (r.conflicted) conflicted++;
    if (r.has_override) overridden++;
    if (r.state === 'current' && r.valid_to) {
      const left = daysBetween(today, r.valid_to);
      if (left != null && left >= 0 && left <= 30) expiring30.push({ fact_key: r.fact_key, entity_name: r.entity_name, system_name: r.system_name, valid_to: r.valid_to, days_left: left });
    }
    if (r.state === 'expired') expiredList.push({ fact_key: r.fact_key, entity_name: r.entity_name, system_name: r.system_name, valid_to: r.valid_to });
  });
  expiring30.sort(function (a, b) { return a.days_left - b.days_left; });
  const factsTotal = rows.length;
  const currentFacts = byState.current || 0;

  /* ---------- packages completeness ---------- */
  const priceByPkg = {}, quotaByPkg = {};
  rows.forEach(function (r) {
    if (r.kind === 'price' && r.entity_type === 'package') priceByPkg[r.entity_id] = r.value;
    if (r.kind === 'quota' && r.entity_type === 'package') quotaByPkg[r.entity_id] = r.value;
  });
  const missingPrice = [], missingQuota = [], missingSpeed = [], missingCode = [];
  let pkgTotal = 0, priced = 0, pricedIncl = 0, exclOnly = 0, noPriceFact = 0;
  systems.forEach(function (s) {
    const sysCodes = (s.codes || []).length;
    (s.packages || []).concat(s.devices || []).forEach(function (p) {
      pkgTotal++;
      const cat = p.kb_category || s.kb_category || 'systems';
      const hasFact = Object.prototype.hasOwnProperty.call(priceByPkg, p.id);
      const effPrice = hasFact ? priceByPkg[p.id] : priceOf(p);
      const inclPrice = priceOf(p);
      const item = { pkg_id: p.id, name: p.name, system_id: s.id, system_name: s.name_ar, division: s.division, category: cat, fact_key: 'pkg:' + p.id + ':price' };
      if (effPrice != null) priced++;
      if (inclPrice != null) pricedIncl++;
      if (inclPrice == null) {
        /* Phase 4 headline definition (no incl price recorded), split
           honestly: no price fact at all vs excl-only price (Mobile
           packages priced before VAT with no incl figure recorded). */
        if (effPrice == null) { item.price_gap = 'none'; noPriceFact++; }
        else { item.price_gap = 'excl_only'; exclOnly++; }
        missingPrice.push(item);
      }
      if (QUOTA_CATS[cat]) {
        const hasQ = QUOTA_FIELDS.some(function (f) { return p[f] != null && p[f] !== '' && p[f] !== 0; }) || quotaByPkg[p.id] != null;
        if (!hasQ) missingQuota.push(item);
      }
      if (SPEED_CATS[cat]) {
        const hasS = SPEED_FIELDS.some(function (f) { return p[f] != null && p[f] !== ''; });
        if (!hasS) missingSpeed.push(item);
      }
      if (CODE_CATS[cat]) {
        if (!p.code && !p.cancel_code && !sysCodes) missingCode.push(item);
      }
    });
  });

  /* ---------- conflicts ---------- */
  /* registry duplicates (duplicate_of) are aliases of another entry —
     Phase 4 counts exclude them; health uses the same denominator */
  const realConflicts = conflicts.filter(function (c) { return !c.duplicate_of; });
  const open = realConflicts.filter(function (c) { return c.status !== 'resolved'; });
  const resolved = realConflicts.filter(function (c) { return c.status === 'resolved'; });
  const byGroup = {}, byScope = {}, bySeverity = { high: 0, medium: 0 }, byAge = { le7: 0, d8_30: 0, gt30: 0, unknown: 0 };
  open.forEach(function (c) {
    byGroup[c.group || 'bss'] = (byGroup[c.group || 'bss'] || 0) + 1;
    const scope = conflictScopeOf(c);
    byScope[scope] = (byScope[scope] || 0) + 1;
    bySeverity[severityOf(scope)]++;
    byAge[ageBucket(daysBetween(c.created, today))]++;
  });
  const oldestOpen = open.map(function (c) {
    return { id: c.id, topic: c.topic, group: c.group, scope: conflictScopeOf(c), severity: severityOf(conflictScopeOf(c)), created: c.created || null, age_days: daysBetween(c.created, today) };
  }).sort(function (a, b) { return (b.age_days || 0) - (a.age_days || 0); }).slice(0, SAMPLE_CAP);

  /* ---------- queues ---------- */
  const teeg = ctx.teeg || [];
  const docCounts = ctx.docCounts || {};
  const docs = ctx.docs || [];
  const docsByStatus = {};
  docs.forEach(function (d) { docsByStatus[d.status] = (docsByStatus[d.status] || 0) + 1; });
  const drafts = rows.filter(function (r) { return r.state === 'withdrawn'; }).length;
  const queue = {
    docs_pending: docCounts.pending || 0,
    docs_low_confidence: docCounts.low_confidence || 0,
    docs_conflicts: docCounts.conflicts || 0,
    teeg_pending: teeg.length,
    drafts: drafts,
    total: (docCounts.pending || 0) + teeg.length + drafts
  };

  /* ---------- health score (transparent components) ---------- */
  const components = [
    { id: 'price_completeness', label: 'اكتمال الأسعار', numerator: priced, denominator: pkgTotal, percent: pct(priced, pkgTotal) },
    { id: 'fact_currency', label: 'حقائق سارية', numerator: currentFacts, denominator: factsTotal, percent: pct(currentFacts, factsTotal) },
    { id: 'review_freshness', label: 'حداثة المراجعة (≤' + staleDays + ' يوم)', numerator: factsTotal - stale, denominator: factsTotal, percent: pct(factsTotal - stale, factsTotal) },
    { id: 'confidence', label: 'حقائق عالية الثقة', numerator: factsTotal - lowConf, denominator: factsTotal, percent: pct(factsTotal - lowConf, factsTotal) },
    { id: 'conflict_resolution', label: 'حسم التعارضات', numerator: resolved.length, denominator: realConflicts.length, percent: pct(resolved.length, realConflicts.length) }
  ];
  const scored = components.filter(function (c) { return c.percent != null; });
  const score = scored.length ? Math.round(scored.reduce(function (a, c) { return a + c.percent; }, 0) / scored.length * 10) / 10 : null;

  /* ---------- issue list with Phase-4 jump targets ---------- */
  const issues = [
    { id: 'missing_price', label: 'باقات بدون سعر مسجل', count: missingPrice.length, severity: 'high', jump: { section: 'kbm', flag: 'missing_price' }, sample: missingPrice.slice(0, SAMPLE_CAP) },
    { id: 'conflicts_high', label: 'تعارضات مفتوحة عالية الخطورة (سعر/كود/موظفين)', count: bySeverity.high, severity: 'high', jump: { section: 'sources' }, sample: oldestOpen.filter(function (c) { return c.severity === 'high'; }).slice(0, SAMPLE_CAP) },
    { id: 'conflicts_open', label: 'تعارضات مفتوحة (الكل)', count: open.length, severity: 'medium', jump: { section: 'sources' }, sample: oldestOpen },
    { id: 'expiring_30', label: 'حقائق تنتهي خلال 30 يوم', count: expiring30.length, severity: 'medium', jump: { section: 'kbm', flag: 'expired' }, sample: expiring30.slice(0, SAMPLE_CAP) },
    { id: 'expired', label: 'حقائق منتهية الصلاحية', count: expiredList.length, severity: 'low', jump: { section: 'kbm', flag: 'expired' }, sample: expiredList.slice(0, SAMPLE_CAP) },
    { id: 'stale', label: 'حقائق بدون مراجعة منذ أكثر من ' + staleDays + ' يوم', count: stale, severity: 'medium', jump: { section: 'kbm', flag: 'stale' }, sample: rows.filter(function (r) { const a = daysBetween(r.last_reviewed, today); return a == null || a > staleDays; }).slice(0, SAMPLE_CAP).map(function (r) { return { fact_key: r.fact_key, entity_name: r.entity_name, system_name: r.system_name, last_reviewed: r.last_reviewed }; }) },
    { id: 'low_confidence', label: 'حقائق منخفضة الثقة (<0.75)', count: lowConf, severity: 'medium', jump: { section: 'kbm', flag: 'low_confidence' }, sample: rows.filter(function (r) { return r.low_confidence; }).slice(0, SAMPLE_CAP).map(function (r) { return { fact_key: r.fact_key, entity_name: r.entity_name, system_name: r.system_name, confidence: r.confidence }; }) },
    { id: 'missing_quota', label: 'باقات بيانات بدون سعة مسجلة', count: missingQuota.length, severity: 'medium', jump: { section: 'kbm', flag: '' }, sample: missingQuota.slice(0, SAMPLE_CAP) },
    { id: 'missing_speed', label: 'باقات إنترنت بدون سرعة مسجلة', count: missingSpeed.length, severity: 'low', jump: { section: 'kbm', flag: '' }, sample: missingSpeed.slice(0, SAMPLE_CAP) },
    { id: 'missing_code', label: 'باقات موبايل/إضافات بدون كود مسجل', count: missingCode.length, severity: 'medium', jump: { section: 'kbm', flag: '' }, sample: missingCode.slice(0, SAMPLE_CAP) },
    { id: 'teeg_pending', label: 'فروقات te.eg بانتظار المراجعة', count: teeg.length, severity: 'medium', jump: { section: 'queue' }, sample: teeg.slice(0, SAMPLE_CAP).map(function (t) { return { pkg_id: t.pkg_id || t.id, name: t.name || t.pkg_name || '', system_id: t.system_id || '' }; }) },
    { id: 'docs_pending', label: 'مرشحات مستندات بانتظار المراجعة', count: queue.docs_pending, severity: 'medium', jump: { section: 'docs' }, sample: [] },
    { id: 'drafts', label: 'مسودات/حقائق غير منشورة', count: drafts, severity: 'low', jump: { section: 'queue' }, sample: [] }
  ].filter(function (i) { return i.count > 0; });

  return {
    generated_at: new Date().toISOString(),
    today: today,
    kb_version: ctx.kb_version || null,
    stale_days: staleDays,
    score: score,
    components: components,
    facts: {
      total: factsTotal, by_status: byStatus, by_state: byState, by_kind: byKind,
      stale: stale, stale_30: stale30, stale_90: stale90,
      low_confidence: lowConf, conflicted: conflicted, overridden: overridden,
      expiring_30: expiring30, expired: expiredList
    },
    packages: {
      total: pkgTotal, priced: priced, priced_incl: pricedIncl,
      missing_price: missingPrice, missing_price_no_fact: noPriceFact, missing_price_excl_only: exclOnly,
      missing_quota: missingQuota,
      missing_speed: missingSpeed, missing_code: missingCode
    },
    conflicts: {
      total: realConflicts.length, open: open.length, resolved: resolved.length,
      by_group: byGroup, by_scope: byScope, by_severity: bySeverity, by_age: byAge,
      oldest_open: oldestOpen
    },
    queue: queue,
    docs_by_status: docsByStatus,
    feedback: ctx.feedbackSummary || null,
    issues: issues,
    definitions: {
      missing_price: 'لا يوجد سعر شامل الضريبة مسجل (نفس تعريف إدارة المعرفة) — وتنقسم: بلا أي حقيقة سعر، أو بسعر قبل الضريبة فقط (باقات موبايل غالبًا)؛ مكون اكتمال الأسعار يحسب أي سعر مسجل (شامل أو قبل الضريبة)',
      missing_quota: 'فئات البيانات فقط (إنترنت منزلي/WE Air/موبايل/Gold) بدون أي حقل سعة أو حقيقة سعة — باقات الصوت والأرضي والأجهزة مستبعدة لأنها لا تحمل سعة بيانات بطبيعتها',
      missing_speed: 'إنترنت منزلي وWE Air فقط بدون سرعة مسجلة (speed_mbps/adsl_speed)',
      missing_code: 'موبايل وإضافات ودولي فقط: لا كود للباقة ولا أكواد للنظام — الإنترنت المنزلي وWE Air اشتراكهما بالتعاقد وليس بكود',
      severity: 'عالية: تعارضات السعر/أسعار الموظفين/الأكواد (أرقام تصل للعميل) — متوسطة: الفوترة/الشروط/التقسيط',
      score: 'متوسط مكونات معروضة كلها بعدّاداتها (بسط/مقام) — لا يوجد وزن خفي'
    }
  };
}

/* Flat CSV export: section,metric,value,detail — dated + versioned. */
function toCsv(health) {
  function esc(v) {
    let s = String(v == null ? '' : v);
    /* M7: neutralize spreadsheet formula injection — a cell whose
       first non-space char is = + - @ tab or CR is prefixed with a
       single quote so Excel/Sheets never evaluate it as a formula. */
    if (/^[=+\-@\t\r]/.test(s.replace(/^ +/, ''))) s = "'" + s;
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  const lines = [['section', 'metric', 'value', 'detail']];
  lines.push(['meta', 'generated_at', health.generated_at, '']);
  lines.push(['meta', 'kb_version', health.kb_version || '', '']);
  lines.push(['meta', 'health_score', health.score == null ? '' : health.score, 'متوسط المكونات التالية']);
  (health.components || []).forEach(function (c) {
    lines.push(['score_component', c.id, c.percent == null ? '' : c.percent, c.numerator + '/' + c.denominator + ' — ' + c.label]);
  });
  const f = health.facts || {};
  lines.push(['facts', 'total', f.total, '']);
  Object.keys(f.by_status || {}).forEach(function (k) { lines.push(['facts_by_status', k, f.by_status[k], '']); });
  Object.keys(f.by_state || {}).forEach(function (k) { lines.push(['facts_by_state', k, f.by_state[k], '']); });
  lines.push(['facts', 'stale_' + health.stale_days + 'd', f.stale, '']);
  lines.push(['facts', 'low_confidence', f.low_confidence, '']);
  lines.push(['facts', 'expiring_30d', (f.expiring_30 || []).length, (f.expiring_30 || []).map(function (x) { return x.fact_key + '@' + x.valid_to; }).join(' | ')]);
  const p = health.packages || {};
  lines.push(['packages', 'total', p.total, '']);
  lines.push(['packages', 'missing_price', (p.missing_price || []).length, (p.missing_price || []).map(function (x) { return x.pkg_id; }).join(' | ')]);
  lines.push(['packages', 'missing_quota', (p.missing_quota || []).length, (p.missing_quota || []).map(function (x) { return x.pkg_id; }).join(' | ')]);
  lines.push(['packages', 'missing_speed', (p.missing_speed || []).length, (p.missing_speed || []).map(function (x) { return x.pkg_id; }).join(' | ')]);
  lines.push(['packages', 'missing_code', (p.missing_code || []).length, (p.missing_code || []).map(function (x) { return x.pkg_id; }).join(' | ')]);
  const c = health.conflicts || {};
  lines.push(['conflicts', 'open', c.open, '']);
  lines.push(['conflicts', 'resolved', c.resolved, '']);
  Object.keys(c.by_severity || {}).forEach(function (k) { lines.push(['conflicts_by_severity', k, c.by_severity[k], '']); });
  Object.keys(c.by_age || {}).forEach(function (k) { lines.push(['conflicts_by_age', k, c.by_age[k], '']); });
  (c.oldest_open || []).forEach(function (x) { lines.push(['conflict_oldest_open', x.id, x.age_days == null ? '' : x.age_days, x.topic + ' (' + x.severity + ')']); });
  const q = health.queue || {};
  Object.keys(q).forEach(function (k) { lines.push(['queue', k, q[k], '']); });
  const fb = health.feedback || {};
  Object.keys(fb).forEach(function (k) { if (typeof fb[k] !== 'object') lines.push(['ai_feedback', k, fb[k], '']); });
  return lines.map(function (l) { return l.map(esc).join(','); }).join('\n');
}

module.exports = {
  buildHealth: buildHealth, toCsv: toCsv, daysBetween: daysBetween,
  conflictScopeOf: conflictScopeOf, severityOf: severityOf,
  QUOTA_FIELDS: QUOTA_FIELDS, SPEED_FIELDS: SPEED_FIELDS,
  QUOTA_CATS: QUOTA_CATS, SPEED_CATS: SPEED_CATS, CODE_CATS: CODE_CATS
};
