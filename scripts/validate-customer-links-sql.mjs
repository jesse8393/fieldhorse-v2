// Run with node scripts/validate-customer-links-sql.mjs.
// The live insert and update rules on fh_public_links, in a disposable
// database, before and after the customer links migration. A quote link
// names a quote and no job, and a link for an invoice with no job names a
// customer, so both were refused. No production data or credentials.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { auditDatabase, auditRoles } from './audit-database.mjs'

const db = await auditDatabase('customerlinks')
const migration = await readFile(new URL('../supabase/migrations/20261230090000_customer_links_without_a_job.sql', import.meta.url), 'utf8')
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [owner, admin, crew, stranger] = [1, 2, 3, 4].map(id)
const [ours, theirs] = [id(10), id(11)]
const mine = { contact_id: id(20), quote_id: id(30), client_id: id(40) }
const other = { contact_id: id(21), quote_id: id(31), client_id: id(41) }
let tokens = 0

async function as(user, sql, values = []) {
  await db.exec(`set role authenticated; select set_config('test.uid', '${user}', false);`)
  try { return await db.query(sql, values) } finally { await db.exec('reset role') }
}
function link(user, kind, ids, org = ours) {
  const cols = Object.keys(ids)
  return as(user, `insert into public.fh_public_links (user_id, org_id, kind, token, ${cols.join(', ')})
    values ($1, $2, $3, $4, ${cols.map((_, i) => `$${i + 5}`).join(', ')}) returning id`,
  [user, org, kind, `token${++tokens}`, ...Object.values(ids)])
}
const refused = (promise, why) => assert.rejects(promise, { code: '42501' }, why)
const pick = (from, ...keys) => Object.fromEntries(keys.map((k) => [k, from[k]]))

// The two rules as production has them on 2026-12-30.
const liveRule = `(((kind = 'statement'::text) and (client_id is not null) and (exists (select 1 from public.fh_clients c
    where c.id = fh_public_links.client_id and c.org_id = fh_public_links.org_id)))
  or ((kind <> 'statement'::text) and (contact_id is not null) and (exists (select 1 from public.fh_contacts c
    where c.id = fh_public_links.contact_id and c.org_id = fh_public_links.org_id))))`

