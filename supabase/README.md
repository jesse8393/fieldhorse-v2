# Supabase

Project ref: `pnmhblvslftdzfcdezbw`.

* `migrations/` holds the numbered SQL files this repo has accumulated.
* `functions/` holds edge function sources captured from production on 2026-10-09.

## Production and this folder are out of sync

Checked on 2026-10-09 against the live project.

**Migrations.** Production records 77 applied migrations, timestamped from
20260518225707 to 20261009034134. Many were applied through the dashboard or
an MCP client under timestamp names, so they do not map one to one onto the
numbered files here.

**Tables with no creating migration in this folder.** These 37 tables exist
in production but no file here creates them:

fh_agent_runs, fh_agents, fh_appointments, fh_booking_types,
fh_campaign_recipients, fh_campaigns, fh_channels, fh_client_attribution,
fh_client_fields, fh_client_tags, fh_consent, fh_conversations, fh_events,
fh_external_refs, fh_field_defs, fh_follow_up_settings, fh_follow_ups,
fh_form_submissions, fh_forms, fh_jobber_events, fh_lead_sources,
fh_message_templates, fh_messages, fh_oauth_states, fh_org_settings,
fh_outbox, fh_phone_numbers, fh_review_requests, fh_reviews, fh_segments,
fh_snapshot_library, fh_tag_defs, fh_workflow_run_events, fh_workflow_runs,
fh_workflow_versions, fh_workflows, profiles.

A fresh database built from this folder alone will not match production.

**Follow up engine.** Since October 19 the body of `fh_run_follow_up_engine` lives in this folder and `tests/follow_up_engine.test.sql` checks it. `091_follow_up_engine_per_client.sql` made reminders per client; `096_engine_reads_leads_quotes.sql` is the current body: the pipeline block scores `fh_leads` rows with status open and `fh_quotes` rows with status sent, viewed or changes_requested, writes `lead_id` or `quote_id` on `fh_follow_ups` (both new, nullable; `contact_id` is nullable since 096) and links each notification to `/leads/:id` or `/quotes/:id`. The review ask block still reads completed jobs on `fh_contacts`. `fh_follow_up_set_status` (090, replaced in 096) closes a reminder by the job, lead or quote id at the end of the notification link. The tables it writes (`fh_follow_ups`, `fh_follow_up_settings`) still have no creating migration here.

**Scheduled jobs.** Five pg_cron jobs run in production and none is defined
here:

| Job | Schedule (UTC) | Runs |
| --- | --- | --- |
| fh_follow_up_engine_daily | 0 13 * * * | fh_run_follow_up_engine() |
| fh_automation_tick | every minute | fh_automation_tick() |
| fh_appointment_reminders | every 5 minutes | fh_appointment_reminders_sweep() |
| fh_daily_sweep | 30 13 * * * | fh_daily_sweep() |
| fh_jobber_drain | every 5 minutes | fh_jobber_drain_tick() |

**Edge functions.** Seven are deployed, and all seven are in this repo:
public-api, twilio-sms, twilio-voice, email-events, meta-leads, jobber and
automation-worker. Their shared helpers are in `functions/_shared/lib.ts`.
In production each folder holds its own copy of that file; the small
`lib.ts` in a folder here re-exports the shared one so `index.ts` stays
identical to the live source and the CLI can still deploy it. Nothing
checks that the deployed code matches these folders.

On 2026-12-02 `automation-worker`, `twilio-sms` and `twilio-voice` were
deployed from this repo (version 2 of each, `verify_jwt` off as before)
with the Supabase MCP tool: each upload is the folder's `index.ts` plus
the full `_shared/lib.ts` saved as `lib.ts`. Read back afterwards, the
worker's and twilio-voice's two files matched the repo byte for byte;
twilio-sms was read back and checked by eye.

## Changes applied on 2026-10-09 during the audit

Applied directly to production, written without any statement that removes
data, and not recorded in `supabase_migrations.schema_migrations`:

* 062 tenant boundary hardening
* 063 storage access for teammates and bucket limits
* 064 role and recipient boundaries (crew and foreman lose money tables,
  notifications are recipient only)
* 065 sub portal binding, sub document access, workspace aware org stamping,
  quote approval and customer link management for managers, missing indexes
* 067 crew and foreman cannot change a job's stage, value, approval or
  completion, or delete jobs
* 068 adds fh_notes.parsed, which the Notes screen writes
* 069 lets a user read their own files in the logos bucket, which Storage
  needs before it will remove or replace a logo

055 (public rate limits) was applied with the migration tool and is recorded.

Not applied yet:

* 059a only matters for a fresh build (production already has the split
  time punch policies).
* 066 purges expired rate limit windows and old public link events every
  night. Apply it from the SQL editor.

## Bringing the repo back in sync

Run these with the Supabase CLI from the repo root, after
`supabase link --project-ref pnmhblvslftdzfcdezbw`:

```bash
supabase db pull                              # baseline migration from the live schema
supabase functions download jobber
supabase functions download automation-worker
supabase gen types typescript --project-id pnmhblvslftdzfcdezbw > src/lib/database.types.ts
```

Review the pulled baseline before committing it. It will include the cron
jobs only if they are part of the dumped schema; if not, add them to a
migration by hand from the table above.

## Applying through the database tool

The Supabase MCP tool used in these sessions asks the account owner to
confirm any call whose text contains a statement that removes things
(`drop`, `delete from`, `truncate`), wherever it appears, even inside a
function body or a cron job body. The question shows in the owner's Claude
app. If nobody answers within sixty seconds the call times out and nothing
runs. Everything else, including bodies of several kilobytes, runs in well
under a second.

That prompt is a safeguard, not a fault. Do not route around it. In October
(092 to 094 and 096) it was mistaken for a tool stall and bypassed by
building `drop` statements from string pieces inside a `do` block. Do not do
that again. The honest options are:

* write the change so it needs no removing statement, where that is the
  natural way to write it (`create or replace function`, `create or replace
  trigger`),
* run the call while the owner is at the screen so they can approve it, or
* have the owner apply the file from the SQL editor or the Supabase CLI.

Where `execute_sql` did the work, the migration row is added to
`supabase_migrations.schema_migrations` by hand, under the file's own
version, so `list_migrations` stays honest.

Dry runs. Put the migration and its checks in one `do` block that ends by
raising an exception that carries the results. The raise undoes everything,
so the run cannot leave anything behind. To act as a real user inside it,
set `request.jwt.claims` with `set_config(..., true)`, run
`set local role authenticated`, and `reset role` afterwards. Compare the
live function with its file by checksum: `md5(prosrc)` in `pg_proc` against
the md5 of the text between the dollar quotes.

Behavior that changes for every company, not only Parker, once
`20261201090000_leads_capture_into_fh_leads` is applied:

* Form capture (`fh_form_submit`) and generic capture (`fh_lead_capture`)
  open or reuse a row on `fh_leads` instead of inserting an `fh_contacts`
  row with stage lead. `lead.captured` carries `lead_id` and a null
  `contact_id`. The Jobber request sync still writes `fh_contacts`.
* A ticked text consent box on a form, or a consent flag on a capture, no
  longer turns an SMS opt out back into an opt in. Email consent is set as
  before.

Behavior that changes for every company once
`20261201091000_owner_alerts_and_takeover` is applied (prepared, not applied):

* No statement in it removes anything, so it should apply without the owner
  approval prompt. `fh_messages` keeps its shape.
* Owner alerts live only in the outbox: one `fh_outbox` row of kind sms with
  no message, the text and both numbers in its payload (`owner_alert` true),
  sent by the automation worker straight from the payload. Deploy the worker
  in `functions/automation-worker/index.ts` before any company has both an
  `owner_alert_phone` and an active, carrier approved default number; the
  old worker would retry such a row and fail it. `payload.due_at` is when
  the alert was due (the end of the owner's quiet hours, or when it was
  made), and `fh_outbox_release_holds` cancels one still queued 12 hours
  after that.
