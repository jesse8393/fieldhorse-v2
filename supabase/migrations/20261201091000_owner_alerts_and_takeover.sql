-- Known parties, owner alert texts, takeover, and opt outs kept by phone
-- (docs/superpowers/plans/2026-11-30-parker-leads-phase-1.md, Task 2).
--
-- Jesse hears about every new lead, escalation and draft by a text on his own
-- phone, sent from the office line, with a link into Fieldhorse. A burst of
-- notices about one client becomes one text. Texts wait out his quiet hours.
-- When he takes a lead over (a reply of 1, the "I've got this one" button, or
-- any text he sends that lead from Fieldhorse) the agents and workflows stop
-- on that client for good.
--
-- Owner alerts live only in the outbox: one fh_outbox row of kind sms with no
-- message, its text in the payload (owner_alert true). They never touch
-- fh_messages, so they never show in a customer thread or history. The
-- automation worker sends such a row straight from its payload.
--
-- Starting points: the live bodies in supabase/reference/live_2026-12-01
-- (fh_message_hold.sql, fh_consent_set.sql, fh_outbox_release_holds.sql; md5
-- in md5.json) and the fh_client_ctx body of 20261201090000, which production
-- runs since it was applied (prosrc md5 4a079a62393d38cf1b80ef6e7193181c).
-- Every other line of those bodies is unchanged.
--
-- Changed for every company
--   fh_message_hold    an SMS to a client is also held as opted_out when that
--                      phone is on fh_opt_out_phones for the company. It now
--                      runs only inside the server (no longer for anon or
--                      signed in callers; nothing in the app calls it).
--   fh_consent_set     a text opt out also lands on fh_opt_out_phones; only the
--                      person texting START (through the service role) lifts it.
--   fh_outbox_release_holds
--                      also cancels an owner alert still queued 12 hours after
--                      it was due (after quiet hours, not when it was made).
--   fh_outbox          a restrictive policy: crew and foremen read no outbox
--                      rows, so they never see owner alert texts. Owners, admins
--                      and managers read as before (client merge reads it).
--   fh_client_ctx      client gains known_party.
--   fh_notifications   a row of kind new_lead, escalation, ai_draft, missed_call,
--                      voicemail or appointment written by the server (never by a
--                      signed in person) queues an owner alert. Nothing is queued
--                      for a company with no owner_alert_phone, which is every
--                      company until one is set.
--   fh_messages        an outbound text a team member sends to a client with an
--                      open lead takes that client over (agents stop). If that
--                      fails, the text still goes and the owner is told.
--
-- New
--   fh_org_settings.owner_alert_phone, owner_alert_quiet_start (21:00),
--   owner_alert_quiet_end (07:00)
--   fh_owner_alerts                 one row per owner alert, with its outbox row
--   fh_opt_out_phones               text opt outs by company and phone, never removed by the app
--   fh_owner_alert_quiet_until(org, at)
--   fh_known_party(org, phone)      owner, sub, partner, client or null
--   fh_owner_alert(org, client, kind, text, link)        returns the outbox row id
--   fh_owner_takeover_internal(org, client, source)      service role and the trigger
--   fh_owner_takeover(org, client, source)               signed in owner, admin or manager only
--
-- No statement here removes anything. Grants are restated for every new or
-- changed function: the service role only, except fh_owner_takeover, which is
-- for signed in people and checks their role itself.

alter table public.fh_org_settings
  add column if not exists owner_alert_phone text,
  add column if not exists owner_alert_quiet_start time not null default '21:00',
  add column if not exists owner_alert_quiet_end time not null default '07:00';

-- One row per owner alert. client_id names the client the alert is about, so a
-- reply of 1 can take over the latest one. No references: rows outlive their
-- client and company, like fh_native_push_tokens.
create table if not exists public.fh_owner_alerts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  client_id uuid,
  kind text not null,
  link text,
  outbox_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists fh_owner_alerts_org_created_idx on public.fh_owner_alerts (org_id, created_at desc);
create index if not exists fh_owner_alerts_client_idx on public.fh_owner_alerts (org_id, kind, client_id, created_at desc);
create index if not exists fh_owner_alerts_link_idx on public.fh_owner_alerts (org_id, kind, link, created_at desc);
alter table public.fh_owner_alerts enable row level security;
revoke all on public.fh_owner_alerts from public, anon, authenticated, service_role;
grant select, insert, update on public.fh_owner_alerts to service_role;

-- Text opt outs by company and phone. A row stays for good; restarted_at is set
-- only when the person texts START, and cleared when they text STOP again.
create table if not exists public.fh_opt_out_phones (
  org_id uuid not null,
  phone_e164 text not null,
  created_at timestamptz not null default now(),
  restarted_at timestamptz,
  primary key (org_id, phone_e164)
);
alter table public.fh_opt_out_phones enable row level security;
revoke all on public.fh_opt_out_phones from public, anon, authenticated, service_role;
grant select, insert, update on public.fh_opt_out_phones to service_role;