try {
  await db.exec(`${auditRoles}
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create table public.org_members (org_id uuid, user_id uuid, role text, revoked_at timestamptz);
    create table public.fh_contacts (id uuid primary key, org_id uuid);
    create table public.fh_quotes (id uuid primary key, org_id uuid);
    create table public.fh_clients (id uuid primary key, org_id uuid);
    create table public.fh_public_links (
      id uuid primary key default gen_random_uuid(), user_id uuid not null, org_id uuid, kind text not null, token text not null unique,
      contact_id uuid, quote_id uuid, client_id uuid, change_order_id uuid, revoked_at timestamptz);
    create function public.auth_user_org_ids() returns setof uuid language sql stable security definer set search_path = pg_catalog, public as
      $$ select org_id from public.org_members where user_id = auth.uid() and revoked_at is null $$;
    create function public.fh_money_visible(p_org_id uuid) returns boolean language sql stable security definer set search_path = pg_catalog, public as
      $$ select not exists (select 1 from public.org_members m where m.org_id = p_org_id and m.user_id = auth.uid() and m.revoked_at is null and m.role in ('foreman', 'crew')) $$;
    insert into public.org_members (org_id, user_id, role) values
      ('${ours}', '${owner}', 'owner'), ('${ours}', '${admin}', 'admin'), ('${ours}', '${crew}', 'crew'), ('${theirs}', '${stranger}', 'owner');
    insert into public.fh_contacts values ('${mine.contact_id}', '${ours}'), ('${other.contact_id}', '${theirs}');
    insert into public.fh_quotes values ('${mine.quote_id}', '${ours}'), ('${other.quote_id}', '${theirs}');
    insert into public.fh_clients values ('${mine.client_id}', '${ours}'), ('${other.client_id}', '${theirs}');
    grant usage on schema auth, public to authenticated;
    grant select, insert, update, delete on all tables in schema public to authenticated;
    ${['fh_contacts', 'fh_quotes', 'fh_clients'].map((t) => `alter table public.${t} enable row level security;
      create policy ${t}_sel on public.${t} for select to authenticated using (org_id in (select public.auth_user_org_ids()));`).join('\n')}
    alter table public.fh_public_links enable row level security;
    create policy fh_public_links_select_own on public.fh_public_links for select to authenticated using (org_id in (select public.auth_user_org_ids()));
    create policy fh_public_links_insert_own on public.fh_public_links for insert to authenticated
      with check (user_id = (select auth.uid()) and org_id in (select public.auth_user_org_ids()) and ${liveRule});
    create policy fh_public_links_org_update on public.fh_public_links for update to authenticated
      using (org_id in (select public.auth_user_org_ids())) with check (org_id in (select public.auth_user_org_ids()) and ${liveRule});
    create policy fh_public_links_money_roles on public.fh_public_links as restrictive for all to authenticated
      using (public.fh_money_visible(org_id)) with check (public.fh_money_visible(org_id));
  `)

  // What a person hit: both refused, though the job link beside them works.
  await refused(link(owner, 'proposal', pick(mine, 'quote_id')), 'quote link before')
  await refused(link(owner, 'invoice', pick(mine, 'client_id')), 'no job invoice link before')
  await link(owner, 'invoice', pick(mine, 'contact_id'))

  await db.exec(migration)
  await db.exec(migration)

  const quoteLink = (await link(owner, 'proposal', pick(mine, 'quote_id'))).rows[0].id
  await link(admin, 'proposal', pick(mine, 'quote_id'))
  await link(owner, 'invoice', pick(mine, 'client_id'))
  await link(owner, 'proposal', pick(mine, 'contact_id'))
  await link(owner, 'invoice', pick(mine, 'contact_id'))
  await link(owner, 'change_order', { ...pick(mine, 'contact_id'), change_order_id: id(50) })
  await link(owner, 'statement', pick(mine, 'client_id'))

  // Another company's quote, customer or job is still out of reach, alone
  // or beside one of our own.
  await refused(link(owner, 'proposal', pick(other, 'quote_id')), 'their quote')
  await refused(link(owner, 'invoice', pick(other, 'client_id')), 'their customer')
  await refused(link(owner, 'invoice', pick(other, 'contact_id')), 'their job')
  await refused(link(owner, 'statement', pick(other, 'client_id')), 'their statement')
  await refused(link(owner, 'proposal', { ...pick(mine, 'quote_id'), ...pick(other, 'contact_id') }), 'our quote on their job')
  await refused(link(stranger, 'proposal', pick(mine, 'quote_id')), 'a stranger writing into our company')
  await refused(link(crew, 'proposal', pick(mine, 'quote_id')), 'crew never share prices')
  // A link has to name what it opens.
  await refused(link(owner, 'proposal', pick(mine, 'client_id')), 'a quote link with no quote')
  await refused(link(owner, 'invoice', pick(mine, 'quote_id')), 'an invoice link with no invoice')
  await refused(link(owner, 'change_order', pick(mine, 'client_id')), 'a change order link with no job')

  // A teammate can turn off a quote link the owner shared, and cannot aim
  // it at another company.
  await refused(as(admin, 'update public.fh_public_links set quote_id = $1 where id = $2', [other.quote_id, quoteLink]), 're aimed')
  assert.equal((await as(admin, 'update public.fh_public_links set revoked_at = now() where id = $1 returning id', [quoteLink])).rows.length, 1)
  assert.equal((await as(stranger, 'select id from public.fh_public_links')).rows.length, 0)
  console.log('PASS customer links for quotes and invoices with no job, company boundaries, crew refusal, teammate revoke')
} finally {
  await db.close()
}
