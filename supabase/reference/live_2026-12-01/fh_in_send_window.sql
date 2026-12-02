CREATE OR REPLACE FUNCTION public.fh_in_send_window(p_org_id uuid, p_at timestamp with time zone DEFAULT now())
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_set record; v_local time;
begin
  select * into v_set from public.fh_org_settings where org_id = p_org_id;
  if v_set.org_id is null then return true; end if;
  v_local := (p_at at time zone v_set.timezone)::time;
  return v_local >= v_set.send_window_start and v_local < v_set.send_window_end;
end $function$
