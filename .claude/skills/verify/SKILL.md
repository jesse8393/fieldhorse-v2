---
name: verify
description: Check a Fieldhorse change by running the app on the fake company and trying to break it. Use before calling any change to a screen, form, quote, invoice, payment, schedule, role or customer link done. Skip it for changes to docs or tests alone.
---

# Verify a Fieldhorse change

Passing tests are not proof. Run the app and use the change the way a contractor would: on a phone, one thumb, bad signal, in a hurry.

Everything below runs on the fake company in `scripts/qa-mock.mjs`. Never point these steps at the real Supabase project. It holds real customers, so a test write there is a real write.

First time in a fresh copy: `npm ci`, then `npx playwright install chromium`.

## 1. Look

```bash
node scripts/qa-look.mjs /invoices /jobs/c-job1
```

Name every screen the change touches, plus one it should not have touched. Each opens on a phone by day, a phone by night and a desktop. The script lists crashes, failed calls, blank pages, raw server wording and anything past the right edge.

Then open the pictures in `test-results/look` and look at them. A clean list only means nothing crashed. Check that the page reads well, one filled copper button leads, and money shows cents.

* `--role crew` shows what a crew member sees. Crew and foreman must never see a price, balance or margin.
* `--empty` shows a brand new company with no records.
* Useful records: `/leads/l-lead1`, `/quotes/q-quote`, `/jobs/c-job1`, `/invoices/inv1`, `/clients/cl-1`.

## 2. Use it

Write a throwaway spec, `tests/e2e/verify.tmp.spec.ts`, that signs in with `signIn` from `helpers/signIn.ts` and does the whole job from start to finish: open, fill, save, leave, come back, see it still there. Run it on both sizes:

```bash
npx playwright test tests/e2e/verify.tmp.spec.ts
```

## 3. Try to break it

Pick what fits the change. The helpers in `tests/e2e/helpers` already do the hard part.

* Tap the main button twice, fast. One record, not two. (`doubleTap.ts`)
* Fail the save. The words stay on the screen and the message is plain. (`rawErrors.ts`)
* A 40 letter name, a long address, a seven figure amount, text at 200 percent. (`bigText.ts`)
* No email, no phone, no address, zero dollars, one cent.
* Back button halfway through. Reload halfway through.
* A second company's record. It must not open.
* A customer link that is expired, already approved, or opened twice.

## 4. Run the checks that match

| Changed | Run |
| --- | --- |
| Anything in `src` | `npm run lint`, `npm run typecheck`, `npm test`, and the spec that covers the screen |
| Styles or tokens | `npm run audit:design` |
| SQL or access rules | `npm run audit:rls`, `npm run check:schema -- --types-only`, and `npm run test:db` with a scratch Postgres in `AUDIT_DATABASE_URL` |
| `netlify/functions` | `npm test`, plus one call with no sign in and one from the wrong company |
| `mobile` | `npm run typecheck --prefix mobile`, `npm run test:mobile` |

## 5. Say what happened

Report what you ran, what you saw and what you could not check, with the pictures that matter. If the app did not start, give the error and stop. Do not say it works.

Delete the throwaway spec, or turn it into a real one if it would have caught a real bug.
