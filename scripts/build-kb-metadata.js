/* WE Smart 3.0 Phase 2 — KB metadata layer + conflict registry generator.
   Generates, from data/merged-v4.json (never mutated):
   - data/kb-metadata.json        internal per-fact metadata (admin only)
   - data/conflict-registry.json  single source of truth for conflicts
   - data/conflicts.json          GENERATED from the registry (M3 fix)
   - vercel-site/api/_kb-metadata.json  server-only copy for /api/kb-meta
   Billing classification is materialized here (M1): the 159 billing-null
   packages get explicit billing_group + billing_basis evidence; the 31
   classifier-uncertain packages become open registry conflicts.
   Run standalone: node scripts/build-kb-metadata.js (build.js also calls it). */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

/* store.js classifier/disclosure run in node with a localStorage stub */
function loadStore(K) {
  global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  delete require.cache[require.resolve(path.join(ROOT, 'vercel-site/js/store.js'))];
  const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
  S.state.K = K;
  S.refreshIndex();
  return S;
}

function dateOf(tag) {
  const m = /(\d{4}-\d{2}-\d{2})/.exec(String(tag || ''));
  return m ? m[1] : null;
}
function sourceTypeOf(p) {
  const pc = String(p.price_confirmed || '');
  if (/ويكي/.test(pc)) return 'wiki';
  if (/BSS/i.test(pc)) return 'bss';
  if (pc) return 'admin-manual';
  return 'pdf';
}
function factTypeOf(p, sys) {
  const a = p.availability || (sys && sys.availability) || 'current';
  if (a === 'grandfather') return 'legacy-grandfather';
  return 'current';
}
function priceFieldOf(p) {
  if (p.price_incl != null) return 'price_incl';
  if (p.price_egp != null) return 'price_egp';
  if (p.price_excl != null) return 'price_excl';
  return null;
}

/* affected-entity mapping for the pre-existing registry entries */
const AFFECTED = {
  'conflict-02': { packages: ['life-375'], systems: ['we-life'] },
  'conflict-04': { packages: [], systems: ['we-air'], devices: ['B320-923'] },
  'conflict-05': { packages: [], systems: ['nitro-x'] },
  'conflict-08': { packages: [], systems: ['we-space'] },
  'conflict-10': { packages: ['mixplus-400'], systems: ['we-mix-plus'] },
  'conflict-12': { packages: ['ardybiz-65-post', 'ardybiz-65-pre-m', 'ardybiz-65-pre-q'], systems: ['we-ardy-business'] },
  'conflict-20': { packages: [], systems: ['we-air'], devices: ['MF296R'] },
  'conflict-06': { packages: ['tazbeet-46'], systems: ['tazbeet-new'] },
  'conflict-07': { packages: [], systems: ['fv-features'] },
  'conflict-13': { packages: ['club-37','club-58','club-98','club-150'], systems: ['we-club'] },
  'conflict-18': { packages: [], systems: ['fv-features'] },
  'conflict-19': { packages: ['life-800','life-1100'], systems: ['we-life'] },
  'gold-home-300-price': { packages: ['gold-home-300'], systems: ['we-gold'] },
  'onehome-ultra3000-annual-math': { packages: ['onehome-a-ultra-3000', 'onehome50-a-ultra-3000'], systems: ['we-onehome'] }
};

