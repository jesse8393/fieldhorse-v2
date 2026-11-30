# App Store submission kit

Everything needed to list Fieldhorse (bundle id `io.fieldhorse.app`) on the Apple App Store.

| File | What it is |
| --- | --- |
| [listing.md](listing.md) | Name, subtitle, promotional text, description, keywords, categories, age rating answers, support and privacy URLs, copyright |
| [privacy-labels.md](privacy-labels.md) | App Privacy answers for each data type, with the file that shows each one |
| [review-notes.md](review-notes.md) | Notes and demo account for App Review, how to reach account deletion, why the app is more than a website, export compliance |
| [submit-steps.md](submit-steps.md) | The steps to run, in order, from Netlify environment variables to Submit for Review |
| [screenshots/](screenshots/) | Five screenshots per size: Today, a job, a quote, the schedule and Money (invoices) |

Screenshots:

| Folder | App Store Connect slot | Pixels |
| --- | --- | --- |
| `screenshots/iphone-6.9` | iPhone 6.9 inch display | 1320 x 2868 |
| `screenshots/iphone-6.5` | iPhone 6.5 inch display | 1284 x 2778 |
| `screenshots/ipad-13` | iPad 13 inch display | 2064 x 2752 |

The company, customers, crew and amounts in the screenshots are invented (Red Clay Concrete and Roofing in Tulsa); none come from the live database.

To remake the screenshots, run `PW_CHANNEL=chrome node scripts/app-store-screenshots.mjs` from the repository root (it starts its own mocked dev server on port 5199 and sends nothing anywhere; leave `PW_CHANNEL` unset to use Playwright's bundled Chromium).

## Owner decisions before submitting

1. **Brand spelling.** The listing uses Fieldhorse, as the web app's title, manifest and login wordmark do. The native app name under the icon (`mobile/app.json`, `expo.name`), the privacy and terms pages, and a few strings say FieldHorse. Pick one and make them match.
2. **Support page and address.** There is no `/support` page, so the support URL points at `/terms`, which shows the support email. The code uses two addresses, support@fieldhorse.io (privacy, terms) and support@fieldhorse.com (the Inbox screen). Pick one and make sure it receives mail.
3. **Domain.** The URLs use the Netlify address. If a custom domain is coming (the shell already lists fieldhorse.app and fieldhorse.io for links), switch before submitting so the listing never shows the Netlify name.
4. **Privacy policy text.** Update `src/screens/Privacy.tsx` to name Twilio, DocuSign, BigDataCloud and Netlify, and to say the time clock records a location at each punch. Details in privacy-labels.md.
5. **Account deletion for every role.** Only owners and admins can open Settings, where Delete my account lives. Add a way for crew, foremen, managers and subcontractors to delete their own account (review-notes.md, "Known gap").
6. **Microphone permission.** Add `NSMicrophoneUsageDescription` and `NSSpeechRecognitionUsageDescription` to the shell, or turn dictation off inside the app, before the first build.
7. **Device ID answer** for push tokens (privacy-labels.md, Identifiers).
8. **Copyright holder.** Replace Fieldhorse in the copyright line with the legal entity that owns the developer account, if different.
9. **Demo account** email and password (review-notes.md).
