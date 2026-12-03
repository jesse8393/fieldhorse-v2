CREATE OR REPLACE FUNCTION public.fh_automation_tick()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_dispatched int; v_advanced int; v_released int; v_queued int; v_campaigns int; v_url text; v_secret text; v_req bigint;
begin
  v_campaigns := public.fh_campaigns_launch_due(20);
  v_dispatched := public.fh_dispatch_events(500);
  v_advanced := public.fh_advance_runs(200);
  -- a run that just got enqueued by dispatch should not wait a full minute
  v_advanced := v_advanced + public.fh_advance_runs(200);
  v_released := public.fh_outbox_release_holds();
  select count(*) into v_queued from public.fh_outbox o
   where o.status = 'queued' and o.next_attempt_at <= now()
     and (public.fh_engine_enabled(o.org_id)
          or exists (select 1 from public.fh_messages m where m.id = o.message_id and m.sent_by_kind = 'user'));

  if v_queued > 0 then
    select nullif(btrim(value),'') into v_url from public.fh_app_config where key = 'growth_worker_url';
    select nullif(btrim(value),'') into v_secret from public.fh_app_config where key = 'growth_worker_secret';
    if v_url is not null and v_secret is not null and exists (select 1 from pg_extension where extname = 'pg_net') then
      begin
        execute format('select net.http_post(url := %L, headers := %L::jsonb, body := %L::jsonb, timeout_milliseconds := 25000)',
          v_url, jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || v_secret)::text,
          jsonb_build_object('source','tick','queued', v_queued)::text) into v_req;
      exception when others then
        raise warning 'worker ping failed: %', sqlerrm;
      end;
    end if;
  end if;
  return jsonb_build_object('dispatched', v_dispatched, 'advanced', v_advanced, 'released', v_released, 'queued', v_queued, 'campaigns', v_campaigns, 'at', now());
end $function$
