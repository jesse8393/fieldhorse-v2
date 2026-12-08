// src/lib/invoiceSettlement.ts
//
// Pure money logic that ties a job's payments to its fh_invoices rows.
// No Supabase in here so it unit tests cleanly: stages.ts (logPayment)
// and the money screens pass in rows they already fetched.
//
// All math runs in integer cents so float dust never strands a paid
// flip or mints a one cent invoice.

import { parseDateOnly } from './dates.ts'
import { toCents, fromCents, sumCents } from './cents.ts'

export type SettleInvoice = {
  id: string
  amount?: number | string | null
  status?: string | null
  sequence_number?: number | null
  due_at?: string | null
  created_at?: string | null
}

export type SettlePayment = {
  amount?: number | string | null
  invoice_id?: string | null
}

// Statuses that still ask the customer for money: a bill not yet sent
// (draft) or one the customer has (sent, viewed, overdue).
const OPEN_STATUSES = new Set(['draft', 'sent', 'viewed', 'overdue'])

function statusOf(inv: { status?: string | null } | null | undefined): string {
  return String(inv?.status || '').toLowerCase()
}

function dueTime(inv: SettleInvoice): number {
  const d = parseDateOnly(inv.due_at ?? null)
  return d ? d.getTime() : Number.POSITIVE_INFINITY
}

/**
 * The order money settles a job's bills in: by invoice number, then by due
 * date (a bill with no due date waits behind the dated ones), then by when
 * the row was made. logPayment, the job page's Mark paid and the allocator
 * below all settle in this order, so Money, Today and the job page agree
 * on which bill a payment went to. Invoice numbers run in the order the
 * bills were made, which is also why an unsent deposit draft made from the
 * terms comes before the progress draw that was sent after it.
 */
function bySettleOrder(a: SettleInvoice, b: SettleInvoice): number {
  const seq = Number(a.sequence_number || 0) - Number(b.sequence_number || 0)
  if (seq !== 0) return seq
  const at = dueTime(a)
  const bt = dueTime(b)
  if (at !== bt) return at < bt ? -1 : 1
  const created = String(a.created_at || '').localeCompare(String(b.created_at || ''))
  if (created !== 0) return created
  return a.id.localeCompare(b.id)
}

// Live (non void) rows, once each, in settle order.
function liveInSettleOrder<T extends SettleInvoice>(invoices: T[] | null | undefined): T[] {
  const byId = new Map<string, T>()
  for (const inv of invoices || []) {
    if (inv?.id && statusOf(inv) !== 'void' && !byId.has(inv.id)) byId.set(inv.id, inv)
  }
  return [...byId.values()].sort(bySettleOrder)
}

/**
 * Ids of the open invoices (draft, sent, viewed, overdue) that the job's
 * payments now pay in full.
 *
 * A payment linked to an invoice pays that invoice first, and anything
 * it pays beyond the invoice amount joins the unlinked money. Unlinked
 * money (payments logged against the job) then pays open invoices in
 * settle order (bySettleOrder). An invoice only settles from unlinked
 * money when doing so still leaves open bills for everything the
 * customer owes on billed work, so money that already paid an earlier
 * invoice (or covers a row someone marked paid by hand) is never counted
 * twice.
 *
 * contractTotal is the job amount plus approved change orders. Pass null
 * when it is unknown and the check falls back to the invoiced total.
 */
