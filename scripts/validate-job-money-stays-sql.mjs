// Run with node scripts/validate-job-money-stays-sql.mjs.
// A job with payments, sent invoices or approved change orders cannot be
// deleted. Starts from the live rule (2026-12-30), shows the owner erasing a
// paid job, applies the migration, then checks what may still go. No
// production data or credentials.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { auditDatabase, auditRoles } from './audit-database.mjs'

const db = await auditDatabase('jobmoney')
const migration = await readFile(new URL('../supabase/migrations/20261230092000_jobs_with_money_stay.sql', import.meta.url), 'utf8')
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [owner, crew, stranger] = [1, 2, 3].map(id)
const [ours, theirs] = [id(10), id(11)]

async function as(user, sql, values = []) {
  await db.exec(`set role authenticated; select set_config('test.uid', '${user}', false);`)
  try { return await db.query(sql, values) } finally { await db.exec('reset role') }
}
const count = async (table, job) => Number((await db.query(`select count(*) n from public.${table} where contact_id = $1`, [job])).rows[0].n)
const removeJob = async (user, job) => (await as(user, 'delete from public.fh_contacts where id = $1 returning id', [job])).rows.length
let next = 100
async function job({ payment, invoice, order, invoicePayment, org = ours } = {}) {
  const jobId = id(next++)
  await db.query('insert into public.fh_contacts (id, org_id) values ($1, $2)', [jobId, org])
  if (payment) await db.query('insert into public.fh_payments (org_id, contact_id, amount) values ($1, $2, 100)', [org, jobId])
  if (invoice) {
    const invoiceId = id(next++)
    await db.query('insert into public.fh_invoices (id, org_id, contact_id, status) values ($1, $2, $3, $4)', [invoiceId, org, jobId, invoice])
    if (invoicePayment) await db.query('insert into public.fh_payments (org_id, invoice_id, amount) values ($1, $2, 100)', [org, invoiceId])
  }
  if (order) await db.query('insert into public.fh_change_orders (org_id, contact_id, status) values ($1, $2, $3)', [org, jobId, order])
  return jobId
}

try {
  await db.exec(`${auditRoles}
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create table public.org_members (org_id uuid, user_id uuid, role text, revoked_at timestamptz);
    create function public.auth_user_org_ids() returns setof uuid language sql stable security definer set search_path = pg_catalog, public as
      $$ select org_id from public.org_members where user_id = auth.uid() and revoked_at is null $$;
    create function public.fh_money_visible(p_org_id uuid) returns boolean language sql stable security definer set search_path = pg_catalog, public as
      $$ select not exists (select 1 from public.org_members m where m.org_id = p_org_id and m.user_id = auth.uid() and m.role in ('foreman', 'crew')) $$;
    insert into public.org_members (org_id, user_id, role) values ('${ours}', '${owner}', 'owner'), ('${ours}', '${crew}', 'crew'), ('${theirs}', '${stranger}', 'owner');
    create table public.fh_contacts (id uuid primary key, org_id uuid);
    create table public.fh_invoices (id uuid primary key default gen_random_uuid(), org_id uuid, contact_id uuid references public.fh_contacts (id) on delete cascade, status text);
    create table public.fh_payments (id uuid primary key default gen_random_uuid(), org_id uuid, amount numeric,
      contact_id uuid references public.fh_contacts (id) on delete cascade, invoice_id uuid references public.fh_invoices (id) on delete set null);
    create table public.fh_change_orders (id uuid primary key default gen_random_uuid(), org_id uuid, contact_id uuid references public.fh_contacts (id) on delete cascade, status text);
    alter table public.fh_contacts enable row level security;
    create policy fh_contacts_sel on public.fh_contacts for select to authenticated using (org_id in (select public.auth_user_org_ids()));
    create policy fh_contacts_del on public.fh_contacts for delete to authenticated using (org_id in (select public.auth_user_org_ids()));
    ${['fh_invoices', 'fh_payments', 'fh_change_orders'].map((t) => `alter table public.${t} enable row level security;
      create policy ${t}_sel on public.${t} for select to authenticated using (org_id in (select public.auth_user_org_ids()) and public.fh_money_visible(org_id));`).join('\n')}
    grant usage on schema auth, public to authenticated;
    grant select, insert, update, delete on all tables in schema public to authenticated;
  `)

  // Until now two taps erased a paid job's books, from any role.
  const before = await job({ payment: true, invoice: 'paid', order: 'approved' })
  assert.equal(await removeJob(crew, before), 1)
  for (const t of ['fh_payments', 'fh_invoices', 'fh_change_orders']) assert.equal(await count(t, before), 0, `${t} erased before`)

  await db.exec(migration)
  await db.exec(migration)

  for (const [what, has] of Object.entries({
    'a payment': { payment: true }, 'a sent invoice': { invoice: 'sent' }, 'an overdue invoice': { invoice: 'overdue' },
    'a paid invoice': { invoice: 'paid' }, 'an approved change order': { order: 'approved' },
    'a payment on a void invoice': { invoice: 'void', invoicePayment: true }
  })) {
    const kept = await job(has)
    assert.equal(await removeJob(owner, kept), 0, `a job with ${what} went for the owner`)
    // Crew cannot see payments; the refusal does not depend on that.
    assert.equal(await removeJob(crew, kept), 0, `a job with ${what} went for crew`)
    if (has.payment) assert.equal(await count('fh_payments', kept), 1)
    if (has.invoice) assert.equal(await count('fh_invoices', kept), 1)
    if (has.order) assert.equal(await count('fh_change_orders', kept), 1)
  }
  for (const [what, has] of Object.entries({
    nothing: {}, 'a draft invoice': { invoice: 'draft' }, 'a void invoice': { invoice: 'void' },
    'a draft change order': { order: 'draft' }, 'a rejected change order': { order: 'rejected' }, 'a void change order': { order: 'void' }
  })) assert.equal(await removeJob(owner, await job(has)), 1, `a job with ${what} stayed`)

  // Taking the payment back frees the job.
  const freed = await job({ payment: true })
  await db.query('delete from public.fh_payments where contact_id = $1', [freed])
  assert.equal(await removeJob(owner, freed), 1)

  // Another company neither removes the job nor learns what it holds.
  const empty = await job()
  assert.equal(await removeJob(stranger, empty), 0)
  assert.equal((await as(stranger, 'select public.fh_job_has_money_records($1) has', [empty])).rows[0].has, true)
  assert.equal((await as(owner, 'select public.fh_job_has_money_records($1) has', [empty])).rows[0].has, false)
  await db.exec('set role anon')
  await assert.rejects(db.query('select public.fh_job_has_money_records($1)', [empty]), { code: '42501' })
  await db.exec('reset role')

  // Closing an account runs on the server, past the row rules.
  const closing = await job({ payment: true, invoice: 'paid' })
  assert.equal((await db.query('delete from public.fh_contacts where id = $1 returning id', [closing])).rows.length, 1)
  console.log('PASS jobs with money stay for every role, drafts and voids may go, other companies learn nothing, account closing works')
} finally {
  await db.close()
}
