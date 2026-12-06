// org-punch-add: an owner, admin or manager adds a shift someone forgot to
// clock (flows-ops-m2). There was no way to add a missed shift at all. The
// handler runs for real against an in memory database.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeClient, newState, type FakeState } from './teamAccountFakeSupabase'

let state: FakeState
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fakeClient(state) }))

import add from '../../netlify/functions/org-punch-add.js'

const ORG = '0b0b0b0b-0000-4000-8000-000000000001'
const OTHER_ORG = '0b0b0b0b-0000-4000-8000-000000000002'
const OWNER = 'user-owner'
const MANAGER = 'user-manager'
const CREW = 'user-crew'
const GONE = 'user-gone'
const STRANGER = 'user-stranger'

const post = (token: string, body: unknown) => new Request('https://app.example.test/api/org-punch-add', {
  method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
})
// Monday 30 November 2026, 7:00 am to 3:30 pm Central.
const MONDAY = { punch_in_at: '2026-11-30T13:00:00Z', punch_out_at: '2026-11-30T21:30:00Z' }
const run = async (token: string, body: Record<string, unknown>) => {
  const res = await add(post(token, { org_id: ORG, tz: 'America/Chicago', ...body }))
  return { status: res.status, body: await res.json() }
}
const punches = () => state.tables.fh_time_punches

describe('org-punch-add', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-01T15:00:00Z'))
    state = newState({
      org_members: [
        { id: 'm-owner', org_id: ORG, user_id: OWNER, role: 'owner', joined_at: '2026-01-01T00:00:00Z', revoked_at: null },
        { id: 'm-manager', org_id: ORG, user_id: MANAGER, role: 'manager', joined_at: '2026-02-01T00:00:00Z', revoked_at: null },
        { id: 'm-crew', org_id: ORG, user_id: CREW, role: 'crew', joined_at: '2026-03-01T00:00:00Z', revoked_at: null },
        { id: 'm-gone', org_id: ORG, user_id: GONE, role: 'crew', joined_at: '2026-03-01T00:00:00Z', revoked_at: '2026-11-01T00:00:00Z' },
        { id: 'm-stranger', org_id: OTHER_ORG, user_id: STRANGER, role: 'crew', joined_at: '2026-03-01T00:00:00Z', revoked_at: null },
      ],
      profiles: [{ user_id: OWNER, full_name: 'Dana Whitfield' }],
      fh_contacts: [
        { id: 'job-1', org_id: ORG, name: 'Marisol Avery', stage: 'job' },
        { id: 'job-old', org_id: ORG, name: 'Old lead row', stage: 'moved_lead' },
        { id: 'job-elsewhere', org_id: OTHER_ORG, name: 'Another company', stage: 'job' },
      ],
      // Jo already has Tuesday's shift on the books.
      fh_time_punches: [
        { id: 'p-tue', org_id: ORG, user_id: CREW, contact_id: 'job-1', punch_in_at: '2026-12-01T13:00:00Z', punch_out_at: null, break_minutes: 0, hourly_rate: null, notes: null, flagged: false, flag_reason: null, approved_at: null, approved_by: null },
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

  it('adds a clocked out shift that waits for approval, with who added it and why', async () => {
    const { status, body } = await run('tok-owner', { user_id: CREW, contact_id: 'job-1', ...MONDAY, break_minutes: 30, note: 'Forgot to clock in' })
    expect(status).toBe(200)
    expect(body.punch).toMatchObject({ user_id: CREW, contact_id: 'job-1', minutes: 480, break_minutes: 30 })
    const row = punches().find((p) => p.id === body.punch.id)!
    expect(row).toMatchObject({
      org_id: ORG, user_id: CREW, contact_id: 'job-1', punch_in_at: '2026-11-30T13:00:00.000Z', punch_out_at: '2026-11-30T21:30:00.000Z',
      break_minutes: 30, approved_at: null, approved_by: null, flagged: false,
    })
    // Approval stamps the rate, as it does for a clocked shift.
    expect(row.hourly_rate ?? null).toBeNull()
    expect(String(row.notes)).toBe('Added by Dana Whitfield on Dec 1, 2026. Note: Forgot to clock in.')
  })

  it('adds a shift with no job', async () => {
    const { status, body } = await run('tok-manager', { user_id: CREW, ...MONDAY })
    expect(status).toBe(200)
    expect(body.punch.contact_id).toBeNull()
    // No name on file for the manager: the trail falls back to the email.
    expect(String(punches().find((p) => p.id === body.punch.id)!.notes)).toBe('Added by office@example.test on Dec 1, 2026.')
  })

  it('a manager may add a shift for crew but not for themselves; an owner may add their own', async () => {
    const own = await run('tok-manager', { user_id: MANAGER, ...MONDAY })
    expect(own.status).toBe(403)
    expect(own.body.error).toBe('own_punch')
    expect((await run('tok-owner', { user_id: OWNER, ...MONDAY })).status).toBe(200)
  })

  it('only for a current member of the caller\'s company, on one of its jobs', async () => {
    for (const [body, status, error] of [
      [{ user_id: STRANGER }, 404, 'member_not_found'],
      [{ user_id: GONE }, 404, 'member_not_found'],
      [{ user_id: CREW, contact_id: 'job-elsewhere' }, 404, 'job_not_found'],
      [{ user_id: CREW, contact_id: 'job-old' }, 404, 'job_not_found'],
    ] as const) {
      const res = await run('tok-owner', { ...body, ...MONDAY })
      expect(res.status, error).toBe(status)
      expect(res.body.error).toBe(error)
      expect(res.body.message, error).toMatch(/^[A-Z].*\.$/)
    }
    expect(punches()).toHaveLength(1)
  })

  it('refuses crew, and a caller who is not signed in', async () => {
    const crew = await run('tok-crew', { user_id: CREW, ...MONDAY })
    expect(crew.status).toBe(403)
    expect(crew.body.error).toBe('insufficient_role')
    const anon = await add(new Request('https://app.example.test/api/org-punch-add', { method: 'POST', body: '{}' }))
    expect(anon.status).toBe(401)
    expect(punches()).toHaveLength(1)
  })

  it('refuses times that are not a shift, or that overlap one already on the books', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ punch_in_at: '2026-11-30T21:30:00Z', punch_out_at: '2026-11-30T13:00:00Z' }, 'out_before_in'],
      [{ punch_in_at: '2026-11-29T12:00:00Z', punch_out_at: '2026-11-30T21:30:00Z' }, 'too_long'],
      [{ punch_in_at: '2026-12-01T16:00:00Z', punch_out_at: '2026-12-01T20:00:00Z' }, 'in_the_future'],
      [{ punch_in_at: 'yesterday', punch_out_at: '2026-11-30T21:30:00Z' }, 'invalid_times'],
      [{ ...MONDAY, break_minutes: 600 }, 'break_too_long'],
      [{ ...MONDAY, break_minutes: -5 }, 'invalid_break'],
      // Runs into Tuesday's shift, which is still on the clock.
      [{ punch_in_at: '2026-12-01T12:00:00Z', punch_out_at: '2026-12-01T14:00:00Z' }, 'overlaps'],
    ]
    for (const [times, error] of cases) {
      const res = await run('tok-owner', { user_id: CREW, ...times })
      expect(res.status, error).toBeGreaterThanOrEqual(400)
      expect(res.body.error).toBe(error)
      expect(res.body.message, error).toMatch(/^[A-Z].*\.$/)
    }
    expect(punches()).toHaveLength(1)
  })

  it('refuses a request with no person', async () => {
    const res = await run('tok-owner', { ...MONDAY })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('missing_user_id')
  })
})