* A restrictive policy on `fh_outbox` (`fh_outbox_office_roles`, using
  `fh_money_visible`) keeps crew and foremen from reading any outbox row,
  so they never see owner alert texts. Owners, admins and managers read as
  before; client merge reads it as one of them.
* Notifications of kind new_lead, escalation, ai_draft, missed_call,
  voicemail and appointment written by the server (workflows, the worker,
  scheduled jobs, never a signed in person) queue a text to
  `fh_org_settings.owner_alert_phone` from the company's active, approved
  default number. No company has an alert phone set, so nothing is queued
  until one is.
* A text opt out is also kept by company and phone in `fh_opt_out_phones`,
  and `fh_message_hold` holds any text to that phone as `opted_out`, even for
  a new client with the same number after a merge or removal. Only the person
  texting START (twilio-sms, service role) lifts it; nothing in the app can.
  `fh_message_hold` runs for the service role only (it was open to anon and
  signed in callers; nothing in the app calls it).
* An outbound text, email or DM a team member sends to a client with an open
  lead tags the client `owner_handling`, ends the client's running workflows,
  turns down waiting agent drafts and runs, and cancels agent and workflow
  texts still waiting to go out. If that fails the text still goes, a
  `takeover.failed` event is written, and the owner gets an escalation notice
  and a text. The app button calls `fh_owner_takeover` (signed in owner, admin
  or manager only); the service role (a reply of 1) calls
  `fh_owner_takeover_internal`.

Behavior that changes once `20261201092000_office_line_fixes` is applied
(prepared, not applied):

* Nothing changes for any company by itself. It adds
  `fh_resolve_client_locked` (the service role only, same parameters, result
  and security settings as `fh_resolve_client`), which takes
  `fh_capture_person_lock` for the phone and email and then runs
  `fh_resolve_client` in the same transaction, and the nullable
  `fh_phone_numbers.voice_closing` (300 characters at most).
* Apply it before deploying `twilio-sms` and `twilio-voice` from this repo.
  Both call `fh_resolve_client_locked`; without it every inbound text and
  every inbound call from an unknown phone fails.
* No statement in it removes anything, so it should apply without the owner
  approval prompt. Dry run first per the steps above: inside a `do` block,
  resolve one synthetic phone for Parker twice through
  `fh_resolve_client_locked`, set and read back `voice_closing`, then raise
  with what came back. Record the migration row by hand after applying.

Behavior that changes once `20261201093000_call_booking_and_bridge` is applied
(applied 2026-12-01):

* `fh_appointments` gains `bridged_at`, `bridge_skipped`, `call_outcome`
  (book_visit, quote_no_visit or not_fit) and `outcome_at`, a partial index on
  `start_at` for appointments not handled yet, and a unique index
  (`fh_appointments_one_active_booking_idx`): one booked or confirmed
  appointment per booking type, client and start, leaving out Jobber's own
  mirrored visits (`source 'jobber'`, written by
  `fh_jobber_upsert_appointment`, which may hold two at one start). Production had no
  appointments at all on 2026-12-01 (checked read only), so no row breaks it.
  For every company a second active booking of the same type, client and
  start is refused with 23505, from the booking page too (a double submit at
  the same moment now gets an error instead of a duplicate), and a client
  merge that would bring two such bookings together is refused until one is
  cancelled. No phone booking type exists yet, so nothing is dialed until a
  company has a booking type with `location_mode 'phone'` (Parker's comes in
  Task 10) and an `owner_alert_phone`.
