/* product-schema-test (AI CORE 4.0 Phase د): the unified product schema
   materialization is lossless and number-faithful — every raw field of
   every product/system/code/procedure/fee survives in `raw`, coverage
   counts match the Phase د design inventory exactly, capacity/price/
   billing/category derivations match the live store helpers product by
   product, no speed or price is invented (mobile speeds stay null,
   adsl_speed stays text, Gold/staff prices are never VAT-derived),
   period 'yearly' stays 'yearly' behind its explicit flag, the 46
   grandfather products all carry successors, GF Arabic aliases resolve,
   the two ID charset exceptions survive verbatim, and the additive
   build-kb-metadata wiring leaves its existing outputs byte-stable. */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'data/merged-v4.json');
const rawText = fs.readFileSync(SRC, 'utf8');
const K = JSON.parse(rawText);
/* mirror the build: weekly te.eg official overlay on the parsed copy */
require(path.join(ROOT, 'scripts/official-overlay')).applyOfficialOverlay(K);
const sha = crypto.createHash('sha256').update(rawText).digest('hex');

const PS = require(path.join(ROOT, 'scripts/product-schema'));
const schema = PS.buildSchema(K, { sourceSha256: sha });

/* live store helpers for parity (same load pattern as build-kb-metadata) */
global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
S.state.K = K;
S.refreshIndex();

let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra ? '— ' + extra : ''); } }
function eq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function byId(arr, key) { const m = {}; arr.forEach(x => { m[x[key]] = x; }); return m; }

const P = byId(schema.products, 'product_id');
const SYS = byId(schema.systems, 'system_id');
const srcProducts = [];
(K.systems || []).forEach(sys => {
  (sys.packages || []).forEach(p => srcProducts.push({ p: p, sys: sys, kind: 'package' }));
  (sys.devices || []).forEach(p => srcProducts.push({ p: p, sys: sys, kind: 'device' }));
});

/* ---------- source integrity ---------- */
t('merged-v4 SHA unchanged (48efd831…)', sha === '48efd8318ffe2d30824f9b320cb1f00f0250b4ddd67d0db0edce3e712df125d8', sha);
t('schema source sha recorded', schema.source.sha256 === sha);

/* ---------- counts (design §1.1) ---------- */
t('products 433', schema.products.length === 433, String(schema.products.length));
t('packages 422 + devices 11', schema.counts.packages === 422 && schema.counts.devices === 11, JSON.stringify(schema.counts));
t('systems 63', schema.systems.length === 63);
t('code rows 456', schema.codes.length === 456);
t('code unique strings 202', schema.coverage.code_unique_strings === 202);
t('procedures 102', schema.procedures.length === 102);
t('fees 51', schema.fees.length === 51);
t('forms 74', schema.forms.length === 74);
t('distinct product fields 128', schema.coverage.distinct_product_fields === 128, String(schema.coverage.distinct_product_fields));
t('17 systems without products', schema.coverage.systems_without_products.length === 17, schema.coverage.systems_without_products.join(','));
t('no-product system list matches design', eq(schema.coverage.systems_without_products.slice().sort(), ['child-parental-control', 'etit-tracking', 'foreigners-docs', 'fv-atp', 'fv-line-services', 'gen-service-contract', 'grandfather-control', 'migration-rules', 'mnp', 'mobile-line-lifecycle', 'mobile-marketing-calls', 'mobile-sim-services', 'mobile-vas', 'old-control-kix', 'system-12pt', 'we-pay', 'we-vouchers'].sort()));

/* ---------- lossless round-trip ---------- */
let losslessBad = 0;
srcProducts.forEach(({ p, sys, kind }) => {
  const sp = P[p.id];
  if (!sp || sp.system_id !== sys.id || sp.kind !== kind || !eq(sp.raw, p)) losslessBad++;
  else Object.keys(p).forEach(k => { if (!eq(sp.raw[k], p[k])) losslessBad++; });
});
t('every product raw deep-equals source record (433)', losslessBad === 0, 'bad=' + losslessBad);
let sysBad = 0;
(K.systems || []).forEach(sys => { const ss = SYS[sys.id]; if (!ss || !eq(ss.raw, sys)) sysBad++; });
t('every system raw deep-equals source record (63)', sysBad === 0, 'bad=' + sysBad);

