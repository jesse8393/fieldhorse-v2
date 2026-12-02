-- Office line fixes from the Tasks 3 and 4 review
-- (docs/superpowers/plans/2026-11-30-parker-leads-phase-1.md, Tasks 3 and 4).
--
-- twilio-sms and twilio-voice look a texter or caller up as a client with
-- fh_resolve_client. Two deliveries for the same new phone at the same moment
-- (a text and a call, a repeated webhook, or a text while a voicemail lead is
-- being captured) could each find no client and each make one, because
-- fh_resolve_client takes no lock. Lead capture already takes turns per person
-- through fh_capture_person_lock; the office line now takes the same turn.
--
-- New
--   fh_resolve_client_locked(org, phone, email, name, address, source)
--       waits for fh_capture_person_lock(org, phone, email), then runs
--       fh_resolve_client in the same transaction. Same parameters, same
--       result (client_id, is_new) and same security settings as
--       fh_resolve_client. The service role only.
--   fh_phone_numbers.voice_closing
--       what a caller hears after leaving a voicemail, up to 300 characters.
--       twilio-voice falls back to "Thank you. We will call you back
--       shortly." when it is null, as before.
--
-- Nothing changes for any company until the edge functions in this repo are
-- deployed. No statement here removes anything, and the file applies twice.

create or replace function public.fh_resolve_client_locked(
  p_org_id uuid,
  p_phone text,
  p_email text,
  p_name text default null,
  p_address text default null,
  p_source text default null,
  out client_id uuid,
  out is_new boolean
)
language plpgsql security definer
set search_path = pg_catalog, public
as $function$
begin
  -- A second delivery for the same person waits here, then finds the client the first one made.
  perform public.fh_capture_person_lock(p_org_id, p_phone, p_email);
  select r.client_id, r.is_new into client_id, is_new
    from public.fh_resolve_client(p_org_id, p_phone, p_email, p_name, p_address, p_source) r;
end $function$;

revoke all on function public.fh_resolve_client_locked(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.fh_resolve_client_locked(uuid, text, text, text, text, text) to service_role;

alter table public.fh_phone_numbers
  add column if not exists voice_closing text
    constraint fh_phone_numbers_voice_closing_length check (voice_closing is null or length(voice_closing) <= 300);
