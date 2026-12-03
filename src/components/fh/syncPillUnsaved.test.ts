// states-m6: after a save was refused (not queued), the pill must not say
// everything is saved. Kept beside SyncPill.test.ts, which covers the
// three states the queues and the connection give.
import { describe, expect, it } from 'vitest'
import { syncPillState } from './syncPillState.ts'

describe('syncPillState after a save that failed', () => {
  it('reads Not saved, and says what to do, while the last save has not gone through', () => {
    const state = syncPillState({ online: true, queued: 0, lastSaveFailed: true })
    expect(state).toMatchObject({ status: 'unsaved', label: 'Not saved', detail: null })
    expect(state.spoken).toBe('The last change was not saved. Try again.')
    expect(`${state.label} ${state.spoken}`).not.toMatch(/Synced|Everything is saved/)
  })

  it('says so with no signal and with other changes queued too', () => {
    expect(syncPillState({ online: false, queued: 0, lastSaveFailed: true }).label).toBe('Not saved')
    expect(syncPillState({ online: true, queued: 2, lastSaveFailed: true })).toMatchObject({ status: 'unsaved', queued: 2 })
  })

  it('goes back to what the queues say once a save works', () => {
    expect(syncPillState({ online: true, queued: 0, lastSaveFailed: false }).label).toBe('Synced')
    expect(syncPillState({ online: true, queued: 0 }).label).toBe('Synced')
    expect(syncPillState({ online: false, queued: 1, lastSaveFailed: false }).label).toBe('Offline')
  })

  it('never writes a dash in anything a person reads', () => {
    const { label, spoken } = syncPillState({ online: true, queued: 0, lastSaveFailed: true })
    expect(`${label} ${spoken}`).not.toMatch(/[\u2010-\u2015-]/)
  })
})
