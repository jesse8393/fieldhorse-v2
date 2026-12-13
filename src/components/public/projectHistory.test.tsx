import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { PublicDocPayload } from '../../lib/portalView.ts'
import { comparisonPair, projectHistory } from './projectHistory.ts'
import ProjectRecord from './ProjectRecord.tsx'

const quote: PublicDocPayload = {
  kind: 'proposal',
  contact: {
    proposal_status: 'approved',
    quote_sent_at: '2026-11-03',
    approved_at: '2026-11-04T05:30:00Z'
  },
  company: { timezone: 'America/Chicago', warranty_default: 'One year on workmanship.' },
  payments: [{ paid_on: '2026-11-04', amount: '1500.50', kind: 'deposit' }],
  invoices: [
    { status: 'sent', contact_id: 'job', issued_at: '2026-11-03', amount: 3000, sequence_number: 2, title: 'Foundation' },
    { status: 'draft', contact_id: 'job', issued_at: '2026-11-05', amount: 99, title: 'Private draft' }
  ],
  changeOrders: [
    { status: 'approved', approved_at: '2026-11-06', amount: '250.00', title: 'Extended porch' },
    { status: 'void', approved_at: '2026-11-07', amount: 888, title: 'Voided change' }
  ]
}

describe('customer project records', () => {
  it('orders actual milestones by company day, preserving payment dates and hiding draft and void records', () => {
    const { events } = projectHistory(quote)!
    expect(events.map(e => [e.day, e.title, e.amount])).toEqual([
      ['2026-11-06', 'Change order approved', 250],
      ['2026-11-04', 'Deposit payment', 1500.5],
      ['2026-11-03', 'Invoice #2 issued', 3000],
      ['2026-11-03', 'Quote accepted', undefined],
      ['2026-11-03', 'Quote sent', undefined]
    ])
    const markup = renderToStaticMarkup(<ProjectRecord payload={quote} />)
    expect(markup).toContain('$1,500.50')
    expect(markup).toContain('Extended porch')
    expect(markup).toContain('One year on workmanship.')
    expect(markup).not.toMatch(/Private draft|Voided change/)
  })

  it('never invents dates or payment events, including on empty legacy records', () => {
    expect(projectHistory({
      kind: 'proposal', status: 'approved',
      contact: { created_at: '2026-10-14', approved_at: '2026-02-30' },
      payments: [{ paid_on: '2026-10-15', amount: 'invalid' }, { amount: 60 }],
      photos: [{ url: ' ' }]
    })).toBeNull()
  })

  it('shows job invoices without promising quote warranty coverage', () => {
    const data = { ...quote, kind: 'invoice' }
    expect(projectHistory(data)?.events).toHaveLength(5)
    expect(projectHistory(data)?.warranty).toBeNull()
    expect(projectHistory({ ...data, invoices: [{ status: 'sent', contact_id: null }] })).toBeNull()
  })

  it('keeps unapproved quotes, change order and statement links out of project records', () => {
    expect(projectHistory({ ...quote, status: 'sent' })).toBeNull()
    expect(projectHistory({ ...quote, kind: 'statement' })).toBeNull()
    expect(projectHistory({ ...quote, kind: 'change_order' })).toBeNull()
  })

  it('requires unambiguous before and after tags and keeps every other photo reachable', () => {
    const images = [{ url: 'a', section_tag: 'After' }, { url: 'b', caption: 'Patio' }, { url: 'c', section_tag: ' before ' }]
    expect(comparisonPair(images)).toEqual([2, 0])
    expect(comparisonPair([...images, { url: 'd', section_tag: 'before' }])).toBeNull()
    expect(comparisonPair([{ url: 'a' }, { url: 'b' }])).toBeNull()
    expect(comparisonPair([{ url: 'a', section_tag: 'After' }, { url: 'a', section_tag: 'Before' }])).toBeNull()
    const markup = renderToStaticMarkup(<ProjectRecord payload={{ ...quote, photos: images }} />)
    expect(markup).toContain('Compare before and after')
    expect(markup.indexOf('src="c"')).toBeLessThan(markup.indexOf('src="a"'))
    expect(markup).toContain('View photo 3, Patio')
  })
})
