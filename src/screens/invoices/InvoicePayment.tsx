// Collect payment, /invoices/:id/payment (Phase 9, Task 12, decision D57):
// records what the customer paid on one invoice, in the one payment form
// a job's Log payment opens too (PaymentForm, forms-20). The amount starts
// at what the invoice still owes (the same figure its screen and Money
// show) and the payment is saved against the invoice.
//
// A job's invoice is paid through logPayment (lib/stages.ts), so the job
// settles and auto closes as it always has, with the payment linked to the
// invoice. An invoice with no job is paid through logInvoicePayment
// (lib/invoices.ts): the payment links to the invoice alone and the invoice
// flips to paid once its payments cover it (D62). The form shows the one
// toast, with Undo, which takes the payment back (paymentUndo.ts).

import { useNavigate, useParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { SkeletonRows } from '../../components/fh'
import DataErrorState from '../../components/DataErrorState.tsx'
import CreateShell from '../new/CreateShell.tsx'
import { logInvoicePayment } from '../../lib/invoices.ts'
import { logPayment } from '../../lib/stages.ts'
import { goBackFrom, useInvoiceScreen } from './useInvoiceScreen.ts'
import { invalidateAfterPayment } from '../jobs/jobScreen.tsx'
import { receiptKey } from './paymentRecovery.ts'
import PaymentForm, { PAYMENT_TITLE, type PaymentInput } from './PaymentForm.tsx'
import { takeBackPayment } from './paymentUndo.ts'

export default function InvoicePayment() {
  const { id } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { query, record, figures, refresh } = useInvoiceScreen(id)
  const home = `/invoices/${id}`

  if (query.isError || !record || !figures) {
    return (
      <CreateShell title={PAYMENT_TITLE} saveLabel="Record payment" saveDisabled backTo={home} onSave={() => {}}>
        {query.isError ? (
          <DataErrorState title="Couldn't load this invoice" message="Check your connection and try again." actionLabel="Try again" onRetry={() => void query.refetch()} />
        ) : (
          <SkeletonRows rows={4} label="Loading invoice" />
        )}
      </CreateShell>
    )
  }

  const invoice = record.invoice
  const isVoid = String(invoice.status || '').toLowerCase() === 'void'

  const job = record.job
  const priorPayments = record.payments
  // The status before the payment, which Undo puts back.
  const before = { id: invoice.id, status: invoice.status }

  async function save(input: PaymentInput) {
    return job
      ? await logPayment(job as never, { id: input.id, amount: input.amount, method: input.method, kind: input.kind, reference: input.reference, paid_on: input.paid_on, invoice_id: invoice.id })
      : await logInvoicePayment(invoice, { id: input.id, amount: input.amount, method: input.method, kind: input.kind, reference: input.reference, paid_on: input.paid_on, priorPayments })
  }

  async function undo(input: PaymentInput) {
    const res = await takeBackPayment({ job: job as never, invoice: before, paymentId: input.id })
    refresh()
    invalidateAfterPayment(queryClient, job?.id ?? null)
    return res
  }

  return (
    <PaymentForm
      recoveryKey={receiptKey(invoice.contact_id, invoice.id)}
      payments={priorPayments}
      key={invoice.id}
      who={figures.to.name}
      what={figures.title}
      backTo={home}
      options={[{ key: invoice.id, invoiceId: invoice.id, owed: figures.due, name: invoice.title, noun: 'invoice', label: figures.title }]}
      // A void invoice takes no money (M-23).
      blocked={isVoid ? 'This invoice is void, so it cannot take a payment.' : undefined}
      record={save}
      undo={undo}
      onDone={() => {
        refresh()
        invalidateAfterPayment(queryClient, job?.id ?? null)
        // Back to the invoice this screen was opened from, so one Back there
        // leaves it (OPS-11); a replace left a second copy in the history.
        goBackFrom(navigate, home)
      }}
    />
  )
}
