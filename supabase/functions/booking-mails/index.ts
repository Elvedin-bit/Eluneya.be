// =============================================================================
// Eluneya — e-mails bij afspraken (Supabase Edge Function "booking-mails")
//
//   * {"type":"confirm","id":"<booking-uuid>"}  → melding naar Aida (enkel bij een online boeking)
//     + bevestiging naar de klant (zodra er een eigen domein is).
//     Wordt aangeroepen door een databasetrigger bij elke nieuwe afspraak (supabase/mails.sql).
//   * {"type":"reminders"}                      → herinnering naar elke klant met een afspraak morgen.
//     Wordt elke ochtend aangeroepen door een geplande taak (pg_cron, supabase/mails.sql).
//
// Zonder eigen domein vertrekt alles van onboarding@resend.dev. Resend levert dan enkel af op het adres
// van het Resend-account zelf (Aida). Mails naar klanten blijven daarom uit tot MAIL_FROM een eigen domein heeft.
//
// Elke mail gaat hoogstens één keer weg: de functie zet eerst notify_sent_at / confirm_sent_at / reminder_sent_at
// en verstuurt pas daarna. Lukt het versturen niet, dan wordt het tijdstip teruggezet.
// De taal van de mail volgt de kolom bookings.lang ('nl' of 'en').
//
// Secrets (Supabase → Edge Functions → Secrets):
//   RESEND_API_KEY  re_...                                   (verplicht)
//   NOTIFY_TO       e-mailadres van Aida voor meldingen      (leeg = geen melding)
//   MAIL_FROM       Eluneya <afspraken@eluneya.be>           (pas als het domein geverifieerd is in Resend)
//   SITE_URL        https://www.eluneya.be                   (pas na de overstap van het domein)
// Het geheim waarmee de database zich bekendmaakt (x-mail-secret) staat enkel in de vault van de database;
// de functie laat het daar controleren (_mail_secret_ok).
// SUPABASE_URL en SUPABASE_SERVICE_ROLE_KEY zet Supabase zelf.
// Uitrollen zonder JWT-controle (de functie controleert zelf het geheim):
//   supabase functions deploy booking-mails --no-verify-jwt
// =============================================================================

type Lang = "nl" | "en";
type Booking = {
  id: string;
  service_slug: string;
  service_name: string;
  price_eur: number;
  list_price_eur: number | null;
  discount_eur: number | null;
  booking_date: string;   // YYYY-MM-DD
  start_time: string;     // HH:MM:SS
  end_time: string;
  client_name: string;
  client_email: string | null;
  client_phone: string | null;
  notes: string | null;
  status: string;
  lang: Lang | null;
};

const env = (k: string) => Deno.env.get(k) ?? "";
const TEST_FROM = "Eluneya <onboarding@resend.dev>";
const from = () => env("MAIL_FROM") || TEST_FROM;
const clientMails = () => !/@resend\.dev\b/i.test(from());   // klanten mailen kan pas met een eigen domein
const site = () => (env("SITE_URL") || "https://eluneya-be.netlify.app").replace(/\/+$/, "");

// ---------------------------------------------------------------- vaste gegevens ---
const BIZ = {
  name: "Eluneya",
  address: "Jan Breydelstraat 1, 8560 Wevelgem",
  phone: "0483 00 53 04",
  phoneE164: "+32483005304",
  whatsapp: "32483005304",
  maps: "https://www.google.com/maps/search/?api=1&query=Jan+Breydelstraat+1+8560+Wevelgem",
};
// Engelse namen van behandelingen (gelijk aan src/build.py); andere namen zijn in beide talen dezelfde.
const NAME_EN: Record<string, string> = { intakegesprek: "Intake session" };

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

function t(lang: Lang, nl: string, en: string) { return lang === "en" ? en : nl; }
function serviceName(b: Booking, lang: Lang) { return lang === "en" ? (NAME_EN[b.service_slug] ?? b.service_name) : b.service_name; }
function price(p: number, lang: Lang) { return +p === 0 ? t(lang, "gratis", "free") : "€ " + (+p).toFixed(2).replace(".", ","); }

export function dateText(ymd: string, lang: Lang) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(lang === "en" ? "en-GB" : "nl-BE", {
    weekday: "long", day: "numeric", month: "long", timeZone: "UTC",
  });
}

// Morgen, als kalenderdag in België.
export function tomorrowBrussels(now = new Date()) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(now); // YYYY-MM-DD
  const [y, m, d] = today.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- mailteksten ---
