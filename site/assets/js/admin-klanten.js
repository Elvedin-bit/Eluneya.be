/* =============================================================================
   Eluneya beheer — tabblad Klanten (admin.html)
   Overzicht van klanten, wie langer dan 3 jaar niet kwam, en gegevens wissen (supabase/klanten.sql).
   ========================================================================== */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var db = function () { return window.ELUNEYA_ADMIN.db; };
  var list = [], onlyExpired = false, current = null;

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) { e.className = cls; } if (text != null) { e.textContent = text; } return e; }
  function msg(id, text) { $(id).textContent = text || ''; $(id).hidden = !text; }
  function day(d) { var p = d.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString('nl-BE', { day: 'numeric', month: 'long', year: 'numeric' }); }
  function explain(e) {
    var m = (e && e.message) || '';
    if (/client_list|erase_client|schema cache|does not exist/.test(m)) { return 'De database kent het klantenoverzicht nog niet: voer eerst supabase/klanten.sql uit.'; }
    if (/nog_afspraak/.test(m)) { return 'Deze klant heeft nog een afspraak staan. Annuleer die eerst of wacht tot ze voorbij is.'; }
    if (/onbekende_klant/.test(m)) { return 'Deze klant staat niet meer in de lijst.'; }
    return 'Er ging iets mis: ' + m;
  }

  async function load() {
    var r = await db().rpc('client_list');
    if (r.error) { $('kl-list').replaceChildren(el('p', 'empty', explain(r.error))); return; }
    list = r.data || [];
    render();
  }

  function render() {
    var q = $('kl-search').value.trim().toLowerCase();
    var expired = list.filter(function (c) { return c.expired; });
    var rows = (onlyExpired ? expired : list).filter(function (c) {
      return !q || [c.name, c.email, c.phone].join(' ').toLowerCase().indexOf(q) > -1;
    });
    $('kl-all').setAttribute('aria-pressed', String(!onlyExpired));
    $('kl-old').setAttribute('aria-pressed', String(onlyExpired));
    $('kl-all').textContent = 'Alle klanten (' + list.length + ')';
    $('kl-old').textContent = 'Langer dan 3 jaar geleden (' + expired.length + ')';
    if (!rows.length) {
      $('kl-list').replaceChildren(el('p', 'empty', q ? 'Geen klant gevonden.' : onlyExpired ? 'Niemand om te wissen: alle klanten kwamen de laatste 3 jaar nog langs.' : 'Nog geen klanten.'));
      return;
    }
    $('kl-list').replaceChildren.apply($('kl-list'), rows.map(row));
  }

  function row(c) {
    var box = el('div', 'prow'), body = el('div'), tags = el('div', 'tags'), acts = el('div', 'acts');
    if (c.upcoming) { tags.append(el('span', 'badge on', 'Afspraak gepland')); }
    if (c.expired) { tags.append(el('span', 'badge soon', 'Te wissen')); }
    body.append(tags, el('h3', null, c.name),
      el('div', 'meta', [c.email, c.phone].filter(Boolean).join(' · ') || 'Geen contactgegevens'),
      el('div', 'meta', c.visits + (c.visits === 1 ? ' bezoek' : ' bezoeken') + (c.upcoming ? ' · afspraak op ' : ' · laatste afspraak: ') + day(c.last_day)));
    var b = el('button', 'btn btn-outline btn-sm', 'Gegevens wissen'); b.type = 'button';
    b.setAttribute('aria-label', 'Gegevens wissen van ' + c.name);
    b.disabled = c.upcoming;
    if (c.upcoming) { b.title = 'Kan pas als er geen afspraak meer gepland staat'; }
    b.addEventListener('click', function () { ask(c); });
    acts.append(b);
    box.append(body, acts);
    return box;
  }

  function ask(c) {
    current = c; msg('kl-dlg-msg');
    $('kl-dlg-who').textContent = c.name + (c.email ? ' (' + c.email + ')' : '');
    $('kl-confirm').disabled = false;
    $('kl-dialog').showModal();
  }

  $('kl-search').addEventListener('input', render);
  $('kl-all').addEventListener('click', function () { onlyExpired = false; render(); });
  $('kl-old').addEventListener('click', function () { onlyExpired = true; render(); });
  $('kl-dialog').querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', function () { $('kl-dialog').close(); }); });
  $('kl-confirm').addEventListener('click', async function () {
    this.disabled = true; msg('kl-dlg-msg');
    var r = await db().rpc('erase_client', { p_key: current.key });
    if (r.error) { msg('kl-dlg-msg', explain(r.error)); this.disabled = false; return; }
    $('kl-dialog').close();
    await load();
    window.ELUNEYA_ADMIN.refresh();          // agenda en lijst met afspraken tonen de naam niet meer
  });

  window.ELUNEYA_ADMIN_KLANTEN = { load: load };
})();