const srcCodes = [];
(K.systems || []).forEach(sys => (sys.codes || []).forEach(c => srcCodes.push(c)));
((K.general || {}).codes || []).forEach(c => srcCodes.push(c));
t('every code raw present in order (456)', schema.codes.length === srcCodes.length && schema.codes.every((c, i) => eq(c.raw, srcCodes[i])));
const srcProcs = [];
(K.systems || []).forEach(sys => (sys.procedures || []).forEach(pr => srcProcs.push(pr)));
((K.general || {}).procedures || []).forEach(pr => srcProcs.push(pr));
t('every procedure raw present in order (102)', schema.procedures.length === srcProcs.length && schema.procedures.every((pr, i) => eq(pr.raw, srcProcs[i])));
const srcFees = [];
(K.systems || []).forEach(sys => (sys.fees || []).forEach(f => srcFees.push(f)));
((K.general || {}).fees || []).forEach(f => srcFees.push(f));
t('every fee raw present in order (51)', schema.fees.length === srcFees.length && schema.fees.every((f, i) => eq(f.raw, srcFees[i])));
t('code operation never guessed (Phase ه owns it)', schema.codes.every(c => c.operation === null && c.operation_status === 'pending-phase-e'));
t('minted code/procedure/fee ids unique', new Set(schema.codes.map(c => c.code_id)).size === 456 && new Set(schema.procedures.map(p => p.procedure_id)).size === 102 && new Set(schema.fees.map(f => f.fee_id)).size === 51);

/* price fingerprint from schema raw == design fingerprint (zero price change) */
const FP_FIELDS = ['price_incl', 'price_egp', 'price_excl', 'price_excl_monthly', 'price_incl_monthly', 'price_printed', 'price_excl_nominal', 'price_annual_excl', 'price_first_time_excl', 'staff50_price_incl', 'setup_incl', 'line_price_incl', 'deposit', 'deposit_egp', 'price_per_minute_piasters', 'price_per_sms_pt_excl', 'international_minute_egp', 'international_minute_egp_incl', 'internet_component_excl', 'voice_component_excl'];
const fpRows = schema.products.map(sp => [sp.product_id, ...FP_FIELDS.map(f => sp.raw[f] == null ? '' : String(sp.raw[f])), sp.raw.period == null ? '' : sp.raw.period].join('|')).sort();
const fp = crypto.createHash('sha256').update(fpRows.join('\n')).digest('hex');
t('price fingerprint matches design (8d02f854…)', fp === '8d02f8541a906f5e2c78dcaf319c007c1cc895db59452c8abee1fff46918b57a', fp);

/* ---------- capacity (design §1.3) ---------- */
let quotaBad = 0;
srcProducts.forEach(({ p }) => { if (P[p.id].capacity.headline_gb !== S.quotaGB(p)) quotaBad++; });
t('headline capacity == store.quotaGB for all 433', quotaBad === 0, 'bad=' + quotaBad);
t('capacity headline nonnull 269/433', schema.coverage.capacity_headline_nonnull === 269);
t('at most one headline entry per product', schema.products.every(p => p.capacity.entries.filter(e => e.is_headline).length <= 1));
t('every capacity entry raw_value preserved', schema.products.every(p => p.capacity.entries.every(e => eq(e.raw_value, p.raw[e.raw_field]))));
const life375 = P['life-375'];
t('life-375 total 220 = 200 main + 20 streaming', life375.capacity.headline_gb === 220 && life375.capacity.components.total.value === 220 && life375.capacity.components.main.value === 200 && life375.capacity.components.streaming.value === 20, JSON.stringify(life375.capacity.components));
const overlap = schema.products.filter(p => p.raw.quota_gb != null && p.raw.quota_mb != null);
t('quota_gb+quota_mb overlap == 11, all bizair-*', overlap.length === 11 && overlap.every(p => p.product_id.indexOf('bizair-') === 0), overlap.map(p => p.product_id).join(','));
t('overlap headline follows chain (quota_gb wins over quota_mb)', overlap.every(p => p.capacity.headline_field === 'quota_gb' && p.capacity.headline_gb === p.raw.quota_gb));
t('sonic quota_gb==total recorded as total-scope duplicate', P['sonic-gamerz'].capacity.entries.find(e => e.raw_field === 'quota_gb').scope === 'total' && P['sonic-gamerz'].capacity.components.main.value === 250);
t('MB-native 67', schema.coverage.mb_native === 67);

