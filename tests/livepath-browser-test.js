/* Live-path browser battery (Runtime Integrity brief): drives the REAL
   built site (js/min/* + app parts + SW) in headless Chrome against a
   stub API serving the real KB envelope, and asserts the acceptance
   answers through the actual UI path — fresh conversation, old
   Indigo-context conversation, refresh without cache clear, SW
   generation transition, repeat question, category switch, negation,
   user correction. Engine-green is not enough; this is the path Amr's
   phone exercises. Run: node tests/livepath-browser-test.js */
'use strict';
const fs = require('fs'); const path = require('path'); const http = require('http'); const crypto = require('crypto');
const { makeServer: _unused, launchChrome, sleep, SITE, ROOT } = require('./boot-cdp-lib');

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + String(extra).slice(0, 240) : ''); }
}

const kbClient = JSON.parse(fs.readFileSync(path.join(SITE, 'api/_client-kb.json'), 'utf8'));
const buildMeta = JSON.parse(fs.readFileSync(path.join(SITE, 'build.json'), 'utf8'));
let swStamp = 'wesmart-20261210135156'; /* start on the OLD generation */
const traces = [];

function makeLiveServer() {
  const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
  return http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    const q = new URL(req.url, 'http://x').searchParams;
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    if (url === '/api/data') {
      if (q.get('part') === 'all') {
        return json(200, { ok: true, kb_version: kbClient.kb_version_base, sha256: kbClient.sha256, chars: kbClient.text.length, text: kbClient.text, coach: kbClient.coach, build: buildMeta.build, builtAt: buildMeta.builtAt });
      }
      return json(200, { ok: true, kb_version: kbClient.kb_version_base, sha256: kbClient.sha256, chars: kbClient.text.length, parts: [] });
    }
    if (url === '/api/chat') return json(200, { ok: false, reason: 'no_key', build: buildMeta.build });
    if (url === '/api/trace') {
      if (req.method === 'POST') {
        let b = ''; req.on('data', c => { b += c; }); req.on('end', () => { try { traces.push(JSON.parse(b).trace); } catch (e) {} json(200, { ok: true }); });
        return;
      }
      return json(200, { ok: true, traces: traces.map(t => ({ requestId: t.requestId, question: t.question })) });
    }
    if (url === '/api/runtime') return json(200, { ok: true, runtime: { backendBuild: buildMeta.build, builtAt: buildMeta.builtAt, kbVersion: kbClient.kb_version_base, storageBackend: 'stub', health: { ok: true, checkedAt: new Date().toISOString() } } });
    if (url === '/api/icon') { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(fs.readFileSync(path.join(SITE, 'icon-192.png'))); return; }
    if (url.startsWith('/api/')) return json(404, { ok: false });
    if (url === '/sw.js') {
      let sw = fs.readFileSync(path.join(SITE, 'sw.js'), 'utf8');
      sw = sw.replace(/var CACHE = 'wesmart-[^']*';/, "var CACHE = '" + swStamp + "';");
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-cache' }); res.end(sw); return;
    }
    const fp = path.join(SITE, url === '/' ? '/index.html' : url);
    fs.readFile(fp, (err, buf) => {
      if (err) { res.writeHead(404); res.end('nf'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': url.endsWith('.json') ? 'no-cache' : 'no-cache' });
      res.end(buf);
    });
  });
}

