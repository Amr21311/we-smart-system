/* Minimal Vercel KV (Upstash REST) client — no SDK dependency.
   Enabled when KV_REST_API_URL + KV_REST_API_TOKEN env vars are present
   (injected automatically when a KV store is linked to the project).
   cmd(['INCR', key]) -> result value, or null on any failure (callers fall
   back to in-memory behaviour; KV outages must never break login).
   cmdResult() distinguishes a transport failure ({ok:false}) from a
   legitimate null result (missing key) — the token denylist needs that
   distinction to fail closed for admin sessions (Phase 9 M4).
   Every call carries a 3s AbortSignal timeout (Phase 9 L5) so a hung
   Upstash request can never ride to the function maxDuration. */
function enabled() {
  return !!(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN);
}

async function cmdResult(args) {
  if (!enabled()) return { ok: false, result: null, disabled: true };
  try {
    const r = await fetch(process.env.KV_REST_API_URL, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.KV_REST_API_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(3000)
    });
    if (!r.ok) return { ok: false, result: null };
    const j = await r.json();
    if (!j || !Object.prototype.hasOwnProperty.call(j, 'result')) return { ok: false, result: null };
    return { ok: true, result: j.result };
  } catch (e) { return { ok: false, result: null }; }
}

async function cmd(args) {
  const out = await cmdResult(args);
  return out.ok ? out.result : null;
}

module.exports = { enabled: enabled, cmd: cmd, cmdResult: cmdResult };
