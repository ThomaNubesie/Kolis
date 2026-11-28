// loadq-update-email — branded bilingual (EN + FR) "what's new" announcement to
// every LoadQ user, with PDF flyers attached. Resend SINGLE-send (batch drops
// attachments), PDFs base64-inlined (fetched once) + concurrency pool.
// POST {}                       -> send to ALL users, default flyers
// POST { test_to }              -> send only to that address
// POST { attach:[{name,filename}] } -> override attachments (files in /marketing)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const RESEND = Deno.env.get("RESEND_API_KEY");
const SECRET = (Deno.env.get("KOLIS_SHARED_SECRET") ?? "");
const DEFAULT_FROM = "LoadQ <noreply@loadq.ca>";
const BASE = "https://kzjptcpjpwlxfofzhyku.supabase.co/storage/v1/object/public/marketing";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-kolis-secret", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const IOS = "https://apps.apple.com/app/id6770652996";
const AND = "https://play.google.com/store/apps/details?id=ca.loadq.app";
const SUBJECT = "LoadQ just got better ✨ · LoadQ s'améliore ✨";
const DEFAULT_FILES = [
  { name: "show-up-en.pdf", filename: "LoadQ - Show up (EN).pdf" },
  { name: "show-up-fr.pdf", filename: "LoadQ - Presentez-vous (FR).pdf" },
];

function b64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf); let bin = ""; const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}
async function fetchB64(url: string): Promise<string | null> {
  try { const r = await fetch(url); if (!r.ok) return null; return b64(await r.arrayBuffer()); } catch { return null; }
}

function html(): string {
  const feats = [
    ["A cleaner, calmer board — with your driver's photo and car.", "Un tableau plus épuré — avec la photo du chauffeur et sa voiture."],
    ["See when a held seat frees up — and get a heads-up by text or email.", "Voyez quand une place retenue se libère — avec un avis par texto ou courriel."],
    ["Pre-book a seat on upcoming cars, and check the busiest loading times for your stop.", "Pré-réservez une place et consultez les heures les plus achalandées à votre arrêt."],
    ["Request a ride with a live map — watch your driver arrive with a real ETA.", "Demandez une course avec carte en direct — suivez l'arrivée du chauffeur avec l'heure estimée."],
    ["Can't reach a loading point? Request a pickup and we come to you.", "Pas de point de chargement accessible ? Demandez une prise en charge, on vient à vous."],
    ["Get your receipt by email, text, or in the app.", "Recevez votre reçu par courriel, texto ou dans l'app."],
    ["You're never charged when no driver is available.", "Aucuns frais lorsqu'aucun chauffeur n'est disponible."],
  ];
  const li = (i: number) => feats.map((f) =>
    `<tr><td style="vertical-align:top;padding:6px 10px 6px 0;color:#EA6A1E;font-weight:900">→</td><td style="padding:6px 0;color:#AEB6C4;font-size:14px;line-height:1.5">${f[i]}</td></tr>`).join("");
  const btns = (a: string) => `<table role="presentation" style="margin:16px 0 4px"><tr>
    <td style="padding-right:10px"><a href="${IOS}" style="display:inline-block;background:#EA6A1E;color:#20140A;font-weight:800;font-size:14px;text-decoration:none;padding:11px 18px;border-radius:10px">${a} · App Store</a></td>
    <td><a href="${AND}" style="display:inline-block;background:#EA6A1E;color:#20140A;font-weight:800;font-size:14px;text-decoration:none;padding:11px 18px;border-radius:10px">${a} · Google Play</a></td></tr></table>`;
  return `<div style="background:#0C0D10;padding:24px 0"><div style="max-width:520px;margin:0 auto;background:#15171C;border:1px solid #23262E;border-radius:18px;overflow:hidden;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif">
    <div style="padding:24px 24px 8px"><span style="display:inline-block;background:#EA6A1E;color:#20140A;font-weight:900;font-size:15px;padding:6px 13px;border-radius:9px">LoadQ</span></div>
    <div style="padding:8px 24px 4px">
      <div style="font-size:13px;font-weight:800;color:#EA6A1E;letter-spacing:.4px">🇨🇦 🇬🇧 ENGLISH</div>
      <h1 style="color:#fff;font-size:24px;margin:8px 0 4px">LoadQ just got better.</h1>
      <p style="color:#AEB6C4;font-size:14px;line-height:1.5;margin:0 0 8px">We've shipped a big update focused on a smoother, faster ride. Here's what's new:</p>
      <table role="presentation" style="width:100%">${li(0)}</table>${btns("Update")}
    </div>
    <div style="height:1px;background:#23262E;margin:18px 24px"></div>
    <div style="padding:4px 24px 8px">
      <div style="font-size:13px;font-weight:800;color:#EA6A1E;letter-spacing:.4px">🇫🇷 FRANÇAIS</div>
      <h1 style="color:#fff;font-size:24px;margin:8px 0 4px">LoadQ s'améliore.</h1>
      <p style="color:#AEB6C4;font-size:14px;line-height:1.5;margin:0 0 8px">Une grande mise à jour pour une expérience plus fluide et rapide. Voici les nouveautés :</p>
      <table role="presentation" style="width:100%">${li(1)}</table>${btns("Mettre à jour")}
    </div>
    <div style="background:#101217;padding:16px 24px;border-top:1px solid #23262E;text-align:center">
      <div style="color:#fff;font-weight:800;font-size:13px">LoadQ</div>
      <div style="color:#6B7280;font-size:11px;margin-top:3px">Operated by Concord Express Co Inc. · Ottawa · loadq.ca</div>
    </div>
  </div></div>`;
}

async function sendOne(from: string, to: string, body: string, attachments: unknown[]): Promise<{ ok: boolean; detail?: string }> {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to, subject: SUBJECT, html: body, attachments }),
  });
  if (r.ok) return { ok: true };
  return { ok: false, detail: (await r.text().catch(() => "")).slice(0, 200) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.headers.get("x-kolis-secret") !== SECRET) return json({ error: "unauthorized" }, 401);
  if (!RESEND) return json({ error: "email_unavailable" }, 503);
  try {
    const b = await req.json().catch(() => ({} as any));
    const from = b.from || DEFAULT_FROM;
    const body = html();

    const files = (Array.isArray(b.attach) && b.attach.length)
      ? b.attach.map((a: any) => typeof a === "string" ? { name: a, filename: a } : { name: a.name, filename: a.filename || a.name })
      : DEFAULT_FILES;
    const attachments: unknown[] = []; const missing: string[] = [];
    for (const f of files) {
      const c = await fetchB64(`${BASE}/${encodeURIComponent(f.name)}`);
      if (c) attachments.push({ filename: f.filename, content: c }); else missing.push(f.name);
    }

    if (b.test_to) {
      const res = await sendOne(from, String(b.test_to), body, attachments);
      return json({ ...res, mode: "test", from, attached: attachments.length, missing, to: b.test_to });
    }

    const { data: rows } = await admin.rpc("loadq_all_user_emails");
    const emails = ((rows ?? []) as string[]).filter((e) => e && e.includes("@"));
    let idx = 0, sent = 0; const errors: string[] = [];
    async function worker() {
      while (idx < emails.length) {
        const res = await sendOne(from, emails[idx++], body, attachments);
        if (res.ok) sent++; else if (res.detail) errors.push(res.detail);
      }
    }
    await Promise.all(Array.from({ length: Math.min(8, emails.length) }, worker));
    return json({ ok: errors.length === 0, from, recipients: emails.length, sent, attached: attachments.length, missing, errors: errors.slice(0, 3) });
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
