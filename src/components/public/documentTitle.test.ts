// first-impression-15: Save as PDF names the file after the page's title,
// so each customer document names its kind and its number, and a quote, an
// invoice and a change order for the same job never share a file name.
import { describe, expect, it } from 'vitest'
import { documentTitle } from './documentTitle.ts'

const company = { name: 'Oak and Stone Builders' }
const contact = { id: 'job-1', name: 'Dana Whitfield', job_title: 'Deck rebuild', created_at: '2026-11-25T12:00:00.000Z' }

describe('the title of a customer document', () => {
  it('names a quote by its number, the job and the contractor', () => {
    const title = documentTitle({ kind: 'proposal', company, contact: { ...contact, id: 'c-portal', stage: 'quote' }, items: [] } as any, new Date('2026-12-02T12:00:00Z'))
    expect(title).toBe('Quote OSB-2026-RTAL, Deck rebuild, Oak and Stone Builders')
  })

  it('names an invoice by the number on the invoice and the contractor', () => {
    const title = documentTitle({
      kind: 'invoice',
      company,
      contact,
      invoices: [{ id: 'inv-1', contact_id: 'job-1', sequence_number: 1, title: 'Deposit', amount: 10229, status: 'sent', issued_at: '2026-11-20T12:00:00.000Z' }],
      payments: [],
      changeOrders: []
    } as any, new Date('2026-12-02T12:00:00Z'))
    expect(title).toBe('Invoice OSB-JOB1-01, Oak and Stone Builders')
  })

  it('names a change order by its number, the job and the contractor', () => {
    const title = documentTitle({
      kind: 'change_order',
      change_order_id: 'co-1',
      company,
      contact,
      changeOrders: [{ id: 'co-1', sequence_number: 2, title: 'Pergola over dining area', amount: 4950, status: 'sent' }]
    } as any, new Date('2026-12-02T12:00:00Z'))
    expect(title).toBe('Change order 2, Deck rebuild, Oak and Stone Builders')
  })

  it('names a statement by the contractor and the day it was read', () => {
    const title = documentTitle({ kind: 'statement', company, client: { name: 'Dana Whitfield' } } as any, new Date(2026, 11, 2, 12))
    expect(title).toBe('Statement, Oak and Stone Builders, December 2, 2026')
  })

  it('never names the app, even for a company with no name', () => {
    const title = documentTitle({ kind: 'invoice', company: {}, contact, invoices: [], payments: [] } as any, new Date('2026-12-02T12:00:00Z'))
    expect(title).not.toMatch(/fieldhorse/i)
    expect(title.startsWith('Invoice')).toBe(true)
  })
})
