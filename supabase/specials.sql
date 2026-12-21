-- =============================================================================
-- Eluneya — Season specials (Aida beheert ze zelf in admin.html → tabblad Season specials)
--
-- Uitvoeren NA schema.sql. Herhaalbaar: een tweede keer uitvoeren wijzigt niets aan wat Aida invulde.
--
--   * Elke special staat in season_specials en krijgt automatisch een rij in treatments
--     (is_special = true): zo rekenen de agenda, de prijzen en de promoties er vanzelf mee.
--   * Verwijderen haalt de special van de website en uit de agenda. De rij in treatments blijft
--     (niet meer boekbaar) zodat bestaande afspraken intact blijven.
--   * valid_from / valid_to zijn kalenderdagen (Belgische tijd), beide inclusief en allebei optioneel.
--     Buiten die periode staat de special niet op de website en kunnen klanten er niet voor boeken.
-- =============================================================================
alter table public.treatments add column if not exists is_special boolean not null default false;

create table if not exists public.season_specials (
  id             uuid primary key default gen_random_uuid(),
  slug           text not null unique references public.treatments(slug) deferrable initially deferred,
  name           text not null check (char_length(btrim(name)) between 2 and 60),
  name_en        text check (name_en is null or char_length(name_en) <= 60),
  description    text check (description is null or char_length(description) <= 600),
  description_en text check (description_en is null or char_length(description_en) <= 600),
  includes       text[] not null default '{}' check (cardinality(includes) <= 10),
  includes_en    text[] not null default '{}' check (cardinality(includes_en) <= 10),
  duration_min   integer not null check (duration_min between 15 and 240),
  price_eur      numeric(7,2) not null check (price_eur >= 0),
  -- 'site:naam' = foto die al op de website staat (assets/img), anders een geüploade foto
  image_url      text check (image_url is null or image_url ~ '^site:[a-z-]{3,40}$'
                             or (char_length(image_url) <= 500 and image_url ~ '^https://[^\s]+$')),
  valid_from     date,
  valid_to       date,
  is_active      boolean not null default true,
  sort_order     integer not null default 0,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint season_specials_dates_ok check (valid_from is null or valid_to is null or valid_to >= valid_from)
);

-- Tekst opkuisen en (enkel bij toevoegen) een unieke slug maken uit de naam.
-- Een vaste behandeling kan zo nooit overschreven worden door een special met dezelfde naam.
create or replace function public.season_specials_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text;
  v_n    integer := 1;
begin
  new.name           := btrim(new.name);
  new.name_en        := nullif(btrim(coalesce(new.name_en, '')), '');
  new.description    := nullif(btrim(coalesce(new.description, '')), '');
  new.description_en := nullif(btrim(coalesce(new.description_en, '')), '');
  new.updated_at     := now();
  if tg_op = 'UPDATE' then
    new.slug := old.slug;                       -- links en afspraken verwijzen ernaar: verandert nooit
    return new;
  end if;
  v_base := left(btrim(regexp_replace(translate(lower(coalesce(new.slug, new.name)),
              'àáâäãåçèéêëìíîïñòóôöõùúûüýÿ', 'aaaaaaceeeeiiiinooooouuuuyy'), '[^a-z0-9]+', '-', 'g'), '-'), 50);
  if v_base = '' then v_base := 'special'; end if;
  new.slug := v_base;
  while exists (select 1 from public.treatments t where t.slug = new.slug and not t.is_special)
     or exists (select 1 from public.season_specials s where s.slug = new.slug) loop
    v_n := v_n + 1;
    new.slug := v_base || '-' || v_n;
  end loop;
  return new;
end;
$$;
drop trigger if exists season_specials_before_write on public.season_specials;
create trigger season_specials_before_write before insert or update on public.season_specials
  for each row execute function public.season_specials_before_write();

-- De agenda (treatments) volgt de special.
create or replace function public.season_specials_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    update public.treatments set active = false where slug = old.slug and is_special;
    update public.promotions set is_active = false where service_slug = old.slug and is_active;
    return null;
  end if;
  insert into public.treatments (slug, name, duration_min, price_eur, active, is_special)
  values (new.slug, new.name, new.duration_min, new.price_eur, new.is_active, true)
  on conflict (slug) do update
    set name = excluded.name, duration_min = excluded.duration_min, price_eur = excluded.price_eur, active = excluded.active
    where public.treatments.is_special;
  return null;
end;
$$;
drop trigger if exists season_specials_sync on public.season_specials;
create trigger season_specials_sync after insert or update or delete on public.season_specials
  for each row execute function public.season_specials_sync();

-- Klanten kunnen een special enkel boeken voor een dag binnen de periode. Aida zelf mag in admin.html altijd.
create or replace function public.bookings_special_period()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() and exists (
       select 1 from public.season_specials s
        where s.slug = new.service_slug
          and (new.booking_date < s.valid_from or new.booking_date > s.valid_to)) then
    raise exception 'special_niet_beschikbaar';
  end if;
  return new;
