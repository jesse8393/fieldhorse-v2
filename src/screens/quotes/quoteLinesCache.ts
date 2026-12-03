// The lines each quote showed when it was last read, kept with the offline
// cache (states-15). While a quote reads its lines again they stand in, as
// they are, so the total and the Send button below them never move once
// the screen has painted, on this open or after the app is opened again.
//
// The Quotes list fills this in ahead for the quotes it shows that have no
// lines kept yet, with one read, so the first open of a quote from the list
// draws its lines at once too. A warm up that fails changes nothing: the
// quote reads its own lines as before.

import type { QueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase.ts'

export const quoteLinesKey = (quoteId: string) => ['quoteLines', quoteId] as const

// The list draws 40 rows at a time; the database answers at most 1000 rows.
const WARM_QUOTES = 40
const MAX_ROWS = 1000

export function keptQuoteLines(queryClient: Pick<QueryClient, 'getQueryData'>, quoteId: string): any[] | undefined {
  return queryClient.getQueryData<any[]>(quoteLinesKey(quoteId))
}

export function keepQuoteLines(queryClient: Pick<QueryClient, 'setQueryData'>, quoteId: string, rows: any[]) {
  queryClient.setQueryData(quoteLinesKey(quoteId), rows.filter((r) => !r?._pending))
}

const warming = new Set<string>()

/** Reads the lines of the shown quotes that have none kept, in one read. */
export async function warmQuoteLines(queryClient: Pick<QueryClient, 'getQueryData' | 'setQueryData'>, quoteIds: string[]) {
  const missing = quoteIds.filter((id) => !warming.has(id) && keptQuoteLines(queryClient, id) === undefined).slice(0, WARM_QUOTES)
  if (missing.length === 0) return
  for (const id of missing) warming.add(id)
  try {
    const { data, error } = await supabase
      .from('fh_quote_items')
      .select('*')
      .in('quote_id', missing)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(MAX_ROWS)
    // A read that may have been cut short keeps nothing: a quote must never
    // stand in with only some of its lines.
    if (error || !data || data.length >= MAX_ROWS) return
    const byQuote = new Map<string, any[]>(missing.map((id) => [id, []]))
    for (const row of data as any[]) byQuote.get(row.quote_id)?.push(row)
    for (const [id, rows] of byQuote) {
      // The quote's own read may have landed meanwhile; it wins.
      if (keptQuoteLines(queryClient, id) === undefined) keepQuoteLines(queryClient, id, rows)
    }
  } finally {
    for (const id of missing) warming.delete(id)
  }
}
