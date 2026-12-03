import { describe, expect, it, vi } from 'vitest'
import type { OutboxEntry } from './outbox.ts'
import type { TimePunch } from './timePunches.ts'

// What the crew home shows as the running shift when clock ins and outs
// are still waiting on the phone (states-4). Pure: no queue, no network.

vi.mock('./supabase.ts', () => ({ getActiveOrgId: () => 'org-1', supabase: {} }))

const { localPunch, queuedClockIns, queuedIds, withQueuedPunches } = await import('./punchQueue.ts')

const SERVER_OPEN = localPunch({ id: 'p-server', user_id: 'u1', punch_in_at: '2026-12-01T12:55:00Z' }) as TimePunch
const SERVER_CLOSED = { ...SERVER_OPEN, id: 'p-closed', punch_out_at: '2026-12-01T21:00:00Z', hourly_rate: 28 } as TimePunch

let n = 0
function entry(e: Partial<OutboxEntry>): OutboxEntry {
  n += 1
  return { key: `k${n}`, kind: 'insert', table: 'fh_time_punches', created_at: `2026-12-01T13:00:0${n}Z`, attempts: 0, userId: 'u1', ...e } as OutboxEntry
}

describe('withQueuedPunches', () => {
  it('is the server answer when nothing waits on the phone', () => {
    expect(withQueuedPunches(SERVER_OPEN, [], [])).toBe(SERVER_OPEN)
    expect(withQueuedPunches(null, [SERVER_CLOSED], [])).toBeNull()
  })

  it('a clock in kept on the phone is the running shift, with the time it was tapped', () => {
    const queuedIn = entry({ kind: 'insert', row: { id: 'p-phone', user_id: 'u1', contact_id: 'c-avery', punch_in_at: '2026-12-01T12:58:00Z' } })
    const active = withQueuedPunches(null, [], [queuedIn])
    expect(active?.id).toBe('p-phone')
    expect(active?.punch_in_at).toBe('2026-12-01T12:58:00Z')
    expect(active?.contact_id).toBe('c-avery')
    expect(active?.punch_out_at).toBeNull()
  })

  it('a clock out kept on the phone ends the shift the server still has open', () => {
    const queuedOut = entry({ kind: 'update', match: { id: 'p-server' }, patch: { punch_out_at: '2026-12-01T21:30:00Z' } })
    expect(withQueuedPunches(SERVER_OPEN, [], [queuedOut])).toBeNull()
  })

  it('a clock in and its clock out both kept on the phone leave no running shift', () => {
    const queuedIn = entry({ kind: 'insert', row: { id: 'p-phone', user_id: 'u1', punch_in_at: '2026-12-01T12:58:00Z' } })
    const queuedOut = entry({ kind: 'update', match: { id: 'p-phone' }, patch: { punch_out_at: '2026-12-01T13:30:00Z' } })
    expect(withQueuedPunches(null, [], [queuedIn, queuedOut])).toBeNull()
  })

  it('an update that does not touch the end time leaves the shift as it is', () => {
    const note = entry({ kind: 'update', match: { id: 'p-server' }, patch: { notes: 'Gate code 4417' } })
    expect(withQueuedPunches(SERVER_OPEN, [], [note])).toBe(SERVER_OPEN)
  })

  it('names the shifts with a write still waiting', () => {
    const queuedIn = entry({ kind: 'insert', row: { id: 'p-phone', user_id: 'u1', punch_in_at: '2026-12-01T12:58:00Z' } })
    const queuedOut = entry({ kind: 'update', match: { id: 'p-server' }, patch: { punch_out_at: '2026-12-01T21:30:00Z' } })
    const otherTable = entry({ kind: 'insert', table: 'fh_notes', row: { id: 'n-1' } })
    expect([...queuedIds([queuedIn, queuedOut, otherTable])].sort()).toEqual(['p-phone', 'p-server'])
  })
})

describe('queuedClockIns', () => {
  it('names only the clock ins still waiting, not the clock outs', () => {
    const queuedIn = entry({ kind: 'insert', row: { id: 'p-phone', user_id: 'u1', punch_in_at: '2026-12-01T12:58:00Z' } })
    const queuedOut = entry({ kind: 'update', match: { id: 'p-server' }, patch: { punch_out_at: '2026-12-01T21:30:00Z' } })
    const note = entry({ kind: 'insert', table: 'fh_notes', row: { id: 'n-1' } })
    expect([...queuedClockIns([queuedIn, queuedOut, note])]).toEqual(['p-phone'])
  })
})

describe('a clock in or out the server would not take', () => {
  it('is not worded as something to enter again', async () => {
    const { describeDropped } = await import('./outbox.ts')
    const refused = entry({ kind: 'insert', row: { id: 'p-phone', user_id: 'u1', punch_in_at: '2026-12-01T12:58:00Z' } })
    const { title, description } = describeDropped([refused])
    expect(title).toBe("A clock in or out didn't sync")
    expect(description).toBe('Your clock shows the shift the server has. Open Crew to check it.')
    expect(`${title} ${description}`).not.toMatch(/enter/i)
  })
})
