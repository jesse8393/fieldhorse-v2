CREATE OR REPLACE FUNCTION public.auth_user_org_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  select org_id
  from public.org_members
  where user_id = auth.uid()
    and revoked_at is null
$function$
