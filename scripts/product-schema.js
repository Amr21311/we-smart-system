/* WE Sales Hub — AI CORE 4.0 Phase د: unified product schema materialization.
   Pure, deterministic transformation of the KB (data/merged-v4.json, never
   mutated) into typed entities: systems, products (packages + devices),
   codes, procedures, fees, forms, concept synonyms and an alias registry.

   Contracts (PHASE-D-DESIGN-20261210.md + Amr decisions 2026-12-10):
   - Lossless: every entity carries `raw`, a deep clone of its original
     record. No source field is dropped, renamed or re-valued.
   - Explicit nulls: unknown typed values are null, never defaults.
     No guessed speeds/prices: mobile speed stays null (0/104 recorded),
     textual adsl_speed "UP TO 30 MB" is preserved as raw_text with
     mbps:null until the unit is confirmed.
   - Prices are copied, never recomputed. Gold / staff50 prices carry
     vat_derivation_allowed:false (Amr's table is ground truth; the 14%
     derivation must never touch them). Derivation metadata mirrors the
     current priceBreakdown behavior for other products and is recorded,
     not applied to the stored incl/excl values.
   - Period 'yearly' stays 'yearly' as a stored value. The
     monthlyEquivalent helper delegates to the Phase ج metric contract
     (scripts/metric-core-source.js) — ONE derivation everywhere:
     yearly maps to annual for the monthly equivalent only (documented
     mapping, numerically inert today: all 9 yearly products are
     excl-only Mobile), and 'once' has NO monthly equivalent (null —
     a one-time price is never a monthly price; its 12-month cost
     lives in the breakdown's twelve_month_total).
   - Billing/category materialization replicates store.js
     suggestGroupBasis/suggestCategory exactly (evidence strings kept);
     tests/product-schema-test.js proves product-by-product parity with
     the live store helpers. opts.classifyBilling / opts.classifyCategory
     may inject the store helpers instead.
   - Product/system IDs are preserved verbatim, including the two
     charset exceptions (onehome-max+-1500, agda3-22.5).
   - Code operation classification is Phase ه scope: operation stays
     null here (operation_status:'pending-phase-e'), never guessed.
   Build wiring lives in scripts/build-product-schema.js (standalone;
   build.js wiring is the coordinator's, after round-2 lands). */
'use strict';
const crypto = require('crypto');
/* Phase ج seam: monthly equivalents come from the ONE metric contract,
   never from a second local derivation (coordinator reconciliation
   2026-12-10). */
const MetricCore = require('./metric-core-source.js');

const SCHEMA_VERSION = 'product-schema-1';
const VAT_RATE = 0.14;
const ID_CHARSET = /^[a-z0-9][a-z0-9-]*$/;
const ID_CHARSET_EXCEPTIONS = ['onehome-max+-1500', 'agda3-22.5'];

/* headline capacity chain — identical priority to store.quotaGB */
const QUOTA_CHAIN = ['quota_total_gb', 'quota_gb', 'home_internet_super_gb', 'home_internet_gb', 'quota_mb', 'mobile_internet_gb', 'mobile_internet_mb', 'adsl_gb'];

/* capacity field map: raw_field -> {unit, scope, qualifier}
   (43 candidate fields inventoried in the Phase د design §1.3) */
const CAPACITY_FIELD_MAP = {
  quota_total_gb: { unit: 'GB', scope: 'total', qualifier: 'exact' },
  quota_gb: { unit: 'GB', scope: 'total', qualifier: 'exact' },
  home_internet_super_gb: { unit: 'GB', scope: 'home', qualifier: 'exact' },
  home_internet_gb: { unit: 'GB', scope: 'home', qualifier: 'exact' },
  quota_mb: { unit: 'MB', scope: 'total', qualifier: 'exact' },
  mobile_internet_gb: { unit: 'GB', scope: 'mobile', qualifier: 'exact' },
  mobile_internet_mb: { unit: 'MB', scope: 'mobile', qualifier: 'exact' },
  adsl_gb: { unit: 'GB', scope: 'home', qualifier: 'exact' },
  quota_total_max_gb: { unit: 'GB', scope: 'total', qualifier: 'max' },
  quota_main_gb: { unit: 'GB', scope: 'main', qualifier: 'exact' },
  quota_gaming_gb: { unit: 'GB', scope: 'gaming', qualifier: 'exact' },
  quota_gaming_max_gb: { unit: 'GB', scope: 'gaming', qualifier: 'max' },
  quota_streaming_gb: { unit: 'GB', scope: 'streaming', qualifier: 'exact' },
  quota_streaming_max_gb: { unit: 'GB', scope: 'streaming', qualifier: 'max' },
  quota_bonus_max_gb: { unit: 'GB', scope: 'bonus', qualifier: 'max' },
  quota_sms: { unit: 'sms', scope: 'sms', qualifier: 'exact' },
  quota_split: { unit: null, scope: 'split', qualifier: null },
  home_internet_night_gb: { unit: 'GB', scope: 'night', qualifier: 'exact' },
  roaming_internet_gb: { unit: 'GB', scope: 'roaming', qualifier: 'exact' },
  we_air_quota_gb: { unit: 'GB', scope: 'home', qualifier: 'exact' },
  streaming_rg_gb: { unit: 'GB', scope: 'streaming', qualifier: 'exact' },
  mobile_internet: { unit: null, scope: 'mobile', qualifier: null },
  voice_minutes: { unit: 'minutes', scope: 'voice', qualifier: 'exact' },
  minutes_local_gov: { unit: 'minutes', scope: 'voice', qualifier: 'exact' },
  minutes_local: { unit: 'minutes', scope: 'voice', qualifier: 'exact' },
  minutes_we_mobile: { unit: 'minutes', scope: 'voice', qualifier: 'exact' },
  minutes_other_mobile: { unit: 'minutes', scope: 'voice', qualifier: 'exact' },
  minutes_gov: { unit: 'minutes', scope: 'voice', qualifier: 'exact' },
  minutes_free: { unit: 'minutes', scope: 'voice', qualifier: 'exact' },
  local_minutes_and_sms: { unit: 'minutes', scope: 'voice', qualifier: 'exact' },
  units: { unit: 'units', scope: 'voice', qualifier: 'exact' },
  base_minutes_normal: { unit: 'minutes', scope: 'voice', qualifier: 'exact' },
  base_minutes_total: { unit: 'minutes', scope: 'voice', qualifier: 'exact' },
  base_minutes_unit_based: { unit: 'minutes', scope: 'voice', qualifier: 'exact' },
  company_minutes: { unit: 'minutes', scope: 'voice', qualifier: 'exact' },
  group_minutes: { unit: 'minutes', scope: 'voice', qualifier: 'exact' },
  international_minutes: { unit: 'minutes', scope: 'voice', qualifier: 'exact' },
  out_of_bundle_mb: { unit: 'MB', scope: 'out_of_bundle', qualifier: null },
  out_mb_rate: { unit: null, scope: 'out_of_bundle', qualifier: null },
  consumption_rate: { unit: null, scope: 'rate', qualifier: null },
  speed_mbps: { unit: 'Mbps', scope: 'speed', qualifier: 'exact' },
  upload_mbps: { unit: 'Mbps', scope: 'speed', qualifier: 'exact' },
  adsl_speed: { unit: null, scope: 'speed', qualifier: 'up_to_unconfirmed_unit' },
  technology: { unit: null, scope: 'speed', qualifier: null }
};
const VOICE_FIELDS = ['voice_minutes', 'minutes_local_gov', 'minutes_local', 'minutes_we_mobile', 'minutes_other_mobile', 'minutes_gov', 'minutes_free', 'local_minutes_and_sms', 'units', 'base_minutes_normal', 'base_minutes_total', 'base_minutes_unit_based', 'company_minutes', 'group_minutes', 'international_minutes'];
const PRICE_FIELDS = ['price_incl', 'price_egp', 'price_excl', 'price_excl_monthly', 'price_incl_monthly', 'price_printed', 'price_excl_nominal', 'price_annual_excl', 'price_first_time_excl', 'staff50_price_incl', 'setup_incl', 'line_price_incl', 'deposit', 'deposit_egp', 'price_per_minute_piasters', 'price_per_sms_pt_excl', 'international_minute_egp', 'international_minute_egp_incl', 'internet_component_excl', 'voice_component_excl', 'official', 'price_confirmed'];
const PERIOD_VALUES = ['monthly', 'annual', 'quarterly', 'once', 'yearly'];

