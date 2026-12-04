// Universal search, Phase 19 / Audit Move #8.
//
// One query → results grouped across the main entities:
//   leads (fh_leads), quotes (fh_quotes), jobs (fh_contacts),
//   invoices (fh_invoices), clients (fh_clients), tasks (fh_job_todos),
//   teammates (the team roster), notes (fh_notes), events (fh_schedule),
//   files (fh_job_files).
// Leads, quotes, jobs and invoices are the four records of Phase 9 (D53);
// a lead, a quote or an invoice is found by its title or its client's name,
// and an invoice also by its printed number, whole or in part (nav-copy-13).
//
// All queries run in parallel; each is RLS-scoped (the supabase client
// uses the caller's JWT, so user_id filtering happens automatically via
// the policies in migrations 002 / 004 / 006 / 007).
//
// Every result row has a uniform shape so CommandPalette can render
// + navigate without per-type branching:
//   { id, kind, title, sub, status, amount, to }
//     kind:   'lead' | 'quote' | 'job' | 'invoice' | 'client' | 'task' | 'teammate' | 'note' | 'event' | 'file'
//     status: the record's status word and its chip tone, kept apart from
//             sub so a phone row can show it whole (nav-copy-13)
//     amount: the money the record shows, for roles that may see it
//     to:     internal route e.g. '/jobs/<id>' (lib/records.ts recordRoute)
//
// recentRecords() reads the records a person opened last (lib/recentRecords.ts)
// into the same shape, for the search screen and the palette to offer
// before anything is typed.
//
// Pagination: 6 rows per kind. Universal search is for jumping to a
// known item, not for browsing, go to the dedicated screen for that.

import { supabase } from './supabase.ts'
import { detailRoute, MOVED_STAGE_FILTER, stageLabel } from './stages.ts'
import { escapeLikeText, ilikeAnyOf } from './searchFilter.ts'
import { lastKnownOrg } from './orgScope.ts'
import { recordRoute } from './records.ts'
import type { PaletteJob } from './paletteActions.ts'
import { canSeeFinancials, canViewRoute, type OrgRole } from './permissions.ts'
import { moneyCents } from './format.ts'
import { invoiceNumberMatches, invoiceNumberQuery, invoiceReference } from './invoiceReference.ts'
import { timeOfDay } from './dates.ts'
import { orgMembersList, type OrgMember } from './orgApi.ts'
import type { RecentRecord } from './recentRecords.ts'
import type { ChipTone } from '../components/fh/Chip.tsx'

const PER_KIND = 6

export type SearchKind = 'lead' | 'quote' | 'job' | 'invoice' | 'client' | 'task' | 'teammate' | 'note' | 'event' | 'file'

export type SearchStatus = { label: string; tone: ChipTone }

export type SearchResult = {
  id: string
  kind: SearchKind
  title: string
  sub: string
  /** The record's status, shown as a chip beside the row, never cut off. */
  status?: SearchStatus
  /** The amount the record shows, to the cent. */
  amount?: string
  to: string
  /** Job rows only: what the command palette needs for its job actions. */
  job?: PaletteJob
}

export type SearchResults = {
  leads: SearchResult[]
  quotes: SearchResult[]
  jobs: SearchResult[]
  invoices: SearchResult[]
  clients: SearchResult[]
  tasks: SearchResult[]
  teammates: SearchResult[]
  notes: SearchResult[]
  events: SearchResult[]
  files: SearchResult[]
  total: number
}

