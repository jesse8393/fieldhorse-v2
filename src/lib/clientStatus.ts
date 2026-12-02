// The one word under a customer's name, worked out from what is really
// going on with them: their jobs, quotes, leads, invoices, payments, notes
// and messages (texts, calls and emails), and the last activity the
// database recorded (flows-sales-21). A person whose lead was saved a
// minute ago is a Lead, and a person who called today is never Inactive.
//
//   Active     a job under way, or a quote approved and not yet a job
//              (Cooling instead when nothing has been touched in 30 days)
//   Quote out  a sent quote waiting on the customer
//   Lead       an open lead, or a quote still being written
//   Inactive   no open work and nothing touched in the last 30 days, and
//              every read of the customer came back
//   none       no open work but something in the last 30 days, or no
//              dates at all (nothing is claimed without evidence)

export const RECENT_DAYS = 30
const RECENT_MS = RECENT_DAYS * 86_400_000

export type ClientStatusLabel = 'Active' | 'Cooling' | 'Quote out' | 'Lead' | 'Inactive'
export type ClientStatus = {
  label: ClientStatusLabel | null
  tone: 'good' | 'warn' | 'neutral'
  /** The latest activity found, as a time, or null when none is known. */
  lastTouch: number | null
}

type Dated = { created_at?: string | null; updated_at?: string | null }
export type ClientStatusInput = {
  /** fh_clients.last_activity_at */
  lastActivityAt?: string | null
  jobs?: (Dated & { stage?: string | null })[]
  leads?: (Dated & { status?: string | null })[]
  quotes?: (Dated & { status?: string | null; job_id?: string | null; sent_at?: string | null })[]
  invoices?: (Dated & { status?: string | null; issued_at?: string | null })[]
  /** Notes on the customer's work. */
  notes?: { created_at?: string | null }[]
  /** Texts, calls and emails with the customer. */
  messages?: { created_at?: string | null }[]
  payments?: { created_at?: string | null; paid_on?: string | null }[]
  /** A read that could hold recent activity failed, so Inactive is not claimed. */
  partial?: boolean
}

const JOB_UNDER_WAY = new Set(['job', 'invoice'])
const QUOTE_WAITING = new Set(['sent', 'viewed', 'changes_requested'])

function time(value: unknown, now: number): number | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const t = Date.parse(value)
  // A date in the future is a mistake, not activity.
  return Number.isFinite(t) && t > 0 && t <= now ? t : null
}

export function clientStatus(input: ClientStatusInput, now = Date.now()): ClientStatus {
  const { jobs = [], leads = [], quotes = [], invoices = [], notes = [], messages = [], payments = [] } = input
  let lastTouch: number | null = null
  const touch = (...values: unknown[]) => {
    for (const value of values) {
      const t = time(value, now)
      if (t !== null && (lastTouch === null || t > lastTouch)) lastTouch = t
    }
  }
  touch(input.lastActivityAt)
  for (const j of jobs) touch(j.created_at, j.updated_at)
  for (const l of leads) touch(l.created_at, l.updated_at)
  for (const q of quotes) touch(q.created_at, q.updated_at, q.sent_at)
  for (const i of invoices) touch(i.created_at, i.updated_at, i.issued_at)
  for (const n of notes) touch(n.created_at)
  for (const m of messages) touch(m.created_at)
  for (const p of payments) touch(p.created_at, p.paid_on)
  const last = lastTouch as number | null
  const recent = last !== null && now - last <= RECENT_MS

  // A quote that became a job speaks through the job. Old pipeline rows on
  // fh_contacts at the lead or quote stage count as a lead or a quote out.
  const openQuotes = quotes.filter((q) => !q.job_id)
  if (jobs.some((j) => JOB_UNDER_WAY.has(j.stage || '')) || openQuotes.some((q) => q.status === 'approved')) {
    return last !== null && !recent
      ? { label: 'Cooling', tone: 'warn', lastTouch: last }
      : { label: 'Active', tone: 'good', lastTouch: last }
  }
  if (openQuotes.some((q) => QUOTE_WAITING.has(q.status || '')) || jobs.some((j) => j.stage === 'quote')) {
    return { label: 'Quote out', tone: 'good', lastTouch: last }
  }
  if (leads.some((l) => l.status === 'open') || openQuotes.some((q) => q.status === 'draft') || jobs.some((j) => j.stage === 'lead')) {
    return { label: 'Lead', tone: 'good', lastTouch: last }
  }
  if (last !== null && !recent && !input.partial) return { label: 'Inactive', tone: 'neutral', lastTouch: last }
  return { label: null, tone: 'neutral', lastTouch: last }
}
