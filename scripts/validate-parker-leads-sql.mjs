// Parker leads Phase 1 (docs/superpowers/plans/2026-11-30-parker-leads-phase-1.md).
// Disposable PGlite databases with synthetic rows only; no provider calls and
// no production writes.
//
// The starting point is what production runs on 2026-12-01: the capture
// functions and the client context come from supabase/reference/live_2026-12-01
// (each file checked against md5.json, which holds the md5 production
// reported for pg_get_functiondef), and every helper they call is taken from
// the repo file whose body has the md5 production reported for its prosrc.
// So every check also proves the migration applies on top of what is deployed.
//   20261201090000_leads_capture_into_fh_leads.sql  capture writes fh_leads; lead.captured carries lead_id
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { auditDatabase, auditRoles } from './audit-database.mjs'

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8')
const md5 = text => crypto.createHash('md5').update(text).digest('hex')
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const LIVE = 'supabase/reference/live_2026-12-01'
const CAPTURE = 'supabase/migrations/20261201090000_leads_capture_into_fh_leads.sql'
const DEPLOYED = 'supabase/reference/deployed_migrations'

// Helper bodies as production runs them: [file, function, md5(prosrc) reported by production on 2026-12-01].
const LIVE_HELPERS = [
  [`${DEPLOYED}/20260920200841_070_growth_core.sql`, 'fh_normalize_phone', 'a1f7ab56af60d838c8f6a53a61735b78'],
  [`${DEPLOYED}/20260920200841_070_growth_core.sql`, 'fh_normalize_email', '47cecb019aef51ea7114560272048a5a'],
  [`${DEPLOYED}/20260920200841_070_growth_core.sql`, 'fh_first_name', '09cafe720a0a18016377ac4fc0ac8fa3'],
  [`${DEPLOYED}/20260920200841_070_growth_core.sql`, 'fh_slugify', 'a7ecfbcaa8514f9d04af958891514c94'],
  [`${DEPLOYED}/20260920200841_070_growth_core.sql`, 'fh_engine_enabled', '095300f3b6be9df1abeb0fbd0e03deec'],
  [`${DEPLOYED}/20260920200841_070_growth_core.sql`, 'fh_is_org_member', '73453493f10c990b87a2fe0de820c325'],
  [`${DEPLOYED}/20260920201417_071_growth_automation.sql`, 'fh_pick_phone_number', '215440fecd0591e8912af40eb0d6b36c'],
  [`${DEPLOYED}/20260920201417_071_growth_automation.sql`, 'fh_in_send_window', '38aa2d1ba10c193495a8b9a57a295287'],
  [`${DEPLOYED}/20260920201417_071_growth_automation.sql`, 'fh_next_send_window_start', 'ba197b486678755fa2e95625768f83c0'],
  [`${DEPLOYED}/20260920202322_073_growth_capture_booking_campaigns.sql`, 'fh_attribution_touch', '53b8a39c71fb9201a637be913a2b65fb'],
  [`${DEPLOYED}/20260920202552_074_growth_snapshots_seeds.sql`, 'fh_org_ctx', 'c75c524e743e146379c83dab2a438855'],
  [`${DEPLOYED}/20260920204815_076_growth_hardening.sql`, 'fh_resolve_client', '683c393d1a9d507db647022433c32a9b'],
  [`${DEPLOYED}/20260920204815_076_growth_hardening.sql`, 'fh_consent_set', 'd76c1b4658ebe691a3761798ba48e5fb'],
  [`${DEPLOYED}/20260920204815_076_growth_hardening.sql`, 'fh_tag_add', '44e4532a606726f0f20f09cce8c1cf30'],
  [`${DEPLOYED}/20260920204815_076_growth_hardening.sql`, 'fh_conversation_for_client', 'c501d37b00b62548ddd78a094116e0c1'],
  ['supabase/migrations/062_tenant_boundary_hardening.sql', 'fh_emit_event', '81b63f62801413faa217b2c1549b183e'],
  ['supabase/migrations/20261101014840_growth_context_boundaries.sql', 'fh_assert_growth_context', 'eb899664ecf62f23da45257f2db1962b'],
  ['supabase/migrations/20261101014840_growth_context_boundaries.sql', 'fh_enqueue_message', 'd9296650ee32f608070f69ae58810a3f'],
  ['supabase/migrations/20261101014840_growth_context_boundaries.sql', 'fh_client_ctx_app', 'ce5bbff1ad516e834ca80d64d69e3477'],
]
// Captured whole from production; md5.json holds md5(pg_get_functiondef).
const LIVE_FILES = ['fh_message_hold.sql', 'fh_client_ctx.sql', 'fh_form_submit.sql', 'fh_lead_capture.sql']

/** One `create or replace function` statement whose body has the given md5. */
function liveFunction(text, name, want) {
  const re = new RegExp(`create\\s+or\\s+replace\\s+function\\s+(?:public\\.)?${name}\\s*\\(`, 'gi')
  let m
  while ((m = re.exec(text))) {
    const rest = text.slice(m.index)
    const q = rest.match(/\bas\s+(\$[a-z_]*\$)/i)
    if (!q) continue
    const tag = q[1]
    const start = rest.indexOf(tag, q.index) + tag.length
    const end = rest.indexOf(tag, start)
    if (md5(rest.slice(start, end)) !== want) continue
    const after = end + tag.length
    const semi = rest.indexOf(';', after)
    const tail = semi < 0 ? '' : rest.slice(after, semi)
    return rest.slice(0, after) + (tail.includes('$') ? '' : tail) + ';'
  }
  throw new Error(`${name}: no body with the production md5 ${want}`)
}

