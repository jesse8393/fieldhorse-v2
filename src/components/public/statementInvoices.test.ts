import { describe, expect, it } from 'vitest'
import { isPastDue, statementInvoices } from './statementInvoices.ts'

const today = new Date(2026, 11, 2, 10)
const invoices = [
  { id: 'inv-1', contact_id: 'job-1', sequence_number: 1, title: 'Deposit', amount: 10229, amount_due: 10229, status: 'sent', due_at: '2026-12-10' },
  { id: 'inv-3', contact_id: 'job-1', sequence_number: 2, title: 'Framing draw', amount: 5000, amount_due: 5000, status: 'viewed', due_at: null },
  { id: 'inv-0', contact_id: 'job-1', sequence_number: 0, title: 'Paid one', amount: 500, status: 'paid', due_at: '2026-10-01' },
  { id: 'inv-2', contact_id: 'job-2', sequence_number: 1, title: 'Fence repair', amount: 1850.5, amount_due: 1850.5, status: 'overdue', due_at: '2026-11-10' },
  { id: 'inv-d', contact_id: null, client_id: 'cl-1', sequence_number: 4, title: 'Sealing', amount: 500.25, amount_due: 0, status: 'sent', due_at: '2026-12-20' }
]
const base = { invoices, companyName: 'Oak and Stone Builders', clientId: 'cl-1', today }

describe('statementInvoices', () => {
  it('lists a job\'s open invoices with their number, what each is for and when it is due', () => {
    const rows = statementInvoices({ ...base, lineId: 'job-1', lineName: 'Deck rebuild' })
    expect(rows.map((r) => [r.label, r.due, r.pastDue, r.owed])).toEqual([
      ['OSB-JOB1-01, Deposit', 'due December 10, 2026', false, 10229],
      ['OSB-JOB1-02, Framing draw', '', false, 5000]
    ])
  })

  it('marks one past its due date, and leaves out a title the job\'s name already says', () => {
    const rows = statementInvoices({ ...base, lineId: 'job-2', lineName: 'Fence repair' })
    expect(rows).toEqual([{ id: 'inv-2', label: 'OSB-JOB2-01', due: 'past due since November 10, 2026', pastDue: true, owed: 1850.5 }])
  })

  // flows-ops-3: an old or imported sent invoice with no due date is due
  // the day it was sent, as the app's own statement says.
  it('dates a sent invoice with no due date from the day it was sent', () => {
    const old = { id: 'inv-old', contact_id: 'job-3', sequence_number: 1, title: 'Tear off progress bill', amount: 4000, amount_due: 4000, status: 'sent', due_at: null, issued_at: '2026-10-02T15:00:00Z' }
    const rows = statementInvoices({ ...base, invoices: [old], lineId: 'job-3', lineName: 'Storm damage reroof', timeZone: 'America/Chicago' })
    expect(rows.map((r) => [r.due, r.pastDue])).toEqual([['past due since October 2, 2026', true]])
  })

  it('leaves out an invoice that owes nothing', () => {
    expect(statementInvoices({ ...base, lineId: 'inv-d', lineName: 'Sealing' })).toEqual([])
  })
})

describe('isPastDue', () => {
  it('counts from the day after the due day', () => {
    expect(isPastDue({ status: 'sent', due_at: '2026-12-02' }, today)).toBe(false)
    expect(isPastDue({ status: 'sent', due_at: '2026-12-01' }, today)).toBe(true)
    expect(isPastDue({ status: 'overdue', due_at: null }, today)).toBe(true)
    expect(isPastDue({ status: 'sent', due_at: null }, today)).toBe(false)
    // Sent with no due date: due the day it was sent (flows-ops-3).
    expect(isPastDue({ status: 'sent', due_at: null, issued_at: '2026-10-02T15:00:00Z' }, today)).toBe(true)
    expect(isPastDue({ status: 'sent', due_at: null, issued_at: '2026-12-02T15:00:00Z' }, today)).toBe(false)
  })
})
