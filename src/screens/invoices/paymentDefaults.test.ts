// flows-ops-13: what the payment form starts on. Kind follows the name of
// the invoice being paid only when the name says it plainly, and the
// method is the one this device used last.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { METHOD_KEY, kindFromTitle, receiptDateError, rememberMethod, rememberedMethod } from './paymentDefaults.ts'

describe('receiptDateError', () => {
  it('requires a receipt day and accepts only today or earlier', () => {
    const today = '2026-12-31'
    expect(receiptDateError('', today)).toBe('Enter a payment date.')
    expect(receiptDateError('2027-01-01', today)).toBe('Choose today or an earlier date.')
    expect(receiptDateError('10000-01-01', today)).toBeDefined()
    expect(receiptDateError(today, today)).toBeUndefined()
    expect(receiptDateError('2026-12-30', today)).toBeUndefined()
  })
})

describe('kindFromTitle', () => {
  it.each([
    ['Deposit', 'deposit'],
    ['Deposit, shop slab', 'deposit'],
    ['Final balance', 'final'],
    ['Final retainage release', 'retainage'],
    ['Retainage', 'retainage'],
    ['Draw 2', 'progress'],
    ['Progress draw 1', 'progress'],
    ['Mobilization and materials', 'other'],
    ['Insurance first check', 'other'],
    ['', 'other'],
    [null, 'other']
  ])('%s starts on %s', (title, kind) => {
    expect(kindFromTitle(title)).toBe(kind)
  })

  it('does not read a kind out of the middle of another word', () => {
    expect(kindFromTitle('Finalist trophy case')).toBe('other')
    expect(kindFromTitle('Redeposited gravel')).toBe('other')
  })
})

describe('the method used last on this device', () => {
  beforeEach(() => {
    const items = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => { items.set(k, String(v)) }
    })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('starts on Check before any payment', () => {
    expect(rememberedMethod()).toBe('check')
  })

  it('starts on the method saved last', () => {
    rememberMethod('cash')
    expect(rememberedMethod()).toBe('cash')
    rememberMethod('ach')
    expect(rememberedMethod()).toBe('ach')
  })

  it('starts on Check where this device keeps nothing, as in a private window', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } })
    expect(() => rememberMethod('cash')).not.toThrow()
    expect(rememberedMethod()).toBe('check')
  })

  it('ignores a value it does not know', () => {
    localStorage.setItem(METHOD_KEY, 'bitcoin')
    expect(rememberedMethod()).toBe('check')
  })
})
