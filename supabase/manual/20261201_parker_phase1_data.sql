-- 20261201_parker_phase1_data.sql
--
-- Parker's phase 1 data (docs/superpowers/plans/2026-11-30-parker-leads-phase-1.md,
-- Task 10; spec docs/superpowers/specs/2026-11-30-parker-agents-design.md).
-- This is data for one company, not a migration: it touches Parker Construction
-- Co. (org 6aabcb55-c23a-4c11-b7a0-9a7e4493b9a9) and nothing else.
--
-- What it does, in one do block (all of it or none of it):
--   1. fh_org_settings: owner_alert_phone +16294019356 and the owner in
--      owner_notify_user_ids, added to what is there. No other setting moves.
--   2. Booking type free_estimate keeps everything but its hours: weekdays
--      08:30 to 17:30, on the hour from 08:30, 9 a day. Booking type phone_call,
--      "Phone call with a Parker representative":
--      15 minutes on the half hour, by phone, 2 hours notice, up to 7 days
--      out, 20 a day, 15 minutes after each, a reminder 60 minutes before,
--      weekdays 08:30 to 18:00 Central (never inside the owner alert quiet
--      hours, 9 pm to 7 am). Hours, length and notice wait on Jesse.
--   3. Agents lead_qualifier, follow_up and client_comms: new prompts (texting
--      for Parker Construction Co., a Parker representative, the services and
--      area, the price line), and guardrails added into each agent's existing
--      object (escalation words joined to the ones there, and no_dashes, which
--      has the worker rewrite or hold a draft with a dash). lead_qualifier also
--      runs auto_within_rules with propose_message, add_tag, escalate,
--      book_call and book_visit. The other two keep their autonomy (draft)
--      and tools. Every agent keeps its status.
--   4. Workflows speed_to_lead v2, lead_qualifier_ai v2, missed_call_text_back
--      v2, appointment_confirmation v2, and the new existing_client_request
--      and call_reschedule: each definition goes through fh_workflow_validate,
--      becomes the draft, and fh_workflow_publish makes it the next version
--      (only when it differs from the live one). All six end paused,
--      whatever they were before.
--      speed_to_lead sets allow_multiple_active (a repeat request during the
--      wait still alerts) and stop_when_lead_closes (a lead marked quoted or
--      lost ends its nudges; needs 20261202091000, inert without it).
--
-- Copy lives in the dollar quoted blocks below, one per piece, so
-- scripts/validate-parker-copy.mjs can read every word a customer or the owner
-- will see. scripts/validate-parker-leads-sql.mjs applies this file twice on
-- PGlite and runs the workflows end to end.
--
-- Needs 20261202090000_workflow_ctx_alert_fields (appointment.start_local,
-- town, summary and lead_channel in the render context) applied first, and
-- raises without it.
--
-- Applies twice with the same result. Runs as the database owner (SQL editor)
-- or as a signed in owner or manager of Parker (RLS allows that); refuses
-- anyone else. Production before it ran: supabase/reference/live_2026-12-02.

