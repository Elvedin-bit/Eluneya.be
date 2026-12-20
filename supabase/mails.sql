-- =============================================================================
-- Eluneya — e-mails bij afspraken: bevestiging bij boeken + herinnering de dag vooraf.
-- Uit te voeren NA schema.sql. Veilig om opnieuw uit te voeren (idempotent).
-- Verwijdert niets en wijzigt geen bestaande gegevens (enkel nieuwe kolommen met standaardwaarde).
--
-- Hoe het werkt:
--   * Nieuwe afspraak (bookings INSERT, status 'bevestigd', met e-mailadres)
--       → trigger → pg_net → Edge Function booking-mails {"type":"confirm","id":…}
--   * Elke ochtend 08:00 UTC (09:00 winter / 10:00 zomer in België)
--       → pg_cron → Edge Function booking-mails {"type":"reminders"}
--   * De functie zet confirm_sent_at / reminder_sent_at, zodat niemand een mail twee keer krijgt.
--
-- Zolang de twee vault-geheimen hieronder ontbreken, gebeurt er niets: boeken werkt gewoon,
-- er vertrekt alleen geen mail. Instellen (eenmalig, SQL Editor, waarden NIET in git zetten):
--   select vault.create_secret('https://jdfcheqimbxffxldedey.supabase.co/functions/v1/booking-mails', 'mail_function_url');
--   select vault.create_secret('<zelfde lange willekeurige tekst als MAIL_SECRET van de functie>', 'mail_secret');
-- =============================================================================

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- ------------------------------------------------------------------ kolommen ---
alter table public.bookings add column if not exists lang text not null default 'nl';
alter table public.bookings add column if not exists confirm_sent_at  timestamptz;
alter table public.bookings add column if not exists reminder_sent_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'bookings_lang_ok') then
    alter table public.bookings add constraint bookings_lang_ok check (lang in ('nl', 'en'));
  end if;
end $$;

-- Bestaande afspraken krijgen geen bevestiging achteraf (de trigger werkt enkel bij nieuwe afspraken);
-- een herinnering krijgen ze wel, als ze nog in de toekomst liggen.

-- Taal: de Engelse website zet "[Engelstalig]" vooraan in de opmerking (booking.js).
create or replace function public._bookings_set_lang()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.notes like '[Engelstalig]%' then new.lang := 'en'; end if;
  return new;
end $$;
drop trigger if exists bookings_set_lang on public.bookings;
create trigger bookings_set_lang before insert on public.bookings
  for each row execute function public._bookings_set_lang();

-- ------------------------------------------------------------------ oproep ---
-- Roept de Edge Function aan met het geheim uit de vault. Faalt nooit hard: een mailprobleem
-- mag een boeking nooit tegenhouden.
create or replace function public._mail_call(payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_url    text;
  v_secret text;
begin
  select decrypted_secret into v_url    from vault.decrypted_secrets where name = 'mail_function_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'mail_secret';
  if v_url is null or v_secret is null then return; end if;   -- (nog) niet ingesteld
  perform net.http_post(
    url     := v_url,
    body    := payload,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-mail-secret', v_secret),
    timeout_milliseconds := 10000
  );
exception when others then
  raise warning 'mail_call mislukt: %', sqlerrm;
end $$;
revoke all on function public._mail_call(jsonb) from public, anon, authenticated;

create or replace function public._bookings_mail_confirm()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'bevestigd' and new.client_email is not null and new.confirm_sent_at is null then
    perform public._mail_call(jsonb_build_object('type', 'confirm', 'id', new.id));
  end if;
  return null;
end $$;
revoke all on function public._bookings_mail_confirm() from public, anon, authenticated;
drop trigger if exists bookings_mail_confirm on public.bookings;
create trigger bookings_mail_confirm after insert on public.bookings
  for each row execute function public._bookings_mail_confirm();

-- ------------------------------------------------------------------ dagelijkse herinnering ---
select cron.unschedule(jobid) from cron.job where jobname = 'eluneya-herinneringen';
select cron.schedule('eluneya-herinneringen', '0 8 * * *',
  $cron$ select public._mail_call('{"type":"reminders"}'::jsonb) $cron$);