-- Opt outs recorded before this migration.
insert into public.fh_opt_out_phones (org_id, phone_e164, created_at)
select c.org_id, public.fh_normalize_phone(c.phone), coalesce(k.sms_updated_at, k.updated_at, now())
  from public.fh_consent k
  join public.fh_clients c on c.id = k.client_id
 where k.sms_status = 'opted_out' and c.org_id is not null and public.fh_normalize_phone(c.phone) is not null
on conflict (org_id, phone_e164) do nothing;

-- Speeds up takeover and the list of runs waiting on the owner.
create index if not exists fh_agent_runs_client_status_idx on public.fh_agent_runs (client_id, status);

-- Owner alert texts sit in fh_outbox payloads. Crew and foremen read no outbox
-- rows; owners, admins and managers read as before (fh_outbox_read still
-- limits everyone to their own companies). Made once.
do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'fh_outbox' and policyname = 'fh_outbox_office_roles'
  ) then
    create policy fh_outbox_office_roles on public.fh_outbox as restrictive for all to authenticated
      using (public.fh_money_visible(org_id)) with check (public.fh_money_visible(org_id));
  end if;
end $$;

-- When the owner's quiet hours end, or null outside them. The window may cross
-- midnight; the same start and end means no quiet hours.
create or replace function public.fh_owner_alert_quiet_until(p_org_id uuid, p_at timestamptz default now())
returns timestamptz
language plpgsql stable
set search_path = pg_catalog, public
as $function$
declare
  v_tz text; v_start time; v_end time; v_local timestamp; v_time time; v_day date;
begin
  select coalesce(s.timezone, 'America/Chicago'), s.owner_alert_quiet_start, s.owner_alert_quiet_end
    into v_tz, v_start, v_end
    from public.fh_org_settings s where s.org_id = p_org_id;
  if v_start is null or v_end is null or v_start = v_end then return null; end if;
  v_local := p_at at time zone v_tz;
  v_time := v_local::time;
  v_day := v_local::date;
  if v_start < v_end then
    if v_time >= v_start and v_time < v_end then return (v_day + v_end) at time zone v_tz; end if;
    return null;
  end if;
  if v_time >= v_start then return ((v_day + 1) + v_end) at time zone v_tz; end if;
  if v_time < v_end then return (v_day + v_end) at time zone v_tz; end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.fh_message_hold(p_org_id uuid, p_client_id uuid, p_channel text, p_purpose text, p_immediate boolean, p_phone_number_id uuid, OUT hold_reason text, OUT retry_at timestamp with time zone)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_set record; v_cons record; v_num record; v_today_count int; v_client record;
