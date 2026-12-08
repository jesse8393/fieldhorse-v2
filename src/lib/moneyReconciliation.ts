import type { InvoicesBundle } from './queries.ts'
import type { JobBalanceRow } from '../screens/money/types.ts'
import { knownInvoices, classifyInvoice } from './moneyView.ts'
import { amountsDueByInvoice, knownContractTotal } from './invoiceSettlement.ts'
import { toCents, fromCents, sumCents } from './cents.ts'
import { invoiceReference } from './invoiceReference.ts'

export type ReconciliationRow = { id: string; title: string; detail: string; amount: number; to: string }
export type ReconciliationGroup = { id: string; label: string; explanation: string; rows: ReconciliationRow[]; total: number }
const cents = (value: number) => Math.round(value * 100)

/** Buckets sum the exact rows they open. Contract balances and receivables overlap and are never added together. */
export function buildMoneyReconciliation(bundle: InvoicesBundle, balances: JobBalanceRow[], now: Date, companyName?: string | null): ReconciliationGroup[] {
  const groups: ReconciliationGroup[] = [
    { id: 'receivables', label: 'Due on invoices', explanation: 'What sent invoices still ask for, after the payments applied to them. Drafts, paid and void invoices excluded. Includes invoices billed directly to customers.', rows: [], total: 0 },
    { id: 'overdue', label: 'Overdue', explanation: 'The part due on invoices whose due day has ended. Due today is not overdue.', rows: [], total: 0 },
    { id: 'unbilled', label: 'Not invoiced yet', explanation: 'Contract plus approved changes less sent or paid invoices and money collected without one. A draft is not invoiced yet. This is planned billing, not a collection balance.', rows: [], total: 0 },
    { id: 'drafts', label: 'Draft invoice value', explanation: 'Unsent invoice face amounts, including drafts older than the main invoice list. Review drafts before sending. A draft is still part of what is not invoiced yet.', rows: [], total: 0 },
    { id: '0-30', label: 'Balance: up to 30 days', explanation: 'Contract less payments by reference age. Oldest open invoice due or issue date, otherwise job creation date. This is not invoice delinquency.', rows: [], total: 0 },
    { id: '31-60', label: 'Balance: 31 to 60 days', explanation: 'Contract less payments, using the same reference date as Job balances. This includes work not yet invoiced.', rows: [], total: 0 },
    { id: '60+', label: 'Balance: over 60 days', explanation: 'Contract less payments, using the same reference date as Job balances. This includes work not yet invoiced.', rows: [], total: 0 }
  ]
  const byId = new Map(groups.map(g => [g.id, g]))
  const jobs = new Map(bundle.jobs.map(j => [j.id, j]))
  const invoices = knownInvoices(bundle)
  const due = amountsDueByInvoice({ invoices, payments: bundle.payments, contractFor: id => {
    const job = jobs.get(id)
    return job ? knownContractTotal({ amount: job.amount, changeOrders: bundle.changeOrders.filter(c => c.contact_id === id) }) : null
  } })
  for (const invoice of invoices) {
    const full = bundle.invoices.find(i => i.id === invoice.id) ?? bundle.openInvoices?.find(i => i.id === invoice.id)
    const job = invoice.contact_id ? jobs.get(invoice.contact_id) : undefined
    const standing = classifyInvoice(invoice, due.get(invoice.id), now)
    const row: ReconciliationRow = { id: invoice.id, title: job?.name || full?.fh_clients?.name || 'Customer invoice', detail: [invoiceReference(invoice, companyName), full?.title || job?.job_title].filter(Boolean).join(' · '), amount: standing.owed, to: `/invoices/${invoice.id}` }
    if (standing.issued && standing.owed > 0) {
      byId.get('receivables')!.rows.push(row)
      if (standing.status === 'overdue') byId.get('overdue')!.rows.push(row)
    }
    if (standing.status === 'draft') byId.get('drafts')!.rows.push({ ...row, amount: Number(invoice.amount) || 0 })
  }
  for (const row of balances) {
    if (!row.isOutstanding) continue
    byId.get(row.bucket)?.rows.push({ id: row.job.id, title: row.job.name || 'Job', detail: row.job.job_title || 'Balance', amount: row.balance, to: `/jobs/${row.job.id}?tab=financials` })
  }
  for (const job of bundle.jobs) {
    if (job.stage === 'lost') continue
    const contract = knownContractTotal({ amount: job.amount, changeOrders: bundle.changeOrders.filter(c => c.contact_id === job.id) })
    if (contract == null) continue
    const issuedCents = sumCents(invoices.filter(i => i.contact_id === job.id && !['draft', 'void'].includes(String(i.status))), i => i.amount)
    // Money collected counts as billed too (M-18): a job paid in full
    // through Log payment, with no invoice rows, has nothing left to
    // issue. Payments mostly pay the issued invoices, so the larger of the
    // two is what the customer has already been billed for.
    const collectedCents = sumCents(bundle.payments.filter(p => p.contact_id === job.id), p => p.amount)
    const unissued = fromCents(Math.max(0, toCents(contract) - Math.max(issuedCents, collectedCents)))
    if (unissued > 0) byId.get('unbilled')!.rows.push({ id: job.id, title: job.name || 'Job', detail: job.job_title || 'Not invoiced yet', amount: unissued, to: `/jobs/${job.id}?tab=financials` })
  }
  for (const group of groups) group.total = group.rows.reduce((sum, row) => sum + cents(row.amount), 0) / 100
  return groups
}
