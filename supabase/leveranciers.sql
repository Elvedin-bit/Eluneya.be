-- =============================================================================
-- Eluneya — leveranciers (admin.html → tabblad Leveranciers)
-- Uitvoeren NA schema.sql. Herhaalbaar; wist geen gegevens. Enkel zichtbaar voor de beheerder.
-- =============================================================================
create table if not exists public.suppliers (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  name        text not null check (char_length(btrim(name)) between 1 and 120),
  url         text check (url ~* '^https?://[^\s]+$' and char_length(url) <= 500),   -- enkel gewone weblinks
  address     text check (char_length(address) <= 300),
  email       text check (char_length(email) <= 200 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone       text check (char_length(phone) <= 40),
  notes       text check (char_length(notes) <= 1000)
);
alter table public.suppliers enable row level security;
revoke all on public.suppliers from anon, authenticated;
grant select, insert, update, delete on public.suppliers to authenticated;
drop policy if exists "admin beheert leveranciers" on public.suppliers;
create policy "admin beheert leveranciers" on public.suppliers
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
