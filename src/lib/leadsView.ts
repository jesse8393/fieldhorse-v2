// The lead list and the lead screen as pure view helpers (PHASE9_PLAN
// Task 9, SPEC D55, D60, D65). Nothing here touches the network, so the
// screens stay thin and the rules can be unit tested.
//
// Every line this module writes itself avoids dashes of any kind. Names
// and titles people typed pass through untouched.

import type { LeadRow, LeadVisit, QuoteRow } from './queries.ts'
import type { ChipTone } from '../components/fh/Chip.tsx'
import { statusTone } from './statusTone.ts'
import { parseDateOnly, timeOfDay } from './dates.ts'
import { moneyCents } from './format.ts'
import { formatPhone } from './utils.ts'
import { recordRoute } from './records.ts'
import type { JobsRowView } from './jobsList.ts'
import { orderQuotes, quoteRowWhat, quoteWaitLine, shownQuoteStatus } from './quoteListView.ts'

export type LeadChip = { label: string; tone: ChipTone }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** What a quote says about the lead it was made from and the job it became. */
export type QuoteLink = Pick<QuoteRow, 'id' | 'lead_id' | 'job_id'>

/**
 * The job each lead became, by lead id. A lead is a job once a quote made
 * from it has one: the quote names its lead (lead_id) and the lead names
 * its quote (quote_id), and either link counts. Nothing is written for
 * this. The lead, the quote and the job stay three records; what changes
 * is that one deal is counted once, as the job.
 */
export function jobsByLead(leads: Pick<LeadRow, 'id' | 'quote_id'>[], quotes: QuoteLink[] | undefined): Map<string, string> {
  const out = new Map<string, string>()
  const jobOfQuote = new Map<string, string>()
  for (const q of quotes ?? []) {
    if (!q.job_id) continue
    jobOfQuote.set(q.id, q.job_id)
    if (q.lead_id) out.set(q.lead_id, q.job_id)
  }
  for (const l of leads) {
    const jobId = l.quote_id ? jobOfQuote.get(l.quote_id) : undefined
    if (jobId && !out.has(l.id)) out.set(l.id, jobId)
  }
  return out
}

/**
 * Leads the list shows and counts: open and quoted. Lost leads are kept,
 * not listed, and so is a lead whose quote became a job, which is open
 * work on the Jobs list now, not here.
 */
export function listedLeads(leads: LeadRow[], quotes?: QuoteLink[]): LeadRow[] {
  const won = jobsByLead(leads, quotes)
  return leads.filter((l) => l.status !== 'lost' && !won.has(l.id))
}

export type LeadStage = 'job' | 'lost' | 'quoted' | 'visit' | 'open'

/**
 * Where a lead stands, which decides the gold button on its screen: a job
 * to open, nothing while lost, its quote to open, Quote this once an
 * estimate visit is booked, and Schedule visit before that.
 */
export function leadStage(
  lead: Pick<LeadRow, 'status' | 'quote_id'>,
  { jobId, hasVisit }: { jobId: string | null | undefined; hasVisit: boolean }
): LeadStage {
  if (jobId) return 'job'
  if (lead.status === 'lost') return 'lost'
  if (lead.status === 'quoted' && lead.quote_id) return 'quoted'
  return hasVisit ? 'visit' : 'open'
}

/**
 * Soonest follow up first (a lead with no follow up date sorts after one
 * with any), then the newest lead first.
 */
export function sortLeads(leads: LeadRow[]): LeadRow[] {
  return [...leads].sort((a, b) => {
    const fa = a.follow_up_on ?? ''
    const fb = b.follow_up_on ?? ''
    if (fa !== fb) {
      if (!fa) return 1
      if (!fb) return -1
      return fa < fb ? -1 : 1
    }
    if (a.created_at !== b.created_at) return a.created_at < b.created_at ? 1 : -1
    return a.id < b.id ? -1 : 1
  })
}

/** The soonest visit for each lead that starts at or after `now`. */
export function nextVisitByLead(visits: LeadVisit[] | undefined, now: Date): Map<string, Date> {
  const out = new Map<string, Date>()
  for (const v of visits ?? []) {
    if (!v.lead_id || !v.start_at) continue
    const at = new Date(v.start_at)
    if (Number.isNaN(at.getTime()) || at.getTime() < now.getTime()) continue
    const have = out.get(v.lead_id)
    if (!have || at < have) out.set(v.lead_id, at)
  }
  return out
}

