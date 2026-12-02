CREATE OR REPLACE FUNCTION public.fh_form_submit(p_org_public_key text, p_form_key text, p_data jsonb, p_attribution jsonb DEFAULT '{}'::jsonb, p_ip_hash text DEFAULT NULL::text, p_user_agent text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_org uuid; f record; r record; v_name text; v_phone text; v_email text; v_addr text; v_sub uuid; v_job uuid; v_owner uuid;
  v_tag text; v_title text; v_source text; v_consent boolean;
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

  select * into r from public.fh_resolve_client(v_org, v_phone, v_email, v_name, v_addr, v_source);

  insert into public.fh_form_submissions (org_id, form_id, client_id, data, attribution, ip_hash, user_agent)
  values (v_org, f.id, r.client_id, coalesce(p_data,'{}'::jsonb), coalesce(p_attribution,'{}'::jsonb), p_ip_hash, p_user_agent)
  returning id into v_sub;
  update public.fh_forms set submissions_count = submissions_count + 1, updated_at = now() where id = f.id;

  perform public.fh_attribution_touch(v_org, r.client_id, coalesce(p_attribution,'{}'::jsonb) || jsonb_build_object('form_key', f.key, 'source', v_source));

  -- consent: only what the form actually captured
  v_consent := lower(coalesce(p_data->>'sms_consent', p_data->>'consent', p_data->>'text_ok', 'false')) in ('true','yes','on','1');
  if public.fh_normalize_phone(v_phone) is not null and v_consent then
    perform public.fh_consent_set(v_org, r.client_id, 'sms', 'opted_in', 'form:' || f.key);
  end if;
  if public.fh_normalize_email(v_email) is not null then
    perform public.fh_consent_set(v_org, r.client_id, 'email', 'opted_in', 'form:' || f.key);
  end if;

  for v_tag in select jsonb_array_elements_text(coalesce(f.settings->'tags','[]'::jsonb)) loop
    perform public.fh_tag_add(v_org, r.client_id, v_tag, 'form:' || f.key);
  end loop;

  -- open a job so the lead shows in the pipeline
  if coalesce((f.settings->>'create_job')::boolean, true) then
    select user_id into v_owner from public.fh_clients where id = r.client_id;
    v_title := coalesce(nullif(p_data->>'service',''), nullif(p_data->>'project',''), nullif(p_data->>'service_type',''), f.settings->>'default_job_title', 'New lead');
    if not exists (select 1 from public.fh_contacts where client_id = r.client_id and stage in ('lead','quote') and created_at > now() - interval '30 days') then
      insert into public.fh_contacts (user_id, org_id, client_id, name, phone, email, address, job_title, job_type, stage, source, notes)
      values (v_owner, v_org, r.client_id, coalesce(v_name, v_phone, v_email), public.fh_normalize_phone(v_phone), public.fh_normalize_email(v_email), v_addr,
              v_title, nullif(p_data->>'job_type',''), 'lead', v_source,
              nullif(concat_ws(E'\n', nullif(p_data->>'message',''), nullif(p_data->>'details',''), nullif(p_data->>'notes','')), ''))
      returning id into v_job;
      update public.fh_form_submissions set contact_id = v_job where id = v_sub;
    else
      select id into v_job from public.fh_contacts where client_id = r.client_id and stage in ('lead','quote') order by created_at desc limit 1;
    end if;
  end if;

  perform public.fh_emit_event(v_org, 'form.submitted', r.client_id, v_job,
    jsonb_build_object('form_key', f.key, 'form_id', f.id, 'submission_id', v_sub, 'is_new', r.is_new, 'source', v_source, 'data', coalesce(p_data,'{}'::jsonb)) || coalesce(p_attribution,'{}'::jsonb), 'forms');
  perform public.fh_emit_event(v_org, 'lead.captured', r.client_id, v_job,
    jsonb_build_object('via', 'form', 'form_key', f.key, 'is_new', r.is_new, 'source', v_source, 'name', v_name, 'phone', v_phone, 'email', v_email, 'message', coalesce(p_data->>'message', p_data->>'details')) || coalesce(p_attribution,'{}'::jsonb), 'forms');

  return jsonb_build_object('ok', true, 'client_id', r.client_id, 'is_new', r.is_new, 'submission_id', v_sub, 'job_id', v_job,
    'redirect_url', f.settings->>'redirect_url', 'thank_you', f.settings->>'thank_you');
end $function$
