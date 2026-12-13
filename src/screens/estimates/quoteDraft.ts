import { createClientRow, lookupClientMatches } from '../../lib/clients.ts'
import { createQuote } from '../../lib/quotes.ts'
import { supabase } from '../../lib/supabase.ts'
import { createUuid } from '../../lib/uuid.ts'
import type { priceWork } from './estimatePricing.ts'

type Pricing = NonNullable<ReturnType<typeof priceWork>>
export type DraftInput = {
  userId: string
  orgId: string | null
  name: string
  title: string
  jobType: string | null
  section: string
  pricing: Pricing
}

export type DraftAttempt = {
  signature: string
  quoteId: string
  customerId: string
  itemIds: string[]
  termsText: string | null
  expiresAt: string | null
}

// A retry keeps the same row IDs even across a reload, including when the
// server saved a batch but the device lost the answer. Keep internal costs
// and notes out of this signature, just as we keep them out of the quote.
export function draftAttempt(input: DraftInput, defaults: Pick<DraftAttempt, 'termsText' | 'expiresAt'>, previous: DraftAttempt | null) {
  const { pricing, ...fields } = input
  const signature = JSON.stringify({ ...fields, items: pricing.items })
  if (previous?.signature === signature) return previous
  return {
    ...defaults, signature, quoteId: createUuid(), customerId: createUuid(),
    itemIds: pricing.items.map(() => createUuid())
  }
}

export async function saveQuoteDraft(input: DraftInput, attempt: DraftAttempt, isCurrent: () => boolean) {
  function requireWorkspace() {
    if (!isCurrent()) throw new Error('Workspace changed. Retry in your original workspace.')
  }
  requireWorkspace()
  const { name, title, userId, orgId, jobType, pricing, section } = input
  if (!name.trim() || !pricing.items.length || pricing.items.length !== attempt.itemIds.length ||
      pricing.items.reduce((total, row) => total + Math.round(row.amount * 100), 0) !== pricing.price * 100) {
    throw new Error('Review customer and line totals.')
  }
  // The picker can be stale or still loading. A failed lookup must stop
  // here, before creating another customer with the same name.
  const match = await lookupClientMatches(userId, { name }, orgId)
  requireWorkspace()
  const clientId = match.byName?.id || await createClientRow(userId, { name }, orgId, attempt.customerId)
  if (!clientId) throw new Error('Could not confirm customer.')
  const scopeText = pricing.items.map(row => `${row.name} (${row.qty}${row.unit ? ' ' + row.unit : ''})`).join('\n')
  requireWorkspace()
  const quote = await createQuote({
    id: attempt.quoteId, userId, orgId, clientId, title, jobType, scopeText,
    // Migration 092 totals the quote when its lines commit. An interrupted
    // header must contribute nothing to the pipeline until that happens.
    amount: 0, termsText: attempt.termsText, expiresAt: attempt.expiresAt
  })
  if (quote.id !== attempt.quoteId || quote.client_id !== clientId || quote.status !== 'draft' ||
      quote.title !== title || quote.scope_text !== scopeText) {
    throw new Error('This quote changed. Check your saved quotes.')
  }

  const items = pricing.items.map((row, index) => ({
    id: attempt.itemIds[index], user_id: userId, quote_id: quote.id, contact_id: null,
    section, description: row.name, qty: row.qty, unit: row.unit || null,
    rate: row.rate, amount: row.amount, is_optional: false, is_excluded: false, sort_order: index
  }))

  // PostgREST inserts the entire line set in one transaction. If an earlier
  // attempt succeeded, accept only that exact set. Never upsert over edits.
  requireWorkspace()
  const saved = await supabase.from('fh_quote_items')
    .select('id, description, qty, unit, rate, amount, is_optional, is_excluded, section, sort_order')
    .eq('quote_id', quote.id).order('sort_order')
  if (saved.error || !saved.data) throw saved.error || new Error('Could not verify saved items.')
  if (saved.data.length) {
    if (Number(quote.amount) !== pricing.price || saved.data.length !== items.length || saved.data.some((row, index) => {
      const expected = items[index]
      return row.id !== expected.id || row.description !== expected.description ||
        row.unit !== expected.unit || Number(row.qty) !== expected.qty || Number(row.rate) !== expected.rate ||
        Number(row.amount) !== expected.amount || row.is_optional || row.is_excluded ||
        row.section !== section || row.sort_order !== index
    })) throw new Error('Saved items changed. Check your saved quotes.')
  } else {
    if (Number(quote.amount) !== 0) throw new Error('This quote changed. Check your saved quotes.')
    requireWorkspace()
    const result = await supabase.from('fh_quote_items').insert(items)
    if (result.error) throw result.error
  }
  return { quoteId: quote.id, clientId }
}
