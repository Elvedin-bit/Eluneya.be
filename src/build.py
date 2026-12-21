#!/usr/bin/env python3
"""Bouwscript voor de Eluneya-website.

Eén bron van waarheid voor gegevens die op meerdere plaatsen terugkomen
(contactgegevens, openingsuren, behandelingen en prijzen). Het script
voegt header, footer en <head> toe aan de pagina's in src/pages/ en
genereert ook assets/js/services.js en supabase/schema.sql, zodat de
website, de boekingsagenda en de database altijd dezelfde behandelingen,
duur en openingsuren gebruiken.

Gebruik:  python3 src/build.py      (vanuit de projectmap)
Uitvoer:  site/
"""
import json
import os
import re
from pathlib import Path

import shop  # webshop: catalogus, productpagina's, navigatie (src/shop.py)

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src" / "pages"
SRC_EN = SRC / "en"          # Engelse versie: zelfde bestandsnamen, gebouwd naar site/en/
OUT = Path(os.environ["ELUNEYA_OUT"]) if os.environ.get("ELUNEYA_OUT") else ROOT / "site"   # ELUNEYA_OUT: enkel voor tests

# ---------------------------------------------------------------------------
# 1. Bedrijfsgegevens
#    Alles met "IN TE VULLEN" ontbreekt nog; alles met "CONTROLEREN" komt van
#    de huidige site of de oude index en moet Aida bevestigen.
# ---------------------------------------------------------------------------
SITE = {
    # CONTROLEREN: definitief domein (ook gebruikt in canonical, og:image, sitemap, robots.txt)
    "domain": "https://www.eluneya.be",
    "name": "Eluneya",
    "owner": "Aida",
    "legal_name": "Aida Alagić",   # KBO Public Search, 21/12/2026: natuurlijk persoon, actief
    "street": "Jan Breydelstraat 1",
    "postal": "8560",
    "city": "Wevelgem",
    "country": "BE",
    "phone_display": "0483 00 53 04",
    "phone_e164": "+32483005304",
    # CONTROLEREN: aangenomen dat WhatsApp op hetzelfde nummer werkt
    "whatsapp": "32483005304",
    "email": "eluneya.aida@gmail.com",   # ook het login-adres van de admin (Aida)
    "vat_display": "BE 1033.875.191",
    "vat_id": "BE1033875191",
    "kbo": "1033.875.191",
    "instagram": "https://www.instagram.com/eluneya_/",
    "instagram_handle": "@eluneya_",
}

# CONTROLEREN: openingsuren komen uit de oude index (dow: 0 = zondag … 6 = zaterdag, zoals JavaScript)
HOURS = {0: ("10:00", "16:00"), 1: ("19:00", "21:00"), 3: ("13:00", "21:00"), 5: ("18:30", "20:30"), 6: ("15:30", "20:30")}
DAY_NAMES = ["Zondag", "Maandag", "Dinsdag", "Woensdag", "Donderdag", "Vrijdag", "Zaterdag"]
SCHEMA_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

# Boekingsregels — moeten gelijk zijn in de site en de database (worden hieronder in beide gezet)
BOOKING = {"slot_step": 30, "buffer_minutes": 15, "min_notice_hours": 3, "max_days_ahead": 56, "max_open_per_email": 3}

# Taal: "nl" (standaard, site/) of "en" (site/en/). Wordt per bouwronde gezet in build_pages().
LANG = "nl"


def L(nl, en):
    """Kies de tekst voor de taal die nu gebouwd wordt."""
    return en if LANG == "en" else nl


def tr(item, key):
    """Veld uit de gegevens hieronder in de huidige taal: key_en als die bestaat en we Engels bouwen."""
    return item.get(key + "_en", item[key]) if LANG == "en" else item[key]


DAY_NAMES_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