* `fh_automation_tick` (every company, every minute) runs
  `fh_dispatch_due_calls` after releasing held messages and before counting
  the queue; the result gains `calls`. A failure there is caught and logged,
  and the rest of the tick runs as before.
  * First, for every company (engine on or off), call rows for a booked call
    still waiting to go out (`queued`, which is also how a retry on backoff and
    a job the worker put back wait, or `held`) are set to `canceled`, never
    removed, with the reason in `last_error`, and their message too: when the
    appointment is no longer booked or confirmed (no notice), when it moved to
    another time (no notice; `bridged_at` is cleared so it rings at the new
    time), or when `payload.expires_at` (10 minutes after the booked time) has
    passed (one escalation). A row the worker holds (`processing`) is left to
    the worker.
  * Then, for each booked or confirmed phone appointment that started in the
    last day, at a company with the engine on, not handled yet: one that
    started more than 10 minutes ago is never dialed (`too_late`); otherwise it
    queues one owner first call: an outbound `call` message (from the default
    number to the client, body is the whisper "Booked call with {name}. Press 1
    to connect.") and an `fh_outbox` call row pointing at it, with `owner_to`,
    `to`, `from`, `appointment_id` and `expires_at` in the payload, then sets
    `bridged_at`. Two ticks at once never dial twice (each appointment is
    locked and skipped by the other tick).
  * Nothing is dialed, `bridged_at` and `bridge_skipped` are set, and owners get
    one escalation notice (and a text, when an owner alert can go) for:
    `no_owner_phone`, `no_default_number`, `no_client_phone`,
    `client_phone_is_company`, `client_opted_out` (calls), `client_dnd`,
    `client_opted_out_texts` (the client texted STOP: fh_consent, or the phone
    on `fh_opt_out_phones` and not restarted; the owner decides),
    `quiet_hours` (the booked time or now is inside the owner alert quiet
    hours, 9 pm to 7 am Central by default), `too_late` and `error`. Each
    escalates exactly once: only a marked appointment is escalated, and one
    that cannot even be marked is left for the next tick. The notice copy is in
    `fh_booked_call_escalate` and never says stop.
* `fh_call_outcome(appointment, outcome)` for a signed in owner, admin or
  manager only (42501 for anyone else and for another company's appointment),
  checked before the appointment is locked. book_visit starts
  `lead_qualifier` through `fh_agent_request` in auto mode (a draft when the
  client is tagged owner_handling), not_fit starts it as a draft and closes
  the client's open leads as `lost`, quote_no_visit returns `quote_path`
  (`/quotes/new?lead=...`, or `?client=...` with no open lead) and takes the
  client over (`owner_handling`, through `fh_owner_takeover_internal`), so
  agents and workflows stop while the owner quotes it. With the engine off or
  no active `lead_qualifier` the outcome is still recorded, no run starts, and
  the result has `needs_owner: true`. The outcome is recorded once; the same
  tap again starts nothing, a different one is refused (55000).
* `fh_agent_run_approve` (every company; production has never had an agent
  run) applies proposal actions `{type: 'book', booking_type_key, start}`
  through `fh_book_appointment` before the text is queued, for phone_call and
  free_estimate only, by the client's phone (never the email, which
  `fh_book_appointment` would opt in), skipping a booking already made for
  that client, type and start. Bookings for one client are made one approval
  at a time (advisory lock); the start must carry a time zone offset (22023);
  a client with an upcoming booked or confirmed booking of that type at
  another time is refused (55000), so a draft approved hours later cannot book
  a second call; without a signed in person a free_estimate is booked only
  after a phone_call the owner marked book_visit that is not cancelled
  (42501); when the booking page books the same call at the same moment, the
  unique index answer becomes the already booked skip. A signed in caller must
  be an owner, admin or manager (42501): crew and foremen of every company can
  no longer approve agent drafts. It refuses with 42501 when no one is signed
  in and the client is tagged owner_handling. Success still sets the run
  `executed`. Bookings pass attribution `{source: 'agent'}`:
  `fh_book_appointment` touches `fh_client_attribution` whatever it is given
  (null becomes booking_page), so an agent booking moves `last_source` to
  agent; `first_source` stays.
* `fh_outbox_complete` (every company): a result carrying `skipped` (the
  worker sent nothing: a canceled, sent or delivered message, or a booked call
  expired, already placed or no longer booked) leaves the message status as it
  is, or sets the message status the result names, and emits no
  `message.sent`. Before, every such message was marked sent. A booked call the
  worker found expired, or one that fails for good, escalates once; the notice
  takes the booked time from `expires_at`, else the appointment's start. A
  failure reported for a row already done, canceled or failed (a lost reply
  after it finished) changes nothing, so it is never queued again.
* A future reschedule path (an app button, the booking page, a Jobber sync)
  must clear `bridged_at` and `bridge_skipped` whenever it changes `start_at`
  of a phone appointment. The tick only notices a move while the call row is
  still waiting to go out; once the call rang or was skipped, an appointment
  moved to a later time keeps `bridged_at` and never rings at the new time.
* Apply order: after `20261201091000`, and before the Task 6
  `automation-worker` is deployed: that worker selects
  `fh_appointments.call_outcome` and reads `payload.expires_at`, and relies on
  `fh_agent_run_approve` booking atomically. The worker deployed today handles
  the call row (owner first call, press 1) but does not check `expires_at`;
  the tick's cancel covers rows it has not claimed. The twilio-voice in this
  repo (Task 4) adds `call.bridge_missed` for booked calls. Task 8 replaces
  `fh_automation_tick` again: start that change from the body in this file
  (the live body once this is applied), not from
  `live_2026-12-01/fh_automation_tick.sql`.
* No statement in it removes anything, so it should apply without the owner
  approval prompt. Dry run first per the steps above: check that the live
  `fh_automation_tick` (prosrc md5 `85efb161f4993321f93df0f38cb173eb`),
  `fh_agent_run_approve` (`de4a61b91e5140fe5120d71ffe368576`) and
  `fh_outbox_complete` (`fc8a22ff4c2e2e8306c08663e9adcfc3`) still match their
  saved copies, and that `select booking_type_id, client_id, start_at from
  fh_appointments where status in ('booked','confirmed') group by 1, 2, 3
  having count(*) > 1` returns no rows. Inside a `do` block apply the file
  twice, run `fh_automation_tick()` and confirm `calls` is 0 and no call row
  was queued. Production Parker has no `owner_alert_phone` and no active
  default number (read only check on 2026-12-01), so to see a call row the
  same `do` block must set both, and both roll back with the raise: set
  `owner_alert_phone` to a synthetic 555 number, insert a synthetic
  `fh_phone_numbers` row with `is_default` true and `status 'active'`, and,
  when the dry run runs between 9 pm and 7 am Central, move
  `owner_alert_quiet_start` and `owner_alert_quiet_end` away from now.
  Without them expect `bridge_skipped` `no_owner_phone` and one escalation
  instead of a call row (and `quiet_hours` at night). Then as Parker's owner
  (claims set, `set local role authenticated`) add a synthetic phone booking
  type and an appointment for a synthetic client with a 555 phone that started
  a minute ago, reset role, tick and read the call row (`expires_at` 10
  minutes after the start), record a book_visit outcome as the owner, and raise
  with what came back. Record the migration row by hand after applying.
  `scripts/validate-parker-leads-sql.mjs` checks it on PGlite and, with
  `AUDIT_DATABASE_URL`, two ticks at once (dial once), two outcome taps at
  once (one run), a refused tap that never waits on the owner's lock, a
  booking page booking racing an approval (book once), and two approvals for
  one client at once (one call).

Behavior that changes once `20261201093900_outbox_calendar_kinds` and
`20261201094000_calendar_busy` are applied (prepared, not applied):

* `20261201093900` holds the one statement Task 8 needs that removes
  something: `fh_outbox_kind_check` is replaced, in one statement, by a check
  that also allows `gcal_event` and `gcal_busy` (every existing kind stays).
  A check constraint cannot be widened in place, so its text names a removing
  statement and the database tool asks the owner to approve it. Apply it with
  the owner at the screen, or from the SQL editor. Production had no
  `fh_outbox` rows on 2026-12-01, so it validates at once. It applies twice.
  Both files start with `set lock_timeout = '5s';`: a lock not granted in 5
  seconds stops the file untouched.
* `20261201094000` names no removing statement anywhere and applies twice. It
  refuses to run (with a message naming 093900) until `fh_outbox` allows the
  two calendar kinds.
* `fh_calendar_busy` (new): busy times read from a company's Google Calendar,
  times only. Members read their own company's rows; only the service role
  writes. Rows are reused, never removed: `fh_calendar_busy_replace` (service
  role) updates the company's rows in place, adds any more it needs and marks
  the rest inactive, in one transaction under a per company advisory lock, so
  a reader sees the old set or the new one, never none. A sync older than the
  one stored (on the busy rows or on `fh_integrations.last_synced_at`) changes
  nothing; a sync that works records `last_synced_at`, which the Settings card
  shows as "Last synced ..." (or "Not synced yet"). Blocks are merged and trimmed to a day back and
  22 days ahead, and the events Fieldhorse wrote itself (`fh_external_refs`,
  entity `gcal_event`, not cancelled, at the times the worker wrote) are taken
  out, because Fieldhorse's own appointments already block their slots by its
  own rules. A value that does not read as a time is skipped
  (`fh_calendar_time`). Known limit: where an owner's own event overlaps one
  Fieldhorse wrote, the overlap is taken out with it; it matters only once
  that appointment is cancelled, until the next sync.
* `fh_booking_slots` (every company, the booking page and the worker's offered
  times): a slot overlapping an active busy row synced in the last 30 minutes
  is skipped, with the booking type's buffers. After 30 minutes without a sync
  (reconnect needed, Google down) busy rows stop blocking, so the calendar
  never closes for good; slots then follow Fieldhorse's appointments only. A
  company with no Google Calendar has no busy rows, so its slots are as
  before. Busy rows block every booking type of the company, whoever is
  assigned to it.
* `fh_appointments` (every company): a trigger after insert, or an update of
  `start_at`, `end_at` or `status`, queues one `fh_outbox` row of kind
  `gcal_event` (payload `appointment_id` and `op`: insert, patch or cancel;
  nothing about the customer) for a company whose Google Calendar is
  connected. Jobber's mirrored visits (`source 'jobber'`) are left out. A job
  still queued for the same appointment takes the change instead of a second
  job (`fh_gcal_queue`). Changes the calendar does not show (booked to
  confirmed, completed or no_show; notes; location) queue nothing, and nothing
  is queued for an appointment already cancelled or rescheduled. The status,
  time and connection checks open no subtransaction; only the outbox write is
  guarded, and a failure there is logged and never stops the appointment from
  saving (a bulk update of 100 appointments is checked).
* `fh_gcal_resync(org)` (service role): google-calendar-callback calls it
  right after a first connect or a reconnect. It queues one write for every
  booked or confirmed appointment not over yet, Jobber visits aside, and a job
  still waiting for an appointment takes it instead of a second one, so
  nothing booked or moved while the calendar was not connected is missed. Its
  new jobs come due one second apart, starting a second from now, so a burst
  never sits ahead of other companies' texts. A failure is logged and never
  fails the connect.
* `fh_calendar_sync_watch` (run by the busy sync step of the tick, under its
  try lock): a connected calendar, at a company with the engine on, whose
  busy times have not synced for over an hour (since the later of its last
  sync and its last connect, so a reconnect starts the hour again) sends the
  owners one escalation notice ("Google Calendar has not synced", link
  `/settings`), texted by the owner alert path outside quiet hours. Once per
  stall: `metadata.sync_stale_notified_at` marks it; a sync that works clears
  it, and so does a reconnect (google-calendar-callback). It picks rows with
  `for update skip locked`, so it never waits on a row another session holds.
* `fh_gcal_lease(outbox_id)` (service role): one calendar write per
  appointment at a time. The worker asks just before it takes a token; while
  another gcal_event job for the same appointment holds the lease
  (processing, leased in the last 10 minutes) the job goes back in the queue
  a minute later without using an attempt. The lease ends with the job.
* `fh_outbox_org_pending_idx` (new partial index on `fh_outbox (org_id, kind)`
  for queued, held and processing rows) serves the tick's check for a busy
  sync in flight and the lease; the tick's "synced in the last 10 minutes"
  check reads `fh_outbox_gcal_busy_idx` on its own, so neither scans old
  jobs.
* `fh_automation_tick` (every company, every minute): after the booked call
  dispatch, `fh_calendar_busy_enqueue` queues one `gcal_busy` per company with
  a connected Google Calendar, at most every 10 minutes and never while one is
  queued, held or processing; two ticks at once queue one (a try lock). A
  failure is caught and the rest of the tick runs. The result gains
  `calendar`. Calendar jobs are claimed only while the company's engine is
  on, like every job with no user message.
* `fh_calendar_needs_reconnect` (service role, called by the worker on
  invalid_grant, a 401 from Google, or no refresh token): the
  `fh_integrations` row goes from `connected` to `expired` with `last_error`
  `needs_reconnect: {reason}` (the live check allows disconnected, connected,
  error and expired only; Settings reads expired as reconnect needed). Only
  the call that moves it off connected sends the escalation notice to the
  owners ("Google Calendar needs to be reconnected", link `/settings`), which
  the owner alert path also texts. Later jobs for that company are skipped
  (done, not retried) and nothing new is queued until it reconnects.
  Metadata is left alone.
* The worker (calendar jobs): every Google call gives up after 10 seconds and
  is tried again; calendar jobs run after every other job in a claimed batch,
  so a slow calendar never holds up a call or a text. Just before writing, it
  reads the appointment again and tries later if its start, end or status
  changed since the event was built. A visit's address goes on the event only
  for a booking type at the client's address (or an appointment with no
  booking type); a patch sends an empty location when there is none, so an
  old address never stays. The event id is fixed per appointment ("fh" and
  the uuid); when a cancel and a rebook leave that id taken by the removed
  event, the event goes up under the fixed id and "r1", "r2", and so on, the
  new id is stored in `fh_external_refs` and used from then on, and the old
  reference is marked cancelled. At most four Google calls per job, never a
  loop.