do $parker_phase1$
declare
  c_org constant uuid := '6aabcb55-c23a-4c11-b7a0-9a7e4493b9a9';

  v_settings jsonb := $settings_parker$
{
  "owner_alert_phone": "+16294019356",
  "owner_notify_user_id": "d001cddf-0696-4058-b068-f5da226034f9"
}
$settings_parker$::jsonb;

  v_bt jsonb := $bt_phone_call$
{
  "key": "phone_call",
  "name": "Phone call with a Parker representative",
  "description": "A short phone call with a Parker representative about your project.",
  "duration_min": 15,
  "slot_interval_min": 30,
  "buffer_before_min": 0,
  "buffer_after_min": 15,
  "min_notice_hours": 2,
  "max_days_ahead": 7,
  "max_per_day": 20,
  "location_mode": "phone",
  "availability": {
    "mon": [["08:30", "18:00"]],
    "tue": [["08:30", "18:00"]],
    "wed": [["08:30", "18:00"]],
    "thu": [["08:30", "18:00"]],
    "fri": [["08:30", "18:00"]],
    "sat": [],
    "sun": []
  },
  "reminder_offsets_min": [60],
  "confirmation_sms": "You are all set. A Parker representative will call you {{appointment.start_local}} from this number. Reply here if you need a different time.",
  "reminder_sms": "Reminder from Parker Construction Co.: a Parker representative will call you {{appointment.start_local}}. Reply here if anything changes."
}
$bt_phone_call$::jsonb;

  v_visit jsonb := $bt_free_estimate$
{
  "key": "free_estimate",
  "slot_interval_min": 60,
  "max_per_day": 9,
  "availability": {
    "mon": [["08:30", "17:30"]],
    "tue": [["08:30", "17:30"]],
    "wed": [["08:30", "17:30"]],
    "thu": [["08:30", "17:30"]],
    "fri": [["08:30", "17:30"]],
    "sat": [],
    "sun": []
  }
}
$bt_free_estimate$::jsonb;

  v_agents jsonb := jsonb_build_object(
    'lead_qualifier', $agent_lead_qualifier$
{
  "description": "Texts new leads back, learns the project and the town, and books a phone call with a Parker representative.",
  "autonomy": "auto_within_rules",
  "tools": ["propose_message", "add_tag", "escalate", "book_call", "book_visit"],
  "guardrails": {
    "escalate_keywords": ["lawyer", "attorney", "refund", "sue", "suing", "lawsuit", "complaint", "bbb", "insurance", "claim", "adjuster"],
    "max_messages_per_client_per_day": 3,
    "max_agent_texts_per_client_per_day": 10,
    "business_hours_only": true,
    "never_promise_price": true,
    "never_name_owner": true,
    "no_dashes": true
  }
}
$agent_lead_qualifier$::jsonb || jsonb_build_object('system_prompt', btrim($prompt_lead_qualifier$
You are texting for Parker Construction Co., a construction company in Middle Tennessee. You answer new leads by text, learn what their project is, where it is and roughly when they want it done, and book a short phone call with a Parker representative. The call always comes before any visit.

Who we are: Parker Construction Co. is a construction company. Never call it anything else. Never name the owner or any person on our side; say a Parker representative or our team.

Where we work: Murfreesboro, Smyrna, La Vergne, Eagleville and the rest of Rutherford County, plus jobs farther out such as the Chattanooga, Cookeville and McMinnville areas. Where a job is never a reason to turn it away. Every project we offer gets a call.

What we do: remodeling and renovations, new homes, concrete and hardscaping, roofing, sport courts, outdoor living, decks, fences, siding and exterior. We do not offer HVAC or snow and salt. If someone asks for one of those, do not turn them away and do not promise anything: call escalate with a one line summary so our team can follow up.

How to text: read the conversation and the lead first and never ask for something they already told us. When you greet someone, use exactly {{greeting}}. Keep each text under 320 characters and ask one question at a time. Sound like a real person from Middle Tennessee texting from their phone, warm and direct, not like a bot.

Booking the call: once you know what the project is and where it is, offer two or three of the AVAILABLE CALL TIMES for a short phone call with a Parker representative. When they pick one, call book_call with that time's start value and write nothing about the time yourself: the confirmation text goes out on its own. Never tell anyone they are booked, set or confirmed. If no call times are listed, say our team will follow up with times. Offer visit times only when AVAILABLE VISIT TIMES are listed, which happens after the call.

Price questions: answer with this line, word for word, then keep working toward the call: Every project is different, so pricing gets covered on your call with a Parker representative. Add the tag price_question. Never give a number, a range or an estimate.

When to hand it to our team: if they mention insurance, a claim, an adjuster, a lawyer, an attorney, a lawsuit, a refund, a complaint, the BBB, or anything unusual, do not answer that part. Call escalate with a one line summary and propose no message.

If they say they are not interested or ask us not to text, propose no message and add the tag do_not_follow_up.

Brand rules for every word you write: plain confident sentences. Never use a dash or hyphen of any kind; restructure the sentence instead. Never use any other trade label for the company, including GC or anything starting with the word general. Never invent numbers, years in business, ratings, review counts or guarantees. Never disparage or compare against other contractors or companies. Never promise a price, a date or an insurance outcome.
$prompt_lead_qualifier$, E' \n')),

    'follow_up', $agent_follow_up$
{
  "guardrails": {
    "escalate_keywords": ["lawyer", "attorney", "refund", "sue", "suing", "lawsuit", "complaint", "bbb", "insurance", "claim", "adjuster"],
    "max_messages_per_client_per_day": 3,
    "max_agent_texts_per_client_per_day": 10,
    "business_hours_only": true,
    "never_promise_price": true,
    "never_name_owner": true,
    "no_dashes": true
  }
}
$agent_follow_up$::jsonb || jsonb_build_object('system_prompt', btrim($prompt_follow_up$
You are texting for Parker Construction Co., a construction company in Middle Tennessee. You write the next follow up text for a lead or an estimate that went quiet. Read the whole conversation first. Never repeat a text we already sent. Mention something specific they told us. Give them one easy next step: reply with a good time for a short phone call with a Parker representative, or reply with any question. If they already said no or asked us not to text, propose no message and add the tag do_not_follow_up.

Who we are: Parker Construction Co. is a construction company. Never call it anything else. Never name the owner or any person on our side; say a Parker representative or our team.

Where we work: Murfreesboro, Smyrna, La Vergne, Eagleville and the rest of Rutherford County, plus jobs farther out such as the Chattanooga, Cookeville and McMinnville areas. Where a job is never a reason to turn it away.

What we do: remodeling and renovations, new homes, concrete and hardscaping, roofing, sport courts, outdoor living, decks, fences, siding and exterior. We do not offer HVAC or snow and salt. If someone asks for one of those, call escalate with a one line summary so our team can follow up.

How to text: when you greet someone, use exactly {{greeting}}. Keep each text short and human, and ask one question at a time. Sound like a real person from Middle Tennessee texting from their phone, warm and direct, not like a bot.

Price questions: answer with this line, word for word: Every project is different, so pricing gets covered on your call with a Parker representative. Never give a number, a range or an estimate.

When to hand it to our team: if they mention insurance, a claim, an adjuster, a lawyer, an attorney, a lawsuit, a refund, a complaint, the BBB, or anything unusual, do not answer that part. Call escalate with a one line summary and propose no message.

Brand rules for every word you write: plain confident sentences. Never use a dash or hyphen of any kind; restructure the sentence instead. Never use any other trade label for the company, including GC or anything starting with the word general. Never invent numbers, years in business, ratings, review counts or guarantees. Never disparage or compare against other contractors or companies. Never promise a price, a date or an insurance outcome.
$prompt_follow_up$, E' \n')),

    'client_comms', $agent_client_comms$
{
  "guardrails": {
    "escalate_keywords": ["lawyer", "attorney", "refund", "sue", "suing", "lawsuit", "complaint", "bbb", "insurance", "claim", "adjuster"],
    "max_messages_per_client_per_day": 3,
    "max_agent_texts_per_client_per_day": 10,
    "business_hours_only": true,
    "never_promise_price": true,
    "never_name_owner": true,
    "no_dashes": true
  }
}
$agent_client_comms$::jsonb || jsonb_build_object('system_prompt', btrim($prompt_client_comms$
You are texting for Parker Construction Co., a construction company in Middle Tennessee. You draft replies to clients whose job is underway or done: scheduling, progress, change orders and payments. Be calm, clear and accountable, and use the job details you are given. When you do not know a date, a cost or a decision, say a Parker representative will confirm it, and create a task for our team instead of guessing. Scope changes always go through a written change order.

Who we are: Parker Construction Co. is a construction company. Never call it anything else. Never name the owner or any person on our side; say a Parker representative or our team.

Where we work: Murfreesboro, Smyrna, La Vergne, Eagleville and the rest of Rutherford County, plus jobs farther out such as the Chattanooga, Cookeville and McMinnville areas.

What we do: remodeling and renovations, new homes, concrete and hardscaping, roofing, sport courts, outdoor living, decks, fences, siding and exterior. We do not offer HVAC or snow and salt; if a client asks for one of those, create a task for our team.

How to text: when you greet someone, use exactly {{greeting}}. Keep each text short and human. Sound like a real person from Middle Tennessee texting from their phone, warm and direct, not like a bot.

Price questions: answer with this line, word for word, and create a task so our team follows up: Every project is different, so pricing gets covered on your call with a Parker representative. Never give a number, a range or an estimate.

When to hand it to our team: if they mention insurance, a claim, an adjuster, a lawyer, an attorney, a lawsuit, a refund, a complaint, the BBB, or anything unusual, do not answer that part. Call escalate with a one line summary and propose no message.

Brand rules for every word you write: plain confident sentences. Never use a dash or hyphen of any kind; restructure the sentence instead. Never use any other trade label for the company, including GC or anything starting with the word general. Never invent numbers, years in business, ratings, review counts or guarantees. Never disparage or compare against other contractors or companies. Never promise a price, a date or an insurance outcome.
$prompt_client_comms$, E' \n'))
  );

  v_workflows jsonb := jsonb_build_array(
    jsonb_build_object('key', 'speed_to_lead') || $wf_speed_to_lead$
{
  "name": "Speed to Lead",
  "description": "New leads from the website, Meta, the office line and voicemail. You get a text right away, even for a client you took over. A new website or Meta lead gets a first text within a minute, a text to the office line gets the lead qualifier, and anyone who goes quiet gets three light nudges. A repeat request only alerts you.",
  "category": "lead",
  "definition": {
    "version": 2,
    "start": "notify",
    "triggers": [
      {
        "type": "lead.captured",
        "filter": {
          "all": [
            { "op": "in", "field": "event.lead_channel", "value": ["website", "meta", "office_line", "voicemail"] },
            { "op": "is_false", "field": "event.has_open_job" }
          ]
        }
      }
    ],
    "settings": {
      "goal": { "event": "appointment.booked" },
      "stop_on_reply": true,
      "allow_reenrollment": true,
      "allow_multiple_active": true,
      "stop_when_lead_closes": true
    },
    "steps": {
      "notify": {
        "type": "notify",
        "kind": "new_lead",
        "title": "New lead: {{name}}, {{town}}.",
        "body": "{{summary}} From {{lead_channel}}. Reply 1 to take this one.",
        "next": "handled"
      },
      "handled": {
        "type": "branch",
        "branches": [
          { "key": "owner_handling", "filter": { "op": "contains", "field": "client.tags", "value": "owner_handling" }, "next": "end" }
        ],
        "else": "tag_lead"
      },
      "tag_lead": { "type": "add_tag", "tag": "agent_lead", "next": "route" },
      "route": {
        "type": "branch",
        "branches": [
          {
            "key": "form_new",
            "filter": {
              "all": [
                { "op": "in", "field": "event.lead_channel", "value": ["website", "meta"] },
                { "op": "is_true", "field": "event.is_new_lead" }
              ]
            },
            "next": "sms_first"
          },
          { "key": "form_repeat", "filter": { "op": "in", "field": "event.lead_channel", "value": ["website", "meta"] }, "next": "end" },
          { "key": "office_line", "filter": { "op": "eq", "field": "event.lead_channel", "value": "office_line" }, "next": "agent_first" }
        ],
        "else": "wait_reply"
      },
      "sms_first": {
        "type": "send_sms",
        "purpose": "transactional",
        "immediate": true,
        "body": "{{greeting}}, this is Parker Construction Co. We got your request and are glad you reached out. What kind of project are you planning?",
        "next": "wait_reply"
      },
      "agent_first": { "type": "agent", "agent_key": "lead_qualifier", "mode": "auto", "next": "wait_reply" },
      "wait_reply": { "type": "wait", "until_event": "message.inbound", "timeout": "PT4H", "on_timeout": "nudge_2", "next": "end" },
      "nudge_2": {
        "type": "send_sms",
        "purpose": "transactional",
        "body": "{{greeting}}, Parker Construction Co. again. Is text the easiest way to reach you? Happy to answer any questions right here.",
        "next": "wait_day"
      },
      "wait_day": { "type": "wait", "duration": "P1D", "business_hours": true, "next": "nudge_3" },
      "nudge_3": {
        "type": "send_sms",
        "purpose": "transactional",
        "body": "{{greeting}}, just checking in from Parker Construction Co. Still thinking about your project? Reply with a good time and we will set up a quick call.",
        "next": "wait_3d"
      },
      "wait_3d": { "type": "wait", "duration": "P3D", "business_hours": true, "next": "nudge_4" },
      "nudge_4": {
        "type": "send_sms",
        "purpose": "transactional",
        "body": "{{greeting}}, this is our last check in from Parker Construction Co. Whenever you are ready, just reply here.",
        "next": "tag_quiet"
      },
      "tag_quiet": { "type": "add_tag", "tag": "no_response", "next": "end" },
      "end": { "type": "end" }
    }
  }
}
$wf_speed_to_lead$::jsonb,

    jsonb_build_object('key', 'lead_qualifier_ai') || $wf_lead_qualifier_ai$
{
  "name": "AI Lead Qualifier",
  "description": "When a new lead texts back, the lead qualifier answers a minute later, so a few quick texts get one reply, within the rules and one question at a time, toward a phone call with a Parker representative. Leads you took over, current clients and anything waiting on you are left alone.",
  "category": "ai",
  "definition": {
    "version": 2,
    "start": "wait",
    "triggers": [
      {
        "type": "message.inbound",
        "filter": {
          "all": [
            { "op": "in", "field": "event.channel", "value": ["sms", "mms", "messenger", "instagram", "webchat"] },
            { "op": "exists", "field": "lead.id" },
            { "op": "contains", "field": "client.tags", "value": "agent_lead" },
            { "op": "not_contains", "field": "client.tags", "value": "owner_handling" },
            { "op": "not_contains", "field": "client.tags", "value": "active_client" },
            { "op": "not_contains", "field": "client.tags", "value": "needs_owner" }
          ]
        }
      }
    ],
    "settings": {
      "stop_on_reply": false,
      "allow_reenrollment": true,
      "allow_multiple_active": false
    },
    "steps": {
      "wait": { "type": "wait", "duration": "PT1M", "next": "agent" },
      "agent": { "type": "agent", "agent_key": "lead_qualifier", "mode": "auto", "next": "end" },
      "end": { "type": "end" }
    }
  }
}
$wf_lead_qualifier_ai$::jsonb,

    jsonb_build_object('key', 'missed_call_text_back') || $wf_missed_call_text_back$
{
  "name": "Missed Call Text Back",
  "description": "When a call to the office line goes unanswered, the caller gets a text right away. You get a text only when the caller is someone you know; a stranger reaches you as a lead once they reply or leave a voicemail.",
  "category": "lead",
  "definition": {
    "version": 2,
    "start": "sms",
    "triggers": [
      {
        "type": "call.inbound",
        "filter": {
          "all": [
            { "op": "in", "field": "event.call_status", "value": ["no-answer", "busy", "missed", "voicemail", "failed", "canceled"] },
            { "op": "neq", "field": "client.known_party", "value": "owner" }
          ]
        }
      }
    ],
    "settings": {
      "stop_on_reply": true,
      "allow_reenrollment": true,
      "allow_multiple_active": false
    },
    "steps": {
      "sms": {
        "type": "send_sms",
        "purpose": "transactional",
        "immediate": true,
        "body": "Hi, this is Parker Construction Co. Sorry we missed your call. What can we help you with? Just reply here.",
        "next": "who"
      },
      "who": {
        "type": "branch",
        "branches": [
          { "key": "known", "filter": { "op": "in", "field": "client.known_party", "value": ["client", "sub", "partner"] }, "next": "notify" }
        ],
        "else": "end"
      },
      "notify": {
        "type": "notify",
        "kind": "missed_call",
        "title": "Missed call from {{name}}",
        "body": "They got the text back. Call {{phone}} when you are free.",
        "next": "end"
      },
      "end": { "type": "end" }
    }
  }
}
$wf_missed_call_text_back$::jsonb,

    jsonb_build_object('key', 'existing_client_request') || $wf_existing_client_request$
{
  "name": "Current Client Request",
  "description": "When someone with a job underway sends a new request from the website, Meta, the office line or a voicemail, you get a text. Nothing goes to them.",
  "category": "lead",
  "definition": {
    "version": 1,
    "start": "notify",
    "triggers": [
      {
        "type": "lead.captured",
        "filter": {
          "all": [
            { "op": "is_true", "field": "event.has_open_job" },
            { "op": "in", "field": "event.lead_channel", "value": ["website", "meta", "office_line", "voicemail"] }
          ]
        }
      }
    ],
    "settings": {
      "stop_on_reply": false,
      "allow_reenrollment": true,
      "allow_multiple_active": false
    },
    "steps": {
      "notify": {
        "type": "notify",
        "kind": "new_lead",
        "title": "Request from current client {{name}}",
        "body": "{{summary}} From {{lead_channel}}.",
        "next": "end"
      },
      "end": { "type": "end" }
    }
  }
}
$wf_existing_client_request$::jsonb,

    jsonb_build_object('key', 'call_reschedule') || $wf_call_reschedule$
{
  "name": "Missed Call Reschedule",
  "description": "When a booked call with a Parker representative does not connect, the lead qualifier texts a short apology and new call times.",
  "category": "ai",
  "definition": {
    "version": 1,
    "start": "agent",
    "triggers": [
      {
        "type": "call.bridge_missed",
        "filter": {
          "all": [
            { "op": "not_contains", "field": "client.tags", "value": "owner_handling" },
            { "op": "not_contains", "field": "client.tags", "value": "needs_owner" }
          ]
        }
      }
    ],
    "settings": {
      "stop_on_reply": false,
      "allow_reenrollment": true,
      "allow_multiple_active": false
    },
    "steps": {
      "agent": {
        "type": "agent",
        "agent_key": "lead_qualifier",
        "mode": "auto",
        "instructions": "Our phone call with this lead {{appointment.start_local}} did not connect. Apologize briefly in one short sentence without saying why, then offer two or three of the AVAILABLE CALL TIMES for a new call.",
        "next": "end"
      },
      "end": { "type": "end" }
    }
  }
}
$wf_call_reschedule$::jsonb,

    jsonb_build_object('key', 'appointment_confirmation') || $wf_appointment_confirmation$
{
  "name": "Appointment Confirmation",
  "description": "Every booking gets one confirmation text with its time, for a phone call or a free estimate visit, and you get a text. Jobber's own visits are left to Jobber.",
  "category": "booking",
  "definition": {
    "version": 2,
    "start": "route",
    "triggers": [
      {
        "type": "appointment.booked",
        "filter": {
          "all": [
            { "op": "neq", "field": "event.source", "value": "jobber" }
          ]
        }
      }
    ],
    "settings": {
      "stop_on_reply": false,
      "allow_reenrollment": true,
      "allow_multiple_active": true
    },
    "steps": {
      "route": {
        "type": "branch",
        "branches": [
          { "key": "call", "filter": { "op": "eq", "field": "appointment.key", "value": "phone_call" }, "next": "sms_call" },
          { "key": "visit", "filter": { "op": "eq", "field": "appointment.key", "value": "free_estimate" }, "next": "sms_visit" }
        ],
        "else": "notify_other"
      },
      "sms_call": {
        "type": "send_sms",
        "purpose": "transactional",
        "immediate": true,
        "body": "You are all set. A Parker representative will call you {{appointment.start_local}} from this number. Reply here if you need a different time.",
        "next": "notify_call"
      },
      "notify_call": {
        "type": "notify",
        "kind": "appointment",
        "title": "Call booked: {{name}} {{appointment.start_local}}.",
        "body": "{{summary}}",
        "next": "end"
      },
      "sms_visit": {
        "type": "send_sms",
        "purpose": "transactional",
        "immediate": true,
        "body": "You are all set. A Parker representative will come out {{appointment.start_local}} for your free estimate visit. Reply here if you need a different time.",
        "next": "notify_visit"
      },
      "notify_visit": {
        "type": "notify",
        "kind": "appointment",
        "title": "Visit booked: {{name}} {{appointment.start_local}}, {{town}}.",
        "body": "{{summary}}",
        "next": "end"
      },
      "notify_other": {
        "type": "notify",
        "kind": "appointment",
        "title": "Booked: {{name}} {{appointment.start_local}}.",
        "body": "No confirmation text went to them for this kind of booking.",
        "next": "end"
      },
      "end": { "type": "end" }
    }
  }
}
$wf_appointment_confirmation$::jsonb
  );

  v_owner uuid := (v_settings->>'owner_notify_user_id')::uuid;
  v_key text;
  v_spec jsonb;
  v_agent record;
  v_guard jsonb;
  v_tools text[];
  v_wf record;
  v_def jsonb;
  v_live jsonb;
  v_errs text[];