# ---------------------------------------------------------------------------
# 2. Behandelingen
#    duration: minuten (gebruikt door de agenda). show_duration=False: de duur
#    is nog niet bevestigd en wordt dus niet getoond, maar de agenda blokkeert
#    wel deze tijd. → CONTROLEREN bij Aida.
# ---------------------------------------------------------------------------
CATEGORIES = [
    {
        "id": "intake", "title": "Intakegesprek", "title_en": "Intake session",
        "intro": "Twijfel je welke behandeling of journey bij je past? Start met een vrijblijvende kennismaking.",
        "intro_en": "Not sure which treatment or journey suits you? Start with a no-obligation introduction.",
        "items": [
            {"slug": "intakegesprek", "name": "Intakegesprek", "name_en": "Intake session", "duration": 30, "price": 0, "show_duration": True,
             "desc": "Een gesprek van 30 minuten om kennis te maken en je vragen te verkennen. Kan ter plaatse of online.",
             "desc_en": "A 30-minute conversation to get to know each other and explore your questions. In person or online."},
        ],
    },
    {
        "id": "season-specials", "title": "Season specials", "cards": True,
        "intro": "Seizoensrituelen waarin lichaam, energie en rust samenkomen. Elk ritueel start op de trilplaat. Geldig in oktober, november en december.",
        "intro_en": "Seasonal rituals where body, energy and calm come together. Every ritual starts on the vibration plate. Available in October, November and December.",
        "items": [
            {"slug": "melt-away", "name": "Melt Away", "duration": 45, "price": 55, "show_duration": True, "photo": "cupping",
             "desc": "Een ontspannende rugmassage met cupping en hot stone terwijl je op de trilplaat ligt. Met wierook wordt je energie gereinigd, zodat je nervus vagus weer in balans komt.",
             "desc_en": "A relaxing back massage with cupping and hot stones while you lie on the vibration plate. Incense cleanses your energy to bring your vagus nerve back into balance.",
             "includes": ["Trilplaat", "Rugmassage", "Cupping", "Hotstone", "Energetische reset met wierook"],
             "includes_en": ["Vibration plate", "Back massage", "Cupping", "Hot stone", "Energetic reset with incense"]},
            {"slug": "higher-self", "name": "Higher Self", "duration": 60, "price": 75, "show_duration": True, "photo": "facial-gelaat",
             "desc": "Een gelaatsverzorging en hoofdmassage terwijl je op de trilplaat ligt en je stress wegsmelt, ondersteund met aromatherapie en hartchakra-healing.",
             "desc_en": "Facial care and a head massage while you lie on the vibration plate and your stress melts away, supported by aromatherapy and heart chakra healing.",
             "includes": ["Trilplaat", "Gelaatsverzorging", "Hoofdmassage", "Hartchakra-healing", "Aromatherapie"],
             "includes_en": ["Vibration plate", "Facial care", "Head massage", "Heart chakra healing", "Aromatherapy"]},
            {"slug": "go-within", "name": "Go Within", "duration": 75, "price": 95, "show_duration": True, "photo": "zee-meditatie",
             "desc": "Een hoofd-, nek- en schoudermassage op de trilplaat, met aandacht voor je wortelchakra. Met meditatie, zelfreflectie en voetreflexologie vertraag je, keer je naar binnen en omarm je jezelf.",
             "desc_en": "A head, neck and shoulder massage on the vibration plate, with attention to your root chakra. Through meditation, self-reflection and foot reflexology you slow down, turn inward and embrace yourself.",
             "includes": ["Trilplaat", "Hoofd-, nek- en schoudermassage", "Voetreflexologie", "Wortelchakra-healing", "Meditatie & reflectie"],
             "includes_en": ["Vibration plate", "Head, neck and shoulder massage", "Foot reflexology", "Root chakra healing", "Meditation & reflection"]},
        ],
    },
    {
        "id": "back-reset", "title": "Back Reset",
        "intro": "Massages voor wie spanning meedraagt in rug, nek of hoofd en even helemaal wil resetten.",
        "intro_en": "Massages for anyone carrying tension in their back, neck or head who wants a complete reset.",
        "items": [
            {"slug": "iron-back-mind-reset", "name": "Iron back & mind reset", "duration": 50, "price": 65, "show_duration": True,
             "desc": "Een deeptissue rugmassage, inclusief gelaat en hoofd.",
             "desc_en": "A deep tissue back massage, including face and head."},
            {"slug": "back-in-control", "name": "Back in control", "duration": 40, "price": 50, "show_duration": True,
             "desc": "Een intuïtieve rugmassage waarbij op gevoel en volgens jouw noden de juiste massagetechnieken worden ingezet en knopen worden losgemaakt.",
             "desc_en": "An intuitive back massage in which the right techniques are chosen by feel and to your needs, releasing knots along the way."},
            {"slug": "mind-control", "name": "Mind control", "duration": 30, "price": 40, "show_duration": True,
             "desc": "Een intuïtieve hoofdmassage, inclusief bodytapping en aromatherapie.",
             "desc_en": "An intuitive head massage, including body tapping and aromatherapy."},
        ],
    },
    {
        "id": "facials", "title": "Facials",
        "intro": "Gelaatsverzorging die ook je hoofd tot rust brengt: verzorging, aanraking en ademhaling in één moment.",
        "intro_en": "Facial care that also quiets your mind: care, touch and breath in a single moment.",
        "items": [
            {"slug": "inner-balance-facial", "name": "Inner balance facial", "duration": 60, "price": 75, "show_duration": True,
             "desc": "Deze facial staat naast verzorging ook centraal voor mentale rust. Tijdens de gelaatsverzorging wordt je geest gekalmeerd met een zachte hoofd-, nek- en schoudermassage, aromatherapie en intuïtieve aanrakingen. Een moment van helderheid, rust en verbinding met jezelf.",
             "desc_en": "Beyond skincare, this facial is all about mental calm. While your skin is cared for, your mind is soothed with a gentle head, neck and shoulder massage, aromatherapy and intuitive touch. A moment of clarity, calm and connection with yourself."},
            {"slug": "heart-harmony-facial", "name": "Heart harmony facial", "duration": 75, "price": 85, "show_duration": True,
             "desc": "Een zachte, liefdevolle behandeling waarin je hart de hoofdrol krijgt. De facial start met hartcoherentie, een rustgevende ademhalingstechniek die je helpt zakken in je lichaam en je zenuwstelsel ontspant. Daarna volgen een zachte gelaatsverzorging en een gezichtsmassage met lichte drukpunten langs kaak en slapen.",
             "desc_en": "A gentle, loving treatment in which your heart takes centre stage. The facial begins with heart coherence, a calming breathing technique that helps you settle into your body and relaxes your nervous system. This is followed by gentle facial care and a face massage with light pressure points along the jaw and temples."},
            {"slug": "grounding-glow-facial", "name": "Grounding glow facial", "duration": 90, "price": 105, "show_duration": True,
             "desc": "Een zachte, voedende gelaatsbehandeling met een stevig collageenmasker, terwijl je rootchakra (het energiepunt voor veiligheid, stevigheid en zelfvertrouwen) aandacht krijgt. Tijdens de rustgevende voetmassage land je volledig terug in je lichaam.",
             "desc_en": "A gentle, nourishing facial with a firming collagen mask, while your root chakra (the energy centre of safety, stability and self-confidence) receives attention. During the soothing foot massage you land fully back in your body."},
        ],
    },
    {
        "id": "head-massage", "title": "Head massage",
        "intro": "Hoofdmassages brengen rust in je hoofd en ontspanning in je zenuwstelsel.",
        "intro_en": "Head massages bring calm to your mind and relaxation to your nervous system.",
        "items": [
            {"slug": "emotional-reset", "name": "Emotional reset", "duration": 45, "price": 50, "show_duration": True,
             "desc": "In deze liefdevolle hoofdmassage hoef je niets te doen, niets uit te leggen en niets vast te houden. Een zacht maar diepgaand ritueel waarin spanning mag smelten en emoties ruimte krijgen. Langzame, intuïtieve aanrakingen nodigen je lichaam uit om los te laten wat te zwaar is geworden. Aromatherapie verbindt deze ervaring met het 1e, 2e en 4e chakra.",
             "desc_en": "In this loving head massage there is nothing to do, nothing to explain and nothing to hold on to. A gentle yet profound ritual in which tension can melt and emotions are given space. Slow, intuitive touch invites your body to let go of what has become too heavy. Aromatherapy connects the experience with the 1st, 2nd and 4th chakra."},
            {"slug": "mindful-hair-flow", "name": "Mindful hair flow", "duration": 60, "price": 60, "show_duration": True,
             "desc": "Soms zit je hoofd zó vol dat denken niet meer helpt. In deze herstellende hoofdmassage komen ontspanning en verzorging samen: aangepaste massagetechnieken en aromatherapie activeren de hoofdhuid en stimuleren de doorbloeding. Ik werk met hair tools, voedende producten voor de haarwortels en een subtiele hair pulling-techniek die spanning loslaat. Afgestemd op stress en haaruitval.",
             "desc_en": "Sometimes your head is so full that thinking no longer helps. This restorative head massage combines relaxation and care: tailored massage techniques and aromatherapy activate the scalp and stimulate circulation. I work with hair tools, nourishing products for the hair roots and a subtle hair pulling technique that releases tension. Tailored to stress and hair loss."},
            {"slug": "nervous-system-reset", "name": "Nervous system reset", "duration": 75, "price": 70, "show_duration": True,
             "desc": "Deze hoofdmassage is speciaal ontworpen om je nervus vagus te stimuleren, de zenuw die je lichaam helpt kalmeren. Zachte, ritmische aanrakingen van hoofd, nek, slapen en haarwortels, ondersteund met bodytapping, begeleide meditatie en rustgevende lavendelolie.",
             "desc_en": "This head massage is specially designed to stimulate your vagus nerve, the nerve that helps your body calm down. Gentle, rhythmic touch of the head, neck, temples and hair roots, supported by body tapping, guided meditation and soothing lavender oil."},
        ],
    },
    {
        "id": "body-massage", "title": "Body massage",
        "intro": "Lichaamsmassages die spanning in je spieren helpen loslaten en je tot rust brengen.",
        "intro_en": "Body massages that help release tension in your muscles and bring you to rest.",
        "items": [
            {"slug": "back-bliss-therapy", "name": "Back bliss therapy", "duration": 60, "price": 75, "show_duration": True,
             "desc": "Een rugscrub, gevolgd door een pakking (chocolade of een andere keuze) terwijl de achterkant van je benen gemasseerd wordt. Afgewerkt met een hot stone-rugmassage en een hoofdmassage.",
             "desc_en": "A back scrub followed by a body wrap (chocolate or another choice) while the backs of your legs are massaged. Finished with a hot stone back massage and a head massage."},
            {"slug": "full-body-tapping", "name": "Full body tapping", "duration": 60, "price": 85, "show_duration": True,
             "desc": "Een ontspannende lichaamsmassage met zachte, ritmische tikjes op verschillende delen van het lichaam. Zo laat je spanning los, stroomt je energie door en komt je zenuwstelsel tot rust.",
             "desc_en": "A relaxing body massage with gentle, rhythmic taps on different parts of the body, to release tension, let your energy flow and calm your nervous system."},
            {"slug": "deep-tissue-twist", "name": "Deep tissue twist", "duration": 75, "price": 95, "show_duration": True,
             "desc": "Een volledige deep tissue-massage van de achterkant van je lichaam, afgewerkt met een hoofd-, nek- en oormassage. Dit is een stevigere massage, niet geschikt voor een gevoelige huid.",
             "desc_en": "A full deep tissue massage of the back of your body, finished with a head, neck and ear massage. This is a firmer massage, not suitable for sensitive skin."},
            {"slug": "deep-tissue-twist-90", "name": "Deep tissue twist (90 min)", "duration": 90, "price": 110, "show_duration": True,
             "desc": "Dezelfde stevige deep tissue-massage, met een kwartier extra.",
             "desc_en": "The same firm deep tissue massage, with an extra quarter of an hour."},
            {"slug": "energetic-reset", "name": "Energetic reset", "duration": 90, "price": 111, "show_duration": True,
             "desc": "Een marmapuntmassage, gevolgd door een aura reading en het in balans brengen van de eerste 7 chakra's, gecombineerd met aromatherapie en soundhealing. Om geblokkeerde energie vrij te laten en je innerlijke kracht weer op te wekken.",
             "desc_en": "A marma point massage followed by an aura reading and the balancing of the first 7 chakras, combined with aromatherapy and sound healing. To release blocked energy and reawaken your inner strength."},
        ],
    },
    {
        "id": "eluneya-reset", "title": "Eluneya Reset",
        "intro": "Een halve dag diepe ontspanning, herverbinding en innerlijke balans.",
        "intro_en": "Half a day of deep relaxation, reconnection and inner balance.",
        "items": [
            {"slug": "her-inner-light", "name": "Her inner light", "duration": 240, "price": 222, "show_duration": True,
             "desc": "Een uitnodiging om helemaal uit de doe-modus te stappen en terug te keren naar jezelf, op jouw tempo. We beginnen met een warm voetbad, een kruidenthee en een wellnesshapje. Daarna volgen een volledige lichaamsmassage, een verzorgende facial en een ontspannende haar- en hoofdmassage. We sluiten af met een visualisatieoefening en yin yoga.",
             "desc_en": "An invitation to step out of doing mode completely and return to yourself, at your own pace. We begin with a warm foot bath, herbal tea and a wellness snack. A full body massage, a nourishing facial and a relaxing hair and head massage follow. We close with a visualisation exercise and yin yoga."},
        ],
    },
    {
        # Niet in de prijslijst: staat als eigen blok (Geurbeleving) onderaan de pagina Behandelingen.
        "id": "discover-your-aura", "title": "Discover your aura", "in_menu": False, "intro": "",
        "items": [
            # Duurt "ongeveer een klein uurtje": de agenda houdt 60 min vrij.
            {"slug": "my-aura-moment", "name": "My aura moment", "duration": 60, "price": 0, "show_duration": True},
        ],
    },
]

