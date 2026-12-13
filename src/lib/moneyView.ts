// The Money screen on a phone (spec 9.7, decision D6), as a pure view model.
//
// A vault card with what came in this week, what falls due this week, the
// month so far and the margin; then four groups of rows: Overdue, Due soon,
// Waiting on approval and Paid (the last 10 days). Every number comes from
// the invoices bundle and the active company's canonical quotes.
// What an invoice still asks for comes from the one allocator in
// invoiceSettlement.ts, and the groups and totals read every open invoice,
// not the display list capped at 500 (Phase 8, task 5).
//
// The week starts Sunday at 00:00 local time, as the desktop schedule does.
// Dates that are only a calendar day (paid_on, due_at) are read in local
// time, and a timestamp counts on its local calendar day, so a due date of
// 11 pm on the 7th is never "due on the 8th" for someone in Chicago.
//
// Every line this module writes itself (notes and chip labels) avoids
// dashes of any kind. Names and titles that people typed pass through
// untouched. Money is returned as plain numbers; the screen prints cents.

import type { InvoicesBundle, QuoteRow } from './queries.ts'
import { inActiveCompany, type ActiveCompany } from './activeCompany.ts'
import { invoiceAmountDue } from './invoices.ts'
import { allocateInvoiceDue, amountsDueByInvoice, invoiceDueDate, isOpenInvoice, knownContractTotal, type DueInvoice, type DuePayment } from './invoiceSettlement.ts'
import { fromCents, toCents } from './cents.ts'
import { trackedProfit } from './rollups.ts'
import { parseDateOnly } from './dates.ts'
import { detailRoute } from './stages.ts'
import { invoiceReference } from './invoiceReference.ts'
import { daysPastDue, gatherStatement, type StatementInvoice } from './statement.ts'

export type MoneyChip = { label: string; tone: 'success' | 'info' | 'danger' | 'neutral' }

export type MoneyRow = {
  id: string
  /** The customer. */
  title: string
  /** The job, then what the invoice is for ("Concrete steps, final"). */
  subline: string
  amount: number
  /** The gray line under the amount: "Due Oct 15", "Sent yesterday". May be empty. */
  note: string
  chip: MoneyChip | null
  /** Where the row goes when it has no invoice to act on. */
  to: string
  /** The fh_invoices row a tap opens (its screen at /invoices/:id); null for quotes and payments. */
  invoiceId: string | null
  /** The invoice's job or client has an email, so a reminder can go out. */
  canRemind: boolean
}

export type MoneyView = {
  /** Amount still due on all issued invoices, including those due beyond this week. */
  outstanding: number
  collectedThisWeek: number
  dueThisWeek: number
  monthToDate: number
  /** Contract weighted margin of won jobs that have a cost, as a percent; null when none do. */
  marginPct: number | null
  marginNote: string
  outlook: {
    throughDaySeven: number
    daysEightToThirty: number
    thisWeek: ReturnType<typeof trackedProfit>
    lastWeek: ReturnType<typeof trackedProfit>
  }
  overdue: MoneyRow[]
  dueSoon: MoneyRow[]
  waiting: MoneyRow[]
  paid: MoneyRow[]
}

export type MoneyInvoiceStatus = 'draft' | 'sent' | 'overdue' | 'paid' | 'void'

/** One line of the full invoice list, with the status the screen filters on. */
export type MoneyInvoiceRow = MoneyRow & { status: MoneyInvoiceStatus }

type InvoiceJob = InvoicesBundle['jobs'][number]
type Invoice = InvoicesBundle['invoices'][number]
type Payment = InvoicesBundle['payments'][number]
type ChangeOrder = InvoicesBundle['changeOrders'][number]

const DAY_MS = 86400000
const DUE_SOON_DAYS = 7
const PAID_WINDOW_DAYS = 10
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

/** Whole calendar days from `from` to `to`, local time, DST safe. */
function dayDiff(from: Date, to: Date): number {
  return Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / DAY_MS)
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

function shortDate(d: Date, now: Date): string {
  const base = `${MONTHS[d.getMonth()]} ${d.getDate()}`
  return d.getFullYear() === now.getFullYear() ? base : `${base}, ${d.getFullYear()}`
}

