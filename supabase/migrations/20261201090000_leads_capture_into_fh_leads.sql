-- Leads land in fh_leads with a lead.captured event
-- (docs/superpowers/plans/2026-11-30-parker-leads-phase-1.md, Task 1).
--
-- Until now the form path (fh_form_submit) and the generic capture path
-- (fh_lead_capture: Meta lead ads, web chat, and soon the office line) opened
-- a pipeline row on the old fh_contacts table with stage lead. The app's
-- Leads screen reads fh_leads, so those leads never showed there. Capture now
-- opens, or reuses, a row on fh_leads instead, and lead.captured says which
-- lead, where it came from, and whether the person already has a job running.
--
-- Starting points: the live bodies captured on 2026-12-01 in
-- supabase/reference/live_2026-12-01 (fh_form_submit.sql, fh_lead_capture.sql,
-- fh_client_ctx.sql; md5 in md5.json). Every other line of those bodies is
-- unchanged.
--
-- New
--   fh_open_lead_id(org, client)      the client's open lead from the last 30 days, newest first
--   fh_capture_lead_row(...)          reuses that lead, else opens one (status open, owned by the org owner);
--                                     title up to 200 characters, each note up to 2000, and no more notes
--                                     are added once the stored notes pass 8000
--   fh_capture_person_lock(org, phone, email)
--                                     waits for any other capture of the same phone, then the same email
--   fh_lead_channel(source, key, source_is_public)
--                                     website, meta, office_line, voicemail, jobber, thumbtack or other;
--                                     office_line and voicemail come only from the key (the capture path
--                                     or form), and a source typed on a public form may only choose
--                                     between website and meta
--   fh_greeting(name)                 "Hi Mary", or "Hi there" for a business, a title, a placeholder,
--                                     a number or no name
--
-- Changed
--   fh_form_submit, fh_lead_capture   call fh_capture_lead_row in place of the fh_contacts insert.
--     lead.captured: contact_id is null; the payload keeps every key it had and
--     gains lead_id, lead_channel, has_open_job and is_new_lead, written last
--     so attribution keys cannot overwrite them. form.submitted gains lead_id.
--     The result keeps job_id (now always null) and gains lead_id.
--     Captures for the same person in one company take turns (phone first,
--     then email, then the client), so a double submit, or a phone and email
--     form and an email only capture, find the client and the lead the first
--     one made.
--     A ticked consent box no longer turns a text opt out (STOP) back into an
--     opt in; an opt out stands until the person texts START.
--   fh_client_ctx                     gains lead (the client's newest open
--     lead: id, title, notes, source, status, created_at, or null) and greeting.
--
-- Signatures are unchanged. No statement here removes anything. Grants are
-- restated: every function in this file runs for the service role only.

create or replace function public.fh_open_lead_id(p_org_id uuid, p_client_id uuid)
returns uuid
language sql stable
set search_path = pg_catalog, public
as $function$
  select l.id
    from public.fh_leads l
   where l.org_id = p_org_id
     and l.client_id = p_client_id
     and l.status = 'open'
     and l.created_at > now() - interval '30 days'
   order by l.created_at desc
   limit 1
$function$;

create or replace function public.fh_capture_lead_row(
  p_org_id uuid, p_client_id uuid, p_title text, p_notes text, p_source text, p_channel text
) returns uuid
language plpgsql security definer
set search_path = pg_catalog, public
as $function$
declare
  v_id uuid; v_owner uuid;
  v_title text := left(nullif(btrim(coalesce(p_title, '')), ''), 200);
  v_notes text := left(nullif(btrim(coalesce(p_notes, '')), ''), 2000);
  v_source text := coalesce(nullif(btrim(coalesce(p_source, '')), ''), nullif(btrim(coalesce(p_channel, '')), ''));
