// Crew on two visits at once (20261207150000_crew_double_booking.sql,
// flows-ops-19). Builds the schedule tables the crew allocation migration
// needs in a disposable PGlite database, applies 20261027170430 and then
// this one, twice, and checks that a manager can now book someone on two
// overlapping visits, while every other guard of the first migration still
// holds: only an owner, admin or manager assigns crew, only active members
// of the visit's company can be assigned, an assigned visit needs a start
// before its end, and the private functions are not callable from the API.
// Synthetic people and companies only.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { auditDatabase, auditRoles } from './audit-database.mjs'

const MIGRATION = '20261207150000_crew_double_booking.sql'
const db = await auditDatabase('crewdouble')
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const sqlFile = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8')
let checks = 0
async function check(label, fn) {
  await fn()
  checks++
  console.log(`PASS ${label}`)
}
async function as(user = 1, role = 'authenticated') {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: user == null ? null : id(user), role })])
  await db.exec(`set role ${role}`)
}
const visit = (n, start, end, members = [4], options = {}) => db.query(
  'insert into public.fh_schedule(id,contact_id,user_id,org_id,start_at,end_at,assigned_user_ids,title) values($1,$2,$3,$4,$5,$6,$7,$8) returning *',
  [id(n), id(options.job ?? 200), id(options.user ?? 1), null, start, end, members.map(id), 'Synthetic visit'])

