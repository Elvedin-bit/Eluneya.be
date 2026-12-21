// Integratietest voor de afspraak-mails (supabase/mails.sql + supabase/functions/booking-mails).
// Draait volledig lokaal op wegwerpgegevens: echte PostgreSQL 17 + de echte Edge Function (Deno) + een kleine REST-nabootsing
// + een nep-Resend die de mails enkel bijhoudt. pg_net, pg_cron en de vault worden nagebootst (die bestaan enkel bij Supabase).
//   cd test/e2e && node check_mails.mjs
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { supabaseBootstrapSql } from './bootstrap.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const PG_PORT = 54339, REST_PORT = 3011, RESEND_PORT = 3012, FN_PORT = 3013;
let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FOUT ') + m); if (!c) fails++; };

// ---------------------------------------------------------------- database
const dir = resolve(here, '.data-mails');
rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
const pgServer = new EmbeddedPostgres({ databaseDir: resolve(dir, 'pg'), user: 'postgres', password: 'postgres', port: PG_PORT, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
await pgServer.initialise(); await pgServer.start(); await pgServer.createDatabase('mails_test');
const db = new pg.Client({ host: '127.0.0.1', port: PG_PORT, user: 'postgres', password: 'postgres', database: 'mails_test' });
await db.connect();
const q = async (sql, params) => (await db.query(sql, params)).rows;

let rest, fn, resend;
async function cleanup() {
  for (const p of [rest, fn]) { try { p?.kill(); } catch { /* */ } }
  resend?.close();
  await db.end().catch(() => {}); await pgServer.stop().catch(() => {});
}

try {
  await db.query(supabaseBootstrapSql({ adminId: '11111111-1111-1111-1111-111111111111', userId: '22222222-2222-2222-2222-222222222222' }));
  for (const f of ['supabase/schema.sql', 'supabase/specials.sql', 'supabase/reclame.sql', 'supabase/klanten.sql', 'supabase/shop.sql', 'supabase/kassa.sql', 'supabase/beveiliging.sql']) await db.query(readFileSync(resolve(repo, f), 'utf8'));
  // Nabootsing van pg_net, pg_cron en vault
  await db.query(`
    create schema net; create table net._calls (id serial, url text, body jsonb, headers jsonb);
    create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint language sql
      as $$ insert into net._calls (url, body, headers) values (url, body, headers) returning id::bigint $$;
    create schema cron; create table cron.job (jobid bigserial, jobname text, schedule text, command text);
    create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job (jobname, schedule, command) values (n, s, c) returning jobid $$;
    create function cron.unschedule(id bigint) returns boolean language sql as $$ delete from cron.job where jobid = id returning true $$;
    create schema vault; create table vault.secrets (name text unique, secret text);
    create view vault.decrypted_secrets as select name, secret as decrypted_secret from vault.secrets;
    create function vault.create_secret(s text, n text) returns void language sql as $$ insert into vault.secrets values (n, s) $$;`);
  const mailsSql = readFileSync(resolve(repo, 'supabase/mails.sql'), 'utf8').replace(/^create extension[^\n]*$/gm, '');
  await db.query(mailsSql);
  await db.query(mailsSql);   // tweede keer: idempotent
  console.log('mails.sql tweemaal uitgevoerd');
  ok((await q(`select count(*)::int n from cron.job where jobname = 'eluneya-herinneringen'`))[0].n === 1, 'precies één dagelijkse taak ingepland');

  // ---------------------------------------------------------------- REST-laag
  // PostgREST mag op deze pc niet starten; deze kleine nabootsing ondersteunt precies wat de functie gebruikt
  // (GET/PATCH op bookings met eq./is.null/not.is.null-filters en select=…) en voert het uit met volle rechten (zoals service_role).
  pg.types.setTypeParser(1082, (v) => v);   // datums als tekst, zoals PostgREST
  const serviceKey = 'service-key';
  const restProxy = http.createServer((req, res) => {
    let body = ''; req.on('data', (d) => (body += d)); req.on('end', async () => {
      try {
        const u = new URL(req.url, 'http://x');
        if (u.pathname === '/rest/v1/rpc/_mail_secret_ok' && req.headers.authorization === 'Bearer ' + serviceKey) {
          await db.query('begin; set local role service_role');
          const r = await db.query('select public._mail_secret_ok($1) ok', [JSON.parse(body).p]).finally(() => db.query('commit'));
          res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(r.rows[0].ok));
        }
        if (u.pathname !== '/rest/v1/bookings' || req.headers.authorization !== 'Bearer ' + serviceKey) { res.writeHead(401); return res.end(); }
        const where = [], vals = [];
        let select = '*';
        for (const [k, v] of u.searchParams) {
          if (k === 'select') { if (!/^[a-z_,]+$/.test(v)) throw new Error('select'); select = v; continue; }
          if (!/^[a-z_]+$/.test(k)) throw new Error('kolom');
          if (v === 'is.null') where.push(`${k} is null`);
          else if (v === 'is.true') where.push(`${k} is true`);
          else if (v === 'not.is.null') where.push(`${k} is not null`);
          else if (v.startsWith('eq.')) { vals.push(v.slice(3)); where.push(`${k}::text = $${vals.length}`); }
          else throw new Error('filter ' + v);
        }
        const w = where.length ? ' where ' + where.join(' and ') : '';
        let rows;
        if (req.method === 'GET') rows = (await db.query(`select ${select} from public.bookings${w}`, vals)).rows;
        else if (req.method === 'PATCH') {
          const sets = [];
          for (const [k, v] of Object.entries(JSON.parse(body))) { if (!/^[a-z_]+$/.test(k)) throw new Error('kolom'); vals.push(v); sets.push(`${k} = $${vals.length}`); }
          rows = (await db.query(`update public.bookings set ${sets.join(', ')}${w} returning ${select}`, vals)).rows;
        } else { res.writeHead(405); return res.end(); }
        res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(rows));
      } catch (e) { res.writeHead(400); res.end(String(e.message)); }
    });
  });
  await new Promise((r) => restProxy.listen(REST_PORT, '127.0.0.1', r));
  const SUPA = `http://127.0.0.1:${REST_PORT}`;

  // ---------------------------------------------------------------- nep-Resend
  const mails = []; let resendFails = false;
  resend = http.createServer((req, res) => {
    let body = ''; req.on('data', (d) => (body += d)); req.on('end', () => {
      if (resendFails) { res.writeHead(500); return res.end('kapot'); }
      mails.push({ auth: req.headers.authorization, ...JSON.parse(body) }); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"id":"x"}');
    });
  });
  await new Promise((r) => resend.listen(RESEND_PORT, '127.0.0.1', r));

  // ---------------------------------------------------------------- de echte Edge Function
  const MAIL_SECRET = (await q(`select decrypted_secret s from vault.decrypted_secrets where name = 'mail_secret'`))[0].s;
  ok(/^[0-9a-f]{64}$/.test(MAIL_SECRET), 'script maakt zelf een lang geheim in de vault');
  let fnLog = '';
  const runner = resolve(dir, 'serve.ts');
  const fnFile = resolve(repo, 'supabase/functions/booking-mails/index.ts').replace(/\\/g, '/');
  (await import('node:fs')).writeFileSync(runner, `import { handle } from "file:///${fnFile}";\nDeno.serve({ port: ${FN_PORT}, hostname: "127.0.0.1" }, handle);\n`);
  const startFn = async (extra) => {
  fn = spawn('deno', ['run', '--allow-net', '--allow-env', runner], { env: { ...process.env, SUPABASE_URL: SUPA, SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    RESEND_API_KEY: 're_test', RESEND_API_URL: `http://127.0.0.1:${RESEND_PORT}`, NOTIFY_TO: 'aida@test.invalid', ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  fn.stdout.on('data', (d) => (fnLog += d)); fn.stderr.on('data', (d) => (fnLog += d));
  for (let i = 0; i < 120 && !(await fetch(`http://127.0.0.1:${FN_PORT}/`).then(() => true).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 250));
  };
  await startFn({});   // eerst zoals nu: nog geen eigen domein
  const call = (payload, sec = MAIL_SECRET) => fetch(`http://127.0.0.1:${FN_PORT}/`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-mail-secret': sec }, body: JSON.stringify(payload) });

  // Aanroep zoals een bezoeker via de website (rol anon), rechtstreeks in de database.
  async function rpc(fnName, body) {
    const keys = Object.keys(body);
    try {
      await db.query('begin'); await db.query('set local role anon');
      const r = await db.query(`select public.${fnName}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as res`,
        keys.map((k) => (typeof body[k] === 'object' ? JSON.stringify(body[k]) : body[k])));
      await db.query('commit');
      return { status: 200, body: r.rows[0].res };
    } catch (e) { await db.query('rollback'); return { status: 400, body: { message: e.message } }; }
  }

  // Een geldig moment: eerste openingsdag minstens 2 dagen vooruit, bij opening.
  const hours = await q(`select dow, to_char(opens, 'HH24:MI') opens from public.opening_hours`);
  const slot = (() => { for (let i = 2; i < 14; i++) { const d = new Date(Date.now() + i * 86400000); const h = hours.find((x) => x.dow === d.getDay()); if (h) return { date: d.toISOString().slice(0, 10), start: h.opens }; } })();
  const book = (extra) => rpc('book_appointment', { p_service: 'mind-control', p_date: slot.date, p_start: slot.start, p_name: 'Test Klant', p_email: 'klant@test.invalid', ...extra });

  console.log('\nBevestiging');
  let r = await book({ p_notes: 'zonder vault' });
  ok(r.status === 200, `boeken werkt zonder ingestelde mail (${r.status})`);
  ok((await q('select count(*)::int n from net._calls'))[0].n === 0, 'zonder vault-geheimen: geen oproep');
  await q(`delete from public.bookings`);
  await q(`insert into vault.decrypted_secrets values ('mail_function_url', 'https://x.supabase.co/functions/v1/booking-mails')`);

  console.log('\nMelding aan Aida, nog zonder eigen domein');
  let nu = await book({ p_notes: 'last van mijn rug <b>', p_phone: '0470 11 22 33' });
  const nuCall = (await q('select body from net._calls'))[0];
  ok(nu.status === 200 && nuCall?.body.id === nu.body.id, 'online boeking roept de functie aan');
  resendFails = true;
  let m = await call(nuCall.body).then((x) => x.json());
  ok(m.failed === 1 && (await q('select notify_sent_at n from public.bookings'))[0].n === null, 'Resend stuk: boeking blijft, melding kan opnieuw');
  resendFails = false;
  m = await call(nuCall.body).then((x) => x.json());
  ok(m.sent === 1 && mails.length === 1 && mails[0].to[0] === 'aida@test.invalid' && mails[0].from === 'Eluneya <onboarding@resend.dev>', `enkel Aida krijgt een mail: "${mails[0]?.subject}"`);
  ok(!/mijn rug|0470|klant@test/.test(JSON.stringify(mails[0])) && mails[0].html.includes('opmerking') && mails[0].html.includes('https://eluneya-be.netlify.app/admin.html'), 'geen telefoon, e-mail of opmerking in de mail, wel de link naar de agenda');
  (await import('node:fs')).writeFileSync(resolve(repo, 'voorbeeld/melding-aida.html'), mails[0].html);
  await call(nuCall.body); ok(mails.length === 1, 'tweede oproep: geen dubbele melding');
  await db.query(`update public.bookings set booking_date = (now() at time zone 'Europe/Brussels')::date + 1`);
  m = await call({ type: 'reminders' }).then((x) => x.json());
  ok(m.sent === 0 && mails.length === 1, 'geen herinneringen naar klanten zonder eigen domein');
  await q('delete from public.bookings'); await q('delete from net._calls'); mails.length = 0;
  const stopped = new Promise((r) => fn.once('exit', r)); fn.kill(); await stopped;
  await startFn({ MAIL_FROM: 'Eluneya <afspraken@eluneya.be>' });
  console.log('\nBevestiging, met eigen domein');

  r = await book({ p_notes: '[Engelstalig] graag rustig' });
  ok(r.status === 200, 'Engelse boeking via de website');
  const bk = (await q(`select id, lang from public.bookings where id = $1`, [r.body.id]))[0];
  ok(bk?.lang === 'en', `taal herkend uit de opmerking (${bk?.lang})`);
  const calls = await q('select body, headers from net._calls');
  ok(calls.length === 1 && calls[0].body.type === 'confirm' && calls[0].body.id === r.body.id && calls[0].headers['x-mail-secret'] === MAIL_SECRET, 'trigger roept de functie aan met id en geheim');

  ok((await call(calls[0].body, 'fout')).status === 401 && (await call(calls[0].body, 'a'.repeat(64))).status === 401, 'verkeerd geheim → 401');
  let res = await call(calls[0].body).then((x) => x.json());
  ok(res.sent === 2, `bevestiging + melding verstuurd (${JSON.stringify(res)})`);
  const toClient = mails.find((m) => m.to[0] === 'klant@test.invalid'), toAida = mails.find((m) => m.to[0] === 'aida@test.invalid');
  ok(/^Your appointment at Eluneya on /.test(toClient?.subject || ''), `klant krijgt Engelse mail: "${toClient?.subject}"`);
  ok(toClient?.html.includes('Mind control') && toClient?.html.includes('Jan Breydelstraat 1') && toClient?.from === 'Eluneya <afspraken@eluneya.be>', 'mail bevat behandeling, adres en afzender');
  ok(/^Nieuwe afspraak: Test Klant, /.test(toAida?.subject || '') && toAida?.html.includes('Engels'), `Aida krijgt Nederlandse melding: "${toAida?.subject}"`);
  ok(toClient?.auth === 'Bearer re_test', 'Resend-sleutel meegestuurd');
  res = await call(calls[0].body).then((x) => x.json());
  ok(res.sent === 0 && mails.length === 2, 'tweede oproep: niets dubbel verstuurd');

  await q(`insert into public.admins (user_id) values ('11111111-1111-1111-1111-111111111111')`);
  // Vanaf hier voegt Aida zelf afspraken toe (admin).
  await q(`set request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}'`);
  await q(`insert into public.bookings (service_slug, service_name, price_eur, booking_date, start_time, end_time, blocked_until, client_name, client_email)
           values ('mind-control', 'Mind control', 40, $1::date + 1, '10:00', '10:30', '10:45', 'Zonder mail', null)`, [slot.date]);
  ok((await q('select count(*)::int n from net._calls'))[0].n === 1, 'afspraak van Aida zelf zonder e-mailadres: geen oproep');

  console.log('\nHerinnering');
  const tomorrow = (() => { const t = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels' }).format(new Date()); const [y, m, d] = t.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10); })();
  const ins = (name, email, status = 'bevestigd', start = '18:30') => q(`insert into public.bookings (service_slug, service_name, price_eur, booking_date, start_time, end_time, blocked_until, client_name, client_email, status)
      values ('melt-away', 'Melt Away', 55, $1, $2::time, $2::time + interval '60 minutes', $2::time + interval '75 minutes', $3, $4, $5) returning id`, [tomorrow, start, name, email, status]);
  await ins('Morgen NL', 'morgen@test.invalid');
  await ins('Geannuleerd', 'weg@test.invalid', 'geannuleerd', '19:30');
  await ins('Geen mail', null, 'bevestigd', '20:00');
  mails.length = 0;
  res = await call({ type: 'reminders' }).then((x) => x.json());
  ok(res.day === tomorrow && res.sent === 1, `één herinnering voor morgen (${JSON.stringify(res)})`);
  ok(/^Herinnering: morgen om 18:30 bij Eluneya$/.test(mails[0]?.subject || '') && mails[0]?.to[0] === 'morgen@test.invalid', `Nederlandse herinnering: "${mails[0]?.subject}"`);
  res = await call({ type: 'reminders' }).then((x) => x.json());
  ok(res.sent === 0, 'tweede ronde: geen dubbele herinnering');

  await ins('Resend faalt', 'faal@test.invalid', 'bevestigd', '08:00');
  resendFails = true;
  res = await call({ type: 'reminders' }).then((x) => x.json());
  const left = (await q(`select reminder_sent_at from public.bookings where client_name = 'Resend faalt'`))[0];
  ok(res.failed === 1 && left.reminder_sent_at === null, 'mislukte mail: tijdstip teruggezet, volgende ronde probeert opnieuw');
  resendFails = false;
  res = await call({ type: 'reminders' }).then((x) => x.json());
  ok(res.sent === 1, 'volgende ronde lukt wel');

  console.log('\nRechten');
  const anonCall = await rpc('_mail_call', { payload: { type: 'reminders' } });
  ok((await rpc('_mail_secret_ok', { p: MAIL_SECRET })).status !== 200, 'bezoekers kunnen het geheim niet laten controleren');
  ok(anonCall.status !== 200, `bezoekers kunnen _mail_call niet aanroepen (${anonCall.status})`);

  restProxy.close();
  if (fails && fnLog) console.log('\nlog van de functie:\n' + fnLog);
} catch (e) {
  console.error(e); fails++;
} finally {
  await cleanup();
}
console.log(fails ? `\n${fails} fout(en)` : '\nAlle mailcontroles geslaagd');
process.exit(fails ? 1 : 0);
