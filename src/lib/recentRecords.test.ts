import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../contexts/AuthContext.tsx', () => ({ useAuth: () => ({ user: null }) }))

import { readRecent, recordOfPath, rememberRecent } from './recentRecords.ts'

class MemoryStorage {
  private items = new Map<string, string>()
  getItem(k: string) { return this.items.has(k) ? this.items.get(k)! : null }
  setItem(k: string, v: string) { this.items.set(k, String(v)) }
  removeItem(k: string) { this.items.delete(k) }
}

beforeEach(() => { vi.stubGlobal('localStorage', new MemoryStorage()) })
afterEach(() => { vi.unstubAllGlobals() })

// nav-copy-13: Search offers the records opened last before anything is typed.
describe('recent records', () => {
  it('knows which addresses open a record', () => {
    expect(recordOfPath('/jobs/c-1')).toEqual({ kind: 'job', id: 'c-1' })
    expect(recordOfPath('/invoices/inv-1/')).toEqual({ kind: 'invoice', id: 'inv-1' })
    expect(recordOfPath('/clients/cl-1')).toEqual({ kind: 'client', id: 'cl-1' })
    for (const path of ['/jobs', '/jobs/new', '/clients/merge', '/jobs/c-1/payment', '/quotes/q-1/preview', '/search', '/']) {
      expect(recordOfPath(path)).toBeNull()
    }
  })

  it('keeps the latest first, each record once, eight at most, per person', () => {
    for (let i = 0; i < 10; i += 1) rememberRecent('user-a', { kind: 'job', id: `c-${i}` }, i)
    rememberRecent('user-a', { kind: 'job', id: 'c-5' }, 20)
    const list = readRecent('user-a')
    expect(list).toHaveLength(8)
    expect(list[0]).toEqual({ kind: 'job', id: 'c-5', at: 20 })
    expect(list.filter((e) => e.id === 'c-5')).toHaveLength(1)
    expect(readRecent('user-b')).toEqual([])
    expect(readRecent(null)).toEqual([])
  })

  it('reads nothing from storage that is broken or blocked', () => {
    localStorage.setItem('fh:recent-records:user-a', '{not json')
    expect(readRecent('user-a')).toEqual([])
    localStorage.setItem('fh:recent-records:user-a', JSON.stringify([{ kind: 'nope', id: 'x', at: 1 }, { kind: 'job', id: 'c-1', at: 2 }]))
    expect(readRecent('user-a')).toEqual([{ kind: 'job', id: 'c-1', at: 2 }])
    vi.stubGlobal('localStorage', { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } })
    expect(readRecent('user-a')).toEqual([])
    expect(() => rememberRecent('user-a', { kind: 'job', id: 'c-1' })).not.toThrow()
  })
})
