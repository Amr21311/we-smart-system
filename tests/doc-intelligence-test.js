/* doc-intelligence-test (WE Smart 3.0 Phase 3): PDF/Excel/Word/CSV/OCR
   extraction core + admin review queue. Permanent guarantees:
   - row/column binding: a price is never attached to a package from
     another row or column (adversarial traps included);
   - merged cells and ambiguous matches become low-confidence review
     candidates, never silently duplicated across packages;
   - Gold regular vs staff-50% matrices stay separate; the known
     p190 282.5-vs-383 source conflict surfaces as a conflict;
   - scanned pages are flagged, never silently skipped; OCR-low
     pages demand manual review;
   - server: admin-only intake/review, magic-byte + size + SHA gates,
     low-confidence approval requires explicit confirmation, exact
     duplicates approve without a redundant override, approved facts
     propagate to server facts + client layer with internal provenance
     that never reaches employee payloads. */
'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const API = path.join(__dirname, '..', 'vercel-site', 'api');
const ROOT = path.join(__dirname, '..');
const Core = require(path.join(ROOT, 'vercel-site', 'js', 'doccore.js'));
const KBJSON = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'merged-v4.json'), 'utf8'));
const { hashPassword } = require(path.join(API, '_auth'));

process.env.ADMIN_EMAIL = 'admin@te.eg';
process.env.ADMIN_PW_HASH_V2 = hashPassword('test-admin-pw');
process.env.AUTH_SECRET = 'doc-intelligence-test-secret-0123456789abcdef';
process.env.VIEWER_PW_HASH = hashPassword('viewer-test-pw');
delete process.env.KV_REST_API_URL;
delete process.env.KV_REST_API_TOKEN;
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;

let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra ? '— ' + extra : ''); } }
function find(cands, target, value) {
  return cands.find(c => c.target_key === target && (value === undefined || Core.valuesEqual(c.value, value)));
}

/* ================= extraction core (pure) ================= */
const idx = Core.buildEntityIndex(KBJSON);

/* normalization */
t('arabic-indic digits normalized', Core.normalizeText('٤٥٫٦٠') === '45.60' || Core.normalizeText('٤٥') === '45', Core.normalizeText('٤٥'));
t('presentation forms NFKC', Core.normKey('ﺍﻟﺴﻌﺮ') === Core.normKey('السعر'));
t('code splitting keeps both USSD codes', JSON.stringify(Core.extractCodes('*888*15# *999*15#')) === JSON.stringify(['*888*15#', '*999*15#']), JSON.stringify(Core.extractCodes('*888*15# *999*15#')));
t('code fragment 130* is not a code', Core.extractCodes('130*').length === 0);
t('numbers inside USSD codes are not values', Core.extractNumbers('*511#').length === 0);
t('TB quota converts to GB', Core.valueFromCell('2 تيرا', { type: 'quota', field: 'quota_gb' }).value === 2000);
t('بدون الضريبة maps to excl', Core.fieldFromLabel('سعر الباقة بدون الضريبة', null).field === 'price_excl');
t('per-MB overage price stays a term', Core.fieldFromLabel('سعر الميجابايت خارج الباقة', null).type === 'term');

/* transposed table: row-binding trap */
const trap = Core.analyzeTable({
  id: 'trap', heading: 'WE Ardy', method: 'test',
  rows: [
    ['WE Ardy 40 (آجل شهري)', 'WE Ardy 50 (آجل شهري)', 'الباقة'],
    ['45.60', '57.46', 'الفاتورة الشهرية شامل الضريبة'],
    ['40', '50', 'الفاتورة الشهرية غير شامل الضريبة']
  ]
}, idx, { documentId: 'test', fileName: 'trap.pdf' });
t('trap: 45.60 binds to ardy-40-m', !!find(trap.candidates, 'pkg:ardy-40-m:price_incl', 45.6), JSON.stringify(trap.candidates.map(c => [c.target_key, c.value])));
t('trap: 57.46 binds to ardy-50-m', !!find(trap.candidates, 'pkg:ardy-50-m:price_incl', 57.46));
t('trap: 57.46 never attaches to ardy-40-m', !find(trap.candidates, 'pkg:ardy-40-m:price_incl', 57.46));
t('trap: excl row binds excl field', !!find(trap.candidates, 'pkg:ardy-50-m:price_excl', 50));
t('trap: provenance carries row context', trap.candidates.every(c => c.provenance && Array.isArray(c.provenance.row_context)));