begin
  if p_org_id is null or not exists (select 1 from public.fh_clients c where c.id = p_client_id and c.org_id = p_org_id) then
    raise exception 'client does not belong to org' using errcode = '42501';
  end if;
  -- Captures for one client take turns, so the second finds the lead the first opened.
  perform pg_advisory_xact_lock(hashtextextended('fh_capture_lead_row:' || p_client_id::text, 0));
  v_id := public.fh_open_lead_id(p_org_id, p_client_id);
  if v_id is not null then
    -- Keep what is there; a placeholder title gives way to a real one and a new
    -- message is added to the notes, until the notes pass 8000 characters.
    update public.fh_leads l
       set title = case when (l.title is null or l.title in ('New lead', 'New request')) and v_title is not null then v_title else l.title end,
           notes = case when v_notes is null or strpos(coalesce(l.notes, ''), v_notes) > 0 or length(coalesce(l.notes, '')) > 8000 then l.notes
                        else concat_ws(E'\n\n', nullif(l.notes, ''), v_notes) end,
           source = coalesce(nullif(l.source, ''), v_source),
           updated_at = now()
     where l.id = v_id;
    return v_id;
  end if;
  select m.user_id into v_owner from public.org_members m
   where m.org_id = p_org_id and m.revoked_at is null
   order by case m.role when 'owner' then 0 when 'admin' then 1 else 2 end, m.joined_at
   limit 1;
  if v_owner is null then
    select o.created_by into v_owner from public.organizations o where o.id = p_org_id;
  end if;
  if v_owner is null then
    select c.user_id into v_owner from public.fh_clients c where c.id = p_client_id;
  end if;
  insert into public.fh_leads (org_id, user_id, client_id, title, notes, source, status)
  values (p_org_id, v_owner, p_client_id, coalesce(v_title, 'New lead'), v_notes, v_source, 'open')
  returning id into v_id;
  return v_id;
end $function$;

create or replace function public.fh_capture_person_lock(p_org_id uuid, p_phone text, p_email text)
returns void
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  v_phone text := public.fh_normalize_phone(p_phone);
  v_email text := public.fh_normalize_email(p_email);
begin
  -- Always the phone first, then the email, so two captures never wait on each other in a circle.
  if v_phone is not null then
    perform pg_advisory_xact_lock(hashtextextended('fh_capture:' || p_org_id::text || ':phone:' || v_phone, 0));
  end if;
  if v_email is not null then
    perform pg_advisory_xact_lock(hashtextextended('fh_capture:' || p_org_id::text || ':email:' || v_email, 0));
  end if;
end $function$;

create or replace function public.fh_lead_channel(p_source text, p_key text default null, p_source_is_public boolean default false)
returns text
language plpgsql immutable
set search_path = pg_catalog, public
as $function$
declare
  s text := lower(btrim(coalesce(p_source, '')));
  k text := lower(btrim(coalesce(p_key, '')));
begin
  -- Thumbtack and Jobber keep a lead out of agent flows: from the key, or from a source the server set.
  if k like 'thumbtack%' or (not p_source_is_public and s like 'thumbtack%') then return 'thumbtack'; end if;
  if k like 'jobber%' or (not p_source_is_public and s like 'jobber%') then return 'jobber'; end if;
  -- The office line and voicemail come only from the capture path itself.
  if k in ('office_line', 'voicemail') then return k; end if;
  -- A source, even one typed on a public form, may choose between website and meta.
  if s like 'website%' then return 'website'; end if;
  if s like 'meta%' then return 'meta'; end if;
  -- Otherwise the form or capture path decides.
  if k like 'website%' then return 'website'; end if;
  if k like 'meta%' then return 'meta'; end if;
  return 'other';
end $function$;

