// The keys that move a choice in Tabs and Segmented (craft-phone-8).
import { describe, expect, it } from 'vitest'
import { stepTo } from './selection.ts'

describe('stepTo', () => {
  it('moves to the next and the previous, round the ends', () => {
    expect(stepTo('ArrowRight', 0, 3)).toBe(1)
    expect(stepTo('ArrowRight', 2, 3)).toBe(0)
    expect(stepTo('ArrowLeft', 0, 3)).toBe(2)
    expect(stepTo('ArrowLeft', 2, 3)).toBe(1)
  })

  it('goes to the first and the last', () => {
    expect(stepTo('Home', 2, 4)).toBe(0)
    expect(stepTo('End', 0, 4)).toBe(3)
  })

  it('takes up and down only where they are asked for', () => {
    expect(stepTo('ArrowDown', 0, 3)).toBeNull()
    expect(stepTo('ArrowDown', 0, 3, { vertical: true })).toBe(1)
    expect(stepTo('ArrowUp', 0, 3, { vertical: true })).toBe(2)
  })

  it('leaves every other key alone', () => {
    expect(stepTo('Enter', 1, 3)).toBeNull()
    expect(stepTo('a', 1, 3)).toBeNull()
    expect(stepTo('ArrowRight', 0, 0)).toBeNull()
  })
})
