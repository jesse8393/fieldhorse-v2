-- Booked calls ring the owner, call outcomes, and bookings on approval
-- (docs/superpowers/plans/2026-11-30-parker-leads-phase-1.md, Task 5).
--
-- At the time a phone call is booked for, the office line rings the owner's
-- phone (owner_alert_phone). When the owner picks up and presses 1, it dials
-- the customer from the same office line number they have been texting with
-- (automation-worker placeCall, then twilio-voice connect, bridge and status).
-- After the call the owner taps one outcome: book a visit, quote without a
-- visit, or not a fit.
--
-- Starting points: the live bodies in supabase/reference/live_2026-12-01
-- (fh_automation_tick.sql, fh_agent_run_approve.sql, fh_outbox_complete.sql;
-- md5 in md5.json). Every line of those bodies is kept, except that in
-- fh_agent_run_approve the role check names fh_is_org_manager instead of
-- fh_is_org_member and the last update also records booked_appointment_ids
-- in the proposal, and in fh_outbox_complete two lines now tell a skip from
-- a send; the changes are only what is listed below.
--
-- Changed for every company
--   fh_automation_tick     runs fh_dispatch_due_calls after releasing held
--                          messages and before counting the queue, so the
--                          worker is pinged for a call in the same tick. A
--                          failure there is caught and never stops the tick.
--                          The result gains calls (how many were queued).
--   fh_agent_run_approve   applies proposal actions {type: 'book',
--                          booking_type_key, start} through fh_book_appointment
--                          before the text is queued, so a booking that fails
--                          sends nothing. Only phone_call and free_estimate can
--                          be booked, the client must have a phone, and a
--                          booking already made for that client, type and start
--                          is not made twice. It refuses (42501) when no one is
--                          signed in and the client is tagged owner_handling:
--                          a run already in the worker when the owner takes
--                          over cannot text or book after him. A signed in
--                          caller must be an owner, admin or manager (42501
--                          for crew, foremen and anyone else; it was any
--                          member before). Bookings for one client are made
--                          one approval at a time (an advisory lock), a start
--                          must carry a time zone offset, a client with an
--                          upcoming booking of that type at another time is
--                          refused (55000), and without a signed in person a
--                          free_estimate needs a phone_call the owner marked
--                          book_visit (42501). When the booking page booked
--                          the same call at the same moment, the unique index
--                          answer is the already booked skip.
--   fh_outbox_complete     a result carrying skipped (the worker sent nothing:
--                          a canceled, sent or delivered message, a booked call
--                          expired, already placed or no longer booked) leaves
--                          the message status as it is, or sets the message
--                          status the result names, and emits no message.sent.
--                          It marked every such message sent before. A booked
--                          call the worker found expired, or one that failed
--                          for good, escalates once. A failure reported for a
--                          row already done, canceled or failed changes
--                          nothing (a lost reply never requeues it).
--   fh_appointments        a unique index: one booked or confirmed appointment
--                          per booking type, client and start, Jobber's own
--                          mirrored visits (source jobber) aside. A second one
--                          from any path, the booking page included, is
--                          refused (23505); a client merge that would bring
--                          two together is refused too.
--
-- New
--   fh_appointments.bridged_at       when the tick handled the booked call
--   fh_appointments.bridge_skipped   why no call was placed, or null when one
--                                    was queued: no_owner_phone,
--                                    no_default_number, no_client_phone,
--                                    client_phone_is_company, client_opted_out,
--                                    client_dnd, client_opted_out_texts,
--                                    quiet_hours, too_late, error
--   fh_appointments.call_outcome     book_visit, quote_no_visit or not_fit
--   fh_appointments.outcome_at       when the outcome was recorded
--   fh_dispatch_due_calls()          returns how many calls it queued; the
--                                    service role only (the tick calls it).
--                                    Each call row carries expires_at, 10
--                                    minutes after the booked time; a row
--                                    still waiting then, or whose appointment
--                                    was cancelled or moved, is canceled
--   fh_booked_call_escalate(org, client, start, reason)
--                                    the escalation notice when a booked call
--                                    does not ring; the service role only
--   fh_call_outcome(appointment, outcome)
--                                    signed in owner, admin or manager only;
--                                    returns needs_owner when no agent will
--                                    follow up
--
-- No statement here removes anything, and the file applies twice.

