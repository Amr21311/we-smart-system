/* WE Smart V2 — main app: systems taxonomy + login roles + admin. */
(function () {
  'use strict';
  var S = window.WEStore, A = window.WEAuth;
  var state = S.state;

  var view = 'dashboard';
  var viewParam = null;
  var session = null;
  var compareSet = [];
  var charts = {};
  var targetMonth = monthKey(new Date());
  var logFilter = { q: '', cat: 'all' };
  var sysFilters = { period: 'all', billing: 'all', sort: 'price', q: '', capacity: 'all' };
  var formsFilter = { div: 'all', q: '', src: 'all' };
  var generalTab = 'codes', generalQ = '';
  var adv = null;
  var advMode = 'chat';
  var chatCtx = {};
  var chatMsgs = S.LS.get('chat', []);

  var TARGET_CATS = [
    { id: 'mobile', label: 'Mobile', icon: '📱' }, { id: 'gold', label: 'WE Gold', icon: '⭐' },
    { id: 'fbb', label: 'FBB', icon: '🌐' }, { id: 'fv', label: 'FV', icon: '☎️' },
    { id: 'wallet', label: 'Wallet', icon: '💼' }, { id: 'device', label: 'أجهزة', icon: '🖥️' },
    { id: 'service', label: 'خدمات', icon: '🧰' }, { id: 'revenue', label: 'إيراد (جنيه)', icon: '💰' }
  ];
  var CAT_LABEL = { mobile: 'موبايل', gold: 'WE Gold', fbb: 'إنترنت منزلي FBB', fv: 'خط أرضي FV', wallet: 'محفظة', device: 'جهاز', service: 'خدمة', revenue: 'إيراد فقط' };

  function isAdmin() { return session && session.role === 'admin'; }
  function monthKey(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
  function todayISO() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  /* universal admin text editing: data-bound texts carry a data-path key;
     js/textedit.js wraps static texts automatically. Numbers/prices/codes
     never go through dtk — they stay data-driven. */
  function dtk(key, text, slice) { return '<span data-tkey="' + esc(key) + '" data-dtext="1"' + (slice ? ' data-dslice="' + slice + '"' : '') + '>' + esc(text) + '</span>'; }
  function txAfterRender() { try { if (window.WEText) WEText.afterRender(); } catch (e) {} }
  /* numeric editing: every rendered data number carries its field key;
     derived numbers point at their base field (data-nderived) so tapping
     them edits the base value and the display recomputes */
  function nspan(nkey, html, derived) {
    if (!nkey) return html;
    return '<span data-nkey="' + esc(nkey) + '"' + (derived ? ' data-nderived="' + esc(derived) + '"' : '') + '>' + html + '</span>';
  }
  function priceFieldOf(p) {
    var e = S.effectivePackage(p);
    if (e.price_incl != null) return 'price_incl';
    if (e.price_egp != null) return 'price_egp';
    return e.price_excl != null ? 'price_excl' : 'price_excl_monthly';
  }
  function priceNKey(p) { return 'pkg:' + p.id + ':' + priceFieldOf(p); }
  function quotaNKey(p) {
    var e = S.effectivePackage(p);
    var mbNative = (e.quota_mb != null || e.mobile_internet_mb != null) && e.quota_total_gb == null && e.quota_gb == null && e.home_internet_gb == null && e.home_internet_super_gb == null;
    return 'pkg:' + p.id + ':' + (mbNative ? 'quota_mb' : 'quota_gb');
  }
  function minutesNKey(p) {
    var e = S.effectivePackage(p);
    var f = e.minutes_local_gov ? 'minutes_local_gov' : e.voice_minutes ? 'voice_minutes' : e.local_minutes_and_sms ? 'local_minutes_and_sms' : e.units ? 'units' : null;
    return f ? 'pkg:' + p.id + ':' + f : null;
  }
  function feeNKey(f, sys) {
    if (sys) { var i = (sys.fees || []).indexOf(f); return i >= 0 ? 'fee:' + sys.id + ':' + i + ':amount' : null; }
    var gi = (state.K.general.fees || []).indexOf(f);
    return gi >= 0 ? 'genfee:' + gi + ':amount' : null;
  }
  /* text-edit keys for data-bound renders that used to rely on the
     annotator's value-match alone (search results, knowledge hub,
     general library): explicit keys keep every data text editable even
     when its value is ambiguous or digit-bearing */
  function feeTextKey(f, sys) { var k = feeNKey(f, sys); return k ? k.replace(/:amount$/, ':name') : null; }
  function feeNotesKey(f, sys) { var k = feeNKey(f, sys); return k ? k.replace(/:amount$/, ':notes') : null; }
  function codeIdxOf(sys, item) {
    var list = sys ? (sys.codes || []) : (state.K.general.codes || []);
    for (var i = 0; i < list.length; i++) if (list[i].code === item.code && (list[i].service || list[i].desc || '') === (item.service || '')) return i;
    return -1;
  }
  function codeTextKey(item) { var i = codeIdxOf(item.system, item); if (i < 0) return null; return item.system ? 'code:' + item.system.id + ':' + i + ':service' : 'gencode:' + i + ':service'; }
  function codeNKeyFor(item) { var i = codeIdxOf(item.system, item); if (i < 0) return null; return item.system ? 'code:' + item.system.id + ':' + i + ':value' : 'gencode:' + i + ':value'; }
  function codeCatKey(item) { var i = codeIdxOf(null, item); return i >= 0 ? 'gencode:' + i + ':category' : null; }
  function procTextKey(proc, sys, field) {
    if (sys) { var i = (sys.procedures || []).indexOf(proc); return i >= 0 ? 'proc:' + sys.id + ':' + i + ':' + field : null; }
    var gi = (state.K.general.procedures || []).indexOf(proc);
    return gi >= 0 ? 'genproc:' + gi + ':' + field : null;
  }
  function dtkOr(key, text) { return key ? dtk(key, text) : esc(text); }
  /* href/src guard: quote-escape via esc() and allow only http(s), protocol-relative, or relative URLs (javascript:/data:/vbscript: etc. become '#') */
  function safeUrl(u) {
    var s = String(u == null ? '' : u).replace(/[\t\n\r]/g, '').trim();
    if (!s) return '#';
    if (/^(https?:)?\/\//i.test(s)) return esc(s);
    if (/^[a-z][a-z0-9+.-]*:/i.test(s.replace(/\s+/g, ''))) return '#';
    return esc(s);
  }

  /* ---------- redesign foundation: icons, trust state, price block ---------- */
  var weIcons = {
    search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.8-3.8"></path></svg>',
    layers: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 9 5-9 5-9-5 9-5Z"></path><path d="m3 13 9 5 9-5"></path></svg>',
    chat: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4Z"></path><path d="M8 9h8M8 13h5"></path></svg>',
    doc: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 2h8l4 4v16H6Z"></path><path d="M14 2v5h5M9 12h6M9 16h6"></path></svg>',
    doc2: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h7l4 4v14H7Z"></path><path d="M14 3v5h5M10 13h5M10 17h5"></path><path d="M4 7v14h13"></path></svg>',
    more: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"></circle><circle cx="12" cy="12" r="1.6"></circle><circle cx="19" cy="12" r="1.6"></circle></svg>',
    phone: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a12 12 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z"></path></svg>',
    home: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 11 9-8 9 8"></path><path d="M5 10v10h14V10M9 20v-6h6v6"></path></svg>',
    mobile: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="2" width="10" height="20" rx="2"></rect><path d="M11 18h2"></path></svg>',
    pin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s7-5.5 7-11a7 7 0 1 0-14 0c0 5.5 7 11 7 11Z"></path><circle cx="12" cy="10" r="2.5"></circle></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 12 5 5L20 6"></path></svg>',
    alert: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2 21h20Z"></path><path d="M12 9v5M12 17.5v.5"></path></svg>',
    clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path></svg>',
    gauge: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 14a8 8 0 1 1 16 0"></path><path d="m12 14 4-4"></path><path d="M4 18h16"></path></svg>',
    calendar: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"></rect><path d="M8 3v4M16 3v4M3 10h18"></path></svg>',
    compare: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3v18M16 3v18M3 8h5M3 16h5M16 8h5M16 16h5"></path></svg>',
    calc: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="2" width="14" height="20" rx="2"></rect><path d="M8 6h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15h.01"></path></svg>',
    target: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><circle cx="12" cy="12" r="5"></circle><circle cx="12" cy="12" r="1.5"></circle></svg>',
    settings: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><path d="M19 12a7 7 0 0 0-.1-1.2l2-1.5-2-3.4-2.3 1a7 7 0 0 0-2-1.2L14.2 3h-4l-.4 2.7a7 7 0 0 0-2 1.2l-2.3-1-2 3.4 2 1.5A7 7 0 0 0 5 12a7 7 0 0 0 .1 1.2l-2 1.5 2 3.4 2.3-1a7 7 0 0 0 2 1.2l.4 2.7h4l.4-2.7a7 7 0 0 0 2-1.2l2.3 1 2-3.4-2-1.5A7 7 0 0 0 19 12Z"></path></svg>',
    star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.7 5.5 6 .9-4.3 4.2 1 6-5.4-2.9-5.4 2.9 1-6L3.3 9.4l6-.9Z"></path></svg>',
    share: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><path d="m8.6 10.6 6.8-4.2M8.6 13.4l6.8 4.2"></path></svg>',
    edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"></path></svg>',
    trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"></path></svg>',
    bell: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z"></path><path d="M10 19a2 2 0 0 0 4 0"></path></svg>',
    upload: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m0 0 4 4m-4-4L8 8"></path><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"></path></svg>',
    filter: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16l-6 7v5l-4 2v-7Z"></path></svg>',
    copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"></rect><path d="M5 15V5a1 1 0 0 1 1-1h9"></path></svg>',
    info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M12 11v5M12 8v.01"></path></svg>',
    menu: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"></path></svg>',
    x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg>',
    sun: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4"></path></svg>',
    moon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 13.5A8.5 8.5 0 1 1 10.5 4 6.8 6.8 0 0 0 20 13.5Z"></path></svg>',
    logout: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3"></path><path d="m16 17 5-5-5-5M21 12H9"></path></svg>',
    eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"></path><circle cx="12" cy="12" r="3"></circle></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18"></path><path d="M10.6 6.1A9.8 9.8 0 0 1 12 6c6.5 0 10 6 10 6a17.6 17.6 0 0 1-2.9 3.2M6.6 6.9A16.9 16.9 0 0 0 2 12s3.5 6 10 6a9.8 9.8 0 0 0 3.4-.6"></path><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"></path></svg>',
    mail: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"></rect><path d="m3 7 9 6 9-6"></path></svg>',
    lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"></rect><path d="M8 11V7a4 4 0 0 1 8 0v4"></path><path d="M12 15.5v2"></path></svg>',
    enter: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-3"></path><path d="m10 17 5-5-5-5M15 12H3"></path></svg>',
    shield: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6l7-3Z"></path><path d="m9 12 2 2 4-4"></path></svg>',
    user: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"></circle><path d="M4 21c0-4 3.5-6 8-6s8 2 8 6"></path></svg>',
    chevD: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>',
    chevL: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"></path></svg>',
    chevR: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"></path></svg>',
    tag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-8 8-9-9Z"></path><circle cx="8" cy="8" r="1.6"></circle></svg>',
    book: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h13a1 1 0 0 1 1 1v17H6a2 2 0 0 1-2-2V4a1 1 0 0 1 1-1Z"></path><path d="M4 19a2 2 0 0 1 2-2h13"></path></svg>',
    wallet: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h13a1 1 0 0 1 1 1v2"></path><path d="M3 7v10a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1H5a2 2 0 0 1-2-2Z"></path><path d="M16.5 14h.01"></path></svg>',
    grid: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="2"></rect><rect x="13" y="3" width="8" height="8" rx="2"></rect><rect x="3" y="13" width="8" height="8" rx="2"></rect><rect x="13" y="13" width="8" height="8" rx="2"></rect></svg>',
    robot: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8V4"></path><circle cx="12" cy="3" r="1"></circle><rect x="5" y="8" width="14" height="11" rx="3"></rect><path d="M5 13H3M21 13h-2"></path><path d="M9.5 13.5h.01M14.5 13.5h.01"></path><path d="M9.5 16.5h5"></path></svg>',
    send: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 3 10.5 13.5"></path><path d="M21 3l-6.8 18-3.7-7.5L3 9.8 21 3Z"></path></svg>',
    refresh: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.6-6.3"></path><path d="M21 3v6h-6"></path></svg>',
    crown: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-1.6 9H4.6L3 8Z"></path><path d="M5 20h14"></path></svg>',
    flag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4"></path><path d="M5 4h13l-2.5 4L18 12H5"></path></svg>'
  };
  function weIcon(name, cls) {
    return '<span class="we-icon ' + esc(cls || '') + '" aria-hidden="true">' + (weIcons[name] || weIcons.doc) + '</span>';
  }
  /* WE brand mark: purple circle, white «we» (Phase 1 design system §1) */
  function weLogoMark() {
    return '<span class="we-logo-mark" aria-hidden="true"><svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="24" fill="#5125A8"/><text x="24" y="31.5" text-anchor="middle" font-family="Alexandria, Arial, sans-serif" font-size="19" font-weight="800" fill="#FFFFFF">we</text></svg></span>';
  }
  function displayPrice(p) {
    var pr = S.priceOf(p);
    if (pr != null) return { value: pr, derived: false, unrecorded: false };
    var ex = S.priceExclOf ? S.priceExclOf(p) : null;
    if (ex == null) return { value: null, derived: false, unrecorded: true };
    var sys = S.systemOfPackage(p.id);
    if (sys && sys.division === 'Mobile') return { value: null, derived: false, unrecorded: true, exclOnly: true };
    return { value: Math.round(ex * 1.14 * 100) / 100, derived: true, unrecorded: false };
  }
  function trustDateOf(e) {
    var off = e.official || null;
    if (e._edited && e._updated_at) return e._updated_at;
    if (off && off.checked) return off.checked;
    var m = /(\d{4}-\d{2}-\d{2})/.exec(String(e.price_confirmed || ''));
    if (m) return m[1];
    return e._updated_at || '';
  }
  function officialIsReferenceOnly(off) {
    return !!(off && /لا يُقارن|للمراجعة فقط|سعر أساسي/.test(String(off.note || '')));
  }
  function trustState(p) {
    var e = S.effectivePackage(p);
    var recorded = S.priceOf(p);
    var shown = displayPrice(p);
    var off = e.official || p.official || null;
    var base = { date: trustDateOf(e), note: p.official_note || '', derived: !!shown.derived, edited: !!e._edited };
    if (S.isGrandfather(p)) {
      var checking = S.availabilityOf(p) === 'check';
      return Object.assign(base, { cls: 'soft', dot: 'amber', state: 'gf', label: checking ? '⏳ قيد التأكيد — تأكد من التوفر قبل البيع' : '🕰️ Grandfather — للعملاء الحاليين' });
    }
    /* Phase 4: non-current offers never read as current prices */
    var _vs = S.validityState ? S.validityState(p) : 'current';
    if (_vs === 'expired') { var _v = S.validityOf(p); return Object.assign(base, { cls: 'warn', dot: 'warn', state: 'expired', label: '⌛ عرض منتهي' + (_v && _v.valid_to ? ' — ' + _v.valid_to : '') + ' — السعر آخر سعر معروف' }); }
    if (_vs === 'future') { var _vf = S.validityOf(p); return Object.assign(base, { cls: 'soft', dot: 'amber', state: 'future', label: '🗓️ عرض مستقبلي' + (_vf && _vf.valid_from ? ' يبدأ ' + _vf.valid_from : '') }); }
    if (_vs === 'withdrawn') return Object.assign(base, { cls: 'warn', dot: 'warn', state: 'withdrawn', label: '⏸️ غير منشور حاليًا — قيد المراجعة' });
    if (e.conflict_note && /^✅/.test(String(e.conflict_note).trim())) return Object.assign(base, { cls: 'ok', dot: 'ok', state: 'conflict_resolved', label: String(e.conflict_note) });
    if (e.conflict_note) return Object.assign(base, { cls: 'warn', dot: 'warn', state: 'conflict_open', label: '⚠️ تعارض — راجع BSS' });
    /* Phase 2: registry-driven disclosure (Gold staff price / Mix Plus 400) */
    var _disc = S.disclosureFor ? S.disclosureFor(p) : null;
    if (_disc) return Object.assign(base, { cls: 'warn', dot: 'warn', state: 'conflict_open', label: '⚠️ تعارض — راجع BSS', note: _disc });
    if (e.price_confirmed) return Object.assign(base, { cls: 'ok', dot: 'ok', state: 'price_confirmed', label: '✅ مؤكد — ' + e.price_confirmed });
    if (shown.derived) return Object.assign(base, { cls: 'warn', dot: 'warn', state: 'derived', label: 'سعر محسوب من قبل الضريبة ×1.14' });
    if (off && recorded == null) return Object.assign(base, { cls: 'warn', dot: 'warn', state: 'official_only', label: '⚠️ سعرنا غير مسجل' });
    if (officialIsReferenceOnly(off)) return Object.assign(base, { cls: 'soft', dot: 'soft', state: 'official_reference', label: 'سعر te.eg الأساسي للمراجعة فقط — سعرنا الشامل من بيانات الشركة', note: base.note || String(off.note || '') });
    if (off && recorded != null && Math.abs(recorded - off.incl) <= 1) return Object.assign(base, { cls: 'ok', dot: 'ok', state: 'official_match', label: '✅ مطابق لـ te.eg' });
    if (off && recorded != null) return Object.assign(base, { cls: 'warn', dot: 'warn', state: 'official_diff', label: '⚠️ فرق عن te.eg' });
    if (shown.value == null) return Object.assign(base, { cls: 'warn', dot: 'warn', state: 'price_unrecorded', label: shown.exclOnly ? 'السعر الشامل غير مسجل' : 'السعر غير مسجل في البيانات' });
    return Object.assign(base, { cls: 'soft', dot: 'soft', state: 'default', label: 'بيانات الشركة الرسمية' });
  }
  function trustDateText(st) { return st && st.date ? 'آخر فحص ' + S.fmtDate(st.date) : ''; }
  function trustPill(p) {
    var st = trustState(p);
    var date = trustDateText(st);
    return '<span class="we-trust ' + esc(st.cls) + '"><span class="we-trust-dot ' + esc(st.dot) + '" aria-hidden="true"></span><span>' + esc(st.label) + (date ? ' · ' + esc(date) : '') + '</span></span>' +
      (st.note ? '<span class="we-trust-note">' + esc(st.note) + '</span>' : '');
  }
  function trustDot(p) {
    var st = trustState(p);
    var label = st.label + (trustDateText(st) ? ' · ' + trustDateText(st) : '') + (st.note ? ' · ' + st.note : '');
    return '<span class="we-trust-dot ' + esc(st.dot) + '" role="img" aria-label="' + esc(label) + '" title="' + esc(label) + '"></span>';
  }
  /* short confirmation word shown once next to the price (round-2 P6) */
  function trustShortWord(st) {
    if (st.state === 'gf') return 'موقوف';
    return st.cls === 'ok' ? 'مؤكد' : 'غير مؤكد';
  }
  function trustLabel(p) {
    var st = trustState(p);
    var full = st.label + (trustDateText(st) ? ' · ' + trustDateText(st) : '') + (st.note ? ' · ' + st.note : '');
    return '<span class="we-trust-label ' + esc(st.cls) + '" title="' + esc(full) + '"><span class="we-trust-dot ' + esc(st.dot) + '" aria-hidden="true"></span>' + esc(trustShortWord(st)) + '</span>';
  }
  /* brief confirmation source for compare cells (round-7): one short token so the
     trust/source cells stay on one line; the full confirmation text stays in title */
  function briefSource(p) {
    var st = trustState(p);
    var e = S.effectivePackage(p);
    var conf = String(e.price_confirmed || '');
    if (conf.indexOf('ويكي') !== -1) return 'ويكي رسمي';
    if (/BSS/i.test(conf)) return 'BSS';
    if (conf.indexOf('te.eg') !== -1) return 'te.eg';
    if (conf) return 'مصدر رسمي';
    if (st.state === 'official_match' || st.state === 'official_diff' || st.state === 'official_reference') return 'te.eg';
    if (st.state === 'conflict_open') return 'تعارض — BSS';
    if (st.state === 'conflict_resolved') return 'تعارض محسوم';
    if (st.state === 'derived') return 'محسوب ×1.14';
    if (st.state === 'gf') return 'للعملاء الحاليين';
    if (st.state === 'price_unrecorded' || st.state === 'official_only') return 'غير مسجل';
    return 'بيانات رسمية';
  }
  /* full confirmation-source text for the compare «المصدر» cell (Amr 2026-12-07:
     shown wrapped in full, never shortened to a dotted token) */
  function fullSourceText(p) {
    var st = trustState(p);
    var e = S.effectivePackage(p);
    var date = trustDateText(st);
    if (e.price_confirmed) return 'مؤكد: ' + e.price_confirmed;
    if (st.state === 'official_match') return 'مطابق لسعر te.eg الرسمي' + (date ? ' (' + date + ')' : '');
    if (st.state === 'official_diff') return 'فرق عن سعر te.eg الرسمي' + (date ? ' (' + date + ')' : '');
    if (st.state === 'official_reference') return 'سعر te.eg الأساسي للمراجعة فقط' + (date ? ' (' + date + ')' : '');
    if (st.state === 'official_only') return 'سعرنا غير مسجل — المتاح سعر te.eg الرسمي' + (date ? ' (' + date + ')' : '');
    if (st.state === 'derived') return 'سعر محسوب من قبل الضريبة ×1.14';
    if (st.state === 'conflict_open') return 'تعارض — راجع BSS قبل البيع';
    if (st.state === 'conflict_resolved') return st.label;
    if (st.state === 'gf') return 'للعملاء الحاليين (Grandfather موقوفة)';
    if (st.state === 'price_unrecorded') return 'السعر غير مسجل في البيانات';
    return 'بيانات الشركة الرسمية';
  }
  /* compare trust cell: short word + brief source on ONE line (round-7; full details in title) */
  function compareTrustCell(p) {
    var st = trustState(p);
    var e = S.effectivePackage(p);
    var date = trustDateText(st);
    var full = st.label + (date ? ' · ' + date : '') + (st.note ? ' · ' + st.note : '');
    return '<span class="we-cmp-trust" title="' + esc(full) + '"><span class="we-trust-label ' + esc(st.cls) + '"><span class="we-trust-dot ' + esc(st.dot) + '" aria-hidden="true"></span>' + esc(trustShortWord(st)) + '</span>' +
      ' <span class="we-cmp-trust-d">' + esc(briefSource(p)) + '</span></span>';
  }
  /* money digits isolated LTR so RTL bidi never splits the number (round-2 P1) */
  function money(v) { return '<span class="we-money">' + S.fmtMoney(v) + '</span>'; }
  /* long money (8+ glyphs, e.g. 1,026.00 / 27,365.00) gets the ml-long compare tier so
     number+«ج» stays on ONE line at >=11px in every compare size (Amr 2026-12-06 font
     floor: no font below 11px anywhere; measured worst «93,324.00 ج» = 60.3px @11px) */
  function moneyCls(v) { return S.fmtMoney(v).length >= 8 ? ' ml-long' : ''; }
  function moneyLine(v, nkey, derived) { return '<span class="we-moneyline' + moneyCls(v) + '"' + (nkey ? ' data-nkey="' + esc(nkey) + '"' + (derived ? ' data-nderived="' + esc(derived) + '"' : '') : '') + '>' + money(v) + ' ج</span>'; }
  function valLine(t) { return '<span class="we-val">' + esc(t) + '</span>'; }
  /* compare values (quota/speed/unit price) as whole parts: «102.14 ج» + «/1000 ميجا»,
     «1.80 ج» + «/جيجا», «50,000» + «ميجا». CSS keeps them on one line where they fit
     (2-way, wide cells) and wraps cleanly BETWEEN parts in tight 3/4-way cells —
     never mid-number and never below 11px (Amr rejected the 6.3px tier 2026-12-06) */
  function cmpVal(t, nkey, derived) {
    t = String(t);
    var parts = null, cls = 'we-valwrap';
    var mi = t.indexOf(' ج/1000');
    if (mi !== -1) { parts = [t.slice(0, mi + 2), t.slice(mi + 2)]; cls += ' we-val-mb'; }
    else {
      var gi = t.indexOf(' ج/جيجا');
      if (gi !== -1) parts = [t.slice(0, gi + 2), t.slice(gi + 2)];
      else {
        var sp = t.lastIndexOf(' ');
        if (sp > 0) parts = [t.slice(0, sp), t.slice(sp + 1)];
      }
    }
    var na = nkey ? ' data-nkey="' + esc(nkey) + '"' + (derived ? ' data-nderived="' + esc(derived) + '"' : '') : '';
    if (!parts) return '<span class="' + cls + '"' + na + '><span class="we-valp">' + esc(t) + '</span></span>';
    return '<span class="' + cls + '"' + na + '>' + parts.map(function (x, i) { return '<span class="we-valp">' + esc(x) + (i < parts.length - 1 ? ' ' : '') + '</span>'; }).join('') + '</span>';
  }
  /* compare minutes as whole parts («3750 دقيقة» + «+ 250 لشبكات أخرى») so wrapping
     happens only between parts, never mid-value (round-7). minutesText output is esc()'d. */
  function cmpMinutes(p) {
    var t = minutesText(p);
    if (!t) return '—';
    var i = t.indexOf(' + ');
    var inner = i === -1
      ? '<span class="we-valwrap"><span class="we-valp">' + t + '</span></span>'
      : '<span class="we-valwrap"><span class="we-valp">' + t.slice(0, i) + ' </span><span class="we-valp">' + t.slice(i + 1) + '</span></span>';
    return nspan(minutesNKey(p), inner);
  }
  function priceBlock(p, opts) {
    opts = opts || {};
    var e = S.effectivePackage(p);
    var shown = displayPrice(p);
    var trust = opts.fullTrust ? trustPill(p) : trustLabel(p);
    if (shown.value == null) {
      return '<div class="we-price we-price-missing"><span class="we-price-num">' + esc(shown.exclOnly ? 'الشامل غير مسجل' : 'السعر غير مسجل') + '</span>' + trust + '</div>';
    }
    if (shown.value === 0) {
      return '<div class="we-price"><span class="we-price-num">بدون رسوم</span><span class="we-price-per">' + esc(S.periodLabel(e) || '') + '</span>' + trust + '</div>';
    }
    var per = e.period === 'once' ? 'مرة واحدة' : S.periodLabel(e);
    /* phase 4: the incl-VAT state is stated next to every recorded price */
    return '<div class="we-price"><span class="we-price-num" data-nkey="' + esc(priceNKey(p)) + '"' + (shown.derived ? ' data-nderived="vat"' : '') + '>' + S.fmtMoney(shown.value) + '</span><span class="we-price-per">ج' + esc(per) + ' شامل الضريبة</span>' + trust +
      (e.staff50_price_incl ? '<span class="we-price-derived">السعر قبل الخصم</span>' : '') +
      (shown.derived ? '<span class="we-price-derived">محسوب من قبل الضريبة ×1.14</span>' : '') +
      (e.period === 'annual' ? '<span class="we-price-derived">≈ ' + nspan(priceNKey(p), S.fmtMoney(Math.round(shown.value / 12 * 100) / 100), 'price') + ' ج/شهر</span>' : '') + '</div>';
  }

  function uid() { return 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function $(sel, el) { return (el || document).querySelector(sel); }
  function $all(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  function toast(msg) {
    msg = (window.WEText ? WEText.str(msg) : msg);
    var t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
    $('#toastRoot').appendChild(t); setTimeout(function () { t.remove(); }, 2600);
  }
  function copyText(txt, msg) {
    function done() { toast(msg || 'اتنسخ ✅'); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, function () { fallback(); });
    else fallback();
    function fallback() {
      var ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta);
      ta.select(); try { document.execCommand('copy'); done(); } catch (e) { toast('انسخ يدويًا: ' + txt.slice(0, 60)); }
      ta.remove();
    }
  }
  /* F9 (phase 4): USSD codes with Arabic placeholders (e.g. *551*المبلغ*الرقم#)
     must keep their segment order — each *-separated segment is bidi-isolated
     inside the LTR code so Arabic words never reverse the code visually.
     The copy value stays the raw code string. */
  function ussd(code, nkey) {
    var parts = String(code).split('*');
    var inner = parts.map(function (seg) { return '<bdi>' + esc(seg) + '</bdi>'; }).join('*');
    return '<code class="ussd" dir="ltr"' + (nkey ? ' data-nkey="' + esc(nkey) + '"' : '') + '>' + inner + '</code>';
  }
  function ussdCopy(code, nkey) { return ussd(code, nkey) + ' <button class="btn ghost sm" data-copycode="' + esc(code) + '">نسخ</button>'; }
  function bindCopyCodes(root) { $all('[data-copycode]', root).forEach(function (b) { b.onclick = function () { copyText(b.dataset.copycode, 'اتنسخ الكود ✅'); }; }); }
  /* Phase 9 UX/WCAG D1+D2 — modal focus management (root cause fix):
     openModal saves the opener, moves focus into the dialog, traps
     Tab/Shift+Tab inside .modal, inerts the background while open
     (guarded: browsers without inert still get the trap), and
     closeModal restores focus to the opener. The dialog takes its
     accessible name from its heading (aria-labelledby), falling back
     to the title option / a generic label. */
  var _modalOpener = null;
  var _modalInerted = [];
  function modalFocusables(modal) {
    return $all('a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])', modal).filter(function (el) {
      if (!el.getClientRects || !el.getClientRects().length) return false;
      var cs = window.getComputedStyle ? getComputedStyle(el) : null;
      return !cs || (cs.display !== 'none' && cs.visibility !== 'hidden');
    });
  }
  function setModalInert(on) {
    var root = $('#modalRoot'); if (!root) return;
    if (on) {
      _modalInerted = [];
      $all('body > *').forEach(function (el) {
        if (el === root) return;
        /* toastRoot stays live: it is a non-focusable live region and
           toasts fired from inside the modal must still announce */
        if (el.id === 'toastRoot') return;
        try { if ('inert' in el) { el.inert = true; _modalInerted.push(el); } } catch (err) {}
      });
    } else {
      _modalInerted.forEach(function (el) { try { el.inert = false; } catch (err) {} });
      _modalInerted = [];
    }
  }
  function modalTrapKey(e) {
    if (e.key !== 'Tab') return;
    var modal = $('.modal', $('#modalRoot')); if (!modal) return;
    var items = modalFocusables(modal);
    if (!items.length) { e.preventDefault(); modal.focus(); return; }
    var first = items[0], last = items[items.length - 1];
    var cur = document.activeElement;
    if (e.shiftKey) {
      if (cur === first || cur === modal || !modal.contains(cur)) { e.preventDefault(); last.focus(); }
    } else if (cur === last || !modal.contains(cur)) { e.preventDefault(); first.focus(); }
  }
  function openModal(html, opts) {
    opts = opts || {};
    setTimeout(txAfterRender, 0);
    /* keep the original opener when one modal replaces another
       (e.g. package detail -> related package detail) */
    if (!$('#modalBack')) _modalOpener = document.activeElement;
    $('#modalRoot').innerHTML = '<div class="modal-back" id="modalBack"><div class="modal" role="dialog" aria-modal="true" tabindex="-1"><button class="x" id="modalX" aria-label="إغلاق">✕</button>' + html + '</div></div>';
    document.body.classList.add('modal-open');
    var modal = $('.modal', $('#modalRoot'));
    if (modal) {
      var h = modal.querySelector('h1,h2,h3');
      if (h) { if (!h.id) h.id = 'modalTitle'; modal.setAttribute('aria-labelledby', h.id); }
      else modal.setAttribute('aria-label', opts.title || 'حوار');
    }
    setModalInert(true);
    $('#modalX').onclick = closeModal;
    $('#modalBack').addEventListener('click', function (e) { if (e.target.id === 'modalBack') closeModal(); });
    /* focus the dialog container: SRs announce name+role, the mobile
       keyboard stays down, and Tab reaches the first control next.
       confirmModal overrides this with its button focus right after. */
    if (modal && modal.focus) modal.focus();
  }
  function closeModal(skipHash) {
    var wasOpen = !!$('#modalBack');
    $('#modalRoot').innerHTML = ''; document.body.classList.remove('modal-open');
    setModalInert(false);
    var willNav = skipHash !== true && session && /^#pkg\//.test(location.hash || '');
    if (willNav) pushHash(hashForView());
    if (wasOpen) {
      var op = _modalOpener; _modalOpener = null;
      /* when a navigation re-render follows, the opener node is about
         to be replaced — land on #view (tabindex=-1) instead */
      var target = (!willNav && op && document.contains(op) && op.focus) ? op : document.getElementById('view');
      if (target && target.focus) target.focus();
    }
  }
  /* in-app confirm dialog (replaces native confirm()) — promise-based, reuses modal CSS */
  function confirmModal(msg, opts) {
    opts = opts || {};
    msg = (window.WEText ? WEText.str(msg) : msg);
    return new Promise(function (resolve) {
      var done = function (v) { closeModal(); document.removeEventListener('keydown', onKey); resolve(v); };
      var onKey = function (e) { if (e.key === 'Escape') done(false); if (e.key === 'Enter' && !opts.danger) done(true); };
      openModal('<h2>' + esc(opts.title || 'تأكيد') + '</h2><p>' + esc(msg) + '</p>' +
        '<div class="actions"><button class="btn ghost" id="cfNo">إلغاء</button><button class="btn' + (opts.danger ? ' danger' : '') + '" id="cfYes">' + esc(opts.okLabel || 'تأكيد') + '</button></div>', { title: opts.title || 'تأكيد' });
      $('#cfNo').onclick = function () { done(false); };
      $('#cfYes').onclick = function () { done(true); };
      $('#modalBack').addEventListener('click', function (e) { if (e.target.id === 'modalBack') done(false); });
      document.addEventListener('keydown', onKey);
      (opts.danger ? $('#cfNo') : $('#cfYes')).focus();
    });
  }
  document.addEventListener('keydown', function (e) {
    if (!$('#modalBack')) return;
    if (e.key === 'Escape') closeModal();
    else modalTrapKey(e);
  });
  function download(blob, name) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 400);
  }

  /* Text-edit mirror: scalar data-text edits (system/package names,
     descriptions, notes) also write through the existing admin override
     system (state.admin) so the package/system editors show the same
     values. merged-v4.json itself is never mutated.
     Phase 2: the mirror publishes through the unified server fact store
     (S.persistAdmin) like every other admin edit — on failure the
     baseline revert in persistAdmin undoes the mirror locally too. */
  window.WETextMirror = function (key, value) {
    try {
      var cm = /^cust:(sys|pkg):([^:]+):(\d+):(label|value)$/.exec(key || '');
      if (cm) {
        var cbucket = cm[1] === 'sys' ? state.admin.sysCustomFields : state.admin.pkgCustomFields;
        var carr = cbucket[cm[2]] || [];
        var ctext = value && value.text != null ? String(value.text) : null;
        if (carr[Number(cm[3])] && ctext != null) {
          carr[Number(cm[3])][cm[4]] = ctext;
          cbucket[cm[2]] = carr;
          S.refreshIndex();
          S.persistAdmin('text_mirror').then(function (ok) { if (!ok) toast('تعذر حفظ تعديل النص على السيرفر'); render(); });
        }
        return;
      }
      var m = /^(sys|pkg):([^:]+):(name_ar|name_en|description|availability_note|name|notes)$/.exec(key || '');
      if (!m) return;
      var kind = m[1], id = m[2], field = m[3];
      var bucket = kind === 'sys' ? state.admin.sysOverrides : state.admin.pkgOverrides;
      var text = value && value.text != null ? String(value.text) : null;
      if (text != null) {
        bucket[id] = bucket[id] || {};
        bucket[id][field] = text;
        bucket[id]._updated_at = todayISO();
      } else if (bucket[id]) {
        delete bucket[id][field];
        if (!Object.keys(bucket[id]).filter(function (k) { return k.charAt(0) !== '_'; }).length) delete bucket[id];
      }
      S.refreshIndex();
      S.persistAdmin('text_mirror').then(function (ok) { if (!ok) toast('تعذر حفظ تعديل النص على السيرفر'); render(); });
    } catch (e) {}
  };
  window.WEUI = {
    esc: esc, safeUrl: safeUrl, $: $, $all: $all, toast: toast, copyText: copyText, openModal: openModal, closeModal: closeModal, confirmModal: confirmModal,
    rerender: function () { render(); }, go: go, goSystem: goSystem, ussd: ussd
  };

  /* ---------- target math ---------- */
  function effCat(e) { return e.gold_confirmed ? 'gold' : e.category; }
  function countsAsUnit(e) {
    if (effCat(e) === 'service') return true;
    if (e.revenue_only) return false;
    if (e.category === 'device' && e.attach_only && !state.settings.cpeCountsDevice) return false;
    return ['mobile', 'gold', 'fbb', 'fv', 'wallet', 'device', 'service'].indexOf(effCat(e)) !== -1;
  }
  function monthEvents(mk) { return state.events.filter(function (e) { return e.date && e.date.slice(0, 7) === mk; }); }
  function monthPayments(mk) { return state.payments.filter(function (p) { return p.date && p.date.slice(0, 7) === mk; }); }
  function achieved(mk, cat) {
    if (cat === 'revenue') {
      var s = monthEvents(mk).reduce(function (a, e) { return a + Math.abs(e.amount || 0); }, 0);
      var p = monthPayments(mk).reduce(function (a, x) { return a + Math.abs(x.amount || 0); }, 0);
      return Math.round((s + p) * 100) / 100;
    }
    return monthEvents(mk).filter(function (e) { return countsAsUnit(e) && effCat(e) === cat; }).length;
  }
  function targetsFor(mk) { return state.settings.targets[mk] || {}; }
  function workingDays(mk) {
    var y = +mk.slice(0, 4), m = +mk.slice(5, 7);
    var days = new Date(y, m, 0).getDate();
    var total = 0, elapsed = 0, today = new Date();
    var isCurrent = monthKey(today) === mk, isPast = mk < monthKey(today);
    for (var d = 1; d <= days; d++) {
      var dt = new Date(y, m - 1, d);
      if (state.settings.excludeFridays && dt.getDay() === 5) continue;
      total++;
      if (isPast || (isCurrent && d <= today.getDate())) elapsed++;
    }
    return { total: total, elapsed: elapsed, remaining: total - elapsed, daysInMonth: days };
  }
  function pace(mk, cat) {
    var t = targetsFor(mk)[cat] || 0;
    var a = achieved(mk, cat);
    var wd = workingDays(mk);
    var remaining = Math.max(0, t - a);
    var pct = t ? a / t : 0;
    var expectedPct = wd.total ? wd.elapsed / wd.total : 0;
    var projection = wd.elapsed > 0 ? Math.round(a / wd.elapsed * wd.total) : a;
    var perDay = wd.remaining > 0 ? remaining / wd.remaining : remaining;
    var status = !t ? 'none' : (pct >= expectedPct ? 'ahead' : (pct >= expectedPct - 0.1 ? 'ontrack' : 'behind'));
    return { target: t, achieved: a, remaining: remaining, pct: pct, projection: projection, perDay: perDay, status: status, wd: wd };
  }
  /* D11: pace bars are real progressbars — the percentage is
     meaningful, so it is exposed programmatically (min/max/now +
     a spoken value text), not left as a decorative div */
  function paceBarHtml(p, label, achievedText, targetText) {
    var now = Math.round(Math.min(100, Math.max(0, p.pct * 100)));
    return '<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + now + '" aria-label="نسبة تحقيق تارجت ' + esc(label) + '" aria-valuetext="' + esc(achievedText) + ' من ' + esc(targetText) + '"><i style="width:' + esc(Math.min(100, p.pct * 100)) + '%"></i></div>';
  }
  function statusBadge(s) {
    if (s === 'ahead') return '<span class="badge green">متقدم 🚀</span>';
    if (s === 'ontrack') return '<span class="badge blue">على المسار ✅</span>';
    if (s === 'behind') return '<span class="badge red">متأخر ⚠️</span>';
    return '<span class="badge">بدون تارجت</span>';
  }
  function ring(pct, label, sub) {
    var r = 38, c = 2 * Math.PI * r, off = c * (1 - Math.min(1, pct));
    var col = pct >= 1 ? '#1e9e62' : pct >= 0.6 ? '#8E44AD' : '#e08a00';
    return '<div class="ringcard"><div class="ringwrap"><svg width="92" height="92"><circle cx="46" cy="46" r="' + esc(r) + '" stroke="#e6e0f0" stroke-width="9" fill="none"/><circle cx="46" cy="46" r="' + esc(r) + '" stroke="' + esc(col) + '" stroke-width="9" fill="none" stroke-dasharray="' + esc(c) + '" stroke-dashoffset="' + esc(off) + '" stroke-linecap="round"/></svg><div class="ringval"><span>' + Math.round(pct * 100) + '%</span></div></div><div style="font-weight:800;margin-top:4px">' + esc(label) + '</div><div class="muted small">' + esc(sub) + '</div></div>';
  }

  /* ---------- navigation (Phase 2 IA shell) ---------- */
  var NAV = [
    { id: 'dashboard', label: 'الرئيسية', icon: 'home' }, { id: 'systems', label: 'الأنظمة', icon: 'layers' },
    { id: 'advisor', label: 'المساعد', icon: 'chat' }, { id: 'offers', label: 'العروض', icon: 'tag' },
    { id: 'more', label: 'المزيد', icon: 'more' }
  ];
  var MORE_VIEWS = ['forms', 'compare', 'general', 'target', 'calculators', 'settings', 'admin', 'coach', 'knowledge', 'updates', 'favorites'];
  var sbGroups = { systems: true, tools: true };
  var _appliedHash = '';
  var pendingSearchQ = '';
  var offersFilter = { div: 'all', q: '', shown: 48 };

  function sbCollapsed() { try { return localStorage.getItem('wesmart.sidebarCollapsed') === '1'; } catch (e) { return false; } }
  function setSbCollapsed(v) { try { localStorage.setItem('wesmart.sidebarCollapsed', v ? '1' : '0'); } catch (e) {} document.body.classList.toggle('sb-collapsed', !!v); }
  function reviewDiffsCount() {
    if (!state.K) return 0;
    var n = 0;
    (state.K.systems || []).forEach(function (s) {
      (s.packages || []).forEach(function (p) {
        if (p.official && !p.price_confirmed && S.priceOf(p) != null && Math.abs(S.priceOf(p) - p.official.incl) > 1) n++;
      });
    });
    return n;
  }
  function iaSectionOf(sys) {
    if (!sys) return { key: 'systems', label: 'الأنظمة والخدمات' };
    if (sys.id === 'we-pay') return { key: 'sys-pay', label: 'WE Pay' };
    if (sys.id === 'we-gold') return { key: 'sys-gold', label: 'WE Gold' };
    var map = { Mobile: ['sys-mobile', 'الموبايل'], FBB: ['sys-fbb', 'الإنترنت المنزلي'], FV: ['sys-fv', 'الخط الأرضي'], GEN: ['sys-other', 'خدمات أخرى'], GF: ['sys-gf', 'الأنظمة القديمة (Grandfather)'] };
    var m = map[sys.division] || ['systems', 'الأنظمة والخدمات'];
    return { key: m[0], label: m[1] };
  }
  function iaActiveKey() {
    if (view === 'dashboard') return 'dashboard';
    if (view === 'advisor') return advMode === 'wizard' ? 'support' : 'assistant';
    if (view === 'search' || view === 'general' || view === 'knowledge') return 'knowledge';
    if (view === 'systems') return 'systems';
    if (view === 'division') return iaSectionOf({ division: viewParam }).key;
    if (view === 'system') { var s = S.getSystem ? S.getSystem(viewParam) : null; return iaSectionOf(s).key; }
    if (view === 'offers') return 'offers';
    if (view === 'sales-tools') return 'sales-tools';
    if (view === 'compare') return 'compare';
    if (view === 'calculators') return 'calculators';
    if (view === 'target') return 'targets';
    if (view === 'forms') return 'forms';
    if (view === 'coach') return 'academy';
    if (view === 'updates') return 'updates';
    if (view === 'favorites') return 'favorites';
    if (view === 'admin') return 'admin';
    if (view === 'settings') return 'settings';
    return 'more';
  }
  function iaItemHtml(key, icon, label, opts) {
    opts = opts || {};
    var active = iaActiveKey() === key;
    return '<button class="ia-item' + (opts.sub ? ' ia-sub' : '') + (opts.gf ? ' gf' : '') + (active ? ' active' : '') + '" data-ia="' + esc(key) + '" data-go="' + esc(opts.go || key) + '"' + (active ? ' aria-current="page"' : '') + ' aria-label="' + esc(label) + '" title="' + esc(label) + '">' +
      weIcon(icon) + '<span class="ia-label">' + esc(label) + '</span>' +
      (opts.badge ? '<span class="ia-badge">' + esc(opts.badge) + '</span>' : '') + '</button>';
  }
  function iaGroupHtml(gkey, icon, label, subsHtml, subKeys) {
    var open = !!sbGroups[gkey];
    var active = subKeys.indexOf(iaActiveKey()) !== -1;
    return '<button class="ia-item' + (active ? ' active' : '') + '" data-ia-group="' + esc(gkey) + '" aria-expanded="' + (open ? 'true' : 'false') + '" aria-controls="ia-subs-' + esc(gkey) + '" aria-label="' + esc(label) + '" title="' + esc(label) + '">' +
      weIcon(icon) + '<span class="ia-label">' + esc(label) + '</span><span class="ia-chev">' + weIcon('chevD') + '</span></button>' +
      '<div class="ia-subs" id="ia-subs-' + esc(gkey) + '"' + (open ? '' : ' hidden') + '>' + subsHtml + '</div>';
  }
  function iaListHtml() {
    var diffs = isAdmin() ? reviewDiffsCount() : 0;
    var sysSubs =
      iaItemHtml('systems', 'grid', 'كل الأقسام', { sub: true, go: 'systems' }) +
      iaItemHtml('sys-mobile', 'mobile', 'الموبايل', { sub: true, go: 'systems' }) +
      iaItemHtml('sys-fbb', 'home', 'الإنترنت المنزلي', { sub: true, go: 'systems' }) +
      iaItemHtml('sys-fv', 'phone', 'الخط الأرضي', { sub: true, go: 'systems' }) +
      iaItemHtml('sys-pay', 'wallet', 'WE Pay', { sub: true, go: 'systems' }) +
      iaItemHtml('sys-gold', 'star', 'WE Gold', { sub: true, go: 'systems' }) +
      iaItemHtml('sys-other', 'doc2', 'خدمات أخرى', { sub: true, go: 'systems' }) +
      iaItemHtml('sys-gf', 'clock', 'الأنظمة القديمة (Grandfather)', { sub: true, gf: true, badge: 'موقوفة', go: 'systems' });
    var toolSubs =
      iaItemHtml('sales-tools', 'calc', 'مساحة المبيعات', { sub: true }) +
      iaItemHtml('compare', 'compare', 'مقارنة الباقات', { sub: true }) +
      iaItemHtml('calculators', 'calc', 'الحاسبات', { sub: true }) +
      iaItemHtml('targets', 'target', 'متابعة التارجت', { sub: true, go: 'target' }) +
      iaItemHtml('support', 'layers', 'مرشّح الباقات', { sub: true, go: 'advisor' });
    return iaItemHtml('dashboard', 'home', 'الرئيسية') +
      iaItemHtml('assistant', 'chat', 'المساعد الذكي', { go: 'advisor' }) +
      iaItemHtml('knowledge', 'search', 'مركز المعرفة') +
      iaGroupHtml('systems', 'layers', 'الأنظمة والخدمات', sysSubs, ['systems', 'sys-mobile', 'sys-fbb', 'sys-fv', 'sys-pay', 'sys-gold', 'sys-other', 'sys-gf']) +
      iaItemHtml('offers', 'tag', 'العروض والباقات') +
      iaGroupHtml('tools', 'calc', 'أدوات البيع', toolSubs, ['sales-tools', 'compare', 'calculators', 'targets', 'support']) +
      iaItemHtml('forms', 'doc', 'النماذج والمستندات') +
      iaItemHtml('academy', 'book', 'أكاديمية المبيعات', { go: 'coach' }) +
      iaItemHtml('quickstart', 'book', 'دليل البدء السريع') +
      iaItemHtml('updates', 'bell', 'آخر تحديثات البيانات', { badge: diffs > 0 ? String(diffs) : '' }) +
      iaItemHtml('favorites', 'star', 'المفضلة') +
      (isAdmin() ? iaItemHtml('admin', 'edit', 'لوحة الأدمن') : '') +
      iaItemHtml('settings', 'settings', 'الإعدادات');
  }
  function iaGo(key) {
    closeDrawer(); closeAcctMenu();
    if (key === 'dashboard') go('dashboard');
    else if (key === 'assistant') { advMode = 'chat'; go('advisor'); }
    else if (key === 'support') { advMode = 'wizard'; go('advisor'); }
    else if (key === 'knowledge') go('knowledge');
    else if (key === 'search') go('search');
    else if (key === 'systems') go('systems');
    else if (key === 'sys-mobile') goDivision('Mobile');
    else if (key === 'sys-fbb') goDivision('FBB');
    else if (key === 'sys-fv') goDivision('FV');
    else if (key === 'sys-other') goDivision('GEN');
    else if (key === 'sys-gf') goDivision('GF');
    else if (key === 'sys-pay') goSystem('we-pay');
    else if (key === 'sys-gold') goSystem('we-gold');
    else if (key === 'offers') go('offers');
    else if (key === 'sales-tools') go('sales-tools');
    else if (key === 'compare') go('compare');
    else if (key === 'calculators') go('calculators');
    else if (key === 'targets') go('target');
    else if (key === 'forms') go('forms');
    else if (key === 'academy') go('coach');
    else if (key === 'updates') go('updates');
    else if (key === 'favorites') go('favorites');
    else if (key === 'admin') go('admin');
    else if (key === 'settings') go('settings');
    else go('dashboard');
  }
  function bindIa(root) {
    $all('[data-ia]', root).forEach(function (b) { b.onclick = function () { iaGo(b.dataset.ia); }; });
    $all('[data-ia-group]', root).forEach(function (b) {
      b.onclick = function () {
        var g = b.dataset.iaGroup;
        if (document.body.classList.contains('sb-collapsed')) { setSbCollapsed(false); sbGroups[g] = true; }
        else sbGroups[g] = !sbGroups[g];
        renderNav();
      };
    });
  }
  function renderSidebar() {
    var sb = $('#sidebar'); if (!sb) return;
    var collapsed = sbCollapsed();
    document.body.classList.toggle('sb-collapsed', collapsed);
    var st = sb.scrollTop || 0;
    sb.innerHTML = '<div class="sb-brand"><button class="logobtn" data-ia="dashboard" aria-label="الصفحة الرئيسية" title="الصفحة الرئيسية">' + weLogoMark() +
      '<span class="logo-txt"><span class="logo-name">WE Sales Hub</span><span class="logo-sub2">منصة موظفي مبيعات WE</span></span></button>' +
      '<button class="iconbtn sb-toggle" id="sbToggle" aria-expanded="' + (collapsed ? 'false' : 'true') + '" aria-label="' + (collapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية') + '" title="' + (collapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية') + '">' + weIcon(collapsed ? 'chevL' : 'chevR') + '</button></div>' +
      '<nav class="sb-nav" aria-label="التنقل الرئيسي">' + iaListHtml() + '</nav>';
    sb.scrollTop = st;
    bindIa(sb);
    var tg = $('#sbToggle'); if (tg) tg.onclick = function () { setSbCollapsed(!sbCollapsed()); renderNav(); };
  }
  function closeAcctMenu() {
    var m = $('#acctMenu'); if (m) m.hidden = true;
    var b = $('#accountBtn'); if (b) b.setAttribute('aria-expanded', 'false');
  }
  function renderNav() {
    var bn = $('#bottomnav');
    if (!session) {
      if (bn) bn.innerHTML = '';
      var sb0 = $('#sidebar'); if (sb0) sb0.innerHTML = '';
      var rb0 = $('#roleBadge'); if (rb0) rb0.innerHTML = '';
      var bell0 = $('#bellBtn'); if (bell0) bell0.style.display = 'none';
      var acct0 = $('#accountBtn'); if (acct0) acct0.style.display = 'none';
      closeDrawer();
      return;
    }
    renderSidebar();
    if (bn) {
      var ak = iaActiveKey();
      var bottomActive = ak === 'dashboard' ? 'dashboard' : (['systems', 'sys-mobile', 'sys-fbb', 'sys-fv', 'sys-pay', 'sys-gold', 'sys-other', 'sys-gf'].indexOf(ak) !== -1 ? 'systems' : (ak === 'assistant' ? 'advisor' : (ak === 'offers' ? 'offers' : 'more')));
      bn.innerHTML = NAV.map(function (n) {
        var active = bottomActive === n.id;
        return '<button data-nav="' + esc(n.id) + '" class="' + (active ? 'active' : '') + '"' + (active ? ' aria-current="page"' : '') + ' aria-label="' + esc(n.label) + '"><span class="ic">' + weIcon(n.icon) + '</span><span class="navlbl">' + esc(n.label) + '</span></button>';
      }).join('');
      $all('[data-nav]', bn).forEach(function (b) { b.onclick = function () { if (b.dataset.nav === 'more') openDrawer(); else iaGo(b.dataset.nav === 'advisor' ? 'assistant' : b.dataset.nav); }; });
    }
    var rb = $('#roleBadge');
    if (rb) rb.innerHTML = weIcon(isAdmin() ? 'settings' : 'eye') + '<span>' + (isAdmin() ? 'مدير النظام' : 'عرض فقط') + '</span>';
    var bell = $('#bellBtn');
    if (bell) {
      if (isAdmin()) {
        bell.style.display = '';
        var diffs = reviewDiffsCount();
        var badge = $('#bellBadge');
        if (badge) { badge.textContent = diffs > 0 ? String(diffs) : ''; badge.style.display = diffs > 0 ? '' : 'none'; }
        bell.setAttribute('aria-label', diffs > 0 ? ('آخر تحديثات البيانات — ' + diffs + ' فرق سعر للمراجعة') : 'آخر تحديثات البيانات');
      } else bell.style.display = 'none';
    }
    var acct = $('#accountBtn'); if (acct) acct.style.display = '';
    var adm = $('#acctAdmin'); if (adm) adm.style.display = isAdmin() ? '' : 'none';
    var ar = $('#acctRole'); if (ar) ar.innerHTML = '<b>' + (isAdmin() ? 'مدير النظام' : 'عرض فقط') + '</b><span>منصة موظفي مبيعات WE</span>';
    closeAcctMenu();
  }
  /* Phase 9 UX follow-up (D1 class): the drawer is aria-modal, so it
     gets the same focus contract as openModal — save opener, trap
     Tab/Shift+Tab, inert background, Escape closes, restore focus. */
  var _drawerOpener = null;
  var _drawerInerted = [];
  function setDrawerInert(on) {
    var root = $('#drawerRoot'); if (!root) return;
    if (on) {
      _drawerInerted = [];
      $all('body > *').forEach(function (el) {
        if (el === root || el.id === 'toastRoot' || el.id === 'modalRoot') return;
        try { if ('inert' in el) { el.inert = true; _drawerInerted.push(el); } } catch (err) {}
      });
    } else {
      _drawerInerted.forEach(function (el) { try { el.inert = false; } catch (err) {} });
      _drawerInerted = [];
    }
  }
  function drawerTrapKey(e) {
    if (e.key !== 'Tab') return;
    var drawer = $('.drawer', $('#drawerRoot')); if (!drawer) return;
    var items = modalFocusables(drawer);
    if (!items.length) { e.preventDefault(); return; }
    var first = items[0], last = items[items.length - 1];
    var cur = document.activeElement;
    if (e.shiftKey) {
      if (cur === first || !drawer.contains(cur)) { e.preventDefault(); last.focus(); }
    } else if (cur === last || !drawer.contains(cur)) { e.preventDefault(); first.focus(); }
  }
  document.addEventListener('keydown', function (e) {
    if (!$('#drawerBack')) return;
    if (e.key === 'Escape') closeDrawer();
    else drawerTrapKey(e);
  });
  function openDrawer() {
    var root = $('#drawerRoot'); if (!root || !session) return;
    if (!$('#drawerBack')) _drawerOpener = document.activeElement;
    root.innerHTML = '<div class="drawer-back" id="drawerBack"></div><aside class="drawer" role="dialog" aria-modal="true" aria-label="كل الأقسام">' +
      '<div class="drawer-head">' + weLogoMark() + '<b>كل الأقسام</b><button class="iconbtn drawer-close" id="drawerClose" aria-label="إغلاق">' + weIcon('x') + '</button></div>' +
      '<nav aria-label="التنقل الرئيسي">' + iaListHtml() + '</nav></aside>';
    document.body.classList.add('drawer-open');
    bindIa(root);
    setDrawerInert(true);
    var back = $('#drawerBack'); if (back) back.onclick = closeDrawer;
    var cl = $('#drawerClose'); if (cl) { cl.onclick = closeDrawer; if (cl.focus) cl.focus(); }
  }
  function closeDrawer() {
    var wasOpen = !!$('#drawerBack');
    var root = $('#drawerRoot'); if (root) root.innerHTML = '';
    document.body.classList.remove('drawer-open');
    setDrawerInert(false);
    if (wasOpen) {
      var op = _drawerOpener; _drawerOpener = null;
      var target = (op && document.contains(op) && op.focus) ? op : document.getElementById('view');
      if (target && target.focus) target.focus();
    }
  }
  function viewEl() { return document.getElementById('view'); }
  function shellActive() { return !!(window.matchMedia && window.matchMedia('(max-width: 1023px)').matches); }
  function scrollViewTop() { var v = viewEl(); if (v) v.scrollTop = 0; window.scrollTo(0, 0); }
  function currentScrollY() { var v = viewEl(); return v ? (v.scrollTop || 0) : (window.scrollY || 0); }
  function restoreScrollY(y) { var v = viewEl(); if (v) v.scrollTop = y; else window.scrollTo(0, y); }
  function hashForView() {
    if (view === 'division') return '#div/' + viewParam;
    if (view === 'system') return '#sys/' + viewParam;
    if (view === 'advisor') return advMode === 'wizard' ? '#support' : '#assistant';
    var map = { dashboard: '#dashboard', search: '#search', systems: '#systems', offers: '#offers', knowledge: '#knowledge', general: '#general', compare: '#compare', 'sales-tools': '#sales-tools', calculators: '#calculators', target: '#targets', forms: '#forms', coach: '#coach', updates: '#updates', favorites: '#favorites', settings: '#settings', admin: '#admin', more: '#more' };
    return map[view] || '#dashboard';
  }
  function pushHash(h) {
    _appliedHash = h;
    try { if ((location.hash || '') !== h) history.pushState(null, '', h); } catch (e) { try { history.replaceState(null, '', h); } catch (e2) {} }
  }
  function recordRecentView(kind, id) {
    try {
      var list = JSON.parse(localStorage.getItem('wesmart.recentViews') || '[]');
      list = list.filter(function (x) { return !(x.k === kind && x.id === id); });
      list.unshift({ k: kind, id: id, at: todayISO() });
      localStorage.setItem('wesmart.recentViews', JSON.stringify(list.slice(0, 12)));
    } catch (e) {}
  }
  function recentViews() { try { return JSON.parse(localStorage.getItem('wesmart.recentViews') || '[]'); } catch (e) { return []; } }
  function go(v, opts) {
    view = v; viewParam = null;
    renderNav(); render(); scrollViewTop();
    if (!(opts && opts.fromHash)) pushHash(hashForView());
  }
  function goDivision(id, opts) {
    view = 'division'; viewParam = id;
    renderNav(); render(); scrollViewTop();
    if (!(opts && opts.fromHash)) pushHash(hashForView());
  }
  function goSystem(id, opts) {
    view = 'system'; viewParam = id; sysFilters = { period: 'all', billing: 'all', sort: 'price', q: '', capacity: 'all' };
    recordRecentView('sys', id);
    renderNav(); render(); scrollViewTop();
    if (!(opts && opts.fromHash)) pushHash(hashForView());
  }
  function applyHash() {
    if (!session) return false;
    var h = location.hash || '';
    if (h && h === _appliedHash) return true;
    _appliedHash = h;
    var m = /^#(sys|pkg|div)\/(.+)$/.exec(h);
    if (m) {
      if (m[1] === 'sys') { closeModal(true); goSystem(m[2], { fromHash: true }); return true; }
      if (m[1] === 'div') { closeModal(true); goDivision(m[2], { fromHash: true }); return true; }
      openDetail(m[2], { fromHash: true }); return true;
    }
    var key = h.replace(/^#/, '');
    var map = { dashboard: 'dashboard', assistant: 'advisor', support: 'advisor', recommender: 'advisor', search: 'search', systems: 'systems', offers: 'offers', knowledge: 'knowledge', general: 'general', compare: 'compare', 'sales-tools': 'sales-tools', calculators: 'calculators', targets: 'target', forms: 'forms', coach: 'coach', updates: 'updates', favorites: 'favorites', settings: 'settings', admin: 'admin', more: 'more' };
    if (map[key]) {
      closeModal(true);
      if (key === 'assistant') advMode = 'chat';
      if (key === 'support' || key === 'recommender') advMode = 'wizard';
      go(map[key], { fromHash: true });
      return true;
    }
    if (!h || h === '#') { go('dashboard', { fromHash: true }); return false; }
    go('dashboard', { fromHash: true });
    try { history.replaceState(null, '', '#dashboard'); _appliedHash = '#dashboard'; } catch (e) {}
    return true;
  }
  window.addEventListener('hashchange', function () { if (session) applyHash(); });
  window.addEventListener('popstate', function () { if (session) applyHash(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDrawer(); });
  var _fabGreeted = false;
  /* Amr 2026-12-10: the robot is ONLY a compact movable icon — 52px
     circle, draggable anywhere along the screen edges, snap-to-edge on
     release, position persisted, clamped below the header and above
     the bottom nav, and dodging interactive elements when scrolling
     stops. No reserve strip / white band anywhere. Mobile only;
     desktop keeps its sidebar assistant button. */
  var FAB_SIZE = 52, FAB_EDGE = 12, FAB_NAV_RESERVE = 88;
  function fabMobile() { return window.matchMedia && window.matchMedia('(max-width:1023px)').matches; }
  function fabPosLoad() {
    try { var p = JSON.parse(localStorage.getItem('wesmart.fabPos') || 'null'); if (p && (p.edge === 'left' || p.edge === 'right') && isFinite(p.top)) return p; } catch (e) {}
    return null;
  }
  function fabPosSave(p) { try { localStorage.setItem('wesmart.fabPos', JSON.stringify(p)); } catch (e) {} }
  function fabClampTop(top) {
    var hdr = document.querySelector('header.topbar');
    var min = (hdr ? hdr.getBoundingClientRect().height : 56) + 8;
    var max = window.innerHeight - FAB_NAV_RESERVE - FAB_SIZE - 8;
    return Math.max(min, Math.min(max, top));
  }
  function applyFabPos(fab) {
    if (!fabMobile()) { fab.style.left = ''; fab.style.top = ''; fab.style.bottom = ''; fab.classList.remove('fab-right'); return; }
    var p = fabPosLoad() || { edge: 'left', top: window.innerHeight - FAB_NAV_RESERVE - FAB_SIZE - 6 };
    p.top = fabClampTop(p.top);
    fab.style.left = (p.edge === 'left' ? FAB_EDGE : window.innerWidth - FAB_EDGE - FAB_SIZE) + 'px';
    fab.style.top = p.top + 'px';
    fab.style.bottom = 'auto';
    fab.classList.toggle('fab-right', p.edge === 'right');
  }
  function fabDodge(fab) {
    if (!fabMobile() || fab.style.display === 'none') return;
    var v = viewEl(); if (!v) return;
    /* dodge real controls (buttons/inputs/links), not the big tappable
       cards themselves — the movable icon may rest over card body
       text (Amr drags it anywhere), but it must never cover a button
       or input. Scan candidate tops nearest-first for a clear slot. */
    var fr = fab.getBoundingClientRect();
    var vr = v.getBoundingClientRect();
    var rects = [];
    /* ring LABELS are protected explicitly (live P3-2: robot rested
       over Wallet «لا مبيعات بعد / بدون تارجت» sub-labels). Live
       polish 2026-12-11: the ring CIRCLE itself (.hp-ring-svg /
       .hp-ring-vis / .hp-ring-pct «—» dash, .gd-ring) is protected
       too — the .hp-ring container can exceed the 160px height
       filter, so the svg/pct rects must be candidates in their own
       right for zero content intersection. */
    var DODGE_SEL = 'button, a, input, select, textarea, summary, .hp-ring, .hp-ring-vis, .hp-ring-svg, .hp-ring-pct, .hp-ring-lbl, .hp-ring-sub, .hp-ring-state, .gd-ring-wrap, .gd-ring, .gd-ring-in, .gd-ring-lbl, .gd-ring-sub, .hp-target, .trace-row';
    v.querySelectorAll(DODGE_SEL).forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.height > 160) return;
      if (r.bottom < vr.top || r.top > vr.bottom) return;
      if (r.left < fr.right + 12 && r.right > fr.left - 12) rects.push(r); /* ring reach ~11px */
    });
    var fabH = Math.max(FAB_SIZE, fr.height || FAB_SIZE);
    function clearAt(top) {
      for (var i = 0; i < rects.length; i++) {
        if (rects[i].top < top + fabH + 12 && rects[i].bottom > top - 12) return false;
      }
      return true;
    }
    if (clearAt(fr.top)) return;
    var minTop = fabClampTop(-9999), maxTop = fabClampTop(99999);
    var best = null, bestDist = 1e9;
    for (var t = minTop; t <= maxTop; t += 4) {
      if (clearAt(t) && Math.abs(t - fr.top) < bestDist) { best = t; bestDist = Math.abs(t - fr.top); }
    }
    var p = fabPosLoad() || { edge: 'left', top: fr.top };
    if (best == null) {
      /* gate fix 2026-12-11: dense screens (home rings) can leave no clear slot on the
         current edge — try the opposite edge before giving up overlapped. */
      var otherLeft = p.edge === 'left' ? window.innerWidth - FAB_EDGE - FAB_SIZE : FAB_EDGE;
      var rects2 = [];
      v.querySelectorAll(DODGE_SEL).forEach(function (el) {
        var r = el.getBoundingClientRect();
        if (!r.width || !r.height || r.height > 160) return;
        if (r.bottom < vr.top || r.top > vr.bottom) return;
        if (r.left < otherLeft + FAB_SIZE + 12 && r.right > otherLeft - 12) rects2.push(r);
      });
      var clear2 = function (top) { for (var i = 0; i < rects2.length; i++) { if (rects2[i].top < top + FAB_SIZE + 12 && rects2[i].bottom > top - 12) return false; } return true; };
      for (var t2 = minTop; t2 <= maxTop; t2 += 4) {
        if (clear2(t2) && Math.abs(t2 - fr.top) < bestDist) { best = t2; bestDist = Math.abs(t2 - fr.top); }
      }
      if (best == null) return;
      p.edge = p.edge === 'left' ? 'right' : 'left';
    }
    p.top = best; fabPosSave(p); applyFabPos(fab);
  }
  function initFabDrag(fab) {
    var startX = 0, startY = 0, origLeft = 0, origTop = 0, dragging = false, moved = false;
    fab.addEventListener('pointerdown', function (e) {
      if (!fabMobile()) return;
      var r = fab.getBoundingClientRect();
      startX = e.clientX; startY = e.clientY; origLeft = r.left; origTop = r.top; dragging = true; moved = false;
      try { fab.setPointerCapture(e.pointerId); } catch (err) {}
    });
    fab.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      var dx = e.clientX - startX, dy = e.clientY - startY;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 6) return;
      moved = true; fab.classList.add('fab-dragging');
      fab.style.left = Math.max(4, Math.min(window.innerWidth - FAB_SIZE - 4, origLeft + dx)) + 'px';
      fab.style.top = fabClampTop(origTop + dy) + 'px';
      fab.style.bottom = 'auto';
      e.preventDefault();
    });
    function endDrag(e) {
      if (!dragging) return;
      dragging = false; fab.classList.remove('fab-dragging');
      if (moved) {
        fab._dragged = true;
        var r = fab.getBoundingClientRect();
        var edge = (r.left + FAB_SIZE / 2 < window.innerWidth / 2) ? 'left' : 'right';
        fabPosSave({ edge: edge, top: fabClampTop(r.top) });
        applyFabPos(fab); fabDodge(fab);
      }
    }
    fab.addEventListener('pointerup', endDrag);
    fab.addEventListener('pointercancel', endDrag);
    fab.addEventListener('keydown', function (e) {
      if (!fabMobile()) return;
      var p = fabPosLoad() || { edge: 'left', top: fab.getBoundingClientRect().top };
      var used = true;
      if (e.key === 'ArrowUp') p.top = fabClampTop(p.top - 16);
      else if (e.key === 'ArrowDown') p.top = fabClampTop(p.top + 16);
      else if (e.key === 'ArrowLeft') p.edge = 'left';
      else if (e.key === 'ArrowRight') p.edge = 'right';
      else used = false;
      if (used) { e.preventDefault(); fabPosSave(p); applyFabPos(fab); fabDodge(fab); }
    });
    var scrollTimer = null;
    document.addEventListener('scroll', function (e) {
      if (!fabMobile() || !e.target || e.target.id !== 'view') return;
      fab.classList.add('fab-scrolling');
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(function () { fab.classList.remove('fab-scrolling'); fabDodge(fab); }, 400);
    }, true);
    window.addEventListener('resize', function () { applyFabPos(fab); fabDodge(fab); });
    /* live P3-2: dashboard rings paint async (skeleton → data) and
       can settle after the fixed 350/1200ms dodges — re-dodge on
       view mutations (debounced) so rest position is measured
       against the painted layout, incl. fresh #dashboard entry. */
    var _moT = null;
    try {
      var _mo = new MutationObserver(function () {
        if (!fabMobile() || fab.style.display === 'none' || dragging) return;
        clearTimeout(_moT);
        _moT = setTimeout(function () { fabDodge(fab); }, 150);
      });
      var _vEl = viewEl(); if (_vEl) _mo.observe(_vEl, { childList: true, subtree: true });
    } catch (e) {}
  }
  function ensureFab() {
    var fab = document.getElementById('aiFab');
    if (!fab) {
      fab = document.createElement('button');
      fab.id = 'aiFab'; fab.type = 'button'; fab.setAttribute('aria-label', 'المساعد الذكي');
      fab.innerHTML = '<span class="fab-ring"></span>' +
        '<svg viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="fabg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7b2d8b"/><stop offset="1" stop-color="#c2187a"/></linearGradient></defs>' +
        '<line x1="32" y1="6" x2="32" y2="14" stroke="#fff" stroke-width="3" stroke-linecap="round"/><circle cx="32" cy="5" r="3.5" fill="#ffd54d"/>' +
        '<rect x="10" y="14" width="44" height="34" rx="12" fill="url(#fabg)"/>' +
        '<rect x="16" y="21" width="32" height="18" rx="8" fill="#2b1140"/>' +
        '<circle class="fab-eye" cx="25" cy="30" r="3.2" fill="#7df0ff"/><circle class="fab-eye" cx="39" cy="30" r="3.2" fill="#7df0ff"/>' +
        '<path d="M25 36 q7 4 14 0" stroke="#7df0ff" stroke-width="2.4" fill="none" stroke-linecap="round"/>' +
        '<rect x="6" y="26" width="5" height="10" rx="2.5" fill="#7b2d8b"/><rect x="53" y="26" width="5" height="10" rx="2.5" fill="#7b2d8b"/></svg>' +
        '<span class="fab-label">المساعد الذكي</span><span class="fab-greet" id="fabGreet">أهلًا! اسألني عن أي باقة أو كود 👋</span>';
      fab.onclick = function () { if (fab._dragged) { fab._dragged = false; return; } advMode = 'chat'; go('advisor'); };
      document.body.appendChild(fab);
      initFabDrag(fab);
    }
    fab.style.display = (!session || view === 'advisor') ? 'none' : 'flex';
    if (fab.style.display !== 'none') {
      applyFabPos(fab);
      /* dodge on first paint / view change too, not only after scroll.
         Live P3: home rings paint async (skeleton → data), so a single
         350ms dodge measured pre-data layout and rested overlapped —
         re-dodge after data paint settles. */
      clearTimeout(fab._dodgeT); clearTimeout(fab._dodgeT2); clearTimeout(fab._dodgeT3);
      fab._dodgeT = setTimeout(function () { fabDodge(fab); }, 350);
      fab._dodgeT2 = setTimeout(function () { fabDodge(fab); }, 1200);
      fab._dodgeT3 = setTimeout(function () { fabDodge(fab); }, 2600);
      requestAnimationFrame(function () { requestAnimationFrame(function () { fabDodge(fab); }); });
    }
    var greetSeen = false;
    try { greetSeen = localStorage.getItem('wesmart.fabGreetSeen') === '1'; } catch (e) {}
    if (!_fabGreeted && !greetSeen && session && view !== 'advisor') {
      _fabGreeted = true;
      var hideGreet = function () {
        var g = document.getElementById('fabGreet'); if (g) g.classList.remove('show');
        try { localStorage.setItem('wesmart.fabGreetSeen', '1'); } catch (e) {}
        document.removeEventListener('pointerdown', hideGreet);
        document.removeEventListener('keydown', hideGreet);
        window.removeEventListener('scroll', hideGreet);
        var vv = viewEl(); if (vv) vv.removeEventListener('scroll', hideGreet);
      };
      setTimeout(function () {
        var g = document.getElementById('fabGreet'); if (!g) return;
        g.classList.add('show');
        document.addEventListener('pointerdown', hideGreet);
        document.addEventListener('keydown', hideGreet);
        window.addEventListener('scroll', hideGreet, { passive: true });
        var vv = viewEl(); if (vv) vv.addEventListener('scroll', hideGreet, { passive: true });
      }, 1200);
      setTimeout(hideGreet, 6200);
    }
  }

  function destroyCharts() { Object.keys(charts).forEach(function (k) { try { charts[k].destroy(); } catch (e) {} }); charts = {}; }
  function keepScroll(fn) { var y = currentScrollY(); fn(); restoreScrollY(y); }

  /* Phase 8 (accessibility, presentation only): skip-to-content link,
     toast live region, and label association for every form control.
     Labels: a visible <label> preceding a control is wired with `for`;
     any control still unlabelled gets an aria-label from its visible
     label text, placeholder, or a known-id map. A MutationObserver
     re-runs this for dynamically rendered sub-views and modals. */
  function enhanceLabels(root) {
    var IDLBL = { sysSort: 'ترتيب الباقات', mPick: 'اختر الشهر', logCat: 'تصنيف العمليات', setGold: 'حد WE Gold الشهري', budRange: 'الميزانية الشهرية', genQ: 'ابحث في الخدمات العامة', khSearch: 'ابحث في مركز المعرفة', coachSearch: 'ابحث في المواقف', sysQ: 'ابحث داخل النظام', dashSearch: 'ابحث عن نظام، باقة، سعر، عرض، إجراء أو مستند', searchInput: 'ابحث عن نظام، باقة، سعر، عرض، إجراء أو مستند' };
    root.querySelectorAll('label').forEach(function (l) {
      if (l.getAttribute('for')) return;
      if (l.querySelector('input,select,textarea')) return;
      var ctl = null, n = l.nextElementSibling;
      while (n && !ctl) { if (/INPUT|SELECT|TEXTAREA/.test(n.tagName)) ctl = n; else if (n.querySelector) ctl = n.querySelector('input,select,textarea'); n = n.nextElementSibling; }
      if (!ctl && l.parentElement) ctl = l.parentElement.querySelector('input,select,textarea');
      if (ctl && ctl.id) l.setAttribute('for', ctl.id);
    });
    root.querySelectorAll('input,select,textarea').forEach(function (el) {
      if (el.type === 'hidden') return;
      if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) return;
      if (el.id && document.querySelector('label[for="' + el.id + '"]')) return;
      if (el.closest && el.closest('label')) return;
      var txt = '', node = el;
      while (node && !txt) {
        var sib = node.previousElementSibling;
        while (sib) {
          if (sib.tagName === 'LABEL') { txt = sib.textContent.trim(); break; }
          var inner = sib.querySelector && sib.querySelector('label.lbl');
          if (inner) { txt = inner.textContent.trim(); break; }
          sib = sib.previousElementSibling;
        }
        node = node.parentElement;
        if (node && node.classList && (node.classList.contains('card') || node.classList.contains('modal'))) break;
      }
      if (!txt && el.id && IDLBL[el.id]) txt = IDLBL[el.id];
      if (!txt && el.placeholder) txt = el.placeholder.replace(/…$/, '');
      if (txt) el.setAttribute('aria-label', txt);
    });
  }
  function ensureA11y() {
    try { ensureA11yInner(); } catch (e) { /* presentation enhancement must never break rendering */ }
  }
  function ensureA11yInner() {
    var v = viewEl(); if (v && v.hasAttribute && !v.hasAttribute('tabindex')) v.setAttribute('tabindex', '-1');
    var tr = $('#toastRoot'); if (tr) { tr.setAttribute('aria-live', 'polite'); tr.setAttribute('role', 'status'); }
    if (!document.querySelector('.skip-link')) {
      var a = document.createElement('a');
      a.className = 'skip-link'; a.href = '#view'; a.textContent = 'تخطي إلى المحتوى الرئيسي';
      a.onclick = function (e) { e.preventDefault(); var vv = viewEl(); if (vv) { vv.focus(); vv.scrollTop = 0; } };
      document.body.insertBefore(a, document.body.firstChild);
    }
    if (!window._a11yObs && window.MutationObserver) {
      window._a11yObs = new MutationObserver(function () {
        if (window._a11yRaf) return;
        window._a11yRaf = requestAnimationFrame(function () { window._a11yRaf = 0; enhanceLabels(document); });
      });
      ['view', 'modalRoot', 'drawerRoot'].forEach(function (id) { var el = document.getElementById(id); if (el) window._a11yObs.observe(el, { childList: true, subtree: true }); });
    }
    enhanceLabels(document);
  }

  function render() { ensureA11y(); ensureFab();
    document.body.classList.toggle('chat-mode', !!session && view === 'advisor' && advMode === 'chat');
    destroyCharts();
    var el = $('#view');
    document.body.classList.toggle('login-mode', !session);
    if (!session) { renderLogin(el); txAfterRender(); return; }
    if (!state.K) { /* knowledge still loading — never render views against empty data */
      el.innerHTML = '<div class="card"><p>⏳ جارٍ تحميل قاعدة المعرفة…</p></div>';
      knowledgeReady.then(function () { render(); applyHash(); })
        .catch(function (err) {
          if ((err && err.auth) || !A.getSession()) { session = null; renderNav(); render(); toast('انتهت الجلسة — سجل الدخول من جديد'); return; }
          el.innerHTML = '<div class="alert err">حصلت مشكلة في تحميل قاعدة المعرفة: ' + esc(err && err.message ? err.message : 'خطأ غير معروف') + '</div>';
        });
      return;
    }
    document.body.classList.toggle('dash-mode', view === 'dashboard');
    if (view === 'dashboard') renderDashboard(el);
    else if (view === 'systems') renderDivisions(el);
    else if (view === 'division') renderDivision(el);
    else if (view === 'system') renderSystem(el);
    else if (view === 'search') renderSearch(el);
    else if (view === 'sales-tools') renderSalesTools(el);
    else if (view === 'compare') renderCompare(el);
    else if (view === 'advisor') renderAdvisor(el);
    else if (view === 'target') renderTarget(el);
    else if (view === 'general') renderGeneral(el);
    else if (view === 'forms') renderForms(el);
    else if (view === 'calculators') renderCalculators(el);
    else if (view === 'settings') renderSettings(el);
    else if (view === 'admin') { if (isAdmin()) window.WEAdmin.renderAdminPanel(el); else go('dashboard'); }
    else if (view === 'more') renderMore(el);
    else if (view === 'coach') renderCoach(el);
    else if (view === 'offers') renderOffers(el);
    else if (view === 'knowledge') renderKnowledge(el);
    else if (view === 'updates') renderUpdates(el);
    else if (view === 'favorites') renderFavorites(el);
    else if (view === 'quickstart') renderQuickStart(el);
    txAfterRender();
  }

  /* ---------- login (redesign 2026-12-10, Amr reference brief) ----------
     Visual hierarchy rebuilt to a premium enterprise standard; ALL auth
     behavior is preserved exactly (server-first A.login, specific error
     text, show-password eye, English-keyboard hint, space-trim and
     username-without-@te.eg acceptance live in WEAuth/api — untouched).
     «تذكرني» persists the USERNAME ONLY (never the password) for prefill;
     «نسيت كلمة المرور» shows honest guidance — no reset flow exists and
     none is faked. Session length stays the 12h server-signed token. */
  var REMEMBER_USER_KEY = 'wesmart.rememberUser';
  function rememberedUser() {
    try { var v = localStorage.getItem(REMEMBER_USER_KEY); return v ? String(v) : ''; } catch (e) { return ''; }
  }
  function renderLogin(el) {
    var savedUser = rememberedUser();
    el.innerHTML = '<div class="loginwrap">' +
      '<div class="login-decor" aria-hidden="true"><span class="login-orb o1"></span><span class="login-orb o2"></span><span class="login-orb o3"></span>' +
      '<svg class="login-arcs" viewBox="0 0 600 600" preserveAspectRatio="xMidYMid slice"><circle cx="520" cy="60" r="180"></circle><circle cx="520" cy="60" r="260"></circle><circle cx="60" cy="560" r="150"></circle><circle cx="60" cy="560" r="230"></circle></svg></div>' +
      '<div class="login-shell">' +
      '<div class="login-brand"><div class="login-logo">' + weLogoMark() + '</div>' +
      '<div class="login-brand-txt"><span class="login-brand-name">WE Sales Hub</span><span class="login-brand-tag" dir="ltr">Sales • Growth • Success</span></div></div>' +
      '<section class="card login-card" aria-labelledby="liTitle">' +
      '<div class="login-emblem" aria-hidden="true"><span class="login-emblem-ring"></span>' + weIcon('user') + '<span class="login-emblem-badge">we</span></div>' +
      '<p class="login-welcome" dir="ltr">Welcome to</p>' +
      '<h1 class="login-title" id="liTitle" dir="ltr">WE Sales Hub</h1>' +
      '<p class="login-subtitle">منصة موظفي مبيعات WE</p>' +
      '<div class="login-divider" aria-hidden="true"><span></span></div>' +
      '<p class="login-motto">معًا نحقق المزيد من النجاح</p>' +
      '<form id="liForm" novalidate>' +
      '<label class="lbl" for="liUser"><span class="login-lbl-txt">الإيميل أو اسم المستخدم</span><span class="login-lbl-ic">' + weIcon('user') + '</span></label>' +
      '<div class="login-field"><span class="login-field-ic" aria-hidden="true">' + weIcon('mail') + '</span><input id="liUser" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" inputmode="email" dir="ltr" placeholder="name@te.eg" value="' + esc(savedUser) + '"></div>' +
      '<label class="lbl" for="liPass"><span class="login-lbl-txt">كلمة السر</span><span class="login-lbl-ic">' + weIcon('lock') + '</span></label>' +
      '<div class="login-field login-field-pass"><button type="button" class="login-eye" id="liShow" title="إظهار كلمة السر" aria-label="إظهار كلمة السر" aria-pressed="false">' + weIcon('eye') + '</button><input id="liPass" type="password" autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false" dir="ltr" placeholder="••••••••"></div>' +
      '<p class="login-hint">تأكد إن الكيبورد إنجليزي — كلمة السر حساسة للحروف الكبيرة والصغيرة.</p>' +
      '<div class="login-row"><label class="login-remember" for="liRemember"><input type="checkbox" id="liRemember"' + (savedUser ? ' checked' : '') + '><span class="login-check" aria-hidden="true">' + weIcon('check') + '</span><span>تذكرني</span></label>' +
      '<button type="button" class="login-forgot" id="liForgot" aria-expanded="false" aria-controls="liForgotMsg">نسيت كلمة المرور؟</button></div>' +
      '<div id="liForgotMsg" class="login-forgot-msg" role="status" hidden>لإعادة تعيين كلمة السر، تواصل مع مدير النظام.</div>' +
      '<div id="liErr" aria-live="polite"></div>' +
      '<button type="submit" class="btn login-btn" id="liBtn"><span class="login-btn-spin" aria-hidden="true"></span><span class="login-btn-txt">تسجيل الدخول</span><span class="login-btn-ic" aria-hidden="true">' + weIcon('enter') + '</span></button>' +
      '</form>' +
      '<p class="login-note">الموظفون يدخلون ببيانات العرض الخاصة بهم، ومدير النظام يدخل بإيميله الرسمي وكلمة سره للتحكم الكامل في البيانات.</p>' +
      '<div class="login-security"><span class="login-security-ic" aria-hidden="true">' + weIcon('shield') + '</span><span class="login-security-txt"><b>بياناتك آمنة معنا</b><span>تأكد من أنك تستخدم الموقع الرسمي لشركة WE.</span></span></div>' +
      '</section>' +
      '<p class="login-footer" dir="ltr">WE Sales Hub <span aria-hidden="true">|</span> Internal Employee Platform</p>' +
      '</div></div>';
    var attempting = false;
    function setLoading(on) {
      var btn = $('#liBtn'), form = $('#liForm');
      if (btn) {
        btn.disabled = on;
        btn.classList.toggle('is-loading', on);
        var txt = btn.querySelector('.login-btn-txt');
        if (txt) txt.textContent = on ? 'جارٍ تسجيل الدخول…' : 'تسجيل الدخول';
      }
      if (form) form.setAttribute('aria-busy', on ? 'true' : 'false');
    }
    function attempt() {
      if (attempting) return;
      attempting = true;
      setLoading(true);
      $('#liErr').innerHTML = '';
      A.login($('#liUser').value, $('#liPass').value).then(function (r) {
        attempting = false;
        setLoading(false);
        if (r.ok) {
          /* remember-me: persist the username ONLY — never the password */
          try {
            if ($('#liRemember') && $('#liRemember').checked) localStorage.setItem(REMEMBER_USER_KEY, String($('#liUser').value || '').trim());
            else localStorage.removeItem(REMEMBER_USER_KEY);
          } catch (e) {}
          session = A.getSession(); renderNav();
          if (window.WEText) WEText.load();
          $('#view').innerHTML = '<div class="card"><p>⏳ جارٍ تحميل قاعدة المعرفة…</p></div>';
          ensureKnowledge().then(function () { if (!applyHash()) go('dashboard'); toast(r.role === 'admin' ? 'أهلاً يا عمرو 🛠️' : 'أهلاً بيك 👁️'); })
            .catch(function (err) { $('#view').innerHTML = '<div class="alert err">حصلت مشكلة في تحميل قاعدة المعرفة: ' + esc(err.message) + '</div>'; });
        }
        else $('#liErr').innerHTML = '<div class="alert err login-err" role="alert">' + esc(r.error) + '</div>';
      });
    }
    $('#liForm').addEventListener('submit', function (e) { e.preventDefault(); attempt(); });
    $('#liShow').onclick = function () { var p = $('#liPass'); p.type = (p.type === 'password') ? 'text' : 'password'; var shown = p.type === 'text'; var b = $('#liShow'); if (b) { b.setAttribute('aria-label', shown ? 'إخفاء كلمة السر' : 'إظهار كلمة السر'); b.setAttribute('title', shown ? 'إخفاء كلمة السر' : 'إظهار كلمة السر'); b.setAttribute('aria-pressed', shown ? 'true' : 'false'); b.innerHTML = weIcon(shown ? 'eyeOff' : 'eye'); } p.focus(); };
    $('#liForgot').onclick = function () {
      var msg = $('#liForgotMsg'), btn = $('#liForgot');
      var open = msg.hidden;
      msg.hidden = !open;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    };
    $('#liRemember').addEventListener('change', function () {
      /* unchecking forgets the saved username immediately */
      if (!this.checked) { try { localStorage.removeItem(REMEMBER_USER_KEY); } catch (e) {} }
    });
    $('#liPass').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); attempt(); } });
    $('#liUser').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('#liPass').focus(); } });
  }

  /* ---------- dashboard ---------- */
  function divisionIcon(did) {
    return { FV: 'phone', FBB: 'home', Mobile: 'mobile', GEN: 'doc2', GF: 'clock' }[did] || 'layers';
  }
  function monthlyEqOf(p) {
    var b = S.priceBreakdown ? S.priceBreakdown(p) : null;
    if (b) return b.monthly_equivalent;
    var v = displayPrice(p).value;
    if (v == null || v <= 0) return null;
    var per = S.effectivePackage(p).period;
    return (per === 'annual' || per === 'yearly') ? v / 12 : per === 'quarterly' ? v / 3 : v;
  }
  function recOk(p) { return S.isRecommendable ? S.isRecommendable(p) : (!S.isGrandfather(p) && (!S.isSellable || S.isSellable(p))); }
  function breakdownOf(p) { return S.priceBreakdown ? S.priceBreakdown(p) : null; }
  /* cheapest sellable package from a pool: incl-VAT monthly equivalent, grandfather/devices/one-time/short-validity excluded */
  function cheapestInPool(pkgs) {
    var pool = (pkgs || []).filter(function (p) {
      var e = S.effectivePackage(p);
      return monthlyEqOf(p) != null && recOk(p) && e.category !== 'device' && e.category !== 'addon' && e.category !== 'recharge' && e.period !== 'once' &&
        !(e.validity_days != null && e.validity_days < 28) &&
        S.targetCats(p).some(function (c) { return ['mobile', 'gold', 'fbb', 'fv', 'wallet'].indexOf(c) !== -1; });
    });
    pool.sort(function (a, b) {
      return (monthlyEqOf(a) - monthlyEqOf(b)) || (S.firstPayment(a) - S.firstPayment(b)) || ((S.quotaGB(b) || 0) - (S.quotaGB(a) || 0));
    });
    return pool[0] || null;
  }
  function systemCheapest(sys) { return sys ? cheapestInPool(S.visiblePackages(sys)) : null; }
  function divisionCheapest(divId) {
    var pkgs = [];
    S.getSystems(false).filter(function (x) { return x.division === divId; }).forEach(function (x) { pkgs = pkgs.concat(S.visiblePackages(x)); });
    return cheapestInPool(pkgs);
  }
  function cheapestLine(p) {
    if (!p) return '';
    var e = S.effectivePackage(p), v = displayPrice(p).value;
    if (e.period === 'annual' || e.period === 'yearly') return 'من ' + S.fmtMoney(v) + ' ج/سنة (≈ ' + S.fmtMoney(Math.round(monthlyEqOf(p) * 100) / 100) + ' ج/شهر)';
    if (e.period === 'quarterly') return 'من ' + S.fmtMoney(v) + ' ج/ربع سنة (≈ ' + S.fmtMoney(Math.round(monthlyEqOf(p) * 100) / 100) + ' ج/شهر)';
    return 'من ' + S.fmtMoney(v) + ' ج/شهر';
  }
  function searchHero(opts) {
    opts = opts || {};
    var chips = (opts.chips || []).map(function (c) { return '<button class="chip we-chip" data-q="' + esc(c.q) + '">' + esc(c.label) + '</button>'; }).join('');
    return '<section class="we-hero">' +
      (opts.greeting ? '<div class="we-hero-hi">' + esc(opts.greeting) + '</div>' : '') +
      '<div class="we-search">' + (opts.suggestId ? '<div id="' + esc(opts.suggestId) + '" class="suggest-box down" style="display:none"></div>' : '') +
      '<span class="we-search-ic">' + weIcon('search') + '</span>' +
      (opts.filterId ? '<button type="button" class="we-search-filter" id="' + esc(opts.filterId) + '" aria-label="فلاتر البحث المتقدمة" title="فلاتر البحث المتقدمة">' + weIcon('filter') + '</button>' : '') +
      '<span class="we-search-field"><input id="' + esc(opts.inputId) + '" aria-label="ابحث عن نظام، باقة، سعر، عرض، إجراء أو مستند" placeholder="' + esc(opts.placeholder || 'دور على باقة، نظام، كود…') + '" autocomplete="off">' +
      '<button type="button" class="we-clear" id="' + esc(opts.inputId) + 'Clear" aria-label="مسح البحث" style="display:none">×</button></span>' +
      '<button class="btn" id="' + esc(opts.btnId) + '">ابحث</button></div>' +
      (chips ? '<div class="we-hero-chips">' + chips + '</div>' : '') +
      (opts.extra || '') + '</section>';
  }
  /* phase 2: clear-search affordance — shows the × only while the input has text */
  function bindClear(inputId, onClear) {
    var inp = $('#' + inputId), btn = $('#' + inputId + 'Clear');
    if (!inp || !btn) return;
    function sync() { btn.style.display = inp.value ? '' : 'none'; }
    inp.addEventListener('input', sync);
    btn.onclick = function () { inp.value = ''; sync(); if (onClear) onClear(); inp.focus(); };
    sync();
  }
  /* billing groups (Amr 2026-12-06): كارت / فاتورة / شركات — counts from S.divisionGroupCounts */
  function groupSubLine(divId) {
    if (divId === 'GF') return '';
    var gc = S.divisionGroupCounts(divId);
    var parts = S.GROUP_ORDER.filter(function (g) { return gc[g].packages > 0 || gc[g].systems > 0; })
      .map(function (g) { return S.GROUP_SHORT[g] + ' ' + gc[g].packages; });
    return parts.length ? '<span class="we-div-sub">' + esc(parts.join(' · ')) + '</span>' : '';
  }
  function groupBadgeHtml(sys) {
    var gs = S.systemGroups(sys);
    var c = S.systemGroupCounts(sys);
    return gs.map(function (g) {
      var n = c[g];
      return '<span class="we-gbadge ' + esc(g) + '">' + esc(S.GROUP_SHORT[g]) + (gs.length > 1 && n ? ' ' + esc(n) : '') + '</span>';
    }).join(' ');
  }
  function divisionTile(d, opts) {
    opts = (opts && typeof opts === 'object' && !Array.isArray(opts)) ? opts : {};
    var list = S.getSystems(false).filter(function (x) { return x.division === d.id; });
    var pk = list.reduce(function (a, x) { return a + S.visiblePackages(x).length; }, 0);
    /* round-7: tile count matches the division page header (rendered cards) */
    var rendered = d.id === 'GF' ? list.length : S.GROUP_ORDER.reduce(function (a, g) { return a + list.filter(function (s) { return S.systemGroups(s).indexOf(g) !== -1; }).length; }, 0);
    var cheap = (d.id === 'GEN' || d.id === 'GF') ? null : divisionCheapest(d.id);
    return '<button class="we-div-tile' + (opts.big ? ' big' : '') + '" data-div="' + esc(d.id) + '">' +
      '<span class="we-div-ic">' + weIcon(divisionIcon(d.id)) + '</span>' +
      '<b>' + dtk('div:' + d.id + ':name_ar', d.name_ar) + (opts.big && d.name_en ? ' <span class="we-div-en">' + dtk('div:' + d.id + ':name_en', d.name_en) + '</span>' : '') + '</b>' +
      '<span class="we-div-counts">' + esc(rendered) + ' نظام • ' + esc(pk) + ' باقة</span>' + groupSubLine(d.id) +
      (opts.big ? '<span class="we-div-desc">' + dtk('div:' + d.id + ':desc', d.desc || '') + '</span>' : '') +
      (cheap ? '<span class="we-div-cheap' + ((S.effectivePackage(cheap).period === 'annual' || S.effectivePackage(cheap).period === 'yearly' || S.effectivePackage(cheap).period === 'quarterly') ? ' long' : '') + '">' + esc(cheapestLine(cheap)) + '</span><span class="we-div-cheapname">' + dtk('pkg:' + cheap.id + ':name', S.effectivePackage(cheap).name) + '</span>' : (opts.big ? '' : '<span class="we-div-cheapname">' + dtk('div:' + d.id + ':desc', d.desc || '') + '</span>')) +
      '</button>';
  }
  /* Amr correction 2026-12-10: change the WHOLE system's billing type
     from OUTSIDE — one tap on the card / page header, the system moves
     to its correct section everywhere immediately. Admin-only; the
     per-package exception stays a secondary option in the package
     editor. GF systems are unsubdivided, so no control there. */
  function billingOutsideHtml(sys) {
    if (!isAdmin() || sys.division === 'GF' || !window.WEAdmin) return '';
    var st = S.systemBillingState(sys);
    return '<div class="we-billctl" data-billctl="' + esc(sys.id) + '">' +
      '<span class="we-billctl-lbl">🧾 نوع النظام:</span>' +
      window.WEAdmin.billingSegmented(sys.id, st.group) +
      (st.confirmed
        ? '<span class="badge green">✅ مؤكد يدويًا — ' + esc(S.GROUP_SHORT[st.group]) + '</span>'
        : '<span class="badge amber">⚠️ غير مؤكد — الحالي: ' + esc(S.GROUP_SHORT[st.group]) + '</span>') +
      '</div>';
  }
  function bindBillingOutside(root) {
    if (!isAdmin() || !window.WEAdmin) return;
    window.WEAdmin.bindBillingSeg(root);
    $all('[data-billctl]', root).forEach(function (c) {
      c.addEventListener('click', function (e) { e.stopPropagation(); });
      c.addEventListener('keydown', function (e) { e.stopPropagation(); });
    });
  }
  function systemCard(sys, group) {
    var n = S.visiblePackages(sys).length;
    var gc = group ? S.systemGroupCounts(sys) : null;
    var pill = (group && gc && gc[group] !== n)
      ? esc(gc[group]) + ' باقة ' + esc(S.GROUP_SHORT[group]) + ' من ' + esc(n)
      : esc(n) + ' باقة';
    var cheap = systemCheapest(sys);
    var succ = (sys.availability === 'grandfather' && sys.successor) ? S.getSystem(sys.successor) : null;
    /* round-7: a system spanning several billing groups renders one card per group —
       suffix the group name so duplicate titles are distinguishable */
    var titleSuffix = (group && S.systemGroups(sys).length > 1) ? ' (' + S.GROUP_SHORT[group] + ')' : '';
    return '<div class="we-sys-card' + (sys._hidden ? ' dimmed' : '') + '" data-sys="' + esc(sys.id) + '" role="button" tabindex="0">' +
      '<div class="we-sys-head"><h3>' + dtk('sys:' + sys.id + ':name_ar', sys.name_ar) + esc(titleSuffix) + '</h3><span class="we-countpill">' + pill + '</span></div>' +
      '<p class="we-sys-desc">' + dtk('sys:' + sys.id + ':description', (sys.description || '').slice(0, 130), 130) + '</p>' +
      '<div class="we-sys-meta">' +
      (cheap ? '<span class="we-sys-cheap">' + esc(cheapestLine(cheap)) + '</span><span class="we-sys-cheapname">' + dtk('pkg:' + cheap.id + ':name', S.effectivePackage(cheap).name) + '</span>'
        : (sys.availability === 'grandfather' ? '<span class="we-sys-cheapname">أسعار مرجعية للعملاء الحاليين</span>' : '<span class="we-sys-cheapname">الأسعار غير مسجلة</span>')) +
      (sys.division !== 'GF' ? groupBadgeHtml(sys) : '') +
      (sys.availability === 'grandfather' ? '<span class="badge amber">🕰️ Grandfather</span>' : '') +
      (succ ? '<span class="we-sys-succ">البديل الحالي: ' + dtk('sys:' + succ.id + ':name_ar', succ.name_ar) + '</span>' : '') +
      (sys._adminAdded ? '<span class="badge green">مضاف</span>' : '') + (sys._hidden ? '<span class="badge red">مخفي</span>' : '') + (sys._edited ? '<span class="badge amber">معدّل</span>' : '') +
      '</div>' + billingOutsideHtml(sys) + '</div>';
  }
  function bindSysCards(root) {
    bindBillingOutside(root);
    $all('[data-sys]', root).forEach(function (b) {
      b.onclick = function (e) { if (e && e.target && e.target.closest && e.target.closest('[data-billctl]')) return; goSystem(b.dataset.sys); };
      /* real <button> elements activate natively on Enter/Space — adding keydown there would double-fire */
      if (b.tagName !== 'BUTTON') b.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goSystem(b.dataset.sys); } };
    });
  }
  /* quick-start set of real packages (favorites have their own dashboard section since phase 3) */
  function dashboardPicks() {
    var picks = [], seen = {};
    [divisionCheapest('FBB'), S.getPackage('gold-home-300'), divisionCheapest('Mobile'), divisionCheapest('FV')].forEach(function (p) {
      if (p && !seen[p.id]) { seen[p.id] = 1; picks.push(p); }
    });
    return { title: 'للبدء السريع', sub: 'أرخص باقة شهرية في كل قسم + WE Gold 300 المؤكدة من BSS', pkgs: picks.slice(0, 4) };
  }
  /* phase 3: real updates items shared by dashboard + updates view (real sources only) */
  function updatesItems() {
    var items = [];
    var lastChecked = '';
    (state.K.systems || []).forEach(function (s) {
      (s.packages || []).forEach(function (p) {
        if (p.official && p.official.checked && p.official.checked > lastChecked) lastChecked = p.official.checked;
      });
    });
    var diffs = reviewDiffsCount();
    if (lastChecked) {
      items.push({ icon: 'search', title: 'فحص الأسعار الرسمية على te.eg', date: lastChecked, body: diffs > 0 ? ('في ' + diffs + ' فرق سعر أكبر من جنيه واحد بانتظار المراجعة' + (isAdmin() ? ' — راجعها من الإعدادات واعتمد الصح.' : '.')) : 'لا توجد فروقات أكبر من جنيه واحد عن أسعارنا الحالية.', act: isAdmin() && diffs > 0 ? 'settings' : '', actLabel: 'مراجعة الأسعار' });
    }
    var conflicts = state.K.conflicts || [];
    conflicts.filter(function (c) { return c.status === 'resolved'; }).forEach(function (c) {
      var cid = c.id || conflicts.indexOf(c);
      items.push({ icon: 'check', title: 'تعارض اتحسم: ' + (c.topic || ''), titleHtml: 'تعارض اتحسم: ' + dtk('conflict:' + cid + ':title', c.topic || ''), date: '', body: c.adopted ? ('المعتمد: ' + c.adopted) : 'اتحسم لصالح القيم المعروضة في النظام.', bodyHtml: c.adopted ? ('المعتمد: ' + dtk('conflict:' + cid + ':adopted', c.adopted)) : null });
    });
    var openCount = conflicts.filter(function (c) { return c.status !== 'resolved'; }).length;
    if (openCount) items.push({ icon: 'alert', title: 'تعارضات قيد التأكيد', date: '', body: openCount + ' تعارض لسه بانتظار تأكيد من نظام البيع — الباقات المتأثرة معلّمة بتنبيه في صفحاتها.' });
    var meta = state.K.meta || {};
    var kbDate = (/(\d{4}-\d{2}-\d{2})/.exec(String(meta.cleaned || '')) || [])[1] || '';
    items.push({ icon: 'doc2', title: 'قاعدة المعرفة', date: kbDate, body: 'بيانات الأنظمة والباقات مدققة نظامًا نظامًا من مصادر الشركة الرسمية.' });
    return { items: items, lastChecked: lastChecked };
  }
  function updateItemHtml(it) {
    return '<div class="upd-item"><span class="upd-ic">' + weIcon(it.icon) + '</span><div style="flex:1;min-width:0"><b>' + (it.titleHtml || esc(it.title)) + '</b>' + (it.date ? ' <span class="upd-date">' + esc(S.fmtDate(it.date)) + '</span>' : '') + '<p>' + (it.bodyHtml || esc(it.body)) + '</p>' +
      (it.act ? '<div class="actions"><button class="btn secondary sm" data-upd-act="' + esc(it.act) + '">' + esc(it.actLabel) + '</button></div>' : '') + '</div></div>';
  }
  /* ---------- homepage redesign 2026-12-10 (Amr master brief) ----------
     Real data only: the welcome name derives from the authenticated
     session (remembered username from login, role from the verified
     token) — nothing is hardcoded; target rings compute from pace()
     over Amr's actual events/targets; category counts and starting
     prices come from the KB exactly like the previous tiles did. */
  function userDisplayName() {
    var u = rememberedUser();
    if (u) {
      var local = u.split('@')[0].replace(/[._-]+/g, ' ').trim();
      var first = local.split(/\s+/)[0].replace(/\d+$/, '');
      if (/^amr$/i.test(first)) return 'عمرو';
      if (first && first.toLowerCase() !== 'we') return first.charAt(0).toUpperCase() + first.slice(1);
    }
    return '';
  }
  function monthLabelAr(mk) {
    var names = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    var m = parseInt(String(mk).slice(5, 7), 10);
    return (names[m - 1] || '') + ' ' + String(mk).slice(0, 4);
  }
  function targetRingHtml(p, c) {
    var r = 32, circ = 2 * Math.PI * r;
    var pct = p.target ? Math.min(1, Math.max(0, p.pct)) : 0;
    var off = circ * (1 - pct);
    var gid = 'hpRingGrad-' + c.id;
    var pctTxt = p.target ? Math.round(p.pct * 100) + '%' : '—';
    /* dedupe (2026-12-11): «بدون تارجت» appears once (state line); sub carries the achieved count */
    var sub = p.target
      ? esc(p.achieved) + ' من ' + esc(p.target) + ' · المتبقي ' + esc(p.remaining)
      : (p.achieved ? esc(p.achieved) + ' محقق' : 'لا مبيعات بعد');
    var stateTxt = !p.target ? 'بدون تارجت' : (p.achieved === 0 ? 'لم يبدأ التحقيق بعد' : (p.status === 'behind' ? 'متأخر عن المعدل' : (p.status === 'ahead' ? 'متقدم' : 'على المسار')));
    return '<div class="hp-ring dash-tcat" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(pct * 100) + '" aria-label="نسبة تحقيق تارجت ' + esc(c.label) + '" aria-valuetext="' + esc(p.achieved) + ' من ' + (p.target ? esc(p.target) : 'بدون تارجت') + '">' +
      '<span class="hp-ring-vis"><svg class="hp-ring-svg" viewBox="0 0 80 80" aria-hidden="true"><defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F0A6D8"></stop><stop offset="1" stop-color="#8EC5FC"></stop></linearGradient></defs>' +
      '<circle cx="40" cy="40" r="' + r + '" fill="none" stroke="rgba(255,255,255,.28)" stroke-width="8"></circle>' +
      (p.target ? '<circle cx="40" cy="40" r="' + r + '" fill="none" stroke="url(#' + gid + ')" stroke-width="8" stroke-linecap="round" stroke-dasharray="' + circ.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '" transform="rotate(-90 40 40)"></circle>' : '') +
      '</svg><span class="hp-ring-pct">' + pctTxt + '</span></span>' +
      '<span class="hp-ring-lbl">' + esc(c.label) + '</span>' +
      '<span class="hp-ring-sub">' + sub + '</span>' +
      '<span class="hp-ring-state">' + esc(stateTxt) + (p.target && p.remaining ? ' · ' + p.perDay.toFixed(2) + '/يوم' : '') + '</span></div>';
  }
  function homeCatCard(opts) {
    return '<button class="hp-cat' + (opts.cls ? ' ' + opts.cls : '') + '"' + (opts.div ? ' data-div="' + esc(opts.div) + '"' : '') + (opts.sys ? ' data-sys="' + esc(opts.sys) + '"' : '') + '>' +
      '<span class="hp-cat-ic">' + weIcon(opts.icon) + '</span>' +
      '<span class="hp-cat-txt"><b>' + opts.titleHtml + '</b><span class="hp-cat-desc we-div-desc">' + opts.descHtml + '</span>' +
      '<span class="hp-cat-meta">' + opts.metaHtml + '</span></span>' +
      '<span class="hp-cat-chev" aria-hidden="true">' + weIcon('chevL') + '</span></button>';
  }
  function renderDashboard(el) {
    if (!state.K) {
      el.innerHTML = '<section class="hp-hero" aria-busy="true"><div class="hp-skel w60"></div><div class="hp-skel w90"></div><div class="hp-skel w90 tall"></div></section>' +
        '<section class="we-sec"><div class="hp-target"><div class="hp-skel w40 light"></div><div class="hp-rings">' + [1, 2, 3, 4, 5].map(function () { return '<div class="hp-ring hp-skel-ring"></div>'; }).join('') + '</div></div></section>' +
        '<p class="muted" role="status">جارٍ تحميل بيانات الصفحة الرئيسية…</p>';
      return;
    }
    var mk = monthKey(new Date());
    var main5 = TARGET_CATS.slice(0, 5);
    var behind = main5.filter(function (c) { return pace(mk, c.id).status === 'behind'; });
    var recent = state.events.slice().sort(function (a, b) { return (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')); }).slice(0, 5);
    var divs = (state.K.divisions || []).filter(function (d) { return d.id !== 'GF'; });
    var picks = dashboardPicks();
    var favPkgs = state.favorites.map(function (id) { return S.getPackage(id); }).filter(Boolean);
    var hubFavList = khFavs();
    var recents = recentViews();
    var recentSys = recents.filter(function (x) { return x.k === 'sys'; }).map(function (x) { return S.getSystem(x.id); }).filter(Boolean).slice(0, 4);
    var recentPkgs = recents.filter(function (x) { return x.k === 'pkg'; }).map(function (x) { return S.getPackage(x.id); }).filter(Boolean).slice(0, 4);
    var upd = updatesItems();
    var goldSys = S.getSystem('we-gold'), paySys = S.getSystem('we-pay');
    var recentChips = state.recentSearches.length ? '<div class="chips dash-recent-chips">' + state.recentSearches.slice(0, 4).map(function (q) { return '<button class="chip" data-q="' + esc(q) + '">🕘 ' + esc(q) + '</button>'; }).join('') + '</div>' : '';
    var uName = userDisplayName();
    var roleLbl = isAdmin() ? 'مدير النظام' : 'موظف مبيعات — عرض فقط';
    var extraCats = TARGET_CATS.slice(5).filter(function (c) { return (targetsFor(mk)[c.id] || 0) > 0; });
    var ringCats = main5.concat(extraCats);
    var anyTarget = ringCats.some(function (c) { return (targetsFor(mk)[c.id] || 0) > 0; });
    var targetsReady = !!(state.settings && state.settings.targets);
    var catOrder = ['FBB', 'FV', 'Mobile', 'GEN'];
    var catById = {}; divs.forEach(function (d) { catById[d.id] = d; });
    var goldCheap = goldSys ? systemCheapest(goldSys) : null;
    function divMeta(d) {
      var list = S.getSystems(false).filter(function (x) { return x.division === d.id; });
      var pk = list.reduce(function (a, x) { return a + S.visiblePackages(x).length; }, 0);
      var rendered = S.GROUP_ORDER.reduce(function (a, g) { return a + list.filter(function (s) { return S.systemGroups(s).indexOf(g) !== -1; }).length; }, 0);
      var cheap = (d.id === 'GEN') ? null : divisionCheapest(d.id);
      return '<span class="we-div-counts">' + esc(rendered) + ' نظام • ' + esc(pk) + ' باقة</span>' +
        (cheap ? '<span class="hp-cat-price">' + esc(cheapestLine(cheap)) + '</span>' : '');
    }
    el.innerHTML =
      /* 1) premium hero: personalized welcome + global search (existing engine) */
      '<section class="hp-hero"><div class="hp-hero-decor" aria-hidden="true"><span class="hp-orb o1"></span><span class="hp-orb o2"></span></div>' +
      '<div class="dash-welcome"><div class="dash-welcome-txt"><h1 class="dash-title">أهلاً بك' + (uName ? ' يا ' + esc(uName) : '') + '</h1>' +
      '<p class="dash-sub">منصة WE الذكية في مكان واحد</p></div>' +
      '<span class="dash-role">' + weIcon(isAdmin() ? 'shield' : 'eye') + esc(roleLbl) + '</span></div>' +
      searchHero({
        inputId: 'dashSearch', btnId: 'dashSearchBtn', suggestId: 'dashSuggest', filterId: 'dashFilterBtn',
        placeholder: 'ابحث عن نظام، باقة، سعر أو عرض...',
        chips: [
          { q: 'أرخص باقة إنترنت للبيت', label: 'أرخص إنترنت بيت' },
          { q: 'سعر WE Gold 600', label: 'WE Gold 600' },
          { q: 'قولي باقات النيترو', label: 'باقات النيترو' }
        ],
        extra: recentChips
      }) + '</section>' +
      /* 2) sales target dashboard — real rings from pace() over actual data */
      '<section class="we-sec"><div class="hp-target"><div class="dash-sec-head"><h2 class="sec-title hp-target-title">' + weIcon('target') + 'حالة التارجت — ' + esc(monthLabelAr(mk)) + '</h2><button class="btn secondary sm hp-target-btn" data-act="target">عرض التفاصيل</button></div>' +
      (!targetsReady ? '<p class="hp-target-empty">بيانات التارجت غير متاحة حاليًا.</p>' :
        '<div class="hp-rings">' + ringCats.map(function (c) { return targetRingHtml(pace(mk, c.id), c); }).join('') + '</div>' +
        (function () { /* P0 honest home state: recorded sales exist but not this month */
          if (state.events.length > 0 && monthEvents(mk).length === 0) {
            var lastM = state.events.map(function (e) { return e.date ? e.date.slice(0, 7) : ''; }).filter(Boolean).sort().pop();
            if (lastM) return '<p class="hp-datanote">لا مبيعات مسجلة في ' + esc(monthLabelAr(mk)) + ' — آخر شهر فيه مبيعات: ' + esc(monthLabelAr(lastM)) + ' (' + monthEvents(lastM).length + ' عملية) · الإجمالي المسجل: ' + state.events.length + ' عملية بيع و' + state.payments.length + ' مدفوعة</p>';
          }
          return '';
        })() +
        (!anyTarget ? '<p class="hp-target-empty">لسه مفيش تارجت متسجل للشهر ده' + (isAdmin() ? ' — سجّله من مركز التارجت عشان تظهر النسب.' : '.') + '</p>' : '') +
        (behind.length ? '<p class="hp-target-behind">⚠️ فئات متأخرة عن المعدل: ' + behind.map(function (c) { return esc(c.label); }).join('، ') + '</p>' : '')) +
      '</div></section>' +
      /* 3) quick access */
      '<section class="we-sec"><h2 class="sec-title">الوصول السريع</h2><div class="hp-quick-wrap"><nav class="dash-actions hp-quick" aria-label="إجراءات سريعة">' +
      '<button class="hp-act-new dash-act" data-act="advisor"><span class="hp-new-badge">جديد</span><span class="dash-act-ic">' + weIcon('robot') + '</span><b>المساعد الذكي</b></button>' +
      '<button class="dash-act" data-act="calculators"><span class="dash-act-ic">' + weIcon('calc') + '</span><b>أدوات المبيعات</b></button>' +
      '<button class="hp-act-hot dash-act" data-act="offers"><span class="dash-act-ic">' + weIcon('tag') + '</span><b>العروض</b></button>' +
      '<button class="dash-act" data-act="systems"><span class="dash-act-ic">' + weIcon('layers') + '</span><b>الأنظمة</b></button>' +
      '<button class="dash-act" data-act="forms"><span class="dash-act-ic">' + weIcon('doc') + '</span><b>النماذج</b></button>' +
      '<button class="dash-act" data-act="coach"><span class="dash-act-ic">' + weIcon('book') + '</span><b>الدليل والمساعدة</b></button></nav>' +
      '<button type="button" class="hp-quick-more" id="hpQuickMore" aria-label="تمرير الاختصارات للمزيد">' + weIcon('chevL') + '</button></div></section>' +
      /* 4) main service categories (real counts + starting prices) */
      '<section class="we-sec"><h2 class="sec-title">أقسامنا الرئيسية</h2><div class="we-div-grid big hp-cats">' +
      catOrder.filter(function (id) { return catById[id]; }).map(function (id) {
        var d = catById[id];
        return homeCatCard({ div: d.id, icon: divisionIcon(d.id), titleHtml: dtk('div:' + d.id + ':name_ar', d.name_ar), descHtml: dtk('div:' + d.id + ':desc', d.desc || ''), metaHtml: divMeta(d) });
      }).join('') +
      (goldSys ? homeCatCard({ sys: 'we-gold', cls: 'hp-cat-gold', icon: 'crown', titleHtml: 'WE Gold', descHtml: 'مزايا أكثر — قيمة أكبر: باقات شاملة قبل الخصم وبعد خصم الموظفين 50%', metaHtml: '<span class="we-div-counts">' + esc(S.visiblePackages(goldSys).length) + ' باقة</span>' + (goldCheap ? '<span class="hp-cat-price">' + esc(cheapestLine(goldCheap)) + '</span>' : '') }) : '') +
      (paySys ? homeCatCard({ sys: 'we-pay', cls: 'hp-cat-pay', icon: 'wallet', titleHtml: 'WE Pay — المحفظة', descHtml: 'ادفع بكل سهولة وأمان: أكواد وخدمات المحفظة', metaHtml: '<span class="we-div-counts">' + esc((paySys.codes || []).length) + ' كود • ' + esc(S.visiblePackages(paySys).length) + ' باقة</span>' }) : '') +
      '</div>' +
      '<button class="we-gf-entry" data-div="GF">' + weIcon('clock') + '<span><b>الأنظمة القديمة (Grandfather)</b><span class="we-gf-sub">موقوفة للاشتراك الجديد — للعملاء الحاليين فقط، وكل نظام معروض مع بديله الحالي</span></span></button></section>' +
      '<section class="we-sec"><button class="gold-banner" data-gold="1"><span class="gb-txt"><b>⭐ WE Gold</b><span>باقات شاملة تبدأ من 383 ج — خصم الموظفين 50% يبدأ من باقة 600: من 452.41 ج/شهر</span></span><span class="gb-cta">اعرف أكتر ‹</span></button></section>' +
      /* quick-start picks */
      (picks.pkgs.length ? '<section class="we-sec"><h2 class="sec-title">' + esc(picks.title) + '</h2><p class="muted small we-sec-sub">' + esc(picks.sub) + '</p><div class="pkggrid">' + picks.pkgs.map(function (p) { return pkgCard(p, null, { showSys: true }); }).join('') + '</div></section>' : '') +
      /* 5) recent updates (real sources only) */
      '<section class="we-sec"><div class="dash-sec-head"><h2 class="sec-title">آخر تحديثات البيانات</h2><button class="btn ghost sm" data-act="updates">كل التحديثات</button></div><div class="card">' +
      (upd.items.length ? upd.items.slice(0, 3).map(updateItemHtml).join('') : '<p class="muted">مفيش تحديثات جديدة' + (upd.lastChecked ? ' — آخر فحص أسعار رسمية: ' + esc(S.fmtDate(upd.lastChecked)) : '') + '.</p>') +
      '</div></section>' +
      /* 6) favorites & recently viewed */
      '<section class="we-sec"><div class="dash-sec-head"><h2 class="sec-title">⭐ المفضلة وآخر ما شفته</h2><button class="btn ghost sm" data-act="favorites">صفحة المفضلة</button></div>' +
      (favPkgs.length ? '<div class="pkggrid">' + favPkgs.slice(0, 4).map(function (p) { return pkgCard(p, null, { showSys: true }); }).join('') + '</div>' : '<div class="card"><p class="muted">لسه مفيش باقات مفضلة — دوس نجمة أي باقة عشان تظهر هنا.</p><div class="actions"><button class="btn secondary" data-act="offers">تصفح العروض والباقات</button></div></div>') +
      (hubFavList.length ? '<h3 class="dash-sub-title">من مركز المعرفة</h3><div class="ia-tiles">' + hubFavList.slice(0, 4).map(function (f) { return '<button class="ia-tile" data-khopen="' + esc(f.id) + '"><span class="ia-tile-ic">' + weIcon('star') + '</span><span><b>' + khFavTitleHtml(f) + '</b><span class="ia-tile-sub">' + esc(KH_TYPE_LABEL[f.type] || f.type) + (f.sub ? ' · ' + esc(f.sub) : '') + '</span></span></button>'; }).join('') + '</div>' : '') +
      (recentSys.length ? '<h3 class="dash-sub-title">أنظمة شفتها قريبًا</h3><div class="we-sys-grid">' + recentSys.map(function (s) { return systemCard(s); }).join('') + '</div>' : '') +
      (recentPkgs.length ? '<h3 class="dash-sub-title">باقات شفتها قريبًا</h3><div class="ia-tiles">' + recentPkgs.map(function (p) { var sys = S.systemOfPackage(p.id); return '<button class="ia-tile" data-detail="' + esc(p.id) + '"><span class="ia-tile-ic">' + weIcon('tag') + '</span><span><b>' + dtk('pkg:' + p.id + ':name', S.effectivePackage(p).name) + '</b><span class="ia-tile-sub">' + (sys ? dtk('sys:' + sys.id + ':name_ar', sys.name_ar) : '') + '</span></span></button>'; }).join('') + '</div>' : '') +
      '</section>' +
      /* promo banner — brand message (no live promo content source exists) */
      '<section class="we-sec"><div class="hp-promo"><div class="hp-promo-txt"><b>معًا نحقق المزيد من النجاح</b><span>WE Sales Hub</span></div>' +
      '<svg class="hp-promo-art" viewBox="0 0 160 72" aria-hidden="true"><path d="M6 62 L44 44 L74 50 L108 26 L146 10" fill="none" stroke="#F0A6D8" stroke-width="4" stroke-linecap="round"></path><path d="M134 8 h14 v14" fill="none" stroke="#F0A6D8" stroke-width="4" stroke-linecap="round"></path><rect x="18" y="48" width="10" height="18" rx="2" fill="rgba(255,255,255,.35)"></rect><rect x="52" y="40" width="10" height="26" rx="2" fill="rgba(255,255,255,.5)"></rect><rect x="86" y="30" width="10" height="36" rx="2" fill="rgba(255,255,255,.65)"></rect><rect x="120" y="20" width="10" height="46" rx="2" fill="rgba(255,255,255,.8)"></rect></svg></div></section>' +
      (S.coach() ? '<section class="we-sec"><div class="card coach-hero"><h3>🎓 مساعدة موظف المبيعات — نصيحة اليوم</h3><p>' + dtk('coach:tip:' + coachTip().idx, coachTip().text) + '</p><div class="actions"><button class="btn sm" data-act="coach">افتح الدليل</button><button class="btn secondary sm" data-act="roleplay">🎭 تدريب تمثيلي</button></div></div></section>' : '') +
      (recent.length ? '<section class="we-sec"><h2 class="sec-title">🧾 آخر المبيعات</h2><div class="card">' + recent.map(eventRow).join('') + '</div></section>' : '<section class="we-sec"><div class="card"><p class="muted">لسه مفيش مبيعات مسجلة. ' + (isAdmin() ? 'استورد شيت BSS من مركز التارجت أو ضيف بيع يدوي.' : '') + '</p></div></section>');
    function dashGoSearch(q) { pendingSearchQ = q; go('search'); }
    var fb = $('#dashFilterBtn'); if (fb) fb.onclick = function () { dashGoSearch($('#dashSearch').value); };
    var qm = $('#hpQuickMore'); if (qm) qm.onclick = function () { var q = $('.hp-quick', el); if (q) q.scrollBy({ left: -220, behavior: 'smooth' }); };
    $('#dashSearchBtn').onclick = function () { hideSuggest('#dashSuggest'); dashGoSearch($('#dashSearch').value); };
    $('#dashSearch').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('#dashSearchBtn').click(); if (e.key === 'Escape') hideSuggest('#dashSuggest'); });
    $('#dashSearch').addEventListener('input', function (e) { showSuggest('#dashSuggest', e.target.value, function (s) { hideSuggest('#dashSuggest'); dashGoSearch(s.send); }); });
    bindClear('dashSearch', function () { hideSuggest('#dashSuggest'); });
    $all('[data-upd-act]', el).forEach(function (b) { b.onclick = function () { go(b.dataset.updAct); }; });
    bindSysCards(el);
    $all('[data-div]').forEach(function (b) { b.onclick = function () { goDivision(b.dataset.div); }; });
    $all('[data-act]').forEach(function (b) {
      if (b.dataset.act === 'coach') { b.onclick = function () { go('coach'); }; return; }
      if (b.dataset.act === 'roleplay') { b.onclick = function () { startRoleplay(null); }; return; }
      b.onclick = function () {
        var a = b.dataset.act;
        if (a === 'advisor') go('advisor');
        else if (a === 'systems') go('systems');
        else if (a === 'offers') go('offers');
        else if (a === 'updates') go('updates');
        else if (a === 'favorites') go('favorites');
        else if (a === 'forms') go('forms');
        else if (a === 'compare') go('compare');
        else if (a === 'calculators') go('sales-tools');
        else { go('target'); setTimeout(function () { if (a === 'import') { var f = $('#importFile'); if (f) f.click(); } if (a === 'add') openManualAdd(); }, 60); }
      };
    });
    bindPkgCards(el);
    $all('[data-khopen]', el).forEach(function (b) { b.onclick = function () { var f = khFavs().find(function (x) { return x.id === b.dataset.khopen; }); if (f) khOpenFav(f); }; });
    $all('[data-q]', el).forEach(function (b) { b.onclick = function () { go('search'); setTimeout(function () { var si = $('#searchInput'); if (si) si.value = b.dataset.q; runSearch(b.dataset.q); }, 30); }; });
    $all('[data-gold]', el).forEach(function (b) { b.onclick = function () { goSystem('we-gold'); }; });
  }

  function eventRow(e) {
    return '<div class="kv"><span>' + esc((TARGET_CATS.find(function (c) { return c.id === effCat(e); }) || {}).icon || '') + ' ' + esc(e.subtype || CAT_LABEL[effCat(e)] || '') + ' — ' + esc(e.service_number || '') + (e.reversed ? ' <span class="badge amber">عكسية</span>' : '') + (e.gold_candidate && !e.gold_confirmed ? ' <span class="badge amber">مرشح Gold</span>' : '') + '</span><b>' + S.fmtMoney(e.amount) + ' ج<br><span class="muted small">' + esc(S.fmtDate(e.date)) + '</span></b></div>';
  }

  /* ---------- systems taxonomy views ---------- */
  function crumbSep() { return '<span class="crumb-sep" aria-hidden="true">' + weIcon('chevL') + '</span>'; }
  function breadcrumb(sys, pkg) {
    var d = S.divisionOf(sys);
    var sec = iaSectionOf(sys);
    var h = '<nav class="crumbs we-breadcrumb" aria-label="مسار التنقل"><button class="crumb" data-crumb-root="1">' + weIcon('layers') + 'الأنظمة والخدمات</button>' + crumbSep() +
      '<button class="crumb" data-crumb-div="' + esc(d.id) + '" data-crumb-sec="' + esc(sec.key) + '">' + weIcon(divisionIcon(d.id)) + esc(sec.label) + '</button>' + crumbSep();
    if (pkg) h += '<button class="crumb" data-crumb-sys="' + esc(sys.id) + '">' + dtk('sys:' + sys.id + ':name_ar', sys.name_ar) + '</button>' + crumbSep() + '<span class="crumb-cur" aria-current="page">' + dtk('pkg:' + pkg.id + ':name', pkg.name) + '</span>';
    else h += '<span class="crumb-cur" aria-current="page">' + dtk('sys:' + sys.id + ':name_ar', sys.name_ar) + '</span>';
    return h + '</nav>';
  }
  function breadcrumbDivision(d) {
    return '<nav class="crumbs we-breadcrumb" aria-label="مسار التنقل"><button class="crumb" data-crumb-root="1">' + weIcon('layers') + 'الأنظمة والخدمات</button>' + crumbSep() +
      '<span class="crumb-cur" aria-current="page">' + esc(iaSectionOf({ division: d.id }).label) + '</span></nav>';
  }
  function bindCrumbs(root) {
    $all('[data-crumb-root]', root).forEach(function (b) { b.onclick = function () { closeModal(true); go('systems'); }; });
    $all('[data-crumb-div]', root).forEach(function (b) { b.onclick = function () { closeModal(true); if (b.dataset.crumbSec === 'sys-pay') goSystem('we-pay'); else if (b.dataset.crumbSec === 'sys-gold') goSystem('we-gold'); else goDivision(b.dataset.crumbDiv); }; });
    $all('[data-crumb-sys]', root).forEach(function (b) { b.onclick = function () { closeModal(true); goSystem(b.dataset.crumbSys); }; });
  }

  function renderDivisions(el) {
    var divs = (state.K.divisions || []).filter(function (d) { return d.id !== 'GF'; });
    var gfSystems = S.getSystems(isAdmin()).filter(function (x) { return x.division === 'GF'; });
    el.innerHTML = '<h1 class="view-title">الأنظمة</h1><p class="muted">كل نظام لوحده بكل تفاصيله — اختر القسم ثم النظام.</p>' +
      '<div class="we-div-grid big">' + divs.map(function (d) { return divisionTile(d, { big: true }); }).join('') + '</div>' +
      '<div class="we-div-grid big" style="margin-top:12px"><button class="we-div-tile big" data-div="HUB"><span class="we-div-ic">' + weIcon('doc2') + '</span><b>النماذج والأكواد العامة</b><span class="we-div-counts">' + esc((state.K.general.forms || []).length) + ' نموذج</span><span class="we-div-desc">نماذج الشركة القابلة للتنزيل، أكواد عامة، إجراءات ورسوم عامة.</span></button></div>' +
      (gfSystems.length ? '<section class="we-sec we-old-sec"><h2 class="sec-title">الأنظمة القديمة (Grandfather)</h2><p class="muted small we-sec-sub">غير متاحة للاشتراك الجديد — للعملاء الحاليين فقط، وكل نظام معروض مع بديله الحالي.</p><div class="we-sys-grid">' + gfSystems.map(systemCard).join('') + '</div></section>' : '');
    $all('[data-div]').forEach(function (b) { b.onclick = function () { if (b.dataset.div === 'HUB') go('general'); else goDivision(b.dataset.div); }; });
    bindSysCards(el);
  }

  function renderDivision(el) {
    var d = (state.K.divisions || []).find(function (x) { return x.id === viewParam; });
    if (!d) { go('systems'); return; }
    var list = S.getSystems(isAdmin()).filter(function (x) { return x.division === d.id; });
    var pkTotal = list.reduce(function (a, x) { return a + S.visiblePackages(x).length; }, 0);
    var cheap = (d.id === 'GEN' || d.id === 'GF') ? null : divisionCheapest(d.id);
    var groupedHtml;
    /* round-7: header count = rendered cards (spanning systems render once per group) */
    var renderedCount = list.length;
    var groupJumpHtml = '';
    if (d.id === 'GF') {
      groupedHtml = '<div class="we-sys-grid">' + list.map(function (s) { return systemCard(s); }).join('') + '</div>';
    } else {
      var gc = S.divisionGroupCounts(d.id);
      var groups = S.GROUP_ORDER.map(function (g) {
        return { g: g, systems: list.filter(function (s) { return S.systemGroups(s).indexOf(g) !== -1; }) };
      }).filter(function (x) { return x.systems.length; });
      renderedCount = groups.reduce(function (a, x) { return a + x.systems.length; }, 0);
      /* groups-ui: a sticky segmented jump control makes the كارت/فاتورة/شركات split
         visible before scrolling and keeps it visible while moving between sections */
      if (groups.length > 1) {
        groupJumpHtml = '<nav class="we-group-jump" aria-label="التنقل بين أقسام الأنظمة">' + groups.map(function (x, i) {
          return '<button type="button" class="we-group-jump-btn ' + esc(x.g) + (i === 0 ? ' active' : '') + '" data-group-jump="' + esc(x.g) + '"' + (i === 0 ? ' aria-current="true"' : '') + '>' +
            '<span class="we-group-jump-name">' + esc(S.GROUP_SHORT[x.g]) + '</span>' +
            '<span class="we-group-jump-count">' + esc(x.systems.length) + ' نظام</span></button>';
        }).join('') + '</nav>';
      }
      groupedHtml = groups.map(function (x) {
        var g = x.g, inGroup = x.systems;
        var secId = 'group-' + d.id + '-' + g;
        var titleId = secId + '-title';
        return '<section class="we-group-sec ' + esc(g) + '" id="' + esc(secId) + '" data-group-sec="' + esc(g) + '" aria-labelledby="' + esc(titleId) + '">' +
          '<header class="we-group-head"><div class="we-group-titlewrap">' +
          '<h2 class="we-group-title" id="' + esc(titleId) + '">' + esc(S.GROUP_LABELS[g]) + '</h2></div>' +
          '<span class="we-group-counts">' + esc(inGroup.length) + ' نظام • ' + esc(gc[g].packages) + ' باقة</span></header>' +
          '<div class="we-sys-grid">' + inGroup.map(function (s) { return systemCard(s, g); }).join('') + '</div></section>';
      }).join('');
    }
    el.innerHTML = breadcrumbDivision(d) + '<h1 class="view-title">' + dtk('div:' + d.id + ':name_ar', d.name_ar) + '</h1>' +
      '<p class="muted">' + dtk('div:' + d.id + ':desc', d.desc) + ' — كل نظام له صفحته الكاملة.</p>' +
      '<p class="we-div-summary"><span class="badge">' + esc(renderedCount) + ' نظام</span> <span class="badge">' + esc(pkTotal) + ' باقة</span>' +
      (cheap ? ' <span class="we-div-cheap">' + esc(cheapestLine(cheap)) + '</span> <span class="muted small">' + dtk('pkg:' + cheap.id + ':name', S.effectivePackage(cheap).name) + '</span>' : '') + '</p>' +
      (d.id === 'GEN' ? '<div class="we-div-grid big" style="margin-bottom:12px"><button class="we-div-tile big" data-div="HUB"><span class="we-div-ic">' + weIcon('doc2') + '</span><b>الأكواد والإجراءات والنماذج العامة</b><span class="we-div-desc">أكواد عامة، إجراءات ورسوم، ونماذج الشركة القابلة للتنزيل.</span></button></div>' : '') +
      groupJumpHtml + groupedHtml +
      (isAdmin() ? '<div class="actions"><button class="btn secondary" id="addSysBtn">➕ نظام جديد في ' + dtk('div:' + d.id + ':name_ar', d.name_ar) + '</button></div>' : '');
    bindSysCards(el); bindCrumbs(el);
    if (groupJumpHtml) {
      var setActiveGroup = function (g) {
        $all('[data-group-jump]', el).forEach(function (b) {
          var on = b.dataset.groupJump === g;
          b.classList.toggle('active', on);
          if (on) b.setAttribute('aria-current', 'true'); else if (b.removeAttribute) b.removeAttribute('aria-current');
        });
      };
      $all('[data-group-jump]', el).forEach(function (b) {
        b.onclick = function () {
          var sec = document.getElementById('group-' + d.id + '-' + b.dataset.groupJump);
          setActiveGroup(b.dataset.groupJump);
          if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
        };
      });
      var updateActiveGroup = function () {
        if (view !== 'division' || viewParam !== d.id) return;
        var secs = $all('[data-group-sec]', el);
        if (!secs.length || !secs[0].getBoundingClientRect) return;
        var viewTop = el.getBoundingClientRect().top;
        var current = secs[0].dataset.groupSec;
        secs.forEach(function (sec) {
          if (sec.getBoundingClientRect().top <= viewTop + 118) current = sec.dataset.groupSec;
        });
        setActiveGroup(current);
      };
      el.onscroll = updateActiveGroup;
      window.onscroll = updateActiveGroup;
      updateActiveGroup();
    }
    $all('[data-div]', el).forEach(function (b) { b.onclick = function () { if (b.dataset.div === 'HUB') go('general'); else goDivision(b.dataset.div); }; });
    var ab = $('#addSysBtn'); if (ab) ab.onclick = function () { window.WEAdmin.openAddSystem(d.id); };
  }

  function groupPackages(pkgs) {
    function keyOf(p) {
      if (p.variant) return 'variant:' + p.variant;
      if (p.voice_variant) return 'voice:' + p.voice_variant + '|' + (p.period || '');
      if (p.family) return 'family:' + p.family;
      return 'all';
    }
    var groups = [], seen = {};
    pkgs.forEach(function (p) {
      var k = keyOf(p);
      if (!seen[k]) { seen[k] = { key: k, items: [] }; groups.push(seen[k]); }
      seen[k].items.push(p);
    });
    function label(k) {
      if (k.indexOf('variant:') === 0) return k.slice(8) === 'Home' ? '🏠 WE Gold Home — موبايل + إنترنت منزلي' : k.slice(8) === 'Standalone' ? '📱 WE Gold Standalone — موبايل فقط' : k.slice(8);
      if (k.indexOf('voice:') === 0) {
        var parts = k.slice(6).split('|');
        return (parts[0] === 'voice50' ? 'صوت 50 (3750 دقيقة)' : 'صوت 40 (600 دقيقة)') + (parts[1] === 'annual' ? ' — سنوي' : ' — شهري');
      }
      if (k.indexOf('family:') === 0) return k.slice(7);
      return '';
    }
    return groups.map(function (g) { return { label: label(g.key), items: g.items }; });
  }

  /* ===== design v8: WE 2026-style full-detail package cards (structure only; our data/logic) ===== */
  var pendingPkgHighlight = null;
  function pkgDeposit(p) { var b = breakdownOf(p); return b ? b.deposit : (S.effectivePackage(p).deposit_egp || S.effectivePackage(p).deposit || 0); }
  function pkgFirstDue(p) { var b = breakdownOf(p); return b && b.due_at_contracting != null ? b.due_at_contracting : Math.round((S.firstPayment(p) + pkgDeposit(p)) * 100) / 100; }
  function pkgFirstInvoice(p) { var b = breakdownOf(p); return b ? b.first_invoice : S.firstPayment(p); }
  /* WE Gold tier 300 has no staff price (the 50% staff discount starts at
     tier 600) — every Gold 300 surface states that plainly next to its
     single price so the both-prices presentation stays complete */
  function goldNoStaff(p, e) {
    var s = S.systemOfPackage(p.id);
    return !!(s && s.id === 'we-gold' && !(e || S.effectivePackage(p)).staff50_price_incl);
  }
  /* secondary price facts under the main priceBlock: first payment, staff price, monthly equivalent, official fallback */
  function priceStrip(p) {
    var e = S.effectivePackage(p), price = S.priceOf(p), boxes = [];
    var isDevice = e.category === 'device' || e.period === 'once';
    if (price == null) {
      if (p.official) boxes.push({ label: 'te.eg للمراجعة (أساسي ×1.14)', value: S.fmtMoney(p.official.incl) + ' ج', sub: 'سعرنا الشامل غير مسجل' });
    } else if (price > 0) {
      /* F11 (phase 4): the annual monthly-equivalent is stated ONCE, in
         priceBlock — the strip no longer repeats it as a second box */
      var dep = pkgDeposit(p), setup = S.setupOf(p);
      boxes.push({ label: 'أول فاتورة', value: S.fmtMoney(pkgFirstInvoice(p)) + ' ج', nkey: priceNKey(p), derived: 'price', subHtml: [setup ? 'اشتراك + تعاقد ' + nspan('pkg:' + p.id + ':setup_incl', S.fmtMoney(setup)) : 'اشتراك شامل', e.staff50_price_incl ? 'على السعر قبل الخصم' : ''].filter(Boolean).join(' — '), cls: 'first' });
      if (setup || dep || (breakdownOf(p) && breakdownOf(p).line_price != null)) boxes.push({ label: 'المستحق عند التعاقد', value: S.fmtMoney(pkgFirstDue(p)) + ' ج', nkey: priceNKey(p), derived: 'price', subHtml: [breakdownOf(p) && breakdownOf(p).line_price != null ? 'سعر خط ' + nspan('pkg:' + p.id + ':line_price_incl', S.fmtMoney(breakdownOf(p).line_price)) : '', setup ? 'تعاقد ' + nspan('pkg:' + p.id + ':setup_incl', S.fmtMoney(setup)) : '', dep ? 'تأمين ' + nspan('pkg:' + p.id + ':deposit', S.fmtMoney(dep)) + ' (ليس اشتراكًا شهريًا)' : ''].filter(Boolean).join(' + '), cls: 'first' });
      if (e.staff50_price_incl) boxes.push({ label: 'بعد خصم الموظفين 50%', value: S.fmtMoney(e.staff50_price_incl) + ' ج', nkey: 'pkg:' + p.id + ':staff50_price_incl', subHtml: 'المستحق بعد الخصم: ' + nspan('pkg:' + p.id + ':staff50_price_incl', S.fmtMoney(breakdownOf(p) && breakdownOf(p).staff_due_at_contracting != null ? breakdownOf(p).staff_due_at_contracting : Math.round((e.staff50_price_incl + (S.setupOf(p) || 0) + pkgDeposit(p)) * 100) / 100), 'staff') + ' ج', cls: 'staff' });
      else if (goldNoStaff(p, e)) boxes.push({ label: 'خصم الموظفين 50%', value: 'يبدأ من باقة 600', cls: 'staff' });
    }
    if (!boxes.length) return '';
    return '<div class="v8-strip">' + boxes.map(function (b) {
      return '<div class="v8-box ' + esc(b.cls || '') + '"><span class="v8-box-l">' + esc(b.label) + '</span><span class="v8-box-v"' + (b.nkey ? ' data-nkey="' + esc(b.nkey) + '"' + (b.derived ? ' data-nderived="' + esc(b.derived) + '"' : '') : '') + '>' + esc(b.value) + '</span>' + (b.subHtml ? '<span class="v8-box-s">' + b.subHtml + '</span>' : (b.sub ? '<span class="v8-box-s">' + esc(b.sub) + '</span>' : '')) + '</div>';
    }).join('') + '</div>';
  }

  var DETAIL_SECTIONS = [
    ['📊 السعة والسرعة', /^(quota_|mobile_internet|home_internet|adsl_|speed|upload|technology|night_|streaming_rg|we_air_quota)/],
    ['📞 الدقائق والوحدات', /^(minutes_|local_minutes|units|quota_sms|base_minutes|group_|company_minutes|international|intl_|price_per_sms|price_per_minute|favourite)/],
    ['✨ المزايا والإضافات', /^(iptv|voucher|annual_purchase|entertainment|we_flight|we_bonus|roaming_|shared_|total_lines|landline|we_ardy|stb_|home_visit|we_air_alternative|double_apps|phone_installment|net_rollover|content)/],
    ['📜 الرسوم والشروط', /^(setup|deposit|line_price|price_excl|price_printed|validity|billing|period|variant|voice_|credit_|installment|consumption|out_|after_units|audience|bss_name|ardy_name)/]
  ];
  var DETAIL_SKIP = { price_incl: 1, price_egp: 1, staff50_price_incl: 1, conflict_note: 1, official: 1, official_note: 1, price_confirmed: 1, code: 1, cancel_code: 1, availability: 1, availability_note: 1, successor: 1 };
  /* label is escaped here; valueHtml is HTML by contract — callers must pass esc()'d text or numeric-formatter output only */
  function dottedLine(label, valueHtml) {
    return '<div class="v8-line"><span class="v8-dot"></span><div class="v8-line-t">' + (label ? '<span class="v8-lbl">' + esc(label) + ':</span> ' : '') + '<b>' + valueHtml + '</b></div></div>';
  }
  function dottedLineH(labelHtml, valueHtml) {
    return '<div class="v8-line"><span class="v8-dot"></span><div class="v8-line-t">' + (labelHtml ? '<span class="v8-lbl">' + labelHtml + ':</span> ' : '') + '<b>' + valueHtml + '</b></div></div>';
  }
  function detailSections(p, sys, compact) {
    var e = S.effectivePackage(p), price = S.priceOf(p);
    var rows = S.specRows(p).filter(function (r) { return !DETAIL_SKIP[r.key]; });
    var secs = DETAIL_SECTIONS.map(function (s) { return { title: s[0], re: s[1], lines: [] }; });
    var other = { title: '📌 تفاصيل إضافية', lines: [] };
    var q = S.quotaGB(p);
    rows.forEach(function (r) {
      if ((r.key === 'quota_gb' || r.key === 'quota_mb' || r.key === 'quota_total_gb') && q != null) return; /* replaced by quotaLabel line below */
      var sec = secs.find(function (s) { return s.re.test(r.key); }) || other;
      sec.lines.push(dottedLine(r.label, typeof r.raw === 'number' ? nspan('pkg:' + p.id + ':' + r.key, esc(r.value)) : dtk('pkg:' + p.id + ':spec:' + r.key, r.value)));
    });
    if (q != null) secs[0].lines.unshift(dottedLine('السعة', nspan(quotaNKey(p), esc(S.quotaLabel(p)))));
    var unit = S.unitPriceLabel(p, price);
    if (unit) secs[0].lines.push(dottedLine('سعر الوحدة', nspan(priceNKey(p), esc(unit), 'price')));
    if (price != null && e.period !== 'once') { secs[3].lines.push(dottedLine('تكلفة 12 شهر (اشتراك + تعاقد، بدون التأمين)', nspan(priceNKey(p), S.fmtMoney(S.twelveMonth(p)) + ' ج', 'price'))); var _b12 = breakdownOf(p); if (_b12 && _b12.deposit) secs[3].lines.push(dottedLine('12 شهر + التأمين عند التعاقد', nspan(priceNKey(p), S.fmtMoney(_b12.twelve_month_with_deposit) + ' ج', 'price'))); if (S.installmentPlans) S.installmentPlans(p).forEach(function (pl) { secs[3].lines.push(dottedLine('تقسيط ' + (pl.label || ''), esc('مقدم ' + S.fmtMoney(pl.down_incl) + ' ج + ' + pl.monthly_count + '×' + S.fmtMoney(pl.monthly_incl) + ' ج = إجمالي ' + S.fmtMoney(pl.total_incl) + ' ج'))); }); }
    /* WE Gold Home: per-tier Super matrix as card sub-sections (WE 2026 style) */
    var matrixHtml = '';
    if (sys && sys.id === 'we-gold' && e.variant === 'Home' && sys.matrices) {
      var tier = String(e.price_excl_nominal);
      function matrixLines(m, title, mName) {
        if (!m || !m.rows_super_gb) return '';
        var lines = Object.keys(m.rows_super_gb).sort(function (a, b) { return +a - +b; }).filter(function (gb) { return m.rows_super_gb[gb][tier] != null; })
          .map(function (gb) { return dottedLine('سوبر ' + gb + ' جيجا', nspan('matrix:' + sys.id + ':' + mName + ':' + gb + ':' + tier, S.fmtMoney(m.rows_super_gb[gb][tier]) + ' ج')); });
        return lines.length ? '<div class="v8-dsec"><div class="v8-dsec-t">' + esc(title) + '</div>' + lines.join('') + '</div>' : '';
      }
      matrixHtml = matrixLines(sys.matrices.gold_home_regular_price_incl, 'السعر قبل الخصم حسب سعة الإنترنت المنزلي', 'gold_home_regular_price_incl') + matrixLines(sys.matrices.gold_home_staff50_price_incl, 'السعر بعد خصم الموظفين 50% حسب سعة الإنترنت المنزلي', 'gold_home_staff50_price_incl');
    }
    var featHtml = '';
    if ((e.features || []).length) {
      featHtml = '<div class="v8-dsec"><div class="v8-dsec-t">✨ المزايا</div>' + e.features.map(function (f, fi) { return dottedLine('', dtk('pkg:' + p.id + ':feat:' + fi, f)); }).join('') + '</div>';
    }
    var all = secs.concat([other]).filter(function (s) { return s.lines.length; });
    if (compact) {
      var flat = [];
      all.forEach(function (s) { flat = flat.concat(s.lines); });
      return flat.slice(0, 4).join('');
    }
    return all.map(function (s) { return '<div class="v8-dsec"><div class="v8-dsec-t">' + esc(s.title) + '</div>' + s.lines.join('') + '</div>'; }).join('') + matrixHtml + featHtml;
  }
  function codesTable(codes, keyPrefix) {
    if (!codes || !codes.length) return '';
    return '<div class="v8-codes"><table><tbody>' + codes.map(function (c, ci) {
      return '<tr><td class="v8-code-desc">' + (c.serviceHtml ? c.serviceHtml : (keyPrefix ? dtk(keyPrefix + ':' + ci + ':service', c.service || c.desc || '') : esc(c.service || c.desc || ''))) + '</td><td class="v8-code-cell">' + ussdCopy(c.code, c.nkey || (keyPrefix ? keyPrefix + ':' + ci + ':value' : null)) + '</td></tr>';
    }).join('') + '</tbody></table></div>';
  }
  function pkgCodes(p) {
    var e = S.effectivePackage(p), out = [];
    if (e.code) out.push({ service: 'كود الاشتراك', code: e.code, nkey: 'pkg:' + p.id + ':code' });
    if (e.cancel_code) out.push({ service: 'كود الإلغاء', code: e.cancel_code, nkey: 'pkg:' + p.id + ':cancel_code' });
    return out;
  }
  /* ONE te.eg statement per package (Amr 2026-12-07): the excl-VAT price, the
     ×1.14 computation and the match/diff status in a single consistent line —
     never two te.eg lines saying similar things differently. Wording only;
     no price value changes. */
  function officialLine(p) {
    var price = S.priceOf(p), off = p.official;
    var comp = off.excl != null
      ? S.fmtMoney(off.excl) + ' ج بدون ضريبة × 1.14 ≈ ' + S.fmtMoney(off.incl) + ' ج شامل الضريبة'
      : S.fmtMoney(off.incl) + ' ج شامل الضريبة';
    var chk = off.checked ? ' (فحص ' + esc(off.checked) + ')' : '';
    if (price == null) return '<div class="v8-note warn">⚠️ سعرنا غير مسجل في البيانات — سعر te.eg الرسمي: ' + comp + chk + '، أكّد من السيستم الحي قبل البيع.</div>';
    if (p.price_confirmed) return '<div class="v8-note ok">🌐 سعر te.eg الأساسي: ' + comp + ' — للمراجعة فقط ومش سعر البيع؛ سعر البيع الشامل المؤكد هو المعروض عندنا (' + S.fmtMoney(price) + ' ج).</div>';
    if (officialIsReferenceOnly(off)) return '<div class="v8-note ok">🌐 سعر te.eg الأساسي: ' + comp + ' — للمراجعة فقط ولا يُقارن مباشرة بسعرنا الشامل المعروض' + chk + '.</div>';
    if (Math.abs(price - off.incl) > 1) return '<div class="v8-note warn">⚠️ فرق عن te.eg: السعر الرسمي ' + comp + chk + ' — أكّد من السيستم الحي قبل البيع.</div>';
    return '<div class="v8-note ok">✅ مطابق لـ te.eg: السعر الرسمي ' + comp + chk + '.</div>';
  }
  function noteBoxes(p, sys) {
    var e = S.effectivePackage(p), price = S.priceOf(p), html = '';
    if (S.isGrandfather(p)) {
      var succ = S.successorOf(p);
      html += '<div class="v8-note warn">🕰️ <b>باقة Grandfather موقوفة</b> — غير متاحة للبيع أو التحويل إليها؛ للعملاء الحاليين فقط كمرجع.' +
        (succ ? '<br>البديل الحالي: <button class="btn sm" data-sys="' + esc(succ.id) + '">' + dtk('sys:' + succ.id + ':name_ar', succ.name_ar) + '</button>' : '') + '</div>';
    }
    /* Phase 4: validity disclosure — expired/future/withdrawn */
    var _vstate = S.validityState ? S.validityState(p) : 'current';
    if (_vstate !== 'current') {
      var _vv = S.validityOf ? S.validityOf(p) : null;
      if (_vstate === 'expired') html += '<div class="v8-note warn">⌛ <b>عرض منتهي الصلاحية' + (_vv && _vv.valid_to ? ' بتاريخ ' + esc(_vv.valid_to) : '') + '</b> — غير متاح للبيع حاليًا؛ السعر المعروض آخر سعر معروف للمرجع فقط.</div>';
      else if (_vstate === 'future') html += '<div class="v8-note warn">🗓️ <b>عرض مستقبلي' + (_vv && _vv.valid_from ? ' يبدأ بتاريخ ' + esc(_vv.valid_from) : '') + '</b> — غير متاح للبيع قبل تاريخ البدء.</div>';
      else html += '<div class="v8-note warn">⏸️ <b>غير منشور حاليًا (قيد المراجعة)</b> — لا تعرض السعر كسعر حالي قبل التأكد من السيستم الحي.</div>';
    }
    if (e.conflict_note) {
      var resolved = /^✅/.test(e.conflict_note);
      html += '<div class="v8-note ' + (resolved ? 'ok' : 'warn') + '">' + (resolved ? '' : '⚠️ ') + esc(e.conflict_note) + '</div>';
    }
    var _discN = S.disclosureFor ? S.disclosureFor(p, sys) : null;
    if (_discN) html += '<div class="v8-note warn">⚠️ ' + esc(_discN) + '</div>';
    if (p.official) html += officialLine(p);
    if (p.official_note) html += '<div class="v8-note ok">📌 ' + esc(p.official_note) + '</div>';
    if (e.throttling_note) html += '<div class="v8-note warn">📌 ' + esc(e.throttling_note) + '</div>';
    if (e.notes) html += '<p class="v8-notes">' + dtk('pkg:' + p.id + ':notes', e.notes) + '</p>';
    return html;
  }
  function sourceLine(p, sys) {
    var e = S.effectivePackage(p), parts = [];
    if (e.price_confirmed) parts.push('السعر مؤكد: ' + esc(e.price_confirmed));
    /* phase 4: last recorded check/confirmation date when the data has one */
    var _st = trustState(p);
    if (_st.date) parts.push('آخر تحديث: ' + esc(S.fmtDate(_st.date)));
    if (sys && sys.official_url) parts.push('<a class="we-touch-link" href="' + safeUrl(sys.official_url) + '" target="_blank" rel="noopener">المصدر الرسمي te.eg</a>');
    return parts.length ? '<div class="v8-src">📚 ' + parts.join(' · ') + '</div>' : '';
  }
  function cardBadges(p, sys, bestEg) {
    var e = S.effectivePackage(p), out = '';
    if (e.family) out += '<span class="v8-badge">' + esc(e.family) + '</span>';
    else if (e.variant) out += '<span class="v8-badge">' + esc(e.variant) + '</span>';
    if (S.billingLabel(e)) out += '<span class="v8-badge soft">' + esc(S.billingLabel(e)) + '</span>';
    var eg = S.egpPerGB(p, S.priceOf(p));
    if (bestEg != null && eg != null && eg === bestEg) out += '<span class="v8-badge best">🏆 الأفضل سعر وحدة</span>';
    var _cvs = S.validityState ? S.validityState(p) : 'current';
    if (_cvs === 'expired') out += '<span class="badge red">منتهية</span>';
    else if (_cvs === 'future') out += '<span class="badge amber">مستقبلية</span>';
    else if (_cvs === 'withdrawn') out += '<span class="badge amber">قيد المراجعة</span>';
    if (e._edited) out += '<span class="badge amber">معدّل</span>';
    if (p._adminAdded) out += '<span class="badge green">مضافة</span>';
    if (state.admin.hiddenPackages[p.id]) out += '<span class="badge red">مخفية</span>';
    return out;
  }
  function minutesText(p) {
    var e = S.effectivePackage(p);
    if (e.minutes_local_gov) return esc(e.minutes_local_gov) + ' دقيقة' + (e.minutes_other_mobile ? ' + ' + esc(e.minutes_other_mobile) + ' لشبكات أخرى' : '');
    if (e.voice_minutes) return esc(e.voice_minutes) + ' دقيقة';
    if (e.local_minutes_and_sms) return esc(e.local_minutes_and_sms) + ' دقيقة/رسالة';
    if (e.units) return esc(e.units) + ' وحدة';
    return '';
  }
  function pkgSpecsLine(p) {
    var e = S.effectivePackage(p), items = [];
    if (S.quotaGB(p) != null) items.push('<span class="we-spec">' + weIcon('layers') + nspan(quotaNKey(p), esc(S.quotaLabel(p))) + '</span>');
    if (e.speed_mbps) items.push('<span class="we-spec">' + weIcon('gauge') + nspan('pkg:' + p.id + ':speed_mbps', esc(e.speed_mbps) + ' ميجا') + '</span>');
    var mt = minutesText(p);
    if (mt) items.push('<span class="we-spec">' + weIcon('phone') + nspan(minutesNKey(p), mt) + '</span>');
    /* phase 4: validity is key info — visible without opening details */
    if (e.validity) items.push('<span class="we-spec">' + weIcon('clock') + 'صلاحية ' + esc(e.validity) + '</span>');
    else if (e.validity_days != null) items.push('<span class="we-spec">' + weIcon('clock') + 'صلاحية ' + esc(e.validity_days) + ' يوم</span>');
    var unit = S.unitPriceLabel(p, S.priceOf(p));
    if (unit) items.push('<span class="we-spec">' + weIcon('calc') + esc(unit) + '</span>');
    return items.length ? '<div class="we-specs">' + items.join('') + '</div>' : '';
  }
  function emptyState(msg, extraHtml) {
    return '<div class="we-empty"><p>' + esc(msg) + '</p>' + (extraHtml || '') + '</div>';
  }
  /* unified package card: name -> price (with trust dot) -> specs -> actions.
     opts.full shows the complete detail sections (system page); compact is the
     search/dashboard/compare-suggestion form. Same DOM order in both.
     A numeric third argument is the legacy bestEg call from pkgCardsGrid. */
  function fullPkgCard(p, sys, opts) {
    if (typeof opts === 'number') opts = { full: true, bestEg: opts };
    opts = opts || {};
    sys = sys || S.systemOfPackage(p.id);
    var e = S.effectivePackage(p);
    var fav = state.favorites.indexOf(p.id) !== -1;
    var inCompare = compareSet.indexOf(p.id) !== -1;
    var hidden = !!state.admin.hiddenPackages[p.id];
    var full = !!opts.full;
    var price = S.priceOf(p);
    var gfNote = '';
    if (!full && S.isGrandfather(p)) {
      var succ = S.successorOf(p);
      gfNote = '<div class="v8-note warn">🕰️ باقة موقوفة — للعملاء الحاليين فقط.' + (succ ? ' البديل الحالي: <button class="btn sm" data-sys="' + esc(succ.id) + '">' + dtk('sys:' + succ.id + ':name_ar', succ.name_ar) + '</button>' : '') + '</div>';
    }
    var firstLine = '';
    if (!full && price != null && price > 0 && e.period !== 'once') {
      firstLine = '<div class="we-pkg-first">أول دفعة' + (e.staff50_price_incl ? ' (قبل الخصم)' : '') + ': <b>' + nspan(priceNKey(p), S.fmtMoney(pkgFirstDue(p)) + ' ج', 'price') + '</b>' + (e.staff50_price_incl ? ' · بعد خصم الموظفين 50%: <b>' + nspan('pkg:' + p.id + ':staff50_price_incl', S.fmtMoney(e.staff50_price_incl) + ' ج') + '</b>' : (goldNoStaff(p, e) ? ' · خصم الموظفين 50% يبدأ من باقة 600' : '')) + '</div>';
    }
    return '<article class="we-pkg v8-card' + (full ? '' : ' compact') + (hidden ? ' dimmed' : '') + '" id="' + (opts.cardId || 'pkgcard-' + esc(p.id)) + '" data-pkgcard="' + esc(p.id) + '">' +
      '<div class="we-pkg-head"><div class="we-pkg-head-main"><h3 class="we-pkg-name">' + dtk('pkg:' + p.id + ':name', e.name) + '</h3>' +
      '<div class="we-pkg-badges">' + (opts.showSys && sys ? '<span class="v8-badge sys">' + dtk('sys:' + sys.id + ':name_ar', sys.name_ar) + '</span>' : '') + cardBadges(p, sys, opts.bestEg != null ? opts.bestEg : null) + '</div></div>' +
      '<div class="we-pkg-tools">' +
      '<button class="we-iconbtn' + (fav ? ' fav' : '') + '" data-fav="' + esc(p.id) + '" title="مفضلة" aria-label="مفضلة" aria-pressed="' + (fav ? 'true' : 'false') + '">' + weIcon('star') + '</button>' +
      '<button class="we-iconbtn" data-sharepkg="' + esc(p.id) + '" title="نسخ رابط الباقة" aria-label="نسخ رابط الباقة">' + weIcon('share') + '</button>' +
      (isAdmin() ? '<button class="we-iconbtn" data-pkgedit="' + esc(p.id) + '" title="تعديل الباقة" aria-label="تعديل الباقة">' + weIcon('edit') + '</button>' : '') +
      '</div></div>' +
      '<div class="we-pkg-body">' + priceBlock(p) +
      (full
        /* phase 4: key info (price strip, specs, codes, warnings, source) is
           visible immediately; the long grouped v8 details fold into an
           expandable block so cards stay compact without losing any detail */
        ? priceStrip(p) + pkgSpecsLine(p) +
          (pkgCodes(p).length ? '<div class="v8-dsec"><div class="v8-dsec-t">📟 الأكواد</div>' + codesTable(pkgCodes(p)) + '</div>' : '') +
          noteBoxes(p, sys) +
          '<details class="we-pkg-more"><summary>كل تفاصيل الباقة</summary><div class="we-pkg-more-body">' + detailSections(p, sys, false) + '</div></details>' +
          sourceLine(p, sys)
        : pkgSpecsLine(p) + firstLine + gfNote +
          (pkgCodes(p).length ? '<div class="v8-dsec"><div class="v8-dsec-t">📟 الأكواد</div>' + codesTable(pkgCodes(p)) + '</div>' : '')) +
      '<div class="we-actions"><button class="btn we-primary" data-detail="' + esc(p.id) + '">تفاصيل الباقة</button>' +
      '<button class="btn secondary" data-compare="' + esc(p.id) + '">' + (inCompare ? '✓ في المقارنة' : 'قارن') + '</button>' +
      '<button class="btn ghost" data-wacopy="' + esc(p.id) + '">نسخ تفاصيل الباقة</button>' +
      (opts.showSys && sys ? '<button class="btn ghost" data-gocard="' + esc(p.id) + '">صفحة النظام</button>' : '') +
      '</div></div></article>';
  }
  /* compact entry point (search, dashboard, compare suggestions): same card, system link shown */
  function pkgCard(p, sys, opts) {
    opts = opts || {};
    if (!sys) sys = S.systemOfPackage(p.id);
    opts.cardId = 'pkgcard-' + esc(p.id);
    if (opts.showSys == null) opts.showSys = true;
    return fullPkgCard(p, sys, opts);
  }

  function sortPkgs(pkgs) {
    var sorts = {
      price: function (a, b) { return (S.priceOf(a) || 1e9) - (S.priceOf(b) || 1e9); },
      quota: function (a, b) { return (S.quotaGB(b) || 0) - (S.quotaGB(a) || 0); },
      speed: function (a, b) { return (b.speed_mbps || 0) - (a.speed_mbps || 0); },
      egpgb: function (a, b) { return (S.egpPerGB(a, S.priceOf(a)) || 1e9) - (S.egpPerGB(b, S.priceOf(b)) || 1e9); }
    };
    return pkgs.slice().sort(sorts[sysFilters.sort] || sorts.price);
  }
  function pkgCardsGrid(pkgs, sys) {
    var list = sortPkgs(pkgs);
    var bestEg = null;
    list.forEach(function (p) { var e = S.egpPerGB(p, S.priceOf(p)); if (e != null && (bestEg == null || e < bestEg)) bestEg = e; });
    /* phase 4: always the full card on system pages — passing bestEg as a bare
       number turned quota-less systems (bestEg=null) into compact cards */
    return '<div class="pkggrid">' + list.map(function (p) { return fullPkgCard(p, sys, { full: true, bestEg: bestEg }); }).join('') + '</div>';
  }

  function matrixTable(m, title, sysId, mName) {
    if (!m || !m.rows_super_gb) return '';
    var tiers = {};
    Object.keys(m.rows_super_gb).forEach(function (gb) { Object.keys(m.rows_super_gb[gb]).forEach(function (t) { tiers[t] = true; }); });
    var tierList = Object.keys(tiers).sort(function (a, b) { return +a - +b; });
    var gbList = Object.keys(m.rows_super_gb).sort(function (a, b) { return +a - +b; });
    return '<h3>' + esc(title) + '</h3>' + (m.note ? '<p class="muted small">' + esc(m.note) + '</p>' : '') +
      '<div class="tblwrap"><table class="tbl matrix-tbl"><tr><th>Super (جيجا)</th>' + tierList.map(function (t) { return '<th>Gold ' + esc(t) + '</th>'; }).join('') + '</tr>' +
      gbList.map(function (gb) {
        return '<tr><td><b>' + esc(gb) + '</b></td>' + tierList.map(function (t) { var v = m.rows_super_gb[gb][t]; return '<td>' + (v != null ? nspan('matrix:' + sysId + ':' + mName + ':' + gb + ':' + t, S.fmtMoney(v) + ' ج') : '—') + '</td>'; }).join('') + '</tr>';
      }).join('') + '</table></div>' +
      /* round-4: stacked mobile form — a 7-column matrix cannot fit the gutter width, and a
         horizontally scrolled table's rects would escape into the FAB gutter */
      '<div class="matrix-cards">' + gbList.map(function (gb) {
        return '<div class="inst-card"><b>Super ' + esc(gb) + ' جيجا</b>' + tierList.map(function (t) { var v = m.rows_super_gb[gb][t]; return '<div class="kv"><span>Gold ' + esc(t) + '</span><b class="we-price-cell">' + (v != null ? nspan('matrix:' + sysId + ':' + mName + ':' + gb + ':' + t, money(v) + ' ج') : '—') + '</b></div>'; }).join('') + '</div>';
      }).join('') + '</div>';
  }

  function officialLink(sys) {
    if (!sys || !sys.official_url) return '';
    var lbl = sys.official_url_type === 'direct' ? '🔗 المصدر الرسمي على te.eg' : '🔗 ابحث عنه على te.eg';
    return '<p><a class="btn ghost sm" href="' + safeUrl(sys.official_url) + '" target="_blank" rel="noopener">' + esc(lbl) + '</a></p>';
  }
  /* System-level trust summary shown ONCE at the top of the system screen (section 12.4):
     headline = worst trust state among current (non-grandfather) packages, always shipped
     with per-state counts so one weak package never silently taints the system; grandfather
     packages are counted separately. Dates come from official.checked, else the confirmation
     date inside price_confirmed. "أسعار مؤكدة" is claimed only when every priced current
     package is confirmed/matched/resolved. */
  var TRUST_RANK = { conflict_open: 1, price_unrecorded: 2, official_diff: 3, derived: 4, default: 5, official_reference: 6, official_match: 7, price_confirmed: 8, conflict_resolved: 9 };
  var TRUST_SHORT = { conflict_open: 'يوجد تعارض يحتاج تأكيد', price_unrecorded: 'بعض الأسعار غير مسجلة', official_diff: 'يوجد فرق عن te.eg', derived: 'بعض الأسعار محسوبة من قبل الضريبة', default: 'بيانات الشركة الرسمية', official_reference: 'سعر te.eg للمراجعة فقط', official_match: 'مطابقة لأسعار te.eg', price_confirmed: 'أسعار مؤكدة', conflict_resolved: 'تعارضات محسومة' };
  function systemTrust(sys) {
    var pkgs = S.visiblePackages(sys);
    var counts = {}, worst = null, pricedCur = 0, confirmed = 0, latestOfficial = '', latestAny = '';
    var srcCount = {}, srcTotal = 0;
    pkgs.forEach(function (p) {
      var st = trustState(p);
      counts[st.state] = (counts[st.state] || 0) + 1;
      if (p.official && p.official.checked && p.official.checked > latestOfficial) latestOfficial = p.official.checked;
      if (st.date && st.date > latestAny) latestAny = st.date;
      if (st.state === 'gf') return;
      if (!worst || (TRUST_RANK[st.state] || 5) < (TRUST_RANK[worst.state] || 5)) worst = st;
      if (S.priceOf(p) != null) {
        pricedCur++;
        if (['price_confirmed', 'conflict_resolved', 'official_match'].indexOf(st.state) !== -1) confirmed++;
        var pc = S.effectivePackage(p).price_confirmed;
        if (pc) { srcCount[pc] = (srcCount[pc] || 0) + 1; srcTotal++; }
      }
    });
    var srcMode = '', srcModeN = 0;
    Object.keys(srcCount).forEach(function (k) { if (srcCount[k] > srcModeN) { srcMode = k; srcModeN = srcCount[k]; } });
    var source = (srcMode && pricedCur && srcModeN / pricedCur >= 0.5) ? srcMode + ' (' + srcModeN + '/' + pricedCur + ')' : 'مصادر متعددة — التفاصيل على كل باقة';
    return {
      total: pkgs.length, gf: counts.gf || 0, counts: counts, worst: worst,
      pricedCur: pricedCur, confirmed: confirmed,
      fullyConfirmed: pricedCur > 0 && confirmed === pricedCur,
      date: latestOfficial || latestAny, dateIsOfficial: !!latestOfficial, source: source
    };
  }
  function trustSummaryHtml(sys) {
    var t = systemTrust(sys);
    var isGfSys = sys.availability === 'grandfather' || (t.total > 0 && t.gf === t.total);
    var cls, label;
    if (isGfSys) { cls = 'soft'; label = 'نظام موقوف — الأسعار مرجعية للعملاء الحاليين فقط'; }
    else if (t.fullyConfirmed) { cls = 'ok'; label = 'أسعار مؤكدة (' + t.confirmed + '/' + t.pricedCur + ')'; }
    else if (t.worst) { cls = t.worst.cls; label = (TRUST_SHORT[t.worst.state] || t.worst.label) + (t.pricedCur ? ' — مؤكدة جزئيًا (' + t.confirmed + ' من ' + t.pricedCur + ' باقة مسعّرة)' : ''); }
    else { cls = 'soft'; label = 'بيانات الشركة الرسمية'; }
    var parts = [];
    if (t.counts.price_confirmed) parts.push('مؤكدة ' + t.counts.price_confirmed);
    if (t.counts.conflict_resolved) parts.push('تعارض محسوم ' + t.counts.conflict_resolved);
    if (t.counts.official_match) parts.push('مطابقة te.eg ' + t.counts.official_match);
    if (t.counts.official_reference) parts.push('te.eg للمراجعة ' + t.counts.official_reference);
    if (t.counts.official_diff) parts.push('فرق عن te.eg ' + t.counts.official_diff);
    if (t.counts.conflict_open) parts.push('تعارض مفتوح ' + t.counts.conflict_open);
    if (t.counts.derived) parts.push('محسوبة ' + t.counts.derived);
    if (t.counts.price_unrecorded) parts.push('بدون سعر مسجل ' + t.counts.price_unrecorded);
    if (t.counts.default) parts.push('بيانات الشركة ' + t.counts.default);
    if (t.gf) parts.push('موقوفة ' + t.gf);
    var cheap = systemCheapest(sys);
    return '<div class="we-status"><span class="we-trust ' + esc(cls) + '"><span class="we-trust-dot ' + esc(cls === 'ok' ? 'ok' : cls === 'warn' ? 'warn' : 'soft') + '" aria-hidden="true"></span><span>' + esc(label) + '</span></span>' +
      (parts.length ? '<div class="we-status-counts">' + esc(parts.join(' · ')) + '</div>' : '') +
      '<div class="we-status-meta">' + (sys.division !== 'GF' ? groupBadgeHtml(sys) + ' · ' : '') + esc(t.total) + ' باقة' +
      (t.date ? ' · ' + (t.dateIsOfficial ? 'آخر فحص رسمي: ' : 'آخر تأكيد مسجل: ') + esc(S.fmtDate(t.date)) : ' · بدون فحص te.eg مسجل') +
      ' · المصدر: ' + esc(t.source) +
      (cheap ? ' · أرخص باقة: ' + esc(cheapestLine(cheap)) : '') + '</div></div>';
  }
  /* ===== phase 4: one consistent system-page skeleton for all 63 systems =====
     breadcrumbs -> title -> short description -> key info strip (division,
     billing group, package count, trust/source once) -> source links ->
     in-page index (when the page is large) -> filters + in-page search ->
     organized sections (only where data exists) -> related info.
     Presentation only: every string below renders existing data fields. */
  function sysSection(id, title, count, inner) {
    return '<section class="we-sys-sec" id="sys-sec-' + esc(id) + '" data-sys-sec="' + esc(id) + '" aria-labelledby="sys-sec-' + esc(id) + '-t">' +
      '<div class="we-sys-sec-head"><h2 class="we-sys-sec-title" id="sys-sec-' + esc(id) + '-t">' + esc(title) + '</h2>' +
      (count != null ? '<span class="we-countpill">' + esc(count) + '</span>' : '') + '</div>' + inner + '</section>';
  }
  function sysKeyStrip(sys, filteredCount, totalCount) {
    var d = S.divisionOf(sys);
    return '<div class="we-keystrip"><div class="we-keystrip-row">' +
      '<span class="we-keystrip-div">' + weIcon(divisionIcon(d.id)) + dtk('div:' + d.id + ':name_ar', d.name_ar) + '</span>' +
      '<span class="we-keystrip-count">' + esc(filteredCount) + ' باقة' + (filteredCount !== totalCount ? ' من ' + esc(totalCount) : '') + '</span></div>' +
      trustSummaryHtml(sys) + billingOutsideHtml(sys) + '</div>';
  }
  function sysSourceLinks(sys) {
    return '<div class="we-srclinks">' + officialLink(sys) +
      '<p><button class="btn ghost sm" id="shareSys">🔗 انسخ رابط النظام</button></p>' +
      '<p class="muted small we-srclinks-note">الأسعار والمعلومات للمراجعة على المواقع الرسمية للشركة مثل WE Wiki قبل التعاقد.</p></div>';
  }
  function sysPkgCodes(pkgs) {
    var out = [];
    (pkgs || []).forEach(function (p) {
      var e = S.effectivePackage(p);
      if (e.code) out.push({ service: 'اشتراك ' + e.name, serviceHtml: 'اشتراك ' + dtk('pkg:' + p.id + ':name', e.name), code: e.code, nkey: 'pkg:' + p.id + ':code' });
      if (e.cancel_code) out.push({ service: 'إلغاء ' + e.name, serviceHtml: 'إلغاء ' + dtk('pkg:' + p.id + ':name', e.name), code: e.cancel_code, nkey: 'pkg:' + p.id + ':cancel_code' });
    });
    return out;
  }
  function renderSystem(el) {
    var sys = S.getSystem(viewParam);
    if (!sys) { go('systems'); return; }
    var pkgs = isAdmin() ? (sys.packages || []) : S.visiblePackages(sys);
    var filtered = pkgs.filter(function (p) {
      var e = S.effectivePackage(p);
      if (sysFilters.period !== 'all' && e.period !== sysFilters.period) return false;
      if (sysFilters.billing !== 'all' && e.billing !== sysFilters.billing) return false;
      if (sysFilters.capacity && sysFilters.capacity !== 'all') {
        var qg = S.quotaGB(p);
        if (qg == null) return false;
        if (sysFilters.capacity === 'le200' && !(qg <= 200)) return false;
        if (sysFilters.capacity === '200-500' && !(qg > 200 && qg <= 500)) return false;
        if (sysFilters.capacity === 'gt500' && !(qg > 500)) return false;
      }
      if (sysFilters.q) {
        var hay = e.name + ' ' + (e.family || '') + ' ' + (e.features || []).join(' ') + ' ' + (e.code || '') + ' ' +
          S.specRows(p).map(function (r) { return r.label + ' ' + r.value; }).join(' ');
        if (window.WESearch.normalize(hay).indexOf(window.WESearch.normalize(sysFilters.q)) === -1) return false;
      }
      return true;
    });
    var groups = groupPackages(filtered);
    var customSys = state.admin.sysCustomFields[sys.id] || [];
    var related = (sys.cross_refs || []).map(function (r) {
      var id = (typeof r === 'string') ? r : (r && r.system);
      var s = id ? S.getSystem(id) : null;
      return s ? { sys: s, note: (typeof r === 'object' && r.note) || '' } : null;
    }).filter(Boolean);
    var succSys = (sys.successor && S.getSystem(sys.successor)) ? S.getSystem(sys.successor) : null;
    var sameDiv = S.getSystems(isAdmin()).filter(function (x) { return x.division === sys.division && x.id !== sys.id; }).slice(0, 6);
    var pkgCodesAll = sysPkgCodes(pkgs);
    var divForms = (state.K.general.forms || []).filter(function (f) { return f.division === sys.division; });
    var procDocs = [];
    (sys.procedures || []).forEach(function (p, pi) { (p.documents || []).forEach(function (d, di) { if (!procDocs.some(function (x) { return x.text === d; })) procDocs.push({ text: d, key: 'proc:' + sys.id + ':' + pi + ':doc:' + di }); }); });

    /* ---- organized sections: a group renders only when its data exists ---- */
    var secs = [];
    secs.push({ id: 'about', label: 'نبذة', html: sysSection('about', '📖 نبذة النظام', null,
      '<div class="card"><p>' + dtk('sys:' + sys.id + ':description', sys.description || '') + '</p>' +
      (sys.source_notes || []).map(function (n, ni) { return '<div class="alert ' + (/^✅/.test(String(n).trim()) ? 'ok' : 'warn') + '">📌 ' + dtk('sys:' + sys.id + ':snote:' + ni, n) + '</div>'; }).join('') +
      ((sys.system_features || []).length ? '<h3>✨ مزايا النظام</h3>' + sys.system_features.map(function (f, fi) { return dottedLine('', dtk('sys:' + sys.id + ':feat:' + fi, f)); }).join('') : '') +
      (customSys.length ? '<h3>بيانات إضافية</h3>' + customSys.map(function (f, ci) { return '<div class="kv"><span>' + dtk('cust:sys:' + sys.id + ':' + ci + ':label', f.label) + '</span><b>' + dtk('cust:sys:' + sys.id + ':' + ci + ':value', f.value) + '</b></div>'; }).join('') : '') + '</div>') });

    var devicesHtml = (sys.devices && sys.devices.length)
      ? '<h2 class="grouphead">🖥️ الأجهزة</h2><div class="pkggrid">' + sys.devices.map(function (p) { return fullPkgCard(p, sys, { full: true }); }).join('') + '</div>' : '';
    secs.push({ id: 'packages', label: 'الباقات', html: sysSection('packages', '📦 الباقات', filtered.length,
      '<div class="card v8-filters">' +
      /* D4+D8: toggle chips expose aria-pressed and each row is a
         labelled group, mirroring the Phase 6 search chips */
      '<div class="chips we-cap-row" role="group" aria-labelledby="sysLblCapacity"><span class="we-filter-lbl" id="sysLblCapacity">السعة:</span>' + [['all', 'الكل'], ['le200', 'حتى 200'], ['200-500', '200–500'], ['gt500', 'أكثر من 500']].map(function (x) { var on = sysFilters.capacity === x[0]; return '<button class="chip' + (on ? ' active' : '') + '" data-fcapacity="' + esc(x[0]) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(x[1]) + '</button>'; }).join('') + '</div>' +
      '<div class="chips" role="group" aria-labelledby="sysLblPeriod"><span class="we-filter-lbl" id="sysLblPeriod">الفترة:</span>' + [['all', 'كل الفترات'], ['monthly', 'شهري'], ['quarterly', 'ربع سنوي'], ['annual', 'سنوي'], ['once', 'مرة واحدة']].map(function (x) { var on = sysFilters.period === x[0]; return '<button class="chip' + (on ? ' active' : '') + '" data-fperiod="' + esc(x[0]) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(x[1]) + '</button>'; }).join('') + '</div>' +
      '<div class="chips" role="group" aria-labelledby="sysLblBilling"><span class="we-filter-lbl" id="sysLblBilling">الفوترة:</span>' + [['all', 'كارت وفاتورة'], ['prepaid', 'كارت'], ['postpaid', 'فاتورة']].map(function (x) { var on = sysFilters.billing === x[0]; return '<button class="chip' + (on ? ' active' : '') + '" data-fbilling="' + esc(x[0]) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(x[1]) + '</button>'; }).join('') + '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><span class="we-clearwrap" style="flex:2;min-width:150px"><input id="sysQ" placeholder="ابحث داخل النظام… (اسم، سعة، كود، ميزة)" value="' + esc(sysFilters.q) + '">' +
      '<button type="button" class="we-clear" id="sysQClear" aria-label="مسح البحث" style="display:' + (sysFilters.q ? '' : 'none') + '">×</button></span>' +
      '<select id="sysSort" style="flex:1;min-width:140px"><option value="price">الأرخص</option><option value="egpgb">الأفضل قيمة</option><option value="quota">السعة الأكبر</option><option value="speed">الأسرع</option></select>' +
      '<button class="btn secondary sm" id="sysCompareGo">⚖️ المقارنة (' + compareSet.length + ')</button></div></div>' +
      (groups.length ? groups.map(function (g) { return (g.label ? '<h2 class="grouphead">' + esc(g.label) + '</h2>' : '') + pkgCardsGrid(g.items, sys); }).join('') : (pkgs.length ? emptyState('لا توجد باقات مطابقة للفلاتر.', '<div class="actions" style="justify-content:center"><button class="btn secondary sm" data-freset="1">إعادة تعيين الفلاتر</button></div>') : emptyState('النظام ده مفيهوش باقات مسعّرة في البيانات الحالية — شوف الأكواد والإجراءات تحت.'))) +
      devicesHtml) });

    var pricesInner = '';
    if (sys.matrices) pricesInner += '<div class="card">' + matrixTable(sys.matrices.gold_home_regular_price_incl, '💰 أسعار WE Gold Home قبل الخصم حسب سعة Super', sys.id, 'gold_home_regular_price_incl') + matrixTable(sys.matrices.gold_home_staff50_price_incl, '🎓 أسعار WE Gold Home بعد خصم الموظفين 50% حسب سعة Super', sys.id, 'gold_home_staff50_price_incl') + '</div>';
    if (sys.installments && sys.installments.length) pricesInner += '<div class="card"><h3>💳 التقسيط (12 شهر)</h3><div class="tblwrap"><table class="tbl inst-tbl"><tr><th>الجهاز</th><th>كاش</th><th>مقدم 20%</th><th>قسط شهري</th><th>مقدم 50%</th><th>قسط شهري</th></tr>' +
      sys.installments.map(function (x, xi) { return '<tr><td>' + dtk('inst:' + sys.id + ':' + xi + ':device', x.device) + '</td><td>' + nspan('inst:' + sys.id + ':' + xi + ':cash_incl', S.fmtMoney(x.cash_incl)) + '</td><td>' + nspan('inst:' + sys.id + ':' + xi + ':down20', S.fmtMoney(x.down20)) + '</td><td>' + nspan('inst:' + sys.id + ':' + xi + ':monthly12_down20', S.fmtMoney(x.monthly12_down20)) + '</td><td>' + nspan('inst:' + sys.id + ':' + xi + ':down50', S.fmtMoney(x.down50)) + '</td><td>' + nspan('inst:' + sys.id + ':' + xi + ':monthly12_down50', S.fmtMoney(x.monthly12_down50)) + (x.note ? '<br><span class="muted small">' + dtk('inst:' + sys.id + ':' + xi + ':note', x.note) + '</span>' : '') + '</td></tr>'; }).join('') + '</table></div>' +
      '<div class="inst-cards">' + sys.installments.map(function (x, xi) {
        return '<div class="inst-card"><b>' + dtk('inst:' + sys.id + ':' + xi + ':device', x.device) + '</b>' +
          '<div class="kv"><span>كاش</span><b class="we-price-cell">' + nspan('inst:' + sys.id + ':' + xi + ':cash_incl', money(x.cash_incl) + ' ج') + '</b></div>' +
          '<div class="kv"><span>مقدم 20%</span><b class="we-price-cell">' + nspan('inst:' + sys.id + ':' + xi + ':down20', money(x.down20) + ' ج') + '</b></div>' +
          '<div class="kv"><span>قسط شهري (مقدم 20%)</span><b class="we-price-cell">' + nspan('inst:' + sys.id + ':' + xi + ':monthly12_down20', money(x.monthly12_down20) + ' ج') + '</b></div>' +
          '<div class="kv"><span>مقدم 50%</span><b class="we-price-cell">' + nspan('inst:' + sys.id + ':' + xi + ':down50', money(x.down50) + ' ج') + '</b></div>' +
          '<div class="kv"><span>قسط شهري (مقدم 50%)</span><b class="we-price-cell">' + nspan('inst:' + sys.id + ':' + xi + ':monthly12_down50', money(x.monthly12_down50) + ' ج') + '</b></div>' +
          (x.note ? '<p class="muted small">' + dtk('inst:' + sys.id + ':' + xi + ':note', x.note) + '</p>' : '') + '</div>';
      }).join('') + '</div></div>';
    if ((sys.fees || []).length) pricesInner += '<div class="card"><h3>💰 رسوم مرتبطة</h3>' + sys.fees.map(function (f, fi) { return dottedLineH(dtk('fee:' + sys.id + ':' + fi + ':name', f.name), (f.amount_incl != null ? nspan('fee:' + sys.id + ':' + fi + ':amount', S.fmtMoney(f.amount_incl) + ' ج') : (typeof f.amount === 'number' ? nspan('fee:' + sys.id + ':' + fi + ':amount', S.fmtMoney(f.amount) + ' ج') : ((f.note || f.notes) ? 'حسب الشروط' : '—'))) + (f.note || f.notes ? ' <span class="v8-fee-note">(' + dtk('fee:' + sys.id + ':' + fi + ':notes', f.note || f.notes) + ')</span>' : '')); }).join('') + '</div>';
    if (pricesInner) secs.push({ id: 'prices', label: 'الأسعار', html: sysSection('prices', '💰 الأسعار والرسوم', null, pricesInner) });

    if ((sys.conditions || []).length) secs.push({ id: 'conditions', label: 'الشروط', html: sysSection('conditions', '📜 شروط الاشتراك والأحكام', sys.conditions.length,
      '<div class="card">' + sys.conditions.map(function (f, fi) { return dottedLine('', dtk('sys:' + sys.id + ':cond:' + fi, f)); }).join('') + '</div>') });

    if ((sys.codes || []).length || pkgCodesAll.length) secs.push({ id: 'codes', label: 'الأكواد', html: sysSection('codes', '📟 الأكواد', (sys.codes || []).length + pkgCodesAll.length,
      '<div class="card">' +
      ((sys.codes || []).length ? '<h3>أكواد النظام</h3>' + codesTable(sys.codes, 'code:' + sys.id) : '') +
      (pkgCodesAll.length ? '<h3>أكواد الباقات (اشتراك/إلغاء)</h3>' + codesTable(pkgCodesAll) : '') + '</div>') });

    if ((sys.procedures || []).length) secs.push({ id: 'procedures', label: 'الإجراءات', html: sysSection('procedures', '🧭 الإجراءات والأوراق', sys.procedures.length,
      '<div class="card">' + sys.procedures.map(function (p, i) {
        return '<details class="acc"><summary>' + dtk('proc:' + sys.id + ':' + i + ':title', p.title) + '</summary><div class="body">' +
          ((p.steps || []).length ? '<h3>الخطوات</h3><ol>' + p.steps.map(function (s, j) { return '<li>' + dtk('proc:' + sys.id + ':' + i + ':step:' + j, s) + '</li>'; }).join('') + '</ol>' : '') +
          ((p.documents || []).length ? '<h3>الأوراق المطلوبة</h3>' + p.documents.map(function (d, j) { return '<label class="chk"><input type="checkbox"> ' + dtk('proc:' + sys.id + ':' + i + ':doc:' + j, d) + '</label>'; }).join('') : '') +
          (p.notes ? '<p class="muted">' + dtk('proc:' + sys.id + ':' + i + ':notes', p.notes) + '</p>' : '') +
          '<button class="btn sm" data-proccopy="' + esc(i) + '">📋 جهّز للعميل</button></div></details>';
      }).join('') + '</div>') });

    if (procDocs.length || divForms.length) secs.push({ id: 'docs', label: 'المستندات', html: sysSection('docs', '📄 المستندات والنماذج', divForms.length || null,
      '<div class="card">' +
      (procDocs.length ? '<h3>الأوراق المطلوبة في إجراءات النظام</h3>' + procDocs.map(function (d) { return '<label class="chk"><input type="checkbox"> ' + dtk(d.key, d.text) + '</label>'; }).join('') : '') +
      (divForms.length ? '<h3>نماذج قسم ' + dtk('div:' + S.divisionOf(sys).id + ':name_ar', S.divisionOf(sys).name_ar) + ' (' + esc(divForms.length) + ' نموذج)</h3>' +
        divForms.slice(0, 12).map(function (f) { return '<div class="kv"><span>' + dtk('form:' + f.id + ':title', f.title) + ' <span class="muted small">' + esc(window.WEForms.fmtSize(f.size)) + '</span></span><button class="btn ghost sm" data-form="' + esc(f.id) + '">التفاصيل والتنزيل</button></div>'; }).join('') +
        '<div class="actions"><button class="btn secondary sm" data-docsforms="1">كل نماذج القسم في مكتبة النماذج</button></div>'
        : '<p class="muted">مفيش نماذج مسجلة لقسم النظام ده — شوف مكتبة النماذج العامة.</p><div class="actions"><button class="btn secondary sm" data-docsforms="1">مكتبة النماذج</button></div>') + '</div>') });

    if ((sys.faqs || []).length) secs.push({ id: 'faqs', label: 'الأسئلة', html: sysSection('faqs', '❓ أسئلة شائعة', sys.faqs.length,
      '<div class="card">' + sys.faqs.map(function (f, fi) { return '<details class="acc"><summary>' + dtk('faq:' + sys.id + ':' + fi + ':q', f.q) + '</summary><div class="body"><p>' + dtk('faq:' + sys.id + ':' + fi + ':a', f.a) + '</p></div></details>'; }).join('') + '</div>') });

    var tr = systemTrust(sys);
    secs.push({ id: 'sources', label: 'المصادر', html: sysSection('sources', '📚 المصادر الرسمية', null,
      '<div class="card">' + officialLink(sys) +
      '<div class="kv"><span>مصدر الأسعار المعروضة</span><b>' + dtk('sys:' + sys.id + ':trust_source', tr.source) + '</b></div>' +
      '<div class="kv"><span>' + (tr.dateIsOfficial ? 'آخر فحص رسمي على te.eg' : 'آخر تأكيد مسجل') + '</span><b>' + (tr.date ? esc(S.fmtDate(tr.date)) : 'بدون فحص مسجل') + '</b></div>' +
      '<p class="muted small">' + esc(S.SOURCE_NOTE) + '</p>' +
      '<div class="actions"><button class="btn secondary sm" id="sysHubBtn">مركز المعرفة: الأكواد والإجراءات والرسوم</button></div></div>') });

    if (succSys || related.length || sameDiv.length) secs.push({ id: 'related', label: 'مرتبطة', html: sysSection('related', '🔗 أنظمة مرتبطة', null,
      '<div class="card">' +
      (succSys ? '<div class="alert warn">🕰️ <b>نظام موقوف (Grandfather)</b> — البديل الحالي للبيع: <button class="btn sm" data-sys="' + esc(succSys.id) + '">' + dtk('sys:' + succSys.id + ':name_ar', succSys.name_ar) + '</button></div>' : '') +
      (related.length ? '<h3>مرتبطة في البيانات</h3>' + related.map(function (r, ri) { return '<div class="kv" style="align-items:flex-start"><button class="chip" data-sys="' + esc(r.sys.id) + '">' + dtk('sys:' + r.sys.id + ':name_ar', r.sys.name_ar) + '</button>' + (r.note ? '<span class="muted small" style="text-align:left;flex:1">' + dtk('xref:' + sys.id + ':' + ri + ':note', r.note) + '</span>' : '') + '</div>'; }).join('') : '') +
      (sameDiv.length ? '<h3>أنظمة أخرى في نفس القسم</h3><div class="chips">' + sameDiv.map(function (x) { return '<button class="chip" data-sys="' + esc(x.id) + '">' + dtk('sys:' + x.id + ':name_ar', x.name_ar) + '</button>'; }).join('') + '</div>' : '') + '</div>') });

    var indexHtml = secs.length >= 4
      ? '<nav class="we-sysindex" aria-label="فهرس صفحة النظام">' + secs.map(function (s, i) {
          return '<button type="button" class="we-sysindex-btn' + (i === 0 ? ' active' : '') + '" data-sysjump="' + esc(s.id) + '"' + (i === 0 ? ' aria-current="true"' : '') + '>' + esc(s.label) + '</button>';
        }).join('') + '</nav>'
      : '';

    var oneLine = String(sys.description || '').split(/\.\s/)[0];
    if (oneLine.length > 170) oneLine = oneLine.slice(0, 170) + '…';
    el.innerHTML = breadcrumb(sys) +
      '<div class="we-syshead"><h1>' + dtk('sys:' + sys.id + ':name_ar', sys.name_ar) + '</h1>' +
      (sys.name_en ? '<div class="we-syshead-en">' + dtk('sys:' + sys.id + ':name_en', sys.name_en) + '</div>' : '') +
      (oneLine ? '<p class="we-syshead-desc">' + dtk('sys:' + sys.id + ':description', oneLine, 170) + '</p>' : '') +
      '<div class="we-syshead-count">إجمالي العناصر: ' + filtered.length + (filtered.length !== pkgs.length ? ' من ' + pkgs.length : '') + '</div></div>' +
      sysKeyStrip(sys, filtered.length, pkgs.length) +
      sysSourceLinks(sys) +
      (sys._hidden ? '<div class="alert warn">النظام ده مخفي عن الزوار (يظهر لك كمدير فقط).</div>' : '') +
      (sys.availability === 'grandfather' ? '<div class="alert warn">🕰️ <b>نظام Grandfather قديم</b> — غير متاح للاشتراك الجديد، بيخدم العملاء الحاليين فقط.' + (sys.availability_note ? '<br>الدليل: ' + dtk('sys:' + sys.id + ':availability_note', sys.availability_note) : '') + (succSys ? '<br>البديل الحالي: <button class="btn sm" data-sys="' + esc(succSys.id) + '">' + dtk('sys:' + succSys.id + ':name_ar', succSys.name_ar) + '</button>' : '') + '</div>' : '') +
      (sys.availability === 'check' ? '<div class="alert warn">⏳ <b>توفر النظام قيد التأكيد</b> — اتأكد من BSS قبل البيع.' + (sys.availability_note ? '<br>' + dtk('sys:' + sys.id + ':availability_note', sys.availability_note) : '') + '</div>' : '') +
      (isAdmin() ? '<div class="card adminbar"><b>🛠️ تحكم المدير:</b> <button class="btn sm" id="admEditSys">✏️ تعديل النظام</button> <button class="btn secondary sm" id="admAddPkg">➕ إضافة باقة</button> <button class="btn ghost sm" id="admCustomSys">➕ حقول مخصصة</button> <button class="btn ghost sm" id="admHideSys">' + (sys._hidden ? 'إظهار' : 'إخفاء') + '</button>' +
        (sys._adminAdded ? ' <button class="btn danger sm" id="admDelSys">حذف النظام</button>' : '') + '</div>' : '') +
      indexHtml +
      secs.map(function (s) { return s.html; }).join('');
    bindCrumbs(el); bindCopyCodes(el); bindPkgCards(el);
    /* in-page index: jump + scroll-spy (same mechanism as the division jump bar) */
    if (indexHtml) {
      var setActiveSec = function (id) {
        $all('[data-sysjump]', el).forEach(function (b) {
          var on = b.dataset.sysjump === id;
          b.classList.toggle('active', on);
          if (on) b.setAttribute('aria-current', 'true'); else if (b.removeAttribute) b.removeAttribute('aria-current');
        });
      };
      $all('[data-sysjump]', el).forEach(function (b) {
        b.onclick = function () {
          var sec = document.getElementById('sys-sec-' + b.dataset.sysjump);
          setActiveSec(b.dataset.sysjump);
          if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
        };
      });
      var updateActiveSec = function () {
        if (view !== 'system' || viewParam !== sys.id) return;
        var secsEls = $all('[data-sys-sec]', el);
        if (!secsEls.length || !secsEls[0].getBoundingClientRect) return;
        var viewTop = el.getBoundingClientRect().top;
        var current = secsEls[0].dataset.sysSec;
        secsEls.forEach(function (sec) { if (sec.getBoundingClientRect().top <= viewTop + 118) current = sec.dataset.sysSec; });
        setActiveSec(current);
      };
      el.onscroll = updateActiveSec;
      window.onscroll = updateActiveSec;
      updateActiveSec();
    }
    var hlId = pendingPkgHighlight;
    if (!hlId) { var hm = /^#pkg\/(.+)$/.exec(location.hash || ''); if (hm) hlId = hm[1]; }
    if (hlId) {
      var cardEl = document.getElementById('pkgcard-' + hlId);
      if (cardEl) {
        pendingPkgHighlight = null;
        setTimeout(function () { cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' }); cardEl.classList.add('v8-flash'); setTimeout(function () { cardEl.classList.remove('v8-flash'); }, 2800); }, 60);
      }
    }
    var shs = $('#shareSys'); if (shs) shs.onclick = function () { copyText(location.origin + location.pathname + '#sys/' + sys.id, 'اتنسخ رابط النظام ✅'); };
    var hubBtn = $('#sysHubBtn'); if (hubBtn) hubBtn.onclick = function () { go('knowledge'); };
    $all('[data-form]', el).forEach(function (b) { b.onclick = function () { openForm(b.dataset.form); }; });
    $all('[data-docsforms]', el).forEach(function (b) { b.onclick = function () { formsFilter.div = (['FV', 'FBB', 'Mobile', 'GEN'].indexOf(sys.division) !== -1 ? sys.division : 'all'); go('forms'); }; });
    /* D3-class fix for system filters: the re-render replaces the
       chips, so focus returns to the equivalent chip (and to the
       sort select after a sort change) instead of dropping to BODY */
    function refocusSysChip(attr, val) { var nb = $('[' + attr + '="' + val + '"]', el); if (nb) nb.focus(); }
    $all('[data-fcapacity]', el).forEach(function (b) { b.onclick = function () { sysFilters.capacity = b.dataset.fcapacity; keepScroll(function () { renderSystem(el); }); refocusSysChip('data-fcapacity', b.dataset.fcapacity); }; });
    $all('[data-freset]', el).forEach(function (b) { b.onclick = function () { sysFilters = { period: 'all', billing: 'all', sort: 'price', q: '', capacity: 'all' }; keepScroll(function () { renderSystem(el); }); refocusSysChip('data-fcapacity', 'all'); }; });
    $all('[data-fperiod]', el).forEach(function (b) { b.onclick = function () { sysFilters.period = b.dataset.fperiod; keepScroll(function () { renderSystem(el); }); refocusSysChip('data-fperiod', b.dataset.fperiod); }; });
    $all('[data-fbilling]', el).forEach(function (b) { b.onclick = function () { sysFilters.billing = b.dataset.fbilling; keepScroll(function () { renderSystem(el); }); refocusSysChip('data-fbilling', b.dataset.fbilling); }; });
    $('#sysSort').value = sysFilters.sort;
    $('#sysSort').onchange = function (e) { sysFilters.sort = e.target.value; keepScroll(function () { renderSystem(el); }); var ss = $('#sysSort'); if (ss) ss.focus(); };
    $('#sysQ').addEventListener('input', function (e) { sysFilters.q = e.target.value; var cb = $('#sysQClear'); if (cb) cb.style.display = e.target.value ? '' : 'none'; clearTimeout(window._sq); window._sq = setTimeout(function () { keepScroll(function () { renderSystem(el); }); var i = $('#sysQ'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 350); });
    var sqc = $('#sysQClear'); if (sqc) sqc.onclick = function () { sysFilters.q = ''; clearTimeout(window._sq); keepScroll(function () { renderSystem(el); }); var i = $('#sysQ'); if (i) i.focus(); };
    $('#sysCompareGo').onclick = function () { go('compare'); };
    bindSysCards(el);
    $all('[data-proccopy]').forEach(function (b) {
      b.onclick = function () {
        var p = sys.procedures[+b.dataset.proccopy];
        copyText('📋 الأوراق المطلوبة — ' + p.title + '\n' + (p.documents || []).map(function (d) { return '☐ ' + d; }).join('\n') + '\nالخطوات:\n' + (p.steps || []).map(function (s, i) { return (i + 1) + '. ' + s; }).join('\n'), 'اتنسخت قائمة الأوراق ✅');
      };
    });
    if (isAdmin()) {
      $('#admEditSys').onclick = function () { window.WEAdmin.openSystemEditor(sys.id); };
      $('#admAddPkg').onclick = function () { window.WEAdmin.openAddPackage(sys.id); };
      $('#admCustomSys').onclick = function () { window.WEAdmin.openCustomFields('sys', sys.id); };
      $('#admHideSys').onclick = function () { window.WEAdmin.toggleHideSystem(sys.id); };
      var ds = $('#admDelSys'); if (ds) ds.onclick = function () { window.WEAdmin.deleteSystem(sys.id); };
    }
  }

  function bindPkgButtons(root) {
    $all('[data-detail]', root).forEach(function (b) { b.onclick = function () { openDetail(b.dataset.detail); }; });
    $all('[data-compare]', root).forEach(function (b) {
      b.onclick = function () {
        var id = b.dataset.compare, i = compareSet.indexOf(id);
        if (i !== -1) compareSet.splice(i, 1);
        else { if (compareSet.length >= 4) { toast('المقارنة بحد أقصى 4 باقات'); return; } compareSet.push(id); }
        /* update in place — a full render() would lose scroll position and in-page filters */
        var inSet = compareSet.indexOf(id) !== -1;
        var cardStyle = /قارن|في المقارنة/.test(b.textContent);
        b.textContent = cardStyle ? (inSet ? '✓ في المقارنة' : '⚖️ قارن') : (inSet ? '✓' : '⚖️');
        var goBtn = $('#sysCompareGo'); if (goBtn) goBtn.textContent = '⚖️ المقارنة (' + compareSet.length + ')';
        toast(inSet ? 'اتضافت للمقارنة ⚖️ (' + compareSet.length + '/4)' : 'اتشالت من المقارنة');
      };
    });
    $all('[data-pkgedit]', root).forEach(function (b) { b.onclick = function () { window.WEAdmin.openPackageEditor(b.dataset.pkgedit); }; });
  }

  function whatsappSummary(p) {
    var e = S.effectivePackage(p), sys = S.systemOfPackage(p.id);
    var _b = breakdownOf(p); var price = _b ? _b.incl : S.priceOf(p);
    var L = ['🟣 *WE — المصرية للاتصالات*', 'الفئة: ' + (S.categoryLabel ? S.categoryLabel(S.kbCategory(p, sys)) : ''), '📌 *' + (window.WEText ? WEText.dataText('pkg:' + p.id + ':name', e.name) : e.name) + '*' + (sys ? ' (' + (window.WEText ? WEText.dataText('sys:' + sys.id + ':name_ar', sys.name_ar) : sys.name_ar) + ')' : '')];
    if (price != null) {
      L.push('💰 السعر' + (e.staff50_price_incl ? ' قبل الخصم' : '') + ': ' + S.fmtMoney(price) + ' ج ' + (e.period === 'annual' ? 'سنويًا' : e.period === 'once' ? '(مرة واحدة)' : 'شهريًا') + ' شامل الضريبة');
      if (e.period === 'annual') L.push('📅 المكافئ الشهري: ≈ ' + S.fmtMoney(Math.round(price / 12 * 100) / 100) + ' ج/شهر');
      if (e.period !== 'once') { L.push('📝 أول فاتورة: ' + S.fmtMoney(pkgFirstInvoice(p)) + ' ج' + (e.staff50_price_incl ? ' — على السعر قبل الخصم' : '')); if (pkgFirstDue(p) !== pkgFirstInvoice(p)) L.push('💵 المستحق عند التعاقد: ' + S.fmtMoney(pkgFirstDue(p)) + ' ج' + (pkgDeposit(p) ? ' (يشمل التأمين ' + S.fmtMoney(pkgDeposit(p)) + ' ج — التأمين ليس اشتراكًا شهريًا)' : '')); }
      if (e.staff50_price_incl) L.push('👔 السعر بعد خصم الموظفين 50%: ' + S.fmtMoney(e.staff50_price_incl) + ' ج شهريًا شامل الضريبة — المستحق بعد الخصم: ' + S.fmtMoney(_b && _b.staff_due_at_contracting != null ? _b.staff_due_at_contracting : Math.round((e.staff50_price_incl + (S.setupOf(p) || 0) + pkgDeposit(p)) * 100) / 100) + ' ج');
      else if (goldNoStaff(p, e)) L.push('👔 خصم الموظفين 50% يبدأ من باقة 600');
    } else L.push('💰 السعر: بدون رسوم');
    var rows = S.specRows(p).filter(function (r) { return !DETAIL_SKIP[r.key] && r.key !== 'quota_gb' && r.key !== 'quota_mb' && r.key !== 'quota_total_gb'; });
    var detail = [];
    if (S.quotaGB(p) != null) detail.push('السعة: ' + S.quotaLabel(p));
    rows.forEach(function (r) { detail.push(r.label + ': ' + r.value); });
    (e.features || []).forEach(function (f) { detail.push(f); });
    if (detail.length) { L.push('📋 التفاصيل:'); detail.slice(0, 16).forEach(function (d) { L.push('• ' + d); }); }
    pkgCodes(p).forEach(function (c) { L.push('📟 ' + c.service + ': ' + c.code); });
    if (S.isGrandfather(p)) L.push('⚠️ ملاحظة: باقة قديمة موقوفة — غير متاحة للاشتراك الجديد');
    else if (e.conflict_note && !/^✅/.test(e.conflict_note)) L.push('⚠️ ملاحظة: ' + e.conflict_note);
    var _wvs = S.validityState ? S.validityState(p) : 'current';
    if (_wvs === 'expired') { var _wv = S.validityOf(p); L.push('⌛ ملاحظة: العرض منتهي الصلاحية' + (_wv && _wv.valid_to ? ' بتاريخ ' + _wv.valid_to : '') + ' — السعر آخر سعر معروف'); }
    else if (_wvs === 'future') { var _wvf = S.validityOf(p); L.push('🗓️ ملاحظة: عرض مستقبلي' + (_wvf && _wvf.valid_from ? ' يبدأ ' + _wvf.valid_from : '')); }
    else if (_wvs === 'withdrawn') L.push('⏸️ ملاحظة: الباقة قيد المراجعة حاليًا — السعر يحتاج تأكيد');
    var _discW = S.disclosureFor ? S.disclosureFor(p, sys) : null;
    if (_discW && !S.isGrandfather(p)) L.push('⚠️ ملاحظة: ' + _discW);
    if (e.price_confirmed) L.push('✅ السعر مؤكد: ' + e.price_confirmed);
    if (sys && sys.official_url) L.push('🔗 المصدر الرسمي: ' + sys.official_url);
    L.push((S.sourceLine ? S.sourceLine(p, sys) + ' — ' : '') + S.SOURCE_NOTE);
    return L.join('\n');
  }
  function pkgSummaryText(p) { return whatsappSummary(p); }

  function bindPkgCards(root) {
    bindPkgButtons(root); bindCopyCodes(root);
    $all('[data-copy]', root).forEach(function (b) { b.onclick = function () { var p = S.getPackage(b.dataset.copy); copyText(whatsappSummary(p), 'تم نسخ تفاصيل الباقة ✅'); }; });
    $all('[data-wacopy]', root).forEach(function (b) { b.onclick = function () { var p = S.getPackage(b.dataset.wacopy); if (p) copyText(whatsappSummary(p), 'تم نسخ تفاصيل الباقة ✅'); }; });
    $all('[data-sharepkg]', root).forEach(function (b) { b.onclick = function () { copyText(location.origin + location.pathname + '#pkg/' + b.dataset.sharepkg, 'اتنسخ رابط الباقة ✅'); }; });
    $all('[data-gocard]', root).forEach(function (b) {
      b.onclick = function () {
        var s = S.systemOfPackage(b.dataset.gocard); if (!s) return;
        pendingPkgHighlight = b.dataset.gocard;
        goSystem(s.id);
      };
    });
    $all('[data-sys]', root).forEach(function (b) { b.onclick = function () { goSystem(b.dataset.sys); }; });
    $all('[data-fav]', root).forEach(function (b) {
      b.onclick = function () {
        var id = b.dataset.fav, i = state.favorites.indexOf(id);
        if (i !== -1) state.favorites.splice(i, 1); else state.favorites.push(id);
        S.saveAll();
        var on = state.favorites.indexOf(id) !== -1;
        b.classList.toggle('fav', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
        toast(on ? 'اتضافت للمفضلة ⭐' : 'اتشالت من المفضلة');
      };
    });
  }

  function openDetail(id, opts) {
    var p = S.getPackage(id); if (!p) return;
    recordRecentView('pkg', id);
    if (!(opts && opts.fromHash)) pushHash('#pkg/' + id);
    var sys = S.systemOfPackage(id);
    var e = S.effectivePackage(p);
    var price = S.priceOf(p);
    var rows = S.specRows(p);
    var custom = state.admin.pkgCustomFields[id] || [];
    var upsell = sys && recOk(p) ? S.visiblePackages(sys).filter(function (x) { return recOk(x) && x.id !== id && x.period === e.period && ((breakdownOf(x) ? breakdownOf(x).incl : S.priceOf(x)) || 0) > (price || 0); }).sort(function (a, b) { return (breakdownOf(a) ? breakdownOf(a).incl : S.priceOf(a)) - (breakdownOf(b) ? breakdownOf(b).incl : S.priceOf(b)); })[0] : null;
    var cross = '';
    if (sys && sys.id === 'we-space') {
      var ohSys = S.getSystem('we-onehome');
      var oh = ohSys && recOk(p) ? S.visiblePackages(ohSys).filter(function (x) { return recOk(x) && S.quotaGB(x) === S.quotaGB(p) && x.period === 'monthly'; }).sort(function (a, b) { return (breakdownOf(a) ? breakdownOf(a).incl : S.priceOf(a)) - (breakdownOf(b) ? breakdownOf(b).incl : S.priceOf(b)); })[0] : null;
      if (oh) cross = '<div class="alert ok">💡 بيع مشترك: ' + dtk('pkg:' + oh.id + ':name', oh.name) + ' بـ' + nspan(priceNKey(oh), S.fmtMoney(breakdownOf(oh) ? breakdownOf(oh).incl : S.priceOf(oh))) + ' ج تشمل الخط الأرضي — تتحسب FBB + FV في التارجت.</div>';
    }
    if (sys && sys.id === 'we-ardy-home') cross = '<div class="alert ok">💡 بيع مشترك: اسأل العميل عن الإنترنت — باقات WE OneHome تجمع الأرضي والإنترنت وتتحسب FBB + FV.</div>';
    openModal(
      (sys ? breadcrumb(sys, e) : '') +
      '<div class="v8-head v8-modal-head"><div class="v8-head-main"><h2 class="v8-name">' + dtk('pkg:' + p.id + ':name', e.name) + '</h2><div class="v8-badges">' +
      (sys ? '<span class="v8-badge sys">' + dtk('sys:' + sys.id + ':name_ar', sys.name_ar) + '</span>' : '') + cardBadges(p, sys, null) +
      trustPill(p) + (e._edited ? '<span class="v8-badge soft">معدّل يدويًا — ' + esc(e._updated_at || '') + '</span>' : '') +
      '</div></div></div>' +
      '<div class="v8-modal-body">' + priceBlock(p) + priceStrip(p) +
      (price != null && e.period !== 'once' ? dottedLine('💰 المستحق عند التعاقد', nspan(priceNKey(p), S.fmtMoney(pkgFirstDue(p)) + ' ج', 'price') + ' <span class="v8-fee-note">(أول فاتورة ' + S.fmtMoney(pkgFirstInvoice(p)) + ' ج' + (pkgDeposit(p) ? ' + تأمين ' + nspan('pkg:' + p.id + ':deposit', S.fmtMoney(pkgDeposit(p))) + ' ج' : '') + ')</span>') : '') +
      noteBoxes(p, sys) +
      detailSections(p, sys, false) +
      (pkgCodes(p).length ? '<div class="v8-dsec"><div class="v8-dsec-t">📟 الأكواد</div>' + codesTable(pkgCodes(p)) + '</div>' : '') +
      (custom.length ? '<div class="v8-dsec"><div class="v8-dsec-t">بيانات إضافية</div>' + custom.map(function (f, ci) { return dottedLineH(dtk('cust:pkg:' + p.id + ':' + ci + ':label', f.label), dtk('cust:pkg:' + p.id + ':' + ci + ':value', f.value)); }).join('') + '</div>' : '') +
      cross +
      (upsell ? '<p>⬆️ ترقية مقترحة في نفس النظام: <b>' + dtk('pkg:' + upsell.id + ':name', upsell.name) + '</b> بـ' + nspan(priceNKey(upsell), S.fmtMoney(breakdownOf(upsell) ? breakdownOf(upsell).incl : S.priceOf(upsell))) + ' ج <button class="btn ghost sm" data-detail="' + esc(upsell.id) + '">عرض</button></p>' : '') +
      '<p class="muted small">البيع ده بيتحسب في تارجت: ' + S.targetCats(p).map(function (c) { return esc(CAT_LABEL[c] || c); }).join(' + ') + '</p>' +
      sourceLine(p, sys) + officialLink(sys) +
      '<p class="muted small">' + esc(S.SOURCE_NOTE) + '</p>' +
      '<div class="actions"><button class="btn sm" id="dCopy">📋 انسخ ملخص واتساب</button><button class="btn ghost sm" id="dShare">🔗 رابط الباقة</button><button class="btn secondary sm" id="dCompare">⚖️ أضف للمقارنة</button>' +
      (sys ? '<button class="btn ghost sm" id="dSys">🗂️ صفحة النظام</button>' : '') + '</div>' +
      (isAdmin() ? '<div class="card adminbar"><b>🛠️ تحكم المدير:</b> <button class="btn sm" id="dEdit">✏️ تعديل الباقة</button> <button class="btn ghost sm" id="dCustom">➕ حقول مخصصة</button> <button class="btn ghost sm" id="dHide">' + (state.admin.hiddenPackages[id] ? 'إظهار' : 'إخفاء') + '</button>' +
        (e._edited || custom.length ? ' <button class="btn ghost sm" id="dReset">استعادة الأصلي</button>' : '') +
        (window.WEAdmin.isAdminAddedPkg(id) ? ' <button class="btn danger sm" id="dDel">حذف</button>' : '') + '</div>' : '') +
      '</div>'
    );
    bindCrumbs($('#modalRoot')); bindCopyCodes($('#modalRoot'));
    $all('[data-sys]', $('#modalRoot')).forEach(function (b) { b.onclick = function () { closeModal(); goSystem(b.dataset.sys); }; });
    $('#dCopy').onclick = function () { copyText(whatsappSummary(p), 'تم نسخ تفاصيل الباقة ✅'); };
    var dsh = $('#dShare'); if (dsh) dsh.onclick = function () { copyText(location.origin + location.pathname + '#pkg/' + p.id, 'اتنسخ رابط الباقة ✅'); };
    $('#dCompare').onclick = function () { if (compareSet.indexOf(p.id) === -1) { if (compareSet.length >= 4) { toast('المقارنة بحد أقصى 4'); return; } compareSet.push(p.id); } closeModal(); go('compare'); };
    var dsy = $('#dSys'); if (dsy) dsy.onclick = function () { closeModal(); goSystem(sys.id); };
    $all('[data-detail]', $('#modalRoot')).forEach(function (b) { b.onclick = function () { openDetail(b.dataset.detail); }; });
    if (isAdmin()) {
      $('#dEdit').onclick = function () { window.WEAdmin.openPackageEditor(id); };
      $('#dCustom').onclick = function () { window.WEAdmin.openCustomFields('pkg', id); };
      $('#dHide').onclick = function () { window.WEAdmin.toggleHidePackage(id); openDetail(id); };
      var dr = $('#dReset'); if (dr) dr.onclick = function () { window.WEAdmin.resetPackage(id).then(function () { openDetail(id); }); };
      var dd = $('#dDel'); if (dd) dd.onclick = function () { closeModal(); window.WEAdmin.deletePackage(id); };
    }
  }

  /* ---------- search ---------- */
  /* cheapest matching package from search results (relevance-gated pool; monthly-equivalent ranking) */
  function cheapestSearchPick(res) { /* Phase 5: only recommendable packages can be the search pick */
    var pool = (res.packages || []).filter(function (r) {
      return r.price != null && r.price > 0 && recOk(r.item) && r.item.category !== 'device' && r.item.period !== 'once' && monthlyEqOf(r.item) != null;
    });
    pool.sort(function (a, b) { return (monthlyEqOf(a.item) - monthlyEqOf(b.item)) || ((b.score || 0) - (a.score || 0)); });
    return pool[0] || null;
  }
  function validityBadge(v) { return v === 'expired' ? ' <span class="badge red">منتهي الصلاحية</span>' : v === 'future' ? ' <span class="badge amber">مستقبلي</span>' : v === 'withdrawn' ? ' <span class="badge amber">قيد المراجعة</span>' : ''; }
  function answerCard(p, res) {
    var sys = S.systemOfPackage(p.id);
    var inCompare = compareSet.indexOf(p.id) !== -1;
    var fromShown = !(res.intent && res.intent.type === 'cheapest');
    return '<section class="we-answer"><div class="we-answer-t">' + weIcon('check') + 'الإجابة في 3 ثواني — أرخص نتيجة مطابقة لبحثك' + (fromShown ? ' (من النتائج المعروضة)' : '') + '</div>' +
      '<div class="we-answer-name">' + dtk('pkg:' + p.id + ':name', S.effectivePackage(p).name) + (sys ? ' <span class="v8-badge sys">' + dtk('sys:' + sys.id + ':name_ar', sys.name_ar) + '</span>' : '') + '</div>' +
      priceBlock(p) + pkgSpecsLine(p) + sourceLine(p, sys) +
      '<div class="we-actions"><button class="btn we-primary" data-detail="' + esc(p.id) + '">تفاصيل الباقة</button>' +
      '<button class="btn secondary" data-compare="' + esc(p.id) + '">' + (inCompare ? '✓ في المقارنة' : 'قارن') + '</button>' +
      (sys ? '<button class="btn ghost" data-gocard="' + esc(p.id) + '">صفحة النظام</button>' : '') + '</div></section>';
  }
  function compactSystemRow(sys) {
    var d = S.divisionOf(sys);
    var cheap = systemCheapest(sys);
    return '<div class="we-sys-row" data-sys="' + esc(sys.id) + '" role="button" tabindex="0">' +
      '<span class="we-sys-row-ic">' + weIcon(divisionIcon(d.id)) + '</span>' +
      '<span class="we-sys-row-main"><b>' + dtk('sys:' + sys.id + ':name_ar', sys.name_ar) + '</b><span class="we-sys-row-sub">' + dtk('div:' + d.id + ':name_ar', d.name_ar) + ' — ' + esc(S.visiblePackages(sys).length) + ' باقة' + (sys.division !== 'GF' ? ' · ' + S.systemGroups(sys).map(function (g) { return esc(S.GROUP_SHORT[g]); }).join(' + ') : '') + '</span></span>' +
      (cheap ? '<span class="we-sys-cheap">' + esc(cheapestLine(cheap)) + '</span>' : '') + '</div>';
  }
  /* Phase 6 structured search filters — same contract as the server
     retrieval endpoint (billing/category/price cap/validity) */
  var searchFilters = { billing: 'all', category: 'all', maxPrice: null, validity: 'any' };
  function searchFilterOpts() {
    var o = {};
    if (searchFilters.billing !== 'all') o.billing = searchFilters.billing;
    if (searchFilters.category !== 'all') o.category = searchFilters.category;
    if (searchFilters.maxPrice != null) o.maxPrice = searchFilters.maxPrice;
    o.validity = searchFilters.validity;
    return o;
  }
  function searchFiltersHtml() {
    function chip(group, val, label) { var on = String(searchFilters[group]) === String(val); return '<button class="chip' + (on ? ' active' : '') + '" data-sfilter="' + esc(group) + '" data-sfval="' + esc(val) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(label) + '</button>'; }
    /* D8: each filter row is a labelled group so repeated names like
       «الكل» carry their group context for assistive tech */
    function row(id, label, chipsHtml) { return '<div class="chips" role="group" aria-labelledby="' + id + '"><span class="we-filter-lbl" id="' + id + '">' + label + '</span>' + chipsHtml + '</div>'; }
    return '<div class="we-search-filters" role="group" aria-label="فلاتر البحث">' +
      row('sfLblBilling', 'الفوترة:', chip('billing', 'all', 'الكل') + chip('billing', 'card', 'كارت') + chip('billing', 'bill', 'فاتورة') + chip('billing', 'corp', 'شركات')) +
      row('sfLblCategory', 'الفئة:', chip('category', 'all', 'الكل') + chip('category', 'home', 'إنترنت منزلي') + chip('category', 'mobile', 'موبايل') + chip('category', 'air', 'WE Air') + chip('category', 'gold', 'WE Gold') + chip('category', 'wallet', 'WE Pay') + chip('category', 'devices', 'أجهزة') + chip('category', 'addons', 'إضافات')) +
      row('sfLblPrice', 'السعر حتى:', chip('maxPrice', 'null', 'أي سعر') + chip('maxPrice', '200', '200 ج') + chip('maxPrice', '400', '400 ج') + chip('maxPrice', '700', '700 ج')) +
      row('sfLblValidity', 'الصلاحية:', chip('validity', 'any', 'الكل') + chip('validity', 'current', 'الحالية فقط')) + '</div>';
  }
  function bindSearchFilters() {
    $all('[data-sfilter]').forEach(function (b) {
      b.onclick = function () {
        var g = b.dataset.sfilter, v = b.dataset.sfval;
        searchFilters[g] = g === 'maxPrice' ? (v === 'null' ? null : parseInt(v, 10)) : v;
        /* D3: update pressed state in place — replacing the wrap's
           innerHTML destroyed the focused chip and dropped keyboard
           focus to BODY on every filter change */
        $all('[data-sfilter]').forEach(function (c) {
          var on = String(searchFilters[c.dataset.sfilter]) === String(c.dataset.sfval);
          c.classList.toggle('active', on);
          c.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        var inp = $('#searchInput'); if (inp && inp.value.trim()) runSearch(inp.value);
      };
    });
  }
  function renderSearch(el) {
    var recentChips = (state.recentSearches.length ? '<div class="chips">' + state.recentSearches.map(function (q) { return '<button class="chip" data-recent="' + esc(q) + '">🕘 ' + esc(q) + '</button>'; }).join('') + '</div>' : '') +
      '<div class="chips">' + ['أرخص انترنت للبيت', 'كود إلغاء الباقة', 'نقل ملكية', 'WE Gold', 'وان هوم', 'باقات جيمينج'].map(function (q) { return '<button class="chip" data-recent="' + esc(q) + '">' + esc(q) + '</button>'; }).join('') + '</div>';
    el.innerHTML = '<h1 class="view-title">البحث الذكي</h1>' +
      searchHero({
        inputId: 'searchInput', btnId: 'searchBtn', suggestId: 'searchSuggest',
        placeholder: 'اكتب طلبك بعاميتك… مثال: أرخص انترنت للبيت',
        extra: recentChips
      }) +
      '<div id="searchFiltersWrap">' + searchFiltersHtml() + '</div>' +
      '<div id="searchResults">' + emptyState('اكتب أي سؤال عن باقة أو كود أو إجراء وهجاوبك على طول من بيانات الشركة — البحث بيشتغل بدون إنترنت.') + '</div>';
    bindSearchFilters();
    $('#searchBtn').onclick = function () { hideSuggest('#searchSuggest'); runSearch($('#searchInput').value); };
    $('#searchInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') { hideSuggest('#searchSuggest'); runSearch(e.target.value); } if (e.key === 'Escape') hideSuggest('#searchSuggest'); });
    $('#searchInput').addEventListener('input', function (e) { showSuggest('#searchSuggest', e.target.value, function (s) { hideSuggest('#searchSuggest'); $('#searchInput').value = s.label; var cb = $('#searchInputClear'); if (cb) cb.style.display = ''; runSearch(s.send); }); });
    bindClear('searchInput', function () { hideSuggest('#searchSuggest'); var rb = $('#searchResults'); if (rb) rb.innerHTML = emptyState('اكتب أي سؤال عن باقة أو كود أو إجراء وهجاوبك على طول من بيانات الشركة — البحث بيشتغل بدون إنترنت.'); });
    $all('[data-recent]').forEach(function (b) { b.onclick = function () { $('#searchInput').value = b.dataset.recent; var cb = $('#searchInputClear'); if (cb) cb.style.display = ''; runSearch(b.dataset.recent); }; });
    if (pendingSearchQ) { var _pq = pendingSearchQ; pendingSearchQ = ''; var _inp = $('#searchInput'); if (_inp) { _inp.value = _pq; runSearch(_pq); } }
  }

  function runSearch(q) {
    q = (q || '').trim(); if (!q) return;
    state.recentSearches = [q].concat(state.recentSearches.filter(function (x) { return x !== q; })).slice(0, 6); S.saveAll();
    var t0 = (window.performance && performance.now) ? performance.now() : Date.now();
    var res = window.WESearch.searchAll(S, q, searchFilterOpts());
    var elapsed = Math.max(1, Math.round(((window.performance && performance.now) ? performance.now() : Date.now()) - t0));
    var box = $('#searchResults'); if (!box) return;
    var cb2 = $('#searchInputClear'); if (cb2) cb2.style.display = ($('#searchInput') && $('#searchInput').value) ? '' : 'none';
    var html = '';
    var totalResults = (res.packages || []).length + (res.systems || []).length + (res.codes || []).length + (res.procedures || []).length + (res.forms || []).length + (res.fees || []).length;
    /* D13: the result line is a polite status announcement («لقينا N
       نتيجة») so result counts reach assistive tech, not just eyes */
    if (totalResults) html += '<div class="we-result-line" role="status">لقينا ' + esc(totalResults) + ' نتيجة · بحث فوري من بيانات الشركة بدون إنترنت · الترتيب حسب الصلة · ' + esc(elapsed) + ' مللي ثانية</div>';
    var weakRes = !res.direct && (!res.packages.length || (res.packages[0].score || 0) < 6);
    /* round-7: zero results get an honest «لا توجد نتائج» + suggestions; the approximate
       note only appears when results actually exist */
    if (totalResults === 0 && !res.direct) {
      var zsug = window.WEChat.suggest(S, q, 3);
      var zdym = window.WEChat.didYouMean(S, q) || (zsug.length ? zsug[0].label : null);
      var zextra = (zdym && window.WESearch.normalize(zdym) !== window.WESearch.normalize(q))
        ? '<div class="actions" style="justify-content:center"><span>هل تقصد</span><button class="btn secondary sm" id="dymBtn">' + esc(zdym) + '</button><span>؟</span></div>'
        : '<p>جرّب كلمات تانية، أو اختار من الاقتراحات دي:</p><div class="chips" style="justify-content:center">' + ['أرخص انترنت للبيت', 'WE Gold', 'كود إلغاء الباقة', 'وان هوم'].map(function (zq) { return '<button class="chip" data-zchip="' + esc(zq) + '">' + esc(zq) + '</button>'; }).join('') + '</div><div class="actions" style="justify-content:center"><button class="btn secondary sm" id="dymChat">💬 اسأل المساعد الذكي</button></div>';
      html = '<div class="we-result-line" role="status">لقينا 0 نتيجة لـ «' + esc(q) + '»</div>' + emptyState('لا توجد نتائج لـ «' + q + '».', zextra);
      /* Phase 6: nearest REAL packages, honestly labeled as nearest —
         never presented as matches and never invented */
      if (res.nearest && res.nearest.length) {
        html += '<h2 class="grouphead">أقرب نتائج حقيقية (مش مطابقة كاملة لطلبك)</h2><div class="grid cols2">' + res.nearest.map(function (r) { return pkgCard(r.item, r.system, { showSys: true }); }).join('') + '</div>';
      }
    } else if (weakRes) {
      var sug = window.WEChat.suggest(S, q, 3);
      var dym0 = window.WEChat.didYouMean(S, q) || (sug.length ? sug[0].label : null);
      if (dym0 && window.WESearch.normalize(dym0) !== window.WESearch.normalize(q)) {
        html += '<div class="alert warn">🤔 هل تقصد <button class="btn secondary sm" id="dymBtn">' + esc(dym0) + '</button>؟</div>';
      } else {
        html += '<div class="alert warn">🤔 النتائج اللي تحت تقريبية — جرّب كلمات أدق، أو اسأل <button class="btn secondary sm" id="dymChat">💬 المساعد الذكي</button></div>';
      }
    }
    if (res.direct) {
      html += '<div class="card direct"><h2 class="h-sec">⚡ إجابة مباشرة</h2>';
      if (res.direct.type === 'codes') {
        var top = res.direct.items[0];
        html += '<div class="bigcode" dir="ltr">' + nspan(codeNKeyFor(top.item), esc(top.item.code)) + '</div><p style="text-align:center">' + dtkOr(codeTextKey(top.item), top.item.service) + validityBadge(top.validity) + '<br><span class="muted small">' + esc(top.source || 'المصدر: بيانات الشركة الرسمية') + '</span>' + (top.item.system ? ' — نظام ' + dtk('sys:' + top.item.system.id + ':name_ar', top.item.system.name_ar) : '') + '</p><div style="text-align:center"><button class="btn sm" data-copycode="' + esc(top.item.code) + '">📋 انسخ الكود</button></div>';
        html += res.direct.items.slice(1).map(function (r) { return '<div class="kv"><span>' + dtkOr(codeTextKey(r.item), r.item.service) + validityBadge(r.validity) + (r.item.system ? ' <span class="badge">' + dtk('sys:' + r.item.system.id + ':name_ar', r.item.system.name_ar) + '</span>' : '') + '</span><span>' + ussdCopy(r.item.code, codeNKeyFor(r.item)) + '</span></div>'; }).join('');
      } else if (res.direct.type === 'packages') {
        html += res.direct.items.map(function (r, i) {
          return '<div class="kv"><span>' + (i === 0 && recOk(r.item) ? '🏆 ' : '') + '<b>' + dtk('pkg:' + r.item.id + ':name', r.item.name) + '</b> <span class="badge">' + dtk('sys:' + r.system.id + ':name_ar', r.system.name_ar) + '</span>' + (S.quotaGB(r.item) ? ' — ' + nspan(quotaNKey(r.item), valLine(S.quotaLabel(r.item))) : '') + (S.gfBadge(r.item) ? ' <span class="badge amber">' + esc(S.gfBadge(r.item)) + '</span>' : '') + (r.item.speed_mbps ? ' — ' + nspan('pkg:' + r.item.id + ':speed_mbps', valLine(r.item.speed_mbps + ' ميجا')) : '') + (S.unitPriceLabel(r.item, r.price) ? ' — ' + nspan(priceNKey(r.item), valLine(S.unitPriceLabel(r.item, r.price)), 'price') : '') + '</span><b class="we-price-cell">' + nspan(priceNKey(r.item), money(r.price) + ' ج') + '</b></div>';
        }).join('');
      } else if (res.direct.type === 'compare') {
        html += res.direct.items.map(function (r) { return '<div class="kv"><span><b>' + dtk('pkg:' + r.item.id + ':name', r.item.name) + '</b> <span class="badge">' + dtk('sys:' + r.system.id + ':name_ar', r.system.name_ar) + '</span></span><b class="we-price-cell">' + nspan(priceNKey(r.item), money(r.price) + ' ج') + '</b></div>'; }).join('') +
          '<div class="actions"><button class="btn sm" id="directCompare">⚖️ افتح المقارنة الكاملة</button></div>';
        compareSet = res.direct.items.map(function (r) { return r.item.id; });
      } else if (res.direct.type === 'procedure') {
        html += res.direct.fees.map(function (r) { var fb = r.breakdown || (S.feeBreakdown ? S.feeBreakdown(r.item.fee) : null); return '<div class="kv"><span>💰 ' + dtkOr(feeTextKey(r.item.fee, r.item.system), r.item.fee.name) + validityBadge(r.validity) + (fb && fb.note ? '<br><span class="muted small">' + esc(fb.note) + '</span>' : '') + '<br><span class="muted small">' + esc(r.source || '') + '</span></span><b class="we-price-cell">' + (fb && fb.incl != null ? nspan(feeNKey(r.item.fee, r.item.system), money(fb.incl) + ' ج شامل') + (fb.excl != null ? '<br><span class="muted small">قبل الضريبة ' + money(fb.excl) + ' + ضريبة ' + money(fb.vat_amount) + '</span>' : '') : 'حسب الشروط') + '</b></div>'; }).join('');
        html += res.direct.forms.map(function (r) { return '<div class="kv"><span>📄 ' + dtk('form:' + r.item.id + ':title', r.item.title) + '</span><button class="btn ghost sm" data-form="' + esc(r.item.id) + '">التفاصيل والتنزيل</button></div>'; }).join('');
        html += res.direct.procs.map(function (r) { return '<div class="kv"><span>🧭 ' + dtkOr(procTextKey(r.item.proc, r.item.system, 'title'), r.item.proc.title) + validityBadge(r.validity) + (r.item.system ? ' <span class="badge">' + dtk('sys:' + r.item.system.id + ':name_ar', r.item.system.name_ar) + '</span>' : '') + '</span><button class="btn ghost sm" data-proc="' + esc(r.item.proc.title) + '" data-procsys="' + (r.item.system ? esc(r.item.system.id) : '') + '">الخطوات</button></div>'; }).join('');
      }
      html += '</div>';
    }
    var pick = (!weakRes && (!res.direct || res.direct.type === 'packages')) ? cheapestSearchPick(res) : null;
    if (pick && res.direct && res.direct.type === 'packages' && res.direct.items[0] && res.direct.items[0].item.id === pick.item.id) pick = null;
    if (pick) html += answerCard(pick.item, res);
    res.groups.forEach(function (g) {
      var d = S.divisionOf(g.system);
      html += '<h2 class="grouphead">' + dtk('sys:' + g.system.id + ':name_ar', g.system.name_ar) + ' <span class="muted small">(' + dtk('div:' + d.id + ':name_ar', d.name_ar) + ')</span> <button class="btn ghost sm" data-sys="' + esc(g.system.id) + '">صفحة النظام</button></h2>' +
        '<div class="grid cols2">' + g.items.map(function (r) { return pkgCard(r.item, r.system, { showSys: true }); }).join('') + '</div>';
    });
    if (res.systems.length) {
      html += '<h2 class="grouphead">أنظمة مطابقة</h2><div class="we-sys-rows">' + res.systems.map(function (r) { return compactSystemRow(r.system); }).join('') + '</div>';
    }
    if (res.codes.length) html += '<div class="card"><h2 class="h-sec">📟 أكواد</h2>' + res.codes.map(function (r) { return '<div class="kv"><span>' + dtkOr(codeTextKey(r.item), r.item.service) + validityBadge(r.validity) + (r.item.system ? ' <span class="badge">' + dtk('sys:' + r.item.system.id + ':name_ar', r.item.system.name_ar) + '</span>' : (r.item.category ? ' <span class="badge">' + dtkOr(codeCatKey(r.item), r.item.category) + '</span>' : '')) + '</span><span>' + ussdCopy(r.item.code, codeNKeyFor(r.item)) + '</span></div>'; }).join('') + '</div>';
    if (res.procedures.length) html += '<div class="card"><h2 class="h-sec">🧭 إجراءات</h2>' + res.procedures.map(function (r) { return '<div class="kv"><span>' + dtkOr(procTextKey(r.item.proc, r.item.system, 'title'), r.item.proc.title) + validityBadge(r.validity) + (r.item.system ? ' <span class="badge">' + dtk('sys:' + r.item.system.id + ':name_ar', r.item.system.name_ar) + '</span>' : '') + '</span><button class="btn ghost sm" data-proc="' + esc(r.item.proc.title) + '" data-procsys="' + (r.item.system ? esc(r.item.system.id) : '') + '">الخطوات والأوراق</button></div>'; }).join('') + '</div>';
    if (res.forms.length) html += '<div class="card"><h2 class="h-sec">📄 نماذج</h2>' + res.forms.map(function (r) { return '<div class="kv"><span>' + dtk('form:' + r.item.id + ':title', r.item.title) + '</span><button class="btn ghost sm" data-form="' + esc(r.item.id) + '">التفاصيل والتنزيل</button></div>'; }).join('') + '</div>';
    if (res.fees.length) html += '<div class="card"><h2 class="h-sec">💰 رسوم</h2>' + res.fees.map(function (r) { var fb = r.breakdown || (S.feeBreakdown ? S.feeBreakdown(r.item.fee) : null); return '<div class="kv"><span>' + dtkOr(feeTextKey(r.item.fee, r.item.system), r.item.fee.name) + validityBadge(r.validity) + (r.item.system ? ' <span class="badge">' + dtk('sys:' + r.item.system.id + ':name_ar', r.item.system.name_ar) + '</span>' : '') + (fb && fb.note ? '<br><span class="muted small">' + esc(fb.note) + '</span>' : '') + '</span><b class="we-price-cell">' + (fb && fb.incl != null ? nspan(feeNKey(r.item.fee, r.item.system), money(fb.incl) + ' ج شامل') : 'حسب الشروط') + '</b></div>'; }).join('') + '</div>';
    if (!html) {
      var dym = window.WEChat.didYouMean(S, q);
      html = '<div class="we-result-line" role="status">لقينا 0 نتيجة لـ «' + esc(q) + '»</div>' + emptyState('لا توجد نتائج لـ «' + q + '».', dym ? '<div class="actions" style="justify-content:center"><span>هل تقصد</span><button class="btn secondary sm" id="dymBtn">' + esc(dym) + '</button><span>؟</span></div>' : '<p>جرّب كلمات تانية أو اسأل المساعد الذكي.</p>');
    }
    box.innerHTML = html;
    bindPkgCards(box); bindCopyCodes(box);
    bindSysCards(box);
    $all('[data-proc]', box).forEach(function (b) { b.onclick = function () { openProcedure(b.dataset.proc, b.dataset.procsys); }; });
    $all('[data-form]', box).forEach(function (b) { b.onclick = function () { openForm(b.dataset.form); }; });
    var dc = $('#directCompare'); if (dc) dc.onclick = function () { go('compare'); };
    var db = $('#dymBtn'); if (db) db.onclick = function () { var si = $('#searchInput'); if (si) si.value = db.textContent; runSearch(db.textContent); };
    var dch = $('#dymChat'); if (dch) dch.onclick = function () { go('advisor'); };
    $all('[data-zchip]', box).forEach(function (b) { b.onclick = function () { var inp = $('#searchInput'); if (inp) inp.value = b.dataset.zchip; var cb = $('#searchInputClear'); if (cb) cb.style.display = ''; runSearch(b.dataset.zchip); }; });
    /* Phase 6: intent-aware next-step suggestions (grounded in real
       result names; sends go through the same search path) */
    if (totalResults && window.WESearch.intentSuggestions) {
      var _sugs = window.WESearch.intentSuggestions(S, q, res);
      if (_sugs.length) {
        var _sugEl = document.createElement('div');
        _sugEl.className = 'card we-intent-sugs';
        _sugEl.innerHTML = '<h2 class="h-sec">اقتراحات حسب قصدك</h2><div class="chips">' + _sugs.map(function (sg) { return '<button class="chip" data-isug="' + esc(sg.send) + '">' + esc(sg.label) + '</button>'; }).join('') + '</div>';
        box.appendChild(_sugEl);
        $all('[data-isug]', _sugEl).forEach(function (b) { b.onclick = function () { var inp2 = $('#searchInput'); if (inp2) inp2.value = b.dataset.isug; runSearch(b.dataset.isug); }; });
      }
    }
    /* Phase 6: server hybrid retrieval enhancement. Local results are
       already rendered (offline-first); when the server answers, its
       ranked packages are shown on top — numbers still come from the
       local published layer via pkgCard, never from the server payload.
       Any failure keeps the local result untouched. */
    try {
      var _qNow = q;
      fetch('/api/retrieval', { method: 'POST', headers: apiHeaders(), body: JSON.stringify({ q: q, filters: searchFilterOpts(), limit: 8 }) })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (srv) {
          if (!srv || !srv.ok || !srv.results || !srv.results.length) return;
          var inp3 = $('#searchInput'); if (!inp3 || inp3.value.trim() !== _qNow) return;
          var box2 = $('#searchResults'); if (!box2 || box2.querySelector('.we-server-rank')) return;
          var _pk = srv.results.filter(function (r) { return r.kind === 'package'; }).map(function (r) { var p = S.getPackage(r.id); return p ? { p: p, sys: S.systemOfPackage(p.id) } : null; }).filter(Boolean).slice(0, 3);
          if (!_pk.length) return;
          var _el = document.createElement('section');
          _el.className = 'card we-server-rank';
          _el.setAttribute('aria-labelledby', 'srvRankTitle');
          _el.innerHTML = '<h2 class="h-sec" id="srvRankTitle">⚡ الأقرب لطلبك — ترتيب الاسترجاع الهجين</h2><span class="ws-sr" role="status">وصل ترتيب الاسترجاع الهجين: أقرب ' + esc(_pk.length) + ' باقات لطلبك</span><p class="muted small">الترتيب من استرجاع السيرفر على نفس بيانات الشركة المنشورة — الأرقام المعروضة من بيانات الشركة عندك.</p><div class="grid cols2">' + _pk.map(function (x) { return pkgCard(x.p, x.sys, { showSys: true }); }).join('') + '</div>';
          box2.insertBefore(_el, box2.firstChild);
          bindPkgCards(_el);
        }).catch(function () {});
    } catch (e) {}
  }

  function findProcedure(title, sysId) {
    if (sysId) {
      var s = S.getSystem(sysId);
      if (s) { var p = (s.procedures || []).find(function (x) { return x.title === title; }); if (p) return { proc: p, system: s }; }
    }
    var g = (state.K.general.procedures || []).find(function (x) { return x.title === title; });
    if (g) return { proc: g, system: null };
    var found = null;
    S.getSystems(false).forEach(function (s) { (s.procedures || []).forEach(function (x) { if (x.title === title && !found) found = { proc: x, system: s }; }); });
    return found;
  }
  function openProcedure(title, sysId) {
    var f = findProcedure(title, sysId); if (!f) return;
    var p = f.proc;
    var pIdx = f.system ? (f.system.procedures || []).indexOf(p) : (state.K.general.procedures || []).indexOf(p);
    var pKey = f.system ? 'proc:' + f.system.id + ':' + pIdx : 'genproc:' + pIdx;
    openModal('<h2>' + dtk(pKey + ':title', p.title) + '</h2>' + (f.system ? '<p class="muted">نظام ' + dtk('sys:' + f.system.id + ':name_ar', f.system.name_ar) + '</p>' : '') +
      ((p.steps || []).length ? '<h3>الخطوات</h3><ol>' + p.steps.map(function (s, j) { return '<li>' + dtk(pKey + ':step:' + j, s) + '</li>'; }).join('') + '</ol>' : '') +
      ((p.documents || []).length ? '<h3>الأوراق المطلوبة</h3>' + p.documents.map(function (d, j) { return '<label class="chk"><input type="checkbox"> ' + dtk(pKey + ':doc:' + j, d) + '</label>'; }).join('') : '') +
      (p.notes ? '<p class="muted">' + dtk(pKey + ':notes', p.notes) + '</p>' : '') +
      '<div class="actions"><button class="btn sm" id="procCopy">📋 جهّز للعميل</button></div>');
    $('#procCopy').onclick = function () {
      copyText('📋 الأوراق المطلوبة — ' + p.title + '\n' + (p.documents || []).map(function (d) { return '☐ ' + d; }).join('\n') + '\nالخطوات:\n' + (p.steps || []).map(function (s, i) { return (i + 1) + '. ' + s; }).join('\n'), 'اتنسخت قائمة الأوراق ✅');
    };
  }

  /* ---------- Phase 6: Sales Workspace (presentation only) ---------- */
  var SALES_WS = [
    ['overview', 'نظرة عامة'], ['targets', 'التارجت'], ['recommend', 'الترشيح'],
    ['compare', 'المقارنة'], ['calc', 'الحاسبات'], ['help', 'المساعدة'], ['forms', 'النماذج']
  ];
  function salesWsHead(active, title, sub) {
    return '<header class="ws-head"><p class="ws-eyebrow">مساحة المبيعات</p><h1 class="view-title ws-title">' + esc(title) + '</h1>' +
      (sub ? '<p class="ws-sub">' + esc(sub) + '</p>' : '') +
      '<nav class="ws-subnav" aria-label="أدوات مساحة المبيعات">' + SALES_WS.map(function (t) {
        var on = t[0] === active;
        return '<button class="ws-tab' + (on ? ' active' : '') + '" data-ws="' + esc(t[0]) + '"' + (on ? ' aria-current="page"' : '') + '>' + esc(t[1]) + '</button>';
      }).join('') + '</nav></header>';
  }
  function bindSalesWs(el) {
    $all('[data-ws]', el).forEach(function (b) {
      b.onclick = function () {
        var k = b.dataset.ws;
        if (k === 'overview') go('sales-tools');
        else if (k === 'targets') go('target');
        else if (k === 'recommend') { advMode = 'wizard'; go('advisor'); }
        else if (k === 'compare') go('compare');
        else if (k === 'calc') go('calculators');
        else if (k === 'help') go('coach');
        else if (k === 'forms') go('forms');
      };
    });
  }
  function renderSalesTools(el) {
    var mk = monthKey(new Date());
    var main5 = TARGET_CATS.slice(0, 5);
    var behind = main5.filter(function (c) { return pace(mk, c.id).status === 'behind'; });
    var formsN = (state.K.general.forms || []).length;
    var coachN = S.coach() ? (S.coach().scenarios || []).length : 0;
    var cards = [
      ['targets', 'target', 'متابعة التارجت', 'تقدم الشهر لكل فئة، استيراد شيت BSS، وسجل المبيعات.', 'شهر ' + mk + (behind.length ? ' — فئات متأخرة عن المعدل: ' + behind.map(function (c) { return c.label; }).join('، ') : ' — المعدل سليم')],
      ['recommend', 'layers', 'مرشّح الباقات', 'ترشيح خطوة بخطوة حسب احتياج العميل وميزانيته، مع كلام جاهز وردود على الاعتراضات.', ''],
      ['compare', 'compare', 'مقارنة الباقات', 'قارن لحد 4 باقات جنب بعض: السعر والسعة والسرعة وأول دفعة وتكلفة 12 شهر.', compareSet.length ? compareSet.length + ' باقة مختارة للمقارنة دلوقتي' : ''],
      ['calc', 'calc', 'الحاسبات', 'تكلفة التعاقد، مقدّر السعة، شهري مقابل سنوي، ومحوّل الضريبة — كل نتيجة قابلة للنسخ.', ''],
      ['help', 'book', 'مساعدة موظف المبيعات', 'مواقف بيع واعتراضات بعبارات جاهزة، وتدريب تمثيلي مع عميل افتراضي.', coachN ? coachN + ' موقف' : ''],
      ['forms', 'doc', 'النماذج والمستندات', 'نماذج الشركة القابلة للتنزيل مرتبة حسب القسم، مع بحث وفلاتر.', formsN + ' نموذج أساسي' + (cloudFormsCache.length ? ' + ' + cloudFormsCache.length + ' سحابي' : '')]
    ];
    el.innerHTML = salesWsHead('overview', 'مساحة المبيعات', 'كل أدوات البيع في مكان واحد: التارجت، الترشيح، المقارنة، الحاسبات، المساعدة، والنماذج.') +
      '<div class="ws-grid">' + cards.map(function (c) {
        return '<button class="ws-card" data-ws="' + esc(c[0]) + '"><span class="ws-card-ic">' + weIcon(c[1]) + '</span><span class="ws-card-txt"><b>' + esc(c[2]) + '</b><span>' + esc(c[3]) + '</span>' + (c[4] ? '<span class="ws-card-meta">' + esc(c[4]) + '</span>' : '') + '</span></button>';
      }).join('') + '</div>';
    bindSalesWs(el);
  }

  /* ---------- compare ---------- */
  function compareTable(ps) {
    /* label is escaped here; vals are HTML by contract — callers pass esc()'d text, ussd() output, trustPill() output, or numeric-formatter output only */
    function row(label, vals, bestIdx, cls) {
      return '<tr' + (cls ? ' class="' + esc(cls) + '"' : '') + '><th scope="row">' + esc(label) + '</th>' + vals.map(function (v, i) {
        /* round-7: ✓ and its value share one inline-flex line — the mark is never detached */
        return '<td class="' + (i === bestIdx ? 'we-best' : '') + '">' + (i === bestIdx ? '<span class="we-best-wrap"><span class="we-best-mark" aria-hidden="true">✓</span>' + v + '</span>' : v) + '</td>';
      }).join('') + '</tr>';
    }
    function bestOf(arr, dir) { var bi = -1; arr.forEach(function (v, i) { if (v == null || !recOk(ps[i])) return; if (bi === -1 || (dir === 'min' ? v < arr[bi] : v > arr[bi])) bi = i; }); return bi; }
    var prices = ps.map(function (p) { var b = breakdownOf(p); return b ? b.incl : S.priceOf(p); });
    /* "best price" must compare monthly equivalents — an annual price is not comparable to a monthly one head-on */
    var monthlyEq = ps.map(function (p, i) { var v = prices[i]; if (v == null) return null; return p.period === 'annual' ? v / 12 : p.period === 'quarterly' ? v / 3 : v; });
    var quotas = ps.map(function (p) { return S.quotaGB(p); });
    var speeds = ps.map(function (p) { return p.speed_mbps || null; });
    var egps = ps.map(function (p, i) { return S.egpPerGB(p, prices[i]); });
    var firsts = ps.map(function (p) { return pkgFirstInvoice(p); });
    var dues = ps.map(function (p) { return pkgFirstDue(p); });
    var years = ps.map(function (p) { return S.twelveMonth(p); });
    return '<div class="tblwrap cmp-scroll"><table class="tbl we-compare cmp-n' + ps.length + '"><colgroup><col class="cmp-label">' + ps.map(function () { return '<col class="cmp-data">'; }).join('') + '</colgroup><thead><tr><th scope="col"><span class="ws-sr">وجه المقارنة</span></th>' +
      ps.map(function (p) { var sys = S.systemOfPackage(p.id); var _cvs2 = S.validityState ? S.validityState(p) : 'current'; var _vb = _cvs2 === 'expired' ? '<br><span class="badge red">منتهية</span>' : (_cvs2 === 'future' ? '<br><span class="badge amber">مستقبلية</span>' : (_cvs2 === 'withdrawn' ? '<br><span class="badge amber">قيد المراجعة</span>' : '')); return '<th scope="col"><span class="we-cmp-name" data-tkey="pkg:' + esc(p.id) + ':name" data-dtext="1">' + S.effectivePackage(p).name.split(' ').map(function (w) { return '<span class="we-namew">' + esc(w) + '</span>'; }).join(' ') + '</span><br><span class="badge">' + (sys ? dtk('sys:' + sys.id + ':name_ar', sys.name_ar) : '') + '</span>' + _vb + '<br><button class="btn ghost sm" data-rm="' + esc(p.id) + '">إزالة</button> <button class="btn ghost sm" data-detail="' + esc(p.id) + '">التفاصيل</button></th>'; }).join('') + '</tr></thead><tbody>' +
      row(ps.some(function (p) { return !!S.effectivePackage(p).staff50_price_incl; }) ? 'السعر قبل الخصم شامل الضريبة' : 'السعر شامل الضريبة', prices.map(function (v, i) {
        var shown = displayPrice(ps[i]);
        if (shown.value == null) return '<span class="we-cmp-price">' + esc(shown.exclOnly ? 'الشامل غير مسجل' : 'السعر غير مسجل') + '</span>';
        if (shown.value === 0) return '<span class="we-cmp-price">بدون رسوم</span>';
        return '<span class="we-cmp-price we-moneyline' + moneyCls(shown.value) + '" data-nkey="' + esc(priceNKey(ps[i])) + '"' + (shown.derived ? ' data-nderived="vat"' : '') + '>' + money(shown.value) + ' ج</span>' + (ps[i].period === 'annual' ? ' <span class="muted small">(≈ ' + nspan(priceNKey(ps[i]), money(Math.round(monthlyEq[i] * 100) / 100), 'price') + '/شهر)</span>' : ps[i].period === 'quarterly' ? ' <span class="muted small">(≈ ' + nspan(priceNKey(ps[i]), money(Math.round(monthlyEq[i] * 100) / 100), 'price') + '/شهر)</span>' : '') + (shown.derived ? ' <span class="muted small">(محسوب ×1.14)</span>' : '');
      }), bestOf(monthlyEq, 'min')) +
      (ps.some(function (p) { return !!S.effectivePackage(p).staff50_price_incl; }) ? row('بعد خصم الموظفين 50%', ps.map(function (p) { var st = S.effectivePackage(p).staff50_price_incl; return st ? moneyLine(st, 'pkg:' + p.id + ':staff50_price_incl') : (goldNoStaff(p) ? 'يبدأ من باقة 600' : '—'); }), bestOf(ps.map(function (p) { return S.effectivePackage(p).staff50_price_incl || null; }), 'min')) : '') +
      row('السعة', ps.map(function (p) { return S.quotaGB(p) != null ? cmpVal(S.quotaLabel(p), quotaNKey(p)) : '—'; }), bestOf(quotas, 'max')) +
      row('السرعة', ps.map(function (p) { var v = S.effectivePackage(p).speed_mbps; return v ? cmpVal(v + ' ميجا', 'pkg:' + p.id + ':speed_mbps') : '—'; }), bestOf(speeds, 'max')) +
      row('سعر الوحدة', ps.map(function (p) { var u = S.unitPriceLabel(p, S.priceOf(p)); return u ? cmpVal(u, priceNKey(p), 'price') : '—'; }), bestOf(egps, 'min')) +
      row('الدقائق/الوحدات', ps.map(function (p) { return cmpMinutes(p); }), -1) +
      row('أول فاتورة', firsts.map(function (v, i) { return moneyLine(v, priceNKey(ps[i]), 'price'); }), bestOf(firsts, 'min')) +
      row('المستحق عند التعاقد', dues.map(function (v, i) { return moneyLine(v, priceNKey(ps[i]), 'price'); }), bestOf(dues, 'min')) +
      row('تكلفة 12 شهر (بدون التأمين)', years.map(function (v, i) { return moneyLine(v, priceNKey(ps[i]), 'price'); }), bestOf(years, 'min')) +
      row('تكلفة التعاقد', ps.map(function (p) { return moneyLine(S.setupOf(p), 'pkg:' + p.id + ':setup_incl'); }), bestOf(ps.map(function (p) { return S.setupOf(p); }), 'min')) +
      row('حالة التأكيد', ps.map(function (p) { return compareTrustCell(p); }), -1) +
      row('المصدر', ps.map(function (p) {
        var sys = S.systemOfPackage(p.id);
        /* Amr 2026-12-07: the FULL source text, wrapped in the cell — no
           brief token, no dots, nothing hidden in a tooltip */
        var full = fullSourceText(p);
        var link = (sys && sys.official_url) ? '<br><a class="we-touch-link" href="' + safeUrl(sys.official_url) + '" target="_blank" rel="noopener">المصدر الرسمي te.eg</a>' : '';
        return '<span class="we-cmp-src">' + esc(full) + '</span>' + link;
      }), -1) +
      row('الكود', ps.map(function (p) { return p.code ? ussd(p.code, 'pkg:' + p.id + ':code') : '—'; }), -1) +
      row('المزايا', ps.map(function (p) { return (p.features || []).slice(0, 4).map(esc).join('، ') || '—'; }), -1) +
      row('قبل الضريبة (مرجعي)', ps.map(function (p) { var x = S.priceExclOf(p); var e2 = S.effectivePackage(p); return x == null ? '—' : moneyLine(x, 'pkg:' + p.id + ':' + (e2.price_excl != null ? 'price_excl' : 'price_excl_monthly')); }), -1, 'we-cmp-excl') +
      '</tbody></table></div>';
  }
  function renderCompare(el) {
    var ps = compareSet.map(function (id) { return S.getPackage(id); }).filter(Boolean);
    if (ps.length < 2) {
      var suggestions = '';
      if (ps.length === 1) {
        var sys = S.systemOfPackage(ps[0].id);
        if (sys) {
          var sibs = S.visiblePackages(sys).filter(function (p) { return recOk(p) && p.id !== ps[0].id && p.period === ps[0].period; }).slice(0, 6);
          suggestions = '<div class="card"><h2 class="h-sec">اقتراحات من نفس النظام (' + dtk('sys:' + sys.id + ':name_ar', sys.name_ar) + ')</h2><div class="grid cols2">' + sibs.map(function (p) { return pkgCard(p, sys, { showSys: true }); }).join('') + '</div></div>';
        }
      }
      el.innerHTML = salesWsHead('compare', 'مقارنة الباقات', 'قارن لحد 4 باقات جنب بعض — السعر شامل الضريبة، والسعة، والسرعة، وأول دفعة.') + emptyState('اختار باقات للمقارنة من صفحة أي نظام أو من البحث (لحد 4 باقات).') +
        (ps.length === 1 ? '<div class="grid cols2" style="margin-top:12px">' + pkgCard(ps[0], null, { showSys: true }) + '</div>' : '') + suggestions +
        '<div class="actions"><button class="btn" id="cmpBrowse">تصفح الأنظمة</button></div>';
      bindPkgCards(el);
      bindSalesWs(el);
      $('#cmpBrowse').onclick = function () { go('systems'); };
      return;
    }
    var prices = ps.map(function (p) { var b = breakdownOf(p); return b ? b.incl : S.priceOf(p); });
    var quotas = ps.map(function (p) { return S.quotaGB(p); });
    var speeds = ps.map(function (p) { return p.speed_mbps || null; });
    var firsts = ps.map(function (p) { return S.firstPayment(p); });
    var mixedPeriods = ps.some(function (p) { return p.period !== ps[0].period; });
    el.innerHTML = salesWsHead('compare', 'مقارنة الباقات', 'قارن لحد 4 باقات جنب بعض — السعر شامل الضريبة، والسعة، والسرعة، وأول دفعة.') + (mixedPeriods ? '<div class="alert warn">⚠️ المقارنة فيها فترات دفع مختلفة (شهري/سنوي) — تمييز «الأفضل» في صف السعر محسوب على المكافئ الشهري، وراجع صف «تكلفة 12 شهر» للحكم النهائي.</div>' : '') +
      '<div class="card cmp-card">' + compareTable(ps) + '<div class="actions"><button class="btn secondary sm" id="cmpCopy">📋 انسخ المقارنة</button><button class="btn ghost sm" id="cmpBack">تصفح الأنظمة</button></div></div>';
    bindSalesWs(el);
    $all('[data-rm]').forEach(function (b) { b.onclick = function () { compareSet = compareSet.filter(function (x) { return x !== b.dataset.rm; }); renderCompare(el); }; });
    $all('[data-detail]').forEach(function (b) { b.onclick = function () { openDetail(b.dataset.detail); }; });
    $('#cmpBack').onclick = function () { go('systems'); };
    $('#cmpCopy').onclick = function () {
      var L = ['⚖️ مقارنة باقات WE'];
      ps.forEach(function (p, i) { var sys = S.systemOfPackage(p.id); L.push('• ' + S.effectivePackage(p).name + ' (' + (sys ? sys.name_ar : '') + '): ' + S.fmtMoney(prices[i]) + ' ج' + (p.period === 'annual' ? ' سنويًا' : p.period === 'quarterly' ? ' كل 3 شهور' : ' شهريًا') + (quotas[i] != null ? ' — ' + S.quotaLabel(p) : '') + (speeds[i] ? ' — ' + speeds[i] + ' ميجا' : '') + ' — أول فاتورة ' + S.fmtMoney(firsts[i]) + ' ج — المستحق عند التعاقد ' + S.fmtMoney(pkgFirstDue(p)) + ' ج' + (recOk(p) ? '' : ' — غير قابلة للترشيح حاليًا') + ' — ' + (S.sourceLine ? S.sourceLine(p, sys) : '')); });
      L.push(S.SOURCE_NOTE);
      copyText(L.join('\n'), 'اتنسخت المقارنة ✅');
    };
  }


  /* ---------- sales coach ---------- */
  var coachCat = 'all', coachQ = '', coachOpen = null;
  function coachGuardApp(txt) {
    var t = String(txt || '');
    t = t.replace(/171\s*جنيه/g, function (m) { var sp = S.getSystem && S.getSystem('we-space'); var ok = sp && S.visiblePackages(sp).some(function (p) { return recOk(p) && Math.abs(((breakdownOf(p) ? breakdownOf(p).incl : S.priceOf(p)) || 0) - 171) < 0.01; }); return ok ? m : 'سعر تاريخي للمراجعة من السيستم الحي'; });
    return t;
  }
  function coachTip() {
    var co = S.coach(); if (!co || !co.daily_tips || !co.daily_tips.length) return { text: '', idx: 0 };
    var d = new Date(); var idx = (d.getFullYear() * 372 + (d.getMonth() + 1) * 31 + d.getDate()) % co.daily_tips.length;
    return { text: coachGuardApp(co.daily_tips[idx]), idx: idx };
  }
  function renderCoach(el) {
    var co = S.coach();
    if (!co) { el.innerHTML = '<div class="card"><p>⏳ جارٍ تحميل مساعدة موظف المبيعات…</p></div>'; return; }
    var list = (co.scenarios || []).filter(function (sc) {
      if (coachCat !== 'all' && sc.cat !== coachCat) return false;
      if (coachQ) { var t = (sc.title + ' ' + sc.signs + ' ' + sc.steps.join(' ')).toLowerCase(); if (t.indexOf(coachQ.toLowerCase()) === -1) return false; }
      return true;
    });
    var h = salesWsHead('help', '🎓 مساعدة موظف المبيعات', 'مواقف بيع واعتراضات مرتبة حسب النوع، بعبارات جاهزة وتدريب تمثيلي.') +
      '<div class="card coach-hero"><h2 class="h-sec">💡 نصيحة اليوم</h2><p>' + dtk('coach:tip:' + coachTip().idx, coachTip().text) + '</p>' +
      '<div class="actions"><button class="btn sm" id="coachRoleplay">🎭 اتدرب مع عميل افتراضي</button><button class="btn secondary sm" id="coachAsk">💬 اسأل المساعد عن موقف</button></div></div>' +
      '<div class="card"><span class="we-clearwrap"><input id="coachSearch" placeholder="ابحث في المواقف… مثال: عصبي، بتخلص، غالية" value="' + esc(coachQ) + '" autocomplete="off">' +
      '<button type="button" class="we-clear" id="coachClear" aria-label="مسح البحث" style="display:' + (coachQ ? '' : 'none') + '">×</button></span>' +
      '<div class="chips" role="group" aria-label="تصنيف المواقف" style="margin-top:10px"><button class="chip' + (coachCat === 'all' ? ' sel' : '') + '" data-ccat="all" aria-pressed="' + (coachCat === 'all' ? 'true' : 'false') + '">الكل</button>' +
      (co.categories || []).map(function (c) { var on = coachCat === c.id; return '<button class="chip' + (on ? ' sel' : '') + '" data-ccat="' + esc(c.id) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(c.icon) + ' ' + dtk('coach:cat:' + c.id + ':name', c.name || c.label || c.id) + '</button>'; }).join('') + '</div></div>';
    function coachCard(sc) {
      var open = coachOpen === sc.id;
      var body = '';
      if (open) {
        body = '<div class="coach-body">' +
          '<p class="muted"><b>علامات الموقف:</b> ' + dtk('coach:' + sc.id + ':signs', sc.signs) + '</p>' +
          '<p><b>🎯 الهدف:</b> ' + dtk('coach:' + sc.id + ':goal', sc.goal) + '</p>' +
          '<h4>اعمل كده خطوة خطوة</h4><ol class="coach-steps">' + sc.steps.map(function (s, i) { return '<li>' + dtk('coach:' + sc.id + ':step:' + i, s) + '</li>'; }).join('') + '</ol>' +
          '<h4>عبارات جاهزة تقولها</h4>' + sc.say.map(function (s, i) { return '<div class="coach-say">' + dtk('coach:' + sc.id + ':say:' + i, coachGuardApp(s)) + ' <button class="btn ghost sm" data-copysay="' + esc(coachGuardApp(s)) + '" aria-label="نسخ العبارة">📋</button></div>'; }).join('') +
          '<h4>تجنب</h4>' + sc.avoid.map(function (s, i) { return '<div class="coach-avoid">✖ ' + dtk('coach:' + sc.id + ':avoid:' + i, s) + '</div>'; }).join('') +
          '<div class="actions"><button class="btn sm" data-roleplay="' + esc(sc.id) + '">🎭 اتدرب على الموقف ده</button>' +
          (sc.packages && sc.packages.length ? sc.packages.map(function (pid) { var sys = S.getSystem(pid); return sys ? '<button class="btn secondary sm" data-sys="' + esc(pid) + '">' + dtk('sys:' + sys.id + ':name_ar', sys.name_ar) + '</button>' : ''; }).join('') : '') + '</div>' +
          '<p class="muted small">المصدر: ' + dtk('coach:' + sc.id + ':source', sc.source) + ' — أي رقم سوقي/تاريخي لا يُعرض كعرض حالي إلا لو طابق باقة حالية قابلة للترشيح في قاعدة المعرفة.</p></div>';
      }
      return '<div class="card coach-card"><div class="coach-head" data-coachopen="' + esc(sc.id) + '" role="button" tabindex="0" aria-expanded="' + (open ? 'true' : 'false') + '"><span class="coach-ic">' + esc(sc.icon) + '</span><div><h3>' + dtk('coach:' + sc.id + ':title', sc.title) + '</h3><p class="muted small">' + dtk("coach:" + sc.id + ":goal", sc.goal) + '</p></div><span class="coach-arrow">' + (open ? '▲' : '▼') + '</span></div>' + body + '</div>';
    }
    var coachCats = co.categories || [];
    var coachGrouped = coachCats.map(function (c) {
      var sub = list.filter(function (sc) { return sc.cat === c.id; });
      if (!sub.length) return '';
      return '<h2 class="coach-cat-head">' + esc(c.icon || '') + ' ' + dtk('coach:cat:' + c.id + ':name', c.name || c.label || c.id) + ' <span class="coach-cat-n">(' + esc(sub.length) + ')</span></h2>' + sub.map(coachCard).join('');
    }).join('');
    var coachUncat = list.filter(function (sc) { return !coachCats.some(function (c) { return c.id === sc.cat; }); });
    if (coachUncat.length) coachGrouped += '<h2 class="coach-cat-head">مواقف أخرى <span class="coach-cat-n">(' + esc(coachUncat.length) + ')</span></h2>' + coachUncat.map(coachCard).join('');
    h += '<p class="muted small coach-count" role="status">' + esc(list.length) + ' موقف معروض' + (coachCat !== 'all' || coachQ ? ' بعد البحث والفلترة' : '') + '</p>' +
      (coachGrouped || '<div class="card"><p class="muted">مفيش مواقف مطابقة لبحثك — جرّب كلمة تانية أو اختر «الكل».</p></div>');
    if (co.books && co.books.length) h += '<div class="card"><h2 class="h-sec">📚 كتب هتفرق معاك كبائع</h2>' + co.books.map(function (b, bi) { return '<div class="kv"><span><b>' + dtk('coach:book:' + bi + ':title', b.title) + '</b><br><span class="muted small">' + dtk('coach:book:' + bi + ':lesson', b.lesson) + '</span></span><b>' + esc(b.order) + '</b></div>'; }).join('') + '</div>';
    h += '<div class="card"><h2 class="h-sec">📚 مصادر الدليل</h2><p class="muted">الدليل مبني على أساليب بيع احترافية مجربة (البيع الاستشاري، SPIN، خفض التصعيد، استرداد الخدمة) ومتكيف مع السوق المصري وسلوك العميل المصري. كل موقف مذكور مصدره تحته.</p></div>';
    el.innerHTML = h;
    bindSalesWs(el);
    $('#coachSearch').addEventListener('input', function (e) { coachQ = e.target.value; var pos = e.target.selectionStart; keepScroll(function () { renderCoach(el); }); var inp = $('#coachSearch'); inp.focus(); inp.setSelectionRange(pos, pos); });
    var ccl = $('#coachClear'); if (ccl) ccl.onclick = function () { coachQ = ''; keepScroll(function () { renderCoach(el); }); var inp = $('#coachSearch'); if (inp) inp.focus(); };
    $all('[data-ccat]').forEach(function (b) { b.onclick = function () { coachCat = b.dataset.ccat; renderCoach(el); var nb = $('[data-ccat="' + b.dataset.ccat + '"]', el); if (nb) nb.focus(); }; });
    $all('[data-coachopen]').forEach(function (b) {
      b.onclick = function () { coachOpen = coachOpen === b.dataset.coachopen ? null : b.dataset.coachopen; renderCoach(el); var nh = $('[data-coachopen="' + b.dataset.coachopen + '"]', el); if (nh) nh.focus(); };
      b.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); b.onclick(); } };
    });
    $all('[data-copysay]').forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); copyText(b.dataset.copysay, 'اتنسخت العبارة ✅'); }; });
    $all('[data-roleplay]').forEach(function (b) { b.onclick = function () { startRoleplay(b.dataset.roleplay); }; });
    bindSysCards(el);
    $('#coachRoleplay').onclick = function () { startRoleplay(null); };
    $('#coachAsk').onclick = function () { go('advisor'); setTimeout(function () { sendChat('مساعدة موظف المبيعات'); }, 60); };
  }
  function setVvh() {
    var h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    document.documentElement.style.setProperty('--vvh', h + 'px');
  }
  /* live P3: one scroll pin that survives late layout (fonts, action
     rows) — immediate + double-rAF + settle timeout, so the newest
     bubble INCLUDING its «إجابة غلط؟» action row ends fully visible */
  function scrollChatBottom() {
    var b = $('#chatBox'); if (!b) return;
    b.scrollTop = b.scrollHeight;
    requestAnimationFrame(function () { requestAnimationFrame(function () { b.scrollTop = b.scrollHeight; }); });
    setTimeout(function () { var b2 = $('#chatBox'); if (b2) b2.scrollTop = b2.scrollHeight; }, 160);
  }
  function syncVvh() {
    setVvh();
    scrollChatBottom();
  }
  /* resize (keyboard open/close) pins chat to bottom; visualViewport scroll (pan/pinch) must not fight the user's own scrolling */
  if (window.visualViewport) { window.visualViewport.addEventListener('resize', syncVvh); window.visualViewport.addEventListener('scroll', setVvh); }
  window.addEventListener('resize', syncVvh);
  syncVvh();
  var roleplay = null;
  function startRoleplay(scenarioId) {
    go('advisor');
    setTimeout(function () { sendChat('__roleplay' + (scenarioId ? ':' + scenarioId : '')); }, 80);
  }

  /* ---------- advisor: chat + wizard ---------- */
  function renderAdvisor(el) {
    /* keep immersive chat-mode in sync even when switching chat<->wizard without a full render() */
    document.body.classList.toggle('chat-mode', !!session && advMode === 'chat');
    if (advMode === 'wizard') { renderAdvisorWizard(el); return; }
    renderChat(el);
  }
  function saveChat() { S.LS.set('chat', chatMsgs.slice(-60)); }
  /* Phase 5 (AI Workspace, presentation only): bubble chrome — robot/persona
     avatar, sender name, timestamp (new messages only; stored messages from
     before Phase 5 have no ts and render without one), copy-answer action,
     and a retry action on the existing catch-error bubble. Answer html
     (m.html) is rendered verbatim; nothing here reads or rewrites it. */
  function chatTime(ts) {
    if (!ts) return '';
    var d = new Date(ts); if (isNaN(d.getTime())) return '';
    var p = function (n) { return String(n).padStart(2, '0'); };
    return '<time class="msg-time" datetime="' + d.toISOString() + '">' + p(d.getHours()) + ':' + p(d.getMinutes()) + '</time>';
  }
  /* Phase 7 (AI Error & Feedback Center): «إجابة غلط؟» on real assistant
     answers (not roleplay personas, not error bubbles). The report goes
     to the server queue for admin review — it never edits data by itself,
     and the form warns against customer data. */
  var FB_CLASSES = [['wrong-price', 'سعر غلط'], ['wrong-category', 'فئة غلط'], ['missing-info', 'معلومة ناقصة'], ['bad-phrasing', 'صياغة وحشة'], ['other', 'حاجة تانية']];
  var fbOpenId = null;
  function fbFormHtml(m) {
    /* D6: visible labels are programmatically tied to their controls
       (for/id); aria-labels stay consistent with the visible text */
    var cid = 'fbClass-' + m._id, nid = 'fbNote-' + m._id;
    return '<div class="fb-form" data-fbform="' + esc(m._id) + '">' +
      '<label class="fb-label" for="' + esc(cid) + '">إيه المشكلة في الإجابة دي؟</label>' +
      '<select class="fb-class" id="' + esc(cid) + '" aria-label="نوع المشكلة">' + FB_CLASSES.map(function (c) { return '<option value="' + c[0] + '">' + c[1] + '</option>'; }).join('') + '</select>' +
      '<label class="fb-label" for="' + esc(nid) + '">ملحوظة اختيارية</label>' +
      '<textarea class="fb-note" id="' + esc(nid) + '" rows="2" maxlength="500" aria-label="ملحوظة اختيارية" placeholder="ملحوظة اختيارية — من غير أي بيانات عملاء (لا أرقام موبايل ولا أسماء)"></textarea>' +
      '<div class="fb-actions"><button class="btn sm" data-fbsend="' + esc(m._id) + '">ابعت البلاغ</button><button class="btn ghost sm" data-fbcancel="' + esc(m._id) + '">إلغاء</button></div>' +
      '<p class="muted small">البلاغ بيروح لمراجعة الأدمن وبيتحول لحالة اختبار دائمة لو العيب مؤكد — مش بيغير أي سعر لوحده.</p></div>';
  }
  /* D5+D7: cancel (button or Escape) re-renders the chat and puts
     focus back on the originating «إجابة غلط؟» button */
  function cancelFeedback(id) {
    fbOpenId = null;
    var bx = $('#chatBox'); if (!bx) return;
    var st = bx.scrollTop; bx.innerHTML = chatMsgs.map(chatBubble).join(''); bx.scrollTop = st; bindChatActions(bx);
    var btn = bx.querySelector('[data-fb="' + id + '"]'); if (btn) btn.focus();
  }
  function chatBubble(m) {
    var isBot = m.role === 'bot';
    var persona = isBot && /^\s*🎭/.test(String(m.html || ''));
    var av = isBot ? '<div class="msg-av' + (persona ? ' persona-av' : '') + '" aria-hidden="true">' + weIcon(persona ? 'user' : 'robot') + '</div>' : '';
    var name = isBot ? '<div class="msg-name">' + (persona ? 'عميل افتراضي — تدريب' : 'المساعد الذكي') + '</div>' : '';
    var canFb = isBot && !persona && !m.err && m._fbq;
    var fbBtn = !canFb ? '' : (m._fb === 'sent'
      ? '<span class="fb-sent" tabindex="-1">اتسجل البلاغ ✅</span>'
      : '<button class="msg-fb" data-fb="' + esc(m._id) + '" aria-label="الإبلاغ عن إجابة غلط">' + weIcon('flag') + 'إجابة غلط؟</button>');
    var foot = '<div class="msg-foot">' + chatTime(m.ts) +
      (isBot ? '<button class="msg-copy" data-copy-answer="1" aria-label="نسخ الإجابة">' + weIcon('copy') + 'نسخ الإجابة</button>' : '') +
      fbBtn +
      (m.err && m._q ? '<button class="msg-retry" data-retry="' + esc(m._q) + '">' + weIcon('refresh') + 'حاول تاني</button>' : '') +
      '</div>';
    var fbForm = (canFb && fbOpenId === m._id && m._fb !== 'sent') ? fbFormHtml(m) : '';
    return '<div class="msg we-msg ' + esc(m.role) + (persona ? ' persona' : '') + (m.err ? ' is-error' : '') + '">' + av + '<div class="msg-main">' + name + '<div class="msg-body">' + m.html + '</div>' + foot + fbForm + '</div></div>';
  }
  function logAiEvent(type, q) {
    try {
      fetch('api/feedback', { method: 'POST', headers: apiHeaders(), body: JSON.stringify({ op: 'event', type: type, question: String(q || '').slice(0, 500) }) }).catch(function () {});
    } catch (e) { /* event logging must never break the chat */ }
  }
  function plainTextOf(html) {
    var d = document.createElement('div');
    d.innerHTML = String(html || '');
    return (d.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 1200);
  }
  function sendFeedback(btn) {
    var id = btn.dataset.fbsend;
    var form = btn.closest ? btn.closest('[data-fbform]') : null;
    var m = chatMsgs.find(function (x) { return x._id === id; });
    if (!m || !form) return;
    var cls = form.querySelector('.fb-class');
    var note = form.querySelector('.fb-note');
    btn.disabled = true;
    /* Phase ط: attach the answer trace snapshot (structured query +
       locked selection + opaque request id) so the admin sees what
       the assistant actually retrieved and chose. The server
       sanitizes it and recomputes retrieval — nothing here is trusted. */
    var fbTrace = null;
    try {
      var qo = null;
      try { qo = window.WEChat && WEChat._analyzeQuery ? WEChat._analyzeQuery(m._fbq, chatCtx) : null; } catch (e) {}
      var selIds = (m._sel && m._sel.productIds) || (chatCtx && chatCtx.lastPackages) || [];
      fbTrace = {
        query_object: qo ? { intent: qo.intent, service_line: qo.service_line, category: qo.category, payment_type: qo.payment_type, system_id: qo.system_id, product_id: qo.product_id, operation: qo.operation, metric: qo.comparison_metric, customer_type: qo.customer_type } : null,
        selection_trace: { pool_size: null, selected_ids: selIds.slice(0, 10), system_id: (m._sel && m._sel.systemId) || (chatCtx && chatCtx.lastSystem) || null, metric: (chatCtx && chatCtx.state && chatCtx.state.metric) || null, checks: [{ name: 'deterministic_lock', ok: !!m._det, detail: m._det ? 'الاختيار مقفول من محرك القواعد' : 'إجابة غير مقفولة حتميًا' }], verdict: m._det ? 'pass' : null },
        request_trace_id: m._reqId || null,
        build_stamp: (S.state && S.state.feBuild) || null,
        cache_source: 'unknown'
      };
    } catch (e) { fbTrace = null; }
    fetch('api/feedback', {
      method: 'POST', headers: apiHeaders(),
      body: JSON.stringify({ op: 'submit', question: m._fbq, answer_excerpt: plainTextOf(m.html), class_hint: cls ? cls.value : 'other', note: note ? note.value : '', trace: fbTrace })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.ok) {
        m._fb = 'sent'; fbOpenId = null; saveChat();
        toast(j.duplicate ? 'البلاغ ده متسجل قبل كده ✅' : 'اتسجل البلاغ ✅ هيتراجع في مركز أخطاء المساعد');
        var b = $('#chatBox'); if (b) { var st = b.scrollTop; b.innerHTML = chatMsgs.map(chatBubble).join(''); b.scrollTop = st; bindChatActions(b); var sent = b.querySelector('.fb-sent'); if (sent) sent.focus(); }
      } else {
        btn.disabled = false;
        toast((j && j.error) || 'تعذر تسجيل البلاغ — حاول تاني');
      }
    }).catch(function () { btn.disabled = false; toast('تعذر تسجيل البلاغ (اتصال) — حاول تاني'); });
  }
  function chatTypingHtml(persona) {
    return '<div class="msg we-msg bot is-typing' + (persona ? ' persona' : '') + '" role="status"><div class="msg-av' + (persona ? ' persona-av' : '') + '" aria-hidden="true">' + weIcon(persona ? 'user' : 'robot') + '</div><div class="msg-main"><div class="msg-name">' + (persona ? 'عميل افتراضي — تدريب' : 'المساعد الذكي') + '</div><div class="msg-body ai-typing-body"><span class="ai-thinking">' + (persona ? 'العميل بيرد…' : 'جارٍ التفكير…') + '</span><span class="typing" aria-hidden="true"><i></i><i></i><i></i></span></div></div></div>';
  }
  /* Context label reads chatCtx (lastSystem/lastPackages) read-only; the
     section stays hidden until the engine actually sets a system/package. */
  function updateChatPanel() {
    var sec = $('#chatCtxSec'); if (!sec) return;
    var sys = (chatCtx && chatCtx.lastSystem) ? S.getSystem(chatCtx.lastSystem) : null;
    var pkg = null;
    if (chatCtx && chatCtx.lastPackages && chatCtx.lastPackages.length) { try { pkg = S.getPackage(chatCtx.lastPackages[0]); } catch (e) { pkg = null; } }
    if (!sys && !pkg) { sec.style.display = 'none'; return; }
    sec.style.display = '';
    var sr = $('#chatCtxSysRow'), sn = $('#chatCtxName');
    if (sr) sr.style.display = sys ? '' : 'none';
    if (sn && sys) sn.textContent = sys.name_ar;
    var pr = $('#chatCtxPkgRow'), pv = $('#chatCtxPkg');
    if (pr) pr.style.display = pkg ? '' : 'none';
    if (pv && pkg) pv.textContent = S.effectivePackage(pkg).name;
  }
  function copyAnswerText(btn) {
    var n = btn;
    while (n && !(n.className && (' ' + n.className + ' ').indexOf(' msg ') !== -1)) n = n.parentNode;
    var body = n && n.querySelector ? n.querySelector('.msg-body') : null;
    if (!body || !body.cloneNode) return;
    var clone = body.cloneNode(true);
    clone.querySelectorAll('button').forEach(function (b) { b.remove(); });
    clone.querySelectorAll('br').forEach(function (br) { br.replaceWith(document.createTextNode('\n')); });
    clone.querySelectorAll('div,p,li,tr,h1,h2,h3,h4').forEach(function (el) { el.appendChild(document.createTextNode('\n')); });
    var txt = clone.textContent.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    if (txt) copyText(txt, 'اتنسخت الإجابة ✅');
  }
  function renderChat(el) {
    if (!chatMsgs.length) {
      chatMsgs.push({ role: 'bot', html: 'أهلًا بيك 👋 أنا المساعد الذكي، اسألني عن أي سعر أو باقة أو كود أو إجراء وهرد عليك على طول من بيانات الأنظمة. جرّب: «سعر WE Gold 600» أو «أرخص باقة إنترنت للبيت».', ts: Date.now() });
      saveChat();
    }
    /* Phase 5 AI Workspace layout (presentation only): conversation column +
       desktop context panel (mirrored suggested questions, quick actions,
       ctx label from chatCtx, honest local-history note). Same ids and
       handlers as before; panel buttons reuse the same actions. */
    el.innerHTML = '<h1 class="view-title">💬 المساعد الذكي</h1>' +
      '<div class="ai-workspace">' +
      '<section class="card chat-card ai-main" aria-label="مساحة عمل المساعد الذكي">' +
      '<div class="chat-head"><div class="chat-head-id"><span class="chat-head-av" aria-hidden="true">' + weIcon('robot') + '</span><div class="chat-head-txt"><span class="chat-head-t">المساعد الذكي</span><span class="chat-head-sub">إجابات من بيانات الشركة الرسمية المدققة — كل إجابة بتوضح مصدرها</span></div></div><span class="chat-head-btns"><button class="btn ghost sm" id="chatHome" title="الرجوع للرئيسية" aria-label="الرجوع للرئيسية">' + weIcon('home') + '</button><button class="btn ghost sm" id="chatCoach" title="مساعدة المبيعات" aria-label="مساعدة المبيعات">' + weIcon('star') + '</button><button class="btn ghost sm" id="chatWizard" title="ترشيح خطوة بخطوة" aria-label="ترشيح خطوة بخطوة">' + weIcon('layers') + '</button><button class="btn ghost sm" id="chatClear" title="محادثة جديدة" aria-label="محادثة جديدة">' + weIcon('trash') + '</button></span></div>' +
      '<div id="chatBox" class="chat-box" role="log" aria-live="polite" aria-label="المحادثة مع المساعد الذكي">' + chatMsgs.map(chatBubble).join('') + '</div>' +
      '<div id="chatChips" class="chips ai-chips" aria-label="أسئلة مقترحة"></div>' +
      '<div class="chat-inputwrap"><div id="chatSuggest" class="suggest-box" style="display:none"></div>' +
      '<div class="chat-inputrow"><input id="chatInput" aria-label="اسأل المساعد الذكي" placeholder="اسألني عن سعر، باقة، كود، أوراق، تارجت…" autocomplete="off"><button class="btn" id="chatSend">' + weIcon('send') + 'ابعت</button></div>' +
      '<p class="chat-hint">المحادثة محفوظة على جهازك بس (آخر 60 رسالة) — أكّد السعر من BSS قبل البيع.</p></div></section>' +
      '<aside class="ai-panel" aria-label="سياق المحادثة وإجراءات سريعة">' +
      '<div class="ai-panel-sec"><h2>أسئلة مقترحة</h2><div id="chatPanelChips" class="ai-panel-chips"></div></div>' +
      '<div class="ai-panel-sec"><h2>إجراءات سريعة</h2><div class="ai-panel-actions">' +
      '<button class="ai-panel-action" id="chatWizardP">' + weIcon('layers') + 'معالج الأسئلة — ترشيح خطوة بخطوة</button>' +
      '<button class="ai-panel-action" id="chatCoachP">' + weIcon('star') + 'مساعدة المبيعات — مواقف وعبارات جاهزة</button>' +
      '<button class="ai-panel-action" id="chatClearP">' + weIcon('trash') + 'محادثة جديدة</button></div></div>' +
      '<div class="ai-panel-sec" id="chatCtxSec" style="display:none"><h2>سياق المحادثة</h2>' +
      '<p class="ai-ctx-row" id="chatCtxSysRow">آخر نظام: <b class="ai-ctx-name" id="chatCtxName"></b></p>' +
      '<p class="ai-ctx-row" id="chatCtxPkgRow" style="display:none">آخر باقة: <b class="ai-ctx-pkg" id="chatCtxPkg"></b></p></div>' +
      '<div class="ai-panel-sec"><h2>مصادر الإجابات</h2><p>الإجابات مبنية على بيانات الشركة الرسمية المدققة، وكل إجابة بتوضح مصدرها وحالة تأكيدها. لو المعلومة مش موجودة في المصادر المتاحة، المساعد بيقول كده بصراحة بدل ما يخترع إجابة.</p><p class="ai-panel-note">المحادثة محفوظة على جهازك (آخر 60 رسالة) — مفيش سجل محفوظ على الخادم.</p></div>' +
      '</aside></div>';
    var box = $('#chatBox'); box.scrollTop = box.scrollHeight;
    bindChatActions(el);
    renderChatChips(null);
    updateChatPanel();
    var openWizard = function () { advMode = 'wizard'; renderAdvisor(el); };
    $('#chatWizard').onclick = openWizard;
    var wp = $('#chatWizardP'); if (wp) wp.onclick = openWizard;
    var cc = $('#chatCoach'); if (cc) cc.onclick = function () { go('coach'); };
    var cp = $('#chatCoachP'); if (cp) cp.onclick = function () { go('coach'); };
    var ch = $('#chatHome'); if (ch) ch.onclick = function () { go('dashboard'); };
    var hb = $('#homeBtn'); if (hb) hb.onclick = function () { go('dashboard'); };
    var lb = $('#logoBtn'); if (lb) lb.onclick = function () { go('dashboard'); };
    var doClear = function () {
      confirmModal('بدء محادثة جديدة؟ المحادثة الحالية هتتمسح.', { title: 'محادثة جديدة', okLabel: 'ابدأ من جديد', danger: true }).then(function (ok) {
        if (!ok) return;
        chatMsgs = []; chatCtx = {}; roleplay = null; saveChat(); renderChat(el);
      });
    };
    $('#chatClear').onclick = doClear;
    var clp = $('#chatClearP'); if (clp) clp.onclick = doClear;
    $('#chatSend').onclick = function () { sendChat($('#chatInput').value); };
    var inp = $('#chatInput');
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { hideSuggest('#chatSuggest'); sendChat(inp.value); }
      if (e.key === 'Escape') hideSuggest('#chatSuggest');
    });
    inp.addEventListener('input', function () { showSuggest('#chatSuggest', inp.value, function (s) { hideSuggest('#chatSuggest'); sendChat(s.send); }); });
    setTimeout(function () { inp.focus(); }, 50);
  }
  function renderChatChips(chips) {
    var def = [{ label: '💰 أرخص إنترنت بيت', send: 'أرخص باقة إنترنت للبيت' }, { label: '⭐ أسعار Gold', send: 'جولد 890 مع سوبر 400 بكام' }, { label: '🎯 التارجت', send: 'فاضلي كام في التارجت' }, { label: '🧭 رشحلي باقة', send: 'رشحلي باقة' }, { label: '📟 أكواد', send: 'كود الاستعلام عن الرصيد' }, { label: '🎓 مساعدة المبيعات', send: 'مساعدة موظف المبيعات' }, { label: '🎭 تدريب تمثيلي', send: '__roleplay' }];
    var list = (chips && chips.length) ? chips : def;
    var html = list.map(function (x) { return '<button class="chip" data-chat-send="' + esc(x.send) + '">' + esc(x.label) + '</button>'; }).join('');
    var c = $('#chatChips'); if (c) { c.innerHTML = html; bindChatActions(c); }
    var p = $('#chatPanelChips'); if (p) { p.innerHTML = html; bindChatActions(p); }
  }

  function rpPush(html, role) { chatMsgs.push({ role: role || 'bot', html: html, ts: Date.now() }); saveChat(); var b = $('#chatBox'); if (b) { b.innerHTML = chatMsgs.map(chatBubble).join(''); b.scrollTop = b.scrollHeight; bindChatActions(b); } }
  function rpTyping(on) {
    var b = $('#chatBox'); if (!b) return;
    b.innerHTML = chatMsgs.map(chatBubble).join('') + (on ? chatTypingHtml(true) : '');
    b.scrollTop = b.scrollHeight;
    if (!on) bindChatActions(b);
  }
  function handleRoleplay(text) {
    var inp = $('#chatInput'); if (inp) inp.value = '';
    if (text === '__roleplay-exit') {
      roleplay = null;
      rpPush('🎭 خلص التدريب. أحسنت! تقدر تراجع عبارات الموقف من <b>🎓 مساعدة موظف المبيعات</b> أو تبدأ تدريب جديد.');
      renderChatChips(null); return;
    }
    if (text.indexOf('__roleplay-persona:') === 0) {
      var pid = text.split(':')[1];
      var co = S.coach(); var persona = co && (co.roleplay_personas || []).find(function (p) { return p.id === pid; });
      roleplay = { persona: persona || { id: pid, name: pid, desc: '' }, history: [] };
      rpPush('🎭 بدأ التدريب: أنا دلوقتي <b>' + esc(roleplay.persona.name) + '</b> (' + esc(roleplay.persona.desc) + '). اتعامل معايا كأنك في الفرع، وهقولك ملاحظة مدرب بعد كل رد. للخروج اكتب «انهاء التدريب».');
      rpTurn('');
      return;
    }
    if (text.indexOf('__roleplay') === 0) {
      var sid = text.split(':')[1];
      var co2 = S.coach();
      if (sid && co2) {
        var sc = (co2.scenarios || []).find(function (x) { return x.id === sid; });
        var map = { 'angry-customer': 'angry', 'complaint-service': 'angry', 'quota-runs-out': 'quota', 'price-objection': 'price', 'competitor': 'price', 'family-decision': 'family', 'closing': 'family', 'needs-discovery': 'family' };
        var pid2 = map[sid] || 'angry';
        handleRoleplay('__roleplay-persona:' + pid2);
        return;
      }
      var personas = (co2 && co2.roleplay_personas) || [];
      rpPush('🎭 <b>التدريب التمثيلي</b> — اختار العميل اللي هتتدرب عليه:');
      renderChatChips(personas.map(function (p) { return { label: '🎭 ' + p.name, send: '__roleplay-persona:' + p.id }; }).concat([{ label: '🎓 كل المواقف', send: 'مساعدة موظف المبيعات' }]));
      return;
    }
    if (roleplay) {
      if (/انهاء التدريب|إنهاء التدريب|اخرج|خلاص كده/.test(text)) { handleRoleplay('__roleplay-exit'); return; }
      chatMsgs.push({ role: 'user', html: esc(text), ts: Date.now() }); saveChat(); rpTyping(true);
      roleplay.history.push({ role: 'employee', text: text });
      rpTurn(text);
    }
  }
  var RP_SCRIPTS = {
    angry: ['أنا بقالي ساعة واقف ومحدش عبرني! النت فاصل من يومين والراوتر لمبته حمرا، هيفضل كده كتير؟', 'طيب والحل؟ أنا شغلي كله واقف بسببكم.', 'تمام، بس لو ما اتحلتش النهاردة هعمل شكوى رسمية.'],
    quota: ['الباقة بتخلص في أسبوعين بس! إحنا بنستخدم عادي والله.', 'يعني المشكلة من استخدامنا؟ إحنا بنتفرج على فيديوهات بس.', 'طيب إيه الباقة اللي تكفينا الشهر كله؟'],
    price: ['الأسعار غالية قوي، كل شهر بتزيد!', 'المنافسين عندهم عروض أرخص، ليه أفضّل معاكم؟', 'لو في باقة بنفس السعر وسعة أكبر هفكر.'],
    family: ['أنا عايز نت للبيت بس خايف من التكلفة، الأولاد بيذاكروا وبنتفرج على مسلسلات.', 'الفاتورة هتبقى كام بالظبط كل شهر؟ مش عايز مفاجآت.', 'طيب لو الباقة خلصت قبل الشهر ما يخلص؟'],
    'quota-theft': ['إنتوا بتسرقوا الجيجات! الباقة بتخلص وأنا ما استخدمتش حاجة.', 'كل الناس بتقول كده، أنا مش لوحدي.', 'طيب وريني استهلاكي راح فين بالظبط.'],
    'bill-shock': ['الفاتورة جت ضعف الشهر اللي فات! إيه اللي حصل؟', 'أنا ما اشتركتش في حاجة جديدة.', 'عايز أعرف كل جنيه راح فين، وإزاي ما تتكررش.']
  };
  function rpScripted(employeeText) {
    if (!roleplay) return;
    var pid = (roleplay.persona && roleplay.persona.id) || 'family';
    var lines = RP_SCRIPTS[pid] || RP_SCRIPTS.family;
    var turn = roleplay.history.filter(function (h) { return h.role === 'customer'; }).length;
    var cust = lines[Math.min(turn, lines.length - 1)];
    var t = String(employeeText || '');
    var good = [], improve = '';
    if (/(أهلا|اهلا|حضرتك|صباح|مساء|تحت أمرك|تحت امرك)/.test(t)) good.push('ترحيب كويس'); else improve = 'ابدأ بترحيب هادي واسمك.';
    if (/(فاهم|حقك|آسف|اسف|معذرة|مقدر)/.test(t)) good.push('احتواء وتعاطف'); else if (!improve) improve = 'عبّر عن تفهمك لانزعاج العميل قبل الحل.';
    if (/\d/.test(t) || /(باقة|سعر|هتابع|طلب|رقم|خطوة|هعمل|هنراجع)/.test(t)) good.push('خطوة عملية محددة'); else if (!improve) improve = 'اديله خطوة عملية محددة برقم أو إجراء واضح.';
    var note = '🎓 ملاحظة المدرب: ' + (good.length ? 'اللي عملته صح: ' + good.join('، ') + '. ' : '') + (improve ? 'نقطة تتحسن: ' + improve : 'أداء ممتاز، كمّل بنفس الهدوء.');
    roleplay.history.push({ role: 'customer', text: cust });
    rpPush('🎭 <b>' + esc(roleplay.persona.name) + ':</b> ' + esc(cust) + '<div class="coach-note">' + esc(note) + '</div><div class="chat-meta">وضع تدريب احتياطي (Gemini مشغول لحظيًا) — التدريب مكمل عادي.</div>');
    renderChatChips([{ label: '🏁 انهاء التدريب', send: '__roleplay-exit' }]);
  }
  function rpTurn(employeeText, attempt) {
    if (!roleplay) return;
    rpTyping(true);
    fetch('api/chat', { method: 'POST', headers: apiHeaders(), body: JSON.stringify({ mode: 'roleplay', persona: roleplay.persona, history: roleplay.history.slice(-8), q: employeeText }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!roleplay) return; /* user exited training while the reply was in flight */
        rpTyping(false);
        if (!j || !j.ok || !j.text) {
          if (!attempt) { setTimeout(function () { rpTurn(employeeText, 1); }, 2500); return; }
          rpScripted(employeeText);
          return;
        }
        var parts = String(j.text).split(/\n---+\n/);
        var cust = parts[0].trim(); var coachNote = parts[1] ? parts[1].trim() : '';
        roleplay.history.push({ role: 'customer', text: cust });
        rpPush('🎭 <b>' + esc(roleplay.persona.name) + ':</b> ' + esc(cust).replace(/\n/g, '<br>') + (coachNote ? '<div class="coach-note">' + esc(coachNote).replace(/\n/g, '<br>') + '</div>' : ''));
        renderChatChips([{ label: '🏁 انهاء التدريب', send: '__roleplay-exit' }]);
      }).catch(function () { if (!roleplay) return; rpTyping(false); if (!attempt) { setTimeout(function () { rpTurn(employeeText, 1); }, 2500); return; } rpScripted(employeeText); });
  }


  function apiHeaders() {
    var h = { 'Content-Type': 'application/json' };
    try { var t = sessionStorage.getItem('wesmart.token'); if (t) h.Authorization = 'Bearer ' + t; } catch (e) {}
    return h;
  }

  /* WEB SEARCH GATE (fix2 item 1): Gemini grounding (google_search) quota is exhausted
     in production — every search-mode request returns upstream_quota while grounded
     replies work (verified 2026-12-06). While this flag is false the UI NEVER calls
     search mode and never promises web search: smart replies are grounded in company
     data only, and live-info questions get the rule/grounded answer plus a quiet note.
     Re-enable (set true) ONLY after a live search-mode request returns searched:true
     with sources. Server search handling in api/chat.js stays dormant meanwhile. */
  var WEB_SEARCH_ENABLED = false;

  /* Multi-turn context (feat f2f17a5): the last 4 conversation turns (this
     question's own bot bubble excluded by id, error bubbles excluded) travel
     with grounded/route calls so follow-ups keep their entities. Text is the
     stripped bubble text capped at 300 chars — the server guard still grounds
     every number in server facts, history never becomes a facts source. */
  function chatHistoryFor(excludeId) {
    return chatMsgs.filter(function (m) { return m && m._id !== excludeId && !m.err && m.html; }).slice(-4).map(function (m) {
      var t = String(m.html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
      return t ? { role: m.role === 'user' ? 'user' : 'assistant', text: t } : null;
    }).filter(Boolean);
  }

  /* Smart-reply enhancement for one bot bubble: facts are built with the
     conversation context (ctx.lastPackages/lastSystem) so follow-up
     comparisons keep prior entities; the rule answer stays primary unless
     the smart reply passes the quality + numeric-grounding guards. */
  function enhanceWithLLM(myId, text, r, ctx) {
    if (!r || !r.llm) return;
    /* Deterministic pipeline: a locked rule-engine selection is final —
       the composer never rephrases or replaces it. */
    if (r.deterministic) return;
    var _fm = window.WEChat.factsMeta(S, text, ctx);
    var factsTxt = _fm.text;
    var hist = chatHistoryFor(myId);
    var showSmart = function (j, web) {
      if (!j || !j.ok || !j.text) return false;
      /* quality guard: never replace a correct rule answer with a truncated/garbled smart reply */
      var gt = String(j.text).trim();
      var ruleHasPrice = /\d/.test(r.html || '');
      var endsOk = /[.!؟»)]\s*$/.test(gt) || /\d\s*$/.test(gt) || gt.length > 400;
      var metaLeak = /(Conflict mentioned|Links format|\*\s\*|مسودة|ملاحظة داخلية)/i.test(gt);
      if (gt.length < 40 || metaLeak || !endsOk) return false;
      if (ruleHasPrice && !/\d/.test(gt)) return false;
      /* numeric grounding (brief 2.3): verifyReply — every significant number in the smart reply must be
         grounded in the rule answer or facts, bound to its sentence's package context. No competitor/web exemption. */
      if (!window.WEChat.validateFinal(gt, r.selection || null, (r.html || '').replace(/<[^>]+>/g, ' ') + '\n' + (factsTxt || ''))) return false;
      if (!web && /غير متاحة في البيانات/.test(gt)) return false;
      var didSearch = WEB_SEARCH_ENABLED && !!(web && j.searched);
      var srcHtml = '';
      if (didSearch && j.sources && j.sources.length) srcHtml = '<div class="muted small" style="margin-top:6px">🌐 مصادر البحث: ' + j.sources.map(function (u) { return '<a class="we-touch-link" href="' + safeUrl(u) + '" target="_blank" rel="noopener">' + esc(String(u).replace(/^https?:\/\//, '').split('/')[0]) + '</a>'; }).join('، ') + '</div>';
      var webBlock = esc(j.text).replace(/\n/g, '<br>') + srcHtml + '<div style="margin-top:6px"><span class="gd-src">' + (didSearch ? '🌐 رد ذكي مدعوم ببحث الإنترنت — أسعار WE من بيانات الشركة الرسمية، ومعلومات الويب تحتاج تأكيدًا قبل البيع' : '✨ رد ذكي مبني على بيانات الشركة الرسمية') + '</span></div>';
      /* replace THIS question's bubble only (by id) — a late smart reply must never overwrite a newer answer */
      var myIdx = -1;
      for (var _i = 0; _i < chatMsgs.length; _i++) { if (chatMsgs[_i]._id === myId) { myIdx = _i; break; } }
      if (myIdx === -1) return true;
      emitTrace(r._reqId || myId, text, r, { invoked: true, accepted: true, web: !!web, beBuild: j.build || null, kbVersion: j.kb_version || null });
      chatMsgs[myIdx] = { role: 'bot', _id: myId, ts: chatMsgs[myIdx].ts, html: (r.webAppend && didSearch) ? (r.html + '<hr style="border:none;border-top:1px dashed #cbb8e8;margin:10px 0"><b>🌐 أحدث المعلومات من الإنترنت:</b><br>' + webBlock) : webBlock };
      saveChat();
      var b3 = $('#chatBox'); if (!b3) return true;
      b3.innerHTML = chatMsgs.map(chatBubble).join(''); bindChatActions(b3); scrollChatBottom();
      return true;
    };
    var llmCall = function (mode) {
      return fetch('api/chat', { method: 'POST', headers: apiHeaders(), body: JSON.stringify({ q: text, meta: _fm.meta, history: hist, mode: mode || undefined, requestId: r._reqId || undefined }) })
        .then(function (resp) { return resp.json(); });
    };
    /* quiet honest note when the smart layer is unavailable: the rule answer stays
       primary; the user never sees an error bubble (fix2 item 1) */
    var noteSmartOff = function () {
      emitTrace(r._reqId || myId, text, r, { invoked: true, accepted: false, note: 'smart layer unavailable or rejected by validator — rule answer stands' });
      var idx = -1;
      for (var _i = 0; _i < chatMsgs.length; _i++) { if (chatMsgs[_i]._id === myId) { idx = _i; break; } }
      if (idx === -1 || /البحث الحي غير متاح/.test(chatMsgs[idx].html)) return;
      chatMsgs[idx].html += '<div class="muted small" style="margin-top:6px">ℹ️ البحث الحي غير متاح حاليًا — الإجابة دي من بيانات الشركة الرسمية بس.</div>';
      saveChat();
      var b3 = $('#chatBox'); if (!b3) return;
      b3.innerHTML = chatMsgs.map(chatBubble).join(''); bindChatActions(b3); scrollChatBottom();
    };
    var wantsLive = !!(r.webAppend || factsTxt.length < 513);
    if (!WEB_SEARCH_ENABLED) {
      /* grounded only — search mode is never called while grounding quota is dead */
      llmCall().then(function (j) { if (!showSmart(j, false) && wantsLive) noteSmartOff(); }).catch(function () { if (wantsLive) noteSmartOff(); });
    } else if (wantsLive) {
      /* thin facts or explicit live-info intent -> web search; otherwise grounded first, web as fallback */
      llmCall('search').then(function (j) {
        if (showSmart(j, true)) return;
        llmCall('search').then(function (j2) { if (!showSmart(j2, true)) llmCall().then(function (j3) { showSmart(j3, false); }); }).catch(function () {});
      }).catch(function () {});
    } else {
      llmCall().then(function (j) { if (!showSmart(j, false)) llmCall('search').then(function (j2) { showSmart(j2, true); }); }).catch(function () {});
    }
  }

  /* Runtime Integrity trace: one structured record per assistant
     question, keyed by Request ID, stored server-side for the admin
     trace viewer. Carries build/KB/SW identities, intent slots, the
     locked selection with prices+sources, Gemini involvement and the
     validation outcome — never credentials. */
  var _convId = null;
  function emitTrace(reqId, text, r, geminiInfo) {
    try {
      if (!_convId) _convId = 'conv-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36);
      var U = null;
      try { U = window.WEChat._understand(S, text, text, chatCtx); } catch (e) {}
      var sel = (r && r.selection) || null;
      var prices = ((sel && sel.productIds) || []).map(function (id) {
        var p = S.getPackage(id); if (!p) return { productId: id, missing: true };
        return { productId: id, name: p.name, priceIncl: S.priceOf(p), staff50: p.staff50_price_incl != null ? p.staff50_price_incl : null, source: p.price_confirmed || null, taxInclusion: 'incl. VAT (stored)', approvalStatus: p.price_confirmed ? 'confirmed' : 'unconfirmed' };
      });
      var swV = null;
      try { swV = (navigator.serviceWorker && navigator.serviceWorker.controller) ? 'controlled' : 'none'; } catch (e) {}
      var trace = {
        requestId: reqId, conversationId: _convId, sessionId: (S.state && S.state.sessionId) || null,
        feBuild: (S.state && S.state.feBuild) || null, beBuild: (S.state && S.state.serverBuild) || null,
        kbVersion: (S.state && S.state.kbVersion) || null, swState: swV,
        question: String(text || '').slice(0, 500),
        intent: U ? { intent: U.intent, superlative: U.superlative || null, category: U.category || null, division: U.division || null, billing: U.billing || null, system: U.system || null } : null,
        deterministic: !!(r && r.deterministic), selection: sel ? { productIds: sel.productIds, systemId: sel.systemId, names: sel.names } : null,
        prices: prices, gemini: geminiInfo || { invoked: false },
        validation: { weak: !!(r && r.weak), signals: (r && r._signals) || null },
        finalText: String((r && r.html) || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600)
      };
      fetch('api/trace', { method: 'POST', headers: apiHeaders(), body: JSON.stringify({ trace: trace }) }).catch(function () {});
    } catch (e) { /* tracing never breaks an answer */ }
  }

  function sendChat(text) {
    hideSuggest('#chatSuggest'); hideSuggest('#searchSuggest');
    text = (text || '').trim(); if (!text) return;
    if (text.indexOf('__roleplay') === 0 || roleplay) { handleRoleplay(text); return; }
    var inp = $('#chatInput'); if (inp) inp.value = '';
    var shown = text.indexOf('__') === 0 ? '' : text;
    if (shown) chatMsgs.push({ role: 'user', html: esc(shown), ts: Date.now() });
    var box = $('#chatBox');
    if (box) { box.innerHTML = chatMsgs.map(chatBubble).join('') + chatTypingHtml(false); box.scrollTop = box.scrollHeight; }
    setTimeout(function () {
     /* 5.0-4 live fix: never answer before the lazy graph/code-db
        bundles land — the first graph ask raced the load and fell
        through to a system dump. Bounded wait; offline fallback
        keeps the existing routes. */
     Promise.all([(window.WEChat.graphReady ? window.WEChat.graphReady() : Promise.resolve()), (window.WEChat.proceduresReady ? window.WEChat.proceduresReady() : Promise.resolve())]).then(function () {
      var r, _ansErr = false;
      try { r = window.WEChat.answer(S, text, chatCtx); } catch (e) { _ansErr = true; r = { html: 'حصلت مشكلة لحظية في الرد، جرّب تاني.', ctx: chatCtx }; }
      chatCtx = r.ctx || chatCtx;
      var myId = 'm' + Date.now() + '-' + Math.floor(Math.random() * 1e6);
      var reqId = 'req-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e9).toString(36);
      r._reqId = reqId;
      if (!r.llm && !r.weak) emitTrace(reqId, text, r, { invoked: false });
      var _botMsg = { role: 'bot', html: r.html, _id: myId, ts: Date.now(), _reqId: reqId, _sel: r.selection ? { productIds: r.selection.productIds, systemId: r.selection.systemId } : null, _det: !!r.deterministic };
      if (_ansErr) { _botMsg.err = true; _botMsg._q = text; }
      else if (shown) _botMsg._fbq = shown;
      chatMsgs.push(_botMsg); saveChat();
      /* Phase 7: automatic AI-event logs (injection is a property of the
         question; abstention logs only for the final displayed answer) */
      var _sig = r._signals || {};
      if (_sig.injection) logAiEvent('injection', text);
      if (!r.weak && _sig.abstained) logAiEvent('abstention', text);
      if (r.weak) {
        /* LLM intent router: when rules are unsure, let Gemini understand the question, then execute with grounded data */
        fetch('api/chat', { method: 'POST', headers: apiHeaders(), body: JSON.stringify({ mode: 'route', q: text, history: chatHistoryFor(myId) }) })
          .then(function (rr) { return rr.json(); })
          .then(function (j) {
            if (!j || !j.ok || !j.route) { if (_sig.abstained) logAiEvent('abstention', text); return; }
            var rt = j.route, r2 = null, effText = text;
            try {
              if (rt.intent === 'recommend') {
                var pctx = Object.assign({}, chatCtx, { preset: { people: rt.people || null, activities: rt.activities || [], hours: rt.hours || null, budget: rt.budget || null, mobile: !!rt.mobile } });
                r2 = window.WEChat.answer(S, text, pctx);
              } else if (rt.query && rt.query !== text) {
                effText = rt.query;
                r2 = window.WEChat.answer(S, rt.query, chatCtx);
              }
            } catch (e) { r2 = null; }
            if (!r2 || r2.weak || !r2.html) { if (_sig.abstained) logAiEvent('abstention', text); return; }
            chatCtx = r2.ctx || chatCtx;
            var idx = chatMsgs.findIndex(function (m) { return m._id === myId; });
            if (idx === -1) return;
            chatMsgs[idx].html = r2.html; saveChat();
            if (r2._signals && r2._signals.abstained) logAiEvent('abstention', effText);
            var b3 = $('#chatBox'); if (!b3) return;
            b3.innerHTML = chatMsgs.map(chatBubble).join(''); bindChatActions(b3); renderChatChips(r2.chips); updateChatPanel(); scrollChatBottom();
            if (r2.llm) enhanceWithLLM(myId, effText, r2, r2.ctx || chatCtx);
          }).catch(function () { if (_sig.abstained) logAiEvent('abstention', text); });
      }
      var b2 = $('#chatBox'); if (!b2) return;
      b2.innerHTML = chatMsgs.map(chatBubble).join(''); scrollChatBottom();
      bindChatActions(b2); renderChatChips(r.chips); updateChatPanel();
      if (r.llm) enhanceWithLLM(myId, text, r, r.ctx || chatCtx);
     });
    }, 450);
  }
  function bindChatActions(root) {
    $all('[data-chat-send]', root).forEach(function (b) { b.onclick = function () { sendChat(b.dataset.chatSend); }; });
    $all('[data-copy-answer]', root).forEach(function (b) { b.onclick = function () { copyAnswerText(b); }; });
    $all('[data-fb]', root).forEach(function (b) { b.onclick = function () { var opening = fbOpenId !== b.dataset.fb; fbOpenId = opening ? b.dataset.fb : null; var bx = $('#chatBox'); if (bx) { var st = bx.scrollTop; bx.innerHTML = chatMsgs.map(chatBubble).join(''); bx.scrollTop = st; bindChatActions(bx); if (opening) { var f = bx.querySelector('[data-fbform] .fb-note'); if (f) f.focus(); } else { var nb = bx.querySelector('[data-fb="' + b.dataset.fb + '"]'); if (nb) nb.focus(); } } }; });
    $all('[data-fbsend]', root).forEach(function (b) { b.onclick = function () { sendFeedback(b); }; });
    $all('[data-fbcancel]', root).forEach(function (b) { b.onclick = function () { cancelFeedback(b.dataset.fbcancel); }; });
    /* D7: Escape inside the feedback form cancels it and restores
       focus (same path as the cancel button) */
    $all('[data-fbform]', root).forEach(function (f) { f.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.stopPropagation(); cancelFeedback(f.dataset.fbform); } }); });
    $all('[data-retry]', root).forEach(function (b) { b.onclick = function () { sendChat(b.dataset.retry); }; });
    $all('[data-detail]', root).forEach(function (b) { b.onclick = function () { openDetail(b.dataset.detail); }; });
    $all('[data-sys]', root).forEach(function (b) { b.onclick = function () { goSystem(b.dataset.sys); }; });
    $all('[data-proc]', root).forEach(function (b) { b.onclick = function () { openProcedure(b.dataset.proc, b.dataset.procsys); }; });
    $all('[data-form]', root).forEach(function (b) { b.onclick = function () { openForm(b.dataset.form); }; });
    $all('[data-goto]', root).forEach(function (b) { b.onclick = function () { if (b.dataset.goto === 'advisor') { advMode = 'wizard'; go('advisor'); } else go(b.dataset.goto); }; });
    bindCopyCodes(root);
  }
  function showSuggest(sel, text, onPick) {
    var box = $(sel); if (!box) return;
    var items = window.WEChat.suggest(S, text, 7);
    if (!items.length || !String(text || '').trim()) { box.style.display = 'none'; box.innerHTML = ''; return; }
    box.innerHTML = items.map(function (s, i) { return '<button class="suggest-item" data-sug="' + esc(i) + '"><span>' + esc(s.label) + '</span><span class="badge">' + esc(s.kind) + '</span></button>'; }).join('');
    box.style.display = 'block';
    $all('[data-sug]', box).forEach(function (b) { b.onmousedown = function (e) { e.preventDefault(); onPick(items[+b.dataset.sug]); }; });
  }
  function hideSuggest(sel) { var box = $(sel); if (box) { box.style.display = 'none'; box.innerHTML = ''; } }
  function renderAdvisorWizard(el) {
    if (!adv) adv = { step: 0, need: 'home', customer: 'new', users: 4, profileId: 'video', hasLandline: 'yes', tech: 'vdsl', budget: 500, billing: 'any', calls: 'mid', familyLines: 1, gaming: false, tv: false, intl: false, result: null };
    var steps = ['العميل محتاج إيه؟', 'عدد المستخدمين والاستخدام', 'الخط الأرضي والتكنولوجيا', 'الميزانية والدفع', 'تفاصيل إضافية', 'الترشيح'];
    var body = '';
    if (adv.step === 0) {
      body = '<div class="wiz-group"><h2 class="wiz-group-t">الاحتياج والاستخدام</h2><h3>العميل محتاج إيه؟</h3><div class="wizopts">' +
        [['home', '🌐', 'إنترنت بيت'], ['mobile', '📱', 'موبايل'], ['landline', '☎️', 'خط أرضي'], ['bundle', '🎁', 'باقة شاملة'], ['business', '💼', 'شركة/تجاري']].map(function (o) {
          return '<button class="wizopt' + (adv.need === o[0] ? ' sel' : '') + '" data-need="' + esc(o[0]) + '"><span class="ic">' + esc(o[1]) + '</span>' + esc(o[2]) + '</button>';
        }).join('') + '</div><h3>عميل جديد ولا حالي؟</h3><div class="wizopts">' +
        [['new', '🆕', 'جديد'], ['existing', '🔄', 'حالي (ترقية/تغيير)']].map(function (o) {
          return '<button class="wizopt' + (adv.customer === o[0] ? ' sel' : '') + '" data-cust="' + esc(o[0]) + '"><span class="ic">' + esc(o[1]) + '</span>' + esc(o[2]) + '</button>';
        }).join('') + '</div></div>';
    } else if (adv.step === 1) {
      body = '<div class="wiz-group"><h2 class="wiz-group-t">الأسرة والخطوط</h2><h3>عدد المستخدمين</h3><div style="display:flex;gap:10px;align-items:center"><button class="btn secondary" id="uMinus" aria-label="تقليل عدد المستخدمين">−</button><div class="statnum" id="uVal">' + esc(adv.users) + '</div><button class="btn secondary" id="uPlus" aria-label="زيادة عدد المستخدمين">+</button></div>' +
        '</div><div class="wiz-group"><h2 class="wiz-group-t">الاحتياج والاستخدام</h2><h3>نوع الاستخدام</h3><div class="wizopts">' +
        (state.K.usage_profiles || []).map(function (u) { return '<button class="wizopt' + (adv.profileId === u.id ? ' sel' : '') + '" data-prof="' + esc(u.id) + '"><span class="ic">📊</span>' + dtk('wiz:prof:' + u.id + ':label', u.label) + '<br><span class="muted small">' + esc(u.gb_per_user_month) + ' جيجا/مستخدم</span></button>'; }).join('') + '</div>';
      var prof = (state.K.usage_profiles || []).find(function (u) { return u.id === adv.profileId; });
      if (prof) body += '<div class="alert ok">الاحتياج التقديري: ' + esc(adv.users) + ' × ' + esc(prof.gb_per_user_month) + ' = <b>' + esc(adv.users * prof.gb_per_user_month) + ' جيجا/شهر</b></div>';
      body += '</div>';
    } else if (adv.step === 2) {
      body = '<div class="wiz-group"><h2 class="wiz-group-t">الأسرة والخطوط</h2><h3>عنده خط أرضي؟</h3><div class="wizopts">' +
        [['yes', '☎️', 'أيوه عنده'], ['no', '🚫', 'لأ']].map(function (o) { return '<button class="wizopt' + (adv.hasLandline === o[0] ? ' sel' : '') + '" data-land="' + esc(o[0]) + '"><span class="ic">' + esc(o[1]) + '</span>' + esc(o[2]) + '</button>'; }).join('') + '</div>' +
        '<h3>التكنولوجيا المتاحة</h3><div class="wizopts">' +
        [['vdsl', '🔌', 'VDSL'], ['ftth', '💡', 'FTTH فايبر'], ['unsure', '❓', 'مش متأكد'], ['none', '📡', 'مفيش إمكانية أرضي']].map(function (o) { return '<button class="wizopt' + (adv.tech === o[0] ? ' sel' : '') + '" data-tech="' + esc(o[0]) + '"><span class="ic">' + esc(o[1]) + '</span>' + esc(o[2]) + '</button>'; }).join('') + '</div></div>';
    } else if (adv.step === 3) {
      body = '<div class="wiz-group"><h2 class="wiz-group-t">الميزانية والدفع</h2><h3>الميزانية الشهرية: <span id="budVal">' + esc(adv.budget) + '</span> جنيه</h3><input type="range" id="budRange" min="100" max="3000" step="50" value="' + esc(adv.budget) + '">' +
        '<h3 style="margin-top:14px">كارت ولا فاتورة؟</h3><div class="wizopts">' +
        [['any', '🤷', 'مش فارق'], ['prepaid', '💳', 'كارت'], ['postpaid', '🧾', 'فاتورة']].map(function (o) { return '<button class="wizopt' + (adv.billing === o[0] ? ' sel' : '') + '" data-bill="' + esc(o[0]) + '"><span class="ic">' + esc(o[1]) + '</span>' + esc(o[2]) + '</button>'; }).join('') + '</div></div>';
    } else if (adv.step === 4) {
      body = '<div class="wiz-group"><h2 class="wiz-group-t">الأسرة والخطوط</h2><h3>المكالمات</h3><div class="wizopts">' +
        [['low', '🔇', 'قليلة'], ['mid', '📞', 'متوسطة'], ['high', '📢', 'كتيرة']].map(function (o) { return '<button class="wizopt' + (adv.calls === o[0] ? ' sel' : '') + '" data-calls="' + esc(o[0]) + '"><span class="ic">' + esc(o[1]) + '</span>' + esc(o[2]) + '</button>'; }).join('') + '</div>' +
        '<h3>عدد خطوط العيلة للمشاركة</h3><div style="display:flex;gap:10px;align-items:center"><button class="btn secondary" id="fMinus" aria-label="تقليل عدد خطوط العيلة">−</button><div class="statnum" id="fVal">' + esc(adv.familyLines) + '</div><button class="btn secondary" id="fPlus" aria-label="زيادة عدد خطوط العيلة">+</button></div>' +
        '</div><div class="wiz-group"><h2 class="wiz-group-t">تفاصيل إضافية</h2><h3>اهتمامات</h3>' +
        [['gaming', '🎮 جيمينج أونلاين'], ['tv', '📺 تلفزيون وكورة (beIN/OSN)'], ['intl', '🌍 مكالمات دولية']].map(function (o) {
          return '<label class="chk"><input type="checkbox" data-flag="' + esc(o[0]) + '"' + (adv[o[0]] ? ' checked' : '') + '> ' + esc(o[1]) + '</label>';
        }).join('') + '</div>';
    } else if (adv.step === 5) {
      if (!adv.result) adv.result = window.WEAdvisor.recommend(S, adv);
      var r = adv.result;
      body = (r.budgetHeadline ? '<div class="alert warn wiz-budget-head" role="status">⚠️ <b>' + esc(r.budgetHeadline) + '</b></div>' : '') +
        '<div class="alert ok">🧮 حساب الاحتياج: ' + esc(r.math) + ' — السرعة المستهدفة ' + esc(r.neededSpeed) + ' ميجا</div>';
      if (r.top || (r.overBudget && r.overBudget.length)) {
        /* BUDGET HONESTY (Amr 2026-12-07): when nothing in-budget covers the
           need, the budget reality is the FIRST thing on screen; over-budget
           options follow in their own labeled section — no trophy, no match
           framing — so a rushed employee never quotes them as the pick. */
        var _pitchRec = r.top || r.overBudget[0];
        /* headline already rendered first above (budget reality leads) */
        if (r.top) {
          body += recCard(r.top, r.budgetState === 'ok' || r.budgetState === 'nobudget', r) + r.alternatives.map(function (x) { return recCard(x, false, r); }).join('');
        }
        if (r.overBudget && r.overBudget.length) {
          body += '<div class="card" style="border:2px dashed var(--amber,#b7791f)"><h2 class="h-sec">💸 فوق الميزانية — للمقارنة بس، مش ترشيح</h2><p class="muted small">الاختيارات دي أغلى من ميزانية العميل (' + esc(adv.budget) + ' جنيه). متعرضهاش على العميل كترشيح إلا لو وافق يزوّد الميزانية.</p></div>' +
            r.overBudget.map(function (x) { return recCard(x, false, r); }).join('');
        }
        body += '<div class="card wiz-pitch"><h2 class="h-sec">🎤 كلامك للعميل (30 ثانية)</h2><p>' + esc(window.WEAdvisor.pitchFor(S, _pitchRec, adv)) + '</p><div class="actions"><button class="btn sm" id="pitchCopy">📋 انسخ الكلام</button><button class="btn secondary sm" id="waCopy">💬 ملخص واتساب</button></div></div>';
        body += '<div class="card wiz-objections"><h2 class="h-sec">🛡️ ردود على الاعتراضات</h2>' + window.WEAdvisor.objectionsFor(S, _pitchRec).map(function (o) { return '<p><b>«' + esc(o.q) + '»</b><br>' + esc(o.a) + '</p>'; }).join('') + '</div>';
        body += '<div class="card"><h2 class="h-sec">📋 الأوراق المطلوبة</h2>' + r.documents.map(function (d) { return '<label class="chk"><input type="checkbox"> ' + dtkOr(docTextKey(d), d) + '</label>'; }).join('') +
          '<div class="actions"><button class="btn secondary sm" id="advRestart">🔄 ترشيح جديد</button></div></div>';
      } else body += '<div class="empty">مفيش باقة مطابقة. جرّب تعديل الميزانية أو الاستخدام.</div><div class="actions"><button class="btn secondary sm" id="advRestart">🔄 ترشيح جديد</button></div>';
    }
    el.innerHTML = salesWsHead('recommend', '🧭 مرشّح الباقات — الترشيح خطوة بخطوة', 'جاوب على أسئلة العميل خطوة بخطوة، والترشيح بيطلع بصدق الميزانية: اللي جوه الميزانية الأول، واللي فوقها للمقارنة بس.') + '<div class="card"><div class="actions" style="margin-bottom:8px"><button class="btn ghost sm" id="wizChat">💬 ارجع للمساعد الذكي</button></div>' +
      '<div class="stepdots">' + steps.map(function (s, i) { return '<i class="' + (i <= adv.step ? 'on' : '') + '"></i>'; }).join('') + '</div>' +
      '<p class="muted small">خطوة ' + esc(adv.step + 1) + ' من ' + steps.length + ' — ' + esc(steps[adv.step]) + '</p>' + body +
      '<div class="actions" style="margin-top:14px">' + (adv.step > 0 ? '<button class="btn ghost" id="advBack">⬅️ رجوع</button>' : '') +
      (adv.step < 5 ? '<button class="btn" id="advNext">' + (adv.step === 4 ? '🎯 رشّحلي' : 'التالي ➡️') + '</button>' : '') + '</div></div>';
    function bind(sel, fn) { $all(sel).forEach(function (b) { b.onclick = function () { fn(b); }; }); }
    bind('[data-need]', function (b) { adv.need = b.dataset.need; renderAdvisor(el); });
    bind('[data-cust]', function (b) { adv.customer = b.dataset.cust; renderAdvisor(el); });
    bind('[data-prof]', function (b) { adv.profileId = b.dataset.prof; renderAdvisor(el); });
    bind('[data-land]', function (b) { adv.hasLandline = b.dataset.land; renderAdvisor(el); });
    bind('[data-tech]', function (b) { adv.tech = b.dataset.tech; renderAdvisor(el); });
    bind('[data-bill]', function (b) { adv.billing = b.dataset.bill; renderAdvisor(el); });
    bind('[data-calls]', function (b) { adv.calls = b.dataset.calls; renderAdvisor(el); });
    var um = $('#uMinus'), up = $('#uPlus');
    if (um) um.onclick = function () { adv.users = Math.max(1, adv.users - 1); renderAdvisor(el); };
    if (up) up.onclick = function () { adv.users = Math.min(15, adv.users + 1); renderAdvisor(el); };
    var fm = $('#fMinus'), fp = $('#fPlus');
    if (fm) fm.onclick = function () { adv.familyLines = Math.max(1, adv.familyLines - 1); renderAdvisor(el); };
    if (fp) fp.onclick = function () { adv.familyLines = Math.min(10, adv.familyLines + 1); renderAdvisor(el); };
    var br = $('#budRange'); if (br) br.addEventListener('input', function (e) { adv.budget = +e.target.value; $('#budVal').textContent = e.target.value; });
    $all('[data-flag]').forEach(function (c) { c.onchange = function () { adv[c.dataset.flag] = c.checked; }; });
    var nb = $('#advNext'); if (nb) nb.onclick = function () {
      adv.step++;
      if (adv.step === 5) adv.result = window.WEAdvisor.recommend(S, adv);
      renderAdvisor(el);
    };
    var bk = $('#advBack'); if (bk) bk.onclick = function () { adv.step = Math.max(0, adv.step - 1); renderAdvisor(el); };
    var pc = $('#pitchCopy'); if (pc) pc.onclick = function () { copyText(window.WEAdvisor.pitchFor(S, adv.result.top || adv.result.overBudget[0], adv), 'اتنسخ كلام البيع ✅'); };
    var wc = $('#waCopy'); if (wc) wc.onclick = function () { copyText(window.WEAdvisor.whatsappSummary(S, adv.result.top || adv.result.overBudget[0], adv, adv.result.math), 'اتنسخ ملخص الواتساب ✅'); };
    var rs = $('#advRestart'); if (rs) rs.onclick = function () { adv = null; renderAdvisor(el); };
    var wch = $('#wizChat'); if (wch) wch.onclick = function () { advMode = 'chat'; renderAdvisor(el); };
    bindPkgButtons(el);
    bindSalesWs(el);
    $all('[data-sys]', el).forEach(function (b) { b.onclick = function () { goSystem(b.dataset.sys); }; });
  }

  function recCard(rec, isTop, r) {
    var p = rec.p;
    /* trophy + match-% framing belong ONLY to an in-budget recommendation;
       an over-budget card carries its overage in money and percent instead */
    var _trophy = isTop && rec.withinBudget;
    var _isWbHead = r && r.budgetState === 'shortfall' && r.withinBest && rec.p.id === r.withinBest.p.id;
    return '<div class="card" style="border:2px solid ' + (_trophy ? 'var(--purple2)' : 'var(--border)') + '">' +
      '<div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px"><h2 class="h-sec">' + (_trophy ? '🏆 ' : '') + dtk('pkg:' + p.id + ':name', p.name) + '</h2>' + (rec.withinBudget ? '<span class="badge blue">تطابق ' + esc(rec.score) + '%</span>' : '') + '</div>' +
      '<p><span class="badge">' + dtk('sys:' + rec.system.id + ':name_ar', rec.system.name_ar) + '</span>' + (rec.withinBudget ? ' <span class="badge green">جوه الميزانية</span>' + (_isWbHead ? ' <span class="badge blue">أكبر سعة جوه الميزانية</span>' : '') : ' <span class="badge amber">⚠️ فوق الميزانية بـ' + S.fmtMoney(rec.overAmount) + ' ج (' + esc(rec.overPct) + '%)</span>') + '</p>' +
      '<div class="pkg-price">' + nspan(priceNKey(p), S.fmtMoney(rec.price) + ' ج') + ' <span class="per">/شهر شامل الضريبة</span></div>' +
      '<div class="specrow">' + (rec.quota != null ? '<span class="we-val">📊 ' + nspan(quotaNKey(p), esc(S.quotaLabel(p))) + '</span>' : '') + (p.speed_mbps ? '<span class="we-val">⚡ ' + nspan('pkg:' + p.id + ':speed_mbps', esc(p.speed_mbps) + ' ميجا') + '</span>' : '') + (rec.egpGB ? '<span class="we-val">💲 ' + nspan(priceNKey(p), esc(S.unitPriceLabel(p, rec.price)), 'price') + '</span>' : '') + '</div>' +
      '<div class="kv"><span>أول دفعة</span><b>' + nspan(priceNKey(p), S.fmtMoney(rec.first) + ' ج', 'price') + '</b></div>' +
      '<div class="kv"><span>تكلفة 12 شهر</span><b>' + nspan(priceNKey(p), S.fmtMoney(rec.year) + ' ج', 'price') + '</b></div>' +
      (rec.savingVsSeparate != null ? '<div class="kv"><span>التوفير مقابل الشراء منفصل</span><b>' + (rec.savingVsSeparate > 0 ? S.fmtMoney(rec.savingVsSeparate) + ' ج/شهر' : 'لا يوجد') + '</b></div>' + (rec.separateNote ? '<p class="muted small">' + esc(rec.separateNote) + '</p>' : '') : '') +
      '<h3>ليه دي؟</h3><ul>' + rec.reasons.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' +
      '<p class="muted small">🎯 البيع بيتحسب في تارجت: ' + rec.targets.map(function (c) { return esc(CAT_LABEL[c] || c); }).join(' + ') + (p.code ? ' — الكود: ' + ussd(p.code, 'pkg:' + p.id + ':code') : '') + '</p>' +
      '<div class="actions"><button class="btn sm" data-detail="' + esc(p.id) + '">تفاصيل الباقة</button><button class="btn ghost sm" data-sys="' + esc(rec.system.id) + '">صفحة النظام</button></div></div>';
  }

  /* ---------- target center ---------- */
  function shiftMonth(mk, d) { var y = +mk.slice(0, 4), m = +mk.slice(5, 7) + d; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } return y + '-' + String(m).padStart(2, '0'); }
  function prevTargetMonth(mk) { return Object.keys(state.settings.targets).filter(function (k) { return k < mk && Object.keys(state.settings.targets[k]).length; }).sort().pop(); }

  function renderTarget(el) {
    destroyCharts(); /* month switches re-render directly — don't leak Chart.js instances */
    var mk = targetMonth;
    var tg = targetsFor(mk);
    var evs = monthEvents(mk), pays = monthPayments(mk);
    var salesRev = Math.round(evs.reduce(function (a, e) { return a + Math.abs(e.amount || 0); }, 0) * 100) / 100;
    var preRev = Math.round(pays.reduce(function (a, p) { return a + Math.abs(p.amount || 0); }, 0) * 100) / 100;
    var incentiveTotal = TARGET_CATS.reduce(function (a, c) { return a + (state.settings.incentives[c.id] || 0) * (c.id === 'revenue' ? 0 : achieved(mk, c.id)); }, 0);
    var prevMk = prevTargetMonth(mk);
    var needCarry = prevMk && !Object.keys(tg).length;
    /* P0 data-visibility (2026-12-11): all-time totals + month-jump chips so recorded
       sales in other months are discoverable instead of reading as "0 / no data". */
    var allEv = state.events.length, allPay = state.payments.length;
    var monthsWithData = {};
    state.events.forEach(function (e) { if (e.date) monthsWithData[e.date.slice(0, 7)] = (monthsWithData[e.date.slice(0, 7)] || 0) + 1; });
    var dataMonths = Object.keys(monthsWithData).sort().reverse();
    /* live P3 (2026-12-11): the strip is ALWAYS visible — hiding it at
       0 events made an empty device store read as missing data */
    var monthJumpHtml = '<div class="tgt-alltime" role="status">📦 إجمالي المسجل على هذا الجهاز: <b>' + allEv + ' عملية بيع</b> · ' + allPay + ' مدفوعة (كل الشهور)' +
      (allEv === 0 ? ' — لسه مفيش مبيعات مسجلة على الجهاز ده؛ استورد شيت BSS أو ضيف بيع يدوي وهيظهر هنا.' :
        (evs.length === 0 ? ' — شهر ' + esc(mk) + ' مفيهوش مبيعات مسجلة، والبيانات موجودة في شهور تانية:' : ' — الشهور اللي فيها مبيعات:')) +
      (dataMonths.length ? '<div class="tgt-monthchips">' + dataMonths.map(function (m) { return '<button class="chip tgt-monthchip' + (m === mk ? ' on' : '') + '" data-monthjump="' + esc(m) + '">' + esc(m) + ' (' + monthsWithData[m] + ')</button>'; }).join('') + '</div>' : '') + '</div>';
    el.innerHTML = salesWsHead('targets', '🎯 مركز التارجت', 'تقدم الشهر لكل فئة من مبيعاتك المسجلة — استورد شيت BSS أو ضيف بيع يدوي، والأرقام بتتحسب بالوحدات.') + (isAdmin() ? '' : '<p class="ws-viewonly"><span class="badge">عرض فقط</span></p>') +
      '<div class="card"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><button class="btn ghost sm" id="mPrev">الشهر اللي فات</button><input type="month" id="mPick" value="' + esc(mk) + '" style="max-width:190px"><button class="btn ghost sm" id="mNext">الشهر الجاي</button></div>' +
      (needCarry ? '<div class="alert warn" style="margin-top:10px">📋 الشهر ده (' + esc(mk) + ') لسه مفيهوش تارجت محدد. ' + (isAdmin() ? 'انسخ تارجت ' + esc(prevMk) + ' وعدّله لو حبيت: <button class="btn secondary sm" id="mCarry">انسخ تارجت ' + esc(prevMk) + '</button>' : 'اطلب من مدير النظام تحديد التارجت.') + '</div>' : '') +
      (isAdmin() ? '<ol class="imp-steps" aria-label="خطوات استيراد شيت BSS"><li class="on" aria-current="step"><span class="imp-n">1</span>اختيار الشيت</li><li><span class="imp-n">2</span>معاينة ومراجعة</li><li><span class="imp-n">3</span>تأكيد الحفظ</li></ol><div class="fab-row" style="margin-top:10px"><label class="btn" style="cursor:pointer">📥 استيراد شيت BSS<input type="file" id="importFile" accept=".xls,.xlsx,.csv" style="display:none"></label>' +
        '<button class="btn secondary" id="manualAdd">➕ إضافة بيع يدوي</button><button class="btn ghost" id="editTargets">✏️ تعديل التارجت والحوافز</button></div>' : '') +
      '<div id="importProgress" role="status" aria-live="polite"></div>' + monthJumpHtml +
      '<div class="we-kpi-grid">' +
      '<div class="we-kpi"><div class="muted small">إيراد المبيعات</div><div class="statnum we-kpi-num">' + S.fmtMoney(salesRev) + ' ج</div></div>' +
      '<div class="we-kpi"><div class="muted small">مدفوعات (شحن/سداد)</div><div class="statnum we-kpi-num">' + S.fmtMoney(preRev) + ' ج</div></div>' +
      '<div class="we-kpi"><div class="muted small">حافز تقديري (حسب معدلاتك)</div><div class="statnum we-kpi-num">' + S.fmtMoney(incentiveTotal) + ' ج</div></div></div></div>' +
      '<div class="gd-target-hero" role="group" aria-label="حلقات تقدم التارجت"><h2 class="h-sec" style="color:#fff;margin-top:0">حالة التارجت — ' + esc(mk) + '</h2><div class="gd-rings">' +
      TARGET_CATS.map(function (c) {
        var p = pace(mk, c.id);
        var pct = p.target ? Math.min(100, Math.round(p.pct * 100)) : 0;
        var sub = !p.target ? 'بدون تارجت' : (c.id === 'revenue' ? S.fmtMoney(p.achieved) + ' / ' + S.fmtMoney(p.target) + ' ج' : p.achieved + ' / ' + p.target);
        return '<div class="gd-ring-wrap"><div class="gd-ring" style="--p:' + pct + '" role="progressbar" aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100" aria-label="' + esc(c.label) + ' ' + pct + '%"><div class="gd-ring-in">' + (p.target ? pct + '%' : '—') + '</div></div><div class="gd-ring-lbl">' + esc(c.label) + '</div><div class="gd-ring-sub">' + esc(sub) + '</div></div>';
      }).join('') + '</div></div>' +
      '<div class="grid cols2">' + TARGET_CATS.map(function (c) {
        var p = pace(mk, c.id);
        return '<div class="card"><div style="display:flex;justify-content:space-between"><h2 class="h-sec">' + esc(c.icon) + ' ' + esc(c.label) + '</h2>' + statusBadge(p.status) + '</div>' +
          '<div class="statnum we-kpi-num">' + (c.id === 'revenue' ? S.fmtMoney(p.achieved) : esc(p.achieved)) + ' <span class="muted we-kpi-of">/ ' + (p.target ? (c.id === 'revenue' ? S.fmtMoney(p.target) : esc(p.target)) : 'بدون تارجت') + '</span></div>' +
          paceBarHtml(p, c.label, c.id === 'revenue' ? S.fmtMoney(p.achieved) + ' ج' : String(p.achieved), p.target ? (c.id === 'revenue' ? S.fmtMoney(p.target) + ' ج' : String(p.target)) : 'بدون تارجت') +
          '<div class="kv"><span>المتبقي</span><b>' + (c.id === 'revenue' ? S.fmtMoney(p.remaining) + ' ج' : esc(p.remaining)) + '</b></div>' +
          '<div class="kv"><span>المطلوب يوميًا (أيام عمل متبقية: ' + esc(p.wd.remaining) + ')</span><b>' + (c.id === 'revenue' ? S.fmtMoney(p.perDay) + ' ج' : p.perDay.toFixed(2)) + '</b></div>' +
          '<div class="kv"><span>التوقع لآخر الشهر بالمعدل الحالي</span><b>' + (c.id === 'revenue' ? S.fmtMoney(p.projection) + ' ج' : esc(p.projection)) + '</b></div></div>';
      }).join('') + '</div>' +
      '<div class="card"><h2 class="h-sec">📈 رسوم الشهر</h2><canvas class="chart" id="chDaily" role="img" aria-label="رسم المبيعات اليومية بالوحدات — الأرقام كاملة في جدول بيانات الرسوم تحت"></canvas><canvas class="chart" id="chCum" style="margin-top:14px" role="img" aria-label="رسم التراكمي الفعلي مقابل المعدل المثالي للتارجت — الأرقام كاملة في جدول بيانات الرسوم تحت"></canvas>' +
      '<div class="grid cols2"><div><canvas class="chart" id="chMix" role="img" aria-label="رسم توزيع الوحدات على الفئات — الأرقام كاملة في جدول بيانات الرسوم تحت"></canvas></div><div><canvas class="chart" id="chRev" role="img" aria-label="رسم الإيراد: مبيعات مقابل مدفوعات — الأرقام كاملة في جدول بيانات الرسوم تحت"></canvas></div></div>' +
      '<p class="muted small" id="insightsLine"></p>' +
      '<details class="chart-alt"><summary>جدول بيانات الرسوم (نص بديل للرسوم)</summary><div id="chartDataTable"></div></details></div>' +
      '<div class="card"><h2 class="h-sec">🧾 سجل المبيعات (' + evs.length + ' عملية)</h2>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><input id="logQ" placeholder="ابحث برقم أو نوع عملية…" value="' + esc(logFilter.q) + '" style="flex:2;min-width:160px"><select id="logCat" style="flex:1;min-width:130px"><option value="all">كل الفئات</option>' +
      TARGET_CATS.filter(function (c) { return c.id !== 'revenue'; }).map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.label) + '</option>'; }).join('') + '</select></div>' +
      '<div id="logBox" style="margin-top:10px"></div>' +
      '<div class="actions"><button class="btn secondary sm" id="expCsv">⬇️ تصدير CSV</button><button class="btn secondary sm" id="expWa">📋 ملخص واتساب للمشرف</button><button class="btn ghost sm" id="expPrint">🖨️ طباعة التقرير</button></div></div>' +
      '<div class="printonly" id="printReport"></div>';
    bindSalesWs(el);
    $('#logCat').value = logFilter.cat;
    renderLog();
    drawTargetCharts(mk);
    $all('[data-monthjump]', el).forEach(function (b) { b.onclick = function () { targetMonth = b.dataset.monthjump; renderTarget(el); }; });
    $('#mPrev').onclick = function () { targetMonth = shiftMonth(mk, -1); renderTarget(el); };
    $('#mNext').onclick = function () { targetMonth = shiftMonth(mk, 1); renderTarget(el); };
    $('#mPick').onchange = function (e) { if (e.target.value) { targetMonth = e.target.value; renderTarget(el); } };
    var carry = $('#mCarry'); if (carry) carry.onclick = function () {
      state.settings.targets[mk] = JSON.parse(JSON.stringify(state.settings.targets[prevMk])); S.saveAll(); toast('اتنسخ تارجت ' + prevMk); renderTarget(el);
    };
    if (isAdmin()) {
      $('#importFile').addEventListener('change', function (e) { if (e.target.files[0]) handleImport(e.target.files[0]); e.target.value = ''; });
      $('#manualAdd').onclick = openManualAdd;
      $('#editTargets').onclick = openTargetsEditor;
    }
    $('#logQ').addEventListener('input', function (e) { logFilter.q = e.target.value; renderLog(); });
    $('#logCat').onchange = function (e) { logFilter.cat = e.target.value; renderLog(); };
    $('#expCsv').onclick = function () { exportCSV(mk); };
    $('#expWa').onclick = function () { copyText(whatsappReport(mk), 'اتنسخ ملخص الشهر ✅'); };
    $('#expPrint').onclick = function () { buildPrintReport(mk); window.print(); };
  }

  function renderLog() {
    var box = $('#logBox'); if (!box) return;
    var list = monthEvents(targetMonth).filter(function (e) {
      if (logFilter.cat !== 'all' && effCat(e) !== logFilter.cat) return false;
      if (logFilter.q) {
        var hay = (e.service_number + ' ' + (e.subtype || '') + ' ' + (e.note || '') + ' ' + e.date).toLowerCase();
        if (hay.indexOf(logFilter.q.toLowerCase()) === -1) return false;
      }
      return true;
    }).sort(function (a, b) { return (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')); });
    box.innerHTML = '<p class="muted small log-count" role="status">عرض ' + esc(list.length) + ' من ' + esc(monthEvents(targetMonth).length) + ' عملية في الشهر' + (logFilter.cat !== 'all' || logFilter.q ? ' (بعد البحث والفلترة)' : '') + '</p>' + (list.length ? list.map(function (e) {
      return '<div class="kv"><span>' + esc(S.fmtDate(e.date)) + ' — <b>' + esc(e.service_number || 'بدون رقم') + '</b> — ' + esc(e.subtype || CAT_LABEL[effCat(e)]) +
        (e.reversed ? ' <span class="badge amber">عكسية</span>' : '') + (e.device_attach ? ' <span class="badge">+ جهاز</span>' : '') + (e.attach_only ? ' <span class="badge">إيجار CPE</span>' : '') +
        (e.gold_candidate && !e.gold_confirmed ? (isAdmin() ? ' <button class="btn sm" data-gold="' + esc(e.id) + '">⭐ تأكيد Gold</button>' : ' <span class="badge amber">مرشح Gold</span>') : '') +
        (e.gold_confirmed ? ' <span class="badge green">Gold مؤكد</span>' : '') +
        '<br><span class="muted small">' + esc(e.note || '') + ' ' + (e.source === 'import' ? 'من الشيت' : 'يدوي') + '</span></span>' +
        '<b>' + S.fmtMoney(e.amount) + ' ج' + (isAdmin() ? '<br><button class="btn ghost sm" data-edit-ev="' + esc(e.id) + '">تعديل</button> <button class="btn ghost sm" data-del-ev="' + esc(e.id) + '">حذف</button>' : '') + '</b></div>';
    }).join('') : '<div class="empty">لا توجد عمليات مطابقة للبحث أو الفلترة الحالية — جرّب مسح البحث أو تغيير الفئة.</div>');
    if (!isAdmin()) return;
    $all('[data-gold]', box).forEach(function (b) { b.onclick = function () { var e = state.events.find(function (x) { return x.id === b.dataset.gold; }); if (e) { e.gold_confirmed = true; S.saveAll(); toast('اتحسبت WE Gold ⭐'); renderTarget($('#view')); } }; });
    $all('[data-del-ev]', box).forEach(function (b) {
      b.onclick = function () {
        confirmModal('حذف العملية دي من سجل المبيعات؟', { title: 'حذف عملية', okLabel: 'احذف', danger: true }).then(function (ok) {
          if (!ok) return;
          state.events = state.events.filter(function (x) { return x.id !== b.dataset.delEv; }); S.saveAll(); renderTarget($('#view'));
        });
      };
    });
    $all('[data-edit-ev]', box).forEach(function (b) { b.onclick = function () { openEventEditor(b.dataset.editEv); }; });
  }
  function openEventEditor(id) {
    var e = state.events.find(function (x) { return x.id === id; }); if (!e) return;
    openModal('<h2>تعديل عملية</h2>' +
      '<label class="lbl">الفئة</label><select id="eeCat">' + TARGET_CATS.filter(function (c) { return c.id !== 'revenue'; }).map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.label) + '</option>'; }).join('') + '</select>' +
      '<label class="lbl">رقم الخدمة</label><input id="eeNum" value="' + esc(e.service_number || '') + '">' +
      '<label class="lbl">التاريخ</label><input id="eeDate" type="date" value="' + esc(e.date || '') + '">' +
      '<label class="lbl">المبلغ (جنيه)</label><input id="eeAmt" type="number" step="0.01" value="' + esc(e.amount || 0) + '">' +
      '<label class="lbl">ملاحظة</label><input id="eeNote" value="' + esc(e.note || '') + '">' +
      '<div class="actions"><button class="btn" id="eeSave">حفظ</button></div>');
    $('#eeCat').value = effCat(e);
    $('#eeSave').onclick = function () {
      e.category = $('#eeCat').value; e.gold_confirmed = e.category === 'gold'; if (e.category === 'gold') e.category = 'mobile';
      e.service_number = $('#eeNum').value.trim(); e.date = $('#eeDate').value || e.date;
      e.amount = parseFloat($('#eeAmt').value) || 0; e.note = $('#eeNote').value.trim();
      S.saveAll(); closeModal(); toast('اتحفظت ✅'); renderTarget($('#view'));
    };
  }
  function openManualAdd() {
    openModal('<h2>➕ إضافة بيع يدوي</h2>' +
      '<label class="lbl">الفئة</label><select id="maCat">' + TARGET_CATS.filter(function (c) { return c.id !== 'revenue'; }).map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.icon) + ' ' + esc(c.label) + '</option>'; }).join('') + '</select>' +
      '<label class="lbl">نوع العملية</label><input id="maSub" placeholder="مثال: خط أرضي جديد / WE Gold 600">' +
      '<label class="lbl">رقم الخدمة (موبايل/أرضي/محفظة)</label><input id="maNum" placeholder="01xxxxxxxxx">' +
      '<label class="lbl">التاريخ</label><input id="maDate" type="date" value="' + esc(todayISO()) + '">' +
      '<label class="lbl">المبلغ (جنيه)</label><input id="maAmt" type="number" step="0.01" value="0">' +
      '<label class="lbl">ملاحظة / عنوان (لـ FBB وFV)</label><input id="maNote">' +
      '<div class="actions"><button class="btn" id="maSave">حفظ البيع</button></div>');
    $('#maSave').onclick = function () {
      var cat = $('#maCat').value;
      var saleDate = $('#maDate').value || todayISO(); /* capture before closeModal() wipes the form */
      state.events.push({ id: uid(), category: cat === 'gold' ? 'mobile' : cat, gold_confirmed: cat === 'gold', gold_candidate: cat === 'gold', subtype: $('#maSub').value.trim() || CAT_LABEL[cat], service_number: $('#maNum').value.trim(), date: saleDate, time: '', amount: parseFloat($('#maAmt').value) || 0, note: $('#maNote').value.trim(), source: 'manual', txn_ids: [], components: [], created_at: new Date().toISOString() });
      S.saveAll(); closeModal(); toast('اتسجل البيع ✅'); targetMonth = saleDate.slice(0, 7); renderTarget($('#view'));
    };
  }
  function openTargetsEditor() {
    var mk = targetMonth, tg = targetsFor(mk);
    openModal('<h2>✏️ تارجت ' + esc(mk) + ' والحوافز</h2>' + TARGET_CATS.map(function (c) {
      return '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><div><label class="lbl">' + esc(c.icon) + ' تارجت ' + esc(c.label) + '</label><input type="number" id="tg-' + esc(c.id) + '" value="' + esc(tg[c.id] || '') + '" placeholder="0"></div>' +
        '<div><label class="lbl">حافز الوحدة (جنيه)</label><input type="number" step="0.01" id="inc-' + esc(c.id) + '" value="' + esc(state.settings.incentives[c.id] || '') + '" placeholder="0"></div></div>';
    }).join('') + '<p class="muted small">الحوافز تقديرية حسب المعدلات اللي تدخلها بنفسك — السيستم لا يفترض أي معدلات.</p><div class="actions"><button class="btn" id="tgSave">حفظ</button></div>');
    $('#tgSave').onclick = function () {
      var nt = {};
      TARGET_CATS.forEach(function (c) {
        var v = parseFloat($('#tg-' + c.id).value); if (v > 0) nt[c.id] = v;
        var iv = parseFloat($('#inc-' + c.id).value); if (iv > 0) state.settings.incentives[c.id] = iv; else delete state.settings.incentives[c.id];
      });
      state.settings.targets[mk] = nt; S.saveAll(); closeModal(); toast('اتحفظ التارجت ✅'); renderTarget($('#view'));
    };
  }
  function drawTargetCharts(mk) {
    /* the text table below renders even if Chart.js failed to load */
    var hasChart = typeof Chart !== 'undefined';
    var evs = monthEvents(mk).filter(countsAsUnit);
    var wd = workingDays(mk), days = wd.daysInMonth;
    var daily = new Array(days).fill(0);
    evs.forEach(function (e) { var d = +e.date.slice(8, 10); if (d >= 1 && d <= days) daily[d - 1]++; });
    var labels = daily.map(function (_, i) { return i + 1; });
    var cum = [], s = 0; daily.forEach(function (v) { s += v; cum.push(s); });
    var totalTarget = TARGET_CATS.slice(0, 5).reduce(function (a, c) { return a + (targetsFor(mk)[c.id] || 0); }, 0);
    var ideal = labels.map(function (d) { return Math.round(totalTarget * d / days * 100) / 100; });
    /* P0 audit fix: chart colors come from the design tokens so every
       series keeps >=3:1 (non-text) and legend/tick text >=4.5:1 in
       BOTH themes. The old hardcoded #5B2C83 cumulative line measured
       1.72:1 on the dark surface; --secondary-text is #7029C7 on
       light and #D3A6FF on dark (WE purple family, identity intact). */
    var cs = (typeof getComputedStyle === 'function') ? getComputedStyle(document.documentElement) : null;
    function tok(name, fallback) { var v = cs ? cs.getPropertyValue(name).trim() : ''; return v || fallback; }
    var colLine = tok('--secondary-text', '#7029C7');
    var colIdeal = tok('--accent-text', '#B52A86');
    var colBar = tok('--secondary-text', '#7029C7');
    var colText = tok('--text-secondary', '#696673');
    var colGrid = tok('--border', '#E3E0EC');
    if (hasChart && Chart.defaults) { Chart.defaults.color = colText; Chart.defaults.borderColor = colGrid; }
    var axisOpts = { ticks: { color: colText }, grid: { color: colGrid } };
    if (hasChart) charts.daily = new Chart($('#chDaily'), { type: 'bar', data: { labels: labels, datasets: [{ label: 'وحدات مباعة يوميًا', data: daily, backgroundColor: colBar }] }, options: { plugins: { title: { display: true, text: 'المبيعات اليومية (وحدات)' }, legend: { labels: { color: colText } } }, scales: { x: axisOpts, y: Object.assign({ beginAtZero: true, ticks: { stepSize: 1, color: colText } }, { grid: { color: colGrid } }) } } });
    if (hasChart) charts.cum = new Chart($('#chCum'), { type: 'line', data: { labels: labels, datasets: [{ label: 'التراكمي الفعلي', data: cum, borderColor: colLine, backgroundColor: colLine, borderWidth: 2.5, pointRadius: 2, fill: false }, { label: 'المعدل المثالي للتارجت', data: ideal, borderColor: colIdeal, backgroundColor: colIdeal, borderWidth: 2.5, borderDash: [5, 5], pointRadius: 0, fill: false }] }, options: { plugins: { title: { display: true, text: 'التراكمي مقابل المعدل المثالي' }, legend: { labels: { color: colText } } }, scales: { x: axisOpts, y: axisOpts } } });
    var mixCats = TARGET_CATS.slice(0, 7).filter(function (c) { return achieved(mk, c.id) > 0; });
    var isDark = document.documentElement.dataset.theme === 'dark';
    var mixCols = [colLine, colIdeal, isDark ? '#6ea8ff' : '#2f6fd6', isDark ? '#2fbf71' : '#1e9e62', isDark ? '#e08a00' : '#a85e00', tok('--primary-text', '#5125A8'), colText];
    if (hasChart) charts.mix = new Chart($('#chMix'), { type: 'doughnut', data: { labels: mixCats.map(function (c) { return c.label; }), datasets: [{ data: mixCats.map(function (c) { return achieved(mk, c.id); }), backgroundColor: mixCols, borderColor: tok('--surface', '#FFFFFF'), borderWidth: 2 }] }, options: { plugins: { title: { display: true, text: 'توزيع الوحدات' }, legend: { labels: { color: colText } } } } });
    var salesRev = monthEvents(mk).reduce(function (a, e) { return a + Math.abs(e.amount || 0); }, 0);
    var preRev = monthPayments(mk).reduce(function (a, p) { return a + Math.abs(p.amount || 0); }, 0);
    if (hasChart) charts.rev = new Chart($('#chRev'), { type: 'bar', data: { labels: ['مبيعات', 'مدفوعات'], datasets: [{ label: 'جنيه', data: [Math.round(salesRev), Math.round(preRev)], backgroundColor: [colBar, '#1e9e62'] }] }, options: { plugins: { title: { display: true, text: 'الإيراد: مبيعات مقابل مدفوعات' }, legend: { labels: { color: colText } } }, scales: { x: axisOpts, y: axisOpts } } });
    /* Text alternative: the same numbers as a toggleable table, so the
       charts are never the only way to read the month (WCAG non-text
       content). Days with zero sales are collapsed into ranges. */
    var cdt = $('#chartDataTable');
    if (cdt) {
      /* D9: header cells carry scope so row/column association is
         programmatic (day + category cells are row headers) */
      var rows = labels.map(function (d, i) { return '<tr><th scope="row">' + d + '</th><td>' + daily[i] + '</td><td>' + cum[i] + '</td><td>' + ideal[i] + '</td></tr>'; }).join('');
      var mixRows = mixCats.map(function (c) { return '<tr><th scope="row">' + esc(c.label) + '</th><td>' + achieved(mk, c.id) + '</td></tr>'; }).join('');
      cdt.innerHTML =
        '<p class="muted small">إجمالي وحدات الشهر حتى الآن: <b>' + cum[cum.length - 1] + '</b>' + (totalTarget ? ' من تارجت ' + totalTarget + ' (' + Math.round(cum[cum.length - 1] / totalTarget * 100) + '%)' : '') + '. إيراد المبيعات ' + S.fmtMoney(salesRev) + ' ج، والمدفوعات ' + S.fmtMoney(preRev) + ' ج.</p>' +
        '<div class="tblwrap"><table class="tbl"><caption>المبيعات اليومية والتراكمي مقابل المعدل المثالي</caption><thead><tr><th scope="col">اليوم</th><th scope="col">وحدات اليوم</th><th scope="col">التراكمي الفعلي</th><th scope="col">المعدل المثالي</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
        (mixRows ? '<div class="tblwrap"><table class="tbl"><caption>توزيع الوحدات على الفئات</caption><thead><tr><th scope="col">الفئة</th><th scope="col">الوحدات</th></tr></thead><tbody>' + mixRows + '</tbody></table></div>' : '');
    }
    var bestDay = daily.indexOf(Math.max.apply(null, daily.concat([0]))) + 1;
    var fvNums = {}; monthEvents(mk).forEach(function (e) { if (effCat(e) === 'fv') fvNums[window.WEParser.digitsOf(e.service_number) + '|' + e.date] = true; });
    var pairs = 0, seen = {};
    monthEvents(mk).forEach(function (e) { if (effCat(e) === 'fbb') { var k = window.WEParser.digitsOf(e.service_number) + '|' + e.date; if (fvNums[k] && !seen[k]) { pairs++; seen[k] = true; } } });
    var il = $('#insightsLine');
    if (il) il.textContent = (daily[bestDay - 1] ? '💡 أفضل يوم: ' + bestDay + ' (' + daily[bestDay - 1] + ' وحدة)' : '💡 لسه مفيش مبيعات الشهر ده') + ' — بيع مشترك (أرضي + إنترنت لنفس الرقم): ' + pairs + ' حالة.';
  }
  function whatsappReport(mk) {
    var L = ['📊 تقرير تارجت ' + mk + ' — سنترال أسوان الرئيسي'];
    TARGET_CATS.forEach(function (c) {
      var p = pace(mk, c.id);
      L.push(c.icon + ' ' + c.label + ': ' + (c.id === 'revenue' ? S.fmtMoney(p.achieved) + ' ج' : p.achieved) + ' / ' + (p.target ? (c.id === 'revenue' ? S.fmtMoney(p.target) + ' ج' : p.target) : '—') + (p.target ? ' (' + Math.round(p.pct * 100) + '%) متبقي ' + (c.id === 'revenue' ? S.fmtMoney(p.remaining) + ' ج' : p.remaining) : ''));
    });
    L.push('الإيراد الكلي: ' + S.fmtMoney(achieved(mk, 'revenue')) + ' ج');
    return L.join('\n');
  }
  function exportCSV(mk) {
    var rows = [['التاريخ', 'رقم الخدمة', 'الفئة', 'نوع العملية', 'المبلغ', 'المصدر', 'ملاحظة']];
    monthEvents(mk).forEach(function (e) { rows.push([S.fmtDate(e.date), e.service_number || '', CAT_LABEL[effCat(e)] || effCat(e), e.subtype || '', e.amount, e.source === 'import' ? 'شيت' : 'يدوي', e.note || '']); });
    var csv = '\uFEFF' + rows.map(function (r) { return r.map(function (c) { var s = String(c); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; /* neutralize spreadsheet formula injection */ return '"' + s.replace(/"/g, '""') + '"'; }).join(','); }).join('\n');
    download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'we-sales-' + mk + '.csv');
  }
  function buildPrintReport(mk) {
    $('#printReport').innerHTML = '<h2>تقرير تارجت ' + esc(mk) + '</h2><pre style="font-family:inherit;white-space:pre-wrap">' + esc(whatsappReport(mk)) + '</pre>' +
      '<table class="tbl"><tr><th>التاريخ</th><th>الرقم</th><th>الفئة</th><th>العملية</th><th>المبلغ</th></tr>' +
      monthEvents(mk).map(function (e) { return '<tr><td>' + esc(S.fmtDate(e.date)) + '</td><td>' + esc(e.service_number || '') + '</td><td>' + esc(CAT_LABEL[effCat(e)] || '') + '</td><td>' + esc(e.subtype || '') + '</td><td>' + S.fmtMoney(e.amount) + '</td></tr>'; }).join('') + '</table>';
  }

  /* ---------- Excel import ---------- */
  var importState = null;
  function handleImport(file) {
    var prog = $('#importProgress');
    prog.innerHTML = '<ol class="imp-steps" aria-label="خطوات استيراد شيت BSS"><li class="done"><span class="imp-n">✓</span>اختيار الشيت</li><li class="on" aria-current="step"><span class="imp-n">2</span>معاينة ومراجعة</li><li><span class="imp-n">3</span>تأكيد الحفظ</li></ol><p class="imp-status">⏳ جارٍ قراءة الملف وتصنيف العمليات…</p><div class="progress" id="impProgressBar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="5" aria-label="تقدم قراءة ملف الاستيراد"><i id="impBar" style="width:5%"></i></div>';
    var reader = new FileReader();
    reader.onload = function (e) {
      /* Phase 9: SheetJS is lazy-loaded — await the loader instead of
         racing a synchronous typeof check (closes the residual race
         flagged by the security agent). */
      var ensure = (window.WESMARTEnsureXlsx ? window.WESMARTEnsureXlsx() : Promise.resolve());
      ensure.then(function () { parseImport(e); }).catch(function () {
        prog.innerHTML = '<div class="alert err" role="alert">تعذر تحميل مكتبة قراءة ملفات Excel — اتأكد من اتصال الإنترنت وحدّث الصفحة.</div>';
      });
    };
    function parseImport(e) {
      try {
        if (typeof XLSX === 'undefined') { prog.innerHTML = '<div class="alert err" role="alert">تعذر تحميل مكتبة قراءة ملفات Excel — اتأكد من اتصال الإنترنت وحدّث الصفحة.</div>'; return; }
        var wb = XLSX.read(new Uint8Array(e.target.result), { type: 'array', cellDates: true });
        /* prototype-pollution guard (CVE-2023-30533 class): refuse
           workbooks whose sheet names target Object.prototype keys */
        for (var sni = 0; sni < wb.SheetNames.length; sni++) {
          var sn = String(wb.SheetNames[sni]);
          if (sn === '__proto__' || sn === 'constructor' || sn === 'prototype') { prog.innerHTML = '<div class="alert err" role="alert">الملف ده مش سليم — ارفع شيت BSS الأصلي.</div>'; return; }
        }
        var ws = wb.Sheets[wb.SheetNames[0]];
        var aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
        var hi = window.WEParser.detectHeaderRow(aoa);
        if (hi === -1) { prog.innerHTML = '<div class="alert err" role="alert">مش لاقي صف العناوين في الشيت. تأكد إنه شيت معاملات BSS.</div>'; return; }
        var rows = [], total = aoa.length - hi - 1, chunk = 800, start = hi + 1;
        function step() {
          var slice = [aoa[hi]].concat(aoa.slice(start, Math.min(start + chunk, aoa.length)));
          rows = rows.concat(window.WEParser.rowsFromAOA(slice).rows);
          start += chunk;
          var pct = Math.min(100, Math.round((start - hi) / Math.max(1, total) * 100));
          var bar = $('#impBar'); if (bar) bar.style.width = pct + '%';
          var pbar = $('#impProgressBar'); if (pbar) pbar.setAttribute('aria-valuenow', String(pct));
          if (start < aoa.length) { setTimeout(step, 0); return; }
          finishImport(file, rows);
        }
        step();
      } catch (err) { prog.innerHTML = '<div class="alert err" role="alert">حصلت مشكلة في قراءة الملف: ' + esc(err.message) + '</div>'; }
    };
    reader.readAsArrayBuffer(file);
  }
  function knownTxnIds() {
    var m = {};
    state.events.forEach(function (e) { (e.txn_ids || []).forEach(function (t) { if (t) m[t] = true; }); });
    state.payments.forEach(function (p) { if (p.txn) m[p.txn] = true; });
    return m;
  }
  function finishImport(file, rows) {
    var res = window.WEParser.classifyRows(rows, { goldThreshold: state.settings.goldThreshold, knownTxnIds: knownTxnIds(), descMappings: state.mappings });
    importState = { file: file.name, res: res, rows: rows };
    $('#importProgress').innerHTML = '';
    openImportPreview();
  }
  function observedNotes(res) {
    var notes = [], o = res.observed;
    var plans = Object.keys(o.mobilePlans);
    if (plans.length) notes.push('مكونات سعر خط موبايل ظهرت في الشيت: ' + plans.map(function (p) { return p + ' ج (×' + o.mobilePlans[p] + ')'; }).join('، ') + ' — قارنها بأسعار الخطوط في الأنظمة وعدّل من صفحة الباقة لو تغيرت.');
    var fvT = Object.keys(o.fvClusterTotals);
    if (fvT.length) {
      var ardySys = S.getSystem('we-ardy-home');
      var ardy = ardySys ? S.visiblePackages(ardySys).filter(function (p) { return p.period === 'monthly'; }).map(function (p) { return p.name + ': ' + S.fmtMoney(S.setupOf(p)); }).join('، ') : '';
      notes.push('إجمالي حزم الخط الأرضي في الشيت: ' + fvT.map(function (p) { return p + ' ج (×' + o.fvClusterTotals[p] + ')'; }).join('، ') + '. تكلفة التعاقد في الشيت: ' + ardy + '.');
    }
    var dev = Object.keys(o.deviceAmounts);
    if (dev.length) {
      var airSys = S.getSystem('we-air');
      var devPrices = airSys ? (airSys.devices || []).map(function (p) { return p.name + ' بـ' + S.fmtMoney(S.priceOf(p)); }).join('، ') : '';
      notes.push('مبالغ أجهزة ظهرت: ' + dev.map(function (p) { return p + ' ج (×' + o.deviceAmounts[p] + ')'; }).join('، ') + ' — أسعار الأجهزة في الشيت: ' + devPrices + '.');
    }
    var fees = Object.keys(o.fbbOfferFees).filter(function (f) { return +f > 150; });
    if (fees.length) notes.push('رسوم عرض الإنترنت (Offer Sale Fee): ' + fees.map(function (p) { return p + ' ج (×' + o.fbbOfferFees[p] + ')'; }).join('، ') + '.');
    return notes;
  }
  function openImportPreview() {
    var res = importState.res, s = res.stats, c = s.counts;
    var unclByDesc = {};
    res.unclassified.forEach(function (u, i) { var k = u.descs.join(' + '); (unclByDesc[k] = unclByDesc[k] || []).push(i); });
    openModal('<h2>📥 معاينة الاستيراد — ' + esc(importState.file) + '</h2>' +
      '<ol class="imp-steps" aria-label="خطوات استيراد شيت BSS"><li class="done"><span class="imp-n">✓</span>اختيار الشيت</li><li class="on" aria-current="step"><span class="imp-n">2</span>معاينة ومراجعة</li><li><span class="imp-n">3</span>تأكيد الحفظ</li></ol>' +
      '<div class="imp-chips" role="status">' +
      '<span class="imp-chip">صفوف الشيت <b>' + esc(s.rowsTotal) + '</b></span>' +
      '<span class="imp-chip">مكرر تم تخطيه <b>' + esc(s.duplicatesSkipped) + '</b></span>' +
      '<span class="imp-chip">إيراد كلي <b>' + S.fmtMoney(s.totalRevenue) + ' ج</b></span>' +
      '<span class="imp-chip">عمليات مكتشفة <b>' + esc(res.events.length) + '</b></span>' +
      (res.unclassified.length ? '<span class="imp-chip warn">غير مصنفة <b>' + esc(res.unclassified.length) + '</b></span>' : '') + '</div>' +
      '<p>☎️ FV: <b>' + esc(c.fv) + '</b> — 🌐 FBB: <b>' + esc(c.fbb) + '</b> — 📱 موبايل: <b>' + esc(c.mobile) + '</b> (مرشح Gold: ' + esc(c.goldCandidates) + ') — 🖥️ أجهزة: <b>' + esc(c.device) + '</b> — 🧰 خدمات: <b>' + esc(c.service) + '</b> — بيع مشترك: <b>' + esc(s.crossSellPairs) + '</b>' + (c.reversed ? ' — <span class="badge amber">عمليات عكسية: ' + esc(c.reversed) + '</span>' : '') + '</p>' +
      '<p class="muted small">مبيعات: ' + S.fmtMoney(s.salesRevenue) + ' ج — مدفوعات: ' + S.fmtMoney(s.prepayRevenue) + ' ج. راجع العمليات وعدّل أو استبعد قبل الحفظ. أسماء العملاء لا تُحفظ أبدًا.</p>' +
      '<h2 class="h-sec">العمليات المكتشفة (' + res.events.length + ')</h2><p class="muted small">راجع كل عملية: شيل علامة «حفظ» لاستبعادها، وعدّل الفئة أو أكّد Gold قبل الحفظ.</p><div class="tblwrap imp-scroll"><table class="tbl import-tbl"><thead><tr><th scope="col">حفظ</th><th scope="col">التاريخ</th><th scope="col">الرقم</th><th scope="col">الفئة</th><th scope="col">العملية</th><th scope="col">المبلغ</th></tr></thead><tbody>' +
      res.events.map(function (e, i) {
        return '<tr><td><label class="chk"><input type="checkbox" data-inc="' + esc(i) + '" checked></label></td><td>' + esc(S.fmtDate(e.date)) + '</td><td>' + esc(e.service_number) + '</td>' +
          '<td><select data-cat-sel="' + esc(i) + '">' + TARGET_CATS.filter(function (x) { return x.id !== 'revenue'; }).map(function (x) { return '<option value="' + esc(x.id) + '"' + (effCat(e) === x.id ? ' selected' : '') + '>' + esc(x.label) + '</option>'; }).join('') + '</select>' +
          (e.gold_candidate ? '<label class="chk"><input type="checkbox" data-goldchk="' + esc(i) + '"> ⭐ Gold مؤكد</label>' : '') + '</td>' +
          '<td>' + esc(e.subtype || '') + (e.reversed ? ' <span class="badge amber">عكسية</span>' : '') + (e.attach_only ? ' <span class="badge">CPE</span>' : '') + '<br><span class="muted small">' + e.components.map(function (x) { return esc(x.desc) + ' ' + esc(x.amount); }).join(' + ') + '</span></td>' +
          '<td>' + S.fmtMoney(e.amount) + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      (Object.keys(unclByDesc).length ? '<h2 class="h-sec">⚠️ عمليات غير مصنفة (' + res.unclassified.length + ')</h2><p class="muted small">صنّف كل نوع مرة واحدة وسيتم تذكّره في الشيتات الجاية.</p>' +
        Object.keys(unclByDesc).map(function (k, gi) {
          return '<div class="card"><b>' + esc(k) + '</b> <span class="muted small">(' + unclByDesc[k].length + ' عملية)</span>' +
            '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><select data-mapcat="' + esc(gi) + '"><option value="">اختر الفئة…</option>' +
            TARGET_CATS.filter(function (x) { return x.id !== 'revenue'; }).map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.label) + '</option>'; }).join('') +
            '<option value="revenue">إيراد فقط</option><option value="ignore">تجاهل</option></select>' +
            '<input data-mapsub="' + esc(gi) + '" placeholder="اسم العملية (اختياري)"></div>' +
            '<label class="chk"><input type="checkbox" data-mapsave="' + esc(gi) + '" checked> احفظ كقاعدة للشيتات الجاية</label></div>';
        }).join('') : '') +
      '<h2 class="h-sec">💡 ملاحظات أسعار من الشيت</h2>' + observedNotes(res).map(function (n) { return '<div class="alert warn">' + esc(n) + '</div>'; }).join('') +
      '<p class="muted small">الملاحظات اقتراحات فقط — الأسعار لا تتغير تلقائيًا. عدّل أي سعر من صفحة الباقة.</p>' +
      '<p class="muted small imp-confirm-note">الخطوة 3 — تأكيد الحفظ: العمليات المعلّمة بس هي اللي هتتسجل في التارجت. الإلغاء مش بيحفظ أي حاجة.</p><div class="actions"><button class="btn" id="impConfirm">✅ حفظ الاستيراد</button><button class="btn ghost" id="impCancel">إلغاء</button></div>');
    importState.unclGroups = Object.keys(unclByDesc).map(function (k) { return { key: k, idxs: unclByDesc[k] }; });
    $('#impCancel').onclick = closeModal;
    $('#impConfirm').onclick = confirmImport;
  }
  function confirmImport() {
    var res = importState.res;
    var savedEvents = 0;
    res.events.forEach(function (e, i) {
      var inc = $('[data-inc="' + i + '"]'); if (inc && !inc.checked) return;
      var sel = $('[data-cat-sel="' + i + '"]');
      var cat = sel ? sel.value : e.category;
      var goldChk = $('[data-goldchk="' + i + '"]');
      var ev = JSON.parse(JSON.stringify(e));
      ev.id = uid(); ev.created_at = new Date().toISOString();
      ev.gold_confirmed = cat === 'gold' || (goldChk && goldChk.checked);
      ev.category = cat === 'gold' ? 'mobile' : cat;
      state.events.push(ev); savedEvents++;
    });
    var savedPays = 0;
    res.payments.forEach(function (p) { state.payments.push(Object.assign({ id: uid() }, p)); savedPays++; });
    (importState.unclGroups || []).forEach(function (g, gi) {
      var sel = $('[data-mapcat="' + gi + '"]'); if (!sel || !sel.value) return;
      var sub = ($('[data-mapsub="' + gi + '"]') || {}).value || '';
      var saveRule = $('[data-mapsave="' + gi + '"]');
      g.idxs.forEach(function (ui) {
        var u = res.unclassified[ui];
        if (sel.value !== 'ignore') {
          state.events.push({ id: uid(), category: sel.value === 'gold' ? 'mobile' : sel.value, gold_confirmed: sel.value === 'gold', subtype: sub || u.descs[0], service_number: u.service_number, date: u.date, time: u.time, amount: Math.abs(u.amount), signed_amount: u.amount, reversed: u.amount < 0, revenue_only: sel.value === 'revenue', txn_ids: u.txn_ids, components: u.components, source: 'import', created_at: new Date().toISOString() });
          savedEvents++;
        }
        if (saveRule && saveRule.checked) u.descs.forEach(function (d) { state.mappings[window.WEParser.descNorm(d)] = { category: sel.value, subtype: sub || d }; });
      });
    });
    state.importsLog.push({ id: uid(), filename: importState.file, imported_at: new Date().toISOString(), rows_total: res.stats.rowsTotal, events_created: savedEvents, payments_created: savedPays, duplicates_skipped: res.stats.duplicatesSkipped });
    S.saveAll(); closeModal();
    toast('اتحفظ الاستيراد: ' + savedEvents + ' عملية بيع ✅');
    if (res.events.length && res.events[0].date) targetMonth = res.events[0].date.slice(0, 7);
    renderTarget($('#view'));
  }

  /* ---------- general services ---------- */
  function renderGeneral(el) {
    el.innerHTML = '<h1 class="view-title">📄 خدمات عامة</h1>' +
      '<div class="chips">' + [['codes', '📟 أكواد عامة'], ['procs', '🧭 إجراءات عامة'], ['fees', '💰 رسوم عامة']].map(function (t) {
        return '<button class="chip' + (generalTab === t[0] ? ' active' : '') + '" data-tab="' + esc(t[0]) + '">' + esc(t[1]) + '</button>';
      }).join('') + '<button class="chip" id="genForms">📄 مكتبة النماذج</button></div>' +
      '<div class="card"><input id="genQ" placeholder="ابحث…" value="' + esc(generalQ) + '"></div><div id="genBox"></div>';
    $all('[data-tab]').forEach(function (b) { b.onclick = function () { generalTab = b.dataset.tab; renderGeneral(el); }; });
    $('#genForms').onclick = function () { go('forms'); };
    $('#genQ').addEventListener('input', function (e) { generalQ = e.target.value; renderGeneralBox(); });
    renderGeneralBox();
  }
  function renderGeneralBox() {
    var box = $('#genBox'); if (!box) return;
    var q = window.WESearch.normalize(generalQ);
    function match(txt) { return !q || window.WESearch.normalize(txt).indexOf(q) !== -1; }
    if (generalTab === 'codes') {
      var groups = {};
      (state.K.general.codes || []).filter(function (c) { return match(c.code + ' ' + c.service + ' ' + c.category); }).forEach(function (c) { (groups[c.category] = groups[c.category] || []).push(c); });
      box.innerHTML = '<p class="muted small">دي الأكواد العامة. أكواد كل نظام هتلاقيها في صفحة النظام نفسه.</p>' + (Object.keys(groups).map(function (g) {
        return '<div class="card"><h2 class="h-sec">' + dtk('gencode:' + (state.K.general.codes || []).indexOf(groups[g][0]) + ':category', g) + '</h2>' + groups[g].map(function (c) {
          return '<div class="kv"><span>' + dtk('gencode:' + (state.K.general.codes || []).indexOf(c) + ':service', c.service) + '</span><span>' + ussdCopy(c.code, 'gencode:' + (state.K.general.codes || []).indexOf(c) + ':value') + '</span></div>';
        }).join('') + '</div>';
      }).join('') || '<div class="empty">لا توجد أكواد مطابقة.</div>');
    } else if (generalTab === 'procs') {
      box.innerHTML = '<h2 class="h-sec">إجراءات عامة</h2>' + ((state.K.general.procedures || []).filter(function (p) { return match(p.title + ' ' + (p.keywords || []).join(' ')); }).map(function (p) {
        var gi = (state.K.general.procedures || []).indexOf(p);
        return '<details class="acc"><summary>' + dtk('genproc:' + gi + ':title', p.title) + ' <span class="badge">' + dtk('genproc:' + gi + ':category', p.category) + '</span></summary><div class="body"><h3>الخطوات</h3><ol>' +
          (p.steps || []).map(function (s, si) { return '<li>' + dtk('genproc:' + gi + ':step:' + si, s) + '</li>'; }).join('') + '</ol><h3>الأوراق المطلوبة</h3>' +
          (p.documents || []).map(function (d, di) { return '<label class="chk"><input type="checkbox"> ' + dtk('genproc:' + gi + ':doc:' + di, d) + '</label>'; }).join('') +
          (p.notes ? '<p class="muted">' + dtk('genproc:' + gi + ':notes', p.notes) + '</p>' : '') +
          '<button class="btn sm" data-proccopy="' + esc(p.title) + '">📋 جهّز للعميل</button></div></details>';
      }).join('') || '<div class="empty">لا توجد إجراءات مطابقة.</div>');
    } else {
      box.innerHTML = '<div class="card"><h2 class="h-sec">رسوم عامة</h2><div class="tblwrap"><table class="tbl"><tr><th>الخدمة</th><th>المبلغ شامل الضريبة</th><th>ملاحظات</th></tr>' +
        (state.K.general.fees || []).filter(function (f) { return match(f.name); }).map(function (f) { return '<tr><td>' + dtkOr(feeTextKey(f, null), f.name) + '</td><td>' + (f.amount_incl != null ? nspan(feeNKey(f, null), S.fmtMoney(f.amount_incl) + ' ج') : (typeof f.amount === 'number' ? nspan(feeNKey(f, null), S.fmtMoney(f.amount) + ' ج') : ((f.note || f.notes) ? 'حسب الشروط' : '—'))) + '</td><td>' + ((f.notes || f.note) ? dtkOr(feeNotesKey(f, null), f.notes || f.note) : '') + '</td></tr>'; }).join('') + '</table></div></div>';
    }
    bindCopyCodes(box);
    $all('[data-proccopy]', box).forEach(function (b) { b.onclick = function () { openProcedure(b.dataset.proccopy, ''); }; });
  }

  /* ---------- forms library (built-in + cloud) ---------- */
  var DIV_LABEL = { FV: 'الخط الأرضي', FBB: 'الإنترنت المنزلي', Mobile: 'الموبايل', GEN: 'خدمات عامة' };
  /* cloud upload/delete authenticate with the signed admin token (Phase 4) */
  var cloudFormsCache = [];
  var cloudFormsError = false;

  function formFileType(f, cloud) {
    var src = String((cloud ? (f.url || f.pathname || '') : (f.file || '')) || '');
    var m = /\.([a-z0-9]{2,5})(?:\?|#|$)/i.exec(src.split('/').pop() || '');
    if (!m) return '';
    var ext = m[1].toUpperCase();
    return ext === 'JPEG' ? 'JPG' : ext;
  }
  function formPages(f) {
    if (Array.isArray(f.pages)) return f.pages.length || null;
    var n = Number(f.pages); return n > 0 ? n : null;
  }
  function formUpdated(f, cloud) {
    if (!cloud || !f.uploadedAt) return '';
    return S.fmtDate(String(f.uploadedAt).slice(0, 10));
  }
  function formMetaHtml(f, cloud) {
    var type = formFileType(f, cloud), pages = formPages(f), upd = formUpdated(f, cloud);
    return '<p class="form-meta"><span class="badge">' + esc(DIV_LABEL[f.division] || f.division) + '</span>' +
      (type ? ' <span class="badge">' + esc(type) + '</span>' : '') +
      ' <span class="badge">' + (f.size ? esc(window.WEForms.fmtSize(f.size)) : 'الحجم غير مسجل') + '</span>' +
      (pages ? ' <span class="badge">' + esc(pages) + ' صفحة</span>' : '') + '</p>' +
      '<p class="muted small form-src">المصدر: ' + (cloud ? 'سحابي — مرفوع من الإدارة' : 'رسمي مدمج في المنصة') + ' · آخر تحديث: ' + (upd ? esc(upd) : 'غير مسجل') + '</p>';
  }
  function formCard(f, cloud) {
    var docs = (f.documents || []).slice(0, 3);
    return '<div class="card form-card"><h3>' + dtk('form:' + f.id + ':title', f.title) + (cloud ? ' <span class="badge blue">☁️ سحابي</span>' : ' <span class="badge green">رسمي مدمج</span>') + '</h3>' +
      formMetaHtml(f, cloud) +
      (f.purpose ? '<p class="small">' + dtk('form:' + f.id + ':purpose', f.purpose.slice(0, 220), 220) + '</p>' : '') +
      (docs.length ? '<p class="muted small">المستندات: ' + docs.map(esc).join('، ') + ((f.documents || []).length > 3 ? '…' : '') + '</p>' : '') +
      '<div class="actions">' +
      (cloud
        ? '<button class="btn sm" data-clouddl="' + esc(f.id) + '">⬇️ تنزيل النموذج</button>'
        : '<button class="btn sm" data-formdl="' + esc(f.id) + '">⬇️ تنزيل النموذج</button>') +
      '<button class="btn ghost sm" data-form="' + esc(f.id) + '" data-cloud="' + (cloud ? '1' : '') + '">التفاصيل</button>' +
      (cloud && isAdmin() ? '<button class="btn danger sm" data-clouddel="' + esc(f.id) + '">حذف</button>' : '') + '</div></div>';
  }

  function renderForms(el) {
    el.innerHTML = salesWsHead('forms', '📄 النماذج والمستندات', 'نماذج الشركة جاهزة للتنزيل مباشرة — اختر النموذج ونزّله. النماذج السحابية ☁️ مرفوعة من الإدارة وتظهر لكل الموظفين.') +
      '<div class="chips">' + [['all', 'الكل'], ['FV', '☎️ أرضي'], ['FBB', '🌐 إنترنت'], ['Mobile', '📱 موبايل'], ['GEN', '📄 عامة']].map(function (x) {
        return '<button class="chip' + (formsFilter.div === x[0] ? ' active' : '') + '" data-fdiv="' + esc(x[0]) + '">' + esc(x[1]) + '</button>';
      }).join('') + '</div>' +
      '<div class="chips" role="group" aria-label="فلترة حسب مصدر النموذج">' + [['all', 'كل المصادر'], ['builtin', 'رسمي مدمج'], ['cloud', '☁️ سحابي']].map(function (x) {
        return '<button class="chip' + (formsFilter.src === x[0] ? ' active' : '') + '" data-fsrc="' + esc(x[0]) + '">' + esc(x[1]) + '</button>';
      }).join('') + '</div>' +
      '<div class="card"><input id="formsQ" placeholder="ابحث عن نموذج… (مثال: تنازل، إلغاء إنترنت، شريحة)" value="' + esc(formsFilter.q) + '" aria-label="بحث في النماذج"></div>' +
      (isAdmin() ? '<div class="card adminbar"><h2 class="h-sec">🛠️ رفع نموذج سحابي (مدير النظام)</h2>' +
        '<p class="muted small">النموذج المرفوع بيظهر لكل الموظفين على الرابط فورًا. الرفع بيتم بجلسة الأدمن المسجلة — مفيش كلمة سر منفصلة. الحد الأقصى الفعلي لحجم الملف 3.2 ميجا (PDF أو PNG أو JPG أو Word أو Excel).</p>' +
        '<label class="lbl">عنوان النموذج</label><input id="upTitle" placeholder="مثال: طلب جديد">' +
        '<label class="lbl">القسم</label><select id="upDiv"><option value="FV">☎️ الخط الأرضي</option><option value="FBB">🌐 الإنترنت المنزلي</option><option value="Mobile">📱 الموبايل</option><option value="GEN">📄 خدمات عامة</option></select>' +
        '<label class="lbl">الغرض</label><input id="upPurpose" placeholder="النموذج ده بيستخدم في إيه؟">' +
        '<label class="lbl">ملف النموذج (PDF أو PNG أو JPG أو Word أو Excel — بحد أقصى 3.2 ميجا)</label><input type="file" id="upFile" accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx">' +
        '<div id="upFileInfo" class="up-fileinfo" role="status"></div>' +
        '<div id="upStatus" class="up-status" role="status" aria-live="polite"></div>' +
        '<div class="up-progress" id="upProgress" role="progressbar" aria-label="تقدم رفع النموذج" hidden><i></i></div>' +
        '<div class="actions"><button class="btn sm" id="upSave">⬆️ رفع النموذج سحابيًا</button></div></div>' : '') +
      '<div id="formsBox"><p class="muted">⏳ جارٍ تحميل النماذج…</p></div>';
    bindSalesWs(el);
    $all('[data-fdiv]').forEach(function (b) { b.onclick = function () { formsFilter.div = b.dataset.fdiv; renderForms(el); }; });
    $all('[data-fsrc]').forEach(function (b) { b.onclick = function () { formsFilter.src = b.dataset.fsrc; renderForms(el); }; });
    $('#formsQ').addEventListener('input', function (e) { formsFilter.q = e.target.value; var bx = $('#formsBox'); if (bx) drawFormsList(bx); });
    if (isAdmin()) {
      var upStatus = function (msg, kind) {
        var st = $('#upStatus'); if (!st) return;
        st.className = 'up-status' + (kind ? ' ' + kind : '');
        st.textContent = msg;
      };
      $('#upFile').addEventListener('change', function (e) {
        var f = e.target.files[0], info = $('#upFileInfo');
        if (!info) return;
        if (!f) { info.textContent = ''; return; }
        var ext = (/\.([a-z0-9]{2,5})$/i.exec(f.name) || [])[1];
        var typeLbl = ext ? ext.toUpperCase() : (f.type || 'غير معروف');
        var over = f.size > 3.2 * 1024 * 1024;
        info.textContent = 'الملف المختار: ' + f.name + ' — النوع: ' + typeLbl + ' — الحجم: ' + window.WEForms.fmtSize(f.size) + (over ? ' — ⚠️ أكبر من الحد الأقصى 3.2 ميجا ومش هيترفع' : '');
        upStatus(over ? 'الملف أكبر من الحد الأقصى (3.2 ميجا) — اختر ملف أصغر.' : 'الملف جاهز — راجع البيانات واضغط «رفع النموذج سحابيًا».', over ? 'err' : '');
      });
      $('#upSave').onclick = function () {
        var f = $('#upFile').files[0];
        var title = $('#upTitle').value.trim();
        if (!title || !f) { upStatus('اكتب عنوان النموذج واختر الملف أولاً.', 'err'); toast('اكتب العنوان واختر الملف'); return; }
        if (f.size > 3.2 * 1024 * 1024) { upStatus('الملف كبير — الحد الأقصى الفعلي 3.2 ميجا.', 'err'); toast('الملف كبير — الحد الأقصى حوالي 3 ميجا'); return; }
        var b = $('#upSave'); b.disabled = true; b.textContent = '⏳ جارٍ الرفع…';
        var bar = $('#upProgress'); if (bar) bar.hidden = false;
        var upSettled = false;
        upStatus('جارٍ قراءة الملف…');
        setTimeout(function () { if (!upSettled) upStatus('جارٍ رفع النموذج سحابيًا…'); }, 300);
        window.WEForms.uploadCloudForm({ title: title, division: $('#upDiv').value, purpose: $('#upPurpose').value.trim(), file: f })
          .then(function () { upSettled = true; upStatus('✅ اترفع النموذج بنجاح وظهر لكل الموظفين.', 'ok'); toast('اترفع النموذج سحابيًا ☁️ وظهر لكل الموظفين'); cloudFormsLoaded = false; renderForms(el); })
          .catch(function (e) { upSettled = true; if (bar) bar.hidden = true; upStatus('حصلت مشكلة في الرفع: ' + e.message, 'err'); toast(e.message); b.disabled = false; b.textContent = '⬆️ رفع النموذج سحابيًا'; });
      };
    }
    renderFormsList();
  }

  var cloudFormsLoaded = false;
  function renderFormsList(force) {
    var box = $('#formsBox'); if (!box) return;
    if (cloudFormsLoaded && !force) { drawFormsList(box); return; } /* typing/filtering reuses the cache — no fetch per keystroke */
    window.WEForms.listCloudForms().then(function (cloud) {
      cloudFormsCache = cloud; cloudFormsError = false; cloudFormsLoaded = true;
      drawFormsList(box);
    }).catch(function () {
      cloudFormsCache = []; cloudFormsError = true; cloudFormsLoaded = true;
      drawFormsList(box);
    });
  }
  function drawFormsList(box) {
    var q = window.WESearch.normalize(formsFilter.q);
    function match(f, cloud) {
      if (formsFilter.div !== 'all' && f.division !== formsFilter.div) return false;
      if (formsFilter.src === 'cloud' && !cloud) return false;
      if (formsFilter.src === 'builtin' && cloud) return false;
      if (!q) return true;
      return window.WESearch.normalize(f.title + ' ' + (f.purpose || '') + ' ' + (f.keywords || []).join(' ')).indexOf(q) !== -1;
    }
    var byDiv = {};
    (state.K.general.forms || []).filter(function (f) { return match(f, false); }).forEach(function (f) { (byDiv[f.division] = byDiv[f.division] || []).push({ f: f, cloud: false }); });
    cloudFormsCache.filter(function (f) { return match(f, true); }).forEach(function (f) { (byDiv[f.division] = byDiv[f.division] || []).unshift({ f: f, cloud: true }); });
    var formsShown = Object.keys(byDiv).reduce(function (a, d) { return a + byDiv[d].length; }, 0);
    var html = cloudFormsError ? '<div class="alert warn">تعذر تحميل النماذج السحابية (ممكن تكون غير متصل بالإنترنت) — النماذج الأساسية ظاهرة تحت.</div>' : '';
    ['FV', 'FBB', 'Mobile', 'GEN'].forEach(function (d) {
      if (byDiv[d] && byDiv[d].length) html += '<h2 class="grouphead">' + esc(DIV_LABEL[d]) + ' (' + byDiv[d].length + ')</h2><div class="grid cols2">' + byDiv[d].map(function (x) { return formCard(x.f, x.cloud); }).join('') + '</div>';
    });
    box.innerHTML = (html ? '<p class="muted small forms-count" role="status">عرض ' + esc(formsShown) + ' نموذج' + (formsFilter.div !== 'all' || formsFilter.src !== 'all' || formsFilter.q ? ' بعد البحث والفلترة' : '') + '</p>' + html : '<div class="empty">لا توجد نماذج مطابقة للبحث أو الفلترة الحالية — جرّب مسح البحث أو تغيير القسم أو المصدر.</div>');
    $all('[data-formdl]', box).forEach(function (b) {
      b.onclick = function () {
        b.disabled = true; b.textContent = '⏳ جارٍ التنزيل…';
        var done = function () { b.disabled = false; b.textContent = '⬇️ تنزيل النموذج'; };
        var f = (state.K.general.forms || []).find(function (x) { return x.id === b.dataset.formdl; });
        window.WEForms.downloadBuiltin(f).then(function () { toast('اتنزّل النموذج ✅'); done(); }).catch(function (e) { toast(e.message); done(); });
      };
    });
    $all('[data-clouddl]', box).forEach(function (b) {
      b.onclick = function () {
        b.disabled = true; b.textContent = '⏳ جارٍ التنزيل…';
        var done = function () { b.disabled = false; b.textContent = '⬇️ تنزيل النموذج'; };
        var f = cloudFormsCache.find(function (x) { return x.id === b.dataset.clouddl; });
        window.WEForms.downloadCloud(f).then(function () { toast('اتنزّل النموذج ✅'); done(); }).catch(function (e) { toast(e.message); done(); });
      };
    });
    $all('[data-form]', box).forEach(function (b) { b.onclick = function () { openForm(b.dataset.form, !!b.dataset.cloud); }; });
    $all('[data-clouddel]', box).forEach(function (b) {
      b.onclick = function () { deleteCloudUI(b.dataset.clouddel); };
    });
  }
  function deleteCloudUI(id) {
    var f = cloudFormsCache.find(function (x) { return x.id === id; });
    if (!f) return;
    confirmModal('حذف النموذج السحابي «' + f.title + '» نهائيًا من عند كل الموظفين؟', { title: 'حذف نموذج سحابي', okLabel: 'احذف نهائيًا', danger: true }).then(function (ok) {
      if (!ok) return;
      window.WEForms.deleteCloudForm({ pathname: f.pathname, id: f.id })
        .then(function () { toast('اتحذف النموذج السحابي'); renderFormsList(true); })
        .catch(function (e) { toast(e.message); });
    });
  }

  function openForm(id, cloud) {
    var f = cloud
      ? cloudFormsCache.find(function (x) { return x.id === id; })
      : (state.K.general.forms || []).find(function (x) { return x.id === id; });
    if (!f) return;
    openModal('<h2>' + dtk('form:' + f.id + ':title', f.title) + '</h2>' + (cloud ? '<p><span class="badge blue">☁️ سحابي</span></p>' : '<p><span class="badge green">رسمي مدمج</span></p>') +
      formMetaHtml(f, cloud) +
      (f.purpose ? '<p>' + dtk('form:' + f.id + ':purpose', f.purpose) + '</p>' : '') +
      ((f.documents || []).length ? '<h3>المستندات المطلوبة</h3>' + f.documents.map(function (d, j) { return '<label class="chk"><input type="checkbox"> ' + dtk('form:' + f.id + ':doc:' + j, d) + '</label>'; }).join('') : '') +
      ((f.fields || []).length ? '<h3>أهم الحقول</h3><ul>' + f.fields.slice(0, 15).map(function (d, j) { return '<li>' + dtk('form:' + f.id + ':field:' + j, d) + '</li>'; }).join('') + '</ul>' : '') +
      (f.notes ? '<p class="muted">' + dtk('form:' + f.id + ':notes', f.notes) + '</p>' : '') +
      '<div class="actions">' +
      (cloud
        ? '<button class="btn" id="formCloudDl">⬇️ تنزيل النموذج</button>' + (isAdmin() ? '<button class="btn danger sm" id="formCloudDel">حذف سحابي</button>' : '')
        : '<button class="btn" id="formDl">⬇️ تنزيل النموذج PDF</button>') +
      ((f.documents || []).length ? '<button class="btn secondary sm" id="formDocsCopy">📋 انسخ المستندات</button>' : '') + '</div>');
    var dl = $('#formDl');
    if (dl) dl.onclick = function () {
      dl.disabled = true; dl.textContent = '⏳ جارٍ التنزيل…';
      window.WEForms.downloadBuiltin(f).then(function () { toast('اتنزّل النموذج ✅'); dl.disabled = false; dl.textContent = '⬇️ تنزيل النموذج PDF'; })
        .catch(function (e) { toast(e.message); dl.disabled = false; dl.textContent = '⬇️ تنزيل النموذج PDF'; });
    };
    var cdl = $('#formCloudDl');
    if (cdl) cdl.onclick = function () {
      cdl.disabled = true; cdl.textContent = '⏳ جارٍ التنزيل…';
      window.WEForms.downloadCloud(f).then(function () { toast('اتنزّل النموذج ✅'); cdl.disabled = false; cdl.textContent = '⬇️ تنزيل النموذج'; })
        .catch(function (e) { toast(e.message); cdl.disabled = false; cdl.textContent = '⬇️ تنزيل النموذج'; });
    };
    var cd = $('#formCloudDel');
    if (cd) cd.onclick = function () { closeModal(); deleteCloudUI(f.id); };
    var dc = $('#formDocsCopy'); if (dc) dc.onclick = function () { copyText('📋 المستندات المطلوبة — ' + f.title + '\n' + (f.documents || []).map(function (d) { return '☐ ' + d; }).join('\n'), 'اتنسخت المستندات ✅'); };
  }

  /* ---------- calculators ---------- */
  function renderCalculators(el) {
    var routers = [];
    var rcSys = S.getSystem('routers-cpe'); if (rcSys) routers = routers.concat(S.visiblePackages(rcSys).filter(function (p) { return recOk(p); }));
    var airSys = S.getSystem('we-air'); if (airSys) routers = routers.concat((airSys.devices || []).filter(function (p) { return !state.admin.hiddenPackages[p.id] && recOk(p); }));
    var pkgOptions = S.getSystems(false).map(function (s) {
      var ps = S.visiblePackages(s).filter(function (p) { return recOk(p) && p.period !== 'once' && (breakdownOf(p) ? breakdownOf(p).incl : S.priceOf(p)) != null; });
      if (!ps.length) return '';
      return '<optgroup label="' + esc(s.name_ar) + '">' + ps.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + ' — ' + S.fmtMoney(breakdownOf(p) ? breakdownOf(p).incl : S.priceOf(p)) + ' ج</option>'; }).join('') + '</optgroup>';
    }).join('');
    el.innerHTML = salesWsHead('calc', '🧮 الحاسبات', 'أربع حاسبات للبيع اليومي — كل نتيجة تقدر تنسخها للعميل على طول.') +
      '<div class="card"><h2 class="h-sec">💰 تكلفة التعاقد</h2><div class="calc-group"><h3 class="calc-group-t">الباقة والجهاز</h3><label class="lbl">الباقة</label><select id="calcPkg">' + pkgOptions + '</select>' +
      '<label class="lbl">الراوتر/الجهاز</label><select id="calcRouter"><option value="">بدون جهاز</option>' + routers.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + ' — ' + S.fmtMoney(breakdownOf(p) ? breakdownOf(p).incl : S.priceOf(p)) + ' ج</option>'; }).join('') + '</select></div>' +
      '<div class="calc-group"><h3 class="calc-group-t">طريقة الدفع</h3><label class="lbl">طريقة دفع الجهاز</label><select id="calcPay"><option value="cash">كاش</option><option value="6">تقسيط 6 شهور</option><option value="12">تقسيط 12 شهر</option></select>' +
      '<label class="lbl">المقدم % (للتقسيط)</label><input type="number" id="calcDown" value="0" min="0" max="90">' +
      '<label class="lbl">إضافات أخرى (جنيه)</label><input type="number" id="calcExtra" value="0"></div>' +
      '<div id="calcOut" class="calc-result" role="status"></div></div>' +
      '<div class="card"><h2 class="h-sec">📊 مقدّر السعة</h2><div class="calc-group"><h3 class="calc-group-t">الاحتياج</h3><label class="lbl">عدد المستخدمين (1–50)</label><input type="number" id="capUsers" value="4" min="1" max="50">' +
      '<label class="lbl">نوع الاستخدام</label><select id="capProfile">' + (state.K.usage_profiles || []).map(function (u) { return '<option value="' + esc(u.id) + '">' + esc(u.label) + ' (' + esc(u.gb_per_user_month) + ' جيجا/مستخدم)</option>'; }).join('') + '</select></div>' +
      '<div id="capOut" class="calc-result" role="status"></div></div>' +
      '<div class="card"><h2 class="h-sec">📅 شهري مقابل سنوي</h2><div class="calc-group"><h3 class="calc-group-t">النظام</h3><label class="lbl">النظام</label><select id="annSys">' + S.getSystems(false).map(function (s) { return '<option value="' + esc(s.id) + '">' + esc(s.name_ar) + '</option>'; }).join('') + '</select></div><div id="annOut" class="calc-result" role="status"></div></div>' +
      '<div class="card"><h2 class="h-sec">🧾 محوّل الضريبة (14%)</h2><div class="calc-group"><h3 class="calc-group-t">المبلغ واتجاه التحويل</h3><label class="lbl">المبلغ (جنيه)</label><input type="number" id="vatAmt" value="100" min="0"><label class="lbl">النوع</label><select id="vatType"><option value="excl">قبل الضريبة → شامل</option><option value="incl">شامل → قبل الضريبة</option></select></div><div id="vatOut" class="calc-result" role="status"></div></div>';
    bindSalesWs(el);
    function calcSetup() {
      var p = S.getPackage($('#calcPkg').value), r = S.getPackage($('#calcRouter').value);
      if (!p) return;
      var pay = $('#calcPay').value, down = Math.min(90, Math.max(0, +$('#calcDown').value || 0)), extra = Math.max(0, +$('#calcExtra').value || 0);
      var _pb = breakdownOf(p); var devicePrice = r ? (breakdownOf(r) ? breakdownOf(r).incl : S.priceOf(r)) : 0, downAmt = 0, monthlyDevice = 0, _planNote = '';
      if (r && pay !== 'cash') {
        var _plans = S.installmentPlans ? S.installmentPlans(r) : [];
        var _plan = _plans.filter(function (pl) { return String(pl.months || pl.monthly_count) === String(pay) || String(pl.monthly_count) === String(pay); })[0] || _plans.filter(function (pl) { return pl.down_pct === down; })[0];
        if (_plan) { downAmt = _plan.down_incl; monthlyDevice = _plan.monthly_incl; devicePrice = _plan.total_incl; _planNote = ' (خطة تقسيط من بيانات الشركة: إجمالي ' + S.fmtMoney(_plan.total_incl) + ' ج)'; }
        else { downAmt = Math.round(devicePrice * down / 100 * 100) / 100; monthlyDevice = Math.round((devicePrice - downAmt) / +pay * 100) / 100; _planNote = ' (تقسيم حسابي على سعر الجهاز النقدي — أكّد خطة التقسيط من السيستم الحي)'; }
      }
      var firstInvoice = _pb ? _pb.first_invoice : (S.setupOf(p) + S.priceOf(p));
      var due = (_pb && _pb.due_at_contracting != null ? _pb.due_at_contracting : firstInvoice) + (pay === 'cash' ? devicePrice : downAmt) + extra;
      var first = due;
      var monthly = (_pb ? _pb.incl : S.priceOf(p)) + monthlyDevice;
      $('#calcOut').innerHTML = '<div class="kv"><span>تكلفة تعاقد الباقة</span><b>' + S.fmtMoney(S.setupOf(p)) + ' ج</b></div>' +
        '<div class="kv"><span>أول فاتورة باقة</span><b>' + nspan(priceNKey(p), S.fmtMoney(firstInvoice) + ' ج') + '</b></div>' +
        (_pb && _pb.deposit ? '<div class="kv"><span>مبلغ التأمين (ليس اشتراكًا شهريًا)</span><b>' + S.fmtMoney(_pb.deposit) + ' ج</b></div>' : '') + (_pb && _pb.line_price != null ? '<div class="kv"><span>سعر الخط</span><b>' + S.fmtMoney(_pb.line_price) + ' ج</b></div>' : '') +
        (r ? '<div class="kv"><span>الجهاز (' + esc(r.name) + ')</span><b>' + S.fmtMoney(devicePrice) + ' ج' + (pay !== 'cash' ? ' — مقدم ' + S.fmtMoney(downAmt) + ' ج + قسط شهري ' + S.fmtMoney(monthlyDevice) + ' ج' + _planNote : ' كاش — سعر مرة واحدة مش اشتراك شهري') + '</b></div>' : '') +
        '<div class="kv"><span>💰 المستحق عند التعاقد</span><b>' + S.fmtMoney(first) + ' ج</b></div>' +
        '<div class="kv"><span>الشهري بعد كده</span><b>' + S.fmtMoney(monthly) + ' ج</b></div>' +
        '<button class="btn ghost sm" id="calcCopy">📋 انسخ الحساب</button>';
      $('#calcCopy').onclick = function () { copyText('💰 حساب تعاقد ' + p.name + '\nأول فاتورة: ' + S.fmtMoney(firstInvoice) + ' جنيه\nالمستحق عند التعاقد: ' + S.fmtMoney(first) + ' جنيه\nالشهري: ' + S.fmtMoney(monthly) + ' جنيه\n' + (S.sourceLine ? S.sourceLine(p, S.systemOfPackage(p.id)) + '\n' : '') + S.SOURCE_NOTE, 'اتنسخ الحساب ✅'); };
    }
    function calcCap() {
      var rawU = +$('#capUsers').value;
      var u = Math.min(50, Math.max(1, rawU || 1));
      var prof = (state.K.usage_profiles || []).find(function (x) { return x.id === $('#capProfile').value; });
      if (!prof) { $('#capOut').innerHTML = '<p class="muted">ملفات الاستخدام غير متاحة حاليًا.</p>'; return; }
      var need = u * prof.gb_per_user_month;
      var fits = [];
      ['we-space', 'we-life', 'we-sonic', 'we-onehome', 'we-air'].forEach(function (sid) {
        var s = S.getSystem(sid); if (!s) return;
        S.visiblePackages(s).forEach(function (p) { if (recOk(p) && p.period === 'monthly' && (S.quotaGB(p) || 0) >= need) fits.push({ p: p, s: s }); });
      });
      fits.sort(function (a, b) { return (breakdownOf(a.p) ? breakdownOf(a.p).incl : S.priceOf(a.p)) - (breakdownOf(b.p) ? breakdownOf(b.p).incl : S.priceOf(b.p)); });
      var shown = fits.slice(0, 5);
      $('#capOut').innerHTML = (rawU !== u ? '<p class="muted small">عدد المستخدمين اتظبط لـ ' + esc(u) + ' (الحد المسموح 1–50).</p>' : '') +
        '<p>الاحتياج التقديري: <b>' + S.fmtQuota(need) + '/شهر</b> (' + esc(u) + ' × ' + esc(prof.gb_per_user_month) + ')</p>' +
        (shown.length ? shown.map(function (x) { return '<div class="kv"><span>' + esc(x.p.name) + ' <span class="badge">' + esc(x.s.name_ar) + '</span> — ' + nspan(quotaNKey(x.p), S.quotaLabel(x.p)) + '</span><b>' + nspan(priceNKey(x.p), S.fmtMoney(breakdownOf(x.p) ? breakdownOf(x.p).incl : S.priceOf(x.p)) + ' ج') + '</b></div>'; }).join('') : '<p class="muted">مفيش باقة شهرية بتغطي الاحتياج ده — شوف الباقات الأكبر أو أضف باقة إضافية.</p>') +
        '<button class="btn ghost sm" id="capCopy">📋 انسخ نتيجة السعة</button>';
      $('#capCopy').onclick = function () {
        var L = ['📊 مقدّر السعة — الاحتياج التقديري: ' + S.fmtQuota(need) + '/شهر (' + u + ' × ' + prof.gb_per_user_month + ' جيجا)'];
        if (shown.length) shown.forEach(function (x) { L.push('• ' + x.p.name + ' (' + x.s.name_ar + ') — ' + S.quotaLabel(x.p) + ': ' + S.fmtMoney(breakdownOf(x.p) ? breakdownOf(x.p).incl : S.priceOf(x.p)) + ' ج/شهر'); });
        else L.push('مفيش باقة شهرية بتغطي الاحتياج ده.');
        L.push(S.SOURCE_NOTE);
        copyText(L.join('\n'), 'اتنسخت نتيجة السعة ✅');
      };
    }
    function calcAnn() {
      var sys = S.getSystem($('#annSys').value);
      if (!sys) return;
      var monthly = S.visiblePackages(sys).filter(function (p) { return recOk(p) && p.period === 'monthly'; });
      var annual = S.visiblePackages(sys).filter(function (p) { return recOk(p) && p.period === 'annual'; });
      if (!monthly.length || !annual.length) { $('#annOut').innerHTML = '<p class="muted">النظام ده مفيهوش شهري وسنوي للمقارنة.</p>'; return; }
      var annRows = annual.map(function (a) {
        var m = monthly.filter(function (x) { return S.quotaGB(x) === S.quotaGB(a) || S.quotaGB(x) === S.quotaGB(a) / 12; }).sort(function (x, y) { return (breakdownOf(x) ? breakdownOf(x).incl : S.priceOf(x)) - (breakdownOf(y) ? breakdownOf(y).incl : S.priceOf(y)); })[0];
        if (!m) return null;
        var save = Math.round(((breakdownOf(m) ? breakdownOf(m).twelve_month_total : S.priceOf(m) * 12) - (breakdownOf(a) ? breakdownOf(a).twelve_month_total : S.priceOf(a))) * 100) / 100;
        return { a: a, m: m, save: save };
      }).filter(Boolean);
      if (!annRows.length) { $('#annOut').innerHTML = '<p class="muted">لا توجد سعات متطابقة للمقارنة.</p>'; return; }
      $('#annOut').innerHTML = annRows.map(function (r) {
        return '<div class="kv"><span>' + esc(r.a.name) + ' سنوي ' + nspan(priceNKey(r.a), S.fmtMoney(S.priceOf(r.a))) + ' ج مقابل ' + esc(r.m.name) + ' شهري ×12 = ' + nspan(priceNKey(r.m), S.fmtMoney(S.priceOf(r.m) * 12), 'price') + ' ج</span><b>' + (r.save > 0 ? 'توفر ' + nspan(priceNKey(r.a), S.fmtMoney(r.save), 'price') + ' ج' : 'الشهري أوفر') + '</b></div>';
      }).join('') + '<button class="btn ghost sm" id="annCopy">📋 انسخ المقارنة السنوية</button>';
      $('#annCopy').onclick = function () {
        var L = ['📅 شهري مقابل سنوي — ' + sys.name_ar];
        annRows.forEach(function (r) { L.push('• ' + r.a.name + ' سنوي ' + S.fmtMoney(breakdownOf(r.a) ? breakdownOf(r.a).incl : S.priceOf(r.a)) + ' ج مقابل ' + r.m.name + ' تكلفة 12 شهر = ' + S.fmtMoney(breakdownOf(r.m) ? breakdownOf(r.m).twelve_month_total : S.priceOf(r.m) * 12) + ' ج — ' + (r.save > 0 ? 'توفر ' + S.fmtMoney(r.save) + ' ج' : 'الشهري أوفر')); });
        L.push(S.SOURCE_NOTE);
        copyText(L.join('\n'), 'اتنسخت المقارنة السنوية ✅');
      };
    }
    function calcVat() {
      var amt = +$('#vatAmt').value;
      if (!(amt > 0)) { $('#vatOut').innerHTML = '<p class="muted">ادخل مبلغ صحيح أكبر من صفر عشان التحويل يظهر.</p>'; return; }
      var excl = $('#vatType').value === 'excl';
      var _vr = (S.state.K && S.state.K.meta && S.state.K.meta.vat_rate) || 0.14; var out = excl ? Math.round(amt * (1 + _vr) * 100) / 100 : Math.round(amt / (1 + _vr) * 100) / 100;
      $('#vatOut').innerHTML = '<div class="kv"><span>' + (excl ? 'شامل الضريبة' : 'قبل الضريبة') + '</span><b>' + S.fmtMoney(out) + ' ج</b></div>' +
        '<button class="btn ghost sm" id="vatCopy">📋 انسخ التحويل</button>';
      $('#vatCopy').onclick = function () {
        copyText('🧾 محوّل الضريبة (' + Math.round(_vr * 100) + '%): ' + S.fmtMoney(amt) + ' ج ' + (excl ? 'قبل الضريبة = ' + S.fmtMoney(out) + ' ج شامل الضريبة' : 'شامل الضريبة = ' + S.fmtMoney(out) + ' ج قبل الضريبة') + '\n' + S.SOURCE_NOTE, 'اتنسخ التحويل ✅');
      };
    }
    ['calcPkg', 'calcRouter', 'calcPay', 'calcDown', 'calcExtra'].forEach(function (id) { $('#' + id).addEventListener('change', calcSetup); $('#' + id).addEventListener('input', calcSetup); });
    ['capUsers', 'capProfile'].forEach(function (id) { $('#' + id).addEventListener('change', calcCap); $('#' + id).addEventListener('input', calcCap); });
    $('#annSys').addEventListener('change', calcAnn);
    ['vatAmt', 'vatType'].forEach(function (id) { $('#' + id).addEventListener('input', calcVat); $('#' + id).addEventListener('change', calcVat); });
    calcSetup(); calcCap(); calcAnn(); calcVat();
  }

  /* ---------- settings & backup ---------- */
  function conflictsCard() {
    var cf = state.K.conflicts || [];
    return '<div class="card"><h3>📌 مصادر البيانات وملاحظات الأسعار</h3>' +
      '<p class="muted">' + esc(S.SOURCE_NOTE) + '</p>' +
      '<p class="muted small">المصدر: ' + esc(state.K.meta.source || '') + '</p>' +
      (cf.length ? cf.map(function (c) {
        return '<div class="kv"><span><b>' + esc(c.topic) + '</b><br><span class="muted small">' + esc(c.detail) + '</span>' + (c.resolution ? '<br><span class="muted small">' + esc(c.resolution) + '</span>' : '') + '</span><b>' + (c.status === 'resolved' ? '✅ محسوم' : '⏳ قيد التأكيد') + '</b></div>';
      }).join('') : '<p class="muted">لا توجد ملاحظات مسجلة.</p>') + '</div>';
  }

  function officialCard() {
    var diffs = [];
    S.getSystems(true).forEach(function (s) {
      (s.packages || []).forEach(function (p) {
        if (p.official && !p.price_confirmed && S.priceOf(p) != null && Math.abs(S.priceOf(p) - p.official.incl) > 1) diffs.push({ p: p, sys: s });
      });
    });
    var lastChk = '';
    S.getSystems(true).forEach(function (s) { (s.packages || []).forEach(function (p) { if (p.official && p.official.checked && p.official.checked > lastChk) lastChk = p.official.checked; }); });
    var h = '<div class="card"><h3>🌐 مراجعة الأسعار الرسمية te.eg</h3>' +
      '<p class="muted">أسعار الموقع الرسمي بدون ضريبة، محولة ×1.14 للمقارنة.' + (lastChk ? ' آخر فحص: ' + esc(S.fmtDate(lastChk)) + '.' : '') + ' الاعتماد يغير السعر المعروض عندك فقط (تعديل مدير) ولا يغير البيانات الأصلية.</p>';
    if (!diffs.length) h += '<p class="muted">لا توجد فروقات أكبر من جنيه واحد.</p>';
    else h += diffs.map(function (x) {
      return '<div class="kv"><span><b>' + esc(x.p.name) + '</b> <span class="muted small">' + esc(x.sys.name_ar) + '</span><br><span class="muted small">عندنا ' + nspan(priceNKey(x.p), S.fmtMoney(S.priceOf(x.p))) + ' ج — الرسمي ' + S.fmtMoney(x.p.official.incl) + ' ج شامل الضريبة (' + S.fmtMoney(x.p.official.excl) + ' بدون)</span></span>' +
        (isAdmin() ? '<button class="btn sm" data-offaccept="' + esc(x.p.id) + '">اعتماد الرسمي</button>' : '') + '</div>';
    }).join('');
    return h + '</div>';
  }
  function bindOfficial(root) {
    $all('[data-offaccept]', root).forEach(function (b) {
      b.onclick = function () {
        var p = S.getPackage(b.dataset.offaccept); if (!p || !p.official) return;
        var o = state.admin.pkgOverrides[p.id] || {};
        o.price_incl = p.official.incl; o._updated_at = new Date().toISOString().slice(0, 10); o._source = 'te.eg';
        state.admin.pkgOverrides[p.id] = o;
        S.persistAdmin('price_accept').then(function (ok) {
          toast(ok ? 'اتعمد السعر الرسمي لـ' + p.name + ' ✅' : 'تعذر اعتماد السعر على السيرفر — حاول تاني');
          render();
        });
      };
    });
  }
  function renderSettings(el) {
    var st = window.WEAdmin.adminStats();
    var mapKeys = Object.keys(state.mappings);
    el.innerHTML = '<header class="ws-head"><p class="ws-eyebrow">إدارة النظام</p><h1 class="view-title ws-title">⚙️ الإعدادات</h1>' +
      '<p class="ws-sub">حسابك وإعدادات التارجت والنسخ الاحتياطي وقواعد التصنيف ومصادر البيانات — ولوحة الإدارة فيها نظرة شاملة على كل وظائف المدير.</p></header>' +
      '<h2 class="sec-title">الحساب والأمان</h2>' +
      '<div class="card"><h3>الحساب</h3><div class="kv"><span>الدور الحالي</span><b>' + (isAdmin() ? '🛠️ مدير النظام' : '👁️ عرض فقط') + '</b></div>' +
      '<div class="actions"><button class="btn ghost sm" id="setLogout">🚪 تسجيل الخروج</button></div>' +
      (isAdmin() ? '<h3 style="margin-top:14px">🔑 كلمة سر دخول الأدمن</h3><p class="muted small">كلمة السر بتتحقق على السيرفر وبتتغير من متغيرات Vercel بس (ADMIN_PW_HASH_V2) — اطلب من Spark يجهزلك بصمة جديدة ولصقها بنفسك في Vercel. النموذج تحت للتوضيح ومش بيغير حاجة من هنا.</p>' +
        '<label class="lbl">كلمة السر الحالية</label><input type="password" id="pwCur">' +
        '<label class="lbl">كلمة السر الجديدة</label><input type="password" id="pwNew">' +
        '<label class="lbl">تأكيد الجديدة</label><input type="password" id="pwNew2">' +
        '<div id="pwMsg"></div><div class="actions"><button class="btn sm" id="pwSave">تغيير كلمة السر</button></div>' : '') + '</div>' +
      (isAdmin() ? '<h2 class="sec-title">التارجت والبيانات</h2><div class="card"><h3>إعدادات التارجت</h3>' +
        '<label class="lbl">عتبة ترشيح WE Gold (مكون سعر الخط بالجنيه)</label><input type="number" id="setGold" value="' + esc(state.settings.goldThreshold) + '">' +
        '<label class="chk"><input type="checkbox" id="setFri" ' + (state.settings.excludeFridays ? 'checked' : '') + '> استبعاد أيام الجمعة من أيام العمل</label>' +
        '<label class="chk"><input type="checkbox" id="setCpe" ' + (state.settings.cpeCountsDevice ? 'checked' : '') + '> حساب إيجار CPE (57 ج) كوحدة جهاز</label>' +
        '<div class="actions"><button class="btn sm" id="setSave">حفظ الإعدادات</button></div></div>' : '') +
      '<div class="card"><h3>💾 النسخ الاحتياطي</h3><p class="muted">بياناتك محفوظة على موبايلك داخل المتصفح. نزّل نسخة احتياطية دوريًا عشان لو المتصفح اتمسح تقدر ترجعها. النسخة تشمل التارجت والمبيعات وتعديلات المدير. النماذج السحابية ☁️ محفوظة على السيرفر ومش داخلة في النسخة الاحتياطية.</p>' +
      '<div class="actions"><button class="btn" id="bkExport">⬇️ تنزيل نسخة احتياطية</button>' +
      (isAdmin() ? '<label class="btn secondary" style="cursor:pointer">⬆️ استعادة نسخة<input type="file" id="bkImport" accept=".json" style="display:none"></label>' : '') + '</div>' +
      '<p class="muted small">المسجل حاليًا: ' + state.events.length + ' عملية بيع، ' + state.payments.length + ' مدفوعة، ' + state.importsLog.length + ' استيراد.</p></div>' +
      (isAdmin() ? '<h2 class="sec-title">إدارة المحتوى والأسعار</h2><div class="card"><h3>🛠️ تعديلات المدير</h3><p class="muted">باقات معدّلة: ' + esc(st.editedPkgs) + ' — باقات مضافة: ' + esc(st.addedPkgs) + ' — أنظمة مضافة: ' + esc(st.addedSystems) + ' — مخفي: ' + esc(st.hiddenPkgs + st.hiddenSystems) + '</p>' +
        '<div class="actions"><button class="btn secondary sm" id="goAdmin">فتح لوحة التحكم</button><button class="btn danger sm" id="admResetAll2">↩️ استعادة البيانات الأصلية</button></div></div>' +
        '<div class="card"><h3>🧭 قواعد تصنيف العمليات (' + mapKeys.length + ')</h3>' +
        (mapKeys.length ? mapKeys.map(function (k) { return '<div class="kv"><span>' + esc(k) + ' ← ' + esc(CAT_LABEL[state.mappings[k].category] || state.mappings[k].category) + '</span><button class="btn ghost sm" data-mapdel="' + esc(k) + '">حذف</button></div>'; }).join('') : '<p class="muted">لا توجد قواعد محفوظة بعد.</p>') + '</div>' : '') +
      '<h2 class="sec-title">المصادر والأسعار الرسمية</h2>' + conflictsCard() + officialCard() +
      (isAdmin() ? '<h2 class="sec-title">منطقة الخطر</h2><div class="card"><h3>⚠️ منطقة الخطر</h3><button class="btn danger" id="wipeAll">مسح كل البيانات</button><p class="muted small">يمسح التارجت والمبيعات والإعدادات من الموبايل نهائيًا. اعمل نسخة احتياطية الأول.</p></div>' : '');
    bindOfficial(el);
    $('#setLogout').onclick = function () { doLogout(); };
    if (isAdmin()) {
      $('#pwSave').onclick = function () {
        var n1 = $('#pwNew').value, n2 = $('#pwNew2').value;
        if (n1 !== n2) { $('#pwMsg').innerHTML = '<div class="alert err" style="margin-top:8px">كلمة السر الجديدة والتأكيد مش متطابقين.</div>'; return; }
        var r = A.changeAdminPassword($('#pwCur').value, n1);
        $('#pwMsg').innerHTML = r.ok ? '<div class="alert ok" style="margin-top:8px">اتغيرت كلمة السر ✅</div>' : '<div class="alert err" style="margin-top:8px">' + esc(r.error) + '</div>';
        if (r.ok) { $('#pwCur').value = ''; $('#pwNew').value = ''; $('#pwNew2').value = ''; }
      };
      $('#setSave').onclick = function () {
        state.settings.goldThreshold = +$('#setGold').value || 80;
        state.settings.excludeFridays = $('#setFri').checked;
        state.settings.cpeCountsDevice = $('#setCpe').checked;
        S.saveAll(); toast('اتحفظت الإعدادات ✅');
      };
      $('#goAdmin').onclick = function () { go('admin'); };
      $('#admResetAll2').onclick = function () { window.WEAdmin.resetAllAdmin(); };
      $all('[data-mapdel]').forEach(function (b) { b.onclick = function () { delete state.mappings[b.dataset.mapdel]; S.saveAll(); renderSettings(el); }; });
      $('#wipeAll').onclick = function () {
        confirmModal('مسح كل البيانات نهائيًا من الجهاز ده؟ التارجت والمبيعات والإعدادات هتتمسح ومش هترجع إلا من نسخة احتياطية.', { title: '⚠️ مسح كل البيانات', okLabel: 'امسح نهائيًا', danger: true }).then(function (ok) {
          if (!ok) return;
          Object.keys(localStorage).filter(function (k) { return k.indexOf('wesmart.') === 0; }).forEach(function (k) { localStorage.removeItem(k); });
          location.reload();
        });
      };
    }
    $('#bkExport').onclick = function () {
      /* cloud forms live on the server — not part of the local backup */
      var data = {
        app: 'we-smart', version: 2, exported_at: new Date().toISOString(),
        data: {
          settings: state.settings, events: state.events, payments: state.payments, imports: state.importsLog,
          mappings: state.mappings, favorites: state.favorites, recent: state.recentSearches,
          admin: state.admin, adminHash: S.LS.raw('adminHash')
        }
      };
      download(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }), 'we-smart-backup-' + todayISO() + '.json');
      toast('اتنزلت النسخة الاحتياطية 💾');
    };
    var bi = $('#bkImport');
    if (bi) bi.addEventListener('change', function (e) {
      var f = e.target.files[0]; if (!f) return;
      var r = new FileReader();
      r.onload = function (ev) {
        try {
          var parsed = JSON.parse(ev.target.result);
          var d = parsed.data || parsed;
          confirmModal('استعادة النسخة الاحتياطية هتستبدل البيانات الحالية (التارجت والمبيعات والتعديلات). متأكد؟', { title: 'استعادة نسخة احتياطية', okLabel: 'استعيد', danger: true }).then(function (ok) {
          if (!ok) return;
          state.settings = d.settings || state.settings; state.events = d.events || []; state.payments = d.payments || [];
          state.importsLog = d.imports || []; state.mappings = d.mappings || {};
          state.favorites = d.favorites || []; state.recentSearches = d.recent || [];
          if (d.admin) state.admin = d.admin;
          else if (d.overrides) { // v1 backup migration
            Object.keys(d.overrides).forEach(function (id) {
              var o = d.overrides[id] || {}, m = {};
              ['price_incl', 'price_excl', 'setup_incl', 'line_price_incl'].forEach(function (k) { if (o[k] != null) m[k] = o[k]; });
              if (Object.keys(m).length) state.admin.pkgOverrides[id] = m;
            });
          }
          if (d.adminHash) { try { localStorage.setItem('wesmart.adminHash', d.adminHash); } catch (e2) {} }
          S.saveAll(); S.refreshIndex();
          /* Phase 2: restored admin edits publish to the server fact store */
          if (isAdmin()) {
            S.persistAdmin('backup_restore').then(function (ok) {
              toast(ok ? 'اترجعت النسخة الاحتياطية واتنشرت تعديلاتها ✅' : 'اترجعت النسخة الاحتياطية محليًا — تعذر نشر تعديلاتها على السيرفر');
              renderSettings(el);
            });
          } else {
            toast('اترجعت النسخة الاحتياطية ✅'); renderSettings(el);
          }
          });
        } catch (err) { toast('الملف مش نسخة احتياطية صالحة'); }
      };
      r.readAsText(f);
      e.target.value = ''; /* allow re-picking the same backup file */
    });
  }

  /* ---------- offers & packages (IA landing over existing data) ---------- */
  function offersPool() {
    var out = [];
    S.getSystems(false).filter(function (s) { return s.division !== 'GF'; }).forEach(function (s) {
      S.visiblePackages(s).forEach(function (p) { if (!S.isGrandfather(p)) out.push(p); });
    });
    return out;
  }
  function offersFiltered() {
    var q = String(offersFilter.q || '').trim();
    var list = offersPool().filter(function (p) {
      var sys = S.systemOfPackage(p.id);
      if (offersFilter.div !== 'all' && (!sys || sys.division !== offersFilter.div)) return false;
      if (q) {
        var hay = (S.effectivePackage(p).name || '') + ' ' + (sys ? sys.name_ar : '');
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    list.sort(function (a, b) {
      var ma = monthlyEqOf(a), mb = monthlyEqOf(b);
      if (ma == null && mb == null) return 0;
      if (ma == null) return 1;
      if (mb == null) return -1;
      return ma - mb;
    });
    return list;
  }
  function renderOffersGrid(el) {
    var list = offersFiltered();
    var shown = list.slice(0, offersFilter.shown);
    var grid = $('#offersGrid', el), cnt = $('#offersCount', el), moreBtn = $('#offersMore', el);
    if (cnt) cnt.textContent = list.length + ' باقة حالية — مرتبة من الأرخص (المكافئ الشهري شامل الضريبة)';
    if (grid) grid.innerHTML = shown.length ? shown.map(function (p) { return pkgCard(p); }).join('') : '<div class="card gd-empty"><div class="gd-empty-ic" aria-hidden="true">🔍</div><p>لا توجد نتائج مطابقة للفلتر ده — جرّب قسم تاني أو امسح كلمة البحث.</p></div>';
    if (moreBtn) moreBtn.style.display = list.length > shown.length ? '' : 'none';
    bindPkgCards(grid || el);
  }
  function renderOffers(el) {
    var divs = (state.K.divisions || []).filter(function (d) { return d.id !== 'GF'; });
    el.innerHTML = '<h1 class="view-title">العروض والباقات</h1><p class="muted">كل الباقات الحالية القابلة للبيع من الأنظمة — الباقات القديمة (Grandfather) مش معروضة هنا لأنها موقوفة للاشتراك الجديد.</p>' +
      '<div class="offers-search"><input id="offersQ" type="search" placeholder="ابحث باسم الباقة أو النظام..." value="' + esc(offersFilter.q) + '" aria-label="بحث في الباقات"></div>' +
      '<div class="offers-filters" role="group" aria-label="فلترة حسب القسم"><button class="chip' + (offersFilter.div === 'all' ? ' active' : '') + '" data-offers-div="all">الكل</button>' +
      divs.map(function (d) { return '<button class="chip' + (offersFilter.div === d.id ? ' active' : '') + '" data-offers-div="' + esc(d.id) + '">' + esc(iaSectionOf({ division: d.id }).label) + '</button>'; }).join('') + '</div>' +
      '<p class="muted small" id="offersCount"></p><div class="pkggrid" id="offersGrid"></div>' +
      '<div class="actions" style="justify-content:center;margin-top:14px"><button class="btn secondary" id="offersMore">عرض المزيد</button></div>';
    $all('[data-offers-div]', el).forEach(function (b) {
      b.onclick = function () { offersFilter.div = b.dataset.offersDiv; offersFilter.shown = 48; renderOffers(el); };
    });
    var qi = $('#offersQ', el);
    if (qi) qi.addEventListener('input', function () { offersFilter.q = qi.value; offersFilter.shown = 48; renderOffersGrid(el); });
    var mb = $('#offersMore', el);
    if (mb) mb.onclick = function () { offersFilter.shown += 48; renderOffersGrid(el); };
    renderOffersGrid(el);
  }

  /* ---------- knowledge hub (phase 4): organized experience over existing
     content — codes, procedures, fees, forms index, conflicts, data sources.
     Search reuses the app engine normalizer + suggestions; filters are by
     content type and service/division; every item carries its source name
     and last-update date from the data (official attribution only). */
  var khFilter = { q: '', type: 'all', div: 'all', shown: 60 };
  var KH_TYPES = [
    ['all', 'الكل'], ['system', 'أنظمة'], ['code', 'أكواد'], ['proc', 'إجراءات'],
    ['fee', 'رسوم'], ['form', 'مستندات'], ['conflict', 'اختلافات المستند']
  ];
  var KH_TYPE_LABEL = { system: 'نظام', code: 'كود', proc: 'إجراء', fee: 'رسم', form: 'مستند', conflict: 'اختلاف مستند' };
  function khFavs() { try { return JSON.parse(localStorage.getItem('wesmart.hubFavs') || '[]'); } catch (e) { return []; } }
  function khIsFav(id) { return khFavs().some(function (f) { return f.id === id; }); }
  function khToggleFav(item) {
    var list = khFavs();
    var i = list.findIndex(function (f) { return f.id === item.id; });
    if (i !== -1) list.splice(i, 1);
    else list.unshift({ id: item.id, type: item.type, title: item.title, sysId: item.sysId || '', sub: item.sub || '' });
    try { localStorage.setItem('wesmart.hubFavs', JSON.stringify(list.slice(0, 40))); } catch (e) {}
    return khIsFav(item.id);
  }
  function khOpenFav(f) {
    if (f.type === 'system' && f.sysId) { goSystem(f.sysId); return; }
    if (f.type === 'form') { openForm(f.id.replace(/^form:/, '')); return; }
    if (f.type === 'proc') { openProcedure(f.title, f.sysId || ''); return; }
    khFilter.type = f.type; khFilter.div = 'all'; khFilter.q = f.title; khFilter.shown = 60;
    go('knowledge');
  }
  function khFavBtn(item) {
    var on = khIsFav(item.id);
    return '<button class="we-iconbtn kh-fav' + (on ? ' fav' : '') + '" data-khfav="' + esc(item.id) + '" title="أضف للمفضلة" aria-label="أضف للمفضلة: ' + esc(item.title) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + weIcon('star') + '</button>';
  }
  function khKbDate() {
    var meta = state.K.meta || {};
    return (/(\d{4}-\d{2}-\d{2})/.exec(String(meta.cleaned || '')) || [])[1] || '';
  }
  function khDivLabel(divId) {
    var d = (state.K.divisions || []).find(function (x) { return x.id === divId; });
    return d ? d.name_ar : 'خدمات عامة';
  }
  function khProcDiv(cat) {
    if (cat === 'خط أرضي') return 'FV';
    if (cat === 'WE Life') return 'FBB';
    if (cat === 'WE Gold') return 'Mobile';
    return 'GEN';
  }
  function khConflictDiv(topic) {
    var t = String(topic || '');
    if (/Space|Life|Air|OneHome|Sonic|beIN/i.test(t)) return 'FBB';
    if (/Gold|Mix|Kix|Nitro|Club|Tazbeet|تظبيط|شحن/i.test(t)) return 'Mobile';
    if (/Ardy|أرضي|الخط الأرضي/i.test(t)) return 'FV';
    return 'GEN';
  }
  var _khCache = null;
  function khIndex() {
    if (_khCache) return _khCache;
    var items = [];
    var kbDate = khKbDate();
    var kbSource = 'بيانات الشركة الرسمية — قاعدة المعرفة';
    S.getSystems(isAdmin()).forEach(function (s) {
      var t = systemTrust(s);
      var cheap = systemCheapest(s);
      items.push({
        id: 'sys:' + s.id, type: 'system', title: s.name_ar, sysId: s.id, div: s.division,
        sub: khDivLabel(s.division) + ' · ' + S.visiblePackages(s).length + ' باقة' + (cheap ? ' · ' + cheapestLine(cheap) : ''),
        body: s.description || '', date: t.date, source: t.source
      });
    });
    (state.K.general.codes || []).forEach(function (c, i) {
      items.push({ id: 'code:gen:' + i, type: 'code', title: c.service, code: c.code, sub: 'أكواد عامة · ' + (c.category || ''), div: 'GEN', body: c.code + ' ' + c.service + ' ' + (c.category || ''), date: kbDate, source: kbSource });
    });
    S.getSystems(isAdmin()).forEach(function (s) {
      (s.codes || []).forEach(function (c, i) {
        items.push({ id: 'code:' + s.id + ':' + i, type: 'code', title: c.service, code: c.code, sub: s.name_ar, div: s.division, sysId: s.id, body: c.code + ' ' + c.service + ' ' + s.name_ar, date: kbDate, source: kbSource });
      });
    });
    (state.K.general.procedures || []).forEach(function (p, i) {
      items.push({ id: 'proc:gen:' + (p.id || i), type: 'proc', title: p.title, sub: 'إجراءات عامة · ' + (p.category || ''), div: khProcDiv(p.category), proc: p, body: p.title + ' ' + (p.keywords || []).join(' ') + ' ' + (p.steps || []).join(' '), date: kbDate, source: kbSource });
    });
    S.getSystems(isAdmin()).forEach(function (s) {
      (s.procedures || []).forEach(function (p, i) {
        items.push({ id: 'proc:' + s.id + ':' + i, type: 'proc', title: p.title, sub: s.name_ar, div: s.division, sysId: s.id, proc: p, body: p.title + ' ' + s.name_ar + ' ' + (p.steps || []).join(' '), date: kbDate, source: kbSource });
      });
    });
    (state.K.general.fees || []).forEach(function (f, i) {
      items.push({ id: 'fee:gen:' + (f.id || i), type: 'fee', title: f.name, fee: f, sub: 'رسوم عامة', div: 'GEN', body: f.name, date: kbDate, source: kbSource });
    });
    S.getSystems(isAdmin()).forEach(function (s) {
      (s.fees || []).forEach(function (f, i) {
        items.push({ id: 'fee:' + s.id + ':' + i, type: 'fee', title: f.name, fee: f, sub: s.name_ar, div: s.division, sysId: s.id, body: f.name + ' ' + s.name_ar, date: kbDate, source: kbSource });
      });
    });
    (state.K.general.forms || []).forEach(function (f) {
      items.push({ id: 'form:' + f.id, type: 'form', title: f.title, formId: f.id, sub: (DIV_LABEL[f.division] || f.division) + ' · ' + window.WEForms.fmtSize(f.size), div: f.division, body: f.title + ' ' + (f.purpose || '') + ' ' + (f.keywords || []).join(' '), date: kbDate, source: kbSource });
    });
    (state.K.conflicts || []).forEach(function (c, i) {
      var topic = c.topic || c.title || '';
      var resolved = c.status === 'resolved';
      items.push({
        id: 'conflict:' + (c.id || i), type: 'conflict', title: topic, conflict: c, div: khConflictDiv(topic),
        sub: resolved ? 'محسوم' : 'قيد التأكيد',
        body: topic + ' ' + (c.detail || ''),
        date: kbDate, source: 'بيانات الشركة الرسمية — سجل اختلافات المستند'
      });
    });
    _khCache = items;
    return items;
  }
  function khFiltered() {
    var q = window.WESearch.normalize(String(khFilter.q || '').trim());
    return khIndex().filter(function (it) {
      if (khFilter.type !== 'all' && it.type !== khFilter.type) return false;
      if (khFilter.div !== 'all' && it.div !== khFilter.div) return false;
      if (q && window.WESearch.normalize(it.title + ' ' + it.sub + ' ' + it.body).indexOf(q) === -1) return false;
      return true;
    });
  }
  function khMeta(it) {
    var src = it.type === 'system' && it.sysId ? dtk('sys:' + it.sysId + ':trust_source', it.source) : esc(it.source);
    return '<div class="kh-meta">المصدر: ' + src + ' · آخر تحديث: ' + (it.date ? esc(S.fmtDate(it.date)) : 'بدون تاريخ مسجل') + '</div>';
  }
  /* knowledge-hub title -> underlying data-text key, so hub renders edit
     the same field as the entity's own page */
  function khTitleKey(it) {
    if (!it) return null;
    if (it.type === 'system') return 'sys:' + it.sysId + ':name_ar';
    if (it.type === 'code') {
      var parts = String(it.id || '').split(':');
      if (parts[1] === 'gen') return 'gencode:' + parts[2] + ':service';
      return 'code:' + parts[1] + ':' + parts[2] + ':service';
    }
    if (it.type === 'proc') return procTextKey(it.proc, it.sysId ? S.getSystem(it.sysId) : null, 'title');
    if (it.type === 'fee') return feeTextKey(it.fee, it.sysId ? S.getSystem(it.sysId) : null);
    if (it.type === 'form') return 'form:' + it.formId + ':title';
    if (it.type === 'conflict') return 'conflict:' + (it.conflict.id || (state.K.conflicts || []).indexOf(it.conflict)) + ':title';
    return null;
  }
  function khCodeNKey(it) {
    var parts = String(it.id || '').split(':');
    if (parts[1] === 'gen') return 'gencode:' + parts[2] + ':value';
    return 'code:' + parts[1] + ':' + parts[2] + ':value';
  }
  function khFavTitleHtml(f) {
    var it = khIndex().find(function (x) { return x.id === f.id; });
    var k = it && khTitleKey(it);
    return k ? dtk(k, f.title) : esc(f.title);
  }
  /* advisor document strings carry no procedure ref — resolve the first
     owning procedure so the text edits its real data field */
  function docTextKey(text) {
    var gp = state.K.general.procedures || [];
    for (var i = 0; i < gp.length; i++) { var di = (gp[i].documents || []).indexOf(text); if (di >= 0) return 'genproc:' + i + ':doc:' + di; }
    var systems = S.getSystems(true);
    for (var s = 0; s < systems.length; s++) {
      var procs = systems[s].procedures || [];
      for (var pi = 0; pi < procs.length; pi++) { var dj = (procs[pi].documents || []).indexOf(text); if (dj >= 0) return 'proc:' + systems[s].id + ':' + pi + ':doc:' + dj; }
    }
    return null;
  }
  function khSysLink(it) {
    return it.sysId ? '<button class="btn ghost sm" data-sys="' + esc(it.sysId) + '">صفحة النظام</button>' : '';
  }
  function khFeeAmount(f) {
    return f.amount_incl != null ? money(f.amount_incl) + ' ج' : (typeof f.amount === 'number' ? money(f.amount) + ' ج' : ((f.note || f.notes) ? 'حسب الشروط' : '—'));
  }
  function khItemHtml(it) {
    var head = '<div class="kh-item-head"><span class="kh-type">' + esc(KH_TYPE_LABEL[it.type] || it.type) + '</span><span class="kh-div">' + esc(khDivLabel(it.div)) + '</span>' + khFavBtn(it) + '</div>';
    if (it.type === 'system') {
      var sys = S.getSystem(it.sysId);
      return '<article class="kh-item">' + head + '<h3 class="kh-title">' + dtkOr(khTitleKey(it), it.title) + '</h3><p class="kh-sub">' + esc(it.sub) + '</p>' +
        (sys && sys.availability === 'grandfather' ? '<div class="v8-note warn">🕰️ نظام موقوف (Grandfather) — للعملاء الحاليين فقط.' + (sys.successor && S.getSystem(sys.successor) ? ' البديل الحالي: <button class="btn sm" data-sys="' + esc(sys.successor) + '">' + dtk('sys:' + sys.successor + ':name_ar', S.getSystem(sys.successor).name_ar) + '</button>' : '') + '</div>' : '') +
        khMeta(it) + '<div class="actions"><button class="btn sm" data-sys="' + esc(it.sysId) + '">افتح صفحة النظام</button></div></article>';
    }
    if (it.type === 'code') {
      var codeSub = it.sysId ? dtk('sys:' + it.sysId + ':name_ar', it.sub) : ('أكواد عامة · ' + dtkOr('gencode:' + String(it.id).split(':')[2] + ':category', String(it.sub).replace(/^أكواد عامة · /, '')));
      return '<article class="kh-item">' + head + '<div class="kh-code-row"><span class="kh-title">' + dtkOr(khTitleKey(it), it.title) + '</span><span>' + ussdCopy(it.code, khCodeNKey(it)) + '</span></div>' +
        '<p class="kh-sub">' + codeSub + '</p>' + khMeta(it) + (it.sysId ? '<div class="actions">' + khSysLink(it) + '</div>' : '') + '</article>';
    }
    if (it.type === 'proc') {
      var p = it.proc;
      var psys = it.sysId ? S.getSystem(it.sysId) : null;
      var procSub = it.sysId ? dtk('sys:' + it.sysId + ':name_ar', it.sub) : ('إجراءات عامة · ' + dtkOr(procTextKey(p, null, 'category'), String(it.sub).replace(/^إجراءات عامة · /, '')));
      return '<article class="kh-item">' + head + '<details class="acc kh-proc"><summary>' + dtkOr(khTitleKey(it), it.title) + ' <span class="badge">' + procSub + '</span></summary><div class="body">' +
        ((p.steps || []).length ? '<h4>الخطوات</h4><ol class="kh-steps">' + p.steps.map(function (s, si) { return '<li>' + dtkOr(procTextKey(p, psys, 'step:' + si), s) + '</li>'; }).join('') + '</ol>' : '') +
        ((p.documents || []).length ? '<h4>الأوراق المطلوبة</h4>' + p.documents.map(function (d, di) { return '<label class="chk"><input type="checkbox"> ' + dtkOr(procTextKey(p, psys, 'doc:' + di), d) + '</label>'; }).join('') : '') +
        (p.notes ? '<div class="v8-note warn">📌 ' + dtkOr(procTextKey(p, psys, 'notes'), p.notes) + '</div>' : '') +
        khMeta(it) + '<div class="actions"><button class="btn sm" data-khproccopy="' + esc(it.id) + '">📋 جهّز للعميل</button>' + khSysLink(it) + '</div></div></details></article>';
    }
    if (it.type === 'fee') {
      var f = it.fee;
      var fsys = it.sysId ? S.getSystem(it.sysId) : null;
      return '<article class="kh-item">' + head + '<div class="kv kh-fee"><span><b>' + dtkOr(khTitleKey(it), it.title) + '</b><br><span class="muted small">' + (it.sysId ? dtk('sys:' + it.sysId + ':name_ar', it.sub) : esc(it.sub)) + ((f.note || f.notes) ? ' — ' + dtkOr(feeNotesKey(f, fsys), f.note || f.notes) : '') + '</span></span><b class="we-price-cell">' + nspan(feeNKey(f, fsys), khFeeAmount(f)) + '</b></div>' +
        khMeta(it) + (it.sysId ? '<div class="actions">' + khSysLink(it) + '</div>' : '') + '</article>';
    }
    if (it.type === 'form') {
      var fm = (state.K.general.forms || []).find(function (x) { return x.id === it.formId; });
      return '<article class="kh-item">' + head + '<h3 class="kh-title">' + dtkOr(khTitleKey(it), it.title) + '</h3><p class="kh-sub">' + esc(it.sub) + '</p>' +
        (fm && fm.purpose ? '<p class="kh-body">' + dtk('form:' + it.formId + ':purpose', fm.purpose.slice(0, 220), 220) + '</p>' : '') + khMeta(it) +
        '<div class="actions"><button class="btn sm" data-form="' + esc(it.formId) + '">التفاصيل والتنزيل</button></div></article>';
    }
    /* conflict */
    var c = it.conflict, resolved = c.status === 'resolved';
    var cid = c.id || (state.K.conflicts || []).indexOf(c);
    return '<article class="kh-item">' + head + '<h3 class="kh-title">' + dtkOr(khTitleKey(it), it.title) + '</h3>' +
      '<span class="kh-status ' + (resolved ? 'ok' : 'warn') + '">' + (resolved ? '✅ محسوم' : '⏳ قيد التأكيد — أكّد من السيستم الحي قبل البيع') + '</span>' +
      (c.detail ? '<p class="kh-body">' + dtk('conflict:' + cid + ':detail', c.detail) + '</p>' : '') +
      (c.adopted ? '<div class="v8-note ok">المعتمد: ' + dtk('conflict:' + cid + ':adopted', c.adopted) + '</div>' : '') +
      (c.resolution ? '<p class="kh-body">' + dtk('conflict:' + cid + ':resolution', c.resolution) + '</p>' : '') + khMeta(it) + '</article>';
  }
  function renderKhResults(el) {
    var box = $('#khResults', el); if (!box) return;
    var list = khFiltered();
    var shown = list.slice(0, khFilter.shown);
    var cnt = $('#khCount', el);
    if (cnt) cnt.textContent = list.length + ' نتيجة' + (khFilter.type !== 'all' ? ' · ' + (KH_TYPE_LABEL[khFilter.type] || '') : '') + (khFilter.div !== 'all' ? ' · ' + khDivLabel(khFilter.div) : '') + (khFilter.q ? ' · بحث: «' + khFilter.q + '»' : '');
    if (!shown.length) {
      box.innerHTML = emptyState('لا توجد نتائج مطابقة للفلاتر دي.', '<div class="actions" style="justify-content:center"><button class="btn secondary sm" data-khreset="1">إعادة تعيين الفلاتر</button><button class="btn ghost sm" data-khsearch="1">البحث الذكي</button></div>');
    } else if (khFilter.type === 'all') {
      var order = ['system', 'code', 'proc', 'fee', 'form', 'conflict'];
      box.innerHTML = order.map(function (t) {
        var sub = shown.filter(function (it) { return it.type === t; });
        if (!sub.length) return '';
        return '<h2 class="grouphead">' + esc(KH_TYPE_LABEL[t]) + ' (' + esc(list.filter(function (it) { return it.type === t; }).length) + ')</h2><div class="kh-list">' + sub.map(khItemHtml).join('') + '</div>';
      }).join('');
    } else {
      box.innerHTML = '<div class="kh-list">' + shown.map(khItemHtml).join('') + '</div>';
    }
    var moreBtn = $('#khMore', el);
    if (moreBtn) moreBtn.style.display = list.length > shown.length ? '' : 'none';
    bindCopyCodes(box); bindSysCards(box);
    $all('[data-form]', box).forEach(function (b) { b.onclick = function () { openForm(b.dataset.form); }; });
    $all('[data-khfav]', box).forEach(function (b) {
      b.onclick = function () {
        var item = khIndex().find(function (x) { return x.id === b.dataset.khfav; }); if (!item) return;
        var on = khToggleFav(item);
        b.classList.toggle('fav', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
        toast(on ? 'اتضافت لمفضلة مركز المعرفة ⭐' : 'اتشالت من المفضلة');
      };
    });
    $all('[data-khproccopy]', box).forEach(function (b) {
      b.onclick = function () {
        var item = khIndex().find(function (x) { return x.id === b.dataset.khproccopy; }); if (!item || !item.proc) return;
        var p = item.proc;
        copyText('📋 الأوراق المطلوبة — ' + p.title + '\n' + (p.documents || []).map(function (d) { return '☐ ' + d; }).join('\n') + '\nالخطوات:\n' + (p.steps || []).map(function (s, i) { return (i + 1) + '. ' + s; }).join('\n'), 'اتنسخت قائمة الأوراق ✅');
      };
    });
    $all('[data-khreset]', box).forEach(function (b) { b.onclick = function () { khFilter = { q: '', type: 'all', div: 'all', shown: 60 }; renderKnowledge(el); }; });
    $all('[data-khsearch]', box).forEach(function (b) { b.onclick = function () { pendingSearchQ = khFilter.q; go('search'); }; });
  }
  function renderKnowledge(el) {
    var g = state.K.general || {};
    var idx = khIndex();
    var typeCount = function (t) { return idx.filter(function (it) { return it.type === t; }).length; };
    var sysCodes = idx.filter(function (it) { return it.type === 'code' && it.sysId; }).length;
    var upd = updatesItems();
    var divs = (state.K.divisions || []);
    el.innerHTML = '<h1 class="view-title">مركز المعرفة</h1><p class="muted">كل أكواد وإجراءات ورسوم ومستندات وأنظمة WE في مكان واحد — ابحث وفلتر حسب النوع والخدمة، وكل عنصر مكتوب مصدره وآخر تحديث له. تفاصيل كل نظام موجودة كاملة في صفحته.</p>' +
      searchHero({
        inputId: 'khSearch', btnId: 'khSearchBtn', suggestId: 'khSuggest',
        placeholder: 'ابحث في مركز المعرفة… (كود، إجراء، رسم، نموذج، نظام)'
      }) +
      '<div class="ia-tiles kh-tiles">' +
      '<button class="ia-tile" data-kh="search"><span class="ia-tile-ic">' + weIcon('search') + '</span><span><b>البحث الذكي</b><span class="ia-tile-sub">باقات وأسعار وأكواد وإجراءات ونماذج — بحث عربي فوري</span></span></button>' +
      '<button class="ia-tile" data-kh="codes"><span class="ia-tile-ic">' + weIcon('doc2') + '</span><span><b>الأكواد</b><span class="ia-tile-sub">أكواد USSD والخدمات — انسخ الكود بضغطة</span></span><span class="ia-tile-count">' + esc((g.codes || []).length) + ' كود عام + ' + esc(sysCodes) + ' كود نظام</span></button>' +
      '<button class="ia-tile" data-kh="procedures"><span class="ia-tile-ic">' + weIcon('layers') + '</span><span><b>الإجراءات</b><span class="ia-tile-sub">خطوات ومستندات كل إجراء — جهّز للعميل</span></span><span class="ia-tile-count">' + esc(typeCount('proc')) + ' إجراء</span></button>' +
      '<button class="ia-tile" data-kh="fees"><span class="ia-tile-ic">' + weIcon('calc') + '</span><span><b>الرسوم</b><span class="ia-tile-sub">رسوم النقل والتغيير والخدمات شاملة الضريبة</span></span><span class="ia-tile-count">' + esc(typeCount('fee')) + ' رسم</span></button>' +
      '<button class="ia-tile" data-kh="forms"><span class="ia-tile-ic">' + weIcon('doc') + '</span><span><b>النماذج والمستندات</b><span class="ia-tile-sub">نماذج الشركة القابلة للتنزيل</span></span><span class="ia-tile-count">' + esc((g.forms || []).length) + ' نموذج</span></button>' +
      '<button class="ia-tile" data-kh="conflicts"><span class="ia-tile-ic">' + weIcon('alert') + '</span><span><b>اختلافات المستند</b><span class="ia-tile-sub">تعارضات بيانات الشركة: المحسوم والمعتمد، والمفتوح بانتظار التأكيد</span></span><span class="ia-tile-count">' + esc(typeCount('conflict')) + ' اختلاف</span></button>' +
      '</div>' +
      '<div class="kh-filters" role="group" aria-label="فلترة حسب نوع المحتوى">' + KH_TYPES.map(function (t) {
        return '<button class="chip' + (khFilter.type === t[0] ? ' active' : '') + '" data-khtype="' + esc(t[0]) + '">' + esc(t[1]) + (t[0] !== 'all' ? ' (' + esc(typeCount(t[0])) + ')' : '') + '</button>';
      }).join('') + '</div>' +
      '<div class="kh-filters" role="group" aria-label="فلترة حسب الخدمة أو القسم"><button class="chip' + (khFilter.div === 'all' ? ' active' : '') + '" data-khdiv="all">كل الخدمات</button>' +
      divs.map(function (d) { return '<button class="chip' + (khFilter.div === d.id ? ' active' : '') + '" data-khdiv="' + esc(d.id) + '">' + dtk('div:' + d.id + ':name_ar', d.name_ar) + '</button>'; }).join('') + '</div>' +
      '<p class="muted small" id="khCount"></p><div id="khResults"></div>' +
      '<div class="actions" style="justify-content:center;margin-top:14px"><button class="btn secondary" id="khMore">عرض المزيد</button></div>' +
      '<section class="we-sec"><h2 class="sec-title">📚 مصادر البيانات</h2><div class="card">' +
      '<div class="kv"><span>قاعدة المعرفة</span><b>' + esc((state.K.meta || {}).source || 'بيانات أنظمة الشركة الرسمية') + '</b></div>' +
      '<div class="kv"><span>آخر تحديث لقاعدة المعرفة</span><b>' + (khKbDate() ? esc(S.fmtDate(khKbDate())) : '—') + '</b></div>' +
      '<div class="kv"><span>آخر فحص أسعار رسمية على te.eg</span><b>' + (upd.lastChecked ? esc(S.fmtDate(upd.lastChecked)) : '—') + '</b></div>' +
      '<p class="muted small">' + esc(S.SOURCE_NOTE) + '</p>' +
      '<div class="actions"><button class="btn secondary sm" data-khgo="updates">آخر تحديثات البيانات</button><button class="btn ghost sm" data-khgo="general">المكتبة العامة (أكواد/إجراءات/رسوم)</button><button class="btn ghost sm" data-khgo="forms">مكتبة النماذج والتنزيل</button></div></div></section>';
    var qi = $('#khSearch', el);
    if (qi) {
      qi.value = khFilter.q;
      qi.addEventListener('input', function () {
        khFilter.q = qi.value; khFilter.shown = 60;
        showSuggest('#khSuggest', qi.value, function (s) { hideSuggest('#khSuggest'); khFilter.q = s.label; qi.value = s.label; renderKhResults(el); });
        renderKhResults(el);
      });
      qi.addEventListener('keydown', function (e) { if (e.key === 'Enter') { hideSuggest('#khSuggest'); renderKhResults(el); } if (e.key === 'Escape') hideSuggest('#khSuggest'); });
    }
    var qb = $('#khSearchBtn', el);
    if (qb) qb.onclick = function () { hideSuggest('#khSuggest'); renderKhResults(el); };
    bindClear('khSearch', function () { khFilter.q = ''; khFilter.shown = 60; hideSuggest('#khSuggest'); renderKhResults(el); });
    $all('[data-khtype]', el).forEach(function (b) { b.onclick = function () { khFilter.type = b.dataset.khtype; khFilter.shown = 60; renderKnowledge(el); }; });
    $all('[data-khdiv]', el).forEach(function (b) { b.onclick = function () { khFilter.div = b.dataset.khdiv; khFilter.shown = 60; renderKnowledge(el); }; });
    $all('[data-kh]', el).forEach(function (b) {
      b.onclick = function () {
        var k = b.dataset.kh;
        if (k === 'search') { go('search'); return; }
        khFilter.type = k === 'codes' ? 'code' : k === 'procedures' ? 'proc' : k === 'fees' ? 'fee' : k === 'forms' ? 'form' : 'conflict';
        khFilter.shown = 60;
        renderKnowledge(el);
        var res = $('#khResults', el);
        if (res && res.scrollIntoView) res.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
    });
    $all('[data-khgo]', el).forEach(function (b) { b.onclick = function () { go(b.dataset.khgo); }; });
    var mb = $('#khMore', el);
    if (mb) mb.onclick = function () { khFilter.shown += 60; renderKhResults(el); };
    renderKhResults(el);
  }

  /* ---------- announcements: آخر تحديثات البيانات (real sources only) ---------- */
  function renderUpdates(el) {
    var upd = updatesItems();
    var items = upd.items, lastChecked = upd.lastChecked;
    el.innerHTML = '<h1 class="view-title">آخر تحديثات البيانات</h1><p class="muted">تحديثات حقيقية من مصادر البيانات نفسها — فحص الأسعار الرسمية، التعارضات المحسومة، والنماذج الجديدة.</p>' +
      '<div class="card" id="updatesList">' +
      (items.length ? items.map(updateItemHtml).join('') : '<p class="muted">مفيش تحديثات جديدة' + (lastChecked ? ' — آخر فحص أسعار رسمية: ' + esc(S.fmtDate(lastChecked)) : '') + '.</p>') +
      '</div><div id="updatesForms"></div>';
    $all('[data-upd-act]', el).forEach(function (b) { b.onclick = function () { go(b.dataset.updAct); }; });
    if (typeof fetch === 'function') {
      fetch('api/forms-list').then(function (r) { return r.json(); }).then(function (j) {
        var forms = (j && (j.forms || j.items)) || [];
        if (!Array.isArray(forms) || !forms.length || view !== 'updates') return;
        var box = $('#updatesForms', el); if (!box) return;
        box.innerHTML = '<div class="card"><h2 class="h-sec">نماذج مرفوعة حديثًا</h2>' + forms.slice(0, 8).map(function (f) {
          return '<div class="upd-item"><span class="upd-ic">' + weIcon('upload') + '</span><div style="flex:1;min-width:0"><b>' + esc(f.title || f.name || 'نموذج') + '</b>' + (f.uploadedAt ? ' <span class="upd-date">' + esc(S.fmtDate(String(f.uploadedAt).slice(0, 10))) + '</span>' : '') + '<p>متاح للتنزيل من مكتبة النماذج.</p></div></div>';
        }).join('') + '<div class="actions"><button class="btn secondary sm" id="updFormsGo">فتح النماذج</button></div></div>';
        var fb = $('#updFormsGo', el); if (fb) fb.onclick = function () { go('forms'); };
      }).catch(function () {});
    }
  }

  /* ---------- favorites (existing favorites + recently viewed) ---------- */
  function renderFavorites(el) {
    var favs = state.favorites.map(function (id) { return S.getPackage(id); }).filter(Boolean);
    var hubFavList = khFavs();
    var recents = recentViews();
    var recentSys = recents.filter(function (x) { return x.k === 'sys'; }).map(function (x) { return S.getSystem(x.id); }).filter(Boolean);
    var recentPkgs = recents.filter(function (x) { return x.k === 'pkg'; }).map(function (x) { return S.getPackage(x.id); }).filter(Boolean);
    el.innerHTML = '<h1 class="view-title">المفضلة</h1><p class="muted">الباقات اللي علّمتها بالنجمة، وآخر ما شفته على الجهاز ده.</p>' +
      '<section class="we-sec"><h2 class="sec-title">الباقات المفضلة</h2>' +
      (favs.length ? '<div class="pkggrid">' + favs.map(function (p) { return pkgCard(p); }).join('') + '</div>' : '<div class="card"><p class="muted">لسه مفيش باقات مفضلة — دوس نجمة أي باقة عشان تظهر هنا.</p><div class="actions"><button class="btn secondary" id="favOffers">تصفح العروض والباقات</button></div></div>') + '</section>' +
      '<section class="we-sec"><h2 class="sec-title">من مركز المعرفة</h2>' +
      (hubFavList.length ? '<div class="kh-list">' + hubFavList.map(function (f) {
        return '<article class="kh-item"><div class="kh-item-head"><span class="kh-type">' + esc(KH_TYPE_LABEL[f.type] || f.type) + '</span><button class="we-iconbtn kh-fav fav" data-khfavpage="' + esc(f.id) + '" title="إزالة من المفضلة" aria-label="إزالة من المفضلة: ' + esc(f.title) + '" aria-pressed="true">' + weIcon('star') + '</button></div>' +
          '<h3 class="kh-title">' + khFavTitleHtml(f) + '</h3>' + (f.sub ? '<p class="kh-sub">' + esc(f.sub) + '</p>' : '') +
          '<div class="actions"><button class="btn sm" data-khopen="' + esc(f.id) + '">افتح</button></div></article>';
      }).join('') + '</div>' : '<div class="card"><p class="muted">لسه مفيش عناصر من مركز المعرفة — دوس نجمة أي كود أو إجراء أو نظام في مركز المعرفة عشان يظهر هنا.</p><div class="actions"><button class="btn secondary" id="favHub">افتح مركز المعرفة</button></div></div>') + '</section>' +
      (recentSys.length ? '<section class="we-sec"><h2 class="sec-title">أنظمة شفتها قريبًا</h2><div class="we-sys-grid">' + recentSys.map(function (s) { return systemCard(s); }).join('') + '</div></section>' : '') +
      (recentPkgs.length ? '<section class="we-sec"><h2 class="sec-title">باقات شفتها قريبًا</h2><div class="ia-tiles">' + recentPkgs.map(function (p) { var sys = S.systemOfPackage(p.id); return '<button class="ia-tile" data-detail="' + esc(p.id) + '"><span class="ia-tile-ic">' + weIcon('tag') + '</span><span><b>' + dtk('pkg:' + p.id + ':name', S.effectivePackage(p).name) + '</b><span class="ia-tile-sub">' + (sys ? dtk('sys:' + sys.id + ':name_ar', sys.name_ar) : '') + '</span></span></button>'; }).join('') + '</div></section>' : '') +
      (state.recentSearches.length ? '<section class="we-sec"><h2 class="sec-title">عمليات بحث أخيرة</h2><div class="chips">' + state.recentSearches.map(function (q) { return '<button class="chip" data-favsearch="' + esc(q) + '">' + esc(q) + '</button>'; }).join('') + '</div></section>' : '');
    bindPkgCards(el); bindSysCards(el);
    $all('[data-khopen]', el).forEach(function (b) { b.onclick = function () { var f = khFavs().find(function (x) { return x.id === b.dataset.khopen; }); if (f) khOpenFav(f); }; });
    $all('[data-khfavpage]', el).forEach(function (b) { b.onclick = function () { var item = khIndex().find(function (x) { return x.id === b.dataset.khfavpage; }); if (item) { khToggleFav(item); renderFavorites(el); } }; });
    var fh = $('#favHub', el); if (fh) fh.onclick = function () { go('knowledge'); };
    var fo = $('#favOffers', el); if (fo) fo.onclick = function () { go('offers'); };
    $all('[data-favsearch]', el).forEach(function (b) { b.onclick = function () { pendingSearchQ = b.dataset.favsearch; go('search'); }; });
  }

  /* ---------- Phase 10: employee quick-start guide ---------- */
  function renderQuickStart(el) {
    el.innerHTML = '<h1 class="view-title">📘 دليل البدء السريع</h1>' +
      '<p class="muted">كل اللي محتاجه عشان تستخدم النظام من أول يوم. الأسعار والأكواد هنا من بيانات الشركة الرسمية المدققة — ولو معلومة مش موجودة، المساعد هيقولك بصراحة بدل ما يخترع.</p>' +
      '<div class="card"><h2 class="h-sec">1) اسأل المساعد الذكي</h2>' +
      '<p>افتح «المساعد الذكي» واسأل بلغتك: «سعر جولد 600»، «عايز نت للبيت من غير خط أرضي»، «عميل ميزانيته 500 وبيستهلك 480 جيجا». المساعد بيجاوب من البيانات المدققة بس، ولو الباقة أغلى من ميزانية العميل هيقولك كده صراحة مع الفرق بالجنيه. جرّب كمان: «قارن سوبر 250 وميجا 250»، «كود إلغاء نيترو»، «ازاي اشترك في WE Space».</p>' +
      '<div class="actions"><button class="btn sm" data-qsgo="advisor">افتح المساعد</button></div></div>' +
      '<div class="card"><h2 class="h-sec">2) رشّح باقة للعميل</h2>' +
      '<p>من «مساحة المبيعات» → مرشّح الباقات: اسأل العميل عن استخدامه (فيديو، ألعاب، شغل من البيت، عدد الأفراد) وميزانيته، والنظام يحسب احتياجه بالجيجا والسرعة ويرشح الأنسب — ولو مفيش باقة في الميزانية هيعرض أكبر باقة جواها ويحذّرك من النقص.</p>' +
      '<div class="actions"><button class="btn sm" data-qsgo="sales-tools">مساحة المبيعات</button></div></div>' +
      '<div class="card"><h2 class="h-sec">3) قارن واحسب</h2>' +
      '<p>المقارنة بتجمع لحد 4 باقات جنب بعض (السعر شامل، أول فاتورة، السعة، السرعة). الحاسبات بتحسب التقسيط وأول فاتورة والتأمين منفصل — التأمين مش داخل في تكلفة السنة.</p>' +
      '<div class="actions"><button class="btn sm" data-qsgo="compare">المقارنة</button><button class="btn secondary sm" data-qsgo="calculators">الحاسبات</button></div></div>' +
      '<div class="card"><h2 class="h-sec">4) تابع التارجت</h2>' +
      '<p>ارفع ملف BSS من «متابعة التارجت» والنظام هيعدّ مبيعاتك (Mobile / WE Gold / FBB / FV / Wallet) بالعدد والتاريخ. المبيعات المعكوسة بتتعلم «عكسية» وتقدر تستبعدها من العد الصافي.</p>' +
      '<div class="actions"><button class="btn sm" data-qsgo="target">متابعة التارجت</button></div></div>' +
      '<div class="card"><h2 class="h-sec">5) النماذج والأكواد</h2>' +
      '<p>كل النماذج قابلة للتنزيل من «النماذج والمستندات» — النظام بيتأكد إن الملف كامل قبل ما يحفظه، ولو التنزيل اتقطع هيطلب إعادة المحاولة بدل ما يحفظ ملف ناقص. الأكواد موجودة في صفحة كل نظام مع زر نسخ.</p>' +
      '<div class="actions"><button class="btn sm" data-qsgo="forms">النماذج</button></div></div>' +
      '<div class="card"><h2 class="h-sec">6) لقيت إجابة غلط؟</h2>' +
      '<p>دوس «إجابة غلط؟» تحت أي إجابة من المساعد واكتب ملحوظة مختصرة — من غير أي بيانات عملاء. البلاغ بيروح للإدارة للمراجعة، ولو طلع عيب حقيقي بيتحول لاختبار دائم عشان ما يتكررش. البلاغ مش بيغير الأسعار لوحده أبدًا.</p></div>' +
      '<div class="card"><h2 class="h-sec">قواعد مهمة</h2>' +
      '<p>الأنظمة القديمة (Grandfather) موقوفة — ما تبيعهاش ولا تنقل عميل ليها؛ النظام هيعرض البديل الحالي. أسعار WE Gold بتظهر قبل الخصم وبعد خصم الموظفين 50% (من باقة 600). ولو سألت عن سعر وظهر تنبيه تعارض، ده معناه الرقم لسه قيد التأكيد — ما تأكدوش للعميل قبل ما يتحسم.</p>' +
      '<p class="muted small">' + esc(S.SOURCE_NOTE) + '</p></div>';
    $all('[data-qsgo]', el).forEach(function (b) { b.onclick = function () { go(b.dataset.qsgo); }; });
  }

  /* ---------- more (full IA page; mobile uses the drawer sheet) ---------- */
  function renderMore(el) {
    el.innerHTML = '<h1 class="view-title">المزيد</h1><p class="muted">كل أقسام المنصة في مكان واحد.</p>' +
      '<div class="card"><nav aria-label="كل الأقسام">' + iaListHtml() + '</nav></div>' +
      '<div class="card" style="margin-top:16px"><p class="muted small">' + esc(S.SOURCE_NOTE) + '</p><p class="muted small">بياناتك (التارجت والمبيعات وتعديلات المدير) محفوظة على موبايلك فقط داخل المتصفح. اعمل نسخة احتياطية دوريًا من الإعدادات.</p></div>';
    bindIa(el);
  }

  /* ---------- init ---------- */
  function applyTheme(t) {
    document.documentElement.dataset.theme = t;
    var tb = $('#themeBtn');
    if (tb) tb.innerHTML = weIcon(t === 'dark' ? 'sun' : 'moon');
    tb.setAttribute('aria-label', t === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي');
    tb.setAttribute('title', t === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي');
    var lb2 = $('#logoutBtn'); if (lb2) lb2.setAttribute('aria-label', 'تسجيل الخروج');
    var atl = $('#acctThemeLbl'); if (atl) atl.textContent = t === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'dark' ? '#0f0d17' : '#5b2a86');
  }
  function initTheme() {
    /* stored choice wins; first visit follows the device's dark/light preference (matches the inline head script — no flash) */
    var t = S.LS.get('theme', null) || document.documentElement.dataset.theme || 'light';
    applyTheme(t === 'dark' ? 'dark' : 'light');
    var hb0 = $('#homeBtn'); if (hb0) hb0.onclick = function () { go('dashboard'); };
    var lg0 = $('#logoBtn'); if (lg0) lg0.onclick = function () { go('dashboard'); };
    var mb0 = $('#menuBtn'); if (mb0) mb0.onclick = function () { openDrawer(); };
    var hs0 = $('#hdrSearchBtn'); if (hs0) hs0.onclick = function () { go('search'); };
    var bl0 = $('#bellBtn'); if (bl0) bl0.onclick = function () { go('updates'); };
    var ab0 = $('#accountBtn');
    if (ab0) ab0.onclick = function (ev) {
      var m = $('#acctMenu'); if (!m) return;
      var open = m.hidden;
      m.hidden = !open;
      ab0.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (ev && ev.stopPropagation) ev.stopPropagation();
    };
    var at0 = $('#acctTheme'); if (at0) at0.onclick = function () { var nt = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; S.LS.set('theme', nt); applyTheme(nt); closeAcctMenu(); };
    var as0 = $('#acctSettings'); if (as0) as0.onclick = function () { closeAcctMenu(); go('settings'); };
    var aa0 = $('#acctAdmin'); if (aa0) aa0.onclick = function () { closeAcctMenu(); go('admin'); };
    document.addEventListener('click', function (ev) {
      var m = $('#acctMenu'); if (!m || m.hidden) return;
      var wrap = $('#acctWrap');
      if (wrap && ev && ev.target && wrap.contains && !wrap.contains(ev.target)) closeAcctMenu();
    });
    $('#themeBtn').onclick = function () {
      var nt = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      S.LS.set('theme', nt); applyTheme(nt);
    };
  }
  /* Knowledge loads only AFTER a server-verified login (Phase 4): the data
     endpoint requires the signed token, so nothing is fetched pre-login.
     Logout clears the in-memory KB and the SW data cache, so the next
     login re-fetches fresh. */
  var knowledgeReady = null;
  function ensureKnowledge() {
    if (!knowledgeReady) {
      knowledgeReady = S.loadKnowledge();
      knowledgeReady.catch(function () { knowledgeReady = null; });
    }
    return knowledgeReady;
  }
  function doLogout() {
    A.logout(); session = null; knowledgeReady = null;
    closeAcctMenu(); closeDrawer();
    try { history.replaceState(null, '', location.pathname + location.search); _appliedHash = ''; } catch (e) {}
    renderNav(); render();
  }
  function init() {
    try {
      initTheme();
      session = A.getSession();
      var lb = $('#logoutBtn');
      if (lb) lb.onclick = doLogout;
      renderNav();
      if (!session) {
        render();
        /* boot signal only AFTER a successful render (round 2): a
           throw during render must not disarm the watchdog */
        window.__wesmartBooted = true;
        return;
      }
      window.__wesmartBooted = true;
    } catch (err) {
      /* boot must still land somewhere usable: fall back to a bare
         login render; if even that throws, surface the error to the
         app-loader watchdog/recovery card instead of stranding the
         page on the loading placeholder */
      try { window.__wesmartBootError = String((err && err.message) || err || 'init_error').slice(0, 160); } catch (e) {}
      try { session = null; renderLogin($('#view')); window.__wesmartBooted = true; return; } catch (e2) {}
      throw err;
    }
    $('#view').innerHTML = '<div class="card"><p>⏳ جارٍ تحميل قاعدة المعرفة…</p></div>';
    ensureKnowledge().then(function () { render(); applyHash(); })
      .catch(function (err) {
        /* stale/revoked session: token already dropped by the store —
           land on the login screen, never on a dead error card */
        if ((err && err.auth) || !A.getSession()) {
          session = null; renderNav(); render();
          toast('انتهت الجلسة — سجل الدخول من جديد');
          return;
        }
        $('#view').innerHTML = '<div class="alert err">حصلت مشكلة في تحميل قاعدة المعرفة: ' + esc(err && err.message ? err.message : 'خطأ غير معروف') + '</div>';
      });
  }
  init();
})();
