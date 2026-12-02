import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, newFakeDb, recordingFetch, type FakeDb, type Outbound } from './functionTestDb.ts'

// An invoice or statement email always says how to pay (first-impression-5):
// the company's payment link, else its own payment details, else who to call
// or text (or email) to arrange it, in the words the customer's page uses.
// A new company has no link and no details, and its email used to give the
// total and nothing about how to pay it.

let db: FakeDb
let outbound: Outbound[] = []
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fakeSupabase(db) }))

const ORG = '0b0b0b0b-0000-4000-8000-000000000001'
const OWNER = 'user-owner'

function seed(profile: Record<string, unknown> = {}) {
  db = newFakeDb({
    organizations: [{ id: ORG, name: 'Oak and Stone Builders' }],
    org_members: [{ id: 'm-owner', org_id: ORG, user_id: OWNER, role: 'owner', joined_at: '2026-01-01T00:00:00Z', revoked_at: null }],
    profiles: [{ user_id: OWNER, org_id: ORG, company_name: 'Oak and Stone Builders', company_email: 'office@oakandstone.example.test', company_phone: '615 555 0100', payment_link: '', payment_instructions: '', ...profile }],
    fh_clients: [{ id: 'client-1', org_id: ORG, user_id: OWNER, name: 'Dana Whitfield', company_name: null, email: 'dana@example.test' }],
    fh_contacts: [{ id: 'job-1', org_id: ORG, user_id: OWNER, client_id: 'client-1', name: 'Dana Whitfield', job_title: 'Deck rebuild', amount: 20458, email: 'dana@example.test', stage: 'job', proposal_status: 'approved' }],
    fh_invoices: [{ id: 'inv-1', org_id: ORG, user_id: OWNER, contact_id: 'job-1', client_id: 'client-1', title: 'Deposit', description: null, amount: 10229, status: 'sent', due_at: null, issued_at: '2026-11-20T00:00:00Z', sequence_number: 1, updated_at: '2026-11-20T00:00:00Z' }],
    fh_change_orders: [], fh_notes: []
  })
  db.users = { 'tok-owner': { id: OWNER, email: 'owner@example.test' } }
}

beforeEach(() => {
  seed()
  outbound = []
  vi.stubEnv('SUPABASE_URL', 'https://db.example.test')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service')
  vi.stubEnv('RESEND_API_KEY', 're_test')
  vi.stubEnv('SEND_EMAIL_FROM', 'notifications@mail.example.test')
  vi.stubGlobal('fetch', vi.fn(recordingFetch(outbound)))
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

const senders = {
  invoice: {
    file: 'send-invoice.js',
    load: () => import('../../netlify/functions/send-invoice.js'),
    body: { contact_id: 'job-1', invoice_id: 'inv-1', invoice_updated_at: '2026-11-20T00:00:00Z', sender_user_id: OWNER, recipient_email: 'dana@example.test', recipient_name: 'Dana Whitfield', storage_path: `${OWNER}/job-1/invoice.pdf`, filename: 'invoice.pdf', amount_due: 10229 }
  },
  statement: {
    file: 'send-statement.js',
    load: () => import('../../netlify/functions/send-statement.js'),
    body: { client_id: 'client-1', sender_user_id: OWNER, recipient_email: 'dana@example.test', storage_path: `${OWNER}/client-1/statement.pdf`, total_due: 12079.5 }
  }
} as const

async function mail(kind: keyof typeof senders) {
  const s = senders[kind]
  const handler = (await s.load()).default
  const res = await handler(new Request(`https://app.example.test/api/${s.file.replace('.js', '')}`, {
    method: 'POST', headers: { authorization: 'Bearer tok-owner', 'content-type': 'application/json' },
    body: JSON.stringify(s.body)
  }))
  expect(res.status).toBe(200)
  return outbound.filter((o) => o.host === 'api.resend.com').at(-1)!.body as { text: string; html: string }
}

describe('the invoice and statement emails say how to pay', () => {
  for (const kind of ['invoice', 'statement'] as const) {
    it(`the ${kind} email from a company with no payment link or details says to call or text the company`, async () => {
      const m = await mail(kind)
      // Said as us: the email signs off with the company's name once
      // (first-impression-22).
      expect(m.text).toContain('To pay, call or text us at (615) 555-0100.')
      expect(m.html).toContain('To pay, call or text us at (615) 555-0100.')
    })

    it(`the ${kind} email from a company with no phone says to email it`, async () => {
      seed({ company_phone: '' })
      const m = await mail(kind)
      expect(m.text).toContain('To pay, email us at office@oakandstone.example.test.')
    })

    it(`the ${kind} email keeps the company's own payment details and link, and adds no call line`, async () => {
      seed({ payment_instructions: 'Zelle to pay@oakandstone.example.test.', payment_link: 'https://pay.example.test/oak' })
      const m = await mail(kind)
      expect(m.text).toContain('Zelle to pay@oakandstone.example.test.')
      expect(m.text).toContain('Pay online: https://pay.example.test/oak')
      expect(m.text).not.toContain('To pay, call')
    })
  }
})
