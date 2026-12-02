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

/** What happened with each customer in the last RECENT_DAYS days that the
 *  Customers list reads apart from their work: the latest text, call or
 *  email, invoice and note, by customer id. `complete` is false when one of
 *  those reads failed, so no one on the list is called Inactive without it. */
export type RecentTouches = {
  messages: Record<string, string>
  invoices: Record<string, string>
  notes: Record<string, string>
  complete: boolean
}

type Owned = { client_id?: string | null }
export type RosterInput = {
  clients: { id: string; last_activity_at?: string | null }[]
  jobs: (Dated & Owned & { id: string; stage?: string | null })[]
  leads: (Dated & Owned & { status?: string | null })[]
  quotes: (Dated & Owned & { status?: string | null; job_id?: string | null; sent_at?: string | null })[]
  /** Payments on jobs, found through the job. */
  payments: { contact_id?: string | null; created_at?: string | null; paid_on?: string | null }[]
  recent?: RecentTouches | null
}

/**
 * The word and the latest activity for every customer on the Customers list,
 * by the same rule as the customer page (clientStatus), so a person reads
 * the same in the list and on their page (flows-sales-21).
 */
export function rosterStatus(input: RosterInput, now = Date.now()): Map<string, ClientStatus> {
  const byClient = <T extends Owned>(rows: T[]) => {
    const map = new Map<string, T[]>()
    for (const row of rows) {
      if (!row.client_id) continue
      const list = map.get(row.client_id)
      if (list) list.push(row)
      else map.set(row.client_id, [row])
    }
    return map
  }
  const jobs = byClient(input.jobs)
  const leads = byClient(input.leads)
  const quotes = byClient(input.quotes)
  const jobClient = new Map(input.jobs.filter((j) => j.client_id).map((j) => [j.id, j.client_id as string]))
  const payments = new Map<string, RosterInput['payments']>()
  for (const p of input.payments) {
    const clientId = p.contact_id ? jobClient.get(p.contact_id) : undefined
    if (!clientId) continue
    const list = payments.get(clientId)
    if (list) list.push(p)
    else payments.set(clientId, [p])
  }
  const recent = input.recent
  const one = (at: string | undefined) => (at ? [{ created_at: at, updated_at: at }] : [])
  const out = new Map<string, ClientStatus>()
  for (const client of input.clients) {
    out.set(client.id, clientStatus({
      lastActivityAt: client.last_activity_at,
      jobs: jobs.get(client.id),
      leads: leads.get(client.id),
      quotes: quotes.get(client.id),
      payments: payments.get(client.id),
      messages: one(recent?.messages[client.id]),
      invoices: one(recent?.invoices[client.id]),
      notes: one(recent?.notes[client.id]),
      partial: !recent?.complete
    }, now))
  }
  return out
}

/** Whether the latest activity is within the last RECENT_DAYS days. */
export function touchedRecently(lastTouch: number | null, now = Date.now()): boolean {
  return lastTouch !== null && now - lastTouch <= RECENT_MS
}
