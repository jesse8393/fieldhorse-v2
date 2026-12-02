import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'

// states-15: the lines a quote showed last are kept, and the Quotes list
// reads ahead the lines of the quotes it shows that have none kept.
const reads: { calls: unknown[][]; answer: { data: unknown; error: unknown } }[] = []
let answer: { data: unknown; error: unknown } = { data: [], error: null }

vi.mock('../../lib/supabase.ts', () => ({
  supabase: {
    from: (table: string) => {
      const calls: unknown[][] = [['from', table]]
      const read = { calls, answer }
      reads.push(read)
      const chain: any = new Proxy({}, {
        get(_t, prop) {
          if (prop === 'then') return (resolve: (v: unknown) => unknown) => Promise.resolve(read.answer).then(resolve)
          return (...args: unknown[]) => { calls.push([String(prop), ...args]); return chain }
        }
      })
      return chain
    }
  }
}))

const { keepQuoteLines, keptQuoteLines, warmQuoteLines } = await import('./quoteLinesCache.ts')

beforeEach(() => { reads.length = 0; answer = { data: [], error: null } })

describe('quoteLinesCache', () => {
  it('keeps the saved lines, never one still saving', () => {
    const qc = new QueryClient()
    keepQuoteLines(qc, 'q-1', [{ id: 'a' }, { id: 'temp-1', _pending: true }])
    expect(keptQuoteLines(qc, 'q-1')).toEqual([{ id: 'a' }])
  })

  it('reads ahead, in one read, only the quotes with nothing kept, and keeps an empty quote as empty', async () => {
    const qc = new QueryClient()
    keepQuoteLines(qc, 'q-kept', [{ id: 'k' }])
    answer = { data: [{ id: 'a', quote_id: 'q-1' }, { id: 'b', quote_id: 'q-1' }, { id: 'c', quote_id: 'q-2' }], error: null }
    await warmQuoteLines(qc, ['q-kept', 'q-1', 'q-2', 'q-3'])
    expect(reads).toHaveLength(1)
    expect(reads[0].calls).toContainEqual(['in', 'quote_id', ['q-1', 'q-2', 'q-3']])
    expect(keptQuoteLines(qc, 'q-1')).toEqual([{ id: 'a', quote_id: 'q-1' }, { id: 'b', quote_id: 'q-1' }])
    expect(keptQuoteLines(qc, 'q-2')).toEqual([{ id: 'c', quote_id: 'q-2' }])
    expect(keptQuoteLines(qc, 'q-3')).toEqual([])
    expect(keptQuoteLines(qc, 'q-kept')).toEqual([{ id: 'k' }])
    await warmQuoteLines(qc, ['q-kept', 'q-1', 'q-2', 'q-3'])
    expect(reads).toHaveLength(1)
  })

  it('keeps nothing from a read that failed or may have been cut short', async () => {
    const qc = new QueryClient()
    answer = { data: null, error: { message: 'offline' } }
    await warmQuoteLines(qc, ['q-1'])
    expect(keptQuoteLines(qc, 'q-1')).toBeUndefined()
    answer = { data: Array.from({ length: 1000 }, (_, i) => ({ id: `l${i}`, quote_id: 'q-1' })), error: null }
    await warmQuoteLines(qc, ['q-1'])
    expect(keptQuoteLines(qc, 'q-1')).toBeUndefined()
  })
})
