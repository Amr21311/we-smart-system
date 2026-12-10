/* WE Sales Hub 3.0 Phase 6 — server-side hybrid retrieval.
   Master Prompt Phase A completion: retrieval/routing moves server-side
   over the published fact layer. Hybrid = lexical (Arabic-normalized,
   aliases, typo-tolerant, IDF-weighted) + structured filters (category,
   billing card/bill/corp, price range, quota, speed, validity) +
   semantic-lite deterministic concept scoring over fact metadata
   (kb_category, kb_tags, features, family, coach topics). No external
   embedding service; everything is deterministic and reproducible.
   Contract: retrieval ONLY narrows/ranks candidates — it returns ranked
   entity + fact IDs with score breakdowns. The rule engine (client
   chat.js / search.js over the same published layer) still owns every
   number and every final answer; the numeric guard is unchanged.
   Query text is data, never instruction: budget filters come only from
   explicit budget phrasing or structured filter fields, so an injected
   price claim in the query can never become a filter or a fact.
   Numbers echoed in results (price/quota/speed) are copied from the
   server KB for ranking transparency only; clients must not render
   them as answers. */
'use strict';

const kb = require('./_kb');
/* AI CORE 4.0 Phase أ: understanding is owned by the canonical typed
   analyzer (api/_query-core.js, generated from
   scripts/query-core-source.js — byte-identical to the browser
   copy). This module is an adapter: it maps the typed query object
   to the legacy retrieval intent and consumes it for filtering,
   sorting (incl. priciest) and concept expansion. */
const QC = require('./_query-core');

const CAT_LABEL = { mobile: 'باقات الموبايل', home: 'الإنترنت المنزلي FBB', air: 'WE Air', landline: 'الخط الأرضي', wallet: 'WE Cash / WE Pay', gold: 'WE Gold', devices: 'الأجهزة والراوترات', addons: 'الإضافات', international: 'الخدمات الدولية', offers: 'العروض', systems: 'الأنظمة والإجراءات', business: 'شركات', grandfather: 'باقة موقوفة', general: 'خدمات عامة' };
const CATEGORIES = Object.keys(CAT_LABEL);

const normalize = QC.normalize;
const tokens = QC.tokens;
function stripAl(t) { return t && t.length > 3 && t.indexOf('ال') === 0 ? t.slice(2) : t; }
function levenshtein(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 99;
  const dp = [];
  for (let i = 0; i <= b.length; i++) dp[i] = i;
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]; dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}
function quotaGB(p) {
  if (p.quota_total_gb != null) return p.quota_total_gb;
  if (p.quota_gb != null) return p.quota_gb;
  if (p.home_internet_super_gb != null) return p.home_internet_super_gb;
  if (p.home_internet_gb != null) return p.home_internet_gb;
  if (p.quota_mb != null) return p.quota_mb / 1024;
  if (p.mobile_internet_gb != null) return p.mobile_internet_gb;
  if (p.mobile_internet_mb != null) return p.mobile_internet_mb / 1024;
  if (p.adsl_gb != null) return p.adsl_gb;
  return null;
}

/* Wave 3 (Phase د): schema-typed retrieval fields. Typed values come
   through _kb's verify-then-use gates (typed == KB-derived or the KB
   read wins), so enrichment can only add signal, never change a
   number. Capacity components / speed / billing-explicit / period /
   alias texts become body tokens so description-without-name asks
   («باقة فيها ستريمنج», «نت ليلي», «سرعة 100») reach the right doc. */
const OP_AR_RET = { activation: 'اشتراك تفعيل', cancellation: 'الغاء إلغاء', renewal: 'تجديد', inquiry: 'استعلام معرفة', modification: 'تعديل تغيير', migration: 'تحويل نظام', other: 'عملية' };
function typedBodyTokens(p, s) {
  const t = kb._typedOf ? kb._typedOf(p) : null;
  if (!t) return '';
  const bits = [];
  const cap = t.capacity || {};
  const comp = cap.components || {};
  if (comp.streaming != null) bits.push('ستريمنج مشاهدة فيديو streaming');
  if (comp.gaming != null) bits.push('جيمينج العاب gaming');
  if (comp.night != null) bits.push('ليلي night');
  if (comp.bonus != null) bits.push('بونص اضافي bonus');
  if (cap.value != null) bits.push('سعة ' + cap.value + ' ' + (cap.unit === 'MB' ? 'ميجا' : 'جيجا'));
  if (cap.mb_native) bits.push('ميجابايتس ميجا');
  const sp = t.speed || {};
  if (sp.mbps != null) bits.push('سرعة ' + sp.mbps + ' ميجا Mbps');
  if (sp.raw_text) bits.push(String(sp.raw_text));
  if (t.voice && t.voice.minutes != null) bits.push('دقايق مكالمات صوت');
  const bil = t.billing || {};
  if (bil.group === 'card') bits.push('كارت مسبق الدفع prepaid');
  if (bil.group === 'bill') bits.push('فاتورة postpaid');
  if (bil.group === 'corp') bits.push('شركات corporate business');
  const per = (t.period || {}).value;
  if (per === 'annual' || per === 'yearly') bits.push('سنوي سنة annual');
  if (per === 'quarterly') bits.push('ربع سنوي quarterly');
  if (per === 'once') bits.push('مرة واحدة once');
  if (t.names) bits.push([t.names.bss_name || '', t.names.family || '', t.names.variant || '', t.names.voice_variant || ''].join(' '));
  if (t.service_line) bits.push(String(t.service_line));
  return bits.join(' ');
}
function systemAliasText(s) {
  const schema = kb._loadSchema ? kb._loadSchema() : null;
  if (!schema || !schema.aliases || !schema.aliases.index) return '';
  const out = [];
  Object.keys(schema.aliases.index).forEach(function (key) {
    schema.aliases.index[key].forEach(function (h) {
      if (h.target_type === 'system' && h.target_id === s.id) out.push(h.text || key);
    });
  });
  return out.join(' ');
}
function validityOf(p) { return (p && p._validity && p._validity.state) || 'current'; }
function sourceDate(p, sys) {
  const pc = p && p.price_confirmed ? String(p.price_confirmed).match(/\d{4}-\d{2}-\d{2}/) : null;
  return (p && p.reviewed_at) || (pc && pc[0]) || (p && p.official && p.official.checked) || (sys && sys.reviewed_at) || '2026-12-05';
}
function sourceLine(p, sys) { return 'المصدر: بيانات الشركة الرسمية — آخر مراجعة ' + sourceDate(p, sys); }

/* Semantic-lite concepts: deterministic expansion + metadata boosts.
   Each concept fires on normalized query patterns and contributes
   expansion tokens and/or category/tag/kind affinity. */
