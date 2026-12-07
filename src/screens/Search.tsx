// The search screen, /search (Phase 9, Task 14, D57). Below 900 px the
// header's search button comes here (the app shell takes the
// `fh:open-palette` event to this route; at 900 px and up the command
// palette answers it instead, the one keyboard overlay D57 keeps). It took
// the place of the mobile search overlay: one search field that takes
// focus on open, results grouped by kind, a failed request shown as an
// error with Retry, never as "Nothing matched", and a result that goes to
// its record.
//
// Before anything is typed it offers the records opened last and the
// app's screens (nav-copy-13). Results cover leads, quotes, jobs,
// invoices (also by part of their printed number), customers, tasks,
// teammates, notes, visits and files, and each row keeps its status and
// amount whole at its end, so a long name never pushes them off a phone.
// Nothing matched offers the next step: a new customer with that name.
//
// The query lives in the address (/search?q=avery, replaced as it is
// typed, so typing adds no history), and a result opens with a normal
// push. Back from a record returns to the results with the query in the
// box and the list where it was; Back from Search itself still returns to
// where the search started (states-m3). This reverses the earlier choice
// to let the record take this screen's place in history, a habit kept
// from when search was a pop up.
//
// One polite status line, mounted before anything is typed, says what came
// back: Searching, 4 results, or Nothing matched (a11y-8, WCAG 4.1.3).
//
// Uses the same universalSearch lib as the palette so result shapes and
// company scoping stay shared, and the same list of the app's screens and
// commands (lib/searchPlaces.ts), so typing a screen's name, such as
// Timesheets, offers it under Go to (nav-copy-7).

import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import type { LucideIcon } from 'lucide-react'
import { Briefcase, Calendar, ChevronLeft, ChevronRight, ClipboardCheck, FileText, Paperclip, Receipt, Target, UserPlus, Users, UsersRound } from 'lucide-react'
import { recentRecords, universalSearch, type SearchResult, type SearchResults } from '../lib/universalSearch.ts'
import { readRecent } from '../lib/recentRecords.ts'
import { useAuth } from '../contexts/AuthContext.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { useOrgScope, type OrgScope } from '../lib/orgScope.ts'
import { useDocumentCompanyName } from '../lib/companyBranding.ts'
import { canViewRoute, type OrgRole } from '../lib/permissions.ts'
import Button from '../components/fh/Button.tsx'
import Chip from '../components/fh/Chip.tsx'
import Field from '../components/fh/Field.tsx'
import Icon from '../components/fh/Icon.tsx'
import IconButton from '../components/fh/IconButton.tsx'
import DataErrorState from '../components/DataErrorState.tsx'
import { TOUCH_ONLY, matchPlaces, placeAllowed, placesFor, type SearchPlace } from '../lib/searchPlaces.ts'
import { useMediaQuery } from '../lib/useMediaQuery.ts'
import { useEngineEnabled } from '../lib/inbox.ts'
import { useAgentsOn } from '../lib/waiting.ts'
import { hapticTap } from '../lib/haptics.ts'
import './search.css'

const DEBOUNCE_MS = 200

const KIND_META: Record<string, { icon: LucideIcon; heading: string }> = {
  lead: { icon: Target, heading: 'Leads' },
  quote: { icon: FileText, heading: 'Quotes' },
  job: { icon: Briefcase, heading: 'Jobs' },
  invoice: { icon: Receipt, heading: 'Invoices' },
  client: { icon: Users, heading: 'Customers' },
  task: { icon: ClipboardCheck, heading: 'Tasks' },
  teammate: { icon: UsersRound, heading: 'Team' },
  note: { icon: FileText, heading: 'Notes' },
  event: { icon: Calendar, heading: 'Schedule' },
  file: { icon: Paperclip, heading: 'Files' }
}

// The four records first (D53), then the rest.
const GROUP_ORDER = ['leads', 'quotes', 'jobs', 'invoices', 'clients', 'tasks', 'teammates', 'notes', 'events', 'files']
const GROUP_TO_KIND: Record<string, string> = {
  leads: 'lead', quotes: 'quote', jobs: 'job', invoices: 'invoice', clients: 'client', tasks: 'task', teammates: 'teammate', notes: 'note', events: 'event', files: 'file'
}

type Answer = { userId: string; scope: OrgScope; role: OrgRole; query: string; data: SearchResults }

// The last answer, kept while the app is open, so Back from a result
// draws the list at once and the shell can put the scroll back where it was.
let lastAnswer: Answer | null = null

