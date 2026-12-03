// The Today hero sentence (spec 9.2). Built in code from counts, never by
// the model, so it always matches what the screen lists below it.
//
//   day:   "Three visits." / "First pour at 7:30 am."
//   night: "Three visits done." / "Two things before tomorrow."
//
// Given the clock, the day line follows it (flows-ops-7): before the first
// stop as above; then "One of three visits done." / "Next at 12:30 pm.", or
// "On site since 3:30 pm." ("Pouring since" for a pour) while a stop is
// on; and once every stop is over, the night wrap up, without waiting for
// sunset.
//
// Times are local, on a 12 hour clock, with am or pm the way every other
// screen writes a time (formats-12). Counts are words up to ten and
// numerals after.

import { timeOfDay } from './dates.ts'

export type HeadlineStop = { startAt: string; endAt?: string | null; title: string | null }
export type Headline = { title: [string, string] }

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']

/** "Three", "Ten", "12": the start of a sentence. */
function countWord(n: number): string {
  const word = Number.isInteger(n) && n >= 0 && n <= 10 ? WORDS[n] : String(n)
  return word.charAt(0).toUpperCase() + word.slice(1)
}

/** "three", "ten", "12": inside a sentence. */
function numberWord(n: number): string {
  return Number.isInteger(n) && n >= 0 && n <= 10 ? WORDS[n] : String(n)
}

function counted(n: number, one: string, many: string): string {
  return `${countWord(n)} ${n === 1 ? one : many}`
}

/** "7:30", "1:15", "12:30": local time, 12 hour clock, no am or pm. */
export function clockTime(date: Date): string {
  const hours = date.getHours() % 12 || 12
  return `${hours}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** True when the title has a word that starts with "pour", in any case. */
export function isPour(title: string | null): boolean {
  return title != null && /(^|[^a-z0-9])pour/i.test(title)
}

/**
 * The day's sentence. Without a clock it reads the day from its start; with
 * one it says what is done and what is next, and with `openAnswers` it can
 * wrap up the day once every stop is over.
 */
export function dayHeadline(stops: HeadlineStop[], now?: Date, { openAnswers = 0 }: { openAnswers?: number } = {}): Headline {
  if (stops.length === 0) return { title: ['Clear day.', 'Nothing on the schedule.'] }
  const timed = stops
    .map((stop) => {
      const at = Date.parse(stop.startAt)
      const end = stop.endAt ? Date.parse(stop.endAt) : Number.NaN
      // A stop with no end is over once it starts, as the day list reads it.
      return { at, end: Number.isNaN(end) ? at : end, title: stop.title }
    })
    .filter((stop) => !Number.isNaN(stop.at))
    .sort((a, b) => a.at - b.at)
  const first = timed[0]
  const lead = `${counted(stops.length, 'visit', 'visits')}.`
  if (!first) return { title: [lead, 'No start times yet.'] }
  // Always with am or pm, the way every other screen writes a time (formats-12).
  const time = (ms: number) => timeOfDay(new Date(ms))
  const nowMs = now?.getTime()
  if (nowMs === undefined || Number.isNaN(nowMs) || nowMs < first.at) {
    return { title: [lead, isPour(first.title) ? `First pour at ${time(first.at)}.` : `First at ${time(first.at)}.`] }
  }

  const done = timed.filter((stop) => stop.end <= nowMs).length
  if (done === stops.length) return nightHeadline({ stopsToday: done, openAnswers })
  const count = done > 0 ? `${countWord(done)} of ${numberWord(stops.length)} visits done.` : lead
  // The stop the next stop card shows: the first one not over yet.
  const current = timed.find((stop) => stop.end > nowMs)
  if (!current) return { title: [count, `${counted(stops.length - done, 'visit', 'visits')} left.`] }
  const pour = isPour(current.title)
  if (current.at > nowMs) return { title: [count, pour ? `Next pour at ${time(current.at)}.` : `Next at ${time(current.at)}.`] }
  return { title: [count, pour ? `Pouring since ${time(current.at)}.` : `On site since ${time(current.at)}.`] }
}

export function nightHeadline({ stopsToday, openAnswers }: { stopsToday: number; openAnswers: number }): Headline {
  const done = stopsToday > 0 ? `${counted(stopsToday, 'visit', 'visits')} done.` : 'Quiet day.'
  const left = openAnswers > 0 ? `${counted(openAnswers, 'thing', 'things')} before tomorrow.` : 'Nothing waiting on you.'
  return { title: [done, left] }
}