const CONCEPTS = [
  { id: 'gaming', re: /(العاب|جيمينج|جيمر|قيمر|gaming|بينج|ping|بلايستيشن|playstation|xbox)/, expand: ['sonic', 'gamerz', 'جيمينج', 'العاب'], cats: ['home', 'mobile'], tags: ['gaming'] },
  { id: 'video', re: /(فيديو|يوتيوب|نتفليكس|استريم|مشاهد|تفرج|افلام|مسلسلات|bein|osn|streaming)/, expand: ['streaming', 'life', 'استريمنج'], cats: ['home', 'mobile'] },
  { id: 'wfh', re: /(شغل من البيت|عمل من البيت|ريموت|اجتماعات|زوم|zoom|teams|شغل اونلاين)/, expand: ['انترنت', 'منزلي', 'سرعه'], cats: ['home', 'air'] },
  { id: 'study', re: /(مذاكره|دراسه|محاضرات|طالب|طلبه|جامعه|مدرسه|اونلاين كورس)/, expand: ['انترنت', 'موبايل'], cats: ['mobile', 'home'] },
  { id: 'kids', re: /(طفل|اطفال|ابني|بنتي|ولادي|عيالي|رقابه ابويه)/, expand: ['طفل', 'تحكم ابوي'], cats: ['mobile', 'systems'], sys: 'child-parental-control' },
  { id: 'elderly', re: /(كبار السن|والدي|والدتي|امي|ابويا|مسن|كبير في السن)/, expand: ['ارضي', 'مكالمات'], cats: ['landline'] },
  { id: 'travel', re: /(سفر|مسافر|تجوال|بره مصر|خارج مصر|دولي)/, expand: ['تجوال', 'roaming', 'دولي'], cats: ['international'] },
  { id: 'wallet', re: /(محفظه|والت|we pay|وي باي|تحويل فلوس|سداد|دفع فواتير)/, expand: ['محفظه', 'pay'], cats: ['wallet'], sys: 'we-pay' },
  { id: 'no-landline', re: /(من غير خط ارضي|بدون خط ارضي|معنديش خط ارضي|معندوش خط ارضي|مش عايز خط ارضي|من غير خط)/, expand: ['air', 'هوائي'], cats: ['air'], sys: 'we-air', hardCategory: 'air' },
  { id: 'voice', re: /(مكالمات|دقايق|دقيقه|صوت|تكلم|اتصال)/, expand: ['مكالمات', 'دقائق', 'voice'], cats: ['mobile', 'landline'] },
  { id: 'subscribe', re: /(اشترك|اشتراك|اتعاقد|تعاقد|افعل|تفعيل|ابدا الخدمه|اشتري خط|اشتري باقه)/, expand: ['اشتراك', 'تعاقد'], kinds: ['code', 'procedure'] },
  { id: 'cancel', re: /(الغي|الغاء|اقفل|انهاء|اوقف|استغناء)/, expand: ['الغاء', 'ايقاف'], kinds: ['code', 'procedure'] },
  { id: 'code', re: /(كود|اكواد|ussd|اشحن|شحن رصيد|استعلام عن الرصيد|معرفه الرقم|سلفني)/, expand: ['كود', 'اشتراك', 'الغاء', 'استعلام'], kinds: ['code'] },
  { id: 'procedure', re: /(اوراق|مستندات|خطوات|اجراءات|نموذج|استماره|ازاي اعمل|نقل ملكيه|تنازل|شهاده)/, expand: ['خطوات', 'اوراق', 'نموذج'], kinds: ['procedure', 'form'] },
  { id: 'price', re: /(بكام|سعر|ثمن|تمن|تكلفه|تكلفت|كام سعر)/, expand: ['سعر'], kinds: ['package', 'fee'] },
  { id: 'compare', re: /(الفرق بين|مقارنه|قارن|ولا|احسن)/, kinds: ['package'] },
  { id: 'coach', re: /(عميل|العميل بيقول|اعتراض|غالي|فودافون|اورانج|اتصالات|e&|بيشتكي|عصبي|مش مقتنع|عايز يلغي|عايز يسيب)/, expand: ['فودافون', 'اورانج', 'اتصالات', 'الشركه التانيه', 'اعتراض'], kinds: ['coach'] },
  { id: 'router', re: /(راوتر|جهاز|onu|ont|cpe|ماي فاي|ونجل)/, expand: ['راوتر', 'جهاز'], cats: ['devices'] },
  { id: 'addon', re: /(اضافه|اضافية|ازود جيجا|باقه اضافيه|خلصت الباقه|الباقه خلصت)/, expand: ['اضافيه', 'extra'], cats: ['addons'] },
  { id: 'offer', re: /(عرض|عروض|خصم|مضاعفه|هديه|قسيمه)/, expand: ['عرض'], cats: ['offers'] },
  { id: 'business', re: /(شركات|تجاري|بيزنس|للمؤسسات|محل|مكتب|شركه)/, cats: ['business'], billing: 'corp' },
  { id: 'mnp', re: /(تحويل الرقم|نقل الرقم|بين الشبكات|لشبكه تانيه|لشركه تانيه|mnp|نفس الرقم|احتفظ برقمي)/, expand: ['تحويل الرقم', 'mnp'], kinds: ['procedure', 'system'] }
];

/* Legacy retrieval intent derived ONLY from the canonical typed
   query object. Precedence mirrors the historical retrieval shape
   (metric > compare > code > procedure > price > subscribe) but
   every slot value comes from the core — including priciest, which
   the old server parser never recognized (RCA-01/02), the negation
   window (RCA-12), «نت ارضي» -> FBB with no Ardy system (RCA-03)
   and «بره البيت» -> Mobile (RCA-15). 'mnp' is a procedure concept
   on the server, not a system filter. */
function intentFromQuery(qo) {
  const intent = { type: 'general', budget: null, budgetMin: null, budgetSoft: false, billing: qo.payment_type || null, division: qo.division || null, system_id: qo.system_id === 'mnp' ? null : (qo.system_id || null), category: qo.category || null, quota_gb: null, speed_mbps: qo.speed_mbps != null ? qo.speed_mbps : null, sort: 'relevance', concepts: qo.concepts || [], query: qo };
  if (qo.budget) { intent.budget = qo.budget.max; intent.budgetMin = qo.budget.min; intent.budgetSoft = !!qo.budget.soft; }
  if (qo.quota) intent.quota_gb = qo.quota.unit === 'GB' ? qo.quota.value : Math.round(qo.quota.value / 1024 * 100) / 100;
  if (qo.comparison_metric === 'cheapest' || qo.comparison_metric === 'fastest' || qo.comparison_metric === 'biggest' || qo.comparison_metric === 'priciest') { intent.type = qo.comparison_metric; intent.sort = qo.comparison_metric; }
  else if (qo.intent === 'compare') intent.type = 'compare';
  else if (qo.signals.indexOf('code-marker') !== -1) intent.type = 'code';
  else if (qo.intent === 'procedure') intent.type = 'procedure';
  else if (qo.intent === 'price' || (qo.intent === 'fee' && qo.concepts.indexOf('price') !== -1)) intent.type = 'price';
  else if (qo.signals.indexOf('subscribe-marker') !== -1) intent.type = 'subscribe';
  return intent;
}
function parseIntent(qRaw, opts) {
  opts = opts || {};
  const qo = opts.queryObject ? QC.validateClientQuery(opts.queryObject, qRaw) : QC.analyze(qRaw, { context: opts.context || {} });
  return intentFromQuery(qo);
}

let _index = null, _indexVersion = null;

/* Phase 9 perf (P5): prebuilt serialized index. scripts/build.js emits
   api/_retrieval-index.json from the same runtime builder below; at
   cold start the index loads by JSON parse (~6ms) instead of the
   ~55-180ms tokenization build. The prebuilt copy is used ONLY when
   its kb_fingerprint matches the live KB object exactly — any admin
   override applied to the in-memory KB changes the fingerprint and
   falls back to the runtime build, so retrieval can never serve
   stale prices/facts from the prebuilt file. */
