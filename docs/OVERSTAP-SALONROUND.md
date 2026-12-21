# Overstap van SalonRound naar de nieuwe website — stappenplan

Opgesteld op 20 december 2026. Alles hieronder is voorbereid; er is nog niets aan het domein veranderd.

## Hoe het nu zit

| Wat | Nu | Bron |
|---|---|---|
| `www.eluneya.be` | wijst naar SalonRound (`app.salonround.com`) | DNS-opzoeking 20/12/2026 |
| `eluneya.be` (zonder www) | Cloudflare-adressen van SalonRound | idem |
| DNS-beheer (nameservers) | OVH (`ns200.anycast.me`, `dns200.anycast.me`); het account wordt beheerd door SalonRound | idem + gebruiker |
| E-mail op het domein (MX) | OVH (`mx1/mx2/mx3.mail.ovh.net`), SPF `v=spf1 include:mx.ovh.com -all` | idem |
| Nieuwe website | https://eluneya-be.netlify.app (klaar, NL + EN) | |
| Resend | account van Aida (`eluneya.aida@gmail.com`), nog geen domein | |

**Niet aanraken bij de overstap:** de MX-records en de SPF-regel van het hoofddomein. Daarop draait de bestaande mailbox bij OVH.

---

## Stap 0 — Toegang tot de DNS regelen (gebruiker / Aida)

Kies een van twee opties:

- **A. Zelf beheren (aangeraden).** Vraag SalonRound om het domein in een eigen OVH-account van Aida te zetten (bij OVH heet dat een *contactwijziging*), of om de *transfercode* (authcode), zodat het domein naar een registrar naar keuze verhuist. Daarna kunnen we alles zelf.
- **B. Via SalonRound.** Stuur SalonRound de DNS-regels van stap 1 en stap 3 en vraag hen ze toe te voegen.

Vraag tegelijk na:
- of er **afspraken of klantgegevens in SalonRound** staan die bewaard moeten blijven (export vragen vóór de overstap);
- of de **mailbox** (bv. info@eluneya.be) bij OVH op naam van Aida staat en blijft werken;
- de **opzegtermijn** van het SalonRound-abonnement.

## Stap 1 — Domein verifiëren in Resend (kan nu al; raakt de website niet)

1. Resend → **Domains → Add domain** → `eluneya.be`, regio **EU (Ireland)**.
2. Resend toont 3 à 4 DNS-regels: een TXT-regel voor DKIM (`resend._domainkey`) en een MX- en TXT-regel op het subdomein `send` (`send.eluneya.be`). Die regels raken de bestaande mail en de website niet.
3. Voeg ze toe in de DNS (stap 0), wacht tot Resend **Verified** toont (meestal minder dan een uur).
4. Optioneel: een DMARC-regel `_dmarc.eluneya.be` TXT `v=DMARC1; p=none;` als die nog niet bestaat.

## Stap 2 — Mails activeren (kan meteen na stap 1, ook vóór de domeinwissel)

Alles staat klaar in de repo:
- `supabase/functions/booking-mails/index.ts`: melding aan Aida, bevestiging en herinnering voor de klant (NL en EN).
- `supabase/mails.sql`: de kolommen, het geheim, de trigger bij een nieuwe afspraak en de dagelijkse taak om 08:00 UTC.
- Getest met `cd test/e2e && node check_mails.mjs`.

### 2a — Melding aan Aida (kan zonder domein)

Zonder eigen domein levert Resend enkel af op het adres van het Resend-account zelf, dus dat van Aida.

1. Push de privacytekst (Resend en Gmail staan erin).
2. Resend (account van Aida) → **API keys → Create**, rechten *Sending access*. De sleutel niet in chat of git zetten.
3. Supabase → Edge Functions → **Secrets**: `RESEND_API_KEY` = die sleutel, `NOTIFY_TO` = het adres van het Resend-account.
4. `supabase/mails.sql` uitvoeren (na `beveiliging.sql`). Het script maakt zelf het geheim aan.
5. Functie `booking-mails` uitrollen **zonder JWT-controle** (de functie laat het geheim zelf controleren).
6. Aanzetten: `select vault.create_secret('https://jdfcheqimbxffxldedey.supabase.co/functions/v1/booking-mails', 'mail_function_url');`
7. Test: boek online een afspraak, kijk of de melding aankomt (ook in Spam) en annuleer ze in de admin.

Uitzetten: `delete from vault.secrets where name = 'mail_function_url';`. Boeken blijft altijd werken.

### 2b — Bevestiging en herinnering voor klanten (na stap 1)

1. Zet in `src/pages/privacy.html` en `src/pages/en/privacy.html` de Resend-regel uit commentaar, vermeld de herinnering bij "Waarom" en bouw opnieuw.
2. Secret `MAIL_FROM` = `Eluneya <afspraken@eluneya.be>`. Vanaf dan vertrekken ook de mails naar klanten.
3. Test met een eigen e-mailadres.

## Stap 3 — Website overzetten naar eluneya.be

1. **Een dag vooraf:** de TTL van de `www`- en hoofddomeinregels verlagen naar 300 seconden (snellere wissel en sneller terugdraaien).
2. Netlify → project **eluneya-be** → **Domain management → Add a domain** → `www.eluneya.be` als hoofddomein, `eluneya.be` als alias.
3. DNS aanpassen. Neem de exacte waarden over die Netlify toont:
   - `www` → CNAME `eluneya-be.netlify.app`
   - `eluneya.be` (hoofddomein) → het A-record dat Netlify opgeeft voor een hoofddomein bij een externe DNS-provider
4. Netlify maakt automatisch een HTTPS-certificaat aan (Let's Encrypt). Wacht tot het actief is.
5. Controle: `node test/live_check.mjs https://www.eluneya.be`.

**Terugdraaien:** zet `www` terug op CNAME `app.salonround.com` en het hoofddomein op de vorige adressen (`162.159.140.98`, `172.66.0.96`).

## Stap 4 — Na de wissel

- Supabase → Authentication → URL Configuration → **Site URL** `https://www.eluneya.be/admin.html` (nodig voor wachtwoordherstel).
- Edge Function-secret `SITE_URL` → `https://www.eluneya.be`.
- Aida de nieuwe admin-link geven: `https://www.eluneya.be/admin.html` (login blijft hetzelfde).
- Google-bedrijfsprofiel, Instagram-bio en andere links nakijken.
- SalonRound pas opzeggen als de nieuwe site een paar dagen goed draait en de gegevens bewaard zijn.

## Vóór het opzeggen van SalonRound — cadeaubonnen en webwinkel

De knoppen "Cadeaubonnen" en "Webwinkel" op de nieuwe site openen nog pagina's van SalonRound
(`shop_links()` in `src/build.py`). Ze werken niet meer zodra het SalonRound-abonnement stopt. Vóór het opzeggen:

- Lijst van openstaande cadeaubonnen (code, bedrag, vervaldatum) uit SalonRound bewaren: ze blijven 2 jaar geldig.
- Producten in de eigen shop zetten; de knop Webwinkel verwijst dan vanzelf naar `/shop/`.
- Eigen verkoop van cadeaubonnen voorzien of de knop weghalen.
