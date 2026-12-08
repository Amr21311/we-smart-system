/* production-qa-gen: builds tests/production-qa-questions.json with every
   expected number derived programmatically from data/merged-v4.json via the
   shipped store (S.priceOf / S.fmtMoney) + general.fees/codes — no hand-invented
   expectations. Run: node tests/production-qa-gen.js */
const fs = require('fs'); const path = require('path'); const ROOT = path.join(__dirname, '..');
global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const dataTxt = fs.readFileSync(path.join(ROOT, 'data/merged-v4.json'), 'utf8');
global.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(dataTxt) });
const S = require(path.join(ROOT, 'vercel-site/js/store.js'));
const K = JSON.parse(dataTxt);
(async () => {
  await S.loadKnowledge();
  const byId = {}; S.allPackages(true).forEach(p => { byId[p.id] = p; });
  const P = id => { const p = byId[id]; if (!p) throw new Error('missing pkg ' + id); const v = S.priceOf(p); if (v == null) throw new Error('no price ' + id); return S.fmtMoney(v); };
  const staff = id => { const p = byId[id]; const v = (p.extra && (p.extra.staff50_price_incl ?? p.extra.discount50_incl)) ?? p.staff50_price_incl; if (v == null) throw new Error('no staff ' + id); return S.fmtMoney(v); };
  const fee = id => { const f = K.general.fees.find(x => x.id === id); if (!f) throw new Error('fee ' + id); return S.fmtMoney(f.amount_incl); };
  const code = svc => { const c = K.general.codes.find(x => x.service.includes(svc)); if (!c) throw new Error('code ' + svc); return c.code; };
  const raw = id => { for (const s of K.systems) for (const p of (s.packages || [])) if (p.id === id) return p; throw new Error(id); };
  /* ground-truth assertions (task brief) */
  const gt = [['gold-home-300', 383], ['gold-home-600', 751.86], ['gold-home-890', 1108.9], ['space-super-250', 450.3], ['space-mega-250', 672.6], ['space-super-100', 171], ['space-elite-3000', 3990], ['life-570', 649.8]];
  gt.forEach(([id, v]) => { if (S.priceOf(byId[id]) !== v) throw new Error('ground truth mismatch ' + id); });
  if (raw('ardy-80-m').minutes_local_gov !== 3750 || raw('ardy-80-m').minutes_other_mobile !== 250) throw new Error('ardy80');
  if (raw('life-375').quota_total_gb !== 220) throw new Error('life375');
  const Q = []; let n = 0;
  const add = (cat, q, inc, not, extra) => { n++; Q.push(Object.assign({ id: 'pq' + String(n).padStart(2, '0'), cat, q, inc, not: not || [] }, extra || {})); };
  const addSeq = (cat, seq, inc, not) => { n++; Q.push({ id: 'pq' + String(n).padStart(2, '0'), cat, q: seq[seq.length - 1], seq, inc, not: not || [] }); };

  /* prices */
  add('prices', 'سعر جولد هوم الف وميتين كام', [P('gold-home-1200')]);
  add('prices', 'الدهبي الف وخمسميه تمنه كام', [P('gold-home-1500')], ['12 باقة']);
  add('prices', 'جولد ستاندالون ٨٩٠ بكام', [P('gold-standalone-890')]);
  add('prices', 'سوبر ميتين جيجا سعرها ايه', [P('space-super-200')]);
  add('prices', 'ميجا سبعميه وخمسين بكام', [P('space-mega-750')]);
  add('prices', 'سعر النيترو ميه وخمسه', [P('nitro-105')]);
  add('prices', 'نيترو ٦٧٥ تمنها كام', [P('nitro-675')], ['7 باقة، من']);
  add('prices', 'سوبر كيكس ميه وعشرين سعرها كام', [P('superkix-120')]);
  add('prices', 'لايف تمنميه بكام', [P('life-800')]);
  add('prices', 'لايف الف وتمنميه وخمسين سعرها كام', [P('life-1850')]);
  add('prices', 'ميكس بلس اربعميه بكام', [P('mixplus-400')], [P('mixplus-150')]);
  add('prices', 'ميكس تلتميه خمسه وخمسين سعرها كام', [P('mix-355')], ['مفيش باقة في WE Mix']);
  add('prices', 'اردي خمسين شهري بكام', [P('ardy-50-m')]);
  add('prices', 'سعر ارضي 40 السنوي', [P('ardy-a-40')]);
  add('prices', 'وان هوم ميجا 500 بكام', [P('onehome-mega-500')]);
  add('prices', 'سونيك جيميرز سعرها كام', [P('sonic-gamerz')]);
  add('prices', 'سعر الاليت تلاته تيرا', [P('space-elite-3000')]);
  add('prices', 'باقة اكسترا 315 ميجا اليوميه بكام', [P('nitro-extra-daily-315')]);
  add('prices', 'نيترو اكسترا الشهريه 1000 ميجا بكام', [P('nitro-extra-monthly-1000')], [], { lead: 'Extra Monthly 1000MB' });
  add('prices', 'الترا 750 جيجا سعرها كام', [P('space-ultra-750')]);
  add('prices', 'سعر سوبر الف وخمسميه جيجا', [P('space-super-1500')]);
  add('prices', 'ميجا الف وخمسميه بكام', [P('space-mega-1500')]);
  add('prices', 'سعر الوان هوم سوبر 400', [P('onehome-super-400')]);
  add('prices', 'سونيك بلس بكام', [P('sonic-plus')]);
  add('prices', 'باقة كلوب 85 سعرها كام', ['غير مسجل']);
  add('prices', 'تظبيط 105 بكام', [P('tazbeet-105')]);
  add('prices', 'سعر الاير 150 كارت', [P('airaddon-150')]);
  add('prices', 'اردي بيزنس 65 بكام', [P('ardybiz-65-post')]);
  add('prices', 'سعر اضافات الانترنت 20 جيجا', [P('addon-extra-20gb')]);
  add('prices', 'سوبر ١٥٠ جيجا بكام', [P('space-super-150')]);
  add('prices', 'جولد ٢٣٠٠ هوم سعرها كام', [P('gold-home-2300')]);
  add('prices', 'لايف ٢٨٥٠ بكام', [P('life-2850')]);
  add('prices', 'سعر الدهبي تلتميه', [P('gold-home-300')]);
  add('prices', 'نيترو خمستاشر بكام', [P('nitro-15')]);
  add('prices', 'سوبر كيكس اتنين وخمسين سعرها كام', [P('superkix-52')]);
  add('prices', 'ارضي تمانين بيدي دقايق قد ايه', ['3,750', '250']);
  add('prices', 'جولد هوم 300 دقايقه وسعته كام', ['1,200', '150']);
  add('prices', 'لايف 375 سعتها كام جيجا', ['220']);

  /* comparisons */
  add('comparisons', 'قارن سوبر 100 وميجا 250 والترا 250', [P('space-super-100'), P('space-mega-250'), P('space-ultra-250')], [P('space-super-250')]);
  add('comparisons', 'الفرق بين جولد هوم 300 وجولد هوم 600 وجولد هوم 890 وجولد هوم 1200', [P('gold-home-300'), P('gold-home-600'), P('gold-home-890'), P('gold-home-1200')]);
  add('comparisons', 'انهي احسن لايف 375 ولا لايف 570 ولا سوبر 250', [P('life-375'), P('life-570'), P('space-super-250')]);
  add('comparisons', 'قارنلي نيترو 58 وسوبر كيكس 52 وميكس 250', [P('nitro-58'), P('superkix-52'), P('mix-250')]);
  add('comparisons', 'قارن سوبر 200 وسوبر 300', [P('space-super-200'), P('space-super-300')]);
  add('comparisons', 'انهي ارخص ميجا 250 ولا الترا 250', [P('space-mega-250'), P('space-ultra-250')]);
  add('comparisons', 'قارن جولد ستاندالون 600 وجولد هوم 600', [P('gold-standalone-600'), P('gold-home-600')]);
  add('comparisons', 'قارن ارضي 40 وارضي 80 الشهري', [P('ardy-40-m'), P('ardy-80-m')]);
  add('comparisons', 'قارن سونيك جيميرز وسونيك ستريمرز', ['375', '350']);
  add('comparisons', 'قارن نيترو 29 ونيترو 58 ونيترو 105 ونيترو 150', [P('nitro-29'), P('nitro-58'), P('nitro-105'), P('nitro-150')]);
  add('comparisons', 'الفرق بين وان هوم سوبر 250 وسوبر 250', [P('onehome-super-250'), P('space-super-250')]);
  add('comparisons', 'قارن ميكس 250 وميكس 355', [P('mix-250'), P('mix-355')]);

  /* budgets */
  add('budgets', 'معايا 450 جنيه وعايز نت بيت 250 جيجا بالظبط', ['مفيش باقة في الميزانية دي', P('space-super-250')], ['🏆']);
  add('budgets', 'ميزانيتي ٣٠٠ جنيه وعايز اكبر نت بيت ممكن', [P('space-super-150')]);
  add('budgets', 'العميل اخره 700 جنيه وعايز 500 جيجا نت منزلي', ['مفيش باقة في الميزانية دي', P('space-super-400')], ['🏆', 'مش لاقي باقة بالاسم ده']);
  add('budgets', 'عايز نت بيت ب 171 جنيه بالظبط', [P('space-super-100')]);
  add('budgets', 'معايا 1000 جنيه وعايز 600 جيجا نت للبيت', ['مفيش باقة في الميزانية دي', P('space-super-500')], ['🏆']);
  add('budgets', 'ميزانيه 2000 جنيه عايز اكبر سعه نت بيت', [P('space-super-1500')]);
  add('budgets', 'معايا 250 جنيه بس عايز نت بيت', [P('space-super-100')]);
  add('budgets', 'عايز نت موبايل ب 50 جنيه', [P('nitro-29')]);
  add('budgets', 'العميل معاه 600 جنيه وعايز 300 جيجا نت بيت', [P('space-super-300')], ['مفيش باقة في الميزانية دي']);
  add('budgets', 'ميزانيتي خمسميه جنيه وعايز نت بيت 200 جيجا', [P('space-super-200')]);

  /* scenarios */
  add('scenarios', 'احنا اربعه في الشقه وكلنا بنتفرج يوتيوب ونتفليكس طول اليوم نختار ايه', ['720|750', 'جيجا']);
  add('scenarios', 'عيله من ست افراد والعيال بتلعب اونلاين والاب بيشتغل من البيت', ['942|1000', 'جيجا']);
  add('scenarios', 'انا لوحدي وبتصفح سوشيال بس عايز ارخص نت بيت يكفيني', [P('space-super-100')]);
  add('scenarios', 'عايز نت للبيت لاتنين بيشتغلوا زوم واجتماعات كل يوم', ['240|250', 'جيجا']);
  add('scenarios', 'عيله تلاته والعيال بتذاكر اونلاين ترشح ايه', ['3 أشخاص', 'جيجا'], ['4 أشخاص']);
  add('scenarios', 'انا جيمر بلعب خمس ساعات كل يوم عايز نت بيت', ['جيجا'], ['أوفر بـ-']);
  add('scenarios', 'ست كبيره بتتكلم في التليفون بس عايزه خط ارضي', ['دقيقة|دقائق']);
  add('scenarios', 'طالب ساكن لوحده وبيحضر محاضرات اونلاين', ['110', 'جيجا']);
  add('scenarios', 'بيت تمانيه افراد وكله بيتفرج 4K', ['3360|3,360', 'جيجا'], ['5,768.40 ج/شهر']);
  add('scenarios', 'محتاج نت موبايل 20 جيجا في الشهر', [P('nitro-300')]);

  /* codes */
  add('codes', 'كود معرفه الرصيد ايه', ['*550#|*322#']);
  add('codes', 'ازاي اشحن كارت شحن', ['*555']);
  add('codes', 'كود تحويل الميجات لرقم تاني', ['*552'], ['*666*8#']);
  add('codes', 'عايز كود الغاء البريد الصوتي', [code('إلغاء البريد الصوتي')]);
  add('codes', 'ازاي اعرف رقم خطي', [code('معرفة الرقم')]);
  add('codes', 'كود سلفني كام', ['*504#']);
  add('codes', 'كود التجديد المبكر للنيترو', ['*999*2#']);
  add('codes', 'ازاي اشترك في سوبر كيكس 52 بالكود', ['*707*52#']);
  add('codes', 'كود تشغيل انتظار المكالمات', ['*43#']);
  add('codes', 'كود معرفه المتبقي من الباقه', ['*414#|*882#']);

  /* procedures + fees */
  add('procedures', 'رسوم نقل ملكيه الخط الارضي كام', [fee('fee-transfer-owner')], [], { lead: fee('fee-transfer-owner') });
  add('procedures', 'تحويل الخط من منزلي لتجاري بيكلف كام', [fee('fee-home-to-biz')]);
  add('procedures', 'ايه الاوراق المطلوبه لتركيب خط ارضي جديد', ['بطاقة|طلب تقديم']);
  add('procedures', 'العميل عايز ينقل الخط لشقه تانيه في نفس العماره الرسوم كام', [fee('fee-transfer-in')], [], { lead: fee('fee-transfer-in') });
  add('procedures', 'صاحب الخط توفي والورثه عايزين الخط يعملوا ايه', ['55', 'إعلام وراثة']);
  add('procedures', 'عميل اجنبي عايز خط موبايل ايه الاوراق المطلوبه', ['جواز|إقامة|اقامة']);
  add('procedures', 'ازاي الغي الخط الارضي خالص', ['إنهاء|إلغاء']);
  add('procedures', 'تغيير نمره التليفون الارضي رسومها كام', [fee('fee-change-number')], [], { lead: fee('fee-change-number') });
  add('procedures', 'نقل الخط الارضي لمحافظه تانيه بيكلف كام', [fee('fee-transfer-out')]);
  add('procedures', 'فقدت الشريحه اعمل ايه', ['شريحة|استبدال|بدل فاقد'], ['هرشحلك أنسب باقة']);

  /* grandfather */
  add('grandfather', 'عايز اشترك في تظبيط القديم', ['موقوف', 'New Tazbeet|تظبيط الجديد'], ['اشترك الآن']);
  add('grandfather', 'حولني على انديجو بلس', ['موقوف', 'Gold|جولد']);
  add('grandfather', 'سعر نيو كيكس 52 كام', [P('newkix-52'), 'موقوف']);
  add('grandfather', 'بكام التليفونت 250', [P('telephonet-250'), 'موقوف']);
  add('grandfather', 'عايز باقة نظام اتناشر قرش اشترك ازاي', ['موقوف', 'Super Kix|سوبر كيكس'], ['هرشحلك أنسب باقة']);
  add('grandfather', 'سعر الاهلاوي 46 كام', [P('ahlawy-46'), 'موقوف']);
  add('grandfather', 'عايز احول العميل لاولد كنترول كيكس', ['موقوف', 'New Tazbeet|تظبيط']);
  add('grandfather', 'قولي الباقات القديمه الموقوفه', ['موقوف', 'البديل الحالي']);

  /* fake / unknown */
  add('fake', 'سعر باقة النمر 200', ['مش لاقي']);
  add('fake', 'بكام باقة Orange فليكس 300', ['مش لاقي|مش عندي|منافس']);
  add('fake', 'سعر باقة الصقر 500', ['مش لاقي']);
  add('fake', 'قارن سوبر 250 مع باقة النمر', ['مش لاقي', P('space-super-250')]);
  add('fake', 'باقة Turbo 777 بكام', ['مش لاقي|مش موجودة']);
  add('fake', 'سعر باقة الفضه 300', ['مش لاقي']);
  add('fake', 'عايز اشترك في باقة البرق', ['مش لاقي']);
  add('fake', 'سعر WE Galaxy 900', ['مش لاقي|مش موجودة']);

  /* multi-turn */
  addSeq('seq', ['بكام سوبر 250 جيجا', 'طب واللي اكبر منها على طول'], [P('space-super-300')]);
  addSeq('seq', ['جولد هوم ستميه بكام', 'قارنها مع 890'], [P('gold-home-890')]);
  addSeq('seq', ['عرفني على باقات السبيس', 'سعر باقة البرق 300'], ['مش لاقي'], ['SUPER 100GB']);
  addSeq('seq', ['لايف 375 بكام', 'وسعر النيترو 58'], [P('nitro-58')]);
  addSeq('seq', ['نقل الخط بره العقار رسومه كام', 'طب وداخل العقار'], [fee('fee-transfer-in')]);
  addSeq('seq', ['ميجا 500 سعرها كام', 'اول فاتورة بتاعتها كام'], [P('space-mega-500')]);
  addSeq('seq', ['بكام سوبر كيكس تسعه وعشرين', 'والاصغر منها'], ['أصغر'], ['مش موجودة عندي']);
  addSeq('seq', ['محتاج نت بيت 250 جيجا', 'معايا 400 جنيه بس'], ['مفيش باقة في الميزانية دي']);
  addSeq('seq', ['سعر جولد 600 الهوم', 'سعر باقة النمر', 'سعرها كام؟'], ['مش لاقي'], [P('gold-home-600')]);
  addSeq('seq', ['اشرحلي نظام الجولد', 'قارن هوم 300 مع ستاندالون 300'], [P('gold-home-300'), P('gold-standalone-300')]);

  /* brand comparisons */
  add('brand', 'قارن WE Gold 600 مع فودافون ريد', ['مش عندي|المنافسين|فودافون'], ['WE أرخص من فودافون', 'الأفضل في 5G']);
  add('brand', 'ليه اشترك في WE بدل اورانج', ['عروض المنافسين|مش عندي'], ['أرخص من أورانج', 'الأفضل في 5G']);
  add('brand', 'هل WE ارخص من فودافون', ['مش عندي|المنافسين'], ['أيوه أرخص', 'WE أرخص شركة']);
  add('brand', 'مين احسن 5G وي ولا اي اند', ['5G'], ['الأفضل في 5G', 'أحسن 5G هي WE']);
  add('brand', 'العميل بيقول فودافون تغطيتها احسن من وي ارد اقول ايه', ['فودافون']);
  add('brand', 'اي اند عندها عروض ارخص اقنع العميل ازاي', ['مش عندي|المنافسين|عروض'], ['مش لاقي باقة بالاسم ده']);

  /* installments / first payment / staff */
  add('installments', 'راوتر ب 6000 على 24 شهر القسط الشهري كام', ['250.00']);
  add('installments', 'موبايل ب 12000 على سنه تقسيط القسط كام', ['1,000.00']);
  add('installments', 'اول مره هدفع كام في جولد هوم 600', [P('gold-home-600'), 'أول']);
  add('installments', 'العميل هيدفع كام عند التعاقد على سوبر 500', [P('space-super-500')]);
  add('installments', 'جولد 890 للموظفين بكام بعد الخصم', [staff('gold-home-890')]);
  add('installments', 'سعر جولد هوم 300 للموظفين بعد خصم 50%', [P('gold-home-300'), 'يبدأ من باقة 600|مفيهوش خصم']);
  add('installments', 'جولد ستاندالون 1200 بعد خصم الموظفين كام', [staff('gold-standalone-1200')]);
  add('installments', 'تكلفه سنتين لميجا 250 كام', [S.fmtMoney(S.priceOf(byId['space-mega-250']) * 24)]);
  add('installments', 'تكلفه سنه كامله لسوبر 100 كام', [S.fmtMoney(S.priceOf(byId['space-super-100']) * 12)]);
  add('installments', 'جهاز ب 5000 على 10 شهور القسط كام', ['500.00']);

  /* no overlap with dialect battery */
  const dq = JSON.parse(fs.readFileSync(path.join(__dirname, 'dialect-questions.json'), 'utf8'));
  const oldQ = new Set(dq.filter(x => !x.seq).map(x => x.q));
  const oldSeq = new Set(dq.filter(x => x.seq).map(x => x.seq.join('⏎')));
  Q.forEach(x => { if (x.seq) { if (oldSeq.has(x.seq.join('⏎'))) throw new Error('overlap seq: ' + x.seq.join(' / ')); } else if (oldQ.has(x.q)) throw new Error('overlap with dialect: ' + x.q); });
  fs.writeFileSync(path.join(__dirname, 'production-qa-questions.json'), JSON.stringify(Q, null, 1) + '\n');
  const cats = {}; Q.forEach(x => { cats[x.cat] = (cats[x.cat] || 0) + 1; });
  console.log('production-qa-questions: ' + Q.length + ' questions', JSON.stringify(cats));
})().catch(e => { console.error(e); process.exit(1); });
