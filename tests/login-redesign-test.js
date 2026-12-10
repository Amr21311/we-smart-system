/* login-redesign-test (2026-12-10): static guarantees for the premium
   login redesign — Amr's reference strings with corrected spelling,
   auth behavior preserved, remember-me stores the username ONLY,
   forgot-password is honest guidance (no faked reset flow), and the
   login CSS honors the standing floors (>=11px fonts, >=44px touch).
   Live measured numbers live in tests/login-redesign-probe.js.
   Run: node tests/login-redesign-test.js */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const appSrc = fs.readFileSync(path.join(ROOT, 'app-v2-source.js'), 'utf8');
const authSrc = fs.readFileSync(path.join(ROOT, 'vercel-site/js/auth.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'vercel-site/css/style.css'), 'utf8');
let pass = 0, fail = 0;
function t(name, cond, extra) { if (cond) pass++; else { fail++; console.log('FAIL:', name, extra || ''); } }

/* isolate the renderLogin block for scoped assertions */
const liStart = appSrc.indexOf('function renderLogin(el)');
const liEnd = appSrc.indexOf('/* ---------- dashboard ---------- */', liStart);
const loginBlock = appSrc.slice(liStart, liEnd);
t('renderLogin block found', liStart > 0 && liEnd > liStart);

/* reference strings, spelling corrected (image errors NOT reproduced) */
t('motto present', loginBlock.includes('معًا نحقق المزيد من النجاح'));
t('security line with correct hamza-madda', loginBlock.includes('بياناتك آمنة معنا'));
t('image spelling error «أمنة» absent', !appSrc.includes('بياناتك أمنة'));
t('official-site line correct', loginBlock.includes('تأكد من أنك تستخدم الموقع الرسمي لشركة WE'));
t('no double-dot punctuation in login copy', !/معًا \.\./.test(loginBlock) && !loginBlock.includes('النجاح ..'));
t('subtitle present', loginBlock.includes('منصة موظفي مبيعات WE'));
t('footer present', loginBlock.includes('Internal Employee Platform'));
t('welcome present', loginBlock.includes('Welcome to'));
t('neutral employee hint preserved', loginBlock.includes('الموظفون يدخلون ببيانات العرض الخاصة بهم'));
t('english-keyboard hint preserved', loginBlock.includes('تأكد إن الكيبورد إنجليزي — كلمة السر حساسة للحروف الكبيرة والصغيرة.'));

/* auth behavior preserved */
t('server-first A.login call preserved', loginBlock.includes("A.login($('#liUser').value, $('#liPass').value)"));
t('loading label preserved', loginBlock.includes('جارٍ تسجيل الدخول…'));
t('success knowledge flow preserved', loginBlock.includes('ensureKnowledge()') && loginBlock.includes("go('dashboard')"));
t('eye toggle aria pattern preserved', loginBlock.includes('id="liShow" title="إظهار كلمة السر" aria-label="إظهار كلمة السر" aria-pressed="false"') && loginBlock.includes("shown ? 'إخفاء كلمة السر' : 'إظهار كلمة السر'"));
t('labels keep explicit for=', loginBlock.includes('<label class="lbl" for="liUser">') && loginBlock.includes('<label class="lbl" for="liPass">'));
t('auth.js locked-countdown error intact', authSrc.includes('محاولات دخول غلط كتير — الدخول مقفول مؤقتًا. جرّب بعد '));
t('auth.js wrong-credentials error intact', authSrc.includes('بيانات الدخول غير صحيحة — تأكد إن الكيبورد إنجليزي'));
t('auth.js trims username (space-trim preserved)', authSrc.includes("String(user == null ? '' : user).trim()"));
t('form submit wired', loginBlock.includes("$('#liForm').addEventListener('submit'"));
t('error region is live', loginBlock.includes('id="liErr" aria-live="polite"') && loginBlock.includes('role="alert"'));

/* remember-me: username only, never the password */
t('remember key defined', loginBlock.includes("REMEMBER_USER_KEY = 'wesmart.rememberUser'") || appSrc.includes("var REMEMBER_USER_KEY = 'wesmart.rememberUser';"));
t('remember stores trimmed username', /localStorage\.setItem\(REMEMBER_USER_KEY, String\(\$\('#liUser'\)\.value \|\| ''\)\.trim\(\)\)/.test(loginBlock));
t('remember never stores password', !/localStorage\.setItem\([^)]*(liPass|password)/i.test(loginBlock));
t('remember prefill on render', loginBlock.includes('value="\' + esc(savedUser) + \'"') && loginBlock.includes('rememberedUser()'));
t('unchecking forgets immediately', loginBlock.includes('localStorage.removeItem(REMEMBER_USER_KEY)'));

/* forgot password: honest guidance, no faked flow */
t('forgot button present', loginBlock.includes('نسيت كلمة المرور؟'));
t('forgot guidance honest', loginBlock.includes('لإعادة تعيين كلمة السر، تواصل مع مدير النظام.'));
t('no fake reset endpoint', !/api\/(reset|forgot)/.test(loginBlock) && !loginBlock.includes('إرسال رابط'));

/* no support link (none exists in project — brief condition) */
t('no invented support button', !loginBlock.includes('للدعم الفني') && !loginBlock.includes('support'));

/* CSS floors inside the login redesign block */
const cssStart = css.indexOf('/* ===== login redesign 2026-12-10');
t('login CSS block found', cssStart > 0);
const loginCss = css.slice(cssStart);
const fontSizes = [...loginCss.matchAll(/font-size:([\d.]+)px/g)].map(m => parseFloat(m[1]));
t('login CSS: every font-size >= 11px', fontSizes.length > 0 && Math.min(...fontSizes) >= 11, 'min=' + Math.min(...fontSizes));
t('login CSS: submit >=44px', /\.login-btn\{[^}]*min-height:54px/.test(loginCss));
t('login CSS: eye toggle 48px', /\.login-eye\{[^}]*width:48px;height:48px/.test(loginCss));
t('login CSS: forgot >=44px', /\.login-forgot\{min-height:44px/.test(loginCss));
t('login CSS: remember >=44px', /\.login-remember\{[^}]*min-height:44px/.test(loginCss));
t('login CSS: inputs >=52px + 16px text', /\.login-field input\{[^}]*min-height:52px/.test(loginCss) && /\.login-field input\{[^}]*font-size:16px/.test(loginCss));
t('login CSS: gradient submit', /\.login-btn\{[^}]*linear-gradient\(135deg,#5125A8,#7029C7 55%,#B52A86\)/.test(loginCss));
t('login CSS: dark theme card', /html\[data-theme="dark"\] \.login-card\{background:#211D33/.test(loginCss));
t('login CSS: loading spinner state', loginCss.includes('.login-btn.is-loading .login-btn-spin{display:block}'));
t('login CSS: no external assets', !/url\(https?:/.test(loginCss) && !/@import/.test(loginCss));
t('gate-required loginwrap prefix kept', /\.loginwrap\{min-height:100dvh;display:flex;align-items:center;justify-content:center/.test(css));
t('gate-required login-card prefix kept', /\.login-card\{width:100%;max-width:430px/.test(css));

console.log('login-redesign-test: ' + pass + '/' + (pass + fail) + ' passed');
process.exit(fail ? 1 : 0);
