-- Payment alerts come from the database (owner call 11, 2026-12-02,
-- finding flows-ops-25).
--
-- The owner chose: the person who records a payment gets no alert for it,
-- and the other owners, admins and managers of the company still do.
--
-- Until now the browser wrote the alert itself, into the bell of whoever
-- created the job. Row security (20261117110100_role_boundaries) lets a
-- signed in caller write only into their own bell, so the only alert that
-- ever landed was the one the owner did not want: your own payment ringing
-- your own bell. A teammate's alert was refused. The web app no longer
-- writes the alert at all; this trigger does, for everyone who should see
-- it, whichever screen recorded the payment.
--
-- Who is told: active members of the payment's company whose role is
-- owner, admin or manager, except the signed in person who recorded it.
-- A payment written by server code with no signed in person (an online
-- payment) tells all of them. Crew and foremen are not told; they do not
-- see money.
--
-- What they see matches the alert the web app used to write:
--   title  Payment received · $2,000.00
--   body   the job's name, or the customer's, then the kind unless other
--   link   the job's money tab, or the invoice when there is no job
--
-- A statement that adds more than five payments at once is an import or a
-- repair, not money arriving now, so it tells nobody. A retried save that
-- finds its payment already there updates that row and tells nobody again.
-- If the alerts cannot be written, the payment still saves without them.
--
-- Additive: one function and one trigger, both "create or replace", so it
-- runs twice safely. To turn the alerts off again:
--   alter table public.fh_payments disable trigger fh_payments_alert_team;

create or replace function public.fh_payments_alert_team()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_recorder uuid := auth.uid();
  v_count integer;
  p record;
  v_job_id uuid;
  v_name text;
  v_money text;
  v_kind text;
  v_link text;
begin
  select count(*) into v_count from new_payments;
  if v_count = 0 or v_count > 5 then
    return null;
  end if;

  for p in select * from new_payments loop
    if p.org_id is null then
      continue;
    end if;

    -- The job: the payment's own, or the one its invoice belongs to.
    v_job_id := p.contact_id;
    if v_job_id is null and p.invoice_id is not null then
      select i.contact_id into v_job_id from public.fh_invoices i where i.id = p.invoice_id;
    end if;

    v_name := null;
    if v_job_id is not null then
      select nullif(btrim(c.name), '') into v_name from public.fh_contacts c where c.id = v_job_id;
    end if;
    if v_name is null and p.invoice_id is not null then
      select coalesce(nullif(btrim(cl.company_name), ''), nullif(btrim(cl.name), ''))
        into v_name
        from public.fh_invoices i
        join public.fh_clients cl on cl.id = i.client_id
       where i.id = p.invoice_id;
    end if;

    -- Exact to the cent, sign first: -$1,200.50, $2,000.00.
    v_money := case when p.amount < 0 then '-$' else '$' end
      || to_char(abs(p.amount), 'FM999,999,999,990.00');
    v_kind := case when coalesce(p.kind, 'other') <> 'other' then ' · ' || p.kind else '' end;
    v_link := case
      when v_job_id is not null then '/jobs/' || v_job_id::text || '?tab=financials'
      when p.invoice_id is not null then '/invoices/' || p.invoice_id::text
      else null
    end;

    insert into public.fh_notifications (user_id, org_id, actor_user_id, kind, title, body, link)
    select distinct m.user_id, p.org_id, v_recorder, 'payment_received',
           'Payment received · ' || v_money,
           coalesce(v_name, 'Customer') || v_kind,
           v_link
      from public.org_members m
     where m.org_id = p.org_id
       and m.revoked_at is null
       and m.role::text in ('owner', 'admin', 'manager')
       and m.user_id is distinct from v_recorder;
  end loop;

  return null;
exception when others then
  -- An alert is a courtesy; the payment is the record. If the alerts
  -- cannot be written, they are left out and the payment still saves.
  raise warning 'fh_payments_alert_team: %', sqlerrm;
  return null;
end
$$;

revoke all on function public.fh_payments_alert_team() from public, anon, authenticated;

create or replace trigger fh_payments_alert_team
  after insert on public.fh_payments
  referencing new table as new_payments
  for each statement
  execute function public.fh_payments_alert_team();