alter table public.fh_appointments
  add column if not exists bridged_at timestamptz,
  add column if not exists bridge_skipped text,
  add column if not exists call_outcome text
    constraint fh_appointments_call_outcome_check check (call_outcome in ('book_visit', 'quote_no_visit', 'not_fit')),
  add column if not exists outcome_at timestamptz;

comment on column public.fh_appointments.bridged_at is
  'When the automation tick handled this booked phone call: it queued the call that rings the owner, or it could not (bridge_skipped says why).';
comment on column public.fh_appointments.bridge_skipped is
  'Why no call was placed for this booked phone call, or null when one was queued.';

-- Finds booked calls due now without scanning past appointments.
create index if not exists fh_appointments_due_calls_idx on public.fh_appointments (start_at)
  where bridged_at is null and status in ('booked', 'confirmed');

-- One active booking per booking type, client and time, whichever path books
-- it (the booking page, an approval, the worker). Production had no rows that
-- break it on 2026-12-01 (it had no appointments at all). Jobber's own visit
-- mirror (fh_jobber_upsert_appointment, source jobber) is left out: it keeps
-- whatever Jobber has.
create unique index if not exists fh_appointments_one_active_booking_idx
  on public.fh_appointments (booking_type_id, client_id, start_at)
  where status in ('booked', 'confirmed') and source <> 'jobber';

-- One escalation notice to the owners (and a text when an owner alert can go)
-- that a booked call did not ring them, and why. The link opens the client's
-- open lead, or their inbox thread when there is none. A failure here is
-- logged and never stops the caller.
create or replace function public.fh_booked_call_escalate(p_org_id uuid, p_client_id uuid, p_start_at timestamptz, p_reason text)
returns void
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  v_name text; v_lead uuid; v_link text; v_when text; v_why text;
begin
  select nullif(btrim(left(coalesce(c.name, ''), 80)), '') into v_name
    from public.fh_clients c where c.id = p_client_id and c.org_id = p_org_id;
  select l.id into v_lead from public.fh_leads l
   where l.org_id = p_org_id and l.client_id = p_client_id and l.status = 'open'
   order by l.created_at desc
   limit 1;
  v_link := case when v_lead is not null then '/leads/' || v_lead::text else '/inbox?client=' || p_client_id::text end;
  -- A call from an earlier day (too_late reaches back a day) names its day.
  v_when := to_char(p_start_at at time zone public.fh_org_tz(p_org_id),
              case when (p_start_at at time zone public.fh_org_tz(p_org_id))::date = (now() at time zone public.fh_org_tz(p_org_id))::date
                   then 'FMHH12:MI AM' else 'FMDay FMHH12:MI AM' end);
  v_why := case p_reason
             when 'no_owner_phone' then 'no owner alert phone is set in Settings'
             when 'no_default_number' then 'the company has no active default phone number'
             when 'no_client_phone' then 'the customer has no valid phone number'
             when 'client_phone_is_company' then 'the customer phone is one of the company numbers'
             when 'client_opted_out' then 'the customer opted out of calls'
             when 'client_dnd' then 'the customer is marked do not disturb'
             when 'client_opted_out_texts' then 'the customer opted out of texts from the company'
             when 'quiet_hours' then 'the call time falls in your quiet hours'
             when 'too_late' then 'it was more than 10 minutes past the booked time when Fieldhorse got to it'
             when 'call_expired' then 'the call could not go out within 10 minutes of the booked time'
             when 'error' then 'something went wrong placing the call'
             else 'something went wrong placing the call' end;
  perform public.fh_notify_org(p_org_id, 'escalation',
    'Booked call not placed: ' || coalesce(v_name, 'a customer'),
    'Fieldhorse did not ring you for ' || coalesce('the ' || v_when || ' call', 'a booked call') || ' because ' || v_why || '. '
      || case when p_reason = 'client_opted_out_texts' then 'You decide whether to call them.' else 'Follow up with them yourself.' end,
    v_link, 'owners');
