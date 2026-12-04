// Copy rules for the native app: the same plain wording the web app keeps.
// Sentence case, no dash used as punctuation, no emoji, and no comma splice
// where a dash was once swapped for a comma (ai-copy-9).
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PUNCTUATION_DASH, sourceFiles, visibleStrings } from '../../src/lib/visibleCopyTestUtils.ts'

const MOBILE = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path: string) => readFileSync(join(MOBILE, path), 'utf8')

// Every string a person reads in the app's screens and components. The app
// shows the web app (app/index.tsx); the earlier native screens are kept in
// native-screens/ out of the router, and their copy still follows the rules.
const shown = ['app', 'native-screens', 'components']
  .flatMap((dir) => sourceFiles(join(MOBILE, dir)))
  .flatMap((file) => visibleStrings(file))
  .map((s) => ({ ...s, file: s.file.slice(MOBILE.length + 1), text: s.text.trim() }))

describe('native app copy', () => {
  // ai-copy-2: a drafted customer message must not read as machine written.
  it('asks the drafting model for plain punctuation', () => {
    expect(read('native-screens/compose.tsx')).toMatch(/no em dashes, no en dashes, no hyphens used as dashes/)
  })

  it('reads the screens it is meant to read', () => {
    expect(shown.some((s) => s.file === 'native-screens/settings.tsx')).toBe(true)
    expect(shown.length).toBeGreaterThan(300)
  })

  it('uses no dash as punctuation in what a person reads', () => {
    const hits = shown.filter((s) => PUNCTUATION_DASH.test(s.text)).map((s) => `${s.file}:${s.line} ${JSON.stringify(s.text)}`)
    expect(hits).toEqual([])
  })

  it('uses no emoji in what a person reads', () => {
    const hits = shown.filter((s) => /\p{Extended_Pictographic}/u.test(s.text)).map((s) => `${s.file}:${s.line} ${JSON.stringify(s.text)}`)
    expect(hits).toEqual([])
  })

  // Each pair names a file and a string that must not appear in it.
  const BANNED: [string, string][] = [
    // Title Case menu items, buttons, labels and links.
    ['native-screens/(tabs)/index.tsx', 'Total Pipeline'],
    // The hero card is labelled Pipeline; its caption says what the figure counts.
    ['native-screens/(tabs)/index.tsx', '>Total pipeline<'],
    ['native-screens/(tabs)/index.tsx', 'label="AI Compose"'],
    ['native-screens/(tabs)/more.tsx', 'title="Dispatch AI"'],
    ['native-screens/(tabs)/more.tsx', 'Invoices & Payments'],
    ['native-screens/(tabs)/more.tsx', 'Pour Window'],
    ['native-screens/invoices/[id].tsx', 'Collect Payment'],
    ['native-screens/invoices/index.tsx', 'Mark Paid'],
    ['native-screens/settings.tsx', 'Pour Window'],
    ['native-screens/settings.tsx', 'Privacy Policy'],
    ['native-screens/settings.tsx', 'Terms of Service'],
    ['native-screens/settings.tsx', "'Saved \u2713'"],
    ['native-screens/bid.tsx', '\u2013'],
    ['native-screens/subs/index.tsx', 'Sub Directory'],
    ['native-screens/notes.tsx', 'eyebrow="Field Notes"'],
    // Notes is the word (docs/design/naming.md): no Field notes eyebrow over the Notes title.
    ['native-screens/notes.tsx', 'eyebrow="Field notes"'],
    ['lib/proposalHtml.ts', 'Unit Price'],
    ['lib/proposalHtml.ts', 'Est. Total'],
    // Pitch lines that read as generated.
    ['native-screens/(tabs)/more.tsx', 'Scope to line item bid in seconds'],
    ['native-screens/(tabs)/index.tsx', "Today's revenue opportunity"],
    ['native-screens/notes.tsx', 'Notes, fast.'],
    // Comma splices left where a dash was swapped for a comma.
    ['native-screens/(tabs)/schedule.tsx', 'A clear stretch, nothing'],
    ['native-screens/compose.tsx', 'to mention, dates'],
    ['native-screens/estimates.tsx', "send it, it'll track"],
    ['native-screens/integrations.tsx', '${p.name}, setup pending'],
    ['native-screens/integrations.tsx', 'on the server, your tokens'],
    ['native-screens/invoices/[id].tsx', 'text or email, the customer'],
    ['native-screens/invoices/index.tsx', 'Nothing outstanding, all caught up'],
    ['native-screens/jobs/[id].tsx', 'payment terms, they flow'],
    ['native-screens/jobs/[id].tsx', 'carrier claim, surfaces'],
    ['native-screens/jobs/[id].tsx', 'No clients yet, create'],
    ['native-screens/onboarding.tsx', 'you run, this configures'],
    ['native-screens/onboarding.tsx', 'Optional, powers'],
    ['native-screens/onboarding.tsx', 'unavailable, tap to retry'],
    ['native-screens/quote/[id].tsx', 'text or email, the customer'],
    ['native-screens/subs/index.tsx', "Subs section, they show up"],
  ]
  for (const [file, text] of BANNED) {
    it(`${file} no longer says "${text}"`, () => {
      expect(read(file)).not.toContain(text)
    })
  }
})