function fmtDateShort(iso: string | null | undefined) {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

// A record's amount to the cent, the figure the record shows (formats-3).
function fmtMoney(amount: unknown) {
  const n = Number(amount || 0)
  return n ? moneyCents(n) : null
}

/** 'changes_requested' as 'Changes requested'. */
function statusWord(status: unknown) {
  const s = String(status || '').replace(/_/g, ' ').trim()
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : null
}

// The chip tone a status word travels with (Chip.tsx): green for done or
// paid, red only for late money, blue for work under way, gray otherwise.
const SUCCESS = new Set(['paid', 'approved', 'accepted', 'won', 'closed', 'done', 'completed'])
const UNDER_WAY = new Set(['sent', 'viewed', 'open', 'new', 'scheduled', 'job', 'invoice', 'partial', 'partially paid', 'in progress', 'active'])

/** A status as its chip: the word, and the tone it travels with. */
export function searchStatus(status: unknown): SearchStatus | undefined {
  const label = statusWord(status)
  if (!label) return undefined
  const key = label.toLowerCase()
  const tone: ChipTone = SUCCESS.has(key) ? 'success' : key === 'overdue' ? 'danger' : UNDER_WAY.has(key) ? 'info' : 'neutral'
  return { label, tone }
}

const NO_RESULTS: SearchResults = { leads: [], quotes: [], jobs: [], invoices: [], clients: [], tasks: [], teammates: [], notes: [], events: [], files: [], total: 0 }

// Rows from a pair of reads (by title, by client name) as one list, in
// the order they came, each row once.
function mergeRows(...lists: unknown[]): any[] {
  const rows: any[] = []
  const seen = new Set<string>()
  for (const list of lists) {
    for (const row of Array.isArray(list) ? list : []) {
      if (!row?.id || seen.has(row.id)) continue
      seen.add(row.id)
      rows.push(row)
    }
  }
  return rows.slice(0, PER_KIND)
}

function fmtDateTime(iso: string | null | undefined) {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · ${timeOfDay(d)}`
}

// Canonical stage→URL mapping lives in stages.ts (audit: 5 copies drifted).
const contactRoute = (row: any) => detailRoute(row)

const ROLE_WORDS: Record<string, string> = { owner: 'Owner', admin: 'Admin', manager: 'Manager', foreman: 'Foreman', crew: 'Crew' }

// One row of each kind. Display mappers over loosely typed rows: the
// embedded joins make the row types awkward to infer.
function leadResult(l: any): SearchResult {
  // A lead or a quote is called by its client, as its own screen is.
  return {
    id: `lead:${l.id}`,
    kind: 'lead',
    title: l.fh_clients?.name || l.title || 'Unnamed lead',
    sub: [l.fh_clients?.name ? l.title : null, 'Lead', l.job_type].filter(Boolean).join(' · '),
    status: searchStatus(l.status),
    to: recordRoute('lead', String(l.id))
  }
}

function quoteResult(qt: any): SearchResult {
  return {
    id: `quote:${qt.id}`,
    kind: 'quote',
    title: qt.fh_clients?.name || qt.title || 'Untitled quote',
    sub: [qt.fh_clients?.name ? qt.title : null, 'Quote'].filter(Boolean).join(' · '),
    status: searchStatus(qt.status),
    amount: fmtMoney(qt.amount) ?? undefined,
    to: recordRoute('quote', String(qt.id))
  }
}

function invoiceResult(inv: any, companyName: string | null): SearchResult {
  // The printed number leads the line under the title, so a search by
  // number always shows it, even where a narrow row cuts the line short.
  return {
    id: `invoice:${inv.id}`,
    kind: 'invoice',
    title: inv.title || invoiceReference(inv, companyName),
    sub: [inv.title ? invoiceReference(inv, companyName) : null, inv.fh_clients?.name].filter(Boolean).join(' · '),
    status: searchStatus(inv.status),
    amount: fmtMoney(inv.amount) ?? undefined,
    to: recordRoute('invoice', String(inv.id))
  }
}

function jobResult(j: any, showMoney: boolean): SearchResult {
  return {
    id: `job:${j.id}`,
    kind: 'job',
    title: j.name || 'Untitled',
    sub: j.job_title || j.job_type || '',
    status: j.stage ? searchStatus(stageLabel(String(j.stage))) : undefined,
    amount: showMoney ? fmtMoney(j.amount) ?? undefined : undefined,
    to: contactRoute(j),
    job: {
      id: String(j.id),
      name: j.name || 'Untitled',
      job_title: j.job_title || null,
      address: j.address || null,
      stage: String(j.stage || ''),
      phone: j.phone || null
    }
  }
}

function clientResult(c: any): SearchResult {
  // The phone first: calling is what a contractor opens a customer for.
  return {
    id: `client:${c.id}`,
    kind: 'client',
    title: c.name || 'Unnamed',
    sub: [c.company_name, c.phone || c.email, c.active_jobs_count ? `${c.active_jobs_count} active` : null].filter(Boolean).join(' · '),
    to: `/clients/${c.id}`
  }
}

function taskResult(t: any): SearchResult {
  const job = t.fh_contacts?.job_title || t.fh_contacts?.name
  return {
    id: `task:${t.id}`,
    kind: 'task',
    title: t.text || 'Untitled task',
    sub: [job, t.due_at && !t.done ? `Due ${fmtDateShort(t.due_at)}` : null].filter(Boolean).join(' · '),
    status: t.done ? { label: 'Done', tone: 'success' } : { label: 'Open', tone: 'info' },
    // A task lives on its job, where its list is.
    to: t.job_id ? `/jobs/${t.job_id}` : '/tasks'
  }
}

function teammateResult(m: OrgMember): SearchResult {
  return {
    id: `teammate:${m.user_id}`,
    kind: 'teammate',
    title: m.name || m.email || 'Teammate',
    sub: [ROLE_WORDS[m.role] || statusWord(m.role), m.name ? m.email : null].filter(Boolean).join(' · '),
    to: '/team'
  }
}

// The team roster for a company, read once and kept for five minutes so a
// search does not call the roster endpoint on every keystroke. A slow or
// refused roster leaves Team out of the results instead of holding up the
// rest, or failing the search (the endpoint answers some roles with a
// refusal by design); a refusal is kept a minute, so it is not asked again
// on every keystroke either. The limited roster the app falls back to when
// the endpoint is down has no names, so it is not searched.
const ROSTER_TTL_MS = 5 * 60_000
const ROSTER_RETRY_MS = 60_000
const ROSTER_WAIT_MS = 2_500
const rosters = new Map<string, { until: number; members: Promise<OrgMember[]> }>()

function teamRoster(key: string, orgId: string | null): Promise<OrgMember[]> {
  const kept = rosters.get(key)
  if (kept && Date.now() < kept.until) return kept.members
  const members = orgMembersList(orgId ?? undefined)
    .then((res) => (!res?.read_only && Array.isArray(res?.members) ? res.members : []))
    .catch(() => {
      rosters.set(key, { until: Date.now() + ROSTER_RETRY_MS, members: Promise.resolve([]) })
      return [] as OrgMember[]
    })
  rosters.set(key, { until: Date.now() + ROSTER_TTL_MS, members })
  return members
}

async function teammatesMatching(q: string, key: string, orgId: string | null): Promise<OrgMember[]> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<OrgMember[]>((resolve) => { timer = setTimeout(() => resolve([]), ROSTER_WAIT_MS) })
  try {
    const roster = await Promise.race([teamRoster(key, orgId), late])
    const typed = q.toLowerCase()
    return roster
      .filter((m) => !m.is_self && [m.name, m.email].some((v) => typeof v === 'string' && v.toLowerCase().includes(typed)))
      .slice(0, PER_KIND)
  } finally {
    clearTimeout(timer)
  }
}

/** Forget the kept rosters (sign out, and the tests). */
export function clearSearchRosters() {
  rosters.clear()
}

const LEAD_COLUMNS = 'id, title, status, job_type, follow_up_on, client_id'
const QUOTE_COLUMNS = 'id, title, status, amount, client_id'
const INVOICE_COLUMNS = 'id, title, status, amount, sequence_number, client_id, contact_id'
const jobColumns = (showMoney: boolean) => `id, name, job_title, job_type, stage, phone, address${showMoney ? ', amount' : ''}`
const CLIENT_COLUMNS = 'id, name, company_name, phone, email, active_jobs_count'

// Search the active company's book, like every list screen does
// (lib/orgScope.ts), so teammates' jobs, clients, events and files show
// up. Notes stay personal, matching the Notes screen. Without a known
// company, fall back to the caller's own rows.
function scopeFor(userId: string, orgId: string | null | undefined) {
  const scopeOrg = orgId === undefined ? (lastKnownOrg(userId) ?? null) : orgId
  const scoped = <Q extends { eq(column: string, value: string): Q }>(builder: Q): Q =>
    scopeOrg ? builder.eq('org_id', scopeOrg) : builder.eq('user_id', userId)
  return { scopeOrg, scoped }
}

export async function universalSearch(
  query: string | null | undefined,
  userId: string | undefined,
  orgId?: string | null,
  role: OrgRole | null = null,
  /** The company the invoices are printed under, for their numbers (formats-1). */
  companyName: string | null = null,
): Promise<SearchResults> {
  const q = String(query || '').trim()
  if (!q || !userId || !role) return NO_RESULTS
  // Match navigation permissions before issuing a query. RLS remains the
  // server boundary; field-role search must also omit prices and dead links.
  const showMoney = canSeeFinancials(role)
  const skipped = { data: [], error: null }
  const { scopeOrg, scoped } = scopeFor(userId, orgId)

  // Single column filters take the pattern as is; the or() filters below
  // go through ilikeAnyOf, which quotes it (commas and parentheses are
  // or() syntax, so "Smith, John" or "(615) 555-0101" broke them).
  const like = `%${escapeLikeText(q)}%`

  // A lead, a quote or an invoice by its own title, and again by its
  // client's name through the embedded client (an inner join, so only the
  // matching clients' rows come back). PostgREST takes an embedded column
  // in its own filter, not inside or(), hence two reads per table.
  const byTitle = (table: 'fh_leads' | 'fh_quotes' | 'fh_invoices', columns: string) =>
    scoped(supabase.from(table).select(`${columns}, fh_clients!${table}_client_id_fkey(name)`))
      .ilike('title', like)
      .order('updated_at', { ascending: false })
      .limit(PER_KIND)
  const byClient = (table: 'fh_leads' | 'fh_quotes' | 'fh_invoices', columns: string) =>
    scoped(supabase.from(table).select(`${columns}, fh_clients!${table}_client_id_fkey!inner(name)`))
      .ilike('fh_clients.name', like)
      .order('updated_at', { ascending: false })
      .limit(PER_KIND)
  // A typed invoice number, whole or in part (PCC-2D3E-01, 2D3E-01, pcc
  // 2d3e 01), finds the invoice it names: the invoices with the sequences
  // it may end in, kept when their printed number holds what was typed
  // (formats-1, nav-copy-13). The number is printed, not stored, so this
  // is the one comparison made here rather than on the server.
  const typedNumber = invoiceNumberQuery(q)
  const byNumber = typedNumber
    ? scoped(supabase.from('fh_invoices').select(`${INVOICE_COLUMNS}, fh_clients!fh_invoices_client_id_fkey(name)`))
      .in('sequence_number', typedNumber.sequences)
      .order('updated_at', { ascending: false })
      .limit(200)
    : skipped

  // Parallel, independent queries, no transactional concern.
  // Each .or() searches the most useful columns for that table.
  // Every query carries an explicit company (or owner) filter as defense
  // in depth alongside RLS.
  const [
    jobsRes, clientsRes, notesRes, eventsRes, filesRes,
    leadsByTitle, leadsByClient, quotesByTitle, quotesByClient, invoicesByTitle, invoicesByClient, invoicesByNumber,
    tasksRes, teammates
  ] = await Promise.all([
    scoped(supabase
      .from('fh_contacts')
      .select(jobColumns(showMoney)))
      .not('stage', 'in', MOVED_STAGE_FILTER)
      .or(ilikeAnyOf(['name', 'job_title', 'job_type', 'phone', 'email', 'address'], q))
      .order('updated_at', { ascending: false })
      .limit(PER_KIND),

    canViewRoute(role, '/clients') ? scoped(supabase
      .from('fh_clients')
      .select(CLIENT_COLUMNS))
      .or(ilikeAnyOf(['name', 'company_name', 'phone', 'email'], q))
      .order('last_activity_at', { ascending: false, nullsFirst: false })
      .limit(PER_KIND) : skipped,

    supabase
      .from('fh_notes')
      .select('id, text, contact_id, created_at, fh_contacts(name)')
      .eq('user_id', userId)
      .ilike('text', like)
      .order('created_at', { ascending: false })
      .limit(PER_KIND),

    scoped(supabase
      .from('fh_schedule')
      .select('id, title, start_at, contact_id, fh_contacts(name)'))
      .ilike('title', like)
      .order('start_at', { ascending: false })
      .limit(PER_KIND),

    scoped(supabase
      .from('fh_job_files')
      .select('id, filename, kind, job_id, fh_contacts(name)'))
      .ilike('filename', like)
      .order('uploaded_at', { ascending: false })
      .limit(PER_KIND),

    canViewRoute(role, '/leads') ? byTitle('fh_leads', LEAD_COLUMNS) : skipped,
    canViewRoute(role, '/leads') ? byClient('fh_leads', LEAD_COLUMNS) : skipped,
    canViewRoute(role, '/quotes') ? byTitle('fh_quotes', QUOTE_COLUMNS) : skipped,
    canViewRoute(role, '/quotes') ? byClient('fh_quotes', QUOTE_COLUMNS) : skipped,
    canViewRoute(role, '/invoices') ? byTitle('fh_invoices', INVOICE_COLUMNS) : skipped,
    canViewRoute(role, '/invoices') ? byClient('fh_invoices', INVOICE_COLUMNS) : skipped,
    canViewRoute(role, '/invoices') ? byNumber : skipped,

    // Open tasks first, then by due date, as the Tasks screen lists them.
    canViewRoute(role, '/tasks') ? scoped(supabase
      .from('fh_job_todos')
      .select('id, text, job_id, done, due_at, fh_contacts(name, job_title)'))
      .ilike('text', like)
      .order('done', { ascending: true })
      .order('due_at', { ascending: true, nullsFirst: false })
      .limit(PER_KIND) : skipped,

    canViewRoute(role, '/team') ? teammatesMatching(q, scopeOrg ?? `user:${userId}`, scopeOrg) : Promise.resolve([] as OrgMember[])
  ])

  // A failed group used to come back as an empty list, so a broken query
  // read as "Nothing matched". Fail the whole search instead and let the
  // palette show its error state.
  const failed = [
    jobsRes, clientsRes, notesRes, eventsRes, filesRes,
    leadsByTitle, leadsByClient, quotesByTitle, quotesByClient, invoicesByTitle, invoicesByClient, invoicesByNumber, tasksRes
  ].find((r) => r.error)
  if (failed?.error) {
    console.warn('[fieldhorse] universal search failed', failed.error)
    throw new Error("Search isn't working right now. Check your connection and try again.")
  }

  // The embedded fh_contacts join makes the row types awkward to infer;
  // these are display mappers, so we read the rows loosely.
  const asRows = (d: unknown): any[] => (Array.isArray(d) ? d : [])

  const leads = mergeRows(leadsByTitle.data, leadsByClient.data).map(leadResult)
  const quotes = mergeRows(quotesByTitle.data, quotesByClient.data).map(quoteResult)
  const numbered = typedNumber
    ? asRows(invoicesByNumber.data).filter((inv) => invoiceNumberMatches(invoiceReference(inv, companyName), typedNumber.needle))
    : []
  const invoices = mergeRows(numbered, invoicesByTitle.data, invoicesByClient.data).map((inv) => invoiceResult(inv, companyName))
  const jobs = asRows(jobsRes.data).map((j) => jobResult(j, showMoney))
  const clients = asRows(clientsRes.data).map(clientResult)
  const tasks = asRows(tasksRes.data).map(taskResult)
  const team = teammates.map(teammateResult)
  const notes: SearchResult[] = asRows(notesRes.data).map((n) => ({
    id: `note:${n.id}`,
    kind: 'note',
    title: (n.text || '').slice(0, 80) || 'Untitled note',
    sub: [n.fh_contacts?.name, fmtDateShort(n.created_at)].filter(Boolean).join(' · '),
    // Deep-link a note to its job (where it actually lives) instead of
    // always dumping the user on the generic /notes list.
    to: n.contact_id ? `/jobs/${n.contact_id}` : '/notes'
  }))
  const events: SearchResult[] = asRows(eventsRes.data).map((e) => ({
    id: `event:${e.id}`,
    kind: 'event',
    title: e.title || 'Untitled visit',
    sub: [fmtDateTime(e.start_at), e.fh_contacts?.name].filter(Boolean).join(' · '),
    to: e.contact_id ? `/jobs/${e.contact_id}` : '/schedule'
  }))
  const files: SearchResult[] = asRows(filesRes.data).map((f) => ({
    id: `file:${f.id}`,
    kind: 'file',
    title: f.filename,
    sub: [f.kind === 'photo' ? 'Photo' : 'File', f.fh_contacts?.name].filter(Boolean).join(' · '),
    // A file lives on a job; an orphan (no job_id) shouldn't dump you on
    // Home, send it to the Jobs list instead.
    to: f.job_id ? `/jobs/${f.job_id}` : '/jobs'
  }))

  const total = leads.length + quotes.length + jobs.length + invoices.length + clients.length + tasks.length + team.length + notes.length + events.length + files.length
  return { leads, quotes, jobs, invoices, clients, tasks, teammates: team, notes, events, files, total }
}

/**
 * The records a person opened last (lib/recentRecords.ts), read again so
 * each shows its current name and status, in the order they were opened.
 * A record that is gone, belongs to another company or is out of this
 * role's reach is left out, and so is a kind whose read fails: this list
 * is a shortcut, never an error.
 */
export async function recentRecords(
  entries: RecentRecord[],
  userId: string | undefined,
  orgId: string | null | undefined,
  role: OrgRole | null,
  companyName: string | null = null,
  limit = 5,
): Promise<SearchResult[]> {
  if (!userId || !role || !entries.length) return []
  const showMoney = canSeeFinancials(role)
  const { scoped } = scopeFor(userId, orgId)
  const ids = (kind: RecentRecord['kind']) => entries.filter((e) => e.kind === kind).map((e) => e.id)
  const read = async (kind: RecentRecord['kind'], route: string, build: (list: string[]) => PromiseLike<{ data: unknown; error: unknown }>) => {
    const list = ids(kind)
    if (!list.length || !canViewRoute(role, route)) return []
    try {
      const { data, error } = await build(list)
      return error || !Array.isArray(data) ? [] : data
    } catch {
      return []
    }
  }
  const [jobs, leads, quotes, invoices, clients] = await Promise.all([
    read('job', '/jobs', (list) => scoped(supabase.from('fh_contacts').select(jobColumns(showMoney))).not('stage', 'in', MOVED_STAGE_FILTER).in('id', list).limit(list.length)),
    read('lead', '/leads', (list) => scoped(supabase.from('fh_leads').select(`${LEAD_COLUMNS}, fh_clients!fh_leads_client_id_fkey(name)`)).in('id', list).limit(list.length)),
    read('quote', '/quotes', (list) => scoped(supabase.from('fh_quotes').select(`${QUOTE_COLUMNS}, fh_clients!fh_quotes_client_id_fkey(name)`)).in('id', list).limit(list.length)),
    read('invoice', '/invoices', (list) => scoped(supabase.from('fh_invoices').select(`${INVOICE_COLUMNS}, fh_clients!fh_invoices_client_id_fkey(name)`)).in('id', list).limit(list.length)),
    read('client', '/clients/:id', (list) => scoped(supabase.from('fh_clients').select(CLIENT_COLUMNS)).in('id', list).limit(list.length)),
  ])
  const found = new Map<string, SearchResult>()
  for (const row of jobs as any[]) found.set(`job:${row.id}`, jobResult(row, showMoney))
  for (const row of leads as any[]) found.set(`lead:${row.id}`, leadResult(row))
  for (const row of quotes as any[]) found.set(`quote:${row.id}`, quoteResult(row))
  for (const row of invoices as any[]) found.set(`invoice:${row.id}`, invoiceResult(row, companyName))
  for (const row of clients as any[]) found.set(`client:${row.id}`, clientResult(row))
  return entries
    .map((e) => found.get(`${e.kind}:${e.id}`))
    .filter((r): r is SearchResult => Boolean(r))
    .slice(0, limit)
}