// The same wording the Jobs list uses: "just now", "3 hours ago",
// "yesterday", "4 days ago", then the date.
function ago(d: Date, now: Date): string {
  const ms = now.getTime() - d.getTime()
  if (ms < 3600000) return 'just now'
  if (ms < DAY_MS) return `${plural(Math.floor(ms / 3600000), 'hour', 'hours')} ago`
  const days = dayDiff(d, now)
  if (days <= 1) return 'yesterday'
  if (days < 7) return `${days} days ago`
  return shortDate(d, now)
}

function parseInstant(value: string | null | undefined): Date | null {
  if (!value) return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

// "Final balance" reads "final balance" after a comma; a name like "ACME
// retainer" keeps its capitals.
function lowerFirst(text: string): string {
  return /^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text
}

/** Lower case words with the punctuation between them dropped, for comparing titles. */
function words(text: string): string {
  return ` ${text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
}

/**
 * The job, then what the invoice or payment is for ("Driveway replacement,
 * final balance"), said once when one title holds the other (nav-copy-x3):
 * an invoice named after its job read "Metal roof coating, building C,
 * roof coating, building C". The longer title then stands alone, as typed.
 */
function jobAndWhat(jobTitle: string, what: string): string {
  const job = jobTitle.trim()
  const thing = what.trim()
  if (!job || !thing) return job || thing
  const a = words(job)
  const b = words(thing)
  if (a.includes(b)) return job
  if (b.includes(a)) return thing
  return `${job}, ${lowerFirst(thing)}`
}

type Customer = { name?: string | null; email?: string | null } | null | undefined

function customerName(
  job: { name?: string | null; fh_clients?: { name?: string | null } | null } | null | undefined,
  client?: Customer
): string {
  return (job?.name || job?.fh_clients?.name || client?.name || '').trim() || 'Customer'
}

function hasEmail(
  job: { email?: string | null; fh_clients?: { email?: string | null } | null } | null | undefined,
  client?: Customer
): boolean {
  return (job?.email || job?.fh_clients?.email || client?.email || '').trim().length > 0
}

function titleOf(inv: Invoice): string {
  return (inv.title || '').trim() || `Invoice #${inv.sequence_number}`
}

function groupBy<T>(items: T[], key: (item: T) => string | null | undefined): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const item of items) {
    const k = key(item)
    if (!k) continue
    const list = out.get(k)
    if (list) list.push(item)
    else out.set(k, [item])
  }
  return out
}

type Context = {
  now: Date
  today: Date
  jobs: Map<string, InvoiceJob>
  /** What each open invoice still owes (allocateInvoiceDue), by invoice id. */
  owed: Map<string, number>
  /** The company the invoices are printed under, for their numbers (formats-1). */
  companyName?: string | null
}

/**
 * Every invoice the bundle knows, once each: the display list, every open
 * invoice and the paid and void ones the allocator reads. A bundle built
 * by hand without the uncapped lists falls back to the display list.
 */
export function knownInvoices(bundle: InvoicesBundle): DueInvoice[] {
  const byId = new Map<string, DueInvoice>()
  for (const list of [bundle.invoices, bundle.openInvoices ?? [], bundle.settledInvoices ?? []]) {
    for (const inv of list) if (inv?.id && !byId.has(inv.id)) byId.set(inv.id, inv)
  }
  return [...byId.values()]
}

/** Every open invoice (sent, viewed, overdue), uncapped when the bundle carries the full list. */
function openInvoicesOf(bundle: InvoicesBundle): Invoice[] {
  return bundle.openInvoices ?? bundle.invoices.filter(isOpenInvoice)
}

// The job's contract for the allocator's cap, or null when the job left the
// list or has no recorded amount (and no approved change order): then
// there is nothing to cap at and its bills ask for their face less payments.
function contractOf(job: InvoiceJob | undefined, changeOrders: ChangeOrder[]): number | null {
  return job ? knownContractTotal({ amount: job.amount, changeOrders }) : null
}

function contextFor(bundle: InvoicesBundle, now: Date, companyName?: string | null): Context {
  const jobs = new Map(bundle.jobs.map((j) => [j.id, j]))
  const changeOrdersByJob = groupBy(bundle.changeOrders, (c) => c.contact_id)
  return {
    now,
    companyName,
    today: startOfDay(now),
    jobs,
    // A bill whose job left the list has no known contract, so no cap.
    owed: amountsDueByInvoice({
      invoices: knownInvoices(bundle),
      payments: bundle.payments,
      contractFor: (jobId) => contractOf(jobs.get(jobId), changeOrdersByJob.get(jobId) ?? [])
    })
  }
}

