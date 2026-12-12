// The Jobs list on a wide screen (744 px and up) as a table (craft-wide-2):
// Customer, Job, Address, Next visit, Status and Amount, one line a record.
//
// It reads the same groups the phone list draws (lib/workList.ts), in the
// same order, so the two never disagree about which records a tab holds;
// this module only lays each row out in columns, from the record it came
// from. With no column chosen the rows keep that order (Jobs, Quotes,
// Leads, Done, then Lost, each by the next step); a heading sorts the
// whole table by its column.
//
// Every line this module writes itself avoids dashes of any kind.

import type { ChipTone } from '../components/fh/Chip.tsx'
import type { JobsGroup, JobsGroupId, JobsVisit } from './jobsList.ts'
import type { JobRow, LeadRow, LeadVisit, QuoteRow } from './queries.ts'
import { nextVisitByLead } from './leadsView.ts'
import { timeOfDay } from './dates.ts'
import { quoteWaitLine } from './quoteListView.ts'

export type JobsColumn = 'customer' | 'job' | 'address' | 'visit' | 'status' | 'amount'

export const JOBS_COLUMNS: { id: JobsColumn; label: string }[] = [
  { id: 'customer', label: 'Customer' },
  { id: 'job', label: 'Job' },
  { id: 'address', label: 'Address' },
  { id: 'visit', label: 'Next visit' },
  { id: 'status', label: 'Status' },
  { id: 'amount', label: 'Amount' }
]

/** A column and its direction. Null keeps the list's own order. */
export type JobsTableSort = { column: JobsColumn; desc: boolean } | null

export type JobsTableRow = {
  id: string
  to: string
  group: JobsGroupId
  customer: string
  job: string
  address: string
  /** The soonest visit from today on, as the cell reads it, and when. */
  visit: { label: string; at: number } | null
  status: { label: string; tone: ChipTone }
  /** Null when the role may not see money, or the record has none. */
  amount: number | null
  /**
   * A quote's wait, as every list of quotes says it under the work: "Sent 9
   * days ago · Expires tomorrow"; `soon` reads in the danger tone
   * (flows-sales-13). Null on a job or a lead, or a quote not waiting.
   */
  wait?: { text: string; soon: boolean } | null
}