const CONFLICT_SCOPES = {
  'conflict-04': ['installment'], 'conflict-05': ['code'], 'conflict-06': ['price'], 'conflict-07': ['term'],
  'conflict-08': ['term'], 'conflict-09': ['term'], 'conflict-10': ['price'], 'conflict-12': ['price'],
  'conflict-13': ['price'], 'conflict-15': ['code'], 'conflict-16': ['code'], 'conflict-17': ['term'],
  'conflict-18': ['price'], 'conflict-19': ['term'], 'conflict-20': ['installment']
};
function scopesOf(c) {
  if (!c || c.status === 'resolved') return [];
  if (c.id && c.id.indexOf('billing-') === 0) return ['billing'];
  if (c.id && c.id.indexOf('gold-staff-') === 0) return ['staff'];
  return CONFLICT_SCOPES[c.id] || ['term'];
}
function buildKbMetadata(K) {
  const S = loadStore(K);
  const generatedAt = '2026-12-08';

  /* ---------- billing materialization (M1) ---------- */
  const billingByPkg = {};
  const pkgMeta = {};
  const sysMeta = {};
  let billingNull = 0;
  const billingCounts = { card: 0, bill: 0, corp: 0 };
  const uncertainPkgs = [];
  (K.systems || []).forEach(function (sys) {
    (sys.packages || []).forEach(function (p) {
      const b = S.suggestGroupBasis(p, sys);
      billingByPkg[p.id] = b.group;
      if (!p.billing) { billingNull++; billingCounts[b.group]++; }
      if (b.uncertain) uncertainPkgs.push({ p: p, sys: sys, basis: b.basis, group: b.group });
      pkgMeta[p.id] = {
        system: sys.id,
        billing_group: b.group,
        billing_basis: b.basis,
        billing_uncertain: !!b.uncertain,
        billing_explicit: !!p.billing,
        kb_category: S.suggestCategory(p, sys).category,
        kb_tags: S.suggestCategory(p, sys).tags
      };
    });
    (sys.devices || []).forEach(function (p) {
      const b = S.suggestGroupBasis(p, sys);
      billingByPkg[p.id] = b.group;
      /* devices are sellable facts too: full metadata + uncertain ones
         join the registry like packages (cash/installment ambiguity) */
      if (b.uncertain) uncertainPkgs.push({ p: p, sys: sys, basis: b.basis, group: b.group });
      pkgMeta[p.id] = {
        system: sys.id,
        billing_group: b.group,
        billing_basis: b.basis,
        billing_uncertain: !!b.uncertain,
        billing_explicit: !!p.billing,
        kb_category: S.suggestCategory(p, sys).category,
        kb_tags: S.suggestCategory(p, sys).tags
      };
    });
  });

  (K.systems || []).forEach(function (sys) {
    const first = (sys.packages || []).concat(sys.devices || [])[0];
    sysMeta[sys.id] = { kb_category: first ? S.suggestCategory(first, sys).category : S.systemCategory(sys), reviewed_at: '2026-12-05' };
  });

  /* ---------- conflict registry (H2/M5/M3/M4) ---------- */
  const registry = [];
  const seenMix = { canonical: null };
  (K.conflicts || []).forEach(function (c) {
    const id = c.id || ('conflict-' + String(registry.length + 1).padStart(2, '0'));
    const entry = {
      id: id,
      topic: c.topic || c.title || '',
      detail: c.detail || '',
      status: c.status === 'resolved' ? 'resolved' : 'open',
      adopted: c.adopted || null,
      resolution: c.resolution || null,
      needs: c.status === 'resolved' ? null : 'BSS',
      affected: AFFECTED[id] || { packages: [], systems: [] },
      values: {},
      disclosure: { fires: false },
      scopes: CONFLICT_SCOPES[id] || ['term'],
      source_refs: (c.pages || []).map(function (n) { return 'source_page:' + n; }),
      created: '2026-12-05',
      updated: generatedAt
    };
    /* M4: conflict-02 is settled — Life 375 = 220GB total (200 + 20 streaming) */
    if (id === 'conflict-02') {
      entry.status = 'resolved';
      entry.adopted = '220 جيجا إجمالًا (200 أساسي + 20 ستريمنج)';
      entry.resolution = 'حُسم: الموقع الرسمي te.eg يؤكد الإجمالي 220 جيجا (200 أساسي + 20 ستريمنج)، والباقة تعرض 220 إجمالًا (quota_total_gb) مع بقاء الأساسي 200 موثقًا. سجل التعارضات القديم كان يعرضه مفتوحًا رغم الحسم على مستوى الباقة.';
      entry.needs = null;
      entry.values = { summary_gb: 220, table_gb: 200, streaming_gb: 20, displayed_total_gb: 220 };
    }
    /* M5: Mix Plus 400 — shown 802.70 vs computed 674.75, price unchanged */
    if (id === 'conflict-10') {
      entry.values = { shown_incl: 802.70, excl: 591.89, computed_incl: 674.75, ratio_shown: 1.356, ratio_expected: 1.14 };
      entry.disclosure = { fires: true, rule: 'mixplus-vat' };
      entry.needs = 'BSS';
    }
    /* dedupe: the two WE Mix price entries are one conflict */
    if (id === 'conflict-14') seenMix.canonical = id;
    if (id === 'mix-prices-p54-p191') {
      entry.duplicate_of = 'conflict-14';
      entry.resolution = (entry.resolution || '') + ' (سجل مكرر لنفس تعارض أسعار WE Mix — السجل المعتمد هو conflict-14؛ هذا القيد محفوظ للأرشفة ولا يُحسب في العدادات.)';
    }
    registry.push(entry);
  });

  /* H2: Gold staff-price matrix-vs-package conflicts (prices unchanged) */
  const goldSys = (K.systems || []).find(function (s) { return s.id === 'we-gold'; });
  [600, 890, 1200].forEach(function (tier) {
    const home = (goldSys.packages || []).find(function (p) { return p.id === 'gold-home-' + tier; });
    const cell = S.disclosureFor ? null : null;
    const rows = goldSys.matrices.gold_home_staff50_price_incl.rows_super_gb;
    const sup = home.home_internet_super_gb;
    const matrixCell = rows[String(sup)][String(tier)];
    registry.push({
      id: 'gold-staff-' + tier,
      topic: 'سعر موظفين WE Gold ' + tier + ' (خصم 50%)',
      detail: 'سعر الموظفين بعد خصم 50% مختلف بين حقل الباقة (' + home.staff50_price_incl + ' ج) وخلية مصفوفة WE Gold Home (' + matrixCell + ' ج). السعر المعروض حاليًا هو حقل الباقة؛ الرقم الصحيح يحتاج تأكيد BSS من عمرو. ملخص All In One 23-6-2026 (معتمد 2026-12-10) يعيد نفس الزوجين دون حسم.',
      status: 'open',
      adopted: null,
      resolution: null,
      needs: 'BSS',
      affected: { packages: ['gold-home-' + tier, 'gold-standalone-' + tier], systems: ['we-gold'] },
      values: { package_field: home.staff50_price_incl, matrix_cell: matrixCell, diff: Math.round(Math.abs(home.staff50_price_incl - matrixCell) * 100) / 100 },
      disclosure: { fires: true, rule: 'gold-staff-matrix' }, scopes: ['staff'],
      source_refs: ['source_page:36'],
      created: generatedAt,
      updated: generatedAt
    });
  });

  /* M1: classifier-uncertain billing → open conflicts, never guesses */
  uncertainPkgs.forEach(function (u) {
    registry.push({
      id: 'billing-' + u.p.id,
      topic: 'تصنيف فوترة غير مؤكد — ' + u.p.name,
      detail: 'تصنيف الفوترة الحالي (' + u.group + ') مبني على دليل غير مباشر: ' + u.basis + '. يحتاج تأكيد BSS/السيستم الحي قبل اعتباره محسومًا.',
      status: 'open',
      adopted: null,
      resolution: null,
      needs: 'BSS',
      affected: { packages: [u.p.id], systems: [u.sys.id] },
      values: { billing_group: u.group, billing_basis: u.basis },
      disclosure: { fires: false },
      scopes: ['billing'],
      source_refs: u.p.source_page != null ? ['source_page:' + u.p.source_page] : [],
      created: generatedAt,
      updated: generatedAt
    });
  });

  const canonical = registry.filter(function (c) { return !c.duplicate_of; });
  const openConflicts = canonical.filter(function (c) { return c.status !== 'resolved'; });
  const conflictByPkg = {};
  canonical.forEach(function (c) {
    ((c.affected && c.affected.packages) || []).forEach(function (pid) {
      (conflictByPkg[pid] = conflictByPkg[pid] || []).push(c);
    });
  });

  /* ---------- per-fact metadata ---------- */
  const facts = [];
  function scopedConflictsFor(p, sys, kind) {
    const out = [];
    canonical.forEach(function (c) {
      if (c.status === 'resolved') return;
      const scopes = scopesOf(c);
      const scopeHit = scopes.indexOf(kind) !== -1;
      if (!scopeHit) return;
      const aff = c.affected || {};
      const pkgHit = (aff.packages || []).indexOf(p.id) !== -1;
      const sysHit = (aff.systems || []).indexOf(sys.id) !== -1;
      const devHit = (aff.devices || []).some(function (d) { return (p.name || '').indexOf(d) !== -1 || (p.id || '').toLowerCase().indexOf(String(d).toLowerCase()) !== -1; });
      if (pkgHit || devHit || (sysHit && (kind === 'code' || kind === 'term' || kind === 'installment'))) out.push(c.id);
    });
    return out;
  }
  function baseMeta(p, sys, kind) {
    const ft = factTypeOf(p, sys);
    const cids = scopedConflictsFor(p, sys, kind);
    const st = sourceTypeOf(p);
    let confidence = 0.7;
    if (p.price_confirmed) confidence = 0.95;
    else if (p.official && p.official.incl != null && S.priceOf(p) != null && Math.abs(S.priceOf(p) - p.official.incl) <= 1) confidence = 0.8;
    if (cids.length) confidence = 0.4;
    return {
      fact_type: ft,
      source_type: st,
      source_ref: p.source_page != null ? 'source_page:' + p.source_page : (p.price_confirmed ? 'tag:' + p.price_confirmed : 'merged-v4'),
      last_reviewed: dateOf(p.price_confirmed) || (p.official && p.official.checked) || '2026-12-05',
      confidence: confidence,
      approval_status: 'Published',
      confirmation_status: cids.length ? 'conflicted' : (p.price_confirmed ? 'confirmed' : 'audited'),
      conflict_ids: cids,
      valid_from: null,
      valid_to: null
    };
  }
  (K.systems || []).forEach(function (sys) {
    (sys.packages || []).concat(sys.devices || []).forEach(function (p) {
      const m = pkgMeta[p.id];
      const pf = priceFieldOf(p);
      if (pf) {
        const meta = baseMeta(p, sys, 'price');
        if (p.id === 'gold-home-300') { meta.source_type = 'bss'; meta.source_ref = 'bss-confirmation:2026-12-04'; meta.confidence = 0.98; meta.approval_status = 'Published'; meta.confirmation_status = 'confirmed'; }
        facts.push(Object.assign({ fact_key: 'pkg:' + p.id + ':price', entity_type: 'package', entity_id: p.id, system: sys.id, field: pf, kind: 'price' }, meta));
        m.price = meta;
      }
      if (S.quotaGB(p) != null) {
        const meta = baseMeta(p, sys, 'quota');
        if (p.id === 'life-375') { meta.approval_status = 'Published'; meta.confirmation_status = 'confirmed'; meta.confidence = 0.9; meta.source_type = 'te.eg'; meta.source_ref = 'te.eg:life-375-220gb'; }
        facts.push(Object.assign({ fact_key: 'pkg:' + p.id + ':quota', entity_type: 'package', entity_id: p.id, system: sys.id, field: 'quota_total_gb', kind: 'quota' }, meta));
        m.quota = meta;
      }
      if (p.code || p.cancel_code) {
        const meta = baseMeta(p, sys, 'code');
        facts.push(Object.assign({ fact_key: 'pkg:' + p.id + ':code', entity_type: 'package', entity_id: p.id, system: sys.id, field: p.code ? 'code' : 'cancel_code', kind: 'code' }, meta));
        m.code = meta;
      }
      const bMeta = {
        fact_type: factTypeOf(p, sys),
        source_type: m.billing_explicit ? 'pdf' : 'admin-manual',
        source_ref: 'billing-classifier:' + m.billing_basis,
        last_reviewed: generatedAt,
        confidence: m.billing_uncertain ? 0.4 : (m.billing_explicit ? 0.95 : 0.75),
        approval_status: 'Published', confirmation_status: m.billing_uncertain ? 'uncertain' : (m.billing_explicit ? 'confirmed' : 'audited'), conflict_ids: m.billing_uncertain ? ['billing-' + p.id] : [],
        valid_from: null,
        valid_to: null
      };
      facts.push(Object.assign({ fact_key: 'pkg:' + p.id + ':billing_group', entity_type: 'package', entity_id: p.id, system: sys.id, field: 'billing_group', kind: 'billing' }, bMeta));
      m.billing = bMeta;
      const cMeta = { fact_type: factTypeOf(p, sys), source_type: 'admin-manual', source_ref: 'taxonomy-classifier:phase5', last_reviewed: generatedAt, confidence: 0.9, approval_status: 'Published', confirmation_status: 'audited', conflict_ids: [], valid_from: null, valid_to: null };
      facts.push(Object.assign({ fact_key: 'pkg:' + p.id + ':kb_category', entity_type: 'package', entity_id: p.id, system: sys.id, field: 'kb_category', kind: 'category' }, cMeta));
      m.category = cMeta;
      [['staff50_price_incl','staff'],['setup_incl','setup'],['deposit','deposit'],['deposit_egp','deposit'],['line_price_incl','line_price']].forEach(function (pair) {
        if (p[pair[0]] != null) facts.push(Object.assign({ fact_key: 'pkg:' + p.id + ':' + pair[0], entity_type: 'package', entity_id: p.id, system: sys.id, field: pair[0], kind: pair[1] }, baseMeta(p, sys, pair[1] === 'staff' ? 'staff' : pair[1])));
      });
      if (p.installments || p.installment) facts.push(Object.assign({ fact_key: 'pkg:' + p.id + ':installments', entity_type: 'package', entity_id: p.id, system: sys.id, field: 'installments', kind: 'installment' }, baseMeta(p, sys, 'installment')));
    });
    (sys.fees || []).forEach(function (f, i) {
      facts.push({ fact_key: 'fee:' + sys.id + ':' + i + ':amount', entity_type: 'fee', entity_id: sys.id + '#' + i, system: sys.id, field: 'amount', kind: 'fee', fact_type: factTypeOf({}, sys), source_type: 'pdf', source_ref: sys.source_pages && sys.source_pages.length ? 'source_page:' + sys.source_pages[0] : 'merged-v4', last_reviewed: '2026-12-05', confidence: 0.7, approval_status: 'Published', confirmation_status: 'audited', conflict_ids: [], valid_from: null, valid_to: null });
    });
    (sys.codes || []).forEach(function (c, i) {
      facts.push({ fact_key: 'code:' + sys.id + ':' + i + ':value', entity_type: 'code', entity_id: sys.id + '#' + i, system: sys.id, field: 'code', kind: 'code', fact_type: factTypeOf({}, sys), source_type: 'pdf', source_ref: sys.source_pages && sys.source_pages.length ? 'source_page:' + sys.source_pages[0] : 'merged-v4', last_reviewed: '2026-12-05', confidence: 0.7, approval_status: 'Published', confirmation_status: 'audited', conflict_ids: [], valid_from: null, valid_to: null });
    });
    (sys.procedures || []).forEach(function (pr, i) {
      facts.push({ fact_key: 'proc:' + sys.id + ':' + i, entity_type: 'procedure', entity_id: sys.id + '#' + i, system: sys.id, field: 'title', kind: 'procedure', fact_type: factTypeOf({}, sys), source_type: 'pdf', source_ref: sys.source_pages && sys.source_pages.length ? 'source_page:' + sys.source_pages[0] : 'merged-v4', last_reviewed: '2026-12-05', confidence: 0.7, approval_status: 'Published', confirmation_status: 'audited', conflict_ids: [], valid_from: null, valid_to: null });
    });
    (sys.conditions || []).forEach(function (cond, i) {
      facts.push({ fact_key: 'sys:' + sys.id + ':term:' + i, entity_type: 'term', entity_id: sys.id + '#' + i, system: sys.id, field: 'conditions', kind: 'term', fact_type: factTypeOf({}, sys), source_type: 'pdf', source_ref: sys.source_pages && sys.source_pages.length ? 'source_page:' + sys.source_pages[0] : 'merged-v4', last_reviewed: '2026-12-05', confidence: 0.7, approval_status: 'Published', confirmation_status: 'audited', conflict_ids: [], valid_from: null, valid_to: null });
    });
    /* Manual billing classification (Amr, 2026-12-10): one fact per system
       so the Knowledge Manager can set/confirm the system type too. */
    const sysGroups = {};
    (sys.packages || []).concat(sys.devices || []).forEach(function (p) { const g = billingByPkg[p.id]; if (g) sysGroups[g] = (sysGroups[g] || 0) + 1; });
    const sysUncertain = uncertainPkgs.some(function (u) { return u.sys && u.sys.id === sys.id; });
    facts.push({ fact_key: 'sys:' + sys.id + ':billing_group', entity_type: 'system', entity_id: sys.id, system: sys.id, field: 'billing_group', kind: 'billing-system', fact_type: factTypeOf({}, sys), source_type: 'pdf', source_ref: 'merged-v4', last_reviewed: '2026-12-05', confidence: sysUncertain ? 0.5 : 0.8, approval_status: 'Published', confirmation_status: sysUncertain ? 'needs_confirmation' : 'audited', conflict_ids: [], valid_from: null, valid_to: null, derived_group: ['card', 'bill', 'corp'].filter(function (g) { return sysGroups[g]; })[0] || null });
  });
  ((K.general || {}).fees || []).forEach(function (f, i) {
    facts.push({ fact_key: 'genfee:' + i + ':amount', entity_type: 'fee', entity_id: 'gen#' + i, system: null, field: 'amount', kind: 'fee', fact_type: 'current', source_type: 'pdf', source_ref: 'merged-v4', last_reviewed: '2026-12-05', confidence: 0.7, approval_status: 'Published', confirmation_status: 'audited', conflict_ids: [], valid_from: null, valid_to: null });
  });
  ((K.general || {}).codes || []).forEach(function (c, i) {
    facts.push({ fact_key: 'gencode:' + i + ':value', entity_type: 'code', entity_id: 'gen#' + i, system: null, field: 'code', kind: 'code', fact_type: 'current', source_type: 'pdf', source_ref: 'merged-v4', last_reviewed: '2026-12-05', confidence: 0.7, approval_status: 'Published', confirmation_status: 'audited', conflict_ids: [], valid_from: null, valid_to: null });
  });
  ((K.general || {}).procedures || []).forEach(function (pr, i) {
    facts.push({ fact_key: 'genproc:' + i, entity_type: 'procedure', entity_id: 'gen#' + i, system: null, field: 'title', kind: 'procedure', fact_type: 'current', source_type: 'pdf', source_ref: 'merged-v4', last_reviewed: '2026-12-05', confidence: 0.7, approval_status: 'Published', confirmation_status: 'audited', conflict_ids: [], valid_from: null, valid_to: null });
  });

  const metadata = {
    generated_at: generatedAt,
    kb_version_base: null,
    counts: {
      systems: (K.systems || []).length,
      packages: Object.keys(pkgMeta).length,
      facts: facts.length,
      billing_null_materialized: billingNull,
      billing_null_counts: billingCounts,
      billing_uncertain: uncertainPkgs.length,
      conflicts_total: canonical.length,
      conflicts_open: openConflicts.length,
      conflicts_resolved: canonical.length - openConflicts.length
    },
    packages: pkgMeta,
    systems: sysMeta,
    facts: facts
  };

  /* employee projection of the registry: no pages, no internal values,
     and no source-document provenance (Amr's rule) — internal registry
     texts may name the source PDF; the employee copy never does */
  function scrubProvenanceText(t) {
    if (typeof t !== 'string') return t;
    return t
      .replace(/ملخص All In One[^،؛.]*/g, 'ملخص بيانات الشركة المعتمد')
      .replace(/All In One[^،؛.]*/g, 'بيانات الشركة المعتمدة')
      .replace(/ملف PDF[^،؛.]*/g, 'بيانات الشركة المعتمدة')
      .replace(/الملف PDF[^،؛.]*/g, 'بيانات الشركة المعتمدة');
  }
  const employeeConflicts = canonical.map(function (c) {
    const out = { id: c.id, topic: scrubProvenanceText(c.topic), detail: scrubProvenanceText(c.detail), status: c.status };
    if (c.adopted) out.adopted = c.adopted;
    if (c.resolution) out.resolution = scrubProvenanceText(c.resolution);
    return out;
  });

  return {
    metadata: metadata,
    registry: registry,
    canonical: canonical,
    employeeConflicts: employeeConflicts,
    billingByPkg: billingByPkg,
    uncertainByPkg: uncertainPkgs.reduce(function (a, u) { a[u.p.id] = true; return a; }, {}),
    categoryByPkg: Object.keys(pkgMeta).reduce(function (a, id) { a[id] = { kb_category: pkgMeta[id].kb_category, kb_tags: pkgMeta[id].kb_tags, reviewed_at: (pkgMeta[id].price && pkgMeta[id].price.last_reviewed) || '2026-12-05' }; return a; }, {}),
    systemCategories: sysMeta,
    uncertainPkgs: uncertainPkgs
  };
}

