# Fieldhorse redesign: design spec

Status: approved design, checked against the code on October 10, 2026. Section 16 lists every correction from that check. Section 17 records the decisions made on October 10.
Date: October 9, 2026
Owner: Jesse Parker
Applies to: `fieldhorse-v2` (React 18, Vite 6, Tailwind 4, shadcn on the `radix-ui` package, TanStack Query, Supabase)

## 1. Purpose

Rebuild the look and navigation of Fieldhorse so a contractor can run a whole day from one thumb, read every screen in full sun, and feel like they are using a premium tool. The approved direction is the plaster, paper and ink base with the glamor layer on top: one onyx stage per screen, brushed gold for the single main action, real job photography, and a floating onyx dock.

### Success criteria

* A contractor opens the app and knows the shape of the day from one sentence and three rows, without scrolling.
* Every route in `src/App.tsx` stays reachable, within two taps on a phone, for every role allowed to see it.
* Brushed gold appears on exactly one action per screen, plus the Capture coin. Flat gold is allowed only as a small position marker (active tab, today dot, now line, current stage) and as hairlines on onyx.
* Every text pair meets WCAG AA contrast (4.5 to 1 body, 3 to 1 for 24 px and up), and every input outline and focus ring meets 3 to 1, checked by an automated test.
* Every existing feature keeps working. This is a visual and navigation rebuild, not a data rebuild. No new tables.
* `npm run test:all` passes at the end of every phase.

## 2. Approved references

* Design canvas (private to Jesse): https://claude.ai/artifact/GBzNhVmHEp4Gf5M3tNAQQU
  * Row 1: direction, Foundations sheet, Components sheet
  * Row 2: coded phone screens (Today, Jobs, Job, Capture, Quote, Money, Inbox, Night)
  * Row 3: coded desktop screens (Schedule, Job)
  * Row 4: customer portal, empty and loading and error and offline states
  * Rows 5 and 6: rendered concepts of the base
  * Row 7: Glamor edition sheet plus glamor renders. **Row 7 wins wherever it differs from earlier rows.**
* Renders copied from the canvas into this folder so any Claude Code session can open them. They are JPEG copies of the canvas PNGs (same 1024 by 1536 or 1536 by 1024 frames, about 4 MB for all 19 instead of 34 MB):
  * `glamor/`: `g-welcome.jpg`, `g-today.jpg`, `g-job.jpg`, `g-quote.jpg`, `g-money.jpg`, `g-portal.jpg`, `g-desktop-job.jpg`
  * `base/`: `today.jpg`, `jobs.jpg`, `job-spine.jpg`, `capture.jpg`, `quote.jpg`, `money.jpg`, `inbox.jpg`, `night.jpg`, `portal.jpg`, `desktop-schedule.jpg`, `desktop-job.jpg`, `desktop-command.jpg`
* Renders are concept art. Where a render and this spec disagree, **this spec wins**. Known render drift: the desktop stage rail drew as a check mark stepper (build the five segment rail), desktop sidebar icons drew filled (build thin line icons), and the portal question link drew gold (build it in linen).

## 3. Scope and phases

The work splits into phases. Each phase gets its own implementation plan and ships on its own. Each phase must leave the app fully working.

| Phase | Name | Delivers |
|---|---|---|
| 1 | Foundation | Fonts, tokens (Day, Night, Glamor), theme auto switch, icon wrapper, core components, app shell, mobile dock, workspace menu, desktop sidebar, contrast test |
| 2 | Field screens | Today (day and night), Jobs, Job with the Spine, Capture sheet, Forecast (`PourWindow.tsx`, which still renders the old `Spotlight` effect) |
| 3 | Money and quotes | Money, quote editor, send flow |
| 4 | Desktop | Schedule week board (adds `@dnd-kit/core` back), desktop Job, command palette |
| 5 | Customer facing | Portal theme for `/p/:token`, Welcome and Login, `ResetPassword.tsx` and `PartnerInvite.tsx` (both still render `Aurora` and `GridPattern`) |
| 6 | Inbox | Inbox list and thread, built on the Growth Engine tables that already exist |
| 7 | Cleanup | Remove dead CSS and unused effect components, final contrast and screenshot pass |

### Out of scope

* Database schema changes. None are required. (Optional later: a `cover_file_id` column on `fh_contacts` to pin a cover photo. Not part of this work.)
* PDF output from `jspdf` (`src/lib/pdf.js`, `pdfLogo.ts`). Printed documents keep their current look.
* The marketing site. It is not in this repository.
* Growth Engine backend. Phase 6 only draws the screens on tables and functions that already exist.
* Native mobile in `mobile/`.

## 4. Locked constraints (do not change)

* Supabase email and password auth through `AuthContext`, session refresh, protected routes, `/reset-password`.
* Roles as the code has them: workspace roles `owner`, `admin`, `manager`, `foreman` and `crew` (the `org_role` enum), job partners scoped to one job through `fh_job_partners`, and subcontractors in the sub portal. Every navigation surface keeps the role filter from `useMembership().canViewRoute`, the same way `BottomNav.tsx` does today.
* Partners are scoped to one job, live inside `/jobs/:id`, equal edit rights, soft unlink.
* Inspections are a per job toggle.
* Real time sync stays as it is: `supabase.channel()` subscriptions in `lib/queries.ts`, `lib/homeDashboard.ts`, `NotificationsBell.tsx` and `ContactDetail/hooks/useJobData.ts`, with cache refreshes debounced at 1200 ms. Saves keep going through the existing `lib/` functions. No table has an `updated_by` column today; adding one would be a schema change and is out of scope.
* Multi tenant: a new user lands in a clean blank workspace. No demo data unless the user asks for it.
* Universal Capture trust rules from `docs/NORTH_STAR.md`: the model proposes, the person confirms, nothing writes without the confirm tap, the outbox never loses words.
* iOS PWA rules: `100dvw` not `100vw`, `viewport-fit=cover`, `overflow-x: hidden`, voice through the browser's Web Speech API (`SpeechRecognition`, as in `CaptureSheet.tsx`, `NewLeadSheet.tsx` and `Notes.tsx` today), share sheet instead of clipboard in standalone mode, toasts clear the Dynamic Island.
* Never write the words "general contractor" anywhere in the product. Use "construction company".
* No dashes in any copy a user can read. Use commas, periods, or "to" for ranges ("Oct 6 to 12").

## 5. Design tokens

Add these as CSS custom properties in `src/styles/tokens.css`. New names use the `--fh-` prefix. Section 6 explains how old names map onto them.

### 5.1 Day theme (default)

| Token | Value | Use |
|---|---|---|
| `--fh-plaster` | `#EDE8DF` | App ground |
| `--fh-paper` | `#FBF9F5` | Surfaces, bars, sheets, inputs |
| `--fh-tray` | `#F5F1EA` | Inset panels (AI notes, voice panel) |
| `--fh-hairline` | `#DAD3C7` | Row dividers, card edges |
| `--fh-hairline-soft` | `#EAE5DC` | Dividers inside panels |
| `--fh-edge` | `#C7BFB1` | Outlines of secondary buttons (their label identifies them) |
| `--fh-edge-strong` | `#8B8375` | Outlines of inputs, switches and checkboxes (3.6 to 1 on paper) |
| `--fh-ink` | `#1B1A16` | Primary text and icons |
| `--fh-ink-2` | `#4F4B43` | Secondary text |
| `--fh-ink-3` | `#66615A` | Captions, timestamps, inactive tab labels |
| `--fh-ink-4` | `#8B8375` | Decorative icons, chevrons and done rail segments only, never text |
| `--fh-focus` | `#1B1A16` | 2 px focus ring on plaster, paper and tray |

Correction from the canvas: captions were drawn at `#6F6A61`, which measures about 4.4 to 1 on plaster. `#66615A` measures about 5.0 to 1. Use `#66615A`.

### 5.2 Gold

| Token | Value | Use |
|---|---|---|
| `--fh-gold` | `#C9963A` | Flat gold: dots, underlines, active markers |
| `--fh-gold-hi` | `#E6C278` | Top of the brushed gradient |
| `--fh-gold-lo` | `#AD7E2E` | Bottom of the brushed gradient |
| `--fh-gold-brushed` | `linear-gradient(180deg, #E6C278 0%, #C9963A 55%, #AD7E2E 100%)` | Primary button, Capture coin |
| `--fh-gold-edge` | `inset 0 1px 0 rgba(255,244,214,.75), inset 0 -1px 0 rgba(80,52,12,.35)` | Lit top edge on brushed gold |
| `--fh-on-gold` | `#1B1A16` | Text and icons on gold, in both themes |

Correction from the glamor sheet: the bottom stop was `#A57628`, where ink measures about 4.3 to 1. `#AD7E2E` measures about 4.8 to 1, so text stays legible across the whole button.

Anything drawn on gold uses `--fh-on-gold`, never `--fh-ink`. At night `--fh-ink` turns to linen, and linen on gold measures about 2.3 to 1.

### 5.3 Onyx stage (glamor layer, same in both themes)

| Token | Value | Use |
|---|---|---|
| `--fh-onyx` | `#16140F` | Hero bands, vault cards, desktop sidebar |
| `--fh-onyx-2` | `#211F19` | Raised items on onyx (dark buttons inside the dock) |
| `--fh-onyx-line` | `#352F26` | Hairlines on onyx |
| `--fh-dock` | `#16140F` Day, `#1E1C16` Night | The dock capsule, so it still reads as its own layer at night |
| `--fh-linen` | `#F2EDE4` | Text on onyx (about 15.8 to 1) |
| `--fh-smoke` | `#9A9183` | Secondary text on onyx (about 5.9 to 1) |
| `--fh-gold-line` | `#C9963A` | 1 px hairline closing an onyx stage |
| `--fh-focus-on-onyx` | `#F2EDE4` | 2 px focus ring on any onyx surface, in both themes |
| `--fh-scrim` | `linear-gradient(180deg, rgba(22,20,15,0) 0%, rgba(22,20,15,.78) 100%)` | Under every line of text over a photo |

An ink focus ring on onyx measures about 1.1 to 1 and disappears. Every control on the stage, the dock, the sidebar, the vault card and the onyx capsules uses `--fh-focus-on-onyx`.

### 5.4 Status (jewel tones)

