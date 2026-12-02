// Payment alerts (20261202120000_payment_alerts.sql, owner call 11).
// Applies the migration twice in a disposable PGlite database, with the
// production row security on fh_notifications (a signed in caller writes
// only into their own bell), and checks who is told when a payment is
// recorded: the company's owners, admins and managers, never the person
// who recorded it, never crew or a removed member, never another company;
// what they read; that a retried save or a bulk import tells nobody; and
// that a payment written with no signed in person tells them all.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { auditDatabase, auditRoles } from './audit-database.mjs'

const MIGRATION = '20261202120000_payment_alerts.sql'
const db = await auditDatabase('paymentalerts')
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let checks = 0
const equal = (a, b, label) => { assert.deepEqual(a, b, label); checks++; console.log(`PASS ${label}`) }
const as = async user => {
  await db.query('reset role')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ? id(user) : ''])
  await db.query(user ? 'set role authenticated' : 'reset role')
}
// Every alert written so far, read past row security, oldest first.
const alerts = async () => {
  await db.query('reset role')
  const { rows } = await db.query('select user_id, org_id, actor_user_id, kind, title, body, link, read_at from public.fh_notifications order by created_at, user_id')
  await db.query('delete from public.fh_notifications')
  return rows
}
const recipients = rows => rows.map(r => r.user_id).sort()

const ORG = 100, OTHER_ORG = 200
const OWNER = 1, MANAGER = 2, CREW = 3, REMOVED_OWNER = 4, ADMIN = 7, FOREMAN = 8, OTHER_OWNER = 9
const JOB = 10, INVOICE_ON_JOB = 20, INVOICE_ALONE = 21, CLIENT = 30, OTHER_JOB = 11

