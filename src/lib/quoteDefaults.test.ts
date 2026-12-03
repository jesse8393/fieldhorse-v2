import { describe, expect, it } from 'vitest'
import { mergeQuoteDefaults, newQuoteDefaults, quoteDefaultsFromForm, readQuoteDefaults } from './quoteDefaults.ts'

// The company's defaults for a new quote (flows-sales-1): the payment terms
// and how many days it stays open. They live in profiles.preferences under
// quote_defaults, beside the quote reminders, so nothing else is disturbed.

describe('quote defaults in preferences', () => {
  it('reads nothing set as no defaults', () => {
    for (const preferences of [null, undefined, 'x', [], {}, { quote_defaults: 'x' }, { quote_defaults: { payment_terms: 7, expires_days: 'soon' } }]) {
      expect(readQuoteDefaults(preferences)).toEqual({ paymentTerms: '', expiresDays: null })
    }
  })

  it('reads what was saved, and ignores days out of range', () => {
    expect(readQuoteDefaults({ quote_defaults: { payment_terms: ' 30% deposit, balance due on completion. ', expires_days: 30 } }))
      .toEqual({ paymentTerms: '30% deposit, balance due on completion.', expiresDays: 30 })
    expect(readQuoteDefaults({ quote_defaults: { expires_days: 0 } }).expiresDays).toBeNull()
    expect(readQuoteDefaults({ quote_defaults: { expires_days: 400 } }).expiresDays).toBeNull()
    expect(readQuoteDefaults({ quote_defaults: { expires_days: 14.5 } }).expiresDays).toBeNull()
  })

  it('merges without touching the other preferences', () => {
    const before = { quote_follow_up: { enabled: true, days: 3 }, estimate_library: { t1: { favorite: true } } }
    expect(mergeQuoteDefaults(before, { paymentTerms: '30% deposit.', expiresDays: 30 })).toEqual({
      ...before,
      quote_defaults: { payment_terms: '30% deposit.', expires_days: 30 }
    })
    // Cleared fields are stored as nothing set.
    expect(mergeQuoteDefaults({ ...before, quote_defaults: { payment_terms: 'x', expires_days: 9 } }, { paymentTerms: '  ', expiresDays: null }))
      .toEqual({ ...before, quote_defaults: { payment_terms: null, expires_days: null } })
    expect(mergeQuoteDefaults(null, { paymentTerms: '', expiresDays: 14 })).toEqual({ quote_defaults: { payment_terms: null, expires_days: 14 } })
  })

  it('takes the two Settings fields, and says what is wrong with the days', () => {
    expect(quoteDefaultsFromForm({ quoteTermsDefault: ' Net 15. ', quoteExpiresDays: '30' })).toEqual({ paymentTerms: 'Net 15.', expiresDays: 30 })
    expect(quoteDefaultsFromForm({ quoteTermsDefault: '', quoteExpiresDays: '' })).toEqual({ paymentTerms: '', expiresDays: null })
    for (const days of ['0', '-3', '2.5', 'soon', '366']) {
      expect(() => quoteDefaultsFromForm({ quoteTermsDefault: '', quoteExpiresDays: days })).toThrow('Enter how many days a quote stays open, from 1 to 365, or leave it blank.')
    }
  })
})

describe('newQuoteDefaults: what a new quote starts with', () => {
  const noon = new Date(2026, 11, 1, 12, 0, 0)

  it('copies the default terms and counts the days to the end of that day', () => {
    const made = newQuoteDefaults({ quote_defaults: { payment_terms: '30% deposit, balance due on completion.', expires_days: 30 } }, noon)
    expect(made.termsText).toBe('30% deposit, balance due on completion.')
    const expires = new Date(made.expiresAt as string)
    expect([expires.getFullYear(), expires.getMonth(), expires.getDate()]).toEqual([2026, 11, 31])
    expect([expires.getHours(), expires.getMinutes()]).toEqual([23, 59])
  })

  it('leaves a quote alone when the company set nothing', () => {
    expect(newQuoteDefaults({}, noon)).toEqual({ termsText: null, expiresAt: null })
    expect(newQuoteDefaults({ quote_follow_up: { enabled: true, days: 3 } }, noon)).toEqual({ termsText: null, expiresAt: null })
  })
})