function layout(lang: Lang, title: string, body: string) {
  return `<!doctype html><html lang="${lang === "en" ? "en" : "nl-BE"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body style="margin:0;background:#f6f2ec;font-family:Helvetica,Arial,sans-serif;color:#2b2724">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:6px">
<tr><td style="padding:32px 32px 8px;font-family:Georgia,serif;font-size:22px;letter-spacing:.3em">ELUNEYA</td></tr>
<tr><td style="padding:8px 32px 0;font-family:Georgia,serif;font-size:24px">${esc(title)}</td></tr>
<tr><td style="padding:16px 32px 32px;font-size:15px;line-height:1.6">${body}</td></tr>
<tr><td style="padding:20px 32px;border-top:1px solid #eee5da;font-size:12px;color:#6e655b">
Eluneya · ${esc(BIZ.address)} · <a href="tel:${BIZ.phoneE164}" style="color:#6e655b">${BIZ.phone}</a> · <a href="${site()}${lang === "en" ? "/en/" : "/"}" style="color:#6e655b">${site().replace(/^https?:\/\//, "")}</a>
</td></tr></table></td></tr></table></body></html>`;
}

function details(b: Booking, lang: Lang) {
  const rows: [string, string][] = [
    [t(lang, "Behandeling", "Treatment"), serviceName(b, lang)],
    [t(lang, "Wanneer", "When"), `${dateText(b.booking_date, lang)}, ${b.start_time.slice(0, 5)} – ${b.end_time.slice(0, 5)}`],
    [t(lang, "Prijs", "Price"), price(b.price_eur, lang) + (b.discount_eur && +b.discount_eur > 0 && b.list_price_eur
      ? t(lang, ` (normaal ${price(b.list_price_eur, lang)})`, ` (normally ${price(b.list_price_eur, lang)})`) : "")],
    [t(lang, "Adres", "Address"), BIZ.address],
  ];
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:16px 0;font-size:15px">` +
    rows.map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#6e655b;vertical-align:top">${k}</td><td style="padding:4px 0">${esc(v)}</td></tr>`).join("") +
    `</table>`;
}

function changeLine(lang: Lang) {
  const wa = `https://wa.me/${BIZ.whatsapp}`;
  return t(lang,
    `Kun je niet komen of wil je iets wijzigen? Laat het tijdig weten via <a href="${wa}">WhatsApp</a> of op ${BIZ.phone}.`,
    `Can't make it or want to change something? Please let me know in good time via <a href="${wa}">WhatsApp</a> or on ${BIZ.phone}.`);
}

export function confirmMail(b: Booking) {
  const lang: Lang = b.lang === "en" ? "en" : "nl";
  const subject = t(lang, `Je afspraak bij Eluneya op ${dateText(b.booking_date, lang)}`, `Your appointment at Eluneya on ${dateText(b.booking_date, lang)}`);
  const body = `<p>${t(lang, "Dag", "Hi")} ${esc(b.client_name)},</p>
<p>${t(lang, "Fijn dat je geboekt hebt. Je afspraak staat ingepland:", "Thank you for your booking. Your appointment is confirmed:")}</p>
${details(b, lang)}
<p>${changeLine(lang)}</p>
<p><a href="${BIZ.maps}">${t(lang, "Route in Google Maps", "Directions in Google Maps")}</a></p>
<p>${t(lang, "Tot dan,", "See you soon,")}<br>Aida — Eluneya</p>`;
  return { subject, html: layout(lang, t(lang, "Je afspraak is bevestigd", "Your appointment is confirmed"), body) };
}

export function reminderMail(b: Booking) {
  const lang: Lang = b.lang === "en" ? "en" : "nl";
  const subject = t(lang, `Herinnering: morgen om ${b.start_time.slice(0, 5)} bij Eluneya`, `Reminder: tomorrow at ${b.start_time.slice(0, 5)} at Eluneya`);
  const body = `<p>${t(lang, "Dag", "Hi")} ${esc(b.client_name)},</p>
<p>${t(lang, "Een kleine herinnering: morgen zie ik je graag voor je afspraak.", "A gentle reminder: I look forward to seeing you tomorrow for your appointment.")}</p>
${details(b, lang)}
<p>${changeLine(lang)}</p>
<p>${t(lang, "Tot morgen,", "See you tomorrow,")}<br>Aida — Eluneya</p>`;
  return { subject, html: layout(lang, t(lang, "Tot morgen", "See you tomorrow"), body) };
}

// Bewust kort: e-mail, telefoon en opmerking (waar iets over gezondheid in kan staan) blijven in de beveiligde admin.
export function notifyMail(b: Booking) {
  const start = b.start_time.slice(0, 5);
  const rows: [string, string][] = [
    ["Wie", b.client_name],
    ["Behandeling", b.service_name],
    ["Wanneer", `${dateText(b.booking_date, "nl")}, ${start} – ${b.end_time.slice(0, 5)}`],
    ["Prijs", price(b.price_eur, "nl")],
  ];
  if (b.lang === "en") rows.push(["Taal", "Engels"]);
  const note = (b.notes ?? "").replace(/^\[Engelstalig\]\s*/, "").trim();
  const html = layout("nl", "Nieuwe afspraak",
    `<table role="presentation" cellpadding="0" cellspacing="0" style="font-size:15px">` +
    rows.map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#6e655b;vertical-align:top">${k}</td><td style="padding:4px 0">${esc(v)}</td></tr>`).join("") +
    `</table>` + (note ? `<p>De klant liet een opmerking na. Die lees je in je agenda.</p>` : "") +
    `<p style="margin:24px 0 0"><a href="${site()}/admin.html" style="display:inline-block;padding:12px 24px;border-radius:999px;background:#2b2724;color:#ffffff;text-decoration:none">Open je agenda</a></p>`);
  return { subject: `Nieuwe afspraak: ${b.client_name}, ${dateText(b.booking_date, "nl")} om ${start}`, html };
}

