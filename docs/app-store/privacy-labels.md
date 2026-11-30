# App Privacy answers

These are the answers for the App Privacy section of App Store Connect, worked out from the code on `main`. Each answer names the file that shows it. Where the code could not settle a question, the answer is marked **Unconfirmed** with the reason.

Apple counts data as collected when it leaves the device and is kept longer than needed to answer the request, whether Fieldhorse keeps it or a service provider does. Data a contractor types in about their own customers (names, phones, addresses, messages) also leaves the device and is stored, so it is declared under the same types as the contractor's own data.

## Summary

* **Tracking: No.** There is no advertising SDK, analytics SDK or data broker anywhere in `package.json` or `mobile/package.json`, and no data is shared with anyone for advertising or measurement. Answer "No, we do not use data for tracking" and do not show an App Tracking Transparency prompt.
* **Data used to track you:** none.
* **Data linked to you:** contact info, user content, location, identifiers, financial info, other data.
* **Data not linked to you:** diagnostics.
* **Purposes used:** App Functionality only. No Analytics, Product Personalization, Developer's Advertising, Third Party Advertising or Other Purposes.

## Service providers that receive data

| Provider | What it receives | Where in code |
| --- | --- | --- |
| Supabase | Everything stored: account, profile, records, photos and files, location pins, push subscriptions | `src/lib/supabase.ts`, `supabase/migrations/` |
| Netlify | Requests to the `/api` functions, error reports in function logs | `netlify/functions/`, `netlify.toml` |
| Anthropic | Text and up to two photos the user sends to an AI feature (drafting, estimates, photo and document scans, inbox drafts) | `netlify/functions/claude.js`, `src/lib/anthropic.ts`, `src/lib/docIntelligence.ts`, `src/lib/captureIntelligence.ts`, `supabase/functions/automation-worker/index.ts` |
| Resend | Recipient name and email, subject, body and PDF of quotes, invoices, statements, certificates and messages the user sends | `netlify/functions/lib/email.js`, `netlify/functions/send-*.js` |
| Twilio | Customer phone numbers and text message bodies when the company's messaging is turned on; inbound texts and calls to the company's tracking numbers | `supabase/functions/automation-worker/index.ts`, `supabase/functions/twilio-sms/index.ts`, `supabase/functions/twilio-voice/index.ts` |
| DocuSign | Recipient name and email and the proposal PDF when a quote is sent for signature (only where configured) | `netlify/functions/docusign-send.js` |
| Open-Meteo | Latitude and longitude of the pinned work area, from the device | `src/lib/weather.ts` |
| BigDataCloud | Latitude and longitude, from the device, to name the city | `src/lib/weather.ts` |
| Apple (push) | A device push token, once the native shell registers for notifications | native shell, see note under Identifiers |

The privacy policy (`src/screens/Privacy.tsx`) lists Supabase, Anthropic, Open-Meteo and Resend only. It does not name Twilio, DocuSign, BigDataCloud or Netlify, and it says location is used once and never in the background while the time clock also records a location at each punch. Update the policy before submitting so it matches these answers; Apple reviewers compare the two.

## By data type

### Contact Info

| Type | Collected | Linked to user | Tracking | Purpose | Proof |
| --- | --- | --- | --- | --- | --- |
| Name | Yes | Yes | No | App Functionality | `profiles.full_name` set in onboarding and Settings (`src/screens/Onboarding.tsx`, `src/lib/settingsSections.ts`); customer names in `fh_clients` |
| Email Address | Yes | Yes | No | App Functionality | Sign in and sign up with email (`src/contexts/AuthContext.tsx`, `src/screens/Login.tsx`); company and customer emails (`src/lib/settingsSections.ts` `companyEmail`, `fh_clients.email`) |
| Phone Number | Yes | Yes | No | App Functionality | Company phone (`companyPhone` in `src/lib/settingsSections.ts`); customer phones in `fh_clients.phone`; texting through Twilio |
| Physical Address | Yes | Yes | No | App Functionality | Company address (`companyAddress`); job and customer addresses (`fh_contacts.address`, `fh_clients.address`) |
| Other User Contact Info | No | | | | Nothing beyond the four above |

### Health and Fitness

Not collected.

### Financial Info

| Type | Collected | Linked | Tracking | Purpose | Proof |
| --- | --- | --- | --- | --- | --- |
| Payment Info | No | | | | No card or bank numbers are entered or stored. The payment link in Settings is a URL to the contractor's own Venmo, Square or Stripe page (`src/lib/payLink.ts`), and there is no in app purchase |
| Credit Info | No | | | | |
| Other Financial Info | Yes | Yes | No | App Functionality | Quotes, invoices, payments recorded, job costs and crew hourly rates (`fh_quotes`, `fh_invoices`, `fh_payments`, `fh_expenses`, `netlify/functions/org-member-rate.js`) |

### Location