/* merged cell: never silently duplicated */
const merged = Core.analyzeTable({
  id: 'merged', heading: 'WE Ardy', method: 'test',
  rows: [
    ['WE Ardy 40 (آجل شهري)', 'WE Ardy 50 (آجل شهري)', 'الباقة'],
    [{ text: '45.60', colspan: 2, merged: true }, '', 'الفاتورة الشهرية شامل الضريبة']
  ]
}, idx, { documentId: 'test', fileName: 'm.pdf' });
const mergedCand = merged.candidates.find(c => c.type === 'price');
t('merged cell flagged merged + low confidence', !!mergedCand && mergedCand.merged_cell === true && mergedCand.low_confidence === true, JSON.stringify(mergedCand && [mergedCand.merged_cell, mergedCand.confidence]));
t('merged value not duplicated to both packages as high confidence', merged.candidates.filter(c => c.type === 'price' && !c.low_confidence).length === 0);

/* Gold matrix separation (synthetic, known ground truth) */
function goldTable(section) {
  return Core.analyzeTable({
    id: 'gold', heading: 'WE Gold', systemId: 'we-gold', sectionLabel: section, method: 'test',
    rows: [
      ['2300', '600', '300', 'سعة باقة الإنترنت المنزلي'],
      ['2844.90', '751.86', '383', '150 جيجا سوبر']
    ]
  }, idx, { documentId: 'test', fileName: 'g.pdf' });
}
const goldReg = goldTable('السعر شامل الضريبة');
t('gold regular matrix target', !!find(goldReg.candidates, 'matrix:we-gold:gold_home_regular_price_incl:150:300', 383), JSON.stringify(goldReg.candidates.map(c => [c.target_key, c.value])));
const goldStaff = goldTable('سعر الباقة بعد الخصم %50 خصم للموظفين');
t('gold staff matrix target separate', !!find(goldStaff.candidates, 'matrix:we-gold:gold_home_staff50_price_incl:150:600', 751.86), JSON.stringify(goldStaff.candidates.map(c => [c.target_key, c.value])));

/* real PDF fixture pages (All In One sample geometry) */
const fx = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'all-in-one-sample-pages.json'), 'utf8'));
function pageOut(n) {
  const pg = fx.pages.find(p => p.page === n);
  return Core.analyzeGeometryPage(pg, idx, { documentId: 'fx', fileName: 'All_In_One.pdf' });
}
const p36 = pageOut(36);
t('real p36: Gold 300 matrix 383 duplicate', (function () { const c = find(p36.candidates, 'matrix:we-gold:gold_home_regular_price_incl:150:300', 383); return c && c.comparison === 'duplicate'; })());
t('real p36: staff matrix duplicates exist (>=5)', p36.candidates.filter(c => String(c.target_key || '').includes('gold_home_staff50') && c.comparison === 'duplicate').length >= 5,
  String(p36.candidates.filter(c => String(c.target_key || '').includes('gold_home_staff50')).length));
t('real p36: staff values never land on regular matrix', !p36.candidates.some(c => String(c.target_key || '').includes('gold_home_regular') && [451.86, 663.9, 890.58].some(v => Core.valuesEqual(c.value, v))));
const p190 = pageOut(190);
t('real p190: known 282.5-vs-383 conflict surfaces', (function () { const c = find(p190.candidates, 'matrix:we-gold:gold_home_regular_price_incl:150:300', 282.5); return c && c.comparison === 'conflict' && Core.valuesEqual(c.current_value, 383); })());
const p3 = pageOut(3);
t('real p3: quarterly excl 240 duplicate', (function () { const c = find(p3.candidates, 'pkg:ardy-q-80:price_excl', 240); return c && c.comparison === 'duplicate'; })(), JSON.stringify(p3.candidates.filter(c => c.type === 'price').slice(0, 4).map(c => [c.target_key, c.value, c.comparison])));
t('real p3: monthly incl duplicates', !!find(p3.candidates, 'pkg:ardy-80-m:price_incl', 94.39) && !!find(p3.candidates, 'pkg:ardy-40-m:price_incl', 45.6));
t('real p3: quarterly price never binds monthly package', !find(p3.candidates, 'pkg:ardy-80-m:price_excl', 240));

