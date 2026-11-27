// Admin SMS sender — uses the project's KOLIS_TWILIO_* secrets. Requires a valid JWT (call with service-role Bearer).
// POST { to, body } -> sends one SMS via Twilio.
//
// Security (2026-11-27): it said "call with service-role Bearer" but never checked. verify_jwt only
// proves the token is signed by the project, and the PUBLIC anon key is — so anyone could text any
// number from our Twilio account. Now the caller's role claim must be service_role (safe to read
// unverified only because this function keeps verify_jwt = true).
function role(req: Request): string | null {
  const tok = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  try { return JSON.parse(atob(tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role ?? null; }
  catch { return null; }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  if (role(req) !== "service_role") return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: { "Content-Type": "application/json" } });
  const { to, body } = await req.json().catch(() => ({}));
  if (!to || !body) return new Response(JSON.stringify({ error: "missing to/body" }), { status: 400, headers: { "Content-Type": "application/json" } });
  const SID = Deno.env.get("KOLIS_TWILIO_SID"), TK = Deno.env.get("KOLIS_TWILIO_TOKEN"), FR = Deno.env.get("KOLIS_TWILIO_FROM");
  if (!SID || !TK || !FR) return new Response(JSON.stringify({ error: "twilio_not_configured" }), { status: 500, headers: { "Content-Type": "application/json" } });
  let t = String(to).replace(/[^\d+]/g, ""); if (!t.startsWith("+")) t = t.length === 10 ? "+1" + t : "+" + t;
  const f = new URLSearchParams({ To: t, Body: String(body) });
  if (FR.startsWith("MG")) f.set("MessagingServiceSid", FR); else f.set("From", FR);
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`, {
    method: "POST", headers: { Authorization: "Basic " + btoa(`${SID}:${TK}`), "Content-Type": "application/x-www-form-urlencoded" }, body: f.toString(),
  });
  const txt = await res.text();
  return new Response(JSON.stringify({ ok: res.ok, status: res.status, to: t, resp: txt.slice(0, 400) }), { status: res.ok ? 200 : 400, headers: { "Content-Type": "application/json" } });
});
