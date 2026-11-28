// loadq-promo-email — bilingual PROMO ("Door to Berri-UQAM"). Throttled single-
// send (≤~6/sec) with 429 retry + a per-campaign send log so re-runs skip anyone
// already emailed. verify_jwt=false, x-kolis-secret.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const RESEND = Deno.env.get("RESEND_API_KEY");
const SECRET = (Deno.env.get("KOLIS_SHARED_SECRET") ?? "");
const DEFAULT_FROM = "LoadQ <noreply@loadq.ca>";
const DEFAULT_CTA = "https://loadq.ca";
const BASE = "https://kzjptcpjpwlxfofzhyku.supabase.co/storage/v1/object/public/marketing";
const CAMPAIGN = "promo_berri_v1";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-kolis-secret", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const SUBJECT = "Door to Berri-UQÀM · De votre porte à Berri-UQÀM — LoadQ";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function b64(buf: ArrayBuffer): string { const bytes = new Uint8Array(buf); let bin = ""; const c = 0x8000; for (let i = 0; i < bytes.length; i += c) bin += String.fromCharCode(...bytes.subarray(i, i + c)); return btoa(bin); }
async function fetchB64(url: string): Promise<string | null> { try { const r = await fetch(url); if (!r.ok) return null; return b64(await r.arrayBuffer()); } catch { return null; } }

function section(id: string, en: boolean, cta: string): string {
  const L = en
    ? { h1: "Door to", h2: "Berri-UQÀM.", s: "A calmer way to reach Montréal. Booked in seconds, tracked in real time, paid by Interac.", btn: "Book a ride", proof: "On-route &amp; home pickup · live driver ETA · verified drivers", foot: "Operated by Concord Express Co Inc. · Ottawa · loadq.ca" }
    : { h1: "De votre porte", h2: "à Berri-UQÀM.", s: "Une façon plus sereine de rejoindre Montréal. Réservé en quelques secondes, suivi en temps réel, payé par Interac.", btn: "Réserver une place", proof: "Ramassage sur le trajet et à domicile · heure d’arrivée en direct · chauffeurs vérifiés", foot: "Exploité par Concord Express Co Inc. · Ottawa · loadq.ca" };
  return `<a name="${id}"></a><div style="max-width:520px;margin:0 auto;background:#15171C;border:1px solid #23262E;border-radius:18px;overflow:hidden;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif">
    <div style="text-align:center;padding:26px 26px 4px"><span style="display:inline-block;background:#EA6A1E;color:#20140A;font-weight:900;font-size:15px;padding:6px 13px;border-radius:9px">LoadQ</span>
      <div style="margin-top:16px"><span style="display:inline-block;border:1px solid #3E4453;border-radius:999px;overflow:hidden"><a href="#en" style="display:inline-block;padding:7px 16px;font-weight:800;font-size:12px;text-decoration:none;${en?"background:#EA6A1E;color:#20140A":"color:#AEB6C4"}">EN</a><a href="#fr" style="display:inline-block;padding:7px 16px;font-weight:800;font-size:12px;text-decoration:none;${!en?"background:#EA6A1E;color:#20140A":"color:#AEB6C4"}">FR</a></span></div>
    </div>
    <div style="padding:22px 28px 6px;text-align:center"><div style="font-size:31px;font-weight:900;letter-spacing:-.5px;line-height:1.06;color:#fff">${L.h1}<br><span style="color:#EA6A1E">${L.h2}</span></div>
      <div style="color:#AEB6C4;font-size:14px;margin-top:14px;line-height:1.55">${L.s}</div>
      <a href="${cta}" style="display:inline-block;background:#EA6A1E;color:#20140A;font-weight:800;font-size:15px;text-decoration:none;padding:14px 26px;border-radius:12px;margin-top:22px">${L.btn}</a>
    </div>
    <div style="height:1px;background:#23262E;margin:22px 30px"></div>
    <div style="text-align:center;padding:0 28px 20px;color:#6B7280;font-size:12px;line-height:1.5">${L.proof}</div>
    <div style="background:#101217;padding:14px 24px;border-top:1px solid #23262E;text-align:center;color:#6B7280;font-size:10.5px">LoadQ · ${L.foot}</div>
  </div>`;
}
const html = (cta: string) => `<div style="background:#0C0D10;padding:24px 0">${section("en",true,cta)}<div style="height:18px"></div>${section("fr",false,cta)}</div>`;
const text = (cta: string) => `LoadQ — Door to Berri-UQAM.\nA calmer way to reach Montreal. Booked in seconds, tracked in real time, paid by Interac.\nBook a ride: ${cta}\n\nDe votre porte a Berri-UQAM.\nUne facon plus sereine de rejoindre Montreal. Reserve en quelques secondes, suivi en temps reel, paye par Interac.\nReserver une place: ${cta}\n\nLoadQ · Ottawa · loadq.ca`;

async function sendOne(from: string, to: string, body: string, txt: string, attachments: unknown[]): Promise<{ ok: boolean; status: number; resp: any }> {
  const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json" }, body: JSON.stringify({ from, to, subject: SUBJECT, html: body, text: txt, attachments }) });
  let resp: any = null; try { resp = await r.json(); } catch { resp = ""; }
  return { ok: r.ok, status: r.status, resp };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.headers.get("x-kolis-secret") !== SECRET) return json({ error: "unauthorized" }, 401);
  if (!RESEND) return json({ error: "email_unavailable" }, 503);
  try {
    const b = await req.json().catch(() => ({} as any));
    const from = b.from || DEFAULT_FROM;
    const cta = b.cta || DEFAULT_CTA;
    const body = html(cta); const txt = text(cta);
    const attachments: unknown[] = [];
    if (Array.isArray(b.attach)) { for (const a of b.attach) { const f = typeof a === "string" ? { name: a, filename: a } : { name: a.name, filename: a.filename || a.name }; const c = await fetchB64(`${BASE}/${encodeURIComponent(f.name)}`); if (c) attachments.push({ filename: f.filename, content: c }); } }

    if (b.test_to) {
      const res = await sendOne(from, String(b.test_to), body, txt, attachments);
      return json({ mode: "test", from, cta, to: b.test_to, resend_status: res.status, resend: res.resp });
    }

    const { data: rows } = await admin.rpc("loadq_all_user_emails");
    const emails = ((rows ?? []) as string[]).filter((e) => e && e.includes("@"));
    const { data: done } = await admin.from("loadq_email_log").select("email").eq("campaign", CAMPAIGN);
    const already = new Set(((done ?? []) as any[]).map((r) => r.email));
    const todo = emails.filter((e) => !already.has(e));

    let sent = 0; const errors: string[] = [];
    for (const to of todo) {
      let res = await sendOne(from, to, body, txt, attachments);
      let tries = 0;
      while (!res.ok && res.status === 429 && tries < 6) { await sleep(1500); res = await sendOne(from, to, body, txt, attachments); tries++; }
      if (res.ok) { sent++; await admin.from("loadq_email_log").upsert({ campaign: CAMPAIGN, email: to }, { onConflict: "campaign,email" }); }
      else errors.push(JSON.stringify(res.resp).slice(0, 130));
      await sleep(160); // ~6/sec, safely under Resend's 10/sec
    }
    return json({ ok: errors.length === 0, from, cta, total: emails.length, already: already.size, todo: todo.length, sent, remaining: todo.length - sent, errors: errors.slice(0, 3) });
  } catch (e) { return json({ error: String((e as Error)?.message ?? e) }, 500); }
});
