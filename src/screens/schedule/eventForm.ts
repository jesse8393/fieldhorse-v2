// The plain rules behind the visit form (EventNew.tsx): where a new visit
// starts, the quick dates and the lengths it offers, and how a job, a lead
// or a quote is named in Link to. Nothing here reads the database.

import type { RecordOption } from '../../components/RecordPicker.tsx'
import { addDaysYmd, timeOfDay, todayYmd } from '../../lib/dates.ts'
import { jobLabel } from '../../lib/scheduleBoard.ts'

const YMD = /^\d{4}-\d{2}-\d{2}$/
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/

/**
 * Where a new visit starts. A day and an hour clicked on the desktop board
 * are taken as they are (craft-wide-11). A later day picked on the
 * Schedule starts at 8:00, and today at the next whole hour, never a time
 * already gone (OPS-10). A sales call (an estimate for a lead, a visit for
 * a quote) with no day picked starts tomorrow morning after noon: one
 * booked in the afternoon is rarely for the same afternoon, and Today is
 * one tap (flows-sales-11). Any other new visit, such as Add visit on the
 * Today screen, keeps today.
 */
export function newVisitStart(picked: string | null, time: string | null, now: Date = new Date(), { salesCall = false }: { salesCall?: boolean } = {}): { date: string; time: string } {
  const today = todayYmd(now)
  const tomorrow = addDaysYmd(today, 1) as string
  const day = picked && YMD.test(picked) ? picked : null
  if (day && time) return { date: day, time: HHMM.test(time) ? time : '08:00' }
  if (day && day > today) return { date: day, time: '08:00' }
  if (!day && salesCall && now.getHours() >= 12) return { date: tomorrow, time: '08:00' }
  const next = now.getHours() + 1
  if (next < 8) return { date: today, time: '08:00' }
  if (next > 23) return { date: tomorrow, time: '08:00' }
  return { date: today, time: `${String(next).padStart(2, '0')}:00` }
}

/** The one tap dates under Date, in calendar days from today. */
export const QUICK_DATES: readonly { days: number; label: string }[] = [
  { days: 0, label: 'Today' },
  { days: 1, label: 'Tomorrow' },
  { days: 7, label: 'Next week' }
]

export function quickDate(days: number, now: Date = new Date()): string {
  return addDaysYmd(todayYmd(now), days) as string
}

/**
 * The lengths a visit is picked from, each from the time set. All day and
 * Other come after them: Other takes an exact end time.
 */
export const LENGTHS: readonly { minutes: number; label: string }[] = [
  { minutes: 30, label: '30 min' },
  { minutes: 60, label: '1 hr' },
  { minutes: 120, label: '2 hr' },
  { minutes: 240, label: 'Half day' }
]

export function lengthLabel(minutes: number): string | null {
  return LENGTHS.find((length) => length.minutes === minutes)?.label ?? null
}

/**
 * All day is the working day, 7:00 am to 3:00 pm, the hours the board
 * opens on, not eight hours from whatever time is set: a 3 pm visit made
 * All day ran to 11 pm (forms-x1). Picking it moves the start to 7:00.
 */
export const ALL_DAY = { label: 'All day', start: '07:00', minutes: 480 } as const

/** True when a start and a length are the working day. */
export function isAllDay(time: string, minutes: number): boolean {
  return time === ALL_DAY.start && minutes === ALL_DAY.minutes
}

/** The line under the length while All day is picked: "Starts 7:00 am, ends 3:00 pm". */
export function allDayLine(): string {
  const clock = (hhmm: string) => timeOfDay(new Date(`2000-01-01T${hhmm}:00`))
  return `Starts ${clock(ALL_DAY.start)}, ends ${clock(timeAfter(ALL_DAY.start, ALL_DAY.minutes))}`
}

