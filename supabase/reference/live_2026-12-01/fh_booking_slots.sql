CREATE OR REPLACE FUNCTION public.fh_booking_slots(p_org_public_key text, p_type_key text, p_from date DEFAULT NULL::date, p_days integer DEFAULT 14)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_org uuid; t public.fh_booking_types; v_tz text; v_day date; v_end_day date; w jsonb; v_ws time; v_we time;
  v_start timestamptz; v_slot_end timestamptz; v_step interval; v_dur interval; v_min_start timestamptz;
  v_out jsonb := '[]'::jsonb; v_day_count int; v_taken int; v_before interval; v_after interval;
begin
  select org_id into v_org from public.fh_org_settings where public_key = p_org_public_key and engine_enabled;
  if v_org is null then return jsonb_build_object('error','unknown org'); end if;
  select * into t from public.fh_booking_types where org_id = v_org and key = p_type_key and status = 'active';
  if t.id is null then return jsonb_build_object('error','unknown booking type'); end if;
  v_tz := public.fh_org_tz(v_org);
  v_dur := make_interval(mins => t.duration_min);
  v_step := make_interval(mins => coalesce(t.slot_interval_min, t.duration_min));
  v_before := make_interval(mins => t.buffer_before_min);
  v_after := make_interval(mins => t.buffer_after_min);
  v_min_start := now() + make_interval(hours => t.min_notice_hours);
  v_day := coalesce(p_from, (now() at time zone v_tz)::date);
  v_end_day := least(v_day + greatest(1, least(p_days, 60)), (now() at time zone v_tz)::date + t.max_days_ahead);

  while v_day <= v_end_day loop
    v_day_count := 0;
    select count(*) into v_taken from public.fh_appointments a
     where a.org_id = v_org and a.booking_type_id = t.id and a.status in ('booked','confirmed')
       and (a.start_at at time zone v_tz)::date = v_day;
    for w in select * from jsonb_array_elements(public.fh_booking_windows(v_org, t, v_day)) loop
      v_ws := (w->>0)::time; v_we := (w->>1)::time;
      v_start := (v_day + v_ws) at time zone v_tz;
      while v_start + v_dur <= (v_day + v_we) at time zone v_tz loop
        v_slot_end := v_start + v_dur;
        if v_start >= v_min_start and (v_taken + v_day_count) < t.max_per_day then
          if not exists (
            select 1 from public.fh_appointments a
             where a.org_id = v_org and a.status in ('booked','confirmed')
               and (array_length(t.assigned_user_ids,1) is null or a.assigned_to is null or a.assigned_to = any (t.assigned_user_ids))
               and a.start_at < v_slot_end + v_after and a.end_at > v_start - v_before
          ) and (not t.block_on_schedule or not exists (
            select 1 from public.fh_schedule s
             where s.org_id = v_org and s.assigned_to = any (t.assigned_user_ids)
               and s.start_at < v_slot_end + v_after and s.end_at > v_start - v_before
          )) then
            v_out := v_out || jsonb_build_object('start', v_start, 'end', v_slot_end, 'day', v_day, 'label', to_char(v_start at time zone v_tz, 'Dy Mon DD, HH12:MI AM'));
            v_day_count := v_day_count + 1;
          end if;
        end if;
        v_start := v_start + v_step;
      end loop;
    end loop;
    v_day := v_day + 1;
  end loop;
  return jsonb_build_object('timezone', v_tz, 'type', jsonb_build_object('key', t.key, 'name', t.name, 'duration_min', t.duration_min, 'description', t.description, 'location_mode', t.location_mode), 'slots', v_out);
end $function$
