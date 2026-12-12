// What the payment form starts on (flows-ops-13). Every payment used to
// start on Check and Other: a cash or card payment cost two more taps each
// time, and left alone every payment was filed as Other, even on an
// invoice named Deposit or Final balance.
//
// Method starts on the one this device recorded last. Kind follows the
// name of the invoice being paid, but only when the name says it plainly
// (Deposit, Final balance, Retainage, Draw 2); anything else starts on
// Other, as before, rather than on a guess.

import { PAYMENT_METHODS } from '../../components/PaymentClassification.tsx'

export const METHOD_KEY = 'fh:payment-method'
const DEFAULT_METHOD = 'check'

/** A receipt records money already received. Both dates come from local calendar days. */
export function receiptDateError(paidOn: string, today: string): string | undefined {
  if (!paidOn) return 'Enter a payment date.'
  if (paidOn.length > today.length || paidOn > today) return 'Choose today or an earlier date.'
  return undefined
}

/** The method this device recorded last, else Check. */
export function rememberedMethod(): string {
  try {
    const saved = localStorage.getItem(METHOD_KEY)
    return PAYMENT_METHODS.some((m) => m.value === saved) ? String(saved) : DEFAULT_METHOD
  } catch {
    return DEFAULT_METHOD
  }
}

/** Keeps the method of a payment that was saved, for the next one. */
export function rememberMethod(method: string) {
  try { localStorage.setItem(METHOD_KEY, method) } catch { /* private mode: the next payment starts on Check */ }
}

// Whole words only, so "Finalist" or "Redeposited" says nothing. Retainage
// comes first: "Final retainage release" pays the retainage.
const KINDS: Array<[RegExp, string]> = [
  [/\b(retainage|retention)\b/i, 'retainage'],
  [/\b(deposit|down payment)\b/i, 'deposit'],
  [/\bfinal\b/i, 'final'],
  [/\b(draw|progress|installment|milestone)\b/i, 'progress']
]

/** The kind an invoice's name plainly says it is, else other. */
export function kindFromTitle(title: string | null | undefined): string {
  const text = String(title || '')
  return KINDS.find(([pattern]) => pattern.test(text))?.[1] ?? 'other'
}