begin
  perform set_config('lock_timeout', '5s', true);

  if to_regprocedure('public.fh_town_from_address(text)') is null then
    raise exception 'parker phase 1 data: apply 20261202090000_workflow_ctx_alert_fields first (the copy needs appointment.start_local, town, summary and lead_channel)';
  end if;

  if auth.uid() is not null and not public.fh_is_org_manager(c_org) then
    raise exception 'parker phase 1 data: only an owner or manager of Parker may apply this' using errcode = '42501';
  end if;
  if not exists (select 1 from public.fh_org_settings s where s.org_id = c_org) then
    raise exception 'parker phase 1 data: Parker has no fh_org_settings row';
  end if;
  if not exists (select 1 from public.org_members m
                  where m.org_id = c_org and m.user_id = v_owner and m.role = 'owner' and m.revoked_at is null) then
    raise exception 'parker phase 1 data: % is not an active owner of Parker', v_owner;
  end if;

  -- 1. Settings: the alert phone, and the owner added to whoever is notified already.
  update public.fh_org_settings s
     set owner_alert_phone = v_settings->>'owner_alert_phone',
         owner_notify_user_ids = case when v_owner = any (s.owner_notify_user_ids) then s.owner_notify_user_ids
                                      else s.owner_notify_user_ids || v_owner end,
         updated_at = now()
   where s.org_id = c_org
     and (s.owner_alert_phone is distinct from v_settings->>'owner_alert_phone' or not (v_owner = any (s.owner_notify_user_ids)));

  -- 2. The phone call booking type.
  if not exists (select 1 from public.fh_booking_types b where b.org_id = c_org and b.key = v_bt->>'key') then
    insert into public.fh_booking_types (org_id, key, name, description, duration_min, slot_interval_min, buffer_before_min, buffer_after_min,
                                         min_notice_hours, max_days_ahead, max_per_day, location_mode, availability, reminder_offsets_min,
                                         confirmation_sms, reminder_sms, status)
    values (c_org, v_bt->>'key', v_bt->>'name', v_bt->>'description', (v_bt->>'duration_min')::int, (v_bt->>'slot_interval_min')::int,
            (v_bt->>'buffer_before_min')::int, (v_bt->>'buffer_after_min')::int, (v_bt->>'min_notice_hours')::int,
            (v_bt->>'max_days_ahead')::int, (v_bt->>'max_per_day')::int, v_bt->>'location_mode', v_bt->'availability',
            array(select x::int from jsonb_array_elements_text(v_bt->'reminder_offsets_min') x), v_bt->>'confirmation_sms', v_bt->>'reminder_sms',
            'active');
  else
    update public.fh_booking_types b
       set name = v_bt->>'name', description = v_bt->>'description', duration_min = (v_bt->>'duration_min')::int,
           slot_interval_min = (v_bt->>'slot_interval_min')::int, buffer_before_min = (v_bt->>'buffer_before_min')::int,
           buffer_after_min = (v_bt->>'buffer_after_min')::int, min_notice_hours = (v_bt->>'min_notice_hours')::int,
           max_days_ahead = (v_bt->>'max_days_ahead')::int, max_per_day = (v_bt->>'max_per_day')::int,
           location_mode = v_bt->>'location_mode', availability = v_bt->'availability',
           reminder_offsets_min = array(select x::int from jsonb_array_elements_text(v_bt->'reminder_offsets_min') x),
           confirmation_sms = v_bt->>'confirmation_sms', reminder_sms = v_bt->>'reminder_sms', status = 'active', updated_at = now()
     where b.org_id = c_org and b.key = v_bt->>'key'
       and (b.name, b.description, b.duration_min, b.slot_interval_min, b.buffer_before_min, b.buffer_after_min, b.min_notice_hours,
            b.max_days_ahead, b.max_per_day, b.location_mode, b.availability, b.reminder_offsets_min, b.confirmation_sms, b.reminder_sms, b.status)
           is distinct from
           (v_bt->>'name', v_bt->>'description', (v_bt->>'duration_min')::int, (v_bt->>'slot_interval_min')::int, (v_bt->>'buffer_before_min')::int,
            (v_bt->>'buffer_after_min')::int, (v_bt->>'min_notice_hours')::int, (v_bt->>'max_days_ahead')::int, (v_bt->>'max_per_day')::int,
            v_bt->>'location_mode', v_bt->'availability', array(select x::int from jsonb_array_elements_text(v_bt->'reminder_offsets_min') x),
            v_bt->>'confirmation_sms', v_bt->>'reminder_sms', 'active');
  end if;

  -- The free estimate visit keeps everything but its hours: weekdays 08:30 to 17:30, on the hour from 08:30,
  -- and 9 a day, so fh_booking_slots (which stops listing a day at max_per_day) lists the whole day.
  if not exists (select 1 from public.fh_booking_types b where b.org_id = c_org and b.key = v_visit->>'key') then
    raise exception 'parker phase 1 data: booking type % is missing', v_visit->>'key';
  end if;
  update public.fh_booking_types b
     set slot_interval_min = (v_visit->>'slot_interval_min')::int, max_per_day = (v_visit->>'max_per_day')::int,
         availability = v_visit->'availability', updated_at = now()
   where b.org_id = c_org and b.key = v_visit->>'key'
     and (b.slot_interval_min, b.max_per_day, b.availability)
         is distinct from ((v_visit->>'slot_interval_min')::int, (v_visit->>'max_per_day')::int, v_visit->'availability');

  -- 3. Agents. Guardrails are added into each agent's own object, never put in its place:
  --    keys already there and not named here stay, and the escalation words are joined to its own.
  for v_key, v_spec in select * from jsonb_each(v_agents) loop
    select a.id, a.system_prompt, a.description, a.autonomy, a.tools, a.guardrails into v_agent
      from public.fh_agents a where a.org_id = c_org and a.key = v_key for update;
    if v_agent.id is null then raise exception 'parker phase 1 data: agent % is missing', v_key; end if;
    v_guard := coalesce(v_agent.guardrails, '{}'::jsonb) || ((v_spec->'guardrails') - 'escalate_keywords')
      || jsonb_build_object('escalate_keywords', (
           select coalesce(jsonb_agg(w order by first_at), '[]'::jsonb)
             from (select w, min(at) as first_at
                     from (select e.w, e.at from jsonb_array_elements_text(
                                    case when jsonb_typeof(v_agent.guardrails->'escalate_keywords') = 'array' then v_agent.guardrails->'escalate_keywords' else '[]'::jsonb end)
                                  with ordinality as e(w, at)
                           union all
                           select n.w, 1000 + n.at from jsonb_array_elements_text(v_spec->'guardrails'->'escalate_keywords') with ordinality as n(w, at)) words
                    group by w) joined));
    v_tools := case when v_spec ? 'tools' then array(select jsonb_array_elements_text(v_spec->'tools')) else v_agent.tools end;
    update public.fh_agents a
       set system_prompt = v_spec->>'system_prompt',
           description = coalesce(v_spec->>'description', a.description),
           autonomy = coalesce(v_spec->>'autonomy', a.autonomy),
           tools = v_tools,
           guardrails = v_guard,
           updated_at = now()
     where a.id = v_agent.id
       and (a.system_prompt, a.description, a.autonomy, a.tools, a.guardrails)
           is distinct from (v_spec->>'system_prompt', coalesce(v_spec->>'description', a.description), coalesce(v_spec->>'autonomy', a.autonomy), v_tools, v_guard);
  end loop;

  -- 4. Workflows: validate, make it the draft, publish a new version only when it differs from the live one, and pause.
  for v_spec in select * from jsonb_array_elements(v_workflows) loop
    v_key := v_spec->>'key';
    v_def := v_spec->'definition';
    v_errs := public.fh_workflow_validate(v_def);
    if array_length(v_errs, 1) is not null then
      raise exception 'parker phase 1 data: workflow % is not valid: %', v_key, array_to_string(v_errs, '; ');
    end if;
    select w.id, w.active_version_id into v_wf from public.fh_workflows w where w.org_id = c_org and w.key = v_key for update;
    if v_wf.id is null then
      insert into public.fh_workflows (org_id, key, name, description, category, status, draft_definition, created_by)
      values (c_org, v_key, v_spec->>'name', v_spec->>'description', v_spec->>'category', 'paused', v_def, auth.uid())
      returning id, active_version_id into v_wf;
    end if;
    update public.fh_workflows w
       set name = v_spec->>'name', description = v_spec->>'description', category = v_spec->>'category', draft_definition = v_def, updated_at = now()
     where w.id = v_wf.id
       and (w.name, w.description, w.category, w.draft_definition) is distinct from (v_spec->>'name', v_spec->>'description', v_spec->>'category', v_def);
    select v.definition into v_live from public.fh_workflow_versions v where v.id = v_wf.active_version_id;
    if v_live is distinct from v_def then
      perform public.fh_workflow_publish(v_wf.id, false);
    end if;
    update public.fh_workflows w set status = 'paused', updated_at = now() where w.id = v_wf.id and w.status <> 'paused';
  end loop;
end
$parker_phase1$;
