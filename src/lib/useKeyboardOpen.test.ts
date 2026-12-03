import { describe, expect, it } from 'vitest'
import { KEYBOARD_MIN_PX, resizedByKeyboard, shortenedWindow } from './useKeyboardOpen.ts'

// The dock hides while the keyboard is open (spec 8.1). On an iPhone the
// keyboard covers part of the page and only the visual viewport shrinks.
// An Android WebView can instead make the window itself shorter, so the
// two shrink together: the keyboard then shows as a window at least 120 px
// shorter than the tallest it has been at this width.

describe('shortenedWindow', () => {
  it('sees a window made shorter by a keyboard', () => {
    const shorter = shortenedWindow(412, 915)
    expect(shorter(412, 915)).toBe(false)
    expect(shorter(412, 579)).toBe(true)
    expect(shorter(412, 915)).toBe(false)
  })

  it('does not mistake a browser bar sliding in for a keyboard', () => {
    const shorter = shortenedWindow(412, 915)
    expect(shorter(412, 915 - 56)).toBe(false)
    expect(shorter(412, 915 - KEYBOARD_MIN_PX)).toBe(false)
    expect(shorter(412, 915 - KEYBOARD_MIN_PX - 1)).toBe(true)
  })

  it('starts again when the phone is turned', () => {
    const shorter = shortenedWindow(412, 915)
    expect(shorter(915, 412)).toBe(false)
    expect(shorter(915, 180)).toBe(true)
    expect(shorter(412, 915)).toBe(false)
  })

  it('learns the full height when the app opens with the keyboard already up', () => {
    const shorter = shortenedWindow(412, 579)
    expect(shorter(412, 579)).toBe(false)
    expect(shorter(412, 915)).toBe(false)
    expect(shorter(412, 579)).toBe(true)
  })
})

describe('resizedByKeyboard', () => {
  it('is for Android, where a WebView may resize for the keyboard', () => {
    expect(resizedByKeyboard('Mozilla/5.0 (Linux; Android 15; Pixel 8 Build/AP3A; wv) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36')).toBe(true)
  })

  it('is not for an iPhone or a desktop, where the window does not shrink for a keyboard', () => {
    expect(resizedByKeyboard('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148')).toBe(false)
    expect(resizedByKeyboard('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36')).toBe(false)
  })
})