/** When an invoice counts as overdue, how late it is and what it asks for. */
export type InvoiceStanding = {
  status: MoneyInvoiceStatus
  /** Sent, viewed or overdue: a bill the customer has. */
  issued: boolean
  dueDay: Date | null
  /** Calendar days from today to the due day; negative once it has passed. */
  until: number | null
  /** Whole days since the due day ended; 0 until then. */
  daysLate: number
  /** What is still owed on an issued bill, else its own amount. */
  owed: number
}

/**
 * Money's rule for one invoice, which Today reads too, so both screens
 * agree on when a bill is overdue and for how much. An issued bill is
 * overdue once its due day has ended in local time (a bill due today is
 * due, not late), and it asks for `owed`, the allocator's figure from
 * amountsDueByInvoice. A draft, paid or void invoice keeps its own amount.
 */
export function classifyInvoice(
  inv: { status?: string | null; due_at?: string | null; issued_at?: string | null; amount?: number | string | null },
  owed: number | null | undefined,
  now: Date
): InvoiceStanding {
  const raw = String(inv.status || 'draft').toLowerCase()
  const issued = isOpenInvoice(inv)
  // An issued bill with no due date is due the day it was sent, so it
  // still turns overdue and is chased (flows-ops-3, invoiceDueDate).
  const due = parseDateOnly(invoiceDueDate(inv))
  const dueDay = due ? startOfDay(due) : null
  const until = dueDay ? dayDiff(startOfDay(now), dueDay) : null
  const daysLate = until != null && until < 0 ? -until : 0

  let status: MoneyInvoiceStatus
  if (issued) status = daysLate >= 1 ? 'overdue' : 'sent'
  else if (raw === 'paid' || raw === 'void') status = raw
  else status = 'draft'

  const face = Number(inv.amount) || 0
  return { status, issued, dueDay, until, daysLate, owed: issued ? (owed ?? 0) : face }
}

type Classified = {
  row: MoneyInvoiceRow
  /** What is still owed on it (the allocator's figure), which can be zero. */
  owed: number
  dueDay: Date | null
  /** Calendar days from today to the due day; negative once it has passed. */
  until: number | null
  issued: boolean
}

function classify(inv: Invoice, ctx: Context): Classified {
  const { status, issued, dueDay, until, daysLate: late, owed } = classifyInvoice(inv, ctx.owed.get(inv.id), ctx.now)
  const job = inv.contact_id ? ctx.jobs.get(inv.contact_id) : undefined

  let chip: MoneyChip | null
  let note = ''
  switch (status) {
    case 'overdue':
      chip = { label: `${plural(late, 'day', 'days')} overdue`, tone: 'danger' }
      note = dueDay ? `Due ${shortDate(dueDay, ctx.now)}` : ''
      break
    case 'sent':
      chip = { label: 'Sent', tone: 'info' }
      note = dueDay ? (until === 0 ? 'Due today' : `Due ${shortDate(dueDay, ctx.now)}`) : ''
      break
    case 'paid':
      chip = { label: 'Paid', tone: 'success' }
      break
    case 'void':
      chip = { label: 'Void', tone: 'neutral' }
      break
    default:
      chip = { label: 'Draft', tone: 'neutral' }
      note = dueDay ? `Due ${shortDate(dueDay, ctx.now)}` : ''
  }

  // An open invoice that has been reminded says when, so the owner can see
  // who was already chased (flows-ops-11). On the line under the name,
  // which the phone and the desktop both show.
  const reminded = issued ? parseDateOnly(inv.last_reminded_at ?? null) : null

  // An invoice with no job bills its client directly (D62): the client
  // names the row, and the row goes to the invoice's own screen.
  const client = inv.fh_clients
  const title = titleOf(inv)
  const row: MoneyInvoiceRow = {
    id: inv.id,
    title: customerName(job, client),
    subline: `${jobAndWhat(job?.job_title || '', title)} · ${invoiceReference(inv, ctx.companyName)}${reminded ? ` · reminded ${shortDate(reminded, ctx.now)}` : ''}`,
    amount: owed,
    note,
    chip,
    to: job ? detailRoute(job, { financials: true }) : inv.contact_id ? `/jobs/${inv.contact_id}?tab=financials` : `/invoices/${inv.id}`,
    invoiceId: inv.id,
    canRemind: issued && hasEmail(job, client),
    status
  }
  return { row, owed, dueDay, until, issued }
}

