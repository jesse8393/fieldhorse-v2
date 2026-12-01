import { describe, it, expect, beforeAll, afterAll } from 'vitest'

// flows-ops-23: a statement lists each invoice it covers, with its number,
// dates, amount, what was paid on it and its balance, and says how late
// it is. The rows add up to Total due.

const originalTz = process.env.TZ
process.env.TZ = 'America/Chicago'
beforeAll(() => { process.env.TZ = 'America/Chicago' })
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ
  else process.env.TZ = originalTz
})

import { daysPastDue, gatherStatement, statementPdfInvoices } from './statement.ts'
import { generateStatement } from './pdf.js'

describe('gatherStatement invoice lines', () => {
  const jobs = [
    { id: 'c-oak', job_title: 'Parking lot patch and curb repair', stage: 'job', amount: 46200 },
    { id: 'c-shed', job_title: 'Shed pad', stage: 'job', amount: 4000 }
  ]
  const invoices = [
    { id: 'i-oak-1', contact_id: 'c-oak', title: 'Mobilization and materials', amount: 13860, status: 'sent', sequence_number: 1049, issued_at: '2026-11-12T12:30:00Z', due_at: '2026-11-27', created_at: '2026-11-12T12:30:00Z' },
    { id: 'i-shed-1', contact_id: 'c-shed', title: 'Shed pad', amount: 4000, status: 'overdue', sequence_number: 1050, issued_at: '2026-11-20T12:30:00Z', due_at: '2026-11-30', created_at: '2026-11-20T12:30:00Z' },
    { id: 'i-shed-0', contact_id: 'c-shed', title: 'Old draft', amount: 900, status: 'draft', sequence_number: 1051, issued_at: null, due_at: null, created_at: '2026-11-21T12:30:00Z' },
    { id: 'd-1', contact_id: null, title: 'Gravel delivery', amount: 1200, status: 'sent', sequence_number: 1055, issued_at: '2026-11-25T12:30:00Z', due_at: '2026-12-09', created_at: '2026-11-25T12:30:00Z' }
  ]
  const payments = [
    { contact_id: 'c-shed', invoice_id: 'i-shed-1', amount: 1500 },
    { contact_id: null, invoice_id: 'd-1', amount: 200 }
  ]
  const s = gatherStatement(jobs, payments, [], { invoices })

  it('lists one row per sent invoice that is still owed, oldest due first, and no draft', () => {
    expect(s.invoices?.map((l) => [l.invoiceId, l.property, l.title, l.sequenceNumber, l.dueAt, l.amount, l.paid, l.balance])).toEqual([
      ['i-oak-1', 'Parking lot patch and curb repair', 'Mobilization and materials', 1049, '2026-11-27', 13860, 0, 13860],
      ['i-shed-1', 'Shed pad', 'Shed pad', 1050, '2026-11-30', 4000, 1500, 2500],
      ['d-1', 'Gravel delivery', 'Gravel delivery', 1055, '2026-12-09', 1200, 200, 1000]
    ])
  })

  it('carries the sent date and the job each one bills', () => {
    expect(s.invoices?.[0]).toMatchObject({ issuedAt: '2026-11-12T12:30:00Z', contactId: 'c-oak' })
    expect(s.invoices?.[2]).toMatchObject({ contactId: null })
  })

  it('adds up to Total due, to the cent', () => {
    const sum = (s.invoices ?? []).reduce((total, l) => total + Math.round(l.balance * 100), 0) / 100
    expect(sum).toBe(s.totalDue)
    expect(s.totalDue).toBe(17360)
  })
})

describe('daysPastDue', () => {
  const now = new Date(2026, 11, 1, 6, 30)
  it('counts whole local days after the due day', () => {
    expect(daysPastDue('2026-11-27', now)).toBe(4)
    expect(daysPastDue('2026-11-30', now)).toBe(1)
  })
  it('is 0 on the due day and before it, and with no due date', () => {
    expect(daysPastDue('2026-12-01', now)).toBe(0)
    expect(daysPastDue('2026-12-09', now)).toBe(0)
    expect(daysPastDue(null, now)).toBe(0)
  })
})

describe('the statement PDF', () => {
  const now = new Date(2026, 11, 1, 6, 30)
  const s = gatherStatement(
    [{ id: 'c-oak', job_title: 'Parking lot patch and curb repair', stage: 'job', amount: 46200 }],
    [],
    [],
    { invoices: [{ id: 'i-oak-1', contact_id: 'c-oak', title: 'Mobilization and materials', amount: 13860, status: 'sent', sequence_number: 1049, issued_at: '2026-11-12T12:30:00Z', due_at: '2026-11-27', created_at: '2026-11-12T12:30:00Z' }] }
  )

  it('prints the same invoices the screen lists, with the number, due date and how late', () => {
    const rows = statementPdfInvoices(s, 'Red Clay Concrete and Roofing', now)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ title: 'Mobilization and materials', due: 'Nov 27, 2026\n4 days overdue', amount: 13860, paid: 0, balance: 13860 })
    expect(rows[0].number).toMatch(/^RCC-[A-Z0-9]+-1049$/)
  })

  it('draws one row per invoice and the same Total due', async () => {
    const rows = statementPdfInvoices(s, 'Red Clay Concrete and Roofing', now)
    const pdf: any = await generateStatement({ company: { name: 'Red Clay Concrete and Roofing' }, client: { name: 'Oak Hollow Community Church' }, lines: s.lines, invoices: rows } as any)
    const text = [...String(pdf.doc.output()).matchAll(/\(((?:\\.|[^\\()])*)\)\s*Tj/g)].map((m: any) => m[1])
    expect(text).toContain(rows[0].number)
    expect(text).toContain('Mobilization and materials')
    expect(text).toContain('4 days overdue')
    expect(text).toContain('1 invoice')
    expect(pdf.totalDue).toBe(s.totalDue)
  })
})
