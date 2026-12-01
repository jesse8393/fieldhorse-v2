import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, newFakeDb, recordingFetch, type FakeDb, type Outbound } from './functionTestDb.ts'

// flows-ops-11: sending a reminder left no mark, so the owner could not
// tell who had already been chased. Emailing an invoice that is already
// out now records when, on the invoice, and the job's activity line says
// it was a reminder. A first send records neither.

let db: FakeDb
let outbound: Outbound[] = []
// Stands in for a database where the column has not been added yet.
let columnMissing = false
const refusedWrites: unknown[] = []

function client() {
  const real = fakeSupabase(db)
  return {
    ...real,
    from: (table: string) => {
      const query: any = real.from(table)
      const update = query.update.bind(query)
      query.update = (payload: Record<string, unknown>) => {
        if (!columnMissing || !('last_reminded_at' in payload)) return update(payload)
        refusedWrites.push(payload)
        const refused: any = { eq: () => refused, then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: { code: 'PGRST204', message: "Could not find the 'last_reminded_at' column of 'fh_invoices' in the schema cache" } }).then(ok) }
        return refused
      }
      return query
    }
  }
}
vi.mock('@supabase/supabase-js', () => ({ createClient: () => client() }))

const ORG = '0b0b0b0b-0000-4000-8000-000000000001'
const OWNER = 'user-owner'

function seed(invoice: Record<string, unknown> = {}) {
  db = newFakeDb({
    org_members: [{ id: 'm-owner', org_id: ORG, user_id: OWNER, role: 'owner', joined_at: '2026-01-01T00:00:00Z', revoked_at: null }],
    profiles: [{ user_id: OWNER, org_id: ORG, company_name: 'Red Clay Concrete', company_email: 'office@redclay.example.test' }],
    fh_contacts: [{ id: 'job-1', org_id: ORG, user_id: OWNER, name: 'Oak Hollow Community Church', job_title: 'Parking lot patch', amount: 46200 }],
    fh_invoices: [{ id: 'inv-1', org_id: ORG, user_id: OWNER, contact_id: 'job-1', client_id: 'client-1', title: 'Mobilization', description: null, amount: 13860, status: 'sent', due_at: '2026-11-27T00:00:00Z', issued_at: '2026-11-12T00:00:00Z', sequence_number: 1049, updated_at: '2026-11-12T00:00:00Z', ...invoice }],
    fh_change_orders: [], fh_notes: []
  })
  db.users = { 'tok-owner': { id: OWNER, email: 'dana@example.test' } }
}

beforeEach(() => {
  seed()
  outbound = []
  columnMissing = false
  refusedWrites.length = 0
  vi.stubEnv('SUPABASE_URL', 'https://db.example.test')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service')
  vi.stubEnv('RESEND_API_KEY', 're_test')
  vi.stubEnv('SEND_EMAIL_FROM', 'notifications@mail.example.test')
  vi.stubGlobal('fetch', vi.fn(recordingFetch(outbound)))
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

async function send() {
  const handler = (await import('../../netlify/functions/send-invoice.js')).default
  const res = await handler(new Request('https://app.example.test/api/send-invoice', {
    method: 'POST', headers: { authorization: 'Bearer tok-owner', 'content-type': 'application/json' },
    body: JSON.stringify({
      contact_id: 'job-1', invoice_id: 'inv-1', invoice_updated_at: '2026-11-12T00:00:00Z', sender_user_id: OWNER,
      recipient_email: 'facilities@oakhollow.example.org', recipient_name: 'Oak Hollow', storage_path: `${OWNER}/job-1/x.pdf`, filename: 'invoice.pdf', amount_due: 13860
    })
  }))
  return { status: res.status, body: await res.json() }
}

const invoiceRow = () => db.tables.fh_invoices[0]
const activity = () => db.tables.fh_notes.map((n) => n.text)

describe('emailing an invoice that is already out', () => {
  it('records when the reminder went and says so in the job activity', async () => {
    const res = await send()
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ ok: true, reminder: true })
    expect(invoiceRow().last_reminded_at).toBe(res.body.sent_at)
    expect(Number.isNaN(Date.parse(invoiceRow().last_reminded_at))).toBe(false)
    expect(invoiceRow().status).toBe('sent')
    expect(invoiceRow().issued_at).toBe('2026-11-12T00:00:00Z')
    expect(activity()).toEqual(['Reminder sent to facilities@oakhollow.example.org ($13,860.00)'])
  })

  it('counts an invoice stored as overdue the same way', async () => {
    seed({ status: 'overdue' })
    const res = await send()
    expect(res.body.reminder).toBe(true)
    expect(invoiceRow().last_reminded_at).toBe(res.body.sent_at)
  })

  it('still sends and answers ok when the database has no column for it yet', async () => {
    columnMissing = true
    const res = await send()
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
    expect(refusedWrites).toHaveLength(1)
    expect(outbound.filter((o) => o.host === 'api.resend.com')).toHaveLength(1)
    expect(invoiceRow().status).toBe('sent')
    expect(invoiceRow().last_reminded_at).toBeUndefined()
    expect(activity()).toEqual(['Reminder sent to facilities@oakhollow.example.org ($13,860.00)'])
  })
})

describe('a first send is not a reminder', () => {
  it('marks a draft sent and records no reminder', async () => {
    seed({ status: 'draft', issued_at: null })
    const res = await send()
    expect(res.status).toBe(200)
    expect(res.body.reminder).toBe(false)
    expect(invoiceRow().status).toBe('sent')
    expect(invoiceRow().last_reminded_at).toBeUndefined()
    expect(activity()).toEqual(['Invoice sent to facilities@oakhollow.example.org ($13,860.00)'])
  })

  it('records no reminder when a paid invoice is sent again as a copy', async () => {
    seed({ status: 'paid' })
    const res = await send()
    expect(res.status).toBe(200)
    expect(res.body.reminder).toBe(false)
    expect(invoiceRow().last_reminded_at).toBeUndefined()
    expect(activity()).toEqual(['Invoice sent to facilities@oakhollow.example.org ($13,860.00)'])
  })
})