begin
  hold_reason := null; retry_at := null;
  select * into v_set from public.fh_org_settings where org_id = p_org_id;
  select * into v_cons from public.fh_consent where client_id = p_client_id;
  select * into v_client from public.fh_clients where id = p_client_id;

  if coalesce(v_cons.dnd_all, false) then hold_reason := 'dnd'; return; end if;

  if p_channel in ('sms','mms') then
    if public.fh_normalize_phone(v_client.phone) is null then hold_reason := 'no_phone'; return; end if;
    -- An opt out is also kept by phone for the company, so it outlives a client merge or removal.
    if coalesce(v_cons.sms_status,'unknown') = 'opted_out'
       or exists (select 1 from public.fh_opt_out_phones o
                   where o.org_id = p_org_id and o.phone_e164 = public.fh_normalize_phone(v_client.phone) and o.restarted_at is null) then
      hold_reason := 'opted_out'; return;
    end if;
    if p_purpose = 'marketing' and coalesce(v_set.sms_policy,'strict') = 'strict' and coalesce(v_cons.sms_status,'unknown') <> 'opted_in' then
      hold_reason := 'consent_required'; return;
    end if;
    if p_phone_number_id is null then hold_reason := 'no_number'; return; end if;
    select * into v_num from public.fh_phone_numbers where id = p_phone_number_id;
    if v_num.id is null or v_num.status <> 'active' then hold_reason := 'no_number'; return; end if;
    if v_num.sms_status <> 'approved' then hold_reason := 'a2p_pending'; return; end if;
    if not p_immediate and coalesce(v_set.hold_all_outside_window, true) and not public.fh_in_send_window(p_org_id) then
      hold_reason := 'quiet_hours'; retry_at := public.fh_next_send_window_start(p_org_id); return;
    end if;
    select count(*) into v_today_count from public.fh_messages m
     where m.phone_number_id = p_phone_number_id and m.direction = 'outbound' and m.channel in ('sms','mms')
       and m.status in ('sending','sent','delivered') and m.created_at >= date_trunc('day', now() at time zone coalesce(v_set.timezone,'America/Chicago')) at time zone coalesce(v_set.timezone,'America/Chicago');
    if v_today_count >= coalesce(v_num.daily_sms_cap, 1000) then
      hold_reason := 'daily_cap'; retry_at := public.fh_next_send_window_start(p_org_id); return;
    end if;
    return;
  end if;

  if p_channel = 'email' then
    if public.fh_normalize_email(v_client.email) is null then hold_reason := 'no_email'; return; end if;
    if coalesce(v_cons.email_status,'unknown') = 'opted_out' then hold_reason := 'opted_out'; return; end if;
    if v_set.default_from_email is null and not exists (select 1 from public.fh_channels c where c.org_id = p_org_id and c.kind = 'email' and c.status = 'active') then
      hold_reason := 'no_channel'; return;
    end if;
    return;
  end if;

  if p_channel in ('messenger','instagram') then
    if not exists (select 1 from public.fh_client_fields f where f.client_id = p_client_id and f.key = p_channel || '_psid') then
      hold_reason := 'no_channel'; return;
    end if;
    if not exists (select 1 from public.fh_channels c where c.org_id = p_org_id and c.kind = 'messenger' and c.status = 'active') then
      hold_reason := 'no_channel'; return;
    end if;
    return;
  end if;

  if p_channel in ('call','voice_drop') then
    if public.fh_normalize_phone(v_client.phone) is null then hold_reason := 'no_phone'; return; end if;
    if coalesce(v_cons.calls_status,'unknown') = 'opted_out' then hold_reason := 'opted_out'; return; end if;
    if p_channel = 'voice_drop' and coalesce(v_cons.calls_status,'unknown') <> 'opted_in' then hold_reason := 'consent_required'; return; end if;
    if not p_immediate and not public.fh_in_send_window(p_org_id) then
      hold_reason := 'quiet_hours'; retry_at := public.fh_next_send_window_start(p_org_id); return;
    end if;
    return;
  end if;
  return;
end $function$;

