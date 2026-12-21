-- =============================================================================
-- Eluneya — eenvoudige kassa (admin.html → "Afrekenen" bij een afspraak en tabblad Kassa)
--
-- Uitvoeren NA schema.sql. Herhaalbaar; uitvoeren zelf wijzigt geen bestaande gegevens.
--
--   * Dit is een overzicht van ontvangsten, GEEN gecertificeerde kassa en geen facturatie.
--   * Een verkoop wordt nooit aangepast of gewist, enkel teruggedraaid (blijft zichtbaar).
--   * voucher_eur = deel betaald met een eerder verkochte cadeaubon; dat geld kwam al binnen bij de verkoop
--     van de bon en telt dus niet mee in paid_eur.
--   * Cash wordt afgerond op 5 cent, andere betaalwijzen niet.
--   * In een verkoop staat geen klantnaam; die komt uit de afspraak en verdwijnt mee als de klant gewist wordt.
-- =============================================================================
create table if not exists public.sales (
  id          uuid primary key default gen_random_uuid(),
  nr          bigint generated always as identity,
  created_at  timestamptz not null default now(),
  sale_date   date not null,
  booking_id  uuid references public.bookings(id) on delete set null,
  items       jsonb not null,                                  -- [{"name": "...", "amount": 40.00}], korting = negatief
  total_eur   numeric(8,2) not null check (total_eur >= 0),
  voucher_eur numeric(8,2) not null default 0 check (voucher_eur >= 0 and voucher_eur <= total_eur),
  method      text check (method in ('cash', 'kaart', 'app', 'overschrijving')),   -- leeg = volledig met cadeaubon (of 0 euro)
  paid_eur    numeric(8,2) not null check (paid_eur >= 0),     -- echt ontvangen, na cadeaubon en afronding
  voided_at   timestamptz
);
create index if not exists sales_date_idx on public.sales (sale_date);
create unique index if not exists sales_one_per_booking on public.sales (booking_id) where voided_at is null;

alter table public.sales enable row level security;
revoke all on public.sales from anon, authenticated;           -- enkel via de functies hieronder

-- Wanneer de afspraak betaald is; enkel gezet door record_sale() en void_sale().
alter table public.bookings add column if not exists paid_at timestamptz;

create or replace function public.record_sale(p_items jsonb, p_method text, p_voucher numeric default 0, p_date date default null, p_booking uuid default null)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_today   date := (now() at time zone 'Europe/Brussels')::date;
  v_date    date := coalesce(p_date, v_today);
  v_voucher numeric := round(coalesce(p_voucher, 0), 2);
  v_items   jsonb := '[]';
  v_total   numeric := 0;
  v_due     numeric;
  v_i       jsonb;
  v_amount  numeric;
  v_status  text;
  v_paid    timestamptz;
  v_id      uuid;
begin
  if not public.is_admin() then raise exception 'geen_toegang'; end if;
  if v_date > v_today then raise exception 'datum_in_toekomst'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 30 then raise exception 'ongeldige_lijnen'; end if;
  for v_i in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_i -> 'amount') is distinct from 'number' or char_length(btrim(coalesce(v_i ->> 'name', ''))) not between 1 and 120 then raise exception 'ongeldige_lijnen'; end if;
    v_amount := round((v_i ->> 'amount')::numeric, 2);
    if abs(v_amount) > 10000 then raise exception 'ongeldige_lijnen'; end if;
    v_total := v_total + v_amount;
    v_items := v_items || jsonb_build_object('name', btrim(v_i ->> 'name'), 'amount', v_amount);
  end loop;
  if v_total < 0 then raise exception 'negatief_totaal'; end if;
  if v_voucher < 0 or v_voucher > v_total then raise exception 'ongeldige_cadeaubon'; end if;
  v_due := v_total - v_voucher;
  if v_due > 0 and p_method is null then raise exception 'kies_betaalwijze'; end if;

  if p_booking is not null then
    select b.status, b.paid_at into v_status, v_paid from public.bookings b where b.id = p_booking for update;
    if v_status is distinct from 'bevestigd' then raise exception 'onbekende_afspraak'; end if;
    if v_paid is not null then raise exception 'al_betaald'; end if;
  end if;

  insert into public.sales (sale_date, booking_id, items, total_eur, voucher_eur, method, paid_eur)
  values (v_date, p_booking, v_items, v_total, v_voucher, case when v_due > 0 then p_method end,
          case when p_method = 'cash' then round(v_due * 20) / 20 else v_due end)
  returning id into v_id;
  update public.bookings b set paid_at = now() where b.id = p_booking;
  return v_id;
end;
$$;

create or replace function public.void_sale(p_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_booking uuid;
begin
  if not public.is_admin() then raise exception 'geen_toegang'; end if;
  update public.sales s set voided_at = now() where s.id = p_id and s.voided_at is null returning s.booking_id into v_booking;
  if not found then raise exception 'onbekende_verkoop'; end if;
  update public.bookings b set paid_at = null where b.id = v_booking;
end;
$$;

create or replace function public.sales_list(p_from date, p_to date)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'geen_toegang'; end if;
  return (select coalesce(json_agg(x order by x.sale_date desc, x.nr desc), '[]') from (
    select s.id, s.nr, s.created_at, s.sale_date, s.items, s.total_eur, s.voucher_eur, s.method, s.paid_eur, s.voided_at, b.client_name, b.client_email
      from public.sales s left join public.bookings b on b.id = s.booking_id
     where s.sale_date between p_from and p_to) x);
end;
$$;

revoke all on function public.record_sale(jsonb, text, numeric, date, uuid) from public, anon;
revoke all on function public.void_sale(uuid) from public, anon;
revoke all on function public.sales_list(date, date) from public, anon;
grant execute on function public.record_sale(jsonb, text, numeric, date, uuid) to authenticated;
grant execute on function public.void_sale(uuid) to authenticated;
grant execute on function public.sales_list(date, date) to authenticated;
