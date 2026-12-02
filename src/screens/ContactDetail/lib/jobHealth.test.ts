import { describe, it, expect, vi } from 'vitest'
import { computeJobHealth, showsJobHealth } from './jobHealth.ts'

const past = (mins: number) => new Date(Date.now() - mins * 60_000).toISOString()
const future = (mins: number) => new Date(Date.now() + mins * 60_000).toISOString()

describe('computeJobHealth', () => {
  it('returns unknown with no contact', () => {
    const h = computeJobHealth({})
    expect(h.tier).toBe('unknown')
    expect(h.score).toBe(0)
  })

  it('scores 100 / good when fully done, paid, and on schedule', () => {
    const h = computeJobHealth({
      contact: { amount: 1000, milestones: [{ done: true }, { done: true }] },
      payments: [{ amount: 1000 }],
      scheduleItems: [{ end_at: future(60) }]
    })
    expect(h.score).toBe(100)
    expect(h.tier).toBe('good')
  })

  it('weights milestones 50 / payments 30 / schedule 20', () => {
    // half milestones (25) + no pay (0) + on-track (20) = 45 → behind
    const h = computeJobHealth({
      contact: { amount: 1000, milestones: [{ done: true }, { done: false }] },
      payments: [],
      scheduleItems: []
    })
    expect(h.score).toBe(45)
    expect(h.tier).toBe('behind')
  })

  it('zeroes the schedule component when something is overdue', () => {
    const onTrack = computeJobHealth({
      contact: { amount: 1000, milestones: [{ done: true }] },
      payments: [{ amount: 1000 }],
      scheduleItems: [{ end_at: future(60) }]
    })
    const overdue = computeJobHealth({
      contact: { amount: 1000, milestones: [{ done: true }] },
      payments: [{ amount: 1000 }],
      // Two days ago: a visit earlier today alone does not make a job late.
      scheduleItems: [{ end_at: past(60 * 48) }]
    })
    expect(onTrack.score - overdue.score).toBe(20)
    expect(overdue.breakdown?.schedule).toBe('overdue')
  })

  it('flags overpayment without inflating the score', () => {
    const h = computeJobHealth({
      contact: { amount: 1000, milestones: [] },
      payments: [{ amount: 5000 }],
      scheduleItems: []
    })
    expect(h.label).toBe('Overpaid')
    expect(h.tier).toBe('risk')
    expect(h.breakdown?.payments?.pct).toBe(100)
    expect(h.breakdown?.payments?.credit).toBe(4000)
    expect(h.score).toBe(50)
  })

  it('reports a breakdown with milestone/payment percentages', () => {
    const h = computeJobHealth({
      contact: { amount: 2000, milestones: [{ done: true }, { done: false }, { done: false }, { done: false }] },
      payments: [{ amount: 500 }],
      scheduleItems: []
    })
    expect(h.breakdown?.milestones).toMatchObject({ done: 1, total: 4, pct: 25 })
    expect(h.breakdown?.payments).toMatchObject({ paid: 500, amount: 2000, pct: 25 })
  })

  // M-15: the contract includes approved change orders.
  it('does not call a job Overpaid while change order money is owed', () => {
    const h = computeJobHealth({
      contact: { amount: 10000, stage: 'job', milestones: [] },
      payments: [{ amount: 12000 }],
      changeOrders: [{ amount: 5000, status: 'approved' }, { amount: 900, status: 'sent' }],
      scheduleItems: []
    })
    expect(h.label).not.toBe('Overpaid')
    expect(h.breakdown?.payments).toMatchObject({ paid: 12000, amount: 15000, pct: 80 })
  })

  it('still calls a job paid past its whole contract Overpaid, to the cent', () => {
    const h = computeJobHealth({
      contact: { amount: 10000, stage: 'job', milestones: [] },
      payments: [{ amount: 15000.01 }],
      changeOrders: [{ amount: 5000, status: 'approved' }]
    })
    expect(h.label).toBe('Overpaid')
    expect(h.breakdown?.payments).toMatchObject({ credit: 0.01 })
  })

  // OPS-09: a visit that happened this morning, with another booked, is
  // not behind schedule.
  it('is not behind with a visit this morning and one booked tomorrow', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 16, 15, 0, 0))
    try {
      const at = (d: number, h: number) => new Date(2026, 10, d, h, 0, 0).toISOString()
      const base = { contact: { amount: 1000, stage: 'job', milestones: [] }, payments: [] }
      expect(computeJobHealth({ ...base, scheduleItems: [{ start_at: at(16, 8), end_at: at(16, 10) }, { start_at: at(17, 8), end_at: at(17, 10) }] }).breakdown?.schedule).toBe('on-track')
      expect(computeJobHealth({ ...base, scheduleItems: [{ start_at: at(16, 8), end_at: at(16, 10) }] }).breakdown?.schedule).toBe('on-track')
      expect(computeJobHealth({ ...base, scheduleItems: [{ start_at: at(13, 8), end_at: at(13, 10) }] }).breakdown?.schedule).toBe('overdue')
      expect(computeJobHealth({ ...base, scheduleItems: [{ start_at: at(13, 8), end_at: at(13, 10) }, { start_at: at(18, 8), end_at: at(18, 10) }] }).breakdown?.schedule).toBe('on-track')
    } finally {
      vi.useRealTimers()
    }
  })
})

// Owner call 10 (2026-12-02, finding flows-ops-21): half the score is
// milestones, so a job in progress with none added read Behind in red even
// when it was on schedule and its deposit was paid. Until a job has
// milestones the page shows no score at all.
describe('showsJobHealth', () => {
  it('hides the score for a job in progress with no milestones', () => {
    const h = computeJobHealth({
      contact: { stage: 'job', amount: 18450, milestones: [] },
      payments: [{ amount: 5535 }],
      scheduleItems: [{ start_at: future(60), end_at: future(240) }]
    })
    expect(showsJobHealth(h)).toBe(false)
  })

  it('shows it once the job has a milestone', () => {
    const h = computeJobHealth({
      contact: { stage: 'job', amount: 18450, milestones: [{ done: false }] },
      payments: [{ amount: 5535 }],
      scheduleItems: []
    })
    expect(showsJobHealth(h)).toBe(true)
  })

  it('keeps the word for a closed, lost or overpaid job', () => {
    expect(showsJobHealth(computeJobHealth({ contact: { stage: 'closed', amount: 1000, milestones: [] } }))).toBe(true)
    expect(showsJobHealth(computeJobHealth({ contact: { stage: 'lost', amount: 1000, milestones: [] } }))).toBe(true)
    expect(showsJobHealth(computeJobHealth({
      contact: { stage: 'job', amount: 1000, milestones: [] },
      payments: [{ amount: 1500 }]
    }))).toBe(true)
  })

  it('shows nothing without a job', () => {
    expect(showsJobHealth(computeJobHealth({}))).toBe(false)
  })
})
