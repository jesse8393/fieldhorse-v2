// src/lib/scheduleRange.ts
//
// Which visits belong to a range of the Schedule (a day, a week or a month
// grid), worked out on the device. The Schedule may only ever list visits
// of the range on screen, so a day never shows rows that were read for
// another day while its own read is out.

import { todayYmd } from './dates.ts'

export type RangeRow = { start_at: string | null; end_at?: string | null }

/**
 * True when a visit shows in the range from `startIso` up to, not
 * including, `endIso`: it starts in the range, or it started before the
 * range and is still running into it. The same rule inScheduleRange
 * (lib/queries.ts) asks the database for.
 */
export function visitInRange(row: RangeRow, startIso: string, endIso: string): boolean {
  const start = Date.parse(row.start_at ?? '')
  const from = Date.parse(startIso)
  const to = Date.parse(endIso)
  if (!Number.isFinite(start) || !Number.isFinite(from) || !Number.isFinite(to)) return false
  if (start >= to) return false
  if (start >= from) return true
  const end = Date.parse(row.end_at ?? '')
  return Number.isFinite(end) && end > from
}

// The agenda, date grid and crew clock all use the same half open
// interval. An overnight visit belongs to each day it touches, once.
export function visitsOnDay<T extends RangeRow>(events: T[], day: Date) {
  const from = new Date(day.getFullYear(), day.getMonth(), day.getDate()).toISOString()
  const until = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).toISOString()
  return events.filter(row => visitInRange(row, from, until))
}

export function overnightLabel(row: RangeRow, day: Date): string {
  const start = new Date(row.start_at ?? '')
  const end = new Date(row.end_at ?? '')
  if (!(start < end) || todayYmd(start) === todayYmd(end)) return ''
  const startsHere = todayYmd(start) === todayYmd(day)
  const date = startsHere ? end : start
  return (startsHere ? 'Ends ' : 'Started ') + date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function visitStatus(row: RangeRow & { contact_id?: string | null }, now: Date) {
  const start = Date.parse(row.start_at ?? '')
  const end = Date.parse(row.end_at ?? '')
  if (!Number.isFinite(start)) return 'Scheduled'
  if (start > now.getTime()) return todayYmd(new Date(start)) === todayYmd(now) ? 'Upcoming' : 'Scheduled'
  if (!(end > now.getTime())) return 'Done'
  return row.contact_id ? 'On Site' : 'In Progress'
}

/** One finished read of a range: its bounds, its rows and when it landed. */
export type RangeRead<T extends RangeRow> = { start: string; end: string; rows: T[]; readAt: number }

/**
 * The visits of a range as far as earlier reads know them: the rows of
 * the latest read whose range covers this one whole (the week or the
 * month around a day), cut down to the range. Undefined when no read
 * covers it, which is not the same as a range known to be empty.
 */
export function knownRangeRows<T extends RangeRow>(reads: RangeRead<T>[], startIso: string, endIso: string): T[] | undefined {
  const from = Date.parse(startIso)
  const to = Date.parse(endIso)
  let best: RangeRead<T> | undefined
  for (const read of reads) {
    if (!(Date.parse(read.start) <= from && Date.parse(read.end) >= to)) continue
    if (!best || read.readAt > best.readAt) best = read
  }
  return best?.rows.filter((row) => visitInRange(row, startIso, endIso))
}
