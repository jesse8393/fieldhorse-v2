import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PASSWORD_KEEP_MS, forgetTyped, keepTyped, readTyped } from './keptTyping.ts'

// native-feel-x1: Create account kept nothing when the person read the
// Terms, the Privacy policy or Get help and came back.
describe('what was typed on sign in and sign up', () => {
  let store: Map<string, string>

  beforeEach(() => {
    store = new Map()
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value) },
      removeItem: (key: string) => { store.delete(key) },
    })
  })

  afterEach(() => {
    forgetTyped()
    vi.unstubAllGlobals()
  })

  it('comes back to the form it was typed on', () => {
    keepTyped('login', { email: 'new.owner@example.com', password: 'harbor913' }, 1000)
    expect(readTyped('login', 2000)).toEqual({ email: 'new.owner@example.com', password: 'harbor913' })
  })

  it('keeps the email in the tab session and the password nowhere but memory', () => {
    keepTyped('login', { email: 'new.owner@example.com', password: 'harbor913' })
    const stored = [...store.values()].join(' ')
    expect(stored).toContain('new.owner@example.com')
    expect(stored).not.toContain('harbor913')
  })

  it('forgets the password 15 minutes after it was last changed, but not the email', () => {
    keepTyped('login', { email: 'new.owner@example.com', password: 'harbor913' }, 0)
    // Showing the form again with the same password does not restart the clock.
    keepTyped('login', { email: 'new.owner@example.com', password: 'harbor913' }, PASSWORD_KEEP_MS - 1000)
    expect(readTyped('login', PASSWORD_KEEP_MS).password).toBe('harbor913')
    expect(readTyped('login', PASSWORD_KEEP_MS + 1)).toEqual({ email: 'new.owner@example.com', password: '' })
  })

  it('never fills one form with what was typed on another', () => {
    keepTyped('login', { email: 'new.owner@example.com', password: 'harbor913' })
    expect(readTyped('invite:crew@example.com')).toEqual({ email: '', password: '' })
  })

  it('forgets a field once it is emptied, and everything once the person is in', () => {
    keepTyped('login', { email: 'new.owner@example.com', password: 'harbor913' })
    keepTyped('login', { email: 'new.owner@example.com', password: '' })
    expect(readTyped('login')).toEqual({ email: 'new.owner@example.com', password: '' })
    keepTyped('login', { email: 'new.owner@example.com', password: 'harbor913' })
    forgetTyped()
    expect(readTyped('login')).toEqual({ email: '', password: '' })
    expect(store.size).toBe(0)
  })

  it('still works for the form on screen when storage is blocked', () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => { throw new Error('blocked') },
      setItem: () => { throw new Error('blocked') },
      removeItem: () => { throw new Error('blocked') },
    })
    keepTyped('login', { email: 'new.owner@example.com', password: 'harbor913' })
    expect(readTyped('login')).toEqual({ email: '', password: 'harbor913' })
  })
})
