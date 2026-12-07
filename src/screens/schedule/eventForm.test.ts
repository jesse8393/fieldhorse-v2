import { describe, expect, it } from 'vitest'
import { ALL_DAY, allDayLine, endsLine, endsOnAnotherDay, isAllDay, lengthLabel, minutesBetween, newVisitStart, quickDate, timeAfter, visitLinkOptions } from './eventForm.ts'

// Local times: the tests run in whatever zone the machine has, so every
// instant here is built from local parts.
const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min)

describe('newVisitStart (flows-sales-11)', () => {
  it('starts a picked later day at 8:00', () => {
    expect(newVisitStart('2026-12-03', null, local(2026, 12, 1, 14, 10))).toEqual({ date: '2026-12-03', time: '08:00' })
  })
  it('starts today at the next whole hour before noon', () => {
    expect(newVisitStart(null, null, local(2026, 12, 1, 9, 10))).toEqual({ date: '2026-12-01', time: '10:00' })
    expect(newVisitStart(null, null, local(2026, 12, 1, 6, 30))).toEqual({ date: '2026-12-01', time: '08:00' })
  })
  it('after noon, with no day picked, starts a sales call tomorrow morning', () => {
    expect(newVisitStart(null, null, local(2026, 12, 1, 14, 10), { salesCall: true })).toEqual({ date: '2026-12-02', time: '08:00' })
    expect(newVisitStart(null, null, local(2026, 12, 31, 12, 0), { salesCall: true })).toEqual({ date: '2027-01-01', time: '08:00' })
  })
  it('after noon, with no day picked, starts any other visit today at the next hour', () => {
    expect(newVisitStart(null, null, local(2026, 12, 1, 14, 10))).toEqual({ date: '2026-12-01', time: '15:00' })
    expect(newVisitStart(null, null, local(2026, 12, 1, 23, 10))).toEqual({ date: '2026-12-02', time: '08:00' })
  })
  it('a day picked on the Schedule wins over the sales call rule', () => {
    expect(newVisitStart('2026-12-01', null, local(2026, 12, 1, 14, 10), { salesCall: true })).toEqual({ date: '2026-12-01', time: '15:00' })
  })
  it('keeps today when today was picked on the Schedule, at the next hour', () => {
    expect(newVisitStart('2026-12-01', null, local(2026, 12, 1, 14, 10))).toEqual({ date: '2026-12-01', time: '15:00' })
    expect(newVisitStart('2026-12-01', null, local(2026, 12, 1, 23, 10))).toEqual({ date: '2026-12-02', time: '08:00' })
  })
  it('never starts on a past day picked on the Schedule', () => {
    expect(newVisitStart('2026-11-20', null, local(2026, 12, 1, 9, 10))).toEqual({ date: '2026-12-01', time: '10:00' })
  })
  it('takes a day and an hour clicked on the board as they are, past ones too (craft-wide-11)', () => {
    expect(newVisitStart('2026-12-05', '14:00', local(2026, 12, 1, 9, 10))).toEqual({ date: '2026-12-05', time: '14:00' })
    expect(newVisitStart('2026-11-29', '07:00', local(2026, 12, 1, 9, 10))).toEqual({ date: '2026-11-29', time: '07:00' })
    expect(newVisitStart('2026-12-05', '25:00', local(2026, 12, 1, 9, 10))).toEqual({ date: '2026-12-05', time: '08:00' })
  })
})

describe('quick dates (forms-12)', () => {
  it('counts calendar days from today', () => {
    const now = local(2026, 12, 31, 15)
    expect(quickDate(0, now)).toBe('2026-12-31')
    expect(quickDate(1, now)).toBe('2027-01-01')
    expect(quickDate(7, now)).toBe('2027-01-07')
  })
})

