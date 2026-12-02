import { describe, expect, it } from 'vitest'
import { quoteListView, quoteWaitLine } from './quoteListView.ts'
import type { QuoteWithClient } from '../screens/quotes/quoteShape.ts'

const now = Date.parse('2026-11-02T14:00:00Z')
const DAY = 24 * 60 * 60 * 1000
const quote = (id: string, status: string, extra = {}): QuoteWithClient => ({ id, status, title: id, scope_text: '', fh_clients: { id: 'customer', name: 'Morgan Davis' }, ...extra } as QuoteWithClient)

describe('quote workspace inventory', () => {
  // An approved quote with no job yet needs the owner too (flows-sales-13);
  // its passed expiry still never makes it Expired.
  it('separates replies from work needing attention without misclassifying approved expiry', () => {
    const rows = [quote('draft', 'draft'), quote('sent', 'sent'), quote('viewed', 'viewed'), quote('expired', 'sent', { expires_at: '2026-11-01' }), quote('revision', 'changes_requested'), quote('approved', 'approved', { expires_at: '2026-11-01' }), quote('rejected', 'rejected')]
    expect(quoteListView(rows, '', 'all', now).counts).toEqual({ all: 7, draft: 1, waiting: 2, attention: 3, approved: 1 })
    expect(quoteListView(rows, '', 'attention', now).visible.map(q => q.id)).toEqual(['revision', 'approved', 'expired'])
    expect(quoteListView(rows, '', 'approved', now).visible.map(q => q.id)).toEqual(['approved'])
    expect(quoteWaitLine(rows[5], now)).toEqual({ text: 'Approved, no job yet', soon: false })
  })
  it('leaves an approved quote that is a job out of attention', () => {
    const row = quote('done', 'approved', { job_id: 'c-job1' })
    expect(quoteListView([row], '', 'attention', now).visible).toHaveLength(0)
    expect(quoteListView([row], '', 'approved', now).visible).toHaveLength(1)
    expect(quoteWaitLine(row, now)).toBeNull()
  })
  it('searches customer, scope and title together while keeping inventory totals', () => {
    const rows = [quote('Patio', 'draft', { scope_text: 'Cedar framing' }), quote('Roof', 'sent')]
    expect(quoteListView(rows, ' CEDAR ', 'draft', now).visible.map(q => q.id)).toEqual(['Patio'])
    expect(quoteListView(rows, 'morgan', 'all', now).visible).toHaveLength(2)
    expect(quoteListView(rows, 'roof', 'draft', now).visible).toHaveLength(0)
    expect(quoteListView(rows, 'roof', 'draft', now).counts.all).toBe(2)
  })
  it('moves a quote into attention when its expiry passes', () => {
    const row = quote('due', 'sent', { expires_at: new Date(now + 60_000).toISOString() })
    expect(quoteListView([row], '', 'waiting', now).visible).toHaveLength(1)
    expect(quoteListView([row], '', 'attention', now + 61_000).visible).toHaveLength(1)
  })
  // What runs out within three days is pulled up with what needs the owner;
  // the rest of the waiting group reads longest wait first (flows-sales-13).
  it('puts what runs out within three days first, then the longest wait (flows-sales-13)', () => {
    const at = (days: number) => new Date(now + days * DAY).toISOString()
    const rows = [
      quote('yesterday', 'sent', { sent_at: at(-1), updated_at: at(-1) }),
      quote('nine', 'sent', { sent_at: at(-9), updated_at: at(-9) }),
      quote('twenty', 'viewed', { sent_at: at(-20), updated_at: at(-18) }),
      quote('tomorrow', 'sent', { sent_at: at(-6), expires_at: at(1), updated_at: at(-6) }),
      quote('later', 'sent', { sent_at: at(-2), expires_at: at(30), updated_at: at(-2) }),
      quote('old draft', 'draft', { updated_at: at(-2) }),
      quote('new draft', 'draft', { updated_at: at(-0.1) }),
      quote('approved', 'approved', { sent_at: at(-4), updated_at: at(-0.1) })
    ]
    expect(quoteListView(rows, '', 'waiting', now).visible.map(q => q.id)).toEqual(['tomorrow', 'twenty', 'nine', 'later', 'yesterday'])
    expect(quoteListView(rows, '', 'all', now).visible.map(q => q.id)).toEqual(['tomorrow', 'approved', 'twenty', 'nine', 'later', 'yesterday', 'new draft', 'old draft'])
    const counts = quoteListView(rows, '', 'all', now).counts
    expect(counts.waiting).toBe(5)
    expect(counts.attention).toBe(2)
  })
  // A real book piles up quotes nobody answered. Ones that expired months
  // ago must not push what can still be won off the first screen.
  it('never leads with quotes that expired long ago', () => {
    const at = (days: number) => new Date(now + days * DAY).toISOString()
    const rows = [
      quote('eight months', 'sent', { sent_at: at(-270), expires_at: at(-240), updated_at: at(-270) }),
      quote('five months', 'sent', { sent_at: at(-180), expires_at: at(-150), updated_at: at(-180) }),
      quote('three months', 'sent', { sent_at: at(-120), expires_at: at(-90), updated_at: at(-120) }),
      quote('last week', 'sent', { sent_at: at(-40), expires_at: at(-6), updated_at: at(-40) }),
      quote('two days ago', 'sent', { sent_at: at(-32), expires_at: at(-2), updated_at: at(-32) }),
      quote('tomorrow', 'sent', { sent_at: at(-6), expires_at: at(1), updated_at: at(-6) }),
      quote('approved', 'approved', { sent_at: at(-4), updated_at: at(-0.1) }),
      quote('revision', 'changes_requested', { change_requested_at: at(-1), updated_at: at(-1) }),
      quote('waiting', 'sent', { sent_at: at(-9), updated_at: at(-9) }),
      quote('draft', 'draft', { updated_at: at(-1) })
    ]
    const order = quoteListView(rows, '', 'all', now).visible.map(q => q.id)
    // What can still be won leads, then what lapsed lately, newest first.
    expect(order.slice(0, 5)).toEqual(['revision', 'tomorrow', 'approved', 'two days ago', 'last week'])
    for (const old of ['three months', 'five months', 'eight months']) {
      expect(order.indexOf(old)).toBeGreaterThan(order.indexOf('waiting'))
      expect(order.indexOf(old)).toBeGreaterThan(order.indexOf('draft'))
    }
    expect(order.indexOf('three months')).toBeLessThan(order.indexOf('five months'))
    expect(order.indexOf('five months')).toBeLessThan(order.indexOf('eight months'))
    // Long dead is not something to do today: no danger tone, not counted.
    expect(quoteListView(rows, '', 'all', now).counts.attention).toBe(5)
    expect(quoteWaitLine(rows[0], now)?.soon).toBe(false)
    expect(quoteWaitLine(rows[4], now)?.soon).toBe(true)
  })

  it('says how long a quote has waited and when it runs out', () => {
    const at = (days: number) => new Date(now + days * DAY).toISOString()
    expect(quoteWaitLine(quote('a', 'sent', { sent_at: at(-9) }), now)).toEqual({ text: 'Sent 9 days ago', soon: false })
    expect(quoteWaitLine(quote('b', 'sent', { sent_at: at(-1) }), now)).toEqual({ text: 'Sent yesterday', soon: false })
    expect(quoteWaitLine(quote('c', 'sent', { sent_at: now }), now)).toEqual({ text: 'Sent today', soon: false })
    expect(quoteWaitLine(quote('d', 'viewed', { sent_at: at(-6), expires_at: at(1) }), now)).toEqual({ text: 'Sent 6 days ago · Expires tomorrow', soon: true })
    expect(quoteWaitLine(quote('e', 'sent', { sent_at: at(-6), expires_at: at(3) }), now)).toEqual({ text: 'Sent 6 days ago · Expires in 3 days', soon: true })
    expect(quoteWaitLine(quote('f', 'sent', { sent_at: at(-6), expires_at: '2026-11-30T15:00:00Z' }), now)).toEqual({ text: 'Sent 6 days ago · Expires Nov 30', soon: false })
    expect(quoteWaitLine(quote('g', 'sent', { sent_at: at(-30), expires_at: '2026-10-28T15:00:00Z' }), now)).toEqual({ text: 'Sent 30 days ago · Expired Oct 28', soon: true })
    expect(quoteWaitLine(quote('h', 'changes_requested', { change_requested_at: at(-2) }), now)).toEqual({ text: 'Changes asked for 2 days ago', soon: false })
    expect(quoteWaitLine(quote('i', 'draft'), now)).toBeNull()
  })
})
