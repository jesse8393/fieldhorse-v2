import { describe, expect, it, vi } from 'vitest'

vi.mock('./haptics.ts', () => ({ hapticTap: () => {} }))
const { goBackOr, historyIndex } = await import('./useGoBack.ts')

// Back returns through history when there is somewhere to return to, and
// otherwise opens the parent in the screen's own place, so the parent's
// Back can never come straight back (nav-copy-10).
describe('goBackOr', () => {
  it('steps back when a screen is behind this one', () => {
    const navigate = vi.fn()
    goBackOr(navigate, '/', 3)
    expect(navigate).toHaveBeenCalledWith(-1)
  })

  it('replaces this screen with its parent when it was opened first', () => {
    const navigate = vi.fn()
    goBackOr(navigate, '/jobs', 0)
    expect(navigate).toHaveBeenCalledWith('/jobs', { replace: true })
  })
})

describe('historyIndex', () => {
  it('is 0 outside a browser, or when the router has not written its index', () => {
    expect(historyIndex()).toBe(0)
    vi.stubGlobal('window', { history: { state: null } })
    expect(historyIndex()).toBe(0)
    vi.stubGlobal('window', { history: { state: { idx: 'x' } } })
    expect(historyIndex()).toBe(0)
    vi.stubGlobal('window', { history: { state: { idx: 2 } } })
    expect(historyIndex()).toBe(2)
    vi.unstubAllGlobals()
  })
})
