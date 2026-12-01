// org-punch-edit: an owner, admin or manager corrects the clock times of a
// shift that is waiting for approval (flows-ops-m2). The handler runs for
// real against an in memory database.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeClient, newState, type FakeState } from './teamAccountFakeSupabase'

let state: FakeState
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fakeClient(state) }))

import edit from '../../netlify/functions/org-punch-edit.js'

const ORG = '0b0b0b0b-0000-4000-8000-000000000001'
const OTHER_ORG = '0b0b0b0b-0000-4000-8000-000000000002'
const OWNER = 'user-owner'
const MANAGER = 'user-manager'
const CREW = 'user-crew'

const post = (token: string, body: unknown) => new Request('https://app.example.test/api/org-punch-edit', {
  method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
})
const shift = (id: string, userId: string, extra: Record<string, unknown> = {}) => ({
  id, org_id: ORG, user_id: userId, contact_id: 'job-1',
  // Sunday 29 November 2026, 6:55 am to 7:40 pm Central: a forgotten clock out.
  punch_in_at: '2026-11-29T12:55:00Z', punch_out_at: '2026-11-30T01:40:00Z',
  break_minutes: 0, hourly_rate: 28, notes: null, approved_at: null, approved_by: null, flagged: true, flag_reason: 'Over 12 hours', ...extra,
})

const run = async (token: string, body: Record<string, unknown>) => {
  const res = await edit(post(token, { org_id: ORG, tz: 'America/Chicago', ...body }))
  return { status: res.status, body: await res.json() }
}
const row = (id: string) => state.tables.fh_time_punches.find((p) => p.id === id)!