/* validity duration table — only exact documented conversions; anything
   else keeps duration:null with the raw text preserved */
const VALIDITY_TABLE = {
  '24 ساعة': { value: 24, unit: 'hours' },
  '7 أيام': { value: 7, unit: 'days' },
  '28 يوم': { value: 28, unit: 'days' },
  'شهر': { value: 1, unit: 'months' },
  '6 أشهر': { value: 6, unit: 'months' },
  '12 شهرًا': { value: 12, unit: 'months' },
  'يومية': { value: 1, unit: 'days' },
  'أسبوعية': { value: 7, unit: 'days' },
  'شهرية': { value: 1, unit: 'months' }
};

const SERVICE_LINE_BY_DIVISION = { Mobile: 'mobile', FBB: 'fixed-broadband', FV: 'fixed-voice', GEN: 'general' };
const SERVICE_LINES = [
  { id: 'mobile', name_ar: 'الموبايل', name_en: 'Mobile' },
  { id: 'fixed-broadband', name_ar: 'الإنترنت الأرضي', name_en: 'Fixed Broadband' },
  { id: 'fixed-voice', name_ar: 'الخط الأرضي (صوت)', name_en: 'Fixed Voice' },
  { id: 'wallet', name_ar: 'المحفظة', name_en: 'Wallet' },
  { id: 'general', name_ar: 'عام', name_en: 'General' }
];

function isNull(v) { return v === null || v === undefined; }
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
function round2(n) { return Math.round(n * 100) / 100; }

/* ---------- raw derivations mirroring store.js (no overrides) ---------- */
function priceOfRaw(p) { return !isNull(p.price_incl) ? p.price_incl : (!isNull(p.price_egp) ? p.price_egp : null); }
function priceExclOfRaw(p) { return !isNull(p.price_excl) ? p.price_excl : (!isNull(p.price_excl_monthly) ? p.price_excl_monthly : null); }
function quotaGBRaw(p) {
  if (!isNull(p.quota_total_gb)) return p.quota_total_gb;
  if (!isNull(p.quota_gb)) return p.quota_gb;
  if (!isNull(p.home_internet_super_gb)) return p.home_internet_super_gb;
  if (!isNull(p.home_internet_gb)) return p.home_internet_gb;
  if (!isNull(p.quota_mb)) return p.quota_mb / 1024;
  if (!isNull(p.mobile_internet_gb)) return p.mobile_internet_gb;
  if (!isNull(p.mobile_internet_mb)) return p.mobile_internet_mb / 1024;
  if (!isNull(p.adsl_gb)) return p.adsl_gb;
  return null;
}
function headlineFieldOf(p) {
  for (const f of QUOTA_CHAIN) if (!isNull(p[f])) return f;
  return null;
}
function isMBNativeRaw(p) { return !isNull(p.quota_mb) || !isNull(p.mobile_internet_mb); }

/* ---------- classifiers: exact replication of store.js ---------- */
const CORP_NAME_RX = /business|enterprise|corporate|etit|شركات|تجاري/i;
const CORP_PHRASE_RX = /للشركات|للتجاري|موجهة أساساً للتجاري|العميل التجاري|الخط الأرضي التجاري|للمؤسسات|المكالمات التسويقية/;
function systemCorporate(sys) {
  if (!sys) return false;
  if (CORP_NAME_RX.test((sys.name_en || '') + ' ' + (sys.name_ar || ''))) return true;
  return CORP_PHRASE_RX.test(sys.description || '');
}
function divisionDefaultGroup(div) { return (div === 'FV' || div === 'GEN') ? 'bill' : 'card'; }

