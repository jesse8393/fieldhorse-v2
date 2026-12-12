import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest'

// The visit words read the local day. Pin Central time, where Jesse works,
// so the result is the same on every machine and in CI (UTC).
const originalTz = process.env.TZ
process.env.TZ = 'America/Chicago'
beforeAll(() => { process.env.TZ = 'America/Chicago' })
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ
  else process.env.TZ = originalTz
})

vi.mock('./supabase.ts', () => ({ supabase: {} }))

import { buildJobsTable, nextJobsTableSort, readJobsTableSort, sortJobsTable, visitLabel, type JobsTableRow } from './jobsTable.ts'
import type { JobsGroup } from './jobsList.ts'
import type { JobRow, LeadRow, QuoteRow } from './queries.ts'

const NOW = new Date(2026, 9, 10, 9, 0, 0)
const client = (name: string, address: string) => ({ id: `cl-${name}`, name, phone: null, email: null, address })

const job = (over: Partial<JobRow> & { id: string }): JobRow => ({
  user_id: 'u', org_id: 'o', client_id: 'cl', name: 'Ann Lee', phone: null, email: null, address: '1 Oak St',
  stage: 'job', amount: 1000, job_title: 'Driveway', job_type: null, referred_by: null, proposal_status: null,
  follow_up_on: null, completed_at: null, quote_sent_at: null, updated_at: NOW.toISOString(), created_at: NOW.toISOString(),
  fh_clients: null, ...over
} as JobRow)

const row = (id: string, title: string, chip: JobsGroup['rows'][number]['chip'] = null) => ({ id, title, subline: '', money: null, next: null, chip, to: `/x/${id}` })

describe('visitLabel', () => {
  it('says today, tomorrow, a weekday, then a date', () => {
    expect(visitLabel(new Date(2026, 9, 10, 7, 0), NOW)).toBe('Today 7:00 am')
    expect(visitLabel(new Date(2026, 9, 11, 13, 30), NOW)).toBe('Tomorrow 1:30 pm')
    expect(visitLabel(new Date(2026, 9, 13, 8, 0), NOW)).toBe('Tue 8:00 am')
    expect(visitLabel(new Date(2026, 9, 28, 8, 0), NOW)).toBe('Oct 28')
    expect(visitLabel(new Date(2027, 0, 4, 8, 0), NOW)).toBe('Jan 4, 2027')
  })
})

describe('buildJobsTable', () => {
  const groups: JobsGroup[] = [
    { id: 'jobs', title: 'Jobs', total: null, note: '', rows: [row('j1', 'Ann Lee'), row('j2', 'Bo Park', { label: 'Follow up 2 days overdue', tone: 'danger' })] },
    { id: 'quotes', title: 'Quotes', total: null, note: '', rows: [row('q1', 'Cy Dunn', { label: 'Sent', tone: 'info' })] },
    { id: 'leads', title: 'Leads', total: null, note: '', rows: [row('l1', 'Di Hart')] },
    { id: 'done', title: 'Done', total: null, note: '', rows: [row('j3', 'Ed Fox')] }
  ]
  const src = {
    jobs: [job({ id: 'j1' }), job({ id: 'j2', job_title: null, job_type: 'Roofing', completed_at: NOW.toISOString() }), job({ id: 'j3', stage: 'closed', amount: 0 })],
    quotes: [{ id: 'q1', title: 'Patio', job_type: null, amount: 2500, fh_clients: client('Cy Dunn', '9 Elm St') } as unknown as QuoteRow],
    leads: [{ id: 'l1', title: null, job_type: 'Concrete', fh_clients: client('Di Hart', '4 Ash Ct') } as unknown as LeadRow],
    visits: [
      { contact_id: 'j1', start_at: new Date(2026, 9, 9, 7, 0).toISOString() },
      { contact_id: 'j1', start_at: new Date(2026, 9, 12, 7, 0).toISOString() },
      { contact_id: 'j1', start_at: new Date(2026, 9, 10, 7, 0).toISOString() }
    ],
    leadVisits: [{ lead_id: 'l1', start_at: new Date(2026, 9, 11, 10, 0).toISOString() }],
    showMoney: true,
    now: NOW
  }

  it('keeps the list order and fills each column from its record', () => {
    const rows = buildJobsTable(groups, src)
    expect(rows.map((r) => r.id)).toEqual(['j1', 'j2', 'q1', 'l1', 'j3'])
    expect(rows[0]).toMatchObject({ customer: 'Ann Lee', job: 'Driveway', address: '1 Oak St', status: { label: 'In progress', tone: 'info' }, amount: 1000 })
    // Today's visit, even one that started at 7 this morning.
    expect(rows[0].visit?.label).toBe('Today 7:00 am')
    // An overdue follow up is the job's status, in words that fit the
    // column; the job type stands in for a title.
    expect(rows[1]).toMatchObject({ job: 'Roofing', status: { label: 'Follow up overdue', tone: 'danger' }, visit: null })
    // A quote's status says it is a quote, among the jobs and leads.
    expect(rows[2]).toMatchObject({ job: 'Patio', address: '9 Elm St', status: { label: 'Quote sent', tone: 'info' }, amount: 2500, visit: null })
    expect(rows[3]).toMatchObject({ job: 'Concrete', address: '4 Ash Ct', status: { label: 'Lead', tone: 'neutral' }, amount: null })
    expect(rows[3].visit?.label).toBe('Tomorrow 10:00 am')
    // A finished job reads Done, and a zero amount is no amount.
    expect(rows[4]).toMatchObject({ status: { label: 'Done', tone: 'success' }, amount: null })
  })

  it('words every quote status as a quote', () => {
    const quoteRows = (label: string | null) => buildJobsTable([
      { id: 'quotes', title: 'Quotes', total: null, note: '', rows: [row('q1', 'Cy Dunn', label ? { label, tone: 'info' } : null)] }
    ], src)[0].status.label
    expect(quoteRows('Viewed')).toBe('Quote viewed')
    expect(quoteRows('Draft')).toBe('Draft quote')
    expect(quoteRows('Approved')).toBe('Quote approved')
    expect(quoteRows('Changes requested')).toBe('Changes requested')
    expect(quoteRows(null)).toBe('Quote')
  })

  it('says how long a quote has waited, as every list of quotes does (flows-sales-13)', () => {
    const at = (days: number) => new Date(NOW.getTime() + days * 86400000).toISOString()
    const quotes = [
      { id: 'q1', title: 'Patio', status: 'sent', amount: 2500, sent_at: at(-6), expires_at: at(1), fh_clients: client('Cy Dunn', '9 Elm St') },
      { id: 'q2', title: 'Steps', status: 'sent', amount: 900, sent_at: at(-9), expires_at: null, fh_clients: client('Al Roe', '2 Fir St') }
    ] as unknown as QuoteRow[]
    const rows = buildJobsTable([
      { id: 'quotes', title: 'Quotes', total: null, note: '', rows: [row('q1', 'Cy Dunn'), row('q2', 'Al Roe')] },
      groups[0]
    ], { ...src, quotes })
    expect(rows[0].wait).toEqual({ text: 'Sent 6 days ago · Expires tomorrow', soon: true })
    expect(rows[1].wait).toEqual({ text: 'Sent 9 days ago', soon: false })
    // A job has no wait.
    expect(rows[2].wait ?? null).toBeNull()
  })

  it('shows no amount to a role that may not see money', () => {
    expect(buildJobsTable(groups, { ...src, showMoney: false }).every((r) => r.amount === null)).toBe(true)
  })
})

