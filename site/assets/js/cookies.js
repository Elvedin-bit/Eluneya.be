/* =============================================================================
   Eluneya — cookiemelding
   De site gebruikt geen tracking, advertentiecookies of analyse. Ze onthoudt enkel functionele
   dingen op het toestel zelf (pop-up al gezien, beweging uitgezet, winkelmand). Daarvoor is geen
   toestemming nodig, dus dit is een melding die je wegklikt en geen keuze.
   Komt er ooit analyse of marketing bij, dan moet dit een echte toestemmingsvraag worden.
   ========================================================================== */
(function () {
  'use strict';
  var KEY = 'eluneya:cookiemelding';
  var MAX = 180 * 86400000;   // hoogstens 6 maanden, zoals de Gegevensbeschermingsautoriteit aanraadt
  try { if (Date.now() - (+window.localStorage.getItem(KEY) || 0) < MAX) { return; } } catch (e) { /* opslag geblokkeerd: melding gewoon tonen */ }

  var EN = /^en/i.test(document.documentElement.lang || '');
  var script = document.currentScript;
  var BASE = script && script.src ? script.src.replace(/assets\/js\/cookies\.js.*$/, '') : '';
  function t(nl, en) { return EN ? en : nl; }

  var bar = document.createElement('section'), text = document.createElement('p');
  var link = document.createElement('a'), ok = document.createElement('button');
  bar.className = 'cookie-bar';
  bar.setAttribute('aria-label', t('Cookiemelding', 'Cookie notice'));
  text.textContent = t('Deze website gebruikt geen tracking- of advertentiecookies. We onthouden enkel wat nodig is om de site goed te laten werken. ',
    'This website does not use tracking or advertising cookies. We only remember what is needed for the site to work properly. ');
  link.className = 'text-link';
  link.href = BASE + (EN ? 'en/' : '') + 'privacy.html#cookies';
  link.textContent = t('Meer lezen', 'Read more');
  text.append(link);
  ok.type = 'button'; ok.className = 'btn btn-light btn-sm'; ok.textContent = t('Begrepen', 'Got it');
  ok.addEventListener('click', function () {
    try { window.localStorage.setItem(KEY, String(Date.now())); } catch (e) { /* dan komt ze volgende keer terug */ }
    bar.remove();
    document.dispatchEvent(new Event('eluneya:cookies-gelezen'));   // promotions.js wacht hierop met de pop-up
  });
  bar.append(text, ok);
  document.body.append(bar);
})();
