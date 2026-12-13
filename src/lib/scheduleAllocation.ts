import { eventDurationMs, localDateTimeMs } from './scheduleDates.ts'
import { todayYmd } from './dates.ts'
import { supabase } from './supabase.ts'

export type AllocationEvent = {
  id: string; title?: string | null; start_at: string | null; end_at: string | null
  assigned_to?: string | null; assigned_user_ids?: string[] | null
}
export type VisitWindow = { start_at: string; end_at: string }
export type AllocationConflict = { userId: string; eventId: string; title: string; start_at: string; end_at: string; occurrence: number }

export function eventAssignees(event: Pick<AllocationEvent, 'assigned_to' | 'assigned_user_ids'> | null): string[] {
  const crew = Array.isArray(event?.assigned_user_ids) ? event.assigned_user_ids : []
  return [...new Set([...crew, event?.assigned_to].filter((id): id is string => typeof id === 'string' && !!id.trim()))]
}

export function canAllocateCrew(role: string | null | undefined): boolean {
  return role === 'owner' || role === 'admin' || role === 'manager'
}

export function allocationConflicts(visits: VisitWindow[], userIds: string[], events: AllocationEvent[], editingId?: string): AllocationConflict[] {
  const result: AllocationConflict[] = []
  visits.forEach((visit, occurrence) => {
    const from = Date.parse(visit.start_at)
    const to = Date.parse(visit.end_at)
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return
    for (const event of events) {
      if (event.id === editingId || !event.start_at) continue
      const start = Date.parse(event.start_at)
      const end = start + eventDurationMs(event)
      if (!(from < end && to > start)) continue
      for (const userId of eventAssignees(event).filter((id) => userIds.includes(id))) {
        result.push({ userId, eventId: event.id, title: event.title?.trim() || 'Scheduled visit', start_at: event.start_at, end_at: new Date(end).toISOString(), occurrence })
      }
    }
    // Catch overlapping occurrences in the proposed series before writing any row.
    visits.slice(0, occurrence).forEach((other, index) => {
      if (from < Date.parse(other.end_at) && to > Date.parse(other.start_at)) {
        userIds.forEach((userId) => result.push({ userId, eventId: '', title: `Visit ${index + 1} in this series`, ...other, occurrence }))
      }
    })
  })
  return result
}

// A later start must fit everyone already picked plus the worker whose
// button was tapped. Walk each busy interval once, including back to back
// bookings outside the original visit. Only offer another start today.
export function nextCrewStart(visits: VisitWindow[], userIds: string[], events: AllocationEvent[], editingId?: string): string | null {
  if (visits.length !== 1 || !userIds.length) return null
  const start = Date.parse(visits[0].start_at)
  const duration = Date.parse(visits[0].end_at) - start
  if (!Number.isFinite(duration) || duration <= 0) return null
  const crew = new Set(userIds)
  const busy = events.filter(e => e.id !== editingId && e.start_at && eventAssignees(e).some(id => crew.has(id)))
    .map(e => ({ from: Date.parse(e.start_at!), duration: eventDurationMs(e) }))
    .filter(e => Number.isFinite(e.from))
    .sort((a, b) => a.from - b.from)
  let candidate = start
  for (const slot of busy) {
    if (slot.from >= candidate + duration) break
    const end = slot.from + slot.duration
    if (end > candidate) candidate = Math.ceil(end / 60_000) * 60_000
  }
  if (candidate <= start) return null
  const date = todayYmd(new Date(start))
  const at = new Date(candidate)
  const time = at.toTimeString().slice(0, 5)
  // During a repeated hour, do not offer a time that the form would
  // translate back to a different instant.
  return localDateTimeMs(date, time) === candidate ? time : null
}

// A warning for one time does not cover a rescheduled visit, even if
// neither record id has changed since the picker last read availability.
export function conflictKey(conflict: AllocationConflict, visits: VisitWindow[]): string {
  const proposed = visits[conflict.occurrence]
  return [conflict.userId, conflict.eventId, conflict.occurrence, conflict.start_at,
    conflict.end_at, proposed?.start_at, proposed?.end_at].join('|')
}

/**
 * The crew columns are not in this database yet (the migration that adds
 * fh_schedule.assigned_user_ids has not been applied). Nobody can be
 * assigned, which is different from a read that failed.
 */
export class CrewAssignmentUnavailableError extends Error {}

