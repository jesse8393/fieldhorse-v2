# Parker Agents in Fieldhorse: Design

November 30 2026. Status: draft for Jesse's approval. Nothing gets built until he approves this.

## 1. Why

Jesse wants Parker Construction Company to run at full speed without him being the bottleneck. He saw an Instagram reel (hanmakii, "The Construction Company Run By 52 AI Agents") and wants the same idea, built for Parker, living inside Fieldhorse. Fieldhorse becomes the one place Parker runs, and Jobber goes away.

This is for Parker's own use, and maybe a few friends later. It is not being built to sell. Every decision favors what makes Parker run better over what would make a nicer product for other contractors.

The company goal behind it: grow Parker from about $10k a month to $150k a month without adding headcount at the same rate.

## 2. Goals, non goals, anti goals

**Goals**
* Every new lead gets a text within a minute, gets qualified, and gets a phone call booked with a Parker representative without Jesse touching it. The call decides whether the job is worth a visit.
* Agents handle each department of the business, one department at a time, each fully working before the next starts.
* Jesse only sees what needs him: money decisions, complaints, anything unusual. Those wait for his yes.
* Everything Fieldhorse books shows on his Google Calendar, so his phone calendar and Muse see it.
* Jobber data moves into Fieldhorse, and Jobber is cancelled.

**Non goals**
* Selling Fieldhorse or polishing it for other contractors.
* Building all 52 agents from the reel. The count does not matter. Working departments matter.
* A crew department right now. Parker has no employees; every trade is subcontracted. Crew comes later, when it applies.
* Moving Jesse's 629 401 9356 number off his phone.
* A minimum job size. Every lead in the services list gets a call.

**Anti goals (failure even if it technically works)**
* An agent quotes a price, promises a date, or argues with a client.
* An agent names Jesse to a customer. Customers hear "a Parker representative" or "our team".
* The day it turns on, it blasts texts at the old backlog of leads.
* Leads still slip through because an alert did not reach Jesse.
* Testing submits a real form on parkerconstructioncompany.com (standing rule: never submit forms on his site; Meta charges for test leads).
* Copy that breaks his brand rules: no dashes or hyphens in any customer facing text, never the words "general contractor", describe Parker only as a construction company, no invented numbers or guarantees, never disparage other contractors.
* A dashboard that looks done before the thing works.

## 3. Constraints

* Stack: Fieldhorse is React plus Vite on Netlify, Supabase backend (project pnmhblvslftdzfcdezbw), repo github.com/jesse8393/fieldhorse-v2, local copy at C:\Users\Jesse\OneDrive\Desktop\fieldhorse-v2. Parker is org 6aabcb55-c23a-4c11-b7a0-9a7e4493b9a9. Work stays inside the Parker org; Shyld is out of scope.
* Business texting in the US needs carrier registration (A2P 10DLC) before messages deliver reliably. Approval can take days to weeks. Timing is not confirmed; check Twilio's current guidance.
* Jesse enters the company tax ID and any account passwords himself during registration. Nobody else types those.
* Buying a Twilio number or anything else that costs money needs Jesse's explicit OK first.
* Stripe is not available to Jesse. Online payments need another processor (matters for the billing phase, not Phase 1).
* Jesse talks to people on 629 401 9356 and keeps it on his phone. His personal number is separate and stays out of this entirely.
* Every Thumbtack lead stays out of all lead lists, alerts and agent work. He considers it a scam platform.
* Everything Jesse sees in Fieldhorse must be deletable by him.

## 4. Approaches considered

