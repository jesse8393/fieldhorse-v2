CREATE OR REPLACE FUNCTION public.fh_is_org_manager(p_org_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  select exists (
    select 1 from public.org_members m
    where m.org_id = p_org_id
      and m.user_id = (select auth.uid())
      and m.revoked_at is null
      and m.role in ('owner','admin','manager')
  )
$function$