/* ---------- speed (design §1.4): nulls stay null, nothing invented ---------- */
t('speed_mbps nonnull 146', schema.coverage.speed_mbps_nonnull === 146);
const mobile = schema.products.filter(p => p.division_legacy === 'Mobile');
t('mobile 104 products, speed 0/104 → all null', mobile.length === 104 && mobile.every(p => p.speed.mbps === null));
t('mobile speed disclosure is honest (غير مسجلة)', mobile.every(p => p.speed.disclosure === 'غير مسجلة'));
t('no invented speeds: mbps always equals raw speed_mbps', schema.products.every(p => p.speed.mbps === (p.raw.speed_mbps == null ? null : p.raw.speed_mbps)));
const adsl = schema.products.filter(p => p.speed.raw_text != null);
t('adsl_speed textual ×10, mbps null, unit unconfirmed', adsl.length === 10 && adsl.every(p => p.speed.raw_text === 'UP TO 30 MB' && p.speed.mbps === null && p.speed.unit_confirmed === false && p.speed.qualifier === 'up_to_unconfirmed_unit'));
t('upload_mbps only where recorded (3)', schema.products.filter(p => p.speed.upload_mbps != null).length === 3);

/* ---------- price (design §1.5) ---------- */
t('price_incl field 368', schema.coverage.price_incl_field_nonnull === 368);
t('incl_effective (priceOf) 375', schema.coverage.price_incl_effective_nonnull === 375);
t('without incl-effective 58 = 41 excl-only (wider) + 17 none', schema.coverage.price_without_incl_effective === 58 && schema.coverage.price_excl_only_wider === 41 && schema.coverage.price_none === 17, JSON.stringify([schema.coverage.price_excl_only_wider, schema.coverage.price_none]));
t('price source_fields preserve every present price field', schema.products.every(p => PS.PRICE_FIELDS.every(f => !(f in p.raw) || eq(p.price.source_fields[f], p.raw[f]))));
t('stored incl/excl never overwritten by derivation', schema.products.every(p => p.price.incl === (p.raw.price_incl == null ? null : p.raw.price_incl) && p.price.excl === (p.raw.price_excl == null ? null : p.raw.price_excl)));
const gold = schema.products.filter(p => p.system_id === 'we-gold');
t('Gold 12 products, vat_derivation_allowed false for all', gold.length === 12 && gold.every(p => p.price.vat_derivation_allowed === false));
t('staff50 products (10) also derivation-forbidden', schema.products.filter(p => p.price.staff_incl != null).length === 10 && schema.products.filter(p => p.price.staff_incl != null).every(p => p.price.vat_derivation_allowed === false));
t('Gold 600 staff price 452.41 preserved verbatim', P['gold-home-600'].price.staff_incl === 452.41 && P['gold-standalone-600'].price.staff_incl === 452.41);
t('Gold Home 300 incl 383 (BSS-confirmed)', P['gold-home-300'].price.incl === 383);
let meBad = 0, derBad = 0;
srcProducts.forEach(({ p }) => {
  const b = S.priceBreakdown(p);
  if (P[p.id].price.monthly_equivalent !== b.monthly_equivalent) meBad++;
  const derivedIncl = b.derived_incl ? b.incl : null;
  if (P[p.id].price.incl_derived !== derivedIncl) derBad++;
});
t('monthly_equivalent == store.priceBreakdown for all 433', meBad === 0, 'bad=' + meBad);
t('incl derivation bookkeeping == priceBreakdown (non-Mobile only)', derBad === 0, 'bad=' + derBad);

