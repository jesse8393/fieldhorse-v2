# How Fieldhorse looks

The short version. `design/page-patterns.md` has the full kit, `src/styles/tokens.css` has the values, and `/design` under `npm run dev` shows every part by day and by night. Where an older document shows plaster, brushed gold or Barlow, these win.

## The feel

Calm, sturdy and expensive. White, charcoal and copper, Manrope throughout, quiet edges, real photos. Nothing that looks like a template.

## Rules that settle most questions

* **One filled copper button per screen, besides Capture.** It is the next thing to do. Everything else is outlined or plain. Copper also marks the chosen tab, and nothing decorative.
* **Use the kit.** Build from `src/components/fh`. Never set a color, corner, height or type size in a screen. `npm run audit:design` fails if you do.
* **Six type steps, three weights, one family.** Never a monospace face. Money uses lined up digits and shows cents.
* **Color never speaks alone.** Every status color comes with its word. Red is for late money and failed safety.
* **Phone first.** 44 px targets, 52 px for the main button in a bottom bar, 20 px page edge, inputs at 16 px so iPhones do not zoom. Then make the desktop earn its space with tables and side by side work.
* **Day and Night both ship.** Text at 4.5 to 1, edges and icons at 3 to 1, in both.
* **Draw every state.** Empty, loading, failed, offline, no permission, and far too much text.

## Words on the screen

Sentence case. No dash used as punctuation, no exclamation marks, no emoji. Ranges use "to". Say quote, customer, visit, notes and shift (`design/naming.md`). Never write "general contractor", say construction company.
