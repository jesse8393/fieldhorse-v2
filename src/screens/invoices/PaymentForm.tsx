import { pendingReceipt, storeReceipt, forgetReceipt } from './paymentRecovery.ts'
import { createUuid } from '../../lib/uuid.ts'
// The one payment form (forms-20). A job's Log payment (/jobs/:id/payment)
// and an invoice's Collect payment (/invoices/:id/payment) open it, so it
// has one title, the same fields in the same order and the same rules
// wherever it is opened from. Each route says who paid, for what, how much
// is owed, and how the payment is saved and where to go after; this form
// does the rest.
//
// A receipt log, not a card processor. The amount starts at what is owed;
// Method and Kind are chips, Method on the one this phone used last and
// Kind on what the invoice's name says it is (flows-ops-13); a reference
// shows only for a method that has one; the date is today. A job with an
// invoice out starts on that invoice and saves the payment against it,
// with the whole job balance one tap away (flows-ops-m5).
//
// The gold button stays live: tapping it with no amount, or on an invoice
// that cannot take money, says why on the Amount field and moves there
// (forms-8), where a grey button used to say nothing.
//
// Record stays on the first screen from both doors, on a phone and on a
// desktop (review of forms-20 and flows-ops-13): one short line says who
// paid, Method is one row of chips, the reference and the date share a
// row, and Kind, which starts on what the invoice name says, is one line
// with Change, which opens its chips in place.
//
// An amount over what is owed (one extra zero) is not saved on one tap
// (flows-ops-m3): the line under Amount says by how much, in the warning
// colour, and the button asks for a second tap, as a destructive action
// does. After a save, the toast offers Undo, which takes the payment back
// and reopens what it settled (paymentUndo.ts).

