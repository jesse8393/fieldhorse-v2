// What the crew home (/crew) draws from today's schedule: the visit rows
// the owner's Today draws (customer, what happens there, address) and
// whether each one is over. Pure, so it can be tested without a screen.

import type { HomeTodayOnSite } from './homeDashboard.ts'

/** The job a visit is for, as the schedule read embeds it. */
export type CrewVisitJob = {
  name?: string | null
  stage?: string | null
  address?: string | null
  job_title?: string | null
}

/** One fh_schedule row as the crew home reads it. */
export type CrewScheduleRow = {
  id: string
  user_id?: string
  assigned_to?: string | null
  assigned_user_ids?: string[] | null
  title: string | null
  start_at: string | null
  end_at: string | null
  description: string | null
  contact_id: string | null
  fh_contacts?: CrewVisitJob | CrewVisitJob[] | null
}

/** The columns the crew home asks for: the visit and the job it is for. */
export const CREW_SCHEDULE_COLUMNS = '*, fh_contacts(name, stage, address, job_title)'

function embeddedJob(row: CrewScheduleRow): CrewVisitJob | null {
  const job = row.fh_contacts
  if (Array.isArray(job)) return job[0] ?? null
  return job ?? null
}

/** A schedule row as the visit row Today draws, the same way Today builds it. */
export function crewVisit(row: CrewScheduleRow): HomeTodayOnSite {
  const job = embeddedJob(row)
  return {
    id: row.id,
    contactId: row.contact_id,
    title: row.title || job?.name || 'Scheduled visit',
    clientName: job?.name || null,
    stage: job?.stage || null,
    startAt: row.start_at,
    endAt: row.end_at,
    address: job?.address || null,
    jobTitle: job?.job_title || null,
  }
}

function instant(iso: string | null | undefined): number {
  return iso ? new Date(iso).getTime() : Number.NaN
}

/** A visit with no end is over once it starts; one with no start never is. */
export function visitIsOver(visit: Pick<HomeTodayOnSite, 'startAt' | 'endAt'>, nowMs: number): boolean {
  const end = instant(visit.endAt ?? visit.startAt)
  return !Number.isNaN(end) && end <= nowMs
}

/**
 * The job Clock in starts on (flows-ops-m4): the visit under way now, else
 * the next one to start, else the one that ended last. '' (no specific
 * job) when no visit today has a job.
 */
export function defaultClockJob(visits: HomeTodayOnSite[], nowMs: number): string {
  const timed = visits.filter((v) => v.contactId && !Number.isNaN(instant(v.startAt)))
  const underWay = timed.find((v) => instant(v.startAt) <= nowMs && !visitIsOver(v, nowMs))
  if (underWay) return underWay.contactId as string
  const next = timed
    .filter((v) => instant(v.startAt) > nowMs)
    .sort((a, b) => instant(a.startAt) - instant(b.startAt))[0]
  if (next) return next.contactId as string
  const endOf = (v: HomeTodayOnSite) => instant(v.endAt ?? v.startAt)
  const last = timed.slice().sort((a, b) => endOf(b) - endOf(a))[0]
  return last?.contactId ?? ''
}

/** One choice per job in the Clock in picker: the customer, then what happens there. */
export function clockJobOptions(visits: HomeTodayOnSite[]): { id: string; label: string }[] {
  const seen = new Map<string, string>()
  for (const v of visits) {
    if (!v.contactId || seen.has(v.contactId)) continue
    const parts = [v.clientName, v.title].filter((part, i, all): part is string => Boolean(part) && all.indexOf(part) === i)
    seen.set(v.contactId, parts.join(' · ') || 'Job')
  }
  return Array.from(seen, ([id, label]) => ({ id, label }))
}
