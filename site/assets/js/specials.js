/* =============================================================================
   Eluneya — season specials op de website
   Aida beheert ze in admin.html → tabblad Season specials (tabel season_specials; de
   database geeft bezoekers enkel de specials die vandaag lopen). Dit script:
     * voegt ze toe aan ELUNEYA_DATA.services (agenda en promoties kennen ze dan ook)
     * vult de sectie op de behandelingenpagina en de kaart op de homepagina,
       of verbergt die als er geen specials zijn.
   window.ELUNEYA_SPECIALS() → Promise met de lijst, of null als laden niet lukte.
   ========================================================================== */
(function () {
  'use strict';

  var CFG = window.ELUNEYA_CONFIG || {};
  var DATA = window.ELUNEYA_DATA;
  var EN = /^en/i.test(document.documentElement.lang || '');
  var script = document.currentScript;
  var BASE = script && script.src ? script.src.replace(/assets\/js\/specials\.js.*$/, '') : '';
  var COLS = 'slug,name,name_en,description,description_en,includes,includes_en,duration_min,price_eur,image_url,valid_from,valid_to';
  var pending = null;
  function t(nl, en) { return EN ? en : nl; }
  function node(tag, cls, text) { var e = document.createElement(tag); if (cls) { e.className = cls; } if (text != null) { e.textContent = text; } return e; }
  function price(p) { return p === 0 ? t('Gratis', 'Free') : '€ ' + p.toFixed(2).replace('.', ','); }
  function duration(m) { if (m < 60) { return m + ' min'; } var h = Math.floor(m / 60), r = m % 60; return h + t('u', 'h') + (r ? (r < 10 ? '0' : '') + r : ''); }

  function load() {
    if (!DATA || !/^https:\/\/[^\s]+$/.test(CFG.supabaseUrl || '') || !CFG.supabaseKey) { return Promise.resolve(null); }
    var headers = { apikey: CFG.supabaseKey, Accept: 'application/json' };
    if (/^eyJ/.test(CFG.supabaseKey)) { headers.Authorization = 'Bearer ' + CFG.supabaseKey; }
    var ctrl = new AbortController(), timer = window.setTimeout(function () { ctrl.abort(); }, 8000);
    return fetch(CFG.supabaseUrl.replace(/\/+$/, '') + '/rest/v1/season_specials?select=' + COLS + '&order=sort_order.asc,created_at.asc',
      { headers: headers, signal: ctrl.signal })
      .then(function (res) { if (!res.ok) { throw new Error('HTTP ' + res.status); } return res.json(); })
      .then(function (rows) {
        rows.forEach(function (s) {
          DATA.services.push({ slug: s.slug, name: s.name, nameEn: s.name_en || s.name, category: 'Season specials', categoryEn: 'Season specials',
            duration: s.duration_min, price: +s.price_eur, showDuration: true, special: true, from: s.valid_from, until: s.valid_to });
        });
        return rows;
      })
      .catch(function () { return null; })
      .finally(function () { window.clearTimeout(timer); });
  }
  window.ELUNEYA_SPECIALS = function () { return pending || (pending = load()); };

  /* ---------- weergave ---------- */
  function photo(url) {
    var img = node('img'), site = /^site:([a-z-]+)$/.exec(url || '');
    img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
    if (site) {
      var src = BASE + 'assets/img/' + site[1];
      img.sizes = '(min-width: 900px) 33vw, 100vw';
      img.srcset = src + '-sm.webp 640w, ' + src + '-lg.webp 800w';
      img.src = src + '-lg.webp';
    } else if (/^https:\/\//.test(url || '')) { img.src = url; } else { return null; }
    return img;
  }

  function untilText(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.valid_to || '');
    return m ? t('Tot en met ', 'Until ') + new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString(t('nl-BE', 'en-GB'), { day: 'numeric', month: 'long' }) : '';
  }

  function card(s, i) {
    var name = (EN && s.name_en) || s.name, desc = (EN && s.description_en) || s.description;
    var includes = EN && s.includes_en.length ? s.includes_en : s.includes, pic = photo(s.image_url);
    var a = node('article', 'ritual');
    if (pic) { var media = node('div', 'media'); media.append(pic); a.append(media); }
    a.append(node('p', 'num', t('Ritueel ', 'Ritual ') + (i + 1)), node('h3', null, name));
    var meta = node('p', 'ritual-meta');
    meta.append(node('span', 'price', price(+s.price_eur)), node('span', null, duration(s.duration_min)));
    a.append(meta);
    var until = untilText(s);
    if (until) { a.append(node('p', 'ritual-until', until)); }
    a.append(node('p', 'desc', desc || ''));
    if (includes.length) {
      var ul = node('ul', 'includes'); ul.setAttribute('aria-label', t('Inbegrepen', 'Included'));
      includes.forEach(function (x) { ul.append(node('li', null, x)); });
      a.append(ul);
    }
    var book = node('a', 'btn btn-outline', t('Boek ', 'Book ') + name);
    book.href = BASE + (EN ? 'en/' : '') + 'afspraak.html?behandeling=' + encodeURIComponent(s.slug);
    a.append(book);
    return a;
  }

  var section = document.getElementById('season-specials');
  var home = document.querySelector('[data-specials-card]');
  if (!section && !home) { return; }
  window.ELUNEYA_SPECIALS().then(function (list) {
    var any = list && list.length > 0;
    if (section && any) {
      var grid = section.querySelector('.ritual-grid');
      grid.replaceChildren.apply(grid, list.map(card));
      section.hidden = false;
      document.querySelectorAll('[data-specials-link]').forEach(function (a) { a.hidden = false; });
      if (window.location.hash === '#season-specials') { section.scrollIntoView({ behavior: 'instant' }); }   // de sectie was nog leeg toen de pagina opende
    }
    if (home && any) {
      home.querySelector('[data-specials-from]').textContent = t('vanaf € ', 'from € ') +
        String(Math.min.apply(null, list.map(function (s) { return +s.price_eur; }))).replace('.', ',');
    }
    if (home && list && !any) {                    // echt geen specials: drie kaarten naast elkaar
      home.parentNode.classList.add('is-three');
      home.remove();
    }
  });
})();