end;
$$;
drop trigger if exists bookings_special_period on public.bookings;
create trigger bookings_special_period before insert on public.bookings
  for each row execute function public.bookings_special_period();

revoke all on function public.season_specials_before_write() from public, anon, authenticated;
revoke all on function public.season_specials_sync() from public, anon, authenticated;
revoke all on function public.bookings_special_period() from public, anon, authenticated;

-- Rechten: bezoekers lezen enkel wat nu geldt; enkel admins beheren.
alter table public.season_specials enable row level security;
revoke all on public.season_specials from anon, authenticated;
grant select (slug, name, name_en, description, description_en, includes, includes_en, duration_min, price_eur,
              image_url, valid_from, valid_to, sort_order, created_at)
  on public.season_specials to anon;
grant select, insert, update, delete on public.season_specials to authenticated;
drop policy if exists "publiek leest lopende specials" on public.season_specials;
create policy "publiek leest lopende specials" on public.season_specials for select to anon
  using (is_active
         and (now() at time zone 'Europe/Brussels')::date >= coalesce(valid_from, '-infinity'::date)
         and (now() at time zone 'Europe/Brussels')::date <= coalesce(valid_to, 'infinity'::date));
drop policy if exists "admin beheert specials" on public.season_specials;
create policy "admin beheert specials" on public.season_specials for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Openbare fotomap "specials": iedereen ziet de foto, enkel admins uploaden of verwijderen.
do $$
begin
  if to_regclass('storage.objects') is null then
    raise notice 'Supabase Storage niet gevonden: map "specials" overgeslagen.';
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('specials', 'specials', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do nothing;
  execute 'drop policy if exists "admin beheert specialbeelden" on storage.objects';
  execute $p$create policy "admin beheert specialbeelden" on storage.objects for all to authenticated
             using (bucket_id = 'specials' and public.is_admin())
             with check (bucket_id = 'specials' and public.is_admin())$p$;
end;
$$;

-- Startgegevens: de drie specials van najaar 2026. Enkel de allereerste keer; wat Aida later
-- wijzigt of verwijdert, komt bij opnieuw uitvoeren niet terug.
do $$
begin
  if exists (select 1 from public.treatments where is_special) then return; end if;
  update public.treatments set is_special = true where slug in ('melt-away', 'higher-self', 'go-within');
  insert into public.season_specials
    (slug, name, duration_min, price_eur, image_url, valid_from, valid_to, sort_order, description, description_en, includes, includes_en)
  values
    ('melt-away', 'Melt Away', 45, 55, 'site:cupping', '2026-10-01', '2026-12-31', 1,
     'Een ontspannende rugmassage met cupping en hot stone terwijl je op de trilplaat ligt. Met wierook wordt je energie gereinigd, zodat je nervus vagus weer in balans komt.',
     'A relaxing back massage with cupping and hot stones while you lie on the vibration plate. Incense cleanses your energy to bring your vagus nerve back into balance.',
     array['Trilplaat', 'Rugmassage', 'Cupping', 'Hotstone', 'Energetische reset met wierook'],
     array['Vibration plate', 'Back massage', 'Cupping', 'Hot stone', 'Energetic reset with incense']),
    ('higher-self', 'Higher Self', 60, 75, 'site:facial-gelaat', '2026-10-01', '2026-12-31', 2,
     'Een gelaatsverzorging en hoofdmassage terwijl je op de trilplaat ligt en je stress wegsmelt, ondersteund met aromatherapie en hartchakra-healing.',
     'Facial care and a head massage while you lie on the vibration plate and your stress melts away, supported by aromatherapy and heart chakra healing.',
     array['Trilplaat', 'Gelaatsverzorging', 'Hoofdmassage', 'Hartchakra-healing', 'Aromatherapie'],
     array['Vibration plate', 'Facial care', 'Head massage', 'Heart chakra healing', 'Aromatherapy']),
    ('go-within', 'Go Within', 75, 95, 'site:zee-meditatie', '2026-10-01', '2026-12-31', 3,
     'Een hoofd-, nek- en schoudermassage op de trilplaat, met aandacht voor je wortelchakra. Met meditatie, zelfreflectie en voetreflexologie vertraag je, keer je naar binnen en omarm je jezelf.',
     'A head, neck and shoulder massage on the vibration plate, with attention to your root chakra. Through meditation, self-reflection and foot reflexology you slow down, turn inward and embrace yourself.',
     array['Trilplaat', 'Hoofd-, nek- en schoudermassage', 'Voetreflexologie', 'Wortelchakra-healing', 'Meditatie & reflectie'],
     array['Vibration plate', 'Head, neck and shoulder massage', 'Foot reflexology', 'Root chakra healing', 'Meditation & reflection']);
end;
$$;
