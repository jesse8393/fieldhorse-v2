import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest'

const originalTz = process.env.TZ
process.env.TZ = 'America/Chicago'
beforeAll(() => { process.env.TZ = 'America/Chicago' })
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ
  else process.env.TZ = originalTz
})
vi.mock('./supabase.ts', () => ({ supabase: {} }))

import { invoiceDueDate } from './invoiceSettlement.ts'
import { gatherStatement, statementPdfInvoices } from './statement.ts'
import { buildWhoOwes } from './moneyView.ts'
import type { InvoicesBundle } from './queries.ts'

// Tuesday, December 1, 2026, 6:30 am in Tulsa.
const NOW = new Date(2026, 11, 1, 6, 30)

// flows-ops-3: a sent invoice with no due date is due the day it was sent,
// through one helper every reader uses.
describe('invoiceDueDate', () => {
  it('is the due date when there is one', () => {
    expect(invoiceDueDate({ status: 'sent', due_at: '2026-12-12', issued_at: '2026-11-28T12:30:00Z' })).toBe('2026-12-12')
  })

  it('is the day it was sent for a sent invoice with no due date', () => {
    expect(invoiceDueDate({ status: 'sent', due_at: null, issued_at: '2026-10-02T15:00:00Z' })).toBe('2026-10-02T15:00:00Z')
    expect(invoiceDueDate({ status: 'overdue', due_at: null, issued_at: '2026-10-02T15:00:00Z' })).toBe('2026-10-02T15:00:00Z')
  })

  it('is nothing for a draft, a paid or a void invoice with no due date', () => {
    for (const status of ['draft', 'paid', 'void']) {
      expect(invoiceDueDate({ status, due_at: null, issued_at: '2026-10-02T15:00:00Z' })).toBeNull()
    }
  })
})

const old = { id: 'inv-old', contact_id: 'c-brennan', client_id: 'cl-brennan', title: 'Tear off progress bill', amount: 4000, status: 'sent', sequence_number: 1001, issued_at: '2026-10-02T15:00:00Z', due_at: null, created_at: '2026-10-02T15:00:00Z' }

describe('the statement and Who owes you read the due day the same way', () => {
  it('the statement line is due the day it was sent, and the PDF says how late', () => {
    const data = gatherStatement([{ id: 'c-brennan', amount: 17850, stage: 'job', job_title: 'Storm damage reroof' }], [], [], { invoices: [old] })
    expect(data.invoices?.[0].dueAt).toBe('2026-10-02T15:00:00Z')
    expect(statementPdfInvoices(data, 'Red Clay', NOW)[0].due).toBe('Oct 2, 2026\n60 days overdue')
  })

  it('Who owes you puts it first, 60 days overdue', () => {
    const job = (id: string, client_id: string, amount: number) => ({ id, client_id, amount, stage: 'job', name: client_id, user_id: 'u', created_at: '2026-09-01T12:00:00Z' })
    const bundle = {
      jobs: [job('c-brennan', 'cl-brennan', 17850), job('c-kessler', 'cl-kessler', 31800)],
      invoices: [old, { ...old, id: 'k-1', contact_id: 'c-kessler', client_id: 'cl-kessler', amount: 9540, issued_at: '2026-11-28T12:30:00Z', due_at: '2026-12-12' }],
      payments: [],
      changeOrders: []
    } as unknown as InvoicesBundle
    const rows = buildWhoOwes({ bundle, now: NOW })
    expect(rows.map((r) => r.clientId)).toEqual(['cl-brennan', 'cl-kessler'])
    expect(rows[0].chip).toEqual({ label: '60 days overdue', tone: 'danger' })
    expect(rows[0].daysOverdue).toBe(60)
  })
})
