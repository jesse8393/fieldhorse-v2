-- Calls and visits on the owner's Google Calendar, and his busy times back
-- (docs/superpowers/plans/2026-11-30-parker-leads-phase-1.md, Task 8).
--
-- Every booked call and visit Fieldhorse makes goes on the Google Calendar the
-- company connected (Task 7: an fh_integrations row, provider google_calendar,
-- status connected, metadata.calendar_id, the refresh token in
-- fh_integration_secrets), and the busy times on that calendar keep call and
-- visit times from clashing with it. The automation worker does the Google
-- side (kinds gcal_event and gcal_busy); this file queues the work, stores the
-- busy times and makes the slot finder respect them.
--
-- An event carries only "Call: {client name}" or "Visit: {client name}", the
-- client address for a visit, and a link to the lead (Muse from Meta reads this
-- calendar; decided December 1 2026). Nothing here or in the worker puts a
-- phone number, email, note or summary in it, and the queued job carries only
-- the appointment id and what changed.
--
-- Needs 20261201093900_outbox_calendar_kinds first (fh_outbox has to allow the
-- kinds gcal_event and gcal_busy). This file refuses to run without it.
--
-- Starting points: fh_booking_slots from supabase/reference/live_2026-12-01
-- (pg_get_functiondef md5 74064d1d2bee6d4ca99fd6671b01548a, prosrc md5
-- 20b441eeead443cc888138ab0c47e14b, checked against production read only on
-- 2026-12-01), and fh_automation_tick from 20261201093000, the body production
-- runs since that was applied (prosrc md5 aff146f6633d8a5f872dd9e3ccb453f5,
-- checked the same way). Every line of both is kept; the changes are only
-- what is listed below.
--
-- Changed for every company
--   fh_booking_slots     skips a slot that overlaps a busy time in
--                        fh_calendar_busy (with the booking type's buffers,
--                        as for appointments), while that busy time is fresh:
--                        synced in the last 30 minutes. A sync that stops
--                        (a reconnect, Google down) never closes the calendar
--                        for good; after 30 minutes slots follow Fieldhorse's
--                        own appointments only. A company with no Google
--                        Calendar has no busy rows, so its slots are as before.
--   fh_automation_tick   queues one gcal_busy per connected company every 10
--                        minutes (fh_calendar_busy_enqueue), after the booked
--                        call dispatch and before counting the queue. A
--                        failure there is caught and never stops the tick. The
--                        result gains calendar (how many syncs it queued).
--   fh_appointments      after insert, or an update of start_at, end_at or
--                        status, queues one gcal_event job for a company whose
--                        Google Calendar is connected. Jobber's own mirrored
--                        visits (source jobber) are left out. A job still
--                        queued for the same appointment takes the change
--                        instead of a second job, so rapid changes never pile
--                        up. A change the calendar does not show (booked to
--                        confirmed, completed or no_show, notes, location) and
--                        anything on an appointment already cancelled queue
--                        nothing. The checks run first and open no
--                        subtransaction; only the outbox write is guarded, and
--                        a failure there is logged and never stops the
--                        appointment from saving.
--   fh_integrations      a signed in person adds or changes a connection row
--                        only as an owner, admin or manager of its company
--                        (two restrictive policies, as fh_outbox_office_roles
--                        in 20261201091000); reads stay as they are, so every
--                        member still sees whether the calendar is connected.
--                        Before, the permissive fh_integrations_own let any
--                        member, crew included, write the row (point the
--                        calendar elsewhere, mark it connected). Signed in
--                        users keep select, insert and update on the table and
--                        lose every other privilege, so no signed in person
--                        removes a connection row at all; no app path does
--                        (Task 7's connect and disconnect functions and this
--                        worker use the service role, and the mobile hub
--                        disconnects by an update). A restrictive policy for
--                        removing rows would name that command, which asks
--                        the owner to approve the file, so the privilege is
--                        taken away instead. The service role keeps all.
--
-- New
--   fh_calendar_busy     busy times read from Google: org_id, starts_at,
--                        ends_at, source, synced_at, plus id and active. Rows
--                        are reused, never removed: a sync updates the
--                        company's rows in place, adds any more it needs, and
--                        marks the rest inactive, in one transaction, so a
--                        reader sees the old set or the new one, never none.
--                        Members read their own company's rows; only the
--                        service role writes.
--   fh_calendar_busy_replace(org, busy, synced_at)
--                        the swap, for the service role (the worker's
--                        gcal_busy). Busy blocks are merged, trimmed to a day
--                        back and 22 days ahead, and the events Fieldhorse
--                        wrote there itself (fh_external_refs, entity
--                        gcal_event, not cancelled, at the times the worker
--                        wrote) are taken out, so a call is never counted
--                        twice: Fieldhorse's own appointments already block
--                        their slots by its own rules. One swap per company at
--                        a time, and a sync older than the one stored (on the
--                        busy rows or the connection's last_synced_at)
--                        changes nothing. A sync that works records
--                        last_synced_at and ends a stall. Returns how many
--                        busy blocks are stored, or null for an older sync.
--   fh_calendar_needs_reconnect(org, integration, reason)
--                        when Google refuses the stored grant (invalid_grant,
--                        a 401, no refresh token): the connection's status
--                        becomes expired with last_error "needs_reconnect:
--                        {reason}" (the live check on fh_integrations allows
--                        disconnected, connected, error and expired only;
--                        Settings reads expired as reconnect needed, and the
--                        Task 7 reconnect sets connected and clears
--                        last_error on the same row), and the owners get one
--                        escalation notice, which the owner alert path also
--                        texts. Only the call that moves it off connected
--                        notifies, so it happens once. Metadata is left as
--                        it is. Returns whether it did.
--   fh_calendar_busy_enqueue()
--                        the tick's step; the service role only. It also runs
--                        fh_calendar_sync_watch under the same try lock.
--   fh_calendar_sync_watch()
--                        a connected calendar (engine on) with no sync for
--                        over an hour, since the later of its last sync and
--                        its last connect: the owners get one escalation notice
--                        ("Google Calendar has not synced"), texted by the
--                        owner alert path outside quiet hours. Once per
--                        stall (metadata.sync_stale_notified_at); a sync
--                        that works clears it, and so does a reconnect
--                        (google-calendar-callback). Rows another session
--                        holds are passed over, never waited for.
--   fh_gcal_lease(outbox_id)
--                        one calendar write per appointment at a time: the
--                        worker asks just before writing to Google and puts
--                        the job back a minute later when refused.
--   fh_gcal_queue(org, client, appointment, op, delay)
--                        queues one gcal_event or hands the change to the job
--                        still waiting for that appointment; the trigger and
--                        the resync share it.
--   fh_gcal_resync(org)  called by google-calendar-callback right after a
--                        connect or reconnect: one write for every booked or
--                        confirmed appointment not over yet (Jobber visits
--                        aside), so changes made while not connected reach
--                        the calendar. Service role only.
--   fh_calendar_time(text)
--                        a time from Google or a stored reference, or null
--                        when it does not read as one, so one bad value is
--                        skipped instead of stopping every sync.
--
-- No statement here removes anything, and the file applies twice. It waits at
-- most 5 seconds for any lock, then gives up untouched.

