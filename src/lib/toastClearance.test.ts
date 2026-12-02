import { describe, expect, it } from 'vitest'
import { scrollToClear } from './toastClearance.ts'

describe('scrollToClear (states-10)', () => {
  it('lifts a short list that runs under the toast until all of it shows above', () => {
    // The job page: three tasks from 490 to 730, a toast from 666 at 390x844.
    expect(scrollToClear({ toastTop: 666, headerBottom: 64, tapY: 528, list: { top: 490, bottom: 730 } })).toBe(72)
  })

  it('leaves the page alone when the list already clears the toast', () => {
    expect(scrollToClear({ toastTop: 666, headerBottom: 64, tapY: 300, list: { top: 200, bottom: 600 } })).toBe(0)
  })

  it('in a list longer than the screen, keeps only the row tapped clear', () => {
    expect(scrollToClear({ toastTop: 666, headerBottom: 64, tapY: 200, list: { top: 100, bottom: 2400 } })).toBe(0)
    expect(scrollToClear({ toastTop: 666, headerBottom: 64, tapY: 700, list: { top: 100, bottom: 2400 } })).toBe(74)
  })

  it('never lifts the tapped row under the header', () => {
    expect(scrollToClear({ toastTop: 200, headerBottom: 64, tapY: 180, list: null })).toBe(20)
    // Only 4 px of room above the row before the header.
    expect(scrollToClear({ toastTop: 120, headerBottom: 64, tapY: 100, list: null })).toBe(4)
    expect(scrollToClear({ toastTop: 60, headerBottom: 64, tapY: 150, list: null })).toBe(0)
  })
})