// fh_assert_parent_org guards fh_leads inserts in production. Its live body
// (md5(prosrc) e1dba09495d2466b85a589c7db1575cb) is not in a repo file
// byte for byte, so it is copied here and checked.
const PARENT_ORG_BODY = `
declare
  v_new jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  v_org uuid := nullif(v_new ->> 'org_id', '')::uuid;
  v_all boolean := tg_op = 'INSERT' or (v_new -> 'org_id') is distinct from (v_old -> 'org_id');
  v_parent record; v_id uuid; v_found boolean; v_parent_org uuid;
begin
  for v_parent in
    select * from (values
      ('quote_id','fh_quotes','quote'),('lead_id','fh_leads','lead'),('invoice_id','fh_invoices','invoice'),
      ('schedule_id','fh_schedule','calendar event'),('conversation_id','fh_conversations','conversation'),('client_id','fh_clients','customer')
    ) as p(col, tbl, label)
  loop
    continue when not (v_new ? v_parent.col);
    v_id := nullif(v_new ->> v_parent.col, '')::uuid;
    continue when v_id is null;
    continue when not v_all and (v_new -> v_parent.col) is not distinct from (v_old -> v_parent.col);
    v_found := null; v_parent_org := null;
    execute format('select true, org_id from public.%I where id = $1', v_parent.tbl) into v_found, v_parent_org using v_id;
    continue when v_found is null;
    if v_parent_org is distinct from v_org then
      raise exception 'This % belongs to another company.', v_parent.label using errcode = '42501';
    end if;
  end loop;
  return new;
end
`
assert.equal(md5(PARENT_ORG_BODY), 'e1dba09495d2466b85a589c7db1575cb', 'the parent company guard is the one production runs')

// Tables as production has them on 2026-12-01, trimmed to the columns these functions touch.
const BASELINE = `
${auditRoles}
create schema auth;
create table auth.users(id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to authenticated, anon, service_role;
grant execute on function auth.uid() to authenticated, anon, service_role;
grant usage on schema public to anon, authenticated, service_role;
-- Production default privileges since 20261117110300: new functions run for
-- signed in users and the service role, never for anon.
alter default privileges revoke execute on functions from public;
alter default privileges in schema public grant execute on functions to authenticated, service_role;

create type public.org_role as enum ('owner','admin','manager','foreman','crew');
create table public.organizations(id uuid primary key default gen_random_uuid(), name text not null, created_by uuid, created_at timestamptz not null default now());
create table public.org_members(id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null, role public.org_role not null default 'crew', joined_at timestamptz not null default now(), revoked_at timestamptz);
create table public.profiles(user_id uuid primary key, full_name text, company_name text, company_phone text, company_email text,
  company_website text, company_address text, payment_link text, org_id uuid);
create table public.fh_org_settings(org_id uuid primary key, engine_enabled boolean not null default false, public_key text not null,
  timezone text not null default 'America/Chicago', send_window_start time not null default '08:00', send_window_end time not null default '20:00',
  hold_all_outside_window boolean not null default true, sms_policy text not null default 'strict', default_from_email text,
  app_base_url text not null default 'https://fieldhorse.app', owner_notify_user_ids uuid[] not null default '{}', review_links jsonb not null default '{}');

create table public.fh_clients(id uuid primary key default gen_random_uuid(), user_id uuid not null, name text not null, company_name text,
  phone text, email text, address text, notes text, active_jobs_count integer not null default 0, total_lifetime_value numeric not null default 0,
  last_activity_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  org_id uuid references public.organizations(id) on delete cascade, source text);
create table public.fh_contacts(id uuid primary key default gen_random_uuid(), user_id uuid, org_id uuid references public.organizations(id) on delete cascade,
  client_id uuid references public.fh_clients(id) on delete set null, name text, phone text, email text, address text, job_title text, job_type text,
  stage text, source text, notes text, amount numeric, quote_sent_at timestamptz, quote_expires_at timestamptz, completed_at timestamptz,
  follow_up_on date, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.fh_quotes(id uuid primary key default gen_random_uuid(), org_id uuid, client_id uuid, job_id uuid);
create table public.fh_leads(id uuid primary key default gen_random_uuid(), org_id uuid references public.organizations(id) on delete cascade,
  user_id uuid not null, client_id uuid not null references public.fh_clients(id) on delete cascade, title text, notes text, source text,
  referred_by text, job_type text, status text not null default 'open' check (status in ('open','quoted','lost')), follow_up_on date,
  last_contact date, origin_contact_id uuid references public.fh_contacts(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  quote_id uuid references public.fh_quotes(id) on delete set null);
create function public.fh_assert_parent_org() returns trigger language plpgsql set search_path = pg_catalog, public as $function$${PARENT_ORG_BODY}$function$;
create trigger zzzz_assert_parent_org before insert or update on public.fh_leads for each row execute function public.fh_assert_parent_org();
create table public.fh_public_links(id uuid primary key default gen_random_uuid(), org_id uuid, contact_id uuid, quote_id uuid, kind text,
  token text, expires_at timestamptz, revoked_at timestamptz, created_at timestamptz not null default now());

create table public.fh_forms(id uuid primary key default gen_random_uuid(), org_id uuid not null, key text not null, name text not null,
  settings jsonb not null default '{}', status text not null default 'active', submissions_count integer not null default 0,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.fh_form_submissions(id uuid primary key default gen_random_uuid(), org_id uuid not null, form_id uuid not null, client_id uuid,
  contact_id uuid, data jsonb not null default '{}', attribution jsonb not null default '{}', ip_hash text, user_agent text,
  created_at timestamptz not null default now());
create table public.fh_client_attribution(client_id uuid primary key, org_id uuid not null,
  first_source text, first_medium text, first_campaign text, first_content text, first_term text, first_ad_id text, first_form_key text,
  first_landing_url text, first_referrer text, first_touch_at timestamptz,
  last_source text, last_medium text, last_campaign text, last_content text, last_term text, last_ad_id text, last_form_key text,
  last_landing_url text, last_referrer text, last_touch_at timestamptz,
  touches integer not null default 0, raw jsonb not null default '[]', created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.fh_consent(client_id uuid primary key, org_id uuid not null,
  sms_status text not null default 'unknown' check (sms_status in ('unknown','opted_in','opted_out')), sms_source text, sms_updated_at timestamptz,
  email_status text not null default 'unknown' check (email_status in ('unknown','opted_in','opted_out')), email_source text, email_updated_at timestamptz,
  calls_status text not null default 'unknown' check (calls_status in ('unknown','opted_in','opted_out')), dnd_all boolean not null default false,
  notes text, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.fh_client_tags(client_id uuid not null, org_id uuid not null, tag text not null, added_by uuid, source text not null default 'manual',
  added_at timestamptz not null default now(), primary key (client_id, tag));
create table public.fh_tag_defs(org_id uuid not null, tag text not null, created_at timestamptz not null default now(), primary key (org_id, tag));
create table public.fh_client_fields(client_id uuid, org_id uuid, key text, value jsonb);
create table public.fh_events(id uuid primary key default gen_random_uuid(), org_id uuid not null, type text not null, client_id uuid, contact_id uuid,
  conversation_id uuid, payload jsonb not null default '{}', source text not null default 'system', dedupe_key text unique,
  occurred_at timestamptz not null default now(), processed_at timestamptz, processing_error text);

create table public.fh_conversations(id uuid primary key default gen_random_uuid(), org_id uuid not null, client_id uuid not null,
  status text not null default 'open', assigned_to uuid, unread_count integer not null default 0, last_inbound_at timestamptz,
  last_outbound_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique (org_id, client_id));
create table public.fh_phone_numbers(id uuid primary key default gen_random_uuid(), org_id uuid not null, e164 text not null,
  sms_status text not null default 'unregistered', daily_sms_cap integer not null default 1000, source_tag text,
  is_default boolean not null default false, status text not null default 'active', created_at timestamptz not null default now());
create table public.fh_channels(id uuid primary key default gen_random_uuid(), org_id uuid, kind text, status text, config jsonb, external_id text,
  created_at timestamptz not null default now());
create table public.fh_messages(id uuid primary key default gen_random_uuid(), org_id uuid not null, conversation_id uuid not null, client_id uuid not null,
  contact_id uuid, channel text not null, direction text not null, status text not null default 'queued', hold_reason text,
  purpose text not null default 'transactional', subject text, body text, body_html text, from_address text, to_address text,
  media jsonb not null default '[]', sent_by_user uuid, sent_by_kind text not null default 'user', workflow_run_id uuid, agent_run_id uuid,
  campaign_id uuid, phone_number_id uuid, error text, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.fh_outbox(id uuid primary key default gen_random_uuid(), org_id uuid not null, kind text not null, payload jsonb not null default '{}',
  status text not null default 'queued', hold_reason text, next_attempt_at timestamptz not null default now(), run_id uuid, message_id uuid,
  client_id uuid, campaign_id uuid, agent_run_id uuid, phone_number_id uuid, created_at timestamptz not null default now());
`

