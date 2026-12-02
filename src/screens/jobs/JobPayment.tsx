import { createUuid } from '../../lib/uuid.ts'
// Log a payment on a job, /jobs/:id/payment (Phase 9, Task 13, D57). It
// took the place of the payment sheet: a receipt log, not a card
// processor. The amount starts at the balance; one tap on Record writes
// the fh_payments row through logPayment, which also closes the job when
// it is paid in full, and goes back to the job.

import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { Field } from '../../components/fh'
import CreateShell, { moneyInput } from '../new/CreateShell.tsx'
import PaymentClassification from '../../components/PaymentClassification.tsx'
import { logPayment } from '../../lib/pipeline.ts'
import { toastError } from '../../lib/toast.ts'
import { hapticMedium } from '../../lib/haptics.ts'
import { todayYmd } from '../../lib/dates.ts'
import { JobScreenFallback, invalidateAfterPayment, money, useJobScreen } from './jobScreen.tsx'
import { useQueryClient } from '@tanstack/react-query'
import { plainError } from '../../lib/serviceErrors.ts'

// The balance as typed text without stranding cents: $4,999.50 prefills
// as 4999.50, a whole amount drops the .00.
function amountInput(n: unknown) {
  const v = Number(n || 0)
  if (!(v > 0)) return ''
  return Number.isInteger(v) ? String(v) : v.toFixed(2)
}

export default function JobPayment() {
  const { id } = useParams()
  const { data, home, goBack } = useJobScreen(id)
  if (!data.contact || data.loading) return <JobScreenFallback title="Log payment" saveLabel="Record payment" data={data} home={home} />
  return <PaymentForm key={data.contact.id} data={data} goBack={goBack} home={home} />
}

function PaymentForm({ data, goBack, home }: { data: ReturnType<typeof useJobScreen>['data']; goBack: () => void; home: string }) {
  // The parent renders this form only once the job is in.
  const contact = data.contact as NonNullable<typeof data.contact>
  const balance = Number(data.balance || 0)
  const [amount, setAmount] = useState(() => amountInput(balance))
  const [method, setMethod] = useState('check')
  const [kind, setKind] = useState('other')
  const [reference, setReference] = useState('')
  const [paidOn, setPaidOn] = useState(() => todayYmd())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | undefined>()
  // A missing amount is the amount field's error, so the field says it (A11Y-08).
  const [amountError, setAmountError] = useState<string | undefined>()
  const queryClient = useQueryClient()
  // One id for the life of this form (DATA-15): a retry after a lost
  // answer, even with a field changed, updates that payment instead of
  // recording a second one. Leaving the screen ends the form.
  const [paymentId] = useState(createUuid)

  const numeric = Number(amount) || 0
  const overage = numeric > balance

  async function save() {
    if (saving) return
    if (!Number.isFinite(numeric) || numeric <= 0) {
      setAmountError('Enter an amount above zero.')
      return
    }
    setSaving(true)
    setError(undefined)
    try {
      const res = await logPayment(contact, { id: paymentId, amount: numeric, method, kind, reference, paid_on: paidOn })
      // The database's answer is thrown as it is, so its code still sorts it.
      if (res && (res as { error?: unknown }).error) throw (res as { error: unknown }).error
      // logPayment (lib/pipeline.ts) already shows the one payment toast;
      // a second one here disagreed with it (OPS-08).
      hapticMedium()
      if ((res as { statusError?: unknown })?.statusError) toastError('Invoice status not updated', 'The payment is saved, but the invoice status did not update. Open the invoice to check it.')
      invalidateAfterPayment(queryClient, contact.id)
      await data.fetchAll()
      goBack()
    } catch (e) {
      // Once, on the line above Record, in plain words (raw-errors-4).
      setError(plainError(e, 'The payment was not recorded. Check the amount and kind, then try again.', { kept: true, lead: true }))
      setSaving(false)
    }
  }

  return (
    <CreateShell
      title="Log payment"
      saveLabel={numeric > 0 ? `Record ${money(numeric)}` : 'Record payment'}
      saving={saving}
      error={error}
      backTo={home}
      onSave={save}
    >
      <p className="fhja-lede">
        {contact.name ? `A payment ${contact.name} already made.` : 'A payment already made on this job.'} This records the receipt; it does not charge a card.
      </p>
      <Field
        label="Amount"
        money
        disabled={saving}
        inputMode="decimal"
        placeholder="0.00"
        value={amount}
        helper={balance > 0 ? `Balance ${money(balance)}${overage ? ', this is more than the balance' : ''}` : 'No outstanding balance'}
        error={amountError}
        onChange={(e) => { setAmount(moneyInput(e.target.value)); setError(undefined); setAmountError(undefined) }}
      />
      <PaymentClassification method={method} kind={kind} onMethodChange={setMethod} onKindChange={setKind} disabled={saving} />
      {method !== 'cash' && method !== 'other' && (
        <Field
          label={method === 'check' ? 'Check number' : method === 'card' ? 'Last 4 or receipt' : 'Reference'}
          value={reference}
          disabled={saving}
          placeholder={method === 'check' ? '1234' : 'Optional'}
          autoComplete="off"
          onChange={(e) => setReference(e.target.value)}
        />
      )}
      <Field disabled={saving} label="Paid on" type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
    </CreateShell>
  )
}