import { useEffect, useId, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { Button, Field, Icon } from '../../components/fh'
import CreateShell, { moneyInput } from '../new/CreateShell.tsx'
import { PAYMENT_KINDS, PAYMENT_METHODS, PaymentChoices } from '../../components/PaymentClassification.tsx'
import { parseDateOnly, todayYmd } from '../../lib/dates.ts'
import { moneyExact } from '../../lib/format.ts'
import { fromCents, toCents } from '../../lib/cents.ts'
import { toastError, toastSuccess, toastUndo } from '../../lib/toast.ts'
import { hapticSuccess } from '../../lib/haptics.ts'
import { useSecondTap } from '../../lib/secondTap.ts'
import { plainError } from '../../lib/serviceErrors.ts'
import { kindFromTitle, receiptDateError, rememberMethod, rememberedMethod } from './paymentDefaults.ts'
import type { TakenBack } from './paymentUndo.ts'
import './invoices.css'

/** The form's one title, whichever door opened it. */
export const PAYMENT_TITLE = 'Collect payment'

/** What one payment is for: an invoice, or the job as a whole. */
export type PaymentFor = {
  key: string
  /** The invoice the payment is saved against; null for the job as a whole. */
  invoiceId: string | null
  /** What is still owed on it, or null when nothing is known (a job with no price). */
  owed: number | null
  /** The invoice's name, which sets where Kind starts (flows-ops-13); null for the job. */
  name: string | null
  /** "invoice" or "job", for the line under Amount. */
  noun: 'invoice' | 'job'
  /** How the choice reads when there is more than one, such as the invoice's title. */
  label: string
  /**
   * For the whole job: where an amount would go, in words, said under the
   * amount before Record (flows-ops-x1). Money logged against the job counts
   * toward its open invoices, oldest first.
   */
  goes?: (amount: number) => string
}

export type PaymentInput = {
  id: string
  amount: number
  method: string
  kind: string
  reference: string
  paid_on: string
  invoiceId: string | null
}

/** The save's answer: the database's error, a status left unwritten, and whether the job closed. */
export type PaymentResult = { error?: unknown; statusError?: unknown; closed?: boolean } | null | undefined

/** A dollar amount for the input without stranding cents: 4999.50, and 5000 for a whole amount. */
export function amountInput(n: unknown): string {
  const v = Number(n || 0)
  if (!(v > 0)) return ''
  return Number.isInteger(v) ? String(v) : v.toFixed(2)
}

export default function PaymentForm({ who, what, backTo, options, blocked, record, undo, onDone, recoveryKey, payments }: {
  recoveryKey: string
  payments: { id: string }[]
  /** Who paid, such as the customer's name. */
  who: string
  /** What they paid on, such as the invoice's or the job's title. */
  what: string
  /** Where Back goes when there is no history. */
  backTo: string
  /** What the payment can be for; the first is where the form starts. */
  options: PaymentFor[]
  /** Why this form cannot take a payment at all, such as a void invoice. */
  blocked?: string
  /** Saves the payment; answers with the database's error, if any. */
  record: (input: PaymentInput) => Promise<PaymentResult>
  /** Takes a saved payment back, for the toast's Undo, and refreshes what showed it. */
  undo: (input: PaymentInput) => Promise<TakenBack>
  /** After a save lands: refresh and leave. */
  onDone: () => void | Promise<void>
}) {
  const [pending, setPending] = useState(() => pendingReceipt(recoveryKey))
  const recovered = pending && options.find(option => option.invoiceId === pending.invoiceId)
  const confirmed = !!pending && payments.some(payment => payment.id === pending.id)
  const unavailable = !!pending && (!recovered || confirmed)
  const discard = useSecondTap()
  const [forKey, setForKey] = useState(() => recovered?.key ?? options[0]?.key ?? '')
  const target = options.find((o) => o.key === forKey) ?? options[0] ?? null
  const [amount, setAmount] = useState(() => amountInput(pending?.amount ?? target?.owed))
  const [method, setMethod] = useState(() => pending?.method ?? rememberedMethod())
  const startKind = kindFromTitle(target?.name)
  const [kind, setKind] = useState(pending?.kind ?? startKind)
  // Kind is one line until Change opens its chips; then the chosen one takes focus.
  const [kindOpen, setKindOpen] = useState(false)
  const kindChip = useRef<HTMLButtonElement>(null)
  const kindLabelId = useId()
  useEffect(() => { if (kindOpen) kindChip.current?.focus() }, [kindOpen])
  const [reference, setReference] = useState(pending?.reference ?? '')
  const today = todayYmd()
  const [paidOn, setPaidOn] = useState(pending?.paid_on ?? today)
  const dateError = receiptDateError(paidOn, today)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | undefined>()
  // A missing amount is the amount field's error, so the field says it (A11Y-08).
  const [amountError, setAmountError] = useState<string | undefined>()
  const [paymentId, setPaymentId] = useState(() => pending?.id ?? createUuid())
  function startFresh() {
    forgetReceipt(recoveryKey, paymentId)
    setPending(null)
    setPaymentId(createUuid())
    setReference('')
    setPaidOn(today)
    setMethod(rememberedMethod())
    setKindOpen(false)
    if (options[0]) pick(options[0])
  }
  // More than is owed takes a second tap on the same button.
  const overTap = useSecondTap()

  const numeric = Number(amount) || 0
  // A reference only counts while its field shows (OPS-15): a check number
  // typed before switching to cash is not sent.
  const referenceShown = method !== 'cash' && method !== 'other'
  const owed = target?.owed ?? null
  const noun = target?.noun ?? 'job'
  const over = owed != null && numeric > 0 && toCents(numeric) > toCents(owed)

  const kindLabel = PAYMENT_KINDS.find((k) => k.value === kind)?.label || 'Other'
  // Kind still on what the invoice's name says (flows-ops-13).
  const kindFromName = startKind !== 'other' && kind === startKind

  const nothingOwed = `Nothing is owed on this ${noun}.`
  // Where money on the whole job goes, said before Record (flows-ops-x1).
  const goesWords = numeric > 0 ? target?.goes?.(numeric) || '' : ''
  const helper = blocked
    ? blocked
    : owed == null
      ? undefined
      : over
        ? (
            <span className="fhpay-warn">
              {owed <= 0 ? nothingOwed : `${moneyExact(fromCents(toCents(numeric) - toCents(owed)))} more than the ${moneyExact(owed)} still owed on this ${noun}.`}
            </span>
          )
        : owed <= 0
          ? nothingOwed
          : goesWords
            ? <><span>{`${moneyExact(owed)} still owed on this ${noun}.`}</span>{' '}<span>{goesWords}</span></>
            : `${moneyExact(owed)} still owed on this ${noun}.`

  // Picking what the payment is for starts the amount and Kind over from it.
  function pick(option: PaymentFor) {
    overTap.disarm()
    setForKey(option.key)
    setAmount(amountInput(option.owed))
    setKind(kindFromTitle(option.name))
    setError(undefined)
    setAmountError(undefined)
  }

  async function save() {
    if (saving || unavailable) return
    if (blocked) {
      setAmountError(blocked)
      return
    }
    if (!Number.isFinite(numeric) || numeric <= 0) {
      setAmountError('Enter an amount above zero.')
      return
    }
    if (dateError) return
    // The first tap on an amount over what is owed arms the button; the
    // second, while it waits and not part of a double tap, records it.
    if (over) {
      overTap.tap(() => { void commit() })
      return
    }
    await commit()
  }

  async function commit() {
    const input: PaymentInput = {
      id: paymentId,
      amount: numeric,
      method,
      kind,
      reference: referenceShown ? reference : '',
      paid_on: paidOn,
      invoiceId: target?.invoiceId ?? null
    }
    // Read back the exact attempt before sending. A second tab can
    // neither replace an unresolved ID nor replay a cleared one.
    if (!storeReceipt(recoveryKey, input, !!pending)) {
      setError('Nothing sent. Reopen this payment and check available device storage.')
      return
    }
    setPending(input)
    setSaving(true)
    setError(undefined)
    let posted = false
    try {
      const res = await record(input)
      // The database's answer is thrown as it is, so its code still sorts it.
      if (res && res.error) throw res.error
      posted = true
      forgetReceipt(recoveryKey, input.id)
      rememberMethod(method)
      hapticSuccess()
      const how = PAYMENT_METHODS.find((m) => m.value === method)?.label || 'Payment'
      toastUndo('Payment recorded', {
        description: `${moneyExact(numeric)}, ${how}.${res?.closed ? ' Paid in full, so the job moved to Closed.' : ''}`,
        // The form goes back to the invoice or the job next: the Undo goes
        // there with it, instead of leaving with this screen (leaveRoute).
        forNextScreen: true,
        onUndo: () => takeBack(input)
      })
      if (res && res.statusError) toastError('Invoice status not updated', 'The payment is saved, but the invoice status did not update. Open the invoice to check it.')
      await onDone()
    } catch (e) {
      if (posted) {
        setError('Payment saved. Return to the record and refresh before continuing.')
        setSaving(false)
        return
      }
      // Once, on the line above Record, in plain words (raw-errors-4).
      setError(plainError(e, 'The payment was not recorded. Check the amount and kind, then try again.', { kept: true, lead: true }))
      setSaving(false)
    }
  }

  // Undo, from the toast, after this screen has gone: everything it needs
  // is in the saved input.
  async function takeBack(input: PaymentInput) {
    const res = await undo(input)
    const amountWords = moneyExact(input.amount)
    if (res.error) {
      toastError("Couldn't take the payment back", plainError(res.error, `${amountWords} is still recorded.`))
      return
    }
    if (res.statusError) {
      toastError('Payment taken back', `${amountWords} removed, but a status did not update. Open the invoice to check it.`)
      return
    }
    const parts = [res.reopenedInvoice ? 'The invoice is owed again.' : '', res.reopenedJob ? 'The job is open again.' : ''].filter(Boolean)
    toastSuccess('Payment taken back', [`${amountWords} removed.`, ...parts].join(' '))
  }

  return (
    <CreateShell
      title={PAYMENT_TITLE}
      saveLabel={overTap.armed ? `Tap again to record ${moneyExact(numeric)}` : numeric > 0 ? `Record ${moneyExact(numeric)}` : 'Record payment'}
      saving={saving}
      saveDisabled={unavailable}
      error={error}
      backTo={backTo}
      onSave={save}
    >
      {/* Who paid, and for what when there is no list below to say it. */}
      <p className="fhpay-lede">
        {options.length > 1 ? `From ${who || 'the customer'}.` : `From ${who || 'the customer'}, for ${what}.`}
      </p>
      {pending && !saving && (
        <div className="fhpay-recovery" role="status">
          <p>{confirmed
            ? 'Payment already recorded. No retry needed.'
            : !recovered
              ? 'Another payment needs review. Check this job and its invoices before starting again.'
              : 'Payment unconfirmed. Check your records. Retrying uses this same payment.'}</p>
          <p>{moneyExact(pending.amount)} · {parseDateOnly(pending.paid_on)?.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</p>
          <Button type="button" variant="secondary" size="md" onClick={() => confirmed ? startFresh() : discard.tap(startFresh)}>
            {confirmed ? 'Start another payment' : discard.armed ? 'Tap again to clear retry' : 'Clear retry'}
          </Button>
        </div>
      )}
      {options.length > 1 && (
        <fieldset className="fhnew-choices fhpay-for" disabled={saving || !!pending}>
          <legend className="fhnew-choices__label">Payment for</legend>
          <ul className="fhnew-jobs">
            {options.map((option) => {
              const on = option.key === target?.key
              return (
                <li key={option.key}>
                  <button type="button" className={`fhnew-job${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => { if (!on) pick(option) }}>
                    {/* The chosen row carries a check in ink, which reads in Day and Night. */}
                    <span className="fhpay-for__name">
                      {on ? <Icon icon={Check} size={18} className="fhpay-for__check" /> : <span className="fhpay-for__space" aria-hidden="true" />}
                      <span>{option.label}</span>
                    </span>
                    {option.owed != null && <>{' '}<span className="fhnew-job__money">{moneyExact(option.owed)}</span></>}
                  </button>
                </li>
              )
            })}
          </ul>
        </fieldset>
      )}
      <Field
        id="fhinv-pay-amount"
        label="Amount"
        money
        inputMode="decimal"
        autoComplete="off"
        placeholder="0.00"
        value={amount}
        disabled={saving}
        helper={helper}
        error={amountError}
        onChange={(e) => { overTap.disarm(); setAmount(moneyInput(e.target.value)); setError(undefined); setAmountError(undefined) }}
      />
      <PaymentChoices className="fhpay-fill" label="Method" options={PAYMENT_METHODS} value={method} onChange={setMethod} disabled={saving} />
      <div className="fhpay-pair">
        {referenceShown && (
          <Field
            label={method === 'check' ? 'Check number' : method === 'card' ? 'Last 4 or receipt' : 'Reference'}
            value={reference}
            disabled={saving}
            placeholder="Optional"
            autoComplete="off"
            onChange={(e) => setReference(e.target.value)}
          />
        )}
        <Field
          label="Paid on"
          type="date"
          value={paidOn}
          disabled={saving}
          max={today}
          error={dateError}
          onChange={(e) => { overTap.disarm(); setPaidOn(e.target.value); setError(undefined) }}
        />
      </div>
      {kindOpen ? (
        <PaymentChoices
          label="Kind"
          options={PAYMENT_KINDS}
          value={kind}
          onChange={setKind}
          disabled={saving}
          firstRef={kindChip}
          note={kindFromName ? 'Set from the invoice name.' : undefined}
        />
      ) : (
        <div className="fhpay-kind" role="group" aria-labelledby={kindLabelId}>
          <p className="fhpay-kind__text">
            <span className="fhpay-kind__label" id={kindLabelId}>Kind</span>{' '}
            <span className="fhpay-kind__value">{kindLabel}</span>
            {kindFromName && <span className="fhpay-kind__why">, from the invoice name</span>}
          </p>
          <Button variant="secondary" size="md" disabled={saving} aria-label={`Change kind, now ${kindLabel}`} onClick={() => setKindOpen(true)}>
            Change
          </Button>
        </div>
      )}
    </CreateShell>
  )
}