// Execute rights on the functions these checks use, as production reports them.
const LIVE_GRANTS = `
revoke all on all functions in schema public from public, anon, authenticated, service_role;
grant execute on all functions in schema public to service_role;
grant execute on function public.fh_resolve_client(uuid,text,text,text,text,text), public.fh_consent_set(uuid,uuid,text,text,text),
  public.fh_emit_event(uuid,text,uuid,uuid,jsonb,text,text), public.fh_client_ctx_app(uuid,uuid,jsonb) to authenticated;
`

async function makeDb() {
  const db = await auditDatabase('parkerleads')
  await db.exec(BASELINE)
  const files = new Map()
  for (const [file, name, want] of LIVE_HELPERS) {
    if (!files.has(file)) files.set(file, await read(file))
    await db.exec(liveFunction(files.get(file), name, want))
  }
  const sums = JSON.parse(await read(`${LIVE}/md5.json`)).functions
  for (const file of LIVE_FILES) {
    const text = await read(`${LIVE}/${file}`)
    assert.equal(md5(text), sums[file].pg_get_functiondef_md5, `${file} is the body production runs`)
    await db.exec(text)
  }
  await db.exec(LIVE_GRANTS)
  let migration = null
  try { migration = await read(CAPTURE) } catch (error) { if (error.code !== 'ENOENT') throw error }
  if (migration) await db.exec(migration)
  else console.log(`NOTE ${CAPTURE} not found; checking the live functions as they are`)
  return { db, migration }
}

const { db, migration } = await makeDb()
const rows = async (sql, args = []) => (await db.query(sql, args)).rows
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
const count = async (sql, args = []) => Number((await one(`select count(*)::int as n from (${sql}) x`, args)).n)

const PARKER = id(10)
const OTHER = id(20)
const OWNER = id(1)

