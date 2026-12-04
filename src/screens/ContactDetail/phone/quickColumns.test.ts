import { describe, expect, it } from 'vitest'
import { quickColumns } from './quickColumns.ts'

// A 360 px phone: a 320 px row, 8 px gaps, 4 px padding and a 1 px edge
// on each side of a tile, so 64 px inside each of four tiles.
const ROW = 320
const GAP = 8
const INSET = 10

describe('quickColumns', () => {
  it('keeps four to a row when the widest word fits with room to spare', () => {
    // Message at the usual size is about 53 px.
    expect(quickColumns(4, ROW, GAP, INSET, 53)).toBe(4)
    expect(quickColumns(4, ROW, GAP, INSET, 60)).toBe(4)
  })

  it('goes two to a row when a word would touch or cross its tile', () => {
    // Message at 135 percent: 69.5 px in Chrome 153, 71 in Chrome 149.
    expect(quickColumns(4, ROW, GAP, INSET, 69.5)).toBe(2)
    expect(quickColumns(4, ROW, GAP, INSET, 71)).toBe(2)
    // Inside, but with no room to spare.
    expect(quickColumns(4, ROW, GAP, INSET, 63)).toBe(2)
  })

  it('treats three tiles the same way', () => {
    // (320 - 16) / 3 - 10 = 91.3 px inside each.
    expect(quickColumns(3, ROW, GAP, INSET, 71)).toBe(3)
    expect(quickColumns(3, ROW, GAP, INSET, 90)).toBe(2)
  })

  it('never splits two tiles or fewer', () => {
    expect(quickColumns(2, ROW, GAP, INSET, 500)).toBe(2)
    expect(quickColumns(1, ROW, GAP, INSET, 500)).toBe(1)
  })
})
