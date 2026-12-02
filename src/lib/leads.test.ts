import { beforeEach, describe, expect, it, vi } from 'vitest'

type Call = [string, ...unknown[]]
const responses: { data: unknown; error: unknown }[] = []
const builders: Call[][] = []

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

vi.mock('./supabase.ts', () => ({ supabase: { from: (table: string) => { const b = builder(); builders[builders.length - 1].push(['from', table]); return b } } }))

const { contactChanges, createLead, deleteLead, leadToQuoteDraft, markLeadLost, markLeadQuoted, updateLead, updateLeadClient } = await import('./leads.ts')

function callsOf(index: number, method: string) {
  return builders[index].filter((c) => c[0] === method)
}

beforeEach(() => {
  responses.length = 0
  builders.length = 0
})

const lead = {
  id: 'lead-1',
  client_id: 'client-1',
  title: 'Deck rebuild',
  job_type: 'deck',
  notes: 'Wants cedar, call after 5',
  source: 'referral',
  referred_by: 'Bob',
  status: 'open',
  quote_id: null,
  follow_up_on: null,
  last_contact: null,
  org_id: 'org-1',
  origin_contact_id: null,
  user_id: 'user-1',
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
}

describe('leadToQuoteDraft', () => {
  it('copies the client, title and job type, points at the lead, and keeps the notes off the quote (S11)', () => {
    const draft = leadToQuoteDraft(lead)
    expect(draft.client_id).toBe('client-1')
    expect(draft.title).toBe('Deck rebuild')
    expect(draft.job_type).toBe('deck')
    // Lead notes are internal ("Husband says no more than 5k. Gate code
    // 4411."); the scope prints on the customer's proposal.
    expect(draft.scope_text).toBeNull()
    expect(draft.lead_id).toBe('lead-1')
  })

  it('leaves missing fields null', () => {
    const draft = leadToQuoteDraft({ ...lead, title: null, job_type: null, notes: null })
    expect(draft.title).toBeNull()
    expect(draft.job_type).toBeNull()
    expect(draft.scope_text).toBeNull()
  })
})

describe('createLead', () => {
  it('inserts an open lead and returns the row', async () => {
    responses.push({ data: { ...lead }, error: null })
    const row = await createLead({ userId: 'user-1', orgId: 'org-1', clientId: 'client-1', title: '  Deck rebuild ', notes: 'Wants cedar, call after 5' })
    expect(row.id).toBe('lead-1')
    expect(callsOf(0, 'from')[0][1]).toBe('fh_leads')
    const inserted = callsOf(0, 'insert')[0][1] as Record<string, unknown>
    expect(inserted).toMatchObject({ user_id: 'user-1', org_id: 'org-1', client_id: 'client-1', title: 'Deck rebuild', status: 'open' })
    expect(inserted.source).toBeNull()
  })

  it('throws when the insert fails', async () => {
    responses.push({ data: null, error: { message: 'boom' } })
    // The screen shows this message, so it is a plain sentence (DATA-22).
    await expect(createLead({ userId: 'u', orgId: 'o', clientId: 'c' })).rejects.toThrow('Could not save this lead. Check your connection and try again.')
  })
})

describe('markLeadQuoted', () => {
  it('sets the status and the quote id', async () => {
    await markLeadQuoted('lead-1', 'quote-9')
    expect(callsOf(0, 'from')[0][1]).toBe('fh_leads')
    expect(callsOf(0, 'update')[0][1]).toMatchObject({ status: 'quoted', quote_id: 'quote-9' })
    expect(callsOf(0, 'eq')[0]).toEqual(['eq', 'id', 'lead-1'])
  })
})

describe('markLeadLost', () => {
  it('sets the status to lost', async () => {
    await markLeadLost('lead-1')
    expect(callsOf(0, 'update')[0][1]).toMatchObject({ status: 'lost' })
    expect(callsOf(0, 'eq')[0]).toEqual(['eq', 'id', 'lead-1'])
  })
})

