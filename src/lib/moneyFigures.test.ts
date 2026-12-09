import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest'

const originalTz = process.env.TZ
process.env.TZ = 'America/Chicago'
beforeAll(() => { process.env.TZ = 'America/Chicago' })
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ
  else process.env.TZ = originalTz
})
vi.mock('./supabase.ts', () => ({ supabase: {} }))

import { addMoneyFigures, customerMoneyFigures, jobMoneyFigures } from './moneyView.ts'

// Tuesday, December 1, 2026, 6:30 am in Tulsa.
const NOW = new Date(2026, 11, 1, 6, 30)

// flows-ops-8: one set of words for a job's money, worked out once:
// Contract, Invoiced, Paid and Balance, and the parts of the balance.
describe('jobMoneyFigures', () => {
  it('reads an overdue invoice with a payment on it', () => {
    const f = jobMoneyFigures({
      contract: 46200,
      invoices: [{ id: 'oak-1', amount: 13860, status: 'sent', sequence_number: 1049, issued_at: '2026-11-12T12:30:00Z', due_at: '2026-11-27' }],
      payments: [{ amount: 3000, invoice_id: 'oak-1' }],
      now: NOW
    })
    expect(f).toEqual({ contract: 46200, invoiced: 13860, paid: 3000, balance: 43200, due: 10860, notInvoiced: 32340, overdue: 10860 })
  })

  it('counts a payment on the whole job toward the open invoice', () => {
    const f = jobMoneyFigures({
      contract: 31800,
      invoices: [{ id: 'k-1', amount: 9540, status: 'sent', sequence_number: 1053, issued_at: '2026-11-28T12:30:00Z', due_at: '2026-12-12' }],
      payments: [{ amount: 2000, invoice_id: null }],
      now: NOW
    })
    expect(f).toEqual({ contract: 31800, invoiced: 9540, paid: 2000, balance: 29800, due: 7540, notInvoiced: 22260, overdue: 0 })
  })

  it('never calls a draft or a void invoice invoiced', () => {
    const f = jobMoneyFigures({
      contract: 17850,
      invoices: [
        { id: 'd', amount: 8925, status: 'draft', sequence_number: 1 },
        { id: 'v', amount: 500, status: 'void', sequence_number: 2 }
      ],
      payments: [],
      now: NOW
    })
    expect(f).toEqual({ contract: 17850, invoiced: 0, paid: 0, balance: 17850, due: 0, notInvoiced: 17850, overdue: 0 })
  })

  it('asks for what the invoices ask for when the job has no price', () => {
    const f = jobMoneyFigures({
      contract: null,
      invoices: [{ id: 'a', amount: 2000, status: 'sent', sequence_number: 1, due_at: '2026-12-20' }],
      payments: [],
      now: NOW
    })
    expect(f).toEqual({ contract: 0, invoiced: 2000, paid: 0, balance: 2000, due: 2000, notInvoiced: 0, overdue: 0 })
  })
})

describe('customerMoneyFigures', () => {
  it('adds the jobs of a customer and their bills straight to the customer', () => {
    const f = customerMoneyFigures({
      jobs: [
        { id: 'j1', amount: 46200, stage: 'job' },
        { id: 'j2', amount: 1000, stage: 'lost' }
      ],
      invoices: [
        { id: 'oak-1', contact_id: 'j1', amount: 13860, status: 'sent', sequence_number: 1049, issued_at: '2026-11-12T12:30:00Z', due_at: '2026-11-27' },
        { id: 'direct', contact_id: null, amount: 500, status: 'sent', sequence_number: 1050, issued_at: '2026-11-30T12:30:00Z', due_at: '2026-12-14' }
      ],
      payments: [{ contact_id: 'j1', invoice_id: 'oak-1', amount: 3000 }],
      changeOrders: [],
      now: NOW
    })
    expect(f).toEqual({ contract: 46700, invoiced: 14360, paid: 3000, balance: 43700, due: 11360, notInvoiced: 32340, overdue: 10860 })
  })

  it('addMoneyFigures sums to the cent', () => {
    const one = { contract: 0.1, invoiced: 0.2, paid: 0.1, balance: 0, due: 0.1, notInvoiced: 0, overdue: 0 }
    expect(addMoneyFigures([one, one, one]).invoiced).toBe(0.6)
  })
})
