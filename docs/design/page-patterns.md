# Page patterns: the one look kit

Every screen is built from one kit, so no screen looks as if it came from
another app. The tokens live in `src/styles/tokens.css`, the parts in
`src/components/fh`, their styles in `src/styles/fh-components.css`. The
component sheet at `/design` (development builds) shows every part in Day
and Night side by side and is the living reference. `src/styles/page-system.css`
maps the older `fh-build` and `v3` pages onto the same tokens. Public
quotes, PDFs and image based feature stages keep their task specific
composition.

1. Type. Six steps in three weights (400, 500, 600), all in the body face,
   never a monospace one, the same on a phone and a desktop: title 30 / 600,
   section 20 / 600, body 16 / 400, label 14 / 600, meta 13 / 500 and figure
   20 / 600 with tabular digits. Each step has a token set (`--fh-text-title`
   and its size, line, weight and tracking) and a class (`.fhc-type-title`).
   Button words are 16 / 600, mini buttons the label step.
2. The page header. `PageHeader` draws every title: a 44 px Back with its
   chevron on the gutter, the title under it, an optional status line under
   the title and at most one trailing action (a filled create button or an
   icon button). The five dock roots have no Back; every other screen has
   one. The record's status sits under the title, never in the bar.
3. One left edge. The page gutter is 20 px on a phone and 28 px from 900 px
   wide (`--fh-page-gutter`). PageHeader and Tabs draw it themselves; the
   content column under them uses the same value.
4. Sections. `SectionHead` draws a section's head in the section step with
   one optional action, on a 44 px row, with 24 px above it and 4 px below.
5. Shape and size. One control radius and one card radius (both 12), round
   ends for a chip and a Segmented control, and two heights: 44 for a button
   or a field, 52 for the primary in a bottom bar. Button and Field read the
   tokens; a screen never sets a corner or a control height of its own.
6. A chosen option is drawn two ways only. `Tabs`, an underline bar in the
   label step with a 2 px copper underline, for the views of one list or one
   record (buttons, or links for views that are routes). `Segmented`, one
   pill control with a paper thumb, for two to four modes or sorts. Both take
   the arrow keys and show their choice in forced colours.
7. Status chips. A record's status takes its tone from one table,
   `src/lib/statusTone.ts`: Approved, Paid, Done and On site green; Sent,
   Viewed and Changes requested blue; Overdue and Expired red; Draft,
   Closed, Lost, Rejected and Void plain. A record's kind (Lead, Quote,
   Job, Invoice) is always plain. Every status color travels with a word.
8. Secondary text uses the measured secondary ink token at full opacity.
   Text meets 4.5 to 1 and edges, icons and the chosen state 3 to 1, in Day
   and Night. Controls are 44 px or more, without invisible hit regions.
9. Global search remains in the desktop topbar. The primary page action is
   PageHeader's action, beside the title, or sits beside search. Row
   actions stay inside their row.
10. Settings use six URL views: Business, Documents, Payments, Rates,
    Preferences and Account. A view saves only its own profile fields.
    Switching views retains drafts and marks their navigation entries.
    Rate, logo, location, theme and device notification controls save with
    their own actions. Existing template, rate and location links remain
    valid.
11. Preserve responsive task differences such as the Today feature stage,
    schedule grid and financial table. Match their reading hierarchy and
    controls rather than forcing every task into one card arrangement.

Verification: `tests/e2e/ux2-design.spec.ts` measures each part on the
component sheet and on the screens that use it, and the unit tests beside
the tokens and components hold the scale, the keys and the tone table.