/** Where a lead's visit is in time: still to come, going on now, or over. */
export type LeadVisitWhen = 'ahead' | 'now' | 'past'

/**
 * The visit the lead screen shows (flows-sales-12): the soonest one that
 * has not ended, ahead or under way, else the latest one that has. So the
 * visit stays on the lead while the estimator is on site and after, and
 * the gold button stays Quote this instead of offering a second visit. A
 * visit with no end time ends when it starts. Anything that is not a list
 * (a value kept from an older build) is no visit.
 */
export function pickLeadVisit<V extends { start_at: string | null; end_at: string | null }>(
  visits: V[] | null | undefined,
  now: Date
): { visit: V; at: Date; when: LeadVisitWhen } | null {
  if (!Array.isArray(visits)) return null
  let open: { visit: V; at: Date } | null = null
  let over: { visit: V; at: Date } | null = null
  for (const visit of visits) {
    const at = visit.start_at ? new Date(visit.start_at) : null
    if (!at || Number.isNaN(at.getTime())) continue
    const endAt = visit.end_at ? new Date(visit.end_at).getTime() : NaN
    const end = Number.isNaN(endAt) ? at.getTime() : Math.max(endAt, at.getTime())
    if (end >= now.getTime()) {
      if (!open || at < open.at) open = { visit, at }
    } else if (!over || at > over.at) {
      over = { visit, at }
    }
  }
  if (open) return { visit: open.visit, at: open.at, when: open.at.getTime() > now.getTime() ? 'ahead' : 'now' }
  return over ? { ...over, when: 'past' } : null
}

/** "Sat, Oct 10" for a visit, the day without a year. */
export function visitDay(at: Date): string {
  return `${WEEKDAYS[at.getDay()]}, ${MONTHS[at.getMonth()]} ${at.getDate()}`
}

/** "9:00 am" for a visit, in the phone's zone. */
export function visitTime(at: Date): string {
  return timeOfDay(at)
}

/** "Follow up Oct 9", or "Follow up today", or null without a date. */
export function followUpLine(lead: Pick<LeadRow, 'follow_up_on'>, now: Date): string | null {
  const d = parseDateOnly(lead.follow_up_on)
  if (!d) return null
  const dayMs = 86400000
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const diff = Math.round((d.getTime() - today) / dayMs)
  if (diff === 0) return 'Follow up today'
  if (diff < 0) return `Follow up was ${MONTHS[d.getMonth()]} ${d.getDate()}`
  return `Follow up ${MONTHS[d.getMonth()]} ${d.getDate()}`
}

/**
 * The chip on a lead row: how far the lead has come. Quoted is further
 * than an estimate on the books, so it wins when both are true.
 */
export function leadChip(lead: Pick<LeadRow, 'status'>, visit: Date | undefined): LeadChip | null {
  const chip = (label: string): LeadChip => ({ label, tone: statusTone(label) })
  if (lead.status === 'lost') return chip('Lost')
  if (lead.status === 'quoted') return chip('Quoted')
  if (visit) return chip('Visit booked')
  return null
}

/** Who the lead is: the client's name, else a plain placeholder. */
export function leadName(lead: Pick<LeadRow, 'fh_clients'>): string {
  return lead.fh_clients?.name?.trim() || 'Unnamed lead'
}

/** What they need: the lead's title, else its job type, else a plain line. */
export function leadNeed(lead: Pick<LeadRow, 'title' | 'job_type'>): string {
  return lead.title?.trim() || lead.job_type?.trim() || 'Nothing written down yet'
}

// Each word's tone comes from the one table (statusTone.ts), so a quote's
// chip here matches the Quotes list and the quote itself (craft-phone-r1).
const QUOTE_CHIPS: Record<string, LeadChip> = Object.fromEntries(
  Object.entries({
    draft: 'Draft',
    sent: 'Sent',
    viewed: 'Viewed',
    changes_requested: 'Changes requested',
    approved: 'Approved',
    rejected: 'Rejected',
    expired: 'Expired',
    lost: 'Lost'
  }).map(([status, label]) => [status, { label, tone: statusTone(label) }])
)

