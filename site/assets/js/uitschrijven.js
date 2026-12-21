/* =============================================================================
   Eluneya — uitschrijven voor reclamemails (uitschrijven.html#<persoonlijke code>)
   De code staat na het hekje en komt zo niet in serverlogboeken. Uitschrijven gebeurt pas na een klik:
   mailprogramma's openen links soms vanzelf om ze te controleren.
   ========================================================================== */
(function () {
  'use strict';
  var CFG = window.ELUNEYA_CONFIG || {};
  var EN = /^en/i.test(document.documentElement.lang || '');
  var text = document.getElementById('stop-text'), btn = document.getElementById('stop-btn');
  var code = window.location.hash.slice(1);
  function t(nl, en) { return EN ? en : nl; }
  function say(s) { text.textContent = s; btn.hidden = true; }

  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(code) || !CFG.supabaseUrl) {
    say(t('Deze link is niet volledig. Klik op de link in je mail, of stuur me een bericht, dan schrijf ik je uit.',
      'This link is incomplete. Click the link in your email, or send me a message and I will unsubscribe you.'));
    return;
  }
  btn.hidden = false;
  btn.addEventListener('click', function () {
    btn.disabled = true;
    var headers = { 'Content-Type': 'application/json', apikey: CFG.supabaseKey };
    if (/^eyJ/.test(CFG.supabaseKey)) { headers.Authorization = 'Bearer ' + CFG.supabaseKey; }
    fetch(CFG.supabaseUrl.replace(/\/+$/, '') + '/rest/v1/rpc/stop_mail', { method: 'POST', headers: headers, body: JSON.stringify({ p_code: code }) })
      .then(function (r) { if (!r.ok) { throw new Error('HTTP ' + r.status); } })
      .then(function () {
        say(t('Je bent uitgeschreven. Je krijgt geen mails met promoties meer. Berichten over je eigen afspraken blijven wel komen.',
          'You are unsubscribed. You will no longer receive promotional emails. Messages about your own appointments will still arrive.'));
      })
      .catch(function () {
        btn.disabled = false;
        text.textContent = t('Dat lukte niet. Probeer het opnieuw, of stuur me een bericht, dan schrijf ik je uit.',
          'That did not work. Please try again, or send me a message and I will unsubscribe you.');
      });
  });
})();
