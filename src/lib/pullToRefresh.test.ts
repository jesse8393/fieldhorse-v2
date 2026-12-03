import { describe, expect, it } from 'vitest'
import { PULL_MAX, PULL_TRIGGER, isPull, pullTravel, startsPull } from './pullToRefresh.ts'

// Pull to refresh inside the phone app: the finger pulls down at the top
// of a screen, a pill follows it, and letting go past the mark reads the
// screen's data again. These are the gesture's rules.

describe('pullTravel', () => {
  it('follows the finger at half speed, so the pull has weight', () => {
    expect(pullTravel(0)).toBe(0)
    expect(pullTravel(40)).toBe(20)
    expect(pullTravel(128)).toBe(64)
  })

  it('never goes up, and stops at the end of its travel', () => {
    expect(pullTravel(-30)).toBe(0)
    expect(pullTravel(1000)).toBe(PULL_MAX)
  })

  it('arms the refresh only after a deliberate pull', () => {
    expect(pullTravel(120)).toBeLessThan(PULL_TRIGGER)
    expect(pullTravel(128)).toBeGreaterThanOrEqual(PULL_TRIGGER)
  })
})

describe('isPull', () => {
  it('is a move down, clearly more down than sideways', () => {
    expect(isPull(0, 24)).toBe(true)
    expect(isPull(6, 24)).toBe(true)
  })

  it('is not a sideways swipe, a move up or a twitch', () => {
    expect(isPull(30, 24)).toBe(false)
    expect(isPull(0, -24)).toBe(false)
    expect(isPull(0, 6)).toBe(null)
  })
})

describe('startsPull', () => {
  const plain = { tag: 'DIV', editable: false, scrolledDown: false, fixed: false, touchAction: 'auto', noPull: false }

  it('starts on the page at the top of its scroll', () => {
    expect(startsPull(0, [plain, { ...plain, tag: 'MAIN' }])).toBe(true)
  })

  it('does not start once the page has been scrolled down', () => {
    expect(startsPull(120, [plain])).toBe(false)
  })

  it('leaves fields, drawings and sliders to their own touches', () => {
    for (const tag of ['INPUT', 'TEXTAREA', 'SELECT', 'CANVAS', 'VIDEO', 'IFRAME']) {
      expect(startsPull(0, [{ ...plain, tag }, plain])).toBe(false)
    }
    expect(startsPull(0, [{ ...plain, editable: true }])).toBe(false)
    expect(startsPull(0, [{ ...plain, touchAction: 'none' }, plain])).toBe(false)
    expect(startsPull(0, [{ ...plain, touchAction: 'pan-x' }, plain])).toBe(false)
  })

  it('leaves a list that scrolls inside the page alone until it is back at its top', () => {
    expect(startsPull(0, [plain, { ...plain, scrolledDown: true }])).toBe(false)
  })

  it('leaves what floats over the page alone: the dock, a toast, a photo opened full screen', () => {
    expect(startsPull(0, [plain, { ...plain, fixed: true }])).toBe(false)
  })

  it('lets a screen opt out', () => {
    expect(startsPull(0, [plain, { ...plain, noPull: true }])).toBe(false)
  })
})