export function invoicesPaidInFull({ invoices, payments, contractTotal = null }: {
  invoices: SettleInvoice[] | null | undefined
  payments: SettlePayment[] | null | undefined
  contractTotal?: number | null
}): string[] {
  const live = liveInSettleOrder(invoices)
  const liveIds = new Set(live.map((inv) => inv.id))

  let paidTotal = 0
  let unlinked = 0
  const linked = new Map<string, number>()
  for (const p of payments || []) {
    const amt = toCents(p?.amount)
    paidTotal += amt
    // A link to a voided or deleted invoice no longer pays anything
    // specific, so that money counts as unlinked.
    const target = p?.invoice_id && liveIds.has(p.invoice_id) ? p.invoice_id : null
    if (target) linked.set(target, (linked.get(target) || 0) + amt)
    else unlinked += amt
  }

  let invoicedTotal = 0
  for (const inv of live) {
    const amt = toCents(inv.amount)
    invoicedTotal += amt
    const over = (linked.get(inv.id) || 0) - Math.max(0, amt)
    if (over > 0) unlinked += over
  }

  const open = live.filter((inv) => OPEN_STATUSES.has(statusOf(inv)) && toCents(inv.amount) > 0)
  const left = new Map(open.map((inv) => [inv.id, Math.max(0, toCents(inv.amount) - (linked.get(inv.id) || 0))]))

  const settled = new Set<string>()
  let openOwed = 0
  for (const inv of open) {
    const rest = left.get(inv.id) || 0
    // Its own linked payments cover it.
    if (rest === 0) settled.add(inv.id)
    else openOwed += rest
  }

  const billed = contractTotal == null
    ? invoicedTotal
    : Math.min(toCents(contractTotal), invoicedTotal)
  const owedOnBills = Math.max(0, billed - paidTotal)
  let pool = unlinked
  for (const inv of open) {
    const rest = left.get(inv.id) || 0
    if (rest === 0) continue
    // Strictly oldest first: once a bill can't be fully paid, the rest of
    // the money is a partial payment on it and later bills wait.
    if (pool < rest || openOwed - rest < owedOnBills) break
    pool -= rest
    openOwed -= rest
    settled.add(inv.id)
  }
  return open.filter((inv) => settled.has(inv.id)).map((inv) => inv.id)
}

export type BalanceInvoicePlan<T> =
  | { invoice: T; amount?: undefined }
  | { invoice?: undefined; amount: number }

/**
 * What a "send the balance" action should bill for a job. Resends the
 * oldest open invoice (issued ones before drafts) when one exists.
 * Otherwise it mints a new invoice for the part of the contract nobody
 * has billed yet or, when everything is billed but money is still owed,
 * for that balance. Minting the whole balance next to open bills used
 * to double the job's invoiced total. Null when nothing is owed.
 */
export function pickBalanceInvoice<T extends SettleInvoice>({ invoices, contractTotal, balance }: {
  invoices: T[] | null | undefined
  contractTotal: number | string | null | undefined
  balance: number | string | null | undefined
}): BalanceInvoicePlan<T> | null {
  const live = liveInSettleOrder(invoices)
  const open = live.filter((inv) => OPEN_STATUSES.has(statusOf(inv)) && toCents(inv.amount) > 0)
  const resend = open.find((inv) => statusOf(inv) !== 'draft') || open[0]
  if (resend) return { invoice: resend }
  const unbilled = toCents(contractTotal) - live.reduce((s, inv) => s + toCents(inv.amount), 0)
  if (unbilled > 50) return { amount: unbilled / 100 }
  const owed = toCents(balance)
  if (owed > 50) return { amount: owed / 100 }
  return null
}

// ---- What each open invoice still owes ----

/**
 * Statuses of an issued bill that still asks the customer for money. The
 * table allows draft, sent, paid, overdue and void; viewed is listed too,
 * so a bill ever marked viewed keeps counting as open.
 */
export const OPEN_INVOICE_STATUSES = ['sent', 'viewed', 'overdue'] as const

export function isOpenInvoice(inv: { status?: string | null } | null | undefined): boolean {
  return (OPEN_INVOICE_STATUSES as readonly string[]).includes(statusOf(inv))
}

/**
 * When an invoice is due, as every reader counts it (flows-ops-3): its due
 * date, or, for a sent invoice with none (an old or imported row), the day
 * it was sent, so it still turns overdue and is chased. The invoice's own
 * screen, Money, Today, the statement, its PDF and Who owes you all read
 * this. A draft, paid or void invoice with no due date has none.
 */
export function invoiceDueDate(inv: { status?: string | null; due_at?: string | null; issued_at?: string | null } | null | undefined): string | null {
  if (!inv) return null
  if (inv.due_at) return inv.due_at
  return isOpenInvoice(inv) ? inv.issued_at ?? null : null
}

