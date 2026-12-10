/* login-redesign-probe (2026-12-10, PERMANENT gate test): real
   headless Chrome + real vercel.json headers. Measures the redesigned
   login page at 360/390/430/tablet/desktop in light+dark:
   scrollWidth vs clientWidth (zero horizontal overflow), minimum
   computed font size (>=11px), touch targets (>=44px), WCAG contrast
   of every login text (>=4.5:1, gradients judged by their worst
   stop), card/footer/brand intersection = 0, hit-tests, RTL, plus
   interactions: eye toggle, honest forgot guidance, failed-login
   error + loading state, remember-me username-only persistence.
   Screenshots land in redesign-scratch/login-redesign-shots/.
   Run: node tests/login-redesign-probe.js */
'use strict';
const fs = require('fs');
const path = require('path');
const { makeServer, launchChrome, sleep, ROOT } = require('./boot-cdp-lib');
let pass = 0, fail = 0;
const lines = [];
function t(name, cond, extra) {
  if (cond) { pass++; lines.push('PASS ' + name + (extra ? ' :: ' + extra : '')); }
  else { fail++; lines.push('FAIL ' + name + (extra ? ' :: ' + extra : '')); console.log('FAIL:', name, extra || ''); }
}

const MEASURE = `(() => {
  function parseRGB(s){ const m=String(s).match(/rgba?\\(([^)]+)\\)/); if(!m) return null; const p=m[1].split(',').map(x=>parseFloat(x)); return {r:p[0],g:p[1],b:p[2],a:(p.length>3?p[3]:1)}; }
  function lum(c){ const f=v=>{ v/=255; return v<=0.03928? v/12.92 : Math.pow((v+0.055)/1.055,2.4); }; return 0.2126*f(c.r)+0.7152*f(c.g)+0.0722*f(c.b); }
  function ratio(fg,bg){ const a=lum(fg), b=lum(bg); return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05); }
  function solidBg(el){ let n=el; while(n){ const bg=getComputedStyle(n).backgroundColor; const c=parseRGB(bg); if(c && c.a>0) return c; n=n.parentElement; } return {r:255,g:255,b:255,a:1}; }
  function gradientStops(el){ const img=getComputedStyle(el).backgroundImage||''; const i=img.lastIndexOf('linear-gradient('); const seg=i>=0?img.slice(i):img; const out=[]; const re=/rgba?\\(([^)]+)\\)/g; let m; while((m=re.exec(seg))){ const p=m[1].split(',').map(x=>parseFloat(x)); if(p.length<4||p[3]>=1) out.push({r:p[0],g:p[1],b:p[2],a:1}); } return out; }
  function worstRatio(fg, stops){ let w=99; stops.forEach(s=>{ w=Math.min(w, ratio(fg,s)); }); return w; }
  const q=s=>document.querySelector(s);
  const de=document.documentElement, view=document.getElementById('view');
  const out={};
  out.overflowDoc = de.scrollWidth - de.clientWidth;
  out.overflowView = view.scrollWidth - view.clientWidth;
  out.viewport = {w: de.clientWidth, h: de.clientHeight};
  /* fonts: min computed size among visible text-bearing elements */
  let minFont=99, minFontEl='';
  document.querySelectorAll('.loginwrap *').forEach(el=>{
    if(el.closest('.login-decor')) return;
    const txt=[...el.childNodes].some(n=>n.nodeType===3 && n.textContent.trim());
    if(!txt) return;
    const r=el.getBoundingClientRect(); if(r.width===0||r.height===0) return;
    const fs=parseFloat(getComputedStyle(el).fontSize);
    if(fs<minFont){ minFont=fs; minFontEl=el.className||el.tagName; }
  });
  out.minFont=minFont; out.minFontEl=String(minFontEl).slice(0,40);
  /* touch targets */
  const rect=s=>{ const e=q(s); if(!e) return null; const r=e.getBoundingClientRect(); return {w:Math.round(r.width),h:Math.round(r.height)}; };
  out.touch={ btn:rect('#liBtn'), eye:rect('#liShow'), forgot:rect('#liForgot'), remember:rect('.login-remember'), user:rect('#liUser'), pass:rect('#liPass') };
  /* contrast */
  const cardStops=[solidBg(q('.login-card'))];
  const wrapStops=gradientStops(q('.loginwrap'));
  const btnStops=gradientStops(q('#liBtn'));
  function cr(sel, stops){ const e=q(sel); if(!e) return null; const fg=parseRGB(getComputedStyle(e).color); return Math.round(worstRatio(fg, stops)*100)/100; }
  out.contrast={
    title: cr('.login-title', cardStops), subtitle: cr('.login-subtitle', cardStops),
    motto: cr('.login-motto', cardStops), welcome: cr('.login-welcome', cardStops),
    label: cr('.login-card label.lbl', cardStops), hint: cr('.login-hint', cardStops),
    note: cr('.login-note', cardStops), securityB: cr('.login-security-txt b', cardStops),
    securityS: cr('.login-security-txt span', cardStops), forgot: cr('.login-forgot', cardStops),
    remember: cr('.login-remember', cardStops),
    inputText: cr('#liUser', [solidBg(q('#liUser'))]),
    placeholder: (()=>{ const e=q('#liUser'); const fg=parseRGB(getComputedStyle(e,'::placeholder').color); return Math.round(ratio(fg, solidBg(e))*100)/100; })(),
    btnText: cr('.login-btn-txt', btnStops),
    footer: cr('.login-footer', wrapStops), brandName: cr('.login-brand-name', wrapStops), brandTag: cr('.login-brand-tag', wrapStops)
  };
  /* intersections + hit tests */
  function overlap(a,b){ const x=Math.max(0, Math.min(a.right,b.right)-Math.max(a.left,b.left)); const y=Math.max(0, Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)); return Math.round(x*y); }
  const cardR=q('.login-card').getBoundingClientRect(), footR=q('.login-footer').getBoundingClientRect(), brandR=q('.login-brand').getBoundingClientRect();
  out.intersect={ cardFooter: overlap(cardR,footR), cardBrand: overlap(cardR,brandR) };
  function hit(sel){ const e=q(sel); const r=e.getBoundingClientRect(); const hitEl=document.elementFromPoint(r.left+r.width/2, r.top+r.height/2); return !!(hitEl && (hitEl===e || e.contains(hitEl))); }
  out.hit={ btn: hit('#liBtn'), eye: hit('#liShow'), forgot: hit('#liForgot') };
  out.decorPE = getComputedStyle(q('.login-decor')).pointerEvents;
  out.dir = getComputedStyle(document.body).direction;
  out.inputDir = q('#liUser').getAttribute('dir');
  out.cardW = Math.round(cardR.width);
  out.scrollable = view.scrollHeight > view.clientHeight;
  out.footerBottom = Math.round(footR.bottom);
  out.fitsViewport = footR.bottom <= de.clientHeight + 1 && brandR.top >= -1;
  return out;
})()`;

