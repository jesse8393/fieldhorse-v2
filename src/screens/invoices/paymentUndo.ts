// Undo after a payment is recorded (flows-ops-m3). One tap saved a
// payment, marked its invoice paid and could close the job, and the toast
// had no way back: the only repair was three taps deep on the job's
// Contract balance. Undo takes that payment back, as that delete does,
// and returns what the payment changed to where it was.
//
// A job's payment is deleted through deletePayment (lib/stages.ts), which
// reopens an invoice the payment had paid off and a job it had closed.
// Recording a payment on a draft marked the draft sent (logPayment), so
// taking it back makes it a draft again. An invoice with no job is put
// back to the status it had before the payment marked it paid.

import { supabase } from '../../lib/supabase.ts'
import { deletePayment } from '../../lib/stages.ts'
import { retryOnce } from '../../lib/invoices.ts'

type Job = Parameters<typeof deletePayment>[0]

export type TakenBack = {
  error: unknown
  /** An invoice the payment had settled is owed again. */
  reopenedInvoice: boolean
  /** A job the payment had closed is open again. */
  reopenedJob: boolean
  /** The payment is gone, but a status could not be put back. */
  statusError?: unknown
}

export async function takeBackPayment({ job, invoice, paymentId }: {
  job: Job | null
  /** The invoice the payment was saved against, with its status before the payment. */
  invoice: { id: string; status: string | null } | null
  paymentId: string
}): Promise<TakenBack> {
  if (job) {
    const res = await deletePayment(job, paymentId)
    if (res.error) return { error: res.error, reopenedInvoice: false, reopenedJob: false }
    let statusError = res.statusError
    let reopenedInvoice = res.reopenedInvoices.length > 0
    if (!statusError && invoice && invoice.status === 'draft') {
      const { data, error } = await retryOnce(() => supabase.from('fh_invoices')
        .update({ status: 'draft' }).eq('id', invoice.id).eq('status', 'sent').select('id'))
      if (error) statusError = statusError || error
      else if (data?.length) reopenedInvoice = true
    }
    return { error: null, reopenedInvoice, reopenedJob: res.reopenedJob, statusError }
  }
  if (!invoice) return { error: new Error('This payment is not linked to a job or an invoice.'), reopenedInvoice: false, reopenedJob: false }

  // By its id on this invoice, with the row asked back: an empty answer
  // means nothing was removed, and that is said, not passed over.
  const { data: removed, error } = await supabase.from('fh_payments')
    .delete().eq('id', paymentId).eq('invoice_id', invoice.id).select('id')
  if (error) return { error, reopenedInvoice: false, reopenedJob: false }
  if (!removed?.length) {
    return { error: new Error('This payment was not removed. It may have been removed already, or you may not have access to it.'), reopenedInvoice: false, reopenedJob: false }
  }
  const before = String(invoice.status || '')
  if (!before || before === 'paid' || before === 'void') return { error: null, reopenedInvoice: false, reopenedJob: false }
  // Only a paid mark this payment made is undone: an invoice that was
  // already paid, or was changed since, is left alone.
  const { data: moved, error: statusError } = await retryOnce(() => supabase.from('fh_invoices')
    .update({ status: before }).eq('id', invoice.id).eq('status', 'paid').select('id'))
  return { error: null, reopenedInvoice: !statusError && (moved?.length ?? 0) > 0, reopenedJob: false, statusError: statusError || undefined }
}