/**
 * The job's contract for the allocator's cap, in dollars: the job amount
 * plus approved change orders, or null when it is unknown. A job billed
 * without a recorded amount has nothing to cap at, whatever its change
 * orders: a $500 change order on a job with no price is not the whole
 * contract, and reading it as one made $2,000 of issued invoices owe $500.
 * Its invoices ask for their face less payments. Money, Today and the
 * reminder email all read this.
 */
export function knownContractTotal({ amount, changeOrders }: {
  amount: number | string | null | undefined
  changeOrders?: readonly { amount?: number | string | null; status?: string | null }[] | null
}): number | null {
  const base = toCents(amount)
  if (!base) return null
  const approved = (changeOrders || []).filter((co) => co?.status === 'approved')
  return fromCents(base + sumCents(approved, (co) => co.amount))
}

export type DueInvoice = SettleInvoice & {
  contact_id?: string | null
}

export type DuePayment = SettlePayment & {
  contact_id?: string | null
}

/**
 * What the customer still owes on each issued invoice (sent, viewed,
 * overdue) of ONE job, in dollars, keyed by invoice id. Money's rows, its
 * totals, the Remind sheet, the reminder email and the PDF it attaches,
 * the Mark paid prefill and Today's overdue rows all read this, so they
 * ask for one figure.
 *
 * 1. A payment linked to an invoice pays that invoice; whatever it pays
 *    beyond the invoice joins the job's unlinked money. Money linked to a
 *    void invoice is unlinked. Money linked to an invoice this list does
 *    not carry (a row that was not loaded) paid that one, so it pays
 *    nothing here.
 * 2. Unlinked money (logged against the job) pays the open bills in settle
 *    order (bySettleOrder: invoice number, then due date). Unsent drafts
 *    take part: a deposit logged before the draws were made covers the
 *    deposit draft, so the progress draw still asks for all of its amount,
 *    which is what invoicesPaidInFull tells the job page. The money never
 *    goes below what the customer still owes on billed work (every live
 *    invoice, capped at the contract, less every payment), so money that
 *    already paid a bill marked paid is not counted again. An issued
 *    invoice owes nothing here exactly when invoicesPaidInFull settles it.
 * 3. The running total of the issued amounts, in settle order, never goes
 *    above the job balance (the contract less every payment).
 *
 * contractTotal is the job amount plus approved change orders; null when
 * it is unknown (see knownContractTotal), which skips the cap. Pass
 * applyUnlinked false when the list is not every invoice on the job:
 * unlinked money may then belong to a bill that is missing, so only step 1
 * and the cap apply.
 */
export function allocateInvoiceDue({ invoices, payments, contractTotal = null, applyUnlinked = true }: {
  invoices: DueInvoice[] | null | undefined
  payments: SettlePayment[] | null | undefined
  contractTotal?: number | null
  applyUnlinked?: boolean
}): Map<string, number> {
  const { issued, rest } = settleJob({ invoices, payments, contractTotal, applyUnlinked })
  return new Map(issued.map((inv) => [inv.id, (rest.get(inv.id) || 0) / 100]))
}

/** A payment as the job payment lists read it: its amount, the invoice it names, when it was paid. */
export type JobPayment = SettlePayment & {
  id?: string | null
  paid_on?: string | null
  created_at?: string | null
}

type Settled<T extends DueInvoice> = {
  /** The bills money can go to, unsent drafts included, in settle order. */
  open: T[]
  /** The issued ones allocateInvoiceDue answers for. */
  issued: T[]
  /** Cents still owed on each open bill, after the contract cap. */
  rest: Map<string, number>
  /** Cents of the job's unlinked money each open bill took (step 2). */
  fromJob: Map<string, number>
  /** Unlinked money, in cents, that paid earlier bills (or a row marked paid) and so pays none of these. */
  spent: number
}

