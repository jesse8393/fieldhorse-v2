CREATE OR REPLACE FUNCTION public.fh_consent_set(p_org_id uuid, p_client_id uuid, p_channel text, p_status text, p_source text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
  elsif p_channel = 'email' then
    update public.fh_consent set email_status = p_status, email_source = p_source, email_updated_at = now(), updated_at = now()
     where client_id = p_client_id;
  elsif p_channel = 'calls' then
    update public.fh_consent set calls_status = p_status, updated_at = now() where client_id = p_client_id;
  end if;
  perform public.fh_emit_event(p_org_id, 'consent.changed', p_client_id, null,
    jsonb_build_object('channel', p_channel, 'status', p_status, 'source', p_source), 'consent');
end $function$
