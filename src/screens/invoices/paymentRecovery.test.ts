import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearDrafts, setDraftOwner } from '../../lib/drafts.ts'
import { forgetReceipt, pendingReceipt, receiptKey, storeReceipt } from './paymentRecovery.ts'

const storage = new Map<string, string>()
const input = {
  id: '551206db-151d-42ff-b3d6-ea737463e1d1', invoiceId: 'i1',
  method: 'check', amount: 500, reference: '101', kind: 'deposit', paid_on: '2026-12-11'
}
const key = receiptKey('j1')
beforeEach(() => {
  storage.clear()
  vi.stubGlobal('localStorage', {
    get length() { return storage.size },
    key: (index: number) => [...storage.keys()][index],
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, value: string) => storage.set(k, value),
    removeItem: (k: string) => storage.delete(k)
  })
  setDraftOwner('a')
})

describe('manual payment recovery', () => {
  it('shares a job checkpoint across its invoice and job, without exposing it to another job or user', () => {
    expect(storeReceipt(key, input, false)).toBe(true)
    expect(pendingReceipt(receiptKey('j1', 'i1'))).toEqual(input)
    expect(pendingReceipt(receiptKey(null, 'i1'))).toBeNull()
    expect(pendingReceipt(receiptKey('j2'))).toBeNull()
    setDraftOwner('b')
    expect(pendingReceipt(key)).toBeNull()
  })

  it('allows corrections on the same payment but refuses a changed invoice or competing ID', () => {
    expect(storeReceipt(key, input, false)).toBe(true)
    expect(storeReceipt(key, { ...input, reference: '102' }, true)).toBe(true)
    expect(storeReceipt(key, { ...input, invoiceId: null }, true)).toBe(false)
    expect(storeReceipt(key, { ...input, id: '551206db-151d-42ff-b3d6-ea737463e1d2' }, false)).toBe(false)
    forgetReceipt(key, 'wrong')
    expect(pendingReceipt(key)?.reference).toBe('102')
    forgetReceipt(key, input.id)
    expect(pendingReceipt(key)).toBeNull()
    expect(storeReceipt(key, input, true)).toBe(false)
  })

  it('clears on sign out and refuses an unprotected write if storage fails', () => {
    expect(storeReceipt(key, input, false)).toBe(true)
    clearDrafts({ keepOwned: false })
    expect(pendingReceipt(key)).toBeNull()
    vi.stubGlobal('localStorage', null)
    expect(storeReceipt(key, input, false)).toBe(false)
  })
})