// ---------------------------------------------------------------- database & Resend ---
const COLS = "id,service_slug,service_name,price_eur,list_price_eur,discount_eur,booking_date,start_time,end_time,client_name,client_email,client_phone,notes,status,lang";

async function db(path: string, init: RequestInit = {}) {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const res = await fetch(env("SUPABASE_URL").replace(/\/+$/, "") + "/rest/v1/" + path, {
    ...init,
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...(init.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`db ${res.status}: ${await res.text()}`);
  return res.json();
}

// Zet het tijdstip enkel als het nog leeg was; geeft de afspraak terug als deze aanroep hem "claimde".
async function claim(id: string, col: "notify_sent_at" | "confirm_sent_at" | "reminder_sent_at", extra = ""): Promise<Booking | null> {
  const rows = await db(`bookings?id=eq.${encodeURIComponent(id)}&${col}=is.null&status=eq.bevestigd${extra}&select=${COLS}`, {
    method: "PATCH", body: JSON.stringify({ [col]: new Date().toISOString() }),
  });
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}
async function unclaim(id: string, col: string) {
  await db(`bookings?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ [col]: null }) }).catch(console.error);
}

async function send(to: string, mail: { subject: string; html: string }, replyTo?: string) {
  const res = await fetch((env("RESEND_API_URL") || "https://api.resend.com") + "/emails", {   // RESEND_API_URL: enkel voor tests
    method: "POST",
    headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: from(), to: [to], subject: mail.subject, html: mail.html, ...(replyTo ? { reply_to: replyTo } : {}) }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
}

async function confirm(id: string) {
  let sent = 0, failed = 0;
  // Melding aan Aida: enkel voor online boekingen; wat ze zelf in de agenda zet, weet ze al.
  if (env("NOTIFY_TO")) {
    const b = await claim(id, "notify_sent_at", "&via_site=is.true");
    if (b) {
      try { await send(env("NOTIFY_TO"), notifyMail(b)); sent++; }
      catch (e) { failed++; console.error("melding aan Aida mislukt", e); await unclaim(id, "notify_sent_at"); }
    }
  }
  if (clientMails()) {
    const b = await claim(id, "confirm_sent_at", "&client_email=not.is.null");
    if (b?.client_email) {
      try { await send(b.client_email, confirmMail(b), env("NOTIFY_TO") || undefined); sent++; }
      catch (e) { failed++; console.error("bevestiging mislukt", e); await unclaim(id, "confirm_sent_at"); }
    }
  }
  return { sent, failed };
}

async function reminders() {
  if (!clientMails()) return { sent: 0, failed: 0, note: "nog geen eigen domein" };
  const day = tomorrowBrussels();
  const list: { id: string }[] = await db(`bookings?select=id&booking_date=eq.${day}&status=eq.bevestigd&client_email=not.is.null&reminder_sent_at=is.null`);
  let sent = 0, failed = 0;
  for (const { id } of list) {
    const b = await claim(id, "reminder_sent_at");
    if (!b?.client_email) continue;
    try { await send(b.client_email, reminderMail(b), env("NOTIFY_TO") || undefined); sent++; }
    catch (e) { failed++; console.error("herinnering mislukt", id, e); await unclaim(id, "reminder_sent_at"); }
  }
  return { day, found: list.length, sent, failed };
}

export async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const secret = req.headers.get("x-mail-secret") ?? "";
  if (!/^[0-9a-f]{64}$/.test(secret)) return new Response("Unauthorized", { status: 401 });
  const known = await db("rpc/_mail_secret_ok", { method: "POST", body: JSON.stringify({ p: secret }) }).catch((e) => { console.error(e); return false; });
  if (known !== true) return new Response("Unauthorized", { status: 401 });
  if (!env("RESEND_API_KEY")) return new Response("Mail niet ingesteld", { status: 503 });
  const p = await req.json().catch(() => null);
  try {
    if (p?.type === "confirm" && typeof p.id === "string" && /^[0-9a-f-]{36}$/i.test(p.id)) return Response.json(await confirm(p.id));
    if (p?.type === "reminders") return Response.json(await reminders());
    return new Response("Bad request", { status: 400 });
  } catch (e) {
    console.error(e);
    return new Response("Fout bij versturen", { status: 500 });
  }
}

if (import.meta.main) Deno.serve(handle);
