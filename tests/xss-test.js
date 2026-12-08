/* XSS hardening tests — jsdom-free string assertions. Run: node tests/xss-test.js
   Covers: (1) the canonical esc()/safeUrl() escapers extracted from app-v2-source.js,
   (2) the chat render path (Chat.answer -> pkgLine/compareAnswer/srcLine) with
   attacker-controlled package names and a javascript: official_url,
   (3) source assertions for the app card templates — app-v2-source.js is a DOM
   IIFE that runs init() on load, so its card renderers cannot be harnessed
   without a DOM; their exact templates are asserted instead. */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

const storeMap = {};
global.localStorage = {
  getItem: k => (k in storeMap ? storeMap[k] : null),
  setItem: (k, v) => { storeMap[k] = String(v); },
  removeItem: k => { delete storeMap[k]; }
};
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });

const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
require(path.join(ROOT, 'vercel-site/js/search.js'));
require(path.join(ROOT, 'vercel-site/js/advisor.js'));
const Chat = require(path.join(ROOT, 'vercel-site/js/chat.js'));

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra ? '— ' + extra : ''); }
}

const PAYLOAD = '<img src=x onerror=alert(1)>';

/* ---- (1) escaper unit assertions (extracted from the shipped source) ---- */
const appSrc = fs.readFileSync(path.join(ROOT, 'app-v2-source.js'), 'utf8');
function extractFn(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start === -1) throw new Error(name + ' not found');
  const end = src.indexOf('\n  }', start);
  if (end === -1) throw new Error(name + ' end not found');
  return src.slice(start, end + 4);
}
const helpers = new Function(extractFn(appSrc, 'esc') + '\n' + extractFn(appSrc, 'safeUrl') + '\nreturn { esc: esc, safeUrl: safeUrl };')();
const esc = helpers.esc, safeUrl = helpers.safeUrl;

check('esc: no raw <img', !esc(PAYLOAD).includes('<img'), esc(PAYLOAD));
check('esc: payload neutralized to &lt;img', esc(PAYLOAD).includes('&lt;img'), esc(PAYLOAD));
check('esc: escapes & < > " \'', esc('&<>"\'') === '&amp;&lt;&gt;&quot;&#39;', esc('&<>"\''));
check('esc: null/undefined -> empty', esc(null) === '' && esc(undefined) === '');
check('safeUrl: javascript: -> #', safeUrl('javascript:alert(1)') === '#', safeUrl('javascript:alert(1)'));
check('safeUrl: data: -> #', safeUrl('data:text/html,<script>alert(1)</script>') === '#');
check('safeUrl: tab-obfuscated scheme -> #', safeUrl('java\tscript:alert(1)') === '#', safeUrl('java\tscript:alert(1)'));
check('safeUrl: https kept + quote-escaped', safeUrl('https://example.com/?q="x"') === 'https://example.com/?q=&quot;x&quot;', safeUrl('https://example.com/?q="x"'));
check('safeUrl: relative kept', safeUrl('/systems/we-space') === '/systems/we-space');

/* chat.js carries its own copy of the escaper + safeUrl (same implementation) */
const chatSrc = fs.readFileSync(path.join(ROOT, 'vercel-site/js/chat.js'), 'utf8');
const chatHelpers = new Function(extractFn(chatSrc, 'esc') + '\n' + extractFn(chatSrc, 'safeUrl') + '\nreturn { esc: esc, safeUrl: safeUrl };')();
check('chat esc: no raw <img', !chatHelpers.esc(PAYLOAD).includes('<img'), chatHelpers.esc(PAYLOAD));
check('chat safeUrl: javascript: -> #', chatHelpers.safeUrl('javascript:alert(1)') === '#');

/* ---- (3) app card template source assertions (DOM IIFE: not harnessable) ---- */
function fnSlice(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start === -1) return '';
  const next = src.indexOf('\n  function ', start + 10);
  return src.slice(start, next === -1 ? src.length : next);
}
const fullCard = fnSlice(appSrc, 'fullPkgCard');
/* name renders through dtk() (text-editing annotation) which escapes via
   esc() internally — accept either form, and prove dtk escapes below */
