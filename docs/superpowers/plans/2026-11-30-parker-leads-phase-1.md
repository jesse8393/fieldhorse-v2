# Parker Leads Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every new Parker lead gets a text within a minute from a new office line, a short qualifying conversation, and a booked phone call with a Parker representative that rings Jesse's 629 at the set time; after the call one tap books the visit or closes it out.

**Architecture:** Builds on the growth engine already in Supabase (events, workflows, outbox, `automation-worker`, Twilio functions). Lead capture moves onto `fh_leads`, a small owner alert layer texts Jesse on 629, the worker gains booking tools, a Google Calendar link writes events and reads busy times, and a phone first "Waits for you" screen plus two lead buttons give Jesse control. Parker specific data (agent prompts, workflow versions, booking type, settings) ships as one reviewed SQL data file.

**Tech Stack:** Postgres on Supabase (plpgsql, pg_cron), Supabase edge functions (Deno), Netlify functions (Node 22), React 18 plus Vite, Vitest, PGlite validation scripts, Twilio Programmable Messaging and Voice, Google Calendar API v3, Claude via the Anthropic API.

**Spec:** `docs/superpowers/specs/2026-11-30-parker-agents-design.md` (copy of project doc `claude/Fieldhorse Agents Design November 30 2026.md`; copy it into the repo in Task 1, Step 1).

## Global Constraints

* Parker org id `6aabcb55-c23a-4c11-b7a0-9a7e4493b9a9`, Supabase project `pnmhblvslftdzfcdezbw`, Jesse's phone `+16294019356`. Shyld and every other org must behave exactly as before.
* Customer facing text: no dash or hyphen characters of any kind, never the words "general contractor", Parker described only as a construction company, never Jesse's name (customers hear "a Parker representative" or "our team"), no dollar amounts, no invented numbers or guarantees, never disparage other contractors.
* Price line, exact: "Every project is different, so pricing gets covered on your call with a Parker representative."
* Instant first text any hour; every other agent or workflow text only inside the 8 am to 8 pm Central send window.
* Agent started texts: at most 3 per person per day. Replies inside a live conversation (lead texted within the last 60 minutes) do not count toward 3. Hard ceiling 10 agent texts per person per day.
* Escalate and wait for Jesse on: lawyer, attorney, refund, sue, complaint, bbb, insurance, claim, adjuster.
* Only leads created after go live get the instant text. Thumbtack and Jobber sourced leads never enter agent flows.
* The $10,000 approval line from the spec applies from Phase 3 on; Phase 1 never sends an amount.
* Owner alert texts wait during quiet hours, 9 pm to 7 am Central (a call made in this plan, setting per org; Jesse can change it).
* Opt outs (STOP) are permanent and cannot be deleted from the app. Deleting elsewhere hides, never removes.
* Never submit the live form on parkerconstructioncompany.com. Testing uses test phones, direct posts, and a hidden test copy of the form with no Meta pixel.
* Database changes go through the README process in `supabase/README.md`: capture the live body first, dry run inside a `do` block that ends with a raised exception, apply, add the migration row by hand. Any statement text containing `drop`, `delete from` or `truncate` asks Jesse to approve in his Claude app; never route around that prompt.
* Buying a number, Google Cloud setup, carrier registration and anything typed with the company tax ID are Jesse's actions.
* This session's repo checkout is read only. Commits land through whichever route Jesse uses for Fieldhorse (Claude Code on his computer or his GitHub session).

## Review Focus

1. **Call loop between 629 and the office line.** A call forwarded from 629 must not ring 629 again, and a bridge call to 629 that Jesse misses must not come back in as a new caller. Expected: caller goes straight to the greeting and voicemail; the bounced leg is rejected as busy before it is answered, and a bounced booked call is marked missed. Tests in Task 4.
2. **Same person, two captures within minutes** (website then Meta, or a double submit). Expected: one lead, one instant text, one owner alert. Tests in Task 1 and Task 2.
3. **Opted out person comes back.** Someone who texted STOP later fills out the form. Expected: the lead is saved and Jesse is alerted, but no text goes to them, including the instant one. Test in Task 1.
4. **Lead with a missing or odd name** (phone only, "ABC Properties", all caps). Expected: texts read naturally with no blank greeting. Tests in Task 1 (`greeting`) and Task 10 (copy uses it).
5. **Jesse texts the office line from 629** (to take over, or by accident). Expected: never becomes a client or lead, "1" takes over the latest alerted lead, anything else gets no customer reply. Tests in Task 3.

---

## File Structure

| Path | Responsibility |
| --- | --- |
| `supabase/reference/live_2026-12-01/` | Live bodies of every function this plan replaces, with md5s, captured before editing |
| `supabase/migrations/20261201090000_leads_capture_into_fh_leads.sql` | Form and generic capture write `fh_leads`; `lead.captured` payload; client context gains `lead` |
| `supabase/migrations/20261201091000_owner_alerts_and_takeover.sql` | Known party lookup, owner alert texts, takeover, manual message pause |
| `supabase/migrations/20261201092000_office_line_fixes.sql` | `fh_resolve_client_locked` for the twilio functions, `fh_phone_numbers.voice_closing` (from the Tasks 3 and 4 review) |
| `supabase/migrations/20261201093000_call_booking_and_bridge.sql` | Appointment call fields, due call dispatch in the tick, call outcomes, booking action on approval |
| `supabase/migrations/20261201094000_calendar_busy.sql` | `fh_calendar_busy`, slots skip busy times, appointment changes queue calendar writes |
| `supabase/manual/20261201_parker_phase1_data.sql` | Parker agents, workflow versions, phone call booking type, org settings |
| `scripts/validate-parker-leads-sql.mjs` | PGlite checks for the five migrations |
| `scripts/validate-parker-copy.mjs` | Copy rule checks over every customer facing string in the data file |
| `supabase/functions/twilio-sms/index.ts` | Owner commands, office line lead capture |
| `supabase/functions/twilio-voice/index.ts` | Loop guards, voicemail leads, bridge recording setting, missed bridge event |
| `supabase/functions/automation-worker/index.ts` | Booking tools, slot context, reply aware cap, owner name guard, calendar job kinds |
| `netlify/functions/google-calendar-connect.js`, `google-calendar-callback.js` | Google OAuth start and finish |
| `src/screens/waiting/WaitingList.tsx`, `src/lib/waiting.ts` | "Waits for you" screen and its data |
| `src/screens/leads/LeadDetail.tsx` | "I've got this one" and call outcome buttons |
| `src/components/settings/GoogleCalendarConnect.tsx` | Connect button in Settings |

