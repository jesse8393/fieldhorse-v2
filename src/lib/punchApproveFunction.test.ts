import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeClient, newState, type FakeState } from './teamAccountFakeSupabase'

let state: FakeState
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fakeClient(state) }))

import { netPunchMinutes, partitionApprovablePunches } from '../../netlify/functions/lib/punches.js'
import approve from '../../netlify/functions/org-punch-approve.js'
import list from '../../netlify/functions/org-timesheets-list.js'
import flag from '../../netlify/functions/org-punch-flag.js'

const punch = (id: string, userId: string, inAt: string, outAt: string | null, breakMinutes = 0) => ({
  id,
  user_id: userId,
  punch_in_at: inAt,
  punch_out_at: outAt,
  break_minutes: breakMinutes,
})

describe('net punch minutes', () => {
  it('subtracts the break from wall clock time', () => {
    expect(netPunchMinutes(punch('p', 'u', '2026-10-01T08:00:00Z', '2026-10-01T16:30:00Z', 30))).toBe(480)
  })

  it('is zero for a reversed, empty, or open shift, or a break as long as the shift', () => {
    expect(netPunchMinutes(punch('p', 'u', '2026-10-01T16:00:00Z', '2026-10-01T08:00:00Z'))).toBe(0)
    expect(netPunchMinutes(punch('p', 'u', '2026-10-01T08:00:00Z', '2026-10-01T08:00:00Z'))).toBe(0)
    expect(netPunchMinutes(punch('p', 'u', '2026-10-01T08:00:00Z', null))).toBe(0)
    expect(netPunchMinutes(punch('p', 'u', '2026-10-01T08:00:00Z', '2026-10-01T08:30:00Z', 30))).toBe(0)
    expect(netPunchMinutes(null)).toBe(0)
  })
})

describe('which punches an approval may stamp', () => {
  const rows = [
    punch('good', 'crew-1', '2026-10-01T08:00:00Z', '2026-10-01T16:00:00Z'),
    punch('zero', 'crew-1', '2026-10-01T08:00:00Z', '2026-10-01T08:00:00Z'),
    punch('backwards', 'crew-2', '2026-10-01T17:00:00Z', '2026-10-01T09:00:00Z'),
    punch('mine', 'manager-1', '2026-10-01T07:00:00Z', '2026-10-01T21:00:00Z'),
  ]

  it('skips zero length shifts and a manager or admin approving their own hours', () => {
    for (const callerRole of ['manager', 'admin']) {
      const res = partitionApprovablePunches(rows, { callerId: 'manager-1', callerRole })
      expect(res.approvable.map((p: any) => p.id)).toEqual(['good'])
      expect(res.invalidIds).toEqual(['zero', 'backwards'])
      expect(res.selfIds).toEqual(['mine'])
    }
  })

  it('lets an owner approve their own hours but never an invalid shift', () => {
    const res = partitionApprovablePunches(rows, { callerId: 'manager-1', callerRole: 'owner' })
    expect(res.approvable.map((p: any) => p.id)).toEqual(['good', 'mine'])
    expect(res.invalidIds).toEqual(['zero', 'backwards'])
    expect(res.selfIds).toEqual([])
  })

  it('tolerates an empty lookup', () => {
    expect(partitionApprovablePunches(null, { callerId: 'x', callerRole: 'owner' })).toEqual({
      approvable: [],
      invalidIds: [],
      selfIds: [],
      flaggedIds: [],
    })
  })

  // flows-ops-r2: one tap on Approve on the shift flagged Over 12 hours
  // approved it, booking a forgotten clock out to payroll.
  it('holds a flagged shift back unless the approver said they saw the flag', () => {
    const flagged = { ...punch('long', 'crew-2', '2026-10-01T12:55:00Z', '2026-10-02T01:40:00Z'), flagged: true }
    const held = partitionApprovablePunches([rows[0], flagged], { callerId: 'owner-1', callerRole: 'owner' })
    expect(held.approvable.map((p: any) => p.id)).toEqual(['good'])
    expect(held.flaggedIds).toEqual(['long'])
    const seen = partitionApprovablePunches([rows[0], flagged], { callerId: 'owner-1', callerRole: 'owner', confirmFlagged: true })
    expect(seen.approvable.map((p: any) => p.id)).toEqual(['good', 'long'])
    expect(seen.flaggedIds).toEqual([])
    // Seeing the flag never lets through a shift with no worked time.
    const empty = { ...rows[1], flagged: true }
    expect(partitionApprovablePunches([empty], { callerId: 'owner-1', callerRole: 'owner', confirmFlagged: true }).invalidIds).toEqual(['zero'])
  })
})