function classifyBilling(p, sys) {
  const e = p;
  if (e.category === 'business-mobile' || e.category === 'wireless-business' || e.category === 'bundle-business')
    return { group: 'corp', basis: 'تصنيف البيانات: ' + e.category };
  if (e.family && /business|enterprise/i.test(e.family))
    return { group: 'corp', basis: 'عائلة الباقة: ' + e.family };
  if (e.name && /corporate/i.test(e.name))
    return { group: 'corp', basis: 'اسم الباقة Corporate' };
  if (systemCorporate(sys))
    return { group: 'corp', basis: 'نظام شركات في البيانات (الاسم/الوصف)' };
  if (e.billing === 'prepaid') return { group: 'card', basis: 'billing=prepaid في البيانات' };
  if (e.billing === 'postpaid') return { group: 'bill', basis: 'billing=postpaid في البيانات' };
  if (e.billing === 'prepaid/postpaid add-on')
    return { group: 'bill', basis: 'إضافة للفئتين (كارت وفاتورة) — تُحسب فاتورة', uncertain: true };
  if (e.billing === 'cash' || e.billing === 'cash/installment')
    return { group: 'bill', basis: 'جهاز كاش/تقسيط على الفاتورة', uncertain: true };
  if (e.category === 'mobile-prepaid' || e.category === 'recharge' || e.category === 'mobile-data')
    return { group: 'card', basis: 'تصنيف البيانات: ' + e.category };
  if (e.category === 'device')
    return { group: 'bill', basis: 'جهاز يُباع/يُقسّط مع الاشتراك', uncertain: true };
  if (e.category === 'addon' && sys) {
    let pre = 0, post = 0;
    (sys.packages || []).forEach(q => { if (q.billing === 'prepaid') pre++; else if (q.billing === 'postpaid') post++; });
    if (pre > post) return { group: 'card', basis: 'إضافة تتبع نظامها (أغلبية كارت)' };
    if (post > pre) return { group: 'bill', basis: 'إضافة تتبع نظامها (أغلبية فاتورة)' };
  }
  if (e.family && /nitro/i.test(e.family)) return { group: 'card', basis: 'عائلة Nitro (كارت في البيانات)' };
  if (e.family && /onehome/i.test(e.family)) return { group: 'card', basis: 'عائلة WE OneHome (كارت في البيانات)' };
  if (e.family && /sonic/i.test(e.family)) return { group: 'card', basis: 'عائلة WE Sonic (كارت في البيانات)' };
  if (sys && sys.id === 'we-mix')
    return { group: 'bill', basis: 'باقة مجموعة شاملة بسعة مشتركة واشتراك شهري واحد — لا إشارة كارت في البيانات', uncertain: true };
  if (sys && /nitro|mifi|recharge/i.test(sys.id))
    return { group: 'card', basis: 'نظام Nitro/MiFi/شحن (سياق كارت في البيانات)' };
  if (sys && /شحن|لخطوط الكارت/.test((sys.name_ar || '') + ' ' + (sys.description || '')))
    return { group: 'card', basis: 'خدمة شحن لخطوط الكارت (وصف النظام)' };
  if (sys && /آجل الدفع/.test(sys.description || ''))
    return { group: 'bill', basis: 'تعاقد آجل الدفع (وصف النظام)' };
  if (sys && sys.id === 'we-vouchers')
    return { group: 'card', basis: 'قسائم مدفوعة مقدمًا', uncertain: true };
  if (sys && /^indigo-/.test(sys.id))
    return { group: 'bill', basis: 'نظام فاتورة (وصف النظام في البيانات)' };
  if (sys && (sys.id === 'fv-international' || sys.id === 'fv-marketing-calls'))
    return { group: 'corp', basis: 'خدمة خط أرضي تجاري/تسويقي (وصف النظام)' };
  if (sys && sys.id === 'email-accounts')
    return { group: 'corp', basis: 'حسابات بريد للشركات (وصف النظام)' };
  if (sys && (sys.id === 'nitro-x' || sys.id === 'nitro-extra'))
    return { group: 'card', basis: 'إضافات فوق باقات Nitro الأساسية (كارت في البيانات)' };
  if (sys && sys.id === 'we-mix-plus')
    return { group: 'bill', basis: 'باقة مجموعة شاملة باشتراك شهري واحد — لا إشارة كارت في البيانات', uncertain: true };
  if (sys && sys.id === 'roaming')
    return { group: 'bill', basis: 'تجوال لخطوط Open وControl — يتبع نوع خط العميل (فاتورة/كارت)', uncertain: true };
  if (sys && sys.id === 'mifi-devices')
    return { group: 'bill', basis: 'أجهزة MiFi بتقسيط على الاشتراك', uncertain: true };
  if (sys && sys.division === 'FV')
    return { group: 'bill', basis: 'خدمات خط أرضي بفوترة شهرية (قسم FV)' };
  if (sys) {
    let pre = 0, post = 0;
    (sys.packages || []).forEach(q => { if (q.billing === 'prepaid') pre++; else if (q.billing === 'postpaid') post++; });
    if (pre >= 3 && pre >= post * 4) return { group: 'card', basis: 'أغلبية باقات النظام كارت في البيانات (' + pre + ' كارت)' };
    if (post >= 3 && post >= pre * 4) return { group: 'bill', basis: 'أغلبية باقات النظام فاتورة في البيانات (' + post + ' فاتورة)' };
  }
  const div = sys ? sys.division : null;
  return { group: divisionDefaultGroup(div), basis: 'افتراضي القسم (' + (div || '؟') + ') — لا إشارة مباشرة في البيانات', uncertain: true };
}

/* suggestCategory replication with the fired branch recorded
   (category_basis) instead of the design's proxy measurement */
function classifyCategory(p, sys) {
  const e = p; const sid = sys ? sys.id : ''; const cat = e.category || '';
  const tags = [];
  function done(primary, extra, branch) {
    (extra || []).forEach(t => { if (t && t !== primary && tags.indexOf(t) === -1) tags.push(t); });
    return { category: primary, tags: tags, branch: branch };
  }
  if (cat === 'device' || /^(dev-|cpe-|mifi-|wingle-|dex-)/.test(e.id || '') || sid === 'routers-cpe' || sid === 'mifi-devices' || sid === 'dex-cordless-d1005')
    return done('devices', [sid === 'we-air' ? 'air' : sid === 'we-business-air' ? 'air' : null], 'device-rule');
  if (sid === 'we-pay') return done('wallet', null, 'system:we-pay');
  if (sid === 'we-gold') return done('gold', ['mobile', 'home'], 'system:we-gold');
  if (sid === 'we-air' || sid === 'we-business-air') return done(cat === 'addon' ? 'addons' : 'air', ['air'], 'system:we-air');
  if (cat === 'wireless-internet' || cat === 'wireless-business') return done('air', null, 'raw-category:wireless');
  if (sid === 'we-mix-plus') return done('home', ['air', 'mobile'], 'system:we-mix-plus');
  if (sid === 'we-mix') return done('mobile', ['home', 'air'], 'system:we-mix');
  if (sid === 'roaming' || sid === 'fv-international' || /international|دولي/.test((e.name || '') + ' ' + sid))
    return done('international', [sys && sys.division === 'FV' ? 'landline' : 'mobile'], 'international-rule');
  if (cat === 'addon' || sid === 'internet-addons' || sid === 'nitro-extra' || sid === 'we-extra-addons' || sid === 'we-extra-minutes' || sid === 'fv-features' || sid === 'fv-marketing-calls' || /add-?on/i.test(e.name || ''))
    return done('addons', [sys && sys.division === 'FV' ? 'landline' : sys && sys.division === 'Mobile' ? 'mobile' : 'home'], 'addon-rule');
  if (sid === 'we-ardy-home' || sid === 'we-ardy-business') return done('landline', null, 'system:we-ardy');
  if (['indigo-open', 'indigo-cl', 'indigo-plus', 'new-kix', 'old-kix', 'ahlawy', 'system-12pt', 'tazbeet-old', 'old-control-kix', 'grandfather-control'].indexOf(sid) !== -1)
    return done('mobile', null, 'gf-mobile-system-list');
  if (sid === 'indigo-home') return done('home', ['landline'], 'system:indigo-home');
  if (sid === 'agda3-shahna' || sid === 'we-vouchers' || cat === 'recharge') return done('offers', ['mobile'], 'offers-rule');
  if (/sa7el|ساحل/.test((e.id || '') + ' ' + (e.name || ''))) return done(e.period === 'annual' ? 'home' : 'offers', ['home', 'offers'], 'sa7el-rule');
  if (['we-space', 'we-sonic', 'we-life', 'we-onehome', 'onehome-enterprise', 'telephonet', 'indigo-home'].indexOf(sid) !== -1)
    return done('home', [e.landline_included || e.we_ardy || sid === 'we-onehome' || sid === 'we-life' ? 'landline' : null], 'home-system-list');
  if (cat === 'home-internet' || cat === 'bundle-home' || cat === 'bundle-business') return done('home', ['landline'], 'raw-category:home');
  if (sid === 'mobile-egypt') return done('mobile', ['international'], 'system:mobile-egypt');
  if (['recharge-services', 'business-sms', 'email-accounts', 'etit-tracking', 'child-parental-control', 'mobile-vas', 'sim-services', 'mnp', 'mobile-line-lifecycle', 'migration-rules', 'mobile-marketing-calls', 'fv-line-services', 'fv-atp', 'foreigners-docs', 'general-service-contract'].indexOf(sid) !== -1)
    return done('systems', [sys && sys.division === 'FV' ? 'landline' : 'mobile'], 'systems-system-list');
  if (sys && sys.division === 'Mobile') return done('mobile', null, 'division-default:Mobile');
  if (sys && sys.division === 'FBB') return done('home', null, 'division-default:FBB');
  if (sys && sys.division === 'FV') return done('landline', null, 'division-default:FV');
  return done('systems', null, 'division-default:other');
}

