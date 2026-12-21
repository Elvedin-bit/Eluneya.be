/* =============================================================================
   Eluneya beheer — tabblad Leveranciers (admin.html)
   Bij wie Aida haar producten bestelt: link, adres, contact en notities (supabase/leveranciers.sql).
   ========================================================================== */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var db = function () { return window.ELUNEYA_ADMIN.db.from('suppliers'); };
  var FIELDS = ['name', 'url', 'address', 'email', 'phone', 'notes'];
  var list = [], editing = null;

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) { e.className = cls; } if (text != null) { e.textContent = text; } return e; }
  function msg(id, text) { $(id).textContent = text || ''; $(id).hidden = !text; }
  function explain(e) {
    var m = (e && e.message) || '';
    if (/suppliers_url/.test(m)) { return 'De link klopt niet. Voorbeeld: www.leverancier.be'; }
    if (/suppliers_email/.test(m)) { return 'Het e-mailadres klopt niet.'; }
    if (/schema cache|does not exist/.test(m)) { return 'De database kent de leveranciers nog niet: voer eerst supabase/leveranciers.sql uit.'; }
    return 'Er ging iets mis: ' + m;
  }
  function link(href, text, outside) {
    var a = el('a', null, text); a.href = href;
    if (outside) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    return a;
  }

  async function load() {
    var r = await db().select('*').order('name');
    if (r.error) { $('lv-list').replaceChildren(el('p', 'empty', explain(r.error))); return; }
    list = r.data || [];
    render();
  }

  function render() {
    var q = $('lv-search').value.trim().toLowerCase();
    var rows = list.filter(function (s) { return !q || FIELDS.map(function (f) { return s[f] || ''; }).join(' ').toLowerCase().indexOf(q) > -1; });
    if (!rows.length) { $('lv-list').replaceChildren(el('p', 'empty', q ? 'Geen leverancier gevonden.' : 'Nog geen leveranciers. Voeg de eerste toe.')); return; }
    $('lv-list').replaceChildren.apply($('lv-list'), rows.map(row));
  }

  function row(s) {
    var box = el('div', 'prow'), body = el('div'), acts = el('div', 'acts'), contact = el('div', 'meta');
    body.append(el('h3', null, s.name));
    if (s.address) { body.append(el('div', 'meta', s.address)); }
    if (s.email) { contact.append(link('mailto:' + encodeURIComponent(s.email).replace('%40', '@'), s.email)); }
    if (s.email && s.phone) { contact.append(' · '); }
    if (s.phone) { contact.append(link('tel:' + s.phone.replace(/[^\d+]/g, ''), s.phone)); }
    if (contact.childNodes.length) { body.append(contact); }
    if (s.notes) { var n = el('div', 'meta', s.notes); n.style.whiteSpace = 'pre-line'; body.append(n); }
    if (/^https?:\/\//i.test(s.url || '')) {
      var go = link(s.url, 'Bestellen ↗', true); go.className = 'btn btn-dark btn-sm';
      go.setAttribute('aria-label', 'Website van ' + s.name + ' openen in een nieuw tabblad');
      acts.append(go);
    }
    var edit = el('button', 'btn btn-outline btn-sm', 'Bewerken'); edit.type = 'button';
    edit.setAttribute('aria-label', s.name + ' bewerken');
    edit.addEventListener('click', function () { open(s); });
    acts.append(edit);
    box.append(body, acts);
    return box;
  }

  function open(s) {
    editing = s; msg('lv-form-msg');
    $('lv-dlg-title').textContent = s ? 'Leverancier bewerken' : 'Nieuwe leverancier';
    FIELDS.forEach(function (f) { $('lv-' + f).value = (s && s[f]) || ''; });
    $('lv-delete').hidden = !s; $('lv-submit').disabled = false;
    $('lv-dialog').showModal();
  }

  $('lv-new').addEventListener('click', function () { open(null); });
  $('lv-search').addEventListener('input', render);
  $('lv-form').addEventListener('submit', async function (e) {
    e.preventDefault(); msg('lv-form-msg');
    var data = {};
    FIELDS.forEach(function (f) { data[f] = $('lv-' + f).value.trim() || null; });
    if (!data.name) { msg('lv-form-msg', 'Vul een naam in.'); $('lv-name').focus(); return; }
    if (data.url && !/^[a-z][a-z0-9+.-]*:/i.test(data.url)) { data.url = 'https://' + data.url; }
    $('lv-submit').disabled = true;
    var r = editing ? await db().update(data).eq('id', editing.id) : await db().insert(data);
    $('lv-submit').disabled = false;
    if (r.error) { msg('lv-form-msg', explain(r.error)); return; }
    $('lv-dialog').close();
    load();
  });
  $('lv-delete').addEventListener('click', async function () {
    if (!window.confirm(editing.name + ' verwijderen uit je leveranciers?')) { return; }
    var r = await db().delete().eq('id', editing.id);
    if (r.error) { msg('lv-form-msg', explain(r.error)); return; }
    $('lv-dialog').close();
    load();
  });

  window.ELUNEYA_ADMIN_LEVERANCIERS = { load: load };
})();