set lock_timeout = '5s';

do $guard$
begin
  if exists (select 1 from pg_constraint c
              where c.conrelid = 'public.fh_outbox'::regclass and c.contype = 'c'
                and pg_get_constraintdef(c.oid) ~ '\mkind\M'
                and (pg_get_constraintdef(c.oid) !~ '''gcal_event''' or pg_get_constraintdef(c.oid) !~ '''gcal_busy''')) then
    raise exception 'Apply 20261201093900_outbox_calendar_kinds first: fh_outbox does not allow the kinds gcal_event and gcal_busy yet.';
  end if;
end $guard$;

create table if not exists public.fh_calendar_busy (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  source text not null default 'google_calendar',
  synced_at timestamptz not null default now(),
  active boolean not null default true,
  constraint fh_calendar_busy_span_check check (ends_at > starts_at)
);

comment on table public.fh_calendar_busy is
  'Busy times read from the company''s Google Calendar (times only). A row counts while active and synced in the last 30 minutes. Rows are reused by fh_calendar_busy_replace, never removed.';

-- The slot finder's lookup: one company, busy times starting before a slot ends.
create index if not exists fh_calendar_busy_slot_idx on public.fh_calendar_busy (org_id, starts_at) include (ends_at, synced_at) where active;
-- The swap's own read of the company's rows and newest sync.
create index if not exists fh_calendar_busy_org_idx on public.fh_calendar_busy (org_id, synced_at);