function writeKbFiles(kbVersionBase) {
  const K = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8'));
  require('./official-overlay').applyOfficialOverlay(K);
  const built = buildKbMetadata(K);
  built.metadata.kb_version_base = kbVersionBase || built.metadata.kb_version_base;
  const registryDoc = {
    generated_at: built.metadata.generated_at,
    kb_version_base: built.metadata.kb_version_base,
    counts: { total: built.canonical.length, open: built.metadata.counts.conflicts_open, resolved: built.metadata.counts.conflicts_resolved, entries_including_duplicates: built.registry.length },
    conflicts: built.registry
  };
  fs.writeFileSync(path.join(ROOT, 'data/kb-metadata.json'), JSON.stringify(built.metadata, null, 1), 'utf8');
  fs.writeFileSync(path.join(ROOT, 'data/conflict-registry.json'), JSON.stringify(registryDoc, null, 1), 'utf8');
  /* M3 fix: conflicts.json is GENERATED from the registry — never hand-edited */
  fs.writeFileSync(path.join(ROOT, 'data/conflicts.json'), JSON.stringify(built.employeeConflicts, null, 1), 'utf8');
  /* server-only copy for the admin-gated /api/kb-meta */
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_kb-metadata.json'), JSON.stringify({ kb_version_base: built.metadata.kb_version_base, metadata: built.metadata, registry: registryDoc }), 'utf8');
  /* AI CORE 4.0 Phase د (additive): unified product schema artifacts.
     Emitted after the outputs above and never reads/writes them, so the
     kb-metadata outputs stay byte-stable (hash-proven in the Phase د
     report). Runtime wiring is deferred to the coordinator. */
  require('./build-product-schema').writeProductSchemaFiles();
  return built;
}

if (require.main === module) {
  const built = writeKbFiles(null);
  console.log('kb-metadata: ' + built.metadata.counts.facts + ' facts, ' + built.metadata.counts.packages + ' packages');
  console.log('billing materialized: ' + built.metadata.counts.billing_null_materialized + ' (card ' + built.metadata.counts.billing_null_counts.card + ' / bill ' + built.metadata.counts.billing_null_counts.bill + ' / corp ' + built.metadata.counts.billing_null_counts.corp + '), uncertain ' + built.metadata.counts.billing_uncertain);
  console.log('registry: ' + built.canonical.length + ' canonical conflicts (' + built.metadata.counts.conflicts_open + ' open)');
}

module.exports = { buildKbMetadata: buildKbMetadata, writeKbFiles: writeKbFiles };
