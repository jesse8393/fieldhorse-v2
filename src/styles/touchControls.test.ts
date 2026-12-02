// native-feel-12: a long press on the dock, the header, a row or a button
// selected its text or opened the web link callout. Chromium drops
// -webkit-touch-callout, so the rule is read from the stylesheet here;
// tests/e2e/ux-native.spec.ts checks user-select in the running page.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('./fh-components.css', import.meta.url), 'utf8')

/** The rule block that turns off selection and the callout on touch screens. */
function touchBlock(): string {
  const start = css.indexOf('@media (hover: none) and (pointer: coarse)')
  expect(start, 'a touch screen block in fh-components.css').toBeGreaterThan(-1)
  const open = css.indexOf('{', start)
  let depth = 0
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1
    if (css[i] === '}') depth -= 1
    if (depth === 0) return css.slice(start, i + 1)
  }
  return css.slice(start)
}

describe('long press on a control', () => {
  it('turns off the callout and selection on controls', () => {
    const block = touchBlock()
    expect(block).toMatch(/-webkit-touch-callout:\s*none/)
    expect(block).toMatch(/-webkit-user-select:\s*none/)
    expect(block).toMatch(/(^|[^-])user-select:\s*none/)
    for (const control of ['button', "[role='button']", "[role='tab']", 'summary', ".fhs-dock", '.fh-app-header']) {
      expect(block, control).toContain(control)
    }
    // Links inside the app (dock tabs, rows, the wordmark), not a phone
    // number, an address or an email, which keep their callout.
    expect(block).toContain("a[href^='/']")
    expect(block).not.toMatch(/a\[href\^='(tel|mailto|sms|https)/)
  })

  it('keeps a field editable inside a control area', () => {
    expect(touchBlock()).toMatch(/:is\(input, textarea, \[contenteditable[^\]]*\]\)[^{]*\{[^}]*user-select:\s*text/)
  })
})
