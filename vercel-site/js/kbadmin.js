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
  var KIND_AR = { price: 'سعر', quota: 'سعة', code: 'كود', fee: 'رسم', procedure: 'إجراء', term: 'شرط', billing: 'فوترة', 'admin-fact': 'حقيقة إدارية' };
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
    if (r.kind === 'billing') {
      valueInput = '<select id="kfValue">' + Object.keys(GROUP_AR).map(function (g) {
        return '<option value="' + g + '"' + (r.value === g ? ' selected' : '') + '>' + GROUP_AR[g] + '</option>';
      }).join('') + '</select>';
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
      if (r.kind === 'billing' || isText || r.kind === 'code') body.value = v;
      else body.value = v;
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
              '<b>' + (resolved ? '✅ محسوم' : '⏳ قيد التأكيد') + '</b></div>' + conflictValuesHtml(c) +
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

  var api2 = {
    renderKbManager: renderKbManager, renderConflicts: renderConflicts, renderQueue: renderQueue,
    renderAudit: renderAudit, renderKbKpis: renderKbKpis, openFact: openFact, openResolve: openResolve,
    _fmtVal: fmtVal, _STATUS_AR: STATUS_AR
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api2;
  root.WEKbAdmin = api2;
})(typeof window !== 'undefined' ? window : globalThis);
