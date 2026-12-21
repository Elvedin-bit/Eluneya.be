/* =============================================================================
   Eluneya beheer — inloggen, agenda, tabbladen en promoties (admin.html)
   ========================================================================== */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var CFG = window.ELUNEYA_CONFIG || {}, DATA = window.ELUNEYA_DATA;
  var views = { login: $('login-view'), info: $('info-view'), app: $('app-view') };
  function show(name) { Object.keys(views).forEach(function (k) { views[k].hidden = k !== name; }); $('logout').hidden = name !== 'app'; hero(name === 'app' ? document.querySelector('[data-view][aria-pressed="true"]') : null); }
  function slide(tab) {                                    // het gouden vlak onder het gekozen tabblad
    tab.parentNode.style.setProperty('--x', tab.offsetLeft + 'px');
    tab.parentNode.style.setProperty('--w', tab.offsetWidth + 'px');
  }
  new ResizeObserver(function () { slide(document.querySelector('[data-view][aria-pressed="true"]')); }).observe(document.querySelector('.view-tabs'));
  function hero(tab) {                                     // foto, titel en tekst van het gekozen tabblad
    $('hero-eyebrow').textContent = tab ? 'Eluneya beheer' : 'Welkom Aida';
    $('hero-title').textContent = tab ? tab.dataset.title : 'Eluneya';
    $('hero-text').textContent = tab ? tab.dataset.text : 'Log in om je agenda te openen.';
    if (tab) { slide(tab); }
    var img = $('hero-img'), pos = (tab && tab.dataset.pos) || '', src = 'assets/img/' + (tab ? tab.dataset.img : 'zee-spiegel') + '-lg.webp';
    if (img.getAttribute('src') === src) { img.style.objectPosition = pos; return; }
    img.style.opacity = 0;
    img.onload = img.onerror = function () { img.style.objectPosition = pos; img.style.opacity = 1; };
    img.src = src;
  }
  function info(title, text) { $('info-title').textContent = title; $('info-text').textContent = text; show('info'); }

  if (!window.supabase || !CFG.supabaseUrl || !CFG.supabaseKey || !DATA) {
    info('Agenda niet beschikbaar', 'De verbinding met de database is niet ingesteld (assets/js/config.js) of kon niet geladen worden.');
    return;
  }
  var db = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey);
  window.ELUNEYA_ADMIN = { db: db, setSpecials: setSpecials, refresh: refresh };   // voor admin-shop.js en admin-specials.js (zelfde ingelogde sessie)
  var TREAT = {}; DATA.services.forEach(function (s) { TREAT[s.slug] = s; });
  var HOURS = DATA.openingHours, BUFFER = DATA.rules.bufferMinutes;
  var DAYS = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
  var state = { offset: 0, filter: 'upcoming', current: null };

  /* ---- hulp ---- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function addDays(d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function weekStart(o) { var t = new Date(); t.setHours(0, 0, 0, 0); t.setDate(t.getDate() - ((t.getDay() + 6) % 7) + o * 7); return t; }
  function parse(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function hm(t) { return String(t).slice(0, 5); }
  function addMin(t, m) { var p = t.split(':'), x = (+p[0]) * 60 + (+p[1]) + m; return x >= 1440 ? '23:59:59' : pad(Math.floor(x / 60)) + ':' + pad(x % 60); }
  function nice(d) { return parse(d).toLocaleDateString('nl-BE', { weekday: 'long', day: 'numeric', month: 'long' }); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) { e.className = cls; } if (text != null) { e.textContent = text; } return e; }
  function msg(id, text) { var m = $(id); m.textContent = text || ''; m.hidden = !text; }
  function today() { return ymd(new Date()); }

  /* ---- inloggen ---- */
  async function start() {
    var res = await db.auth.getSession();
    if (!res.data.session) { show('login'); return; }
    var adm = await db.rpc('is_admin');
    if (adm.error) { info('Database nog niet klaar', 'Voer eerst supabase/schema.sql uit in Supabase. (' + adm.error.message + ')'); $('logout').hidden = false; return; }
    if (!adm.data) { info('Geen toegang', 'Dit account heeft geen beheerrechten. Voeg het toe aan de tabel admins (zie supabase/schema.sql).'); $('logout').hidden = false; return; }
    show('app');
    refresh();
    window.ELUNEYA_ADMIN_SPECIALS.load();              // specials ook kiesbaar bij afspraken en promoties
    if (window.ELUNEYA_ADMIN_SHOP) { window.ELUNEYA_ADMIN_SHOP.countNew(); }   // aantal nieuwe bestellingen in het tabblad
  }
  $('login-view').addEventListener('submit', async function (e) {
    e.preventDefault(); msg('login-msg');
    var r = await db.auth.signInWithPassword({ email: $('login-email').value.trim(), password: $('login-pass').value });
    if (r.error) { msg('login-msg', 'Inloggen mislukt: controleer je e-mailadres en wachtwoord.'); return; }
    $('login-pass').value = '';
    start();
  });
  $('logout').addEventListener('click', async function () { await db.auth.signOut(); show('login'); });

  /* ---- gegevens ---- */
  function refresh() { renderWeek(); renderList(); renderClosures(); }

  async function renderWeek() {
    var s = weekStart(state.offset), e = addDays(s, 6), box = $('week');
    $('week-title').textContent = 'Week van ' + s.toLocaleDateString('nl-BE', { day: 'numeric', month: 'long' });
    var q = await db.from('bookings').select('*').gte('booking_date', ymd(s)).lte('booking_date', ymd(e)).order('booking_date').order('start_time');
    var c = await db.from('closures').select('*').lte('date_from', ymd(e)).gte('date_to', ymd(s));
    if (q.error) { box.replaceChildren(el('p', 'empty', 'Kon de week niet laden: ' + q.error.message)); return; }
    var frag = document.createDocumentFragment();
    for (var i = 0; i < 7; i++) {
      var d = addDays(s, i), key = ymd(d), h = HOURS[String(d.getDay())];
      var closed = (c.data || []).some(function (x) { return key >= x.date_from && key <= x.date_to; });
      var col = el('div', 'day' + (!h || closed ? ' closed' : '') + (key === today() ? ' today' : ''));
      var head = el('h3'); head.append(el('span', null, DAYS[d.getDay()] + ' ' + d.getDate() + '/' + (d.getMonth() + 1)));
      col.append(head, el('p', 'hrs', closed ? 'Geblokkeerd' : h ? h[0] + ' – ' + h[1] : 'Gesloten'));
      (q.data || []).filter(function (b) { return b.booking_date === key; }).forEach(function (b) {
        var a = el('button', 'appt' + (b.status !== 'bevestigd' ? ' cancelled' : '')); a.type = 'button';
        a.append(el('strong', null, hm(b.start_time) + ' – ' + hm(b.end_time)), document.createTextNode(b.client_name + ' · ' + b.service_name + (b.paid_at ? ' · betaald' : '')));
        a.addEventListener('click', function () { openDetail(b); });
        col.append(a);
      });
      frag.append(col);
    }
    box.replaceChildren(frag);
  }

  async function renderList() {
    var q = db.from('bookings').select('*');
    if (state.filter === 'upcoming') { q = q.eq('status', 'bevestigd').gte('booking_date', today()).order('booking_date').order('start_time').limit(100); }
    else if (state.filter === 'past') { q = q.eq('status', 'bevestigd').lt('booking_date', today()).order('booking_date', { ascending: false }).limit(100); }
    else { q = q.eq('status', 'geannuleerd').order('booking_date', { ascending: false }).limit(100); }
    var r = await q, box = $('list');
    if (r.error) { box.replaceChildren(el('p', 'empty', 'Kon de afspraken niet laden: ' + r.error.message)); return; }
    if (!r.data.length) { box.replaceChildren(el('p', 'empty', 'Geen afspraken.')); return; }
    var frag = document.createDocumentFragment();
    r.data.forEach(function (b) {
      var row = el('div', 'row'); row.tabIndex = 0; row.setAttribute('role', 'button');
      var left = el('div');
      left.append(el('div', 'when', nice(b.booking_date) + ' · ' + hm(b.start_time) + ' – ' + hm(b.end_time)), el('div', 'who', b.client_name + ' — ' + b.service_name));
      row.append(left, el('span', 'badge' + (b.status !== 'bevestigd' ? ' cancelled' : b.paid_at ? ' on' : ''), b.status === 'bevestigd' && b.paid_at ? 'betaald' : b.status));
      row.addEventListener('click', function () { openDetail(b); });
      row.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(b); } });
      frag.append(row);
    });
    box.replaceChildren(frag);
  }

  async function renderClosures() {
    var r = await db.from('closures').select('*').gte('date_to', today()).order('date_from'), box = $('closures');
    if (r.error) { box.replaceChildren(el('li', 'empty', r.error.message)); return; }
    if (!r.data.length) { box.replaceChildren(el('li', 'empty', 'Geen geblokkeerde dagen gepland.')); return; }
    var frag = document.createDocumentFragment();
    r.data.forEach(function (c) {
      var li = el('li'), txt = nice(c.date_from) + (c.date_to !== c.date_from ? ' t/m ' + nice(c.date_to) : '') + (c.reason ? ' — ' + c.reason : '');
      var del = el('button', 'btn btn-outline btn-sm', 'Verwijderen'); del.type = 'button';
      del.addEventListener('click', async function () {
        var d = await db.from('closures').delete().eq('id', c.id);
        if (d.error) { msg('c-msg', d.error.message); } else { refresh(); }
      });
      li.append(el('span', null, txt), del); frag.append(li);
    });
    box.replaceChildren(frag);
  }

  /* ---- detail & annuleren ---- */
  function openDetail(b) {
    state.current = b; msg('d-msg');
    var dl = $('d-info'); dl.replaceChildren();
    [['Behandeling', b.service_name + ' (€ ' + Number(b.price_eur).toFixed(2).replace('.', ',') + ')'],
     ['Wanneer', nice(b.booking_date) + ', ' + hm(b.start_time) + ' – ' + hm(b.end_time)],
     ['Klant', b.client_name], ['Telefoon', b.client_phone || '—'], ['E-mail', b.client_email || '—'],
     ['Opmerking', b.notes || '—'], ['Status', b.status + (b.paid_at ? ' · betaald' : '')], ['Geboekt op', new Date(b.created_at).toLocaleString('nl-BE')]]
      .forEach(function (p) { dl.append(el('dt', null, p[0]), el('dd', null, p[1])); });
    var phone = (b.client_phone || '').replace(/[^\d+]/g, '').replace(/^0/, '32').replace(/^\+/, '');
    $('d-wa').hidden = !phone; $('d-wa').href = 'https://wa.me/' + phone;
    $('d-mail').hidden = !b.client_email; $('d-mail').href = 'mailto:' + encodeURIComponent(b.client_email || '').replace('%40', '@');
    $('d-pay').hidden = $('d-cancel').hidden = b.status !== 'bevestigd' || !!b.paid_at;   // betaald: eerst terugdraaien in de kassa
    $('d-delete').hidden = !!b.paid_at;
    $('d-hint').textContent = b.paid_at ? 'Deze afspraak is betaald. Annuleren of verwijderen kan pas als je de betaling terugdraait in het tabblad Kassa.' : b.status !== 'bevestigd' ? 'Verwijderen haalt de afspraak definitief weg.' : 'Annuleren: de afspraak blijft bij “Geannuleerd” staan. Verwijderen: ze is definitief weg. De klant krijgt hiervan geen bericht.';
    $('d-cancel').textContent = 'Annuleren'; $('d-cancel').dataset.confirm = '';
    $('d-delete').textContent = 'Verwijderen'; $('d-delete').dataset.confirm = '';
    $('detail').showModal();
  }
  $('d-pay').addEventListener('click', function () { $('detail').close(); window.ELUNEYA_ADMIN_KASSA.open(state.current); });
  $('d-delete').addEventListener('click', async function () {
    var btn = this;
    if (!btn.dataset.confirm) { btn.dataset.confirm = '1'; btn.textContent = 'Definitief? Klik opnieuw'; return; }
    btn.disabled = true;
    var r = await db.rpc('delete_booking', { p_id: state.current.id });
    btn.disabled = false;
    if (r.error) {
      msg('d-msg', /afspraak_is_betaald/.test(r.error.message) ? 'Deze afspraak is betaald. Draai eerst de betaling terug in het tabblad Kassa.' :
        /onbekende_afspraak/.test(r.error.message) ? 'Deze afspraak is al verwijderd.' : 'Verwijderen mislukt: ' + r.error.message);
      return;
    }
    $('detail').close(); refresh();
  });
  $('d-cancel').addEventListener('click', async function () {
    var btn = this;
    if (!btn.dataset.confirm) { btn.dataset.confirm = '1'; btn.textContent = 'Zeker? Klik opnieuw'; return; }
    btn.disabled = true;
    var r = await db.from('bookings').update({ status: 'geannuleerd' }).eq('id', state.current.id);
    btn.disabled = false;
    if (r.error) { msg('d-msg', 'Annuleren mislukt: ' + r.error.message); return; }
    $('detail').close(); refresh();
  });

  /* ---- nieuwe afspraak ---- */
  var sel = $('n-service');
  DATA.services.forEach(function (s) { var o = el('option', null, s.name + ' (' + s.duration + ' min)'); o.value = s.slug; sel.append(o); });
  $('new-btn').addEventListener('click', function () { $('new-form').reset(); msg('n-msg'); $('n-date').value = today(); $('new').showModal(); });
  $('new-form').addEventListener('submit', async function (e) {
    e.preventDefault(); msg('n-msg');
    var t = TREAT[sel.value], date = $('n-date').value, time = $('n-time').value, name = $('n-name').value.trim(), mail = $('n-email').value.trim();
    if (!t || !date || !time || name.length < 2) { msg('n-msg', 'Vul behandeling, datum, uur en naam in.'); return; }
    if (mail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) { msg('n-msg', 'Het e-mailadres lijkt niet juist.'); return; }
    var end = addMin(time, t.duration);
    $('n-submit').disabled = true;
    var r = await db.from('bookings').insert({
      service_slug: t.slug, service_name: t.name, price_eur: t.price, booking_date: date,
      start_time: time, end_time: end, blocked_until: addMin(end, BUFFER),
      client_name: name, client_email: mail || null, client_phone: $('n-phone').value.trim() || null, notes: $('n-notes').value.trim() || null
    });
    $('n-submit').disabled = false;
    if (r.error) { msg('n-msg', r.error.code === '23P01' ? 'Dit moment overlapt met een andere afspraak (inclusief ' + BUFFER + ' min tussenruimte).' : 'Opslaan mislukt: ' + r.error.message); return; }
    $('new').close();
    state.offset = Math.floor((parse(date) - weekStart(0)) / 604800000);
    refresh();
  });

  /* ---- vrije dagen ---- */
  $('closure-form').addEventListener('submit', async function (e) {
    e.preventDefault(); msg('c-msg');
    var f = $('c-from').value, t = $('c-to').value || f;
    if (!f || t < f) { msg('c-msg', 'Kies een geldige periode.'); return; }
    var r = await db.from('closures').insert({ date_from: f, date_to: t, reason: $('c-reason').value.trim() || null });
    if (r.error) { msg('c-msg', r.error.message); return; }
    this.reset(); refresh();
  });

  /* ---- navigatie ---- */
  $('prev').addEventListener('click', function () { state.offset--; renderWeek(); });
  $('next').addEventListener('click', function () { state.offset++; renderWeek(); });
  $('this-week').addEventListener('click', function () { state.offset = 0; renderWeek(); });
  document.querySelectorAll('[data-filter]').forEach(function (b) {
    b.addEventListener('click', function () {
      state.filter = b.dataset.filter;
      document.querySelectorAll('[data-filter]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
      renderList();
    });
  });
  document.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', function () { b.closest('dialog').close(); }); });

  /* ---- tabbladen ---- */
  document.querySelectorAll('[data-view]').forEach(function (b) {
    b.addEventListener('click', function () {
      var v = b.dataset.view;
      document.querySelectorAll('[data-view]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
      hero(b);
      window.scrollTo({ top: 0, behavior: 'instant' });
      b.parentNode.scrollTo({ left: b.offsetLeft - (b.parentNode.clientWidth - b.offsetWidth) / 2 });
      $('view-agenda').hidden = v !== 'agenda';
      $('view-klanten').hidden = v !== 'klanten';
      $('view-kassa').hidden = v !== 'kassa';
      if (v === 'kassa') { window.ELUNEYA_ADMIN_KASSA.load(); }
      if (v === 'klanten') { window.ELUNEYA_ADMIN_KLANTEN.load(); }
      $('view-leveranciers').hidden = v !== 'leveranciers';
      if (v === 'leveranciers') { window.ELUNEYA_ADMIN_LEVERANCIERS.load(); }
      $('view-specials').hidden = v !== 'specials';
      $('view-promos').hidden = v !== 'promos';
      $('view-mail').hidden = v !== 'mail';
      $('view-shop').hidden = v !== 'shop';
      if (v === 'mail') { window.ELUNEYA_ADMIN_MAIL.load(); }
      if (v === 'specials') { window.ELUNEYA_ADMIN_SPECIALS.load(); }
      if (v === 'promos') { renderPromos(); }
      if (v === 'shop' && window.ELUNEYA_ADMIN_SHOP) { window.ELUNEYA_ADMIN_SHOP.open(); }
    });
  });

  /* ---- promoties ---- */
  var PB = 'promotions';                                   // naam van de opslagmap voor afbeeldingen
  var promoState = { list: [], uses: {}, editing: null, previewUrl: null };
  function brussels() { return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }); }
  function money(n) { return '€ ' + Number(n).toFixed(2).replace('.', ','); }
  function discountText(p) { return p.discount_type === 'percentage' ? String(Number(p.discount_value)).replace('.', ',') + ' %' : money(p.discount_value); }
  function promoStatus(p) {
    if (!p.is_active) { return ['Uitgeschakeld', 'off']; }
    var t = brussels();
    if (t < p.start_date) { return ['Gepland', 'soon']; }
    if (t > p.end_date) { return ['Verlopen', 'off']; }
    return ['Actief nu', 'on'];
  }
  function shortDate(d) { return parse(d).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric' }); }
  function storagePath(url) { var i = (url || '').indexOf('/object/public/' + PB + '/'); return i < 0 ? null : decodeURIComponent(url.slice(i + 15 + PB.length + 1).split('?')[0]); }
  async function dropImage(url) { var path = storagePath(url); if (path) { await db.storage.from(PB).remove([path]); } }

  async function renderPromos() {
    var box = $('promo-list'); msg('promo-msg');
    var r = await db.from('promotions').select('*').order('start_date', { ascending: false });
    if (r.error) { box.replaceChildren(el('p', 'empty', 'Kon de promoties niet laden: ' + r.error.message + (/relation|schema cache|does not exist/.test(r.error.message) ? ' — voer eerst de nieuwste supabase/schema.sql uit.' : ''))); return; }
    var u = await db.from('bookings').select('promotion_id').eq('status', 'bevestigd').not('promotion_id', 'is', null);
    promoState.uses = {};
    (u.data || []).forEach(function (b) { promoState.uses[b.promotion_id] = (promoState.uses[b.promotion_id] || 0) + 1; });
    promoState.list = r.data;
    if (!r.data.length) { box.replaceChildren(el('p', 'empty', 'Nog geen promoties. Klik op “+ Nieuwe promotie” om te beginnen.')); return; }
    var frag = document.createDocumentFragment();
    r.data.forEach(function (p) { frag.append(promoRow(p)); });
    box.replaceChildren(frag);
  }

  function promoRow(p) {
    var st = promoStatus(p), row = el('div', 'prow'), main = el('div', 'prow-main'), body = el('div');
    var thumb;
    if (p.image_url) { thumb = el('img', 'prow-thumb'); thumb.src = p.image_url; thumb.alt = ''; thumb.loading = 'lazy'; }
    else { thumb = el('div', 'prow-thumb none', '%'); thumb.setAttribute('aria-hidden', 'true'); }
    var tags = el('div', 'tags');
    tags.append(el('span', 'badge ' + st[1], st[0]));
    if (p.show_popup) { tags.append(el('span', 'badge plain', 'Popup')); }
    if (p.show_banner) { tags.append(el('span', 'badge plain', 'Banner')); }
    if (p.promo_code) { tags.append(el('span', 'badge plain', 'Code ' + p.promo_code)); }
    var svc = p.service_slug ? (TREAT[p.service_slug] ? TREAT[p.service_slug].name : p.service_slug) : 'Alle behandelingen';
    var uses = promoState.uses[p.id] || 0;
    body.append(tags, el('h3', null, p.title),
      el('div', 'meta', discountText(p) + ' korting · ' + svc),
      el('div', 'meta', shortDate(p.start_date) + ' t/m ' + shortDate(p.end_date) + ' · ' + uses + ' keer gebruikt'));
    main.append(thumb, body);

    var acts = el('div', 'acts');
    var edit = el('button', 'btn btn-outline btn-sm', 'Bewerken'); edit.type = 'button';
    edit.addEventListener('click', function () { openPromo(p); });
    var tog = el('button', 'btn btn-outline btn-sm', p.is_active ? 'Uitschakelen' : 'Activeren'); tog.type = 'button';
    tog.addEventListener('click', async function () {
      tog.disabled = true;
      var r = await db.from('promotions').update({ is_active: !p.is_active }).eq('id', p.id);
      if (r.error) { msg('promo-msg', 'Wijzigen mislukt: ' + r.error.message); tog.disabled = false; return; }
      renderPromos();
    });
    var del = el('button', 'btn btn-outline btn-sm', 'Verwijderen'); del.type = 'button';
    del.addEventListener('click', async function () {
      if (!del.dataset.confirm) {
        del.dataset.confirm = '1'; del.textContent = 'Zeker? Klik opnieuw';
        window.setTimeout(function () { del.dataset.confirm = ''; del.textContent = 'Verwijderen'; }, 4000);
        return;
      }
      del.disabled = true;
      var r = await db.from('promotions').delete().eq('id', p.id);
      if (r.error) { msg('promo-msg', 'Verwijderen mislukt: ' + r.error.message); del.disabled = false; return; }
      if (p.image_url) { dropImage(p.image_url); }
      renderPromos();
    });
    acts.append(edit, tog, del);
    row.append(main, acts);
    return row;
  }

  // behandelingen met een prijs (de gratis intake kan niet korting krijgen)
  var psel = $('p-service');
  (function () {
    var all = el('option', null, 'Alle behandelingen'); all.value = ''; psel.append(all);
    DATA.services.filter(function (s) { return s.price > 0; }).forEach(function (s) {
      var o = el('option', null, s.name + ' (' + money(s.price) + ')'); o.value = s.slug; psel.append(o);
    });
  })();

  // Season specials (admin-specials.js) in de keuzelijsten van Nieuwe afspraak en Promoties
  function setSpecials(list) {
    [sel, psel].forEach(function (s) {
      var keep = s.value, group = el('optgroup');
      s.querySelectorAll('optgroup').forEach(function (g) { g.remove(); });
      group.label = 'Season specials';
      list.forEach(function (x) {
        var price = Number(x.price_eur);
        TREAT[x.slug] = { slug: x.slug, name: x.name, duration: x.duration_min, price: price };
        if (s === psel && !(price > 0)) { return; }
        var o = el('option', null, x.name + (s === sel ? ' (' + x.duration_min + ' min)' : ' (' + money(price) + ')')); o.value = x.slug; group.append(o);
      });
      if (group.children.length) { s.append(group); }
      s.value = keep; if (s.selectedIndex < 0) { s.selectedIndex = 0; }
    });
  }

  function syncTypeHint() {
    var pct = $('p-type').value === 'percentage', v = $('p-value');
    v.max = pct ? 50 : 100; v.step = pct ? 0.5 : 0.01;
    $('p-value-hint').textContent = pct ? '(1 – 50 %)' : '(€ 1 – 100)';
  }
  $('p-type').addEventListener('change', syncTypeHint);

  function setPreview(url) {
    var img = $('p-img-preview');
    if (promoState.previewUrl) { URL.revokeObjectURL(promoState.previewUrl); promoState.previewUrl = null; }
    img.hidden = !url; if (url) { img.src = url; }
  }
  $('p-image').addEventListener('change', function () {
    var f = this.files[0];
    if (!f) { setPreview(promoState.editing && promoState.editing.image_url && !$('p-img-remove').checked ? promoState.editing.image_url : null); return; }
    promoState.previewUrl = URL.createObjectURL(f);
    var img = $('p-img-preview'); img.src = promoState.previewUrl; img.hidden = false;
  });
  $('p-img-remove').addEventListener('change', function () {
    if ($('p-image').files[0]) { return; }
    setPreview(this.checked ? null : promoState.editing.image_url);
  });

  function openPromo(p) {
    promoState.editing = p || null; msg('p-msg');
    $('promo-form').reset();
    $('p-title').textContent = p ? 'Promotie bewerken' : 'Nieuwe promotie';
    var d = p || { title: '', description: '', discount_type: 'percentage', discount_value: '', promo_code: '', service_slug: '', start_date: today(), end_date: '', is_active: true, show_popup: true, show_banner: false, popup_delay: 5, button_text: 'Boek nu', priority: 0, image_url: null };
    $('p-title-in').value = d.title; $('p-desc').value = d.description || '';
    $('p-type').value = d.discount_type; syncTypeHint(); $('p-value').value = d.discount_value;
    $('p-code').value = d.promo_code || ''; psel.value = d.service_slug || '';
    $('p-start').value = d.start_date; $('p-end').value = d.end_date;
    $('p-active').checked = d.is_active; $('p-popup').checked = d.show_popup; $('p-banner').checked = d.show_banner;
    $('p-delay').value = d.popup_delay; $('p-button').value = d.button_text; $('p-priority').value = d.priority;
    $('p-img-remove-wrap').hidden = !d.image_url;
    setPreview(d.image_url);
    $('promo-dialog').showModal();
  }
  $('promo-new').addEventListener('click', function () { openPromo(null); });
  $('promo-dialog').addEventListener('close', function () { setPreview(null); });

  function readPromoForm() {
    var type = $('p-type').value, value = parseFloat($('p-value').value);
    var code = $('p-code').value.trim().toUpperCase();
    var delay = $('p-delay').value === '' ? 5 : Number($('p-delay').value), prio = $('p-priority').value === '' ? 0 : Number($('p-priority').value);
    var title = $('p-title-in').value.trim(), button = $('p-button').value.trim(), start = $('p-start').value, end = $('p-end').value;
    var svc = psel.value || null, err = null;
    if (title.length < 2) { err = ['Vul een titel in (minstens 2 tekens).', 'p-title-in']; }
    else if (!isFinite(value) || value <= 0) { err = ['Vul een korting in die groter is dan 0.', 'p-value']; }
    else if (type === 'percentage' && value > 50) { err = ['Een kortingspercentage mag maximaal 50 % zijn.', 'p-value']; }
    else if (type === 'fixed' && value > 100) { err = ['Een vaste korting mag maximaal € 100 zijn.', 'p-value']; }
    else if (type === 'fixed' && svc && TREAT[svc] && value > TREAT[svc].price) { err = ['De vaste korting is hoger dan de prijs van deze behandeling (' + money(TREAT[svc].price) + ').', 'p-value']; }
    else if (code && !/^[A-Z0-9_-]{3,20}$/.test(code)) { err = ['De code mag enkel letters, cijfers, - en _ bevatten (3 tot 20 tekens).', 'p-code']; }
    else if (!start) { err = ['Kies een startdatum.', 'p-start']; }
    else if (!end) { err = ['Kies een einddatum.', 'p-end']; }
    else if (end < start) { err = ['De einddatum mag niet vóór de startdatum liggen.', 'p-end']; }
    else if (!Number.isInteger(delay) || delay < 0 || delay > 120) { err = ['De popup-vertraging moet een heel getal van 0 tot 120 seconden zijn.', 'p-delay']; }
    else if (!button || button.length > 40) { err = ['Vul een knoptekst in (max. 40 tekens).', 'p-button']; }
    else if (!Number.isInteger(prio) || prio < 0 || prio > 100) { err = ['De prioriteit moet een heel getal van 0 tot 100 zijn.', 'p-priority']; }
    if (err) { return { error: err }; }
    return { row: {
      title: title, description: $('p-desc').value.trim() || null, discount_type: type, discount_value: value,
      promo_code: code || null, service_slug: svc, start_date: start, end_date: end,
      is_active: $('p-active').checked, show_popup: $('p-popup').checked, show_banner: $('p-banner').checked,
      popup_delay: delay, button_text: button, priority: prio
    } };
  }

  function promoError(e) {
    var m = (e && e.message) || '';
    if (/korting_hoger_dan_prijs/.test(m)) { return 'De vaste korting is hoger dan de prijs van de gekozen behandeling.'; }
    if (/promotions_code_uidx|duplicate key/.test(m)) { return 'Deze promotiecode bestaat al. Kies een andere code.'; }
    if (/promotions_dates_ok/.test(m)) { return 'De einddatum mag niet vóór de startdatum liggen.'; }
    if (/promotions_discount_ok/.test(m)) { return 'Ongeldige korting (percentage 1–50 %, vast bedrag € 1–100).'; }
    if (/row-level security|permission denied/.test(m)) { return 'Je hebt geen rechten om promoties te beheren.'; }
    return 'Opslaan mislukt: ' + m;
  }

  $('promo-form').addEventListener('submit', async function (e) {
    e.preventDefault(); msg('p-msg');
    var res = readPromoForm();
    if (res.error) { msg('p-msg', res.error[0]); $(res.error[1]).focus(); return; }
    var row = res.row, file = $('p-image').files[0], old = promoState.editing, oldUrl = old && old.image_url, uploaded = null;
    var btn = $('p-submit'); btn.disabled = true;
    try {
      if (file) {
        var ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[file.type];
        if (!ext) { msg('p-msg', 'Kies een JPG-, PNG- of WebP-afbeelding.'); return; }
        if (file.size > 2 * 1024 * 1024) { msg('p-msg', 'De afbeelding is groter dan 2 MB. Verklein ze eerst.'); return; }
        var path = (window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Date.now())) + '.' + ext;
        var up = await db.storage.from(PB).upload(path, file, { contentType: file.type, cacheControl: '31536000' });
        if (up.error) { msg('p-msg', 'Afbeelding uploaden mislukt: ' + up.error.message); return; }
        uploaded = db.storage.from(PB).getPublicUrl(path).data.publicUrl;
        row.image_url = uploaded;
      } else if (oldUrl && !$('p-img-remove').checked) {
        row.image_url = oldUrl;
      } else {
        row.image_url = null;
      }
      var r = old ? await db.from('promotions').update(row).eq('id', old.id) : await db.from('promotions').insert(row);
      if (r.error) { if (uploaded) { dropImage(uploaded); } msg('p-msg', promoError(r.error)); return; }
      if (oldUrl && oldUrl !== row.image_url) { dropImage(oldUrl); }
      $('promo-dialog').close();
      renderPromos();
    } finally { btn.disabled = false; }
  });

  start();
})();