describe('length (forms-12, flows-ops-20)', () => {
  it('names the lengths there is a choice for, and nothing else', () => {
    expect(lengthLabel(30)).toBe('30 min')
    expect(lengthLabel(60)).toBe('1 hr')
    expect(lengthLabel(240)).toBe('Half day')
    expect(lengthLabel(270)).toBeNull()
  })
  // forms-x1: All day was eight hours from whatever time was set, so a
  // 3 pm visit marked All day ran to 11 pm.
  it('All day is the working day from its start, not eight hours from the time set', () => {
    expect(ALL_DAY).toEqual({ label: 'All day', start: '07:00', minutes: 480 })
    expect(isAllDay('07:00', 480)).toBe(true)
    expect(isAllDay('15:00', 480)).toBe(false)
    expect(isAllDay('07:00', 240)).toBe(false)
    // Eight hours from any other start is no chip's length: it shows under Other.
    expect(lengthLabel(480)).toBeNull()
  })
  it('says the working day in words under the length', () => {
    expect(allDayLine()).toBe('Starts 7:00 am, ends 3:00 pm')
  })
  it('turns an end time into minutes, past midnight when the end comes first', () => {
    expect(minutesBetween('08:00', '11:30')).toBe(210)
    expect(minutesBetween('22:00', '02:00')).toBe(240)
    expect(minutesBetween('08:00', '08:00')).toBeNull()
    expect(minutesBetween('08:00', '')).toBeNull()
  })
  it('writes the end time a length after a start', () => {
    expect(timeAfter('08:00', 90)).toBe('09:30')
    expect(timeAfter('22:00', 240)).toBe('02:00')
  })
  it('says when a visit ends, with the day only when it is another day', () => {
    expect(endsLine(local(2026, 12, 2, 8).toISOString(), local(2026, 12, 2, 12).toISOString())).toBe('Ends 12:00 pm')
    expect(endsLine(local(2026, 12, 2, 22).toISOString(), local(2026, 12, 3, 2).toISOString())).toMatch(/^Ends Dec 3, 2:00 am$/)
    expect(endsLine('', '')).toBe('')
  })
  it('knows when a visit ends on another day than it starts', () => {
    expect(endsOnAnotherDay(local(2026, 12, 2, 8).toISOString(), local(2026, 12, 2, 12).toISOString())).toBe(false)
    expect(endsOnAnotherDay(local(2026, 12, 2, 22).toISOString(), local(2026, 12, 3, 1).toISOString())).toBe(true)
    expect(endsOnAnotherDay('', '')).toBe(false)
  })
})

describe('visitLinkOptions (nav-copy-23)', () => {
  const uuid = (head: string) => `${head}-1111-4222-8333-444455556666`
  const job = (id: string, address: string | null, created_at = '2026-11-01T12:00:00Z') => ({
    id, name: 'Marisol Avery', job_title: 'Driveway tear out and repour', address, fh_clients: null, created_at
  })
  it('names a record by its customer, what it is and its address, never a piece of its id', () => {
    const options = visitLinkOptions({
      jobs: [job(uuid('9a41c2e7'), '1408 Willow Bend Dr')],
      leads: [{ id: uuid('426464a7'), title: null, job_type: null, created_at: '2026-11-30T12:00:00Z', fh_clients: { name: 'Dana Whitfield', address: null } }],
      quotes: [{ id: uuid('3f2a91bc'), title: 'Patio', created_at: '2026-11-30T12:00:00Z', fh_clients: { name: 'Harold Wickham', address: '88 Mill Creek Ln' } }]
    })
    expect(options).toEqual([
      { value: `job:${uuid('9a41c2e7')}`, label: 'Marisol Avery', description: 'Driveway tear out and repour · 1408 Willow Bend Dr', group: 'Jobs' },
      { value: `lead:${uuid('426464a7')}`, label: 'Dana Whitfield', description: '', group: 'Leads' },
      { value: `quote:${uuid('3f2a91bc')}`, label: 'Harold Wickham', description: 'Patio · 88 Mill Creek Ln', group: 'Quotes' }
    ])
    for (const option of options) expect(`${option.label} ${option.description}`).not.toMatch(/[0-9a-f]{8}/)
  })
  it('tells two records that read the same apart by the day they were added', () => {
    const options = visitLinkOptions({ jobs: [job('a', null, local(2026, 11, 3, 12).toISOString()), job('b', null, local(2026, 11, 20, 12).toISOString())], leads: [], quotes: [] })
    expect(options[0].description).not.toBe(options[1].description)
    expect(options[0].description).toMatch(/^Driveway tear out and repour · Added Nov 3$/)
    expect(options[1].description).toMatch(/^Driveway tear out and repour · Added Nov 20$/)
  })
})
