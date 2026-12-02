CREATE OR REPLACE FUNCTION public.fh_agent_run_approve(p_agent_run_id uuid, p_body text DEFAULT NULL::text, p_channel text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare ar record; v_channel text; v_body text; v_subject text; v_msg uuid; a jsonb;
begin
  select * into ar from public.fh_agent_runs where id = p_agent_run_id for update;
  if ar.id is null then raise exception 'agent run not found'; end if;
  if auth.uid() is not null and not public.fh_is_org_member(ar.org_id) then raise exception 'not allowed'; end if;
  perform public.fh_assert_growth_context(ar.org_id, ar.client_id, ar.contact_id);
  if ar.status not in ('proposed') then raise exception 'agent run is %', ar.status; end if;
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
         proposal = coalesce(proposal,'{}'::jsonb) || jsonb_build_object('final_body', v_body), updated_at = now() where id = ar.id;
  return v_msg;
end $function$