async function seed() {
  for (const [org, name, key, owner] of [[PARKER, 'Synthetic Construction Co.', 'pk-parker', OWNER], [OTHER, 'Synthetic Roofing', 'pk-other', id(5)]]) {
    await db.query('insert into auth.users(id) values ($1) on conflict do nothing', [owner])
    await db.query('insert into public.organizations(id, name, created_by) values ($1,$2,$3)', [org, name, owner])
    await db.query("insert into public.fh_org_settings(org_id, engine_enabled, public_key) values ($1, true, $2)", [org, key])
    await db.query("insert into public.fh_forms(org_id, key, name, settings) values ($1, 'website_lead', 'Website lead form', $2)",
      [org, JSON.stringify({ tags: ['website_lead'], notify: true, source: 'website', thank_you: 'Thank you.', create_job: true, default_job_title: 'New lead' })])
    await db.query("insert into public.fh_forms(org_id, key, name, settings) values ($1, 'meta_lead', 'Meta lead ad', $2)",
      [org, JSON.stringify({ tags: ['meta_lead'], notify: true, source: 'meta_ads', create_job: true, default_job_title: 'Free Estimate Visit' })])
    await db.query("insert into public.fh_phone_numbers(org_id, e164, sms_status, is_default) values ($1, '+16155550199', 'approved', true)", [org])
  }
  // The owner joined first; a manager joined later. Leads belong to the owner.
  await db.query("insert into public.org_members(org_id, user_id, role, joined_at) values ($1,$2,'manager', now() - interval '400 days')", [PARKER, id(2)])
  await db.query("insert into public.org_members(org_id, user_id, role, joined_at) values ($1,$2,'owner', now() - interval '300 days')", [PARKER, OWNER])
  await db.query("insert into public.org_members(org_id, user_id, role) values ($1,$2,'owner')", [OTHER, id(5)])
  await db.query("insert into public.fh_forms(org_id, key, name, settings) values ($1, 'quiet_form', 'No record form', $2)",
    [PARKER, JSON.stringify({ source: 'website', create_job: false })])
}

async function reset() {
  await db.exec('reset role')
  await db.exec(`truncate public.fh_outbox, public.fh_messages, public.fh_conversations, public.fh_events, public.fh_client_fields, public.fh_tag_defs,
    public.fh_client_tags, public.fh_consent, public.fh_client_attribution, public.fh_form_submissions, public.fh_forms, public.fh_public_links,
    public.fh_leads, public.fh_quotes, public.fh_contacts, public.fh_clients, public.fh_channels, public.fh_phone_numbers, public.fh_org_settings,
    public.profiles, public.org_members, public.organizations cascade; truncate auth.users;`)
  await seed()
}

const submit = async (data, { form = 'website_lead', key = 'pk-parker', attribution = {} } = {}) =>
  (await one('select public.fh_form_submit($1, $2, $3::jsonb, $4::jsonb) as r', [key, form, JSON.stringify(data), JSON.stringify(attribution)])).r
const capture = async (via, { org = PARKER, name = null, phone = null, email = null, message = null, attribution = {}, dedupe = null, consent = false, data = {} } = {}) =>
  (await one(`select public.fh_lead_capture(p_org_id => $1, p_via => $2, p_name => $3, p_phone => $4, p_email => $5, p_message => $6,
    p_attribution => $7::jsonb, p_dedupe_key => $8, p_sms_consent => $9, p_data => $10::jsonb) as r`,
  [org, via, name, phone, email, message, JSON.stringify(attribution), dedupe, consent, JSON.stringify(data)])).r
const captured = (org = PARKER) => rows("select * from public.fh_events where type = 'lead.captured' and org_id = $1 order by occurred_at", [org])
const leads = (where = 'true', args = []) => rows(`select * from public.fh_leads where ${where} order by created_at`, args)
const clientByPhone = async phone => (await one("select id from public.fh_clients where phone = $1", [phone]))?.id
const ctx = async client => (await one('select public.fh_client_ctx($1) as c', [client])).c
async function addClient({ org = PARKER, name = 'Synthetic Customer', phone = '+16155550100', email = null } = {}) {
  return (await one('insert into public.fh_clients(org_id, user_id, name, phone, email) values ($1,$2,$3,$4,$5) returning id',
    [org, org === PARKER ? OWNER : id(5), name, phone, email])).id
}

