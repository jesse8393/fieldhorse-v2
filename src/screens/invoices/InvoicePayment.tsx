import { createUuid } from '../../lib/uuid.ts'
// Collect payment, /invoices/:id/payment (Phase 9, Task 12, decision D57):
// the screen that records what the customer paid on one invoice. A receipt
// log, not a card processor. The amount is prefilled with what the invoice
// still owes (the same figure its screen and Money show); method, kind, a
// reference and the date follow; the one gold button records it and
// returns to the invoice.
//
// A job's invoice is paid through logPayment (lib/pipeline.ts), so the job
// settles and auto closes as it always has, with the payment linked to the
// invoice. An invoice with no job is paid through logInvoicePayment
// (lib/invoices.ts): the payment links to the invoice alone and the invoice
// flips to paid once its payments cover it (D62).

import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import { Button, Field, IconButton, SkeletonRows, formatMoney } from '../../components/fh'
import PaymentClassification, { PAYMENT_METHODS } from '../../components/PaymentClassification.tsx'
import DataErrorState from '../../components/DataErrorState.tsx'
import { logInvoicePayment } from '../../lib/invoices.ts'
import { logPayment } from '../../lib/pipeline.ts'
import { todayYmd } from '../../lib/dates.ts'
import { hapticTap } from '../../lib/haptics.ts'
import { toastError, toastSuccess } from '../../lib/toast.ts'
import { goBackFrom, useInvoiceScreen } from './useInvoiceScreen.ts'
import { invalidateAfterPayment } from '../jobs/jobScreen.tsx'
import { useQueryClient } from '@tanstack/react-query'
import './invoices.css'
import { moneyInput } from '../new/CreateShell.tsx'
import { toCents } from '../../lib/cents.ts'
import { plainError } from '../../lib/serviceErrors.ts'

// A dollar amount for the editable input without stranding cents: a
// $4,999.50 balance prefills as "4999.50", not "5000". Whole amounts drop
// the ".00".
function amountInput(n: number): string {
  if (!(n > 0)) return ''
  return Number.isInteger(n) ? String(n) : n.toFixed(2)
}