try {
  const migration = await sqlFile(MIGRATION)
  await check('the migration holds no word that asks the owner for approval', async () => {
    assert.equal(/\b(delete|drop|truncate)\b/i.test(migration), false)
  })

  // The tables and policies the crew allocation migration runs against, as
  // scripts/validate-audit-sql.mjs builds them.
  await db.exec(`
    ${auditRoles}
    create schema auth; create schema extensions;
    create table auth.users(id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt()->>'sub','')::uuid $$;
    create function auth.role() returns text language sql stable as $$ select auth.jwt()->>'role' $$;
    grant usage on schema auth to anon, authenticated, service_role;
    grant execute on all functions in schema auth to anon, authenticated, service_role;
    create table public.org_members(id uuid primary key default gen_random_uuid(), org_id uuid not null,user_id uuid not null references auth.users,role text not null,revoked_at timestamptz,joined_at timestamptz default now());
    create table public.fh_contacts(id uuid primary key,user_id uuid not null references auth.users,org_id uuid,amount numeric);
    create table public.fh_leads(id uuid primary key,user_id uuid not null references auth.users,org_id uuid);
    create table public.fh_quotes(id uuid primary key,user_id uuid not null references auth.users,org_id uuid);
    create table public.fh_schedule(id uuid primary key,user_id uuid not null references auth.users,org_id uuid,contact_id uuid references public.fh_contacts,title text,start_at timestamptz,end_at timestamptz,assigned_to uuid,lead_id uuid references public.fh_leads on delete set null,quote_id uuid references public.fh_quotes on delete set null);
    grant select,insert,update,delete on all tables in schema public to authenticated, service_role;
    grant select on public.org_members to anon;
    alter table public.fh_schedule enable row level security;
    create policy schedule_company on public.fh_schedule for all to authenticated
      using ((org_id is null and user_id=auth.uid()) or exists(select 1 from public.org_members m where m.org_id=fh_schedule.org_id and m.user_id=auth.uid() and m.revoked_at is null))
      with check ((org_id is null and user_id=auth.uid()) or exists(select 1 from public.org_members m where m.org_id=fh_schedule.org_id and m.user_id=auth.uid() and m.revoked_at is null));
  `)
  for (let n = 1; n <= 8; n++) await db.query('insert into auth.users values($1)', [id(n)])
  for (const [user, role, org, revoked] of [[1, 'owner', 100, false], [2, 'manager', 100, false], [4, 'crew', 100, false], [5, 'foreman', 100, false], [6, 'manager', 100, true], [7, 'owner', 101, false], [8, 'crew', 101, false]]) {
    await db.query('insert into public.org_members(org_id,user_id,role,revoked_at) values($1,$2,$3,$4)', [id(org), id(user), role, revoked ? '2026-01-01' : null])
  }
  await db.query('insert into public.fh_contacts values($1,$2,$3,$4)', [id(200), id(1), id(100), 10000])
  // The repository's own company functions, not stand ins.
  for (const [file, name, delimiter] of [['065_sub_portal_binding_and_workspace.sql', 'fh_set_org_id', '$$'], ['092_leads_and_quotes.sql', 'fh_inherit_org_from_contact', '$function$']]) {
    const source = await sqlFile(file)
    const start = source.indexOf(`create or replace function public.${name}()`)
    const end = source.indexOf(`${delimiter};`, source.indexOf(`as ${delimiter}`, start)) + delimiter.length + 1
    assert(start >= 0 && end > start)
    await db.exec(source.slice(start, end))
  }
  await db.exec(`
    create trigger fh_set_org_id_trg before insert on public.fh_schedule for each row execute function public.fh_set_org_id();
    create trigger zz_inherit_org_from_contact before insert or update of contact_id,org_id on public.fh_schedule for each row execute function public.fh_inherit_org_from_contact();
  `)
  await db.exec(await sqlFile('20261027170430_schedule_crew_allocation.sql'))

  // Before: the first migration refuses the second booking.
  await as(2)
  await visit(500, '2026-11-02T13:00Z', '2026-11-02T17:30Z', [4])
  await check('before it, a manager cannot book someone on two visits at once', async () => {
    await assert.rejects(visit(501, '2026-11-02T14:00Z', '2026-11-02T15:00Z', [4]), (e) => e.code === '23P01')
  })

  await db.exec('reset role')
  await db.exec(migration)
  await db.exec(migration)
  await check('it runs twice without touching a visit', async () => {
    assert.equal(Number((await db.query('select count(*) as n from public.fh_schedule')).rows[0].n), 1)
  })

  await as(2)
  await check('a manager books someone on two overlapping visits', async () => {
    const row = (await visit(501, '2026-11-02T14:00Z', '2026-11-02T15:00Z', [4])).rows[0]
    assert.deepEqual(row.assigned_user_ids, [id(4)])
    assert.equal(row.org_id, id(100))
  })
  await check('the owner books themselves on a third visit at that time, with the crew member', async () => {
    await as(1)
    const row = (await visit(502, '2026-11-02T13:30Z', '2026-11-02T14:30Z', [1, 4])).rows[0]
    assert.deepEqual(row.assigned_user_ids, [id(1), id(4)])
  })
  await check('moving an assigned visit onto another still saves', async () => {
    await as(2)
    const moved = await db.query('update public.fh_schedule set start_at=$2, end_at=$3 where id=$1 returning id', [id(501), '2026-11-02T13:15Z', '2026-11-02T13:45Z'])
    assert.equal(moved.rows.length, 1)
  })
  await check('crew and foremen still cannot assign anyone', async () => {
    for (const user of [4, 5]) {
      await as(user)
      await assert.rejects(visit(510 + user, '2026-11-03T13:00Z', '2026-11-03T14:00Z', [4], { user }), (e) => e.code === '42501')
    }
  })
  await check('a revoked member or another company\'s member still cannot be assigned', async () => {
    await as(2)
    for (const member of [6, 8]) await assert.rejects(visit(520 + member, '2026-11-04T13:00Z', '2026-11-04T14:00Z', [member]), (e) => e.code === '23514')
  })
  await check('an assigned visit still needs a start before its end', async () => {
    await as(2)
    for (const [start, end] of [[null, null], ['2026-11-04T11:00Z', '2026-11-04T10:00Z']]) {
      await assert.rejects(visit(530, start, end, [4]), (e) => e.code === '23514')
    }
  })
  await check('removing an assigned visit still needs an owner, admin or manager', async () => {
    await as(4)
    const gone = await db.query('delete from public.fh_schedule where id=$1 returning id', [id(500)]).catch((e) => e)
    assert.equal(gone.code, '42501')
    await as(2)
    assert.equal((await db.query('delete from public.fh_schedule where id=$1 returning id', [id(500)])).rows.length, 1)
  })
  await check('the private functions are still not callable from the API', async () => {
    await db.exec('reset role')
    for (const name of ['fh_guard_schedule_allocation', 'fh_sync_schedule_allocations']) {
      const can = await db.query("select has_function_privilege('authenticated', p.oid, 'execute') as ok from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = $1", [name])
      assert.equal(can.rows[0].ok, false, name)
    }
  })
  await check('running the crew allocation migration again puts the refusal back', async () => {
    await db.exec('reset role')
    await db.exec(await sqlFile('20261027170430_schedule_crew_allocation.sql'))
    await as(2)
    await assert.rejects(visit(540, '2026-11-02T14:15Z', '2026-11-02T14:45Z', [4]), (e) => e.code === '23P01')
  })
  console.log(JSON.stringify({ passed: checks }))
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await db.close()
}
