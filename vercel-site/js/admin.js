/* WE Smart V2 — admin panel & editors (admin role only). Uses WEUI helpers from app.js. */
(function (root) {
  'use strict';
  var S = root.WEStore;
  function U() { return root.WEUI; }
  function esc(s) { return U().esc(s); }
  function $(s, el) { return U().$(s, el); }
  function $all(s, el) { return U().$all(s, el); }
  function uid(p) { return (p || 'adm-') + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function today() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

  function isAdminAddedPkg(id) {
    return Object.keys(S.state.admin.addedPackages).some(function (sid) {
      return S.state.admin.addedPackages[sid].some(function (p) { return p.id === id; });
    });
  }
  function isAdminAddedSys(id) { return (S.state.admin.addedSystems || []).some(function (s) { return s.id === id; }); }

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

  function openPackageEditor(pkgId) {
    var base = null;
    S.getSystems(true).forEach(function (s) { (s.packages || []).concat(s.devices || []).forEach(function (p) { if (p.id === pkgId) base = p; }); });
    if (!base) return;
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
          ? '<input type="number" step="any" data-f="' + esc(key) + '" value="' + esc(v) + '">'
          : '<input type="text" data-f="' + esc(key) + '" value="' + esc(v) + '">');
    }
    U().openModal('<h2>✏️ تعديل باقة — ' + esc(e.name) + '</h2><p class="muted">' + esc(sys ? sys.name_ar : '') + '</p>' +
      EDITABLE_MAIN.map(function (x) { return fieldRow(x[0], x[1], x[2]); }).join('') +
      '<label class="lbl">نظام الدفع</label><select data-f="billing"><option value="">—</option><option value="prepaid"' + (e.billing === 'prepaid' ? ' selected' : '') + '>كارت</option><option value="postpaid"' + (e.billing === 'postpaid' ? ' selected' : '') + '>فاتورة</option><option value="cash"' + (e.billing === 'cash' ? ' selected' : '') + '>كاش</option></select>' +
      '<label class="lbl">التوفر (Grandfather)</label><select data-f="availability"><option value="">حسب النظام</option><option value="current"' + (e.availability === 'current' ? ' selected' : '') + '>متاح للبيع الجديد</option><option value="grandfather"' + (e.availability === 'grandfather' ? ' selected' : '') + '>Grandfather — عملاء حاليين فقط</option><option value="check"' + (e.availability === 'check' ? ' selected' : '') + '>قيد التأكيد</option></select>' +
      '<label class="lbl">الفترة</label><select data-f="period"><option value="">—</option><option value="monthly"' + (e.period === 'monthly' ? ' selected' : '') + '>شهري</option><option value="quarterly"' + (e.period === 'quarterly' ? ' selected' : '') + '>ربع سنوي</option><option value="annual"' + (e.period === 'annual' ? ' selected' : '') + '>سنوي</option><option value="once"' + (e.period === 'once' ? ' selected' : '') + '>مرة واحدة</option></select>' +
      (extraKeys.length ? '<h3>حقول إضافية موجودة</h3>' + extraKeys.map(function (k) { return fieldRow(k, S.FIELD_LABELS[k] || k, typeof e[k] === 'number' ? 'number' : 'text'); }).join('') : '') +
      '<label class="lbl">المزايا (سطر لكل ميزة)</label><textarea data-f="features" rows="4">' + esc((e.features || []).join('\n')) + '</textarea>' +
      '<label class="lbl">ملاحظات</label><textarea data-f="notes" rows="2">' + esc(e.notes || '') + '</textarea>' +
      '<div class="actions"><button class="btn" id="peSave">💾 حفظ التعديلات</button>' +
      (Object.keys(ov).length ? '<button class="btn danger sm" id="peReset">استعادة الأصلي</button>' : '') +
      '<button class="btn ghost sm" id="peCustom">➕ حقول مخصصة</button></div>');
    $('#peSave').onclick = function () {
      var out = {};
      $all('[data-f]', $('#modalRoot')).forEach(function (inp) {
        var k = inp.dataset.f, v = inp.value;
        if (k === 'features') { var arr = v.split('\n').map(function (x) { return x.trim(); }).filter(Boolean); if (JSON.stringify(arr) !== JSON.stringify(base.features || [])) out.features = arr; return; }
        if (k === 'notes') { if (v !== (base.notes || '')) out.notes = v; return; }
        if (v === '') { if (base[k] != null && base[k] !== '') out[k] = null; return; }
        var isNum = inp.type === 'number';
        var nv = isNum ? parseFloat(v) : v;
        if (String(nv) !== String(base[k] == null ? '' : base[k])) out[k] = nv;
      });
      if (Object.keys(out).length) { out._updated_at = today(); S.state.admin.pkgOverrides[pkgId] = out; }
      else delete S.state.admin.pkgOverrides[pkgId];
      S.saveAdmin(); S.refreshIndex(); U().closeModal(); U().toast('اتحفظت تعديلات الباقة ✅'); U().rerender();
    };
    var pr = $('#peReset'); if (pr) pr.onclick = function () { delete S.state.admin.pkgOverrides[pkgId]; S.saveAdmin(); S.refreshIndex(); U().toast('رجعت الباقة للأصلي'); openPackageEditor(pkgId); };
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
    U().openModal('<h2>➕ حقول مخصصة — ' + esc(title || '') + '</h2><p class="muted">الحقول دي هتظهر في صفحة ' + (kind === 'pkg' ? 'الباقة' : 'النظام') + ' تحت «بيانات إضافية».</p><div id="cfList">' + renderList() + '</div>' +
      '<div class="card"><label class="lbl">حقل جديد — الاسم</label><input id="cfNewLabel" placeholder="مثال: كود العرض الداخلي"><label class="lbl">القيمة</label><input id="cfNewValue" placeholder="القيمة"><div class="actions"><button class="btn secondary sm" id="cfAdd">➕ إضافة</button></div></div>' +
      '<div class="actions"><button class="btn" id="cfSave">💾 حفظ الكل</button></div>');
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
      S.saveAdmin(); U().closeModal(); U().toast('اتحفظت الحقول المخصصة ✅'); U().rerender();
    };
  }

  function openAddPackage(sysId) {
    var sys = S.getSystem(sysId); if (!sys) return;
    U().openModal('<h2>➕ إضافة باقة — ' + esc(sys.name_ar) + '</h2>' +
      EDITABLE_MAIN.map(function (x) { return '<label class="lbl">' + esc(x[1]) + '</label>' + (x[2] === 'number' ? '<input type="number" step="any" data-f="' + esc(x[0]) + '">' : '<input type="text" data-f="' + esc(x[0]) + '">'); }).join('') +
      '<label class="lbl">نظام الدفع</label><select data-f="billing"><option value="prepaid">كارت</option><option value="postpaid">فاتورة</option><option value="cash">كاش</option></select>' +
      '<label class="lbl">التوفر (Grandfather)</label><select data-f="availability"><option value="">حسب النظام</option><option value="current"' + (e.availability === 'current' ? ' selected' : '') + '>متاح للبيع الجديد</option><option value="grandfather"' + (e.availability === 'grandfather' ? ' selected' : '') + '>Grandfather — عملاء حاليين فقط</option><option value="check"' + (e.availability === 'check' ? ' selected' : '') + '>قيد التأكيد</option></select>' +
      '<label class="lbl">الفترة</label><select data-f="period"><option value="monthly">شهري</option><option value="quarterly">ربع سنوي</option><option value="annual">سنوي</option><option value="once">مرة واحدة</option></select>' +
      '<label class="lbl">المزايا (سطر لكل ميزة)</label><textarea data-f="features" rows="3"></textarea>' +
      '<label class="lbl">ملاحظات</label><textarea data-f="notes" rows="2"></textarea>' +
      '<div class="actions"><button class="btn" id="apSave">💾 إضافة الباقة</button></div>');
    $('#apSave').onclick = function () {
      var p = { id: uid('adm-pkg-'), _adminAdded: true, source_page: null, tags: [] };
      $all('[data-f]', $('#modalRoot')).forEach(function (inp) {
        var k = inp.dataset.f, v = inp.value.trim();
        if (!v) return;
        if (k === 'features') { p.features = v.split('\n').map(function (x) { return x.trim(); }).filter(Boolean); return; }
        p[k] = inp.type === 'number' ? parseFloat(v) : v;
      });
      if (!p.name) { U().toast('اسم الباقة مطلوب'); return; }
      (S.state.admin.addedPackages[sysId] = S.state.admin.addedPackages[sysId] || []).push(p);
      S.saveAdmin(); S.refreshIndex(); U().closeModal(); U().toast('اتضافت الباقة ✅'); U().rerender();
    };
  }

  function openSystemEditor(sysId) {
    var sys = S.getSystem(sysId); if (!sys) return;
    var ov = S.state.admin.sysOverrides[sysId] || {};
    U().openModal('<h2>✏️ تعديل نظام — ' + esc(sys.name_ar) + '</h2>' +
      '<label class="lbl">الاسم بالعربي</label><input id="seNameAr" value="' + esc(sys.name_ar) + '">' +
      '<label class="lbl">الاسم بالإنجليزي</label><input id="seNameEn" value="' + esc(sys.name_en || '') + '">' +
      '<label class="lbl">نبذة النظام</label><textarea id="seDesc" rows="4">' + esc(sys.description || '') + '</textarea>' +
      '<label class="lbl">المزايا (سطر لكل ميزة)</label><textarea id="seFeats" rows="5">' + esc((sys.system_features || []).join('\n')) + '</textarea>' +
      '<label class="lbl">الشروط (سطر لكل شرط)</label><textarea id="seConds" rows="5">' + esc((sys.conditions || []).join('\n')) + '</textarea>' +
      '<label class="lbl">التوفر (Grandfather)</label><select id="seAvail"><option value="current"' + ((sys.availability || 'current') === 'current' ? ' selected' : '') + '>متاح للبيع الجديد</option><option value="grandfather"' + (sys.availability === 'grandfather' ? ' selected' : '') + '>Grandfather — عملاء حاليين فقط</option><option value="check"' + (sys.availability === 'check' ? ' selected' : '') + '>قيد التأكيد</option></select>' +
      '<label class="lbl">القسم</label><select id="seDiv">' + (S.state.K.divisions || []).map(function (d) { return '<option value="' + esc(d.id) + '"' + (sys.division === d.id ? ' selected' : '') + '>' + esc(d.name_ar) + '</option>'; }).join('') + '</select>' +
      '<div class="actions"><button class="btn" id="seSave">💾 حفظ</button>' +
      (Object.keys(ov).length ? '<button class="btn danger sm" id="seReset">استعادة الأصلي</button>' : '') +
      '<button class="btn ghost sm" id="seCustom">➕ حقول مخصصة</button></div>');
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
      S.saveAdmin(); S.refreshIndex(); U().closeModal(); U().toast('اتحفظ تعديل النظام ✅'); U().rerender();
    };
    var sr = $('#seReset'); if (sr) sr.onclick = function () { delete S.state.admin.sysOverrides[sysId]; S.saveAdmin(); S.refreshIndex(); U().toast('رجع النظام للأصلي'); openSystemEditor(sysId); };
    $('#seCustom').onclick = function () { openCustomFields('sys', sysId); };
  }

  function openAddSystem(divisionId) {
    var div = (S.state.K.divisions || []).find(function (d) { return d.id === divisionId; });
    U().openModal('<h2>➕ نظام جديد — ' + esc(div ? div.name_ar : divisionId) + '</h2>' +
      '<label class="lbl">اسم النظام بالعربي</label><input id="nsNameAr" placeholder="مثال: WE عرض جديد">' +
      '<label class="lbl">الاسم بالإنجليزي</label><input id="nsNameEn" placeholder="WE New Offer">' +
      '<label class="lbl">نبذة النظام</label><textarea id="nsDesc" rows="3"></textarea>' +
      '<div class="actions"><button class="btn" id="nsSave">💾 إنشاء النظام</button></div>');
    $('#nsSave').onclick = function () {
      var nameAr = $('#nsNameAr').value.trim();
      if (!nameAr) { U().toast('اسم النظام مطلوب'); return; }
      var s = {
        id: uid('adm-sys-'), name_ar: nameAr, name_en: $('#nsNameEn').value.trim(), division: divisionId,
        description: $('#nsDesc').value.trim(), packages: [], system_features: [], conditions: [],
        codes: [], procedures: [], fees: [], faqs: [], cross_refs: [], source_pages: [], _adminAdded: true
      };
      S.state.admin.addedSystems.push(s);
      S.saveAdmin(); S.refreshIndex(); U().closeModal(); U().toast('اتعمل النظام — ضيف باقاته دلوقتي ✅');
      U().goSystem(s.id);
    };
  }

  function toggleHidePackage(id) {
    if (S.state.admin.hiddenPackages[id]) delete S.state.admin.hiddenPackages[id];
    else S.state.admin.hiddenPackages[id] = true;
    S.saveAdmin(); S.refreshIndex(); U().rerender();
  }
  function toggleHideSystem(id) {
    if (S.state.admin.hiddenSystems[id]) delete S.state.admin.hiddenSystems[id];
    else S.state.admin.hiddenSystems[id] = true;
    S.saveAdmin(); S.refreshIndex(); U().rerender();
  }
  function deletePackage(id) {
    U().confirmModal('حذف الباقة دي نهائيًا؟', { title: 'حذف باقة', okLabel: 'احذف نهائيًا', danger: true }).then(function (ok) {
      if (!ok) return;
      Object.keys(S.state.admin.addedPackages).forEach(function (sid) {
        S.state.admin.addedPackages[sid] = S.state.admin.addedPackages[sid].filter(function (p) { return p.id !== id; });
      });
      delete S.state.admin.pkgOverrides[id]; delete S.state.admin.pkgCustomFields[id]; delete S.state.admin.hiddenPackages[id];
      S.saveAdmin(); S.refreshIndex(); U().toast('اتحذفت الباقة'); U().rerender();
    });
  }
  function deleteSystem(id) {
    U().confirmModal('حذف النظام ده وباقاته نهائيًا؟', { title: 'حذف نظام', okLabel: 'احذف نهائيًا', danger: true }).then(function (ok) {
      if (!ok) return;
      S.state.admin.addedSystems = S.state.admin.addedSystems.filter(function (s) { return s.id !== id; });
      delete S.state.admin.addedPackages[id]; delete S.state.admin.sysOverrides[id];
      delete S.state.admin.sysCustomFields[id]; delete S.state.admin.hiddenSystems[id];
      S.saveAdmin(); S.refreshIndex(); U().toast('اتحذف النظام'); U().go('systems');
    });
  }
  function resetPackage(id) {
    delete S.state.admin.pkgOverrides[id]; delete S.state.admin.pkgCustomFields[id]; delete S.state.admin.hiddenPackages[id];
    S.saveAdmin(); S.refreshIndex(); U().toast('رجعت الباقة للأصلي'); U().rerender();
  }
  function resetSystem(id) {
    delete S.state.admin.sysOverrides[id]; delete S.state.admin.sysCustomFields[id]; delete S.state.admin.hiddenSystems[id];
    S.saveAdmin(); S.refreshIndex(); U().toast('رجع النظام للأصلي'); U().rerender();
  }
  function resetAllAdmin() {
    U().confirmModal('استعادة البيانات الأصلية هتمسح كل تعديلاتك وإضافاتك (الباقات والأنظمة المضافة والتعديلات). التارجت والمبيعات مش هيتأثروا. متأكد؟', { title: 'استعادة البيانات الأصلية', okLabel: 'استعيد الأصلي', danger: true }).then(function (ok) {
      if (!ok) return;
      S.state.admin = { pkgOverrides: {}, pkgCustomFields: {}, sysCustomFields: {}, sysOverrides: {}, addedPackages: {}, addedSystems: [], hiddenPackages: {}, hiddenSystems: {} };
      S.saveAdmin(); S.refreshIndex(); U().toast('رجعنا للبيانات الأصلية ✅'); U().rerender();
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

  function renderAdminPanel(el) {
    var st = adminStats();
    var systems = S.getSystems(true);
    el.innerHTML = '<h1 class="view-title">🛠️ لوحة التحكم</h1>' +
      '<div class="card"><h3>ملخص تعديلاتك</h3><div class="grid cols3">' +
      '<div><div class="muted small">باقات معدّلة</div><div class="statnum">' + esc(st.editedPkgs) + '</div></div>' +
      '<div><div class="muted small">باقات مضافة</div><div class="statnum">' + esc(st.addedPkgs) + '</div></div>' +
      '<div><div class="muted small">أنظمة مضافة</div><div class="statnum">' + esc(st.addedSystems) + '</div></div>' +
      '<div><div class="muted small">أنظمة معدّلة</div><div class="statnum">' + esc(st.editedSystems) + '</div></div>' +
      '<div><div class="muted small">مخفي (باقات/أنظمة)</div><div class="statnum">' + esc(st.hiddenPkgs) + '/' + esc(st.hiddenSystems) + '</div></div>' +
      '<div><div class="muted small">حقول مخصصة</div><div class="statnum">' + esc(st.customPkgFields + st.customSysFields) + '</div></div></div>' +
      '<div class="actions"><button class="btn danger sm" id="admResetAll">↩️ استعادة البيانات الأصلية</button></div>' +
      '<p class="muted small">كل تعديلاتك محفوظة على موبايلك وبتدخل في النسخة الاحتياطية.</p></div>' +
      (S.state.K.divisions || []).map(function (d) {
        var list = systems.filter(function (s) { return s.division === d.id; });
        return '<div class="card"><h3>' + esc(d.icon) + ' ' + esc(d.name_ar) + ' (' + esc(list.length) + ' نظام)</h3>' +
          list.map(function (s) {
            return '<div class="kv"><span>' + esc(s.name_ar) + ' <span class="muted small">(' + esc((s.packages || []).length) + ' باقة)</span>' +
              (s._adminAdded ? ' <span class="badge green">مضاف</span>' : '') + (s._hidden ? ' <span class="badge red">مخفي</span>' : '') + (s._edited ? ' <span class="badge amber">معدّل</span>' : '') + '</span>' +
              '<span><button class="btn ghost sm" data-sysopen="' + esc(s.id) + '">فتح</button> <button class="btn ghost sm" data-sysedit="' + esc(s.id) + '">تعديل</button> ' +
              '<button class="btn ghost sm" data-syshide="' + esc(s.id) + '">' + (s._hidden ? 'إظهار' : 'إخفاء') + '</button>' +
              (s._adminAdded ? ' <button class="btn danger sm" data-sysdel="' + esc(s.id) + '">حذف</button>' : '') + '</span></div>';
          }).join('') +
          '<div class="actions"><button class="btn secondary sm" data-addsys="' + esc(d.id) + '">➕ نظام جديد في ' + esc(d.name_ar) + '</button></div></div>';
      }).join('');
    $all('[data-sysopen]').forEach(function (b) { b.onclick = function () { U().goSystem(b.dataset.sysopen); }; });
    $all('[data-sysedit]').forEach(function (b) { b.onclick = function () { openSystemEditor(b.dataset.sysedit); }; });
    $all('[data-syshide]').forEach(function (b) { b.onclick = function () { toggleHideSystem(b.dataset.syshide); }; });
    $all('[data-sysdel]').forEach(function (b) { b.onclick = function () { deleteSystem(b.dataset.sysdel); }; });
    $all('[data-addsys]').forEach(function (b) { b.onclick = function () { openAddSystem(b.dataset.addsys); }; });
    $('#admResetAll').onclick = resetAllAdmin;
  }

  var api = {
    openPackageEditor: openPackageEditor, openCustomFields: openCustomFields, openAddPackage: openAddPackage,
    openSystemEditor: openSystemEditor, openAddSystem: openAddSystem, toggleHidePackage: toggleHidePackage,
    toggleHideSystem: toggleHideSystem, deletePackage: deletePackage, deleteSystem: deleteSystem,
    resetPackage: resetPackage, resetSystem: resetSystem, resetAllAdmin: resetAllAdmin,
    renderAdminPanel: renderAdminPanel, isAdminAddedPkg: isAdminAddedPkg, isAdminAddedSys: isAdminAddedSys,
    adminStats: adminStats
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WEAdmin = api;
})(typeof window !== 'undefined' ? window : globalThis);
