/* Global Design System 2026-12-10 — permanent checks:
   GD tokens exist, white-on-gradient contrast >= 4.5 for text stops,
   ring/empty/skeleton components present in CSS, target hero wired
   in app source with honest no-target state. */
'use strict';
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(ROOT, 'vercel-site/css/style.css'), 'utf8');
const app = fs.readFileSync(path.join(ROOT, 'app-v2-source.js'), 'utf8');
let pass = 0, fail = 0;
function ok(cond, name) { if (cond) { pass++; } else { fail++; console.log('FAIL:', name); } }
function lum(hex) { const c = [1,3,5].map(i => parseInt(hex.substr(i,2),16)/255).map(v => v<=0.03928? v/12.92 : Math.pow((v+0.055)/1.055,2.4)); return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2]; }
function ratio(a,b){ const l1=lum(a),l2=lum(b); return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05); }
['--gd-grad','--gd-lav','--gd-ring','--gd-radius','--gd-shadow'].forEach(t => ok(css.includes(t), 'token ' + t));
['.gd-ring{','.gd-target-hero{','.gd-empty{','.gd-skel{','.gd-src{','.gd-offer-head{','.gd-gold{'].forEach(c => ok(css.includes(c), 'component ' + c));
['#3D1B7E','#5125A8','#7029C7'].forEach(s => ok(ratio('#FFFFFF', s) >= 4.5, 'white on ' + s + ' = ' + ratio('#FFFFFF', s).toFixed(2)));
ok(ratio('#242331','#FFFFFF') >= 4.5, 'body text on surface');
ok(ratio('#5125A8','#F3EFFC') >= 4.5, 'primary text on lavender = ' + ratio('#5125A8','#F3EFFC').toFixed(2));
ok(ratio('#2B1B00','#E8B83A') >= 4.5, 'gold text = ' + ratio('#2B1B00','#E8B83A').toFixed(2));
ok(app.includes('gd-target-hero'), 'target hero wired');
ok(app.includes("'بدون تارجت'"), 'honest no-target state in rings');
ok(app.includes('role="progressbar"'), 'rings are real progressbars');
ok(app.includes('gd-empty'), 'offers empty state uses GD');
ok(app.includes('gd-src'), 'chat source chip uses GD');
ok(!/font-size:\s*([0-9]|10)px/.test(css.slice(css.indexOf('GLOBAL DESIGN SYSTEM'))), 'no sub-11px font in GD layer');

const idx = fs.readFileSync(path.join(ROOT, 'vercel-site/index.html'), 'utf8');
ok(idx.includes('id="themeBtn"'), 'theme toggle in header');
ok(css.includes('header.topbar #themeBtn{display:inline-flex !important'), 'theme toggle always visible rule');
ok(css.includes('min-width:44px;min-height:44px;flex:0 0 auto'), 'theme toggle >=44px no shrink');
ok(ratio('#F2F0F7','#1D1B29') >= 4.5, 'dark: text on surface = ' + ratio('#F2F0F7','#1D1B29').toFixed(2));
ok(ratio('#BDB8CC','#1D1B29') >= 4.5, 'dark: secondary on surface = ' + ratio('#BDB8CC','#1D1B29').toFixed(2));
ok(ratio('#C4B0FF','#221740') >= 4.5, 'dark: primary-text on GD lavender = ' + ratio('#C4B0FF','#221740').toFixed(2));
ok(ratio('#FFFFFF','#5125A8') >= 4.5, 'dark: white on primary = ' + ratio('#FFFFFF','#5125A8').toFixed(2));
ok(css.includes('[data-theme="dark"]'), 'dark theme tokens present');

console.log(`global-design: ${pass}/${pass+fail}`);
process.exit(fail ? 1 : 0);
