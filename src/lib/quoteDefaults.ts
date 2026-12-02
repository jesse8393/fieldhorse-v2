// The company's defaults for a new quote (flows-sales-1): the payment terms
// and how many days a quote stays open. Set once in Settings, Documents, and
// copied into every new quote, where they are still the quote's own to
// change. Before this the real terms were typed again on every quote, or a
// standard 50, 40, 10 schedule nobody chose went to the customer.
//
// They live in profiles.preferences under quote_defaults, beside the quote
// reminders (quoteFollowUp.ts), so no database change is needed. Like the
// reminders they are read from the profile of whoever makes the quote.

import { addDaysYmd, todayYmd } from './dates.ts'
import { dateInputToTimestamp } from './dueDate.ts'

export type QuoteDefaults = {
  /** The payment terms a new quote starts with; empty for none. */
  paymentTerms: string
  /** How many days a new quote stays open; null for no expiry. */
  expiresDays: number | null
}

export const MAX_QUOTE_EXPIRES_DAYS = 365

type JsonObject = Record<string, unknown>

function isObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function wholeDays(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_QUOTE_EXPIRES_DAYS ? value : null
}

export function readQuoteDefaults(preferences: unknown): QuoteDefaults {
  const root = isObject(preferences) ? preferences : {}
  const raw = isObject(root.quote_defaults) ? root.quote_defaults : {}
  return {
    paymentTerms: typeof raw.payment_terms === 'string' ? raw.payment_terms.trim() : '',
    expiresDays: wholeDays(raw.expires_days)
  }
}

/** The preferences with the quote defaults set, and everything else as it was. */
export function mergeQuoteDefaults(preferences: unknown, defaults: QuoteDefaults): JsonObject {
  const root = isObject(preferences) ? preferences : {}
  return {
    ...root,
    quote_defaults: { payment_terms: defaults.paymentTerms.trim() || null, expires_days: wholeDays(defaults.expiresDays) }
  }
}

/** The two Settings fields as defaults. Throws a sentence the screen can show when the days are not a count. */
export function quoteDefaultsFromForm(form: Record<string, unknown>): QuoteDefaults {
  const typed = String(form.quoteExpiresDays ?? '').trim()
  const expiresDays = typed === '' ? null : /^\d+$/.test(typed) ? wholeDays(Number(typed)) : null
  if (typed !== '' && expiresDays === null) {
    throw new Error(`Enter how many days a quote stays open, from 1 to ${MAX_QUOTE_EXPIRES_DAYS}, or leave it blank.`)
  }
  return { paymentTerms: String(form.quoteTermsDefault ?? '').trim(), expiresDays }
}

/**
 * What a new quote takes from the defaults: its payment terms, and an
 * expiry at the end of the day that many days from now (the same end of
 * day Scope and terms saves for a picked date). Null for what is not set.
 */
export function newQuoteDefaults(preferences: unknown, now: Date = new Date()): { termsText: string | null; expiresAt: string | null } {
  const { paymentTerms, expiresDays } = readQuoteDefaults(preferences)
  return {
    termsText: paymentTerms || null,
    expiresAt: expiresDays ? dateInputToTimestamp(addDaysYmd(todayYmd(now), expiresDays)) : null
  }
}
