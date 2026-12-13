// Run with node scripts/validate-change-order-approvals-sql.mjs.
// Reuse the original change order table, triggers and owner policies in
// a disposable database. No production data or Supabase credentials.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { auditDatabase, auditRoles } from './audit-database.mjs'

const db = await auditDatabase('changeorderapprovals')
const read = name => readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8')
const author = '00000000-0000-4000-8000-000000000001'
const successor = '00000000-0000-4000-8000-000000000002'
const job = '00000000-0000-4000-8000-000000000003'
const blocked = sql => assert.rejects(db.query(sql), { code: '23514' }, sql)

try {
  await db.exec(`${auditRoles}
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select '${author}'::uuid $$;
    create table auth.users (id uuid primary key);
    create table public.fh_contacts (id uuid primary key);
    create table public.fh_job_partners (job_id uuid, partner_user_id uuid, status text);
    insert into auth.users values ('${author}'), ('${successor}');
    insert into public.fh_contacts values ('${job}');
    ${await read('019_change_orders')}
    alter table public.fh_change_orders add column org_id uuid;
    grant usage on schema auth, public to authenticated, service_role;
    grant select on public.fh_job_partners to authenticated;
    grant select, insert, update, delete on public.fh_change_orders to authenticated, service_role;
  `)
  const migration = await read('20261213094500_protect_change_order_approvals')
  await db.exec(migration)
  await db.exec(migration)
  await db.exec(`
    set role authenticated;
    insert into public.fh_change_orders (contact_id,user_id,title,description,amount)
      values ('${job}','${author}','Footing','Concrete',1200);
    update public.fh_change_orders set status='sent';
    update public.fh_change_orders set status='approved', approved_by_name='Customer',
      approval_method='signature_typed', approved_at=now() where status='sent';
  `)
  for (const term of ["title='Changed'", "description='New work'", 'amount=12', "status='draft'",
    'approved_at=null', "approved_by_name='Different'", "approval_method='verbal'", 'sequence_number=9',
    "status='void', amount=0", `user_id='${successor}'`]) {
    await blocked(`update public.fh_change_orders set ${term}`)
  }
  await blocked('delete from public.fh_change_orders')
  await db.exec(`
    insert into public.fh_change_orders (contact_id,user_id,title,description,amount)
      values ('${job}','${author}','Revision to CO #1','Reduce depth',-200);
    update public.fh_change_orders set amount=-150 where sequence_number=2;
    delete from public.fh_change_orders where sequence_number=2;
    update public.fh_change_orders set status='void';
  `)
  await blocked("update public.fh_change_orders set status='approved'")
  await blocked('delete from public.fh_change_orders')
  assert.deepEqual((await db.query('select status, description, approved_by_name from public.fh_change_orders')).rows,
    [{ status: 'void', description: 'Concrete', approved_by_name: 'Customer' }])
  await db.exec(`set role service_role; update public.fh_change_orders set user_id='${successor}';`)
  await blocked("update public.fh_change_orders set title='Changed'")
  await db.exec('reset role; delete from public.fh_contacts;')
  assert.equal((await db.query('select * from public.fh_change_orders')).rows.length, 0)
  console.log('PASS change order approvals, draft edits, void history, account handoff and job removal')
} finally {
  await db.close()
}