CREATE OR REPLACE FUNCTION public.fh_consent_set(p_org_id uuid, p_client_id uuid, p_channel text, p_status text, p_source text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_phone text;
begin
  if auth.uid() is not null and not public.fh_is_org_member(p_org_id) then raise exception 'not allowed'; end if;
  if not exists (select 1 from public.fh_clients c where c.id = p_client_id and c.org_id = p_org_id) then
    raise exception 'client does not belong to org';
  end if;
  if p_channel not in ('sms','email','calls') or p_status not in ('unknown','opted_in','opted_out') then
    raise exception 'invalid channel or status';
  end if;
  insert into public.fh_consent (client_id, org_id) values (p_client_id, p_org_id)
  on conflict (client_id) do nothing;
  if p_channel = 'sms' then
    update public.fh_consent set sms_status = p_status, sms_source = p_source, sms_updated_at = now(), updated_at = now()
     where client_id = p_client_id;
    -- A text opt out is also kept by phone for the company. Only the person
    -- texting START, through the service role, lifts it; no app path can.
    select public.fh_normalize_phone(c.phone) into v_phone from public.fh_clients c where c.id = p_client_id;
    if v_phone is not null and p_status = 'opted_out' then
      insert into public.fh_opt_out_phones (org_id, phone_e164) values (p_org_id, v_phone)
      on conflict (org_id, phone_e164) do update set restarted_at = null;
    elsif v_phone is not null and p_status = 'opted_in' and p_source = 'keyword:START' and auth.uid() is null then
      update public.fh_opt_out_phones set restarted_at = now()
       where org_id = p_org_id and phone_e164 = v_phone and restarted_at is null;
    end if;
  elsif p_channel = 'email' then
    update public.fh_consent set email_status = p_status, email_source = p_source, email_updated_at = now(), updated_at = now()
     where client_id = p_client_id;
  elsif p_channel = 'calls' then
    update public.fh_consent set calls_status = p_status, updated_at = now() where client_id = p_client_id;
  end if;
  perform public.fh_emit_event(p_org_id, 'consent.changed', p_client_id, null,
    jsonb_build_object('channel', p_channel, 'status', p_status, 'source', p_source), 'consent');
end $function$;

CREATE OR REPLACE FUNCTION public.fh_outbox_release_holds()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare r record; v_hold record; v_released int := 0;
begin
  -- An owner alert is only worth sending while it is fresh: one still queued
  -- 12 hours after it was due (provider down, number gone) is canceled. Due is
  -- payload.due_at, the end of quiet hours, which the worker never moves.
  update public.fh_outbox o
     set status = 'canceled', last_error = 'owner alert expired', updated_at = now()
   where o.status = 'queued' and o.kind = 'sms' and o.message_id is null
     and o.payload->>'owner_alert' = 'true'
     and coalesce((o.payload->>'due_at')::timestamptz, o.created_at) < now() - interval '12 hours';

  for r in select o.*, m.purpose as m_purpose, m.client_id as m_client, m.sent_by_kind as m_by
             from public.fh_outbox o left join public.fh_messages m on m.id = o.message_id
            where o.status = 'held' and o.next_attempt_at <= now()
              and (public.fh_engine_enabled(o.org_id) or m.sent_by_kind = 'user')
            order by o.created_at limit 500
  loop
    if r.message_id is null then
      update public.fh_outbox set status = 'queued', hold_reason = null, next_attempt_at = now(), updated_at = now() where id = r.id;
      v_released := v_released + 1;
      continue;
    end if;
    select * into v_hold from public.fh_message_hold(r.org_id, r.m_client, coalesce(r.payload->>'channel', r.kind), coalesce(r.m_purpose,'transactional'), coalesce((r.payload->>'immediate')::boolean,false), r.phone_number_id);
    if v_hold.hold_reason is null then
      update public.fh_outbox set status = 'queued', hold_reason = null, next_attempt_at = now(), updated_at = now() where id = r.id;
      update public.fh_messages set status = 'queued', hold_reason = null, updated_at = now() where id = r.message_id;
      v_released := v_released + 1;
    else
      update public.fh_outbox set hold_reason = v_hold.hold_reason,
             next_attempt_at = coalesce(v_hold.retry_at, now() + interval '30 minutes'), updated_at = now() where id = r.id;
      update public.fh_messages set hold_reason = v_hold.hold_reason, updated_at = now() where id = r.message_id;
    end if;
  end loop;
  return v_released;
end $function$;

-- Who a phone number belongs to, for this company:
--   owner    the owner alert phone, or the profile phone of an active owner, admin or manager
--   sub      a sub on a job or in the sub directory, or the profile phone of active crew or a foreman
--            (known, but never gets owner commands)
--   partner  the profile phone of a job partner
--   client   a client with a lead, a quote, a job, or a text a team member sent them
--            (automatic texts and their own messages do not count, so someone who
--            only got the missed call text back can still become a lead)
--   null     nobody known
create or replace function public.fh_known_party(p_org_id uuid, p_phone text)
returns text
language plpgsql stable security definer
set search_path = pg_catalog, public
as $function$
declare v_phone text := public.fh_normalize_phone(p_phone);
begin
  if p_org_id is null or v_phone is null then return null; end if;
  if exists (select 1 from public.fh_org_settings s where s.org_id = p_org_id and public.fh_normalize_phone(s.owner_alert_phone) = v_phone)
     or exists (select 1 from public.org_members m join public.profiles p on p.user_id = m.user_id
                 where m.org_id = p_org_id and m.revoked_at is null and m.role in ('owner','admin','manager')
                   and public.fh_normalize_phone(p.company_phone) = v_phone) then
    return 'owner';
  end if;
  if exists (select 1 from public.fh_subs s where s.org_id = p_org_id and public.fh_normalize_phone(s.phone) = v_phone)
     or exists (select 1 from public.fh_sub_profiles s where s.org_id = p_org_id and public.fh_normalize_phone(s.phone) = v_phone)
     or exists (select 1 from public.org_members m join public.profiles p on p.user_id = m.user_id
                 where m.org_id = p_org_id and m.revoked_at is null and m.role not in ('owner','admin','manager')
                   and public.fh_normalize_phone(p.company_phone) = v_phone) then
    return 'sub';
  end if;
  if exists (select 1 from public.fh_job_partners j join public.profiles p on p.user_id = j.partner_user_id
              where j.org_id = p_org_id and public.fh_normalize_phone(p.company_phone) = v_phone) then
    return 'partner';
  end if;
  if exists (select 1 from public.fh_clients c
              where c.org_id = p_org_id and public.fh_normalize_phone(c.phone) = v_phone
                and (exists (select 1 from public.fh_leads l where l.client_id = c.id)
                     or exists (select 1 from public.fh_quotes q where q.client_id = c.id)
                     or exists (select 1 from public.fh_contacts j where j.client_id = c.id)
                     or exists (select 1 from public.fh_messages m
                                 where m.client_id = c.id and m.direction = 'outbound' and m.sent_by_kind = 'user'))) then
    return 'client';
  end if;
  return null;
end $function$;

-- Queue a text to the owner from the company's default number. Returns the
-- fh_outbox row id, or null when nothing is queued: the engine is off, there is
-- no alert phone, it texted STOP, there is no active approved default number,
-- or the alert repeats one already made.
--   Repeats: with a client, the same kind for that client in the last 5 minutes,
--   or one for that client still waiting to go (quiet hours pile up as one);
--   without a client, the same kind and link (the same kind and text when there
--   is no link) in the last 5 minutes.
--   The link must be a path inside the app; anything else is left out. The full
--   address is built from app_base_url.
--   In the owner's quiet hours the row waits until they end; payload.due_at says
--   when it was due. A row still queued 12 hours after that is canceled by
--   fh_outbox_release_holds.
create or replace function public.fh_owner_alert(p_org_id uuid, p_client_id uuid, p_kind text, p_text text, p_link text)
returns uuid
language plpgsql security definer
set search_path = pg_catalog, public
as $function$
declare
  v_set record; v_to text; v_text text; v_url text; v_key text; v_num record; v_box uuid; v_due timestamptz;
  v_kind text := coalesce(nullif(btrim(coalesce(p_kind, '')), ''), 'alert');
  v_link text := nullif(btrim(coalesce(p_link, '')), '');
begin
  if p_org_id is null or not public.fh_engine_enabled(p_org_id) then return null; end if;
  select * into v_set from public.fh_org_settings where org_id = p_org_id;
  v_to := public.fh_normalize_phone(v_set.owner_alert_phone);
  if v_to is null then return null; end if;
  if p_client_id is not null and not exists (select 1 from public.fh_clients c where c.id = p_client_id and c.org_id = p_org_id) then
    raise exception 'client does not belong to org' using errcode = '42501';
  end if;
  if exists (select 1 from public.fh_opt_out_phones o where o.org_id = p_org_id and o.phone_e164 = v_to and o.restarted_at is null) then
    return null;
  end if;
  select n.id, n.e164 into v_num from public.fh_phone_numbers n
   where n.org_id = p_org_id and n.is_default and n.status = 'active' and n.sms_status = 'approved'
   order by n.created_at
   limit 1;
  if v_num.id is null then return null; end if;

  -- Only a path inside the app, never another site or a full address.
  if v_link is not null and (v_link !~ '^/[^/[:space:]][^[:space:]]*$' or length(v_link) > 500) then v_link := null; end if;
  v_text := left(btrim(coalesce(p_text, '')), 480);
  if v_text = '' then v_text := 'Something in Fieldhorse needs you.'; end if;
  if v_link is not null then
    v_url := rtrim(coalesce(v_set.app_base_url, 'https://fieldhorse.app'), '/') || v_link;
    if strpos(v_text, v_url) = 0 then v_text := v_text || E'\n' || v_url; end if;
  end if;

  v_key := case when p_client_id is not null then 'client:' || p_client_id::text
                when v_link is not null then 'link:' || v_link
                else 'text:' || v_text end;
  perform pg_advisory_xact_lock(hashtextextended('fh_owner_alert:' || p_org_id::text || ':' || v_kind || ':' || v_key, 0));
  if p_client_id is not null then
    if exists (select 1 from public.fh_owner_alerts a
                 left join public.fh_outbox o on o.id = a.outbox_id
                where a.org_id = p_org_id and a.kind = v_kind and a.client_id = p_client_id
                  and (a.created_at > now() - interval '5 minutes' or o.status in ('queued', 'processing'))) then
      return null;
    end if;
  elsif exists (select 1 from public.fh_owner_alerts a
                  left join public.fh_outbox o on o.id = a.outbox_id
                 where a.org_id = p_org_id and a.kind = v_kind and a.created_at > now() - interval '5 minutes'
                   and (a.link = v_link or (v_link is null and a.link is null and o.payload->>'body' = v_text))) then
    return null;
  end if;

  -- due_at stays put while the worker moves next_attempt_at; expiry counts from it.
  v_due := coalesce(public.fh_owner_alert_quiet_until(p_org_id, now()), now());
  insert into public.fh_outbox (org_id, kind, payload, status, next_attempt_at, message_id, client_id, phone_number_id)
  values (p_org_id, 'sms',
    jsonb_build_object('to', v_to, 'from', v_num.e164, 'body', v_text, 'owner_alert', true, 'alert_kind', v_kind, 'due_at', v_due),
    'queued', v_due, null, null, v_num.id)
  returning id into v_box;
  insert into public.fh_owner_alerts (org_id, client_id, kind, link, outbox_id)
  values (p_org_id, p_client_id, v_kind, v_link, v_box);
  return v_box;
end $function$;

-- Owner alert for each new notification of the kinds the owner wants by text,
-- when the server wrote it (workflows, the worker, scheduled jobs). A signed in
-- person writing a notification row never texts the owner. The client comes from
-- client= in the link, /clients/:id, /leads/:id or /inbox/:conversation, and only
-- from this company. fh_notify_org writes one row per person; fh_owner_alert
-- turns them into one text. A failure here never stops the notification.
create or replace function public.fh_notifications_owner_alert()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public
as $function$
declare
  v_uuid constant text := '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})';
  v_link text := coalesce(new.link, '');
  v_id uuid; v_client uuid;
begin
  if auth.uid() is not null then return null; end if;
  if new.org_id is null or not exists (select 1 from public.fh_org_settings s
                                        where s.org_id = new.org_id and public.fh_normalize_phone(s.owner_alert_phone) is not null) then
    return null;
  end if;
  v_id := (regexp_match(v_link, '^/[^?#]*[?&]client=' || v_uuid))[1]::uuid;
  if v_id is null then v_id := (regexp_match(v_link, '^/clients/' || v_uuid))[1]::uuid; end if;
  if v_id is not null then
    select c.id into v_client from public.fh_clients c where c.id = v_id and c.org_id = new.org_id;
  else
    v_id := (regexp_match(v_link, '^/leads/' || v_uuid))[1]::uuid;
    if v_id is not null then
      select l.client_id into v_client from public.fh_leads l where l.id = v_id and l.org_id = new.org_id;
    else
      v_id := (regexp_match(v_link, '^/inbox/' || v_uuid))[1]::uuid;
      if v_id is not null then
        select cv.client_id into v_client from public.fh_conversations cv where cv.id = v_id and cv.org_id = new.org_id;
      end if;
    end if;
  end if;
  perform public.fh_owner_alert(new.org_id, v_client, new.kind,
    concat_ws(E'\n', nullif(btrim(new.title), ''), nullif(btrim(coalesce(new.body, '')), '')), new.link);
  return null;
exception when others then
  raise warning 'fh_notifications_owner_alert: %', sqlerrm;
  return null;
end $function$;

create or replace trigger fh_notifications_owner_alert_trg
  after insert on public.fh_notifications
  for each row
  when (new.kind in ('new_lead', 'escalation', 'ai_draft', 'missed_call', 'voicemail', 'appointment'))
  execute function public.fh_notifications_owner_alert();

-- The owner takes a client over: tag owner_handling, end the client's running
-- workflows, turn down the agent's waiting drafts and runs, and stop agent and
-- workflow texts still waiting to go out. Safe to run twice. No role check:
-- for the service role (a reply of 1) and the manual message trigger only.
create or replace function public.fh_owner_takeover_internal(p_org_id uuid, p_client_id uuid, p_source text)
returns void
language plpgsql security definer
set search_path = pg_catalog, public
as $function$
declare
  v_source text := coalesce(nullif(btrim(coalesce(p_source, '')), ''), 'owner');
  r record; v_runs uuid[]; v_msgs uuid[];
begin
  if p_org_id is null or p_client_id is null
     or not exists (select 1 from public.fh_clients c where c.id = p_client_id and c.org_id = p_org_id) then
    raise exception 'client does not belong to org' using errcode = '42501';
  end if;
  perform public.fh_tag_add(p_org_id, p_client_id, 'owner_handling', 'owner:' || v_source, auth.uid());
  for r in select w.id from public.fh_workflow_runs w
            where w.org_id = p_org_id and w.client_id = p_client_id and w.status in ('active','waiting') loop
    perform public.fh_run_cancel(r.id, 'owner_handling');
  end loop;
  with turned_down as (
    update public.fh_agent_runs a
       set status = 'rejected', error = 'owner_handling: ' || v_source, approved_by = auth.uid(), approved_at = now(), updated_at = now()
     where a.org_id = p_org_id and a.client_id = p_client_id and a.status in ('pending','proposed')
    returning a.id)
  select array_agg(id) into v_runs from turned_down;
  with stopped as (
    update public.fh_messages m
       set status = 'canceled', updated_at = now()
     where m.org_id = p_org_id and m.client_id = p_client_id and m.direction = 'outbound'
       and m.status in ('queued','held') and m.sent_by_kind in ('agent','workflow')
    returning m.id)
  select array_agg(id) into v_msgs from stopped;
  update public.fh_outbox o
     set status = 'canceled', updated_at = now()
   where o.org_id = p_org_id and o.client_id = p_client_id and o.status in ('queued','held')
     and (o.agent_run_id = any (coalesce(v_runs, '{}'::uuid[])) or o.message_id = any (coalesce(v_msgs, '{}'::uuid[])));
end $function$;

-- "I've got this one" in the app. The caller must be a signed in owner, admin or
-- manager of the company, checked before the client is looked at; a client of
-- another company gets the same answer.
create or replace function public.fh_owner_takeover(p_org_id uuid, p_client_id uuid, p_source text)
returns void
language plpgsql security definer
set search_path = pg_catalog, public
as $function$
begin
  if auth.uid() is null or p_org_id is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not public.fh_is_org_manager(p_org_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_client_id is null or not exists (select 1 from public.fh_clients c where c.id = p_client_id and c.org_id = p_org_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform public.fh_owner_takeover_internal(p_org_id, p_client_id, coalesce(nullif(btrim(coalesce(p_source, '')), ''), 'app_button'));
end $function$;

-- A text, email or DM a team member sends to a client with an open lead takes
-- the client over. Calls do not (booked calls ring the owner from the office
-- line). If the takeover fails the message still goes, and the owner is told:
-- a takeover.failed event, an escalation notice in the app and a text.
create or replace function public.fh_messages_owner_takeover()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public
as $function$
declare v_error text;
begin
  if exists (select 1 from public.fh_leads l where l.org_id = new.org_id and l.client_id = new.client_id and l.status = 'open') then
    perform public.fh_owner_takeover_internal(new.org_id, new.client_id, 'manual_message');
  end if;
  return null;
exception when others then
  v_error := sqlerrm;
  -- Each report stands alone, so one failing never stops the others.
  begin
    perform public.fh_emit_event(new.org_id, 'takeover.failed', new.client_id, null,
      jsonb_build_object('source', 'manual_message', 'message_id', new.id, 'error', left(v_error, 500)), 'owner_takeover');
  exception when others then
    raise warning 'fh_messages_owner_takeover could not record the event: %', sqlerrm;
  end;
  begin
    perform public.fh_notify_org(new.org_id, 'escalation', 'Agents may still be running for this lead',
      'A text went out, but Fieldhorse could not stop the agents. Open the lead and check it.',
      '/inbox?client=' || new.client_id::text, 'owners');
  exception when others then
    raise warning 'fh_messages_owner_takeover could not notify: %', sqlerrm;
  end;
  begin
    -- In app notices written in a signed in session do not text the owner, so text him here.
    perform public.fh_owner_alert(new.org_id, new.client_id, 'escalation',
      'Agents may still be running for this lead. A text went out, but Fieldhorse could not stop the agents. Open the lead and check it.',
      '/inbox?client=' || new.client_id::text);
  exception when others then
    raise warning 'fh_messages_owner_takeover could not text the owner: %', sqlerrm;
  end;
  raise warning 'fh_messages_owner_takeover: %', v_error;
  return null;
end $function$;

create or replace trigger fh_messages_owner_takeover_trg
  after insert on public.fh_messages
  for each row
  when (new.direction = 'outbound' and new.sent_by_kind = 'user' and new.client_id is not null
        and new.channel in ('sms', 'mms', 'email', 'messenger', 'instagram'))
  execute function public.fh_messages_owner_takeover();

CREATE OR REPLACE FUNCTION public.fh_client_ctx(p_client_id uuid, p_contact_id uuid DEFAULT NULL::uuid, p_event jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_c record; v_j record; v_cons record; v_tags jsonb; v_custom jsonb; v_company jsonb; v_set record;
  v_ctx jsonb; v_first text; v_last text; v_conv record; v_link text; v_lead record;
begin
  select * into v_c from public.fh_clients where id = p_client_id;
  if v_c.id is null then return jsonb_build_object('now', now()); end if;
  perform public.fh_assert_growth_context(v_c.org_id, p_client_id, p_contact_id);
  select * into v_set from public.fh_org_settings where org_id = v_c.org_id;
  select coalesce(jsonb_agg(tag order by tag), '[]'::jsonb) into v_tags from public.fh_client_tags where client_id = p_client_id;
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into v_custom from public.fh_client_fields where client_id = p_client_id;
  select * into v_cons from public.fh_consent where client_id = p_client_id;
  select * into v_conv from public.fh_conversations where client_id = p_client_id and org_id = v_c.org_id;
  if p_contact_id is not null then
    select * into v_j from public.fh_contacts where id = p_contact_id;
  else
    select * into v_j from public.fh_contacts where client_id = p_client_id and org_id = v_c.org_id
     order by case stage when 'lead' then 0 when 'quote' then 1 when 'job' then 2 when 'closed' then 3 else 4 end, updated_at desc
     limit 1;
  end if;
  -- The customer's proposal link for this job: on the job itself, or on the
  -- quote that became it, in this company, still open, newest first.
  if v_j.id is not null then
    select l.token into v_link
      from public.fh_public_links l
     where l.kind = 'proposal'
       and l.revoked_at is null
       and (l.expires_at is null or l.expires_at > now())
       and (l.org_id is null or l.org_id = v_c.org_id)
       and (l.contact_id = v_j.id
            or l.quote_id in (select q.id from public.fh_quotes q where q.job_id = v_j.id and q.org_id = v_c.org_id))
     order by l.created_at desc
     limit 1;
  end if;
  -- The client's newest open lead, at any age.
  select l.id, l.title, l.notes, l.source, l.status, l.created_at into v_lead
    from public.fh_leads l
   where l.client_id = p_client_id and l.org_id = v_c.org_id and l.status = 'open'
   order by l.created_at desc
   limit 1;
  v_company := public.fh_org_ctx(v_c.org_id);
  v_first := public.fh_first_name(v_c.name);
  v_last := nullif(btrim(substr(btrim(coalesce(v_c.name,'')), length(coalesce(v_first,'')) + 1)), '');

  v_ctx := jsonb_build_object(
    'now', now(),
    'client', jsonb_build_object(
      'id', v_c.id, 'name', v_c.name, 'first_name', v_first, 'last_name', v_last,
      'phone', v_c.phone, 'email', v_c.email, 'address', v_c.address, 'company_name', v_c.company_name,
      'source', v_c.source, 'notes', v_c.notes, 'created_at', v_c.created_at, 'last_activity_at', v_c.last_activity_at,
      'lifetime_value', v_c.total_lifetime_value, 'active_jobs', v_c.active_jobs_count,
      'tags', v_tags, 'custom', v_custom,
      'consent', jsonb_build_object('sms', coalesce(v_cons.sms_status,'unknown'), 'email', coalesce(v_cons.email_status,'unknown'), 'calls', coalesce(v_cons.calls_status,'unknown'), 'dnd', coalesce(v_cons.dnd_all,false)),
      'conversation', jsonb_build_object('id', v_conv.id, 'status', v_conv.status, 'assigned_to', v_conv.assigned_to,
        'last_inbound_at', v_conv.last_inbound_at, 'last_outbound_at', v_conv.last_outbound_at, 'unread', v_conv.unread_count),
      'known_party', public.fh_known_party(v_c.org_id, v_c.phone)
    ),
    'job', case when v_j.id is null then '{}'::jsonb else jsonb_build_object(
      'id', v_j.id, 'title', v_j.job_title, 'type', v_j.job_type, 'stage', v_j.stage, 'amount', v_j.amount,
      'address', coalesce(v_j.address, v_c.address), 'source', v_j.source,
      'quote_sent_at', v_j.quote_sent_at, 'quote_expires_at', v_j.quote_expires_at, 'completed_at', v_j.completed_at,
      'follow_up_on', v_j.follow_up_on, 'created_at', v_j.created_at, 'updated_at', v_j.updated_at,
      'quote_link', case when v_link is not null then coalesce(v_set.app_base_url,'https://fieldhorse.app') || '/p/' || v_link end
    ) end,
    'lead', case when v_lead.id is null then null else jsonb_build_object(
      'id', v_lead.id, 'title', v_lead.title, 'notes', v_lead.notes, 'source', v_lead.source,
      'status', v_lead.status, 'created_at', v_lead.created_at
    ) end,
    'company', v_company,
    'event', coalesce(p_event, '{}'::jsonb),
    'links', jsonb_build_object(
      'booking', v_company->>'booking_url',
      'review', v_company->>'review_link'
    ),
    -- flat aliases for short merge fields
    'greeting', public.fh_greeting(v_c.name),
    'first_name', coalesce(v_first, 'there'),
    'last_name', coalesce(v_last, ''),
    'name', v_c.name,
    'phone', v_c.phone,
    'email', v_c.email,
    'address', coalesce(v_j.address, v_c.address),
    'company_name', v_company->>'name',
    'company_phone', v_company->>'phone',
    'owner_first_name', v_company->>'owner_first_name',
    'review_link', v_company->>'review_link',
    'booking_link', v_company->>'booking_url'
  );
  return v_ctx;
end $function$;

revoke all on function public.fh_message_hold(uuid, uuid, text, text, boolean, uuid) from public, anon, authenticated;
grant execute on function public.fh_message_hold(uuid, uuid, text, text, boolean, uuid) to service_role;
revoke all on function public.fh_owner_alert_quiet_until(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.fh_owner_alert_quiet_until(uuid, timestamptz) to service_role;
revoke all on function public.fh_known_party(uuid, text) from public, anon, authenticated;
grant execute on function public.fh_known_party(uuid, text) to service_role;
revoke all on function public.fh_owner_alert(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.fh_owner_alert(uuid, uuid, text, text, text) to service_role;
revoke all on function public.fh_notifications_owner_alert() from public, anon, authenticated;
grant execute on function public.fh_notifications_owner_alert() to service_role;
revoke all on function public.fh_owner_takeover_internal(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.fh_owner_takeover_internal(uuid, uuid, text) to service_role;
revoke all on function public.fh_owner_takeover(uuid, uuid, text) from public, anon, service_role;
grant execute on function public.fh_owner_takeover(uuid, uuid, text) to authenticated;
revoke all on function public.fh_messages_owner_takeover() from public, anon, authenticated;
grant execute on function public.fh_messages_owner_takeover() to service_role;
revoke all on function public.fh_client_ctx(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.fh_client_ctx(uuid, uuid, jsonb) to service_role;
