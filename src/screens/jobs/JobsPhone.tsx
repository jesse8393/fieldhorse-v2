import WorkspaceHelp from '../../components/experience/WorkspaceHelp.tsx'
// Jobs (spec 9.3, render base/jobs.jpg). On a phone: a condensed "Jobs"
// title with New lead (for the roles that sell, never crew or a foreman),
// search and filter beside it, text tabs with counts (All, Leads, Quotes,
// Jobs, Done, decision D3), then grouped hairline rows. From 744 px wide
// (wide): one band under the top bar with the title, search, the create
// buttons, the tabs and the lost switch, over a table of the same rows
// (JobsTable.tsx, craft-wide-2).
// Lost jobs sit behind the "Show lost jobs" switch. Each row links to its
// job, where the stage actions live.
//
// The list itself comes from buildWorkList (lib/workList.ts) and, wide,
// buildJobsTable (lib/jobsTable.ts); this file only owns the view state:
// the tab (kept in ?stage= so old links land right), the lost switch
// (?lost=1), the sort (?sort=amount, or a column and ?dir= on the table)
// and the search field. Keeping them in the address means Back from a job
// and a reload bring the list back as it was left.

import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import { HardHat, Plus, Search, SearchX } from 'lucide-react'
import { Button, Chip, EmptyState, Field, IconButton, Row, Segmented, SkeletonRows } from '../../components/fh'
import DataErrorState from '../../components/DataErrorState.tsx'
import ListMore from '../../components/ListMore.tsx'
import { useAuth } from '../../contexts/AuthContext.tsx'
import { useListWindow } from '../../lib/useListWindow.ts'
import { useNavAccess } from '../../lib/useNavAccess.ts'
import { useJobVisits, useLeads, useLeadVisits, useQuotes, type JobRow } from '../../lib/queries.ts'
import { jobsVisitWindow, JOBS_TABS, type JobsRowView, type JobsSort, type JobsTab } from '../../lib/jobsList.ts'
import { handleTablistKeyDown, tabId, tabPanelId, tabPanelProps } from '../../lib/tabs.ts'
import { buildWorkList } from '../../lib/workList.ts'
import { todayYmd } from '../../lib/dates.ts'
import { useOnline } from '../../lib/connection.ts'
import { hapticTap } from '../../lib/haptics.ts'
import { useNow } from '../../lib/useNow.ts'
import QuoteRowSubline from '../quotes/QuoteRowSubline.tsx'
import { buildJobsTable, nextJobsTableSort, readJobsTableSort, sortJobsTable, type JobsColumn } from '../../lib/jobsTable.ts'
import JobsTable from './JobsTable.tsx'
import './jobs.css'

export type JobsPhoneProps = {
  /** Rows the viewer may see, already narrowed to the search. */
  jobs: JobRow[]
  /** 744 px and wider: one band over a table in place of the grouped rows (craft-wide-2). */
  wide?: boolean
  /** Roles that may move a job's stage: Reopen on a done or lost job in the table. */
  canReopen?: boolean
  /** The job whose stage is moving, so its Reopen waits. */
  busyId?: string | null
  onReopen?: (id: string) => void
  /** The pointer is over a job: its page may be read ahead. */
  onHover?: (id: string) => void
  loading: boolean
  /** Empty when the last load worked. */
  loadError: string
  retrying: boolean
  onRetry: () => void
  search: string
  onSearchChange: (value: string) => void
  /** The whole book search failed; the rows are the cached ones only. */
  searchDegraded: boolean
  /** The search has its full answer, so its count can be read out (a11y-8). */
  searchSettled?: boolean
  /** Owner, admin and manager. Crew and field roles never see money. */
  showMoney: boolean
  /** Field roles see only the work they are on: no Leads or Quotes tabs. */
  fieldView: boolean
  /** Opens the new lead sheet. Left out for field roles, who get no New lead. */
  onNewLead?: () => void
}

