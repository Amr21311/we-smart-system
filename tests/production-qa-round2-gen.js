/* production-qa-round2-gen: builds tests/production-qa-round2-questions.json —
   a second fresh phrasing round, every expected number derived from
   data/merged-v4.json via the shipped store. Run: node tests/production-qa-round2-gen.js */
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
  const allCodes = [...(K.general.codes || [])]; K.systems.forEach(s => (s.codes || []).forEach(c => allCodes.push(c)));
  const code = svc => { const c = allCodes.find(x => (x.service || '').includes(svc)); if (!c) throw new Error('code ' + svc); return c.code; };
  const firstPay = id => S.fmtMoney(S.firstPayment(byId[id]));

  const Q = []; let n = 0;
  const add = (cat, q, inc, not, extra) => { n++; Q.push(Object.assign({ id: 'pr' + String(n).padStart(2, '0'), cat, q, inc, not: not || [] }, extra || {})); };
  const addSeq = (cat, seq, inc, not, extra) => { n++; Q.push(Object.assign({ id: 'pr' + String(n).padStart(2, '0'), cat, q: seq[seq.length - 1], seq, inc, not: not || [] }, extra || {})); };

  /* prices — fresh spellings/numbers */
  add('prices', 'الدهبي تمنميه وتسعين بكام', [P('gold-home-890')]);
  add('prices', 'سوبر تلتميه جيجا سعرها كام', [P('space-super-300')]);
  add('prices', 'ميجا ٧٥٠ سعرها ايه', [P('space-mega-750')]);
  add('prices', 'اللايف ٨٠٠ تمنها كام', [P('life-800')]);
  add('prices', 'ارضي خمسين دقيقه سعرها كام', [P('ardy-50-m')]);
  add('prices', 'نيترو ١٠٥ بكام', [P('nitro-105')]);
  add('prices', 'السوبر كيكس ١٢٠ تمنها', [P('superkix-120')]);
  add('prices', 'ميكس بلس ميه وخمسين سعرها', [P('mixplus-150')]);
  add('prices', 'سونيك جيمرز تمنها كام', [P('sonic-gamerz')]);
  add('prices', 'ون هوم سوبر اربعميه بكام', [P('onehome-super-400')]);

  /* comparisons */
  add('comparisons', 'الفرق بين سوبر 200 وميجا 500', [P('space-super-200'), P('space-mega-500')]);
  add('comparisons', 'قارن لايف 570 ولايف 800 ولايف 1100', [P('life-570'), P('life-800'), P('life-1100')]);
  add('comparisons', 'انهي ارخص سوبر 150 ولا سوبر 200', [P('space-super-150'), P('space-super-200')]);

  /* budgets */
  add('budgets', 'معايا 400 جنيه وعايز 250 جيجا نت بيت', ['مفيش باقة في الميزانية دي', P('space-super-200')], ['🏆']);
  add('budgets', 'ميزانيتي 1000 وعايز 500 جيجا', [P('space-super-500')]);
  add('budgets', 'اخري 300 جنيه نت بيت 150 جيجا', [P('space-super-150')], ['مش لاقي باقة بالاسم ده']);

  /* scenarios */
  add('scenarios', 'احنا خمسه بنتفرج يوتيوب كل يوم نختار ايه', ['5 أشخاص', 'جيجا']);
  add('scenarios', 'مراتي بتشتغل من البيت وانا بلعب اونلاين نختار ايه', ['2 أشخاص', 'جيجا']);
  add('scenarios', 'عيله اربعه والعيال عندهم دروس اونلاين', ['4 أشخاص', 'جيجا']);

  /* codes */
  add('codes', 'كود معرفه الرصيد', [code('الاستفسار عن الرصيد') + '|' + code('استعلام عن الرصيد')]);
  add('codes', 'ازاي الغي البريد الصوتي', [code('إلغاء البريد الصوتي')]);
  add('codes', 'كود متبقي الباقه كام', [code('الاستعلام عن الباقة/المتبقي')]);
  add('codes', 'عايز اشحن كارت ب 50 جنيه ازاي', ['*555']);

  /* procedures + fees */
  add('procedures', 'رسوم تغيير رقم الارضي كام', [fee('fee-change-number')], [], { lead: fee('fee-change-number') });
  add('procedures', 'نقل الخط من منزلي لتجاري رسومه كام', [fee('fee-home-to-biz')], [], { lead: fee('fee-home-to-biz') });
  add('procedures', 'العميل ضيع الخط وعايز بدل فاقد يعمل ايه', ['شريحة|استبدال'], ['مش لاقي باقة بالاسم ده']);
  add('procedures', 'اجنبي عايز يشتري خط ايه المطلوب', ['جواز|إقامة|اقامة'], [], { lead: 'تعاقد العميل الأجنبي' });

  /* grandfather */
  add('grandfather', 'سعر انديجو هوم 250 كام', [P('indigo-home-260'), 'موقوف', 'OneHome|ون هوم']);
  add('grandfather', 'عايز احول العميل لنيو كيكس', ['موقوف', 'Super Kix|سوبر كيكس'], [P('newkix-25')]);

  /* fake names */
  add('fake', 'سعر باقة الصاروخ كام', ['مش لاقي']);
  add('fake', 'قارن سوبر 250 وباقة الزعيم', ['مش لاقي', P('space-super-250')]);

  /* multi-turn */
  addSeq('seq', ['سعر ميجا 500 كام', 'ولو عايز اكبر منها'], [P('space-mega-750')], [P('space-super-750')]);
  addSeq('seq', ['بكام لايف 570', 'واللي اصغر منها'], [P('life-375')]);
  addSeq('seq', ['رسوم نقل الخط داخل العقار كام', 'طب وبره العقار'], [fee('fee-transfer-out')], [], { lead: fee('fee-transfer-out') });

  /* brand comparisons */
  add('brand', 'فودافون ارخص من وي اقنع العميل ازاي', ['عروض المنافسين|المنافسين'], ['مش لاقي باقة بالاسم ده']);
  add('brand', 'اورنج عندها 5G احسن من وي', ['عروض المنافسين|المنافسين'], ['مش لاقي باقة بالاسم ده']);

  /* installments / first payment / staff */
  add('installments', 'جهاز ب 24000 على سنتين تقسيط القسط كام', [S.fmtMoney(Math.round(24000 / 24 * 100) / 100)]);
  add('installments', 'اول دفعه لسوبر 100 كام', [firstPay('space-super-100')]);
  add('installments', 'خصم الموظفين على جولد 890 كام', [staff('gold-home-890')]);

  /* freshness: no phrasing may duplicate a dialect or round-1 case */
  const seenQ = new Set(); const seenSeq = new Set();
  for (const f of ['dialect-questions.json', 'production-qa-questions.json']) {
    for (const x of JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8'))) {
      if (x.seq) seenSeq.add(x.seq.join('||')); else seenQ.add(x.q);
    }
  }
  for (const x of Q) {
    if (x.seq) { if (seenSeq.has(x.seq.join('||'))) throw new Error('seq overlap ' + x.id); }
    else if (seenQ.has(x.q)) throw new Error('overlap ' + x.id + ' ' + x.q);
  }

  fs.writeFileSync(path.join(__dirname, 'production-qa-round2-questions.json'), JSON.stringify(Q, null, 1) + '\n');
  const cats = {}; Q.forEach(x => cats[x.cat] = (cats[x.cat] || 0) + 1);
  console.log('round2 questions:', Q.length, JSON.stringify(cats));
})().catch(e => { console.error(e); process.exit(1); });