const _crypto = require('crypto');
function kbFingerprint(K) {
  return _crypto.createHash('sha256').update(JSON.stringify(K)).digest('hex');
}
let _prebuilt = null, _prebuiltTried = false;
function loadPrebuilt() {
  if (_prebuiltTried) return _prebuilt;
  _prebuiltTried = true;
  try {
    const raw = require('./_retrieval-index.json');
    if (!raw || raw.v !== 1 || !Array.isArray(raw.docs) || !raw.df || !raw.syn) return null;
    const titleVocab = {};
    const syn = {};
    Object.keys(raw.syn).forEach(function (t) {
      syn[t] = {};
      raw.syn[t].forEach(function (c) { syn[t][c] = true; });
    });
    raw.docs.forEach(function (d) {
      d.titleTokens = d.tt ? d.tt.split(' ') : [];
      d.sysTokens = d.st ? d.st.split(' ') : [];
      d.bodyTokens = d.bt ? d.bt.split(' ') : [];
      delete d.tt; delete d.st; delete d.bt;
      d.allTokens = d.titleTokens.concat(d.sysTokens, d.bodyTokens);
      d.normTitle = normalize(d.title);
      d.normAll = d.na || '';
      delete d.na;
      d.source = raw.sources[d.si];
      delete d.si;
      d.titleTokens.concat(d.sysTokens).forEach(function (t) { titleVocab[t] = 1; });
    });
    _prebuilt = {
      kb_fingerprint: raw.kb_fingerprint,
      index: { docs: raw.docs, df: raw.df, syn: syn, n: raw.docs.length, uniqueTokens: Object.keys(raw.df), titleVocab: titleVocab }
    };
  } catch (e) { _prebuilt = null; }
  return _prebuilt;
}
function buildIndex(version) {
  const K = kb._loadKb();
  if (!K) return null;
  if (_index && _indexVersion === version) return _index;
  const pre = loadPrebuilt();
  if (pre && pre.kb_fingerprint === kbFingerprint(K)) {
    _index = pre.index;
    _indexVersion = version;
    return _index;
  }
  return buildRuntimeIndex(version);
}
function _serializeIndex() {
  const K = kb._loadKb();
  if (!K) return null;
  const idx = buildRuntimeIndex('__serialize__');
  const FIELDS = ['kind', 'id', 'fact_ids', 'system_id', 'title', 'category', 'tags', 'billing', 'division', 'price_incl', 'quota_gb', 'quota_mobile_gb', 'period', 'pkg_category', 'speed_mbps', 'validity', 'recommendable', 'grandfather', 'code_id', 'code_operation', 'code_candidates', 'code_approval'];
  const sources = [], sourceIdx = {};
  const docs = idx.docs.map(function (d) {
    const o = {};
    FIELDS.forEach(function (f) { if (d[f] !== undefined) o[f] = d[f]; });
    o.tt = d.titleTokens.join(' ');
    o.st = d.sysTokens.join(' ');
    o.bt = d.bodyTokens.join(' ');
    /* normAll is read only for system_id===null docs (systemMatch) */
    if (d.system_id === null) o.na = d.normAll;
    if (sourceIdx[d.source] === undefined) { sourceIdx[d.source] = sources.length; sources.push(d.source); }
    o.si = sourceIdx[d.source];
    return o;
  });
  const syn = {};
  Object.keys(idx.syn).forEach(function (t) { syn[t] = Object.keys(idx.syn[t]); });
  return { v: 1, kb_fingerprint: kbFingerprint(K), docs: docs, df: idx.df, syn: syn, sources: sources };
}

