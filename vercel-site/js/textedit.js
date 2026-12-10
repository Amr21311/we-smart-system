/* WE Sales Hub — universal admin text editing (Amr, 2026-12-08).
   Every user-facing text is editable by the admin: wording + color +
   font size (11–32px floor enforced) + underline + bold.
   Mechanism:
   - Static UI texts get stable keys from the generated registry
     (js/text-registry.js, built by scripts/build-text-registry.js).
   - Data texts (system/package/coach/division fields) carry data-path
     keys in templates (data-tkey="sys:<id>:name_ar" etc.); a value-match
     safety net assigns the same data key wherever the exact data value
     renders without an explicit annotation.
   - The annotator wraps editable text nodes in span[data-tkey]; composed
     label+value nodes are split so only the static label part is wrapped
     (numbers/prices/codes stay data-bound and are never wrapped).
   - Overrides persist server-side via /api/text-overrides (admin writes,
     any signed-in role reads) and apply for every user. Override text is
     always rendered via textContent — markup stays inert.
   - Assistant answer bodies (.msg-body) are excluded: answer numbers are
     data-grounded and must never be text-edited. Chat chrome is editable. */
(function (root) {
  'use strict';

  var SIZE_MIN = 11, SIZE_MAX = 32;
  var registry = root.WETextRegistry || {};
  var overrides = {};
  var byNorm = {};        /* normalized static text -> key */
  var dataByValue = {};   /* normalized data value -> data key (unique values only) */
  var dataDefaults = {};  /* data key -> default text */
  var runtimeDefs = {};   /* dyn key -> default text */
  var staticByLen = [];   /* [norm, key] sorted longest-first for prefix/suffix match */
  var editMode = false;
  var busy = false;
  var loaded = false;
  var dataStamp = '';
  var observer = null;
  var pendingTimer = null;

  var EXCLUDE_SEL = '[data-noedit], [data-nkey], .msg-body, .we-money, .we-val, .we-valp, .we-moneyline, .bigcode, bdi, script, style, noscript, textarea, select, option, svg, .te-sheet, .te-toggle-btn';
  var NUMERIC_RE = /^[\d\u0660-\u0669\s.,:%+\-–—/()#*•·|×x]+$/;
  var LETTER_RE = /[A-Za-z\u0600-\u06FF]/;

  function normalize(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  function clampSize(n) { n = Math.round(Number(n) || 16); return Math.min(SIZE_MAX, Math.max(SIZE_MIN, n)); }
  function dynKey(norm) {
    var h = 5381;
    for (var i = 0; i < norm.length; i++) h = ((h << 5) + h + norm.charCodeAt(i)) >>> 0;
    return 'd' + h.toString(16);
  }
  function isAdmin() {
    try { var s = root.WEAuth && WEAuth.getSession && WEAuth.getSession(); return !!(s && s.role === 'admin'); } catch (e) { return false; }
  }
  function hasSession() {
    try { return !!(root.WEAuth && WEAuth.getSession && WEAuth.getSession()); } catch (e) { return false; }
  }
  function toast(msg) { try { if (root.WEUI && WEUI.toast) WEUI.toast(msg); } catch (e) {} }

  /* ---------- registry indexes ---------- */
  function buildStaticIndex() {
    byNorm = {}; staticByLen = [];
    Object.keys(registry).forEach(function (k) {
      var norm = normalize(registry[k]);
      if (!norm) return;
      if (!byNorm[norm]) byNorm[norm] = k;
      staticByLen.push([norm, k]);
    });
    staticByLen.sort(function (a, b) { return b[0].length - a[0].length; });
  }

  /* Data-value index: unique data texts map to their data-path key so any
     render spot showing the exact value becomes editable under the same
     key. Ambiguous values (same text on several entities) are left to
     explicit template annotation / dynamic keys. */
  function buildDataIndex() {
    var S = root.WEStore;
    if (!S || !S.state || !S.state.K) return;
    var stamp = '';
    try {
      stamp = JSON.stringify([
        (S.state.K.systems || []).length,
        Object.keys(S.state.admin.pkgOverrides || {}).length,
        Object.keys(S.state.admin.sysOverrides || {}).length,
        (S.state.admin.addedSystems || []).length,
        Object.keys(S.state.admin.sysCustomFields || {}).length,
        Object.keys(S.state.admin.pkgCustomFields || {}).length
      ]);
    } catch (e) {}
    if (stamp === dataStamp && Object.keys(dataDefaults).length) return;
    var counts = {}, firstKey = {};
    var newDefaults = {};
    function add(value, key) {
      var norm = normalize(value);
      if (!norm || norm.length < 2 || !LETTER_RE.test(norm)) return;
      if (NUMERIC_RE.test(norm)) return;
      counts[norm] = (counts[norm] || 0) + 1;
      if (!firstKey[norm]) firstKey[norm] = key;
      if (!newDefaults[key]) newDefaults[key] = String(value);
    }
    try {
      (S.state.K.divisions || []).forEach(function (d) {
        add(d.name_ar, 'div:' + d.id + ':name_ar');
        add(d.name_en, 'div:' + d.id + ':name_en');
        add(d.desc, 'div:' + d.id + ':desc');
      });
      S.getSystems(true).forEach(function (sys) {
        add(sys.name_ar, 'sys:' + sys.id + ':name_ar');
        add(sys.name_en, 'sys:' + sys.id + ':name_en');
        add(sys.description, 'sys:' + sys.id + ':description');
        add(sys.availability_note, 'sys:' + sys.id + ':availability_note');
        (sys.system_features || []).forEach(function (f, i) { add(f, 'sys:' + sys.id + ':feat:' + i); });
        (sys.conditions || []).forEach(function (f, i) { add(f, 'sys:' + sys.id + ':cond:' + i); });
        (sys.source_notes || []).forEach(function (f, i) { add(f, 'sys:' + sys.id + ':snote:' + i); });
        (sys.fees || []).forEach(function (f, i) {
          add(f.name, 'fee:' + sys.id + ':' + i + ':name');
          add(f.note || f.notes, 'fee:' + sys.id + ':' + i + ':notes');
        });
        (sys.codes || []).forEach(function (c, i) { add(c.service || c.desc, 'code:' + sys.id + ':' + i + ':service'); });
        (sys.procedures || []).forEach(function (p, i) {
          add(p.title, 'proc:' + sys.id + ':' + i + ':title');
          add(p.notes, 'proc:' + sys.id + ':' + i + ':notes');
          (p.steps || []).forEach(function (s, j) { add(s, 'proc:' + sys.id + ':' + i + ':step:' + j); });
          (p.documents || []).forEach(function (s, j) { add(s, 'proc:' + sys.id + ':' + i + ':doc:' + j); });
        });
        (sys.faqs || []).forEach(function (f, i) {
          add(f.q, 'faq:' + sys.id + ':' + i + ':q');
          add(f.a, 'faq:' + sys.id + ':' + i + ':a');
        });
        (sys.installments || []).forEach(function (x, i) {
          add(x.device, 'inst:' + sys.id + ':' + i + ':device');
          add(x.note, 'inst:' + sys.id + ':' + i + ':note');
        });
        (sys.cross_refs || []).forEach(function (r, i) {
          if (r && typeof r === 'object') add(r.note, 'xref:' + sys.id + ':' + i + ':note');
        });
        (sys.packages || []).concat(sys.devices || []).forEach(function (p) {
          var e = S.effectivePackage(p);
          add(e.name, 'pkg:' + p.id + ':name');
          add(e.notes, 'pkg:' + p.id + ':notes');
          (e.features || []).forEach(function (f, i) { add(f, 'pkg:' + p.id + ':feat:' + i); });
        });
      });
      (S.state.K.general && S.state.K.general.fees || []).forEach(function (f, i) {
        add(f.name, 'genfee:' + i + ':name');
        add(f.notes || f.note, 'genfee:' + i + ':notes');
      });
      (S.state.K.general && S.state.K.general.codes || []).forEach(function (c, i) {
        add(c.service, 'gencode:' + i + ':service');
        add(c.category, 'gencode:' + i + ':category');
      });
      (S.state.K.general && S.state.K.general.procedures || []).forEach(function (p, i) {
        add(p.title, 'genproc:' + i + ':title');
        add(p.category, 'genproc:' + i + ':category');
        add(p.notes, 'genproc:' + i + ':notes');
        (p.steps || []).forEach(function (s, j) { add(s, 'genproc:' + i + ':step:' + j); });
        (p.documents || []).forEach(function (s, j) { add(s, 'genproc:' + i + ':doc:' + j); });
      });
      (S.state.K.general && S.state.K.general.forms || []).forEach(function (f) {
        add(f.title, 'form:' + f.id + ':title');
        add(f.purpose, 'form:' + f.id + ':purpose');
        add(f.notes, 'form:' + f.id + ':notes');
        (f.documents || []).forEach(function (s, j) { add(s, 'form:' + f.id + ':doc:' + j); });
        (f.fields || []).forEach(function (s, j) { add(s, 'form:' + f.id + ':field:' + j); });
      });
      var co = S.coach && S.coach();
      if (co) {
        add(co.intro, 'coach:intro');
        (co.categories || []).forEach(function (c) { add(c.name || c.label, 'coach:cat:' + c.id + ':name'); });
        (co.daily_tips || []).forEach(function (t, i) { add(t, 'coach:tip:' + i); });
        (co.scenarios || []).forEach(function (sc) {
          add(sc.title, 'coach:' + sc.id + ':title');
          add(sc.goal, 'coach:' + sc.id + ':goal');
          add(sc.signs, 'coach:' + sc.id + ':signs');
          add(sc.source, 'coach:' + sc.id + ':source');
          (sc.steps || []).forEach(function (s, i) { add(s, 'coach:' + sc.id + ':step:' + i); });
          (sc.say || []).forEach(function (s, i) { add(s, 'coach:' + sc.id + ':say:' + i); });
          (sc.avoid || []).forEach(function (s, i) { add(s, 'coach:' + sc.id + ':avoid:' + i); });
        });
        (co.books || []).forEach(function (b, i) {
          add(b.title, 'coach:book:' + i + ':title');
          add(b.lesson, 'coach:book:' + i + ':lesson');
        });
      }
      /* admin custom fields (system + package) — editable like any data text */
      var scf = (S.state.admin && S.state.admin.sysCustomFields) || {};
      Object.keys(scf).forEach(function (sid) {
        (scf[sid] || []).forEach(function (f, i) {
          add(f.label, 'cust:sys:' + sid + ':' + i + ':label');
          add(f.value, 'cust:sys:' + sid + ':' + i + ':value');
        });
      });
      var pcf = (S.state.admin && S.state.admin.pkgCustomFields) || {};
      Object.keys(pcf).forEach(function (pid) {
        (pcf[pid] || []).forEach(function (f, i) {
          add(f.label, 'cust:pkg:' + pid + ':' + i + ':label');
          add(f.value, 'cust:pkg:' + pid + ':' + i + ':value');
        });
      });
      (S.state.K.usage_profiles || []).forEach(function (u) {
        add(u.label, 'wiz:prof:' + u.id + ':label');
      });
      (S.state.K.conflicts || []).forEach(function (c, i) {
        var cid = c.id || i;
        add(c.topic || c.title, 'conflict:' + cid + ':title');
        add(c.detail, 'conflict:' + cid + ':detail');
        add(c.adopted, 'conflict:' + cid + ':adopted');
        add(c.resolution, 'conflict:' + cid + ':resolution');
      });
    } catch (e) {
      /* partial build: keep the previous index and leave dataStamp unset
         so the next afterRender retries instead of freezing a half index */
      return;
    }
    dataDefaults = newDefaults;
    dataByValue = {};
    Object.keys(counts).forEach(function (norm) { if (counts[norm] === 1) dataByValue[norm] = firstKey[norm]; });
    dataStamp = stamp;
  }

  /* ---------- annotation ---------- */
  function excluded(el) {
    try { return !!(el && el.closest && el.closest(EXCLUDE_SEL)); } catch (e) { return false; }
  }
  function editableText(norm) {
    if (!norm || norm.length < 2) return false;
    if (!LETTER_RE.test(norm)) return false;
    if (NUMERIC_RE.test(norm)) return false;
    return true;
  }
  function matchKey(norm) {
    if (dataByValue[norm]) return { key: dataByValue[norm], data: true };
    if (byNorm[norm]) return { key: byNorm[norm], data: false };
    return null;
  }
  function wrapText(node, start, end, key, isData) {
    var raw = node.nodeValue;
    var doc = node.ownerDocument || root.document;
    var span = doc.createElement('span');
    span.setAttribute('data-tkey', key);
    if (isData) span.setAttribute('data-dtext', '1');
    span.textContent = raw.slice(start, end);
    span.dataset.tdef = raw.slice(start, end);
    var parent = node.parentNode;
    if (!parent) return null;
    var after = null;
    if (end < raw.length) { after = doc.createTextNode(raw.slice(end)); parent.insertBefore(after, node.nextSibling); }
    parent.insertBefore(span, node.nextSibling);
    if (start > 0) node.nodeValue = raw.slice(0, start); else parent.removeChild(node);
    return after;
  }
  function processTextNode(node) {
    var raw = node.nodeValue;
    if (!raw) return;
    var lead = raw.match(/^\s*/)[0].length;
    var trail = raw.match(/\s*$/)[0].length;
    var core = raw.slice(lead, raw.length - trail);
    var norm = normalize(core);
    if (!editableText(norm)) return;
    var m = matchKey(norm);
    if (m) { wrapText(node, lead, raw.length - trail, m.key, m.data); return; }
    /* composed label+value: wrap a static prefix, then reprocess rest */
    for (var i = 0; i < staticByLen.length; i++) {
      var seg = staticByLen[i][0];
      if (seg.length < 3 || seg.length >= norm.length) continue;
      if (norm.indexOf(seg) === 0) {
        var next = norm.charAt(seg.length);
        if (next === ' ' || /[\d:()\-–—،.]/.test(next)) {
          var rest = wrapText(node, lead, lead + seg.length, staticByLen[i][1], false);
          if (rest) processTextNode(rest);
          return;
        }
      }
    }
    for (var j = 0; j < staticByLen.length; j++) {
      var seg2 = staticByLen[j][0];
      if (seg2.length < 3 || seg2.length >= norm.length) continue;
      if (norm.slice(norm.length - seg2.length) === seg2) {
        var prev = norm.charAt(norm.length - seg2.length - 1);
        if (prev === ' ' || /[\d:()\-–—،.]/.test(prev)) {
          wrapText(node, raw.length - trail - seg2.length, raw.length - trail, staticByLen[j][1], false);
          return;
        }
      }
    }
    /* dynamic text not in the registry: still editable — but never wrap a
       number-bearing node wholesale (prices/quotas stay data-bound; only
       exact/prefix/suffix label matches above may touch such nodes) */
    if (/[\d\u0660-\u0669]/.test(norm)) return;
    var dk = dynKey(norm);
    if (!runtimeDefs[dk]) runtimeDefs[dk] = core;
    wrapText(node, lead, raw.length - trail, dk, false);
  }
  function annotateAttrs(el) {
    var kinds = [['placeholder', 'data-tkey-ph', 'tdefPh'], ['title', 'data-tkey-title', 'tdefTitle'], ['aria-label', 'data-tkey-al', 'tdefAl']];
    kinds.forEach(function (k) {
      if (el.getAttribute && el.getAttribute(k[1])) return;
      var v = el.getAttribute ? el.getAttribute(k[0]) : null;
      if (!v) return;
      var norm = normalize(v);
      if (!editableText(norm)) return;
      var m = matchKey(norm);
      var key = m ? m.key : dynKey(norm);
      if (!m && !runtimeDefs[key]) runtimeDefs[key] = v;
      el.setAttribute(k[1], key);
      el.dataset[k[2]] = v;
    });
  }
  function walk(node) {
    if (!node) return;
    if (node.nodeType === 3) {
      var p = node.parentNode;
      if (!p || p.nodeType !== 1) return;
      if (p.getAttribute && p.getAttribute('data-tkey')) return;
      if (excluded(p)) return;
      processTextNode(node);
      return;
    }
    if (node.nodeType !== 1) {
      var ch0 = node.childNodes ? Array.prototype.slice.call(node.childNodes) : [];
      ch0.forEach(walk);
      return;
    }
    var tag = (node.tagName || '').toUpperCase();
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'OPTION' || tag === 'SVG') return;
    if (excluded(node)) return;
    annotateAttrs(node);
    if (node.getAttribute && node.getAttribute('data-tkey')) {
      if (node.dataset.tdef == null) node.dataset.tdef = node.textContent;
      return;
    }
    var children = node.childNodes ? Array.prototype.slice.call(node.childNodes) : [];
    children.forEach(walk);
  }

  /* ---------- applying overrides ---------- */
  function defaultFor(key, el) {
    /* sliced renders (data-dslice: header one-liners, card excerpts) edit
       the FULL underlying text, never the truncated display copy */
    if (el && el.getAttribute && el.getAttribute('data-dslice') && dataDefaults[key] != null) return dataDefaults[key];
    if (el && el.dataset && el.dataset.tdef != null) return el.dataset.tdef;
    if (registry[key] != null) return registry[key];
    if (dataDefaults[key] != null) return dataDefaults[key];
    if (runtimeDefs[key] != null) return runtimeDefs[key];
    /* never open an empty editor over visible text */
    if (el && el.textContent) return el.textContent;
    return '';
  }
  function applyTo(el) {
    var key = el.getAttribute('data-tkey');
    if (!key) return;
    if (el.dataset.tdef == null) el.dataset.tdef = el.textContent;
    var ov = overrides[key];
    var def = el.dataset.tdef;
    if (ov && ov.text != null) {
      var txt = String(ov.text);
      var slice = el.getAttribute('data-dslice');
      if (slice) txt = txt.slice(0, parseInt(slice, 10) || txt.length);
      el.textContent = txt;
      el.dataset.tapplied = '1';
      el.style.whiteSpace = /\n/.test(txt) ? 'pre-line' : '';
    } else if (el.dataset.tapplied === '1') {
      /* only restore when an override was previously applied — never
         flatten template-annotated elements that carry child markup */
      el.textContent = def;
      el.dataset.tapplied = '';
      el.style.whiteSpace = '';
    }
    el.style.color = (ov && ov.color) ? ov.color : '';
    el.style.fontSize = (ov && ov.size != null) ? clampSize(ov.size) + 'px' : '';
    el.style.textDecoration = (ov && ov.underline === true) ? 'underline' : (ov && ov.underline === false) ? 'none' : '';
    el.style.fontWeight = (ov && ov.bold === true) ? '700' : (ov && ov.bold === false) ? '400' : '';
  }
  function applyAttrs(el) {
    var kinds = [['placeholder', 'data-tkey-ph', 'tdefPh'], ['title', 'data-tkey-title', 'tdefTitle'], ['aria-label', 'data-tkey-al', 'tdefAl']];
    kinds.forEach(function (k) {
      var key = el.getAttribute && el.getAttribute(k[1]);
      if (!key) return;
      var ov = overrides[key];
      if (ov && ov.text != null) el.setAttribute(k[0], String(ov.text));
      else if (el.dataset[k[2]] != null) el.setAttribute(k[0], el.dataset[k[2]]);
    });
  }
  function apply(rootEl) {
    if (!rootEl || !rootEl.querySelectorAll) return;
    Array.prototype.forEach.call(rootEl.querySelectorAll('[data-tkey]'), applyTo);
    Array.prototype.forEach.call(rootEl.querySelectorAll('[data-tkey-ph],[data-tkey-title],[data-tkey-al]'), applyAttrs);
  }
  function annotate(rootEl) { walk(rootEl); }

  /* ---------- loading / persistence ---------- */
  function authHeaders(extra) {
    var h = extra || {};
    try { if (root.WEAuth && WEAuth.authHeaders) return WEAuth.authHeaders(h); } catch (e) {}
    return h;
  }
  function cacheOverrides() {
    try { root.localStorage.setItem('wesmart.textOverrides', JSON.stringify(overrides)); } catch (e) {}
    /* editability audit: data-text edits overlay the effective data so
       search/comparison/assistant read the same edited text as cards */
    try { if (root.WEStore && WEStore.applyTextDataOverrides) WEStore.applyTextDataOverrides(overrides); } catch (e) {}
  }
  function loadCached() {
    try {
      var raw = root.localStorage.getItem('wesmart.textOverrides');
      if (raw) { var j = JSON.parse(raw); if (j && typeof j === 'object') overrides = j; }
    } catch (e) {}
  }
  function load() {
    if (typeof fetch !== 'function' || !hasSession()) { loadCached(); loadCachedNums(); applyNumOverrides(numOverrides); try { if (root.WEStore && WEStore.applyTextDataOverrides) WEStore.applyTextDataOverrides(overrides); } catch (e) {} return Promise.resolve(false); }
    return fetch('api/text-overrides', { headers: authHeaders({}) })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (j && j.ok && j.overrides) { overrides = j.overrides; loaded = true; cacheOverrides(); afterRender(); loadNums(); return true; }
        loadCached(); loadNums(); return false;
      }).catch(function () { loadCached(); loadNums(); return false; });
  }
  function saveOverride(key, body) {
    return fetch('api/text-overrides', {
      method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ key: key }, body))
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok && j.ok, j: j }; }); });
  }
  function resetOverride(key) {
    return fetch('api/text-overrides', {
      method: 'DELETE', headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ key: key })
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok && j.ok, j: j }; }); });
  }

  /* string-level substitution for programmatic texts (toasts, confirms) */
  function str(text) {
    var norm = normalize(text);
    if (!norm) return text;
    var key = dataByValue[norm] || byNorm[norm];
    if (key && overrides[key] && overrides[key].text != null) return String(overrides[key].text);
    var dk = dynKey(norm);
    if (overrides[dk] && overrides[dk].text != null) return String(overrides[dk].text);
    return text;
  }
  function dataText(key, fallback) {
    var ov = overrides[key];
    return (ov && ov.text != null) ? String(ov.text) : fallback;
  }

  /* ---------- admin toggle + editor ---------- */
  var SWATCHES = ['#5125A8', '#7029C7', '#B52A86', '#242331', '#6F6D7A', '#23845B', '#946219', '#C44444', '#FFFFFF', '#000000'];
  function ensureToggle() {
    var doc = root.document;
    if (!doc || doc.getElementById('textEditToggle')) return;
    var bar = doc.querySelector('.topbar');
    if (!bar) return;
    var btn = doc.createElement('button');
    btn.id = 'textEditToggle';
    btn.className = 'btn ghost sm te-toggle-btn';
    btn.setAttribute('aria-pressed', 'false');
    btn.title = 'تحرير النصوص';
    var ic = doc.createElement('span'); ic.textContent = '✏️';
    var lb = doc.createElement('span'); lb.className = 'te-toggle-lbl'; lb.textContent = 'تحرير النصوص';
    btn.appendChild(ic); btn.appendChild(lb);
    btn.addEventListener('click', function () { setEditMode(!editMode); });
    var acct = doc.getElementById('acctWrap');
    if (acct && acct.parentNode === bar) bar.insertBefore(btn, acct); else bar.appendChild(btn);
  }
  function syncToggle() {
    ensureToggle();
    var btn = root.document && root.document.getElementById('textEditToggle');
    if (!btn) return;
    btn.style.display = isAdmin() ? '' : 'none';
    if (!isAdmin() && editMode) setEditMode(false);
  }
  function setEditMode(on) {
    editMode = !!on && isAdmin();
    if (root.document && root.document.body) root.document.body.classList.toggle('textedit-on', editMode);
    var btn = root.document && root.document.getElementById('textEditToggle');
    if (btn) { btn.setAttribute('aria-pressed', editMode ? 'true' : 'false'); btn.classList.toggle('te-on', editMode); }
    if (editMode) toast('وضع تحرير النصوص شغال — دوس على أي نص لتعديله ✏️');
  }

  function el(tag, cls, text) {
    var n = root.document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function closeEditor() {
    var s = root.document.getElementById('textEditSheet');
    if (s) s.remove();
  }
  function openEditor(key, targetEl, attrKind, onDone) {
    if (!isAdmin() || !key) return;
    closeEditor();
    var doc = root.document;
    var ov = overrides[key] || {};
    var defText = defaultFor(key, targetEl);
    var curText = ov.text != null ? String(ov.text) : defText;
    var cs = null;
    try { if (targetEl && root.getComputedStyle) cs = root.getComputedStyle(targetEl); } catch (e) {}
    var initSize = ov.size != null ? clampSize(ov.size) : clampSize(cs ? parseInt(cs.fontSize, 10) : 16);
    var initUnderline = ov.underline != null ? ov.underline === true : !!(cs && /underline/.test(cs.textDecorationLine || cs.textDecoration || ''));
    var initBold = ov.bold != null ? ov.bold === true : !!(cs && (parseInt(cs.fontWeight, 10) >= 600 || cs.fontWeight === 'bold'));
    var chosenColor = ov.color || '';
    var colorDirty = false, sizeDirty = false;

    var overlay = el('div', 'te-overlay'); overlay.id = 'textEditSheet';
    var sheet = el('div', 'te-sheet card');
    sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-label', 'تحرير النص');
    var head = el('div', 'te-head');
    head.appendChild(el('b', null, '✏️ تحرير النص'));
    var keyLbl = el('span', 'muted small te-key', key);
    head.appendChild(keyLbl);
    var xBtn = el('button', 'btn ghost sm', '✕'); xBtn.type = 'button';
    xBtn.addEventListener('click', closeEditor);
    head.appendChild(xBtn);
    sheet.appendChild(head);

    var ta = el('textarea', 'te-text'); ta.value = curText; ta.rows = 3; ta.dir = 'rtl';
    ta.setAttribute('aria-label', 'النص');
    sheet.appendChild(ta);

    var prevWrap = el('div', 'te-preview-wrap');
    prevWrap.appendChild(el('span', 'muted small', 'معاينة: '));
    var prev = el('span', 'te-preview', curText || 'نص');
    prevWrap.appendChild(prev);
    sheet.appendChild(prevWrap);

    var colorRow = el('div', 'te-row');
    colorRow.appendChild(el('span', 'te-lbl', 'اللون'));
    var swWrap = el('span', 'te-swatches');
    SWATCHES.forEach(function (c) {
      var b = el('button', 'te-sw'); b.type = 'button'; b.title = c;
      b.style.background = c;
      if (chosenColor && chosenColor.toLowerCase() === c.toLowerCase()) b.classList.add('sel');
      b.addEventListener('click', function () {
        chosenColor = c; colorDirty = true;
        Array.prototype.forEach.call(swWrap.children, function (x) { x.classList.remove('sel'); });
        b.classList.add('sel'); syncPreview();
      });
      swWrap.appendChild(b);
    });
    var custom = el('input', 'te-custom'); custom.type = 'color';
    custom.value = /^#[0-9a-fA-F]{6}$/.test(chosenColor) ? chosenColor : '#5125a8';
    custom.title = 'لون مخصص';
    custom.addEventListener('input', function () { chosenColor = custom.value; colorDirty = true; syncPreview(); });
    swWrap.appendChild(custom);
    var noColor = el('button', 'btn ghost sm', 'بدون لون'); noColor.type = 'button';
    noColor.addEventListener('click', function () { chosenColor = ''; colorDirty = true; syncPreview(); });
    swWrap.appendChild(noColor);
    colorRow.appendChild(swWrap);
    sheet.appendChild(colorRow);

    var sizeRow = el('div', 'te-row');
    sizeRow.appendChild(el('span', 'te-lbl', 'حجم الخط'));
    var range = el('input', 'te-range'); range.type = 'range';
    range.min = SIZE_MIN; range.max = SIZE_MAX; range.step = 1; range.value = initSize;
    var sizeVal = el('b', 'te-sizeval', initSize + 'px');
    range.addEventListener('input', function () { sizeDirty = true; sizeVal.textContent = range.value + 'px'; syncPreview(); });
    sizeRow.appendChild(range); sizeRow.appendChild(sizeVal);
    sheet.appendChild(sizeRow);

    var togRow = el('div', 'te-row');
    var uLbl = el('label', 'te-check');
    var uBox = el('input'); uBox.type = 'checkbox'; uBox.checked = initUnderline;
    uLbl.appendChild(uBox); uLbl.appendChild(el('span', null, 'تحته سطر'));
    var bLbl = el('label', 'te-check');
    var bBox = el('input'); bBox.type = 'checkbox'; bBox.checked = initBold;
    bLbl.appendChild(bBox); bLbl.appendChild(el('span', null, 'عريض'));
    uBox.addEventListener('change', syncPreview); bBox.addEventListener('change', syncPreview);
    togRow.appendChild(uLbl); togRow.appendChild(bLbl);
    sheet.appendChild(togRow);

    function syncPreview() {
      prev.textContent = ta.value || 'نص';
      prev.style.color = chosenColor || '';
      prev.style.fontSize = clampSize(range.value) + 'px';
      prev.style.textDecoration = uBox.checked ? 'underline' : 'none';
      prev.style.fontWeight = bBox.checked ? '700' : '400';
      prev.style.whiteSpace = /\n/.test(ta.value) ? 'pre-line' : '';
    }
    ta.addEventListener('input', syncPreview);
    syncPreview();

    var actions = el('div', 'actions te-actions');
    var saveBtn = el('button', 'btn', 'حفظ'); saveBtn.type = 'button';
    var resetBtn = el('button', 'btn secondary', 'استعادة الافتراضي'); resetBtn.type = 'button';
    var cancelBtn = el('button', 'btn ghost', 'إلغاء'); cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeEditor);
    saveBtn.addEventListener('click', function () {
      var body = {};
      var colorCleared = colorDirty && !chosenColor;
      if (ta.value !== defText) body.text = ta.value;
      if (colorDirty && chosenColor) body.color = chosenColor;
      if (sizeDirty) body.size = clampSize(range.value);
      if (uBox.checked !== initUnderline) body.underline = uBox.checked;
      if (bBox.checked !== initBold) body.bold = bBox.checked;
      /* keep previously-set style fields the admin did not touch */
      if (body.color === undefined && !colorCleared && ov.color) body.color = ov.color;
      if (body.size === undefined && ov.size != null) body.size = ov.size;
      if (body.underline === undefined && ov.underline != null) body.underline = ov.underline;
      if (body.bold === undefined && ov.bold != null) body.bold = ov.bold;
      if (body.text === undefined && ov.text != null) body.text = ov.text;
      if (!Object.keys(body).length) { toast('مفيش تغيير للحفظ'); return; }
      saveBtn.disabled = true;
      saveOverride(key, body).then(function (out) {
        saveBtn.disabled = false;
        if (!out.ok) { toast((out.j && out.j.error) || 'تعذر حفظ التعديل'); return; }
        overrides[key] = out.j.value; cacheOverrides();
        mirror(key, out.j.value);
        afterRender();
        closeEditor();
        toast('اتحفظ التعديل ✅');
        if (typeof onDone === 'function') onDone();
      }).catch(function () { saveBtn.disabled = false; toast('تعذر حفظ التعديل — اتأكد من الاتصال'); });
    });
    resetBtn.addEventListener('click', function () {
      resetBtn.disabled = true;
      resetOverride(key).then(function (out) {
        resetBtn.disabled = false;
        if (!out.ok) { toast((out.j && out.j.error) || 'تعذر الاستعادة'); return; }
        delete overrides[key]; cacheOverrides();
        mirror(key, null);
        closeEditor();
        if (/^(sys|pkg):/.test(key) && root.WEUI && WEUI.rerender) WEUI.rerender(); else afterRender();
        toast('رجع النص للافتراضي ✅');
        if (typeof onDone === 'function') onDone();
      }).catch(function () { resetBtn.disabled = false; toast('تعذر الاستعادة — اتأكد من الاتصال'); });
    });
    actions.appendChild(saveBtn); actions.appendChild(resetBtn); actions.appendChild(cancelBtn);
    sheet.appendChild(actions);
    overlay.appendChild(sheet);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) closeEditor(); });
    doc.body.appendChild(overlay);
    ta.focus();
  }
  function mirror(key, value) {
    try { if (typeof root.WETextMirror === 'function') root.WETextMirror(key, value); } catch (e) {}
  }

  /* Downward tap resolution: a finger tap often lands on the text
     container (paragraph padding, heading, list row, button) rather than
     the editable span itself. closest() only walks UP, so container taps
     used to do nothing. Resolve DOWN into the nearest text container's
     editable descendants, preferring the one under the tap point. */
  var TEXT_CONTAINER_SEL = 'p,h1,h2,h3,h4,li,td,th,summary,button,.kv,.v8-line,.alert,.kh-title,.kh-sub,.kh-body,.we-syshead,.we-pkg-head,.coach-say,.coach-avoid,.upd-item,.ia-tile,.chip,.badge';
  function rectContains(el, x, y) {
    try {
      var r = el.getBoundingClientRect && el.getBoundingClientRect();
      return !!(r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
    } catch (e) { return false; }
  }
  function pickDescendant(scope, sel, x, y) {
    if (!scope || !scope.querySelectorAll) return null;
    var list = scope.querySelectorAll(sel);
    if (!list.length) return null;
    if (x != null && y != null) {
      for (var i = 0; i < list.length; i++) if (rectContains(list[i], x, y)) return list[i];
      /* tap point known but inside no descendant: only fall back when the
         scope holds a single editable (unambiguous container tap) */
      return list.length === 1 ? list[0] : null;
    }
    return list[0];
  }
  function resolveDown(t, x, y) {
    if (excluded(t)) return null;
    var scope = null;
    try { scope = t.closest(TEXT_CONTAINER_SEL); } catch (e) {}
    if (!scope) scope = t;
    var n = pickDescendant(scope, '[data-nkey]', x, y);
    if (n) return { el: n, num: true };
    var tk = pickDescendant(scope, '[data-tkey]', x, y);
    if (tk) return { el: tk, num: false };
    return null;
  }

  function onDocClick(e) {
    if (!editMode) return;
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('.te-sheet') || t.closest('.te-toggle-btn')) return;
    var nhit = t.closest('[data-nkey]');
    if (nhit) {
      e.preventDefault(); e.stopPropagation();
      openNumEditor(nhit.getAttribute('data-nkey'), nhit);
      return;
    }
    var hit = t.closest('[data-tkey]');
    var attrKind = null;
    if (!hit) {
      hit = t.closest('[data-tkey-ph]'); if (hit) attrKind = 'placeholder';
    }
    if (!hit) { hit = t.closest('[data-tkey-title]'); if (hit) attrKind = 'title'; }
    if (!hit) { hit = t.closest('[data-tkey-al]'); if (hit) attrKind = 'aria-label'; }
    if (!hit) {
      var down = resolveDown(t, e.clientX, e.clientY);
      if (!down) return;
      e.preventDefault(); e.stopPropagation();
      if (down.num) openNumEditor(down.el.getAttribute('data-nkey'), down.el);
      else openEditor(down.el.getAttribute('data-tkey'), down.el, null);
      return;
    }
    e.preventDefault(); e.stopPropagation();
    var key = attrKind === 'placeholder' ? hit.getAttribute('data-tkey-ph')
      : attrKind === 'title' ? hit.getAttribute('data-tkey-title')
      : attrKind === 'aria-label' ? hit.getAttribute('data-tkey-al')
      : hit.getAttribute('data-tkey');
    openEditor(key, hit, attrKind);
  }

  /* ---------- numeric editing (admin number edits, 2026-12-08) ----------
     Tapping a rendered number in edit mode opens the numeric editor bound
     to its data field (data-nkey="pkg:<id>:price_incl" etc.). Saving writes
     server-side via /api/num-overrides (audit old->new) and mirrors into
     the EXISTING admin override system: package fields land in
     state.admin.pkgOverrides with source tag «تعديل أدمن — بيانات الشركة»;
     system fees/codes/installments/matrices rebuild sysOverrides arrays
     from base + active overrides; general fees/codes overlay the in-memory
     KB. Server facts overlay the same overrides (api/_kb.js), so the
     assistant and its guard use the edited figures. Derived displays
     (first payment, 12-month cost, unit price, VAT-derived incl price)
     recompute through the existing derivation code untouched. */
  var NUM_SOURCE_TAG = 'تعديل أدمن — بيانات الشركة';
  var numOverrides = {};
  var numsApplied = false;
  var pristineGeneral = null;
  var appliedPkgNumFields = {}; /* pkgId -> {field:1} written by num layer */

  var NUM_FIELD_LABELS = {
    price_incl: 'السعر شامل الضريبة', price_egp: 'السعر', price_excl: 'السعر قبل الضريبة',
    price_excl_monthly: 'السعر قبل الضريبة', setup_incl: 'رسوم التعاقد/التفعيل',
    deposit: 'التأمين', deposit_egp: 'التأمين', staff50_price_incl: 'السعر بعد خصم الموظفين 50%',
    quota_gb: 'السعة', quota_total_gb: 'السعة', quota_mb: 'السعة', mobile_internet_gb: 'سعة الإنترنت',
    mobile_internet_mb: 'سعة الإنترنت', home_internet_gb: 'سعة الإنترنت المنزلي',
    home_internet_super_gb: 'سعة الإنترنت المنزلي', adsl_gb: 'السعة', speed_mbps: 'السرعة',
    upload_mbps: 'سرعة الرفع', minutes_local_gov: 'الدقائق', minutes_local: 'الدقائق',
    minutes_other_mobile: 'دقائق الشبكات الأخرى', base_minutes_total: 'الدقائق',
    local_minutes_and_sms: 'الدقائق/الرسائل', minutes_free: 'الدقائق', units: 'الوحدات',
    voice_minutes: 'الدقائق', quota_sms: 'الرسائل', line_price: 'سعر الخط',
    cash_incl: 'السعر النقدي', down20: 'المقدم 20%', monthly12_down20: 'القسط الشهري (مقدم 20%)',
    down50: 'المقدم 50%', monthly12_down50: 'القسط الشهري (مقدم 50%)',
    amount: 'قيمة الرسم', code: 'الكود', cancel_code: 'كود الإلغاء', value: 'الكود'
  };
  var NUM_FIELD_UNITS = {
    price_incl: 'جنيه', price_egp: 'جنيه', price_excl: 'جنيه', price_excl_monthly: 'جنيه',
    setup_incl: 'جنيه', deposit: 'جنيه', deposit_egp: 'جنيه', staff50_price_incl: 'جنيه',
    quota_gb: 'جيجا', quota_total_gb: 'جيجا', quota_mb: 'ميجا', mobile_internet_gb: 'جيجا',
    mobile_internet_mb: 'ميجا', home_internet_gb: 'جيجا', home_internet_super_gb: 'جيجا',
    adsl_gb: 'جيجا', speed_mbps: 'ميجا', upload_mbps: 'ميجا', minutes_local_gov: 'دقيقة',
    minutes_local: 'دقيقة', minutes_other_mobile: 'دقيقة', base_minutes_total: 'دقيقة',
    local_minutes_and_sms: 'دقيقة/رسالة', minutes_free: 'دقيقة', units: 'وحدة',
    voice_minutes: 'دقيقة', quota_sms: 'رسالة', line_price: 'جنيه',
    cash_incl: 'جنيه', down20: 'جنيه', monthly12_down20: 'جنيه', down50: 'جنيه', monthly12_down50: 'جنيه',
    amount: 'جنيه'
  };

  function baseSystem(sysId) {
    var S = root.WEStore; if (!S || !S.state || !S.state.K) return null;
    return (S.state.K.systems || []).find(function (s) { return s.id === sysId; }) || null;
  }
  function basePackage(pkgId) {
    var S = root.WEStore; if (!S || !S.state || !S.state.K) return null;
    var found = null;
    (S.state.K.systems || []).forEach(function (s) {
      (s.packages || []).concat(s.devices || []).forEach(function (p) { if (p.id === pkgId) found = p; });
    });
    return found;
  }
  function resolvePkgWriteField(base, field) {
    if (!base) return field;
    if (field === 'quota_gb') return base.quota_total_gb != null ? 'quota_total_gb' : 'quota_gb';
    if (field === 'quota_mb') return base.quota_mb != null ? 'quota_mb' : (base.mobile_internet_mb != null ? 'mobile_internet_mb' : 'quota_mb');
    if (field === 'deposit') return base.deposit_egp != null ? 'deposit_egp' : 'deposit';
    return field;
  }
  function feeAmountField(f) { return f && f.amount_incl != null ? 'amount_incl' : 'amount'; }
  function cloneJson(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }

  /* Resolve a num key to editor metadata against live store state. */
  function numFieldMeta(key) {
    var S = root.WEStore; if (!S || !S.state || !S.state.K) return null;
    var parts = String(key).split(':');
    var kind = parts[0];
    if (kind === 'pkg' && parts.length === 3) {
      var bp = basePackage(parts[1]); if (!bp) return null;
      var ep = S.getPackage(parts[1]) || bp;
      var f = parts[2];
      var wf = resolvePkgWriteField(bp, f);
      var cur = f === 'quota_gb' ? S.quotaGB(ep) : (f === 'quota_mb' ? (ep.quota_mb != null ? ep.quota_mb : ep.mobile_internet_mb) : ep[wf]);
      var base = f === 'quota_gb' ? S.quotaGB(bp) : (f === 'quota_mb' ? (bp.quota_mb != null ? bp.quota_mb : bp.mobile_internet_mb) : bp[wf]);
      return {
        key: key, kind: (f === 'code' || f === 'cancel_code') ? 'code' : 'number',
        label: NUM_FIELD_LABELS[f] || f, unit: NUM_FIELD_UNITS[f] || '',
        current: cur != null ? cur : null, base: base != null ? base : null,
        entity: ep.name || parts[1], field: f, writeField: wf, pkgId: parts[1]
      };
    }
    if (kind === 'fee' && parts.length === 4) {
      var bs = baseSystem(parts[1]); if (!bs) return null;
      var bf = (bs.fees || [])[Number(parts[2])]; if (!bf) return null;
      var es = S.getSystems(true).find(function (s) { return s.id === parts[1]; });
      var ef = es && (es.fees || [])[Number(parts[2])];
      return { key: key, kind: 'number', label: 'قيمة الرسم', unit: 'جنيه', current: ef ? ef[feeAmountField(ef)] : null, base: bf[feeAmountField(bf)], entity: bf.name, field: 'amount', sysId: parts[1] };
    }
    if (kind === 'genfee' && parts.length === 3) {
      var gf = ((S.state.K.general || {}).fees || [])[Number(parts[1])]; if (!gf) return null;
      var pgf = pristineGeneral && (pristineGeneral.fees || [])[Number(parts[1])];
      return { key: key, kind: 'number', label: 'قيمة الرسم', unit: 'جنيه', current: gf[feeAmountField(gf)], base: pgf ? pgf[feeAmountField(pgf)] : gf[feeAmountField(gf)], entity: gf.name, field: 'amount' };
    }
    if (kind === 'inst' && parts.length === 4) {
      var bs2 = baseSystem(parts[1]); if (!bs2) return null;
      var bx = (bs2.installments || [])[Number(parts[2])]; if (!bx) return null;
      var es2 = S.getSystems(true).find(function (s) { return s.id === parts[1]; });
      var ex = es2 && (es2.installments || [])[Number(parts[2])];
      return { key: key, kind: 'number', label: NUM_FIELD_LABELS[parts[3]] || parts[3], unit: 'جنيه', current: ex ? ex[parts[3]] : null, base: bx[parts[3]], entity: bx.device, field: parts[3], sysId: parts[1] };
    }
    if (kind === 'code' && parts.length === 4) {
      var bs3 = baseSystem(parts[1]); if (!bs3) return null;
      var bc = (bs3.codes || [])[Number(parts[2])]; if (!bc) return null;
      var es3 = S.getSystems(true).find(function (s) { return s.id === parts[1]; });
      var ec = es3 && (es3.codes || [])[Number(parts[2])];
      return { key: key, kind: 'code', label: 'الكود', unit: '', current: ec ? ec.code : bc.code, base: bc.code, entity: bc.service || bc.desc || '', field: 'value', sysId: parts[1] };
    }
    if (kind === 'gencode' && parts.length === 3) {
      var gc = ((S.state.K.general || {}).codes || [])[Number(parts[1])]; if (!gc) return null;
      var pgc = pristineGeneral && (pristineGeneral.codes || [])[Number(parts[1])];
      return { key: key, kind: 'code', label: 'الكود', unit: '', current: gc.code, base: pgc ? pgc.code : gc.code, entity: gc.service || '', field: 'value' };
    }
    if (kind === 'matrix' && parts.length === 5) {
      var bs4 = baseSystem(parts[1]); if (!bs4 || !bs4.matrices) return null;
      var bm = bs4.matrices[parts[2]]; if (!bm || !bm.rows_super_gb) return null;
      var brow = bm.rows_super_gb[parts[3]]; if (!brow) return null;
      var es4 = S.getSystems(true).find(function (s) { return s.id === parts[1]; });
      var em = es4 && es4.matrices && es4.matrices[parts[2]];
      var erow = em && em.rows_super_gb && em.rows_super_gb[parts[3]];
      return { key: key, kind: 'number', label: 'سعر سوبر ' + parts[3] + ' جيجا — Gold ' + parts[4], unit: 'جنيه', current: erow ? erow[parts[4]] : brow[parts[4]], base: brow[parts[4]], entity: parts[2] === 'gold_home_staff50_price_incl' ? 'WE Gold Home بعد خصم الموظفين' : 'WE Gold Home قبل الخصم', field: parts[4], sysId: parts[1] };
    }
    return null;
  }

  function cacheNums() {
    try { root.localStorage.setItem('wesmart.numOverrides', JSON.stringify(numOverrides)); } catch (e) {}
  }
  function loadCachedNums() {
    try {
      var raw = root.localStorage.getItem('wesmart.numOverrides');
      if (raw) { var j = JSON.parse(raw); if (j && typeof j === 'object') numOverrides = j; }
    } catch (e) {}
  }

  /* Mirror the server override map into the existing admin override system. */
  function applyNumOverrides(map) {
    var S = root.WEStore;
    numOverrides = map || {};
    if (!S || !S.state || !S.state.K || !S.state.admin) return false;
    if (!pristineGeneral) pristineGeneral = S.baseGeneral ? S.baseGeneral() : cloneJson(S.state.K.general || {});
    var admin = S.state.admin;
    var todayStr = new Date().toISOString().slice(0, 10);

    /* packages -> pkgOverrides */
    var touchedPkgs = {};
    Object.keys(appliedPkgNumFields).forEach(function (id) { touchedPkgs[id] = 1; });
    var newApplied = {};
    Object.keys(numOverrides).forEach(function (key) {
      var parts = key.split(':');
      if (parts[0] !== 'pkg' || parts.length !== 3) return;
      var bp = basePackage(parts[1]); if (!bp) return;
      var wf = resolvePkgWriteField(bp, parts[2]);
      touchedPkgs[parts[1]] = 1;
      if (!newApplied[parts[1]]) newApplied[parts[1]] = {};
      newApplied[parts[1]][wf] = numOverrides[key].value;
    });
    Object.keys(touchedPkgs).forEach(function (id) {
      var entry = admin.pkgOverrides[id] || {};
      Object.keys(appliedPkgNumFields[id] || {}).forEach(function (f) { delete entry[f]; });
      var fields = newApplied[id] || {};
      Object.keys(fields).forEach(function (f) { entry[f] = fields[f]; });
      var hasData = Object.keys(entry).some(function (k) { return k.charAt(0) !== '_'; });
      if (hasData) {
        if (Object.keys(fields).length) { entry._source = NUM_SOURCE_TAG; entry._updated_at = todayStr; }
        admin.pkgOverrides[id] = entry;
      } else {
        delete admin.pkgOverrides[id];
      }
    });
    appliedPkgNumFields = {};
    Object.keys(newApplied).forEach(function (id) {
      appliedPkgNumFields[id] = {};
      Object.keys(newApplied[id]).forEach(function (f) { appliedPkgNumFields[id][f] = 1; });
    });

    /* system arrays -> sysOverrides (rebuilt from base + active overrides) */
    var sysTouched = {};
    Object.keys(numOverrides).forEach(function (key) {
      var parts = key.split(':');
      if ((parts[0] === 'fee' || parts[0] === 'inst' || parts[0] === 'code' || parts[0] === 'matrix') && parts[1]) sysTouched[parts[1]] = 1;
    });
    /* also rebuild systems whose arrays were previously num-written */
    Object.keys(admin.sysOverrides || {}).forEach(function (sid) {
      var so = admin.sysOverrides[sid];
      if (so && (so._numFees || so._numCodes || so._numInst || so._numMatrices)) sysTouched[sid] = 1;
    });
    Object.keys(sysTouched).forEach(function (sid) {
      var bs = baseSystem(sid); if (!bs) return;
      var so = admin.sysOverrides[sid] || {};
      /* Editor-owned arrays (saved by the system editor, no _num flag)
         are authoritative: numeric overrides overlay them by index but
         never rebuild them from base, and clearing the numeric layer
         leaves them untouched (editability audit fix). */
      function rebuild(arrName, flag, applyFn) {
        var has = Object.keys(numOverrides).some(function (k) { return applyFn.test(k); });
        var owned = Array.isArray(so[arrName]) && !so[flag];
        if (!has) { if (so[flag]) { delete so[arrName]; delete so[flag]; } return; }
        var arr = cloneJson(owned ? so[arrName] : (bs[arrName] || []));
        Object.keys(numOverrides).forEach(function (k) { applyFn.apply(k, arr, numOverrides[k].value); });
        so[arrName] = arr; if (!owned) so[flag] = 1;
      }
      rebuild('fees', '_numFees', {
        test: function (k) { return k.indexOf('fee:' + sid + ':') === 0; },
        apply: function (k, arr, v) { var i = Number(k.split(':')[2]); if (arr[i]) arr[i][feeAmountField(arr[i])] = v; }
      });
      rebuild('codes', '_numCodes', {
        test: function (k) { return k.indexOf('code:' + sid + ':') === 0; },
        apply: function (k, arr, v) { var i = Number(k.split(':')[2]); if (arr[i]) arr[i].code = v; }
      });
      rebuild('installments', '_numInst', {
        test: function (k) { return k.indexOf('inst:' + sid + ':') === 0; },
        apply: function (k, arr, v) { var p = k.split(':'); var i = Number(p[2]); if (arr[i]) arr[i][p[3]] = v; }
      });
      /* matrices */
      var hasMatrix = Object.keys(numOverrides).some(function (k) { return k.indexOf('matrix:' + sid + ':') === 0; });
      var matsOwned = so.matrices && !so._numMatrices;
      if (hasMatrix && bs.matrices) {
        var mats = cloneJson(matsOwned ? so.matrices : bs.matrices);
        Object.keys(numOverrides).forEach(function (k) {
          var p = k.split(':');
          if (p[0] === 'matrix' && p[1] === sid && mats[p[2]] && mats[p[2]].rows_super_gb && mats[p[2]].rows_super_gb[p[3]]) {
            mats[p[2]].rows_super_gb[p[3]][p[4]] = numOverrides[k].value;
          }
        });
        so.matrices = mats; if (!matsOwned) so._numMatrices = 1;
      } else if (so._numMatrices) { delete so.matrices; delete so._numMatrices; }
      if (Object.keys(so).length) admin.sysOverrides[sid] = so; else delete admin.sysOverrides[sid];
    });

    applyGeneralNums();

    if (S.saveAdmin) S.saveAdmin();
    if (S.refreshIndex) S.refreshIndex();
    /* Phase 2: the numeric mirror is part of the server-synced baseline,
       so classic-editor persists never mistake mirrored numbers for
       local edits (and never archive them server-side) */
    if (S.noteServerBaseline) S.noteServerBaseline();
    if (S.state) S.state._numSynced = true;
    cacheNums();
    numsApplied = true;
    return true;
  }

  /* General fees/codes numeric overlay. The store rebuilds K.general
     from base+overrides on every refresh (editability layer extras), so
     this re-applies the genfee/gencode values on top afterwards. */
  function applyGeneralNums() {
    var S = root.WEStore;
    if (!S || !S.state || !S.state.K || !S.state.K.general || !S.state.admin) return;
    if (!pristineGeneral) pristineGeneral = S.baseGeneral ? S.baseGeneral() : cloneJson(S.state.K.general || {});
    var go = S.state.admin.generalOverrides || {};
    var gFees = cloneJson(Array.isArray(go.fees) ? go.fees : (pristineGeneral.fees || []));
    var gCodes = cloneJson(Array.isArray(go.codes) ? go.codes : (pristineGeneral.codes || []));
    Object.keys(numOverrides).forEach(function (k) {
      var p = k.split(':');
      if (p[0] === 'genfee' && gFees[Number(p[1])]) gFees[Number(p[1])][feeAmountField(gFees[Number(p[1])])] = numOverrides[k].value;
      if (p[0] === 'gencode' && gCodes[Number(p[1])]) gCodes[Number(p[1])].code = numOverrides[k].value;
    });
    S.state.K.general.fees = gFees;
    S.state.K.general.codes = gCodes;
  }

  /* Re-mirror the current numeric map after the store replaces the admin
     layer with a fresh server copy (persistAdmin / refreshAdminLayer). */
  function reapplyNums() {
    appliedPkgNumFields = {};
    return applyNumOverrides(numOverrides);
  }

  function loadNums() {
    if (typeof fetch !== 'function' || !hasSession()) { applyNumOverrides(numOverrides); return Promise.resolve(false); }
    return fetch('api/num-overrides', { headers: authHeaders({}) })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (j && j.ok && j.overrides) {
          var had = Object.keys(numOverrides).length;
          applyNumOverrides(j.overrides);
          if (Object.keys(j.overrides).length || had) { if (root.WEUI && WEUI.rerender) WEUI.rerender(); }
          return true;
        }
        applyNumOverrides(numOverrides);
        return false;
      }).catch(function () { applyNumOverrides(numOverrides); return false; });
  }

  function saveNumOverride(key, value) {
    return fetch('api/num-overrides', {
      method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ key: key, value: value })
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok && j.ok, j: j }; }); });
  }
  function resetNumKey(key) {
    return fetch('api/num-overrides', {
      method: 'DELETE', headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ key: key })
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok && j.ok, j: j }; }); })
      .then(function (out) {
        if (!out.ok) return out;
        return resetOverride(key).catch(function () { return null; }).then(function () {
          delete overrides[key]; cacheOverrides();
          return loadNums().then(function () { return out; });
        });
      });
  }

  /* strict numeric parse — same rules as the admin-validation fix
     (WEAdmin.parseAdminNumber when available, local mirror otherwise) */
  function parseNumInput(raw) {
    if (root.WEAdmin && WEAdmin.parseAdminNumber) return WEAdmin.parseAdminNumber(raw);
    var s = String(raw == null ? '' : raw).trim()
      .replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); })
      .replace(/٫/g, '.').replace(/٬/g, '').replace(/\s+/g, '');
    if (s === '') return { ok: true, empty: true, value: null };
    if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(s)) return { ok: false, empty: false, value: null };
    var n = Number(s);
    if (!isFinite(n)) return { ok: false, empty: false, value: null };
    return { ok: true, empty: false, value: n };
  }
  function numInputError(meta, raw) {
    if (meta.kind === 'code') {
      var v = String(raw == null ? '' : raw).trim();
      if (!v) return 'قيمة «الكود» مطلوبة — ماينفعش تتساب فاضية.';
      if (!/^[^\s<>"'&\\][^<>"'&\\]{1,79}$/.test(v) || !/[\d*]/.test(v)) return 'قيمة «الكود» غير صالحة — اكتب الكود زي ما هو في السيستم (أرقام و* و#).';
      return '';
    }
    var r = parseNumInput(raw);
    var field = meta.field || 'price_incl';
    if (!r.ok) return (root.WEAdmin && WEAdmin.numericErrorMessage) ? WEAdmin.numericErrorMessage(field, 'not-a-number') : 'قيمة «' + meta.label + '» لازم تكون رقمًا صحيحًا — راجعها وحاول تاني.';
    if (r.empty) {
      if (meta.current != null && meta.current !== '') return (root.WEAdmin && WEAdmin.numericErrorMessage) ? WEAdmin.numericErrorMessage(field, 'price-required') : 'قيمة «' + meta.label + '» مطلوبة — ماينفعش تتساب فاضية.';
      return 'قيمة «' + meta.label + '» مطلوبة — اكتب الرقم الصح.';
    }
    if (r.value < 0) return (root.WEAdmin && WEAdmin.numericErrorMessage) ? WEAdmin.numericErrorMessage(field, 'negative') : 'قيمة «' + meta.label + '» لازم تكون صفر أو أكبر — القيم السالبة مش مسموحة.';
    return '';
  }

  function applyNumStyles(rootEl) {
    if (!rootEl || !rootEl.querySelectorAll) return;
    Array.prototype.forEach.call(rootEl.querySelectorAll('[data-nkey]'), function (el) {
      var ov = overrides[el.getAttribute('data-nkey')];
      el.style.color = (ov && ov.color) ? ov.color : '';
      el.style.fontSize = (ov && ov.size != null) ? clampSize(ov.size) + 'px' : '';
      el.style.textDecoration = (ov && ov.underline === true) ? 'underline' : (ov && ov.underline === false) ? 'none' : '';
      el.style.fontWeight = (ov && ov.bold === true) ? '700' : (ov && ov.bold === false) ? '400' : '';
    });
  }

  function openNumEditor(key, targetEl, onDone) {
    if (!isAdmin() || !key) return;
    var meta = numFieldMeta(key);
    if (!meta) { toast('الحقل ده مش قابل للتعديل من هنا'); return; }
    closeEditor();
    var doc = root.document;
    var ov = overrides[key] || {};
    var derived = targetEl && targetEl.getAttribute ? targetEl.getAttribute('data-nderived') : null;
    var cs = null;
    try { if (targetEl && root.getComputedStyle) cs = root.getComputedStyle(targetEl); } catch (e) {}
    var initSize = ov.size != null ? clampSize(ov.size) : clampSize(cs ? parseInt(cs.fontSize, 10) : 16);
    var initUnderline = ov.underline != null ? ov.underline === true : !!(cs && /underline/.test(cs.textDecorationLine || cs.textDecoration || ''));
    var initBold = ov.bold != null ? ov.bold === true : !!(cs && (parseInt(cs.fontWeight, 10) >= 600 || cs.fontWeight === 'bold'));
    var chosenColor = ov.color || '';
    var colorDirty = false, sizeDirty = false;

    var overlay = el('div', 'te-overlay'); overlay.id = 'textEditSheet';
    var sheet = el('div', 'te-sheet card');
    sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-label', 'تحرير الرقم');
    var head = el('div', 'te-head');
    head.appendChild(el('b', null, '🔢 تحرير الرقم'));
    head.appendChild(el('span', 'muted small te-key', key));
    var xBtn = el('button', 'btn ghost sm', '✕'); xBtn.type = 'button';
    xBtn.addEventListener('click', closeEditor);
    head.appendChild(xBtn);
    sheet.appendChild(head);

    sheet.appendChild(el('p', 'te-num-entity', (meta.entity ? meta.entity + ' — ' : '') + meta.label));
    if (derived === 'vat') sheet.appendChild(el('p', 'muted small', 'السعر الشامل المعروض محسوب من الرقم ده ×1.14 — تعديل الرقم هيعيد حساب الشامل تلقائيًا.'));
    else if (derived) sheet.appendChild(el('p', 'muted small', 'الرقم اللي دوست عليه محسوب من «' + meta.label + '» — تعديل القيمة دي هيعيد حسابه تلقائيًا في كل مكان.'));
    var curLine = el('p', 'muted small', 'القيمة الحالية: ' + (meta.current != null ? meta.current : 'غير مسجلة') + (meta.unit ? ' ' + meta.unit : '') + (meta.base != null && String(meta.base) !== String(meta.current) ? ' · الأصلية في البيانات: ' + meta.base + (meta.unit ? ' ' + meta.unit : '') : ''));
    sheet.appendChild(curLine);

    var inp = el('input', 'te-num-input');
    inp.type = 'text';
    inp.setAttribute('inputmode', meta.kind === 'code' ? 'text' : 'decimal');
    inp.dir = 'ltr';
    inp.value = meta.current != null ? String(meta.current) : '';
    inp.setAttribute('aria-label', meta.label);
    sheet.appendChild(inp);
    var errLine = el('p', 'te-num-err', '');
    errLine.setAttribute('role', 'alert');
    sheet.appendChild(errLine);

    var prev = el('div', 'te-preview', inp.value || '0');
    sheet.appendChild(prev);

    var swRow = el('div', 'te-swatches');
    SWATCHES.forEach(function (c) {
      var b = el('button', 'te-sw'); b.type = 'button'; b.style.background = c; b.title = c;
      b.setAttribute('aria-label', 'لون ' + c);
      b.addEventListener('click', function () { chosenColor = c; colorDirty = true; syncPreview(); });
      swRow.appendChild(b);
    });
    var custom = el('input', 'te-custom-color'); custom.type = 'color'; custom.value = /^#[0-9a-fA-F]{6}$/.test(chosenColor) ? chosenColor : '#5125A8';
    custom.setAttribute('aria-label', 'لون مخصص');
    custom.addEventListener('input', function () { chosenColor = custom.value; colorDirty = true; syncPreview(); });
    swRow.appendChild(custom);
    var noColor = el('button', 'btn ghost sm', 'بدون لون'); noColor.type = 'button';
    noColor.addEventListener('click', function () { chosenColor = ''; colorDirty = true; syncPreview(); });
    swRow.appendChild(noColor);
    sheet.appendChild(swRow);

    var sizeRow = el('div', 'te-sizerow');
    sizeRow.appendChild(el('label', null, 'حجم الخط'));
    var range = el('input', 'te-range'); range.type = 'range'; range.min = '11'; range.max = '32'; range.step = '1'; range.value = String(initSize);
    range.setAttribute('aria-label', 'حجم الخط');
    var sizeVal = el('span', 'te-sizeval', initSize + 'px');
    range.addEventListener('input', function () { sizeDirty = true; syncPreview(); });
    sizeRow.appendChild(range); sizeRow.appendChild(sizeVal);
    sheet.appendChild(sizeRow);

    var togRow = el('div', 'te-togs');
    var uLbl = el('label', 'te-check'); var uBox = el('input'); uBox.type = 'checkbox'; uBox.checked = initUnderline;
    uLbl.appendChild(uBox); uLbl.appendChild(el('span', null, 'تحته سطر'));
    var bLbl = el('label', 'te-check'); var bBox = el('input'); bBox.type = 'checkbox'; bBox.checked = initBold;
    bLbl.appendChild(bBox); bLbl.appendChild(el('span', null, 'خط عريض'));
    uBox.addEventListener('change', syncPreview); bBox.addEventListener('change', syncPreview);
    togRow.appendChild(uLbl); togRow.appendChild(bLbl);
    sheet.appendChild(togRow);

    function syncPreview() {
      prev.textContent = inp.value || '0';
      prev.style.color = chosenColor || '';
      prev.style.fontSize = clampSize(range.value) + 'px';
      prev.style.textDecoration = uBox.checked ? 'underline' : 'none';
      prev.style.fontWeight = bBox.checked ? '700' : '400';
      sizeVal.textContent = clampSize(range.value) + 'px';
    }
    inp.addEventListener('input', syncPreview);
    syncPreview();

    function styleBody() {
      var body = {};
      var colorCleared = colorDirty && !chosenColor;
      if (colorDirty && chosenColor) body.color = chosenColor;
      if (sizeDirty) body.size = clampSize(range.value);
      if (uBox.checked !== initUnderline) body.underline = uBox.checked;
      if (bBox.checked !== initBold) body.bold = bBox.checked;
      if (body.color === undefined && !colorCleared && ov.color) body.color = ov.color;
      if (body.size === undefined && ov.size != null) body.size = ov.size;
      if (body.underline === undefined && ov.underline != null) body.underline = ov.underline;
      if (body.bold === undefined && ov.bold != null) body.bold = ov.bold;
      return body;
    }

    var actions = el('div', 'actions te-actions');
    var saveBtn = el('button', 'btn', 'حفظ'); saveBtn.type = 'button';
    var resetBtn = el('button', 'btn secondary', 'استعادة الافتراضي'); resetBtn.type = 'button';
    var cancelBtn = el('button', 'btn ghost', 'إلغاء'); cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeEditor);
    saveBtn.addEventListener('click', function () {
      var err = numInputError(meta, inp.value);
      if (err) { errLine.textContent = err; inp.focus(); return; }
      errLine.textContent = '';
      var value = meta.kind === 'code' ? String(inp.value).trim() : parseNumInput(inp.value).value;
      var sb = styleBody();
      var numChanged = String(value) !== String(meta.current);
      if (!numChanged && !Object.keys(sb).length) { toast('مفيش تغيير للحفظ'); return; }
      saveBtn.disabled = true;
      var chain = Promise.resolve({ ok: true });
      if (numChanged) chain = saveNumOverride(key, value);
      chain.then(function (out) {
        if (!out.ok) { saveBtn.disabled = false; errLine.textContent = (out.j && out.j.error) || 'تعذر حفظ التعديل'; return; }
        var finish = function () {
          saveBtn.disabled = false;
          closeEditor();
          toast('اتحفظ التعديل ✅');
          if (root.WEUI && WEUI.rerender) WEUI.rerender();
          if (typeof onDone === 'function') onDone();
        };
        var afterStyle = function () { if (numChanged) loadNums().then(finish); else finish(); };
        if (Object.keys(sb).length) {
          saveOverride(key, sb).then(function (sout) {
            if (sout.ok) { overrides[key] = sout.j.value; cacheOverrides(); }
            afterStyle();
          }).catch(afterStyle);
        } else afterStyle();
      }).catch(function () { saveBtn.disabled = false; errLine.textContent = 'تعذر حفظ التعديل — اتأكد من الاتصال'; });
    });
    resetBtn.addEventListener('click', function () {
      resetBtn.disabled = true;
      resetNumKey(key).then(function (out) {
        resetBtn.disabled = false;
        if (!out.ok) { errLine.textContent = (out.j && out.j.error) || 'تعذر الاستعادة'; return; }
        closeEditor();
        toast('رجع الرقم للافتراضي ✅');
        if (root.WEUI && WEUI.rerender) WEUI.rerender();
        if (typeof onDone === 'function') onDone();
      }).catch(function () { resetBtn.disabled = false; errLine.textContent = 'تعذر الاستعادة — اتأكد من الاتصال'; });
    });
    actions.appendChild(saveBtn); actions.appendChild(resetBtn); actions.appendChild(cancelBtn);
    sheet.appendChild(actions);
    overlay.appendChild(sheet);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) closeEditor(); });
    doc.body.appendChild(overlay);
    inp.focus();
    if (inp.select) inp.select();
  }

  /* ---------- lifecycle ---------- */
  function afterRender() {
    if (busy || !root.document || !root.document.body) return;
    busy = true;
    try {
      buildDataIndex();
      if (!numsApplied && root.WEStore && WEStore.state && WEStore.state.K) {
        applyNumOverrides(numOverrides);
        if (Object.keys(numOverrides).length && root.WEUI && WEUI.rerender) { busy = false; WEUI.rerender(); return; }
      }
      annotate(root.document.body);
      apply(root.document.body);
      applyNumStyles(root.document.body);
      syncToggle();
    } catch (e) {}
    busy = false;
  }
  function schedule() {
    if (busy) return;
    if (pendingTimer) clearTimeout(pendingTimer);
    pendingTimer = setTimeout(function () { pendingTimer = null; afterRender(); }, 60);
  }
  function init() {
    buildStaticIndex();
    loadCached();
    loadCachedNums();
    if (root.document) {
      root.document.addEventListener('click', onDocClick, true);
      if (root.MutationObserver && root.document.body) {
        observer = new MutationObserver(function () { schedule(); });
        observer.observe(root.document.body, { childList: true, subtree: true });
      }
    }
    if (hasSession()) load();
    afterRender();
  }

  var api = {
    init: init, load: load, loadCached: loadCached, afterRender: afterRender,
    annotate: annotate, apply: apply, str: str, dataText: dataText,
    openEditor: openEditor, closeEditor: closeEditor, setEditMode: setEditMode,
    openNumEditor: openNumEditor, loadNums: loadNums, resetNumKey: resetNumKey, reapplyNums: reapplyNums,
    getNumOverrides: function () { return numOverrides; },
    applyGeneralNums: applyGeneralNums,
    setNumOverrides: function (o) { numOverrides = o || {}; numsApplied = false; },
    numFieldMeta: numFieldMeta,
    isEditMode: function () { return editMode; },
    getOverrides: function () { return overrides; },
    setOverrides: function (o) { overrides = o || {}; },
    registryEntries: function () {
      return Object.keys(registry).map(function (k) { return { key: k, def: registry[k] }; });
    },
    dataEntries: function () {
      buildDataIndex();
      return Object.keys(dataDefaults).map(function (k) { return { key: k, def: dataDefaults[k] }; });
    },
    defaultFor: function (key) { return defaultFor(key, null); },
    resetKey: function (key) {
      return resetOverride(key).then(function (out) {
        if (out.ok) { delete overrides[key]; cacheOverrides(); mirror(key, null); afterRender(); }
        return out;
      });
    },
    /* Editability audit: after a classic-editor save bakes an entity's
       texts into the fact layer, archive its in-place text overrides so
       the layer becomes the single source (no stale index-based texts). */
    clearDataTextKeys: function (prefixes) {
      var keys = Object.keys(overrides).filter(function (k) {
        return prefixes.some(function (pfx) { return k.indexOf(pfx) === 0; });
      });
      if (!keys.length) return Promise.resolve(0);
      var chain = Promise.resolve();
      keys.forEach(function (k) {
        chain = chain.then(function () {
          return resetOverride(k).then(function (out) { if (out.ok) delete overrides[k]; }).catch(function () {});
        });
      });
      return chain.then(function () { cacheOverrides(); afterRender(); return keys.length; });
    },
    /* Archive numeric overrides under a prefix (values were baked into a
       structural editor save). */
    archiveNumsFor: function (prefix) {
      var keys = Object.keys(numOverrides).filter(function (k) { return k.indexOf(prefix) === 0; });
      if (!keys.length) return Promise.resolve(0);
      var chain = Promise.resolve();
      keys.forEach(function (k) { chain = chain.then(function () { return resetNumKey(k).catch(function () {}); }); });
      return chain.then(function () { return loadNums().then(function () { return keys.length; }); });
    },
    getNumOverrides: function () { return numOverrides; },
    _internals: { normalize: normalize, dynKey: dynKey, buildDataIndex: buildDataIndex, processTextNode: processTextNode, applyTo: applyTo, clampSize: clampSize, matchKey: matchKey, applyNumOverrides: applyNumOverrides, parseNumInput: parseNumInput, numInputError: numInputError, resolvePkgWriteField: resolvePkgWriteField, applyNumStyles: applyNumStyles, resolveDown: resolveDown, pickDescendant: pickDescendant, defaultFor: defaultFor, onDocClick: onDocClick }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WEText = api;
  if (root.document) {
    if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
