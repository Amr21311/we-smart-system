/* WE Smart — optional LLM layer (Gemini). Grounded: answers only from facts sent by the client (retrieved from the verified knowledge data). No key -> {ok:false} and the client keeps the rule-engine answer. */
const _buckets = new Map();
function rateLimited(req) {
  const ip = String((req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip'])) || 'unknown').split(',')[0].trim();
  const now = Date.now(); const win = 60000; const max = 30;
  const b = _buckets.get(ip) || [];
  const fresh = b.filter(t => now - t < win);
  if (fresh.length >= max) { _buckets.set(ip, fresh); return true; }
  fresh.push(now); _buckets.set(ip, fresh);
  if (_buckets.size > 5000) _buckets.clear();
  return false;
}
module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.status(405).json({ ok: false, reason: 'method' }); return; }
  if (rateLimited(req)) { res.status(429).json({ ok: false, reason: 'rate_limited' }); return; }
  const key = process.env.GEMINI_API_KEY || process.env.WE_GEMINI_KEY;
  if (!key) { res.status(200).json({ ok: false, reason: 'no_key' }); return; }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const _modes = ['', 'search', 'route', 'roleplay'];
  if (body && body.mode && _modes.indexOf(body.mode) === -1) { res.status(400).json({ ok: false, reason: 'bad_mode' }); return; }
  const q = String((body && body.q) || '').slice(0, 500);
  const facts = String((body && body.facts) || '').slice(0, 6000);
  if (!q) { res.status(400).json({ ok: false, reason: 'empty' }); return; }
  let prompt;
  const searchMode = body && body.mode === 'search';
  if (searchMode) {
    prompt =
      'أنت «المساعد الذكي» لموظف مبيعات في WE (المصرية للاتصالات). ابحث على الإنترنت ورد بالعامية المصرية باختصار ووضوح.\n' +
      'قواعد صارمة:\n' +
      '- أسعار وباقات WE الموجودة في «حقائق بيانات الشركة الرسمية» أدناه هي المرجع الأول ولا تتجاوزها أبدًا؛ البحث للمعلومات غير الموجودة فيها فقط (عروض جديدة، أخبار، أسعار منافسين، قرارات NTRA).\n' +
      '- أي معلومة من البحث اذكر مصدرها وتاريخها إن ظهر، ولو تعارضت مع حقائق بيانات الشركة الرسمية قدّم حقائق بيانات الشركة الرسمية ونبّه للتعارض.\n' +
      '- ممنوع اختراع أرقام؛ لو البحث ما جابش نتيجة مؤكدة قول كده صراحة.\n' +
      '- لا تذكر أبدًا ملفات PDF أو أرقام صفحات أو ملفات داخلية كمصدر؛ عند ذكر المصدر أشر إلى الموقع الرسمي te.eg أو WE Wiki فقط.\n' +
      '- أسعار المنافسين والعروض المؤقتة تتغير بسرعة: نبّه إنها تحتاج تأكيدًا في نفس اليوم قبل استخدامها مع العميل.\n' +
      '- اكتب الرد النهائي فقط بصيغة جاهزة، واختم بجملة كاملة.\n\n' +
      'حقائق بيانات الشركة الرسمية (مرجع أسعار WE):\n' + (facts || 'لا توجد حقائق مطابقة') + '\n\nسؤال الموظف: ' + q;
  } else if (body && body.mode === 'route') {
    prompt =
      'أنت مصنّف نوايا لمساعد موظف مبيعات WE. اقرأ سؤال الموظف بالعامية المصرية واستخرج نيته ومعطياته، ورد بـ JSON فقط بدون أي نص آخر:\n' +
      '{"intent":"recommend|price|list|compare|explain|code|procedure|other","people":null,"activities":[],"hours":null,"budget":null,"mobile":false,"system":null,"query":""}\n' +
      'قواعد:\n' +
      '- intent=recommend لو بيطلب ترشيح/نصيحة باقة لحالة استخدام أو أسرة أو شخص.\n' +
      '- activities من: study,video,gaming,social,wfh,download,calls — استنتجها من المعنى حتى لو مش مذكورة حرفيًا (ابني بيلعب=gaming، بنتي بتذاكر=study، بنتفرج على مسلسلات=video).\n' +
      '- people: عدد الأشخاص المستنتج (ابني وبنتي وأنا=3، أنا ومراتي=2، عيلة من خمسة=5).\n' +
      '- mobile=true لو المقصود نت موبايل/خط/بره البيت.\n' +
      '- system: اسم النظام المقصود إن وُجد (Nitro, WE Space, WE Gold, WE Life, OneHome, Super Kix).\n' +
      '- query: صياغة عربية واضحة ومباشرة لطلب الموظف تصلح كسؤال بحث (مثلًا: سعر WE Gold 600 / قارن Nitro 29 مع Nitro 58 / باقات WE Space).\n' +
      'سؤال الموظف: ' + q;
  } else if (body && body.mode === 'roleplay') {
    const persona = body.persona || {};
    const pName = String(persona.name || 'عميل').slice(0, 60);
    const pDesc = String(persona.desc || '').slice(0, 200);
    const hist = Array.isArray(body.history) ? body.history.slice(-8) : [];
    const histTxt = hist.map(h => (h && h.role === 'customer' ? 'العميل' : 'الموظف') + ': ' + String((h && h.text) || '').slice(0, 300)).join('\n');
    prompt =
      'أنت في تدريب تمثيلي لموظف مبيعات في WE (المصرية للاتصالات). العب دور العميل التالي بالعامية المصرية الطبيعية:\n' +
      'الشخصية: ' + pName + ' — ' + pDesc + '\n' +
      'قواعد الدور:\n' +
      '- اتكلم كعميل حقيقي في فرع: جمل قصيرة واقعية، ورد على كلام الموظف مباشرة.\n' +
      '- لو الموظف تعامل بهدوء واحترافية واداك خطوة عملية، اهدى تدريجيًا وابدأ تتعاون. لو تجاهلك أو رد ببرود أو وعد وعودًا عامة، صعّد انزعاجك.\n' +
      '- ممنوع اختراع أسعار أو أرقام باقات محددة؛ لو احتجت سعر اسأل الموظف عنه.\n' +
      '- متخرجش من الدور ومتقولش إنك نموذج لغوي.\n\n' +
      (histTxt ? 'الحوار حتى الآن:\n' + histTxt + '\n\n' : '') +
      'آخر رد من الموظف: ' + q + '\n\n' +
      'اكتب رد العميل أولًا (سطرين أو ثلاثة بالكثير)، وبعدين سطر فيه --- لوحده، وبعدين سطر يبدأ بـ «🎓 ملاحظة المدرب:» فيه تقييم قصير لأداء الموظف في رده الأخير: إيه اللي عمله صح، ونقطة واحدة يتحسن فيها.';
  } else {
  prompt =
    'أنت «المساعد الذكي» لموظف مبيعات في WE (المصرية للاتصالات). رد بالعامية المصرية باختصار ووضوح.\n' +
    'قواعد صارمة:\n' +
    '- استخدم الحقائق المرفقة فقط. ممنوع اختراع أي سعر أو رقم أو معلومة غير موجودة فيها.\n' +
    '- اكتب الأسعار والأرقام كما هي حرفيًا من الحقائق.\n' +
    '- لو الحقائق فيها تنبيه تعارض أسعار، اذكره صراحة وقل إن التأكيد النهائي من السيستم الحي.\n' +
    '- مسموح تستنتج وترشح وتقارن من الحقائق (مثلًا: المشاهدة الكثيفة تحتاج سعة أكبر)، لكن ممنوع اختراع أرقام أو أسعار أو مزايا غير موجودة فيها.\n' +
    '- لو الحقائق فيها باقات ذات صلة بالسؤال، لازم ترشح منها وتشرح السبب بدل ما تقول إن المعلومة غير متاحة.\n' +
    '- لو مفيش أي حقائق ذات صلة فعلًا، قل إنها غير متاحة في البيانات الحالية واقترح سؤالًا بديلًا.\n' +
    '- لو الحقائق فيها رابط رسمي على te.eg اذكره في آخر الرد بصيغة: المصدر الرسمي: <الرابط>.\n' +
    '- لا تذكر أبدًا ملفات PDF أو أرقام صفحات أو ملفات داخلية كمصدر؛ عند ذكر المصدر أشر إلى الموقع الرسمي te.eg أو WE Wiki فقط.\n' +
    '- لا تذكر أنك نموذج لغوي ولا تشرح طريقة عملك.\n' +
    '- اكتب الرد النهائي فقط بصيغة جاهزة للإرسال للموظف: ممنوع كتابة ملاحظات داخلية أو مسودات أو أسئلة لنفسك أو أي كلمات إنجليزية مثل Conflict.\n' +
    '- لو السؤال طلب نصيحة أو ترشيح، اذكر أسماء باقات محددة من الحقائق مع سعرها وسعتها، واختم بجملة كاملة.\n\n' +
    'الحقائق من بيانات الشركة الرسمية:\n' + facts + '\n\nسؤال الموظف: ' + q;
  }
  const models = ['gemini-flash-latest', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-3-flash-preview'];
  let data = null, lastStatus = 0; const statuses = [];
  for (const model of models) {
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
        method: 'POST', signal: AbortSignal.timeout(searchMode ? 25000 : 12000),
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 3000 }
        })
      });
      lastStatus = r.status; statuses.push(model + ':' + r.status);
      if (r.ok) { data = await r.json(); break; }
    } catch (e) { lastStatus = -1; }
  }
  if (!data) {
    await new Promise(r => setTimeout(r, 1500));
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent', {
        method: 'POST', signal: AbortSignal.timeout(searchMode ? 25000 : 12000), headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 3000 } })
      });
      statuses.push('retry:' + r.status);
      if (r.ok) data = await r.json();
    } catch (e) {}
  }
  if (!data) { res.status(200).json({ ok: false, reason: 'upstream_' + statuses.join(',') }); return; }
  if (body && body.mode === 'route') {
    try {
      const rawTxt = (((data.candidates || [])[0] || {}).content || {}).parts.map(p => p.text || '').join('');
      const jm = rawTxt.match(/\{[\s\S]*\}/);
      const route = JSON.parse(jm[0]);
      res.status(200).json({ ok: true, route }); return;
    } catch (e) { res.status(200).json({ ok: false, reason: 'route_parse' }); return; }
  }
  try {
    let text = data && data.candidates && data.candidates[0] && data.candidates[0].content &&
      data.candidates[0].content.parts && data.candidates[0].content.parts.map(p => p.text || '').join('').trim();
    if (text) text = text.split('\n').filter(l => !/(Conflict mentioned|Links format|^\s*\*\s\*)/i.test(l)).join('\n').trim();
    if (!text) { res.status(200).json({ ok: false, reason: 'empty_reply' }); return; }
    let sources = [];
    try {
      const gm = data.candidates[0].groundingMetadata;
      if (gm && gm.groundingChunks) sources = gm.groundingChunks.map(c => c.web && c.web.uri).filter(Boolean).slice(0, 4);
    } catch (e) {}
    res.status(200).json({ ok: true, text: text.replace(/\*\*/g, '').replace(/^#+\s*/gm, '').slice(0, 3000), sources: sources });
  } catch (e) {
    res.status(200).json({ ok: false, reason: 'network' });
  }
};

module.exports.config = { maxDuration: 60 };