| Meaning | Dot | Chip fill | Chip text | Words to use |
|---|---|---|---|---|
| Done, paid, on site, passed | `#2E7D4F` | `#DCEADF` | `#1D5536` | On site, Paid, Passed, Approved, Done |
| Coming, scheduled, new | `#3B5F85` | `#DCE5EE` | `#2C4A6B` | Scheduled, New, Starts Mon, Truck 7:10 |
| Late money or failed safety | `#B3362A` | `#F2DCD8` | `#7E2419` | 6 days overdue, Inspection failed |
| Neutral | `#8B8375` | `--fh-paper` with `--fh-hairline` edge | `--fh-ink-2` | Lead, Draft, Sent yesterday |

Rule: every status color travels with a word. Red only for late money or failed safety, never for decoration.

### 5.5 Night theme

| Token | Night value |
|---|---|
| `--fh-plaster` | `#171611` |
| `--fh-paper` | `#211F19` |
| `--fh-tray` | `#2A2720` |
| `--fh-hairline` | `#352F26` |
| `--fh-hairline-soft` | `#2C2821` |
| `--fh-edge` | `#4A443A` |
| `--fh-edge-strong` | `#7A7366` |
| `--fh-ink` | `#F2EDE4` |
| `--fh-ink-2` | `#C9C1B3` |
| `--fh-ink-3` | `#9A9183` |
| `--fh-ink-4` | `#7A7366` |
| `--fh-focus` | `#F2EDE4` |
| Success dot, chip, text | `#5FB37F`, `#1F3A2B`, `#9ED1B1` |
| Info dot, chip, text | `#6E93BA`, `#1E2F40`, `#A9C4DE` |
| Danger dot, chip, text | `#D6735F`, `#3A1F1A`, `#E8B3A8` |
| Neutral chip | `--fh-paper` with `--fh-hairline` edge, `--fh-ink-2` text |
| Gold | unchanged |

Correction from the review: the canvas night caption `#948C7E` measures 4.48 to 1 on the night tray, just under AA, so captions inside the voice panel and AI notes would fail at night. Night ink 3 is now smoke `#9A9183`: about 5.8 to 1 on night plaster, 5.3 on night paper and 4.8 on the night tray.

At night the onyx stage stays `#16140F` and sits almost level with night plaster (about 1.02 to 1). That matches the night render, where the whole screen reads as the stage; the gold hairline carries the edge. The dock moves to `#1E1C16` so it still reads as a separate layer. Changed in Phase 2: stages and vault cards paint `--fh-stage`, which is onyx by day and `#24211B` with a faint gold edge (`--fh-stage-edge`) at night, about 1.13 to 1 against night plaster, so they stay visible; linen on it measures 13.8 to 1 and smoke 5.2 to 1.

### 5.6 Type

Fonts: **Barlow** (400, 500, 600) and **Barlow Condensed** (500, 600). **Bebas Neue** stays for the FIELDHORSE wordmark only. DM Sans is retired from the interface.

Self host the fonts so the PWA works offline. Confirmed on npm on October 10, 2026: `@fontsource/barlow`, `@fontsource/barlow-condensed` and `@fontsource/bebas-neue`, all at 5.3.0. Use `font-display: swap`. Today the fonts come from Google Fonts through a `<link>` in `index.html`; Phase 1 removes that link and its preconnects. The CSP in `netlify.toml` then no longer needs `fonts.googleapis.com` or `fonts.gstatic.com`.

| Role | Face | Size and line | Weight |
|---|---|---|---|
| Hero sentence (Today) | Barlow Condensed | 38 / 40 | 600 |
| Page title | Barlow Condensed | 34 / 36 to 36 / 40 | 600 |
| Big number (Money, Portal total) | Barlow Condensed | 52 / 54 | 600 |
| Bar total (Quote) | Barlow Condensed | 30 / 32 | 600 |
| Section title | Barlow | 18 / 24 | 600 |
| Row title, row money | Barlow | 17 / 22 | 600 |
| Body | Barlow | 16 / 22 | 400 |
| Secondary line | Barlow | 15 / 20 | 400 |
| Meta | Barlow | 14 / 18 | 500 |
| Caption, timestamp | Barlow | 13 / 16 | 500 |
| Tab label (only exception below 13) | Barlow | 12 / 14 | 500, 600 active |

Rules: sentence case everywhere, never all caps labels, `font-variant-numeric: tabular-nums` on the app root, money always shows cents, inputs are 16 px so iOS never zooms. The abbreviated money in `KpiTile` (`moneyK`, such as "$49.9k") breaks the cents rule; the screens that use it switch to full amounts as they are rebuilt.

### 5.7 Space, shape, depth, motion

* Spacing scale: 4, 8, 12, 16, 20, 24, 32, 48. Phone gutter 20. Desktop gutter 28.
* Radius: chips 7, buttons and inputs 12, large buttons 14, cards and panels 14, photo cards 18, vault card 22, sheet top corners 22, dock 28, Capture coin round. This replaces the single 10 px radius the current tokens use everywhere.
* Touch: primary actions 56 tall, anything tappable at least 48 (inline 36 px buttons get a 44 px hit area), 8 px between targets.
* Elevation:
  * Flat: hairline only. Default for lists.
  * Tray: paper with a hairline, 5 to 6 px padding around a hero card (the double bezel).
  * Raised: `0 18px 30px -18px rgba(60,40,10,.45), 0 2px 6px rgba(60,40,10,.08)`. Photo card and vault card only.
  * Overlay: `0 16px 28px -14px rgba(22,20,15,.55)`. Dock, sheets, toasts, command palette.
* Grain: about 3 percent noise, only on onyx, drawn on a fixed `pointer-events: none` layer so it never repaints during scroll.
* Motion: keep the existing `--ease`, `--ease-out` and `--ease-mechanical` curves. Press: move down 1 px and darken, Capture coin scales to 0.96. Sheets rise in 280 ms and leave in 180 ms. Lists stagger 30 ms per row for the first 8 rows on first load only. Under `prefers-reduced-motion`, use fades only.
* Z layers: keep the existing `--z-nav`, `--z-modal`, `--z-cmdk`, `--z-banner` (45) and `--z-overlay` (100). `--z-toast` does not exist yet; Phase 1 adds it above `--z-modal` and below `--z-cmdk`.

### 5.8 Icons

Keep `lucide-react`. Wrap it in one `Icon` component that forces `strokeWidth={1.75}`, round caps and joins, and sizes 18, 22 and 24. No emoji anywhere. Icon only buttons always carry `aria-label`.

## 6. Token migration

`tokens.css` today defaults to the dark v3 theme, with a `[data-theme='light']` block, a `[data-theme='dark']` block and a `prefers-color-scheme` block. It uses DM Sans and Bebas Neue and sets 2 px radii. `global.css` is about 275 KB, and `v3.css` and `fixes-2026-07.css` layer on top.

1. Add the `--fh-` tokens from section 5 at the top of `tokens.css`.
2. Make Day the default. The `[data-theme='dark']` block becomes Night and points at the section 5.5 values. The theme lives in four places that must change together:
   * `src/styles/tokens.css`
   * `src/contexts/ThemeContext.tsx` (`THEME_COLOR`, the stored key `fh:theme`, the dark default)
   * the pre paint script in `index.html`, whose sha256 hash sits in the CSP in `netlify.toml` and must be updated with any edit
   * `theme_color` and `background_color` (`#141414` today) in the manifest in `vite.config.js`
3. Point the existing names at the new tokens so current screens restyle without edits. The `--v3-` family carries most of the app (for example `--v3-primary` has about 309 uses and `--font-body` about 682), so it must be mapped along with the older names:
   * `--v3-bg`, `--surface-0` and `--fh-canvas` to `--fh-plaster`; `--v3-surface` and `--surface-1` to `--fh-paper`; `--v3-surface-2` and `--surface-2` to `--fh-tray`
   * `--v3-text` and `--ink-strong` to `--fh-ink`; `--v3-text-secondary`, `--ink-muted` and `--linen-muted` to `--fh-ink-2`; `--v3-text-muted` and `--v3-text-faint` to `--fh-ink-3`
   * `--v3-border` and `--rule` to `--fh-hairline`; `--v3-border-strong` to `--fh-edge`
   * `--v3-primary` stays `#C9963A`. The text safe tokens added on October 9 (`--v3-primary-text`, `--v3-danger-text`, `--v3-success-text`) keep a value that passes 4.5 to 1 on the new ground in each theme; the contrast test covers them.
   * `--stage-*` and `--v3-stage-*` to the jewel status values in 5.4
   * `--font-body` to Barlow, `--font-display` to Barlow Condensed, with a new `--font-wordmark` for Bebas Neue
   * radius tokens to the section 5.7 scale
   * `--fh-gold` is already referenced in `global.css` with a `#C9963A` fallback, so defining it changes nothing there.
4. Build new screens on new components (section 7) that read only `--fh-` tokens.
5. In Phase 7, delete CSS that no screen uses any more and the effect components nobody renders (`src/components/fx/Aurora`, `ScanLine`, `GridPattern`, `Spotlight` and similar), after confirming with a search. On October 10, `Spotlight` was still rendered by `PourWindow.tsx`, and `Aurora` and `GridPattern` by `ResetPassword.tsx` and `PartnerInvite.tsx`; Phases 2 and 5 restyle those screens first.

## 7. Components

New components live in `src/components/fh/`. Each one reads only `--fh-` tokens, has hover, pressed, focus, disabled and loading states where they apply, and supports Day and Night. Reuse the existing shadcn wrappers in `src/components/ui/` underneath. They sit on the umbrella `radix-ui` package (Dialog, Switch, Tabs, Tooltip and more), with `vaul` for the drawer, `cmdk` for `ui/command.tsx` and `sonner` for toasts. The repo also has `src/lib/tabs.ts` and `src/lib/useModalFocus.ts` for keyboard tabs and modal focus.