// Set by the first answer that the crew columns are missing. A database
// does not grow them while the app is open, so later reads are not sent:
// each one would only fail again and log a 400 on every date or time
// change. A reload asks again, so the picker returns once the migration
// is applied.
let crewColumnsMissing = false

/** Forget that the crew columns were missing, so the next read asks again. */
export function forgetMissingCrewColumns() {
  crewColumnsMissing = false
}

function missingCrewColumn(error: { code?: string; message?: string }) {
  if (error.code === '42703' || error.code === 'PGRST204') return true
  return /assigned_user_ids/.test(error.message || '') && /does not exist|could not find/i.test(error.message || '')
}

/** Read every relevant event, including long visits that start before this range. */
export async function fetchAllocationEvents(orgId: string, visits: VisitWindow[], suggestLater = false): Promise<AllocationEvent[]> {
  if (!visits.length) return []
  if (crewColumnsMissing) throw new CrewAssignmentUnavailableError('Crew assignment is not available yet.')
  const windows = visits.map(v => ({ start: Date.parse(v.start_at), end: Date.parse(v.end_at) }))
  if (windows.some(v => !Number.isFinite(v.start) || !Number.isFinite(v.end) || v.end <= v.start)) {
    throw new Error('Choose a valid visit time before checking crew availability.')
  }
  const from = new Date(Math.min(...windows.map(v => v.start)))
  const to = new Date(Math.max(...windows.map(v => v.end)))
  if (suggestLater && visits.length === 1) {
    const midnight = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 1)
    to.setTime(midnight.getTime() + windows[0].end - windows[0].start)
  }
  // Legacy visits without usable end times occupy one hour. Include
  // that hour, but avoid loading every open ended record in the company.
  const lookback = new Date(from.getTime() - 3_600_000).toISOString()
  const rows: AllocationEvent[] = []
  const pageSize = 500
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from('fh_schedule')
      .select('id,title,start_at,end_at,assigned_to,assigned_user_ids')
      .eq('org_id', orgId).lt('start_at', to.toISOString())
      .or(`end_at.gt."${from.toISOString()}",start_at.gte."${lookback}"`)
      .order('start_at', { ascending: true }).order('id', { ascending: true })
      .range(offset, offset + pageSize - 1)
    if (error && missingCrewColumn(error)) {
      crewColumnsMissing = true
      throw new CrewAssignmentUnavailableError('Crew assignment is not available yet.')
    }
    if (error) throw new Error('Crew availability could not be checked. Try again before assigning anyone.')
    const page = (data ?? []) as AllocationEvent[]
    rows.push(...page)
    if (page.length < pageSize) return rows
  }
}

/** What the database's refusal of one person on two visits at once says. */
export const BOOKED_DURING_VISIT = 'Someone was booked during this visit. Refresh availability and choose another time or crew.'

/** True for a save refused with BOOKED_DURING_VISIT, a sentence this file wrote. */
export function refusedAsBookedDuringVisit(error: unknown): boolean {
  return error instanceof Error && error.message === BOOKED_DURING_VISIT
}

/** "Luis Ortega", "Luis Ortega and Mia Chen", "Luis Ortega, Mia Chen and Sam Ray". */
export function namesInWords(names: string[]): string {
  return names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/**
 * The same refusal after the visit form warned and the person saved anyway:
 * until the owner applies 20261207150000_crew_double_booking.sql the
 * database still refuses it, so the form's "Save books them on both" is
 * not yet true. Says so, and who to take off (flows-ops-19).
 */
export function doubleBookingStillRefused(names: string[]): string {
  return `This company still refuses double booking. Take ${namesInWords(names)} off this visit or change the time.`
}

export function allocationWriteError(error: { code?: string; message?: string }): string {
  if (error.code === '40P01' || error.code === '40001') return 'Another schedule change happened at the same time. Refresh availability and try again.'
  if (error.code === '23P01' || error.message?.includes('schedule_allocation_conflict')) return BOOKED_DURING_VISIT
  if (error.message?.includes('schedule_allocation_permission')) return 'Only an owner, admin or manager can change crew assignments or move an assigned visit.'
  if (error.message?.includes('schedule_allocation_member')) return 'A selected crew member no longer belongs to this company. Refresh the roster.'
  return 'The visit could not be saved. Refresh the schedule and try again.'
}
