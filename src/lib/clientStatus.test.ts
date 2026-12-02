import { describe, expect, it } from 'vitest'
import { clientStatus, rosterStatus, touchedRecently } from './clientStatus.ts'

const NOW = Date.parse('2026-12-02T15:00:00Z')
const DAY = 86_400_000
const ago = (days: number) => new Date(NOW - days * DAY).toISOString()

describe('clientStatus', () => {
  it('names a person who called today with an open lead a Lead, never Inactive (flows-sales-21)', () => {
    const status = clientStatus({ leads: [{ status: 'open', created_at: ago(0), updated_at: ago(0) }] }, NOW)
    expect(status.label).toBe('Lead')
  })

  it('names a sent quote waiting on the customer Quote out', () => {
    for (const quoteStatus of ['sent', 'viewed', 'changes_requested']) {
      expect(clientStatus({ quotes: [{ status: quoteStatus, job_id: null, sent_at: ago(2) }] }, NOW).label).toBe('Quote out')
    }
  })

  it('a draft quote is still the lead stage', () => {
    expect(clientStatus({ quotes: [{ status: 'draft', job_id: null, created_at: ago(1) }] }, NOW).label).toBe('Lead')
  })

  it('names a job under way Active, and an approved quote not yet a job Active', () => {
    expect(clientStatus({ jobs: [{ stage: 'job', updated_at: ago(3) }] }, NOW).label).toBe('Active')
    expect(clientStatus({ quotes: [{ status: 'approved', job_id: null, updated_at: ago(3) }] }, NOW).label).toBe('Active')
  })

  it('work under way beats a quote out, and a quote out beats a lead', () => {
    expect(clientStatus({
      jobs: [{ stage: 'invoice', updated_at: ago(1) }],
      quotes: [{ status: 'sent', job_id: null, sent_at: ago(1) }],
      leads: [{ status: 'open', created_at: ago(1) }]
    }, NOW).label).toBe('Active')
    expect(clientStatus({
      quotes: [{ status: 'sent', job_id: null, sent_at: ago(1) }],
      leads: [{ status: 'open', created_at: ago(1) }]
    }, NOW).label).toBe('Quote out')
  })

  it('a job under way with nothing touched in 30 days is Cooling', () => {
    const status = clientStatus({ jobs: [{ stage: 'job', created_at: ago(90), updated_at: ago(45) }] }, NOW)
    expect(status.label).toBe('Cooling')
    expect(status.tone).toBe('warn')
  })

  it('a quote turned into a job is not a quote out', () => {
    expect(clientStatus({ quotes: [{ status: 'approved', job_id: 'job-1', updated_at: ago(2) }] }, NOW).label).toBe(null)
  })

  it('no open work but activity in the last 30 days gives no label', () => {
    expect(clientStatus({ jobs: [{ stage: 'closed', updated_at: ago(6) }] }, NOW).label).toBe(null)
    expect(clientStatus({ invoices: [{ status: 'paid', issued_at: ago(40), updated_at: ago(2) }] }, NOW).label).toBe(null)
    expect(clientStatus({ notes: [{ created_at: ago(1) }] }, NOW).label).toBe(null)
    expect(clientStatus({ lastActivityAt: ago(0) }, NOW).label).toBe(null)
  })

  it('is Inactive only when every record is older than 30 days', () => {
    const status = clientStatus({
      lastActivityAt: ago(120),
      jobs: [{ stage: 'closed', created_at: ago(200), updated_at: ago(90) }],
      leads: [{ status: 'quoted', created_at: ago(210), updated_at: ago(200) }],
      invoices: [{ status: 'paid', issued_at: ago(95), updated_at: ago(80) }]
    }, NOW)
    expect(status.label).toBe('Inactive')
    expect(status.lastTouch).toBe(NOW - 80 * DAY)
  })

  it('with no dates at all it claims nothing', () => {
    expect(clientStatus({}, NOW)).toEqual({ label: null, tone: 'neutral', lastTouch: null })
    expect(clientStatus({ lastActivityAt: 'not a date', jobs: [{ stage: 'closed' }] }, NOW).label).toBe(null)
  })

  it('ignores a date in the future, so a mistyped date cannot make a customer look recent', () => {
    const status = clientStatus({ lastActivityAt: new Date(NOW + 5 * DAY).toISOString(), jobs: [{ stage: 'closed', updated_at: ago(60) }] }, NOW)
    expect(status.lastTouch).toBe(NOW - 60 * DAY)
    expect(status.label).toBe('Inactive')
  })

  it('a person who called or texted today is never Inactive, even with only old work (flows-sales-21)', () => {
    const status = clientStatus({ jobs: [{ stage: 'closed', created_at: ago(200), updated_at: ago(90) }], messages: [{ created_at: ago(0) }] }, NOW)
    expect(status.label).toBe(null)
    expect(status.lastTouch).toBe(NOW)
  })

  it('claims Inactive only when every read of the customer came back', () => {
    // A failed read of the messages could hide this morning's call.
    expect(clientStatus({ jobs: [{ stage: 'closed', updated_at: ago(90) }], partial: true }, NOW).label).toBe(null)
    expect(clientStatus({ jobs: [{ stage: 'job', updated_at: ago(3) }], partial: true }, NOW).label).toBe('Active')
  })

  it('a closed or lost lead is not an open lead', () => {
    expect(clientStatus({ leads: [{ status: 'lost', updated_at: ago(2) }] }, NOW).label).toBe(null)
  })
})