try {
  const migration = await readFile(new URL(`../supabase/migrations/${MIGRATION}`, import.meta.url), 'utf8')
  equal(/\b(delete|drop|truncate)\b/i.test(migration), false, 'the migration holds no word that asks the owner for approval')

  await db.exec(`${auditRoles}
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create table public.org_members(org_id uuid, user_id uuid, role text, revoked_at timestamptz);
    create table public.fh_contacts(id uuid primary key, user_id uuid, org_id uuid, name text);
    create table public.fh_clients(id uuid primary key, org_id uuid, name text, company_name text);
    create table public.fh_invoices(id uuid primary key, user_id uuid, org_id uuid, contact_id uuid, client_id uuid, title text);
    create table public.fh_payments(id uuid primary key default gen_random_uuid(), user_id uuid not null, org_id uuid, contact_id uuid, invoice_id uuid,
      amount numeric not null, method text, kind text, reference text, paid_on date, created_at timestamptz default now());
    create table public.fh_notifications(id uuid primary key default gen_random_uuid(), user_id uuid not null, org_id uuid, actor_user_id uuid,
      kind text not null, title text not null, body text, link text, read_at timestamptz, created_at timestamptz not null default clock_timestamp());
    grant usage on schema public, auth to authenticated, anon;
    grant select, insert, update on public.fh_payments to authenticated;
    grant select, insert on public.fh_notifications to authenticated;
    create function public.fh_is_org_member(org uuid) returns boolean language sql stable security definer as $$
      select exists (select 1 from public.org_members where org_id = org and user_id = auth.uid() and revoked_at is null) $$;
    alter table public.fh_payments enable row level security;
    create policy member on public.fh_payments to authenticated
      using (public.fh_is_org_member(org_id)) with check (public.fh_is_org_member(org_id));
    -- As production (20261117110100_role_boundaries, DB-12): your own bell only.
    alter table public.fh_notifications enable row level security;
    create policy fh_notifications_own on public.fh_notifications to authenticated
      using (user_id = auth.uid()) with check (user_id = auth.uid());
    insert into public.org_members values
      ('${id(ORG)}','${id(OWNER)}','owner',null), ('${id(ORG)}','${id(MANAGER)}','manager',null),
      ('${id(ORG)}','${id(CREW)}','crew',null), ('${id(ORG)}','${id(REMOVED_OWNER)}','owner',now()),
      ('${id(ORG)}','${id(ADMIN)}','admin',null), ('${id(ORG)}','${id(FOREMAN)}','foreman',null),
      ('${id(OTHER_ORG)}','${id(OTHER_OWNER)}','owner',null);
    insert into public.fh_contacts values ('${id(JOB)}','${id(OWNER)}','${id(ORG)}','Kitchen remodel'), ('${id(OTHER_JOB)}','${id(OTHER_OWNER)}','${id(OTHER_ORG)}','Barn');
    insert into public.fh_clients values ('${id(CLIENT)}','${id(ORG)}','Dana Reyes','Reyes Homes');
    insert into public.fh_invoices values
      ('${id(INVOICE_ON_JOB)}','${id(OWNER)}','${id(ORG)}','${id(JOB)}','${id(CLIENT)}','Deposit'),
      ('${id(INVOICE_ALONE)}','${id(OWNER)}','${id(ORG)}',null,'${id(CLIENT)}','Repair call');
  `)
  await db.exec(migration)
  await db.exec(migration)
  equal(true, true, 'the migration runs twice')
  await alerts()

  const pay = (fields) => {
    const f = { user_id: id(OWNER), org_id: id(ORG), contact_id: null, invoice_id: null, amount: 2000, kind: 'other', ...fields }
    return db.query('insert into public.fh_payments(id, user_id, org_id, contact_id, invoice_id, amount, kind) values (coalesce($1, gen_random_uuid()), $2, $3, $4, $5, $6, $7)',
      [f.id ?? null, f.user_id, f.org_id, f.contact_id, f.invoice_id, f.amount, f.kind])
  }

  // A manager records a deposit on the owner's job.
  await as(MANAGER)
  await pay({ contact_id: id(JOB), amount: 2000, kind: 'deposit' })
  let rows = await alerts()
  equal(recipients(rows), [id(OWNER), id(ADMIN)].sort(), "a manager's payment tells the owner and the admin, not the manager, crew, a foreman, a removed owner or another company")
  equal(rows[0], { user_id: rows[0].user_id, org_id: id(ORG), actor_user_id: id(MANAGER), kind: 'payment_received', title: 'Payment received · $2,000.00', body: 'Kitchen remodel · deposit', link: `/jobs/${id(JOB)}?tab=financials`, read_at: null }, 'the alert reads as before: amount to the cent, job and kind, the job money tab, unread, with who recorded it')

  // The owner records one: their own bell stays quiet.
  await as(OWNER)
  await pay({ contact_id: id(JOB), amount: 1234.5 })
  rows = await alerts()
  equal(recipients(rows), [id(MANAGER), id(ADMIN)].sort(), "the owner's own payment tells the manager and the admin, never the owner")
  equal(rows.map(r => [r.title, r.body]), [['Payment received · $1,234.50', 'Kitchen remodel'], ['Payment received · $1,234.50', 'Kitchen remodel']], 'cents show and an other kind adds no tag')

  // A payment against an invoice names the invoice's job, or its customer.
  await pay({ invoice_id: id(INVOICE_ON_JOB), amount: 500, kind: 'progress' })
  rows = await alerts()
  equal([rows[0].body, rows[0].link], ['Kitchen remodel · progress', `/jobs/${id(JOB)}?tab=financials`], "an invoice payment names the invoice's job and opens its money tab")
  await pay({ invoice_id: id(INVOICE_ALONE), amount: 300 })
  rows = await alerts()
  equal([rows[0].body, rows[0].link], ['Reyes Homes', `/invoices/${id(INVOICE_ALONE)}`], 'an invoice with no job names the customer company and opens the invoice')

  // A retried save of the same payment updates it and tells nobody again.
  const PAYMENT = id(90)
  await pay({ id: PAYMENT, contact_id: id(JOB), amount: 700 })
  await alerts()
  await db.query("insert into public.fh_payments(id, user_id, org_id, contact_id, amount, kind) values ($1, $2, $3, $4, 750, 'other') on conflict (id) do update set amount = excluded.amount",
    [PAYMENT, id(OWNER), id(ORG), id(JOB)])
  equal(await alerts(), [], 'a retried save that finds its payment tells nobody again')

  // A refund reads with the sign first.
  await pay({ contact_id: id(JOB), amount: -1200.5 })
  rows = await alerts()
  equal(rows[0].title, 'Payment received · -$1,200.50', 'a negative amount reads -$1,200.50')

  // An import of many payments in one statement tells nobody.
  await db.query(`insert into public.fh_payments(user_id, org_id, contact_id, amount, kind)
    select $1, $2, $3, 100 + n, 'other' from generate_series(1, 6) n`, [id(OWNER), id(ORG), id(JOB)])
  equal(await alerts(), [], 'six payments in one statement (an import) tell nobody')
  await db.query(`insert into public.fh_payments(user_id, org_id, contact_id, amount, kind)
    select $1, $2, $3, 100 + n, 'other' from generate_series(1, 2) n`, [id(OWNER), id(ORG), id(JOB)])
  equal((await alerts()).length, 4, 'two payments in one statement tell the manager and the admin once each')

  // Server code with no signed in person (an online payment) tells all of them.
  await as(null)
  await pay({ contact_id: id(JOB), amount: 900 })
  rows = await alerts()
  equal(recipients(rows), [id(OWNER), id(MANAGER), id(ADMIN)].sort(), 'a payment written with no signed in person tells every owner, admin and manager')
  equal(rows[0].actor_user_id, null, 'and names nobody as who recorded it')

  // Another company is told only about its own.
  await pay({ user_id: id(OTHER_OWNER), org_id: id(OTHER_ORG), contact_id: id(OTHER_JOB), amount: 50 })
  rows = await alerts()
  equal(recipients(rows), [id(OTHER_OWNER)], "another company's payment tells only that company")

  // A payment with no company tells nobody.
  await pay({ org_id: null, contact_id: id(JOB), amount: 10 })
  equal(await alerts(), [], 'a payment with no company tells nobody')

  // An alert that cannot be written never costs the payment.
  await db.query('reset role')
  await db.query("alter table public.fh_notifications add constraint refuse_payment_alerts check (kind <> 'payment_received')")
  await as(MANAGER)
  await pay({ id: id(91), contact_id: id(JOB), amount: 333 })
  await db.query('reset role')
  equal((await db.query('select amount::float from public.fh_payments where id = $1', [id(91)])).rows, [{ amount: 333 }], 'a payment saves even when its alert cannot be written')
  equal(await alerts(), [], 'and that failed alert leaves nothing half written')
  await db.query('alter table public.fh_notifications drop constraint refuse_payment_alerts')

  // Signed in people still cannot write into someone else's bell themselves.
  await as(MANAGER)
  await assert.rejects(() => db.query("insert into public.fh_notifications(user_id, org_id, kind, title) values ($1, $2, 'payment_received', 'x')", [id(OWNER), id(ORG)]))
  checks++; console.log("PASS a signed in member still cannot write into another member's bell directly")
  await assert.rejects(() => db.query('select public.fh_payments_alert_team()'))
  checks++; console.log('PASS the alert function cannot be called directly')

  console.log(`${checks} payment alert checks passed.`)
} finally { await db.close() }
