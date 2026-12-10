/* Shared headless-Chrome harness for the permanent boot tests
   (boot-fresh-test.js, boot-sw-heal-test.js). Serves vercel-site/
   with the REAL headers from vercel.json (CSP included — the Phase 9
   probe server omitted CSP, which is how the blob: regression
   shipped) and drives Chrome over CDP with a fresh profile. */
'use strict';
const fs = require('fs'); const path = require('path'); const http = require('http');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'); const SITE = path.join(ROOT, 'vercel-site');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.mjs': 'text/javascript' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function realHeaders() {
  const vj = JSON.parse(fs.readFileSync(path.join(SITE, 'vercel.json'), 'utf8'));
  const bySource = [];
  (vj.headers || []).forEach(h => {
    const map = {};
    (h.headers || []).forEach(x => { map[x.key] = x.value; });
    bySource.push({ source: h.source, map });
  });
  return function headersFor(url) {
    const out = {};
    bySource.forEach(({ source, map }) => {
      let match = false;
      if (source === '/(.*)') match = true;
      else if (source.endsWith('(.*)')) match = url.startsWith(source.slice(0, -4));
      else if (source.startsWith('/(')) match = source.slice(2, -1).split('|').some(s => url === '/' + s);
      else match = url === source;
      if (match) Object.assign(out, map);
    });
    return out;
  };
}

function findChrome() {
  const candidates = [
    process.env.CHROME_BIN,
    path.join(ROOT, '..', 'tools', 'pptr', 'chrome-headless-shell', 'linux-158.0.8127.107', 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
    path.join(process.env.HOME || '', '.cache', 'puppeteer', 'chrome-headless-shell', 'linux-158.0.8127.91', 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
    '/opt/meta-chromium/chrome'
  ].filter(Boolean);
  for (const c of candidates) { try { if (fs.existsSync(c)) return c; } catch (e) {} }
  return null;
}

/* opts: { mutate(reqUrl, buf) -> buf|null, swStamp: () -> string|null,
   headersOverride(url, headers) -> headers } */
function makeServer(opts) {
  opts = opts || {};
  const headersFor = realHeaders();
  function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }
  const server = http.createServer((req, res) => {
    const raw = decodeURIComponent(req.url); let url = raw.split('?')[0];
    if (url === '/') url = '/index.html';
    if (url === '/api/data') { json(res, 401, { ok: false, reason: 'unauthorized' }); return; }
    if (url === '/api/login') { json(res, 401, { ok: false, reason: 'bad_credentials' }); return; }
    if (url === '/api/icon') { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(fs.readFileSync(path.join(SITE, 'icon-192.png'))); return; }
    if (url.startsWith('/api/')) { json(res, 401, { ok: false }); return; }
    let headers = headersFor(url);
    if (opts.headersOverride) headers = opts.headersOverride(url, headers) || headers;
    if (url === '/sw.js' && opts.swStamp) {
      let sw = fs.readFileSync(path.join(SITE, 'sw.js'), 'utf8');
      sw = sw.replace(/var CACHE = 'wesmart-[^']*';/, "var CACHE = '" + opts.swStamp() + "';");
      res.writeHead(200, Object.assign({ 'Content-Type': 'text/javascript' }, headers)); res.end(sw); return;
    }
    const fp = path.join(SITE, url);
    fs.readFile(fp, (err, buf) => {
      if (err) { res.writeHead(404, headers); res.end('nf'); return; }
      if (opts.mutate) { const m = opts.mutate(url, buf); if (m) buf = m; }
      res.writeHead(200, Object.assign({ 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' }, headers));
      res.end(buf);
    });
  });
  return server;
}

async function launchChrome(port) {
  const CHROME = findChrome();
  if (!CHROME) throw new Error('headless Chrome not found (set CHROME_BIN) — boot tests require a real browser');
  const args = ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=/tmp/boot-test-chrome-' + Date.now() + '-' + port, '--window-size=390,844'];
  if (!CHROME.includes('headless-shell')) args.push('--headless=new');
  args.push('about:blank');
  const chrome = spawn(CHROME, args, { stdio: 'ignore' });
  let wsUrl = null;
  for (let i = 0; i < 80 && !wsUrl; i++) { try { wsUrl = (await (await fetch('http://127.0.0.1:' + port + '/json/version')).json()).webSocketDebuggerUrl; } catch (e) { await sleep(200); } }
  if (!wsUrl) { chrome.kill('SIGKILL'); throw new Error('chrome CDP not reachable'); }
  const ws = new WebSocket(wsUrl); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pending = new Map();
  const problems = { csp: [], exceptions: [], consoleErrors: [], netFails: [] };
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); return; }
    if (m.method === 'Runtime.exceptionThrown') problems.exceptions.push(JSON.stringify(m.params.exceptionDetails).slice(0, 300));
    if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'assert')) {
      const txt = (m.params.args || []).map(a => a.value || a.description || '').join(' ');
      if (!/fonts\.googleapis|fonts\.gstatic/.test(txt)) problems.consoleErrors.push(txt.slice(0, 300));
    }
    if (m.method === 'Log.entryAdded') {
      const t = m.params.entry.text || '';
      if (/Content Security Policy|Refused to/.test(t)) problems.csp.push(t.slice(0, 300));
      else if (m.params.entry.level === 'error' && !/fonts\.googleapis|fonts\.gstatic|ERR_TUNNEL|ERR_FAILED.*fonts/.test(t + (m.params.entry.url || '')) && !/Failed to load resource/.test(t)) problems.consoleErrors.push(t.slice(0, 300));
    }
    if (m.method === 'Network.loadingFailed') {
      const u = m.params.requestId || '';
      if (!/fonts/.test(u)) problems.netFails.push(m.params.errorText + ' ' + m.params.type);
    }
  };
  function send(method, params, sessionId) { return new Promise((res, rej) => { const i = ++id; const to = setTimeout(() => { pending.delete(i); rej(new Error('CDP timeout ' + method)); }, 20000); pending.set(i, { res: v => { clearTimeout(to); res(v); }, rej: e => { clearTimeout(to); rej(e); } }); ws.send(JSON.stringify({ id: i, method, params: params || {}, ...(sessionId ? { sessionId } : {}) })); }); }
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  await S('Page.enable'); await S('Runtime.enable'); await S('Network.enable'); await S('Log.enable');
  async function evl(expr) { const r = await S('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 300)); return r.result.value; }
  async function waitLogin(timeoutMs) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const st = await evl("({login:!!document.getElementById('liBtn'),booted:!!window.__wesmartBooted,recovery:!!document.getElementById('bootReset')})").catch(() => null);
      if (st && st.login && st.booted) return Date.now() - t0;
      await sleep(200);
    }
    return -1;
  }
  return { chrome, S, evl, waitLogin, problems, sleep };
}

module.exports = { makeServer, launchChrome, sleep, SITE, ROOT };
