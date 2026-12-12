// SnowClientsBuild, desktop /clients in the Build direction.
//
// Drop-in for SnowClients at >=900px. Same props, same handlers.
// Treats clients as a relationship desk, not a contact list.
//
// Table logic runs on TanStack Table (headless): sortable columns +
// a real CSV export of the current view. Search/filter stay upstream
// in the parent screen (the topbar input drives `filtered`).

import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useHistoryEntryState } from '../../lib/useHistoryEntryState.ts'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Bell,
  ChevronRight,
  FileDown,
  Search,
  Plus,
  AlertTriangle,
  Briefcase,
} from 'lucide-react'
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  createColumnHelper,
} from '@tanstack/react-table'
import type { SortingState } from '@tanstack/react-table'
import { countNoun, moneyCents, moneyFull } from '../../lib/format.ts'
import { touchedRecently, type ClientStatus } from '../../lib/clientStatus.ts'
import { buildCsv, downloadCsv } from '../../lib/csv.ts'
import { toYmd } from '../../lib/dates.ts'
import MiniMetric from '../MiniMetric.tsx'
import LoadingValue from '../LoadingValue.tsx'
import TopbarWeather from './TopbarWeather.tsx'
import { Button, EmptyState } from '../fh'
import './clients-desktop.css'

type Rollup = {
  activeCount: number
  outstanding: number
  lifetime: number
}

type Props = {
  rows: any[]
  filtered: any[]
  loading: boolean
  q: string
  setQ: (s: string) => void
  filter: string
  setFilter: (s: any) => void
  filterCounts: { all: number; active: number; recent: number }
  rollupFor: (id: string) => Rollup
  /** The word beside the customer and their last touch, by the customer
   *  page's own rule (lib/clientStatus.ts, flows-sales-21). */
  statusFor: (id: string) => ClientStatus
  jobs?: any[]
  screenStats: { outstanding: number; activeAccounts: number; owesAccounts: number }
  topClientId?: string | null
  totalLifetime?: number
  duplicateClusters?: any[]
  duplicateCount: number
  onNewClient: () => void
}

