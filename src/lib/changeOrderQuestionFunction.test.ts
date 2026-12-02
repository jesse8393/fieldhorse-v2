// A customer can ask about a change order, or say no to it, from its link,
// as a quote's customer can ask for changes (first-impression-23). The
// question goes to the contractor through the request changes endpoint:
// an activity note on the job and an alert, with the change order left as
// it was, so the customer can still approve it. No table changes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fakeSupabase, type Row } from './publicLinkTestDb.ts'

let currentFake: ReturnType<typeof fakeSupabase> | null = null
vi.mock('@supabase/supabase-js', () => ({ createClient: () => currentFake }))
vi.mock('../../netlify/functions/lib/push.js', () => ({ sendPushToUser: async () => {} }))

const { default: changesHandler } = await import('../../netlify/functions/public-link-request-changes.js')

function tables(co: Partial<Row> = {}, link: Partial<Row> = {}) {
  return {
    fh_public_links: [{
      id: 'link-co', token: 'co1', kind: 'change_order', user_id: 'owner', org_id: 'org-1',
      contact_id: 'job-1', quote_id: null, client_id: null, change_order_id: 'co-1',
      revoked_at: null, expires_at: null, ...link
    }],
    fh_change_orders: [
      { id: 'co-1', contact_id: 'job-1', user_id: 'owner', org_id: 'org-1', sequence_number: 2, title: 'Pergola over dining area', amount: 4950, status: 'sent', updated_at: '2026-11-30T15:00:00.000Z', ...co },
      // Another company's change order with the same job id never answers.
      { id: 'co-x', contact_id: 'job-1', user_id: 'other', org_id: 'org-2', sequence_number: 1, title: 'Not theirs', amount: 10, status: 'sent' }
    ],
    fh_contacts: [{ id: 'job-1', user_id: 'owner', org_id: 'org-1', name: 'Dana Whitfield', job_title: 'Deck rebuild', stage: 'job' }],
    fh_notes: [],
    fh_notifications: [],
    profiles: [{ user_id: 'owner', company_name: 'Oak and Stone Builders' }],
    org_members: [{ org_id: 'org-1', user_id: 'owner', role: 'owner', revoked_at: null, joined_at: '2026-01-01T00:00:00.000Z' }]
  }
}

beforeEach(() => {
  vi.stubEnv('SUPABASE_URL', 'https://example.supabase.co')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service')
})
afterEach(() => { vi.unstubAllEnvs(); currentFake = null })

const ask = (body: Row) => changesHandler(new Request('https://x.test/api/public-link-request-changes', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
}))

describe('a question about a change order', () => {
  it('reaches the contractor and leaves the change order open', async () => {
    currentFake = fakeSupabase(tables())
    const res = await ask({ token: 'co1', requester_name: 'Dana Whitfield', request_text: 'Can the pergola be 10 by 10 instead?' })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, requested_by: 'Dana Whitfield' })
    const t = currentFake.tables
    expect(t.fh_change_orders[0].status).toBe('sent')
    expect(t.fh_notes).toHaveLength(1)
    expect(t.fh_notes[0]).toMatchObject({
      contact_id: 'job-1',
      org_id: 'org-1',
      category: 'activity',
      text: 'Question about change order #2, Pergola over dining area, from Dana Whitfield: Can the pergola be 10 by 10 instead?'
    })
    expect(t.fh_notifications[0]).toMatchObject({ kind: 'change_order_question', link: '/jobs/job-1?tab=change_orders' })
    expect(t.fh_notifications[0].body).toContain('Can the pergola be 10 by 10 instead?')
  })

  it('takes a plain No as an answer', async () => {
    currentFake = fakeSupabase(tables())
    const res = await ask({ token: 'co1', requester_name: 'Dana Whitfield', request_text: 'No' })
    expect(res.status).toBe(200)
    expect(currentFake.tables.fh_notes[0].text).toBe('Question about change order #2, Pergola over dining area, from Dana Whitfield: No')
    expect(currentFake.tables.fh_change_orders[0].status).toBe('sent')
  })

  it('is refused once the change order is approved, declined, void or back in draft', async () => {
    for (const [status, code] of [['approved', 409], ['rejected', 410], ['void', 410], ['draft', 410]] as const) {
      currentFake = fakeSupabase(tables({ status }))
      expect((await ask({ token: 'co1', requester_name: 'Dana', request_text: 'A question.' })).status, status).toBe(code)
      expect(currentFake.tables.fh_notes).toHaveLength(0)
    }
  })

  it('is refused for a revoked or expired link, or one with no change order', async () => {
    currentFake = fakeSupabase(tables({}, { revoked_at: '2026-11-01T00:00:00.000Z' }))
    expect((await ask({ token: 'co1', requester_name: 'Dana', request_text: 'A question.' })).status).toBe(404)
    currentFake = fakeSupabase(tables({}, { expires_at: '2020-01-01T00:00:00.000Z' }))
    expect((await ask({ token: 'co1', requester_name: 'Dana', request_text: 'A question.' })).status).toBe(404)
    currentFake = fakeSupabase(tables({}, { change_order_id: null }))
    expect((await ask({ token: 'co1', requester_name: 'Dana', request_text: 'A question.' })).status).toBe(404)
    expect(currentFake.tables.fh_notes).toHaveLength(0)
  })

  it('never reaches another company\'s change order', async () => {
    currentFake = fakeSupabase(tables({}, { change_order_id: 'co-x' }))
    expect((await ask({ token: 'co1', requester_name: 'Dana', request_text: 'A question.' })).status).toBe(410)
    expect(currentFake.tables.fh_notes).toHaveLength(0)
  })
})