// allocateInvoiceDue's three steps, kept apart so the job payment lists
// below read exactly the money the figure counts.
function settleJob<T extends DueInvoice>({ invoices, payments, contractTotal, applyUnlinked }: {
  invoices: T[] | null | undefined
  payments: SettlePayment[] | null | undefined
  contractTotal: number | null
  applyUnlinked: boolean
}): Settled<T> {
  const voidIds = new Set((invoices || []).filter((inv) => inv?.id && statusOf(inv) === 'void').map((inv) => inv.id))
  const live = liveInSettleOrder(invoices)
  const liveIds = new Set(live.map((inv) => inv.id))
  // The bills money can go to, unsent drafts included, and the issued ones
  // this answers for.
  const open = live.filter((inv) => OPEN_STATUSES.has(statusOf(inv)) && toCents(inv.amount) > 0)
  const issued = open.filter(isOpenInvoice)

  let paidTotal = 0
  let unlinked = 0
  const linked = new Map<string, number>()
  for (const p of payments || []) {
    const amt = toCents(p?.amount)
    paidTotal += amt
    const target = p?.invoice_id || null
    if (!target || voidIds.has(target)) unlinked += amt
    else if (liveIds.has(target)) linked.set(target, (linked.get(target) || 0) + amt)
  }

  let invoicedTotal = 0
  for (const inv of live) {
    const amt = Math.max(0, toCents(inv.amount))
    invoicedTotal += amt
    const over = (linked.get(inv.id) || 0) - amt
    if (over > 0) unlinked += over
  }

  const rest = new Map(open.map((inv) => [inv.id, Math.max(0, toCents(inv.amount) - (linked.get(inv.id) || 0))]))
  const fromJob = new Map<string, number>()
  let spent = unlinked

  if (applyUnlinked) {
    const openOwed = open.reduce((sum, inv) => sum + (rest.get(inv.id) || 0), 0)
    const billedCap = contractTotal == null ? invoicedTotal : Math.min(toCents(contractTotal), invoicedTotal)
    const owedOnBills = Math.max(0, billedCap - paidTotal)
    let pool = Math.min(unlinked, Math.max(0, openOwed - owedOnBills))
    spent = unlinked - pool
    for (const inv of open) {
      if (pool <= 0) break
      const take = Math.min(pool, rest.get(inv.id) || 0)
      rest.set(inv.id, (rest.get(inv.id) || 0) - take)
      if (take > 0) fromJob.set(inv.id, take)
      pool -= take
    }
  }

  if (contractTotal != null) {
    let room = Math.max(0, toCents(contractTotal) - paidTotal)
    for (const inv of issued) {
      const owed = Math.min(rest.get(inv.id) || 0, room)
      rest.set(inv.id, owed)
      room -= owed
    }
  }

  return { open, issued, rest, fromJob, spent }
}

function paidOrder(a: JobPayment, b: JobPayment): number {
  const day = String(a.paid_on || a.created_at || '').localeCompare(String(b.paid_on || b.created_at || ''))
  if (day !== 0) return day
  const made = String(a.created_at || '').localeCompare(String(b.created_at || ''))
  return made !== 0 ? made : String(a.id || '').localeCompare(String(b.id || ''))
}

/**
 * The payments logged against the whole job (no invoice named) that
 * allocateInvoiceDue counts toward one invoice, with how much of each
 * (flows-ops-x1). Job money pays the open bills oldest first, in settle
 * order, and the oldest money is the money that paid earlier bills, so a
 * payment that already paid a bill marked paid is not listed again. The
 * invoice screen lists these under Payments, so its headline and its list
 * tell one story: "$2,000.00 paid on the job, applied to this invoice".
 */
export function jobPaymentsOn<P extends JobPayment>({ invoices, payments, contractTotal = null, invoiceId }: {
  invoices: DueInvoice[] | null | undefined
  payments: P[] | null | undefined
  contractTotal?: number | null
  invoiceId: string
}): { payment: P; amount: number }[] {
  const { open, fromJob, spent } = settleJob({ invoices, payments, contractTotal, applyUnlinked: true })
  if (!fromJob.get(invoiceId)) return []
  const voidIds = new Set((invoices || []).filter((inv) => inv?.id && statusOf(inv) === 'void').map((inv) => inv.id))
  // Job money, oldest first: every payment that names no live invoice.
  const sources = (payments || [])
    .filter((p) => !p?.invoice_id || voidIds.has(p.invoice_id))
    .slice()
    .sort(paidOrder)
    .map((payment) => ({ payment, left: Math.max(0, toCents(payment.amount)) }))
  // Skip the money that paid earlier bills.
  let skip = spent
  for (const s of sources) {
    const used = Math.min(skip, s.left)
    s.left -= used
    skip -= used
  }
  const out: { payment: P; amount: number }[] = []
  for (const inv of open) {
    let need = fromJob.get(inv.id) || 0
    for (const s of sources) {
      if (need <= 0) break
      const take = Math.min(need, s.left)
      if (take <= 0) continue
      s.left -= take
      need -= take
      if (inv.id === invoiceId) out.push({ payment: s.payment, amount: take / 100 })
    }
    if (inv.id === invoiceId) break
  }
  return out
}

