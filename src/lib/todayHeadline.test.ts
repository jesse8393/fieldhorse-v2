import { describe, expect, it, beforeAll, afterAll } from 'vitest'
import { dayHeadline, isPour, nightHeadline, type HeadlineStop } from './todayHeadline.ts'

// These checks read the local hour, day or week. Pin Central time, where
// Jesse works, so the result is the same on every machine and in CI (UTC).
// Set it as the file loads too, because the fixtures below build local
// dates before any hook runs.
const originalTz = process.env.TZ
process.env.TZ = 'America/Chicago'
beforeAll(() => { process.env.TZ = 'America/Chicago' })
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ
  else process.env.TZ = originalTz
})

// Local times, as the phone reads them.
function at(hours: number, minutes: number) {
  return new Date(2026, 9, 9, hours, minutes).toISOString()
}

function stop(hours: number, minutes: number, title: string | null): HeadlineStop {
  return { startAt: at(hours, minutes), title }
}

describe('dayHeadline', () => {
  it('names the first pour', () => {
    expect(dayHeadline([
      stop(7, 30, 'Pour slab, crew A'),
      stop(11, 30, 'Site visit'),
      stop(14, 30, 'Walkthrough')
    ]).title).toEqual(['Three visits.', 'First pour at 7:30 am.'])
  })

  it('only the first stop decides whether the line says pour', () => {
    expect(dayHeadline([
      stop(9, 0, 'Site visit'),
      stop(13, 0, 'Pour footings')
    ]).title).toEqual(['Two visits.', 'First at 9:00 am.'])
  })

  it('reads the afternoon on a 12 hour clock with its pm', () => {
    expect(dayHeadline([stop(13, 15, 'Measure deck')]).title).toEqual(['One visit.', 'First at 1:15 pm.'])
  })

  it('says clear day when nothing is scheduled', () => {
    expect(dayHeadline([]).title).toEqual(['Clear day.', 'Nothing on the schedule.'])
  })

  it('keeps outstanding tasks visible without inventing a deadline', () => {
    expect(dayHeadline([], new Date(at(8, 0)), { openAnswers: 1 }).title).toEqual(['No visits scheduled.', 'One item needs attention.'])
    expect(dayHeadline([], new Date(at(8, 0)), { openAnswers: 1, shifts: 3 }).title).toEqual(['No visits scheduled.', 'Three shifts to approve.'])
  })

  it('spells counts up to ten and uses numerals after', () => {
    const ten = Array.from({ length: 10 }, (_, i) => stop(7 + i, 0, 'Visit'))
    expect(dayHeadline(ten).title[0]).toBe('Ten visits.')
    const twelve = Array.from({ length: 12 }, (_, i) => stop(6 + i, 0, 'Visit'))
    expect(dayHeadline(twelve).title[0]).toBe('12 visits.')
  })

  it('lets the earliest start decide the second line when stops arrive out of order', () => {
    expect(dayHeadline([
      stop(14, 30, 'Walkthrough'),
      stop(6, 45, 'Pour the garage slab'),
      stop(9, 0, 'Site visit')
    ]).title).toEqual(['Three visits.', 'First pour at 6:45 am.'])
  })

  it('skips stops without a start time when it looks for the first', () => {
    expect(dayHeadline([
      { startAt: '', title: 'Pour later' },
      stop(10, 5, 'Estimate')
    ]).title).toEqual(['Two visits.', 'First at 10:05 am.'])
  })

  it('reads 12:30 after midnight as 12:30 am', () => {
    expect(dayHeadline([stop(0, 30, 'Night pour')]).title).toEqual(['One visit.', 'First pour at 12:30 am.'])
  })
})

