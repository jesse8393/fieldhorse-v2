import { quoteStatusView, quoteTitle, type QuoteWithClient } from '../screens/quotes/quoteShape.ts'
import { shortDate } from '../screens/ContactDetail/lib/quoteStatus.ts'
import { formatDate } from './dates.ts'

export const QUOTE_FILTERS = [
  { id: 'all', label: 'All' }, { id: 'draft', label: 'Drafts' },
  { id: 'waiting', label: 'Awaiting reply' }, { id: 'approved', label: 'Approved' },
  { id: 'attention', label: 'Needs attention' }
] as const
export type QuoteFilter = typeof QUOTE_FILTERS[number]['id']

const DAY_MS = 24 * 60 * 60 * 1000
// A quote that runs out within this many days says so, and needs the owner.
const SOON_DAYS = 3
// A quote that ran out within this many days still needs the owner: send it
// again with a new date, or let it go. Older than that it is history, and
// it stops leading the list (a real book piles up unanswered quotes).
const LAPSED_DAYS = 14

function instant(value: string | null | undefined): number | null {
  if (!value) return null
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? ms : null
}

// Whole calendar days from `from` to `to`, on the viewer's own calendar.
function dayDiff(from: number, to: number): number {
  const a = new Date(from)
  const b = new Date(to)
  const start = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())
  const end = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate())
  return Math.round((end - start) / DAY_MS)
}

// Nov 30, with the year when it is not this one, through the app's own
// date helpers, as the quote library writes it (nav-copy-m6).
function monthDay(ms: number, now: number): string {
  const d = new Date(ms)
  return d.getFullYear() === new Date(now).getFullYear() ? shortDate(d) : formatDate(d)
}

// "today", "yesterday", "9 days ago", then the date.
function ago(ms: number, now: number): string {
  const days = dayDiff(ms, now)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 100) return `${days} days ago`
  return monthDay(ms, now)
}

type Facts = {
  status: string
  /** Sent or viewed and still open: the customer has it. */
  waiting: boolean
  /** Something the owner should act on now. */
  attention: boolean
  /** The quote runs out within three days, or ran out within two weeks. */
  soon: boolean
  /** Ran out more than two weeks ago: history, not something to do today. */
  stale: boolean
  expires: number | null
  sent: number | null
}

function factsOf(row: QuoteWithClient, now: number): Facts {
  const status = quoteStatusView(row, now).label.toLowerCase()
  const waiting = status === 'sent' || status === 'viewed'
  const expires = instant(row.expires_at)
  const stale = status === 'expired' && expires != null && dayDiff(expires, now) > LAPSED_DAYS
  const soon = expires != null && !stale && (status === 'expired' || (waiting && dayDiff(now, expires) <= SOON_DAYS))
  const attention = (status === 'expired' && !stale) || status === 'changes requested' || soon || (status === 'approved' && !row.job_id)
  return { status, waiting, attention, soon, stale, expires, sent: instant(row.sent_at) }
}

/** What a quote's row names under the customer: its title, else its job type. */
export function quoteRowWhat(row: Pick<QuoteWithClient, 'title' | 'job_type'>): string {
  return row.title?.trim() || row.job_type?.trim() || 'Untitled quote'
}

/**
 * What a quote's row says about the wait, under its title: "Sent 9 days
 * ago · Expires tomorrow", "Approved, no job yet". `soon` is the danger
 * tone, for a quote that runs out within three days or has.
 */
