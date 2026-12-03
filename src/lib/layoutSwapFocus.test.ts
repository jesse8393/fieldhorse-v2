import { describe, expect, it } from 'vitest'
import { fieldKey } from './layoutSwapFocus.ts'

describe('fieldKey', () => {
  it('names a typed field by its focus key first, then its words', () => {
    expect(fieldKey({ tag: 'INPUT', type: 'text', focusKey: 'customer-search', ariaLabel: 'Search customers' })).toBe('input|customer-search')
    expect(fieldKey({ tag: 'INPUT', type: 'search', ariaLabel: 'Search clients', placeholder: 'Search clients...' })).toBe('input|Search clients')
    expect(fieldKey({ tag: 'TEXTAREA', ariaLabel: 'Write a reply' })).toBe('textarea|Write a reply')
    expect(fieldKey({ tag: 'INPUT', type: 'text', labelText: '  Company\n name ' })).toBe('input|Company name')
    expect(fieldKey({ tag: 'INPUT', type: 'email', name: 'email' })).toBe('input|email')
  })

  it('gives two layouts the same key for the same field', () => {
    const phone = fieldKey({ tag: 'INPUT', type: 'text', focusKey: 'customer-search', ariaLabel: 'Search customers' })
    const desktop = fieldKey({ tag: 'INPUT', type: 'text', focusKey: 'customer-search', ariaLabel: 'Search clients' })
    expect(phone).toBe(desktop)
  })

  it('leaves out what is not typed in, and fields with no name', () => {
    expect(fieldKey({ tag: 'INPUT', type: 'checkbox', ariaLabel: 'Done' })).toBeNull()
    expect(fieldKey({ tag: 'INPUT', type: 'date', ariaLabel: 'Due date' })).toBeNull()
    expect(fieldKey({ tag: 'SELECT', ariaLabel: 'Job' })).toBeNull()
    expect(fieldKey({ tag: 'BUTTON', ariaLabel: 'Send' })).toBeNull()
    expect(fieldKey({ tag: 'INPUT', type: 'text' })).toBeNull()
  })
})
