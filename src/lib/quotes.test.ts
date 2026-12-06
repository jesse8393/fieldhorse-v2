import { beforeEach, describe, expect, it, vi } from 'vitest'

type Call = [string, ...unknown[]]
const responses: { data: unknown; error: unknown }[] = []
const builders: Call[][] = []
const rpc = vi.hoisted(() => vi.fn())

function builder(): unknown {
  const calls: Call[] = []
  builders.push(calls)
  const response = responses.shift() ?? { data: null, error: null }
  const proxy: unknown = new Proxy({}, {
    get(_target, prop) {
      if (prop === 'then') {
        return (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
          Promise.resolve(response).then(resolve, reject)
      }
      return (...args: unknown[]) => {
        calls.push([String(prop), ...args])
        return proxy
      }
    },
  })
  return proxy
}

vi.mock('./supabase.ts', () => ({ supabase: { rpc, from: (table: string) => { const b = builder(); builders[builders.length - 1].push(['from', table]); return b } } }))

const { createQuote, duplicateQuote, invalidateAfterQuoteWrite, lastQuoteFor, makeJobFromQuote, plainQuoteError, quoteNumber } = await import('./quotes.ts')

function callsOf(index: number, method: string) {
  return builders[index].filter((c) => c[0] === method)
}

beforeEach(() => {
  responses.length = 0
  builders.length = 0
  rpc.mockReset()
})

const quote = {
  id: 'quote-1',
  client_id: 'client-1',
  lead_id: null,
  job_id: null,
  title: 'Deck rebuild',
  job_type: 'deck',
  scope_text: 'Tear out and rebuild',
  terms_text: 'Half up front',
  exclusions_text: 'No permits',
  amount: 0,
  status: 'approved',
  sent_at: null,
  expires_at: null,
  change_request_note: null,
  change_requested_at: null,
  approved_version_id: null,
  org_id: 'org-1',
  origin_contact_id: null,
  user_id: 'user-1',
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
}

describe('quoteNumber', () => {
  it('keeps the proposal shape and uses the last four characters of the quote id', () => {
    expect(quoteNumber('Parker Construction', 'quote-a1b2', '2026-03-04T00:00:00Z')).toBe('PC-2026-A1B2')
  })
})

describe('createQuote', () => {
  it('inserts a draft quote and returns the row', async () => {
    responses.push({ data: { ...quote, status: 'draft' }, error: null })
    const row = await createQuote({ userId: 'user-1', orgId: 'org-1', clientId: 'client-1', leadId: 'lead-1', title: 'Deck rebuild' })
    expect(row.id).toBe('quote-1')
    expect(callsOf(0, 'from')[0][1]).toBe('fh_quotes')
    expect(callsOf(0, 'insert')[0][1]).toMatchObject({ user_id: 'user-1', org_id: 'org-1', client_id: 'client-1', lead_id: 'lead-1', title: 'Deck rebuild', status: 'draft' })
  })

  // flows-sales-1: the company's default terms and expiry start every new quote.
  it('carries the default payment terms and the expiry date into the new quote', async () => {
    responses.push({ data: { ...quote, status: 'draft' }, error: null })
    await createQuote({ userId: 'user-1', orgId: 'org-1', clientId: 'client-1', termsText: ' 30% deposit, balance due on completion. ', expiresAt: '2026-12-31T23:59:59.999Z' })
    expect(callsOf(0, 'insert')[0][1]).toMatchObject({ terms_text: '30% deposit, balance due on completion.', expires_at: '2026-12-31T23:59:59.999Z' })
  })

  it('a quote made with no defaults has no terms and no expiry of its own', async () => {
    responses.push({ data: { ...quote, status: 'draft' }, error: null })
    await createQuote({ userId: 'user-1', orgId: 'org-1', clientId: 'client-1' })
    const row = callsOf(0, 'insert')[0][1] as Record<string, unknown>
    expect(row.terms_text).toBeNull()
    expect('expires_at' in row).toBe(false)
  })

  // Audit finding DATA-12: a save whose answer was lost must not make a second quote.
  it('sends the id the form minted, so a retry addresses the same quote', async () => {
    responses.push({ data: { ...quote, id: 'minted-1', status: 'draft' }, error: null })
    await createQuote({ id: 'minted-1', userId: 'user-1', orgId: 'org-1', clientId: 'client-1' })
    expect(callsOf(0, 'insert')[0][1]).toMatchObject({ id: 'minted-1' })
  })

  it('a retry that finds its quote already saved returns that quote, not an error', async () => {
    responses.push({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } })
    responses.push({ data: { ...quote, id: 'minted-1', status: 'draft' }, error: null })
    const row = await createQuote({ id: 'minted-1', userId: 'user-1', orgId: 'org-1', clientId: 'client-1' })
    expect(row.id).toBe('minted-1')
    expect(callsOf(1, 'eq')).toEqual(expect.arrayContaining([['eq', 'id', 'minted-1'], ['eq', 'user_id', 'user-1'], ['eq', 'org_id', 'org-1']]))
    expect(callsOf(1, 'insert')).toEqual([])
    expect(callsOf(1, 'update')).toEqual([])
  })

  it('throws when the insert fails', async () => {
    responses.push({ data: null, error: { message: 'boom' } })
    await expect(createQuote({ userId: 'u', orgId: 'o', clientId: 'c' })).rejects.toThrow('boom')
  })
})

