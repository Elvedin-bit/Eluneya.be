/* Eluneya — goudstof op de achtergrond dat de muis of vinger volgt.
   Puur versiering: zonder JavaScript, of als de bezoeker minder beweging vraagt, blijft de gewone achtergrond staan. */
(function () {
  'use strict';
  var root = document.documentElement, stil = matchMedia('(prefers-reduced-motion: reduce)');
  var en = root.lang.slice(0, 2) === 'en', SLEUTEL = 'eluneya-stof-uit';
  var cv = document.createElement('canvas'), c = cv.getContext('2d');
  if (!c) return;
  cv.className = 'stof-canvas';
  cv.setAttribute('aria-hidden', 'true');
  document.body.prepend(cv);

  var W, H, P = [], raf = 0, last = 0, mx = null, my = 0, vx = 0, vy = 0, uit = false;
  try { uit = sessionStorage.getItem(SLEUTEL) === '1'; } catch (e) { /* opslag geblokkeerd */ }

  // één korrel, vooraf getekend
  var dot = document.createElement('canvas');
  dot.width = dot.height = 64;
  var x = dot.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  [[0, '255,240,215,1'], [.1, '248,215,170,.95'], [.2, '235,185,125,.32'], [.5, '220,165,105,.09'], [1, '220,165,105,0']]
    .forEach(function (s) { g.addColorStop(s[0], 'rgba(' + s[1] + ')'); });
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);

  function maat() {
    var k = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = cv.clientHeight || window.innerHeight;
    cv.width = W * k;
    cv.height = H * k;
    c.setTransform(k, 0, 0, k, 0, 0);
    var n = Math.round(420 * Math.min(1, Math.max(.38, W * H / 1296000)));
    P = [];
    while (P.length < n) P.push({ x: Math.random() * W, y: Math.random() * H, z: Math.random(), a: Math.random() * 6.283, s: .5 + Math.random(), vx: 0, vy: 0 });
  }

  function gloed(gx, gy, r, a) {
    var q = c.createRadialGradient(gx, gy, 0, gx, gy, r);
    q.addColorStop(0, 'rgba(170,112,66,' + a + ')');
    q.addColorStop(1, 'rgba(170,112,66,0)');
    c.globalAlpha = 1;
    c.fillStyle = q;
    c.fillRect(0, 0, W, H);
  }

  function beeld(now) {
    var dt = Math.max(.2, Math.min((now - last) / 16.7, 3)), t = now / 1000 + 30;
    last = now;
    c.globalCompositeOperation = 'source-over';
    c.clearRect(0, 0, W, H);
    c.globalCompositeOperation = 'lighter';
    if (mx === null) gloed(W * .3, H * .7, Math.max(W, H) * .5, .18); else gloed(mx, my, 260, .22);
    var rem = Math.pow(.965, dt);
    for (var i = 0; i < P.length; i++) {
      var p = P[i];
      if (mx !== null) {
        var dx = p.x - mx, dy = p.y - my, d = Math.sqrt(dx * dx + dy * dy) || 1;
        if (d < 210) {
          var f = (1 - d / 210) * dt, r = d < 60 ? .12 : -.02;   // dichtbij wegduwen, verder zacht aantrekken
          p.vx += (vx * .028 - dy / d * .075 + dx / d * r) * f;
          p.vy += (vy * .028 + dx / d * .075 + dy / d * r) * f;
        }
      }
      p.vx *= rem;
      p.vy *= rem;
      p.x += (p.vx + Math.sin(t * .3 + p.a) * .12) * dt;
      p.y += (p.vy - .06 - p.z * .14) * dt;
      if (p.y < -20) p.y = H + 20; else if (p.y > H + 20) p.y = -20;
      if (p.x < -20) p.x = W + 20; else if (p.x > W + 20) p.x = -20;
      var v = Math.min(1, Math.sqrt(p.vx * p.vx + p.vy * p.vy) * .5), m = 3 + p.z * p.z * 8 + v * 3;
      c.globalAlpha = Math.min(1, (.25 + .5 * p.z) * (.55 + .45 * Math.sin(t * p.s + p.a)) + v * .5);
      c.drawImage(dot, p.x - m, p.y - m, 2 * m, 2 * m);
    }
    vx *= Math.pow(.88, dt);
    vy *= Math.pow(.88, dt);
    raf = requestAnimationFrame(beeld);
  }

  function volg(nx, ny) {
    if (mx !== null) {
      vx += Math.max(-40, Math.min(40, nx - mx));
      vy += Math.max(-40, Math.min(40, ny - my));
    }
    mx = nx;
    my = ny;
  }
  function los() { mx = null; }
  window.addEventListener('pointermove', function (e) { if (e.pointerType !== 'touch') volg(e.clientX, e.clientY); }, { passive: true });
  root.addEventListener('pointerleave', los);
  window.addEventListener('touchstart', function (e) { mx = null; volg(e.touches[0].clientX, e.touches[0].clientY); }, { passive: true });
  window.addEventListener('touchmove', function (e) { volg(e.touches[0].clientX, e.touches[0].clientY); }, { passive: true });
  window.addEventListener('touchend', los, { passive: true });
  window.addEventListener('touchcancel', los, { passive: true });

  // op gsm verandert de hoogte bij het scrollen (adresbalk): dan niet opnieuw beginnen
  window.addEventListener('resize', function () {
    if (raf && (window.innerWidth !== W || Math.abs(window.innerHeight - H) > 140)) maat();
  });

  // knop in de footer om de beweging stil te zetten
  var knop = document.createElement('button');
  knop.type = 'button';
  knop.className = 'stof-knop';
  knop.addEventListener('click', function () {
    uit = !uit;
    try { sessionStorage.setItem(SLEUTEL, uit ? '1' : '0'); } catch (e) { /* opslag geblokkeerd */ }
    zet();
  });
  var nav = document.querySelector('.footer-bottom nav');
  if (nav) nav.append(knop);

  function zet() {
    var aan = !uit && !stil.matches;
    cancelAnimationFrame(raf);
    raf = 0;
    root.classList.toggle('stof', aan);
    knop.hidden = stil.matches;
    knop.textContent = aan ? (en ? 'Turn motion off' : 'Beweging uitzetten') : (en ? 'Turn motion on' : 'Beweging aanzetten');
    if (aan) { maat(); last = performance.now(); raf = requestAnimationFrame(beeld); }
  }
  stil.addEventListener('change', zet);
  zet();
})();
