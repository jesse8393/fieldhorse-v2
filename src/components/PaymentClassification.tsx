// How a payment came in (Method) and what it pays for (Kind), on the one
// payment form (forms-20, src/screens/invoices/PaymentForm.tsx). Five
// choices or fewer show as chips, the app's Choices rule, so Cash or Check
// is one tap where a system picker took two. One chip is always chosen:
// tapping the chosen one again keeps it.

import type React from 'react'

export const PAYMENT_METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'check', label: 'Check' },
  { value: 'card', label: 'Card' },
  { value: 'ach', label: 'ACH' },
  { value: 'other', label: 'Other' }
]

export const PAYMENT_KINDS = [
  { value: 'deposit', label: 'Deposit' },
  { value: 'progress', label: 'Progress' },
  { value: 'final', label: 'Final' },
  { value: 'retainage', label: 'Retainage' },
  { value: 'other', label: 'Other' }
]

/** One row of chips that act as radios, in the create forms' look. */
export function PaymentChoices({ label, options, value, onChange, disabled, note, className, firstRef }: {
  label: string
  options: { value: string; label: string }[]
  value: string
  onChange: (value: string) => void
  disabled: boolean
  /** A line under the chips, such as where the default came from. */
  note?: string
  /** Extra classes for the group, such as the payment form's one row of Method chips. */
  className?: string
  /** The chosen chip, for a caller that moves focus to it. */
  firstRef?: React.Ref<HTMLButtonElement>
}) {
  return (
    <fieldset className={className ? `fhnew-choices ${className}` : 'fhnew-choices'} disabled={disabled}>
      <legend className="fhnew-choices__label">{label}</legend>
      <div className="fhnew-choices__row">
        {options.map((option) => {
          const on = option.value === value
          return (
            <button
              key={option.value}
              ref={on ? firstRef : undefined}
              type="button"
              className={`fhnew-choice${on ? ' is-on' : ''}`}
              aria-pressed={on}
              onClick={() => { if (!on) onChange(option.value) }}
            >
              {option.label}
            </button>
          )
        })}
      </div>
      {note && <p className="fhnew-note fhpay-note">{note}</p>}
    </fieldset>
  )
}