function weekBounds(now: Date): { start: Date; end: Date } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay())
  // Next Sunday 00:00, so "by Saturday 23:59" is everything before it.
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7)
  return { start, end }
}

function paymentDay(p: Payment): Date | null {
  const d = parseDateOnly(p.paid_on || p.created_at)
  return d ? startOfDay(d) : null
}

function paidRow(p: Payment, day: Date, ctx: Context, invoices: Map<string, Invoice>): MoneyRow {
  const job = p.contact_id ? ctx.jobs.get(p.contact_id) : undefined
  const invoice = p.invoice_id ? invoices.get(p.invoice_id) : undefined
  const kind = (p.kind || '').trim().toLowerCase()
  const what = invoice ? titleOf(invoice) : kind && kind !== 'other' ? kind : ''
  const jobTitle = (job?.job_title || '').trim()
  return {
    id: p.id,
    // A payment on an invoice that bills the client directly (no job)
    // names that client and opens the invoice, not an empty job route.
    title: customerName(job, invoice?.fh_clients),
    subline: jobTitle ? jobAndWhat(jobTitle, what) : lowerFirst(what),
    amount: Number(p.amount) || 0,
    note: '',
    chip: { label: `Paid ${shortDate(day, ctx.now)}`, tone: 'success' },
    to: job
      ? detailRoute(job, { financials: true })
      : invoice && !p.contact_id ? `/invoices/${invoice.id}` : `/jobs/${p.contact_id ?? ''}?tab=financials`,
    invoiceId: null,
    canRemind: false
  }
}

// Quotes moved to fh_quotes in migration 093. A shared job does not grant
// access to another company's quotes; unknown scope yields no quote rows.
function waitingRows(quotes: QuoteRow[], now: Date, company: ActiveCompany | null | undefined): MoneyRow[] {
  const waiting = quotes
    .filter((q) => {
      const status = String(q.status || '').toLowerCase()
      return inActiveCompany(q, company) && !q.job_id && (status === 'sent' || status === 'viewed')
    })
    .map((q) => ({ q, sent: parseInstant(q.sent_at) }))
    // Whoever has waited longest first; a quote with no sent date last.
    .sort((a, b) => (a.sent?.getTime() ?? Infinity) - (b.sent?.getTime() ?? Infinity))

  return waiting.map(({ q, sent }) => {
    const viewed = String(q.status || '').toLowerCase() === 'viewed'
    let note: string
    if (viewed) note = sent ? `Viewed, sent ${ago(sent, now)}` : 'Viewed'
    else note = sent ? `Sent ${ago(sent, now)}` : 'Sent'
    return {
      id: q.id,
      title: customerName(null, q.fh_clients),
      subline: (q.title || '').trim(),
      amount: Number(q.amount) || 0,
      note,
      chip: null,
      to: `/quotes/${q.id}`,
      invoiceId: null,
      canRemind: false
    }
  })
}

// Use actual completion dates, never the date someone edited a note.
// Margins use contract dollars only where a cost was recorded.
function completedProfit(bundle: InvoicesBundle, start: Date, end: Date) {
  // Wrapping work records completed_at. Closing can come weeks later,
  // after settlement. Never move profit into the payment week.
  const finished = bundle.jobs.filter(job => {
    const completed = parseDateOnly(job.completed_at)
    return BILLING_STAGES.has(job.stage ?? '') && completed && completed >= start && completed < end
  })
  return { ...trackedProfit(finished, bundle.changeOrders), eligible: finished.length }
}