// flows-sales-14: Duplicate on a quote.
describe('duplicateQuote', () => {
  const line = (id: string, sort: number, over: Record<string, unknown> = {}) => ({
    id, quote_id: 'quote-1', contact_id: null, user_id: 'user-1', org_id: 'org-1', section: null, description: id, qty: 2, unit: 'ea',
    rate: 10, amount: 20, notes: null, is_optional: false, is_excluded: false, sort_order: sort, created_at: '', updated_at: '', ...over
  })
  const defaults = { termsText: 'Company terms.', expiresAt: '2026-12-31T23:59:59.999Z' }

  it('makes a draft for the same client with the terms and every saved line', async () => {
    responses.push({ data: [line('a', 4, { section: 'Labor', notes: 'Broom finish' }), line('b', 7, { is_optional: true })], error: null })
    responses.push({ data: { ...quote, id: 'copy-1', status: 'draft' }, error: null })
    // The copy has no lines yet (a tap tried again would find them).
    responses.push({ data: [], error: null })
    responses.push({ data: null, error: null })
    const copy = await duplicateQuote({ source: quote as any, userId: 'user-2', orgId: 'org-1', defaults, id: 'copy-1' })
    expect(copy.id).toBe('copy-1')
    expect(callsOf(0, 'eq')[0]).toEqual(['eq', 'quote_id', 'quote-1'])
    expect(callsOf(1, 'insert')[0][1]).toMatchObject({
      id: 'copy-1', user_id: 'user-2', org_id: 'org-1', client_id: 'client-1', lead_id: null, status: 'draft', title: 'Deck rebuild',
      scope_text: 'Tear out and rebuild', exclusions_text: 'No permits', terms_text: 'Half up front', job_type: 'deck',
      expires_at: '2026-12-31T23:59:59.999Z'
    })
    expect(callsOf(2, 'eq')[0]).toEqual(['eq', 'quote_id', 'copy-1'])
    expect(callsOf(3, 'from')[0][1]).toBe('fh_quote_items')
    expect(callsOf(3, 'insert')[0][1]).toEqual([
      { user_id: 'user-2', quote_id: 'copy-1', contact_id: null, section: 'Labor', description: 'a', qty: 2, unit: 'ea', rate: 10, amount: 20, notes: 'Broom finish', is_optional: false, is_excluded: false, sort_order: 0 },
      { user_id: 'user-2', quote_id: 'copy-1', contact_id: null, section: null, description: 'b', qty: 2, unit: 'ea', rate: 10, amount: 20, notes: null, is_optional: true, is_excluded: false, sort_order: 1 }
    ])
  })

  // flows-sales-14: Start from the last quote reuses the form's own id, so
  // a tap tried again after its answer was lost is the same copy, and its
  // lines are never written twice.
  it('writes no second set of lines into a copy a lost answer already made', async () => {
    responses.push({ data: [line('a', 0)], error: null })
    responses.push({ data: { ...quote, id: 'copy-1', status: 'draft' }, error: null })
    responses.push({ data: [{ id: 'already' }], error: null })
    const copy = await duplicateQuote({ source: quote as any, userId: 'user-1', orgId: 'org-1', defaults, id: 'copy-1', leadId: 'lead-9' })
    expect(copy.id).toBe('copy-1')
    expect(callsOf(1, 'insert')[0][1]).toMatchObject({ lead_id: 'lead-9' })
    expect(builders).toHaveLength(3)
    expect(builders.flat().filter((c) => c[0] === 'insert')).toHaveLength(1)
  })

  it('takes the company terms when the quote had none of its own', async () => {
    responses.push({ data: [], error: null })
    responses.push({ data: { ...quote, id: 'copy-1', status: 'draft' }, error: null })
    await duplicateQuote({ source: { ...quote, terms_text: null } as any, userId: 'user-1', orgId: 'org-1', defaults })
    expect(callsOf(1, 'insert')[0][1]).toMatchObject({ terms_text: 'Company terms.' })
    expect(builders).toHaveLength(2)
  })

  // A quote priced by its own amount, with no lines yet, keeps that price on
  // the copy instead of coming out at $0.00.
  it('carries the amount of a quote priced without lines', async () => {
    responses.push({ data: [], error: null })
    responses.push({ data: { ...quote, id: 'copy-1', status: 'draft', amount: 46200 }, error: null })
    await duplicateQuote({ source: { ...quote, amount: 46200 } as any, userId: 'user-1', orgId: 'org-1', defaults })
    expect(callsOf(1, 'insert')[0][1]).toMatchObject({ amount: 46200 })
  })

  it('leaves the amount to the lines when the quote has them, or has only optional ones', async () => {
    responses.push({ data: [line('a', 0)], error: null })
    responses.push({ data: { ...quote, id: 'copy-1', status: 'draft' }, error: null })
    responses.push({ data: null, error: null })
    await duplicateQuote({ source: { ...quote, amount: 20 } as any, userId: 'user-1', orgId: 'org-1', defaults })
    expect('amount' in (callsOf(1, 'insert')[0][1] as Record<string, unknown>)).toBe(false)

    // Only optional lines: the database sets the amount to the priced lines
    // as they are written, so the copy's amount goes back on after them.
    builders.length = 0
    responses.push({ data: [line('b', 0, { is_optional: true })], error: null })
    responses.push({ data: { ...quote, id: 'copy-2', status: 'draft' }, error: null })
    responses.push({ data: null, error: null })
    responses.push({ data: { ...quote, id: 'copy-2', status: 'draft', amount: 9000 }, error: null })
    const copy = await duplicateQuote({ source: { ...quote, amount: 9000 } as any, userId: 'user-1', orgId: 'org-1', defaults })
    expect(callsOf(1, 'insert')[0][1]).toMatchObject({ amount: 9000 })
    expect(callsOf(3, 'update')[0][1]).toEqual({ amount: 9000 })
    expect(callsOf(3, 'eq')[0]).toEqual(['eq', 'id', 'copy-2'])
    expect(copy.amount).toBe(9000)
  })

  it('makes nothing when the lines cannot be read', async () => {
    responses.push({ data: null, error: { message: 'offline' } })
    await expect(duplicateQuote({ source: quote as any, userId: 'user-1', orgId: 'org-1', defaults })).rejects.toThrow('offline')
    expect(builders).toHaveLength(1)
  })

  it('takes the new draft away again when its lines fail, so there is no half copy', async () => {
    responses.push({ data: [line('a', 0)], error: null })
    responses.push({ data: { ...quote, id: 'copy-1', status: 'draft' }, error: null })
    responses.push({ data: null, error: { message: 'insert failed' } })
    responses.push({ data: null, error: null })
    await expect(duplicateQuote({ source: quote as any, userId: 'user-1', orgId: 'org-1', defaults })).rejects.toThrow('insert failed')
    expect(callsOf(3, 'from')[0][1]).toBe('fh_quotes')
    expect(callsOf(3, 'delete')).toHaveLength(1)
    expect(callsOf(3, 'eq')[0]).toEqual(['eq', 'id', 'copy-1'])
  })
})

