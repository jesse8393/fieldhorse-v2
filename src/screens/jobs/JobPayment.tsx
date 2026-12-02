// Log a payment on a job, /jobs/:id/payment (Phase 9, Task 13, D57). It
// took the place of the payment sheet: a receipt log, not a card
// processor. It is the one payment form an invoice's Collect payment opens
// too (PaymentForm, forms-20). The amount starts at the balance; Record
// writes the fh_payments row through logPayment, which also closes the job
// when it is paid in full, and goes back to the job.

import { useQueryClient } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { logPayment } from '../../lib/pipeline.ts'
import { hapticMedium } from '../../lib/haptics.ts'
import { knownContractTotal } from '../../lib/invoiceSettlement.ts'
import { JobScreenFallback, invalidateAfterPayment, useJobScreen } from './jobScreen.tsx'
import PaymentForm, { PAYMENT_TITLE, type PaymentInput } from '../invoices/PaymentForm.tsx'

export default function JobPayment() {
  const { id } = useParams()
  const { data, home, goBack } = useJobScreen(id)
  const queryClient = useQueryClient()
  if (!data.contact || data.loading) return <JobScreenFallback title={PAYMENT_TITLE} saveLabel="Record payment" data={data} home={home} />
  const contact = data.contact
  // A job with no price has no balance to owe against.
  const contract = knownContractTotal({ amount: contact.amount, changeOrders: data.changeOrders })

  async function save(input: PaymentInput) {
    const res = await logPayment(contact, { id: input.id, amount: input.amount, method: input.method, kind: input.kind, reference: input.reference, paid_on: input.paid_on, invoice_id: input.invoiceId })
    // logPayment (lib/pipeline.ts) already shows the one payment toast;
    // a second one here disagreed with it (OPS-08).
    if (!(res && 'error' in res && res.error)) hapticMedium()
    return res
  }

  return (
    <PaymentForm
      key={contact.id}
      who={contact.name || ''}
      what={contact.job_title?.trim() || 'this job'}
      backTo={home}
      options={[{ key: 'job', invoiceId: null, owed: contract == null ? null : Number(data.balance || 0), name: null, noun: 'job' }]}
      record={save}
      onDone={async () => {
        invalidateAfterPayment(queryClient, contact.id)
        await data.fetchAll()
        goBack()
      }}
    />
  )
}