export function buildMoneyView(input: { bundle: InvoicesBundle; quotes: QuoteRow[]; now: Date; company?: ActiveCompany | null; companyName?: string | null }): MoneyView {
  const { bundle, quotes, now, company } = input
  const ctx = contextFor(bundle, now, input.companyName)
  const week = weekBounds(now)
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1)

  let collectedThisWeek = 0
  let monthToDate = 0
  const paidList: { p: Payment; day: Date }[] = []
  for (const p of bundle.payments) {
    const day = paymentDay(p)
    // Like Reports, count receipts through today in local time. The week
    // can still include upcoming invoice due dates, never future receipts.
    if (!day || day > ctx.today) continue
    const amount = toCents(p.amount)
    if (day >= week.start && day < week.end) collectedThisWeek += amount
    if (day >= monthStart && day < nextMonth) monthToDate += amount
    const age = dayDiff(day, ctx.today)
    if (amount > 0 && age <= PAID_WINDOW_DAYS) paidList.push({ p, day })
  }
  paidList.sort((a, b) => b.day.getTime() - a.day.getTime() || String(b.p.created_at).localeCompare(String(a.p.created_at)))

  const invoicesById = new Map(bundle.invoices.map((i) => [i.id, i]))

  let outstanding = 0
  let dueThisWeek = 0
  let throughDaySeven = 0
  let daysEightToThirty = 0
  const overdue: { row: MoneyRow; dueDay: Date }[] = []
  const dueSoon: { row: MoneyRow; dueDay: Date }[] = []
  // Every open invoice, not the display list capped at 500, so an old
  // unpaid bill still counts.
  for (const inv of openInvoicesOf(bundle)) {
    const c = classify(inv, ctx)
    // Drafts, paid and void invoices never count, and neither does a bill
    // the job has already paid off: nothing is owed on it.
    if (!c.issued || c.owed <= 0.005) continue
    outstanding += toCents(c.owed)
    if (!c.dueDay) continue
    if (c.dueDay < week.end) dueThisWeek += toCents(c.owed)
    if (c.until != null && c.until >= 0 && c.row.status !== 'overdue') {
      if (c.until <= DUE_SOON_DAYS) throughDaySeven += toCents(c.owed)
      else if (c.until <= 30) daysEightToThirty += toCents(c.owed)
    }
    if (c.row.status === 'overdue') overdue.push({ row: c.row, dueDay: c.dueDay })
    else if (c.until != null && c.until >= 0 && c.until <= DUE_SOON_DAYS) {
      // Due soon shows the date as its note; "Sent" is the full list's chip.
      dueSoon.push({ row: { ...c.row, chip: null }, dueDay: c.dueDay })
    }
  }
  const byDue = (a: { dueDay: Date }, b: { dueDay: Date }) => a.dueDay.getTime() - b.dueDay.getTime()

  const portfolio = trackedProfit(bundle.jobs, bundle.changeOrders)
  const previousStart = new Date(week.start)
  previousStart.setDate(previousStart.getDate() - 7)
  return {
    outstanding: fromCents(outstanding),
    collectedThisWeek: fromCents(collectedThisWeek),
    dueThisWeek: fromCents(dueThisWeek),
    monthToDate: fromCents(monthToDate),
    outlook: {
      throughDaySeven: throughDaySeven / 100,
      daysEightToThirty: daysEightToThirty / 100,
      thisWeek: completedProfit(bundle, week.start, new Date(now.getTime() + 1)),
      lastWeek: completedProfit(bundle, previousStart, week.start)
    },
    marginPct: portfolio.margin == null ? null : Number((portfolio.margin * 100).toFixed(1)),
    marginNote: `Based on ${portfolio.tracked} of ${portfolio.eligible} jobs with recorded costs`,
    overdue: overdue.sort(byDue).map((e) => e.row),
    dueSoon: dueSoon.sort(byDue).map((e) => e.row),
    waiting: waitingRows(quotes, now, company),
    paid: paidList.map(({ p, day }) => paidRow(p, day, ctx, invoicesById))
  }
}

/**
 * Every invoice as a row, in the order the bundle holds them (newest
 * first), with its status as a word and its due date. This is the full
 * list behind the Money screen's "All invoices": drafts, invoices due
 * later than a week out, and settled ones, which the four groups leave out.
 */
export function buildInvoiceList(input: { bundle: InvoicesBundle; now: Date; companyName?: string | null }): MoneyInvoiceRow[] {
  const ctx = contextFor(input.bundle, input.now, input.companyName)
  return input.bundle.invoices.map((inv) => classify(inv, ctx).row)
}

/** Sent and still owed on: what "open" counts on Money. A draft never is. */
export function isOpenInvoiceRow(row: Pick<MoneyInvoiceRow, 'status' | 'amount'>): boolean {
  return (row.status === 'sent' || row.status === 'overdue') && row.amount > 0.005
}