/* ---------- period (design §1.6) ---------- */
const pv = schema.coverage.period_values;
t('period counts monthly 247 / annual 52 / quarterly 5 / once 24 / yearly 9 / blank 96', pv.monthly === 247 && pv.annual === 52 && pv.quarterly === 5 && pv.once === 24 && pv.yearly === 9 && pv['(null)'] === 96, JSON.stringify(pv));
const yearly = schema.products.filter(p => p.period.value === 'yearly');
t('yearly stays yearly on sms-y-0..8', yearly.length === 9 && yearly.every(p => /^sms-y-\d$/.test(p.product_id) && p.period.explicit === true && p.period.yearly_normalization_pending === true));
t('yearly monthlyEquivalent == metric contract (stored value agrees)', yearly.every(p => PS.monthlyEquivalent(p) === p.price.monthly_equivalent));
/* sms-y-* are Mobile excl-only (no incl, derivation blocked for Mobile),
   so the Phase ج yearly->annual mapping has no numeric effect on real
   data — null on both paths, exactly like priceBreakdown. The mapping
   mechanics are proven on a synthetic typed product instead of
   inventing an incl for sms-y. */
t('yearly sms-y products are excl-only Mobile (mapping numerically inert today)', yearly.every(p => p.price.incl_effective === null && p.price.excl_effective != null && PS.monthlyEquivalent(p) === null && PS.monthlyEquivalent(p, { treatYearlyAsAnnual: true }) === null));
const synthYearly = { division_legacy: 'FBB', period: { value: 'yearly' }, price: { incl_effective: 1200, excl_effective: null, vat_derivation_allowed: true } };
t('yearly mapping (Phase ج contract): yearly -> annual/12 = 100, flag is a no-op', PS.monthlyEquivalent(synthYearly) === 100 && PS.monthlyEquivalent(synthYearly, { treatYearlyAsAnnual: true }) === 100);
t('blank period: value null + explicit false (no silent monthly fact)', schema.products.filter(p => p.raw.period == null).every(p => p.period.value === null && p.period.explicit === false && p.period.display_period_current_behavior === 'monthly'));

/* ---------- billing + category (design §1.7/§1.8) ---------- */
t('billing explicit 274/433', schema.coverage.billing_explicit === 274);
t('billing uncertain == 42', schema.coverage.billing_uncertain === 42);
t('every uncertain billing carries evidence', schema.products.filter(p => p.billing.uncertain).every(p => typeof p.billing.evidence === 'string' && p.billing.evidence.length > 0 && p.billing.confidence === 'uncertain'));
t('billing groups card 207 / bill 123 / corp 103', schema.coverage.billing_groups.card === 207 && schema.coverage.billing_groups.bill === 123 && schema.coverage.billing_groups.corp === 103, JSON.stringify(schema.coverage.billing_groups));
let billBad = 0, catBad = 0;
srcProducts.forEach(({ p, sys }) => {
  const b = S.suggestGroupBasis(p, sys);
  const sp = P[p.id];
  if (sp.billing.group !== b.group || sp.billing.uncertain !== !!b.uncertain || sp.billing.evidence !== b.basis) billBad++;
  const c = S.suggestCategory(p, sys);
  if (sp.category !== c.category || !eq(sp.category_basis.tags, c.tags)) catBad++;
});
t('billing parity with store.suggestGroupBasis (433)', billBad === 0, 'bad=' + billBad);
t('category parity with store.suggestCategory (433)', catBad === 0, 'bad=' + catBad);
t('category_basis.branch recorded for every product', schema.products.every(p => typeof p.category_basis.branch === 'string' && p.category_basis.branch.length > 0));
const cats = schema.coverage.categories;
t('kb_category distribution matches design', cats.home === 163 && cats.mobile === 105 && cats.addons === 61 && cats.devices === 31 && cats.air === 23 && cats.landline === 15 && cats.gold === 12 && cats.international === 11 && cats.systems === 7 && cats.offers === 5 && !cats.wallet, JSON.stringify(cats));

