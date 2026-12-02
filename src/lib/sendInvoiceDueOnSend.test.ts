import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, newFakeDb, recordingFetch, type FakeDb, type Outbound } from './functionTestDb.ts'

// flows-ops-3, after review: a new invoice defaults to On receipt, and its
// due date counted from the day the draft was saved. A draft saved Nov 29
// and sent Dec 1 arrived two days overdue, Today chased it at once, and
// the customer's email and PDF named a due day already gone. The send
// function now keeps the draft's term and counts it from the send.

let db: FakeDb
let outbound: Outbound[] = []
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fakeSupabase(db) }))

const ORG = '0b0b0b0b-0000-4000-8000-000000000001'
const OWNER = 'user-owner'
const SENT_AT = new Date('2026-12-01T18:00:00.000Z')

function seed(invoice: Record<string, unknown>) {
  db = newFakeDb({
    org_members: [{ id: 'm-owner', org_id: ORG, user_id: OWNER, role: 'owner', joined_at: '2026-01-01T00:00:00Z', revoked_at: null }],
    profiles: [{ user_id: OWNER, org_id: ORG, company_name: 'Red Clay Concrete', company_email: 'office@redclay.example.test' }],
    fh_contacts: [{ id: 'job-1', org_id: ORG, user_id: OWNER, name: 'Kessler Farm Supply', job_title: 'Shop slab', amount: 31800 }],
    fh_invoices: [{ id: 'inv-1', org_id: ORG, user_id: OWNER, contact_id: 'job-1', client_id: 'client-1', title: 'Deposit', description: null, amount: 9540, status: 'draft', issued_at: null, sequence_number: 1053, updated_at: '2026-11-29T15:00:00.000Z', ...invoice }],
    fh_change_orders: [], fh_notes: []
  })
  db.users = { 'tok-owner': { id: OWNER, email: 'dana@example.test' } }
}

beforeEach(() => {
  outbound = []
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(SENT_AT)
  vi.stubEnv('SUPABASE_URL', 'https://db.example.test')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service')
  vi.stubEnv('RESEND_API_KEY', 're_test')
  vi.stubEnv('SEND_EMAIL_FROM', 'notifications@mail.example.test')
  vi.stubGlobal('fetch', vi.fn(recordingFetch(outbound)))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals() })

async function send() {
  const handler = (await import('../../netlify/functions/send-invoice.js')).default
  const res = await handler(new Request('https://app.example.test/api/send-invoice', {
    method: 'POST', headers: { authorization: 'Bearer tok-owner', 'content-type': 'application/json' },
    body: JSON.stringify({
      contact_id: 'job-1', invoice_id: 'inv-1', invoice_updated_at: '2026-11-29T15:00:00.000Z', sender_user_id: OWNER,
      recipient_email: 'orders@kesslerfarm.example.com', recipient_name: 'Kessler Farm Supply', storage_path: `${OWNER}/job-1/x.pdf`, filename: 'invoice.pdf', amount_due: 9540
    })
  }))
  return { status: res.status, body: await res.json() }
}

const row = () => db.tables.fh_invoices[0]

describe('a draft going out for the first time', () => {
  it('saved On receipt two days ago is due the day it is sent, not overdue', async () => {
    seed({ created_at: '2026-11-29T15:00:00.000Z', due_at: '2026-11-29T15:00:00.000Z' })
    const res = await send()
    expect(res.status).toBe(200)
    expect(row().status).toBe('sent')
    expect(row().due_at).toBe(res.body.sent_at)
    // Read the way the invoice, Money and Today read it: sent, not overdue.
    const { classifyInvoice } = await import('./moneyView.ts')
    expect(classifyInvoice(row(), 9540, SENT_AT).status).toBe('sent')
  })

  it('keeps a 14 day term, counted from the send', async () => {
    seed({ created_at: '2026-11-29T15:00:00.000Z', due_at: '2026-12-13T15:00:00.000Z' })
    const res = await send()
    expect(res.status).toBe(200)
    expect(row().due_at).toBe('2026-12-15T18:00:00.000Z')
  })

  it('leaves a draft with no due date without one', async () => {
    seed({ created_at: '2026-11-29T15:00:00.000Z', due_at: null })
    await send()
    expect(row().status).toBe('sent')
    expect(row().due_at).toBeNull()
  })
})

describe('an invoice that is already out', () => {
  it('keeps its due date when it is emailed again', async () => {
    seed({ status: 'sent', issued_at: '2026-11-12T15:00:00.000Z', created_at: '2026-11-12T15:00:00.000Z', due_at: '2026-11-27T15:00:00.000Z' })
    const res = await send()
    expect(res.status).toBe(200)
    expect(row().due_at).toBe('2026-11-27T15:00:00.000Z')
  })
})