export function quoteWaitLine(row: QuoteWithClient, now = Date.now()): { text: string; soon: boolean } | null {
  const f = factsOf(row, now)
  const parts: string[] = []
  if (f.waiting || f.status === 'expired') {
    if (f.sent != null) parts.push(`Sent ${ago(f.sent, now)}`)
    if (f.expires != null) {
      const days = dayDiff(now, f.expires)
      parts.push(f.status === 'expired' ? `Expired ${monthDay(f.expires, now)}`
        : days <= 0 ? 'Expires today'
          : days === 1 ? 'Expires tomorrow'
            : days <= SOON_DAYS ? `Expires in ${days} days`
              : `Expires ${monthDay(f.expires, now)}`)
    }
  } else if (f.status === 'changes requested') {
    const asked = instant(row.change_requested_at)
    parts.push(asked != null ? `Changes asked for ${ago(asked, now)}` : 'Changes asked for')
  } else if (f.status === 'approved' && !row.job_id) {
    parts.push('Approved, no job yet')
  }
  return parts.length ? { text: parts.join(' · '), soon: f.soon } : null
}

// The order of the list: what needs the owner and can still be won (a
// change request, what runs out within three days, soonest first, an
// approved quote with no job), then what ran out in the last two weeks,
// most recent first; then what waits on the customer, longest wait first
// (what runs out soon has already been pulled up with the owner's work);
// then drafts and the rest, most recently touched first. A quote that ran
// out longer ago is in the rest.
function sortKey(row: QuoteWithClient, f: Facts): [number, number, number] {
  const updated = instant(row.updated_at) ?? 0
  if (f.attention) {
    if (f.status === 'changes requested') return [0, 0, instant(row.change_requested_at) ?? updated]
    if (f.status === 'expired') return [0, 3, -(f.expires ?? updated)]
    if (f.soon) return [0, 1, f.expires ?? updated]
    return [0, 2, updated]
  }
  if (f.waiting) return [1, 0, f.sent ?? updated]
  if (f.status === 'draft') return [2, 0, -updated]
  return [3, 0, -updated]
}

type Keyed<T> = { row: T; key: [number, number, number] }
const byKey = <T>(a: Keyed<T>, b: Keyed<T>) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.key[2] - b.key[2]

/**
 * Quotes in the order the Quotes list shows them, for any other list of
 * quotes (the Quotes tab on Jobs), so the two never disagree about who
 * has waited longest (flows-sales-13).
 */
export function orderQuotes<T extends QuoteWithClient>(rows: T[], now = Date.now()): T[] {
  return rows.map((row) => ({ row, key: sortKey(row, factsOf(row, now)) })).sort(byKey).map((k) => k.row)
}

/**
 * The status a quote's chip names in a list: "expired" once its date has
 * passed while it was still open, as the Quotes list says, otherwise the
 * stored status.
 */
export function shownQuoteStatus(row: QuoteWithClient, now = Date.now()): string {
  return factsOf(row, now).status === 'expired' ? 'expired' : String(row.status || 'draft')
}

export function quoteListView(rows: QuoteWithClient[], query: string, filter: QuoteFilter, now = Date.now()) {
  const counts: Record<QuoteFilter, number> = { all: rows.length, draft: 0, waiting: 0, approved: 0, attention: 0 }
  const needle = query.trim().toLocaleLowerCase()
  const keyed: Keyed<QuoteWithClient>[] = []
  for (const row of rows) {
    const f = factsOf(row, now)
    // A quote can need the owner and still wait on the customer (it runs
    // out tomorrow), or be approved and still want its job made: it counts
    // under both.
    const buckets = new Set<QuoteFilter>()
    if (f.waiting) buckets.add('waiting')
    if (f.status === 'approved') buckets.add('approved')
    if (f.status === 'draft') buckets.add('draft')
    if (f.attention) buckets.add('attention')
    for (const bucket of buckets) counts[bucket] += 1
    if ((filter === 'all' || buckets.has(filter)) &&
      [quoteTitle(row), row.fh_clients?.name ?? '', row.scope_text ?? ''].join(' ').toLocaleLowerCase().includes(needle)) {
      keyed.push({ row, key: sortKey(row, f) })
    }
  }
  keyed.sort(byKey)
  return { counts, visible: keyed.map((k) => k.row) }
}