alter table public.fh_calendar_busy enable row level security;
revoke all on public.fh_calendar_busy from public, anon, authenticated, service_role;
grant select on public.fh_calendar_busy to authenticated;
grant select, insert, update on public.fh_calendar_busy to service_role;
do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'fh_calendar_busy' and policyname = 'fh_calendar_busy_read'
  ) then
    create policy fh_calendar_busy_read on public.fh_calendar_busy for select to authenticated
      using (org_id in (select public.auth_user_org_ids()));
  end if;
end $$;

-- Owners, admins and managers only, for any signed in change to a connection
-- row; reads are untouched. See "Changed for every company" above.
revoke all on public.fh_integrations from authenticated;
grant select, insert, update on public.fh_integrations to authenticated;
do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'fh_integrations' and policyname = 'fh_integrations_managers_insert'
  ) then
    create policy fh_integrations_managers_insert on public.fh_integrations as restrictive for insert to authenticated
      with check (public.fh_is_org_manager(org_id));
  end if;
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'fh_integrations' and policyname = 'fh_integrations_managers_update'
  ) then
    create policy fh_integrations_managers_update on public.fh_integrations as restrictive for update to authenticated
      using (public.fh_is_org_manager(org_id)) with check (public.fh_is_org_manager(org_id));
  end if;
end $$;

-- A queued calendar write for one appointment, found by the trigger to take a
-- later change; and the tick's look for a recent busy sync.
create index if not exists fh_outbox_gcal_event_idx on public.fh_outbox ((payload->>'appointment_id'))
  where kind = 'gcal_event' and status = 'queued';
create index if not exists fh_outbox_gcal_busy_idx on public.fh_outbox (org_id, created_at)
  where kind = 'gcal_busy';
-- Jobs still waiting or running, by company and kind: the tick's check for a
-- busy sync in flight and the calendar lease read these, never the done ones.
create index if not exists fh_outbox_org_pending_idx on public.fh_outbox (org_id, kind)
  where status in ('queued', 'held', 'processing');

-- A time from Google or from a stored reference, or null when it does not read as one.
create or replace function public.fh_calendar_time(p_value text)
returns timestamptz
language plpgsql stable
set search_path = pg_catalog, public
as $function$
begin
  if p_value is null or p_value !~ '^\d{4}-\d\d-\d\dT' then
    return null;
  end if;
  return p_value::timestamptz;
exception when others then
  return null;
end $function$;

create or replace function public.fh_calendar_busy_replace(p_org_id uuid, p_busy jsonb, p_synced_at timestamptz default null)
returns integer
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  v_at timestamptz := coalesce(p_synced_at, now());
  v_integration uuid; v_last timestamptz;
  v_starts timestamptz[]; v_ends timestamptz[]; v_ids uuid[];
  v_n integer; v_have integer;
