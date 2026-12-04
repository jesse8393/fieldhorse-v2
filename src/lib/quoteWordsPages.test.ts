// Text about the app that is not on a screen says Quote too (owner call 2,
// 2026-12-02; docs/design/naming.md): the description a link preview and a
// search result show (index.html), and the App Store kit. The kit's search
// keywords keep estimate on purpose: they are what a contractor types into
// the App Store search, are never shown, and name nothing in the app.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const OLD_WORD = /\b(estimates?|proposals?|bids?)\b/i

describe('the words about the app', () => {
  it('index.html describes sending quotes', () => {
    const descriptions = [...read('index.html').matchAll(/<meta (?:name|property)="(?:description|og:description|twitter:description)" content="([^"]+)"/g)].map((m) => m[1])
    expect(descriptions).toHaveLength(3)
    for (const text of descriptions) {
      expect(text).toContain('send quotes')
      expect(text).not.toMatch(OLD_WORD)
    }
  })

  it('the App Store kit says quote, outside the search keywords', () => {
    for (const path of ['docs/app-store/listing.md', 'docs/app-store/privacy-labels.md', 'docs/app-store/review-notes.md', 'docs/app-store/submit-steps.md']) {
      const lines = read(path).split('\n').filter((line) => !/^contractor,concrete,/.test(line))
      expect(lines.filter((line) => OLD_WORD.test(line)), path).toEqual([])
    }
  })
})
