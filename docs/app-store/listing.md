# App Store listing

Copy each field into App Store Connect as written. Character counts were measured on the text inside the fences and include spaces.

## App name

```
Fieldhorse
```

10 of 30 characters.

Why this spelling: the web app writes the brand as Fieldhorse everywhere a customer sees it as a name. The page title, the install name and short name in the web manifest (`vite.config.js`), `apple-mobile-web-app-title` and the link preview tags in `index.html`, and the accessible name of the login wordmark (`src/screens/auth/AuthShell.tsx`, drawn in lowercase as "fieldhorse.") all say Fieldhorse. Some places still say FieldHorse: the native app name in `mobile/app.json` (this is the name under the icon on the home screen), the privacy and terms pages, and a few in app strings. The owner should pick one and make both match before submitting, since Apple compares the store name with the name under the icon. See "Owner decisions" in README.md.

If the name is taken in App Store Connect, use `Fieldhorse for Contractors` (26 characters).

## Subtitle

```
Quotes, jobs, crews, invoices
```

29 of 30 characters.

## Promotional text

```
Plan the day, send quotes, run jobs and get paid from your phone. Built for concrete, roofing and other trades that work outside and need answers on the jobsite.
```

161 of 170 characters. This field can be changed at any time without a new review.

## Description

```
Fieldhorse runs the work of a contracting business from one app: leads, quotes, jobs, the schedule, invoices and your crew. It is made for owners and crews who spend the day on jobsites, not at a desk.

Start the day on Today. It shows how many stops you have, where the first one is, the weather for your area and anything waiting on an answer, such as a lead to call back or an invoice that is past due. Tap Navigate to get directions to the next stop.

Quotes
Build a quote line by line with quantities, units and rates. Add optional items the customer can choose, set a deposit, and preview exactly what the customer will see. Send it by email or share a link. When the customer approves, the quote becomes a job without retyping anything.

Jobs
Every job keeps its customer, address, tasks, visits, notes, photos and money together. Assign tasks to your crew, add photos from the jobsite with your camera, and see the contract, what has been paid and the balance at a glance.

Schedule
See the day, the week or the month. Each day shows the forecast, so you can plan a pour or a tear off around the weather. Add a visit in a couple of taps and see what is up next.

Invoices and payments
Create invoices from a job, send them by email, record cash, check, card and bank transfer payments, and send a friendly reminder when one is overdue. Money shows what came in this week, what is due, and your margin on jobs with recorded costs.

Your crew
Invite your team and give each person a role. Crew members see their own tasks and visits and can clock in and out, while pricing and payments stay with the people who need them.

Notifications
Get a notification when a customer approves a quote or a new lead comes in.

Share and export
Share quote and invoice PDFs and CSV exports with the share sheet, so they go to email, messages or your files.

Help with writing
Fieldhorse can draft a customer message or a quote description for you to review and edit before anything is sent.

Your data
Delete your account at any time from Settings. Fieldhorse does not show ads and does not sell your information or your customers' information.

Questions or ideas: support@fieldhorse.io
```

About 2,180 of 4,000 characters. Every feature named here exists in the web app on `main`; the notification and share sheet paragraphs depend on the native shell, see review-notes.md.

## Keywords

```
contractor,concrete,roofing,estimate,quote,invoice,crew,schedule,construction,field service,job,CRM
```

99 of 100 characters. Apple already indexes the app name and the category, so neither is repeated here.

## Categories

* Primary: Business
* Secondary: Productivity

## Age rating answers

Apple changed the age rating questionnaire in 2025 (new 13+, 16+ and 18+ tiers and new questions about in app controls and capabilities). Verify in App Store Connect that the questions below still match what the form asks.

| Question | Answer | Why |
| --- | --- | --- |
| Cartoon or fantasy violence | None | Business records only |
| Realistic violence | None | |
| Prolonged graphic or sadistic violence | None | |
| Profanity or crude humor | None | |
| Mature or suggestive themes | None | |
| Horror or fear themes | None | |
| Medical or treatment information | None | |
| Alcohol, tobacco or drug use or references | None | |
| Simulated gambling | None | |
| Sexual content or nudity | None | |
| Graphic sexual content and nudity | None | |
| Contests | No | |
| Gambling | No | |
| Loot boxes | No | |
| Unrestricted web access | No | The web view loads only the Fieldhorse site. Confirm the shell opens outside links in Safari rather than inside the app |
| User generated content shared with other users | No | Records are private to the company's own team (row level security) |
| Messaging or chat between users | No, verify | People in one company see shared records and can text or email their own customers, but there is no chat between app users. If the form counts messages to customers, answer Yes |
| Advertising | No | No ad SDK in `package.json` or `mobile/package.json` |
| Parental controls or age assurance | No | |

Expected result: 4+. The terms of service require users to be 18 or older (`src/screens/Terms.tsx`), which is a business rule, not a content rating. The owner may choose a higher rating in App Store Connect if preferred.

## URLs

* Support URL: `https://animated-kheer-db7c2c.netlify.app/terms`
  There is no support page yet. The terms page is public and carries the support email at the top. A dedicated `/support` page with the email and a short help text would be better; see README.md.
* Privacy policy URL: `https://animated-kheer-db7c2c.netlify.app/privacy`
* Marketing URL (optional): `https://animated-kheer-db7c2c.netlify.app/`

If the site moves to a custom domain (the shell's `associatedDomains` in `mobile/app.json` already name fieldhorse.app and fieldhorse.io), update all three before submitting.

## Copyright

```
2026 Fieldhorse
```

Replace Fieldhorse with the legal name of the company that owns the app if it is different (for example the LLC that holds the Apple Developer account).

## What's new (version 1.0)

```
First release.
```
