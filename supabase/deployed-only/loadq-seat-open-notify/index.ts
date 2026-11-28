// loadq-seat-open-notify — drains loadq_seat_open_subs and tells subscribers
// (SMS via Twilio / email via Resend) the moment a seat opens on the car they
// were watching. Server-to-server only: verify_jwt=false, guarded by
// x-kolis-secret. No secrets ever leave the server. Called every minute by cron.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RESEND = Deno.env.get("RESEND_API_KEY");
const FROM = "LoadQ <noreply@loadq.ca>";
const TW_SID = Deno.env.get("KOLIS_TWILIO_SID"), TW_TOKEN = Deno.env.get("KOLIS_TWILIO_TOKEN"), TW_FROM = Deno.env.get("KOLIS_TWILIO_FROM");
const SECRET = (Deno.env.get("KOLIS_SHARED_SECRET") ?? "");

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-kolis-secret", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const QC = ["montr", "québec", "quebec", "gatineau", "laval", "sherbrooke", "trois-riv", "chicoutimi", "longueuil", "lévis", "levis", "qc"];
const isFr = (dest: string) => QC.some((c) => String(dest || "").toLowerCase().includes(c));

async function sms(to: string | null | undefined, body: string) {
  if (!TW_SID || !TW_TOKEN || !TW_FROM || !to) return false;
  let n = String(to).replace(/[^\d+]/g, ""); if (!n.startsWith("+")) n = n.length === 10 ? "+1" + n : "+" + n;
  const f = new URLSearchParams({ To: n, Body: body }); TW_FROM.startsWith("MG") ? f.set("MessagingServiceSid", TW_FROM) : f.set("From", TW_FROM);
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TW_SID}/Messages.json`, { method: "POST", headers: { Authorization: "Basic " + btoa(`${TW_SID}:${TW_TOKEN}`), "Content-Type": "application/x-www-form-urlencoded" }, body: f.toString() }).catch(() => null);
  return !!r && r.ok;
}
async function email(to: string | null | undefined, subject: string, html: string) {
  if (!RESEND || !to) return false;
  const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: FROM, to, subject, html }) }).catch(() => null);
  return !!r && r.ok;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.headers.get("x-kolis-secret") !== SECRET) return json({ error: "unauthorized" }, 401);
  try {
    const admin = createClient(SUPABASE_URL, SERVICE);
    const { data: rows, error } = await admin.rpc("loadq_seat_open_pending");
    if (error) return json({ error: error.message }, 500);

    const sent: string[] = [], closed: string[] = [];
    for (const r of (rows ?? []) as any[]) {
      // Car departed/closed, or the watch is stale (>3h): stop retrying silently.
      if (r.gone || r.stale) { closed.push(r.id); continue; }
      if ((r.seats_left ?? 0) <= 0) continue; // still full — keep waiting

      const fr = isFr(r.destination_region);
      const who = r.driver_name || (fr ? "une voiture" : "a car");
      let ok = false;
      if (r.channel === "sms") {
        ok = await sms(r.contact, fr
          ? `LoadQ : une place vient de se libérer dans la voiture de ${who}. Ouvrez LoadQ pour la réserver.`
          : `LoadQ: a seat just opened in ${who}'s car. Open LoadQ to reserve it.`);
      } else {
        const subject = fr ? "LoadQ — une place s'est libérée" : "LoadQ — a seat just opened";
        ok = await email(r.contact, subject, `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:460px;margin:0 auto;padding:24px;background:#15171C;color:#fff;border-radius:14px">
          <div style="display:inline-block;background:#EA6A1E;color:#20140A;font-weight:900;padding:7px 12px;border-radius:9px">LoadQ</div>
          <h2 style="margin:18px 0 6px;font-size:22px">${fr ? "Une place s'est libérée." : "A seat just opened."}</h2>
          <p style="color:#AEB6C4;line-height:1.5;margin:0">${fr ? `La place retenue dans la voiture de <b style=\"color:#fff\">${esc(who)}</b> vient de se libérer. Ouvrez LoadQ pour la réserver avant qu'elle reparte.` : `The held seat in <b style=\"color:#fff\">${esc(who)}</b>'s car is now free. Open LoadQ to grab it before it's gone.`}</p>
        </div>`);
      }
      if (ok) sent.push(r.id);
    }

    const mark = [...sent, ...closed];
    if (mark.length) await admin.rpc("loadq_seat_open_mark", { p_ids: mark });
    return json({ ok: true, sent: sent.length, closed: closed.length });
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
