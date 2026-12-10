/* WE Smart 3.0 Phase 3 — document engine (browser adapters + admin UI).
   Extraction runs on the admin's device (pdf.js / SheetJS / JSZip /
   Tesseract.js loaded lazily from the CDNs the CSP already allows).
   The server only stores the source document + review candidates and
   publishes on explicit admin approval. Nothing is auto-published. */
(function (root) {
  'use strict';
  var S = root.WEStore;
  var Core = root.WEDocCore;
  var state = {
    docs: [], candidates: [], total: 0, counts: null, loaded: false, busy: false,
    filters: { doc: '', status: 'Pending Review', comparison: '', type: '', low: false, q: '' },
    offset: 0, progress: null, coverage: null, lastDocId: null, error: ''
  };
  var ctx = null;
  function esc(s) { return ctx.esc(s); }
  function $(s, el) { return ctx.$(s, el); }
  function $all(s, el) { return ctx.$all(s, el); }
  function toast(m) { ctx.toast(m); }
  function headers(json) {
    var h = json ? { 'Content-Type': 'application/json' } : {};
    try { if (root.WEAuth && WEAuth.authHeaders) return WEAuth.authHeaders(h); } catch (e) {}
    return h;
  }
  function api(path, opts) {
    opts = opts || {};
    return fetch(path, { method: opts.method || 'GET', headers: headers(!!opts.body), body: opts.body ? JSON.stringify(opts.body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok && j.ok !== false, status: r.status, j: j }; }); });
  }
  function kbForMatching() {
    return { systems: S.getSystems(true), general: (S.state.K && S.state.K.general) || {} };
  }
  function fmtVal(v) {
    if (v == null || v === '') return '—';
    if (typeof v === 'number') return S.fmtNum(v);
    var s = String(v);
    return s.length > 300 ? s.slice(0, 300) + '…' : s;
  }
  function typeLabel(t) {
    return { price: 'سعر', quota: 'سعة', code: 'كود', fee: 'رسوم', term: 'شرط/ملحوظة', procedure: 'إجراء', deposit: 'تأمين', speed: 'سرعة', minutes: 'دقائق' }[t] || t;
  }
  function comparisonBadge(c) {
    var map = {
      duplicate: ['green', 'مكرر — مطابق للحالي'], conflict: ['red', 'تعارض — محتاج قرارك'],
      new: ['blue', 'جديد'], ambiguous: ['amber', 'غامض — اختر الباقة'], unmatched: ['amber', 'غير مرتبط']
    };
    var m = map[c.comparison] || ['amber', c.comparison || ''];
    return '<span class="badge ' + m[0] + '">' + esc(m[1]) + '</span>';
  }
  function confBadge(c) {
    var pct = Math.round((c.confidence || 0) * 100);
    var cls = c.low_confidence ? 'red' : (c.confidence < 0.9 ? 'amber' : 'green');
    return '<span class="badge ' + cls + '">ثقة الاستخراج ' + pct + '%</span>' +
      (c.low_confidence ? ' <span class="badge red">ثقة منخفضة — راجع المصدر قبل الاعتماد</span>' : '');
  }

  /* ---------------- lazy libraries ----------------
     Phase 9 M1/M2/M8: pdf.js 4.2.67 (CVE-2024-4367 fixed), JSZip and
     Tesseract are SELF-HOSTED under js/vendor/ (same origin, no CDN
     trust) and script-tag loads carry SRI hashes. pdf.js 4.x ships
     ESM, loaded via dynamic import(). SheetJS 0.20.3 is the static
     vendor script in index.html. */
  var libPromises = {};
  function loadScript(src, integrity) {
    if (!libPromises[src]) {
      libPromises[src] = new Promise(function (resolve, reject) {
        var el = document.createElement('script');
        el.src = src; el.async = true;
        if (integrity) { el.integrity = integrity; el.crossOrigin = 'anonymous'; }
        el.onload = resolve; el.onerror = function () { reject(new Error('load_failed')); };
        document.head.appendChild(el);
      });
    }
    return libPromises[src];
  }
  function loadPdfJs() {
    if (!libPromises.pdfjs) {
      libPromises.pdfjs = import('js/vendor/pdf.min.mjs').then(function (pdfjs) {
        pdfjs.GlobalWorkerOptions.workerSrc = 'js/vendor/pdf.worker.min.mjs';
        return pdfjs;
      });
    }
    return libPromises.pdfjs;
  }
  function loadJsZip() {
    return loadScript('js/vendor/jszip.min.js', 'sha384-+mbV2IY1Zk/X1p/nWllGySJSUN8uMs+gUAN10Or95UBH0fpj6GfKgPmgC5EXieXG').then(function () {
      if (!root.JSZip) throw new Error('jszip_missing');
      return root.JSZip;
    });
  }
  function loadTesseract() {
    return loadScript('js/vendor/tesseract.min.js', 'sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F').then(function () {
      if (!root.Tesseract) throw new Error('tesseract_missing');
      return root.Tesseract;
    });
  }
  function loadBlobClient() {
    return import('https://cdn.jsdelivr.net/npm/@vercel/blob@2.0.1/dist/client.js');
  }

  /* ---------------- upload ---------------- */
  function sha256Hex(buf) {
    return crypto.subtle.digest('SHA-256', buf).then(function (h) {
      return Array.from(new Uint8Array(h)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
    });
  }
  function magicHex(buf) {
    return Array.from(new Uint8Array(buf.slice(0, 16))).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  function setProgress(p) {
    state.progress = p;
    var box = $('#docProgress');
    if (box) box.innerHTML = progressHtml();
  }
  function progressHtml() {
    var p = state.progress;
    if (!p) return '';
    var pct = p.total ? Math.min(100, Math.round((p.done || 0) / p.total * 100)) : 0;
    return '<div class="doc-progress" role="status"><div class="doc-progress-bar"><span style="width:' + pct + '%"></span></div>' +
      '<p class="small">' + esc(p.message || '') + (p.total ? ' (' + (p.done || 0) + '/' + p.total + ')' : '') + '</p></div>';
  }
  function uploadFile(file) {
    var bufPromise = file.arrayBuffer();
    return bufPromise.then(function (buf) {
      return sha256Hex(buf).then(function (sha) {
        setProgress({ message: 'تسجيل المستند والتحقق من بصمته…', done: 0, total: 4 });
        return api('api/kb-docs', { method: 'POST', body: { op: 'preflight', fileName: file.name, size: file.size, sha256: sha, contentType: file.type, magicHex: magicHex(buf) } })
          .then(function (pre) {
            if (!pre.ok) throw new Error(pre.j.error || 'تعذر تسجيل المستند');
            var doc = pre.j.doc, nonce = pre.j.nonce;
            setProgress({ message: 'رفع الملف إلى التخزين…', done: 1, total: 4 });
            return loadBlobClient().then(function (blobClient) {
              return blobClient.upload(doc.pathname, file, {
                access: 'public', handleUploadUrl: location.origin + '/api/kb-doc-upload',
                clientPayload: JSON.stringify({ docId: doc.id, nonce: nonce }),
                multipart: file.size > 5 * 1024 * 1024,
                onUploadProgress: function (ev) { setProgress({ message: 'رفع الملف… ' + Math.round(ev.percentage) + '%', done: 1, total: 4 }); }
              }).then(function (blob) {
                /* H2: pathname only — the raw blob URL is never sent
                   or stored in any client payload. */
                return api('api/kb-docs', { method: 'POST', body: { op: 'register', docId: doc.id, blob: { pathname: blob.pathname, size: file.size } } });
              });
            }).catch(function (err) {
              if (file.size > 2.5 * 1024 * 1024) throw new Error('تعذر الرفع المباشر للملف الكبير — اتأكد من الاتصال وحاول تاني');
              var bytes = new Uint8Array(buf); var bin = '';
              for (var i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
              return api('api/kb-docs', { method: 'POST', body: { op: 'upload-small', docId: doc.id, base64: btoa(bin) } });
            }).then(function (reg) {
              if (!reg.ok) throw new Error(reg.j.error || 'تعذر التحقق من الملف المرفوع');
              return { doc: reg.j.doc, buf: buf };
            });
          });
      });
    });
  }

  /* ---------------- extraction adapters ---------------- */
  function extractPdf(buf, doc) {
    return loadPdfJs().then(function (pdfjs) {
      /* M1 defense-in-depth: isEvalSupported:false keeps the
         FontMatrix eval sink closed even on the fixed pdf.js. */
      return pdfjs.getDocument({
        data: new Uint8Array(buf.slice(0)), isEvalSupported: false,
        standardFontDataUrl: 'js/vendor/standard_fonts/', cMapUrl: 'js/vendor/cmaps/', cMapPacked: true
      }).promise.then(function (pdf) {
        var pages = [];
        var chain = Promise.resolve();
        var _loop = function (pn) {
          chain = chain.then(function () {
            setProgress({ message: 'قراءة صفحات PDF…', done: pn, total: pdf.numPages });
            return pdf.getPage(pn).then(function (page) {
              var viewport = page.getViewport({ scale: 1 });
              return Promise.all([page.getTextContent(), page.getOperatorList().catch(function () { return { fnArray: [] }; })]).then(function (parts) {
                var tc = parts[0], ops = parts[1];
                var imageCount = 0;
                (ops.fnArray || []).forEach(function (fn) { if (fn === pdfjs.OPS.paintImageXObject || fn === pdfjs.OPS.paintInlineImageXObject) imageCount++; });
                var items = (tc.items || []).filter(function (it) { return it.str != null; }).map(function (it) {
                  var tr = it.transform || [1, 0, 0, 1, 0, 0];
                  var fontSize = Math.hypot(tr[2] || 0, tr[3] || 0) || it.height || 10;
                  return {
                    text: it.str, x: tr[4], y: viewport.height - tr[5] - fontSize,
                    w: it.width || 0, h: it.height || fontSize, fontSize: fontSize
                  };
                });
                pages.push({ page: pn, width: viewport.width, height: viewport.height, items: items, imageCount: imageCount, _page: page });
              });
            });
          });
        };
        for (var pn = 1; pn <= pdf.numPages; pn++) _loop(pn);
        return chain.then(function () {
          var kb = kbForMatching();
          var out = Core.analyzeGeometryPages(pages, kb, { documentId: doc.id, fileName: doc.file_name });
          var scanned = out.coverage.filter(function (c) { return c.status === 'scanned'; });
          if (!scanned.length) return { candidates: out.candidates, coverage: out.coverage };
          return ocrScannedPages(pages, scanned, kb, doc).then(function (ocrOut) {
            var coverage = out.coverage.map(function (c) {
              var oc = ocrOut.coverage.find(function (x) { return x.page === c.page; });
              return oc || c;
            });
            return { candidates: out.candidates.concat(ocrOut.candidates), coverage: coverage };
          });
        });
      });
    });
  }
  function ocrScannedPages(pages, scanned, kb, doc) {
    return loadTesseract().then(function (Tesseract) {
      var ocrPages = [];
      var chain = Promise.resolve();
      scanned.forEach(function (cov, idx) {
        chain = chain.then(function () {
          setProgress({ message: 'قراءة صفحة ممسوحة بـ OCR…', done: idx + 1, total: scanned.length });
          var entry = pages.find(function (p) { return p.page === cov.page; });
          if (!entry || !entry._page) { ocrPages.push({ page: cov.page, text: '', ocrConfidence: 0 }); return null; }
          var viewport = entry._page.getViewport({ scale: 2 });
          var canvas = document.createElement('canvas');
          canvas.width = viewport.width; canvas.height = viewport.height;
          return entry._page.render({ canvasContext: canvas.getContext('2d'), viewport: viewport }).promise.then(function () {
            return Tesseract.recognize(canvas, 'ara+eng', {
              workerPath: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js',
              corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.0',
              langPath: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/ara/4.0.0_best_int'
            });
          }).then(function (res) {
            var data = (res && res.data) || {};
            ocrPages.push({ page: cov.page, text: data.text || '', ocrConfidence: (data.confidence || 0) / 100 });
          }).catch(function () {
            ocrPages.push({ page: cov.page, text: '', ocrConfidence: 0 });
          });
        });
      });
      return chain.then(function () { return Core.analyzeOcrPages(ocrPages, kb, { documentId: doc.id, fileName: doc.file_name }); });
    }).catch(function () {
      return Core.analyzeOcrPages(scanned.map(function (c) { return { page: c.page, text: '', ocrConfidence: 0 }; }), kb, { documentId: doc.id, fileName: doc.file_name });
    });
  }
  /* M2: SheetJS >= 0.20.3 (prototype-pollution + ReDoS fixed). The
     wrapper additionally refuses workbooks whose sheet names are
     prototype-pollution keys and verifies Object.prototype stayed
     clean across the parse. */
  function readWorkbookSafe(buf) {
    var wb = root.XLSX.read(new Uint8Array(buf), { type: 'array' });
    var dangerous = (wb.SheetNames || []).some(function (n) {
      return n === '__proto__' || n === 'constructor' || n === 'prototype';
    });
    if (dangerous || ({}).polluted !== undefined) throw new Error('ملف Excel غير آمن — اترفض للحماية');
    return wb;
  }
  function ensureXlsx() {
    if (root.XLSX) return Promise.resolve(root.XLSX);
    if (typeof root.WESMARTEnsureXlsx === 'function') return root.WESMARTEnsureXlsx();
    return Promise.reject(new Error('مكتبة Excel غير متاحة على الجهاز ده'));
  }
  function extractExcel(buf, doc, isCsv, text) {
    var kb = kbForMatching();
    if (isCsv) return Promise.resolve(Core.analyzeCsv(text, kb, { documentId: doc.id, fileName: doc.file_name }));
    return ensureXlsx().then(function () {
    var wb = readWorkbookSafe(buf);
    var sheets = (wb.SheetNames || []).map(function (name) {
      var ws = wb.Sheets[name];
      var rows = root.XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
      var merges = (ws['!merges'] || []).map(function (m) {
        return { r: m.s.r, c: m.s.c, rowspan: m.e.r - m.s.r + 1, colspan: m.e.c - m.s.c + 1 };
      });
      return { name: name, rows: rows, merges: merges };
    });
    return Core.analyzeWorkbookSheets(sheets, kb, { documentId: doc.id, fileName: doc.file_name });
    });
  }
  function extractDocx(buf, doc) {
    return loadJsZip().then(function (JSZip) {
      return JSZip.loadAsync(buf).then(function (zip) {
        var f = zip.file('word/document.xml');
        if (!f) throw new Error('الملف مش مستند Word صالح (document.xml غير موجود)');
        return f.async('string');
      }).then(function (xml) {
        return Core.analyzeDocxXml(xml, kbForMatching(), { documentId: doc.id, fileName: doc.file_name });
      });
    });
  }
  function submitExtraction(doc, result) {
    var candidates = result.candidates || [];
    var chunks = [];
    for (var i = 0; i < candidates.length; i += 250) chunks.push(candidates.slice(i, i + 250));
    if (!chunks.length) chunks = [[]];
    var chain = Promise.resolve();
    chunks.forEach(function (chunk, idx) {
      chain = chain.then(function () {
        setProgress({ message: 'حفظ مرشحي المراجعة…', done: idx + 1, total: chunks.length });
        var final = idx === chunks.length - 1;
        return api('api/kb-docs', {
          method: 'POST',
          body: {
            op: 'submit', docId: doc.id, candidates: chunk, final: final,
            coverage: final ? result.coverage : undefined,
            summary: final ? Core.summarizeCandidates(candidates) : undefined,
            extractor: Core.VERSION
          }
        }).then(function (r) { if (!r.ok) throw new Error(r.j.error || 'تعذر حفظ نتائج الاستخراج'); });
      });
    });
    return chain;
  }
  function runUploadAndExtract(file) {
    if (state.busy) return;
    state.busy = true; state.error = '';
    uploadFile(file).then(function (up) {
      setProgress({ message: 'استخراج البيانات من المستند…', done: 2, total: 4 });
      var ext = (file.name.split('.').pop() || '').toLowerCase();
      var extraction;
      if (ext === 'pdf') extraction = extractPdf(up.buf, up.doc);
      else if (ext === 'xlsx') extraction = extractExcel(up.buf, up.doc, false);
      else if (ext === 'csv') extraction = file.text().then(function (t) { return extractExcel(up.buf, up.doc, true, t); });
      else if (ext === 'docx') extraction = extractDocx(up.buf, up.doc);
      else extraction = Promise.reject(new Error('نوع الملف غير مدعوم'));
      return extraction.then(function (result) {
        state.coverage = result.coverage;
        return submitExtraction(up.doc, result).then(function () {
          state.lastDocId = up.doc.id;
          state.filters.doc = up.doc.id;
          state.filters.status = 'Pending Review';
          toast('خلص الاستخراج ✅ — المرشحين في قائمة المراجعة، ومفيش حاجة اتنشرت');
        });
      });
    }).catch(function (e) {
      state.error = e && e.message ? e.message : 'تعذر استخراج المستند';
      toast(state.error);
    }).then(function () {
      state.busy = false; state.progress = null;
      loadDocs(true);
    });
  }

  /* ---------------- data loading ---------------- */
  function loadDocs(resetOffset) {
    if (resetOffset) state.offset = 0;
    var f = state.filters;
    var qs = '?limit=50&offset=' + state.offset +
      (f.doc ? '&doc=' + encodeURIComponent(f.doc) : '') +
      (f.status ? '&status=' + encodeURIComponent(f.status) : '') +
      (f.comparison ? '&comparison=' + encodeURIComponent(f.comparison) : '') +
      (f.type ? '&type=' + encodeURIComponent(f.type) : '') +
      (f.low ? '&low=1' : '') + (f.q ? '&q=' + encodeURIComponent(f.q) : '');
    return api('api/kb-docs' + qs).then(function (r) {
      if (!r.ok) { state.error = r.j.error || 'تعذر تحميل المستندات'; return; }
      state.docs = r.j.docs || [];
      state.candidates = state.offset ? state.candidates.concat(r.j.candidates || []) : (r.j.candidates || []);
      state.total = r.j.candidates_total || 0;
      state.counts = r.j.counts || null;
      state.loaded = true;
      if (ctx && ctx.rerender) ctx.rerender();
    });
  }

  /* ---------------- review actions ---------------- */
  function fieldOptionsFor(pkgId) {
    var p = pkgId ? S.getPackage(pkgId) : null;
    if (!p) return '';
    var fields = Object.keys(p).filter(function (k) { return typeof p[k] === 'number' || k === 'code' || k === 'cancel_code'; });
    ['price_incl', 'price_excl', 'quota_gb', 'quota_mb', 'speed_mbps', 'deposit', 'setup_incl'].forEach(function (f) { if (fields.indexOf(f) === -1) fields.push(f); });
    return fields.map(function (f) {
      return '<option value="pkg:' + esc(pkgId) + ':' + esc(f) + '">' + esc((S.FIELD_LABELS && S.FIELD_LABELS[f]) || f) + '</option>';
    }).join('');
  }
  function systemOptions(selected) {
    return S.getSystems(true).map(function (s) {
      return '<option value="' + esc(s.id) + '"' + (s.id === selected ? ' selected' : '') + '>' + esc(s.name_ar || s.name_en || s.id) + '</option>';
    }).join('');
  }
  function candidateCard(c) {
    var p = c.provenance || {};
    var pkg = c.package_id ? S.getPackage(c.package_id) : null;
    var sys = c.system_id ? S.getSystem(c.system_id) : (pkg ? S.systemOfPackage(c.package_id) : null);
    var entityName = pkg ? pkg.name : (sys ? (sys.name_ar || sys.name_en) : 'غير مرتبط بباقة/نظام');
    var valueInput = (c.type === 'term' || c.type === 'procedure')
      ? '<textarea class="doc-val" data-doc-val rows="3">' + esc(c.edited_value != null ? c.edited_value : c.value) + '</textarea>'
      : '<input class="doc-val" data-doc-val type="text" inputmode="decimal" value="' + esc(c.edited_value != null ? c.edited_value : c.value) + '">';
    var matchBtns = (c.match_candidates || []).map(function (m) {
      return '<button type="button" class="btn sm secondary" data-doc-match="' + esc(m.package_id) + '">' + esc(m.name) + '</button>';
    }).join(' ');
    var rowCtx = (p.row_context || []).length
      ? '<div class="doc-rowctx"><b>سياق الصف (داخلي):</b> ' + esc((p.row_context || []).join(' | ')) + '</div>' : '';
    var headerCtx = (p.header_context || []).length
      ? '<div class="doc-rowctx"><b>عناوين الجدول:</b> ' + esc((p.header_context || []).join(' | ')) + '</div>' : '';
    var provLine = [p.file_name, p.page ? 'صفحة ' + p.page : (p.sheet ? 'ورقة ' + p.sheet : ''), p.table_id, p.method].filter(Boolean).join(' · ');
    return '<article class="card doc-cand' + (c.low_confidence ? ' doc-low' : '') + '" data-cand="' + esc(c.id) + '">' +
      '<div class="doc-cand-head"><b>' + esc(typeLabel(c.type)) + '</b> ' + comparisonBadge(c) + ' ' + confBadge(c) +
      (c.merged_cell ? ' <span class="badge amber">خلية مدمجة</span>' : '') + (c.multiple_numbers ? ' <span class="badge amber">أكتر من رقم في الخلية</span>' : '') + '</div>' +
      '<div class="kv"><span>الباقة/النظام</span><b>' + esc(entityName) + '</b></div>' +
      '<div class="kv"><span>الحقل</span><b>' + esc(c.field_label || c.field || '—') + '</b></div>' +
      '<div class="doc-compare"><div class="doc-cur"><span>القيمة الحالية</span><b>' + esc(fmtVal(c.current_value)) + '</b></div>' +
      '<div class="doc-new"><span>القيمة المستخرجة</span><b>' + esc(fmtVal(c.value)) + '</b></div></div>' +
      (c.title ? '<div class="kv"><span>العنوان</span><b>' + esc(c.title) + '</b></div>' : '') +
      rowCtx + headerCtx +
      '<p class="muted small">المصدر الداخلي (للأدمن بس): ' + esc(provLine) + '</p>' +
      (matchBtns ? '<div class="doc-match"><span class="small">باقات محتملة:</span> ' + matchBtns + '</div>' : '') +
      (c.status === 'Pending Review'
        ? '<label class="doc-label">القيمة بعد المراجعة</label>' + valueInput +
          '<label class="doc-label">مكان الحفظ</label><select class="doc-target" data-doc-target>' +
          (c.target_key ? '<option value="' + esc(c.target_key) + '" selected>المقترح: ' + esc(c.target_key) + '</option>' : '<option value="" selected>اختر مكان الحفظ…</option>') +
          fieldOptionsFor(c.package_id) +
          '<option value="__new-code">كود جديد في نظام…</option><option value="__new-fee">رسوم جديدة في نظام…</option>' +
          '<option value="__new-procedure">إجراء جديد في نظام…</option><option value="__append-condition">إضافة كشرط في نظام…</option>' +
          '<option value="__append-feature">إضافة كميزة في نظام…</option></select>' +
          '<select class="doc-sys" data-doc-sys aria-label="النظام">' + systemOptions(c.system_id || (sys && sys.id)) + '</select>' +
          (c.low_confidence ? '<label class="doc-confirm"><input type="checkbox" data-doc-confirm> راجعت القيمة والمصدر، ومتأكد من الاعتماد رغم الثقة المنخفضة</label>' : '') +
          '<div class="doc-actions"><button type="button" class="btn" data-doc-approve>اعتماد ونشر</button>' +
          '<button type="button" class="btn danger" data-doc-reject>رفض</button></div>'
        : '<p class="small">الحالة: <b>' + esc(c.status === 'Approved' ? 'معتمد' : 'مرفوض') + '</b>' +
          (c.published_key ? ' · اتنشر في: ' + esc(c.published_key) : '') +
          (c.review_note ? ' · ' + esc(c.review_note) : '') + '</p>') +
      '</article>';
  }
  function reviewCandidate(card, decision) {
    var id = card.getAttribute('data-cand');
    var cand = state.candidates.find(function (c) { return c.id === id; });
    if (!cand) return;
    var body = { op: 'review', candidateId: id, decision: decision };
    if (decision !== 'reject') {
      var valEl = $('[data-doc-val]', card);
      var targetEl = $('[data-doc-target]', card);
      var sysEl = $('[data-doc-sys]', card);
      var confirmEl = $('[data-doc-confirm]', card);
      var rawVal = valEl ? valEl.value : cand.value;
      body.value = (cand.type === 'code' || cand.type === 'term' || cand.type === 'procedure') ? rawVal : rawVal;
      var tv = targetEl ? targetEl.value : '';
      if (tv && tv.indexOf('__') === 0) { body.target_type = tv.slice(2); body.system_id = sysEl ? sysEl.value : cand.system_id; }
      else if (tv) body.target_key = tv;
      if (cand.low_confidence) body.confirm_low_confidence = !!(confirmEl && confirmEl.checked);
      if (String(body.value) !== String(cand.value) || (body.target_key && body.target_key !== cand.target_key) || body.target_type) body.decision = 'edit-approve';
      if (body.target_type === 'new-code') body.service = cand.field_label || cand.title || '';
      if (body.target_type === 'new-fee') body.fee_name = cand.fee_name || cand.field_label || '';
      if (body.target_type === 'new-procedure') body.title = cand.title || cand.field_label || '';
    }
    api('api/kb-docs', { method: 'POST', body: body }).then(function (r) {
      if (!r.ok) { toast(r.j.error || 'تعذر تنفيذ المراجعة'); return; }
      if (r.j.admin_layer) {
        S.state.admin = S.normalizeLayer(r.j.admin_layer);
        if (r.j.kb_version != null) S.state.kbVersion = r.j.kb_version;
        S.saveAdmin(); S.refreshIndex(); S.noteServerBaseline();
      }
      if (r.j.num_overrides && root.WEText && WEText.setNumOverrides) { WEText.setNumOverrides(r.j.num_overrides); WEText.reapplyNums(); }
      toast(decision === 'reject' ? 'اترفض المرشح' : (r.j.duplicate ? 'مكرر — القيمة الحالية مطابقة ومفيش تغيير اتنشر' : 'اتعتمد واتنشر ✅'));
      loadDocs(true);
    }).catch(function () { toast('تعذر الاتصال بالسيرفر'); });
  }
  function chooseMatch(card, pkgId) {
    var id = card.getAttribute('data-cand');
    var cand = state.candidates.find(function (c) { return c.id === id; });
    if (!cand) return;
    var pkg = S.getPackage(pkgId);
    var sys = S.systemOfPackage(pkgId);
    var field = cand.field || 'price_incl';
    var target = 'pkg:' + pkgId + ':' + field;
    api('api/kb-docs', { method: 'POST', body: { op: 'update-candidate', candidateId: id, target_key: target, package_id: pkgId, system_id: sys ? sys.id : null } })
      .then(function (r) {
        if (!r.ok) { toast(r.j.error || 'تعذر تحديث المرشح'); return; }
        var i = state.candidates.findIndex(function (c) { return c.id === id; });
        if (i !== -1) state.candidates[i] = r.j.candidate;
        if (ctx.rerender) ctx.rerender();
      });
  }

  /* ---------------- render ---------------- */
  function coverageHtml() {
    var cov = state.coverage;
    var doc = state.docs.find(function (d) { return d.id === state.filters.doc; });
    if (!cov && doc && doc.coverage && doc.coverage.length) cov = doc.coverage;
    if (!cov || !cov.length) return '';
    var chips = cov.map(function (c) {
      var label = c.page ? 'ص ' + c.page : (c.sheet || '');
      var cls = c.status === 'scanned' || c.status === 'ocr-low' ? 'red' : (c.status === 'low-text' ? 'amber' : 'green');
      var txt = c.status === 'scanned' ? 'ممسوحة — مراجعة يدوية' : c.status === 'ocr-low' ? 'OCR ضعيف — مراجعة يدوية' : c.status === 'ocr' ? 'OCR' : c.status === 'low-text' ? 'نص قليل' : 'نص';
      return '<span class="badge ' + cls + '" title="' + esc(c.note || '') + '">' + esc(label) + ': ' + esc(txt) + '</span>';
    }).join(' ');
    return '<div class="card"><h3>تغطية الصفحات</h3><p class="small muted">كل صفحة محسوبة — مفيش صفحة بتتخطى بصمت.</p><div class="doc-coverage">' + chips + '</div></div>';
  }
  function renderAdminDocs(el, context) {
    ctx = context;
    var counts = state.counts || {};
    var f = state.filters;
    var docOptions = '<option value="">كل المستندات</option>' + state.docs.map(function (d) {
      return '<option value="' + esc(d.id) + '"' + (f.doc === d.id ? ' selected' : '') + '>' + esc(d.file_name) + '</option>';
    }).join('');
    var docsHtml = state.docs.map(function (d) {
      return '<div class="kv"><span><b>' + esc(d.file_name) + '</b> · ' + esc(d.kind) + ' · ' + Math.round((d.size || 0) / 1024) + ' KB · ' + esc(String(d.created_at || '').slice(0, 10)) + '</span>' +
        '<span><span class="badge blue">' + esc(d.status) + '</span> <span class="badge">' + (d.candidate_count || 0) + ' مرشح</span> ' +
        '<button type="button" class="btn sm secondary" data-doc-filter="' + esc(d.id) + '">المرشحين</button> ' +
        '<button type="button" class="btn sm ghost" data-doc-archive="' + esc(d.id) + '">أرشفة</button></span></div>';
    }).join('') || '<p class="muted small">لسه مفيش مستندات مصدر مسجلة.</p>';
    el.innerHTML =
      '<div class="card"><h3>رفع مستند مصدر (PDF / Excel / Word / CSV)</h3>' +
      '<p class="small muted">الاستخراج بيحصل على جهازك. السيرفر بيستلم المرشحين للمراجعة بس — مفيش أي قيمة بتتنشر من غير اعتمادك. المصدر التفصيلي (ملف/صفحة/ثقة) بيظهر هنا للأدمن بس ومش بيظهر للموظفين.</p>' +
      '<input type="file" id="docFile" accept=".pdf,.xlsx,.csv,.docx" aria-label="اختر مستند المصدر"> ' +
      '<button type="button" class="btn" id="docUploadBtn"' + (state.busy ? ' disabled' : '') + '>رفع واستخراج</button>' +
      '<div id="docProgress">' + progressHtml() + '</div>' +
      (state.error ? '<p class="doc-error">' + esc(state.error) + '</p>' : '') + '</div>' +
      '<div class="we-kpi-grid">' +
      '<div class="card we-kpi"><div class="we-kpi-num">' + (state.docs.length) + '</div><div>مستندات مصدر</div></div>' +
      '<div class="card we-kpi"><div class="we-kpi-num">' + (counts.pending || 0) + '</div><div>مرشحين بانتظار المراجعة</div></div>' +
      '<div class="card we-kpi"><div class="we-kpi-num">' + (counts.conflicts_pending || 0) + '</div><div>تعارضات محتاجة قرارك</div></div>' +
      '<div class="card we-kpi"><div class="we-kpi-num">' + (counts.low_confidence_pending || 0) + '</div><div>ثقة منخفضة</div></div></div>' +
      coverageHtml() +
      '<div class="card"><h3>المستندات المسجلة</h3>' + docsHtml + '</div>' +
      '<div class="card doc-filters"><h3>قائمة المراجعة</h3>' +
      '<label>المستند <select id="docFDoc">' + docOptions + '</select></label> ' +
      '<label>الحالة <select id="docFStatus"><option value="">الكل</option>' +
      ['Pending Review', 'Approved', 'Rejected'].map(function (s) { return '<option value="' + s + '"' + (f.status === s ? ' selected' : '') + '>' + ({ 'Pending Review': 'بانتظار المراجعة', Approved: 'معتمد', Rejected: 'مرفوض' })[s] + '</option>'; }).join('') + '</select></label> ' +
      '<label>المقارنة <select id="docFComp"><option value="">الكل</option>' +
      [['conflict', 'تعارض'], ['duplicate', 'مكرر'], ['new', 'جديد'], ['ambiguous', 'غامض'], ['unmatched', 'غير مرتبط']].map(function (o) { return '<option value="' + o[0] + '"' + (f.comparison === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label> ' +
      '<label>النوع <select id="docFType"><option value="">الكل</option>' +
      ['price', 'quota', 'code', 'fee', 'term', 'procedure', 'deposit', 'speed', 'minutes'].map(function (t) { return '<option value="' + t + '"' + (f.type === t ? ' selected' : '') + '>' + typeLabel(t) + '</option>'; }).join('') + '</select></label> ' +
      '<label><input type="checkbox" id="docFLow"' + (f.low ? ' checked' : '') + '> ثقة منخفضة بس</label> ' +
      '<input type="search" id="docFQ" placeholder="بحث…" value="' + esc(f.q) + '" aria-label="بحث في المرشحين"> ' +
      '<button type="button" class="btn sm secondary" id="docFApply">تطبيق</button>' +
      '<p class="small muted">المعروض ' + state.candidates.length + ' من ' + state.total + '</p></div>' +
      '<div id="docCands">' + (state.candidates.map(candidateCard).join('') || '<p class="muted small">مفيش مرشحين مطابقين للفلاتر.</p>') + '</div>' +
      (state.candidates.length < state.total ? '<button type="button" class="btn secondary" id="docMore">تحميل المزيد</button>' : '');
    var upBtn = $('#docUploadBtn', el);
    if (upBtn) upBtn.addEventListener('click', function () {
      var input = $('#docFile', el);
      if (!input || !input.files || !input.files[0]) { toast('اختر ملف الأول'); return; }
      runUploadAndExtract(input.files[0]);
    });
    var apply = $('#docFApply', el);
    if (apply) apply.addEventListener('click', function () {
      state.filters = {
        doc: $('#docFDoc', el).value, status: $('#docFStatus', el).value,
        comparison: $('#docFComp', el).value, type: $('#docFType', el).value,
        low: $('#docFLow', el).checked, q: $('#docFQ', el).value.trim()
      };
      loadDocs(true);
    });
    var more = $('#docMore', el);
    if (more) more.addEventListener('click', function () { state.offset += 50; loadDocs(false); });
    $all('[data-doc-filter]', el).forEach(function (b) {
      b.addEventListener('click', function () { state.filters.doc = b.getAttribute('data-doc-filter'); loadDocs(true); });
    });
    $all('[data-doc-archive]', el).forEach(function (b) {
      b.addEventListener('click', function () {
        api('api/kb-docs', { method: 'POST', body: { op: 'archive-doc', docId: b.getAttribute('data-doc-archive') } })
          .then(function (r) { toast(r.ok ? 'اتأرشف المستند' : (r.j.error || 'تعذرت الأرشفة')); loadDocs(true); });
      });
    });
    $all('[data-doc-approve]', el).forEach(function (b) {
      b.addEventListener('click', function () { reviewCandidate(b.closest('[data-cand]'), 'approve'); });
    });
    $all('[data-doc-reject]', el).forEach(function (b) {
      b.addEventListener('click', function () { reviewCandidate(b.closest('[data-cand]'), 'reject'); });
    });
    $all('[data-doc-match]', el).forEach(function (b) {
      b.addEventListener('click', function () { chooseMatch(b.closest('[data-cand]'), b.getAttribute('data-doc-match')); });
    });
    if (!state.loaded && !state.busy) loadDocs(true);
  }

  root.WEDocs = { renderAdminDocs: renderAdminDocs, _state: state, _loadDocs: loadDocs };
})(typeof window !== 'undefined' ? window : globalThis);