// The handlers themselves, against an in memory database.
const ORG = '0b0b0b0b-0000-4000-8000-000000000001'
const OWNER = 'user-owner'
const MANAGER = 'user-manager'
const CREW = 'user-crew'
const NORATE = 'user-no-rate'

const post = (path: string, token: string, body: unknown) => new Request(`https://app.example.test${path}`, {
  method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
})
const shift = (id: string, userId: string, day: number, extra: Record<string, unknown> = {}) => ({
  id, org_id: ORG, user_id: userId, contact_id: 'job-1',
  punch_in_at: `2026-11-0${day}T13:00:00Z`, punch_out_at: `2026-11-0${day}T21:00:00Z`,
  break_minutes: 0, hourly_rate: null, approved_at: null, approved_by: null, flagged: false, flag_reason: null, ...extra,
})

function seedTeam() {
  state = newState({
    org_members: [
      { id: 'm-owner', org_id: ORG, user_id: OWNER, role: 'owner', joined_at: '2026-01-01T00:00:00Z', revoked_at: null, default_hourly_rate: null },
      { id: 'm-manager', org_id: ORG, user_id: MANAGER, role: 'manager', joined_at: '2026-02-01T00:00:00Z', revoked_at: null, default_hourly_rate: 40 },
      { id: 'm-crew', org_id: ORG, user_id: CREW, role: 'crew', joined_at: '2026-03-01T00:00:00Z', revoked_at: null, default_hourly_rate: 28 },
      { id: 'm-norate', org_id: ORG, user_id: NORATE, role: 'crew', joined_at: '2026-04-01T00:00:00Z', revoked_at: null, default_hourly_rate: null },
    ],
    profiles: [],
    fh_contacts: [{ id: 'job-1', org_id: ORG, name: 'Dana Smith' }],
    // A 40 hour week clocked from Crew Home: no rate stamped on the rows.
    fh_time_punches: [2, 3, 4, 5, 6].map((d) => shift(`p-${d}`, CREW, d)),
  })
  state.users = {
    'tok-owner': { id: OWNER, email: 'jesse@example.test' },
    'tok-manager': { id: MANAGER, email: 'office@example.test' },
  }
}

