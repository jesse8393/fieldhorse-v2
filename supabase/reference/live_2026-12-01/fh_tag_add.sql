CREATE OR REPLACE FUNCTION public.fh_tag_add(p_org_id uuid, p_client_id uuid, p_tag text, p_source text DEFAULT 'system'::text, p_user uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_tag text := public.fh_slugify(p_tag); v_added boolean := false;
begin
  if auth.uid() is not null and not public.fh_is_org_member(p_org_id) then raise exception 'not allowed'; end if;
  if v_tag = '' then return false; end if;
  if not exists (select 1 from public.fh_clients c where c.id = p_client_id and c.org_id = p_org_id) then
    raise exception 'client does not belong to org';
  end if;
  insert into public.fh_client_tags (client_id, org_id, tag, added_by, source)
  values (p_client_id, p_org_id, v_tag, coalesce(p_user, auth.uid()), coalesce(p_source,'system'))
  on conflict do nothing;
  v_added := found;
  insert into public.fh_tag_defs (org_id, tag) values (p_org_id, v_tag) on conflict do nothing;
  return v_added;
end $function$
