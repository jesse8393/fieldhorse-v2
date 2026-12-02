import { describe, expect, it } from 'vitest'
import { groupMoney, holdsNumber } from './fieldInput.ts'

describe('holdsNumber', () => {
  it('is true for number fields and number keyboards only', () => {
    expect(holdsNumber('number', undefined)).toBe(true)
    expect(holdsNumber('text', 'decimal')).toBe(true)
    expect(holdsNumber(undefined, 'numeric')).toBe(true)
    expect(holdsNumber('tel', 'tel')).toBe(false)
    expect(holdsNumber(undefined, undefined)).toBe(false)
  })
})

describe('groupMoney', () => {
  it('groups thousands and shows cents', () => {
    expect(groupMoney('125000')).toBe('125,000.00')
    expect(groupMoney('1240.5')).toBe('1,240.50')
    expect(groupMoney('33100.75')).toBe('33,100.75')
    expect(groupMoney('0')).toBe('0.00')
    expect(groupMoney('.5')).toBe('0.50')
    expect(groupMoney('007')).toBe('7.00')
    expect(groupMoney('-12.34')).toBe('-12.34')
  })

  it('never rounds what was typed', () => {
    expect(groupMoney('1333.333')).toBe('1,333.333')
  })

  it('leaves an empty field and anything that is not a figure as it is', () => {
    expect(groupMoney('')).toBe('')
    expect(groupMoney('.')).toBe('.')
    expect(groupMoney('12a')).toBe('12a')
  })
})