/** The rows All invoices shows under Outstanding: the open ones and the drafts. */
export function isOutstandingInvoiceRow(row: Pick<MoneyInvoiceRow, 'status' | 'amount'>): boolean {
  return isOpenInvoiceRow(row) || row.status === 'draft'
}

export type InvoiceCounts = { open: number; draft: number }

/** How many invoices are open and how many are drafts, for Money's link and its page. */
export function invoiceCounts(rows: Pick<MoneyInvoiceRow, 'status' | 'amount'>[]): InvoiceCounts {
  let open = 0
  let draft = 0
  for (const r of rows) {
    if (isOpenInvoiceRow(r)) open++
    else if (r.status === 'draft') draft++
  }
  return { open, draft }
}

/** "3 open, 1 draft": the same words on Money's link and on All invoices. */
export function invoiceCountLine({ open, draft }: InvoiceCounts): string {
  const drafts = draft > 0 ? plural(draft, 'draft', 'drafts') : ''
  if (open === 0) return drafts || 'None open'
  return drafts ? `${open} open, ${drafts}` : `${open} open`
}

/** One customer on Who owes you. */
export type WhoOwesRow = {
  clientId: string
  client: { id: string; name: string; company_name: string | null; email: string; address: string }
  /** What the customer owes on sent invoices: their statement's Total due. */
  total: number
  /** Sent invoices still owed on. */
  invoiceCount: number
  /** Contract money not invoiced yet, never part of `total`. */
  notInvoiced: number
  /** Days the most overdue of those invoices is past due; 0 when none is. */
  daysOverdue: number
  /** How late the money is, or when the first of it falls due. */
  chip: MoneyChip | null
  /** The customer's money in the words every money screen uses (flows-ops-8). */
  figures: MoneyFigures
}

/**
 * Who owes you: every customer with a sent invoice still unpaid, and what
 * they owe, from the same gatherStatement the customer's statement screen,
 * its PDF and its email read, so each amount is that statement's Total due.
 * Drafts never count. Contract money not invoiced yet rides along as a
 * second figure and is not in the amount. Most overdue first, then the
 * largest.
 */
export function buildWhoOwes({ bundle, now }: { bundle: InvoicesBundle; now: Date }): WhoOwesRow[] {
  const clientOfJob = new Map<string, string>()
  const jobsByClient = new Map<string, InvoiceJob[]>()
  for (const j of bundle.jobs) {
    if (!j.client_id) continue // a job with no customer has no statement
    clientOfJob.set(j.id, j.client_id)
    const list = jobsByClient.get(j.client_id)
    if (list) list.push(j)
    else jobsByClient.set(j.client_id, [j])
  }

  // A job's invoices go to its customer; a bill with no job to its own client.
  const invoicesByClient = new Map<string, StatementInvoice[]>()
  const clientOfInvoice = new Map<string, string>()
  const names = new Map<string, { name?: string | null; email?: string | null; company_name?: string | null; address?: string | null }>()
  for (const inv of knownInvoices(bundle) as Array<DueInvoice & { client_id?: string | null; fh_clients?: Invoice['fh_clients'] }>) {
    const cid = inv.contact_id ? clientOfJob.get(inv.contact_id) : inv.client_id
    if (!cid) continue
    if (!inv.contact_id) clientOfInvoice.set(inv.id, cid)
    if (inv.fh_clients && !names.has(cid)) names.set(cid, inv.fh_clients)
    const list = invoicesByClient.get(cid)
    if (list) list.push(inv as StatementInvoice)
    else invoicesByClient.set(cid, [inv as StatementInvoice])
  }

  const paymentsByClient = new Map<string, Payment[]>()
  for (const p of bundle.payments) {
    const cid = p.contact_id ? clientOfJob.get(p.contact_id) : p.invoice_id ? clientOfInvoice.get(p.invoice_id) : undefined
    if (!cid) continue
    const list = paymentsByClient.get(cid)
    if (list) list.push(p)
    else paymentsByClient.set(cid, [p])
  }

  const out: WhoOwesRow[] = []
  for (const [cid, invoices] of invoicesByClient) {
    const jobs = jobsByClient.get(cid) ?? []
    const jobIds = new Set(jobs.map((j) => j.id))
    const customerPayments = paymentsByClient.get(cid) ?? []
    const customerChangeOrders = bundle.changeOrders.filter((co) => co.contact_id && jobIds.has(co.contact_id))
    const statement = gatherStatement(jobs, customerPayments, customerChangeOrders, { invoices })
    const lines = statement.invoices ?? []
    if (statement.totalDue <= 0.005 || lines.length === 0) continue

    let daysOverdue = 0
    let firstDue: Date | null = null
    for (const l of lines) {
      daysOverdue = Math.max(daysOverdue, daysPastDue(l.dueAt, now))
      const d = parseDateOnly(l.dueAt)
      if (d && (!firstDue || d < firstDue)) firstDue = d
    }
    // A bill due today reads "Due today", as Money's rows and the statement do.
    const dueToday = firstDue != null && dayDiff(startOfDay(now), firstDue) === 0
    const chip: MoneyChip | null = daysOverdue > 0
      ? { label: `${plural(daysOverdue, 'day', 'days')} overdue`, tone: 'danger' }
      : firstDue ? { label: dueToday ? 'Due today' : `Due ${shortDate(firstDue, now)}`, tone: 'neutral' } : null

    const job = jobs[0]
    const named = names.get(cid)
    out.push({
      clientId: cid,
      client: {
        id: cid,
        name: (named?.name || job?.fh_clients?.name || job?.name || '').trim(),
        company_name: named?.company_name || null,
        email: (named?.email || job?.fh_clients?.email || job?.email || '').trim(),
        address: (named?.address || job?.fh_clients?.address || job?.address || '').trim()
      },
      total: statement.totalDue,
      invoiceCount: lines.length,
      notInvoiced: statement.notInvoicedTotal,
      daysOverdue,
      chip,
      figures: customerMoneyFigures({ jobs, invoices, payments: customerPayments, changeOrders: customerChangeOrders, now })
    })
  }
  return out.sort((a, b) => b.daysOverdue - a.daysOverdue || b.total - a.total)
}

