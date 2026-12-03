import { describe, expect, it } from 'vitest'
import { buildMoneyView } from './moneyView.ts'
import type { InvoicesBundle } from './queries.ts'

// flows-ops-11: Money's rows say when an invoice was last reminded, so the
// owner can see who has already been chased. The mark is on the line under
// the customer's name, which the phone and the desktop both show.

// Tuesday 1 December 2026, noon.
const NOW = new Date(2026, 11, 1, 12, 0, 0)

function bundle(invoice: Record<string, unknown>): InvoicesBundle {
  const job = {
    id: 'j1', user_id: 'u1', client_id: 'cl-1', name: 'Oak Hollow Community Church', email: 'facilities@oakhollow.example.org', phone: '918-555-0124',
    address: '3300 S Memorial Dr', stage: 'job', amount: 46200, cost: null, job_title: 'Parking lot patch', job_type: null, completed_at: null,
    created_at: new Date(2026, 9, 1).toISOString(), updated_at: new Date(2026, 10, 1).toISOString(),
    fh_clients: { name: 'Oak Hollow Community Church', email: 'facilities@oakhollow.example.org', phone: '918-555-0124', address: '3300 S Memorial Dr' }
  }
  const row = {
    id: 'inv-1', contact_id: 'j1', client_id: 'cl-1', user_id: 'u1', org_id: 'org-1', title: 'Mobilization', description: null, notes: null,
    amount: 13860, status: 'sent', sequence_number: 1049, issued_at: '2026-11-12T18:00:00Z', due_at: '2026-11-27',
    created_at: '2026-11-12T18:00:00Z', updated_at: '2026-11-12T18:00:00Z', fh_clients: job.fh_clients, ...invoice
  }
  return { invoices: [row], jobs: [job], payments: [], changeOrders: [] } as unknown as InvoicesBundle
}

const overdueLine = (invoice: Record<string, unknown>) =>
  buildMoneyView({ bundle: bundle(invoice), quotes: [], now: NOW }).overdue[0].subline

describe('a reminded invoice on Money', () => {
  it('says when it was last reminded, after its name and number', () => {
    const line = overdueLine({ last_reminded_at: '2026-11-28T16:30:00Z' })
    expect(line).toMatch(/^Parking lot patch, mobilization · \S+ · reminded Nov 28$/)
  })

  it('reads as before when no reminder is recorded, or the column is not there yet', () => {
    expect(overdueLine({ last_reminded_at: null })).not.toMatch(/reminded/)
    expect(overdueLine({})).not.toMatch(/reminded/)
    expect(overdueLine({})).toMatch(/^Parking lot patch, mobilization · \S+$/)
  })
})
