// When Money has nothing to show (craft-phone-m3). A company with no job,
// no invoice of any status, no payment and no quote waiting on approval
// would see a vault card of $0.00, $0.00 links and None yet: instead both
// Money screens show one empty state with New invoice.

import type { InvoicesBundle } from '../../lib/queries.ts'

export function moneyHasNoRecords(bundle: InvoicesBundle | undefined | null, waitingQuotes: number): boolean {
  if (!bundle) return false
  const invoices = bundle.invoices.length + (bundle.openInvoices?.length ?? 0) + (bundle.settledInvoices?.length ?? 0)
  return bundle.jobs.length === 0 && invoices === 0 && bundle.payments.length === 0 && waitingQuotes === 0
}