| Component | What it is | Notes |
|---|---|---|
| `Button` | Primary (brushed gold), secondary (paper with edge), quiet (text), destructive (red text, separate), mini (36 tall, 44 hit area) | One primary per screen. Loading shows a skeleton bar inside the button, never a spinner. |
| `IconButton` | 44 or 48 round or rounded square | `aria-label` required |
| `Field` | Label above, input with `--fh-edge-strong` outline, helper below, error replaces helper | Error says what is wrong and how to fix it |
| `Chip` | Status chip from 5.4 | Always a word, never only a color |
| `SyncPill` | Syncing, Offline with queued count, Not saved; draws nothing when everything is saved | Reads `outbox.ts` and `captureOutbox.ts` state |
| `StageRail` | Five segments Lead, Quote, Job, Invoice, Closed | Done segments `--fh-ink-4`, current gold with bold label, future hairline. Optional note line under each label on desktop. See the stage rule below. |
| `Row` | Hairline list row: who and what on the left, money and next on the right | 64 px minimum, whole row is the link |
| `SpineEntry` | Time column, line and marker, title, subline, optional photos | Green filled marker for passed and paid events |
| `OnyxStage` | The one dark band per screen | Grain layer, optional warm glow top right, gold hairline at the bottom |
| `PhotoCard` | Photo in a paper tray, scrim, text in linen | With no photo it is a compact onyx band in the same tray, about 96 px tall, text left and the action right, no empty image box (D32). Text taller than the photo box makes the box taller, so a two line eyebrow is never cut (D46) |
| `VaultCard` | Onyx card in a paper tray with the big number | Money and desktop facts panel |
| `Monogram` | Company badge: logo from `profiles.logo_url`, else initials in brushed gold on onyx with a gold edge | `src/components/Monogram.tsx` today is an unused Fieldhorse app mark; the new badge replaces it |
| `Dock` | Floating onyx capsule, five items, brass Capture coin | Replaces `BottomNav.tsx` and keeps its role filter |
| `Sheet` | Bottom sheet with grabber and paper surface | Built on `vaul`; swipe down closes; confirm before closing with unsaved changes |
| `Toast` | Onyx toast with an Undo action | Built on `sonner` through `AppToaster.tsx` and `lib/toast.ts`; `toastUndo` already holds 8 seconds; clears the Dynamic Island |
| `Skeleton` | Shaped like the data it stands in for | Replace spinners |
| `EmptyState` | Icon, one line, the one action that fills it | Jobs empty state offers "Import from Jobber" (`/import`) |
| `KeyCap` | Small key label for desktop shortcuts | Command palette and buttons |

**Stage rule.** Pipeline v2 (migration 047) retired `invoice` as a stage: invoices are `fh_invoices` rows against a job, and `invoice` is kept only as a legacy alias of `job` (`lib/stages.ts`). The rail therefore derives its fourth segment:

| Record | Current segment |
|---|---|
| `stage` is `lead` | Lead |
| `stage` is `quote` | Quote |
| `stage` is `job` or `invoice`, `completed_at` empty | Job |
| `stage` is `job` or `invoice`, `completed_at` set ("work done, money out") | Invoice |
| `stage` is `closed` | Closed |
| `stage` is `lost` | No current segment; a neutral "Lost" chip sits beside the rail |

## 8. Navigation

### 8.1 Phone: the dock

| Slot | Label | Route | Built from |
|---|---|---|---|
| 1 | Today | `/` | `Home.tsx` |
| 2 | Jobs | `/work` | `Work.tsx` (keep the `/leads`, `/quotes`, `/jobs` and `/pipeline` redirects and the detail routes) |
| 3 | Capture | opens `CaptureSheet` | The dock coin on a phone; on a desktop a Capture row in the sidebar (D33). `CaptureFab.tsx` is deleted; ⌘J (Ctrl J off a Mac) still opens Capture |
| 4 | Money | `/invoices` | `Invoices.tsx`; Reports link goes to `/analytics` |
| 5 | Inbox | `/inbox` (new) | Phase 6. Until then the slot shows Schedule (`/schedule`) so the dock never points at an empty screen (decision D2). |

Items follow the role filter, so a crew member without money access sees Today, Jobs, Capture and Schedule. The Capture coin stays in the middle of whatever items remain.

Dock spec: onyx capsule (`--fh-dock`), 16 px from each side, floating above the home indicator with safe area padding, 28 radius, overlay shadow. Active item in linen with a 4 px gold dot under the label; inactive in smoke. Capture is a 56 px brushed gold coin raised above the capsule, ink plus icon. Scroll content gets bottom padding so nothing hides behind the dock. The dock hides while the keyboard is open (see `src/styles/mobile-keyboard-fix.css`), on full screen flows, and on detail screens that carry their own onyx action capsule (Job in 9.4, Quote in 9.6), as the glamor Job render shows. Those capsules keep the camera and microphone, so Capture is still one tap away.

### 8.2 Phone: workspace menu

Tapping the company monogram opens a sheet that replaces the old "More tools" drawer. Items are filtered by role with `canViewRoute`, as the drawer does today:

* Work: Schedule, Estimates (`/bid`), Forecast (`/pour-window`), Clients, Field reports (`/notes`)
* Team: Crew home (`/crew`), Tasks, Timesheets, Team
* Office: Subs, Partners, Sub portal, Activity, Compose, Import, Settings (message templates live at `/settings#templates`)
* Day, Night and Auto, as a small three way control. Settings is owner and admin only, so crew need this here.
* Sign out, set apart at the bottom

Decision D4: the monogram sits at the top left of the phone header on every screen, with search and the bell at the right, so every route in this menu is two taps from anywhere and search is one. When Today gets its own onyx stage in Phase 2, the same three controls move onto the stage.

### 8.3 Desktop: sidebar

Onyx sidebar, 232 px, built from the existing `DesktopSidebar.tsx`. Top: monogram, company name, city. Search field with ⌘K on a Mac and Ctrl K elsewhere, then a quiet Capture row with ⌘J or Ctrl J (D33). Items: Today, Schedule, Jobs, Money, Inbox (Phase 6), Customers (`/clients`), Reports (`/analytics`), Automations (only when the Growth screens exist). A collapsible "Team and office" group holds the remaining routes from 8.2. Bottom: Settings, then the signed in person. Active item: linen text, a 3 px gold bar on the left edge, faint warm highlight. Inactive: smoke text, thin linen icons. Focus rings use `--fh-focus-on-onyx`.

## 9. Screens

Every screen follows: one onyx stage, one gold action, hairline lists on plaster, no nested card stacks, empty and loading and error states drawn.

### 9.1 Welcome and Login (`Login.tsx`), Phase 5

* Top 62 percent: a photo of finished work fading into onyx. Use real Parker Construction or Shyld photos, not stock and not AI images. Until real photos exist, show onyx with grain only.
* FIELDHORSE wordmark, FIELD in brushed gold, HORSE in linen, gold hairline under it.
* Heading: "Sign in" (or "Create a workspace" in that mode). No slogan; the screen says what it is for.
* Brushed gold "Sign in", outlined linen "Create a workspace", small smoke line "Bring your jobs over from Jobber in a few minutes."
* Existing sign in, reset and invite flows stay as they are.

### 9.2 Today (`Home.tsx`), Phase 2

* Onyx stage (top about 46 percent): monogram (opens the workspace menu), company name, notifications bell (`NotificationsBell.tsx`). Date line. Hero sentence. Weather and pour line from the existing pour window and weather logic. Gold hairline at the bottom.
* Next stop `PhotoCard` overlapping the stage edge: newest `fh_job_files` row with `kind = 'photo'` for that job, label "Next stop, 7:30 am", job name, "Navigate" pill that opens maps.
* Needs an answer: top 3 items from `lib/homeDashboard.ts`, each a `Row` with a dot, title, subline and one mini action (Remind, Nudge, Reply, Close job). "See all" when there are more.
* Your day: today's schedule rows with time, job, one line of detail, address and Navigate. "Week" opens `/schedule`.
* The hero sentence is built in code from counts, never by the model. Patterns:
  * stops today and a first pour: "Three stops. First pour at 7:30."
  * stops, no pour: "Two stops. First at 9:00."
  * nothing scheduled: "Clear day." with the line "Nothing on the schedule."
* Night variant (after local sunset, section 10): "Pour went clean. Two things before tomorrow." pattern, "Today, done" list with Done and Paid chips, and "Tomorrow".

### 9.3 Jobs (`Work.tsx`), Phase 2

* Condensed title "Jobs", search and filter icon buttons.
* Stage tabs with counts: All, Leads, Quotes, Jobs, Done (decision D3). Lost sits behind the filter button. Gold 2 px underline on the active tab. Invoices stay on the Money screen. The old `?stage=active` and `?stage=lost` links keep working.
* Grouped `Row` lists with a group total ("$49,875.00 in progress").
* Row: name, job line, amount, then a chip or a gray next step.
* The existing board layouts in `Work.tsx` stay available on desktop as a view toggle.

### 9.4 Job and the Spine (`ContactDetail`, `/jobs/:id`), Phase 2

* Full bleed cover photo header (newest job photo) fading into an onyx band with the job title, client and address in linen, gold hairline below. Translucent dark back and more buttons on the photo. "14 photos" pill opens the gallery.
* No photo: the onyx band alone with the same text.
* `StageRail` (stage rule in section 7), then the money strip: Contract, Paid, Balance, margin chip (green 30 percent and up, neutral 15 to 30, red under 15, always with the number).
* Quick actions: Call, Message, Navigate, Photos.
* The Spine: one timeline of everything on the job, newest first: notes and voice notes (`fh_notes`), photos and files (`fh_job_files`), messages, payments, schedule events, stage moves (`fh_stage_transitions`), inspections, partner changes. Build a `jobTimeline` helper modeled on `lib/clientTimeline.ts`. "Add" opens Capture already attached to this job.
* Bottom bar: onyx capsule with camera and microphone buttons and one brushed gold action that follows the stage (Send quote, Schedule, Create invoice, Close job). The dock hides on this screen (8.1).
* Contact info, milestones, documents and partners move into a "Details" sheet on phone and into the facts panel on desktop. Nothing is removed.

### 9.5 Capture (`CaptureSheet.tsx`), Phase 2

* Paper sheet with grabber over a dimmed screen.
* Voice panel on `--fh-tray`: "Heard", waveform, duration, the transcript, "Filed as" chips (kind, action, time, job), the location hint line with "Change", brushed gold "Save" and secondary "Edit".
* "Or start with" list: Photo, Note, Lead, Quote, Invoice, Expense, Time.
* Keep every trust rule: confirm before write, `normalizeIntent()` validation (`lib/captureIntelligence.ts`), save as note fallback, offline outbox.

### 9.6 Quote editor, Phase 3

The quote editor lives inside the job detail and `Bid.tsx`; confirm the exact components while planning Phase 3.

* Title "Quote" with a status chip, client and address.
* AI note on `--fh-tray` with a small gold sparkle: "Drafted from your rate card and Tuesday's site notes. Edit any line."
* Line items as rows: name, detail line (quantity at unit rate), amount. "Add a line".
* Optional upgrade panel with a photo thumbnail and a switch.
* Bottom onyx capsule: "Total" label, total in linen, deposit line, brushed gold "Send for approval". The dock hides on this screen (8.1).
* "Preview as Marco" opens the customer view (9.9).

