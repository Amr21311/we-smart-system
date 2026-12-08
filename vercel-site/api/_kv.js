/* Minimal Vercel KV (Upstash REST) client — no SDK dependency.
   Enabled when KV_REST_API_URL + KV_REST_API_TOKEN env vars are present
   (injected automatically when a KV store is linked to the project).
   cmd(['INCR', key]) -> result value, or null on any failure (callers fall
   back to in-memory behaviour; KV outages must never break login). */
function enabled() {
  return !!(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN);
}

async function cmd(args) {
  if (!enabled()) return null;
  try {
    const r = await fetch(process.env.KV_REST_API_URL, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.KV_REST_API_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify(args)
    });
    if (!r.ok) return null;
    const j = await r.json();
    return j && Object.prototype.hasOwnProperty.call(j, 'result') ? j.result : null;
  } catch (e) { return null; }
}

module.exports = { enabled: enabled, cmd: cmd };