function systemCategoryOf(sys, classifyCat) {
  if (!sys) return 'systems';
  const pkgs = (sys.packages || []).concat(sys.devices || []);
  if (pkgs.length) return classifyCat(pkgs[0], sys).category;
  if (sys.id === 'we-pay') return 'wallet';
  if (sys.id === 'we-gold') return 'gold';
  if (sys.id === 'we-air' || sys.id === 'we-business-air') return 'air';
  return sys.division === 'Mobile' ? 'mobile' : sys.division === 'FBB' ? 'home' : sys.division === 'FV' ? 'landline' : 'systems';
}

function serviceLineOf(sys) {
  if (!sys) return 'general';
  if (sys.id === 'we-pay') return 'wallet';
  if (sys.division === 'GF') return SERVICE_LINE_BY_DIVISION[sys.division_orig] || 'general';
  return SERVICE_LINE_BY_DIVISION[sys.division] || 'general';
}

/* ---------- monthly equivalent: the Phase ج metric contract ----------
   Delegates to MetricCore.monthlyEquivalentIncl so the schema, the
   store breakdown and every ranking path derive the same number by
   construction. Contract semantics: annual/12, quarterly/3,
   yearly->annual (documented mapping, monthly-equivalent only),
   missing period = monthly, 'once' = null (no monthly equivalent),
   excl-only Mobile/Gold never derives an incl. price.
   opts.treatYearlyAsAnnual is accepted for API compatibility and is
   now a no-op (the mapping is unconditional in the contract). */
function monthlyEquivalent(product, opts) {
  opts = opts || {};
  if (!product || !product.price) return null;
  const pkg = product.raw ? product.raw : {
    period: product.period ? product.period.value : null,
    price_incl: product.price.incl_effective,
    price_excl: product.price.excl_effective,
    staff50_price_incl: product.price.staff_incl
  };
  const sys = { id: product.system_id || null, division: product.division_legacy || null };
  return MetricCore.monthlyEquivalentIncl(pkg, sys, VAT_RATE);
}

/* ---------- alias normalization (same rules as query-core) ---------- */
function normalizeAlias(s) {
  if (s == null) return '';
  s = String(s);
  s = s.replace(/[\u064B-\u0652\u0670]/g, '');
  s = s.replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660));
  s = s.replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0));
  s = s.replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي');
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

/* Arabic system spellings carried by the live query core (Phase أ
   SYS_HINTS in scripts/query-core-source.js) — production aliases,
   recorded here with their source instead of being re-invented. */
const SYS_SPELLINGS = [
  ['وان هوم انتربرايز', 'onehome-enterprise'], ['onehome enterprise', 'onehome-enterprise'],
  ['وان هوم', 'we-onehome'], ['ون هوم', 'we-onehome'], ['one home', 'we-onehome'], ['onehome', 'we-onehome'],
  ['جولد', 'we-gold'], ['دهبي', 'we-gold'], ['ذهبي', 'we-gold'], ['gold', 'we-gold'],
  ['سبيس', 'we-space'], ['space', 'we-space'], ['ساحل', 'we-space'], ['sa7el', 'we-space'],
  ['لايف', 'we-life'], ['life', 'we-life'],
  ['انترنت شركات', 'we-business-internet'], ['business internet', 'we-business-internet'],
  ['نيترو اكسترا', 'nitro-extra'], ['nitro extra', 'nitro-extra'],
  ['نيترو اكس', 'nitro-x'], ['nitro x', 'nitro-x'],
  ['نيترو', 'nitro'], ['nitro', 'nitro'],
  ['سونيك', 'we-sonic'], ['سونك', 'we-sonic'], ['sonic', 'we-sonic'],
  ['كلوب', 'we-club'], ['club', 'we-club'],
  ['ميكس بلس', 'we-mix-plus'], ['mix plus', 'we-mix-plus'],
  ['ميكس', 'we-mix'], ['mix', 'we-mix'],
  ['ميفي', 'mifi-devices'], ['mifi', 'mifi-devices'],
  ['انديجو اوبن', 'indigo-open'], ['indigo open', 'indigo-open'],
  ['انديجو بلس', 'indigo-plus'], ['indigo plus', 'indigo-plus'],
  ['انديجو سي ال', 'indigo-cl'], ['indigo cl', 'indigo-cl'],
  ['انديجو هوم', 'indigo-home'], ['indigo home', 'indigo-home'], ['indigo adsl', 'indigo-home'],
  ['business air', 'we-business-air'], ['هوائي الشركات', 'we-business-air'], ['اير شركات', 'we-business-air'],
  ['اير', 'we-air'], ['هواي', 'we-air'], ['air', 'we-air'],
  ['تجوال', 'roaming'],
  ['اهلاوي', 'ahlawy'], ['ahlawy', 'ahlawy'],
  ['كيكس القديم', 'old-kix'], ['كيكس قديم', 'old-kix'], ['اولد كيكس', 'old-kix'], ['old kix', 'old-kix'],
  ['كيكس الجديد', 'new-kix'], ['كيكس جديد', 'new-kix'], ['نيو كيكس', 'new-kix'], ['new kix', 'new-kix'],
  ['جراندفاذر كنترول', 'grandfather-control'], ['grandfather control', 'grandfather-control'], ['كنترول الجد', 'grandfather-control'],
  ['اولد كنترول', 'old-control-kix'], ['old control', 'old-control-kix'], ['كنترول القديم', 'old-control-kix'], ['كنترول قديم', 'old-control-kix'], ['كيكس كنترول', 'old-control-kix'], ['control kix', 'old-control-kix'],
  ['كيكس', 'super-kix'], ['kix', 'super-kix'],
  ['تيليفونت', 'telephonet'], ['تليفونت', 'telephonet'], ['telephonet', 'telephonet'],
  ['تظبيط القديم', 'tazbeet-old'], ['تظبيط قديم', 'tazbeet-old'], ['old tazbeet', 'tazbeet-old'],
  ['تظبيط', 'tazbeet-new'], ['tazbeet', 'tazbeet-new'],
  ['12 قرش', 'system-12pt'], ['اتناشر قرش', 'system-12pt'], ['اثناشر قرش', 'system-12pt'],
  ['محفظه', 'we-pay'], ['والت', 'we-pay'], ['we pay', 'we-pay'], ['وي باي', 'we-pay']
];
const INDIGO_GROUP = ['indigo-open', 'indigo-cl', 'indigo-plus', 'indigo-home'];