### 9.7 Money (`Invoices.tsx`), Phase 3

* `VaultCard`: "Collected this week", big number, gold hairline, then Due this week, October so far, Margin. Monogram top right.
* Groups: Overdue (with Remind), Due soon, Waiting on approval (sent quotes), Paid (last 10 days).
* "Reports" opens `/analytics`.
* Numbers come from `lib/invoices.ts`, `lib/rollups.ts` and payments; no new queries unless a rollup is missing.

### 9.8 Inbox (`/inbox`), Phase 6

* Built on what the database already has, as typed in `src/lib/database.types.ts`: the `fh_v_inbox` view, `fh_conversations`, `fh_messages`, `fh_agent_runs`, and the `fh_agent_run_approve` and `fh_agent_run_reject` functions. The Growth Engine documents (`GROWTH_ENGINE.md`, `SCHEMA_REFERENCE.md`, `prompts/GROWTH_FRONTEND_PROMPT.md`) are not in this repository; push them before Phase 6 if they exist elsewhere.
* Thread: header with name and a job chip, sent bubbles in ink with linen text, received bubbles on paper.
* AI draft panel: "Draft reply", editable text, an optional linked action as a checkbox ("Also move Thursday's visit to 11:30"), brushed gold "Send and move visit", quiet "Just send". Draft mode only; nothing sends without the tap.
* Composer with dictation and a dark send button.

### 9.9 Customer portal (`PublicDoc.tsx`, `/p/:token`), Phase 5

