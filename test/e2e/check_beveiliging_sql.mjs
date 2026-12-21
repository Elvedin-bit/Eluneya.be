// Test van supabase/beveiliging.sql en supabase/leveranciers.sql op een lokale wegwerp-PostgreSQL. Raakt NOOIT een echte Supabase.
//   node check_beveiliging_sql.mjs
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { supabaseBootstrapSql } from './bootstrap.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const sql = (f) => readFileSync(resolve(repo, 'supabase', f), 'utf8');
const ADMIN = '11111111-1111-1111-1111-111111111111', USER = '22222222-2222-2222-2222-222222222222', PORT = 54343;
const dir = mkdtempSync(join(tmpdir(), 'eluneya-beveiliging-'));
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
  for (const f of ['schema.sql', 'specials.sql', 'reclame.sql', 'klanten.sql', 'shop.sql', 'kassa.sql']) await db.query(sql(f));
  await db.query(`create table if not exists public.appointments (id int); grant all on public.appointments to anon;
    create table if not exists public.services (id int); grant all on public.services to anon`);
  for (const f of ['beveiliging.sql', 'beveiliging.sql', 'leveranciers.sql', 'leveranciers.sql']) await db.query(sql(f));   // twee keer: herhaalbaar
  await db.query(`insert into public.admins (user_id) values ('${ADMIN}')`);

  console.log('\nRem op misbruik');
  // een echt vrij tijdslot per dag: eerste openingsuur, dagen 2..56
  const days = (await run(`select d::date::text d, h.opens::text o from generate_series(current_date + 2, current_date + 55, interval '1 day') d join opening_hours h on h.dow = extract(dow from d)`)).rows;
  let k = 0;
  const online = () => { const x = days[k++]; return anon(`select book_appointment('mind-control', $1::date, $2::time, 'Test Klant', $3) r`, [x.d, x.o, `klant${k}@test.invalid`]); };
  for (let i = 0; i < 10; i++) { const r = await online(); if (r.err) check(`boeking ${i + 1} lukt`, false, r.err); }
  check('10 online boekingen lukken', (await run('select count(*)::int n from bookings where via_site')).rows[0].n === 10);
  check('de 11de in hetzelfde uur wordt geweigerd', (await online()).err === 'te_druk');
  const own = await admin(`insert into bookings (service_slug,service_name,price_eur,booking_date,start_time,end_time,blocked_until,client_name) values ('mind-control','Mind control',40,current_date+100,'10:00','11:00','11:15','Eigen klant') returning via_site`);
  check('Aida zelf wordt niet afgeremd en telt niet mee', own.rows[0]?.via_site === false, own);
  await run(`update bookings set created_at = now() - interval '2 hours' where via_site`);
  check('na een uur kan het weer', !(await online()).err);
  await run(`insert into bookings (service_slug,service_name,price_eur,booking_date,start_time,end_time,blocked_until,client_name,created_at) select 'mind-control','x',1,current_date+200+g,'10:00','11:00','11:15','Vul',now() - interval '3 hours' from generate_series(1,9) g`);
  await run(`update bookings set via_site = true, created_at = now() - interval '3 hours'`);
  await run(`insert into bookings (service_slug,service_name,price_eur,booking_date,start_time,end_time,blocked_until,client_name,created_at) select 'mind-control','x',1,current_date+300+g,'10:00','11:00','11:15','Vul',now() - interval '3 hours' from generate_series(1,4) g`);
  check('25 op een dag kan nog', (await run('select count(*)::int n from bookings where via_site')).rows[0].n === 25);
  check('hoogstens 25 per dag', (await online()).err === 'te_druk');

  console.log('\nOude tabellen');
  check('bezoeker: geen toegang tot appointments', /permission denied/.test((await anon('select * from appointments')).err || ''));
  check('bezoeker: services enkel lezen', !(await anon('select * from services')).err && /permission denied/.test((await anon('delete from services')).err || ''));
  await run('create table public.nieuw (id int)');
  check('nieuwe tabel is standaard dicht voor bezoekers', /permission denied/.test((await anon('select * from nieuw')).err || ''));

  console.log('\nKlanten zien nooit de agenda of andermans afspraak');
  await run(`insert into bookings (service_slug,service_name,price_eur,booking_date,start_time,end_time,blocked_until,client_name,client_email,client_phone,notes) select 'mind-control','Mind control',40,current_date+400,'10:00','11:00','11:15','Geheime Klant','geheim@test.invalid','0499112233','privenotitie' from (select set_config('request.jwt.claim.sub','${ADMIN}',false)) z`);
  const bid = (await run(`select id from bookings where client_name = 'Geheime Klant'`)).rows[0]?.id;
  check('testafspraak staat in de agenda', !!bid);
  const secret = /Geheime|geheim@|0499112233|privenotitie/i, open = [];
  const tables = (await run(`select tablename t from pg_tables where schemaname='public' union select viewname from pg_views where schemaname='public'`)).rows.map((r) => r.t);
  for (const [who, as] of [['bezoeker', anon], ['vreemd account', user]]) {
    const leak = [];
    for (const t of tables) { const r = await as(`select * from public."${t}"`); if (secret.test(JSON.stringify(r.rows))) leak.push(t); if (r.n && who === 'bezoeker') open.push(t); }
    check(`${who}: geen klantgegevens in ${tables.length} tabellen`, !leak.length, leak);
    for (const q of [`select client_list()`, `select sales_list(current_date, current_date)`, `select erase_client('geheim@test.invalid')`, `select delete_booking('${bid}')`, `select void_sale('${bid}')`]) {
      const r = await as(q); check(`${who}: ${q.slice(7).split('(')[0]} geweigerd`, !!r.err && !secret.test(r.err), r);
    }
    for (const q of [`update bookings set status='geannuleerd'`, `delete from bookings`, `insert into admins (user_id) values ('${USER}')`]) { const r = await as(q); check(`${who}: kan niet: ${q.split(' ').slice(0, 3).join(' ')}`, !!r.err || r.n === 0, r); }
  }
  const slots = await anon(`select * from get_booked_slots(current_date + 395, current_date + 405)`);
  check('bezoeker ziet enkel bezette uren, zonder naam of behandeling', slots.n === 1 && Object.keys(slots.rows[0]).sort().join() === 'blocked_until,booking_date,start_time', slots);
  check('de afspraak staat er nog, onveranderd', (await run(`select 1 from bookings where id='${bid}' and status='bevestigd'`)).n === 1);
  check('Aida ziet ze wel', (await admin(`select * from bookings where id='${bid}'`)).n === 1);
  console.log('  leesbaar voor bezoekers (met rijen): ' + (open.join(', ') || 'niets'));

  console.log('\nLeveranciers');
  const ins = (q, n, u) => q('insert into suppliers (name, url) values ($1,$2)', [n, u]);
  check('Aida kan toevoegen', !(await ins(admin, 'Chogan', 'https://chogan.test/shop')).err);
  check('enkel naam is genoeg', !(await ins(admin, 'Groothandel', null)).err);
  for (const u of ['javascript:alert(1)', 'data:text/html,x', 'https://a b']) check(`link geweigerd: ${u}`, /suppliers_url/.test((await ins(admin, 'X', u)).err || ''));
  check('lege naam geweigerd', !!(await ins(admin, '  ', null)).err);
  check('Aida kan lezen, wijzigen, verwijderen', (await admin('select * from suppliers')).n === 2 && (await admin(`update suppliers set address='Kortrijk' where name='Chogan'`)).n === 1 && (await admin(`delete from suppliers where name='Groothandel'`)).n === 1);
  check('bezoeker ziet niets', /permission denied/.test((await anon('select * from suppliers')).err || '') && !!(await ins(anon, 'Y', null)).err);
  check('ander account ziet niets en kan niets', (await user('select * from suppliers')).n === 0 && !!(await ins(user, 'Y', null)).err && (await user('delete from suppliers')).n === 0);
} catch (e) { console.log('FOUT', e.message); fails++; } finally {
  await db?.end().catch(() => {}); await server.stop().catch(() => {}); rmSync(dir, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FOUT(EN)` : '\nAlles in orde');
process.exit(fails ? 1 : 0);
