// What a job holds that deleting it would take along. Payments, invoices a
// customer was sent and approved change orders are the company's books: a
// job that has any is not deleted (the database refuses too,
// fh_job_has_money_records). Everything else is named before the first tap.
import { countNoun } from './format.ts'
import { supabase } from './supabase.ts'

export type JobRecords = {
  payments: number
  /** Sent, overdue or paid. */
  invoices: number
  approvedChangeOrders: number
  /** Draft or void, so they may go with the job. */
  otherInvoices: number
  otherChangeOrders: number
  files: number
}

const NOT_ON_THE_BOOKS = ['draft', 'void']

/** Throws when anything cannot be read, so nothing is deleted unchecked. */
export async function readJobRecords(jobId: string): Promise<JobRecords> {
  const [payments, invoices, changeOrders, files] = await Promise.all([
    supabase.from('fh_payments').select('id', { count: 'exact', head: true }).eq('contact_id', jobId),
    supabase.from('fh_invoices').select('status').eq('contact_id', jobId),
    supabase.from('fh_change_orders').select('status').eq('contact_id', jobId),
    supabase.from('fh_job_files').select('id', { count: 'exact', head: true }).eq('job_id', jobId)
  ])
  if (payments.error || invoices.error || changeOrders.error || files.error || payments.count === null || files.count === null) {
    throw new Error("Couldn't check this job's records. Check your connection and try again.")
  }
  const onBooks = (invoices.data ?? []).filter((i) => !NOT_ON_THE_BOOKS.includes(i.status)).length
  const approved = (changeOrders.data ?? []).filter((c) => c.status === 'approved').length
  return {
    payments: payments.count,
    invoices: onBooks,
    approvedChangeOrders: approved,
    otherInvoices: (invoices.data ?? []).length - onBooks,
    otherChangeOrders: (changeOrders.data ?? []).length - approved,
    files: files.count
  }
}

/** "1 payment, 2 invoices and 3 subs" for the counts that are not zero. */
function named(counts: [number, string, string?][]): string {
  const parts = counts.filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${countNoun(n, one, many)}`)
  return parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

/** The records that keep a job from being deleted, or '' when none do. */
export function keepsJob(r: JobRecords): string {
  return named([[r.payments, 'payment'], [r.invoices, 'invoice'], [r.approvedChangeOrders, 'approved change order']])
}

/** What to do with a job that cannot be deleted, by where it stands. */
export function insteadOfDelete(stage: string, completed: boolean): string {
  if (stage === 'lead' || stage === 'quote') return 'Mark it lost to put it away and keep them.'
  if (stage === 'closed' || stage === 'lost' || completed) return 'It stays with them.'
  return 'Mark it complete to put it away and keep them.'
}

/** Everything that goes with a job that can be deleted, or '' for nothing. */
export function goesWithJob(r: JobRecords, also: { subs: number; expenses: number; inspections: number; tasks: number }): string {
  return named([
    [r.otherInvoices, 'draft or void invoice'],
    [r.otherChangeOrders, 'change order'],
    [also.subs, 'sub'],
    [also.expenses, 'expense'],
    [also.inspections, 'inspection'],
    [also.tasks, 'task'],
    [r.files, 'photo or file', 'photos and files']
  ])
}