export default function Search() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { user } = useAuth()
  const orgScope = useOrgScope(user?.id)
  // Invoices are found and shown by their printed number (formats-1).
  const companyName = useDocumentCompanyName(orgScope)
  const { role, isPartner, loading: membershipLoading, error: membershipError, refresh: refreshMembership } = useMembership()
  const engineEnabled = useEngineEnabled()
  // Waits for you is offered only where the menu offers it (nav-copy-r1).
  const agentsOn = useAgentsOn()
  // Keyboard shortcuts only where a keyboard is likely, never on a phone (nav-copy-x1).
  const keyboard = !useMediaQuery(TOUCH_ONLY)
  const [query, setQueryState] = useState(() => searchParams.get('q') ?? '')
  // null while idle, a result set once a query has been answered.
  const [snapshot, setSnapshotState] = useState<Answer | null>(() => (lastAnswer && lastAnswer.query === query.trim() ? lastAnswer : null))
  const setSnapshot = (answer: Answer | null) => {
    if (answer) lastAnswer = answer
    setSnapshotState(answer)
  }
  // Drop stale rows during the render that changes access or workspace.
  const results = !membershipLoading && !membershipError && snapshot?.userId === user?.id && snapshot?.scope === orgScope && snapshot?.role === role && snapshot?.query === query.trim()
    ? snapshot.data
    : null
  const [searching, setSearching] = useState(false)
  // A failed request is not an empty result: offline on a job site, the
  // old "Nothing matched" made people think the record did not exist.
  const [searchFailed, setSearchFailed] = useState(false)
  const [retryTick, setRetryTick] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  // The records opened last, read again for their current names.
  const [recent, setRecent] = useState<{ userId: string; scope: OrgScope; role: OrgRole; rows: SearchResult[] } | null>(null)
  const recentRows = recent && recent.userId === user?.id && recent.scope === orgScope && recent.role === role ? recent.rows : []

  // A fresh search takes focus; one Back returned to keeps the keyboard
  // down so the list stays in view.
  const startedEmpty = useRef(query === '')
  useEffect(() => { if (startedEmpty.current) inputRef.current?.focus({ preventScroll: true }) }, [])

  // The query in the address, replaced as it is typed. The router hears
  // the address in a transition, so an older ?q= can reach this screen
  // after newer keystrokes; taking it into the box would drop the letters
  // typed since. So the box takes the router's query only when it is the
  // address as it stands now and this screen did not write it: a change
  // made elsewhere, such as the header's Search pressed again.
  const urlQuery = searchParams.get('q') ?? ''
  const written = useRef(urlQuery)
  useEffect(() => {
    const addressNow = new URLSearchParams(window.location.search).get('q') ?? ''
    if (urlQuery !== addressNow || urlQuery === written.current) return
    written.current = urlQuery
    setQueryState(urlQuery)
    if (!urlQuery) inputRef.current?.focus({ preventScroll: true })
  }, [urlQuery])
  function setQuery(value: string) {
    setQueryState(value)
    written.current = value
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      if (value) next.set('q', value)
      else next.delete('q')
      return next
    }, { replace: true })
  }

  useEffect(() => {
    if (!user?.id || membershipLoading || membershipError || !role || orgScope === undefined) return
    let cancelled = false
    void recentRecords(readRecent(user.id), user.id, orgScope, role, companyName).then((rows) => {
      if (!cancelled) setRecent({ userId: user.id, scope: orgScope, role, rows })
    })
    return () => { cancelled = true }
  }, [user?.id, orgScope, role, companyName, membershipLoading, membershipError])

  useEffect(() => {
    const q = query.trim()
    if (!q || !user?.id) { setSnapshot(null); setSearching(false); setSearchFailed(false); return }
    setSearching(true)
    setSearchFailed(false)
    if (membershipLoading || orgScope === undefined) return
    if (membershipError || !role) { setSnapshot(null); setSearching(false); setSearchFailed(true); return }
    let cancelled = false
    const t = setTimeout(async () => {
      try {
        const data = await universalSearch(q, user.id, orgScope, role, companyName)
        if (!cancelled) setSnapshot({ userId: user.id, scope: orgScope, role, query: q, data })
      } catch {
        if (!cancelled) {
          setSnapshot(null)
          setSearchFailed(true)
        }
      } finally {
        if (!cancelled) setSearching(false)
      }
    }, DEBOUNCE_MS)
    return () => { cancelled = true; clearTimeout(t) }
  }, [query, user?.id, orgScope, role, companyName, membershipLoading, membershipError, retryTick])

  function goBack() {
    hapticTap()
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) navigate(-1)
    else navigate('/', { replace: true })
  }

  // A result opens on top of the results, so Back returns to them.
  function go(to: string) {
    hapticTap()
    navigate(to)
  }

  const q = query.trim()
  // The screens and commands this person may open, and those whose name matches.
  const access = { role, pending: membershipLoading || Boolean(membershipError), isPartner, engineEnabled, agentsOn, keyboard }
  const places = placesFor(access)
  const placeHits = q ? matchPlaces(q, [...places.commands, ...places.screens]) : []
  const canAddCustomer = placeAllowed('/clients/new', access)
  // Short enough for a 320 px phone, and naming only what this role finds.
  const placeholder = canViewRoute(role, '/clients') ? 'Jobs, customers, screens'
    : canViewRoute(role, '/invoices') ? 'Jobs, invoices, screens'
    : 'Jobs, notes, screens'
  // What the status line says. A failed search speaks through its own alert.
  const found = (results?.total ?? 0) + placeHits.length
  const status = !q || searchFailed ? ''
    : found > 0 ? `${found} ${found === 1 ? 'result' : 'results'}`
    : searching || !results ? 'Searching'
    : `Nothing matched "${q}".`
  const statusClass = !status ? 'fhsr-status' : found > 0 ? 'fhsr-status fhsr-status--count' : 'fhsr-note'

  return (
    <div className="fhsr">
      <header className="fhsr-head">
        <IconButton aria-label="Back" icon={ChevronLeft} variant="plain" size={44} onClick={goBack} />
        <h1 className="fhsr-title">Search</h1>
      </header>

      <div className="fhsr-field">
        <Field
          ref={inputRef}
          label="Search"
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={placeholder}
        />
      </div>

      <div className="fhsr-body">
        {!q && (
          <div className="fhsr-groups">
            {recentRows.length > 0 && <ResultGroup id="fhsr-recent" heading="Recent" items={recentRows} onGo={go} />}
            {places.screens.length > 0 && <PlaceGroup id="fhsr-screens" heading="Go to" places={places.screens} onGo={go} />}
          </div>
        )}
        <p className={statusClass} role="status">{status}</p>
        {q && !searching && searchFailed && (
          <DataErrorState
            compact
            title="Search is unavailable right now."
            message="Check your connection and try again."
            onRetry={() => {
              inputRef.current?.focus({ preventScroll: true })
              if (membershipError || !role) void refreshMembership()
              setRetryTick((n) => n + 1)
            }}
          />
        )}
        {q && !searching && !searchFailed && results && results.total === 0 && placeHits.length === 0 && (
          <div className="fhsr-empty">
            {canAddCustomer && (
              <Button variant="secondary" size="md" icon={UserPlus} onClick={() => go(`/clients/new?text=${encodeURIComponent(q)}`)}>
                New customer named {q}
              </Button>
            )}
          </div>
        )}
        {q && ((results && results.total > 0) || placeHits.length > 0) && (
          <div className="fhsr-groups">
            {placeHits.length > 0 && <PlaceGroup id="fhsr-goto" heading="Go to" places={placeHits} onGo={go} />}
            {results && GROUP_ORDER.map((groupKey) => {
              const items = results[groupKey as Exclude<keyof SearchResults, 'total'>]
              if (items.length === 0) return null
              return <ResultGroup key={groupKey} id={`fhsr-${groupKey}`} heading={KIND_META[GROUP_TO_KIND[groupKey]].heading} items={items} onGo={go} />
            })}
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * A group of records. Each row: what it is, then its name and the line
 * under it, which wrap rather than cut off, and at the end its amount and
 * its status as a chip, so neither is ever pushed off a phone.
 */
function ResultGroup({ id, heading, items, onGo }: { id: string; heading: string; items: SearchResult[]; onGo: (to: string) => void }) {
  return (
    <section className="fhsr-group" aria-labelledby={id}>
      <h2 className="fhsr-group__title" id={id}>{heading}</h2>
      <ul className="fhsr-list">
        {items.map((it) => {
          const kind = KIND_META[it.kind] || KIND_META.note
          return (
            <li key={it.id}>
              <button type="button" className="fhsr-row" onClick={() => onGo(it.to)}>
                <span className="fhsr-row__tile" aria-hidden="true"><Icon icon={kind.icon} size={18} /></span>
                <span className="fhsr-row__text">
                  <span className="fhsr-row__title">{it.title}</span>
                  {it.sub && <span className="fhsr-row__sub">{it.sub}</span>}
                </span>
                {(it.amount || it.status) && (
                  <span className="fhsr-row__end">
                    {it.amount && <span className="fhsr-row__money">{it.amount}</span>}
                    {it.status && <Chip label={it.status.label} tone={it.status.tone} />}
                  </span>
                )}
                <Icon icon={ChevronRight} size={18} className="fhsr-row__chevron" />
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** A group of the app's screens and commands, as rows like the results. */
function PlaceGroup({ id, heading, places, onGo }: { id: string; heading: string; places: SearchPlace[]; onGo: (to: string) => void }) {
  return (
    <section className="fhsr-group" aria-labelledby={id}>
      <h2 className="fhsr-group__title" id={id}>{heading}</h2>
      <ul className="fhsr-list">
        {places.map((place) => (
          <li key={place.id}>
            <button type="button" className="fhsr-row" onClick={() => onGo(place.to)}>
              <span className="fhsr-row__tile" aria-hidden="true"><Icon icon={place.icon} size={18} /></span>
              <span className="fhsr-row__text">
                <span className="fhsr-row__title">{place.label}</span>
                {place.hint && <span className="fhsr-row__sub">{place.hint}</span>}
              </span>
              <Icon icon={ChevronRight} size={18} className="fhsr-row__chevron" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
