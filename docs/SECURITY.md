# How Fieldhorse stays safe

Read this before touching sign in, access rules, money, files, customer links, webhooks or the assistant. It says what we protect and where the edges are. Do not list open weaknesses here. Report those to the owner directly.

## Who uses it and where it runs

Contractors and their crews signed in on phones and desktops, subs in their own portal, and customers who hold a link and no account. The site and its functions run on Netlify. The data, sign in and files live in one Supabase project shared by every company.

## What matters most, in order

1. One company never sees or changes another company's records.
2. Money and signed documents cannot be changed by someone without the right role, or changed quietly after approval.
3. Customer details, photos and tax or insurance papers stay private.
4. Crew and foreman never see prices, balances, margins or pay rates.
5. The app stays up and nobody runs up the bill.

## Who might attack, and how they reach us

| Who | Way in | What holds them |
| --- | --- | --- |
| Anyone on the internet | Public functions, customer links, the lead webhook | Long random tokens, rate limits that refuse when the limiter is missing, size limits, signed webhooks |
| A customer with a link | `/p/:token` and the approve and request changes calls | The link reaches only its own company's rows (`lib/linkScope.js`) |
| A signed in user of another company | The Supabase API, called directly | Row level security on every table. Hiding a button is not protection |
| A crew member, sub or former teammate | Their own valid sign in | Role checks in the database and in `lib/orgAccess.js`, applied at once when access ends |
| Text inside a photo, note, lead or email | The assistant | The model only proposes. `normalizeIntent()` checks every field, and a person confirms |

## Rules for any change

* **The database decides.** Every new table gets row level security and a company column. Then `npm run audit:rls`.
* **The service role key stays in Netlify and edge functions.** It skips every access rule, so each function that uses it must check who is asking and which company the row belongs to first.
* **Anything starting with `VITE_` is public.** So is everything in the browser bundle.
* **Never trust an id, path, price, role or model name from the request.** Look it up, or match it to a list. File paths go through `lib/storagePath.js`.
* **Links are passwords.** Never log one, put one in an error, or let a search engine keep one.
* **Errors to people are plain.** Details go to `lib/logError.js`, never to the screen.
* **Never test against the live project.** Use the fake company, or a scratch database.
* **Dropping or deleting data waits for the owner.** Do not split up or disguise a statement to get past the approval prompt.

## Accepted risks

None are written down. An old gap is not an accepted one. If something here looks open, ask the owner.