describe('lastQuoteFor', () => {
  it('finds the customer\'s most recently made quote, whatever became of it', () => {
    const rows = [
      { id: 'a', client_id: 'c-1', created_at: '2026-09-01T00:00:00Z' },
      { id: 'b', client_id: 'c-1', created_at: '2026-11-01T00:00:00Z' },
      { id: 'c', client_id: 'c-2', created_at: '2026-12-01T00:00:00Z' }
    ]
    expect(lastQuoteFor(rows, 'c-1')?.id).toBe('b')
    expect(lastQuoteFor(rows, 'c-3')).toBeNull()
    expect(lastQuoteFor(rows, '')).toBeNull()
  })
})

describe('makeJobFromQuote', () => {
  it('returns the confirmed server job without issuing partial writes', async () => {
    rpc.mockResolvedValue({ data: 'job-7', error: null })
    await expect(makeJobFromQuote('quote-1')).resolves.toEqual({ jobId: 'job-7' })
    expect(rpc).toHaveBeenCalledWith('fh_make_job_from_quote', { p_quote_id: 'quote-1' })
    expect(builders).toHaveLength(0)
  })
  it('preserves permission failures without falling back to individual inserts', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'Access revoked' } })
    await expect(makeJobFromQuote('quote-1')).rejects.toThrow('Access revoked')
    expect(builders).toHaveLength(0)
  })
  it('refuses an acknowledgement without a confirmed job', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    await expect(makeJobFromQuote('quote-1')).rejects.toThrow('could not be confirmed')
  })
  it('a lost response can be retried through the same server identity', async () => {
    rpc.mockRejectedValueOnce(new Error('Network interrupted')).mockResolvedValueOnce({ data: 'existing-job', error: null })
    await expect(makeJobFromQuote('quote-1')).rejects.toThrow('Network interrupted')
    await expect(makeJobFromQuote('quote-1')).resolves.toEqual({ jobId: 'existing-job' })
    expect(rpc.mock.calls).toEqual([
      ['fh_make_job_from_quote', { p_quote_id: 'quote-1' }],
      ['fh_make_job_from_quote', { p_quote_id: 'quote-1' }]
    ])
    expect(builders).toHaveLength(0)
  })
})

