import WorkspaceHelp from '../components/experience/WorkspaceHelp.tsx'
import { phoneMatches } from '../lib/searchFilter.ts'
import { lazy, Suspense, useCallback, useId, useMemo } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, AlertTriangle, Phone, SearchX, Users } from 'lucide-react'
import { hapticTap, hapticMedium } from '../lib/haptics.ts'
import DataErrorState from '../components/DataErrorState.tsx'
import LoadingValue from '../components/LoadingValue.tsx'
import { useHistoryEntryState } from '../lib/useHistoryEntryState.ts'
import { useAuth } from '../contexts/AuthContext.tsx'
import { useClientsBundle, useInvalidateClients } from '../lib/queries.ts'
import { rollupByClient } from '../lib/rollups.ts'
import { findDuplicateClusters, loadNotDuplicates } from '../lib/clientMerge.ts'
import { rosterStatus, touchedRecently, type ClientStatus } from '../lib/clientStatus.ts'
import { Button, EmptyState, Field, IconButton, PageHeader, Row, SkeletonRows, Tabs, tabId } from '../components/fh'
const SnowClients = lazy(() => import('../components/desktop/SnowClientsBuild.tsx'))
import { useMediaQuery } from '../lib/useMediaQuery.ts'
import { keepFocusOnRetry } from '../lib/retryFocus.ts'
import { countNoun, moneyCents } from '../lib/format.ts'
import { useFitWidth } from '../lib/useFitWidth.ts'
import './customers.css'

// A customer's money to the cent, never "$12K" (formats-4).
const money = moneyCents

// A customer the list has no records for yet: no word, no date.
const NO_STATUS: ClientStatus = { label: null, tone: 'neutral', lastTouch: null }

const validWindow = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 40 && Number(value) <= 100_000

