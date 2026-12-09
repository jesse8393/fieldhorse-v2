// Quotes (SPEC D53 to D61). A quote lives on fh_quotes and points at a
// client and, when it came from one, a lead. Make this a job copies its
// scope, price and terms into a new fh_contacts row at stage job and
// sets fh_quotes.job_id; the quote itself keeps its status (D54).

import type { QueryClient } from '@tanstack/react-query'
import { supabase } from './supabase.ts'
import { proposalNumber } from '../components/documents/numbers.ts'
import type { Database } from './database.types.ts'
import { plainError } from './serviceErrors.ts'

export type QuoteRow = Database['public']['Tables']['fh_quotes']['Row']
export type QuoteInsert = Database['public']['Tables']['fh_quotes']['Insert']
export type QuoteItemRow = Database['public']['Tables']['fh_quote_items']['Row']
export type ContactInsert = Database['public']['Tables']['fh_contacts']['Insert']

export type QuoteStatus = 'draft' | 'sent' | 'viewed' | 'changes_requested' | 'approved' | 'rejected' | 'expired' | 'lost'


const clean = (s: string | null | undefined) => {
  const t = s?.trim()
  return t ? t : null
}

// The form mints `id` once (QuoteNew), so a save whose answer was lost and
// is tapped again addresses the same quote instead of making a second one.
export async function createQuote(input: {
  id?: string
  userId: string
  orgId: string | null
  clientId: string
  leadId?: string | null
  title?: string | null
  scopeText?: string | null
  exclusionsText?: string | null
  termsText?: string | null
  /** When the quote stops being open to approve; the company's default expiry sets it. */
  expiresAt?: string | null
  jobType?: string | null
  /** The quote's own price, for a quote priced before any line is (Duplicate). */
  amount?: number | null
}): Promise<QuoteRow> {
  const row: QuoteInsert = {
    ...(input.id ? { id: input.id } : {}),
    user_id: input.userId,
    org_id: input.orgId ?? null,
    client_id: input.clientId,
    lead_id: input.leadId || null,
    title: clean(input.title),
    scope_text: clean(input.scopeText),
    ...(input.exclusionsText !== undefined ? { exclusions_text: clean(input.exclusionsText) } : {}),
    terms_text: clean(input.termsText),
    ...(input.expiresAt ? { expires_at: input.expiresAt } : {}),
    job_type: clean(input.jobType),
    ...(input.amount != null ? { amount: input.amount } : {}),
    status: 'draft',
  }
  const { data, error } = await supabase
    .from('fh_quotes')
    .insert(row)
    .select('*')
    .single()
  if (!error && data) return data as QuoteRow
  if (input.id && (error as { code?: string } | null)?.code === '23505') {
    // The first try saved and its answer was lost. Read that quote back,
    // only when it is this person's in this company; never overwrite it.
    let query = supabase.from('fh_quotes').select('*').eq('id', input.id).eq('user_id', input.userId)
    query = input.orgId ? query.eq('org_id', input.orgId) : query.is('org_id', null)
    const existing = await query.maybeSingle()
    if (!existing.error && existing.data) return existing.data as QuoteRow
  }
  throw new Error(error?.message || 'Could not confirm this quote was saved. Try again.')
}

/**
 * Duplicate (flows-sales-14): a new draft for the same client with the
 * quote's title, scope, exclusions, payment terms, job type and every line
 * (optional and not included ones too, with their sections and notes). The
 * lines are read from the database, so the copy is what is saved. The copy
 * takes the company's default expiry, never the old date, and the company's
 * default terms when the quote had none of its own. A quote with no line in
 * its total is priced by its own amount, and the copy keeps that amount;
 * otherwise the lines set it. The lines go in with one write; when that
 * fails the new draft is taken away again, so there is never a half copy.
 */
