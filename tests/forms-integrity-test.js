/* Forms download integrity (P0 audit fix C2) — permanent regression.
   A truncated or corrupt multi-part PDF must REJECT with an Arabic
   retry error and must never trigger a save; only a verified file
   (header %PDF, %%EOF trailer, exact expected length, per-part
   Content-Length) may download. Run: node tests/forms-integrity-test.js */
'use strict';
const assert = require('assert');

/* ---- minimal browser stubs (forms.js is UMD) ---- */
let downloads = [];
global.document = {
  createElement: () => ({ click() { downloads.push(this.download); }, remove() {} }),
  body: { appendChild() {} }
};
global.URL.createObjectURL = () => 'blob:probe';
global.URL.revokeObjectURL = () => {};
const WEForms = require('../vercel-site/js/forms.js');

function pdfBytes(n) {
  const head = '%PDF-1.4\n'; const tail = '\n%%EOF';
  const fill = Math.max(0, n - head.length - tail.length);
  return Buffer.from(head + 'x'.repeat(fill) + tail, 'utf8');
}
function resp({ ok = true, status = 200, body = null, text = null, contentLength = undefined }) {
  const buf = body ? Buffer.from(body) : Buffer.from(text || '', 'utf8');
  return {
    ok, status,
    headers: { get: (h) => (h.toLowerCase() === 'content-length' && contentLength !== undefined ? String(contentLength) : null) },
    text: async () => (text != null ? text : buf.toString('utf8')),
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  };
}
const b64 = (buf) => Buffer.from(buf).toString('base64');
const FORM = { title: 'نموذج قياس', file: 'probe.pdf', size: 0, parts: ['probe.pdf.0', 'probe.pdf.1'] };

