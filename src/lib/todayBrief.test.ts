import { describe, expect, it } from 'vitest'
import type { HomeNextAction, HomeTodayOnSite, HomeWaitingQuote } from './homeDashboard.ts'
import { todayBrief, type BriefInput } from './todayBrief.ts'

const now = new Date('2026-05-05T08:30:00')
const visit: HomeTodayOnSite = {
  id: 'visit', contactId: 'job', clientName: 'Kim', title: 'Roof', stage: 'job',
  startAt: '2026-05-05T08:15:00', endAt: '2026-05-05T10:00:00', jobTitle: null, address: null
}
const tomorrow = { ...visit, id: 'next', startAt: '2026-05-06T07:30:00', endAt: null }
const quote: HomeWaitingQuote = {
  id: 'deck', clientName: 'Dana', title: 'Deck', sentAt: '2026-05-01T08:30:00', viewed: true, amount: 1345
}
const view: BriefInput['view'] = { day: [visit], tomorrow: [], waiting: [], seeAll: [] }
const input = { now, view, services: ['Roofing'] }
const hours = ['2026-05-05T07:00', '2026-05-05T08:00', '2026-05-05T09:00', '2026-05-05T10:00']
const hourly = {
  time: hours, wind_speed_10m: [40, 18, 27, 50], precipitation: [0, 0, 0, 0],
  temperature_2m: [65, 65, 65, 65]
}

describe('Today planning prompts', () => {
  it('checks the remaining visit hours, prioritizes a stop over a caution, and opens that visit', () => {
    expect(todayBrief({ ...input, forecast: { hourly } })).toEqual([{
      kind: 'weather', title: 'Weather check for Kim', path: '/schedule/visit/edit',
      detail: 'Today at 9:00 am · roofing · wind 27 mph'
    }])
  })

  it('ignores past slots, the exclusive end hour, missing inputs and unconfigured trades', () => {
    const mild = { ...hourly, wind_speed_10m: [38, 8, 6, 44] }
    for (const forecast of [null, {}, { hourly: mild }, { hourly: { ...hourly, precipitation: [] } }]) {
      expect(todayBrief({ ...input, forecast })).toEqual([])
    }
    expect(todayBrief({ ...input, services: ['Tile'], forecast: { hourly } })).toEqual([])
    expect(todayBrief({ ...input, now: new Date('2026-05-05T10:00:00'), forecast: { hourly } })).toEqual([])
  })

  it('matches pinned forecast hours when a device uses a different time zone', () => {
    const time = hours.map(slot => new Date(slot).toISOString().slice(0, 16))
    const forecast = { timezone: 'UTC', hourly: { ...hourly, time } }
    expect(todayBrief({ ...input, forecast })[0].detail).toContain('9:00 am')
  })

  it('checks a visit with no duration only at its start, ahead of a generic crew reminder', () => {
    const next = { ...input, view: { ...view, tomorrow: [tomorrow] }, teamSize: 3 }
    const nextForecast = (time: string) => ({ hourly: { ...hourly, time: [time] } })
    expect(todayBrief({ ...next, forecast: nextForecast('2026-05-06T07:00') })[0]).toMatchObject({
      kind: 'weather', path: '/schedule/next/edit', detail: 'Tomorrow at 7:30 am · roofing · wind 40 mph'
    })
    expect(todayBrief({ ...next, forecast: nextForecast('2026-05-06T08:00') })[0]).toMatchObject({
      kind: 'prep', title: 'Confirm crew and materials', path: '/schedule/next/edit'
    })
    expect(todayBrief({ ...next, teamSize: 1 })[0].title).not.toMatch(/crew/i)
  })

  it('skips leads, standalone stops and visits without real job links', () => {
    const standalone = { ...tomorrow, contactId: null }
    expect(todayBrief({ ...input, view: { ...view, tomorrow: [standalone, { ...tomorrow, stage: 'lead' }] } })).toEqual([])
  })

  it('picks one older opened quote without changing existing order, with two prompts at most', () => {
    const quotes = [{ ...quote, id: 'newer', sentAt: '2026-05-02T08:30:00' }, quote]
    const prompts = todayBrief({ ...input, forecast: { hourly }, quotes, view: { ...view, tomorrow: [tomorrow] } })
    expect(prompts.map(p => p.kind)).toEqual(['weather', 'quote'])
    expect(prompts[1]).toMatchObject({ path: '/quotes/deck', title: 'Check in with Dana' })
    expect(quotes[0].id).toBe('newer')
  })

  it('counts local days, not elapsed hours, and drops incomplete quote links', () => {
    const at = new Date(2026, 2, 9, 6)
    const lateFriday = new Date(2026, 2, 6, 22).toISOString()
    const eligible = { ...quote, sentAt: lateFriday }
    expect(todayBrief({ ...input, now: at, quotes: [eligible] })[0].detail).toContain('Sent 3 days ago')
    expect(todayBrief({ ...input, now: at, quotes: [{ ...eligible, id: '' }] })).toEqual([])
    expect(todayBrief({ ...input, now: at, quotes: [{ ...eligible, sentAt: '2026-03-02' }] })).toEqual([])
  })

  it('excludes unviewed, recent, week old, broken and previously surfaced quotes', () => {
    const quotes = [{ ...quote, viewed: false }, ...[null, 'broken', '2026-05-03T08:31:00', '2026-04-28T08:30:00'].map(sentAt => ({ ...quote, sentAt }))]
    expect(todayBrief({ ...input, quotes })).toEqual([])
    const action = { recordId: quote.id, recordKind: 'quote' } as HomeNextAction
    for (const existing of [{ waiting: [quote] }, { seeAll: [action] }, { tomorrow: [{ ...tomorrow, contactId: null, quoteId: quote.id }] }]) {
      expect(todayBrief({ ...input, quotes: [quote], view: { ...view, ...existing } })).toEqual([])
    }
  })
})
