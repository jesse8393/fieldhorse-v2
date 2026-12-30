-- A job with money on the books stays.
--
-- Removing a job takes its payments, invoices and change orders with it.
-- Anyone in the company could do that in two taps, paid invoices and signed
-- change orders included. The app already keeps a sent invoice ("Void this
-- invoice instead so it stays on the books"), and the same now goes for the
-- job that holds it.
--
-- A job that has a payment, an invoice that was sent, overdue or paid, or an
-- approved change order is refused. Drafts and void ones do not hold a job,
-- so a job made by mistake can still go once its records are voided or
-- taken back. The check reads past the row rules, because a crew member
-- cannot see payments and must not be told there are none. It answers only
-- about jobs in the caller's own company, and says yes for any other.
--
-- Closing an account and other server work are not held by row rules and
-- run as before. Touches no rows, and is safe to run twice. To go back:
--   alter policy fh_contacts_del on public.fh_contacts
--     using (org_id in (select public.auth_user_org_ids()));

create or replace function public.fh_job_has_money_records(p_job_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select not exists (
      select 1 from public.fh_contacts c
      where c.id = p_job_id and c.org_id in (select public.auth_user_org_ids())
    )
    or exists (select 1 from public.fh_payments p where p.contact_id = p_job_id)
    or exists (
      select 1 from public.fh_invoices i
      where i.contact_id = p_job_id
        and (i.status not in ('draft', 'void')
          or exists (select 1 from public.fh_payments p where p.invoice_id = i.id))
    )
    or exists (
      select 1 from public.fh_change_orders o
      where o.contact_id = p_job_id and o.status = 'approved'
    )
$$;

revoke all on function public.fh_job_has_money_records(uuid) from public, anon;
grant execute on function public.fh_job_has_money_records(uuid) to authenticated;

alter policy fh_contacts_del on public.fh_contacts
  using (
    org_id in (select public.auth_user_org_ids())
    and not public.fh_job_has_money_records(id)
  );