1. **One department at a time, each fully working before the next. Picked.** Builds on the agent runtime, texting and workflows already in Fieldhorse (section 6). Jesse gets real value from Phase 1 within days of carrier approval, and every later phase lands on something proven.
2. **Build the whole department map and all agent shells first, wire them later.** Looks like the reel fast, but nothing works start to finish for weeks. Rejected: it produces a dashboard that looks done before it works.
3. **Run agents outside Fieldhorse first (scheduled Claude tasks against Jobber, Gmail, Calendar), move them in later.** Fastest first automation, but builds everything twice and keeps Jobber alive. Rejected.
4. **Hire an outside agency (the reel's company) or go back to GoHighLevel.** Rejected by Jesse: he wants it his, inside Fieldhorse, and calls GHL a waste of money.

Jesse handed over the how ("I want it built right and deployed"), so approach 1 is the call.

## 5. Decisions

**Made by Jesse**
* Built for Parker, inside Fieldhorse. Not for sale.
* Agents get their own new Twilio number (the "office line"). 629 401 9356 stays on his phone as is.
* **Call before visit:** the agent books a phone call with "a Parker representative" before any visit. The call checks whether the job is worth going to see, given how high prices are right now. Agents never say Jesse's name to customers.
* **No minimum job size.**
* **New leads get quoted in Fieldhorse from day one.** Jobber only finishes jobs already running there until the Jobber move. Jobber's automatic lead texts and replies get turned off so nobody hears from two systems.
* **His carrier allows call forwarding** from 629 to another number.
* Department order as proposed in section 8. Crew department added later; job costing depth varies by job.

**My calls (Jesse can change any of these)**
* **Autonomy rule:** routine messages send on their own. Bids, change orders, complaints, insurance, legal words, and anything over $10,000 wait for his tap. The $10,000 line is a setting. In Fieldhorse terms, agents run with autonomy `auto_within_rules`, plus the existing guardrails.
* **Instant reply any hour, conversation in hours:** the first "got your request" text goes out within a minute at any hour, because the person just asked. Everything after that (qualifying, follow ups, reminders) stays inside the existing 8 am to 8 pm send window. Not legal advice; Jesse should confirm he is comfortable with this.
* **Muse connects through Google Calendar.** Fieldhorse writes booked calls, visits and job events to Jesse's Google Calendar. If Muse is linked to that calendar, it sees them. No direct Muse hookup was found; revisit if Meta adds one.
* **Alerts reach Jesse by text on 629**, sent from the office line, with a link into Fieldhorse. In app notifications alone are not enough; that is how leads have slipped before.
* **Booked calls come from the office line.** At call time, Fieldhorse rings Jesse's 629 first and connects him to the customer when he answers (the existing owner first call feature), so the customer sees the same number that has been texting them.
* **After each call, Jesse taps one outcome** in Fieldhorse: book a visit (the agent texts visit times and books it), quote without a visit, or not a fit (the agent sends a polite note he approves first). If he misses the call, the agent texts the customer to reschedule.
* **Where Parker works is information, not a gate.** Every lead in the services list gets a call, wherever it is. The alert to Jesse shows the town, so he can judge distance on the call. Services Parker does not offer (HVAC, snow and salt) go to Jesse instead of being turned away.
* **Missed calls on 629 roll over to the office line** using "forward when unanswered" (also called no answer or conditional forwarding), never "forward all calls". Forwarding all calls would stop 629 from ringing his phone and would loop with the office line, which rings 629 first. He sets this up only after the office line exists. The caller hears a short greeting and gets a text right away. A live AI voice answering calls is a later add, not Phase 1. This replaces his carrier voicemail for missed calls: voicemails land in Fieldhorse instead, recorded and transcribed, and the transcript is texted to him.
* **Known people are never treated as new leads.** A caller or texter who matches an existing client, contact, sub, or job partner in Fieldhorse skips the lead flow. They get only the voicemail and text back treatment, and Jesse gets the alert with their name.
* **Robocalls do not alert him.** An unknown caller who hangs up without a voicemail gets the text back, but Jesse is alerted only once that person replies or leaves a voicemail. No paid spam check in Phase 1.
* **Returning people:** the instant text is triggered by a new inbound request after go live, not by when the record was created. Someone already in Fieldhorse who fills out the form after go live gets the normal flow. Old records never get outreach the agents start on their own. A person who once came from Thumbtack and now comes through the website is a website lead. Someone with an open job goes to the client comms agent and Jesse, not the lead qualifier.
* **Price questions:** the agent answers with one fixed line and keeps booking the call, and Jesse gets a heads up. Draft line for his approval: "Every project is different, so pricing gets covered on your call with a Parker representative." Insurance, legal, complaint and anything unusual still stop the thread and wait for him.
* **Jesse taking over:** every lead alert includes a reply option ("reply 1 and I'll stop") and the lead has an "I've got this one" button in Fieldhorse. Either one stops the agents on that lead for good. Any message Jesse sends from Fieldhorse to that lead pauses the agents too.
* **Daily text limit:** the limit of three counts only texts the agent starts on its own, like follow ups and nudges. Replies inside a live conversation (the lead texted within the last hour) do not count, with a hard ceiling of ten agent texts per person per day.
* **Deleting:** deleting hides things from Jesse's view but keeps them stored. Opt outs (STOP) are kept forever and cannot be deleted, so no one who opted out is ever texted again. The activity log is kept.
* **Testing the live form:** a hidden copy of the website form on a test page with no Meta pixel, not indexed, removed after the test. The live form is never submitted.

## 6. What already exists (checked November 30 2026)

Fieldhorse has most of the engine. It has never run for Parker.

* **Agents:** `fh_agents` has seven Parker agents, all active, all in draft mode: lead_qualifier, follow_up, client_comms, proposal_writer, claims_correspondence, ar_tracker, review_responder. Their prompts already carry the brand rules. Several prompts name the owner to customers through `{{company.owner_name}}` and `{{company.owner_first_name}}`; those must change to "a Parker representative". `fh_agent_runs` has zero rows ever.
* **Workflows:** `fh_workflows` has ten Parker workflows, all paused: speed_to_lead, missed_call_text_back, lead_qualifier_ai, appointment_confirmation, appointment_no_show, quote_follow_up, invoice_reminders, review_request, new_job_welcome, reactivation. `fh_workflow_runs` has zero rows.
* **Engine:** edge function `automation-worker` drains `fh_outbox` every minute via pg_cron (`fh_automation_tick`). It sends SMS through Twilio, email through Resend, places owner first calls, voice drops, Messenger replies, webhooks, and runs agents on Claude with tool calls (propose_message, add_tag, set_stage, create_task, escalate, no_action). Auto send checks the send window, a per client daily cap, escalation keywords, and blocks any draft with a dollar amount. Push notifications are a stub ("push not wired yet").
* **Other functions:** twilio-sms, twilio-voice, meta-leads, jobber, email-events, public-api, all deployed.
* **Not connected:** `fh_phone_numbers` is empty (no number), `fh_channels` empty, `fh_messages` empty, `fh_integrations` empty. Whether the Twilio, Anthropic and Resend secrets are set in the edge function environment is unknown; the worker defers jobs when they are missing.
* **Settings for Parker:** engine_enabled true, send window 8 am to 8 pm Central, hold everything outside the window, business hours weekdays 7:30 am to 6 pm, Google review link set, `owner_notify_user_ids` empty (nobody gets notified).
* **Booking:** one booking type, "Free Estimate Visit": 60 minutes, at the client's address, up to 4 a day, 12 hours notice minimum, up to 21 days out, 30 minute buffer after, reminder texts at 24 hours and 2 hours. There is no phone call booking type yet.
* **Forms:** "Website lead form" and "Meta lead ad" exist in `fh_forms`, with zero submissions.
* **Leads today:** 95 leads, 80 open. 53 are Thumbtack, 25 came from Jobber (import on November 18), none from the website or Meta. Jobber requests still sync every five minutes (`fh_jobber_drain`).
* **Website:** WordPress with Fluent Forms on parkerconstructioncompany.com. Leads arrive as emails and Jobber requests today. Meta instant form leads stay inside Meta and have been missed before (November 8).
* **Follow up engine:** daily job queues day 3, 7, 14, 30 drafts and review asks, auto_send off.
* **Quoting:** the AI estimator and quote builder worked end to end in the July 26 test (a fence bid pushed to a quote and deleted cleanly).

## 7. The whole system (shared by every department)

Every department uses the same frame, so each new one is mostly new agents and workflows, not new plumbing.

* **Office line:** one Twilio number, labeled Parker Construction Co., set as the org default. All agent texts and calls go out from it.
* **Agents:** one agent per job to be done, defined in `fh_agents` with its prompt, tools, autonomy and guardrails. Every prompt carries the brand rules, and no prompt lets an agent name Jesse to a customer.
* **Waits for you (approval list):** one screen in Fieldhorse, phone first, listing every draft and escalation waiting on Jesse, each with send, edit, or skip. Each item also arrives as a text on 629 with a link straight to it.
* **Autonomy rule:** as in section 5, applied the same way in every department.
* **Calendar bridge:** calls, visits and job events write to Jesse's Google Calendar and read his busy times back.
* **Knowledge:** shared facts every agent reads: where Parker works (Murfreesboro, Smyrna, La Vergne, Eagleville, Rutherford County, plus jobs farther out such as the Chattanooga, Cookeville and McMinnville areas), services Parker offers (remodeling and renovations, new homes, concrete and hardscaping, roofing, sport courts, outdoor living, decks, fences, siding and exterior) and does not offer (HVAC, snow and salt), and later the price book, past jobs, and sub rules.
* **Log:** every agent run, message and approval is recorded (`fh_agent_runs`, `fh_messages`) so Jesse can see what happened and why.

## 8. Department order

1. **Leads** (this document, section 9).
2. **Jobber move:** clients, quotes, jobs, invoices into Fieldhorse; Jobber cancelled. New leads already live and get quoted in Fieldhorse from Phase 1.
3. **Estimates:** the AI estimator already works; add the proposal writer, takeoff help, and bid sending with approval, plus quote follow up.
4. **Job costing:** estimated versus actual per job, receipts and sub costs read in, alarm when a job goes over. Depth varies by job.
5. **Paperwork and billing:** change orders, invoices, payment reminders. Needs a payment processor that is not Stripe.
6. **Scheduling and subs:** sub agreements on every job, the CompanyCam upload check, inspection sign off, and paying subs only when the client pays.
7. **Suppliers:** material orders and delivery tracking.
8. **Morning page and approval list polish:** one page each morning with yesterday's jobs, margins, and what needs his yes.
9. **Crew:** when Parker has crew.

Each later phase gets its own short design and Jesse's OK before it is built.

## 9. Phase 1: Leads

### What Jesse gets
Every new lead, from anywhere that matters, gets a text within a minute and a friendly back and forth that learns what the job is and where. Then it gets a phone call booked with a Parker representative, on his calendar. At call time his phone rings and connects him. After the call he taps one button, and the agent books the visit or closes it out. He gets a text on 629 for every new lead, every booked call, and anything that needs him.

### Lead sources in Phase 1
1. **Website form** on parkerconstructioncompany.com: Fluent Forms sends each submission to Fieldhorse (public-api, "Website lead form"). The existing email notification stays on as a backup. Whether his Fluent Forms plan includes webhooks is not confirmed; if not, the builder picks another route that does not depend on a signed in browser.
2. **Meta lead ads:** instant form leads reach Fieldhorse through the meta-leads function. This needs Meta app and page access, likely with help from Andrew Walter, who runs the ads. If that stalls, the fallback is pointing ads at the website landing page form.
3. **Texts and calls to the office line:** any inbound text or call from an unknown number starts a lead.
4. **Missed calls on 629:** forwarded to the office line when unanswered, then handled like a call to the office line.
5. **Jobber requests:** keep syncing until Phase 2 for history, but they do not trigger agents. At go live, Jobber's own request auto replies are turned off and the website form points at Fieldhorse instead of Jobber.
6. **Excluded:** Thumbtack, always.

### What happens, step by step
1. A lead lands. Fieldhorse creates or matches the client and contact, avoiding duplicates by phone and email.
2. Within a minute, any hour, the office line texts: that Parker Construction Co. got the request, and one simple question to get started. Plain, warm, short, brand rules applied.
3. Jesse gets a text on 629: name, what they want, which town, and where it came from, with a link.
4. The lead qualifier agent carries the conversation inside 8 am to 8 pm: learns what the job is, where it is, and roughly when they want it done, then offers two or three times for a phone call with a Parker representative.
5. When the lead picks a time, the call books: it lands in Fieldhorse and on Jesse's Google Calendar, and the lead gets a confirmation text. Jesse gets a text with a short summary of what the lead said.
6. A reminder text goes to the lead before the call.
7. At call time, Fieldhorse rings Jesse's 629 and connects him to the lead from the office line. If he cannot take it, he can tap to have the agent reschedule.
8. After the call, Jesse taps an outcome. "Book a visit": the agent texts visit times and books the existing Free Estimate Visit, with its 24 hour and 2 hour reminders. "Quote without a visit": the lead moves to quoting in Fieldhorse. "Not a fit": the agent drafts a polite note for his approval.
9. If the lead goes quiet at any point, the follow up agent nudges on a light schedule, then stops. If they say no or stop, it stops for good.
10. If the lead asks for a price, the agent sends the approved price line from section 5 and keeps going toward the call; Jesse gets a heads up. If the lead mentions insurance, a lawyer, a complaint, or anything unusual, the agent does not answer that part. It escalates: the thread goes on Jesse's approval list and he gets a text.

### Missed calls and calls to the office line
* Calls to the office line ring Jesse's 629 first (existing voice_forward_to). If he does not answer within the timeout, the caller hears a short greeting, can leave a voicemail, and gets a text right away from the office line. The agent continues by text.
* Calls on 629 that he misses roll to the office line through carrier forwarding when unanswered and get the same treatment, without ringing 629 a second time.
* No live AI voice in Phase 1.

### New pieces Phase 1 needs
* A "Phone call with a Parker representative" booking type (length, hours and notice are Jesse's to set; suggested default 15 minutes, weekdays inside business hours).
* Call outcome buttons on the lead.
* Agent prompts rewritten so customers never hear Jesse's name.
* Owner alerts by text to 629, and Jesse added to `owner_notify_user_ids`.
* Google Calendar connection for writing events and reading busy times.
* The approval list screen.

### Rules that protect Parker
* Replying STOP ends all texts to that person, recorded in `fh_consent`. HELP returns contact info.
* The website and Meta forms carry plain consent language for texts. Exact wording is Jesse's to approve; this is not legal advice.
* No agent text ever contains a dollar amount. The worker already blocks it.
* At most three texts per person per day that the agent starts on its own; replies in a live conversation are allowed up to ten a day (section 5).
* On go live, only leads that arrive after go live get the instant text. The 80 open leads already in Fieldhorse are not touched. Old leads can be worked later through the reactivation workflow, with Jesse's approval per batch.
* Thumbtack records never enter any agent flow.

### Done means
All tested with test phones, test submissions sent directly to Fieldhorse, and the hidden test copy of the website form. The live website form is never submitted.
* The hidden test form reaches Fieldhorse end to end, through the same route as the live form.
* A test website lead and a test Meta lead each get the first text within 60 seconds.
* Jesse's 629 gets the new lead alert for each.
* A test reply gets a qualifying response and call times that do not clash with his Google Calendar, and the booked call appears on Google Calendar and in Fieldhorse.
* At the booked time, 629 rings and connects to the test phone, which sees the office line number.
* Each call outcome works: "book a visit" leads to visit times and a booked visit on the calendar; "not a fit" waits for approval.
* No customer facing text names Jesse.
* A price question gets the approved line; nothing with a dollar amount goes out.
* STOP ends texts to that number.
* A follow up held at 9 pm goes out after 8 am.
* No message goes to any lead created before go live.
* A missed call to the office line gets a text back within 60 seconds.
* The approval list shows waiting drafts on his phone, and send, edit, and skip all work.

## 10. Jesse's part

* Create or confirm a Twilio account and approve buying one local number (Murfreesboro area code preferred).
* Complete carrier registration for Parker Construction Company LLC. He types the tax ID himself.
* After the office line exists, set 629 to forward unanswered calls (not all calls) to it.
* Confirm or create an Anthropic API key and a Resend account for the edge functions, if not already set.
* Help connect Meta lead ads, possibly with Andrew.
* Set the hours when calls and visits can be booked, and the call length.
* Approve the price line and the text consent wording on the forms.

## 11. Left to the builder

* Exact database changes and new tables or columns, if any.
* How to sign Jesse's Google Calendar into Fieldhorse and read busy times.
* Whether the speed_to_lead and lead_qualifier_ai workflows are reused as is, edited, or replaced.
* The approval list screen and call outcome buttons, within Jesse's dashboard taste (clean sans serif, depth, clear focus, no wall of text rows, everything deletable).
* How the owner alert text is built and throttled so a burst of leads does not flood him.
* Which Claude model each agent uses, as long as cost per run is logged.
