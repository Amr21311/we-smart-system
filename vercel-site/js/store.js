/* WE Smart V2 — data store: knowledge loading, localStorage state, admin overrides merge. */
(function (root) {
  'use strict';

  var LS = {
    /* typed read (boot-fix round 2): a stored value whose shape no
       longer matches the default's shape (array vs object vs scalar)
       must not crash boot on a real device — fall back to the
       default and preserve the raw value under a backup key so no
       user data is silently destroyed */
    get: function (k, d) {
      try {
        var v = localStorage.getItem('wesmart.' + k);
        if (!v) return d;
        var parsed = JSON.parse(v);
        var shapeOk = Array.isArray(d) ? Array.isArray(parsed)
          : (d && typeof d === 'object') ? (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
          : true;
        if (!shapeOk) {
          try { localStorage.setItem('wesmart.' + k + '.shape-backup', v); } catch (e) {}
          return d;
        }
        return parsed;
      } catch (e) { return d; }
    },
    set: function (k, v) { try { localStorage.setItem('wesmart.' + k, JSON.stringify(v)); } catch (e) { if (root.WEUI) root.WEUI.toast('مساحة التخزين ممتلئة — اعمل نسخة احتياطية من الإعدادات'); } },
    raw: function (k) { try { return localStorage.getItem('wesmart.' + k); } catch (e) { return null; } }
  };

  var state = {
    K: null,               // base knowledge (divisions, systems, general, profiles, synonyms)
    settings: LS.get('settings', { goldThreshold: 80, excludeFridays: true, cpeCountsDevice: false, targets: {}, incentives: {} }),
    events: LS.get('events', []),
    payments: LS.get('payments', []),
    importsLog: LS.get('imports', []),
    mappings: LS.get('mappings', {}),
    favorites: LS.get('favorites', []),
    recentSearches: LS.get('recent', []),
    admin: LS.get('admin', null) || {
      pkgOverrides: {}, pkgCustomFields: {}, sysCustomFields: {}, sysOverrides: {},
      addedPackages: {}, addedSystems: [], addedCodes: {}, addedFees: {}, addedProcedures: {}, hiddenPackages: {}, hiddenSystems: {}
    }
  };

  /* migrate V1 price overrides (wesmart.overrides) into admin.pkgOverrides once */
  (function migrateV1() {
    var v1 = LS.get('overrides', null);
    if (v1 && Object.keys(v1).length && !Object.keys(state.admin.pkgOverrides).length) {
      Object.keys(v1).forEach(function (id) {
        var o = v1[id] || {}, m = {};
        ['price_incl', 'price_excl', 'setup_incl', 'line_price_incl'].forEach(function (f) { if (o[f] != null) m[f] = o[f]; });
        if (Object.keys(m).length) { m._updated_at = o.updated_at || ''; state.admin.pkgOverrides[id] = m; }
      });
      LS.set('admin', state.admin);
    }
  })();

  function saveAll() {
    LS.set('settings', state.settings); LS.set('events', state.events); LS.set('payments', state.payments);
    LS.set('imports', state.importsLog); LS.set('mappings', state.mappings);
    LS.set('favorites', state.favorites); LS.set('recent', state.recentSearches);
    LS.set('admin', state.admin);
  }
  /* Phase 2 (H1): the SERVER fact store is the single source of truth for
     admin data edits. localStorage `admin` is only a cache of the last
     server layer — saveAdmin() writes that cache, it never publishes.
     Publishing happens exclusively through persistAdmin() below. */
  function saveAdmin() { LS.set('admin', state.admin); if (state.kbVersion != null) LS.set('kbVersion', state.kbVersion); }

  /* Editability audit (2026-12-10): the layer also carries general-content,
     division, usage-profile, synonym, coach, KB-meta (VAT) overrides and
     package moves, so every surface Amr audits is editable through the
     same server-persisted, audited fact layer. */
  var LAYER_OBJ_KEYS = ['pkgOverrides', 'pkgCustomFields', 'sysCustomFields', 'sysOverrides', 'addedPackages', 'addedCodes', 'addedFees', 'addedProcedures', 'hiddenPackages', 'hiddenSystems', 'generalOverrides', 'divisionOverrides', 'profileOverrides', 'synonymOverrides', 'coachOverrides', 'kbmetaOverrides', 'pkgMoves'];
  function emptyAdminLayer() {
    return { pkgOverrides: {}, pkgCustomFields: {}, sysCustomFields: {}, sysOverrides: {}, addedPackages: {}, addedSystems: [], addedCodes: {}, addedFees: {}, addedProcedures: {}, hiddenPackages: {}, hiddenSystems: {}, generalOverrides: {}, divisionOverrides: {}, profileOverrides: {}, synonymOverrides: {}, coachOverrides: {}, kbmetaOverrides: {}, pkgMoves: {} };
  }
  function normalizeLayer(l) {
    var out = emptyAdminLayer();
    if (!l || typeof l !== 'object') return out;
    LAYER_OBJ_KEYS.forEach(function (k) {
      if (l[k] && typeof l[k] === 'object' && !Array.isArray(l[k])) out[k] = l[k];
    });
    if (Array.isArray(l.addedSystems)) out.addedSystems = l.addedSystems;
    return out;
  }
  function layerNonEmpty(l) {
    if (!l) return false;
    return LAYER_OBJ_KEYS.some(function (k) { return Object.keys(l[k] || {}).length > 0; }) || (l.addedSystems || []).length > 0;
  }
  function layersEqual(a, b) {
    try { return JSON.stringify(normalizeLayer(a)) === JSON.stringify(normalizeLayer(b)); } catch (e) { return false; }
  }
  function isAdminSession() {
    try { var s = root.WEAuth && WEAuth.getSession && WEAuth.getSession(); return !!(s && s.role === 'admin'); } catch (e) { return false; }
  }
  function cloneJson(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }

  /* Last layer known to match the server (incl. the numeric mirror that
     textedit.js applies on top). persistAdmin() reverts to it on failure
     so a failed save never leaves a silent local-only publish behind. */
  var _serverBaseline = null;
  function noteServerBaseline() { _serverBaseline = cloneJson(state.admin); }
  function applyServerLayer(layer, kbVersion) {
    state.admin = normalizeLayer(layer);
    if (kbVersion != null) state.kbVersion = kbVersion;
    saveAdmin(); refreshIndex(); noteServerBaseline();
  }

  /* ---------- editability layer extras (2026-12-10) ----------
     Division/profile/synonym/general/meta/coach overrides are applied
     onto the in-memory KB from pristine base snapshots captured at
     load, so every application is fully revertible and re-imports of
     base data can never clobber Amr's manual settings. */
  var _baseDivisions = null, _baseProfiles = null, _baseSynonyms = null, _baseGeneral = null, _baseCoach = null;
  function captureBaseSnapshots() {
    if (!state.K) return;
    _baseDivisions = cloneJson(state.K.divisions || []);
    _baseProfiles = cloneJson(state.K.usage_profiles || []);
    _baseSynonyms = cloneJson(state.K.synonyms || {});
    _baseGeneral = cloneJson(state.K.general || {});
  }
  function baseGeneral() { return _baseGeneral ? cloneJson(_baseGeneral) : cloneJson((state.K && state.K.general) || {}); }
  function applyLayerExtras() {
    if (!state.K) return;
    var L = state.admin || {};
    if (_baseDivisions) {
      state.K.divisions = cloneJson(_baseDivisions).map(function (d) {
        var ov = (L.divisionOverrides || {})[d.id];
        return ov ? Object.assign({}, d, ov) : d;
      });
    }
    if (_baseProfiles) {
      state.K.usage_profiles = cloneJson(_baseProfiles).map(function (p) {
        var ov = (L.profileOverrides || {})[p.id];
        return ov ? Object.assign({}, p, ov) : p;
      });
    }
    if (_baseSynonyms) {
      var syn = cloneJson(_baseSynonyms);
      Object.keys(L.synonymOverrides || {}).forEach(function (term) {
        var v = L.synonymOverrides[term];
        if (Array.isArray(v) && v.length) syn[term] = v.slice(); else delete syn[term];
      });
      state.K.synonyms = syn;
    }
    if (_baseGeneral) {
      var g = cloneJson(_baseGeneral);
      ['codes', 'fees', 'procedures', 'forms'].forEach(function (f) {
        if (L.generalOverrides && Array.isArray(L.generalOverrides[f])) g[f] = cloneJson(L.generalOverrides[f]);
      });
      state.K.general = g;
      /* numeric genfee/gencode edits overlay the rebuilt general arrays */
      try { if (root.WEText && WEText.applyGeneralNums) WEText.applyGeneralNums(); } catch (e) {}
    }
    applyCoachOverrides();
    reapplyTextOverlay();
  }
  function applyCoachOverrides() {
    if (!state.coach) return;
    if (!_baseCoach) _baseCoach = cloneJson(state.coach);
    var co = cloneJson(_baseCoach);
    var ov = (state.admin && state.admin.coachOverrides) || {};
    Object.keys(ov).forEach(function (key) {
      var parts = key.split(':');
      var v = ov[key];
      if (parts[0] === 'tip' && parts.length === 2) {
        var ti = Number(parts[1]); if (co.daily_tips && co.daily_tips[ti] != null) co.daily_tips[ti] = v;
      } else if (parts[0] === 'daily_tips' && parts.length === 1) {
        if (Array.isArray(v)) co.daily_tips = v.slice();
      } else if (parts[0] === 'cat' && parts.length === 3) {
        var c = (co.categories || []).find(function (x) { return x.id === parts[1]; });
        if (c) c[parts[2]] = v;
      } else if (parts[0] === 'book' && parts.length === 3) {
        var b = (co.books || [])[Number(parts[1])]; if (b) b[parts[2]] = v;
      } else if (parts[0] === 'intro') {
        co.intro = v;
      } else {
        var sc = (co.scenarios || []).find(function (x) { return x.id === parts[0]; });
        if (!sc) return;
        if (parts.length === 2) sc[parts[1]] = v;
        else if (parts.length === 3 && Array.isArray(sc[parts[1]])) sc[parts[1]][Number(parts[2])] = v;
      }
    });
    state.coach = co;
  }

  /* ---------- text data overlay (2026-12-10) ----------
     In-place data-text edits (text: records) overlay the effective data
     itself — base objects AND admin-layer arrays — so cards, search,
     comparisons and the assistant all read the edited text, exactly
     like the server overlay in api/_kb.js. Fully revertible: every
     application first restores the previous bases. */
  var _textMap = {};
  var _textApplied = [];
  function revertTextOverlay() {
    for (var i = _textApplied.length - 1; i >= 0; i--) {
      var a = _textApplied[i];
      if (a.base === undefined) delete a.obj[a.field]; else a.obj[a.field] = a.base;
    }
    _textApplied = [];
  }
  function textSet(obj, field, value) {
    if (!obj || typeof obj !== 'object') return;
    _textApplied.push({ obj: obj, field: field, base: obj[field] });
    obj[field] = value;
  }
  function baseSysById(id) { return state.K ? (state.K.systems || []).find(function (s) { return s.id === id; }) : null; }
  function basePkgById(id) {
    var found = null;
    if (!state.K) return null;
    (state.K.systems || []).forEach(function (s) {
      (s.packages || []).concat(s.devices || []).forEach(function (p) { if (p.id === id) found = p; });
    });
    if (!found) Object.keys(state.admin.addedPackages || {}).forEach(function (sid) {
      (state.admin.addedPackages[sid] || []).forEach(function (p) { if (p.id === id) found = p; });
    });
    return found;
  }
  function effSysArray(sysId, field) {
    var so = state.admin.sysOverrides[sysId];
    if (so && Array.isArray(so[field])) return so[field];
    var bs = baseSysById(sysId);
    return bs ? bs[field] : null;
  }
  function effPkgFeatures(pkgId) {
    var ov = state.admin.pkgOverrides[pkgId];
    if (ov && Array.isArray(ov.features)) return ov.features;
    var bp = basePkgById(pkgId);
    return bp ? bp.features : null;
  }
  function applyTextDataOverrides(map) {
    _textMap = map || {};
    reapplyTextOverlay();
    refreshIndex();
  }
  function reapplyTextOverlay() {
    revertTextOverlay();
    if (!state.K) return;
    var map = _textMap || {};
    Object.keys(map).forEach(function (key) {
      var ov = map[key]; if (!ov || ov.text == null) return;
      var t = String(ov.text);
      var parts = key.split(':');
      var kind = parts[0];
      if (kind === 'sys' && parts.length >= 3) {
        var bs = baseSysById(parts[1]); if (!bs) return;
        if (parts.length === 3 && (parts[2] === 'name_ar' || parts[2] === 'name_en' || parts[2] === 'description' || parts[2] === 'availability_note')) textSet(bs, parts[2], t);
        else if (parts.length === 4 && parts[2] === 'feat') { var fa = effSysArray(parts[1], 'system_features'); if (fa && fa[Number(parts[3])] != null) textSet(fa, Number(parts[3]), t); }
        else if (parts.length === 4 && parts[2] === 'cond') { var ca = effSysArray(parts[1], 'conditions'); if (ca && ca[Number(parts[3])] != null) textSet(ca, Number(parts[3]), t); }
        else if (parts.length === 4 && parts[2] === 'snote') { if (bs.source_notes && bs.source_notes[Number(parts[3])] != null) textSet(bs.source_notes, Number(parts[3]), t); }
        return;
      }
      if (kind === 'pkg' && parts.length >= 3) {
        var bp = basePkgById(parts[1]); if (!bp) return;
        if (parts.length === 3 && (parts[2] === 'name' || parts[2] === 'notes')) textSet(bp, parts[2], t);
        else if (parts.length === 4 && parts[2] === 'feat') { var pf = effPkgFeatures(parts[1]); if (pf && pf[Number(parts[3])] != null) textSet(pf, Number(parts[3]), t); }
        else if (parts.length === 4 && parts[2] === 'spec') { if (typeof bp[parts[3]] === 'string') textSet(bp, parts[3], t); }
        return;
      }
      if (kind === 'fee' && parts.length === 4) { var fees = effSysArray(parts[1], 'fees'); var f = fees && fees[Number(parts[2])]; if (f && (parts[3] === 'name' || parts[3] === 'notes')) textSet(f, parts[3], t); return; }
      if (kind === 'genfee' && parts.length === 3) { var gf = state.K.general && (state.K.general.fees || [])[Number(parts[1])]; if (gf && (parts[2] === 'name' || parts[2] === 'notes')) textSet(gf, parts[2], t); return; }
      if (kind === 'code' && parts.length === 4 && parts[3] === 'service') { var codes = effSysArray(parts[1], 'codes'); var c = codes && codes[Number(parts[2])]; if (c) textSet(c, 'service', t); return; }
      if (kind === 'gencode' && parts.length === 3) { var gc = state.K.general && (state.K.general.codes || [])[Number(parts[1])]; if (gc && (parts[2] === 'service' || parts[2] === 'category')) textSet(gc, parts[2], t); return; }
      if (kind === 'proc' || kind === 'genproc') {
        var procs = kind === 'proc' ? effSysArray(parts[1], 'procedures') : (state.K.general && state.K.general.procedures);
        var pi = kind === 'proc' ? Number(parts[2]) : Number(parts[1]);
        var rest = kind === 'proc' ? parts.slice(3) : parts.slice(2);
        var pr = procs && procs[pi]; if (!pr) return;
        if (rest.length === 1 && (rest[0] === 'title' || rest[0] === 'notes' || rest[0] === 'category')) textSet(pr, rest[0], t);
        else if (rest.length === 2 && rest[0] === 'step' && pr.steps && pr.steps[Number(rest[1])] != null) textSet(pr.steps, Number(rest[1]), t);
        else if (rest.length === 2 && rest[0] === 'doc' && pr.documents && pr.documents[Number(rest[1])] != null) textSet(pr.documents, Number(rest[1]), t);
        return;
      }
      if (kind === 'faq' && parts.length === 4) { var faqs = effSysArray(parts[1], 'faqs'); var fq = faqs && faqs[Number(parts[2])]; if (fq && (parts[3] === 'q' || parts[3] === 'a')) textSet(fq, parts[3], t); return; }
      if (kind === 'form' && parts.length >= 3) {
        var fm = state.K.general && (state.K.general.forms || []).find(function (x) { return x.id === parts[1]; });
        if (!fm) return;
        if (parts.length === 3 && (parts[2] === 'title' || parts[2] === 'purpose' || parts[2] === 'notes')) textSet(fm, parts[2], t);
        else if (parts.length === 4 && parts[2] === 'doc' && fm.documents && fm.documents[Number(parts[3])] != null) textSet(fm.documents, Number(parts[3]), t);
        else if (parts.length === 4 && parts[2] === 'field' && fm.fields && fm.fields[Number(parts[3])] != null) textSet(fm.fields, Number(parts[3]), t);
        return;
      }
      if (kind === 'div' && parts.length === 3) {
        var dv = (state.K.divisions || []).find(function (x) { return x.id === parts[1]; });
        if (dv) textSet(dv, parts[2] === 'desc' ? 'description' : parts[2], t);
        return;
      }
      if (kind === 'inst' && parts.length === 4) { var insts = effSysArray(parts[1], 'installments'); var ix = insts && insts[Number(parts[2])]; if (ix && (parts[3] === 'device' || parts[3] === 'note')) textSet(ix, parts[3], t); return; }
      if (kind === 'xref' && parts.length === 4 && parts[3] === 'note') { var xs = baseSysById(parts[1]); var xr = xs && (xs.cross_refs || [])[Number(parts[2])]; if (xr) textSet(xr, 'note', t); return; }
      if (kind === 'wiz' && parts.length === 3 && parts[2] === 'label') { var wp = (state.K.usage_profiles || []).find(function (x) { return x.id === parts[1]; }); if (wp) textSet(wp, 'label', t); return; }
      if (kind === 'coach' && state.coach) {
        var co = state.coach;
        if (parts[1] === 'tip' && parts.length === 3) { if (co.daily_tips && co.daily_tips[Number(parts[2])] != null) textSet(co.daily_tips, Number(parts[2]), t); }
        else if (parts[1] === 'cat' && parts.length === 4) { var cc = (co.categories || []).find(function (x) { return x.id === parts[2]; }); if (cc) textSet(cc, parts[3], t); }
        else if (parts[1] === 'book' && parts.length === 4) { var bk = (co.books || [])[Number(parts[2])]; if (bk) textSet(bk, parts[3], t); }
        else if (parts[1] === 'intro') textSet(co, 'intro', t);
        else {
          var sc = (co.scenarios || []).find(function (x) { return x.id === parts[1]; });
          if (!sc) return;
          if (parts.length === 3) textSet(sc, parts[2], t);
          else if (parts.length === 4 && Array.isArray(sc[parts[2]]) && sc[parts[2]][Number(parts[3])] != null) textSet(sc[parts[2]], Number(parts[3]), t);
        }
        return;
      }
    });
  }

  /* Publish the current admin layer to the unified server fact store.
     The server diffs it against its own layer and writes audited fact
     records (old→new, who/when/why, kb_version bump). Resolves true only
     after the server confirms; on failure the local layer reverts to the
     last server baseline and resolves false. */
  function persistAdmin(why) {
    if (!isAdminSession()) return Promise.resolve(false);
    if (typeof fetch !== 'function') return Promise.resolve(false);
    var headers = {};
    try { if (root.WEAuth && WEAuth.authHeaders) headers = WEAuth.authHeaders({ 'Content-Type': 'application/json' }); } catch (e) {}
    return fetch('api/fact-overrides', {
      method: 'POST', headers: headers,
      body: JSON.stringify({ action: 'apply-layer', layer: state.admin, numSynced: !!state._numSynced, why: String(why || 'admin_edit') })
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok && j.ok, j: j }; }); })
      .then(function (out) {
        if (!out.ok) {
          if (_serverBaseline) { state.admin = cloneJson(_serverBaseline); saveAdmin(); refreshIndex(); }
          return false;
        }
        state.admin = normalizeLayer(out.j.admin_layer);
        if (out.j.kb_version != null) state.kbVersion = out.j.kb_version;
        /* re-apply the numeric mirror on top of the fresh server layer */
        if (root.WEText && WEText.reapplyNums) { try { WEText.reapplyNums(); } catch (e) {} }
        saveAdmin(); refreshIndex(); noteServerBaseline();
        return true;
      }).catch(function () {
        if (_serverBaseline) { state.admin = cloneJson(_serverBaseline); saveAdmin(); refreshIndex(); }
        return false;
      });
  }

  /* Re-fetch the server layer (after external changes / migration). */
  function refreshAdminLayer() {
    if (typeof fetch !== 'function') return Promise.resolve(false);
    var headers = {};
    try { if (root.WEAuth && WEAuth.authHeaders) headers = WEAuth.authHeaders({}); } catch (e) {}
    return fetch('api/fact-overrides?view=layer', { headers: headers })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j || !j.ok) return false;
        state.admin = normalizeLayer(j.admin_layer);
        if (j.kb_version != null) state.kbVersion = j.kb_version;
        if (root.WEText && WEText.reapplyNums) { try { WEText.reapplyNums(); } catch (e) {} }
        saveAdmin(); refreshIndex(); noteServerBaseline();
        return true;
      }).catch(function () { return false; });
  }

  /* One-time migration of pre-Phase-2 local overrides (H1): push the
     device-local layer to the server fact store. The server merges
     (its own records win conflicts) and reports every conflict — local
     edits are never silently dropped. On failure the local layer stays
     applied on this device and migration retries on the next load. */
  function migrateLocalAdmin(localLayer) {
    if (!isAdminSession() || typeof fetch !== 'function') return Promise.resolve(false);
    var headers = {};
    try { if (root.WEAuth && WEAuth.authHeaders) headers = WEAuth.authHeaders({ 'Content-Type': 'application/json' }); } catch (e) {}
    return fetch('api/fact-overrides', {
      method: 'POST', headers: headers,
      body: JSON.stringify({ action: 'migrate-local', layer: localLayer, why: 'ترحيل تعديلات محلية سابقة (Phase 2)' })
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok && j.ok, j: j }; }); })
      .then(function (out) {
        if (!out.ok) {
          state.admin = normalizeLayer(localLayer); saveAdmin(); refreshIndex(); noteServerBaseline();
          if (root.WEUI) WEUI.toast('تعذر ترحيل تعديلاتك المحلية للسيرفر — هتتحاول تاني عند الدخول الجاي');
          return false;
        }
        LS.set('kbMigratedV3', true);
        if (out.j.conflicts && out.j.conflicts.length) LS.set('kbMigrationConflicts', out.j.conflicts);
        else LS.set('kbMigrationConflicts', []);
        state.admin = normalizeLayer(out.j.admin_layer);
        if (out.j.kb_version != null) state.kbVersion = out.j.kb_version;
        if (root.WEText && WEText.reapplyNums) { try { WEText.reapplyNums(); } catch (e) {} }
        saveAdmin(); refreshIndex(); noteServerBaseline();
        if (root.WEUI) {
          var n = (out.j.migrated || []).length, c = (out.j.conflicts || []).length;
          WEUI.toast('اترحلت تعديلاتك المحلية للسيرفر ✅ (' + n + ' تعديل' + (c ? ' · ' + c + ' تعارض محتاج مراجعة في لوحة الإدارة' : '') + ')');
          if (WEUI.rerender) WEUI.rerender();
        }
        return true;
      }).catch(function () {
        state.admin = normalizeLayer(localLayer); saveAdmin(); refreshIndex(); noteServerBaseline();
        return false;
      });
  }

  /* Knowledge delivery is authenticated (Phase 4): chunks come from
     /api/data with the signed token; the service worker caches those
     responses for offline use after login. No public data files exist. */
  function authFetch(url) {
    var headers = {};
    try { if (root.WEAuth && WEAuth.authHeaders) headers = WEAuth.authHeaders({}); } catch (e) {}
    var opts = { headers: headers };
    var timer = null;
    if (typeof AbortController !== 'undefined') {
      var ctl = new AbortController();
      opts.signal = ctl.signal;
      timer = setTimeout(function () { try { ctl.abort(); } catch (e) {} }, 12000);
    }
    return fetch(url, opts).then(function (r) {
      if (timer) clearTimeout(timer);
      /* Stale/revoked session (e.g. a v1 token the server no longer
         accepts): drop the stored token immediately so boot falls
         back to the login screen instead of hanging or erroring. */
      if (r && r.status === 401) {
        try { if (root.WEAuth && WEAuth.logout) WEAuth.logout(); } catch (e) {}
        var err = new Error('انتهت الجلسة — سجل الدخول من جديد');
        err.auth = true; err.status = 401;
        throw err;
      }
      return r;
    }, function (e) { if (timer) clearTimeout(timer); throw e; });
  }
  var _allInOneFailed = false;
  function loadKnowledge() {
    function fetchText(url) { return authFetch(url).then(function (r) { if (!r.ok) { var e = new Error('data ' + r.status); e.status = r.status; throw e; } return r.text(); }); }
    /* Phase 9 perf (P10): single-response knowledge load. When the
       server supports part=all it returns one JSON envelope
       {ok, kb_version, sha256, chars, text, coach} — manifest + 10
       chunks + coach in a single request. The envelope is accepted
       only after size (and SHA-256, when crypto is available)
       verification; anything else falls back to the chunked path
       below, unchanged. Test harnesses that stub fetch with the full
       KB text are accepted directly, exactly like manifestChunks. */
    /* FE↔API↔KB version compatibility (Runtime Integrity brief): the
       frontend build (build.json, no-cache) must equal the API build
       reported by /api/data. A mismatch means mixed generations —
       heal once with a cache-busting navigation instead of running
       mismatched code. Guarded against loops per build pair. */
    function checkBuildCompat() {
      if (!state.serverBuild || typeof fetch !== 'function') return;
      fetch('build.json', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (b) {
        if (!b || !b.build) return;
        state.feBuild = b.build;
        if (b.build === state.serverBuild) return;
        var key = 'wesmart.compatHeal.' + b.build + '.' + state.serverBuild;
        try {
          if (sessionStorage.getItem(key)) return;
          sessionStorage.setItem(key, '1');
        } catch (e) { return; }
        if (typeof location !== 'undefined' && location.replace) {
          location.replace(location.pathname + '?wesmart-heal=' + Date.now());
        }
      }).catch(function () {});
    }
    function allInOne() {
      return fetchText('api/data?part=all').then(function (t) {
        var j = null;
        try { j = JSON.parse(t); } catch (e) { throw 0; }
        if (j && Array.isArray(j.systems)) return { text: t, coach: null, hasCoach: false };
        if (!j || !j.ok || typeof j.text !== 'string' || j.text.length !== j.chars) throw 0;
        if (j.build) state.serverBuild = j.build;
        if (j.kb_version != null) state.kbVersion = j.kb_version;
        checkBuildCompat();
        var out = { text: j.text, coach: ('coach' in j ? j.coach : null), hasCoach: ('coach' in j) };
        if (j.sha256 && root.crypto && crypto.subtle && crypto.subtle.digest) {
          return crypto.subtle.digest('SHA-256', new TextEncoder().encode(j.text)).then(function (h) {
            var hex = Array.prototype.map.call(new Uint8Array(h), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
            if (hex !== j.sha256) throw 0;
            return out;
          });
        }
        return out;
      });
    }
    function manifestChunks() {
      return fetchText('api/data?part=manifest').then(function (mt) {
        var manifest = JSON.parse(mt);
        /* test harnesses stub fetch with the full KB text — accept it directly */
        if (manifest && Array.isArray(manifest.systems)) return mt;
        var parts = (manifest && manifest.parts) || [];
        if (!parts.length) throw 0;
        /* Phase 2: chunk URLs are keyed by kb_version so a version bump
           invalidates any service-worker-cached chunk from an older KB. */
        var vq = manifest.kb_version != null ? '&v=' + encodeURIComponent(manifest.kb_version) : '';
        if (manifest.kb_version != null) state.kbVersion = manifest.kb_version;
        return Promise.all(parts.map(function (p, i) {
          return fetchText('api/data?part=' + i + vq).then(function (t) {
            if (t.length !== p.chars) throw new Error('chunk size ' + p.file);
            return t;
          });
        })).then(function (texts) { return texts.join(''); });
      });
    }
    var preLocalAdmin = cloneJson(state.admin);
    var _loadP = _allInOneFailed
      ? manifestChunks().then(function (t) { return { text: t, coach: null, hasCoach: false }; })
      : allInOne().catch(function () {
          _allInOneFailed = true;
          return manifestChunks().then(function (t) { return { text: t, coach: null, hasCoach: false }; });
        });
    return _loadP.then(function (loaded) {
      var txt = loaded.text;
      state.K = JSON.parse(txt);
      /* Phase هـ/ط: codeop decisions projection from the served
         payload feeds the browser code-display policy (search.js
         codeDb reads state.codeDecisions) */
      state.codeDecisions = (state.K && state.K.code_decisions && typeof state.K.code_decisions === 'object') ? state.K.code_decisions : {};
      _baseCoach = null; _textMap = {}; _textApplied = [];
      captureBaseSnapshots();
      /* Phase 2 (H1): the payload carries the server admin layer + numeric
         overrides. The server layer replaces the local cache wholesale;
         pre-existing local-only edits are migrated (admin only), never
         silently dropped. Payloads without a layer (test stubs, very old
         offline cache) keep the cached layer as a read cache. */
      if (state.K && state.K.admin_layer) {
        var serverLayer = normalizeLayer(state.K.admin_layer);
        if (state.K.kb_version != null) state.kbVersion = state.K.kb_version;
        if (state.K.num_overrides) { try { LS.set('numOverrides', state.K.num_overrides); } catch (e) {} }
        state.admin = serverLayer;
        saveAdmin(); buildIndex(); noteServerBaseline();
        if (isAdminSession() && !LS.get('kbMigratedV3', false) && layerNonEmpty(preLocalAdmin) && !layersEqual(preLocalAdmin, serverLayer)) {
          state._migrationPromise = migrateLocalAdmin(preLocalAdmin);
        } else if (isAdminSession() && !LS.get('kbMigratedV3', false)) {
          LS.set('kbMigratedV3', true);
        }
      } else {
        buildIndex(); noteServerBaseline();
      }
      return { K: state.K, loaded: loaded };
    }).then(function (o) {
      if (o.loaded && o.loaded.hasCoach) { state.coach = o.loaded.coach; applyCoachOverrides(); reapplyTextOverlay(); return o.K; }
      return authFetch('api/data?part=coach').then(function (r) { return r.ok ? r.json() : null; }).then(function (c) { state.coach = c; applyCoachOverrides(); reapplyTextOverlay(); return o.K; }).catch(function () { return o.K; });
    });
  }

  /* Logout hygiene: drop in-memory knowledge (local sales data untouched). */
  function clearKnowledge() { state.K = null; state.coach = null; sysById = {}; pkgById = {}; pkgSystem = {}; _idxStamp = ''; }

  /* ---------- effective data (base + admin) ---------- */
  var sysById = {}, pkgById = {}, pkgSystem = {};
  function buildIndex() {
    sysById = {}; pkgById = {}; pkgSystem = {};
    getSystems(true).forEach(function (s) {
      sysById[s.id] = s;
      (s.packages || []).forEach(function (p) { pkgById[p.id] = p; pkgSystem[p.id] = s.id; });
      (s.devices || []).forEach(function (p) { pkgById[p.id] = p; pkgSystem[p.id] = s.id; });
    });
  }

  function effectivePackage(p) {
    var o = state.admin.pkgOverrides[p.id];
    if (!o) return p;
    var m = Object.assign({}, p);
    Object.keys(o).forEach(function (k) { if (k.charAt(0) !== '_') m[k] = o[k]; });
    m._edited = true; m._updated_at = o._updated_at || '';
    return m;
  }

  function getSystems(includeHidden) {
    if (!state.K) return [];
    var base = state.K.systems.map(function (s) {
      var so = state.admin.sysOverrides[s.id];
      var m = so ? Object.assign({}, s, so) : Object.assign({}, s);
      m.packages = (s.packages || []).map(effectivePackage)
        .concat((state.admin.addedPackages[s.id] || []).map(effectivePackage));
      if (s.devices) m.devices = s.devices.map(effectivePackage);
      /* Phase 3: approved extracted codes/fees/procedures. The concat base
         is the override-aware array (m.*) so admin-edited full arrays are
         never clobbered by the base copy (editability audit fix). */
      if (((state.admin.addedCodes || {})[s.id] || []).length) m.codes = (m.codes || []).concat(state.admin.addedCodes[s.id]);
      if (((state.admin.addedFees || {})[s.id] || []).length) m.fees = (m.fees || []).concat(state.admin.addedFees[s.id]);
      if (((state.admin.addedProcedures || {})[s.id] || []).length) m.procedures = (m.procedures || []).concat(state.admin.addedProcedures[s.id]);
      m._hidden = !!state.admin.hiddenSystems[s.id];
      m._edited = !!so;
      return m;
    });
    var added = (state.admin.addedSystems || []).map(function (s) {
      var so = state.admin.sysOverrides[s.id];
      var m = so ? Object.assign({}, s, so) : Object.assign({}, s);
      m.packages = (state.admin.addedPackages[s.id] || []).map(effectivePackage);
      if (((state.admin.addedCodes || {})[s.id] || []).length) m.codes = (m.codes || []).concat(state.admin.addedCodes[s.id]);
      if (((state.admin.addedFees || {})[s.id] || []).length) m.fees = (m.fees || []).concat(state.admin.addedFees[s.id]);
      if (((state.admin.addedProcedures || {})[s.id] || []).length) m.procedures = (m.procedures || []).concat(state.admin.addedProcedures[s.id]);
      m._hidden = !!state.admin.hiddenSystems[s.id];
      m._adminAdded = true;
      return m;
    });
    var all = base.concat(added);
    /* Editability audit: package moves — the package keeps its id (deep
       links survive) and appears under the target system everywhere. */
    var moves = state.admin.pkgMoves || {};
    Object.keys(moves).forEach(function (pkgId) {
      var target = all.find(function (s) { return s.id === moves[pkgId]; });
      if (!target) return;
      var moved = null;
      all.forEach(function (s) {
        ['packages', 'devices'].forEach(function (arrName) {
          var arr = s[arrName]; if (!arr) return;
          var ix = arr.findIndex(function (p) { return p.id === pkgId; });
          if (ix !== -1 && s !== target) { moved = arr[ix]; arr.splice(ix, 1); }
        });
      });
      if (moved) { moved = Object.assign({}, moved, { _movedFrom: moved._movedFrom || '' }); target.packages = (target.packages || []).concat([moved]); }
    });
    return includeHidden ? all : all.filter(function (s) { return !s._hidden; });
  }

  function visiblePackages(sys) {
    return (sys.packages || []).filter(function (p) { return !state.admin.hiddenPackages[p.id]; });
  }
  function getSystem(id) { buildIndexLight(); return sysById[id] || null; }
  function getPackage(id) { buildIndexLight(); var p = pkgById[id]; return p ? effectivePackage(p) : null; }
  function systemOfPackage(id) { buildIndexLight(); return sysById[pkgSystem[id]] || null; }
  var _idxStamp = '';
  function buildIndexLight() {
    var stamp = JSON.stringify([Object.keys(state.admin.pkgOverrides).length, (state.admin.addedSystems || []).length,
      Object.keys(state.admin.addedPackages).reduce(function (a, k) { return a + state.admin.addedPackages[k].length; }, 0),
      Object.keys(state.admin.addedCodes || {}).reduce(function (a, k) { return a + state.admin.addedCodes[k].length; }, 0),
      Object.keys(state.admin.addedFees || {}).reduce(function (a, k) { return a + state.admin.addedFees[k].length; }, 0),
      Object.keys(state.admin.addedProcedures || {}).reduce(function (a, k) { return a + state.admin.addedProcedures[k].length; }, 0),
      Object.keys(state.admin.hiddenSystems).length, Object.keys(state.admin.hiddenPackages).length,
      Object.keys(state.admin.sysOverrides).length, Object.keys(state.admin.pkgMoves || {}).length,
      JSON.stringify(state.admin.pkgMoves || {}), JSON.stringify(state.admin.kbmetaOverrides || {})]);
    if (stamp !== _idxStamp) { _idxStamp = stamp; buildIndex(); }
  }
  function refreshIndex() {
    applyLayerExtras();
    _idxStamp = '';
    buildIndexLight();
    try { if (root.WEChat && root.WEChat.invalidateIndex) root.WEChat.invalidateIndex(); } catch (e) {}
  }

  function allPackages(includeHidden) {
    var out = [];
    getSystems(includeHidden).forEach(function (s) {
      (includeHidden ? (s.packages || []) : visiblePackages(s)).forEach(function (p) { out.push(p); });
      (s.devices || []).forEach(function (p) { if (includeHidden || !state.admin.hiddenPackages[p.id]) out.push(p); });
    });
    return out;
  }

  function divisionOf(sys) {
    return (state.K.divisions || []).find(function (d) { return d.id === sys.division; }) || { id: sys.division, name_ar: sys.division, icon: '📦' };
  }

  /* ---------- prices & quota ----------
     AI CORE 4.0 Phase ج: all metric arithmetic lives in the ONE
     metric contract (scripts/metric-core-source.js → WEMetric).
     The store owns data (effective packages, taxonomy, validity)
     and delegates computation. priceOf stays a DISPLAY-ONLY raw
     value — never a ranking key across periods. */
  var _metric = null;
  function metric() {
    if (_metric) return _metric;
    _metric = root.WEMetric || null;
    if (!_metric && typeof module !== 'undefined' && module.exports) { try { _metric = require('./metric-core.js'); } catch (e) { _metric = null; } }
    return _metric;
  }
  function priceOf(p) { var e = effectivePackage(p); return e.price_incl != null ? e.price_incl : (e.price_egp != null ? e.price_egp : null); }
  function priceExclOf(p) { var e = effectivePackage(p); return e.price_excl != null ? e.price_excl : (e.price_excl_monthly != null ? e.price_excl_monthly : null); }
  function setupOf(p) { var e = effectivePackage(p); return e.setup_incl || 0; }
  function quotaGB(p, ctx) {
    var e = effectivePackage(p);
    var M = metric();
    if (M) return M.quotaTotalGB(e, ctx === 'mobile' ? 'mobile' : undefined);
    if (ctx === 'mobile' && e.mobile_internet_gb != null) return e.mobile_internet_gb;
    if (ctx === 'mobile' && e.mobile_internet_mb != null) return e.mobile_internet_mb / 1024;
    if (e.quota_total_gb != null) return e.quota_total_gb;
    if (e.quota_gb != null) return e.quota_gb;
    if (e.home_internet_super_gb != null) return e.home_internet_super_gb;
    if (e.home_internet_gb != null) return e.home_internet_gb;
    if (e.quota_mb != null) return e.quota_mb / 1024;
    if (e.mobile_internet_gb != null) return e.mobile_internet_gb;
    if (e.mobile_internet_mb != null) return e.mobile_internet_mb / 1024;
    if (e.adsl_gb != null) return e.adsl_gb;
    return null;
  }
  function egpPerGB(p, price, ctx) { var q = quotaGB(p, ctx); return q && price != null ? price / q : null; }
  function firstPayment(p) { var b = priceBreakdown(p); return b.first_invoice == null ? Math.round(setupOf(p) * 100) / 100 : b.first_invoice; }
  function twelveMonth(p) { var b = priceBreakdown(p); return b.twelve_month_total == null ? Math.round(setupOf(p) * 100) / 100 : b.twelve_month_total; }

  /* ===== Phase 5: explicit 11-category taxonomy + calculation integrity ===== */
  var KB_CATEGORIES = {
    mobile: 'باقات الموبايل', home: 'الإنترنت المنزلي FBB', air: 'WE Air', landline: 'الخط الأرضي',
    wallet: 'WE Cash / WE Pay', gold: 'WE Gold', devices: 'الأجهزة والراوترات', addons: 'الإضافات',
    international: 'الخدمات الدولية', offers: 'العروض', systems: 'الأنظمة والإجراءات'
  };
  function categoryLabel(id) { return KB_CATEGORIES[id] || id || ''; }
  function suggestCategory(p, sys) {
    var e = effectivePackage(p); sys = sys || systemOfPackage(p.id); var sid = sys ? sys.id : ''; var cat = e.category || '';
    var tags = [];
    function done(primary, extra) { (extra || []).forEach(function (t) { if (t && t !== primary && tags.indexOf(t) === -1) tags.push(t); }); return { category: primary, tags: tags }; }
    if (cat === 'device' || /^(dev-|cpe-|mifi-|wingle-|dex-)/.test(e.id || '') || sid === 'routers-cpe' || sid === 'mifi-devices' || sid === 'dex-cordless-d1005') return done('devices', [sid === 'we-air' ? 'air' : sid === 'we-business-air' ? 'air' : null]);
    if (sid === 'we-pay') return done('wallet');
    if (sid === 'we-gold') return done('gold', ['mobile', 'home']);
    if (sid === 'we-air' || sid === 'we-business-air') return done(cat === 'addon' ? 'addons' : 'air', ['air']);
    if (cat === 'wireless-internet' || cat === 'wireless-business') return done('air');
    if (sid === 'we-mix-plus') return done('home', ['air', 'mobile']);
    if (sid === 'we-mix') return done('mobile', ['home', 'air']);
    if (sid === 'roaming' || sid === 'fv-international' || /international|دولي/.test((e.name || '') + ' ' + sid)) return done('international', [sys && sys.division === 'FV' ? 'landline' : 'mobile']);
    if (cat === 'addon' || sid === 'internet-addons' || sid === 'nitro-extra' || sid === 'we-extra-addons' || sid === 'we-extra-minutes' || sid === 'fv-features' || sid === 'fv-marketing-calls' || /add-?on/i.test(e.name || '')) return done('addons', [sys && sys.division === 'FV' ? 'landline' : sys && sys.division === 'Mobile' ? 'mobile' : 'home']);
    if (sid === 'we-ardy-home' || sid === 'we-ardy-business') return done('landline');
    if (['indigo-open','indigo-cl','indigo-plus','new-kix','old-kix','ahlawy','system-12pt','tazbeet-old','old-control-kix','grandfather-control'].indexOf(sid) !== -1) return done('mobile');
    if (sid === 'indigo-home') return done('home', ['landline']);
    if (sid === 'agda3-shahna' || sid === 'we-vouchers' || cat === 'recharge') return done('offers', ['mobile']);
    if (/sa7el|ساحل/.test((e.id || '') + ' ' + (e.name || ''))) return done(e.period === 'annual' ? 'home' : 'offers', ['home', 'offers']);
    if (['we-space','we-sonic','we-life','we-onehome','onehome-enterprise','telephonet','indigo-home'].indexOf(sid) !== -1) return done('home', [e.landline_included || e.we_ardy || sid === 'we-onehome' || sid === 'we-life' ? 'landline' : null]);
    if (cat === 'home-internet' || cat === 'bundle-home' || cat === 'bundle-business') return done('home', ['landline']);
    if (sid === 'mobile-egypt') return done('mobile', ['international']);
    if (['recharge-services','business-sms','email-accounts','etit-tracking','child-parental-control','mobile-vas','sim-services','mnp','mobile-line-lifecycle','migration-rules','mobile-marketing-calls','fv-line-services','fv-atp','foreigners-docs','general-service-contract'].indexOf(sid) !== -1) return done('systems', [sys && sys.division === 'FV' ? 'landline' : 'mobile']);
    if (sys && sys.division === 'Mobile') return done('mobile');
    if (sys && sys.division === 'FBB') return done('home');
    if (sys && sys.division === 'FV') return done('landline');
    return done('systems');
  }
  function kbCategory(p, sys) {
    var e = effectivePackage(p); var ov = (state.admin && state.admin.pkgOverrides && state.admin.pkgOverrides[p.id]) || {};
    if (KB_CATEGORIES[ov.kb_category]) return ov.kb_category;
    if (KB_CATEGORIES[e.kb_category]) return e.kb_category;
    return suggestCategory(p, sys).category;
  }
  function kbTags(p, sys) {
    var e = effectivePackage(p); var ov = (state.admin && state.admin.pkgOverrides && state.admin.pkgOverrides[p.id]) || {};
    if (Array.isArray(ov.kb_tags)) return ov.kb_tags.slice();
    if (Array.isArray(e.kb_tags)) return e.kb_tags.slice();
    return suggestCategory(p, sys).tags;
  }
  function systemCategory(sys) {
    if (!sys) return 'systems';
    if (KB_CATEGORIES[sys.kb_category]) return sys.kb_category;
    var pkgs = (sys.packages || []).concat(sys.devices || []);
    if (pkgs.length) return kbCategory(pkgs[0], sys);
    if (sys.id === 'we-pay') return 'wallet'; if (sys.id === 'we-gold') return 'gold'; if (sys.id === 'we-air' || sys.id === 'we-business-air') return 'air';
    return sys.division === 'Mobile' ? 'mobile' : sys.division === 'FBB' ? 'home' : sys.division === 'FV' ? 'landline' : 'systems';
  }
  function vatRate() {
    var ov = state.admin && state.admin.kbmetaOverrides && state.admin.kbmetaOverrides.vat_rate;
    if (typeof ov === 'number' && ov >= 0 && ov < 1) return ov;
    var v = state.K && state.K.meta && state.K.meta.vat_rate; return typeof v === 'number' && v > 0 ? v : 0.14;
  }
  function round2(n) { return Math.round(n * 100) / 100; }
  function depositOf(p) { var e = effectivePackage(p); return e.deposit_egp != null ? e.deposit_egp : (e.deposit != null ? e.deposit : 0); }
  function linePriceOf(p) { var e = effectivePackage(p); return e.line_price_incl != null ? e.line_price_incl : null; }
  function priceBreakdown(p) {
    var e = effectivePackage(p); var sys = systemOfPackage(p.id); var rate = vatRate();
    var M = metric();
    if (M) {
      /* Phase ج: the contract computes; the store adds taxonomy.
         Output shape is the historical one plus contract fields
         (period_normalized, staff_monthly_equivalent, quota monthly). */
      var b = M.breakdown(e, sys, rate);
      b.category = kbCategory(p, sys); b.tags = kbTags(p, sys);
      return b;
    }
    var incl = priceOf(p); var excl = priceExclOf(p); var derivedIncl = false;
    if (incl == null && excl != null && sys && sys.division !== 'Mobile') { incl = round2(excl * (1 + rate)); derivedIncl = true; }
    if (excl == null && incl != null && sys && sys.division !== 'Mobile') excl = round2(incl / (1 + rate));
    var setup = setupOf(p); var deposit = depositOf(p); var line = linePriceOf(p);
    var firstInvoice = incl == null ? null : round2(incl + setup);
    var due = null;
    if (incl != null || line != null) due = round2((line != null ? line : incl) + setup + deposit);
    var staff = e.staff50_price_incl != null ? e.staff50_price_incl : null;
    var staffDue = staff == null ? null : round2(staff + setup + deposit);
    var monthlyEq = incl == null ? null : (e.period === 'annual' ? round2(incl / 12) : e.period === 'quarterly' ? round2(incl / 3) : incl);
    var mult = e.period === 'annual' ? 1 : e.period === 'quarterly' ? 4 : e.period === 'once' ? 1 : 12;
    var yearSub = incl == null ? null : round2(incl * mult);
    var yearTotal = incl == null ? null : round2(setup + yearSub);
    var yearWithDeposit = incl == null ? null : round2(yearTotal + deposit);
    return { incl: incl, excl: excl, derived_incl: derivedIncl, vat_rate: rate, vat_amount: (incl != null && excl != null) ? round2(incl - excl) : null,
      setup: setup, deposit: deposit, line_price: line, first_invoice: firstInvoice, due_at_contracting: due,
      staff_incl: staff, staff_due_at_contracting: staffDue, monthly_equivalent: monthlyEq, twelve_month_subscription: yearSub,
      twelve_month_total: yearTotal, twelve_month_with_deposit: yearWithDeposit, period: e.period || 'monthly', category: kbCategory(p, sys), tags: kbTags(p, sys) };
  }
  function installmentPlans(p) {
    var e = effectivePackage(p); var plans = [];
    function add(plan) { if (plan && plan.total_incl != null && plan.down_incl != null && plan.monthly_count) { plan.monthly_incl = round2((plan.total_incl - plan.down_incl) / plan.monthly_count); plan.computed_total = round2(plan.down_incl + plan.monthly_incl * plan.monthly_count); plans.push(plan); } }
    if (e.installments && typeof e.installments === 'object') {
      Object.keys(e.installments).forEach(function (k) { var v = e.installments[k]; if (v && typeof v === 'object') add({ label: k, months: v.months || Number(k) || null, total_excl: v.total_excl, total_incl: v.total_incl, down_incl: v.down_payment_incl, monthly_excl: v.monthly_excl, monthly_count: v.monthly_count }); });
    }
    var txt = String(e.installment || '');
    var re = /مقدم\s*(\d+)%\s*\(([\d.]+)\)\s*\+\s*(\d+)×([\d.]+)/g, m;
    while ((m = re.exec(txt))) add({ label: 'مقدم ' + m[1] + '%', down_pct: Number(m[1]), down_incl: Number(m[2]), monthly_count: Number(m[3]), monthly_incl_stated: Number(m[4]), total_incl: round2(Number(m[2]) + Number(m[3]) * Number(m[4])) });
    return plans;
  }
  function feeBreakdown(f) {
    if (!f) return null;
    var incl = f.amount_incl != null ? f.amount_incl : (f.amount != null ? f.amount : null); var excl = f.amount_excl != null ? f.amount_excl : null;
    return { incl: incl, excl: excl, vat_amount: (incl != null && excl != null) ? round2(incl - excl) : null, note: f.notes || f.note || null, name: f.name || '' };
  }
  function confirmationOf(p) {
    var fv = state.K && state.K.fact_validity; var c = fv && fv.confirmations && fv.confirmations[p.id];
    if (c) return c;
    var sys = systemOfPackage(p.id); var disc = disclosureFor(p, sys);
    if (disc) return { state: /موظفين/.test(disc) ? 'staff-conflicted' : 'conflicted', disclosure: disc };
    var e = effectivePackage(p);
    if (e.price_confirmed) return { state: 'confirmed' };
    return { state: 'audited' };
  }
  function isRecommendable(p, opts) {
    opts = opts || {};
    if (!isSellable(p) || isGrandfather(p)) return false;
    var c = confirmationOf(p);
    if (c.state === 'conflicted') return false;
    if (opts.billing && c.state === 'billing-uncertain') return false;
    return true;
  }
  function sourceLine(p, sys) {
    var e = p ? (p.id ? effectivePackage(p) : p) : null;
    var pc = e && e.price_confirmed ? String(e.price_confirmed).match(/\d{4}-\d{2}-\d{2}/) : null;
    var d = (e && e.reviewed_at) || (pc && pc[0]) || (e && e.official && e.official.checked) || (sys && sys.reviewed_at) || ((p || sys) ? '2026-12-05' : null);
    return 'المصدر: بيانات الشركة الرسمية' + (d ? ' — آخر مراجعة ' + d : '');
  }

  var SYSTEM_TARGET = {
    'we-ardy-home': ['fv'], 'we-ardy-business': ['fv'], 'we-extra-minutes': ['service'], 'we-extra-addons': ['service'],
    'fv-features': ['service'], 'fv-marketing-calls': ['service'], 'fv-international': ['service'], 'dex-cordless-d1005': ['device'],
    'fv-line-services': ['service'], 'fv-atp': ['service'],
    'we-space': ['fbb'], 'we-life': ['fbb'], 'we-sonic': ['fbb'], 'we-onehome': ['fbb', 'fv'], 'telephonet': ['fbb', 'fv'],
    'we-air': ['fbb'], 'we-business-air': ['fbb'], 'internet-addons': ['service'], 'routers-cpe': ['device'], 'onehome-enterprise': ['fbb', 'fv'],
    'we-gold': ['gold'], 'we-pay': ['wallet'], 'mobile-vas': ['service'], 'recharge-services': ['service'], 'foreigners-docs': [],
    'roaming': ['service'], 'agda3-shahna': ['service'], 'nitro-extra': ['service']
  };
  function targetCats(p) {
    var e = effectivePackage(p);
    if (e.category === 'device') return ['device'];
    var sys = systemOfPackage(p.id);
    if (sys && SYSTEM_TARGET[sys.id]) return SYSTEM_TARGET[sys.id].slice();
    if (sys) return sys.division === 'FV' ? ['fv'] : sys.division === 'FBB' ? ['fbb'] : ['mobile'];
    return ['mobile'];
  }

  /* ---------- formatters ---------- */
  function fmtMoney(n) { if (n == null || isNaN(n)) return '—'; return Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function availabilityOf(p) {
    var e = effectivePackage(p);
    if (e.availability) return e.availability;
    var s = systemOfPackage(p.id);
    return (s && s.availability) || 'current';
  }
  function isGrandfather(p) { var a = availabilityOf(p); return a === 'grandfather' || a === 'check'; }
  function gfBadge(p) {
    var a = availabilityOf(p);
    if (a === 'grandfather') return '🕰️ Grandfather — غير متاحة للاشتراك الجديد';
    if (a === 'check') return '🕰️ قيد التأكيد — تأكد من التوفر قبل البيع';
    return '';
  }
  function successorOf(p) {
    var s = systemOfPackage(p.id);
    if (!s) return null;
    if (s.successor) return sysById[s.successor] || null;
    /* package-level grandfather inside a current system (e.g. FMC Legacy in WE Life): successor = the system's current tiers */
    if (isGrandfather(p)) return s;
    return null;
  }
  function isMBNative(p) {
    var e = effectivePackage(p);
    return e.quota_mb != null || e.mobile_internet_mb != null;
  }
  function unitPriceLabel(p, price, ctx) {
    var e = effectivePackage(p);
    var mb = (ctx === 'mobile' && e.mobile_internet_mb != null) ? e.mobile_internet_mb : (e.quota_mb != null ? e.quota_mb : e.mobile_internet_mb);
    if (mb != null && price > 0) return (Math.round(price * 1000 / mb * 100) / 100).toFixed(2) + ' ج/1000 ميجا';
    var eg = egpPerGB(p, price, ctx);
    return eg != null ? eg.toFixed(2) + ' ج/جيجا' : null;
  }
  function quotaLabel(p, ctx) {
    var e = effectivePackage(p);
    if (ctx === 'mobile' && e.mobile_internet_mb != null) return fmtNum(e.mobile_internet_mb) + ' ميجا';
    if (e.quota_mb != null) return fmtNum(e.quota_mb) + ' ميجا';
    if (e.mobile_internet_mb != null) return fmtNum(e.mobile_internet_mb) + ' ميجا';
    var q = quotaGB(p, ctx);
    return q != null ? fmtQuota(q) : '—';
  }
  function fmtQuota(gb) {
    if (gb == null || isNaN(gb)) return '—';
    if (gb < 1) return Math.round(gb * 1024) + ' ميجا';
    var v = Math.round(gb * 10) / 10;
    return (v % 1 === 0 ? String(Math.round(v)) : String(v)) + ' جيجا';
  }
  function fmtNum(n) {
    if (n == null || isNaN(n)) return '—';
    var v = Math.round(n * 100) / 100;
    return Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  function fmtDate(iso) { if (!iso) return '—'; var p = String(iso).split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : iso; }
  function periodLabel(p) { return { monthly: '/شهر', annual: '/سنة', yearly: '/سنة', quarterly: '/ربع سنة', once: 'مرة واحدة' }[p.period] || ''; }
  function billingLabel(p) { return p.billing === 'prepaid' ? 'كارت' : p.billing === 'postpaid' ? 'فاتورة' : p.billing === 'cash' ? 'كاش' : (p.billing || ''); }

  /* ---------- package field labels (Arabic) ---------- */
  var FIELD_LABELS = {
    name: 'الاسم', family: 'العائلة', category: 'التصنيف', billing: 'نظام الدفع', period: 'الفترة',
    price_incl: 'السعر شامل الضريبة', price_excl: 'السعر قبل الضريبة', price_excl_monthly: 'قبل الضريبة (شهري)',
    price_incl_monthly: 'شامل الضريبة (شهري)', price_egp: 'السعر (جنيه)', price_printed: 'السعر المطبوع',
    price_excl_nominal: 'القيمة الاسمية قبل الضريبة', staff50_price_incl: 'سعر الموظفين (خصم 50%) شامل الضريبة',
    setup_incl: 'تكلفة التعاقد', line_price_incl: 'سعر الخط', deposit: 'مبلغ التأمين', deposit_egp: 'مبلغ التأمين',
    quota_gb: 'السعة', quota_mb: 'السعة', quota_total_gb: 'السعة الكلية', quota_total_max_gb: 'السعة الكلية القصوى',
    quota_main_gb: 'السعة الأساسية', quota_gaming_gb: 'سعة الجيمينج', quota_gaming_max_gb: 'سعة الجيمينج القصوى',
    quota_streaming_gb: 'سعة الستريمنج', quota_streaming_max_gb: 'سعة الستريمنج القصوى', quota_bonus_max_gb: 'سعة إضافية قصوى',
    mobile_internet_gb: 'إنترنت موبايل', mobile_internet_mb: 'إنترنت موبايل', mobile_internet: 'إنترنت موبايل',
    home_internet_super_gb: 'إنترنت منزلي Super', home_internet_gb: 'إنترنت منزلي', home_internet_night_gb: 'إنترنت ليلي',
    night_window: 'فترة الليل', adsl_gb: 'سعة ADSL', adsl_speed: 'سرعة ADSL',
    speed_mbps: 'السرعة', upload_mbps: 'سرعة الرفع', technology: 'التكنولوجيا',
    minutes_local_gov: 'دقائق محلي ومحافظات', minutes_local: 'دقائق محلية', minutes_gov: 'دقائق محافظات',
    minutes_we_mobile: 'دقائق WE موبايل', minutes_other_mobile: 'دقائق شبكات أخرى', minutes_free: 'دقائق مجانية',
    local_minutes_and_sms: 'دقائق ورسائل محلية', international_minutes: 'دقائق دولية',
    international_minute_egp: 'الدقيقة الدولية (جنيه)', international_minute_egp_incl: 'الدقيقة الدولية شامل الضريبة',
    intl_discount: 'خصم دولي', units: 'الوحدات', base_minutes_total: 'الدقائق الأساسية', base_minutes_unit_based: 'دقائق بالوحدات',
    base_minutes_normal: 'دقائق عادية', group_minutes: 'دقائق المجموعة', company_minutes: 'دقائق الشركة', group_members: 'أعضاء المجموعة',
    quota_sms: 'الرسائل', price_per_sms_pt_excl: 'سعر الرسالة (قرش قبل الضريبة)',
    code: 'الكود', cancel_code: 'كود الإلغاء', validity: 'الصلاحية', validity_days: 'الصلاحية (يوم)',
    features: 'المزايا', notes: 'ملاحظات', throttling_note: 'بعد نفاد السعة', content: 'المحتوى',
    iptv: 'التلفزيون IPTV', streaming_rg_gb: 'ستريمنج RG', voucher: 'قسيمة', landline_included: 'يشمل خط أرضي',
    home_visit: 'زيارة منزلية', stb_offer: 'عرض STB', double_apps: 'تطبيقات مضاعفة',
    variant: 'الصورة', voice_variant: 'نسخة الصوت', voice_minutes: 'دقائق الصوت', voice_scope: 'نطاق الصوت',
    voice_component_excl: 'مكون الصوت قبل الضريبة', internet_component_excl: 'مكون الإنترنت قبل الضريبة', voice_content: 'محتوى الصوت',
    we_air_alternative: 'بديل WE Air', landline_ardy: 'الخط الأرضي', shared_extra_lines: 'خطوط إضافية للمشاركة',
    total_lines_incl_owner: 'إجمالي الخطوط شامل المالك', roaming_internet_gb: 'إنترنت تجوال',
    entertainment_apps: 'تطبيقات ترفيهية', we_flight: 'WE Flight', we_bonus_points_per_egp: 'نقاط WE Bonus لكل جنيه',
    annual_purchase_voucher_egp: 'قسيمة شراء سنوية', phone_installment_cap_egp: 'حد تقسيط الهواتف',
    credit_limit: 'الحد الائتماني', credit_limit_egp: 'الحد الائتماني', bss_name: 'اسم BSS', ardy_name: 'اسم الأرضي',
    we_ardy: 'WE Ardy', after_units_rate: 'سعر ما بعد الوحدات', out_of_bundle_piasters: 'خارج الباقة (قرش)',
    out_of_bundle_mb: 'خارج الباقة (ميجا)', out_rate: 'سعر خارج الباقة', out_mb_rate: 'سعر الميجا خارج الباقة',
    roaming_receive_minute_egp: 'دقيقة الاستقبال بالتجوال', favourite_number: 'رقم مفضل', favourite_number_egp: 'رقم مفضل (جنيه)',
    net_rollover: 'ترحيل السعة', consumption_rate: 'معدل الاستهلاك', audience: 'الفئة المستهدفة',
    price_per_minute_piasters: 'سعر الدقيقة (قرش)', price_first_time_excl: 'أول مرة قبل الضريبة', price_annual_excl: 'السنوي قبل الضريبة',
    installments: 'التقسيط'
  };
  Object.assign(FIELD_LABELS, {
    conflict_note: 'ملاحظة على السعر', installment: 'التقسيط', iptv_note: 'ملحوظة IPTV',
    minutes_note: 'ملحوظة الدقائق', price_note: 'ملحوظة السعر', quota_split: 'توزيع السعة',
    we_air_quota_gb: 'سعة WE Air'
  });

  var SKIP_FIELDS = { id: 1, tags: 1, _edited: 1, _updated_at: 1, _adminAdded: 1, _hidden: 1, kb_category: 1, kb_tags: 1, reviewed_at: 1, billing_group: 1 };
  var FIELD_ORDER = ['price_incl', 'price_excl', 'price_excl_monthly', 'price_incl_monthly', 'price_egp', 'price_excl_nominal', 'staff50_price_incl',
    'setup_incl', 'line_price_incl', 'deposit', 'deposit_egp', 'quota_gb', 'quota_total_gb', 'quota_mb', 'speed_mbps', 'upload_mbps',
    'minutes_local_gov', 'minutes_local', 'local_minutes_and_sms', 'units', 'code', 'cancel_code', 'billing', 'period', 'variant', 'voice_variant'];

  function fieldValueText(key, v) {
    if (v == null || v === '') return null;
    if (typeof v === 'boolean') return v ? 'نعم' : 'لا';
    if (Array.isArray(v)) return v.length ? v.join('، ') : null;
    if (typeof v === 'object') {
      var parts = Object.keys(v).map(function (k) { return k + ': ' + v[k]; });
      return parts.length ? parts.join(' — ') : null;
    }
    if (/quota_gb|_gb$|home_internet|mobile_internet_gb|adsl_gb/.test(key) && typeof v === 'number') return fmtQuota(v);
    if (/quota_mb|_mb$/.test(key) && typeof v === 'number') return fmtNum(v) + ' ميجا';
    if (/price|setup|deposit|_egp$|cap|voucher/.test(key) && typeof v === 'number') return fmtMoney(v) + ' ج';
    if (/speed|upload/.test(key) && typeof v === 'number') return fmtNum(v) + ' ميجا';
    if (key === 'billing') return billingLabel({ billing: v });
    if (key === 'period') return { monthly: 'شهري', annual: 'سنوي', quarterly: 'ربع سنوي', once: 'مرة واحدة' }[v] || v;
    if (key === 'voice_variant') return v === 'voice40' ? 'صوت 40 (600 دقيقة)' : v === 'voice50' ? 'صوت 50 (3750 دقيقة)' : v;
    if (typeof v === 'number') return fmtNum(v);
    return String(v);
  }

  /* ordered spec rows for a package: [{label, value, key}] excluding name/features/notes (rendered separately) */
  function specRows(p) {
    var e = effectivePackage(p);
    var keys = Object.keys(e).filter(function (k) {
      return !SKIP_FIELDS[k] && k !== 'name' && k !== 'features' && k !== 'notes' && k !== 'family' && k !== 'category' && k !== 'source_page' && k !== 'throttling_note';
    });
    keys.sort(function (a, b) {
      var ia = FIELD_ORDER.indexOf(a), ib = FIELD_ORDER.indexOf(b);
      if (ia === -1) ia = 99; if (ib === -1) ib = 99;
      return ia - ib || a.localeCompare(b);
    });
    var rows = [];
    keys.forEach(function (k) {
      var t = fieldValueText(k, e[k]);
      if (t != null) rows.push({ key: k, label: FIELD_LABELS[k] || k, value: t, raw: e[k] });
    });
    return rows;
  }

  function priceRange(sys) {
    var ps = visiblePackages(sys).filter(function (p) { return isRecommendable(p); }).map(priceOf).filter(function (v) { return v != null; });
    if (!ps.length) return null;
    return { min: Math.min.apply(null, ps), max: Math.max.apply(null, ps) };
  }

  /* ===== billing-group classification (Amr 2026-12-06): كارت / فاتورة / شركات =====
     Deterministic, derived ONLY from data fields (billing, category, family, names,
     descriptions). Pure helpers — no existing behavior changes. groupBasis returns
     the evidence string; 'uncertain' flags division-default assignments. */
  var GROUP_LABELS = { card: 'أنظمة الكارت', bill: 'أنظمة الفاتورة', corp: 'أنظمة الشركات' };
  var GROUP_SHORT = { card: 'كارت', bill: 'فاتورة', corp: 'شركات' };
  var GROUP_ORDER = ['card', 'bill', 'corp'];
  var CORP_NAME_RX = /business|enterprise|corporate|etit|شركات|تجاري/i;
  var CORP_PHRASE_RX = /للشركات|للتجاري|موجهة أساساً للتجاري|العميل التجاري|الخط الأرضي التجاري|للمؤسسات|المكالمات التسويقية/;
  function systemCorporate(sys) {
    if (!sys) return false;
    if (CORP_NAME_RX.test((sys.name_en || '') + ' ' + (sys.name_ar || ''))) return true;
    return CORP_PHRASE_RX.test(sys.description || '');
  }
  function divisionDefaultGroup(div) { return (div === 'FV' || div === 'GEN') ? 'bill' : 'card'; }
  function groupOfPackage(p, sys) { return groupBasis(p, sys).group; }
  /* Phase 2 (M1): the runtime classifier below is now SUGGESTION-ONLY.
     The stored billing_group (materialized in the KB metadata layer and
     baked into the payload) is authoritative; an admin billing correction
     in the unified override store outranks it. suggestGroupBasis keeps
     the original evidence classifier for admin-added packages and for
     generating the materialized values. */
  var BILLING_GROUPS = { card: 1, bill: 1, corp: 1 };
  function billingGroupFromRaw(billing) {
    if (billing === 'prepaid') return 'card';
    if (billing === 'postpaid') return 'bill';
    if (billing === 'prepaid/postpaid add-on') return 'bill';
    if (billing === 'cash' || billing === 'cash/installment') return 'bill';
    return null;
  }
  /* Manual billing classification (Amr, 2026-12-10): precedence is
     (1) per-package exception set by Amr, (2) his raw-billing correction,
     (3) his SYSTEM-level classification («تصنيف يدوي — عمرو», ground truth
     that re-imports and te.eg sync can never overwrite), (4) the stored
     materialized group, (5) the suggestion classifier. */
  function manualSystemGroup(sys) {
    if (!sys) return null;
    var so = state.admin && state.admin.sysOverrides && state.admin.sysOverrides[sys.id];
    var g = (so && so.billing_group) || sys.billing_group;
    return BILLING_GROUPS[g] ? g : null;
  }
  function groupBasis(p, sys) {
    var e = effectivePackage(p);
    sys = sys || systemOfPackage(p.id);
    var ov = (state.admin && state.admin.pkgOverrides && state.admin.pkgOverrides[p.id]) || {};
    if (BILLING_GROUPS[ov.billing_group]) return { group: ov.billing_group, basis: 'استثناء باقة يدوي — عمرو', stored: true, manual: true };
    if (ov.billing) {
      var og = billingGroupFromRaw(ov.billing);
      if (og) return { group: og, basis: 'billing=' + ov.billing + ' (تصحيح أدمن مخزن)', stored: true };
    }
    var mg = manualSystemGroup(sys);
    if (mg) return { group: mg, basis: 'تصنيف يدوي — عمرو', stored: true, manual: true };
    if (BILLING_GROUPS[e.billing_group]) return { group: e.billing_group, basis: e.billing_basis || 'تصنيف فوترة مخزن في قاعدة المعرفة', stored: true, uncertain: !!e.billing_uncertain };
    return suggestGroupBasis(p, sys);
  }
  /* Confirmation state for the billing review list: a system is confirmed
     only when Amr set/confirmed its type himself. Uncertain = carries
     uncertain packages or spans more than one group without a manual set. */
  function systemBillingState(sys) {
    var so = (state.admin && state.admin.sysOverrides && state.admin.sysOverrides[sys.id]) || {};
    var manual = manualSystemGroup(sys);
    var counts = systemGroupCounts(sys);
    var groups = GROUP_ORDER.filter(function (g) { return counts[g] > 0; });
    var uncertainCount = 0;
    visiblePackages(sys).forEach(function (p) { if (groupBasis(p, sys).uncertain) uncertainCount++; });
    return {
      group: manual || groups[0] || systemGroupOf(sys),
      groups: groups.length ? groups : [systemGroupOf(sys)],
      counts: counts,
      manual: !!manual,
      confirmed: so.billing_confirmed === true || sys.billing_confirmed === true,
      uncertainCount: uncertainCount,
      mixed: groups.length > 1
    };
  }
  function suggestGroupBasis(p, sys) {
    var e = effectivePackage(p);
    sys = sys || systemOfPackage(p);
    /* 1) corporate evidence wins over billing (شركات is its own group) */
    if (e.category === 'business-mobile' || e.category === 'wireless-business' || e.category === 'bundle-business')
      return { group: 'corp', basis: 'تصنيف البيانات: ' + e.category };
    if (e.family && /business|enterprise/i.test(e.family))
      return { group: 'corp', basis: 'عائلة الباقة: ' + e.family };
    if (e.name && /corporate/i.test(e.name))
      return { group: 'corp', basis: 'اسم الباقة Corporate' };
    if (systemCorporate(sys))
      return { group: 'corp', basis: 'نظام شركات في البيانات (الاسم/الوصف)' };
    /* 2) explicit billing field */
    if (e.billing === 'prepaid') return { group: 'card', basis: 'billing=prepaid في البيانات' };
    if (e.billing === 'postpaid') return { group: 'bill', basis: 'billing=postpaid في البيانات' };
    if (e.billing === 'prepaid/postpaid add-on')
      return { group: 'bill', basis: 'إضافة للفئتين (كارت وفاتورة) — تُحسب فاتورة', uncertain: true };
    if (e.billing === 'cash' || e.billing === 'cash/installment')
      return { group: 'bill', basis: 'جهاز كاش/تقسيط على الفاتورة', uncertain: true };
    /* 3) category signals */
    if (e.category === 'mobile-prepaid' || e.category === 'recharge' || e.category === 'mobile-data')
      return { group: 'card', basis: 'تصنيف البيانات: ' + e.category };
    if (e.category === 'device')
      return { group: 'bill', basis: 'جهاز يُباع/يُقسّط مع الاشتراك', uncertain: true };
    if (e.category === 'addon' && sys) {
      var pre = 0, post = 0;
      (sys.packages || []).forEach(function (q) { var qe = effectivePackage(q); if (qe.billing === 'prepaid') pre++; else if (qe.billing === 'postpaid') post++; });
      if (pre > post) return { group: 'card', basis: 'إضافة تتبع نظامها (أغلبية كارت)' };
      if (post > pre) return { group: 'bill', basis: 'إضافة تتبع نظامها (أغلبية فاتورة)' };
    }
    /* 4) family signals */
    if (e.family && /nitro/i.test(e.family)) return { group: 'card', basis: 'عائلة Nitro (كارت في البيانات)' };
    if (e.family && /onehome/i.test(e.family)) return { group: 'card', basis: 'عائلة WE OneHome (كارت في البيانات)' };
    if (e.family && /sonic/i.test(e.family)) return { group: 'card', basis: 'عائلة WE Sonic (كارت في البيانات)' };
    /* 5) named evidence */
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
    /* 6) system-evidence rules (Mission Phase 3 classification debt): every
       billing=null package is classified from data evidence — system
       descriptions that name the billing type, sibling-majority billing, or
       division service nature — or stays honestly uncertain */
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
    /* sibling-majority: a system whose explicitly-billed packages overwhelmingly
       share one billing type classifies its unclassified siblings the same way */
    if (sys) {
      var _pre = 0, _post = 0;
      (sys.packages || []).forEach(function (q) { var qe = effectivePackage(q); if (qe.billing === 'prepaid') _pre++; else if (qe.billing === 'postpaid') _post++; });
      if (_pre >= 3 && _pre >= _post * 4) return { group: 'card', basis: 'أغلبية باقات النظام كارت في البيانات (' + _pre + ' كارت)' };
      if (_post >= 3 && _post >= _pre * 4) return { group: 'bill', basis: 'أغلبية باقات النظام فاتورة في البيانات (' + _post + ' فاتورة)' };
    }
    /* 7) division default */
    var div = sys ? sys.division : null;
    return { group: divisionDefaultGroup(div), basis: 'افتراضي القسم (' + (div || '؟') + ') — لا إشارة مباشرة في البيانات', uncertain: true };
  }
  function systemGroupCounts(sys) {
    var c = { card: 0, bill: 0, corp: 0 };
    visiblePackages(sys).forEach(function (p) { c[groupOfPackage(p, sys)]++; });
    return c;
  }
  function systemGroupOf(sys) {
    var mg = manualSystemGroup(sys);
    if (mg) return mg;
    /* group for a system with no visible packages: corporate evidence, else division default */
    if (systemCorporate(sys)) return 'corp';
    if (/nitro|mifi|recharge/i.test(sys.id)) return 'card';
    if (/شحن|لخطوط الكارت/.test((sys.name_ar || '') + ' ' + (sys.description || ''))) return 'card';
    if (/آجل الدفع/.test(sys.description || '')) return 'bill';
    if (sys.id === 'we-vouchers') return 'card';
    return divisionDefaultGroup(sys.division);
  }
  function systemGroups(sys) {
    var c = systemGroupCounts(sys);
    var gs = GROUP_ORDER.filter(function (g) { return c[g] > 0; });
    return gs.length ? gs : [systemGroupOf(sys)];
  }
  function divisionGroupCounts(divId) {
    var out = { card: { systems: 0, packages: 0 }, bill: { systems: 0, packages: 0 }, corp: { systems: 0, packages: 0 } };
    getSystems(true).filter(function (x) { return x.division === divId; }).forEach(function (sys) {
      var c = systemGroupCounts(sys);
      GROUP_ORDER.forEach(function (g) { if (c[g] > 0) { out[g].systems++; out[g].packages += c[g]; } });
      if (!visiblePackages(sys).length) out[systemGroupOf(sys)].systems++;
    });
    return out;
  }

  /* ---------- Phase 2: registry-driven conflict disclosure ----------
     Two open price conflicts are derivable from the data itself, so the
     disclosure fires identically on client and server (parity contract
     with api/_kb.js disclosureForKb) and stops firing the moment an
     admin correction makes the values agree:
     (1) WE Gold staff-50% price: package field vs Gold Home matrix cell
         (H2 — 600: 452.41 vs 451.86; 890: 664.72 vs 663.90;
          1200: 891.67 vs 890.58), awaiting Amr's BSS numbers.
     (2) WE Mix Plus 400: shown incl 802.70 vs excl×1.14 = 674.75 while
         every sibling Mix Plus package follows ×1.14 exactly (M5).
     Displayed prices are NEVER changed by disclosure — it only warns. */
  function goldStaffMatrixCell(e, sys) {
    if (!sys || !sys.matrices) return null;
    var m = sys.matrices.gold_home_staff50_price_incl;
    if (!m || !m.rows_super_gb) return null;
    var tier = e.price_excl_nominal;
    if (tier == null) return null;
    var rows = m.rows_super_gb;
    var sup = e.home_internet_super_gb;
    if (sup != null && rows[String(sup)] && rows[String(sup)][String(tier)] != null) return rows[String(sup)][String(tier)];
    var keys = Object.keys(rows).sort(function (a, b) { return Number(a) - Number(b); });
    for (var i = 0; i < keys.length; i++) {
      if (rows[keys[i]][String(tier)] != null) return rows[keys[i]][String(tier)];
    }
    return null;
  }
  /* Phase 4: validity + conflict-resolution awareness. The server
     ships state.K.fact_validity (packages/facts that are NOT current)
     and the conflict registry with admin resolutions applied.
     A resolved conflict stops its disclosure; a non-current package
     is never sellable. */
  function validityOf(p) {
    var fv = state.K && state.K.fact_validity;
    if (!fv || !p) return null;
    return (fv.packages && fv.packages[p.id]) || null;
  }
  function validityState(p) { var v = validityOf(p); return v ? v.state : 'current'; }
  function isSellable(p) { return validityState(p) === 'current'; }
  function factValidity(key) {
    var fv = state.K && state.K.fact_validity;
    if (!fv || !key) return null;
    return (fv.facts && fv.facts[key]) || null;
  }
  function validityNote(p) {
    var v = validityOf(p);
    if (!v || v.state === 'current') return '';
    if (v.state === 'expired') return ' | الصلاحية: عرض منتهي' + (v.valid_to ? ' بتاريخ ' + v.valid_to : '') + ' — لا ترشحه للبيع؛ اذكره فقط كمرجع منتهي مع توجيه العميل لبديل حالي';
    if (v.state === 'future') return ' | الصلاحية: عرض مستقبلي يبدأ' + (v.valid_from ? ' ' + v.valid_from : '') + ' — لا ترشحه كعرض حالي قبل تاريخ البدء';
    return ' | الصلاحية: غير منشور حاليًا (قيد المراجعة) — لا ترشحه ولا تعرض سعره كسعر حالي';
  }
  function conflictResolved(id) {
    var cs = (state.K && state.K.conflicts) || [];
    for (var i = 0; i < cs.length; i++) if (cs[i].id === id) return cs[i].status === 'resolved';
    return false;
  }

  function disclosureFor(p, sys) {
    var e = effectivePackage(p);
    sys = sys || systemOfPackage(p.id);
    if (!sys) return null;
    if (sys.id === 'we-gold' && e.staff50_price_incl != null) {
      if (conflictResolved('gold-staff-' + e.price_excl_nominal)) return null;
      var cell = goldStaffMatrixCell(e, sys);
      if (cell != null && Math.abs(cell - e.staff50_price_incl) <= 0.01) {
        /* a resolution aligned the matrix cell; if the conflict was reopened,
           the registry detail still carries the original conflicting value */
        var _oc = ((state.K && state.K.conflicts) || []).find(function (c) { return c.id === 'gold-staff-' + e.price_excl_nominal && c.status !== 'resolved'; });
        var _m = _oc && String(_oc.detail || '').match(/مصفوفة WE Gold Home \(([\d.]+)/);
        if (_m) cell = Number(_m[1]);
      }
      /* disclosure integrity (2026-12-11 live Q5): a cited table value
         equal to the computed half of the incl. price (375.93 class)
         is never a real matrix cell — fall back to the registry
         detail value (451.86 class) or cite no false value. */
      if (cell != null && e.price_incl != null && Math.abs(cell - Math.round(e.price_incl / 2 * 100) / 100) <= 0.01 && Math.abs(cell - e.staff50_price_incl) > 0.01) {
        var _oc2 = ((state.K && state.K.conflicts) || []).find(function (c) { return c.id === 'gold-staff-' + e.price_excl_nominal && c.status !== 'resolved'; });
        var _m2 = _oc2 && String(_oc2.detail || '').match(/مصفوفة WE Gold Home \(([\d.]+)/);
        cell = _m2 ? Number(_m2[1]) : null;
        if (cell == null) return 'سعر الموظفين بعد خصم 50% قيد التأكيد من السيستم الحي: المعروض ' + fmtMoney(e.staff50_price_incl) + ' ج — أكّد الرقم قبل البيع للموظفين.';
      }
      if (cell != null && Math.abs(cell - e.staff50_price_incl) > 0.01) {
        return 'سعر الموظفين بعد خصم 50% قيد التأكيد من السيستم الحي: المعروض ' + fmtMoney(e.staff50_price_incl) + ' ج وجدول WE Gold ' + fmtMoney(cell) + ' ج — أكّد الرقم قبل البيع للموظفين.';
      }
    }
    if (sys.id === 'we-mix-plus' && e.price_excl != null && e.price_incl != null) {
      if (conflictResolved('conflict-10')) return null;
      var _mult = 1 + vatRate();
      var calc = Math.round(e.price_excl * _mult * 100) / 100;
      if (Math.abs(e.price_incl - calc) > 1) {
        var sibOk = 0;
        (sys.packages || []).forEach(function (q) {
          var qe = effectivePackage(q);
          if (qe.price_excl != null && qe.price_incl != null && Math.abs(qe.price_incl - Math.round(qe.price_excl * _mult * 100) / 100) <= 1) sibOk++;
        });
        if (sibOk >= 2) {
          return 'السعر الشامل المعروض ' + fmtMoney(e.price_incl) + ' ج لا يساوي ' + fmtMoney(e.price_excl) + '×' + (Math.round(_mult * 10000) / 10000) + ' = ' + fmtMoney(calc) + ' ج — تعارض في بيانات الشركة، أكّد السعر من السيستم الحي قبل البيع.';
        }
      }
    }
    return null;
  }

  var api = {
    LS: LS, state: state, saveAll: saveAll, saveAdmin: saveAdmin, loadKnowledge: loadKnowledge, clearKnowledge: clearKnowledge,
    GROUP_LABELS: GROUP_LABELS, GROUP_SHORT: GROUP_SHORT, GROUP_ORDER: GROUP_ORDER,
    groupOfPackage: groupOfPackage, groupBasis: groupBasis, suggestGroupBasis: suggestGroupBasis, disclosureFor: disclosureFor, systemCorporate: systemCorporate,
    BILLING_GROUPS: BILLING_GROUPS, manualSystemGroup: manualSystemGroup, systemBillingState: systemBillingState,
    applyTextDataOverrides: applyTextDataOverrides, applyLayerExtras: applyLayerExtras, baseGeneral: baseGeneral, captureBaseSnapshots: captureBaseSnapshots, vatRate: vatRate,
    validityOf: validityOf, validityState: validityState, isSellable: isSellable, factValidity: factValidity, validityNote: validityNote, conflictResolved: conflictResolved,
    systemGroupCounts: systemGroupCounts, systemGroups: systemGroups, systemGroupOf: systemGroupOf,
    divisionGroupCounts: divisionGroupCounts,
    coach: function () { return state.coach || null; },
    getSystems: getSystems, getSystem: getSystem, getPackage: getPackage, systemOfPackage: systemOfPackage,
    allPackages: allPackages, visiblePackages: visiblePackages, effectivePackage: effectivePackage,
    divisionOf: divisionOf, priceOf: priceOf, priceExclOf: priceExclOf, setupOf: setupOf,
    quotaGB: quotaGB, quotaLabel: quotaLabel, availabilityOf: availabilityOf, isGrandfather: isGrandfather, gfBadge: gfBadge, successorOf: successorOf, isMBNative: isMBNative, unitPriceLabel: unitPriceLabel, egpPerGB: egpPerGB, firstPayment: firstPayment, twelveMonth: twelveMonth,
    targetCats: targetCats, KB_CATEGORIES: KB_CATEGORIES, categoryLabel: categoryLabel, kbCategory: kbCategory, kbTags: kbTags, suggestCategory: suggestCategory, systemCategory: systemCategory, priceBreakdown: priceBreakdown, installmentPlans: installmentPlans, feeBreakdown: feeBreakdown, depositOf: depositOf, linePriceOf: linePriceOf, confirmationOf: confirmationOf, isRecommendable: isRecommendable, sourceLine: sourceLine, fmtMoney: fmtMoney, fmtQuota: fmtQuota, fmtNum: fmtNum, fmtDate: fmtDate,
    periodLabel: periodLabel, billingLabel: billingLabel, specRows: specRows, fieldValueText: fieldValueText,
    FIELD_LABELS: FIELD_LABELS, priceRange: priceRange, refreshIndex: refreshIndex,
    persistAdmin: persistAdmin, refreshAdminLayer: refreshAdminLayer, noteServerBaseline: noteServerBaseline,
    normalizeLayer: normalizeLayer, isAdminSession: isAdminSession,
    SOURCE_NOTE: 'المعلومات المعروضة قد لا تكون دقيقة بالكامل — يُرجى مراجعة المواقع الرسمية للشركة مثل WE Wiki للتأكد من المعلومة قبل التعاقد.'
  };
  /* Editability audit: the disclaimer is admin-editable (kbmeta source_note) */
  Object.defineProperty(api, 'SOURCE_NOTE', {
    get: function () {
      var ov = state.admin && state.admin.kbmetaOverrides && state.admin.kbmetaOverrides.source_note;
      if (typeof ov === 'string' && ov) return ov;
      if (state.K && state.K.meta && state.K.meta.source_note) return state.K.meta.source_note;
      return 'المعلومات المعروضة قد لا تكون دقيقة بالكامل — يُرجى مراجعة المواقع الرسمية للشركة مثل WE Wiki للتأكد من المعلومة قبل التعاقد.';
    }
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WEStore = api;
})(typeof window !== 'undefined' ? window : globalThis);
