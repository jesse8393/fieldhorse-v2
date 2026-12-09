// craft-phone-r1: one status wore different colours on different lists
// (Sent blue on Jobs and plain on Quotes and Money, Changes requested red
// on Jobs and blue on Quotes) and Inbox and Search coloured record kinds.
// Every list that draws a status chip must give a label the tone the one
// table gives it.
import { describe, expect, it, vi } from 'vitest'

vi.mock('./supabase.ts', () => ({ supabase: {} }))

import { RECORD_KINDS, STATUS_TONES, kindTone, statusTone } from './statusTone.ts'
import { quoteChip, leadChip } from './leadsView.ts'
import { statusChip } from '../screens/ContactDetail/lib/quoteStatus.ts'
import { searchStatus } from './universalSearch.ts'
import { recordChip, stageChip } from './inbox.ts'
import { buildInvoiceList } from './moneyView.ts'
import type { InvoicesBundle } from './queries.ts'

describe('statusTone', () => {
  it('gives the statuses the owner named their tones', () => {
    expect(statusTone('Sent')).toBe('info')
    expect(statusTone('Viewed')).toBe('info')
    expect(statusTone('Approved')).toBe('success')
    expect(statusTone('Paid')).toBe('success')
    expect(statusTone('Overdue')).toBe('danger')
    expect(statusTone('Expired')).toBe('danger')
    expect(statusTone('Draft')).toBe('neutral')
    expect(statusTone('Closed')).toBe('neutral')
  })

  it('reads a label that starts with a status, and a count of days overdue', () => {
    expect(statusTone('Sent yesterday')).toBe('info')
    expect(statusTone('Paid Sep 30')).toBe('success')
    expect(statusTone('6 days overdue')).toBe('danger')
    expect(statusTone('1 day overdue')).toBe('danger')
    expect(statusTone('changes_requested')).toBe('info')
    expect(statusTone('On site 7:30')).toBe('success')
  })

  it('draws every record kind plain, and a word it does not know plain', () => {
    for (const kind of RECORD_KINDS) expect(statusTone(kind), kind).toBe('neutral')
    for (const kind of ['Lead', 'Quote', 'Job', 'Invoice', 'Customer']) expect(statusTone(kind), kind).toBe(kindTone())
    expect(statusTone('Due Oct 12')).toBe('neutral')
    expect(statusTone('')).toBe('neutral')
    expect(statusTone(null)).toBe('neutral')
  })
})

describe('every list agrees with the table', () => {
  it('the Jobs screen quote rows', () => {
    for (const status of Object.keys(STATUS_TONES)) {
      const chip = quoteChip({ status: status.replace(/ /g, '_') })
      if (chip) expect(chip.tone, chip.label).toBe(statusTone(chip.label))
    }
    for (const chip of [leadChip({ status: 'lost' }, undefined), leadChip({ status: 'quoted' }, undefined), leadChip({ status: 'open' }, new Date())]) {
      expect(chip!.tone, chip!.label).toBe(statusTone(chip!.label))
    }
  })

  it('the Quotes list and the quote page', () => {
    for (const label of ['Draft', 'Sent', 'Viewed', 'Changes requested', 'Approved', 'Rejected', 'Expired']) {
      expect(statusChip({ label }).tone, label).toBe(statusTone(label))
    }
  })

  it('Search', () => {
    for (const status of [...Object.keys(STATUS_TONES), 'job', 'quote', 'lead', 'invoice']) {
      expect(searchStatus(status)?.tone, status).toBe(statusTone(status))
    }
  })

  it('the Inbox record chips', () => {
    for (const record of ['lead', 'quote', 'invoice', 'job']) {
      const chip = recordChip({ latest_record: record, latest_stage: record === 'job' ? 'job' : null })
      expect(chip!.tone, record).toBe('neutral')
    }
    for (const stage of ['job', 'closed', 'lost']) expect(stageChip(stage)!.tone, stage).toBe(statusTone(stageChip(stage)!.label))
  })

  it('Money and the invoice list', () => {
    const now = new Date(2026, 9, 8, 12)
    const invoice = (id: string, status: string, due: string | null) => ({
      id, user_id: 'u1', org_id: 'org-1', client_id: 'cl-1', contact_id: null, title: 'Progress draw', description: null,
      notes: null, amount: 400, status, sequence_number: 1, issued_at: new Date(2026, 9, 1).toISOString(), due_at: due,
      created_at: new Date(2026, 9, 1).toISOString(), updated_at: new Date(2026, 9, 1).toISOString()
    })
    const bundle = {
      jobs: [], payments: [], changeOrders: [],
      invoices: [invoice('d', 'draft', null), invoice('s', 'sent', '2026-10-28'), invoice('l', 'sent', '2026-10-02'), invoice('p', 'paid', '2026-10-01'), invoice('v', 'void', '2026-10-01')]
    } as unknown as InvoicesBundle
    const chips = buildInvoiceList({ bundle, now }).map((row) => row.chip!)
    expect(chips.map((c) => c.label)).toEqual(['Draft', 'Sent', '6 days overdue', 'Paid', 'Void'])
    for (const chip of chips) expect(chip.tone, chip.label).toBe(statusTone(chip.label))
  })
})