check('fullPkgCard: name escaped', fullCard.includes('esc(e.name)') || fullCard.includes("dtk('pkg:' + p.id + ':name', e.name)"));
check('dtk escapes its text', /function dtk\(key, text, slice\) \{[^}]*esc\(/.test(appSrc));
check('fullPkgCard: ids escaped', fullCard.includes('esc(p.id)'));
check('fullPkgCard: no raw e.name interpolation', !fullCard.includes('+ e.name +'));
const pkgCard = fnSlice(appSrc, 'pkgCard');
check('pkgCard: id escaped', pkgCard.includes('esc(p.id)'));
const openDetail = fnSlice(appSrc, 'openDetail');
check('openDetail: template present', openDetail.length > 0);
check('app: official urls go through safeUrl', appSrc.includes('safeUrl(sys.official_url)') || appSrc.includes('safeUrl(e.official_url)') || appSrc.includes('safeUrl(p.official'));
check('chat: official urls go through safeUrl', chatSrc.includes('safeUrl(sys.official_url)') && chatSrc.includes('safeUrl(main.sys.official_url)'));

/* ---- (2) chat render path with attacker-controlled data ---- */
(async () => {
  await S.loadKnowledge();
  const systems = (S.state.K && S.state.K.systems) || [];
  const space = systems.find(s => s.id === 'we-space');
  check('fixture: we-space system found', !!space);
  const p250 = space && (space.packages || []).find(p => p.id === 'space-super-250');
  const p400 = space && (space.packages || []).find(p => p.id === 'space-super-400');
  check('fixture: space-super-250/400 found', !!p250 && !!p400);
  if (!p250 || !p400) { console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(1); }

  p250.name = 'SUPER 250 ' + PAYLOAD;
  p400.name = 'SUPER 400 <svg onload=alert(2)>';
  space.official_url = 'javascript:alert(1)';
  if (S.refreshIndex) S.refreshIndex();

  const r1 = Chat.answer(S, 'سعر SUPER 250', {});
  const h1 = (r1 && r1.html) || '';
  check('render price: output produced', h1.length > 0);
  check('render price: contains &lt;img', h1.includes('&lt;img'), h1.slice(0, 200));
  check('render price: no raw <img src=x onerror', !h1.includes('<img src=x onerror'), h1.slice(0, 200));
  check('render price: no javascript: href', !h1.includes('javascript:'), h1.slice(0, 200));

  /* the system-list path appends offLink(sys) — the javascript: official_url must be neutralized */
  const r3 = Chat.answer(S, 'قولي باقات WE Space', {});
  const h3 = (r3 && r3.html) || '';
  check('render list: output produced', h3.length > 0);
  check('render list: no javascript: href', !h3.includes('javascript:'), h3.slice(0, 300));
  check('render list: official link neutralized to #', h3.includes('href="#"'), h3.slice(0, 300));
  check('render list: no raw <img src=x onerror', !h3.includes('<img src=x onerror'), h3.slice(0, 200));

  const r2 = Chat.answer(S, 'قارن SUPER 250 مع SUPER 400', {});
  const h2 = (r2 && r2.html) || '';
  check('render compare: output produced', h2.length > 0);
  check('render compare: no raw <img src=x onerror', !h2.includes('<img src=x onerror'), h2.slice(0, 200));
  check('render compare: no raw <svg onload', !h2.includes('<svg onload'), h2.slice(0, 200));
  check('render compare: names escaped (&lt;img/&lt;svg)', h2.includes('&lt;img') && h2.includes('&lt;svg'), h2.slice(0, 300));
  const verdictAt = h2.indexOf('الخلاصة');
  check('render compare: verdict names escaped', verdictAt === -1 || !h2.slice(verdictAt).includes('<img'), verdictAt === -1 ? 'no verdict block' : h2.slice(verdictAt, verdictAt + 200));

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERROR', e && e.stack || e); process.exit(1); });
