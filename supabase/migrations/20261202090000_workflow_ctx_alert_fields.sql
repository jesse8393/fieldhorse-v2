-- Render context for Parker's workflow copy
-- (docs/superpowers/plans/2026-11-30-parker-leads-phase-1.md, Task 10).
--
-- Task 10's copy names fields the workflow engine does not give today:
-- {{appointment.start_local}} in the booking confirmation and the booked call
-- alert, and {{town}}, {{summary}} and {{lead_channel}} in the owner's new lead
-- alert. fh_advance_run renders every send_sms body, notify title and body and
-- agent instructions against fh_client_ctx(client, contact, event), and none
-- of those keys were in it, so each would have rendered as nothing ("will call
-- you  from this number"). This adds them, from the database.
--
-- Starting point: the fh_client_ctx body in 20261201091000_owner_alerts_and_takeover.sql,
-- which production runs (prosrc md5 437181f296a061c3434cd7494c80b946 on
-- 2026-12-02). Every line of it is kept; the additions are marked by the
-- comments above them.
--
-- New
--   fh_town_from_address(address)   the town in a free text address ("418 Kingwood Dr, Murfreesboro,
--                                   TN 37130" reads Murfreesboro), or null for a street alone. The same
--                                   rule as townFromAddress in src/lib/waiting.ts.
--
-- Changed for every company (keys added, none changed or taken away)
--   fh_client_ctx gains
--     appointment    when the event carries an appointment_id of this client in this company:
--                    id, key and type (the booking type's key and name), location_mode,
--                    start_at, end_at, status, location, source, and start_local, the start in
--                    the company's zone as a person writes it ("Thu, Dec 3 at 9:00 AM");
--                    otherwise null. The reminder sweep still sets its own appointment over
--                    this one (its start_local reads "Thu Dec 03 at 09:00 AM").
--     town           the town of the job or client address, else "town not given"
--     summary        what the person said (the event's message, else the open lead's notes,
--                    else its title), one line of at most 160 characters ending in a stop,
--                    else "No message yet."
--     lead_channel   where a lead came from, in words: the website, a Meta ad, a text to the
--                    office line, a voicemail, Jobber, Thumbtack or another source; null when
--                    the event carries no lead_channel
--   No template in production uses these names today, so nothing renders differently until
--   Parker's data file (supabase/manual/20261201_parker_phase1_data.sql) is applied and its
--   workflows are turned on.
--
-- No statement here removes anything, and the file applies twice. Grants are
-- restated: both functions run for the service role only.

create or replace function public.fh_address_part_is_state_or_zip(p_part text)
returns boolean
language sql immutable
set search_path = pg_catalog, public
as $function$
  select btrim(regexp_replace(coalesce(p_part, ''), '\m\d{5}(-\d{4})?\M', '')) <> btrim(coalesce(p_part, ''))
      or btrim(coalesce(p_part, '')) ~ '^[A-Za-z]{2}$'
      or lower(btrim(coalesce(p_part, ''))) = any (array[
           'alabama','alaska','arizona','arkansas','california','colorado','connecticut','delaware','florida','georgia','hawaii','idaho',
           'illinois','indiana','iowa','kansas','kentucky','louisiana','maine','maryland','massachusetts','michigan','minnesota',
           'mississippi','missouri','montana','nebraska','nevada','ohio','oklahoma','oregon','pennsylvania','tennessee','tenn','texas',
           'utah','vermont','virginia','washington','wisconsin','wyoming','new hampshire','new jersey','new mexico','new york',
           'north carolina','north dakota','rhode island','south carolina','south dakota','west virginia'])
$function$;

create or replace function public.fh_town_from_address(p_address text)
returns text
language plpgsql immutable
set search_path = pg_catalog, public
as $function$
declare
  v_parts text[];
  n int;
  v_town text;
begin
  select coalesce(array_agg(btrim(p) order by ord), '{}') into v_parts
    from unnest(regexp_split_to_array(coalesce(p_address, ''), '[\n,]')) with ordinality as t(p, ord)
   where btrim(p) <> '';
  n := coalesce(array_length(v_parts, 1), 0);
  if n > 1 and public.fh_address_part_is_state_or_zip(v_parts[n]) then n := n - 1; end if;
  if n = 0 then return null; end if;
  v_town := v_parts[n];
  if v_town ~ '\d' or public.fh_address_part_is_state_or_zip(v_town) then return null; end if;
  return v_town;
end $function$;

CREATE OR REPLACE FUNCTION public.fh_client_ctx(p_client_id uuid, p_contact_id uuid DEFAULT NULL::uuid, p_event jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_c record; v_j record; v_cons record; v_tags jsonb; v_custom jsonb; v_company jsonb; v_set record;
  v_ctx jsonb; v_first text; v_last text; v_conv record; v_link text; v_lead record;
  v_appt record; v_said text;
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
  -- The appointment the event names (appointment.booked, call.bridge_missed),
  -- when it is this client's in this company. Always selected, so the record
  -- is set (to nulls) when there is none.
  select a.id, a.start_at, a.end_at, a.status, a.location, a.source, bt.key as type_key, bt.name as type_name, bt.location_mode
    into v_appt
    from public.fh_appointments a
    left join public.fh_booking_types bt on bt.id = a.booking_type_id and bt.org_id = a.org_id
   where a.id = case when coalesce(p_event->>'appointment_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                     then (p_event->>'appointment_id')::uuid end
     and a.org_id = v_c.org_id and a.client_id = p_client_id;
  -- What the person said, for the owner's alerts: the message that came with
  -- the event, else the lead's notes, else a lead title that is not a placeholder.
  -- One line, at most 160 characters, ending in a stop.
  v_said := coalesce(nullif(btrim(coalesce(p_event->>'message', '')), ''), nullif(btrim(coalesce(v_lead.notes, '')), ''),
                     case when v_lead.title is not null and v_lead.title not in ('New lead', 'New request') then nullif(btrim(v_lead.title), '') end);
  v_said := nullif(btrim(regexp_replace(coalesce(v_said, ''), '\s+', ' ', 'g')), '');
  if length(v_said) > 160 then
    v_said := coalesce(nullif(regexp_replace(left(v_said, 157), '\s+\S*$', ''), ''), left(v_said, 157)) || '...';
  elsif v_said !~ '[.!?]$' then
    v_said := v_said || '.';
  end if;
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
    'appointment', case when v_appt.id is null then null else jsonb_build_object(
      'id', v_appt.id, 'key', v_appt.type_key, 'type', v_appt.type_name, 'location_mode', v_appt.location_mode,
      'start_at', v_appt.start_at, 'end_at', v_appt.end_at, 'status', v_appt.status, 'location', v_appt.location, 'source', v_appt.source,
      'start_local', to_char(v_appt.start_at at time zone public.fh_org_tz(v_c.org_id), 'Dy, Mon FMDD "at" FMHH12:MI AM')
    ) end,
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
    'booking_link', v_company->>'booking_url',
    -- for the owner's alerts
    'town', coalesce(public.fh_town_from_address(coalesce(v_j.address, v_c.address)), 'town not given'),
    'summary', coalesce(v_said, 'No message yet.'),
    'lead_channel', case lower(coalesce(p_event->>'lead_channel', ''))
      when 'website' then 'the website' when 'meta' then 'a Meta ad' when 'office_line' then 'a text to the office line'
      when 'voicemail' then 'a voicemail' when 'jobber' then 'Jobber' when 'thumbtack' then 'Thumbtack' when 'other' then 'another source' end
  );
  return v_ctx;
end $function$;

revoke all on function public.fh_address_part_is_state_or_zip(text) from public, anon, authenticated;
grant execute on function public.fh_address_part_is_state_or_zip(text) to service_role;
revoke all on function public.fh_town_from_address(text) from public, anon, authenticated;
grant execute on function public.fh_town_from_address(text) to service_role;
revoke all on function public.fh_client_ctx(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.fh_client_ctx(uuid, uuid, jsonb) to service_role;
