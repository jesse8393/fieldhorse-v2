// Where a payment logged against the whole job goes, in words, under its
// amount before Record is tapped (flows-ops-x1). The money is not tied to
// an invoice when it is saved; Money, the statement and the invoice's own
// screen count it toward the job's open invoices, oldest first
// (whereJobPaymentGoes in lib/invoiceSettlement.ts), so the form says so.

import { moneyExact } from '../../lib/format.ts'

type Placed = { invoice: { title?: string | null; sequence_number?: number | null; status?: string | null }; amount: number; left: number }

function nameOf(invoice: Placed['invoice']): string {
  const title = String(invoice.title || '').trim() || `Invoice #${invoice.sequence_number ?? ''}`.trim()
  return String(invoice.status || '').toLowerCase() === 'draft' ? `the draft ${title}` : title
}

/**
 * "Counts toward Deposit, leaving $7,540.00 owed on it." or "Pays Deposit
 * in full. The other $2,460.00 counts toward work not invoiced yet." Empty
 * for no amount.
 */
export function jobPaymentWords({ invoices, rest }: { invoices: Placed[]; rest: number }): string {
  const parts: string[] = []
  invoices.forEach((p, i) => {
    const name = nameOf(p.invoice)
    const verb = p.left > 0.005
      ? `${i === 0 ? 'Counts' : 'then counts'} toward ${name}, leaving ${moneyExact(p.left)} owed on it`
      : `${i === 0 ? 'Pays' : 'then pays'} ${name} in full`
    parts.push(verb)
  })
  const placed = parts.length ? `${parts.join(', ')}.` : ''
  if (rest <= 0.005) return placed
  if (!placed) return 'No invoice is open, so it counts toward work not invoiced yet.'
  return `${placed} The other ${moneyExact(rest)} counts toward work not invoiced yet.`
}
