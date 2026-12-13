import { fromCents, toCents } from './cents.ts'
import { parseDateOnly } from './dates.ts'

type Invoice = { status?: string | null; amount?: number | string | null; issued_at?: string | null; created_at?: string | null }
type Payment = { amount?: number | string | null; paid_on?: string | null; created_at?: string | null }
const ISSUED = new Set(['sent', 'viewed', 'overdue', 'paid'])

/** A reporting period can end in the future; receipts stop at today's end. */
export function paymentsReceivedInPeriod(payments: Payment[], start: Date, end: Date, now = new Date()) {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  const cutoff = end < tomorrow ? end : tomorrow
  return fromCents(payments.reduce((sum, payment) => {
    const when = parseDateOnly(payment.paid_on || payment.created_at)
    return when && when >= start && when < cutoff ? sum + toCents(payment.amount) : sum
  }, 0))
}

/** Invoice face amounts and received payments have independent date bases. */
export function financialYearSummary(invoices: Invoice[], payments: Payment[], now = new Date()) {
  const start = new Date(now.getFullYear(), 0, 1)
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  const inYear = (raw: string | null | undefined) => {
    const date = parseDateOnly(raw)
    return date != null && date >= start && date < tomorrow
  }
  const issued = fromCents(invoices.reduce((sum, invoice) => {
    if (!ISSUED.has(String(invoice.status).toLowerCase()) || !inYear(invoice.issued_at || invoice.created_at)) return sum
    return sum + toCents(invoice.amount)
  }, 0))
  const received = paymentsReceivedInPeriod(payments, start, tomorrow, now)
  return { issued, received }
}

export type RevenueMonth = { label?: string; month?: string; period?: string; partial?: boolean; value?: number; amount?: number; total?: number }
export const revenueMonthValue = (row: RevenueMonth) => Number(row.value ?? row.amount ?? row.total ?? 0)

export function completedMonthComparison(months: RevenueMonth[]) {
  const complete = months.filter((m) => !m.partial)
  const latest = complete.at(-1)
  const previous = complete.at(-2)
  if (!latest || !previous) return { amount: null, label: 'Not enough complete months' }
  return {
    amount: fromCents(toCents(revenueMonthValue(latest)) - toCents(revenueMonthValue(previous))),
    label: `${latest.period || latest.label || latest.month} versus ${previous.period || previous.label || previous.month}`
  }
}

// Use calendar dates for payment timing. A quote sent one evening and
// paid the following morning took one day, even across a clock change.
export function receiptTiming(
  payments: (Payment & { contact_id?: string | null; kind?: string | null })[],
  jobs: { id: string; quote_sent_at?: string | null }[],
  now: Date
) {
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000
  const today = day(now)
  const sent = new Map<string, number>()
  for (const job of jobs) {
    const date = parseDateOnly(job.quote_sent_at)
    if (date) sent.set(job.id, day(date))
  }
  let retainage = 0
  const lags = new Map<string, number>()
  for (const p of payments) {
    const date = parseDateOnly(p.paid_on || p.created_at)
    if (!date || day(date) > today) continue
    const cents = toCents(p.amount)
    if (p.kind === 'retainage') retainage += cents
    if (!p.contact_id || cents <= 0) continue
    const anchor = sent.get(p.contact_id)
    if (anchor == null) continue
    const lag = day(date) - anchor
    if (lag >= 0 && lag < (lags.get(p.contact_id) ?? Infinity)) lags.set(p.contact_id, lag)
  }
  const sum = Array.from(lags.values()).reduce((a, b) => a + b, 0)
  return {
    retainage: fromCents(retainage),
    lag: lags.size ? { avg: Math.round(sum / lags.size), sample: lags.size } : null
  }
}
