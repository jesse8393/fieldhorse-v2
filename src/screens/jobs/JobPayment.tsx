// Log a payment on a job, /jobs/:id/payment (Phase 9, Task 13, D57). It
// took the place of the payment sheet: a receipt log, not a card
// processor. It is the one payment form an invoice's Collect payment opens
// too (PaymentForm, forms-20). Record writes the fh_payments row through
// logPayment, which also closes the job when it is paid in full, and goes
// back to the job; the toast's Undo takes it back (paymentUndo.ts).
//
// What it starts on (flows-ops-m5): with an invoice out and still owed,
// the oldest one, its amount, and the payment saved against it, so the
// invoice's own screen lists it. The job's other open invoices and its
// whole balance are one tap away. With no invoice out, the job's balance,
// as before. It used to start on the whole contract even when only a
// deposit had been billed, and tied the payment to no invoice.
//
// What it starts on is read fresh each time it opens (review of
// flows-ops-m5): the job and its invoices are read again before the form
// shows, so a deposit paid from another phone since this one last looked
// is not offered again, and the whole balance counts that payment. Opening
// on what this phone had kept could seed the form with a paid deposit and
// then save a second one against the job.

import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { logPayment } from '../../lib/stages.ts'
import { knownContractTotal, whereJobPaymentGoes } from '../../lib/invoiceSettlement.ts'
import { invoiceRecordKey } from '../../lib/queries.ts'
import { invoiceAmountDue, jobInvoicesKey, readJobInvoices } from '../../lib/invoices.ts'
import { JobScreenFallback, SharedJobRedirect, invalidateAfterPayment, useJobScreen } from './jobScreen.tsx'
import { receiptKey } from '../invoices/paymentRecovery.ts'
import PaymentForm, { PAYMENT_TITLE, type PaymentFor, type PaymentInput } from '../invoices/PaymentForm.tsx'
import { invoiceTitle } from '../invoices/useInvoiceScreen.ts'
import { takeBackPayment } from '../invoices/paymentUndo.ts'
import { jobPaymentWords } from '../invoices/jobPaymentWords.ts'

// An invoice that has gone out and is not settled. A draft has not been
// sent, so nothing is waiting on it yet.
const OUT = new Set(['sent', 'viewed', 'overdue'])

export default function JobPayment() {
  const { id } = useParams()
  const { data, home, goBack, shared } = useJobScreen(id)
  const queryClient = useQueryClient()
  // The job's invoices, under the key the job page reads them by. A failed
  // read leaves the form on the job's balance, as it was before.
  const invoicesQuery = useQuery({ queryKey: jobInvoicesKey(id), queryFn: () => readJobInvoices(id as string), enabled: !!id })
  // Both reads again on every open, whatever this phone kept; a read that
  // fails leaves what was kept, as before. A read already on its way is
  // waited for, not started twice.
  const [fresh, setFresh] = useState(false)
  useEffect(() => {
    if (!id) return
    let live = true
    void Promise.allSettled([
      queryClient.refetchQueries({ queryKey: ['jobDetail', id], exact: true, type: 'all' }, { cancelRefetch: false }),
      queryClient.refetchQueries({ queryKey: jobInvoicesKey(id), exact: true, type: 'all' }, { cancelRefetch: false })
    ]).then(() => { if (live) setFresh(true) })
    return () => { live = false }
  }, [queryClient, id])
  if (shared) return <SharedJobRedirect home={home} />
  if (!data.contact || data.loading || invoicesQuery.isPending || !fresh) {
    return <JobScreenFallback title={PAYMENT_TITLE} saveLabel="Record payment" data={data.contact && !fresh ? { ...data, loading: true } : data} home={home} />
  }
  const contact = data.contact
  const invoices = invoicesQuery.data ?? []
  // A job with no price has no balance to owe against.
  const contract = knownContractTotal({ amount: contact.amount, changeOrders: data.changeOrders })
  // Saved against the job, it counts toward the open invoices oldest first,
  // as Money, the statement and each invoice's screen read it; the form says
  // where before Record is tapped (flows-ops-x1).
  // Said only while an invoice is out to count it toward.
  const goes = (amount: number) => jobPaymentWords(whereJobPaymentGoes({ invoices, payments: data.payments, contractTotal: contract, amount }))
  // Oldest first (readJobInvoices orders by number), each with what it
  // still owes by the allocator the invoice's own screen and Money use.
  const open: PaymentFor[] = invoices
    .filter((inv) => OUT.has(String(inv.status || '').toLowerCase()))
    .map((inv) => ({ inv, due: invoiceAmountDue({ invoice: inv, contact, payments: data.payments, changeOrders: data.changeOrders, invoices }) }))
    .filter(({ due }) => due > 0)
    .map(({ inv, due }) => ({ key: inv.id, invoiceId: inv.id, owed: due, name: inv.title, noun: 'invoice', label: invoiceTitle(inv) }))
  const whole: PaymentFor = { key: 'job', invoiceId: null, owed: contract == null ? null : Number(data.balance || 0), name: null, noun: 'job', label: 'Whole job balance', goes: open.length > 0 ? goes : undefined }

  async function save(input: PaymentInput) {
    return logPayment(contact, { id: input.id, amount: input.amount, method: input.method, kind: input.kind, reference: input.reference, paid_on: input.paid_on, invoice_id: input.invoiceId })
  }

  async function undo(input: PaymentInput) {
    const paid = invoices.find((inv) => inv.id === input.invoiceId)
    const res = await takeBackPayment({ job: contact, invoice: paid ? { id: paid.id, status: paid.status } : null, paymentId: input.id })
    invalidateAfterPayment(queryClient, contact.id)
    if (paid) void queryClient.invalidateQueries({ queryKey: invoiceRecordKey(paid.id) })
    return res
  }

  return (
    <PaymentForm
      recoveryKey={receiptKey(contact.id)}
      payments={data.payments}
      key={contact.id}
      who={contact.name || ''}
      what={contact.job_title?.trim() || 'this job'}
      backTo={home}
      options={[...open, whole]}
      record={save}
      undo={undo}
      onDone={async () => {
        invalidateAfterPayment(queryClient, contact.id)
        await data.fetchAll()
        goBack()
      }}
    />
  )
}
