/* =============================================================================
   Eluneya beheer — tabblad Season specials (admin.html)
   Toevoegen, bewerken, verbergen, van volgorde wisselen en verwijderen.
   De database (supabase/specials.sql) houdt de agenda vanzelf gelijk en controleert de rechten.
   ========================================================================== */
(function () {
  'use strict';
  var BUCKET = 'specials', SITE_PHOTOS = ['cupping', 'facial-gelaat', 'zee-meditatie', 'massage-rug', 'massage-hoofd', 'hoofdmassage', 'facial-masker', 'reset-kaars', 'geurbeleving', 'zee-spiegel', 'zee-samen'];
  var $ = function (id) { return document.getElementById(id); };
  var db = function () { return window.ELUNEYA_ADMIN.db; };
  var list = [], editing = null, previewUrl = null;

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) { e.className = cls; } if (text != null) { e.textContent = text; } return e; }
  function msg(id, text) { var m = $(id); m.textContent = text || ''; m.hidden = !text; }
  function money(n) { return +n === 0 ? 'gratis' : '€ ' + Number(n).toFixed(2).replace('.', ','); }
  function today() { return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }); }
  function shortDate(d) { var p = d.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric' }); }
  function photoSrc(url) { var m = /^site:(.+)$/.exec(url || ''); return m ? 'assets/img/' + m[1] + '-sm.webp' : url || ''; }
  function lines(id) { return $(id).value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean); }
  function status(s) {
    if (!s.is_active) { return ['Verborgen', 'off']; }
    if (s.valid_from && today() < s.valid_from) { return ['Gepland', 'soon']; }
    if (s.valid_to && today() > s.valid_to) { return ['Afgelopen', 'off']; }
    return ['Nu op de website', 'on'];
  }
  function period(s) {
    if (s.valid_from && s.valid_to) { return shortDate(s.valid_from) + ' t/m ' + shortDate(s.valid_to); }
    return s.valid_from ? 'Vanaf ' + shortDate(s.valid_from) : s.valid_to ? 'Tot en met ' + shortDate(s.valid_to) : 'Geen einddatum';
  }
  function explain(e) {
    var m = (e && e.message) || '';
    if (/relation|schema cache|does not exist/.test(m)) { return 'De database kent season specials nog niet: voer eerst supabase/specials.sql uit.'; }
    if (/season_specials_dates_ok/.test(m)) { return 'De einddatum mag niet vóór de startdatum liggen.'; }
    if (/row-level security|permission denied/.test(m)) { return 'Je hebt geen rechten om season specials te beheren.'; }
    return 'Er ging iets mis: ' + m;
  }
  async function dropPhoto(url) {
    var mark = '/object/public/' + BUCKET + '/', i = (url || '').indexOf(mark);
    if (i > -1) { await db().storage.from(BUCKET).remove([decodeURIComponent(url.slice(i + mark.length))]); }
  }

  /* ---- lijst ---- */
  async function load() {
    var r = await db().from('season_specials').select('*').order('sort_order').order('created_at');
    if (r.error) { $('sp-list').replaceChildren(el('p', 'empty', explain(r.error))); return; }
    list = r.data;
    window.ELUNEYA_ADMIN.setSpecials(list);          // ook kiesbaar bij Nieuwe afspraak en Promoties
    if (!list.length) { $('sp-list').replaceChildren(el('p', 'empty', 'Er zijn geen season specials. De website toont dit onderdeel dan niet. Klik op “+ Nieuwe special” om er een toe te voegen.')); return; }
    $('sp-list').replaceChildren.apply($('sp-list'), list.map(row));
  }

  function button(text, fn, label) {
    var b = el('button', 'btn btn-outline btn-sm', text); b.type = 'button';
    if (label) { b.setAttribute('aria-label', label); }
    b.addEventListener('click', function () { fn(b); });
    return b;
  }
  async function change(btn, request) {
    btn.disabled = true; msg('sp-msg');
    var r = await request;
    if (r.error) { msg('sp-msg', explain(r.error)); btn.disabled = false; return false; }
    await load();
    return true;
  }

  function row(s, i) {
    var st = status(s), box = el('div', 'prow'), main = el('div', 'prow-main'), body = el('div'), tags = el('div', 'tags'), thumb;
    if (s.image_url) { thumb = el('img', 'prow-thumb'); thumb.src = photoSrc(s.image_url); thumb.alt = ''; }
    else { thumb = el('div', 'prow-thumb none', '✦'); thumb.setAttribute('aria-hidden', 'true'); }
    tags.append(el('span', 'badge ' + st[1], st[0]));
    body.append(tags, el('h3', null, s.name), el('div', 'meta', s.duration_min + ' min · ' + money(s.price_eur)), el('div', 'meta', period(s)));
    main.append(thumb, body);
    var acts = el('div', 'acts');
    if (i > 0) { acts.append(button('↑', function (b) { move(b, i, i - 1); }, s.name + ' naar voor')); }
    if (i < list.length - 1) { acts.append(button('↓', function (b) { move(b, i, i + 1); }, s.name + ' naar achter')); }
    acts.append(
      button('Bewerken', function () { open(s); }),
      button(s.is_active ? 'Verbergen' : 'Tonen', function (b) { change(b, db().from('season_specials').update({ is_active: !s.is_active }).eq('id', s.id)); }),
      button('Verwijderen', function (b) {
        if (!b.dataset.confirm) {
          b.dataset.confirm = '1'; b.textContent = 'Zeker? Klik opnieuw';
          window.setTimeout(function () { b.dataset.confirm = ''; b.textContent = 'Verwijderen'; }, 4000);
          return;
        }
        change(b, db().from('season_specials').delete().eq('id', s.id)).then(function (ok) { if (ok) { dropPhoto(s.image_url); } });
      }));
    box.append(main, acts);
    return box;
  }

  async function move(btn, a, b) {
    var order = list.slice(), moved = order.splice(a, 1)[0], failed = null;
    order.splice(b, 0, moved);
    btn.disabled = true; msg('sp-msg');
    for (var i = 0; i < order.length && !failed; i++) {
      if (order[i].sort_order !== i + 1) { failed = (await db().from('season_specials').update({ sort_order: i + 1 }).eq('id', order[i].id)).error; }
    }
    if (failed) { msg('sp-msg', explain(failed)); }
    load();
  }

  /* ---- foto ---- */
  function preview(url) {
    if (previewUrl && previewUrl !== url) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
    $('sp-preview').hidden = !url;
    if (url) { $('sp-preview').src = url; }
  }
  function markPhoto(value) {
    document.querySelectorAll('#sp-photos button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.value === value)); });
    $('sp-form').dataset.photo = value || '';
    preview(photoSrc(value));
  }
  SITE_PHOTOS.forEach(function (name, i) {
    var b = el('button', 'photo-pick'), img = el('img');
    b.type = 'button'; b.dataset.value = 'site:' + name; b.setAttribute('aria-pressed', 'false'); b.setAttribute('aria-label', 'Foto ' + (i + 1) + ' van de website');
    img.alt = ''; img.loading = 'lazy'; img.src = 'assets/img/' + name + '-sm.webp';
    b.append(img);
    b.addEventListener('click', function () { $('sp-file').value = ''; markPhoto(b.dataset.value); });
    $('sp-photos').append(b);
  });
  $('sp-file').addEventListener('change', function () {
    if (!this.files[0]) { markPhoto(editing && editing.image_url); return; }
    markPhoto('');
    previewUrl = URL.createObjectURL(this.files[0]); preview(previewUrl);
  });
  // Gsm-foto's zijn vaak 5 tot 10 MB: verklein ze hier tot wat de website nodig heeft.
  function shrink(file) {
    return new Promise(function (resolve, reject) {
      var img = new Image(), url = URL.createObjectURL(file);
      img.onload = function () {
        var k = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        var ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { if (b) { resolve(b); } else { reject(new Error('leeg')); } }, 'image/jpeg', 0.85);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('onleesbaar')); };
      img.src = url;
    });
  }

  /* ---- formulier ---- */
  function open(s) {
    editing = s || null; msg('sp-form-msg');
    $('sp-form').reset();
    $('sp-title').textContent = s ? 'Special bewerken' : 'Nieuwe special';
    if (s) {
      $('sp-name').value = s.name; $('sp-duration').value = s.duration_min; $('sp-price').value = +s.price_eur;
      $('sp-desc').value = s.description || ''; $('sp-inc').value = s.includes.join('\n');
      $('sp-from').value = s.valid_from || ''; $('sp-to').value = s.valid_to || ''; $('sp-active').checked = s.is_active;
      $('sp-name-en').value = s.name_en || ''; $('sp-desc-en').value = s.description_en || ''; $('sp-inc-en').value = s.includes_en.join('\n');
    }
    markPhoto(s && s.image_url);
    $('sp-dialog').showModal();
  }
  $('sp-new').addEventListener('click', function () { open(null); });
  $('sp-dialog').addEventListener('close', function () { preview(null); });

  function read() {
    var name = $('sp-name').value.trim(), dur = Number($('sp-duration').value), price = $('sp-price').value === '' ? NaN : Number($('sp-price').value);
    var from = $('sp-from').value || null, to = $('sp-to').value || null, inc = lines('sp-inc'), incEn = lines('sp-inc-en');
    if (name.length < 2) { return ['Vul een naam in (minstens 2 tekens).', 'sp-name']; }
    if (!Number.isInteger(dur) || dur < 15 || dur > 240) { return ['Vul de duur in minuten in, van 15 tot 240.', 'sp-duration']; }
    if (!isFinite(price) || price < 0 || price > 2000) { return ['Vul een prijs in (0 = gratis).', 'sp-price']; }
    if (from && to && to < from) { return ['De einddatum mag niet vóór de startdatum liggen.', 'sp-to']; }
    if (inc.length > 10) { return ['Zet maximaal 10 dingen bij “Inbegrepen”.', 'sp-inc']; }
    if (incEn.length > 10) { return ['Zet maximaal 10 dingen bij “Inbegrepen” in het Engels.', 'sp-inc-en']; }
    return { name: name, duration_min: dur, price_eur: price, description: $('sp-desc').value.trim() || null, includes: inc,
      valid_from: from, valid_to: to, is_active: $('sp-active').checked,
      name_en: $('sp-name-en').value.trim() || null, description_en: $('sp-desc-en').value.trim() || null, includes_en: incEn };
  }

  $('sp-form').addEventListener('submit', async function (e) {
    e.preventDefault(); msg('sp-form-msg');
    var data = read(), file = $('sp-file').files[0], old = editing, uploaded = null, btn = $('sp-submit');
    if (Array.isArray(data)) { msg('sp-form-msg', data[0]); $(data[1]).focus(); return; }
    btn.disabled = true;
    try {
      data.image_url = $('sp-form').dataset.photo || null;
      if (file) {
        var small;
        try { small = await shrink(file); } catch (x) { msg('sp-form-msg', 'Deze foto kan niet gelezen worden. Kies een JPG- of PNG-foto.'); return; }
        var path = (window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Date.now())) + '.jpg';
        var up = await db().storage.from(BUCKET).upload(path, small, { contentType: 'image/jpeg', cacheControl: '31536000' });
        if (up.error) { msg('sp-form-msg', 'De foto uploaden is niet gelukt: ' + up.error.message); return; }
        uploaded = data.image_url = db().storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
      }
      if (!old) { data.sort_order = list.reduce(function (m, s) { return Math.max(m, s.sort_order); }, 0) + 1; }
      var r = old ? await db().from('season_specials').update(data).eq('id', old.id) : await db().from('season_specials').insert(data);
      if (r.error) { if (uploaded) { dropPhoto(uploaded); } msg('sp-form-msg', explain(r.error)); return; }
      if (old && old.image_url !== data.image_url) { dropPhoto(old.image_url); }
      $('sp-dialog').close();
      load();
    } finally { btn.disabled = false; }
  });

  window.ELUNEYA_ADMIN_SPECIALS = { load: load };
})();