describe('rosterStatus, the Customers list', () => {
  const touches = (over: Partial<{ messages: Record<string, string>; invoices: Record<string, string>; notes: Record<string, string>; complete: boolean }> = {}) =>
    ({ messages: {}, invoices: {}, notes: {}, complete: true, ...over })
  // Rosa's one job closed three months ago; she rang two hours ago.
  const rosa = { id: 'cl-rosa', last_activity_at: ago(90) }
  const rosaJob = { id: 'c-rosa', client_id: 'cl-rosa', stage: 'closed', created_at: ago(120), updated_at: ago(90) }

  it('reads a person who called today the way their page does: no word, and the call as the last touch', () => {
    const status = rosterStatus({
      clients: [rosa], jobs: [rosaJob], leads: [], quotes: [], payments: [],
      recent: touches({ messages: { 'cl-rosa': new Date(NOW - 2 * 3_600_000).toISOString() } })
    }, NOW).get('cl-rosa')!
    expect(status.label).toBeNull()
    expect(status.lastTouch).toBe(NOW - 2 * 3_600_000)
    // The same records on the customer page give the same answer.
    expect(clientStatus({ lastActivityAt: rosa.last_activity_at, jobs: [rosaJob], messages: [{ created_at: new Date(NOW - 2 * 3_600_000).toISOString() }] }, NOW)).toEqual(status)
  })

  it('calls a person Inactive only when every read came back and nothing happened in 30 days', () => {
    const input = { clients: [rosa], jobs: [rosaJob], leads: [], quotes: [], payments: [] }
    expect(rosterStatus({ ...input, recent: touches() }, NOW).get('cl-rosa')!.label).toBe('Inactive')
    expect(rosterStatus({ ...input, recent: touches({ complete: false }) }, NOW).get('cl-rosa')!.label).toBeNull()
    expect(rosterStatus({ ...input, recent: null }, NOW).get('cl-rosa')!.label).toBeNull()
  })

  it('counts a recent invoice, note or payment on their work as activity', () => {
    const input = { clients: [rosa], jobs: [rosaJob], leads: [], quotes: [] }
    expect(rosterStatus({ ...input, payments: [], recent: touches({ invoices: { 'cl-rosa': ago(3) } }) }, NOW).get('cl-rosa')!.label).toBeNull()
    expect(rosterStatus({ ...input, payments: [], recent: touches({ notes: { 'cl-rosa': ago(4) } }) }, NOW).get('cl-rosa')!.lastTouch).toBe(NOW - 4 * DAY)
    // A payment counts through the job it was paid on, and no one else's.
    const paid = rosterStatus({ ...input, clients: [rosa, { id: 'cl-other', last_activity_at: ago(90) }], payments: [{ contact_id: 'c-rosa', created_at: ago(1), paid_on: ago(1).slice(0, 10) }], recent: touches() }, NOW)
    expect(paid.get('cl-rosa')!.label).toBeNull()
    expect(paid.get('cl-other')!.label).toBe('Inactive')
  })

  it('keeps each customer to their own work: a lead, a quote out and a job under way', () => {
    const statuses = rosterStatus({
      clients: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }],
      jobs: [{ id: 'j-a', client_id: 'a', stage: 'job', updated_at: ago(2) }, { id: 'j-d', client_id: 'd', stage: 'job', updated_at: ago(45) }],
      leads: [{ client_id: 'c', status: 'open', created_at: ago(1) }],
      quotes: [{ client_id: 'b', status: 'sent', job_id: null, sent_at: ago(5) }],
      payments: [],
      recent: touches()
    }, NOW)
    expect([...statuses.values()].map((s) => s.label)).toEqual(['Active', 'Quote out', 'Lead', 'Cooling'])
  })

  it('tells whether a last touch is within the last 30 days', () => {
    expect(touchedRecently(NOW - 2 * DAY, NOW)).toBe(true)
    expect(touchedRecently(NOW - 31 * DAY, NOW)).toBe(false)
    expect(touchedRecently(null, NOW)).toBe(false)
  })
})