JOURNEYS = [
    {"name": "Her Inner Harmony Journey", "tagline": "Een journey naar rust en balans", "tagline_en": "A journey towards calm and balance",
     "steps": ["Intake + chakra-observatie (1u30)", "1-op-1 yoga", "Lichaamsmassage", "Nervous system reset-hoofdmassage", "Inner balance facial", "Reflectiemoment"],
     "steps_en": ["Intake + chakra observation (1h30)", "1-to-1 yoga", "Body massage", "Nervous system reset head massage", "Inner balance facial", "Moment of reflection"]},
    {"name": "Her Feminine Flow Journey", "tagline": "Een journey naar zelfacceptatie en intuïtie", "tagline_en": "A journey towards self-acceptance and intuition",
     "steps": ["Intake + chakra-observatie (1u30)", "1-op-1 pilates", "Energetische lichaamsmassage", "Mindful hairflow-hoofdmassage", "Heart harmony facial", "Reflectiemoment"],
     "steps_en": ["Intake + chakra observation (1h30)", "1-to-1 pilates", "Energetic body massage", "Mindful hairflow head massage", "Heart harmony facial", "Moment of reflection"]},
    {"name": "Her Evolving Journey", "tagline": "Een journey naar innerlijke kracht en groei", "tagline_en": "A journey towards inner strength and growth",
     "steps": ["Intake + chakra-observatie (1u30)", "1-op-1 BBB-workout", "Deep tissue-lichaamsmassage", "Emotional reset-hoofdmassage", "Grounding glow facial", "Reflectiemoment"],
     "steps_en": ["Intake + chakra observation (1h30)", "1-to-1 BBB workout", "Deep tissue body massage", "Emotional reset head massage", "Grounding glow facial", "Moment of reflection"]},
]

ALL_ITEMS = [dict(it, category=c["title"], category_en=c.get("title_en", c["title"])) for c in CATEGORIES for it in c["items"]]