/** The chip on a quote row, from its status. Unknown statuses get no chip. */
export function quoteChip(quote: Pick<QuoteRow, 'status'>): LeadChip | null {
  return QUOTE_CHIPS[quote.status] ?? null
}

/**
 * Quotes the Jobs screen's Quotes tab shows and counts: every quote that
 * is not lost and has not become a job. One that has a job is on the Jobs
 * tab as that job.
 */
export function listedQuotes(quotes: QuoteRow[]): QuoteRow[] {
  return quotes.filter((q) => q.status !== 'lost' && !q.job_id)
}

// ---- A sentence from Capture, sorted into New lead's fields ----

// A North American number as people write or dictate it: 615 555 0142,
// 615-555-0142, (615) 555-0142, 6155550142, with or without a leading 1.
// The first group is what sits before it, so a longer run of digits (an
// invoice number, a zip plus four) is never cut into a phone number.
const PHONE_IN_TEXT = /(^|[^\d])((?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4})(?!\d)/
// Words that introduce a name, and words that join a name to its number.
const BEFORE_NAME = new Set(['new', 'lead', 'call', 'called', 'caller', 'customer', 'client', 'name'])
const AFTER_NAME = new Set(['at', 'on', 'is', 'his', 'her', 'their', 'the', 'phone', 'cell', 'mobile', 'number', 'tel'])
// Small words inside a family name: Ana de la Cruz, Jan van der Berg.
const NAME_PARTICLES = new Set(['de', 'la', 'del', 'da', 'di', 'van', 'von', 'der', 'den', 'and'])
// A lone capitalised word may just be how the sentence began.
const NOT_A_NAME = new Set([
  'driveway', 'patio', 'slab', 'sidewalk', 'walkway', 'concrete', 'fence', 'deck', 'roof', 'estimate', 'quote', 'bid',
  'job', 'voicemail', 'message', 'missed', 'referral', 'homeowner', 'neighbor', 'someone', 'guy', 'lady', 'man', 'woman',
  'tenant', 'landlord', 'owner', 'office', 'callback', 'need', 'needs', 'want', 'wants', 'please', 'hi', 'hello', 'hey'
])
// Words that say when or where from, never who: a day, a month, a lead
// source. Any of them before the number means it is not plainly a name.
const WHEN_OR_SOURCE = new Set([
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'mon', 'tue', 'tues', 'wed', 'thu', 'thur', 'thurs', 'fri', 'sat', 'sun', 'today', 'tonight', 'tomorrow', 'yesterday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'facebook', 'google', 'yelp', 'nextdoor', 'website', 'web', 'referral', 'instagram', 'angi', 'thumbtack', 'homeadvisor',
  'craigslist', 'houzz', 'tiktok', 'bing'
])
// Months that are also first names: one of them is a name only with a
// family name beside it (April Jones, Jan van der Berg), never alone.
const NAME_MONTHS = new Set(['april', 'may', 'june', 'jan'])
const NAME_WORD = /^[A-Z][A-Za-z'’.-]*$/
const EDGE_MARKS = /^[\s,;:.()\-–—]+|[\s,;:.()\-–—]+$/g

/**
 * The words before a phone number, when they plainly are a name: one to
 * four capitalised words (a small particle may sit between them), once
 * the words that introduce a name or join it to the number are set aside.
 * Empty when it cannot tell, and so when any word is a day, a month, a
 * lead source or written in capitals (ASAP), which say when, where from
 * or how urgent rather than who.
 */
function nameBeforeNumber(before: string): string {
  const words = before.replace(EDGE_MARKS, '').split(/\s+/).filter(Boolean)
  const bare = (w: string) => w.replace(EDGE_MARKS, '').toLowerCase()
  while (words.length && AFTER_NAME.has(bare(words[words.length - 1]))) words.pop()
  while (words.length && BEFORE_NAME.has(bare(words[0]))) words.shift()
  if (words.length === 0 || words.length > 4) return ''
  const last = words.length - 1
  words[0] = words[0].replace(/^[\s,;:()\-–—]+/, '')
  words[last] = words[last].replace(/[\s,;:()\-–—]+$/, '')
  const named = words.every((w, i) => NAME_WORD.test(w) || (i > 0 && i < last && NAME_PARTICLES.has(w)))
  if (!named || NOT_A_NAME.has(bare(words[0]))) return ''
  const notWho = words.some((w) => {
    const letters = w.replace(/[^A-Za-z]/g, '')
    if (letters.length > 2 && letters === letters.toUpperCase()) return true
    const key = bare(w)
    return NAME_MONTHS.has(key) ? words.length === 1 : WHEN_OR_SOURCE.has(key)
  })
  return notWho ? '' : words.join(' ')
}

/**
 * Pure. What New lead starts with when Capture hands it a sentence
 * (flows-sales-18): the first phone number goes to Phone, the words before
 * it go to Name when they plainly are one, and what follows is the note.
 * When the name is not plain, the whole sentence stays in Notes as it was
 * said, with only the number copied out; with no number, nothing is
 * guessed at all. Everything stays editable and nothing is saved here.
 */
export function leadFromText(text: string): { name: string; phone: string; notes: string } {
  const said = text.trim()
  const found = PHONE_IN_TEXT.exec(said)
  if (!found) return { name: '', phone: '', notes: said }
  const start = found.index + found[1].length
  const phone = formatPhone(found[2])
  const name = nameBeforeNumber(said.slice(0, start))
  if (!name) return { name: '', phone, notes: said }
  return { name, phone, notes: said.slice(start + found[2].length).replace(/^[\s,;:.)\-–—]+/, '').trimEnd() }
}