// Old links: ?stage=active was the Jobs tab, ?stage=lost the Lost chip.
function tabFromStage(stage: string | null): JobsTab {
  switch (stage) {
    case 'leads': return 'leads'
    case 'quotes': return 'quotes'
    case 'jobs':
    case 'active': return 'jobs'
    case 'done': return 'done'
    default: return 'all'
  }
}

const EMPTY_TAB: Record<JobsTab, string> = {
  all: 'No jobs yet.',
  leads: 'No open leads.',
  quotes: 'No quotes waiting.',
  jobs: 'No jobs in progress.',
  done: 'Nothing finished yet.'
}

// The create action that fills each tab. Done fills as jobs finish, so it
// offers New job too.
const TAB_CREATE: Record<Exclude<JobsTab, 'all'>, { label: string; to: string }> = {
  leads: { label: 'New lead', to: '/leads/new' },
  quotes: { label: 'New quote', to: '/quotes/new' },
  jobs: { label: 'New job', to: '/jobs/new' },
  done: { label: 'New job', to: '/jobs/new' }
}

function rowEnd(row: JobsRowView): ReactNode {
  // Money, then a chip or the gray next step. A row without money has
  // room for both, as the new lead in the render does.
  const items: ReactNode[] = []
  if (row.chip) items.push(<Chip key="chip" label={row.chip.label} tone={row.chip.tone} />)
  if (row.next && (!row.chip || row.money == null)) {
    items.push(<span key="next" className="fhc-row__next">{row.next}</span>)
  }
  return items.length ? items : null
}

const JOBS_SORTS: { id: JobsSort; label: string }[] = [
  { id: 'next', label: 'Next step' },
  { id: 'amount', label: 'Amount' }
]