---

### Task 1: Leads land in fh_leads with a lead.captured event

**Files:**
- Create: `docs/superpowers/specs/2026-11-30-parker-agents-design.md`
- Create: `supabase/reference/live_2026-12-01/*.sql`, `supabase/reference/live_2026-12-01/md5.json`
- Create: `supabase/migrations/20261201090000_leads_capture_into_fh_leads.sql`
- Create: `scripts/validate-parker-leads-sql.mjs`
- Modify: `package.json` (`test:db` gains `node scripts/validate-parker-leads-sql.mjs`)

**Interfaces:**
- Produces: `fh_capture_lead_row(p_org_id uuid, p_client_id uuid, p_title text, p_notes text, p_source text, p_channel text) returns uuid` (lead id; reuses the client's open `fh_leads` row from the last 30 days, else inserts one with `status 'open'` and `user_id` of the org owner).
- Produces: `lead.captured` payload keys `lead_id uuid`, `lead_channel text` (one of `website`, `meta`, `office_line`, `voicemail`, `jobber`, `thumbtack`, `other`), `has_open_job boolean`, `is_new_lead boolean`, plus the existing keys. `contact_id` on the event is null.
- Produces: `fh_client_ctx(...)` result gains `lead` = `{id, title, notes, source, status, created_at}` of the client's newest open lead, or null.
- Produces: `fh_client_ctx(...)` result gains top level `greeting`: `Hi {First}` when the client's first name is one alphabetic word that is not a business word (`llc`, `inc`, `co`, `company`, `properties`, `property`, `construction`, `group`, `management`, `apartments`, `homes`, `realty`, `church`), title cased; otherwise `Hi there`.
- `fh_form_submit` and `fh_lead_capture` keep their signatures.

- [ ] **Step 1:** Copy the spec into the repo path above. Capture live definitions with `select pg_get_functiondef(oid)` for `fh_form_submit`, `fh_lead_capture`, `fh_client_ctx`, `fh_automation_tick`, `fh_booking_slots`, `fh_agent_run_approve`, `fh_notify_org`, `fh_message_hold`, and the active `fh_workflow_versions.definition` plus `fh_agents` rows for Parker; write each to the folder and their md5s to `md5.json`.
- [ ] **Step 2: Write the failing checks** in `scripts/validate-parker-leads-sql.mjs`, PGlite, baseline built from the captured live bodies (pattern of `scripts/validate-follow-ups-sql.mjs`):
  * `form capture creates one fh_leads row and no fh_contacts row`: submit `website_lead` with name, phone, message; assert `fh_leads` count 1 with `source 'website'`, `fh_contacts` count 0, one `lead.captured` event whose payload has `lead_id` equal to the new row, `lead_channel 'website'`, `is_new_lead true`.
  * `second capture within 30 days reuses the open lead`: same phone again through `fh_lead_capture(p_via 'meta_lead')`; assert still one `fh_leads` row, two events, second has `is_new_lead false` and `lead_channel 'meta'`.
  * `client with an open job is flagged`: client with an `fh_contacts` row `stage 'job'` and no `completed_at`; capture; assert payload `has_open_job true`.
  * `thumbtack and jobber are labeled`: sources `thumbtack` and `jobber` give `lead_channel` `thumbtack` and `jobber`.
  * `opted out client is captured but texts hold`: consent `sms_status 'opted_out'`, capture, then `fh_enqueue_message(... p_immediate => true)`; assert the lead exists and the message `hold_reason = 'opted_out'`.
  * `client context exposes the lead`: `fh_client_ctx(client)` returns `lead.id` of the open lead.
  * `greeting reads naturally`: client names `null`, `ABC Properties`, `MARY SMITH`, `5551234567` give `greeting` `Hi there`, `Hi there`, `Hi Mary`, `Hi there`.
- [ ] **Step 3:** Run `node scripts/validate-parker-leads-sql.mjs`. Expected: FAIL on the first check (`fh_contacts` count 1).
- [ ] **Step 4:** Write the migration: `create or replace` the three functions from their live bodies; capture paths call `fh_capture_lead_row` instead of inserting `fh_contacts`; `lead_channel` mapping: `website*` and form key `website_lead` give `website`, `meta*` and `meta_lead` give `meta`, `office_line` and `voicemail` pass through, `thumbtack*` and `jobber` as named, else `other`.
- [ ] **Step 5:** Run the script. Expected: all checks PASS. Run `npm run test:db`. Expected: PASS.
- [ ] **Step 6:** Dry run on production per README, applying the migration as Parker's owner inside a `do` block that captures one synthetic form submission for Parker and raises with the resulting row counts; confirm nothing remains after. Apply. Record the migration row.
- [ ] **Step 7: Commit** `feat(leads): capture writes fh_leads and emits lead.captured with lead_id`

### Task 2: Known parties, owner alert texts, and takeover

**Files:**
- Create: `supabase/migrations/20261201091000_owner_alerts_and_takeover.sql`
- Modify: `scripts/validate-parker-leads-sql.mjs`

**Interfaces:**
- Consumes: Task 1 event payload.
- Produces: columns on `fh_org_settings`: `owner_alert_phone text`, `owner_alert_quiet_start time default '21:00'`, `owner_alert_quiet_end time default '07:00'`.
- Produces: table `fh_owner_alerts(id uuid pk, org_id uuid, client_id uuid null, kind text, link text, message_id uuid, created_at timestamptz)`.
- Produces: `fh_known_party(p_org_id uuid, p_phone text) returns text` returning `'owner'` (matches `owner_alert_phone` or an org member profile phone), `'sub'` (`fh_subs`), `'partner'` (`fh_job_partners`), `'client'` (existing `fh_clients` with any lead, quote, job or message), or null.
- Produces: `fh_owner_alert(p_org_id uuid, p_client_id uuid, p_kind text, p_text text, p_link text) returns uuid` (message id or null when throttled). Sends SMS from the org default number to `owner_alert_phone`, purpose `owner_alert`, not attached to any customer conversation. Throttle: same `kind` and `link` within 5 minutes returns null. Between quiet start and quiet end the outbox row waits until quiet end.
- Produces: trigger on `fh_notifications` insert for kinds `new_lead`, `escalation`, `ai_draft`, `missed_call`, `voicemail`, `appointment` calling `fh_owner_alert` once per link (client id read from `client=` in the link or from `/leads/:id`).
- Produces: `fh_owner_takeover(p_org_id uuid, p_client_id uuid, p_source text) returns void`: adds tag `owner_handling`, cancels active workflow runs for the client with `fh_run_cancel`, rejects that client's `pending` and `proposed` agent runs.
- Produces: trigger on `fh_messages` insert: outbound, `sent_by_kind = 'user'`, client has an open lead, calls `fh_owner_takeover(..., 'manual_message')`.
- Produces: `fh_client_ctx(...)` `client` object gains `known_party` (the `fh_known_party` result for the client's phone).
- Produces: table `fh_opt_out_phones(org_id uuid, phone_e164 text, created_at timestamptz, primary key (org_id, phone_e164))`, written whenever `fh_consent_set` records `sms` `opted_out`, and checked by `fh_message_hold` (hold reason `opted_out`) so an opt out outlives any client delete or merge. No app path removes these rows.

- [ ] **Step 1: Write the failing checks:**
  * `known party`: a sub phone returns `'sub'`, owner phone `'owner'`, unknown `null`.
  * `owner alert throttles`: two `fh_owner_alert` calls with the same kind and link 1 minute apart create one `fh_messages` row to `+16294019356`; a third 6 minutes later creates a second.
  * `quiet hours wait`: alert at 23:30 Central has its outbox `next_attempt_at` at 07:00 next day.
  * `two owner notifications, one text`: `fh_notify_org` to two owner users with the same link creates one owner alert.
  * `takeover stops agents`: client with an active run and a proposed agent run; `fh_owner_takeover`; run status canceled, agent run rejected, tag present.
  * `manual message pauses`: insert an outbound user message for a client with an open lead; tag `owner_handling` present.
  * `owner alerts never show in a customer thread`: owner alert row has null `conversation_id`.
  * `opt out outlives the client`: opt out a client, delete the client row, create a new client with the same phone, enqueue an immediate SMS; hold reason `opted_out`.
- [ ] **Step 2:** Run the script. Expected: FAIL (`fh_known_party` does not exist).
- [ ] **Step 3:** Write the migration as specified above.
- [ ] **Step 4:** Run the script and `npm run test:db`. Expected: PASS.
- [ ] **Step 5:** Dry run, apply, record (README process).
- [ ] **Step 6: Commit** `feat(alerts): owner alert texts, known parties and takeover`

### Task 3: Office line texts (twilio-sms)

**Files:**
- Modify: `supabase/functions/twilio-sms/index.ts`
- Test: `src/lib/twilioSmsFunction.test.ts` (new, using `edgeRuntimeTestUtils`)

**Interfaces:**
- Consumes: `fh_known_party`, `fh_owner_takeover_internal` (the public `fh_owner_takeover` refuses the service role), `fh_lead_capture`, `fh_resolve_client_locked`, `fh_owner_alert`. Reply "1", only from `owner_alert_phone`, takes over the client on the newest `fh_owner_alerts` row of kind `new_lead` from the last 24 hours whose outbox row is `done` and whose client has an open lead.
- Produces: owner reply handling; lead capture for unknown senders with `p_via 'office_line'`.

- [ ] **Step 1: Write the failing tests:**
  * `owner reply 1 takes over the latest alerted client`: From `+16294019356`, Body `1`; expect `fh_owner_takeover` called with the client of the newest `fh_owner_alerts` row; no `fh_resolve_client` call; no `fh_messages` insert for a customer.
  * `owner other text is ignored`: Body `hello` from owner; no client, no lead, empty TwiML.
  * `unknown sender becomes an office line lead`: `fh_known_party` null and no open lead; expect `fh_lead_capture` with `p_via 'office_line'` after the message insert.
  * `known client text is not a new lead`: `fh_known_party` `'client'` with an open lead; no `fh_lead_capture`.
  * `STOP still opts out`: existing behavior unchanged.
- [ ] **Step 2:** Run `npx vitest run src/lib/twilioSmsFunction.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement in `twilio-sms/index.ts`; owner check runs before client resolution.
- [ ] **Step 4:** Run the test file and `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(sms): owner commands and office line leads`

### Task 4: Office line calls (twilio-voice)

**Files:**
- Modify: `supabase/functions/twilio-voice/index.ts`
- Test: `src/lib/twilioVoiceFunction.test.ts` (new)

**Interfaces:**
- Consumes: `fh_known_party`, `fh_lead_capture`, `fh_emit_event`, `fh_resolve_client_locked`, `fh_owner_alert`, `fh_phone_numbers.voice_closing`.
- Produces: event `call.bridge_missed` with payload `{appointment_id, client_id}`.

- [ ] **Step 1: Write the failing tests:**
  * `bounced bridge is rejected as busy`: inbound `From` equals any `fh_phone_numbers.e164` of the org; TwiML is `<Reject reason="busy"/>` as the first verb (Twilio never answers it), no client resolved, the original bridge message gets `call_status 'missed'`; a caller waiting on a dial is left to its own dial result.
  * `forwarded call skips the dial`: `ForwardedFrom` `+16294019356`; TwiML has `<Record` and no `<Dial`.
  * `repeat caller while the owner is still being rung skips the dial`: a dial message to the owner for the same `From`, still ringing and made within the number's `voice_timeout_sec` plus 15 seconds; no `<Dial`. One the owner answered, one that already rang out, or one older than that window does not stop a redial ringing him. The owner leg bounce check uses the same window.
  * `caller hangs up while 629 rings`: Twilio does not request the Dial action then (support article 55048623661851), so the `<Number>` noun asks for a `completed` status callback (`action=dial_status`). A leg never answered marks the call `missed` and emits the final `call.inbound` event; an answered leg marks it `completed` with no event, so a dial result with `DialBridged` false can still emit missed. Either order, or a repeat, gives one final event.
  * `blocked caller rings 629 first`: no message is stored; the Dial action carries `number_id` and `caller=blocked`, so an unanswered dial falls through to voicemail with the generic greeting and closing (they ask for a name and number and promise no text). The owner notice carries the transcript and a link to the recording.
  * `owner rules need an owner alert phone`: without `owner_alert_phone`, an owner, admin or manager text is stored as a normal text and their call rings through, as before this plan.
  * `voicemail from unknown caller becomes a lead`: transcription callback for a caller with `fh_known_party` null; `fh_lead_capture` with `p_via 'voicemail'` and the transcript as message.
  * `hang up without voicemail creates no lead`: dial result `no-answer`, no recording; `call.inbound` event emitted, no `fh_lead_capture`.
  * `bridge records only when allowed`: `voice_record false` gives a bridge `<Dial` with no `record` attribute.
  * `missed bridge emits event`: status callback for an outbox `call` row with `payload.appointment_id`, `CallStatus 'no-answer'`, and again for Jesse declining at the press 1 prompt; `call.bridge_missed` emitted both times.
  * `voicemail from a known party alerts with the transcript`: `fh_known_party` `'sub'`; `fh_notify_org` kind `voicemail` with the caller's name and transcript; no lead.
- [ ] **Step 2:** Run `npx vitest run src/lib/twilioVoiceFunction.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement; the greeting is the number's `voicemail_greeting` and the closing line its `voice_closing` (Parker's are set in Task 11); a number without them keeps the generic lines every number had before.
- [ ] **Step 4:** Run the test file and `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(voice): loop guards, voicemail leads, missed bridge event`

### Task 5: Booked calls ring 629 and record an outcome

**Files:**
- Create: `supabase/migrations/20261201093000_call_booking_and_bridge.sql`
- Modify: `scripts/validate-parker-leads-sql.mjs`

**Interfaces:**
- Consumes: `fh_book_appointment`, `fh_agent_request`, Task 2 alerts.
- Produces: columns on `fh_appointments`: `bridged_at timestamptz`, `call_outcome text check (call_outcome in ('book_visit','quote_no_visit','not_fit'))`, `outcome_at timestamptz`.
- Produces: `fh_dispatch_due_calls() returns integer`, called from `fh_automation_tick`: for `phone` location appointments with status booked, start within the past 2 minutes, `bridged_at` null, it enqueues an outbox `call` row (`owner_to` the org `owner_alert_phone`, `to` the client phone, `from` the org default number, `payload.appointment_id`) and sets `bridged_at`.
- Produces: `fh_call_outcome(p_appointment_id uuid, p_outcome text) returns jsonb` (org owner or manager only). `book_visit` starts `lead_qualifier` through `fh_agent_request` with mode `auto` and instructions to offer Free Estimate Visit times; `not_fit` starts it with mode `draft` and instructions for a short polite note; `quote_no_visit` returns `{quote_path}` for the app to open a new quote from the lead.
- Produces: `fh_agent_run_approve` applies proposal action `{type:'book', booking_type_key, start}` through `fh_book_appointment`, and refuses when there is no signed in user and the client is tagged `owner_handling` (closes the race where a run already in the worker texts after Jesse takes over).

- [ ] **Step 1: Write the failing checks:**
  * `due call dispatches once`: phone appointment starting 1 minute ago; two ticks; one outbox `call` row with `owner_to '+16294019356'`.
  * `visit appointments never dispatch`: `at_client_address` appointment; no call row.
  * `outcome book_visit starts an auto agent run`; `not_fit` starts a draft run; a crew member is refused with 42501.
  * `approving a draft with a book action books it`: appointment row exists at the proposed start.
- [ ] **Step 2:** Run the script. Expected: FAIL.
- [ ] **Step 3:** Write the migration; the tick replacement starts from the live body captured in Task 1.
- [ ] **Step 4:** Run the script and `npm run test:db`. Expected: PASS.
- [ ] **Step 5:** Dry run, apply, record.
- [ ] **Step 6: Commit** `feat(calls): booked calls bridge to the owner and record an outcome`

### Task 6: Worker books calls and guards replies

**Files:**
- Modify: `supabase/functions/automation-worker/index.ts`
- Modify: `src/lib/automationWorkerFunction.test.ts`

**Interfaces:**
- Consumes: `fh_booking_slots`, `fh_book_appointment`, `fh_client_ctx` with `lead`.
- Produces: agent tools `book_call {start: string}` and `book_visit {start: string}`, offered only when listed in the agent's `tools`. The prompt gets `AVAILABLE CALL TIMES` and, for `book_visit` agents, `AVAILABLE VISIT TIMES`: 6 slots in the next 7 days from `fh_booking_slots(org public key, 'phone_call' | 'free_estimate')`, shown in Central time. Spread over the week (Task 10 review, December 2 2026): day by day the earliest morning slot and the earliest at or after 1 pm, until 6, then the next earliest fill in; a booking must match one of exactly the offered times.
- Produces: guardrail keys `max_messages_per_client_per_day` (agent started) and `max_agent_texts_per_client_per_day` (all agent texts).
- Produces: when a run does not auto execute, a booking tool call is stored as proposal action `{type: 'book', booking_type_key: 'phone_call' | 'free_estimate', start: string}`, which Task 5's `fh_agent_run_approve` applies.

- [ ] **Step 1: Write the failing tests:**
  * `book_call books in auto mode`: model returns `propose_message` plus `book_call` with a listed start; `fh_book_appointment` called with `booking_type 'phone_call'`; status `auto_executed`.
  * `book_call with an unlisted time is refused`: start not among offered slots; no booking; run stays a draft with reason `time not offered`.
  * `reply inside an hour does not count toward 3`: three agent texts today, last inbound 10 minutes ago; auto send allowed.
  * `ceiling of 10 holds`: ten agent texts today; held with reason `daily agent text ceiling reached`.
  * `owner name blocks auto send`: body contains `Jesse`; held with reason `draft names the owner`.
  * `price line passes`: the exact price line auto sends.
- [ ] **Step 2:** Run `npx vitest run src/lib/automationWorkerFunction.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. The owner name check reads first and last name from the org owner's profile; whole word, case insensitive. `saveAgentRun` updates a run only while its status is still the one the worker expects, and the worker skips auto send when the client is tagged `owner_handling`; add a test where the run is rejected mid call and nothing is sent. Pass `lead: ctx.lead` into the agent prompt.
- [ ] **Step 4:** Run the file and `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): booking tools, reply aware caps, owner name guard`

### Task 7: Connect Google Calendar

**Files:**
- Create: `netlify/functions/google-calendar-connect.js`, `netlify/functions/google-calendar-callback.js`
- Create: `src/components/settings/GoogleCalendarConnect.tsx`
- Modify: the Settings screen to render it for owners
- Test: `src/lib/googleCalendarFunction.test.ts`

**Interfaces:**
- Produces: `fh_integrations` row `provider 'google_calendar'`, `config {calendar_id: 'primary', email}`; refresh token in `fh_integration_secrets`; state through `fh_oauth_states`.
- Env: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` on Netlify and as edge secrets.
- Scopes: `https://www.googleapis.com/auth/calendar.events` and `https://www.googleapis.com/auth/calendar.freebusy`.