function buildAliases(kb, systems, products) {
  const entries = [];
  const sysIds = {};
  systems.forEach(s => { sysIds[s.system_id] = true; });
  function add(text, targetType, targetId, kind, source, approved, extra) {
    if (!text || !String(text).trim()) return;
    const e = {
      text: String(text), normalized: normalizeAlias(text),
      target_type: targetType, target_id: targetId,
      kind: kind, source: source, approved: approved !== false
    };
    if (extra) Object.assign(e, extra);
    if (!e.normalized) return;
    entries.push(e);
  }
  systems.forEach(s => {
    add(s.name_ar, 'system', s.system_id, 'official', 'data');
    /* head of "تليفونت — إنترنت وصوت" is the spoken system name */
    const head = String(s.name_ar || '').split('—')[0].trim();
    if (head && head !== s.name_ar) add(head, 'system', s.system_id, 'official', 'data');
    add(s.name_en, 'system', s.system_id, 'official', 'data');
    String(s.name_en || '').split('/').forEach(part => { const t = part.trim(); if (t && t !== s.name_en) add(t, 'system', s.system_id, 'official', 'data'); });
    add(s.system_id, 'system', s.system_id, 'id', 'data');
  });
  SYS_SPELLINGS.forEach(pair => {
    if (sysIds[pair[1]]) add(pair[0], 'system', pair[1], 'dialect', 'query-core-sys-hints');
  });
  /* bare «انديجو» names four GF systems, not one — recorded as an
     ambiguous group, never silently resolved to a single system */
  add('انديجو', 'system-group', null, 'ambiguous', 'query-core-sys-hints', true, { candidates: INDIGO_GROUP.slice() });
  add('indigo', 'system-group', null, 'ambiguous', 'query-core-sys-hints', true, { candidates: INDIGO_GROUP.slice() });

  products.forEach(p => {
    add(p.name, 'product', p.product_id, 'official', 'data');
    add(p.product_id, 'product', p.product_id, 'id', 'data');
    if (p.raw.family) add(p.raw.family, 'product', p.product_id, 'family', 'data');
    if (p.raw.variant) add(p.raw.variant, 'product', p.product_id, 'variant', 'data');
    if (p.raw.voice_variant) add(p.raw.voice_variant, 'product', p.product_id, 'variant', 'data');
    if (p.raw.bss_name) add(p.raw.bss_name, 'product', p.product_id, 'bss', 'data');
    (p.raw.tags || []).forEach(t => add(t, 'product', p.product_id, 'tag', 'data'));
  });

  /* concept synonyms stay a separate level (51 keys / 209 aliases):
     mixing concept aliases into product aliases caused RCA-06 */
  const concepts = {};
  const syn = kb.synonyms || {};
  Object.keys(syn).forEach(k => {
    concepts[k] = clone(syn[k]);
    add(k, 'concept', k, 'synonym', 'synonyms');
    (syn[k] || []).forEach(a => add(a, 'concept', k, 'synonym', 'synonyms'));
  });

  const index = {};
  entries.forEach(e => {
    const rec = { target_type: e.target_type, target_id: e.target_id, kind: e.kind, text: e.text, source: e.source, approved: e.approved };
    if (e.candidates) rec.candidates = e.candidates;
    (index[e.normalized] = index[e.normalized] || []).push(rec);
  });
  return { entries: entries, index: index, concepts: concepts };
}

function resolveAlias(schema, text) {
  if (!schema || !schema.aliases) return [];
  const n = normalizeAlias(text);
  return (schema.aliases.index[n] || []).slice();
}

/* ---------- entity builders ---------- */
function capacityOf(p) {
  const headlineField = headlineFieldOf(p);
  const headlineGB = quotaGBRaw(p);
  const entries = [];
  Object.keys(CAPACITY_FIELD_MAP).forEach(f => {
    if (isNull(p[f])) return;
    const m = CAPACITY_FIELD_MAP[f];
    let scope = m.scope;
    if (f === 'quota_gb' && !isNull(p.quota_total_gb)) {
      /* life-375: quota_gb=200 is the main part of total 220;
         sonic: quota_gb == quota_total_gb is a duplicate of the total */
      scope = p.quota_gb === p.quota_total_gb ? 'total' : 'main';
    }
    entries.push({
      value: typeof p[f] === 'number' ? p[f] : null,
      unit: m.unit, period: !isNull(p.period) ? p.period : null,
      scope: scope, qualifier: m.qualifier,
      raw_field: f, raw_value: clone(p[f]),
      is_headline: f === headlineField
    });
  });
  function comp(field) {
    if (isNull(p[field])) return null;
    const m = CAPACITY_FIELD_MAP[field];
    return { value: p[field], unit: m.unit, qualifier: m.qualifier, raw_field: field };
  }
  const components = {
    total: comp('quota_total_gb'),
    main: comp('quota_main_gb') || (p.quota_gb != null && p.quota_total_gb != null && p.quota_gb !== p.quota_total_gb ? comp('quota_gb') : null),
    streaming: comp('quota_streaming_gb') || comp('streaming_rg_gb'),
    gaming: comp('quota_gaming_gb'),
    bonus: comp('quota_bonus_max_gb'),
    night: comp('home_internet_night_gb')
  };
  return {
    value: headlineField ? p[headlineField] : null,
    unit: headlineField ? CAPACITY_FIELD_MAP[headlineField].unit : null,
    period: !isNull(p.period) ? p.period : null,
    headline_field: headlineField,
    headline_gb: headlineGB,
    mb_native: isMBNativeRaw(p),
    components: components,
    entries: entries
  };
}

function speedOf(p) {
  const hasNumeric = !isNull(p.speed_mbps);
  return {
    mbps: hasNumeric ? p.speed_mbps : null,
    upload_mbps: !isNull(p.upload_mbps) ? p.upload_mbps : null,
    /* "UP TO 30 MB" is NOT converted to 30: the unit (MB vs Mbps) is
       unconfirmed (design §4.6) */
    raw_text: !isNull(p.adsl_speed) ? String(p.adsl_speed) : null,
    raw_field: hasNumeric ? 'speed_mbps' : (!isNull(p.adsl_speed) ? 'adsl_speed' : null),
    qualifier: hasNumeric ? 'exact' : (!isNull(p.adsl_speed) ? 'up_to_unconfirmed_unit' : null),
    unit_confirmed: hasNumeric,
    technology: !isNull(p.technology) ? p.technology : null,
    disclosure: hasNumeric ? null : 'غير مسجلة'
  };
}

function voiceOf(p) {
  const breakdown = {};
  VOICE_FIELDS.forEach(f => { if (!isNull(p[f])) breakdown[f] = p[f]; });
  return {
    minutes: !isNull(p.voice_minutes) ? p.voice_minutes : null,
    units: !isNull(p.units) ? p.units : null,
    sms: !isNull(p.quota_sms) ? p.quota_sms : null,
    breakdown: breakdown,
    scope_text: !isNull(p.voice_scope) ? p.voice_scope : null,
    variant: !isNull(p.voice_variant) ? p.voice_variant : null,
    note: !isNull(p.minutes_note) ? p.minutes_note : null
  };
}

