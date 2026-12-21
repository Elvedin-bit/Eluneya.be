// Lokale testsite: site/ op http://localhost:8766 met een wegwerp-PostgreSQL en een kleine nabootsing van de Supabase-API
// (zonder PostgREST, dat op sommige Windows-pc's geblokkeerd wordt). Raakt NOOIT de echte Supabase: config.js wordt vervangen.
//   node serve_site.mjs        admin.html is meteen ingelogd als testbeheerder; foto-uploads worden enkel geteld (window.UPLOADS)
import http from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { supabaseBootstrapSql } from './bootstrap.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..'), site = join(repo, 'site');
const ADMIN = '11111111-1111-1111-1111-111111111111', USER = '22222222-2222-2222-2222-222222222222', PG = 54349, PORT = 8766;
const dir = mkdtempSync(join(tmpdir(), 'eluneya-site-'));
const server = new EmbeddedPostgres({ databaseDir: join(dir, 'pg'), user: 'postgres', password: 'postgres', port: PG, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
await server.initialise(); await server.start(); await server.createDatabase('t');
const pool = new pg.Pool({ host: '127.0.0.1', port: PG, user: 'postgres', password: 'postgres', database: 't', max: 4 });
await pool.query(supabaseBootstrapSql({ adminId: ADMIN, userId: USER }));
for (const f of ['schema.sql', 'specials.sql', 'reclame.sql', 'klanten.sql', 'shop.sql', 'kassa.sql', 'beveiliging.sql', 'leveranciers.sql']) await pool.query(readFileSync(join(repo, 'supabase', f), 'utf8'));
await pool.query(`insert into public.admins (user_id) values ('${ADMIN}')`);

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: ADMIN, role: 'authenticated', exp: 4102444800 })}.test`;
const session = { access_token: token, token_type: 'bearer', expires_in: 600000, expires_at: 4102444800, refresh_token: 'r', user: { id: ADMIN, email: 'aida@test.invalid', aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' } };
const config = `window.ELUNEYA_CONFIG={supabaseUrl:'https://lokaal.test',supabaseKey:'anon-test'};
(function(){var f=window.fetch.bind(window);window.UPLOADS=[];window.fetch=function(u,o){u=typeof u==='string'?u:u.url||String(u);
if(u.indexOf('https://lokaal.test/storage/')===0){window.UPLOADS.push({method:o&&o.method,url:u,body:o&&o.body});return Promise.resolve(new Response('{"Key":"x","Id":"1"}',{status:200,headers:{'content-type':'application/json'}}));}
return f(u.replace('https://lokaal.test',location.origin),o);};
if(/admin/.test(location.pathname)){localStorage.setItem('sb-lokaal-auth-token',${JSON.stringify(JSON.stringify(session))});}})();`;

const id = (s) => { if (!/^[a-z_]+$/.test(s)) throw new Error('ongeldige naam ' + s); return `"${s}"`; };
const OPS = { eq: '=', gte: '>=', lte: '<=', gt: '>', lt: '<', neq: '<>' };
function where(q, args) {
  const w = [];
  for (const [k, v] of q) {
    if (['select', 'order', 'limit', 'columns'].includes(k)) continue;
    if (v === 'is.null') { w.push(`${id(k)} is null`); continue; }
    if (v === 'not.is.null') { w.push(`${id(k)} is not null`); continue; }
    const m = /^(\w+)\.(.*)$/s.exec(v); if (!OPS[m?.[1]]) throw new Error('filter niet nagebootst: ' + v);
    args.push(m[2]); w.push(`${id(k)} ${OPS[m[1]]} $${args.length}`);
  }
  return w.length ? ' where ' + w.join(' and ') : '';
}
async function rest(method, path, q, body, admin) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [admin ? ADMIN : '']);
    await c.query(`set local role ${admin ? 'authenticated' : 'anon'}`);
    const args = []; let out = null;
    if (path.startsWith('rpc/')) {
      const p = Object.keys(body || {}).map((k) => { args.push(body[k] && typeof body[k] === 'object' ? JSON.stringify(body[k]) : body[k]); return `${id(k)} => $${args.length}`; }).join(',');
      const fn = id(path.slice(4)), set = path === 'rpc/get_booked_slots';
      out = (await c.query(set ? `select coalesce(json_agg(x),'[]') r from public.${fn}(${p}) x` : `select to_json(public.${fn}(${p})) r`, args)).rows[0].r;
    } else if (method === 'GET') {
      const cols = (q.get('select') || '*').split(',').map((x) => (x === '*' ? '*' : id(x))).join(',');
      const order = (q.get('order') || '').split(',').filter(Boolean).map((o) => { const [k, d] = o.split('.'); return `${id(k)} ${d === 'desc' ? 'desc' : 'asc'}`; }).join(',');
      out = (await c.query(`select coalesce(json_agg(x),'[]') r from (select ${cols} from public.${id(path)}${where(q, args)}${order ? ' order by ' + order : ''}) x`, args)).rows[0].r;
    } else if (method === 'DELETE') { await c.query(`delete from public.${id(path)}${where(q, args)}`, args); } else {
      const row = Array.isArray(body) ? body[0] : body, k = Object.keys(row), src = `json_populate_record(null::public.${id(path)}, $1::json)`;
      args.push(JSON.stringify(row));
      if (method === 'POST') await c.query(`insert into public.${id(path)} (${k.map(id)}) select ${k.map(id)} from ${src}`, args);
      else await c.query(`update public.${id(path)} t set ${k.map((x) => `${id(x)} = (select ${id(x)} from ${src})`).join(',')}${where(q, args)}`, args);
    }
    await c.query('commit');
    return [out === null ? (method === 'POST' ? 201 : 204) : 200, out];
  } catch (e) { await c.query('rollback').catch(() => {}); return [400, { code: e.code, message: e.message }]; } finally { c.release(); }
}

const CSP = /Content-Security-Policy = "([^"]+)"/.exec(readFileSync(join(repo, 'netlify.toml'), 'utf8'))[1];   // zelfde regels als live
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.webp': 'image/webp', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  let p = decodeURIComponent(u.pathname);
  if (p.startsWith('/rest/v1/')) {
    let raw = ''; for await (const d of req) raw += d;
    const [code, out] = await rest(req.method, p.slice(9), u.searchParams, raw ? JSON.parse(raw) : null, req.headers.authorization === 'Bearer ' + token);
    res.writeHead(code, { 'content-type': 'application/json' }); return res.end(out === null ? '' : JSON.stringify(out));
  }
  if (p.endsWith('/config.js')) { res.writeHead(200, { 'content-type': types['.js'], 'cache-control': 'no-store' }); return res.end(config); }
  if (p.endsWith('/')) p += 'index.html';
  const f = join(site, p);
  if (!f.startsWith(site) || !existsSync(f) || statSync(f).isDirectory()) { res.writeHead(404); return res.end('404'); }
  res.writeHead(200, { 'content-type': types[extname(f)] || 'application/octet-stream', 'cache-control': 'no-store', 'content-security-policy': CSP }); res.end(readFileSync(f));
}).listen(PORT, '127.0.0.1', () => console.log(`KLAAR http://localhost:${PORT}`));

async function stop() { await pool.end().catch(() => {}); await server.stop().catch(() => {}); rmSync(dir, { recursive: true, force: true }); process.exit(0); }
process.on('SIGINT', stop); process.on('SIGTERM', stop);
