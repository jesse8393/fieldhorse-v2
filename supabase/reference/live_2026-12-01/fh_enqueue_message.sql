CREATE OR REPLACE FUNCTION public.fh_enqueue_message(p_org_id uuid, p_client_id uuid, p_contact_id uuid, p_channel text, p_body text, p_subject text DEFAULT NULL::text, p_purpose text DEFAULT 'transactional'::text, p_run_id uuid DEFAULT NULL::uuid, p_sent_by_kind text DEFAULT 'system'::text, p_sent_by_user uuid DEFAULT NULL::uuid, p_phone_number_id uuid DEFAULT NULL::uuid, p_campaign_id uuid DEFAULT NULL::uuid, p_agent_run_id uuid DEFAULT NULL::uuid, p_immediate boolean DEFAULT false, p_body_html text DEFAULT NULL::text, p_media jsonb DEFAULT '[]'::jsonb, p_extra jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_conv uuid; v_msg uuid; v_client record; v_num uuid; v_hold record; v_status text; v_set record;
  v_to text; v_from text; v_kind text;
begin
  perform public.fh_assert_growth_context(p_org_id, p_client_id, p_contact_id, p_phone_number_id);
  select * into v_client from public.fh_clients where id = p_client_id;
  if v_client.id is null then raise exception 'client % not found', p_client_id; end if;
  if p_channel not in ('sms','mms','email','call','voice_drop','messenger','instagram') then raise exception 'unsupported channel %', p_channel; end if;
  select * into v_set from public.fh_org_settings where org_id = p_org_id;
  v_conv := public.fh_conversation_for_client(p_org_id, p_client_id);

  if p_channel in ('sms','mms','call','voice_drop') then
    v_num := coalesce(p_phone_number_id, public.fh_pick_phone_number(p_org_id, p_extra->>'from_number_tag'));
    v_to := public.fh_normalize_phone(v_client.phone);
    perform public.fh_assert_growth_context(p_org_id, p_client_id, p_contact_id, v_num);
    select e164 into v_from from public.fh_phone_numbers where id = v_num and org_id = p_org_id;
  elsif p_channel = 'email' then
    v_to := public.fh_normalize_email(v_client.email);
    v_from := coalesce(v_set.default_from_email, (select c.config->>'from_email' from public.fh_channels c where c.org_id = p_org_id and c.kind = 'email' and c.status = 'active' order by created_at limit 1));
  elsif p_channel in ('messenger','instagram') then
    select f.value #>> '{}' into v_to from public.fh_client_fields f where f.client_id = p_client_id and f.key = p_channel || '_psid';
    select c.external_id into v_from from public.fh_channels c where c.org_id = p_org_id and c.kind = 'messenger' and c.status = 'active' order by created_at limit 1;
  end if;

  select * into v_hold from public.fh_message_hold(p_org_id, p_client_id, p_channel, coalesce(p_purpose,'transactional'), coalesce(p_immediate,false), v_num);
  v_status := case when v_hold.hold_reason is null then 'queued'
                   when v_hold.hold_reason in ('no_phone','no_email') then 'failed'
                   else 'held' end;

  insert into public.fh_messages (org_id, conversation_id, client_id, contact_id, channel, direction, status, hold_reason, purpose,
    subject, body, body_html, from_address, to_address, media, sent_by_user, sent_by_kind, workflow_run_id, agent_run_id, campaign_id, phone_number_id, error)
  values (p_org_id, v_conv, p_client_id, p_contact_id,
    case when p_channel = 'voice_drop' then 'voicemail' else p_channel end,
    'outbound', v_status, v_hold.hold_reason, coalesce(p_purpose,'transactional'),
    p_subject, p_body, p_body_html, v_from, v_to, coalesce(p_media,'[]'::jsonb), p_sent_by_user, coalesce(p_sent_by_kind,'system'),
    p_run_id, p_agent_run_id, p_campaign_id, v_num,
    case when v_status = 'failed' then v_hold.hold_reason end)
  returning id into v_msg;

  if v_status <> 'failed' then
    v_kind := p_channel;
    insert into public.fh_outbox (org_id, kind, payload, status, hold_reason, next_attempt_at, run_id, message_id, client_id, campaign_id, agent_run_id, phone_number_id)
    values (p_org_id, v_kind,
      jsonb_build_object('message_id', v_msg, 'to', v_to, 'from', v_from, 'channel', p_channel, 'purpose', coalesce(p_purpose,'transactional'), 'immediate', coalesce(p_immediate,false)) || coalesce(p_extra,'{}'::jsonb),
      v_status, v_hold.hold_reason, coalesce(v_hold.retry_at, now()), p_run_id, v_msg, p_client_id, p_campaign_id, p_agent_run_id, v_num);
  end if;
  return v_msg;
end $function$
