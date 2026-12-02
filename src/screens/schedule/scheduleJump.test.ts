import { afterEach, describe, expect, it, vi } from 'vitest'
import { leaveScheduleJump, takeScheduleJump } from './scheduleJump.ts'

function stubSession() {
  const store = new Map<string, string>()
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) }
  })
  return store
}

afterEach(() => { vi.unstubAllGlobals() })

describe('the day a saved visit moved to (nav-copy-11)', () => {
  it('is taken once, by the Schedule that shows next', () => {
    stubSession()
    leaveScheduleJump('2026-12-04', 1_000)
    expect(takeScheduleJump(2_000)).toBe('2026-12-04')
    expect(takeScheduleJump(2_000)).toBeNull()
  })
  it('is forgotten after a minute, so it never moves a later visit to the Schedule', () => {
    stubSession()
    leaveScheduleJump('2026-12-04', 1_000)
    expect(takeScheduleJump(1_000 + 61_000)).toBeNull()
  })
  it('takes only a real day', () => {
    const store = stubSession()
    store.set('fh:schedule:jump', JSON.stringify({ day: 'tomorrow', at: 1_000 }))
    expect(takeScheduleJump(1_000)).toBeNull()
    store.set('fh:schedule:jump', 'not json')
    expect(takeScheduleJump(1_000)).toBeNull()
  })
  it('does nothing, and throws nothing, when storage is blocked', () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => { throw new Error('blocked') },
      setItem: () => { throw new Error('blocked') },
      removeItem: () => { throw new Error('blocked') }
    })
    expect(() => leaveScheduleJump('2026-12-04')).not.toThrow()
    expect(takeScheduleJump()).toBeNull()
  })
})
