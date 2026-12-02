// The name of a record before its own read lands.
//
// A person taps a job in the Jobs list. The list already has its title,
// customer and address, but the job page reads the job again and, until
// that lands, used to show bare gray blocks: no name, no Back (UI and UX
// audit, states-14). findCachedRow looks the id up in everything the app
// has already read (any list, any earlier open, a joined client inside
// another row), and recordHeading turns the row into the same title and
// line the loaded screen shows, so the screen opens with its name on it.
//
// Ids are uuids, so a row with this id is this record whichever read it
// came from.

import type { QueryClient } from '@tanstack/react-query'

type Row = Record<string, unknown>

// Enough for a few thousand rows a query; a huge cache is not walked
// forever for a name.
const MAX_NODES = 20_000
const MAX_DEPTH = 5

function isRow(value: unknown): value is Row {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** Every row with this id found in the saved reads, in the order found. */
export function findCachedRows(client: QueryClient, id: string | null | undefined): Row[] {
  if (!id) return []
  const found: Row[] = []
  let budget = MAX_NODES
  for (const query of client.getQueryCache().getAll()) {
    const stack: Array<[unknown, number]> = [[query.state.data, 0]]
    while (stack.length > 0 && budget > 0) {
      const [value, depth] = stack.pop() as [unknown, number]
      budget -= 1
      if (Array.isArray(value)) {
        if (depth < MAX_DEPTH) for (const item of value) stack.push([item, depth + 1])
        continue
      }
      if (!isRow(value)) continue
      if (value.id === id) { found.push(value); continue }
      if (depth < MAX_DEPTH) {
        for (const child of Object.values(value)) {
          if (child && typeof child === 'object') stack.push([child, depth + 1])
        }
      }
    }
    if (budget <= 0) break
  }
  return found
}

/** The first row with this id found in the saved reads, or null. */
export function findCachedRow(client: QueryClient, id: string | null | undefined): Row | null {
  return findCachedRows(client, id)[0] ?? null
}

export type RecordNoun = 'job' | 'client' | 'lead' | 'invoice'

export type RecordHeading = {
  /** The screen's title, as the loaded screen writes it. */
  name: string
  /** The line under it, or ''. */
  sub: string
}

// The column each screen titles its record from. A read that kept only a
// few columns of the row (a name for a picker, say) may lack it, and then
// its heading could differ from the loaded screen's.
const TITLE_COLUMN: Record<RecordNoun, string> = { job: 'job_title', client: 'name', lead: 'fh_clients', invoice: 'title' }

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** The title and line the loaded screen shows for this row, or null when the row has no name. */
export function recordHeading(noun: RecordNoun, row: Row | null): RecordHeading | null {
  if (!row) return null
  const client = isRow(row.fh_clients) ? row.fh_clients : null
  if (noun === 'job') {
    // As the job page: the job's title, then the customer and the address.
    const jobTitle = text(row.job_title)
    const who = text(row.name) || text(row.client_name) || text(client?.name)
    const name = jobTitle || who
    if (!name) return null
    return { name, sub: [jobTitle ? who : '', text(row.address)].filter(Boolean).join(', ') }
  }
  if (noun === 'client') {
    const name = text(row.name)
    return name ? { name, sub: text(row.company_name) } : null
  }
  if (noun === 'lead') {
    // As the lead screen: who it is, then what they need.
    const name = text(client?.name)
    return name ? { name, sub: text(row.title) || text(row.job_type) } : null
  }
  const name = text(row.title)
  return name ? { name, sub: text(client?.name) } : null
}

/**
 * The heading for a record from whatever the app has already read. A row
 * that carries the column the screen titles from wins, so the name does
 * not change when the record's own read lands; failing that, any copy of
 * the row with a name to show.
 */
export function cachedHeading(client: QueryClient, noun: RecordNoun, id: string | null | undefined): RecordHeading | null {
  let fallback: RecordHeading | null = null
  for (const row of findCachedRows(client, id)) {
    const heading = recordHeading(noun, row)
    if (!heading) continue
    if (TITLE_COLUMN[noun] in row) return heading
    fallback = fallback ?? heading
  }
  return fallback
}