describe('org-punch-edit', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-01T15:00:00Z'))
    state = newState({
      org_members: [
        { id: 'm-owner', org_id: ORG, user_id: OWNER, role: 'owner', joined_at: '2026-01-01T00:00:00Z', revoked_at: null },
        { id: 'm-manager', org_id: ORG, user_id: MANAGER, role: 'manager', joined_at: '2026-02-01T00:00:00Z', revoked_at: null },
        { id: 'm-crew', org_id: ORG, user_id: CREW, role: 'crew', joined_at: '2026-03-01T00:00:00Z', revoked_at: null },
      ],
      profiles: [{ user_id: OWNER, full_name: 'Dana Whitfield' }],
      fh_time_punches: [
        shift('p-long', CREW),
        shift('p-mgr', MANAGER),
        shift('p-approved', CREW, { approved_at: '2026-11-30T15:00:00Z', approved_by: OWNER, flagged: false, flag_reason: null }),
        shift('p-open', CREW, { punch_out_at: null }),
        shift('p-elsewhere', CREW, { org_id: OTHER_ORG }),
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

  it('moves the clock out and keeps what the times were, who changed them and why', async () => {
    const { status, body } = await run('tok-owner', {
      punch_id: 'p-long', punch_in_at: '2026-11-29T12:55:00Z', punch_out_at: '2026-11-29T21:30:00Z', note: 'Forgot to clock out',
    })
    expect(status).toBe(200)
    expect(body.punch).toMatchObject({ id: 'p-long', punch_out_at: '2026-11-29T21:30:00.000Z', minutes: 515 })
    expect(row('p-long')).toMatchObject({ punch_in_at: '2026-11-29T12:55:00.000Z', punch_out_at: '2026-11-29T21:30:00.000Z', break_minutes: 0 })
    const notes = String(row('p-long').notes)
    expect(notes).toContain('Dana Whitfield')
    expect(notes).toContain('Dec 1, 2026')
    // The old times, in the company's own time zone.
    expect(notes).toContain('6:55 am to 7:40 pm')
    expect(notes).toContain('Forgot to clock out')
    // Nothing else about the shift moves: rate, flag and approval stay.
    expect(row('p-long')).toMatchObject({ hourly_rate: 28, flagged: true, flag_reason: 'Over 12 hours', approved_at: null })
  })

  it('adds to a note that is already there instead of replacing it', async () => {
    row('p-long').notes = 'Poured the apron'
    await run('tok-owner', { punch_id: 'p-long', punch_in_at: '2026-11-29T12:55:00Z', punch_out_at: '2026-11-29T21:30:00Z' })
    const notes = String(row('p-long').notes)
    expect(notes.startsWith('Poured the apron\n')).toBe(true)
    expect(notes).toContain('Times changed by Dana Whitfield')
  })

  it('records a changed break', async () => {
    const { status, body } = await run('tok-owner', {
      punch_id: 'p-long', punch_in_at: '2026-11-29T12:55:00Z', punch_out_at: '2026-11-29T21:25:00Z', break_minutes: 30,
    })
    expect(status).toBe(200)
    expect(body.punch.minutes).toBe(480)
    expect(row('p-long').break_minutes).toBe(30)
  })

  it('a manager may correct a crew shift but not their own', async () => {
    const ok = await run('tok-manager', { punch_id: 'p-long', punch_in_at: '2026-11-29T12:55:00Z', punch_out_at: '2026-11-29T21:30:00Z' })
    expect(ok.status).toBe(200)
    // No name on file for the manager: the trail falls back to the email.
    expect(String(row('p-long').notes)).toContain('office@example.test')
    const own = await run('tok-manager', { punch_id: 'p-mgr', punch_in_at: '2026-11-29T12:55:00Z', punch_out_at: '2026-11-29T21:30:00Z' })
    expect(own.status).toBe(403)
    expect(own.body.error).toBe('own_punch')
    expect(row('p-mgr').punch_out_at).toBe('2026-11-30T01:40:00Z')
  })

  it('refuses crew, and a caller who is not signed in', async () => {
    const crew = await run('tok-crew', { punch_id: 'p-long', punch_in_at: '2026-11-29T12:55:00Z', punch_out_at: '2026-11-29T21:30:00Z' })
    expect(crew.status).toBe(403)
    expect(crew.body.error).toBe('insufficient_role')
    const anon = await edit(new Request('https://app.example.test/api/org-punch-edit', { method: 'POST', body: '{}' }))
    expect(anon.status).toBe(401)
    expect(row('p-long').punch_out_at).toBe('2026-11-30T01:40:00Z')
  })

  it('leaves an approved shift, an open shift and another company\'s shift alone', async () => {
    const times = { punch_in_at: '2026-11-29T12:55:00Z', punch_out_at: '2026-11-29T21:30:00Z' }
    const approved = await run('tok-owner', { punch_id: 'p-approved', ...times })
    expect(approved.status).toBe(409)
    expect(approved.body.error).toBe('already_approved')
    expect(approved.body.message).toEqual(expect.any(String))
    const open = await run('tok-owner', { punch_id: 'p-open', ...times })
    expect(open.status).toBe(409)
    expect(open.body.error).toBe('still_open')
    const elsewhere = await run('tok-owner', { punch_id: 'p-elsewhere', ...times })
    expect(elsewhere.status).toBe(404)
    for (const id of ['p-approved', 'p-elsewhere']) expect(row(id).punch_out_at).toBe('2026-11-30T01:40:00Z')
    expect(row('p-open').punch_out_at).toBeNull()
  })

  it('refuses times that are not a shift, with words that say why', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ punch_in_at: '2026-11-29T21:30:00Z', punch_out_at: '2026-11-29T12:55:00Z' }, 'out_before_in'],
      [{ punch_in_at: '2026-11-29T12:55:00Z', punch_out_at: '2026-11-29T12:55:00Z' }, 'out_before_in'],
      [{ punch_in_at: '2026-11-28T12:55:00Z', punch_out_at: '2026-11-29T21:30:00Z' }, 'too_long'],
      [{ punch_in_at: '2026-12-01T12:00:00Z', punch_out_at: '2026-12-01T20:00:00Z' }, 'in_the_future'],
      [{ punch_in_at: 'yesterday', punch_out_at: '2026-11-29T21:30:00Z' }, 'invalid_times'],
      [{ punch_in_at: '2026-11-29T12:55:00Z', punch_out_at: '2026-11-29T21:30:00Z', break_minutes: 600 }, 'break_too_long'],
      [{ punch_in_at: '2026-11-29T12:55:00Z', punch_out_at: '2026-11-29T21:30:00Z', break_minutes: -5 }, 'invalid_break'],
    ]
    for (const [body, error] of cases) {
      const res = await run('tok-owner', { punch_id: 'p-long', ...body })
      expect(res.status, error).toBe(400)
      expect(res.body.error).toBe(error)
      expect(res.body.message, error).toMatch(/^[A-Z].*\.$/)
    }
    expect(row('p-long')).toMatchObject({ punch_out_at: '2026-11-30T01:40:00Z', notes: null })
  })

  it('writes nothing when the times are the ones already saved', async () => {
    const { status, body } = await run('tok-owner', { punch_id: 'p-long', punch_in_at: '2026-11-29T12:55:00Z', punch_out_at: '2026-11-30T01:40:00Z' })
    expect(status).toBe(200)
    expect(body.changed).toBe(false)
    expect(row('p-long').notes).toBeNull()
    expect(state.log.filter((entry) => entry.op === 'update')).toHaveLength(0)
  })

  it('holds the pending rule in the write itself, for an approval that lands a moment before', async () => {
    const res = await run('tok-owner', { punch_id: 'p-long', punch_in_at: '2026-11-29T12:55:00Z', punch_out_at: '2026-11-29T21:30:00Z' })
    expect(res.status).toBe(200)
    const write = state.log.find((entry) => entry.op === 'update' && entry.table === 'fh_time_punches')!
    expect(write.filters).toEqual(expect.arrayContaining([`org_id=eq.${ORG}`, 'approved_at=is.null', 'punch_out_at=not.is.null']))
  })
})