// flows-ops-7: at 5 pm the headline still read "Three stops. First pour at
// 7:00 am." It follows the clock: before the first stop as before, then
// what is done and what is next, and once every stop is over, the wrap up.
describe('dayHeadline through the day', () => {
  function timed(startH: number, startM: number, endH: number, endM: number, title: string | null): HeadlineStop {
    return { startAt: at(startH, startM), endAt: at(endH, endM), title }
  }
  const day = [
    timed(7, 0, 9, 0, 'Pour driveway, crew A'),
    timed(12, 30, 14, 0, 'Set forms and rebar'),
    timed(16, 30, 18, 0, 'Walk the lot')
  ]
  const now = (hours: number, minutes = 0) => new Date(2026, 9, 9, hours, minutes)

  it('before the first stop, names the first as before', () => {
    expect(dayHeadline(day, now(6, 30), { openAnswers: 2 }).title).toEqual(['Three visits.', 'First pour at 7:00 am.'])
  })

  it('while the first stop is on, says what is on and since when, instead of naming it as ahead', () => {
    expect(dayHeadline(day, now(8), { openAnswers: 2 }).title).toEqual(['Three visits.', 'Pouring since 7:00 am.'])
  })

  it('between stops, counts what is done and names the next', () => {
    expect(dayHeadline(day, now(10), { openAnswers: 2 }).title).toEqual(['One of three visits done.', 'Next at 12:30 pm.'])
    expect(dayHeadline(day, now(15), { openAnswers: 2 }).title).toEqual(['Two of three visits done.', 'Next at 4:30 pm.'])
  })

  it('at 5 pm with the last stop under way, never says first pour at 7:00 am', () => {
    expect(dayHeadline(day, now(17), { openAnswers: 2 }).title).toEqual(['Two of three visits done.', 'On site since 4:30 pm.'])
  })

  it('once every stop is over, wraps up the day before sunset', () => {
    expect(dayHeadline(day, now(18, 5), { openAnswers: 2 }).title).toEqual(['Three visits done.', 'Two items need attention.'])
    expect(dayHeadline(day, now(18, 5), { openAnswers: 2, shifts: 4, reminders: 1 }).title).toEqual(['Three visits done.', 'Four shifts to approve, one reminder to send.'])
    expect(dayHeadline(day, now(18, 5), { openAnswers: 0 }).title).toEqual(['Three visits done.', 'Nothing waiting on you.'])
  })

  it('names a next pour as a pour', () => {
    const pourLater = [timed(7, 0, 8, 0, 'Site visit'), timed(13, 0, 15, 0, 'Pour footings')]
    expect(dayHeadline(pourLater, now(9)).title).toEqual(['One of two visits done.', 'Next pour at 1:00 pm.'])
  })

  it('treats a stop with no end as over once it starts, and counts a stop with no time as left', () => {
    const loose = [{ startAt: at(7, 0), endAt: null, title: 'Drop off forms' }, { startAt: '', title: 'Pick up rebar' }]
    expect(dayHeadline(loose, now(9)).title).toEqual(['One of two visits done.', 'One visit left.'])
  })

  it('never names a time that has passed, from 5 am to 7 pm', () => {
    for (let minutes = 5 * 60; minutes <= 19 * 60; minutes += 15) {
      const clock = now(Math.floor(minutes / 60), minutes % 60)
      const [, second] = dayHeadline(day, clock, { openAnswers: 1 }).title
      const named = /(?:First|Next)(?: pour)? at (\d+):(\d+) (am|pm)\./.exec(second)
      if (!named) continue
      const hours = (Number(named[1]) % 12) + (named[3] === 'pm' ? 12 : 0)
      expect(new Date(2026, 9, 9, hours, Number(named[2])).getTime(), `${clock.toTimeString()} ${second}`).toBeGreaterThan(clock.getTime())
    }
  })
})

describe('nightHeadline', () => {
  it('counts the stops done and what is left', () => {
    expect(nightHeadline({ stopsToday: 3, openAnswers: 2 }).title).toEqual(['Three visits done.', 'Two items need attention.'])
  })

  it('says quiet day when nothing happened and nothing waits', () => {
    expect(nightHeadline({ stopsToday: 0, openAnswers: 0 }).title).toEqual(['Quiet day.', 'Nothing waiting on you.'])
  })

  it('uses the singular for one', () => {
    expect(nightHeadline({ stopsToday: 1, openAnswers: 1 }).title).toEqual(['One visit done.', 'One item needs attention.'])
  })

  // flows-ops-7: once the day's visits are over, the second line says what
  // is left by name: crew time to approve, invoices and reminders to send.
  it('names the shifts to approve and the invoices and reminders to send', () => {
    expect(nightHeadline({ stopsToday: 3, openAnswers: 2, shifts: 4, reminders: 1 }).title).toEqual(['Three visits done.', 'Four shifts to approve, one reminder to send.'])
    expect(nightHeadline({ stopsToday: 3, openAnswers: 1, shifts: 1 }).title).toEqual(['Three visits done.', 'One shift to approve.'])
    expect(nightHeadline({ stopsToday: 1, openAnswers: 1, invoices: 1 }).title).toEqual(['One visit done.', 'One invoice to send.'])
    expect(nightHeadline({ stopsToday: 2, openAnswers: 3, invoices: 2, reminders: 1 }).title).toEqual(['Two visits done.', 'Two invoices and one reminder to send.'])
  })

  it('counts what it does not name as other items', () => {
    // One row for the four shifts, two other rows.
    expect(nightHeadline({ stopsToday: 3, openAnswers: 3, shifts: 4 }).title).toEqual(['Three visits done.', 'Four shifts to approve and two other items.'])
    // Two named kinds and one more row: the first by name, the rest counted.
    expect(nightHeadline({ stopsToday: 3, openAnswers: 3, shifts: 2, reminders: 1 }).title).toEqual(['Three visits done.', 'Two shifts to approve and two other items.'])
    expect(nightHeadline({ stopsToday: 0, openAnswers: 2 }).title).toEqual(['No visits scheduled.', 'Two items need attention.'])
  })

  it('distinguishes unscheduled work from a quiet day', () => {
    expect(nightHeadline({ stopsToday: 0, openAnswers: 11 }).title).toEqual(['No visits scheduled.', '11 items need attention.'])
  })
})

describe('isPour', () => {
  it('is true for a word that starts with pour, in any case', () => {
    expect(isPour('Pour slab, crew A')).toBe(true)
    expect(isPour('Slab POURING day')).toBe(true)
    expect(isPour('footings (pour)')).toBe(true)
  })

  it('is false for other words, and for nothing', () => {
    expect(isPour('Parking lot repour')).toBe(false)
    expect(isPour('Downpour cleanup')).toBe(false)
    expect(isPour('Site visit')).toBe(false)
    expect(isPour(null)).toBe(false)
    expect(isPour('')).toBe(false)
  })
})
