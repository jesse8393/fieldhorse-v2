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
* Camera and photo library access through native pickers, with the usage strings in `mobile/app.json` (`expo-image-picker` plugin).
* Location through the native permission prompt (`expo-location` plugin) for the jobsite weather window.
* The native share sheet for PDFs and CSV exports.
* A native offline screen.
* The account, quotes, jobs and schedule are the same data the crew sees on the web, so a crew can switch between phone and office.

**Confirm each bullet against the build you submit.** On `main` today, `mobile/` is a full React Native app, not a web view shell; it does not include `expo-notifications`, and the server sends only web push (`netlify/functions/lib/push.js`). The shell that adds these features is being built separately. If any feature above is missing from the build, remove its line from the notes, because reviewers test what the notes claim.

## Export compliance

* `ITSAppUsesNonExemptEncryption` is `false` in `mobile/app.json` under `ios.infoPlist`, so App Store Connect does not ask the encryption question for each build.
* Why false is correct: the app uses only the encryption built into iOS (HTTPS through the system networking stack and the web view). It contains no custom or proprietary encryption.
* If App Store Connect still asks, answer that the app uses encryption limited to standard HTTPS provided by the operating system, which is exempt. Verify in App Store Connect, since the wording of this question has changed over time.

## Things the reviewer might hit

* **Permission strings.** The web app inside the web view uses the microphone for dictation (`src/lib/speech.ts`, used on Capture, Notes and the Inbox). iOS stops an app that opens the microphone or speech recognition without `NSMicrophoneUsageDescription` and `NSSpeechRecognitionUsageDescription` in its Info.plist, and `mobile/app.json` on `main` has neither. Add both to the shell, or turn dictation off inside the app.
* **Links that leave the app.** Customer links, Navigate (Apple or Google Maps) and the help guides should open in Safari or Maps, not inside the web view, so the app does not offer unrestricted browsing.
* **Known gap, account deletion for non owners.** `/settings` is limited to owners and admins (`src/lib/permissions.ts`, `case '/settings'`), and Delete my account lives only there (`src/screens/Settings.tsx`, `DeleteAccountRow`). A crew member, foreman, manager or subcontractor who signed up through an invite cannot delete their own account in the app. Guideline 5.1.1(v) asks that every user who can create an account can delete it in the app. The review will likely pass with an owner demo account, but this should be fixed (for example a Delete my account row on the workspace menu for every role).