| Type | Collected | Linked | Tracking | Purpose | Proof |
| --- | --- | --- | --- | --- | --- |
| Precise Location | Yes | Yes | No | App Functionality | When the user taps to pin the work area, the device coordinates are saved to `profiles.location_lat` and `location_lon` at full precision (`src/screens/Home.tsx`, `src/screens/Settings.tsx`, `src/screens/Onboarding.tsx`) and sent to Open-Meteo and BigDataCloud (`src/lib/weather.ts`). The time clock also stores latitude, longitude and accuracy at each clock in and clock out if permission is granted (`src/lib/timePunches.ts`, `fh_time_punches`) |
| Coarse Location | No | | | | Only precise coordinates are taken; the city name comes back from BigDataCloud and is not stored |

Location is only read while the app is open, after a tap. Nothing runs in the background.

### Sensitive Info

Not collected.

### Contacts

Not collected. The app never reads the phone's address book. Customer lists come from what the user types or from a CSV import (`src/lib/importMapping.ts`).

### User Content

| Type | Collected | Linked | Tracking | Purpose | Proof |
| --- | --- | --- | --- | --- | --- |
| Emails or Text Messages | Yes | Yes | No | App Functionality | Messages sent to customers by email (`netlify/functions/send-message.js`) and, when messaging is on, texts in the Inbox (`src/lib/inbox.ts`, `fh_messages`) |
| Photos or Videos | Yes | Yes | No | App Functionality | Job photos uploaded to the `job-photos` bucket (`src/lib/photos.ts`, `src/screens/ContactDetail/sections/Photos.tsx`); photos sent to Anthropic for lead and estimate scans (`src/lib/docIntelligence.ts`) |
| Audio Data | No, see note | | | | Voice dictation uses the speech recognition built into the web view (`src/lib/speech.ts`); Fieldhorse receives only the typed text. **Unconfirmed:** whether Apple treats on device dictation inside a web view as collection. Call recordings and voicemail on a company's Twilio tracking number (`supabase/functions/twilio-voice/index.ts`) come from phone calls to that number, not from the app, and are left out here |
| Gameplay Content | No | | | | |
| Customer Support | No | | | | Support is by email outside the app |
| Other User Content | Yes | Yes | No | App Functionality | Notes, field reports, tasks, quotes and their line items, documents and files the user adds (`fh_notes`, `fh_daily_logs`, `fh_job_todos`, `fh_quote_items`, `fh_job_files`) |

### Browsing History

Not collected.

### Search History

Not collected. Search runs as a query against the user's own records and the search text is not stored (`src/screens/Search.tsx`).

### Identifiers

| Type | Collected | Linked | Tracking | Purpose | Proof |
| --- | --- | --- | --- | --- | --- |
| User ID | Yes | Yes | No | App Functionality | The Supabase account id that every record carries (`user_id` columns, `src/contexts/AuthContext.tsx`) |
| Device ID | **Unconfirmed**, suggest No | | No | App Functionality | On `main` the server sends web push only (`netlify/functions/lib/push.js`, `fh_push_subscriptions`). The native shell will register an Apple push token. Apple does not list push tokens as a Device ID, and most apps answer No, but if the owner prefers the cautious answer, declare Device ID as linked, App Functionality |

### Purchases

Not collected. There is no in app purchase and no paid plan in the app.

### Usage Data

| Type | Collected | Proof |
| --- | --- | --- |
| Product Interaction | No | No analytics library; the activity history in a job (`fh_notes`, `fh_stage_transitions`) is part of the user's records, already declared as Other User Content |
| Advertising Data | No | No ads |
| Other Usage Data | No | |

### Diagnostics

| Type | Collected | Linked | Tracking | Purpose | Proof |
| --- | --- | --- | --- | --- | --- |
| Crash Data | Yes | No | No | App Functionality | When a screen crashes or an error goes uncaught, the app posts the route, build, a cleaned first line of the message and the kind to `/api/client-error` (`src/lib/reportClientError.ts`, `src/components/AppErrorBoundary.tsx`). The function writes one log line and stores nothing; record ids, tokens, emails, phone numbers and amounts are removed first and no user id is sent (`netlify/functions/client-error.js`, `src/lib/errorReport.js`) |
| Performance Data | No | | | | |
| Other Diagnostic Data | Yes | No | No | App Functionality | Failed queries and saves go through the same report (`src/lib/queryClient.ts`) |

The rate limiter on that endpoint stores a one way hash of the client IP, not the IP (`netlify/functions/lib/rateLimit.js`), so it is not linked to a person.

### Other Data

| Type | Collected | Linked | Tracking | Purpose | Proof |
| --- | --- | --- | --- | --- | --- |
| Other Data Types | Yes | Yes | No | App Functionality | Work time records: clock in and clock out times for crew members (`src/lib/timePunches.ts`, `fh_time_punches`), and the company's role for each person (`org_members`) |

## Answers that could not be confirmed from the code

1. **Native shell behavior.** The native shell described in review-notes.md (web view, push, camera, share sheet, offline screen) is not on `main` yet; `mobile/` on `main` is a separate React Native app. Recheck the Identifiers and Photos answers against the shell that is actually built.
2. **Device ID for push tokens.** See Identifiers.
3. **Audio Data for dictation.** See User Content.
4. **What Netlify keeps in its own request logs** (for example client IP addresses) is set by Netlify, not by this code. It does not change any answer above because none of it is linked to an account by Fieldhorse.
