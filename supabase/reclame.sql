-- =============================================================================
-- Eluneya — toestemming voor reclamemails (vinkje in het boekingsformulier)
--
-- Uitvoeren NA schema.sql. Herhaalbaar en verandert niets aan bestaande tabellen of functies.
--
--   * Eén rij per e-mailadres, met de tekst waarmee de klant instemde en het tijdstip (bewijs).
--   * De website roept give_mail_consent() aan NA een geslaagde boeking, enkel als het vinkje aan staat.
--     Naam en e-mail komen uit die boeking: een bezoeker kan dus geen los adres inschrijven.
--   * Uitschrijven vult withdrawn_at in: dat adres krijgt geen reclame meer. Aida beheert dit in
--     admin.html → tabblad Mailinglijst.
--   * Elke reclamemail krijgt een persoonlijke uitschrijflink: uitschrijven.html#<stop_code> (Engels: en/uitschrijven.html#…).
--     Die pagina roept stop_mail() aan.
--   * Pas de tekst hieronder mee aan als het vinkje op de website een andere tekst krijgt.
-- =============================================================================
create table if not exists public.mail_consents (
  email         text primary key check (email = lower(email) and char_length(email) <= 200),
  client_name   text not null,
  lang          text not null check (lang in ('nl', 'en')),
  consent_text  text not null,
  given_at      timestamptz not null default now(),
  withdrawn_at  timestamptz,
  stop_code     uuid not null unique default gen_random_uuid()   -- voor de uitschrijflink
);
alter table public.mail_consents enable row level security;
revoke all on public.mail_consents from anon, authenticated;
grant select, delete on public.mail_consents to authenticated;
grant update (withdrawn_at) on public.mail_consents to authenticated;   -- enkel uitschrijven, het bewijs zelf blijft vast
drop policy if exists "admin beheert mailtoestemmingen" on public.mail_consents;
create policy "admin beheert mailtoestemmingen" on public.mail_consents for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create or replace function public.give_mail_consent(p_booking uuid, p_lang text default 'nl')
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_lang text := case when p_lang = 'en' then 'en' else 'nl' end;
begin
  insert into public.mail_consents as m (email, client_name, lang, consent_text)
  select lower(b.client_email), b.client_name, v_lang,
         case v_lang when 'en' then 'Yes, I would like to receive an occasional email with promotions and season specials. I can unsubscribe at any time.'
                     else 'Ja, ik wil af en toe een mail met promoties en season specials. Uitschrijven kan altijd.' end
    from public.bookings b
   where b.id = p_booking and b.client_email is not null
     and b.created_at > now() - interval '15 minutes'      -- enkel meteen na het boeken
  on conflict (email) do update
    set client_name = excluded.client_name, lang = excluded.lang, consent_text = excluded.consent_text,
        given_at = now(), withdrawn_at = null;
  return found;
end;
$$;
revoke all on function public.give_mail_consent(uuid, text) from public;
grant execute on function public.give_mail_consent(uuid, text) to anon, authenticated;

-- Uitschrijven via de link in de mail. Geeft bewust nooit prijs of de code bestaat.
create or replace function public.stop_mail(p_code uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update public.mail_consents set withdrawn_at = now() where stop_code = p_code and withdrawn_at is null;
$$;
revoke all on function public.stop_mail(uuid) from public;
grant execute on function public.stop_mail(uuid) to anon, authenticated;
