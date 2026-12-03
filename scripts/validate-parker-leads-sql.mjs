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
//   20261201091000_owner_alerts_and_takeover.sql    known parties, owner alert texts, takeover, opt outs by phone
//   20261201092000_office_line_fixes.sql            client lookup under the capture lock, closing line column
//   20261201093000_call_booking_and_bridge.sql      booked calls ring the owner, call outcomes, booking on approval
//   20261201093900_outbox_calendar_kinds.sql        fh_outbox takes the kinds gcal_event and gcal_busy
//   20261201094000_calendar_busy.sql                busy times from Google Calendar, calendar writes queued
//   20261202090000_workflow_ctx_alert_fields.sql    the render context gains appointment, town, summary and lead_channel
// and Parker's data file, supabase/manual/20261201_parker_phase1_data.sql (Task 10), applied
// twice to a synthetic copy of Parker as production had it on 2026-12-02
// (supabase/reference/live_2026-12-02), then run end to end through the workflow engine
// production runs (fh_dispatch_events, fh_enroll and fh_advance_run, from the repo files
// whose bodies have the md5 production reported).
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { auditDatabase, auditRoles } from './audit-database.mjs'

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8')
const md5 = text => crypto.createHash('md5').update(text).digest('hex')
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const LIVE = 'supabase/reference/live_2026-12-01'
const CAPTURE = 'supabase/migrations/20261201090000_leads_capture_into_fh_leads.sql'
const ALERTS = 'supabase/migrations/20261201091000_owner_alerts_and_takeover.sql'
const FIXES = 'supabase/migrations/20261201092000_office_line_fixes.sql'
const CALLS = 'supabase/migrations/20261201093000_call_booking_and_bridge.sql'
const KINDS = 'supabase/migrations/20261201093900_outbox_calendar_kinds.sql'
const BUSY = 'supabase/migrations/20261201094000_calendar_busy.sql'
const CTX = 'supabase/migrations/20261202090000_workflow_ctx_alert_fields.sql'
const RESYNC = 'supabase/migrations/20261202091000_gcal_resync_cancelled.sql'
// Live bodies 20261202091000 starts from (md5(prosrc) production reported on 2026-12-02).
const GCAL_RESYNC_LIVE = '936eee87a19da233a9f1cff2cb052793'
const APPROVE_LIVE_2 = '78778c7ceefca6620ec46da0028d2325'
const DATA = 'supabase/manual/20261201_parker_phase1_data.sql'
const LIVE2 = 'supabase/reference/live_2026-12-02'
// fh_automation_tick as production runs it since 20261201093000 was applied (md5(prosrc) production reported).
const TICK_LIVE = 'aff146f6633d8a5f872dd9e3ccb453f5'
const DEPLOYED = 'supabase/reference/deployed_migrations'
// fh_client_ctx as production runs it since 20261201090000 was applied (md5(prosrc) production reported).
const CLIENT_CTX_LIVE = '4a079a62393d38cf1b80ef6e7193181c'
// fh_client_ctx as production runs it since 20261201091000 was applied (md5(prosrc) production reported on 2026-12-02).
const CLIENT_CTX_LIVE_2 = '437181f296a061c3434cd7494c80b946'
const JESSE = '+16294019356'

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
  [`${DEPLOYED}/20260920204815_076_growth_hardening.sql`, 'fh_tag_add', '44e4532a606726f0f20f09cce8c1cf30'],
  [`${DEPLOYED}/20260920204815_076_growth_hardening.sql`, 'fh_conversation_for_client', 'c501d37b00b62548ddd78a094116e0c1'],
  ['supabase/migrations/062_tenant_boundary_hardening.sql', 'fh_emit_event', '81b63f62801413faa217b2c1549b183e'],
  ['supabase/migrations/20261101014840_growth_context_boundaries.sql', 'fh_assert_growth_context', 'eb899664ecf62f23da45257f2db1962b'],
  ['supabase/migrations/20261101014840_growth_context_boundaries.sql', 'fh_enqueue_message', 'd9296650ee32f608070f69ae58810a3f'],
  ['supabase/migrations/20261101014840_growth_context_boundaries.sql', 'fh_client_ctx_app', 'ce5bbff1ad516e834ca80d64d69e3477'],
  ['supabase/migrations/20261101014840_growth_context_boundaries.sql', 'fh_send_message', '5ee9c71a3d041a2d791bff1778f5ceba'],
  // Task 5: booking and agent requests, as production runs them.
  [`${DEPLOYED}/20260920200841_070_growth_core.sql`, 'fh_random_key', '24312fc6313ef84f8f957e9f6166a1f7'],
  [`${DEPLOYED}/20260920201417_071_growth_automation.sql`, 'fh_org_tz', '40e560008cd9e893dc22690d46f2dcb3'],
  [`${DEPLOYED}/20260920202322_073_growth_capture_booking_campaigns.sql`, 'fh_booking_windows', 'c2289000a4b82ea74c941a9a61eb29de'],
  [`${DEPLOYED}/20260920202322_073_growth_capture_booking_campaigns.sql`, 'fh_book_appointment', 'e7c27301c97e818e4d049954e06835ec'],
  [`${DEPLOYED}/20260920202322_073_growth_capture_booking_campaigns.sql`, 'fh_appointments_mirror', 'cc5af0b1adc8d75dcc58a84e69fa3198'],
  [`${DEPLOYED}/20260920202322_073_growth_capture_booking_campaigns.sql`, 'fh_appointments_mirror_after', '43d13b013725c29b0497f747a6bc3bee'],
  [`${DEPLOYED}/20260920202322_073_growth_capture_booking_campaigns.sql`, 'fh_appointments_events', '3289ad11205bd4ae6b251287f8cd4544'],
  ['supabase/migrations/20261101014840_growth_context_boundaries.sql', 'fh_agent_request', '9263e0ec214ffcc8a345eb69fd22c8a8'],
]
// The workflow engine as production runs it on 2026-12-02 ([file, function, md5(prosrc) production reported]).
const ENGINE = [
  [`${DEPLOYED}/20260920201417_071_growth_automation.sql`, 'fh_get_path', 'b026f52e65c0e435ba43af6a581da98c'],
  [`${DEPLOYED}/20260920201417_071_growth_automation.sql`, 'fh_render_template', 'f7e3f78d51cf5e5ce99a23df09f5d6e3'],
  [`${DEPLOYED}/20260920201417_071_growth_automation.sql`, 'fh_jsonb_to_num', '7426821ef2c0c775975e0baedc5f1dfe'],
  [`${DEPLOYED}/20260920201417_071_growth_automation.sql`, 'fh_jsonb_to_ts', '002db3528701f393b56decbb305aaf16'],
  [`${DEPLOYED}/20260920201417_071_growth_automation.sql`, 'fh_eval_filter', 'ac188ce628b7e381332f19a6e1571b97'],
  [`${DEPLOYED}/20260920201417_071_growth_automation.sql`, 'fh_next_local_time', 'ffec154d36809a25d741f9425c424166'],
  [`${DEPLOYED}/20260920201417_071_growth_automation.sql`, 'fh_run_log', 'f6579ff9a69904f9abd09ed4e57ca531'],
  [`${DEPLOYED}/20260920201417_071_growth_automation.sql`, 'fh_enroll', '656ad3dd4ee55668a9bdd3d4757d343b'],
  [`${DEPLOYED}/20260920201417_071_growth_automation.sql`, 'fh_workflow_validate', 'f00fa8d74fefe63d1006977e8d107f8b'],
  [`${DEPLOYED}/20260920201417_071_growth_automation.sql`, 'fh_workflow_publish', '1f800cd2adde5dba4fafa6b147dfd9ed'],
  [`${DEPLOYED}/20260920201417_071_growth_automation.sql`, 'fh_advance_run', '01d2a457a73c3c87335c138ac8f42362'],
  [`${DEPLOYED}/20260920204815_076_growth_hardening.sql`, 'fh_tag_remove', '7b438b0316fc63841822562049befa80'],
]
// The engine's two loops stand in as 0 inside the tick checks; their live bodies go in under these names instead.
const ENGINE_LOOPS = [
  [`${DEPLOYED}/20260920201417_071_growth_automation.sql`, 'fh_dispatch_events', 'b0684d9ece5b66ca4b753f3d911728b4', 'fh_dispatch_events_live'],
  [`${DEPLOYED}/20260921011143_079_growth_corrections.sql`, 'fh_advance_runs', 'a58218a78814441ce15ef5db5dad3e30', 'fh_advance_runs_live'],
]
// Captured whole from production; md5.json holds md5(pg_get_functiondef).
const LIVE_FILES = ['fh_message_hold.sql', 'fh_client_ctx.sql', 'fh_form_submit.sql', 'fh_lead_capture.sql',
  'fh_consent_set.sql', 'fh_notify_org.sql', 'fh_run_cancel.sql', 'fh_is_org_manager.sql', 'fh_messages_after_insert.sql', 'fh_outbox_release_holds.sql',
  'fh_outbox_claim.sql', 'fh_outbox_complete.sql', 'auth_user_org_ids.sql', 'fh_money_visible.sql',
  'fh_booking_slots.sql', 'fh_agent_run_approve.sql', 'fh_automation_tick.sql']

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
  hold_all_outside_window boolean not null default true, business_hours jsonb not null default '{}', sms_policy text not null default 'strict', default_from_email text,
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
  status text not null default 'open', assigned_to uuid, unread_count integer not null default 0, last_message_at timestamptz, last_inbound_at timestamptz,
  last_outbound_at timestamptz, last_channel text, last_preview text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique (org_id, client_id));
create table public.fh_phone_numbers(id uuid primary key default gen_random_uuid(), org_id uuid not null, e164 text not null,
  sms_status text not null default 'unregistered', daily_sms_cap integer not null default 1000, source_tag text,
  is_default boolean not null default false, status text not null default 'active', created_at timestamptz not null default now());
create table public.fh_channels(id uuid primary key default gen_random_uuid(), org_id uuid, kind text, status text, config jsonb, external_id text,
  created_at timestamptz not null default now());
-- conversation_id and client_id are not null in production until 20261201091000.
create table public.fh_messages(id uuid primary key default gen_random_uuid(), org_id uuid not null, conversation_id uuid not null, client_id uuid not null,
  contact_id uuid,
  channel text not null check (channel in ('sms','mms','email','call','voicemail','messenger','instagram','webchat','note','system')),
  direction text not null check (direction in ('inbound','outbound','internal')),
  status text not null default 'queued' check (status in ('queued','held','sending','sent','delivered','undelivered','failed','received','read','canceled')),
  hold_reason text, purpose text not null default 'transactional' check (purpose in ('transactional','marketing')),
  subject text, body text, body_html text, from_address text, to_address text, call_status text,
  media jsonb not null default '[]', sent_by_user uuid,
  sent_by_kind text not null default 'user' check (sent_by_kind in ('user','workflow','agent','campaign','system','contact')),
  workflow_run_id uuid, agent_run_id uuid,
  campaign_id uuid, phone_number_id uuid, error text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  provider text, provider_message_id text, provider_status text, sent_at timestamptz, delivered_at timestamptz, call_duration_sec integer);
create table public.fh_outbox(id uuid primary key default gen_random_uuid(), org_id uuid not null,
  kind text not null check (kind in ('sms','mms','email','call','voice_drop','webhook','agent','push','messenger','instagram')),
  payload jsonb not null default '{}',
  status text not null default 'queued' check (status in ('queued','held','processing','done','failed','canceled')),
  hold_reason text, attempts integer not null default 0, max_attempts integer not null default 5,
  next_attempt_at timestamptz not null default now(), locked_at timestamptz, locked_by text, run_id uuid, message_id uuid,
  client_id uuid, campaign_id uuid, agent_run_id uuid, phone_number_id uuid, result jsonb, last_error text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), done_at timestamptz);

create table public.fh_notifications(id uuid primary key default gen_random_uuid(), user_id uuid not null, actor_user_id uuid, kind text not null,
  title text not null, body text, link text, read_at timestamptz, created_at timestamptz not null default now(), org_id uuid);
create table public.fh_subs(id uuid primary key default gen_random_uuid(), user_id uuid not null, contact_id uuid, name text, trade text, phone text,
  rate numeric default 0, status text default 'scheduled', created_at timestamptz default now(), org_id uuid);
create table public.fh_sub_profiles(id uuid primary key default gen_random_uuid(), user_id uuid, name text, company text, phone text, email text, org_id uuid);
create table public.fh_job_partners(id uuid primary key default gen_random_uuid(), job_id uuid not null, invited_by_user_id uuid not null,
  partner_user_id uuid, partner_email text not null, status text not null default 'pending', partner_name text, org_id uuid);
create table public.fh_agents(id uuid primary key default gen_random_uuid(), org_id uuid not null, key text not null, name text not null default 'Agent',
  status text not null default 'active');