* Add a new theme to `components/documents/proposalThemes.tsx` and make it the default for new documents.
* Cover photo of the job (or of the contractor's best finished work) fading into onyx. Contractor monogram, name, "Licensed and insured" line from `profiles.insured_text`, call button.
* Headline: "Hi Marco, your quote is ready." Address line. Gold hairline.
* Total panel in a paper tray: total, deposit sentence.
* "What's included" rows, optional upgrade switch, "What happens next" numbered steps (a real sequence, so numbers are right here).
* Bottom onyx capsule: brushed gold "Approve and pay $9,229.00", linen link "Ask Jesse a question first".
* "Powered by Fieldhorse" small at the very bottom.
* Approval, signature (`SignaturePad.tsx`) and payment link (`lib/payLink.ts`) logic stay as they are.

### 9.10 Desktop Schedule (`Schedule.tsx`), Phase 4

* Toolbar: title with the date range, Today, previous and next, Week, Month, Crew segmented control, brushed gold "New job".
* Week grid on a paper panel, hourly hairlines, today column tinted with a gold dot and a 2 px gold now line.
* Event blocks by status color with title and one detail line. Finished work in muted plaster.
* Right rail: Unscheduled cards with drag handles (drag onto the week through `@dnd-kit/core`, which was removed as unused on October 9 and comes back in this phase), then Crew this week with hours.

### 9.11 Desktop Job, Phase 4

* Photo banner with title and actions (Message, Schedule, brushed gold Create invoice with key cap I).
* Full width `StageRail` with notes.
* Two columns: the Spine with a composer on top; the facts panel with a `VaultCard` for balance, then Customer, Address with map, Crew, Documents, Shared with.
* Uses the existing `DetailListRail` layout where it fits.

### 9.12 Command palette (`CommandPalette.tsx`), Phase 4

* Centered paper panel over a 45 percent scrim, search field with esc key cap.
* Groups: Jobs, Actions (with key caps I, M, N), Customers, Documents.
* Footer: arrows to move, enter to open, esc to close.

### 9.13 States, all phases

* Empty: one line and the one action that fills the list.
* Loading: skeletons shaped like the content. No spinners.
* Error: under the field, says what happened and how to fix it. Data errors use `DataErrorState.tsx` with a retry.
* Offline: a calm band ("No signal here. 3 changes are saved on this phone and will sync when you're back."), the sync pill shows Offline with a count, every toast still offers Undo.

## 10. Day and Night

* Extend `ThemeContext` with three modes: Auto (default, decision D1), Day, Night. The choice lives in Settings and in the workspace menu. Everyone starts in Auto once Phase 1 ships, because the old `fh:theme` key was written on every launch and cannot tell a real choice from the old dark default.
* Auto switches to Night at local sunset and back at sunrise, using `profiles.location_lat` and `profiles.location_lon`. The times are computed in the app with the standard NOAA sunrise equation instead of fetched from Open Meteo, so Auto works offline and needs no extra request (`lib/weather.ts` does not ask Open Meteo for sunrise or sunset today). Fall back to 7 pm and 7 am when there is no location.
* The theme must be right on the first frame. The app caches today's and tomorrow's sunrise and sunset in local storage, and the pre paint script in `index.html` picks Day or Night from them (or the 7 pm and 7 am fallback). Update the script's sha256 hash in the CSP in `netlify.toml` with it.
* Night uses the same layouts. Only the token values change.

## 11. Photography rules

* Photos are the contractor's own job photos from `fh_job_files`. No stock and no AI images in production.
* Cover photo rule: newest `kind = 'photo'` file on the job. A pinned cover is a later feature.
* Load thumbnails for lists and full size only in headers and the gallery. The Supabase organization (FieldCap) was on the Free plan on October 10, 2026, and as far as I know Supabase Storage image transformations need a paid plan; check the current Supabase pricing page before relying on them. Until then, make a small thumbnail in the browser when a photo is uploaded and store it beside the original. Photos uploaded before that keep loading full size, lazily, until a backfill runs.
* Every line of text over a photo sits on `--fh-scrim`.
* Always reserve the image box with `aspect-ratio` so nothing jumps while loading.

## 12. Accessibility

* Contrast pairs, measured from the hex values above with the WCAG formula on October 10, 2026. The automated test must assert each one in its theme:

| Pair | Measured | Needs |
|---|---|---|
| Ink on plaster | 14.3 to 1 | 4.5 |
| Ink on paper | 16.6 to 1 | 4.5 |
| Ink 2 on plaster | 7.1 to 1 | 4.5 |
| Ink 3 on plaster | 5.0 to 1 | 4.5 |
| Ink 3 on tray | 5.5 to 1 | 4.5 |
| Linen on onyx | 15.8 to 1 | 4.5 |
| Smoke on onyx | 5.9 to 1 | 4.5 |
| Smoke on the night dock | 5.5 to 1 | 4.5 |
| Ink on gold, middle | 6.6 to 1 | 4.5 |
| Ink on gold, bottom stop | 4.8 to 1 | 4.5 |
| Chip text on chip fill, Day | 7.0 to 7.4 to 1 | 4.5 |
| Chip text on chip fill, Night | 7.2 to 8.2 to 1 | 4.5 |
| Night ink 3 on night plaster | 5.8 to 1 | 4.5 |
| Night ink 3 on night tray | 4.8 to 1 | 4.5 |
| Edge strong on paper (input outline) | 3.6 to 1 | 3 |
| Night edge strong on night paper | 3.5 to 1 | 3 |
| Linen focus ring on onyx | 15.8 to 1 | 3 |
| Ink 4 on plaster (done rail segment) | 3.1 to 1 | 3 |

* Gold dots and underlines on plaster measure about 2.2 to 1 and do not reach 3 to 1 on their own, so every gold marker sits next to a bold ink label that carries the meaning.
* Real `button`, `a` and `input` elements, labels above inputs, `aria-label` on icon buttons, visible focus rings (2 px `--fh-focus` on plaster and paper, 2 px `--fh-focus-on-onyx` on any onyx surface), focus moves to the main heading on route change, toasts use `aria-live="polite"`.
* Text scales with system settings without clipping; long names wrap instead of truncating where there is room.

## 13. Verification

* `npm run test:all` passes after every phase, and so does `npm run audit:design`, which Phase 1 moves from the old six color palette and single radius to the scales in section 5.
* A unit test that reads the token values and asserts every pair in section 12 meets its threshold in Day and Night.
* Playwright screenshots for each finished screen at 390 by 844 (Day and Night) and 1440 by 900, kept as baselines in `tests/`.
* Manual check on Jesse's iPhone as an installed PWA: safe areas, dock above the home indicator, keyboard hides the dock, toasts clear the Dynamic Island, voice capture still records.
* Before each deploy, confirm `dist/` has **no** `_redirects` file. All redirects live in `netlify.toml`: the `/assets/*` rule that returns a real 404 for missing files, then the `/*` to `/index.html` fallback. A `_redirects` file would be read first and its catch all would hide the asset rule. The live site was checked on October 10: a missing asset returns 404 and app routes return 200.

## 14. Risks

* **Size of the old CSS.** About 275 KB in `global.css` plus overlays. Mapping old token names onto new values keeps old screens working while new ones are built; dead CSS is only deleted in Phase 7.
* **Day becomes the default for everyone.** People who never picked a theme open the app in Day the first time Phase 1 ships, and older screens that were drawn dark first get their first real daylight use. Expect a round of fixes in Phase 1 on screens the light theme sweep of October 9 did not reach.
* **Where the code lives.** Cloud sessions work from the GitHub repository only. Anything that exists only in the OneDrive folder (the Growth Engine documents, the marketing site, local renders) is invisible to them until it is pushed. On a Windows machine, mark the OneDrive folder "Always keep on this device" before a long session so builds and git do not stall.
* **Font change.** Switching from DM Sans to Barlow shifts line lengths everywhere. Expect wrapping fixes in older screens during Phase 1.
* **Inbox timing.** Phase 6 depends on the Growth frontend work; the dock shows Schedule in that slot until it ships.
* **Photo weight.** Full bleed photos on slow job site connections, with no image transformations on the Free plan. Upload time thumbnails, lazy loading below the fold and reserved boxes keep this in check.

## 15. Open questions for Jesse

1. Can you send two or three real photos of finished Parker Construction or Shyld work for the Welcome screen and the portal fallback?
2. Should Night switch on automatically at sunset, or start in Day until someone turns it on? Built as Auto for now (D1).
3. Settled: the fifth dock slot shows Schedule until the Inbox ships (D2).

## 16. Review log, October 10, 2026

Every claim in the October 9 draft was checked against the `main` branch at `d40f137`, the production database types and the live site. What changed:

| Section | What the draft said | What the code shows | Change made |
|---|---|---|---|
| 2 | Renders are copied into `docs/design/2026-10-redesign/` | The folder did not exist in the repository | Copied all 19 renders from the canvas assets (checksums matched) as JPEG |
| 3, 9.8 | Growth Engine documents and the marketing site are in the repo | `GROWTH_ENGINE.md`, `SCHEMA_REFERENCE.md`, `prompts/GROWTH_FRONTEND_PROMPT.md`, `website/` and `FieldhorseSite.jsx` were never committed | Phase 6 points at the database types, which do include the inbox tables |
| 4 | Roles are owner, partner, field and guest | `org_role` is owner, admin, manager, foreman, crew; partners are per job; subs use the sub portal | Roles restated; role filtering made explicit |
| 4 | Upserts debounce at 800 ms with `updated_by` on every save | No 800 ms upsert, no `updated_by` column; realtime cache refresh debounces at 1200 ms | Constraint restated as "keep current sync" |
| 4 | Voice through MediaRecorder plus Whisper | Voice uses the Web Speech API; there is no transcription function | Constraint restated |
| 4 | Trust rules in `NORTH_STAR.md` | It had been moved to `docs/archive/` on October 9 | Moved back to `docs/NORTH_STAR.md` |
| 5.1, 5.5, 12 | Night ink 3 `#948C7E` | 4.48 to 1 on the night tray, under AA | Night ink 3 is smoke `#9A9183` (4.8 to 1) |
| 5.1, 5.5, 7 | Inputs outlined in `--fh-edge` | 1.7 to 1 on paper, under the 3 to 1 for input boundaries | Added `--fh-edge-strong` for inputs |
| 5.3, 12 | 2 px ink focus ring on Day | About 1.1 to 1 on onyx, invisible on the stage, dock and sidebar | Added `--fh-focus-on-onyx` |
| 5.2 | Text on gold | Night would turn `--fh-ink` to linen, 2.3 to 1 on gold | Gold always uses `--fh-on-gold` |
| 5.5 | Night values | No night value for `--fh-ink-4` or `--fh-hairline-soft`; the dock color had no token | Added them and `--fh-dock` |
| 5.6 | Confirm font package names | `@fontsource/barlow`, `barlow-condensed` and `bebas-neue` exist at 5.3.0; fonts load from Google Fonts today | Names confirmed; removal of the Google link noted |
| 5.7 | Keep `--z-toast` | `--z-toast` is not defined | Phase 1 adds it |
| 6 | Map `--surface-*`, `--ink-*` and `--rule` | Most screens use the `--v3-` family; the theme also lives in `index.html`, the CSP hash and the manifest | Mapping and the four theme locations added |
| 7 | Reuse shadcn and Radix | Present through the umbrella `radix-ui` package; `@dnd-kit` was removed on October 9; `KanbanBoard.tsx` does not exist | Notes corrected |
| 7, 9.4 | Rail segment "Invoice" | Migration 047 retired the invoice stage | Stage rule added, built on `completed_at` |
| 8.1, 9.4, 9.6 | Dock on every screen, plus screen capsules on Job and Quote | Two bottom capsules would stack; the glamor Job render shows no dock | Dock hides where a screen has its own capsule |
| 9.3 | Tabs All, Leads, Quotes, Jobs, Invoices | No invoice stage; Done and Lost would become unreachable | Moved to decision D3 |
| 10 | The app already asks Open Meteo for sunrise and sunset | `lib/weather.ts` does not request them | Add them; cache for the pre paint script |
| 11 | Check image transformations | The Supabase organization is on the Free plan | Thumbnails at upload time |
| 13 | Confirm `_redirects` is in `dist/` | This repo forbids a `_redirects`; it would hide the asset 404 rule | Check reversed |
| 6 | Delete effect components in Phase 7 | Still rendered by `PourWindow`, `ResetPassword` and `PartnerInvite` | Those screens assigned to Phases 2 and 5 |

All eleven contrast figures in the October 9 table matched the WCAG formula within 0.1.

## 17. Decisions, October 10, 2026

| Id | Question | Decision |
|---|---|---|
| D1 | Night at sunset by default, or Day until someone turns Night on | Auto at sunset, as the canvas note says. Not answered directly yet; a one line change if Jesse prefers Day |
| D2 | Fifth dock slot before the Inbox ships | Schedule until Phase 6 (Jesse) |
| D3 | Jobs tabs | All, Leads, Quotes, Jobs, Done, with Lost behind the filter button (Jesse) |
| D4 | Where the workspace menu and search live on a phone | Monogram at the top left of the header on every screen, search beside the bell (Jesse) |
| D5 | Where a job's sections live on a phone, in place of the "Details" sheet in 9.4 | The existing section tabs stay below the quick actions, restyled as text tabs with the gold underline, and Overview becomes the Spine. Quote, Details, Selections, Materials, Change orders, Daily logs, Financials and Files each stay one tap away, with less risk than moving them into a sheet (Phase 2 plan) |
| D6 | Money reminders | "Remind" sends the invoice email again through the existing `sendInvoiceEmail`. No text message reminders until the Growth Engine inbox ships. There is no "due soon" today; Phase 3 adds it as invoices due in the next 7 days |
| D7 | Customer portal scope | Approval stays the typed name the server already records. No selectable upgrades and no in portal payment in this round. Optional items show read only with an "Ask about this" link. After approval, a "Pay deposit" button opens the company payment link when one is set |
| D8 | Quote editor money | No overhead line (the app has no overhead concept). The deposit is the first step of the payment schedule (`DEFAULT_PAYMENT_SCHEDULE`, 50 percent). "Preview as" renders the proposal in the app and never mints a public link |
| D9 | When the Inbox appears | The fifth dock slot and the sidebar Inbox item show only when the company's `fh_org_settings.engine_enabled` is true. Otherwise the slot stays Schedule |
| D10 | What counts as unscheduled | Desktop Schedule's Unscheduled tray lists jobs in the job stage with no schedule entry from today on |
| D11 | Hero photos | No hero photo ships in the app yet. Welcome and Login use onyx with grain until Jesse supplies real photos. The code reads `public/welcome.jpg` when it exists |
| D12 | Who approved, on the portal | `/api/public-link` returns `proposal_status` but not the approver's name or date, and server files are off limits. The portal shows "Approved" when `proposal_status` is `approved`, and "Approved by {name} on {date}" only if the payload ever carries them. Adding them to the payload is server work for Jesse later |
| D13 | Default proposal theme | The Fieldhorse theme ships as a choice in Settings. A missing `estimate_template` keeps resolving to classic, so no customer's live portal changes until Jesse picks the new theme. The PDF function keeps its own templates; matching the PDF is server work for later |
| D14 | Whether D4's header also sits on detail screens with a full bleed photo | No. D4 covers the main screens (the choice was "monogram on every main screen"). The Job page, with its Quote tab, runs the photo under the status bar with translucent back and more buttons, as both renders show, so search and the menu are one back tap away there (Phase 2 review). First recorded as D6 in the Phase 2 pull request; renumbered because D6 to D13 were set for the later phases |
| D15 | How the Money groups are counted | Overdue: the due day has ended. Due soon: due today through day 7. Due this week includes overdue invoices (it is "due by Saturday"). Waiting on approval: sent and viewed quotes. Paid: the last 10 days. Margin averages won jobs that have a cost above zero and shows "None yet" when no job has one (the jobs list has no cost, so Money reads it from the invoices bundle) (Phase 3 build) |
| D16 | Where the old phone Money features went | Aging summary, the Outstanding or All filter and the per job balances moved to pages at `?panel=invoices`, `?panel=balances` and `?panel=statements`, so Back closes them. Per invoice Send, PDF, Mark paid and Void are in the invoice sheet. The per job Email, Download and Mark paid buttons are one tap deeper, on the invoice page (Phase 3 build) |
| D17 | Deposit and status on the phone Quote tab | A quote stores no structured payment schedule, only the free text terms, so the deposit is read from a leading "N% deposit" or "deposit of N%" in them, else the first step of the default schedule (50 percent). Quote status chips are never red: Draft and Sent neutral, Viewed and Changes requested info, Approved success. No AI note is drawn, because nothing on a quote says the AI drafted it, and optional items carry no photo thumbnail (Phase 3 build) |
| D18 | The Quote tab capsule on a phone | It shows Total, the deposit line and "Send for approval" ("Send again" once approved) with no camera or microphone. The stage actions "Approve quote" and "Review changes" are replaced on this tab by an Approve row and a change request panel; the other tabs keep the old capsule (Phase 3 build) |
| D19 | Command palette shortcuts | Plain letters always type. The action shortcuts are Alt plus I, M and N on Windows and Linux. On a Mac, or an iPad with a keyboard, they are Control plus Option plus the letter, because Option alone types a character there (Option N starts ñ, Option M is µ). Control with Alt never runs one off a Mac, because that is AltGr on many Windows keyboards and types characters too. They fire only while the palette is open and a job row, or one of that job's action rows, is highlighted. The key caps print the modifier for the keyboard in front of the person: ⌃⌥ and the letter on a Mac, Alt and the letter elsewhere, and the rows declare Control+Alt+N or Alt+N to screen readers. With VoiceOver running, Control plus Option is VoiceOver's own key, so those presses go to VoiceOver; VoiceOver users reach the same actions as rows with the arrow keys and Enter. The handler lives on the palette's own key handler, so nothing listens while it is closed. Message uses the existing sms: link, opening the job when it has no phone, because no compose flow takes a job. (Phase 4 build; Mac rule Phase 8, Task 15.) |
| D20 | Desktop Job page details | No key cap on the gold button, because no global shortcut exists. The shared header strip is hidden on this page and the bell sits in the banner (extending D14 to desktop; search stays in the sidebar and under Control or Command K). The old rail cards moved to the stage rail notes, the Balance card and a Change orders section, with the health score and next action under "More about this job". The gold action shows on every tab. Lead, Quote and Lost jobs label the vault card "Estimated value" or "Quote total", never "Balance" (Phase 4 build) |
| D21 | Desktop Schedule board details | The control reads Day, Week and Month, with no Crew segment because nothing sets `assigned_to`; "Crew this week" shows in the rail only when visits carry it. The Unscheduled tray lists the job stage plus the legacy `invoice` alias, leaves out finished jobs, and counts a visit today as scheduled. A drop on a slot that starts before now, including the current hour, is refused with "Pick a time from now on." and writes nothing; a good drop shows "Scheduled {job}" with Undo. Cards also drag by keyboard (Space or Enter to pick up, arrows to move, Space to drop, Escape to cancel). The week starts on Sunday, and "New job" opens `/work?new=1&asStage=job` (Phase 4 build) |
| D22 | Fieldhorse theme choice in Settings (extends D13) | The database check `profiles_estimate_template_check` (migration 031) allows only classic, slate, mint and editorial, so saving `fieldhorse` would fail the whole Settings save, and migrations are off limits in this run. The theme is built and works for any company whose `estimate_template` is `fieldhorse`, and the Quote tab preview draws it. The Settings picker hides the Fieldhorse card until the flag `FIELDHORSE_TEMPLATE_SAVES` in `Settings.tsx` is turned on. To ship it, add a migration that drops and re-adds that check with `'fieldhorse'` in the list, then flip the flag. A new e2e test pins the four card picker |
| D23 | Portal numbers and wording | The total is the item lines plus approved change orders, falling back to `contact.amount` when no line has a price, and the approval sentence quotes that same total. The deposit is 50 percent, the first step of the default schedule (D8), because the payload carries no custom schedule. The trust line is `insured_text` plus the license number when there is one. The approver name and date (D12) are read from optional `contact.approved_by_name` and `contact.approved_at`, which the payload does not carry today, so the page shows the Approved chip alone |
| D24 | Portal layout details | The Fieldhorse skin of the approve bar is opt in, so classic proposals and change orders keep the old bar exactly. The name field, note and authority checkbox must stay visible, so Approve and the question link sit at the end of the page flow, not pinned. A "Full details" toggle under What's included shows the terms, warranty, exclusions, change orders, insurance and extra photos the letter themes printed, since the approval sentence says "terms shown above". "Ask about this" and the question link use the existing request changes endpoint, so a question sets the quote to changes requested and pauses approval. The loading and error cards keep the old light ground |
| D25 | Welcome and Login shell | One shared onyx shell (`AuthShell`) serves Login, Reset password and Partner invite. It is always onyx and ignores Day and Night, because it is a stage. It probes `/welcome.jpg` once per page load by decoding it, shows the photo only when that works, and never shows a broken image. The wordmark is spread across the width with flex because the audit caps type at 52 and tracking at 0, so it is smaller than the render's (superseded by D42). The shell pads for the soft keyboard and keeps the primary button in view. The `.fh-auth-screen` rules left `global.css` |
| D26 | Inbox data it has to guess | The Growth Engine tables and functions are not in `supabase/migrations`, only in `database.types.ts`, so the real `hold_reason`, message `status` and agent run `proposal` values could not be read. A held reason is matched by words (outside send window, opted out, no consent, needs approval, rate limit, no phone, no email) and anything else reads "Held for review". A pending draft is a run with status `proposed` (`PROPOSED_STATUS` in `src/lib/inbox.ts`), and its text is read from `proposal.body`, then `text`, `message`, `draft` or `reply`. If production uses other values, held messages read "Held for review" and drafts do not show. Nothing can send by mistake. Check these against the live schema. The inbox view is also read for `held_messages`, `email`, `phone` and `org_id`, which the view type lists. Snoozed and archived conversations are not hidden, because their status values are unknown |
| D27 | Who sees the Inbox and how the thread behaves | Only roles that pass `canSeeFinancials` (owner, admin, manager) open `/inbox` and `/inbox/:id`, the same gate as `/compose`. The fifth dock slot is Inbox only when the engine is on and the role can open it, otherwise Schedule, including while the setting loads. The sidebar lists Inbox after Money under the same rule. With the engine off the page says "Inbox turns on with messaging", with an Open Settings link for owners and admins and "Ask an owner or an admin to turn it on." for managers. The phone thread hides the shared header and the dock and has its own header with a back button. The draft panel has Send and Discard only, because the plan leaves out the linked visit checkbox. A line above the composer says "Replying by text", with a link to use email when the customer has both, because `fh_send_message` needs a channel. Discard has no Undo, because a rejected run cannot come back. A failed send keeps the edits and tells the person to check the thread before retrying. Nothing refreshes live: lists refetch on focus and after each action |
| D28 | Desktop Today | Today takes the same props as the phone and shares its parts, so both layouts read `buildTodayView`. The KPI tiles, revenue overview, saved views, opportunities table and job health preview are gone; pipeline numbers live in Reports and every job they listed is a row in Jobs. "Needs an answer" always shows on desktop, with "Nothing needs an answer right now." when empty. The week strip reads the schedule, Sunday to Saturday like the Schedule screen, and each day links to `/schedule?d=`. The stage carries New lead and New job as secondary buttons, and a full day has no gold action, as on the phone. Two aggregate figures no longer show anywhere: "N at risk" with its dollar value and "N behind". Each stalled lead and behind job is still a Needs an answer row, up to 20 (see D34), and both numbers stay in the dashboard data |
| D29 | Desktop Money | The vault card sits beside a Total outstanding panel with the three ages, then a strip with Statements, All invoices and Job balances, then the four group tables with Customer, Job, Amount, Status and Action. There is no gold button on the page: New invoice is secondary, and the only gold is Send reminder inside the Remind sheet, as on the phone. A row click does what Open does, and overdue rows also have a name button because Remind is their only action. The phone's sheets and `?panel=` pages are shared through two hooks, `useMoneySheets` and `useMoneyPanel`. The 80 row caps on All invoices and Job balances became grow on scroll, and weather left the page |
| D30 | Phase 7 cleanup choices | Deleted: from `fx`, GreetingTitle, ScanLine, ShimmerBar, Aurora, GridPattern and Spotlight; from `v3`, Card, FeedRow, IconButton, KpiTile, Pill, QuickAction and StageTimeline; from `src/ui`, Card and StatCard. Nothing else imported them. The forecast screen's hero (`PourWindow`) used two Spotlight layers, so it now sits on an OnyxStage band, with its metric tiles on the onyx wash. Dead CSS: 392 rules (about 2,500 lines) were removed from `global.css`, `v3.css` and `fixes-2026-07.css` in four batches, and 30 screenshots (ten routes on a phone in Day and Night, and on a desktop in Day) did not change by a single pixel after any batch. A rule counts as dead when a class it needs appears nowhere in the app code, `index.html` or the public scripts, and does not start a name built from a variable. The six legacy brand colors stay in the design audit, because the mobile app, the email and document templates, the customer pages and older screens still use them. Unused files outside the plan's list were left in place: `HomeActivityCard`, `NewQuoteSheet`, `SpecTabs`, `Toaster`, `FieldhorseBadge`, `FieldhorseEmblem`, `icons/Icon`, `ui/Badge`, `ui/DataTable` and the shadcn parts in `components/ui` |
| D31 | One quote total and one deposit | The Quote tab capsule, the proposal preview and the customer page all read `lib/quoteMoney.ts`. This supersedes the 50 percent rule in D8 and D17 and the total and deposit rules in D23. The total is the base lines plus approved change orders; when no base or optional line has a price, the total is `contact.amount` plus approved change orders, and excluded lines never count. The deposit comes from the payment terms: empty terms give the first step of the default schedule (50 percent); "no deposit" or "0%" gives none; "$2,500 deposit" or "deposit of $2,500" gives that amount, capped at the total; "30% deposit", "deposit of 30%" or a down payment written the same way gives that percent of the total; a bare "down", as in "50% down at rough in", is not a deposit; terms that name no deposit give "per the terms"; when the terms name more than one deposit the first wins. The customer page says "Pay $X now to reserve your start date.", "No deposit is due. Payment follows the terms below." or "Payment follows the terms below." The capsule says "Deposit $X at approval", "No deposit" or "Payment follows the terms". The steps read "You approve and pay the deposit." when a deposit is due, else "You approve the quote."; then "{Company} sends you a start date."; then, with empty terms, "You pay 40% at material delivery and 10% at completion.", when the terms mention a walkthrough "You pay the balance after the walkthrough.", otherwise "You pay the balance as the payment terms say." or, with no deposit, "You pay as the payment terms say." After approval the payment link reads "Pay deposit $X" only when a deposit is due and "Make a payment" otherwise, so the link stays reachable. An optional only quote totals $0.00 |
| D32 | Next stop without a photo | With no photo, or one that fails to sign or load, `PhotoCard` keeps its paper tray, hairline and 18 px radius but holds a compact onyx band instead of a picture: at least 84 px inside the tray (96 px with it), the eyebrow and the job name on the left, the one action on the right, the glow and grain of the stage, no scrim and no empty image area. The title stays at 24/28 and clamps at two lines and the eyebrow wraps, so the band is 96 px when the name fits one line, 114 px when it takes two, and up to 132 px where the card is narrowest (a 320 px phone, or a desktop just past 1100 px beside Needs an answer). Today's loading card takes the band's shape, paper tray included, on the phone and the desktop, since most jobs have no photo yet. Photos come from their own query after the day's, so a next stop with a photo opens as the band and takes its aspect ratio when the photo arrives (about 70 to 130 px taller on a phone, more on a wide desktop); a saved photo link is used only while at least 10 minutes of its hour remain (Task 15), so after a cold open the next stop shows the band until a fresh link arrives instead of drawing a dead photo. The band's only focus ring is the one around the whole band. The job tabs on a phone fade their last 32 px into the page while more tabs wait past the right edge and lose the fade once the strip is scrolled to its end; the selected tab is brought into view at least 40 px clear of the right edge on load and whenever the tabs change (as when Quote or Change orders join after the role loads), and a tab reached with the arrow keys keeps the same room |
| D33 | Desktop Capture | On 900 px and wider there is no floating capture button; it covered the Needs an answer buttons, the Money count, the job facts and the Schedule rail, and added a second gold element. The sidebar carries a quiet Capture row right under Search: microphone, the word Capture and a key cap that follows the keyboard in front of the person, "⌘J" on a Mac (spoken "Command J") and "Ctrl J" elsewhere (spoken "Control J"). The row uses the nav link style (smoke text, hover wash, 40 px, no gold) and opens Capture through the same `openCapture()` path as the phone dock coin; Cmd or Ctrl J and the palette's "Capture anything" still work. The Search key cap beside it follows the same platform rule (`lib/shortcutKeys.ts`). `CaptureFab.tsx` and its rules are deleted, desktop pages no longer reserve room for it, and the Inbox composer runs to the messages' right edge. Since Task 15 every desktop search bar's key cap follows the same rule. The phone is unchanged: the dock coin stays the way into Capture |
| D34 | Today counts past six | Today reads up to 50 visits a day, and the headline, Today done and the next stop count all of them. Needs an answer counts every waiting answer, and the evening headline uses the same count. The dashboard keeps the 20 most urgent rows for See all; when more are waiting, a quiet line under Show fewer reads "Showing 20 of 25, most urgent first." A dashboard saved in the offline cache before this change has no count, so Today counts the rows it has. Numbers follow the headline rule: words up to ten, numerals after |
| D35 | Capture refreshes and offline job captures | After a save, Capture refreshes the job it was filed on, the jobs lists and Today; Notes, Schedule and Money refresh on their own timer. A capture made with no signal keeps the job the sheet was opened on and lands on that job when the signal returns. If that job was deleted meanwhile, the words land as a note on no job instead of failing on every try. After a flush that lands notes, every cached job page refreshes |
| D36 | Active company boundary | The Schedule tray, a drop on the board and Money's Waiting on approval use only jobs and quotes of the active company (`useCompanyJobs`). A job matches when its org_id is the active company, or, for someone with no company, when it is theirs. A job with no org_id does not match while a company is active, the same rule every company query uses. While the company is not known yet, the tray and Money show their loading state and a drop writes nothing. A drop of another company's job reads "That job belongs to another company." and inserts nothing. Jobs lists saved in the offline cache before this change have no org_id, so those rows stay out until the first refetch; the cache version is not bumped, so nobody opens to empty screens offline. The Jobs list, its search and the detail rail still show partner shared jobs on purpose |
| D37 | What each invoice owes | One allocator in `lib/invoiceSettlement.ts` (`allocateInvoiceDue`, `amountsDueByInvoice`) decides what every open invoice still asks for, and Money rows, the full invoice list, Due this week, the Remind sheet, the reminder email, the invoice PDF hero, the job page draws and the Mark paid prefill on Money all read it. A payment linked to an invoice is taken off that invoice; what it pays beyond that invoice counts as unlinked money. Unlinked money settles invoices in the order `logPayment` and the job page already use: invoice number, then due date, then when the row was made (`bySettleOrder`); drafts take part in absorbing that money but only sent, viewed and overdue invoices are returned as open. The open total never goes below what the customer still owes on billed work (open plus paid invoices, capped at the contract, minus every payment), the same rule `invoicesPaidInFull` settles by, and is capped at the job balance. Money linked to a void invoice counts as unlinked; money linked to an unloaded invoice pays nothing on the open ones. `knownContractTotal` returns null when a job has no amount and no approved change order, so a bill on such a job is never called paid by a $0 contract. Money loads open, draft, paid and void invoices uncapped so totals never come from the 500 row display list; Today reads drafts, paid and void invoices only for jobs that have an open invoice. Today's overdue rule uses Money's `classifyInvoice` and the same allocator, so a bill due today is not overdue and the action's amount is what is still owed |
| D38 | Inbox sends once, on a tap, with a signal | Inbox writes use `networkMode: 'always'` and are never saved in the offline cache, so nothing can resume later. With no signal, Send reads "No signal. Nothing was sent." and Discard "No signal. Nothing was discarded.", the words are kept, and Mark read is skipped and not retried. Only the messaging switch (`['inboxEngine', orgId]`) stays in the offline cache; `lib/queryPersistence.ts` decides what is saved. Draft words come only from the five keys D26 names (body, text, message, draft, reply), one level deep; any other shape shows no draft. The draft line names how it goes out: the proposal's channel, else the conversation's reply channel, else "Sends to {name}"; an email draft shows the proposal's subject or the latest subject in the thread with "Re:". "Older draft" means written before the customer's newest incoming message, folded as "Written before {name} last wrote." "Not in this company" hides the composer, the draft, the call button and the job chip and points to the workspace menu; only an explicit different org_id counts. After any write, success or failure, Send stays disabled until the thread is read again. Send detaches dictation and aborts it; tapping the mic again stops listening and keeps the words; the reply field is read only while a send is in flight. A reply not proven sent is "unsent" |
| D39 | The Unscheduled tray tells the truth | The tray lists a job as unscheduled only once both the jobs list and the booked visits are in; until then it shows skeleton rows, never every job. The booked list (`['scheduleBooked', userId, orgId, fromIso]`) reads only `contact_id` for visits from the start of today on, a page at a time; it sits beside `schedule` and `scheduleUpcoming`, every schedule invalidation and every visit delete refetches it, and `keepPreviousData` keeps the list on screen across midnight. A failed first load reads "Couldn't load unscheduled jobs. Check your connection and try again."; a failed reload keeps the cards and says above them that the list may be out of date; Try again refetches only what failed. While a drop saves, the card stays in place, dimmed, with the word Saving, its drag and its Schedule button disabled; the booked cache gains one row by value when the drop starts, loses exactly one row for that job on failure (with a toast), and gets the row back after the write if a reload from before the write wiped it. In Month view cards do not drag and the hint reads "Switch to Week to drag a job onto a day." The tray shows the newest 50 cards, then "Show all N"; pressing it moves focus to the first card it reveals |
| D40 | Morning cold open | Today places each visit by its own local start day (`placeByDay`), reading the today and tomorrow lists as one, so a dashboard saved at 9 pm shows the right stops at 6:30 am; a visit with no start stays where its query put it, and a visit listed twice counts once. The forecast is a TanStack query (`weatherQuery(lat, lon)`, key `['weather', lat, lon]`), one per location, fresh for 30 minutes, refetched on focus and every 30 minutes while Today is open, and it waits for the profile so the company's own spot is asked first. A snapshot older than 90 minutes (`currentForecast`) shows nothing at all, not the temperature line and not the evening tomorrow line; while a fresh one loads the stage shows the forecast skeleton, and when it cannot load it reads "Forecast unavailable right now." The snapshot is saved in the offline cache like every other successful query; the 90 minute gate keeps last night's copy off the screen |
| D41 | Each screen owns its class prefix | Styles a screen loads stay in the page after in app navigation, so a class name used by two screens leaks. The Jobs list moved from `fhj-` to `fhjl-` (`jobs.css`, `JobsPhone`, `JobsFilterSheet`); the job page keeps `fhj-`. Before this, opening a job from the Jobs list on a phone turned the job header into a flex row (the hero squeezed beside the facts) and doubled the list's tab hairline on the way back |
| D42 | Auth wordmark | The FIELDHORSE wordmark on the auth stage (Login, Reset password, Partner invite, all through `AuthShell`) is Bebas Neue at 68 px with zero tracking, FIELD in brushed gold and HORSE in linen as two spans at one size, the block exactly as wide as the word so the gold hairline runs under the letters only; below 320 px it steps down to 52 px. 68 is the one size off the type scale, allowed by the design audit in that single rule of `auth.css`. The render's slight tracking is not reproduced, since the audit forbids nonzero tracking. The wordmark waits up to 3 seconds per page load for Bebas Neue, clear but still named Fieldhorse, judging the font loaded from the face's own status (WebKit's `document.fonts.check()` answers yes too early), then fades in; if the font fails or runs late it shows a 36 px fallback that fits a 280 px screen, and a stage that mounts after the wait ended shows the fallback at once. `src/components/Wordmark.tsx` (Onboarding) is unchanged |
| D43 | Money keeps time and sends once | Money and the desktop Schedule read one shared clock (`lib/useNow.ts`) that ticks every minute and again when the tab comes back into view; Invoices reads it once and hands `now` to both Money layouts, so the aging buckets, Job balances and the four groups roll over together without a reload. Invoices going out live in an app wide set (`lib/invoiceSends.ts`), so a reminder or a resend for an invoice already going out does nothing, even after leaving Money and coming back, and a second invoice never frees the first one's button. A sheet acts only while it still shows the invoice it opened on, and every sheet showing an invoice closes when any email of that invoice lands, so a tap in the moment the email lands never sends it twice. While an invoice's email goes out, Mark paid and Void are paused with a line saying so, and the status update after the send only touches a row still in the status it started from, so a payment or a void recorded meanwhile is never turned back to sent. Desktop Money shows skeletons for the aging summary, the link strip, the panel pages and the New invoice job picker until the data is in, never $0.00 or an empty list |
| D44 | The customer page tells the truth after approval | The Fieldhorse customer page shows what is true at every point. A deposit counts as received once deposit payments, or all payments together, reach it; a partial payment shows "Pay remaining deposit $X" with what was paid so far, and once received no pay button shows and the capsule reads Approved and Deposit received. A quote is expired when now is past `quote_expires_at` (a bare date is good through that day) or its status is expired, unless the customer already approved or asked for changes; the page is stricter than the server so it never offers an approval the server would refuse, and an expired quote shows "Ask {company} for an updated one." with a Call button and no next steps. A lost or closed, unapproved quote shows the Closed capsule. While changes are requested nothing is due ("Nothing is due while you wait for a revised proposal.") and the steps start with "{Company} sends you a revised proposal.", then the open quote's own steps. Questions are offered only where the request changes endpoint accepts them, and no Ask control is ever a dead button: a refused question or link makes the page read the link again, and a refused read hides the Ask controls. Before an approval posts the page reads the link again; a failed read stops it, and any change to what the customer agrees to (lines, scope, terms, exclusions, amount, title, address, the customer's name, the company's name, warranty, license and insured line) stops it and shows the new version. The signature starts empty with no Return submit on the Fieldhorse capsule; the classic page keeps its old bar (D24). The meta line shows the quote number `numbers.ts` prints on the letters and the PDF, which keeps its hyphens so the two match (the one exception to the no dash rule), and the issue date. The cover photo is the newest of the photos the link sends, under a veil that keeps the header text at 10 to 1 contrast or better. Names starting with The, or A or An before two or more words, read as companies ("Hi there"); a word typed in mixed case such as DeShawn is kept, and the in app labels keep the full name when it had to be recased |
| D45 | Small behavior rules | Reopen asks first, like Mark lost: "Reopen this deal?" ("It moves back to Leads.") or "Reopen this job?" ("It moves back to Jobs."), from the deal card, the job page and the next action card; the closeout record's Reopen asks in red because it also deletes the record with its sign off and warranty. Any question still open closes, answering no, when the page changes or the sheet that asked closes, so a yes never acts on a job that is no longer on screen. When a sheet closes, focus goes back to the control that opened it. New lead on the phone Jobs screen shows only to owners, admins and managers. Each tab's count equals the rows it lists. The job header and facts Navigate use the shared rule (Apple Maps on Apple devices, Google Maps elsewhere). Spine notes show in full, and Show N more counts the rest; a thumbnail that fails to load hides; a signed photo link is used only while at least 10 minutes of its hour remain. The Jobs list reads only each visit's job and start, from 14 days back, newest first. With no company location, no forecast is asked for anywhere: owners and admins see Set location linking to the company settings, everyone else sees nothing. A quote with no lines cannot open, download, share or send for signature ("Add at least one line."). The Quote tab finds the customer email the way Money does (the job's, then the linked client's), read fresh before a send; a failed read blocks Send until a read works. While an optional line saves, the switch, Send, Approve quote, Approve a new version and every share row wait. Reset password keeps its status region mounted so the notice is announced |
| D46 | Desktop from 900 to 1279 px | The sidebar shows the company name `headerName` gives, the same short name as the phone header, wrapping to two lines before an ellipsis, with the full name as its title (`headerFullName`); it follows the active company, and the city and logo show only when the profile's company is that workspace. The legal word (Company, Co., LLC) is dropped unless what is left is only My, The or a word like it, or ends in and, & or +, so "My Company" and "Smith & Co." stay whole and "Acme LLC" reads "Acme". Below 1280 px the job page shows a facts strip above the composer (the balance, labeled as D20 says, the phone as a call link, and the address with Navigate; crew see no money), except on the Quote tab. The Money tables fix the Action column at 96 px, Who owes you at 112 px for its Statement button, Job balances at 120 px for its two buttons; below 1100 px the Job and Properties columns are not drawn and that line reads under the customer's name; money never wraps inside a number. The photo version of the next stop grows to fit its text instead of cutting a two line eyebrow, and the visit time keeps its am or pm. The mid width e2e checks every element against the window's edge, not the page's scroll width |
| D47 | Counting numbers and the screenshot guard | Under Reduce Motion a counting number (CountUp, on Reports and Bid) shows its final value at once, since spec 5.7 allows fades only. The opt in screenshot guard (`tests/e2e/cleanup-guard.spec.ts`, run with `FH_VISUAL=1` and `QA_NOW`) is how a cleanup proves it changes nothing: 83 shots of 15 screens on the phone in Day and Night, the 1280 desktop in Day and Night and 1440 by 900 in Day, plus the palette and the Capture sheet open, with the clock, the weather and the place name fixed and no pixel allowed to differ. `scripts/find-dead-css.mjs` reads every CSS file under src and counts only app code as use, never tests. A class built from a variable is kept only when a class context builds it (className, class, a prop whose name ends in ClassName or Class, cx, clsx, classNames or classList), and a class a variable could end is unknown and never removed. `src/lib/findDeadCss.test.ts` pins these rules |
| D48 | The phone invoice actions fit | Below 600 px, so on every phone, the invoice page's Email, Share link and Download are 48 by 44 px icon buttons that keep their names for screen readers and a hover tooltip, so the action row fits a 320 px phone and Collect Payment reads whole on one line from 375 px up. From 600 px up, tablets and desktops keep the labels |
| D49 | Loading and failed reads never read as empty | A count, a total, an empty sentence or a status such as "Not clocked in" shows only after a read that worked. While the first read is out, the screen's own skeleton stands in a polite busy region with a hidden Loading line (SkeletonRows for a list, LoadingValue for one value); the desktop Schedule uses the board's loading line in Week, Day and Month. A failed read with nothing cached shows an error with Try again where the data goes: DataErrorState, compact inside a card or filling the screen where the screen is one read (Reports, Customers), and on Field reports in the feed's place with the composer kept; the desktop Schedule's Up next, board and month use the Unscheduled tray's alert line (D39). A failed refresh keeps what is on screen: Up next, Photos, Files, the quote editor, the Document view and Crew say it failed, while Reports, Field reports, Customers, the board and the month do not, and a range that read as empty keeps its hint. A reread never brings the skeleton back, and when reads overlap only the latest decides what the screen says. Try again keeps focus on what stays on screen, or moves it to the page's main region when the whole screen was the error. TanStack screens use isPending, so waiting for the company counts as loading, and read helpers that swallow errors gain an opt in to throw, leaving their other callers as they were. Crew home keeps a running shift a read found on the card with Clock out whichever other read failed, takes its lists and counts only from a load where every read worked, keeps Clock in off until a read of the clock works (Try again included), and Clock out ends only a shift that is still open: a shift clocked out elsewhere keeps its end time, Crew home and the job page's time clock say "Already clocked out" and let it go, and the job's owner still logs the meter there, told that the shift had ended. Quote lines: nothing can be added until a read works; Send, Approve, Preview, Download, Share link and the signature request wait with "We couldn't load the lines." while the lines are unknown, and count the lines on screen while the count read is out or failed; both previews wait while the lines load; a failed delete or move puts the lines back, then reads again; the approve sheet reads the lines fresh for its snapshot each time, and a failed read blocks approving. Every screen looks the same as before once its data is in |
| D50 | Counts agree with their number | A count next to a noun is singular for one and plural otherwise; new code uses `countNoun` (`lib/format.ts`), and older inline forms that already agree stay. A line that pairs two counts counts the same set and names its noun, never a filter label: "12 clients · 3 with open jobs", "5 active clients", "1 client on file" |
| D51 | The customer page after approval, continued | The Fieldhorse customer page's headline follows the quote: "Hi {name}, your quote is ready." while it can be approved, "your quote is approved." once it is, and "here is your quote." while it waits on a revised proposal, after it expired and once it closed. "Hi there" stays the fallback, and a failed reread keeps the open quote with its open headline. After approval What happens next drops the approve step, and while any of the deposit is owed the first step is "You pay the deposit.". An approved quote whose job is closed is a finished job: no steps, no sentence under the total, the Approved capsule reads "{company} has your approval." with no start date, and a payment link reads "Make a payment" only while the deposit, or on terms with no deposit the total, is still owed. An approved quote marked lost reads as any approved quote. The company's short name in the steps and the question link is its first word, unless that word is The, A, An, My, Our or Your, ends in a comma or a period, or the next word is &, + or and; then it is the whole name (the word lists are the ones `headerName.ts` uses). Capsule buttons are as wide as the capsule, and a label that does not fit wraps inside its button. The in app Preview as and the desktop Document view read the job's payments for the Fieldhorse theme and read a changes requested quote as the customer page does, so they show what it shows; they wait for the payments and say so with Try again when the read fails |
| D52 | The sign in screens reach the window edge | Welcome, Login, Reset password and Partner invite give back the scrollbar gutter `global.css` reserves on every other page (audit #26), so on a desktop with classic scrollbars the onyx stage and its photo reach the window's right edge. Their column and photo are measured from the window, so a scrollbar that comes and goes never moves them, and on a desktop the photo column leaves room for one alert line before the page scrolls |
| D53 | Four records, one client | A client is the root. A lead, a quote, a job and an invoice are separate records, each with a client_id. Any of the four can be created at any time with no other record first. A lead is information from a customer who has no quote yet |
| D54 | Links only by a tap | A quote points at the lead it came from, a job at the quote it came from, an invoice at the job it bills, and each pointer is set only when the person taps Quote this, Make this a job or Invoice this. Nothing changes a record's type on its own. An approved quote stays a quote; the job it becomes is a new record that copies scope and price |
| D55 | Jobs keep their table | Jobs stay on fh_contacts, whose stage keeps only job, closed and lost. Leads live in fh_leads with status open, quoted or lost. Quotes live in fh_quotes with status draft, sent, viewed, changes_requested, approved, rejected, expired or lost |
| D56 | Moved rows are marked, not deleted | The migration copies lead and quote rows into the new tables and sets the old row's stage to moved_lead or moved_quote. Every screen, query, view and function ignores those two stages. Each new row keeps origin_contact_id so notes, files and visits attached to the old row stay reachable. A later cleanup deletes the marked rows once Jesse confirms nothing is missing |
| D57 | No pop up sheets | Every create, edit, choose and confirm is a full screen with its own route, reached by a tap and left by Back. Destructive actions confirm in place with a second tap on the same button within 4 seconds. Capture becomes the screen /capture. The fh Sheet, the shadcn Drawer and ActionSheet are removed once every caller has a route. The desktop command palette is the one keyboard overlay that stays. Recorded in Task 14: `src/components/CommandPalette.tsx` is the only file under `src` that renders `role="dialog"`; it opens from Cmd or Ctrl K at 900 px and up, and below that width the same event opens the `/search` screen |
| D58 | One New menu | One New button (phone header and desktop sidebar row; no Cmd N, which the browser keeps for a new window) opens /new, a full screen with Lead, Quote, Job, Invoice and Client. Each goes straight to that record's create screen. The client is picked or typed on the create screen itself |
| D59 | Fewest taps | Every create screen saves with one tap and lands on the record it made. Lead needs a name; Quote needs a client; Job needs a client and a title; Invoice needs a client and an amount. A new client is created in place by typing a name that matches nobody |
| D60 | Lead buttons | A lead has Schedule estimate (books an fh_schedule row titled Estimate with lead_id, address and name filled) and Quote this (opens a new quote with the client, title and notes filled and marks the lead quoted with quote_id once the quote saves) |
| D61 | Quote and job buttons | A quote has Make this a job (a new job with the quote's client, title, scope, amount and terms; fh_quotes.job_id set). A job has Invoice this (a new invoice with the client and the balance filled). Both work regardless of status |
| D62 | Invoices stand alone | fh_invoices gets client_id and contact_id becomes nullable. An invoice with no job bills the client directly. The invoice has a Description field that prints in the PDF Description column and the email, prefilled with the job title when there is a job. /invoices/:id means an invoice row; a job's money lives at /jobs/:id?tab=financials |
| D63 | Reminders per client | The follow up engine keys on the client. One open reminder per client and kind. Lost leads, quotes and jobs get no reminders. A reminder can be marked Done or Dismissed from the notifications screen, which closes the fh_follow_ups row |
| D64 | Notifications are a screen | /notifications replaces the bell's pop up. The bell navigates there. Each row opens its record. Reminders show Done and Dismiss |
| D65 | Lists | Jobs shows jobs (/jobs). Quotes shows quotes (/quotes). Leads shows leads (/leads). Money shows invoices. The phone dock keeps Today, Jobs, Capture, Money, Schedule; Leads and Quotes are tabs on Jobs and routes of their own. /work redirects to /jobs |