/**
 * What the customer owes on one invoice right now: the Mark paid prefill.
 * The same allocation as the rows, with the job's invoices, payments and
 * approved change orders; a draft counts as if it were sent.
 */
export function invoiceDueNow(bundle: InvoicesBundle, invoiceId: string): number {
  const invoices = knownInvoices(bundle)
  const invoice = invoices.find((inv) => inv.id === invoiceId)
  if (!invoice) return 0
  const jobId = invoice.contact_id ?? null
  const job = jobId ? bundle.jobs.find((j) => j.id === jobId) : undefined
  // No job at all: the invoice settles against its own payments (D62).
  if (!jobId) {
    return invoiceAmountDue({ invoice, contact: null, payments: bundle.payments.filter((p) => p.invoice_id === invoice.id) })
  }
  if (!job) return Math.max(0, Number(invoice.amount) || 0)
  return invoiceAmountDue({
    invoice,
    contact: job,
    payments: bundle.payments.filter((p) => p.contact_id === job.id),
    changeOrders: bundle.changeOrders.filter((c) => c.contact_id === job.id),
    invoices: invoices.filter((inv) => inv.contact_id === job.id)
  })
}

/* ---------------- One set of money words (flows-ops-8) ---------------- */

/**
 * A job's or a customer's money in the words every money screen uses, in
 * this order: Contract, Invoiced, Paid, Balance, and the two parts of the
 * balance, what sent invoices ask for (due) and what no invoice asks for
 * yet (notInvoiced), with Overdue when it applies. MoneyStrip prints them.
 */
export type MoneyFigures = {
  /** The job amount plus approved change orders. */
  contract: number
  /** Sent and paid invoices. A draft has not been sent, so it is not invoiced yet; a void one never counts. */
  invoiced: number
  paid: number
  /** Contract less paid: everything still to collect, invoiced or not. */
  balance: number
  /** What sent invoices still ask for (allocateInvoiceDue): the statement's Total due. */
  due: number
  /** The part of the balance no sent invoice asks for yet. */
  notInvoiced: number
  /** What sent invoices past their due day still ask for. */
  overdue: number
}

const INVOICED = new Set(['sent', 'viewed', 'overdue', 'paid'])

