/* WE Smart V2 — admin dashboard & editors (admin role only). Uses WEUI helpers from app.js.
   Redesign Phase 7 (2026-12-08): presentation/UX only — same admin semantics,
   same storage (state.admin overrides), same server checks. The dashboard
   organizes the existing functions; it invents none. */
(function (root) {
  'use strict';
  var S = root.WEStore;
  function U() { return root.WEUI; }
  function esc(s) { return U().esc(s); }
  function $(s, el) { return U().$(s, el); }
  function $all(s, el) { return U().$all(s, el); }
  function uid(p) { return (p || 'adm-') + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  /* ---------- admin audit log (Phase 4): server-side, admin-token only ---------- */
  var AUDIT_LABELS = {
    login: 'تسجيل دخول أدمن', login_lockout: 'قفل محاولات دخول', price_accept: 'اعتماد سعر رسمي',
    price_edit: 'تعديل باقة/سعر', override_change: 'تغيير تعديل', custom_fields: 'حقول مخصصة',
    package_add: 'إضافة باقة', package_delete: 'حذف باقة', package_reset: 'استعادة باقة',
    system_add: 'إضافة نظام', system_edit: 'تعديل نظام', system_delete: 'حذف نظام', system_reset: 'استعادة نظام',
    visibility_change: 'إظهار/إخفاء', reset_all: 'استعادة البيانات الأصلية',
    form_upload: 'رفع نموذج سحابي', form_delete: 'حذف نموذج سحابي',
    text_override_set: 'تعديل نص', text_override_reset: 'استعادة نص',
    num_override_set: 'تعديل رقم', num_override_reset: 'استعادة رقم',
    fact_override_set: 'تعديل بيانات (قاعدة المعرفة)', fact_override_archive: 'أرشفة/استعادة تعديل',
    fact_transition: 'تغيير حالة اعتماد', fact_restore: 'استعادة نسخة سابقة',
    kb_migrate: 'ترحيل تعديلات محلية للسيرفر',
    doc_preflight: 'بدء رفع مستند', doc_register: 'تسجيل مستند مصدر', doc_extract: 'استخراج بيانات من مستند',
    doc_fact_publish: 'اعتماد حقيقة مستخرجة', doc_review_reject: 'رفض مرشح استخراج',
    doc_review_duplicate: 'اعتماد مرشح مكرر (بدون تغيير)', doc_archive: 'أرشفة مستند',
    fact_publish_direct: 'نشر مباشر', fact_validity: 'تحديد صلاحية', fact_expire: 'انتهاء صلاحية تلقائي',
    conflict_resolve: 'حسم تعارض', conflict_reopen: 'إعادة فتح تعارض', teeg_dismiss: 'تجاهل فرق te.eg'
  };
  /* Phase 2 (H1): every classic-editor mutation publishes through the
     unified server fact store (S.persistAdmin). The success toast/close
     happens only after the server confirms; on failure the layer
     reverts to the last server baseline — no silent local publish. */
  function persist(why, okMsg, after) {
    return S.persistAdmin(why).then(function (ok) {
      if (ok) { if (okMsg) U().toast(okMsg); if (after) after(); }
      else U().toast('تعذر الحفظ على السيرفر — التعديل ما اتحفظش. اتأكد من الاتصال وحاول تاني');
      return ok;
    });
  }
  function auditHeaders() {
    var h = { 'Content-Type': 'application/json' };
    try { if (root.WEAuth && WEAuth.authHeaders) return WEAuth.authHeaders(h); } catch (e) {}
    return h;
  }
  /* Phase 9 M6: client audit POST removed server-side (405) — the
     dead auditPost() helper is deleted; all mutations log server-side
     at their real endpoints. */
  function loadAudit(el) {
    var box = $('#admAudit', el);
    if (!box) return;
    if (typeof fetch !== 'function') { box.innerHTML = '<p class="muted small">سجل التدقيق غير متاح على الجهاز ده.</p>'; return; }
    fetch('api/audit?limit=50', { headers: auditHeaders() }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (out) {
        var entries = (out.j && out.j.entries) || [];
        if (!out.ok) { box.innerHTML = '<p class="muted small">تعذر تحميل سجل التدقيق — سجل دخولك كأدمن وحاول تاني.</p>'; return; }
        if (!entries.length) { box.innerHTML = '<p class="muted small">لسه مفيش إجراءات أدمن مسجلة.</p>'; return; }
        box.innerHTML = entries.map(function (e) {
          var when = String(e.at || '').replace('T', ' ').slice(0, 16);
          return '<div class="kv"><span><b>' + esc(AUDIT_LABELS[e.action] || e.action) + '</b>' + (e.target ? ' — ' + esc(e.target) : '') + '</span>' +
            '<span class="muted small">' + esc(e.actor || '') + ' · ' + esc(when) + '</span></div>';
        }).join('');
      }).catch(function () { box.innerHTML = '<p class="muted small">تعذر تحميل سجل التدقيق (اتصال).</p>'; });
  }
  function today() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

  function isAdminAddedPkg(id) {
    return Object.keys(S.state.admin.addedPackages).some(function (sid) {
      return S.state.admin.addedPackages[sid].some(function (p) { return p.id === id; });
    });
  }
  function isAdminAddedSys(id) { return (S.state.admin.addedSystems || []).some(function (s) { return s.id === id; }); }

  /* ---------- real-data helpers (same rules the app already uses) ---------- */
  function reviewDiffs() {
    var diffs = [];
    S.getSystems(true).forEach(function (s) {
      (s.packages || []).forEach(function (p) {
        if (p.official && !p.price_confirmed && S.priceOf(p) != null && Math.abs(S.priceOf(p) - p.official.incl) > 1) diffs.push({ p: p, sys: s });
      });
    });
    return diffs;
  }
  function lastOfficialCheck() {
    var last = '';
    (S.state.K.systems || []).forEach(function (s) {
      (s.packages || []).forEach(function (p) {
        if (p.official && p.official.checked && p.official.checked > last) last = p.official.checked;
      });
    });
    return last;
  }
  function dataCounts() {
    var pkgs = 0;
    (S.state.K.systems || []).forEach(function (s) { pkgs += (s.packages || []).length; });
    return {
      systems: (S.state.K.systems || []).length,
      packages: pkgs,
      codes: ((S.state.K.general || {}).codes || []).length,
      forms: ((S.state.K.general || {}).forms || []).length
    };
  }
  function priceOverrideRows() {
    return Object.keys(S.state.admin.pkgOverrides).map(function (id) {
      var ov = S.state.admin.pkgOverrides[id] || {};
      var p = S.getPackage(id);
      var sys = S.systemOfPackage(id);
      return { id: id, ov: ov, p: p, sys: sys };
    }).filter(function (r) { return r.p; });
  }

  var EDITABLE_MAIN = [
    ['name', 'اسم الباقة', 'text'], ['price_incl', 'السعر شامل الضريبة (جنيه)', 'number'],
    ['price_excl', 'السعر قبل الضريبة', 'number'], ['setup_incl', 'تكلفة التعاقد', 'number'],
    ['line_price_incl', 'سعر الخط', 'number'], ['deposit', 'مبلغ التأمين', 'number'],
    ['quota_gb', 'السعة (جيجا)', 'number'], ['quota_mb', 'السعة (ميجا)', 'number'],
    ['speed_mbps', 'السرعة (ميجا)', 'number'], ['upload_mbps', 'سرعة الرفع', 'number'],
    ['minutes_local_gov', 'دقائق محلي ومحافظات', 'number'], ['minutes_local', 'دقائق محلية', 'number'],
    ['minutes_we_mobile', 'دقائق WE موبايل', 'number'], ['units', 'الوحدات', 'number'],
    ['code', 'الكود', 'text'], ['cancel_code', 'كود الإلغاء', 'text']
  ];
  /* Phase 7: the same fields, grouped for scanning. Keys/types unchanged. */
  var FIELD_GROUPS = [
    ['البيانات الأساسية', ['name', 'code', 'cancel_code']],
    ['الأسعار والتكاليف', ['price_incl', 'price_excl', 'setup_incl', 'line_price_incl', 'deposit']],
    ['السعة والسرعة', ['quota_gb', 'quota_mb', 'speed_mbps', 'upload_mbps']],
    ['الدقائق والوحدات', ['minutes_local_gov', 'minutes_local', 'minutes_we_mobile', 'units']]
  ];
  var MAIN_BY_KEY = {};
  EDITABLE_MAIN.forEach(function (x) { MAIN_BY_KEY[x[0]] = x; });
  /* Editability audit: fields Amr can ADD to a package that lacks them */
  var ADDABLE_FIELDS = [
    ['price_egp', 'السعر (جنيه)', 'number'], ['price_incl_monthly', 'السعر الشهري شامل الضريبة', 'number'],
    ['price_excl_monthly', 'السعر الشهري قبل الضريبة', 'number'], ['price_excl_nominal', 'السعر الاسمي قبل الضريبة', 'number'],
    ['staff50_price_incl', 'السعر بعد خصم الموظفين 50%', 'number'], ['deposit_egp', 'مبلغ التأمين', 'number'],
    ['quota_total_gb', 'السعة الكلية (جيجا)', 'number'], ['quota_main_gb', 'السعة الأساسية (جيجا)', 'number'],
    ['quota_gaming_gb', 'سعة الألعاب (جيجا)', 'number'], ['quota_streaming_gb', 'سعة المشاهدة (جيجا)', 'number'],
    ['mobile_internet_gb', 'إنترنت موبايل (جيجا)', 'number'], ['mobile_internet_mb', 'إنترنت موبايل (ميجا)', 'number'],
    ['home_internet_gb', 'إنترنت منزلي (جيجا)', 'number'], ['home_internet_super_gb', 'إنترنت منزلي سوبر (جيجا)', 'number'],
    ['adsl_gb', 'سعة ADSL (جيجا)', 'number'], ['minutes_other_mobile', 'دقائق الشبكات الأخرى', 'number'],
    ['minutes_gov', 'دقائق محافظات', 'number'], ['quota_sms', 'عدد الرسائل', 'number'],
    ['validity_days', 'الصلاحية (يوم)', 'number'], ['credit_limit_egp', 'الحد الائتماني (جنيه)', 'number'],
    ['international_minute_egp', 'سعر الدقيقة الدولية (جنيه)', 'number'], ['roaming_internet_gb', 'إنترنت تجوال (جيجا)', 'number'],
    ['shared_extra_lines', 'خطوط إضافية مشتركة', 'number'], ['total_lines_incl_owner', 'إجمالي الخطوط شامل المالك', 'number'],
    ['group_members', 'أعضاء المجموعة', 'number'], ['price_per_sms_pt_excl', 'سعر الرسالة (قرش)', 'number'],
    ['price_per_minute_piasters', 'سعر الدقيقة (قرش)', 'number'], ['annual_purchase_voucher_egp', 'قسيمة شراء سنوية (جنيه)', 'number'],
    ['phone_installment_cap_egp', 'حد تقسيط الهاتف (جنيه)', 'number'], ['throttling_note', 'ملحوظة السرعة بعد النفاد', 'text'],
    ['price_note', 'ملحوظة السعر', 'text'], ['content', 'المحتوى', 'text'], ['iptv', 'IPTV', 'text'],
    ['technology', 'التقنية', 'text'], ['variant', 'النوع الفرعي', 'text'], ['voice_variant', 'نوع الصوت', 'text'],
    ['successor', 'النظام البديل', 'text'], ['price_confirmed', 'وسم تأكيد السعر', 'text']
  ];

  function groupedMainFields(fieldRow) {
    return FIELD_GROUPS.map(function (g) {
      return '<fieldset class="adm-group"><legend>' + esc(g[0]) + '</legend>' +
        g[1].map(function (k) { var x = MAIN_BY_KEY[k]; return fieldRow(x[0], x[1], x[2]); }).join('') + '</fieldset>';
    }).join('');
  }
  var KB_CATEGORY_OPTIONS = [['mobile', 'باقات الموبايل'], ['home', 'الإنترنت المنزلي FBB'], ['air', 'WE Air'], ['landline', 'الخط الأرضي'], ['wallet', 'WE Cash / WE Pay'], ['gold', 'WE Gold'], ['devices', 'الأجهزة والراوترات'], ['addons', 'الإضافات'], ['international', 'الخدمات الدولية'], ['offers', 'العروض'], ['systems', 'الأنظمة والإجراءات']];
  function kbCategorySelect(field, cur) {
    return '<select data-f="' + esc(field) + '"><option value="">حسب النظام/البيانات</option>' + KB_CATEGORY_OPTIONS.map(function (o) {
      return '<option value="' + esc(o[0]) + '"' + (cur === o[0] ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
    }).join('') + '</select>';
  }
  function availSelects(e, ov) {
    e = e || {};
    ov = ov || {};
    /* Manual billing (Amr, 2026-12-10): the package select is an EXCEPTION
       over the system classification — empty means «حسب تصنيف النظام». */
    var exception = S.BILLING_GROUPS && S.BILLING_GROUPS[ov.billing_group] ? ov.billing_group : '';
    var sysGroup = e.id ? S.groupOfPackage(e) : 'card';
    return '<fieldset class="adm-group"><legend>التوفر والفترة والتصنيف</legend>' +
      '<label class="lbl">مجموعة الفوترة (استثناء للباقة دي بس — التصنيف الأساسي من النظام)</label><select data-f="billing_group"><option value=""' + (exception === '' ? ' selected' : '') + '>حسب تصنيف النظام (' + esc(S.GROUP_SHORT[sysGroup] || sysGroup) + ')</option><option value="card"' + (exception === 'card' ? ' selected' : '') + '>كارت (Prepaid)</option><option value="bill"' + (exception === 'bill' ? ' selected' : '') + '>فاتورة (Postpaid)</option><option value="corp"' + (exception === 'corp' ? ' selected' : '') + '>شركات</option></select>' +
      '<label class="lbl">نظام الدفع</label><select data-f="billing"><option value="">—</option><option value="prepaid"' + (e.billing === 'prepaid' ? ' selected' : '') + '>كارت</option><option value="postpaid"' + (e.billing === 'postpaid' ? ' selected' : '') + '>فاتورة</option><option value="cash"' + (e.billing === 'cash' ? ' selected' : '') + '>كاش</option></select>' +
      '<label class="lbl">التوفر (Grandfather)</label><select data-f="availability"><option value="">حسب النظام</option><option value="current"' + (e.availability === 'current' ? ' selected' : '') + '>متاح للبيع الجديد</option><option value="grandfather"' + (e.availability === 'grandfather' ? ' selected' : '') + '>Grandfather — عملاء حاليين فقط</option><option value="check"' + (e.availability === 'check' ? ' selected' : '') + '>قيد التأكيد</option></select>' +
      '<label class="lbl">الفترة</label><select data-f="period"><option value="">—</option><option value="monthly"' + (e.period === 'monthly' ? ' selected' : '') + '>شهري</option><option value="quarterly"' + (e.period === 'quarterly' ? ' selected' : '') + '>ربع سنوي</option><option value="annual"' + (e.period === 'annual' ? ' selected' : '') + '>سنوي</option><option value="once"' + (e.period === 'once' ? ' selected' : '') + '>مرة واحدة</option></select>' +
      '<label class="lbl">فئة المعرفة (KB)</label>' + kbCategorySelect('kb_category', e.kb_category || '') +
      '<label class="lbl">العائلة (family)</label><input type="text" data-f="family" value="' + esc(e.family || '') + '">' +
      '<label class="lbl">التصنيف الداخلي (category)</label><input type="text" data-f="category" value="' + esc(e.category || '') + '"></fieldset>';
  }
  /* Segmented billing control shared by the system editor + review list */
  function billingSegmented(sysId, current) {
    return '<div class="adm-seg" role="group" aria-label="نوع النظام">' +
      [['card', 'كارت Prepaid'], ['bill', 'فاتورة Postpaid'], ['corp', 'شركات']].map(function (o) {
        return '<button type="button" class="btn ' + (current === o[0] ? '' : 'ghost ') + 'sm" data-billseg="' + esc(sysId) + ':' + o[0] + '" aria-pressed="' + (current === o[0] ? 'true' : 'false') + '">' + esc(o[1]) + '</button>';
      }).join('') + '</div>';
  }
  /* Admin numeric validation (fix 2026-12-08): numeric fields are text
     inputs (inputmode=decimal) so the RAW text is visible here. A
     type=number input sanitizes «abc» to '' with badInput=false, which let
     an invalid price save as null (live defect: WE Ardy 40). Rules, from
     the data model (no negative numeric field exists in the audited data;
     price_incl may legitimately be 0; null is legitimate for optional
     fields):
       - non-empty text must parse as a strict decimal (Arabic-Indic digits
         and ٫ accepted and normalized); anything else blocks the save;
       - negative values block (no field in the model is negative);
       - price fields (key contains 'price') that currently HAVE a value
         may not be cleared to empty — clearing a live price produced a
         broken package; use «استعادة الأصلي» or hide the package instead;
       - other fields may be cleared to empty (null is legitimate there). */
  function parseAdminNumber(raw) {
    var s = String(raw == null ? '' : raw).trim()
      .replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); })
      .replace(/٫/g, '.').replace(/٬/g, '').replace(/\s+/g, '');
    if (s === '') return { ok: true, empty: true, value: null };
    if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(s)) return { ok: false, empty: false, value: null };
    var n = Number(s);
    if (!isFinite(n)) return { ok: false, empty: false, value: null };
    return { ok: true, empty: false, value: n };
  }
  function validateNumericValue(key, raw, baseVal) {
    var r = parseAdminNumber(raw);
    if (!r.ok) return 'not-a-number';
    if (r.empty) {
      if (/price/.test(key) && baseVal != null && baseVal !== '') return 'price-required';
      return '';
    }
    if (r.value < 0) return 'negative';
    return '';
  }
  function numericErrorMessage(key, reason) {
    var label = fieldLabel(key);
    if (reason === 'price-required') return 'قيمة «' + label + '» مطلوبة — ماينفعش تتساب فاضية. اكتب السعر الصح، أو استخدم «استعادة الأصلي» للرجوع للسعر الأصلي.';
    if (reason === 'negative') return 'قيمة «' + label + '» لازم تكون صفر أو أكبر — القيم السالبة مش مسموحة. راجعها وحاول تاني.';
    return 'قيمة «' + label + '» لازم تكون رقمًا صحيحًا — راجعها وحاول تاني.';
  }
  /* Returns {key, reason} for the first offending numeric field, or null.
     baseFor(key) supplies the field's current (base) value for the
     price-required rule; pass null baseFor for add-forms (empty allowed). */
  function invalidNumberField(rootEl, baseFor) {
    var bad = null;
    $all('[data-num]', rootEl).forEach(function (inp) {
      if (bad) return;
      var key = inp.dataset.f;
      var reason = validateNumericValue(key, inp.value, baseFor ? baseFor(key) : null);
      if (reason) bad = { key: key, reason: reason, input: inp };
    });
    return bad;
  }
  function blockInvalidNumber(bad) {
    showFormError(numericErrorMessage(bad.key, bad.reason));
    if (bad.input) {
      bad.input.setAttribute('aria-invalid', 'true');
      bad.input.focus();
      bad.input.select();
    }
  }
  function fieldLabel(key) {
    if (MAIN_BY_KEY[key]) return MAIN_BY_KEY[key][1];
    return (S.FIELD_LABELS && S.FIELD_LABELS[key]) || key;
  }
  function showFormError(msg) {
    var box = $('#admFormErr');
    if (box) { box.innerHTML = '<div class="alert err" role="alert">' + esc(msg) + '</div>'; box.scrollIntoView({ block: 'nearest' }); }
    else U().toast(msg);
  }

  function openPackageEditor(pkgId) {
    var base = null;
    S.getSystems(true).forEach(function (s) { (s.packages || []).concat(s.devices || []).forEach(function (p) { if (p.id === pkgId) base = p; }); });
    if (!base) return;
    /* Diff against the TRUE original (raw KB / admin-added record), not the
       effective package: getSystems already merges overrides, so diffing
       against it silently dropped earlier override fields on a second
       edit (found by the admin-validation probe, 2026-12-08). */
    var rawBase = null;
    (S.state.K.systems || []).forEach(function (s) { (s.packages || []).concat(s.devices || []).forEach(function (p) { if (p.id === pkgId) rawBase = p; }); });
    if (!rawBase) Object.keys(S.state.admin.addedPackages).forEach(function (sid) {
      S.state.admin.addedPackages[sid].forEach(function (p) { if (p.id === pkgId) rawBase = p; });
    });
    if (!rawBase) rawBase = base;
    var sys = S.systemOfPackage(pkgId);
    var e = S.effectivePackage(base);
    var ov = S.state.admin.pkgOverrides[pkgId] || {};
    var mainKeys = EDITABLE_MAIN.map(function (x) { return x[0]; });
    var DEDICATED = { id: 1, features: 1, notes: 1, tags: 1, kb_tags: 1, official: 1, installments: 1, source_page: 1, source_pages: 1, source_ref: 1, family: 1, category: 1, kb_category: 1, billing_group: 1, billing: 1, availability: 1, period: 1, billing_uncertain: 1, billing_basis: 1, deposit_egp: 1, quota_total_gb: 1, _edited: 1, _updated_at: 1, _hidden: 1, _adminAdded: 1, _movedFrom: 1 };
    var extraKeys = Object.keys(e).filter(function (k) {
      if (mainKeys.indexOf(k) !== -1 || DEDICATED[k] || k.charAt(0) === '_') return false;
      if (typeof e[k] === 'number' || typeof e[k] === 'string' || typeof e[k] === 'boolean') return true;
      /* null-valued known fields stay editable (Amr may set them) */
      return e[k] == null && !!fieldTypeOf(k);
    });
    function fieldRow(key, label, type) {
      /* deposit/quota bind to the field the display actually reads */
      var writeKey = key;
      if (key === 'deposit' && e.deposit_egp != null) writeKey = 'deposit_egp';
      if (key === 'quota_gb' && e.quota_total_gb != null) writeKey = 'quota_total_gb';
      var v = e[writeKey] == null ? '' : e[writeKey];
      var edited = ov[writeKey] !== undefined || ov[key] !== undefined;
      if (typeof e[writeKey] === 'boolean') {
        return '<label class="lbl">' + esc(label) + (edited ? ' <span class="badge amber">معدّل</span>' : '') + '</label>' +
          '<select data-f="' + esc(writeKey) + '" data-bool="1"><option value="true"' + (e[writeKey] === true ? ' selected' : '') + '>نعم</option><option value="false"' + (e[writeKey] === false ? ' selected' : '') + '>لا</option></select>';
      }
      return '<label class="lbl">' + esc(label) + (edited ? ' <span class="badge amber">معدّل</span>' : '') + '</label>' +
        (type === 'number'
          ? '<input type="text" inputmode="decimal" autocomplete="off" data-num="1" data-f="' + esc(writeKey) + '" value="' + esc(v) + '">'
          : '<input type="text" data-f="' + esc(writeKey) + '" value="' + esc(v) + '">');
    }
    var curTags = S.kbTags ? S.kbTags(e) : (e.kb_tags || []);
    var kbTagsHtml = '<fieldset class="adm-group"><legend>وسوم الفئات والبحث</legend>' +
      '<label class="lbl">فئات إضافية (KB tags)</label><div class="adm-checks">' + KB_CATEGORY_OPTIONS.map(function (o) {
        return '<label class="adm-check"><input type="checkbox" data-kbtag="' + esc(o[0]) + '"' + (curTags.indexOf(o[0]) !== -1 ? ' checked' : '') + '> ' + esc(o[1]) + '</label>';
      }).join('') + '</div>' +
      '<label class="lbl">كلمات بحث إضافية (سطر لكل كلمة)</label><textarea data-f="tags" rows="2">' + esc((e.tags || []).join('\n')) + '</textarea></fieldset>';
    var off = e.official || {};
    var officialHtml = '<fieldset class="adm-group"><legend>السعر الرسمي te.eg (مرجع فقط)</legend>' +
      '<label class="lbl">قبل الضريبة (جنيه)</label><input type="text" inputmode="decimal" autocomplete="off" data-num="1" data-f="official_excl" value="' + esc(off.excl == null ? '' : off.excl) + '">' +
      '<label class="lbl">شامل الضريبة (جنيه)</label><input type="text" inputmode="decimal" autocomplete="off" data-num="1" data-f="official_incl" value="' + esc(off.incl == null ? '' : off.incl) + '">' +
      '<label class="lbl">تاريخ الفحص (YYYY-MM-DD)</label><input type="text" data-f="official_checked" value="' + esc(off.checked || '') + '">' +
      '<label class="lbl">ملحوظة</label><input type="text" data-f="official_note" value="' + esc(off.note || '') + '"></fieldset>';
    var instRows = (e.installments || []).map(function (x, xi) {
      return '<div class="card"><b>خطة ' + esc(xi + 1) + '</b>' + ['months', 'total_excl', 'total_incl', 'down_payment_incl', 'monthly_excl', 'monthly_count'].map(function (f) {
        return '<label class="lbl">' + esc(S.FIELD_LABELS[f] || f) + '</label><input type="text" inputmode="decimal" autocomplete="off" data-inst="' + esc(xi) + ':' + esc(f) + '" value="' + esc(x[f] == null ? '' : x[f]) + '">';
      }).join('') + '<label class="lbl">ملحوظة</label><input type="text" data-inst="' + esc(xi) + ':note" value="' + esc(x.note || '') + '"></div>';
    }).join('');
    var instHtml = (e.installments || []).length ? '<fieldset class="adm-group"><legend>خطط التقسيط</legend>' + instRows + '</fieldset>' : '';
    var addable = ADDABLE_FIELDS.filter(function (f) { return e[f[0]] == null && mainKeys.indexOf(f[0]) === -1; });
    var addableHtml = '<fieldset class="adm-group"><legend>إضافة حقل غير موجود</legend><div id="peAddedFields"></div>' +
      '<label class="lbl">اختر حقلًا لإضافته للباقة</label><select id="peAddFieldSel"><option value="">—</option>' + addable.map(function (f) { return '<option value="' + esc(f[0]) + '">' + esc(f[1]) + '</option>'; }).join('') + '</select>' +
      '<div class="actions"><button type="button" class="btn ghost sm" id="peAddFieldBtn">➕ إضافة الحقل</button></div></fieldset>';
    var originSysId = null;
    (S.state.K.systems || []).forEach(function (s) { (s.packages || []).concat(s.devices || []).forEach(function (p) { if (p.id === pkgId) originSysId = s.id; }); });
    var moveHtml = '<fieldset class="adm-group"><legend>نقل الباقة لنظام آخر</legend>' +
      '<label class="lbl">النظام الحالي: ' + esc(sys ? sys.name_ar : '') + ' — النقل بيحتفظ بمعرّف الباقة وروابطها</label>' +
      '<select id="peMoveSys"><option value="">بدون نقل</option>' + S.getSystems(true).filter(function (s) { return !sys || s.id !== sys.id; }).map(function (s) { return '<option value="' + esc(s.id) + '">' + esc(s.name_ar) + '</option>'; }).join('') + '</select></fieldset>';
    U().openModal('<h2>✏️ تعديل باقة — ' + esc(e.name) + '</h2><p class="muted">' + esc(sys ? sys.name_ar : '') + ' — التعديلات بتتحفظ على السيرفر وبتظهر لكل الموظفين فورًا، وبتتسجل في سجل التدقيق — البيانات الأصلية نفسها مش بتتغيّر.</p><div id="admFormErr"></div>' +
      groupedMainFields(fieldRow) + availSelects(e, ov) + kbTagsHtml + officialHtml + instHtml +
      (extraKeys.length ? '<fieldset class="adm-group"><legend>حقول إضافية موجودة</legend>' + extraKeys.map(function (k) { return fieldRow(k, S.FIELD_LABELS[k] || k, fieldTypeOf(k) === 'number' ? 'number' : 'text'); }).join('') + '</fieldset>' : '') +
      addableHtml + moveHtml +
      '<fieldset class="adm-group"><legend>المزايا والملاحظات</legend>' +
      '<label class="lbl">المزايا (سطر لكل ميزة)</label><textarea data-f="features" rows="4">' + esc((e.features || []).join('\n')) + '</textarea>' +
      '<label class="lbl">ملاحظات</label><textarea data-f="notes" rows="2">' + esc(e.notes || '') + '</textarea></fieldset>' +
      '<div class="actions"><button class="btn" id="peSave">💾 حفظ التعديلات</button>' +
      (Object.keys(ov).length ? '<button class="btn danger sm" id="peReset">استعادة الأصلي</button>' : '') +
      '<button class="btn ghost sm" id="peCustom">➕ حقول مخصصة</button>' +
      '<button class="btn ghost sm" id="peCancel">إلغاء</button></div>');
    $('#peCancel').onclick = function () { U().closeModal(); };
    var addBtn = $('#peAddFieldBtn');
    if (addBtn) addBtn.onclick = function () {
      var sel = $('#peAddFieldSel');
      var f = ADDABLE_FIELDS.find(function (x) { return x[0] === sel.value; });
      if (!f) { U().toast('اختر حقلًا الأول'); return; }
      if ($('[data-f="' + f[0] + '"]', $('#modalRoot'))) { U().toast('الحقل موجود بالفعل'); return; }
      $('#peAddedFields').insertAdjacentHTML('beforeend', fieldRow(f[0], f[1], f[2]));
      sel.value = '';
    };
    $('#peSave').onclick = function () {
      var bad = invalidNumberField($('#modalRoot'), function (k) {
        if (k === 'official_excl') return off.excl;
        if (k === 'official_incl') return off.incl;
        return rawBase[k];
      });
      if (bad) { blockInvalidNumber(bad); return; }
      var instBad = null;
      $all('[data-inst]', $('#modalRoot')).forEach(function (inp) {
        if (instBad) return;
        var f = inp.dataset.inst.split(':')[1];
        if (f === 'note') return;
        var r = parseAdminNumber(inp.value);
        if (!r.ok || r.value < 0) instBad = { key: f, reason: r.ok ? 'negative' : 'not-a-number', input: inp };
      });
      if (instBad) { blockInvalidNumber(instBad); return; }
      var out = {};
      $all('[data-f]', $('#modalRoot')).forEach(function (inp) {
        var k = inp.dataset.f, v = inp.value;
        if (k === 'features') { var arr = v.split('\n').map(function (x) { return x.trim(); }).filter(Boolean); if (JSON.stringify(arr) !== JSON.stringify(rawBase.features || [])) out.features = arr; return; }
        if (k === 'tags') { var ta = v.split('\n').map(function (x) { return x.trim(); }).filter(Boolean); if (JSON.stringify(ta) !== JSON.stringify(rawBase.tags || [])) out.tags = ta; return; }
        if (k === 'notes') { if (v !== (rawBase.notes || '')) out.notes = v; return; }
        if (k === 'billing_group') { if (v) out.billing_group = v; return; }
        if (k.indexOf('official_') === 0) return;
        if (inp.dataset.bool) { var bv = v === 'true'; if (bv !== rawBase[k]) out[k] = bv; return; }
        if (inp.dataset.num) {
          var parsed = parseAdminNumber(v);
          if (parsed.empty) { if (rawBase[k] != null && rawBase[k] !== '') out[k] = null; return; }
          if (String(parsed.value) !== String(rawBase[k] == null ? '' : rawBase[k])) out[k] = parsed.value;
          return;
        }
        if (v === '') { if (rawBase[k] != null && rawBase[k] !== '') out[k] = null; return; }
        if (String(v) !== String(rawBase[k] == null ? '' : rawBase[k])) out[k] = v;
      });
      var newTags = $all('[data-kbtag]', $('#modalRoot')).filter(function (c) { return c.checked; }).map(function (c) { return c.dataset.kbtag; });
      if (JSON.stringify(newTags) !== JSON.stringify(rawBase.kb_tags || [])) out.kb_tags = newTags;
      var offNew = {};
      var oe = parseAdminNumber($('[data-f="official_excl"]').value), oi = parseAdminNumber($('[data-f="official_incl"]').value);
      if (!oe.empty) offNew.excl = oe.value;
      if (!oi.empty) offNew.incl = oi.value;
      var oc = $('[data-f="official_checked"]').value.trim(); if (oc) offNew.checked = oc;
      var on = $('[data-f="official_note"]').value.trim(); if (on) offNew.note = on;
      if (JSON.stringify(offNew) !== JSON.stringify(rawBase.official || {})) out.official = Object.keys(offNew).length ? offNew : null;
      if ((e.installments || []).length) {
        var instNew = (rawBase.installments || []).map(function (x, xi) {
          var c = {};
          ['months', 'total_excl', 'total_incl', 'down_payment_incl', 'monthly_excl', 'monthly_count'].forEach(function (f) {
            var inp = $('[data-inst="' + xi + ':' + f + '"]');
            var r = inp ? parseAdminNumber(inp.value) : { empty: true };
            if (!r.empty) c[f] = r.value; else if (x[f] != null) c[f] = x[f];
          });
          var ni = $('[data-inst="' + xi + ':note"]');
          if (ni && ni.value.trim()) c.note = ni.value.trim();
          return c;
        });
        if (JSON.stringify(instNew) !== JSON.stringify(rawBase.installments || [])) out.installments = instNew;
      }
      var moveTarget = $('#peMoveSys') ? $('#peMoveSys').value : '';
      var moved = false;
      if (moveTarget) {
        if (moveTarget === originSysId) delete S.state.admin.pkgMoves[pkgId];
        else S.state.admin.pkgMoves[pkgId] = moveTarget;
        moved = true;
      }
      if (Object.keys(out).length) { out._updated_at = today(); S.state.admin.pkgOverrides[pkgId] = out; }
      else delete S.state.admin.pkgOverrides[pkgId];
      persist(moved ? 'package_move' : 'price_edit', moved ? 'اتنقلت الباقة واتحفظت تعديلاتها ✅' : 'اتحفظت تعديلات الباقة ✅', function () {
        U().closeModal(); U().rerender();
        if (root.WEText && WEText.clearDataTextKeys) WEText.clearDataTextKeys(['pkg:' + pkgId + ':']);
      });
    };
    var pr = $('#peReset'); if (pr) pr.onclick = function () {
      U().confirmModal('استعادة «' + e.name + '» للأصلي هتمسح كل تعديلاتك عليها. متأكد؟', { title: 'استعادة الأصلي', okLabel: 'استعيد الأصلي', danger: true }).then(function (ok) {
        if (!ok) return;
        delete S.state.admin.pkgOverrides[pkgId];
        persist('package_reset', 'رجعت الباقة للأصلي', function () { openPackageEditor(pkgId); });
      });
    };
    $('#peCustom').onclick = function () { openCustomFields('pkg', pkgId); };
  }

  function openCustomFields(kind, id) {
    var map = kind === 'pkg' ? S.state.admin.pkgCustomFields : S.state.admin.sysCustomFields;
    var list = map[id] || [];
    var title = kind === 'pkg' ? (S.getPackage(id) || {}).name : (S.getSystem(id) || {}).name_ar;
    function renderList() {
      return list.map(function (f, i) {
        return '<div class="card"><label class="lbl">اسم الحقل</label><input data-cf-label="' + esc(i) + '" value="' + esc(f.label) + '">' +
          '<label class="lbl">القيمة</label><input data-cf-value="' + esc(i) + '" value="' + esc(f.value) + '">' +
          '<div class="actions"><button class="btn danger sm" data-cf-del="' + esc(i) + '">حذف الحقل</button></div></div>';
      }).join('');
    }
    U().openModal('<h2>➕ حقول مخصصة — ' + esc(title || '') + '</h2><p class="muted">الحقول دي هتظهر في صفحة ' + (kind === 'pkg' ? 'الباقة' : 'النظام') + ' تحت «بيانات إضافية». الحذف والإضافة هنا مش بيتحفظوا غير لما تدوس «حفظ الكل».</p><div id="cfList">' + renderList() + '</div>' +
      '<div class="card"><label class="lbl">حقل جديد — الاسم</label><input id="cfNewLabel" placeholder="مثال: كود العرض الداخلي"><label class="lbl">القيمة</label><input id="cfNewValue" placeholder="القيمة"><div class="actions"><button class="btn secondary sm" id="cfAdd">➕ إضافة</button></div></div>' +
      '<div class="actions"><button class="btn" id="cfSave">💾 حفظ الكل</button><button class="btn ghost sm" id="cfCancel">إلغاء</button></div>');
    $('#cfCancel').onclick = function () { U().closeModal(); };
    function collect() {
      var out = [];
      list.forEach(function (_, i) {
        var l = $('[data-cf-label="' + i + '"]'), v = $('[data-cf-value="' + i + '"]');
        if (l && l.value.trim()) out.push({ label: l.value.trim(), value: v ? v.value.trim() : '' });
      });
      return out;
    }
    $('#cfAdd').onclick = function () {
      var l = $('#cfNewLabel').value.trim(), v = $('#cfNewValue').value.trim();
      if (!l) { U().toast('اكتب اسم الحقل'); return; }
      list = collect(); list.push({ label: l, value: v });
      $('#cfList').innerHTML = renderList(); bindDel();
      $('#cfNewLabel').value = ''; $('#cfNewValue').value = '';
    };
    function bindDel() {
      $all('[data-cf-del]').forEach(function (b) {
        b.onclick = function () { list = collect(); list.splice(+b.dataset.cfDel, 1); $('#cfList').innerHTML = renderList(); bindDel(); };
      });
    }
    bindDel();
    $('#cfSave').onclick = function () {
      var out = collect();
      if (out.length) map[id] = out; else delete map[id];
      persist('custom_fields', 'اتحفظت الحقول المخصصة ✅', function () { U().closeModal(); U().rerender(); });
    };
  }

  function openAddPackage(sysId) {
    var sys = S.getSystem(sysId); if (!sys) return;
    function fieldRow(key, label, type) {
      return '<label class="lbl">' + esc(label) + '</label>' + (type === 'number' ? '<input type="text" inputmode="decimal" autocomplete="off" data-num="1" data-f="' + esc(key) + '">' : '<input type="text" data-f="' + esc(key) + '">');
    }
    U().openModal('<h2>➕ إضافة باقة — ' + esc(sys.name_ar) + '</h2><div id="admFormErr"></div>' +
      groupedMainFields(fieldRow) + availSelects({ billing: 'prepaid', period: 'monthly' }) +
      '<fieldset class="adm-group"><legend>إضافة حقل</legend><div id="apAddedFields"></div>' +
      '<label class="lbl">اختر حقلًا لإضافته</label><select id="apAddFieldSel"><option value="">—</option>' + ADDABLE_FIELDS.map(function (f) { return '<option value="' + esc(f[0]) + '">' + esc(f[1]) + '</option>'; }).join('') + '</select>' +
      '<div class="actions"><button type="button" class="btn ghost sm" id="apAddFieldBtn">➕ إضافة الحقل</button></div></fieldset>' +
      '<fieldset class="adm-group"><legend>المزايا والملاحظات</legend>' +
      '<label class="lbl">المزايا (سطر لكل ميزة)</label><textarea data-f="features" rows="3"></textarea>' +
      '<label class="lbl">كلمات بحث إضافية (سطر لكل كلمة)</label><textarea data-f="tags" rows="2"></textarea>' +
      '<label class="lbl">ملاحظات</label><textarea data-f="notes" rows="2"></textarea></fieldset>' +
      '<div class="actions"><button class="btn" id="apSave">💾 إضافة الباقة</button><button class="btn ghost sm" id="apCancel">إلغاء</button></div>');
    $('#apCancel').onclick = function () { U().closeModal(); };
    $('#apAddFieldBtn').onclick = function () {
      var sel = $('#apAddFieldSel');
      var f = ADDABLE_FIELDS.find(function (x) { return x[0] === sel.value; });
      if (!f) { U().toast('اختر حقلًا الأول'); return; }
      if ($('[data-f="' + f[0] + '"]', $('#modalRoot'))) { U().toast('الحقل موجود بالفعل'); return; }
      $('#apAddedFields').insertAdjacentHTML('beforeend', fieldRow(f[0], f[1], f[2]));
      sel.value = '';
    };
    $('#apSave').onclick = function () {
      var bad = invalidNumberField($('#modalRoot'), null);
      if (bad) { blockInvalidNumber(bad); return; }
      var p = { id: uid('adm-pkg-'), _adminAdded: true, source_page: null, tags: [] };
      $all('[data-f]', $('#modalRoot')).forEach(function (inp) {
        var k = inp.dataset.f, v = inp.value.trim();
        if (!v) return;
        if (k === 'features' || k === 'tags') { p[k] = v.split('\n').map(function (x) { return x.trim(); }).filter(Boolean); return; }
        p[k] = inp.dataset.num ? parseAdminNumber(v).value : v;
      });
      if (!p.name) { showFormError('اسم الباقة مطلوب — اكتبه في «البيانات الأساسية».'); return; }
      (S.state.admin.addedPackages[sysId] = S.state.admin.addedPackages[sysId] || []).push(p);
      persist('package_add', 'اتضافت الباقة ✅', function () { U().closeModal(); U().rerender(); });
    };
  }

  /* Type of a package field inferred from the data (for null-valued
     fields the editor still renders with the right input type). */
  var _fieldTypeCache = null;
  function fieldTypeOf(key) {
    if (!_fieldTypeCache) {
      _fieldTypeCache = {};
      S.allPackages(true).forEach(function (p) {
        Object.keys(p).forEach(function (k) {
          if (_fieldTypeCache[k]) return;
          var v = p[k];
          if (typeof v === 'number') _fieldTypeCache[k] = 'number';
          else if (typeof v === 'string') _fieldTypeCache[k] = 'text';
          else if (typeof v === 'boolean') _fieldTypeCache[k] = 'bool';
        });
      });
    }
    return _fieldTypeCache[key] || null;
  }

  /* ---------- structural array editors (editability audit) ---------- */
  function rowsEditorHtml(prefix, items, rowFn, addLabel) {
    return '<div id="' + prefix + 'Rows">' + items.map(rowFn).join('') + '</div>' +
      '<div class="actions"><button type="button" class="btn ghost sm" id="' + prefix + 'Add">➕ ' + esc(addLabel) + '</button></div>';
  }
  function bindRowsEditor(prefix, items, rowFn, emptyItem, collectFn) {
    function render() {
      var box = $('#' + prefix + 'Rows');
      if (!box) return;
      box.innerHTML = items.map(rowFn).join('');
      $all('[data-rowdel]', box).forEach(function (b) {
        b.onclick = function () { collectFn(items); items.splice(+b.dataset.rowdel, 1); render(); };
      });
    }
    var add = $('#' + prefix + 'Add');
    if (add) add.onclick = function () { collectFn(items); items.push(emptyItem()); render(); };
    render();
    return render;
  }
  function codeRow(prefix) {
    return function (c, i) {
      return '<div class="card"><label class="lbl">الكود</label><input data-rf="' + prefix + ':' + i + ':code" value="' + esc(c.code || '') + '" dir="ltr">' +
        '<label class="lbl">الخدمة</label><input data-rf="' + prefix + ':' + i + ':service" value="' + esc(c.service || c.desc || '') + '">' +
        '<label class="lbl">التصنيف</label><input data-rf="' + prefix + ':' + i + ':category" value="' + esc(c.category || '') + '">' +
        '<div class="actions"><button type="button" class="btn danger sm" data-rowdel="' + i + '">حذف الكود</button></div></div>';
    };
  }
  function collectCodes(prefix, items) {
    var out = [];
    items.forEach(function (c, i) {
      var g = function (f) { var el = $('[data-rf="' + prefix + ':' + i + ':' + f + '"]'); return el ? el.value.trim() : ''; };
      var code = g('code'), service = g('service');
      if (!code && !service) return;
      var cc = { code: code, service: service };
      var cat = g('category'); if (cat) cc.category = cat;
      if (c.reviewed_at) cc.reviewed_at = c.reviewed_at;
      out.push(cc);
    });
    return out;
  }
  function feeRow(prefix) {
    return function (f, i) {
      var amt = f.amount_incl != null ? f.amount_incl : (f.amount != null ? f.amount : '');
      return '<div class="card"><label class="lbl">اسم الرسم</label><input data-rf="' + prefix + ':' + i + ':name" value="' + esc(f.name || '') + '">' +
        '<label class="lbl">المبلغ شامل الضريبة (جنيه)</label><input type="text" inputmode="decimal" autocomplete="off" data-rfnum="' + prefix + ':' + i + ':amount_incl" value="' + esc(amt) + '">' +
        '<label class="lbl">المبلغ قبل الضريبة (جنيه)</label><input type="text" inputmode="decimal" autocomplete="off" data-rfnum="' + prefix + ':' + i + ':amount_excl" value="' + esc(f.amount_excl == null ? '' : f.amount_excl) + '">' +
        '<label class="lbl">ملحوظة</label><input data-rf="' + prefix + ':' + i + ':notes" value="' + esc(f.notes || f.note || '') + '">' +
        '<div class="actions"><button type="button" class="btn danger sm" data-rowdel="' + i + '">حذف الرسم</button></div></div>';
    };
  }
  function collectFees(prefix, items) {
    var out = [];
    items.forEach(function (f, i) {
      var g = function (fld) { var el = $('[data-rf="' + prefix + ':' + i + ':' + fld + '"]'); return el ? el.value.trim() : ''; };
      var an = $('[data-rfnum="' + prefix + ':' + i + ':amount_incl"]');
      var ae = $('[data-rfnum="' + prefix + ':' + i + ':amount_excl"]');
      var name = g('name');
      if (!name && !(an && an.value.trim())) return;
      var c = { name: name };
      if (an && an.value.trim()) c.amount_incl = parseAdminNumber(an.value).value;
      if (ae && ae.value.trim()) c.amount_excl = parseAdminNumber(ae.value).value;
      if (f.amount != null && c.amount_incl == null) c.amount = f.amount;
      var notes = g('notes'); if (notes) c.notes = notes;
      if (f.reviewed_at) c.reviewed_at = f.reviewed_at;
      if (f.source) c.source = f.source;
      out.push(c);
    });
    return out;
  }
  function procRow(prefix) {
    return function (pr, i) {
      return '<div class="card"><label class="lbl">عنوان الإجراء</label><input data-rf="' + prefix + ':' + i + ':title" value="' + esc(pr.title || '') + '">' +
        '<label class="lbl">الخطوات (سطر لكل خطوة)</label><textarea data-rf="' + prefix + ':' + i + ':steps" rows="4">' + esc((pr.steps || []).join('\n')) + '</textarea>' +
        '<label class="lbl">المستندات المطلوبة (سطر لكل مستند)</label><textarea data-rf="' + prefix + ':' + i + ':documents" rows="2">' + esc((pr.documents || []).join('\n')) + '</textarea>' +
        '<label class="lbl">التصنيف</label><input data-rf="' + prefix + ':' + i + ':category" value="' + esc(pr.category || '') + '">' +
        '<label class="lbl">ملحوظات</label><textarea data-rf="' + prefix + ':' + i + ':notes" rows="2">' + esc(pr.notes || '') + '</textarea>' +
        '<div class="actions"><button type="button" class="btn danger sm" data-rowdel="' + i + '">حذف الإجراء</button></div></div>';
    };
  }
  function collectProcs(prefix, items) {
    var out = [];
    items.forEach(function (pr, i) {
      var g = function (f) { var el = $('[data-rf="' + prefix + ':' + i + ':' + f + '"]'); return el ? el.value : ''; };
      var title = g('title').trim();
      if (!title) return;
      var c = { title: title, steps: g('steps').split('\n').map(function (x) { return x.trim(); }).filter(Boolean), documents: g('documents').split('\n').map(function (x) { return x.trim(); }).filter(Boolean) };
      var cat = g('category').trim(); if (cat) c.category = cat;
      var notes = g('notes').trim(); if (notes) c.notes = notes;
      if (pr.wiki != null) c.wiki = pr.wiki;
      if (pr.reviewed_at) c.reviewed_at = pr.reviewed_at;
      out.push(c);
    });
    return out;
  }
  function faqRow(prefix) {
    return function (fq, i) {
      return '<div class="card"><label class="lbl">السؤال</label><textarea data-rf="' + prefix + ':' + i + ':q" rows="2">' + esc(fq.q || '') + '</textarea>' +
        '<label class="lbl">الإجابة</label><textarea data-rf="' + prefix + ':' + i + ':a" rows="3">' + esc(fq.a || '') + '</textarea>' +
        '<div class="actions"><button type="button" class="btn danger sm" data-rowdel="' + i + '">حذف السؤال</button></div></div>';
    };
  }
  function collectFaqs(prefix, items) {
    var out = [];
    items.forEach(function (fq, i) {
      var q = $('[data-rf="' + prefix + ':' + i + ':q"]'), a = $('[data-rf="' + prefix + ':' + i + ':a"]');
      var qv = q ? q.value.trim() : '';
      if (!qv) return;
      out.push({ q: qv, a: a ? a.value.trim() : '' });
    });
    return out;
  }
  function instRow(prefix) {
    return function (x, i) {
      return '<div class="card"><label class="lbl">الجهاز</label><input data-rf="' + prefix + ':' + i + ':device" value="' + esc(x.device || '') + '">' +
        ['cash_incl', 'down20', 'monthly12_down20', 'down50', 'monthly12_down50'].map(function (f) {
          return '<label class="lbl">' + esc(S.FIELD_LABELS[f] || f) + '</label><input type="text" inputmode="decimal" autocomplete="off" data-rfnum="' + prefix + ':' + i + ':' + f + '" value="' + esc(x[f] == null ? '' : x[f]) + '">';
        }).join('') +
        '<label class="lbl">ملحوظة</label><input data-rf="' + prefix + ':' + i + ':note" value="' + esc(x.note || '') + '">' +
        '<div class="actions"><button type="button" class="btn danger sm" data-rowdel="' + i + '">حذف الجهاز</button></div></div>';
    };
  }
  function collectInsts(prefix, items) {
    var out = [];
    items.forEach(function (x, i) {
      var dev = $('[data-rf="' + prefix + ':' + i + ':device"]');
      var c = {};
      if (dev && dev.value.trim()) c.device = dev.value.trim();
      ['cash_incl', 'down20', 'monthly12_down20', 'down50', 'monthly12_down50'].forEach(function (f) {
        var el = $('[data-rfnum="' + prefix + ':' + i + ':' + f + '"]');
        if (el && el.value.trim()) c[f] = parseAdminNumber(el.value).value;
      });
      var n = $('[data-rf="' + prefix + ':' + i + ':note"]');
      if (n && n.value.trim()) c.note = n.value.trim();
      if (Object.keys(c).length) out.push(c);
    });
    return out;
  }
  function xrefRow(prefix, systems) {
    return function (x, i) {
      return '<div class="card"><label class="lbl">النظام المرتبط</label><select data-rf="' + prefix + ':' + i + ':system">' + systems.map(function (s) {
        return '<option value="' + esc(s.id) + '"' + (x.system === s.id ? ' selected' : '') + '>' + esc(s.name_ar) + '</option>';
      }).join('') + '</select>' +
        '<label class="lbl">ملحوظة الربط</label><textarea data-rf="' + prefix + ':' + i + ':note" rows="2">' + esc(x.note || '') + '</textarea>' +
        '<div class="actions"><button type="button" class="btn danger sm" data-rowdel="' + i + '">حذف الربط</button></div></div>';
    };
  }
  function collectXrefs(prefix, items) {
    var out = [];
    items.forEach(function (x, i) {
      var s = $('[data-rf="' + prefix + ':' + i + ':system"]'), n = $('[data-rf="' + prefix + ':' + i + ':note"]');
      if (!s) return;
      out.push({ system: s.value, note: n ? n.value.trim() : '' });
    });
    return out;
  }
  function invalidRowsNumber() {
    var bad = null;
    $all('[data-rfnum]', $('#modalRoot')).forEach(function (inp) {
      if (bad) return;
      var f = inp.dataset.rfnum.split(':')[2];
      var r = parseAdminNumber(inp.value);
      if (!r.ok) bad = { key: f, reason: 'not-a-number', input: inp };
      else if (r.value != null && r.value < 0) bad = { key: f, reason: 'negative', input: inp };
    });
    return bad;
  }
  function cloneJson(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }

  function openSystemEditor(sysId) {
    var sys = S.getSystem(sysId); if (!sys) return;
    var ov = S.state.admin.sysOverrides[sysId] || {};
    var rawSys = (S.state.K.systems || []).find(function (s) { return s.id === sysId; }) || (S.state.admin.addedSystems || []).find(function (s) { return s.id === sysId; }) || sys;
    var bs = S.systemBillingState(sys);
    var billSel = bs.manual ? bs.group : bs.group;
    var billConfirmed = bs.confirmed;
    var codesW = cloneJson(sys.codes || []).filter(function (c) { return !c.id; });
    var feesW = cloneJson(sys.fees || []).filter(function (f) { return !f.id; });
    var procsW = cloneJson(sys.procedures || []).filter(function (pr) { return !pr.id; });
    var faqsW = cloneJson(sys.faqs || []);
    var instsW = cloneJson(sys.installments || []);
    var xrefsW = cloneJson(sys.cross_refs || []);
    var allSystems = S.getSystems(true);
    var matrixHtml = '';
    if (sys.matrices) {
      matrixHtml = '<fieldset class="adm-group"><legend>جداول أسعار Gold Home (حسب سعة سوبر)</legend>' + Object.keys(sys.matrices).map(function (mn) {
        var m = sys.matrices[mn];
        var tiers = {};
        Object.keys(m.rows_super_gb || {}).forEach(function (gb) { Object.keys(m.rows_super_gb[gb]).forEach(function (t) { tiers[t] = 1; }); });
        var tierList = Object.keys(tiers).sort(function (a, b) { return +a - +b; });
        return '<h3>' + esc(mn === 'gold_home_staff50_price_incl' ? 'بعد خصم الموظفين 50%' : 'قبل الخصم') + '</h3>' +
          Object.keys(m.rows_super_gb || {}).sort(function (a, b) { return +a - +b; }).map(function (gb) {
            return '<div class="card"><b>سوبر ' + esc(gb) + ' جيجا</b>' + tierList.map(function (t) {
              var v = m.rows_super_gb[gb][t];
              return '<label class="lbl">Gold ' + esc(t) + '</label><input type="text" inputmode="decimal" autocomplete="off" data-rfnum="mx:' + esc(mn) + ':' + esc(gb) + ':' + esc(t) + '" value="' + esc(v == null ? '' : v) + '">';
            }).join('') + '</div>';
          }).join('') +
          '<label class="lbl">ملحوظة الجدول</label><textarea data-mxnote="' + esc(mn) + '" rows="2">' + esc(m.note || '') + '</textarea>';
      }).join('') + '</fieldset>';
    }
    U().openModal('<h2>✏️ تعديل نظام — ' + esc(sys.name_ar) + '</h2><p class="muted">التعديلات بتتحفظ على السيرفر وبتظهر لكل الموظفين فورًا، وبتتسجل في سجل التدقيق — البيانات الأصلية نفسها مش بتتغيّر.</p><div id="admFormErr"></div>' +
      '<fieldset class="adm-group"><legend>نوع النظام (تصنيف الفوترة)</legend>' +
      '<p class="muted small">حدد نوع النظام بنفسك: أول ما تحدد، النظام بينتقل فورًا للقسم الصحيح (كارت/فاتورة/شركات) في كل مكان، وتصنيفك هو الحقيقة النهائية ومش بيتغير بأي تحديث.</p>' +
      billingSegmented(sysId, billSel) +
      '<p class="muted small" id="seBillState">' + (billConfirmed ? '✅ التصنيف مؤكد يدويًا — ' + esc(S.GROUP_SHORT[billSel] || billSel) : '⚠️ التصنيف غير مؤكد — الحالي: ' + esc(S.GROUP_SHORT[bs.group] || bs.group) + (bs.uncertainCount ? ' · ' + esc(bs.uncertainCount) + ' باقة غير مؤكدة التصنيف' : '')) + '</p>' +
      (bs.manual ? '<div class="actions"><button type="button" class="btn ghost sm" id="seBillReset">إلغاء التصنيف اليدوي</button></div>' : '') +
      '</fieldset>' +
      '<fieldset class="adm-group"><legend>البيانات الأساسية</legend>' +
      '<label class="lbl">الاسم بالعربي</label><input id="seNameAr" value="' + esc(sys.name_ar) + '">' +
      '<label class="lbl">الاسم بالإنجليزي</label><input id="seNameEn" value="' + esc(sys.name_en || '') + '">' +
      '<label class="lbl">فئة المعرفة (KB)</label>' + kbCategorySelect('__se_kb_category', sys.kb_category || '').replace('data-f=', 'id="seKbCat" data-x=') +
      '<label class="lbl">الرابط الرسمي te.eg</label><input id="seOffUrl" value="' + esc(sys.official_url || '') + '" dir="ltr">' +
      '<label class="lbl">نوع الرابط الرسمي</label><input id="seOffUrlType" value="' + esc(sys.official_url_type || '') + '">' +
      '<label class="lbl">النظام البديل (للموقوفات)</label><select id="seSuccessor"><option value="">—</option>' + allSystems.filter(function (s) { return s.id !== sysId; }).map(function (s) { return '<option value="' + esc(s.id) + '"' + (sys.successor === s.id ? ' selected' : '') + '>' + esc(s.name_ar) + '</option>'; }).join('') + '</select></fieldset>' +
      '<fieldset class="adm-group"><legend>محتوى النظام</legend>' +
      '<label class="lbl">نبذة النظام</label><textarea id="seDesc" rows="4">' + esc(sys.description || '') + '</textarea>' +
      '<label class="lbl">ملحوظة التوفر</label><textarea id="seAvailNote" rows="2">' + esc(sys.availability_note || '') + '</textarea>' +
      '<label class="lbl">المزايا (سطر لكل ميزة)</label><textarea id="seFeats" rows="5">' + esc((sys.system_features || []).join('\n')) + '</textarea>' +
      '<label class="lbl">الشروط (سطر لكل شرط)</label><textarea id="seConds" rows="5">' + esc((sys.conditions || []).join('\n')) + '</textarea>' +
      '<label class="lbl">ملاحظات المصدر (سطر لكل ملاحظة)</label><textarea id="seSnotes" rows="3">' + esc((sys.source_notes || []).join('\n')) + '</textarea></fieldset>' +
      '<fieldset class="adm-group"><legend>التوفر والقسم</legend>' +
      '<label class="lbl">التوفر (Grandfather)</label><select id="seAvail"><option value="current"' + ((sys.availability || 'current') === 'current' ? ' selected' : '') + '>متاح للبيع الجديد</option><option value="grandfather"' + (sys.availability === 'grandfather' ? ' selected' : '') + '>Grandfather — عملاء حاليين فقط</option><option value="check"' + (sys.availability === 'check' ? ' selected' : '') + '>قيد التأكيد</option></select>' +
      '<label class="lbl">القسم</label><select id="seDiv">' + (S.state.K.divisions || []).map(function (d) { return '<option value="' + esc(d.id) + '"' + (sys.division === d.id ? ' selected' : '') + '>' + esc(d.name_ar) + '</option>'; }).join('') + '</select></fieldset>' +
      '<fieldset class="adm-group"><legend>أكواد النظام</legend>' + rowsEditorHtml('seCodes', codesW, codeRow('seCodes'), 'إضافة كود') + '</fieldset>' +
      '<fieldset class="adm-group"><legend>رسوم النظام</legend>' + rowsEditorHtml('seFees', feesW, feeRow('seFees'), 'إضافة رسم') + '</fieldset>' +
      '<fieldset class="adm-group"><legend>إجراءات النظام</legend>' + rowsEditorHtml('seProcs', procsW, procRow('seProcs'), 'إضافة إجراء') + '</fieldset>' +
      '<fieldset class="adm-group"><legend>أسئلة شائعة</legend>' + rowsEditorHtml('seFaqs', faqsW, faqRow('seFaqs'), 'إضافة سؤال') + '</fieldset>' +
      (instsW.length || sysId === 'we-air' ? '<fieldset class="adm-group"><legend>تقسيط الأجهزة</legend>' + rowsEditorHtml('seInsts', instsW, instRow('seInsts'), 'إضافة جهاز') + '</fieldset>' : '') +
      matrixHtml +
      '<fieldset class="adm-group"><legend>روابط بأنظمة تانية</legend>' + rowsEditorHtml('seXrefs', xrefsW, xrefRow('seXrefs', allSystems), 'إضافة ربط') + '</fieldset>' +
      '<div class="actions"><button class="btn" id="seSave">💾 حفظ</button>' +
      (Object.keys(ov).length ? '<button class="btn danger sm" id="seReset">استعادة الأصلي</button>' : '') +
      '<button class="btn ghost sm" id="seCustom">➕ حقول مخصصة</button>' +
      '<button class="btn ghost sm" id="seCancel">إلغاء</button></div>');
    $('#seCancel').onclick = function () { U().closeModal(); };
    $all('[data-billseg]', $('#modalRoot')).forEach(function (b) {
      b.onclick = function () {
        billSel = b.dataset.billseg.split(':')[1];
        billConfirmed = true;
        $all('[data-billseg]', $('#modalRoot')).forEach(function (x) {
          var on = x.dataset.billseg.split(':')[1] === billSel;
          x.classList.toggle('ghost', !on);
          x.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        var st = $('#seBillState');
        if (st) st.textContent = '✅ التصنيف مؤكد يدويًا — ' + (S.GROUP_SHORT[billSel] || billSel) + ' (هيتطبق عند الحفظ)';
      };
    });
    var billReset = $('#seBillReset');
    if (billReset) billReset.onclick = function () {
      billSel = null; billConfirmed = false;
      var st = $('#seBillState');
      if (st) st.textContent = '⚠️ التصنيف اليدوي هيتلغي عند الحفظ — هيرجع للتصنيف التلقائي';
    };
    bindRowsEditor('seCodes', codesW, codeRow('seCodes'), function () { return { code: '', service: '' }; }, function (items) { var c = collectCodes('seCodes', items); items.length = 0; c.forEach(function (x) { items.push(x); }); });
    bindRowsEditor('seFees', feesW, feeRow('seFees'), function () { return { name: '', amount_incl: '' }; }, function (items) { var c = collectFees('seFees', items); items.length = 0; c.forEach(function (x) { items.push(x); }); });
    bindRowsEditor('seProcs', procsW, procRow('seProcs'), function () { return { title: '', steps: [], documents: [] }; }, function (items) { var c = collectProcs('seProcs', items); items.length = 0; c.forEach(function (x) { items.push(x); }); });
    bindRowsEditor('seFaqs', faqsW, faqRow('seFaqs'), function () { return { q: '', a: '' }; }, function (items) { var c = collectFaqs('seFaqs', items); items.length = 0; c.forEach(function (x) { items.push(x); }); });
    if ($('#seInstsRows')) bindRowsEditor('seInsts', instsW, instRow('seInsts'), function () { return { device: '' }; }, function (items) { var c = collectInsts('seInsts', items); items.length = 0; c.forEach(function (x) { items.push(x); }); });
    bindRowsEditor('seXrefs', xrefsW, xrefRow('seXrefs', allSystems), function () { return { system: allSystems[0] ? allSystems[0].id : '', note: '' }; }, function (items) { var c = collectXrefs('seXrefs', items); items.length = 0; c.forEach(function (x) { items.push(x); }); });
    $('#seSave').onclick = function () {
      var bad = invalidRowsNumber();
      if (bad) { blockInvalidNumber(bad); return; }
      var so = {};
      Object.keys(ov).forEach(function (k) { if (k.charAt(0) !== '_') so[k] = ov[k]; });
      so.name_ar = $('#seNameAr').value.trim() || sys.name_ar;
      so.name_en = $('#seNameEn').value.trim();
      so.description = $('#seDesc').value.trim();
      so.availability_note = $('#seAvailNote').value.trim();
      so.system_features = $('#seFeats').value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
      so.conditions = $('#seConds').value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
      var sn = $('#seSnotes').value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
      if (JSON.stringify(sn) !== JSON.stringify(rawSys.source_notes || [])) so.source_notes = sn; else delete so.source_notes;
      so.availability = $('#seAvail').value;
      so.division = $('#seDiv').value;
      var kc = $('#seKbCat').value;
      if (kc) so.kb_category = kc; else delete so.kb_category;
      var ou = $('#seOffUrl').value.trim();
      if (ou !== (rawSys.official_url || '')) so.official_url = ou; else delete so.official_url;
      var out2 = $('#seOffUrlType').value.trim();
      if (out2 !== (rawSys.official_url_type || '')) so.official_url_type = out2; else delete so.official_url_type;
      var succ = $('#seSuccessor').value;
      if (succ !== (rawSys.successor || '')) so.successor = succ; else delete so.successor;
      var writtenArrays = [];
      function setArray(field, value, baseVal) {
        if (JSON.stringify(value) !== JSON.stringify(baseVal || [])) { so[field] = value; writtenArrays.push(field); }
        else delete so[field];
      }
      setArray('codes', collectCodes('seCodes', codesW), (rawSys.codes || []).filter(function (c) { return !c.id; }));
      setArray('fees', collectFees('seFees', feesW), (rawSys.fees || []).filter(function (f) { return !f.id; }));
      setArray('procedures', collectProcs('seProcs', procsW), (rawSys.procedures || []).filter(function (pr) { return !pr.id; }));
      setArray('faqs', collectFaqs('seFaqs', faqsW), rawSys.faqs || []);
      if ($('#seInstsRows')) setArray('installments', collectInsts('seInsts', instsW), rawSys.installments || []);
      setArray('cross_refs', collectXrefs('seXrefs', xrefsW), rawSys.cross_refs || []);
      if (sys.matrices) {
        var mats = {};
        Object.keys(sys.matrices).forEach(function (mn) {
          var m = sys.matrices[mn];
          var rows = {};
          Object.keys(m.rows_super_gb || {}).forEach(function (gb) {
            rows[gb] = {};
            Object.keys(m.rows_super_gb[gb]).forEach(function (t) {
              var inp = $('[data-rfnum="mx:' + mn + ':' + gb + ':' + t + '"]');
              var r = inp ? parseAdminNumber(inp.value) : { empty: true };
              if (!r.empty) rows[gb][t] = r.value;
            });
          });
          mats[mn] = { rows_super_gb: rows };
          var noteEl = $('[data-mxnote="' + mn + '"]');
          if (noteEl && noteEl.value.trim()) mats[mn].note = noteEl.value.trim();
        });
        if (JSON.stringify(mats) !== JSON.stringify(rawSys.matrices || {})) { so.matrices = mats; writtenArrays.push('matrices'); }
        else delete so.matrices;
      }
      if (billSel) { so.billing_group = billSel; so.billing_confirmed = true; }
      else { delete so.billing_group; delete so.billing_confirmed; }
      so._updated_at = today();
      S.state.admin.sysOverrides[sysId] = so;
      var why = billConfirmed ? 'billing_classify' : 'system_edit';
      persist(why, billConfirmed ? 'اتأكد تصنيف النظام واتحفظ تعديله ✅' : 'اتحفظ تعديل النظام ✅', function () {
        U().closeModal(); U().rerender();
        if (root.WEText) {
          var prefixes = ['sys:' + sysId + ':'];
          if (writtenArrays.indexOf('fees') !== -1) prefixes.push('fee:' + sysId + ':');
          if (writtenArrays.indexOf('codes') !== -1) prefixes.push('code:' + sysId + ':');
          if (writtenArrays.indexOf('procedures') !== -1) prefixes.push('proc:' + sysId + ':');
          if (writtenArrays.indexOf('faqs') !== -1) prefixes.push('faq:' + sysId + ':');
          if (writtenArrays.indexOf('installments') !== -1) prefixes.push('inst:' + sysId + ':');
          if (writtenArrays.indexOf('cross_refs') !== -1) prefixes.push('xref:' + sysId + ':');
          if (WEText.clearDataTextKeys) WEText.clearDataTextKeys(prefixes);
          if (WEText.archiveNumsFor) {
            if (writtenArrays.indexOf('fees') !== -1) WEText.archiveNumsFor('fee:' + sysId + ':');
            if (writtenArrays.indexOf('codes') !== -1) WEText.archiveNumsFor('code:' + sysId + ':');
            if (writtenArrays.indexOf('installments') !== -1) WEText.archiveNumsFor('inst:' + sysId + ':');
            if (writtenArrays.indexOf('matrices') !== -1) WEText.archiveNumsFor('matrix:' + sysId + ':');
          }
        }
      });
    };
    var sr = $('#seReset'); if (sr) sr.onclick = function () {
      U().confirmModal('استعادة «' + sys.name_ar + '» للأصلي هتمسح كل تعديلاتك عليه. متأكد؟', { title: 'استعادة الأصلي', okLabel: 'استعيد الأصلي', danger: true }).then(function (ok) {
        if (!ok) return;
        delete S.state.admin.sysOverrides[sysId];
        persist('system_reset', 'رجع النظام للأصلي', function () { openSystemEditor(sysId); });
      });
    };
    $('#seCustom').onclick = function () { openCustomFields('sys', sysId); };
  }

  function openAddSystem(divisionId) {
    var div = (S.state.K.divisions || []).find(function (d) { return d.id === divisionId; });
    U().openModal('<h2>➕ نظام جديد — ' + esc(div ? div.name_ar : divisionId) + '</h2><div id="admFormErr"></div>' +
      '<fieldset class="adm-group"><legend>البيانات الأساسية</legend>' +
      '<label class="lbl">اسم النظام بالعربي</label><input id="nsNameAr" placeholder="مثال: WE عرض جديد">' +
      '<label class="lbl">الاسم بالإنجليزي</label><input id="nsNameEn" placeholder="WE New Offer">' +
      '<label class="lbl">نبذة النظام</label><textarea id="nsDesc" rows="3"></textarea></fieldset>' +
      '<div class="actions"><button class="btn" id="nsSave">💾 إنشاء النظام</button><button class="btn ghost sm" id="nsCancel">إلغاء</button></div>');
    $('#nsCancel').onclick = function () { U().closeModal(); };
    $('#nsSave').onclick = function () {
      var nameAr = $('#nsNameAr').value.trim();
      if (!nameAr) { showFormError('اسم النظام مطلوب — اكتبه في «البيانات الأساسية».'); return; }
      var s = {
        id: uid('adm-sys-'), name_ar: nameAr, name_en: $('#nsNameEn').value.trim(), division: divisionId,
        description: $('#nsDesc').value.trim(), packages: [], system_features: [], conditions: [],
        codes: [], procedures: [], fees: [], faqs: [], cross_refs: [], source_pages: [], _adminAdded: true
      };
      S.state.admin.addedSystems.push(s);
      persist('system_add', 'اتعمل النظام — ضيف باقاته دلوقتي ✅', function () { U().closeModal(); U().goSystem(s.id); });
    };
  }

  function toggleHidePackage(id) {
    if (S.state.admin.hiddenPackages[id]) delete S.state.admin.hiddenPackages[id];
    else S.state.admin.hiddenPackages[id] = true;
    persist('visibility_change', null, function () { U().rerender(); });
  }
  function toggleHideSystem(id) {
    if (S.state.admin.hiddenSystems[id]) delete S.state.admin.hiddenSystems[id];
    else S.state.admin.hiddenSystems[id] = true;
    persist('visibility_change', null, function () { U().rerender(); });
  }
  function deletePackage(id) {
    var p = S.getPackage(id);
    var name = p ? S.effectivePackage(p).name : id;
    return U().confirmModal('حذف باقة «' + name + '»؟ الباقة هتتأرشف على السيرفر ومش هتظهر للموظفين (تاريخها محفوظ).', { title: 'حذف باقة', okLabel: 'احذف', danger: true }).then(function (ok) {
      if (!ok) return false;
      Object.keys(S.state.admin.addedPackages).forEach(function (sid) {
        S.state.admin.addedPackages[sid] = S.state.admin.addedPackages[sid].filter(function (x) { return x.id !== id; });
      });
      delete S.state.admin.pkgOverrides[id]; delete S.state.admin.pkgCustomFields[id]; delete S.state.admin.hiddenPackages[id];
      return persist('package_delete', 'اتحذفت الباقة', function () { U().rerender(); });
    });
  }
  function deleteSystem(id) {
    var sys = S.getSystem(id);
    var name = sys ? sys.name_ar : id;
    return U().confirmModal('حذف نظام «' + name + '» وباقاته؟ النظام هيتأرشف على السيرفر ومش هيظهر للموظفين (تاريخه محفوظ).', { title: 'حذف نظام', okLabel: 'احذف', danger: true }).then(function (ok) {
      if (!ok) return false;
      S.state.admin.addedSystems = S.state.admin.addedSystems.filter(function (s) { return s.id !== id; });
      delete S.state.admin.addedPackages[id]; delete S.state.admin.sysOverrides[id];
      delete S.state.admin.sysCustomFields[id]; delete S.state.admin.hiddenSystems[id];
      return persist('system_delete', 'اتحذف النظام', function () { U().go('systems'); });
    });
  }
  function resetPackage(id) {
    var p = S.getPackage(id);
    var name = p ? S.effectivePackage(p).name : id;
    return U().confirmModal('استعادة «' + name + '» للأصلي هتمسح تعديلاتك وحقولها المخصصة وإخفاءها. متأكد؟', { title: 'استعادة الأصلي', okLabel: 'استعيد الأصلي', danger: true }).then(function (ok) {
      if (!ok) return false;
      delete S.state.admin.pkgOverrides[id]; delete S.state.admin.pkgCustomFields[id]; delete S.state.admin.hiddenPackages[id];
      return persist('package_reset', 'رجعت الباقة للأصلي', function () { U().rerender(); });
    });
  }
  function resetSystem(id) {
    var sys = S.getSystem(id);
    var name = sys ? sys.name_ar : id;
    return U().confirmModal('استعادة «' + name + '» للأصلي هتمسح تعديلاتك وحقوله المخصصة وإخفاءه. متأكد؟', { title: 'استعادة الأصلي', okLabel: 'استعيد الأصلي', danger: true }).then(function (ok) {
      if (!ok) return false;
      delete S.state.admin.sysOverrides[id]; delete S.state.admin.sysCustomFields[id]; delete S.state.admin.hiddenSystems[id];
      return persist('system_reset', 'رجع النظام للأصلي', function () { U().rerender(); });
    });
  }
  function resetAllAdmin() {
    U().confirmModal('استعادة البيانات الأصلية هتمسح كل تعديلاتك وإضافاتك (الباقات والأنظمة المضافة والتعديلات). التارجت والمبيعات مش هيتأثروا. متأكد؟', { title: 'استعادة البيانات الأصلية', okLabel: 'استعيد الأصلي', danger: true }).then(function (ok) {
      if (!ok) return;
      S.state.admin = { pkgOverrides: {}, pkgCustomFields: {}, sysCustomFields: {}, sysOverrides: {}, addedPackages: {}, addedSystems: [], addedCodes: {}, addedFees: {}, addedProcedures: {}, hiddenPackages: {}, hiddenSystems: {}, generalOverrides: {}, divisionOverrides: {}, profileOverrides: {}, synonymOverrides: {}, coachOverrides: {}, kbmetaOverrides: {}, pkgMoves: {} };
      persist('reset_all', 'رجعنا للبيانات الأصلية ✅', function () { U().rerender(); });
    });
  }

  function adminStats() {
    var a = S.state.admin;
    return {
      editedPkgs: Object.keys(a.pkgOverrides).length,
      customPkgFields: Object.keys(a.pkgCustomFields).length,
      customSysFields: Object.keys(a.sysCustomFields).length,
      editedSystems: Object.keys(a.sysOverrides).length,
      addedPkgs: Object.keys(a.addedPackages).reduce(function (x, k) { return x + a.addedPackages[k].length; }, 0),
      addedSystems: (a.addedSystems || []).length,
      hiddenPkgs: Object.keys(a.hiddenPackages).length,
      hiddenSystems: Object.keys(a.hiddenSystems).length
    };
  }

  /* ---------- Phase 7: Admin Dashboard ---------- */
  var ADMIN_SECTIONS = [
    ['overview', 'نظرة عامة'],
    ['health', '🏥 صحة البيانات'],
    ['aifeedback', '🤖 أخطاء المساعد'],
    ['kbm', '🧠 إدارة المعرفة'],
    ['queue', '📥 قائمة المراجعة'],
    ['content', 'المحتوى'],
    ['billing', '🧾 تصنيف الفوترة'],
    ['general', '📚 المحتوى العام'],
    ['kbsettings', '⚙️ إعدادات المعرفة'],
    ['prices', 'الأسعار'],
    ['sources', 'المصادر والتعارضات'],
    ['docs', 'المستندات والمراجعة'],
    ['forms', 'النماذج'],
    ['texts', 'النصوص والأرقام'],
    ['audit', '🛡️ سجل التدقيق'],
    ['backup', '💾 النسخ الاحتياطي'],
    ['runtime', '🩺 تشخيص التشغيل'],
    ['settings', 'الإعدادات']
  ];

  /* Runtime Integrity diagnostics (admin only): build identities +
     request-trace viewer keyed by Request ID. */
  function renderRuntime(box) {
    box.innerHTML = '<div class="card"><h2 class="h-sec">🩺 تشخيص التشغيل</h2><p class="muted">جارٍ التحميل…</p></div>';
    var hdr = (root.WEAuth && WEAuth.authHeaders) ? WEAuth.authHeaders({}) : {};
    Promise.all([
      fetch('api/runtime', { headers: hdr }).then(function (r) { return r.json(); }).catch(function () { return null; }),
      fetch('build.json', { cache: 'no-store' }).then(function (r) { return r.json(); }).catch(function () { return null; }),
      fetch('api/trace', { headers: hdr }).then(function (r) { return r.json(); }).catch(function () { return null; })
    ]).then(function (res) {
      var rt = res[0] && res[0].runtime, fe = res[1], tr = res[2];
      var swState = '—';
      try { swState = (navigator.serviceWorker && navigator.serviceWorker.controller) ? 'SW متحكم' : 'بدون SW'; } catch (e) {}
      var compat = fe && rt ? (fe.build === rt.backendBuild ? '✅ متوافق' : '⚠️ غير متوافق — الواجهة ' + esc(fe.build || '؟') + ' مقابل السيرفر ' + esc(rt.backendBuild || '؟')) : '—';
      var h = '<div class="card"><h2 class="h-sec">🩺 تشخيص التشغيل</h2>' +
        kpi('بناء الواجهة (FE)', (fe && fe.build) || (S.state.feBuild || '—'), '') +
        kpi('بناء السيرفر (BE)', (rt && rt.backendBuild) || '—', (rt && rt.builtAt) || '') +
        kpi('نسخة قاعدة المعرفة', (rt && rt.kbVersion) || S.state.kbVersion || '—', '') +
        kpi('حالة Service Worker', swState, '') +
        kpi('توافق FE ↔ API', compat, '') +
        kpi('آخر فحص صحة', (rt && rt.health && rt.health.checkedAt) || '—', (rt && rt.storageBackend) || '') +
        '</div>';
      h += '<div class="card"><h2 class="h-sec">🧭 تتبع طلبات المساعد</h2>';
      if (tr && tr.ok && tr.traces && tr.traces.length) {
        h += tr.traces.map(function (t) {
          return '<div class="row-between" style="gap:8px;flex-wrap:wrap"><span><b>' + esc(t.requestId) + '</b> — ' + esc(t.question || '') + '</span><span class="muted small">' + esc(t.storedAt || '') + '</span><button class="btn ghost sm" data-copy-trace="' + esc(t.requestId) + '">نسخ رقم الطلب</button><button class="btn ghost sm" data-trace="' + esc(t.requestId) + '">عرض التتبع</button></div>';
        }).join('');
      } else h += '<p class="muted">لا توجد آثار مسجلة بعد — اسأل المساعد أي سؤال وارجع هنا.</p>';
      h += '<div id="admTraceDetail"></div></div>';
      box.innerHTML = h;
      $all('[data-copy-trace]', box).forEach(function (b) {
        b.onclick = function () {
          var id = b.dataset.copyTrace;
          function done() { b.textContent = 'اتنسخ ✓'; setTimeout(function () { b.textContent = 'نسخ رقم الطلب'; }, 1500); }
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(id).then(done).catch(function () {});
          else { var ta = document.createElement('textarea'); ta.value = id; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch (e) {} ta.remove(); }
        };
      });
      $all('[data-trace]', box).forEach(function (b) {
        b.onclick = function () {
          fetch('api/trace?id=' + encodeURIComponent(b.dataset.trace), { headers: hdr }).then(function (r) { return r.json(); }).then(function (j) {
            var d = $('#admTraceDetail', box); if (!d) return;
            d.innerHTML = j && j.ok ? '<pre style="white-space:pre-wrap;word-break:break-word" dir="ltr">' + esc(JSON.stringify(j.trace, null, 2)) + '</pre>' : '<p class="muted">تعذر تحميل التتبع.</p>';
          }).catch(function () {});
        };
      });
    }).catch(function () { box.innerHTML = '<div class="card"><p class="muted">تعذر تحميل التشخيص.</p></div>'; });
  }

  function kpi(label, value, sub) {
    return '<div class="card we-kpi"><div class="muted small">' + esc(label) + '</div><div class="statnum we-kpi-num">' + esc(value) + '</div>' +
      (sub ? '<div class="muted small">' + esc(sub) + '</div>' : '') + '</div>';
  }

  function overviewHtml() {
    var dc = dataCounts();
    var diffs = reviewDiffs();
    var cf = S.state.K.conflicts || [];
    var openCf = cf.filter(function (c) { return c.status !== 'resolved'; }).length;
    var last = lastOfficialCheck();
    var st = adminStats();
    var imports = (S.state.importsLog || []).slice().reverse();
    var h = '<div class="we-kpi-grid">' +
      kpi('الأنظمة', dc.systems, dc.packages + ' باقة') +
      kpi('الأكواد العامة', dc.codes, '') +
      kpi('النماذج الرسمية', dc.forms, 'نموذج أساسي + سحابي') +
      kpi('فروقات te.eg بانتظار المراجعة', diffs.length, last ? 'آخر فحص ' + S.fmtDate(last) : 'لا يوجد تاريخ فحص مسجل') +
      kpi('تعارضات قيد التأكيد', openCf, 'من ' + cf.length + ' ملاحظة مسجلة') +
      kpi('عمليات البيع المسجلة', (S.state.events || []).length, (S.state.payments || []).length + ' مدفوعة · ' + imports.length + ' استيراد') +
      kpi('تعديلاتك على المحتوى', st.editedPkgs + st.editedSystems, st.addedPkgs + ' باقة مضافة · ' + st.addedSystems + ' نظام مضاف') +
      kpi('مخفي حاليًا', st.hiddenPkgs + st.hiddenSystems, st.hiddenPkgs + ' باقة · ' + st.hiddenSystems + ' نظام') +
      '</div>';
    /* Phase 2: local-override migration conflicts (server won; admin reviews) */
    var migConflicts = [];
    try { migConflicts = S.LS.get('kbMigrationConflicts', []) || []; } catch (e) {}
    if (migConflicts.length) {
      h += '<div class="card"><h2 class="h-sec">⚠️ تعارضات ترحيل تعديلات محلية (' + esc(migConflicts.length) + ')</h2>' +
        '<p class="muted">التعديلات دي كانت على جهازك واتعارضت مع قيم على السيرفر، فالسيرفر كسب. راجعها وعدّل من صفحة الباقة لو القيمة المحلية هي الصح:</p>' +
        migConflicts.slice(0, 20).map(function (c) {
          return '<div class="kv"><span><b>' + esc(c.key) + '</b><br><span class="muted small">المحلي: ' + esc(JSON.stringify(c.local)) + ' · السيرفر: ' + esc(JSON.stringify(c.server)) + '</span></span></div>';
        }).join('') + '</div>';
    }
    h += '<div class="card"><h2 class="h-sec">سجل الاستيراد (BSS)</h2>' +
      (imports.length ? imports.slice(0, 5).map(function (im) {
        return '<div class="kv"><span><b>' + esc(im.filename || 'شيت BSS') + '</b> <span class="muted small">' + esc(S.fmtDate(String(im.imported_at || '').slice(0, 10))) + '</span></span>' +
          '<span class="muted small">' + esc(im.rows_total != null ? im.rows_total + ' صف' : '') + (im.events_created != null ? ' · ' + im.events_created + ' عملية' : '') + (im.duplicates_skipped ? ' · اتخطى ' + im.duplicates_skipped + ' مكرر' : '') + '</span></div>';
      }).join('') : '<p class="muted">لسه مفيش استيراد مسجل على الجهاز ده.</p>') +
      '<div id="admKbKpis"></div>' +
      '<h3 class="h-sec" style="margin-top:14px">🛡️ سجل تدقيق الأدمن</h3><div id="admAudit"><p class="muted small">⏳ جارٍ تحميل سجل التدقيق…</p></div>' +
      '<p class="muted small" id="admBuildStamp">ختم إصدار الموقع: جارٍ القراءة…</p></div>';
    var unconfirmedSystems = S.getSystems(true).filter(function (s) { return !S.systemBillingState(s).confirmed; }).length;
    h += '<div class="card"><h2 class="h-sec">روابط سريعة</h2><div class="actions">' +
      '<button class="btn secondary sm" data-admgo="billing">🧾 تصنيف الفوترة (' + esc(unconfirmedSystems) + ' نظام غير مؤكد)</button>' +
      '<button class="btn secondary sm" data-admgo="kbm">🧠 إدارة المعرفة</button>' +
      '<button class="btn secondary sm" data-admgo="queue">📥 قائمة المراجعة</button>' +
      '<button class="btn secondary sm" data-admgo="audit">🛡️ سجل التدقيق</button>' +
      '<button class="btn secondary sm" data-admgo="prices">🌐 مراجعة أسعار te.eg (' + esc(diffs.length) + ')</button>' +
      '<button class="btn secondary sm" data-admgo="content">🛠️ تعديل المحتوى</button>' +
      '<button class="btn secondary sm" data-admgo="sources">📌 التعارضات (' + esc(openCf) + ' مفتوح)</button>' +
      '<button class="btn secondary sm" data-admgo="docs">📥 المستندات ومراجعة الاستخراج</button>' +
      '<button class="btn ghost sm" data-admview="forms">📄 النماذج والمستندات</button>' +
      '<button class="btn ghost sm" data-admview="settings">⚙️ الإعدادات والنسخ الاحتياطي</button>' +
      '</div><p class="muted small">كل تعديلاتك محفوظة على السيرفر وبتظهر لكل الموظفين فورًا، وبتدخل في النسخة الاحتياطية.</p></div>';
    return h;
  }

  function contentHtml() {
    var st = adminStats();
    var systems = S.getSystems(true);
    var h = '<div class="card"><h2 class="h-sec">ملخص تعديلاتك</h2><div class="grid cols3">' +
      '<div><div class="muted small">باقات معدّلة</div><div class="statnum">' + esc(st.editedPkgs) + '</div></div>' +
      '<div><div class="muted small">باقات مضافة</div><div class="statnum">' + esc(st.addedPkgs) + '</div></div>' +
      '<div><div class="muted small">أنظمة مضافة</div><div class="statnum">' + esc(st.addedSystems) + '</div></div>' +
      '<div><div class="muted small">أنظمة معدّلة</div><div class="statnum">' + esc(st.editedSystems) + '</div></div>' +
      '<div><div class="muted small">مخفي (باقات/أنظمة)</div><div class="statnum">' + esc(st.hiddenPkgs) + '/' + esc(st.hiddenSystems) + '</div></div>' +
      '<div><div class="muted small">حقول مخصصة</div><div class="statnum">' + esc(st.customPkgFields + st.customSysFields) + '</div></div></div>' +
      '<p class="muted small">تعديل الباقات والأسعار بيتم من صفحة كل باقة (زر «تعديل الباقة»)، وتعديل الأنظمة من هنا أو من صفحة النظام.</p>' +
      '<div class="actions"><button class="btn danger sm" id="admResetAll">↩️ استعادة البيانات الأصلية</button></div></div>';
    h += (S.state.K.divisions || []).map(function (d) {
      var list = systems.filter(function (s) { return s.division === d.id; });
      return '<div class="card"><h2 class="h-sec">' + esc(d.icon) + ' ' + esc(d.name_ar) + ' (' + esc(list.length) + ' نظام)</h2>' +
        list.map(function (s) {
          return '<div class="kv"><span>' + esc(s.name_ar) + ' <span class="muted small">(' + esc((s.packages || []).length) + ' باقة)</span>' +
            (s._adminAdded ? ' <span class="badge green">مضاف</span>' : '') + (s._hidden ? ' <span class="badge red">مخفي</span>' : '') + (s._edited ? ' <span class="badge amber">معدّل</span>' : '') + '</span>' +
            '<span><button class="btn ghost sm" data-sysopen="' + esc(s.id) + '">فتح</button> <button class="btn ghost sm" data-sysedit="' + esc(s.id) + '">تعديل</button> ' +
            '<button class="btn ghost sm" data-syshide="' + esc(s.id) + '">' + (s._hidden ? 'إظهار' : 'إخفاء') + '</button>' +
            (s._adminAdded ? ' <button class="btn danger sm" data-sysdel="' + esc(s.id) + '">حذف</button>' : '') + '</span></div>';
        }).join('') +
        '<div class="actions"><button class="btn secondary sm" data-addsys="' + esc(d.id) + '">➕ نظام جديد في ' + esc(d.name_ar) + '</button></div></div>';
    }).join('');
    return h;
  }

  /* ---------- billing classification review (Amr, 2026-12-10) ---------- */
  function billingHtml() {
    var systems = S.getSystems(true).map(function (s) { return { s: s, st: S.systemBillingState(s) }; });
    systems.sort(function (a, b) {
      var rank = function (x) { return x.st.confirmed ? 2 : ((x.st.uncertainCount > 0 || x.st.mixed) ? 0 : 1); };
      var d = rank(a) - rank(b);
      if (d) return d;
      return (b.st.uncertainCount - a.st.uncertainCount) || String(a.s.name_ar).localeCompare(String(b.s.name_ar), 'ar');
    });
    var confirmed = systems.filter(function (x) { return x.st.confirmed; }).length;
    var h = '<div class="card"><h2 class="h-sec">🧾 تصنيف الفوترة — كارت أم فاتورة أم شركات؟</h2>' +
      '<p class="muted">حدد نوع كل نظام بنفسك: أول ما تحدد، النظام بينتقل فورًا للقسم الصحيح في كل مكان (القوائم، البحث، المقارنة، إجابات المساعد). تصنيفك هو الحقيقة النهائية ومش بيتغير بأي تحديث أو مزامنة. الأنظمة غير المؤكدة أو اللي فيها باقات مشكوك في تصنيفها ظاهرة الأول.</p>' +
      '<p class="muted small">المؤكد يدويًا: <b>' + esc(confirmed) + '</b> من ' + esc(systems.length) + ' نظام</p></div>';
    h += systems.map(function (x) {
      var s = x.s, st = x.st;
      var div = (S.state.K.divisions || []).find(function (d) { return d.id === s.division; });
      var counts = S.GROUP_ORDER.filter(function (g) { return st.counts[g] > 0; }).map(function (g) { return S.GROUP_SHORT[g] + ' ' + st.counts[g]; }).join(' · ');
      return '<div class="card"><div class="kv"><span><b>' + esc(s.name_ar) + '</b> <span class="muted small">' + esc(div ? div.name_ar : s.division) + ' · ' + esc((s.packages || []).length) + ' باقة' + (counts ? ' · ' + esc(counts) : '') + '</span><br>' +
        (st.confirmed ? '<span class="badge green">✅ مؤكد يدويًا — ' + esc(S.GROUP_SHORT[st.group]) + '</span>' : '<span class="badge amber">⚠️ غير مؤكد — الحالي: ' + esc(S.GROUP_SHORT[st.group]) + (st.uncertainCount ? ' · ' + esc(st.uncertainCount) + ' باقة غير مؤكدة' : '') + (st.mixed ? ' · مختلط' : '') + '</span>') +
        '</span></div>' +
        billingSegmented(s.id, st.group) +
        '<div class="actions">' +
        (st.confirmed ? '' : '<button type="button" class="btn secondary sm" data-billconfirm="' + esc(s.id) + '">✔ تأكيد الحالي (' + esc(S.GROUP_SHORT[st.group]) + ')</button>') +
        (st.manual ? '<button type="button" class="btn ghost sm" data-billreset="' + esc(s.id) + '">إلغاء التصنيف اليدوي</button>' : '') +
        '<button type="button" class="btn ghost sm" data-sysopen="' + esc(s.id) + '">فتح النظام</button></div></div>';
    }).join('');
    return h;
  }
  function setSystemBilling(sysId, group) {
    var so = S.state.admin.sysOverrides[sysId] || {};
    so.billing_group = group;
    so.billing_confirmed = true;
    so._updated_at = today();
    S.state.admin.sysOverrides[sysId] = so;
    var sys = S.getSystem(sysId);
    persist('billing_classify', 'اتأكد تصنيف «' + (sys ? sys.name_ar : sysId) + '» — ' + (S.GROUP_SHORT[group] || group) + ' ✅', function () { U().rerender(); });
  }
  function bindBilling(el) {
    $all('[data-billseg]', el).forEach(function (b) {
      b.onclick = function () {
        var parts = b.dataset.billseg.split(':');
        setSystemBilling(parts[0], parts[1]);
      };
    });
    $all('[data-billconfirm]', el).forEach(function (b) {
      b.onclick = function () {
        var sys = S.getSystem(b.dataset.billconfirm);
        if (sys) setSystemBilling(sys.id, S.systemBillingState(sys).group);
      };
    });
    $all('[data-billreset]', el).forEach(function (b) {
      b.onclick = function () {
        var so = S.state.admin.sysOverrides[b.dataset.billreset];
        if (so) { delete so.billing_group; delete so.billing_confirmed; if (!Object.keys(so).filter(function (k) { return k.charAt(0) !== '_'; }).length) delete S.state.admin.sysOverrides[b.dataset.billreset]; }
        persist('billing_classify', 'اتلغى التصنيف اليدوي — رجع للتصنيف التلقائي', function () { U().rerender(); });
      };
    });
  }

  /* ---------- general content editor ---------- */
  function generalHtml() {
    var g = S.state.K.general || {};
    return '<div class="card"><h2 class="h-sec">📚 المحتوى العام</h2>' +
      '<p class="muted">الأكواد والرسوم والإجراءات والنماذج العامة اللي مش مربوطة بنظام واحد. التعديلات بتتحفظ على السيرفر وبتظهر لكل الموظفين والمساعد فورًا.</p></div>' +
      '<div class="card"><h3>الأكواد العامة (' + esc((g.codes || []).length) + ')</h3>' + rowsEditorHtml('gnCodes', cloneJson(g.codes || []), codeRow('gnCodes'), 'إضافة كود عام') + '</div>' +
      '<div class="card"><h3>الرسوم العامة (' + esc((g.fees || []).length) + ')</h3>' + rowsEditorHtml('gnFees', cloneJson(g.fees || []), feeRow('gnFees'), 'إضافة رسم عام') + '</div>' +
      '<div class="card"><h3>الإجراءات العامة (' + esc((g.procedures || []).length) + ')</h3>' + rowsEditorHtml('gnProcs', cloneJson(g.procedures || []), procRow('gnProcs'), 'إضافة إجراء عام') + '</div>' +
      '<div class="card"><h3>بيانات النماذج الرسمية (' + esc((g.forms || []).length) + ')</h3><div id="gnFormsRows"></div></div>' +
      '<div class="actions"><button class="btn" id="gnSave">💾 حفظ المحتوى العام</button></div>';
  }
  function bindGeneral(el) {
    var g = S.state.K.general || {};
    var codesW = cloneJson(g.codes || []), feesW = cloneJson(g.fees || []), procsW = cloneJson(g.procedures || []);
    var formsW = cloneJson(g.forms || []);
    function formRow(fm, i) {
      return '<div class="card"><b>' + esc(fm.id) + '</b>' +
        '<label class="lbl">العنوان</label><input data-rf="gnForms:' + i + ':title" value="' + esc(fm.title || '') + '">' +
        '<label class="lbl">الغرض</label><textarea data-rf="gnForms:' + i + ':purpose" rows="2">' + esc(fm.purpose || '') + '</textarea>' +
        '<label class="lbl">المستندات (سطر لكل مستند)</label><textarea data-rf="gnForms:' + i + ':documents" rows="2">' + esc((fm.documents || []).join('\n')) + '</textarea>' +
        '<label class="lbl">الحقول (سطر لكل حقل)</label><textarea data-rf="gnForms:' + i + ':fields" rows="2">' + esc((fm.fields || []).join('\n')) + '</textarea>' +
        '<label class="lbl">ملحوظات</label><textarea data-rf="gnForms:' + i + ':notes" rows="2">' + esc(fm.notes || '') + '</textarea></div>';
    }
    var fb = $('#gnFormsRows', el);
    if (fb) fb.innerHTML = formsW.map(formRow).join('');
    bindRowsEditor('gnCodes', codesW, codeRow('gnCodes'), function () { return { code: '', service: '' }; }, function (items) { var c = collectCodes('gnCodes', items); items.length = 0; c.forEach(function (x) { items.push(x); }); });
    bindRowsEditor('gnFees', feesW, feeRow('gnFees'), function () { return { name: '', amount_incl: '' }; }, function (items) { var c = collectFees('gnFees', items); items.length = 0; c.forEach(function (x) { items.push(x); }); });
    bindRowsEditor('gnProcs', procsW, procRow('gnProcs'), function () { return { title: '', steps: [], documents: [] }; }, function (items) { var c = collectProcs('gnProcs', items); items.length = 0; c.forEach(function (x) { items.push(x); }); });
    var save = $('#gnSave', el);
    if (save) save.onclick = function () {
      var bad = invalidRowsNumber();
      if (bad) { blockInvalidNumber(bad); return; }
      var base = S.baseGeneral();
      var go = {};
      var written = [];
      function setGen(field, value) {
        if (JSON.stringify(value) !== JSON.stringify(base[field] || [])) { go[field] = value; written.push(field); }
      }
      setGen('codes', collectCodes('gnCodes', codesW));
      setGen('fees', collectFees('gnFees', feesW));
      setGen('procedures', collectProcs('gnProcs', procsW));
      var formsNew = formsW.map(function (fm, i) {
        var c = cloneJson(fm);
        var g2 = function (f) { var e2 = $('[data-rf="gnForms:' + i + ':' + f + '"]', el); return e2 ? e2.value : ''; };
        c.title = g2('title').trim() || fm.title;
        c.purpose = g2('purpose').trim();
        c.documents = g2('documents').split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
        c.fields = g2('fields').split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
        c.notes = g2('notes').trim();
        return c;
      });
      setGen('forms', formsNew);
      S.state.admin.generalOverrides = go;
      persist('general_edit', 'اتحفظ المحتوى العام ✅', function () {
        U().rerender();
        if (root.WEText) {
          var prefixes = [];
          if (written.indexOf('codes') !== -1) prefixes.push('gencode:');
          if (written.indexOf('fees') !== -1) prefixes.push('genfee:');
          if (written.indexOf('procedures') !== -1) prefixes.push('genproc:');
          if (written.indexOf('forms') !== -1) prefixes.push('form:');
          if (prefixes.length && WEText.clearDataTextKeys) WEText.clearDataTextKeys(prefixes);
          if (WEText.archiveNumsFor) {
            if (written.indexOf('codes') !== -1) WEText.archiveNumsFor('gencode:');
            if (written.indexOf('fees') !== -1) WEText.archiveNumsFor('genfee:');
          }
        }
      });
    };
  }

  /* ---------- KB settings: divisions / profiles / synonyms / VAT / coach ---------- */
  function kbSettingsHtml() {
    var divs = S.state.K.divisions || [];
    var profs = S.state.K.usage_profiles || [];
    var syn = S.state.K.synonyms || {};
    var vat = Math.round(S.vatRate() * 10000) / 100;
    var h = '<div class="card"><h2 class="h-sec">⚙️ إعدادات المعرفة</h2><p class="muted">الأقسام وملفات الاستخدام والمرادفات ونسبة الضريبة ونصوص المدرب — كلها قابلة للتعديل وبتتحفظ على السيرفر.</p></div>';
    h += '<div class="card"><h3>الأقسام</h3>' + divs.map(function (d) {
      return '<div class="card"><b>' + esc(d.id) + '</b>' +
        '<label class="lbl">الاسم بالعربي</label><input data-divf="' + esc(d.id) + ':name_ar" value="' + esc(d.name_ar || '') + '">' +
        '<label class="lbl">الاسم بالإنجليزي</label><input data-divf="' + esc(d.id) + ':name_en" value="' + esc(d.name_en || '') + '">' +
        '<label class="lbl">الأيقونة</label><input data-divf="' + esc(d.id) + ':icon" value="' + esc(d.icon || '') + '">' +
        '<label class="lbl">الوصف</label><textarea data-divf="' + esc(d.id) + ':description" rows="2">' + esc(d.description || '') + '</textarea></div>';
    }).join('') + '</div>';
    h += '<div class="card"><h3>ملفات الاستخدام (حسابات الترشيح)</h3>' + profs.map(function (p) {
      return '<div class="card"><b>' + esc(p.id) + '</b>' +
        '<label class="lbl">التسمية</label><input data-proff="' + esc(p.id) + ':label" value="' + esc(p.label || '') + '">' +
        '<label class="lbl">جيجا لكل مستخدم شهريًا</label><input type="text" inputmode="decimal" autocomplete="off" data-profnum="' + esc(p.id) + ':gb_per_user_month" value="' + esc(p.gb_per_user_month == null ? '' : p.gb_per_user_month) + '">' +
        '<label class="lbl">السرعة المطلوبة (ميجا)</label><input type="text" inputmode="decimal" autocomplete="off" data-profnum="' + esc(p.id) + ':speed_mbps" value="' + esc(p.speed_mbps == null ? '' : p.speed_mbps) + '"></div>';
    }).join('') + '</div>';
    h += '<div class="card"><h3>نسبة الضريبة ونص التنبيه</h3>' +
      '<label class="lbl">نسبة ضريبة القيمة المضافة (%)</label><input type="text" inputmode="decimal" autocomplete="off" id="kbVat" value="' + esc(vat) + '">' +
      '<label class="lbl">نص تنبيه المصدر</label><textarea id="kbSourceNote" rows="2">' + esc((S.state.K.meta && S.state.K.meta.source_note) || '') + '</textarea></div>';
    h += '<div class="card"><h3>مرادفات البحث</h3><div id="kbSynRows">' + Object.keys(syn).sort().map(function (term) {
      return '<div class="card"><b>' + esc(term) + '</b><label class="lbl">مرادفات (سطر لكل مرادف — فاضي = حذف المصطلح)</label><textarea data-syn="' + esc(term) + '" rows="2">' + esc((syn[term] || []).join('\n')) + '</textarea></div>';
    }).join('') + '</div>' +
      '<label class="lbl">مصطلح جديد</label><input id="kbSynNewTerm" placeholder="المصطلح الأساسي">' +
      '<label class="lbl">مرادفاته (سطر لكل مرادف)</label><textarea id="kbSynNewAliases" rows="2"></textarea></div>';
    var co = S.coach ? S.coach() : null;
    h += '<div class="card"><h3>🎓 نصوص مدرب المبيعات</h3>' + (co ?
      '<label class="lbl">اختر سيناريو</label><select id="kbCoachSel">' + (co.scenarios || []).map(function (sc) { return '<option value="' + esc(sc.id) + '">' + esc(sc.title) + '</option>'; }).join('') + '</select>' +
      '<div id="kbCoachForm"></div>' : '<p class="muted">بيانات المدرب غير متاحة حاليًا.</p>') + '</div>';
    h += '<div class="actions"><button class="btn" id="kbSetSave">💾 حفظ إعدادات المعرفة</button></div>';
    return h;
  }
  function bindKbSettings(el) {
    var co = S.coach ? S.coach() : null;
    var sel = $('#kbCoachSel', el);
    function renderCoachForm() {
      var box = $('#kbCoachForm', el);
      if (!box || !co || !sel) return;
      var sc = (co.scenarios || []).find(function (x) { return x.id === sel.value; });
      if (!sc) { box.innerHTML = ''; return; }
      box.innerHTML =
        '<label class="lbl">العنوان</label><input data-coachf="title" value="' + esc(sc.title || '') + '">' +
        '<label class="lbl">علامات الموقف</label><textarea data-coachf="signs" rows="2">' + esc(sc.signs || '') + '</textarea>' +
        '<label class="lbl">الهدف</label><textarea data-coachf="goal" rows="2">' + esc(sc.goal || '') + '</textarea>' +
        '<label class="lbl">الخطوات (سطر لكل خطوة)</label><textarea data-coachf="steps" rows="5">' + esc((sc.steps || []).join('\n')) + '</textarea>' +
        '<label class="lbl">عبارات جاهزة (سطر لكل عبارة)</label><textarea data-coachf="say" rows="4">' + esc((sc.say || []).join('\n')) + '</textarea>' +
        '<label class="lbl">تجنب (سطر لكل نقطة)</label><textarea data-coachf="avoid" rows="3">' + esc((sc.avoid || []).join('\n')) + '</textarea>' +
        '<label class="lbl">المصدر</label><input data-coachf="source" value="' + esc(sc.source || '') + '">';
    }
    if (sel) { sel.onchange = renderCoachForm; renderCoachForm(); }
    var save = $('#kbSetSave', el);
    if (!save) return;
    save.onclick = function () {
      var bad = null;
      $all('[data-profnum]', el).forEach(function (inp) {
        if (bad) return;
        var r = parseAdminNumber(inp.value);
        if (!r.ok || (r.value != null && r.value < 0)) bad = { key: inp.dataset.profnum.split(':')[1], reason: r.ok ? 'negative' : 'not-a-number', input: inp };
      });
      var vatInp = $('#kbVat', el);
      var vatR = parseAdminNumber(vatInp ? vatInp.value : '');
      if (!bad && vatInp && (!vatR.ok || vatR.empty || vatR.value < 0 || vatR.value >= 100)) bad = { key: 'vat_rate', reason: 'not-a-number', input: vatInp };
      if (bad) { blockInvalidNumber(bad); return; }
      var divOv = {};
      $all('[data-divf]', el).forEach(function (inp) {
        var parts = inp.dataset.divf.split(':');
        var base = (S.state.K.divisions || []).find(function (d) { return d.id === parts[0]; });
        if (base && inp.value !== (base[parts[1]] || '')) { divOv[parts[0]] = divOv[parts[0]] || {}; divOv[parts[0]][parts[1]] = inp.value; }
      });
      S.state.admin.divisionOverrides = divOv;
      var profOv = {};
      $all('[data-proff]', el).forEach(function (inp) {
        var parts = inp.dataset.proff.split(':');
        var base = (S.state.K.usage_profiles || []).find(function (p) { return p.id === parts[0]; });
        if (base && inp.value !== (base[parts[1]] || '')) { profOv[parts[0]] = profOv[parts[0]] || {}; profOv[parts[0]][parts[1]] = inp.value; }
      });
      $all('[data-profnum]', el).forEach(function (inp) {
        var parts = inp.dataset.profnum.split(':');
        var base = (S.state.K.usage_profiles || []).find(function (p) { return p.id === parts[0]; });
        var r = parseAdminNumber(inp.value);
        if (base && !r.empty && r.value !== base[parts[1]]) { profOv[parts[0]] = profOv[parts[0]] || {}; profOv[parts[0]][parts[1]] = r.value; }
      });
      S.state.admin.profileOverrides = profOv;
      var synOv = {};
      $all('[data-syn]', el).forEach(function (inp) {
        var term = inp.dataset.syn;
        var aliases = inp.value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
        var base = (S.state.K.synonyms || {})[term] || [];
        if (JSON.stringify(aliases) !== JSON.stringify(base)) synOv[term] = aliases;
      });
      var newTerm = $('#kbSynNewTerm', el);
      if (newTerm && newTerm.value.trim()) {
        synOv[newTerm.value.trim()] = ($('#kbSynNewAliases', el).value || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
      }
      S.state.admin.synonymOverrides = synOv;
      var metaOv = {};
      var vatVal = Math.round(vatR.value * 100) / 10000;
      var baseVat = S.state.K.meta && S.state.K.meta.vat_rate;
      if (vatVal !== baseVat) metaOv.vat_rate = vatVal;
      var sn = $('#kbSourceNote', el);
      if (sn && sn.value !== ((S.state.K.meta && S.state.K.meta.source_note) || '')) metaOv.source_note = sn.value;
      S.state.admin.kbmetaOverrides = metaOv;
      if (co && sel) {
        var sc = (co.scenarios || []).find(function (x) { return x.id === sel.value; });
        if (sc) {
          var cov = S.state.admin.coachOverrides || {};
          ['title', 'signs', 'goal', 'source'].forEach(function (f) {
            var inp = $('[data-coachf="' + f + '"]', el);
            if (inp && inp.value !== (sc[f] || '')) cov[sc.id + ':' + f] = inp.value;
          });
          ['steps', 'say', 'avoid'].forEach(function (f) {
            var inp = $('[data-coachf="' + f + '"]', el);
            if (!inp) return;
            var arr = inp.value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
            if (JSON.stringify(arr) !== JSON.stringify(sc[f] || [])) cov[sc.id + ':' + f] = arr;
          });
          S.state.admin.coachOverrides = cov;
        }
      }
      persist('kb_settings_edit', 'اتحفظت إعدادات المعرفة ✅', function () {
        U().rerender();
        if (root.WEText && WEText.clearDataTextKeys && sel) WEText.clearDataTextKeys(['coach:' + sel.value + ':']);
      });
    };
  }

  function pricesHtml() {
    var diffs = reviewDiffs();
    var last = lastOfficialCheck();
    var rows = priceOverrideRows();
    var h = '<div class="card"><h2 class="h-sec">🌐 مراجعة الأسعار الرسمية te.eg</h2>' +
      '<p class="muted">أسعار الموقع الرسمي بدون ضريبة، محولة ×1.14 للمقارنة. ' + (last ? 'آخر فحص: ' + esc(S.fmtDate(last)) + '. ' : '') + 'الاعتماد يغير السعر المعروض لكل الموظفين (تعديل مدير على السيرفر) ولا يغير البيانات الأصلية — والسعر المعتمد بيظهر في «الأسعار المعدّلة» تحت وتقدر ترجعه في أي وقت. الباقات اللي سعرها مؤكد من جداولك الرسمية مش بتدخل القائمة دي.</p>';
    if (!diffs.length) h += '<p class="muted">لا توجد فروقات أكبر من جنيه واحد.</p>';
    else h += diffs.map(function (x) {
      var _e = S.effectivePackage(x.p);
      var _pf = _e.price_incl != null ? 'price_incl' : (_e.price_egp != null ? 'price_egp' : (_e.price_excl != null ? 'price_excl' : 'price_excl_monthly'));
      return '<div class="kv"><span><b>' + esc(x.p.name) + '</b> <span class="muted small">' + esc(x.sys.name_ar) + '</span><br><span class="muted small">عندنا <span data-nkey="pkg:' + esc(x.p.id) + ':' + _pf + '">' + S.fmtMoney(S.priceOf(x.p)) + '</span> ج — الرسمي ' + S.fmtMoney(x.p.official.incl) + ' ج شامل الضريبة (' + S.fmtMoney(x.p.official.excl) + ' بدون)</span></span>' +
        '<button class="btn sm" data-offaccept="' + esc(x.p.id) + '">اعتماد الرسمي</button></div>';
    }).join('');
    h += '</div>';
    h += '<div class="card"><h2 class="h-sec">✏️ الأسعار والتعديلات المعدّلة عندك (' + esc(rows.length) + ')</h2>' +
      (rows.length ? rows.map(function (r) {
        var src = r.ov._source === 'te.eg' ? 'معتمد من te.eg' : 'تعديل يدوي';
        var priceBits = [];
        if (r.ov.price_incl != null) priceBits.push('شامل الضريبة ' + S.fmtMoney(r.ov.price_incl) + ' ج');
        if (r.ov.price_excl != null) priceBits.push('قبل الضريبة ' + S.fmtMoney(r.ov.price_excl) + ' ج');
        return '<div class="kv"><span><b>' + esc(S.effectivePackage(r.p).name) + '</b> <span class="muted small">' + esc(r.sys ? r.sys.name_ar : '') + '</span><br>' +
          '<span class="muted small">' + esc(src) + (r.ov._updated_at ? ' · ' + esc(S.fmtDate(r.ov._updated_at)) : '') + (priceBits.length ? ' · ' + esc(priceBits.join(' · ')) : ' · تعديلات غير سعرية') + '</span></span>' +
          '<span><button class="btn ghost sm" data-pkgedit="' + esc(r.id) + '">تعديل</button> <button class="btn danger sm" data-pkgreset="' + esc(r.id) + '">استعادة الأصلي</button></span></div>';
      }).join('') : '<p class="muted">لسه مفيش تعديلات أسعار أو بيانات محفوظة — أي تعديل من صفحة باقة هيظهر هنا بمصدره.</p>') +
      '</div>';
    h += '<div class="card"><h2 class="h-sec">💡 ملاحظات أسعار من شيت BSS</h2><p class="muted">الأسعار المرصودة من شيت BSS بتظهر كملاحظات في معاينة الاستيراد قبل الحفظ، وتقدر تعدّل سعر أي باقة من صفحتها. مفيش سعر بيتغير تلقائيًا أبدًا.</p>' +
      '<div class="actions"><button class="btn secondary sm" data-admview="target">فتح متابعة التارجت والاستيراد</button></div></div>';
    return h;
  }

  function sourcesHtml() {
    /* Phase 4: the conflicts registry is now a resolution worklist
       (values side-by-side, BSS evidence, recorded resolution). */
    return '<div class="card"><h2 class="h-sec">📌 مصادر البيانات</h2>' +
      '<p class="muted">' + esc(S.SOURCE_NOTE) + '</p>' +
      '<p class="muted small">المصدر: ' + esc(S.state.K.meta.source || '') + '</p></div>' +
      '<div id="admConflicts"></div>';
  }

  function formsAdminHtml() {
    var dc = dataCounts();
    return '<div class="card"><h2 class="h-sec">📄 النماذج والمستندات</h2>' +
      '<p class="muted">المكتبة فيها ' + esc(dc.forms) + ' نموذجًا رسميًا أساسيًا، والنماذج السحابية اللي بترفعها بتظهر لكل الموظفين فورًا. الرفع والحذف السحابي من صفحة النماذج نفسها (أدمن فقط، والسيرفر بيتحقق من كلمة سر الرفع).</p>' +
      '<p class="muted small" id="admCloudCount">النماذج السحابية: جارٍ العدّ…</p>' +
      '<div class="actions"><button class="btn secondary sm" data-admview="forms">فتح مكتبة النماذج</button></div></div>';
  }

  function settingsAdminHtml() {
    var s = S.state.settings || {};
    var mapCount = Object.keys(S.state.mappings || {}).length;
    return '<div class="card"><h2 class="h-sec">⚙️ إعدادات التارجت الحالية</h2>' +
      '<div class="kv"><span>عتبة ترشيح WE Gold</span><b>' + esc(s.goldThreshold != null ? s.goldThreshold : 80) + ' ج</b></div>' +
      '<div class="kv"><span>استبعاد أيام الجمعة</span><b>' + (s.excludeFridays ? 'مفعّل' : 'غير مفعّل') + '</b></div>' +
      '<div class="kv"><span>حساب إيجار CPE كوحدة جهاز</span><b>' + (s.cpeCountsDevice ? 'مفعّل' : 'غير مفعّل') + '</b></div>' +
      '<div class="kv"><span>قواعد تصنيف العمليات المحفوظة</span><b>' + esc(mapCount) + '</b></div>' +
      '<div class="actions"><button class="btn secondary sm" data-admview="settings">فتح الإعدادات للتعديل</button></div></div>' +
      '<div class="card"><h2 class="h-sec">💾 النسخ الاحتياطي</h2><p class="muted">المسجل حاليًا: ' + esc((S.state.events || []).length) + ' عملية بيع، ' + esc((S.state.payments || []).length) + ' مدفوعة، ' + esc((S.state.importsLog || []).length) + ' استيراد. التنزيل والاستعادة من صفحة الإعدادات.</p>' +
      '<div class="actions"><button class="btn ghost sm" data-admview="settings">فتح النسخ الاحتياطي</button></div></div>' +
      '<div class="card"><h2 class="h-sec">🎨 المظهر</h2><p class="muted">الوضع الليلي والنهاري بيتبدل من زر الثيم في الهيدر أو قائمة الحساب، وبيتحفظ على الجهاز ده.</p>' +
      '<div class="actions"><button class="btn ghost sm" id="admThemeBtn">تبديل الوضع الليلي/النهاري</button></div></div>';
  }


  /* ---------- universal text editing (2026-12-08): admin text manager ---------- */
  function txStyleSummary(ov) {
    var bits = [];
    if (ov.color) bits.push('لون ' + ov.color);
    if (ov.size != null) bits.push('حجم ' + ov.size + 'px');
    if (ov.underline != null) bits.push(ov.underline ? 'تحته سطر' : 'بدون سطر');
    if (ov.bold != null) bits.push(ov.bold ? 'عريض' : 'غير عريض');
    return bits.join(' · ');
  }
  function textsHtml() {
    var T = root.WEText;
    var ovs = T ? T.getOverrides() : {};
    var keys = Object.keys(ovs);
    var h = '<div class="card"><h2 class="h-sec">✏️ تحرير النصوص</h2>' +
      '<p class="muted">تقدر تعدّل أي نص مكتوب في النظام: الصياغة، اللون، حجم الخط (11–32)، السطر اللي تحت النص، والخط العريض. التعديلات بتظهر لكل الموظفين فورًا وبتتسجل في سجل التدقيق.</p>' +
      '<p class="muted small">أسهل طريقة: فعّل زر «✏️ تحرير النصوص» في الشريط العلوي ودوس على أي نص في أي صفحة. أو دور هنا على النص وعدّله من القائمة. الأرقام والأسعار والأكواد نفسها مش نصوص حرة — دي بتتعدل من صفحات الباقات والأنظمة زي ما هي.</p>' +
      '<h3>تعديلاتك الحالية (' + esc(keys.length) + ')</h3>';
    if (!T) h += '<p class="muted">محرك النصوص غير متاح على الجهاز ده.</p>';
    else if (!keys.length) h += '<p class="muted">لسه مفيش تعديلات نصوص محفوظة.</p>';
    else h += keys.map(function (k) {
      var ov = ovs[k] || {};
      var cur = ov.text != null ? String(ov.text) : (T.defaultFor(k) || '');
      var st = txStyleSummary(ov);
      return '<div class="kv"><span><b>' + esc(cur.slice(0, 90)) + '</b><br><span class="muted small">' + esc(k) + (st ? ' · ' + esc(st) : '') + '</span></span>' +
        '<span><button class="btn ghost sm" data-txedit="' + esc(k) + '">تعديل</button> <button class="btn danger sm" data-txreset="' + esc(k) + '">استعادة</button></span></div>';
    }).join('');
    h += '</div>';
    var nums = T ? T.getNumOverrides() : {};
    var nkeys = Object.keys(nums);
    h += '<div class="card"><h2 class="h-sec">🔢 الأرقام المعدّلة (' + esc(nkeys.length) + ')</h2>' +
      '<p class="muted small">الأرقام اللي عدّلتها من بيانات الشركة الحية (أسعار، سعات، رسوم، أكواد، أقساط). بتظهر لكل الموظفين، والمساعد الذكي بيجاوب بيها، وكل تعديل متسجل في سجل التدقيق بالقيمة القديمة والجديدة. لتعديل أي رقم: فعّل «✏️ تحرير النصوص» ودوس على الرقم في أي صفحة.</p>';
    if (!T) h += '<p class="muted">محرك التحرير غير متاح على الجهاز ده.</p>';
    else if (!nkeys.length) h += '<p class="muted">لسه مفيش أرقام معدّلة.</p>';
    else h += nkeys.map(function (k) {
      var m = T.numFieldMeta(k);
      var cur = nums[k] && nums[k].value != null ? nums[k].value : '';
      var base = m && m.base != null ? m.base : '—';
      var title = m ? ((m.entity ? m.entity + ' — ' : '') + m.label) : k;
      return '<div class="kv"><span><b>' + esc(title) + '</b><br><span class="muted small">' + esc(k) + ' · الأصلي: ' + esc(base) + ' ← الحالي: ' + esc(cur) + (m && m.unit ? ' ' + esc(m.unit) : '') + '</span></span>' +
        '<span><button class="btn ghost sm" data-nxedit="' + esc(k) + '">تعديل</button> <button class="btn danger sm" data-nxreset="' + esc(k) + '">استعادة</button></span></div>';
    }).join('');
    h += '</div>';
    h += '<div class="card"><h2 class="h-sec">🔎 كل نصوص النظام</h2>' +
      '<div class="field"><label for="txSearch">دور على نص أو مفتاح</label><input id="txSearch" type="search" placeholder="مثال: تفاصيل الباقة"></div>' +
      '<div id="txResults"><p class="muted small">اكتب كلمة للبحث في نصوص الواجهة ونصوص البيانات (أسماء ووصف الأنظمة والباقات ونصوص المدرب).</p></div></div>';
    return h;
  }
  function bindTexts(el) {
    var T = root.WEText; if (!T) return;
    var box = $('#txResults', el); var inp = $('#txSearch', el);
    function row(e) {
      var ov = T.getOverrides()[e.key];
      return '<div class="kv"><span><b>' + esc(String(e.def || '').slice(0, 90)) + '</b><br><span class="muted small">' + esc(e.key) + (ov ? ' · معدّل' : '') + '</span></span>' +
        '<span><button class="btn ghost sm" data-txedit="' + esc(e.key) + '">تعديل</button>' + (ov ? ' <button class="btn danger sm" data-txreset="' + esc(e.key) + '">استعادة</button>' : '') + '</span></div>';
    }
    function bindRows(scope) {
      $all('[data-txedit]', scope).forEach(function (b) {
        b.onclick = function () { T.openEditor(b.dataset.txedit, null, null, function () { U().rerender(); }); };
      });
      $all('[data-txreset]', scope).forEach(function (b) {
        b.onclick = function () {
          b.disabled = true;
          T.resetKey(b.dataset.txreset).then(function (out) {
            if (out && out.ok) { U().toast('رجع النص للافتراضي ✅'); U().rerender(); }
            else { b.disabled = false; U().toast('تعذر الاستعادة'); }
          }).catch(function () { b.disabled = false; U().toast('تعذر الاستعادة — اتأكد من الاتصال'); });
        };
      });
    }
    function renderResults() {
      if (!box) return;
      var q = inp ? String(inp.value || '').trim() : '';
      if (!q) { box.innerHTML = '<p class="muted small">اكتب كلمة للبحث في نصوص الواجهة ونصوص البيانات (أسماء ووصف الأنظمة والباقات ونصوص المدرب).</p>'; return; }
      var all = T.registryEntries().concat(T.dataEntries());
      var hits = all.filter(function (e) { return String(e.def || '').indexOf(q) !== -1 || e.key.indexOf(q) !== -1; }).slice(0, 80);
      box.innerHTML = hits.length ? hits.map(row).join('') : '<p class="muted">لا توجد نصوص مطابقة.</p>';
      bindRows(box);
    }
    if (inp) inp.addEventListener('input', renderResults);
    bindRows(el);
    $all('[data-nxedit]', el).forEach(function (b) {
      b.onclick = function () { T.openNumEditor(b.dataset.nxedit, null, function () { U().rerender(); }); };
    });
    $all('[data-nxreset]', el).forEach(function (b) {
      b.onclick = function () {
        b.disabled = true;
        T.resetNumKey(b.dataset.nxreset).then(function (out) {
          if (out && out.ok) { U().toast('رجع الرقم للافتراضي ✅'); U().rerender(); }
          else { b.disabled = false; U().toast('تعذر الاستعادة'); }
        }).catch(function () { b.disabled = false; U().toast('تعذر الاستعادة — اتأكد من الاتصال'); });
      };
    });
  }

  function renderAdminPanel(el) {
    var sections = {
      overview: overviewHtml(), health: '<div id="admHealth"></div>', aifeedback: '<div id="admAiFb"></div>', kbm: '<div id="admKbm"></div>', queue: '<div id="admQueue"></div>', content: contentHtml(), billing: billingHtml(), general: generalHtml(), kbsettings: kbSettingsHtml(), prices: pricesHtml(),
      sources: sourcesHtml(), docs: '<div id="admDocs"></div>', forms: formsAdminHtml(), texts: textsHtml(), audit: '<div id="admAuditFull"></div>', backup: '<div id="admBackup"></div>', runtime: '<div id="admRuntime"></div>', settings: settingsAdminHtml()
    };
    el.innerHTML = '<header class="ws-head"><p class="ws-eyebrow">إدارة النظام</p><h1 class="view-title ws-title">🛠️ لوحة الإدارة</h1>' +
      '<p class="ws-sub">كل وظائف المدير الحالية في مكان واحد: حالة البيانات، تعديل المحتوى والأسعار، مراجعة المصادر، النماذج، والإعدادات. الصلاحيات زي ما هي — المشاهد مش بيشوف اللوحة دي.</p>' +
      '<nav class="ws-subnav" aria-label="أقسام لوحة الإدارة">' + ADMIN_SECTIONS.map(function (t, i) {
        return '<button type="button" class="ws-tab' + (i === 0 ? ' active' : '') + '" data-admsec="' + esc(t[0]) + '" aria-pressed="' + (i === 0 ? 'true' : 'false') + '">' + esc(t[1]) + '</button>';
      }).join('') + '</nav></header>' +
      ADMIN_SECTIONS.map(function (t, i) {
        return '<section data-admpanel="' + esc(t[0]) + '"' + (i === 0 ? '' : ' hidden') + ' aria-label="' + esc(t[1]) + '">' + sections[t[0]] + '</section>';
      }).join('');
    function showSection(key) {
      $all('[data-admpanel]', el).forEach(function (p) { p.hidden = p.dataset.admpanel !== key; });
      $all('[data-admsec]', el).forEach(function (b) {
        var on = b.dataset.admsec === key;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    $all('[data-admsec]', el).forEach(function (b) { b.onclick = function () { showSection(b.dataset.admsec); }; });
    $all('[data-admgo]', el).forEach(function (b) { b.onclick = function () { showSection(b.dataset.admgo); }; });
    $all('[data-admview]', el).forEach(function (b) { b.onclick = function () { U().go(b.dataset.admview); }; });
    $all('[data-sysopen]', el).forEach(function (b) { b.onclick = function () { U().goSystem(b.dataset.sysopen); }; });
    $all('[data-sysedit]', el).forEach(function (b) { b.onclick = function () { openSystemEditor(b.dataset.sysedit); }; });
    $all('[data-syshide]', el).forEach(function (b) { b.onclick = function () { toggleHideSystem(b.dataset.syshide); }; });
    $all('[data-sysdel]', el).forEach(function (b) { b.onclick = function () { deleteSystem(b.dataset.sysdel); }; });
    $all('[data-addsys]', el).forEach(function (b) { b.onclick = function () { openAddSystem(b.dataset.addsys); }; });
    $all('[data-pkgedit]', el).forEach(function (b) { b.onclick = function () { openPackageEditor(b.dataset.pkgedit); }; });
    $all('[data-pkgreset]', el).forEach(function (b) { b.onclick = function () { resetPackage(b.dataset.pkgreset); }; });
    $all('[data-offaccept]', el).forEach(function (b) {
      b.onclick = function () {
        var p = S.getPackage(b.dataset.offaccept); if (!p || !p.official) return;
        var o = S.state.admin.pkgOverrides[p.id] || {};
        o.price_incl = p.official.incl; o._updated_at = today(); o._source = 'te.eg';
        S.state.admin.pkgOverrides[p.id] = o;
        persist('price_accept', 'اتعمد السعر الرسمي لـ' + p.name + ' ✅', function () { U().rerender(); });
      };
    });
    bindBilling(el);
    bindGeneral(el);
    bindKbSettings(el);
    var ra = $('#admResetAll', el); if (ra) ra.onclick = resetAllAdmin;
    var tb = $('#admThemeBtn', el); if (tb) tb.onclick = function () { var t = document.getElementById('themeBtn'); if (t) t.click(); };
    bindTexts(el);
    /* Phase 4: Knowledge Manager + conflicts worklist + unified review
       queue + audit viewer (all server-enforced admin via /api/kb-admin) */
    if (root.WEKbAdmin) {
      var kbCtx = {
        esc: esc, $: $, $all: $all,
        toast: function (m) { U().toast(m); },
        goDocs: function () { showSection('docs'); },
        goSection: function (k) { showSection(k); }
      };
      var hlBox = $('#admHealth', el); if (hlBox && root.WEKbAdmin.renderHealth) root.WEKbAdmin.renderHealth(hlBox, kbCtx);
      var fbBox = $('#admAiFb', el); if (fbBox && root.WEKbAdmin.renderAiFeedback) root.WEKbAdmin.renderAiFeedback(fbBox, kbCtx);
      var kbmBox = $('#admKbm', el); if (kbmBox) root.WEKbAdmin.renderKbManager(kbmBox, kbCtx);
      var cfBox = $('#admConflicts', el); if (cfBox) root.WEKbAdmin.renderConflicts(cfBox, kbCtx);
      var qBox = $('#admQueue', el); if (qBox) root.WEKbAdmin.renderQueue(qBox, kbCtx);
      var auBox = $('#admAuditFull', el); if (auBox) root.WEKbAdmin.renderAudit(auBox, kbCtx);
      var bkBox = $('#admBackup', el); if (bkBox && root.WEKbAdmin.renderBackup) root.WEKbAdmin.renderBackup(bkBox, kbCtx);
      var rtBox = $('#admRuntime', el); if (rtBox) renderRuntime(rtBox);
      var kpiBox = $('#admKbKpis', el); if (kpiBox) root.WEKbAdmin.renderKbKpis(kpiBox);
    }
    /* Phase 3: document intelligence panel (upload + extraction review) */
    var docsBox = $('#admDocs', el);
    if (docsBox && root.WEDocs) {
      var docCtx = {
        esc: esc, $: $, $all: $all,
        toast: function (m) { U().toast(m); },
        rerender: function () { var d = $('#admDocs', el); if (d && root.WEDocs) root.WEDocs.renderAdminDocs(d, docCtx); }
      };
      root.WEDocs.renderAdminDocs(docsBox, docCtx);
    }
    loadAudit(el);
    /* build stamp + cloud forms count: real values, filled when readable */
    if (typeof fetch === 'function') {
      fetch('sw.js').then(function (r) { return r.text(); }).then(function (t) {
        var m = /wesmart-\d+/.exec(t || '');
        var box = $('#admBuildStamp', el);
        if (box) box.textContent = 'ختم إصدار الموقع: ' + (m ? m[0] : 'غير مقروء من هذا الجهاز');
      }).catch(function () {
        var box = $('#admBuildStamp', el);
        if (box) box.textContent = 'ختم إصدار الموقع: غير مقروء من هذا الجهاز';
      });
      fetch('api/forms-list').then(function (r) { return r.json(); }).then(function (j) {
        var forms = (j && (j.forms || j.items)) || [];
        var box = $('#admCloudCount', el);
        if (box) box.textContent = 'النماذج السحابية: ' + (Array.isArray(forms) ? forms.length : 0) + ' نموذج مرفوع';
      }).catch(function () {
        var box = $('#admCloudCount', el);
        if (box) box.textContent = 'النماذج السحابية: تعذّر العدّ من هذا الجهاز — افتح مكتبة النماذج للتأكد';
      });
    }
  }

  /* Field-coverage surface for tests: every key the package editor can
     render/edit for a given effective package (main + dedicated controls
     + existing scalar extras + addable fields). */
  function collectPackageFieldKeys(e) {
    var mainKeys = EDITABLE_MAIN.map(function (x) { return x[0]; });
    var dedicated = ['features', 'notes', 'tags', 'kb_tags', 'official', 'installments', 'family', 'category', 'kb_category', 'billing_group', 'billing', 'availability', 'period'];
    var keys = {};
    mainKeys.concat(dedicated).forEach(function (k) { keys[k] = 1; });
    Object.keys(e || {}).forEach(function (k) {
      if (k.charAt(0) === '_') return;
      if (typeof e[k] === 'number' || typeof e[k] === 'string' || typeof e[k] === 'boolean') keys[k] = 1;
      else if (e[k] == null && fieldTypeOf(k)) keys[k] = 1;
    });
    ADDABLE_FIELDS.forEach(function (f) { keys[f[0]] = 1; });
    return Object.keys(keys);
  }

  var api = {
    openPackageEditor: openPackageEditor, openCustomFields: openCustomFields, openAddPackage: openAddPackage,
    collectPackageFieldKeys: collectPackageFieldKeys, ADDABLE_FIELDS: ADDABLE_FIELDS, EDITABLE_MAIN: EDITABLE_MAIN,
    billingHtml: billingHtml, billingSegmented: billingSegmented, fieldTypeOf: fieldTypeOf,
    /* Amr correction 2026-12-10: the SAME one-tap system-level control is
       mounted OUTSIDE the admin panel — on the system card in the systems
       list and in the system page header — so Amr changes the WHOLE
       system's type (كارت/فاتورة/شركات) without opening editors. The
       «🧾 تصنيف الفوترة» queue stays the bulk-confirmation view. */
    setSystemBilling: setSystemBilling, bindBillingSeg: bindBilling,
    openSystemEditor: openSystemEditor, openAddSystem: openAddSystem, toggleHidePackage: toggleHidePackage,
    toggleHideSystem: toggleHideSystem, deletePackage: deletePackage, deleteSystem: deleteSystem,
    resetPackage: resetPackage, resetSystem: resetSystem, resetAllAdmin: resetAllAdmin,
    renderAdminPanel: renderAdminPanel, isAdminAddedPkg: isAdminAddedPkg, isAdminAddedSys: isAdminAddedSys,
    adminStats: adminStats, parseAdminNumber: parseAdminNumber, validateNumericValue: validateNumericValue,
    numericErrorMessage: numericErrorMessage
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WEAdmin = api;
})(typeof window !== 'undefined' ? window : globalThis);
