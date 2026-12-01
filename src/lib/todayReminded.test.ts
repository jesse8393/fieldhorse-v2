import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildHomeDashboardBundle, type HomeDashboardSource } from './homeDashboard.ts'
import { answerCopy } from './todayView.ts'

// flows-ops-11: after a reminder, Today's past due row still shows the
// debt, and now says the customer was reminded and when, so the owner can
// tell who has already been chased.

const originalTz = process.env.TZ
process.env.TZ = 'America/Chicago'
beforeAll(() => { process.env.TZ = 'America/Chicago' })
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ
  else process.env.TZ = originalTz
})

// Tuesday 1 December 2026, noon in Central time.
const NOW = new Date('2026-12-01T18:00:00Z')

function overdueAction(invoice: Record<string, unknown>) {
  const source = {
    now: NOW,
    contacts: [{
      id: 'job-1', name: 'Oak Hollow Community Church', amount: 46200, stage: 'job',
      created_at: '2026-09-01T12:00:00.000Z', updated_at: '2026-09-01T12:00:00.000Z',
      completed_at: null, follow_up_on: null, proposal_status: null
    }],
    overdueSchedules: [], payments: [], todaySchedules: [], tomorrowSchedules: [], photoUrlByJob: {},
    leads: [], quotes: [], sentChangeOrders: [], approvedChangeOrders: [],
    openInvoices: [{ id: 'inv-1', contact_id: 'job-1', title: 'Mobilization', amount: 13860, due_at: '2026-11-27', issued_at: '2026-11-12T18:00:00Z', status: 'sent', ...invoice }]
  } as unknown as HomeDashboardSource
  return buildHomeDashboardBundle(source).nextActions.find((row) => row.kind === 'inv-overdue')!
}

describe("Today's past due row after a reminder", () => {
  it('keeps the debt on the list and says when the customer was reminded', () => {
    const copy = answerCopy(overdueAction({ last_reminded_at: '2026-11-28T16:30:00Z' }), NOW)
    expect(copy.title).toBe('Oak Hollow Community Church invoice is 4 days overdue')
    expect(copy.subline).toBe('$13,860.00, due Nov 27, reminded Nov 28')
    expect(copy.actionLabel).toBe('Remind again')
  })

  it('says today on the day the reminder went', () => {
    const copy = answerCopy(overdueAction({ last_reminded_at: '2026-12-01T15:00:00Z' }), NOW)
    expect(copy.subline).toBe('$13,860.00, due Nov 27, reminded today')
    expect(copy.actionLabel).toBe('Remind again')
  })

  it('reads as before when no reminder is recorded, or the column is not there yet', () => {
    for (const invoice of [{ last_reminded_at: null }, {}]) {
      const copy = answerCopy(overdueAction(invoice), NOW)
      expect(copy.subline).toBe('$13,860.00, due Nov 27')
      expect(copy.actionLabel).toBe('Remind')
    }
  })
})