/**
 * Where a payment logged against the whole job would go, before it is
 * saved (flows-ops-x1): which open bills it counts toward, in settle
 * order, how much of it each takes and what each still owes after, and
 * what is left over for the work not invoiced yet. It runs the same rule
 * as allocateInvoiceDue, with and without the new money.
 */
export function whereJobPaymentGoes<T extends DueInvoice>({ invoices, payments, contractTotal = null, amount }: {
  invoices: T[] | null | undefined
  payments: SettlePayment[] | null | undefined
  contractTotal?: number | null
  amount: number
}): { invoices: { invoice: T; amount: number; left: number }[]; rest: number } {
  const cents = Math.max(0, toCents(amount))
  const before = settleJob({ invoices, payments, contractTotal, applyUnlinked: true })
  const after = settleJob({ invoices, payments: [...(payments || []), { amount: cents / 100, invoice_id: null }], contractTotal, applyUnlinked: true })
  const out: { invoice: T; amount: number; left: number }[] = []
  let placed = 0
  for (const inv of after.open) {
    const took = (after.fromJob.get(inv.id) || 0) - (before.fromJob.get(inv.id) || 0)
    if (took <= 0) continue
    placed += took
    out.push({ invoice: inv, amount: took / 100, left: (after.rest.get(inv.id) || 0) / 100 })
  }
  return { invoices: out, rest: Math.max(0, cents - placed) / 100 }
}

/**
 * allocateInvoiceDue for many jobs at once: the invoices and payments are
 * grouped by contact_id and each job is allocated on its own.
 * contractFor gives a job's contract, or null when it is unknown.
 *
 * An invoice with no job (D62) is a contract of its own amount: it is
 * allocated alone, with the payments linked to it.
 */
export function amountsDueByInvoice({ invoices, payments, contractFor }: {
  invoices: DueInvoice[] | null | undefined
  payments: DuePayment[] | null | undefined
  contractFor: (jobId: string) => number | null
}): Map<string, number> {
  const invoicesByJob = new Map<string, DueInvoice[]>()
  const alone: DueInvoice[] = []
  for (const inv of invoices || []) {
    if (!inv?.contact_id) {
      if (inv?.id) alone.push(inv)
      continue
    }
    const list = invoicesByJob.get(inv.contact_id)
    if (list) list.push(inv)
    else invoicesByJob.set(inv.contact_id, [inv])
  }
  const paymentsByJob = new Map<string, DuePayment[]>()
  const paymentsByInvoice = new Map<string, DuePayment[]>()
  for (const p of payments || []) {
    if (!p?.contact_id) {
      if (p?.invoice_id) {
        const list = paymentsByInvoice.get(p.invoice_id)
        if (list) list.push(p)
        else paymentsByInvoice.set(p.invoice_id, [p])
      }
      continue
    }
    if (!invoicesByJob.has(p.contact_id)) continue
    const list = paymentsByJob.get(p.contact_id)
    if (list) list.push(p)
    else paymentsByJob.set(p.contact_id, [p])
  }
  const out = new Map<string, number>()
  for (const [jobId, list] of invoicesByJob) {
    const due = allocateInvoiceDue({ invoices: list, payments: paymentsByJob.get(jobId) ?? [], contractTotal: contractFor(jobId) })
    for (const [id, owed] of due) out.set(id, owed)
  }
  for (const inv of alone) {
    const due = allocateInvoiceDue({ invoices: [inv], payments: paymentsByInvoice.get(inv.id) ?? [], contractTotal: toCents(inv.amount) / 100 })
    for (const [id, owed] of due) out.set(id, owed)
  }
  return out
}
