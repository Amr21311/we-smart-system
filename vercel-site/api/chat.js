/* WE Smart — optional LLM layer (Gemini). Grounded: answers only from facts sent by the client (retrieved from the verified knowledge data). No key -> {ok:false} and the client keeps the rule-engine answer. */
module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.status(405).json({ ok: false, reason: 'method' }); return; }
  const key = process.env.GEMINI_API_KEY || process.env.WE_GEMINI_KEY;
  if (!key) { res.status(200).json({ ok: false, reason: 'no_key' }); return; }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const q = String((body && body.q) || '').slice(0, 500);
  const facts = String((body && body.facts) || '').slice(0, 6000);
  if (!q) { res.status(400).json({ ok: false, reason: 'empty' }); return; }
  const prompt =
    'أنت «المساعد الذكي» لموظف مبيعات في WE (المصرية للاتصالات). رد بالعامية المصرية باختصار ووضوح.\n' +
    'قواعد صارمة:\n' +
    '- استخدم الحقائق المرفقة فقط. ممنوع اختراع أي سعر أو رقم أو معلومة غير موجودة فيها.\n' +
    '- اكتب الأسعار والأرقام كما هي حرفيًا من الحقائق.\n' +
    '- لو الحقائق فيها تنبيه تعارض أسعار، اذكره صراحة وقل إن التأكيد النهائي من السيستم الحي.\n' +
    '- مسموح تستنتج وترشح وتقارن من الحقائق (مثلًا: المشاهدة الكثيفة تحتاج سعة أكبر)، لكن ممنوع اختراع أرقام أو أسعار أو مزايا غير موجودة فيها.\n' +
    '- لو الحقائق فيها باقات ذات صلة بالسؤال، لازم ترشح منها وتشرح السبب بدل ما تقول إن المعلومة غير متاحة.\n' +
    '- لو مفيش أي حقائق ذات صلة فعلًا، قل إنها غير متاحة في البيانات الحالية واقترح سؤالًا بديلًا.\n' +
    '- لو الحقائق فيها رابط رسمي على te.eg اذكره في آخر الرد بصيغة: المصدر الرسمي: <الرابط>.\n' +
    '- لا تذكر أنك نموذج لغوي ولا تشرح طريقة عملك.\n\n' +
    'الحقائق من قاعدة بيانات الأنظمة:\n' + facts + '\n\nسؤال الموظف: ' + q;
  const models = ['gemini-flash-latest', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-3-flash-preview'];
  let data = null, lastStatus = 0; const statuses = [];
  for (const model of models) {
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
        method: 'POST', signal: AbortSignal.timeout(12000),
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 2000 }
        })
      });
      lastStatus = r.status; statuses.push(model + ':' + r.status);
      if (r.ok) { data = await r.json(); break; }
    } catch (e) { lastStatus = -1; }
  }
  if (!data && statuses.some(s => s.endsWith(':503'))) {
    await new Promise(r => setTimeout(r, 1500));
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent', {
        method: 'POST', signal: AbortSignal.timeout(12000), headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 2000 } })
      });
      statuses.push('retry:' + r.status);
      if (r.ok) data = await r.json();
    } catch (e) {}
  }
  if (!data) { res.status(200).json({ ok: false, reason: 'upstream_' + statuses.join(',') }); return; }
  try {
    const text = data && data.candidates && data.candidates[0] && data.candidates[0].content &&
      data.candidates[0].content.parts && data.candidates[0].content.parts.map(p => p.text || '').join('').trim();
    if (!text) { res.status(200).json({ ok: false, reason: 'empty_reply' }); return; }
    res.status(200).json({ ok: true, text: text.replace(/\*\*/g, '').replace(/^#+\s*/gm, '').slice(0, 3000) });
  } catch (e) {
    res.status(200).json({ ok: false, reason: 'network' });
  }
};

module.exports.config = { maxDuration: 60 };