/* ---------- grandfather (design §1.11) ---------- */
const gf = schema.products.filter(p => p.availability.status === 'grandfather');
t('grandfather products 46, all with successors', gf.length === 46 && gf.every(p => !!p.availability.successor_id));
const GF_SUCCESSORS = { telephonet: 'we-onehome', 'indigo-open': 'we-gold', 'indigo-cl': 'we-gold', 'indigo-plus': 'we-gold', 'indigo-home': 'we-onehome', 'new-kix': 'super-kix', 'old-kix': 'super-kix', 'old-control-kix': 'tazbeet-new', 'grandfather-control': 'tazbeet-new', 'tazbeet-old': 'tazbeet-new', ahlawy: 'super-kix', 'system-12pt': 'super-kix' };
t('12 GF systems with design successors', Object.keys(GF_SUCCESSORS).every(id => SYS[id] && SYS[id].availability.status === 'grandfather' && SYS[id].availability.successor_id === GF_SUCCESSORS[id]));
const lifeFmc = gf.filter(p => p.system_id === 'we-life');
t('6 Life FMC grandfather → same-system current tiers', lifeFmc.length === 6 && lifeFmc.every(p => p.availability.basis === 'product' && p.availability.successor_id === 'we-life' && p.availability.successor_basis === 'same-system-current-tiers'));
t('GF products by system match design (40 in GF systems)', gf.filter(p => p.availability.basis === 'system').length === 40);

/* ---------- customer type + validity: evidence only, never invented ---------- */
t('customer_type never defaults to consumer', schema.products.every(p => p.customer_type.value !== 'consumer'));
t('customer_type business carries evidence', schema.products.filter(p => p.customer_type.value === 'business').every(p => !!p.customer_type.evidence));
t('customer_type business == corp-group evidence set', schema.products.filter(p => p.customer_type.value === 'business').length === schema.products.filter(p => p.billing.group === 'corp').length);
const withValidity = schema.products.filter(p => p.validity.raw != null || p.validity.validity_days != null);
t('validity recorded on 18 products, all with documented duration', withValidity.length === 18 && withValidity.every(p => p.validity.duration && typeof p.validity.duration.value === 'number'));
t('validity spot-checks (24 ساعة / 28 يوم / شهرية)', P['nitro-extra-stream-daily'].validity.duration.value === 24 && P['club-control-32'].validity.duration.value === 28 && P['roam-ksa-uae-m150'].validity.duration.unit === 'months');