let passed = 0, failed = 0;
async function t(name, fn) {
  downloads = [];
  try { await fn(); passed++; console.log('PASS ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + ' — ' + e.message); }
}
async function rejectsWith(promise, re) {
  try { await promise; } catch (e) { assert(re.test(e.message), 'message: ' + e.message); return e; }
  throw new Error('expected rejection, got success');
}

(async () => {
  /* ---- verifyPdfBytes unit cases ---- */
  await t('unit: valid PDF passes', async () => {
    assert.strictEqual(WEForms.verifyPdfBytes(pdfBytes(500), 500), true);
  });
  await t('unit: bad header rejected', async () => {
    await rejectsWith(Promise.resolve().then(() => WEForms.verifyPdfBytes(Buffer.from('NOPE' + 'x'.repeat(100) + '%%EOF'), 0)), /مش PDF سليم/);
  });
  await t('unit: truncated (no %%EOF) rejected', async () => {
    await rejectsWith(Promise.resolve().then(() => WEForms.verifyPdfBytes(pdfBytes(500).slice(0, 300), 0)), /وصل ناقص/);
  });
  await t('unit: length mismatch vs expected rejected', async () => {
    await rejectsWith(Promise.resolve().then(() => WEForms.verifyPdfBytes(pdfBytes(500), 900)), /وصل ناقص/);
  });

  /* ---- downloadBuiltin: b64 path ---- */
  await t('b64: complete parts download and save once', async () => {
    const pdf = pdfBytes(400); const whole = b64(pdf); const half = Math.floor(whole.length / 2);
    const p0 = whole.slice(0, half); const p1 = whole.slice(half);
    global.fetch = async (url) => {
      if (url.includes('.b64.0')) return resp({ text: p0, contentLength: p0.length });
      if (url.includes('.b64.1')) return resp({ text: p1, contentLength: p1.length });
      return resp({ ok: false, status: 404 });
    };
    const blob = await WEForms.downloadBuiltin({ ...FORM, size: pdf.length });
    assert.strictEqual(blob.size, pdf.length);
    assert.deepStrictEqual(downloads, ['نموذج قياس.pdf']);
  });
  await t('b64: missing second part rejects, nothing saved', async () => {
    const pdf = pdfBytes(400); const p0 = b64(pdf.slice(0, 200));
    global.fetch = async (url) => (url.includes('.b64.0') ? resp({ text: p0 }) : resp({ ok: false, status: 404 }));
    await rejectsWith(WEForms.downloadBuiltin({ ...FORM, size: pdf.length }), /وصل ناقص/);
    assert.deepStrictEqual(downloads, []);
  });
  await t('b64: short part (Content-Length > received) rejects', async () => {
    const pdf = pdfBytes(400); const whole = b64(pdf); const half = Math.floor(whole.length / 2);
    const p0 = whole.slice(0, half); const p1 = whole.slice(half);
    global.fetch = async (url) => {
      if (url.includes('.b64.0')) return resp({ text: p0, contentLength: p0.length + 50 });
      if (url.includes('.b64.1')) return resp({ text: p1 });
      return resp({ ok: false, status: 404 });
    };
    await rejectsWith(WEForms.downloadBuiltin({ ...FORM, size: pdf.length }), /وصل ناقص/);
    assert.deepStrictEqual(downloads, []);
  });
  await t('b64: corrupt base64 rejects as bad PDF', async () => {
    global.fetch = async (url) => (url.includes('.b64.0') ? resp({ text: '!!!not-base64!!!' }) : resp({ ok: false, status: 404 }));
    await rejectsWith(WEForms.downloadBuiltin({ ...FORM, size: 0, parts: ['probe.pdf.0'] }), /مش PDF سليم|وصل ناقص/);
    assert.deepStrictEqual(downloads, []);
  });
  await t('b64: wrong assembled size vs form.size rejects', async () => {
    const pdf = pdfBytes(400);
    global.fetch = async (url) => (url.includes('.b64.0') ? resp({ text: b64(pdf) }) : resp({ ok: false, status: 404 }));
    await rejectsWith(WEForms.downloadBuiltin({ ...FORM, size: 999, parts: ['probe.pdf.0'] }), /وصل ناقص/);
    assert.deepStrictEqual(downloads, []);
  });

  /* ---- downloadBuiltin: binary fallback path ---- */
  await t('binary: complete parts download', async () => {
    const pdf = pdfBytes(300);
    global.fetch = async (url) => {
      if (url.includes('.b64.')) return resp({ ok: false, status: 404 });
      if (url.includes('probe.pdf.0')) return resp({ body: pdf.slice(0, 150) });
      if (url.includes('probe.pdf.1')) return resp({ body: pdf.slice(150) });
      return resp({ ok: false, status: 404 });
    };
    const blob = await WEForms.downloadBuiltin({ ...FORM, size: pdf.length });
    assert.strictEqual(blob.size, pdf.length);
    assert.strictEqual(downloads.length, 1);
  });
  await t('binary: truncated second part rejects', async () => {
    const pdf = pdfBytes(300);
    global.fetch = async (url) => {
      if (url.includes('.b64.')) return resp({ ok: false, status: 404 });
      if (url.includes('probe.pdf.0')) return resp({ body: pdf.slice(0, 150) });
      if (url.includes('probe.pdf.1')) return resp({ body: pdf.slice(150, 200) }); /* cut */
      return resp({ ok: false, status: 404 });
    };
    await rejectsWith(WEForms.downloadBuiltin({ ...FORM, size: pdf.length }), /وصل ناقص/);
    assert.deepStrictEqual(downloads, []);
  });

  /* ---- downloadCloud ---- */
  await t('cloud: valid PDF downloads', async () => {
    const pdf = pdfBytes(250);
    global.fetch = async () => resp({ body: pdf, contentLength: pdf.length });
    const blob = await WEForms.downloadCloud({ title: 'سحابي', filename: 'cloud.pdf', pathname: 'forms/cloud.pdf', size: pdf.length });
    assert.strictEqual(blob.size, pdf.length);
    assert.strictEqual(downloads.length, 1);
  });
  await t('cloud: truncated body rejects, nothing saved', async () => {
    const pdf = pdfBytes(250);
    global.fetch = async () => resp({ body: pdf.slice(0, 120), contentLength: pdf.length });
    await rejectsWith(WEForms.downloadCloud({ title: 'سحابي', filename: 'cloud.pdf', pathname: 'forms/cloud.pdf', size: pdf.length }), /وصل ناقص/);
    assert.deepStrictEqual(downloads, []);
  });
  await t('cloud: HTML error page masquerading as PDF rejects', async () => {
    global.fetch = async () => resp({ body: Buffer.from('<html>error</html>') });
    await rejectsWith(WEForms.downloadCloud({ title: 'سحابي', filename: 'cloud.pdf', pathname: 'forms/cloud.pdf', size: 0 }), /مش PDF سليم/);
    assert.deepStrictEqual(downloads, []);
  });

  /* ---- real on-disk builtin form (form-01) end-to-end ---- */
  await t('real form-01 parts on disk verify against recorded size', async () => {
    const fs = require('fs'); const path = require('path');
    const kb = require('../data/merged-v4.json');
    const form = kb.general.forms.find((f) => f.id === 'form-01');
    assert(form && form.size > 0 && form.parts.length >= 2, 'form-01 fixture');
    global.fetch = async (url) => {
      const name = decodeURIComponent(url.split('file=')[1] || '');
      const fp = path.join(__dirname, '..', 'vercel-site', 'forms', name);
      if (!fs.existsSync(fp)) return resp({ ok: false, status: 404 });
      const buf = fs.readFileSync(fp);
      return resp({ body: buf, text: buf.toString('utf8'), contentLength: buf.length });
    };
    const blob = await WEForms.downloadBuiltin(form);
    assert.strictEqual(blob.size, form.size);
    assert.strictEqual(downloads.length, 1);
  });

  console.log('forms-integrity: ' + passed + '/' + (passed + failed) + ' passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