- [ ] **Step 1: Write the failing tests:** connect returns an auth URL with both scopes, `access_type=offline`, `prompt=consent` and a stored state; callback with a bad state returns 400 and stores nothing; good callback stores the token server side only and never returns it; a crew member gets 403.
- [ ] **Step 2:** Run `npx vitest run src/lib/googleCalendarFunction.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement both functions and the button (shows "Connected as {email}" with a disconnect that hides the row).
- [ ] **Step 4:** Run the file, `npm test`, `npm run typecheck`, `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(calendar): connect Google Calendar`

### Task 8: Calendar writes and busy times

**Files:**
- Create: `supabase/migrations/20261201094000_calendar_busy.sql`
- Modify: `supabase/functions/automation-worker/index.ts`, `src/lib/automationWorkerFunction.test.ts`, `scripts/validate-parker-leads-sql.mjs`

**Interfaces:**
- Produces: table `fh_calendar_busy(org_id uuid, starts_at timestamptz, ends_at timestamptz, source text, synced_at timestamptz)`.
- Produces: trigger on `fh_appointments` insert and update of `starts_at`, `ends_at` or `status` enqueueing outbox kind `gcal_event`; `fh_automation_tick` enqueues one `gcal_busy` per connected org every 10 minutes.
- Produces: worker kinds `gcal_event` (insert, patch or cancel the Google event; stores the Google event id in `fh_external_refs`) and `gcal_busy` (freebusy for the next 21 days replaces that org's rows).
- Produces: `fh_booking_slots` skips any slot overlapping `fh_calendar_busy`. Events Fieldhorse itself wrote are not counted as busy twice (match by `fh_external_refs`).

- [ ] **Step 1: Write the failing checks and tests:** a busy block from 10:00 to 11:00 removes the 10:00 and 10:30 call slots; a canceled appointment queues a cancel; worker `gcal_event` posts title `Call: {client name}` or `Visit: {client name}`, the client address for visits, and a link to the lead, and nothing else: no phone number, email, lead notes or summary in the title, description or location (Jesse's Muse from Meta reads this calendar; decided December 1 2026); `gcal_busy` replaces rows; a 401 from Google marks the integration `needs_reconnect` and alerts the owner once.
- [ ] **Step 2:** Run both test commands. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `node scripts/validate-parker-leads-sql.mjs` and `npx vitest run src/lib/automationWorkerFunction.test.ts`. Expected: PASS.
- [ ] **Step 5:** Dry run, apply, record.
- [ ] **Step 6: Commit** `feat(calendar): write events and respect busy times`

### Task 9: Waits for you screen and lead buttons

**Files:**
- Create: `src/lib/waiting.ts`, `src/lib/waiting.test.ts`, `src/screens/waiting/WaitingList.tsx`, `src/screens/waiting/waiting.css`
- Modify: `src/App.tsx` (routes `/waiting`, `/waiting/:runId`), app navigation, `src/screens/leads/LeadDetail.tsx`

**Interfaces:**
- Consumes: `rpcApproveDraft`, `rpcRejectDraft` patterns in `src/lib/inbox.ts`; `fh_owner_takeover`; `fh_call_outcome`.
- Produces: `loadWaiting(orgId: string): Promise<WaitingItem[]>` where `WaitingItem = { runId: string; clientId: string; clientName: string; town: string | null; agentName: string; kind: 'draft' | 'escalation'; body: string | null; summary: string | null; holdReason: string | null; refusedBooking: { bookingTypeKey: string; start: string; reason: string } | null; createdAt: string }`, newest first. `holdReason` is the run's `error` (why the worker held it, such as `time not offered` or `message confirms a time that was not booked`); `refusedBooking` is `proposal.refused_booking`.
- Produces: `takeOver(clientId: string): Promise<void>`, `setCallOutcome(appointmentId: string, outcome: 'book_visit' | 'quote_no_visit' | 'not_fit'): Promise<{ quotePath?: string; needsOwner: boolean; already: boolean }>` (from `fh_call_outcome`'s `quote_path`, `needs_owner`, `already`). When `needsOwner` is true the screen tells Jesse no agent will follow up and he should text them himself. quote_no_visit takes the client over (`owner_handling`) and opens the quote path. Approve buttons show only for owners, admins and managers (`fh_agent_run_approve` refuses everyone else with 42501).

- [ ] **Step 1: Write the failing tests:** `loadWaiting` maps a proposed run and an escalation, with `holdReason` and `refusedBooking`; send calls approve with the edited body; skip calls reject; `takeOver` calls `fh_owner_takeover`; the call outcome panel shows only after a phone appointment's start time and hides once an outcome is set.
- [ ] **Step 2:** Run `npx vitest run src/lib/waiting.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Phone first; clean sans serif; cards with depth and one clear focus per card; no wall of text rows; every item can be skipped. Every draft shows its hold reason, and a refused booking (the type and time the agent tried, and why it was refused), so Jesse sees why it waits and never approves a text that promises a time nobody booked.
- [ ] **Step 4:** Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run audit:design`. Expected: PASS.
- [ ] **Step 5:** Screenshot at 390 and 1440 wide with Playwright against a local build and look at both.
- [ ] **Step 6: Commit** `feat(app): waits for you screen, take over and call outcome`

### Task 10: Parker data: agents, workflows, booking type, settings

**Files:**
- Create: `supabase/manual/20261201_parker_phase1_data.sql`, `scripts/validate-parker-copy.mjs`
- Modify: `package.json` (`test:db` gains the copy check)

**Interfaces:**
- Consumes: everything above.
- Produces for Parker only:
  * `fh_org_settings`: `owner_alert_phone '+16294019356'`; Jesse's user id in `owner_notify_user_ids`.
  * Booking type `phone_call`: name `Phone call with a Parker representative`, 15 minutes, `location_mode 'phone'`, `min_notice_hours 2`, `max_days_ahead 7`, `max_per_day 20`, `buffer_after_min 15`, `reminder_offsets_min {60}`, `slot_interval_min 30` (so the 15 minute buffer is real), `availability` weekdays 08:30 to 18:00 Central (Parker's business hours start at 07:30, but a 60 minute reminder before an 8:00 call would wait for the 8 am send window and go out at the call time; moved from 08:00 to 08:30 in the Task 10 review, December 2 2026; Jesse to be told). `max_per_day` is 20, not 8 (Task 10 review, December 2 2026): `fh_booking_slots` stops listing a day once booked plus listed times reach it, so 8 hid every afternoon; 20 lists the whole 8:30 to 5:30 day (19 times) and still caps booked calls. No slot may fall in the owner alert quiet hours (9 pm to 7 am), or dispatch skips it as quiet_hours. Hours, length and notice are placeholders until Jesse confirms.
  * Agents `lead_qualifier`, `follow_up`, `client_comms`: prompts say "texting for Parker Construction Co." and never use `{{company.owner_name}}` or `{{company.owner_first_name}}`; carry the services and area facts from spec section 7 and the price line; `lead_qualifier` autonomy `auto_within_rules`, tools `propose_message, add_tag, escalate, book_call, book_visit`; guardrails `escalate_keywords` per Global Constraints plus `suing` and `lawsuit`, `max_messages_per_client_per_day 3`, `max_agent_texts_per_client_per_day 10`, `business_hours_only true`, `never_promise_price true`, `never_name_owner true`, `no_dashes true` (merged into the existing object; see the Task 6 and Task 10 review notes below).
  * Workflow `speed_to_lead` v2: trigger `lead.captured` filtered on `lead_channel in (website, meta, office_line, voicemail)` and `has_open_job` not true; steps: notify kind `new_lead` first (alert text format below), so Jesse hears about every new request, even from a client he took over; a client tagged `owner_handling` stops there; everyone else is tagged `agent_lead`, then a new (`is_new_lead`) `website` or `meta` lead gets an immediate SMS (copy below) and a repeat request gets the alert only, then wait for reply 4 hours, nudge 2, wait 1 business day, nudge 3, wait 3 business days, nudge 4, tag `no_response`; goal `appointment.booked`; stop on reply. No call step, no email steps. A wait with `business_hours` counts calendar days, weekends included, and only moves the due time into the send window: "1 business day" from a Friday lands on Saturday.
  * Workflow `lead_qualifier_ai` v2: trigger `message.inbound` for clients with an open lead, tagged `agent_lead` and without tags `owner_handling`, `active_client` or `needs_owner`; a one minute wait, then agent step `lead_qualifier`, mode `auto`. The waiting run is exclusive, so a burst of texts becomes one run whose agent reads them all.
  * Workflow `missed_call_text_back` v2: copy below; known parties still get it. Notify Jesse right away only when the caller is a known party (branch on `fh_known_party`, exposed as `client.known_party` in context); unknown callers alert him only through the lead created when they reply or leave a voicemail, so hang up robocalls never text him.
  * Workflow `existing_client_request` (new): trigger `lead.captured` with `has_open_job` true; notify kind `new_lead` titled `Request from current client {{name}}`; no customer text.
  * Workflow `call_reschedule` (new): trigger `call.bridge_missed`; agent step `lead_qualifier` mode `auto` with instructions to apologize briefly and offer new call times.
  * Workflow `appointment_confirmation` v2: confirmation copy by booking type and a notify kind `appointment`.
- Copy, exact:
  * Instant: `{{greeting}}, this is Parker Construction Co. We got your request and are glad you reached out. What kind of project are you planning?`
  * Missed call: `Hi, this is Parker Construction Co. Sorry we missed your call. What can we help you with? Just reply here.`
  * Call confirmation: `You are all set. A Parker representative will call you {{appointment.start_local}} from this number. Reply here if you need a different time.`
  * Call reminder: `Reminder from Parker Construction Co.: a Parker representative will call you {{appointment.start_local}}. Reply here if anything changes.`
  * Nudge 2: `{{greeting}}, Parker Construction Co. again. Is text the easiest way to reach you? Happy to answer any questions right here.`
  * Nudge 3: `{{greeting}}, just checking in from Parker Construction Co. Still thinking about your project? Reply with a good time and we will set up a quick call.`
  * Nudge 4: `{{greeting}}, this is our last check in from Parker Construction Co. Whenever you are ready, just reply here.`
  * Owner alert, new lead: `New lead: {{name}}, {{town}}. {{summary}} From {{lead_channel}}. Reply 1 to take this one. {{link}}`
- Notes from the Tasks 3 and 4 review:
  * Never write "stop" in an owner alert. A STOP reply opts 629 out at the carrier and kills every alert.
  * The new lead alert must use notify kind `new_lead`; twilio-sms only takes "1" for `new_lead` alerts under 24 hours old whose client has an open lead.
  * `message.inbound` fires before an office line lead exists, so `lead_qualifier_ai` misses the very first text. For `lead_channel office_line`, `speed_to_lead` runs agent step `lead_qualifier` mode `auto` right after the notify; `lead_qualifier_ai` handles later texts.
  * Before writing the `missed_call_text_back` v2 filter, confirm in Twilio's docs which status a caller hanging up while 629 rings produces, and include it if it means missed.
    Checked December 1 2026: Twilio's `<Dial>` page (twilio.com/docs/voice/twiml/dial) does not say which `DialCallStatus` that produces, or whether the action URL is requested at all after the caller hangs up; it defines `canceled` only as "The call was canceled via the REST API before it was answered." The Call resource page and the call status support article say the same of `canceled`. The TwiML changelog (2020.12.09) says a hang up during screening (the `<Number url>` whisper) reports `completed`. twilio-voice now records `completed` with no time on the line, or with `DialBridged` false, as `missed`, and keeps `no-answer`, `busy`, `failed` and `canceled` as Twilio sends them. Second review, same day: Twilio's support article 55048623661851 says the Dial action is not requested at all when the caller hangs up first, so twilio-voice also asks for the `<Number>` status callback, which marks that call `missed` (already in the v1 filter). The live v1 filter has `no-answer, busy, missed, voicemail, failed`; add `canceled` in v2 to be safe, and confirm the real status with a test call in Task 12 (call the office line, hang up while 629 rings, read `call_status` on the message).
  * Owner alert, booked call: `Call booked: {{name}} {{appointment.start_local}}. {{summary}} {{link}}`
- Notes from the Task 6 review:
  * Agent guardrails are merged into each agent's existing `guardrails` object (`guardrails || jsonb_build_object(...)`), never replaced, so keys already there survive. The copy check asserts that `business_hours_only`, `never_promise_price` and `never_name_owner` are `true` for `lead_qualifier`. The worker runs the owner name guard only where `never_name_owner` is `true`, and applies the send window (with the first text any hour) only where `business_hours_only` is `true`; without `max_agent_texts_per_client_per_day` every agent text counts toward `max_messages_per_client_per_day`, replies too.
  * Escalation keywords match whole words with a plain plural or past tense, so "suing" and "lawsuit" are listed on their own for Parker.
  * `lead_qualifier_ai` v2 skips clients tagged `needs_owner` (an escalation waiting on Jesse), as well as `owner_handling` and `active_client`.
  * Any company that switches an agent to auto (`mode auto` with autonomy `auto` or `auto_within_rules`) and sets `business_hours_only` gets the first text any hour: the first text a client ever gets, answering their text from the last hour, goes out outside the send window. Note it wherever another company turns agents on.
  * `appointment_confirmation` v2 must be active before `lead_qualifier_ai` goes live: agents never confirm a booked time themselves, so without it a booked client hears nothing.
  * `appointment_confirmation` v2 is the only booking confirmation text. It fires on every `appointment.booked` (agent, booking page or app), renders the time from the database (`{{appointment.start_local}}`), and drops the v1 email step. Agents never confirm a time themselves: `book_call` and `book_visit` tell the model to call them alone, and when no booking comes with a text, the worker holds it if it asserts a set time ("you're all set", "your call is booked", "see you Friday", a sentence opening "All set") and either the client has no upcoming appointment or the text names a weekday none of them falls on in the company's zone. Talk about booking ("let's get a call scheduled", "once your call is booked") goes out.

- Notes from the Task 10 review (December 2 2026):
  * The engine's render context had none of `{{appointment.start_local}}`, `{{town}}`, `{{summary}}` or `{{lead_channel}}`; `20261202090000_workflow_ctx_alert_fields` adds them to `fh_client_ctx` (keys only added). `start_local` reads "Thu, Dec 3 at 9:00 AM"; the reminder sweep keeps its own "Thu Dec 03 at 09:00 AM". The data file raises unless that migration is applied first.
  * A notify step's link is not rendered, so new lead alerts link to `/inbox?client={client}` (the default); `fh_owner_alert` adds that address on its own line, which is the plan's `{{link}}`.
  * `speed_to_lead` tags `agent_lead`, and `lead_qualifier_ai`, a reply of 1 (twilio-sms) and twilio-sms's "the agents have it" all require it, so leads from before go live never get an agent. twilio-sms also counts the agents as working only while `lead_qualifier_ai` is active and the `lead_qualifier` agent is active; otherwise the owner gets the text.
  * `no_dashes` (Parker only): the worker turns a hyphen between letters into a space and a dash between words into a comma, then holds a draft that still has a dash ("draft has a dash") or says general contractor ("draft says general contractor").
- [ ] **Step 1: Write the failing check** `scripts/validate-parker-copy.mjs`: parse every quoted customer facing string in the data file (message bodies, prompts, booking texts) and assert none contains `-`, `–`, `—`, `general contractor` (any case), `Jesse`, `owner_name`, `owner_first_name`, or `$`; assert the price line appears verbatim in the `lead_qualifier` prompt; assert every customer text that greets someone starts with `{{greeting}}` and none uses `{{first_name}}`.
- [ ] **Step 2:** Run `node scripts/validate-parker-copy.mjs`. Expected: FAIL (file missing).
- [ ] **Step 3:** Write the data file. Workflow versions go through `fh_workflow_validate` then `fh_workflow_publish`; all workflows stay `paused`.
- [ ] **Step 4:** Run the copy check and `npm run test:db`. Expected: PASS.
- [ ] **Step 5:** Dry run on production as Parker's owner inside a `do` block that raises with the new agent prompts' md5s and workflow validation results; then apply. Workflows remain paused.
- [ ] **Step 6: Commit** `chore(parker): phase 1 agents, workflows, call booking type and settings`

### Task 11: Deploy and connect the outside pieces

**Files:**
- Modify: `supabase/README.md` (record what was deployed and applied)

- [ ] **Step 0:** Merge `parker-leads-phase-1` to main and let Netlify deploy the app. The owner's alert texts open `/waiting/{run}`, and the Settings calendar card (Step 7) and the call outcome panel exist only on this branch. Do this before Parker's data file is applied (Task 10) and before Step 7. Expected: the deploy finishes and `/waiting` loads for Jesse.
- [ ] **Step 1:** Deploy `twilio-sms`, `twilio-voice`, `automation-worker`, `public-api`, `meta-leads` from the repo with each folder's own copy of `_shared/lib.ts`. Verify by downloading each and comparing md5 with the repo file. Expected: match.
- [ ] **Step 2a:** Jesse creates a Google Cloud OAuth client (web application, redirect URI `https://fieldhorse.app/.netlify/functions/google-calendar-callback`) on the Google account that owns his calendar, and enters the client id and secret himself in Netlify and Supabase.
- [ ] **Step 2:** Edge secrets present: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, `WORKER_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `META_APP_SECRET`. Check names only, never print values. Expected: all listed.
- [ ] **Step 3:** With Jesse's OK, buy one local Twilio number. Insert `fh_phone_numbers` for Parker: label `Parker Construction Co.`, `is_default true`, `voice_forward_to '+16294019356'`, `voice_timeout_sec` below the carrier's no answer forward delay on 629 (ask Jesse's carrier; use 15 until known), `missed_call_text_back true`, `voice_record false`, `voicemail_greeting 'Thanks for calling Parker Construction Co. Please leave a short message and we will text you right back.'`, `voice_closing 'Thanks. We got your message and will text you right back.'` (the code fallbacks stay generic for other orgs; `voice_closing` needs `20261201092000_office_line_fixes` applied). Set Twilio's SMS URL to `{FUNCTIONS_URL}/twilio-sms`, voice URL to `{FUNCTIONS_URL}/twilio-voice?action=inbound`, status callbacks as the functions expect. Check Twilio's "Enforce HTTP Auth on Media URLs" setting: if it is on, the "Listen:" recording link in blocked caller and owner voicemail notices will ask for a login, so either turn it off with Jesse's OK or open recordings through Fieldhorse instead; report which.
- [ ] **Step 4:** Jesse completes A2P 10DLC brand and campaign registration for Parker Construction Company LLC, typing the tax ID himself. Record approval status in `fh_phone_numbers.sms_registration`. Expected: approved before Task 12.
- [ ] **Step 5:** Website: Fluent Forms webhook to `{FUNCTIONS_URL}/public-api/forms/kH2DKKenfGR2tBouRQ6r/website_lead`, mapping name, phone, email, address, message, service and `sms_consent`; add the consent line Jesse approves under the phone field. Build the hidden test page (no Meta pixel, `noindex`, not in menus or sitemap). Keep the existing email notice. If Fluent Forms cannot send webhooks on his plan, stop and report options.
- [ ] **Step 6:** Meta: subscribe the Parker page to `leadgen` for the `meta-leads` function with Andrew's help; send one lead from Meta's lead ads testing tool. Expected: lead in `fh_leads` with `lead_channel 'meta'`. If page access stalls, report and fall back to pointing ads at the landing page form.
- [ ] **Step 7:** After Step 0 (the card is on the merged app) and, best, after `20261202091000_gcal_resync_cancelled` is applied: Jesse connects Google Calendar in Settings. Expected: `fh_integrations` row active and a `gcal_busy` run fills `fh_calendar_busy`.
- [ ] **Step 8:** Turn off Jobber request auto replies and point any Jobber request form on the site at Fieldhorse. Jesse confirms in Jobber.
- [ ] **Step 9: Commit** `docs(supabase): record phase 1 deploys and settings`

### Task 12: Go live acceptance

- [ ] **Step 1:** Unpause `missed_call_text_back` only. Call the office line from a test phone and let it ring out. Expected: 629 rings first; after 20 seconds the greeting plays; a voicemail lands as a lead; text back within 60 seconds. 629 also gets one new lead alert for the stranger's voicemail: while `speed_to_lead` is not active, `twilio-voice` sends it through `fh_owner_alert` itself (and `twilio-sms` does the same for a stranger's first text to the office line). A call from a known party (a test phone saved as a sub) that rings out does alert 629.
- [ ] **Step 2:** Unpause `speed_to_lead`, `lead_qualifier_ai`, `appointment_confirmation`, `call_reschedule`, `existing_client_request`. Run every item in spec section 9 "Done means" with test phones, direct posts and the hidden test form, plus a double submit of the hidden form 60 seconds apart. Expected: each passes, and the double submit gives one lead, one instant text and one owner alert; record results. Also mark one test lead quoted while its speed_to_lead run waits: expected, the run ends ("lead closed") and no nudge follows (needs `20261202091000`).
- [ ] **Step 3:** Confirm no message went to any lead created before go live: `select count(*) from fh_messages m join fh_leads l on l.client_id = m.client_id where l.created_at < :go_live and m.created_at >= :go_live and m.sent_by_kind = 'agent'`. Expected: 0. (Workflow texts are left out on purpose: a missed call text back still goes to anyone who calls, old leads included.)
- [ ] **Step 4:** Jesse sets 629 to forward unanswered calls (not all calls) to the office line. Call 629 from a test phone and decline. Expected: caller reaches the greeting, 629 does not ring a second time. Also confirm what the carrier does when the office line rejects its forwarded leg as busy: the original call should see busy or no answer and the caller should hear the greeting. If the carrier sends callers to 629's own voicemail instead, stop and revisit (one option, needing Jesse's OK: forward 629 to a second Twilio number). Then call the office line from 629. Expected: no client is created and no text back goes to 629.
- [ ] **Step 5:** Write `claude/Fieldhorse Phase 1 Go Live` doc in the project with results and anything held.
