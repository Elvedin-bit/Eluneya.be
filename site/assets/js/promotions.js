/* =============================================================================
   Eluneya — promoties op de website: popup + banner
   Leest de lopende promoties uit Supabase (tabel promotions; de database laat bezoekers
   enkel actieve promoties binnen hun start- en einddatum zien) en toont ze.
   Er wordt niets geschreven en er zit geen geheime sleutel in: enkel de publieke sleutel.
   Beheer gebeurt door Aida in admin.html → tabblad Promoties.
   ========================================================================== */
(function () {
  'use strict';

  var CFG = window.ELUNEYA_CONFIG || {};
  var DATA = window.ELUNEYA_DATA || { services: [] };
  if (!/^https:\/\/[^\s]+$/.test(CFG.supabaseUrl || '') || !CFG.supabaseKey) { return; }

  var SPECIALS_DELAY = 1500;      // pop-up met enkel specials: kort na het openen van de pagina (ms)
  var COOKIE_WAIT = 10000;        // zolang krijgt de cookiemelding voorrang (ms)
  var POPUP_REPEAT_DAYS = 7;      // een popup die gezien werd, komt pas na zoveel dagen terug
  var STORE = 'eluneya:';
  var root = document.documentElement;
  var script = document.currentScript;
  var BASE = script && script.src ? script.src.replace(/assets\/js\/promotions\.js.*$/, '') : '';
  var onBooking = /afspraak(\.html)?\/?$/.test(window.location.pathname);
  // Engelse pagina's (site/en/): teksten in het Engels en links naar de Engelse afsprakenpagina.
  // Titel en beschrijving van een promotie komen uit de admin en blijven zoals Aida ze schreef.
  var EN = /^en/i.test(root.lang || '');
  function t(nl, en) { return EN ? en : nl; }

  /* ---------- opslag (kan ontbreken of geweigerd worden: dan gewoon zonder geheugen) ---------- */
  function read(kind, key) { try { return window[kind].getItem(STORE + key); } catch (e) { return null; } }
  function write(kind, key, val) { try { window[kind].setItem(STORE + key, val); } catch (e) { /* negeren */ } }

  /* ---------- gegevens ---------- */
  var COLS = 'id,title,description,image_url,discount_type,discount_value,service_slug,end_date,show_popup,show_banner,popup_delay,button_text,priority,requires_code';

  function load() {
    var headers = { apikey: CFG.supabaseKey, Accept: 'application/json' };
    if (/^eyJ/.test(CFG.supabaseKey)) { headers.Authorization = 'Bearer ' + CFG.supabaseKey; }
    var ctrl = new AbortController(), timer = window.setTimeout(function () { ctrl.abort(); }, 8000);
    return fetch(CFG.supabaseUrl.replace(/\/+$/, '') + '/rest/v1/promotions?select=' + COLS + '&order=priority.desc,end_date.asc',
      { headers: headers, signal: ctrl.signal })
      .then(function (res) { return res.ok ? res.json() : []; })
      .then(function (rows) { return Array.isArray(rows) ? rows.filter(valid) : []; })
      .catch(function () { return []; })
      .finally(function () { window.clearTimeout(timer); });
  }

  function valid(p) {
    return p && typeof p.id === 'string' && typeof p.title === 'string' && p.title &&
      (p.discount_type === 'percentage' || p.discount_type === 'fixed') && isFinite(+p.discount_value);
  }

  /* ---------- teksten ---------- */
  function serviceName(p) {
    var s = (DATA.services || []).filter(function (x) { return x.slug === p.service_slug; })[0];
    return s ? ((EN && s.nameEn) || s.name) : null;
  }
  function discountLabel(p) {
    var v = +p.discount_value;
    return p.discount_type === 'percentage' ? String(v).replace('.', ',') + t('% korting', '% off') : '€ ' + v.toFixed(2).replace('.00', '').replace('.', ',') + t(' korting', ' off');
  }
  function offerPhrase(p) {
    var name = serviceName(p);
    return discountLabel(p) + (name ? t(' op ', ' ') + name : (p.service_slug ? '' : t(' op elke behandeling', ' every treatment'))) + (p.requires_code ? t(' met promotiecode', ' with promo code') : '');
  }
  function untilText(p) {
    if (!p.end_date) { return ''; }
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(p.end_date);
    if (!m) { return ''; }
    return t('Tot en met ', 'Until ') + new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString(t('nl-BE', 'en-GB'), { day: 'numeric', month: 'long' });
  }
  function bookHref(p) {
    var known = p.service_slug && (DATA.services || []).some(function (s) { return s.slug === p.service_slug; });
    return BASE + (EN ? 'en/' : '') + 'afspraak.html' + (known ? '?behandeling=' + encodeURIComponent(p.service_slug) : '');
  }
  function button(p) { return (p.button_text && String(p.button_text).trim()) || t('Boek nu', 'Book now'); }
  function node(tag, cls, text) { var e = document.createElement(tag); if (cls) { e.className = cls; } if (text != null) { e.textContent = text; } return e; }
  var CLOSE_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

  /* ---------- banner ---------- */
  function showBanner(p) {
    var header = document.querySelector('.site-header');
    if (!header || read('sessionStorage', 'banner-closed')) { return false; }

    var bar = node('div', 'promo-banner');
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', t('Actie', 'Offer'));
    var inner = node('div', 'container promo-banner-inner');
    var text = node('p', 'promo-banner-text');
    text.append(node('strong', null, p.title), document.createTextNode(' '), node('span', 'promo-banner-offer', offerPhrase(p)));
    var link = node('a', 'promo-banner-btn', button(p));
    link.href = bookHref(p);
    var close = node('button', 'promo-banner-close');
    close.type = 'button';
    close.setAttribute('aria-label', t('Banner sluiten', 'Close banner'));
    close.innerHTML = CLOSE_SVG;
    inner.append(text, link, close);
    bar.append(inner);
    header.parentNode.insertBefore(bar, header);
    root.classList.add('has-promo-banner');

    // De header zweeft vast bovenaan; hij schuift mee omlaag zolang de banner nog zichtbaar is.
    function sync() { root.style.setProperty('--promo-h', Math.max(0, bar.offsetHeight - (window.pageYOffset || 0)) + 'px'); }
    window.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);
    sync();

    close.addEventListener('click', function () {
      write('sessionStorage', 'banner-closed', '1');        // tijdens dit bezoek geen banner meer
      window.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
      bar.remove();
      root.classList.remove('has-promo-banner');
      root.style.removeProperty('--promo-h');
    });
    return true;
  }

  /* ---------- popup: promoties + lopende season specials in één venster ---------- */
  function seenRecently(id) {
    var at = +read('localStorage', 'popup:' + id);
    return at > 0 && Date.now() - at < POPUP_REPEAT_DAYS * 86400000;
  }
  function ids(promos, specials) {
    return promos.map(function (p) { return p.id; }).concat(specials.map(function (s) { return 'special:' + s.slug; }));
  }

  function promoBlock(p, first) {
    var box = node('div', 'promo-popup-offer'), until = untilText(p);
    if (until) { box.append(node('p', 'eyebrow', until)); }
    box.append(node(first ? 'h2' : 'h3', null, p.title), node('p', 'promo-popup-badge', offerPhrase(p)));
    if (p.description) { box.append(node('p', 'promo-popup-text', p.description)); }
    if (p.requires_code) { box.append(node('p', 'promo-popup-hint', t('Vul je promotiecode in bij het boeken.', 'Enter your promo code when booking.'))); }
    var cta = node('a', 'btn btn-dark', button(p));
    cta.href = bookHref(p);
    box.append(cta);
    return box;
  }

  function specialsBlock(specials, first) {
    var box = node('div', 'promo-popup-offer'), ul = node('ul', 'promo-popup-specials');
    box.append(node('p', 'eyebrow', t('Nu bij Eluneya', 'Now at Eluneya')), node(first ? 'h2' : 'h3', null, 'Season specials'));
    specials.forEach(function (s) {
      var li = node('li'), a = node('a'), price = +s.price_eur, until = untilText({ end_date: s.valid_to });
      a.href = BASE + (EN ? 'en/' : '') + 'afspraak.html?behandeling=' + encodeURIComponent(s.slug);
      a.append(node('span', 'name', (EN && s.name_en) || s.name),
        node('span', 'price', price === 0 ? t('Gratis', 'Free') : '€ ' + price.toFixed(2).replace('.', ',')),
        node('span', 'meta', s.duration_min + ' min' + (until ? ' · ' + until.charAt(0).toLowerCase() + until.slice(1) : '')));
      li.append(a); ul.append(li);
    });
    var more = node('a', 'btn btn-outline', t('Ontdek de specials', 'Discover the specials'));
    more.href = BASE + (EN ? 'en/' : '') + 'behandelingen.html#season-specials';
    box.append(ul, more);
    return box;
  }

  function buildPopup(promos, specials) {
    var dlg = node('dialog', 'promo-popup');
    dlg.setAttribute('aria-labelledby', 'promo-popup-title');
    var card = node('div', 'promo-popup-card');
    card.tabIndex = -1; card.setAttribute('autofocus', '');   // focus naar de kaart, niet naar de sluitknop

    var close = node('button', 'promo-popup-close');
    close.type = 'button';
    close.setAttribute('aria-label', t('Sluiten', 'Close'));
    close.innerHTML = CLOSE_SVG;
    card.append(close);

    var image = promos.length && /^https:\/\//.test(promos[0].image_url || '') ? promos[0].image_url : null;
    if (image) {
      var img = node('img', 'promo-popup-media');
      img.src = image; img.alt = ''; img.decoding = 'async';
      card.append(img);
    }
    var body = node('div', 'promo-popup-body');
    promos.forEach(function (p, i) { body.append(promoBlock(p, i === 0)); });
    if (specials.length) { body.append(specialsBlock(specials, !promos.length)); }
    body.querySelector('h2').id = 'promo-popup-title';
    card.append(body);
    dlg.append(card);

    function dismiss() { if (dlg.open) { dlg.close(); } }
    close.addEventListener('click', dismiss);
    dlg.addEventListener('click', function (e) {                              // klik naast de kaart, of op een link op dezelfde pagina
      if (e.target === dlg || e.target.closest('a')) { dismiss(); }
    });
    dlg.addEventListener('close', function () { dlg.remove(); });
    return dlg;
  }

  function schedulePopup(promos, specials) {
    if (typeof HTMLDialogElement === 'undefined' || read('sessionStorage', 'popup-shown')) { return; }
    if (promos.length && /^https:\/\//.test(promos[0].image_url || '')) { new Image().src = promos[0].image_url; }   // alvast laden
    var tries = 0, timer = null, opened = false;
    function attempt() {
      window.clearTimeout(timer);
      if (opened) { return; }
      var a = document.activeElement;
      var typing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
      var busy = typing || document.querySelector('dialog[open]') || document.querySelector('.site-header.menu-open');
      if (busy) {                                                             // niet storen tijdens typen of in het menu
        if (tries++ < 6) { timer = window.setTimeout(attempt, 5000); }
        return;
      }
      opened = true;
      ids(promos, specials).forEach(function (id) { write('localStorage', 'popup:' + id, String(Date.now())); });
      write('sessionStorage', 'popup-shown', '1');
      var dlg = buildPopup(promos, specials);
      document.body.append(dlg);
      dlg.showModal();
    }
    var delay = promos.length ? Math.max(0, Math.min(120, +promos[0].popup_delay || 0)) * 1000 : SPECIALS_DELAY;
    // Eerst de cookiemelding laten lezen: de pop-up komt na het wegklikken, of anders na COOKIE_WAIT.
    if (document.querySelector('.cookie-bar')) {
      document.addEventListener('eluneya:cookies-gelezen', function () { window.clearTimeout(timer); timer = window.setTimeout(attempt, 700); }, { once: true });
      delay = Math.max(delay, COOKIE_WAIT);
    }
    timer = window.setTimeout(attempt, delay);
  }

  /* ---------- start ---------- */
  function known(p) { return !p.service_slug || (DATA.services || []).some(function (s) { return s.slug === p.service_slug; }); }
  var promos = load().then(function (list) {
    // Een promotie op een season special: eerst de specials kennen. Loopt die special niet (meer), dan geen promotie tonen.
    if (list.every(known) || !window.ELUNEYA_SPECIALS) { return list; }
    return window.ELUNEYA_SPECIALS().then(function () { return list.filter(known); });
  });
  promos.then(function (list) {
    var banner = list.filter(function (p) { return p.show_banner; });
    for (var i = 0; i < banner.length; i++) { if (showBanner(banner[i])) { break; } }
  });
  if (onBooking) { return; }                                    // op de afsprakenpagina zijn ze al aan het boeken
  Promise.all([promos, window.ELUNEYA_SPECIALS ? window.ELUNEYA_SPECIALS() : null]).then(function (r) {
    var popup = r[0].filter(function (p) { return p.show_popup; }), specials = r[1] || [];
    // Tonen zodra er iets nieuws bij is; wie alles al zag, ziet het pas na POPUP_REPEAT_DAYS terug.
    if (ids(popup, specials).some(function (id) { return !seenRecently(id); })) { schedulePopup(popup, specials); }
  });
})();