begin
  if p_org_id is null then
    raise exception 'company required' using errcode = '22023';
  end if;
  -- One swap per company at a time; a sync older than the one stored, on the busy rows or on
  -- the connection (a slow worker finishing late), changes nothing.
  perform pg_advisory_xact_lock(hashtextextended('fh_calendar_busy:' || p_org_id::text, 0));
  select i.id, i.last_synced_at into v_integration, v_last from public.fh_integrations i
   where i.org_id = p_org_id and i.provider = 'google_calendar';
  if v_last > v_at or exists (select 1 from public.fh_calendar_busy b where b.org_id = p_org_id and b.synced_at > v_at) then
    return null;
  end if;

  with given as (
    -- Google's busy blocks, a day back to 22 days ahead; a block with no length, or times
    -- that do not read as times, is skipped.
    select tstzrange(greatest(t.s, v_at - interval '1 day'), least(t.e, v_at + interval '22 days'), '[)') as r
      from (select public.fh_calendar_time(e->>'start') as s, public.fh_calendar_time(e->>'end') as e
              from jsonb_array_elements(case when jsonb_typeof(p_busy) = 'array' then p_busy else '[]'::jsonb end) as e
             where jsonb_typeof(e) = 'object') as t
     where t.e > t.s and t.e > v_at - interval '1 day' and t.s < v_at + interval '22 days'
  ), ours as (
    -- The events this company's worker wrote there, at the times it wrote them. A reference
    -- whose times do not read as times is passed over, never an error that stops every sync.
    select tstzrange(t.s, t.e, '[)') as r
      from (select public.fh_calendar_time(f.raw->>'start') as s, public.fh_calendar_time(f.raw->>'end') as e
              from public.fh_external_refs f
             where f.integration_id = v_integration and f.org_id = p_org_id and f.entity = 'gcal_event'
               and coalesce(f.raw->>'status', '') <> 'cancelled') as t
     where t.e > t.s
  ), busy as (
    select x
      from unnest(coalesce((select range_agg(g.r) from given g), '{}'::tstzmultirange)
                  - coalesce((select range_agg(o.r) from ours o), '{}'::tstzmultirange)) as x
     order by lower(x)
     limit 1000
  )
  select coalesce(array_agg(lower(x) order by lower(x)), '{}'), coalesce(array_agg(upper(x) order by lower(x)), '{}')
    into v_starts, v_ends
    from busy;
  v_n := cardinality(v_starts);

  select coalesce(array_agg(b.id order by b.id), '{}') into v_ids
    from public.fh_calendar_busy b where b.org_id = p_org_id;
  v_have := cardinality(v_ids);
  -- The company's rows take the new blocks in place, more are added when needed,
  -- and the rest are marked inactive: one transaction, nothing removed.
  update public.fh_calendar_busy b
     set starts_at = v_starts[n.i], ends_at = v_ends[n.i], source = 'google_calendar', synced_at = v_at, active = true
    from generate_series(1, least(v_n, v_have)) as n(i)
   where b.id = v_ids[n.i];
  insert into public.fh_calendar_busy (org_id, starts_at, ends_at, source, synced_at, active)
  select p_org_id, v_starts[n.i], v_ends[n.i], 'google_calendar', v_at, true
    from generate_series(v_have + 1, v_n) as n(i);
  update public.fh_calendar_busy b
     set active = false, synced_at = v_at
   where b.id = any (v_ids[v_n + 1 : v_have]);

  -- A sync that works ends a stall: the next one tells the owners again (fh_calendar_sync_watch).
  update public.fh_integrations
     set last_synced_at = v_at, metadata = coalesce(metadata, '{}'::jsonb) - 'sync_stale_notified_at'
   where id = v_integration;
  return v_n;
end $function$;

