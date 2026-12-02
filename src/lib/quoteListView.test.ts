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
    expect(quoteListView(rows, '', 'attention', now).visible.map(q => q.id)).toEqual(['revision', 'expired', 'approved'])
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
  it('orders the waiting quotes by the soonest expiry, then the longest wait (flows-sales-13)', () => {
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