/** What has been invoiced: sent and paid invoices, never a draft or a void one. The job page's money line reads this too. */
export function invoicedAmount(invoices: readonly { id?: string | null; amount?: number | string | null; status?: string | null }[]): number {
  const seen = new Set<string>()
  let cents = 0
  for (const inv of invoices) {
    if (inv?.id && seen.has(inv.id)) continue
    if (inv?.id) seen.add(inv.id)
    if (INVOICED.has(String(inv?.status || '').toLowerCase())) cents += toCents(inv.amount)
  }
  return cents / 100
}

/**
 * One job's money. `contract` is knownContractTotal (null when the job has
 * no price: its balance is then what its invoices ask for). What each sent
 * invoice asks for comes from the one allocator Money, the statement and
 * the invoice's own screen use, so a payment logged against the whole job
 * counts here as it does there.
 */
/** An invoice as the figures read it: the allocator's fields and when it was sent. */
export type FigureInvoice = DueInvoice & { issued_at?: string | null }

export function jobMoneyFigures({ contract, invoices, payments, now }: {
  contract: number | null
  invoices: FigureInvoice[]
  payments: DuePayment[]
  now: Date
}): MoneyFigures {
  const owed = allocateInvoiceDue({ invoices, payments, contractTotal: contract })
  const invoiced = toCents(invoicedAmount(invoices))
  let due = 0
  let overdue = 0
  const seen = new Set<string>()
  for (const inv of invoices) {
    if (!inv?.id || seen.has(inv.id)) continue
    seen.add(inv.id)
    if (!isOpenInvoice(inv)) continue
    const asks = owed.get(inv.id) ?? 0
    due += toCents(asks)
    if (classifyInvoice(inv, asks, now).status === 'overdue') overdue += toCents(asks)
  }
  const paid = payments.reduce((sum, p) => sum + toCents(p?.amount), 0)
  const contractCents = contract == null ? 0 : toCents(contract)
  const balance = contract == null ? due : Math.max(0, contractCents - paid)
  return {
    contract: contractCents / 100,
    invoiced: invoiced / 100,
    paid: paid / 100,
    balance: balance / 100,
    due: due / 100,
    notInvoiced: Math.max(0, balance - due) / 100,
    overdue: overdue / 100
  }
}

/** Several jobs' or customers' money added up, to the cent. */
export function addMoneyFigures(list: MoneyFigures[]): MoneyFigures {
  const keys = ['contract', 'invoiced', 'paid', 'balance', 'due', 'notInvoiced', 'overdue'] as const
  const out = { contract: 0, invoiced: 0, paid: 0, balance: 0, due: 0, notInvoiced: 0, overdue: 0 }
  for (const key of keys) out[key] = list.reduce((sum, f) => sum + toCents(f[key]), 0) / 100
  return out
}

// Stages that carry a contract: the statement's (lib/statement.ts).
const BILLING_STAGES = new Set(['job', 'invoice', 'closed'])

/**
 * A customer's money: their jobs that carry a contract, each by
 * jobMoneyFigures, and each bill straight to the customer (no job) as a
 * contract of its own amount, as the statement reads it.
 */
export function customerMoneyFigures({ jobs, invoices, payments, changeOrders, now }: {
  jobs: { id: string; amount?: number | string | null; stage?: string | null }[]
  invoices: FigureInvoice[]
  payments: DuePayment[]
  changeOrders: { contact_id?: string | null; amount?: number | string | null; status?: string | null }[]
  now: Date
}): MoneyFigures {
  const list: MoneyFigures[] = []
  for (const j of jobs) {
    if (j.stage && !BILLING_STAGES.has(j.stage)) continue
    list.push(jobMoneyFigures({
      contract: knownContractTotal({ amount: j.amount, changeOrders: changeOrders.filter((co) => co.contact_id === j.id) }),
      invoices: invoices.filter((inv) => inv.contact_id === j.id),
      payments: payments.filter((p) => p.contact_id === j.id),
      now
    }))
  }
  for (const inv of invoices) {
    if (inv.contact_id || !INVOICED.has(String(inv.status || '').toLowerCase())) continue
    list.push(jobMoneyFigures({
      contract: toCents(inv.amount) / 100,
      invoices: [inv],
      payments: payments.filter((p) => !p.contact_id && p.invoice_id === inv.id),
      now
    }))
  }
  return addMoneyFigures(list)
}