-- Google refused the stored grant: the owner has to connect the calendar again.
create or replace function public.fh_calendar_needs_reconnect(p_org_id uuid, p_integration_id uuid, p_reason text)
returns boolean
language plpgsql
set search_path = pg_catalog, public
as $function$
declare v_id uuid;
begin
  update public.fh_integrations
     set status = 'expired',
         last_error = left('needs_reconnect: ' || coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Google refused the connection'), 200),
         updated_at = now()
   where id = p_integration_id and org_id = p_org_id and provider = 'google_calendar' and status = 'connected'
  returning id into v_id;
  if v_id is null then
    return false;
  end if;
  perform public.fh_notify_org(p_org_id, 'escalation', 'Google Calendar needs to be reconnected',
    'Fieldhorse can no longer put calls and visits on your Google Calendar or read your busy times, so new call times may clash with it. Open Settings and connect it again.',
    '/settings', 'owners');
  return true;
end $function$;

-- A connected calendar whose busy times have not synced for over an hour
-- (since the later of its last sync and its last connect, so a reconnect
-- starts the hour again): the owners get one escalation
-- notice, which the owner alert path texts outside quiet hours. One notice per
-- stall: metadata.sync_stale_notified_at marks it, and a sync that works
-- clears it (fh_calendar_busy_replace). Only for a company with the engine on,
-- where the booking page and agents offer times; a connection needing a
-- reconnect already told them.
create or replace function public.fh_calendar_sync_watch()
returns integer
language plpgsql
set search_path = pg_catalog, public
as $function$
declare r record; v_n integer := 0;
begin
  -- Rows another session holds (a reconnect, a sync) are passed over, never waited for; the next tick sees them.
  for r in
    update public.fh_integrations i
       set metadata = coalesce(i.metadata, '{}'::jsonb) || jsonb_build_object('sync_stale_notified_at', now())
     where i.id in (select j.id from public.fh_integrations j
                     where j.provider = 'google_calendar' and j.status = 'connected' and j.org_id is not null
                       and coalesce(greatest(j.last_synced_at, j.connected_at), j.updated_at) < now() - interval '1 hour'
                       and not (coalesce(j.metadata, '{}'::jsonb) ? 'sync_stale_notified_at')
                       and public.fh_engine_enabled(j.org_id)
                     for update skip locked)
    returning i.org_id
  loop
    perform public.fh_notify_org(r.org_id, 'escalation', 'Google Calendar has not synced',
      'Busy times from your Google Calendar have not reached Fieldhorse for over an hour, so new call times may clash with it. Fieldhorse keeps trying. If this stays, open Settings and reconnect.',
      '/settings', 'owners');
    v_n := v_n + 1;
  end loop;
  return v_n;
end $function$;

-- One busy sync per connected company every 10 minutes, and never a second
-- while one is waiting or running. Two ticks at once: the second skips. The
-- stale sync watch runs here too, under the same lock.
create or replace function public.fh_calendar_busy_enqueue()
returns integer
language plpgsql
set search_path = pg_catalog, public
as $function$
declare v_n integer;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('fh_calendar_busy_enqueue', 0)) then
    return 0;
  end if;
  insert into public.fh_outbox (org_id, kind, payload, max_attempts)
  select i.org_id, 'gcal_busy', jsonb_build_object('integration_id', i.id), 3
    from public.fh_integrations i
   where i.provider = 'google_calendar' and i.status = 'connected' and i.org_id is not null
     and not exists (select 1 from public.fh_outbox o
                      where o.org_id = i.org_id and o.kind = 'gcal_busy' and o.status in ('queued', 'held', 'processing'))
     and not exists (select 1 from public.fh_outbox o
                      where o.org_id = i.org_id and o.kind = 'gcal_busy' and o.created_at > now() - interval '10 minutes');
  get diagnostics v_n = row_count;
  begin
    perform public.fh_calendar_sync_watch();
  exception when others then
    raise warning 'fh_calendar_sync_watch: %', sqlerrm;
  end;
  return v_n;
end $function$;

-- Queues one calendar write for an appointment, or hands the change to the
-- job still waiting for it, so one appointment never piles up jobs. op says
-- what changed (insert, patch or cancel); the worker's gcal_event reads the
-- appointment as it is when the job runs. A first write stays a first write
-- until it reaches Google, and a resync's insert never overrides what a
-- waiting job already says. A new job is due after p_delay (a resync spreads
-- its jobs out). Returns true when a new job was made.
create or replace function public.fh_gcal_queue(p_org_id uuid, p_client_id uuid, p_appointment_id uuid, p_op text,
  p_delay interval default interval '0 seconds')