function priceOf(p, sys) {
  const sourceFields = {};
  PRICE_FIELDS.forEach(f => { if (f in p) sourceFields[f] = clone(p[f]); });
  const incl = !isNull(p.price_incl) ? p.price_incl : null;
  const egpLegacy = !isNull(p.price_egp) ? p.price_egp : null;
  const inclEffective = incl != null ? incl : egpLegacy;
  const excl = !isNull(p.price_excl) ? p.price_excl : null;
  const exclEffective = priceExclOfRaw(p);
  const isGold = !!sys && sys.id === 'we-gold';
  const hasStaff = !isNull(p.staff50_price_incl);
  const derivationAllowed = !(isGold || hasStaff);
  /* mirror priceBreakdown derivation bookkeeping without applying it
     to the stored values */
  let derivation = 'none';
  let inclDerived = null, exclDerived = null;
  if (inclEffective == null && exclEffective != null && sys && sys.division !== 'Mobile' && derivationAllowed) {
    inclDerived = round2(exclEffective * (1 + VAT_RATE)); derivation = 'derived_from_excl';
  } else if (exclEffective == null && inclEffective != null && sys && sys.division !== 'Mobile' && derivationAllowed) {
    exclDerived = round2(inclEffective / (1 + VAT_RATE)); derivation = 'derived_from_incl';
  } else if (inclEffective != null || exclEffective != null) {
    derivation = 'stored';
  }
  const depositField = !isNull(p.deposit_egp) ? 'deposit_egp' : (!isNull(p.deposit) ? 'deposit' : null);
  return {
    incl: incl,
    egp_legacy: egpLegacy,
    incl_effective: inclEffective,
    incl_stored_field: incl != null ? 'price_incl' : (egpLegacy != null ? 'price_egp' : null),
    excl: excl,
    excl_effective: exclEffective,
    excl_stored_field: excl != null ? 'price_excl' : (!isNull(p.price_excl_monthly) ? 'price_excl_monthly' : null),
    staff_incl: hasStaff ? p.staff50_price_incl : null,
    currency: 'EGP',
    setup_incl: !isNull(p.setup_incl) ? p.setup_incl : null,
    line_price_incl: !isNull(p.line_price_incl) ? p.line_price_incl : null,
    deposit: depositField ? p[depositField] : null,
    deposit_raw_field: depositField,
    components: (!isNull(p.internet_component_excl) || !isNull(p.voice_component_excl))
      ? { internet_excl: !isNull(p.internet_component_excl) ? p.internet_component_excl : null, voice_excl: !isNull(p.voice_component_excl) ? p.voice_component_excl : null }
      : null,
    installments: !isNull(p.installments) ? clone(p.installments) : null,
    installment_raw: !isNull(p.installment) ? p.installment : null,
    vat_rate: VAT_RATE,
    vat_derivation_allowed: derivationAllowed,
    vat_derivation: derivation,
    incl_derived: inclDerived,
    excl_derived: exclDerived,
    confirmed_tag: !isNull(p.price_confirmed) ? p.price_confirmed : null,
    is_confirmed: !isNull(p.price_confirmed),
    official: !isNull(p.official) ? clone(p.official) : null,
    source_fields: sourceFields
  };
}

function availabilityOfProduct(p, sys) {
  const productStatus = !isNull(p.availability) ? p.availability : null;
  const systemStatus = sys && !isNull(sys.availability) ? sys.availability : null;
  const status = productStatus || systemStatus || 'current';
  let successorId = null, successorBasis = null;
  if (status === 'grandfather') {
    if (sys && sys.successor) { successorId = sys.successor; successorBasis = 'system.successor'; }
    else if (sys) { successorId = sys.id; successorBasis = 'same-system-current-tiers'; }
  }
  return {
    status: status,
    basis: productStatus ? 'product' : (systemStatus ? 'system' : 'default'),
    successor_id: successorId,
    successor_basis: successorBasis,
    raw_product_availability: productStatus,
    raw_system_availability: systemStatus
  };
}

function validityOf(p) {
  const rawText = !isNull(p.validity) ? p.validity : null;
  let duration = null;
  if (!isNull(p.validity_days)) duration = { value: p.validity_days, unit: 'days' };
  else if (rawText && VALIDITY_TABLE[rawText]) duration = clone(VALIDITY_TABLE[rawText]);
  return {
    raw: rawText,
    validity_days: !isNull(p.validity_days) ? p.validity_days : null,
    duration: duration,
    valid_from: null,
    valid_to: null
  };
}

function customerTypeOf(p, billingGroup) {
  const businessCats = ['business-mobile', 'wireless-business', 'bundle-business'];
  let value = null, basis = null, evidence = null;
  if (!isNull(p.audience)) {
    evidence = 'audience: ' + p.audience; basis = 'explicit';
    /* audience values in the data («Open/Control», «السعودية والإمارات»)
       do not by themselves prove consumer/business — value stays null */
  } else if (businessCats.indexOf(p.category) !== -1) {
    value = 'business'; basis = 'inferred'; evidence = 'تصنيف البيانات: ' + p.category;
  } else if (billingGroup === 'corp') {
    value = 'business'; basis = 'inferred'; evidence = 'مجموعة فوترة الشركات (corp)';
  }
  return {
    value: value, basis: basis, evidence: evidence,
    audience: !isNull(p.audience) ? p.audience : null,
    group_members: !isNull(p.group_members) ? p.group_members : null,
    total_lines_incl_owner: !isNull(p.total_lines_incl_owner) ? p.total_lines_incl_owner : null,
    shared_extra_lines: !isNull(p.shared_extra_lines) ? p.shared_extra_lines : null
  };
}

function productOf(p, sys, kind, classifyBillingFn, classifyCategoryFn) {
  const billing = classifyBillingFn(p, sys);
  const cat = classifyCategoryFn(p, sys);
  const explicitBilling = !isNull(p.billing);
  const uncertain = !!billing.uncertain;
  const periodValue = !isNull(p.period) ? p.period : null;
  const product = {
    product_id: p.id,
    system_id: sys ? sys.id : null,
    kind: kind,
    name: !isNull(p.name) ? p.name : null,
    names: {
      display: !isNull(p.name) ? p.name : null,
      family: !isNull(p.family) ? p.family : null,
      variant: !isNull(p.variant) ? p.variant : null,
      voice_variant: !isNull(p.voice_variant) ? p.voice_variant : null,
      bss_name: !isNull(p.bss_name) ? p.bss_name : null
    },
    service_line: serviceLineOf(sys),
    division_legacy: sys ? sys.division : null,
    category: cat.category,
    category_basis: {
      branch: cat.branch || null,
      raw_category: !isNull(p.category) ? p.category : null,
      tags: cat.tags || []
    },
    availability: availabilityOfProduct(p, sys),
    price: priceOf(p, sys),
    capacity: capacityOf(p),
    speed: speedOf(p),
    voice: voiceOf(p),
    period: {
      value: periodValue,
      explicit: periodValue != null,
      raw: periodValue,
      /* today's display treats blank as monthly (priceBreakdown
         `period: e.period || 'monthly'`); recorded as behavior, not fact */
      display_period_current_behavior: periodValue || 'monthly',
      yearly_normalization_pending: periodValue === 'yearly'
    },
    billing: {
      group: billing.group || null,
      explicit: explicitBilling,
      uncertain: uncertain,
      evidence: billing.basis || null,
      raw_billing: explicitBilling ? p.billing : null,
      basis_kind: explicitBilling ? 'explicit' : 'inferred',
      confidence: uncertain ? 'uncertain' : (explicitBilling ? 'confirmed' : 'audited')
    },
    validity: validityOf(p),
    customer_type: customerTypeOf(p, billing.group),
    code_links: {
      code: !isNull(p.code) ? p.code : null,
      cancel_code: !isNull(p.cancel_code) ? p.cancel_code : null
    },
    raw: clone(p)
  };
  product.price.monthly_equivalent = monthlyEquivalent(product);
  return product;
}