export default function JobsPhone({
  jobs,
  loading,
  loadError,
  retrying,
  onRetry,
  search,
  onSearchChange,
  searchDegraded,
  searchSettled = true,
  showMoney,
  fieldView,
  onNewLead,
  wide = false,
  canReopen = false,
  busyId = null,
  onReopen,
  onHover
}: JobsPhoneProps) {
  const { user } = useAuth()
  const { canSee } = useNavAccess()
  const idBase = useId()
  const searchFieldId = `${idBase}-search`
  const searchRef = useRef<HTMLInputElement>(null)

  const [searchParams, setSearchParams] = useSearchParams()
  const stageParam = searchParams.get('stage')

  // An old ?stage=lost link turns the switch on too.
  const showLost = stageParam === 'lost' || searchParams.get('lost') === '1'
  const sortParam = searchParams.get('sort')
  const sort: JobsSort = sortParam === 'amount' ? 'amount' : 'next'
  // The table sorts by its headings, from the address too (D18).
  const tableSort = useMemo(() => readJobsTableSort(sortParam, searchParams.get('dir')), [sortParam, searchParams])
  const [searchOpen, setSearchOpen] = useState(() => search !== '')
  // On a phone the field shows whenever a search is filtering the list,
  // so narrowing a window from the table (where the field always shows)
  // never leaves a search at work with no field to see or change.
  const searchShown = searchOpen || search !== ''
  const online = useOnline()

  const tabs = useMemo(
    () => (fieldView ? JOBS_TABS.filter((t) => t.id !== 'leads' && t.id !== 'quotes') : JOBS_TABS),
    [fieldView]
  )
  const requestedTab = tabFromStage(stageParam)
  const tab: JobsTab = tabs.some((t) => t.id === requestedTab) ? requestedTab : 'all'

  // Visits from 14 days back (so a job already under way reads "Next visit"
  // rather than "Starts") to two weeks ahead: only each visit's job and start.
  const dayKey = todayYmd()
  const range = useMemo(() => jobsVisitWindow(dayKey), [dayKey])
  const { data: visits } = useJobVisits(user?.id, range.start, range.end)

  // Shared on desktop and phone. Sales tables remain disabled for field
  // roles, even if a former owner view exists in the query cache.
  const leadsQuery = useLeads(fieldView ? undefined : user?.id)
  const quotesQuery = useQuotes(fieldView ? undefined : user?.id)
  const { data: leadVisits } = useLeadVisits(fieldView ? undefined : user?.id)
  const now = useNow()
  const view = useMemo(() => buildWorkList({
    jobs, leads: fieldView ? [] : leadsQuery.data ?? [], quotes: fieldView ? [] : quotesQuery.data ?? [],
    leadVisits, visits, tab, showLost, showMoney, fieldView, search, sort: wide ? 'next' : sort, now
  }), [jobs, fieldView, leadsQuery.data, quotesQuery.data, leadVisits, visits, tab, showLost, showMoney, search, sort, wide, now])
  // The same rows in columns, sorted by the heading chosen (craft-wide-2).
  const tableRows = useMemo(() => wide ? sortJobsTable(buildJobsTable(view.groups, {
    jobs, leads: fieldView ? [] : leadsQuery.data ?? [], quotes: fieldView ? [] : quotesQuery.data ?? [],
    visits, leadVisits, showMoney, now
  }), tableSort) : [], [wide, view.groups, jobs, fieldView, leadsQuery.data, quotesQuery.data, visits, leadVisits, showMoney, now, tableSort])
  // A quote row says what the Quotes list says under the customer: the
  // work, how long it has waited and when it runs out (flows-sales-13).
  const quotesById = useMemo(() => new Map((quotesQuery.data ?? []).map((q) => [q.id, q])), [quotesQuery.data])
  const salesPending = !fieldView && (leadsQuery.isPending || quotesQuery.isPending)
  const leadsFailed = !fieldView && leadsQuery.isError
  const quotesFailed = !fieldView && quotesQuery.isError
  // A failed read is an unknown count, including when the fallback array is
  // empty. Keep cached rows visible below with their refresh notice, but do
  // not present a stale or partial badge as the current inventory total.
  const countFailed: Record<JobsTab, boolean> = {
    all: Boolean(loadError) || leadsFailed || quotesFailed,
    leads: leadsFailed || quotesFailed,
    quotes: quotesFailed,
    jobs: Boolean(loadError),
    done: Boolean(loadError),
  }
  const countPending: Record<JobsTab, boolean> = {
    all: loading || salesPending,
    leads: !fieldView && (leadsQuery.isPending || quotesQuery.isPending),
    quotes: !fieldView && quotesQuery.isPending,
    jobs: loading,
    done: loading,
  }
  const salesError = (tab === 'all' && (leadsFailed || quotesFailed)) ||
    (tab === 'leads' && (leadsFailed || quotesFailed)) || (tab === 'quotes' && quotesFailed)
  const retrySales = () => {
    if (fieldView) return
    if (leadsFailed) void leadsQuery.refetch()
    if (quotesFailed) void quotesQuery.refetch()
  }
  // An error names the part of the list that failed (states-16).
  const listWords = (parts: (string | false)[]) => {
    const named = parts.filter((part): part is string => Boolean(part))
    return named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}` : named[0] || 'jobs'
  }
  const leadsShown = leadsFailed && (tab === 'all' || tab === 'leads')
  const quotesShown = quotesFailed && (tab === 'all' || tab === 'quotes')
  const salesWords = listWords([leadsShown && 'leads', quotesShown && 'quotes'])
  const failedWords = listWords([Boolean(loadError) && tab !== 'leads' && tab !== 'quotes' && 'jobs', leadsShown && 'leads', quotesShown && 'quotes'])
  const retryFailed = () => {
    if (loadError) onRetry()
    retrySales()
  }
  const retryLabel = retrying ? 'Trying again' : 'Try again'

  // Each change rewrites only its own keys, on the address as it is now.
  // The updater's own argument is the address of the last render, which
  // misses a key written a moment ago, before the list drew it.
  const writeParams = (patch: Record<string, string | null>) => {
    setSearchParams(() => {
      const sp = new URLSearchParams(window.location.search)
      for (const [key, value] of Object.entries(patch)) {
        if (value) sp.set(key, value)
        else sp.delete(key)
      }
      return sp
    }, { replace: true })
  }

  const selectTab = (id: JobsTab) => {
    hapticTap()
    // Leaving an old ?stage=lost link for a tab keeps the switch on.
    writeParams({ stage: id === 'all' ? null : id, ...(stageParam === 'lost' ? { lost: '1' } : {}) })
  }

  const changeShowLost = (next: boolean) => {
    writeParams({ lost: next ? '1' : null, ...(!next && stageParam === 'lost' ? { stage: null } : {}) })
  }

  const setSort = (next: JobsSort) => writeParams({ sort: next === 'amount' ? 'amount' : null, dir: null })
  const sortByColumn = (column: JobsColumn) => writeParams(nextJobsTableSort(tableSort, column))

  // The band over the table holds its place under the top bar, and the
  // table's headings hold theirs under it: the band's height is read here
  // so the headings know where to stop, and so a row the keyboard reaches
  // is brought into view below them.
  const bandRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const band = bandRef.current
    if (!wide || !band) return
    const root = document.documentElement
    const write = () => root.style.setProperty('--fhjl-band-h', `${Math.ceil(band.getBoundingClientRect().height)}px`)
    write()
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(write)
    watch?.observe(band)
    return () => {
      watch?.disconnect()
      root.style.removeProperty('--fhjl-band-h')
    }
  }, [wide])

  const toggleSearch = () => {
    if (searchShown) {
      setSearchOpen(false)
      onSearchChange('')
      return
    }
    // Render the field now so focus lands inside this tap, which is what
    // lets a phone raise its keyboard.
    flushSync(() => setSearchOpen(true))
    searchRef.current?.focus()
  }

  const onSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      setSearchOpen(false)
      onSearchChange('')
    }
  }

  // Long lists draw 40 rows at a time, across the groups in order.
  const { count: windowCount, showMore } = useListWindow(`jobs:${user?.id || ''}`)
  const totalRows = wide ? tableRows.length : view.groups.reduce((sum, g) => sum + g.rows.length, 0)
  let budget = windowCount
  const shownGroups = view.groups
    .map((g) => {
      const rows = g.rows.slice(0, Math.max(0, budget))
      budget -= rows.length
      return { ...g, rows }
    })
    .filter((g) => g.rows.length > 0)

  const filterTitle = showMoney ? 'Filter and sort' : 'Filter'
  const query = search.trim()
  const hasRows = view.groups.length > 0
  const tabLoading = !fieldView && ((tab === 'all' && salesPending) || (tab === 'leads' && (leadsQuery.isPending || quotesQuery.isPending)) || (tab === 'quotes' && quotesQuery.isPending))
  // Nothing yet at all (no job, lost ones included, no lead and no quote,
  // and every read answered): the sort, the filter, the tabs and search
  // have nothing to work on, so the empty state alone shows, with the
  // create button for the tab asked for, once (craft-phone-m3).
  const noRecords = !loading && !salesPending && !loadError && !leadsFailed && !quotesFailed && !query
    && view.counts.all === 0 && !jobs.some((row) => row.stage === 'lost')

  // A screen reader hears how many rows match, or that none do, once the
  // search has its answer (a11y-8, WCAG 4.1.3).
  const searchStatus = !query || loading || tabLoading || !searchSettled ? ''
    : hasRows ? `${totalRows} ${totalRows === 1 ? 'result' : 'results'} matching your search`
    : 'Nothing matches that search.'

  let body: ReactNode
  // All mixes jobs with leads and quotes, which land later (they wait on
  // the company). It keeps its skeleton until all three are in, so rows
  // never move under a thumb as the sales records arrive above them. With
  // no signal nothing more will arrive: the rows saved on the phone show,
  // and with none the list says it is not saved here yet (states-3).
  if ((loading || tabLoading) && (!hasRows || (tab === 'all' && online))) {
    body = <SkeletonRows rows={6} label="Loading jobs" away={!hasRows} />
  } else if (salesError && !hasRows) {
    body = <DataErrorState title={`Couldn't load your ${failedWords}`} onRetry={retryFailed} actionLabel={retryLabel} />
  } else if (loadError && !hasRows && tab !== 'leads' && tab !== 'quotes') {
    body = (
      <DataErrorState
        title="Couldn't load your jobs"
        message={loadError}
        onRetry={onRetry}
        actionLabel={retryLabel}
      />
    )
  } else if (!hasRows) {
    // Empty: one line and the one action that fills the list (spec 9.13).
    if (query) {
      body = (
        <EmptyState
          icon={SearchX}
          title="Nothing matches that search."
          action={<Button variant="secondary" size="md" onClick={() => onSearchChange('')}>Clear search</Button>}
        />
      )
    } else if (tab !== 'all') {
      // The action that fills this tab; Show all only when another tab has rows.
      const create = TAB_CREATE[tab]
      body = (
        <EmptyState
          icon={HardHat}
          title={EMPTY_TAB[tab]}
          action={<div className="fh-empty-actions">
            {canSee(create.to) && <Button variant="primary" size="md" to={create.to}>{create.label}</Button>}
            {view.counts.all > 0 && <Button variant="secondary" size="md" onClick={() => selectTab('all')}>Show all</Button>}
          </div>}
        />
      )
    } else {
      body = (
        <EmptyState
          icon={HardHat}
          title={EMPTY_TAB.all}
          sub="Start with a customer and clear scope."
          action={<div className="fh-empty-actions">{noRecords && canSee('/jobs/new') && <Button variant="primary" size="md" icon={Plus} to="/jobs/new">New job</Button>}{canSee('/import') && <Button variant="quiet" size="md" to="/import">Import from Jobber</Button>}</div>}
        />
      )
    }
  } else if (wide) {
    const shown = tableRows.slice(0, windowCount)
    body = (
      <>
        <JobsTable
          rows={shown}
          sort={tableSort}
          onSort={sortByColumn}
          showMoney={showMoney}
          canReopen={canReopen}
          busyId={busyId}
          onReopen={onReopen}
          onHover={onHover}
        />
        <ListMore shown={shown.length} total={totalRows} noun="jobs" onMore={showMore} />
      </>
    )
  } else {
    body = shownGroups.map((g) => {
      const headingId = `${idBase}-group-${g.id}`
      return (
        <section key={g.id} className="fhjl-group" aria-labelledby={headingId}>
          <div className="fhjl-group__head">
            <h2 className="fhjl-group__title" id={headingId}>{g.title}</h2>
            <p className="fhjl-group__note">{g.note}</p>
          </div>
          <ul className="fhjl-rows">
            {g.rows.map((r) => {
              const quote = g.id === 'quotes' ? quotesById.get(r.id) : undefined
              return (
              <Row
                key={r.to}
                as="li"
                to={r.to}
                title={r.title}
                subline={quote ? <QuoteRowSubline quote={quote} now={now.getTime()} /> : r.subline || undefined}
                money={r.money}
                next={rowEnd(r)}
              />
              )
            })}
          </ul>
        </section>
      )
    })
    body = <>{body}<ListMore shown={Math.min(windowCount, totalRows)} total={totalRows} noun="jobs" onMore={showMore} /></>
  }

  const newJob = canSee('/jobs/new') && !noRecords && <Button variant="primary" size="mini" icon={Plus} to="/jobs/new">New job</Button>
  const newLead = onNewLead && !(noRecords && tab === 'leads') && (
    <Button variant="secondary" size="mini" icon={Plus} onClick={onNewLead}>
      New lead
    </Button>
  )
  const lostSwitch = (
    <button
      type="button"
      role="switch"
      aria-checked={showLost}
      className={`fhjl-chip${showLost ? ' is-on' : ''}`}
      onClick={() => { hapticTap(); changeShowLost(!showLost) }}
    >
      Show lost jobs
    </button>
  )
  const searchField = (
    <div className="fhjl-search">
      <Field
        ref={searchRef}
        id={searchFieldId}
        label="Search jobs"
        type="search"
        value={search}
        onChange={(e) => onSearchChange(e.target.value)}
        onKeyDown={onSearchKeyDown}
        placeholder={wide ? 'Search jobs' : 'Names, numbers, addresses'}
        autoComplete="off"
        enterKeyHint="search"
        helper={searchDegraded && query.length >= 2
          ? 'Showing recent jobs only. Full history search is out of reach right now.'
          : undefined}
      />
    </div>
  )
  const tabBar = (
    <div className="fhjl-tabs" role="tablist" aria-label="Job stages" onKeyDown={handleTablistKeyDown}>
      {tabs.map((t) => {
        const selected = t.id === tab
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={tabId(idBase, t.id)}
            aria-selected={selected}
            aria-label={countFailed[t.id] ? `${t.label}, count unavailable` : undefined}
            aria-controls={tabPanelId(idBase, t.id)}
            tabIndex={selected ? 0 : -1}
            className="fhjl-tab"
            onClick={() => { if (!selected) selectTab(t.id) }}
          >
            <span className="fhjl-tab__label">{t.label}</span>
            {!countPending[t.id] && !countFailed[t.id] && <span className="fhjl-tab__count">{view.counts[t.id]}</span>}
          </button>
        )
      })}
    </div>
  )

  return (
    <div className={`v3-screen fhjl${wide ? ' v3-screen--jobs fhjl--wide' : ''}`}>
      {wide ? (
        // One band under the top bar: the title, search and the create
        // buttons, then the tabs and the lost switch (craft-wide-2).
        <div ref={bandRef} className="fhjl-band">
          <div className="fhjl-head">
            <h1 className="fhjl-title">Jobs</h1>
            <div className="fhjl-head__actions">
              {!noRecords && searchField}
              {newLead}
              {newJob}
            </div>
          </div>
          {!noRecords && (
            <div className="fhjl-bar">
              {tabBar}
              <div className="fhjl-chips" role="group" aria-label="Filter">{lostSwitch}</div>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="fhjl-head">
            <h1 className="fhjl-title">Jobs</h1>
            <div className="fhjl-head__actions">
              {newJob}
              {newLead}
              {!noRecords && (
                <IconButton
                  aria-label="Search jobs"
                  icon={Search}
                  size={44}
                  aria-expanded={searchShown}
                  aria-controls={searchShown ? searchFieldId : undefined}
                  onClick={toggleSearch}
                />
              )}
            </div>
          </div>

          <p className="fh-workspace-note">Your work, from first conversation to completion.</p>
          {/* The filter and the sort are chips under the title (D57): lost
              jobs show at the end of the list and never count toward the tabs;
              sorting by amount is offered only to roles that may see money. */}
          {!noRecords && <div className="fhjl-chips" role="group" aria-label={filterTitle}>
            {lostSwitch}
            {/* The sort is the kit's Segmented control, neutral: copper
                is for New job and the Capture coin (craft-phone-9). */}
            {showMoney && (
              <Segmented
                label="Sort by"
                options={JOBS_SORTS}
                value={sort}
                onChange={(id) => { hapticTap(); setSort(id === 'amount' ? 'amount' : 'next') }}
                className="fhjl-chips__sort"
              />
            )}
          </div>}

          {searchShown && !noRecords && searchField}

          {!noRecords && tabBar}
        </>
      )}

      <p className="fhc-vh" role="status">{searchStatus}</p>
      <div className="fhjl-list" {...(noRecords ? {} : tabPanelProps(idBase, tab))}>
        {salesError && hasRows && <div className="fhjl-notice"><DataErrorState compact title={`Couldn't load your ${salesWords}`} message="The rest of the list is below." onRetry={retrySales} /></div>}
        {loadError && hasRows && (
          <div className="fhjl-notice">
            <DataErrorState
              compact
              title={jobs.length ? "Couldn't refresh your jobs" : "Couldn't load your jobs"}
              message={jobs.length ? 'Showing the jobs last loaded.' : 'Your leads and quotes are below.'}
              onRetry={onRetry}
              actionLabel={retryLabel}
            />
          </div>
        )}
        {hasRows ? body : <div className="fhjl-state">{body}</div>}
      </div>

      <WorkspaceHelp topic="jobs" />
    </div>
  )
}