create or replace function public.fh_greeting(p_name text)
returns text
language plpgsql immutable
set search_path = pg_catalog, public
as $function$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_first text;
begin
  if v_name = '' then return 'Hi there'; end if;
  -- A business, a title or a placeholder, not a person: any one of these words gives it away.
  if regexp_split_to_array(lower(replace(v_name, '.', '')), '[^a-z]+') && array[
       'llc', 'inc', 'co', 'company', 'properties', 'property', 'construction', 'group', 'management',
       'apartments', 'homes', 'realty', 'church',
       'corp', 'corporation', 'ltd', 'llp', 'pllc', 'lp', 'hoa', 'association', 'holdings', 'investments',
       'enterprises', 'services', 'partners', 'trust', 'rentals', 'builders', 'contracting', 'ministries',
       'mr', 'mrs', 'ms', 'miss', 'dr', 'rev',
       'lead', 'unknown', 'test', 'none', 'null', 'customer', 'homeowner', 'owner', 'user', 'facebook', 'client'] then
    return 'Hi there';
  end if;
  v_first := (regexp_split_to_array(v_name, '\s+'))[1];
  -- One plain word of 2 to 20 letters; numbers, emails, initials and hyphenated names read as "Hi there".
  if v_first !~ '^[A-Za-z]{2,20}$' then return 'Hi there'; end if;
  if v_first = upper(v_first) or v_first = lower(v_first) then
    v_first := initcap(v_first);
  else
    v_first := upper(left(v_first, 1)) || substr(v_first, 2);
  end if;
  return 'Hi ' || v_first;
end $function$;