describe('createLead retried after a lost answer (DATA-12, DATA-22)', () => {
  it('sends the id minted by the form', async () => {
    responses.push({ data: { id: 'lead-x' }, error: null })
    await createLead({ id: 'lead-x', userId: 'u1', orgId: null, clientId: 'c1' })
    expect(callsOf(0, 'insert')[0][1]).toMatchObject({ id: 'lead-x' })
  })

  it('reads back the row the first try made when the id already exists', async () => {
    responses.push({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "fh_leads_pkey"' } })
    responses.push({ data: { id: 'lead-x', title: 'Shed slab' }, error: null })
    expect(await createLead({ id: 'lead-x', userId: 'u1', orgId: null, clientId: 'c1' })).toEqual({ id: 'lead-x', title: 'Shed slab' })
    expect(callsOf(1, 'eq')).toContainEqual(['eq', 'id', 'lead-x'])
  })

  it('fails in a plain sentence, never the database text', async () => {
    responses.push({ data: null, error: { message: 'TypeError: Failed to fetch' } })
    await expect(createLead({ id: 'lead-x', userId: 'u1', orgId: null, clientId: 'c1' })).rejects.toThrow('Could not save this lead. Check your connection and try again.')
  })
})

describe('correcting a lead\'s phone, email and address (forms-10)', () => {
  const saved = { phone: '6155550111', email: 'pat@example.com', address: '88 Mill Creek Rd' }

  it('writes only what changed, trimmed', () => {
    expect(contactChanges(saved, { phone: ' 615-555-0199 ', email: 'pat@example.com', address: '88 Mill Creek Rd' })).toEqual({ phone: '615-555-0199' })
    expect(contactChanges(saved, { phone: '6155550111', email: ' Pat@Example.com ', address: '88 Mill Creek Rd ' })).toEqual({})
  })

  it('clears a field that was emptied, and fills one the client never had', () => {
    expect(contactChanges(saved, { phone: '', email: 'pat@example.com', address: '88 Mill Creek Rd' })).toEqual({ phone: null })
    expect(contactChanges({ phone: null, email: null, address: null }, { phone: '', email: '', address: '12 Old Pike' })).toEqual({ address: '12 Old Pike' })
    expect(contactChanges(null, { phone: '', email: '', address: '' })).toEqual({})
  })

  it('saves to the client the lead belongs to', async () => {
    responses.push({ data: [{ id: 'client-1' }], error: null })
    await updateLeadClient('client-1', { phone: '615-555-0199' })
    expect(callsOf(0, 'from')[0][1]).toBe('fh_clients')
    expect(callsOf(0, 'update')[0][1]).toEqual({ phone: '615-555-0199' })
    expect(callsOf(0, 'eq')[0]).toEqual(['eq', 'id', 'client-1'])
  })

  it('says so when no client row changed, and passes a refusal on for the screen to word', async () => {
    responses.push({ data: [], error: null })
    await expect(updateLeadClient('client-1', { phone: '1' })).rejects.toThrow('This customer may have been removed. Refresh and try again.')
    const refused = { code: '42501', message: 'new row violates row-level security policy' }
    responses.push({ data: null, error: refused })
    await expect(updateLeadClient('client-1', { phone: '1' })).rejects.toBe(refused)
  })
})

describe('deleteLead (flows-sales-17)', () => {
  it('removes the one lead and asks for it back, so nothing removed is not a success', async () => {
    responses.push({ data: [{ id: 'lead-1' }], error: null })
    await deleteLead('lead-1')
    expect(callsOf(0, 'from')[0][1]).toBe('fh_leads')
    expect(callsOf(0, 'delete')).toHaveLength(1)
    expect(callsOf(0, 'eq')[0]).toEqual(['eq', 'id', 'lead-1'])
    expect(callsOf(0, 'select')[0]).toEqual(['select', 'id'])
  })

  it('says so when no row was removed', async () => {
    responses.push({ data: [], error: null })
    await expect(deleteLead('lead-1')).rejects.toThrow('This lead may already be gone. Refresh and try again.')
  })
})

// states-19: a failed save names one cause. The writers pass the cause on
// as it came, and the screen words it once.
describe('a lead save that fails', () => {
  it('passes the cause on instead of blaming the connection for everything', async () => {
    const server = { code: 'XX000', message: 'internal server error' }
    responses.push({ data: null, error: server })
    await expect(updateLead('lead-1', { follow_up_on: null })).rejects.toBe(server)
    responses.push({ data: null, error: server })
    await expect(markLeadLost('lead-1')).rejects.toBe(server)
  })

  it('says the lead may be gone when no row changed', async () => {
    responses.push({ data: [], error: null })
    await expect(updateLead('lead-1', { follow_up_on: null })).rejects.toThrow('This lead may have been removed. Refresh and try again.')
  })
})