returns boolean
language plpgsql
set search_path = pg_catalog, public
as $function$
declare v_box record;
begin
  select o.id, o.payload->>'op' as op into v_box
    from public.fh_outbox o
   where o.kind = 'gcal_event' and o.status = 'queued' and o.payload->>'appointment_id' = p_appointment_id::text and o.org_id = p_org_id
   order by o.created_at, o.id
   limit 1
   for update;
  if v_box.id is not null then
    update public.fh_outbox
       set payload = payload || jsonb_build_object('op', case when p_op = 'insert' and v_box.op is not null then v_box.op
                                                              when p_op = 'patch' and v_box.op = 'insert' then 'insert'
                                                              else p_op end),
           updated_at = now()
     where id = v_box.id;
    return false;
  end if;
  insert into public.fh_outbox (org_id, kind, client_id, payload, next_attempt_at)
  values (p_org_id, 'gcal_event', p_client_id, jsonb_build_object('appointment_id', p_appointment_id, 'op', p_op),
          now() + coalesce(p_delay, interval '0 seconds'));
  return true;
end $function$;

-- After a company connects or reconnects its calendar (google-calendar-callback):
-- one write for every booked or confirmed appointment not over yet, Jobber's
-- visits aside, so nothing changed while it was not connected is missed. A job
-- still waiting for an appointment takes it instead of a second one. The new
-- jobs come due one second apart, starting a second from now, so a burst never
-- sits ahead of other companies' texts. Nothing for a company that is not
-- connected. Returns how many new jobs it made.
create or replace function public.fh_gcal_resync(p_org_id uuid)
returns integer
language plpgsql
set search_path = pg_catalog, public
as $function$
declare r record; v_n integer := 0;
begin
  if p_org_id is null or not exists (select 1 from public.fh_integrations i
                                      where i.org_id = p_org_id and i.provider = 'google_calendar' and i.status = 'connected') then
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
  return v_n;
end $function$;

