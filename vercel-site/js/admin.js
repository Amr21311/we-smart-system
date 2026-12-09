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
  function auditPost(action, target) {
    try {
      if (typeof fetch !== 'function') return;
      fetch('api/audit', { method: 'POST', headers: auditHeaders(), body: JSON.stringify({ action: action, target: String(target || '') }) }).catch(function () {});
    } catch (e) {}
  }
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

  function groupedMainFields(fieldRow) {
    return FIELD_GROUPS.map(function (g) {
      return '<fieldset class="adm-group"><legend>' + esc(g[0]) + '</legend>' +
        g[1].map(function (k) { var x = MAIN_BY_KEY[k]; return fieldRow(x[0], x[1], x[2]); }).join('') + '</fieldset>';
    }).join('');
  }
  function availSelects(e) {
    e = e || {};
    /* Phase 2 (M1): stored billing group is correctable here; it saves
       through the unified fact store like every other field */
    var curGroup = e.id ? S.groupOfPackage(e) : 'card';
    return '<fieldset class="adm-group"><legend>التوفر والفترة</legend>' +
      '<label class="lbl">مجموعة الفوترة</label><select data-f="billing_group"><option value="card"' + (curGroup === 'card' ? ' selected' : '') + '>كارت</option><option value="bill"' + (curGroup === 'bill' ? ' selected' : '') + '>فاتورة</option><option value="corp"' + (curGroup === 'corp' ? ' selected' : '') + '>شركات</option></select>' +
      '<label class="lbl">نظام الدفع</label><select data-f="billing"><option value="">—</option><option value="prepaid"' + (e.billing === 'prepaid' ? ' selected' : '') + '>كارت</option><option value="postpaid"' + (e.billing === 'postpaid' ? ' selected' : '') + '>فاتورة</option><option value="cash"' + (e.billing === 'cash' ? ' selected' : '') + '>كاش</option></select>' +
      '<label class="lbl">التوفر (Grandfather)</label><select data-f="availability"><option value="">حسب النظام</option><option value="current"' + (e.availability === 'current' ? ' selected' : '') + '>متاح للبيع الجديد</option><option value="grandfather"' + (e.availability === 'grandfather' ? ' selected' : '') + '>Grandfather — عملاء حاليين فقط</option><option value="check"' + (e.availability === 'check' ? ' selected' : '') + '>قيد التأكيد</option></select>' +
      '<label class="lbl">الفترة</label><select data-f="period"><option value="">—</option><option value="monthly"' + (e.period === 'monthly' ? ' selected' : '') + '>شهري</option><option value="quarterly"' + (e.period === 'quarterly' ? ' selected' : '') + '>ربع سنوي</option><option value="annual"' + (e.period === 'annual' ? ' selected' : '') + '>سنوي</option><option value="once"' + (e.period === 'once' ? ' selected' : '') + '>مرة واحدة</option></select></fieldset>';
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
    var extraKeys = Object.keys(e).filter(function (k) {
      return mainKeys.indexOf(k) === -1 && ['id', 'features', 'notes', 'tags', 'source_page', 'family', 'category', '_edited', '_updated_at'].indexOf(k) === -1
        && (typeof e[k] === 'number' || typeof e[k] === 'string' || typeof e[k] === 'boolean');
    });
    function fieldRow(key, label, type) {
      var v = e[key] == null ? '' : e[key];
      var edited = ov[key] !== undefined;
      return '<label class="lbl">' + esc(label) + (edited ? ' <span class="badge amber">معدّل</span>' : '') + '</label>' +
        (type === 'number'
          ? '<input type="text" inputmode="decimal" autocomplete="off" data-num="1" data-f="' + esc(key) + '" value="' + esc(v) + '">'
          : '<input type="text" data-f="' + esc(key) + '" value="' + esc(v) + '">');
    }
    U().openModal('<h2>✏️ تعديل باقة — ' + esc(e.name) + '</h2><p class="muted">' + esc(sys ? sys.name_ar : '') + ' — التعديلات بتتحفظ على السيرفر وبتظهر لكل الموظفين فورًا، وبتتسجل في سجل التدقيق — البيانات الأصلية نفسها مش بتتغيّر.</p><div id="admFormErr"></div>' +
      groupedMainFields(fieldRow) + availSelects(e) +
      (extraKeys.length ? '<fieldset class="adm-group"><legend>حقول إضافية موجودة</legend>' + extraKeys.map(function (k) { return fieldRow(k, S.FIELD_LABELS[k] || k, typeof e[k] === 'number' ? 'number' : 'text'); }).join('') + '</fieldset>' : '') +
      '<fieldset class="adm-group"><legend>المزايا والملاحظات</legend>' +
      '<label class="lbl">المزايا (سطر لكل ميزة)</label><textarea data-f="features" rows="4">' + esc((e.features || []).join('\n')) + '</textarea>' +
      '<label class="lbl">ملاحظات</label><textarea data-f="notes" rows="2">' + esc(e.notes || '') + '</textarea></fieldset>' +
      '<div class="actions"><button class="btn" id="peSave">💾 حفظ التعديلات</button>' +
      (Object.keys(ov).length ? '<button class="btn danger sm" id="peReset">استعادة الأصلي</button>' : '') +
      '<button class="btn ghost sm" id="peCustom">➕ حقول مخصصة</button>' +
      '<button class="btn ghost sm" id="peCancel">إلغاء</button></div>');
    $('#peCancel').onclick = function () { U().closeModal(); };
    $('#peSave').onclick = function () {
      var bad = invalidNumberField($('#modalRoot'), function (k) { return rawBase[k]; });
      if (bad) { blockInvalidNumber(bad); return; }
      var out = {};
      $all('[data-f]', $('#modalRoot')).forEach(function (inp) {
        var k = inp.dataset.f, v = inp.value;
        if (k === 'features') { var arr = v.split('\n').map(function (x) { return x.trim(); }).filter(Boolean); if (JSON.stringify(arr) !== JSON.stringify(rawBase.features || [])) out.features = arr; return; }
        if (k === 'notes') { if (v !== (rawBase.notes || '')) out.notes = v; return; }
        if (inp.dataset.num) {
          var parsed = parseAdminNumber(v);
          if (parsed.empty) { if (rawBase[k] != null && rawBase[k] !== '') out[k] = null; return; }
          if (String(parsed.value) !== String(rawBase[k] == null ? '' : rawBase[k])) out[k] = parsed.value;
          return;
        }
        if (v === '') { if (rawBase[k] != null && rawBase[k] !== '') out[k] = null; return; }
        if (String(v) !== String(rawBase[k] == null ? '' : rawBase[k])) out[k] = v;
      });
      if (Object.keys(out).length) { out._updated_at = today(); S.state.admin.pkgOverrides[pkgId] = out; }
      else delete S.state.admin.pkgOverrides[pkgId];
      persist('price_edit', 'اتحفظت تعديلات الباقة ✅', function () { U().closeModal(); U().rerender(); });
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
      '<fieldset class="adm-group"><legend>المزايا والملاحظات</legend>' +
      '<label class="lbl">المزايا (سطر لكل ميزة)</label><textarea data-f="features" rows="3"></textarea>' +
      '<label class="lbl">ملاحظات</label><textarea data-f="notes" rows="2"></textarea></fieldset>' +
      '<div class="actions"><button class="btn" id="apSave">💾 إضافة الباقة</button><button class="btn ghost sm" id="apCancel">إلغاء</button></div>');
    $('#apCancel').onclick = function () { U().closeModal(); };
    $('#apSave').onclick = function () {
      var bad = invalidNumberField($('#modalRoot'), null);
      if (bad) { blockInvalidNumber(bad); return; }
      var p = { id: uid('adm-pkg-'), _adminAdded: true, source_page: null, tags: [] };
      $all('[data-f]', $('#modalRoot')).forEach(function (inp) {
        var k = inp.dataset.f, v = inp.value.trim();
        if (!v) return;
        if (k === 'features') { p.features = v.split('\n').map(function (x) { return x.trim(); }).filter(Boolean); return; }
        p[k] = inp.dataset.num ? parseAdminNumber(v).value : v;
      });
      if (!p.name) { showFormError('اسم الباقة مطلوب — اكتبه في «البيانات الأساسية».'); return; }
      (S.state.admin.addedPackages[sysId] = S.state.admin.addedPackages[sysId] || []).push(p);
      persist('package_add', 'اتضافت الباقة ✅', function () { U().closeModal(); U().rerender(); });
    };
  }

  function openSystemEditor(sysId) {
    var sys = S.getSystem(sysId); if (!sys) return;
    var ov = S.state.admin.sysOverrides[sysId] || {};
    U().openModal('<h2>✏️ تعديل نظام — ' + esc(sys.name_ar) + '</h2><p class="muted">التعديلات بتتحفظ على السيرفر وبتظهر لكل الموظفين فورًا، وبتتسجل في سجل التدقيق — البيانات الأصلية نفسها مش بتتغيّر.</p>' +
      '<fieldset class="adm-group"><legend>البيانات الأساسية</legend>' +
      '<label class="lbl">الاسم بالعربي</label><input id="seNameAr" value="' + esc(sys.name_ar) + '">' +
      '<label class="lbl">الاسم بالإنجليزي</label><input id="seNameEn" value="' + esc(sys.name_en || '') + '"></fieldset>' +
      '<fieldset class="adm-group"><legend>محتوى النظام</legend>' +
      '<label class="lbl">نبذة النظام</label><textarea id="seDesc" rows="4">' + esc(sys.description || '') + '</textarea>' +
      '<label class="lbl">المزايا (سطر لكل ميزة)</label><textarea id="seFeats" rows="5">' + esc((sys.system_features || []).join('\n')) + '</textarea>' +
      '<label class="lbl">الشروط (سطر لكل شرط)</label><textarea id="seConds" rows="5">' + esc((sys.conditions || []).join('\n')) + '</textarea></fieldset>' +
      '<fieldset class="adm-group"><legend>التوفر والقسم</legend>' +
      '<label class="lbl">التوفر (Grandfather)</label><select id="seAvail"><option value="current"' + ((sys.availability || 'current') === 'current' ? ' selected' : '') + '>متاح للبيع الجديد</option><option value="grandfather"' + (sys.availability === 'grandfather' ? ' selected' : '') + '>Grandfather — عملاء حاليين فقط</option><option value="check"' + (sys.availability === 'check' ? ' selected' : '') + '>قيد التأكيد</option></select>' +
      '<label class="lbl">القسم</label><select id="seDiv">' + (S.state.K.divisions || []).map(function (d) { return '<option value="' + esc(d.id) + '"' + (sys.division === d.id ? ' selected' : '') + '>' + esc(d.name_ar) + '</option>'; }).join('') + '</select></fieldset>' +
      '<div class="actions"><button class="btn" id="seSave">💾 حفظ</button>' +
      (Object.keys(ov).length ? '<button class="btn danger sm" id="seReset">استعادة الأصلي</button>' : '') +
      '<button class="btn ghost sm" id="seCustom">➕ حقول مخصصة</button>' +
      '<button class="btn ghost sm" id="seCancel">إلغاء</button></div>');
    $('#seCancel').onclick = function () { U().closeModal(); };
    $('#seSave').onclick = function () {
      S.state.admin.sysOverrides[sysId] = {
        name_ar: $('#seNameAr').value.trim() || sys.name_ar,
        name_en: $('#seNameEn').value.trim(),
        description: $('#seDesc').value.trim(),
        system_features: $('#seFeats').value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean),
        conditions: $('#seConds').value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean),
        availability: $('#seAvail').value,
        division: $('#seDiv').value,
        _updated_at: today()
      };
      persist('system_edit', 'اتحفظ تعديل النظام ✅', function () { U().closeModal(); U().rerender(); });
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
      S.state.admin = { pkgOverrides: {}, pkgCustomFields: {}, sysCustomFields: {}, sysOverrides: {}, addedPackages: {}, addedSystems: [], hiddenPackages: {}, hiddenSystems: {} };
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
    ['prices', 'الأسعار'],
    ['sources', 'المصادر والتعارضات'],
    ['docs', 'المستندات والمراجعة'],
    ['forms', 'النماذج'],
    ['texts', 'النصوص والأرقام'],
    ['audit', '🛡️ سجل التدقيق'],
    ['settings', 'الإعدادات']
  ];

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
    h += '<div class="card"><h2 class="h-sec">روابط سريعة</h2><div class="actions">' +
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
      overview: overviewHtml(), health: '<div id="admHealth"></div>', aifeedback: '<div id="admAiFb"></div>', kbm: '<div id="admKbm"></div>', queue: '<div id="admQueue"></div>', content: contentHtml(), prices: pricesHtml(),
      sources: sourcesHtml(), docs: '<div id="admDocs"></div>', forms: formsAdminHtml(), texts: textsHtml(), audit: '<div id="admAuditFull"></div>', settings: settingsAdminHtml()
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

  var api = {
    openPackageEditor: openPackageEditor, openCustomFields: openCustomFields, openAddPackage: openAddPackage,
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
