// Test van supabase/kassa.sql op een lokale wegwerp-PostgreSQL. Raakt NOOIT een echte Supabase.
//   node check_kassa_sql.mjs
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { supabaseBootstrapSql } from './bootstrap.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const sql = (f) => readFileSync(resolve(repo, 'supabase', f), 'utf8');
const ADMIN = '11111111-1111-1111-1111-111111111111', USER = '22222222-2222-2222-2222-222222222222', PORT = 54342;
const dir = mkdtempSync(join(tmpdir(), 'eluneya-kassa-'));
const server = new EmbeddedPostgres({ databaseDir: join(dir, 'pg'), user: 'postgres', password: 'postgres', port: PORT, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
let fails = 0, db;
const check = (n, c, info = '') => { console.log((c ? '  ok   ' : '  FOUT ') + n + (c ? '' : `  [${JSON.stringify(info)}]`)); if (!c) fails++; };
async function run(q, role = null, uid = '', args = []) {
  try {
    await db.query('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
    if (role) await db.query(`set role ${role}`);
    return { rows: (await db.query(q, args)).rows };
  } catch (e) { return { err: e.message, rows: [] }; } finally { await db.query('reset role'); }
}
const anon = (q, a) => run(q, 'anon', '', a), admin = (q, a) => run(q, 'authenticated', ADMIN, a), user = (q, a) => run(q, 'authenticated', USER, a);
const SELL = 'select record_sale($1::jsonb,$2,$3,current_date + $4::int,$5) id';
const args = (items, method = 'cash', voucher = 0, day = 0, booking = null) => [JSON.stringify(items), method, voucher, day, booking];
const sell = (...a) => admin(SELL, args(...a));
const get = async (r) => (await run('select * from sales where id = $1', null, '', [r.rows[0]?.id])).rows[0] || r;

try {
  await server.initialise(); await server.start(); await server.createDatabase('t');
  db = new pg.Client({ host: '127.0.0.1', port: PORT, user: 'postgres', password: 'postgres', database: 't' });
  await db.connect();
  await db.query(supabaseBootstrapSql({ adminId: ADMIN, userId: USER }));
  for (const f of ['schema.sql', 'specials.sql', 'reclame.sql', 'klanten.sql', 'shop.sql', 'shop_demo.sql', 'kassa.sql', 'kassa.sql']) await db.query(sql(f));   // twee keer: herhaalbaar
  await db.query(`insert into public.admins (user_id) values ('${ADMIN}')`);
  await db.query(`set timezone = 'Europe/Brussels'`);
  const b = (await run(`insert into bookings (service_slug,service_name,price_eur,booking_date,start_time,end_time,blocked_until,client_name,client_email)
    values ('mind-control','Mind Control',40,current_date - 1,'10:00','11:00','11:15','Test Klant','k@test.invalid') returning id`)).rows[0].id;
  const paid = async () => (await run('select paid_at from bookings')).rows[0].paid_at !== null;

  const one = await sell([{ name: 'Mind Control', amount: 40 }, { name: 'Korting', amount: -5 }], 'kaart', 0, 0, b); let s = await get(one);
  check('afspraak afgerekend met korting', s.total_eur === '35.00' && s.paid_eur === '35.00' && s.method === 'kaart' && await paid(), s);
  check('zelfde afspraak kan niet twee keer', /al_betaald/.test((await sell([{ name: 'X', amount: 1 }], 'cash', 0, 0, b)).err));
  for (const [cents, want] of [[12.31, '12.30'], [12.32, '12.30'], [12.33, '12.35'], [12.36, '12.35'], [12.37, '12.35'], [12.38, '12.40']]) {
    s = await get(await sell([{ name: 'X', amount: cents }])); check(`cash ${cents} wordt ${want}`, s.paid_eur === want, s);
  }
  s = await get(await sell([{ name: 'X', amount: 12.33 }], 'kaart')); check('kaart wordt niet afgerond', s.paid_eur === '12.33', s);
  s = await get(await sell([{ name: 'X', amount: 70 }], 'cash', 50)); check('deels cadeaubon', s.paid_eur === '20.00' && s.voucher_eur === '50.00' && s.method === 'cash', s);
  s = await get(await sell([{ name: 'X', amount: 70 }], null, 70)); check('volledig cadeaubon, geen betaalwijze', s.paid_eur === '0.00' && s.method === null, s);

  const bad = { 'zonder betaalwijze': args([{ name: 'X', amount: 1 }], null), 'onbekende betaalwijze': args([{ name: 'X', amount: 1 }], 'krediet'), 'lege lijst': args([]), 'geen lijst': args({}),
    'zonder naam': args([{ name: ' ', amount: 1 }]), 'bedrag als tekst': args([{ name: 'X', amount: '1' }]), 'zonder bedrag': args([{ name: 'X' }]), 'negatief totaal': args([{ name: 'X', amount: -1 }]),
    'te grote cadeaubon': args([{ name: 'X', amount: 1 }], 'cash', 2), 'negatieve cadeaubon': args([{ name: 'X', amount: 1 }], 'cash', -1), 'in de toekomst': args([{ name: 'X', amount: 1 }], 'cash', 0, 1),
    'onbekende afspraak': args([{ name: 'X', amount: 1 }], 'cash', 0, 0, USER) };
  const before = (await run('select count(*)::int n from sales')).rows[0].n;
  for (const [n, a] of Object.entries(bad)) check('geweigerd: ' + n, !!(await admin(SELL, a)).err);
  check('geweigerde verkopen laten niets achter', (await run('select count(*)::int n from sales')).rows[0].n === before);

  for (const [who, f] of [['bezoeker', anon], ['gewone gebruiker', user]]) {
    const r = [await f(SELL, args([{ name: 'X', amount: 1 }])), await f('select void_sale($1)', [one.rows[0].id]), await f('select sales_list(current_date, current_date)'), await f('select * from sales')];
    check(`${who} kan niets zien, verkopen of terugdraaien`, r.every((x) => x.err), r);
  }
  check('ook de beheerder kan een verkoop niet rechtstreeks aanpassen of wissen', !!(await admin('update sales set paid_eur = 0')).err && !!(await admin('delete from sales')).err);

  const list = async () => (await admin('select sales_list(current_date, current_date) l')).rows[0].l;
  let l = await list(); check('overzicht met klantnaam, nieuwste eerst', l.length === before && l.at(-1).client_name === 'Test Klant' && l[0].nr > l[1].nr, l);
  check('terugdraaien', !(await admin('select void_sale($1)', [one.rows[0].id])).err && !(await paid()) && (await list()).at(-1).voided_at);
  check('twee keer terugdraaien kan niet', /onbekende_verkoop/.test((await admin('select void_sale($1)', [one.rows[0].id])).err));
  check('daarna opnieuw afrekenen kan', !(await sell([{ name: 'Mind Control', amount: 40 }], 'cash', 0, 0, b)).err && await paid());

  // Producten en voorraad
  const prod = (await run(`select id, stock_qty from products where slug = 'soft-amber'`)).rows[0], stock = async () => (await run('select stock_qty from products where id = $1', null, '', [prod.id])).rows[0].stock_qty;
  const va = (await run(`insert into product_variants (product_id, label, stock_qty) values ($1, 'Test 5 ml', 1) returning id`, null, '', [prod.id])).rows[0].id, vstock = async () => (await run('select stock_qty from product_variants where id = $1', null, '', [va])).rows[0].stock_qty;
  const line = (o) => [{ name: 'Soft Amber', amount: 178, kind: 'product', qty: 2, ...o }];
  const p1 = await sell(line({ product_id: prod.id })); s = await get(p1);
  check('product: voorraad 2 minder, soort en aantal bewaard', await stock() === prod.stock_qty - 2 && s.items[0].kind === 'product' && s.items[0].qty === 2, s);
  await admin('select void_sale($1)', [p1.rows[0].id]); check('product teruggedraaid: voorraad terug', await stock() === prod.stock_qty);
  const p2 = await sell(line({ product_id: prod.id, variant_id: va }));
  check('variant met te weinig voorraad: verkoop lukt, voorraad op 0, product onaangeroerd', !p2.err && await vstock() === 0 && await stock() === prod.stock_qty, p2);
  await admin('select void_sale($1)', [p2.rows[0].id]); check('variant teruggedraaid: enkel wat echt afgeboekt was', await vstock() === 1);
  await sell(line({ product_id: prod.id }), null); check('geweigerde verkoop laat voorraad ongemoeid', await stock() === prod.stock_qty);
  check('verwijderd product houdt verkoop niet tegen', !(await sell(line({ product_id: USER }))).err);
  for (const [n, o] of [['aantal 0', { qty: 0 }], ['aantal 1,5', { qty: 1.5 }], ['onbekende soort', { kind: 'x' }]]) check('geweigerd: ' + n, !!(await sell(line(o))).err);

  // Afspraak verwijderen
  const mk = async (h) => (await run(`insert into bookings (service_slug,service_name,price_eur,booking_date,start_time,end_time,blocked_until,client_name) values ('mind-control','Mind Control',40,current_date - 2,$1,$2,$2,'Weg Klant') returning id`, null, '', [h + ':00', h + ':30'])).rows[0].id;
  const n = async (id) => (await run('select 1 from bookings where id = $1', null, '', [id])).rows.length, del = (f, id) => f('select delete_booking($1)', [id]);
  const d1 = await mk(10), d2 = await mk(12);
  check('bezoeker en gewone gebruiker kunnen niet verwijderen', !!(await del(anon, d1)).err && !!(await del(user, d1)).err && await n(d1) === 1);
  check('betaalde afspraak kan niet verwijderd worden', /afspraak_is_betaald/.test((await del(admin, b)).err) && await n(b) === 1);
  check('afspraak verwijderd, andere blijft', !(await del(admin, d1)).err && await n(d1) === 0 && await n(d2) === 1);
  await run(`update bookings set status = 'geannuleerd' where id = $1`, null, '', [d2]); check('geannuleerde afspraak verwijderd', !(await del(admin, d2)).err && await n(d2) === 0);
  check('twee keer verwijderen geeft melding', /onbekende_afspraak/.test((await del(admin, d1)).err));
  const d3 = await mk(14), s3 = await sell([{ name: 'X', amount: 1 }], 'cash', 0, 0, d3); await admin('select void_sale($1)', [s3.rows[0].id]);
  check('na terugdraaien te verwijderen, verkoop blijft staan', !(await del(admin, d3)).err && (await get(s3)).booking_id === null);

  await admin(`select erase_client('k@test.invalid')`);
  l = JSON.stringify(await list()); check('klant gewist: verkoop blijft, naam is weg', !/Test Klant/.test(l) && /Gewist/.test(l), l);

  const v = await run(sql('verify.sql')), wrong = v.rows.filter((r) => r.ok === false && r.area !== 'shop');
  check('verify.sql: agenda en veiligheid in orde', !v.err && wrong.length === 0, v.err || wrong);
} catch (e) { console.error(e); fails++; } finally {
  await db?.end().catch(() => {}); await server.stop().catch(() => {}); rmSync(dir, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FOUT(EN)` : '\nAlles geslaagd');
process.exit(fails ? 1 : 0);