function sha1Short(s) { return crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 8); }

function buildSchema(kb, opts) {
  opts = opts || {};
  const classifyBillingFn = opts.classifyBilling || classifyBilling;
  const classifyCategoryFn = opts.classifyCategory || classifyCategory;
  const rawSystems = kb.systems || [];
  const general = kb.general || {};

  const products = [];
  const systems = [];
  rawSystems.forEach(sys => {
    const productIds = [];
    (sys.packages || []).forEach(p => { products.push(productOf(p, sys, 'package', classifyBillingFn, classifyCategoryFn)); productIds.push(p.id); });
    (sys.devices || []).forEach(p => { products.push(productOf(p, sys, 'device', classifyBillingFn, classifyCategoryFn)); productIds.push(p.id); });
    systems.push({
      system_id: sys.id,
      name_ar: !isNull(sys.name_ar) ? sys.name_ar : null,
      name_en: !isNull(sys.name_en) ? sys.name_en : null,
      division_legacy: sys.division || null,
      division_orig: !isNull(sys.division_orig) ? sys.division_orig : null,
      service_line: serviceLineOf(sys),
      category: systemCategoryOf(sys, classifyCategoryFn),
      availability: {
        status: !isNull(sys.availability) ? sys.availability : 'current',
        successor_id: !isNull(sys.successor) ? sys.successor : null
      },
      official_url: !isNull(sys.official_url) ? sys.official_url : null,
      description: !isNull(sys.description) ? sys.description : null,
      product_ids: productIds,
      product_count: productIds.length,
      has_products: productIds.length > 0,
      raw: clone(sys)
    });
  });

  /* codes: minted deterministic IDs; operation is Phase ه (null here) */
  const codes = [];
  const usedCodeIds = {};
  function addCode(c, sys, scope) {
    const base = 'code:' + (sys ? sys.id : 'gen') + ':' + sha1Short(String(c.code) + '|' + String(c.service || ''));
    let id = base, n = 2;
    while (usedCodeIds[id]) { id = base + ':' + (n++); }
    usedCodeIds[id] = true;
    const linked = products.filter(p => p.code_links.code != null && String(p.code_links.code) === String(c.code)).map(p => p.product_id);
    const cancelLinked = products.filter(p => p.code_links.cancel_code != null && String(p.code_links.cancel_code) === String(c.code)).map(p => p.product_id);
    codes.push({
      code_id: id,
      code: !isNull(c.code) ? c.code : null,
      service: !isNull(c.service) ? c.service : null,
      system_id: sys ? sys.id : null,
      scope: scope,
      category: !isNull(c.category) ? c.category : null,
      source_page: !isNull(c.source_page) ? c.source_page : null,
      operation: null,
      operation_status: 'pending-phase-e',
      product_ids: linked,
      cancel_product_ids: cancelLinked,
      raw: clone(c)
    });
  }
  rawSystems.forEach(sys => (sys.codes || []).forEach(c => addCode(c, sys, 'system')));
  (general.codes || []).forEach(c => addCode(c, null, 'general'));

  const procedures = [];
  rawSystems.forEach(sys => (sys.procedures || []).forEach((pr, i) => {
    procedures.push({
      procedure_id: !isNull(pr.id) ? pr.id : 'proc:' + sys.id + ':' + i,
      system_id: sys.id, scope: 'system',
      title: !isNull(pr.title) ? pr.title : null,
      steps: !isNull(pr.steps) ? clone(pr.steps) : null,
      documents: !isNull(pr.documents) ? clone(pr.documents) : null,
      category: !isNull(pr.category) ? pr.category : null,
      raw: clone(pr)
    });
  }));
  (general.procedures || []).forEach((pr, i) => {
    procedures.push({
      procedure_id: !isNull(pr.id) ? pr.id : 'proc:gen:' + i,
      system_id: null, scope: 'general',
      title: !isNull(pr.title) ? pr.title : null,
      steps: !isNull(pr.steps) ? clone(pr.steps) : null,
      documents: !isNull(pr.documents) ? clone(pr.documents) : null,
      category: !isNull(pr.category) ? pr.category : null,
      raw: clone(pr)
    });
  });

  const fees = [];
  function feeOf(f, sys, i, scope) {
    const amountField = !isNull(f.amount_incl) ? 'amount_incl' : (!isNull(f.amount) ? 'amount' : null);
    return {
      fee_id: !isNull(f.id) ? f.id : 'fee:' + (sys ? sys.id : 'gen') + ':' + i,
      system_id: sys ? sys.id : null, scope: scope,
      name: !isNull(f.name) ? f.name : null,
      amount: {
        incl: amountField ? f[amountField] : null,
        excl: !isNull(f.amount_excl) ? f.amount_excl : null,
        amount_incl: !isNull(f.amount_incl) ? f.amount_incl : null,
        amount_excl: !isNull(f.amount_excl) ? f.amount_excl : null,
        amount: !isNull(f.amount) ? f.amount : null,
        currency: 'EGP'
      },
      notes: !isNull(f.notes) ? f.notes : (!isNull(f.note) ? f.note : null),
      raw: clone(f)
    };
  }
  rawSystems.forEach(sys => (sys.fees || []).forEach((f, i) => fees.push(feeOf(f, sys, i, 'system'))));
  (general.fees || []).forEach((f, i) => fees.push(feeOf(f, null, i, 'general')));

  const forms = (general.forms || []).map(f => ({
    form_id: !isNull(f.id) ? f.id : null,
    title: !isNull(f.title) ? f.title : null,
    division: !isNull(f.division) ? f.division : null,
    file: !isNull(f.file) ? f.file : null,
    raw: clone(f)
  }));

  const aliases = buildAliases(kb, systems, products);

  /* ---------- coverage (design §1 numbers, recomputed) ---------- */
  function dist(rows, fn) { const d = {}; rows.forEach(r => { const v = fn(r); const k = isNull(v) ? '(null)' : String(v); d[k] = (d[k] || 0) + 1; }); return d; }
  const mobileProducts = products.filter(p => p.division_legacy === 'Mobile');
  const coverage = {
    products: products.length,
    packages: products.filter(p => p.kind === 'package').length,
    devices: products.filter(p => p.kind === 'device').length,
    systems: systems.length,
    systems_without_products: systems.filter(s => !s.has_products).map(s => s.system_id),
    code_rows: codes.length,
    code_unique_strings: new Set(codes.map(c => String(c.code))).size,
    procedures: procedures.length,
    fees: fees.length,
    forms: forms.length,
    distinct_product_fields: new Set(products.flatMap(p => Object.keys(p.raw))).size,
    capacity_headline_nonnull: products.filter(p => p.capacity.headline_gb != null).length,
    capacity_overlap_quota_gb_and_quota_mb: products.filter(p => !isNull(p.raw.quota_gb) && !isNull(p.raw.quota_mb)).length,
    mb_native: products.filter(p => p.capacity.mb_native).length,
    speed_mbps_nonnull: products.filter(p => p.speed.mbps != null).length,
    speed_mobile_nonnull: mobileProducts.filter(p => p.speed.mbps != null).length,
    speed_mobile_total: mobileProducts.length,
    adsl_speed_textual: products.filter(p => p.speed.raw_text != null).length,
    price_incl_field_nonnull: products.filter(p => p.price.incl != null).length,
    price_incl_effective_nonnull: products.filter(p => p.price.incl_effective != null).length,
    price_without_incl_effective: products.filter(p => p.price.incl_effective == null).length,
    price_excl_only_wider: products.filter(p => p.price.incl_effective == null && p.price.excl_effective != null).length,
    price_none: products.filter(p => p.price.incl_effective == null && p.price.excl_effective == null).length,
    period_values: dist(products, p => p.period.value),
    billing_explicit: products.filter(p => p.billing.explicit).length,
    billing_uncertain: products.filter(p => p.billing.uncertain).length,
    billing_groups: dist(products, p => p.billing.group),
    categories: dist(products, p => p.category),
    grandfather_products: products.filter(p => p.availability.status === 'grandfather').length,
    grandfather_with_successor: products.filter(p => p.availability.status === 'grandfather' && p.availability.successor_id).length,
    id_charset_exceptions: products.filter(p => !ID_CHARSET.test(p.product_id)).map(p => p.product_id),
    synonyms_keys: Object.keys(kb.synonyms || {}).length,
    synonyms_aliases: Object.values(kb.synonyms || {}).reduce((n, v) => n + (Array.isArray(v) ? v.length : 0), 0),
    alias_entries: aliases.entries.length,
    alias_index_keys: Object.keys(aliases.index).length
  };

  return {
    schema_version: SCHEMA_VERSION,
    source: {
      file: 'data/merged-v4.json',
      sha256: opts.sourceSha256 || null,
      note: 'materialized read-only; source never mutated'
    },
    counts: {
      systems: systems.length, products: products.length,
      packages: coverage.packages, devices: coverage.devices,
      codes: codes.length, procedures: procedures.length,
      fees: fees.length, forms: forms.length
    },
    service_lines: clone(SERVICE_LINES),
    systems: systems,
    products: products,
    codes: codes,
    procedures: procedures,
    fees: fees,
    forms: forms,
    aliases: aliases,
    coverage: coverage
  };
}