CREATE OR REPLACE FUNCTION public.fh_form_submit(p_org_public_key text, p_form_key text, p_data jsonb, p_attribution jsonb DEFAULT '{}'::jsonb, p_ip_hash text DEFAULT NULL::text, p_user_agent text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_org uuid; f record; r record; v_name text; v_phone text; v_email text; v_addr text; v_sub uuid;
  v_tag text; v_title text; v_source text; v_consent boolean;
  v_lead uuid; v_channel text; v_is_new_lead boolean := false; v_open_job boolean;
begin
  select org_id into v_org from public.fh_org_settings where public_key = p_org_public_key and engine_enabled;
  if v_org is null then raise exception 'unknown org' using errcode = 'P0002'; end if;
  select * into f from public.fh_forms where org_id = v_org and key = p_form_key and status = 'active';
  if f.id is null then raise exception 'unknown form' using errcode = 'P0002'; end if;

  v_name := nullif(btrim(concat_ws(' ', nullif(p_data->>'first_name',''), nullif(p_data->>'last_name',''))), '');
  v_name := coalesce(nullif(p_data->>'name',''), nullif(p_data->>'full_name',''), v_name);
  v_phone := coalesce(p_data->>'phone', p_data->>'phone_number', p_data->>'mobile');
  v_email := coalesce(p_data->>'email', p_data->>'email_address');
  v_addr := coalesce(p_data->>'address', p_data->>'street_address', p_data->>'property_address');
  v_source := coalesce(p_attribution->>'source', p_attribution->>'utm_source', f.settings->>'source', 'website');

  if public.fh_normalize_phone(v_phone) is null and public.fh_normalize_email(v_email) is null then
    raise exception 'phone or email required' using errcode = '22023';
  end if;

  -- a double submit waits here, then finds the client and lead the first one made
  perform public.fh_capture_person_lock(v_org, v_phone, v_email);

  select * into r from public.fh_resolve_client(v_org, v_phone, v_email, v_name, v_addr, v_source);

  insert into public.fh_form_submissions (org_id, form_id, client_id, data, attribution, ip_hash, user_agent)
  values (v_org, f.id, r.client_id, coalesce(p_data,'{}'::jsonb), coalesce(p_attribution,'{}'::jsonb), p_ip_hash, p_user_agent)
  returning id into v_sub;
  update public.fh_forms set submissions_count = submissions_count + 1, updated_at = now() where id = f.id;

  perform public.fh_attribution_touch(v_org, r.client_id, coalesce(p_attribution,'{}'::jsonb) || jsonb_build_object('form_key', f.key, 'source', v_source));

  -- consent: only what the form actually captured, and never over a text opt out
  v_consent := lower(coalesce(p_data->>'sms_consent', p_data->>'consent', p_data->>'text_ok', 'false')) in ('true','yes','on','1');
  if public.fh_normalize_phone(v_phone) is not null and v_consent
     and not exists (select 1 from public.fh_consent c where c.client_id = r.client_id and c.sms_status = 'opted_out') then
    perform public.fh_consent_set(v_org, r.client_id, 'sms', 'opted_in', 'form:' || f.key);
  end if;
  if public.fh_normalize_email(v_email) is not null then
    perform public.fh_consent_set(v_org, r.client_id, 'email', 'opted_in', 'form:' || f.key);
  end if;

  for v_tag in select jsonb_array_elements_text(coalesce(f.settings->'tags','[]'::jsonb)) loop
    perform public.fh_tag_add(v_org, r.client_id, v_tag, 'form:' || f.key);
  end loop;

  -- a source sent with the submission is public input: it may only choose website or meta
  v_channel := public.fh_lead_channel(v_source, f.key, coalesce(p_attribution->>'source', p_attribution->>'utm_source') is not null);
  v_open_job := exists (select 1 from public.fh_contacts j
                         where j.client_id = r.client_id and j.org_id = v_org and j.stage = 'job' and j.completed_at is null);

  -- open a lead so it shows on the Leads screen
  if coalesce((f.settings->>'create_job')::boolean, true) then
    v_title := coalesce(nullif(p_data->>'service',''), nullif(p_data->>'project',''), nullif(p_data->>'service_type',''), f.settings->>'default_job_title', 'New lead');
    perform pg_advisory_xact_lock(hashtextextended('fh_capture_lead_row:' || r.client_id::text, 0));
    v_is_new_lead := public.fh_open_lead_id(v_org, r.client_id) is null;
    v_lead := public.fh_capture_lead_row(v_org, r.client_id, v_title,
      nullif(concat_ws(E'\n', nullif(p_data->>'message',''), nullif(p_data->>'details',''), nullif(p_data->>'notes','')), ''),
      v_source, v_channel);
  end if;

  perform public.fh_emit_event(v_org, 'form.submitted', r.client_id, null,
    jsonb_build_object('form_key', f.key, 'form_id', f.id, 'submission_id', v_sub, 'is_new', r.is_new, 'source', v_source, 'data', coalesce(p_data,'{}'::jsonb)) || coalesce(p_attribution,'{}'::jsonb)
      || jsonb_build_object('lead_id', v_lead), 'forms');
  perform public.fh_emit_event(v_org, 'lead.captured', r.client_id, null,
    jsonb_build_object('via', 'form', 'form_key', f.key, 'is_new', r.is_new, 'source', v_source, 'name', v_name, 'phone', v_phone, 'email', v_email, 'message', coalesce(p_data->>'message', p_data->>'details')) || coalesce(p_attribution,'{}'::jsonb)
      || jsonb_build_object('lead_id', v_lead, 'lead_channel', v_channel, 'has_open_job', v_open_job, 'is_new_lead', v_is_new_lead), 'forms');

  return jsonb_build_object('ok', true, 'client_id', r.client_id, 'is_new', r.is_new, 'submission_id', v_sub, 'job_id', null::uuid, 'lead_id', v_lead,
    'redirect_url', f.settings->>'redirect_url', 'thank_you', f.settings->>'thank_you');
end $function$;

CREATE OR REPLACE FUNCTION public.fh_lead_capture(p_org_id uuid, p_via text, p_name text, p_phone text, p_email text, p_address text DEFAULT NULL::text, p_message text DEFAULT NULL::text, p_attribution jsonb DEFAULT '{}'::jsonb, p_dedupe_key text DEFAULT NULL::text, p_sms_consent boolean DEFAULT false, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare r record; v_source text; v_title text;
  v_lead uuid; v_channel text; v_is_new_lead boolean; v_open_job boolean;
begin
  if not public.fh_engine_enabled(p_org_id) then raise exception 'engine disabled for org' using errcode = 'P0002'; end if;
  -- a second delivery of the same person waits here, then finds what the first one made
  perform public.fh_capture_person_lock(p_org_id, p_phone, p_email);
  if p_dedupe_key is not null and exists (select 1 from public.fh_events where dedupe_key = p_dedupe_key) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  v_source := coalesce(p_attribution->>'source', p_via);
  select * into r from public.fh_resolve_client(p_org_id, p_phone, p_email, p_name, p_address, v_source);
  perform public.fh_attribution_touch(p_org_id, r.client_id, coalesce(p_attribution,'{}'::jsonb) || jsonb_build_object('source', v_source));
  -- consent: never over a text opt out
  if p_sms_consent and public.fh_normalize_phone(p_phone) is not null
     and not exists (select 1 from public.fh_consent c where c.client_id = r.client_id and c.sms_status = 'opted_out') then
    perform public.fh_consent_set(p_org_id, r.client_id, 'sms', 'opted_in', p_via);
  end if;
  if public.fh_normalize_email(p_email) is not null then
    perform public.fh_consent_set(p_org_id, r.client_id, 'email', 'opted_in', p_via);
  end if;
  perform public.fh_tag_add(p_org_id, r.client_id, p_via, p_via);
  v_title := coalesce(nullif(p_data->>'service',''), nullif(p_data->>'job_title',''), 'New lead');
  v_channel := public.fh_lead_channel(v_source, p_via);
  v_open_job := exists (select 1 from public.fh_contacts j
                         where j.client_id = r.client_id and j.org_id = p_org_id and j.stage = 'job' and j.completed_at is null);
  perform pg_advisory_xact_lock(hashtextextended('fh_capture_lead_row:' || r.client_id::text, 0));
  v_is_new_lead := public.fh_open_lead_id(p_org_id, r.client_id) is null;
  v_lead := public.fh_capture_lead_row(p_org_id, r.client_id, v_title, p_message, v_source, v_channel);
  perform public.fh_emit_event(p_org_id, 'lead.captured', r.client_id, null,
    jsonb_build_object('via', p_via, 'is_new', r.is_new, 'source', v_source, 'name', p_name, 'phone', p_phone, 'email', p_email, 'message', p_message, 'data', coalesce(p_data,'{}'::jsonb)) || coalesce(p_attribution,'{}'::jsonb)
      || jsonb_build_object('lead_id', v_lead, 'lead_channel', v_channel, 'has_open_job', v_open_job, 'is_new_lead', v_is_new_lead),
    p_via, p_dedupe_key);
  return jsonb_build_object('ok', true, 'client_id', r.client_id, 'is_new', r.is_new, 'job_id', null::uuid, 'lead_id', v_lead);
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
        'last_inbound_at', v_conv.last_inbound_at, 'last_outbound_at', v_conv.last_outbound_at, 'unread', v_conv.unread_count)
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

revoke all on function public.fh_open_lead_id(uuid, uuid) from public, anon, authenticated;
grant execute on function public.fh_open_lead_id(uuid, uuid) to service_role;
revoke all on function public.fh_capture_lead_row(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.fh_capture_lead_row(uuid, uuid, text, text, text, text) to service_role;
revoke all on function public.fh_capture_person_lock(uuid, text, text) from public, anon, authenticated;
grant execute on function public.fh_capture_person_lock(uuid, text, text) to service_role;
revoke all on function public.fh_lead_channel(text, text, boolean) from public, anon, authenticated;
grant execute on function public.fh_lead_channel(text, text, boolean) to service_role;
revoke all on function public.fh_greeting(text) from public, anon, authenticated;
grant execute on function public.fh_greeting(text) to service_role;
revoke all on function public.fh_form_submit(text, text, jsonb, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.fh_form_submit(text, text, jsonb, jsonb, text, text) to service_role;
revoke all on function public.fh_lead_capture(uuid, text, text, text, text, text, text, jsonb, text, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.fh_lead_capture(uuid, text, text, text, text, text, text, jsonb, text, boolean, jsonb) to service_role;
revoke all on function public.fh_client_ctx(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.fh_client_ctx(uuid, uuid, jsonb) to service_role;
