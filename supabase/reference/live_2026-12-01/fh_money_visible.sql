CREATE OR REPLACE FUNCTION public.fh_money_visible(p_org_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  select not exists (
    select 1 from public.org_members m
     where m.org_id = p_org_id
       and m.user_id = (select auth.uid())
       and m.revoked_at is null
       and m.role in ('foreman', 'crew')
  )
$function$
