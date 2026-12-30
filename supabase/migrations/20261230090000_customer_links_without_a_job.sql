-- Customer links for quotes and for invoices with no job.
--
-- 20261117120000_public_link_scope.sql let the table hold a quote link that
-- names only a quote, and an invoice link that names only a customer. The
-- two access rules below were never brought along: both still asked every
-- link except a statement for a job. So Copy link and Text the link were
-- refused on every quote, and Share link on an invoice with no job.
--
-- The rules now ask for what each kind of link opens:
--   statement     a customer
--   proposal      a quote or a job
--   invoice       a job or a customer
--   change_order  a job
-- and every job, quote or customer a link names must belong to the link's
-- own company. Who may write is unchanged: a member of that company, never
-- crew or foreman (fh_public_links_money_roles).
--
-- Changes two rules in place, touches no rows, and is safe to run twice.
-- To go back, run the two rules saved in the pull request for this file.

alter policy fh_public_links_insert_own on public.fh_public_links
  with check (
    user_id = (select auth.uid())
    and org_id in (select public.auth_user_org_ids())
    and (contact_id is null or exists (
      select 1 from public.fh_contacts c
       where c.id = fh_public_links.contact_id and c.org_id = fh_public_links.org_id))
    and (quote_id is null or exists (
      select 1 from public.fh_quotes q
       where q.id = fh_public_links.quote_id and q.org_id = fh_public_links.org_id))
    and (client_id is null or exists (
      select 1 from public.fh_clients cl
       where cl.id = fh_public_links.client_id and cl.org_id = fh_public_links.org_id))
    and (
      (kind = 'statement' and client_id is not null)
      or (kind = 'proposal' and (quote_id is not null or contact_id is not null))
      or (kind = 'invoice' and (contact_id is not null or client_id is not null))
      or (kind = 'change_order' and contact_id is not null)
    )
  );

alter policy fh_public_links_org_update on public.fh_public_links
  with check (
    org_id in (select public.auth_user_org_ids())
    and (contact_id is null or exists (
      select 1 from public.fh_contacts c
       where c.id = fh_public_links.contact_id and c.org_id = fh_public_links.org_id))
    and (quote_id is null or exists (
      select 1 from public.fh_quotes q
       where q.id = fh_public_links.quote_id and q.org_id = fh_public_links.org_id))
    and (client_id is null or exists (
      select 1 from public.fh_clients cl
       where cl.id = fh_public_links.client_id and cl.org_id = fh_public_links.org_id))
    and (
      (kind = 'statement' and client_id is not null)
      or (kind = 'proposal' and (quote_id is not null or contact_id is not null))
      or (kind = 'invoice' and (contact_id is not null or client_id is not null))
      or (kind = 'change_order' and contact_id is not null)
    )
  );