# ---------------------------------------------------------------------------
# 3. Kleine helpers
# ---------------------------------------------------------------------------
def esc(s):
    return (str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;"))


def price_txt(p):
    return L("Gratis", "Free") if p == 0 else f"€ {p:.2f}".replace(".", ",")


def dur_txt(m):
    if m < 60:
        return f"{m} min"
    h, r = divmod(m, 60)
    u = L("u", "h")
    return f"{h}{u}{r:02d}" if r else f"{h}{u}"


ICONS = {
    "arrow": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h16M14 6l6 6-6 6"/></svg>',
    "phone": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/></svg>',
    "whatsapp": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21l1.7-4.6A8.5 8.5 0 1 1 8 19.6z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.5-2-1-1 1a4 4 0 0 1-2-2l1-1-1-2z"/></svg>',
    "mail": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>',
    "pin": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-6.1-7-11.5a7 7 0 0 1 14 0C19 14.9 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
    "instagram": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r=".6" fill="currentColor"/></svg>',
}


def img(name, alt, sizes, w, h, cls="", eager=False):
    """Responsieve afbeelding (WebP, twee breedtes). w/h = intrinsieke maat van de grote variant."""
    small_w = 640
    loading = 'fetchpriority="high"' if eager else 'loading="lazy" decoding="async"'
    return (f'<img src="{{BASE}}assets/img/{name}-lg.webp" '
            f'srcset="{{BASE}}assets/img/{name}-sm.webp {small_w}w, {{BASE}}assets/img/{name}-lg.webp {w}w" '
            f'sizes="{sizes}" width="{w}" height="{h}" alt="{esc(alt)}" {loading}{(" class=" + chr(34) + cls + chr(34)) if cls else ""}>')


IMG = {  # naam: (breedte, hoogte) van de -lg-variant
    "zee-spiegel": (800, 1200), "zee-liggend": (1200, 800), "zee-samen": (800, 1200), "zee-meditatie": (800, 1200),
    "aida-portret": (696, 1200), "cupping": (736, 1104), "facial-gelaat": (736, 981), "hoofdmassage": (800, 1200),   # van eluneya.be
    "geurbeleving": (1114, 1703), "massage-rug": (1200, 1493), "massage-hoofd": (1200, 1777),
    "facial-masker": (1200, 1795), "reset-kaars": (1200, 2187),
}


def picture(name, alt, sizes, eager=False):
    w, h = IMG[name]
    return img(name, alt, sizes, w, h, eager=eager)


# ---------------------------------------------------------------------------
# 4. Gedeelde onderdelen
# ---------------------------------------------------------------------------
NAV = [("index.html", "Home", "Home"), ("behandelingen.html", "Behandelingen", "Treatments"), ("journeys.html", "Journeys", "Journeys"),
       ("over.html", "Over Aida", "About Aida"), ("contact.html", "Contact", "Contact")]


def nav():
    return [(h, L(nl, en)) for h, nl, en in NAV]


def day_name(dow):
    return L(DAY_NAMES[dow], DAY_NAMES_EN[dow])


def hours_list(cls="hours"):
    rows = []
    for dow in [1, 2, 3, 4, 5, 6, 0]:
        if dow in HOURS:
            o, c = HOURS[dow]
            rows.append(f'<li><span>{day_name(dow)}</span><span>{o} – {c}</span></li>')
        else:
            rows.append(f'<li class="closed"><span>{day_name(dow)}</span><span>{L("Gesloten", "Closed")}</span></li>')
    return f'<ul class="{cls}">' + "".join(rows) + "</ul>"


def hours_compact():
    return "<ul class=\"hours\">" + "".join(
        f'<li><span>{day_name(d)[:2]}</span> <span>{HOURS[d][0]} – {HOURS[d][1]}</span></li>' for d in [1, 2, 3, 4, 5, 6, 0] if d in HOURS) + "</ul>"


def wa_link(text=None):
    from urllib.parse import quote
    if text is None:
        text = L("Hallo Aida, ik heb een vraag over een behandeling.", "Hi Aida, I have a question about a treatment.")
    return f'https://wa.me/{SITE["whatsapp"]}?text={quote(text)}'


def contact_lines():
    s = SITE
    maps = "https://www.google.com/maps/search/?api=1&query=" + f'{s["street"]} {s["postal"]} {s["city"]}'.replace(" ", "+")
    return f"""<ul class="contact-lines">
  <li><a href="{wa_link()}" target="_blank" rel="noopener">{ICONS['whatsapp']}<span>WhatsApp<span class="visually-hidden"> {L("(opent in nieuw venster)", "(opens in a new window)")}</span></span></a></li>
  <li><a href="tel:{s['phone_e164']}">{ICONS['phone']}<span>{s['phone_display']}</span></a></li>
  <li><a href="mailto:{s['email']}">{ICONS['mail']}<span>{s['email']}</span></a></li>
  <li><a href="{maps}" target="_blank" rel="noopener">{ICONS['pin']}<span>{s['street']}, {s['postal']} {s['city']}<span class="visually-hidden"> {L("(route in Google Maps, nieuw venster)", "(directions in Google Maps, new window)")}</span></span></a></li>
  <li><a href="{s['instagram']}" target="_blank" rel="noopener">{ICONS['instagram']}<span>{s['instagram_handle']}<span class="visually-hidden"> {L("op Instagram (nieuw venster)", "on Instagram (new window)")}</span></span></a></li>
</ul>"""


def nav_links(active, mobile=False):
    """Hoofdmenu. Het Shop-item (met submenu) verschijnt na Journeys zodra de shop zichtbaar is (zie shop.py)."""
    out = []
    for href, label in nav():
        cur = ' aria-current="page"' if href == active else ""
        out.append(f'<a href="{{BASE}}{href}"{cur}>{label}</a>')
        if href == "journeys.html" and shop_on():
            out.append(shop.nav_item(active == "shop", mobile))
    return "".join(out)


def shop_on():
    """De shop bestaat (voorlopig) enkel in het Nederlands; Engelse pagina's tonen geen shoplinks."""
    return shop.visible() and LANG == "nl"


# Pagina's die in beide talen bestaan (bestandsnaam in src/pages/ en src/pages/en/).
def bilingual(path):
    return (SRC / path).exists() and (SRC_EN / path).exists() and path != "404.html"


def lang_href(path):
    """Link naar dezelfde pagina in de andere taal (of de startpagina als die niet bestaat). Relatief t.o.v. {BASE}."""
    target = path if bilingual(path) else "index.html"
    return "../" + target if LANG == "en" else "en/" + target


def lang_switch(path):
    other_label = L("English", "Nederlands")
    other_code = L("EN", "NL")
    cur_code = L("NL", "EN")
    hreflang = L("en", "nl-BE")
    return (f'<div class="lang-switch" role="group" aria-label="{L("Taal", "Language")}">'
            f'<span aria-current="true">{cur_code}</span>'
            f'<a href="{{BASE}}{lang_href(path)}" hreflang="{hreflang}" lang="{hreflang}" aria-label="{other_label}">{other_code}</a></div>')


def header(active, path="index.html"):
    links = nav_links(active)
    mobile_links = nav_links(active, mobile=True)
    cart = shop.cart_link() if shop_on() else ""
    book = L("Maak afspraak", "Book now")
    return f"""<a class="skip-link" href="#inhoud">{L("Ga naar de inhoud", "Skip to content")}</a>
<header class="site-header">
  <div class="container nav-inner">
    <a class="logo" href="{{BASE}}index.html" aria-label="{L("Eluneya, naar de startpagina", "Eluneya, to the home page")}">ELUNEYA</a>
    <nav class="nav-links" aria-label="{L("Hoofdmenu", "Main menu")}">{links}</nav>
    {lang_switch(path)}
    <a class="btn btn-dark nav-cta" href="{{BASE}}afspraak.html">{book}</a>{cart}
    <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="mobile-menu" aria-label="{L("Menu openen", "Open menu")}"><span></span><span></span><span></span></button>
  </div>
  <nav class="mobile-menu" id="mobile-menu" aria-label="{L("Mobiel menu", "Mobile menu")}">
    {mobile_links}{"".join(ext_link(l, h) for l, h in shop_links())}
    <a class="btn btn-dark" href="{{BASE}}afspraak.html">{book}</a>
    <p class="menu-meta">{SITE['street']}, {SITE['city']} · {L("op afspraak", "by appointment")}</p>
  </nav>
</header>"""


def shop_links():
    """Cadeaubonnen en webwinkel lopen nog via SalonRound (zie docs/OVERSTAP-SALONROUND.md).
    Zodra de eigen shop producten heeft, verwijst Webwinkel naar /shop/."""
    sr = "https://salonround.com/widget/{}/?1=eluneya&amp;language=" + LANG
    links = [(L("Cadeaubonnen", "Gift vouchers"), sr.format("gift-cards"))]
    if not shop_on():
        links.append((L("Webwinkel", "Web shop"), sr.format("webstore")))
    return links


def ext_link(label, href, cls=""):
    c = f' class="{cls}"' if cls else ""
    return (f'<a{c} href="{href}" target="_blank" rel="noopener">{label}'
            f'<span class="visually-hidden"> {L("(opent in nieuw venster)", "(opens in a new window)")}</span></a>')


def gift_strip():
    btns = "".join(ext_link(l, h, "btn btn-outline") for l, h in shop_links())
    return f"""<section class="gift-strip" aria-labelledby="gift-title">
  <div class="container">
    <div>
      <h2 id="gift-title">{L("Geef een moment van rust cadeau", "Give a moment of calm")}</h2>
      <p>{L("Een cadeaubon met een bedrag naar keuze, 2 jaar geldig.", "A gift voucher for any amount, valid for 2 years.")}</p>
    </div>
    <div class="btn-group">{btns}</div>
  </div>
</section>"""


def footer():
    s = SITE
    menu = "".join(f'<li><a href="{{BASE}}{h}">{l}</a></li>' for h, l in nav())
    if shop_on():
        menu += f'<li><a href="{{BASE}}shop/">Shop</a></li>'
    menu += "".join(f"<li>{ext_link(l, h)}</li>" for l, h in shop_links())
    return gift_strip() + f"""
<footer class="site-footer">
  <div class="container">
    <div class="footer-grid">
      <div class="footer-brand">
        <a class="logo" href="{{BASE}}index.html">ELUNEYA</a>
        <p>{L("Massages, facials en journeys om terug te keren naar jezelf.", "Massages, facials and journeys to return to yourself.")} Glow from the inside out.</p>
      </div>
      <div class="footer-col">
        <h2>Menu</h2>
        <ul>{menu}<li><a href="{{BASE}}afspraak.html">{L("Maak afspraak", "Book now")}</a></li></ul>
      </div>
      <div class="footer-col">
        <h2>{L("Openingsuren", "Opening hours")}</h2>
        {hours_compact()}
        <p style="margin-top:8px;font-size:.85rem">{L("Enkel op afspraak.", "By appointment only.")}</p>
      </div>
      <div class="footer-col">
        <h2>Contact</h2>
        <ul>
          <li>{s['street']}<br>{s['postal']} {s['city']}</li>
          <li><a href="tel:{s['phone_e164']}">{s['phone_display']}</a></li>
          <li><a href="{wa_link()}" target="_blank" rel="noopener">WhatsApp</a></li>
          <li><a href="mailto:{s['email']}">{s['email']}</a></li>
          <li><a href="{s['instagram']}" target="_blank" rel="noopener">Instagram</a></li>
        </ul>
      </div>
    </div>
    <div class="footer-bottom">
      <p>© <span data-year>2026</span> Eluneya · {s['legal_name']} · {s['street']}, {s['postal']} {s['city']} · {L("Ondernemings- en btw-nummer", "Company and VAT number")} {s['vat_display']}</p>
      <nav aria-label="{L("Juridisch", "Legal")}"><a href="{{BASE}}privacy.html">{L("Privacyverklaring", "Privacy policy")}</a><a href="{{BASE}}voorwaarden.html">{L("Algemene voorwaarden", "Terms and conditions")}</a></nav>
    </div>
  </div>
</footer>"""


def cta_band(title=None, text=None, btn_href="afspraak.html", btn=None, second=True):
    title = title or L("Klaar om terug te keren naar jezelf?", "Ready to return to yourself?")
    text = text or L("Kies een behandeling en een moment dat bij je past, of start met een gratis intakegesprek.",
                     "Choose a treatment and a time that suits you, or start with a free intake session.")
    btn = btn or L("Maak afspraak", "Book now")
    sec = (f'<a class="btn btn-outline-light" href="{wa_link()}" target="_blank" rel="noopener">{ICONS["whatsapp"]}{L("Stuur een bericht", "Send a message")}</a>' if second else "")
    return f"""<section class="cta-band on-dark">
  <div class="container">
    <p class="eyebrow">Eluneya</p>
    <h2 class="reveal">{title}</h2>
    <p class="reveal d1">{text}</p>
    <div class="btn-group reveal d2"><a class="btn btn-light" href="{{BASE}}{btn_href}">{btn}</a>{sec}</div>
  </div>
</section>"""


# ---------------------------------------------------------------------------
# 5. Dynamische blokken voor pagina's
# ---------------------------------------------------------------------------
MENU_PHOTOS = {"back-reset": "massage-rug", "facials": "facial-masker", "head-massage": "hoofdmassage"}


def services_menu():
    out = []
    for c in CATEGORIES:
        if not c.get("in_menu", True):
            continue
        items = []
        for it in c["items"]:
            meta = [dur_txt(it["duration"])] if it["show_duration"] else []
            meta_html = f'<p class="meta">{" · ".join(meta)}</p>' if meta else ""
            desc = f'<p class="desc">{esc(tr(it, "desc"))}</p>' if it.get("desc") else ""
            inc = ""
            if it.get("includes"):
                inc = f'<ul class="includes" aria-label="{L("Inbegrepen", "Included")}">' + "".join(f"<li>{esc(x)}</li>" for x in tr(it, "includes")) + "</ul>"
            todo = "" if it["show_duration"] else "<!-- CONTROLEREN: duur van deze behandeling (agenda rekent nu met " + str(it["duration"]) + " min) -->"
            if c.get("cards"):
                pic = picture(it["photo"], "", "(min-width: 900px) 33vw, 100vw")
                items.append(f"""<article class="ritual">
  <div class="media">{pic}</div>
  <p class="num">{L("Ritueel", "Ritual")} {len(items) + 1}</p>
  <h3>{esc(tr(it, 'name'))}</h3>
  <p class="ritual-meta"><span class="price">{price_txt(it['price'])}</span>{"".join(f"<span>{m}</span>" for m in meta)}</p>
  {desc}{inc}
  <a class="btn btn-outline" href="{{BASE}}afspraak.html?behandeling={it['slug']}">{L("Boek", "Book")} {esc(tr(it, 'name'))}</a>
</article>""")
                continue
            items.append(f"""<article class="menu-item">{todo}
  <h3>{esc(tr(it, 'name'))}</h3><p class="price">{price_txt(it['price'])}</p>
  {meta_html}{desc}{inc}
  <a class="arrow-link book" href="{{BASE}}afspraak.html?behandeling={it['slug']}">{L("Boek", "Book")} {esc(tr(it, 'name'))}{ICONS['arrow']}</a>
</article>""")
        photo = ""
        if c["id"] in MENU_PHOTOS:
            pic = picture(MENU_PHOTOS[c["id"]], "", "(min-width: 900px) 34vw, 100vw")
            photo = f'\n  <div class="menu-photo"><div class="media">{pic}</div></div>'
        out.append(f"""<section class="menu-category reveal{' has-photo' if photo else ' has-cards' if c.get('cards') else ''}" id="{c['id']}" aria-labelledby="h-{c['id']}">{photo}
  <div class="menu-body">
  <div class="menu-category-head"><h2 id="h-{c['id']}">{tr(c, 'title')}</h2><p>{tr(c, 'intro')}</p></div>
  <div class="{'ritual-grid' if c.get('cards') else 'menu-list'}">{''.join(items)}</div>
  </div>
</section>""")
    return "\n".join(out)


def journeys_html():
    out = []
    for i, j in enumerate(JOURNEYS, 1):
        steps = "".join(f"<li>{esc(s)}</li>" for s in tr(j, "steps"))
        out.append(f"""<article class="journey reveal d{i-1 if i > 1 else ''}">
  <span class="num">0{i}</span>
  <h2>{esc(j['name'])}</h2>
  <p class="tagline">{esc(tr(j, 'tagline'))}</p>
  <ol aria-label="{L("Wat de journey omvat", "What the journey includes")}">{steps}</ol>
  <a class="btn btn-outline" href="{wa_link(L('Hallo Aida, ik heb interesse in de ', 'Hi Aida, I am interested in the ') + j['name'] + '.')}" target="_blank" rel="noopener">{ICONS['whatsapp']}{L("Vraag info", "Ask for info")}</a>
</article>""".replace('class="journey reveal d"', 'class="journey reveal"'))
    return "\n".join(out)


def booking_select():
    groups = []
    for c in CATEGORIES:
        opts = "".join(
            f'<option value="{it["slug"]}">{esc(tr(it, "name"))} — {price_txt(it["price"])}</option>' for it in c["items"])
        groups.append(f'<optgroup label="{esc(tr(c, "title"))}">{opts}</optgroup>')
    return f'<option value="">{L("Kies een behandeling", "Choose a treatment")}</option>' + "".join(groups)


def price_range():
    paid = [it["price"] for it in ALL_ITEMS if it["price"] > 0]
    return f"€{min(paid)} – €{max(paid)}"


# ---------------------------------------------------------------------------
# 6. Structured data
# ---------------------------------------------------------------------------
def business_ld():
    s = SITE
    offers = [{
        "@type": "Offer", "price": f'{it["price"]:.2f}', "priceCurrency": "EUR",
        "itemOffered": {"@type": "Service", "name": tr(it, "name"), "category": tr(it, "category")},
    } for it in ALL_ITEMS]
    data = {
        "@context": "https://schema.org",
        "@type": "HealthAndBeautyBusiness",
        "@id": s["domain"] + "/#bedrijf",
        "name": s["name"],
        "url": s["domain"] + "/",
        "description": L("Massages, facials en begeleide journeys in Wevelgem, op afspraak. Lichaamsgerichte en energetische begeleiding door Aida.",
                         "Massages, facials and guided journeys in Wevelgem, by appointment. Body-focused and energetic guidance by Aida."),
        "image": s["domain"] + "/og-image.jpg",
        "logo": s["domain"] + "/icon-512.png",
        "telephone": s["phone_e164"],
        "email": s["email"],
        "vatID": s["vat_id"],
        "priceRange": price_range(),
        "address": {"@type": "PostalAddress", "streetAddress": s["street"], "postalCode": s["postal"],
                    "addressLocality": s["city"], "addressCountry": s["country"]},
        "founder": {"@type": "Person", "name": s["owner"]},
        "sameAs": [s["instagram"]],
        "openingHoursSpecification": [
            {"@type": "OpeningHoursSpecification", "dayOfWeek": SCHEMA_DAYS[d], "opens": o, "closes": c}
            for d, (o, c) in sorted(HOURS.items(), key=lambda kv: (kv[0] or 7))],
        "hasOfferCatalog": {"@type": "OfferCatalog", "name": L("Behandelingen", "Treatments"), "itemListElement": offers},
    }
    return json.dumps(data, ensure_ascii=False, indent=2)


def breadcrumb_ld(label, path):
    d = SITE["domain"] + L("", "/en")
    return json.dumps({
        "@context": "https://schema.org", "@type": "BreadcrumbList",
        "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "Home", "item": d + "/"},
            {"@type": "ListItem", "position": 2, "name": label, "item": d + "/" + path},
        ]}, ensure_ascii=False, indent=2)


