import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setDraftOwner } from './drafts.ts'
import { holdEdit, keepEdit, startEditState } from './useEditDraft.ts'

class MemoryStorage {
  private items = new Map<string, string>()
  get length() { return this.items.size }
  key(i: number) { return [...this.items.keys()][i] ?? null }
  getItem(k: string) { return this.items.has(k) ? this.items.get(k)! : null }
  setItem(k: string, v: string) { this.items.set(k, String(v)) }
  removeItem(k: string) { this.items.delete(k) }
}

const KIND = 'edit:customer:cl-1'
const SAVED = { name: 'Jeff Roy', company: '' }

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage())
  setDraftOwner('user-a')
})
afterEach(() => {
  setDraftOwner(null)
  vi.unstubAllGlobals()
})

// craft-wide-13: turning an iPad across 900 px draws a screen's other
// layout, whose form starts while the old one is still mounted.
describe('an edit handed from one layout to the other', () => {
  it('starts the new form with the words just typed in the old one', () => {
    const release = holdEdit(KIND)
    // The old form's change, stored as it is made.
    keepEdit(KIND, { ...SAVED, name: 'Jeff Roy typed' }, SAVED, SAVED)
    // The new form starts before the old one unmounts.
    const next = startEditState(KIND, SAVED, SAVED)
    release()
    expect(next.form).toEqual({ name: 'Jeff Roy typed', company: '' })
    // Taken over, not brought back from an earlier visit.
    expect(next.restored).toBe(false)
  })

  it('still calls the words restored when the screen opens again later', () => {
    const release = holdEdit(KIND)
    keepEdit(KIND, { ...SAVED, company: 'Roy Paving' }, SAVED, SAVED)
    release()
    const later = startEditState(KIND, SAVED, SAVED)
    expect(later.form).toEqual({ name: 'Jeff Roy', company: 'Roy Paving' })
    expect(later.restored).toBe(true)
  })

  it('forgets the draft once the form is back to what is saved', () => {
    keepEdit(KIND, { ...SAVED, name: 'Jeff' }, SAVED, SAVED)
    keepEdit(KIND, null, SAVED, SAVED)
    expect(startEditState(KIND, SAVED, SAVED).form).toBeNull()
  })
})