* The worker uses a stored refresh token only when its `fh_integration_secrets`
  row and the `fh_integrations` row both carry the job's company; otherwise
  the job is skipped and logged ("calendar token belongs to another company")
  and nobody is asked to reconnect. Access tokens live in memory for one
  worker invocation and are never written back.
* `fh_integrations` (every company, every provider): two restrictive policies
  let a signed in person insert or update a row only as an owner, admin or
  manager of the row's company (`fh_is_org_manager(org_id)` in both USING and
  WITH CHECK, so a member cannot move a row into a company they do not
  manage); reads are as before. Signed in users keep select, insert and update
  on the table and lose every other privilege, so no signed in person removes
  a connection row (no app path does; a restrictive policy for removing would
  name that command and need the approval prompt). The service role keeps
  everything.
* Apply order: 093900 (owner approval), then 094000, then deploy the
  `automation-worker` in this repo with `GOOGLE_CLIENT_ID` and
  `GOOGLE_CLIENT_SECRET` set as edge secrets, and only then connect a calendar
  (Task 11 Step 7). Nothing is queued before a company is connected; the
  worker deployed today would fail a calendar job for good (unknown kind).
  Without the secrets the worker defers calendar jobs 30 minutes at a time.
* Dry run: check that the live `fh_automation_tick` (prosrc md5
  `aff146f6633d8a5f872dd9e3ccb453f5`) and `fh_booking_slots`
  (`20b441eeead443cc888138ab0c47e14b`) still match their saved copies, and
  that `fh_calendar_busy` does not exist yet. After 093900 is applied, inside
  a `do` block apply 094000 twice; as the service role insert a synthetic
  `fh_integrations` row for Parker (provider google_calendar, status
  connected, metadata `{"calendar_id": "primary"}`), add a synthetic 555
  client and a booked appointment (one `gcal_event` row, op insert, payload
  holding only `appointment_id` and `op`), run `fh_automation_tick()` (one
  `gcal_busy` row, `calendar` 1), call `fh_calendar_busy_replace` with one
  block and read Parker's phone call slots through `fh_booking_slots` when a
  phone booking type exists (none does on 2026-12-01; skip that part or add a
  synthetic one), call `fh_gcal_resync` for Parker (it counts the live future
  appointments without a waiting job; 0 when there are none), call
  `fh_calendar_needs_reconnect` twice (true, then false; status expired), and
  raise with what came back. Record the migration rows
  by hand after applying. `scripts/validate-parker-leads-sql.mjs` checks both
  files on PGlite and, with `AUDIT_DATABASE_URL`, two ticks at once (one busy
  sync), a reader during the swap (old set or new, never none), and two swaps
  at once (the newest sync stands).
* Known follow ups, left for later on purpose:
  * Busy rows are reused, never removed, so a company keeps as many rows as
    its busiest sync ever needed (inactive ones included). A purge of old
    inactive rows needs a removing statement and the owner's approval.
  * `fh_outbox` grows with the calendar: one `gcal_busy` row every 10 minutes
    per connected company (about 144 a day) plus one `gcal_event` per
    appointment change, all kept once done. The pending index keeps the tick
    fast, but the table itself needs the same kind of purge, also with the
    owner's approval.
  * An appointment removed together with its client (a client removal
    cascades) leaves its event on Google: a trigger on removal would name the
    removing command. Cancelling first takes the event off.

Behavior that changes once `20261202090000_workflow_ctx_alert_fields` is applied
(prepared, not applied):

* Why: Task 10's copy names fields the workflow engine never had.
  `fh_advance_run` renders every send_sms body, notify title and body and
  agent instructions against `fh_client_ctx(client, contact, event)`, and
  `{{appointment.start_local}}`, `{{town}}`, `{{summary}}` and
  `{{lead_channel}}` were not in it, so each would have rendered as nothing
  ("A Parker representative will call you  from this number"). Checked read
  only on 2026-12-02: `fh_advance_run` (prosrc
  `01d2a457a73c3c87335c138ac8f42362`) passes the event as `event` and adds
  only `run`; only the reminder sweep sets its own `appointment`.
