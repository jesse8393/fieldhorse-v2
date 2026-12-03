CREATE OR REPLACE FUNCTION public.fh_outbox_complete(p_id uuid, p_ok boolean, p_result jsonb DEFAULT '{}'::jsonb, p_error text DEFAULT NULL::text, p_retryable boolean DEFAULT true)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare o record; v_backoff interval;
begin
  select * into o from public.fh_outbox where id = p_id;
  if o.id is null then return; end if;
  if p_ok then
    update public.fh_outbox set status = 'done', result = coalesce(p_result,'{}'::jsonb), done_at = now(), locked_at = null, locked_by = null, last_error = null, updated_at = now() where id = p_id;
    if o.message_id is not null then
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
      values (o.org_id, o.run_id, o.kind, 'info', jsonb_build_object('outbox_id', o.id, 'sent', true, 'result', coalesce(p_result,'{}'::jsonb)));
    end if;
  else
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
    end if;
  end if;
end $function$
