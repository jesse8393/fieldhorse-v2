import { describe, expect, it } from 'vitest'
import { clientStatus } from './clientStatus.ts'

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