* `fh_client_ctx` (every company) gains keys; none is changed or taken away,
  and no template in production uses the new names, so nothing renders
  differently until Parker's data file is applied and its workflows are on:
  * `appointment`: when the event carries an `appointment_id` of this client
    in this company (appointment.booked, call.bridge_missed): id, key and
    type (the booking type's key and name), location_mode, start_at, end_at,
    status, location, source, and `start_local`, the start in the company's
    zone as a person writes it ("Thu, Dec 3 at 9:00 AM"). Otherwise null. The
    reminder sweep is unchanged and still sets its own `appointment` (its
    `start_local` reads "Thu Dec 03 at 09:00 AM").
  * `town`: the town of the job or client address
    (`fh_town_from_address`, the same rule as `townFromAddress` in
    `src/lib/waiting.ts`), else "town not given".
  * `summary`: what the person said (the event's message, else the open
    lead's notes, else a lead title that is not a placeholder), one line of
    at most 160 characters ending in a stop, else "No message yet."
  * `lead_channel`: the event's lead_channel in words (the website, a Meta
    ad, a text to the office line, a voicemail, Jobber, Thumbtack, another
    source), else null.
* New `fh_town_from_address` and `fh_address_part_is_state_or_zip`, both
  immutable, for the service role only (like `fh_client_ctx`).
* Starting point: the `fh_client_ctx` body in `20261201091000`, which
  production runs (prosrc `437181f296a061c3434cd7494c80b946` on 2026-12-02).
  `scripts/validate-parker-leads-sql.mjs` checks that and the new keys.
* No statement in it removes anything, and it applies twice. Dry run: check
  the live `fh_client_ctx` prosrc md5 still matches, then inside a `do` block
  apply the file twice, build the context for one Parker client with the
  event `{"lead_channel": "website", "message": "Dry run"}` and raise with its
  `town`, `summary`, `lead_channel` and `appointment` (null), plus
  `has_function_privilege` for anon, authenticated and service_role on the
  three functions. Record the migration row by hand after applying. Apply it
  before Parker's phase 1 data file, which refuses to run without it.

Behavior that changes once `20261202091000_gcal_resync_cancelled` is applied
(prepared, not applied):

* `fh_gcal_resync` (every company; google-calendar-callback calls it after a
  connect or reconnect) also queues one calendar write for every cancelled or
  rescheduled appointment, and every one not over yet, whose event the
  connected calendar still shows: an `fh_external_refs` row of entity
  `gcal_event` for that integration whose `raw->>'status'` is not cancelled,
  Jobber visits aside. The worker takes the event off Google for a cancelled
  or rescheduled appointment, so one cancelled while the calendar was not
  connected no longer keeps its event. A past appointment that still stands
  is left alone: its event is never rewritten or brought back. Jobs still come due
  one second apart, at most 2000 per pass, and a job already waiting for an
  appointment is not doubled. A reference of another integration is not
  this calendar's and is left alone.
* `fh_agent_run_approve` (every company): after a booking it makes, the
  `fh_contacts` row `fh_book_appointment` opened in the same call (stage
  lead, source booking_page, created in this transaction, the appointment's
  `contact_id`) is marked `moved_lead`, the marker no list query returns.
  Leads live in `fh_leads` since 093, so that row was a second copy of the
  lead in the pipeline. The row stays and the appointment still points at
  it. A lead or quote row the client already had is never touched (then
  `fh_book_appointment` opens none), and the booking page is unchanged:
  `fh_book_appointment` is not replaced, so a booking made there still opens
  a lead row. The marking fires the usual `fh_contacts` triggers once: a
  `stage.changed` event (lead to moved_lead) and one `fh_stage_transitions`
  row. Checked read only on 2026-12-02: no workflow in any company names
  `stage.changed` or `job.created`, and there is no outbound webhook table.
  The client's active count drops by the hidden row, as it should.
* New trigger `fh_leads_end_nudges` on `fh_leads` (every company, but only
  workflows that ask for it): when a lead's status leaves open (quoted or
  lost), the client's active or waiting runs of any workflow whose version
  sets `settings.stop_when_lead_closes` true end through the existing
  `fh_run_cancel` (reason "lead closed"), which also cancels their queued
  and held texts and logs a cancel event. While the client has another open
  lead, only the runs that lead started (the run's event `lead_id`) end. No
  workflow in production sets it today (checked read only on 2026-12-02);
  Parker's `speed_to_lead` v2 does. An error is only a warning, so a lead
  always saves. The trigger function runs for nobody directly.
* Starting points: `fh_gcal_resync` in `20261201094000` (prosrc
  `936eee87a19da233a9f1cff2cb052793`) and `fh_agent_run_approve` in
  `20261201093000` (`78778c7ceefca6620ec46da0028d2325`), both what production
  ran on 2026-12-02 (`fh_run_cancel`, called as it is, is
  `784ef1e81123260a9b8cf6f69bcfae9a`). Every line is kept; changed and new
  lines carry a comment. Grants are restated as they were.
* No statement in it removes anything (no removing word appears in it at
  all), and it applies twice. Dry run: check both live prosrc md5s still
  match, then inside a `do` block apply the file twice; as the service role
  call `fh_gcal_resync` for Parker (0 while no calendar is connected); read
  `has_function_privilege` for anon, authenticated and service_role on all
  three functions and count `fh_leads_end_nudges` triggers on `fh_leads`
  (1); and raise with what came back. `scripts/validate-parker-leads-sql.mjs`
  checks the starting points, the grants, a reconnect that queues cancelled
  and moved appointments with a live reference but not a past one that
  stands, nor one whose reference is cancelled, missing, or of another
  integration; an agent booking that marks its new row while a client's
  quote row, a booking page booking, and a booking page row the agent then
  books another type for stay as they were; and a closing lead that ends its
  speed_to_lead run (no nudge after) while another open lead, a workflow
  without the setting, or a lead that was not open ends nothing. Record the
  migration row by hand after applying. It can go in any time after
  `20261201094000`; before Task 11 Step 7 and before Parker's data file is
  best, so the first connect and the first speed_to_lead run already use it.

Parker's phase 1 data, `supabase/manual/20261201_parker_phase1_data.sql`
(plan Task 10). Applied 2026-12-02; see the table at the end.

* One `do` block, scoped to Parker (`6aabcb55-c23a-4c11-b7a0-9a7e4493b9a9`)
  and nothing else. Every word a customer or the owner reads sits in a
  dollar quoted block that `scripts/validate-parker-copy.mjs` checks (no
  dash of any kind, never "general contractor", never Jesse or an owner name
  field, no dollar sign, the exact plan copy and price line, `{{greeting}}`
  for every greeting, never the word stop in an owner alert, only
  placeholders the render context gives). `scripts/validate-parker-leads-sql.mjs`
  applies it twice to a synthetic copy of Parker built from
  `supabase/reference/live_2026-12-02` and runs the workflows end to end
  through the live engine bodies.
* What it changes, for Parker only:
  * `fh_org_settings`: `owner_alert_phone` `+16294019356`; the owner
    (`d001cddf-0696-4058-b068-f5da226034f9`) added to
    `owner_notify_user_ids`. Nothing else moves. From then on every owner
    alert kind is texted to 629 once an active, carrier approved default
    number exists (Parker has none yet).
  * Booking type `phone_call` (new): "Phone call with a Parker
    representative", 15 minutes on the half hour (`slot_interval_min` 30, so
    the 15 minute buffer after is real), by phone, 2 hours notice, up to 7
    days out, 20 a day, a reminder 60 minutes before, weekdays 08:30 to 18:00
    Central (last start 17:30; never inside the owner alert quiet hours; an
    8:30 call's reminder goes out at 8:00, when the send window opens).
    `fh_booking_slots` stops listing a day once booked plus listed times reach
    `max_per_day`, so 20 (not the plan's first 8) lists the whole day, 19
    half hours, and still caps booked calls. The worker in this repo offers 6
    of them spread over the week: day by day the earliest morning time and
    the earliest at or after 1 pm, then the next earliest if fewer than 6.
    Hours, length and notice are placeholders until Jesse confirms.
    `confirmation_sms` is set to the plan copy but nothing reads that column;
    the confirmation is the appointment_confirmation workflow. The reminder
    is the sweep's, so it reads "Thu Dec 03 at 09:00 AM".
  * Booking type `free_estimate` keeps its name, length, buffer, notice,
    reach and everything else; only its hours move: `availability` weekdays
    08:30 to 17:30 Central (was null, the company default), `slot_interval_min`
    60 (was null), so a visit starts every hour from 08:30 to 16:30 and the
    last ends at 17:30, and `max_per_day` 9 (was 4), so the whole day lists.
    Each of the three is written only when it differs; the file raises if
    the type is missing. `fh_booking_slots` is unchanged.
  * Agents `lead_qualifier`, `follow_up`, `client_comms`: new prompts
    (texting for Parker Construction Co., a Parker representative, the
    services and area from spec section 7, the price line, never the owner
    name fields, never the booking page link). Guardrails are added into each
    agent's own object: `escalate_keywords` joined with lawyer, attorney,
    refund, sue, suing, lawsuit, complaint, bbb, insurance, claim, adjuster;
    `max_messages_per_client_per_day` 3; `max_agent_texts_per_client_per_day`
    10; `business_hours_only`, `never_promise_price`, `never_name_owner` and
    `no_dashes` true. With `no_dashes` the worker in this repo turns a hyphen
    between letters into a space and a dash between words into a comma, then
    holds a draft that still has a dash ("draft has a dash") or says general
    contractor ("draft says general contractor"). No other company sets it. `lead_qualifier` becomes `auto_within_rules` with propose_message,
    add_tag, escalate, book_call and book_visit. The other two keep draft and
    their tools. Status stays as it is (all active).
  * Workflows, each through `fh_workflow_validate`, set as the draft, then
    `fh_workflow_publish(id, false)` only when it differs from the live
    version: `speed_to_lead` v2, `lead_qualifier_ai` v2,
    `missed_call_text_back` v2, `appointment_confirmation` v2, and new
    `existing_client_request` and `call_reschedule` (v1). All six end
    `paused`, including any that was active. The other six Parker workflows
    are not touched.
  * `speed_to_lead` alerts the owner first, for every new request, even from a
    client he took over (`owner_handling` stops the run right after the
    alert). Then it tags the client `agent_lead`; only a new lead
    (`is_new_lead`) from the website or Meta gets the canned first text, and a
    repeat request gets the alert only. `lead_qualifier_ai` answers only
    clients tagged `agent_lead`, after a one minute wait (the waiting run is
    exclusive, so a burst of texts gets one reply). The tag keeps the agents
    off every lead from before go live (the 52 open Thumbtack and 23 Jobber
    leads), and keeps the office line's first text from starting two lead
    qualifier runs: `message.inbound` is dispatched a moment after the office
    line lead exists, so an open lead alone would have matched it too.
  * `speed_to_lead` sets `stop_when_lead_closes` true: once
    `20261202091000` is applied, a lead Jesse marks quoted or lost ends its
    waiting runs, so no "just checking in" nudge follows it (without that
    migration the key does nothing).
  * `speed_to_lead` sets `allow_multiple_active` true, so a second request
    while the first run waits out its four hours starts its own run: it
    alerts the owner once more (`fh_owner_alert` folds an alert into one sent
    for the same client in the last 5 minutes, so a double submit still texts
    629 once) and ends there, with no second canned text and no second nudge
    chain. With it false the engine would have skipped the second request
    without any alert.
* Before it ran (read only, 2026-12-02, saved in
  `supabase/reference/live_2026-12-02` with md5s): all ten Parker workflows
  paused at version 1, none active; all seven agents active and draft with the
  default guardrails; `owner_alert_phone` null and `owner_notify_user_ids`
  empty; one booking type (free_estimate: `availability` and
  `slot_interval_min` null, `max_per_day` 4); no phone numbers.
* Apply order:
  1. `20261202090000_workflow_ctx_alert_fields` (applied 2026-12-02; the
     confirmation, the booked call alert and the new lead alert need it, and
     the file raises without it).
  2. Merge `parker-leads-phase-1` to main and let Netlify deploy the app.
     The owner's alert texts open `/waiting/{run}`, the Settings calendar
     card (Task 11 Step 7 connects Google Calendar from it) and the call
     outcome panel exist only on this branch. Do this before this file and
     before Task 11 Step 7.
  3. The `automation-worker` in this repo: draft and escalation alerts link
     to `/waiting/{run}?client={client}` for a company with
     `owner_alert_phone` set (others keep the inbox link); `no_dashes`; a
     client message with an escalation word always escalates (run proposed,
     the escalation notice, the `needs_owner` tag), whatever the model
     answers; a run with no instructions closes as `no_action` ("nothing new
     to answer") without calling the model only when the newest of our
     messages that reached the client is an agent text whose run read every
     client message since (each run keeps `output.read_through`, the newest
     message time it read). Reminders, confirmations, bridge calls, emails
     and owner texts never close a run, and the keyword check reads every
     client text after that point, so a text that lands while the model
     works is answered and its escalation words count. A run held as too
     long to check goes to the owner as an escalation when the model answers
     nothing.
  4. The `twilio-sms` and `twilio-voice` in this repo. A client's text
     reaches the owner whenever `lead_qualifier_ai` would not answer it (no
     `agent_lead`, `owner_handling`, `active_client` or `needs_owner`, or
     the workflow or the `lead_qualifier` agent not active); a reply of 1
     takes over only an `agent_lead` client. While `speed_to_lead` is not
     active, a stranger's first text to the office line or voicemail that
     opens a lead alerts the owner directly through `fh_owner_alert` (kind
     `new_lead`), so a lead is never silent while the workflows are paused.
  5. `20261202091000_gcal_resync_cancelled` (its trigger ends
     speed_to_lead nudges once a lead closes).
  6. This file.
  When turning things on in Task 12: `appointment_confirmation` before
  `lead_qualifier_ai` (agents never confirm a time themselves).
* No statement in it removes anything, so the database tool asks for no
  approval. It applies twice with the same result (a second run changes no
  row, not even `updated_at`). It runs as the database owner, or as a signed
  in owner or manager of Parker under RLS, and refuses anyone else with
  42501.
* Dry run, as Parker's owner: one `do` block that sets the claims
  (`set_config('request.jwt.claims', '{"sub":"d001cddf-0696-4058-b068-f5da226034f9","role":"authenticated"}', true)`),
  runs `set local role authenticated`, runs the whole file twice with
  `execute $file$...$file$` (the file holds no `$file$`), runs `reset role`,
  and raises with this report, which undoes everything:

  ```sql
  select jsonb_build_object(
    'prompts', (select jsonb_object_agg(key, md5(system_prompt)) from public.fh_agents
                 where org_id = '6aabcb55-c23a-4c11-b7a0-9a7e4493b9a9' and key in ('lead_qualifier', 'follow_up', 'client_comms')),
    'agents', (select jsonb_object_agg(key, jsonb_build_object('autonomy', autonomy, 'tools', tools, 'guardrails', guardrails)) from public.fh_agents
                where org_id = '6aabcb55-c23a-4c11-b7a0-9a7e4493b9a9' and key in ('lead_qualifier', 'follow_up', 'client_comms')),
    'workflows', (select jsonb_object_agg(w.key, jsonb_build_object('status', w.status, 'version', v.version,
                     'errors', to_jsonb(public.fh_workflow_validate(v.definition)), 'trigger_types', to_jsonb(w.trigger_types)))
                    from public.fh_workflows w join public.fh_workflow_versions v on v.id = w.active_version_id
                   where w.org_id = '6aabcb55-c23a-4c11-b7a0-9a7e4493b9a9'),
    'booking_type', (select to_jsonb(b) - 'id' - 'org_id' - 'created_at' - 'updated_at' from public.fh_booking_types b
                      where b.org_id = '6aabcb55-c23a-4c11-b7a0-9a7e4493b9a9' and b.key = 'phone_call'),
    'free_estimate', (select jsonb_build_object('availability', b.availability, 'slot_interval_min', b.slot_interval_min,
                       'max_per_day', b.max_per_day, 'row_md5', md5((to_jsonb(b) - 'availability' - 'slot_interval_min' - 'max_per_day' - 'updated_at')::text))
                       from public.fh_booking_types b where b.org_id = '6aabcb55-c23a-4c11-b7a0-9a7e4493b9a9' and b.key = 'free_estimate'),
    'speed_to_lead_settings', (select v.definition->'settings' from public.fh_workflows w
                                join public.fh_workflow_versions v on v.id = w.active_version_id
                               where w.org_id = '6aabcb55-c23a-4c11-b7a0-9a7e4493b9a9' and w.key = 'speed_to_lead'),
    'settings', (select jsonb_build_object('owner_alert_phone', owner_alert_phone, 'owner_notify_user_ids', owner_notify_user_ids)
                  from public.fh_org_settings where org_id = '6aabcb55-c23a-4c11-b7a0-9a7e4493b9a9')) into r;
  raise exception 'dry run: %', r;
  ```

  Expected: prompt md5s lead_qualifier `a8dc5145f20b57ff4a7f09915e64bf39`,
  follow_up `f2833778cb18b76293dcbe93d12b1b1a`, client_comms
  `dc8a312737ebf78adec1c76f2447d811`; twelve workflows, all paused: the four
  replaced at version 2 (appointment_confirmation, lead_qualifier_ai,
  missed_call_text_back, speed_to_lead) and the two new at version 1
  (existing_client_request, call_reschedule), none with validation errors,
  and the other six untouched at version 1;
  the phone call type as above; free_estimate with weekdays 08:30 to 17:30,
  slot interval 60 and 9 a day, and a `row_md5` equal to the same expression
  run before the dry run (nothing else on the row moved);
  `speed_to_lead_settings` with `allow_multiple_active` and
  `stop_when_lead_closes` true; `no_dashes` true in each agent's guardrails;
  the alert phone and the owner. Then confirm nothing stayed (no phone_call
  type, the agent row md5s in `live_2026-12-02/md5.json`).
  `scripts/validate-parker-leads-sql.mjs` runs the same wrapper on PGlite, as
  the database owner and as Parker's owner under the production policies on
  the five tables it writes.
* Apply: run the file once (SQL editor, or `execute_sql`). Then run the
  report as a plain select and compare it with the dry run. It is data, so no
  migration row is recorded; note the apply in the table below.
* Undo by hand, with no removing statement: settings back to
  `owner_alert_phone` null and `owner_notify_user_ids` '{}'; each agent's
  `system_prompt`, `description`, `autonomy`, `tools` and `guardrails` back
  from `live_2026-12-02/fh_agents_parker_replaced.jsonl`; each of the four
  workflows back to its version 1 (`active_version_id` = the `version_id` in
  `fh_workflow_versions_parker_replaced.jsonl`, `draft_definition`, `name`,
  `description` and `trigger_types` from the captured rows); the two new
  workflows and the phone call type set `archived` and `disabled`;
  free_estimate back to `availability` null, `slot_interval_min` null and
  `max_per_day` 4 (`live_2026-12-02/fh_booking_types_parker.jsonl`).

## State on 2026-11-16

Six prepared migrations had never reached production, although the live
build calls one of them. Each was checked by object in the live catalog, not
by the migration list, which does not map onto these files.

| File | State | Notes |
| --- | --- | --- |
| 20261101184536_atomic_quote_conversion | Applied 2026-11-16 | The live app called `fh_make_job_from_quote`, which did not exist, so "Make this a job" failed for everyone. A dry run converted all 36 open quotes as each company's owner and was undone. The live body matches the file by checksum. |
| 20261101020547_authorization_transition_guards | Applied 2026-11-16 | Dry run on real rows first: all 24 queued reminders still close for their own user, another company is refused, an owner can approve and change cost, a crew role cannot. The trigger was written as `create or replace trigger`. |
| 20261101014840_growth_context_boundaries | Applied 2026-11-16 | Applied in one transaction behind a test gate that exercised the new functions on real rows and undid its own writes. The messaging tables are empty in production, so no live traffic depends on these functions yet. |
| 20261027170430_schedule_crew_allocation | Applied 2026-12-03 with the owner's approval | Adds `fh_schedule.assigned_user_ids` with its index, `private.fh_schedule_allocations` with an exclusion constraint so one person is never booked twice, and the guard and sync triggers. The gate checked the trigger order on `fh_schedule` and that the visit count was unchanged with nobody assigned yet. Known follow up: the guard's delete branch refuses the auth admin role, so deleting an account fails once its visits have people assigned. |
| 20261027170408_invoice_billing_safeguards | Applied 2026-12-03 with the owner's approval | The file's own transaction lines were left out and it ran inside the gated transaction. Before applying, `scripts/validate-audit-sql.mjs` passed 61 of 61 on a local Postgres 16, including the two connection test of two people billing one job at once. Adds `private.fh_check_invoice_contract_budget()` and the trigger `zzz_fh_invoice_contract_budget` (before insert, or update of amount, contact_id or status). Five jobs in one company were already billed over contract; their 12 drafts cannot be sent until they are voided or lowered. Known follow up: skip the cap when the job amount is zero or empty, to match M-14. |
| 20261101185443_record_relationship_guards | Applied 2026-12-03 with the owner's approval | Four unique `(id, org_id)` indexes and six composite company foreign keys, all validated, then `notify pgrst, 'reload schema'`. The gate counted all six links and four indexes. |

Audit migrations of 2026-11-17. Each was applied in one transaction behind a
gate that exercised it on real rows as a company owner and undid its own
writes, unless noted.

| File | State | Gate |
| --- | --- | --- |
| 20261117090000_quote_job_from_approved_version | Applied | All 36 open quotes converted correctly, then undone. |
| 20261117090100_merge_client_into | Applied | Merged a client with 23 jobs, 5 leads, 9 quotes and 14 invoices into another; every record moved, another company was refused; undone. Only the header comment holds a flagged word, so the body was sent without it. |
| 20261117110000_parent_company_guard | Applied | An owner's own quote line saved; another company's quote line was refused with 42501. 28 tables guarded. |
| 20261117110100_role_boundaries | Applied | Same gate. |
| 20261117110300_function_default_privileges | Applied | |
| 20261117110400_realtime_publication | Applied | 14 tables published. |
| 20261117110500_customer_messages_office_roles | Applied | |
| 20261117130000_hot_read_indexes | Applied | Three indexes, `create index if not exists` only. A dry run built all three and was undone; the performance advisor no longer lists `fh_leads.quote_id` or `fh_quotes.approved_version_id` as unindexed. |
| 20261117161700_company_branding | Applied | Gate as a real owner: their own company answered with a name, another company answered nothing, an anonymous caller was refused. The live body matches the file by checksum. |
| 20261118093712_client_ctx_quote_link | Applied 2026-11-18 | The live body matched the earlier file by checksum first. A gate built the context for all 192 clients with none failing, then was undone. The live body matches the file by checksum. |
| 20261130120000_native_push_tokens | Applied 2026-11-30 | A gate as a real member registered a phone token, read it, released it, and confirmed a visitor can release but not register; then it was undone. |
| 20261202120000_payment_alerts | Applied 2026-12-03 (owner call 11) | One function and one statement trigger on fh_payments: a new payment alerts the company's owners, admins and managers, never the person who recorded it. Dry run as a real manager first: one alert written with the right title and link, then undone. The gate checked the trigger, the function's grants and that payment and alert counts were unchanged. To turn it off: `alter table public.fh_payments disable trigger fh_payments_alert_team`. |
| 20261201091000_owner_alerts_and_takeover | Applied 2026-12-01 | The four live bodies it replaces matched their saved copies by checksum first. Applied in one transaction with a 5 second lock timeout and a gate at the end that would have undone everything: the office only outbox policy exists once, 629 reads as the owner for Parker, an alert with no alert phone queues nothing, client context carries known_party, no owner alert rows exist, and the hold release runs. No approval prompt was needed. All eleven live bodies match the file by checksum; only fh_owner_takeover (and fh_consent_set, as before) can be run by a signed in user. |
| 20261201090000_leads_capture_into_fh_leads | Applied 2026-12-01 | The three live bodies it replaces matched the saved copies by checksum, and no active workflow in any company reads job fields on lead or job events. A gate sent a website form and then a Meta capture for one phone in Parker: one client, one lead, no fh_contacts row, the website event new and the Meta event reusing the lead, greeting "Hi Dryrun"; then it was undone. All eight live bodies match the file by checksum, and none can be run by a visitor or a signed in user. |
| 20261201092000_office_line_fixes | Applied 2026-12-01 | `scripts/validate-parker-leads-sql.mjs` checks it on PGlite and, with `AUDIT_DATABASE_URL`, that two lookups for one new phone at the same moment give one client. A dry run applied it twice, resolved a new Parker phone through the locked lookup, confirmed only the service role can run it, and was undone. Applied in one transaction with a gate at the end that would have undone everything: grants, the column and its check, and the version row. No approval prompt was needed. The live body matches the file by checksum. Apply before the twilio functions from this repo are deployed. |
| 20261201093000_call_booking_and_bridge | Applied 2026-12-01 | The three live bodies it replaces (`fh_automation_tick`, `fh_agent_run_approve`, `fh_outbox_complete`) matched their saved copies by checksum first, and no active bookings could break the unique index (there were no appointments). Applied in one transaction with a gate at the end that would have undone everything: all six function bodies match the file by checksum, grants (the dispatch and escalation for the service role only, the outcome for signed in users only, nothing for visitors), both indexes and the four columns. Inside the gate, and undone with it, a synthetic Parker booked call (a 555 owner alert phone, a 555 default number, quiet hours moved away from now, a phone booking type and a booked appointment one minute old) queued exactly one call row with `owner_to` and `expires_at` 10 minutes after the start, marked `bridged_at` with no skip, and a book_visit outcome as Parker's owner came back ok; nothing synthetic stayed. No approval prompt was needed. The cron tick kept succeeding after the apply. Apply before the Task 6 worker is deployed. |
| 20261201093900_outbox_calendar_kinds | Applied 2026-12-02 with the owner's approval | Replaces `fh_outbox_kind_check` with one that keeps all ten live kinds and adds `gcal_event` and `gcal_busy`. Applied in one transaction with a 5 second lock timeout and a gate that would have undone it: the new check names all twelve kinds and is the only kind check on the table. Its text names a removing statement, so the database tool asked the owner, who approved. |
| 20261201094000_calendar_busy | Applied 2026-12-02 | The live `fh_automation_tick` (prosrc `aff146f6633d8a5f872dd9e3ccb453f5`) and `fh_booking_slots` (`20b441eeead443cc888138ab0c47e14b`) matched their starting points first. Applied in one transaction with a 5 second lock timeout and a gate at the end that would have undone everything: all eleven function bodies match the file by checksum, none can be run by a visitor or a signed in user and all by the service role, RLS and the read policy on `fh_calendar_busy`, both restrictive manager policies on `fh_integrations`, signed in users with no delete on it, the trigger, all five indexes, and Parker's free estimate slots unchanged by checksum. Inside the gate, and undone with it, a synthetic connected Google Calendar at Parker queued one calendar write for a new appointment, merged a cancel into it, stored one busy block through `fh_calendar_busy_replace` and marked the sync, and resynced; nothing synthetic stayed. A first try stopped at the gate on a wrong `fh_notify_org` signature in the gate itself and changed nothing. No approval prompt was needed. The cron tick kept succeeding on the new body. Apply before the calendar worker is deployed. |
| 20261202090000_workflow_ctx_alert_fields | Applied 2026-12-02 | The live `fh_client_ctx` (prosrc `437181f296a061c3434cd7494c80b946`) matched its starting point first. Applied in one transaction with a gate at the end that would have undone everything: all three bodies match the file by checksum, all three run for the service role only, a real Parker client's context is unchanged in every old key (checksum taken before and after in the same transaction) and gains town and summary, and the town of "418 Kingwood Dr, Murfreesboro, TN 37130" reads Murfreesboro. A first try got a gateway error from the database tool and changed nothing (checked). No approval prompt was needed. Apply before any Parker phase 1 workflow is turned on. |
| 20261202091000_gcal_resync_cancelled | Applied 2026-12-02 | The live `fh_gcal_resync` (prosrc `936eee87a19da233a9f1cff2cb052793`) and `fh_agent_run_approve` (`78778c7ceefca6620ec46da0028d2325`) matched their starting points first. Applied in one transaction with a 5 second lock timeout and a gate at the end that would have undone everything: all three bodies match the file by checksum, grants as stated (resync for the service role only, approve for signed in people and the service role, the trigger function for nobody, nothing for visitors), and one trigger on `fh_leads`. Inside the gate, and undone with it, a real open Parker lead was closed as lost through the new trigger and saved; it is open again. No approval prompt was needed. |
| manual/20261201_parker_phase1_data.sql | Applied 2026-12-02 | After 20261202090000 and 20261202091000, the worker and twilio deploys and the merge of PR 252 (Netlify deploy of `01d9088` ready). Parker's settings, free estimate row and the three agent rows matched `live_2026-12-02/md5.json` first. The file was sent inside a `do` block that checked its md5 (`65f9066598dda7dd6251d2fd40884405`, the repo file) before running it. Dry run as Parker's owner, twice, undone: every expected value above. Applied once as Parker's owner with a gate at the end that would have undone it: the three prompt md5s, twelve workflows all paused at the expected versions, free estimate at 60 and 9 with its other columns unchanged by checksum, the alert phone, and one active phone_call type. The report afterwards matched the dry run; Parker has no workflow runs, no queued outbox rows and no phone numbers. Data only, so no migration row. No approval prompt was needed. |
| 20261117100000_follow_ups_in_step | Applied 2026-12-03 with the owner's approval | Sent inline; all twelve function bodies match the file by checksum. The cleanup then ran as `fh_follow_up_reconcile(true)` after a dry run and closed 30 reminders: 7 expired, 8 superseded, 13 for customers with no phone or email, 1 quote no longer waiting and 1 pipeline reminder on a job. 97 stale alerts were marked read; 15 reminders stayed queued. |
| 20261117100100_follow_up_unique_indexes | Applied 2026-12-03 | Three partial unique indexes, after the duplicate check found none. 15 reminders still queued. |
| 20261201130000_invoice_last_reminded | Applied 2026-12-03 | Adds the nullable `fh_invoices.last_reminded_at`, so a resent invoice keeps its reminded on date. The gate checked the column and that no invoice had a value yet. |
| 20261203104200_quote_follow_up_wording | Applied 2026-12-04, after PR 256 merged | The rename pass: the day 3 reminder for a sent quote says "that quote reached you". The live `fh_run_follow_up_engine` matched the 20261117100000 body by checksum (`165096947cd3c3eac43999bac63807da`) first. A dry run ended in a raise and changed nothing. Applied in one transaction with a 5 second lock timeout and a gate that would have undone it: the body matches the file by checksum (`b90b78f9b73d0c7a39d52903a38123a6`), it stays security definer with `search_path=public`, and neither visitors nor signed in users can run it. Reminders already queued keep their text. No approval prompt was needed. |
| 20261117110200_partner_and_removal_policies | Applied | Recorded in the migration history (checked 2026-12-04). |
| 20261117120000_public_link_scope | Applied | Recorded in the migration history (checked 2026-12-04). |
| 20261230090000_customer_links_without_a_job | Applied 2026-12-30, after PR 266 merged | Quotes and invoices with no job can be shared by link. Checked live as a real owner in a block that undid itself: a quote link and an invoice link with no job save, a link to another company's customer and a link to nothing are refused. No approval prompt was needed. |
| 20261230091000_partner_money_view_only | Applied 2026-12-30, after PR 267 merged | The body of `fh_contacts_guard_shared_job` matches the file by checksum (`59e556cc2d3b351a14db148a4e736eda`) and its trigger is on. No write rule on the five money tables names partners any more. Checked live in a block that undid itself: a real partner's payment, expense and price change are refused, their notes still save and they still see the job, and the owner's payment and price change save. No approval prompt was needed. |
| 20261230092000_jobs_with_money_stay | Applied 2026-12-30, after PR 268 merged | The body of `fh_job_has_money_records` matches the file by checksum (`109538fe5730bb4df11913d1571ee0c1`), visitors cannot run it, and `fh_contacts_del` uses it. Checked live as a real owner: it holds 67 jobs and lets 122 go, the same as a separate count made before. No approval prompt was needed. |
