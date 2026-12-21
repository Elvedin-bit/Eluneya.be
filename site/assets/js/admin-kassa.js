/* =============================================================================
   Eluneya beheer — kassa (admin.html): afrekenen bij een afspraak, losse verkoop, overzicht per dag en maand.
   Rekent in centen; de database (supabase/kassa.sql) rekent alles na en bewaart. Geen gecertificeerde kassa.
   ========================================================================== */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var db = function () { return window.ELUNEYA_ADMIN.db; };
  var METHODS = { cash: 'Cash', kaart: 'Kaart', app: 'Betaalapp', overschrijving: 'Overschrijving' };
  var KINDS = { dienst: 'Diensten', product: 'Producten', cadeaubon: 'Cadeaubonnen verkocht', korting: 'Kortingen' };
  var period = 'maand', at = null, rows = [], ticket = null, booking = null, method = null;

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
  function label(i) { return (i.qty > 1 ? i.qty + '× ' : '') + i.name; }
  function sold(list, kind) {                                  // som per soort, vóór cadeaubon en afronding
    return list.reduce(function (n, s) { return n + s.items.reduce(function (m, i) { return m + ((i.kind || 'dienst') === kind ? cents(i.amount) : 0); }, 0); }, 0);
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
  function addLine(s) {                                        // s: { kind, name, price, free, product, variant, left }
    var line = el('div', 'ks-line'), n = el('input', 'input ks-name'), a = el('input', 'input'), x = el('button', 'icon-btn', '✕');
    var discount = s.kind === 'korting', price = s.price == null ? null : cents(s.price), qty = el('span');
    n.maxLength = 120; n.value = s.free ? '' : s.name; n.setAttribute('aria-label', 'Omschrijving'); n.placeholder = s.free ? s.name : '';
    if (s.kind === 'product') {
      qty = el('input', 'input ks-qty'); qty.type = 'number'; qty.min = 1; qty.max = 99; qty.value = 1; qty.setAttribute('aria-label', 'Aantal');
    }
    a.inputMode = 'decimal'; a.value = price == null ? '' : plain(price); a.placeholder = '0,00'; a.setAttribute('aria-label', discount ? 'Korting in euro' : 'Prijs per stuk in euro');
    x.type = 'button'; x.setAttribute('aria-label', 'Lijn verwijderen');
    x.addEventListener('click', function () { line.remove(); total(); });
    line.sale = s; line.append(n, qty, el('span', 'ks-sign', discount ? '− €' : s.kind === 'product' ? '× €' : '€'), a, x);
    $('ks-lines').append(line);
    if (price == null) { (s.free ? n : a).focus(); }
    total();
  }
  function lines() {
    return [].map.call($('ks-lines').children, function (l) {
      var s = l.sale, i = l.querySelectorAll('input'), a = i[i.length - 1], q = s.kind === 'product' ? Number(i[1].value) : 1;
      if (!(q >= 1 && q <= 99 && q === Math.floor(q))) { q = NaN; }
      return { name: i[0].value.trim(), blank: !a.value.trim(), amount: read(a) * q * (s.kind === 'korting' ? -1 : 1), qty: q, kind: s.kind, product: s.product, variant: s.variant, left: s.left };
    });
  }
  function total() {
    var sum = lines().reduce(function (s, l) { return s + l.amount; }, 0), due = sum - read($('ks-voucher'));
    var pay = method === 'cash' ? Math.round(due / 5) * 5 : due;
    $('ks-due').textContent = isNaN(due) ? '—' : money(pay);
    var short = lines().filter(function (l) { return l.left != null && l.qty > l.left; }).map(function (l) { return l.name + ' (nog ' + l.left + ')'; });
    $('ks-short').textContent = short.length ? 'Let op, volgens je shop te weinig voorraad: ' + short.join(', ') + '. Verkopen kan wel.' : '';
    $('ks-round').textContent = !isNaN(due) && pay !== due ? 'Cash afgerond op 5 cent (was ' + money(due) + ')' : '';
    $('ks-methods').hidden = sum === 0;
    $('ks-methods').querySelectorAll('[data-method]').forEach(function (b) { b.hidden = due === 0; });   // alles met de bon betaald
    $('ks-bon-hint').textContent = due === 0 ? 'Volledig met cadeaubon betaald.' : due > 0 ? 'Staat er minder op de bon? Pas het bedrag aan. Kies hierboven hoe de klant de rest betaalt.' : '';
    return { sum: sum, due: due };
  }
  function pick(m) {
    method = m;
    $('ks-methods').querySelectorAll('[data-method]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.method === m)); });
    total();
  }

  function useBon(on) {                                        // aan: vult het hele bedrag in, aanpasbaar als er minder op de bon staat
    var sum = on ? total().sum : 0;
    $('ks-bon').setAttribute('aria-pressed', String(on)); $('ks-bon-box').hidden = !on;
    $('ks-voucher').value = sum > 0 ? plain(sum) : '';
    total();
    if (on) { $('ks-voucher').focus(); $('ks-voucher').select(); }
  }

  async function fillPicker() {
    showPicker([]);
    var q = await Promise.all([db().from('products').select('id,name,price_eur,sale_price_eur,sale_starts_at,sale_ends_at,track_stock,stock_qty').order('name'),
      db().from('product_variants').select('id,product_id,label,price_eur,stock_qty').order('sort_order')]);
    if (q[0].error || q[1].error) { return; }                  // geen shop: dan gewoon "Ander product"
    var now = Date.now(), list = [];
    q[0].data.forEach(function (p) {
      var sale = p.sale_price_eur != null && (!p.sale_starts_at || Date.parse(p.sale_starts_at) <= now) && (!p.sale_ends_at || Date.parse(p.sale_ends_at) > now);
      var price = sale ? p.sale_price_eur : p.price_eur, vars = q[1].data.filter(function (v) { return v.product_id === p.id; });
      if (!vars.length) { list.push({ kind: 'product', name: p.name, price: price, product: p.id, left: p.track_stock ? p.stock_qty : null }); }
      vars.forEach(function (v) { list.push({ kind: 'product', name: p.name + ' ' + v.label, price: v.price_eur != null ? v.price_eur : price, product: p.id, variant: v.id, left: v.stock_qty }); });
    });
    showPicker(list);
  }
  function showPicker(products) {
    var sel = $('ks-add'), first = el('option', null, '+ Product, dienst, korting…');
    first.value = ''; sel.replaceChildren(first);
    function group(label, list) {
      var g = el('optgroup'); g.label = label;
      list.forEach(function (s) {
        var o = el('option', null, s.name + (s.price != null ? ' (' + money(cents(s.price)) + (s.left != null ? ', nog ' + s.left : '') + ')' : ''));
        o.value = JSON.stringify(s); g.append(o);
      });
      sel.append(g);
    }
    group('Producten', products.concat({ kind: 'product', name: 'Ander product', free: true }));
    group('Behandelingen', window.ELUNEYA_DATA.services.map(function (s) { return { kind: 'dienst', name: s.name, price: Number(s.price) || null }; })   // 0 = prijs nog niet ingevuld
      .concat({ kind: 'dienst', name: 'Andere dienst', free: true }));
    group('Cadeaubon en korting', [{ kind: 'cadeaubon', name: 'Cadeaubon verkocht' }, { kind: 'korting', name: 'Korting' }]);
  }

  function open(b) {
    booking = b || null;
    msg('ks-msg'); $('ks-lines').replaceChildren(); useBon(false);
    $('ks-title').textContent = b ? 'Afrekenen' : 'Losse verkoop';
    $('ks-who').textContent = b ? b.client_name + ' · ' + nice(b.booking_date) : ''; $('ks-who').hidden = !b;
    $('ks-date').value = $('ks-date').max = today();
    $('ks-save').disabled = false;
    pick(null);
    if (b) { addLine({ kind: 'dienst', name: b.service_name, price: b.price_eur }); }
    fillPicker();
    $('ks-dialog').showModal();
  }

  $('ks-add').addEventListener('change', function () {
    if (!this.value) { return; }
    var s = JSON.parse(this.value); this.value = '';
    addLine(s);
  });
  $('ks-form').addEventListener('input', function () { msg('ks-msg'); total(); });
  $('ks-methods').addEventListener('click', function (e) { var b = e.target.closest('[data-method]'); if (b) { msg('ks-msg'); pick(b.dataset.method); } });
  $('ks-bon').addEventListener('click', function () { msg('ks-msg'); useBon($('ks-bon-box').hidden); });
  $('ks-form').addEventListener('submit', async function (e) {
    e.preventDefault(); msg('ks-msg');
    var l = lines(), t = total();
    if (!l.length) { msg('ks-msg', 'Voeg eerst iets toe.'); return; }
    if (l.some(function (x) { return !x.name; })) { msg('ks-msg', 'Vul bij elke lijn een omschrijving in.'); return; }
    if (l.some(function (x) { return x.blank; })) { msg('ks-msg', 'Vul bij elke lijn een bedrag in.'); return; }
    if (l.some(function (x) { return isNaN(x.qty); })) { msg('ks-msg', 'Het aantal moet een heel getal van 1 tot 99 zijn.'); return; }
    if (isNaN(t.due)) { msg('ks-msg', 'Een bedrag klopt niet. Schrijf het zoals 45 of 45,50.'); return; }
    if (t.sum < 0) { msg('ks-msg', 'De korting is groter dan het totaal.'); return; }
    if (t.due < 0) { msg('ks-msg', 'Het bedrag van de cadeaubon is groter dan het totaal.'); return; }
    if (t.due > 0 && !method) { msg('ks-msg', 'Kies hoe de klant betaalt.'); return; }
    if (!$('ks-date').value) { msg('ks-msg', 'Kies een datum.'); return; }
    $('ks-save').disabled = true;
    var r = await db().rpc('record_sale', {
      p_items: l.map(function (x) { return { name: x.name, amount: x.amount / 100, qty: x.qty, kind: x.kind, product_id: x.product || null, variant_id: x.variant || null }; }),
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
      items: s.items.map(function (i) { return [label(i), money(cents(i.amount))]; }), sums: sums, foot: 'Bedankt en tot snel!'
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
  function date(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function range() {                                           // periode rond de gekozen dag "at"
    var d = at || date(today()), y = d.getFullYear(), m = d.getMonth(), q = Math.floor(m / 3);
    if (period === 'dag') { return { from: d, to: d, title: d.toLocaleDateString('nl-BE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), file: ymd(d) }; }
    if (period === 'kwartaal') { return { from: new Date(y, q * 3, 1), to: new Date(y, q * 3 + 3, 0), title: (q + 1) + 'e kwartaal ' + y, file: y + '-K' + (q + 1) }; }
    return { from: new Date(y, m, 1), to: new Date(y, m + 1, 0), title: d.toLocaleDateString('nl-BE', { month: 'long', year: 'numeric' }), file: ymd(d).slice(0, 7) };
  }
  function move(n) {
    var f = range().from;
    at = period === 'dag' ? new Date(f.getFullYear(), f.getMonth(), f.getDate() + n) : new Date(f.getFullYear(), f.getMonth() + n * (period === 'kwartaal' ? 3 : 1), 1);
    load();
  }
  function setPeriod(p) {
    var g = range(), now = date(today());
    at = now >= g.from && now <= g.to ? null : g.from;         // blijf bij vandaag als die in beeld was
    period = p;
    $('ks-periods').querySelectorAll('[data-period]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.period === p)); });
    load();
  }
  async function load() {
    var g = range(), from = ymd(g.from), to = ymd(g.to), key = period + from;
    $('ks-month').textContent = g.title;
    var r = await db().rpc('sales_list', { p_from: from, p_to: to });
    if (key !== period + ymd(range().from)) { return; }        // intussen een andere periode gekozen
    rows = r.error ? [] : r.data || [];
    $('ks-csv').disabled = !rows.length;
    $('ks-sum').replaceChildren();
    if (r.error) { $('ks-list').replaceChildren(el('p', 'empty', explain(r.error))); return; }
    var valid = rows.filter(function (s) { return !s.voided_at; });
    $('ks-sum').append(tile({ dag: 'Hele dag', maand: 'Hele maand', kwartaal: 'Heel kwartaal' }[period], valid));
    if (period === 'kwartaal') {
      [0, 1, 2].forEach(function (i) {
        var m = new Date(g.from.getFullYear(), g.from.getMonth() + i, 1), k = ymd(m).slice(0, 7);
        $('ks-sum').append(tile(m.toLocaleDateString('nl-BE', { month: 'long' }), valid.filter(function (s) { return s.sale_date.slice(0, 7) === k; })));
      });
    }
    if (period === 'maand' && from.slice(0, 7) === today().slice(0, 7)) { $('ks-sum').prepend(tile('Vandaag', valid.filter(function (s) { return s.sale_date === today(); }))); }
    if (!rows.length) { $('ks-list').replaceChildren(el('p', 'empty', 'Geen verkopen in deze periode.')); return; }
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
    if (list.length) { t.append(el('span', 'hint', 'Waarvoor')); }
    Object.keys(KINDS).forEach(function (k) { var n = sold(list, k); if (n) { t.append(el('span', 'meta', KINDS[k] + ': ' + money(n))); } });
    return t;
  }
  function row(s) {
    var box = el('div', 'prow'), body = el('div'), tags = el('div', 'tags'), acts = el('div', 'acts');
    var how = [s.method && METHODS[s.method], cents(s.voucher_eur) && 'Cadeaubon ' + money(cents(s.voucher_eur))].filter(Boolean).join(' + ');
    tags.append(el('span', 'badge plain', how || 'Gratis'));
    if (s.voided_at) { tags.append(el('span', 'badge cancelled', 'Teruggedraaid')); box.classList.add('ks-void'); }
    body.append(tags, el('h4', null, money(cents(s.paid_eur)) + (s.client_name ? ' · ' + s.client_name : '')),
      el('div', 'meta', s.items.map(function (i) { return label(i) + ' ' + money(cents(i.amount)); }).join(' · ')), el('div', 'meta', 'Nr. ' + s.nr));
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
    var out = [['Nr', 'Datum', 'Omschrijving', 'Diensten', 'Producten', 'Cadeaubonnen verkocht', 'Kortingen', 'Totaal', 'Betaald met cadeaubon', 'Ontvangen', 'Betaalwijze', 'Teruggedraaid'].join(';')];
    rows.slice().reverse().forEach(function (s) {
      out.push([s.nr, s.sale_date, cell(s.items.map(function (i) { return label(i) + ' ' + plain(cents(i.amount)); }).join(' | ')),
        plain(sold([s], 'dienst')), plain(sold([s], 'product')), plain(sold([s], 'cadeaubon')), plain(sold([s], 'korting')), plain(cents(s.total_eur)), plain(cents(s.voucher_eur)), plain(cents(s.paid_eur)), METHODS[s.method] || '', s.voided_at ? 'ja' : ''].join(';'));
    });
    var a = el('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + out.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = 'eluneya-kassa-' + range().file + '.csv'; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }
  $('ks-prev').addEventListener('click', function () { move(-1); });
  $('ks-next').addEventListener('click', function () { move(1); });
  $('ks-periods').addEventListener('click', function (e) { var b = e.target.closest('[data-period]'); if (b) { setPeriod(b.dataset.period); } });
  $('ks-new').addEventListener('click', function () { open(null); });
  $('ks-csv').addEventListener('click', csv);

  window.ELUNEYA_ADMIN_KASSA = { load: load, open: open };
})();