// A cell with nothing in it says so, to the eye and to a screen reader,
// instead of holding a blank (a11y-11).
function relTime(iso: any) {
  if (!iso) return 'None yet'
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return 'None yet'
  const diff = Date.now() - t
  if (diff < 60_000) return 'just now'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d ago`
  // An older touch names its year, so last October never reads as this one.
  const sameYear = new Date(t).getFullYear() === new Date().getFullYear()
  return new Date(iso).toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' })
}

const FILTERS: { key: string; label: string }[] = [
  { key: 'all',    label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'recent', label: 'Recent' },
]

// What the Book of business line calls the clients a filter shows:
// "12 clients", "5 active clients", "1 recent client".
const BOOK_NOUN: Record<string, string> = {
  all: 'customer',
  active: 'active customer',
  recent: 'recent customer',
}

// One enriched row per client, rollup + status derived once so the
// sort accessors and the render read the same values.
type ClientRow = {
  client: any
  status: { label: string | null; tone: string; rank: number }
  lastTouch: number
  outstanding: number
  activeCount: number
  nextAction: string
}

// The Status column sorts from no word, through gone quiet, to work under way.
const STATUS_RANK: Record<string, number> = { Inactive: 1, Cooling: 2, Lead: 3, 'Quote out': 4, Active: 5 }

const columnHelper = createColumnHelper<ClientRow>()

const COLUMNS = [
  // Text columns name their sort: left to guess, TanStack only looks past
  // the first ten rows and sorts a short list with case (Zed before alpha).
  columnHelper.accessor((r) => r.client.name || 'Unnamed', { id: 'name', header: 'Customer', sortingFn: 'text' }),
  columnHelper.accessor((r) => r.status.rank, { id: 'status', header: 'Status' }),
  columnHelper.accessor((r) => r.lastTouch, { id: 'last', header: 'Last touch' }),
  columnHelper.accessor((r) => r.outstanding, { id: 'outstanding', header: 'Contract balance' }),
  columnHelper.accessor((r) => r.activeCount, { id: 'active', header: 'Active work' }),
  columnHelper.accessor((r) => r.nextAction, { id: 'next', header: 'Next action', sortingFn: 'text' }),
]

function toCsv(rows: ClientRow[]): string {
  return buildCsv(
    ['Customer', 'Status', 'Last activity', 'Contract balance', 'Active work', 'Next action', 'Phone', 'Email'],
    rows.map((r) => [
      r.client.name || 'Unnamed',
      r.status.label ?? '',
      // The local day the app shows, not the UTC day (formats-14).
      r.lastTouch ? toYmd(new Date(r.lastTouch)) : '',
      r.outstanding.toFixed(2),
      r.activeCount,
      r.nextAction,
      r.client.phone || '',
      r.client.email || '',
    ])
  )
}

const DEFAULT_SORT: SortingState = []
const validSort = (value: unknown): value is SortingState => Array.isArray(value) && value.length <= 6 && value.every(item =>
  item && ['name', 'status', 'last', 'outstanding', 'active', 'next'].includes(item.id) && typeof item.desc === 'boolean')
const validWindow = (value: unknown): value is { key: string; count: number } => !!value && typeof value === 'object' &&
  typeof (value as { key?: unknown }).key === 'string' && Number.isInteger((value as { count?: unknown }).count) &&
  Number((value as { count?: unknown }).count) >= 60 && Number((value as { count?: unknown }).count) <= 100_000

export default function SnowClientsBuild(props: Props) {
  const {
    rows, filtered, loading, q, setQ, filter, setFilter, filterCounts,
    rollupFor, statusFor, screenStats, totalLifetime,
    duplicateCount, onNewClient,
  } = props

  // Derived right-rail metrics, memoized so they don't re-scan the whole
  // roster (with a Date parse per row) on every unrelated re-render.
  const { newThisMonth, needsFollowUp } = useMemo(() => {
    const now = Date.now()
    const cutoff30 = now - 30 * 24 * 60 * 60 * 1000
    let fresh = 0
    let cooling = 0
    for (const r of rows) {
      const created = new Date(r.created_at || 0).getTime()
      if (Number.isFinite(created) && created >= cutoff30) fresh += 1
      // Open work whose last touch is known and over 30 days old. A
      // customer with no date at all is not counted.
      const { lastTouch } = statusFor(r.id)
      if (lastTouch !== null && !touchedRecently(lastTouch, now) && rollupFor(r.id).activeCount > 0) cooling += 1
    }
    return { newThisMonth: fresh, needsFollowUp: cooling }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, rollupFor, statusFor])

  // Enrich once per (filtered|rollup) change; TanStack sorts over this.
  const enriched: ClientRow[] = useMemo(() => filtered.map((r: any) => {
    const ro = rollupFor(r.id)
    // The same word and date as the customer's own page, never Dormant
    // for a person who called today (flows-sales-21).
    const known = statusFor(r.id)
    const lastTouch = known.lastTouch ?? 0
    const stale = known.lastTouch !== null && !touchedRecently(known.lastTouch)
    const isActive = ro.activeCount > 0
    const status = { label: known.label, tone: known.tone, rank: known.label ? STATUS_RANK[known.label] ?? 0 : 0 }
    const nextAction = ro.outstanding > 0 ? 'Review balance' : stale && isActive ? 'Follow up' : isActive ? 'Active work' : 'Contact again'
    return { client: r, status, lastTouch, outstanding: ro.outstanding, activeCount: ro.activeCount, nextAction }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [filtered, rollupFor, statusFor])

  // Kept by page, not by search: typing in the search must not drop the sort.
  const [sorting, setSorting] = useHistoryEntryState('clients:sorting', DEFAULT_SORT, validSort, 'path')
  const table = useReactTable({
    data: enriched,
    columns: COLUMNS,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })
  const viewRows = table.getRowModel().rows
  const viewKey = JSON.stringify([q, filter, sorting])
  const initialWindow = useMemo(() => ({ key: viewKey, count: 60 }), [viewKey])
  const [renderWindow, setRenderWindow] = useHistoryEntryState('clients:window', initialWindow, validWindow)
  const visibleCount = renderWindow.key === viewKey ? renderWindow.count : 60
  const visibleRows = viewRows.slice(0, visibleCount)

  // The Book of business line counts the same clients twice: those the
  // search and filter show, then how many of those have open jobs.
  const openInView = enriched.filter((r) => r.activeCount > 0).length
  // While the book loads, a skeleton stands in each count's place.
  const pending = (label: string, width = 56) => <LoadingValue label={label} width={width} height={20} />
  const railPending = <strong>{pending('Loading', 64)}</strong>

  // A screen reader hears how many customers match a search, or that none
  // do, through one line that is always in the page, in the phone list's
  // words (a11y-8). The visible count line below is not read out as well.
  const query = q.trim()
  const searchStatus = !query || loading ? ''
    : viewRows.length > 0 ? `${viewRows.length} ${countNoun(viewRows.length, 'customer')} matching your search`
    : `No customers match "${query}".`

  function exportCsv() {
    downloadCsv('fieldhorse-customers.csv', toCsv(viewRows.map((r) => r.original)))
  }

  return (
    <div className="fh-build-page fh-client-index" data-build-screen="SnowClientsBuild">
      <header className="fh-build-topbar">
        <div className="fh-build-search">
          <Search size={14} />
          <input
            className="fh-build-search__input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search customers..."
            aria-label="Search customers"
            data-focus-key="customer-search"
          />
        </div>
        <div className="fh-build-topbar__meta">
          <span>
            {loading
              ? <LoadingValue label="Loading your customers" width={96} height={12} />
              : `${rows.length.toLocaleString()} ${countNoun(rows.length, 'customer')} on file`}
          </span>
          <TopbarWeather lead />
        </div>
        <button className="fh-build-icon-btn" type="button" onClick={() => window.dispatchEvent(new CustomEvent('fh:navigate', { detail: { to: '/activity' } }))} aria-label="Open activity" title="Activity"><Bell size={16} /></button>
        <button className="fh-build-new-btn" type="button" onClick={onNewClient}>
          <Plus size={15} /> New customer
        </button>
      </header>

      <div className="fh-build-main">
        <section className="fh-build-hero-row fh-build-hero-row--page">
          {/* The title stands alone, as on Jobs and Today: no kicker. */}
          <div>
            <h1 className="fh-build-title">Customers</h1>
          </div>

          {/* One filter control per screen: the counted pill row below
              is the filter. This card used to duplicate it with a
              second All/Active/Recent segmented control (UI audit #29). */}
          <div className="fh-build-focus">
            <div className="fh-build-eyebrow">In view</div>
            <p>
              {loading ? (
                <LoadingValue label="Loading your customers" width={200} height={14} />
              ) : (
                <>
                  {filtered.length.toLocaleString()} {countNoun(filtered.length, BOOK_NOUN[filter] ?? 'customer')} ·
                  {' '}{openInView.toLocaleString()} with active work
                </>
              )}
            </p>
          </div>

          <div className="fh-build-mini-grid">
            <MiniMetric label="Total customers" value={loading ? pending('Loading total customers') : rows.length.toLocaleString()} />
            <MiniMetric label="Active customers" value={loading ? pending('Loading active customers') : String(screenStats.activeAccounts)} accent />
            <MiniMetric label="Contract balance" value={loading ? pending('Loading outstanding', 72) : moneyCents(screenStats.outstanding)} tone={screenStats.outstanding > 0 ? 'warn' : undefined} />
            <MiniMetric label="Needs follow up" value={loading ? pending('Loading follow ups') : String(needsFollowUp)} tone={needsFollowUp > 0 ? 'warn' : undefined} />
          </div>
        </section>

        {/* Reviewing duplicates is its own screen (D57), so this is a link. */}
        {duplicateCount > 0 && (
          <Link className="fh-build-banner is-warn" to="/clients/merge">
            <AlertTriangle size={14} />
            <span><strong>{duplicateCount}</strong> potential duplicate{duplicateCount === 1 ? '' : 's'} detected</span>
            <span className="fh-build-banner__cta">Review →</span>
          </Link>
        )}

        <p className="fhc-vh" role="status">{searchStatus}</p>

        <div className="fh-build-filterbar">
          {FILTERS.map((f) => {
            const count = (filterCounts as any)[f.key] ?? 0
            const active = filter === f.key
            return (
              <button
                key={f.key}
                type="button"
                className={`fh-build-pill${active ? ' is-active' : ''}`}
                onClick={() => setFilter(f.key)}
                aria-pressed={active}
              >
                {f.label}
                {!loading && <span className="fh-build-pill__count">{count}</span>}
              </button>
            )
          })}
        </div>

        <section className="fh-build-content-grid fh-build-content-grid--clients">
          <section className="fh-build-card fh-build-table fh-build-clients-table">
            <header className="fh-build-card-head">
              <div className="fh-build-eyebrow">{loading ? 'All customers' : <>All customers · {filtered.length.toLocaleString()}</>}</div>
              <button type="button" onClick={exportCsv} disabled={loading || viewRows.length === 0}>
                <FileDown size={12} aria-hidden="true" /> Export CSV
              </button>
            </header>

            {/* A table to a screen reader as well as to the eye (a11y-11): a
                header row whose column headers are named for their column and
                say how they are sorted (aria-sort), and a row per customer
                whose cells read in order, with one link, the name. The link's
                box covers the whole row, so a click anywhere on it, Command
                click and a middle click included, opens the customer as any
                link does (craft-wide-10). */}
            <div role="table" aria-label="Customers">
            <div role="row" className="fh-build-table__head is-clients">
              {table.getFlatHeaders().map((header) => {
                const dir = header.column.getIsSorted()
                return (
                  <span key={header.id} role="columnheader" aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : undefined}>
                    <button
                      type="button"
                      className={`fh-build-sort${dir ? ' is-sorted' : ''}`}
                      onClick={header.column.getToggleSortingHandler()}
                    >
                      {String(header.column.columnDef.header)}
                      {dir === 'asc' ? <ArrowUp size={10} aria-hidden="true" /> : dir === 'desc' ? <ArrowDown size={10} aria-hidden="true" /> : <ArrowUpDown size={10} aria-hidden="true" className="fh-build-sort__hint" />}
                    </button>
                  </span>
                )
              })}
              <span aria-hidden="true" />
            </div>
            {!loading && visibleRows.map((tr) => {
              const { client: r, status, lastTouch, outstanding, activeCount, nextAction } = tr.original
              return (
                <div
                  key={r.id}
                  role="row"
                  className="fh-build-table__row is-clients"
                >
                  <span role="cell" className="fh-build-truncate">
                    <Link to={`/clients/${encodeURIComponent(r.id)}`} className="fh-build-row-link" title={r.name}><strong>{r.name || 'Unnamed'}</strong></Link>
                  </span>
                  {/* No word is claimed, as on the customer page: the cell
                      stays empty to the eye and says so to a screen reader. */}
                  <span role="cell" className={status.label ? `fh-build-dot is-${status.tone}` : undefined}>{status.label ?? <span className="fhc-vh">No status</span>}</span>
                  <span role="cell" className="fh-build-rel">{relTime(lastTouch)}</span>
                  {/* Numbers in ink: a balance is not a warning (clients-desktop.css). */}
                  <span role="cell" className={`fh-build-num fh-build-balance${outstanding > 0 ? '' : ' is-none'}`}>
                    {outstanding > 0 ? moneyFull(outstanding) : 'None'}
                  </span>
                  <span role="cell" className="fh-build-num">{activeCount}</span>
                  <span role="cell" className="fh-build-truncate fh-build-rel">{nextAction}</span>
                  <ChevronRight size={13} aria-hidden="true" />
                </div>
              )
            })}
            </div>

            {/* What stands in for the rows sits after the table, so the table
                holds only its header and its rows. */}
            {loading && (
              <div className="fh-build-table__empty">Loading customers…</div>
            )}
            {/* No clients at all is not a filter result: say what goes here. */}
            {!loading && rows.length === 0 && (
              <EmptyState
                icon={Briefcase}
                title="No customers yet."
                sub="A customer is the person you work for. Bills get sent to them, jobs roll up to them."
                action={<Button variant="primary" size="md" onClick={onNewClient}>Add your first customer</Button>}
              />
            )}
            {!loading && rows.length > 0 && viewRows.length === 0 && (
              <div className="fh-build-table__empty">No customers match. <button type="button" className="fh-build-inline-link" onClick={onNewClient}>+ New customer</button>.</div>
            )}

            {!loading && viewRows.length > 0 && (
              <div className="fh-build-table__more">
                <p>Showing {visibleRows.length.toLocaleString()} of {viewRows.length.toLocaleString()} {countNoun(viewRows.length, 'customer')}.</p>
                {visibleRows.length < viewRows.length && <button type="button" className="fh-build-secondary-btn"
                  onClick={() => setRenderWindow({ key: viewKey, count: visibleCount + 60 })}
                  style={{ minHeight: 44 }}>Load more customers</button>}
              </div>
            )}
          </section>

          <aside className="fh-build-rail fh-build-rail--page">
            <section className="fh-build-rail-card">
              <div className="fh-build-eyebrow">Total customers</div>
              {loading ? railPending : (
                <>
                  <strong>{rows.length.toLocaleString()}</strong>
                  <span>{countNoun(rows.length, 'person or company', 'people and companies')}</span>
                </>
              )}
            </section>

            <section className="fh-build-rail-card">
              <div className="fh-build-eyebrow">Active customers</div>
              {loading ? railPending : (
                <>
                  <strong>{screenStats.activeAccounts}</strong>
                  <span>with active work</span>
                </>
              )}
            </section>

            <section className="fh-build-rail-card">
              <div className="fh-build-eyebrow">Needs follow up</div>
              {loading ? railPending : (
                <>
                  <strong style={{ color: needsFollowUp > 0 ? 'var(--v3-primary-text)' : undefined }}>{needsFollowUp}</strong>
                  <span>cooled 30+ days</span>
                  {needsFollowUp > 0 && <div className="fh-build-spark is-gold" />}
                </>
              )}
            </section>

            <section className="fh-build-rail-card">
              <div className="fh-build-eyebrow">Lifetime value</div>
              {loading ? railPending : (
                <>
                  <strong>{moneyCents(totalLifetime || 0)}</strong>
                  <span>booked revenue all time</span>
                </>
              )}
            </section>

            <section className="fh-build-rail-card">
              <div className="fh-build-eyebrow">New this month</div>
              {loading ? railPending : (
                <>
                  <strong>{newThisMonth}</strong>
                  <span>added in last 30d</span>
                  {newThisMonth > 0 && (
                    <div className="fh-build-rail-card__spark">
                      <ArrowUpRight size={14} />
                      <span>growing</span>
                    </div>
                  )}
                </>
              )}
            </section>
          </aside>
        </section>
      </div>
    </div>
  )
}

