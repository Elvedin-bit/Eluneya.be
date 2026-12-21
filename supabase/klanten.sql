-- =============================================================================
-- Eluneya — klantenoverzicht en klantgegevens wissen (admin.html → tabblad Klanten)
--
-- Uitvoeren NA schema.sql en reclame.sql. Herhaalbaar; uitvoeren zelf wijzigt geen gegevens.
--
--   * Een klant = één e-mailadres (of, zonder e-mail, dezelfde naam + telefoon).
--   * Wissen haalt naam, e-mail, telefoon en opmerking uit al haar afspraken en verwijdert haar uit de
--     mailinglijst. De afspraak zelf (dag, behandeling, prijs) blijft anoniem staan voor Aida's cijfers.
--   * Wissen kan niet terug en kan niet zolang er nog een afspraak gepland staat.
--   * Bestellingen uit de webshop horen bij de boekhouding en blijven hier buiten.
--   * "appointments" is de tabel van de vorige website; ze doet mee als ze bestaat.
-- =============================================================================
create or replace function public._client_key(p_email text, p_name text, p_phone text)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(nullif(lower(btrim(p_email)), ''),
                  lower(btrim(p_name)) || '|' || regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'));
$$;
revoke all on function public._client_key(text, text, text) from public, anon, authenticated;

create or replace function public.client_list()
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Europe/Brussels')::date;
  v_src   text := $q$select client_name, client_email, client_phone, booking_date as day, status = 'bevestigd' as ok from public.bookings$q$;
  v_out   json;
begin
  if not public.is_admin() then raise exception 'geen_toegang'; end if;
  if to_regclass('public.appointments') is not null then
    v_src := v_src || $q$ union all select client_name, client_email, client_phone, appointment_date, status = 'confirmed' from public.appointments$q$;
  end if;
  execute $q$
    select coalesce(json_agg(c order by c.last_day desc, c.name), '[]') from (
      select public._client_key(s.client_email, s.client_name, s.client_phone) as key,
             (array_agg(s.client_name order by s.day desc))[1] as name,
             max(nullif(s.client_email, '')) as email,
             (array_agg(s.client_phone order by s.day desc) filter (where s.client_phone is not null))[1] as phone,
             count(*) filter (where s.ok and s.day <= $1) as visits,
             max(s.day) as last_day,
             coalesce(bool_or(s.ok and s.day >= $1), false) as upcoming,
             max(s.day) < ($1 - interval '3 years') as expired
        from ($q$ || v_src || $q$) s
       where s.client_name <> '[Gewist]'
       group by 1) c
  $q$ into v_out using v_today;
  return v_out;
end;
$$;

create or replace function public.erase_client(p_key text)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Europe/Brussels')::date;
  v_n     integer;
  v_old   integer := 0;
  v_busy  boolean := false;
begin
  if not public.is_admin() then raise exception 'geen_toegang'; end if;
  if coalesce(btrim(p_key), '') = '' then raise exception 'onbekende_klant'; end if;

  select exists (select 1 from public.bookings b
                  where b.status = 'bevestigd' and b.booking_date >= v_today
                    and public._client_key(b.client_email, b.client_name, b.client_phone) = p_key) into v_busy;
  if not v_busy and to_regclass('public.appointments') is not null then
    execute $q$select exists (select 1 from public.appointments a
                where a.status = 'confirmed' and a.appointment_date >= $1
                  and public._client_key(a.client_email, a.client_name, a.client_phone) = $2)$q$ into v_busy using v_today, p_key;
  end if;
  if v_busy then raise exception 'nog_afspraak'; end if;

  update public.bookings b
     set client_name = '[Gewist]', client_email = null, client_phone = null, notes = null
   where b.client_name <> '[Gewist]' and public._client_key(b.client_email, b.client_name, b.client_phone) = p_key;
  get diagnostics v_n = row_count;
  if to_regclass('public.appointments') is not null then
    execute $q$update public.appointments a set client_name = '[Gewist]', client_email = '', client_phone = null
                where a.client_name <> '[Gewist]' and public._client_key(a.client_email, a.client_name, a.client_phone) = $1$q$ using p_key;
    get diagnostics v_old = row_count;
  end if;
  delete from public.mail_consents m where m.email = p_key;
  if v_n + v_old = 0 then raise exception 'onbekende_klant'; end if;
  return v_n + v_old;
end;
$$;

revoke all on function public.client_list() from public, anon;
revoke all on function public.erase_client(text) from public, anon;
grant execute on function public.client_list() to authenticated;
grant execute on function public.erase_client(text) to authenticated;
