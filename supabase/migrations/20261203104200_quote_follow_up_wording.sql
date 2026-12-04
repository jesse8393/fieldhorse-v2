-- 20261203104200_quote_follow_up_wording.sql
--
-- The rename pass, owner call 2 (2026-12-02, docs/design/naming.md): the
-- priced document a customer approves is a Quote everywhere a person reads
-- it. The day 3 reminder the engine drafts for a sent quote still said
-- "Just making sure that estimate reached you alright." It is the text the
-- owner sends the customer and the body of the reminder in the bell, so it
-- now says "that quote".
--
-- fh_run_follow_up_engine is replaced with its latest definition
-- (20261117100000_follow_ups_in_step.sql, section 5) and that one word
-- changed. Nothing else in the function changes. Reminders already queued
-- keep the text they were written with; no stored row is rewritten.
--
-- Reversible: run section 5 of 20261117100000_follow_ups_in_step.sql again.
-- Checked by scripts/validate-follow-ups-sql.mjs (npm run test:db).

create or replace function public.fh_run_follow_up_engine(p_org_id uuid default null::uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_pipeline   integer := 0;
  v_review     integer := 0;
  v_superseded integer := 0;
  v_waiting    integer := 0;
  v_capped     integer := 0;
  v_rows       integer := 0;
  v_today_count integer;
  v_id         uuid;
  v_heal       jsonb;
  r            record;
begin
  -- One run at a time: a second caller waits and then finds nothing to add.
  perform pg_advisory_xact_lock(hashtext('fh_run_follow_up_engine'));

  -- Close what the rules say should not be open before raising anything new.
  v_heal := public.fh_follow_up_reconcile(true, p_org_id, 45);

  for r in
    with orgs as (
      select s.org_id, s.from_name, s.max_new_per_day,
             s.day3_days, s.day7_days, s.day14_days, s.day30_days,
             s.day3_enabled, s.day7_enabled, s.day14_enabled, s.day30_enabled,
             fh_org_tz(s.org_id) as tz,
             (now() at time zone fh_org_tz(s.org_id))::date as today
        from fh_follow_up_settings s
       where s.enabled and (p_org_id is null or s.org_id = p_org_id)
    ),
    records as (
      -- Open leads with no quote yet.
      select 'lead'::text as record, l.id as lead_id, null::uuid as quote_id,
             l.org_id, l.user_id, l.client_id, 'lead'::text as stage, l.created_at, l.origin_contact_id,
             coalesce(l.last_contact, (l.created_at at time zone o.tz)::date) as anchor_on
        from fh_leads l
        join orgs o on o.org_id = l.org_id
       where l.status = 'open'
         and l.quote_id is null
         and not exists (select 1 from fh_quotes q where q.lead_id = l.id)
      union all
      -- Quotes out with the customer, still valid, not yet a job.
      select 'quote', null::uuid, q.id,
             q.org_id, q.user_id, q.client_id, q.status, q.created_at, q.origin_contact_id,
             (coalesce(greatest(q.sent_at, q.change_requested_at), q.created_at) at time zone o.tz)::date
        from fh_quotes q
        join orgs o on o.org_id = q.org_id
       where q.status in ('sent', 'viewed', 'changes_requested')
         and q.job_id is null
         and (q.expires_at is null or q.expires_at > now())
    ),
    scored as (
      select x.*, o.tz, o.today, o.max_new_per_day,
             coalesce(nullif(btrim(cl.name), ''), 'your customer') as name,
             nullif(btrim(coalesce(cl.phone, '')), '') is not null as has_phone,
             nullif(btrim(rtrim(btrim(coalesce(o.from_name, '')), '.')), '') as company,
             (o.today - x.anchor_on)::integer as days_quiet,
             -- The person who gets it: the record's creator while still in
             -- the company, otherwise the owner.
             coalesce(
               (select m.user_id from org_members m
                 where m.org_id = x.org_id and m.user_id = x.user_id and m.revoked_at is null limit 1),
               (select m.user_id from org_members m
                 where m.org_id = x.org_id and m.revoked_at is null and m.role = 'owner'
                 order by m.joined_at limit 1)
             ) as recipient,
             o.day3_days, o.day7_days, o.day14_days, o.day30_days,
             o.day3_enabled, o.day7_enabled, o.day14_enabled, o.day30_enabled
        from records x
        join orgs o on o.org_id = x.org_id
        join fh_clients cl on cl.id = x.client_id
       -- A customer nobody can reach gets no reminder.
       where nullif(btrim(coalesce(cl.phone, '')), '') is not null
          or nullif(btrim(coalesce(cl.email, '')), '') is not null
    ),
    picked as (
      select sc.*,
             case
               when sc.days_quiet >= sc.day30_days and sc.day30_enabled then 'day30'
               when sc.days_quiet >= sc.day14_days and sc.day14_enabled then 'day14'
               when sc.days_quiet >= sc.day7_days  and sc.day7_enabled  then 'day7'
               when sc.days_quiet >= sc.day3_days  and sc.day3_enabled  then 'day3'
             end as kind,
             case
               when sc.days_quiet >= sc.day30_days and sc.day30_enabled then sc.day30_days
               when sc.days_quiet >= sc.day14_days and sc.day14_enabled then sc.day14_days
               when sc.days_quiet >= sc.day7_days  and sc.day7_enabled  then sc.day7_days
               when sc.days_quiet >= sc.day3_days  and sc.day3_enabled  then sc.day3_days
             end as tier_days,
             case
               when sc.company is not null then 'Hi ' || sc.name || ', this is ' || sc.company || '. '
               else 'Hi ' || sc.name || '. '
             end as greeting
        from scored sc
    )
    select p.*
      from picked p
     where p.kind is not null
       and p.recipient is not null
       -- A tier is raised in the two weeks after its day, never months late.
       and p.days_quiet <= p.tier_days + 14
       -- Not again for this record since its anchor moved (a reminder raised
       -- on the anchor day itself belongs to the cycle before it; the
       -- shortest tier is days later). A record the migration moved keeps
       -- the history of its old fh_contacts row.
       and not exists (
         select 1 from fh_follow_ups f
          where f.kind = p.kind
            and (f.created_at at time zone p.tz)::date > p.anchor_on
            and (   (p.lead_id  is not null and f.lead_id  = p.lead_id)
                 or (p.quote_id is not null and f.quote_id = p.quote_id)
                 or (p.origin_contact_id is not null and f.contact_id = p.origin_contact_id))
       )
     order by p.org_id, p.recipient, p.days_quiet desc, p.created_at
  loop
    -- One open reminder per client and kind (the 091 index). Another record
    -- of the same client holds this kind: wait for it to close.
    if exists (
      select 1 from fh_follow_ups f
       where f.status = 'queued' and f.client_id = r.client_id and f.kind = r.kind
         and coalesce(f.lead_id, f.quote_id) is distinct from coalesce(r.lead_id, r.quote_id)
    ) then
      v_waiting := v_waiting + 1;
      continue;
    end if;

    -- The daily cap per person.
    select count(*) into v_today_count
      from fh_follow_ups f
     where f.user_id = r.recipient and f.org_id = r.org_id and f.kind <> 'review_ask'
       and (f.created_at at time zone r.tz)::date = r.today;
    if v_today_count >= r.max_new_per_day then
      v_capped := v_capped + 1;
      continue;
    end if;

    begin
      -- A newer reminder for the same record replaces the older one.
      update fh_follow_ups f
         set status = 'skipped', closed_reason = 'superseded', completed_at = now()
       where f.status = 'queued'
         and (   (r.lead_id  is not null and f.lead_id  = r.lead_id)
              or (r.quote_id is not null and f.quote_id = r.quote_id));
      get diagnostics v_rows = row_count;

      v_id := null;
      insert into fh_follow_ups
        (org_id, contact_id, lead_id, quote_id, client_id, user_id, kind, channel, due_on, status,
         headline, draft_body, stage_at_queue, days_quiet, anchor_on)
      values (
        r.org_id, null, r.lead_id, r.quote_id, r.client_id, r.recipient, r.kind,
        case when r.kind = 'day7' and r.has_phone then 'call'
             when r.kind = 'day30' or not r.has_phone then 'email'
             else 'text' end,
        r.today, 'queued',
        case r.kind
          when 'day3'  then 'Day 3 touch: '          || r.name
          when 'day7'  then 'Day 7 call: '           || r.name
          when 'day14' then 'Day 14 close out ask: ' || r.name
          when 'day30' then 'Day 30 revival: '       || r.name
        end,
        case
          when r.kind = 'day7' then
            'Call ' || r.name || '. ' || r.days_quiet::text || ' days quiet now. One '
            || 'question to get answered: is this still something you want done this '
            || 'season, or has the timing moved? Both answers are useful.'
          when r.record = 'lead' and r.kind = 'day3' then
            r.greeting
            || 'Thanks for reaching out about your project. I would like to come '
            || 'take a look and get you a number. What day works for you?'
          when r.record = 'lead' and r.kind = 'day14' then
            r.greeting
            || 'I do not want to keep bugging you, so let me ask it straight. '
            || 'Should I close out your request for now, or do you still want me '
            || 'to come take a look? Either answer works for me.'
          when r.record = 'lead' and r.kind = 'day30' then
            r.greeting
            || 'It has been about a month since you reached out about your project. '
            || 'If you are still thinking about it, I can come take a look and put '
            || 'numbers together. No pressure either way. If the timing passed, just '
            || 'say so and I will leave you to it.'
          when r.stage = 'changes_requested' and r.kind = 'day3' then
            r.greeting
            || 'I have not forgotten the changes you asked for on the quote. '
            || 'I will have the updated numbers over to you shortly.'
          when r.kind = 'day3' then
            r.greeting
            || 'Just making sure that quote reached you alright. Any questions '
            || 'on it, text me back and I will get you an answer today.'
          when r.kind = 'day14' then
            r.greeting
            || 'I do not want to keep bugging you, so let me ask it straight. '
            || 'Should I close out your file for now, or is this still live on your '
            || 'end? Either answer works for me.'
          when r.kind = 'day30' then
            r.greeting
            || 'It has been about a month since we talked about your project. My '
            || 'schedule and material prices have both moved since then, so if you '
            || 'are still considering it I can put fresh numbers together for you. '
            || 'No pressure either way. If the timing passed, just say so and I '
            || 'will leave you to it.'
        end,
        r.stage, r.days_quiet, r.anchor_on
      )
      on conflict do nothing
      returning id into v_id;

      if v_id is null then
        -- Something else holds the slot. Undo the supersede above.
        raise exception using errcode = 'FH409', message = 'slot taken';
      end if;

      insert into fh_notifications (user_id, org_id, kind, title, body, link, follow_up_id)
      select f.user_id, f.org_id, 'follow_up_due', f.headline, f.draft_body,
             case when f.lead_id is not null then '/leads/' || f.lead_id::text else '/quotes/' || f.quote_id::text end,
             f.id
        from fh_follow_ups f where f.id = v_id;

      if r.lead_id is not null then
        update fh_leads l set follow_up_on = r.today
         where l.id = r.lead_id and (l.follow_up_on is null or l.follow_up_on > r.today);
      end if;

      v_pipeline := v_pipeline + 1;
      v_superseded := v_superseded + v_rows;
    exception when sqlstate 'FH409' then
      v_waiting := v_waiting + 1;
    end;
  end loop;

  -- Review asks: one per finished job, one per client per 180 days.
  for r in
    select distinct on (coalesce(c.client_id::text, c.id::text))
           c.id, c.org_id, c.client_id, c.name, c.stage,
           nullif(btrim(rtrim(btrim(coalesce(s.from_name, '')), '.')), '') as company,
           nullif(btrim(s.review_link), '') as review_link,
           (now() at time zone fh_org_tz(c.org_id))::date as today,
           ((now() at time zone fh_org_tz(c.org_id))::date - (c.completed_at at time zone fh_org_tz(c.org_id))::date)::integer as days_since,
           nullif(btrim(coalesce(cl.phone, '')), '') is not null as has_phone,
           coalesce(
             (select m.user_id from org_members m
               where m.org_id = c.org_id and m.user_id = c.user_id and m.revoked_at is null limit 1),
             (select m.user_id from org_members m
               where m.org_id = c.org_id and m.revoked_at is null and m.role = 'owner'
               order by m.joined_at limit 1)
           ) as recipient
      from fh_contacts c
      join fh_follow_up_settings s on s.org_id = c.org_id and s.enabled and s.review_ask_enabled
      left join fh_clients cl on cl.id = c.client_id
     where c.completed_at is not null
       and c.completed_at >= now() - interval '45 days'
       and c.stage in ('job', 'closed')
       and (p_org_id is null or c.org_id = p_org_id)
       and (cl.id is null
            or nullif(btrim(coalesce(cl.phone, '')), '') is not null
            or nullif(btrim(coalesce(cl.email, '')), '') is not null)
       and not exists (select 1 from fh_follow_ups f where f.contact_id = c.id and f.kind = 'review_ask')
       and not exists (
         select 1 from fh_follow_ups f
          where c.client_id is not null and f.client_id = c.client_id
            and f.kind = 'review_ask' and f.created_at >= now() - interval '180 days')
     order by coalesce(c.client_id::text, c.id::text), c.completed_at desc
  loop
    continue when r.recipient is null;
    v_id := null;
    insert into fh_follow_ups
      (org_id, contact_id, client_id, user_id, kind, channel, due_on, status,
       headline, draft_body, stage_at_queue, days_quiet, anchor_on)
    values (
      r.org_id, r.id, r.client_id, r.recipient, 'review_ask',
      case when r.has_phone then 'text' else 'email' end, r.today, 'queued',
      'Ask ' || r.name || ' for a review',
      case when r.company is not null then 'Hi ' || r.name || ', this is ' || r.company || '. '
           else 'Hi ' || r.name || '. ' end
      || 'Thank you again for trusting us with that job. If you were happy with '
      || 'how it turned out, a quick review helps a small company more than you '
      || 'would guess. It takes about a minute'
      || case when r.review_link is null then '.' else ': ' || r.review_link end
      || case when r.review_link is null
              then ' Paste your Google review link here before you send this.'
              else '' end,
      r.stage, r.days_since, r.today
    )
    on conflict do nothing
    returning id into v_id;
    if v_id is not null then
      insert into fh_notifications (user_id, org_id, kind, title, body, link, follow_up_id)
      select f.user_id, f.org_id, 'review_ask_due', f.headline, f.draft_body, '/jobs/' || f.contact_id::text, f.id
        from fh_follow_ups f where f.id = v_id;
      v_review := v_review + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'ran_at',             now(),
    'scope',              coalesce(p_org_id::text, 'all enabled orgs'),
    'pipeline_queued',    v_pipeline,
    'review_asks_queued', v_review,
    'superseded',         v_superseded,
    'waiting_on_client',  v_waiting,
    'held_by_daily_cap',  v_capped,
    'reconciled',         v_heal
  );
end;
$function$;

revoke all on function public.fh_run_follow_up_engine(uuid) from public, anon, authenticated;
