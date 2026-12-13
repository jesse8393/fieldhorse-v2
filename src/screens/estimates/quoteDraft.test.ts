import { beforeEach, describe, expect, it, vi } from 'vitest'
import { priceWork } from './estimatePricing.ts'
import { draftAttempt, saveQuoteDraft, type DraftInput } from './quoteDraft.ts'

const db = vi.hoisted(() => ({
  lookupClientMatches: vi.fn(), createClientRow: vi.fn(), createQuote: vi.fn(),
  order: vi.fn(), insert: vi.fn()
}))
vi.mock('../../lib/clients.ts', () => db)
vi.mock('../../lib/quotes.ts', () => db)
vi.mock('../../lib/supabase.ts', () => ({
  supabase: { from: () => ({
    select: () => ({ eq: () => ({ order: db.order }) }), insert: db.insert
  }) }
}))

const input: DraftInput = {
  name: 'Dana', title: 'Driveway', section: 'Concrete', userId: 'owner', orgId: 'shop', jobType: 'concrete',
  pricing: priceWork([{ name: 'Slab', unit: 'sqft', qty: 600, rate_low: 8, rate_high: 12, notes: 'Internal' }], 25, 'midpoint')!
}
const defaults = { termsText: 'Deposit required', expiresAt: null }

beforeEach(() => {
  vi.resetAllMocks()
  db.lookupClientMatches.mockResolvedValue({ byName: null })
  db.createClientRow.mockImplementation((_owner, _name, _org, id) => Promise.resolve(id))
  db.createQuote.mockImplementation(row => Promise.resolve({
    id: row.id, status: 'draft', client_id: row.clientId, title: row.title, scope_text: row.scopeText, amount: row.amount
  }))
  db.order.mockResolvedValue({ data: [], error: null })
  db.insert.mockResolvedValue({ error: null })
})

describe('Quote draft recovery', () => {
  it('reuses IDs after a failed batch and a device reload, preserving the agreed price and terms', async () => {
    const first = draftAttempt(input, defaults, null)
    db.insert.mockResolvedValueOnce({ error: new Error('interrupted') })
    await expect(saveQuoteDraft(input, first, () => true)).rejects.toThrow('interrupted')
    expect(db.createQuote.mock.calls[0][0].amount).toBe(0)
    const retry = draftAttempt(input, { ...defaults, termsText: null }, JSON.parse(JSON.stringify(first)))
    db.lookupClientMatches.mockResolvedValue({ byName: { id: first.customerId } })
    expect(await saveQuoteDraft(input, retry, () => true)).toEqual({ quoteId: first.quoteId, clientId: first.customerId })
    expect(db.createClientRow).toHaveBeenCalledTimes(1)
    expect(db.createQuote.mock.calls[1]).toEqual(db.createQuote.mock.calls[0])
    expect(db.createQuote.mock.calls[1][0]).toMatchObject({ id: first.quoteId, amount: 0, termsText: defaults.termsText })
    expect(db.insert.mock.calls[1]).toEqual(db.insert.mock.calls[0])
    expect(db.insert.mock.calls[1][0]).toMatchObject([{ amount: 8000, id: first.itemIds[0] }])
    expect(JSON.stringify(db.insert.mock.calls)).not.toContain('Internal')
  })

  it('verifies a lost batch response without inserting lines again', async () => {
    const attempt = draftAttempt(input, defaults, null)
    db.insert.mockRejectedValueOnce(new Error('offline'))
    await expect(saveQuoteDraft(input, attempt, () => true)).rejects.toThrow('offline')
    db.createQuote.mockImplementationOnce(row => Promise.resolve({
      id: row.id, status: 'draft', client_id: row.clientId, title: row.title, scope_text: row.scopeText,
      amount: input.pricing.price
    }))
    db.order.mockResolvedValue({ data: db.insert.mock.calls[0][0], error: null })
    await expect(saveQuoteDraft(input, attempt, () => true)).resolves.toMatchObject({ quoteId: attempt.quoteId })
    expect(db.insert).toHaveBeenCalledTimes(1)
  })

  it('stops before writes on a failed customer lookup or mismatched total', async () => {
    const attempt = draftAttempt(input, defaults, null)
    db.lookupClientMatches.mockRejectedValue(new Error('offline'))
    await expect(saveQuoteDraft(input, attempt, () => true)).rejects.toThrow('offline')
    await expect(saveQuoteDraft({ ...input, pricing: { ...input.pricing, price: 1 } }, attempt, () => true)).rejects.toThrow('line totals')
    expect(db.lookupClientMatches).toHaveBeenCalledTimes(1)
    expect(db.createClientRow).not.toHaveBeenCalled()
    expect(db.createQuote).not.toHaveBeenCalled()
  })

  it('never appends to an approved quote, changed items or an unverified batch', async () => {
    const attempt = draftAttempt(input, defaults, null)
    db.createQuote.mockResolvedValueOnce({ status: 'approved', id: attempt.quoteId, client_id: attempt.customerId })
    await expect(saveQuoteDraft(input, attempt, () => true)).rejects.toThrow('quote changed')
    db.createQuote.mockImplementationOnce(row => Promise.resolve({
      id: row.id, status: 'draft', client_id: row.clientId, title: row.title, scope_text: row.scopeText, amount: 200
    }))
    await expect(saveQuoteDraft(input, attempt, () => true)).rejects.toThrow('quote changed')
    db.order.mockResolvedValueOnce({ data: [{ id: attempt.itemIds[0], amount: 500 }] })
    await expect(saveQuoteDraft(input, attempt, () => true)).rejects.toThrow('items changed')
    db.order.mockResolvedValueOnce({ data: null, error: new Error('offline') })
    await expect(saveQuoteDraft(input, attempt, () => true)).rejects.toThrow('offline')
    expect(db.insert).not.toHaveBeenCalled()
  })

  it('halts before another write when the company changes during a request', async () => {
    const attempt = draftAttempt(input, defaults, null)
    let current = true
    db.lookupClientMatches.mockImplementationOnce(async () => {
      current = false
      return { byName: null }
    })
    await expect(saveQuoteDraft(input, attempt, () => current)).rejects.toThrow('Workspace changed')
    expect(db.createClientRow).not.toHaveBeenCalled()
    current = true
    db.order.mockImplementationOnce(async () => {
      current = false
      return { data: [], error: null }
    })
    await expect(saveQuoteDraft(input, attempt, () => current)).rejects.toThrow('Workspace changed')
    expect(db.insert).not.toHaveBeenCalled()
  })

  it('separates requests after changing customer, work or company', () => {
    const first = draftAttempt(input, defaults, null)
    for (const fields of [{ name: 'Lee' }, { orgId: 'other' }, { title: 'New scope' }]) {
      expect(draftAttempt({ ...input, ...fields }, defaults, first).quoteId).not.toBe(first.quoteId)
    }
  })
})