export default function Clients() {
  const { user } = useAuth()
  const navigate = useNavigate()
  // isPending, not isLoading: the read waits for the company scope first,
  // and that wait is loading too, never "$0" over "0 accounts".
  const { data: bundle, isPending: loading, isError } = useClientsBundle(user?.id)
  const rows = useMemo(() => bundle?.clients ?? [], [bundle?.clients])
  const invalidateClients = useInvalidateClients()
  // Filter lives in the URL (?filter=) so it survives refresh and is
  // shareable, like the deal-page tabs already are (UI audit #30).
  const [searchParams, setSearchParams] = useSearchParams()
  const q = searchParams.get('q') || ''
  const setQ = (value: string) => {
    // History updates before the router renders. Read it so clearing a
    // search immediately after selecting a filter preserves that filter.
    const next = new URLSearchParams(window.location.search)
    if (value) next.set('q', value)
    else next.delete('q')
    setSearchParams(next, { replace: true })
  }
  const urlFilter = searchParams.get('filter')
  const filter = urlFilter === 'active' || urlFilter === 'recent' ? urlFilter : 'all'
  const setFilter = (next: string) => {
    const sp = new URLSearchParams(window.location.search)
    if (next === 'all') sp.delete('filter')
    else sp.set('filter', next)
    setSearchParams(sp, { replace: true })
  }
  // New customer is a full screen (SPEC D57); nothing opens over the list.
  const openNew = () => navigate('/clients/new')

  // Rollups computed live from jobs + payments instead of trusting the
  // stale fh_clients.total_lifetime_value / active_jobs_count columns.
  // Single source of truth shared with Client detail (rollups.ts).
  // Both come from the same Query bundle as the client roster.
  const jobs = useMemo(() => bundle?.jobs ?? [], [bundle?.jobs])
  const leads = useMemo(() => bundle?.leads ?? [], [bundle?.leads])
  const quotes = useMemo(() => bundle?.quotes ?? [], [bundle?.quotes])
  const payments = useMemo(() => bundle?.payments ?? [], [bundle?.payments])
  const changeOrders = useMemo(() => bundle?.changeOrders ?? [], [bundle?.changeOrders])

  // After a save/merge, invalidate the clients query so the list +
  // rollups refresh. Replaces the old load() refetch.
  const load = invalidateClients

  // Map<client_id, { lifetime, outstanding, activeCount, ... }>, built
  // once per (jobs|payments) change. Per-row lookup is O(1).
  // Leads and quotes are their own records (D53): an open lead or an open
  // quote that has not become a job keeps the client active too.
  const rollupMap = useMemo(() => {
    const map = rollupByClient(jobs, payments, changeOrders)
    const bump = (clientId: string | null | undefined) => {
      if (!clientId) return
      const r = map.get(clientId) || { lifetime: 0, outstanding: 0, activeCount: 0, wonCount: 0, paidTotal: 0 }
      map.set(clientId, { ...r, activeCount: r.activeCount + 1 })
    }
    for (const l of leads) if (l.status === 'open') bump(l.client_id)
    for (const q of quotes) if (['draft', 'sent', 'viewed', 'changes_requested', 'approved'].includes(q.status) && !q.job_id) bump(q.client_id)
    return map
  }, [jobs, leads, quotes, payments, changeOrders])

  // The word beside each customer and their last touch, by the same rule as
  // the customer page, from every record the list holds: their work, and
  // texts, calls, emails, invoices and notes in the last 30 days. Recent,
  // the follow up count, each row's date and the desktop Status column all
  // read it, so a person who called today is never Dormant or Inactive here
  // while their page says otherwise (flows-sales-21).
  const statuses = useMemo(
    () => rosterStatus({ clients: rows, jobs, leads, quotes, payments, recent: bundle?.recent }),
    [rows, jobs, leads, quotes, payments, bundle?.recent]
  )
  const statusFor = useCallback((clientId: string) => statuses.get(clientId) ?? NO_STATUS, [statuses])

  // Duplicate detection, runs every time the client roster changes.
  // Match policy lives in lib/clientMerge.ts (phone or email normalized).
  // Pairs the operator marked as different clients on the merge screen
  // stop being flagged (remembered on this device).
  const notDuplicates = useMemo(() => loadNotDuplicates(user?.id), [user?.id])
  const duplicateClusters = useMemo(() => findDuplicateClusters(rows, notDuplicates), [rows, notDuplicates])
  const duplicateCount = useMemo(
    () => duplicateClusters.reduce((s, c) => s + c.members.length, 0),
    [duplicateClusters]
  )

  // Stable identity (keyed on rollupMap) so it can be a dependency of the
  // desktop table's `enriched` useMemo without busting it every render.
  const rollupFor = useCallback((clientId: any) => {
    return rollupMap.get(clientId) || { lifetime: 0, outstanding: 0, activeCount: 0, wonCount: 0, paidTotal: 0 }
  }, [rollupMap])

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    let base = rows
    if (filter === 'active') base = base.filter((r) => rollupFor(r.id).activeCount > 0)
    if (filter === 'recent') {
      const now = Date.now()
      base = base.filter((r) => touchedRecently(statusFor(r.id).lastTouch, now))
    }
    if (!needle) return base
    return base.filter((r) =>
      (r.name || '').toLowerCase().includes(needle)
      || (r.company_name || '').toLowerCase().includes(needle)
      || (r.email || '').toLowerCase().includes(needle)
      || (r.phone || '').toLowerCase().includes(needle)
      // "6155550199" finds a phone stored as "615.555.0199" (S14).
      || phoneMatches(r.phone, needle)
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, q, filter, rollupMap, statuses])

  const [visibleCount, setVisibleCount] = useHistoryEntryState(`clients:${user?.id || ''}`, 40, validWindow)
  const visibleClients = filtered.slice(0, visibleCount)
  const clientsHasMore = visibleCount < filtered.length

  const totalLifetime = useMemo(() => {
    let total = 0
    for (const r of rows) total += rollupFor(r.id).lifetime
    return total
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, rollupMap])

  // Screen-level outstanding aggregate + counts. Derived from the same
  // rollupMap that powers per-tile stats, single source of truth.
  const screenStats = useMemo(() => {
    let outstanding = 0
    let activeAccounts = 0
    let owesAccounts = 0
    for (const r of rows) {
      const ro = rollupFor(r.id)
      outstanding += ro.outstanding
      if (ro.activeCount > 0) activeAccounts++
      if (ro.outstanding > 0) owesAccounts++
    }
    return { outstanding, activeAccounts, owesAccounts }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, rollupMap])

  // Per-filter counts for the views and their counts.
  const filterCounts = useMemo(() => {
    const now = Date.now()
    const all = rows.length
    const active = rows.filter((r) => rollupFor(r.id).activeCount > 0).length
    const recent = rows.filter((r) => touchedRecently(statusFor(r.id).lastTouch, now)).length
    return { all, active, recent }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, rollupMap, statuses])

  // The single highest-lifetime client in the filtered set, surfaces
  // a small "TOP" gold rib when the list has enough scale to warrant it
  // and the top has a non-zero lifetime. Mirrors the featuredId pattern
  // used on Jobs.
  const topClientId = useMemo(() => {
    if (filtered.length < 2) return null
    let id = null
    let max = 0
    for (const c of filtered) {
      const lt = rollupFor(c.id).lifetime
      if (lt > max) { max = lt; id = c.id }
    }
    return max > 0 ? id : null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, rollupMap])

  // From 744 px the customers are a table (craft-wide-4).
  const isDesktop = useMediaQuery('(min-width: 744px)')
  const panelId = `${useId()}-customers`

  // A failed load must not fall through to the "No accounts yet" empty state :
  // that would tell a contractor with a full book of business it's empty.
  // A failed refresh keeps the list already on screen. The error is the
  // whole screen, so Try again leaves focus on the page's main region.
  if (isError && !bundle) {
    return (
      <div className="v3-screen" style={{ padding: '24px 24px' }}>
        <DataErrorState
          title="Couldn't load customers"
          message="We couldn't reach your customer list. Check your connection and try again, nothing was lost."
          actionLabel="Try again"
          onRetry={() => {
            keepFocusOnRetry()
            invalidateClients()
          }}
        />
      </div>
    )
  }

  // Phase 7, desktop-first composition. At >=744px DesktopClientsDirectory
  // renders the real KPI strip + list+detail directory using the same
  // rows / jobs / rollups / handlers the mobile branch consumes. Below
  // 744px the phone list below renders.
  if (isDesktop) {
    return (
      <>
        <Suspense fallback={null}>
          <SnowClients
            rows={rows}
            filtered={filtered}
            loading={loading}
            q={q}
            setQ={setQ}
            filter={filter}
            setFilter={setFilter}
            filterCounts={filterCounts}
            rollupFor={rollupFor}
            statusFor={statusFor}
            jobs={jobs}
            screenStats={screenStats}
            topClientId={topClientId}
            totalLifetime={totalLifetime}
            duplicateClusters={duplicateClusters}
            duplicateCount={duplicateCount}
            onNewClient={() => openNew()}
          />
        </Suspense>
      </>
    )
  }

  // No customer yet: the count, the totals, search and filters have
  // nothing to show, so the shared empty state alone shows, with New
  // customer once (craft-phone-m3, states-17).
  const noCustomers = !loading && rows.length === 0
  const query = q.trim()
  // A screen reader hears how many customers match a search, or that none
  // do, through one line that is always in the page (a11y-8).
  const searchStatus = !query || loading ? ''
    : filtered.length > 0 ? `${filtered.length} ${countNoun(filtered.length, 'customer')} matching your search`
    : `No customers match "${query}".`
  const views = [
    { id: 'all', label: 'All', count: loading ? undefined : filterCounts.all },
    { id: 'active', label: 'Active', count: loading ? undefined : filterCounts.active },
    { id: 'recent', label: 'Recent', count: loading ? undefined : filterCounts.recent }
  ]

  // On a phone the list is on the one look kit (craft-phone-6): the page
  // header, search, the views as Tabs, then the kit's rows, every edge on
  // the page gutter. The records come first (craft-phone-3): the two
  // totals, in ink and whole, and the guide wait below the list.
  return (
    <div className="v3-screen v3-screen--clients fh-customers">
      {/* The count is the All tab's; the header holds the title and New
          customer alone, so the list starts higher (craft-phone-3). */}
      <PageHeader
        title="Customers"
        action={!noCustomers && (
          <Button variant="primary" size="mini" icon={Plus} onClick={() => { hapticMedium(); openNew() }}>
            New customer
          </Button>
        )}
      />

      {!noCustomers && (
        <>
          <div className="fh-customers-search">
            <Field
              label="Search customers"
              data-focus-key="customer-search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search customers"
              autoComplete="off"
              enterKeyHint="search"
            />
          </div>
          <Tabs
            label="Customer views"
            items={views}
            value={filter}
            onChange={(id) => { hapticTap(); setFilter(id) }}
            panelId={panelId}
          />
        </>
      )}

      <p className="fhc-vh" role="status">{searchStatus}</p>

      {/* Possible duplicates open the merge screen (D57). */}
      {!loading && duplicateClusters.length > 0 && (
        <Link className="fh-customers-dupes" to="/clients/merge" onClick={() => hapticMedium()}>
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            <strong>{duplicateCount} possible {duplicateCount === 1 ? 'duplicate' : 'duplicates'}</strong>
            <span>{duplicateClusters.length} {duplicateClusters.length === 1 ? 'group shares' : 'groups share'} a phone or email</span>
          </span>
          <span className="fh-customers-dupes__go">Review</span>
        </Link>
      )}

      <div
        className="fh-customers-list"
        {...(noCustomers ? {} : { id: panelId, role: 'tabpanel', 'aria-labelledby': tabId(panelId, filter) })}
      >
        {loading && <SkeletonRows rows={5} label="Loading customers" />}
        {noCustomers && (
          <EmptyState
            icon={Users}
            title="No customers yet."
            sub="A customer is the person you work for. Invoices go to them, and their jobs roll up to them."
            action={<Button variant="primary" icon={Plus} onClick={() => { hapticMedium(); openNew() }}>New customer</Button>}
          />
        )}
        {!loading && rows.length > 0 && filtered.length === 0 && (
          <EmptyState
            icon={SearchX}
            title={query ? 'No customers match that search.' : 'No customers in this view.'}
            action={query
              ? <Button variant="secondary" size="md" onClick={() => setQ('')}>Clear search</Button>
              : <Button variant="secondary" size="md" onClick={() => setFilter('all')}>Show all</Button>}
          />
        )}
        {!loading && filtered.length > 0 && (
          <>
            <ul className="fh-customers-rows">
              {visibleClients.map((c) => (
                <ClientRow
                  key={c.id}
                  client={c}
                  rollup={rollupFor(c.id)}
                  lastTouch={statusFor(c.id).lastTouch}
                />
              ))}
            </ul>
            <div className="fh-customers-more">
              <p>Showing {visibleClients.length} of {filtered.length} {countNoun(filtered.length, 'customer')}.</p>
              {clientsHasMore && (
                <Button variant="secondary" size="md" onClick={() => setVisibleCount((count) => count + 40)}>
                  Load more customers
                </Button>
              )}
            </div>
          </>
        )}
      </div>

      {!noCustomers && (
        <section className="fh-customers-totals" aria-label="Customer totals">
          <CustomerTotal label="Won contract value" loading={loading} value={money(totalLifetime)} />
          <CustomerTotal label="Contract balance" loading={loading} value={money(screenStats.outstanding)} />
        </section>
      )}

      <div className="fh-customers-help"><WorkspaceHelp topic="customers" /></div>
    </div>
  )
}

