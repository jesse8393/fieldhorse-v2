# Fieldhorse

Field operations app for small construction companies. React 18, Vite, TypeScript, TanStack Query, Supabase, Netlify Functions, and a separate Expo app in `mobile/`. Node 22.

## Read first

* `docs/PRODUCT.md`: who it is for and what we do not build
* `docs/DESIGN.md`: how it looks and reads
* `docs/SECURITY.md`: what we protect, before touching access, money, files, links or webhooks
* `supabase/README.md`: production differs from `supabase/migrations`, so read this before any SQL

## Commands

```bash
npm ci
npm run dev                         # app only, needs .env.local
node scripts/qa-look.mjs /invoices  # open a screen on the fake company, no keys needed
npm run lint && npm run typecheck && npm test
npm run audit:design && npm run audit:rls
npx playwright test tests/e2e/money.spec.ts   # one spec; the whole suite is long, CI runs it
npm run build
```

## Where things are

* `src/screens` route views, routes in `src/App.tsx`
* `src/components/fh` the look kit, tokens in `src/styles/tokens.css`
* `src/lib` data hooks, money, dates, offline outbox. `permissions.ts` is the only place roles are decided
* `netlify/functions` server calls under `/api`, shared checks in `lib/`
* `tests/e2e` browser specs on the fake company in `scripts/qa-mock.mjs`

## How we work

* Run the verify skill before saying a change is done.
* Never use the live Supabase project for a test. Never run SQL that removes data without the owner's yes.
* Money is whole cents through `src/lib` helpers, never float math in a screen.
* Do not hand edit `src/lib/database.types.ts` without the matching migration.
* Words people read: sentence case, no dashes as punctuation, names from `docs/design/naming.md`, and never "general contractor".
* Small pull requests, one subject each, with pictures for anything visible.
