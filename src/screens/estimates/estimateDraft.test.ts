import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readDraft, setDraftOwner } from '../../lib/drafts.ts'
import { keepEdit, startEditState } from '../../lib/useEditDraft.ts'
import { estimateDraftKey } from './estimateDraft.ts'

const empty = { clientName: '', scope: '', costRows: [] as string[], attempt: null as { quoteId: string } | null }
const user = 'owner'
const keyFor = (orgId: string | null) => estimateDraftKey(user, { orgId, error: null, loading: false })!
const restore = (key: string) => startEditState(key, empty, key).form

beforeEach(() => {
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    get length() { return data.size },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key)
  })
  setDraftOwner(user)
})

afterEach(() => {
  setDraftOwner(null)
  vi.unstubAllGlobals()
})

describe('Workspace quote drafts', () => {
  it('restores A after visiting B without sharing customer, costs or retry IDs', () => {
    const a = keyFor('A')
    const b = keyFor('B')
    const first = { clientName: 'Dana', scope: 'Concrete', costRows: ['250'], attempt: { quoteId: 'one' } }
    const second = { clientName: 'Lee', scope: 'Roof', costRows: ['500'], attempt: { quoteId: 'two' } }
    keepEdit(a, first, empty, a)
    expect(restore(b)).toBeNull()
    expect(restore(keyFor(null))).toBeNull()
    keepEdit(b, second, empty, b)
    expect(restore(keyFor('A'))).toEqual(first)
    keepEdit(a, null, empty, a)
    expect(restore(keyFor('B'))).toEqual(second)
  })

  it('waits for membership even when a cached company exists', () => {
    expect(estimateDraftKey(user, { orgId: 'A', loading: true, error: null })).toBeNull()
    expect(estimateDraftKey(user, { orgId: null, loading: false, error: 'offline' })).toBeNull()
    expect(estimateDraftKey(undefined, { orgId: 'A', loading: false, error: null })).toBeNull()
    expect(estimateDraftKey('other', { orgId: 'A', loading: false, error: null })).not.toBe(keyFor('A'))
  })

  it('never adopts or removes an old unscoped draft', () => {
    keepEdit('estimate', { ...empty, clientName: 'Legacy' }, empty, 'estimate')
    for (const org of ['A', 'B', null]) expect(restore(keyFor(org))).toBeNull()
    expect(readDraft('estimate')).toEqual({ clientName: 'Legacy' })
  })
})
