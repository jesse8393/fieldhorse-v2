// What the send functions answer is shown on the phone as it is, so it uses
// the owner's word for the person the work is for: customer, never client
// (docs/design/naming.md).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, newFakeDb, recordingFetch, type FakeDb, type Outbound } from './functionTestDb.ts'

let db: FakeDb
let outbound: Outbound[] = []
let lookup: { error?: string; row?: Record<string, unknown> } = {}
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fakeSupabase(db) }))
vi.mock('../../netlify/functions/lib/orgAccess.js', async (original) => ({
  ...(await original<typeof import('../../netlify/functions/lib/orgAccess.js')>()),
  loadAccessibleRow: async () => lookup
}))

const ORG = '0b0b0b0b-0000-4000-8000-000000000002'
const OWNER = 'user-owner'

beforeEach(() => {
  db = newFakeDb({
    organizations: [{ id: ORG, name: 'Parker Concrete' }],
    org_members: [{ id: 'm-owner', org_id: ORG, user_id: OWNER, role: 'owner', joined_at: '2026-01-01T00:00:00Z', revoked_at: null }],
    profiles: [{ user_id: OWNER, org_id: ORG, company_name: 'Parker Concrete', company_email: 'office@parker.example.test' }],
    fh_clients: [{ id: 'cl-1', org_id: ORG, user_id: OWNER, name: 'Rosa Delgado', email: 'rosa@example.test' }]
  })
  db.users = { 'tok-owner': { id: OWNER, email: 'jesse@example.test' } }
  outbound = []
  lookup = {}
  vi.stubEnv('SUPABASE_URL', 'https://db.example.test')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service')
  vi.stubEnv('RESEND_API_KEY', 're_test')
  vi.stubEnv('SEND_EMAIL_FROM', 'notifications@mail.example.test')
  vi.stubGlobal('fetch', vi.fn(recordingFetch(outbound)))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const statement = () => new Request('https://app.example.test/api/send-statement', {
  method: 'POST',
  headers: { authorization: 'Bearer tok-owner', 'content-type': 'application/json' },
  body: JSON.stringify({ client_id: 'cl-1', sender_user_id: OWNER, recipient_email: 'rosa@example.test', storage_path: `${OWNER}/cl-1/s.pdf`, total_due: 3800 })
})

describe('send-statement', () => {
  it('says it could not load the customer when the lookup fails', async () => {
    lookup = { error: 'lookup_failed' }
    const handler = (await import('../../netlify/functions/send-statement.js')).default
    const res = await handler(statement())
    expect(res.status).toBe(500)
    const answer = await res.json()
    expect(answer.message).toBe('Could not load this customer. Try again.')
    expect(JSON.stringify(answer.message)).not.toMatch(/\bclients?\b/i)
    expect(outbound).toHaveLength(0)
  })
})
