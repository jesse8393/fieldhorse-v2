// flows-ops-m3: Undo after a payment takes that payment back and returns
// what it changed to where it was, and says so when it could not.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Call = { table: string; ops: unknown[][] }
const calls: Call[] = []
const answers: Record<string, Array<{ data: unknown; error: unknown }>> = {}

function builder(table: string) {
  const entry: Call = { table, ops: [] }
  calls.push(entry)
  const b: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'in', 'delete', 'update']) {
    b[m] = (...args: unknown[]) => { entry.ops.push([m, ...args]); return b }
  }
  b.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
    Promise.resolve(answers[table]?.shift() ?? { data: [], error: null }).then(resolve, reject)
  return b
}

const deletePayment = vi.fn()
vi.mock('../../lib/supabase.ts', () => ({ supabase: { from: (table: string) => builder(table) }, authHeaders: async () => ({}) }))
vi.mock('../../lib/stages.ts', () => ({ deletePayment: (...args: unknown[]) => deletePayment(...args) }))

const { takeBackPayment } = await import('./paymentUndo.ts')

const job = { id: 'c-1', user_id: 'u-1', stage: 'closed', name: 'Kessler Farm Supply', job_title: 'Shop slab', address: null, amount: 31800 }
const ops = (table: string) => calls.filter((c) => c.table === table).map((c) => c.ops)

beforeEach(() => {
  calls.length = 0
  for (const key of Object.keys(answers)) delete answers[key]
  deletePayment.mockReset()
})

describe('takeBackPayment on a job', () => {
  it('deletes the payment and reports the invoice and the job it reopened', async () => {
    deletePayment.mockResolvedValue({ error: null, reopenedInvoices: ['inv-1'], reopenedJob: true, statusError: null })
    const res = await takeBackPayment({ job, invoice: { id: 'inv-1', status: 'sent' }, paymentId: 'pay-1' })
    expect(deletePayment).toHaveBeenCalledWith(job, 'pay-1')
    expect(res).toEqual({ error: null, reopenedInvoice: true, reopenedJob: true, statusError: null })
    // A sent invoice needs nothing more.
    expect(ops('fh_invoices')).toHaveLength(0)
  })

  it('makes a draft a draft again, since the payment marked it sent', async () => {
    deletePayment.mockResolvedValue({ error: null, reopenedInvoices: [], reopenedJob: false, statusError: null })
    answers.fh_invoices = [{ data: [{ id: 'inv-d' }], error: null }]
    const res = await takeBackPayment({ job, invoice: { id: 'inv-d', status: 'draft' }, paymentId: 'pay-2' })
    expect(ops('fh_invoices')[0]).toEqual([['update', { status: 'draft' }], ['eq', 'id', 'inv-d'], ['eq', 'status', 'sent'], ['select', 'id']])
    expect(res.reopenedInvoice).toBe(true)
  })

  it('passes on a delete that failed and changes nothing else', async () => {
    const error = new Error('This payment was not deleted.')
    deletePayment.mockResolvedValue({ error, reopenedInvoices: [], reopenedJob: false })
    const res = await takeBackPayment({ job, invoice: { id: 'inv-d', status: 'draft' }, paymentId: 'pay-3' })
    expect(res.error).toBe(error)
    expect(ops('fh_invoices')).toHaveLength(0)
  })
})

describe('takeBackPayment on an invoice with no job', () => {
  const invoice = { id: 'inv-solo', status: 'sent' }

  it('deletes that payment on that invoice and puts the paid mark back to what it was', async () => {
    answers.fh_payments = [{ data: [{ id: 'pay-9' }], error: null }]
    answers.fh_invoices = [{ data: [{ id: 'inv-solo' }], error: null }]
    const res = await takeBackPayment({ job: null, invoice, paymentId: 'pay-9' })
    expect(ops('fh_payments')[0]).toEqual([['delete'], ['eq', 'id', 'pay-9'], ['eq', 'invoice_id', 'inv-solo'], ['select', 'id']])
    // Only a paid mark is undone, so an invoice changed since is left alone.
    expect(ops('fh_invoices')[0]).toEqual([['update', { status: 'sent' }], ['eq', 'id', 'inv-solo'], ['eq', 'status', 'paid'], ['select', 'id']])
    expect(res).toMatchObject({ error: null, reopenedInvoice: true, reopenedJob: false })
  })

  it('leaves the status alone when the payment had not paid it off', async () => {
    answers.fh_payments = [{ data: [{ id: 'pay-9' }], error: null }]
    answers.fh_invoices = [{ data: [], error: null }]
    const res = await takeBackPayment({ job: null, invoice, paymentId: 'pay-9' })
    expect(res).toMatchObject({ error: null, reopenedInvoice: false })
  })

  it('says so when nothing was removed', async () => {
    answers.fh_payments = [{ data: [], error: null }]
    const res = await takeBackPayment({ job: null, invoice, paymentId: 'pay-9' })
    expect(String((res.error as Error).message)).toMatch(/not removed/)
    expect(ops('fh_invoices')).toHaveLength(0)
  })

  it('does not touch an invoice that was already paid before', async () => {
    answers.fh_payments = [{ data: [{ id: 'pay-9' }], error: null }]
    const res = await takeBackPayment({ job: null, invoice: { id: 'inv-solo', status: 'paid' }, paymentId: 'pay-9' })
    expect(res.error).toBeNull()
    expect(ops('fh_invoices')).toHaveLength(0)
  })
})
