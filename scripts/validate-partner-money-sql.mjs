// Run with node scripts/validate-partner-money-sql.mjs.
// A partner from another company sees a shared job's money and never
// changes it. Starts from the live rules (2026-12-30), shows a partner
// changing the money, applies the migration, then checks who can still do
// what. No production data or credentials.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { auditDatabase, auditRoles } from './audit-database.mjs'

const db = await auditDatabase('partnermoney')
const migration = await readFile(new URL('../supabase/migrations/20261230091000_partner_money_view_only.sql', import.meta.url), 'utf8')
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [owner, crew, partner, both] = [1, 2, 3, 4].map(id)
const [ours, theirs] = [id(10), id(11)]
const job = id(20)
const TABLES = ['fh_payments', 'fh_expenses', 'fh_subs', 'fh_quote_items', 'fh_quote_versions']

async function as(user, sql, values = []) {
  await db.exec(`set role authenticated; select set_config('test.uid', '${user}', false);`)
  try { return await db.query(sql, values) } finally { await db.exec('reset role') }
}
const refused = (promise, why) => assert.rejects(promise, { code: '42501' }, why)
const add = (user, t) => as(user, `insert into public.${t} (org_id, contact_id, amount) values ($1, $2, 100) returning id`, [ours, job])
const change = async (user, t) => (await as(user, `update public.${t} set amount = 1 where contact_id = $1 returning id`, [job])).rows.length
const remove = async (user, t) => (await as(user, `delete from public.${t} where contact_id = $1 returning id`, [job])).rows.length
const see = async (user, t) => (await as(user, `select id from public.${t} where contact_id = $1`, [job])).rows.length
const edit = (user, set) => as(user, `update public.fh_contacts set ${set} where id = '${job}' returning id`)
const approve = (user) => as(user, 'select public.fn_approve_quote_version($1)', [job])

const partnerOn = (t) => `exists (select 1 from public.fh_job_partners p where p.job_id = ${t}
  and p.partner_user_id = (select auth.uid()) and p.status = 'accepted' and p.deleted_by_partner_at is null)`
const member = 'org_id in (select public.auth_user_org_ids())'

