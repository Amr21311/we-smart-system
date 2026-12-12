/* WE Smart 3.0 Phase 4 — Knowledge Manager UI (admin only).
   Renders into the admin dashboard sections: إدارة المعرفة (facts
   browser + fact detail + approval workflow + version history),
   التعارضات worklist (resolve with evidence), قائمة المراجعة
   (doc candidates + te.eg diffs + drafts), سجل التدقيق viewer.
   All data flows through /api/kb-admin (server-enforced admin);
   provenance fields shown here are admin-internal and never reach
   employee surfaces. */
(function (root) {
  'use strict';
  var S = root.WEStore;
  function U() { return root.WEUI; }
  function esc(s) { return U().esc(s); }
  function $(s, el) { return U().$(s, el); }
  function $all(s, el) { return U().$all(s, el); }
  function toast(m) { U().toast(m); }

  var STATUS_AR = { 'Draft': 'مسودة', 'Pending Review': 'قيد المراجعة', 'Verified': 'متحقق', 'Published': 'منشور', 'Expired': 'منتهي', 'Archived': 'مؤرشف' };
  var STATE_AR = { current: 'ساري', expired: 'منتهي', future: 'مستقبلي', withdrawn: 'غير منشور' };
  var KIND_AR = { price: 'سعر', quota: 'سعة', code: 'كود', fee: 'رسم', procedure: 'إجراء', term: 'شرط', billing: 'فوترة باقة', 'billing-system': 'فوترة نظام', category: 'فئة', staff: 'سعر موظفين', setup: 'تعاقد', deposit: 'تأمين', line_price: 'سعر خط', installment: 'تقسيط', 'admin-fact': 'حقيقة إدارية' };
  var DIV_AR = { Mobile: 'موبايل', FBB: 'إنترنت منزلي', FV: 'خط أرضي', GEN: 'عام' };
  var GROUP_AR = { card: 'كارت', bill: 'فاتورة', corp: 'شركات' };

  function headers() {
    var h = { 'Content-Type': 'application/json' };
    try { if (root.WEAuth && WEAuth.authHeaders) return WEAuth.authHeaders(h); } catch (e) {}
    return h;
  }
  function api(path, body) {
    var opts = { headers: headers() };
    if (body !== undefined) { opts.method = 'POST'; opts.body = JSON.stringify(body); }
    return fetch(path, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, status: r.status, j: j }; });
    });
  }
  function kbGet(qs) { return api('api/kb-admin?' + qs); }
  function kbPost(body) { return api('api/kb-admin', body); }
  function refreshData(done) {
    /* reload the served KB so cards/search/assistant reflect the edit */
    if (S && S.loadKnowledge) { S.loadKnowledge().then(function () { if (done) done(); }).catch(function () { if (done) done(); }); }
    else if (done) done();
  }
  function fmtVal(v) {
    if (v == null) return '—';
    if (typeof v === 'number') return S && S.fmtNum ? S.fmtNum(v) : String(v);
    if (typeof v === 'string') return v;
    try { return JSON.stringify(v); } catch (e) { return String(v); }
  }
  function stateBadge(r) {
    if (!r) return '';
    var cls = r.state === 'current' ? 'green' : (r.state === 'expired' ? 'red' : 'amber');
    return '<span class="badge ' + cls + '">' + esc(STATE_AR[r.state] || r.state) + '</span>';
  }
  function statusBadge(r) {
    var cls = r.status === 'Published' ? 'green' : (r.status === 'Expired' || r.status === 'Archived' ? 'red' : 'amber');
    return '<span class="badge ' + cls + '">' + esc(STATUS_AR[r.status] || r.status) + '</span>';
  }
  function when(at) { return String(at || '').replace('T', ' ').slice(0, 16); }

  /* ---------------- Knowledge Manager ---------------- */
  var kbState = { q: '', status: '', kind: '', division: '', flag: '', offset: 0, limit: 50, total: 0 };
  var kbEl = null, kbCtx = null;

  function renderKbManager(el, ctx) {
    kbEl = el; kbCtx = ctx;
    el.innerHTML =
      '<div class="card"><h2 class="h-sec">🧠 إدارة المعرفة — كل الحقائق</h2>' +
      '<p class="muted">كل أسعار وسعات وأكواد ورسوم وإجراءات وشروط وفوترة النظام في مكان واحد. التعديل هنا بيعدي على خط الاعتماد (مسودة ← مراجعة ← تحقق ← نشر) وبيتسجل في سجل التدقيق، وبيوصل للموظفين والمساعد الذكي فور النشر. أرقام الأسعار والأكواد محتاجة سبب مكتوب.</p>' +
      '<div id="kbmCounts"><p class="muted small">⏳ جارٍ تحميل ملخص المعرفة…</p></div>' +
      '<div class="grid cols3">' +
      '<div class="field"><label for="kbmQ">بحث (اسم أو مفتاح أو قيمة)</label><input id="kbmQ" type="search" placeholder="مثال: Gold 600 أو *550#"></div>' +
      '<div class="field"><label for="kbmKind">النوع</label><select id="kbmKind"><option value="">الكل</option>' +
      Object.keys(KIND_AR).map(function (k) { return '<option value="' + k + '">' + KIND_AR[k] + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="kbmStatus">حالة الاعتماد</label><select id="kbmStatus"><option value="">الكل</option>' +
      Object.keys(STATUS_AR).map(function (k) { return '<option value="' + k + '">' + STATUS_AR[k] + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="kbmDiv">القسم</label><select id="kbmDiv"><option value="">الكل</option>' +
      Object.keys(DIV_AR).map(function (k) { return '<option value="' + k + '">' + DIV_AR[k] + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="kbmFlag">تصفية سريعة</label><select id="kbmFlag"><option value="">الكل</option>' +
      '<option value="conflicted">متعارضة</option><option value="expired">غير سارية (منتهية/مستقبلية/غير منشورة)</option>' +
      '<option value="stale">قديمة المراجعة</option><option value="low_confidence">ثقة منخفضة</option>' +
      '<option value="overridden">معدّلة يدويًا</option><option value="missing_price">باقات بدون سعر</option></select></div>' +
      '</div>' +
      '<div class="actions"><button class="btn sm" id="kbmSearch">بحث</button>' +
      '<button class="btn secondary sm" data-kbadd="package">➕ باقة جديدة</button>' +
      '<button class="btn secondary sm" data-kbadd="system">➕ نظام جديد</button>' +
      '<button class="btn secondary sm" data-kbadd="code">➕ كود</button>' +
      '<button class="btn secondary sm" data-kbadd="fee">➕ رسم</button>' +
      '<button class="btn secondary sm" data-kbadd="procedure">➕ إجراء</button></div>' +
      '<div id="kbmList"><p class="muted small">⏳ جارٍ تحميل الحقائق…</p></div>' +
      '<div class="actions"><button class="btn ghost sm" id="kbmPrev">السابق</button><span class="muted small" id="kbmPage"></span><button class="btn ghost sm" id="kbmNext">التالي</button></div>' +
      '</div>';
    function reload(resetPage) {
      if (resetPage) kbState.offset = 0;
      kbState.q = $('#kbmQ', el).value.trim();
      kbState.kind = $('#kbmKind', el).value;
      kbState.status = $('#kbmStatus', el).value;
      kbState.division = $('#kbmDiv', el).value;
      kbState.flag = $('#kbmFlag', el).value;
      loadFacts();
    }
    $('#kbmSearch', el).onclick = function () { reload(true); };
    $('#kbmQ', el).addEventListener('keydown', function (e) { if (e.key === 'Enter') reload(true); });
    ['kbmKind', 'kbmStatus', 'kbmDiv', 'kbmFlag'].forEach(function (id) {
      $('#' + id, el).addEventListener('change', function () { reload(true); });
    });
    $('#kbmPrev', el).onclick = function () { kbState.offset = Math.max(0, kbState.offset - kbState.limit); loadFacts(); };
    $('#kbmNext', el).onclick = function () { if (kbState.offset + kbState.limit < kbState.total) kbState.offset += kbState.limit; loadFacts(); };
    $all('[data-kbadd]', el).forEach(function (b) { b.onclick = function () { openAdd(b.dataset.kbadd); }; });
    loadCounts();
    loadFacts();
  }

  function loadCounts() {
    var box = kbEl && $('#kbmCounts', kbEl);
    if (!box) return;
    kbGet('view=counts').then(function (out) {
      if (!out.ok) { box.innerHTML = '<p class="muted small">تعذر تحميل الملخص.</p>'; return; }
      var c = out.j.counts || {};
      var bs = c.by_status || {}, bst = c.by_state || {};
      box.innerHTML = '<div class="grid cols3">' +
        '<div><div class="muted small">إجمالي الحقائق</div><div class="statnum">' + esc(c.facts_total) + '</div></div>' +
        '<div><div class="muted small">منشورة / سارية</div><div class="statnum">' + esc(bs.Published || 0) + ' / ' + esc(bst.current || 0) + '</div></div>' +
        '<div><div class="muted small">غير سارية</div><div class="statnum">' + esc((bst.expired || 0) + (bst.future || 0) + (bst.withdrawn || 0)) + '</div></div>' +
        '<div><div class="muted small">تعارضات مفتوحة</div><div class="statnum">' + esc(c.conflicts_open) + '</div></div>' +
        '<div><div class="muted small">قائمة المراجعة</div><div class="statnum">' + esc((c.queue && (c.queue.docs_pending + c.queue.teeg + c.queue.drafts)) || 0) + '</div></div>' +
        '<div><div class="muted small">باقات بدون سعر</div><div class="statnum">' + esc(c.missing_price) + '</div></div></div>' +
        '<p class="muted small">إصدار المعرفة: ' + esc(out.j.kb_version) + ' · تاريخ اليوم (القاهرة): ' + esc(out.j.today) + ' · متعارضة: ' + esc(c.conflicted) + ' · ثقة منخفضة: ' + esc(c.low_confidence) + ' · معدّلة: ' + esc(c.overridden) + (c.by_confirmation ? ' · تأكيد: مؤكدة ' + esc(c.by_confirmation.confirmed || 0) + ' / متعارضة ' + esc(c.by_confirmation.conflicted || 0) + ' / غير مؤكدة ' + esc(c.by_confirmation.uncertain || 0) : '') + '</p>';
    }).catch(function () { box.innerHTML = '<p class="muted small">تعذر تحميل الملخص (اتصال).</p>'; });
  }

  function factRow(r) {
    return '<div class="kv"><span><b>' + esc(r.entity_name) + '</b> ' + stateBadge(r) + ' ' + statusBadge(r) +
      (r.kb_category ? ' <span class="badge">' + esc(r.kb_category) + '</span>' : '') + (r.confirmation_status ? ' <span class="badge">' + esc(r.confirmation_status) + '</span>' : '') + (r.conflicted ? ' <span class="badge red">تعارض</span>' : '') + (r.has_override ? ' <span class="badge amber">معدّلة</span>' : '') +
      '<br><span class="muted small">' + esc(KIND_AR[r.kind] || r.kind) + ' · ' + esc(r.system_name || '') + ' · القيمة: <b>' + esc(fmtVal(r.value)) + '</b>' +
      (r.base_value != null && String(r.base_value) !== String(r.value) ? ' (الأصلي: ' + esc(fmtVal(r.base_value)) + ')' : '') +
      (r.valid_to ? ' · حتى ' + esc(r.valid_to) : '') + (r.valid_from ? ' · من ' + esc(r.valid_from) : '') +
      '<br>' + esc(r.fact_key) + (r.history_count ? ' · ' + esc(r.history_count) + ' نسخة سابقة' : '') + '</span></span>' +
      '<button class="btn ghost sm" data-kbfact="' + esc(r.fact_key) + '">التفاصيل</button></div>';
  }

  function loadFacts() {
    var box = kbEl && $('#kbmList', kbEl);
    if (!box) return;
    box.innerHTML = '<p class="muted small">⏳ جارٍ التحميل…</p>';
    var qs = 'view=facts&limit=' + kbState.limit + '&offset=' + kbState.offset;
    if (kbState.q) qs += '&q=' + encodeURIComponent(kbState.q);
    if (kbState.kind) qs += '&kind=' + encodeURIComponent(kbState.kind);
    if (kbState.status) qs += '&status=' + encodeURIComponent(kbState.status);
    if (kbState.division) qs += '&division=' + encodeURIComponent(kbState.division);
    if (kbState.flag) qs += '&flag=' + encodeURIComponent(kbState.flag);
    kbGet(qs).then(function (out) {
      if (!out.ok) { box.innerHTML = '<p class="muted">تعذر تحميل الحقائق — سجل دخولك كأدمن وحاول تاني.</p>'; return; }
      kbState.total = out.j.total || 0;
      var h = '';
      if (out.j.missing_price && out.j.missing_price.length) {
        h += '<h3>باقات بدون سعر مسجل (' + esc(out.j.missing_price.length) + ')</h3>' + out.j.missing_price.map(function (m) {
          return '<div class="kv"><span><b>' + esc(m.name) + '</b> <span class="muted small">' + esc(m.system_name) + '</span></span>' +
            '<button class="btn ghost sm" data-kbfact="pkg:' + esc(m.pkg_id) + ':price">إضافة سعر</button></div>';
        }).join('');
      }
      h += (out.j.facts || []).map(factRow).join('') || '<p class="muted">لا توجد حقائق مطابقة.</p>';
      box.innerHTML = h;
      var pg = $('#kbmPage', kbEl);
      if (pg) pg.textContent = 'عرض ' + (kbState.total ? (kbState.offset + 1) : 0) + '–' + Math.min(kbState.offset + kbState.limit, kbState.total) + ' من ' + kbState.total;
      $all('[data-kbfact]', box).forEach(function (b) { b.onclick = function () { openFact(b.dataset.kbfact); }; });
    }).catch(function () { box.innerHTML = '<p class="muted">تعذر تحميل الحقائق (اتصال).</p>'; });
  }

  /* ---------------- Fact detail ---------------- */
  function openFact(key) {
    kbGet('view=fact&key=' + encodeURIComponent(key)).then(function (out) {
      if (!out.ok) { toast('تعذر تحميل تفاصيل الحقيقة'); return; }
      renderFactModal(out.j);
    }).catch(function () { toast('تعذر تحميل تفاصيل الحقيقة (اتصال)'); });
  }

  function renderFactModal(d) {
    var r = d.fact || {};
    var bf = d.base_fact || {};
    var lc = d.lifecycle || {};
    var needsWhy = ['price', 'code', 'fee'].indexOf(r.kind) !== -1;
    var isText = r.kind === 'term' || r.kind === 'procedure';
    var valueInput;
    var isJson = r.value != null && typeof r.value === 'object';
    if (r.kind === 'billing' || r.kind === 'billing-system') {
      valueInput = '<select id="kfValue">' + Object.keys(GROUP_AR).map(function (g) {
        return '<option value="' + g + '"' + (r.value === g ? ' selected' : '') + '>' + GROUP_AR[g] + '</option>';
      }).join('') + '</select>' + (r.kind === 'billing-system' ? '<p class="muted small">ده تصنيف النظام كله — الحفظ بيأكده يدويًا وبينقل النظام لقسمه الصحيح فورًا.</p>' : '');
    } else if (isJson) {
      valueInput = '<textarea id="kfValue" rows="8" dir="ltr">' + esc(JSON.stringify(r.value, null, 1)) + '</textarea><p class="muted small">قيمة مركبة (قائمة/جدول) — عدّلها كـ JSON والسيرفر هيتحقق منها قبل الحفظ.</p>';
    } else if (isText) {
      valueInput = '<textarea id="kfValue" rows="3">' + esc(fmtVal(r.value)) + '</textarea>';
    } else if (r.kind === 'code') {
      valueInput = '<input id="kfValue" type="text" dir="ltr" value="' + esc(fmtVal(r.value)) + '">';
    } else {
      valueInput = '<input id="kfValue" type="text" inputmode="decimal" value="' + esc(r.value == null ? '' : r.value) + '">';
    }
    var timeline = (d.timeline || []).map(function (t) {
      return '<div class="kv"><span><b>' + esc(when(t.at)) + '</b> <span class="muted small">' + esc(t.by || '') + ' · ' + (t.source === 'meta' ? 'حالة/صلاحية' : 'قيمة') + '</span><br>' +
        '<span class="muted small">' + esc(fmtVal(t.old)) + ' ← ' + esc(fmtVal(t.new)) + (t.why ? '<br>السبب: ' + esc(t.why) : '') + '</span></span>' +
        '<button class="btn ghost sm" data-kfrestore="' + esc(t.source) + ':' + esc(t.index) + '">استعادة</button></div>';
    }).join('') || '<p class="muted small">لا توجد نسخ سابقة — دي القيمة الأصلية.</p>';
    var transBtns = (d.allowed_transitions || []).map(function (t) {
      return '<button class="btn secondary sm" data-kftrans="' + esc(t) + '">' + esc(STATUS_AR[t] || t) + '</button>';
    }).join('');
    var siblings = (d.siblings || []).map(function (s) {
      return '<div class="kv"><span>' + esc(KIND_AR[s.kind] || s.kind) + ' — <b>' + esc(fmtVal(s.value)) + '</b> ' + stateBadge(s) + '</span>' +
        '<button class="btn ghost sm" data-kbsib="' + esc(s.fact_key) + '">فتح</button></div>';
    }).join('');
    var related = (d.related_conflicts || []).filter(function (c) { return c.status !== 'resolved'; }).map(function (c) {
      return '<div class="kv"><span><b>' + esc(c.topic) + '</b><br><span class="muted small">' + esc(c.detail) + '</span></span>' +
        '<button class="btn sm" data-kbconf="' + esc(c.id) + '">حسم التعارض</button></div>';
    }).join('');
    U().openModal(
      '<h2>' + esc(r.entity_name || key0(d)) + '</h2>' +
      '<p class="muted small">' + esc(r.fact_key || '') + ' · ' + esc(r.system_name || '') + '</p>' +
      '<div class="kv"><span>القيمة الحالية</span><b>' + esc(fmtVal(r.value)) + '</b></div>' +
      '<div class="kv"><span>القيمة الأصلية</span><b>' + esc(fmtVal(r.base_value)) + '</b></div>' +
      '<div class="kv"><span>الحالة</span><span>' + statusBadge(r) + ' ' + stateBadge(r) + '</span></div>' +
      '<div class="kv"><span>الصلاحية</span><b>' + esc(lc.valid_from || '—') + ' ← ' + esc(lc.valid_to || '—') + '</b></div>' +
      '<div class="kv"><span>المصدر / الثقة / آخر مراجعة</span><b>' + esc(r.source_type || '—') + ' · ' + esc(r.confidence != null ? Math.round(r.confidence * 100) + '%' : '—') + ' · ' + esc(r.last_reviewed || '—') + '</b></div>' +
      (bf.source_ref ? '<div class="kv"><span>مرجع داخلي (أدمن فقط)</span><b class="muted small">' + esc(JSON.stringify(bf.source_ref)) + '</b></div>' : '') +
      (related ? '<h3>تعارضات مرتبطة</h3>' + related : '') +
      '<h3>تعديل القيمة</h3>' +
      '<div class="field"><label for="kfValue">القيمة الجديدة' + (r.kind === 'price' ? ' (جنيه شامل الضريبة)' : '') + '</label>' + valueInput + '</div>' +
      '<div class="field"><label for="kfWhy">سبب التعديل' + (needsWhy ? ' (مطلوب — اكتب مصدر الرقم الصحيح)' : '') + '</label><input id="kfWhy" type="text" placeholder="مثال: مؤكد من BSS اليوم"></div>' +
      '<div class="grid cols3"><div class="field"><label for="kfFrom">صلاحية من</label><input id="kfFrom" type="date" value="' + esc(lc.valid_from || '') + '"></div>' +
      '<div class="field"><label for="kfTo">صلاحية حتى</label><input id="kfTo" type="date" value="' + esc(lc.valid_to || '') + '"></div>' +
      '<div class="field"><label for="kfMode">الحفظ كـ</label><select id="kfMode"><option value="publish">نشر فورًا</option><option value="draft">مسودة (مراجعة لاحقًا)</option></select></div></div>' +
      '<div class="actions"><button class="btn sm" id="kfSave">حفظ التعديل</button>' +
      '<button class="btn secondary sm" id="kfValidity">حفظ الصلاحية فقط</button>' +
      '<button class="btn danger sm" id="kfArchive">أرشفة الحقيقة</button></div>' +
      '<h3>حالة الاعتماد</h3><div class="actions">' + transBtns +
      '<button class="btn sm" id="kfPublishDirect">نشر مباشر (بسبب)</button></div>' +
      '<p class="muted small">الانتقالات المسموحة بس هي اللي بتظهر. النشر المباشر بيعدي خط الاعتماد وبيتسجل في سجل التدقيق.</p>' +
      (siblings ? '<h3>حقائق نفس العنصر</h3>' + siblings : '') +
      '<h3>سجل النسخ</h3>' + timeline +
      '<div class="actions"><button class="btn ghost" id="kfClose">إغلاق</button></div>'
    );
    function key0(dd) { return dd.fact ? dd.fact.fact_key : ''; }
    function afterOk(msg) {
      toast(msg);
      refreshData(function () { loadCounts(); loadFacts(); openFact(r.fact_key); });
    }
    function post(body, msg) {
      kbPost(body).then(function (out) {
        if (!out.ok) { toast((out.j && out.j.error) || 'تعذر تنفيذ العملية'); return; }
        afterOk(msg);
      }).catch(function () { toast('تعذر تنفيذ العملية (اتصال)'); });
    }
    $('#kfClose').onclick = function () { U().closeModal(); };
    $('#kfSave').onclick = function () {
      var v = $('#kfValue').value;
      var body = { op: 'set-fact', fact_key: r.fact_key, why: $('#kfWhy').value.trim(), mode: $('#kfMode').value };
      if (isJson) {
        try { body.value = JSON.parse(v); } catch (e) { toast('الـ JSON غير صالح — راجع الصياغة وحاول تاني'); return; }
      } else body.value = v;
      var vf = $('#kfFrom').value, vt = $('#kfTo').value;
      if (vf) body.valid_from = vf;
      if (vt) body.valid_to = vt;
      post(body, 'اتحفظ التعديل ✅');
    };
    $('#kfValidity').onclick = function () {
      post({ op: 'set-validity', fact_key: r.fact_key, valid_from: $('#kfFrom').value || null, valid_to: $('#kfTo').value || null, why: $('#kfWhy').value.trim() }, 'اتحفظت الصلاحية ✅');
    };
    $('#kfArchive').onclick = function () {
      U().confirmModal('أرشفة الحقيقة دي هتخفيها من العرض الحالي للموظفين والمساعد، والسجل بيتحفظ وتقدر ترجعها. أكمل؟', { title: 'أرشفة حقيقة', danger: true, okLabel: 'أرشفة' }).then(function (ok) {
        if (ok) post({ op: 'archive', fact_key: r.fact_key, why: $('#kfWhy').value.trim() }, 'اتأرشفت الحقيقة');
      });
    };
    $all('[data-kftrans]').forEach(function (b) {
      b.onclick = function () { post({ op: 'transition', fact_key: r.fact_key, to_status: b.dataset.kftrans, why: $('#kfWhy').value.trim() }, 'اتغيرت الحالة ✅'); };
    });
    $('#kfPublishDirect').onclick = function () {
      post({ op: 'transition', fact_key: r.fact_key, to_status: 'Published', publish_direct: true, why: $('#kfWhy').value.trim() }, 'اتنشرت مباشرة ✅');
    };
    $all('[data-kfrestore]').forEach(function (b) {
      b.onclick = function () {
        var parts = b.dataset.kfrestore.split(':');
        post({ op: 'restore', fact_key: r.fact_key, source: parts[0], history_index: Number(parts[1]), why: $('#kfWhy').value.trim() }, 'استرجعت النسخة ✅');
      };
    });
    $all('[data-kbsib]').forEach(function (b) { b.onclick = function () { openFact(b.dataset.kbsib); }; });
    $all('[data-kbconf]').forEach(function (b) { b.onclick = function () { openResolve(b.dataset.kbconf); }; });
  }

  /* ---------------- Add ---------------- */
  function openAdd(kind) {
    var systems = (S.state.K.systems || []).map(function (s) { return '<option value="' + esc(s.id) + '">' + esc(s.name_ar) + '</option>'; }).join('');
    var divisions = (S.state.K.divisions || []).map(function (dv) { return '<option value="' + esc(dv.id) + '">' + esc(dv.name_ar) + '</option>'; }).join('');
    var body = '';
    if (kind === 'package') {
      body = '<div class="field"><label for="kaSys">النظام</label><select id="kaSys">' + systems + '</select></div>' +
        '<div class="field"><label for="kaName">اسم الباقة</label><input id="kaName" type="text"></div>' +
        '<div class="field"><label for="kaPrice">السعر شامل الضريبة (جنيه)</label><input id="kaPrice" type="text" inputmode="decimal"></div>' +
        '<div class="field"><label for="kaQuota">السعة (جيجا) — اختياري</label><input id="kaQuota" type="text" inputmode="decimal"></div>';
    } else if (kind === 'system') {
      body = '<div class="field"><label for="kaDiv">القسم</label><select id="kaDiv">' + divisions + '</select></div>' +
        '<div class="field"><label for="kaName">اسم النظام</label><input id="kaName" type="text"></div>' +
        '<div class="field"><label for="kaDesc">الوصف</label><textarea id="kaDesc" rows="3"></textarea></div>';
    } else if (kind === 'code') {
      body = '<div class="field"><label for="kaSys">النظام</label><select id="kaSys">' + systems + '</select></div>' +
        '<div class="field"><label for="kaSvc">الخدمة</label><input id="kaSvc" type="text"></div>' +
        '<div class="field"><label for="kaCode">الكود</label><input id="kaCode" type="text" dir="ltr" placeholder="*550#"></div>';
    } else if (kind === 'fee') {
      body = '<div class="field"><label for="kaSys">النظام</label><select id="kaSys">' + systems + '</select></div>' +
        '<div class="field"><label for="kaName">اسم الرسم</label><input id="kaName" type="text"></div>' +
        '<div class="field"><label for="kaAmt">القيمة شاملة الضريبة (جنيه)</label><input id="kaAmt" type="text" inputmode="decimal"></div>';
    } else {
      body = '<div class="field"><label for="kaSys">النظام</label><select id="kaSys">' + systems + '</select></div>' +
        '<div class="field"><label for="kaName">عنوان الإجراء</label><input id="kaName" type="text"></div>' +
        '<div class="field"><label for="kaDocs">الأوراق المطلوبة (كل ورقة في سطر)</label><textarea id="kaDocs" rows="4"></textarea></div>';
    }
    U().openModal('<h2>➕ إضافة ' + ({ package: 'باقة', system: 'نظام', code: 'كود', fee: 'رسم', procedure: 'إجراء' }[kind]) + '</h2>' + body +
      '<div class="field"><label for="kaWhy">السبب / المصدر</label><input id="kaWhy" type="text" placeholder="مثال: عرض جديد من الشركة"></div>' +
      '<div class="grid cols3"><div class="field"><label for="kaFrom">صلاحية من</label><input id="kaFrom" type="date"></div>' +
      '<div class="field"><label for="kaTo">صلاحية حتى</label><input id="kaTo" type="date"></div>' +
      '<div class="field"><label for="kaPub">النشر</label><select id="kaPub"><option value="">مسودة (مراجعة لاحقًا)</option><option value="1">نشر مباشر (بسبب)</option></select></div></div>' +
      '<div class="actions"><button class="btn ghost" id="kaCancel">إلغاء</button><button class="btn" id="kaSave">إضافة</button></div>');
    $('#kaCancel').onclick = function () { U().closeModal(); };
    $('#kaSave').onclick = function () {
      var b = { why: $('#kaWhy').value.trim(), publish: !!$('#kaPub').value, valid_from: $('#kaFrom').value || null, valid_to: $('#kaTo').value || null };
      if (kind === 'package') {
        b.op = 'add-package'; b.system_id = $('#kaSys').value;
        b.package = { name: $('#kaName').value.trim(), price_incl: $('#kaPrice').value, period: 'monthly' };
        if ($('#kaQuota').value) b.package.quota_total_gb = $('#kaQuota').value;
      } else if (kind === 'system') {
        b.op = 'add-system';
        b.system = { name_ar: $('#kaName').value.trim(), division: $('#kaDiv').value, description: $('#kaDesc').value.trim() };
      } else if (kind === 'code') {
        b.op = 'add-fact'; b.kind = 'code'; b.system_id = $('#kaSys').value;
        b.value = { service: $('#kaSvc').value.trim(), code: $('#kaCode').value.trim() };
      } else if (kind === 'fee') {
        b.op = 'add-fact'; b.kind = 'fee'; b.system_id = $('#kaSys').value;
        b.value = { name: $('#kaName').value.trim(), amount_incl: $('#kaAmt').value };
      } else {
        b.op = 'add-fact'; b.kind = 'procedure'; b.system_id = $('#kaSys').value;
        b.value = { title: $('#kaName').value.trim(), documents: $('#kaDocs').value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean) };
      }
      kbPost(b).then(function (out) {
        if (!out.ok) { toast((out.j && out.j.error) || 'تعذرت الإضافة'); return; }
        toast(out.j.status === 'Published' ? 'اتضافت واتنشرت ✅' : 'اتضافت كمسودة — راجعها من قائمة المراجعة');
        U().closeModal();
        refreshData(function () { loadCounts(); loadFacts(); });
      }).catch(function () { toast('تعذرت الإضافة (اتصال)'); });
    };
  }

  /* ---------------- Conflicts worklist ---------------- */
  var confEl = null;
  function conflictValuesHtml(c) {
    var v = c.values || {};
    var parts = [];
    if (c.group === 'gold-staff') {
      parts.push('<div class="kv"><span>حقل الباقة (جدول الأسعار)</span><b>' + esc(fmtVal(v.package_field)) + ' ج</b></div>');
      parts.push('<div class="kv"><span>خلية جدول الموظفين</span><b>' + esc(fmtVal(v.matrix_cell)) + ' ج</b></div>');
      parts.push('<div class="kv"><span>الفرق</span><b>' + esc(fmtVal(v.diff)) + ' ج</b></div>');
    } else if (c.id === 'conflict-10') {
      parts.push('<div class="kv"><span>الشامل المعروض</span><b>' + esc(fmtVal(v.shown_incl)) + ' ج</b></div>');
      parts.push('<div class="kv"><span>قبل الضريبة</span><b>' + esc(fmtVal(v.excl)) + ' ج</b></div>');
      parts.push('<div class="kv"><span>الشامل المحسوب ×1.14</span><b>' + esc(fmtVal(v.computed_incl)) + ' ج</b></div>');
    } else if (c.group === 'billing') {
      parts.push('<div class="kv"><span>المجموعة الحالية</span><b>' + esc(GROUP_AR[v.current_group] || v.current_group || '—') + '</b></div>');
      if (v.basis) parts.push('<div class="kv"><span>سبب الشك</span><b class="muted small">' + esc(v.basis) + '</b></div>');
    } else {
      Object.keys(v).slice(0, 6).forEach(function (k) {
        parts.push('<div class="kv"><span>' + esc(k) + '</span><b>' + esc(fmtVal(v[k])) + '</b></div>');
      });
    }
    return parts.join('');
  }
  function renderConflicts(el, ctx) {
    confEl = el;
    el.innerHTML = '<div class="card"><h2 class="h-sec">📌 قائمة حسم التعارضات</h2>' +
      '<p class="muted">كل تعارض بيانات مفتوح هنا: شوف القيمتين جنب بعض، اختار أو اكتب قيمة BSS الصحيحة مع الدليل، والنظام هيحدث الحقيقة ويقفل التعارض ويوقف التنبيه فورًا. الحسم بيتسجل باسمك ووقته ودليله في سجل التدقيق.</p>' +
      '<div class="actions"><button class="btn sm" data-cfstatus="open">المفتوحة</button><button class="btn secondary sm" data-cfstatus="resolved">المحسومة</button><button class="btn ghost sm" data-cfstatus="">الكل</button></div>' +
      '<div id="cfList"><p class="muted small">⏳ جارٍ تحميل التعارضات…</p></div></div>';
    $all('[data-cfstatus]', el).forEach(function (b) { b.onclick = function () { loadConflicts(b.dataset.cfstatus); }; });
    loadConflicts('open');
  }
  function loadConflicts(status) {
    var box = confEl && $('#cfList', confEl);
    if (!box) return;
    box.innerHTML = '<p class="muted small">⏳ جارٍ التحميل…</p>';
    kbGet('view=conflicts' + (status ? '&status=' + status : '')).then(function (out) {
      if (!out.ok) { box.innerHTML = '<p class="muted">تعذر تحميل التعارضات.</p>'; return; }
      box.innerHTML = (out.j.groups || []).map(function (g) {
        return '<h3>' + esc(g.label) + ' — مفتوح ' + esc(g.open) + ' · محسوم ' + esc(g.resolved) + '</h3>' +
          (g.items.length ? g.items.map(function (c) {
            var resolved = c.status === 'resolved';
            return '<div class="card" style="margin-bottom:10px"><div class="kv"><span><b>' + esc(c.topic) + '</b><br><span class="muted small">' + esc(c.detail) + '</span></span>' +
              '<span class="badge cf-status ' + (resolved ? 'green' : 'amber') + '">' + (resolved ? '✅ محسوم' : '⏳ قيد التأكيد') + '</span></div>' + conflictValuesHtml(c) +
              (resolved
                ? '<p class="muted small">المعتمد: ' + esc(c.adopted || '') + '<br>' + esc(c.resolution || '') + '<br>حسمه: ' + esc(c.resolved_by || '') + ' · ' + esc(when(c.resolved_at)) + (c.evidence ? '<br>الدليل: ' + esc(c.evidence) : '') + '</p>' +
                  '<div class="actions"><button class="btn ghost sm" data-cfreopen="' + esc(c.id) + '">إعادة فتح</button></div>'
                : '<div class="actions"><button class="btn sm" data-cfresolve="' + esc(c.id) + '">حسم بقيمة BSS</button></div>') +
              '</div>';
          }).join('') : '<p class="muted small">لا توجد عناصر في العرض ده.</p>');
      }).join('');
      $all('[data-cfresolve]', box).forEach(function (b) { b.onclick = function () { openResolve(b.dataset.cfresolve); }; });
      $all('[data-cfreopen]', box).forEach(function (b) {
        b.onclick = function () {
          U().confirmModal('إعادة فتح التعارض هترجع التنبيهات للموظفين لحد ما يتحسم تاني. أكمل؟', { title: 'إعادة فتح تعارض', okLabel: 'إعادة فتح' }).then(function (ok) {
            if (!ok) return;
            kbPost({ op: 'reopen-conflict', conflict_id: b.dataset.cfreopen, why: 'إعادة فتح من قائمة التعارضات' }).then(function (o2) {
              if (!o2.ok) { toast((o2.j && o2.j.error) || 'تعذرت إعادة الفتح'); return; }
              toast('اتفتح التعارض تاني');
              refreshData(function () { loadConflicts('open'); });
            }).catch(function () { toast('تعذرت إعادة الفتح (اتصال)'); });
          });
        };
      });
    }).catch(function () { box.innerHTML = '<p class="muted">تعذر تحميل التعارضات (اتصال).</p>'; });
  }

  function openResolve(cid) {
    kbGet('view=conflicts').then(function (out) {
      if (!out.ok) { toast('تعذر تحميل التعارض'); return; }
      var c = null;
      (out.j.groups || []).forEach(function (g) { g.items.forEach(function (x) { if (x.id === cid) c = x; }); });
      if (!c) { toast('التعارض غير موجود'); return; }
      var choiceHtml = '';
      if (c.group === 'gold-staff') {
        choiceHtml = '<div class="field"><label>القيمة الصحيحة من BSS</label>' +
          '<label><input type="radio" name="cfMode" value="field"> حقل الباقة: ' + esc(fmtVal(c.values.package_field)) + ' ج</label><br>' +
          '<label><input type="radio" name="cfMode" value="matrix"> خلية الجدول: ' + esc(fmtVal(c.values.matrix_cell)) + ' ج</label><br>' +
          '<label><input type="radio" name="cfMode" value="custom"> قيمة تانية من BSS:</label> <input id="cfCustom" type="text" inputmode="decimal" placeholder="جنيه شامل الضريبة"></div>';
      } else if (c.id === 'conflict-10') {
        choiceHtml = '<div class="field"><label>السعر الشامل الصحيح من BSS</label>' +
          '<label><input type="radio" name="cfMode" value="computed"> المحسوب ×1.14: ' + esc(fmtVal(c.values.computed_incl)) + ' ج</label><br>' +
          '<label><input type="radio" name="cfMode" value="shown"> المعروض الحالي: ' + esc(fmtVal(c.values.shown_incl)) + ' ج</label><br>' +
          '<label><input type="radio" name="cfMode" value="custom"> قيمة تانية من BSS:</label> <input id="cfCustom" type="text" inputmode="decimal" placeholder="جنيه شامل الضريبة"></div>';
      } else if (c.group === 'billing') {
        choiceHtml = '<div class="field"><label for="cfGroup">مجموعة الفوترة الصحيحة من BSS</label><select id="cfGroup">' +
          Object.keys(GROUP_AR).map(function (g) { return '<option value="' + g + '">' + GROUP_AR[g] + '</option>'; }).join('') + '</select></div>';
      } else {
        choiceHtml = '<div class="field"><label for="cfAdopted">القيمة/الحقيقة المعتمدة من BSS</label><input id="cfAdopted" type="text"></div>' +
          '<div class="field"><label for="cfResolution">نص الحسم (بيظهر في سجل التعارض)</label><textarea id="cfResolution" rows="3"></textarea></div>';
      }
      U().openModal('<h2>حسم تعارض: ' + esc(c.topic) + '</h2><p class="muted">' + esc(c.detail) + '</p>' + conflictValuesHtml(c) + choiceHtml +
        '<div class="field"><label for="cfEvidence">الدليل (مطلوب) — مصدر الرقم الصحيح</label><textarea id="cfEvidence" rows="2" placeholder="مثال: شاشة BSS بتاريخ اليوم — سعر الموظفين 451.86"></textarea></div>' +
        '<div class="actions"><button class="btn ghost" id="cfCancel">إلغاء</button><button class="btn" id="cfSave">حسم التعارض</button></div>');
      $('#cfCancel').onclick = function () { U().closeModal(); };
      $('#cfSave').onclick = function () {
        var choice = {};
        if (c.group === 'gold-staff' || c.id === 'conflict-10') {
          var sel = document.querySelector('input[name="cfMode"]:checked');
          if (!sel) { toast('اختر القيمة الصحيحة الأول'); return; }
          choice.mode = sel.value;
          if (sel.value === 'custom') choice.value = $('#cfCustom').value;
        } else if (c.group === 'billing') {
          choice.group = $('#cfGroup').value;
        } else {
          choice.adopted = $('#cfAdopted').value.trim();
          choice.resolution = $('#cfResolution').value.trim();
        }
        kbPost({ op: 'resolve-conflict', conflict_id: cid, choice: choice, evidence: $('#cfEvidence').value.trim() }).then(function (o2) {
          if (!o2.ok) { toast((o2.j && o2.j.error) || 'تعذر الحسم'); return; }
          toast('اتحسم التعارض واتحدثت البيانات ✅');
          U().closeModal();
          refreshData(function () { if (confEl) loadConflicts('open'); loadCounts(); loadFacts(); });
        }).catch(function () { toast('تعذر الحسم (اتصال)'); });
      };
    }).catch(function () { toast('تعذر تحميل التعارض (اتصال)'); });
  }

  /* ---------------- Unified review queue ---------------- */
  var queueEl = null;
  function renderQueue(el, ctx) {
    queueEl = el;
    el.innerHTML = '<div class="card"><h2 class="h-sec">📥 قائمة المراجعة الموحدة</h2>' +
      '<p class="muted">كل اللي محتاج قرارك في مكان واحد: حقائق مستخرجة من المستندات، فروقات أسعار te.eg، ومسودات حقائق لسه ما اتنشرتش. مفيش حاجة بتتنشر تلقائيًا — الحقائق منخفضة الثقة لازم تعدّلها قبل الاعتماد.</p>' +
      '<div id="rqBox"><p class="muted small">⏳ جارٍ تحميل قائمة المراجعة…</p></div></div>';
    loadQueue(ctx);
  }
  function loadQueue(ctx) {
    var box = queueEl && $('#rqBox', queueEl);
    if (!box) return;
    kbGet('view=review-queue').then(function (out) {
      if (!out.ok) { box.innerHTML = '<p class="muted">تعذر تحميل قائمة المراجعة.</p>'; return; }
      var j = out.j, c = j.counts || {};
      var h = '<div class="grid cols3">' +
        '<div><div class="muted small">مستندات بانتظار المراجعة</div><div class="statnum">' + esc(c.docs_pending) + '</div></div>' +
        '<div><div class="muted small">فروقات te.eg</div><div class="statnum">' + esc(c.teeg) + '</div></div>' +
        '<div><div class="muted small">مسودات حقائق</div><div class="statnum">' + esc(c.drafts) + '</div></div></div>';
      h += '<h3>📄 حقائق مستخرجة من المستندات (' + esc(c.docs_pending) + ')</h3>';
      if (j.docs && j.docs.pending && j.docs.pending.length) {
        h += j.docs.pending.slice(0, 10).map(function (cand) {
          return '<div class="kv"><span><b>' + esc(cand.fact_key || cand.id) + '</b><br><span class="muted small">' +
            esc(fmtVal(cand.value)) + ' · ثقة ' + esc(cand.confidence != null ? Math.round(cand.confidence * 100) + '%' : '—') +
            (cand.confidence != null && cand.confidence < 0.75 ? ' · ⚠️ منخفضة — عدّل قبل الاعتماد' : '') + '</span></span></div>';
        }).join('') + '<div class="actions"><button class="btn secondary sm" id="rqDocs">فتح مراجعة المستندات للاعتماد/الرفض</button></div>';
      } else h += '<p class="muted small">لا توجد حقائق مستخرجة بانتظار المراجعة.</p>';
      h += '<h3>🌐 فروقات أسعار te.eg (' + esc(c.teeg) + ')</h3>';
      if (j.teeg && j.teeg.length) {
        h += j.teeg.map(function (d) {
          return '<div class="kv"><span><b>' + esc(d.name) + '</b> <span class="muted small">' + esc(d.system_name) + '</span><br><span class="muted small">عندنا ' + esc(S.fmtMoney(d.ours)) + ' ج — الرسمي ' + esc(S.fmtMoney(d.official_incl)) + ' ج شامل الضريبة (فحص ' + esc(d.checked || '') + ')</span></span>' +
            '<span><button class="btn sm" data-rqaccept="' + esc(d.pkg_id) + '">اعتماد الرسمي</button> <button class="btn ghost sm" data-rqdismiss="' + esc(d.pkg_id) + '">تجاهل الفحص ده</button></span></div>';
        }).join('');
      } else h += '<p class="muted small">لا توجد فروقات te.eg مفتوحة.</p>';
      h += '<h3>📝 مسودات حقائق (' + esc(c.drafts) + ')</h3>';
      if (j.drafts && j.drafts.length) {
        h += j.drafts.map(function (d) {
          return '<div class="kv"><span><b>' + esc(d.entity_name || d.fact_key) + '</b> ' + statusBadge(d) + '<br><span class="muted small">' + esc(d.fact_key) + ' · ' + esc(fmtVal(d.value)) + '</span></span>' +
            '<span><button class="btn sm" data-rqpub="' + esc(d.fact_key) + '">اعتماد ونشر</button> <button class="btn danger sm" data-rqrej="' + esc(d.fact_key) + '">رفض</button> <button class="btn ghost sm" data-rqopen="' + esc(d.fact_key) + '">تفاصيل</button></span></div>';
        }).join('');
      } else h += '<p class="muted small">لا توجد مسودات بانتظار النشر.</p>';
      box.innerHTML = h;
      var db = $('#rqDocs', box);
      if (db && ctx && ctx.goDocs) db.onclick = function () { ctx.goDocs(); };
      $all('[data-rqaccept]', box).forEach(function (b) {
        b.onclick = function () {
          kbPost({ op: 'teeg-accept', pkg_id: b.dataset.rqaccept }).then(function (o2) {
            if (!o2.ok) { toast((o2.j && o2.j.error) || 'تعذر الاعتماد'); return; }
            toast('اتعمد السعر الرسمي ✅');
            refreshData(function () { loadQueue(ctx); });
          }).catch(function () { toast('تعذر الاعتماد (اتصال)'); });
        };
      });
      $all('[data-rqdismiss]', box).forEach(function (b) {
        b.onclick = function () {
          kbPost({ op: 'teeg-dismiss', pkg_id: b.dataset.rqdismiss, why: 'تجاهل فرق te.eg الحالي من قائمة المراجعة' }).then(function (o2) {
            if (!o2.ok) { toast((o2.j && o2.j.error) || 'تعذر التجاهل'); return; }
            toast('اتجاهل فرق الفحص الحالي');
            loadQueue(ctx);
          }).catch(function () { toast('تعذر التجاهل (اتصال)'); });
        };
      });
      $all('[data-rqpub]', box).forEach(function (b) {
        b.onclick = function () {
          U().openModal('<h2>اعتماد ونشر مسودة</h2><div class="field"><label for="rqWhy">سبب الاعتماد (مطلوب)</label><input id="rqWhy" type="text" placeholder="مثال: راجعت الرقم من BSS"></div>' +
            '<div class="actions"><button class="btn ghost" id="rqCancel">إلغاء</button><button class="btn" id="rqOk">اعتماد ونشر</button></div>');
          $('#rqCancel').onclick = function () { U().closeModal(); };
          $('#rqOk').onclick = function () {
            kbPost({ op: 'review-draft', fact_key: b.dataset.rqpub, decision: 'publish', why: $('#rqWhy').value.trim() }).then(function (o2) {
              if (!o2.ok) { toast((o2.j && o2.j.error) || 'تعذر النشر'); return; }
              toast('اتنشرت المسودة ✅');
              U().closeModal();
              refreshData(function () { loadQueue(ctx); });
            }).catch(function () { toast('تعذر النشر (اتصال)'); });
          };
        };
      });
      $all('[data-rqrej]', box).forEach(function (b) {
        b.onclick = function () {
          U().confirmModal('رفض المسودة هيأرشفها (السجل بيتحفظ). أكمل؟', { title: 'رفض مسودة', danger: true, okLabel: 'رفض' }).then(function (ok) {
            if (!ok) return;
            kbPost({ op: 'review-draft', fact_key: b.dataset.rqrej, decision: 'reject', why: 'رفض من قائمة المراجعة' }).then(function (o2) {
              if (!o2.ok) { toast((o2.j && o2.j.error) || 'تعذر الرفض'); return; }
              toast('اترفضت المسودة');
              refreshData(function () { loadQueue(ctx); });
            }).catch(function () { toast('تعذر الرفض (اتصال)'); });
          });
        };
      });
      $all('[data-rqopen]', box).forEach(function (b) { b.onclick = function () { openFact(b.dataset.rqopen); }; });
    }).catch(function () { box.innerHTML = '<p class="muted">تعذر تحميل قائمة المراجعة (اتصال).</p>'; });
  }

  /* ---------------- Audit viewer ---------------- */
  var AUDIT_LABELS = {
    login: 'تسجيل دخول أدمن', login_lockout: 'قفل محاولات دخول', price_accept: 'اعتماد سعر رسمي',
    fact_override_set: 'تعديل حقيقة', fact_override_archive: 'أرشفة حقيقة', fact_transition: 'تغيير حالة اعتماد',
    fact_restore: 'استعادة نسخة', fact_publish_direct: 'نشر مباشر', fact_validity: 'تحديد صلاحية', fact_expire: 'انتهاء صلاحية تلقائي',
    conflict_resolve: 'حسم تعارض', conflict_reopen: 'إعادة فتح تعارض', teeg_dismiss: 'تجاهل فرق te.eg',
    kb_migrate: 'ترحيل تعديلات', doc_fact_publish: 'اعتماد حقيقة مستخرجة', doc_review_reject: 'رفض مرشح استخراج',
    text_override_set: 'تعديل نص', num_override_set: 'تعديل رقم', form_upload: 'رفع نموذج', form_delete: 'حذف نموذج'
  };
  var auditEl = null;
  function renderAudit(el, ctx) {
    auditEl = el;
    el.innerHTML = '<div class="card"><h2 class="h-sec">🛡️ سجل التدقيق</h2>' +
      '<p class="muted">كل إجراء أدمن متسجل: مين، إمتى، إيه اتغير من كام لكام، وليه. صفّي حسب الحقيقة أو الإجراء أو التاريخ، وصدّر JSON أو CSV.</p>' +
      '<div class="grid cols3">' +
      '<div class="field"><label for="auAction">الإجراء</label><select id="auAction"><option value="">الكل</option></select></div>' +
      '<div class="field"><label for="auFact">الحقيقة (جزء من المفتاح)</label><input id="auFact" type="search" placeholder="pkg:gold-home-600"></div>' +
      '<div class="field"><label for="auQ">بحث حر</label><input id="auQ" type="search"></div>' +
      '<div class="field"><label for="auFrom">من تاريخ</label><input id="auFrom" type="date"></div>' +
      '<div class="field"><label for="auTo">إلى تاريخ</label><input id="auTo" type="date"></div>' +
      '</div><div class="actions"><button class="btn sm" id="auSearch">بحث</button>' +
      '<button class="btn secondary sm" id="auCsv">تصدير CSV</button><button class="btn secondary sm" id="auJson">تصدير JSON</button></div>' +
      '<div id="auList"><p class="muted small">⏳ جارٍ تحميل سجل التدقيق…</p></div></div>';
    function qs(extra) {
      var p = ['limit=200'];
      var a = $('#auAction', el).value; if (a) p.push('action=' + encodeURIComponent(a));
      var f = $('#auFact', el).value.trim(); if (f) p.push('fact=' + encodeURIComponent(f));
      var q = $('#auQ', el).value.trim(); if (q) p.push('q=' + encodeURIComponent(q));
      var fr = $('#auFrom', el).value; if (fr) p.push('from=' + fr);
      var to = $('#auTo', el).value; if (to) p.push('to=' + to);
      if (extra) p.push(extra);
      return p.join('&');
    }
    function load() {
      var box = $('#auList', el);
      box.innerHTML = '<p class="muted small">⏳ جارٍ التحميل…</p>';
      api('api/audit?' + qs()).then(function (out) {
        if (!out.ok) { box.innerHTML = '<p class="muted">تعذر تحميل سجل التدقيق.</p>'; return; }
        var sel = $('#auAction', el);
        if (sel.options.length <= 1 && out.j.actions) {
          Object.keys(out.j.actions).forEach(function (a) {
            var o = document.createElement('option'); o.value = a; o.textContent = (AUDIT_LABELS[a] || a) + ' (' + out.j.actions[a] + ')'; sel.appendChild(o);
          });
        }
        var entries = out.j.entries || [];
        box.innerHTML = '<p class="muted small">إجمالي المطابق: ' + esc(out.j.total) + ' · المحتفظ به: ' + esc(out.j.retained) + ' · التخزين: ' + esc(out.j.backend) + '</p>' +
          (entries.length ? entries.map(function (e) {
            return '<div class="kv"><span><b>' + esc(AUDIT_LABELS[e.action] || e.action) + '</b> <span class="muted small">' + esc(e.actor || '') + ' · ' + esc(when(e.at)) + '</span><br>' +
              '<span class="muted small">' + esc(e.target || '') +
              (e.old != null || e.new != null ? '<br>' + esc(fmtVal(e.old)) + ' ← ' + esc(fmtVal(e.new)) : '') +
              (e.why ? '<br>السبب: ' + esc(e.why) : '') + (e.fact_key ? '<br>' + esc(e.fact_key) : '') + '</span></span></div>';
          }).join('') : '<p class="muted">لا توجد إدخالات مطابقة.</p>');
      }).catch(function () { box.innerHTML = '<p class="muted">تعذر تحميل سجل التدقيق (اتصال).</p>'; });
    }
    $('#auSearch', el).onclick = load;
    $('#auCsv', el).onclick = function () {
      fetch('api/audit?' + qs('format=csv'), { headers: headers() }).then(function (r) { return r.blob(); }).then(function (b) {
        var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'we-audit-log.csv';
        document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 400);
      }).catch(function () { toast('تعذر التصدير'); });
    };
    $('#auJson', el).onclick = function () {
      api('api/audit?' + qs()).then(function (out) {
        var b = new Blob([JSON.stringify(out.j.entries || [], null, 2)], { type: 'application/json' });
        var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'we-audit-log.json';
        document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 400);
      }).catch(function () { toast('تعذر التصدير'); });
    };
    load();
  }

  /* ---------------- Phase 7: Data Health Center ---------------- */
  var healthEl = null, healthCtx = null, healthData = null;
  var SEV_AR = { high: 'عالية', medium: 'متوسطة', low: 'منخفضة' };
  var SCOPE_AR = { price: 'سعر', staff: 'أسعار موظفين', code: 'كود', billing: 'فوترة', term: 'شرط/سعة', installment: 'تقسيط' };
  function sevBadge(sev) {
    var cls = sev === 'high' ? 'red' : (sev === 'medium' ? 'amber' : 'green');
    return '<span class="badge ' + cls + '">' + esc(SEV_AR[sev] || sev) + '</span>';
  }
  function goSection(key) { if (healthCtx && healthCtx.goSection) healthCtx.goSection(key); }
  function jumpToIssue(issue) {
    var j = issue.jump || {};
    if (j.section === 'kbm') {
      kbState.flag = j.flag || ''; kbState.offset = 0; kbState.q = '';
      goSection('kbm');
      if (kbEl) {
        var sel = $('#kbmFlag', kbEl); if (sel) sel.value = kbState.flag;
        var q = $('#kbmQ', kbEl); if (q) q.value = '';
        loadFacts();
      }
      return;
    }
    goSection(j.section || 'kbm');
  }
  function jumpToPkgSearch(name) {
    kbState.q = name || ''; kbState.flag = ''; kbState.offset = 0;
    goSection('kbm');
    if (kbEl) {
      var q = $('#kbmQ', kbEl); if (q) q.value = kbState.q;
      var sel = $('#kbmFlag', kbEl); if (sel) sel.value = '';
      loadFacts();
    }
  }
  function renderHealth(el, ctx) {
    healthEl = el; healthCtx = ctx;
    el.innerHTML = '<div class="card"><h2 class="h-sec">🏥 مركز صحة البيانات</h2>' +
      '<p class="muted">صورة حية من مخزن الحقائق: حالات الاعتماد، الباقات الناقصة، الحقائق القديمة والمنتهية، التعارضات بعمرها وخطورتها، وفروقات te.eg والمستندات المنتظرة. درجة الصحة متوسط مكونات معروضة كلها بعدّاداتها — مفيش رقم مخفي. كل مشكلة ليها زر بيوديك لمكان حلها في إدارة المعرفة.</p>' +
      '<div class="actions"><label class="muted small" for="hlStale">القدم بعد (يوم)</label><select id="hlStale"><option value="30">30</option><option value="90">90</option><option value="180" selected>180</option><option value="365">365</option></select>' +
      '<button class="btn sm" id="hlReload">تحديث</button>' +
      '<button class="btn secondary sm" id="hlJson">تصدير JSON</button>' +
      '<button class="btn secondary sm" id="hlCsv">تصدير CSV</button></div>' +
      '<div id="hlBox"><p class="muted small" role="status">⏳ جارٍ حساب صحة البيانات…</p></div></div>';
    $('#hlReload', el).onclick = loadHealth;
    $('#hlStale', el).addEventListener('change', loadHealth);
    $('#hlJson', el).onclick = function () { exportHealth('json'); };
    $('#hlCsv', el).onclick = function () { exportHealth('csv'); };
    loadHealth();
  }
  function exportHealth(format) {
    var sd = $('#hlStale', healthEl) ? $('#hlStale', healthEl).value : '180';
    fetch('api/health?view=export&format=' + format + '&stale_days=' + sd, { headers: headers() }).then(function (r) {
      if (!r.ok) throw new Error('export');
      return r.blob();
    }).then(function (b) {
      var a = document.createElement('a'); a.href = URL.createObjectURL(b);
      a.download = 'we-data-health-' + (healthData ? healthData.today : '') + '.' + format;
      document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 400);
      toast('اتصدّر تقرير صحة البيانات ✅');
    }).catch(function () { toast('تعذر التصدير'); });
  }
  function loadHealth() {
    var box = healthEl && $('#hlBox', healthEl);
    if (!box) return;
    /* D10: async states are announced — loading is a status, load
       failures are alerts, and the loaded score block is a status */
    box.innerHTML = '<p class="muted small" role="status">⏳ جارٍ الحساب…</p>';
    var sd = $('#hlStale', healthEl) ? $('#hlStale', healthEl).value : '180';
    api('api/health?view=summary&stale_days=' + sd).then(function (out) {
      if (!out.ok) { box.innerHTML = '<p class="muted" role="alert">تعذر تحميل صحة البيانات.</p>'; return; }
      healthData = out.j.health;
      box.innerHTML = healthHtml(healthData);
      bindHealth(box);
    }).catch(function () { box.innerHTML = '<p class="muted" role="alert">تعذر تحميل صحة البيانات (اتصال).</p>'; });
  }
  function compBar(c) {
    var p = c.percent == null ? 0 : c.percent;
    return '<div class="hl-comp"><div class="kv"><span><b>' + esc(c.label) + '</b> <span class="muted small">' + esc(c.numerator) + ' / ' + esc(c.denominator) + '</span></span><b>' + (c.percent == null ? '—' : esc(c.percent) + '%') + '</b></div>' +
      '<div class="hl-bar" role="img" aria-label="' + esc(c.label) + ' ' + esc(c.percent == null ? '' : c.percent + '%') + '"><i style="width:' + esc(p) + '%"></i></div></div>';
  }
  function pkgListHtml(title, list, kind) {
    if (!list.length) return '<h3>' + esc(title) + ' (0)</h3><p class="muted small">لا يوجد — كله مسجل ✅</p>';
    var shown = list.slice(0, 20);
    return '<h3>' + esc(title) + ' (' + esc(list.length) + ')</h3>' + shown.map(function (x) {
      var gap = x.price_gap === 'none' ? ' <span class="badge red">بلا أي سعر</span>' : (x.price_gap === 'excl_only' ? ' <span class="badge amber">قبل الضريبة فقط</span>' : '');
      return '<div class="kv"><span><b>' + esc(x.name) + '</b>' + gap + '<br><span class="muted small">' + esc(x.system_name) + ' · ' + esc(x.pkg_id) + '</span></span>' +
        '<button class="btn ghost sm" data-hlpkg="' + esc(x.pkg_id) + '" data-hlgap="' + esc(x.price_gap || '') + '" data-hlname="' + esc(x.name) + '">معالجة</button></div>';
    }).join('') + (list.length > shown.length ? '<p class="muted small">…و' + esc(list.length - shown.length) + ' كمان — التصدير فيه القائمة الكاملة.</p>' : '');
  }
  function healthHtml(h) {
    var f = h.facts, p = h.packages, c = h.conflicts, q = h.queue, fb = h.feedback || {};
    var scoreCls = h.score == null ? '' : (h.score >= 85 ? 'green' : (h.score >= 60 ? 'amber' : 'red'));
    /* D10: the score carries a text band next to the number (never
       color/number alone) and scoreCls is actually applied */
    var scoreBand = h.score == null ? '' : (h.score >= 85 ? 'جيد' : (h.score >= 60 ? 'يحتاج شغل' : 'ضعيف'));
    var out = '<div class="hl-score" role="status"><div><div class="muted small">درجة صحة البيانات</div><div class="statnum hl-score-num' + (scoreCls ? ' ' + scoreCls : '') + '">' + (h.score == null ? '—' : esc(h.score)) + '</div>' +
      (scoreBand ? '<div class="hl-score-band ' + scoreCls + '">' + scoreBand + '</div>' : '') +
      '<div class="muted small">متوسط ' + esc(h.components.length) + ' مكونات — كل مكون بعدّاداته تحت</div></div>' +
      '<div class="muted small">اتحسبت: ' + esc(when(h.generated_at)) + '<br>إصدار المعرفة: ' + esc(h.kb_version || '—') + '<br>اليوم (القاهرة): ' + esc(h.today) + '</div></div>' +
      h.components.map(compBar).join('') +
      '<h3 style="margin-top:16px">المشاكل المفتوحة — اضغط للمعالجة في مكانها</h3>' +
      (h.issues.length ? h.issues.map(function (i, ix) {
        return '<div class="kv"><span>' + sevBadge(i.severity) + ' <b>' + esc(i.label) + '</b> — ' + esc(i.count) + '</span><button class="btn ghost sm" data-hlissue="' + esc(ix) + '">معالجة</button></div>';
      }).join('') : '<p class="muted">مفيش مشاكل مفتوحة 🎉</p>') +
      '<h3 style="margin-top:16px">الحقائق (' + esc(f.total) + ')</h3><div class="grid cols3">' +
      Object.keys(STATUS_AR).map(function (s) { return '<div><div class="muted small">' + esc(STATUS_AR[s]) + '</div><div class="statnum">' + esc((f.by_status || {})[s] || 0) + '</div></div>'; }).join('') +
      '</div><div class="grid cols3">' +
      '<div><div class="muted small">سارية</div><div class="statnum">' + esc((f.by_state || {}).current || 0) + '</div></div>' +
      '<div><div class="muted small">منتهية</div><div class="statnum">' + esc((f.by_state || {}).expired || 0) + '</div></div>' +
      '<div><div class="muted small">مستقبلية</div><div class="statnum">' + esc((f.by_state || {}).future || 0) + '</div></div>' +
      '<div><div class="muted small">غير منشورة</div><div class="statnum">' + esc((f.by_state || {}).withdrawn || 0) + '</div></div>' +
      '<div><div class="muted small">قديمة (&gt;' + esc(h.stale_days) + ' يوم)</div><div class="statnum">' + esc(f.stale) + '</div></div>' +
      '<div><div class="muted small">منخفضة الثقة</div><div class="statnum">' + esc(f.low_confidence) + '</div></div>' +
      '<div><div class="muted small">معدّلة من الأدمن</div><div class="statnum">' + esc(f.overridden) + '</div></div>' +
      '<div><div class="muted small">متعارضة</div><div class="statnum">' + esc(f.conflicted) + '</div></div>' +
      '<div><div class="muted small">تنتهي خلال 30 يوم</div><div class="statnum">' + esc((f.expiring_30 || []).length) + '</div></div></div>' +
      ((f.expiring_30 || []).length ? '<h3>قربت تنتهي</h3>' + f.expiring_30.slice(0, 10).map(function (x) {
        return '<div class="kv"><span><b>' + esc(x.entity_name) + '</b> <span class="muted small">' + esc(x.system_name) + ' · تنتهي ' + esc(x.valid_to) + ' (باقي ' + esc(x.days_left) + ' يوم)</span></span><button class="btn ghost sm" data-hlfact="' + esc(x.fact_key) + '">فتح الحقيقة</button></div>';
      }).join('') : '') +
      '<h3 style="margin-top:16px">الباقات (' + esc(p.total) + ') — بسعر مسجل ' + esc(p.priced) + ' · بسعر شامل ' + esc(p.priced_incl) + '</h3>' +
      pkgListHtml('باقات بدون سعر شامل الضريبة (بلا أي سعر: ' + esc(p.missing_price_no_fact) + ' · قبل الضريبة فقط: ' + esc(p.missing_price_excl_only) + ')', p.missing_price, 'price') +
      pkgListHtml('باقات بيانات بدون سعة مسجلة', p.missing_quota, 'quota') +
      pkgListHtml('باقات إنترنت بدون سرعة مسجلة', p.missing_speed, 'speed') +
      pkgListHtml('باقات موبايل/إضافات بدون كود مسجل', p.missing_code, 'code') +
      '<h3 style="margin-top:16px">التعارضات — مفتوح ' + esc(c.open) + ' · محسوم ' + esc(c.resolved) + ' من ' + esc(c.total) + '</h3>' +
      '<div class="grid cols3">' +
      '<div><div class="muted small">عالية الخطورة</div><div class="statnum">' + esc((c.by_severity || {}).high || 0) + '</div></div>' +
      '<div><div class="muted small">متوسطة الخطورة</div><div class="statnum">' + esc((c.by_severity || {}).medium || 0) + '</div></div>' +
      '<div><div class="muted small">أقدم من 30 يوم</div><div class="statnum">' + esc((c.by_age || {}).gt30 || 0) + '</div></div>' +
      '<div><div class="muted small">8–30 يوم</div><div class="statnum">' + esc((c.by_age || {}).d8_30 || 0) + '</div></div>' +
      '<div><div class="muted small">≤7 أيام</div><div class="statnum">' + esc((c.by_age || {}).le7 || 0) + '</div></div>' +
      '<div><div class="muted small">نطاق السعر/الكود/الموظفين</div><div class="statnum">' + esc(((c.by_scope || {}).price || 0) + ((c.by_scope || {}).staff || 0) + ((c.by_scope || {}).code || 0)) + '</div></div></div>' +
      (c.oldest_open.length ? '<h3>أقدم التعارضات المفتوحة</h3>' + c.oldest_open.map(function (x) {
        return '<div class="kv"><span>' + sevBadge(x.severity) + ' <b>' + esc(x.topic) + '</b> <span class="muted small">' + esc(SCOPE_AR[x.scope] || x.scope) + ' · عمره ' + esc(x.age_days == null ? '—' : x.age_days) + ' يوم</span></span><button class="btn ghost sm" data-hlconflict="' + esc(x.id) + '">حسم</button></div>';
      }).join('') : '') +
      '<h3 style="margin-top:16px">قوائم الانتظار</h3><div class="grid cols3">' +
      '<div><div class="muted small">مرشحات مستندات</div><div class="statnum">' + esc(q.docs_pending) + '</div></div>' +
      '<div><div class="muted small">منها منخفضة الثقة</div><div class="statnum">' + esc(q.docs_low_confidence) + '</div></div>' +
      '<div><div class="muted small">فروقات te.eg</div><div class="statnum">' + esc(q.teeg_pending) + '</div></div>' +
      '<div><div class="muted small">مسودات حقائق</div><div class="statnum">' + esc(q.drafts) + '</div></div>' +
      '<div><div class="muted small">الإجمالي المنتظر</div><div class="statnum">' + esc(q.total) + '</div></div></div>' +
      '<div class="actions"><button class="btn ghost sm" data-hlgo="queue">قائمة المراجعة</button><button class="btn ghost sm" data-hlgo="docs">المستندات</button></div>' +
      '<h3 style="margin-top:16px">أخطاء المساعد (آخر 7 أيام)</h3><div class="grid cols3">' +
      '<div><div class="muted small">بلاغات مفتوحة</div><div class="statnum">' + esc(fb.feedback_open || 0) + '</div></div>' +
      '<div><div class="muted small">امتناعات</div><div class="statnum">' + esc(fb.abstentions_7d || 0) + '</div></div>' +
      '<div><div class="muted small">امتناع محتمل الخطأ</div><div class="statnum">' + esc(fb.possible_false_abstentions_7d || 0) + '</div></div>' +
      '<div><div class="muted small">محاولات حقن</div><div class="statnum">' + esc(fb.injections_7d || 0) + '</div></div></div>' +
      '<div class="actions"><button class="btn ghost sm" data-hlgo="aifeedback">مركز أخطاء المساعد</button></div>' +
      '<h3 style="margin-top:16px">تعريفات القياس</h3>' +
      Object.keys(h.definitions || {}).map(function (k) { return '<p class="muted small"><b>' + esc(k) + ':</b> ' + esc(h.definitions[k]) + '</p>'; }).join('');
    return out;
  }
  function bindHealth(box) {
    $all('[data-hlissue]', box).forEach(function (b) { b.onclick = function () { jumpToIssue(healthData.issues[+b.dataset.hlissue]); }; });
    $all('[data-hlfact]', box).forEach(function (b) { b.onclick = function () { openFact(b.dataset.hlfact); }; });
    $all('[data-hlpkg]', box).forEach(function (b) {
      b.onclick = function () {
        if (b.dataset.hlgap === 'excl_only') openFact('pkg:' + b.dataset.hlpkg + ':price');
        else jumpToPkgSearch(b.dataset.hlname);
      };
    });
    $all('[data-hlconflict]', box).forEach(function (b) { b.onclick = function () { goSection('sources'); openResolve(b.dataset.hlconflict); }; });
    $all('[data-hlgo]', box).forEach(function (b) { b.onclick = function () { goSection(b.dataset.hlgo); }; });
  }

  /* ---------------- Phase 7: AI Error & Feedback Center ---------------- */
  var fbEl = null, fbCtx = null, fbState = { tab: 'list', status: '', cls: '', q: '' };
  var FB_CLASS_AR = { 'wrong-price': 'سعر غلط', 'wrong-category': 'فئة غلط', 'missing-info': 'معلومة ناقصة', 'bad-phrasing': 'صياغة وحشة', other: 'حاجة تانية' };
  var FB_STATUS_AR = { new: 'جديد', confirmed: 'عيب مؤكد', rejected: 'ليس عيبًا', resolved: 'اتحل' };
  function fbGet(qs) { return api('api/feedback?' + qs); }
  function fbPost(body) { return api('api/feedback', body); }
  var FB_LAYER_AR = { intent: 'الفهم (النية)', entity: 'الكيانات', retrieval: 'الاسترجاع', ranking_metric: 'الترتيب والمقياس', context: 'السياق', answer: 'الإجابة والصياغة', numeric_code: 'الأرقام والأكواد', abstention: 'الامتناع' };
  var FB_CHECK_AR = { intent: 'فهم النية', entity: 'الكيانات', category: 'الفئة', billing: 'نوع الدفع', grandfather: 'الأنظمة الموقوفة', retrieval: 'الاسترجاع', ranking: 'الترتيب', metric: 'المقياس', selection: 'الاختيار', selection_locked: 'قفل الاختيار', deterministic_lock: 'قفل الاختيار الحتمي', numeric: 'الأرقام', numeric_guard: 'حارس الأرقام', code: 'الأكواد', grounded: 'التأريض', answer: 'الإجابة', abstention: 'الامتناع', context: 'السياق' };
  var FB_EVIDENCE_AR = { bss_live: 'تأكيد من السيستم الحي', official_table: 'جدول رسمي', company_data: 'بيانات الشركة', employee_report: 'بلاغ موظف' };
  var FB_OP_AR = { activation: 'تفعيل', cancellation: 'إلغاء', renewal: 'تجديد', inquiry: 'استعلام', transfer: 'تحويل', modification: 'تعديل', migration: 'ترحيل', other: 'أخرى' };
  function fbLayerName(k) { return FB_LAYER_AR[k] || k || '—'; }
  function fbCheckName(n) {
    var key = String(n || '').toLowerCase();
    for (var k in FB_CHECK_AR) { if (key.indexOf(k) !== -1) return FB_CHECK_AR[k]; }
    return 'فحص تحقق';
  }
  function renderAiFeedback(el, ctx) {
    fbEl = el; fbCtx = ctx;
    el.innerHTML = '<div class="card"><h2 class="h-sec">🤖 مركز أخطاء وتغذية راجعة المساعد</h2>' +
      '<p class="muted">بلاغات الموظفين عن إجابات غلط + سجل الامتناعات ومحاولات الحقن. البلاغ مش بيغير أي بيانات لوحده: افتح «عرض الأثر» لتشوف ما استرجعه المساعد واختاره لحظة الإجابة، صلّح السبب من نفس الشاشة عبر إدارة المعرفة، وحوّل الفشل لحالة اختبار دائمة وأعد تشغيلها لإثبات الإصلاح. هوية المُبلّغ محفوظة كدور فقط (موظف/أدمن) من غير بيانات عملاء.</p>' +
      '<div class="actions">' +
      '<button class="btn sm" data-fbtab="list">البلاغات</button>' +
      '<button class="btn secondary sm" data-fbtab="codes">مراجعة الأكواد</button>' +
      '<button class="btn secondary sm" data-fbtab="impact">أثر التصحيحات</button>' +
      '<button class="btn secondary sm" data-fbtab="digest">الملخص الأسبوعي</button>' +
      '<button class="btn secondary sm" data-fbtab="events">سجل الامتناع والحقن</button></div>' +
      '<div id="fbBox"><p class="muted small">⏳ جارٍ التحميل…</p></div></div>';
    $all('[data-fbtab]', el).forEach(function (b) {
      b.onclick = function () {
        fbState.tab = b.dataset.fbtab;
        $all('[data-fbtab]', el).forEach(function (x) { x.className = 'btn sm' + (x.dataset.fbtab === fbState.tab ? '' : ' secondary'); });
        loadFbTab();
      };
    });
    loadFbTab();
  }
  function loadFbTab() {
    if (fbState.tab === 'digest') return loadFbDigest();
    if (fbState.tab === 'events') return loadFbEvents();
    if (fbState.tab === 'codes') return loadFbCodes();
    if (fbState.tab === 'impact') return loadFbImpact();
    return loadFbList();
  }
  function fbStatusBadge(s) {
    var cls = s === 'resolved' ? 'green' : (s === 'confirmed' ? 'red' : (s === 'rejected' ? '' : 'amber'));
    return '<span class="badge ' + cls + '">' + esc(FB_STATUS_AR[s] || s) + '</span>';
  }
  function loadFbList() {
    var box = fbEl && $('#fbBox', fbEl);
    if (!box) return;
    box.innerHTML = '<div class="grid cols3">' +
      '<div class="field"><label for="fbStatus">الحالة</label><select id="fbStatus"><option value="">الكل</option>' +
      Object.keys(FB_STATUS_AR).map(function (s) { return '<option value="' + s + '"' + (fbState.status === s ? ' selected' : '') + '>' + FB_STATUS_AR[s] + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="fbCls">تصنيف العيب</label><select id="fbCls"><option value="">الكل</option>' +
      Object.keys(FB_CLASS_AR).map(function (c) { return '<option value="' + c + '"' + (fbState.cls === c ? ' selected' : '') + '>' + FB_CLASS_AR[c] + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="fbQ">بحث</label><input id="fbQ" type="search" value="' + esc(fbState.q) + '" placeholder="كلمة من السؤال أو الملحوظة"></div></div>' +
      '<div id="fbList"><p class="muted small">⏳ جارٍ تحميل البلاغات…</p></div>';
    ['fbStatus', 'fbCls'].forEach(function (id) {
      $('#' + id, box).addEventListener('change', function () { fbState.status = $('#fbStatus', box).value; fbState.cls = $('#fbCls', box).value; loadFbItems(); });
    });
    $('#fbQ', box).addEventListener('change', function () { fbState.q = $('#fbQ', box).value.trim(); loadFbItems(); });
    loadFbItems();
  }
  function loadFbItems() {
    var list = fbEl && $('#fbList', fbEl);
    if (!list) return;
    var qs = 'view=list&limit=100' + (fbState.status ? '&status=' + fbState.status : '') + (fbState.cls ? '&defect_class=' + fbState.cls : '') + (fbState.q ? '&q=' + encodeURIComponent(fbState.q) : '');
    fbGet(qs).then(function (out) {
      if (!out.ok) { list.innerHTML = '<p class="muted">تعذر تحميل البلاغات.</p>'; return; }
      var items = out.j.feedback || [];
      var openByClass = out.j.open_by_class || {};
      var head = '<p class="muted small">المطابق: ' + esc(out.j.total) + ' · مفتوح حسب التصنيف: ' +
        Object.keys(FB_CLASS_AR).map(function (c) { return FB_CLASS_AR[c] + ' ' + esc(openByClass[c] || 0); }).join(' · ') + '</p>';
      if (!items.length) { list.innerHTML = head + '<p class="muted">لا توجد بلاغات مطابقة.</p>'; return; }
      var byClass = {};
      items.forEach(function (r) { var c = r.defect_class || r.class_hint || 'other'; (byClass[c] = byClass[c] || []).push(r); });
      list.innerHTML = head + Object.keys(FB_CLASS_AR).filter(function (c) { return byClass[c]; }).map(function (c) {
        return '<h3>' + esc(FB_CLASS_AR[c]) + ' (' + esc(byClass[c].length) + ')</h3>' + byClass[c].map(fbItemHtml).join('');
      }).join('');
      bindFbItems(list);
    }).catch(function () { list.innerHTML = '<p class="muted">تعذر تحميل البلاغات (اتصال).</p>'; });
  }
  function fbItemHtml(r) {
    var closed = r.status === 'resolved' || r.status === 'rejected';
    var lastRerun = (r.rerun_history || [])[(r.rerun_history || []).length - 1];
    return '<div class="card" style="margin-bottom:10px"><div class="kv"><span><b>السؤال:</b> ' + esc(r.question) + '<br>' +
      '<span class="muted small">إجابة المساعد: ' + esc(r.answer_excerpt || '—') + '</span>' +
      (r.note ? '<br><span class="muted small">ملحوظة الموظف: ' + esc(r.note) + '</span>' : '') +
      '<br><span class="muted small">' + esc(when(r.at)) + ' · المُبلّغ: ' + esc(r.role === 'admin' ? 'أدمن' : 'موظف') + (r.pii_redacted ? ' · اتحذفت أرقام شبه بيانات عملاء تلقائيًا' : '') + (r.benchmark_case_id ? ' · حالة معيار: ' + esc(r.benchmark_case_id) : (r.case_id ? ' · حالة اختبار: ' + esc(r.case_id) : '')) + (r.failure_layer ? ' · الطبقة الفاشلة: ' + esc(fbLayerName(r.failure_layer)) : '') + (lastRerun ? ' · آخر إعادة تشغيل: ' + (lastRerun.verdict === 'pass' ? 'ناجحة ✅' : 'فاشلة ❌') : '') + '</span>' +
      (r.resolution_note ? '<br><span class="muted small">الحل: ' + esc(r.resolution_note) + '</span>' : '') +
      ((r.corrections || []).length ? '<br><span class="muted small">تصحيحات: ' + r.corrections.map(function (c) { return esc(c.fact_key) + ' (' + esc(FB_EVIDENCE_AR[c.evidence_type] || c.evidence_type) + ')'; }).join(' · ') + '</span>' : '') +
      '</span>' + fbStatusBadge(r.status) + '</div>' +
      '<div class="actions"><button class="btn secondary sm" data-fbtrace="' + esc(r.id) + '">عرض الأثر</button>' +
      (r.benchmark_case_id ? '<button class="btn secondary sm" data-fbrerun="' + esc(r.id) + '">أعد التشغيل</button>' : '') + '</div>' +
      '<div data-fbtracebox="' + esc(r.id) + '"></div>' +
      (closed ? '' : '<div class="actions"><select data-fbclasssel="' + esc(r.id) + '" aria-label="تصنيف العيب">' +
        Object.keys(FB_CLASS_AR).map(function (c) { return '<option value="' + c + '"' + ((r.defect_class || r.class_hint) === c ? ' selected' : '') + '>' + FB_CLASS_AR[c] + '</option>'; }).join('') + '</select>' +
        '<select data-fblayersel="' + esc(r.id) + '" aria-label="الطبقة الفاشلة الأولى"><option value="">الطبقة الفاشلة…</option>' +
        Object.keys(FB_LAYER_AR).map(function (l) { return '<option value="' + l + '"' + (r.failure_layer === l ? ' selected' : '') + '>' + FB_LAYER_AR[l] + '</option>'; }).join('') + '</select>' +
        '<button class="btn sm" data-fbconfirm="' + esc(r.id) + '">تأكيد عيب</button>' +
        '<button class="btn ghost sm" data-fbreject="' + esc(r.id) + '">ليس عيبًا</button>' +
        (r.status === 'confirmed' ? '<button class="btn secondary sm" data-fbexport="' + esc(r.id) + '">تصدير حالة اختبار</button>' : '') +
        '<button class="btn secondary sm" data-fbresolve="' + esc(r.id) + '">حلّ البلاغ</button></div>') +
      '</div>';
  }
  function fbTraceHtml(out) {
    var r = out.j.feedback || {};
    var cur = out.j.current_values || {};
    var st = out.j.server_trace;
    if (!out.j.trace_available) {
      return '<div class="card" style="margin-top:8px"><p class="muted">الأثر غير متاح — بلاغ قبل 4.0. باقي الإجراءات (تصنيف/تصدير/حل) تعمل عادي.</p></div>';
    }
    var trustAr = out.j.trace_trust === 'server_trace' ? 'أثر رسمي مؤكد من السيرفر ✅' : (out.j.trace_trust === 'client_ctx' ? 'لقطة جهاز — غير مؤكدة من السيرفر' : 'استرجاع معاد حسابه عند الإرسال');
    var cacheAr = { network: 'من الشبكة', sw_cache: 'من كاش الجهاز', mixed_blocked: 'جيل مختلط اتمنع', unknown: 'غير معروف' }[r.cache_source] || 'غير معروف';
    var h = '<div class="card" style="margin-top:8px"><h3>أثر الإجابة</h3>' +
      '<p class="muted small">ثقة الأثر: <b>' + esc(trustAr) + '</b> · نسخة المعرفة وقت البلاغ: ' + esc(r.kb_version || '—') + ' · بناء الجهاز المُبلِّغ: ' + esc(r.build_stamp || '—') + ' · مصدر الكاش: ' + esc(cacheAr) + (r.trace_dropped_ids ? ' · معرّفات مجهولة اتسقطت: ' + esc(r.trace_dropped_ids) : '') + (r.trace_truncated ? ' · الأثر اتقصّ للحدود' : '') + '</p>';
    if (r.request_trace_id) {
      h += '<p class="muted small">معرّف أثر الطلب: <b dir="ltr">' + esc(r.request_trace_id) + '</b> ' +
        (st ? '<button class="btn secondary sm" data-fbdiag="' + esc(r.request_trace_id) + '">افتح في تشخيص وقت التشغيل</button>' : '<span class="badge amber">بلاغ بلا أثر طلب رسمي — اللقطة المتاحة من سياق المحادثة</span>') + '</p>';
    }
    var qo = r.query_object;
    if (qo) {
      var slotAr = { intent: 'النية', service_line: 'خط الخدمة', category: 'الفئة', payment_type: 'نوع الدفع', system_id: 'النظام', product_id: 'المنتج', operation: 'العملية', metric: 'المقياس', customer_type: 'نوع العميل' };
      h += '<h4>الاستعلام المهيكل كما فهمه المساعد</h4>' + Object.keys(slotAr).filter(function (k) { return qo[k]; }).map(function (k) {
        return '<div class="kv"><span>' + esc(slotAr[k]) + '</span><b>' + esc(qo[k]) + '</b></div>';
      }).join('');
    }
    var top5 = r.retrieval_top5 || [];
    if (top5.length) {
      h += '<h4>المرشحون الخمسة (استرجاع معاد حسابه عند الإرسال)</h4>' + top5.map(function (x, i) {
        var cv = cur[x.id];
        return '<div class="kv"><span>' + esc(i + 1) + '. <b>' + esc(x.title) + '</b> <span class="muted small">درجة ' + esc(fmtVal(x.score)) + ' (لفظي ' + esc(fmtVal(x.scores && x.scores.lexical)) + ' · مهيكل ' + esc(fmtVal(x.scores && x.scores.structured)) + ' · دلالي ' + esc(fmtVal(x.scores && x.scores.semantic)) + ')</span></span>' +
          '<span class="muted small">' + (cv && cv.price_incl != null ? 'السعر الحالي: ' + esc(fmtVal(cv.price_incl)) + ' ج' + (cv.staff_price != null ? ' · موظفين: ' + esc(fmtVal(cv.staff_price)) + ' ج' : '') : '') + '</span></div>';
      }).join('');
    }
    var sel = r.selection_trace;
    if (sel) {
      h += '<h4>الاختيار النهائي وفحوص التحقق</h4>' +
        '<p class="muted small">حجم مجموعة المرشحين: ' + esc(sel.pool_size != null ? sel.pool_size : '—') + ' · المختار: ' + esc((sel.selected_ids || []).map(function (id) { return cur[id] ? cur[id].name : id; }).join(' · ') || '—') + '</p>' +
        (sel.checks || []).map(function (c) {
          return '<div class="kv"><span>' + (c.ok ? '✅' : '❌') + ' ' + esc(fbCheckName(c.name)) + (c.detail ? ' — <span class="muted small">' + esc(c.detail) + '</span>' : '') + '</span></div>';
        }).join('');
    }
    if (st) {
      h += '<h4>الأثر الرسمي من السيرفر</h4><p class="muted small">اختيار حتمي مقفول: ' + (st.deterministic ? 'نعم' : 'لا') + ' · نموذج لغوي اتدخل: ' + (st.gemini_invoked ? 'نعم (صياغة فقط)' : 'لا') + '</p>' +
        (st.prices || []).map(function (p) {
          var cv = cur[p.product_id];
          return '<div class="kv"><span><b>' + esc(cv ? cv.name : p.product_id) + '</b></span><span class="muted small">وقتها: ' + esc(fmtVal(p.price_incl)) + ' ج' + (p.staff_price != null ? ' · موظفين ' + esc(fmtVal(p.staff_price)) + ' ج' : '') + ' × دلوقتي: ' + esc(fmtVal(cv && cv.price_incl)) + ' ج' + (p.source_label ? ' · ' + esc(p.source_label) : '') + '</span></div>';
        }).join('');
    }
    var conflicts = out.j.open_conflicts || [];
    if (conflicts.length) {
      h += '<h4>تعارضات مفتوحة مرتبطة</h4>' + conflicts.map(function (c) {
        return '<div class="kv"><span><span class="badge amber">تعارض مفتوح</span> ' + esc(c.title) + '</span><button class="btn ghost sm" data-fbconflict="' + esc(c.id) + '">حسم التعارض</button></div>';
      }).join('');
    }
    if ((r.rerun_history || []).length) {
      h += '<h4>تاريخ إعادة التشغيل</h4>' + r.rerun_history.map(function (x, i) {
        return '<div class="kv"><span>' + (i === 0 ? 'خط الأساس · ' : '') + esc(when(x.at)) + ' — ' + (x.verdict === 'pass' ? 'ناجحة ✅' : 'فاشلة ❌' + (x.first_failed_layer ? ' (أول طبقة فاشلة: ' + esc(fbLayerName(x.first_failed_layer)) + ')' : '')) + '</span><span class="muted small">معرفة ' + esc(x.kb_version) + '</span></div>';
      }).join('');
    }
    if (r.status !== 'resolved' && r.status !== 'rejected') {
      h += '<div class="actions"><button class="btn sm" data-fbcorrect="' + esc(r.id) + '">تصحيح ربط/تصنيف/قيمة</button>' +
        '<button class="btn secondary sm" data-fbapprovefact="' + esc(r.id) + '">اعتماد حقيقة مرتبطة</button></div>';
    }
    return h + '</div>';
  }
  function fbRerunHtml(rerun) {
    if (!rerun) return '';
    var layerAr = { intent: 'الفهم', entity: 'الكيانات', retrieval: 'الاسترجاع', numeric: 'الأرقام', code: 'الأكواد', grounded: 'التأريض', abstention: 'الامتناع' };
    var h = '<div class="card" style="margin-top:8px"><h3>نتيجة إعادة التشغيل — ' + (rerun.verdict === 'pass' ? 'ناجحة ✅' : 'فاشلة ❌') + '</h3>' +
      '<p class="muted small">فحص سيرفري حتمي للطبقات القابلة للقياس على السيرفر؛ طبقة الصياغة النصية الكاملة تُقاس بمشغّل المعيار غير المتصل.' +
      (rerun.first_failed_layer ? ' أول طبقة فاشلة: <b>' + esc(fbLayerName(rerun.first_failed_layer)) + '</b>.' : '') + '</p>';
    h += Object.keys(layerAr).filter(function (k) { return rerun.layers && rerun.layers[k]; }).map(function (k) {
      var L = rerun.layers[k];
      return '<div class="kv"><span>' + (L.pass ? '✅' : '❌') + ' ' + esc(layerAr[k]) + (L.detail ? ' — <span class="muted small">' + esc(L.detail) + '</span>' : '') + '</span></div>';
    }).join('');
    if (rerun.delta_vs_prev) {
      h += '<p class="muted small">الدلتا مقابل التشغيل السابق: ' + esc(rerun.delta_vs_prev.verdict_from || '—') + ' ← ' + esc(rerun.delta_vs_prev.verdict_to || '—') +
        ((rerun.delta_vs_prev.flipped_layers || []).length ? ' · طبقات انقلبت: ' + esc(rerun.delta_vs_prev.flipped_layers.map(function (x) { return layerAr[x] || x; }).join('، ')) : ' · لا طبقات انقلبت') + '</p>';
    }
    if (rerun.delta_vs_report_trace) {
      h += '<p class="muted small">الاختيار وقت البلاغ: ' + esc((rerun.delta_vs_report_trace.selected_then || []).join('، ') || '—') + ' × دلوقتي: ' + esc((rerun.delta_vs_report_trace.selected_now || []).join('، ') || '—') + '</p>';
    }
    return h + '</div>';
  }
  function bindFbItems(list) {
    function after(out, msg) {
      if (!out.ok) { toast((out.j && out.j.error) || 'تعذر التنفيذ'); return; }
      toast(msg); loadFbItems();
    }
    $all('[data-fbconfirm]', list).forEach(function (b) {
      b.onclick = function () {
        var sel = list.querySelector('[data-fbclasssel="' + b.dataset.fbconfirm + '"]');
        var lsel = list.querySelector('[data-fblayersel="' + b.dataset.fbconfirm + '"]');
        var body = { op: 'confirm', id: b.dataset.fbconfirm, defect_class: sel ? sel.value : 'other' };
        if (lsel && lsel.value) body.failure_layer = lsel.value;
        fbPost(body).then(function (o) {
          if (!o.ok && o.j && o.j.reason === 'bad_layer' && o.j.suggested_layer && lsel) {
            lsel.value = o.j.suggested_layer;
            toast('اخترنا الطبقة المقترحة (' + fbLayerName(o.j.suggested_layer) + ') — راجعها ودوس تأكيد تاني');
            return;
          }
          after(o, 'اتأكد العيب — حوّله لحالة اختبار وصلّح السبب من الأثر');
        }).catch(function () { toast('تعذر التأكيد (اتصال)'); });
      };
    });
    $all('[data-fbtrace]', list).forEach(function (b) {
      b.onclick = function () {
        var box = list.querySelector('[data-fbtracebox="' + b.dataset.fbtrace + '"]');
        if (!box) return;
        if (box.innerHTML) { box.innerHTML = ''; return; }
        box.innerHTML = '<p class="muted small">⏳ جارٍ تحميل الأثر…</p>';
        fbGet('view=trace&id=' + encodeURIComponent(b.dataset.fbtrace)).then(function (o) {
          if (!o.ok) { box.innerHTML = '<p class="muted">تعذر تحميل الأثر.</p>'; return; }
          box.innerHTML = fbTraceHtml(o);
          bindFbTraceBox(box, o);
        }).catch(function () { box.innerHTML = '<p class="muted">تعذر تحميل الأثر (اتصال).</p>'; });
      };
    });
    $all('[data-fbrerun]', list).forEach(function (b) {
      b.onclick = function () {
        var box = list.querySelector('[data-fbtracebox="' + b.dataset.fbrerun + '"]');
        if (box) box.innerHTML = '<p class="muted small">⏳ جارٍ إعادة التشغيل…</p>';
        fbPost({ op: 'rerun-case', id: b.dataset.fbrerun }).then(function (o) {
          if (!o.ok) { toast((o.j && o.j.error) || 'تعذرت إعادة التشغيل'); return; }
          if (box) box.innerHTML = fbRerunHtml(o.j.rerun);
          toast(o.j.rerun.verdict === 'pass' ? 'الحالة ناجحة ✅' : 'الحالة لسه فاشلة — شوف الطبقة الأولى');
        }).catch(function () { toast('تعذرت إعادة التشغيل (اتصال)'); });
      };
    });
    $all('[data-fbreject]', list).forEach(function (b) {
      b.onclick = function () {
        U().confirmModal('هتقفل البلاغ على إنه ليس عيبًا (الإجابة صحيحة من بيانات الشركة). أكمل؟', { title: 'رفض بلاغ', okLabel: 'ليس عيبًا' }).then(function (ok) {
          if (!ok) return;
          fbPost({ op: 'reject', id: b.dataset.fbreject }).then(function (o) { after(o, 'اتقفل البلاغ — ليس عيبًا'); }).catch(function () { toast('تعذر الرفض (اتصال)'); });
        });
      };
    });
    $all('[data-fbresolve]', list).forEach(function (b) { b.onclick = function () { openFbResolve(b.dataset.fbresolve); }; });
    $all('[data-fbexport]', list).forEach(function (b) { b.onclick = function () { openFbExport(b.dataset.fbexport); }; });
  }
  function bindFbTraceBox(box, out) {
    var r = out.j.feedback || {};
    $all('[data-fbdiag]', box).forEach(function (b) {
      b.onclick = function () {
        try { sessionStorage.setItem('we-diag-trace', b.dataset.fbdiag); } catch (e) {}
        if (fbCtx && fbCtx.goSection) fbCtx.goSection('runtime');
      };
    });
    $all('[data-fbconflict]', box).forEach(function (b) {
      b.onclick = function () { goSection('sources'); openResolve(b.dataset.fbconflict); };
    });
    $all('[data-fbcorrect]', box).forEach(function (b) { b.onclick = function () { openFbCorrect(r, out); }; });
    $all('[data-fbapprovefact]', box).forEach(function (b) { b.onclick = function () { openFbApproveFact(r); }; });
  }
  function openFbCorrect(r, out) {
    var cur = (out && out.j.current_values) || {};
    var suggestions = [];
    Object.keys(cur).forEach(function (id) {
      if (cur[id].system_id && cur[id].system_id !== id) {
        suggestions.push('pkg:' + id + ':price_incl');
        suggestions.push('pkg:' + id + ':staff50_price_incl');
        suggestions.push('sys:' + cur[id].system_id + ':billing_group');
      }
    });
    if (r.query_object && r.query_object.system_id) suggestions.push('sys:' + r.query_object.system_id + ':billing_group');
    suggestions = Array.from(new Set(suggestions)).slice(0, 8);
    U().openModal('<h2>تصحيح من البلاغ</h2><p class="muted">التصحيح بيكتب عبر مسارات إدارة المعرفة القائمة بوسم «تعديل أدمن — بيانات الشركة» وبيتسجل قديم ← جديد في سجل الحقيقة والتدقيق. البلاغ مش بيتحل تلقائيًا: بعد التصحيح أعد تشغيل الحالة ثم حلّ البلاغ.</p>' +
      '<div class="field"><label for="fbcKind">نوع التصحيح</label><select id="fbcKind"><option value="value">تصحيح قيمة (سعر/سعة/سرعة/كود)</option><option value="classification">تصحيح تصنيف</option><option value="product_link">تصحيح ربط منتج</option></select></div>' +
      '<div class="field"><label for="fbcKey">مفتاح الحقيقة</label><input id="fbcKey" type="text" list="fbcKeys" placeholder="pkg:gold-home-600:price_incl"><datalist id="fbcKeys">' + suggestions.map(function (s) { return '<option value="' + esc(s) + '">'; }).join('') + '</datalist></div>' +
      '<div class="field"><label for="fbcVal">القيمة الجديدة</label><input id="fbcVal" type="text" placeholder="452.41 أو bill لتصنيف فوترة النظام"></div>' +
      '<p class="muted small">سعر موظفين Gold قيمة من الجدول مباشرة — لا يُحسب من الضريبة. تصنيف الفوترة على مستوى النظام كله (sys:…:billing_group).</p>' +
      '<div class="field"><label for="fbcEv">نوع الدليل</label><select id="fbcEv">' + Object.keys(FB_EVIDENCE_AR).map(function (k) { return '<option value="' + k + '">' + FB_EVIDENCE_AR[k] + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="fbcWhy">سبب التصحيح (مطلوب)</label><textarea id="fbcWhy" rows="2"></textarea></div>' +
      '<div class="actions"><button class="btn ghost" id="fbcCancel">إلغاء</button><button class="btn" id="fbcSave">تنفيذ التصحيح</button></div>');
    $('#fbcCancel').onclick = function () { U().closeModal(); };
    $('#fbcSave').onclick = function () {
      var raw = $('#fbcVal').value.trim();
      var num = Number(raw.replace(/,/g, ''));
      var value = raw !== '' && isFinite(num) && /^-?\d+(\.\d+)?$/.test(raw.replace(/,/g, '')) ? num : raw;
      fbPost({ op: 'correct-link', id: r.id, correction: { kind: $('#fbcKind').value, fact_key: $('#fbcKey').value.trim(), new_value: value, evidence_type: $('#fbcEv').value, why: $('#fbcWhy').value.trim() } }).then(function (o) {
        if (!o.ok) { toast((o.j && o.j.error) || 'تعذر التصحيح'); return; }
        toast('اتنفذ التصحيح ✅ — أعد تشغيل الحالة لإثبات الإصلاح');
        U().closeModal(); refreshData(function () { loadFbItems(); });
      }).catch(function () { toast('تعذر التصحيح (اتصال)'); });
    };
  }
  function openFbApproveFact(r) {
    U().openModal('<h2>اعتماد حقيقة مرتبطة</h2><p class="muted">بينفذ انتقال حالة الاعتماد المسموح فقط (نفس جدول انتقالات إدارة المعرفة)، وبيتسجل في التدقيق.</p>' +
      '<div class="field"><label for="fbaKey">مفتاح الحقيقة</label><input id="fbaKey" type="text" value="' + esc(r.linked_fact_key || '') + '" placeholder="pkg:gold-home-600:price_incl"></div>' +
      '<div class="field"><label for="fbaTo">الحالة الجديدة</label><select id="fbaTo">' + Object.keys(STATUS_AR).map(function (s) { return '<option value="' + s + '">' + STATUS_AR[s] + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="fbaWhy">سبب الاعتماد (مطلوب)</label><textarea id="fbaWhy" rows="2"></textarea></div>' +
      '<div class="actions"><button class="btn ghost" id="fbaCancel">إلغاء</button><button class="btn" id="fbaSave">تنفيذ الاعتماد</button></div>');
    $('#fbaCancel').onclick = function () { U().closeModal(); };
    $('#fbaSave').onclick = function () {
      fbPost({ op: 'approve-fact', id: r.id, fact_key: $('#fbaKey').value.trim(), to_status: $('#fbaTo').value, why: $('#fbaWhy').value.trim() }).then(function (o) {
        if (!o.ok) { toast(((o.j && o.j.error) || 'تعذر الاعتماد') + ((o.j && o.j.allowed && o.j.allowed.length) ? ' — المسموح: ' + o.j.allowed.map(function (s) { return STATUS_AR[s] || s; }).join('، ') : '')); return; }
        toast('اتنفذ الاعتماد ✅'); U().closeModal(); refreshData(function () { loadFbItems(); });
      }).catch(function () { toast('تعذر الاعتماد (اتصال)'); });
    };
  }
  function loadFbCodes() {
    var box = fbEl && $('#fbBox', fbEl);
    if (!box) return;
    box.innerHTML = '<p class="muted small">⏳ جارٍ تحميل دفعات مراجعة الأكواد…</p>';
    fbGet('view=code-batches').then(function (out) {
      if (!out.ok) { box.innerHTML = '<p class="muted">تعذر تحميل دفعات الأكواد.</p>'; return; }
      var batches = out.j.batches || [];
      var total = batches.reduce(function (a, b) { return a + b.total; }, 0);
      var decided = batches.reduce(function (a, b) { return a + b.decided; }, 0);
      box.innerHTML = '<p class="muted">صفوف «قيد التأكيد» مجمعة في دفعات للمراجعة البشرية: كل صف يحتاج قرارًا صريحًا (اعتماد العملية المقترحة / تغييرها / إبقاؤها قيد التأكيد / متعدد العمليات / ربط منتج). صفوف التعارض (T0) مقفولة حتى تأكيد من السيستم الحي وحسم التعارض. الإجمالي: ' + esc(total) + ' صفًا · اتقرر: ' + esc(decided) + '</p>' +
        batches.map(function (b) {
          return '<div class="card" style="margin-bottom:10px"><div class="kv"><span><b>دفعة ' + esc(b.batch_id) + '</b> · ' + esc(b.tier) + ' <span class="muted small">(' + esc(b.systems.join('، ')) + ')</span></span>' +
            '<span class="muted small">الكل ' + esc(b.total) + ' · اتقرر ' + esc(b.decided) + ' · منتظر ' + esc(b.pending) + (b.conflict ? ' · تعارض ' + esc(b.conflict) : '') + '</span></div>' +
            '<div class="actions"><button class="btn secondary sm" data-codebatch="' + esc(b.batch_id) + '">فتح الدفعة</button></div>' +
            '<div data-codebatchbox="' + esc(b.batch_id) + '"></div></div>';
        }).join('');
      $all('[data-codebatch]', box).forEach(function (btn) {
        btn.onclick = function () {
          var inner = box.querySelector('[data-codebatchbox="' + btn.dataset.codebatch + '"]');
          if (!inner) return;
          if (inner.innerHTML) { inner.innerHTML = ''; return; }
          inner.innerHTML = '<p class="muted small">⏳ جارٍ تحميل الصفوف…</p>';
          fbGet('view=code-batch&batch=' + encodeURIComponent(btn.dataset.codebatch)).then(function (o) {
            if (!o.ok) { inner.innerHTML = '<p class="muted">تعذر تحميل الدفعة.</p>'; return; }
            var batch = (o.j.batches || []).find(function (x) { return x.batch_id === btn.dataset.codebatch; });
            inner.innerHTML = fbCodeBatchHtml(batch);
            bindFbCodeBatch(inner, batch);
          }).catch(function () { inner.innerHTML = '<p class="muted">تعذر التحميل (اتصال).</p>'; });
        };
      });
    }).catch(function () { box.innerHTML = '<p class="muted">تعذر تحميل دفعات الأكواد (اتصال).</p>'; });
  }
  function fbCodeBatchHtml(batch) {
    if (!batch || !batch.rows) return '<p class="muted">لا توجد صفوف.</p>';
    var h = '<div class="field"><label for="codeEv-' + esc(batch.batch_id) + '">نوع دليل قرارات الدفعة</label><select id="codeEv-' + esc(batch.batch_id) + '">' +
      Object.keys(FB_EVIDENCE_AR).map(function (k) { return '<option value="' + k + '">' + FB_EVIDENCE_AR[k] + '</option>'; }).join('') + '</select></div>';
    h += batch.rows.map(function (row) {
      var locked = row.conflict && row.approval_status !== 'approved';
      var statusAr = row.approval_status === 'approved' ? 'معتمد ✅' : (row.approval_status === 'multi_op' ? 'متعدد العمليات' : (row.approval_status === 'reference-only' ? 'مرجعي فقط (نظام موقوف)' : 'قيد التأكيد'));
      return '<div class="card" style="margin-bottom:8px"><div class="kv"><span><b dir="ltr">' + esc(row.code) + '</b> — ' + esc(row.service) + '<br>' +
        '<span class="muted small">' + esc(row.system_name) + ' · العملية المقترحة: ' + esc(row.proposed_operation ? (FB_OP_AR[row.proposed_operation] || row.proposed_operation) : 'غير مصنفة') + ' · الثقة: ' + esc(row.confidence || '—') + ' · ' + esc(row.source_label) + (row.stale_code_value ? ' · ⚠️ قيمة الكود اتغيرت بعد الاعتماد — رجع قيد التأكيد' : '') + (locked ? ' · 🔒 تعارض: الاعتماد محتاج تأكيد BSS وحسم التعارض' : '') + '</span></span>' +
        '<span class="badge ' + (row.approval_status === 'approved' ? 'green' : 'amber') + '">' + esc(statusAr) + '</span></div>' +
        '<div class="grid cols3">' +
        '<div class="field"><label>القرار</label><select data-codedecision="' + esc(row.code_id) + '"><option value="">— بلا قرار —</option><option value="approve">اعتماد العملية المقترحة</option><option value="change">تغيير العملية</option><option value="keep_pending">إبقاء قيد التأكيد</option><option value="multi_op">متعدد العمليات</option><option value="link_product">ربط منتج فقط</option></select></div>' +
        '<div class="field"><label>العملية</label><select data-codeop="' + esc(row.code_id) + '">' + Object.keys(FB_OP_AR).map(function (op) { return '<option value="' + op + '"' + ((row.operation || row.proposed_operation) === op ? ' selected' : '') + '>' + FB_OP_AR[op] + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><label>ربط منتج (اختياري)</label><input data-codeproduct="' + esc(row.code_id) + '" type="text" value="' + esc(row.product_id || '') + '" placeholder="معرّف المنتج"></div></div></div>';
    }).join('');
    h += '<div class="actions"><button class="btn sm" data-codesubmit="' + esc(batch.batch_id) + '">إرسال قرارات الدفعة</button><span class="muted small">الصفوف بلا قرار تبقى «قيد التأكيد» — مفيش اعتماد جماعي ضمني.</span></div>';
    return h;
  }
  function bindFbCodeBatch(box, batch) {
    $all('[data-codesubmit]', box).forEach(function (btn) {
      btn.onclick = function () {
        var ev = box.querySelector('#codeEv-' + batch.batch_id);
        var decisions = [];
        $all('[data-codedecision]', box).forEach(function (sel) {
          if (!sel.value) return;
          var cid = sel.dataset.codedecision;
          var opSel = box.querySelector('[data-codeop="' + cid + '"]');
          var prod = box.querySelector('[data-codeproduct="' + cid + '"]');
          decisions.push({ code_id: cid, decision: sel.value, operation: opSel ? opSel.value : null, product_id: prod && prod.value.trim() ? prod.value.trim() : null, evidence_type: ev ? ev.value : 'company_data', conflict_id: batch.tier === 'T0-conflict' ? 'conflict-05' : null, why: 'مراجعة دفعة ' + batch.batch_id });
        });
        if (!decisions.length) { toast('اختار قرارًا لصف واحد على الأقل'); return; }
        fbPost({ op: 'code-decide', decisions: decisions }).then(function (o) {
          if (!o.ok) { toast((o.j && o.j.error) || 'تعذر حفظ القرارات'); return; }
          toast('اتحفظت ' + o.j.decided.length + ' قرارات ✅');
          refreshData(function () { loadFbCodes(); });
        }).catch(function () { toast('تعذر حفظ القرارات (اتصال)'); });
      };
    });
  }
  function loadFbImpact() {
    var box = fbEl && $('#fbBox', fbEl);
    if (!box) return;
    box.innerHTML = '<p class="muted small">⏳ جارٍ تحميل أثر التصحيحات…</p>';
    fbGet('view=impact').then(function (out) {
      if (!out.ok) { box.innerHTML = '<p class="muted">تعذر تحميل أثر التصحيحات.</p>'; return; }
      var snaps = out.j.snapshots || [];
      var delta = out.j.delta_vs_prev || {};
      var h = '<h3>البلاغات المفتوحة حسب الطبقة الفاشلة</h3>' +
        Object.keys(FB_LAYER_AR).map(function (l) {
          return '<div class="kv"><span>' + esc(FB_LAYER_AR[l]) + '</span><b>' + esc((out.j.open_by_layer || {})[l] || 0) + '</b></div>';
        }).join('') +
        '<div class="kv"><span>غير مصنفة بعد</span><b>' + esc(out.j.open_unclassified || 0) + '</b></div>';
      h += '<h3>لقطات مقاييس المعيار</h3>';
      if (!snaps.length) h += '<p class="muted">لا توجد لقطات بعد — اللقطات بتيجي من مشغّل المعيار بعد كل تشغيل كامل، وبتعرض كل طبقة ببسطها ومقامها صراحة (مفيش نسبة مجمعة واحدة).</p>';
      h += snaps.map(function (s, i) {
        return '<div class="card" style="margin-bottom:8px"><div class="kv"><span><b>' + esc(s.snapshot_id) + '</b> <span class="muted small">' + esc(when(s.taken_at)) + ' · معرفة ' + esc(s.kb_version) + ' · نطاق ' + esc(s.scope) + '</span></span></div>' +
          Object.keys(s.layers || {}).map(function (k) {
            var L = s.layers[k];
            var d = i === 0 && delta[k] ? ' · Δ ' + (delta[k].delta_pp >= 0 ? '+' : '') + esc(fmtVal(delta[k].delta_pp)) + ' نقطة مئوية مقابل اللقطة السابقة' : '';
            return '<div class="kv"><span>' + esc(k) + '</span><span>' + esc(L.num) + '/' + esc(L.den) + '<span class="muted small">' + esc(d) + '</span></span></div>';
          }).join('') +
          ((s.flipped || []).length ? '<p class="muted small">حالات انقلبت: ' + s.flipped.map(function (f) { return esc(f.case_id) + ' (' + esc(f.from) + ' ← ' + esc(f.to) + ')'; }).join(' · ') + '</p>' : '') +
          '</div>';
      }).join('');
      box.innerHTML = h;
    }).catch(function () { box.innerHTML = '<p class="muted">تعذر تحميل أثر التصحيحات (اتصال).</p>'; });
  }
  function openFbResolve(id) {
    U().openModal('<h2>حلّ بلاغ</h2><p class="muted">الحل بيتسجل بعد ما الإصلاح نفسه يتنفذ من إدارة المعرفة أو حسم التعارضات. اربط الحل بالحقيقة أو التعارض اللي اتصلح عشان التتبع يبقى كامل.</p>' +
      '<div class="field"><label for="fbrNote">إزاي اتصلح؟ (مطلوب)</label><textarea id="fbrNote" rows="3" placeholder="مثال: اتصحح سعر جولد 600 من BSS في إدارة المعرفة واتنشر"></textarea></div>' +
      '<div class="field"><label for="fbrFact">مفتاح الحقيقة المصلحة (اختياري)</label><input id="fbrFact" type="text" placeholder="pkg:gold-home-600:price"></div>' +
      '<div class="field"><label for="fbrConflict">رقم التعارض المحسوم (اختياري)</label><input id="fbrConflict" type="text" placeholder="gold-staff-600"></div>' +
      '<div class="actions"><button class="btn ghost" id="fbrCancel">إلغاء</button><button class="btn" id="fbrSave">حلّ البلاغ</button></div>');
    $('#fbrCancel').onclick = function () { U().closeModal(); };
    $('#fbrSave').onclick = function () {
      fbPost({ op: 'resolve', id: id, resolution_note: $('#fbrNote').value.trim(), linked_fact_key: $('#fbrFact').value.trim() || undefined, linked_conflict_id: $('#fbrConflict').value.trim() || undefined }).then(function (o) {
        if (!o.ok) { toast((o.j && o.j.error) || 'تعذر الحل'); return; }
        toast('اتحل البلاغ ✅'); U().closeModal(); loadFbItems();
      }).catch(function () { toast('تعذر الحل (اتصال)'); });
    };
  }
  function openFbExport(id) {
    fbPost({ op: 'suggest-expect', id: id }).then(function (sug) {
      var nums = (sug.ok && sug.j.grounded_numbers) || [];
      var snums = (sug.ok && sug.j.suggested_numbers) || [];
      var sq = (sug.ok && sug.j.suggested_query) || {};
      var prods = (sug.ok && sug.j.suggested_products) || [];
      var top = sug.ok ? sug.j.top : null;
      function slotInput(key, label, val) {
        return '<div class="field"><label for="fbeQ-' + key + '">' + label + '</label><input id="fbeQ-' + key + '" type="text" value="' + esc(val || '') + '"></div>';
      }
      U().openModal('<h2>تحويل البلاغ لحالة اختبار دائمة</h2><p class="muted">النموذج مملوء آليًا من أثر الإجابة وقاعدة المعرفة — راجع كل خانة وصححها قبل التأكيد: الحالة الدائمة لا تُبنى آليًا، والتوقعات لازم تيجي من بيانات الشركة لا من الإجابة الغلط. عند التصدير بيشتغل خط أساس فاشل تلقائيًا لإثبات إن الحالة بتلتقط العيب.</p>' +
        (top ? '<p class="muted small">أقرب نتيجة من قاعدة المعرفة: <b>' + esc(top.title) + '</b>' + (top.price_incl != null ? ' — ' + esc(fmtVal(top.price_incl)) + ' ج' : '') + '</p>' : '') +
        (nums.length ? '<p class="muted small">أرقام مؤسسة للسؤال ده: ' + nums.map(esc).join(' · ') + '</p>' : '') +
        '<h3>الاستعلام المتوقع (خانة بخانة)</h3><div class="grid cols3">' +
        slotInput('intent', 'النية', sq.intent) + slotInput('service_line', 'خط الخدمة', sq.service_line) + slotInput('category', 'الفئة', sq.category) +
        slotInput('payment_type', 'نوع الدفع', sq.payment_type) + slotInput('system_id', 'النظام', sq.system_id) + slotInput('product_id', 'المنتج', sq.product_id) +
        slotInput('operation', 'العملية', sq.operation) + slotInput('metric', 'المقياس', sq.metric) + '</div>' +
        '<h3>الإجابة المتوقعة</h3>' +
        (prods.length ? '<div class="field"><label>المنتجات المتوقعة</label>' + prods.map(function (p, i) {
          return '<label style="display:block"><input type="checkbox" data-fbeprod="' + esc(p.id) + '"' + (i === 0 ? ' checked' : '') + '> ' + esc(p.title) + (p.price_incl != null ? ' — ' + esc(fmtVal(p.price_incl)) + ' ج' : '') + '</label>';
        }).join('') + '</div>' : '') +
        '<div class="field"><label for="fbeNums">الأرقام المتوقعة (سطر لكل رقم: القيمة | الدور | المنتج)</label><textarea id="fbeNums" rows="3">' +
        esc(snums.slice(0, 3).map(function (n) { return n.value + ' | ' + n.role + ' | ' + (n.product_id || ''); }).join('\n')) + '</textarea></div>' +
        '<div class="field"><label for="fbeCodes">الأكواد المتوقعة (سطر لكل كود)</label><textarea id="fbeCodes" rows="2"></textarea></div>' +
        '<div class="field"><label for="fbeInc">لازم الإجابة تحتوي (سطر لكل جزء)</label><textarea id="fbeInc" rows="2">' + esc(snums.slice(0, 2).map(function (n) { return String(n.value); }).join('\n')) + '</textarea></div>' +
        '<div class="field"><label for="fbeNot">وممنوع تحتوي (اختياري)</label><textarea id="fbeNot" rows="2"></textarea></div>' +
        '<label><input type="checkbox" id="fbeAbstain"> الإجابة الصحيحة هي الامتناع الصادق (المعلومة مش موجودة)</label>' +
        '<div class="field"><label for="fbeWhy">سبب اعتماد قيمة خارج التأريس (لو لزم — بيتدقق)</label><input id="fbeWhy" type="text"></div>' +
        '<label><input type="checkbox" id="fbeConfirm"> راجعت كل خانة في التوقع وأؤكدها</label>' +
        '<div class="actions"><button class="btn ghost" id="fbeCancel">إلغاء</button><button class="btn" id="fbeSave">تصدير الحالة</button></div><div id="fbeOut"></div>');
      $('#fbeCancel').onclick = function () { U().closeModal(); };
      $('#fbeSave').onclick = function () {
        function lines(id2) { return $('#' + id2).value.split(/\n+/).map(function (x) { return x.trim(); }).filter(Boolean); }
        function qval(k) { var v = $('#fbeQ-' + k).value.trim(); return v || null; }
        var roleUnit = { price_incl: 'EGP', staff_price: 'EGP', deposit: 'EGP', monthly_equiv: 'EGP/month', quota: 'GB', speed: 'Mbps', budget: 'EGP', difference: 'EGP', due_at_contracting: 'EGP', egp_per_gb: 'EGP/GB', minutes: 'minutes' };
        var numbers = lines('fbeNums').map(function (ln) {
          var parts = ln.split('|').map(function (x) { return x.trim(); });
          var role = parts[1] || 'price_incl';
          return { value: Number(parts[0]), unit: roleUnit[role] || 'EGP', role: role, product_id: parts[2] || null };
        });
        var productIds = [];
        $all('[data-fbeprod]').forEach(function (c) { if (c.checked) productIds.push(c.dataset.fbeprod); });
        var abstain = $('#fbeAbstain').checked;
        fbPost({
          op: 'export-case', id: id, why: $('#fbeWhy').value.trim(),
          benchmark: {
            confirmed: $('#fbeConfirm').checked,
            expected_query: { intent: qval('intent'), service_line: qval('service_line'), category: qval('category'), payment_type: qval('payment_type'), system_id: qval('system_id'), product_id: qval('product_id'), operation: qval('operation'), metric: qval('metric'), scope: sq.scope || undefined },
            expected_answer: { type: abstain ? 'abstain' : (qval('intent') === 'code' ? 'code' : (qval('intent') === 'comparison' ? 'comparison' : 'product')), product_ids: abstain ? [] : productIds, numbers: numbers, codes: lines('fbeCodes'), must_include: lines('fbeInc'), must_not_include: lines('fbeNot'), subtype: abstain ? 'not_found' : null }
          }
        }).then(function (o) {
          if (!o.ok) { toast((o.j && o.j.error) || 'تعذر التصدير'); return; }
          var benchTxt = JSON.stringify(o.j.benchmark_case, null, 1);
          var permTxt = JSON.stringify(o.j.permanent_case, null, 1);
          var base = o.j.baseline_rerun || {};
          $('#fbeOut').innerHTML = '<h3>اتصدّرت الحالة ' + esc(o.j.benchmark_case.id) + ' ✅</h3>' +
            '<p class="muted small">خط الأساس عند التصدير: ' + (base.verdict === 'pass' ? 'ناجح (العيب مش ظاهر في الفحص السيرفري — راجع التوقع)' : 'فاشل ❌ — الحالة بتلتقط العيب فعلًا' + (base.first_failed_layer ? ' (أول طبقة: ' + esc(fbLayerName(base.first_failed_layer)) + ')' : '')) + '. الحالة تنضم لمجموعة التطوير بعد نجاح التحقق المستقل.</p>' +
            '<div class="field"><label>حالة المعيار 4.0</label><textarea rows="8" readonly id="fbeBench">' + esc(benchTxt) + '</textarea></div>' +
            '<div class="actions"><button class="btn sm" id="fbeCopy">نسخ الحالة</button><button class="btn secondary sm" id="fbeDl">تنزيل تصدير الحالة الدائمة JSON</button></div>';
          $('#fbeCopy').onclick = function () { if (U().copyText) U().copyText(benchTxt, 'اتنسخت الحالة ✅'); };
          $('#fbeDl').onclick = function () {
            var b = new Blob([permTxt], { type: 'application/json' });
            var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = o.j.benchmark_case.id + '.json';
            document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 400);
          };
          loadFbItems();
        }).catch(function () { toast('تعذر التصدير (اتصال)'); });
      };
    }).catch(function () { toast('تعذر تحميل اقتراح الإجابة (اتصال)'); });
  }
  function loadFbDigest() {
    var box = fbEl && $('#fbBox', fbEl);
    if (!box) return;
    box.innerHTML = '<p class="muted small">⏳ جارٍ تحميل الملخص…</p>';
    fbGet('view=digest').then(function (out) {
      if (!out.ok) { box.innerHTML = '<p class="muted">تعذر تحميل الملخص.</p>'; return; }
      var d = out.j.digest, ev = d.events || {};
      box.innerHTML = '<h3>الملخص الأسبوعي — اتولد ' + esc(when(d.generated_at)) + '</h3>' +
        '<div class="grid cols3">' +
        '<div><div class="muted small">بلاغات جديدة (7 أيام)</div><div class="statnum">' + esc(d.new_7d) + '</div><div class="muted small">الأسبوع اللي قبله: ' + esc(d.new_prev_7d) + '</div></div>' +
        '<div><div class="muted small">اتحلت (7 أيام)</div><div class="statnum">' + esc(d.resolved_7d) + '</div><div class="muted small">الأسبوع اللي قبله: ' + esc(d.resolved_prev_7d) + '</div></div>' +
        '<div><div class="muted small">حالات اختبار مصدّرة</div><div class="statnum">' + esc(d.cases_exported) + '</div></div>' +
        '<div><div class="muted small">امتناعات (7 أيام)</div><div class="statnum">' + esc(ev.abstentions_7d || 0) + '</div><div class="muted small">منها محتمل الخطأ: ' + esc(ev.possible_false_abstentions_7d || 0) + '</div></div>' +
        '<div><div class="muted small">محاولات حقن (7 أيام)</div><div class="statnum">' + esc(ev.injections_7d || 0) + '</div><div class="muted small">الأسبوع اللي قبله: ' + esc(ev.injections_prev_7d || 0) + '</div></div>' +
        '<div><div class="muted small">إجمالي البلاغات</div><div class="statnum">' + esc(d.feedback_total) + '</div></div></div>' +
        '<h3>حسب تصنيف العيب</h3>' + Object.keys(FB_CLASS_AR).map(function (c) {
          var x = (d.by_class || {})[c] || { total: 0, open: 0, new_7d: 0, resolved_7d: 0 };
          return '<div class="kv"><span><b>' + esc(FB_CLASS_AR[c]) + '</b></span><span class="muted small">الكل ' + esc(x.total) + ' · مفتوح ' + esc(x.open) + ' · جديد ' + esc(x.new_7d) + ' · اتحل ' + esc(x.resolved_7d) + '</span></div>';
        }).join('') +
        ((d.repeated_open_questions || []).length ? '<h3>أسئلة مفتوحة متكررة</h3>' + d.repeated_open_questions.map(function (x) {
          return '<div class="kv"><span>' + esc(x.question) + '</span><b>×' + esc(x.count) + '</b></div>';
        }).join('') : '<p class="muted small">مفيش أسئلة مفتوحة متكررة.</p>');
    }).catch(function () { box.innerHTML = '<p class="muted">تعذر تحميل الملخص (اتصال).</p>'; });
  }
  function loadFbEvents() {
    var box = fbEl && $('#fbBox', fbEl);
    if (!box) return;
    box.innerHTML = '<div class="actions"><select id="evType" aria-label="نوع الحدث"><option value="">الكل</option><option value="abstention">امتناعات</option><option value="injection">محاولات حقن</option></select>' +
      '<label><input type="checkbox" id="evFalse"> الامتناع المحتمل الخطأ بس</label></div><div id="evList"><p class="muted small">⏳ جارٍ التحميل…</p></div>';
    function load() {
      var qs = 'view=events&limit=100' + ($('#evType', box).value ? '&type=' + $('#evType', box).value : '') + ($('#evFalse', box).checked ? '&false_only=1' : '');
      fbGet(qs).then(function (out) {
        var list = $('#evList', box);
        if (!out.ok) { list.innerHTML = '<p class="muted">تعذر تحميل السجل.</p>'; return; }
        var items = out.j.events || [];
        list.innerHTML = '<p class="muted small">المطابق: ' + esc(out.j.total) + '</p>' + (items.length ? items.map(function (e) {
          return '<div class="kv"><span>' + (e.type === 'injection' ? '<span class="badge red">محاولة حقن</span>' : '<span class="badge amber">امتناع</span>') +
            (e.possible_false_abstention ? ' <span class="badge red">محتمل الخطأ — الاسترجاع لقى: ' + esc(e.retrieval_top ? e.retrieval_top.title : '') + '</span>' : '') +
            ' <b>' + esc(e.question) + '</b><br><span class="muted small">' + esc(when(e.at)) + ' · ' + esc(e.role === 'admin' ? 'أدمن' : 'موظف') + '</span></span></div>';
        }).join('') : '<p class="muted">لا توجد أحداث مطابقة.</p>');
      }).catch(function () { $('#evList', box).innerHTML = '<p class="muted">تعذر تحميل السجل (اتصال).</p>'; });
    }
    $('#evType', box).addEventListener('change', load);
    $('#evFalse', box).addEventListener('change', load);
    load();
  }

  /* overview KPI strip (called by admin overview) */
  function renderKbKpis(el) {
    if (!el) return;
    kbGet('view=counts').then(function (out) {
      if (!out.ok) { el.innerHTML = ''; return; }
      var c = out.j.counts || {};
      var bst = c.by_state || {};
      el.innerHTML = '<h3 class="h-sec" style="margin-top:14px">🧠 صحة قاعدة المعرفة</h3><div class="grid cols3">' +
        '<div><div class="muted small">حقائق سارية</div><div class="statnum">' + esc(bst.current || 0) + '</div></div>' +
        '<div><div class="muted small">غير سارية</div><div class="statnum">' + esc((bst.expired || 0) + (bst.future || 0) + (bst.withdrawn || 0)) + '</div></div>' +
        '<div><div class="muted small">تعارضات مفتوحة</div><div class="statnum">' + esc(c.conflicts_open) + '</div></div>' +
        '<div><div class="muted small">قائمة المراجعة</div><div class="statnum">' + esc((c.queue && (c.queue.docs_pending + c.queue.teeg + c.queue.drafts)) || 0) + '</div></div>' +
        '<div><div class="muted small">باقات بدون سعر</div><div class="statnum">' + esc(c.missing_price) + '</div></div>' +
        '<div><div class="muted small">إصدار المعرفة</div><div class="statnum" style="font-size:14px">' + esc(out.j.kb_version) + '</div></div></div>';
    }).catch(function () { el.innerHTML = ''; });
  }

  /* ---------------- Phase 10: Backup & restore drill ---------------- */
  var bkEl = null, bkCtx = null, bkList = [];
  function renderBackup(el, ctx) {
    bkEl = el; bkCtx = ctx;
    el.innerHTML = '<div class="card"><h2 class="h-sec">💾 النسخ الاحتياطي والاستعادة</h2>' +
      '<p class="muted">نسخة كاملة من حالة السيرفر (الحقائق والتعديلات، سجل التدقيق، بلاغات المساعد، المستندات، بيانات النماذج) في ملف واحد موقّع ببصمة SHA-256 لكل قسم. نسخة مجدولة يوميًا، وبنحتفظ بآخر 14 نسخة. <b>تدريب الاستعادة</b> بيجرب الاستعادة على مساحة مؤقتة من غير ما يمس بيانات الإنتاج. الاستعادة الفعلية محتاجة كتابة كلمة «استعادة» ورقم النسخة بالظبط.</p>' +
      '<div class="actions"><button class="btn sm" id="bkCreate">إنشاء نسخة دلوقتي</button>' +
      '<button class="btn secondary sm" id="bkReload">تحديث القائمة</button></div>' +
      '<div id="bkBox"><p class="muted small" role="status">⏳ جارٍ تحميل النسخ…</p></div>' +
      '<div id="bkResult" aria-live="polite"></div></div>';
    $('#bkCreate', el).onclick = function () {
      bkResult('<p class="muted small" role="status">⏳ جارٍ إنشاء النسخة…</p>');
      api('api/backup', { op: 'create' }).then(function (out) {
        if (!out.ok) { bkResult('<p class="muted" role="alert">تعذر إنشاء النسخة.</p>'); return; }
        bkResult('<p role="status">اتعملت نسخة <b>' + esc(out.j.backup.id) + '</b> ✅ (إصدار المعرفة ' + esc(out.j.backup.kb_version) + ')</p>');
        loadBackups();
      }).catch(function () { bkResult('<p class="muted" role="alert">تعذر إنشاء النسخة (اتصال).</p>'); });
    };
    $('#bkReload', el).onclick = loadBackups;
    loadBackups();
  }
  function bkResult(html) { var r = bkEl && $('#bkResult', bkEl); if (r) r.innerHTML = html; }
  function loadBackups() {
    var box = bkEl && $('#bkBox', bkEl);
    if (!box) return;
    api('api/backup').then(function (out) {
      if (!out.ok) { box.innerHTML = '<p class="muted" role="alert">تعذر تحميل النسخ الاحتياطية.</p>'; return; }
      bkList = out.j.backups || [];
      if (!bkList.length) { box.innerHTML = '<p class="muted small">لسه مفيش نسخ — اعمل أول نسخة من الزر اللي فوق.</p>'; return; }
      box.innerHTML = bkList.map(function (b) {
        var c = b.counts || {};
        return '<div class="kv"><span><b>' + esc(b.id) + '</b> <span class="badge">' + esc(b.trigger === 'scheduled' ? 'مجدولة' : 'يدوية') + '</span><br>' +
          '<span class="muted small">' + esc(String(b.created_at || '').slice(0, 16).replace('T', ' ')) + ' · معرفة ' + esc(b.kb_version) + ' · حقائق ' + esc(c.fact_records || 0) + ' · بلاغات ' + esc(c.feedback || 0) + ' · مستندات ' + esc(c.documents || 0) + '</span></span>' +
          '<span class="actions"><button class="btn ghost sm" data-bkdrill="' + esc(b.id) + '">تدريب استعادة</button>' +
          '<button class="btn ghost sm" data-bkdl="' + esc(b.id) + '">تنزيل</button>' +
          '<button class="btn ghost sm" data-bkrestore="' + esc(b.id) + '">استعادة للإنتاج</button></span></div>';
      }).join('');
      $all('[data-bkdrill]', box).forEach(function (btn) {
        btn.onclick = function () {
          bkResult('<p class="muted small" role="status">⏳ جارٍ تدريب الاستعادة…</p>');
          api('api/backup', { op: 'drill', id: btn.dataset.bkdrill }).then(function (out) {
            var d = out.j && out.j.drill;
            if (!d) { bkResult('<p class="muted" role="alert">تعذر التدريب.</p>'); return; }
            var checks = (d.checks || []).map(function (ch) { return '<div class="kv"><span>' + esc(ch.name) + '</span><b>' + (ch.ok ? '✅' : '❌') + '</b></div>'; }).join('');
            bkResult('<div role="status"><p>' + (d.ok ? '✅ التدريب نجح' : '❌ التدريب فشل') + ' — ' + esc(d.duration_ms) + ' مللي ثانية. ' + esc(d.note || '') + '</p>' + checks + '</div>');
          }).catch(function () { bkResult('<p class="muted" role="alert">تعذر التدريب (اتصال).</p>'); });
        };
      });
      $all('[data-bkdl]', box).forEach(function (btn) {
        btn.onclick = function () {
          fetch('api/backup?view=download&id=' + encodeURIComponent(btn.dataset.bkdl), { headers: headers() }).then(function (r) {
            if (!r.ok) throw new Error('dl');
            return r.json();
          }).then(function (j) {
            var b = new Blob([JSON.stringify(j.bundle, null, 1)], { type: 'application/json' });
            var a = document.createElement('a'); a.href = URL.createObjectURL(b);
            a.download = 'we-backup-' + btn.dataset.bkdl + '.json';
            document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 400);
            toast('اتنزّلت النسخة الاحتياطية ✅');
          }).catch(function () { toast('تعذر التنزيل'); });
        };
      });
      $all('[data-bkrestore]', box).forEach(function (btn) {
        btn.onclick = function () {
          var id = btn.dataset.bkrestore;
          bkResult('<div class="alert warn"><p><b>استعادة للإنتاج — ' + esc(id) + '</b></p>' +
            '<p class="muted small">الاستعادة هتستبدل الحقائق والبلاغات والمستندات الحالية بحالة النسخة دي. سجل التدقيق مش بيتمسح — بيتسجل فيه حدث الاستعادة. اكتب كلمة «استعادة» ورقم النسخة للتأكيد:</p>' +
            '<div class="actions"><input id="bkConfirm" aria-label="كلمة التأكيد" placeholder="استعادة">' +
            '<input id="bkConfirmId" aria-label="رقم النسخة" placeholder="' + esc(id) + '">' +
            '<button class="btn sm" id="bkDoRestore">تنفيذ الاستعادة</button></div></div>');
          $('#bkDoRestore', bkEl).onclick = function () {
            api('api/backup', { op: 'restore', id: id, confirm: $('#bkConfirm', bkEl).value, confirm_id: $('#bkConfirmId', bkEl).value }).then(function (out) {
              if (!out.ok) { bkResult('<p class="muted" role="alert">' + esc((out.j && out.j.error) || 'الاستعادة مرفوضة') + '</p>'); return; }
              bkResult('<p role="status">✅ اتستعيدت النسخة ' + esc(id) + ' — إصدار المعرفة دلوقتي ' + esc(out.j.restored.kb_version) + '. حدّث الصفحة عشان تشوف الحالة المستعادة.</p>');
              loadBackups();
            }).catch(function () { bkResult('<p class="muted" role="alert">تعذر الاستعادة (اتصال).</p>'); });
          };
        };
      });
    }).catch(function () { box.innerHTML = '<p class="muted" role="alert">تعذر تحميل النسخ (اتصال).</p>'; });
  }


  /*TEXT-REGISTRY-EXCLUDE*/
  /* ---------------- 5.0-7: AI Quality & Learning Center (admin only) ----------------
     12 independent metrics (own num/den each, never one aggregate),
     trend vs pinned phase baselines, failing-case drill-down
     (Development cases only), and the structured error-log review
     queue fed by «إجابة غلط؟» reports. Approving a correction mints
     a permanent test-case record only — it never edits knowledge. */
  var QL_STATUS_AR = { review: 'قيد المراجعة', confirmed: 'عيب مؤكد', rejected: 'ليس عيبًا', approved: 'تصحيح معتمد (حالة اختبار)', resolved: 'اتحل' };
  function qlGet(qs) { return api('api/quality?' + qs); }
  function qlPost(body) { return api('api/quality', body); }
  /* Sub-metric detail always rendered under the headline — a strong
     guard/honesty number must never hide weak answer accuracy, the
     weakest entity slot, or code accuracy behind it. */
  var QL_SLOT_AR = { service_line: 'خط الخدمة', category: 'الفئة', payment_type: 'الدفع',
    system_id: 'النظام', product_id: 'المنتج', operation: 'العملية' };
  function qlDetail(m) {
    var d = m.detail;
    if (!d) return '';
    var parts = [];
    var nd = function (x) { return x.num + '/' + x.den; };
    if (d.answer_ok) parts.push('إجابة صحيحة ' + nd(d.answer_ok));
    if (d.strict_pass) parts.push('نجاح صارم ' + nd(d.strict_pass));
    if (d.correct_abstention) parts.push('امتناع صحيح ' + nd(d.correct_abstention));
    if (d.false_abstention) parts.push('امتناع خاطئ ' + nd(d.false_abstention));
    if (d.per_number) parts.push('لكل رقم ' + nd(d.per_number));
    if (d.code) parts.push('أكواد ' + nd(d.code));
    if (d.slots) Object.keys(d.slots).forEach(function (k) {
      parts.push((QL_SLOT_AR[k] || k) + ' ' + nd(d.slots[k]));
    });
    return parts.length ? '<br><span class="muted small">' + esc(parts.join(' · ')) + '</span>' : '';
  }
  function renderQuality(el, ctx) {
    el.innerHTML = '<div class="card"><h2 class="h-sec">📐 مركز الجودة والتعلم</h2>' +
      '<p class="muted">قياس مستقل لكل طبقة من حالات التطوير الموثقة — كل مقياس برقمه ومقامه، من غير رقم إجمالي واحد يخبي الضعف. ' +
      'بلاغات «إجابة غلط؟» بتوصل هنا في قائمة مراجعة: أكّد العيب واكتب المتوقع والسبب الجذري، واعتماد التصحيح بيحوّله لحالة اختبار دائمة بس — مش بيعدّل أي معرفة رسمية لوحده.</p>' +
      '<div id="qlBox"><p class="muted small" role="status">⏳ جارٍ تحميل مقاييس الجودة…</p></div></div>';
    loadQuality(el);
  }
  function loadQuality(el) {
    var box = $('#qlBox', el);
    Promise.all([qlGet('view=metrics'), qlGet('view=errors&limit=50')]).then(function (res) {
      if (!res[0].ok) { box.innerHTML = '<p class="muted" role="alert">تعذر تحميل مقاييس الجودة.</p>'; return; }
      box.innerHTML = qualityHtml(res[0].j, res[1].ok ? res[1].j : { errors: [], total: 0 });
      bindQuality(el);
    }).catch(function () { box.innerHTML = '<p class="muted" role="alert">تعذر تحميل مقاييس الجودة (اتصال).</p>'; });
  }
  function qualityHtml(out, errOut) {
    var q = out.quality || {};
    var phases = q.trend || [];
    var basePhase = phases.length ? phases[phases.length - 1] : null;
    var h = '<p class="muted small">المصدر: ' + esc(q.source_type_ar || 'قياس موثق') + ' · آخر مراجعة: ' + esc(q.last_reviewed || '—') +
      (q.benchmark_pass ? ' · نجاح حالات التطوير: <b>' + esc(q.benchmark_pass.num) + '/' + esc(q.benchmark_pass.den) + ' (' + esc(q.benchmark_pass.pct) + '%)</b>' : '') +
      ' · قائمة المراجعة المفتوحة: <b>' + esc(out.review_queue_open || 0) + '</b></p>';
    if (phases.length) {
      h += '<p class="muted small">الاتجاه مقابل الأسس المثبتة: ' + phases.map(function (p) {
        var pct = p.benchmark_pass ? p.benchmark_pass.pct : p.benchmark_pct;
        return esc(p.phase) + ' = ' + esc(pct) + '%';
      }).join(' ← ') + '</p>';
    }
    h += '<div class="tablewrap"><table class="tbl"><thead><tr><th>المقياس</th><th>القيمة</th><th>البسط/المقام</th><th>مقابل الأساس المثبت</th><th>حالات فاشلة</th></tr></thead><tbody>';
    (q.metrics || []).forEach(function (m) {
      var val = m.id === 'latency'
        ? 'p50 ' + esc(m.p50_ms) + 'ms · p95 ' + esc(m.p95_ms) + 'ms'
        : esc(m.pct) + '%';
      var nd = m.id === 'latency' ? ('n=' + esc(m.den)) : (esc(m.num) + '/' + esc(m.den));
      var delta = '—';
      var bm = basePhase && basePhase.metrics ? basePhase.metrics[m.id] : null;
      if (bm && m.id !== 'latency' && bm.pct != null && m.pct != null) {
        var d = Math.round((m.pct - bm.pct) * 100) / 100;
        delta = (d > 0 ? '+' : '') + d + ' نقطة';
      } else if (bm && m.id === 'latency' && bm.p95_ms != null) {
        delta = 'p95 أساس ' + esc(bm.p95_ms) + 'ms';
      }
      var drill = '0';
      if (m.failing_total > 0) {
        drill = '<details><summary>' + esc(m.failing_total) + ' حالة</summary><ul class="small">' +
          (m.failing_cases || []).map(function (c) {
            return '<li><b dir="ltr">' + esc(c.id) + '</b> — ' + esc(c.phrasing) +
              (c.attribution ? ' <span class="muted">(' + esc(c.attribution) + ')</span>' : '') + '</li>';
          }).join('') + '</ul></details>';
      }
      h += '<tr><td><b>' + esc(m.label_ar) + '</b><br><span class="muted small">' + esc(m.source_ar) + '</span>' + qlDetail(m) + '</td>' +
        '<td><b>' + val + '</b></td><td dir="ltr">' + nd + '</td><td>' + delta + '</td><td>' + drill + '</td></tr>';
    });
    h += '</tbody></table></div>';
    h += '<h3 class="h-sec">🧾 سجل الأخطاء وقائمة المراجعة (' + esc(errOut.total || 0) + ')</h3>';
    var errs = errOut.errors || [];
    if (!errs.length) h += '<p class="muted">لا توجد أخطاء مسجلة بعد — بلاغات «إجابة غلط؟» هتظهر هنا تلقائيًا.</p>';
    errs.forEach(function (e) {
      h += '<div class="card" data-qlerr="' + esc(e.id) + '">' +
        '<p><span class="badge amber">' + esc(QL_STATUS_AR[e.status] || e.status) + '</span> ' +
        '<b>' + esc(e.phrasing) + '</b></p>' +
        '<p class="muted small">الفعلي: ' + esc(e.actual || '—') + ' · الطبقة: ' + esc(FB_LAYER_AR[e.layer] || e.layer) +
        ' · الشكل: ' + esc(e.conversation_shape) + ' · ' + esc(when(e.timestamp)) +
        (e.regression_test_id ? ' · حالة اختبار: <b dir="ltr">' + esc(e.regression_test_id) + '</b>' : '') + '</p>' +
        (e.status === 'review' || e.status === 'confirmed'
          ? '<label class="small">المتوقع <input type="text" data-qlf="expected" value="' + esc(e.expected || '') + '"></label> ' +
            '<label class="small">السبب الجذري <input type="text" data-qlf="root_cause" value="' + esc(e.root_cause || '') + '"></label> ' +
            '<label class="small">الطبقة <select data-qlf="layer">' +
            Object.keys(FB_LAYER_AR).concat(['unclassified']).map(function (l) {
              return '<option value="' + esc(l) + '"' + (e.layer === l ? ' selected' : '') + '>' + esc(FB_LAYER_AR[l] || 'غير مصنفة') + '</option>';
            }).join('') + '</select></label>' +
            '<div class="actions"><button class="btn sm" data-qlact="confirm">تأكيد العيب</button>' +
            '<button class="btn sm secondary" data-qlact="approve">اعتماد التصحيح كحالة اختبار</button>' +
            '<button class="btn sm ghost" data-qlact="reject">ليس عيبًا</button></div>'
          : '') +
        '</div>';
    });
    h += '<div class="actions"><button class="btn sm secondary" data-qlact="record-run">تسجيل تشغيل قياس</button></div>';
    return h;
  }
  function bindQuality(el) {
    $all('[data-qlact]', el).forEach(function (b) {
      b.onclick = function () {
        var act = b.dataset.qlact;
        if (act === 'record-run') {
          qlPost({ op: 'record-run' }).then(function (out) {
            toast(out.ok ? 'اتسجل تشغيل القياس ✅' : 'تعذر تسجيل التشغيل');
          });
          return;
        }
        var card = b.closest('[data-qlerr]');
        if (!card) return;
        var id = card.dataset.qlerr;
        var get = function (f) { var i = $('[data-qlf="' + f + '"]', card); return i ? i.value : ''; };
        var done = function (out, msg) {
          if (out.ok) { toast(msg); loadQuality(el); }
          else toast((out.j && out.j.error) || 'تعذر التنفيذ');
        };
        if (act === 'reject') {
          qlPost({ op: 'error-update', id: id, status: 'rejected' }).then(function (o) { done(o, 'اتسجل إنه ليس عيبًا'); });
        } else if (act === 'confirm') {
          qlPost({ op: 'error-update', id: id, status: 'confirmed', expected: get('expected'), root_cause: get('root_cause'), layer: get('layer') })
            .then(function (o) { done(o, 'اتأكد العيب ✅'); });
        } else if (act === 'approve') {
          qlPost({ op: 'error-update', id: id, status: 'confirmed', expected: get('expected'), root_cause: get('root_cause'), layer: get('layer') })
            .then(function (o) {
              if (!o.ok) { done(o, ''); return; }
              qlPost({ op: 'approve-correction', id: id }).then(function (o2) {
                done(o2, o2.ok ? 'اتعتمد التصحيح كحالة اختبار ' + o2.j.test_case.id + ' ✅' : '');
              });
            });
        }
      };
    });
  }

  /*/TEXT-REGISTRY-EXCLUDE*/
  var api2 = {
    renderKbManager: renderKbManager, renderConflicts: renderConflicts, renderQueue: renderQueue,
    renderAudit: renderAudit, renderKbKpis: renderKbKpis, openFact: openFact, openResolve: openResolve,
    renderHealth: renderHealth, renderAiFeedback: renderAiFeedback, renderBackup: renderBackup, renderQuality: renderQuality,
    _fmtVal: fmtVal, _STATUS_AR: STATUS_AR
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api2;
  root.WEKbAdmin = api2;
})(typeof window !== 'undefined' ? window : globalThis);