(async () => {
  const server = makeLiveServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const BASE = 'http://127.0.0.1:' + server.address().port + '/';
  const { chrome, S, evl } = await launchChrome(9341);
  try {
    await S('Page.navigate', { url: BASE });
    await sleep(2500);
    const tok = Buffer.from(JSON.stringify({ v: 2, role: 'admin', exp: Math.floor(Date.now() / 1000) + 3600, jti: 'livepath-test' })).toString('base64url') + '.stub';
    await evl("sessionStorage.setItem('wesmart.token', " + JSON.stringify(tok) + "); localStorage.setItem('wesmart.theme', JSON.stringify('light')); location.reload();");
    await sleep(3500);
    const bootState = await evl("({login:!!document.getElementById('liBtn'),booted:!!window.__wesmartBooted,txt:document.body?document.body.innerText.slice(0,160):''})").catch(() => null);
    check('app boots past login with injected session', !!(bootState && !bootState.login), JSON.stringify(bootState));
    await evl("location.hash='#assistant';");
    await sleep(2000);
    check('assistant opens', await evl("!!document.getElementById('chatBox')"));

    async function ask(q) {
      const before = await evl("document.querySelectorAll('#chatBox .msg.bot').length");
      await evl("var i=document.getElementById('chatInput'); i.focus(); i.value=" + JSON.stringify(q) + "; document.getElementById('chatSend').click();");
      const t0 = Date.now();
      while (Date.now() - t0 < 15000) {
        const n = await evl("document.querySelectorAll('#chatBox .msg.bot').length");
        if (n > before) {
          await sleep(700);
          return await evl("var ms=document.querySelectorAll('#chatBox .msg.bot'); ms[ms.length-1].textContent.replace(/\\s+/g,' ').trim();");
        }
        await sleep(250);
      }
      return '';
    }

    /* 1) brand-new conversation */
    let a = await ask('اغلى نظام فاتوره');
    check('LIVE fresh Q1 → Gold 2300 2,847/1,697 no Indigo', a.includes('2,847') && a.includes('1,697') && !a.includes('Indigo'), a);
    /* 7) same question repeated */
    a = await ask('اغلى نظام فاتوره');
    check('LIVE repeat Q1 stable', a.includes('2,847') && !a.includes('Indigo'), a);
    /* category switch under priciest context → priciest home */
    a = await ask('طب ونت البيت؟');
    check('LIVE topic switch (priciest ctx) → ELITE 3,990', a.includes('ELITE') && a.includes('3,990'), a);
    /* follow-up flip to cheapest, then switch keeps cheapest metric */
    a = await ask('اغلى نظام فاتوره');
    a = await ask('طب وارخص واحد؟');
    check('LIVE follow-up cheapest → 383', a.includes('383'), a);
    a = await ask('طب ونت البيت؟');
    check('LIVE topic switch (cheapest ctx) → cheapest home, no Gold', (a.includes('171') || a.includes('WE Air')) && !a.includes('2,847'), a);
    /* 9) negation */
    a = await ask('مش عايز فاتورة، عايز كارت');
    check('LIVE negation → no bill winner 2,847', !a.includes('2,847'), a);
    /* 10) user correction */
    a = await ask('لا قصدي نت بيت مش موبايل');
    check('LIVE correction → home internet, no mobile Gold', (a.includes('إنترنت منزلي') || a.includes('SUPER') || a.includes('WE Air')) && !a.includes('2,847'), a);
    /* Q9 staff price */
    a = await ask('سعر WE Gold 600 كام قبل وبعد خصم الموظفين');
    check('LIVE Q9 staff 452.41 never computed', a.includes('452.41') && !a.includes('375.93') && !a.includes('376.20'), a);
    /* Q4 GF refusal */
    a = await ask('عاوز ابيع باقة تيليفونت لعميل');
    check('LIVE Q4 Telephonet refusal + OneHome', a.includes('موقوفة') && a.includes('OneHome'), a);

    /* 2) old Indigo-context conversation: seed GF context then ask Q1 */
    a = await ask('سعر Indigo Open كام');
    check('LIVE GF price reference-only', a.includes('موقوف') || a.includes('Grandfather'), a);
    a = await ask('اغلى نظام فاتوره');
    check('LIVE Q1 after Indigo context → Gold 2300, no leak', a.includes('2,847') && !a.includes('Indigo Open — فاتورة مفتوحة'), a);

    /* 3) refresh without cache clear */
    await S('Page.reload', {});
    await sleep(3000);
    await evl("location.hash='#assistant';");
    await sleep(1200);
    a = await ask('اغلى انترنت منزلى');
    check('LIVE after refresh Q3 → ELITE 3,990', a.includes('ELITE') && a.includes('3,990'), a);

    /* 4) SW generation transition: bump stamp, reload, answers stay correct */
    swStamp = buildMeta.build;
    await S('Page.reload', {});
    await sleep(3500);
    await evl("location.hash='#assistant';");
    await sleep(1200);
    a = await ask('اغلى نظام فاتوره');
    check('LIVE after SW transition Q1 → Gold 2300', a.includes('2,847') && !a.includes('Indigo'), a);

    /* traces were emitted with request ids */
    check('LIVE traces emitted', traces.length >= 5 && traces.every(t => t.requestId), 'traces=' + traces.length);
    check('LIVE trace carries build identity', traces.some(t => t.beBuild === buildMeta.build || t.feBuild === buildMeta.build), JSON.stringify(traces[0] && { fe: traces[0].feBuild, be: traces[0].beBuild }));
  } finally {
    try { chrome.kill('SIGKILL'); } catch (e) {}
    server.close();
  }
  console.log('livepath-browser: ' + pass + ' pass, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('livepath error:', e && e.message || e); process.exit(1); });
