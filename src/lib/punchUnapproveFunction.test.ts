// org-punch-unapprove: the approver takes back an approval they just made
// (flows-ops-r2). Approve and Approve all were final after one tap, and an
// approved shift can no longer be edited. The handler runs for real against
// an in memory database.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeClient, newState, type FakeState } from './teamAccountFakeSupabase'

let state: FakeState
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fakeClient(state) }))

import unapprove from '../../netlify/functions/org-punch-unapprove.js'

const ORG = '0b0b0b0b-0000-4000-8000-000000000001'
const OTHER_ORG = '0b0b0b0b-0000-4000-8000-000000000002'
const OWNER = 'user-owner'
const MANAGER = 'user-manager'
const CREW = 'user-crew'
// Tuesday 1 December 2026, 9:15 am Central.
const NOW = new Date('2026-12-01T15:15:00Z')
const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000).toISOString()

const post = (token: string, body: unknown) => new Request('https://app.example.test/api/org-punch-unapprove', {
  method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
})
const shift = (id: string, extra: Record<string, unknown> = {}) => ({
  id, org_id: ORG, user_id: CREW, contact_id: 'job-1',
  punch_in_at: '2026-11-30T13:10:00Z', punch_out_at: '2026-11-30T21:00:00Z', break_minutes: 0, hourly_rate: 28,
  notes: null, flagged: false, flag_reason: null, approved_at: minutesAgo(1), approved_by: OWNER, ...extra,
})
const run = async (token: string, body: Record<string, unknown>) => {
  const res = await unapprove(post(token, { org_id: ORG, tz: 'America/Chicago', ...body }))
  return { status: res.status, body: await res.json() }
}
const row = (id: string) => state.tables.fh_time_punches.find((p) => p.id === id)!

describe('org-punch-unapprove', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    state = newState({
      org_members: [
        { id: 'm-owner', org_id: ORG, user_id: OWNER, role: 'owner', joined_at: '2026-01-01T00:00:00Z', revoked_at: null },
        { id: 'm-manager', org_id: ORG, user_id: MANAGER, role: 'manager', joined_at: '2026-02-01T00:00:00Z', revoked_at: null },
        { id: 'm-crew', org_id: ORG, user_id: CREW, role: 'crew', joined_at: '2026-03-01T00:00:00Z', revoked_at: null },
      ],
      profiles: [{ user_id: OWNER, full_name: 'Dana Whitfield' }],
      fh_time_punches: [
        shift('p-just'),
        shift('p-two', { notes: 'Poured the apron' }),
        shift('p-old', { approved_at: minutesAgo(13 * 60) }),
        shift('p-theirs', { approved_by: MANAGER }),
        shift('p-pending', { approved_at: null, approved_by: null }),
        shift('p-elsewhere', { org_id: OTHER_ORG }),
      ],
    })
    state.users = {
      'tok-owner': { id: OWNER, email: 'dana@example.test' },
      'tok-manager': { id: MANAGER, email: 'office@example.test' },
      'tok-crew': { id: CREW, email: 'jo@example.test' },
    }
    vi.stubEnv('SUPABASE_URL', 'https://db.example.test')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service')
    vi.stubEnv('SUPABASE_ANON_KEY', 'test-anon')
  })
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers() })

  it('puts the shift back to waiting and writes who approved it and who took it back', async () => {
    const { status, body } = await run('tok-owner', { punch_ids: ['p-just', 'p-two'] })
    expect(status).toBe(200)
    expect(body.reopened_ids).toEqual(['p-just', 'p-two'])
    expect(body.skipped_ids).toEqual([])
    expect(row('p-just')).toMatchObject({ approved_at: null, approved_by: null, hourly_rate: 28 })
    const notes = String(row('p-just').notes)
    expect(notes).toContain('Approved by Dana Whitfield at 9:14 am on Dec 1, 2026')
    expect(notes).toContain('taken back at 9:15 am')
    // A note already on the shift stays, with the line under it.
    expect(String(row('p-two').notes).startsWith('Poured the apron\n')).toBe(true)
  })

  it('only takes back the caller\'s own approval, made in the last 12 hours, in their company', async () => {
    const { status, body } = await run('tok-owner', { punch_ids: ['p-old', 'p-theirs', 'p-pending', 'p-elsewhere'] })
    expect(status).toBe(409)
    expect(body.error).toBe('nothing_to_reopen')
    expect(body.message).toMatch(/^[A-Z].*\.$/)
    expect(body.skipped_ids).toEqual(['p-old', 'p-theirs', 'p-pending', 'p-elsewhere'])
    expect(row('p-old').approved_at).toBe(minutesAgo(13 * 60))
    expect(row('p-theirs').approved_by).toBe(MANAGER)
    expect(row('p-elsewhere').approved_at).not.toBeNull()
  })

  it('holds the rule in the write itself', async () => {
    await run('tok-owner', { punch_ids: ['p-just'] })
    const write = state.log.find((entry) => entry.op === 'update' && entry.table === 'fh_time_punches')!
    expect(write.filters).toEqual(expect.arrayContaining([`org_id=eq.${ORG}`, `approved_by=eq.${OWNER}`, 'approved_at=not.is.null']))
  })

  it('refuses crew, a caller who is not signed in, and an empty request', async () => {
    const crew = await run('tok-crew', { punch_ids: ['p-just'] })
    expect(crew.status).toBe(403)
    const anon = await unapprove(new Request('https://app.example.test/api/org-punch-unapprove', { method: 'POST', body: '{}' }))
    expect(anon.status).toBe(401)
    expect((await run('tok-owner', { punch_ids: [] })).status).toBe(400)
    expect(row('p-just').approved_at).not.toBeNull()
  })
})