try {
  await db.exec(`${auditRoles}
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create table public.org_members (org_id uuid, user_id uuid, role text, revoked_at timestamptz);
    create table public.fh_job_partners (job_id uuid, partner_user_id uuid, status text, deleted_by_partner_at timestamptz);
    create table public.fh_contacts (id uuid primary key, org_id uuid, client_id uuid, name text, notes text, milestones jsonb,
      amount numeric, cost numeric, stage text, completed_at timestamptz, proposal_status text, approved_quote_version_id uuid, partner_shared boolean);
    create function public.auth_user_org_ids() returns setof uuid language sql stable security definer set search_path = pg_catalog, public as
      $$ select org_id from public.org_members where user_id = auth.uid() and revoked_at is null $$;
    create function public.fh_money_visible(p_org_id uuid) returns boolean language sql stable security definer set search_path = pg_catalog, public as
      $$ select not exists (select 1 from public.org_members m where m.org_id = p_org_id and m.user_id = auth.uid() and m.revoked_at is null and m.role in ('foreman', 'crew')) $$;
    insert into public.org_members (org_id, user_id, role) values
      ('${ours}', '${owner}', 'owner'), ('${ours}', '${crew}', 'crew'), ('${theirs}', '${partner}', 'owner'),
      ('${theirs}', '${both}', 'owner'), ('${ours}', '${both}', 'manager');
    insert into public.fh_job_partners values ('${job}', '${partner}', 'accepted', null), ('${job}', '${both}', 'accepted', null);
    insert into public.fh_contacts (id, org_id, name, amount, cost, stage) values ('${job}', '${ours}', 'Driveway', 5000, 900, 'job');
    ${TABLES.map((t) => `create table public.${t} (id uuid primary key default gen_random_uuid(), org_id uuid, contact_id uuid, amount numeric);
      alter table public.${t} enable row level security;
      create policy ${t}_sel on public.${t} for select to authenticated using (${member} or ${partnerOn(`${t}.contact_id`)});
      create policy ${t}_ins on public.${t} for insert to authenticated with check (${member} or ${partnerOn(`${t}.contact_id`)});
      create policy ${t}_upd on public.${t} for update to authenticated using (${member} or ${partnerOn(`${t}.contact_id`)}) with check (${member} or ${partnerOn(`${t}.contact_id`)});
      create policy ${t}_del on public.${t} for delete to authenticated using (${member} or ${partnerOn(`${t}.contact_id`)});`).join('\n')}
    ${['fh_payments', 'fh_quote_items', 'fh_quote_versions'].map((t) => `create policy ${t}_money_roles on public.${t} as restrictive for all to authenticated
      using (public.fh_money_visible(org_id)) with check (public.fh_money_visible(org_id));`).join('\n')}
    alter table public.fh_contacts enable row level security;
    create policy fh_contacts_sel on public.fh_contacts for select to authenticated using (${member} or ${partnerOn('fh_contacts.id')});
    create policy fh_contacts_upd on public.fh_contacts for update to authenticated using (${member} or ${partnerOn('fh_contacts.id')}) with check (${member} or ${partnerOn('fh_contacts.id')});
    -- As fn_approve_quote_version ends for a job: it runs past the row
    -- rules and admits an accepted partner.
    create function public.fn_approve_quote_version(p_contact_id uuid) returns void language plpgsql security definer set search_path = pg_catalog, public as $$
      begin
        insert into public.fh_quote_versions (org_id, contact_id, amount) values ('${ours}', p_contact_id, 1);
        update public.fh_contacts set approved_quote_version_id = gen_random_uuid(), proposal_status = 'approved' where id = p_contact_id;
      end $$;
    -- A quote line keeps the job's price in step, as trg_quote_items_recalc does.
    create function public.recalc() returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
      begin update public.fh_contacts set amount = 7000 where id = new.contact_id; return new; end $$;
    create trigger trg_quote_items_recalc after insert on public.fh_quote_items for each row execute function public.recalc();
    grant usage on schema auth, public to authenticated;
    grant select, insert, update, delete on all tables in schema public to authenticated;
  `)

  // What a partner could do until now, undone so the rest starts clean.
  await db.exec('begin')
  for (const t of TABLES) {
    await add(partner, t)
    assert.ok(await change(partner, t) > 0, `${t} changed by a partner before`)
    assert.ok(await remove(partner, t) > 0, `${t} removed by a partner before`)
  }
  assert.equal((await edit(partner, 'amount = 1')).rows.length, 1)
  await approve(partner)
  await db.exec('rollback')

  await db.exec(migration)
  await db.exec(migration)

  for (const t of TABLES) {
    await add(owner, t)
    await refused(add(partner, t), `${t} added by a partner`)
    assert.equal(await see(partner, t), 1, `${t} still seen by a partner`)
    assert.equal(await change(partner, t), 0, `${t} changed by a partner`)
    assert.equal(await remove(partner, t), 0, `${t} removed by a partner`)
    // Someone in both companies works the job as one of its own.
    await add(both, t)
    assert.equal(await change(owner, t), 2, `${t} changed by the owner`)
  }
  // The owner's quote line still set the price through its trigger.
  assert.equal(Number((await as(owner, 'select amount from public.fh_contacts')).rows[0].amount), 7000)
  // Crew log receipts on their own company's job, and still no payments.
  await add(crew, 'fh_expenses')
  await refused(add(crew, 'fh_payments'), 'crew never add payments')

  for (const set of ['amount = 1', 'cost = 1', "stage = 'closed'", 'completed_at = now()', "proposal_status = 'approved'",
    `approved_quote_version_id = '${id(60)}'`, `client_id = '${id(61)}'`, 'partner_shared = false', "notes = 'x', amount = 2"]) {
    await refused(edit(partner, set), `partner set ${set}`)
    assert.equal((await edit(owner, set)).rows.length, 1, `owner set ${set}`)
  }
  await refused(approve(partner), 'a partner approving a price')
  await approve(owner)
  // The work itself is still shared.
  assert.equal((await edit(partner, `notes = 'Formed the north side', milestones = '[{"done":true}]'`)).rows.length, 1)
  // The server, which has no signed in person, is not held by the guard.
  await db.exec(`select set_config('test.uid', '', false); update public.fh_contacts set amount = 8000 where id = '${job}';`)
  for (const t of TABLES) assert.ok(await remove(owner, t) > 0, `${t} removed by the owner`)
  console.log('PASS partner sees money and changes none, owner and crew as before, quote approval, shared notes, server writes')
} finally {
  await db.close()
}