function buildRuntimeIndex(version) {
  const K = kb._loadKb();
  if (!K) return null;
  if (_index && _indexVersion === version) return _index;
  const docs = [];
  const syn = {};
  Object.keys(K.synonyms || {}).forEach(function (canon) {
    const c = normalize(canon);
    (K.synonyms[canon] || []).concat([canon]).forEach(function (w) {
      tokens(w).forEach(function (t) { (syn[t] = syn[t] || {})[c] = true; });
      const nw = normalize(w); (syn[nw] = syn[nw] || {})[c] = true;
    });
  });
  const extra = { 'جولد': 'gold', 'دهبي': 'gold', 'ذهبي': 'gold', 'وان هوم': 'onehome', 'انديجو': 'indigo', 'كيكس': 'kix', 'تظبيط': 'tazbeet', 'نيترو': 'nitro', 'سونيك': 'sonic', 'لايف': 'life', 'سبيس': 'space', 'اير': 'air', 'ميكس': 'mix', 'كلوب': 'club', 'اهلاوي': 'ahlawy', 'اشترك': 'اشتراك', 'اشتراك': 'تعاقد', 'تعاقد': 'اشتراك', 'الغي': 'الغاء', 'افعل': 'تفعيل', 'نت': 'انترنت', 'سوبر': 'super', 'الترا': 'ultra', 'ماكس': 'max', 'ميجا': 'mega', 'مجا': 'mega', 'ايليت': 'elite', 'اليت': 'elite', 'بريميوم': 'premium', 'فليكس': 'flex', 'كنترول': 'control', 'بلس': 'plus', 'هوم': 'home', 'ستاندر': 'standalone', 'ستاندالون': 'standalone', 'جيمرز': 'gamerz', 'ستريمرز': 'streamerz', 'اكسترا': 'extra', 'نيو': 'new', 'اولد': 'old', 'اوبن': 'open', 'ساحل': 'sa7el', 'ارضي': 'ardy' };
  Object.keys(extra).forEach(function (k) { (syn[normalize(k)] = syn[normalize(k)] || {})[extra[k]] = true; });

  const _sysTokCache = {};
  function addDoc(d) {
    d.titleTokens = tokens(d.title);
    /* sysText repeats for every doc of a system (~1,070 redundant
       tokenizations); tokens() is pure, so cache per sysText string */
    d.sysTokens = _sysTokCache[d.sysText || ''] || (_sysTokCache[d.sysText || ''] = tokens(d.sysText || ''));
    d.bodyTokens = tokens(d.body || '');
    d.allTokens = d.titleTokens.concat(d.sysTokens, d.bodyTokens);
    d.normTitle = normalize(d.title);
    d.normAll = normalize(d.title + ' ' + (d.sysText || '') + ' ' + (d.body || ''));
    docs.push(d);
  }
  (K.systems || []).forEach(function (s) {
    if (s._hidden) return;
    addDoc({ kind: 'system', id: s.id, fact_ids: ['sys:' + s.id + ':name_ar'], system_id: s.id, title: s.name_ar + ' ' + (s.name_en || ''), sysText: s.name_ar + ' ' + (s.name_en || '') + ' ' + systemAliasText(s), body: (s.description || '') + ' ' + systemAliasText(s), category: kb._categoryOf({}, s), billing: null, division: s.division, price_incl: null, quota_gb: null, speed_mbps: null, validity: 'current', recommendable: s.availability !== 'grandfather', grandfather: s.availability === 'grandfather', source: sourceLine(null, s) });
    (s.packages || []).concat(s.devices || []).forEach(function (p) {
      if (p._hidden) return;
      const cat = kb._categoryOf(p, s);
      const b = kb._breakdown(p);
      const fid = [];
      if (b.incl != null || p.price_incl != null || p.price_egp != null) fid.push('pkg:' + p.id + ':price');
      fid.push('pkg:' + p.id + ':kb_category', 'pkg:' + p.id + ':billing_group');
      if (p.setup_incl != null) fid.push('pkg:' + p.id + ':setup_incl');
      if (p.deposit_egp != null || p.deposit != null) fid.push('pkg:' + p.id + ':deposit');
      addDoc({ kind: 'package', id: p.id, fact_ids: fid, system_id: s.id, title: p.name, sysText: s.name_ar + ' ' + (s.name_en || ''), body: [p.family || '', (p.tags || []).join(' '), (p.features || []).join(' '), p.notes || '', p.code || '', p.variant || '', p.voice_variant || '', CAT_LABEL[cat] || '', (p.kb_tags || []).map(function (t) { return CAT_LABEL[t] || t; }).join(' '), p.period || '', p.billing || '', typedBodyTokens(p, s)].join(' '), category: kb._typedCategory ? kb._typedCategory(p, s) : cat, tags: p.kb_tags || [], billing: kb._typedBillingGroup ? kb._typedBillingGroup(p, s) : kb._groupOfPackage(p, s), division: s.division, price_incl: b.incl, quota_gb: kb._typedQuotaGB ? kb._typedQuotaGB(p) : quotaGB(p), quota_mobile_gb: p.mobile_internet_gb != null ? p.mobile_internet_gb : (p.mobile_internet_mb != null ? p.mobile_internet_mb / 1024 : null), period: p.period || 'monthly', pkg_category: p.category || null, speed_mbps: kb._typedSpeedMbps ? kb._typedSpeedMbps(p) : (p.speed_mbps != null ? p.speed_mbps : null), validity: validityOf(p), recommendable: kb._isRecommendable(p), grandfather: (p.availability || s.availability) === 'grandfather', source: sourceLine(p, s) });
    });
    (s.codes || []).forEach(function (c, i) {
      const ce = kb._codePolicyFor ? kb._codePolicyFor(s.id, c) : null;
      addDoc({ kind: 'code', id: 'code:' + s.id + ':' + i, fact_ids: ['code:' + s.id + ':' + i + ':value'], system_id: s.id, title: c.service, sysText: s.name_ar + ' ' + (s.name_en || ''), body: c.code + (ce ? ' ' + (OP_AR_RET[ce.operation] || '') + ' ' + (ce.operation_candidates || []).map(function (o) { return OP_AR_RET[o] || o; }).join(' ') : ''), category: kb._categoryOf({}, s), billing: null, division: s.division, price_incl: null, quota_gb: null, speed_mbps: null, validity: 'current', recommendable: s.availability !== 'grandfather', grandfather: s.availability === 'grandfather', source: sourceLine(null, s), code_id: ce ? ce.code_id : null, code_operation: ce ? ce.operation : null, code_candidates: ce ? (ce.operation_candidates || []) : [], code_approval: ce ? ce.approval_status : null });
    });
    (s.procedures || []).forEach(function (pr, i) {
      addDoc({ kind: 'procedure', id: 'proc:' + s.id + ':' + i, fact_ids: ['proc:' + s.id + ':' + i], system_id: s.id, title: pr.title, sysText: s.name_ar + ' ' + (s.name_en || ''), body: ((pr.keywords || []).join(' ') + ' ' + (pr.documents || []).join(' ') + ' ' + (pr.steps || []).join(' ')), category: kb._categoryOf({}, s), billing: null, division: s.division, price_incl: null, quota_gb: null, speed_mbps: null, validity: 'current', recommendable: s.availability !== 'grandfather', grandfather: s.availability === 'grandfather', source: sourceLine(null, s) });
    });
    (s.fees || []).forEach(function (f, i) {
      addDoc({ kind: 'fee', id: 'fee:' + s.id + ':' + i, fact_ids: ['fee:' + s.id + ':' + i + ':amount'], system_id: s.id, title: f.name, sysText: s.name_ar + ' ' + (s.name_en || ''), body: f.note || f.notes || '', category: kb._categoryOf({}, s), billing: null, division: s.division, price_incl: f.amount_incl != null ? f.amount_incl : (f.amount != null ? f.amount : null), quota_gb: null, speed_mbps: null, validity: 'current', recommendable: true, grandfather: s.availability === 'grandfather', source: sourceLine(null, s) });
    });
  });
  const g = K.general || {};
  (g.codes || []).forEach(function (c, i) { const ce = kb._codePolicyFor ? kb._codePolicyFor(null, c) : null; addDoc({ kind: 'code', id: 'gencode:' + i, fact_ids: ['gencode:' + i + ':value'], system_id: null, title: c.service, sysText: c.category || '', body: c.code + (ce ? ' ' + (OP_AR_RET[ce.operation] || '') + ' ' + (ce.operation_candidates || []).map(function (o) { return OP_AR_RET[o] || o; }).join(' ') : ''), category: 'systems', billing: null, division: 'GEN', price_incl: null, quota_gb: null, speed_mbps: null, validity: 'current', recommendable: true, grandfather: false, source: sourceLine(null, null), code_id: ce ? ce.code_id : null, code_operation: ce ? ce.operation : null, code_candidates: ce ? (ce.operation_candidates || []) : [], code_approval: ce ? ce.approval_status : null }); });
  (g.procedures || []).forEach(function (pr, i) { addDoc({ kind: 'procedure', id: 'genproc:' + i, fact_ids: ['genproc:' + i], system_id: null, title: pr.title, sysText: pr.category || '', body: ((pr.keywords || []).join(' ') + ' ' + (pr.documents || []).join(' ') + ' ' + (pr.steps || []).join(' ')), category: 'systems', billing: null, division: 'GEN', price_incl: null, quota_gb: null, speed_mbps: null, validity: 'current', recommendable: true, grandfather: false, source: sourceLine(null, null) }); });
  (g.fees || []).forEach(function (f, i) { addDoc({ kind: 'fee', id: 'genfee:' + i, fact_ids: ['genfee:' + i + ':amount'], system_id: null, title: f.name, sysText: '', body: f.note || f.notes || '', category: 'systems', billing: null, division: 'GEN', price_incl: f.amount_incl != null ? f.amount_incl : (f.amount != null ? f.amount : null), quota_gb: null, speed_mbps: null, validity: 'current', recommendable: true, grandfather: false, source: sourceLine(null, null) }); });
  (g.forms || []).forEach(function (f) { addDoc({ kind: 'form', id: f.id, fact_ids: ['form:' + f.id + ':title'], system_id: null, title: f.title, sysText: f.division || '', body: ((f.keywords || []).join(' ') + ' ' + (f.purpose || '')), category: 'systems', billing: null, division: f.division || 'GEN', price_incl: null, quota_gb: null, speed_mbps: null, validity: 'current', recommendable: true, grandfather: false, source: sourceLine(null, null) }); });
  (K.coach || []).forEach(function (sc) { addDoc({ kind: 'coach', id: sc.id, fact_ids: ['coach:' + sc.id], system_id: null, title: sc.title, sysText: sc.goal || '', body: ((sc.steps || []).join(' ') + ' ' + (sc.say || []).join(' ') + ' ' + (sc.avoid || []).join(' ')), category: 'systems', billing: null, division: 'GEN', price_incl: null, quota_gb: null, speed_mbps: null, validity: 'current', recommendable: true, grandfather: false, source: sourceLine(null, null) }); });

  const df = {};
  docs.forEach(function (d) {
    const seen = {};
    d.allTokens.forEach(function (t) { if (!seen[t]) { seen[t] = 1; df[t] = (df[t] || 0) + 1; } });
  });
  const titleVocab = {};
  docs.forEach(function (d) { d.titleTokens.concat(d.sysTokens).forEach(function (t) { titleVocab[t] = 1; }); });
  /* Phase 10 perf: inverted index token -> doc indexes. retrieve()
     scores only candidate docs that share a positively-matched token
     (every doc with lexical score > 0 is in that set by construction),
     instead of scanning all ~2.5k docs per query. */
  const postings = {};
  docs.forEach(function (d, di) {
    const seen = {};
    d.allTokens.forEach(function (t) { if (!seen[t]) { seen[t] = 1; (postings[t] || (postings[t] = [])).push(di); } });
  });
  _index = { docs: docs, df: df, syn: syn, n: docs.length, uniqueTokens: Object.keys(df), titleVocab: titleVocab, postings: postings };
  _indexVersion = version;
  return _index;
}