export default function InvoicePayment() {
  const { id } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { query, record, figures, refresh } = useInvoiceScreen(id)
  const titleRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => { titleRef.current?.focus({ preventScroll: true }) }, [])

  const [amount, setAmount] = useState<string | null>(null)
  const [method, setMethod] = useState('check')
  const [kind, setKind] = useState('other')
  const [reference, setReference] = useState('')
  const [paidOn, setPaidOn] = useState(() => todayYmd())
  const [saving, setSaving] = useState(false)
  // One id for the life of this form (DATA-15): a retry after a lost
  // answer, even with a field changed, updates that payment instead of
  // recording a second one.
  const [paymentId] = useState(createUuid)

  const isVoid = String(record?.invoice?.status || '').toLowerCase() === 'void'
  const shownAmount = amount ?? (figures ? amountInput(figures.due) : '')
  // A reference only counts while its field shows (OPS-15): a check number
  // typed before switching to cash is not sent.
  const referenceShown = method !== 'cash' && method !== 'other'
  const futureDate = paidOn > todayYmd()
  const numeric = Number(shownAmount) || 0
  const valid = shownAmount !== '' && Number.isFinite(numeric) && numeric > 0
  const back = () => goBackFrom(navigate, `/invoices/${id}`)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!record || saving) return
    // A void invoice takes no money (M-23).
    if (isVoid) {
      toastError('This invoice is void', 'It cannot take a payment.')
      return
    }
    if (!valid) {
      toastError('Enter an amount', 'Amount must be greater than zero.')
      return
    }
    setSaving(true)
    try {
      const res = record.job
        ? await logPayment(record.job as never, { id: paymentId, amount: numeric, method, kind, reference: referenceShown ? reference : '', paid_on: paidOn, invoice_id: record.invoice.id })
        : await logInvoicePayment(record.invoice, { id: paymentId, amount: numeric, method, kind, reference: referenceShown ? reference : '', paid_on: paidOn, priorPayments: record.payments })
      if (res && 'error' in res && res.error) throw new Error((res.error as { message?: string }).message || 'save failed')
      hapticTap()
      if ((res as { statusError?: unknown })?.statusError) toastError('Invoice status not updated', 'The payment is saved, but the invoice status did not update. Open the invoice to check it.')
      // A job's payment goes through logPayment (lib/pipeline.ts), which
      // shows its own toast; only an invoice with no job needs one here.
      if (!record.job) toastSuccess('Payment recorded', `${formatMoney(numeric)}, ${PAYMENT_METHODS.find((m) => m.value === method)?.label || 'Payment'}`)
      refresh()
      invalidateAfterPayment(queryClient, record.job?.id ?? null)
      // Back to the invoice this screen was opened from, so one Back there
      // leaves it (OPS-11); a replace left a second copy in the history.
      goBackFrom(navigate, `/invoices/${record.invoice.id}`)
    } catch (err) {
      toastError("Couldn't record payment", plainError(err, 'The payment was not recorded. Check the amount and kind, then try again.', { kept: true }))
      setSaving(false)
    }
  }

  const header = (
    <header className="fhinv-head">
      <IconButton aria-label="Back" icon={ChevronLeft} variant="plain" size={44} onClick={back} />
      <h1 className="fhinv-title" ref={titleRef} tabIndex={-1}>Collect payment</h1>
    </header>
  )

  if (query.isError) {
    return (
      <div className="v3-screen fhinv">
        {header}
        <div className="fhinv-state">
          <DataErrorState title="Couldn't load this invoice" message="Check your connection and try again." actionLabel="Try again" onRetry={() => void query.refetch()} />
        </div>
      </div>
    )
  }
  if (!record || !figures) {
    return (
      <div className="v3-screen fhinv">
        {header}
        <div className="fhinv-state"><SkeletonRows rows={4} label="Loading invoice" /></div>
      </div>
    )
  }

  const who = figures.to.name || 'the customer'
  return (
    <div className="v3-screen fhinv" data-build-screen="InvoicePayment">
      {header}
      <p className="fhinv-intro">
        {`Log what ${who} paid on ${figures.title}. This records the receipt; it does not charge a card.`}
      </p>
      <form className="fhinv-form" onSubmit={(e) => void submit(e)}>
        <Field
          id="fhinv-pay-amount"
          label="Amount"
          money
          inputMode="decimal"
          autoComplete="off"
          value={shownAmount}
          disabled={saving}
          helper={isVoid
            ? 'This invoice is void, so it cannot take a payment.'
            : figures.due > 0
              ? (toCents(numeric) > toCents(figures.due)
                  ? `This is more than the ${formatMoney(figures.due)} still owed on this invoice.`
                  : `${formatMoney(figures.due)} still owed on this invoice.`)
              : 'Nothing is owed on this invoice.'}
          onChange={(e) => setAmount(moneyInput(e.target.value))}
        />
        <PaymentClassification method={method} kind={kind} onMethodChange={setMethod} onKindChange={setKind} disabled={saving} />
        {referenceShown && (
          <Field
            label={method === 'check' ? 'Check number' : method === 'card' ? 'Last 4 or receipt' : 'Reference'}
            value={reference}
            disabled={saving}
            placeholder="Optional"
            onChange={(e) => setReference(e.target.value)}
          />
        )}
        <Field label="Paid on" type="date" value={paidOn} disabled={saving} helper={futureDate ? 'This date is in the future.' : undefined} onChange={(e) => setPaidOn(e.target.value)} />
        <div className="fhinv-form__save">
          <Button type="submit" variant="primary" size="lg" block loading={saving} disabled={!valid || isVoid}>
            {valid ? `Record ${formatMoney(numeric)}` : 'Record payment'}
          </Button>
        </div>
      </form>
    </div>
  )
}
