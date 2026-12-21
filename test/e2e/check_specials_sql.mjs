// Test van supabase/specials.sql op een lokale wegwerp-PostgreSQL. Raakt NOOIT een echte Supabase.
//   node check_specials_sql.mjs [pad-naar-ouder-schema.sql]
// Met een ouder schema.sql als argument: test de upgrade zoals in productie (oud schema, dan enkel specials.sql).
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { supabaseBootstrapSql } from './bootstrap.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const sql = (f) => readFileSync(resolve(repo, 'supabase', f), 'utf8');
const ADMIN = '11111111-1111-1111-1111-111111111111', USER = '22222222-2222-2222-2222-222222222222', PORT = 54339;
const dir = mkdtempSync(join(tmpdir(), 'eluneya-specials-'));
const server = new EmbeddedPostgres({ databaseDir: join(dir, 'pg'), user: 'postgres', password: 'postgres', port: PORT, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
let fails = 0, db;
const check = (n, c, info = '') => { console.log((c ? '  ok   ' : '  FOUT ') + n + (c ? '' : `  [${typeof info === 'string' ? info : JSON.stringify(info)}]`)); if (!c) fails++; };
async function run(q, role = null, uid = '', args = []) {
  try {
    await db.query('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
    if (role) await db.query(`set role ${role}`);
    return { rows: (await db.query(q, args)).rows };
  } catch (e) { return { err: e.message, rows: [] }; } finally { await db.query('reset role'); }
}
const anon = (q, a) => run(q, 'anon', '', a), admin = (q, a) => run(q, 'authenticated', ADMIN, a), user = (q, a) => run(q, 'authenticated', USER, a);

try {
  await server.initialise(); await server.start(); await server.createDatabase('t');
  db = new pg.Client({ host: '127.0.0.1', port: PORT, user: 'postgres', password: 'postgres', database: 't' });
  await db.connect();
  await db.query(supabaseBootstrapSql({ adminId: ADMIN, userId: USER }));
  await db.query(process.argv[2] ? readFileSync(process.argv[2], 'utf8') : sql('schema.sql'));
  await db.query(`insert into public.admins (user_id) values ('${ADMIN}')`);
  await db.query(sql('specials.sql'));
  // De test hangt niet af van de datum waarop hij draait: zet de startspecials op "nu lopend, nog 20 dagen".
  const iso = (n) => { const d = new Date(Date.now() + n * 86400000); return d.toISOString().slice(0, 10); };
  check('drie startspecials met periode okt-dec 2026', (await run(`select count(*)::int n from season_specials where valid_from='2026-10-01' and valid_to='2026-12-31'`)).rows[0].n === 3);
  await run(`update season_specials set valid_from='${iso(-20)}', valid_to='${iso(20)}'`);

  console.log('\nLezen en rechten');
  let r = await anon('select slug, price_eur from season_specials order by sort_order');
  check('bezoeker leest drie lopende specials in volgorde', r.rows.map((x) => x.slug).join() === 'melt-away,higher-self,go-within', r);
  check('bezoeker ziet verborgen kolommen niet', !!(await anon('select is_active from season_specials')).err);
  check('bezoeker kan niet toevoegen', !!(await anon(`insert into season_specials (name,duration_min,price_eur) values ('Hack',30,1)`)).err);
  check('bezoeker kan niet verwijderen', !!(await anon('delete from season_specials')).err);
  check('gewone gebruiker leest niets', (await user('select * from season_specials')).rows.length === 0);
  check('gewone gebruiker kan niet toevoegen', !!(await user(`insert into season_specials (name,duration_min,price_eur) values ('Hack',30,1)`)).err);
  for (const f of ['season_specials_sync', 'season_specials_before_write', 'bookings_special_period'])
    check(`${f} niet aanroepbaar door bezoekers`, !(await run(`select has_function_privilege('anon','public.${f}()','execute') x`)).rows[0].x);

  console.log('\nBeheren als admin');
  r = await admin(`insert into season_specials (name,duration_min,price_eur,includes,sort_order) values ('  Lénte Gloed & rust ',50,65.5,array['Massage'],4) returning id, slug, name`);
  check('toevoegen maakt nette slug', r.rows[0]?.slug === 'lente-gloed-rust' && r.rows[0]?.name === 'Lénte Gloed & rust', r);
  const id = r.rows[0]?.id, tr = async (s) => (await run(`select * from treatments where slug='${s}'`)).rows[0];
  let t = await tr('lente-gloed-rust');
  check('agenda kent de nieuwe special', t?.active && t.is_special && t.duration_min === 50 && Number(t.price_eur) === 65.5, t);
  r = await admin(`insert into season_specials (name,duration_min,price_eur) values ('Mind control',99,1) returning slug`);
  check('zelfde naam als vaste behandeling krijgt eigen slug', r.rows[0]?.slug === 'mind-control-2', r);
  t = await tr('mind-control'); check('vaste behandeling blijft ongewijzigd', t.duration_min === 30 && Number(t.price_eur) === 40 && !t.is_special, t);
  await admin('update season_specials set price_eur=70, duration_min=60, slug=$2 where id=$1', [id, 'gekaapt']);
  t = await tr('lente-gloed-rust'); check('wijzigen past agenda aan, slug blijft', Number(t?.price_eur) === 70 && t.duration_min === 60, t);
  check('prijsberekening volgt', (await anon(`select get_price_quote('lente-gloed-rust') q`)).rows[0]?.q.price === 70);
  check('einddatum voor startdatum geweigerd', /dates_ok/.test((await admin(`update season_specials set valid_from='2027-02-02', valid_to='2027-02-01' where id=$1`, [id])).err || ''));
  await admin('update season_specials set is_active=false where id=$1', [id]);
  check('verborgen: weg voor bezoeker en niet boekbaar', !(await anon('select slug from season_specials')).rows.some((x) => x.slug === 'lente-gloed-rust') && /onbekende/.test((await anon(`select get_price_quote('lente-gloed-rust')`)).err || ''));
  await admin('update season_specials set is_active=true where id=$1', [id]);
  check('opnieuw tonen werkt', (await anon(`select get_price_quote('lente-gloed-rust')`)).err === undefined);

  console.log('\nBoeken');
  // eerste twee vrijdagen/zaterdagen: zaterdag 15:30-20:30 is open
  const sat = (min) => { for (let n = min; ; n++) if (new Date(iso(n) + 'T12:00Z').getUTCDay() === 6) return iso(n); };
  const inside = sat(2), outside = sat(21);
  const book = (svc, day, time, mail) => anon(`select book_appointment($1,$2::date,$3::time,'Test Klant',$4) b`, [svc, day, time, mail]);
  r = await book('melt-away', inside, '16:00', 'a@test.invalid'); check('special boeken binnen de periode', r.rows[0]?.b.price === 55, r);
  r = await book('melt-away', outside, '16:00', 'b@test.invalid'); check('special boeken na de einddatum geweigerd', /special_niet_beschikbaar/.test(r.err || ''), r);
  r = await book('mind-control', outside, '18:00', 'c@test.invalid'); check('vaste behandeling op die dag wel boekbaar', !r.err, r);
  r = await admin(`insert into bookings (service_slug,service_name,price_eur,booking_date,start_time,end_time,blocked_until,client_name) values ('melt-away','Melt Away',55,$1,'16:00','16:45','17:00','Telefonisch') returning id`, [outside]);
  check('Aida zelf mag wel buiten de periode inplannen', r.rows.length === 1, r);

  console.log('\nVerlopen, verwijderen, opnieuw uitvoeren');
  await admin(`update season_specials set valid_to='${iso(-1)}' where slug='go-within'`);
  await admin(`update season_specials set valid_from='${iso(5)}' where slug='higher-self'`);
  const vis = (await anon('select slug from season_specials')).rows.map((x) => x.slug);
  check('verlopen en geplande specials onzichtbaar', !vis.includes('go-within') && !vis.includes('higher-self') && vis.includes('melt-away'), vis);
  await admin(`insert into promotions (title,discount_type,discount_value,service_slug,start_date,end_date) values ('Actie','percentage',10,'melt-away','${iso(-1)}','${iso(9)}')`);
  r = await admin(`delete from season_specials where slug='melt-away' returning id`); check('verwijderen lukt ondanks bestaande afspraken', r.rows.length === 1, r);
  check('afspraken blijven staan', (await admin(`select id from bookings where service_slug='melt-away' and status='bevestigd'`)).rows.length === 2);
  t = await tr('melt-away'); check('niet meer boekbaar', t && !t.active, t);
  check('gekoppelde promotie stopt mee', !(await admin(`select is_active from promotions where title='Actie'`)).rows[0].is_active);
  await db.query(sql('specials.sql'));
  check('specials.sql opnieuw: verwijderde special komt niet terug', (await run(`select 1 from season_specials where slug='melt-away'`)).rows.length === 0);
  await db.query(sql('schema.sql'));
  t = await tr('lente-gloed-rust'); check('schema.sql opnieuw: specials van Aida blijven actief', t?.active && Number(t.price_eur) === 70, t);
  t = await tr('melt-away'); check('schema.sql opnieuw: verwijderde special blijft uit', t && !t.active, t);
  r = await admin(`insert into season_specials (name,duration_min,price_eur) values ('Melt Away',45,60) returning slug`);
  t = await tr('melt-away'); check('dezelfde naam later opnieuw toevoegen werkt', r.rows[0]?.slug === 'melt-away' && t.active && Number(t.price_eur) === 60, r);
} catch (e) { fails++; console.error('  FOUT onverwacht:', e.message); } finally {
  await db?.end().catch(() => {}); await server.stop().catch(() => {}); rmSync(dir, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} controle(s) MISLUKT` : '\nAlles geslaagd');
process.exit(fails ? 1 : 0);