# ---------------------------------------------------------------------------
# 7. <head>
# ---------------------------------------------------------------------------
# Donker thema (assets/css/dark.css). False = de lichte versie.
DARK = True
THEME_COLOR = "#14100d" if DARK else "#ffffff"
# Pagina's met goudstof op de achtergrond (assets/js/stof.js); boeken en juridische teksten blijven rustig.
DUST_PAGES = {"index.html", "behandelingen.html", "journeys.html", "over.html", "contact.html"} if DARK else set()


def page_url(path, lang):
    """Absolute URL van een pagina in een taal (index.html → map)."""
    d = SITE["domain"] + ("/en" if lang == "en" else "")
    return d + "/" + ("" if path == "index.html" else path[: -len("index.html")] if path.endswith("/index.html") else path)


def head(meta, path):
    d = SITE["domain"]
    canonical = page_url(path, LANG)
    alternates = ""
    if bilingual(path) and not meta.get("noindex"):
        alternates = (f'\n  <link rel="alternate" hreflang="nl-BE" href="{page_url(path, "nl")}">'
                      f'\n  <link rel="alternate" hreflang="en" href="{page_url(path, "en")}">'
                      f'\n  <link rel="alternate" hreflang="x-default" href="{page_url(path, "nl")}">')
    robots = '<meta name="robots" content="noindex, follow">' if meta.get("noindex") else ""
    ld = ""
    for block in meta.get("_ld", []):
        ld += f'\n  <script type="application/ld+json">\n{block}\n  </script>'
    og_size = "" if meta.get("og_image") else '\n  <meta property="og:image:width" content="1200">\n  <meta property="og:image:height" content="630">'
    extra_css = "".join(f'\n  <link rel="stylesheet" href="{{BASE}}assets/css/{c}">' for c in meta.get("styles", []))
    dust_js = '\n  <script src="{BASE}assets/js/stof.js" defer></script>' if path in DUST_PAGES else ""
    if DARK:
        extra_css += '\n  <link rel="stylesheet" href="{BASE}assets/css/dark.css" media="screen">'
    cart_js = '\n  <script src="{BASE}assets/js/cart.js" defer></script>' if shop_on() else ""
    preload_img = ""
    if meta.get("preload_hero"):
        preload_img = ('\n  <link rel="preload" as="image" href="{BASE}assets/img/zee-spiegel-lg.webp" '
                       'imagesrcset="{BASE}assets/img/zee-spiegel-sm.webp 640w, {BASE}assets/img/zee-spiegel-lg.webp 800w" imagesizes="(min-width: 900px) min(58vw, 960px), 100vw" fetchpriority="high">')
    return f"""<!doctype html>
<html lang="{L('nl-BE', 'en')}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{esc(meta['title'])}</title>
  <meta name="description" content="{esc(meta['description'])}">
  {robots}
  <link rel="canonical" href="{canonical}">{alternates}
  <meta name="theme-color" content="{THEME_COLOR}">

  <meta property="og:type" content="{meta.get('og_type', 'website')}">
  <meta property="og:locale" content="{L('nl_BE', 'en_GB')}">
  <meta property="og:site_name" content="Eluneya">
  <meta property="og:title" content="{esc(meta.get('og_title', meta['title']))}">
  <meta property="og:description" content="{esc(meta['description'])}">
  <meta property="og:url" content="{canonical}">
  <meta property="og:image" content="{meta.get('og_image', d + '/og-image.jpg')}">{og_size}
  <meta property="og:image:alt" content="{esc(meta.get('og_image_alt', L('Eluneya — Glow from the inside out. Massages, facials en journeys in Wevelgem.', 'Eluneya — Glow from the inside out. Massages, facials and journeys in Wevelgem.')))}">
  <meta name="twitter:card" content="summary_large_image">

  <link rel="icon" href="{{BASE}}favicon.ico" sizes="any">
  <link rel="icon" href="{{BASE}}favicon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="{{BASE}}apple-touch-icon.png">
  <link rel="manifest" href="{{BASE}}site.webmanifest">

  <link rel="preload" href="{{BASE}}assets/fonts/poppins-latin-300-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="{{BASE}}assets/fonts/{"eluneya-display" if DARK else "cormorant-garamond-latin-400-normal"}.woff2" as="font" type="font/woff2" crossorigin>{preload_img}
  <link rel="stylesheet" href="{{BASE}}assets/css/style.css">{extra_css}
  <script>document.documentElement.classList.add('js');</script>
  <script src="{{BASE}}assets/js/main.js" defer></script>
  <script src="{{BASE}}assets/js/config.js" defer></script>
  <script src="{{BASE}}assets/js/services.js" defer></script>
  <script src="{{BASE}}assets/js/promotions.js" defer></script>{dust_js}{cart_js}{meta.get('extra_head', '')}{ld}
</head>"""


