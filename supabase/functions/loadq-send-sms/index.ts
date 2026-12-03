// loadq-send-sms — one-off LoadQ SMS or MMS, sent with the project's
// KOLIS_TWILIO_* secrets. Service role, or a signed-in LoadQ admin / list writer (tablet pay link).
//
// Separate from kolis-send-sms because that one is SMS-only and is on live
// Kolis paths — this adds MediaUrl without touching it.
//
// POST { to, body, media_url? }  ->  { ok, sid, status, to }
//
// NOTE ON MMS. Carrier delivery of MMS to Canadian numbers is unreliable and
// fails silently — Twilio reports "sent" and the handset never shows it. So a
// media send ALSO carries the text, and the caller is expected to follow with a
// plain SMS. Check the returned sid's status before assuming it landed.
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

// Role claim of the caller's JWT. Safe to read unverified ONLY because this function keeps
// verify_jwt = true (the gateway has checked the signature). The PUBLIC anon key is also a
// valid project JWT, so verify_jwt alone let anyone use this function (audit 2026-11-27).
function role(req: Request): string | null {
  const tok = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  try { return JSON.parse(atob(tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role ?? null; }
  catch { return null; }
}

// A signed-in user who is a LoadQ admin (drivers.is_admin) or a list writer.
async function isAdminOrWriter(req: Request): Promise<boolean> {
  const URL_ = Deno.env.get("SUPABASE_URL")!, SVC = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
  const auth = req.headers.get("Authorization") || "";
  const u = await fetch(`${URL_}/auth/v1/user`, { headers: { Authorization: auth, apikey: ANON } });
  if (!u.ok) return false;
  const uid = (await u.json())?.id;
  if (!uid) return false;
  const h = { apikey: SVC, Authorization: `Bearer ${SVC}` };
  const a = await fetch(`${URL_}/rest/v1/drivers?id=eq.${uid}&is_admin=eq.true&select=id`, { headers: h });
  if (a.ok && (await a.json()).length) return true;
  const w = await fetch(`${URL_}/rest/v1/loadq_list_writer?driver_id=eq.${uid}&select=id&limit=1`, { headers: h });
  return w.ok && (await w.json()).length > 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  // Who may send: the server (raffle code text, cron 46) or a signed-in LoadQ admin / list
  // writer (the tablet's "text the pay link" button, admin-web Seats.tsx). Not the public.
  if (role(req) !== "service_role" && !(await isAdminOrWriter(req))) return json({ error: "unauthorized" }, 401);

  const { to, body, media_url, kind, reference } = await req.json().catch(() => ({}));
  if (!to || !body) return json({ error: "missing to/body" }, 400);

  const SID = Deno.env.get("KOLIS_TWILIO_SID");
  const TOKEN = Deno.env.get("KOLIS_TWILIO_TOKEN");
  const FROM = Deno.env.get("KOLIS_TWILIO_FROM");
  if (!SID || !TOKEN || !FROM) return json({ error: "twilio_not_configured" }, 500);

  let t = String(to).replace(/[^\d+]/g, "");
  if (!t.startsWith("+")) t = t.length === 10 ? "+1" + t : "+" + t;

  const f = new URLSearchParams({ To: t, Body: String(body) });
  FROM.startsWith("MG") ? f.set("MessagingServiceSid", FROM) : f.set("From", FROM);
  // Twilio fails the WHOLE message when the image URL errors or times out (2026-12-03): check the
  // image renders first; if not, the text still goes out without it.
  let withMedia = false;
  if (media_url) {
    try {
      const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 12000);
      const probe = await fetch(String(media_url), { signal: ctl.signal }); clearTimeout(tm);
      withMedia = probe.ok && (probe.headers.get("content-type") ?? "").startsWith("image/");
      await probe.arrayBuffer().catch(() => null);
    } catch { withMedia = false; }
    if (withMedia) f.append("MediaUrl", String(media_url));
  }

  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`, {
    method: "POST",
    headers: {
      Authorization: "Basic " + btoa(`${SID}:${TOKEN}`),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: f.toString(),
  });
  const txt = await res.text();
  let sid: string | null = null, status: string | null = null;
  try { const j = JSON.parse(txt); sid = j.sid ?? null; status = j.status ?? null; } catch { /* keep raw */ }

  // Log every text (kind + number + reference + Twilio id; never the body). 2026-11-29.
  try {
    const URL_ = Deno.env.get("SUPABASE_URL")!, SVC = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
    let by: string | null = null;
    if (role(req) !== "service_role") {
      const u = await fetch(`${URL_}/auth/v1/user`, { headers: { Authorization: req.headers.get("Authorization") || "", apikey: ANON } });
      by = u.ok ? (await u.json())?.id ?? null : null;
    }
    await fetch(`${URL_}/rest/v1/loadq_sms_log`, { method: "POST",
      headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ kind: String(kind ?? "other").slice(0, 40), to_digits: t.replace(/\D/g, "").slice(-10),
        reference: reference ? String(reference).slice(0, 40) : null, sid, ok: res.ok, mms: withMedia,
        error: res.ok ? null : txt.slice(0, 200), sent_by: by }) });
  } catch { /* logging never blocks a text */ }

  return json({ ok: res.ok, sid, status, to: t, mms: withMedia, resp: txt.slice(0, 400) },
              res.ok ? 200 : 400);
});
