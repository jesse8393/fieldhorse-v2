// src/lib/scheduleDates.ts
//
// Local calendar helpers for schedule events. Events are stored as
// timestamps, but people plan them in wall clock terms ("8:00 AM every
// Wednesday"), so these helpers do their math on calendar parts in the
// viewer's timezone instead of adding fixed blocks of milliseconds.

const HOUR_MS = 60 * 60 * 1000

/** All schedule layouts use Sunday as their first day. */
export const SCHEDULE_WEEK_START = 0 as const

/**
 * Local midnight on the first day of the week that holds `d`.
 * weekStartsOn: 0 = Sunday, 1 = Monday.
 */
export function startOfWeek(d: Date, weekStartsOn: 0 | 1): Date {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  x.setDate(x.getDate() - ((x.getDay() - weekStartsOn + 7) % 7))
  return x
}

// Reject impossible dates before Date normalizes them into another month.
export function scheduleDay(value: string | null): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value?.trim() ?? '')
  if (!match) return null
  const [year, month, day] = match.slice(1).map(Number)
  const result = new Date(year, month - 1, day)
  return result.getFullYear() === year && result.getMonth() === month - 1 && result.getDate() === day ? result : null
}

/**
 * Epoch ms for a date input value ("2026-10-28") and a time input value
 * ("08:00") read as local wall clock time, moved `addDays` calendar days
 * later. Stepping by calendar days keeps the same local hour across a
 * daylight saving change, where adding 24 hour blocks would drift an
 * hour. Returns null when either input is blank or malformed.
 */
export function localDateTimeMs(date: string, time: string, addDays = 0): number | null {
  const day = scheduleDay(date)
  const tm = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/.exec(String(time || '').trim())
  if (!day || !tm || !Number.isSafeInteger(addDays)) return null
  const hh = Number(tm[1])
  const mm = Number(tm[2])
  day.setDate(day.getDate() + addDays)
  if (hh > 23 || !Number.isFinite(day.getTime()) || day.getFullYear() > 9999) return null
  day.setHours(hh, mm, 0, 0)
  // A spring clock change can skip an hour entirely. Do not silently
  // reschedule that visit an hour later than its preview.
  return day.getHours() === hh && day.getMinutes() === mm ? day.getTime() : null
}

/**
 * How long an existing event runs, so an edit that moves its start keeps
 * its length. Falls back to one hour when the row has no usable end.
 */
export function eventDurationMs(event: { start_at?: string | null; end_at?: string | null } | null | undefined): number {
  const start = event?.start_at ? Date.parse(event.start_at) : NaN
  const end = event?.end_at ? Date.parse(event.end_at) : NaN
  const span = end - start
  return Number.isFinite(span) && span > 0 ? span : HOUR_MS
}

/** Build the exact visits shown in the recurrence preview and written on save. */
export function scheduleOccurrences(date: string, time: string, durationMinutes: number, everyDays = 7, count = 1): { start_at: string; end_at: string }[] {
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0 || !Number.isInteger(everyDays) || everyDays < 1 || !Number.isInteger(count) || count < 1 || count > 52) return []
  const visits: { start_at: string; end_at: string }[] = []
  for (let i = 0; i < count; i++) {
    const start = localDateTimeMs(date, time, everyDays * i)
    if (start == null) return []
    const end = start + durationMinutes * 60_000
    if (!Number.isFinite(end) || Math.abs(end) > 8.64e15) return []
    visits.push({ start_at: new Date(start).toISOString(), end_at: new Date(end).toISOString() })
  }
  return visits
}