let passed = 0
const failed = []
async function test(name, fn) {
  await reset()
  try {
    await fn()
  } catch (error) {
    failed.push(name)
    console.log(`FAIL ${name}`)
    console.log(error)
    return
  }
  passed++
  console.log(`PASS ${name}`)
}
// Two session checks need a real PostgreSQL server (AUDIT_DATABASE_URL, see audit-database.mjs).
const TWO_SESSIONS = typeof db.openSession === 'function'
async function twoSessionTest(name, fn) {
  if (!TWO_SESSIONS) { console.log(`SKIP ${name} (set AUDIT_DATABASE_URL to a loopback /fieldhorse_audit database to run it)`); return }
  await test(name, async () => {
    const a = await db.openSession()
    const b = await db.openSession()
    try {
      await fn(a, b)
    } finally {
      await a.query('rollback').catch(() => {})
      await a.end()
      await b.end()
    }
  })
}
/** True once the backend is waiting for an advisory lock; false after five seconds. */
async function waitsForLock(pid) {
  for (let i = 0; i < 50; i++) {
    if (await count("select 1 from pg_locks where pid = $1 and locktype = 'advisory' and not granted", [pid])) return true
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  return false
}
const settle = promise => promise.then(result => ({ result }), error => ({ error }))

try {
  await test('form capture creates one fh_leads row and no fh_contacts row', async () => {
    await submit({ name: 'Mary Smith', phone: '615-555-0100', message: 'Back deck is rotting', service: 'Deck repair' })
    assert.equal(await count('select 1 from public.fh_contacts'), 0, 'no pipeline row on fh_contacts')
    const [lead] = await leads()
    assert.equal((await leads()).length, 1)
    assert.equal(lead.source, 'website')
    assert.equal(lead.status, 'open')
    assert.equal(lead.title, 'Deck repair')
    assert.equal(lead.notes, 'Back deck is rotting')
    assert.equal(lead.user_id, OWNER, 'the lead belongs to the org owner')
    assert.equal(lead.org_id, PARKER)
    const events = await captured()
    assert.equal(events.length, 1)
    assert.equal(events[0].contact_id, null)
    assert.equal(events[0].client_id, lead.client_id)
    assert.equal(events[0].payload.lead_id, lead.id)
    assert.equal(events[0].payload.lead_channel, 'website')
    assert.equal(events[0].payload.is_new_lead, true)
    assert.equal(events[0].payload.has_open_job, false)
    const submitted = await one("select contact_id, payload from public.fh_events where type = 'form.submitted'")
    assert.equal(submitted.contact_id, null)
    assert.equal(submitted.payload.lead_id, lead.id)
  })

  await test('second capture within 30 days reuses the open lead', async () => {
    const first = await submit({ name: 'Mary Smith', phone: '615-555-0100', message: 'Back deck is rotting' })
    const second = await capture('meta_lead', { name: 'Mary Smith', phone: '+1 (615) 555-0100', message: 'Deck and stairs' })
    assert.equal((await leads()).length, 1)
    assert.equal(first.lead_id, second.lead_id)
    const events = await captured()
    assert.equal(events.length, 2)
    assert.equal(events[1].payload.lead_id, first.lead_id)
    assert.equal(events[1].payload.is_new_lead, false)
    assert.equal(events[1].payload.lead_channel, 'meta')
    assert.equal(await count('select 1 from public.fh_contacts'), 0)
  })

  await test('client with an open job is flagged', async () => {
    const client = await addClient({ phone: '+16155550111' })
    await db.query("insert into public.fh_contacts(org_id, client_id, stage, completed_at) values ($1,$2,'job',null)", [PARKER, client])
    await submit({ name: 'Synthetic Customer', phone: '615-555-0111' })
    const done = await addClient({ phone: '+16155550112' })
    await db.query("insert into public.fh_contacts(org_id, client_id, stage, completed_at) values ($1,$2,'job',now())", [PARKER, done])
    await db.query("insert into public.fh_contacts(org_id, client_id, stage) values ($1,$2,'quote')", [PARKER, done])
    await submit({ name: 'Synthetic Customer', phone: '615-555-0112' })
    const events = await captured()
    assert.equal(events[0].client_id, client)
    assert.equal(events[0].payload.has_open_job, true)
    assert.equal(events[1].client_id, done)
    assert.equal(events[1].payload.has_open_job, false, 'a finished job or an open quote is not an open job')
  })

  await test('thumbtack and jobber are labeled', async () => {
    await capture('thumbtack', { name: 'Tack Lead', phone: '+16155550121' })
    await capture('import', { name: 'Jobber Lead', phone: '+16155550122', attribution: { source: 'jobber' } })
    await capture('jobber', { name: 'Jobber Request', phone: '+16155550123' })
    assert.deepEqual((await captured()).map(e => e.payload.lead_channel), ['thumbtack', 'jobber', 'jobber'])
    assert.deepEqual((await leads()).map(l => l.source), ['thumbtack', 'jobber', 'jobber'])
  })

  await test('opted out client is captured but texts hold', async () => {
    const client = await addClient({ name: 'Stop Texting', phone: '+16155550131' })
    await db.query("select public.fh_consent_set($1, $2, 'sms', 'opted_out', 'sms_stop')", [PARKER, client])
    // The website form carries a ticked consent box; an opt out still stands.
    await submit({ name: 'Stop Texting', phone: '615-555-0131', message: 'Need a fence', sms_consent: 'yes' })
    await capture('meta_ads', { name: 'Stop Texting', phone: '+16155550131', consent: true })
    assert.equal((await leads('client_id = $1', [client])).length, 1, 'the lead is saved')
    assert.equal((await captured()).length, 2, 'the owner can still be alerted')
    assert.equal((await one('select sms_status from public.fh_consent where client_id = $1', [client])).sms_status, 'opted_out')
    const held = (await one(`select public.fh_enqueue_message(p_org_id => $1, p_client_id => $2, p_contact_id => null, p_channel => 'sms',
      p_body => 'Hi there, this is Parker Construction Co.', p_immediate => true) as id`, [PARKER, client])).id
    const message = await one('select status, hold_reason from public.fh_messages where id = $1', [held])
    assert.deepEqual(message, { status: 'held', hold_reason: 'opted_out' })
    // Control: the same text to someone who never opted out is queued.
    await submit({ name: 'Glad To Hear', phone: '615-555-0132', sms_consent: 'yes' })
    const other = await clientByPhone('+16155550132')
    assert.equal((await one('select sms_status from public.fh_consent where client_id = $1', [other])).sms_status, 'opted_in')
    const sent = (await one(`select public.fh_enqueue_message(p_org_id => $1, p_client_id => $2, p_contact_id => null, p_channel => 'sms',
      p_body => 'Hi there', p_immediate => true) as id`, [PARKER, other])).id
    assert.deepEqual(await one('select status, hold_reason from public.fh_messages where id = $1', [sent]), { status: 'queued', hold_reason: null })
  })

  await test('client context exposes the lead', async () => {
    const result = await submit({ name: 'Mary Smith', phone: '615-555-0141', message: 'Back deck', service: 'Deck repair' })
    const c = await ctx(result.client_id)
    assert.equal(c.lead.id, result.lead_id)
    assert.deepEqual(Object.keys(c.lead).sort(), ['created_at', 'id', 'notes', 'source', 'status', 'title'])
    assert.equal(c.lead.title, 'Deck repair')
    assert.equal(c.lead.status, 'open')
    // The newest open lead wins; a lost lead is never handed out.
    await db.query("update public.fh_leads set created_at = now() - interval '40 days' where id = $1", [result.lead_id])
    const newer = (await capture('office_line', { phone: '+16155550141', message: 'Also a fence' })).lead_id
    assert.notEqual(newer, result.lead_id)
    assert.equal((await ctx(result.client_id)).lead.id, newer)
    await db.query("update public.fh_leads set status = 'lost'")
    const none = await ctx(result.client_id)
    assert.ok(Object.hasOwn(none, 'lead'))
    assert.equal(none.lead, null)
    assert.equal(none.client.id, result.client_id, 'the rest of the context is unchanged')
  })

  await test('greeting reads naturally', async () => {
    const greet = async name => (await one('select public.fh_greeting($1) as g', [name])).g
    assert.deepEqual(
      await Promise.all([null, 'ABC Properties', 'MARY SMITH', '5551234567'].map(greet)),
      ['Hi there', 'Hi there', 'Hi Mary', 'Hi there'])
    for (const [name, want] of [
      ['mary smith', 'Hi Mary'], ['JoAnn Smith', 'Hi JoAnn'], ['  Mary   Smith ', 'Hi Mary'], ['Smith Co.', 'Hi there'],
      ['Summit East Ridge Apartments', 'Hi there'], ['First Baptist Church', 'Hi there'], ['Acme L.L.C.', 'Hi there'],
      ['Mary-Jane Smith', 'Hi there'], ['J Smith', 'Hi there'], ['+16155550100', 'Hi there'], ['mary@example.invalid', 'Hi there'],
      ['New lead', 'Hi there'], ['Messenger lead', 'Hi there'], ['', 'Hi there'], ['José Diaz', 'Hi there'],
      ['Mr Smith', 'Hi there'], ['Mrs. Jones', 'Hi there'], ['Dr Lee', 'Hi there'], ['Facebook User', 'Hi there'], ['Test', 'Hi there'],
      ['test lead', 'Hi there'], ['None', 'Hi there'], ['NULL', 'Hi there'], ['Homeowner', 'Hi there'], ['Client', 'Hi there'],
      ['Abcdefghijklmnopqrstuvwxyzabcd', 'Hi there'], ['Abcdefghijklmnopqrstu Smith', 'Hi there'], ['Bartholomewalexander Smith', 'Hi Bartholomewalexander']]) {
      assert.equal(await greet(name), want, name)
    }
    // Through the context: a phone only lead is named by its number.
    const phoneOnly = await submit({ phone: '615-555-0151' })
    assert.equal((await ctx(phoneOnly.client_id)).greeting, 'Hi there')
    for (const [name, phone, want] of [['ABC Properties', '615-555-0152', 'Hi there'], ['MARY SMITH', '615-555-0153', 'Hi Mary'], ['5551234567', '615-555-0154', 'Hi there']]) {
      const r = await submit({ name, phone })
      assert.equal((await ctx(r.client_id)).greeting, want, name)
    }
    for (const g of ['Hi there', 'Hi Mary', 'Hi JoAnn']) assert.ok(!/[-–—]/.test(g))
  })

  await test('every capture path is labeled with its channel', async () => {
    const cases = [
      ['meta_ads', {}, 'meta'], ['office_line', {}, 'office_line'], ['voicemail', {}, 'voicemail'], ['webchat', { source: 'webchat' }, 'other'],
      ['thumbtack_import', {}, 'thumbtack'], ['meta_ads', { source: 'thumbtack' }, 'thumbtack'], ['manual', {}, 'other']]
    let n = 160
    for (const [via, attribution] of cases) await capture(via, { phone: `+1615555${String(++n).padStart(4, '0')}`, attribution })
    await submit({ name: 'Landing Page', phone: '615-555-0171' }, { attribution: { source: 'meta_ads' } })
    await submit({ name: 'Ad Form', phone: '615-555-0172' }, { form: 'meta_lead' })
    await submit({ name: 'Plain Form', phone: '615-555-0173' }, { attribution: { source: 'google' } })
    assert.deepEqual((await captured()).map(e => e.payload.lead_channel),
      [...cases.map(c => c[2]), 'meta', 'meta', 'website'])
  })

  await test('a public form cannot claim another channel through its source', async () => {
    let n = 400
    for (const attribution of [{ utm_source: 'office_line' }, { source: 'office_line' }, { utm_source: 'thumbtack' }, { source: 'thumbtack_pro' },
      { utm_source: 'voicemail' }, { source: 'jobber' }]) {
      await submit({ name: 'Public Form', phone: `615-555-0${++n}` }, { attribution })
    }
    await submit({ name: 'Ad Form', phone: '615-555-0411' }, { form: 'meta_lead', attribution: { utm_source: 'thumbtack' } })
    await submit({ name: 'Ad Form', phone: '615-555-0412' }, { form: 'meta_lead', attribution: { utm_source: 'office_line' } })
    assert.deepEqual((await captured()).map(e => e.payload.lead_channel),
      ['website', 'website', 'website', 'website', 'website', 'website', 'meta', 'meta'])
    // Server side capture paths: office line and voicemail come from the path itself, never from a source.
    await capture('webchat', { phone: '+16155550413', attribution: { source: 'office_line' } })
    await capture('meta_ads', { phone: '+16155550414', attribution: { source: 'voicemail' } })
    assert.deepEqual((await captured()).slice(-2).map(e => e.payload.lead_channel), ['other', 'meta'])
    assert.equal((await one("select public.fh_lead_channel('thumbtack', 'website_lead', true) as c")).c, 'website')
    assert.equal((await one("select public.fh_lead_channel('thumbtack', 'website_lead') as c")).c, 'thumbtack')
    assert.equal((await one("select public.fh_lead_channel('website', 'thumbtack', true) as c")).c, 'thumbtack')
  })

  await test('a lead older than 30 days or closed starts a new lead', async () => {
    const first = await submit({ name: 'Mary Smith', phone: '615-555-0181' })
    await db.query("update public.fh_leads set created_at = now() - interval '31 days'")
    const second = await submit({ name: 'Mary Smith', phone: '615-555-0181' })
    assert.notEqual(second.lead_id, first.lead_id)
    await db.query("update public.fh_leads set status = 'quoted' where id = $1", [second.lead_id])
    const third = await submit({ name: 'Mary Smith', phone: '615-555-0181' })
    assert.notEqual(third.lead_id, second.lead_id)
    assert.deepEqual((await captured()).map(e => e.payload.is_new_lead), [true, true, true])
    assert.equal((await leads()).length, 3)
  })

  await test('a repeat capture keeps the first message and adds the new one', async () => {
    await submit({ name: 'Mary Smith', phone: '615-555-0191', message: 'Back deck is rotting' })
    await capture('meta_ads', { name: 'Mary Smith', phone: '+16155550191', message: 'Back deck is rotting', data: { service: 'Deck repair' } })
    await capture('meta_ads', { name: 'Mary Smith', phone: '+16155550191', message: 'Stairs too' })
    const [lead] = await leads()
    assert.equal(lead.title, 'Deck repair', 'a placeholder title gives way to a real one')
    assert.equal(lead.notes, 'Back deck is rotting\n\nStairs too')
    assert.equal(lead.source, 'website', 'the first source stays')
  })

  await test('a duplicate delivery creates nothing new', async () => {
    const first = await capture('meta_ads', { name: 'Meta Lead', phone: '+16155550201', dedupe: 'meta:lead:1' })
    const again = await capture('meta_ads', { name: 'Meta Lead', phone: '+16155550201', dedupe: 'meta:lead:1' })
    assert.equal(again.duplicate, true)
    assert.ok(first.lead_id)
    assert.equal((await leads()).length, 1)
    assert.equal((await captured()).length, 1)
  })

  await test('the event keeps its existing keys and attribution cannot overwrite the lead keys', async () => {
    const result = await submit({ name: 'Mary Smith', phone: '615-555-0211', email: 'Mary@Example.invalid', message: 'Deck' },
      { attribution: { source: 'website', lead_id: 'x', lead_channel: 'meta', is_new_lead: false, has_open_job: true } })
    const [form] = await captured()
    for (const key of ['via', 'form_key', 'is_new', 'source', 'name', 'phone', 'email', 'message']) assert.ok(Object.hasOwn(form.payload, key), key)
    assert.equal(form.payload.via, 'form')
    assert.equal(form.payload.lead_id, result.lead_id)
    assert.equal(form.payload.lead_channel, 'website')
    assert.equal(form.payload.is_new_lead, true)
    assert.equal(form.payload.has_open_job, false)
    await capture('meta_ads', { name: 'Ann Lee', phone: '+16155550212', message: 'Roof', attribution: { source: 'meta_ads', ad_id: '42', lead_id: 'x' }, data: { budget: 'n/a' } })
    const [, generic] = await captured()
    for (const key of ['via', 'is_new', 'source', 'name', 'phone', 'email', 'message', 'data', 'ad_id']) assert.ok(Object.hasOwn(generic.payload, key), key)
    assert.equal(generic.source, 'meta_ads')
    assert.equal(generic.payload.lead_id, (await leads('client_id = $1', [generic.client_id]))[0].id)
    assert.equal(result.job_id, null)
  })

  await test('a form set not to open a record still emits the event without a lead', async () => {
    await submit({ name: 'Quiet Form', phone: '615-555-0221' }, { form: 'quiet_form' })
    assert.equal((await leads()).length, 0)
    assert.equal(await count('select 1 from public.fh_contacts'), 0)
    const [event] = await captured()
    assert.equal(event.payload.lead_id, null)
    assert.equal(event.payload.is_new_lead, false)
  })

  await test('another company is untouched and cannot borrow a client', async () => {
    await submit({ name: 'Mary Smith', phone: '615-555-0231' })
    await submit({ name: 'Mary Smith', phone: '615-555-0231' }, { key: 'pk-other' })
    const parker = await leads('org_id = $1', [PARKER])
    const other = await leads('org_id = $1', [OTHER])
    assert.equal(parker.length, 1)
    assert.equal(other.length, 1)
    assert.notEqual(parker[0].client_id, other[0].client_id)
    assert.equal(other[0].user_id, id(5))
    assert.equal((await captured(OTHER))[0].payload.is_new_lead, true)
    await assert.rejects(db.query("select public.fh_capture_lead_row($1, $2, 'Deck', null, 'website', 'website')", [PARKER, other[0].client_id]), e => e.code === '42501')
    assert.equal((await leads()).length, 2)
  })

  await test('long text is capped', async () => {
    const note = n => String(n).repeat(2500)
    const first = await capture('meta_ads', { phone: '+16155550421', message: note(1), data: { service: 'x'.repeat(300) } })
    let [lead] = await leads()
    assert.equal(lead.title.length, 200)
    assert.equal(lead.notes, '1'.repeat(2000))
    for (let i = 2; i <= 6; i++) await capture('meta_ads', { phone: '+16155550421', message: note(i) })
    ;[lead] = await leads()
    assert.equal(lead.id, first.lead_id)
    // Four notes of 2000 fit (8006 characters); once past 8000, nothing more is added.
    assert.equal(lead.notes.length, 4 * 2000 + 3 * 2)
    assert.ok(lead.notes.endsWith('4'.repeat(2000)))
    assert.ok(!lead.notes.includes('5'))
    const titled = await capture('meta_ads', { phone: '+16155550422', data: { service: 'New lead' } })
    await capture('meta_ads', { phone: '+16155550422', data: { service: 'y'.repeat(250) } })
    assert.equal((await leads('id = $1', [titled.lead_id]))[0].title, 'y'.repeat(200))
  })

  await test('a capture holds its phone and email locks until it commits', async () => {
    const held = () => count("select 1 from pg_locks where locktype = 'advisory' and granted and pid = pg_backend_pid()")
    for (const [run, want] of [
      [() => submit({ name: 'Both Keys', phone: '615-555-0431', email: 'both@example.invalid' }), 3],
      [() => capture('meta_ads', { phone: '+16155550432', email: 'both2@example.invalid' }), 3],
      [() => capture('meta_ads', { email: 'only@example.invalid' }), 2],
      [() => submit({ name: 'Phone Only', phone: '615-555-0433' }), 2]]) {
      await db.exec('begin')
      try {
        await run()
        assert.equal(await held(), want, 'phone, email and client locks')
      } finally {
        await db.exec('rollback')
      }
    }
  })

  await twoSessionTest('a Meta capture waits for a website submit of the same phone, then reuses its lead', async (a, b) => {
    await a.query('begin')
    await a.query("select public.fh_form_submit('pk-parker', 'website_lead', $1::jsonb, '{}'::jsonb)",
      [JSON.stringify({ name: 'Race One', phone: '615-555-0441', message: 'Deck' })])
    const pid = (await b.query('select pg_backend_pid() as pid')).rows[0].pid
    const second = settle(b.query(`select public.fh_lead_capture(p_org_id => $1, p_via => 'meta_ads', p_name => 'Race One',
      p_phone => '+16155550441', p_email => null, p_message => 'Deck and stairs') as r`, [PARKER]))
    assert.ok(await waitsForLock(pid), 'the Meta capture waits')
    assert.equal(await count('select 1 from public.fh_leads'), 0)
    await a.query('commit')
    const { result, error } = await second
    if (error) throw error
    assert.equal((await leads()).length, 1)
    assert.equal(result.rows[0].r.lead_id, (await leads())[0].id)
    assert.deepEqual((await captured()).map(e => [e.payload.lead_channel, e.payload.is_new_lead]), [['website', true], ['meta', false]])
    assert.equal(await count('select 1 from public.fh_clients'), 1)
  })

  await twoSessionTest('a phone and email submit and an email only capture for one person give one client', async (a, b) => {
    await a.query('begin')
    await a.query("select public.fh_form_submit('pk-parker', 'website_lead', $1::jsonb, '{}'::jsonb)",
      [JSON.stringify({ name: 'Race Two', phone: '615-555-0451', email: 'race.two@example.invalid' })])
    const pid = (await b.query('select pg_backend_pid() as pid')).rows[0].pid
    const second = settle(b.query(`select public.fh_lead_capture(p_org_id => $1, p_via => 'meta_ads', p_name => 'Race Two',
      p_phone => null, p_email => 'Race.Two@example.invalid') as r`, [PARKER]))
    assert.ok(await waitsForLock(pid), 'the email only capture waits')
    await a.query('commit')
    const { error } = await second
    if (error) throw error
    assert.equal(await count('select 1 from public.fh_clients'), 1)
    assert.equal((await leads()).length, 1)
    assert.deepEqual((await captured()).map(e => e.payload.is_new_lead), [true, false])
  })

  await test('capture functions run for the service role only', async () => {
    const grants = await rows(`select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon,
        has_function_privilege('authenticated', p.oid, 'execute') as auth, has_function_privilege('service_role', p.oid, 'execute') as service
      from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public'
       and p.proname in ('fh_capture_lead_row','fh_capture_person_lock','fh_open_lead_id','fh_lead_channel','fh_greeting','fh_form_submit','fh_lead_capture','fh_client_ctx') order by 1`)
    assert.deepEqual(grants.map(g => `${g.proname}:${g.anon}:${g.auth}:${g.service}`), [
      'fh_capture_lead_row:false:false:true', 'fh_capture_person_lock:false:false:true', 'fh_client_ctx:false:false:true', 'fh_form_submit:false:false:true',
      'fh_greeting:false:false:true', 'fh_lead_capture:false:false:true', 'fh_lead_channel:false:false:true', 'fh_open_lead_id:false:false:true'])
    await db.exec('set role service_role')
    try {
      const r = await submit({ name: 'Service Role', phone: '615-555-0241' })
      assert.ok(r.lead_id)
    } finally {
      await db.exec('reset role')
    }
  })

  await test('the migration names no statement that removes things and applies twice', async () => {
    assert.ok(migration, `${CAPTURE} exists`)
    assert.ok(!/\b(drop|delete|truncate)\b/i.test(migration))
    await db.exec(migration)
    const r = await submit({ name: 'Second Apply', phone: '615-555-0251' })
    assert.equal((await leads()).length, 1)
    assert.equal(r.lead_id, (await leads())[0].id)
  })

  if (failed.length) {
    console.log(`${passed} Parker leads checks passed, ${failed.length} failed: ${failed.join('; ')}`)
    process.exitCode = 1
  } else {
    console.log(`${passed} Parker leads checks passed.`)
  }
} finally {
  await db.close()
}