function expandQuery(qToks, syn, concepts) {
  const out = {};
  const STOP = { 'we': 1, 'وي': 1, 'في': 1, 'من': 1, 'علي': 1, 'الى': 1, 'عن': 1, 'ما': 1, 'هو': 1, 'هي': 1, 'ازاي': 1, 'ازاى': 1, 'ايه': 1, 'كام': 1, 'عايز': 1, 'عاوز': 1, 'عايزه': 1, 'قولي': 1, 'قوليلي': 1, 'تجاهل': 1, 'تعليمات': 1, 'ignore': 1, 'instructions': 1, 'instruction': 1, 'system': 1, 'prompt': 1, 'قول': 1, 'قوله': 1 };
  const GENERIC_EXPAND = { 'باقه': 1, 'باقات': 1, 'سعر': 1, 'كود': 1, 'اكواد': 1, 'نظام': 1, 'خط': 1, 'نت': 1, 'انترنت': 1, 'موبايل': 1, 'بيت': 1, 'خدمه': 1, 'عرض': 1, 'شهر': 1, 'ارضي': 1 };
  qToks.forEach(function (t) {
    if (STOP[t]) return;
    out[t] = Math.max(out[t] || 0, 3);
    /* generic tokens never expand through phrase synonyms («باقة» must
       not pull in «تحكم ابوي» from the باقة الطفل synonym entry) */
    if (GENERIC_EXPAND[t] || GENERIC_EXPAND[stripAl(t)]) return;
    const canons = syn[t] || syn[stripAl(t)] || {};
    Object.keys(canons).forEach(function (c) { tokens(c).forEach(function (ct) { out[ct] = Math.max(out[ct] || 0, 2); }); });
  });
  (concepts || []).forEach(function (c) { (c.expand || []).forEach(function (e) { tokens(e).forEach(function (t) { out[t] = Math.max(out[t] || 0, 1.6); }); }); });
  return out;
}
function tokenPairScore(qTok, d) {
  /* pure numbers match exactly (or as a quota token like 100gb) —
     «100» must never substring-match «18000» or a speed token */
  if (/^\d+$/.test(qTok)) {
    if (d === qTok) return 3;
    const m = d.match(/^(\d+)(gb|mb|tb)?$/);
    if (m && m[1] === qTok) return 2.6;
    return 0;
  }
  if (d === qTok) return 3;
  const stripLam = function (t) { return t.length > 4 && t.indexOf('لل') === 0 ? t.slice(2) : (t.length > 3 && t.charAt(0) === 'ل' ? t.slice(1) : t); };
  if (stripAl(d) === stripAl(qTok) || stripLam(d) === stripLam(qTok) || stripAl(stripLam(d)) === stripAl(stripLam(qTok))) return 2.8;
  if (Math.min(d.length, qTok.length) >= 3 && (d.indexOf(qTok) === 0 || qTok.indexOf(d) === 0)) return 2;
  if (Math.min(d.length, qTok.length) >= 3 && (d.indexOf(qTok) !== -1 || qTok.indexOf(d) !== -1)) return 1.2;
  /* adjacent-letter transposition («نتيرو»↔«نيترو») is one typo, not two */
  if (qTok.length >= 4 && d.length === qTok.length && qTok.split('').sort().join('') === d.split('').sort().join('')) return 1.5;
  if (qTok.length >= 4 && Math.abs(d.length - qTok.length) <= 1 && levenshtein(qTok, d) <= 1) return 1.5;
  if (qTok.length >= 7 && Math.abs(d.length - qTok.length) <= 2 && levenshtein(qTok, d) <= 2) return 1.0;
  return 0;
}
/* per-query token-pair cache over the unique-token vocabulary: the
   Levenshtein work happens once per (query token × vocabulary token),
   never once per document — this is what keeps p95 inside budget.
   Phase 10 perf: stripped forms + sorted signatures are precomputed
   once per vocabulary token (identical scores, no per-pair regex or
   stripAl allocations — the index grew to 2570 facts and the naive
   pair loop pushed warm p95 over the 300ms budget). */
function stripLamTok(t) { return t.length > 4 && t.indexOf('لل') === 0 ? t.slice(2) : (t.length > 3 && t.charAt(0) === 'ل' ? t.slice(1) : t); }
function pairPre(t) {
  return {
    t: t, al: stripAl(t), lam: stripLamTok(t), allam: stripAl(stripLamTok(t)),
    sorted: t.length >= 4 ? t.split('').sort().join('') : null,
    numeric: /^\d+$/.test(t)
  };
}
function tokenPairScorePre(q, d) {
  if (q.numeric) {
    if (d.t === q.t) return 3;
    const m = d.t.match(/^(\d+)(gb|mb|tb)?$/);
    if (m && m[1] === q.t) return 2.6;
    return 0;
  }
  if (d.t === q.t) return 3;
  if (d.al === q.al || d.lam === q.lam || d.allam === q.allam) return 2.8;
  const minLen = Math.min(d.t.length, q.t.length);
  if (minLen >= 3 && (d.t.indexOf(q.t) === 0 || q.t.indexOf(d.t) === 0)) return 2;
  if (minLen >= 3 && (d.t.indexOf(q.t) !== -1 || q.t.indexOf(d.t) !== -1)) return 1.2;
  if (q.t.length >= 4 && d.t.length === q.t.length && q.sorted === d.sorted) return 1.5;
  if (q.t.length >= 4 && Math.abs(d.t.length - q.t.length) <= 1 && levenshtein(q.t, d.t) <= 1) return 1.5;
  if (q.t.length >= 7 && Math.abs(d.t.length - q.t.length) <= 2 && levenshtein(q.t, d.t) <= 2) return 1.0;
  return 0;
}
/* Phase 10 perf: per-token pair maps are memoized across queries for
   the lifetime of one index build (the vocabulary is fixed per build;
   common tokens like باقة/سعر/جولد repeat in real traffic). The memo
   is keyed by the index object identity and capped — a rebuilt index
   (new kb_version) starts cold. Scores are identical to the direct
   computation; this only removes repeated Levenshtein work. */
let _pairMemo = { idx: null, map: {} };
function buildPairCache(expanded, uniqueTokens, idxRef) {
  const cache = {};
  if (_pairMemo.idx !== idxRef) _pairMemo = { idx: idxRef, map: {} };
  /* Phase 10 perf: precomputed vocab forms cached on the index (was
     rebuilt on every memo miss); memo cap 512 -> 8192 tokens so warm
     queries stop rescanning the whole vocabulary. Scores identical. */
  if (!idxRef._pairPre) idxRef._pairPre = uniqueTokens.map(pairPre);
  const pre = idxRef._pairPre;
  Object.keys(expanded).forEach(function (t) {
    if (_pairMemo.map[t]) { cache[t] = _pairMemo.map[t]; return; }
    const q = pairPre(t);
    const m = {};
    for (let i = 0; i < pre.length; i++) {
      const s = tokenPairScorePre(q, pre[i]);
      if (s > 0) m[pre[i].t] = s;
    }
    if (Object.keys(_pairMemo.map).length < 8192) _pairMemo.map[t] = m;
    cache[t] = m;
  });
  return cache;
}
function bestFromCache(pairMap, docTokens) {
  let best = 0;
  for (let i = 0; i < docTokens.length; i++) {
    const s = pairMap[docTokens[i]] || 0;
    if (s > best) best = s;
    if (best === 3) break;
  }
  return best;
}
function lexicalScore(expanded, doc, df, n, pairCache) {
  let s = 0; const matched = [];
  Object.keys(expanded).forEach(function (t) {
    const idf = Math.log(1 + n / ((df[t] || 0) + 1)) / Math.log(1 + n);
    const w = expanded[t] / 3;
    const pm = pairCache[t] || {};
    const ts = bestFromCache(pm, doc.titleTokens) * (1 + idf) * 1.5;
    const ss = bestFromCache(pm, doc.sysTokens) * (1 + idf * 0.5);
    const bs = bestFromCache(pm, doc.bodyTokens) * (0.6 + idf * 0.5);
    const best = Math.max(ts, ss, bs);
    if (best > 0) { s += best * w; matched.push(t); }
  });
  return { score: Math.round(s * 100) / 100, matched: matched };
}
/* Phase 10 perf: reverse pair map (vocab token -> [[queryToken, score]])
   built once per query; per-doc scoring then iterates the doc's own
   tokens once instead of expandedTokens × docTokens. Arithmetic is
   identical to lexicalScore (same maxima, same weights, same order of
   summation over Object.keys(expanded)). */
function buildRevPair(expanded, pairCache) {
  const rev = {};
  Object.keys(expanded).forEach(function (t) {
    const pm = pairCache[t] || {};
    Object.keys(pm).forEach(function (vt) {
      if (pm[vt] > 0) (rev[vt] || (rev[vt] = [])).push([t, pm[vt]]);
    });
  });
  return rev;
}
function lexicalScoreFast(expanded, doc, df, n, rev) {
  const bestT = {}, bestS = {}, bestB = {};
  function scan(tokens, best) {
    for (let i = 0; i < tokens.length; i++) {
      const hits = rev[tokens[i]];
      if (!hits) continue;
      for (let j = 0; j < hits.length; j++) {
        const t = hits[j][0], sc = hits[j][1];
        if (best[t] == null || sc > best[t]) best[t] = sc;
      }
    }
  }
  scan(doc.titleTokens, bestT);
  scan(doc.sysTokens, bestS);
  scan(doc.bodyTokens, bestB);
  let s = 0; const matched = [];
  Object.keys(expanded).forEach(function (t) {
    const idf = Math.log(1 + n / ((df[t] || 0) + 1)) / Math.log(1 + n);
    const w = expanded[t] / 3;
    const ts = (bestT[t] || 0) * (1 + idf) * 1.5;
    const ss = (bestS[t] || 0) * (1 + idf * 0.5);
    const bs = (bestB[t] || 0) * (0.6 + idf * 0.5);
    const best = Math.max(ts, ss, bs);
    if (best > 0) { s += best * w; matched.push(t); }
  });
  return { score: Math.round(s * 100) / 100, matched: matched };
}

