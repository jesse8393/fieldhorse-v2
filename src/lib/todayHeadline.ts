// The Today hero sentence (spec 9.2). Built in code from counts, never by
// the model, so it always matches what the screen lists below it.
//
//   day:   "Three visits." / "First pour at 7:30 am."
//   night: "Three visits done." / "Four shifts to approve, one reminder to send."
//
// Given the clock, the day line follows it (flows-ops-7): before the first
// visit as above; then "One of three visits done." / "Next at 12:30 pm.",
// or "On site since 3:30 pm." ("Pouring since" for a pour) while a visit
// is on; and once every visit is over, the wrap up, without waiting for
// sunset, which names what is left: shifts to approve, invoices and
// reminders to send, or else how many items still need attention.
//
// Times are local, on a 12 hour clock, with am or pm the way every other
// screen writes a time (formats-12). Counts are words up to ten and
// numerals after.

import { timeOfDay } from './dates.ts'

export type HeadlineStop = { startAt: string; endAt?: string | null; title: string | null }
export type Headline = { title: [string, string] }

/**
 * What is left at the end of the day, by kind (flows-ops-7). `openAnswers`
 * counts the rows of Needs an answer; the shifts waiting are one of those
 * rows however many shifts there are, and each invoice ready to send and
 * each past due invoice to remind is a row of its own.
 */
export type LeftToDo = {
  openAnswers: number
  /** Shifts waiting for approval. */
  shifts?: number
  /** Finished jobs ready to bill. */
  invoices?: number
  /** Past due invoices to remind. */
  reminders?: number
}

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
 * one it says what is done and what is next, and with what is left it can
 * wrap up the day once every visit is over.
 */
export function dayHeadline(stops: HeadlineStop[], now?: Date, left: Partial<LeftToDo> = {}): Headline {
  if (stops.length === 0) {
    const openAnswers = left.openAnswers ?? 0
    return openAnswers > 0
      ? nightHeadline({ ...left, stopsToday: 0, openAnswers })
      : { title: ['Clear day.', 'Nothing on the schedule.'] }
  }
  const timed = stops
    .map((stop) => {
      const at = Date.parse(stop.startAt)
      const end = stop.endAt ? Date.parse(stop.endAt) : Number.NaN
      // A visit with no end is over once it starts, as the day list reads it.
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
  if (done === stops.length) return nightHeadline({ ...left, openAnswers: left.openAnswers ?? 0, stopsToday: done })
  const count = done > 0 ? `${countWord(done)} of ${numberWord(stops.length)} visits done.` : lead
  // The visit the card under the headline shows: the first one not over yet.
  const current = timed.find((stop) => stop.end > nowMs)
  if (!current) return { title: [count, `${counted(stops.length - done, 'visit', 'visits')} left.`] }
  const pour = isPour(current.title)
  if (current.at > nowMs) return { title: [count, pour ? `Next pour at ${time(current.at)}.` : `Next at ${time(current.at)}.`] }
  return { title: [count, pour ? `Pouring since ${time(current.at)}.` : `On site since ${time(current.at)}.`] }
}

/** "four shifts to approve", "one invoice and two reminders to send". */
function namedLeft({ shifts = 0, invoices = 0, reminders = 0 }: LeftToDo): { text: string; rows: number }[] {
  const named: { text: string; rows: number }[] = []
  if (shifts > 0) named.push({ text: `${numberWord(shifts)} ${shifts === 1 ? 'shift' : 'shifts'} to approve`, rows: 1 })
  const bills = invoices > 0 ? `${numberWord(invoices)} ${invoices === 1 ? 'invoice' : 'invoices'}` : ''
  const nudges = reminders > 0 ? `${numberWord(reminders)} ${reminders === 1 ? 'reminder' : 'reminders'}` : ''
  if (bills || nudges) named.push({ text: `${[bills, nudges].filter(Boolean).join(' and ')} to send`, rows: invoices + reminders })
  return named
}

function sentence(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`
}

/**
 * The wrap up: the visits done, then what is left by name. Up to two kinds
 * are named when that is all there is; otherwise the first is named and the
 * other rows are counted, "Four shifts to approve and two other items."
 */
export function nightHeadline({ stopsToday, ...left }: LeftToDo & { stopsToday: number }): Headline {
  const openAnswers = Math.max(0, left.openAnswers)
  const done = stopsToday > 0
    ? `${counted(stopsToday, 'visit', 'visits')} done.`
    : openAnswers > 0 ? 'No visits scheduled.' : 'Quiet day.'
  const named = namedLeft(left)
  const rest = openAnswers - named.reduce((sum, part) => sum + part.rows, 0)
  let line: string
  if (named.length === 0 || rest < 0) {
    line = openAnswers > 0 ? counted(openAnswers, 'item needs attention.', 'items need attention.') : 'Nothing waiting on you.'
  } else if (rest === 0) {
    line = sentence(named.map((part) => part.text).join(', '))
  } else {
    const more = openAnswers - named[0].rows
    line = sentence(`${named[0].text} and ${numberWord(more)} other ${more === 1 ? 'item' : 'items'}`)
  }
  return { title: [done, line] }
}
