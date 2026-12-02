-- Three fixes from the final review
-- (docs/superpowers/plans/2026-11-30-parker-leads-phase-1.md).
--
-- 1. fh_gcal_resync (google-calendar-callback calls it right after a connect or
--    reconnect) queued a write only for booked or confirmed appointments not
--    over yet. An appointment cancelled while the calendar was not connected
--    kept its event on Google. It now also queues one write for every
--    cancelled or rescheduled appointment, and every one not over yet, whose
--    event this calendar still shows (an fh_external_refs row of entity
--    gcal_event for the connected integration whose raw status is not
--    cancelled). The worker takes the event off Google for a cancelled or
--    rescheduled appointment and writes the rest again. A past appointment
--    that still stands is never written again, so its event is never
--    rewritten or brought back. Jobber visits stay out. The jobs still come
--    due one second apart, at most 2000 per pass, and a job already waiting
--    is not doubled.
--    Starting point: the body in 20261201094000_calendar_busy.sql, which
--    production runs (prosrc md5 936eee87a19da233a9f1cff2cb052793 on
--    2026-12-02).
--
-- 2. fh_agent_run_approve books through fh_book_appointment, which opens a
--    pipeline row in fh_contacts (stage lead, source booking_page) when the
--    client has no lead or quote row there. Leads moved to fh_leads (093), so
--    an agent booking showed the lead twice. After a booking it made in this
--    call, approve marks that row moved_lead, the marker no list query
--    returns. The row and the appointment's link to it stay. A row the client
--    already had (a quote, a job's lead) is never touched, and the booking
--    page itself is unchanged (fh_book_appointment is not replaced). The
--    marking fires the usual fh_contacts triggers once: a stage.changed event
--    (lead to moved_lead) and one fh_stage_transitions row; no workflow in
--    production listens for stage.changed today.
--    Starting point: the body in 20261201093000_call_booking_and_bridge.sql,
--    which production runs (prosrc md5 78778c7ceefca6620ec46da0028d2325 on
--    2026-12-02). Every line of both bodies is kept; the changed and new
--    lines are marked by the comments above them.
--
-- 3. New: a lead that closes ends the nudges about it. A trigger on fh_leads
--    (fh_leads_end_nudges, after its status leaves open) cancels the client's
--    active or waiting runs of any workflow whose version sets
--    settings.stop_when_lead_closes true, through fh_run_cancel (reason
--    "lead closed"), which also cancels their queued texts. Only runs started
--    by that lead (the run's event lead_id), or every such run when the
--    client has no other open lead. No workflow in production sets it today;
--    Parker's speed_to_lead v2 does once its data file is applied, so a lead
--    Jesse marks quoted or lost gets no more "just checking in" texts. Any
--    error is only a warning: a lead always saves.
--
-- No statement here removes anything, and the file applies twice (the
-- trigger is created with create or replace). Grants are restated as they
-- were: fh_gcal_resync for the service role only, fh_agent_run_approve for
-- signed in people (it checks the role) and the service role; the trigger
-- function for nobody (a trigger needs no grant to run). Not applied yet.

set lock_timeout = '5s';

create or replace function public.fh_gcal_resync(p_org_id uuid)
returns integer
language plpgsql
set search_path = pg_catalog, public
as $function$
declare r record; v_n integer := 0; v_integration uuid;
begin
  -- Changed: the connected calendar's id is kept for the second pass below.
  select i.id into v_integration from public.fh_integrations i
   where p_org_id is not null and i.org_id = p_org_id and i.provider = 'google_calendar' and i.status = 'connected'
   order by i.id
   limit 1;
  if v_integration is null then
    return 0;
  end if;
  -- Two at once (a refreshed callback) queue each appointment once.
  perform pg_advisory_xact_lock(hashtextextended('fh_gcal_resync:' || p_org_id::text, 0));
  for r in
    select a.id, a.client_id from public.fh_appointments a
     where a.org_id = p_org_id and a.status in ('booked', 'confirmed') and a.source is distinct from 'jobber'
       and a.end_at > now()
     order by a.start_at, a.id
     limit 2000
  loop
    if public.fh_gcal_queue(p_org_id, r.client_id, r.id, 'insert', make_interval(secs => v_n + 1)) then
      v_n := v_n + 1;
    end if;
  end loop;
  -- New: every cancelled or rescheduled appointment, and every one not over
  -- yet, whose event this calendar still shows (a reference not marked
  -- cancelled). One cancelled or moved while the calendar was not connected
  -- comes off Google. A past appointment that still stands is left alone, so
  -- its event is never rewritten or brought back. An appointment the first
  -- pass queued is not queued twice (fh_gcal_queue keeps the waiting job).
  for r in
    select a.id, a.client_id from public.fh_appointments a
     where a.org_id = p_org_id and a.source is distinct from 'jobber'
       and (a.status in ('cancelled', 'rescheduled') or a.end_at > now())
       and exists (select 1 from public.fh_external_refs x
                    where x.org_id = p_org_id and x.integration_id = v_integration
                      and x.entity = 'gcal_event' and x.local_table = 'fh_appointments' and x.local_id = a.id
                      and x.raw->>'status' is distinct from 'cancelled')
     order by a.start_at, a.id
     limit 2000
  loop
    if public.fh_gcal_queue(p_org_id, r.client_id, r.id, 'insert', make_interval(secs => v_n + 1)) then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $function$;

revoke all on function public.fh_gcal_resync(uuid) from public, anon, authenticated;
grant execute on function public.fh_gcal_resync(uuid) to service_role;

CREATE OR REPLACE FUNCTION public.fh_agent_run_approve(p_agent_run_id uuid, p_body text DEFAULT NULL::text, p_channel text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare ar record; v_channel text; v_body text; v_subject text; v_msg uuid; a jsonb;
  v_key text; v_start timestamptz; v_client record; v_public_key text; v_booked jsonb; v_appt uuid; v_appts uuid[];
  v_constraint text; v_other timestamptz;
begin
  select * into ar from public.fh_agent_runs where id = p_agent_run_id for update;
  if ar.id is null then raise exception 'agent run not found'; end if;
  -- A signed in person must be an owner, admin or manager of the company (was any member).
  if auth.uid() is not null and not public.fh_is_org_manager(ar.org_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  perform public.fh_assert_growth_context(ar.org_id, ar.client_id, ar.contact_id);
  if ar.status not in ('proposed') then raise exception 'agent run is %', ar.status; end if;
  -- Once the owner takes a client over, nothing the server runs may text or book for it; a signed in person still can.
  if auth.uid() is null and exists (select 1 from public.fh_client_tags g where g.client_id = ar.client_id and g.tag = 'owner_handling') then
    raise exception 'the owner is handling this client' using errcode = '42501';
  end if;
  -- Bookings first ({type: 'book', booking_type_key, start}): when one fails, nothing is sent.
  -- One approval at a time books for a client, so two drafts approved at once cannot both book.
  if exists (select 1 from jsonb_array_elements(coalesce(ar.proposal->'actions','[]'::jsonb)) x where x->>'type' = 'book') then
    perform pg_advisory_xact_lock(hashtextextended('fh_agent_run_approve:book:' || ar.client_id::text, 0));
  end if;
  for a in select * from jsonb_array_elements(coalesce(ar.proposal->'actions','[]'::jsonb)) loop
    continue when a->>'type' is distinct from 'book';
    v_key := a->>'booking_type_key';
    if v_key is null or v_key not in ('phone_call', 'free_estimate') then
      raise exception 'agents can book only phone_call or free_estimate, not %', coalesce(v_key, 'nothing') using errcode = '22023';
    end if;
    begin
      v_start := (a->>'start')::timestamptz;
    exception when others then
      v_start := null;
    end;
    if v_start is null then raise exception 'booking start is not a time' using errcode = '22023'; end if;
    -- A time without an offset would be read on the database clock, not the company's.
    if btrim(a->>'start') !~* '^[0-9]{4}-[0-9]{2}-[0-9]{2}[t ][0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]+)?)? ?(z|[+-][0-9]{2}(:?[0-9]{2})?)$' then
      raise exception 'booking start % has no time zone offset', a->>'start' using errcode = '22023';
    end if;
    -- The same booking already made (by the worker, or an earlier try) is not made twice.
    select ap.id into v_appt from public.fh_appointments ap
      join public.fh_booking_types t on t.id = ap.booking_type_id
     where ap.org_id = ar.org_id and ap.client_id = ar.client_id and t.key = v_key
       and ap.start_at = v_start and ap.status in ('booked', 'confirmed')
     limit 1;
    if v_appt is null then
      -- A draft can be approved hours after the worker looked: one upcoming booking of a type per client.
      select ap.start_at into v_other from public.fh_appointments ap
        join public.fh_booking_types t on t.id = ap.booking_type_id
       where ap.org_id = ar.org_id and ap.client_id = ar.client_id and t.key = v_key
         and ap.start_at > now() and ap.status in ('booked', 'confirmed')
       order by ap.start_at
       limit 1;
      if v_other is not null then
        raise exception 'the client already has an upcoming % booked for %', v_key,
          to_char(v_other at time zone public.fh_org_tz(ar.org_id), 'FMDay FMMonth FMDD at FMHH12:MI AM') using errcode = '55000';
      end if;
      -- The server books a visit only after a call the owner marked book_visit; a signed in person may book one directly.
      if auth.uid() is null and v_key = 'free_estimate' and not exists (
           select 1 from public.fh_appointments ap join public.fh_booking_types t on t.id = ap.booking_type_id
            where ap.org_id = ar.org_id and ap.client_id = ar.client_id and t.key = 'phone_call'
              and ap.call_outcome = 'book_visit' and ap.status <> 'cancelled') then
        raise exception 'a visit is booked only after a call the owner marked book visit' using errcode = '42501';
      end if;
      select c.name, c.phone, c.address into v_client from public.fh_clients c where c.id = ar.client_id;
      -- By phone only: fh_book_appointment opts any email it is given in to email.
      if public.fh_normalize_phone(v_client.phone) is null then
        raise exception 'the client has no phone number to book with' using errcode = '22023';
      end if;
      select s.public_key into v_public_key from public.fh_org_settings s where s.org_id = ar.org_id;
      -- fh_book_appointment touches the client's attribution whatever it is given (null becomes booking_page),
      -- so the booking says it came from the agent.
      begin
        v_booked := public.fh_book_appointment(v_public_key, v_key, v_start, v_client.name, v_client.phone, null, v_client.address,
          null, jsonb_build_object('source', 'agent'), false);
      exception when unique_violation then
        -- Another path (the booking page) booked the same call at the same moment: that is the already booked skip.
        get stacked diagnostics v_constraint = constraint_name;
        if v_constraint is distinct from 'fh_appointments_one_active_booking_idx' then raise; end if;
        v_booked := null;
        select ap.id into v_appt from public.fh_appointments ap
          join public.fh_booking_types t on t.id = ap.booking_type_id
         where ap.org_id = ar.org_id and ap.client_id = ar.client_id and t.key = v_key
           and ap.start_at = v_start and ap.status in ('booked', 'confirmed')
         limit 1;
        if v_appt is null then raise; end if;
      end;
      if v_booked is not null then
        if (v_booked->>'client_id')::uuid is distinct from ar.client_id then
          raise exception 'the booking matched another client with this phone';
        end if;
        v_appt := (v_booked->>'appointment_id')::uuid;
        -- New: fh_book_appointment opens a pipeline row (stage lead, source booking_page) for a client
        -- with no lead or quote row. Leads live in fh_leads now, so for an agent booking that row is a
        -- second copy of the lead: it is marked moved_lead, which no list shows. It stays, and the
        -- appointment still points at it. Only the row made in this transaction is marked.
        update public.fh_contacts j set stage = 'moved_lead', updated_at = now()
         where j.id = (select ap.contact_id from public.fh_appointments ap where ap.id = v_appt)
           and j.org_id = ar.org_id and j.client_id = ar.client_id
           and j.stage = 'lead' and j.source = 'booking_page' and j.created_at = now();
      end if;
    end if;
    v_appts := array_append(v_appts, v_appt);
    v_appt := null;
  end loop;
  v_channel := coalesce(p_channel, ar.proposal->>'channel', 'sms');
  v_body := coalesce(p_body, ar.proposal->>'body');
  v_subject := ar.proposal->>'subject';
  if v_body is not null and v_channel in ('sms','email','messenger','instagram') then
    v_msg := public.fh_enqueue_message(ar.org_id, ar.client_id, ar.contact_id, v_channel, v_body, v_subject, 'transactional', ar.run_id, 'agent', auth.uid(), null, null, ar.id, true, null, '[]'::jsonb, '{}'::jsonb);
  end if;
  for a in select * from jsonb_array_elements(coalesce(ar.proposal->'actions','[]'::jsonb)) loop
    if a->>'type' = 'add_tag' then perform public.fh_tag_add(ar.org_id, ar.client_id, a->>'tag', 'agent', auth.uid()); end if;
    if a->>'type' = 'set_stage' and ar.contact_id is not null then update public.fh_contacts set stage = a->>'stage', updated_at = now() where id = ar.contact_id; end if;
  end loop;
  update public.fh_agent_runs set status = 'executed', approved_by = auth.uid(), approved_at = now(), executed_message_id = v_msg,
         proposal = coalesce(proposal,'{}'::jsonb) || jsonb_build_object('final_body', v_body)
                    || case when v_appts is null then '{}'::jsonb else jsonb_build_object('booked_appointment_ids', to_jsonb(v_appts)) end,
         updated_at = now() where id = ar.id;
  return v_msg;
end $function$;

revoke all on function public.fh_agent_run_approve(uuid, text, text) from public, anon;
grant execute on function public.fh_agent_run_approve(uuid, text, text) to authenticated, service_role;

-- New: a lead that closes ends the client's waiting runs that nudge about it
-- (workflows whose version sets settings.stop_when_lead_closes).
create or replace function public.fh_leads_end_nudges()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare r record;
begin
  if new.client_id is null or old.status is distinct from 'open' or new.status is not distinct from 'open' then
    return null;
  end if;
  for r in
    select x.id from public.fh_workflow_runs x
      join public.fh_workflow_versions v on v.id = x.version_id
     where x.org_id = new.org_id and x.client_id = new.client_id and x.status in ('active', 'waiting')
       and coalesce((v.definition->'settings'->>'stop_when_lead_closes')::boolean, false)
       and (x.context->'event'->>'lead_id' = new.id::text
            or not exists (select 1 from public.fh_leads l
                            where l.org_id = new.org_id and l.client_id = new.client_id and l.status = 'open' and l.id <> new.id))
     order by x.started_at, x.id
  loop
    perform public.fh_run_cancel(r.id, 'lead closed');
  end loop;
  return null;
exception when others then
  raise warning 'fh_leads_end_nudges: %', sqlerrm;
  return null;
end $function$;

revoke all on function public.fh_leads_end_nudges() from public, anon, authenticated;

create or replace trigger fh_leads_end_nudges
  after update of status on public.fh_leads
  for each row when (old.status = 'open' and new.status is distinct from 'open')
  execute function public.fh_leads_end_nudges();