function getProduct(schema, id) { return (schema.products || []).find(p => p.product_id === id) || null; }
function getSystem(schema, id) { return (schema.systems || []).find(s => s.system_id === id) || null; }

/* ---------- Wave 3 (5.0-0): slim server projection ----------
   The full schema (4.1 MB, raw clones preserved) stays the internal
   lossless artifact. The server runtime consumes this typed
   projection instead: products/systems keep every typed field
   (capacity, speed, billing, price, availability, aliases index)
   and drop only `raw` plus the codes/procedures/fees/forms entity
   lists (server facts keep reading those from the KB copy; code
   display policy reads data/code-db.json). No value is recomputed
   or re-valued here — projection is field selection only. */
function slimProjection(schema) {
  function stripRaw(e) { const c = Object.assign({}, e); delete c.raw; return c; }
  return {
    schema_version: schema.schema_version,
    projection: 'slim-1',
    source: schema.source,
    counts: schema.counts,
    service_lines: schema.service_lines,
    systems: (schema.systems || []).map(stripRaw),
    products: (schema.products || []).map(stripRaw),
    aliases: {
      index: (schema.aliases || {}).index || {},
      concepts: (schema.aliases || {}).concepts || {}
    },
    coverage: schema.coverage
  };
}

/* Resolve a free-text alias against a slim/full alias index.
   Returns {kind:'system'|'product'|'system-group'|'none', ...} —
   the bare «انديجو»/«indigo» group resolves to system-group with
   its 4 candidates, never silently to one system. */
function resolveAliasInIndex(index, text) {
  const key = normalizeAlias(text);
  const hits = (index || {})[key] || [];
  if (!hits.length) return { kind: 'none', normalized: key, hits: [] };
  const group = hits.find(h => h.target_type === 'system-group');
  const systems = hits.filter(h => h.target_type === 'system');
  const products = hits.filter(h => h.target_type === 'product');
  if (group && !systems.length) {
    return { kind: 'system-group', normalized: key, candidates: (group.candidates || []).slice(), hits: hits };
  }
  if (systems.length === 1 && !products.length) {
    return { kind: 'system', normalized: key, system_id: systems[0].target_id, hits: hits };
  }
  if (products.length && !systems.length) {
    const ids = [];
    products.forEach(h => { if (ids.indexOf(h.target_id) === -1) ids.push(h.target_id); });
    return { kind: 'product', normalized: key, product_ids: ids, hits: hits };
  }
  return { kind: 'ambiguous', normalized: key, hits: hits };
}

module.exports = {
  SCHEMA_VERSION: SCHEMA_VERSION,
  VAT_RATE: VAT_RATE,
  ID_CHARSET: ID_CHARSET,
  ID_CHARSET_EXCEPTIONS: ID_CHARSET_EXCEPTIONS,
  QUOTA_CHAIN: QUOTA_CHAIN,
  CAPACITY_FIELD_MAP: CAPACITY_FIELD_MAP,
  PRICE_FIELDS: PRICE_FIELDS,
  PERIOD_VALUES: PERIOD_VALUES,
  VALIDITY_TABLE: VALIDITY_TABLE,
  buildSchema: buildSchema,
  buildAliases: buildAliases,
  resolveAlias: resolveAlias,
  normalizeAlias: normalizeAlias,
  monthlyEquivalent: monthlyEquivalent,
  classifyBilling: classifyBilling,
  classifyCategory: classifyCategory,
  quotaGBRaw: quotaGBRaw,
  priceOfRaw: priceOfRaw,
  priceExclOfRaw: priceExclOfRaw,
  getProduct: getProduct,
  getSystem: getSystem,
  slimProjection: slimProjection,
  resolveAliasInIndex: resolveAliasInIndex,
  INDIGO_GROUP: INDIGO_GROUP.slice()
};
