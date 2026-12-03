import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest'

// Who owes you (flows-ops-2, nav-copy-m4): Money's list of customers who
// owe, and its count, must say what each customer's own statement says.
// Built from the audit's example: five customers have contract money left,
// but only three have a sent invoice that is unpaid, for $32,430.00.

const originalTz = process.env.TZ
process.env.TZ = 'America/Chicago'
beforeAll(() => { process.env.TZ = 'America/Chicago' })
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ
  else process.env.TZ = originalTz
})

vi.mock('./supabase.ts', () => ({ supabase: {} }))

import { buildWhoOwes, buildInvoiceList, invoiceCounts, invoiceCountLine, isOpenInvoiceRow } from './moneyView.ts'
import { gatherStatement } from './statement.ts'
import type { InvoicesBundle } from './queries.ts'

// Tuesday, December 1, 2026, 6:30 am.
const NOW = new Date(2026, 11, 1, 6, 30)
const DAY = 86_400_000
const at = (days: number) => new Date(NOW.getTime() + days * DAY).toISOString()
const dateOnly = (days: number) => {
  const d = new Date(NOW.getTime() + days * DAY)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const CLIENTS = {
  'cl-avery': { name: 'Marisol Avery', email: 'marisol@example.com', phone: null, address: '1408 Willow Bend Dr', company_name: null },
  'cl-kessler': { name: 'Kessler Farm Supply', email: 'orders@example.com', phone: null, address: '9800 E 71st St', company_name: null },
  'cl-tuttle': { name: 'Graham and Lena Tuttle', email: 'lena@example.com', phone: null, address: '57 Ridgecrest Ct', company_name: null },
  'cl-oak': { name: 'Oak Hollow Community Church', email: 'facilities@example.org', phone: null, address: '3300 S Memorial Dr', company_name: null },
  'cl-brennan': { name: 'Colin Brennan', email: 'colin@example.com', phone: null, address: '19 Sandstone Pl', company_name: null },
  'cl-north': { name: 'Northgate Self Storage', email: 'manager@example.com', phone: null, address: '7600 N Garnett Rd', company_name: null }
} as const
type ClientId = keyof typeof CLIENTS

function job(id: string, clientId: ClientId, stage: string, title: string, amount: number) {
  const c = CLIENTS[clientId]
  return {
    id, user_id: 'u1', client_id: clientId, name: c.name, email: c.email, phone: null, address: c.address,
    stage, amount, cost: null, job_title: title, job_type: 'Concrete', completed_at: null,
    created_at: at(-30), updated_at: at(-1), fh_clients: { name: c.name, email: c.email, phone: null, address: c.address }
  }
}

function invoice(id: string, clientId: ClientId, jobId: string | null, title: string, amount: number, status: string, seq: number, issued: number | null, due: number | null) {
  return {
    id, user_id: 'u1', org_id: 'org-1', client_id: clientId, contact_id: jobId, title, amount, status, sequence_number: seq,
    issued_at: issued == null ? null : at(issued), due_at: due == null ? null : dateOnly(due),
    created_at: issued == null ? at(-1) : at(issued), updated_at: at(-1), description: null, notes: null,
    fh_clients: CLIENTS[clientId]
  }
}

function payment(id: string, jobId: string, invoiceId: string, amount: number, days: number) {
  return { id, user_id: 'u1', org_id: 'org-1', contact_id: jobId, invoice_id: invoiceId, amount, kind: null, method: 'check', reference: null, paid_on: dateOnly(days), created_at: at(days) }
}

const BUNDLE = {
  jobs: [
    job('c-avery', 'cl-avery', 'job', 'Driveway tear out and repour', 18450),
    job('c-kessler', 'cl-kessler', 'job', 'Shop slab, 40 by 60 with thickened edges', 31800),
    job('c-tuttle', 'cl-tuttle', 'invoice', 'Stamped patio and front walk', 12900),
    job('c-oak', 'cl-oak', 'job', 'Parking lot patch and curb repair', 46200),
    job('c-brennan', 'cl-brennan', 'job', 'Storm damage reroof, 28 squares', 17850),
    job('c-north', 'cl-north', 'closed', 'Metal roof coating, building C', 22400)
  ],
  invoices: [
    invoice('inv-tuttle-1', 'cl-tuttle', 'c-tuttle', 'Deposit', 3870, 'paid', 1041, -34, -27),
    invoice('inv-tuttle-2', 'cl-tuttle', 'c-tuttle', 'Final balance', 9030, 'sent', 1052, -5, 9),
    invoice('inv-avery-1', 'cl-avery', 'c-avery', 'Deposit, driveway', 5535, 'paid', 1047, -20, -13),
    invoice('inv-oak-1', 'cl-oak', 'c-oak', 'Mobilization and materials', 13860, 'sent', 1049, -19, -4),
    invoice('inv-north-1', 'cl-north', 'c-north', 'Roof coating, building C', 22400, 'paid', 1038, -16, -1),
    invoice('inv-kessler-1', 'cl-kessler', 'c-kessler', 'Deposit, shop slab', 9540, 'sent', 1053, -3, 11),
    invoice('inv-brennan-1', 'cl-brennan', 'c-brennan', 'Insurance first check', 8925, 'draft', 1054, null, null)
  ],
  payments: [
    payment('p-1', 'c-tuttle', 'inv-tuttle-1', 3870, -31),
    payment('p-2', 'c-avery', 'inv-avery-1', 5535, -18),
    payment('p-3', 'c-north', 'inv-north-1', 22400, -1)
  ],
  changeOrders: []
} as unknown as InvoicesBundle

describe('buildWhoOwes', () => {
  const rows = buildWhoOwes({ bundle: BUNDLE, now: NOW })

  it('lists only the three customers with a sent invoice still unpaid, for $32,430.00', () => {
    expect(rows.map((r) => [r.client.name, r.total])).toEqual([
      ['Oak Hollow Community Church', 13860],
      ['Kessler Farm Supply', 9540],
      ['Graham and Lena Tuttle', 9030]
    ])
    expect(rows.reduce((sum, r) => sum + r.total, 0)).toBe(32430)
  })

  it('leaves out a customer with only a draft and one whose only invoice is paid', () => {
    const names = rows.map((r) => r.client.name)
    expect(names).not.toContain('Colin Brennan')
    expect(names).not.toContain('Marisol Avery')
    expect(names).not.toContain('Northgate Self Storage')
  })

  it('gives each customer the Total due their own statement shows', () => {
    for (const row of rows) {
      const jobs = BUNDLE.jobs.filter((j) => j.client_id === row.clientId)
      const ids = new Set(jobs.map((j) => j.id))
      const statement = gatherStatement(
        jobs,
        BUNDLE.payments.filter((p) => p.contact_id && ids.has(p.contact_id)),
        [],
        { invoices: BUNDLE.invoices.filter((inv) => (inv.contact_id ? ids.has(inv.contact_id) : inv.client_id === row.clientId)) }
      )
      expect(row.total, row.client.name).toBe(statement.totalDue)
      expect(row.notInvoiced, row.client.name).toBe(statement.notInvoicedTotal)
    }
  })

  it('keeps work not invoiced yet apart, as a second figure', () => {
    expect(rows.map((r) => [r.client.name, r.notInvoiced])).toEqual([
      ['Oak Hollow Community Church', 32340],
      ['Kessler Farm Supply', 22260],
      ['Graham and Lena Tuttle', 0]
    ])
  })

  it('ages only invoiced money: Oak Hollow is 4 days overdue, the others are not due yet', () => {
    expect(rows.map((r) => [r.client.name, r.invoiceCount, r.chip])).toEqual([
      ['Oak Hollow Community Church', 1, { label: '4 days overdue', tone: 'danger' }],
      ['Kessler Farm Supply', 1, { label: 'Due Dec 12', tone: 'neutral' }],
      ['Graham and Lena Tuttle', 1, { label: 'Due Dec 10', tone: 'neutral' }]
    ])
  })

  it('counts an invoice billed to the client directly', () => {
    const direct = {
      ...BUNDLE,
      invoices: [...BUNDLE.invoices, invoice('inv-avery-2', 'cl-avery', null, 'Sealer touch up', 640, 'overdue', 1060, -40, -30)]
    } as unknown as InvoicesBundle
    const avery = buildWhoOwes({ bundle: direct, now: NOW }).find((r) => r.clientId === 'cl-avery')
    expect(avery).toMatchObject({ total: 640, invoiceCount: 1, chip: { label: '30 days overdue', tone: 'danger' } })
  })

  it('says Due today for a bill due today, as Money and the statement do', () => {
    const today = {
      ...BUNDLE,
      invoices: BUNDLE.invoices.map((inv) => (inv.id === 'inv-tuttle-2' ? invoice('inv-tuttle-2', 'cl-tuttle', 'c-tuttle', 'Final balance', 9030, 'sent', 1052, -5, 0) : inv))
    } as unknown as InvoicesBundle
    const tuttle = buildWhoOwes({ bundle: today, now: NOW }).find((r) => r.clientId === 'cl-tuttle')
    expect(tuttle?.chip).toEqual({ label: 'Due today', tone: 'neutral' })
    expect(buildInvoiceList({ bundle: today, now: NOW }).find((r) => r.id === 'inv-tuttle-2')?.note).toBe('Due today')
    // Late in the evening the bill is still due today, not overdue.
    const late = new Date(2026, 11, 1, 23, 45)
    expect(buildWhoOwes({ bundle: today, now: late }).find((r) => r.clientId === 'cl-tuttle')?.chip).toEqual({ label: 'Due today', tone: 'neutral' })
  })

  it('writes no dash in a chip', () => {
    for (const r of rows) expect(r.chip?.label ?? '').not.toMatch(/[-–—]/)
  })
})

describe('invoice counts on Money', () => {
  const list = buildInvoiceList({ bundle: BUNDLE, now: NOW })

  it('counts sent and unpaid invoices as open, and a draft under its own word', () => {
    expect(invoiceCounts(list)).toEqual({ open: 3, draft: 1 })
    expect(invoiceCountLine(invoiceCounts(list))).toBe('3 open, 1 draft')
  })

  it('never calls a draft open', () => {
    const draft = list.find((r) => r.id === 'inv-brennan-1')
    expect(draft && isOpenInvoiceRow(draft)).toBe(false)
  })

  it('reads plainly with no drafts and with nothing open', () => {
    expect(invoiceCountLine({ open: 2, draft: 0 })).toBe('2 open')
    expect(invoiceCountLine({ open: 0, draft: 2 })).toBe('2 drafts')
    expect(invoiceCountLine({ open: 0, draft: 0 })).toBe('None open')
  })
})