export async function duplicateQuote(input: {
  source: QuoteRow
  userId: string
  orgId: string | null
  /** The company's defaults for a new quote (newQuoteDefaults). */
  defaults: { termsText: string | null; expiresAt: string | null }
  id?: string
  /** The lead the new quote is for, when New quote was opened from one. */
  leadId?: string | null
}): Promise<QuoteRow> {
  const { source } = input
  const read = await supabase
    .from('fh_quote_items')
    .select('*')
    .eq('quote_id', source.id)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })
  if (read.error) throw new Error(read.error.message)
  const lines = (read.data || []) as QuoteItemRow[]
  const pricedByLines = lines.some((line) => !line.is_optional && !line.is_excluded)
  const copy = await createQuote({
    id: input.id,
    userId: input.userId,
    orgId: input.orgId,
    clientId: source.client_id,
    leadId: input.leadId ?? null,
    title: source.title,
    scopeText: source.scope_text,
    exclusionsText: source.exclusions_text,
    termsText: clean(source.terms_text) ?? input.defaults.termsText,
    expiresAt: input.defaults.expiresAt,
    jobType: source.job_type,
    ...(pricedByLines ? {} : { amount: source.amount })
  })
  if (lines.length === 0) return copy
  // A tap tried again after its answer was lost finds the copy already
  // made, lines and all: it is that copy, never a second set of lines.
  if (input.id) {
    const made = await supabase.from('fh_quote_items').select('id').eq('quote_id', copy.id).limit(1)
    if (!made.error && (made.data?.length ?? 0) > 0) return copy
  }
  const { error } = await supabase.from('fh_quote_items').insert(lines.map((line, index) => ({
    user_id: input.userId,
    quote_id: copy.id,
    contact_id: null,
    section: line.section,
    description: line.description,
    qty: line.qty,
    unit: line.unit,
    rate: line.rate,
    amount: line.amount,
    notes: line.notes,
    is_optional: line.is_optional,
    is_excluded: line.is_excluded,
    sort_order: index
  })))
  if (error) {
    await supabase.from('fh_quotes').delete().eq('id', copy.id)
    throw new Error(error.message)
  }
  // Writing lines sets the quote's amount to its priced lines, none here,
  // so the copy's own amount goes back on after them.
  if (!pricedByLines && Number(source.amount)) {
    const priced = await supabase.from('fh_quotes').update({ amount: source.amount }).eq('id', copy.id).select('*').maybeSingle()
    if (!priced.error && priced.data) return priced.data as QuoteRow
  }
  return copy
}

/**
 * The customer's last quote, the one New quote offers to start from
 * (flows-sales-14): the most recently made, whatever became of it, so a
 * repeat job starts from the work and the prices last quoted.
 */
export function lastQuoteFor<T extends Pick<QuoteRow, 'client_id' | 'created_at' | 'id'>>(quotes: readonly T[], clientId: string): T | null {
  let last: T | null = null
  for (const quote of quotes) {
    if (!clientId || quote.client_id !== clientId) continue
    if (!last || quote.created_at > last.created_at || (quote.created_at === last.created_at && quote.id > last.id)) last = quote
  }
  return last
}

/**
 * After a quote is created, edited, deleted or made a job, the screens that
 * show it read again: the quotes list, the quote, the lead it came from
 * (its quote link), the client page and, once a job exists, the jobs list.
 */
export function invalidateAfterQuoteWrite(
  client: Pick<QueryClient, 'invalidateQueries'>,
  { quoteId, leadId, clientId, jobMade = false }: { quoteId?: string | null; leadId?: string | null; clientId?: string | null; jobMade?: boolean }
) {
  void client.invalidateQueries({ queryKey: ['quotes'] })
  if (quoteId) void client.invalidateQueries({ queryKey: ['quote', quoteId] })
  if (leadId) {
    void client.invalidateQueries({ queryKey: ['leads'] })
    void client.invalidateQueries({ queryKey: ['lead', leadId] })
  }
  if (clientId) void client.invalidateQueries({ queryKey: ['clientDetail', clientId] })
  if (jobMade) void client.invalidateQueries({ queryKey: ['jobs'] })
}

/**
 * What a failed quote action says on screen: the app's own sentence, never
 * the browser's, the database's or a server's words. plainError sorts the
 * failure; anything it cannot place says `fallback` (raw-errors-3).
 */
export function plainQuoteError(error: unknown, fallback = 'Try again.'): string {
  return plainError(error, fallback)
}

// The server atomically copies and links the quote. Repeated requests
// return the existing job after checking current permissions.
export async function makeJobFromQuote(quoteId: string): Promise<{ jobId: string }> {
  const { data, error } = await supabase.rpc('fh_make_job_from_quote', { p_quote_id: quoteId })
  if (error) throw new Error(error.message)
  if (typeof data !== 'string' || !data) throw new Error('Job creation could not be confirmed. Try again.')
  return { jobId: data }
}

// The customer facing quote number, seeded by the quote id so a
// regenerated document keeps the same number.
export function quoteNumber(companyName: string | null | undefined, quoteId: string, issuedAt?: string | Date | null): string {
  return proposalNumber(companyName, quoteId, issuedAt)
}
