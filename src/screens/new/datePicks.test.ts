import { describe, expect, it } from 'vitest'
import { pickedDay, SOON_DATES } from './datePicks.ts'

// Local times: the tests run in whatever zone the machine has.
const local = (y: number, m: number, d: number, h = 0) => new Date(y, m - 1, d, h)

describe('one tap dates (forms-12)', () => {
  it('offers Today, Tomorrow and Next week', () => {
    expect(SOON_DATES.map((pick) => pick.label)).toEqual(['Today', 'Tomorrow', 'Next week'])
  })
  it('counts calendar days from today', () => {
    const now = local(2026, 12, 31, 15)
    expect(pickedDay(0, now)).toBe('2026-12-31')
    expect(pickedDay(1, now)).toBe('2027-01-01')
    expect(pickedDay(7, now)).toBe('2027-01-07')
  })
})