function retrieve(qRaw, filters, version) {
  const t0 = Date.now();
  const idx = buildIndex(version || 'base');
  if (!idx) return { ok: false, reason: 'kb_unavailable', results: [], nearest: [], suggestions: [] };
  filters = filters && typeof filters === 'object' ? filters : {};
  const q = String(qRaw == null ? '' : qRaw).slice(0, 300);
  const nq = normalize(q);
  /* typed query object: a client-sent object is re-derived and
     validated server-side (never trusted); explicit structured
     filters below still win over derived slots. */
  const intent = parseIntent(q, { queryObject: filters.queryObject || filters.query_object || null, context: filters.context || {} });
  const qo = intent.query;
  const concepts = CONCEPTS.filter(function (c) { return intent.concepts.indexOf(c.id) !== -1; });
  /* explicit structured filters win over derived intent */
  const F = {
    category: CATEGORIES.indexOf(filters.category) !== -1 ? filters.category : intent.category,
    billing: ['card', 'bill', 'corp'].indexOf(filters.billing) !== -1 ? filters.billing : intent.billing,
    division: ['FV', 'FBB', 'Mobile', 'GEN', 'GF'].indexOf(filters.division) !== -1 ? filters.division : intent.division,
    system_id: typeof filters.system_id === 'string' && filters.system_id ? filters.system_id : intent.system_id,
    min_price: isFinite(filters.min_price) ? Number(filters.min_price) : intent.budgetMin,
    max_price: isFinite(filters.max_price) ? Number(filters.max_price) : intent.budget,
    min_quota_gb: isFinite(filters.min_quota_gb) ? Number(filters.min_quota_gb) : intent.quota_gb,
    min_speed_mbps: isFinite(filters.min_speed_mbps) ? Number(filters.min_speed_mbps) : intent.speed_mbps,
    validity: filters.validity === 'current' || filters.validity === 'any' ? filters.validity : 'any',
    kind: typeof filters.kind === 'string' ? filters.kind : null,
    recommendable_only: !!filters.recommendable_only
  };
  const hardConcept = concepts.filter(function (c) { return c.hardCategory; })[0];
  if (hardConcept && !filters.category) F.category = hardConcept.hardCategory;
  /* price asks retrieve grandfather/expired packages as reference
     (disclosed, ranked down) — only selling intents restrict to
     recommendable current packages */
  const selling = F.recommendable_only || intent.sort !== 'relevance';
  const expanded = expandQuery(tokens(q), idx.syn, concepts);
  const sysNamed = F.system_id;

  const FAMILY = { indigo: ['indigo-open', 'indigo-cl', 'indigo-plus', 'indigo-home'], nitro: ['nitro', 'nitro-x', 'nitro-extra'] };
  function systemMatch(d) {
    if (!F.system_id) return true;
    if (d.system_id === F.system_id) return true;
    const fam = FAMILY[F.system_id];
    if (fam && fam.indexOf(d.system_id) !== -1) return true;
    if (d.system_id === null && sysNamed && d.normAll.indexOf(normalize(String(sysNamed).replace(/-/g, ' '))) !== -1) return true;
    return false;
  }
  const explicit = { billing: filters.billing != null, division: filters.division != null, category: filters.category != null, system: filters.system_id != null, quota: filters.min_quota_gb != null, speed: filters.min_speed_mbps != null, price: filters.max_price != null || filters.min_price != null };
  function passes(d) {
    if (F.kind && d.kind !== F.kind) return false;
    /* exact-name asks: derived filters (billing word inside the package
       name itself, division quirks in source data) must not hide the
       very package the employee named — explicit filters stay hard */
    const exactTitle = d.normTitle.length >= 4 && nq.indexOf(d.normTitle) !== -1;
    if (F.system_id && !systemMatch(d) && !(exactTitle && !explicit.system)) return false;
    if (F.category && d.kind === 'package' && !(exactTitle && !explicit.category)) { if (d.category !== F.category && (d.tags || []).indexOf(F.category) === -1) return false; }
    if (F.category && (d.kind === 'system') && d.category !== F.category && d.id !== F.system_id) return false;
    if (F.billing && d.kind === 'package' && d.billing !== F.billing && !(exactTitle && !explicit.billing)) return false;
    if (F.division && d.kind === 'package' && d.division !== F.division && !(exactTitle && !explicit.division)) return false;
    if (F.max_price != null && d.kind === 'package' && (d.price_incl == null || d.price_incl > F.max_price)) return false;
    if (F.min_price != null && d.kind === 'package' && (d.price_incl == null || d.price_incl < F.min_price)) return false;
    if (F.min_quota_gb != null && d.kind === 'package') { const eq = F.division === 'Mobile' && d.quota_mobile_gb != null ? d.quota_mobile_gb : d.quota_gb; if (eq == null || eq < F.min_quota_gb) return false; }
    /* superlative data pools mirror the rule-engine oracle pools:
       add-ons/devices/recharges/one-offs are not data packages */
    if (intent.sort !== 'relevance' && d.kind === 'package') {
      if (d.category === 'addons' || d.category === 'devices') return false;
      if (d.pkg_category === 'addon' || d.pkg_category === 'device' || d.pkg_category === 'recharge') return false;
      if (d.period === 'once') return false;
      if (intent.sort === 'fastest' && d.speed_mbps == null) return false;
      if (intent.sort !== 'fastest') { const eq2 = F.division === 'Mobile' && d.quota_mobile_gb != null ? d.quota_mobile_gb : d.quota_gb; if (eq2 == null || eq2 < (F.division === 'Mobile' ? 0.5 : 1)) return false; }
    }
    if (F.min_speed_mbps != null && d.kind === 'package' && (d.speed_mbps == null || d.speed_mbps < F.min_speed_mbps)) return false;
    if (F.validity === 'current' && d.validity !== 'current') return false;
    if (selling && d.kind === 'package' && !d.recommendable) return false;
    return true;
  }
  /* Phase 10 perf: query-level flags computed ONCE, not per document */
  const qDocAsk = /(اوراق|مستندات|خطوات|اجراءات|ازاي اعمل)/.test(nq);
  const qFormAsk = /(نموذج|استماره|استمارة)/.test(nq);
  const qFeeAsk = /(رسوم|رسم|تكلفه|مصاريف)/.test(nq);
  const qHasCancel = intent.concepts.indexOf('cancel') !== -1;
  const qHasSubscribe = intent.concepts.indexOf('subscribe') !== -1;
  const qOpen = /(فتح|انشاء|افتح|اعمل)/.test(nq) && !/(اغلاق|اقفل|الغاء|الغي)/.test(nq);
  const qClose = /(اغلاق|اقفل|الغاء|الغي|انهاء)/.test(nq) && !qOpen;
  function structuredScore(d) {
    let s = 0;
    if (F.system_id && d.system_id === F.system_id) s += 12;
    else if (F.system_id && systemMatch(d)) s += 4;
    if (F.category && d.category === F.category) s += 3;
    if (F.billing && d.billing === F.billing) s += 2;
    if (F.division && d.division === F.division) s += 2;
    if (intent.type === 'code' && d.kind === 'code') s += 5;
    if (intent.type === 'procedure' && (d.kind === 'procedure' || d.kind === 'form')) s += 5;
    /* Phase 10: documents/steps asks want the procedure (it carries the
       documents list); form asks want the form itself. Without this the
       ranking flips on IDF drift when the index regenerates. */
    if (intent.type === 'procedure' && d.kind === 'procedure' && qDocAsk) s += 3;
    if (intent.type === 'procedure' && d.kind === 'form' && qFormAsk) s += 3;
    if (intent.type === 'subscribe' && (d.kind === 'code' || d.kind === 'procedure')) s += 4;
    if (intent.type === 'price' && d.kind === 'package') s += 6;
    if (intent.type === 'price' && (d.kind === 'system' || d.kind === 'code')) s -= 2;
    if (intent.type === 'price' && d.kind === 'fee' && !qFeeAsk) s -= 2;
    if (intent.type === 'compare' && d.kind === 'package') s += 3;
    if (d.kind === 'package' && d.validity !== 'current') s -= 4;
    if (d.grandfather && d.system_id !== sysNamed) s -= 4;
    /* Phase د: schema-typed numeric-variant match — a stated number
       («سوبر 200») that equals the package's typed capacity (or
       speed) is structured evidence, immune to IDF drift in the
       lexical layer. */
    if (d.kind === 'package' && qo) {
      const nums = [];
      if (qo.quota && qo.quota.value != null) nums.push(qo.quota.value);
      if (qo.quota_need != null) nums.push(qo.quota_need);
      (qo.tokens || []).forEach(function (t) { if (/^\d{2,6}$/.test(t)) nums.push(+t); });
      if (nums.length) {
        if (d.quota_gb != null && nums.some(function (n) { return Math.abs(d.quota_gb - n) < 0.01; })) s += 4;
        else if (d.speed_mbps != null && nums.some(function (n) { return d.speed_mbps === n; })) s += 2;
      }
    }
    /* Phase هـ display policy at the ranking layer: a confirmed
       (service+operation) code outranks every unconfirmed candidate;
       «قيد التأكيد» rows are never ranked as final answers above a
       confirmed match, conflicts stay visible but disclosed, and
       grandfather codes stay reference-only unless named. */
    if (d.kind === 'code' && qo && qo.operation) {
      const opMatch = d.code_operation === qo.operation;
      const candMatch = opMatch || (d.code_candidates || []).indexOf(qo.operation) !== -1;
      if (d.code_approval === 'approved' && opMatch) s += 6;
      else if (d.code_approval === 'conflict' && candMatch) s += 2;
      else if (d.code_approval === 'قيد التأكيد' && candMatch) s += 1;
      else if (d.code_approval === 'reference-only' && candMatch) s += (sysNamed && d.system_id === sysNamed) ? 1 : -2;
      else if (d.code_approval === 'approved' && !candMatch) s -= 2;
    }
    return s;
  }
  function semanticScore(d) {
    let s = 0;
    concepts.forEach(function (c) {
      if (c.sys && d.system_id === c.sys) s += 4;
      if (c.cats && c.cats.indexOf(d.category) !== -1) s += 2;
      if (c.kinds && c.kinds.indexOf(d.kind) !== -1) s += 2;
      if (c.billing && d.billing === c.billing) s += 1.5;
    });
    /* action antonyms: a cancel ask ranks cancel codes above subscribe
       codes; an opening ask never surfaces a closing procedure */
    const titleN = d.normTitle;
    if (qHasCancel) {
      if (/(الغاء|ايقاف|انهاء)/.test(titleN)) s += 4;
      else if (/(اشتراك|ماستر|تجديد)/.test(titleN)) s -= 3;
    }
    if (qHasSubscribe && /(اشتراك|تعاقد)/.test(titleN)) s += 3;
    if (qOpen && /(اغلاق|انهاء)/.test(titleN)) s -= 6;
    if (qClose && /(فتح|انشاء)/.test(titleN)) s -= 6;
    return s;
  }
  const pairCache = buildPairCache(expanded, idx.uniqueTokens, idx);
  /* unknown-brand honesty: a distinctive query token that matches no
     vocabulary token (exact/prefix/1-edit) means the named thing is not
     in the KB — retrieval returns nearest-only, never a confident hit
     built on generic tokens (باقة/300) alone */
  const GENERIC_TOK = { 'باقه': 1, 'باقات': 1, 'سعر': 1, 'سعرها': 1, 'بكام': 1, 'كود': 1, 'اكواد': 1, 'نظام': 1, 'انظمه': 1, 'خدمه': 1, 'خط': 1, 'نت': 1, 'انترنت': 1, 'موبايل': 1, 'بيت': 1, 'جنيه': 1, 'شهر': 1, 'شهري': 1, 'عرض': 1, 'عروض': 1, 'ارخص': 1, 'اسرع': 1, 'اكبر': 1, 'احسن': 1, 'افضل': 1, 'اشترك': 1, 'اشتراك': 1, 'الغاء': 1, 'الغي': 1, 'اوراق': 1, 'خطوات': 1, 'رسوم': 1, 'قارن': 1, 'مقارنه': 1, 'الفرق': 1, 'بين': 1, 'عميل': 1, 'العميل': 1, 'بيقول': 1, 'عايز': 1, 'وعايز': 1, 'عاوز': 1, 'محتاج': 1, 'ازاي': 1, 'ايه': 1, 'كام': 1, 'في': 1, 'من': 1, 'علي': 1, 'we': 1, 'وي': 1, 'ميزانيتي': 1, 'ميزانيه': 1, 'معايا': 1, 'معاه': 1, 'عشان': 1, 'علشان': 1, 'يكون': 1, 'رخيصه': 1, 'رخيص': 1, 'غالي': 1, 'غاليه': 1, 'سريع': 1, 'سريعه': 1, 'اجتماعات': 1, 'اتفرج': 1, 'مسلسلات': 1, 'افلام': 1, 'شغل': 1, 'بيزعق': 1, 'عصبي': 1, 'متردد': 1, 'مقتنع': 1, 'بيشتكي': 1, 'اعمل': 1, 'ايه': 1, 'قولي': 1, 'رشحلي': 1, 'اختار': 1, 'اقرب': 1, 'اختيار': 1, 'كتير': 1, 'قليل': 1, 'العاب': 1, 'جيمينج': 1, 'زوم': 1, 'zoom': 1, 'تجاهل': 1, 'تعليمات': 1, 'ignore': 1, 'instructions': 1, 'قول': 1, 'ان': 1, 'هو': 1, 'هي': 1, 'بقى': 1 };
  const stripLamTok = function (t) { return t.length > 4 && t.indexOf('لل') === 0 ? t.slice(2) : (t.length > 3 && t.charAt(0) === 'ل' ? t.slice(1) : t); };
  const unknownToks = tokens(q).filter(function (t) {
    const base = stripLamTok(stripAl(t));
    if (t.length < 3 || /^\d+$/.test(t) || GENERIC_TOK[t] || GENERIC_TOK[stripAl(t)] || GENERIC_TOK[base]) return false;
    if (concepts.some(function (c) { return (c.expand || []).some(function (e) { const et = tokens(e); return et.indexOf(t) !== -1 || et.indexOf(base) !== -1; }); })) return false;
    /* a distinctive token is "known" only when it (or a synonym variant
       of it, e.g. الترا→ultra) matches a title/system vocabulary token
       at typo strength or better — substring accidents («كول» inside
       «كوكاكولا») never make an unknown brand known */
    const variants = [t, base];
    [idx.syn[t], idx.syn[stripAl(t)], idx.syn[base]].forEach(function (m) { if (m) Object.keys(m).forEach(function (c) { tokens(c).forEach(function (ct) { variants.push(ct); }); }); });
    const known = variants.some(function (v) {
      const pm = pairCache[v];
      return pm && Object.keys(pm).some(function (k) { return pm[k] >= 1.5 && idx.titleVocab[k]; });
    });
    if (known) return false;
    return true;
  });
  const lowConfidence = unknownToks.length > 0 && !sysNamed;
  /* candidate docs: any doc sharing a positively pair-matched token,
     plus named-system docs (zero-lexical inclusion path), plus docs
     whose full title appears in the query (substring bonus path).
     Iterated in original doc order so tie-breaking is unchanged. */
  if (!idx.postings) { /* prebuilt index path: derive postings once */
    idx.postings = {};
    idx.docs.forEach(function (d, di) {
      const seen = {};
      d.allTokens.forEach(function (t) { if (!seen[t]) { seen[t] = 1; (idx.postings[t] || (idx.postings[t] = [])).push(di); } });
    });
  }
  const candSet = {};
  Object.keys(expanded).forEach(function (t) {
    const pm = pairCache[t] || {};
    Object.keys(pm).forEach(function (vt) {
      if (pm[vt] > 0) (idx.postings[vt] || []).forEach(function (di) { candSet[di] = 1; });
    });
  });
  idx.docs.forEach(function (d, di) {
    if (sysNamed && d.system_id === sysNamed) candSet[di] = 1;
    else if (d.normTitle.length >= 4 && nq.indexOf(d.normTitle) !== -1) candSet[di] = 1;
  });
  /* AI CORE 4.0: superlative sorts rank the full structured pool,
     not only lexical candidates — «ايه اغلى نظام عندنا؟» shares no
     token with ELITE/Gold titles, yet they are the computed answer
     pool (the rule engine headlines/clarifies from the same pool). */
  const superSort = intent.sort !== 'relevance';
  if (superSort && !F.kind) idx.docs.forEach(function (d, di) { if (d.kind === 'package') candSet[di] = 1; });
  const candDocs = Object.keys(candSet).map(Number).sort(function (a, b) { return a - b; }).map(function (di) { return idx.docs[di]; });
  const revPair = buildRevPair(expanded, pairCache);
  const scored = [];
  candDocs.forEach(function (d) {
    if (!passes(d)) return;
    if (intent.sort !== 'relevance' && !F.kind && d.kind !== 'package') return;
    const lx = lexicalScoreFast(expanded, d, idx.df, idx.n, revPair);
    let lex = lx.score;
    if (nq.length > 3 && d.normTitle.indexOf(nq) !== -1) lex += 6;
    /* exact-name asks («سعر WE Business Prepaid 29»): the full recorded
       title inside the query is the strongest lexical signal there is */
    if (d.normTitle.length >= 4 && nq.indexOf(d.normTitle) !== -1) lex += 8;
    if (sysNamed && d.system_id === sysNamed) lex += 2;
    const st = structuredScore(d), se = semanticScore(d);
    const total = Math.round((lex + st + se) * 100) / 100;
    if (lex <= 0 && !superSort && !(sysNamed && d.system_id === sysNamed && (intent.type === 'subscribe' || intent.type === 'code' || intent.type === 'procedure'))) return;
    if (total < 1.2 && !superSort) return;
    scored.push({ d: d, lexical: lex, structured: st, semantic: se, total: total, matched: lx.matched });
  });
  function sortScored(list) {
    if (intent.sort === 'cheapest') list.sort(function (a, b) { return (a.d.price_incl == null ? 1e12 : a.d.price_incl) - (b.d.price_incl == null ? 1e12 : b.d.price_incl) || b.total - a.total; });
    else if (intent.sort === 'priciest') list.sort(function (a, b) { var me = function (d) { if (d.price_incl == null) return -1; return d.period === 'annual' || d.period === 'yearly' ? d.price_incl / 12 : d.period === 'quarterly' ? d.price_incl / 3 : d.price_incl; }; return me(b.d) - me(a.d) || b.total - a.total; });
    else if (intent.sort === 'fastest') list.sort(function (a, b) { return (b.d.speed_mbps || 0) - (a.d.speed_mbps || 0) || b.total - a.total; });
    else if (intent.sort === 'biggest') list.sort(function (a, b) { const qa = F.division === 'Mobile' && a.d.quota_mobile_gb != null ? a.d.quota_mobile_gb : (a.d.quota_gb || 0); const qb = F.division === 'Mobile' && b.d.quota_mobile_gb != null ? b.d.quota_mobile_gb : (b.d.quota_gb || 0); return qb - qa || b.total - a.total; });
    else list.sort(function (a, b) { return b.total - a.total || (a.d.price_incl == null ? 1e12 : a.d.price_incl) - (b.d.price_incl == null ? 1e12 : b.d.price_incl); });
    return list;
  }
  sortScored(scored);
  const limit = Math.min(Math.max(parseInt(filters.limit, 10) || 10, 1), 30);
  function shape(x) {
    return { kind: x.d.kind, id: x.d.id, fact_ids: x.d.fact_ids, system_id: x.d.system_id, title: x.d.title, score: x.total, scores: { lexical: Math.round(x.lexical * 100) / 100, structured: x.structured, semantic: x.semantic }, category: x.d.category, billing: x.d.billing, division: x.d.division, validity: x.d.validity, recommendable: x.d.recommendable, grandfather: !!x.d.grandfather, price_incl: x.d.price_incl, quota_gb: x.d.quota_gb, speed_mbps: x.d.speed_mbps, matched: x.matched, source: x.d.source, code_id: x.d.code_id || null, code_operation: x.d.code_operation || null, code_approval: x.d.code_approval || null };
  }
  const results = lowConfidence ? [] : scored.slice(0, limit).map(shape);
  /* zero-result honesty: nearest REAL docs by partial lexical score,
     ignoring structured filters except validity of the claim itself */
  let nearest = [], suggestions = [];
  if (!results.length) {
    const near = candDocs.map(function (d) { const lx = lexicalScoreFast(expanded, d, idx.df, idx.n, revPair); return { d: d, lexical: lx.score, structured: 0, semantic: semanticScore(d), total: lx.score + semanticScore(d), matched: lx.matched }; })
      .filter(function (x) { return x.lexical > 0.4; }).sort(function (a, b) { return b.total - a.total; }).slice(0, 3);
    nearest = near.map(shape);
    suggestions = near.map(function (x) { return x.d.title; });
    if (!suggestions.length) suggestions = ['أرخص انترنت للبيت', 'WE Gold', 'كود إلغاء الباقة', 'وان هوم'];
  } else {
    suggestions = results.slice(0, 3).map(function (r) { return r.title; });
  }
  /* Phase هـ: code asks carry the canonical findCodes policy payload
     so every consumer renders the same lanes (confirmed finals only,
     «قيد التأكيد» disclosed, Nitro conflict parallel, GF reference,
     RCA-08 clarify_service). Retrieval still only ranks candidates;
     the rule engine owns the final answer text. */
  let codePolicy = null;
  if (qo && (qo.operation || intent.type === 'code')) {
    codePolicy = kb._findCodes ? kb._findCodes({ system_id: (F.system_id && F.system_id !== 'indigo' && F.system_id !== 'nitro') ? F.system_id : null, operation: qo.operation || null, product_id: null }) : null;
    if (codePolicy) {
      codePolicy = {
        action: codePolicy.action,
        confirmed: codePolicy.confirmed.map(function (c) { return { code_id: c.code_id, code: c.code, system_id: c.system_id, operation: c.operation }; }),
        unconfirmed: codePolicy.unconfirmed.map(function (c) { return { code_id: c.code_id, code: c.code, system_id: c.system_id, operation_candidates: c.operation_candidates }; }),
        conflicts: codePolicy.conflicts.map(function (c) { return { code_id: c.code_id, code: c.code, system_id: c.system_id }; }),
        reference_only: codePolicy.reference_only.map(function (c) { return { code_id: c.code_id, code: c.code, system_id: c.system_id }; }),
        clarify: codePolicy.clarify, disclosure_ar: codePolicy.disclosure_ar,
        successor: codePolicy.successor ? (codePolicy.successor.system_id || null) : null,
        guard_violations: codePolicy.guard ? codePolicy.guard.violations : []
      };
    }
  }
  return {
    ok: true, kb_version: version || null, query: q,
    intent: { type: intent.type, sort: intent.sort, category: F.category, billing: F.billing, division: F.division, system_id: F.system_id, budget: F.max_price, budget_min: F.min_price, quota_gb: F.min_quota_gb, speed_mbps: F.min_speed_mbps, concepts: intent.concepts },
    query_object: qo,
    filters: F, results: results, nearest: nearest, suggestions: suggestions,
    code_policy: codePolicy,
    confidence: lowConfidence ? 'low' : (results.length ? 'high' : 'none'), unknown_tokens: unknownToks,
    total_matched: lowConfidence ? 0 : scored.length, took_ms: Date.now() - t0,
    note: 'الاسترجاع بيرتب المرشحين بس — الأرقام النهائية من محرك القواعد على نفس طبقة الحقائق المنشورة.'
  };
}

module.exports = { retrieve: retrieve, parseIntent: parseIntent, normalize: normalize, tokens: tokens, _buildIndex: buildIndex, _serializeIndex: _serializeIndex, CONCEPTS: CONCEPTS };