/* ---------- aliases (deliverable 2) ---------- */
function resolvesTo(text, type, id) { return PS.resolveAlias(schema, text).some(e => e.target_type === type && e.target_id === id); }
t('alias تيليفونت → telephonet', resolvesTo('تيليفونت', 'system', 'telephonet'));
t('alias تليفونت → telephonet', resolvesTo('تليفونت', 'system', 'telephonet'));
t('alias انديجو بلس → indigo-plus', resolvesTo('انديجو بلس', 'system', 'indigo-plus'));
t('alias انديجو اوبن → indigo-open', resolvesTo('انديجو اوبن', 'system', 'indigo-open'));
t('alias انديجو سي ال → indigo-cl', resolvesTo('انديجو سي ال', 'system', 'indigo-cl'));
t('alias انديجو هوم → indigo-home', resolvesTo('انديجو هوم', 'system', 'indigo-home'));
t('alias تظبيط القديم → tazbeet-old', resolvesTo('تظبيط القديم', 'system', 'tazbeet-old'));
t('alias كنترول القديم → old-control-kix', resolvesTo('كنترول القديم', 'system', 'old-control-kix'));
t('alias كنترول الجد → grandfather-control', resolvesTo('كنترول الجد', 'system', 'grandfather-control'));
t('alias كيكس القديم → old-kix (not super-kix)', resolvesTo('كيكس القديم', 'system', 'old-kix') && !resolvesTo('كيكس القديم', 'system', 'super-kix'));
t('alias 12 قرش → system-12pt', resolvesTo('12 قرش', 'system', 'system-12pt'));
t('bare انديجو stays an ambiguous group of 4, never one system', (() => { const r = PS.resolveAlias(schema, 'انديجو'); const groups = r.filter(e => e.target_type === 'system-group'); const singles = r.filter(e => e.target_type === 'system'); return groups.length === 1 && singles.length === 0 && eq(groups[0].candidates, ['indigo-open', 'indigo-cl', 'indigo-plus', 'indigo-home']); })());
t('system official names resolve (name_ar head + name_en)', resolvesTo('تليفونت — إنترنت وصوت', 'system', 'telephonet') && resolvesTo('Telephonet', 'system', 'telephonet') && resolvesTo('نظام 12 قرش', 'system', 'system-12pt'));
t('synonyms concepts preserved 51 keys / 209 aliases', schema.coverage.synonyms_keys === 51 && schema.coverage.synonyms_aliases === 209 && eq(schema.aliases.concepts, K.synonyms));
t('product name alias resolves', resolvesTo('WE Life 375', 'product', 'life-375'));
t('alias normalization folds hamza/ة (تليفونت variants)', PS.normalizeAlias('تيليفونت') === 'تيليفونت' && PS.normalizeAlias('المحفظة') === 'المحفظه');

/* ---------- IDs ---------- */
t('product ids unique 433, system ids unique 63', new Set(schema.products.map(p => p.product_id)).size === 433 && new Set(schema.systems.map(s => s.system_id)).size === 63);
t('ID charset exceptions exactly the two documented, verbatim', eq(schema.coverage.id_charset_exceptions.slice().sort(), ['agda3-22.5', 'onehome-max+-1500'].sort()) && !!P['onehome-max+-1500'] && !!P['agda3-22.5']);
t('all other product ids match charset', schema.products.filter(p => PS.ID_CHARSET_EXCEPTIONS.indexOf(p.product_id) === -1).every(p => PS.ID_CHARSET.test(p.product_id)));

/* ---------- determinism + on-disk artifacts ---------- */
const schema2 = PS.buildSchema(K, { sourceSha256: sha });
t('buildSchema deterministic (identical JSON on rebuild)', JSON.stringify(schema) === JSON.stringify(schema2));
const disk = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/product-schema.json'), 'utf8'));
const diskApi = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel-site/api/_product-schema.json'), 'utf8'));
t('data/product-schema.json == fresh build', JSON.stringify(disk) === JSON.stringify(schema));
t('api/_product-schema.json == data copy', JSON.stringify(diskApi) === JSON.stringify(disk));

/* ---------- additive wiring: kb-metadata outputs byte-stable ---------- */
const META_FILES = ['data/kb-metadata.json', 'data/conflict-registry.json', 'data/conflicts.json', 'vercel-site/api/_kb-metadata.json'];
function fileHashes() { const h = {}; META_FILES.forEach(f => { h[f] = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, f))).digest('hex'); }); return h; }
const before = fileHashes();
const kbVersionBase = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/kb-metadata.json'), 'utf8')).kb_version_base;
require(path.join(ROOT, 'scripts/build-kb-metadata')).writeKbFiles(kbVersionBase);
const after = fileHashes();
t('build-kb-metadata outputs byte-stable after Phase د wiring', eq(before, after), JSON.stringify({ before: before, after: after }));
t('merged-v4 still untouched after wiring run', crypto.createHash('sha256').update(fs.readFileSync(SRC)).digest('hex') === sha);

console.log('product-schema-test: ' + pass + '/' + (pass + fail) + (fail ? ' — FAILURES ABOVE' : ' PASS'));
process.exit(fail ? 1 : 0);
