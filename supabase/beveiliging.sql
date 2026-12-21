-- =============================================================================
-- Eluneya — extra beveiliging. Uitvoeren NA schema.sql. Herhaalbaar; wist geen gegevens.
--
--   1. Rem op misbruik: hoogstens 10 online boekingen per uur en 25 per dag, voor alle bezoekers samen.
--      Zo kan niemand met een script en verzonnen e-mailadressen de hele agenda volzetten.
--      Afspraken die Aida zelf in admin.html toevoegt, tellen niet mee en worden nooit geweigerd.
--   2. Restrechten van de vorige website weg (appointments, public_booked_slots, services).
--      Bezoekers konden er door RLS al niets mee; nu mogen ze het ook niet meer proberen.
--   3. Nieuwe tabellen zijn voortaan standaard dicht voor bezoekers.
-- =============================================================================
alter table public.bookings add column if not exists via_site boolean not null default false;

create or replace function public.bookings_limit_online()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.via_site := not public.is_admin();
  if new.via_site and (
       (select count(*) from public.bookings b where b.via_site and b.created_at > now() - interval '1 hour') >= 10
    or (select count(*) from public.bookings b where b.via_site and b.created_at > now() - interval '1 day') >= 25) then
    raise exception 'te_druk';
  end if;
  return new;
end;
$$;
revoke all on function public.bookings_limit_online() from public, anon, authenticated;
drop trigger if exists bookings_limit_online on public.bookings;
create trigger bookings_limit_online before insert on public.bookings
  for each row execute function public.bookings_limit_online();

do $$
begin
  if to_regclass('public.appointments') is not null then revoke all on public.appointments from anon; end if;
  if to_regclass('public.public_booked_slots') is not null then revoke all on public.public_booked_slots from anon; end if;
  if to_regclass('public.services') is not null then
    revoke all on public.services from anon;
    grant select on public.services to anon;          -- de dagelijkse GitHub-taak leest deze tabel
  end if;
end;
$$;

alter default privileges in schema public revoke all on tables from anon;