export type JobsTableSources = {
  jobs: JobRow[]
  leads: LeadRow[]
  quotes: QuoteRow[]
  visits?: JobsVisit[]
  leadVisits?: LeadVisit[]
  showMoney: boolean
  now: Date
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAY_MS = 86400000

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** "Today 7:00 am", "Tomorrow 6:30 am", "Thu 7:30 am", then "May 28". */
export function visitLabel(at: Date, now: Date): string {
  const days = Math.round((startOfDay(at) - startOfDay(now)) / DAY_MS)
  if (days === 0) return `Today ${timeOfDay(at)}`
  if (days === 1) return `Tomorrow ${timeOfDay(at)}`
  if (days > 1 && days < 7) return `${WEEKDAYS[at.getDay()]} ${timeOfDay(at)}`
  const base = `${MONTHS[at.getMonth()]} ${at.getDate()}`
  return at.getFullYear() === now.getFullYear() ? base : `${base}, ${at.getFullYear()}`
}

/** The soonest visit on each job from the start of today on. */
function nextJobVisits(visits: JobsVisit[] | undefined, now: Date): Map<string, Date> {
  const out = new Map<string, Date>()
  const today = startOfDay(now)
  for (const v of visits ?? []) {
    if (!v.contact_id || !v.start_at) continue
    const at = new Date(v.start_at)
    if (Number.isNaN(at.getTime()) || at.getTime() < today) continue
    const have = out.get(v.contact_id)
    if (!have || at < have) out.set(v.contact_id, at)
  }
  return out
}

const text = (...values: (string | null | undefined)[]) => values.map((v) => v?.trim()).find(Boolean) ?? ''

/**
 * A quote's status says it is a quote. The table mixes jobs, quotes and
 * leads, often for the same customer, and "Sent" alone could be anything.
 */
function quoteStatus(chip: { label: string; tone: ChipTone } | null): { label: string; tone: ChipTone } {
  if (!chip) return { label: 'Quote', tone: 'neutral' }
  if (chip.label === 'Changes requested') return chip
  if (chip.label === 'Draft') return { label: 'Draft quote', tone: chip.tone }
  return { label: `Quote ${chip.label.toLowerCase()}`, tone: chip.tone }
}

/** Lays the list's groups out as table rows, in the list's own order. */
export function buildJobsTable(groups: JobsGroup[], src: JobsTableSources): JobsTableRow[] {
  const jobs = new Map(src.jobs.map((j) => [j.id, j]))
  const leads = new Map(src.leads.map((l) => [l.id, l]))
  const quotes = new Map(src.quotes.map((q) => [q.id, q]))
  const jobVisits = nextJobVisits(src.visits, src.now)
  // Lead visits are read from the start of today, so one earlier today
  // still counts, as it does for a job.
  const leadVisits = nextVisitByLead(src.leadVisits, new Date(startOfDay(src.now)))
  const visitOf = (at: Date | undefined) => (at ? { label: visitLabel(at, src.now), at: at.getTime() } : null)
  const money = (value: number | null | undefined) => {
    if (!src.showMoney || value == null) return null
    const n = Number(value)
    return Number.isFinite(n) && n !== 0 ? n : null
  }

  const out: JobsTableRow[] = []
  for (const group of groups) {
    for (const row of group.rows) {
      const base = { id: row.id, to: row.to, group: group.id, customer: row.title }
      if (group.id === 'quotes') {
        const q = quotes.get(row.id)
        out.push({
          ...base,
          job: text(q?.title, q?.job_type),
          address: text(q?.fh_clients?.address),
          visit: null,
          status: quoteStatus(row.chip),
          amount: money(q?.amount),
          wait: q ? quoteWaitLine(q, src.now.getTime()) : null
        })
      } else if (group.id === 'leads') {
        const l = leads.get(row.id)
        out.push({
          ...base,
          job: text(l?.title, l?.job_type),
          address: text(l?.fh_clients?.address),
          visit: visitOf(leadVisits.get(row.id)),
          status: row.chip ?? { label: 'Lead', tone: 'neutral' },
          amount: null
        })
      } else {
        const j = jobs.get(row.id)
        // A job's status: a follow up that is overdue, else how the work
        // stands. A job being billed stays In progress. The overdue follow
        // up keeps to words that fit the Status column beside the amount;
        // how many days late is on the phone's row and the job itself.
        const status = group.id === 'done'
          ? { label: 'Done', tone: 'success' as ChipTone }
          : group.id === 'lost'
            ? { label: 'Lost', tone: 'neutral' as ChipTone }
            : row.chip?.tone === 'danger'
              ? { label: 'Follow up overdue', tone: 'danger' as ChipTone }
              : j?.completed_at
                ? { label: 'Work done', tone: 'neutral' as ChipTone }
                : { label: 'In progress', tone: 'info' as ChipTone }
        out.push({
          ...base,
          job: text(j?.job_title, j?.job_type),
          address: text(j?.address),
          visit: group.id === 'jobs' ? visitOf(jobVisits.get(row.id)) : null,
          status,
          amount: money(j?.amount)
        })
      }
    }
  }
  return out
}

/** The way a column sorts first: amounts biggest first, the rest A to Z and soonest first. */
export function firstDirectionDesc(column: JobsColumn): boolean {
  return column === 'amount'
}

const GROUP_RANK: Record<JobsGroupId, number> = { jobs: 0, quotes: 1, leads: 2, done: 3, lost: 4 }

/**
 * Sorts the rows by a column. Empty cells go last whichever way the column
 * runs, and ties keep the list's own order.
 */
export function sortJobsTable(rows: JobsTableRow[], sort: JobsTableSort): JobsTableRow[] {
  if (!sort) return rows
  const dir = sort.desc ? -1 : 1
  const keyed = rows.map((row, index) => ({ row, index }))
  const textOf = (row: JobsTableRow): string => {
    switch (sort.column) {
      case 'customer': return row.customer
      case 'job': return row.job
      case 'address': return row.address
      default: return ''
    }
  }
  keyed.sort((a, b) => {
    let cmp = 0
    if (sort.column === 'amount' || sort.column === 'visit') {
      const av = sort.column === 'amount' ? a.row.amount : a.row.visit?.at ?? null
      const bv = sort.column === 'amount' ? b.row.amount : b.row.visit?.at ?? null
      if (av == null && bv == null) cmp = 0
      else if (av == null) return 1
      else if (bv == null) return -1
      else cmp = (av - bv) * dir
    } else if (sort.column === 'status') {
      cmp = ((GROUP_RANK[a.row.group] - GROUP_RANK[b.row.group]) ||
        a.row.status.label.localeCompare(b.row.status.label)) * dir
    } else {
      const at = textOf(a.row)
      const bt = textOf(b.row)
      if (!at && !bt) cmp = 0
      else if (!at) return 1
      else if (!bt) return -1
      else cmp = at.localeCompare(bt, undefined, { sensitivity: 'base' }) * dir
    }
    return cmp || a.index - b.index
  })
  return keyed.map((k) => k.row)
}

/**
 * The table's sort from the address: ?sort=<column>, and ?dir=asc or
 * ?dir=desc when it runs the other way from the column's first direction.
 * ?sort=amount alone is biggest first, as the phone's Amount sort is.
 */
export function readJobsTableSort(sort: string | null, dir: string | null): JobsTableSort {
  const column = JOBS_COLUMNS.find((c) => c.id === sort)?.id
  if (!column) return null
  const desc = dir === 'asc' ? false : dir === 'desc' ? true : firstDirectionDesc(column)
  return { column, desc }
}

/** What a heading's press writes: first direction, then the other, then none. */
export function nextJobsTableSort(current: JobsTableSort, column: JobsColumn): { sort: string | null; dir: string | null } {
  const first = firstDirectionDesc(column)
  if (!current || current.column !== column) return { sort: column, dir: null }
  if (current.desc === first) return { sort: column, dir: first ? 'asc' : 'desc' }
  return { sort: null, dir: null }
}