describe('sortJobsTable', () => {
  const t = (id: string, over: Partial<JobsTableRow>): JobsTableRow => ({
    id, to: `/jobs/${id}`, group: 'jobs', customer: id, job: '', address: '', visit: null, status: { label: 'In progress', tone: 'info' }, amount: null, ...over
  })
  const rows = [
    t('b', { customer: 'bea', amount: 200, visit: { label: '', at: 3 } }),
    t('a', { customer: 'Abe', amount: null, visit: null }),
    t('c', { customer: 'Cal', amount: 900, visit: { label: '', at: 1 }, group: 'quotes' })
  ]

  it('keeps the list order with no column chosen', () => {
    expect(sortJobsTable(rows, null)).toBe(rows)
  })

  it('sorts names A to Z without regard to case, and back', () => {
    expect(sortJobsTable(rows, { column: 'customer', desc: false }).map((r) => r.id)).toEqual(['a', 'b', 'c'])
    expect(sortJobsTable(rows, { column: 'customer', desc: true }).map((r) => r.id)).toEqual(['c', 'b', 'a'])
  })

  it('puts empty cells last whichever way a column runs', () => {
    expect(sortJobsTable(rows, { column: 'amount', desc: true }).map((r) => r.id)).toEqual(['c', 'b', 'a'])
    expect(sortJobsTable(rows, { column: 'amount', desc: false }).map((r) => r.id)).toEqual(['b', 'c', 'a'])
    expect(sortJobsTable(rows, { column: 'visit', desc: false }).map((r) => r.id)).toEqual(['c', 'b', 'a'])
  })

  it('sorts status by the kind of record first', () => {
    expect(sortJobsTable(rows, { column: 'status', desc: false }).map((r) => r.id)).toEqual(['b', 'a', 'c'])
  })
})

describe('the sort in the address', () => {
  it('reads ?sort=amount alone as biggest first, as the phone does', () => {
    expect(readJobsTableSort('amount', null)).toEqual({ column: 'amount', desc: true })
    expect(readJobsTableSort('customer', null)).toEqual({ column: 'customer', desc: false })
    expect(readJobsTableSort('customer', 'desc')).toEqual({ column: 'customer', desc: true })
    expect(readJobsTableSort('next', null)).toBeNull()
    expect(readJobsTableSort(null, 'asc')).toBeNull()
  })

  it('goes first direction, then the other, then back to the list order', () => {
    expect(nextJobsTableSort(null, 'amount')).toEqual({ sort: 'amount', dir: null })
    expect(nextJobsTableSort({ column: 'amount', desc: true }, 'amount')).toEqual({ sort: 'amount', dir: 'asc' })
    expect(nextJobsTableSort({ column: 'amount', desc: false }, 'amount')).toEqual({ sort: null, dir: null })
    expect(nextJobsTableSort({ column: 'amount', desc: false }, 'job')).toEqual({ sort: 'job', dir: null })
    expect(nextJobsTableSort({ column: 'job', desc: false }, 'job')).toEqual({ sort: 'job', dir: 'desc' })
  })
})