# ---------------------------------------------------------------------------
# 8. Bouwen
# ---------------------------------------------------------------------------
def build_pages():
    global LANG
    for lang, src_dir, prefix, base in (("nl", SRC, "", ""), ("en", SRC_EN, "en/", "")):
        LANG = lang
        _build_lang(src_dir, prefix, base)
    LANG = "nl"


def _build_lang(src_dir, prefix, page_base):
    blocks = {
        "SERVICES_MENU": services_menu,
        "JOURNEYS": journeys_html,
        "HOURS_LIST": hours_list,
        "CONTACT_LINES": contact_lines,
        "CTA_BAND": cta_band,
        "BOOKING_SELECT": booking_select,
        "WA_LINK": wa_link,
        "STREET": lambda: SITE["street"], "POSTAL": lambda: SITE["postal"], "CITY": lambda: SITE["city"],
        "PHONE": lambda: SITE["phone_display"], "PHONE_E164": lambda: SITE["phone_e164"],
        "EMAIL": lambda: SITE["email"], "VAT": lambda: SITE["vat_display"], "KBO": lambda: SITE["kbo"],
        "LEGAL_NAME": lambda: SITE["legal_name"], "INSTAGRAM": lambda: SITE["instagram"],
        "MIN_NOTICE": lambda: str(BOOKING["min_notice_hours"]),
        "ICON_ARROW": lambda: ICONS["arrow"], "ICON_WHATSAPP": lambda: ICONS["whatsapp"], "ICON_PHONE": lambda: ICONS["phone"],
    }
    pic_re = re.compile(r"\{\{PIC (\S+) \"([^\"]*)\" \"([^\"]*)\"( eager)?\}\}")
    cta_re = re.compile(r"\{\{CTA_BAND (\{.*?\})\}\}", re.S)

    for src in sorted(src_dir.glob("*.html")):
        raw = src.read_text(encoding="utf-8")
        m = re.match(r"\s*<!--meta\s*(\{.*?\})\s*-->\s*", raw, re.S)
        meta = json.loads(m.group(1))
        if meta.get("requires_shop") and not shop_on():
            continue   # winkelmand enkel bouwen als de shop zichtbaar is
        body = raw[m.end():]
        path = src.name
        base = "/" + prefix if path == "404.html" else page_base

        ld = []
        if meta.get("ld_business"):
            ld.append(business_ld())
        if meta.get("breadcrumb"):
            ld.append(breadcrumb_ld(meta["breadcrumb"], path))
        meta["_ld"] = ld
        if meta.get("scripts"):
            meta["extra_head"] = "".join('\n  <script src="{BASE}assets/js/' + s + '" defer></script>' for s in meta["scripts"])
        if meta.get("booking"):
            meta["extra_head"] = '\n  <script src="{BASE}assets/js/booking.js" defer></script>'

        body = pic_re.sub(lambda mm: picture(mm.group(1), mm.group(2), mm.group(3), bool(mm.group(4))), body)
        body = cta_re.sub(lambda mm: cta_band(**json.loads(mm.group(1))), body)
        for key, fn in blocks.items():
            body = body.replace("{{" + key + "}}", fn())
        left = re.findall(r"\{\{[A-Z_ ]+.*?\}\}", body)
        if left:
            raise SystemExit(f"{path}: onvervangen blokken {left}")

        write_page(meta, path, body, base, path if path != "afspraak.html" else "", out_prefix=prefix)


