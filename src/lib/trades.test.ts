import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TRADES } from './trades.ts'

// Settings saves only the trades it knows, so a trade picked in
// onboarding that Settings does not list would be dropped on the next
// save there. Settings keeps its own list; this holds the two together.
describe('the trade list', () => {
  it('starts with the general choices and ends with Other', () => {
    expect(TRADES.slice(0, 3)).toEqual(['General contracting', 'Remodeling', 'Handyman'])
    expect(TRADES[TRADES.length - 1]).toBe('Other')
  })

  it('is known to Settings, every trade of it', () => {
    const source = fs.readFileSync(new URL('../screens/Settings.tsx', import.meta.url), 'utf8')
    const line = /const SERVICES = \[([^\]]*)\]/.exec(source)
    expect(line, 'Settings lists its trades in SERVICES').not.toBeNull()
    const known = [...line![1].matchAll(/'([^']+)'/g)].map((m) => m[1])
    expect(known).toEqual([...TRADES])
  })
})
