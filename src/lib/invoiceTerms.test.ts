import { describe, expect, it } from 'vitest'
import { draftDueWords, dueOnSend, termDays } from './invoiceTerms.ts'

// flows-ops-3, after review: a draft's due date counted from the day the
// draft was saved, so a draft saved On receipt and sent two days later
// arrived two days overdue. A draft now carries a term, and the term
// counts from the day it goes out.

describe('termDays', () => {
  it('reads On receipt as 0 and a 14 day term as 14', () => {
    expect(termDays('2026-11-29T15:00:00.000Z', '2026-11-29T15:00:00.000Z')).toBe(0)
    expect(termDays('2026-11-29T15:00:01.000Z', '2026-11-29T15:00:00.000Z')).toBe(0)
    expect(termDays('2026-11-29T15:00:00.000Z', '2026-12-13T15:00:00.000Z')).toBe(14)
  })

  it('takes a due day picked on the edit screen (local noon) as whole days', () => {
    // Made at 8 pm Central, due Dec 15 at noon Central.
    expect(termDays('2026-12-02T02:00:00.000Z', '2026-12-15T18:00:00.000Z')).toBe(14)
    // Made at 7 am Central, due Dec 15 at noon Central.
    expect(termDays('2026-12-01T13:00:00.000Z', '2026-12-15T18:00:00.000Z')).toBe(14)
  })

  it('never counts back from a due date before the invoice was made', () => {
    expect(termDays('2026-11-29T15:00:00.000Z', '2026-11-20T15:00:00.000Z')).toBe(0)
  })

  it('has no term without both dates', () => {
    expect(termDays(null, '2026-11-29T15:00:00.000Z')).toBeNull()
    expect(termDays('2026-11-29T15:00:00.000Z', null)).toBeNull()
    expect(termDays('not a date', '2026-11-29T15:00:00.000Z')).toBeNull()
  })
})

describe('dueOnSend', () => {
  it('moves a draft saved On receipt to the day it is sent', () => {
    expect(dueOnSend({ created_at: '2026-11-29T15:00:00.000Z', due_at: '2026-11-29T15:00:00.000Z' }, '2026-12-01T18:00:00.000Z')).toBe('2026-12-01T18:00:00.000Z')
  })

  it('keeps a 14 day term, counted from the send', () => {
    expect(dueOnSend({ created_at: '2026-11-29T15:00:00.000Z', due_at: '2026-12-13T15:00:00.000Z' }, '2026-12-01T18:00:00.000Z')).toBe('2026-12-15T18:00:00.000Z')
  })

  it('leaves an invoice with no due date as it is', () => {
    expect(dueOnSend({ created_at: '2026-11-29T15:00:00.000Z', due_at: null }, '2026-12-01T18:00:00.000Z')).toBeNull()
  })
})

describe('draftDueWords', () => {
  it('says the term, not a day that may pass before it is sent', () => {
    expect(draftDueWords(0)).toBe('Due on receipt')
    expect(draftDueWords(1)).toBe('Due 1 day after it is sent')
    expect(draftDueWords(14)).toBe('Due 14 days after it is sent')
  })
})

describe('the PDF of a draft', () => {
  it('names the due day the draft takes when it goes out now, not the day it was saved', async () => {
    const { invoicePdfInput } = await import('./invoices.ts')
    const draft = { id: 'inv-1', status: 'draft', title: 'Deposit', amount: 9540, sequence_number: 1053, issued_at: null, created_at: '2026-11-29T15:00:00.000Z', due_at: '2026-11-29T15:00:00.000Z' }
    const now = new Date('2026-12-01T18:00:00.000Z')
    const input = invoicePdfInput({ invoice: draft as never, contact: null, client: { name: 'Kessler Farm Supply' }, company: { name: 'Red Clay Concrete' }, now })
    expect(input.dueDateIso).toBe('2026-12-01T18:00:00.000Z')
    expect(input.currentInvoice.due_at).toBe('2026-12-01T18:00:00.000Z')
  })

  it('leaves an invoice that is already out as it is', async () => {
    const { invoicePdfInput } = await import('./invoices.ts')
    const sent = { id: 'inv-1', status: 'sent', title: 'Deposit', amount: 9540, sequence_number: 1053, issued_at: '2026-11-29T15:00:00.000Z', created_at: '2026-11-29T15:00:00.000Z', due_at: '2026-11-29T15:00:00.000Z' }
    const input = invoicePdfInput({ invoice: sent as never, contact: null, client: { name: 'Kessler Farm Supply' }, company: { name: 'Red Clay Concrete' }, now: new Date('2026-12-01T18:00:00.000Z') })
    expect(input.dueDateIso).toBe('2026-11-29T15:00:00.000Z')
  })
})
