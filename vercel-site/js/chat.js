/* WE Smart — المساعد الذكي (chat engine). Grounded answers only: every price/fact comes from the knowledge data via WEStore. */
(function (root) {
  'use strict';
  var WS = root.WESearch;
  function N(s) { return WS.normalize(s || ''); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>\"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;' }[c]; }); }
  function lev(a, b) {
    var m = a.length, n = b.length; if (!m) return n; if (!n) return m;
    var d = []; for (var i = 0; i <= m; i++) d.push([i]); for (var j = 1; j <= n; j++) d[0][j] = j;
    for (i = 1; i <= m; i++) for (j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[m][n];
  }
  function nums(q) { return (N(q).match(/\d+(?:\.\d+)?/g) || []).map(Number); }
  function money(S, v) { return v == null ? '—' : S.fmtMoney(v) + ' ج'; }
  function perTxt(p) { return p.period === 'annual' ? '/سنة' : p.period === 'quarterly' ? '/3 شهور' : (p.period === 'once' || p.category === 'device') ? ' مرة واحدة' : '/شهر'; }

  /* ---------- entity finding ---------- */
  function allPackages(S) {
    var out = [];
    S.getSystems(false).forEach(function (s) { S.visiblePackages(s).forEach(function (p) { out.push({ p: p, sys: s }); }); });
    return out;
  }
  function pkgScore(qN, qToks, p, sys) {
    var nameN = N(p.name), sysN = N(sys.name_ar + ' ' + (sys.name_en || ''));
    var score = 0;
    var nameToks0 = WS.tokens(p.name);
    if (nameN && qN.indexOf(nameN) !== -1) score += qToks.length > nameToks0.length + 2 ? 18 : 30;
    var nameToks = WS.tokens(p.name);
    nameToks = nameToks.concat(nameToks.map(function (t) { var mm = t.match(/^([a-z\u0600-\u06FF]+)(\d+)$/) || t.match(/^(\d+)([a-z\u0600-\u06FF]+)$/); return mm ? [mm[1], mm[2]] : []; }).reduce(function (a, b) { return a.concat(b); }, []));
    qToks.forEach(function (t) {
      if (/^\d+$/.test(t) && nameToks.indexOf(t + 'gb') !== -1) score += 8;
      else if (nameToks.indexOf(t) !== -1) score += 6;
      else if (/^\d+$/.test(t) && nameToks.some(function (nt) { return nt.indexOf(t) === 0; })) score += 6;
      else if (t.length >= 3 && nameToks.some(function (nt) { return nt.indexOf(t) === 0 || t.indexOf(nt) === 0; })) score += 3;
      else if (t.length >= 2 && nameToks.some(function (nt) { return lev(t, nt) <= (t.length >= 7 ? 2 : 1) && (t.length >= 4 || nt.length <= 5); })) score += 2;
      if (/^\d+$/.test(t) && nameN.indexOf(t) !== -1) score += 7;
      if (t.length >= 3 && WS.tokens(sys.name_ar + ' ' + (sys.name_en || '')).indexOf(t) !== -1) score += 4;
      else if (t.length >= 3 && WS.tokens(sys.name_ar + ' ' + (sys.name_en || '')).indexOf(stripAl(t)) !== -1) score += 4;
      else if (t.length >= 5 && WS.tokens(sys.name_ar + ' ' + (sys.name_en || '')).some(function (st) { return st.length >= 5 && lev(t, st) <= 1; })) score += 3;
      else if (sysN.indexOf(t) !== -1 && t.length >= 3) score += 1.5;
    });
    var _famToks = WS.tokens(p.family || ''), _sysToks = WS.tokens(sys.name_ar + ' ' + (sys.name_en || ''));
    qToks.forEach(function (t) { if (_famToks.indexOf(t) !== -1) score += _sysToks.indexOf(t) !== -1 ? 2 : 8; });
    if (qToks.indexOf('صوت') !== -1) score += nameToks.indexOf('صوت') !== -1 ? 12 : -6;
    var _vm = Number(p.voice_minutes) || 0;
    if (_vm) {
      if (/(45000|3750)/.test(qN)) score += _vm >= 3750 && (_vm === 3750 || _vm === 45000) ? 12 : -6;
      else if (/(7200|600)/.test(qN) && /(دقيقه|دقايق|صوت)/.test(qN)) score += (_vm === 600 || _vm === 7200) ? 12 : -6;
    }
    if (qToks.indexOf('ربع') !== -1) score += p.period === 'quarterly' ? 12 : (p.period === 'annual' ? -6 : -3);
    else if (qToks.indexOf('سنوي') !== -1 || qToks.indexOf('سنويه') !== -1) score += p.period === 'annual' ? 12 : (p.period === 'quarterly' ? -6 : -3);
    else if (p.period === 'annual') score -= 3;
    else if (p.period === 'quarterly') score -= 1.5;
    if (/postpaid\+/.test(qN)) score += /\+/.test(p.name) ? 8 : -4;
    var _postHint = /(بوست بيد|بوستبيد|postpaid)/.test(qN) || (/(فاتوره)/.test(qN) && !/(اول فاتوره|الفاتوره الاولى|اول دفعه)/.test(qN)), _preHint = /(كارت|بري بيد|بريبد|prepaid)/.test(qN);
    if (/postpaid/i.test(p.name)) score += _postHint ? 8 : (_preHint ? -4 : 0);
    if (/prepaid/i.test(p.name)) score += _preHint ? 8 : (_postHint ? -4 : 0);
    var _qDig = qToks.filter(function (t) { return /^\d{2,}$/.test(t); });
    var _nDig = nameToks.map(function (nt) { var mm = nt.match(/^\d+/); return mm ? mm[0] : null; }).filter(Boolean);
    if (_qDig.length && _nDig.length && !_qDig.some(function (d) { return _nDig.indexOf(d) !== -1; })) score -= 8;
    return score;
  }
  var ALIAS = { 'جولد': 'gold', 'سوبر': 'super', 'لايف': 'life', 'سبيس': 'space', 'اير': 'air', 'انديجو': 'indigo', 'نيترو': 'nitro', 'ميجا': 'mega', 'ماكس': 'max', 'الترا': 'ultra', 'سونيك': 'sonic', 'ارضي': 'ardy', 'هوم': 'home', 'ستاندر': 'standalone', 'ستاندالون': 'standalone', 'ستاندرد': 'standalone', 'بريميوم': 'premium', 'فليكس': 'flex', 'كنترول': 'control', 'كارت': 'card', 'محفظه': 'pay', 'والت': 'pay', 'بلس': 'plus', 'كلوب': 'club', 'كيكس': 'kix', 'تظبيط': 'tazbeet', 'ميكس': 'mix', 'اكس': 'x', 'جيمرز': 'gamerz', 'ستريمرز': 'streamerz', 'ايليت': 'elite', 'النخبه': 'elite' };
  function stripAl(t) { return String(t || '').replace(/^و/, '').replace(/^ال/, ''); }
  function tokVariants(toks) {
    var out = [];
    toks.forEach(function (t) {
      out.push(t);
      var s = stripAl(t); if (s && s !== t) out.push(s);
      var mm = t.match(/^([a-z\u0600-\u06FF]+)(\d+)$/) || t.match(/^(\d+)([a-z\u0600-\u06FF]+)$/);
      if (mm) { out.push(mm[1]); out.push(mm[2]); var s1 = stripAl(mm[1]); if (s1 !== mm[1]) out.push(s1); }
    });
    var aliasOut = [];
    out.forEach(function (t) {
      if (ALIAS[t]) aliasOut.push(ALIAS[t]);
      else if (t.length >= 4) { Object.keys(ALIAS).forEach(function (k) { if (lev(t, k) <= 1) aliasOut.push(ALIAS[k]); }); }
    });
    return out.concat(aliasOut);
  }
  function findPackages(S, q, limit) {
    var qN = N(q), qToks = tokVariants(WS.tokens(q));
    if (/(وان هوم|ون هوم)/.test(qN)) qToks.push('onehome');
    var _fs = findSystem(S, q);
    var _freq = {};
    allPackages(S).forEach(function (x) { WS.tokens(x.p.name).forEach(function (t) { _freq[t] = (_freq[t] || 0) + 1; }); });
    function rareMatches(p) { var nt = WS.tokens(p.name); return qToks.filter(function (t) { return (_freq[t] || 0) <= 30 && nt.indexOf(t) !== -1; }).length; }
    return allPackages(S).map(function (x) { return { p: x.p, sys: x.sys, score: pkgScore(qN, qToks, x.p, x.sys) + (_fs && _fs.score >= 12 && !_fs.ambiguous && x.sys.id === _fs.sys.id ? 15 : 0), rare: rareMatches(x.p) }; })
      .filter(function (x) { return x.score >= 6; }).sort(function (a, b) { return b.score - a.score || b.rare - a.rare; }).slice(0, limit || 5);
  }
  var SYS_ALIAS = [[/onehome enterprise|وان هوم انتربرايز/, 'onehome-enterprise'], [/(وان هوم|ون هوم|one ?home)/, 'we-onehome'], [/جولد|gold/, 'we-gold'], [/سبيس|space/, 'we-space'], [/ساحل|sa7el/, 'we-space'], [/نيترو اكسترا|nitro extra/, 'nitro-extra'], [/نيترو اكس|نيترو إكس|nitro x/, 'nitro-x'], [/نيترو|nitro/, 'nitro'], [/لايف|life/, 'we-life'], [/سونيك|sonic/, 'we-sonic'], [/indigo.*\bplus\b|انديجو بلس/, 'indigo-plus'], [/indigo.*\bcl\b|انديجو سي ال/, 'indigo-cl'], [/indigo.*\bhome\b|انديجو هوم/, 'indigo-home'], [/انديجو|indigo/, 'indigo-open'], [/ميفي|mifi/, 'mifi-devices'], [/ميكس بلس|mix plus/, 'we-mix-plus'], [/ميكس|\bmix\b/, 'we-mix'], [/business air|busi\w* air|b?usiness air|buss?iness air|busines air|buisness air|busniess air|bsiness air|busness air|هوايي الشركات|هوائي الشركات|اير شركات/, 'we-business-air'], [/(^|\s)ال?اير(\s|$)|هواي|\bair\b/, 'we-air'], [/تجوال/, 'roaming'], [/ارضي.*تجاري|تجاري.*ارضي/, 'we-ardy-business'], [/دولي|دوليه/, 'fv-international'], [/تسويقيه.*موبايل|موبايل.*تسويقيه|mobile marketing/, 'mobile-marketing-calls'], [/تسويقيه|cnam/, 'fv-marketing-calls'], [/خواص.*الخط الارضي/, 'fv-features'], [/خدمات ورسوم الخط الارضي/, 'fv-line-services'], [/ارضي/, 'we-ardy-home'], [/طفل/, 'child-parental-control'], [/كلوب|club/, 'we-club'], [/كيكس كنترول|control kix/, 'old-control-kix'], [/كيكس القديم|old kix/, 'old-kix'], [/كيكس الجديد|new kix/, 'new-kix'], [/كيكس|kix/, 'super-kix'], [/تظبيط القديم|old tazbeet/, 'tazbeet-old'], [/تظبيط|tazbeet/, 'tazbeet-new'], [/اكسترا.*دقايق|extra minutes/, 'we-extra-minutes'], [/اكسترا الاضافيه|extra addons/, 'we-extra-addons'], [/محفظه|والت/, 'we-pay']];
  function findSystem(S, q) {
    var qN = N(q), best = null;
    for (var i = 0; i < SYS_ALIAS.length; i++) {
      if (SYS_ALIAS[i][0].test(qN)) { var _s = S.getSystem(SYS_ALIAS[i][1]); if (_s) return { sys: _s, score: 25, alias: true }; }
    }
    var _second = 0;
    S.getSystems(false).forEach(function (s) {
      var sc = 0, names = [s.name_ar, s.name_en || ''];
      names.forEach(function (nm) { if (nm && qN.indexOf(N(nm)) !== -1) sc += 20; });
      var _nt = WS.tokens(s.name_ar + ' ' + (s.name_en || ''));
      var _stopT = { 'باقات': 1, 'باقه': 1, 'نظام': 1, 'كل': 1, 'سعر': 1, 'اسعار': 1, 'قولي': 1, 'ايه': 1, 'هي': 1, 'معلومات': 1, 'عن': 1, 'كود': 1 };
      WS.tokens(q).forEach(function (t) { if (_stopT[t]) return; if (t.length >= 3 && _nt.indexOf(t) !== -1) sc += 6; else if (t.length >= 3 && _nt.indexOf(stripAl(t)) !== -1) sc += 6; else if (t.length >= 3 && N(s.name_ar + ' ' + (s.name_en || '')).indexOf(t) !== -1) sc += 3; });
      if (sc >= 6) { if (!best || sc > best.score) { _second = best ? best.score : 0; best = { sys: s, score: sc }; } else if (sc > _second) _second = sc; }
    });
    if (best && _second === best.score) best.ambiguous = true;
    return best;
  }

  /* ---------- answer builders ---------- */
  function gfHtml(S, p) {
    var a = S.availabilityOf(p);
    if (a !== 'grandfather' && a !== 'check') return '';
    var sys = S.systemOfPackage(p.id);
    var suc = S.successorOf(p);
    var h = '<div class="chat-warn">🕰️ <b>' + (a === 'grandfather' ? 'باقة Grandfather موقوفة — مش متاحة للبيع للعملاء الجدد ولا للتحويل إليها للعملاء الحاليين. المعلومات دي مرجع للعملاء المشتركين فيها فعليًا بس.' : 'توفر الباقة دي قيد التأكيد — اتأكد من BSS قبل البيع.') + '</b>';
    if (sys && sys.availability_note) h += '<br>الدليل: ' + esc(sys.availability_note) + '.';
    if (suc) {
      var sp = S.visiblePackages(suc).filter(function (x) { return S.priceOf(x) > 0; }).sort(function (x, y) { return S.priceOf(x) - S.priceOf(y); })[0];
      h += '<br>البديل الحالي: <b>' + esc(suc.name_ar) + '</b>' + (sp ? ' (يبدأ من ' + esc(sp.name) + ' بـ' + money(S, S.priceOf(sp)) + ')' : '') + ' — اسألني «سعر ' + esc(sp ? sp.name : suc.name_ar) + '» أو افتح صفحة النظام.';
    }
    return h + '</div>';
  }
  function conflictHtml(p) {
    /* resolved conflicts (confirmed prices) are confirmations, not warnings */
    if (p.price_confirmed) return '<div class="chat-ok">✅ ' + esc(p.conflict_note ? p.conflict_note.replace(/^✅\s*/, '') : 'سعر البيع مؤكد من ' + p.price_confirmed + '.') + '</div>';
    if (!p.conflict_note) return '';
    return '<div class="chat-warn">⚠️ ملاحظة على السعر: ' + esc(p.conflict_note) + '</div>';
  }
  function pkgLine(S, x) {
    var p = x.p, pr = S.priceOf(p), q = S.quotaGB(p);
    return '<b>' + esc(p.name) + '</b> <span class="badge">' + esc(x.sys.name_ar) + '</span><br>' +
      '💰 ' + money(S, pr) + perTxt(p) + ' شامل الضريبة' +
      (q ? ' — 📦 ' + S.quotaLabel(p) : '') + (p.speed_mbps ? ' — 🚀 ' + p.speed_mbps + ' ميجا' : '') +
      (S.unitPriceLabel(p, pr) ? ' — ' + S.unitPriceLabel(p, pr) : '') + (p.staff50_price_incl ? ' — 👔 موظفين: ' + money(S, p.staff50_price_incl) : '') + (S.gfBadge(p) ? ' — <span class="badge amber">' + S.gfBadge(p) + '</span>' : '') +
      (p.official && pr != null && Math.abs(pr - p.official.incl) > 1 ? (p.price_confirmed ? '<br>🌐 سعر الباقة على te.eg: ' + money(S, p.official.incl) + ' شامل الضريبة (سعر باقة فقط على الموقع للمراجعة — سعر البيع المؤكد هو المعروض عندنا)' : '<br>🌐 الرسمي على te.eg: ' + money(S, p.official.incl) + ' شامل الضريبة — أكّد من السيستم الحي') : '');
  }
  function pkgActions(x) {
    return '<div class="chat-actions"><button class="btn sm" data-detail="' + esc(x.p.id) + '">التفاصيل الكاملة</button>' +
      '<button class="btn secondary sm" data-chat-send="قارن ' + esc(x.p.name) + ' مع بديل">⚖️ قارنها</button>' +
      '<button class="btn ghost sm" data-sys="' + esc(x.sys.id) + '">صفحة النظام</button></div>';
  }
  function priceAnswer(S, x, firstOnly) {
    var p = x.p, pr = S.priceOf(p), ex = S.priceExclOf ? S.priceExclOf(p) : null;
    var h = pkgLine(S, x) + '<br>';
    if (ex != null) h += 'قبل الضريبة: ' + money(S, ex) + '<br>';
    h += '🧾 أول فاتورة (مع رسوم التفعيل): <b>' + money(S, S.firstPayment(p)) + '</b>';
    var setup = S.setupOf(p); if (setup) h += ' — منها تفعيل ' + money(S, setup);
    if (p.period === 'once' || p.category === 'device') h += '<br>📅 ده سعر مرة واحدة (جهاز/رسوم) مش اشتراك شهري.';
    else h += '<br>📅 إجمالي 12 شهر: ' + money(S, S.twelveMonth(p));
    if (p.staff50_price_incl) h += '<br>👔 سعر الموظفين بعد خصم 50%: <b>' + money(S, p.staff50_price_incl) + '</b>' + perTxt(p) + ' شامل الضريبة';
    var dep = (x.sys.fees || []).filter(function (f) { return /تأمين|deposit/i.test(f.name || ''); })[0];
    if (p.deposit_egp) h += '<br>🔒 المبلغ التأميني: ' + money(S, p.deposit_egp) + (dep && dep.note ? ' (' + esc(dep.note) + ')' : '') + ' — يضاف عند التعاقد، فيكون المستحق تقريبًا ' + money(S, S.firstPayment(p) + p.deposit_egp);
    else if (dep) h += '<br>🔒 ' + esc(dep.name) + ': ' + (dep.amount_incl != null ? money(S, dep.amount_incl) : 'حسب الشروط') + (dep.note ? ' (' + esc(dep.note) + ')' : '') + (dep.amount_incl != null ? ' — يضاف عند التعاقد حسب تقييم ATP، فيكون المستحق تقريبًا ' + money(S, S.firstPayment(p) + dep.amount_incl) : '');
    if (p.price_confirmed) h += '<br><span class="muted small">✅ سعر البيع مؤكد من ' + esc(p.price_confirmed) + '.</span>';
    else h += '<br><span class="muted small">' + esc(S.SOURCE_NOTE) + '</span>';
    h += conflictHtml(p) + gfHtml(S, p) + pkgActions(x);
    return { html: h, ctx: { lastPackages: [x.p.id], lastSystem: x.sys.id } };
  }
  function tierHonesty(S, raw, found) {
    if (!found.length) return null;
    var qd = WS.tokens(raw).map(function (t) { var mm = t.match(/^(\d{2,})/); return mm ? mm[1] : null; }).filter(Boolean);
    if (!qd.length) return null;
    var fsT = findSystem(S, raw);
    if (!fsT || fsT.score < 6 || found[0].sys.id !== fsT.sys.id) return null;
    var sysDig = {};
    S.visiblePackages(fsT.sys).forEach(function (pp) { WS.tokens(pp.name).forEach(function (nt) { var mm = nt.match(/^\d+/); if (mm) sysDig[mm[0]] = 1; }); });
    if (sysDig[qd[0]]) return null;
    var foundDig = WS.tokens(found[0].p.name).map(function (nt) { var mm = nt.match(/^\d+/); return mm ? mm[0] : null; }).filter(Boolean);
    if (qd.some(function (d) { return foundDig.indexOf(d) !== -1; })) return null;
    var tk = WS.tokens(raw), ix = tk.indexOf(qd[0]);
    if (ix === -1) { for (var i = 0; i < tk.length; i++) { if (tk[i].indexOf(qd[0]) === 0) { ix = i; break; } } }
    if (ix === -1) return null;
    var nameToks = WS.tokens(found[0].p.name);
    var adj = tokVariants([tk[ix - 1], tk[ix + 1]].filter(Boolean)).some(function (t) { return nameToks.indexOf(t) !== -1; });
    if (!adj) return null;
    var tiers = S.visiblePackages(fsT.sys).filter(function (pp) { return S.priceOf(pp) != null && pp.category !== 'addon' && !/add-?on/i.test(pp.name); }).sort(function (a, b) { return S.priceOf(a) - S.priceOf(b); }).slice(0, 5);
    return { html: 'مفيش باقة في <b>' + esc(fsT.sys.name_ar) + '</b> برقم ' + qd[0] + ' — اتأكد من الرقم. أقرب باقات النظام:<br>' + tiers.map(function (pp) { return '<div class="chat-item">' + pkgLine(S, { p: pp, sys: fsT.sys }) + '</div>'; }).join(''), ctx: { lastSystem: fsT.sys.id } };
  }
  function priceAnswerFlagged(S, x, raw) {
    var pa = priceAnswer(S, x);
    var _famW = (String(raw).toLowerCase().match(/\b(mega|ultra|super|max|elite)\b/) || [])[1];
    if (_famW && ((x.p.family || '') + ' ' + x.p.name).toLowerCase().indexOf(_famW) === -1) {
      var _famPkgs = allPackages(S).filter(function (y) { return ((y.p.family || '') + ' ' + y.p.name).toLowerCase().indexOf(_famW) !== -1 && S.priceOf(y.p) != null; }).slice(0, 3);
      pa.html = '⚠️ ملحوظة: كتبت ' + _famW.toUpperCase() + ' لكن مفيش باقة ' + _famW.toUpperCase() + ' بالرقم ده — دي أقرب باقة لطلبك، اتأكد إن ده قصدك قبل البيع:<br>' + pa.html + (_famPkgs.length ? '<br>باقات ' + _famW.toUpperCase() + ' المتاحة:<br>' + _famPkgs.map(function (y) { return '<div class="chat-item">' + pkgLine(S, y) + '</div>'; }).join('') : '');
      return pa;
    }
    var qd = WS.tokens(raw).map(function (t) { var mm = t.match(/^(\d{2,})/); return mm ? mm[1] : null; }).filter(Boolean);
    if (qd.length) {
      var nd = WS.tokens(x.p.name).map(function (nt) { var mm = nt.match(/^\d+/); return mm ? mm[0] : null; }).filter(Boolean);
      if (nd.length && nd.indexOf(qd[0]) === -1) pa.html = '⚠️ ملحوظة: الرقم اللي كتبته (' + qd[0] + ') مش مطابق لاسم باقة موجودة بالظبط — دي أقرب باقة لطلبك، اتأكد من الرقم قبل البيع:<br>' + pa.html;
      else if (x.p.speed_mbps && +qd[0] === x.p.speed_mbps && S.quotaGB(x.p) && qd.indexOf(String(S.quotaGB(x.p))) === -1 && /(جيجا|gb)/i.test(raw)) pa.html = '⚠️ ملحوظة: الرقم (' + qd[0] + ') ده سرعة الباقة دي مش سعتها — سعتها ' + S.quotaLabel(x.p) + '. اتأكد إن ده قصدك قبل البيع:<br>' + pa.html;
    }
    return pa;
  }
  function compareAnswer(S, a, b) {
    var pa = S.priceOf(a.p), pb = S.priceOf(b.p), qa = S.quotaGB(a.p), qb = S.quotaGB(b.p);
    function row(lbl, va, vb) { return '<tr><td>' + lbl + '</td><td>' + va + '</td><td>' + vb + '</td></tr>'; }
    var h = '⚖️ <b>مقارنة سريعة</b><table class="chat-table"><tr><th></th><th>' + esc(a.p.name) + '</th><th>' + esc(b.p.name) + '</th></tr>' +
      row('السعر شامل', money(S, pa) + perTxt(a.p), money(S, pb) + perTxt(b.p)) +
      row('السعة', qa ? S.quotaLabel(a.p) : '—', qb ? S.quotaLabel(b.p) : '—') +
      row('السرعة', a.p.speed_mbps ? a.p.speed_mbps + ' ميجا' : '—', b.p.speed_mbps ? b.p.speed_mbps + ' ميجا' : '—') +
      row((S.isMBNative(a.p) || S.isMBNative(b.p)) ? 'سعر الوحدة' : 'ج/جيجا', S.unitPriceLabel(a.p, pa) || '—', S.unitPriceLabel(b.p, pb) || '—') +
      row('أول فاتورة', money(S, S.firstPayment(a.p)), money(S, S.firstPayment(b.p))) + '</table>';
    var verdict = [];
    if (pa != null && pb != null) verdict.push((pa < pb ? a.p.name : b.p.name) + ' أرخص بـ' + money(S, Math.abs(pa - pb)));
    if (qa && qb && qa !== qb) verdict.push((qa > qb ? a.p.name : b.p.name) + ' سعتها أكبر');
    var ea = S.egpPerGB(a.p, pa), eb = S.egpPerGB(b.p, pb);
    if (ea && eb) verdict.push((ea < eb ? a.p.name : b.p.name) + ((S.isMBNative(a.p) || S.isMBNative(b.p)) ? ' أفضل قيمة للوحدة' : ' أفضل قيمة للجيجا'));
    if (verdict.length) h += '🏆 الخلاصة: ' + verdict.join('، ') + '.';
    h += conflictHtml(a.p) + conflictHtml(b.p) + gfHtml(S, a.p) + gfHtml(S, b.p);
    h += '<div class="chat-actions"><button class="btn sm" data-detail="' + esc(a.p.id) + '">' + esc(a.p.name) + '</button><button class="btn secondary sm" data-detail="' + esc(b.p.id) + '">' + esc(b.p.name) + '</button></div>';
    return { html: h, ctx: { lastPackages: [a.p.id, b.p.id], lastSystem: a.sys.id } };
  }
  function listAnswer(S, items, head, tail) {
    if (!items.length) return null;
    var h = head + items.map(function (x, i) { return '<div class="chat-item">' + (i === 0 ? '🏆 ' : '') + pkgLine(S, x) + '</div>'; }).join('');
    if (tail) h += tail;
    h += '<div class="chat-actions">' + items.slice(0, 3).map(function (x) { return '<button class="btn secondary sm" data-detail="' + esc(x.p.id) + '">' + esc(x.p.name) + '</button>'; }).join('') + '</div>';
    var _seen = {};
    items.forEach(function (x) { if (x.sys && !_seen[x.sys.id] && Object.keys(_seen).length < 2) { _seen[x.sys.id] = 1; h += offLink(x.sys); } });
    var _sameSys = items.length && items.every(function (x) { return x.sys && x.sys.id === items[0].sys.id; });
    return { html: h, ctx: { lastPackages: items.map(function (x) { return x.p.id; }), lastSystem: _sameSys ? items[0].sys.id : undefined } };
  }
  function codeAnswer(S, res, raw) {
    var items = (res.direct && res.direct.type === 'codes' ? res.direct.items : res.codes).slice();
    var _cstop = { 'كود': 1, 'اكواد': 1, 'من': 1, 'في': 1, 'علي': 1, 'الي': 1, 'عن': 1, 'ما': 1, 'هو': 1, 'هي': 1, 'ازاي': 1, 'عايز': 1, 'عاوز': 1 };
    var qToks = WS.tokens(raw || '').filter(function (t) { return !_cstop[t] && t.length >= 2; });
    var _csyn = { 'بدري': 'مبكر', 'مبكر': 'بدري' };
    function exactness(svc, sysName) {
      var full = (svc || '') + ' ' + (sysName || '');
      var sN = N(full), sToks = WS.tokens(full);
      function hitTok(t) {
        var vars = [t, stripAl(t)]; if (ALIAS[t]) vars.push(ALIAS[t]); if (ALIAS[stripAl(t)]) vars.push(ALIAS[stripAl(t)]);
        if (_csyn[t]) vars.push(_csyn[t]); if (_csyn[stripAl(t)]) vars.push(_csyn[stripAl(t)]);
        return vars.some(function (v) { return v && (sToks.indexOf(v) !== -1 || sN.indexOf(v) !== -1); });
      }
      var hit = qToks.filter(hitTok).length;
      return hit * 10 + (qToks.length && qToks.every(hitTok) ? 50 : 0);
    }
    if (qToks.length) {
      var all = [];
      /* a named current system owns its codes: boost it, and push grandfather codes down unless the grandfather system itself is named */
      var _namedSys = findSystem(S, raw);
      S.getSystems(false).forEach(function (s) { (s.codes || []).forEach(function (c) { var _ex = exactness(c.service, s.name_ar + ' ' + (s.name_en || '')); if (_namedSys && _namedSys.score >= 12) { if (s.id === _namedSys.sys.id) _ex += 40; else if (_namedSys.sys.availability !== 'grandfather' && s.availability === 'grandfather' && _ex < 50) _ex -= 25; } all.push({ item: { service: c.service, code: c.code, system: s }, ex: _ex }); }); });
      (S.state.K.general.codes || []).forEach(function (c) { all.push({ item: { service: c.service, code: c.code, system: null }, ex: exactness(c.service, c.category || '') }); });
      var strong = all.filter(function (x) { return x.ex >= 20; }).sort(function (a, b) { return b.ex - a.ex; });
      if (strong.length) items = strong.map(function (x) { return x; });
    }
    var _seenC = {}; items = items.filter(function (x) { var k = (x.item.service || '') + '|' + x.item.code; if (_seenC[k]) return false; _seenC[k] = 1; return true; }).slice(0, 8);
    if (!items.length) return null;
    var h = items.map(function (r) {
      return '<div class="chat-item">📟 ' + esc(r.item.service) + (r.item.system ? ' <span class="badge">' + esc(r.item.system.name_ar) + '</span>' : '') +
        '<br><span class="bigcode" dir="ltr">' + esc(r.item.code) + '</span> <button class="btn ghost sm" data-copycode="' + esc(r.item.code) + '">📋 انسخ</button></div>';
    }).join('');
    return { html: h, ctx: {} };
  }
  var STEM = { 'الغي': 'الغاء', 'الغاء': 'الغاء', 'اشترك': 'اشتراك', 'افعل': 'تفعيل', 'انقل': 'نقل', 'احول': 'تحويل', 'اغلق': 'اغلاق', 'افتح': 'فتح', 'استبدل': 'استبدال', 'قسط': 'تقسيط', 'اغي': 'الغاء', 'اشتري': 'شراء', 'نت': 'انترنت' };
  function stemTok(t) { var s = stripAl(t); return STEM[t] || STEM[s] || s; }
  function tokMatch(a, b) {
    if (a === b) return true;
    var sa = stemTok(a), sb = stemTok(b);
    if (sa === sb) return true;
    if (Math.min(sa.length, sb.length) >= 3 && (sa.indexOf(sb) === 0 || sb.indexOf(sa) === 0)) return true;
    if (sa.length >= 4 && lev(sa, sb) <= 1) return true;
    return false;
  }
  function procedureAnswer(S, res, q, requireStrong) {
    var procs = (res.direct && res.direct.type === 'procedure' ? res.direct.procs : res.procedures).slice();
    var qToks2 = WS.tokens(q || '');
    function ov(pr) { var t = WS.tokens(pr.title || ''); return t.filter(function (x) { return x.length >= 3 && qToks2.some(function (qt) { return tokMatch(x, qt); }); }).length; }
    procs.sort(function (a, b) { return ov(b.item.proc) - ov(a.item.proc); });
    var _strongOv = 0, _strongDistinct = 0;
    var _GENERIC_PROC = ['الاشتراك', 'اشتراك', 'باقه', 'خدمه', 'الخدمه', 'طلب', 'نموذج', 'الخط', 'خط', 'علي', 'الي', 'من'];
    function distinctOv(pr) { var t = WS.tokens(pr.title || ''); return t.filter(function (x) { return x.length >= 3 && _GENERIC_PROC.indexOf(x) === -1 && _GENERIC_PROC.indexOf(stripAl(x)) === -1 && qToks2.some(function (qt) { return tokMatch(x, qt); }); }).length; }
    if (qToks2.length) {
      var allP = [];
      S.getSystems(false).forEach(function (s) { (s.procedures || []).forEach(function (pr) { allP.push({ item: { proc: pr, system: s } }); }); });
      (S.state.K.general.procedures || []).forEach(function (pr) { allP.push({ item: { proc: pr, system: null } }); });
      var bestP = allP.map(function (x) { return { x: x, ov: ov(x.item.proc) }; }).filter(function (y) { return y.ov >= 2; }).sort(function (a, b) { return b.ov - a.ov; });
      if (bestP.length) { _strongOv = bestP[0].ov; _strongDistinct = distinctOv(bestP[0].x.item.proc); }
      if (bestP.length && (!procs.length || ov(procs[0].item.proc) < bestP[0].ov)) procs = bestP.slice(0, 2).map(function (y) { return y.x; });
      else if (procs.length) { _strongOv = Math.max(_strongOv, ov(procs[0].item.proc)); _strongDistinct = Math.max(_strongDistinct, distinctOv(procs[0].item.proc)); }
    }
    if (requireStrong && (_strongOv < 2 || _strongDistinct < 1)) return null;
    procs = procs.slice(0, 2);
    var fees = (res.direct && res.direct.type === 'procedure' ? res.direct.fees : res.fees).slice(0, 3);
    var forms = (res.direct && res.direct.type === 'procedure' ? res.direct.forms : res.forms).slice(0, 2);
    if (!procs.length && !fees.length) return null;
    var h = '';
    procs.forEach(function (r) {
      var pr = r.item.proc;
      h += '<div class="chat-item">🧭 <b>' + esc(pr.title) + '</b>' + (r.item.system ? ' <span class="badge">' + esc(r.item.system.name_ar) + '</span>' : '');
      if ((pr.documents || []).length) h += '<br>📋 الأوراق: ' + pr.documents.map(esc).join('، ');
      if ((pr.steps || []).length) h += '<br>الخطوات: ' + pr.steps.slice(0, 3).map(function (s, i) { return (i + 1) + ') ' + esc(s); }).join(' ') + (pr.steps.length > 3 ? '…' : '');
      h += '<div class="chat-actions"><button class="btn sm" data-proc="' + esc(pr.title) + '" data-procsys="' + (r.item.system ? esc(r.item.system.id) : '') + '">كل الخطوات والأوراق</button></div></div>';
    });
    fees.forEach(function (r) { h += '<div class="chat-item">💰 ' + esc(r.item.fee.name) + ': <b>' + (r.item.fee.amount_incl != null ? money(S, r.item.fee.amount_incl) : 'حسب الشروط') + '</b></div>'; });
    var _fToks = WS.tokens(q || '');
    forms.filter(function (r) { return WS.tokens(r.item.title || '').some(function (t) { return _fToks.indexOf(t) !== -1; }); }).forEach(function (r) { h += '<div class="chat-item">📄 نموذج: ' + esc(r.item.title) + ' <button class="btn ghost sm" data-form="' + esc(r.item.id) + '">تنزيل</button></div>'; });
    return { html: h, ctx: {} };
  }
  function offLink(sys) {
    return sys && sys.official_url ? '<div style="margin-top:6px"><a href="' + sys.official_url + '" target="_blank" rel="noopener">🔗 ' + (sys.official_url_type === 'direct' ? 'المصدر الرسمي على te.eg' : 'ابحث عنه على te.eg') + '</a></div>' : '';
  }
  function grandfatherAnswer(S) {
    var systems = S.getSystems(false);
    function sysLine(s) {
      var pkgs = S.visiblePackages(s).filter(function (p) { return S.priceOf(p) > 0; });
      var suc = s.successor ? systems.filter(function (x) { return x.id === s.successor; })[0] : null;
      var cheapest = pkgs.length ? pkgs.slice().sort(function (a, b) { return S.priceOf(a) - S.priceOf(b); })[0] : null;
      return '<div class="chat-item">🕰️ <b>' + esc(s.name_ar) + '</b> — ' + S.visiblePackages(s).length + ' باقة' + (cheapest ? ' (تبدأ ' + money(S, S.priceOf(cheapest)) + ')' : '') + (suc ? ' ← البديل الحالي: <b>' + esc(suc.name_ar) + '</b>' : '') + '</div>';
    }
    var gf = systems.filter(function (s) { return s.availability === 'grandfather'; });
    var ck = systems.filter(function (s) { return s.availability === 'check'; });
    var h = '🕰️ <b>باقات Grandfather القديمة</b> — أنظمة وباقات موقوفة: مش متاحة للبيع للعملاء الجدد ولا للتحويل إليها للعملاء الحاليين، وبتخدم المشتركين فيها فعليًا بس. المساعد مش بيعرضها ولا بيرشحها أبدًا:<br>' + gf.map(sysLine).join('');
    if (ck.length) h += '<br>⏳ <b>قيد التأكيد</b> (محتاجة تأكيد توفر قبل البيع):<br>' + ck.map(sysLine).join('');
    h += '<br>اسألني عن أي نظام منها بالاسم (مثلًا «قولي باقات Indigo Open») أو عن بديله الحالي.';
    return { html: h, ctx: {} };
  }
  function listSystemPackages(S, sys, intro) {
    var pkgs = S.visiblePackages(sys).map(function (p) { return { p: p, sys: sys }; }).filter(function (x) { return S.priceOf(x.p) != null; });
    if (!pkgs.length) return systemAnswer(S, sys);
    var monthly = pkgs.filter(function (x) { return x.p.period !== 'annual'; }).sort(function (a, b) { return S.priceOf(a.p) - S.priceOf(b.p); });
    var annual = pkgs.filter(function (x) { return x.p.period === 'annual'; }).sort(function (a, b) { return S.priceOf(a.p) - S.priceOf(b.p); });
    function row(x) {
      var pr = S.priceOf(x.p), q = S.quotaGB(x.p);
      var _mins = x.p.minutes_local_gov || x.p.minutes_local || x.p.units || x.p.local_minutes_and_sms;
      return '<div class="chat-item"><b>' + esc(x.p.name) + '</b> — ' + (q ? S.quotaLabel(x.p) : '') + (x.p.speed_mbps ? ' — ' + x.p.speed_mbps + ' ميجا' : '') + (_mins ? ' — 📞 ' + _mins + ' دقيقة/وحدة' : '') + ' — <b>' + money(S, pr) + perTxt(x.p) + '</b>' + (x.p.period === 'annual' ? ' (≈' + money(S, Math.round(pr / 12 * 100) / 100) + '/شهر)' : '') + ' شامل الضريبة</div>';
    }
    var prices = pkgs.map(function (x) { return S.priceOf(x.p); });
    var h = '🗂️ <b>باقات ' + esc(sys.name_ar) + '</b> — ' + pkgs.length + ' باقة، من ' + money(S, Math.min.apply(null, prices)) + ' لحد ' + money(S, Math.max.apply(null, prices)) + ' شامل الضريبة:';
    if (sys.availability === 'grandfather') h += '<br><span class="badge amber">🕰️ نظام Grandfather موقوف — مش متاح للبيع ولا للتحويل إليه</span>';
    else if (sys.availability === 'check') h += '<br><span class="badge amber">🕰️ توفر النظام قيد التأكيد — اتأكد من BSS قبل البيع</span>';
    if (intro) h += '<br>' + intro;
    if (monthly.length) h += '<br><b>شهري:</b>' + monthly.map(row).join('');
    if (annual.length) h += '<br><b>سنوي:</b>' + annual.map(row).join('');
    h += offLink(sys);
    h += '<div class="chat-actions"><button class="btn sm" data-sys="' + esc(sys.id) + '">صفحة النظام</button><button class="btn secondary sm" data-chat-send="أرخص باقة في ' + esc(sys.name_ar) + '">الأرخص</button><button class="btn secondary sm" data-chat-send="رشحلي باقة">رشّحلي باقة</button></div>';
    var sorted = monthly.concat(annual);
    return { html: h, ctx: { lastSystem: sys.id, lastPackages: sorted.slice(0, 3).map(function (x) { return x.p.id; }) } };
  }
  function resolveSystemForList(S, raw, q, ctx) {
    var fs = findSystem(S, raw);
    var _mobileHint = /(للموبايل|نت الموبايل|انترنت الموبايل|نت موبايل|انترنت موبايل|بيانات الموبايل|باقات الموبايل|الانترنت للموبايل|نت الخط|باقات الخط)/.test(q) || (/(موبايل)/.test(q) && /(انترنت|نت|باقات|بيانات)/.test(q) && !/(بيت|منزلي|ارضي|راوتر|واي فاي)/.test(q));
    var _homeHint = /(نت البيت|انترنت البيت|النت الارضي|انترنت ارضي|نت ارضي|المنزلي|للببيت|للبيت|نت المنزل)/.test(q);
    if (fs && fs.alias && fs.sys.id !== 'we-ardy-home') return fs.sys;
    /* a voice ask (مكالمات/دقائق/صوت) is never a mobile-internet ask: the Nitro hint must yield (2026-12-05 screenshot defect);
       a strongly named system (e.g. «خدمات الموبايل الإضافية وأكواد المكالمات») still owns its own list */
    if (/(مكالمات|مكالمه|دقايق|دقيقه)/.test(q) && !/(ارضي|دولي|تسويقيه|اكسترا)/.test(q) && !(fs && fs.score >= 20)) return S.getSystem('super-kix');
    if (/(صوت)/.test(q) && /(موبايل)/.test(q) && !/(ارضي|دولي)/.test(q) && !(fs && fs.score >= 20)) return S.getSystem('super-kix');
    if (_mobileHint && !(fs && fs.sys && fs.sys.division === 'Mobile' && fs.score >= 20)) return S.getSystem('nitro');
    if (_homeHint && !(fs && fs.sys && fs.sys.division === 'FBB' && fs.score >= 20)) return S.getSystem('we-space');
    if (fs && fs.score >= 20) return fs.sys;
    if (_mobileHint) return S.getSystem('nitro');
    if (_homeHint) return S.getSystem('we-space');
    if (/(جولد|gold)/.test(q)) return S.getSystem('we-gold');
    if (/(وان هوم|ون هوم|onehome)/.test(q)) return S.getSystem('we-onehome');
    if (/(نيترو|nitro)/.test(q)) return S.getSystem('nitro');
    if (/(مكالمات|مكالمه|دقايق|دقيقه|صوت)/.test(q) && !(fs && fs.score >= 12)) return S.getSystem('super-kix');
    if (ctx && ctx.lastSystem) return S.getSystem(ctx.lastSystem);
    if (ctx && ctx.lastPackages && ctx.lastPackages.length) { var _lp = S.getPackage(ctx.lastPackages[0]); if (_lp) return S.systemOfPackage(_lp.id); }
    if (fs && fs.score >= 6) return fs.sys;
    return null;
  }
  function systemAnswer(S, sys) {
    var pkgs = S.visiblePackages(sys).map(function (p) { return { p: p, sys: sys }; }).filter(function (x) { return S.priceOf(x.p) != null; })
      .sort(function (a, b) { return S.priceOf(a.p) - S.priceOf(b.p); });
    var h = '🗂️ <b>' + esc(sys.name_ar) + '</b>' + (pkgs.length ? ' — ' + S.visiblePackages(sys).length + ' باقة' : '') + '<br>' + esc(sys.description || '');
    if (pkgs.length) h += '<br>أرخص باقة: ' + pkgLine(S, pkgs[0]);
    if (!pkgs.length && (sys.procedures || []).length) h += '<br><b>إجراءات النظام:</b><br>' + sys.procedures.slice(0, 6).map(function (pr) { return '🧭 ' + esc(pr.title); }).join('<br>');
    if (!pkgs.length && (sys.fees || []).length) h += '<br><b>رسوم:</b> ' + sys.fees.slice(0, 4).map(function (fe) { return esc(fe.name) + (fe.amount_incl != null ? ' (' + money(S, fe.amount_incl) + ')' : ''); }).join('، ');
    if (!pkgs.length && (sys.codes || []).length) h += '<br>فيه ' + sys.codes.length + ' كود في النظام — قولي «أكواد ' + esc(sys.name_ar) + '» وأعرضهملك.';
    if (sys.conflict_banner) h += '<div class="chat-warn">⚠️ ' + esc(sys.conflict_banner) + '</div>';
    h += offLink(sys);
    h += '<div class="chat-actions"><button class="btn sm" data-sys="' + esc(sys.id) + '">افتح صفحة النظام</button><button class="btn secondary sm" data-chat-send="أرخص باقة في ' + esc(sys.name_ar) + '">الأرخص</button></div>';
    return { html: h, ctx: { lastSystem: sys.id, lastPackages: pkgs.slice(0, 3).map(function (x) { return x.p.id; }) } };
  }
  function goldMatrixAnswer(S, q) {
    var sys = S.getSystem('we-gold'); if (!sys || !sys.matrices) return null;
    var ns = nums(q), tiers = [300, 600, 890, 1200, 1500, 2300], supers = [150, 200, 250, 400, 750, 1500];
    var tier = ns.filter(function (n) { return tiers.indexOf(n) !== -1; })[0];
    var sup = ns.filter(function (n) { return supers.indexOf(n) !== -1 && n !== tier; })[0];
    if (!tier) return null;
    var staff = /موظف/.test(N(q));
    var mx = staff ? sys.matrices.gold_home_staff50_price_incl : sys.matrices.gold_home_regular_price_incl;
    if (!mx) return null;
    if (sup) {
      var cell = mx.rows_super_gb[String(sup)] && mx.rows_super_gb[String(sup)][String(tier)];
      if (cell == null) return { html: 'تركيبة Gold ' + tier + ' مع Super ' + sup + ' مش متاحة في جدول الأسعار. التركيبات المتاحة لـ' + tier + ': ' + Object.keys(mx.rows_super_gb).filter(function (s2) { return mx.rows_super_gb[s2][String(tier)] != null; }).map(function (s2) { return 'Super ' + s2 + ' بـ' + money(S, mx.rows_super_gb[s2][String(tier)]); }).join('، ') + '.', ctx: { lastSystem: 'we-gold' } };
      return { html: '⭐ WE Gold Home ' + tier + ' مع Super ' + sup + (staff ? ' (خصم موظفين 50%)' : '') + ': <b>' + money(S, cell) + '/شهر شامل الضريبة</b>.' + (tier === 300 && sup === 150 && !staff ? '<div class="chat-ok">✅ مؤكد من BSS (عمرو، 2026-12-04): سعر البيع الفعلي 383 ج — الرقم 282.5 الوارد في ملخص قديم غير صحيح ولا يُستخدم.</div>' : ''), ctx: { lastSystem: 'we-gold', lastPackages: ['gold-home-' + tier] } };
    }
    var opts = Object.keys(mx.rows_super_gb).filter(function (s2) { return mx.rows_super_gb[s2][String(tier)] != null; })
      .map(function (s2) { return 'Super ' + s2 + ': <b>' + money(S, mx.rows_super_gb[s2][String(tier)]) + '</b>'; });
    return { html: '⭐ أسعار WE Gold Home ' + tier + (staff ? ' بعد خصم الموظفين 50%' : '') + ' حسب سعة الإنترنت المنزلي:<br>' + opts.join('<br>') + (tier === 300 && !staff ? '<div class="chat-ok">✅ مؤكد من BSS (عمرو، 2026-12-04): سعر البيع الفعلي مع Super 150 هو 383 ج — الرقم 282.5 الوارد في ملخص قديم غير صحيح ولا يُستخدم.</div>' : ''), ctx: { lastSystem: 'we-gold', lastPackages: ['gold-home-' + tier] } };
  }
  function targetAnswer(S) {
    var st = S.state, now = new Date(), mk = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
    var tg = (st.settings.targets || {})[mk] || {};
    function effCat(e) { return e.gold_confirmed ? 'gold' : e.category; }
    function counts(e) {
      if (effCat(e) === 'service') return true;
      if (e.revenue_only) return false;
      if (e.category === 'device' && e.attach_only && !st.settings.cpeCountsDevice) return false;
      return ['mobile', 'gold', 'fbb', 'fv', 'wallet', 'device', 'service'].indexOf(effCat(e)) !== -1;
    }
    var evs = (st.events || []).filter(function (e) { return e.date && e.date.slice(0, 7) === mk; });
    var cats = [['mobile', '📱 Mobile'], ['gold', '⭐ WE Gold'], ['fbb', '🌐 FBB'], ['fv', '☎️ FV'], ['wallet', '💼 Wallet']];
    var lines = cats.map(function (c) {
      var got = evs.filter(function (e) { return counts(e) && effCat(e) === c[0]; }).length;
      var t = tg[c[0]];
      return c[1] + ': <b>' + got + '</b>' + (t ? ' / ' + t + ' — فاضل ' + Math.max(0, t - got) : ' (بدون تارجت محدد)');
    });
    var rev = Math.round((evs.reduce(function (a, e) { return a + Math.abs(e.amount || 0); }, 0) +
      (st.payments || []).filter(function (p) { return p.date && p.date.slice(0, 7) === mk; }).reduce(function (a, p) { return a + Math.abs(p.amount || 0); }, 0)) * 100) / 100;
    return { html: '🎯 تارجت ' + mk + ' لحد دلوقتي:<br>' + lines.join('<br>') + '<br>💰 الإيراد الكلي: <b>' + money(S, rev) + '</b>' +
      '<div class="chat-actions"><button class="btn sm" data-goto="target">افتح مركز التارجت</button></div>', ctx: {} };
  }

  /* ---------- recommendation flow ---------- */
  /* ---------- dedicated intent handlers (2026-12-05 defect round) ---------- */
  function srcLine(S, sys) {
    return '<br><span class="muted small">' + esc(S.SOURCE_NOTE) + (sys && sys.official_url ? ' <a href="' + sys.official_url + '" target="_blank" rel="noopener">المصدر الرسمي te.eg</a>' : '') + ' (الأسعار شاملة الضريبة).</span>';
  }
  function usageClarify(S, people, landOwned) {
    var cheapest = allPackages(S).filter(function (x) { return x.sys.division === 'FBB' && x.p.period === 'monthly' && S.priceOf(x.p) > 0 && x.p.category !== 'addon' && !S.isGrandfather(x.p); }).sort(function (a, b) { return S.priceOf(a.p) - S.priceOf(b.p); })[0];
    var h = (landOwned ? '✅ بما إن عندك خط أرضي شغال، تقدر تشترك في النت الأرضي <b>مباشرة على نفس الخط</b> من غير ما تعمل خط جديد. ' : '') + 'عشان أرشحلك السعة الصح من غير ما أخمّن عدد الأفراد أو نوع الاستخدام' + (people ? ' (انتو ' + people + ' أشخاص)' : '') + ': النت هيتستخدم في إيه غالبًا؟';
    if (cheapest) h += '<br>💡 أرخص بداية للنت الأرضي: <b>' + esc(cheapest.p.name) + '</b> — ' + money(S, S.priceOf(cheapest.p)) + '/شهر — 📦 ' + S.quotaLabel(cheapest.p) + ' — بس الاختيار الصح بيتحدد حسب الاستخدام، اختار الأقرب:';
    var ppl = people || 0;
    return { html: h, ctx: {}, chips: [
      { label: '🎬 فيديو يومي', send: ppl ? 'احنا ' + ppl + ' اشخاص بنتفرج على يوتيوب كتير' : 'أنا لوحدي بفتح يوتيوب ساعتين كل يوم' },
      { label: '🎓 مذاكرة وشغل', send: ppl ? 'احنا ' + ppl + ' اشخاص بنذاكر وبنشتغل على النت' : 'أنا بشتغل من البيت وبذاكر على النت' },
      { label: '🎮 ألعاب وتحميل', send: 'أنا بلعب ألعاب وبحمل كتير' },
      { label: '📱 سوشيال خفيف', send: 'والدتي بتستخدم سوشيال وتصفح خفيف' }
    ] };
  }
  function childAnswer(S) {
    var sys = S.getSystem('child-parental-control'); if (!sys) return null;
    var proc = (sys.procedures || [])[0];
    var h = '🧒 <b>باقة الطفل — التحكم الأبوي</b><br>' + esc(sys.description || '');
    if ((sys.system_features || []).length) h += '<br>✨ <b>الخدمة بتعمل إيه:</b><br>' + sys.system_features.map(function (f) { return '• ' + esc(f); }).join('<br>');
    if (proc) {
      h += '<br>📝 <b>إزاي تشترك (' + esc(proc.title) + '):</b><br>' + (proc.steps || []).map(function (s, i) { return (i + 1) + '. ' + esc(s); }).join('<br>');
      if ((proc.documents || []).length) h += '<br>📄 <b>المستندات:</b> ' + proc.documents.map(function (d) { return esc(d); }).join('، ') + '.';
    }
    if ((sys.conditions || []).length) h += '<br>📌 ' + sys.conditions.map(function (c) { return esc(c); }).join(' — ') + '.';
    h += '<br>💰 سعر الخدمة مش مسجل عندي في البيانات الحالية — الأسعار والرسوم وفق الأسعار المعلنة من الشركة، تأكد من الفرع قبل الاشتراك.';
    h += srcLine(S, sys);
    h += '<div class="chat-actions"><button class="btn sm" data-sys="' + esc(sys.id) + '">صفحة النظام</button></div>';
    return { html: h, ctx: { lastSystem: sys.id }, chips: [{ label: 'قولي باقات النيترو', send: 'قولي باقات النيترو' }, { label: 'رشحلي باقة نت للبيت', send: 'رشحلي باقة نت للبيت' }] };
  }
  function walletSubscribeAnswer(S) {
    var sys = S.getSystem('we-pay'); if (!sys) return null;
    var h = '👛 <b>محفظة WE Pay</b><br>' + esc(sys.description || '');
    if ((sys.system_features || []).length) h += '<br>✨ <b>أهم خدماتها:</b> ' + sys.system_features.slice(0, 5).map(function (f) { return esc(f); }).join('، ') + '.';
    h += '<br>📟 المحفظة بتتدار بالكود المختصر <span class="bigcode" dir="ltr">*7#</span> — كود إدارة الحساب: <span class="bigcode" dir="ltr">*7*1*1*1*الرقم السري#</span> — ومعلومات الرصيد: <span class="bigcode" dir="ltr">*7*1*2*الرقم السري#</span>.';
    h += '<br>📌 خطوات فتح محفظة جديدة لأول مرة مش موجودة في بياناتي الحالية (الموجود عندي إجراءات إغلاق المحفظة وإعادة تفعيلها بس) — الفتح بيتم من الفرع، وتأكد من المستندات المطلوبة هناك قبل ما تروح.';
    h += srcLine(S, sys);
    return { html: h, ctx: { lastSystem: sys.id }, chips: [{ label: 'كود رصيد المحفظة', send: 'كود رصيد المحفظة' }, { label: 'اكواد المحفظة', send: 'اكواد المحفظة' }, { label: 'ازاي اعادة تفعيل المحفظة', send: 'ازاي اعادة تفعيل المحفظة' }] };
  }
  function cancelAnswer(S) {
    var sp = S.getSystem('we-space'), ar = S.getSystem('we-ardy-home');
    var arProc = ar ? (ar.procedures || []).find(function (p) { return /إنهاء واستغناء/.test(p.title); }) : null;
    var arNote = ar ? (ar.procedures || []).find(function (p) { return p.title === 'إنهاء الخط الأرضي'; }) : null;
    var h = '🚪 إلغاء الاشتراك بيتم حسب اللي عاوز تقفله بالظبط:<br>';
    h += '🌐 <b>إلغاء خدمة الإنترنت الثابت بس</b> (الخط الأرضي يفضل شغال للمكالمات): بنموذج «طلب إلغاء خدمة الإنترنت الثابت».';
    if (arProc) {
      h += '<br>☎️ <b>إنهاء الخط الأرضي نفسه (الاستغناء عن الخط):</b><br>' + (arProc.steps || []).map(function (s, i) { return (i + 1) + '. ' + esc(s); }).join('<br>');
      if ((arProc.documents || []).length) h += '<br>📄 <b>المستندات:</b> ' + arProc.documents.map(function (d) { return esc(d); }).join('، ') + '.';
    }
    if (arNote && (arNote.steps || []).length) h += '<br>📌 ملحوظة الأجهزة: ' + esc(arNote.steps[0]);
    h += '<br>⚠️ قبل التنفيذ سوّي أي مستحقات أو أجهزة بالتقسيط/الإيجار مرتبطة بالخط، لأن تفعيل طلب الإنهاء بيوقف خدمة الإنترنت على الخط.';
    h += srcLine(S, sp);
    return { html: h, ctx: { lastSystem: 'we-space' }, chips: [{ label: 'اوراق إنهاء الخط الأرضي', send: 'ايه اوراق وخطوات إنهاء واستغناء عن خط أرضي؟' }, { label: 'نموذج إلغاء النت الثابت', send: 'نموذج الغاء خدمة الانترنت الثابت' }, { label: 'العميل عايز يلغي ومش عارف', send: 'العميل عايز يلغي ومش عارف' }] };
  }
  function addonsAnswer(S, raw, q) {
    var sys = S.getSystem('internet-addons'); if (!sys) return null;
    var mobile = /(موبايل|نيترو|شريحه)/.test(q);
    var list = S.visiblePackages(sys).filter(function (p) { return S.priceOf(p) > 0 && S.quotaGB(p) != null; }).sort(function (a, b) { return S.priceOf(a) - S.priceOf(b); });
    var h = '➕ عشان تزود جيجات على باقتك الحالية من غير ما تغيرها، دي الباقات الإضافية للنت الأرضي:<br>' + list.map(function (p) { return '<div class="chat-item">' + pkgLine(S, { p: p, sys: sys }) + '</div>'; }).join('');
    h += '📌 الإضافة من الفرع أو قنوات الخدمة الذاتية على نفس الخط، وممكن تشحنها من محفظة WE Pay.';
    var ni = S.getSystem('nitro');
    var addCode = ni ? (ni.codes || []).find(function (c) { return /باقة إضافية/.test(c.service); }) : null;
    if (mobile || addCode) h += '<br>📱 على الموبايل: باقة نيترو إضافية 1,000 ميجا بـ41.43 شاملة (صلاحية شهر)' + (addCode ? ' بالكود <span class="bigcode" dir="ltr">' + esc(addCode.code) + '</span>' : '') + '، وفيه Nitro Extra الشهرية 1,000 ميجا بـ41.43.';
    h += '<br>💡 لو الباقة بتخلص كل شهر، قارن تكلفة الإضافات الشهرية بترقية الباقة نفسها — اسألني «رشحلي باقة أكبر» وأحسبهالك.';
    h += srcLine(S, sys);
    return { html: h, ctx: { lastSystem: sys.id, lastPackages: list.map(function (p) { return p.id; }) }, chips: [{ label: 'سعر Giga Tank 400GB', send: 'سعر Giga Tank 400GB' }, { label: 'رشحلي باقة أكبر', send: 'رشحلي باقة نت للبيت' }, { label: 'كود إضافة جيجا للنيترو', send: 'كود باقة إضافية 1000 ميجا للنيترو' }] };
  }
  function sa7elAnswer(S, raw, q) {
    var sp = S.getSystem('we-space'), oh = S.getSystem('we-onehome');
    var monthly = sp ? S.visiblePackages(sp).find(function (p) { return p.id === 'addon-we-space-sa7el-1tb'; }) : null;
    var annual = oh ? S.visiblePackages(oh).find(function (p) { return p.id === 'onehome-sa7el-annual'; }) : null;
    if (!monthly && !annual) return null;
    var seasonal = /(صيف|مصيف|عاوز نت|عايز نت|محتاج نت)/.test(q);
    var h = '🏖️ باقة <b>Sa7el (ساحل)</b> هي باقة WE الموسمية للساحل الشمالي والمصايف: سعة <b>1TB (1,000 جيجا)</b> بسرعة <b>30 ميجا</b>.<br>';
    if (monthly) h += '<div class="chat-item">📅 الشهرية: ' + pkgLine(S, { p: monthly, sys: sp }) + '</div>';
    if (annual) h += '<div class="chat-item">📅 السنوية: ' + pkgLine(S, { p: annual, sys: oh }) + ' — ≈' + S.fmtMoney(Math.round(S.priceOf(annual) / 12 * 100) / 100) + ' ج/شهر لو وزعتها على السنة، وبتشمل دقائق صوت أرضي.</div>';
    if (monthly && annual) h += '💡 السنوية أوفر بكتير لو هتستخدمها موسم الصيف كله: ' + money(S, S.priceOf(annual)) + ' مرة واحدة مقابل ' + money(S, S.priceOf(monthly)) + ' كل شهر في الشهرية.';
    if (seasonal) {
      var air = S.getSystem('we-air');
      var airCheapest = air ? S.visiblePackages(air).filter(function (p) { return S.priceOf(p) > 0 && p.period === 'monthly'; }).sort(function (a, b) { return S.priceOf(a) - S.priceOf(b); })[0] : null;
      if (airCheapest) h += '<br>📡 ولو مفيش خط أرضي في مكان المصيف، بديلك WE Air (نت هوائي من غير خط أرضي) بيبدأ من: ' + pkgLine(S, { p: airCheapest, sys: air }) + ' — اسألني «قولي باقات WE Air» لباقي الفئات.';
    }
    h += srcLine(S, sp);
    return { html: h, ctx: { lastSystem: 'we-space', lastPackages: [monthly && monthly.id, annual && annual.id].filter(Boolean) }, chips: [{ label: 'قولي باقات WE Air', send: 'قولي باقات WE Air' }, { label: 'باقة سنوية للبيت أوفر', send: 'باقه سنويه للبيت اوفر' }, { label: 'سعر الراوتر الهوائي', send: 'سعر الراوتر الهوائي' }] };
  }
  function tvAnswer(S, raw, q) {
    var life = S.getSystem('we-life'); if (!life) return null;
    var tiers = S.visiblePackages(life).filter(function (p) { return S.priceOf(p) > 0 && !S.isGrandfather(p); }).sort(function (a, b) { return S.priceOf(a) - S.priceOf(b); });
    if (!tiers.length) return null;
    var sports = /(رياضي|كوره|ماتشات|دوري|bein|بين سبورت)/.test(q);
    var main = sports ? tiers.find(function (p) { return /Premium/.test(p.iptv || ''); }) : tiers.find(function (p) { return p.iptv && p.iptv !== '—'; });
    main = main || tiers[0];
    var h = '📺 باقات التلفزيون والقنوات عندنا هي <b>WE Life</b> (نت + تلفزيون + خط أرضي WE Ardy 45 في باقة واحدة، و103 قناة مباشرة لكل الفئات):<br>';
    h += '🏆 الترشيح' + (sports ? ' للرياضة' : '') + ': ' + pkgLine(S, { p: main, sys: life }) + '<br>📡 القنوات: ' + esc(main.iptv || '103 قناة مباشرة') + (main.iptv_note ? ' — ' + esc(main.iptv_note) : '') + '.';
    if (sports) h += '<br>⚽ قنوات beIN الرياضية: فئة 570 فيها beIN together، وbeIN Premium الكاملة بتبدأ من فئة 800 — عشان كده الترشيح للرياضة بيبدأ من 800.';
    h += '<br>كل فئات WE Life:<br>' + tiers.map(function (p) { return '<div class="chat-item">' + pkgLine(S, { p: p, sys: life }) + '<br>📡 ' + esc(p.iptv && p.iptv !== '—' ? p.iptv : '103 قناة مباشرة') + '</div>'; }).join('');
    h += '🎁 خصم 50% على Set Top Box في فئات 375–1450، وSet Top Box هدية في 1850 و2850. المبلغ التأميني = قيمة الفئة الاسمية.';
    h += srcLine(S, life);
    return { html: h, ctx: { lastSystem: life.id, lastPackages: [main.id] }, chips: [{ label: 'سعر WE Life 800', send: 'سعر WE Life 800' }, { label: 'قارن لايف 800 و1100', send: 'قارن WE Life 800 مع WE Life 1100' }, { label: 'قولي باقات WE Life', send: 'قولي باقات WE Life' }] };
  }
  function gamingAnswer(S, raw, q) {
    var mobile = /(موبايل|شريحه|خطي)/.test(q) && !/(بيت|ارضي|منزل)/.test(q);
    var need = 190;
    if (mobile) {
      var nq = mobileQuotaAnswer(S, raw, 'باقه موبايل ' + need + ' جيجا بكام');
      var h0 = '🎮 للجيمنج على الموبايل خلي بالك: البينج والتقطيع بيتأثروا بالتغطية، والنت الأرضي أثبت للعب التنافسي. ولو مصمم على الموبايل، دي اختيارات السعة الكبيرة:<br>';
      return nq ? { html: h0 + nq.html, ctx: nq.ctx, chips: nq.chips } : null;
    }
    var pool = allPackages(S).filter(function (x) { return x.sys.division === 'FBB' && x.p.period === 'monthly' && S.priceOf(x.p) > 0 && x.p.category !== 'addon' && x.p.category !== 'device' && !S.isGrandfather(x.p) && S.quotaGB(x.p) != null; })
      .map(function (x) { return { p: x.p, sys: x.sys, pr: S.priceOf(x.p), quota: S.quotaGB(x.p), speed: x.p.speed_mbps || 0 }; });
    var sonic = pool.filter(function (x) { return x.sys.id === 'we-sonic' && x.quota >= need; }).sort(function (a, b) { return a.pr - b.pr; });
    var fast = pool.filter(function (x) { return x.speed >= 70 && x.quota >= need; }).sort(function (a, b) { return a.pr - b.pr; });
    var main = sonic[0] || fast[0];
    if (!main) return null;
    var alt = fast.find(function (x) { return x.p.id !== main.p.id; });
    var heavy = pool.filter(function (x) { return x.quota >= 1000 && x.speed >= 70; }).sort(function (a, b) { return a.pr - b.pr; })[0];
    var h = '🎮 للجيمنج الأهم حاجتين: سرعة عالية ثابتة (عشان البينج والتقطيع) وسعة تكفي تحميلات وتحديثات الألعاب — حاسب حوالي 150 جيجا تحميلات فوق اللعب نفسه، فاحتياجك التقريبي <b>' + need + ' جيجا/شهر</b> وسرعة 70 ميجا أو أعلى.<br>';
    h += '🏆 الترشيح: ' + pkgLine(S, main);
    var gf = (main.p.features || []).filter(function (f) { return /جيمنج|رفع|×2|مضاعف/.test(f); });
    if (gf.length) h += '<br>🎯 ' + gf.map(function (f) { return esc(f); }).join(' — ') + '.';
    if (alt) h += '<br>💰 بديل أرخص بسرعة عالية: ' + pkgLine(S, alt);
    if (heavy && heavy.p.id !== main.p.id) h += '<br>🔼 لتحميلات تقيلة: ' + pkgLine(S, heavy);
    h += '<br>💡 عشان البينج يفضل ثابت: وصّل جهاز اللعب بسلك بدل الواي فاي لو تقدر، وسرعة الرفع بتفرق في اللعب الأونلاين.';
    h += '<br>📌 الشروط: النت الأرضي بيحتاج خط أرضي WE شغال (أو اشتراك أرضي جديد لو مفيش خط).';
    h += srcLine(S, main.sys);
    return { html: h, ctx: { lastSystem: main.sys.id, lastPackages: [main.p.id] }, chips: [{ label: 'ميزانيتي ٥٠٠ جنيه', send: 'أنا بلعب ألعاب ميزانيتي 500 جنيه' }, { label: 'تحميلات تقيلة', send: 'أنا بلعب ألعاب وبحمل كتير' }, { label: '📱 على الموبايل بس', send: 'باقه جيمنج على الموبايل بس' }] };
  }
  function socialAnswer(S) {
    var nx = S.getSystem('nitro-x'), ni = S.getSystem('nitro'); if (!nx || !ni) return null;
    var social = S.visiblePackages(nx).find(function (p) { return p.id === 'nitrox-social-29'; });
    var plus = S.visiblePackages(nx).find(function (p) { return p.id === 'nitrox-plus-75'; });
    var n29 = S.visiblePackages(ni).find(function (p) { return p.quota_mb === 1375; });
    var n58 = S.visiblePackages(ni).find(function (p) { return p.quota_mb === 3250; });
    if (!social) return null;
    var h = '📱 للسوشيال بس على الموبايل، أرخص وأذكى بداية هي باقات <b>Nitro X</b> المخصصة للسوشيال — مش محتاج باقة كبيرة غالية:<br>';
    h += '🏆 الترشيح: ' + pkgLine(S, { p: social, sys: nx }) + '<br>✅ بتغطي فيسبوك (تصفح) وواتساب (شاملة المكالمات) وماسنجر وجوجل مابس — كود الاشتراك <span class="bigcode" dir="ltr">' + esc(social.code || '*990*29#') + '</span> — صلاحية 28 يوم وتجديد تلقائي. ملحوظة: فيديوهات فيسبوك بتتحسب من الباقة الأساسية.';
    if (plus) h += '<br>🔼 سوشيال + فيديو ومزيكا: ' + pkgLine(S, { p: plus, sys: nx }) + ' — كود الاشتراك <span class="bigcode" dir="ltr">' + esc(plus.code || '*990*75#') + '</span>.';
    if (n29 && n58) h += '<br>📦 ولو عاوز داتا عامة رخيصة لأي استخدام: ' + pkgLine(S, { p: n29, sys: ni }) + '<br>' + pkgLine(S, { p: n58, sys: ni });
    h += '<br>📌 باقات X إضافية فوق باقة إنترنت موبايل أساسية شغالة على الخط.';
    h += srcLine(S, nx);
    return { html: h, ctx: { lastSystem: nx.id, lastPackages: [social.id] }, chips: [{ label: 'قولي باقات النيترو', send: 'قولي باقات النيترو' }, { label: 'عاوز داتا اكتر', send: 'باقه موبايل 50 جيجا بكام' }, { label: 'كود اشتراك نيترو اكس', send: 'كود اشتراك نيترو اكس' }] };
  }
  function mobileQuotaAnswer(S, raw, q) {
    var m = q.match(/(\d{2,4})\s*(جيجا|gb)/); if (!m) return null;
    var need = +m[1];
    var foreigners = /(اجانب|اجنبي|foreign)/.test(q);
    var pool = allPackages(S).filter(function (x) {
      if (x.sys.division !== 'Mobile' || S.priceOf(x.p) == null || S.priceOf(x.p) <= 0) return false;
      if (S.isGrandfather(x.p) || x.p.category === 'device') return false;
      if (!foreigners && x.sys.id === 'mobile-egypt') return false;
      if (/business|enterprise|شركات/.test(x.sys.id + ' ' + (x.sys.name_en || ''))) return false;
      if (x.sys.id === 'we-gold' && x.p.variant === 'Home') return false;
      return true;
    }).map(function (x) { return { p: x.p, sys: x.sys, pr: S.priceOf(x.p), quota: S.quotaGB(x.p, 'mobile') }; }).filter(function (x) { return x.quota != null && x.quota > 0; });
    if (!pool.length) return null;
    var adequate = pool.filter(function (x) { return x.quota >= need; }).sort(function (a, b) { return a.pr - b.pr; });
    var nitroMax = pool.filter(function (x) { return x.sys.id === 'nitro'; }).sort(function (a, b) { return b.quota - a.quota; })[0];
    var h = '📱 باقة موبايل <b>' + need + ' جيجا</b>:<br>';
    var main = null;
    if (adequate.length) {
      main = adequate[0];
      h += '🏆 أقرب اختيار بيغطيها فعلًا: ' + pkgLine(S, main);
      var alt = adequate.find(function (x) { return x.p.id !== main.p.id; });
      if (alt) h += '<br>🔼 بديل بسعة أكبر: ' + pkgLine(S, alt);
    } else {
      main = pool.slice().sort(function (a, b) { return b.quota - a.quota; })[0];
      h += 'مفيش باقة موبايل بسعة ' + need + ' جيجا — أكبر سعة موبايل متاحة: ' + pkgLine(S, main);
    }
    if (need > 50 && nitroMax) h += '<br>📌 ملحوظة صريحة: باقات Nitro للداتا الصريحة آخرها ' + S.quotaLabel(nitroMax.p, 'mobile') + ' (' + esc(nitroMax.p.name) + ' بـ' + money(S, nitroMax.pr) + ') — فوق كده السعة الكبيرة بتيجي من WE Gold Standalone اللي بيجمع داتا موبايل كبيرة مع مكالمات ومزايا إضافية.';
    else if (nitroMax && main && main.sys.id !== 'nitro') h += '<br>📌 وللداتا الصريحة بس: ' + pkgLine(S, nitroMax);
    h += srcLine(S, main ? main.sys : null);
    return { html: h, ctx: { lastSystem: main ? main.sys.id : null, lastPackages: main ? [main.p.id] : [] }, chips: [{ label: 'قولي باقات النيترو', send: 'قولي باقات النيترو' }, { label: 'سعر WE Gold Standalone 1500', send: 'سعر WE Gold Standalone 1500' }, { label: 'نت بيت أرخص؟', send: 'رشحلي باقة نت للبيت' }] };
  }
  function annualAnswer(S) {
    var rows = [];
    ['we-space', 'we-onehome'].forEach(function (id) {
      var sys = S.getSystem(id); if (!sys) return;
      var monthly = S.visiblePackages(sys).filter(function (p) { return p.period === 'monthly' && S.priceOf(p) > 0; });
      S.visiblePackages(sys).filter(function (p) { return p.period === 'annual' && S.priceOf(p) > 0 && !S.isGrandfather(p); }).forEach(function (p) {
        var pr = S.priceOf(p), perMonth = S.quotaGB(p) / 12;
        var match = monthly.filter(function (mm) { return S.quotaGB(mm) === perMonth && (mm.speed_mbps || 0) === (p.speed_mbps || 0); }).sort(function (a, b) { return S.priceOf(a) - S.priceOf(b); })[0];
        rows.push({ p: p, sys: sys, pr: pr, eq: Math.round(pr / 12 * 100) / 100, perMonth: perMonth, match: match, saving: match ? Math.round((S.priceOf(match) * 12 - pr) * 100) / 100 : null });
      });
    });
    if (!rows.length) return null;
    var bySaving = rows.filter(function (r) { return r.saving != null && r.saving > 0; }).sort(function (a, b) { return b.saving - a.saving; }).slice(0, 3);
    var cheapest = rows.slice().sort(function (a, b) { return a.eq - b.eq; })[0];
    function rowHtml(r) {
      return '<div class="chat-item"><b>' + esc(r.p.name) + '</b> <span class="badge">' + esc(r.sys.name_ar) + '</span><br>💰 سنوي ' + money(S, r.pr) + ' ≈ ' + S.fmtMoney(r.eq) + ' ج/شهر — 📦 ' + r.perMonth + ' جيجا/شهر — 🚀 ' + (r.p.speed_mbps || '—') + ' ميجا' +
        (r.saving > 0 ? '<br>💰 بتوفر ' + money(S, r.saving) + ' في السنة مقارنة بـ12× ' + esc(r.match.name) + ' الشهرية' : r.saving === 0 ? '<br>نفس تكلفة الشهري ×12 — ميزتها تثبيت السعر سنة كاملة' : '') + '</div>';
    }
    var h = '📅 الباقات السنوية للبيت (بتدفع مرة واحدة في السنة والسعة بتتوزع شهريًا) — دي الأعلى توفيرًا مقارنة بالشهري:<br>' + bySaving.map(rowHtml).join('');
    if (cheapest && bySaving.indexOf(cheapest) === -1) h += '💡 وأرخص بداية سنوية: ' + rowHtml(cheapest);
    h += '📌 باقات OneHome السنوية بتشمل دقائق صوت أرضي مع النت، وباقات WE Space نت بس. التوفير بيزيد كل ما الفئة تكبر.';
    h += srcLine(S, S.getSystem('we-space'));
    return { html: h, ctx: { lastSystem: 'we-space', lastPackages: bySaving.map(function (r) { return r.p.id; }) }, chips: [{ label: 'قولي باقات WE Space', send: 'قولي باقات WE Space' }, { label: 'أرخص باقة نت بيت', send: 'ارخص باقة نت للبيت' }, { label: 'باقة ساحل الموسمية', send: 'ايه هي باقة ساحل' }] };
  }
  function airRouterAnswer(S) {
    var sys = S.getSystem('we-air'); if (!sys) return null;
    var routers = (sys.devices || []).filter(function (d) { return /router|راوتر/i.test(d.name + ' ' + (d.features || []).join(' ')) && S.priceOf(d) > 0; }).sort(function (a, b) { return S.priceOf(a) - S.priceOf(b); });
    if (!routers.length) return null;
    var h = '📡 أسعار راوترات <b>WE Air الهوائية</b> (شراء مرة واحدة، شامل الضريبة):<br>' + routers.map(function (d) { return '<div class="chat-item"><b>' + esc(d.name) + '</b> — ' + money(S, S.priceOf(d)) + ((d.features || []).length ? ' — ' + esc(d.features.join('، ')) : '') + '</div>'; }).join('');
    if ((sys.installments || []).length) {
      h += '💳 <b>التقسيط على 12 شهر:</b><br>' + sys.installments.map(function (r) { return '• ' + esc(r.device) + ': مقدم 20% ' + money(S, r.down20) + ' + ' + money(S, r.monthly12_down20) + ' × 12 شهر، أو مقدم 50% ' + money(S, r.down50) + ' + ' + money(S, r.monthly12_down50) + ' × 12 شهر' + (r.note ? ' (' + esc(r.note) + ')' : ''); }).join('<br>');
    }
    h += '<br>📶 الراوتر بيشتغل مع باقات WE Air من غير خط أرضي — اسألني «قولي باقات WE Air» لأسعار الباقات نفسها.';
    h += srcLine(S, sys);
    return { html: h, ctx: { lastSystem: sys.id }, chips: [{ label: 'قولي باقات WE Air', send: 'قولي باقات WE Air' }, { label: 'سعر WE Air 290 Prepaid', send: 'سعر WE Air 290 Prepaid' }, { label: 'قسط الراوتر كام في الشهر', send: 'قسط الراوتر كام في الشهر' }] };
  }
  /* ---------- voice (calls/minutes) intent: «باقات المكالمات للموبايل» must never list Nitro data packages ---------- */
  function voiceMins(p) { return p.minutes_local_gov || p.minutes_local || p.base_minutes_total || p.local_minutes_and_sms || p.minutes_free || p.units || p.voice_minutes || null; }
  function voiceRow(S, x) {
    var p = x.p, mins = voiceMins(p);
    var extra = '';
    if (x.sys.id === 'tazbeet-new' && p.quota_mb) extra = ' + 📦 ' + S.fmtNum(p.quota_mb) + ' ميجا';
    if (x.sys.id === 'we-mix') extra = ' + 📱 ' + S.fmtNum(p.mobile_internet_mb) + ' ميجا موبايل + 🌐 ' + p.home_internet_gb + ' جيجا نت بيت' + (p.group_minutes ? ' + ' + S.fmtNum(p.group_minutes) + ' دقيقة مجموعة' : '');
    if (x.sys.id === 'we-gold' && p.mobile_internet_gb) extra = ' + 📱 ' + p.mobile_internet_gb + ' جيجا موبايل';
    return '<div class="chat-item"><b>' + esc(p.name) + '</b> — 📞 ' + (mins ? S.fmtNum(mins) + ' دقيقة' : 'وحدات أساسية') + extra + ' — <b>' + money(S, S.priceOf(p)) + perTxt(p) + '</b> شامل الضريبة</div>';
  }
  function voiceSystems(S) {
    function tiers(id) { var s = S.getSystem(id); return s ? S.visiblePackages(s).filter(function (p) { return S.priceOf(p) > 0 && !S.isGrandfather(p); }).sort(function (a, b) { return S.priceOf(a) - S.priceOf(b); }).map(function (p) { return { p: p, sys: s }; }) : []; }
    return { kix: tiers('super-kix'), taz: tiers('tazbeet-new'), mix: tiers('we-mix'), gold: tiers('we-gold'), club: tiers('we-club') };
  }
  function voiceGoldNote(S, gold) {
    if (!gold.length) return '';
    var mins = gold.map(function (x) { return voiceMins(x.p); }).filter(Boolean);
    return '⭐ ولو العميل عاوز <b>مكالمات ونت مع بعض</b> في فاتورة واحدة: باقات <b>WE Gold</b> بتشمل من <b>' + S.fmtNum(Math.min.apply(null, mins)) + ' لـ' + S.fmtNum(Math.max.apply(null, mins)) + ' دقيقة/وحدة</b> حسب الفئة مع داتا موبايل، وبتبدأ من ' + money(S, S.priceOf(gold[0].p)) + '/شهر — اسألني «قولي باقات جولد» للتفاصيل.';
  }
  function voiceAnswer(S, raw, q) {
    var vs = voiceSystems(S);
    if (!vs.kix.length) return null;
    var kixSys = vs.kix[0].sys;
    var cheapest = vs.kix[0];
    var chips = [
      { label: '💰 أرخص باقة مكالمات', send: 'ارخص باقة مكالمات' },
      { label: '📞 دقائق قليلة', send: 'عاوز باقة مكالمات دقائق قليلة' },
      { label: '📞 دقائق متوسطة', send: 'عاوز باقة مكالمات دقائق متوسطة' },
      { label: '📞 دقائق كتير', send: 'عاوز باقة مكالمات دقائق كتير' },
      { label: '📞+🌐 مكالمات ونت مع بعض', send: 'عاوز باقة مكالمات ونت مع بعض' }
    ];
    var gfNote = '<br>🕰️ أنظمة المكالمات القديمة (Grandfather) موقوفة ومش متاحة للبيع ولا للتحويل إليها — اللي فوق ده هو المتاح حاليًا للبيع.';
    var clubNote = vs.club.length ? '<br>🎯 وفيه كمان <b>WE Club</b> (وحدات أساسية + دقائق داخل مجتمع WE Club + ميجا) بيبدأ من ' + money(S, S.priceOf(vs.club[0].p)) + '/شهر — اسألني «قولي باقات WE Club».' : '';
    /* voice + data together: Mix (calls + mobile data + home internet) and Tazbeet (minutes + MB) lead */
    if (/(ونت|والنت|مع نت|مع النت|وانترنت|والانترنت|مع انترنت|وداتا|نت مع|مكالمات ونت|صوت ونت)/.test(q)) {
      var hD = '📞🌐 <b>مكالمات ونت مع بعض</b> — دي الأنظمة اللي بتجمع الصوت والداتا في اشتراك واحد:<br>';
      hD += '🎯 <b>WE Mix — ميكس</b> (مكالمات + نت موبايل + نت بيت لمجموعة خطوط):<br>' + vs.mix.map(function (x) { return voiceRow(S, x); }).join('');
      hD += '🎯 <b>New Tazbeet — تظبيط الجديد</b> (دقائق + ميجا على نفس الخط، صلاحية 28 يوم):<br>' + vs.taz.map(function (x) { return voiceRow(S, x); }).join('');
      hD += voiceGoldNote(S, vs.gold) + clubNote + gfNote;
      hD += srcLine(S, vs.mix.length ? vs.mix[0].sys : kixSys);
      return { html: hD, ctx: { lastSystem: 'we-mix', lastPackages: vs.mix.map(function (x) { return x.p.id; }) }, chips: chips };
    }
    /* cheapest voice */
    if (/(ارخص|اوفر|رخيص|اقل سعر|اقتصادي)/.test(q)) {
      var next = vs.kix.slice(1, 3).concat(vs.taz.slice(0, 1));
      var hC = '📞 <b>أرخص باقات المكالمات على الموبايل</b> (الأسعار شاملة الضريبة):<br>🏆 الأرخص: ' + voiceRow(S, cheapest);
      hC += '✅ ' + esc(cheapest.p.name) + ' بـ' + money(S, S.priceOf(cheapest.p)) + '/شهر وبتدي ' + S.fmtNum(voiceMins(cheapest.p)) + ' دقيقة أساسية' + (cheapest.p.code ? ' — كود الاشتراك <span class="bigcode" dir="ltr">' + esc(cheapest.p.code) + '</span>' : '') + '.';
      if (next.length) hC += '<br>اللي بعدها في السعر:<br>' + next.map(function (x) { return voiceRow(S, x); }).join('');
      hC += '<br>' + voiceGoldNote(S, vs.gold) + clubNote + gfNote;
      hC += srcLine(S, kixSys);
      return { html: hC, ctx: { lastSystem: kixSys.id, lastPackages: [cheapest.p.id] }, chips: chips };
    }
    /* recommendation: honour a stated minutes need, otherwise show usage levels and ask via chips */
    var needM = q.match(/(\d{3,5})\s*(دقيقه|دقايق)/);
    var need = needM ? +needM[1] : /(قليل|قليله|خفيف|بسيط)/.test(q) ? 750 : /(متوسط|متوسطه|عادي)/.test(q) ? 1800 : /(كتير|كثير|تقيل|طول اليوم|دايما)/.test(q) ? 6500 : null;
    if (/(عاوز|عايز|محتاج|رشح|اقترح|تنصح|اختار|اجيب)/.test(q) || need) {
      if (need) {
        var pick = vs.kix.filter(function (x) { return voiceMins(x.p) >= need; })[0];
        var goldPick = vs.gold.filter(function (x) { return x.p.variant === 'Standalone' && voiceMins(x.p) >= need; })[0];
        var hR = '📞 لاحتياج حوالي <b>' + S.fmtNum(need) + ' دقيقة/شهر</b> على الموبايل:<br>';
        if (pick) {
          hR += '🏆 الترشيح: ' + voiceRow(S, pick) + '✅ بتغطي احتياجك بـ' + S.fmtNum(voiceMins(pick.p)) + ' دقيقة أساسية' + (pick.p.code ? ' — كود الاشتراك <span class="bigcode" dir="ltr">' + esc(pick.p.code) + '</span>' : '') + '.';
          var up = vs.kix.filter(function (x) { return x.p.id !== pick.p.id && voiceMins(x.p) > voiceMins(pick.p); })[0];
          if (up) hR += '<br>🔼 لو المكالمات هتزيد: ' + voiceRow(S, up);
          hR += '<br>' + voiceGoldNote(S, vs.gold);
          hR += srcLine(S, kixSys);
          return { html: hR, ctx: { lastSystem: kixSys.id, lastPackages: [pick.p.id] }, chips: chips };
        }
        if (goldPick) {
          hR += '🏆 احتياجك أكبر من أقصى دقائق في باقات الكارت — الترشيح: ' + voiceRow(S, goldPick) + '✅ ' + S.fmtNum(voiceMins(goldPick.p)) + ' دقيقة/وحدة مع داتا موبايل في نفس الفاتورة.';
          hR += srcLine(S, goldPick.sys);
          return { html: hR, ctx: { lastSystem: goldPick.sys.id, lastPackages: [goldPick.p.id] }, chips: chips };
        }
        var goldMax = vs.gold.filter(function (x) { return x.p.variant === 'Standalone'; }).sort(function (a, b) { return voiceMins(b.p) - voiceMins(a.p); })[0];
        if (goldMax) {
          hR += '⚠️ بصراحة: مفيش باقة موبايل واحدة بتغطي ' + S.fmtNum(need) + ' دقيقة — أكبر دقائق متاحة هي ' + S.fmtNum(voiceMins(goldMax.p)) + ' دقيقة/وحدة في: ' + voiceRow(S, goldMax) + 'وباقات الكارت آخرها ' + S.fmtNum(voiceMins(vs.kix[vs.kix.length - 1].p)) + ' دقيقة (' + esc(vs.kix[vs.kix.length - 1].p.name) + '). استهلاك بالحجم ده غالبًا بيحتاج أكتر من خط أو توزيع المكالمات على خطوط العيلة في باقة Gold واحدة.';
          hR += srcLine(S, goldMax.sys);
          return { html: hR, ctx: { lastSystem: goldMax.sys.id, lastPackages: [goldMax.p.id] }, chips: chips };
        }
      }
      var light = vs.kix[0], mid = vs.kix.filter(function (x) { return voiceMins(x.p) >= 1800; })[0] || vs.kix[1], heavy = vs.kix[vs.kix.length - 1];
      var hL = '📞 <b>باقات المكالمات على الموبايل</b> — الاختيار الصح بيتحدد بعدد الدقائق اللي العميل بيستهلكها شهريًا:<br>';
      hL += '🔹 مكالمات خفيفة: ' + voiceRow(S, light);
      if (mid) hL += '🔹 مكالمات متوسطة: ' + voiceRow(S, mid);
      if (heavy && heavy.p.id !== (mid && mid.p.id)) hL += '🔹 مكالمات تقيلة: ' + voiceRow(S, heavy);
      hL += 'قولي العميل بيستهلك دقائق قد إيه تقريبًا (أو اختار من الأزرار تحت) وأرشحلك الفئة بالظبط.<br>' + voiceGoldNote(S, vs.gold) + clubNote;
      hL += srcLine(S, kixSys);
      return { html: hL, ctx: { lastSystem: kixSys.id, lastPackages: [light.p.id] }, chips: chips };
    }
    /* full list of the current mobile voice systems */
    var h = '📞 <b>باقات المكالمات على الموبايل</b> — دي الأنظمة الحالية المتاحة للبيع (الأسعار شاملة الضريبة):<br>';
    h += '🎯 <b>Super Kix — سوبر كيكس</b> (نظام كارت، دقائق أساسية كبيرة):<br>' + vs.kix.map(function (x) { return voiceRow(S, x); }).join('');
    h += '🎯 <b>New Tazbeet — تظبيط الجديد</b> (دقائق + ميجا على نفس الخط، صلاحية 28 يوم):<br>' + vs.taz.map(function (x) { return voiceRow(S, x); }).join('');
    h += '🎯 <b>WE Mix — ميكس</b> (مكالمات + نت موبايل + نت بيت لمجموعة خطوط):<br>' + vs.mix.map(function (x) { return voiceRow(S, x); }).join('');
    h += voiceGoldNote(S, vs.gold) + clubNote + gfNote;
    h += srcLine(S, kixSys);
    h += '<div class="chat-actions"><button class="btn sm" data-sys="' + esc(kixSys.id) + '">صفحة Super Kix</button><button class="btn secondary sm" data-chat-send="قولي باقات تظبيط">باقات تظبيط</button><button class="btn secondary sm" data-chat-send="قولي باقات ميكس">باقات ميكس</button></div>';
    return { html: h, ctx: { lastSystem: kixSys.id, lastPackages: vs.kix.slice(0, 3).map(function (x) { return x.p.id; }) }, chips: chips };
  }
  function landlineVoiceAnswer(S) {
    var ardy = S.getSystem('we-ardy-home'); if (!ardy) return null;
    var ans = listSystemPackages(S, ardy, 'دي باقات <b>المكالمات على الخط الأرضي</b> — الدقائق مجمعة (محلي + محافظات + موبايل WE في رصيد واحد في فئات 50 و80):');
    var extra = S.getSystem('we-extra-minutes');
    var exCheapest = extra ? S.visiblePackages(extra).filter(function (p) { return S.priceOf(p) > 0; }).sort(function (a, b) { return S.priceOf(a) - S.priceOf(b); })[0] : null;
    if (exCheapest) ans.html += '<br>➕ ولو العميل محتاج دقائق إضافية على الأرضي، باقات <b>إكسترا (دقائق إضافية)</b> بتبدأ من ' + money(S, S.priceOf(exCheapest)) + '/شهر (' + S.fmtNum(exCheapest.minutes_free) + ' دقيقة) — اسألني «قولي باقات الاكسترا».';
    ans.chips = [{ label: 'قولي باقات الاكسترا', send: 'قولي باقات الاكسترا' }, { label: 'باقات مكالمات دولية ارضي', send: 'باقات مكالمات دولية ارضي' }, { label: '📞 باقات مكالمات الموبايل', send: 'قولي باقات المكالمات للموبايل' }];
    return ans;
  }
  function voiceIntent(S, raw, q) {
    var strong = /(مكالمات|مكالمه|دقايق|دقيقه)/.test(q);
    var weak = /(صوت|اتصال|كلام|اتكلم|بيتكلم|تكلم|هاتف)/.test(q);
    if (!strong && !weak) return null;
    var pkgCtx = /(باقه|باقات|عاوز|عايز|محتاج|رشح|اقترح|تنصح|سعر|بكام|ارخص|رخيص|قولي|ايه|عرض|اجيب|اختار|للموبايل|موبايل|للخط|خطي)/.test(q);
    if (!pkgCtx && WS.tokens(q).length > 3) return null;
    /* exclusions: other intents own these phrasings */
    if (/(مكالمات فيديو|فيديو كول|زووم|اجتماعات|محاضرات|مذاكر|يوتيوب|نتفليكس|مسلسلات|العاب|اشخاص|افراد|عيله|عائله|احنا|والدتي|اطفال|ابني|بنتي|مراتي)/.test(q)) return null;
    if (/(دولي|دوليه|بره مصر|خارج مصر|تجوال|roaming|تسويقيه|تسويقي|cnam|اكسترا|دقايق اضافيه|باقه اضافيه)/.test(q)) return null;
    if (/(كود|اكواد|اوراق|خطوات|اجراءات|نموذج|استماره|رسوم|شهاده|تفعيل|الغاء|الغي|انتظار|تحويل|استعلام|اشحن|شحن|تجديد|استبدال|تارجت|تقسيط|قسط|قارن|الفرق بين|مقارنه)/.test(q)) return null;
    if (/(بيقطع|بتقطع|بيفصل|بتفصل|شكوى|بيشتكي|زعلان|عصبي|بيزعق|مشكله|العميل بيقول|العميل بيشتكي)/.test(q)) return null;
    if (/(انديجو|indigo|اهلاوي|تليفونت|كيكس القديم|تظبيط القديم|old kix|new kix|12 قرش)/.test(q)) return null;
    if (/(سعر|بكام|تكلفه)/.test(q) && /\d/.test(q)) return null;
    var gbM = q.match(/(\d{2,4})\s*(جيجا|gb)/);
    if (gbM && +gbM[1] >= 30) return null;
    var fs = findSystem(S, raw);
    if (fs && fs.score >= 20 && fs.sys.id !== 'we-ardy-home') return null;
    if (fs && fs.score >= 6 && fs.sys.availability === 'grandfather') {
      /* only a distinctive grandfather brand token blocks the voice answer — a generic «موبايل» token matching a GF system name must not */
      var _genT = { 'موبايل': 1, 'باقه': 1, 'باقات': 1, 'انترنت': 1, 'نت': 1, 'ارضي': 1, 'نظام': 1, 'واحد': 1, 'في': 1, 'وي': 1, 'we': 1, 'خط': 1, 'فاتوره': 1, 'وانترنت': 1, 'وارضي': 1, 'منزلي': 1 };
      var _distT = WS.tokens((fs.sys.name_en || '') + ' ' + String(fs.sys.name_ar || '').split('—')[0]).filter(function (t) { return t.length >= 3 && !_genT[t]; });
      if (_distT.some(function (t) { return q.indexOf(t) !== -1; })) return null;
    }
    var landline = /(ارضي|للارضي|خط ارضي|تليفون ارضي|صوت للبيت|مكالمات البيت|مكالمات للبيت)/.test(q) && !/(موبايل|شريحه)/.test(q);
    if (landline) return landlineVoiceAnswer(S);
    return voiceAnswer(S, raw, q);
  }
  function earlyIntents(S, raw, q, ctx) {
    if (/(باقه الطفل|تحكم ابوي|حجب المواقع|رقابه ابويه)/.test(q) || (/(طفل|ابني|ابنك|ولادي)/.test(q) && /(باقه|اشترك|عاوز|عايز|خدمه)/.test(q))) return childAnswer(S);
    if (/(محفظه|والت|we pay|وي باي)/.test(q) && /(اشترك|افتح|انشاء|اعمل|تفعيل|ابدا)/.test(q) && !/(اعاده تفعيل|اغلاق|اقفل|كود|اكواد|رصيد|تحويل|سداد|شحن)/.test(q)) return walletSubscribeAnswer(S);
    if (/(الغي|الغاء|اقفل|انهاء|انهي|استغناء)/.test(q) && /(الاشتراك|الخط|الخدمه|النت|الانترنت)/.test(q) && !/(كود|اكواد|عميل|مش عارف|نموذج|استماره|اوراق|خطوات|اكسترا|محفظه|نيترو)/.test(q)) return cancelAnswer(S);
    if (((/(ازود|ازيد|اضيف|اضافه)/.test(q) && /(جيجا|جيجات|سعه|نت|انترنت)/.test(q)) || /(الباقه خلصت|خلصت الباقه|جيجات اضافيه|باقه اضافيه|اضافه جيجا)/.test(q)) && !/(البيع|بيشتكي|كود|اكواد|اوراق|خطوات)/.test(q)) return addonsAnswer(S, raw, q);
    if ((/(ساحل|sa7el|مصيف)/.test(q) || (/(الصيف)/.test(q) && /(نت|انترنت|باقه)/.test(q))) && !/(كود|اكواد|اوراق|خطوات)/.test(q)) return sa7elAnswer(S, raw, q);
    if (/(تلفزيون|قنوات|bein|بين سبورت|رياضيه|رياضه|كوره|ماتشات)/.test(q) && /(باقه|عاوز|عايز|اشترك|رشح|اقترح|قنوات|تلفزيون)/.test(q) && !/(كود|اكواد|اوراق|خطوات|اجراءات|قولي|كل الباقات|اسعارها)/.test(q)) return tvAnswer(S, raw, q);
    if (/(جيمنج|جيمينج|gaming|العاب|بلايستيشن|فيفا|بابجي|بينج|ping|متقطعش|(^|\s)لاج(\s|$)|(^|\s)lag(\s|$))/.test(q) && /(باقه|نت|انترنت|سريع|عاوز|عايز|رشح|اقترح|اجيب|محتاج)/.test(q) && !/(ابني|اطفال|عيله|عائله|اسره|اشخاص|افراد|احنا|مراتي|بنتي|كود|اكواد|اوراق|خطوات)/.test(q)) return gamingAnswer(S, raw, q);
    if (/(سوشيال|فيسبوك|فيس بوك|واتساب|انستجرام|تيك توك)/.test(q) && /موبايل/.test(q) && /(بس|فقط|رخيص|ارخص|خفيف|باقه)/.test(q) && !/(عيله|اشخاص|افراد|والدتي|اطفال|احنا)/.test(q) && !/(مكالمات|دقايق|دقيقه)/.test(q)) return socialAnswer(S);
    var _voice = voiceIntent(S, raw, q); if (_voice) return _voice;
    if (/موبايل/.test(q) && /(\d{2,4})\s*(جيجا|gb)/.test(q) && /(بكام|سعر|باقه|عاوز|عايز|محتاج)/.test(q)) return mobileQuotaAnswer(S, raw, q);
    if (/(سنوي|سنويه)/.test(q) && /(اوفر|توفير|ارخص|للبيت|نت البيت|باقه)/.test(q) && !/(سعر|بكام)[^.]{0,25}\d/.test(q)) return annualAnswer(S);
    if (/(هواي|\bair\b|اير)/.test(q) && /(راوتر|جهاز|اجهزه)/.test(q) && /(سعر|بكام|تكلفه|اشتري|شراء|اسعار)/.test(q) && !/(شركات|بيزنس|business)/.test(q)) return airRouterAnswer(S);
    return null;
  }
  function flowStart() {
    return { html: 'تمام، هرشحلك أنسب باقة. العميل محتاج إيه بالظبط؟', chips: [
      { label: '🌐 إنترنت بيت', send: '__need:home' }, { label: '📱 موبايل', send: '__need:mobile' },
      { label: '🎁 باقة شاملة', send: '__need:bundle' }, { label: '☎️ خط أرضي', send: '__need:landline' }, { label: '💼 شركة', send: '__need:business' }],
      ctx: { flow: { step: 'users', adv: { need: 'home', customer: 'new', users: 4, profileId: 'video', hasLandline: 'yes', tech: 'vdsl', budget: 500, billing: 'any', calls: 'mid', familyLines: 1, gaming: false, tv: false, intl: false } } } };
  }
  function flowStep(S, text, ctx) {
    var f = ctx.flow, adv = f.adv;
    if (text.indexOf('__need:') === 0) adv.need = text.slice(7);
    if (f.step === 'users') {
      f.step = 'budget';
      return { html: 'كام واحد هيستخدم الباقة؟ (اكتب الرقم أو اختار)', chips: [{ label: '1-2', send: '__users:2' }, { label: '3-4', send: '__users:4' }, { label: '5+', send: '__users:6' }], ctx: ctx };
    }
    if (f.step === 'budget') {
      var m = text.match(/__users:(\d+)/) || text.match(/(\d+)/);
      if (m) adv.users = Math.min(15, Math.max(1, +m[1]));
      f.step = 'done';
      return { html: 'ميزانيته الشهرية في حدود كام؟', chips: [{ label: 'لحد 300', send: '__budget:300' }, { label: 'لحد 500', send: '__budget:500' }, { label: 'لحد 1000', send: '__budget:1000' }, { label: 'مش فارق', send: '__budget:3000' }], ctx: ctx };
    }
    if (f.step === 'done') {
      var b = text.match(/__budget:(\d+)/) || text.match(/(\d+)/);
      if (b) adv.budget = +b[1];
      ctx.flow = null;
      var r = root.WEAdvisor.recommend(S, adv);
      if (!r.top) return { html: 'مفيش باقة مطابقة للميزانية دي. جرّب تزود الميزانية شوية أو قولي «رشحلي» ونبدأ من جديد.', ctx: ctx };
      var main = r.top, overNote = '';
      if (adv.budget && r.top.price > adv.budget * 1.25) {
        /* budget reality leads: never headline a package several times the budget */
        var wb = r.withinBest;
        var adq = r.cheapestAdequate || r.top;
        var adqTxt = (adq.quota != null && adq.quota >= r.neededGB) ? 'واللي بيغطي الاحتياج فعليًا هو ' : 'وأقرب باقة للاحتياج (سعتها ' + (adq.quota != null ? S.quotaLabel(adq.p) : 'غير معلنة') + ') هي ';
        if (wb && wb.quota > 0) {
          main = wb;
          overNote = '<br>⚠️ بصراحة: ميزانية ' + adv.budget + ' جنيه مش هتغطي احتياج ' + S.fmtQuota(r.neededGB) + ' بالكامل. اللي فوق ده أكبر سعة جوه الميزانية (' + S.quotaLabel(wb.p) + '). ' + adqTxt + esc(adq.p.name) + ' بـ' + money(S, adq.price) + ' — فوق الميزانية بـ' + money(S, adq.price - adv.budget) + '، فالعميل يختار: يزود الميزانية أو يقبل سعة أقل مع باقة إضافية عند الحاجة.';
        } else {
          main = adq;
          overNote = '<br>⚠️ مفيش باقة جوه ميزانية ' + adv.budget + ' جنيه بسعة إنترنت معلنة لاحتياج ' + S.fmtQuota(r.neededGB) + ' — ' + adqTxt + 'اللي فوق بـ' + money(S, adq.price) + '.';
        }
      } else if (r.top.price > adv.budget) {
        var within = r.alternatives.filter(function (x) { return x.price <= adv.budget && x.quota != null && x.quota >= Math.max(10, r.neededGB * 0.25); });
        var adequate = within.filter(function (x) { return x.quota >= r.neededGB * 0.7; });
        if (adequate.length) { main = adequate[0]; overNote = '<br>💡 الترشيح الأقوى للسعة هو ' + esc(r.top.p.name) + ' بـ' + money(S, r.top.price) + ' لكنه فوق ميزانية ' + adv.budget + ' جنيه، فاخترت لك الأنسب جوه الميزانية.'; }
        else if (within.length) { overNote = '<br>💡 فيه اختيار أرخص جوه الميزانية: ' + esc(within[0].p.name) + ' بـ' + money(S, within[0].price) + ' لكن سعته (' + S.quotaLabel(within[0].p) + ') أقل من الاحتياج التقديري (' + S.fmtQuota(r.neededGB) + ').'; }
      }
      adv._neededGB = r.neededGB;
      var perLineNote = '';
      if (adv.need === 'mobile' && (adv.users || 1) > 1) {
        var perLineGB = Math.round(r.neededGB / adv.users);
        var pl = root.WEAdvisor.recommend(S, { need: 'mobile', users: 1, neededGB: perLineGB, budget: adv.budget, profileId: adv.profileId });
        if (pl.top) perLineNote = '<br>📱 حساب الخط الواحد: كل خط محتاج ~' + S.fmtQuota(perLineGB) + ' — أنسب باقة للخط الواحد: ' + esc(pl.top.p.name) + ' بـ' + money(S, pl.top.price) + ' (سعتها ' + (pl.top.quota != null ? S.quotaLabel(pl.top.p) : 'غير معلنة') + ')، يعني ' + adv.users + ' خطوط ≈ ' + money(S, pl.top.price * adv.users) + ' شهريًا لو كل خط لوحده. باقات جولد العائلية بتشارك السعة والدقائق بين الخطوط في فاتورة واحدة — قارنها بالإجمالي ده.';
      }
      var h = '🧮 الاحتياج التقديري: ' + esc(r.math) + '<br>🏆 ترشيحي: ' + pkgLine(S, { p: main.p, sys: main.system }) + overNote + perLineNote;
      var alts = r.alternatives.filter(function (x) { return x.p.id !== main.p.id; });
      if (main.p.id !== r.top.p.id) alts = [r.top].concat(alts);
      if (alts.length) h += '<br>بدائل: ' + alts.map(function (x) { return esc(x.p.name) + ' (' + money(S, x.price) + ')'; }).join('، ');
      h += '<br>🎤 كلامك للعميل: «' + esc(root.WEAdvisor.pitchFor(S, main, adv)) + '»';
      h += '<div class="chat-actions"><button class="btn sm" data-detail="' + esc(main.p.id) + '">تفاصيل الترشيح</button><button class="btn secondary sm" data-goto="advisor">🧭 الترشيح خطوة بخطوة</button></div>';
      ctx.lastPackages = [main.p.id];
      return { html: h, ctx: ctx };
    }
    ctx.flow = null;
    return null;
  }

  /* ---------- main answer ---------- */
  function monthlyEqQuota(S, p) { var qq = S.quotaGB(p); if (qq == null) return null; return p.period === 'annual' ? qq / 12 : qq; }
  function monthlyEqPrice(S, p) { var pr = S.priceOf(p); if (pr == null) return null; return p.period === 'annual' ? pr / 12 : pr; }
  /* household scenario recommendation: people x activities -> monthly GB + speed need -> grounded pick */
  function scenarioAnswer(S, raw, q, ctx) {
    var prev = (ctx && ctx.scenario) || {};
    var people = null;
    var pm = q.match(/(\d+)\s*(اشخاص|افراد|أشخاص|أفراد|عيال|اولاد|أولاد|بنات|شباب)/);
    if (pm) people = +pm[1];
    else if (/شخصين|اتنين|انا و(مراتي|جوزي|اخويا|اختي)/.test(q)) people = 2;
    else if (/(تلات|ثلاث|تلاته|ثلاثه)\s*(اشخاص|افراد|أشخاص|أفراد)?/.test(q) && /(اشخاص|افراد|أشخاص|أفراد|عيال|احنا|نحن)/.test(q)) people = 3;
    else if (/(اربع|أربع|اربعه|أربعة)\s*(اشخاص|افراد|أشخاص|أفراد)?/.test(q) && /(اشخاص|افراد|أشخاص|أفراد|عيال|احنا|نحن)/.test(q)) people = 4;
    else if (/(خمس|خمسه|خمسة)\s*(اشخاص|افراد|أشخاص|أفراد)?/.test(q) && /(اشخاص|افراد|أشخاص|أفراد|عيال|احنا|نحن)/.test(q)) people = 5;
    else if (/(ست|سته|ستة)\s*(اشخاص|افراد|أشخاص|أفراد)?/.test(q) && /(اشخاص|افراد|أشخاص|أفراد|عيال|احنا|نحن)/.test(q)) people = 6;
    else if (/(سبع|سبعه|سبعة)\s*(اشخاص|افراد|أشخاص|أفراد)?/.test(q) && /(اشخاص|افراد|أشخاص|أفراد|عيال|احنا|نحن)/.test(q)) people = 7;
    else if (/(تمن|ثمان|ثمانيه|تمانيه|ثمانية)\s*(اشخاص|افراد|أشخاص|أفراد)?/.test(q) && /(اشخاص|افراد|أشخاص|أفراد|عيال|احنا|نحن)/.test(q)) people = 8;
    else if (/(تسع|تسعه|تسعة)\s*(اشخاص|افراد|أشخاص|أفراد)?/.test(q) && /(اشخاص|افراد|أشخاص|أفراد|عيال|احنا|نحن)/.test(q)) people = 9;
    else if (/(عشر|عشره|عشرة)\s*(اشخاص|افراد|أشخاص|أفراد)?/.test(q) && /(اشخاص|افراد|أشخاص|أفراد|عيال|احنا|نحن)/.test(q)) people = 10;
    else if (/(عيله|عيلت|عائله|اسره|اسرته|أسرة|البيت كله)/.test(q)) people = 4;
    else if (/(لوحدي|شخص واحد|انا بس)/.test(q)) people = 1;
    var preset = (ctx && ctx.preset) || null;
    if (preset && preset.people) people = preset.people;
    var _ownSignal = people != null || /(والدتي|والدي|كبار السن|امي|ابويا|جدتي|بشتغل|بتفرج|بنتفرج|بشاهد|بلعب|العب|بستخدم|بحب|لوحدي|شخصين|اطفال|عيله|عائله|بذاكر|ابني|بنتي|انا طالب|طالب)/.test(q);
    if (people == null && !_ownSignal) people = prev.people || null;
    var acts = [];
    if (/(مذاكر|دراس|محاضرات|كورسات|جامعه|مدرسه|تعليم|بنذاكر|بيذاكر|بذاكر|بتذاكر)/.test(q)) acts.push('study');
    if (/(شغل من البيت|اجتماعات|زووم|zoom|شغل اونلاين|ريموت|ميتينج)/.test(q)) acts.push('wfh');
    if (/(يوتيوب|youtube|نتفليكس|netflix|فيديو|افلام|مسلسلات|مشاهده|بتفرج|بنتفرج|نتفرج|بيتفرج|اتفرج|شاهد|بشاهد|watchit|ستريمنج)/.test(q)) acts.push('video');
    if (/(لعب|جيمينج|جيمنج|gaming|العاب|بلايستيشن|فيفا|بابجي|بينج|متقطعش)/.test(q)) acts.push('gaming');
    if (/(سوشيال|فيسبوك|تيك توك|انستجرام|واتساب|سناب)/.test(q)) acts.push('social');
    if (/(تحميل|داونلود|تنزيل|تورنت)/.test(q)) acts.push('download');
    if (/(بيستهلك كتير|استهلاك كتير|بيسحب كتير|استهلاكه عالي|بيخلص الباقه|الباقه بتخلص)/.test(q)) { if (acts.indexOf('video') === -1) acts.push('video'); if (acts.indexOf('download') === -1) acts.push('download'); }
    if (/(مكالمات فيديو|مكالمات)/.test(q)) acts.push('calls');
    if (preset && preset.activities && preset.activities.length) acts = preset.activities.slice();
    if (!acts.length && prev.acts) acts = prev.acts;
    var elderly = /(والدتي|والدي|كبار السن|امي|ابويا|جدتي|جدي|ستي)/.test(q);
    var kids = /(اطفال|عيال صغير|ولاد صغير|اطفالي|اولادي|ابني|بنتي|ولادي|عيالي)/.test(q);
    var _landOwned = /(عنده خط ارضي|عندي خط ارضي|معاه خط ارضي|خط ارضي شغال|عنده ارضي)/.test(q);
    if (!people && !acts.length && !elderly && !preset && !_landOwned) return null;
    /* never fabricate a household or an activity: with no usage signal at all, clarify instead of assuming people × video.
       An explicit household size still gets a recommendation, with the activity assumption stated openly. */
    var _peopleExplicit = people != null;
    var _assumedAct = false;
    if (!acts.length && !elderly) {
      if (!_peopleExplicit) return usageClarify(S, people, _landOwned);
      acts = ['video']; _assumedAct = true;
    }
    if (!people) people = kids ? 2 : 1;
    if (!acts.length) acts = ['social'];
    var hours = (preset && preset.hours) ? preset.hours : null;
    var hm = q.match(/(\d+(?:\.\d+)?)\s*(ساعات|ساعه|ساعة)/);
    if (hm) hours = parseFloat(hm[1]); else if (/ساعتين/.test(q)) hours = 2;
    var perAct = { study: 110, video: 180, gaming: 40, social: 60, wfh: 120, download: 200, calls: 30 };
    if (hours) { perAct.video = Math.ceil(hours * 2 * 30); perAct.study = Math.ceil(hours * 1.2 * 30); perAct.wfh = Math.ceil(hours * 1.2 * 30); }
    var gbGiven = q.match(/(\d+)\s*(جيجا|gb)/);
    if (gbGiven && acts.indexOf('download') !== -1) perAct.download = +gbGiven[1];
    var sorted = acts.map(function (a) { return perAct[a]; }).sort(function (a, b) { return b - a; });
    var perPerson = sorted[0] + (sorted[1] ? Math.round(sorted[1] * 0.3) : 0);
    var needGB = perPerson * people;
    if (acts.indexOf('gaming') !== -1) needGB += 150;
    needGB = Math.max(needGB, 30);
    var speedNeed = (people >= 4 || acts.indexOf('gaming') !== -1) ? 70 : people >= 2 ? 50 : 30;
    var _qNoWfh = q.replace(/شغل من البيت/g, 'شغل');
    var mobile = /(نت موبايل|باقه موبايل|موبايل|شريحه|خطي|بره البيت)/.test(_qNoWfh) && !/(نت البيت|نت بيت|منزل|ارضي|واي فاي|راوتر)/.test(_qNoWfh);
    if (/(على الموبايل بس|موبايل بس)/.test(q)) mobile = true;
    if (preset && preset.mobile != null) mobile = !!preset.mobile;
    var budgetM = q.match(/(?:ميزانيتي|ميزانيه|معايا|حدود|لحد)\s*(\d+)/);
    var budget = budgetM ? +budgetM[1] : ((preset && preset.budget) || prev.budget || null);
    var pool = allPackages(S).filter(function (x) {
      if (S.isGrandfather(x.p)) return false;
      var pr = S.priceOf(x.p); if (pr == null || pr <= 0) return false;
      if (x.p.category === 'addon' || x.p.category === 'device') return false;
      if (/business|enterprise|شركات/.test(x.sys.id + ' ' + (x.sys.name_en || ''))) return false;
      return mobile ? (x.sys.division === 'Mobile' && x.p.variant !== 'Home') : (x.sys.division === 'FBB' || x.sys.id === 'we-life' || x.sys.id === 'we-onehome');
    }).map(function (x) { return { p: x.p, sys: x.sys, pr: S.priceOf(x.p), quota: S.quotaGB(x.p, mobile ? 'mobile' : undefined) }; })
      .filter(function (x) { return x.quota != null && x.quota > 0; });
    if (budget) pool = pool.filter(function (x) { return x.pr <= budget; });
    var adequate = pool.filter(function (x) { return x.quota >= needGB; }).sort(function (a, b) { return a.pr - b.pr; });
    var fastPick = null;
    if (!mobile && adequate.length) {
      var fast = pool.filter(function (x) { return x.quota >= needGB * 0.85 && (x.p.speed_mbps || 0) >= speedNeed; }).sort(function (a, b) { return a.pr - b.pr; });
      if (fast.length && (adequate[0].p.speed_mbps || 0) < speedNeed && acts.indexOf('gaming') !== -1 && fast[0].quota >= needGB) { fastPick = fast[0]; adequate = [fast[0]].concat(adequate.filter(function (x) { return x.p.id !== fast[0].p.id; })); }
      else if (fast.length && (adequate[0].p.speed_mbps || 0) < speedNeed) fastPick = fast[0];
    }
    var actNames = { study: 'مذاكرة ومحاضرات', video: 'مشاهدة فيديو', gaming: 'لعب أونلاين', social: 'سوشيال ميديا', wfh: 'شغل من البيت', download: 'تحميلات', calls: 'مكالمات' };
    var h = '🧮 حسب حالتك: <b>' + people + (people === 1 ? ' شخص' : ' أشخاص') + '</b> × (' + acts.map(function (a) { return actNames[a]; }).join(' + ') + ') ≈ <b>' + perPerson + ' جيجا للفرد</b>' + (acts.indexOf('gaming') !== -1 ? ' + 150 جيجا تحميلات ألعاب' : '') + ' = احتياج حوالي <b>' + needGB + ' جيجا/شهر</b>' + (!mobile ? ' وسرعة مناسبة ' + speedNeed + ' ميجا عشان الاستخدام المتزامن' : '') + '.<br>';
    var chips = [
      { label: 'شخصين بس', send: 'احنا شخصين ' + (acts.indexOf('study') !== -1 ? 'بنذاكر على النت' : 'بنستخدم النت') },
      { label: '٤ أشخاص', send: 'احنا اربع اشخاص ' + (acts.indexOf('study') !== -1 ? 'بنذاكر على النت' : 'بنستخدم النت') },
      { label: 'ميزانيتي ٥٠٠ جنيه', send: 'ميزانيتي ٥٠٠ جنيه' },
      { label: mobile ? '🏠 نت بيت' : '📱 على الموبايل بس', send: mobile ? 'عاوز نت بيت' : 'على الموبايل بس' }
    ];
    if (!adequate.length) {
      var biggest = pool.sort(function (a, b) { return b.quota - a.quota; })[0];
      if (!biggest) return null;
      h += 'أكبر سعة متاحة ' + (budget ? 'جوه ميزانيتك ' : '') + 'هي <b>' + esc(biggest.p.name) + '</b> (' + S.quotaLabel(biggest.p, mobile ? 'mobile' : undefined) + ' بـ' + money(S, biggest.pr) + '/شهر) — هتغطي جزء من الاحتياج (' + Math.round(biggest.quota / needGB * 100) + '%)، فزوّد الميزانية أو قلل الجودة.';
      return { html: h, ctx: { scenario: { people: people, acts: acts, budget: budget }, lastPackages: [biggest.p.id], lastSystem: biggest.sys.id }, chips: chips };
    }
    var main = adequate[0];
    h += '🏆 الترشيح: <b>' + esc(main.p.name) + '</b> — ' + money(S, main.pr) + '/شهر شامل الضريبة — 📦 ' + S.quotaLabel(main.p, mobile ? 'mobile' : undefined) + (main.p.speed_mbps ? ' — 🚀 ' + main.p.speed_mbps + ' ميجا' : '') + ' — بيغطي احتياجكم بهامش أمان (' + Math.round(main.quota / needGB * 100) + '%).';
    if (/GAMERZ|STREAMERZ/.test(main.p.name) && acts.indexOf('gaming') === -1) h += ' (رغم اسمها فهي باقة نت بسرعة عالية تنفع أي استخدام)';
    var alt = adequate.filter(function (x) { return x.p.id !== main.p.id && x.quota > main.quota; }).sort(function (a, b) { return a.pr - b.pr; })[0];
    if (alt) h += '<br>🔼 لو الاستخدام هيزيد: <b>' + esc(alt.p.name) + '</b> — ' + money(S, alt.pr) + '/شهر — 📦 ' + S.quotaLabel(alt.p, mobile ? 'mobile' : undefined) + '.';
    if (fastPick && fastPick.p.id !== main.p.id) h += '<br>⚡ أسرع للاستخدام المتزامن: <b>' + esc(fastPick.p.name) + '</b> — ' + money(S, fastPick.pr) + '/شهر — 📦 ' + S.quotaLabel(fastPick.p, mobile ? 'mobile' : undefined) + ' — 🚀 ' + fastPick.p.speed_mbps + ' ميجا.';
    if (elderly) h += '<br>☎️ ولو الخط الأرضي مهم للمكالمات، باقات WE Ardy بتبدأ من 45.60 ج — اسألني «قولي باقات الأرضي».';
    if (kids) h += '<br>🧒 للأطفال فيه «باقة الطفل» للتحكم الأبوي — اسألني عنها لو عاوز تفاصيلها.';
    if (acts.indexOf('video') !== -1 && !mobile) h += '<br>📺 ولو عاوزين قنوات تلفزيون (beIN/OSN) مع النت، WE Life فيها سعة Streaming إضافية — اسألني «قولي باقات WE Life».';
    if (alt) h += '<br>⚖️ مقارنة سريعة: الترشيح أوفر بـ' + money(S, alt.pr - main.pr) + ' كل شهر، والبديل بيدي +' + Math.round(alt.quota - main.quota) + ' جيجا زيادة — اختار حسب أولوية العميل (توفير ولا سعة).';
    if (!mobile) h += '<br>📌 الشروط: النت الأرضي بيحتاج خط أرضي WE شغال (أو اشتراك أرضي جديد لو مفيش خط).';
    else h += '<br>📌 الشروط: شريحة WE على نفس الخط، والتجديد شهري.';
    if (_assumedAct) h += '<br>📌 حاسبها على مشاهدة فيديو يومية كاستخدام عائلي متوسط — لو الاستخدام أخف أو أتقل قولي وأظبط الترشيح.';
    if (/(عنده خط ارضي|عندي خط ارضي|معاه خط ارضي|خط ارضي شغال)/.test(q)) h += '<br>✅ بما إن العميل عنده خط أرضي، يقدر يشترك في النت الأرضي مباشرة من غير ما يعمل خط جديد.';
    h += '<br><span class="muted small">' + esc(S.SOURCE_NOTE) + (main.sys.official_url ? ' <a href="' + main.sys.official_url + '" target="_blank" rel="noopener">المصدر الرسمي te.eg</a>' : '') + ' (الأسعار شاملة الضريبة).</span>';
    h += '<div class="chat-actions"><button class="btn sm" data-detail="' + esc(main.p.id) + '">التفاصيل الكاملة</button><button class="btn secondary sm" data-chat-send="قارن ' + esc(main.p.name) + ' مع بديل">⚖️ قارنها</button></div>';
    return { html: h, ctx: { scenario: { people: people, acts: acts, budget: budget }, lastPackages: [main.p.id], lastSystem: main.sys.id }, chips: chips };
  }
  /* usage-driven recommendation: understand the usage (YouTube hours, gaming, social) and estimate monthly GB */
  function usageAnswer(S, raw, q, ctx) {
    var prev = (ctx && ctx.usage) || {};
    var act = /(يوتيوب|youtube|نتفليكس|netflix|فيديو|مشاهده|بتفرج|بنتفرج|نتفرج|بيتفرج|اتفرج|افلام|مسلسلات|شاهد|بشاهد|watchit|ستريمنج|بث)/.test(q) ? 'video'
      : /(لعب|جيمينج|جيمنج|gaming|العاب|بلايستيشن|فيفا|بابجي|بينج|متقطعش|(^|\s)لاج(\s|$))/.test(q) ? 'gaming'
      : /(سوشيال|فيسبوك|تيك توك|انستجرام|انستا|واتساب|سناب)/.test(q) ? 'social'
      : /(زووم|اجتماعات|محاضرات|دراسه|كورسات)/.test(q) ? 'calls'
      : /(تحميل|داونلود|تنزيل)/.test(q) ? 'download' : (prev.activity || null);
    if (!act) return null;
    var hours = null;
    var hm = q.match(/(\d+(?:\.\d+)?)\s*(ساعات|ساعه|ساعة)/);
    if (hm) hours = parseFloat(hm[1]);
    else if (/ساعتين/.test(q)) hours = 2;
    else if (/(تلات|ثلاث|٣)\s*ساعات/.test(q)) hours = 3;
    else if (/(اربع|٤)\s*ساعات/.test(q)) hours = 4;
    else if (/(خمس|٥)\s*ساعات/.test(q)) hours = 5;
    else if (/(ست|٦)\s*ساعات/.test(q)) hours = 6;
    else if (/نص ساعه/.test(q)) hours = 0.5;
    else if (/(ساعه|ساعة)(\s|$)/.test(q)) hours = 1;
    if (hours == null) hours = prev.hours || (/(كتير|كثير|يوميا|كل يوم|دايما|طول اليوم)/.test(q) ? 3 : 2);
    var assumed = !hm && !/(ساعتين|ساعات|نص ساعه)/.test(q);
    var rate = act === 'video' ? (/(4k|فور كي|جوده عاليه جدا)/.test(q) ? 7 : /(720|جوده متوسطه)/.test(q) ? 1 : 2)
      : act === 'gaming' ? 0.4 : act === 'social' ? 0.6 : act === 'calls' ? 1.2 : 0;
    var gbGiven = q.match(/(\d+)\s*(جيجا|gb)/);
    var needGB = act === 'download' ? (gbGiven ? +gbGiven[1] : 100) : Math.ceil(hours * rate * 30);
    if (act === 'gaming') needGB = Math.max(needGB, 150); /* game downloads/updates dominate */
    var _qNoWfh2 = q.replace(/شغل من البيت/g, 'شغل');
    var mobile = /(نت موبايل|باقه موبايل|موبايل|شريحه|خطي|بره البيت)/.test(_qNoWfh2) && !/(نت البيت|نت بيت|منزل|ارضي|واي فاي|راوتر)/.test(_qNoWfh2);
    if (/(على الموبايل بس|موبايل بس)/.test(q)) mobile = true;
    var budgetM = q.match(/(?:ميزانيتي|ميزانيه|معايا|حدود|لحد)\s*(\d+)/);
    var budget = budgetM ? +budgetM[1] : (prev.budget || null);
    var pool = allPackages(S).filter(function (x) {
      if (S.isGrandfather(x.p)) return false;
      var pr = S.priceOf(x.p); if (pr == null || pr <= 0) return false;
      if (x.p.category === 'addon' || x.p.category === 'device') return false;
      if (/business|enterprise|شركات/.test(x.sys.id + ' ' + (x.sys.name_en || ''))) return false;
      return mobile ? (x.sys.division === 'Mobile' && x.p.variant !== 'Home') : (x.sys.division === 'FBB' || x.sys.id === 'we-life' || x.sys.id === 'we-onehome');
    }).map(function (x) { return { p: x.p, sys: x.sys, pr: S.priceOf(x.p), quota: S.quotaGB(x.p, mobile ? 'mobile' : undefined) }; })
      .filter(function (x) { return x.quota != null && x.quota > 0; });
    if (budget) pool = pool.filter(function (x) { return x.pr <= budget; });
    var adequate = pool.filter(function (x) { return x.quota >= needGB; }).sort(function (a, b) { return a.pr - b.pr; });
    if (act === 'gaming' && !mobile) { var fast = adequate.filter(function (x) { return (x.p.speed_mbps || 0) >= 70; }); if (fast.length) adequate = fast; }
    var actTxt = act === 'video' ? 'مشاهدة فيديو/يوتيوب' : act === 'gaming' ? 'لعب أونلاين' : act === 'social' ? 'سوشيال ميديا' : act === 'calls' ? 'اجتماعات ومحاضرات أونلاين' : 'تحميلات';
    var h = '📺 حسب استخدامك (' + actTxt + (act === 'download' ? '' : ' ~' + hours + ' ساعات يوميًا' + (act === 'video' ? ' بجودة 1080p تقريبًا' : '')) + ') استهلاكك المتوقع حوالي <b>' + needGB + ' جيجا/شهر</b>' + (assumed && act !== 'download' ? ' (افترضت ' + hours + ' ساعات — عدّلها من الأزرار تحت لو مختلفة)' : '') + '.<br>';
    if (!adequate.length) {
      var biggest = pool.sort(function (a, b) { return b.quota - a.quota; })[0];
      if (!biggest) return null;
      h += 'أكبر سعة متاحة ' + (budget ? 'جوه ميزانيتك ' : '') + 'هي <b>' + esc(biggest.p.name) + '</b> (' + S.quotaLabel(biggest.p) + ' بـ' + money(S, biggest.pr) + '/شهر) — مش هتغطي الـ' + needGB + ' جيجا بالكامل، فقلل الجودة لـ720p أو زوّد الميزانية.';
      return { html: h, ctx: { usage: { activity: act, hours: hours, budget: budget }, lastPackages: [biggest.p.id], lastSystem: biggest.sys.id }, chips: usageChips(act, mobile) };
    }
    var main = adequate[0];
    h += '🏆 الترشيح: <b>' + esc(main.p.name) + '</b> — ' + money(S, main.pr) + '/شهر شامل الضريبة — 📦 ' + S.quotaLabel(main.p, mobile ? 'mobile' : undefined) + (main.p.speed_mbps ? ' — 🚀 ' + main.p.speed_mbps + ' ميجا' : '') + ' — بيغطي احتياجك بهامش أمان (' + Math.round(main.quota / needGB * 100) + '% من الاحتياج).';
    var alt = adequate.filter(function (x) { return x.p.id !== main.p.id && x.quota > main.quota; }).sort(function (a, b) { return a.pr - b.pr; })[0];
    if (alt) h += '<br>🔼 لو الاستخدام هيزيد: <b>' + esc(alt.p.name) + '</b> — ' + money(S, alt.pr) + '/شهر — 📦 ' + S.quotaLabel(alt.p, mobile ? 'mobile' : undefined) + '.';
    if (act === 'video' && !mobile) h += '<br>📺 ملحوظة: باقات WE Life مخصصة أساسًا للي عاوز قنوات تلفزيون (beIN/OSN) مع النت، وفيها سعة Streaming إضافية لليوتيوب/نتفليكس — لو التلفزيون مهم عندك اسألني «قولي باقات WE Life».';
    if (act === 'gaming') h += '<br>🎮 اللعب نفسه استهلاكه قليل، اللي بياكل السعة هو تحميل الألعاب والتحديثات — باقة بسعة كبيرة وسرعة عالية أنسب.';
    if (mobile && main.pr > 1200) h += '<br>💡 بصراحة: استهلاكك ده على الموبايل لوحده غالي — نت البيت (WE Space) هيغطيه بجزء بسيط من السعر، والموبايل خليه للطوارئ بره البيت.';
    h += '<div class="chat-actions"><button class="btn sm" data-detail="' + esc(main.p.id) + '">التفاصيل الكاملة</button><button class="btn secondary sm" data-chat-send="قارن ' + esc(main.p.name) + ' مع بديل">⚖️ قارنها</button></div>';
    return { html: h, ctx: { usage: { activity: act, hours: hours, budget: budget }, lastPackages: [main.p.id], lastSystem: main.sys.id }, chips: usageChips(act, mobile) };
  }
  function usageChips(act, mobile) {
    var chips = [
      { label: 'ساعتين بس يوميًا', send: act === 'video' ? 'بشاهد يوتيوب ساعتين يوميا' : 'استخدامي ساعتين يوميا' },
      { label: '٤ ساعات أو أكتر', send: act === 'video' ? 'بشاهد يوتيوب ٤ ساعات يوميا' : 'استخدامي ٤ ساعات يوميا' }
    ];
    if (!mobile) chips.push({ label: '📱 على الموبايل بس', send: 'على الموبايل بس' });
    chips.push({ label: 'ميزانيتي ٥٠٠ جنيه', send: 'ميزانيتي ٥٠٠ جنيه' });
    return chips;
  }
  function directQuotaBudget(S, raw, q) {
    var gm = q.match(/(\d+)\s*(جيجا|gb|giga)/); if (!gm) return null;
    var bm = q.match(/(?:ميزانيتي|ميزانيه|معايا|حد اقصي|بحد اقصي|تحت|اقل من|بسعر|في حدود|بميزانيه)\s*(\d{2,6})/) || q.match(/(\d{2,6})\s*(جنيه|جم|egp)/);
    if (!bm) return null;
    var needGB = +gm[1], budget = +bm[1];
    var mobile = /(موبايل|شريحه|خطوط)/.test(q) && !/(بيت|منزل|ارضي)/.test(q);
    var pool = allPackages(S).filter(function (x) { if (S.isGrandfather(x.p)) return false;
      var pr = monthlyEqPrice(S, x.p); if (pr == null || pr <= 0) return false;
      if (x.p.category === 'addon' || x.p.category === 'device' || /add-?on/i.test(x.p.name)) return false;
      if (/(extra|addons)/.test(x.sys.id)) return false;
      if (mobile ? x.sys.division !== 'Mobile' : x.sys.division !== 'FBB') return false;
      var qq = monthlyEqQuota(S, x.p); return qq != null && qq >= needGB;
    }).sort(function (a, b) { return monthlyEqPrice(S, a.p) - monthlyEqPrice(S, b.p); });
    if (!pool.length) return { html: 'مفيش باقة ' + (mobile ? 'موبايل' : 'نت بيت') + ' بسعة ' + needGB + ' جيجا أو أكتر في البيانات. قولي «رشحلي باقة» وأمشي معاك خطوة بخطوة.', ctx: {} };
    var within = pool.filter(function (x) { return monthlyEqPrice(S, x.p) <= budget; });
    if (within.length) {
      var head = '🎯 أرخص باقة ' + (mobile ? 'موبايل' : 'نت بيت') + ' بسعة ' + needGB + ' جيجا على الأقل وفي حدود ' + budget + ' جنيه:' + (within[0].p.period === 'annual' ? ' (الأولى سنوية — تعادل ≈' + money(S, monthlyEqPrice(S, within[0].p)) + ' ج/شهر)' : '') + '<br>';
      var lb = listAnswer(S, within.slice(0, 3), head);
      if (lb) { lb.ctx = { lastPackages: [within[0].p.id], lastSystem: within[0].sys.id }; return lb; }
    }
    var inBudget = allPackages(S).filter(function (x) {
      var pr = monthlyEqPrice(S, x.p); if (pr == null || pr <= 0 || pr > budget) return false;
      if (x.p.category === 'addon' || x.p.category === 'device' || /add-?on/i.test(x.p.name)) return false;
      if (/(extra|addons)/.test(x.sys.id)) return false;
      if (mobile ? x.sys.division !== 'Mobile' : x.sys.division !== 'FBB') return false;
      return monthlyEqQuota(S, x.p) != null;
    }).sort(function (a, b) { return monthlyEqQuota(S, b.p) - monthlyEqQuota(S, a.p); });
    var adq = pool[0];
    var h = '⚠️ بصراحة: ميزانية ' + budget + ' جنيه مش هتغطي ' + needGB + ' جيجا بالكامل.';
    if (inBudget.length) h += '<br>أكبر سعة جوه الميزانية: ' + pkgLine(S, inBudget[0]) + ' (' + S.quotaLabel(inBudget[0].p) + (inBudget[0].p.period === 'annual' ? ' سنويًا' : '') + ').';
    h += '<br>أقرب باقة للاحتياج: ' + pkgLine(S, adq) + ' — فوق الميزانية بـ' + money(S, monthlyEqPrice(S, adq.p) - budget) + '. العميل يختار: يزود الميزانية أو يقبل سعة أقل مع باقة إضافية عند الحاجة.';
    return { html: h, ctx: { lastPackages: [adq.p.id], lastSystem: adq.sys.id } };
  }
  var HELP = 'أنا مساعدك الذكي 🤖 اسألني عن أي حاجة في الأنظمة والأسعار، مثال:<br>• «سعر WE Gold 600»<br>• «جولد 890 مع سوبر 400 بكام»<br>• «قارن بين سوبر 200 و250»<br>• «أرخص باقة إنترنت للبيت»<br>• «معايا 300 جنيه عايز نت»<br>• «أوراق نقل ملكية خط»<br>• «كود الاستعلام عن الرصيد»<br>• «فاضلي كام في التارجت»<br>• «رشحلي باقة لعيلة»';

  /* ---------- sales coach ---------- */
  var COACH_KEYS = [
    { id: 'quota-theft', keys: ['بتسرقوا', 'بيسرقوا', 'سرقه الجيجات', 'سرقة الجيجات', 'حراميه', 'حرامية', 'الجيجات بتتسرق', 'بيخصموا جيجات'] },
    { id: 'bill-jump', keys: ['الفاتوره زادت', 'الفاتورة زادت', 'بنود مخفيه', 'بنود مخفية', 'زياده في الفاتوره'] },
    { id: 'quota-runs-out', keys: ['بتخلص بسرعه', 'بتخلص بسرعة', 'الباقه بتخلص', 'الباقة بتخلص', 'النت بيخلص', 'بيخلص بسرعه', 'استهلاك'] },
    { id: 'price-objection', keys: ['غاليه', 'غالية', 'غالي', 'السعر عالي', 'مش مقتنع بالسعر', 'اعتراض السعر'] },
    { id: 'competitor', keys: ['المنافس', 'فودافون', 'اورانج', 'أورانج', 'اورنج', 'أورنج', 'اتصالات', 'الشركه التانيه', 'الشركة التانية', 'ارخص بره', 'أحسن شركه', 'افضل شركه', 'أفضل شركة', 'نقنع العميل'] },
    { id: 'speed-cuts', keys: ['السرعه اقل', 'السرعة أقل', 'سرعتي ضعيفه', 'النت بطيء', 'بيفصل'] },
    { id: 'support-unreachable', keys: ['خدمه العملاء مش بترد', 'خدمة العملاء', 'محدش بيرد', '111', 'مش بيردوا'] },
    { id: 'installation-delay', keys: ['التركيب اتاخر', 'التركيب اتأخر', 'الفني مجاش', 'الفني ما جاش', 'تاخير التركيب'] },
    { id: 'landline-forced', keys: ['لازم خط ارضي', 'ليه خط ارضي', 'مش عايز ارضي', 'نت بس'] },
    { id: 'router-commitment', keys: ['مربوط بالراوتر', 'التزام الراوتر', 'قسط الراوتر', 'مربوط سنه'] },
    { id: 'app-broken', keys: ['التطبيق بيهنج', 'my we', 'التطبيق مش شغال', 'مش عارف اشحن'] },
    { id: 'coverage-5g', keys: ['الشبكه ضعيفه', 'الشبكة ضعيفة', 'مفيش 5g', '5g', 'فايف جي', 'مفيش شبكه', 'التغطيه'] },
    { id: 'router-red-light', keys: ['لمبه حمرا', 'لمبة حمرا', 'los', 'الراوتر بيرستر', 'لمبه الراوتر'] },
    { id: 'cancel-difficulty', keys: ['عايز الغي', 'عايز ألغي', 'عايز يلغي', 'مش عارف الغي', 'مش عارف يلغي', 'يلغي ومش عارف', 'الغاء الخدمه', 'الغاء الاشتراك', 'كود الالغاء'] },
    { id: 'no-unlimited', keys: ['غير محدود', 'انترنت غير محدود', 'unlimited', 'ليه في باقات'] },
    { id: 'ramadan', keys: ['رمضان', 'مسلسلات'] },
    { id: 'upper-egypt', keys: ['الصعيد', 'منسيين', 'القريه', 'القرية', 'اسوان'] },
    { id: 'complaint-service', keys: ['بيقطع', 'بتقطع', 'بتفصل', 'النت وحش', 'السرعه وحشه', 'شكوى', 'بيشتكي'] },
    { id: 'angry-customer', keys: ['عصبي', 'بيزعق', 'غاضب', 'زعلان', 'متعصب', 'بيشتم', 'هدي العميل', 'عميل صعب'] },
    { id: 'elderly-customer', keys: ['كبير في السن', 'عميل كبير', 'حاج كبير', 'مش فاهم النت'] },
    { id: 'family-decision', keys: ['هيسال في البيت', 'هيسأل في البيت', 'قرار الاسره', 'الاسرة', 'العيله'] },
    { id: 'needs-discovery', keys: ['ازاي ابيع', 'إزاي أبيع', 'ابيع ازاي', 'اكتشاف الاحتياج', 'اكتشاف احتياج', 'احتياج العميل', 'اعرف احتياج', 'تشخيص العميل', 'اسئله تشخيص', 'اسال العميل', 'قبل ما ارشح'] },
    { id: 'spin-questions', keys: ['spin', 'اسئله البيع', 'أسئلة البيع', 'اسال ازاي'] },
    { id: 'why-we', keys: ['ليه we', 'ليه وي', 'اشمعنى', 'اقوى شركه', 'أقوى شركة', 'احسن شركه', 'مزايا we', 'مميزات we', 'ليه اختار'] },
    { id: 'closing', keys: ['اقفل البيع', 'إغلاق', 'هيفكر', 'متردد', 'مش عايز يشتري'] },
    { id: 'follow-up', keys: ['متابعه', 'متابعة', 'واتساب العميل', 'بعد البيع'] },
    { id: 'upsell-ethical', keys: ['ترقيه', 'ترقية', 'ابيع اكتر', 'ازود البيع', 'upsell'] },
    { id: 'professional', keys: ['احترافيه', 'احترافية', 'موظف محترف', 'المظهر', 'اتعامل ازاي'] }
  ];
  function coachScenario(S, id) {
    var co = S.coach && S.coach(); if (!co) return null;
    return (co.scenarios || []).find(function (x) { return x.id === id; }) || null;
  }
  function coachMatch(S, q) {
    q = q.replace(/(^|\s)ريد(\s|$)/g, '$1فودافون$2').replace(/\bred\b/gi, 'فودافون').replace(/(يغير نظامه|تغيير النظام|يحول لينا|نحوله لينا)/g, 'ليه we');
    var nq = ' ' + N(q) + ' ';
    for (var i = 0; i < COACH_KEYS.length; i++) {
      for (var j = 0; j < COACH_KEYS[i].keys.length; j++) {
        if (nq.indexOf(N(COACH_KEYS[i].keys[j])) !== -1) return coachScenario(S, COACH_KEYS[i].id);
      }
    }
    if (/(مساعده موظف|مساعدة موظف|تدريب|مواقف بيع|نصايح بيع|نصائح بيع)/.test(nq)) return 'menu';
    return null;
  }
  function coachAnswer(S, sc) {
    if (sc === 'menu') {
      var co = S.coach();
      var h = '🎓 <b>مساعدة موظف المبيعات</b> — اختار موقف وهقولك تعمل إيه بالظبط:<br>';
      h += (co.scenarios || []).map(function (x) { return '<div class="chat-item">' + x.icon + ' <b>' + esc(x.title) + '</b></div>'; }).join('');
      h += '<div class="chat-actions"><button class="btn sm" data-goto="coach">افتح مساعدة موظف المبيعات 🎓</button></div>';
      return { html: h, ctx: {}, chips: [{ label: '😤 عميل عصبي', send: 'عميل عصبي بيزعق أعمل إيه' }, { label: '📦 الباقة بتخلص', send: 'العميل بيشتكي الباقة بتخلص بسرعة' }, { label: '🎭 تدريب تمثيلي', send: '__roleplay' }] };
    }
    var h = sc.icon + ' <b>' + esc(sc.title) + '</b><br><span class="muted">الهدف: ' + esc(sc.goal) + '</span>';
    h += '<div class="chat-item"><b>اعمل كده:</b><br>' + sc.steps.map(function (s, i) { return (i + 1) + '. ' + esc(s); }).join('<br>') + '</div>';
    h += '<div class="chat-item"><b>قول كده:</b><br>' + sc.say.map(function (s) { return esc(s); }).join('<br>') + '</div>';
    h += '<div class="chat-item"><b>تجنب:</b><br>' + sc.avoid.map(function (s) { return '✖ ' + esc(s); }).join('<br>') + '</div>';
    h += '<div class="chat-actions"><button class="btn sm" data-goto="coach">كل المواقف 🎓</button>' +
      (sc.packages && sc.packages.length ? '<button class="btn secondary sm" data-chat-send="رشحلي باقة">رشّح باقة للعميل 🧭</button>' : '') + '</div>';
    h += '<div class="muted small">المصدر: ' + esc(sc.source) + '</div>';
    return { html: h, ctx: {}, chips: [{ label: '🎭 اتدرب على الموقف', send: '__roleplay:' + sc.id }, { label: '🎓 مواقف تانية', send: 'مساعدة موظف المبيعات' }] };
  }

  function answer(S, text, ctx) {
    ctx = ctx || {};
    var q = N(text), raw = String(text || '');
    if (ctx.flow) { var fs = flowStep(S, raw, ctx); if (fs) return fs; }
    /* MNP: porting a number TO WE is a procedure, never a wallet code or a sales objection */
    if (/(نقل الرقم|تحويل الرقم|نقل رقمي|تحويل رقمي|احول رقمي|انقل رقمي|احول خطي|انقل خطي|mnp|بين الشبكات)/.test(q)) {
      var _mnpSys = S.getSystem('mnp'); if (_mnpSys) return systemAnswer(S, _mnpSys);
    }
    /* SIM / eSIM services */
    if (/(esim|اي سيم|شريحه الكترونيه)/.test(q) || (/(شريحه|شريحتي)/.test(q) && /(ضاعت|ضايعه|اتسرقت|استبدال|بدل فاقد|تالفه|جديده)/.test(q))) {
      var _simSys = S.getSystem('mobile-sim-services');
      if (_simSys) {
        var _simAns = systemAnswer(S, _simSys);
        if (/(سعر|بكام|رسوم|تكلفه)/.test(q)) _simAns.html += '<div class="chat-warn">💰 رسوم الشريحة الإلكترونية (eSIM) مش مسجلة عندي في البيانات الحالية — تأكد من الرسوم في الفرع قبل التنفيذ.</div>';
        return _simAns;
      }
    }
    /* router installment: data figure (CPE 1710 cash / 57 installment) beats the commitment-objection scenario */
    if (/(قسط|تقسيط)/.test(q) && /(راوتر|cpe)/.test(q)) {
      var _rpa = procedureAnswer(S, WS.searchAll(S, raw), raw, true);
      if (_rpa) return _rpa;
      var _spSys = S.getSystem('we-space'); if (_spSys) return systemAnswer(S, _spSys);
    }
    var _dataMarker = /(كود|اكواد|اوراق|خطوات|اجراءات|نموذج|استماره|رسوم|شهاده|فحص|تفعيل|سعر|بكام|قائمه|كل الباقات|الغاء الخدمه|اغلاق محفظه|اعاده تفعيل|تقسيط جهاز|تغطيه|طلب خصم)/.test(q) || /(^|\s)(ال)?تعاقد(\s|$)/.test(q) || /(^|\s)قارن(\s|$)|قارن بين|الفرق بين/.test(q);
    var _recSignal = /(نجيب|اجيب|رشح|اقترح|تنصح|اختار|ترشح|نختار)/.test(q) && /(مراتي|ابني|بنتي|عيله|عائله|اشخاص|افراد|مسلسلات|العاب|يوتيوب|مذاكر|بتفرج|بيحمل|بنستخدم|البيت|اطفال|والدتي)/.test(q);
    var _cm = (_dataMarker || _recSignal) ? null : coachMatch(S, q);
    if (_cm) {
      var _ca = coachAnswer(S, _cm);
      /* live-info questions (current offers/news/competitor prices) also get a web-search layer appended */
      if (/(احدث|عروض|اخبار|جديد|اسعار فودافون|اسعار اورانج|اسعار اتصالات|سعر فودافون|عرض فودافون|عرض اورانج)/.test(q)) { _ca.llm = true; _ca.webAppend = true; }
      return _ca;
    }
    var _ei = earlyIntents(S, raw, q, ctx); if (_ei) return _ei;
    if (/^(السلام|سلام|اهلا|هلا|مرحبا|صباح|مساء|hi|hello)/.test(q)) return { html: 'أهلًا بيك 👋 أنا المساعد الذكي. ' + HELP, ctx: ctx };
    if (/(grandfather|جراند فاذر|الجراند|الباقات القديم|الانظمه القديم|باقات الجد|الانظمه الموقوف|الباقات الموقوف)/.test(q)) {
      var _gfNamed = findSystem(S, raw);
      var _gfDistinct = _gfNamed && (_gfNamed.sys.availability === 'grandfather' || _gfNamed.sys.availability === 'check') && WS.tokens(N((_gfNamed.sys.name_en || '') + ' ' + String(_gfNamed.sys.name_ar || '').split('—')[0])).some(function (t) { return t.length >= 3 && q.indexOf(t) !== -1 && ['موبايل', 'باقه', 'انترنت', 'نت', 'ارضي', 'نظام', 'we'].indexOf(t) === -1; });
      if (!_gfDistinct) return grandfatherAnswer(S);
    }
    if (/(احول|حوّل|حول|انقل|نقل|اشترك|اشتراك|ابيع|بيع|رشح|اقترح)/.test(q) && !/(كود|اكواد|اجراء|اوراق|خطوات|الغاء|تجديد|استفسار|معرفه)/.test(q)) {
      var _gfSys = S.getSystems(false).filter(function (s) { return s.availability === 'grandfather'; }).filter(function (s) { return q.indexOf(N(s.name_ar)) !== -1 || q.indexOf(N(s.name_en || '')) !== -1 || (s.id === 'indigo-open' && /انديجو|indigo/.test(q)) || (s.id === 'tazbeet-old' && /تظبيط القديم/.test(q)) || (s.id === 'old-kix' && /كيكس القديم/.test(q)) || (s.id === 'telephonet' && /تليفونت/.test(q)) || (s.id === 'ahlawy' && /اهلاوي/.test(q)); })[0];
      if (_gfSys) {
        var _suc = _gfSys.successor ? S.getSystem(_gfSys.successor) : null;
        return { html: '🕰️ نظام <b>' + esc(_gfSys.name_ar) + '</b> من باقات Grandfather الموقوفة — <b>مش متاح للبيع للعملاء الجدد ولا للتحويل إليه للعملاء الحاليين</b>، فمش هينفع نعرضه على العميل.' + (_suc ? '<br>البديل الحالي اللي تقدر تبيعه: <b>' + esc(_suc.name_ar) + '</b> — اسألني «قولي باقات ' + esc(_suc.name_ar) + '» وأعرضهالك بالأسعار.' : ''), ctx: { lastSystem: _suc ? _suc.id : null } };
      }
    }
    if (q.length <= 24 && /(شكرا|تسلم|تمام كده|خلاص كده)/.test(q) && !/(كود|سعر|باقه|اوراق)/.test(q)) return { html: 'العفو يا عمرو 🙏 لو احتجت أي سعر أو مقارنة أنا موجود.', ctx: ctx };
    if (/(تقدر تعمل|بتعمل ايه|مساعده|help|ازاي استخدمك)/.test(q)) return { html: HELP, ctx: ctx };
    if (/(فودافون|اورنج|اورانج|اتصالات|الشركه التانيه|الشركة التانية)/.test(q) || /(^|\s)و?ريد(?=[\s؟?.,،]|$)/.test(q)) {
      if (/(فرق|قارن|مقارنه|احسن|افضل|ارخص|ليه)/.test(q)) {
        var _comp = coachScenario(S, 'competitor');
        if (_comp) return coachAnswer(S, _comp);
      }
      /* competitor package price: never answer with a WE package price */
      if (/(سعر|بكام|باقه|باقات)/.test(q) && !/(جولد|نيترو|سبيس|لايف|وان هوم|ون هوم|سوبر|اير|ميكس|كيكس|كلوب|تظبيط|ارضي|سونيك|gold|nitro|space|life|super|onehome|air|mix|kix|club|sonic|(^|\s)we(\s|$))/.test(q)) {
        var _comp2 = coachScenario(S, 'competitor');
        if (_comp2) { var _ca2 = coachAnswer(S, _comp2); _ca2.llm = true; _ca2.webAppend = true; return _ca2; }
      }
    }
    if (ctx.preset) { var _ps = scenarioAnswer(S, raw, q, ctx); if (_ps) return _ps; }
    var _bareRec = /(عايز|عاوز|محتاج|رشح|اقترح|تنصح|اجيب ايه|نجيب ايه)/.test(q) && /(نت|انترنت|بيت|موبايل|منزل)/.test(q) && !/(\d|يوتيوب|نتفليكس|لعب|العاب|مذاكر|سوشيال|فيسبوك|تحميل|شغل|مسلسلات|افلام|فيديو|اشخاص|افراد|عيله|شخصين|لوحدي|والدتي|اطفال|ميزانيه|ميزانيتي|ساعه|ساعات|جيجا|ارضي|بيستهلك|استهلاك)/.test(q) && !(ctx.scenario || ctx.usage);
    if (_bareRec) return { html: 'تمام، عشان أرشحلك الباقة الصح من غير ما أخمّن: استهلاك العميل تقريبًا عامل إزاي؟ اختار الأقرب أو قولي عدد الأفراد ونوع الاستخدام والميزانية.', ctx: ctx, chips: [{ label: '🎬 فيديو يومي (شخص واحد)', send: 'أنا لوحدي بفتح يوتيوب ساعتين كل يوم' }, { label: '👨‍👩‍👧 عيلة بتستخدم النت', send: 'احنا اربع اشخاص بنتفرج على مسلسلات وبنذاكر' }, { label: '🎮 ألعاب وتحميل تقيل', send: 'أنا بلعب ألعاب وبحمل كتير' }, { label: '📱 سوشيال وتصفح خفيف', send: 'والدتي بتستخدم سوشيال وتصفح خفيف' }] };
    if (/(رشح|اقترح|انصح|عايز باقه|عاوز باقه|محتاج باقه|انسب باقه|اختارلي|اختار لي|ساعدني اختار|تنصحني|ايه المناسب|انهي افضل|اجيب ايه|اجيب اي|اختار ايه|اعمل ايه|نجيب ايه|نجيب اي)/.test(q) || (/(اشخاص|افراد|عيله|عيلت|عائله|بنذاكر|والدتي|اطفال|لوحدي|شخصين|ابني|بنتي|ولادي|اولادي|عيالي|البيت كله)/.test(q)) || /(عنده خط ارضي|عندي خط ارضي|معاه خط ارضي|خط ارضي شغال)/.test(q) || (/(يوتيوب|youtube|نتفليكس|فيديو|مشاهده|بتفرج|بنتفرج|لعب|جيمينج|جيمنج|بينج|متقطعش|سوشيال|تحميل|زووم|مذاكر|بذاكر|دراس|محاضرات|شغل من البيت|اجتماعات|ريموت)/.test(q) && /(كتير|يوميا|كل يوم|طول اليوم|ساعات|ساعتين|عاوز|عايز|محتاج|افضل|انهي|ترشح|رشح|احنا|بنذاكر|بذاكر|بنستخدم|بتستخدم|بيستخدم|بستخدم|استخدامي|بشتغل|بشاهد|بتفرج|بنتفرج|بلعب|بحمل|بفتح|طالب|بس)/.test(q)) || ((ctx.usage || ctx.scenario) && /(ساعات|ساعتين|موبايل بس|ميزانيتي|اشخاص|نت بيت|اوفر|أوفر|ارخص|توفير)/.test(q)) || /(بيستهلك|استهلاك كتير|عايز يوفر|عاوز يوفر|يوفر|توفير)/.test(q)) {
      var _sc = scenarioAnswer(S, raw, q, ctx);
      if (_sc) return _sc;
      var _ua = usageAnswer(S, raw, q, ctx);
      if (_ua) return _ua;
      var _dq = directQuotaBudget(S, raw, q);
      if (_dq) return _dq;
      /* explicit budget/quota requests fall through to the budget oracles below instead of the wizard */
      var _intR = WS.parseIntent(raw);
      if (!_intR.budget && !/(\d+)\s*(جيجا|gb)/.test(q) && !/(ميزانيتي|ميزانيه)/.test(q)) return flowStart();
    }
    /* list-packages intent: «قولي كل باقة وسعرها» / «باقات النت الموبايل» / «باقات X وأسعارها» */
    var _explicitList = /(كل الباقات|الباقات كلها|ايه هي الباقات|ايه الباقات|قولي الباقات|قولي كل|كل باقه|اسعار الباقات|اذكر الباقات|قايمه الباقات|قائمة الباقات|باقات[^.]{0,30}(واسعارها|باسعارها|واسعار)|باقات النت|باقات الانترنت)/.test(q) && !/(كود|اكواد|اوراق|خطوات|رسوم|اجراءات|مستندات)/.test(q);
    var _listSys = resolveSystemForList(S, raw, q, ctx);
    if (_explicitList || (/(باقات|اسعار)/.test(q) && _listSys && !/(كود|اكواد|اوراق|خطوات|رسوم|اجراءات|مستندات)/.test(q) && !(findPackages(S, raw, 1)[0] && findPackages(S, raw, 1)[0].score >= 14 && /\d/.test(q)))) {
      if (_listSys) {
        var _intro = '';
        if (_listSys.id === 'nitro') _intro = 'دي باقات إنترنت الموبايل الشهرية (بيانات فقط). وفيه كمان نظام Nitro X للسوشيال والداتا — قولي «باقات نيترو إكس» لو عايزها.';
        return listSystemPackages(S, _listSys, _intro);
      }
      return { html: 'باقات أنهي نظام؟ اختار أو اكتب اسم النظام:', ctx: ctx, chips: [{ label: '📱 نت الموبايل (Nitro)', send: 'قولي كل باقات النت الموبايل وأسعارها' }, { label: '🌐 نت البيت (Space)', send: 'قولي كل باقات نت البيت وأسعارها' }, { label: '⭐ WE Gold', send: 'قولي كل باقات جولد وأسعارها' }, { label: '🏠 OneHome', send: 'قولي كل باقات وان هوم وأسعارها' }] };
    }
    /* explain a system/category -> structured answer with its packages (exact numbers, no prose guessing) */
    var _fsStrong = (function () { var _f = findSystem(S, raw); return _f && _f.score >= 20; })();
    if (/(اشرح|كلمني عن|ايه هو|ايه هي|معلومات عن|عرفني)/.test(q) && _listSys && (!/(كود|اكواد|اوراق|خطوات|رسوم|اجراءات)/.test(q) || _fsStrong)) {
      return listSystemPackages(S, _listSys, esc((_listSys.description || '').slice(0, 300)));
    }
    if (_fsStrong && _listSys && !/(سعر|اسعار|بكام|كود|اكواد|قارن|الفرق|ارخص|اكبر|مقارنه|اوراق|خطوات|اجراءات|نموذج|رسوم|وثيقه|اقرار|فحص|قائمه|طلبات|طلب|ترقيه|تعاقد|اشتراك|تقسيط|قسط|عرض|فاتوره|دفعه|هيدفع|تكلفه|اول|سع |سوبر|super|موظف|تامين|تأمين|خصم|مبلغ|تغطيه|الغي|الغاء|ازاي|انقل|نقل|تغيير|عايز|عاوز|محتاج|رشح|اقترح)/.test(q) && (WS.tokens(raw).length <= 5 || /(ايه|عن|معلومات|كلمني|اشرح|عرفني)/.test(q))) {
      return listSystemPackages(S, _listSys, esc((_listSys.description || '').slice(0, 300)));
    }
    if (/(نصيح|تنصحني|رايك|ازاي اختار)/.test(q) || /(^|\s)(ليه|اشرح)(\s|$|لي|لنا)/.test(q)) {
      if (/(يوتيوب|فيديو|نتفليكس|مسلسلات|عيال|اسره|عيله|بيت|منزل)/.test(q) && root.WEAdvisor) {
        var _adv = root.WEAdvisor.recommend(S, { need: 'home', users: 4, profileId: 'video', budget: 3000, hasLandline: 'yes', tech: 'vdsl', billing: 'any', calls: 'mid', familyLines: 1, gaming: false, tv: false, intl: false });
        var _items = [_adv.top].concat(_adv.alternatives || []).filter(Boolean).slice(0, 3).map(function (x) { return { p: x.p, sys: x.system }; });
        var _base = listAnswer(S, _items, 'أنسب باقات بيت لاستخدام فيديو عائلي:<br>');
        return { llm: true, html: _base ? _base.html : 'هجاوبك من بيانات الأنظمة على طول…', ctx: ctx };
      }
      var ex = WS.searchAll(S, raw);
      var base = (ex.packages.length && (ex.packages[0].score || 0) >= 8) ? listAnswer(S, ex.packages.slice(0, 3).map(function (r) { return { p: r.item, sys: r.system }; }), 'أقرب باقات لسؤالك:<br>') : null;
      return { llm: true, weak: true, html: base ? base.html : 'المعلومة دي مش موجودة عندي في المصادر المتاحة حاليًا، ومش هقدر أأكدها لك.<br>' + HELP, ctx: ctx };
    }
    if (/(تارجت|فاضلي|حققت|مبيعاتي|وصلت لكام)/.test(q)) return targetAnswer(S);
    if (/(جولد|gold)/.test(q) && !/(قارن|الفرق|مقارنه)/.test(q)) { var gm = goldMatrixAnswer(S, raw); if (gm && /(سوبر|super|موظف)/.test(q) && !/(ستاندالون|ستاندر|ستاندرد|standalone)/.test(q)) return gm; }
    var inst = /(اوراق|خطوات|اجراءات|نموذج)/.test(q) ? null : (q.match(/(?:قسط|تقسيط).*?(\d{3,6}).*?(\d{1,2})\s*(?:شهر|شهور)/) || q.match(/(\d{3,6}).*?(?:قسط|تقسيط).*?(\d{1,2})/) || q.match(/(\d{3,6})\s*(?:ج|جنيه)?\s*علي\s*(\d{1,2})\s*(?:شهر|شهور)/));
    if (inst) {
      var amt = +inst[1], mo = +inst[2];
      return { html: '🧮 تقسيط ' + money(S, amt) + ' على ' + mo + ' شهر = <b>' + money(S, Math.round(amt / mo * 100) / 100) + '/شهر</b> (حساب بدون فوائد — شروط التقسيط الفعلية والمقدم تُؤكد من الفرع حسب نظام الباقة).', ctx: ctx };
    }
    var intent = WS.parseIntent(raw);
    var res = WS.searchAll(S, raw);
    var found = findPackages(S, raw, 5);
    // follow-ups using context
    if (/(الارخص|ارخص واحده|اوفر)/.test(q) && ctx.lastSystem && (!found.length || /(نفس النظام|فيه|فيها)/.test(q))) {
      var sys0 = S.getSystem(ctx.lastSystem);
      if (sys0) {
        var cheap = S.visiblePackages(sys0).map(function (p) { return { p: p, sys: sys0 }; }).filter(function (x) { return S.priceOf(x.p) != null; })
          .sort(function (a, b) { return S.priceOf(a.p) - S.priceOf(b.p); }).slice(0, 3);
        var la = listAnswer(S, cheap, 'أرخص باقات ' + esc(sys0.name_ar) + ':<br>'); if (la) return la;
      }
    }
    if (/(تفاصيل|تفاصيلها|كلمني عنها)/.test(q) && ctx.lastPackages && ctx.lastPackages.length) {
      var lp = S.getPackage(ctx.lastPackages[0]);
      if (lp) { var lsys = S.systemOfPackage(lp.id); if (lsys) return priceAnswer(S, { p: lp, sys: lsys }); }
    }
    // compare
    if (intent.type === 'compare' || /(الفرق بين|قارن|مقارنه)/.test(q) || /\b(vs|versus|compare)\b/i.test(raw) || (/(انهي|ايهما)/.test(q) && /(احسن|افضل|ارخص|ولا)/.test(q))) {
      var cand = found.filter(function (x) { return x.score >= 8; });
      /* «قارن X مع بديل» / «قارنها مع بديل»: compare against the nearest same-system alternative */
      if (/بديل/.test(q)) {
        var _baseX = (cand.length && cand[0].score >= 10) ? cand[0] : null;
        if (!_baseX && ctx.lastPackages && ctx.lastPackages.length) { var _bp = S.getPackage(ctx.lastPackages[0]); var _bs = _bp && S.systemOfPackage(_bp.id); if (_bp && _bs) _baseX = { p: _bp, sys: _bs }; }
        if (_baseX) {
          var _bpPr = S.priceOf(_baseX.p);
          var _altPool = S.visiblePackages(_baseX.sys).filter(function (p) { return p.id !== _baseX.p.id && S.priceOf(p) != null && S.priceOf(p) > 0 && p.category !== 'addon' && p.category !== 'device' && !/add-?on/i.test(p.name) && (S.isGrandfather(_baseX.p) || !S.isGrandfather(p)); });
          if (_baseX.p.period !== 'annual') _altPool = _altPool.filter(function (p) { return p.period !== 'annual'; });
          if (_baseX.p.variant) { var _sameVar = _altPool.filter(function (p) { return p.variant === _baseX.p.variant; }); if (_sameVar.length) _altPool = _sameVar; }
          _altPool.sort(function (a, b) { var da = S.priceOf(a) - _bpPr, db = S.priceOf(b) - _bpPr; return (da > 0 ? da : 1e9 - da) - (db > 0 ? db : 1e9 - db); });
          if (_altPool.length) return compareAnswer(S, _baseX, { p: _altPool[0], sys: _baseX.sys });
        }
      }
      if (ctx.lastPackages && ctx.lastPackages.length && /(قارنها|قارنه|قارنهم|قارن دي)/.test(q)) {
        var _cp = S.getPackage(ctx.lastPackages[0]);
        if (_cp && cand.length) {
          var _cs = S.systemOfPackage(_cp.id);
          var _wantVar = /ستاندر|standalone/.test(q) ? 'standalone' : (/(هوم|home)/.test(q) && !/وان هوم|onehome/.test(q) ? 'home' : null);
          var _b = (_wantVar ? cand.filter(function (x) { return x.p.id !== _cp.id && (x.p.variant || '').toLowerCase() === _wantVar; })[0] : null) || cand.filter(function (x) { return x.p.id !== _cp.id && x.p.variant && _cp.variant && x.p.variant === _cp.variant; })[0] || cand.filter(function (x) { return x.p.id !== _cp.id; })[0];
          if (_cs && _b) return compareAnswer(S, { p: _cp, sys: _cs }, _b);
        }
      }
      var _splitCmp = (function () {
        var body = raw.replace(/^(قارن بين|قارن|الفرق بين|مقارنه بين|مقارنة بين|انهي احسن|انهي ارخص|انهي افضل|ايهما افضل|ايهما احسن)\s*/i, '');
        var best = null;
        function sidePkg(txtSide, other) {
          /* a bare tier number inherits the other side's system («سوبر 200 و250») */
          if (other && /^\d+$/.test(txtSide.trim())) {
            var num = txtSide.trim();
            var pool = S.visiblePackages(other.sys).filter(function (p) {
              if (p.id === other.p.id || S.priceOf(p) == null) return false;
              return WS.tokens(p.name).some(function (nt) { var mm = nt.match(/^\d+/); return mm && mm[0] === num; });
            });
            if (pool.length) {
              var oToks = WS.tokens(other.p.name).filter(function (t) { return !/^\d/.test(t); });
              pool.sort(function (a, b) {
                function sh(p) { return WS.tokens(p.name).filter(function (t) { return oToks.indexOf(t) !== -1; }).length; }
                return sh(b) - sh(a) || S.priceOf(a) - S.priceOf(b);
              });
              return { p: pool[0], sys: other.sys, score: 20 };
            }
          }
          var cands = findPackages(S, txtSide, 8).filter(function (x) { return x.score >= 8; });
          if (!cands.length) return null;
          if (other) {
            var sameSys = cands.filter(function (x) { return x.sys.id === other.sys.id && x.p.id !== other.p.id && x.score >= cands[0].score - 3; })[0];
            if (sameSys) return sameSys;
          }
          return cands[0];
        }
        function tryPair(L, R) {
          var ls = findSystem(S, L), rs = findSystem(S, R);
          /* system-vs-system («الفرق بين الاير والسبيس»): compare each system's cheapest current package */
          if (ls && rs && ls.sys.id !== rs.sys.id && ls.score >= 20 && rs.score >= 20 && !/\d/.test(L) && !/\d/.test(R)) {
            function rep(sys) {
              var pk = S.visiblePackages(sys).filter(function (p) { return S.priceOf(p) != null && S.priceOf(p) > 0 && p.category !== 'addon' && p.category !== 'device' && !/add-?on/i.test(p.name); })
                .sort(function (a, b) { return S.priceOf(a) - S.priceOf(b); })[0];
              return pk ? { p: pk, sys: sys, score: 20 } : null;
            }
            var ra = rep(ls.sys), rbb = rep(rs.sys);
            if (ra && rbb && ra.p.id !== rbb.p.id && !best) { best = { a: ra, b: rbb, mn: 10 }; return; }
          }
          var la = sidePkg(L, null), rb = sidePkg(R, la);
          if (la && rb && la.p.id !== rb.p.id) {
            var mn = Math.min(la.score, rb.score);
            if (!best || mn > best.mn) best = { a: la, b: rb, mn: mn };
            return;
          }
          if (ls && rs && ls.sys.id !== rs.sys.id && ls.score >= 12 && rs.score >= 12) {
            function rep2(sys) {
              var pk = S.visiblePackages(sys).filter(function (p) { return S.priceOf(p) != null && S.priceOf(p) > 0 && p.category !== 'addon' && p.category !== 'device' && !/add-?on/i.test(p.name); })
                .sort(function (a, b) { return S.priceOf(a) - S.priceOf(b); })[0];
              return pk ? { p: pk, sys: sys, score: 20 } : null;
            }
            var ra2 = rep2(ls.sys), rb2 = rep2(rs.sys);
            if (ra2 && rb2 && ra2.p.id !== rb2.p.id && !best) best = { a: ra2, b: rb2, mn: 10 };
          }
        }
        var parts = body.split(/\s+(?:مع|vs|ضد|ولا)\s+/i);
        if (parts.length >= 2) {
          for (var i = 1; i < parts.length; i++) tryPair(parts.slice(0, i).join(' مع '), parts.slice(i).join(' مع '));
        }
        if (!best) {
          var wpos = [];
          for (var k = 1; k < body.length; k++) { if (body[k] === 'و' && /[\s)]/.test(body[k - 1])) wpos.push(k); }
          for (var w = wpos.length - 1; w >= 0 && !best; w--) {
            var L2 = body.slice(0, wpos[w]).trim(), R2 = body.slice(wpos[w] + 1).trim();
            if (!L2 || !R2) continue;
            tryPair(L2, R2);
          }
        }
        return best;
      })();
      if (_splitCmp) return compareAnswer(S, _splitCmp.a, _splitCmp.b);
      if (cand.length >= 2) return compareAnswer(S, cand[0], cand[1]);
      if (cand.length === 1 && ctx.lastPackages && ctx.lastPackages.length) {
        var prev = S.getPackage(ctx.lastPackages[0]);
        if (prev && prev.id !== cand[0].p.id) { var ps = S.systemOfPackage(prev.id); if (ps) return compareAnswer(S, { p: prev, sys: ps }, cand[0]); }
      }
      if (res.direct && res.direct.type === 'compare' && res.direct.items.length === 2) {
        return compareAnswer(S, { p: res.direct.items[0].item, sys: res.direct.items[0].system }, { p: res.direct.items[1].item, sys: res.direct.items[1].system });
      }
    }
    /* explicit quota+budget asks get the budget oracle, never a same-number package price */
    var _dqEarly = directQuotaBudget(S, raw, q);
    if (_dqEarly) return _dqEarly;
    // price / first payment (cheapest/biggest/fastest intents win over the bare word «سعر»)
    if ((intent.type === 'price' || /(بكام|سعر|اول فاتوره|هيدفع|تكلفه)/.test(q)) && intent.type !== 'cheapest' && intent.type !== 'biggest' && intent.type !== 'fastest') {
      if (ctx.lastPackages && ctx.lastPackages.length && /(اول فاتوره|الفاتوره الاولى|اول دفعه|سعرها|سعرهم|هيدفع كام اول)/.test(q) && !(found.length && found[0].score >= 14)) {
        var _clp = S.getPackage(ctx.lastPackages[0]); var _cls = _clp && S.systemOfPackage(_clp.id);
        if (_clp && _cls) return priceAnswer(S, { p: _clp, sys: _cls });
      }
      function _baseName(nm) { return N(nm).replace(/\s+(cl|open)$/, ''); }
      var _twin = found.length && found[0].score >= 8 ? found.filter(function (x) { return x.p.id !== found[0].p.id && _baseName(x.p.name) === _baseName(found[0].p.name) && x.sys.id !== found[0].sys.id; })[0] : null;
      if (_twin) {
        var bothSys = 'الباقة دي موجودة في نظامين:<br>' +
          '<div class="chat-item">' + pkgLine(S, found[0]) + '</div><div class="chat-item">' + pkgLine(S, _twin) + '</div>' + conflictHtml(found[0].p) + gfHtml(S, found[0].p) + gfHtml(S, _twin.p) +
          '<div class="chat-actions"><button class="btn sm" data-detail="' + esc(found[0].p.id) + '">' + esc(found[0].sys.name_ar) + '</button><button class="btn secondary sm" data-detail="' + esc(_twin.p.id) + '">' + esc(_twin.sys.name_ar) + '</button></div>';
        return { html: bothSys, ctx: { lastPackages: [found[0].p.id, _twin.p.id], lastSystem: found[0].sys.id } };
      }
      var _namedVariant = /(ستاندالون|ستاندر|standalone)/i.test(raw) ? 'Standalone' : /(هوم|home)/i.test(raw) ? 'Home' : null;
      if (_namedVariant && found.length && found[0].p.variant && found[0].p.variant !== _namedVariant) {
        var _vHit = found.filter(function (x) { return x.p.variant === _namedVariant && x.sys.id === found[0].sys.id && found[0].score - x.score <= 2; })[0];
        if (_vHit) return priceAnswerFlagged(S, _vHit, raw);
      }
      if (!_namedVariant && found.length >= 2 && found[0].score >= 8 && found[0].sys.id === found[1].sys.id && found[0].score - found[1].score <= 2 && found[0].p.variant && found[1].p.variant && found[0].p.variant !== found[1].p.variant) {
        var both = 'الباقة دي موجودة بشكلين في ' + esc(found[0].sys.name_ar) + ':<br>' +
          '<div class="chat-item">' + pkgLine(S, found[0]) + '</div><div class="chat-item">' + pkgLine(S, found[1]) + '</div>' +
          conflictHtml(found[0].p) + conflictHtml(found[1].p) +
          '<div class="chat-actions"><button class="btn sm" data-detail="' + esc(found[0].p.id) + '">' + esc(found[0].p.name) + '</button><button class="btn secondary sm" data-detail="' + esc(found[1].p.id) + '">' + esc(found[1].p.name) + '</button></div>';
        return { html: both, ctx: { lastPackages: [found[0].p.id, found[1].p.id], lastSystem: found[0].sys.id } };
      }
      if (ctx.lastPackages && ctx.lastPackages.length && /(اول فاتوره|الفاتوره الاولى|اول دفعه|سعرها|سعرهم|هيدفع كام اول)/.test(q)) {
        var _specT = WS.tokens(raw).filter(function (t) { return ['اول', 'فاتوره', 'كام', 'سعرها', 'واول', 'الفاتوره', 'الاولى', 'دفعه', 'هيدفع', 'سعر'].indexOf(t) === -1; });
        var _namedOther = found.length && found[0].p.id !== ctx.lastPackages[0] && (_specT.some(function (t) { var nt = N(t); return WS.tokens(found[0].p.name).indexOf(nt) !== -1 || N(found[0].p.name).indexOf(nt) !== -1; }) || (found[0].score >= 14 && found[0].sys.id !== (ctx.lastSystem || '')));
        if (!_namedOther) {
          var _cfp = S.getPackage(ctx.lastPackages[0]); var _cfs = _cfp && S.systemOfPackage(_cfp.id);
          if (_cfp && _cfs) return priceAnswer(S, { p: _cfp, sys: _cfs });
        }
      }
      if (/(اعتراض|غالي|بيقول|زعلان|متضايق)/.test(q)) { var _cm2 = coachMatch(S, q); if (_cm2) return coachAnswer(S, _cm2); }
      var _stop = { 'باقه': 1, 'سعر': 1, 'مش': 1, 'موجوده': 1, 'عايز': 1, 'ايه': 1, 'كام': 1, 'بكام': 1, 'هي': 1, 'في': 1, 'من': 1 };
      var _distinct = WS.tokens(raw).filter(function (t) { return !_stop[t] && t.length >= 2; });
      /* a real package match needs a non-numeric name token (glued/ال-prefixed/Arabic-alias forms count); a bare number alone never prices a package */
      var _distinctExp = tokVariants(_distinct);
      var _hasDistinct = found.length && _distinctExp.some(function (t) { return !/^\d+$/.test(t) && (WS.tokens(found[0].p.name).indexOf(t) !== -1 || N(found[0].p.name).indexOf(t) !== -1 || WS.tokens(found[0].sys.name_ar + ' ' + (found[0].sys.name_en || '')).indexOf(t) !== -1); });
      /* quota-aware guard: a GB question must never price the foreigners-only Mobile Egypt pack by its name digit */
      if (found.length && found[0].sys.id === 'mobile-egypt' && !/(اجانب|اجنبي|foreign|mobile egypt|موبايل مصر)/.test(q) && /(\d{2,4})\s*(جيجا|gb)/.test(q)) { var _mq = mobileQuotaAnswer(S, raw, q); if (_mq) return _mq; }
      if (found.length && found[0].score >= 8 && _hasDistinct) { var _th = tierHonesty(S, raw, found); if (_th) return _th; return priceAnswerFlagged(S, found[0], raw); }
      /* «سعر جولد» / «سعر الارضي» (system named, no tier): list the system's prices instead of not-found */
      if (!_hasDistinct && _listSys && !/\d/.test(q)) return listSystemPackages(S, _listSys);
      if (found.length && found[0].score >= 8 && !_hasDistinct && _distinct.length) {
        return { html: 'مش لاقي باقة بالاسم ده في بيانات الأنظمة — اتأكد من الاسم أو قولي النظام (جولد، سبيس، لايف، نيترو…) وأنا أجيبلك أسعارها كلها.', ctx: ctx, chips: [{ label: '📱 باقات النت الموبايل', send: 'قولي كل باقات النت الموبايل وأسعارها' }, { label: '🌐 باقات نت البيت', send: 'قولي كل باقات نت البيت وأسعارها' }, { label: '⭐ باقات جولد', send: 'قولي كل باقات جولد وأسعارها' }] };
      }
      if (ctx.lastPackages && ctx.lastPackages.length && /(سعرها|سعرهم|بكام|كام سعر)/.test(q) && !found.length) {
        var _lp = S.getPackage(ctx.lastPackages[0]); var _ls = _lp && S.systemOfPackage(_lp.id);
        if (_lp && _ls) return priceAnswer(S, { p: _lp, sys: _ls });
      }
      if (ctx.lastSystem && /(سعرها|سعرهم|اسعارها|بكام)/.test(q)) {
        var _cs = S.getSystem(ctx.lastSystem); if (_cs) return listSystemPackages(S, _cs);
      }
      if (_distinct.length && !_hasDistinct) {
        if (_listSys && !/\d/.test(q)) return listSystemPackages(S, _listSys);
        return { html: 'مش لاقي باقة بالاسم ده في بيانات الأنظمة — اتأكد من الاسم أو قولي النظام (جولد، سبيس، لايف، نيترو…) وأنا أجيبلك أسعارها كلها.', ctx: ctx, chips: [{ label: '📱 باقات النت الموبايل', send: 'قولي كل باقات النت الموبايل وأسعارها' }, { label: '🌐 باقات نت البيت', send: 'قولي كل باقات نت البيت وأسعارها' }, { label: '⭐ باقات جولد', send: 'قولي كل باقات جولد وأسعارها' }] };
      }
      if (found.length) { var _th3 = tierHonesty(S, raw, found); if (_th3) return _th3; }
      if (res.direct && res.direct.type === 'packages' && res.direct.items.length) return priceAnswer(S, { p: res.direct.items[0].item, sys: res.direct.items[0].system });
      var _alt = found.length >= 2 && found[0].score >= 14 ? found.slice(1).filter(function (x) { return x.sys.id !== found[0].sys.id && x.score >= found[0].score - 2; })[0] : null;
      if (_alt) {
        var _both = 'قصدك أنهي واحدة؟ دول أقرب اتنين:<br><div class="chat-item">' + pkgLine(S, found[0]) + '</div><div class="chat-item">' + pkgLine(S, _alt) + '</div>' +
          gfHtml(S, found[0].p) + gfHtml(S, _alt.p) + '<div class="chat-actions"><button class="btn sm" data-detail="' + esc(found[0].p.id) + '">' + esc(found[0].p.name) + '</button><button class="btn secondary sm" data-detail="' + esc(_alt.p.id) + '">' + esc(_alt.p.name) + '</button></div>';
        return { html: _both, ctx: { lastPackages: [found[0].p.id, _alt.p.id], lastSystem: found[0].sys.id } };
      }
      if (found.length) { var _th2 = tierHonesty(S, raw, found); if (_th2) return _th2; return priceAnswerFlagged(S, found[0], raw); }
    }
    // procedure / docs / fees (before code when procedure markers are explicit)
    if (intent.type === 'procedure' || (intent.type !== 'code' && (/(اوراق|مستندات|خطوات|رسوم|اجراءات|نموذج|استماره|شهاده|ازاي|الغي|الغاء|فحص|تغطيه|طلب|اعاده تفعيل)/.test(q) || /(^|\s)(ال)?تعاقد(\s|$)/.test(q)))) {
      var _procStrong = !(/(اوراق|خطوات|مستندات|اجراءات|نموذج|رسوم|شهاده|نقل|الغاء|الغي|استبدال|فحص|طلب|تفعيل|تغيير|انهاء|إنهاء)/.test(q) || /(^|\s)(ال)?تعاقد(\s|$)/.test(q));
      var pa = procedureAnswer(S, res, raw, _procStrong); if (pa) return pa;
    }
    // code (a strong procedure title match wins over subscription codes, e.g. «ازاي اشترك في باقة الطفل»)
    if (intent.type === 'code' || /(كود|اكواد|اشحن|شحن رصيد|اشترك)/.test(q)) {
      if (/(ازاي|خطوات|اوراق)/.test(q)) { var pa2 = procedureAnswer(S, res, raw, true); if (pa2) return pa2; }
      var ca = codeAnswer(S, res, raw); if (ca) return ca;
    }
    // cheapest / biggest / fastest / budget / quota
    var ns = nums(raw);
    var quotaNeed = null;
    var qm = q.match(/(\d+)\s*(جيجا|gb|giga)/); if (qm) quotaNeed = +qm[1];
    if (!intent.budget) { var _bm2 = q.match(/(?:ميزانيتي|ميزانيه|بميزانيه|معايا)\s*(\d{2,6})/); if (_bm2) intent.budget = +_bm2[1]; }
    if (intent.type === 'cheapest' || intent.type === 'biggest' || intent.type === 'fastest' || intent.budget || quotaNeed) {
      var pool = allPackages(S).filter(function (x) { if (S.isGrandfather(x.p)) return false; var pr = S.priceOf(x.p); return pr != null && pr > 0; });
      if (/(موبايل|شريحه)/.test(q) && !/(بيت|منزل|ارضي)/.test(q)) intent.divisionHint = 'Mobile';
      var _voiceAsk = /(مكالمات|مكالمه|دقايق|دقيقه|صوت)/.test(q) && intent.divisionHint !== 'FV' && intent.divisionHint !== 'FBB' && !/(ارضي|دولي|تسويقيه|اكسترا)/.test(q);
      if (_voiceAsk && !intent.divisionHint) intent.divisionHint = 'Mobile';
      if (!/(اضافيه|اكسترا|extra|اضافات)/.test(q)) pool = pool.filter(function (x) { return !/(extra|addons|features)/.test(x.sys.id) && !/add-?on/i.test(x.p.name) && x.p.category !== 'addon'; });
      if (!/(جهاز|راوتر|تليفون لاسلكي|onu|patch)/.test(q)) pool = pool.filter(function (x) { return x.p.category !== 'device' && !/(routers|devices)/.test(x.sys.id); });
      if (!/(شحن|شحنه|رصيد)/.test(q)) pool = pool.filter(function (x) { return x.p.category !== 'recharge' && x.p.period !== 'once'; });
      var _namedSys = findSystem(S, raw);
      /* «نت ارضي» means home internet, not the landline-voice system */
      if (_namedSys && _namedSys.sys.id === 'we-ardy-home' && /(نت|انترنت)/.test(q) && !/(مكالمات|خط ارضي|تليفون)/.test(q)) _namedSys = null;
      if (_namedSys && _namedSys.score >= 20 && !_namedSys.alias) {
        var _gen = { 'موبايل': 1, 'باقه': 1, 'انترنت': 1, 'نت': 1, 'ارضي': 1, 'نظام': 1, 'وي': 1, 'we': 1, 'باقات': 1, 'البيت': 1, 'منزلي': 1 };
        var _nameToks = WS.tokens(N((_namedSys.sys.name_en || '') + ' ' + String(_namedSys.sys.name_ar || '').split('—')[0]));
        var _dist = _nameToks.filter(function (t) { return t.length >= 3 && !_gen[t]; });
        var _matched = _nameToks.filter(function (t) { return t.length >= 3 && q.indexOf(t) !== -1; });
        if (!_dist.some(function (t) { return q.indexOf(t) !== -1; }) && _matched.length < 2) _namedSys = null;
      }
      if (_namedSys && _namedSys.score >= 20) {
        pool = allPackages(S).filter(function (x) { return x.sys.id === _namedSys.sys.id && S.priceOf(x.p) != null; });
        intent.systemHint = _namedSys.sys.id;
        if (pool.length && pool.every(function (x) { return S.priceOf(x.p) === 0; })) {
          return { html: 'خدمات نظام <b>' + esc(_namedSys.sys.name_ar) + '</b> دي بدون رسوم شهرية (مجانًا/مضمنة):<br>' + pool.slice(0, 6).map(function (x) { return '• ' + esc(x.p.name); }).join('<br>') + '<div class="chat-actions"><button class="btn sm" data-sys="' + esc(_namedSys.sys.id) + '">صفحة النظام</button></div>', ctx: { lastSystem: _namedSys.sys.id } };
        }
        pool = pool.filter(function (x) { return (S.priceOf(x.p) > 0 || intent.type === 'cheapest') && x.p.category !== 'addon' && !/add-?on/i.test(x.p.name) && (x.p.category !== 'device' || /(devices|routers)/.test(_namedSys.sys.id) || /(جهاز|راوتر|تليفون)/.test(q)); });
      }
      else if (intent.systemHint) pool = pool.filter(function (x) { return x.sys.id === intent.systemHint || x.sys.id.indexOf(intent.systemHint) === 0; });
      else if (intent.divisionHint) pool = pool.filter(function (x) { return x.sys.division === intent.divisionHint; });
      if (_voiceAsk && !(_namedSys && _namedSys.score >= 20)) pool = pool.filter(function (x) { return ['super-kix', 'tazbeet-new', 'we-club', 'we-gold', 'we-mix'].indexOf(x.sys.id) !== -1; });
      var qctx = intent.divisionHint === 'Mobile' ? 'mobile' : undefined;
      if (intent.budget) pool = pool.filter(function (x) { return S.priceOf(x.p) <= intent.budget; });
      if (quotaNeed) pool = pool.filter(function (x) { var qq = S.quotaGB(x.p, qctx); return qq && qq >= quotaNeed; });
      else if ((intent.type === 'cheapest' || intent.budget) && !intent.systemHint && !_voiceAsk) pool = pool.filter(function (x) { var qq = S.quotaGB(x.p, qctx); return intent.divisionHint === 'Mobile' ? (qq != null && qq >= 0.5) : (qq == null || qq >= 1); });
      var head;
      if (intent.type === 'biggest') { pool.sort(function (a, b) { var qa = S.quotaGB(a.p, qctx) || 0, qb = S.quotaGB(b.p, qctx) || 0; if (a.p.period === 'annual') qa /= 12; if (b.p.period === 'annual') qb /= 12; return qb - qa || S.priceOf(a.p) - S.priceOf(b.p); }); head = '📦 أكبر سعات متاحة:<br>'; }
      else if (intent.type === 'fastest') { pool.sort(function (a, b) { return (b.p.speed_mbps || 0) - (a.p.speed_mbps || 0); }); head = '🚀 أسرع باقات:<br>'; }
      else { pool.sort(function (a, b) { return S.priceOf(a.p) - S.priceOf(b.p); }); head = (intent.budget ? '💰 أنسب باقات في حدود ' + intent.budget + ' جنيه:<br>' : '💰 الأرخص:<br>'); }
      if (_namedSys && _namedSys.score >= 20 && (_namedSys.sys.availability === 'grandfather' || _namedSys.sys.availability === 'check')) head = '🕰️ نظام <b>' + esc(_namedSys.sys.name_ar) + '</b> ' + (_namedSys.sys.availability === 'grandfather' ? 'من باقات Grandfather الموقوفة — مش متاح للبيع ولا للتحويل إليه، والمعلومات دي مرجع للمشتركين فيه فعليًا.' : 'توفره قيد التأكيد — اتأكد قبل البيع.') + '<br>' + head;
      var lb = listAnswer(S, pool.slice(0, 3), head);
      if (lb) return lb;
      if (quotaNeed) {
        var _bigPool = allPackages(S).filter(function (x) { return !S.isGrandfather(x.p) && S.priceOf(x.p) > 0 && x.p.category !== 'addon' && x.p.category !== 'device' && !/add-?on/i.test(x.p.name) && (!intent.divisionHint || x.sys.division === intent.divisionHint) && S.quotaGB(x.p, qctx) != null; })
          .sort(function (a, b) { return S.quotaGB(b.p, qctx) - S.quotaGB(a.p, qctx); });
        if (_bigPool.length) {
          var _big = _bigPool[0];
          return { html: 'مفيش باقة ' + (intent.divisionHint === 'Mobile' ? 'موبايل' : 'نت') + ' بسعة ' + quotaNeed + ' جيجا في البيانات — أكبر سعة متاحة هي <b>' + esc(_big.p.name) + '</b> (' + S.quotaLabel(_big.p, qctx) + ' بـ' + money(S, S.priceOf(_big.p)) + '/شهر).' + (intent.divisionHint === 'Mobile' ? ' استهلاك بالحجم ده على الموبايل غالي جدًا — نت البيت (WE Space) هيغطيه بجزء بسيط من السعر.' : ' جرّب توسع الميزانية أو قلل السعة المطلوبة.'), ctx: { lastPackages: [_big.p.id], lastSystem: _big.sys.id } };
        }
      }
      return { html: 'مفيش باقة مطابقة للشروط دي في البيانات. جرّب توسع الميزانية أو قلل السعة المطلوبة.', ctx: ctx };
    }
    // system info
    var fs2 = findSystem(S, raw);
    if (fs2 && /(ايه هو|عن نظام|نظام|كلمني عن|معلومات)/.test(q)) return systemAnswer(S, fs2.sys);
    if (fs2 && fs2.score >= 15 && WS.tokens(raw).length <= 4 && !/\d/.test(q)) return systemAnswer(S, fs2.sys);
    // unknown latin brand token (e.g. XYZ) with no strong match -> honest not-found, never price a wrong package
    var _latin = (String(raw).toLowerCase().match(/[a-z]{2,}/g) || []).filter(function (t) { return ['we', 'gold', 'nitro', 'space', 'life', 'super', 'onehome', 'air', 'mix', 'kix', 'club', 'indigo', 'sonic', 'ultra', 'mega', 'fmc', 'esim', 'mnp', 'postpaid', 'prepaid', 'streaming', 'osn', 'bein', 'connect', 'pay', 'home', 'standalone', 'gamerz', 'streamerz', 'control', 'tazbeet', 'ardy', 'telephonet', 'ahlawy', 'mifi', 'plus', 'open', 'cl', 'x', 'gb', 'mb', 'price', 'of', 'the', 'what', 'is', 'how', 'much', 'cost', 'for', 'and', 'compare', 'vs', 'between', 'best', 'cheapest', 'package', 'packages', 'internet', 'mobile', 'monthly', 'per', 'month'].indexOf(t) === -1; });
    var _latinInMatch = found.length && _latin.some(function (t) { return (found[0].p.name + ' ' + (found[0].sys.name_en || '')).toLowerCase().indexOf(t) !== -1; });
    if (_latin.length && !_latinInMatch) return { html: 'مش لاقي باقة بالاسم ده في بيانات الأنظمة — اتأكد من الاسم أو قولي النظام (جولد، سبيس، لايف، نيترو…) وأنا أجيبلك أسعارها كلها.', ctx: ctx, chips: [{ label: '📱 باقات النت الموبايل', send: 'قولي كل باقات النت الموبايل وأسعارها' }, { label: '🌐 باقات نت البيت', send: 'قولي كل باقات نت البيت وأسعارها' }, { label: '⭐ باقات جولد', send: 'قولي كل باقات جولد وأسعارها' }] };
    // generic: best package match with decent score → price-style answer
    if (found.length && found[0].score >= 10) return priceAnswerFlagged(S, found[0], raw);
    // generic search summary
    var bits = [];
    var _topScore = res.packages.length ? (res.packages[0].score || 0) : 0;
    if (res.packages.length && _topScore >= 8) bits.push(listAnswer(S, res.packages.slice(0, 3).map(function (r) { return { p: r.item, sys: r.system }; }), 'أقرب نتائج لطلبك:<br>').html);
    var _wantCode = /(كود|اكواد|تفعيل|اشتراك|الغاء|اشحن|شحن)/.test(q), _wantProc = /(اوراق|خطوات|اجراء|ازاي|كيف|طريقه)/.test(q);
    var _codeScore = res.codes.length ? (res.codes[0].score || 0) : 0;
    var _procScore = res.procedures.length ? (res.procedures[0].score || 0) : 0;
    if (res.codes.length && (_wantCode || (!bits.length && _codeScore >= 6))) { var cb = codeAnswer(S, res, raw); if (cb) bits.push(cb.html); }
    if (res.procedures.length && (_wantProc && _procScore >= 2 || (!bits.length && _procScore >= 4.5))) { var pb = procedureAnswer(S, res, raw); if (pb) bits.push(pb.html); }
    if (res.systems.length && !bits.length && (res.systems[0].score || 0) >= 6.5) return systemAnswer(S, res.systems[0].system);
    if (bits.length) {
      var _web = /(احدث|عروض|اخبار|جديد)/.test(q) && /(فودافون|اورنج|اورانج|اتصالات|منافس)/.test(q);
      return { html: bits.join('<hr class="chat-hr">'), ctx: ctx, weak: true, llm: _web || undefined, webAppend: _web || undefined };
    }
    var dym = didYouMean(S, raw);
    return { llm: true, weak: true, html: 'المعلومة دي مش موجودة عندي في المصادر المتاحة حاليًا، ومش هقدر أأكدها لك' + (dym ? ' — هل تقصد «<b>' + esc(dym) + '</b>»؟' : '') + '.<br>' + HELP,
      chips: dym ? [{ label: 'أيوه، ' + dym, send: dym }] : [{ label: '💰 أسعار الباقات', send: 'أرخص باقة إنترنت للبيت' }, { label: '🎯 التارجت', send: 'فاضلي كام في التارجت' }, { label: '🧭 رشحلي باقة', send: 'رشحلي باقة' }], ctx: ctx };
  }

  /* ---------- autocomplete + did-you-mean ---------- */
  var _index = null;
  function buildIndex(S) {
    if (_index) return _index;
    var items = [];
    S.getSystems(false).forEach(function (s) {
      items.push({ label: s.name_ar, kind: 'نظام', send: 'كلمني عن نظام ' + s.name_ar });
      S.visiblePackages(s).forEach(function (p) { items.push({ label: p.name, kind: s.name_ar, send: 'سعر ' + p.name }); });
      (s.codes || []).forEach(function (c) { items.push({ label: 'كود ' + c.service, kind: 'كود', send: 'كود ' + c.service }); });
      (s.procedures || []).forEach(function (pr) { items.push({ label: pr.title, kind: 'إجراء', send: 'أوراق وخطوات ' + pr.title }); });
    });
    (S.state.K.general.codes || []).forEach(function (c) { items.push({ label: 'كود ' + c.service, kind: 'كود', send: 'كود ' + c.service }); });
    (S.state.K.general.procedures || []).forEach(function (pr) { items.push({ label: pr.title, kind: 'إجراء', send: 'أوراق وخطوات ' + pr.title }); });
    ['أرخص باقة إنترنت للبيت', 'أكبر سعة إنترنت', 'قارن بين ', 'سعر ', 'أوراق نقل ملكية خط', 'فاضلي كام في التارجت', 'رشحلي باقة لعيلة', 'جولد 890 مع سوبر 400 بكام'].forEach(function (q) {
      items.push({ label: q, kind: 'سؤال', send: q });
    });
    items.forEach(function (it) { it.n = N(it.label); it.toks = WS.tokens(it.label); });
    _index = items; return items;
  }
  function suggest(S, text, limit) {
    var q = N(text).trim(); if (!q) return [];
    var qToks = WS.tokens(text), lastTok = qToks[qToks.length - 1] || q;
    var altToks = [lastTok];
    Object.keys(ALIAS).forEach(function (k) { if (k === lastTok || k.indexOf(lastTok) === 0) altToks.push(ALIAS[k]); });
    var out = [];
    buildIndex(S).forEach(function (it) {
      var sc = 0;
      if (it.n.indexOf(q) === 0) sc += 10;
      else if (it.n.indexOf(q) !== -1) sc += 6;
      it.toks.forEach(function (t) {
        altToks.forEach(function (lt) {
          if (t === lt) sc += 5;
          else if (t.indexOf(lt) === 0 && lt.length >= 1) sc += 4;
          else if (lt.length >= 3 && lev(lt, t) <= 1) sc += 2;
        });
      });
      qToks.slice(0, -1).forEach(function (qt) { if (it.toks.indexOf(qt) !== -1) sc += 3; });
      if (sc >= 4) out.push({ label: it.label, kind: it.kind, send: it.send, score: sc });
    });
    out.sort(function (a, b) { return b.score - a.score; });
    var seen = {}, res = [];
    out.forEach(function (x) { if (!seen[x.label] && res.length < (limit || 7)) { seen[x.label] = 1; res.push(x); } });
    return res;
  }
  function didYouMean(S, text) {
    var qToks = WS.tokens(text).filter(function (t) { return t.length >= 3 && !/^\d+$/.test(t); });
    if (!qToks.length) return null;
    var best = null;
    buildIndex(S).forEach(function (it) {
      it.toks.forEach(function (t) {
        qToks.forEach(function (qt) {
          if (t === qt) return;
          var d = lev(qt, t), maxD = qt.length >= 7 ? 2 : 1;
          if (d <= maxD && it.label.length <= 45 && (!best || d < best.d)) best = { d: d, label: it.label };
        });
      });
    });
    return best ? best.label : null;
  }

  function factsFor(S, q) {
    var _sc = coachMatch(S, N(q));
    if (_sc && _sc !== 'menu') {
      return 'موقف بيعي من دليل مساعدة موظف المبيعات:\nالموقف: ' + _sc.title + '\nالهدف: ' + _sc.goal + '\nالخطوات: ' + _sc.steps.join(' | ') + '\nعبارات جاهزة: ' + _sc.say.join(' | ') + '\nتجنب: ' + _sc.avoid.join(' | ') + '\nالمصدر: ' + _sc.source;
    }
    var res = WS.searchAll(S, q), lines = ['مصادر البيانات: بيانات الشركة الرسمية والموقع الرسمي te.eg وWE Wiki — عند ذكر المصدر أشر إلى الموقع الرسمي te.eg أو WE Wiki فقط، ولا تذكر أي ملفات أو صفحات داخلية.'];
    /* the chat's own package matcher outranks generic search order; weak matches stay out so unknown topics keep thin facts */
    var _fpk = findPackages(S, q, 3).filter(function (x) { return x.score >= 8; });
    var _seenPk = {};
    _fpk.forEach(function (x) { _seenPk[x.p.id] = 1; });
    var _factPkgs = _fpk.map(function (x) { return { item: x.p, system: x.sys }; })
      .concat(res.packages.filter(function (r) { return (r.score || 0) >= 8 && !_seenPk[r.item.id]; })).slice(0, 5);
    _factPkgs.forEach(function (r) {
      var p = r.item, pr = S.priceOf(p);
      lines.push('باقة: ' + p.name + ' | نظام: ' + r.system.name_ar + ' | السعر شامل الضريبة: ' + (pr != null ? pr : 'غير محدد') + ' جنيه' + perTxt(p) +
        (S.quotaGB(p) ? ' | السعة: ' + S.quotaLabel(p) : '') + (S.availabilityOf(p) === 'grandfather' ? ' | التوفر: Grandfather موقوف — ممنوع عرضه أو ترشيحه للبيع أو التحويل إليه لأي عميل؛ يُذكر فقط كمرجع للمشتركين فيه فعليًا مع توجيه العميل للبديل الحالي' : (S.availabilityOf(p) === 'check' ? ' | التوفر: قيد التأكيد — لا ترشحه قبل التأكد' : '')) + (p.speed_mbps ? ' | السرعة: ' + p.speed_mbps + ' ميجا' : '') +
        ' | أول فاتورة: ' + S.firstPayment(p) + ' جنيه' + (p.price_confirmed ? ' | سعر البيع مؤكد من ' + p.price_confirmed + ' — اعرضه كسعر نهائي ولا تحذر منه' : '') + (p.official ? ' | سعر الموقع الرسمي te.eg: ' + p.official.excl + ' بدون ضريبة ≈ ' + p.official.incl + ' شامل الضريبة (فحص ' + p.official.checked + ')' + (p.price_confirmed ? ' — سعر باقة فقط على الموقع للمراجعة، لا يلغي سعر البيع المؤكد' : '') : '') +
        (p.conflict_note ? (p.price_confirmed ? ' | تأكيد سعر (محسوم): ' : ' | تنبيه تعارض: ') + p.conflict_note : ''));
    });
    res.systems.filter(function (r) { return (r.score || 0) >= 6; }).slice(0, 3).forEach(function (r) { lines.push('نظام: ' + r.system.name_ar + ' — ' + (r.system.description || '').slice(0, 160) + (r.system.official_url ? ' | الرابط الرسمي: ' + r.system.official_url : '')); });
    var _rl2 = resolveSystemForList(S, q, N(q), {}), _fs2 = findSystem(S, q);
    var _fsys = (_rl2 && _fs2 && _fs2.score >= 6) ? _rl2 : ((_fpk.length && _fpk[0].score >= 12) ? _fpk[0].sys : (res.systems[0] && (res.systems[0].score || 0) >= 6 ? res.systems[0].system : null));
    if (_fsys) {
      var _pk = S.visiblePackages(_fsys).filter(function (p) { return S.priceOf(p) != null; }).sort(function (a, b) { return S.priceOf(a) - S.priceOf(b); }).slice(0, 14);
      if (_pk.length) lines.push('باقات ' + _fsys.name_ar + ': ' + _pk.map(function (p) { var qq = S.quotaGB(p); var mm = voiceMins(p); return p.name + ' = ' + S.fmtMoney(S.priceOf(p)) + ' ج' + perTxt(p) + (qq ? ' (' + S.quotaLabel(p) + ')' : '') + (mm ? ' (' + S.fmtNum(mm) + ' دقيقة)' : ''); }).join('؛ '));
    }
    res.codes.filter(function (r) { return (r.score || 0) >= 5.5; }).slice(0, 3).forEach(function (r) { lines.push('كود: ' + r.item.service + ' = ' + r.item.code); });
    res.procedures.filter(function (r) { return (r.score || 0) >= 5.5; }).slice(0, 2).forEach(function (r) { lines.push('إجراء: ' + r.item.proc.title + ((r.item.proc.documents || []).length ? ' | الأوراق: ' + r.item.proc.documents.join('، ') : '')); });
    res.fees.filter(function (r) { return (r.score || 0) >= 5.5; }).slice(0, 3).forEach(function (r) { lines.push('رسم: ' + r.item.fee.name + ' = ' + (r.item.fee.amount_incl != null ? r.item.fee.amount_incl + ' جنيه' : 'حسب الشروط')); });
    var nq = WS.normalize(q);
    if (/(يوتيوب|فيديو|نتفليكس|استريم|مشاهد|تفرج|العاب|جيمينج|تنصح|انصح|رشح)/.test(nq)) {
      var all = [];
      S.getSystems().forEach(function (sys) {
        if (sys.division !== 'FBB' || /addon/.test(sys.id)) return;
        sys.packages.forEach(function (p) { var g = S.quotaGB(p), pr = S.priceOf(p); if (g && pr) all.push({ p: p, sys: sys, g: g, pr: pr }); });
      });
      all.sort(function (a, b) { return b.g - a.g; });
      lines.push('معلومة استخدام: مشاهدة الفيديو واليوتيوب تستهلك سعة كبيرة، فكلما زادت السعة كانت الباقة أنسب للمشاهدة الكثيفة، والسعر لكل جيجا يوضح القيمة مقابل السعر.');
      var seen = {};
      all.forEach(function (x) {
        if (seen[x.sys.id] || Object.keys(seen).length >= 4) return; seen[x.sys.id] = 1;
        lines.push('أكبر سعة في ' + x.sys.name_ar + ': ' + x.p.name + ' | السعة: ' + S.quotaLabel(x.p) + ' | السعر شامل الضريبة: ' + x.pr + ' جنيه' + perTxt(x.p) + ' | سعر الوحدة: ' + (S.unitPriceLabel(x.p, x.pr) || '—'));
      });
      var mid = all.filter(function (x) { return x.g >= 250 && x.g <= 600; }).sort(function (a, b) { return (a.pr / a.g) - (b.pr / b.g); })[0];
      if (mid) lines.push('خيار متوازن (أفضل سعر للجيجا في سعات 250-600): ' + mid.p.name + ' | السعة: ' + S.quotaLabel(mid.p) + ' | السعر شامل الضريبة: ' + mid.pr + ' جنيه' + perTxt(mid.p));
    }
    return lines.join('\n');
  }
  var api = { answer: answer, suggest: suggest, didYouMean: didYouMean, factsFor: factsFor, _findPackages: findPackages };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WEChat = api;
})(typeof window !== 'undefined' ? window : globalThis);