create table public.fh_agent_runs(id uuid primary key default gen_random_uuid(), org_id uuid not null, agent_id uuid not null, client_id uuid, contact_id uuid,
  conversation_id uuid, trigger_kind text not null default 'manual' check (trigger_kind in ('workflow','inbox','schedule','manual')), run_id uuid,
  mode text not null default 'draft' check (mode in ('draft','auto')), input jsonb not null default '{}',
  output jsonb, proposal jsonb,
  status text not null default 'pending' check (status in ('pending','running','proposed','approved','rejected','executed','auto_executed','failed','no_action')),
  approved_by uuid, approved_at timestamptz, executed_message_id uuid, error text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.fh_workflows(id uuid primary key default gen_random_uuid(), org_id uuid not null, key text not null);
create table public.fh_workflow_runs(id uuid primary key default gen_random_uuid(), org_id uuid not null, workflow_id uuid not null, version_id uuid not null,
  client_id uuid not null, contact_id uuid,
  status text not null default 'active' check (status in ('active','waiting','completed','cancelled','failed','goal_met')),
  current_step_id text, wait_until timestamptz, waiting_for_event text, context jsonb not null default '{}',
  started_at timestamptz not null default now(), ended_at timestamptz, ended_reason text, updated_at timestamptz not null default now());
create table public.fh_workflow_run_events(id uuid primary key default gen_random_uuid(), org_id uuid not null, run_id uuid, step_type text, status text,
  detail jsonb not null default '{}', created_at timestamptz not null default now());

-- Task 5: booking as production has it (fh_appointments follows in BOOKING, after fh_random_key exists).
create table public.fh_app_config(key text primary key, value text not null, updated_at timestamptz not null default now());
create table public.fh_schedule(id uuid primary key default gen_random_uuid(), user_id uuid, org_id uuid, contact_id uuid, title text, description text,
  start_at timestamptz, end_at timestamptz, assigned_to uuid);
create table public.fh_booking_types(id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade,
  key text not null, name text not null, description text, duration_min integer not null default 60, slot_interval_min integer,
  buffer_before_min integer not null default 0, buffer_after_min integer not null default 30, min_notice_hours integer not null default 12,
  max_days_ahead integer not null default 21, max_per_day integer not null default 4, availability jsonb, assigned_user_ids uuid[] not null default '{}',
  location_mode text not null default 'at_client_address' check (location_mode in ('at_client_address','phone','office','video')),
  confirmation_sms text, confirmation_email_subject text, confirmation_email_body text, reminder_offsets_min integer[] not null default '{1440,120}',
  reminder_sms text, block_on_schedule boolean not null default false, tags jsonb not null default '["booked_appointment"]'::jsonb,
  status text not null default 'active' check (status in ('active','disabled')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique (org_id, key));

-- Task 8: integrations as production has them on 2026-12-01 (read only check), less the reference to auth.users.
create table public.fh_integrations(id uuid primary key default gen_random_uuid(), user_id uuid not null,
  provider text not null check (provider in ('quickbooks','stripe','jobber','google_calendar','gohighlevel')),
  status text not null default 'disconnected' check (status in ('disconnected','connected','error','expired')),
  external_account_id text, display_name text, scopes text, last_synced_at timestamptz, last_error text,
  metadata jsonb not null default '{}', connected_at timestamptz, created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(), org_id uuid references public.organizations(id) on delete cascade);
create unique index fh_integrations_org_provider_key on public.fh_integrations (org_id, provider) where org_id is not null;
create table public.fh_integration_secrets(integration_id uuid primary key references public.fh_integrations(id) on delete cascade,
  access_token text, refresh_token text, realm_id text, expires_at timestamptz, created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(), org_id uuid references public.organizations(id) on delete cascade);
create table public.fh_external_refs(integration_id uuid not null references public.fh_integrations(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade, entity text not null, external_id text not null,
  local_table text not null, local_id uuid not null, external_number text, raw jsonb not null default '{}',
  synced_at timestamptz not null default now(), created_at timestamptz not null default now(), primary key (integration_id, entity, external_id));
create index fh_external_refs_local_idx on public.fh_external_refs (local_table, local_id);
create index fh_external_refs_org_idx on public.fh_external_refs (org_id, entity);
`
// fh_appointments and its triggers as production has them (needs fh_random_key and the trigger functions).
// The tick's campaign, event and workflow steps are stand ins returning 0: their live bodies read tables
// this file does not build, and the tick check below compares the new tick body with the live one line by line.
const BOOKING = `
create table public.fh_appointments(id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade,
  booking_type_id uuid references public.fh_booking_types(id) on delete set null, client_id uuid not null references public.fh_clients(id) on delete cascade,
  contact_id uuid references public.fh_contacts(id) on delete set null, schedule_id uuid references public.fh_schedule(id) on delete set null,
  start_at timestamptz not null, end_at timestamptz not null,
  status text not null default 'booked' check (status in ('booked','confirmed','completed','cancelled','no_show','rescheduled')),
  assigned_to uuid, location text, notes text, source text not null default 'booking_page',
  manage_token text not null unique default public.fh_random_key(16), reminders_sent integer[] not null default '{}',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create trigger fh_appointments_events_trg after insert or update of status, start_at on public.fh_appointments
  for each row execute function public.fh_appointments_events();
create trigger fh_appointments_mirror_after_trg after update of status on public.fh_appointments
  for each row execute function public.fh_appointments_mirror_after();
create trigger fh_appointments_mirror_trg before insert or update of start_at, end_at, status, assigned_to on public.fh_appointments
  for each row execute function public.fh_appointments_mirror();
create trigger zzzz_assert_parent_org before insert or update on public.fh_appointments for each row execute function public.fh_assert_parent_org();
create function public.fh_campaigns_launch_due(p_limit integer) returns integer language sql as $$ select 0 $$;
create function public.fh_dispatch_events(p_limit integer) returns integer language sql as $$ select 0 $$;
create function public.fh_advance_runs(p_limit integer) returns integer language sql as $$ select 0 $$;
`
// The workflow and agent tables with the columns the engine and Parker's data file touch, as production has
// them (071; fh_agents.system_prompt and fh_workflows.name get a default here so the older checks can keep
// inserting only a key).
const ENGINE_SCHEMA = `
alter table public.fh_agents add column description text, add column model text not null default 'claude-sonnet-5',
  add column system_prompt text not null default '', add column autonomy text not null default 'draft' check (autonomy in ('draft','auto_within_rules','auto')),
  add column tools text[] not null default '{propose_message,add_tag,set_stage,create_task,escalate}',
  add column guardrails jsonb not null default '{"escalate_keywords": ["lawyer", "attorney", "refund", "sue", "complaint", "bbb"], "business_hours_only": true, "never_promise_price": true, "max_messages_per_client_per_day": 3}',
  add column stats jsonb not null default '{}', add column created_at timestamptz not null default now(), add column updated_at timestamptz not null default now();
alter table public.fh_workflows add column name text not null default '', add column description text, add column category text,
  add column status text not null default 'draft' check (status in ('draft','active','paused','archived')),
  add column trigger_types text[] not null default '{}', add column active_version_id uuid, add column draft_definition jsonb not null default '{}',
  add column stats jsonb not null default '{}', add column created_by uuid, add column created_at timestamptz not null default now(),
  add column updated_at timestamptz not null default now();
create table public.fh_workflow_versions(id uuid primary key default gen_random_uuid(), org_id uuid not null,
  workflow_id uuid not null references public.fh_workflows(id) on delete cascade, version integer not null, definition jsonb not null,
  published_by uuid, published_at timestamptz not null default now(), unique (workflow_id, version));
alter table public.fh_workflows add constraint fh_workflows_active_version_fk foreign key (active_version_id) references public.fh_workflow_versions(id) on delete set null;
alter table public.fh_workflow_runs add column exclusive boolean not null default true, add column on_timeout_step_id text,
  add column trigger_event_id uuid, add column steps_executed integer not null default 0, add column source text not null default 'trigger',
  add column last_error text;
alter table public.fh_workflow_run_events add column step_id text;
alter table public.fh_org_settings add column updated_at timestamptz not null default now();
`
// Row level security and grants on the tables Parker's data file writes, as production has them (pg_policies and
// role_table_grants read only on 2026-12-02), so the file can run as Parker's owner. org_members keeps only the
// own row half of production's org_members_sel (the other half calls fh_can_read_org_members, not built here).
const DATA_POLICIES = `
${['fh_agents', 'fh_booking_types', 'fh_org_settings', 'fh_workflow_versions', 'fh_workflows'].map(t => `
alter table public.${t} enable row level security;
create policy ${t}_read on public.${t} for select to authenticated using (org_id in (select public.auth_user_org_ids()));
create policy ${t}_write on public.${t} for all to authenticated using (public.fh_is_org_manager(org_id)) with check (public.fh_is_org_manager(org_id));
grant select, insert, update on public.${t} to authenticated;`).join('')}
alter table public.org_members enable row level security;
create policy org_members_sel on public.org_members for select to authenticated using (user_id = (select auth.uid()));
grant select on public.org_members to authenticated;
grant execute on function public.fh_workflow_validate(jsonb), public.fh_workflow_publish(uuid, boolean) to authenticated;
`
// Production triggers and policies on the tables above that these checks rely on.
const LIVE_TRIGGERS = `
create trigger fh_messages_after_insert_trg after insert on public.fh_messages for each row execute function public.fh_messages_after_insert();
alter table public.fh_notifications enable row level security;
create policy fh_notifications_own on public.fh_notifications as permissive for all to authenticated
  using ((org_id in (select public.auth_user_org_ids())) and (user_id = (select auth.uid())))
  with check ((org_id in (select public.auth_user_org_ids())) and (user_id = (select auth.uid())));
grant select, insert, update on public.fh_notifications to authenticated;
-- fh_outbox as production has it before 20261201091000 (live_2026-12-01/fh_outbox_policies.json).
alter table public.fh_outbox enable row level security;
create policy fh_outbox_read on public.fh_outbox as permissive for select to authenticated
  using (org_id in (select public.auth_user_org_ids()));
grant all on public.fh_outbox to authenticated, service_role;
-- Integrations as production has them on 2026-12-01 (pg_policy and role_table_grants, read only).
alter table public.fh_integrations enable row level security;
create policy fh_integrations_own on public.fh_integrations for all
  using (org_id in (select public.auth_user_org_ids())) with check (org_id in (select public.auth_user_org_ids()));
grant all on public.fh_integrations to authenticated, service_role;
alter table public.fh_integration_secrets enable row level security;
grant all on public.fh_integration_secrets to service_role;
alter table public.fh_external_refs enable row level security;
create policy fh_external_refs_read on public.fh_external_refs for select using (org_id in (select public.auth_user_org_ids()));
grant select, references, trigger on public.fh_external_refs to authenticated;
grant all on public.fh_external_refs to service_role;
`

// Execute rights on the functions these checks use, as production reports them.
const LIVE_GRANTS = `
revoke all on all functions in schema public from public, anon, authenticated, service_role;
grant execute on all functions in schema public to service_role;
grant execute on function public.fh_resolve_client(uuid,text,text,text,text,text), public.fh_consent_set(uuid,uuid,text,text,text),
  public.fh_emit_event(uuid,text,uuid,uuid,jsonb,text,text), public.fh_client_ctx_app(uuid,uuid,jsonb) to authenticated;
grant execute on function public.fh_run_cancel(uuid,text), public.fh_tag_add(uuid,uuid,text,text,uuid), public.fh_is_org_manager(uuid),
  public.fh_is_org_member(uuid), public.fh_send_message(uuid,text,text,text,uuid,uuid,jsonb) to authenticated;
grant execute on function public.fh_message_hold(uuid,uuid,text,text,boolean,uuid) to anon, authenticated;
grant execute on function public.auth_user_org_ids(), public.fh_money_visible(uuid) to authenticated;
grant execute on function public.fh_agent_request(text,uuid,text,uuid), public.fh_agent_run_approve(uuid,text,text) to authenticated;
`

/** The body between the dollar quotes of one function in a migration file. */
function bodyOf(text, name) {
  const m = new RegExp(`create\\s+or\\s+replace\\s+function\\s+public\\.${name}\\s*\\(`, 'i').exec(text)
  if (!m) return null
  const rest = text.slice(m.index)
  const q = rest.match(/\bas\s+(\$[a-z_]*\$)/i)
  const start = rest.indexOf(q[1], q.index) + q[1].length
  return rest.slice(start, rest.indexOf(q[1], start))
}

async function readOptional(path) {
  try { return await read(path) } catch (error) { if (error.code !== 'ENOENT') throw error; return null }
}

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
  await db.exec(BOOKING)
  await db.exec(ENGINE_SCHEMA)
  for (const [file, name, want] of ENGINE) {
    if (!files.has(file)) files.set(file, await read(file))
    await db.exec(liveFunction(files.get(file), name, want))
  }
  for (const [file, name, want, as] of ENGINE_LOOPS) {
    if (!files.has(file)) files.set(file, await read(file))
    await db.exec(liveFunction(files.get(file), name, want).replace(new RegExp(`function\\s+public\\.${name}\\s*\\(`, 'i'), `function public.${as}(`))
  }
  await db.exec(LIVE_TRIGGERS)
  await db.exec(LIVE_GRANTS)
  await db.exec(DATA_POLICIES)
  const migration = await readOptional(CAPTURE)
  if (migration) {
    await db.exec(migration)
    // Applied to production on 2026-12-01: its client context is the one production runs now.
    assert.equal(md5(bodyOf(migration, 'fh_client_ctx')), CLIENT_CTX_LIVE, 'fh_client_ctx in 20261201090000 is the body production runs')
  } else console.log(`NOTE ${CAPTURE} not found; checking the live functions as they are`)
  const alerts = await readOptional(ALERTS)
  if (alerts) await db.exec(alerts)
  else console.log(`NOTE ${ALERTS} not found; checking what production runs today`)
  const fixes = await readOptional(FIXES)
  if (fixes) await db.exec(fixes)
  else console.log(`NOTE ${FIXES} not found; checking without it`)
  const calls = await readOptional(CALLS)
  if (calls) {
    await db.exec(calls)
    // Applied to production on 2026-12-01: its tick is the one production runs now, and Task 8 starts from it.
    assert.equal(md5(bodyOf(calls, 'fh_automation_tick')), TICK_LIVE, 'fh_automation_tick in 20261201093000 is the body production runs')
  } else console.log(`NOTE ${CALLS} not found; checking what production runs today`)
  const kinds = await readOptional(KINDS)
  if (kinds) await db.exec(kinds)
  else console.log(`NOTE ${KINDS} not found; checking without it`)
  const busy = await readOptional(BUSY)
  if (busy) await db.exec(busy)
  else console.log(`NOTE ${BUSY} not found; checking without it`)
  const ctxFields = await readOptional(CTX)
  if (ctxFields) {
    // Starts from the client context production runs since 20261201091000 was applied.
    assert.equal(md5(bodyOf(alerts, 'fh_client_ctx')), CLIENT_CTX_LIVE_2, 'fh_client_ctx in 20261201091000 is the body production runs')
    await db.exec(ctxFields)
  } else console.log(`NOTE ${CTX} not found; checking without it`)
  const resyncFix = await readOptional(RESYNC)
  if (resyncFix) {
    // Starts from the bodies production runs.
    assert.equal(md5(bodyOf(busy, 'fh_gcal_resync')), GCAL_RESYNC_LIVE, 'fh_gcal_resync in 20261201094000 is the body production runs')
    assert.equal(md5(bodyOf(calls, 'fh_agent_run_approve')), APPROVE_LIVE_2, 'fh_agent_run_approve in 20261201093000 is the body production runs')
    await db.exec(resyncFix)
  } else console.log(`NOTE ${RESYNC} not found; checking without it`)
  return { db, migration, alerts, fixes, calls, kinds, busy, ctxFields, resyncFix }
}

const { db, migration, alerts, fixes, calls, kinds, busy, ctxFields, resyncFix } = await makeDb()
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
  await db.query("select set_config('request.jwt.claim.sub', '', false)")
  const added = (await rows("select t from unnest(array['fh_owner_alerts','fh_opt_out_phones','fh_calendar_busy']) t where to_regclass('public.' || t) is not null")).map(r => `public.${r.t}, `).join('')
  await db.exec(`truncate ${added}public.fh_outbox, public.fh_messages, public.fh_conversations, public.fh_events, public.fh_client_fields, public.fh_tag_defs,
    public.fh_client_tags, public.fh_consent, public.fh_client_attribution, public.fh_form_submissions, public.fh_forms, public.fh_public_links,
    public.fh_leads, public.fh_quotes, public.fh_contacts, public.fh_clients, public.fh_channels, public.fh_phone_numbers, public.fh_org_settings,
    public.fh_notifications, public.fh_subs, public.fh_sub_profiles, public.fh_job_partners, public.fh_agent_runs, public.fh_agents,
    public.fh_workflow_run_events, public.fh_workflow_runs, public.fh_workflows,
    public.fh_appointments, public.fh_booking_types, public.fh_schedule, public.fh_app_config,
    public.fh_external_refs, public.fh_integration_secrets, public.fh_integrations,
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

// Task 2 helpers.
const setAlertPhone = (org = PARKER, phone = JESSE) => db.query('update public.fh_org_settings set owner_alert_phone = $2 where org_id = $1', [org, phone])
const knownParty = async (phone, org = PARKER) => (await one('select public.fh_known_party($1, $2) as k', [org, phone])).k
const ownerAlert = async (kind, text, link, { org = PARKER, client = null } = {}) =>
  (await one('select public.fh_owner_alert($1, $2, $3, $4, $5) as id', [org, client, kind, text, link])).id
// Owner alerts live only in the outbox.
const toOwner = (org = PARKER) => rows("select * from public.fh_outbox where org_id = $1 and payload->>'owner_alert' = 'true' order by created_at, id", [org])
const box = id => one('select * from public.fh_outbox where id = $1', [id])
/** Quiet hours from 6 to 7 hours from now on the org's clock: never now, so a check that needs alerts due now passes at any hour. */
const quietAwayFromNow = (org = PARKER) => db.query(`update public.fh_org_settings
     set owner_alert_quiet_start = date_trunc('minute', (now() at time zone timezone) + interval '6 hours')::time,
         owner_alert_quiet_end = date_trunc('minute', (now() at time zone timezone) + interval '7 hours')::time
   where org_id = $1`, [org])
/** Moves an outbox row back in time: when it was made and, for an owner alert, when it was due. */
const age = (id, interval) => db.query(`update public.fh_outbox
     set created_at = created_at - $2::interval,
         payload = case when payload ? 'due_at' then jsonb_set(payload, '{due_at}', to_jsonb((payload->>'due_at')::timestamptz - $2::interval)) else payload end
   where id = $1`, [id, interval])
const takeoverInternal = (org, client, source = 'owner_text') => db.query('select public.fh_owner_takeover_internal($1, $2, $3)', [org, client, source])
const tagsOf = async client => (await rows('select tag from public.fh_client_tags where client_id = $1 order by tag', [client])).map(r => r.tag)
const takeover = (org, client, source = 'app_button') => db.query('select public.fh_owner_takeover($1, $2, $3)', [org, client, source])
const notify = (kind, title, body, link, { org = PARKER, users = null } = {}) =>
  one("select public.fh_notify_org($1, $2, $3, $4, $5, 'owners', $6::uuid[]) as n", [org, kind, title, body, link, users])
const setProfilePhone = (user, phone) => db.query(`insert into public.profiles(user_id, company_phone) values ($1, $2)
  on conflict (user_id) do update set company_phone = excluded.company_phone`, [user, phone])
async function addMember(org, user, role) {
  await db.query('insert into auth.users(id) values ($1) on conflict do nothing', [user])
  await db.query('insert into public.org_members(org_id, user_id, role) values ($1, $2, $3)', [org, user, role])
}
async function asUser(user, fn) {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user])
  await db.exec('set role authenticated')
  try {
    return await fn()
  } finally {
    await db.exec('reset role')
    await db.query("select set_config('request.jwt.claim.sub', '', false)")
  }
}
async function workflowRun(client, { status = 'waiting', org = PARKER } = {}) {
  const wf = (await one("insert into public.fh_workflows(org_id, key) values ($1, 'speed_to_lead') returning id", [org])).id
  return (await one('insert into public.fh_workflow_runs(org_id, workflow_id, version_id, client_id, status) values ($1, $2, $2, $3, $4) returning id',
    [org, wf, client, status])).id
}
async function agentRun(client, status, org = PARKER) {
  let agent = (await one("select id from public.fh_agents where org_id = $1 and key = 'lead_qualifier'", [org]))?.id
  agent ??= (await one("insert into public.fh_agents(org_id, key, name) values ($1, 'lead_qualifier', 'Lead qualifier') returning id", [org])).id
  return (await one('insert into public.fh_agent_runs(org_id, agent_id, client_id, status) values ($1, $2, $3, $4) returning id', [org, agent, client, status])).id
}
const enqueue = async (client, { kind = 'system', immediate = true, run = null, agentRunId = null, channel = 'sms', body = 'Hi there', org = PARKER } = {}) =>
  (await one(`select public.fh_enqueue_message(p_org_id => $1, p_client_id => $2, p_contact_id => null, p_channel => $3, p_body => $4,
    p_run_id => $5, p_sent_by_kind => $6, p_agent_run_id => $7, p_immediate => $8) as id`, [org, client, channel, body, run, kind, agentRunId, immediate])).id
async function inbound(client, body = 'Hello', org = PARKER) {
  const conv = (await one('select public.fh_conversation_for_client($1, $2) as c', [org, client])).c
  await db.query(`insert into public.fh_messages(org_id, conversation_id, client_id, channel, direction, status, body, sent_by_kind)
    values ($1, $2, $3, 'sms', 'inbound', 'received', $4, 'contact')`, [org, conv, client, body])
}
const message = id => one('select * from public.fh_messages where id = $1', [id])
const outboxFor = messageId => one('select * from public.fh_outbox where message_id = $1', [messageId])
const holdOf = async messageId => (await one('select hold_reason from public.fh_messages where id = $1', [messageId])).hold_reason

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

  // ------------------------------------------------------------------ Task 2
  await test('known party', async () => {
    await setAlertPhone()
    await setProfilePhone(OWNER, '(615) 555-0900')
    await setProfilePhone(id(2), '615.555.0901')
    await addMember(PARKER, id(3), 'crew')
    await setProfilePhone(id(3), '6155550902')
    await addMember(PARKER, id(4), 'manager')
    await setProfilePhone(id(4), '615-555-0903')
    await db.query('update public.org_members set revoked_at = now() where user_id = $1', [id(4)])
    await db.query("insert into public.fh_subs(user_id, org_id, name, phone) values ($1, $2, 'Synthetic Framing', '615-555-0910')", [OWNER, PARKER])
    await db.query("insert into public.fh_sub_profiles(org_id, name, phone) values ($1, 'Synthetic Concrete', '615 555 0911')", [PARKER])
    await setProfilePhone(id(7), '+1 615 555 0912')
    await db.query(`insert into public.fh_job_partners(job_id, invited_by_user_id, partner_user_id, partner_email, status, org_id)
      values ($1, $2, $3, 'partner@example.invalid', 'accepted', $4)`, [id(70), OWNER, id(7), PARKER])
    await db.query("insert into public.fh_subs(user_id, org_id, name, phone) values ($1, $2, 'Other Sub', '615-555-0913')", [id(5), OTHER])
    await submit({ name: 'Lead Person', phone: '615-555-0914' })
    // A caller who only got the automatic text back and wrote in is still unknown, so their reply can become a lead.
    const missed = await addClient({ name: '+16155550915', phone: '+16155550915' })
    await inbound(missed, 'Who is this')
    await enqueue(missed, { kind: 'workflow', body: 'Sorry we missed your call.' })
    await enqueue(missed, { kind: 'system', body: 'Automatic note' })
    const texted = await addClient({ name: 'Texted By Owner', phone: '+16155550916' })
    await enqueue(texted, { kind: 'user', body: 'Thanks for the call' })
    const quoted = await addClient({ name: 'Quoted', phone: '+16155550917' })
    await db.query('insert into public.fh_quotes(org_id, client_id) values ($1, $2)', [PARKER, quoted])
    const jobbed = await addClient({ name: 'Old Job', phone: '+16155550918' })
    await db.query("insert into public.fh_contacts(org_id, client_id, stage) values ($1, $2, 'job')", [PARKER, jobbed])
    for (const [phone, want, why] of [
      ['629-401-9356', 'owner', 'the owner alert phone'], ['+1 (615) 555-0900', 'owner', "the owner's profile"], ['6155550901', 'owner', 'a manager'],
      ['615-555-0902', 'sub', 'a crew member is known but gets no owner commands'], ['615-555-0903', null, 'a removed manager'],
      ['615-555-0910', 'sub', 'a sub on a job'], ['615-555-0911', 'sub', 'a sub in the directory'], ['615-555-0912', 'partner', 'a job partner'],
      ['615-555-0913', null, "another company's sub"], ['615-555-0914', 'client', 'a client with a lead'],
      ['615-555-0915', null, 'only automatic texts and their own messages'], ['615-555-0916', 'client', 'the owner texted them'],
      ['615-555-0917', 'client', 'a quote'], ['615-555-0918', 'client', 'a job'],
      ['615-555-0999', null, 'unknown'], [null, null, 'no number'], ['not a phone', null, 'not a number']]) {
      assert.equal(await knownParty(phone), want, why)
    }
    assert.equal(await knownParty('615-555-0913', OTHER), 'sub')
    assert.equal(await knownParty('629-401-9356', OTHER), null, 'another company has no alert phone')
  })


  await test('owner alert throttles', async () => {
    await setAlertPhone()
    const client = await addClient({ phone: '+16155550920' })
    const first = await ownerAlert('new_lead', 'New lead: Synthetic Customer.', `/inbox?client=${client}`, { client })
    assert.ok(first)
    // The worker sent it, and a minute later the same lead comes in again by another link.
    await db.query("update public.fh_outbox set status = 'done' where id = $1", [first])
    await db.query("update public.fh_owner_alerts set created_at = created_at - interval '1 minute'")
    assert.equal(await ownerAlert('new_lead', 'New lead: Synthetic Customer.', `/leads/${id(77)}`, { client }), null,
      'the same kind for the same client within 5 minutes, whatever the link')
    assert.ok(await ownerAlert('escalation', 'Lead qualifier: needs you', `/inbox?client=${client}`, { client }), 'another kind is its own alert')
    // Without a client: the kind and link.
    assert.ok(await ownerAlert('missed_call', 'Missed call', '/inbox'))
    assert.equal(await ownerAlert('missed_call', 'Missed call again', '/inbox'), null)
    assert.ok(await ownerAlert('missed_call', 'Missed call', '/schedule'))
    // Without a client or a link: the kind and text.
    assert.ok(await ownerAlert('voicemail', 'Voicemail from a sub', null))
    assert.equal(await ownerAlert('voicemail', 'Voicemail from a sub', null), null)
    assert.ok(await ownerAlert('voicemail', 'Voicemail from a partner', null))
    // Six minutes later, with nothing waiting, the same lead alerts again.
    await db.query("update public.fh_outbox set status = 'done'")
    await db.query("update public.fh_owner_alerts set created_at = created_at - interval '5 minutes'")
    const again = await ownerAlert('new_lead', 'New lead: Synthetic Customer.', `/inbox?client=${client}`, { client })
    assert.ok(again)
    assert.notEqual(again, first)
    assert.equal((await toOwner()).length, 7)
    assert.equal((await rows('select 1 from public.fh_owner_alerts')).length, 7)
  })

  await test('one alert per client whatever the link, and none while one waits', async () => {
    await setAlertPhone()
    const r = await submit({ name: 'Ann Lee', phone: '615-555-0921' })
    const conv = (await one('select public.fh_conversation_for_client($1, $2) as c', [PARKER, r.client_id])).c
    const users = [OWNER]
    await notify('new_lead', 'New lead: Ann Lee.', null, `/leads/${r.lead_id}`, { users })
    await notify('new_lead', 'New lead: Ann Lee.', 'From Meta.', `/inbox?client=${r.client_id}`, { users })
    await notify('new_lead', 'New lead: Ann Lee.', null, `/clients/${r.client_id}`, { users })
    await notify('new_lead', 'New lead: Ann Lee.', null, `/inbox/${conv}`, { users })
    const [waiting, ...more] = await toOwner()
    assert.equal(more.length, 0, 'four links to one client give one alert')
    assert.equal((await one('select client_id from public.fh_owner_alerts where outbox_id = $1', [waiting.id])).client_id, r.client_id)
    // Quiet hours: the alert waits, and more notices for that client do not pile up behind it, even after 5 minutes.
    await db.query("update public.fh_outbox set next_attempt_at = now() + interval '8 hours' where id = $1", [waiting.id])
    await db.query("update public.fh_owner_alerts set created_at = created_at - interval '30 minutes'")
    await notify('new_lead', 'New lead: Ann Lee.', 'Second form.', `/leads/${r.lead_id}`, { users })
    assert.equal((await toOwner()).length, 1)
    // Once it has gone, the next notice for that client texts again.
    await db.query("update public.fh_outbox set status = 'done' where id = $1", [waiting.id])
    await notify('new_lead', 'New lead: Ann Lee.', 'Third form.', `/leads/${r.lead_id}`, { users })
    assert.equal((await toOwner()).length, 2)
  })

  await test('quiet hours wait', async () => {
    await setAlertPhone()
    const until = async at => {
      const t = (await one('select public.fh_owner_alert_quiet_until($1, $2::timestamptz) as t', [PARKER, at])).t
      return t && t.toISOString()
    }
    assert.equal(await until('2026-12-01 23:30 America/Chicago'), '2026-12-02T13:00:00.000Z', '23:30 Central waits for 07:00 the next day')
    assert.equal(await until('2026-12-02 00:10 America/Chicago'), '2026-12-02T13:00:00.000Z')
    assert.equal(await until('2026-12-02 06:59 America/Chicago'), '2026-12-02T13:00:00.000Z')
    assert.equal(await until('2026-12-02 07:00 America/Chicago'), null)
    assert.equal(await until('2026-12-02 20:59 America/Chicago'), null)
    assert.equal(await until('2026-12-02 21:00 America/Chicago'), '2026-12-03T13:00:00.000Z')
    assert.equal(await until('2027-03-13 23:30 America/Chicago'), '2027-03-14T12:00:00.000Z', 'daylight time starts overnight')
    await db.query("update public.fh_org_settings set owner_alert_quiet_start = '13:00', owner_alert_quiet_end = '14:00' where org_id = $1", [PARKER])
    assert.equal(await until('2026-12-02 13:30 America/Chicago'), '2026-12-02T20:00:00.000Z')
    assert.equal(await until('2026-12-02 14:00 America/Chicago'), null)
    await db.query("update public.fh_org_settings set owner_alert_quiet_start = '00:00', owner_alert_quiet_end = '00:00' where org_id = $1", [PARKER])
    assert.equal(await until('2026-12-02 03:00 America/Chicago'), null, 'the same start and end means no quiet hours')
    // On the real clock: quiet hours that started an hour ago and end in two hours.
    await db.query(`update public.fh_org_settings
       set owner_alert_quiet_start = ((now() at time zone timezone) - interval '1 hour')::time,
           owner_alert_quiet_end = date_trunc('minute', (now() at time zone timezone) + interval '2 hours')::time
     where org_id = $1`, [PARKER])
    const late = await box(await ownerAlert('new_lead', 'New lead: Late Night.', '/leads/late'))
    assert.equal(late.status, 'queued')
    const wait = (await one('select extract(epoch from $1::timestamptz - now()) as s', [late.next_attempt_at])).s
    assert.ok(wait > 7080 && wait <= 7200, `waits until quiet hours end (${wait} seconds)`)
    assert.ok(!(await rows("select id from public.fh_outbox_claim('fixture', 50)")).some(c => c.id === late.id), 'the worker does not take it yet')
    // Outside quiet hours it goes now.
    await db.query("update public.fh_org_settings set owner_alert_quiet_start = '00:00', owner_alert_quiet_end = '00:00' where org_id = $1", [PARKER])
    const day = await box(await ownerAlert('new_lead', 'New lead: Daytime.', '/leads/day'))
    assert.ok(new Date(day.next_attempt_at) <= new Date())
  })

  await test('two owner notifications, one text', async () => {
    await setAlertPhone()
    const r = await submit({ name: 'Mary Smith', phone: '615-555-0930', message: 'Back deck' })
    const link = `/inbox?client=${r.client_id}`
    const { n } = await notify('new_lead', 'New lead: Mary Smith, Murfreesboro.', 'Back deck. From website. Reply 1 and I will stop.', link)
    assert.equal(n, 2, 'the owner and the manager are each told in the app')
    assert.equal((await rows('select 1 from public.fh_notifications')).length, 2)
    const alerts = await rows('select * from public.fh_owner_alerts')
    assert.equal(alerts.length, 1)
    assert.deepEqual([alerts[0].client_id, alerts[0].kind, alerts[0].link], [r.client_id, 'new_lead', link])
    const texts = await toOwner()
    assert.equal(texts.length, 1)
    assert.equal(texts[0].payload.body, `New lead: Mary Smith, Murfreesboro.\nBack deck. From website. Reply 1 and I will stop.\nhttps://fieldhorse.app${link}`)
    assert.equal(alerts[0].outbox_id, texts[0].id)
    assert.equal(await count('select 1 from public.fh_messages'), 0, 'owner alerts never touch fh_messages')
  })

  await test('notification kinds and links', async () => {
    await setAlertPhone()
    const r = await submit({ name: 'Ann Lee', phone: '615-555-0931' })
    const users = [OWNER]
    for (const kind of ['new_lead', 'escalation', 'ai_draft', 'missed_call', 'voicemail', 'appointment']) {
      await notify(kind, `${kind} for Ann Lee`, null, `/leads/${r.lead_id}`, { users })
    }
    await notify('follow_up_due', 'Follow up', null, `/leads/${r.lead_id}`, { users })
    await notify('task', 'A task', null, `/inbox?client=${r.client_id}`, { users })
    let alerts = await rows('select * from public.fh_owner_alerts')
    assert.deepEqual(alerts.map(a => a.kind).sort(), ['ai_draft', 'appointment', 'escalation', 'missed_call', 'new_lead', 'voicemail'])
    assert.ok(alerts.every(a => a.client_id === r.client_id), 'a lead link names its client')
    await db.exec('truncate public.fh_owner_alerts')
    // Links to another company's lead, conversation or client never name a client.
    const other = await submit({ name: 'Other Company Lead', phone: '615-555-0932' }, { key: 'pk-other' })
    const otherConv = (await one('select public.fh_conversation_for_client($1, $2) as c', [OTHER, other.client_id])).c
    await notify('escalation', 'Other lead', null, `/leads/${other.lead_id}`, { users })
    await notify('ai_draft', 'Other inbox', null, `/inbox/${otherConv}`, { users })
    await notify('voicemail', 'Other client', null, `/clients/${other.client_id}`, { users })
    await notify('missed_call', 'Other query', null, `/inbox?client=${other.client_id}`, { users })
    await notify('appointment', 'Own client page', null, `/clients/${r.client_id}`, { users })
    alerts = await rows('select kind, client_id, link from public.fh_owner_alerts')
    const byKind = Object.fromEntries(alerts.map(a => [a.kind, a.client_id]))
    assert.deepEqual(byKind, { escalation: null, ai_draft: null, voicemail: null, missed_call: null, appointment: r.client_id })
    // Only a path inside the app becomes a link; the full address comes from app_base_url.
    await db.exec('truncate public.fh_owner_alerts')
    await notify('new_lead', 'Scheme link', null, 'https://evil.example/x', { users })
    await notify('new_lead', 'Other site', null, '//evil.example/x', { users })
    await notify('new_lead', 'Script link', null, 'javascript:alert(1)', { users })
    await notify('new_lead', 'Spaced link', null, '/leads/x Call 5551234567', { users })
    await db.query("update public.fh_org_settings set app_base_url = 'https://app.example.test/' where org_id = $1", [PARKER])
    await notify('new_lead', 'App path', 'Body', '/leads/path?tab=1', { users })
    alerts = await rows('select a.link, o.payload from public.fh_owner_alerts a join public.fh_outbox o on o.id = a.outbox_id')
    const bodies = Object.fromEntries(alerts.map(a => [a.payload.body.split('\n')[0], [a.link, a.payload.body]]))
    for (const title of ['Scheme link', 'Other site', 'Script link', 'Spaced link']) assert.deepEqual(bodies[title], [null, title], title)
    assert.deepEqual(bodies['App path'], ['/leads/path?tab=1', 'App path\nBody\nhttps://app.example.test/leads/path?tab=1'])
    // A company with no alert phone gets in app notices only.
    await notify('new_lead', 'New lead', null, `/inbox?client=${other.client_id}`, { org: OTHER, users: [id(5)] })
    assert.equal((await rows('select 1 from public.fh_owner_alerts where org_id = $1', [OTHER])).length, 0)
    assert.equal((await toOwner(OTHER)).length, 0)
    assert.equal((await rows('select 1 from public.fh_notifications where org_id = $1', [OTHER])).length, 1)
  })

  await test('a notice written by a signed in person never texts the owner', async () => {
    await setAlertPhone()
    await addMember(PARKER, id(3), 'crew')
    const r = await submit({ name: 'Fake Alert', phone: '615-555-0933' })
    const insert = (user, owner) => db.query(`insert into public.fh_notifications(user_id, org_id, kind, title, link)
      values ($1, $2, 'new_lead', 'New lead: Call this number now.', $3)`, [owner, PARKER, `/leads/${r.lead_id}`])
    await asUser(id(3), () => insert(id(3), id(3)))
    await asUser(OWNER, () => insert(OWNER, OWNER))
    assert.equal(await count('select 1 from public.fh_notifications'), 2, 'the policy lets each write their own')
    assert.equal((await toOwner()).length, 0, 'but neither queues a text')
    await assert.rejects(asUser(id(3), () => insert(id(3), OWNER)), e => e.code === '42501', 'the policy keeps a crew member to their own notices')
    await notify('new_lead', 'New lead: Fake Alert.', null, `/leads/${r.lead_id}`, { users: [OWNER] })
    assert.equal((await toOwner()).length, 1, 'the same notice from the server texts')
  })

  await test('owner alerts never show in a customer thread', async () => {
    await setAlertPhone()
    const r = await submit({ name: 'Thread Check', phone: '615-555-0940' })
    await enqueue(r.client_id, { body: 'Hi there, this is Parker Construction Co.' })
    const conv = await one('select * from public.fh_conversations where client_id = $1', [r.client_id])
    const client = await one('select last_activity_at from public.fh_clients where id = $1', [r.client_id])
    const alertId = await ownerAlert('new_lead', 'New lead: Thread Check.', `/inbox?client=${r.client_id}`, { client: r.client_id })
    const alert = await box(alertId)
    assert.deepEqual([alert.kind, alert.message_id, alert.client_id, alert.payload.owner_alert], ['sms', null, null, true])
    assert.equal(await count('select 1 from public.fh_messages'), 1, 'only the customer text is a message')
    assert.equal(await count('select 1 from public.fh_messages where to_address = $1', [JESSE]), 0)
    const after = await one('select * from public.fh_conversations where id = $1', [conv.id])
    assert.equal(after.last_preview, conv.last_preview)
    assert.deepEqual(after.last_message_at, conv.last_message_at)
    assert.deepEqual((await one('select last_activity_at from public.fh_clients where id = $1', [r.client_id])).last_activity_at, client.last_activity_at)
    assert.equal((await one('select client_id from public.fh_owner_alerts where outbox_id = $1', [alertId])).client_id, r.client_id,
      'the alert still knows its client, so a reply of 1 can take it over')
  })

  await test('the outbox claims and completes owner alerts with no message', async () => {
    await setAlertPhone()
    await quietAwayFromNow()
    const sent = await ownerAlert('new_lead', 'New lead: Claim Me.', '/leads/claim')
    const failed = await ownerAlert('new_lead', 'New lead: Fail Me.', '/leads/fail')
    const claimed = await rows("select * from public.fh_outbox_claim('fixture', 10)")
    assert.deepEqual(claimed.map(c => c.id).sort(), [sent, failed].sort())
    assert.ok(claimed.every(c => c.status === 'processing' && c.message_id === null && c.attempts === 1))
    await db.query('select public.fh_outbox_complete($1, true, $2::jsonb, null, true)',
      [sent, JSON.stringify({ provider: 'twilio', provider_message_id: 'SMfixture', status: 'sent' })])
    await db.query("select public.fh_outbox_complete($1, false, '{}'::jsonb, 'twilio 400: unsubscribed (21610)', false)", [failed])
    assert.deepEqual([(await box(sent)).status, (await box(failed)).status, (await box(failed)).last_error], ['done', 'failed', 'twilio 400: unsubscribed (21610)'])
    assert.equal(await count('select 1 from public.fh_messages'), 0)
    assert.equal(await count("select 1 from public.fh_events where type like 'message.%'"), 0, 'no message events for an alert')
    // A retryable failure goes back in the queue.
    const retry = await ownerAlert('new_lead', 'New lead: Retry Me.', '/leads/retry')
    await db.query("select * from public.fh_outbox_claim('fixture', 10)")
    await db.query("select public.fh_outbox_complete($1, false, '{}'::jsonb, 'twilio 500', true)", [retry])
    assert.equal((await box(retry)).status, 'queued')
  })

  await test('stale owner alerts expire', async () => {
    await setAlertPhone()
    await quietAwayFromNow()
    const old = await ownerAlert('new_lead', 'New lead: Old.', '/leads/old')
    const fresh = await ownerAlert('new_lead', 'New lead: Fresh.', '/leads/fresh')
    const lead = await submit({ name: 'Customer Text', phone: '615-555-0941' })
    const text = await enqueue(lead.client_id)
    await age(old, '13 hours')
    await age(fresh, '11 hours')
    await age((await outboxFor(text)).id, '13 hours')
    await db.query('select public.fh_outbox_release_holds()')
    assert.deepEqual([(await box(old)).status, (await box(old)).last_error], ['canceled', 'owner alert expired'])
    assert.equal((await box(fresh)).status, 'queued')
    assert.equal((await outboxFor(text)).status, 'queued', 'a customer text is never expired this way')
  })

  await test('an alert waiting out long quiet hours is not expired before it is due', async () => {
    await setAlertPhone()
    // Quiet hours that started an hour ago and run 14 hours.
    await db.query(`update public.fh_org_settings
       set owner_alert_quiet_start = ((now() at time zone timezone) - interval '1 hour')::time,
           owner_alert_quiet_end = date_trunc('minute', (now() at time zone timezone) + interval '13 hours')::time
     where org_id = $1`, [PARKER])
    const night = await ownerAlert('new_lead', 'New lead: Long Night.', '/leads/night')
    const made = await box(night)
    assert.equal(new Date(made.payload.due_at).getTime(), new Date(made.next_attempt_at).getTime(), 'the payload says when it is due')
    const due = (await one('select extract(epoch from $1::timestamptz - now()) as s', [made.payload.due_at])).s
    assert.ok(due > 13 * 3600 - 120 && due <= 13 * 3600, `due when quiet hours end (${due} seconds)`)
    // 12 hours 5 minutes after it was made it is still 55 minutes from due: kept.
    await age(night, '12 hours 5 minutes')
    await db.query('select public.fh_outbox_release_holds()')
    assert.equal((await box(night)).status, 'queued')
    // The worker moving next_attempt_at (a deferral) changes nothing.
    await db.query("update public.fh_outbox set next_attempt_at = now() + interval '30 minutes' where id = $1", [night])
    // 12 hours after it was due: expired.
    await age(night, '13 hours')
    await db.query('select public.fh_outbox_release_holds()')
    assert.deepEqual([(await box(night)).status, (await box(night)).last_error], ['canceled', 'owner alert expired'])
  })

  await test('field roles cannot read owner alerts in the outbox', async () => {
    await setAlertPhone()
    await addMember(PARKER, id(3), 'crew')
    await addMember(PARKER, id(6), 'foreman')
    const alert = await ownerAlert('new_lead', 'New lead: Private.', '/leads/private')
    const lead = await submit({ name: 'Merge Check', phone: '615-555-0942' })
    await enqueue(lead.client_id)
    const visible = user => asUser(user, async () => (await rows('select id from public.fh_outbox')).map(r => r.id))
    for (const user of [id(3), id(6)]) assert.deepEqual(await visible(user), [], 'crew and foremen see no outbox rows')
    for (const user of [OWNER, id(2)]) {
      const ids = await visible(user)
      assert.equal(ids.length, 2)
      assert.ok(ids.includes(alert))
    }
    // Client merge reads the outbox this way as the signed in office person.
    const left = await asUser(OWNER, () => rows('select client_id from public.fh_outbox where client_id = any($1::uuid[]) limit 1', [[lead.client_id]]))
    assert.deepEqual(left.map(r => r.client_id), [lead.client_id])
    await assert.rejects(asUser(id(3), () => db.query("insert into public.fh_outbox(org_id, kind, payload) values ($1, 'sms', '{}')", [PARKER])),
      e => e.code === '42501', 'nobody signed in writes the outbox')
    assert.deepEqual((await rows("select policyname, permissive, cmd from pg_policies where schemaname = 'public' and tablename = 'fh_outbox' order by 1"))
      .map(p => `${p.policyname}:${p.permissive}:${p.cmd}`), ['fh_outbox_office_roles:RESTRICTIVE:ALL', 'fh_outbox_read:PERMISSIVE:SELECT'])
  })

  await test('takeover stops agents', async () => {
    const lead = await submit({ name: 'Taken Over', phone: '615-555-0950' })
    const client = lead.client_id
    const other = await submit({ name: 'Still Running', phone: '615-555-0951' })
    const run = await workflowRun(client)
    const otherRun = await workflowRun(other.client_id)
    const nudge = await enqueue(client, { kind: 'workflow', run, immediate: false, body: 'Just checking in' })
    const proposed = await agentRun(client, 'proposed')
    const pending = await agentRun(client, 'pending')
    const sent = await agentRun(client, 'auto_executed')
    const otherProposed = await agentRun(other.client_id, 'proposed')
    await db.query("insert into public.fh_outbox(org_id, kind, payload, client_id, agent_run_id) values ($1, 'agent', $2, $3, $4)",
      [PARKER, JSON.stringify({ agent_run_id: pending }), client, pending])
    const agentText = await enqueue(client, { kind: 'agent', agentRunId: sent, immediate: false, body: 'What kind of project?' })
    const otherText = await enqueue(other.client_id, { kind: 'agent', agentRunId: otherProposed, immediate: false, body: 'Still going' })
    await takeoverInternal(PARKER, client, 'owner_text')
    const runRow = await one('select status, ended_reason from public.fh_workflow_runs where id = $1', [run])
    assert.deepEqual(runRow, { status: 'cancelled', ended_reason: 'owner_handling' })
    assert.equal((await one('select status from public.fh_workflow_runs where id = $1', [otherRun])).status, 'waiting')
    const statuses = async ids => (await rows('select id, status from public.fh_agent_runs where id = any($1::uuid[])', [ids])).map(r => [r.id, r.status]).sort()
    assert.deepEqual(await statuses([proposed, pending, sent, otherProposed]),
      [[proposed, 'rejected'], [pending, 'rejected'], [sent, 'auto_executed'], [otherProposed, 'proposed']].sort())
    assert.equal((await one('select status from public.fh_outbox where agent_run_id = $1', [pending])).status, 'canceled')
    for (const m of [nudge, agentText]) {
      assert.equal((await message(m)).status, 'canceled')
      assert.equal((await outboxFor(m)).status, 'canceled')
    }
    assert.notEqual((await message(otherText)).status, 'canceled')
    assert.ok((await tagsOf(client)).includes('owner_handling'))
    assert.equal((await one("select source from public.fh_client_tags where client_id = $1 and tag = 'owner_handling'", [client])).source, 'owner:owner_text')
    assert.ok(!(await tagsOf(other.client_id)).includes('owner_handling'))
    await takeoverInternal(PARKER, client, 'owner_text')
    assert.equal((await rows("select 1 from public.fh_client_tags where tag = 'owner_handling'")).length, 1, 'a second takeover changes nothing')
  })


  await test('takeover from the app is for owners and managers only', async () => {
    const { client_id: client } = await submit({ name: 'App Takeover', phone: '615-555-0952' })
    const otherClient = await addClient({ org: OTHER, phone: '+16155550954' })
    await addMember(PARKER, id(3), 'crew')
    const refused = e => e.code === '42501' && e.message === 'not allowed'
    await assert.rejects(asUser(id(3), () => takeover(PARKER, client)), refused, 'a crew member')
    await assert.rejects(asUser(id(5), () => takeover(PARKER, client)), refused, "another company's owner")
    await assert.rejects(asUser(OWNER, () => takeover(OTHER, client)), refused, 'a company the caller does not run')
    await assert.rejects(asUser(OWNER, () => takeover(PARKER, otherClient)), refused, "another company's client, same answer")
    await assert.rejects(asUser(id(2), () => takeover(PARKER, id(999))), refused, 'no such client, same answer')
    for (const role of ['anon', 'service_role']) {
      await db.exec(`set role ${role}`)
      try {
        await assert.rejects(takeover(PARKER, client), e => e.code === '42501', role)
      } finally {
        await db.exec('reset role')
      }
    }
    assert.deepEqual(await tagsOf(client), ['website_lead'])
    await asUser(id(2), () => takeover(PARKER, client))
    assert.ok((await tagsOf(client)).includes('owner_handling'), 'a manager')
    assert.equal((await one("select source from public.fh_client_tags where client_id = $1 and tag = 'owner_handling'", [client])).source, 'owner:app_button')
    const second = await submit({ name: 'Owner Takeover', phone: '615-555-0953' })
    await asUser(OWNER, () => takeover(PARKER, second.client_id, 'app_button'))
    assert.ok((await tagsOf(second.client_id)).includes('owner_handling'), 'the owner')
    // The internal takeover is the service role's path (a reply of 1) and refuses signed in people.
    const third = await submit({ name: 'Owner Reply', phone: '615-555-0955' })
    await assert.rejects(asUser(OWNER, () => takeoverInternal(PARKER, third.client_id)), e => e.code === '42501')
    await db.exec('set role service_role')
    try {
      await takeoverInternal(PARKER, third.client_id, 'owner_text')
      await assert.rejects(takeoverInternal(PARKER, otherClient), e => e.code === '42501', "another company's client")
    } finally {
      await db.exec('reset role')
    }
    assert.equal((await one("select source from public.fh_client_tags where client_id = $1 and tag = 'owner_handling'", [third.client_id])).source, 'owner:owner_text')
  })

  await test('manual message pauses', async () => {
    const lead = await submit({ name: 'Manual Text', phone: '615-555-0960' })
    const run = await workflowRun(lead.client_id)
    const proposed = await agentRun(lead.client_id, 'proposed')
    const sent = (await asUser(OWNER, () => one("select public.fh_send_message($1, 'sms', 'This is the owner. I will call you today.') as id", [lead.client_id]))).id
    assert.ok((await tagsOf(lead.client_id)).includes('owner_handling'))
    assert.equal((await one("select source from public.fh_client_tags where client_id = $1 and tag = 'owner_handling'", [lead.client_id])).source, 'owner:manual_message')
    assert.equal((await one('select status from public.fh_workflow_runs where id = $1', [run])).status, 'cancelled')
    assert.equal((await one('select status from public.fh_agent_runs where id = $1', [proposed])).status, 'rejected')
    assert.equal((await message(sent)).status, 'queued', "the owner's own text still goes")
    assert.equal((await outboxFor(sent)).status, 'queued')
    // A crew member cannot take over from the app, but a text they send still goes and still pauses the agents.
    await addMember(PARKER, id(3), 'crew')
    const crewLead = await submit({ name: 'Crew Text', phone: '615-555-0961' })
    const crewSent = (await asUser(id(3), () => one("select public.fh_send_message($1, 'sms', 'On our way.') as id", [crewLead.client_id]))).id
    assert.equal((await message(crewSent)).status, 'queued')
    assert.ok((await tagsOf(crewLead.client_id)).includes('owner_handling'))
    // No pause for: a client with no open lead, agent and workflow texts, calls, notes and inbound texts.
    const closed = await submit({ name: 'Closed Lead', phone: '615-555-0962' })
    await db.query("update public.fh_leads set status = 'lost' where client_id = $1", [closed.client_id])
    await enqueue(closed.client_id, { kind: 'user' })
    const open = await submit({ name: 'Open Lead', phone: '615-555-0963' })
    await enqueue(open.client_id, { kind: 'agent' })
    await enqueue(open.client_id, { kind: 'workflow' })
    await enqueue(open.client_id, { kind: 'user', channel: 'call' })
    await asUser(OWNER, () => db.query("select public.fh_send_message($1, 'note', 'Called, no answer')", [open.client_id]))
    await inbound(open.client_id)
    assert.ok(!(await tagsOf(closed.client_id)).includes('owner_handling'))
    assert.ok(!(await tagsOf(open.client_id)).includes('owner_handling'))
  })

  await test('opt out outlives the client', async () => {
    const first = await addClient({ name: 'Stop Texting', phone: '+16155550970' })
    await db.query("select public.fh_consent_set($1, $2, 'sms', 'opted_out', 'keyword:STOP')", [PARKER, first])
    assert.deepEqual((await rows('select org_id, phone_e164, restarted_at from public.fh_opt_out_phones')),
      [{ org_id: PARKER, phone_e164: '+16155550970', restarted_at: null }])
    await db.query('delete from public.fh_clients where id = $1', [first])
    const again = await addClient({ name: 'Stop Texting', phone: '615-555-0970' })
    assert.equal(await holdOf(await enqueue(again)), 'opted_out', 'a new client with the same phone is still opted out')
    // A ticked consent box on a form does not lift it.
    await submit({ name: 'Stop Texting', phone: '615-555-0970', sms_consent: 'yes' })
    assert.equal(await holdOf(await enqueue(again)), 'opted_out')
    // Nor can anyone in the app.
    await asUser(OWNER, () => db.query("select public.fh_consent_set($1, $2, 'sms', 'opted_in', 'keyword:START')", [PARKER, again]))
    assert.equal(await holdOf(await enqueue(again)), 'opted_out')
    // Another company may still text the same phone.
    const elsewhere = await addClient({ org: OTHER, phone: '+16155550970' })
    assert.equal(await holdOf(await enqueue(elsewhere, { org: OTHER })), null)
    // The person texting START lifts it; texting STOP again puts it back.
    await db.query("select public.fh_consent_set($1, $2, 'sms', 'opted_in', 'keyword:START')", [PARKER, again])
    assert.equal(await holdOf(await enqueue(again)), null)
    await db.query("select public.fh_consent_set($1, $2, 'sms', 'opted_out', 'keyword:STOP')", [PARKER, again])
    assert.equal(await holdOf(await enqueue(again)), 'opted_out')
    assert.equal((await rows('select 1 from public.fh_opt_out_phones')).length, 1)
  })


  await test('a failed takeover is visible and leaves nothing half done', async () => {
    await setAlertPhone()
    // Agent work waiting on two leads: a workflow with a text, a pending agent run with its job, and a draft.
    async function agentWork(clientId) {
      const run = await workflowRun(clientId)
      const nudge = await enqueue(clientId, { kind: 'workflow', run, immediate: false, body: 'Just checking in' })
      const pending = await agentRun(clientId, 'pending')
      const proposed = await agentRun(clientId, 'proposed')
      const job = (await one("insert into public.fh_outbox(org_id, kind, payload, client_id, agent_run_id) values ($1, 'agent', $2, $3, $4) returning id",
        [PARKER, JSON.stringify({ agent_run_id: pending }), clientId, pending])).id
      return { run, nudge, pending, proposed, job }
    }
    const lead = await submit({ name: 'Broken Takeover', phone: '615-555-0965' })
    const work = await agentWork(lead.client_id)
    const served = await submit({ name: 'Server Text', phone: '615-555-0966' })
    await agentWork(served.client_id)
    // Forces the last step of the takeover to fail: an agent job cannot be canceled.
    await db.exec("alter table public.fh_outbox add constraint fh_check_no_takeover check (not (status = 'canceled' and kind = 'agent')) not valid")
    try {
      const sent = (await asUser(OWNER, () => one("select public.fh_send_message($1, 'sms', 'On my way.') as id", [lead.client_id]))).id
      assert.equal((await message(sent)).status, 'queued', 'the text still goes')
      // Every earlier step is rolled back.
      assert.ok(!(await tagsOf(lead.client_id)).includes('owner_handling'), 'no tag')
      assert.equal((await one('select status from public.fh_workflow_runs where id = $1', [work.run])).status, 'waiting', 'the workflow still runs')
      assert.notEqual((await message(work.nudge)).status, 'canceled', 'its text still waits')
      assert.deepEqual((await rows('select status from public.fh_agent_runs where id = any($1::uuid[]) order by status', [[work.pending, work.proposed]])).map(r => r.status),
        ['pending', 'proposed'], 'the agent runs are untouched')
      assert.equal((await box(work.job)).status, 'queued')
      // And the owner is told three ways.
      const events = await rows("select * from public.fh_events where type = 'takeover.failed'")
      assert.equal(events.length, 1)
      assert.deepEqual([events[0].client_id, events[0].payload.message_id, events[0].payload.source], [lead.client_id, sent, 'manual_message'])
      assert.match(events[0].payload.error, /fh_check_no_takeover/)
      const notices = await rows("select user_id, link, title from public.fh_notifications where kind = 'escalation' order by user_id")
      assert.deepEqual(notices.map(n => n.user_id), [OWNER, id(2)].sort(), 'owners and managers are told in the app')
      assert.ok(notices.every(n => n.link === `/inbox?client=${lead.client_id}` && n.title === 'Agents may still be running for this lead'))
      let texts = await toOwner()
      assert.equal(texts.length, 1, 'and the owner gets a text even though the notice was written in a signed in session')
      assert.equal(texts[0].payload.alert_kind, 'escalation')
      assert.ok(texts[0].payload.body.startsWith('Agents may still be running for this lead.'))
      assert.ok(!/[-–—]/.test(texts[0].payload.body.split('\n')[0]))
      // On the server path the notice texts once, not twice.
      await enqueue(served.client_id, { kind: 'user', body: 'Sent by a server path' })
      texts = (await toOwner()).filter(t => t.payload.body.includes(`client=${served.client_id}`))
      assert.equal(texts.length, 1)
      // When the event cannot be written, the notice and the text still go.
      const third = await submit({ name: 'No Event Either', phone: '615-555-0967' })
      await agentWork(third.client_id)
      await db.exec("alter table public.fh_events add constraint fh_check_no_failed_event check (type <> 'takeover.failed') not valid")
      try {
        await asUser(OWNER, () => db.query("select public.fh_send_message($1, 'sms', 'Calling you now.')", [third.client_id]))
      } finally {
        await db.exec('alter table public.fh_events drop constraint fh_check_no_failed_event')
      }
      assert.equal(await count("select 1 from public.fh_events where type = 'takeover.failed' and client_id = $1", [third.client_id]), 0)
      assert.equal(await count("select 1 from public.fh_notifications where kind = 'escalation' and link = $1", [`/inbox?client=${third.client_id}`]), 2)
      assert.equal((await toOwner()).filter(t => t.payload.body.includes(`client=${third.client_id}`)).length, 1)
    } finally {
      await db.exec('alter table public.fh_outbox drop constraint fh_check_no_takeover')
    }
  })

  await test('no active default number: nothing is queued', async () => {
    await setAlertPhone()
    await db.query("update public.fh_phone_numbers set status = 'disabled' where org_id = $1", [PARKER])
    assert.equal(await ownerAlert('new_lead', 'New lead: No Number Yet.', '/leads/none'), null)
    await db.query("insert into public.fh_phone_numbers(org_id, e164, sms_status, is_default) values ($1, '+16155550198', 'pending', true)", [PARKER])
    assert.equal(await ownerAlert('new_lead', 'New lead: Pending Number.', '/leads/pending'), null, 'a number still waiting on carrier approval')
    await db.query("insert into public.fh_phone_numbers(org_id, e164, sms_status, is_default) values ($1, '+16155550196', 'approved', false)", [PARKER])
    assert.equal(await ownerAlert('new_lead', 'New lead: Not Default.', '/leads/nodefault'), null, 'only the default number sends alerts')
    assert.equal(await count('select 1 from public.fh_outbox'), 0)
    assert.equal(await count('select 1 from public.fh_owner_alerts'), 0)
    await db.query("update public.fh_phone_numbers set sms_status = 'approved' where e164 = '+16155550198'")
    const sent = await box(await ownerAlert('new_lead', 'New lead: Approved Now.', '/leads/approved'))
    assert.equal(sent.payload.from, '+16155550198')
  })

  await test('alert goes from the default number at any hour outside quiet hours', async () => {
    await setAlertPhone(PARKER, '(629) 401-9356')
    await db.query("insert into public.fh_phone_numbers(org_id, e164, sms_status, is_default, created_at) values ($1, '+16155550197', 'approved', false, now() - interval '1 day')", [PARKER])
    // The customer send window is closed and there are no quiet hours.
    await db.query(`update public.fh_org_settings set send_window_start = '00:00', send_window_end = '00:00',
      owner_alert_quiet_start = '00:00', owner_alert_quiet_end = '00:00' where org_id = $1`, [PARKER])
    const lead = await submit({ name: 'Default Number', phone: '615-555-0980' })
    assert.equal(await holdOf(await enqueue(lead.client_id, { immediate: false })), 'quiet_hours', 'control: a customer text waits')
    const link = `/leads/${lead.lead_id}`
    const sent = await ownerAlert('new_lead', 'New lead: Default Number.', link, { client: lead.client_id })
    const number = (await one("select id from public.fh_phone_numbers where e164 = '+16155550199' and org_id = $1", [PARKER])).id
    const row = await box(sent)
    assert.deepEqual([row.kind, row.status, row.hold_reason, row.message_id, row.client_id, row.phone_number_id, row.org_id],
      ['sms', 'queued', null, null, null, number, PARKER])
    const { due_at: dueAt, ...payload } = row.payload
    assert.deepEqual(payload, { to: JESSE, from: '+16155550199', body: `New lead: Default Number.\nhttps://fieldhorse.app${link}`,
      owner_alert: true, alert_kind: 'new_lead' })
    assert.equal(new Date(dueAt).getTime(), new Date(row.next_attempt_at).getTime())
    assert.ok(new Date(row.next_attempt_at) <= new Date())
    const alert = await one('select * from public.fh_owner_alerts where outbox_id = $1', [sent])
    assert.deepEqual([alert.org_id, alert.client_id, alert.kind, alert.link], [PARKER, lead.client_id, 'new_lead', link])
    assert.equal(await count('select 1 from public.fh_messages where to_address = $1', [JESSE]), 0)
    // Nothing for a company with no alert phone or with the engine off.
    assert.equal(await ownerAlert('new_lead', 'New lead', '/leads/x', { org: OTHER }), null)
    await db.query('update public.fh_org_settings set engine_enabled = false where org_id = $1', [PARKER])
    assert.equal(await ownerAlert('new_lead', 'New lead: Engine Off.', '/leads/off'), null)
    await db.query('update public.fh_org_settings set engine_enabled = true where org_id = $1', [PARKER])
    // Another company's client is refused.
    const otherClient = await addClient({ org: OTHER, phone: '+16155550981' })
    await assert.rejects(ownerAlert('new_lead', 'x', '/leads/y', { client: otherClient }), e => e.code === '42501')
    // An alert phone that texted STOP is never texted.
    await db.query('insert into public.fh_opt_out_phones(org_id, phone_e164) values ($1, $2)', [PARKER, JESSE])
    assert.equal(await ownerAlert('new_lead', 'New lead: After Stop.', '/leads/stop'), null)
    assert.equal((await toOwner()).length, 1)
    assert.equal((await toOwner(OTHER)).length, 0)
  })

  await test('client context shows the known party', async () => {
    const r = await submit({ name: 'Carol Jones', phone: '615-555-0990' })
    const c = await ctx(r.client_id)
    assert.equal(c.client.known_party, 'client')
    await db.query("insert into public.fh_subs(user_id, org_id, name, phone) values ($1, $2, 'Sub And Client', '615-555-0991')", [OWNER, PARKER])
    const sub = await addClient({ name: 'Sub And Client', phone: '+16155550991' })
    assert.equal((await ctx(sub)).client.known_party, 'sub')
    const stranger = await addClient({ name: 'Stranger', phone: '+16155550992' })
    const s = await ctx(stranger)
    assert.ok(Object.hasOwn(s.client, 'known_party'))
    assert.equal(s.client.known_party, null)
    for (const key of ['id', 'name', 'first_name', 'phone', 'tags', 'consent', 'conversation']) assert.ok(Object.hasOwn(s.client, key), key)
    assert.equal(c.lead.id, r.lead_id, 'the rest of the context is unchanged')
    assert.equal(c.greeting, 'Hi Carol')
  })

  await twoSessionTest('two alerts for one lead at the same moment send one text', async (a, b) => {
    await setAlertPhone()
    await a.query('begin')
    const sql = "select public.fh_owner_alert($1, null, 'new_lead', 'New lead: Race.', '/leads/race') as id"
    assert.ok((await a.query(sql, [PARKER])).rows[0].id)
    const pid = (await b.query('select pg_backend_pid() as pid')).rows[0].pid
    const second = settle(b.query(sql, [PARKER]))
    assert.ok(await waitsForLock(pid), 'the second alert waits')
    await a.query('commit')
    const { result, error } = await second
    if (error) throw error
    assert.equal(result.rows[0].id, null)
    assert.equal((await toOwner()).length, 1)
  })


  await test('owner alert functions run for the service role; takeover from the app for signed in people', async () => {
    const grants = await rows(`select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon,
        has_function_privilege('authenticated', p.oid, 'execute') as auth, has_function_privilege('service_role', p.oid, 'execute') as service,
        array_to_string(p.proconfig, ',') as config
      from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public'
       and p.proname in ('fh_known_party','fh_owner_alert','fh_owner_alert_quiet_until','fh_notifications_owner_alert','fh_owner_takeover',
                         'fh_owner_takeover_internal','fh_messages_owner_takeover','fh_client_ctx','fh_consent_set','fh_message_hold') order by 1`)
    assert.deepEqual(grants.map(g => `${g.proname}:${g.anon}:${g.auth}:${g.service}`), [
      'fh_client_ctx:false:false:true', 'fh_consent_set:false:true:true', 'fh_known_party:false:false:true', 'fh_message_hold:false:false:true',
      'fh_messages_owner_takeover:false:false:true', 'fh_notifications_owner_alert:false:false:true', 'fh_owner_alert:false:false:true',
      'fh_owner_alert_quiet_until:false:false:true', 'fh_owner_takeover:false:true:false', 'fh_owner_takeover_internal:false:false:true'])
    for (const g of grants) assert.match(g.config, /search_path=pg_catalog, public/, `${g.proname} sets its search path`)
    const tables = await rows(`select c.relname, c.relrowsecurity as rls,
        has_table_privilege('anon', c.oid, 'select') as anon, has_table_privilege('authenticated', c.oid, 'select') as auth,
        has_table_privilege('service_role', c.oid, 'select') as svc_read, has_table_privilege('service_role', c.oid, 'insert') as svc_add,
        has_table_privilege('service_role', c.oid, 'DELETE') as svc_remove
      from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relname in ('fh_owner_alerts','fh_opt_out_phones') order by 1`)
    assert.deepEqual(tables.map(t => `${t.relname}:${t.rls}:${t.anon}:${t.auth}:${t.svc_read}:${t.svc_add}:${t.svc_remove}`), [
      'fh_opt_out_phones:true:false:false:true:true:false', 'fh_owner_alerts:true:false:false:true:true:false'])
    const cols = await rows(`select table_name || '.' || column_name as col, data_type, column_default, is_nullable from information_schema.columns
      where table_schema = 'public' and ((table_name = 'fh_org_settings' and column_name like 'owner_alert%')
        or (table_name = 'fh_messages' and column_name in ('conversation_id', 'client_id'))
        or (table_name = 'fh_owner_alerts')) order by 1`)
    assert.deepEqual(cols.map(c => `${c.col}:${c.is_nullable}`), [
      'fh_messages.client_id:NO', 'fh_messages.conversation_id:NO',
      'fh_org_settings.owner_alert_phone:YES', 'fh_org_settings.owner_alert_quiet_end:NO', 'fh_org_settings.owner_alert_quiet_start:NO',
      'fh_owner_alerts.client_id:YES', 'fh_owner_alerts.created_at:NO', 'fh_owner_alerts.id:NO', 'fh_owner_alerts.kind:NO',
      'fh_owner_alerts.link:YES', 'fh_owner_alerts.org_id:NO', 'fh_owner_alerts.outbox_id:YES'])
    assert.deepEqual(cols.filter(c => c.col.includes('quiet')).map(c => c.column_default),
      ["'07:00:00'::time without time zone", "'21:00:00'::time without time zone"])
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

  await test('the owner alerts migration names no removing statement and applies twice', async () => {
    assert.ok(alerts, `${ALERTS} exists`)
    // voice_drop is a channel name in the live fh_message_hold body (also in 20261101014840, applied without a prompt).
    assert.ok(!/drop|delet|truncat/i.test(alerts.replaceAll('voice_drop', '')), 'no removing word anywhere, not even in a comment')
    assert.ok(!/alter\s+table\s+(public\.)?fh_messages\b/i.test(alerts), 'fh_messages keeps its shape')
    await db.exec(alerts)
    assert.equal(await count("select 1 from pg_policies where schemaname = 'public' and tablename = 'fh_outbox' and policyname = 'fh_outbox_office_roles'"), 1,
      'the outbox policy is not made twice')
    await setAlertPhone()
    assert.ok(await ownerAlert('new_lead', 'New lead: Second Apply.', '/leads/again'))
    const r = await submit({ name: 'Second Apply', phone: '615-555-0252' })
    assert.equal((await ctx(r.client_id)).client.known_party, 'client')
  })

  // ------------------------------------------------- office line fixes (092000)
  const resolveLocked = async (phone, { org = PARKER, email = null, source = 'inbound_sms', session = db } = {}) =>
    (await session.query('select client_id, is_new from public.fh_resolve_client_locked($1, $2, $3, null, null, $4)', [org, phone, email, source])).rows[0]

  await test('the locked client lookup finds or makes a client just like fh_resolve_client', async () => {
    const made = await resolveLocked('(615) 555-0461')
    assert.equal(made.is_new, true)
    const client = await one('select * from public.fh_clients where id = $1', [made.client_id])
    assert.deepEqual([client.org_id, client.phone, client.name, client.source], [PARKER, '+16155550461', '+16155550461', 'inbound_sms'])
    const again = await resolveLocked('615.555.0461', { source: 'inbound_call' })
    assert.deepEqual(again, { client_id: made.client_id, is_new: false })
    // Another company with the same phone gets its own client.
    const other = await resolveLocked('+16155550461', { org: OTHER })
    assert.notEqual(other.client_id, made.client_id)
    assert.equal(await count('select 1 from public.fh_clients'), 2)
  })

  await test('the locked client lookup runs for the service role only, with the security of fh_resolve_client', async () => {
    const procs = await rows(`select p.proname, p.prosecdef, array_to_string(p.proconfig, ',') as config,
        pg_get_function_arguments(p.oid) as args, pg_get_function_result(p.oid) as result,
        has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as auth,
        has_function_privilege('service_role', p.oid, 'execute') as service, has_function_privilege('public', p.oid, 'execute') as everyone
      from pg_proc p join pg_namespace s on s.oid = p.pronamespace
     where s.nspname = 'public' and p.proname in ('fh_resolve_client', 'fh_resolve_client_locked') order by 1`)
    assert.equal(procs.length, 2, 'fh_resolve_client_locked exists')
    const [plain, locked] = procs
    assert.equal(locked.args, plain.args, 'same parameters')
    assert.equal(locked.result, plain.result, 'same return type')
    assert.equal(locked.prosecdef, plain.prosecdef, 'same security definer setting')
    assert.equal(locked.config, plain.config, 'same search path')
    assert.deepEqual([locked.anon, locked.auth, locked.service, locked.everyone], [false, false, true, false])
    await db.exec('set role service_role')
    try {
      assert.equal((await resolveLocked('+16155550462')).is_new, true)
    } finally {
      await db.exec('reset role')
    }
    await addMember(PARKER, id(6), 'owner')
    await assert.rejects(asUser(id(6), () => resolveLocked('+16155550463')), /permission denied/)
  })

  await test('fh_phone_numbers gains voice_closing, up to 300 characters', async () => {
    const col = await one(`select data_type, is_nullable from information_schema.columns
      where table_schema = 'public' and table_name = 'fh_phone_numbers' and column_name = 'voice_closing'`)
    assert.deepEqual(col, { data_type: 'text', is_nullable: 'YES' })
    const closing = 'Thanks. We got your message and will text you right back.'
    await db.query("update public.fh_phone_numbers set voice_closing = $1 where org_id = $2", [closing, PARKER])
    assert.equal((await one('select voice_closing from public.fh_phone_numbers where org_id = $1', [PARKER])).voice_closing, closing)
    await db.query("update public.fh_phone_numbers set voice_closing = $1 where org_id = $2", ['x'.repeat(300), PARKER])
    await assert.rejects(db.query("update public.fh_phone_numbers set voice_closing = $1 where org_id = $2", ['x'.repeat(301), PARKER]), /check/)
  })

  await test('the office line fixes migration names no removing statement and applies twice', async () => {
    assert.ok(fixes, `${FIXES} exists`)
    assert.ok(!/drop|delet|truncat/i.test(fixes), 'no removing word anywhere, not even in a comment')
    await db.exec(fixes)
    assert.equal(await count(`select 1 from pg_constraint where conrelid = 'public.fh_phone_numbers'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) like '%voice_closing%'`), 1, 'one length check, not two')
    assert.equal((await resolveLocked('+16155550464')).is_new, true)
  })

  await twoSessionTest('two office line lookups for one new phone at the same moment give one client', async (a, b) => {
    await a.query('begin')
    const first = await resolveLocked('+16155550471', { session: a })
    assert.equal(first.is_new, true)
    const pid = (await b.query('select pg_backend_pid() as pid')).rows[0].pid
    const second = settle(resolveLocked('615-555-0471', { session: b, source: 'inbound_call' }))
    assert.ok(await waitsForLock(pid), 'the second lookup waits for the first')
    await a.query('commit')
    const { result, error } = await second
    if (error) throw error
    assert.deepEqual(result, { client_id: first.client_id, is_new: false })
    assert.equal(await count("select 1 from public.fh_clients where phone = '+16155550471'"), 1)
  })

  // ------------------------------------------------------------------ Task 5
  const ALL_DAY = Object.fromEntries(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map(d => [d, [['00:00', '23:59']]]))
  async function bookingType(key, mode, { org = PARKER, minutes = 15 } = {}) {
    return (await one(`insert into public.fh_booking_types(org_id, key, name, duration_min, slot_interval_min, buffer_after_min, min_notice_hours,
        max_days_ahead, max_per_day, availability, location_mode)
      values ($1, $2, $3, $4, $4, 0, 1, 7, 50, $5::jsonb, $6) returning id`, [org, key, `Synthetic ${key}`, minutes, JSON.stringify(ALL_DAY), mode])).id
  }
  async function appointment(client, type, { org = PARKER, startsIn = '-1 minute', status = 'booked', minutes = 15 } = {}) {
    return (await one(`insert into public.fh_appointments(org_id, booking_type_id, client_id, start_at, end_at, status, source)
      values ($1, $2, $3, now() + $4::interval, now() + $4::interval + make_interval(mins => $5), $6, 'agent') returning id`,
    [org, type, client, startsIn, minutes, status])).id
  }
  /** A client with an open lead and a phone call booked to start a minute ago. */
  async function bookedCall({ org = PARKER, name = 'Mary Smith', phone = '+16155550600', startsIn = '-1 minute' } = {}) {
    const client = await addClient({ org, name, phone })
    const lead = (await one("insert into public.fh_leads(org_id, user_id, client_id, title, source) values ($1, $2, $3, 'Deck repair', 'website') returning id",
      [org, org === PARKER ? OWNER : id(5), client])).id
    const type = (await one("select id from public.fh_booking_types where org_id = $1 and key = 'phone_call'", [org]))?.id ?? await bookingType('phone_call', 'phone', { org })
    return { client, lead, type, appointment: await appointment(client, type, { org, startsIn }) }
  }
  const automationTick = async () => (await one('select public.fh_automation_tick() as t')).t
  const callRows = (org = PARKER) => rows("select * from public.fh_outbox where org_id = $1 and kind = 'call' order by created_at, id", [org])
  const appt = apptId => one('select * from public.fh_appointments where id = $1', [apptId])
  const escalations = (org = PARKER) => rows("select * from public.fh_notifications where org_id = $1 and kind = 'escalation' order by created_at, user_id", [org])
  const callOutcome = async (apptId, outcome, session = db) => (await session.query('select public.fh_call_outcome($1, $2) as r', [apptId, outcome])).rows[0].r
  async function leadQualifier(org = PARKER) {
    return (await one("select id from public.fh_agents where org_id = $1 and key = 'lead_qualifier'", [org]))?.id
      ?? (await one("insert into public.fh_agents(org_id, key, name) values ($1, 'lead_qualifier', 'Lead qualifier') returning id", [org])).id
  }
  const DASH = /[-‐-―−]/
  /** Owner alert phone set and quiet hours away from now, so a booked call due now can ring at any hour the checks run. */
  const ready = async (org = PARKER, phone = JESSE) => { await setAlertPhone(org, phone); await quietAwayFromNow(org) }
  const callFor = apptId => one("select * from public.fh_outbox where kind = 'call' and payload->>'appointment_id' = $1", [apptId])
  /** Moves a booked call and its queued call row back in time together, as if the clock ran on. */
  async function slide(apptId, interval) {
    await db.query('update public.fh_appointments set start_at = start_at - $2::interval, end_at = end_at - $2::interval where id = $1', [apptId, interval])
    await db.query(`update public.fh_outbox set payload = jsonb_set(payload, '{expires_at}', to_jsonb((payload->>'expires_at')::timestamptz - $2::interval))
       where kind = 'call' and payload->>'appointment_id' = $1`, [apptId, interval])
  }
  /** The escalation notices about one customer, by name in the title. */
  const escalationsFor = async name => (await escalations()).filter(n => n.title.includes(name))

  await test('due call dispatches once', async () => {
    await ready()
    const { client, appointment: a } = await bookedCall()
    const first = await automationTick()
    assert.equal(first.calls, 1, 'the tick reports the call it queued')
    assert.equal((await automationTick()).calls, 0)
    const [call, ...more] = await callRows()
    assert.equal(more.length, 0, 'one call, not two')
    assert.equal(call.payload.owner_to, JESSE)
    assert.equal(call.payload.to, '+16155550600')
    assert.equal(call.payload.from, '+16155550199', 'from the default number')
    assert.equal(call.payload.appointment_id, a)
    assert.ok(await one(`select 1 from public.fh_outbox o join public.fh_appointments ap on ap.id = $2
      where o.id = $1 and (o.payload->>'expires_at')::timestamptz = ap.start_at + interval '10 minutes'`, [call.id, a]),
    'the call row expires 10 minutes after the booked time, so a late worker never rings')
    assert.equal(call.status, 'queued')
    assert.equal(call.client_id, client)
    const number = (await one('select id from public.fh_phone_numbers where org_id = $1 and is_default', [PARKER])).id
    assert.equal(call.phone_number_id, number)
    assert.ok(call.message_id, 'the call row points at its message')
    const msg = await message(call.message_id)
    assert.deepEqual([msg.channel, msg.direction, msg.client_id], ['call', 'outbound', client], 'the outbound call message placeCall loads')
    const row = await appt(a)
    assert.ok(row.bridged_at, 'bridged_at is set')
    assert.equal(row.bridge_skipped, null)
    assert.equal((await escalations()).length, 0)
  })

  await test('the call message is the one the worker and twilio-voice read', async () => {
    await ready()
    const { client, appointment: a } = await bookedCall()
    await automationTick()
    const [call] = await callRows()
    const msg = await message(call.message_id)
    // automation-worker loadMessage: same org and client as the outbox row, not already sent or canceled.
    assert.equal(msg.org_id, call.org_id)
    assert.equal(msg.client_id, call.client_id)
    assert.equal(msg.status, 'queued')
    // twilio-voice: connect sets answered only while call_status is empty; a bounce finds an outbound call
    // from our own number with no call_status; bridge dials to_address with from_address as caller id.
    assert.deepEqual([msg.channel, msg.direction, msg.call_status], ['call', 'outbound', null])
    assert.equal(msg.from_address, '+16155550199')
    assert.equal(msg.to_address, '+16155550600')
    assert.equal(msg.phone_number_id, call.phone_number_id)
    assert.ok(msg.conversation_id)
    assert.equal(msg.sent_by_kind, 'system')
    // The whisper the owner hears before pressing 1.
    assert.equal(msg.body, 'Booked call with Mary Smith. Press 1 to connect.')
    assert.ok(!DASH.test(msg.body))
    // bridgeMissed looks the appointment up by the message.
    const box = await one("select payload from public.fh_outbox where org_id = $1 and message_id = $2 and kind = 'call'", [PARKER, msg.id])
    assert.equal(box.payload.appointment_id, a)
    assert.equal(client, msg.client_id)
  })

  await test('an expired call row is canceled with a reason and escalated once; nothing rings late', async () => {
    await ready()
    const queued = await bookedCall({ name: 'Queued Late', phone: '+16155550701' })
    const retrying = await bookedCall({ name: 'Retry Late', phone: '+16155550702' })
    const deferred = await bookedCall({ name: 'Deferred Late', phone: '+16155550703' })
    const held = await bookedCall({ name: 'Held Late', phone: '+16155550704' })
    const working = await bookedCall({ name: 'Working Late', phone: '+16155550705' })
    const fresh = await bookedCall({ name: 'Still Fresh', phone: '+16155550706' })
    assert.equal((await automationTick()).calls, 6)
    // fh_outbox_complete puts a failed try back to queued with a backoff; the worker's defer keeps it queued and holds the message.
    await db.query("update public.fh_outbox set attempts = 1, last_error = 'twilio 500', next_attempt_at = now() + interval '4 minutes' where id = $1",
      [(await callFor(retrying.appointment)).id])
    const def = await callFor(deferred.appointment)
    await db.query("update public.fh_outbox set next_attempt_at = now() + interval '30 minutes', last_error = 'Twilio not configured' where id = $1", [def.id])
    await db.query("update public.fh_messages set status = 'held', hold_reason = 'provider_not_configured' where id = $1", [def.message_id])
    await db.query("update public.fh_outbox set status = 'held', hold_reason = 'synthetic' where id = $1", [(await callFor(held.appointment)).id])
    // A worker is dialing this one right now: it is the worker's to finish.
    await db.query("update public.fh_outbox set status = 'processing', locked_at = now(), locked_by = 'synthetic' where id = $1", [(await callFor(working.appointment)).id])
    for (const c of [queued, retrying, deferred, held, working]) await slide(c.appointment, '11 minutes')
    await automationTick()
    for (const c of [queued, retrying, deferred, held]) {
      const row = await callFor(c.appointment)
      assert.deepEqual([row.status, row.last_error], ['canceled', 'booked call expired'], 'canceled, not removed')
      assert.equal((await message(row.message_id)).status, 'canceled')
      assert.ok((await appt(c.appointment)).bridged_at, 'still handled, so it is never dialed again')
    }
    assert.equal((await callFor(working.appointment)).status, 'processing')
    assert.equal((await callFor(fresh.appointment)).status, 'queued')
    for (const name of ['Queued Late', 'Retry Late', 'Deferred Late', 'Held Late']) {
      const notes = await escalationsFor(name)
      assert.deepEqual(notes.map(n => n.user_id).sort(), [OWNER, id(2)].sort(), `${name}: one notice, to the owner and the manager`)
      assert.match(notes[0].body, /10 minutes/)
      assert.ok(notes[0].link.startsWith('/leads/'))
      for (const n of notes) assert.ok(!DASH.test(`${n.title} ${n.body}`) && !/stop|jesse/i.test(`${n.title} ${n.body}`))
    }
    assert.equal((await escalationsFor('Working Late')).length + (await escalationsFor('Still Fresh')).length, 0)
    await automationTick()
    assert.equal((await escalations()).length, 8, 'the next tick escalates nothing again')
    // The worker claims only the call still inside its time.
    assert.deepEqual((await rows("select payload->>'appointment_id' as a from public.fh_outbox_claim('synthetic', 25) where kind = 'call'")).map(r => r.a), [fresh.appointment])
  })

  await test('an expired call row is canceled even after the engine was turned off', async () => {
    await ready()
    const { appointment: a } = await bookedCall()
    await automationTick()
    await db.query('update public.fh_org_settings set engine_enabled = false where org_id = $1', [PARKER])
    await slide(a, '11 minutes')
    await automationTick()
    assert.equal((await callFor(a)).status, 'canceled', 'turning the engine back on later can never ring it')
    assert.equal((await escalationsFor('Mary Smith')).length, 2)
  })

  await test('a call whose appointment was cancelled after dispatch never rings', async () => {
    await ready()
    const { appointment: a } = await bookedCall()
    await automationTick()
    const call = await callFor(a)
    await db.query("update public.fh_appointments set status = 'cancelled' where id = $1", [a])
    await automationTick()
    assert.deepEqual([(await box(call.id)).status, (await box(call.id)).last_error], ['canceled', 'appointment no longer booked'])
    assert.equal((await message(call.message_id)).status, 'canceled')
    assert.equal(await count("select 1 from public.fh_outbox_claim('synthetic', 25) where kind = 'call'"), 0, 'the worker has nothing to dial')
    assert.equal((await escalations()).length, 0, 'a cancelled call needs no notice')
  })

  await test('a call whose appointment moved is canceled and rings at the new time instead', async () => {
    await ready()
    const { appointment: a } = await bookedCall()
    await automationTick()
    const first = await callFor(a)
    await db.query("update public.fh_appointments set start_at = start_at + interval '30 minutes', end_at = end_at + interval '30 minutes' where id = $1", [a])
    assert.equal((await automationTick()).calls, 0)
    assert.deepEqual([(await box(first.id)).status, (await box(first.id)).last_error], ['canceled', 'appointment moved'])
    assert.deepEqual([(await appt(a)).bridged_at, (await appt(a)).bridge_skipped], [null, null], 'waits for the new time')
    await db.query("update public.fh_appointments set start_at = now() - interval '1 minute', end_at = now() + interval '14 minutes' where id = $1", [a])
    assert.equal((await automationTick()).calls, 1)
    assert.deepEqual((await callRows()).map(c => c.status), ['canceled', 'queued'])
    assert.equal((await escalations()).length, 0)
  })

  await test('visit appointments never dispatch', async () => {
    await ready()
    const client = await addClient({ phone: '+16155550601' })
    const visit = await bookingType('free_estimate', 'at_client_address', { minutes: 60 })
    const a = await appointment(client, visit)
    await automationTick()
    assert.equal((await callRows()).length, 0)
    assert.equal((await appt(a)).bridged_at, null)
  })

  await test('a call up to 10 minutes late still rings; later than that escalates as too_late and never rings', async () => {
    await ready()
    const type = await bookingType('phone_call', 'phone')
    const mk = async (name, phone, startsIn, status = 'booked') => appointment(await addClient({ name, phone }), type, { startsIn, status })
    // A tick that missed the first minutes (worker down, a slow tick) still rings a call 3 minutes late.
    const late = await mk('Three Late', '+16155550611', '-3 minutes')
    const tooLate = await mk('Eleven Late', '+16155550616', '-11 minutes')
    const yesterday = await mk('Two Days', '+16155550617', '-2 days')
    const early = await mk('Not Yet', '+16155550612', '1 minute')
    const cancelled = await mk('Was Cancelled', '+16155550613', '-1 minute', 'cancelled')
    const done = await mk('Was Done', '+16155550614', '-1 minute', 'completed')
    const confirmed = await mk('Was Confirmed', '+16155550615', '-30 seconds', 'confirmed')
    assert.equal((await automationTick()).calls, 2)
    const sent = await callRows()
    assert.deepEqual(sent.map(c => c.payload.appointment_id).sort(), [late, confirmed].sort(), 'a 3 minute late call and a confirmed call ring')
    const skipped = await appt(tooLate)
    assert.ok(skipped.bridged_at)
    assert.equal(skipped.bridge_skipped, 'too_late')
    const notes = await escalationsFor('Eleven Late')
    assert.equal(notes.length, 2, 'one notice, to the owner and the manager')
    assert.match(notes[0].body, /10 minutes/)
    assert.ok(!DASH.test(`${notes[0].title} ${notes[0].body}`))
    assert.equal((await escalations()).length, 2, 'nothing else escalates')
    for (const a of [yesterday, early, cancelled, done]) assert.equal((await appt(a)).bridged_at, null, 'outside the day, not due, or not booked')
    await automationTick()
    assert.equal((await escalations()).length, 2, 'too_late escalates once')
    assert.equal((await callRows()).length, 2)
  })

  await test('missing owner alert phone dispatches nothing and raises one escalation', async () => {
    const { client, lead, appointment: a } = await bookedCall()
    await automationTick()
    await automationTick()
    assert.equal((await callRows()).length, 0)
    const row = await appt(a)
    assert.ok(row.bridged_at, 'marked, so it is not tried every minute')
    assert.equal(row.bridge_skipped, 'no_owner_phone')
    const notes = await escalations()
    // fh_notify_org writes one row per owner or manager: the owner and the manager each get it once.
    assert.deepEqual(notes.map(n => n.user_id).sort(), [OWNER, id(2)].sort())
    assert.equal(new Set(notes.map(n => n.title)).size, 1)
    assert.equal(notes[0].link, `/leads/${lead}`)
    assert.match(notes[0].title, /Mary Smith/)
    assert.match(notes[0].body, /owner alert phone/)
    for (const n of notes) assert.ok(!DASH.test(`${n.title} ${n.body}`), 'no dash in the notice')
    assert.equal(client, (await one('select client_id from public.fh_appointments where id = $1', [a])).client_id)
  })

  await test('no default number or no client phone: no dial, one escalation each, and the owner is texted when he can be', async () => {
    await ready()
    await quietAwayFromNow()
    const noPhone = await bookedCall({ phone: null, name: 'No Phone' })
    await automationTick()
    assert.equal((await appt(noPhone.appointment)).bridge_skipped, 'no_client_phone')
    assert.equal((await callRows()).length, 0)
    assert.equal((await toOwner()).length, 1, 'the escalation also texts the owner')
    await db.query('update public.fh_phone_numbers set is_default = false where org_id = $1', [PARKER])
    const noNumber = await bookedCall({ phone: '+16155550621', name: 'No Number' })
    await automationTick()
    assert.equal((await appt(noNumber.appointment)).bridge_skipped, 'no_default_number')
    assert.equal((await callRows()).length, 0)
    assert.equal((await escalations()).length, 4, 'two notices, each to the owner and the manager')
  })

  await test('a customer who opted out of calls or whose phone is ours is not dialed', async () => {
    await ready()
    const out = await bookedCall({ phone: '+16155550631', name: 'Opted Out' })
    await db.query("insert into public.fh_consent(client_id, org_id, calls_status) values ($1, $2, 'opted_out')", [out.client, PARKER])
    const dnd = await bookedCall({ phone: '+16155550632', name: 'Do Not Disturb' })
    await db.query("insert into public.fh_consent(client_id, org_id, dnd_all) values ($1, $2, true)", [dnd.client, PARKER])
    const owner = await bookedCall({ phone: '629-401-9356', name: 'Owner Test' })
    await automationTick()
    assert.equal((await callRows()).length, 0)
    assert.deepEqual([(await appt(out.appointment)).bridge_skipped, (await appt(dnd.appointment)).bridge_skipped, (await appt(owner.appointment)).bridge_skipped],
      ['client_opted_out', 'client_dnd', 'client_phone_is_company'])
  })

  /** Owner quiet hours from `from` to `to` (intervals from now) on the company's clock, to the minute. */
  const quietBetween = (from, to, org = PARKER) => db.query(`update public.fh_org_settings
       set owner_alert_quiet_start = date_trunc('minute', (now() at time zone timezone) + $2::interval)::time,
           owner_alert_quiet_end = date_trunc('minute', (now() at time zone timezone) + $3::interval)::time
     where org_id = $1`, [org, from, to])

  await test('quiet hours: a booked call is never dialed at night, and the owner hears about it once', async () => {
    await setAlertPhone()
    await quietBetween('-1 hour', '1 hour')
    const { appointment: a } = await bookedCall({ name: 'Night Call', phone: '+16155550721' })
    assert.equal((await automationTick()).calls, 0)
    await automationTick()
    assert.equal((await callRows()).length, 0)
    assert.equal((await appt(a)).bridge_skipped, 'quiet_hours')
    const notes = await escalationsFor('Night Call')
    assert.equal(notes.length, 2, 'one notice, to the owner and the manager')
    assert.match(notes[0].body, /quiet hours/)
    // Booked inside quiet hours that just ended: still not dialed.
    await quietBetween('-2 hours', '-3 minutes')
    const ended = await bookedCall({ name: 'Ended Quiet', phone: '+16155550722', startsIn: '-5 minutes' })
    await automationTick()
    assert.equal((await appt(ended.appointment)).bridge_skipped, 'quiet_hours', 'the booked time was in quiet hours')
    // Booked just before quiet hours began, reached after they began: not dialed either.
    await quietBetween('-2 minutes', '1 hour')
    const began = await bookedCall({ name: 'Began Quiet', phone: '+16155550723', startsIn: '-5 minutes' })
    await automationTick()
    assert.equal((await appt(began.appointment)).bridge_skipped, 'quiet_hours', 'it is quiet hours now')
    assert.equal((await callRows()).length, 0)
  })

  await test('a client who opted out of texts is not dialed; the owner decides', async () => {
    await ready()
    const stopped = await bookedCall({ name: 'Texted Out', phone: '+16155550731' })
    await db.query("select public.fh_consent_set($1, $2, 'sms', 'opted_out', 'keyword:STOP')", [PARKER, stopped.client])
    // Opted out under an earlier record for the same phone: the phone list still holds it.
    const byPhone = await bookedCall({ name: 'Phone Listed', phone: '+16155550732' })
    await db.query("insert into public.fh_opt_out_phones(org_id, phone_e164) values ($1, '+16155550732')", [PARKER])
    // Texted START since: rings.
    const restarted = await bookedCall({ name: 'Came Back', phone: '+16155550733' })
    await db.query("insert into public.fh_opt_out_phones(org_id, phone_e164, restarted_at) values ($1, '+16155550733', now())", [PARKER])
    assert.equal((await automationTick()).calls, 1)
    await automationTick()
    assert.deepEqual((await callRows()).map(c => c.payload.appointment_id), [restarted.appointment])
    for (const [c, name] of [[stopped, 'Texted Out'], [byPhone, 'Phone Listed']]) {
      assert.equal((await appt(c.appointment)).bridge_skipped, 'client_opted_out_texts')
      const notes = await escalationsFor(name)
      assert.equal(notes.length, 2, `${name}: one notice, to the owner and the manager`)
      assert.match(notes[0].body, /opted out of texts/)
      assert.match(notes[0].body, /You decide/)
      // An owner alert that says stop invites a reply that opts 629 out of every alert.
      for (const n of notes) assert.ok(!/stop/i.test(`${n.title} ${n.body}`) && !DASH.test(`${n.title} ${n.body}`))
    }
    assert.equal((await escalationsFor('Came Back')).length, 0)
  })

  await test('a client the owner took over still gets the booked call', async () => {
    await ready()
    const { client } = await bookedCall()
    await takeoverInternal(PARKER, client)
    await automationTick()
    assert.equal((await callRows()).length, 1)
  })

  await test('engine off: nothing dispatched and nothing marked', async () => {
    await ready()
    const { appointment: a } = await bookedCall()
    await db.query('update public.fh_org_settings set engine_enabled = false where org_id = $1', [PARKER])
    await db.query('select public.fh_dispatch_due_calls()')
    assert.equal((await callRows()).length, 0)
    assert.equal((await appt(a)).bridged_at, null)
    assert.equal((await escalations()).length, 0)
  })

  await test('another company dispatches with its own settings', async () => {
    await ready()
    await ready(OTHER, '+16155550699')
    await bookedCall()
    const other = await bookedCall({ org: OTHER, phone: '+16155550600' })
    await automationTick()
    const [parker] = await callRows()
    const [theirs] = await callRows(OTHER)
    assert.equal(parker.payload.owner_to, JESSE)
    assert.equal(theirs.payload.owner_to, '+16155550699')
    assert.equal(theirs.client_id, other.client)
    assert.equal((await message(theirs.message_id)).org_id, OTHER)
  })

  await test('one failing call does not stop the others or the tick', async () => {
    await ready()
    await db.exec(`create function public.test_fail_call() returns trigger language plpgsql as $$
      begin if new.channel = 'call' and new.body like '%Broken%' then raise exception 'synthetic failure'; end if; return new; end $$;
      create trigger test_fail_call before insert on public.fh_messages for each row execute function public.test_fail_call();`)
    try {
      const broken = await bookedCall({ name: 'Broken Phone', phone: '+16155550641' })
      const fine = await bookedCall({ name: 'Fine Phone', phone: '+16155550642' })
      const t = await automationTick()
      assert.equal(t.calls, 1)
      assert.deepEqual((await callRows()).map(c => c.payload.appointment_id), [fine.appointment])
      assert.equal((await appt(broken.appointment)).bridge_skipped, 'error')
      assert.equal(await count('select 1 from public.fh_messages where client_id = $1', [broken.client]), 0, 'nothing half made')
      assert.equal((await escalations()).length, 2)
    } finally {
      await db.exec('drop trigger test_fail_call on public.fh_messages; drop function public.test_fail_call()')
    }
  })

  await test('every reason a booked call does not ring escalates exactly once', async () => {
    const covered = new Map()
    const expectOnce = async (name, reason, apptId) => {
      if (apptId) assert.equal((await appt(apptId)).bridge_skipped, reason, name)
      const notes = await escalationsFor(name)
      assert.deepEqual(notes.map(n => n.user_id).sort(), [OWNER, id(2)].sort(), `${name}: one notice, to the owner and the manager`)
      assert.equal(new Set(notes.map(n => `${n.title}|${n.body}|${n.link}`)).size, 1)
      for (const n of notes) assert.ok(!DASH.test(`${n.title} ${n.body}`) && !/stop|jesse/i.test(`${n.title} ${n.body}`), `${name}: copy rules`)
      covered.set(reason, name)
    }
    await ready()
    await db.exec(`create function public.test_fail_call() returns trigger language plpgsql as $$
      begin if new.channel = 'call' and new.body like '%Reason Broken%' then raise exception 'synthetic failure'; end if; return new; end $$;
      create trigger test_fail_call before insert on public.fh_messages for each row execute function public.test_fail_call();`)
    try {
      const late = await bookedCall({ name: 'Reason Late', phone: '+16155550741', startsIn: '-11 minutes' })
      const noPhone = await bookedCall({ name: 'Reason Nophone', phone: null })
      const company = await bookedCall({ name: 'Reason Company', phone: JESSE })
      const noCalls = await bookedCall({ name: 'Reason Nocalls', phone: '+16155550742' })
      await db.query("insert into public.fh_consent(client_id, org_id, calls_status) values ($1, $2, 'opted_out')", [noCalls.client, PARKER])
      const dnd = await bookedCall({ name: 'Reason Dnd', phone: '+16155550743' })
      await db.query('insert into public.fh_consent(client_id, org_id, dnd_all) values ($1, $2, true)', [dnd.client, PARKER])
      const noTexts = await bookedCall({ name: 'Reason Notexts', phone: '+16155550744' })
      await db.query("insert into public.fh_consent(client_id, org_id, sms_status) values ($1, $2, 'opted_out')", [noTexts.client, PARKER])
      const broken = await bookedCall({ name: 'Reason Broken', phone: '+16155550745' })
      const expiring = await bookedCall({ name: 'Reason Expired', phone: '+16155550746' })
      await automationTick()
      await slide(expiring.appointment, '11 minutes')
      await automationTick()
      await automationTick()
      await expectOnce('Reason Late', 'too_late', late.appointment)
      await expectOnce('Reason Nophone', 'no_client_phone', noPhone.appointment)
      await expectOnce('Reason Company', 'client_phone_is_company', company.appointment)
      await expectOnce('Reason Nocalls', 'client_opted_out', noCalls.appointment)
      await expectOnce('Reason Dnd', 'client_dnd', dnd.appointment)
      await expectOnce('Reason Notexts', 'client_opted_out_texts', noTexts.appointment)
      await expectOnce('Reason Broken', 'error', broken.appointment)
      await expectOnce('Reason Expired', 'call_expired', null)
    } finally {
      await db.exec('drop trigger test_fail_call on public.fh_messages; drop function public.test_fail_call()')
    }
    await quietBetween('-1 hour', '1 hour')
    const quiet = await bookedCall({ name: 'Reason Quiet', phone: '+16155550747' })
    await automationTick()
    await automationTick()
    await expectOnce('Reason Quiet', 'quiet_hours', quiet.appointment)
    await quietAwayFromNow()
    await db.query('update public.fh_phone_numbers set is_default = false where org_id = $1', [PARKER])
    const noNumber = await bookedCall({ name: 'Reason Nonumber', phone: '+16155550748' })
    await automationTick()
    await automationTick()
    await expectOnce('Reason Nonumber', 'no_default_number', noNumber.appointment)
    await db.query('update public.fh_org_settings set owner_alert_phone = null where org_id = $1', [PARKER])
    const noOwner = await bookedCall({ name: 'Reason Noowner', phone: '+16155550749' })
    await automationTick()
    await automationTick()
    await expectOnce('Reason Noowner', 'no_owner_phone', noOwner.appointment)
    assert.equal((await escalations()).length, 2 * covered.size, 'nothing else escalates')
    // Every reason the notice knows is covered above.
    const known = [...bodyOf(calls, 'fh_booked_call_escalate').matchAll(/when '([a-z_]+)' then '/g)].map(m => m[1]).sort()
    assert.deepEqual([...covered.keys()].sort(), known)
  })

  await test('a booked call that cannot be marked handled is retried, not escalated every minute', async () => {
    await ready()
    await db.exec(`create function public.test_fail_mark() returns trigger language plpgsql as $$
      begin
        if new.bridged_at is not null and old.bridged_at is null
           and exists (select 1 from public.fh_clients c where c.id = new.client_id and c.name = 'Cannot Mark') then
          raise exception 'synthetic mark failure';
        end if;
        return new;
      end $$;
      create trigger test_fail_mark before update on public.fh_appointments for each row execute function public.test_fail_mark();`)
    let stuck
    try {
      stuck = await bookedCall({ name: 'Cannot Mark', phone: '+16155550751' })
      const fine = await bookedCall({ name: 'Marks Fine', phone: '+16155550752' })
      assert.equal((await automationTick()).calls, 1, 'one appointment failing never stops the others')
      assert.deepEqual((await callRows()).map(c => c.payload.appointment_id), [fine.appointment])
      await automationTick()
      assert.equal((await appt(stuck.appointment)).bridged_at, null, 'not marked, so the next tick tries again')
      assert.equal(await count('select 1 from public.fh_messages where client_id = $1', [stuck.client]), 0, 'nothing half made')
      assert.equal((await escalations()).length, 0, 'no notice for a call that will still be tried')
    } finally {
      await db.exec('drop trigger test_fail_mark on public.fh_appointments; drop function public.test_fail_mark()')
    }
    assert.equal((await automationTick()).calls, 1, 'once it can be marked, it rings')
    assert.ok((await appt(stuck.appointment)).bridged_at)
  })

  await test('outcome book_visit starts an auto agent run', async () => {
    await leadQualifier()
    const { client, appointment: a } = await bookedCall({ startsIn: '-20 minutes' })
    const r = await asUser(OWNER, () => callOutcome(a, 'book_visit'))
    assert.ok(r.agent_run_id)
    assert.equal(r.quote_path, undefined)
    const run = await one('select * from public.fh_agent_runs where id = $1', [r.agent_run_id])
    assert.deepEqual([run.mode, run.status, run.client_id, run.org_id], ['auto', 'pending', client, PARKER])
    assert.match(run.input.instructions, /Free Estimate Visit/)
    assert.equal(run.input.appointment_id, a)
    assert.equal(run.input.call_outcome, 'book_visit')
    assert.equal(await count("select 1 from public.fh_outbox where kind = 'agent' and agent_run_id = $1", [run.id]), 1, 'queued for the worker')
    const row = await appt(a)
    assert.equal(row.call_outcome, 'book_visit')
    assert.ok(row.outcome_at)
  })

  await test('outcome not_fit starts a draft run; a crew member is refused with 42501', async () => {
    await leadQualifier()
    const { appointment: a } = await bookedCall()
    await addMember(PARKER, id(3), 'crew')
    await assert.rejects(asUser(id(3), () => callOutcome(a, 'not_fit')), e => e.code === '42501')
    await assert.rejects(callOutcome(a, 'not_fit'), e => e.code === '42501', 'no signed in person')
    assert.equal((await appt(a)).call_outcome, null)
    const r = await asUser(id(2), () => callOutcome(a, 'not_fit'))
    const run = await one('select * from public.fh_agent_runs where id = $1', [r.agent_run_id])
    assert.equal(run.mode, 'draft')
    assert.match(run.input.instructions, /polite/)
    // Each outcome's own run, read once each.
    const visit = await bookedCall({ name: 'Visit Next', phone: '+16155550811' })
    const runs = { not_fit: r.agent_run_id, book_visit: (await asUser(OWNER, () => callOutcome(visit.appointment, 'book_visit'))).agent_run_id }
    assert.notEqual(runs.book_visit, runs.not_fit)
    for (const [outcome, runId] of Object.entries(runs)) {
      const input = (await one('select input from public.fh_agent_runs where id = $1', [runId])).input
      assert.equal(input.call_outcome, outcome, `${outcome}: its own run`)
      assert.ok(!DASH.test(input.instructions) && !/jesse|general contractor|\$/i.test(input.instructions), `${outcome} instructions follow the copy rules`)
    }
  })

  await test('not_fit closes the client\'s open lead as lost; book_visit leaves it open', async () => {
    await leadQualifier()
    const { client, lead, appointment: a } = await bookedCall()
    const quoted = (await one("insert into public.fh_leads(org_id, user_id, client_id, title, source, status) values ($1, $2, $3, 'Fence', 'website', 'quoted') returning id",
      [PARKER, OWNER, client])).id
    const kept = await bookedCall({ name: 'Visit Wanted', phone: '+16155550812' })
    await asUser(OWNER, () => callOutcome(kept.appointment, 'book_visit'))
    assert.equal((await one('select status from public.fh_leads where id = $1', [kept.lead])).status, 'open')
    await asUser(OWNER, () => callOutcome(a, 'not_fit'))
    assert.equal((await one('select status from public.fh_leads where id = $1', [lead])).status, 'lost', 'agents stop treating them as a lead')
    assert.equal((await one('select status from public.fh_leads where id = $1', [quoted])).status, 'quoted', 'a quoted lead is left as it is')
  })

  await test('quote_no_visit hands the client to the owner: tagged owner_handling, agents stop', async () => {
    await leadQualifier()
    const { client, lead, appointment: a } = await bookedCall()
    const waiting = await agentRun(client, 'proposed')
    const r = await asUser(OWNER, () => callOutcome(a, 'quote_no_visit'))
    assert.equal(r.quote_path, `/quotes/new?lead=${lead}`)
    assert.ok((await tagsOf(client)).includes('owner_handling'))
    assert.equal((await one('select status from public.fh_agent_runs where id = $1', [waiting])).status, 'rejected', 'a waiting draft is turned down')
    assert.equal((await one('select status from public.fh_leads where id = $1', [lead])).status, 'open', 'the lead stays open for the quote')
    assert.equal(r.needs_owner, false)
  })

  await test('with the engine off or no active lead qualifier the outcome is recorded and the owner is told to act', async () => {
    const { appointment: off } = await bookedCall({ name: 'Engine Off', phone: '+16155550821' })
    await db.query("insert into public.fh_agents(org_id, key, name, status) values ($1, 'lead_qualifier', 'Lead qualifier', 'paused')", [PARKER])
    const paused = await asUser(OWNER, () => callOutcome(off, 'book_visit'))
    assert.deepEqual([paused.needs_owner, paused.agent_run_id, paused.outcome], [true, undefined, 'book_visit'], 'no active lead qualifier')
    assert.equal((await appt(off)).call_outcome, 'book_visit')
    assert.equal((await asUser(OWNER, () => callOutcome(off, 'book_visit'))).needs_owner, true, 'the same tap again says the same')
    await db.query("update public.fh_agents set status = 'active' where org_id = $1", [PARKER])
    await db.query('update public.fh_org_settings set engine_enabled = false where org_id = $1', [PARKER])
    const { lead, appointment: a } = await bookedCall({ name: 'Not Fit Off', phone: '+16155550822' })
    const r = await asUser(OWNER, () => callOutcome(a, 'not_fit'))
    assert.deepEqual([r.needs_owner, r.agent_run_id], [true, undefined], 'engine off')
    assert.equal((await appt(a)).call_outcome, 'not_fit')
    assert.equal((await one('select status from public.fh_leads where id = $1', [lead])).status, 'lost')
    assert.equal(await count('select 1 from public.fh_agent_runs'), 0, 'no run waits for a worker that will not come')
    assert.equal(await count("select 1 from public.fh_outbox where kind = 'agent'"), 0)
    // With both on, the run starts and the owner need not act.
    await db.query('update public.fh_org_settings set engine_enabled = true where org_id = $1', [PARKER])
    const on = await bookedCall({ name: 'All On', phone: '+16155550823' })
    const started = await asUser(OWNER, () => callOutcome(on.appointment, 'book_visit'))
    assert.deepEqual([started.needs_owner, typeof started.agent_run_id], [false, 'string'])
  })

  await test('outcome quote_no_visit returns the quote path and starts no agent', async () => {
    await leadQualifier()
    const { lead, appointment: a } = await bookedCall()
    const r = await asUser(OWNER, () => callOutcome(a, 'quote_no_visit'))
    assert.equal(r.quote_path, `/quotes/new?lead=${lead}`)
    assert.equal(r.agent_run_id, undefined)
    assert.equal(await count('select 1 from public.fh_agent_runs'), 0)
    assert.equal((await appt(a)).call_outcome, 'quote_no_visit')
    // Without an open lead the quote starts from the client.
    const solo = await addClient({ name: 'No Lead', phone: '+16155550651' })
    const b = await appointment(solo, (await one("select id from public.fh_booking_types where key = 'phone_call'")).id)
    assert.equal((await asUser(OWNER, () => callOutcome(b, 'quote_no_visit'))).quote_path, `/quotes/new?client=${solo}`)
  })

  await test('fh_call_outcome twice starts one run', async () => {
    await leadQualifier()
    const { appointment: a } = await bookedCall()
    const first = await asUser(OWNER, () => callOutcome(a, 'book_visit'))
    const again = await asUser(OWNER, () => callOutcome(a, 'book_visit'))
    assert.equal(again.agent_run_id, first.agent_run_id)
    assert.equal(again.already, true)
    assert.equal(await count('select 1 from public.fh_agent_runs'), 1)
    const at = (await appt(a)).outcome_at
    await assert.rejects(asUser(OWNER, () => callOutcome(a, 'not_fit')), /already/)
    assert.equal(await count('select 1 from public.fh_agent_runs'), 1)
    assert.deepEqual([(await appt(a)).call_outcome, (await appt(a)).outcome_at], ['book_visit', at])
  })

  await test('an appointment for another org cannot be touched', async () => {
    await leadQualifier()
    await leadQualifier(OTHER)
    const theirs = await bookedCall({ org: OTHER, phone: '+16155550661' })
    await assert.rejects(asUser(OWNER, () => callOutcome(theirs.appointment, 'book_visit')), e => e.code === '42501')
    await assert.rejects(asUser(OWNER, () => callOutcome(id(99), 'book_visit')), e => e.code === '42501', 'a made up id gets the same answer')
    assert.equal((await appt(theirs.appointment)).call_outcome, null)
    assert.equal(await count('select 1 from public.fh_agent_runs'), 0)
    // Their own owner can.
    assert.ok((await asUser(id(5), () => callOutcome(theirs.appointment, 'book_visit'))).agent_run_id)
  })

  await test('call outcome checks the outcome and the appointment', async () => {
    await leadQualifier()
    const { client, appointment: a } = await bookedCall()
    await assert.rejects(asUser(OWNER, () => callOutcome(a, 'maybe')), e => e.code === '22023')
    const visit = await appointment(client, await bookingType('free_estimate', 'at_client_address', { minutes: 60 }))
    await assert.rejects(asUser(OWNER, () => callOutcome(visit, 'book_visit')), e => e.code === '22023', 'only a booked call has an outcome')
    await db.query("update public.fh_appointments set status = 'cancelled' where id = $1", [a])
    await assert.rejects(asUser(OWNER, () => callOutcome(a, 'book_visit')), e => e.code === '22023', 'a cancelled call has none')
    await assert.rejects(db.query("update public.fh_appointments set call_outcome = 'other' where id = $1", [a]), /check/)
  })

  await test('book_visit for a client the owner took over starts a draft', async () => {
    await leadQualifier()
    const { client, appointment: a } = await bookedCall()
    await takeoverInternal(PARKER, client)
    const r = await asUser(OWNER, () => callOutcome(a, 'book_visit'))
    assert.equal((await one('select mode from public.fh_agent_runs where id = $1', [r.agent_run_id])).mode, 'draft')
  })

  // Tomorrow at 10:00 on the company's clock, a slot every test booking type offers.
  const tomorrowAt10 = async () => (await one("select (((now() at time zone 'America/Chicago')::date + 1) + time '10:00') at time zone 'America/Chicago' as s")).s
  async function proposedBooking(client, key, start, { body = 'You are all set. See you then.' } = {}) {
    const run = await agentRun(client, 'proposed')
    await db.query('update public.fh_agent_runs set proposal = $2::jsonb where id = $1',
      [run, JSON.stringify({ channel: 'sms', body, actions: [{ type: 'book', booking_type_key: key, start: typeof start === 'string' ? start : start.toISOString() }] })])
    return run
  }
  /** Tomorrow at a time on the company's clock. */
  const tomorrowAt = async time => (await one("select (((now() at time zone 'America/Chicago')::date + 1) + $1::time) at time zone 'America/Chicago' as s", [time])).s
  const approve = (run, session = db) => session.query('select public.fh_agent_run_approve($1) as m', [run]).then(r => r.rows[0].m)

  await test('approving a draft with a book action books it', async () => {
    await bookingType('free_estimate', 'at_client_address', { minutes: 60 })
    const client = await addClient({ name: 'Visit Person', phone: '+16155550671', email: 'visit@example.invalid' })
    await db.query("insert into public.fh_consent(client_id, org_id, email_status) values ($1, $2, 'opted_out')", [client, PARKER])
    await db.query("insert into public.fh_client_attribution(client_id, org_id, first_source, last_source) values ($1, $2, 'website', 'website')", [client, PARKER])
    const start = await tomorrowAt10()
    const run = await proposedBooking(client, 'free_estimate', start)
    const msg = await asUser(OWNER, () => approve(run))
    // fh_book_appointment touches attribution whatever it is given (null becomes booking_page), so an agent
    // booking says agent: last_source moves to agent and the first source stays.
    assert.deepEqual(Object.values(await one('select first_source, last_source from public.fh_client_attribution where client_id = $1', [client])),
      ['website', 'agent'])
    const booked = await rows(`select a.*, t.key from public.fh_appointments a join public.fh_booking_types t on t.id = a.booking_type_id
      where a.client_id = $1`, [client])
    assert.equal(booked.length, 1)
    assert.equal(booked[0].key, 'free_estimate')
    assert.equal(new Date(booked[0].start_at).getTime(), start.getTime())
    assert.equal(booked[0].status, 'booked')
    assert.equal(booked[0].source, 'agent')
    const done = await one('select * from public.fh_agent_runs where id = $1', [run])
    assert.equal(done.status, 'executed')
    assert.deepEqual(done.proposal.booked_appointment_ids, [booked[0].id])
    assert.equal((await message(msg)).status, 'queued')
    assert.equal((await one('select email_status from public.fh_consent where client_id = $1', [client])).email_status, 'opted_out',
      'booking for an agent never turns an email opt out back on')
    assert.equal(await count('select 1 from public.fh_clients'), 1, 'no second client')
  })

  await test('a booking already made is not made twice; a time no longer offered sends nothing', async () => {
    const type = await bookingType('phone_call', 'phone')
    const client = await addClient({ name: 'Call Person', phone: '+16155550681' })
    const start = await tomorrowAt10()
    await db.query(`insert into public.fh_appointments(org_id, booking_type_id, client_id, start_at, end_at, source)
      values ($1, $2, $3, $4, $4::timestamptz + interval '15 minutes', 'agent')`, [PARKER, type, client, start])
    const repeat = await proposedBooking(client, 'phone_call', start)
    await asUser(OWNER, () => approve(repeat))
    assert.equal(await count('select 1 from public.fh_appointments where client_id = $1', [client]), 1)
    const kept = await one('select status, proposal from public.fh_agent_runs where id = $1', [repeat])
    assert.equal(kept.status, 'executed')
    assert.deepEqual(kept.proposal.booked_appointment_ids, [(await one('select id from public.fh_appointments where client_id = $1', [client])).id])
    // The worker in auto mode (Task 6): it saves the run with the book action and approves as the service role,
    // so approve books it and queues the text in one transaction.
    const auto = await addClient({ name: 'Worker Person', phone: '+16155550683' })
    const workerStart = await tomorrowAt('10:30')
    const workerRun = await proposedBooking(auto, 'phone_call', workerStart, { body: 'You are set.' })
    const workerMsg = await approve(workerRun)
    const workerDone = await one('select status, proposal from public.fh_agent_runs where id = $1', [workerRun])
    assert.equal(workerDone.status, 'executed')
    const workerBooked = await rows('select id, start_at, status from public.fh_appointments where client_id = $1', [auto])
    assert.equal(workerBooked.length, 1, 'one appointment')
    assert.equal(new Date(workerBooked[0].start_at).getTime(), workerStart.getTime())
    assert.deepEqual(workerDone.proposal.booked_appointment_ids, [workerBooked[0].id])
    const texts = await rows("select id, status, channel from public.fh_messages where client_id = $1", [auto])
    assert.deepEqual(texts.map(t => [t.id, t.status, t.channel]), [[workerMsg, 'queued', 'sms']], 'one queued text')
    // Someone else holds the time now.
    const other = await addClient({ name: 'Other Person', phone: '+16155550682' })
    const run = await proposedBooking(other, 'phone_call', start, { body: 'Booked for 10.' })
    await assert.rejects(asUser(OWNER, () => approve(run)), /slot no longer available/)
    assert.equal((await one('select status from public.fh_agent_runs where id = $1', [run])).status, 'proposed')
    assert.equal(await count("select 1 from public.fh_messages where client_id = $1", [other]), 0, 'the text does not go without the booking')
    assert.equal(await count('select 1 from public.fh_appointments where client_id = $1', [other]), 0)
  })

  await test('a book action needs a known booking type, a time and a phone', async () => {
    await bookingType('jobber_visit', 'at_client_address')
    await bookingType('phone_call', 'phone')
    const client = await addClient({ name: 'Rules Person', phone: '+16155550691' })
    const start = await tomorrowAt10()
    const jobber = await proposedBooking(client, 'jobber_visit', start)
    await assert.rejects(asUser(OWNER, () => approve(jobber)), e => e.code === '22023')
    const bad = await agentRun(client, 'proposed')
    await db.query("update public.fh_agent_runs set proposal = $2::jsonb where id = $1",
      [bad, JSON.stringify({ actions: [{ type: 'book', booking_type_key: 'phone_call', start: 'next tuesday' }] })])
    await assert.rejects(asUser(OWNER, () => approve(bad)), e => e.code === '22023')
    const noPhone = await addClient({ name: 'Email Only', phone: null, email: 'only@example.invalid' })
    const emailOnly = await proposedBooking(noPhone, 'phone_call', start)
    await assert.rejects(asUser(OWNER, () => approve(emailOnly)), e => e.code === '22023')
    assert.equal(await count('select 1 from public.fh_appointments'), 0)
  })

  await test('one booking per type, client and time: the index refuses a second active one', async () => {
    const type = await bookingType('phone_call', 'phone')
    const client = await addClient({ name: 'Index Person', phone: '+16155550771' })
    const start = await tomorrowAt10()
    const add = status => db.query(`insert into public.fh_appointments(org_id, booking_type_id, client_id, start_at, end_at, status, source)
      values ($1, $2, $3, $4, $4::timestamptz + interval '15 minutes', $5, 'agent')`, [PARKER, type, client, start, status])
    await add('booked')
    await assert.rejects(add('confirmed'), e => e.code === '23505' && e.constraint === 'fh_appointments_one_active_booking_idx')
    await add('cancelled')
    await add('rescheduled')
    assert.equal(await count('select 1 from public.fh_appointments where client_id = $1', [client]), 3, 'a cancelled or moved one sits beside it')
    const idx = await one("select indexdef from pg_indexes where schemaname = 'public' and indexname = 'fh_appointments_one_active_booking_idx'")
    assert.match(idx.indexdef,
      /UNIQUE INDEX .* \(booking_type_id, client_id, start_at\) WHERE \(\(status = ANY \(ARRAY\['booked'::text, 'confirmed'::text\]\)\) AND \(source <> 'jobber'::text\)\)/)
    // Jobber mirrors its own visits (fh_jobber_upsert_appointment writes source jobber): two at one start for one client are its to keep.
    const visit = await bookingType('jobber_visit', 'at_client_address', { minutes: 60 })
    const jobber = () => db.query(`insert into public.fh_appointments(org_id, booking_type_id, client_id, start_at, end_at, status, source)
      values ($1, $2, $3, $4, $4::timestamptz + interval '1 hour', 'booked', 'jobber')`, [PARKER, visit, client, start])
    await jobber()
    await jobber()
    assert.equal(await count("select 1 from public.fh_appointments where client_id = $1 and source = 'jobber' and status = 'booked'", [client]), 2)
  })

  await test('a client with an upcoming booking of that type at another time is not booked again', async () => {
    const type = await bookingType('phone_call', 'phone')
    await bookingType('free_estimate', 'at_client_address', { minutes: 60 })
    const client = await addClient({ name: 'Has A Call', phone: '+16155550781' })
    const add = (who, start, status = 'booked') => db.query(`insert into public.fh_appointments(org_id, booking_type_id, client_id, start_at, end_at, status, source)
      values ($1, $2, $3, $4, $4::timestamptz + interval '15 minutes', $5, 'agent')`, [PARKER, type, who, start, status])
    await add(client, await tomorrowAt10(), 'confirmed')
    const second = await proposedBooking(client, 'phone_call', await tomorrowAt('11:00'))
    await assert.rejects(asUser(OWNER, () => approve(second)), e => /already has an upcoming phone_call/.test(e.message))
    await assert.rejects(approve(second), /already has an upcoming phone_call/, 'the worker is refused the same way')
    assert.equal((await one('select status from public.fh_agent_runs where id = $1', [second])).status, 'proposed', 'the draft stays for the owner')
    assert.equal(await count('select 1 from public.fh_messages where client_id = $1', [client]), 0)
    assert.equal(await count('select 1 from public.fh_appointments where client_id = $1', [client]), 1)
    // Another type is fine, signed in.
    const visit = await proposedBooking(client, 'free_estimate', await tomorrowAt('14:00'))
    assert.ok(await asUser(OWNER, () => approve(visit)))
    // A call from yesterday that was never closed out does not block a new one.
    const past = await addClient({ name: 'Old Call', phone: '+16155550782' })
    await db.query(`insert into public.fh_appointments(org_id, booking_type_id, client_id, start_at, end_at, source)
      values ($1, $2, $3, now() - interval '1 day', now() - interval '1 day' + interval '15 minutes', 'agent')`, [PARKER, type, past])
    assert.ok(await approve(await proposedBooking(past, 'phone_call', await tomorrowAt('11:30'))))
    assert.equal(await count('select 1 from public.fh_appointments where client_id = $1', [past]), 2)
  })

  await test('the server books only a time with an offset, and a visit only after a call the owner marked book visit', async () => {
    const call = await bookingType('phone_call', 'phone')
    await bookingType('free_estimate', 'at_client_address', { minutes: 60 })
    const client = await addClient({ name: 'Visit Rules', phone: '+16155550791' })
    const local = (await one("select to_char(((now() at time zone 'America/Chicago')::date + 1) + time '10:00', 'YYYY-MM-DD\"T\"HH24:MI:SS') as s")).s
    for (const start of [local, local.slice(0, 10)]) {
      const run = await proposedBooking(client, 'phone_call', start)
      await assert.rejects(approve(run), e => e.code === '22023' && /offset/.test(e.message), `${start} has no offset`)
      await assert.rejects(asUser(OWNER, () => approve(run)), e => e.code === '22023' && /offset/.test(e.message), 'nor for the owner')
    }
    assert.equal(await count('select 1 from public.fh_appointments'), 0)
    const visit = await proposedBooking(client, 'free_estimate', await tomorrowAt('13:00'))
    await assert.rejects(approve(visit), e => e.code === '42501' && /visit/.test(e.message), 'no call yet')
    const callAt = (status, outcome) => db.query(`insert into public.fh_appointments(org_id, booking_type_id, client_id, start_at, end_at, status, source, call_outcome)
      values ($1, $2, $3, now() - interval '2 hours', now() - interval '105 minutes', $4, 'agent', $5) returning id`, [PARKER, call, client, status, outcome])
    await callAt('completed', 'not_fit')
    await assert.rejects(approve(visit), e => e.code === '42501', 'the call was not a fit')
    await db.query("update public.fh_appointments set call_outcome = 'book_visit', status = 'cancelled' where client_id = $1", [client])
    await assert.rejects(approve(visit), e => e.code === '42501', 'that call was cancelled')
    assert.equal(await count('select 1 from public.fh_messages where client_id = $1', [client]), 0)
    await db.query("update public.fh_appointments set status = 'completed' where client_id = $1", [client])
    assert.ok(await approve(visit), 'after a call marked book visit the worker books the visit')
    assert.equal(await count(`select 1 from public.fh_appointments a join public.fh_booking_types t on t.id = a.booking_type_id
      where a.client_id = $1 and t.key = 'free_estimate'`, [client]), 1)
  })

  await test('the server cannot approve for a client the owner took over', async () => {
    const client = await addClient({ name: 'Taken Over', phone: '+16155550695' })
    const run = await agentRun(client, 'proposed')
    await db.query("update public.fh_agent_runs set proposal = '{\"channel\":\"sms\",\"body\":\"Hi there\"}'::jsonb where id = $1", [run])
    await db.query("select public.fh_tag_add($1, $2, 'owner_handling', 'test', null)", [PARKER, client])
    await assert.rejects(approve(run), e => e.code === '42501')
    await db.exec('set role service_role')
    try {
      await assert.rejects(approve(run), e => e.code === '42501')
    } finally {
      await db.exec('reset role')
    }
    assert.equal(await count('select 1 from public.fh_messages where client_id = $1', [client]), 0)
    assert.equal((await one('select status from public.fh_agent_runs where id = $1', [run])).status, 'proposed')
    // The owner, signed in, still can.
    assert.ok(await asUser(OWNER, () => approve(run)))
    // A client nobody took over: the worker's approval still works.
    const free = await addClient({ name: 'Not Taken', phone: '+16155550696' })
    const auto = await agentRun(free, 'proposed')
    await db.query("update public.fh_agent_runs set proposal = '{\"channel\":\"sms\",\"body\":\"Hi there\"}'::jsonb where id = $1", [auto])
    assert.ok(await approve(auto))
  })

  await test('only an owner, admin or manager can approve a draft; crew and foremen get 42501', async () => {
    await bookingType('phone_call', 'phone')
    const client = await addClient({ name: 'Approve Rules', phone: '+16155550761' })
    const run = await proposedBooking(client, 'phone_call', await tomorrowAt10())
    await addMember(PARKER, id(3), 'crew')
    await addMember(PARKER, id(4), 'foreman')
    for (const user of [id(3), id(4), id(5)]) {
      await assert.rejects(asUser(user, () => approve(run)), e => e.code === '42501' && /not allowed/.test(e.message), `${user} is refused`)
    }
    assert.equal((await one('select status from public.fh_agent_runs where id = $1', [run])).status, 'proposed')
    assert.equal(await count('select 1 from public.fh_appointments'), 0, 'nothing booked')
    assert.equal(await count('select 1 from public.fh_messages where client_id = $1', [client]), 0, 'nothing sent')
    await addMember(PARKER, id(6), 'admin')
    assert.ok(await asUser(id(6), () => approve(run)), 'an admin can')
  })

  await test('a job the worker skipped leaves its message as it was and says nothing was sent', async () => {
    await ready()
    const complete = (boxId, result) => db.query('select public.fh_outbox_complete($1, true, $2::jsonb)', [boxId, JSON.stringify(result)])
    const sentEvents = messageId => count("select 1 from public.fh_events where type = 'message.sent' and payload->>'message_id' = $1", [messageId])
    // Canceled after it was queued (a takeover): the worker finds it canceled and skips it.
    const canceled = await enqueue(await addClient({ name: 'Skip Canceled', phone: '+16155550831' }), { body: 'Hello one' })
    await db.query("update public.fh_messages set status = 'canceled' where id = $1", [canceled])
    await complete((await outboxFor(canceled)).id, { skipped: 'canceled' })
    // Already delivered (a retry after a lost response): it stays delivered.
    const delivered = await enqueue(await addClient({ name: 'Skip Delivered', phone: '+16155550832' }), { body: 'Hello two' })
    await db.query("update public.fh_messages set status = 'delivered' where id = $1", [delivered])
    await complete((await outboxFor(delivered)).id, { skipped: 'delivered' })
    // A booked call the worker found past expires_at: the status the result names, and one notice.
    const { appointment: a } = await bookedCall({ name: 'Worker Expired' })
    await automationTick()
    const call = await callFor(a)
    await complete(call.id, { skipped: 'booked call expired', status: 'canceled' })
    assert.deepEqual([(await message(canceled)).status, (await message(delivered)).status, (await message(call.message_id)).status],
      ['canceled', 'delivered', 'canceled'])
    for (const m of [canceled, delivered, call.message_id]) assert.equal(await sentEvents(m), 0, 'no message.sent for a skip')
    assert.equal((await box(call.id)).status, 'done', 'the job is finished')
    assert.equal((await escalationsFor('Worker Expired')).length, 2, 'one notice, to the owner and the manager')
    await automationTick()
    assert.equal((await escalationsFor('Worker Expired')).length, 2, 'once')
    // A real send still reads sent and says so once.
    const real = await enqueue(await addClient({ name: 'Really Sent', phone: '+16155550833' }), { body: 'Hello three' })
    await complete((await outboxFor(real)).id, { provider: 'twilio', provider_message_id: 'SM_SYNTHETIC', provider_status: 'queued', status: 'sent' })
    const sent = await message(real)
    assert.deepEqual([sent.status, sent.provider_message_id], ['sent', 'SM_SYNTHETIC'])
    assert.ok(sent.sent_at)
    assert.equal(await sentEvents(real), 1)
  })

  const failJob = (boxId, retryable, error = 'twilio 400: synthetic') =>
    db.query("select public.fh_outbox_complete($1, false, '{}'::jsonb, $2, $3)", [boxId, error, retryable])

  await test('a booked call that fails for good tells the owner once; a retry or a text does not', async () => {
    await ready()
    const { appointment: a } = await bookedCall({ name: 'Fails For Good' })
    const retry = await bookedCall({ name: 'Will Retry', phone: '+16155550841' })
    await automationTick()
    const call = await callFor(a)
    await failJob(call.id, false)
    assert.deepEqual([(await box(call.id)).status, (await message(call.message_id)).status], ['failed', 'failed'])
    const notes = await escalationsFor('Fails For Good')
    assert.equal(notes.length, 2, 'one notice, to the owner and the manager')
    assert.match(notes[0].body, /something went wrong placing the call/)
    assert.ok(notes[0].link.startsWith('/leads/'))
    // The same failure reported again (a lost reply) changes nothing and says nothing twice.
    await failJob(call.id, false)
    assert.equal((await escalationsFor('Fails For Good')).length, 2)
    // A failure that will be retried is not a notice.
    await failJob((await callFor(retry.appointment)).id, true)
    assert.equal((await callFor(retry.appointment)).status, 'queued')
    assert.equal((await escalationsFor('Will Retry')).length, 0)
    // A text that fails for good is not a booked call.
    const text = await enqueue(await addClient({ name: 'Text Fails', phone: '+16155550842' }), { body: 'Hello' })
    await failJob((await outboxFor(text)).id, false)
    assert.equal((await escalations()).length, 2)
  })

  await test('a failure reported after a row finished never requeues it', async () => {
    await ready()
    const { appointment: a } = await bookedCall({ name: 'Sent Then Lost' })
    const gone = await bookedCall({ name: 'Canceled Then Lost', phone: '+16155550851' })
    await automationTick()
    const call = await callFor(a)
    // The worker completed it, but the reply was lost, so it reports a failure for the same row.
    await db.query("select public.fh_outbox_complete($1, true, $2::jsonb)", [call.id, JSON.stringify({ provider: 'twilio', provider_message_id: 'CA_SYNTHETIC', status: 'sent' })])
    const before = await box(call.id)
    for (const retryable of [true, false]) await failJob(call.id, retryable)
    const after = await box(call.id)
    assert.deepEqual([after.status, after.attempts, String(after.next_attempt_at), after.last_error],
      ['done', before.attempts, String(before.next_attempt_at), before.last_error], 'still done, never queued again')
    assert.equal((await message(call.message_id)).status, 'sent')
    const canceled = await callFor(gone.appointment)
    await db.query("update public.fh_appointments set status = 'cancelled' where id = $1", [gone.appointment])
    await automationTick()
    for (const retryable of [true, false]) await failJob(canceled.id, retryable)
    assert.equal((await box(canceled.id)).status, 'canceled')
    assert.equal((await message(canceled.message_id)).status, 'canceled')
    assert.equal((await escalations()).length, 0, 'no notice for either')
  })

  await test('a booked call notice names the time even when the row has no expires_at', async () => {
    await ready()
    const { appointment: a } = await bookedCall({ name: 'No Expiry Skip', startsIn: '-3 minutes' })
    const failed = await bookedCall({ name: 'No Expiry Fail', phone: '+16155550861', startsIn: '-3 minutes' })
    await automationTick()
    // Rows made by hand, or by an older dispatch, carry no expires_at.
    await db.query("update public.fh_outbox set payload = payload - 'expires_at' where kind = 'call'")
    const when = async apptId => (await one("select to_char(start_at at time zone 'America/Chicago', 'FMHH12:MI AM') as t from public.fh_appointments where id = $1", [apptId])).t
    await db.query("select public.fh_outbox_complete($1, true, $2::jsonb)", [(await callFor(a)).id, JSON.stringify({ skipped: 'booked call expired', status: 'canceled' })])
    await failJob((await callFor(failed.appointment)).id, false)
    for (const [name, apptId] of [['No Expiry Skip', a], ['No Expiry Fail', failed.appointment]]) {
      const [n] = await escalationsFor(name)
      assert.ok(n?.body, `${name}: the notice has a body`)
      assert.ok(n.body.includes(`the ${await when(apptId)} call`), `${name}: it names the booked time from the appointment`)
    }
    // An appointment that cannot be found still gets a readable notice.
    const lost = await bookedCall({ name: 'No Appointment', phone: '+16155550862' })
    await automationTick()
    const row = await callFor(lost.appointment)
    await db.query("update public.fh_outbox set payload = (payload - 'expires_at') || jsonb_build_object('appointment_id', $2::text) where id = $1", [row.id, id(98)])
    await failJob(row.id, false)
    const [n] = await escalationsFor('No Appointment')
    assert.match(n.body, /^Fieldhorse did not ring you for a booked call because something went wrong placing the call\./)
  })

  await test('Task 5 functions: grants, search path and security', async () => {
    const procs = await rows(`select p.proname, p.prosecdef, array_to_string(p.proconfig, ',') as config,
        has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as auth,
        has_function_privilege('service_role', p.oid, 'execute') as service, has_function_privilege('public', p.oid, 'execute') as everyone
      from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public'
       and p.proname in ('fh_dispatch_due_calls', 'fh_booked_call_escalate', 'fh_call_outcome', 'fh_automation_tick', 'fh_agent_run_approve',
         'fh_outbox_complete') order by 1`)
    assert.deepEqual(procs.map(p => `${p.proname}:${p.prosecdef}:${p.anon}:${p.auth}:${p.service}:${p.everyone}`), [
      'fh_agent_run_approve:true:false:true:true:false', 'fh_automation_tick:true:false:false:true:false', 'fh_booked_call_escalate:false:false:false:true:false',
      'fh_call_outcome:true:false:true:false:false', 'fh_dispatch_due_calls:false:false:false:true:false', 'fh_outbox_complete:true:false:false:true:false'])
    for (const p of procs) assert.match(p.config, /search_path=pg_catalog, public/, `${p.proname} sets its search path`)
    const cols = await rows(`select column_name, data_type, is_nullable from information_schema.columns
      where table_schema = 'public' and table_name = 'fh_appointments' and column_name in ('bridged_at','bridge_skipped','call_outcome','outcome_at') order by 1`)
    assert.deepEqual(cols.map(c => `${c.column_name}:${c.data_type}:${c.is_nullable}`), [
      'bridge_skipped:text:YES', 'bridged_at:timestamp with time zone:YES', 'call_outcome:text:YES', 'outcome_at:timestamp with time zone:YES'])
  })

  await test('the tick changes only by the call dispatch', async () => {
    assert.ok(calls, `${CALLS} exists`)
    const live = bodyOf(await read(`${LIVE}/fh_automation_tick.sql`), 'fh_automation_tick')
    const want = live
      .replace('v_campaigns int; v_url text;', 'v_campaigns int; v_calls int := 0; v_url text;')
      .replace('  v_released := public.fh_outbox_release_holds();\n', `  v_released := public.fh_outbox_release_holds();
  -- Booked phone calls starting now ring the owner. A failure here never stops the rest of the tick.
  begin
    v_calls := public.fh_dispatch_due_calls();
  exception when others then
    raise warning 'fh_dispatch_due_calls: %', sqlerrm;
  end;
`)
      .replace("'campaigns', v_campaigns, 'at', now()", "'campaigns', v_campaigns, 'calls', v_calls, 'at', now()")
    assert.notEqual(want, live)
    assert.equal(bodyOf(calls, 'fh_automation_tick'), want)
    // fh_agent_run_approve keeps every line of its live body but the role check, which only names a stricter helper.
    const memberCheck = "  if auth.uid() is not null and not public.fh_is_org_member(ar.org_id) then raise exception 'not allowed'; end if;"
    const approveAll = bodyOf(await read(`${LIVE}/fh_agent_run_approve.sql`), 'fh_agent_run_approve').split('\n')
    assert.ok(approveAll.includes(memberCheck), 'the live body has the member check')
    const approveLive = approveAll.filter(l => !/^declare /.test(l) && !/final_body/.test(l) && l !== memberCheck)
    const approveNew = bodyOf(calls, 'fh_agent_run_approve')
    assert.ok(!approveNew.includes('fh_is_org_member'))
    assert.ok(approveNew.includes("  if auth.uid() is not null and not public.fh_is_org_manager(ar.org_id) then raise exception 'not allowed' using errcode = '42501'; end if;"))
    let at = 0
    for (const line of approveLive) {
      const found = approveNew.indexOf(line, at)
      assert.ok(found >= 0, `kept in order: ${line}`)
      at = found + line.length
    }
    // fh_outbox_complete keeps every line of its live body but the two that now tell a skip from a send.
    const completeLive = bodyOf(await read(`${LIVE}/fh_outbox_complete.sql`), 'fh_outbox_complete').split('\n')
    const changed = ['    if o.message_id is not null then', "      values (o.org_id, o.run_id, o.kind, 'info', jsonb_build_object('outbox_id', o.id, 'sent', true, 'result', coalesce(p_result,'{}'::jsonb)));"]
    for (const line of changed) assert.equal(completeLive.filter(l => l === line).length, 1, `the live body has: ${line}`)
    const completeNew = bodyOf(calls, 'fh_outbox_complete')
    assert.ok(completeNew, 'fh_outbox_complete is replaced')
    at = 0
    for (const line of completeLive.filter(l => !/^declare /.test(l) && !changed.includes(l))) {
      const found = completeNew.indexOf(line, at)
      assert.ok(found >= 0, `fh_outbox_complete kept in order: ${line}`)
      at = found + line.length
    }
  })

  await test('the call booking migration names no removing statement and applies twice', async () => {
    assert.ok(calls, `${CALLS} exists`)
    assert.ok(!/drop|delet|truncat/i.test(calls), 'no removing word anywhere, not even in a comment')
    await db.exec(calls)
    // The files after it run again too, so the checks after this one see what production will run.
    if (kinds) await db.exec(kinds)
    if (busy) await db.exec(busy)
    assert.equal(await count(`select 1 from pg_constraint where conrelid = 'public.fh_appointments'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) like '%call_outcome%'`), 1, 'one outcome check, not two')
    await ready()
    await bookedCall()
    assert.equal((await automationTick()).calls, 1)
  })

  await twoSessionTest('two ticks at the same moment dispatch a booked call once', async (a, b) => {
    await ready()
    await bookedCall()
    await a.query('begin')
    assert.equal((await a.query('select public.fh_automation_tick() as t')).rows[0].t.calls, 1)
    // The second tick skips the call the first one holds instead of waiting for it.
    const second = await b.query('select public.fh_automation_tick() as t')
    assert.equal(second.rows[0].t.calls, 0)
    await a.query('commit')
    assert.equal((await b.query('select public.fh_automation_tick() as t')).rows[0].t.calls, 0)
    assert.equal((await callRows()).length, 1)
  })

  await twoSessionTest('two outcome taps at the same moment start one run', async (a, b) => {
    await leadQualifier()
    const { appointment: apptId } = await bookedCall()
    for (const s of [a, b]) {
      await s.query("select set_config('request.jwt.claim.sub', $1, false)", [OWNER])
      await s.query('set role authenticated')
    }
    await a.query('begin')
    const first = await callOutcome(apptId, 'book_visit', a)
    const pid = (await b.query('select pg_backend_pid() as pid')).rows[0].pid
    const second = settle(callOutcome(apptId, 'book_visit', b))
    let waited = false
    for (let i = 0; i < 50 && !waited; i++) {
      waited = (await count("select 1 from pg_stat_activity where pid = $1 and wait_event_type = 'Lock'", [pid])) > 0
      if (!waited) await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.ok(waited, 'the second tap waits for the first')
    await a.query('commit')
    const { result, error } = await second
    if (error) throw error
    assert.equal(result.already, true)
    assert.equal(result.agent_run_id, first.agent_run_id)
    assert.equal(await count('select 1 from public.fh_agent_runs'), 1)
  })

  await twoSessionTest('a crew member\'s tap is refused at once, never waiting on the owner\'s lock', async (a, b) => {
    await leadQualifier()
    const { appointment: apptId } = await bookedCall()
    await addMember(PARKER, id(3), 'crew')
    for (const [s, user] of [[a, OWNER], [b, id(3)]]) {
      await s.query("select set_config('request.jwt.claim.sub', $1, false)", [user])
      await s.query('set role authenticated')
    }
    // The owner's tap holds the appointment.
    await a.query('begin')
    await callOutcome(apptId, 'book_visit', a)
    const pid = (await b.query('select pg_backend_pid() as pid')).rows[0].pid
    const tap = settle(callOutcome(apptId, 'not_fit', b))
    let waited = false
    for (let i = 0; i < 20 && !waited; i++) {
      waited = (await count("select 1 from pg_stat_activity where pid = $1 and wait_event_type = 'Lock'", [pid])) > 0
      if (!waited) await new Promise(resolve => setTimeout(resolve, 100))
    }
    await a.query('commit')
    const { error } = await tap
    assert.equal(error?.code, '42501')
    assert.ok(!waited, 'the role is checked before the appointment is locked')
  })

  await twoSessionTest('a booking page booking and an approval for the same time book once', async (a, b) => {
    await bookingType('phone_call', 'phone')
    const client = await addClient({ name: 'Race Person', phone: '+16155550801' })
    const start = await tomorrowAt10()
    const run = await proposedBooking(client, 'phone_call', start)
    // The booking page books the same call and has not committed yet.
    await a.query('begin')
    const page = (await a.query("select public.fh_book_appointment('pk-parker', 'phone_call', $1, 'Race Person', '+16155550801') as r", [start])).rows[0].r
    // The worker approves its draft at the same moment: it cannot see that booking yet.
    const pid = (await b.query('select pg_backend_pid() as pid')).rows[0].pid
    const approved = settle(approve(run, b))
    let waited = false
    for (let i = 0; i < 50 && !waited; i++) {
      waited = (await count("select 1 from pg_stat_activity where pid = $1 and wait_event_type = 'Lock'", [pid])) > 0
      if (!waited) await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.ok(waited, 'the approval waits for the booking page')
    await a.query('commit')
    const { error } = await approved
    if (error) throw error
    assert.equal(await count('select 1 from public.fh_appointments where client_id = $1', [client]), 1, 'booked once')
    const done = await one('select status, proposal from public.fh_agent_runs where id = $1', [run])
    assert.equal(done.status, 'executed', 'the unique index answer is the already booked skip, not an error')
    assert.deepEqual(done.proposal.booked_appointment_ids, [page.appointment_id])
  })

  await twoSessionTest('two approvals for one client at the same moment book one call', async (a, b) => {
    await bookingType('phone_call', 'phone')
    const client = await addClient({ name: 'Twice Person', phone: '+16155550802' })
    const first = await proposedBooking(client, 'phone_call', await tomorrowAt10())
    const second = await proposedBooking(client, 'phone_call', await tomorrowAt('11:00'), { body: 'Booked for 11.' })
    await a.query('begin')
    await approve(first, a)
    const pid = (await b.query('select pg_backend_pid() as pid')).rows[0].pid
    const later = settle(approve(second, b))
    assert.ok(await waitsForLock(pid), 'the second approval waits for the first, per client')
    await a.query('commit')
    const { error } = await later
    assert.match(error?.message ?? '', /already has an upcoming phone_call/)
    assert.equal(await count('select 1 from public.fh_appointments where client_id = $1', [client]), 1)
    assert.equal((await one('select status from public.fh_agent_runs where id = $1', [second])).status, 'proposed')
  })

  // ------------------------------------------------------------------ Task 8
  /** A Google Calendar connection as Task 7 stores it: the fh_integrations row and its refresh token in fh_integration_secrets. */
  async function connectCalendar(org = PARKER, { status = 'connected' } = {}) {
    const integ = (await one(`insert into public.fh_integrations(user_id, org_id, provider, status, display_name, scopes, metadata, connected_at)
      values ($1, $2, 'google_calendar', $3, 'owner@example.invalid', 'calendar.events calendar.freebusy', $4::jsonb, now()) returning id`,
    [org === PARKER ? OWNER : id(5), org, status, JSON.stringify({ calendar_id: 'primary', email: 'owner@example.invalid' })])).id
    await db.query("insert into public.fh_integration_secrets(integration_id, org_id, refresh_token) values ($1, $2, 'synthetic refresh token')", [integ, org])
    return integ
  }
  const gcalJobs = (org = PARKER) => rows("select * from public.fh_outbox where org_id = $1 and kind = 'gcal_event' order by created_at, id", [org])
  const busyJobs = (org = PARKER) => rows("select * from public.fh_outbox where org_id = $1 and kind = 'gcal_busy' order by created_at, id", [org])
  const busyRows = (org = PARKER, where = 'true') => rows(`select * from public.fh_calendar_busy where org_id = $1 and ${where} order by starts_at, id`, [org])
  const replaceBusy = async (blocks, { org = PARKER, at = null, session = db } = {}) =>
    (await session.query('select public.fh_calendar_busy_replace($1, $2::jsonb, $3) as n', [org, JSON.stringify(blocks), at])).rows[0].n
  const needsReconnect = async (org, integ, reason) =>
    (await one('select public.fh_calendar_needs_reconnect($1, $2, $3) as r', [org, integ, reason])).r
  const isoOf = value => new Date(value).toISOString()
  /** Open slot starts for the next three days, as ISO strings. */
  const openSlots = async (key = 'phone_call') =>
    (await one("select public.fh_booking_slots('pk-parker', $1, null, 3) as r", [key])).r.slots.map(s => isoOf(s.start))
  async function times(...clock) {
    const out = []
    for (const t of clock) out.push(isoOf(await tomorrowAt(t)))
    return out
  }
  /** The worker finished a job (as fh_outbox_complete would). */
  const finish = boxId => db.query("update public.fh_outbox set status = 'done', done_at = now() where id = $1", [boxId])
  async function ourEvent(integ, apptId, start, end, status = 'confirmed') {
    await db.query(`insert into public.fh_external_refs(integration_id, org_id, entity, external_id, local_table, local_id, raw)
      values ($1, $2, 'gcal_event', 'fh' || replace($3::text, '-', ''), 'fh_appointments', $3::uuid, $4::jsonb)
      on conflict (integration_id, entity, external_id) do update set raw = excluded.raw`,
    [integ, PARKER, apptId, JSON.stringify({ calendar_id: 'primary', start, end, status })])
  }

  await test('a busy block from 10:00 to 11:00 removes the 10:00 and 10:30 call slots', async () => {
    await bookingType('phone_call', 'phone', { minutes: 30 })
    await connectCalendar()
    const [t930, t10, t1030, t11] = await times('09:30', '10:00', '10:30', '11:00')
    const before = await openSlots()
    for (const t of [t930, t10, t1030, t11]) assert.ok(before.includes(t), `open before: ${t}`)
    assert.equal(await replaceBusy([{ start: t10, end: t11 }]), 1)
    const after = await openSlots()
    assert.ok(!after.includes(t10) && !after.includes(t1030), 'the busy hour is not offered')
    assert.ok(after.includes(t930) && after.includes(t11), 'the slots that end or start at its edges stay open')
    assert.equal(after.length, before.length - 2)
    // Another company's busy times never touch Parker's slots.
    await replaceBusy([{ start: t930, end: t11 }], { org: OTHER })
    assert.deepEqual(await openSlots(), after)
  })

  await test('busy times keep the booking type buffers', async () => {
    await one(`insert into public.fh_booking_types(org_id, key, name, duration_min, slot_interval_min, buffer_before_min, buffer_after_min, min_notice_hours,
        max_days_ahead, max_per_day, availability, location_mode)
      values ($1, 'phone_call', 'Synthetic call', 30, 30, 0, 15, 1, 7, 50, $2::jsonb, 'phone') returning id`, [PARKER, JSON.stringify(ALL_DAY)])
    await connectCalendar()
    const [t930, t10, t11, t1130] = await times('09:30', '10:00', '11:00', '11:30')
    await replaceBusy([{ start: t10, end: t11 }])
    const open = await openSlots()
    assert.ok(!open.includes(t930), 'a call ending at 10:00 has no 15 minutes after it before the busy time')
    assert.ok(open.includes(t11) && open.includes(t1130), 'a call starting as the busy time ends is fine')
  })

  await test('busy times not synced in the last 30 minutes stop blocking', async () => {
    await bookingType('phone_call', 'phone', { minutes: 30 })
    await connectCalendar()
    const [t10, t11] = await times('10:00', '11:00')
    await replaceBusy([{ start: t10, end: t11 }])
    assert.ok(!(await openSlots()).includes(t10))
    await db.query("update public.fh_calendar_busy set synced_at = now() - interval '29 minutes'")
    assert.ok(!(await openSlots()).includes(t10), 'still fresh at 29 minutes')
    await db.query("update public.fh_calendar_busy set synced_at = now() - interval '31 minutes'")
    assert.ok((await openSlots()).includes(t10), 'a sync that stopped never closes the calendar for good')
  })

  await test('events Fieldhorse wrote are not counted as busy twice', async () => {
    const type = await bookingType('phone_call', 'phone', { minutes: 30 })
    const integ = await connectCalendar()
    const client = await addClient({ name: 'Own Event', phone: '+16155550901' })
    const [t10, t1030, t11, t1130] = await times('10:00', '10:30', '11:00', '11:30')
    const a = (await one(`insert into public.fh_appointments(org_id, booking_type_id, client_id, start_at, end_at, source)
      values ($1, $2, $3, $4, $5, 'agent') returning id`, [PARKER, type, client, t10, t1030])).id
    await ourEvent(integ, a, t10, t1030)
    // Google merges our call with the owner's own event right after it.
    assert.equal(await replaceBusy([{ start: t10, end: t11 }]), 1)
    assert.deepEqual((await busyRows(PARKER, 'active')).map(r => [isoOf(r.starts_at), isoOf(r.ends_at)]), [[t1030, t11]], 'only the owner\'s own time is busy')
    let open = await openSlots()
    assert.ok(!open.includes(t10), 'the appointment itself still blocks its slot')
    assert.ok(!open.includes(t1030), 'the owner\'s own event blocks')
    assert.ok(open.includes(t11))
    // Cancelled in Fieldhorse before Google heard: the slot opens on Fieldhorse's word.
    await db.query("update public.fh_appointments set status = 'cancelled' where id = $1", [a])
    open = await openSlots()
    assert.ok(open.includes(t10), 'a cancelled call frees its time at once')
    assert.ok(!open.includes(t1030))
    // An event the worker already cancelled is not ours any more: what Google reports there is the owner's.
    await ourEvent(integ, a, t10, t1030, 'cancelled')
    await replaceBusy([{ start: t10, end: t11 }])
    assert.deepEqual((await busyRows(PARKER, 'active')).map(r => [isoOf(r.starts_at), isoOf(r.ends_at)]), [[t10, t11]])
    // Another company's events are never subtracted from Parker's.
    await ourEvent(integ, a, t10, t1130)
    await db.query("update public.fh_external_refs set org_id = $1", [OTHER])
    await replaceBusy([{ start: t10, end: t11 }])
    assert.deepEqual((await busyRows(PARKER, 'active')).map(r => [isoOf(r.starts_at), isoOf(r.ends_at)]), [[t10, t11]])
  })

  await test('a reference whose times do not read as times never stops a busy sync', async () => {
    const integ = await connectCalendar()
    const [t10, t11] = await times('10:00', '11:00')
    for (const [n, raw] of [[901, { start: 'soon', end: 'later', status: 'confirmed' }], [902, { start: '2026-13-45T99:00:00Z', end: t11 }], [903, { start: null, end: 5 }], [904, {}]]) {
      await db.query(`insert into public.fh_external_refs(integration_id, org_id, entity, external_id, local_table, local_id, raw)
        values ($1, $2, 'gcal_event', $3, 'fh_appointments', $4, $5::jsonb)`, [integ, PARKER, `fhbad${n}`, id(n), JSON.stringify(raw)])
    }
    assert.equal(await replaceBusy([{ start: t10, end: t11 }]), 1)
    assert.deepEqual((await busyRows(PARKER, 'active')).map(r => [isoOf(r.starts_at), isoOf(r.ends_at)]), [[t10, t11]])
    // The same for a block from Google: the bad one is skipped, the good one kept.
    assert.equal(await replaceBusy([{ start: 'soon', end: t11 }, { start: '2026-02-31T10:00:00Z', end: t11 }, { start: t10, end: t11 }]), 1)
  })

  await test('the busy swap updates and inserts in place, never removing a row', async () => {
    await connectCalendar()
    const [t8, t9, t10, t11, t12, t13, t14, t15] = await times('08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00')
    assert.equal(await replaceBusy([{ start: t8, end: t9 }, { start: t10, end: t11 }, { start: t12, end: t13 }]), 3)
    const first = await busyRows()
    assert.equal(first.length, 3)
    const ids = first.map(r => r.id).sort()
    assert.equal(await replaceBusy([{ start: t14, end: t15 }]), 1)
    let all = await busyRows()
    assert.deepEqual(all.map(r => r.id).sort(), ids, 'the same rows, reused')
    assert.deepEqual(all.filter(r => r.active).map(r => [isoOf(r.starts_at), isoOf(r.ends_at)]), [[t14, t15]])
    assert.equal(new Set(all.map(r => isoOf(r.synced_at))).size, 1, 'every row carries the newest sync, so the set is one sync')
    assert.equal(await replaceBusy([]), 0)
    all = await busyRows()
    assert.equal(all.length, 3)
    assert.equal(all.filter(r => r.active).length, 0, 'a free calendar blocks nothing')
    assert.equal(await replaceBusy([{ start: t8, end: t9 }, { start: t10, end: t11 }, { start: t12, end: t13 }, { start: t14, end: t15 }]), 4)
    all = await busyRows()
    assert.equal(all.length, 4, 'one row added, three reused')
    assert.ok(ids.every(i => all.some(r => r.id === i)))
    // Overlapping and touching blocks merge; a block with no length is skipped.
    assert.equal(await replaceBusy([{ start: t8, end: t10 }, { start: t9, end: t11 }, { start: t11, end: t12 }, { start: t14, end: t14 }]), 1)
    assert.deepEqual((await busyRows(PARKER, 'active')).map(r => [isoOf(r.starts_at), isoOf(r.ends_at)]), [[t8, t12]])
    // A sync older than the one stored (a slow worker finishing late) changes nothing.
    const stored = await busyRows()
    assert.equal(await replaceBusy([{ start: t13, end: t15 }], { at: new Date(Date.now() - 3600_000).toISOString() }), null)
    assert.deepEqual(await busyRows(), stored)
    assert.equal((await busyRows(OTHER)).length, 0)
    assert.ok(!/delet|truncat|drop/i.test(bodyOf(busy, 'fh_calendar_busy_replace')), 'the swap names no removing statement')
    // The sync time is recorded on the connection.
    assert.ok((await one("select last_synced_at from public.fh_integrations where org_id = $1", [PARKER])).last_synced_at)
  })

  await test('a sync older than the connection\'s last sync changes nothing, even with no busy rows stored', async () => {
    await connectCalendar()
    const [t10, t11] = await times('10:00', '11:00')
    await db.query("update public.fh_integrations set last_synced_at = now() where org_id = $1", [PARKER])
    const before = (await one("select last_synced_at from public.fh_integrations where org_id = $1", [PARKER])).last_synced_at
    assert.equal(await replaceBusy([{ start: t10, end: t11 }], { at: new Date(Date.now() - 60_000).toISOString() }), null)
    assert.equal((await busyRows()).length, 0, 'nothing written')
    assert.equal(isoOf((await one("select last_synced_at from public.fh_integrations where org_id = $1", [PARKER])).last_synced_at), isoOf(before))
    assert.equal(await replaceBusy([{ start: t10, end: t11 }]), 1, 'a newer sync goes through')
  })

  await test('busy blocks far outside the next three weeks are left out or trimmed', async () => {
    await connectCalendar()
    const sync = new Date()
    const at = d => new Date(sync.getTime() + d * 86_400_000).toISOString()
    assert.equal(await replaceBusy([{ start: at(-5), end: at(-4) }, { start: at(20), end: at(40) }, { start: at(30), end: at(31) }], { at: sync.toISOString() }), 1)
    const [row] = await busyRows(PARKER, 'active')
    assert.ok(new Date(row.ends_at).getTime() <= sync.getTime() + 22 * 86_400_000, 'trimmed to 22 days')
  })

  await test('only the service role writes busy times; members read their own company\'s', async () => {
    await connectCalendar()
    await connectCalendar(OTHER)
    const [t10, t11] = await times('10:00', '11:00')
    await replaceBusy([{ start: t10, end: t11 }])
    await replaceBusy([{ start: t10, end: t11 }], { org: OTHER })
    await addMember(PARKER, id(3), 'crew')
    for (const user of [OWNER, id(3)]) {
      await asUser(user, async () => {
        assert.deepEqual((await rows('select org_id from public.fh_calendar_busy')).map(r => r.org_id), [PARKER], 'own company only')
        await assert.rejects(db.query('insert into public.fh_calendar_busy(org_id, starts_at, ends_at) values ($1, now(), now() + interval \'1 hour\')', [PARKER]), { code: '42501' })
        await assert.rejects(db.query('update public.fh_calendar_busy set active = false'), { code: '42501' })
        await assert.rejects(replaceBusy([]), { code: '42501' })
        await assert.rejects(needsReconnect(PARKER, id(99), 'x'), { code: '42501' })
      })
    }
    await db.exec('set role anon')
    try {
      await assert.rejects(db.query('select 1 from public.fh_calendar_busy'), { code: '42501' })
    } finally {
      await db.exec('reset role')
    }
    const rls = await one("select relrowsecurity from pg_class where oid = 'public.fh_calendar_busy'::regclass")
    assert.equal(rls.relrowsecurity, true)
    assert.ok(await count("select 1 from pg_indexes where tablename = 'fh_calendar_busy' and indexdef ~ '\\(org_id, starts_at\\)' and indexdef ~ 'WHERE active'"),
      'a partial index on the company and start serves the slot lookup')
  })

  await test('a booked appointment queues one calendar write; rapid changes coalesce', async () => {
    await connectCalendar()
    const type = await bookingType('phone_call', 'phone')
    const client = await addClient()
    const a = await appointment(client, type, { startsIn: '1 day' })
    let jobs = await gcalJobs()
    assert.equal(jobs.length, 1)
    assert.deepEqual([jobs[0].status, jobs[0].payload.appointment_id, jobs[0].payload.op, jobs[0].client_id], ['queued', a, 'insert', client])
    for (let i = 0; i < 4; i++) {
      await db.query("update public.fh_appointments set start_at = start_at + interval '30 minutes', end_at = end_at + interval '30 minutes' where id = $1", [a])
    }
    await db.query("update public.fh_appointments set status = 'confirmed' where id = $1", [a])
    jobs = await gcalJobs()
    assert.equal(jobs.length, 1, 'one queued job, never a pile')
    assert.equal(jobs[0].payload.op, 'insert', 'still a first write: nothing reached Google yet')
    // A worker holds the first job; a change now needs one more job, and only one.
    await db.query("update public.fh_outbox set status = 'processing', locked_at = now(), locked_by = 'synthetic' where id = $1", [jobs[0].id])
    for (let i = 0; i < 3; i++) await db.query("update public.fh_appointments set end_at = end_at + interval '5 minutes' where id = $1", [a])
    jobs = await gcalJobs()
    assert.deepEqual(jobs.map(j => [j.status, j.payload.op]), [['processing', 'insert'], ['queued', 'patch']])
    await db.query("update public.fh_appointments set status = 'cancelled' where id = $1", [a])
    jobs = await gcalJobs()
    assert.deepEqual(jobs.map(j => [j.status, j.payload.op]), [['processing', 'insert'], ['queued', 'cancel']])
  })

  await test('a canceled appointment queues a cancel', async () => {
    await connectCalendar()
    const type = await bookingType('phone_call', 'phone')
    for (const status of ['cancelled', 'rescheduled']) {
      const a = await appointment(await addClient({ name: `Gone ${status}`, phone: status === 'cancelled' ? '+16155550911' : '+16155550912' }), type, { startsIn: '1 day' })
      const [first] = (await gcalJobs()).filter(j => j.payload.appointment_id === a)
      await finish(first.id)
      await db.query('update public.fh_appointments set status = $2 where id = $1', [a, status])
      const queued = (await gcalJobs()).filter(j => j.payload.appointment_id === a && j.status === 'queued')
      assert.deepEqual(queued.map(j => j.payload.op), ['cancel'], status)
      // Anything after that changes nothing on the calendar.
      await finish(queued[0].id)
      await db.query("update public.fh_appointments set start_at = start_at + interval '1 hour', end_at = end_at + interval '1 hour' where id = $1", [a])
      assert.equal((await gcalJobs()).filter(j => j.payload.appointment_id === a && j.status === 'queued').length, 0)
    }
    // An appointment made already cancelled has nothing to write.
    await one(`insert into public.fh_appointments(org_id, booking_type_id, client_id, start_at, end_at, status, source)
      values ($1, $2, $3, now() + interval '2 days', now() + interval '2 days 15 minutes', 'cancelled', 'agent') returning id`, [PARKER, type, await addClient({ name: 'Never On', phone: '+16155550913' })])
    assert.equal((await gcalJobs()).filter(j => j.status === 'queued').length, 0)
  })

  await test('only a change the calendar shows queues a write', async () => {
    await connectCalendar()
    const type = await bookingType('phone_call', 'phone')
    const a = await appointment(await addClient(), type, { startsIn: '1 day' })
    await finish((await gcalJobs())[0].id)
    for (const status of ['confirmed', 'completed', 'no_show']) await db.query('update public.fh_appointments set status = $2 where id = $1', [a, status])
    await db.query("update public.fh_appointments set notes = 'Call me at 615 555 0100', location = 'Somewhere' where id = $1", [a])
    assert.equal((await gcalJobs()).filter(j => j.status === 'queued').length, 0)
    await db.query("update public.fh_appointments set status = 'cancelled' where id = $1", [a])
    await finish((await gcalJobs()).find(j => j.status === 'queued').id)
    // Booked again after a cancel: the event goes back up.
    await db.query("update public.fh_appointments set status = 'booked' where id = $1", [a])
    assert.deepEqual((await gcalJobs()).filter(j => j.status === 'queued').map(j => j.payload.op), ['patch'])
    for (const j of await gcalJobs()) assert.deepEqual(Object.keys(j.payload).sort(), ['appointment_id', 'op'], 'the job carries no customer detail')
  })

  await test('a Jobber visit queues nothing; a company without the connection queues nothing', async () => {
    const type = await bookingType('phone_call', 'phone')
    // Not connected, or connected and then needing a reconnect.
    await connectCalendar(OTHER)
    await appointment(await addClient({ name: 'No Calendar', phone: '+16155550921' }), type, { startsIn: '1 day' })
    assert.equal((await gcalJobs()).length, 0)
    const integ = await connectCalendar(PARKER, { status: 'expired' })
    await appointment(await addClient({ name: 'Expired Calendar', phone: '+16155550922' }), type, { startsIn: '1 day' })
    assert.equal((await gcalJobs()).length, 0)
    await db.query("update public.fh_integrations set status = 'connected' where id = $1", [integ])
    const jobber = (await one(`insert into public.fh_appointments(org_id, booking_type_id, client_id, start_at, end_at, source)
      values ($1, $2, $3, now() + interval '1 day', now() + interval '1 day 15 minutes', 'jobber') returning id`,
    [PARKER, type, await addClient({ name: 'Jobber Visit', phone: '+16155550923' })])).id
    await db.query("update public.fh_appointments set start_at = start_at + interval '1 hour', end_at = end_at + interval '1 hour' where id = $1", [jobber])
    await db.query("update public.fh_appointments set status = 'cancelled' where id = $1", [jobber])
    assert.equal((await gcalJobs()).length, 0, 'Jobber keeps its own visits')
    assert.equal((await gcalJobs(OTHER)).length, 0)
  })

  await test('a calendar write that cannot be queued never stops the appointment', async () => {
    await connectCalendar()
    const type = await bookingType('phone_call', 'phone')
    const client = await addClient()
    await db.exec('begin')
    try {
      // fh_outbox as production has it before 20261201093900: no calendar kinds.
      await db.exec(`alter table public.fh_outbox drop constraint fh_outbox_kind_check;
        alter table public.fh_outbox add constraint fh_outbox_kind_check check (kind in ('sms','mms','email','call','voice_drop','webhook','agent','push','messenger','instagram'));`)
      const a = await appointment(client, type, { startsIn: '1 day' })
      assert.ok(a, 'the appointment is saved')
      await db.query("update public.fh_appointments set status = 'cancelled' where id = $1", [a])
      assert.equal((await gcalJobs()).length, 0)
    } finally {
      await db.exec('rollback')
    }
  })

  await test('a bulk update of 100 appointments queues one write each, and the trigger only guards the outbox write', async () => {
    await connectCalendar()
    const type = await bookingType('phone_call', 'phone')
    await db.query(`insert into public.fh_clients(org_id, user_id, name, phone)
      select $1, $2, 'Bulk ' || g, '+1615556' || lpad(g::text, 4, '0') from generate_series(1, 100) g`, [PARKER, OWNER])
    await db.query(`insert into public.fh_appointments(org_id, booking_type_id, client_id, start_at, end_at, source)
      select $1, $2, c.id, now() + interval '1 day', now() + interval '1 day 15 minutes', 'agent'
        from public.fh_clients c where c.name like 'Bulk %'`, [PARKER, type])
    await db.query("update public.fh_outbox set status = 'done' where kind = 'gcal_event'")
    const moved = await db.query("update public.fh_appointments set start_at = start_at + interval '1 hour', end_at = end_at + interval '1 hour' where org_id = $1", [PARKER])
    assert.equal(moved.affectedRows ?? moved.rowCount, 100)
    const queued = (await gcalJobs()).filter(j => j.status === 'queued')
    assert.equal(queued.length, 100)
    assert.equal(new Set(queued.map(j => j.payload.appointment_id)).size, 100, 'one per appointment')
    assert.ok(queued.every(j => j.payload.op === 'patch'))
    // The same update for a company with no calendar queues nothing.
    await db.query("update public.fh_integrations set status = 'disconnected' where org_id = $1", [PARKER])
    await db.query("update public.fh_appointments set start_at = start_at + interval '1 hour', end_at = end_at + interval '1 hour' where org_id = $1", [PARKER])
    assert.equal((await gcalJobs()).filter(j => j.status === 'queued').length, 100)
    // Status, time and connection checks run outside any exception block: only the outbox write opens one.
    const body = bodyOf(busy, 'fh_appointments_gcal_enqueue')
    assert.ok(!/\nexception when others/.test(body), 'the outer block has no exception handler, so a row that queues nothing opens no subtransaction')
    assert.match(body, /\n {2}begin\n[^]*?\n {2}exception when others then\n[^]*?\n {2}end;\n/, 'an inner block guards the write')
    const guarded = body.indexOf('exception when others')
    assert.ok(guarded > body.indexOf("i.status = 'connected'"), 'the handler comes after the connection check')
    assert.equal(body.split('exception when others').length, 2, 'one handler, around the write')
  })

  await test('a reconnect queues every live future appointment once', async () => {
    const integ = await connectCalendar()
    const call = await bookingType('phone_call', 'phone')
    const client = await addClient()
    const future = await appointment(client, call, { startsIn: '1 day' })
    const confirmed = await appointment(await addClient({ name: 'Confirmed One', phone: '+16155550931' }), call, { startsIn: '2 days', status: 'confirmed' })
    await appointment(await addClient({ name: 'Past One', phone: '+16155550932' }), call, { startsIn: '-2 days' })
    const cancelled = await appointment(await addClient({ name: 'Cancelled One', phone: '+16155550933' }), call, { startsIn: '3 days' })
    await db.query("update public.fh_appointments set status = 'cancelled' where id = $1", [cancelled])
    const done = await appointment(await addClient({ name: 'Done One', phone: '+16155550934' }), call, { startsIn: '4 days' })
    await db.query("update public.fh_appointments set status = 'completed' where id = $1", [done])
    await one(`insert into public.fh_appointments(org_id, booking_type_id, client_id, start_at, end_at, source)
      values ($1, $2, $3, now() + interval '1 day', now() + interval '1 day 15 minutes', 'jobber') returning id`, [PARKER, call, await addClient({ name: 'Jobber One', phone: '+16155550935' })])
    // Every write so far went to Google or was lost while disconnected: start clean.
    await db.query("update public.fh_outbox set status = 'done' where kind = 'gcal_event'")
    // The one still queued for the first appointment takes the resync instead of a second job.
    await db.query("update public.fh_appointments set end_at = end_at + interval '5 minutes' where id = $1", [future])
    const resync = async () => (await one('select public.fh_gcal_resync($1) as n', [PARKER])).n
    assert.equal(await resync(), 1, 'one new job; the queued one is reused')
    const queued = (await gcalJobs()).filter(j => j.status === 'queued')
    assert.deepEqual(queued.map(j => j.payload.appointment_id).sort(), [future, confirmed].sort())
    assert.deepEqual(queued.find(j => j.payload.appointment_id === confirmed).payload, { appointment_id: confirmed, op: 'insert' })
    assert.equal(await resync(), 0, 'twice queues nothing more')
    // Not connected: nothing.
    await db.query("update public.fh_integrations set status = 'expired' where id = $1", [integ])
    await db.query("update public.fh_outbox set status = 'done' where kind = 'gcal_event'")
    assert.equal(await resync(), 0)
    // Another company's appointments are never touched.
    await db.query("update public.fh_integrations set status = 'connected' where id = $1", [integ])
    await connectCalendar(OTHER)
    assert.equal((await one('select public.fh_gcal_resync($1) as n', [OTHER])).n, 0)
    assert.equal((await gcalJobs(OTHER)).length, 0)
  })

  await test('a resync staggers its jobs a second apart, so other companies\' texts go first', async () => {
    const call = await bookingType('phone_call', 'phone')
    const made = []
    for (const [n, phone] of [[1, '+16155550941'], [2, '+16155550942'], [3, '+16155550943']]) {
      made.push(await appointment(await addClient({ name: `Stagger ${n}`, phone }), call, { startsIn: `${n} days` }))
    }
    assert.equal((await gcalJobs()).length, 0, 'nothing queued while not connected')
    await connectCalendar()
    const text = await enqueue(await addClient({ org: OTHER, name: 'Other Text', phone: '+16155550944' }), { org: OTHER, body: 'Hello' })
    assert.equal((await one('select public.fh_gcal_resync($1) as n', [PARKER])).n, 3)
    const delays = await rows(`select payload->>'appointment_id' as a, extract(epoch from next_attempt_at - created_at)::int as s
      from public.fh_outbox where kind = 'gcal_event' order by next_attempt_at`)
    assert.deepEqual(delays.map(d => d.s), [1, 2, 3], 'one second apart, none due at once')
    assert.deepEqual(delays.map(d => d.a), made, 'in appointment order')
    const claimed = await rows("select id, kind from public.fh_outbox_claim('synthetic', 25)")
    assert.deepEqual(claimed.map(c => c.id), [(await outboxFor(text)).id], 'the other company\'s text is claimed, the resync waits its turn')
    // A write the trigger queues is due at once, as before.
    await db.query("update public.fh_outbox set status = 'done' where kind = 'gcal_event'")
    await appointment(await addClient({ name: 'Trigger One', phone: '+16155550945' }), call, { startsIn: '5 days' })
    const [fresh] = (await gcalJobs()).filter(j => j.status === 'queued')
    assert.equal(isoOf(fresh.next_attempt_at), isoOf(fresh.created_at))
  })

  await test('one calendar write per appointment at a time: a job writes only while it holds the appointment\'s lease', async () => {
    await connectCalendar()
    const call = await bookingType('phone_call', 'phone')
    const a = await appointment(await addClient(), call, { startsIn: '1 day' })
    const b = await appointment(await addClient({ name: 'Lease Other', phone: '+16155550951' }), call, { startsIn: '2 days' })
    const [first] = await gcalJobs()
    const lease = async boxId => (await one('select public.fh_gcal_lease($1) as l', [boxId])).l
    assert.equal(await lease(first.id), false, 'a job the worker does not hold gets no lease')
    await db.query("update public.fh_outbox set status = 'processing', locked_at = now(), locked_by = 'worker-1' where id = $1", [first.id])
    // A change while the first job runs: a second job for the same appointment, claimed by another worker.
    await db.query("update public.fh_appointments set end_at = end_at + interval '5 minutes' where id = $1", [a])
    const second = (await gcalJobs()).find(j => j.id !== first.id && j.payload.appointment_id === a)
    await db.query("update public.fh_outbox set status = 'processing', locked_at = now(), locked_by = 'worker-2' where id = $1", [second.id])
    assert.equal(await lease(first.id), true)
    assert.equal(await lease(first.id), true, 'asking again keeps it')
    assert.equal(await lease(second.id), false, 'refused while the first holds it')
    const otherJob = (await gcalJobs()).find(j => j.payload.appointment_id === b)
    await db.query("update public.fh_outbox set status = 'processing' where id = $1", [otherJob.id])
    assert.equal(await lease(otherJob.id), true, 'another appointment is not held up')
    // A lease older than the worker's lock window no longer holds.
    await db.query(`update public.fh_outbox set payload = jsonb_set(payload, '{lease_at}', to_jsonb(now() - interval '11 minutes')) where id = $1`, [first.id])
    assert.equal(await lease(second.id), true)
    assert.equal(await lease(first.id), false, 'and now the second holds it')
    // The lease ends with the job.
    await db.query("update public.fh_outbox set status = 'done' where id = $1", [second.id])
    assert.equal(await lease(first.id), true)
    assert.equal(await lease((await busyJobs())[0]?.id ?? id(77)), false, 'only a gcal_event job has a lease')
  })

  await test('a connected calendar that has not synced for over an hour tells the owners once, until a sync works', async () => {
    await ready()
    const integ = await connectCalendar()
    const [t10, t11] = await times('10:00', '11:00')
    const notices = async () => (await escalations()).filter(n => /has not synced/.test(n.title))
    // Connected two days ago; a reconnect starts the hour again (checked below), so this one is not new.
    await db.query("update public.fh_integrations set connected_at = now() - interval '2 days' where id = $1", [integ])
    // Synced 59 minutes ago: fine.
    await db.query("update public.fh_integrations set last_synced_at = now() - interval '59 minutes' where id = $1", [integ])
    await automationTick()
    assert.equal((await notices()).length, 0)
    await db.query("update public.fh_integrations set last_synced_at = now() - interval '61 minutes' where id = $1", [integ])
    await automationTick()
    let found = await notices()
    assert.deepEqual(found.map(n => n.user_id).sort(), [OWNER, id(2)].sort(), 'one notice, to the owner and the manager')
    assert.equal(found[0].link, '/settings')
    for (const text of [found[0].title, found[0].body]) assert.ok(!DASH.test(text) && !/\bstop\b|jesse/i.test(text), text)
    assert.equal((await toOwner()).filter(o => /has not synced/.test(o.payload.body)).length, 1, 'and one text by the owner alert path')
    await automationTick()
    await automationTick()
    assert.equal((await notices()).length, 2, 'once per change of state')
    // A sync that works clears it; a later stall tells them again.
    await replaceBusy([{ start: t10, end: t11 }])
    assert.equal((await one('select metadata from public.fh_integrations where id = $1', [integ])).metadata.sync_stale_notified_at, undefined)
    await db.query("update public.fh_integrations set last_synced_at = now() - interval '2 hours' where id = $1", [integ])
    await db.query("update public.fh_calendar_busy set synced_at = now() - interval '2 hours'")
    await automationTick()
    assert.equal((await notices()).length, 4)
  })

  await test('the stale sync notice: a new connection or a reconnect has an hour, an engine off is never told, and texts wait for quiet hours', async () => {
    await setAlertPhone()
    const integ = await connectCalendar()
    const notices = async () => (await escalations()).filter(n => /has not synced/.test(n.title))
    await db.query("update public.fh_integrations set connected_at = now() - interval '10 minutes', last_synced_at = null where id = $1", [integ])
    await automationTick()
    assert.equal((await notices()).length, 0, 'a new connection has an hour')
    // Busy times last synced 3 hours ago; Google then refused the grant. A stall flag from before may still be on the row.
    await db.query(`update public.fh_integrations
       set status = 'expired', last_error = 'needs_reconnect: invalid_grant', connected_at = now() - interval '5 days',
           last_synced_at = now() - interval '3 hours',
           metadata = metadata || jsonb_build_object('sync_stale_notified_at', now() - interval '4 hours', 'kept', 'yes')
     where id = $1`, [integ])
    await automationTick()
    assert.equal((await notices()).length, 0, 'a connection needing a reconnect is not watched')
    // The reconnect, written exactly as google-calendar-callback writes it: connected_at is now, last_synced_at keeps
    // its old time, and the old metadata is merged with the email and the stall flag left out.
    await db.query(`update public.fh_integrations
       set status = 'connected', user_id = $2::uuid, external_account_id = 'owner@example.invalid', display_name = 'owner@example.invalid',
           scopes = 'calendar.events calendar.freebusy', connected_at = now(), last_error = null,
           metadata = (metadata - 'email' - 'sync_stale_notified_at')
             || jsonb_build_object('calendar_id', 'primary', 'email', 'owner@example.invalid', 'connected_by', $2::text, 'disconnected_at', null),
           updated_at = now()
     where id = $1`, [integ, OWNER])
    await automationTick()
    assert.equal((await notices()).length, 0, 'a reconnect more than an hour after the last sync raises no false alarm')
    // An hour after the reconnect with still no sync, it is a real stall.
    await db.query("update public.fh_integrations set connected_at = now() - interval '61 minutes' where id = $1", [integ])
    await db.query('update public.fh_org_settings set engine_enabled = false where org_id = $1', [PARKER])
    await automationTick()
    assert.equal((await notices()).length, 0, 'the engine is off: no booking page offers a time')
    await db.query('update public.fh_org_settings set engine_enabled = true where org_id = $1', [PARKER])
    // Quiet hours around now: the in app notice shows, the text waits for them to end.
    await db.query(`update public.fh_org_settings
      set owner_alert_quiet_start = ((now() at time zone timezone) - interval '1 hour')::time,
          owner_alert_quiet_end = ((now() at time zone timezone) + interval '1 hour')::time where org_id = $1`, [PARKER])
    await automationTick()
    assert.equal((await notices()).length, 2)
    const [text] = (await toOwner()).filter(o => /has not synced/.test(o.payload.body))
    assert.ok(text, 'the text is queued')
    assert.ok(new Date(text.next_attempt_at).getTime() > Date.now() + 30 * 60_000, 'and waits for quiet hours to end')
  })

  await test('the tick queues one busy sync per connected company every 10 minutes', async () => {
    await connectCalendar()
    await connectCalendar(OTHER, { status: 'expired' })
    const first = await automationTick()
    assert.equal(first.calendar, 1, 'the tick reports the syncs it queued')
    let jobs = await busyJobs()
    assert.equal(jobs.length, 1)
    assert.deepEqual([jobs[0].status, jobs[0].client_id, jobs[0].message_id], ['queued', null, null])
    assert.equal(jobs[0].payload.integration_id, (await one("select id from public.fh_integrations where org_id = $1", [PARKER])).id)
    assert.equal((await busyJobs(OTHER)).length, 0, 'a connection that needs a reconnect is not synced')
    assert.equal((await automationTick()).calendar, 0)
    // Done, but made under 10 minutes ago: no new one yet.
    await finish(jobs[0].id)
    await automationTick()
    assert.equal((await busyJobs()).length, 1)
    await db.query("update public.fh_outbox set created_at = created_at - interval '11 minutes' where id = $1", [jobs[0].id])
    assert.equal((await automationTick()).calendar, 1)
    jobs = await busyJobs()
    assert.equal(jobs.length, 2)
    // Still queued 11 minutes later (the engine was off, or the worker was slow): never a second one beside it.
    await db.query("update public.fh_outbox set created_at = created_at - interval '11 minutes' where id = $1", [jobs[1].id])
    await automationTick()
    assert.equal((await busyJobs()).length, 2)
    // A failed one does not stop the next.
    await db.query("update public.fh_outbox set status = 'failed' where id = $1", [jobs[1].id])
    await automationTick()
    assert.equal((await busyJobs()).length, 3)
  })

  await test('the tick changes only by the busy sync', async () => {
    assert.ok(busy, `${BUSY} exists`)
    const live = bodyOf(calls, 'fh_automation_tick')
    assert.equal(md5(live), TICK_LIVE)
    const want = live
      .replace('v_calls int := 0; v_url text;', 'v_calls int := 0; v_calendar int := 0; v_url text;')
      .replace("    raise warning 'fh_dispatch_due_calls: %', sqlerrm;\n  end;\n", `    raise warning 'fh_dispatch_due_calls: %', sqlerrm;
  end;
  -- Busy times from each connected Google Calendar, every 10 minutes. A failure here never stops the rest of the tick.
  begin
    v_calendar := public.fh_calendar_busy_enqueue();
  exception when others then
    raise warning 'fh_calendar_busy_enqueue: %', sqlerrm;
  end;
`)
      .replace("'calls', v_calls, 'at', now()", "'calls', v_calls, 'calendar', v_calendar, 'at', now()")
    assert.notEqual(want, live)
    assert.equal(bodyOf(busy, 'fh_automation_tick'), want)
  })

  await test('fh_booking_slots changes only by the busy check', async () => {
    assert.ok(busy, `${BUSY} exists`)
    const live = await read(`${LIVE}/fh_booking_slots.sql`)
    assert.equal(md5(live), JSON.parse(await read(`${LIVE}/md5.json`)).functions['fh_booking_slots.sql'].pg_get_functiondef_md5)
    const liveBody = bodyOf(live, 'fh_booking_slots')
    const anchor = "          ) and (not t.block_on_schedule or not exists ("
    assert.equal(liveBody.split(anchor).length, 2, 'the live body has the schedule check once')
    const want = liveBody.replace(anchor, `          ) and not exists (
            -- Busy times from the company's Google Calendar, while fresh (synced in the last 30 minutes),
            -- less the events Fieldhorse wrote there itself (fh_calendar_busy_replace leaves those out).
            select 1 from public.fh_calendar_busy b
             where b.org_id = v_org and b.active and b.synced_at > now() - interval '30 minutes'
               and b.starts_at < v_slot_end + v_after and b.ends_at > v_start - v_before
${anchor}`)
    assert.equal(bodyOf(busy, 'fh_booking_slots'), want)
    // Same header: language, volatility, security and search path.
    const header = text => text.slice(text.search(/create\s+or\s+replace\s+function\s+public\.fh_booking_slots/i)).split('$function$')[0]
    assert.equal(header(busy), header(live))
  })

  await test('Google Calendar needing a reconnect: status expired, the owners hear once, sync stops', async () => {
    await ready()
    const integ = await connectCalendar()
    const type = await bookingType('phone_call', 'phone')
    assert.equal(await needsReconnect(PARKER, integ, 'invalid_grant'), true)
    assert.equal(await needsReconnect(PARKER, integ, 'google 401'), false, 'once')
    const row = await one('select * from public.fh_integrations where id = $1', [integ])
    assert.equal(row.status, 'expired', 'the live check allows no needs_reconnect status; expired is what Settings reads as reconnect needed')
    // Metadata is left alone: Task 7's reconnect merges it, so a flag here would outlive the reconnect.
    assert.deepEqual(row.metadata, { calendar_id: 'primary', email: 'owner@example.invalid' })
    assert.equal(row.last_error, 'needs_reconnect: invalid_grant')
    const notes = (await escalations()).filter(n => /Google Calendar/.test(n.title))
    assert.deepEqual(notes.map(n => n.user_id).sort(), [OWNER, id(2)].sort(), 'one notice, to the owner and the manager')
    assert.equal(notes[0].link, '/settings')
    const texts = await toOwner()
    assert.equal(texts.length, 1, 'one text to the owner')
    for (const text of [notes[0].title, notes[0].body, texts[0].payload.body]) {
      assert.ok(!DASH.test(text) && !/\bstop\b|jesse|general contractor/i.test(text), text)
    }
    // Later: nothing is queued for this company until it reconnects.
    await automationTick()
    assert.equal((await busyJobs()).length, 0)
    await appointment(await addClient(), type, { startsIn: '1 day' })
    assert.equal((await gcalJobs()).length, 0)
    // Another company's call, or a connection already flagged, changes nothing.
    const other = await connectCalendar(OTHER)
    assert.equal(await needsReconnect(PARKER, other, 'invalid_grant'), false)
    assert.equal((await one('select status from public.fh_integrations where id = $1', [other])).status, 'connected')
  })

  await test('only owners, admins and managers change the calendar connection; every member still reads it', async () => {
    const integ = await connectCalendar()
    await addMember(PARKER, id(3), 'crew')
    await addMember(PARKER, id(4), 'foreman')
    await addMember(OTHER, id(6), 'manager')
    for (const user of [id(3), id(4)]) {
      await asUser(user, async () => {
        assert.deepEqual((await rows('select id from public.fh_integrations')).map(r => r.id), [integ], 'reads stay as they were')
        const changed = await db.query("update public.fh_integrations set status = 'disconnected', metadata = '{\"calendar_id\":\"someone@example.invalid\"}' where id = $1", [integ])
        assert.equal(changed.affectedRows ?? changed.rowCount, 0, 'crew and foremen change nothing')
        await assert.rejects(db.query("insert into public.fh_integrations(user_id, org_id, provider, status) values ($1, $2, 'stripe', 'connected')", [user, PARKER]), { code: '42501' })
        await assert.rejects(db.query('delete from public.fh_integrations where id = $1', [integ]), { code: '42501' })
      })
    }
    assert.equal((await one('select status from public.fh_integrations where id = $1', [integ])).status, 'connected')
    // A manager of another company changes nothing here either.
    await asUser(id(6), async () => {
      const changed = await db.query("update public.fh_integrations set status = 'disconnected' where id = $1", [integ])
      assert.equal(changed.affectedRows ?? changed.rowCount, 0)
    })
    for (const user of [id(2), OWNER]) {
      await asUser(user, async () => {
        const changed = await db.query("update public.fh_integrations set status = 'disconnected' where id = $1", [integ])
        assert.equal(changed.affectedRows ?? changed.rowCount, 1, 'a manager or owner can disconnect, as the mobile hub does')
        await db.query("update public.fh_integrations set status = 'connected' where id = $1", [integ])
        await assert.rejects(db.query("update public.fh_integrations set org_id = $2 where id = $1", [integ, OTHER]), { code: '42501' })
      })
    }
    await asUser(id(2), async () => {
      await db.query("insert into public.fh_integrations(user_id, org_id, provider, status) values ($1, $2, 'stripe', 'disconnected')", [id(2), PARKER])
      // No signed in person removes a connection row; the Netlify functions disconnect with the service role.
      await assert.rejects(db.query("delete from public.fh_integrations where provider = 'stripe'"), { code: '42501' })
    })
    const policies = await rows("select policyname, permissive, cmd from pg_policies where tablename = 'fh_integrations' order by policyname")
    assert.deepEqual(policies.map(p => `${p.policyname}:${p.permissive}:${p.cmd}`), [
      'fh_integrations_managers_insert:RESTRICTIVE:INSERT', 'fh_integrations_managers_update:RESTRICTIVE:UPDATE', 'fh_integrations_own:PERMISSIVE:ALL'])
    const grants = (await rows(`select privilege_type from information_schema.role_table_grants
      where table_schema = 'public' and table_name = 'fh_integrations' and grantee = 'authenticated' order by 1`)).map(r => r.privilege_type)
    assert.deepEqual(grants, ['INSERT', 'SELECT', 'UPDATE'])
    // The service role keeps everything (the Task 7 functions and the worker use it).
    assert.ok(await one("select has_table_privilege('service_role', 'public.fh_integrations', 'update') as u"))
  })

  await test('the tick\'s calendar step never waits on a lock and never scans old jobs', async () => {
    const watch = bodyOf(busy, 'fh_calendar_sync_watch')
    assert.match(watch, /for update skip locked/, 'the sync watch takes only rows nobody holds')
    const enqueue = bodyOf(busy, 'fh_calendar_busy_enqueue')
    assert.match(enqueue, /o\.status in \('queued', 'held', 'processing'\)\)\s*\n\s*and not exists/, 'a waiting or running sync is one check')
    assert.match(enqueue, /o\.created_at > now\(\) - interval '10 minutes'\)/, 'a recent sync is another')
    assert.doesNotMatch(enqueue, / or o\.created_at/, 'never one check that has to read every old busy job')
    const idx = await one("select indexdef from pg_indexes where indexname = 'fh_outbox_org_pending_idx'")
    assert.ok(idx, 'an index for waiting and running jobs by company')
    assert.match(idx.indexdef, /\(org_id, kind\)/)
    assert.match(idx.indexdef, /queued/)
    assert.match(idx.indexdef, /held/)
    assert.match(idx.indexdef, /processing/)
  })

  await test('Task 8 functions: grants, search path and security', async () => {
    const procs = await rows(`select p.proname, p.prosecdef, array_to_string(p.proconfig, ',') as config,
        has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as auth,
        has_function_privilege('service_role', p.oid, 'execute') as service, has_function_privilege('public', p.oid, 'execute') as everyone
      from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public'
       and p.proname in ('fh_calendar_busy_replace', 'fh_calendar_busy_enqueue', 'fh_calendar_needs_reconnect', 'fh_appointments_gcal_enqueue',
         'fh_automation_tick', 'fh_booking_slots', 'fh_calendar_time', 'fh_gcal_queue', 'fh_gcal_resync', 'fh_calendar_sync_watch',
         'fh_gcal_lease') order by 1`)
    // fh_booking_slots keeps what production reports (2026-12-01, read only): the service role only.
    assert.deepEqual(procs.map(p => `${p.proname}:${p.prosecdef}:${p.anon}:${p.auth}:${p.service}:${p.everyone}`), [
      'fh_appointments_gcal_enqueue:true:false:false:true:false', 'fh_automation_tick:true:false:false:true:false',
      'fh_booking_slots:true:false:false:true:false',
      'fh_calendar_busy_enqueue:false:false:false:true:false', 'fh_calendar_busy_replace:false:false:false:true:false',
      'fh_calendar_needs_reconnect:false:false:false:true:false', 'fh_calendar_sync_watch:false:false:false:true:false',
      'fh_calendar_time:false:false:false:true:false', 'fh_gcal_lease:false:false:false:true:false', 'fh_gcal_queue:false:false:false:true:false',
      'fh_gcal_resync:false:false:false:true:false'])
    for (const p of procs) assert.match(p.config, /search_path=pg_catalog, public/, `${p.proname} sets its search path`)
    const trigger = await one(`select pg_get_triggerdef(t.oid) as d from pg_trigger t where t.tgrelid = 'public.fh_appointments'::regclass and t.tgname = 'fh_appointments_gcal_trg'`)
    assert.match(trigger.d, /AFTER INSERT OR UPDATE OF start_at, end_at, status ON public\.fh_appointments FOR EACH ROW/)
    const cols = await rows(`select column_name, data_type, is_nullable from information_schema.columns
      where table_schema = 'public' and table_name = 'fh_calendar_busy' order by ordinal_position`)
    assert.deepEqual(cols.map(c => `${c.column_name}:${c.data_type}:${c.is_nullable}`), [
      'id:uuid:NO', 'org_id:uuid:NO', 'starts_at:timestamp with time zone:NO', 'ends_at:timestamp with time zone:NO',
      'source:text:NO', 'synced_at:timestamp with time zone:NO', 'active:boolean:NO'])
  })

  await test('the calendar kinds file keeps every kind, and both calendar files apply twice with no removing word in 094000', async () => {
    assert.ok(kinds, `${KINDS} exists`)
    assert.ok(busy, `${BUSY} exists`)
    assert.ok(!/drop|delet|truncat/i.test(busy), `${BUSY}: no removing word anywhere, not even in a comment`)
    for (const [file, text] of [[KINDS, kinds], [BUSY, busy]]) {
      const first = text.split('\n').map(l => l.trim()).find(l => l && !l.startsWith('--'))
      assert.equal(first, "set lock_timeout = '5s';", `${file} sets a 5 second lock timeout before anything else`)
    }
    await db.exec(kinds)
    await db.exec(kinds)
    const checks = await rows(`select pg_get_constraintdef(oid) as d from pg_constraint where conrelid = 'public.fh_outbox'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ '\\mkind\\M'`)
    assert.equal(checks.length, 1, 'one kind check, not two')
    for (const k of ['sms', 'mms', 'email', 'call', 'voice_drop', 'webhook', 'agent', 'push', 'messenger', 'instagram', 'gcal_event', 'gcal_busy']) {
      assert.ok(checks[0].d.includes(`'${k}'`), `kind ${k} allowed`)
    }
    await db.exec(busy)
    await db.exec(busy)
    assert.equal(await count("select 1 from pg_trigger where tgrelid = 'public.fh_appointments'::regclass and tgname = 'fh_appointments_gcal_trg'"), 1)
    assert.equal(await count("select 1 from pg_policies where tablename = 'fh_calendar_busy'"), 1)
    await connectCalendar()
    await appointment(await addClient(), await bookingType('phone_call', 'phone'), { startsIn: '1 day' })
    assert.equal((await gcalJobs()).length, 1, 'one job, not one per trigger')
    assert.equal((await automationTick()).calendar, 1)
  })

  await test('094000 refuses to run before the calendar kinds are allowed', async () => {
    await db.exec('begin')
    try {
      await db.exec(`alter table public.fh_outbox drop constraint fh_outbox_kind_check;
        alter table public.fh_outbox add constraint fh_outbox_kind_check check (kind in ('sms','mms','email','call','voice_drop','webhook','agent','push','messenger','instagram'));`)
      await assert.rejects(db.exec(busy), /20261201093900/)
    } finally {
      await db.exec('rollback')
    }
  })

  await twoSessionTest('two ticks at the same moment queue one busy sync', async (a, b) => {
    await connectCalendar()
    await a.query('begin')
    assert.equal((await a.query('select public.fh_automation_tick() as t')).rows[0].t.calendar, 1)
    assert.equal((await b.query('select public.fh_automation_tick() as t')).rows[0].t.calendar, 0, 'the second tick skips, never waits')
    await a.query('commit')
    assert.equal((await b.query('select public.fh_automation_tick() as t')).rows[0].t.calendar, 0)
    assert.equal((await busyJobs()).length, 1)
  })

  await twoSessionTest('a reader during the busy swap sees the old busy times or the new ones, never none', async (a, b) => {
    await bookingType('phone_call', 'phone', { minutes: 30 })
    await connectCalendar()
    const [t9, t10, t11, t14, t15] = await times('09:00', '10:00', '11:00', '14:00', '15:00')
    await replaceBusy([{ start: t9, end: t10 }, { start: t10, end: t11 }])
    await a.query('begin')
    await replaceBusy([{ start: t14, end: t15 }], { session: a })
    const mid = (await b.query('select count(*)::int as n from public.fh_calendar_busy where active')).rows[0].n
    assert.equal(mid, 1, 'the old set, whole, while the swap is open')
    const slots = (await b.query("select public.fh_booking_slots('pk-parker', 'phone_call', null, 3) as r")).rows[0].r.slots.map(s => isoOf(s.start))
    assert.ok(!slots.includes(t10) && slots.includes(t14))
    await a.query('commit')
    const after = (await b.query('select starts_at from public.fh_calendar_busy where active')).rows.map(r => isoOf(r.starts_at))
    assert.deepEqual(after, [t14])
  })

  await twoSessionTest('the sync watch passes over a connection another session holds, never waiting for it', async (a, b) => {
    await ready()
    const integ = await connectCalendar()
    await db.query("update public.fh_integrations set connected_at = now() - interval '2 days', last_synced_at = now() - interval '2 hours' where id = $1", [integ])
    await a.query('begin')
    await a.query('select 1 from public.fh_integrations where id = $1 for update', [integ])
    const started = Date.now()
    assert.equal((await b.query('select public.fh_calendar_sync_watch() as n')).rows[0].n, 0)
    assert.ok(Date.now() - started < 2000, 'it did not wait')
    await a.query('commit')
    assert.equal((await b.query('select public.fh_calendar_sync_watch() as n')).rows[0].n, 1, 'the next run tells them')
  })

  await twoSessionTest('two jobs for one appointment asking for its lease at once: one gets it', async (a, b) => {
    await connectCalendar()
    const call = await bookingType('phone_call', 'phone')
    const appt = await appointment(await addClient(), call, { startsIn: '1 day' })
    const [first] = await gcalJobs()
    await db.query("update public.fh_outbox set status = 'processing' where id = $1", [first.id])
    await db.query("update public.fh_appointments set end_at = end_at + interval '5 minutes' where id = $1", [appt])
    const second = (await gcalJobs()).find(j => j.id !== first.id)
    await db.query("update public.fh_outbox set status = 'processing' where id = $1", [second.id])
    await a.query('begin')
    assert.equal((await a.query('select public.fh_gcal_lease($1) as l', [first.id])).rows[0].l, true)
    const pid = (await b.query('select pg_backend_pid() as pid')).rows[0].pid
    const other = settle(b.query('select public.fh_gcal_lease($1) as l', [second.id]))
    assert.ok(await waitsForLock(pid), 'the second waits for the first')
    await a.query('commit')
    const { result, error } = await other
    if (error) throw error
    assert.equal(result.rows[0].l, false, 'and is refused once it sees the first holds the lease')
  })

  await twoSessionTest('two busy swaps for one company at once: the later one waits and the newest sync stands', async (a, b) => {
    await connectCalendar()
    const [t9, t10, t14, t15] = await times('09:00', '10:00', '14:00', '15:00')
    const older = new Date(Date.now() - 60_000).toISOString()
    const newer = new Date().toISOString()
    await a.query('begin')
    await replaceBusy([{ start: t14, end: t15 }], { session: a, at: newer })
    const pid = (await b.query('select pg_backend_pid() as pid')).rows[0].pid
    const late = settle(replaceBusy([{ start: t9, end: t10 }], { session: b, at: older }))
    assert.ok(await waitsForLock(pid), 'one swap per company at a time')
    await a.query('commit')
    const { result, error } = await late
    if (error) throw error
    assert.equal(result, null, 'an older sync that arrives late changes nothing')
    assert.deepEqual((await busyRows(PARKER, 'active')).map(r => isoOf(r.starts_at)), [t14])
  })

  // ------------------------------------------------------------------ Task 10: render context
  // Runs first in this part: checks above apply 20261201090000 and 20261201091000 again, which put their own client context back.
  await test('the render context migration names no removing statement, applies twice, and runs for the service role only', async () => {
    assert.ok(ctxFields, `${CTX} exists`)
    assert.ok(!/drop|delet|truncat/i.test(ctxFields), 'no removing word anywhere, not even in a comment')
    await db.exec(ctxFields)
    await db.exec(ctxFields)
    const r = await submit({ name: 'Second Apply', phone: '615-555-0253' })
    assert.equal((await ctx(r.client_id)).town, 'town not given')
    for (const fn of ['fh_client_ctx(uuid, uuid, jsonb)', 'fh_town_from_address(text)', 'fh_address_part_is_state_or_zip(text)']) {
      const p = await one(`select has_function_privilege('anon', 'public.${fn}', 'execute') as anon, has_function_privilege('authenticated', 'public.${fn}', 'execute') as authed,
        has_function_privilege('service_role', 'public.${fn}', 'execute') as service`)
      assert.deepEqual(p, { anon: false, authed: false, service: true }, fn)
    }
  })

  await test('client context names the appointment the event points to, with its local time', async () => {
    const type = await bookingType('phone_call', 'phone')
    const client = await addClient({ phone: '+16155550801' })
    const other = await addClient({ phone: '+16155550802' })
    const appt = (await one(`insert into public.fh_appointments(org_id, booking_type_id, client_id, start_at, end_at, status, location, source)
      values ($1, $2, $3, $4::timestamptz, $4::timestamptz + interval '15 minutes', 'booked', 'Phone call', 'agent') returning id`,
    [PARKER, type, client, '2026-12-03T15:00:00Z'])).id
    const ctxWith = async (c, event) => (await one('select public.fh_client_ctx($1, null, $2::jsonb) as c', [c, JSON.stringify(event)])).c
    const c = await ctxWith(client, { appointment_id: appt })
    assert.deepEqual([c.appointment.id, c.appointment.key, c.appointment.type, c.appointment.location_mode, c.appointment.status, c.appointment.location],
      [appt, 'phone_call', 'Synthetic phone_call', 'phone', 'booked', 'Phone call'])
    assert.equal(c.appointment.start_local, 'Thu, Dec 3 at 9:00 AM', 'the start in Central time, as a person writes it')
    assert.equal((await ctxWith(other, { appointment_id: appt })).appointment, null, "another client's appointment is not this one's")
    assert.equal((await ctxWith(client, { appointment_id: 'not a uuid' })).appointment, null)
    assert.equal((await ctx(client)).appointment, null, 'no event, no appointment')
  })

  await test('client context gives the owner alert fields: town, summary, lead_channel', async () => {
    const ctxWith = async (c, event = {}) => (await one('select public.fh_client_ctx($1, null, $2::jsonb) as c', [c, JSON.stringify(event)])).c
    const towns = [
      ['418 Kingwood Dr, Murfreesboro, TN 37130', 'Murfreesboro'],
      ['Smyrna', 'Smyrna'],
      ['77 Main St\nLa Vergne, Tennessee', 'La Vergne'],
      ['123 Main St', 'town not given'],
      [null, 'town not given'],
    ]
    let n = 0
    for (const [address, town] of towns) {
      const client = (await one('insert into public.fh_clients(org_id, user_id, name, phone, address) values ($1, $2, $3, $4, $5) returning id',
        [PARKER, OWNER, 'Town Check', `+1615555082${n++}`, address])).id
      assert.equal((await ctx(client)).town, town, String(address))
    }
    const client = await addClient({ phone: '+16155550830' })
    assert.equal((await ctxWith(client, { message: 'Need a fence   quote\n soon' })).summary, 'Need a fence quote soon.')
    assert.equal((await ctxWith(client, { message: 'Can you build a deck?' })).summary, 'Can you build a deck?')
    const long = (await ctxWith(client, { message: 'word '.repeat(60) })).summary
    assert.ok(long.length <= 160 && long.endsWith('...') && !long.includes('wor...'), long)
    assert.equal((await ctxWith(client)).summary, 'No message yet.')
    await db.query("insert into public.fh_leads(org_id, user_id, client_id, title, source) values ($1, $2, $3, 'New lead', 'website')", [PARKER, OWNER, client])
    assert.equal((await ctxWith(client)).summary, 'No message yet.', 'a placeholder title says nothing')
    await db.query("update public.fh_leads set title = 'Deck repair' where client_id = $1", [client])
    assert.equal((await ctxWith(client)).summary, 'Deck repair.')
    await db.query("update public.fh_leads set notes = 'Back deck is rotting' where client_id = $1", [client])
    assert.equal((await ctxWith(client)).summary, 'Back deck is rotting.', 'the notes come before the title')
    const words = { website: 'the website', meta: 'a Meta ad', office_line: 'a text to the office line', voicemail: 'a voicemail',
      jobber: 'Jobber', thumbtack: 'Thumbtack', other: 'another source' }
    for (const [channel, said] of Object.entries(words)) assert.equal((await ctxWith(client, { lead_channel: channel })).lead_channel, said, channel)
    assert.equal((await ctxWith(client)).lead_channel, null)
    assert.equal((await ctx(client)).name, 'Synthetic Customer', 'everything else is as before')
  })

  // ------------------------------------------------------------------ Task 10: Parker's data, applied and run end to end
  const REAL_PARKER = '6aabcb55-c23a-4c11-b7a0-9a7e4493b9a9'
  const REAL_OWNER = 'd001cddf-0696-4058-b068-f5da226034f9'
  const REAL_KEY = 'kH2DKKenfGR2tBouRQ6r'
  const dataSql = await readOptional(DATA)
  const liveLines = async file => (await read(`${LIVE2}/${file}`)).split('\n').filter(Boolean)
  /** A synthetic copy of Parker as production had it on 2026-12-02, from the rows captured in live_2026-12-02. */
  async function realParker() {
    await db.query('insert into auth.users(id) values ($1) on conflict do nothing', [REAL_OWNER])
    await db.query("insert into public.organizations(id, name, created_by) values ($1, 'Parker Construction Co.', $2)", [REAL_PARKER, REAL_OWNER])
    await db.query("insert into public.org_members(org_id, user_id, role) values ($1, $2, 'owner')", [REAL_PARKER, REAL_OWNER])
    await db.query("insert into public.profiles(user_id, full_name, company_name) values ($1, 'Synthetic Owner', 'Parker Construction Co.')", [REAL_OWNER])
    const [settings] = await liveLines('fh_org_settings_parker.jsonl')
    assert.equal(md5(settings), 'd9cf5ac5c32bc9554a813703fa485dbd')
    await db.query(`insert into public.fh_org_settings(org_id, engine_enabled, public_key, timezone, send_window_start, send_window_end,
        hold_all_outside_window, business_hours, sms_policy, app_base_url, owner_notify_user_ids, review_links, owner_alert_phone,
        owner_alert_quiet_start, owner_alert_quiet_end)
      select org_id, engine_enabled, public_key, timezone, send_window_start, send_window_end, hold_all_outside_window, business_hours,
        sms_policy, app_base_url, owner_notify_user_ids, review_links, owner_alert_phone, owner_alert_quiet_start, owner_alert_quiet_end
        from jsonb_populate_record(null::public.fh_org_settings, $1::jsonb)`, [settings])
    for (const line of await liveLines('fh_agents_parker_replaced.jsonl')) {
      await db.query('insert into public.fh_agents select * from jsonb_populate_record(null::public.fh_agents, $1::jsonb)', [line])
    }
    const versions = new Map((await liveLines('fh_workflow_versions_parker_replaced.jsonl')).map(l => [JSON.parse(l).workflow_key, JSON.parse(l)]))
    for (const line of await liveLines('fh_workflows_parker_replaced.jsonl')) {
      const w = JSON.parse(line)
      const v = versions.get(w.key)
      await db.query(`insert into public.fh_workflows(id, org_id, key, name, description, category, status, trigger_types, draft_definition, created_at, updated_at)
        values ($1, $2, $3, $4, $5, $6, $7, array(select jsonb_array_elements_text($8::jsonb)), $9::jsonb, $10, $10)`,
      [w.id, w.org_id, w.key, w.name, w.description, w.category, w.status, JSON.stringify(w.trigger_types), JSON.stringify(v.definition), w.created_at])
      await db.query('insert into public.fh_workflow_versions(id, org_id, workflow_id, version, definition) values ($1, $2, $3, $4, $5::jsonb)',
        [v.version_id, w.org_id, w.id, v.version, JSON.stringify(v.definition)])
      await db.query('update public.fh_workflows set active_version_id = $2 where id = $1', [w.id, v.version_id])
    }
    const [freeEstimate] = await liveLines('fh_booking_types_parker.jsonl')
    await db.query('insert into public.fh_booking_types select * from jsonb_populate_record(null::public.fh_booking_types, $1::jsonb)', [freeEstimate])
    await db.query("insert into public.fh_phone_numbers(org_id, e164, sms_status, is_default) values ($1, '+16155550198', 'approved', true)", [REAL_PARKER])
    await db.query("insert into public.fh_forms(org_id, key, name, settings) values ($1, 'website_lead', 'Website lead form', $2)",
      [REAL_PARKER, JSON.stringify({ source: 'website', create_job: true, default_job_title: 'New lead' })])
  }
  const applyData = () => db.exec(dataSql)
  const activate = () => db.query("update public.fh_workflows set status = 'active' where org_id = $1", [REAL_PARKER])
  /** The engine as the tick runs it: events to runs, then runs forward. */
  async function runEngine() {
    for (let i = 0; i < 3; i++) {
      await db.query('select public.fh_dispatch_events_live(500)')
      await db.query('select public.fh_advance_runs_live(200)')
    }
  }
  const linkFor = client => `https://fieldhorse.app/inbox?client=${client}`
  /** Waits that are due within the next minute come due now, as if a minute passed. */
  const minuteLater = () => db.query("update public.fh_workflow_runs set wait_until = now() - interval '1 second' where status = 'waiting' and wait_until <= now() + interval '61 seconds'")
  /** An owner alert sent and older than the five minute repeat window. */
  const alertSentLongAgo = async org => {
    await db.query("update public.fh_owner_alerts set created_at = created_at - interval '10 minutes' where org_id = $1", [org])
    await db.query("update public.fh_outbox set status = 'done' where org_id = $1 and payload->>'owner_alert' = 'true'", [org])
  }
  const alertBodies = async () => (await toOwner(REAL_PARKER)).map(o => o.payload.body)
  const workflowTexts = client => rows(`select body, status, hold_reason from public.fh_messages
     where client_id = $1 and direction = 'outbound' and sent_by_kind = 'workflow' order by created_at, id`, [client])
  const agentRunsFor = client => rows('select * from public.fh_agent_runs where client_id = $1 order by created_at, id', [client])
  const runsOf = async (key, client) => rows(`select r.* from public.fh_workflow_runs r join public.fh_workflows w on w.id = r.workflow_id
     where w.key = $1 and r.client_id = $2 order by r.started_at`, [key, client])
  const startLocal = async apptId => (await one(`select to_char(start_at at time zone 'America/Chicago', 'Dy, Mon FMDD "at" FMHH12:MI AM') as s
     from public.fh_appointments where id = $1`, [apptId])).s
  async function parkerState() {
    return {
      settings: await one('select owner_alert_phone, owner_notify_user_ids, business_hours, send_window_start, updated_at from public.fh_org_settings where org_id = $1', [REAL_PARKER]),
      agents: await rows('select key, name, description, model, system_prompt, autonomy, tools, guardrails, status, updated_at from public.fh_agents where org_id = $1 order by key', [REAL_PARKER]),
      workflows: await rows('select key, name, description, category, status, trigger_types, active_version_id, draft_definition, updated_at from public.fh_workflows where org_id = $1 order by key', [REAL_PARKER]),
      versions: await rows(`select w.key, v.version, v.definition from public.fh_workflow_versions v join public.fh_workflows w on w.id = v.workflow_id
         where v.org_id = $1 order by w.key, v.version`, [REAL_PARKER]),
      bookingTypes: await rows('select * from public.fh_booking_types where org_id = $1 order by key', [REAL_PARKER]),
    }
  }

  await test("Parker's data applies twice with the same result, pauses its workflows and leaves everyone else alone", async () => {
    assert.ok(dataSql, `${DATA} exists`)
    await realParker()
    // One workflow active before the file runs, an escalation word and a guardrail of Jesse's own on the lead qualifier.
    await db.query("update public.fh_workflows set status = 'active' where org_id = $1 and key = 'speed_to_lead'", [REAL_PARKER])
    await db.query(`update public.fh_agents set guardrails = guardrails || '{"custom_rule": true}'::jsonb
        || jsonb_build_object('escalate_keywords', guardrails->'escalate_keywords' || '["roofer"]'::jsonb) where org_id = $1 and key = 'lead_qualifier'`, [REAL_PARKER])
    const otherAgent = await leadQualifier(PARKER)
    const before = (await one('select to_jsonb(a) as a from public.fh_agents a where id = $1', [otherAgent])).a
    await applyData()
    const first = await parkerState()
    await applyData()
    assert.deepEqual(await parkerState(), first, 'a second run changes nothing, not even updated_at')

    assert.equal(first.settings.owner_alert_phone, JESSE)
    assert.deepEqual(first.settings.owner_notify_user_ids, [REAL_OWNER])
    assert.equal(first.settings.send_window_start, '08:00:00', 'other settings stay')

    const keys = ['appointment_confirmation', 'call_reschedule', 'existing_client_request', 'lead_qualifier_ai', 'missed_call_text_back', 'speed_to_lead']
    assert.deepEqual(first.workflows.map(w => [w.key, w.status]), keys.map(k => [k, 'paused']), 'all six paused, speed_to_lead too')
    const versionsOf = k => first.versions.filter(v => v.key === k).map(v => v.version)
    for (const k of keys) assert.deepEqual(versionsOf(k), ['call_reschedule', 'existing_client_request'].includes(k) ? [1] : [1, 2], k)
    for (const w of first.workflows) {
      const live = await one('select version, definition from public.fh_workflow_versions where id = $1', [w.active_version_id])
      assert.equal(live.version, Math.max(...versionsOf(w.key)), `${w.key} runs its newest version`)
      assert.deepEqual(live.definition, w.draft_definition)
      assert.deepEqual((await one('select public.fh_workflow_validate($1::jsonb) as e', [JSON.stringify(live.definition)])).e, [], `${w.key} validates`)
    }
    assert.deepEqual(Object.fromEntries(first.workflows.map(w => [w.key, w.trigger_types])), {
      appointment_confirmation: ['appointment.booked'], call_reschedule: ['call.bridge_missed'], existing_client_request: ['lead.captured'],
      lead_qualifier_ai: ['message.inbound'], missed_call_text_back: ['call.inbound'], speed_to_lead: ['lead.captured'] })
    const v1 = JSON.parse((await liveLines('fh_workflow_versions_parker_replaced.jsonl')).find(l => l.includes('"speed_to_lead"')))
    assert.deepEqual(first.versions.find(v => v.key === 'speed_to_lead' && v.version === 1).definition, v1.definition, 'version 1 is kept as it was')

    const agent = Object.fromEntries(first.agents.map(a => [a.key, a]))
    assert.equal(agent.lead_qualifier.autonomy, 'auto_within_rules')
    assert.deepEqual(agent.lead_qualifier.tools, ['propose_message', 'add_tag', 'escalate', 'book_call', 'book_visit'])
    assert.deepEqual(agent.lead_qualifier.guardrails, {
      custom_rule: true, business_hours_only: true, never_promise_price: true, never_name_owner: true, no_dashes: true,
      max_messages_per_client_per_day: 3, max_agent_texts_per_client_per_day: 10,
      escalate_keywords: ['lawyer', 'attorney', 'refund', 'sue', 'complaint', 'bbb', 'roofer', 'suing', 'lawsuit', 'insurance', 'claim', 'adjuster'],
    }, 'added into the existing object: its own key and word stay')
    assert.deepEqual([agent.follow_up.autonomy, agent.follow_up.tools], ['draft', ['propose_message', 'add_tag', 'escalate']])
    assert.deepEqual([agent.client_comms.autonomy, agent.client_comms.tools], ['draft', ['propose_message', 'create_task', 'escalate']])
    for (const a of first.agents) {
      assert.equal(a.status, 'active')
      assert.equal(a.guardrails.never_name_owner, true, a.key)
      assert.ok(a.system_prompt.startsWith('You are texting for Parker Construction Co.'), a.key)
      assert.doesNotMatch(a.system_prompt, /\{\{\s*company\.owner|^\s|\s$/, a.key)
      console.log(`     ${a.key} prompt md5 ${md5(a.system_prompt)}`)
    }

    const types = Object.fromEntries(first.bookingTypes.map(b => [b.key, b]))
    const [freeEstimate] = await liveLines('fh_booking_types_parker.jsonl')
    const weekdays = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri'].map(d => [d, [['08:30', '17:30']]]))
    assert.deepEqual({ ...types.free_estimate, created_at: null, updated_at: null },
      { ...JSON.parse(freeEstimate), created_at: null, updated_at: null, slot_interval_min: 60, max_per_day: 9, availability: { ...weekdays, sat: [], sun: [] } },
      'the free estimate visit changes only its hours, its hourly slots and 9 a day')
    const call = types.phone_call
    assert.deepEqual([call.name, call.duration_min, call.slot_interval_min, call.location_mode, call.min_notice_hours, call.max_days_ahead,
      call.max_per_day, call.buffer_after_min, call.reminder_offsets_min, call.status],
    ['Phone call with a Parker representative', 15, 30, 'phone', 2, 7, 20, 15, [60], 'active'])
    assert.deepEqual(call.availability.mon, [['08:30', '18:00']])
    assert.deepEqual(call.availability.sat, [])

    assert.deepEqual((await one('select to_jsonb(a) as a from public.fh_agents a where id = $1', [otherAgent])).a, before, 'another company is untouched')
    // A signed in member who is not an owner or manager of Parker is refused before anything is read.
    await addMember(REAL_PARKER, id(7), 'crew')
    await assert.rejects(asUser(id(7), () => applyData()), e => e.code === '42501')
    assert.deepEqual(await parkerState(), first)
  })

  // The dry run supabase/README.md describes (there also as Parker's owner, with RLS): the file twice in one do
  // block, a report, then a raise that undoes all of it.
  await test("the README dry run for Parker's data reports what it would do and leaves nothing behind", async () => {
    await realParker()
    const before = await parkerState()
    const report = `select jsonb_build_object(
        'prompts', (select jsonb_object_agg(key, md5(system_prompt)) from public.fh_agents
                     where org_id = '${REAL_PARKER}' and key in ('lead_qualifier', 'follow_up', 'client_comms')),
        'workflows', (select jsonb_object_agg(w.key, jsonb_build_object('status', w.status, 'version', v.version,
                         'errors', to_jsonb(public.fh_workflow_validate(v.definition)), 'trigger_types', to_jsonb(w.trigger_types)))
                        from public.fh_workflows w join public.fh_workflow_versions v on v.id = w.active_version_id
                       where w.org_id = '${REAL_PARKER}'),
        'booking_type', (select to_jsonb(b) - 'id' - 'org_id' - 'created_at' - 'updated_at' from public.fh_booking_types b
                          where b.org_id = '${REAL_PARKER}' and b.key = 'phone_call'),
        'settings', (select jsonb_build_object('owner_alert_phone', owner_alert_phone, 'owner_notify_user_ids', owner_notify_user_ids)
                      from public.fh_org_settings where org_id = '${REAL_PARKER}'))`
    let raised
    try {
      await db.exec(`do $dry$ declare r jsonb; begin
        execute $file$${dataSql}$file$;
        execute $file$${dataSql}$file$;
        ${report} into r;
        raise exception 'dry run: %', r;
      end $dry$;`)
    } catch (error) { raised = error }
    assert.match(raised?.message ?? '', /^dry run: /)
    const r = JSON.parse(raised.message.slice('dry run: '.length))
    assert.deepEqual(Object.keys(r.prompts).sort(), ['client_comms', 'follow_up', 'lead_qualifier'])
    assert.deepEqual(Object.fromEntries(Object.entries(r.workflows).map(([k, w]) => [k, [w.status, w.version, w.errors]])), {
      appointment_confirmation: ['paused', 2, []], call_reschedule: ['paused', 1, []], existing_client_request: ['paused', 1, []],
      lead_qualifier_ai: ['paused', 2, []], missed_call_text_back: ['paused', 2, []], speed_to_lead: ['paused', 2, []] })
    assert.equal(r.booking_type.name, 'Phone call with a Parker representative')
    assert.deepEqual(r.settings, { owner_alert_phone: JESSE, owner_notify_user_ids: [REAL_OWNER] })
    assert.deepEqual(await parkerState(), before, 'the raise undid everything')
  })

  await test('the phone call type lists every weekday half hour from 8:30 am to 5:30 pm Central, never in quiet hours', async () => {
    await realParker()
    await applyData()
    const offered = async () => {
      const slots = (await one("select public.fh_booking_slots($1, 'phone_call', (now() at time zone 'America/Chicago')::date + 1, 7) as s", [REAL_KEY])).s.slots
      const local = await rows(`select (s->>'day') as day, extract(isodow from (s->>'start')::timestamptz at time zone 'America/Chicago')::int as dow,
          to_char((s->>'start')::timestamptz at time zone 'America/Chicago', 'HH24:MI') as at
         from jsonb_array_elements($1::jsonb) s order by (s->>'start')::timestamptz`, [JSON.stringify(slots)])
      return Object.entries(local.reduce((m, s) => ({ ...m, [s.day]: { dow: s.dow, at: [...(m[s.day]?.at ?? []), s.at] } }), {}))
    }
    // fh_booking_slots stops listing a day at max_per_day (booked plus listed); 20 lists the whole day.
    const whole = ['08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00', '13:30', '14:00', '14:30',
      '15:00', '15:30', '16:00', '16:30', '17:00', '17:30']
    const days = await offered()
    assert.ok(days.length >= 4, 'about a week of weekdays')
    for (const [, day] of days) {
      assert.ok(day.dow <= 5, 'weekdays only')
      assert.deepEqual(day.at, whole, 'mornings and afternoons, never inside 9 pm to 7 am')
    }
    // Two calls booked on the first day take their own half hours and nothing else.
    const [firstDay] = days[0]
    const typeId = (await one("select id from public.fh_booking_types where org_id = $1 and key = 'phone_call'", [REAL_PARKER])).id
    const client = await addClient({ org: REAL_PARKER, name: 'Booked Twice', phone: '+16155550793' })
    for (const at of ['08:30', '09:00']) {
      await db.query(`insert into public.fh_appointments(org_id, booking_type_id, client_id, start_at, end_at, status, source)
        values ($1, $2, $3, ($4::date + $5::time) at time zone 'America/Chicago', ($4::date + $5::time + interval '15 minutes') at time zone 'America/Chicago', 'booked', 'agent')`,
      [REAL_PARKER, typeId, client, firstDay, at])
    }
    const after = Object.fromEntries(await offered())
    assert.deepEqual(after[firstDay].at, whole.slice(2))
  })

  await test('the free estimate visit lists every weekday hour from 8:30 am to 4:30 pm Central, 9 a day', async () => {
    await realParker()
    await applyData()
    const slots = (await one("select public.fh_booking_slots($1, 'free_estimate', (now() at time zone 'America/Chicago')::date + 2, 7) as s", [REAL_KEY])).s.slots
    const local = await rows(`select (s->>'day') as day, extract(isodow from (s->>'start')::timestamptz at time zone 'America/Chicago')::int as dow,
        to_char((s->>'start')::timestamptz at time zone 'America/Chicago', 'HH24:MI') as at
       from jsonb_array_elements($1::jsonb) s order by (s->>'start')::timestamptz`, [JSON.stringify(slots)])
    const days = Object.values(local.reduce((m, s) => ({ ...m, [s.day]: { dow: s.dow, at: [...(m[s.day]?.at ?? []), s.at] } }), {}))
    assert.ok(days.length >= 4, 'about a week of weekdays')
    for (const day of days) {
      assert.ok(day.dow <= 5, 'weekdays only')
      assert.deepEqual(day.at, ['08:30', '09:30', '10:30', '11:30', '12:30', '13:30', '14:30', '15:30', '16:30'], 'mornings and afternoons, each visit ending by 5:30')
    }
  })

  await test('a website lead gets one owner alert and one first text, and a double submit adds neither', async () => {
    await realParker()
    await applyData()
    await activate()
    const form = { name: 'Mary Smith', phone: '615-555-0700', address: '418 Kingwood Dr, Murfreesboro, TN 37130', message: 'Back deck is rotting' }
    const first = await submit(form, { key: REAL_KEY })
    await runEngine()
    const second = await submit(form, { key: REAL_KEY })
    await runEngine()
    const client = first.client_id
    assert.equal(second.client_id, client)
    assert.deepEqual(await alertBodies(), [
      `New lead: Mary Smith, Murfreesboro.\nBack deck is rotting. From the website. Reply 1 to take this one.\n${linkFor(client)}`])
    const [alert] = await toOwner(REAL_PARKER)
    assert.equal(alert.payload.to, JESSE)
    assert.deepEqual(await rows('select kind, client_id from public.fh_owner_alerts where org_id = $1', [REAL_PARKER]), [{ kind: 'new_lead', client_id: client }],
      'a reply of 1 finds this client')
    assert.deepEqual((await workflowTexts(client)).map(t => [t.body, t.status]), [[
      'Hi Mary, this is Parker Construction Co. We got your request and are glad you reached out. What kind of project are you planning?', 'queued']])
    assert.ok((await tagsOf(client)).includes('agent_lead'))
    const [run, again] = await runsOf('speed_to_lead', client)
    assert.deepEqual([run.status, run.waiting_for_event, run.on_timeout_step_id], ['waiting', 'message.inbound', 'nudge_2'])
    assert.deepEqual([again.status, again.ended_reason], ['completed', 'end'], 'the double submit ends after its alert, which fh_owner_alert folds into the first')
  })

  await test('first texts read naturally for a missing, business or all caps name', async () => {
    await realParker()
    await applyData()
    await activate()
    const cases = [[null, '615-555-0711', 'Hi there'], ['ABC Properties', '615-555-0712', 'Hi there'], ['MARY SMITH', '615-555-0713', 'Hi Mary']]
    for (const [name, phone, greeting] of cases) {
      const { client_id: client } = await submit({ name, phone, message: 'Fence' }, { key: REAL_KEY })
      await runEngine()
      const [text] = await workflowTexts(client)
      assert.ok(text.body.startsWith(`${greeting}, this is Parker Construction Co.`), text.body)
    }
  })

  await test('an office line text: the alert, then the lead qualifier right away, and that first text starts no second run', async () => {
    await realParker()
    await applyData()
    await activate()
    const phone = '+16155550720'
    const { client_id: client } = await one("select * from public.fh_resolve_client($1, $2, null, null, null, 'office_line')", [REAL_PARKER, phone])
    // twilio-sms stores the text (message.inbound) and then opens the lead.
    await inbound(client, 'Do you build fences', REAL_PARKER)
    await capture('office_line', { org: REAL_PARKER, phone, message: 'Do you build fences' })
    await runEngine()
    assert.deepEqual(await alertBodies(), [
      `New lead: ${phone}, town not given.\nDo you build fences. From a text to the office line. Reply 1 to take this one.\n${linkFor(client)}`])
    const runs = await agentRunsFor(client)
    assert.equal(runs.length, 1, 'one lead qualifier run, from speed_to_lead')
    assert.deepEqual([runs[0].mode, runs[0].trigger_kind, runs[0].status], ['auto', 'workflow', 'pending'])
    assert.equal(await count("select 1 from public.fh_outbox where kind = 'agent' and agent_run_id = $1", [runs[0].id]), 1)
    assert.deepEqual(await workflowTexts(client), [], 'no canned text: the lead qualifier answers what they asked')
    // Their next text goes to lead_qualifier_ai (after its one minute wait) and ends speed_to_lead's wait.
    await inbound(client, 'A wood privacy fence, about 200 feet', REAL_PARKER)
    await runEngine()
    assert.equal((await agentRunsFor(client)).length, 1, 'lead_qualifier_ai waits a minute first')
    await minuteLater()
    await runEngine()
    assert.equal((await agentRunsFor(client)).length, 2)
    const [stl] = await runsOf('speed_to_lead', client)
    assert.deepEqual([stl.status, stl.ended_reason], ['cancelled', 'replied'])
    assert.equal((await runsOf('lead_qualifier_ai', client)).length, 1)
  })

  await test('a lead from before go live (Thumbtack) that texts the office line gets no agent and no workflow text', async () => {
    await realParker()
    await applyData()
    await activate()
    const client = await addClient({ org: REAL_PARKER, name: 'Old Tack Lead', phone: '+16155550730' })
    await db.query("insert into public.fh_leads(org_id, user_id, client_id, title, source) values ($1, $2, $3, 'Fence', 'thumbtack')", [REAL_PARKER, REAL_OWNER, client])
    await inbound(client, 'Still interested in that fence', REAL_PARKER)
    await runEngine()
    assert.deepEqual(await agentRunsFor(client), [])
    assert.deepEqual(await workflowTexts(client), [])
    assert.deepEqual(await alertBodies(), [])
  })

  await test("a current client's request alerts the owner and texts nobody", async () => {
    await realParker()
    await applyData()
    await activate()
    const client = await addClient({ org: REAL_PARKER, name: 'Current Client', phone: '+16155550740' })
    await db.query("insert into public.fh_contacts(org_id, client_id, stage) values ($1, $2, 'job')", [REAL_PARKER, client])
    await submit({ name: 'Current Client', phone: '615-555-0740', message: 'Can you add a gate' }, { key: REAL_KEY })
    await runEngine()
    assert.deepEqual(await alertBodies(), [`Request from current client Current Client\nCan you add a gate. From the website.\n${linkFor(client)}`])
    assert.deepEqual(await workflowTexts(client), [])
    assert.deepEqual(await runsOf('speed_to_lead', client), [])
  })

  await test('a booking is confirmed with its time from the database and the owner hears; Jobber visits are left alone', async () => {
    await realParker()
    await applyData()
    await activate()
    const typeOf = async key => (await one('select id from public.fh_booking_types where org_id = $1 and key = $2', [REAL_PARKER, key])).id
    const book = async (client, key, source = 'agent') => (await one(`insert into public.fh_appointments(org_id, booking_type_id, client_id, start_at, end_at, status, source)
      values ($1, $2, $3, $4::timestamptz, $4::timestamptz + interval '15 minutes', 'booked', $5) returning id`,
    [REAL_PARKER, await typeOf(key), client, await tomorrowAt('10:00'), source])).id
    const caller = await addClient({ org: REAL_PARKER, name: 'Mary Smith', phone: '+16155550750' })
    await db.query("insert into public.fh_leads(org_id, user_id, client_id, title, notes, source) values ($1, $2, $3, 'Deck repair', 'Back deck is rotting', 'website')",
      [REAL_PARKER, REAL_OWNER, caller])
    const call = await book(caller, 'phone_call')
    const visitor = (await one('insert into public.fh_clients(org_id, user_id, name, phone, address) values ($1, $2, $3, $4, $5) returning id',
      [REAL_PARKER, REAL_OWNER, 'Joe Visit', '+16155550751', '12 Oak St, Smyrna, TN 37167'])).id
    const visit = await book(visitor, 'free_estimate')
    const mirrored = await addClient({ org: REAL_PARKER, name: 'Jobber Visit', phone: '+16155550752' })
    await book(mirrored, 'free_estimate', 'jobber')
    await runEngine()
    const at = await startLocal(call)
    assert.deepEqual((await workflowTexts(caller)).map(t => [t.body, t.status]), [[
      `You are all set. A Parker representative will call you ${at} from this number. Reply here if you need a different time.`, 'queued']])
    assert.deepEqual((await workflowTexts(visitor)).map(t => t.body), [
      `You are all set. A Parker representative will come out ${await startLocal(visit)} for your free estimate visit. Reply here if you need a different time.`])
    assert.deepEqual(await workflowTexts(mirrored), [], "Jobber's own visit")
    assert.deepEqual((await alertBodies()).sort(), [
      `Call booked: Mary Smith ${at}.\nBack deck is rotting.\n${linkFor(caller)}`,
      `Visit booked: Joe Visit ${await startLocal(visit)}, Smyrna.\nNo message yet.\n${linkFor(visitor)}`,
    ].sort())
  })

  await test('a missed call: a stranger gets the text back and alerts nobody, someone known alerts the owner, 629 gets nothing', async () => {
    await realParker()
    await applyData()
    await activate()
    const called = async (phone, status) => {
      const { client_id: client } = await one("select * from public.fh_resolve_client($1, $2, null, null, null, 'call')", [REAL_PARKER, phone])
      await db.query("select public.fh_emit_event($1, 'call.inbound', $2, null, $3::jsonb, 'voice', null)",
        [REAL_PARKER, client, JSON.stringify({ channel: 'call', call_status: status })])
      return client
    }
    const missed = 'Hi, this is Parker Construction Co. Sorry we missed your call. What can we help you with? Just reply here.'
    const stranger = await called('+16155550760', 'canceled')
    await db.query("insert into public.fh_subs(user_id, org_id, name, phone) values ($1, $2, 'Synthetic Framing', '615-555-0761')", [REAL_OWNER, REAL_PARKER])
    const sub = await called('+16155550761', 'no-answer')
    const answered = await called('+16155550762', 'completed')
    const owner = await called(JESSE, 'no-answer')
    await runEngine()
    assert.deepEqual((await workflowTexts(stranger)).map(t => t.body), [missed], 'canceled counts as missed')
    assert.deepEqual((await workflowTexts(sub)).map(t => t.body), [missed], 'known parties still get it')
    assert.deepEqual(await workflowTexts(answered), [])
    assert.deepEqual(await workflowTexts(owner), [], 'never a text back to the owner')
    assert.deepEqual(await alertBodies(), [`Missed call from +16155550761\nThey got the text back. Call +16155550761 when you are free.\n${linkFor(sub)}`])
  })

  await test('a missed booked call starts the lead qualifier with the time in its instructions, unless the owner has it', async () => {
    await realParker()
    await applyData()
    await activate()
    const typeId = (await one("select id from public.fh_booking_types where org_id = $1 and key = 'phone_call'", [REAL_PARKER])).id
    const missedCall = async (name, phone) => {
      const client = await addClient({ org: REAL_PARKER, name, phone })
      const appt = (await one(`insert into public.fh_appointments(org_id, booking_type_id, client_id, start_at, end_at, status, source)
        values ($1, $2, $3, now() - interval '5 minutes', now() + interval '10 minutes', 'booked', 'agent') returning id`, [REAL_PARKER, typeId, client])).id
      await db.query("select public.fh_emit_event($1, 'call.bridge_missed', $2, null, $3::jsonb, 'voice', null)",
        [REAL_PARKER, client, JSON.stringify({ appointment_id: appt, client_id: client, call_status: 'no-answer' })])
      return { client, appt }
    }
    const lead = await missedCall('Mary Smith', '+16155550770')
    const handled = await missedCall('Owner Has It', '+16155550771')
    await db.query("select public.fh_tag_add($1, $2, 'owner_handling', 'manual')", [REAL_PARKER, handled.client])
    await runEngine()
    const runs = (await agentRunsFor(lead.client)).filter(r => r.input.instructions)
    assert.equal(runs.length, 1)
    assert.equal(runs[0].mode, 'auto')
    assert.equal(runs[0].input.instructions, `Our phone call with this lead ${await startLocal(lead.appt)} did not connect. `
      + 'Apologize briefly in one short sentence without saying why, then offer two or three of the AVAILABLE CALL TIMES for a new call.')
    assert.deepEqual((await agentRunsFor(handled.client)).filter(r => r.input.instructions), [])
  })

  await test('the data file refuses to run before the render context migration', async () => {
    await realParker()
    const before = await parkerState()
    await db.exec('alter function public.fh_town_from_address(text) rename to fh_town_from_address_hidden')
    try {
      await assert.rejects(applyData(), /20261202090000/)
    } finally {
      await db.exec('alter function public.fh_town_from_address_hidden(text) rename to fh_town_from_address')
    }
    assert.deepEqual(await parkerState(), before)
  })

  await test("Parker's owner, signed in under RLS, applies the file and runs the README dry run", async () => {
    await realParker()
    const before = await parkerState()
    let raised
    try {
      await db.exec(`do $dry$ declare r jsonb; begin
        perform set_config('request.jwt.claims', '{"sub":"${REAL_OWNER}","role":"authenticated"}', true);
        perform set_config('request.jwt.claim.sub', '${REAL_OWNER}', true);
        set local role authenticated;
        execute $file$${dataSql}$file$;
        execute $file$${dataSql}$file$;
        reset role;
        select jsonb_build_object(
          'versions', (select jsonb_object_agg(w.key, v.version) from public.fh_workflows w join public.fh_workflow_versions v on v.id = w.active_version_id where w.org_id = '${REAL_PARKER}'),
          'published_by', (select jsonb_agg(distinct v.published_by) from public.fh_workflow_versions v where v.org_id = '${REAL_PARKER}' and v.published_at > now() - interval '1 hour' and v.published_by is not null),
          'paused', (select bool_and(status = 'paused') from public.fh_workflows where org_id = '${REAL_PARKER}'),
          'no_dashes', (select bool_and((guardrails->>'no_dashes')::boolean) from public.fh_agents where org_id = '${REAL_PARKER}'),
          'phone_call', (select count(*) from public.fh_booking_types where org_id = '${REAL_PARKER}' and key = 'phone_call'),
          'alert_phone', (select owner_alert_phone from public.fh_org_settings where org_id = '${REAL_PARKER}')) into r;
        raise exception 'dry run: %', r;
      end $dry$;`)
    } catch (error) { raised = error }
    assert.match(raised?.message ?? '', /^dry run: /, raised?.message)
    assert.deepEqual(JSON.parse(raised.message.slice('dry run: '.length)), {
      versions: { appointment_confirmation: 2, call_reschedule: 1, existing_client_request: 1, lead_qualifier_ai: 2, missed_call_text_back: 2, speed_to_lead: 2 },
      published_by: [REAL_OWNER], paused: true, no_dashes: true, phone_call: 1, alert_phone: JESSE })
    assert.deepEqual(await parkerState(), before, 'the raise undid everything')
    // And for real, twice, as the owner.
    await asUser(REAL_OWNER, () => applyData())
    const first = await parkerState()
    await asUser(REAL_OWNER, () => applyData())
    assert.deepEqual(await parkerState(), first)
    assert.equal(first.settings.owner_alert_phone, JESSE)
    assert.ok(first.workflows.every(w => w.status === 'paused'))
  })

  await test('a client the owner took over who sends a new request still alerts the owner, and nothing else happens', async () => {
    await realParker()
    await applyData()
    await activate()
    const client = await addClient({ org: REAL_PARKER, name: 'Owner Has It', phone: '+16155550790' })
    await db.query("select public.fh_tag_add($1, $2, 'owner_handling', 'manual')", [REAL_PARKER, client])
    await submit({ name: 'Owner Has It', phone: '615-555-0790', message: 'One more thing, a gate too' }, { key: REAL_KEY })
    await runEngine()
    assert.deepEqual(await alertBodies(), [`New lead: Owner Has It, town not given.\nOne more thing, a gate too. From the website. Reply 1 to take this one.\n${linkFor(client)}`])
    assert.deepEqual(await workflowTexts(client), [])
    assert.deepEqual(await agentRunsFor(client), [])
    assert.ok(!(await tagsOf(client)).includes('agent_lead'))
    const [run] = await runsOf('speed_to_lead', client)
    assert.deepEqual([run.status, run.ended_reason], ['completed', 'end'])
  })

  await test('a burst of texts to lead_qualifier_ai becomes one run and one agent reply that sees them all', async () => {
    await realParker()
    await applyData()
    await activate()
    const client = await addClient({ org: REAL_PARKER, name: 'Burst Texter', phone: '+16155550791' })
    await db.query("insert into public.fh_leads(org_id, user_id, client_id, title, source) values ($1, $2, $3, 'Fence', 'website')", [REAL_PARKER, REAL_OWNER, client])
    await db.query("select public.fh_tag_add($1, $2, 'agent_lead', 'workflow')", [REAL_PARKER, client])
    await inbound(client, 'Hi, about the fence', REAL_PARKER)
    await runEngine()
    await inbound(client, 'It is about 200 feet, wood', REAL_PARKER)
    await runEngine()
    assert.equal((await runsOf('lead_qualifier_ai', client)).length, 1, 'the waiting run keeps the second text from starting another')
    assert.deepEqual(await agentRunsFor(client), [], 'nothing answers before the minute is up')
    await minuteLater()
    await runEngine()
    const runs = await agentRunsFor(client)
    assert.equal(runs.length, 1)
    assert.equal(runs[0].mode, 'auto')
    assert.equal((await runsOf('lead_qualifier_ai', client))[0].status, 'completed')
    // A text after that starts a new run.
    await inbound(client, 'Any day next week works', REAL_PARKER)
    await runEngine()
    await minuteLater()
    await runEngine()
    assert.equal((await agentRunsFor(client)).length, 2)
  })

  await test('a second request during the four hour wait alerts the owner once more, with no second canned text and no second nudge chain', async () => {
    await realParker()
    await applyData()
    await activate()
    const form = { name: 'Mary Smith', phone: '615-555-0794', message: 'Back deck is rotting' }
    const { client_id: client } = await submit(form, { key: REAL_KEY })
    await runEngine()
    await alertSentLongAgo(REAL_PARKER)
    await submit({ ...form, message: 'Also the front steps' }, { key: REAL_KEY })
    await runEngine()
    const bodies = await alertBodies()
    assert.equal(bodies.length, 2)
    assert.match(bodies[1], /^New lead: Mary Smith, town not given\.\nAlso the front steps\. From the website\./)
    assert.equal((await workflowTexts(client)).length, 1, 'one canned first text')
    const [first, second] = await runsOf('speed_to_lead', client)
    assert.deepEqual([first.status, first.waiting_for_event], ['waiting', 'message.inbound'], 'the first run still waits')
    assert.deepEqual([second.status, second.ended_reason], ['completed', 'end'], 'the second ends after the alert: no nudges of its own')
  })

  await test('a repeat request after the first run ended alerts the owner again but sends no second canned text', async () => {
    await realParker()
    await applyData()
    await activate()
    const form = { name: 'Mary Smith', phone: '615-555-0792', message: 'Back deck is rotting' }
    const { client_id: client } = await submit(form, { key: REAL_KEY })
    await runEngine()
    await inbound(client, 'Thanks, call me anytime', REAL_PARKER)
    await runEngine()
    assert.equal((await runsOf('speed_to_lead', client))[0].ended_reason, 'replied')
    await alertSentLongAgo(REAL_PARKER)
    await submit({ ...form, message: 'Also the front steps' }, { key: REAL_KEY })
    await runEngine()
    assert.equal((await alertBodies()).length, 2, 'the owner hears about the new request')
    assert.match((await alertBodies())[1], /^New lead: Mary Smith, town not given\.\nAlso the front steps\. From the website\. Reply 1 to take this one\./, 'what they said this time')
    assert.deepEqual((await workflowTexts(client)).map(t => t.body), [
      'Hi Mary, this is Parker Construction Co. We got your request and are glad you reached out. What kind of project are you planning?'])
    const runs = await runsOf('speed_to_lead', client)
    assert.equal(runs.length, 2)
    assert.deepEqual([runs[1].status, runs[1].ended_reason], ['completed', 'end'], 'a repeat request gets the alert only, no nudges')
  })

  await test('an opted out person who fills out the form: the owner hears, they get nothing', async () => {
    await realParker()
    await applyData()
    await activate()
    const client = await addClient({ org: REAL_PARKER, name: 'Stop Texting', phone: '+16155550780' })
    await db.query("select public.fh_consent_set($1, $2, 'sms', 'opted_out', 'sms_stop')", [REAL_PARKER, client])
    await submit({ name: 'Stop Texting', phone: '615-555-0780', message: 'Need a fence', sms_consent: 'yes' }, { key: REAL_KEY })
    await runEngine()
    assert.equal((await alertBodies()).length, 1)
    assert.deepEqual((await workflowTexts(client)).map(t => [t.status, t.hold_reason]), [['held', 'opted_out']])
  })

  // ------------------------------------------------------------------ 20261202091000: resync and agent bookings
  // Each check applies the file again: checks above apply 20261201093000 and 20261201094000 again, which put their own bodies back.
  await test('the resync and booking migration names no removing statement, applies twice, and keeps its grants', async () => {
    assert.ok(resyncFix, `${RESYNC} exists`)
    assert.ok(!/drop|delet|truncat/i.test(resyncFix), 'no removing word anywhere, not even in a comment')
    await db.exec(resyncFix)
    await db.exec(resyncFix)
    const grants = async fn => one(`select has_function_privilege('anon', 'public.${fn}', 'execute') as anon,
      has_function_privilege('authenticated', 'public.${fn}', 'execute') as authed, has_function_privilege('service_role', 'public.${fn}', 'execute') as service`)
    assert.deepEqual(await grants('fh_gcal_resync(uuid)'), { anon: false, authed: false, service: true })
    assert.deepEqual(await grants('fh_agent_run_approve(uuid, text, text)'), { anon: false, authed: true, service: true })
    assert.deepEqual(await grants('fh_leads_end_nudges()'), { anon: false, authed: false, service: true })
    assert.equal(await count("select 1 from pg_trigger where tgrelid = 'public.fh_leads'::regclass and tgname = 'fh_leads_end_nudges'"), 1, 'one trigger after two applies')
  })

  await test('a reconnect also queues every cancelled or moved appointment whose event is still on Google, so it comes off; past events stay as they are', async () => {
    await db.exec(resyncFix)
    const integ = await connectCalendar()
    const call = await bookingType('phone_call', 'phone')
    const ref = (apptId, status = 'confirmed', integration = integ) => db.query(`insert into public.fh_external_refs(integration_id, org_id, entity, external_id, local_table, local_id, raw)
      values ($1, $2, 'gcal_event', $3, 'fh_appointments', $4, $5::jsonb)`, [integration, PARKER, `fh${String(apptId).replaceAll('-', '')}`, apptId, JSON.stringify({ status })])
    const at = async (name, phone, startsIn, status = 'booked') => {
      const appt = await appointment(await addClient({ name, phone }), call, { startsIn })
      if (status !== 'booked') await db.query('update public.fh_appointments set status = $2 where id = $1', [appt, status])
      return appt
    }
    const future = await at('Future One', '+16155550941', '1 day')
    const cancelledLive = await at('Cancelled Live', '+16155550942', '2 days', 'cancelled')
    await ref(cancelledLive)
    const cancelledGone = await at('Cancelled Gone', '+16155550943', '3 days', 'cancelled')
    await ref(cancelledGone, 'cancelled')
    const pastLive = await at('Past Live', '+16155550944', '-2 days', 'completed')
    await ref(pastLive)
    const noRef = await at('Cancelled No Event', '+16155550945', '4 days', 'cancelled')
    // A reference from another connection (an old one) is not this calendar's.
    const oldCalendar = (await one(`insert into public.fh_integrations(user_id, org_id, provider, status) values ($1, $2, 'google_calendar', 'disconnected') returning id`,
      [OWNER, OTHER])).id
    const otherRef = await at('Old Calendar', '+16155550946', '5 days', 'cancelled')
    await ref(otherRef, 'confirmed', oldCalendar)
    // Every write so far went to Google or was lost while disconnected: start clean.
    await db.query("update public.fh_outbox set status = 'done' where kind = 'gcal_event'")
    const resync = async () => (await one('select public.fh_gcal_resync($1) as n', [PARKER])).n
    const pastCancelled = await at('Past Cancelled', '+16155550947', '-3 days', 'cancelled')
    await ref(pastCancelled)
    const movedLive = await at('Moved Live', '+16155550948', '-1 day', 'rescheduled')
    await ref(movedLive)
    await db.query("update public.fh_outbox set status = 'done' where kind = 'gcal_event'")
    assert.equal(await resync(), 4)
    const queued = (await gcalJobs()).filter(j => j.status === 'queued')
    assert.deepEqual(queued.map(j => j.payload.appointment_id).sort(), [future, cancelledLive, pastCancelled, movedLive].sort())
    assert.ok(!queued.some(j => [cancelledGone, noRef, otherRef, pastLive].includes(j.payload.appointment_id)),
      'a past event that still stands is never written again or brought back')
    // Their delays keep a second apart, after the live ones.
    const due = queued.map(j => Date.parse(j.next_attempt_at)).sort((a, b) => a - b)
    assert.ok(due.slice(1).every((d, k) => d - due[k] >= 900), 'a second apart')
    assert.equal(await resync(), 0, 'twice queues nothing more')
  })

  await test("an agent booking retires the pipeline row fh_book_appointment opened for it; a client's own lead or quote row stays", async () => {
    await db.exec(resyncFix)
    await bookingType('phone_call', 'phone')
    const fresh = await addClient({ name: 'Fresh Lead', phone: '+16155550951' })
    const run = await proposedBooking(fresh, 'phone_call', await tomorrowAt('10:00'))
    await approve(run)
    const appt = await one("select a.contact_id from public.fh_appointments a where a.client_id = $1", [fresh])
    const made = await one('select id, stage, source from public.fh_contacts where client_id = $1', [fresh])
    assert.deepEqual([made.id, made.stage, made.source], [appt.contact_id, 'moved_lead', 'booking_page'], 'kept, linked, and left out of every list')
    assert.equal(await count('select 1 from public.fh_contacts where client_id = $1', [fresh]), 1)

    const quoted = await addClient({ name: 'Quoted Client', phone: '+16155550952' })
    const quote = (await one("insert into public.fh_contacts(org_id, client_id, stage, source) values ($1, $2, 'quote', 'website') returning id", [PARKER, quoted])).id
    await approve(await proposedBooking(quoted, 'phone_call', await tomorrowAt('11:00')))
    assert.equal((await one('select stage from public.fh_contacts where id = $1', [quote])).stage, 'quote', 'a row the client already had is untouched')
    assert.equal((await one('select contact_id from public.fh_appointments where client_id = $1', [quoted])).contact_id, quote)

    // The booking page itself is unchanged: its first booking still opens a lead row.
    const page = (await one("select public.fh_book_appointment('pk-parker', 'phone_call', $1, 'Page Person', '+16155550953') as r", [await tomorrowAt('12:00')])).r
    assert.equal((await one('select stage from public.fh_contacts where client_id = $1', [page.client_id])).stage, 'lead')
  })

  await test("a lead that closes ends that client's waiting speed_to_lead runs, so no nudge follows it", async () => {
    await db.exec(resyncFix)
    await realParker()
    await applyData()
    await activate()
    const { client_id: client, lead_id: lead } = await submit({ name: 'Mary Smith', phone: '615-555-0796', message: 'Back deck is rotting' }, { key: REAL_KEY })
    await runEngine()
    const [run] = await runsOf('speed_to_lead', client)
    assert.deepEqual([run.status, run.waiting_for_event, run.context.event.lead_id], ['waiting', 'message.inbound', lead])
    // Another open lead of the same client closing is not this run's lead: the run keeps waiting.
    const other = (await one("insert into public.fh_leads(org_id, user_id, client_id, title, source) values ($1, $2, $3, 'Fence', 'thumbtack') returning id",
      [REAL_PARKER, REAL_OWNER, client])).id
    await db.query("update public.fh_leads set status = 'lost' where id = $1", [other])
    assert.equal((await runsOf('speed_to_lead', client))[0].status, 'waiting')
    await db.query("update public.fh_leads set status = 'quoted' where id = $1", [lead])
    const [after] = await runsOf('speed_to_lead', client)
    assert.deepEqual([after.status, after.ended_reason], ['cancelled', 'lead closed'])
    // The four hours pass: no nudge goes out.
    await db.query("update public.fh_workflow_runs set wait_until = now() - interval '1 second' where client_id = $1 and status = 'waiting'", [client])
    await runEngine()
    assert.equal((await workflowTexts(client)).length, 1, 'only the first text')
    assert.equal((await rows("select 1 from public.fh_workflow_run_events where run_id = $1 and step_type = 'cancel'", [run.id])).length, 1)
  })

  await test('a closing lead ends nothing for a workflow that did not ask for it, and a lead that was not open ends nothing', async () => {
    await db.exec(resyncFix)
    await realParker()
    await applyData()
    await activate()
    // Without stop_when_lead_closes in its version, nothing changes.
    await db.query(`update public.fh_workflow_versions v set definition = jsonb_set(v.definition, '{settings,stop_when_lead_closes}', 'false')
      from public.fh_workflows w where w.id = v.workflow_id and w.key = 'speed_to_lead' and w.org_id = $1`, [REAL_PARKER])
    const { client_id: client, lead_id: lead } = await submit({ name: 'Mary Smith', phone: '615-555-0797', message: 'Fence' }, { key: REAL_KEY })
    await runEngine()
    await db.query("update public.fh_leads set status = 'lost' where id = $1", [lead])
    assert.equal((await runsOf('speed_to_lead', client))[0].status, 'waiting')
    // A lead that was not open, or that stays open, ends nothing either.
    await db.query(`update public.fh_workflow_versions v set definition = jsonb_set(v.definition, '{settings,stop_when_lead_closes}', 'true')
      from public.fh_workflows w where w.id = v.workflow_id and w.key = 'speed_to_lead' and w.org_id = $1`, [REAL_PARKER])
    await db.query("update public.fh_leads set status = 'quoted' where id = $1", [lead])
    await db.query("update public.fh_leads set title = 'Fence, 200 feet' where id = $1", [lead])
    assert.equal((await runsOf('speed_to_lead', client))[0].status, 'waiting')
  })

  await test('a client first booked on the booking page keeps that lead row when an agent books them another type', async () => {
    await db.exec(resyncFix)
    await bookingType('phone_call', 'phone')
    await bookingType('free_estimate', 'at_client_address', { minutes: 60 })
    const page = (await one("select public.fh_book_appointment('pk-parker', 'free_estimate', $1, 'Page First', '+16155550954') as r", [await tomorrowAt('09:00')])).r
    const pageRow = await one('select id, stage, source from public.fh_contacts where client_id = $1', [page.client_id])
    assert.deepEqual([pageRow.stage, pageRow.source], ['lead', 'booking_page'])
    await approve(await proposedBooking(page.client_id, 'phone_call', await tomorrowAt('13:00')))
    assert.equal((await one('select stage from public.fh_contacts where id = $1', [pageRow.id])).stage, 'lead', 'the booking page row is not the one the agent booking opened')
    assert.equal(await count('select 1 from public.fh_contacts where client_id = $1', [page.client_id]), 1)
    const call = await one("select a.contact_id from public.fh_appointments a join public.fh_booking_types t on t.id = a.booking_type_id where a.client_id = $1 and t.key = 'phone_call'", [page.client_id])
    assert.equal(call.contact_id, pageRow.id)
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