(async () => {
  const server = makeServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const BASE = 'http://127.0.0.1:' + server.address().port + '/';
  const { chrome, S, evl, waitLogin, problems } = await launchChrome(9371);
  const shotsDir = path.join(ROOT, 'redesign-scratch', 'login-redesign-shots');
  fs.mkdirSync(shotsDir, { recursive: true });
  const viewports = [
    { name: '360', w: 360, h: 740 }, { name: '390', w: 390, h: 844 },
    { name: '430', w: 430, h: 932 }, { name: 'tablet', w: 768, h: 1024 },
    { name: 'desktop', w: 1366, h: 768 }
  ];
  try {
    await S('Page.navigate', { url: BASE });
    t('boot: login within 5s', (await waitLogin(5000)) >= 0);

    for (const theme of ['light', 'dark']) {
      await evl(`localStorage.setItem('wesmart.theme', JSON.stringify('${theme}')); true`);
      await S('Page.reload', {});
      t(theme + ': login after theme reload', (await waitLogin(5000)) >= 0);
      for (const vp of viewports) {
        await S('Emulation.setDeviceMetricsOverride', { width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: vp.w < 768 });
        await sleep(350);
        const m = await evl(MEASURE);
        const tag = theme + '@' + vp.name;
        t(tag + ': zero horizontal overflow', m.overflowDoc <= 0 && m.overflowView <= 0, 'doc=' + m.overflowDoc + ' view=' + m.overflowView + ' vw=' + m.viewport.w);
        t(tag + ': min font >=11px', m.minFont >= 11, 'min=' + m.minFont + 'px (' + m.minFontEl + ')');
        const tch = m.touch;
        t(tag + ': touch targets >=44px', tch.btn.h >= 44 && tch.eye.w >= 44 && tch.eye.h >= 44 && tch.forgot.h >= 44 && tch.remember.h >= 44 && tch.user.h >= 44 && tch.pass.h >= 44, JSON.stringify(tch));
        const bad = Object.entries(m.contrast).filter(([, v]) => v == null || v < 4.5);
        t(tag + ': contrast >=4.5:1 everywhere', bad.length === 0, 'worst=' + JSON.stringify(m.contrast));
        t(tag + ': intersections = 0', m.intersect.cardFooter === 0 && m.intersect.cardBrand === 0, JSON.stringify(m.intersect));
        t(tag + ': hit-tests pass', m.hit.btn && m.hit.eye && m.hit.forgot, JSON.stringify(m.hit));
        t(tag + ': RTL + LTR credential fields', m.dir === 'rtl' && m.inputDir === 'ltr', 'dir=' + m.dir);
        t(tag + ': decor pointer-events none', m.decorPE === 'none');
        if (vp.name === '390' || vp.name === 'tablet' || vp.name === 'desktop') t(tag + ': whole login fits viewport (footer visible, no scroll needed)', m.fitsViewport, 'footerBottom=' + m.footerBottom + ' vh=' + m.viewport.h);
        lines.push('MEASURE ' + tag + ' cardW=' + m.cardW + ' overflowDoc=' + m.overflowDoc + ' minFont=' + m.minFont + ' contrast=' + JSON.stringify(m.contrast) + ' touch=' + JSON.stringify(m.touch));
        if ((vp.name === '390' || vp.name === 'desktop')) {
          const shot = await S('Page.captureScreenshot', { format: 'png' });
          fs.writeFileSync(path.join(shotsDir, 'login-' + theme + '-' + vp.name + '.png'), Buffer.from(shot.data, 'base64'));
        }
      }
    }

    /* interactions at 390 light */
    await evl("localStorage.setItem('wesmart.theme', JSON.stringify('light')); localStorage.removeItem('wesmart.rememberUser'); true");
    await S('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await S('Page.reload', {});
    t('interactions: login ready', (await waitLogin(5000)) >= 0);

    await evl("document.getElementById('liShow').click(); true");
    const eye1 = await evl("({type:document.getElementById('liPass').type,pressed:document.getElementById('liShow').getAttribute('aria-pressed'),label:document.getElementById('liShow').getAttribute('aria-label')})");
    t('eye toggle shows password', eye1.type === 'text' && eye1.pressed === 'true' && eye1.label === 'إخفاء كلمة السر', JSON.stringify(eye1));
    await evl("document.getElementById('liShow').click(); true");
    const eye2 = await evl("({type:document.getElementById('liPass').type,pressed:document.getElementById('liShow').getAttribute('aria-pressed')})");
    t('eye toggle hides again', eye2.type === 'password' && eye2.pressed === 'false', JSON.stringify(eye2));

    await evl("document.getElementById('liForgot').click(); true");
    const fg = await evl("({hidden:document.getElementById('liForgotMsg').hidden,expanded:document.getElementById('liForgot').getAttribute('aria-expanded'),txt:document.getElementById('liForgotMsg').textContent})");
    t('forgot shows honest guidance', fg.hidden === false && fg.expanded === 'true' && fg.txt.includes('تواصل مع مدير النظام'), JSON.stringify(fg));

    /* loading state via delayed stub, then specific failure error */
    await evl("window.__origLogin = WEAuth.login; WEAuth.login = () => new Promise(r => setTimeout(() => r({ok:false, error:'بيانات الدخول غير صحيحة — تأكد إن الكيبورد إنجليزي وإن الحروف الكبيرة والصغيرة مظبوطة، وجرب زرار إظهار كلمة السر.'}), 600)); document.getElementById('liUser').value='WE'; document.getElementById('liPass').value='wrong-pass'; document.getElementById('liBtn').click(); true");
    await sleep(150);
    const loading = await evl("({disabled:document.getElementById('liBtn').disabled,loading:document.getElementById('liBtn').classList.contains('is-loading'),txt:document.querySelector('.login-btn-txt').textContent,busy:document.getElementById('liForm').getAttribute('aria-busy')})");
    t('loading state during auth', loading.disabled === true && loading.loading === true && loading.txt.includes('جارٍ تسجيل الدخول') && loading.busy === 'true', JSON.stringify(loading));
    await sleep(800);
    const failed = await evl("({err:document.getElementById('liErr').textContent,disabled:document.getElementById('liBtn').disabled,txt:document.querySelector('.login-btn-txt').textContent,stored:Object.values(localStorage).join(' ')})");
    t('failed login: specific error + button restored', failed.err.includes('بيانات الدخول غير صحيحة') && failed.disabled === false && failed.txt === 'تسجيل الدخول', JSON.stringify(failed).slice(0, 200));
    t('failed login: password never persisted', !failed.stored.includes('wrong-pass'));

    /* remember-me success path (username only) */
    await evl("WEAuth.login = () => Promise.resolve({ok:true, role:'viewer'}); WEAuth.getSession = () => ({role:'viewer'}); document.getElementById('liRemember').checked = true; document.getElementById('liBtn').click(); true");
    await sleep(900);
    const remembered = await evl("localStorage.getItem('wesmart.rememberUser')");
    t('remember-me stores username on success', remembered === 'WE', String(remembered));
    await evl("WEAuth.login = window.__origLogin; true");
    await S('Page.reload', {});
    t('remember-me: login again after reload', (await waitLogin(5000)) >= 0);
    const prefill = await evl("({v:document.getElementById('liUser').value,checked:document.getElementById('liRemember').checked,pass:document.getElementById('liPass').value})");
    t('remember-me prefills username, password empty', prefill.v === 'WE' && prefill.checked === true && prefill.pass === '', JSON.stringify(prefill));
    await evl("const c=document.getElementById('liRemember'); c.checked=false; c.dispatchEvent(new Event('change')); true");
    const forgotten = await evl("localStorage.getItem('wesmart.rememberUser')");
    t('unchecking remember forgets username', forgotten === null, String(forgotten));

    t('zero CSP violations', problems.csp.length === 0, problems.csp.join(' | ').slice(0, 300));
    t('zero console errors', problems.consoleErrors.length === 0, problems.consoleErrors.join(' | ').slice(0, 300));
    t('zero uncaught exceptions', problems.exceptions.length === 0, problems.exceptions.join(' | ').slice(0, 300));
  } finally {
    chrome.kill('SIGKILL'); server.close();
  }
  fs.writeFileSync(path.join(shotsDir, 'login-redesign-probe-results.txt'), lines.join('\n') + '\n');
  console.log('login-redesign-probe: ' + pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
