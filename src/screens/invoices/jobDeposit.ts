// The deposit a job's payment terms ask for, shown on the job while nothing
// is invoiced (flows-sales-m3). A job a quote became carries the quote's
// terms; when they name a deposit, the job page's gold button says Invoice
// the deposit with the amount under it, and the Invoices tab says it too.
// The amount is the one New invoice starts on (termsDeposit), so it
// matches the customer's page to the cent.

import { useQuery } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase.ts'
import { useMediaQuery } from '../../lib/useMediaQuery.ts'
import { moneyCents } from '../../lib/format.ts'
import { termsDeposit, type TermsDeposit } from './invoiceAmounts.ts'

/**
 * The deposit the terms ask for while the job has no invoice that is not
 * void, else null. Blank terms carry the default deposit only on a job a
 * quote became, as New invoice reads them. Null while the invoices are not
 * read (invoices null), so nothing is offered on a guess.
 */
export function jobDepositDue({ contractTotal, termsText, fromQuote, invoices }: {
  contractTotal: number | null
  termsText: string | null | undefined
  fromQuote: boolean
  invoices: readonly { status?: string | null }[] | null | undefined
}): TermsDeposit | null {
  if (!invoices || contractTotal == null || !(contractTotal > 0)) return null
  if (invoices.some((inv) => String(inv?.status || '').toLowerCase() !== 'void')) return null
  return termsDeposit({ contractTotal, termsText, fromQuote })
}

/**
 * "$3,577.50 deposit, 30% due at approval" on the Invoices tab. Short, under
 * the gold Invoice the deposit, which already says deposit: "$3,577.50, 30%
 * due at approval", one line on a phone. Narrow, under Invoice deposit on a
 * phone under 360 px wide: "$3,577.50, 30%", still one line.
 */
export function depositWords(deposit: TermsDeposit, { short = false, narrow = false }: { short?: boolean; narrow?: boolean } = {}): string {
  if (short && narrow) return deposit.pct != null ? `${moneyCents(deposit.amount)}, ${deposit.pct}%` : moneyCents(deposit.amount)
  if (short) return deposit.pct != null ? `${moneyCents(deposit.amount)}, ${deposit.pct}% due at approval` : `${moneyCents(deposit.amount)} due at approval`
  return deposit.pct != null
    ? `${moneyCents(deposit.amount)} deposit, ${deposit.pct}% due at approval`
    : `${moneyCents(deposit.amount)} deposit due at approval`
}

/**
 * jobDepositDue for a job on screen. Whether a quote became the job is read
 * only when its terms are blank and nothing is invoiced, which is the one
 * case that needs it.
 */
export function useJobDeposit(job: { id?: string | null; terms_text?: string | null } | null | undefined, contractTotal: number | null, invoices: readonly { status?: string | null }[] | null | undefined): TermsDeposit | null {
  const blank = !String(job?.terms_text ?? '').trim()
  const nothingInvoiced = !!invoices && !invoices.some((inv) => String(inv?.status || '').toLowerCase() !== 'void')
  const fromQuote = useQuery({
    queryKey: ['jobFromQuote', job?.id],
    enabled: !!job?.id && blank && nothingInvoiced && contractTotal != null && contractTotal > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from('fh_quotes').select('id').eq('job_id', job?.id as string).limit(1)
      if (error) throw error
      return (data?.length ?? 0) > 0
    }
  })
  return jobDepositDue({ contractTotal, termsText: job?.terms_text, fromQuote: !!fromQuote.data, invoices })
}

/** Below this width the gold button and the line under it take the short words. */
const NARROW_PHONE = '(max-width: 359px)'

/**
 * The job page's gold button when a deposit is owed first: Invoice the
 * deposit, with the amount under it. On a phone under 360 px wide the
 * words are shorter, so each takes one line beside the capsule's two round
 * buttons: Invoice deposit, "$3,577.50, 30%".
 */
export function useDepositButton(deposit: TermsDeposit | null): { label: string; hint: string } | null {
  const narrow = useMediaQuery(NARROW_PHONE)
  if (!deposit) return null
  return {
    label: narrow ? 'Invoice deposit' : 'Invoice the deposit',
    hint: depositWords(deposit, { short: true, narrow })
  }
}
