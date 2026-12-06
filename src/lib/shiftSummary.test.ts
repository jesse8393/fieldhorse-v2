// flows-ops-r3 and nav-copy-r3: Today said 4 shifts and 23 h 37 min while
// the four shifts came to 36:22, and Timesheets said punches and 23:37 while
// one person's group under it read 20:35. One summary now feeds Today's row,
// the Timesheets line and each person's group.
import { describe, expect, it } from 'vitest'
import { shiftCount, shiftTotalsLine, summarizeShifts, workedTime } from './shiftSummary.ts'

// The rescore's four shifts: 7:45, 7:50, 12:45 (flagged) and 8:02.
const FOUR = [
  { minutes: 465, cost: 217, flagged: false, invalid: false },
  { minutes: 470, cost: 219, flagged: false, invalid: false },
  { minutes: 765, cost: 357, flagged: true, invalid: false },
  { minutes: 482, cost: 225, flagged: false, invalid: false },
]

describe('summarizeShifts', () => {
  it('counts every shift waiting and adds all their hours and cost, flagged ones included', () => {
    expect(summarizeShifts(FOUR)).toEqual({ count: 4, minutes: 2182, cost: 1018, flagged: 1, invalid: 0 })
  })

  it('counts a zero length shift apart from a flagged one', () => {
    expect(summarizeShifts([{ minutes: 0, invalid: true }, { minutes: 60, flagged: true, invalid: false }]))
      .toMatchObject({ count: 2, minutes: 60, flagged: 1, invalid: 1 })
  })

  it('has no cost when the reader may not see pay', () => {
    expect(summarizeShifts([{ minutes: 480, cost: null }]).cost).toBeNull()
    expect(summarizeShifts([])).toEqual({ count: 0, minutes: 0, cost: null, flagged: 0, invalid: 0 })
  })

  it('agrees with the groups it is made of', () => {
    const whole = summarizeShifts(FOUR)
    const parts = [summarizeShifts(FOUR.slice(0, 2)), summarizeShifts(FOUR.slice(2))]
    expect(parts.reduce((sum, p) => sum + p.minutes, 0)).toBe(whole.minutes)
    expect(parts.reduce((sum, p) => sum + (p.cost ?? 0), 0)).toBe(whole.cost)
  })
})

describe('the words', () => {
  it('says shift, one or many', () => {
    expect(shiftCount(1)).toBe('1 shift')
    expect(shiftCount(4)).toBe('4 shifts')
  })

  it('writes worked time as hours and minutes, as the rows and the crew clock do', () => {
    expect(workedTime(2182)).toBe('36:22')
    expect(workedTime(45)).toBe('0:45')
    expect(workedTime(1020)).toBe('17:00')
    expect(workedTime(-5)).toBe('0:00')
  })

  it('says the total, the cost and what is held, in one line', () => {
    expect(shiftTotalsLine(summarizeShifts(FOUR))).toBe('36:22 total · $1,018 · 1 flagged')
    expect(shiftTotalsLine(summarizeShifts(FOUR), { cost: false })).toBe('36:22 total · 1 flagged')
    expect(shiftTotalsLine(summarizeShifts([{ minutes: 480, cost: null }, { minutes: 0, invalid: true }])))
      .toBe('8:00 total · 1 with no worked time')
  })
})
