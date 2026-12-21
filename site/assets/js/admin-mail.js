/* =============================================================================
   Eluneya beheer — tabblad Mailinglijst (admin.html)
   Wie toestemming gaf voor reclamemails en wanneer (supabase/reclame.sql). Uitschrijven en verwijderen.
   ========================================================================== */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var db = function () { return window.ELUNEYA_ADMIN.db.from('mail_consents'); };

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) { e.className = cls; } if (text != null) { e.textContent = text; } return e; }
  function msg(text) { $('mail-msg').textContent = text || ''; $('mail-msg').hidden = !text; }
  function when(iso) { return new Date(iso).toLocaleString('nl-BE', { timeZone: 'Europe/Brussels', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function explain(e) {
    var m = (e && e.message) || '';
    if (/relation|schema cache|does not exist/.test(m)) { return 'De database kent de mailinglijst nog niet: voer eerst supabase/reclame.sql uit.'; }
    return 'Er ging iets mis: ' + m;
  }

  async function load() {
    var r = await db().select('*').order('given_at', { ascending: false });
    if (r.error) { $('mail-list').replaceChildren(el('p', 'empty', explain(r.error))); return; }
    $('mail-count').textContent = r.data.filter(function (c) { return !c.withdrawn_at; }).length + ' ingeschreven';
    if (!r.data.length) { $('mail-list').replaceChildren(el('p', 'empty', 'Nog niemand gaf toestemming voor reclamemails.')); return; }
    $('mail-list').replaceChildren.apply($('mail-list'), r.data.map(row));
  }

  function button(text, name, question, request) {
    var b = el('button', 'btn btn-outline btn-sm', text); b.type = 'button';
    b.setAttribute('aria-label', name + ': ' + text.toLowerCase());
    b.addEventListener('click', async function () {
      if (!window.confirm(question)) { return; }
      b.disabled = true; msg();
      var r = await request();
      if (r.error) { msg(explain(r.error)); b.disabled = false; return; }
      load();
    });
    return b;
  }

  function row(c) {
    var box = el('div', 'prow'), body = el('div'), tags = el('div', 'tags'), acts = el('div', 'acts');
    tags.append(el('span', 'badge ' + (c.withdrawn_at ? 'off' : 'on'), c.withdrawn_at ? 'Uitgeschreven' : 'Ingeschreven'));
    if (c.lang === 'en') { tags.append(el('span', 'badge plain', 'Engels')); }
    body.append(tags, el('h3', null, c.client_name), el('div', 'meta', c.email), el('div', 'meta', 'Toestemming: ' + when(c.given_at)));
    if (c.withdrawn_at) { body.append(el('div', 'meta', 'Uitgeschreven: ' + when(c.withdrawn_at))); }
    else {
      acts.append(button('Uitschrijven', c.client_name, c.email + ' uitschrijven? Dit adres mag dan geen reclame meer krijgen.',
        function () { return db().update({ withdrawn_at: new Date().toISOString() }).eq('email', c.email); }));
    }
    acts.append(button('Verwijderen', c.client_name, c.email + ' definitief uit de mailinglijst verwijderen? Ook het bewijs van de toestemming verdwijnt.',
      function () { return db().delete().eq('email', c.email); }));
    box.append(body, acts);
    return box;
  }

  window.ELUNEYA_ADMIN_MAIL = { load: load };
})();
