CREATE OR REPLACE FUNCTION public.fh_lead_capture(p_org_id uuid, p_via text, p_name text, p_phone text, p_email text, p_address text DEFAULT NULL::text, p_message text DEFAULT NULL::text, p_attribution jsonb DEFAULT '{}'::jsonb, p_dedupe_key text DEFAULT NULL::text, p_sms_consent boolean DEFAULT false, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare r record; v_job uuid; v_owner uuid; v_source text; v_title text;
begin
  if not public.fh_engine_enabled(p_org_id) then raise exception 'engine disabled for org' using errcode = 'P0002'; end if;
  if p_dedupe_key is not null and exists (select 1 from public.fh_events where dedupe_key = p_dedupe_key) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  v_source := coalesce(p_attribution->>'source', p_via);
  select * into r from public.fh_resolve_client(p_org_id, p_phone, p_email, p_name, p_address, v_source);
  perform public.fh_attribution_touch(p_org_id, r.client_id, coalesce(p_attribution,'{}'::jsonb) || jsonb_build_object('source', v_source));
  if p_sms_consent and public.fh_normalize_phone(p_phone) is not null then
    perform public.fh_consent_set(p_org_id, r.client_id, 'sms', 'opted_in', p_via);
  end if;
  if public.fh_normalize_email(p_email) is not null then
    perform public.fh_consent_set(p_org_id, r.client_id, 'email', 'opted_in', p_via);
  end if;
  perform public.fh_tag_add(p_org_id, r.client_id, p_via, p_via);
  select user_id into v_owner from public.fh_clients where id = r.client_id;
  v_title := coalesce(nullif(p_data->>'service',''), nullif(p_data->>'job_title',''), 'New lead');
  if not exists (select 1 from public.fh_contacts where client_id = r.client_id and stage in ('lead','quote') and created_at > now() - interval '30 days') then
    insert into public.fh_contacts (user_id, org_id, client_id, name, phone, email, address, job_title, stage, source, notes)
    values (v_owner, p_org_id, r.client_id, coalesce(p_name, p_phone, p_email), public.fh_normalize_phone(p_phone), public.fh_normalize_email(p_email), p_address, v_title, 'lead', v_source, p_message)
    returning id into v_job;
  else
    select id into v_job from public.fh_contacts where client_id = r.client_id and stage in ('lead','quote') order by created_at desc limit 1;
  end if;
  perform public.fh_emit_event(p_org_id, 'lead.captured', r.client_id, v_job,
    jsonb_build_object('via', p_via, 'is_new', r.is_new, 'source', v_source, 'name', p_name, 'phone', p_phone, 'email', p_email, 'message', p_message, 'data', coalesce(p_data,'{}'::jsonb)) || coalesce(p_attribution,'{}'::jsonb),
    p_via, p_dedupe_key);
  return jsonb_build_object('ok', true, 'client_id', r.client_id, 'is_new', r.is_new, 'job_id', v_job);
end $function$
