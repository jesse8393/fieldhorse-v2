CREATE OR REPLACE FUNCTION public.fh_message_hold(p_org_id uuid, p_client_id uuid, p_channel text, p_purpose text, p_immediate boolean, p_phone_number_id uuid, OUT hold_reason text, OUT retry_at timestamp with time zone)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_set record; v_cons record; v_num record; v_today_count int; v_client record;
begin
  hold_reason := null; retry_at := null;
  select * into v_set from public.fh_org_settings where org_id = p_org_id;
  select * into v_cons from public.fh_consent where client_id = p_client_id;
  select * into v_client from public.fh_clients where id = p_client_id;

  if coalesce(v_cons.dnd_all, false) then hold_reason := 'dnd'; return; end if;

  if p_channel in ('sms','mms') then
    if public.fh_normalize_phone(v_client.phone) is null then hold_reason := 'no_phone'; return; end if;
    if coalesce(v_cons.sms_status,'unknown') = 'opted_out' then hold_reason := 'opted_out'; return; end if;
    if p_purpose = 'marketing' and coalesce(v_set.sms_policy,'strict') = 'strict' and coalesce(v_cons.sms_status,'unknown') <> 'opted_in' then
      hold_reason := 'consent_required'; return;
    end if;
    if p_phone_number_id is null then hold_reason := 'no_number'; return; end if;
    select * into v_num from public.fh_phone_numbers where id = p_phone_number_id;
    if v_num.id is null or v_num.status <> 'active' then hold_reason := 'no_number'; return; end if;
    if v_num.sms_status <> 'approved' then hold_reason := 'a2p_pending'; return; end if;
    if not p_immediate and coalesce(v_set.hold_all_outside_window, true) and not public.fh_in_send_window(p_org_id) then
      hold_reason := 'quiet_hours'; retry_at := public.fh_next_send_window_start(p_org_id); return;
    end if;
    select count(*) into v_today_count from public.fh_messages m
     where m.phone_number_id = p_phone_number_id and m.direction = 'outbound' and m.channel in ('sms','mms')
       and m.status in ('sending','sent','delivered') and m.created_at >= date_trunc('day', now() at time zone coalesce(v_set.timezone,'America/Chicago')) at time zone coalesce(v_set.timezone,'America/Chicago');
    if v_today_count >= coalesce(v_num.daily_sms_cap, 1000) then
      hold_reason := 'daily_cap'; retry_at := public.fh_next_send_window_start(p_org_id); return;
    end if;
    return;
  end if;

  if p_channel = 'email' then
    if public.fh_normalize_email(v_client.email) is null then hold_reason := 'no_email'; return; end if;
    if coalesce(v_cons.email_status,'unknown') = 'opted_out' then hold_reason := 'opted_out'; return; end if;
    if v_set.default_from_email is null and not exists (select 1 from public.fh_channels c where c.org_id = p_org_id and c.kind = 'email' and c.status = 'active') then
      hold_reason := 'no_channel'; return;
    end if;
    return;
  end if;

  if p_channel in ('messenger','instagram') then
    if not exists (select 1 from public.fh_client_fields f where f.client_id = p_client_id and f.key = p_channel || '_psid') then
      hold_reason := 'no_channel'; return;
    end if;
    if not exists (select 1 from public.fh_channels c where c.org_id = p_org_id and c.kind = 'messenger' and c.status = 'active') then
      hold_reason := 'no_channel'; return;
    end if;
    return;
  end if;

  if p_channel in ('call','voice_drop') then
    if public.fh_normalize_phone(v_client.phone) is null then hold_reason := 'no_phone'; return; end if;
    if coalesce(v_cons.calls_status,'unknown') = 'opted_out' then hold_reason := 'opted_out'; return; end if;
    if p_channel = 'voice_drop' and coalesce(v_cons.calls_status,'unknown') <> 'opted_in' then hold_reason := 'consent_required'; return; end if;
    if not p_immediate and not public.fh_in_send_window(p_org_id) then
      hold_reason := 'quiet_hours'; retry_at := public.fh_next_send_window_start(p_org_id); return;
    end if;
    return;
  end if;
  return;
end $function$
