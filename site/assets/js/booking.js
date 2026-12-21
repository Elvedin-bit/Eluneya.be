/* =============================================================================
   Eluneya — online agenda
   Werkt samen met supabase/schema.sql via twee RPC-functies:
     get_booked_slots(p_from, p_to) en book_appointment(...).
   De server controleert alles opnieuw (duur, openingsuren, overlap); deze code
   zorgt enkel voor een vlotte, duidelijke ervaring.
   ========================================================================== */
(function () {
  'use strict';

  var CFG = window.ELUNEYA_CONFIG || {};
  var DATA = window.ELUNEYA_DATA;
  var $ = function (id) { return document.getElementById(id); };
  // Taal van de pagina (site/ = Nederlands, site/en/ = Engels). t('nl', 'en') kiest de juiste tekst.
  var EN = /^en/i.test(document.documentElement.lang || '');
  var LOCALE = EN ? 'en-GB' : 'nl-BE';
  function t(nl, en) { return EN ? en : nl; }
  function sName(s) { return (EN && s.nameEn) || s.name; }

  var form = $('booking-form');
  var unavailable = $('booking-unavailable');
  var done = $('booking-done');
  if (!form || !unavailable || !done) { return; }

  var configured = DATA && /^https:\/\/[^\s]+$/.test(CFG.supabaseUrl || '') && !!CFG.supabaseKey;
  if (!configured) { unavailable.hidden = false; return; }
  form.hidden = false;

  /* ---------- Elementen & gegevens ---------- */
  var el = {
    service: $('service'), serviceSummary: $('service-summary'),
    onlineWrap: $('online-wrap'), online: $('online'),
    prev: $('prev-week'), next: $('next-week'), weekLabel: $('week-label'),
    days: $('day-row'), slots: $('slot-row'),
    name: $('name'), email: $('email'), phone: $('phone'), notes: $('notes'), honeypot: $('website'), reclame: $('reclame'),
    promoToggle: $('promo-toggle'), promoField: $('promo-field'), promoCode: $('promo-code'), promoApply: $('promo-apply'), promoStatus: $('promo-status'),
    summary: $('booking-summary'), message: $('form-message'), submit: $('submit-btn'),
    doneDetails: $('done-details'), ics: $('ics-link')
  };

  var SERVICES = {};
  DATA.services.forEach(function (s) { SERVICES[s.slug] = s; });
  // Season specials lopen maar een bepaalde periode: buiten die dagen zijn ze niet te boeken.
  function inPeriod(s, dateKey) { return !s || ((!s.from || dateKey >= s.from) && (!s.until || dateKey <= s.until)); }
  var HOURS = DATA.openingHours;           // { "1": ["18:30","20:30"], ... } 0 = zondag
  var RULES = DATA.rules;
  var CONTACT = DATA.contact;
  var WA = 'https://wa.me/' + CONTACT.whatsapp;
  var DAY_SHORT = EN ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] : ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];

  var state = { offset: 0, date: null, slot: null, loading: false, loadError: false,
                quote: null,     // prijsberekening van de server: { slug, list, discount, price, promotion }
                code: '',        // toegepaste (geldige) promotiecode
                forced: null };  // prijs die de server bij het boeken opgaf als die afweek: { slug, price }
  var quoteSeq = 0;
  var cache = {};            // weekKey -> [{date:'YYYY-MM-DD', s:minuten, e:minuten}]
  var weekController = null;
  var icsUrl = null;

  /* ---------- Hulpfuncties ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); } // lokale datum, géén UTC
  function toMin(t) { var p = String(t).split(':'); return (+p[0]) * 60 + (+p[1]) + ((+p[2] || 0) > 0 ? 1 : 0); }
  function hm(m) { return pad(Math.floor(m / 60)) + ':' + pad(m % 60); }
  function addDays(d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function startOfDay(d) { var x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
  function weekStart(offset) { var t = startOfDay(new Date()); t.setDate(t.getDate() - ((t.getDay() + 6) % 7) + offset * 7); return t; }
  function fmt(d, opts) { return d.toLocaleDateString(LOCALE, opts); }
  function price(p) { return p === 0 ? t('gratis', 'free') : '€ ' + p.toFixed(2).replace('.', ','); }
  function duration(m) { if (m < 60) { return m + ' min'; } var h = Math.floor(m / 60), r = m % 60; return h + t('u', 'h') + (r ? pad(r) : ''); }
  function currentService() { return SERVICES[el.service.value] || null; }
  function today() { return startOfDay(new Date()); }
  // Prijs na korting: komt altijd van de server (get_price_quote); zonder antwoord blijft de gewone prijs staan.
  function activeQuote() {
    var s = currentService();
    if (!s || !state.quote || state.quote.slug !== s.slug) { return null; }
    var q = state.quote;
    if (state.forced && state.forced.slug === s.slug && state.forced.price !== q.price) {
      return { slug: q.slug, list: q.list, price: state.forced.price, discount: Math.max(0, q.list - state.forced.price), promotion: state.forced.price < q.list ? q.promotion : null };
    }
    return q;
  }
  function finalPrice(service) { var q = activeQuote(); return q ? q.price : service.price; }
  function lastBookableDay() { return addDays(today(), RULES.maxDaysAhead); }

  /* ---------- API ---------- */
  function api(fn, body, controller) {
    var headers = { 'Content-Type': 'application/json', 'apikey': CFG.supabaseKey };
    if (/^eyJ/.test(CFG.supabaseKey)) { headers.Authorization = 'Bearer ' + CFG.supabaseKey; } // oude anon-sleutel (JWT)
    var ctrl = controller || new AbortController();
    var timer = window.setTimeout(function () { ctrl.abort(); }, 15000);
    return fetch(CFG.supabaseUrl.replace(/\/+$/, '') + '/rest/v1/rpc/' + fn, {
      method: 'POST', headers: headers, body: JSON.stringify(body), signal: ctrl.signal
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        if (!res.ok) {
          var err = new Error((data && data.message) || ('HTTP ' + res.status));
          err.code = data && data.code; err.status = res.status;
          throw err;
        }
        return data;
      });
    }).finally(function () { window.clearTimeout(timer); });
  }

  /* ---------- Beschikbaarheid ---------- */
  function loadWeek(force) {
    var start = weekStart(state.offset);
    var key = ymd(start);
    if (cache[key] && !force) { render(); return; }
    if (weekController) { weekController.abort(); }
    var ctrl = new AbortController();
    weekController = ctrl;
    state.loading = true; state.loadError = false;
    render();
    api('get_booked_slots', { p_from: key, p_to: ymd(addDays(start, 6)) }, ctrl)
      .then(function (rows) {
        cache[key] = (rows || []).map(function (r) {
          return { date: r.booking_date, s: toMin(r.start_time), e: toMin(r.blocked_until) };
        });
      })
      .catch(function (err) {
        if (ctrl !== weekController) { return; }          // vervangen door een nieuwere aanvraag
        if (err && (err.code === 'PGRST202' || err.status === 404)) { showUnavailable(); return; } // functie bestaat nog niet
        state.loadError = true;
      })
      .finally(function () {
        if (ctrl === weekController) { state.loading = false; weekController = null; render(); }
      });
  }

  function bookedOn(dateKey) {
    var week = cache[ymd(weekStart(state.offset))];
    return week ? week.filter(function (b) { return b.date === dateKey; }) : null;
  }

  // Tijdsloten voor een dag: past de volledige behandeling binnen de openingsuren,
  // ligt ze ver genoeg in de toekomst en overlapt ze geen bestaande afspraak (+ buffer)?
  function slotsFor(day, service) {
    var h = HOURS[String(day.getDay())];
    if (!h || !service || !inPeriod(service, ymd(day))) { return []; }
    var open = toMin(h[0]), close = toMin(h[1]);
    var booked = bookedOn(ymd(day)) || [];
    var earliest = Date.now() + RULES.minNoticeHours * 3600 * 1000;
    var out = [];
    for (var t = open; t + service.duration <= close; t += RULES.slotStep) {
      var startTs = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(t / 60), t % 60).getTime();
      var blockEnd = t + service.duration + RULES.bufferMinutes;
      var taken = booked.some(function (b) { return t < b.e && b.s < blockEnd; });
      out.push({ time: hm(t), ok: startTs >= earliest && !taken });
    }
    return out;
  }

  function dayStatus(day, service) {
    if (day < today() || day > lastBookableDay()) { return 'past'; }
    if (!HOURS[String(day.getDay())]) { return 'closed'; }
    if (!inPeriod(service, ymd(day))) { return 'past'; }
    if (!service || !bookedOn(ymd(day))) { return 'open'; }   // nog niets geladen of geen behandeling: niet voorbarig blokkeren
    return slotsFor(day, service).some(function (s) { return s.ok; }) ? 'open' : 'full';
  }

  /* ---------- Weergave ---------- */
  function render() {
    renderWeek();
    renderSlots();
    renderSummary();
  }

  function renderWeek() {
    var start = weekStart(state.offset), end = addDays(start, 6), service = currentService();
    el.weekLabel.textContent = fmt(start, { day: 'numeric', month: 'short' }) + ' – ' + fmt(end, { day: 'numeric', month: 'short' });
    el.prev.disabled = state.offset <= 0;
    el.next.disabled = addDays(start, 7) > lastBookableDay();

    var frag = document.createDocumentFragment();
    for (var i = 0; i < 7; i++) {
      var d = addDays(start, i);
      var status = dayStatus(d, service);
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'day-btn';
      btn.dataset.date = ymd(d);
      var selected = state.date && ymd(state.date) === ymd(d);
      btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
      var label = fmt(d, { weekday: 'long', day: 'numeric', month: 'long' });
      if (status !== 'open') {
        btn.disabled = true;
        label += status === 'closed' ? t(', gesloten', ', closed') : status === 'full' ? t(', volzet', ', fully booked') : t(', niet beschikbaar', ', not available');
      }
      btn.setAttribute('aria-label', label);
      btn.innerHTML = '<span class="dname" aria-hidden="true">' + DAY_SHORT[d.getDay()] + '</span><span class="dnum" aria-hidden="true">' + d.getDate() + '</span>';
      frag.appendChild(btn);
    }
    el.days.replaceChildren(frag);
  }

  function slotNote(text, withRetry) {
    var p = document.createElement('p');
    p.className = 'slot-empty';
    p.textContent = text;
    if (withRetry) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'text-link'; b.textContent = t('Opnieuw proberen', 'Try again');
      b.style.marginLeft = '6px';
      b.addEventListener('click', function () { loadWeek(true); });
      p.appendChild(b);
    }
    el.slots.replaceChildren(p);
  }

  function renderSlots() {
    var service = currentService();
    if (!service) { slotNote(t('Kies eerst een behandeling.', 'Please choose a treatment first.')); return; }
    if (!state.date) { slotNote(t('Kies een dag om de vrije uren te zien.', 'Choose a day to see the available times.')); return; }
    if (state.loadError) { slotNote(t('De vrije uren konden niet geladen worden.', 'The available times could not be loaded.'), true); return; }
    if (state.loading || !bookedOn(ymd(state.date))) { slotNote(t('Vrije uren laden…', 'Loading available times…')); return; }

    var slots = slotsFor(state.date, service);
    if (!slots.some(function (s) { return s.ok; })) {
      slotNote(t('Op deze dag is er geen moment meer vrij voor deze behandeling. Kies een andere dag.', 'There is no time left on this day for this treatment. Please choose another day.'));
      return;
    }
    var frag = document.createDocumentFragment();
    slots.forEach(function (s) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'slot-btn';
      btn.textContent = s.time;
      btn.dataset.time = s.time;
      btn.disabled = !s.ok;
      btn.setAttribute('aria-pressed', s.time === state.slot ? 'true' : 'false');
      if (!s.ok) { btn.setAttribute('aria-label', s.time + t(', niet beschikbaar', ', not available')); }
      frag.appendChild(btn);
    });
    el.slots.replaceChildren(frag);
  }

  function renderSummary() {
    var service = currentService();
    if (service) {
      var q = activeQuote(), lead = service.showDuration ? duration(service.duration) + ' · ' : '';
      if (q && q.discount > 0) {
        var now = document.createElement('strong');
        now.className = 'promo-now'; now.textContent = price(q.price);
        el.serviceSummary.replaceChildren(document.createTextNode(lead), now,
          document.createTextNode(t(' (normaal ', ' (normally ') + price(q.list) + ')' + (q.promotion ? t(' · Actie: ', ' · Offer: ') + q.promotion : '')));
      } else {
        el.serviceSummary.textContent = lead + price(service.price);
      }
    } else {
      el.serviceSummary.textContent = '';
    }
    el.onlineWrap.hidden = !(service && service.slug === 'intakegesprek');

    if (service && state.date && state.slot) {
      el.summary.innerHTML = '';
      var strong = document.createElement('strong');
      strong.textContent = sName(service);
      el.summary.appendChild(strong);
      el.summary.appendChild(document.createTextNode(
        t(' op ', ' on ') + fmt(state.date, { weekday: 'long', day: 'numeric', month: 'long' }) + t(' om ', ' at ') + state.slot +
        ' · ' + price(finalPrice(service)) + (activeQuote() && activeQuote().discount > 0 ? t(' (normaal ', ' (normally ') + price(service.price) + ')' : '')));
    } else {
      el.summary.textContent = !service ? t('Kies een behandeling, dag en uur.', 'Choose a treatment, day and time.')
        : !state.date ? t('Kies nog een dag en een uur.', 'Now choose a day and a time.') : t('Kies nog een uur.', 'Now choose a time.');
    }
  }

  function showMessage(text, type, withWhatsApp) {
    el.message.className = 'form-message ' + (type === 'info' ? 'is-info' : 'is-error');
    el.message.textContent = text;
    if (withWhatsApp) {
      el.message.appendChild(document.createTextNode(' '));
      var a = document.createElement('a');
      a.href = WA; a.target = '_blank'; a.rel = 'noopener'; a.className = 'text-link';
      a.textContent = t('Stuur een WhatsApp-bericht', 'Send a WhatsApp message');
      el.message.appendChild(a);
      el.message.appendChild(document.createTextNode('.'));
    }
    el.message.hidden = false;
  }
  function clearMessage() { el.message.hidden = true; el.message.textContent = ''; }

  function showUnavailable() {
    if (weekController) { weekController.abort(); weekController = null; }
    form.hidden = true;
    unavailable.hidden = false;
  }

  /* ---------- Interactie ---------- */
  el.service.addEventListener('change', function () {
    state.slot = null;
    state.forced = null;
    clearMessage();
    render();
    refreshQuote(state.code);
  });

  /* ---------- Promoties (prijs en code) ---------- */
  var quoteAvailable = false;
  function setPromoStatus(text, ok) {
    el.promoStatus.textContent = text || '';
    el.promoStatus.className = 'promo-status' + (text ? (ok ? ' is-ok' : ' is-bad') : '');
  }
  // Vraagt de server wat deze behandeling (met eventuele code) kost. De server rekent; de browser toont enkel.
  function refreshQuote(tryCode) {
    var service = currentService(), seq = ++quoteSeq;
    if (!service) { state.quote = null; state.code = ''; setPromoStatus(''); renderSummary(); return Promise.resolve(); }
    return api('get_price_quote', { p_service: service.slug, p_code: tryCode || null })
      .then(function (q) {
        if (seq !== quoteSeq) { return; }
        quoteAvailable = true;
        el.promoToggle.hidden = false;
        state.quote = { slug: service.slug, list: +q.list_price, discount: +q.discount, price: +q.price, promotion: q.promotion || null };
        if (tryCode && q.code_status === 'ok') {
          state.code = tryCode;
          setPromoStatus(t('Code toegepast', 'Code applied') + (state.quote.promotion ? ': ' + state.quote.promotion : '') + '.', true);
        } else {
          state.code = '';
          setPromoStatus(tryCode ? t('Deze code is ongeldig, verlopen of geldt niet voor deze behandeling.', 'This code is invalid, has expired or does not apply to this treatment.') : '', false);
        }
      })
      .catch(function () {
        if (seq !== quoteSeq) { return; }
        state.quote = null; state.code = '';          // zonder prijsberekening: gewone prijs, boeken blijft werken
        if (tryCode) { setPromoStatus(t('De code kon nu niet gecontroleerd worden. Probeer het later opnieuw.', 'The code could not be checked right now. Please try again later.'), false); }
      })
      .finally(function () { if (seq === quoteSeq) { renderSummary(); } });
  }
  function typedCode() { return el.promoCode.value.trim().toUpperCase(); }
  el.promoToggle.addEventListener('click', function () {
    var open = el.promoField.hidden;
    el.promoField.hidden = !open;
    el.promoToggle.setAttribute('aria-expanded', String(open));
    if (open) { el.promoCode.focus(); }
  });
  el.promoApply.addEventListener('click', function () {
    var code = typedCode();
    if (!currentService()) { setPromoStatus(t('Kies eerst een behandeling.', 'Please choose a treatment first.'), false); return; }
    state.forced = null;
    refreshQuote(code);
  });
  el.promoCode.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); el.promoApply.click(); } });

  el.days.addEventListener('click', function (e) {
    var btn = e.target.closest('.day-btn');
    if (!btn || btn.disabled) { return; }
    var p = btn.dataset.date.split('-');
    state.date = new Date(+p[0], +p[1] - 1, +p[2]);
    state.slot = null;
    clearMessage();
    render();
  });

  el.slots.addEventListener('click', function (e) {
    var btn = e.target.closest('.slot-btn');
    if (!btn || btn.disabled) { return; }
    state.slot = btn.dataset.time;
    clearMessage();
    renderSlots();
    renderSummary();
    var again = el.slots.querySelector('[data-time="' + state.slot + '"]');
    if (again) { again.focus(); }
  });

  el.prev.addEventListener('click', function () { if (state.offset > 0) { state.offset--; state.slot = null; loadWeek(); } });
  el.next.addEventListener('click', function () { if (!el.next.disabled) { state.offset++; state.slot = null; loadWeek(); } });

  [el.name, el.email].forEach(function (input) {
    input.addEventListener('input', function () { input.removeAttribute('aria-invalid'); });
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    clearMessage();
    var service = currentService();

    if (!service) { showMessage(t('Kies eerst een behandeling.', 'Please choose a treatment first.')); el.service.focus(); return; }
    if (!state.date || !state.slot) {
      showMessage(t('Kies nog een dag en een uur.', 'Please choose a day and a time.'));
      var target = !state.date ? el.days.querySelector('.day-btn:not(:disabled)') : el.slots.querySelector('.slot-btn:not(:disabled)');
      if (target) { target.focus(); }
      return;
    }
    var name = el.name.value.trim(), email = el.email.value.trim();
    var invalid = [];
    if (name.length < 2) { invalid.push(el.name); }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { invalid.push(el.email); }
    invalid.forEach(function (i) { i.setAttribute('aria-invalid', 'true'); });
    if (invalid.length) {
      showMessage(invalid.length === 2 ? t('Vul je naam en een geldig e-mailadres in.', 'Please enter your name and a valid email address.')
        : invalid[0] === el.name ? t('Vul je naam in.', 'Please enter your name.') : t('Vul een geldig e-mailadres in.', 'Please enter a valid email address.'));
      invalid[0].focus();
      return;
    }

    if (typedCode() !== state.code) {
      showMessage(t('Controleer eerst je promotiecode met “Toepassen”, of maak het veld leeg.', 'Please check your promo code with “Apply” first, or clear the field.'));
      el.promoCode.focus();
      return;
    }

    // Spambot vulde het verborgen veld in: doe alsof het gelukt is, maar boek niets.
    if (el.honeypot && el.honeypot.value) { showDone({ service: sName(service), start: state.slot, end: state.slot }, service); return; }

    var notes = el.notes.value.trim();
    if (service.slug === 'intakegesprek' && el.online.checked) { notes = '[Online intake gewenst] ' + notes; }
    if (EN) { notes = '[Engelstalig] ' + notes; }   // voor Aida: deze klant boekte via de Engelse site

    setBusy(true);
    var payload = {
      p_service: service.slug,
      p_date: ymd(state.date),
      p_start: state.slot,
      p_name: name,
      p_email: email,
      p_phone: el.phone.value.trim() || null,
      p_notes: notes || null
    };
    // Promotie-gegevens enkel meesturen als de prijsberekening werkt (zo blijft de agenda ook werken zonder promotiefuncties).
    // De server rekent de prijs altijd zelf uit; p_expected_price beschermt de klant tegen een afwijkend bedrag.
    var shown = activeQuote();
    if (quoteAvailable) {
      payload.p_promo_code = state.code || null;
      if (shown) { payload.p_expected_price = shown.price; }
    }
    api('book_appointment', payload)
      .then(function (res) {
        delete cache[ymd(weekStart(state.offset))];
        // Toestemming voor reclamemails, enkel met het vinkje. Lukt dit niet, dan blijft de afspraak gewoon staan (en is er geen toestemming).
        if (el.reclame && el.reclame.checked) {
          api('give_mail_consent', { p_booking: res.id, p_lang: EN ? 'en' : 'nl' }).catch(function () {});
          el.reclame.checked = false;
        }
        showDone(res, service);
      })
      .catch(handleError)
      .finally(function () { setBusy(false); });
  });

  function setBusy(busy) {
    el.submit.disabled = busy;
    el.submit.setAttribute('aria-busy', String(busy));
    el.submit.textContent = busy ? t('Bezig met bevestigen…', 'Confirming…') : t('Bevestig afspraak', 'Confirm appointment');
  }

  function handleError(err) {
    var m = (err && err.message) || '';
    if (err && (err.code === 'PGRST202' || err.status === 404)) { showUnavailable(); return; }
    if (m.indexOf('tijdslot_bezet') > -1) {
      state.slot = null;
      showMessage(t('Dit moment werd net door iemand anders geboekt. Kies een ander uur.', 'This time was just booked by someone else. Please choose another time.'));
      loadWeek(true);
    } else if (m.indexOf('te_kort_op_voorhand') > -1) {
      showMessage(t('Dit moment ligt te kort op voorhand om online te boeken.', 'This time is too soon to book online.'), 'error', true);
      state.slot = null; render();
    } else if (/buiten_openingsuren|ongeldig_tijdslot|gesloten|te_ver_vooruit/.test(m)) {
      state.slot = null;
      showMessage(t('Dit moment is niet (meer) beschikbaar. Kies een ander uur.', 'This time is no longer available. Please choose another time.'));
      loadWeek(true);
    } else if (m.indexOf('special_niet_beschikbaar') > -1) {
      state.slot = null;
      showMessage(t('Deze season special kan op die dag niet geboekt worden. Kies een andere dag.', 'This season special cannot be booked on that day. Please choose another day.'));
      render();
    } else if (m.indexOf('prijs_gewijzigd') > -1) {
      var np = parseFloat((m.match(/prijs_gewijzigd:([0-9.]+)/) || [])[1]);
      if (isFinite(np)) { state.forced = { slug: el.service.value, price: np }; }
      showMessage(isFinite(np)
        ? t('De prijs voor deze afspraak is ', 'The price for this appointment is ') + price(np) + t('. Controleer het bedrag en bevestig opnieuw.', '. Please check the amount and confirm again.')
        : t('De prijs voor deze afspraak is gewijzigd. Controleer het bedrag en bevestig opnieuw.', 'The price for this appointment has changed. Please check the amount and confirm again.'));
      refreshQuote(state.code);
    } else if (m.indexOf('code_al_gebruikt') > -1) {
      state.code = ''; el.promoCode.value = '';
      showMessage(t('Je hebt deze promotiecode al gebruikt.', 'You have already used this promo code.'));
      setPromoStatus('', false); refreshQuote('');
    } else if (m.indexOf('promotie_al_gebruikt') > -1) {
      showMessage(t('Je hebt deze actie al gebruikt. Controleer het bedrag en bevestig opnieuw.', 'You have already used this offer. Please check the amount and confirm again.'));
      refreshQuote(state.code);
    } else if (m.indexOf('ongeldige_code') > -1) {
      state.code = '';
      showMessage(t('Deze promotiecode is niet (meer) geldig. Pas hem aan of maak het veld leeg.', 'This promo code is not (or no longer) valid. Change it or clear the field.'));
      setPromoStatus(t('Deze code is ongeldig, verlopen of geldt niet voor deze behandeling.', 'This code is invalid, has expired or does not apply to this treatment.'), false);
      refreshQuote('');
    } else if (m.indexOf('te_veel_boekingen') > -1) {
      showMessage(t('Je hebt al enkele afspraken openstaan. Wil je er nog een bij?', 'You already have several upcoming appointments. Would you like another one?'), 'error', true);
    } else if (m.indexOf('te_druk') > -1) {
      showMessage(t('Er worden nu veel afspraken geboekt. Probeer het later opnieuw.', 'Many appointments are being booked right now. Please try again later.'), 'error', true);
    } else if (m.indexOf('onbekende_behandeling') > -1) {
      showMessage(t('Deze behandeling kan momenteel niet online geboekt worden.', 'This treatment cannot be booked online at the moment.'), 'error', true);
    } else if (m.indexOf('ongeldige_gegevens') > -1) {
      showMessage(t('Controleer je naam en e-mailadres en probeer opnieuw.', 'Please check your name and email address and try again.'));
    } else {
      showMessage(t('Er ging iets mis met de verbinding. Probeer het opnieuw.', 'Something went wrong with the connection. Please try again.'), 'error', true);
    }
  }

  /* ---------- Bevestiging ---------- */
  function showDone(res, service) {
    var day = state.date;
    var when = fmt(day, { weekday: 'long', day: 'numeric', month: 'long' });
    el.doneDetails.textContent = (EN ? sName(service) : (res.service || service.name)) + t(' op ', ' on ') + when + t(' om ', ' at ') + res.start + '.' +
      (res.discount > 0 ? t(' Prijs na korting: ', ' Price after discount: ') + price(res.price) + t(' (normaal ', ' (normally ') + price(res.list_price) + ').' : '') +
      t(' Adres: ', ' Address: ') + CONTACT.address + '.';
    buildIcs(res, service, day);
    form.hidden = true;
    done.hidden = false;
    done.focus({ preventScroll: true });
    done.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }

  function buildIcs(res, service, day) {
    var d = ymd(day).replace(/-/g, '');
    var start = res.start.replace(':', '') + '00';
    var endMin = toMin(res.start) + service.duration;
    var end = hm(endMin).replace(':', '') + '00';
    var stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    var esc = function (s) { return String(s).replace(/[\\;,]/g, function (c) { return '\\' + c; }); };
    var ics = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Eluneya//Afspraak//NL', 'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT',
      'UID:' + (res.id || stamp) + '@eluneya',
      'DTSTAMP:' + stamp,
      'DTSTART;TZID=Europe/Brussels:' + d + 'T' + start,
      'DTEND;TZID=Europe/Brussels:' + d + 'T' + end,
      'SUMMARY:' + esc('Eluneya — ' + (EN ? sName(service) : (res.service || service.name))),
      'LOCATION:' + esc(CONTACT.address),
      'DESCRIPTION:' + esc(t('Iets wijzigen? Stuur een bericht via WhatsApp: ', 'Need to change something? Send a message via WhatsApp: ') + WA),
      'END:VEVENT', 'END:VCALENDAR'
    ].join('\r\n');
    if (icsUrl) { URL.revokeObjectURL(icsUrl); }
    icsUrl = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    el.ics.href = icsUrl;
  }
  window.addEventListener('pagehide', function () { if (icsUrl) { URL.revokeObjectURL(icsUrl); } });

  /* ---------- Start ---------- */
  var wanted = new URLSearchParams(window.location.search).get('behandeling');
  if (wanted && SERVICES[wanted]) { el.service.value = wanted; }
  function openIfCode() { if (urlCode && !el.promoToggle.hidden && el.promoField.hidden) { el.promoToggle.click(); } }

  // Zit er deze week geen enkel boekbaar moment meer in? Begin dan bij volgende week.
  (function () {
    var start = weekStart(0), anyOpen = false;
    for (var i = 0; i < 7; i++) {
      var d = addDays(start, i), h = HOURS[String(d.getDay())];
      if (d >= today() && h) {
        var close = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() + toMin(h[1]) * 60000;
        if (close - Date.now() > RULES.minNoticeHours * 3600000) { anyOpen = true; }
      }
    }
    if (!anyOpen) { state.offset = 1; }
  })();

  loadWeek();
  var urlCode = (new URLSearchParams(window.location.search).get('code') || '').trim().toUpperCase();
  if (/^[A-Z0-9_-]{3,20}$/.test(urlCode)) { el.promoCode.value = urlCode; }
  refreshQuote(urlCode).then(openIfCode);

  // Season specials komen uit de database (specials.js) en schuiven na het laden bij in de keuzelijst.
  if (window.ELUNEYA_SPECIALS) {
    window.ELUNEYA_SPECIALS().then(function (list) {
      var group = $('specials-group');
      if (group && list && list.length) {
        DATA.services.forEach(function (s) {
          if (!s.special) { return; }
          SERVICES[s.slug] = s;
          var o = document.createElement('option');
          o.value = s.slug; o.textContent = sName(s) + ' — ' + (s.price === 0 ? t('Gratis', 'Free') : price(s.price));
          group.appendChild(o);
        });
        group.hidden = false; group.disabled = false;
      }
      if (!wanted || el.service.value) { return; }
      if (SERVICES[wanted]) { el.service.value = wanted; render(); refreshQuote(urlCode).then(openIfCode); }
      else if (list) { showMessage(t('Deze behandeling is momenteel niet te boeken. Kies een andere behandeling.', 'This treatment cannot be booked at the moment. Please choose another treatment.'), 'info'); }
    });
  }
})();
