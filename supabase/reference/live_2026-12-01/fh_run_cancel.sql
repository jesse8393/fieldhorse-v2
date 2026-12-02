CREATE OR REPLACE FUNCTION public.fh_run_cancel(p_run_id uuid, p_reason text DEFAULT 'cancelled'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare r record;
begin
  select * into r from public.fh_workflow_runs where id = p_run_id;
  if r.id is null then return; end if;
  if auth.uid() is not null and not public.fh_is_org_member(r.org_id) then raise exception 'not allowed'; end if;
  update public.fh_workflow_runs set status = 'cancelled', ended_at = now(), ended_reason = p_reason, updated_at = now()
   where id = p_run_id and status in ('active','waiting');
  update public.fh_outbox set status = 'canceled', updated_at = now() where run_id = p_run_id and status in ('queued','held');
  update public.fh_messages set status = 'canceled', updated_at = now() where workflow_run_id = p_run_id and status in ('queued','held');
  insert into public.fh_workflow_run_events (org_id, run_id, step_type, status, detail) values (r.org_id, p_run_id, 'cancel', 'end', jsonb_build_object('reason', p_reason));
end $function$