// One headline total: its label, then the figure whole and on one line. A
// figure wider than its half of the row is drawn smaller, never broken
// inside the number (craft-phone-1, states-12).
function CustomerTotal({ label, value, loading }: { label: string; value: string; loading: boolean }) {
  const fitRef = useFitWidth<HTMLElement>(loading ? '' : value)
  return (
    <div>
      <span>{label}</span>
      <strong ref={fitRef}>{loading ? <LoadingValue label={`Loading ${label.toLowerCase()}`} width={96} height={22} /> : value}</strong>
    </div>
  )
}

function formatRelative(date: Date) {
  const ms = Date.now() - date.getTime()
  const days = Math.floor(ms / 86400000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return `${days}d ago`
  if (days < 30) return `${Math.floor(days / 7)}w ago`
  if (days < 365) return `${Math.floor(days / 30)}mo ago`
  return `${Math.floor(days / 365)}y ago`
}

type Rollup = { lifetime: number; outstanding: number; activeCount: number }

// One customer as the kit's row (craft-phone-6): the name, what stands
// with them, their won value in ink and when they were last in touch. The
// row is one link to the customer, and Call sits beside it, so finding a
// customer and calling them is one tap from the list (S20).
function ClientRow({ client: c, rollup: r, lastTouch }: { client: any; rollup: Rollup; lastTouch: string | number | null }) {
  const subline = r.outstanding > 0
    ? `Contract balance ${money(r.outstanding)}`
    : r.activeCount > 0
      ? `Active work: ${r.activeCount}`
      : c.company_name || 'No active work'
  const name = c.name || 'Unnamed customer'
  return (
    <Row
      as="li"
      to={`/clients/${encodeURIComponent(c.id)}`}
      onClick={() => hapticTap()}
      title={name}
      subline={subline}
      money={money(r.lifetime)}
      next={lastTouch ? (
        <span className="fhc-row__next"><span className="fhc-vh">Last activity </span>{formatRelative(new Date(lastTouch))}</span>
      ) : undefined}
      action={c.phone ? (
        <IconButton
          aria-label={`Call ${name}`}
          icon={Phone}
          iconSize={18}
          size={44}
          variant="paper"
          to={`tel:${c.phone}`}
          onClick={() => hapticTap()}
        />
      ) : undefined}
    />
  )
}