def write_page(meta, path, body, base, active, out_prefix=""):
    """Zet <head>, header, inhoud en footer samen en schrijft de pagina (path mag submappen bevatten).
    out_prefix "en/" schrijft naar site/en/ (de taal komt uit LANG)."""
    body_cls = meta.get("body_class", "")
    html = (head(meta, path) + f'\n<body{" class=" + chr(34) + body_cls + chr(34) if body_cls else ""}>\n'
            + header(active, path) + "\n" + body.strip() + "\n" + footer() + "\n</body>\n</html>\n")
    if out_prefix:
        # Engelse pagina's staan in site/en/: pagina-links blijven in die map, bestanden (css, js, beelden, iconen) staan één niveau hoger.
        html = re.sub(r"\{BASE\}(?=assets/|favicon|apple-touch-icon|site\.webmanifest|icon-|og-image)", base + "../" if base else "../", html)
    html = html.replace("{BASE}", base)
    html = re.sub(r"\n\s*\n\s*\n", "\n\n", html)
    path = out_prefix + path
    target = OUT / path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(html, encoding="utf-8")
    print("gebouwd:", path)


def build_services_js():
    data = {
        "services": [{"slug": it["slug"], "name": it["name"], "nameEn": it.get("name_en", it["name"]),
                      "category": it["category"], "categoryEn": it["category_en"], "duration": it["duration"],
                      "price": it["price"], "showDuration": it["show_duration"]} for it in ALL_ITEMS],
        "openingHours": {str(k): list(v) for k, v in HOURS.items()},
        "rules": {"slotStep": BOOKING["slot_step"], "bufferMinutes": BOOKING["buffer_minutes"],
                  "minNoticeHours": BOOKING["min_notice_hours"], "maxDaysAhead": BOOKING["max_days_ahead"]},
        "contact": {"whatsapp": SITE["whatsapp"], "phoneDisplay": SITE["phone_display"], "phoneE164": SITE["phone_e164"],
                    "address": f'{SITE["street"]}, {SITE["postal"]} {SITE["city"]}'},
    }
    js = ("/* GEGENEREERD door src/build.py — niet met de hand aanpassen.\n"
          "   Behandelingen, openingsuren en boekingsregels (gelijk aan supabase/schema.sql). */\n"
          "window.ELUNEYA_DATA = " + json.dumps(data, ensure_ascii=False, indent=2) + ";\n")
    (OUT / "assets/js/services.js").write_text(js, encoding="utf-8")
    print("gebouwd: assets/js/services.js")


