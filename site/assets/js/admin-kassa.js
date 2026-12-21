/* =============================================================================
   Eluneya beheer — kassa (admin.html): afrekenen bij een afspraak, losse verkoop, overzicht per dag en maand.
   Rekent in centen; de database (supabase/kassa.sql) rekent alles na en bewaart. Geen gecertificeerde kassa.
   ========================================================================== */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var db = function () { return window.ELUNEYA_ADMIN.db; };
  var METHODS = { cash: 'Cash', kaart: 'Kaart', app: 'Betaalapp', overschrijving: 'Overschrijving' };
  var month = new Date(), rows = [], ticket = null, booking = null, method = null, products = null;
  month.setDate(1);

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) { e.className = cls; } if (text != null) { e.textContent = text; } return e; }
  function msg(id, text) { $(id).textContent = text || ''; $(id).hidden = !text; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function today() { return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }); }
  function nice(d) { var p = d.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString('nl-BE', { weekday: 'long', day: 'numeric', month: 'long' }); }
  function plain(c) { return (c / 100).toFixed(2).replace('.', ','); }
  function money(c) { return (c < 0 ? '− ' : '') + '€ ' + plain(Math.abs(c)); }
  function cents(v) { return Math.round(Number(v) * 100); }
  function read(input) {                                       // "12,5" → 1250; leeg → 0; ongeldig → NaN
    var t = input.value.trim().replace(',', '.');
    return !t ? 0 : /^\d{1,5}(\.\d{1,2})?$/.test(t) ? cents(t) : NaN;
  }
  function explain(e) {
    var m = (e && e.message) || '';
    if (/record_sale|void_sale|sales_list|schema cache|does not exist/.test(m)) { return 'De database kent de kassa nog niet: voer eerst supabase/kassa.sql uit.'; }
    if (/al_betaald|sales_one_per_booking/.test(m)) { return 'Deze afspraak is al afgerekend.'; }
    if (/onbekende_afspraak/.test(m)) { return 'Deze afspraak bestaat niet meer of is geannuleerd.'; }
    if (/onbekende_verkoop/.test(m)) { return 'Deze verkoop is al teruggedraaid.'; }
    if (/datum_in_toekomst/.test(m)) { return 'De datum kan niet in de toekomst liggen.'; }
    return 'Er ging iets mis: ' + m;
  }

  /* ---- afrekenen ---- */
  function addLine(name, amount, discount) {
    var line = el('div', 'ks-line'), n = el('input', 'input'), a = el('input', 'input'), x = el('button', 'icon-btn', '✕');
    n.maxLength = 120; n.value = name || ''; n.setAttribute('aria-label', 'Omschrijving');
    a.inputMode = 'decimal'; a.value = amount == null ? '' : plain(amount); a.placeholder = '0,00'; a.setAttribute('aria-label', discount ? 'Korting in euro' : 'Bedrag in euro');
    x.type = 'button'; x.setAttribute('aria-label', 'Lijn verwijderen');
    x.addEventListener('click', function () { line.remove(); total(); });
    line.dataset.sign = discount ? '-1' : '1';
    line.append(n, el('span', 'ks-sign', discount ? '− €' : '€'), a, x);
    $('ks-lines').append(line);
    if (amount == null) { (name ? a : n).focus(); }
    total();
  }
  function lines() {
    return [].map.call($('ks-lines').children, function (l) {
      var i = l.querySelectorAll('input');
      return { name: i[0].value.trim(), blank: !i[1].value.trim(), amount: read(i[1]) * Number(l.dataset.sign) };
    });
  }
  function total() {
    var sum = lines().reduce(function (s, l) { return s + l.amount; }, 0), due = sum - read($('ks-voucher'));
    var pay = method === 'cash' ? Math.round(due / 5) * 5 : due;
    $('ks-due').textContent = isNaN(due) ? '—' : money(pay);
    $('ks-round').textContent = !isNaN(due) && pay !== due ? 'Cash afgerond op 5 cent (was ' + money(due) + ')' : '';
    $('ks-methods').hidden = due === 0;
    return { sum: sum, due: due };
  }
  function pick(m) {
    method = m;
    $('ks-methods').querySelectorAll('[data-method]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.method === m)); });
    total();
  }

  async function fillPicker() {
    if (!products) {
      var r = await db().from('products').select('name,price_eur,sale_price_eur,sale_starts_at,sale_ends_at').order('name');
      if (!r.error) {
        var now = Date.now();
        products = r.data.map(function (p) {
          var sale = p.sale_price_eur != null && (!p.sale_starts_at || Date.parse(p.sale_starts_at) <= now) && (!p.sale_ends_at || Date.parse(p.sale_ends_at) > now);
          return { name: p.name, price: sale ? p.sale_price_eur : p.price_eur };
        });
      }
    }
    var sel = $('ks-add'), first = el('option', null, '+ Iets toevoegen…');
    first.value = ''; sel.replaceChildren(first);
    function group(label, list) {
      if (!list.length) { return; }
      var g = el('optgroup'); g.label = label;
      list.forEach(function (s) { var o = el('option', null, s.name + (s.price != null ? ' (' + money(cents(s.price)) + ')' : '')); o.value = JSON.stringify(s); g.append(o); });
      sel.append(g);
    }
    group('Andere', [{ name: 'Korting', off: true }, { name: 'Cadeaubon verkocht' }, { name: 'Vrije lijn', free: true }]);
    group('Behandelingen', window.ELUNEYA_DATA.services.map(function (s) { return { name: s.name, price: Number(s.price) || null }; }));   // 0 = prijs nog niet ingevuld
    group('Producten', products || []);
  }

  function open(b) {
    booking = b || null;
    msg('ks-msg'); $('ks-lines').replaceChildren(); $('ks-voucher').value = '';
    $('ks-title').textContent = b ? 'Afrekenen' : 'Losse verkoop';
    $('ks-who').textContent = b ? b.client_name + ' · ' + nice(b.booking_date) : ''; $('ks-who').hidden = !b;
    $('ks-date').value = $('ks-date').max = today();
    $('ks-save').disabled = false;
    pick(null);
    if (b) { addLine(b.service_name, cents(b.price_eur)); }
    fillPicker();
    $('ks-dialog').showModal();
  }

  $('ks-add').addEventListener('change', function () {
    if (!this.value) { return; }
    var s = JSON.parse(this.value); this.value = '';
    addLine(s.free ? '' : s.name, s.price == null ? null : cents(s.price), s.off);
  });
  $('ks-form').addEventListener('input', function () { msg('ks-msg'); total(); });
  $('ks-methods').addEventListener('click', function (e) { var b = e.target.closest('[data-method]'); if (b) { msg('ks-msg'); pick(b.dataset.method); } });
  $('ks-form').addEventListener('submit', async function (e) {
    e.preventDefault(); msg('ks-msg');
    var l = lines(), t = total();
    if (!l.length) { msg('ks-msg', 'Voeg eerst iets toe.'); return; }
    if (l.some(function (x) { return !x.name; })) { msg('ks-msg', 'Vul bij elke lijn een omschrijving in.'); return; }
    if (l.some(function (x) { return x.blank; })) { msg('ks-msg', 'Vul bij elke lijn een bedrag in.'); return; }
    if (isNaN(t.due)) { msg('ks-msg', 'Een bedrag klopt niet. Schrijf het zoals 45 of 45,50.'); return; }
    if (t.sum < 0) { msg('ks-msg', 'De korting is groter dan het totaal.'); return; }
    if (t.due < 0) { msg('ks-msg', 'Het bedrag van de cadeaubon is groter dan het totaal.'); return; }
    if (t.due > 0 && !method) { msg('ks-msg', 'Kies hoe de klant betaalt.'); return; }
    if (!$('ks-date').value) { msg('ks-msg', 'Kies een datum.'); return; }
    $('ks-save').disabled = true;
    var r = await db().rpc('record_sale', {
      p_items: l.map(function (x) { return { name: x.name, amount: x.amount / 100 }; }),
      p_method: t.due > 0 ? method : null, p_voucher: read($('ks-voucher')) / 100, p_date: $('ks-date').value, p_booking: booking ? booking.id : null
    });
    $('ks-save').disabled = false;
    if (r.error) { msg('ks-msg', explain(r.error)); return; }
    $('ks-dialog').close();
    window.ELUNEYA_ADMIN.refresh();
    if (!$('view-kassa').hidden) { load(); }
    var day = $('ks-date').value, q = await db().rpc('sales_list', { p_from: day, p_to: day });
    var sale = (q.data || []).find(function (s) { return s.id === r.data; });
    if (sale) { showTicket(sale); }
  });

  /* ---- ticket ---- */
  function ticketParts(s) {
    var C = window.ELUNEYA_DATA.contact, total = cents(s.total_eur), v = cents(s.voucher_eur), paid = cents(s.paid_eur), round = paid - (total - v);
    var p = s.sale_date.split('-'), sums = [['Totaal (incl. btw)', money(total)]];
    if (v) { sums.push(['Cadeaubon', money(-v)]); }
    if (round) { sums.push(['Afronding cash', money(round)]); }
    sums.push(['Betaald' + (s.method ? ' (' + METHODS[s.method].toLowerCase() + ')' : ''), money(paid)]);
    return {
      head: ['Eluneya', C.legalName, C.address, 'Btw ' + C.vat, C.phoneDisplay],
      info: 'Ticket nr. ' + s.nr + ' · ' + p[2] + '/' + p[1] + '/' + p[0],
      items: s.items.map(function (i) { return [i.name, money(cents(i.amount))]; }), sums: sums, foot: 'Bedankt en tot snel!'
    };
  }
  function showTicket(s) {
    var t = ticketParts(s), box = $('tk-paper'), table = el('table'), body = el('tbody');
    t.items.concat(t.sums).forEach(function (l, i) {
      var tr = el('tr', i === t.items.length ? 'sum' : ''); tr.append(el('td', null, l[0]), el('td', null, l[1])); body.append(tr);
    });
    table.append(body);
    box.replaceChildren.apply(box, t.head.map(function (x) { return el('p', null, x); }));
    box.append(el('p', null, t.info), table, el('p', null, t.foot));
    ticket = s; msg('tk-msg'); $('tk-email').value = s.client_email || '';
    $('tk-dialog').showModal();
  }
  $('tk-print').addEventListener('click', function () {         // eigen kader: enkel het ticket, past op bonprinter (80 mm) en A4
    var old = $('tk-frame'); if (old) { old.remove(); }
    var f = el('iframe'); f.id = 'tk-frame'; f.title = 'Ticket'; f.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
    document.body.append(f);
    var d = f.contentDocument, css = d.createElement('style');
    d.title = 'Ticket ' + ticket.nr + ' Eluneya';
    css.textContent = '@page{margin:4mm}body{margin:0;width:100%;max-width:72mm;font:12px/1.45 Arial,sans-serif;color:#000}p{margin:0;text-align:center}p:first-child{font-size:18px;letter-spacing:.2em;text-transform:uppercase}' +
      'table{width:100%;margin:10px 0;border-collapse:collapse}td{padding:2px 0;vertical-align:top;overflow-wrap:anywhere}td+td{text-align:right;white-space:nowrap;padding-left:8px}.sum td{border-top:1px solid #000;font-weight:bold;padding-top:4px}';
    d.head.append(css);
    [].forEach.call($('tk-paper').childNodes, function (n) { d.body.append(d.importNode(n, true)); });
    f.contentWindow.focus(); f.contentWindow.print();
  });
  $('tk-mail').addEventListener('click', function () {
    var to = $('tk-email').value.trim(), t = ticketParts(ticket), row = function (l) { return l[0] + ': ' + l[1]; };
    if (!/^[^@\s?&]+@[^@\s?&]+\.[^@\s?&]+$/.test(to)) { msg('tk-msg', 'Vul een juist e-mailadres in.'); return; }
    msg('tk-msg');
    var text = [t.info, ''].concat(t.items.map(row), '', t.sums.map(row), '', t.foot, '', t.head).join('\r\n');
    var a = el('a'); a.href = 'mailto:' + encodeURIComponent(to).replace('%40', '@') + '?subject=' + encodeURIComponent('Je ticket van Eluneya (nr. ' + ticket.nr + ')') + '&body=' + encodeURIComponent(text);
    a.click();
  });

  /* ---- overzicht ---- */
  async function load() {
    var from = ymd(month), to = ymd(new Date(month.getFullYear(), month.getMonth() + 1, 0));
    $('ks-month').textContent = month.toLocaleDateString('nl-BE', { month: 'long', year: 'numeric' });
    var r = await db().rpc('sales_list', { p_from: from, p_to: to });
    if (from !== ymd(month)) { return; }                       // intussen naar een andere maand gegaan
    rows = r.error ? [] : r.data || [];
    $('ks-csv').disabled = !rows.length;
    $('ks-sum').replaceChildren();
    if (r.error) { $('ks-list').replaceChildren(el('p', 'empty', explain(r.error))); return; }
    var valid = rows.filter(function (s) { return !s.voided_at; });
    $('ks-sum').append(tile('Hele maand', valid));
    if (from.slice(0, 7) === today().slice(0, 7)) { $('ks-sum').prepend(tile('Vandaag', valid.filter(function (s) { return s.sale_date === today(); }))); }
    if (!rows.length) { $('ks-list').replaceChildren(el('p', 'empty', 'Geen verkopen in deze maand.')); return; }
    var box = document.createDocumentFragment(), day = null;
    rows.forEach(function (s) {
      if (s.sale_date !== day) {
        day = s.sale_date;
        var h = el('h3', 'ks-day', nice(day));
        h.append(el('span', null, money(received(valid.filter(function (x) { return x.sale_date === day; })))));
        box.append(h);
      }
      box.append(row(s));
    });
    $('ks-list').replaceChildren(box);
  }
  function received(list) { return list.reduce(function (n, s) { return n + cents(s.paid_eur); }, 0); }
  function tile(label, list) {
    var t = el('div', 'ks-tile'), v = list.reduce(function (n, s) { return n + cents(s.voucher_eur); }, 0);
    t.append(el('span', 'hint', label), el('strong', null, money(received(list))));
    Object.keys(METHODS).forEach(function (m) {
      var n = received(list.filter(function (s) { return s.method === m; }));
      if (n) { t.append(el('span', 'meta', METHODS[m] + ': ' + money(n))); }
    });
    if (v) { t.append(el('span', 'meta', 'Met cadeaubon betaald (telt niet mee): ' + money(v))); }
    return t;
  }
  function row(s) {
    var box = el('div', 'prow'), body = el('div'), tags = el('div', 'tags'), acts = el('div', 'acts');
    var how = [s.method && METHODS[s.method], cents(s.voucher_eur) && 'Cadeaubon ' + money(cents(s.voucher_eur))].filter(Boolean).join(' + ');
    tags.append(el('span', 'badge plain', how || 'Gratis'));
    if (s.voided_at) { tags.append(el('span', 'badge cancelled', 'Teruggedraaid')); box.classList.add('ks-void'); }
    body.append(tags, el('h4', null, money(cents(s.paid_eur)) + (s.client_name ? ' · ' + s.client_name : '')),
      el('div', 'meta', s.items.map(function (i) { return i.name + ' ' + money(cents(i.amount)); }).join(' · ')), el('div', 'meta', 'Nr. ' + s.nr));
    box.append(body);
    if (!s.voided_at) {
      var k = el('button', 'btn btn-outline btn-sm', 'Ticket'); k.type = 'button';
      k.setAttribute('aria-label', 'Ticket van verkoop nr. ' + s.nr);
      k.addEventListener('click', function () { showTicket(s); });
      var b = el('button', 'btn btn-outline btn-sm', 'Terugdraaien'); b.type = 'button';
      b.setAttribute('aria-label', 'Verkoop nr. ' + s.nr + ' terugdraaien');
      b.addEventListener('click', async function () {
        if (!b.dataset.confirm) { b.dataset.confirm = '1'; b.textContent = 'Zeker? Klik opnieuw'; return; }
        b.disabled = true; msg('ks-list-msg');
        var r = await db().rpc('void_sale', { p_id: s.id });
        if (r.error) { msg('ks-list-msg', explain(r.error)); }
        window.ELUNEYA_ADMIN.refresh();
        load();
      });
      acts.append(k, b); box.append(acts);
    }
    return box;
  }
  function csv() {                                             // puntkomma + komma: opent meteen goed in een Nederlandstalige Excel
    function cell(v) { v = String(v); return '"' + (/^[=+@\t\r-]/.test(v) ? "'" + v : v).replace(/"/g, '""') + '"'; }
    var out = [['Nr', 'Datum', 'Omschrijving', 'Totaal', 'Cadeaubon', 'Ontvangen', 'Betaalwijze', 'Teruggedraaid'].join(';')];
    rows.slice().reverse().forEach(function (s) {
      out.push([s.nr, s.sale_date, cell(s.items.map(function (i) { return i.name + ' ' + plain(cents(i.amount)); }).join(' | ')),
        plain(cents(s.total_eur)), plain(cents(s.voucher_eur)), plain(cents(s.paid_eur)), METHODS[s.method] || '', s.voided_at ? 'ja' : ''].join(';'));
    });
    var a = el('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + out.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = 'eluneya-kassa-' + ymd(month).slice(0, 7) + '.csv'; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }
  $('ks-prev').addEventListener('click', function () { month.setMonth(month.getMonth() - 1); load(); });
  $('ks-next').addEventListener('click', function () { month.setMonth(month.getMonth() + 1); load(); });
  $('ks-new').addEventListener('click', function () { open(null); });
  $('ks-csv').addEventListener('click', csv);

  window.ELUNEYA_ADMIN_KASSA = { load: load, open: open };
})();
