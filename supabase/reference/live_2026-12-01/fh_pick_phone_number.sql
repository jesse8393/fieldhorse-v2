CREATE OR REPLACE FUNCTION public.fh_pick_phone_number(p_org_id uuid, p_tag text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  select id from public.fh_phone_numbers
   where org_id = p_org_id and status = 'active'
   order by (p_tag is not null and source_tag = p_tag) desc, is_default desc, (sms_status = 'approved') desc, created_at
   limit 1
$function$
