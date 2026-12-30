-- A partner sees a shared job's money and never changes it.
--
-- A partner is someone in another company who accepted an invite to one
-- job. The rules on payments, expenses, subs, quote lines and quote
-- versions let that person add, change and remove rows, and the job itself
-- took a new price, cost, stage or completion from them. Only the company
-- that owns the job should do that.
--
-- 1. Writes on the five money tables now need membership in the row's
--    company. The read rules are not touched, so a partner still sees what
--    they were invited to see. Crew logging a receipt is unchanged.
-- 2. A new guard on fh_contacts refuses a change to a job's money, stage or
--    customer from anyone outside the job's company. The guard for crew and
--    foreman (fh_contacts_guard_money_fields) stays as it is. Work by the
--    server, and updates made by other triggers, pass as before.
--
-- On 2026-12-30 no partner had ever written a row in these tables. Touches
-- no rows, and is safe to run twice. To go back, turn the guard off with
-- `alter table public.fh_contacts disable trigger fh_contacts_guard_shared_job`
-- and add the partner half back to the fifteen rules, as the pull request for
-- this file shows.

alter policy fh_payments_ins on public.fh_payments
  with check (org_id in (select public.auth_user_org_ids()));
alter policy fh_payments_upd on public.fh_payments
  using (org_id in (select public.auth_user_org_ids()))
  with check (org_id in (select public.auth_user_org_ids()));
alter policy fh_payments_del on public.fh_payments
  using (org_id in (select public.auth_user_org_ids()));

alter policy fh_expenses_ins on public.fh_expenses
  with check (org_id in (select public.auth_user_org_ids()));
alter policy fh_expenses_upd on public.fh_expenses
  using (org_id in (select public.auth_user_org_ids()))
  with check (org_id in (select public.auth_user_org_ids()));
alter policy fh_expenses_del on public.fh_expenses
  using (org_id in (select public.auth_user_org_ids()));

alter policy fh_subs_ins on public.fh_subs
  with check (org_id in (select public.auth_user_org_ids()));
alter policy fh_subs_upd on public.fh_subs
  using (org_id in (select public.auth_user_org_ids()))
  with check (org_id in (select public.auth_user_org_ids()));
alter policy fh_subs_del on public.fh_subs
  using (org_id in (select public.auth_user_org_ids()));

alter policy fh_quote_items_ins on public.fh_quote_items
  with check (org_id in (select public.auth_user_org_ids()));
alter policy fh_quote_items_upd on public.fh_quote_items
  using (org_id in (select public.auth_user_org_ids()))
  with check (org_id in (select public.auth_user_org_ids()));
alter policy fh_quote_items_del on public.fh_quote_items
  using (org_id in (select public.auth_user_org_ids()));

alter policy fh_quote_versions_ins on public.fh_quote_versions
  with check (org_id in (select public.auth_user_org_ids()));
alter policy fh_quote_versions_upd on public.fh_quote_versions
  using (org_id in (select public.auth_user_org_ids()))
  with check (org_id in (select public.auth_user_org_ids()));
alter policy fh_quote_versions_del on public.fh_quote_versions
  using (org_id in (select public.auth_user_org_ids()));

create or replace function public.fh_contacts_guard_shared_job()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if auth.uid() is null or old.org_id is null or pg_trigger_depth() > 1 then
    return new;
  end if;
  if old.org_id in (select public.auth_user_org_ids()) then
    return new;
  end if;
  if new.amount is distinct from old.amount
     or new.cost is distinct from old.cost
     or new.stage is distinct from old.stage
     or new.completed_at is distinct from old.completed_at
     or new.proposal_status is distinct from old.proposal_status
     or new.approved_quote_version_id is distinct from old.approved_quote_version_id
     or new.client_id is distinct from old.client_id
     or new.partner_shared is distinct from old.partner_shared then
    raise exception 'Only the company that shared this job can change its price, stage or customer.'
      using errcode = '42501';
  end if;
  return new;
end
$$;

revoke all on function public.fh_contacts_guard_shared_job() from public, anon, authenticated;

create or replace trigger fh_contacts_guard_shared_job
  before update on public.fh_contacts
  for each row execute function public.fh_contacts_guard_shared_job();
