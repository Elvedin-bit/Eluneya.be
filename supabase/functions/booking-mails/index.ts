// =============================================================================
// Eluneya — e-mails bij afspraken (Supabase Edge Function "booking-mails")
//
//   * {"type":"confirm","id":"<booking-uuid>"}  → bevestiging naar de klant + melding naar Aida.
//     Wordt aangeroepen door een databasetrigger bij elke nieuwe afspraak (supabase/mails.sql).
//   * {"type":"reminders"}                      → herinnering naar elke klant met een afspraak morgen.
//     Wordt elke ochtend aangeroepen door een geplande taak (pg_cron, supabase/mails.sql).
//
// Elke mail gaat hoogstens één keer weg: de functie zet eerst confirm_sent_at / reminder_sent_at
// en verstuurt pas daarna. Lukt het versturen niet, dan wordt het tijdstip teruggezet.
// De taal van de mail volgt de kolom bookings.lang ('nl' of 'en').
//
// Secrets (Supabase → Edge Functions → Secrets):
//   RESEND_API_KEY  re_...                                   (verplicht)
//   MAIL_FROM       Eluneya <afspraken@eluneya.be>           (verplicht, domein geverifieerd in Resend)
//   MAIL_SECRET     lange willekeurige tekst, dezelfde als in de vault (verplicht)
//   NOTIFY_TO       e-mailadres van Aida voor meldingen      (optioneel; leeg = geen melding)
//   SITE_URL        https://www.eluneya.be                   (optioneel)
// SUPABASE_URL en SUPABASE_SERVICE_ROLE_KEY zet Supabase zelf.
// Uitrollen zonder JWT-controle (de functie controleert zelf MAIL_SECRET):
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
  const site = env("SITE_URL") || "https://www.eluneya.be";
  return `<!doctype html><html lang="${lang === "en" ? "en" : "nl-BE"}"><body style="margin:0;background:#f6f2ec;font-family:Helvetica,Arial,sans-serif;color:#2b2724">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:6px">
<tr><td style="padding:32px 32px 8px;font-family:Georgia,serif;font-size:22px;letter-spacing:.3em">ELUNEYA</td></tr>
<tr><td style="padding:8px 32px 0;font-family:Georgia,serif;font-size:24px">${esc(title)}</td></tr>
<tr><td style="padding:16px 32px 32px;font-size:15px;line-height:1.6">${body}</td></tr>
<tr><td style="padding:20px 32px;border-top:1px solid #eee5da;font-size:12px;color:#6e655b">
Eluneya · ${esc(BIZ.address)} · <a href="tel:${BIZ.phoneE164}" style="color:#6e655b">${BIZ.phone}</a> · <a href="${site}${lang === "en" ? "/en/" : "/"}" style="color:#6e655b">${site.replace(/^https?:\/\//, "")}</a>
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

export function notifyMail(b: Booking) {
  const rows: [string, string][] = [
    ["Behandeling", b.service_name],
    ["Wanneer", `${dateText(b.booking_date, "nl")}, ${b.start_time.slice(0, 5)} – ${b.end_time.slice(0, 5)}`],
    ["Prijs", price(b.price_eur, "nl")],
    ["Naam", b.client_name],
    ["E-mail", b.client_email ?? "—"],
    ["Telefoon", b.client_phone ?? "—"],
    ["Opmerking", b.notes ?? "—"],
    ["Taal", b.lang === "en" ? "Engels" : "Nederlands"],
  ];
  const html = layout("nl", "Nieuwe afspraak",
    `<table role="presentation" cellpadding="0" cellspacing="0" style="font-size:15px">` +
    rows.map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#6e655b;vertical-align:top">${k}</td><td style="padding:4px 0">${esc(v)}</td></tr>`).join("") +
    `</table>`);
  return { subject: `Nieuwe afspraak: ${b.service_name} — ${dateText(b.booking_date, "nl")} ${b.start_time.slice(0, 5)}`, html };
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
async function claim(id: string, col: "confirm_sent_at" | "reminder_sent_at"): Promise<Booking | null> {
  const rows = await db(`bookings?id=eq.${encodeURIComponent(id)}&${col}=is.null&status=eq.bevestigd&select=${COLS}`, {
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
    body: JSON.stringify({ from: env("MAIL_FROM"), to: [to], subject: mail.subject, html: mail.html, ...(replyTo ? { reply_to: replyTo } : {}) }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
}

async function confirm(id: string) {
  const b = await claim(id, "confirm_sent_at");
  if (!b) return { sent: 0, note: "al verstuurd, geannuleerd of onbekend" };
  let sent = 0;
  try {
    if (b.client_email) { await send(b.client_email, confirmMail(b), env("NOTIFY_TO") || undefined); sent++; }
  } catch (e) { await unclaim(b.id, "confirm_sent_at"); throw e; }
  if (env("NOTIFY_TO")) {
    try { await send(env("NOTIFY_TO"), notifyMail(b), b.client_email ?? undefined); sent++; } catch (e) { console.error("melding aan Aida mislukt", e); }
  }
  return { sent };
}

async function reminders() {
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
  if (!env("MAIL_SECRET") || req.headers.get("x-mail-secret") !== env("MAIL_SECRET")) return new Response("Unauthorized", { status: 401 });
  if (!env("RESEND_API_KEY") || !env("MAIL_FROM")) return new Response("Mail niet ingesteld", { status: 503 });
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
