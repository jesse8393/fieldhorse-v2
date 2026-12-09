# Naming

The owner chose these four words on 2026-12-02. Use them in everything a
person reads: screens, buttons, field labels, placeholders, aria labels,
page titles, toasts, empty states, help text, emails, PDFs, customer pages,
push and in app notifications, and the App Store listing.

| Say | Not | Means |
| --- | --- | --- |
| Quote | Estimate, Proposal, Bid | The priced document a customer approves |
| Customer | Client, Account, Relationship, Book of business | The person or company the work is for |
| Visit | Event, Stop, Schedule item | One booked block of time on the schedule |
| Notes | Field reports, Field notes, Report (meaning a note) | What the crew writes down on a job |

## Examples

- Quote total, Quote preview, Approve this quote, Quote for Jordan Reed,
  Quote_Jordan_Reed.pdf, Quote signed, Quote builder, Generate quote.
- New customer, Back to customers, 8 customers on file, Top customers.
- Add visit, Today's visits, Next visit, Schedule visit (from a lead).
- Notes, Save note, Search notes, Read the full note.

## Time on the clock

A shift is one clocked stretch of work, from Clock in to Clock out. Say
shift, never punch or time entry: 4 shifts waiting, Approve shift, Recent
shifts. Write how long it was as hours and minutes with a colon, 7:45 or
36:22 total, on Today, Timesheets, the crew home and the job's clock
(src/lib/shiftSummary.ts). tests/e2e/ux2-time.spec.ts checks Timesheets
for the old word.

## Keep

- Estimate as a verb or an approximation: estimated hours, a rough
  estimate of the time.
- Contract value on a job: the job's amount, not the document.
- Schedule as the name of the screen.
- Reports as the name of the numbers screen.
- The Message button that writes to the customer.
- Routes, so old links keep working: /clients, /bid, /notes and the rest.
- Database tables and columns (fh_clients, proposal_status), code
  identifiers, file names, CSS classes and stored setting keys
  (estimate_template). Renaming those would break saved data and links
  and nobody reads them.
- Words that mean something else: client side, email client, DOM events,
  eventId.

## Writing new copy

Plain words, sentence case, no dash used as punctuation, no exclamation
marks, no emoji, and the brand spelled Fieldhorse. Never a monospace font.
