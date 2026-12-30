import { beforeEach, describe, expect, it, vi } from 'vitest'

const results: Record<string, any> = {}
const filters: string[] = []
vi.mock('./supabase.ts', () => ({
  supabase: {
    from: (table: string) => ({
      select: () => ({ eq: async (column: string, value: string) => { filters.push(`${table}.${column}=${value}`); return results[table] } })
    })
  }
}))
const { goesWithJob, insteadOfDelete, keepsJob, readJobRecords } = await import('./jobDelete.ts')

const none = { payments: 0, invoices: 0, approvedChangeOrders: 0, otherInvoices: 0, otherChangeOrders: 0, files: 0 }
const nothing = { subs: 0, expenses: 0, inspections: 0, tasks: 0 }

beforeEach(() => {
  filters.length = 0
  results.fh_payments = { count: 2, error: null }
  results.fh_invoices = { data: ['draft', 'void', 'sent', 'paid', 'overdue'].map((status) => ({ status })), error: null }
  results.fh_change_orders = { data: ['draft', 'sent', 'approved', 'rejected', 'void'].map((status) => ({ status })), error: null }
  results.fh_job_files = { count: 4, error: null }
})

describe('readJobRecords', () => {
  it('splits what is on the books from what may go', async () => {
    expect(await readJobRecords('job-1')).toEqual({
      payments: 2, invoices: 3, approvedChangeOrders: 1, otherInvoices: 2, otherChangeOrders: 4, files: 4
    })
    expect(filters.sort()).toEqual([
      'fh_change_orders.contact_id=job-1', 'fh_invoices.contact_id=job-1', 'fh_job_files.job_id=job-1', 'fh_payments.contact_id=job-1'
    ])
  })

  it('throws when any of them cannot be read', async () => {
    for (const table of ['fh_payments', 'fh_invoices', 'fh_change_orders', 'fh_job_files']) {
      const was = results[table]
      results[table] = { data: null, count: null, error: { message: 'no' } }
      await expect(readJobRecords('job-1')).rejects.toThrow(/Couldn't check this job's records/)
      results[table] = was
    }
    results.fh_payments = { count: null, error: null }
    await expect(readJobRecords('job-1')).rejects.toThrow(/Couldn't check/)
  })
})

describe('the words', () => {
  it('names only what keeps the job', () => {
    expect(keepsJob(none)).toBe('')
    expect(keepsJob({ ...none, otherInvoices: 3, files: 9 })).toBe('')
    expect(keepsJob({ ...none, payments: 1 })).toBe('1 payment')
    expect(keepsJob({ ...none, payments: 2, invoices: 1, approvedChangeOrders: 1 })).toBe('2 payments, 1 invoice and 1 approved change order')
  })

  it('names what goes with a job that can be deleted', () => {
    expect(goesWithJob(none, nothing)).toBe('')
    expect(goesWithJob({ ...none, otherInvoices: 1, files: 4 }, { ...nothing, expenses: 2 })).toBe('1 draft or void invoice, 2 expenses and 4 photos and files')
  })

  it('says what to do instead', () => {
    expect(insteadOfDelete('quote', false)).toMatch(/lost/)
    expect(insteadOfDelete('job', false)).toMatch(/complete/)
    expect(insteadOfDelete('job', true)).not.toMatch(/complete/)
    expect(insteadOfDelete('closed', false)).not.toMatch(/complete/)
  })
})