/** Where Schedule visit goes (D60). Task 13 builds the screen. */
export function scheduleEstimateRoute(leadId: string): string {
  return `/schedule/new?lead=${encodeURIComponent(leadId)}`
}

// ---- Rows for the Jobs screen's Leads and Quotes tabs ----

function matches(search: string, parts: (string | null | undefined)[]): boolean {
  const q = search.trim().toLowerCase()
  if (!q) return true
  return parts.some((p) => !!p && p.toLowerCase().includes(q))
}

/**
 * The Leads tab: open and quoted leads, soonest follow up first, narrowed
 * by the search (who, what, phone, address). Pass the quotes so a lead
 * whose quote became a job is left to the Jobs tab.
 */
export function buildLeadRows(
  leads: LeadRow[],
  { search = '', visits, now, quotes }: { search?: string; visits?: LeadVisit[]; now: Date; quotes?: QuoteLink[] }
): JobsRowView[] {
  const nextVisit = nextVisitByLead(visits, now)
  return sortLeads(listedLeads(leads, quotes))
    .filter((l) => matches(search, [l.fh_clients?.name, l.title, l.job_type, l.fh_clients?.phone, l.fh_clients?.address]))
    .map((l) => ({
      id: l.id,
      title: leadName(l),
      subline: leadNeed(l),
      money: null,
      next: followUpLine(l, now),
      chip: leadChip(l, nextVisit.get(l.id)),
      to: recordRoute('lead', l.id)
    }))
}

/**
 * The Quotes tab: every open quote (not lost, not yet a job) in the order
 * and with the words of the Quotes list (lib/quoteListView.ts): what needs
 * the owner first, then the longest wait, each saying how long it has
 * waited and when it runs out (flows-sales-13). Its amount shows when the
 * role may see money, and its chip names an expired quote Expired.
 */
export function buildQuoteRows(
  quotes: QuoteRow[],
  { search = '', showMoney, now = new Date() }: { search?: string; showMoney: boolean; now?: Date }
): JobsRowView[] {
  const at = now.getTime()
  return orderQuotes(listedQuotes(quotes)
    .filter((q) => matches(search, [q.fh_clients?.name, q.title, q.job_type, q.fh_clients?.phone, q.fh_clients?.address])), at)
    .map((q) => ({
      id: q.id,
      title: q.fh_clients?.name?.trim() || 'Unnamed quote',
      subline: [quoteRowWhat(q), quoteWaitLine(q, at)?.text].filter(Boolean).join(' · '),
      money: showMoney && q.amount > 0 ? moneyCents(q.amount) : null,
      next: null,
      chip: quoteChip({ status: shownQuoteStatus(q, at) }),
      to: recordRoute('quote', q.id)
    }))
}
