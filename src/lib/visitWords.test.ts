// The owner chose Visit for one booked block of time on the schedule
// (docs/design/naming.md, 2026-12-02). These are the places that say it off
// the screens the end to end scan reads: the tab titles, what Capture
// offers for a booking, the quick guides, the guide film's captions and the
// App Store listing and screenshots.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

// captureIntelligence imports the Claude client, which needs a browser at
// import time. Only the pure layer is read here.
vi.mock('./anthropic.ts', () => ({ claudeMessage: vi.fn(), extractJson: vi.fn() }))

import { normalizeIntent } from './captureIntelligence.ts'
import { pageTitle } from './pageTitle.ts'
import { QUICK_GUIDES } from './quickGuides.ts'

const OLD = /\b(events?|stops?|schedule items?)\b/i
const ROOT = fileURLToPath(new URL('../..', import.meta.url))

// App Store screenshots that showed the old words, by the SHA-256 of the
// file, with what they read. A test cannot read the words in a picture, so
// the ones taken again are known by their bytes: if one comes back, this
// fails.
const OLD_SCREENSHOTS: { file: string; sha256: string; read: string }[] = [
  ...['iphone-6.9', 'iphone-6.5', 'ipad-13'].map((size, i) => ({
    file: `docs/app-store/screenshots/${size}/01-today.png`,
    sha256: ['cc512c6ee3403362bad015ccf994369196dbc3ed8949567051338c70683a9ec5', '0a647657453e62175572696790c9c73c6b4dbd15662f8de70905c651d81f611f', '44f198f1b605b6db1a3963dc065865000f8f3aa1131c471897383bb0848c04a7'][i],
    read: '"Three stops." and "Next stop, 7:00 am"'
  })),
  ...['iphone-6.9', 'iphone-6.5', 'ipad-13'].map((size, i) => ({
    file: `docs/app-store/screenshots/${size}/04-schedule.png`,
    sha256: ['bf63df428e40ee82d8504bde7a2acd98d50d51b32a026cfbf9f15673a5a8eb0a', '477f443d8264113892ac41235c9996a679214ceeeff44f81d4b1320d7ee83120', 'c886f6b27574fd3c1d3d26d9e546e860361296678c3078f9b95d8763248fe872'][i],
    read: '"New event" and "Edit event"'
  }))
]

function filesIn(dir: string, ext: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir)).filter((name) => name.endsWith(ext)).map((name) => path.join(dir, name))
}

describe('Visit, off the screens', () => {
  it('names the visit screens in the tab title', () => {
    expect(pageTitle('/schedule/new')).toBe('Add visit · Fieldhorse')
    expect(pageTitle('/schedule/s-1/edit')).toBe('Edit visit · Fieldhorse')
  })

  it('offers to schedule a visit when Capture hears a booking', () => {
    const intent = normalizeIntent({ kind: 'schedule', start_at: '2026-10-08T07:30', confidence: 0.9 }, [])
    expect(intent?.summary).toBe('Schedule a visit')
  })

  it('says visit in every quick guide', () => {
    for (const guide of QUICK_GUIDES) {
      for (const text of [guide.title, guide.description, guide.action, ...guide.steps.flatMap((s) => [s.title, s.detail])]) {
        expect(text, guide.id).not.toMatch(OLD)
      }
    }
  })

  it('says visit in the guide films\' captions', () => {
    const captions = filesIn('public/media', '.vtt')
    expect(captions.length).toBeGreaterThan(0)
    for (const file of captions) expect(fs.readFileSync(path.join(ROOT, file), 'utf8'), file).not.toMatch(OLD)
  })

  it('says visit in the App Store listing kit', () => {
    const kit = filesIn('docs/app-store', '.md')
    expect(kit).toContain('docs/app-store/listing.md')
    for (const file of kit) expect(fs.readFileSync(path.join(ROOT, file), 'utf8'), file).not.toMatch(OLD)
  })

  it('shows visit in the App Store screenshots', () => {
    const old = OLD_SCREENSHOTS
      .filter(({ file, sha256 }) => createHash('sha256').update(fs.readFileSync(path.join(ROOT, file))).digest('hex') === sha256)
      .map(({ file, read }) => `${file} still shows ${read}`)
    expect(old).toEqual([])
  })
})