describe('time handlers', () => {
  beforeEach(() => {
    seedTeam()
    vi.stubEnv('SUPABASE_URL', 'https://db.example.test')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service')
    vi.stubEnv('SUPABASE_ANON_KEY', 'test-anon')
  })
  afterEach(() => { vi.unstubAllEnvs() })

  const punchRows = () => state.tables.fh_time_punches
  const removeCrew = () => { state.tables.org_members.find((m) => m.user_id === CREW)!.revoked_at = '2026-11-07T00:00:00Z' }
  const approveIds = async (token: string, ids: string[]) => {
    const res = await approve(post('/api/org-punch-approve', token, { punch_ids: ids, org_id: ORG }))
    return { status: res.status, body: await res.json() }
  }
  const listed = async (token: string, body: Record<string, unknown> = {}) => {
    const res = await list(post('/api/org-timesheets-list', token, { org_id: ORG, ...body }))
    return { status: res.status, body: await res.json() }
  }

  describe('time approved after the worker was removed', () => {
    it('is still listed at the rate the worker had', async () => {
      removeCrew()
      const { body } = await listed('tok-owner')
      expect(body.punches).toHaveLength(5)
      expect(body.punches.every((p: any) => p.hourly_rate === 28 && p.cost === 224)).toBe(true)
    })

    it('is approved at the rate the worker had, not frozen with none', async () => {
      removeCrew()
      const { status, body } = await approveIds('tok-owner', punchRows().map((p) => p.id))
      expect(status).toBe(200)
      expect(body.approved_count).toBe(5)
      expect(body.unrated_skipped).toEqual([])
      // 40 hours at 28 dollars: 1,120 dollars of labor stays on the job.
      expect(punchRows().every((p) => p.approved_at && p.hourly_rate === 28)).toBe(true)
    })
  })

  describe('a punch that still has no rate', () => {
    it('is left pending and reported, while the rated ones are approved', async () => {
      punchRows().push(shift('p-norate', NORATE, 3))
      const { status, body } = await approveIds('tok-owner', ['p-2', 'p-norate'])
      expect(status).toBe(200)
      expect(body.approved_ids).toEqual(['p-2'])
      expect(body.unrated_skipped).toEqual(['p-norate'])
      expect(punchRows().find((p) => p.id === 'p-norate')).toMatchObject({ approved_at: null, hourly_rate: null })
    })

    it('answers with a plain message when nothing could be approved for that reason', async () => {
      punchRows().push(shift('p-norate', NORATE, 3))
      const { status, body } = await approveIds('tok-owner', ['p-norate'])
      expect(status).toBe(409)
      expect(body.error).toBe('rate_required')
      expect(body.message).toMatch(/hourly rate/i)
      expect(body.unrated_skipped).toEqual(['p-norate'])
      expect(punchRows().find((p) => p.id === 'p-norate')!.approved_at).toBeNull()
    })

    it('a rate stamped at clock out is enough, whatever the member row says', async () => {
      punchRows().push(shift('p-stamped', NORATE, 3, { hourly_rate: 31 }))
      const { body } = await approveIds('tok-owner', ['p-stamped'])
      expect(body.approved_ids).toEqual(['p-stamped'])
      expect(punchRows().find((p) => p.id === 'p-stamped')!.hourly_rate).toBe(31)
    })
  })

  describe('a long list of pending time', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({
      ...shift(`q-${String(i).padStart(4, '0')}`, CREW, 2),
      punch_in_at: new Date(Date.UTC(2026, 9, 1, 13) + i * 6 * 3600_000).toISOString(),
      punch_out_at: new Date(Date.UTC(2026, 9, 1, 14) + i * 6 * 3600_000).toISOString(),
    }))

    it('says when more punches exist than the page it returned', async () => {
      state.tables.fh_time_punches = many(620)
      const { body } = await listed('tok-owner')
      expect(body.punches).toHaveLength(500)
      expect(body.has_more).toBe(true)
      expect(body.next_offset).toBe(500)
    })

    it('returns the rest from the offset, with nothing missed or repeated', async () => {
      state.tables.fh_time_punches = many(620)
      const first = (await listed('tok-owner')).body
      const rest = (await listed('tok-owner', { offset: first.next_offset })).body
      expect(rest.punches).toHaveLength(120)
      expect(rest.has_more).toBe(false)
      expect(rest.next_offset).toBeNull()
      const ids = [...first.punches, ...rest.punches].map((p: any) => p.id)
      expect(new Set(ids).size).toBe(620)
    })

    it('says there is no more on a short list and ignores a bad offset', async () => {
      const { body } = await listed('tok-owner', { offset: 'abc' })
      expect(body.punches).toHaveLength(5)
      expect(body.has_more).toBe(false)
      expect((await listed('tok-owner', { offset: -3 })).body.punches).toHaveLength(5)
    })
  })

  describe('a flagged shift', () => {
    beforeEach(() => {
      punchRows().push(shift('p-long', CREW, 3, { hourly_rate: 28, flagged: true, flag_reason: 'Over 12 hours' }))
    })

    it('is not approved on a plain request, and is reported back as held', async () => {
      const { status, body } = await approveIds('tok-owner', ['p-2', 'p-long'])
      expect(status).toBe(200)
      expect(body.approved_ids).toEqual(['p-2'])
      expect(body.flagged_skipped).toEqual(['p-long'])
      expect(punchRows().find((p) => p.id === 'p-long')!.approved_at).toBeNull()
    })

    it('is approved when the request says the approver saw the flag', async () => {
      const res = await approve(post('/api/org-punch-approve', 'tok-owner', { punch_ids: ['p-long'], confirm_flagged: true, org_id: ORG }))
      const body = await res.json()
      expect(res.status).toBe(200)
      expect(body.approved_ids).toEqual(['p-long'])
      expect(body.flagged_skipped).toEqual([])
      expect(punchRows().find((p) => p.id === 'p-long')).toMatchObject({ approved_by: OWNER, flagged: true })
    })

    it('a truthy value that is not true does not count as seeing the flag', async () => {
      const res = await approve(post('/api/org-punch-approve', 'tok-owner', { punch_ids: ['p-long'], confirm_flagged: 'yes', org_id: ORG }))
      expect((await res.json()).flagged_skipped).toEqual(['p-long'])
      expect(punchRows().find((p) => p.id === 'p-long')!.approved_at).toBeNull()
    })
  })

  describe('flags on your own time', () => {
    const flagIds = async (token: string, ids: string[], flagged: boolean, reason?: string) => {
      const res = await flag(post('/api/org-punch-flag', token, { punch_ids: ids, flagged, flag_reason: reason, org_id: ORG }))
      return { status: res.status, body: await res.json() }
    }
    beforeEach(() => {
      punchRows().push(shift('p-mgr', MANAGER, 3, { hourly_rate: 40, flagged: true, flag_reason: 'Left at 3, not 5' }))
      punchRows().push(shift('p-own', OWNER, 3, { hourly_rate: 50, flagged: true, flag_reason: 'Check this' }))
    })

    it('a manager cannot clear a flag the owner put on the manager\'s own punch', async () => {
      const { status, body } = await flagIds('tok-manager', ['p-mgr'], false)
      expect(status).toBe(403)
      expect(body.error).toBe('own_punch')
      expect(body.message).toEqual(expect.any(String))
      expect(punchRows().find((p) => p.id === 'p-mgr')).toMatchObject({ flagged: true, flag_reason: 'Left at 3, not 5' })
    })

    it('a manager clearing several flags has their own punch skipped and reported', async () => {
      punchRows()[0].flagged = true
      const { status, body } = await flagIds('tok-manager', ['p-2', 'p-mgr'], false)
      expect(status).toBe(200)
      expect(body.ids).toEqual(['p-2'])
      expect(body.self_skipped).toEqual(['p-mgr'])
      expect(punchRows().find((p) => p.id === 'p-mgr')!.flagged).toBe(true)
      expect(punchRows()[0].flagged).toBe(false)
    })

    it('a manager cannot flag their own punch either, which would also undo its approval', async () => {
      Object.assign(punchRows().find((p) => p.id === 'p-mgr')!, { flagged: false, flag_reason: null, approved_at: '2026-11-09T15:00:00Z', approved_by: OWNER })
      const { status } = await flagIds('tok-manager', ['p-mgr'], true, 'mine')
      expect(status).toBe(403)
      expect(punchRows().find((p) => p.id === 'p-mgr')).toMatchObject({ flagged: false, approved_at: '2026-11-09T15:00:00Z' })
    })

    it('a manager can still flag and clear other people\'s punches', async () => {
      expect((await flagIds('tok-manager', ['p-2'], true, 'GPS mismatch')).body).toMatchObject({ ok: true, ids: ['p-2'], self_skipped: [] })
      expect(punchRows()[0]).toMatchObject({ flagged: true, flag_reason: 'GPS mismatch' })
    })

    it('an owner can clear a flag on their own punch', async () => {
      const { status, body } = await flagIds('tok-owner', ['p-own'], false)
      expect(status).toBe(200)
      expect(body.ids).toEqual(['p-own'])
      expect(punchRows().find((p) => p.id === 'p-own')).toMatchObject({ flagged: false, flag_reason: null })
    })
  })

  // nav-copy-r3: Timesheets shows these messages as they come, and the
  // screen says shift, never punch (docs/design/naming.md).
  describe('every message a person reads says shift', () => {
    const flagIds = async (token: string, ids: string[], flagged: boolean) => {
      const res = await flag(post('/api/org-punch-flag', token, { punch_ids: ids, flagged, org_id: ORG }))
      return { status: res.status, body: await res.json() }
    }
    const saysShift = (message: unknown) => {
      expect(message).toEqual(expect.any(String))
      expect(message as string).not.toMatch(/punch/i)
      expect(message as string).toMatch(/shift/i)
    }

    it('when no rate is set, for one shift and for several', async () => {
      punchRows().push(shift('p-norate', NORATE, 3), shift('p-norate2', NORATE, 4))
      const one = await approveIds('tok-owner', ['p-norate'])
      expect(one.status).toBe(409)
      saysShift(one.body.message)
      expect(one.body.message).toMatch(/^This shift has no hourly rate/)
      const two = await approveIds('tok-owner', ['p-norate', 'p-norate2'])
      saysShift(two.body.message)
      expect(two.body.message).toMatch(/^These shifts have no hourly rate/)
    })

    it('when an approval cannot be read or saved', async () => {
      state.failReads = { fh_time_punches: 'boom' }
      saysShift((await approveIds('tok-owner', ['p-2'])).body.message)
      state.failReads = {}
      // A rate already stamped, so the write that fails is the approval.
      punchRows().push(shift('p-rated', CREW, 7, { hourly_rate: 28 }))
      state.failWrites = { fh_time_punches: 'boom' }
      const saved = await approveIds('tok-owner', ['p-rated'])
      expect(saved.status).toBe(500)
      saysShift(saved.body.message)
    })

    it('when a flag cannot be set, or is on the caller\'s own time', async () => {
      punchRows().push(shift('p-mgr', MANAGER, 3, { hourly_rate: 40 }))
      const own = await flagIds('tok-manager', ['p-mgr'], true)
      expect(own.status).toBe(403)
      saysShift(own.body.message)
      state.failWrites = { fh_time_punches: 'boom' }
      const saved = await flagIds('tok-owner', ['p-2'], true)
      expect(saved.status).toBe(500)
      saysShift(saved.body.message)
      state.failWrites = {}
      state.failReads = { fh_time_punches: 'boom' }
      const read = await flagIds('tok-manager', ['p-2'], true)
      expect(read.status).toBe(500)
      saysShift(read.body.message)
    })
  })

  describe('who sees pay rates on the timesheet list', () => {
    it('owners and admins see each rate and cost', async () => {
      state.tables.org_members.find((m) => m.user_id === MANAGER)!.role = 'admin'
      for (const token of ['tok-owner', 'tok-manager']) {
        const { body } = await listed(token)
        expect(body.rates_visible).toBe(true)
        expect(body.punches[0]).toMatchObject({ hourly_rate: 28, cost: 224 })
      }
    })

    it('a manager gets the hours but no rate and no cost, like the roster', async () => {
      punchRows().push(shift('p-stamped', NORATE, 3, { hourly_rate: 31 }))
      const { status, body } = await listed('tok-manager')
      expect(status).toBe(200)
      expect(body.rates_visible).toBe(false)
      expect(body.punches).toHaveLength(6)
      expect(body.punches.every((p: any) => p.hourly_rate === null && p.cost === null && p.minutes === 480)).toBe(true)
      expect(JSON.stringify(body)).not.toMatch(/"(hourly_rate|cost)":\s*\d/)
    })
  })
})
