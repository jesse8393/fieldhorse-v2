CREATE OR REPLACE FUNCTION public.fh_outbox_release_holds()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare r record; v_hold record; v_released int := 0;
begin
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
end $function$
