import { describe, expect, it } from 'vitest'
import { visitsOnDay, visitStatus, overnightLabel, visitInRange, knownRangeRows, type RangeRead } from './scheduleRange.ts'

// A week in Central time: Sunday Nov 29 to Saturday Dec 5, 2026.
const WEEK = { start: '2026-11-29T06:00:00.000Z', end: '2026-12-06T06:00:00.000Z' }
const TUE = { start: '2026-12-01T06:00:00.000Z', end: '2026-12-02T06:00:00.000Z' }
const THU = { start: '2026-12-03T06:00:00.000Z', end: '2026-12-04T06:00:00.000Z' }

const row = (id: string, start_at: string, end_at: string | null = null) => ({ id, start_at, end_at })
const pour = row('pour', '2026-12-01T13:00:00.000Z', '2026-12-01T17:30:00.000Z')
const cut = row('cut', '2026-12-03T14:00:00.000Z', '2026-12-03T16:00:00.000Z')
// Starts Wednesday night and runs into Thursday morning.
const overnight = row('overnight', '2026-12-03T03:00:00.000Z', '2026-12-03T09:00:00.000Z')

describe('visitInRange', () => {
  it('takes a visit that starts in the range', () => {
    expect(visitInRange(pour, TUE.start, TUE.end)).toBe(true)
    expect(visitInRange(cut, THU.start, THU.end)).toBe(true)
  })

  it('leaves out a visit of another day', () => {
    expect(visitInRange(pour, THU.start, THU.end)).toBe(false)
    expect(visitInRange(cut, TUE.start, TUE.end)).toBe(false)
  })

  it('takes a visit that started before the range and is still running into it, as the database read does', () => {
    expect(visitInRange(overnight, THU.start, THU.end)).toBe(true)
    // One that ended exactly at midnight is not on the next day.
    expect(visitInRange(row('late', '2026-12-03T03:00:00.000Z', THU.start), THU.start, THU.end)).toBe(false)
    // No end time: only its start counts.
    expect(visitInRange(row('open', '2026-12-03T03:00:00.000Z'), THU.start, THU.end)).toBe(false)
  })

  it('leaves out a visit that starts exactly when the range ends, and one with no start', () => {
    expect(visitInRange(row('next', THU.end, null), THU.start, THU.end)).toBe(false)
    expect(visitInRange({ start_at: null, end_at: null }, THU.start, THU.end)).toBe(false)
  })
})

describe('knownRangeRows', () => {
  const week: RangeRead<typeof pour> = { ...WEEK, rows: [pour, overnight, cut], readAt: 10 }

  it('gives a day its visits from a read of the week around it', () => {
    expect(knownRangeRows([week], THU.start, THU.end)).toEqual([overnight, cut])
    expect(knownRangeRows([week], TUE.start, TUE.end)).toEqual([pour])
  })

  it('knows a day inside a read week is empty', () => {
    const wed = { start: '2026-12-02T06:00:00.000Z', end: '2026-12-03T06:00:00.000Z' }
    expect(knownRangeRows([{ ...week, rows: [pour, cut] }], wed.start, wed.end)).toEqual([])
  })

  it('knows nothing from a read of another day, or of a range that only overlaps', () => {
    const tuesday: RangeRead<typeof pour> = { ...TUE, rows: [pour], readAt: 10 }
    expect(knownRangeRows([tuesday], THU.start, THU.end)).toBeUndefined()
    // A day does not know the week it sits in.
    expect(knownRangeRows([tuesday], WEEK.start, WEEK.end)).toBeUndefined()
    const nextWeek = { start: WEEK.end, end: '2026-12-13T06:00:00.000Z' }
    expect(knownRangeRows([week], '2026-12-05T06:00:00.000Z', nextWeek.end)).toBeUndefined()
    expect(knownRangeRows([], THU.start, THU.end)).toBeUndefined()
  })

  it('uses the latest of several reads that cover the range', () => {
    const older: RangeRead<typeof pour> = { ...WEEK, rows: [cut], readAt: 5 }
    const month: RangeRead<typeof pour> = { start: '2026-11-29T06:00:00.000Z', end: '2027-01-10T06:00:00.000Z', rows: [overnight, cut, row('moved', '2026-12-03T20:00:00.000Z')], readAt: 20 }
    expect(knownRangeRows([older, month, week], THU.start, THU.end)?.map((r) => r.id)).toEqual(['overnight', 'cut', 'moved'])
  })
})

describe('local dispatch days', () => {
  it('lists overnight jobs on both days without counting ones that end at midnight', () => {
    const before = new Date(2026, 11, 2)
    const after = new Date(2026, 11, 3)
    const late = row('late', new Date(2026, 11, 2, 23).toISOString(), new Date(2026, 11, 3, 2).toISOString())
    const ends = { ...late, end_at: after.toISOString() }
    expect(visitsOnDay([late, ends], before)).toHaveLength(2)
    expect(visitsOnDay([late, ends], after)).toEqual([late])
    expect(overnightLabel(late, before)).toMatch(/^Ends /)
    expect(overnightLabel(late, after)).toMatch(/^Started /)
    expect(visitStatus(late, after)).toBe('In Progress')
    expect(visitStatus(ends, after)).toBe('Done')
    expect(visitStatus({ ...late, end_at: null }, after)).toBe('Done')
  })
})