exception when others then
  raise warning 'fh_booked_call_escalate: client %: %', p_client_id, sqlerrm;
end $function$;

revoke all on function public.fh_booked_call_escalate(uuid, uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.fh_booked_call_escalate(uuid, uuid, timestamptz, text) to service_role;

-- First, call rows still waiting to go out (queued, which includes a retry
-- on backoff and a job the worker put back, or held) for a booked call are
-- canceled, never removed, with the reason in last_error, together with
-- their message, when:
--   the appointment is no longer booked or confirmed: no notice;
--   the appointment moved to another time: no notice, and bridged_at is
--   cleared so the call rings at the new time;
--   expires_at (10 minutes after the booked time) has passed: one escalation.
-- This runs for every company, the engine on or off, so a call can never ring
-- late. A row the worker is dialing (processing) is the worker's to finish.
--
-- Then booked phone calls that started in the last day and were not handled
-- yet (the partial index on start_at finds them). One that started more than
-- 10 minutes ago is never dialed: it is marked too_late and escalated, so a
-- tick that missed the time never loses the call silently. Each other one
-- queues an owner first call: an outbound call message
-- (the whisper the owner hears is its body) and an fh_outbox call row with
-- owner_to (the owner alert phone), to (the client), from (the default
-- number), appointment_id and expires_at, then sets bridged_at. Two ticks at
-- once never dial twice: each appointment is locked, and one another tick
-- holds is skipped, not waited for.
-- When the call cannot be placed (no owner alert phone, no active default
-- number, no valid client phone, the client phone is one of the company's
-- own, the client opted out of calls or texts or asked not to be disturbed,
-- or the booked time or now is in the owner's quiet hours) nothing is
-- dialed: bridged_at and bridge_skipped are set so it is not tried again,
-- and the owners get an escalation notice in the app (and a text when an
-- owner alert can go). Every such reason escalates once: only an appointment
-- that was marked is escalated. One appointment failing never stops the
-- others; it is marked error, or, when even that fails, left for the next
-- tick. A company with the engine off gets no new calls. A client the owner
-- took over (owner_handling) still gets the call: it is the owner's own call.
create or replace function public.fh_dispatch_due_calls()
returns integer
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  r record; v_set record; v_num record; v_client record; v_hold record;
  v_owner text; v_to text; v_reason text; v_msg uuid; v_status text; v_name text;
  v_queued int := 0; v_expires timestamptz; v_cancel text; v_marked boolean;
begin
  begin
    for r in
      select o.id, o.org_id, o.client_id, o.message_id, o.payload->>'expires_at' as expires_at,
             ap.id as appointment_id, ap.status as appointment_status, ap.start_at
        from public.fh_outbox o
        left join public.fh_appointments ap
          on ap.id = case when o.payload->>'appointment_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                          then (o.payload->>'appointment_id')::uuid end
       where o.kind = 'call' and o.status in ('queued', 'held') and o.payload ? 'appointment_id'
       order by o.created_at, o.id
       limit 500
       for update of o skip locked
    loop
      begin
        v_expires := coalesce(r.expires_at::timestamptz, r.start_at + interval '10 minutes');
        v_cancel := case
                      when r.appointment_id is null or r.appointment_status not in ('booked', 'confirmed') then 'appointment no longer booked'
                      when v_expires - interval '10 minutes' <> r.start_at then 'appointment moved'
                      when v_expires <= now() then 'booked call expired'
                    end;
        continue when v_cancel is null;
        update public.fh_outbox set status = 'canceled', last_error = v_cancel, updated_at = now() where id = r.id;
        update public.fh_messages set status = 'canceled', updated_at = now()
         where id = r.message_id and status in ('queued', 'held');
        if v_cancel = 'appointment moved' then
          update public.fh_appointments set bridged_at = null, bridge_skipped = null where id = r.appointment_id;
        elsif v_cancel = 'booked call expired' then
          perform public.fh_booked_call_escalate(r.org_id, r.client_id, r.start_at, 'call_expired');
        end if;
      exception when others then
        raise warning 'fh_dispatch_due_calls: call row %: %', r.id, sqlerrm;
      end;
    end loop;
  exception when others then
    raise warning 'fh_dispatch_due_calls: expired call sweep: %', sqlerrm;
  end;

  for r in
    select a.id, a.org_id, a.client_id, a.start_at
      from public.fh_appointments a
      join public.fh_booking_types t on t.id = a.booking_type_id and t.org_id = a.org_id
     where t.location_mode = 'phone'
       and a.status in ('booked', 'confirmed')
       and a.bridged_at is null
       and a.start_at <= now()
       and a.start_at > now() - interval '1 day'
       and public.fh_engine_enabled(a.org_id)
     order by a.start_at, a.id
     limit 100
     for update of a skip locked
  loop
    v_reason := null; v_msg := null; v_marked := false; v_client := null;
    -- Everything for one appointment, marking it included, happens in one block: when any of it fails,
    -- nothing is half made and the appointment is marked error on its own below.
    begin
      select c.id, c.name, c.phone into v_client from public.fh_clients c where c.id = r.client_id and c.org_id = r.org_id;
      select * into v_set from public.fh_org_settings s where s.org_id = r.org_id;
      v_owner := public.fh_normalize_phone(v_set.owner_alert_phone);
      select n.id, n.e164 into v_num from public.fh_phone_numbers n
       where n.org_id = r.org_id and n.is_default and n.status = 'active'
       order by n.created_at
       limit 1;
      v_to := public.fh_normalize_phone(v_client.phone);
      -- A tick that comes more than 10 minutes late never dials: the customer stopped waiting.
      if r.start_at < now() - interval '10 minutes' then
        v_reason := 'too_late';
      elsif v_owner is null then
        v_reason := 'no_owner_phone';
      elsif v_num.id is null then
        v_reason := 'no_default_number';
      elsif v_client.id is null or v_to is null then
        v_reason := 'no_client_phone';
      elsif v_to = v_owner or exists (select 1 from public.fh_phone_numbers n
                                       where n.org_id = r.org_id and public.fh_normalize_phone(n.e164) = v_to) then
        v_reason := 'client_phone_is_company';
      else
        -- The rules any call to a client follows (fh_message_hold), outside the send window too: the client chose this time.
        select * into v_hold from public.fh_message_hold(r.org_id, r.client_id, 'call', 'transactional', true, v_num.id);
        if v_hold.hold_reason is not null then
          v_reason := case v_hold.hold_reason
                        when 'opted_out' then 'client_opted_out'
                        when 'dnd' then 'client_dnd'
                        when 'no_phone' then 'no_client_phone'
                        else 'error' end;
        end if;
        -- A client who opted out of texts (fh_consent, or the phone on fh_opt_out_phones and not restarted)
        -- is not rung by the office line on the server's own; the owner decides.
        if v_reason is null and (
             exists (select 1 from public.fh_consent k where k.client_id = r.client_id and k.sms_status = 'opted_out')
             or exists (select 1 from public.fh_opt_out_phones o
                         where o.org_id = r.org_id and o.phone_e164 = v_to and o.restarted_at is null)) then
          v_reason := 'client_opted_out_texts';
        end if;
        -- Never at night: not when the booked time, or now, is in the owner's quiet hours.
        if v_reason is null and (public.fh_owner_alert_quiet_until(r.org_id, r.start_at) is not null
                                 or public.fh_owner_alert_quiet_until(r.org_id, now()) is not null) then
          v_reason := 'quiet_hours';
        end if;
      end if;
      if v_reason is null then
        v_name := coalesce(nullif(btrim(left(coalesce(v_client.name, ''), 80)), ''), 'a customer');
        v_msg := public.fh_enqueue_message(r.org_id, r.client_id, null, 'call',
          'Booked call with ' || v_name || '. Press 1 to connect.', null, 'transactional', null, 'system', null,
          v_num.id, null, null, true, null, '[]'::jsonb,
          jsonb_build_object('owner_to', v_owner, 'appointment_id', r.id, 'expires_at', r.start_at + interval '10 minutes'));
        select m.status into v_status from public.fh_messages m where m.id = v_msg;
        if v_status is distinct from 'queued' then
          raise exception 'booked call message is %', coalesce(v_status, 'missing');
        end if;
      end if;
      update public.fh_appointments set bridged_at = now(), bridge_skipped = v_reason where id = r.id;
      v_marked := true;
    exception when others then
      raise warning 'fh_dispatch_due_calls: appointment %: %', r.id, sqlerrm;
      v_reason := 'error'; v_msg := null;
    end;
    if not v_marked then
      begin
        update public.fh_appointments set bridged_at = now(), bridge_skipped = 'error' where id = r.id;
        v_marked := true;
      exception when others then
        -- Not marked: the next tick tries it again (until it is too late), and only a marked one is escalated,
        -- so the owners never get the same notice every minute.
        raise warning 'fh_dispatch_due_calls: appointment % could not be marked: %', r.id, sqlerrm;
      end;
    end if;

    if v_reason is null then
      v_queued := v_queued + 1;
    elsif v_marked then
      perform public.fh_booked_call_escalate(r.org_id, r.client_id, r.start_at, v_reason);
    end if;
  end loop;
  return v_queued;
end $function$;

revoke all on function public.fh_dispatch_due_calls() from public, anon, authenticated;
grant execute on function public.fh_dispatch_due_calls() to service_role;

-- After a booked call, the owner taps one outcome on the lead:
--   book_visit      the lead qualifier texts Free Estimate Visit times and books
--                   one (mode auto; a draft for a client the owner took over,
--                   so he approves the text himself)
--   not_fit         the lead qualifier drafts a short polite note for approval,
--                   and the client's open leads close as lost
--   quote_no_visit  returns quote_path, a new quote from the client's open lead,
--                   and the owner takes the client over (owner_handling), so
--                   agents and workflows stop while he quotes it
-- With the engine off or no active lead_qualifier the outcome is still
-- recorded, no run starts, and needs_owner is true: the owner follows up
-- himself. The outcome is recorded once. Tapping the same outcome again
-- returns what was recorded and starts nothing; a different one is refused.
-- The caller must be a signed in owner, admin or manager of the company,
-- checked before the appointment is locked; another company's appointment
-- gets the same answer.
create or replace function public.fh_call_outcome(p_appointment_id uuid, p_outcome text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public
as $function$
declare
  a record; v_org uuid; v_lead uuid; v_run uuid; v_mode text; v_instructions text; v_already boolean := false;
  v_needs_owner boolean := false;
begin
  if auth.uid() is null or p_appointment_id is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- The role is checked before the appointment is locked: a caller who is refused never waits on it or holds it.
  select ap.org_id into v_org from public.fh_appointments ap where ap.id = p_appointment_id;
  if v_org is null or not public.fh_is_org_manager(v_org) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select ap.id, ap.org_id, ap.client_id, ap.status, ap.call_outcome, t.location_mode into a
    from public.fh_appointments ap
    left join public.fh_booking_types t on t.id = ap.booking_type_id
   where ap.id = p_appointment_id and ap.org_id = v_org
   for update of ap;
  if a.id is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_outcome is null or p_outcome not in ('book_visit', 'quote_no_visit', 'not_fit') then
    raise exception 'unknown call outcome' using errcode = '22023';
  end if;
  if a.location_mode is distinct from 'phone' then
    raise exception 'only a booked phone call has an outcome' using errcode = '22023';
  end if;
  if a.status = 'cancelled' then
    raise exception 'this call was cancelled' using errcode = '22023';
  end if;

  if a.call_outcome is not null then
    if a.call_outcome <> p_outcome then
      raise exception 'this call already has an outcome: %', a.call_outcome using errcode = '55000';
    end if;
    v_already := true;
    select ar.id into v_run from public.fh_agent_runs ar
     where ar.org_id = a.org_id and ar.client_id = a.client_id and ar.input->>'appointment_id' = a.id::text
     order by ar.created_at
     limit 1;
  elsif p_outcome in ('book_visit', 'not_fit') then
    if p_outcome = 'book_visit' then
      v_instructions := 'The phone call went well, and the next step is a Free Estimate Visit at the property. '
        || 'Text the client to set it up: thank them for their time on the call, offer two or three of the available visit times, '
        || 'and book the one they choose. Do not mention price.';
      v_mode := case when exists (select 1 from public.fh_client_tags g where g.client_id = a.client_id and g.tag = 'owner_handling')
                     then 'draft' else 'auto' end;
    else
      v_instructions := 'After the phone call, this project is not a fit for us right now. '
        || 'Draft a short, polite text that thanks them for their time and lets them know we will not be able to take this one on. '
        || 'Keep it warm, give no reasons, do not mention price, and do not recommend or criticize any other company.';
      v_mode := 'draft';
    end if;
    -- With the engine off or no active lead qualifier no worker would ever run it: the owner acts himself.
    if public.fh_engine_enabled(a.org_id)
       and exists (select 1 from public.fh_agents g where g.org_id = a.org_id and g.key = 'lead_qualifier' and g.status = 'active') then
      v_run := public.fh_agent_request('lead_qualifier', a.client_id, v_instructions, null);
      update public.fh_agent_runs
         set mode = v_mode,
             input = coalesce(input, '{}'::jsonb) || jsonb_build_object('appointment_id', a.id, 'call_outcome', p_outcome),
             updated_at = now()
       where id = v_run;
    end if;
  end if;

  if not v_already then
    update public.fh_appointments set call_outcome = p_outcome, outcome_at = now() where id = a.id;
    if p_outcome = 'not_fit' then
      -- Not a fit: the client's open leads close as lost, so agents stop treating them as a lead.
      update public.fh_leads set status = 'lost', updated_at = now()
       where org_id = a.org_id and client_id = a.client_id and status = 'open';
    elsif p_outcome = 'quote_no_visit' then
      -- The owner quotes it himself: the client is his (owner_handling), and agents and workflows stop.
      perform public.fh_owner_takeover_internal(a.org_id, a.client_id, 'call_outcome');
    end if;
  end if;
  v_needs_owner := p_outcome in ('book_visit', 'not_fit') and v_run is null;

  if p_outcome = 'quote_no_visit' then
    select l.id into v_lead from public.fh_leads l
     where l.org_id = a.org_id and l.client_id = a.client_id and l.status = 'open'
     order by l.created_at desc
     limit 1;
  end if;
  return jsonb_strip_nulls(jsonb_build_object(
    'ok', true,
    'appointment_id', a.id,
    'outcome', p_outcome,
    'already', v_already,
    'needs_owner', v_needs_owner,
    'agent_run_id', v_run,
    'quote_path', case when p_outcome = 'quote_no_visit' then
                    case when v_lead is not null then '/quotes/new?lead=' || v_lead::text
                         else '/quotes/new?client=' || a.client_id::text end end));
end $function$;

revoke all on function public.fh_call_outcome(uuid, text) from public, anon, service_role;
grant execute on function public.fh_call_outcome(uuid, text) to authenticated;

CREATE OR REPLACE FUNCTION public.fh_automation_tick()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_dispatched int; v_advanced int; v_released int; v_queued int; v_campaigns int; v_calls int := 0; v_url text; v_secret text; v_req bigint;
begin
  v_campaigns := public.fh_campaigns_launch_due(20);
  v_dispatched := public.fh_dispatch_events(500);
  v_advanced := public.fh_advance_runs(200);
  -- a run that just got enqueued by dispatch should not wait a full minute
  v_advanced := v_advanced + public.fh_advance_runs(200);
  v_released := public.fh_outbox_release_holds();
  -- Booked phone calls starting now ring the owner. A failure here never stops the rest of the tick.
  begin
    v_calls := public.fh_dispatch_due_calls();
  exception when others then
    raise warning 'fh_dispatch_due_calls: %', sqlerrm;
  end;
  select count(*) into v_queued from public.fh_outbox o
   where o.status = 'queued' and o.next_attempt_at <= now()
     and (public.fh_engine_enabled(o.org_id)
          or exists (select 1 from public.fh_messages m where m.id = o.message_id and m.sent_by_kind = 'user'));

  if v_queued > 0 then
    select nullif(btrim(value),'') into v_url from public.fh_app_config where key = 'growth_worker_url';
    select nullif(btrim(value),'') into v_secret from public.fh_app_config where key = 'growth_worker_secret';
    if v_url is not null and v_secret is not null and exists (select 1 from pg_extension where extname = 'pg_net') then
      begin
        execute format('select net.http_post(url := %L, headers := %L::jsonb, body := %L::jsonb, timeout_milliseconds := 25000)',
          v_url, jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || v_secret)::text,
          jsonb_build_object('source','tick','queued', v_queued)::text) into v_req;
      exception when others then
        raise warning 'worker ping failed: %', sqlerrm;
      end;
    end if;
  end if;
  return jsonb_build_object('dispatched', v_dispatched, 'advanced', v_advanced, 'released', v_released, 'queued', v_queued, 'campaigns', v_campaigns, 'calls', v_calls, 'at', now());
end $function$;

revoke all on function public.fh_automation_tick() from public, anon, authenticated;
grant execute on function public.fh_automation_tick() to service_role;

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

-- The worker completes a job it skipped with a result carrying skipped
-- (automation-worker: a canceled, sent or delivered message, a booked call
-- past expires_at, already placed, or no longer booked). That sent nothing,
-- so the message keeps its status (or takes a message status the result
-- names) and no message.sent is emitted; the live body marked every such
-- message sent. Starting point: live_2026-12-01/fh_outbox_complete.sql (md5
-- in md5.json); every other line is kept.
CREATE OR REPLACE FUNCTION public.fh_outbox_complete(p_id uuid, p_ok boolean, p_result jsonb DEFAULT '{}'::jsonb, p_error text DEFAULT NULL::text, p_retryable boolean DEFAULT true)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare o record; v_backoff interval; v_skipped boolean := coalesce(p_result, '{}'::jsonb) ? 'skipped';
  v_call_start timestamptz;
begin
  select * into o from public.fh_outbox where id = p_id;
  if o.id is null then return; end if;
  -- A booked call's time, for a notice: expires_at less 10 minutes, else the appointment's start.
  if o.kind = 'call' and o.payload ? 'appointment_id' then
    begin
      v_call_start := (o.payload->>'expires_at')::timestamptz - interval '10 minutes';
    exception when others then
      v_call_start := null;
    end;
    if v_call_start is null then
      select ap.start_at into v_call_start from public.fh_appointments ap
       where ap.id = case when o.payload->>'appointment_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                          then (o.payload->>'appointment_id')::uuid end;
    end if;
  end if;
  if p_ok then
    update public.fh_outbox set status = 'done', result = coalesce(p_result,'{}'::jsonb), done_at = now(), locked_at = null, locked_by = null, last_error = null, updated_at = now() where id = p_id;
    -- A job the worker skipped (the message was canceled, already sent, or a booked call expired) sent
    -- nothing: the message keeps its status, or takes a message status the result names, and no
    -- message.sent is emitted.
    if o.message_id is not null and v_skipped then
      update public.fh_messages set status = p_result->>'status', updated_at = now()
       where id = o.message_id
         and p_result->>'status' in ('queued','held','sending','sent','delivered','undelivered','failed','received','read','canceled')
         and status is distinct from p_result->>'status';
      -- A booked call the worker found past its expires_at: the owners hear once, as when the tick cancels one.
      if o.kind = 'call' and p_result->>'skipped' = 'booked call expired' and o.payload ? 'appointment_id' then
        begin
          perform public.fh_booked_call_escalate(o.org_id, o.client_id, v_call_start, 'call_expired');
        exception when others then
          raise warning 'fh_outbox_complete: booked call %: %', o.id, sqlerrm;
        end;
      end if;
    end if;
    if o.message_id is not null and not v_skipped then
      update public.fh_messages
         set status = coalesce(p_result->>'status', 'sent'),
             provider = coalesce(p_result->>'provider', provider),
             provider_message_id = coalesce(p_result->>'provider_message_id', provider_message_id),
             provider_status = coalesce(p_result->>'provider_status', provider_status),
             sent_at = coalesce(sent_at, now()), hold_reason = null, error = null, updated_at = now()
       where id = o.message_id;
      perform public.fh_emit_event(o.org_id, 'message.sent', o.client_id, null,
        jsonb_build_object('message_id', o.message_id, 'kind', o.kind, 'run_id', o.run_id), 'outbox');
    end if;
    if o.run_id is not null then
      insert into public.fh_workflow_run_events (org_id, run_id, step_type, status, detail)
      values (o.org_id, o.run_id, o.kind, 'info', jsonb_build_object('outbox_id', o.id, 'sent', not v_skipped, 'result', coalesce(p_result,'{}'::jsonb)));
    end if;
  else
    -- A failure reported for a row that already finished (a lost reply after it completed) changes nothing:
    -- it is never queued again and never told twice.
    if o.status in ('done', 'canceled', 'failed') then return; end if;
    if p_retryable and o.attempts < o.max_attempts then
      v_backoff := make_interval(mins => (2 ^ least(o.attempts, 6))::int);
      update public.fh_outbox set status = 'queued', next_attempt_at = now() + v_backoff, last_error = p_error, locked_at = null, locked_by = null, updated_at = now() where id = p_id;
      if o.message_id is not null then
        update public.fh_messages set status = 'queued', error = p_error, updated_at = now() where id = o.message_id;
      end if;
    else
      update public.fh_outbox set status = 'failed', last_error = p_error, result = coalesce(p_result,'{}'::jsonb), locked_at = null, locked_by = null, done_at = now(), updated_at = now() where id = p_id;
      if o.message_id is not null then
        update public.fh_messages set status = 'failed', error = p_error, updated_at = now() where id = o.message_id;
        perform public.fh_emit_event(o.org_id, 'message.failed', o.client_id, null,
          jsonb_build_object('message_id', o.message_id, 'kind', o.kind, 'error', p_error, 'run_id', o.run_id), 'outbox');
      end if;
      if o.run_id is not null then
        insert into public.fh_workflow_run_events (org_id, run_id, step_type, status, detail)
        values (o.org_id, o.run_id, o.kind, 'error', jsonb_build_object('outbox_id', o.id, 'error', p_error));
      end if;
      if o.agent_run_id is not null then
        update public.fh_agent_runs set status = 'failed', error = p_error, updated_at = now() where id = o.agent_run_id and status in ('pending','running');
      end if;
      -- A booked call that failed for good did not ring the owner: the owners hear once.
      if o.kind = 'call' and o.payload ? 'appointment_id' then
        begin
          perform public.fh_booked_call_escalate(o.org_id, o.client_id, v_call_start, 'error');
        exception when others then
          raise warning 'fh_outbox_complete: booked call %: %', o.id, sqlerrm;
        end;
      end if;
    end if;
  end if;
end $function$;

revoke all on function public.fh_outbox_complete(uuid, boolean, jsonb, text, boolean) from public, anon, authenticated;
grant execute on function public.fh_outbox_complete(uuid, boolean, jsonb, text, boolean) to service_role;
