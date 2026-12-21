// Test van supabase/reclame.sql en supabase/klanten.sql op een lokale wegwerp-PostgreSQL. Raakt NOOIT een echte Supabase.
//   node check_reclame_sql.mjs
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { supabaseBootstrapSql } from './bootstrap.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const sql = (f) => readFileSync(resolve(repo, 'supabase', f), 'utf8');
const ADMIN = '11111111-1111-1111-1111-111111111111', USER = '22222222-2222-2222-2222-222222222222', PORT = 54341;
const dir = mkdtempSync(join(tmpdir(), 'eluneya-reclame-'));
const server = new EmbeddedPostgres({ databaseDir: join(dir, 'pg'), user: 'postgres', password: 'postgres', port: PORT, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
let fails = 0, db;
const check = (n, c, info = '') => { console.log((c ? '  ok   ' : '  FOUT ') + n + (c ? '' : `  [${JSON.stringify(info)}]`)); if (!c) fails++; };
async function run(q, role = null, uid = '', args = []) {
  try {
    await db.query('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
    if (role) await db.query(`set role ${role}`);
    const r = await db.query(q, args);
    return { rows: r.rows, n: r.rowCount };
  } catch (e) { return { err: e.message, rows: [] }; } finally { await db.query('reset role'); }
}
const anon = (q, a) => run(q, 'anon', '', a), admin = (q, a) => run(q, 'authenticated', ADMIN, a), user = (q, a) => run(q, 'authenticated', USER, a);

try {
  await server.initialise(); await server.start(); await server.createDatabase('t');
  db = new pg.Client({ host: '127.0.0.1', port: PORT, user: 'postgres', password: 'postgres', database: 't' });
  await db.connect();
  await db.query(supabaseBootstrapSql({ adminId: ADMIN, userId: USER }));
  for (const f of ['schema.sql', 'specials.sql', 'reclame.sql', 'reclame.sql', 'klanten.sql', 'klanten.sql', 'kassa.sql']) await db.query(sql(f));   // reclame.sql twee keer: herhaalbaar
  await db.query(`insert into public.admins (user_id) values ('${ADMIN}')`);
  const book = async (day, mail) => (await run(`insert into bookings (service_slug,service_name,price_eur,booking_date,start_time,end_time,blocked_until,client_name,client_email)
    values ('mind-control','Mind Control',40,current_date + $1::int,'10:00','11:00','11:15','Test Klant',$2) returning id`, null, '', [day, mail])).rows[0].id;
  const give = (id, lang = 'nl') => anon('select give_mail_consent($1,$2) ok', [id, lang]);
  const all = async () => (await run('select * from mail_consents order by email')).rows;

  const a = await book(5, 'Klant@Test.invalid');
  check('boeken alleen schrijft niemand in', (await all()).length === 0);
  check('vinkje na boeking wordt bewaard', (await give(a)).rows[0]?.ok === true);
  let l = await all();
  check('adres klein geschreven, met tekst en tijdstip', l.length === 1 && l[0].email === 'klant@test.invalid' && /^Ja, ik wil/.test(l[0].consent_text) && l[0].given_at, l);
  check('onbekende boeking schrijft niemand in', (await give('33333333-3333-3333-3333-333333333333')).rows[0]?.ok === false);
  const old = await book(6, 'oud@test.invalid');
  await run(`update bookings set created_at = now() - interval '1 hour' where id = '${old}'`);
  check('oude boeking kan niet meer inschrijven', (await give(old)).rows[0]?.ok === false && (await all()).length === 1);

  for (const [who, f] of [['bezoeker', anon], ['gewone gebruiker', user]]) {
    const r = await f('select * from mail_consents'); check(`${who} leest niets`, r.rows.length === 0, r);
    const d = await f('delete from mail_consents'); check(`${who} verwijdert niets`, !d.n, d);
    const u = await f('update mail_consents set withdrawn_at = now()'); check(`${who} wijzigt niets`, !u.n, u);
    check(`${who} voegt niets toe`, !!(await f(`insert into mail_consents values ('x@y.zz','X','nl','x')`)).err);
  }
  check('admin leest de lijst', (await admin('select * from mail_consents')).rows.length === 1);
  check('admin kan het bewijs niet aanpassen', !!(await admin(`update mail_consents set given_at = now()`)).err);
  check('admin schrijft uit', (await admin('update mail_consents set withdrawn_at = now()')).n === 1);
  check('boeken zonder vinkje schrijft niet opnieuw in', !!(await book(7, 'klant@test.invalid')) && (await all())[0].withdrawn_at !== null);
  await give(await book(8, 'klant@test.invalid'), 'en'); l = await all();
  check('opnieuw aanvinken schrijft weer in, in het Engels', l.length === 1 && l[0].withdrawn_at === null && l[0].lang === 'en' && /^Yes/.test(l[0].consent_text), l);
  const code = l[0].stop_code;
  check('uitschrijflink met verkeerde code doet niets', !(await anon(`select stop_mail(gen_random_uuid())`)).err && (await all())[0].withdrawn_at === null);
  check('uitschrijflink schrijft uit', !(await anon('select stop_mail($1)', [code])).err && (await all())[0].withdrawn_at !== null);
  check('admin verwijdert', (await admin('delete from mail_consents')).n === 1 && (await all()).length === 0);

  // Klantenoverzicht en wissen, met de tabel van de vorige website erbij.
  await run('delete from bookings');
  await run(`create table appointments (id uuid primary key default gen_random_uuid(), service_name text not null, appointment_date date not null, appointment_time time not null, client_name text not null, client_email text not null, client_phone text, status text not null default 'confirmed')`);
  const add = (day, name, mail, tel) => run(`insert into bookings (service_slug,service_name,price_eur,booking_date,start_time,end_time,blocked_until,client_name,client_email,client_phone,notes)
    values ('mind-control','Mind Control',40,current_date + $1::int,'10:00','11:00','11:15',$2,$3,$4,'geheim')`, null, '', [day, name, mail, tel]);
  await add(-1200, 'Oude Klant', 'Oud@test.invalid', '0470 11 22 33'); await add(-10, 'Vaste Klant', 'vast@test.invalid', null); await add(5, 'Vaste Klant', 'VAST@test.invalid', null);
  await add(-20, 'Bel Klant', null, '0499 00 00 00');
  await run(`insert into appointments (service_name,appointment_date,appointment_time,client_name,client_email) values ('X', current_date - 1300, '10:00', 'Oude Klant', 'oud@test.invalid')`);
  await run(`insert into mail_consents (email,client_name,lang,consent_text) values ('oud@test.invalid','Oude Klant','nl','x')`);
  const list = async () => (await admin('select client_list() l')).rows[0].l;
  let k = await list(); const by = (n) => k.find((c) => c.name === n);
  check('drie klanten, oude en nieuwe tabel samen', k.length === 3 && by('Oude Klant')?.visits === 2, k);
  check('enkel wie langer dan 3 jaar niet kwam is te wissen', k.filter((c) => c.expired).map((c) => c.name).join() === 'Oude Klant', k);
  check('geplande afspraak herkend', by('Vaste Klant')?.upcoming === true && by('Vaste Klant').visits === 1 && !by('Bel Klant').upcoming, k);
  for (const [who, f] of [['bezoeker', anon], ['gewone gebruiker', user]])
    check(`${who} kan klanten niet zien of wissen`, !!(await f('select client_list()')).err && !!(await f(`select erase_client('oud@test.invalid')`)).err);
  check('klant met geplande afspraak wordt niet gewist', /nog_afspraak/.test((await admin(`select erase_client('vast@test.invalid')`)).err));
  check('leeg of onbekend wist niets', /onbekende_klant/.test((await admin(`select erase_client('')`)).err) && /onbekende_klant/.test((await admin(`select erase_client('x@y.zz')`)).err));
  check('oude klant gewist in beide tabellen', (await admin(`select erase_client('oud@test.invalid') n`)).rows[0]?.n === 2);
  check('klant zonder e-mail gewist', (await admin('select erase_client($1) n', [by('Bel Klant').key])).rows[0]?.n === 1);
  const rest = JSON.stringify([(await run('select * from bookings')).rows, (await run('select * from appointments')).rows, await all()]);
  check('geen spoor meer van naam, mail, telefoon of opmerking', !/oud@|Oude Klant|Bel Klant|0470|0499/i.test(rest), rest);
  check('afspraken en prijzen blijven staan', (await run('select count(*)::int n, sum(price_eur)::int s from bookings')).rows[0].s === 160);
  k = await list(); check('andere klant onaangeroerd, gewiste klanten weg uit de lijst', k.length === 1 && k[0].email.toLowerCase() === 'vast@test.invalid', k);
  await run('alter table appointments enable row level security');

  // De tekst op de website en in het bewijs moeten gelijk zijn.
  for (const p of ['afspraak.html', 'en/afspraak.html']) {
    const m = /id="reclame"[^>]*>\s*<span>([^<]+)</.exec(readFileSync(join(repo, 'src/pages', p), 'utf8'));
    check(`tekst van het vinkje in ${p} staat zo in reclame.sql`, m && sql('reclame.sql').includes(`'${m[1]}'`), m && m[1]);
  }
  const v = await run(sql('verify.sql'));
  const bad = (v.rows || []).filter((r) => r.ok === false && r.area !== 'shop');
  check('verify.sql: agenda en veiligheid in orde', !v.err && bad.length === 0, v.err || bad);
} catch (e) { console.error(e); fails++; } finally {
  await db?.end().catch(() => {}); await server.stop().catch(() => {}); rmSync(dir, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FOUT(EN)` : '\nAlles geslaagd');
process.exit(fails ? 1 : 0);
