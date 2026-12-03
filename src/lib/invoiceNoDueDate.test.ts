import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { classifyInvoice } from './moneyView.ts'
import { buildHomeDashboardBundle, type HomeDashboardSource } from './homeDashboard.ts'

// flows-ops-3: an invoice sent with no due date was never overdue, so it
// was missing from Money's Overdue list and from Today, and nobody chased
// it. A sent invoice with no due date is now due the day it was sent.

const originalTz = process.env.TZ
process.env.TZ = 'America/Chicago'
beforeAll(() => { process.env.TZ = 'America/Chicago' })
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ
  else process.env.TZ = originalTz
})

// Tuesday 1 December 2026, noon in Central time.
const NOW = new Date('2026-12-01T18:00:00Z')
const SIXTY_DAYS_AGO = '2026-10-02T18:00:00Z'

describe('a sent invoice with no due date', () => {
  it('is due the day it was sent, so sixty days on it is sixty days overdue', () => {
    const standing = classifyInvoice({ status: 'sent', due_at: null, issued_at: SIXTY_DAYS_AGO, amount: 4000 }, 4000, NOW)
    expect(standing.status).toBe('overdue')
    expect(standing.daysLate).toBe(60)
    expect(standing.dueDay?.getDate()).toBe(2)
    expect(standing.dueDay?.getMonth()).toBe(9)
  })

  it('is not overdue on the day it goes out', () => {
    const standing = classifyInvoice({ status: 'sent', due_at: null, issued_at: '2026-12-01T15:00:00Z', amount: 4000 }, 4000, NOW)
    expect(standing.status).toBe('sent')
    expect(standing.daysLate).toBe(0)
  })

  it('keeps its own due date when it has one', () => {
    const standing = classifyInvoice({ status: 'sent', due_at: '2026-12-15', issued_at: SIXTY_DAYS_AGO, amount: 4000 }, 4000, NOW)
    expect(standing.status).toBe('sent')
    expect(standing.until).toBe(14)
  })

  it('stays a draft until it is sent, whatever its dates', () => {
    const standing = classifyInvoice({ status: 'draft', due_at: null, issued_at: null, amount: 4000 }, 4000, NOW)
    expect(standing.status).toBe('draft')
    expect(standing.dueDay).toBeNull()
  })

  it('shows on Today as past due', () => {
    const source: HomeDashboardSource = {
      now: NOW,
      contacts: [{
        id: 'job-1', name: 'Oak Hollow Community Church', amount: 46200, stage: 'job',
        created_at: '2026-09-01T12:00:00.000Z', updated_at: '2026-09-01T12:00:00.000Z',
        completed_at: null, follow_up_on: null, proposal_status: null
      }],
      overdueSchedules: [], payments: [], todaySchedules: [], tomorrowSchedules: [], photoUrlByJob: {},
      leads: [], quotes: [], sentChangeOrders: [], approvedChangeOrders: [],
      openInvoices: [{ id: 'inv-old', contact_id: 'job-1', title: 'Mobilization', amount: 4000, due_at: null, issued_at: SIXTY_DAYS_AGO, status: 'sent' }]
    }
    const action = buildHomeDashboardBundle(source).nextActions.find((row) => row.kind === 'inv-overdue')
    expect(action?.invoiceId).toBe('inv-old')
    expect(action?.title).toBe('Invoice 60d past due')
  })
})
