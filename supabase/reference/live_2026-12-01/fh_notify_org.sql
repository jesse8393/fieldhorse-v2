CREATE OR REPLACE FUNCTION public.fh_notify_org(p_org_id uuid, p_kind text, p_title text, p_body text DEFAULT NULL::text, p_link text DEFAULT NULL::text, p_to text DEFAULT 'owners'::text, p_user_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_ids uuid[]; v_set record; n int := 0; u uuid;
begin
  select * into v_set from public.fh_org_settings where org_id = p_org_id;
  if p_user_ids is not null and array_length(p_user_ids,1) > 0 then
    v_ids := p_user_ids;
  elsif array_length(v_set.owner_notify_user_ids,1) > 0 then
    v_ids := v_set.owner_notify_user_ids;
  else
    select coalesce(array_agg(user_id), '{}') into v_ids from public.org_members
     where org_id = p_org_id and revoked_at is null and (p_to = 'all' or role in ('owner','admin','manager'));
  end if;
  foreach u in array coalesce(v_ids,'{}'::uuid[]) loop
    insert into public.fh_notifications (user_id, org_id, kind, title, body, link) values (u, p_org_id, p_kind, p_title, p_body, p_link);
    n := n + 1;
  end loop;
  return n;
end $function$
