// The owner chose Visit for one booked block of time on the schedule
// (docs/design/naming.md, 2026-12-02). These are the places that say it off
// the screens the end to end scan reads: the tab titles, what Capture
// offers for a booking, the quick guides, the guide film's captions and the
// App Store listing.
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
})
