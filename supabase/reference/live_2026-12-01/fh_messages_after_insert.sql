CREATE OR REPLACE FUNCTION public.fh_messages_after_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
  update public.fh_conversations c
     set last_message_at = greatest(coalesce(c.last_message_at, new.created_at), new.created_at),
         last_inbound_at = case when new.direction = 'inbound' then new.created_at else c.last_inbound_at end,
         last_outbound_at = case when new.direction = 'outbound' then new.created_at else c.last_outbound_at end,
         last_channel = new.channel,
         last_preview = left(coalesce(new.body, new.subject, new.channel), 140),
         unread_count = case when new.direction = 'inbound' then c.unread_count + 1 else c.unread_count end,
         status = case when new.direction = 'inbound' and c.status in ('closed','snoozed') then 'open' else c.status end,
         updated_at = now()
   where c.id = new.conversation_id;

  update public.fh_clients set last_activity_at = now() where id = new.client_id;

  if new.direction = 'inbound' and new.channel <> 'note' then
    perform public.fh_emit_event(
      new.org_id,
      case when new.channel in ('call','voicemail') then 'call.inbound' else 'message.inbound' end,
      new.client_id, new.contact_id,
      jsonb_build_object(
        'message_id', new.id, 'channel', new.channel, 'body', left(coalesce(new.body,''), 1000),
        'from', new.from_address, 'to', new.to_address, 'call_status', new.call_status,
        'phone_number_id', new.phone_number_id, 'conversation_id', new.conversation_id),
      'messages');
  end if;
  return null;
exception when others then
  -- never block a message insert because of downstream bookkeeping
  raise warning 'fh_messages_after_insert: %', sqlerrm;
  return null;
end $function$
