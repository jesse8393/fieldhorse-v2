CREATE OR REPLACE FUNCTION public.fh_outbox_claim(p_worker text, p_limit integer DEFAULT 25)
 RETURNS SETOF fh_outbox
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
  -- recover stale locks
  update public.fh_outbox set status = 'queued', locked_at = null, locked_by = null, updated_at = now()
   where status = 'processing' and locked_at < now() - interval '10 minutes';

  return query
  with c as (
    select o.id from public.fh_outbox o
     where o.status = 'queued' and o.next_attempt_at <= now()
       and (public.fh_engine_enabled(o.org_id)
            or exists (select 1 from public.fh_messages m where m.id = o.message_id and m.sent_by_kind = 'user'))
     order by o.next_attempt_at, o.created_at
     limit greatest(1, least(p_limit, 200))
     for update skip locked
  )
  update public.fh_outbox o
     set status = 'processing', locked_at = now(), locked_by = p_worker, attempts = o.attempts + 1, updated_at = now()
    from c where o.id = c.id
  returning o.*;
end $function$
