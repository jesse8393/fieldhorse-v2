import { describe, expect, it } from 'vitest'
import { normalizeBid, priceWork, splitVoiceNote } from './estimatePricing.ts'

const slab = { name: 'Concrete', unit: 'sqft', qty: 600, rate_low: 8, rate_high: 12, notes: 'Cost only' }
const demo = { ...slab, name: 'Removal', rate_low: 2, rate_high: 3 }

describe('Quote pricing', () => {
  it('uses visible costs, even when a model supplied different totals', () => {
    const parsed = normalizeBid({ total_low: 50, total_high: 120, line_items: [slab, demo] })
    const result = priceWork(parsed.line_items, 25, 'midpoint')!
    expect(result).toMatchObject({ low: 6000, high: 9000, cost: 7500, price: 10000, profit: 2500, highMargin: 10 })
    expect(result.items.map(row => row.amount)).toEqual([8000, 2000])
    expect(result.items[0]).toEqual({ name: 'Concrete', unit: 'sqft', qty: 600, amount: 8000, rate: 13.33 })
  })

  it('covers the target at high cost when requested', () => {
    expect(priceWork([slab, demo], 25, 'high')).toMatchObject({ price: 12000, profit: 3000, highMargin: 25 })
  })

  it('allocates every cent of a whole dollar recommendation across fractional quantities', () => {
    const lines = [0.15, 0.1, 7.1, 4.66, 213.02].map(qty => ({ ...slab, qty, rate_high: 14.39 }))
    for (const margin of [10, 21, 35, 50]) {
      const quote = priceWork(lines, margin, 'high')!
      expect(quote.items.reduce((sum, item) => sum + Math.round(item.amount * 100), 0)).toBe(quote.price * 100)
      expect(quote.highMargin).toBeGreaterThanOrEqual(margin)
    }
  })

  it('rejects incomplete, unsafe or inverted lines without silently dropping work', () => {
    for (const invalid of [{ qty: 0 }, { qty: -1 }, { qty: Infinity }, { rate_high: 1 }, { name: '' }, { rate_low: NaN }]) {
      expect(priceWork([slab, { ...demo, ...invalid }], 25, 'high')).toBeNull()
    }
    expect(priceWork([], 25, 'midpoint')).toBeNull()
    expect(priceWork([slab], 100, 'high')).toBeNull()
    expect(priceWork(normalizeBid({ line_items: [null] }).line_items, 25, 'high')).toBeNull()
  })

  it('rounds half cents the same way as quote lines and protects the target', () => {
    const line = { ...slab, qty: 1, rate_low: 1.005, rate_high: 1.005 }
    expect(priceWork([line], 50, 'high')).toMatchObject({ low: 1.01, high: 1.01, price: 3, profit: 1.99 })
    expect(priceWork([{ ...line, rate_low: 0.5, rate_high: 0.51 }], 50, 'midpoint')).toMatchObject({ cost: 0.51, price: 2 })
  })

  it('rejects invalid supplied rates and quantities instead of guessing a number', () => {
    for (const invalid of [{ qty: '2 or 3' }, { rate_low: 'unknown' }, { rate_high: '4 to 6' }, { qty: '1,5' }]) {
      const parsed = normalizeBid({ line_items: [{ ...slab, ...invalid }] })
      expect(priceWork(parsed.line_items, 25, 'midpoint')).toBeNull()
    }
  })

  it('supports formatted money, single rates and description aliases', () => {
    const result = normalizeBid({ summary: {}, risks: [null, 'Access'], line_items: [{ description: 'Cabinets', qty: '2', rate_high: '$1,400' }] })
    expect(result).toMatchObject({ summary: '', risks: ['Access'] })
    expect(priceWork(result.line_items, 30, 'midpoint')).toMatchObject({ high: 2800, low: 2800, price: 4000 })
  })
})

describe('Voice scope review', () => {
  it('separates a supported target from dictated work before applying either', () => {
    expect(splitVoiceNote('Repair 400 sq ft, target margin 30%.')).toEqual({ text: 'Repair 400 sq ft.', target: 30 })
    expect(splitVoiceNote('Concrete 25 percent margin')).toEqual({ text: 'Concrete', target: 25 })
  })
  it('never applies a deposit, ambiguous target or unsupported percentage as margin', () => {
    for (const text of ['30% deposit', '60% margin', '20% margin or 30% margin', '15% markup', '32.25% margin']) {
      expect(splitVoiceNote(text)).toEqual({ text, target: null })
    }
  })
})