/* scanned / low-text coverage: never silently skipped */
const scanned = Core.analyzeGeometryPage({ page: 999, items: [], imageCount: 3, width: 600, height: 800 }, idx, { documentId: 'fx', fileName: 'x.pdf' });
t('image-only page flagged scanned', scanned.coverage && scanned.coverage.status === 'scanned', JSON.stringify(scanned.coverage));
const blank = Core.analyzeGeometryPage({ page: 1000, items: [], width: 600, height: 800 }, idx, { documentId: 'fx', fileName: 'x.pdf' });
t('blank page still reported in coverage (never skipped)', !!blank.coverage && blank.coverage.status === 'low-text', JSON.stringify(blank.coverage));
const ocrLow = Core.analyzeOcrPages([{ page: 5, text: 'سعر WE Gold 600 هو 751.86', ocrConfidence: 0.3 }], idx, { documentId: 'fx', fileName: 'x.pdf' });
t('OCR-low page demands manual review', ocrLow.coverage[0].status === 'ocr-low' && /مراجعة يدوية/.test(ocrLow.coverage[0].note));
t('OCR-low candidates are low confidence', ocrLow.candidates.every(c => c.low_confidence === true));
const ocrEmpty = Core.analyzeOcrPages([{ page: 6, text: '', ocrConfidence: 0.2 }], idx, { documentId: 'fx', fileName: 'x.pdf' });
t('OCR-empty page still reported in coverage', ocrEmpty.coverage.length === 1 && ocrEmpty.candidates.length === 0);

/* Excel / CSV / Word extraction keep row binding */
const xl = Core.analyzeWorkbookSheets([{ name: 'أسعار', rows: [
  ['الباقة', 'السعر شامل الضريبة', 'كود الاشتراك'],
  ['WE Ardy 40 (آجل شهري)', '45.60', '*123#'],
  ['WE Ardy 50 (آجل شهري)', '57.46', '*124#']
], merges: [] }], KBJSON, { documentId: 'fx', fileName: 'x.xlsx' });
t('excel: price binds own row', !!find(xl.candidates, 'pkg:ardy-40-m:price_incl', 45.6) && !!find(xl.candidates, 'pkg:ardy-50-m:price_incl', 57.46), JSON.stringify(xl.candidates.map(c => [c.target_key, c.value])));
t('excel: price never crosses rows', !find(xl.candidates, 'pkg:ardy-40-m:price_incl', 57.46));
const xlMerged = Core.analyzeWorkbookSheets([{ name: 'm', rows: [
  ['الباقة', 'السعر شامل الضريبة'],
  ['WE Ardy 40 (آجل شهري)', '45.60'],
  ['WE Ardy 50 (آجل شهري)', '']
], merges: [{ r: 1, c: 1, rowspan: 2, colspan: 1 }] }], KBJSON, { documentId: 'fx', fileName: 'x.xlsx' });
t('excel merged price cell is low confidence', xlMerged.candidates.filter(c => c.type === 'price').every(c => c.low_confidence === true), JSON.stringify(xlMerged.candidates.map(c => [c.target_key, c.value, c.confidence])));
const csv = Core.analyzeCsv('الباقة,السعر شامل الضريبة\n"WE Ardy 40 (آجل شهري)",45.60\n"WE Ardy 50 (آجل شهري)",57.46\n', KBJSON, { documentId: 'fx', fileName: 'x.csv' });
t('csv: quoted rows bind correctly', !!find(csv.candidates, 'pkg:ardy-50-m:price_incl', 57.46), JSON.stringify(csv.candidates.map(c => [c.target_key, c.value])));
const docxXml = '<w:document><w:body><w:p><w:r><w:t>أسعار أرضي</w:t></w:r></w:p><w:tbl>' +
  '<w:tr><w:tc><w:p><w:r><w:t>الباقة</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>السعر شامل الضريبة</w:t></w:r></w:p></w:tc></w:tr>' +
  '<w:tr><w:tc><w:p><w:r><w:t>WE Ardy 40 (آجل شهري)</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>45.60</w:t></w:r></w:p></w:tc></w:tr>' +
  '</w:tbl></w:body></w:document>';
const docx = Core.analyzeDocxXml(docxXml, KBJSON, { documentId: 'fx', fileName: 'x.docx' });
t('docx: table price binds own row', !!find(docx.candidates, 'pkg:ardy-40-m:price_incl', 45.6), JSON.stringify(docx.candidates.map(c => [c.target_key, c.value])));

/* conflict surfacing data (current vs extracted side by side) */
const conflictCand = find(p190.candidates, 'matrix:we-gold:gold_home_regular_price_incl:150:300', 282.5);
t('conflict candidate carries current_value for side-by-side review', !!conflictCand && conflictCand.current_value === 383 && conflictCand.comparison === 'conflict');