-- One calendar write per appointment at a time. A gcal_event job the worker
-- holds (processing) asks for its appointment's lease just before it writes to
-- Google. Granted when no other gcal_event job for that appointment holds one
-- (processing, leased in the last 10 minutes, the worker's lock window);
-- refused otherwise, and the worker puts the job back a minute later. Asking
-- again keeps it. The lease ends with the job (done, failed, or back in the
-- queue). Calls for one appointment are serialized, so two workers never both
-- get it.
create or replace function public.fh_gcal_lease(p_outbox_id uuid)
returns boolean
language plpgsql
set search_path = pg_catalog, public
as $function$
declare o record;
begin
  select b.id, b.org_id, b.kind, b.status, b.payload->>'appointment_id' as appointment_id into o
    from public.fh_outbox b where b.id = p_outbox_id;
  if o.id is null or o.kind <> 'gcal_event' or o.status <> 'processing' or o.appointment_id is null then
    return false;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fh_gcal_lease:' || o.appointment_id, 0));
  if exists (select 1 from public.fh_outbox b
              where b.org_id = o.org_id and b.kind = 'gcal_event' and b.status = 'processing' and b.id <> o.id
                and b.payload->>'appointment_id' = o.appointment_id
                and public.fh_calendar_time(b.payload->>'lease_at') > now() - interval '10 minutes') then
    return false;
  end if;
  update public.fh_outbox set payload = payload || jsonb_build_object('lease_at', now()), updated_at = now() where id = o.id;
  return true;
end $function$;

-- The appointment trigger. The status, time and connection checks come first
-- and open no subtransaction, so a bulk update of a company with no calendar
-- costs nothing extra; only the outbox write is guarded, and a failure there
-- is logged and never stops the appointment from saving.
create or replace function public.fh_appointments_gcal_enqueue()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public
as $function$
declare
  v_live boolean := new.status not in ('cancelled', 'rescheduled');
  v_was_live boolean;
  v_op text;
begin
  if tg_op = 'INSERT' then
    if not v_live then return null; end if;
    v_op := 'insert';
  else
    v_was_live := old.status not in ('cancelled', 'rescheduled');
    if v_live and v_was_live then
      -- booked, confirmed, completed and no_show look the same on the calendar.
      if new.start_at is not distinct from old.start_at and new.end_at is not distinct from old.end_at then return null; end if;
      v_op := 'patch';
    elsif v_live then
      v_op := 'patch';
    elsif v_was_live then
      v_op := 'cancel';
    else
      return null;
    end if;
  end if;
  if not exists (select 1 from public.fh_integrations i
                  where i.org_id = new.org_id and i.provider = 'google_calendar' and i.status = 'connected') then
    return null;
  end if;
  begin
    perform public.fh_gcal_queue(new.org_id, new.client_id, new.id, v_op);
  exception when others then
    raise warning 'fh_appointments_gcal_enqueue: appointment %: %', new.id, sqlerrm;
  end;
  return null;
end $function$;

create or replace trigger fh_appointments_gcal_trg
  after insert or update of start_at, end_at, status on public.fh_appointments
  for each row
  when (new.source is distinct from 'jobber')
  execute function public.fh_appointments_gcal_enqueue();

-- Busy times on the company's Google Calendar close a slot too. Starting point:
-- live_2026-12-01/fh_booking_slots.sql; the only change is the second not exists.
CREATE OR REPLACE FUNCTION public.fh_booking_slots(p_org_public_key text, p_type_key text, p_from date DEFAULT NULL::date, p_days integer DEFAULT 14)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_org uuid; t public.fh_booking_types; v_tz text; v_day date; v_end_day date; w jsonb; v_ws time; v_we time;
  v_start timestamptz; v_slot_end timestamptz; v_step interval; v_dur interval; v_min_start timestamptz;
  v_out jsonb := '[]'::jsonb; v_day_count int; v_taken int; v_before interval; v_after interval;
begin
  select org_id into v_org from public.fh_org_settings where public_key = p_org_public_key and engine_enabled;
  if v_org is null then return jsonb_build_object('error','unknown org'); end if;
  select * into t from public.fh_booking_types where org_id = v_org and key = p_type_key and status = 'active';
  if t.id is null then return jsonb_build_object('error','unknown booking type'); end if;
  v_tz := public.fh_org_tz(v_org);
  v_dur := make_interval(mins => t.duration_min);
  v_step := make_interval(mins => coalesce(t.slot_interval_min, t.duration_min));
  v_before := make_interval(mins => t.buffer_before_min);
  v_after := make_interval(mins => t.buffer_after_min);
  v_min_start := now() + make_interval(hours => t.min_notice_hours);
  v_day := coalesce(p_from, (now() at time zone v_tz)::date);
  v_end_day := least(v_day + greatest(1, least(p_days, 60)), (now() at time zone v_tz)::date + t.max_days_ahead);

  while v_day <= v_end_day loop
    v_day_count := 0;
    select count(*) into v_taken from public.fh_appointments a
     where a.org_id = v_org and a.booking_type_id = t.id and a.status in ('booked','confirmed')
       and (a.start_at at time zone v_tz)::date = v_day;
    for w in select * from jsonb_array_elements(public.fh_booking_windows(v_org, t, v_day)) loop
      v_ws := (w->>0)::time; v_we := (w->>1)::time;
      v_start := (v_day + v_ws) at time zone v_tz;
      while v_start + v_dur <= (v_day + v_we) at time zone v_tz loop
        v_slot_end := v_start + v_dur;
        if v_start >= v_min_start and (v_taken + v_day_count) < t.max_per_day then
          if not exists (
            select 1 from public.fh_appointments a
             where a.org_id = v_org and a.status in ('booked','confirmed')
               and (array_length(t.assigned_user_ids,1) is null or a.assigned_to is null or a.assigned_to = any (t.assigned_user_ids))
               and a.start_at < v_slot_end + v_after and a.end_at > v_start - v_before
          ) and not exists (
            -- Busy times from the company's Google Calendar, while fresh (synced in the last 30 minutes),
            -- less the events Fieldhorse wrote there itself (fh_calendar_busy_replace leaves those out).
            select 1 from public.fh_calendar_busy b
             where b.org_id = v_org and b.active and b.synced_at > now() - interval '30 minutes'
               and b.starts_at < v_slot_end + v_after and b.ends_at > v_start - v_before
          ) and (not t.block_on_schedule or not exists (
            select 1 from public.fh_schedule s
             where s.org_id = v_org and s.assigned_to = any (t.assigned_user_ids)
               and s.start_at < v_slot_end + v_after and s.end_at > v_start - v_before
          )) then
            v_out := v_out || jsonb_build_object('start', v_start, 'end', v_slot_end, 'day', v_day, 'label', to_char(v_start at time zone v_tz, 'Dy Mon DD, HH12:MI AM'));
            v_day_count := v_day_count + 1;
          end if;
        end if;
        v_start := v_start + v_step;
      end loop;
    end loop;
    v_day := v_day + 1;
  end loop;
  return jsonb_build_object('timezone', v_tz, 'type', jsonb_build_object('key', t.key, 'name', t.name, 'duration_min', t.duration_min, 'description', t.description, 'location_mode', t.location_mode), 'slots', v_out);
end $function$
;

-- The tick queues the busy syncs. Starting point: the fh_automation_tick in
-- 20261201093000_call_booking_and_bridge.sql (production's body since it was
-- applied); the only change is the fh_calendar_busy_enqueue step and the
-- calendar count in the result.
CREATE OR REPLACE FUNCTION public.fh_automation_tick()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_dispatched int; v_advanced int; v_released int; v_queued int; v_campaigns int; v_calls int := 0; v_calendar int := 0; v_url text; v_secret text; v_req bigint;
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
  -- Busy times from each connected Google Calendar, every 10 minutes. A failure here never stops the rest of the tick.
  begin
    v_calendar := public.fh_calendar_busy_enqueue();
  exception when others then
    raise warning 'fh_calendar_busy_enqueue: %', sqlerrm;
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
  return jsonb_build_object('dispatched', v_dispatched, 'advanced', v_advanced, 'released', v_released, 'queued', v_queued, 'campaigns', v_campaigns, 'calls', v_calls, 'calendar', v_calendar, 'at', now());
end $function$;

revoke all on function public.fh_gcal_queue(uuid, uuid, uuid, text, interval) from public, anon, authenticated;
grant execute on function public.fh_gcal_queue(uuid, uuid, uuid, text, interval) to service_role;
revoke all on function public.fh_gcal_lease(uuid) from public, anon, authenticated;
grant execute on function public.fh_gcal_lease(uuid) to service_role;
revoke all on function public.fh_gcal_resync(uuid) from public, anon, authenticated;
grant execute on function public.fh_gcal_resync(uuid) to service_role;
revoke all on function public.fh_calendar_sync_watch() from public, anon, authenticated;
grant execute on function public.fh_calendar_sync_watch() to service_role;
revoke all on function public.fh_calendar_time(text) from public, anon, authenticated;
grant execute on function public.fh_calendar_time(text) to service_role;
revoke all on function public.fh_calendar_busy_replace(uuid, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.fh_calendar_busy_replace(uuid, jsonb, timestamptz) to service_role;
revoke all on function public.fh_calendar_needs_reconnect(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.fh_calendar_needs_reconnect(uuid, uuid, text) to service_role;
revoke all on function public.fh_calendar_busy_enqueue() from public, anon, authenticated;
grant execute on function public.fh_calendar_busy_enqueue() to service_role;
revoke all on function public.fh_appointments_gcal_enqueue() from public, anon, authenticated;
grant execute on function public.fh_appointments_gcal_enqueue() to service_role;
revoke all on function public.fh_booking_slots(text, text, date, integer) from public, anon, authenticated;
grant execute on function public.fh_booking_slots(text, text, date, integer) to service_role;
revoke all on function public.fh_automation_tick() from public, anon, authenticated;
grant execute on function public.fh_automation_tick() to service_role;
