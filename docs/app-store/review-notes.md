# Notes for App Review

Paste the "Notes" block into App Store Connect, App Review Information, Notes. Fill the sign in fields with the demo account. Everything in angle brackets is for the owner to fill in.

## Sign in information

* Sign in required: Yes
* User name: `<demo account email, for example appreview@yourdomain.com>`
* Password: `<DEMO PASSWORD, owner fills in>`

How to set up the demo account before submitting:

1. On the live site, tap Create a workspace and sign up with the demo email and password.
2. Finish onboarding as the owner of a new company and choose Start with sample data, so the reviewer sees customers, quotes, jobs, visits and invoices instead of empty screens.
3. Allow the location prompt once, so Today and Schedule show the weather.
4. Sign out. Do not use this account for real customers; a reviewer may send a test quote or delete the account.
5. If a reviewer deletes the account, create it again the same way before the next submission.

The demo account must be an owner. Settings, and with it Delete account, is shown only to owners and admins (see "Known gap" below).

## Notes (paste this)

```
Fieldhorse is a field operations app for contractors: leads, quotes, jobs, the schedule, invoices and crews. There is no in app purchase and nothing to buy in the app.

Demo account: the sign in details above open a sample concrete and roofing company with customers, quotes, jobs, visits and invoices already in it. Please do not use real phone numbers or emails when testing a send; quotes and invoices are emailed to whatever address is entered.

Account deletion: tap the circle with your initials at the top right (on iPad you can also tap More in the top bar), then Settings, then the Account tab, then Delete my account. Type DELETE and tap Delete forever. The account and, for a company with one member, all of its records, photos and files are erased, and you are signed out.

Native features in this app:
* Push notifications: the app asks for permission and notifies the owner when a customer approves a quote or a new lead arrives.
* Camera and photo library: on a job, tap Photos to take a jobsite photo or choose one from the library. Photos are attached to that job.
* Location: on Today or Settings, set your location to pin the work area. The app uses it once, while open, for the jobsite weather forecast and work window on Today and Schedule. The crew time clock can also record where a person clocked in.
* Share sheet: quote and invoice PDFs and CSV exports open the iOS share sheet so they can go to Mail, Messages or Files.
* Offline screen: with no connection the app shows a native screen that says it is offline and retries, instead of a browser error.

Sign in is by email and password only. There is no third party sign in.

Support: support@fieldhorse.io
```

## Why the app is more than a website (guideline 4.2)

Reviewers reject apps that only wrap a website. The answer is in the notes above; the points behind it:

* Native push notifications through Apple's push service, which a website in Safari cannot send until it is added to the Home Screen.
* Camera and photo library through the native pickers, with plain purpose strings in `mobile/app.json`.
* Location through the native permission prompt, only while the app is open, for the jobsite forecast and the time clock.
* The native share sheet for PDFs and CSV exports.
* A native offline screen.
* The account, quotes, jobs and schedule are the same data the crew sees on the web, so a crew can switch between phone and office.

Each bullet is in `mobile/app/index.tsx` and `mobile/lib/` (push in `nativePush.ts`, the share sheet in `saveFile.ts`, link routing in `shell.ts`), with the page's half in `src/lib/nativeShell.ts`. Still try each one on the TestFlight build before you submit.

## Export compliance

* `ITSAppUsesNonExemptEncryption` is `false` in `mobile/app.json` under `ios.infoPlist`, so App Store Connect does not ask the encryption question for each build.
* Why false is correct: the app uses only the encryption built into iOS (HTTPS through the system networking stack and the web view). It contains no custom or proprietary encryption.
* If App Store Connect still asks, answer that the app uses encryption limited to standard HTTPS provided by the operating system, which is exempt. Verify in App Store Connect, since the wording of this question has changed over time.

## Things the reviewer might hit

* **Permission strings.** Camera, photo library, location (while in use), microphone and speech recognition all have plain purpose strings in `mobile/app.json`.
* **Links that leave the app.** Other web sites open in the in-app Safari view; phone, text, mail and map links open their own apps; the web view never browses another site.
* **Account deletion.** Every role can delete their account: tap the initials at the top of the screen, then Delete my account (`src/screens/Workspace.tsx`). Owners and admins also have it in Settings, Account. Subcontractors have it on their portal.
