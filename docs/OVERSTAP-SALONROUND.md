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
- `supabase/functions/booking-mails/index.ts`: de functie die de bevestiging en de herinnering verstuurt (NL en EN).
- `supabase/mails.sql`: de kolommen, de trigger bij een nieuwe afspraak en de dagelijkse taak om 08:00 UTC (09:00 in de winter, 10:00 in de zomer).
- Getest met `cd test/e2e && node check_mails.mjs` (21 controles). Een voorbeeld van de mails: `voorbeeld/mails.html` (lokaal, niet in git).

0. Zet in `src/pages/privacy.html` en `src/pages/en/privacy.html` de Resend-regel terug (staat in commentaar), vermeld de herinnering weer bij "Waarom" en bouw opnieuw.
1. Resend → **API keys → Create**, rechten *Sending access*, domein `eluneya.be`. De sleutel niet in chat of git zetten.
2. Supabase → Edge Functions → **Secrets**:
   - `RESEND_API_KEY` = de sleutel uit stap 1
   - `MAIL_FROM` = `Eluneya <afspraken@eluneya.be>`
   - `MAIL_SECRET` = een lange willekeurige tekst (bv. 40 tekens)
   - `NOTIFY_TO` = `eluneya.aida@gmail.com` (melding bij elke nieuwe afspraak; leeg laten = geen melding)
   - `SITE_URL` = `https://eluneya-be.netlify.app` (na stap 3: `https://www.eluneya.be`)
3. Functie uitrollen **zonder JWT-controle** (de functie controleert zelf `MAIL_SECRET`): `booking-mails`. Claude kan dit doen na akkoord.
4. `supabase/mails.sql` uitvoeren op de productiedatabase. Claude kan dit doen na akkoord. Het script verwijdert niets en is veilig om opnieuw uit te voeren.
5. In de SQL Editor de twee geheimen in de vault zetten (waarden zelf invullen):
   ```sql
   select vault.create_secret('https://jdfcheqimbxffxldedey.supabase.co/functions/v1/booking-mails', 'mail_function_url');
   select vault.create_secret('<dezelfde waarde als MAIL_SECRET>', 'mail_secret');
   ```
6. Test: boek een afspraak op de website met je eigen e-mailadres, controleer de bevestiging, en annuleer daarna in de admin.

Zolang stap 5 niet gebeurd is, verstuurt de database niets: boeken blijft gewoon werken.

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