// Audit finding DATA-13: what refreshes after a quote write.
describe('invalidateAfterQuoteWrite', () => {
  function keysAfter(input: Parameters<typeof invalidateAfterQuoteWrite>[1]) {
    const keys: unknown[] = []
    invalidateAfterQuoteWrite({ invalidateQueries: (f: { queryKey: unknown }) => { keys.push(f.queryKey); return Promise.resolve() } } as any, input)
    return keys
  }
  it('refreshes the quotes list, the quote, its lead and its client', () => {
    expect(keysAfter({ quoteId: 'q-1', leadId: 'l-1', clientId: 'c-1' })).toEqual([
      ['quotes'], ['quote', 'q-1'], ['leads'], ['lead', 'l-1'], ['clientDetail', 'c-1']
    ])
  })
  it('refreshes the jobs list too when a job was made', () => {
    expect(keysAfter({ quoteId: 'q-1', clientId: 'c-1', jobMade: true })).toEqual([
      ['quotes'], ['quote', 'q-1'], ['clientDetail', 'c-1'], ['jobs']
    ])
  })
})

// raw-errors-3: plainQuoteError let any message with a space in it through,
// so every PostgREST refusal reached the quote screens as it was.
describe('plainQuoteError', () => {
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })

  it('never shows the database, a gateway page or a lapsed session as they are', () => {
    expect(plainQuoteError({ code: '42501', message: 'new row violates row-level security policy for table "fh_quotes"' }))
      .toBe('Your role does not allow this. Ask an owner or admin.')
    expect(plainQuoteError({ code: '23505', message: 'duplicate key value violates unique constraint "fh_quotes_pkey"' }))
      .toBe('This was already saved. Refresh to see the latest.')
    expect(plainQuoteError({ message: '<html><head><title>502 Bad Gateway</title></head><body><center>cloudflare</center></body></html>' }))
      .toBe('Something went wrong on our side. Try again in a minute.')
    expect(plainQuoteError({ code: 'PGRST303', message: 'JWT expired' })).toBe('Your sign in ran out. Sign in again, then try again.')
    expect(plainQuoteError({ code: '23514', message: 'new row for relation "fh_quotes" violates check constraint "fh_quotes_status_check"' }, 'The quote was not saved. Try again.'))
      .toBe('The quote was not saved. Try again.')
  })

  it('keeps a sentence the app wrote', () => {
    expect(plainQuoteError(new Error('This quote changed on another device. Check it and try again.'))).toBe('This quote changed on another device. Check it and try again.')
  })
})