/* ================= server: intake + review queue ================= */
function mockRes() {
  return {
    statusCode: 0, body: null, headers: {}, sent: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.sent = b; return this; }
  };
}
let ipSeq = 900;
function req(method, body, headers, query) {
  return { method: method, body: body, query: query || {}, headers: Object.assign({ 'x-forwarded-for': '10.9.0.' + (++ipSeq) }, headers || {}) };
}
function bearer(tok) { return { authorization: 'Bearer ' + tok }; }
function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

(async () => {
  const login = require(path.join(API, 'login.js'));
  const data = require(path.join(API, 'data.js'));
  const facts = require(path.join(API, 'fact-overrides.js'));
  const factstore = require(path.join(API, '_factstore.js'));
  const docstore = require(path.join(API, '_docstore.js'));
  const audit = require(path.join(API, '_audit.js'));
  const ratelimit = require(path.join(API, '_ratelimit.js'));
  const KB = require(path.join(API, '_kb.js'));
  factstore._reset(); if (docstore._reset) docstore._reset(); audit._reset(); ratelimit._reset();
  await KB.refreshFactOverrides(true);

  let r = mockRes(); await login(req('POST', { user: 'we', password: 'viewer-test-pw' }), r);
  const VT = r.body.token;
  r = mockRes(); await login(req('POST', { user: 'admin@te.eg', password: 'test-admin-pw' }), r);
  const AT = r.body.token;
  t('logins issued', !!VT && !!AT);

  const docsQ = { action: 'docs' };
  r = mockRes(); await facts(req('GET', null, {}, docsQ), r);
  t('docs unauthenticated -> 401', r.statusCode === 401, String(r.statusCode));
  r = mockRes(); await facts(req('GET', null, bearer(VT), docsQ), r);
  t('docs viewer -> 403', r.statusCode === 403, String(r.statusCode));
  r = mockRes(); await facts(req('POST', { op: 'preflight', fileName: 'x.pdf', size: 10, sha256: 'a'.repeat(64), magicHex: '25504446' }, bearer(VT), docsQ), r);
  t('viewer preflight -> 403', r.statusCode === 403, String(r.statusCode));

  const pdfBuf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(64, 0x20)]);
  const pdfSha = sha256(pdfBuf);
  r = mockRes(); await facts(req('POST', { op: 'preflight', fileName: 'evil.exe', size: 10, sha256: pdfSha, magicHex: '25504446' }, bearer(AT), docsQ), r);
  t('preflight bad extension -> 400', r.statusCode === 400 && r.body.reason === 'bad_type', JSON.stringify(r.body));
  r = mockRes(); await facts(req('POST', { op: 'preflight', fileName: 'x.pdf', size: 41 * 1024 * 1024, sha256: pdfSha, magicHex: '25504446' }, bearer(AT), docsQ), r);
  t('preflight oversize PDF -> 413', r.statusCode === 413, String(r.statusCode));
  r = mockRes(); await facts(req('POST', { op: 'preflight', fileName: 'x.pdf', size: pdfBuf.length, sha256: 'not-a-sha', magicHex: '25504446' }, bearer(AT), docsQ), r);
  t('preflight bad sha -> 400', r.statusCode === 400 && r.body.reason === 'bad_sha');
  r = mockRes(); await facts(req('POST', { op: 'preflight', fileName: 'x.pdf', size: pdfBuf.length, sha256: pdfSha, magicHex: '4d5a9000' }, bearer(AT), docsQ), r);
  t('preflight bad magic -> 400', r.statusCode === 400 && r.body.reason === 'bad_magic', JSON.stringify(r.body));
  r = mockRes(); await facts(req('POST', { op: 'preflight', fileName: 'prices.pdf', size: pdfBuf.length, sha256: pdfSha, magicHex: '25504446' }, bearer(AT), docsQ), r);
  t('preflight ok issues doc + nonce', r.statusCode === 200 && r.body.ok && r.body.doc.id && r.body.nonce, JSON.stringify(r.body).slice(0, 200));
  const docId = r.body.doc.id;
  t('public doc hides nonce hash', !JSON.stringify(r.body.doc).includes('upload_nonce_hash'));

  r = mockRes(); await facts(req('POST', { op: 'upload-small', docId: docId, base64: Buffer.from('%PDF-1.7 tampered').toString('base64') }, bearer(AT), docsQ), r);
  t('upload-small wrong bytes -> 400', r.statusCode === 400, JSON.stringify(r.body));
  r = mockRes(); await facts(req('POST', { op: 'upload-small', docId: docId, base64: pdfBuf.toString('base64') }, bearer(AT), docsQ), r);
  t('upload-small verified -> registered', r.statusCode === 200 && r.body.doc.status === 'registered', JSON.stringify(r.body).slice(0, 200));

  /* candidates: duplicate + conflict + low-confidence + new code */
  const submitCands = [
    { candidate_id: 'c-dup', type: 'price', value: 383, target_key: 'pkg:gold-home-300:price_incl', package_id: 'gold-home-300', system_id: 'we-gold', match_status: 'matched', confidence: 0.95, provenance: { page: 36, row_context: ['383'], file_name: 'prices.pdf', method: 'table' } },
    { candidate_id: 'c-conf', type: 'price', value: 999.99, target_key: 'pkg:gold-home-600:price_incl', package_id: 'gold-home-600', system_id: 'we-gold', match_status: 'matched', confidence: 0.93, provenance: { page: 36, row_context: ['999.99'], file_name: 'prices.pdf', method: 'table' } },
    { candidate_id: 'c-low', type: 'price', value: 123.45, target_key: 'pkg:gold-home-890:price_incl', package_id: 'gold-home-890', system_id: 'we-gold', match_status: 'matched', confidence: 0.5, provenance: { page: 36, row_context: ['123.45'], file_name: 'prices.pdf', method: 'ocr', ocr_confidence: 0.4 } },
    { candidate_id: 'c-code', type: 'code', value: '*777*1#', target_key: null, system_id: 'we-gold', match_status: 'unmatched', confidence: 0.9, field_label: 'كود خدمة جديد', provenance: { page: 40, row_context: ['*777*1#'], file_name: 'prices.pdf', method: 'table' } }
  ];
  r = mockRes(); await facts(req('POST', { op: 'submit', docId: docId, candidates: submitCands, final: true, coverage: [{ page: 36, status: 'text', char_count: 500 }, { page: 37, status: 'scanned', char_count: 0, note: 'صفحة ممسوحة — تحتاج مراجعة يدوية' }], summary: {}, extractor: Core.VERSION }, bearer(AT), docsQ), r);
  t('submit stores candidates as Pending Review', r.statusCode === 200 && r.body.stored === 4 && r.body.doc.status === 'extracted', JSON.stringify(r.body).slice(0, 240));
  r = mockRes(); await facts(req('GET', null, bearer(AT), Object.assign({}, docsQ, { doc: docId })), r);
  const stored = r.body.candidates || [];
  const byId = {}; stored.forEach(c => { byId[c.candidate_id || c.id] = c; });
  const dupC = stored.find(c => c.value === 383), confC = stored.find(c => c.value === 999.99), lowC = stored.find(c => c.value === 123.45), codeC = stored.find(c => c.value === '*777*1#');
  t('server reclassifies duplicate vs live KB', !!dupC && dupC.comparison === 'duplicate', JSON.stringify(dupC && dupC.comparison));
  t('server reclassifies conflict with current value', !!confC && confC.comparison === 'conflict' && Core.valuesEqual(confC.current_value, 751.86), JSON.stringify(confC && [confC.comparison, confC.current_value]));
  t('submitted candidates cannot self-publish', stored.every(c => c.status === 'Pending Review'));
  t('scanned coverage retained on doc', JSON.stringify(r.body.docs).includes('scanned'));

  const kbvBefore = await factstore.kbVersion();
  r = mockRes(); await facts(req('POST', { op: 'review', candidateId: dupC.id, decision: 'approve' }, bearer(AT), docsQ), r);
  t('duplicate approve = no-change, no redundant override', r.statusCode === 200 && r.body.duplicate === true, JSON.stringify(r.body).slice(0, 200));
  t('duplicate approve does not bump kb_version', (await factstore.kbVersion()) === kbvBefore);

  r = mockRes(); await facts(req('POST', { op: 'review', candidateId: lowC.id, decision: 'approve' }, bearer(AT), docsQ), r);
  t('low-confidence approve without confirmation -> 400', r.statusCode === 400 && r.body.reason === 'low_confidence_confirm', JSON.stringify(r.body));
  r = mockRes(); await facts(req('POST', { op: 'review', candidateId: lowC.id, decision: 'reject', note: 'OCR غير موثوق' }, bearer(AT), docsQ), r);
  t('low-confidence reject ok', r.statusCode === 200 && r.body.candidate.status === 'Rejected');

  r = mockRes(); await facts(req('POST', { op: 'review', candidateId: confC.id, decision: 'approve' }, bearer(VT), docsQ), r);
  t('viewer review -> 403', r.statusCode === 403, String(r.statusCode));
  r = mockRes(); await facts(req('POST', { op: 'review', candidateId: confC.id, decision: 'edit-approve', value: 760.5 }, bearer(AT), docsQ), r);
  t('edit-approve publishes edited value', r.statusCode === 200 && r.body.published_key === 'pkg:gold-home-600:price_incl', JSON.stringify(r.body).slice(0, 240));
  await KB.refreshFactOverrides(true);
  t('approved value reaches server facts (assistant)', KB.factsForRequest('سعر WE Gold 600').includes('760.5'));
  r = mockRes(); await facts(req('GET', null, bearer(AT), { key: 'pkg:gold-home-600:price_incl' }), r);
  const rec = r.body.record || {};
  t('published fact is Published with doc source', rec.approval_status === 'Published' && rec.source_type === 'pdf', JSON.stringify([rec.approval_status, rec.source_type]));
  t('internal provenance retained for admin', !!rec.provenance && rec.provenance.reviewer === 'admin' && rec.provenance.page === 36 && rec.provenance.confidence === 0.93, JSON.stringify(rec.provenance).slice(0, 240));
  r = mockRes(); await facts(req('GET', null, bearer(VT), { key: 'pkg:gold-home-600:price_incl' }), r);
  t('viewer fact view strips provenance', r.statusCode === 200 && !JSON.stringify(r.body).includes('provenance') && !JSON.stringify(r.body).includes('prices.pdf'), JSON.stringify(r.body).slice(0, 200));

  r = mockRes(); await facts(req('POST', { op: 'review', candidateId: codeC.id, decision: 'approve', target_type: 'new-code', system_id: 'we-gold', service: 'خدمة اختبار' }, bearer(AT), docsQ), r);
  t('new-code approve publishes code-add fact', r.statusCode === 200 && String(r.body.published_key || '').indexOf('code-add:we-gold:') === 0, JSON.stringify(r.body).slice(0, 240));
  await KB.refreshFactOverrides(true);
  const bundle = await factstore.getBundle();
  t('code-add reaches fact bundle layer', JSON.stringify(bundle).includes('*777*1#'));
  const layer = await factstore.adminLayer();
  t('code-add reaches client admin layer', JSON.stringify(layer).includes('*777*1#'));

  /* employee payload leak check on /api/data */
  r = mockRes(); await data(req('GET', null, bearer(VT), { part: 'manifest' }), r);
  t('data manifest ok for viewer', r.statusCode === 200, String(r.statusCode));
  const parts = ['kb', 'systems', 'knowledge'];
  let leak = '';
  for (const part of parts) {
    const rr = mockRes(); await data(req('GET', null, bearer(VT), { part: part }), rr);
    const txt = JSON.stringify(rr.body || rr.sent || '');
    if (/provenance|prices\.pdf|doc_fact_publish|ocr_confidence/.test(txt)) leak = part;
  }
  t('employee payloads carry no doc provenance', leak === '', leak);

  r = mockRes(); await facts(req('POST', { op: 'review', candidateId: confC.id, decision: 'approve' }, bearer(AT), docsQ), r);
  t('double review -> 409', r.statusCode === 409, String(r.statusCode));
  r = mockRes(); await facts(req('POST', { op: 'archive-doc', docId: docId }, bearer(AT), docsQ), r);
  t('archive doc ok (no hard delete of facts)', r.statusCode === 200 && r.body.doc.status === 'archived');
  await KB.refreshFactOverrides(true);
  t('published fact survives doc archive', KB.factsForRequest('سعر WE Gold 600').includes('760.5'));

  /* function-count guard stays green with merged doc routes */
  const fnFiles = fs.readdirSync(API).filter(f => f.endsWith('.js') && !f.startsWith('_'));
  t('serverless function count <= 11', fnFiles.length <= 11, fnFiles.join(','));
  const vjson = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel-site', 'vercel.json'), 'utf8'));
  const rewrites = JSON.stringify(vjson.rewrites || []);
  t('kb-docs rewrite merged into fact-overrides', rewrites.includes('/api/kb-docs') && rewrites.includes('action=docs'));
  t('kb-doc-upload rewrite merged into fact-overrides', rewrites.includes('/api/kb-doc-upload') && rewrites.includes('action=doc-upload'));

  console.log('\ndoc-intelligence: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