def build_sql_seed():
    """Vult de seed-blokken in supabase/schema.sql met dezelfde gegevens als de site."""
    sql_path = ROOT / "supabase" / "schema.sql"
    sql = sql_path.read_text(encoding="utf-8")
    svc = ",\n".join(
        f"  ('{it['slug']}', '{it['name'].replace(chr(39), chr(39) * 2)}', {it['duration']}, {it['price']:.2f})" for it in ALL_ITEMS)
    hrs = ",\n".join(f"  ({d}, '{o}', '{c}')" for d, (o, c) in sorted(HOURS.items()))
    settings = (f"  buffer_minutes := {BOOKING['buffer_minutes']};\n  min_notice_hours := {BOOKING['min_notice_hours']};\n"
                f"  max_days_ahead := {BOOKING['max_days_ahead']};\n  max_open_per_email := {BOOKING['max_open_per_email']};\n  slot_step := {BOOKING['slot_step']};")
    def fill(text, tag, content, indent=""):
        pat = re.compile(r"(" + indent + "-- @" + tag + r"-start\n)(?:.*?\n)?(" + indent + "-- @" + tag + "-end)", re.S)
        if not pat.search(text):
            raise SystemExit("schema.sql: markering @" + tag + " niet gevonden")
        return pat.sub(lambda m: m.group(1) + content + "\n" + m.group(2), text)
    sql = fill(sql, "services", svc)
    sql = fill(sql, "hours", hrs)
    sql = fill(sql, "settings", settings, "  ")
    sql_path.write_text(sql, encoding="utf-8")
    print("bijgewerkt: supabase/schema.sql")


def build_seo_files():
    d = SITE["domain"]
    pages = [("index.html", "1.0"), ("behandelingen.html", "0.9"), ("afspraak.html", "0.9"), ("journeys.html", "0.8"),
             ("over.html", "0.7"), ("contact.html", "0.8"), ("privacy.html", "0.2"), ("voorwaarden.html", "0.2")]
    pages += [("en/" + p, pr) for p, pr in pages if bilingual(p)]
    pages += shop.sitemap_urls()
    import datetime
    today = datetime.date.today().isoformat()
    urls = "".join(
        f"  <url><loc>{d}/{'' if p == 'index.html' else 'en/' if p == 'en/index.html' else p}</loc><lastmod>{today}</lastmod><priority>{pr}</priority></url>\n"
        for p, pr in pages)
    (OUT / "sitemap.xml").write_text('<?xml version="1.0" encoding="UTF-8"?>\n'
                                     '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls + "</urlset>\n", encoding="utf-8")
    (OUT / "robots.txt").write_text(f"User-agent: *\nAllow: /\n\nSitemap: {d}/sitemap.xml\n", encoding="utf-8")
    manifest = {
        "name": "Eluneya", "short_name": "Eluneya", "lang": "nl-BE",
        "description": "Massages, facials en journeys in Wevelgem.",
        "start_url": "/", "display": "browser", "background_color": THEME_COLOR, "theme_color": THEME_COLOR,
        "icons": [{"src": "/icon-192.png", "sizes": "192x192", "type": "image/png"},
                  {"src": "/icon-512.png", "sizes": "512x512", "type": "image/png"},
                  {"src": "/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"}],
    }
    (OUT / "site.webmanifest").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("gebouwd: sitemap.xml, robots.txt, site.webmanifest")


if __name__ == "__main__":
    build_pages()
    shop.build(write_page=write_page, domain=SITE["domain"], out=OUT, wa_link=wa_link, cta_band=cta_band)
    build_services_js()
    build_sql_seed()
    build_seo_files()
