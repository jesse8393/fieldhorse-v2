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

Fixed in the same change as this kit: the brand is spelled Fieldhorse in the app name, the legal pages and the listing; there is a public `/support` page; the privacy policy names every outside service (the web host as "our web host", since a check keeps the host's name off every screen) and the time clock's location; Delete my account is on Workspace for every role and on the subcontractor portal; the app has microphone and speech recognition purpose strings.

Still the owner's:

1. **Support mailbox.** The privacy policy, terms and support page use support@fieldhorse.io. The Inbox screen and the subcontractor portal still show support@fieldhorse.com. Make sure the address you choose receives mail, and say which, so the other one is changed.
2. **Domain.** The URLs use the Netlify address. If a custom domain is coming, switch before submitting so the listing never shows the Netlify name.
3. **Device ID answer** for push tokens (privacy-labels.md, Identifiers). The token identifies a device to Apple and Google only so alerts reach it; it is not used for tracking.
4. **Copyright holder.** Replace Fieldhorse in the copyright line with the legal entity that owns the developer account, if different.
5. **Demo account** email and password (review-notes.md).