function clockMinutes(time: string): number | null {
  const m = HHMM.exec(String(time || '').trim())
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

/** Minutes from a start time to an end time, into the next day when the end comes first. */
export function minutesBetween(start: string, end: string): number | null {
  const from = clockMinutes(start)
  const to = clockMinutes(end)
  if (from == null || to == null || from === to) return null
  return to > from ? to - from : to + 24 * 60 - from
}

/** The clock time a number of minutes after a start, for the end time field. */
export function timeAfter(start: string, minutes: number): string {
  const from = clockMinutes(start)
  if (from == null || !Number.isFinite(minutes)) return ''
  const at = (((from + Math.round(minutes)) % 1440) + 1440) % 1440
  return `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`
}

/** "Ends 12:00 pm", with the day too when the visit ends on another day. */
export function endsLine(startIso: string, endIso: string): string {
  const start = new Date(startIso)
  const end = new Date(endIso)
  if (!startIso || !endIso || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return ''
  if (todayYmd(start) === todayYmd(end)) return `Ends ${timeOfDay(end)}`
  return `Ends ${end.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${timeOfDay(end)}`
}

/**
 * True when a visit ends on another day than it starts. Under Other the
 * Ends field already shows the end time, so the line under it is only
 * there to add the day (flows-ops-20).
 */
export function endsOnAnotherDay(startIso: string, endIso: string): boolean {
  const start = new Date(startIso)
  const end = new Date(endIso)
  if (!startIso || !endIso || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return false
  return todayYmd(start) !== todayYmd(end)
}

type Customer = { name?: string | null; address?: string | null } | null | undefined
type LinkJob = { id: string; name?: string | null; job_title?: string | null; address?: string | null; created_at?: string | null; fh_clients?: { name?: string | null } | null }
type LinkLead = { id: string; title?: string | null; job_type?: string | null; created_at?: string | null; fh_clients?: Customer }
type LinkQuote = { id: string; title?: string | null; created_at?: string | null; fh_clients?: Customer }

const clean = (text: string | null | undefined) => text?.trim() || ''
const line = (...parts: string[]) => parts.filter(Boolean).join(' · ')

/**
 * Link to's rows: who the record is for, what it is and where, never a
 * piece of its database id (nav-copy-23). Two rows that would still read
 * the same are told apart by the day each record was added.
 */
export function visitLinkOptions({ jobs, leads, quotes }: { jobs: LinkJob[]; leads: LinkLead[]; quotes: LinkQuote[] }): RecordOption[] {
  const rows: (RecordOption & { added?: string | null })[] = [
    ...jobs.map((j) => {
      const label = jobLabel(j)
      const work = clean(j.job_title)
      return { value: `job:${j.id}`, label, description: line(work !== label ? work : '', clean(j.address)), group: 'Jobs', added: j.created_at }
    }),
    ...leads.map((l) => ({
      value: `lead:${l.id}`,
      label: clean(l.fh_clients?.name) || 'Unnamed lead',
      description: line(clean(l.title) || clean(l.job_type), clean(l.fh_clients?.address)),
      group: 'Leads',
      added: l.created_at
    })),
    ...quotes.map((q) => {
      const label = clean(q.fh_clients?.name) || clean(q.title) || 'Unnamed quote'
      const work = clean(q.title)
      return { value: `quote:${q.id}`, label, description: line(work !== label ? work : '', clean(q.fh_clients?.address)), group: 'Quotes', added: q.created_at }
    })
  ]
  const reads = (row: RecordOption) => `${row.group}\n${row.label}\n${row.description}`
  const seen = new Map<string, number>()
  for (const row of rows) seen.set(reads(row), (seen.get(reads(row)) ?? 0) + 1)
  return rows.map(({ added, ...row }) => {
    if ((seen.get(reads(row)) ?? 0) < 2 || !added) return row
    const day = new Date(added)
    if (Number.isNaN(day.getTime())) return row
    return { ...row, description: line(row.description || '', `Added ${day.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`) }
  })
}
