import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, newFakeDb, recordingFetch, type FakeDb, type Outbound } from './functionTestDb.ts'

// The quote email and what the server tells the company say Quote (owner
// call 2, 2026-12-02; docs/design/naming.md). The email went out as
// "Proposal for Driveway" with "Please find the proposal", the attachment
// fell back to proposal-<id>.pdf, the activity line read "Proposal sent
// to", the bell said "Customer viewed your proposal", and a refused
// approval told the customer "This proposal has expired". Every one of
// them says quote now. Nothing is sent: fetch is recorded.

let db: FakeDb
let outbound: Outbound[] = []
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fakeSupabase(db) }))

const ORG = '0b0b0b0b-0000-4000-8000-000000000001'
const OWNER = 'user-owner'
const OLD_WORD = /\b(estimates?|proposals?|bids?)\b/i

beforeEach(() => {
  db = newFakeDb({
    org_members: [{ id: 'm-owner', org_id: ORG, user_id: OWNER, role: 'owner', joined_at: '2026-01-01T00:00:00Z', revoked_at: null }],
    profiles: [{ user_id: OWNER, org_id: ORG, company_name: 'Parker Concrete' }],
    fh_clients: [{ id: 'client-1', org_id: ORG, user_id: OWNER, name: 'Dana Smith' }],
    fh_quotes: [{ id: 'q1', org_id: ORG, user_id: OWNER, client_id: 'client-1', title: 'Driveway', status: 'draft' }],
    fh_public_links: [], fh_notes: []
  })
  db.users = { 'tok-owner': { id: OWNER, email: 'jesse@example.test' } }
  outbound = []
  vi.stubEnv('SUPABASE_URL', 'https://db.example.test')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service')
  vi.stubEnv('RESEND_API_KEY', 're_test')
  vi.stubEnv('SEND_EMAIL_FROM', 'notifications@mail.example.test')
  vi.stubGlobal('fetch', vi.fn(recordingFetch(outbound)))
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

async function sendQuote(body: Record<string, unknown> = {}) {
  const handler = (await import('../../netlify/functions/send-quote.js')).default
  const res = await handler(new Request('https://fieldhorse.example.test/api/send-quote', {
    method: 'POST', headers: { authorization: 'Bearer tok-owner', 'content-type': 'application/json' },
    body: JSON.stringify({ quote_id: 'q1', sender_user_id: OWNER, recipient_email: 'dana@example.test', storage_path: `${OWNER}/quotes/q1/a.pdf`, ...body })
  }))
  expect(res.status).toBe(200)
  return outbound.find((o) => o.host === 'api.resend.com')!.body
}

describe('the quote email', () => {
  it('is subject Quote for the job, and asks them to find the quote attached', async () => {
    const mail = await sendQuote()
    expect(mail.subject).toBe('Quote for Driveway')
    expect(mail.text).toContain('Please find the quote for Driveway attached.')
    expect(mail.html).toContain('Please find the quote for <strong>Driveway</strong> attached.')
    expect(mail.text).not.toMatch(OLD_WORD)
    expect(mail.html).not.toMatch(OLD_WORD)
  })

  it('names the attachment quote-<id>.pdf when the app sends no file name, and keeps the one it sends', async () => {
    const mail = await sendQuote()
    expect(mail.attachments[0].filename).toMatch(/^quote-[A-Za-z0-9_-]+\.pdf$/)
    // The recorder holds this array, so empty it in place.
    outbound.length = 0
    const named = await sendQuote({ filename: 'Quote_PCC-2026-A1B2_Dana_Smith.pdf', send_id: 'send-2' })
    expect(named.attachments[0].filename).toBe('Quote_PCC-2026-A1B2_Dana_Smith.pdf')
  })

  it('writes Quote sent to in the activity history', async () => {
    await sendQuote()
    const lines = db.tables.fh_notes.map((n) => n.text)
    expect(lines.some((t) => /^Quote sent to dana@example\.test/.test(t))).toBe(true)
    expect(lines.filter((t) => OLD_WORD.test(t))).toEqual([])
  })
})

describe('the signature request', () => {
  it('asks the customer to sign their quote', async () => {
    const { envelopeSubject } = await import('../../netlify/functions/docusign-send.js')
    expect(envelopeSubject(undefined, 'Bath remodel')).toBe('Please sign your quote for Bath remodel')
    expect(envelopeSubject(undefined, null)).toBe('Please sign your quote')
  })
})

describe('what the server says about a customer quote link', () => {
  it('a refused approval names the quote', async () => {
    const { documentChanged } = await import('../../netlify/functions/lib/quoteApproval.js')
    const source = (await import('node:fs')).readFileSync(new URL('../../netlify/functions/public-link-approve.js', import.meta.url), 'utf8')
    // Every message the approve function can answer with, and the label it
    // gives documentChanged.
    const messages = [...source.matchAll(/message: '([^']+)'/g)].map((m) => m[1])
    const labels = [...source.matchAll(/documentChanged\('([^']+)'\)/g)].map((m) => m[1])
    expect(messages.length).toBeGreaterThan(5)
    expect(messages.filter((m) => OLD_WORD.test(m))).toEqual([])
    expect(labels.length).toBeGreaterThan(0)
    for (const label of labels) expect(documentChanged(label).message).toMatch(/^This quote changed since you opened it\./)
  })

  it('the bell says the customer viewed your quote, for a quote and for a job\'s quote', async () => {
    const { viewedLabelFor } = await import('../../netlify/functions/public-link.js')
    expect(viewedLabelFor({ kind: 'proposal', quote_id: 'q1' }).kindLabel).toBe('quote')
    expect(viewedLabelFor({ kind: 'proposal', contact_id: 'job-1' }).kindLabel).toBe('quote')
  })
})
