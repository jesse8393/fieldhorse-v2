# Submitting Fieldhorse to the App Store

Run these in order. Steps marked **Verify in App Store Connect** describe screens or rules that Apple or Expo change from time to time; if what you see differs, follow the screen.

Values used below:

* Bundle id: `io.fieldhorse.app` (`mobile/app.json`)
* Apple team id: `R2583WB946` (`mobile/eas.json`, `submit.production.ios.appleTeamId`)
* Live site: `https://animated-kheer-db7c2c.netlify.app`

## 0. Before anything else: Netlify environment variables

Account deletion and customer links run as Netlify Functions and fail without the server keys. App Review tests account deletion, so do this first.

1. Open the Netlify site, then Site configuration, Environment variables.
2. Make sure these three are set, with the values from the Supabase dashboard (Project Settings, API):
   * `SUPABASE_URL`, the project URL
   * `SUPABASE_ANON_KEY`, the anon public key
   * `SUPABASE_SERVICE_ROLE_KEY`, the service role key (secret; never put it in the app or in the repo)
   The functions also accept the newer names `SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY` (`netlify/functions/lib/serviceConfig.js`), so either pair works.
3. While there, check the keys the other features need: `ANTHROPIC_API_KEY` for AI drafting, and `RESEND_API_KEY` and `SEND_EMAIL_FROM` for sending quotes and invoices by email.
4. Trigger a new deploy (Deploys, Trigger deploy), because functions read their environment when they are deployed.
5. Check it worked. This request carries no sign in, so it cannot delete anything:
   ```
   curl -s -X POST https://animated-kheer-db7c2c.netlify.app/api/delete-account
   ```
   `missing_token` means the keys are set. `server_misconfigured` means they are not.
6. Open `https://animated-kheer-db7c2c.netlify.app/privacy` and `/terms` and confirm both load while signed out.

## 1. Apple Developer Program

1. Enroll at developer.apple.com/programs with the Apple ID that will own the app. Membership is a yearly fee. An organization enrollment needs a D-U-N-S number and takes longer than an individual one.
2. Confirm the team id on the Membership page matches `R2583WB946`. If it does not, change `appleTeamId` in `mobile/eas.json`.

## 2. App Store Connect app record

1. Sign in at appstoreconnect.apple.com, then Apps, the plus button, New App.
2. Platform iOS. Name `Fieldhorse` (see listing.md). Primary language English (U.S.). Bundle ID `io.fieldhorse.app`. SKU any unique text, for example `fieldhorse-ios`. User access Full access.
   If `io.fieldhorse.app` is not in the bundle id list yet, either register it under Certificates, Identifiers and Profiles, Identifiers, or run step 6 first; EAS registers it for you on the first build.
3. Note the app's Apple ID (a number shown under App Information). `eas submit` asks for it the first time; you can add it to `mobile/eas.json` as `"ascAppId": "<that number>"` under `submit.production.ios` so it never asks again.
4. Fill in the listing from listing.md, App Privacy from privacy-labels.md, and App Review Information from review-notes.md.
5. Upload the screenshots from `docs/app-store/screenshots/`: `iphone-6.9` for the 6.9 inch iPhone slot (or `iphone-6.5` if the form asks for 6.5 inch), and `ipad-13` for the 13 inch iPad slot. iPad shots are required because `supportsTablet` is true in `mobile/app.json`. **Verify in App Store Connect** which display sizes are required at submission time.

## 3. Expo account and tools

1. Create a free account at expo.dev.
2. Install the EAS command line tool and sign in:
   ```
   npm i -g eas-cli
   eas login
   ```
3. Link the project. This adds `extra.eas.projectId` to `mobile/app.json`; commit that change, since the `mobile-v*` tag build workflow needs it:
   ```
   cd mobile && eas init
   ```

## 4. Build settings the app needs

If the build being submitted signs in to Supabase from native code (the React Native app in `mobile/` on `main` does), give the production environment its keys, because EAS cloud builds do not read your local `.env` (see `mobile/README.md`):

```
eas env:create --environment production --name EXPO_PUBLIC_SUPABASE_URL --value "https://pnmhblvslftdzfcdezbw.supabase.co"
eas env:create --environment production --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value "<anon key>"
```

A web view shell that only loads the live site does not need these. `EXPO_PUBLIC_API_BASE_URL` is already set in every profile in `mobile/eas.json`.

## 5. Push notification key

```
cd mobile
eas credentials
```

Choose iOS, then the production profile, then Push Notifications, and let EAS create an Apple Push Notifications key (or upload one you made under Keys in the developer portal). Apple lets an account have only a small number of these keys, so reuse an existing one if you already have it. **Verify in App Store Connect** (Certificates, Identifiers and Profiles, Keys) that the key shows with Apple Push Notifications service enabled.

## 6. Build

```
cd mobile
eas build -p ios --profile production
```

The first build asks to sign in to your Apple account and creates the distribution certificate and provisioning profile. `autoIncrement` in `eas.json` raises the build number each time. Wait for the build to finish on expo.dev. **Verify in App Store Connect:** Apple sets a minimum Xcode and iOS SDK for new uploads each spring; EAS uses a current image by default, but if the upload is refused for the SDK version, pick a newer image in `eas.json` (`build.production.ios.image`).

## 7. Submit the build to App Store Connect

```
eas submit -p ios --profile production
```

Pick the build you just made (or add `--latest`). This uses `appleId` and `appleTeamId` from `eas.json`. The build appears in App Store Connect under TestFlight after Apple finishes processing it, usually within the hour.

## 8. TestFlight check

1. In App Store Connect, TestFlight, add yourself as an internal tester and install the build with the TestFlight app on an iPhone. Also open it on an iPad if you have one.
2. Check, with the demo account from review-notes.md:
   * sign in and sign out
   * Today, a job, a quote, the schedule and Money load with no error
   * the push permission prompt appears, and a test notification arrives (approve a test quote from a customer link)
   * Photos on a job opens the camera and the library
   * the location prompt appears and Today shows the weather
   * sharing a quote PDF opens the share sheet
   * airplane mode shows the offline screen, and the app recovers when the connection is back
   * Settings, Account, Delete my account works on a throwaway account (not the demo account)
3. Fix anything that fails and repeat steps 6 to 8.

## 9. Submit for review

1. In App Store Connect, open the app, then the 1.0 version under iOS App.
2. In Build, choose the TestFlight build.
3. Check that the listing, screenshots, App Privacy, age rating, App Review Information and the copyright line are complete.
4. Choose how to release (manually or automatically after approval) and tap Add for Review, then Submit to App Review.
5. Answer reviewer messages in App Store Connect, Resolution Center. If they ask for anything the notes promise, review-notes.md has the paths.

## Later updates

A change to the web app goes live on Netlify and appears in the app on the next launch, with no new review, as long as the app still loads the site. A change to the native shell (a new permission, plugin or Expo SDK) needs a new `eas build` and `eas submit` and a new review.
