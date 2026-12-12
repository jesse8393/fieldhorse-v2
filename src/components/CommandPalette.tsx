// Command palette (SPEC.md 9.12, render base/desktop-command.jpg).
//
// Desktop only: it opens at 900 px and up, from Control or Cmd+K or the
// `fh:open-palette` event. Below 900 px the /search screen takes over.
//
// Search groups: Go to (the app's screens and commands whose name, hint
// or other words match, nav-copy-7), Jobs, Actions (for the highlighted
// job), Customers, Documents (only when files match), then Notes and
// Schedule when they match. A record's amount and status sit whole at the
// end of its row, as on the phone search; only the line under its name
// gives way to a long title, and Nothing matched offers a new customer by
// the typed name (nav-copy-13). With nothing typed it lists the quick actions
// and every screen. The screens carry the names the menus print
// (lib/searchPlaces.ts reads them from lib/navItems.ts). universalSearch
// has already filtered on the server and matchPlaces filters the places,
// so cmdk's own matcher is off.
//
// A polite status line, visually hidden and mounted while the palette is
// open, says what came back: Searching, 4 results or Nothing matched
// (a11y-8, WCAG 4.1.3). It sits outside the listbox, which may only hold
// options.
//
// On a touch screen (an iPad without a keyboard) the key caps and the
// footer of key hints are hidden and a Cancel button closes the palette,
// since a finger has no esc key (craft-wide-15). The styles decide by the
// pointer: command-palette.css, (hover: none) and (pointer: coarse).
//
// Keyboard rule for the job actions: plain letters always type into the
// search field. A shortcut is Alt plus I, M or N, or Control plus Option
// plus the letter on a Mac (Option alone types accents there, D19). It
// fires only while this palette is open and a job, or one of its action
// rows, is highlighted, and the key caps print the modifier. There is no
// listener while the palette is closed, so typing "i" in any other text
// field does nothing. The rule itself is in lib/paletteActions.ts.

import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Command } from 'cmdk'
import { Dialog as DialogPrimitive } from 'radix-ui'
import {
  Calendar,
  ChevronRight,
  ClipboardCheck,
  FileText,
  HardHat,
  Image as ImageIcon,
  MapPin,
  MessageSquare,
  NotepadText,
  Receipt,
  Search,
  Target,
  UserPlus,
  Users,
  UsersRound,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Button, Chip, Icon, KeyCap } from './fh/index.ts'
import { recentRecords, universalSearch } from '../lib/universalSearch.ts'
import { readRecent } from '../lib/recentRecords.ts'
import type { SearchResult, SearchResults, SearchStatus } from '../lib/universalSearch.ts'
import {
  actionForShortcut,
  paletteActions,
  shortcutCombo,
  shortcutModifier,
} from '../lib/paletteActions.ts'
import type { PaletteAction, PaletteActionId, PaletteJob } from '../lib/paletteActions.ts'
import { openCapture } from '../lib/captureAttach.ts'
import { useAuth } from '../contexts/AuthContext.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { useOrgScope, type OrgScope } from '../lib/orgScope.ts'
import { useDocumentCompanyName } from '../lib/companyBranding.ts'
import type { OrgRole } from '../lib/permissions.ts'
import { TOUCH_ONLY, matchPlaces, placeAllowed, placesFor, type SearchPlace } from '../lib/searchPlaces.ts'
import { useMediaQuery } from '../lib/useMediaQuery.ts'
import { useEngineEnabled } from '../lib/inbox.ts'
import { useAgentsOn } from '../lib/waiting.ts'
import DataErrorState from './DataErrorState.tsx'
import '../styles/command-palette.css'
import { plainError } from '../lib/serviceErrors.ts'

const ICON_FOR_KIND: Record<string, LucideIcon> = {
  lead: Target,
  quote: FileText,
  job: HardHat,
  invoice: Receipt,
  client: Users,
  task: ClipboardCheck,
  teammate: UsersRound,
  note: NotepadText,
  event: Calendar,
  file: FileText,
  photo: ImageIcon,
}

const ICON_FOR_ACTION: Record<PaletteActionId, LucideIcon> = {
  invoice: FileText,
  message: MessageSquare,
  note: NotepadText,
  navigate: MapPin,
}

const EMPTY_RESULTS: SearchResults = { leads: [], quotes: [], jobs: [], invoices: [], clients: [], tasks: [], teammates: [], notes: [], events: [], files: [], total: 0 }

// Row values. cmdk tracks the highlighted row by value, so these say what
// a highlight means: a job row, or an action row of a job.
const jobValue = (result: SearchResult) => result.id
const actionValue = (jobId: string, actionId: PaletteActionId) => `act:${jobId}:${actionId}`

function jobIdOfValue(value: string, jobs: SearchResult[]): string | null {
  if (value.startsWith('job:')) return jobs.find((j) => j.id === value)?.job?.id ?? null
  if (value.startsWith('act:')) return value.slice(4, value.lastIndexOf(':'))
  return null
}

// A job's line under its title. Its stage is the chip at the row's end.
function jobLine(job: PaletteJob) {
  const title = job.job_title?.trim()
  return [title ? job.name : null, job.address?.trim() || null].filter(Boolean).join(', ')
}

type PaletteRowProps = {
  value: string
  icon: LucideIcon
  title: string
  sub?: string
  /** A record's status and amount, kept whole at the row's end. */
  status?: SearchStatus
  amount?: string
  chevron?: boolean
  keys?: { modifier: string; key: string }
  shortcut?: string
  onSelect: () => void
}

function PaletteRow({ value, icon, title, sub, status, amount, chevron, keys, shortcut, onSelect }: PaletteRowProps) {
  return (
    <Command.Item
      value={value}
      onSelect={onSelect}
      className={sub ? 'fhp-item fhp-item--rich' : 'fhp-item'}
      aria-keyshortcuts={shortcut}
    >
      <Icon icon={icon} size={22} className="fhp-item__icon" />
      <span className="fhp-item__body">
        <span className="fhp-item__title">{title}</span>
        {sub ? <span className="fhp-item__sub">{sub}</span> : null}
      </span>
      {amount || status ? (
        <span className="fhp-item__end">
          {amount ? <span className="fhp-item__money">{amount}</span> : null}
          {status ? <Chip label={status.label} tone={status.tone} /> : null}
        </span>
      ) : null}
      {keys ? (
        <span className="fhp-keys" aria-hidden="true">
          <KeyCap>{keys.modifier}</KeyCap>
          <KeyCap>{keys.key}</KeyCap>
        </span>
      ) : null}
      {chevron ? <Icon icon={ChevronRight} size={18} className="fhp-item__chevron" /> : null}
    </Command.Item>
  )
}

export default function CommandPalette() {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [resultSnapshot, setResultSnapshot] = useState<{ userId: string; scope: OrgScope; role: OrgRole; query: string; data: SearchResults } | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [retryTick, setRetryTick] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  // The records opened last, offered before anything is typed (nav-copy-13).
  const [recent, setRecent] = useState<SearchResult[]>([])
  // The highlighted row's cmdk value, and the job the Actions group is for.
  const [highlight, setHighlight] = useState('')
  const [activeJobId, setActiveJobId] = useState<string | null>(null)
  const navigate = useNavigate()
  const { user } = useAuth()
  const orgScope = useOrgScope(user?.id)
  // Invoices are found and shown by their printed number (formats-1).
  const companyName = useDocumentCompanyName(orgScope)
  const { canCreateFinancialDocs, role, isPartner, loading: membershipLoading, error: membershipError, refresh: refreshMembership } = useMembership()
  const engineEnabled = useEngineEnabled()
  // Waits for you is offered only where the menu offers it (nav-copy-r1).
  const agentsOn = useAgentsOn()
  // Keyboard shortcuts only where a keyboard is likely, never on a phone (nav-copy-x1).
  const keyboard = !useMediaQuery(TOUCH_ONLY)
  // Old-company rows disappear in the render that changes workspace, before
  // the next request starts. Late answers are also rejected by effect cleanup.
  const results = !membershipLoading && !membershipError && resultSnapshot && resultSnapshot.userId === user?.id && resultSnapshot.scope === orgScope && resultSnapshot.role === role && resultSnapshot.query === query.trim()
    ? resultSnapshot.data
    : EMPTY_RESULTS

  const env = useMemo(
    () => (typeof navigator === 'undefined' ? {} : { userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints }),
    [],
  )
  const modifier = shortcutModifier(env)

  useEffect(() => {
    function onKey(e: globalThis.KeyboardEvent) {
      // This listener already exists before the portal mounts. Keep Escape
      // responsive while Radix registers its dismissal layer, while allowing
      // a nested dialog or an IME to consume the key first.
      if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) {
        setOpen(false)
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        // Below 900 px the header Search opens the search screen; the
        // shortcut asks for the same thing (the shell routes it there).
        if (window.innerWidth < 900) {
          window.dispatchEvent(new CustomEvent('fh:open-palette'))
          return
        }
        setOpen((v) => !v)
      }
    }
    function onOpenEvt() {
      if (typeof window !== 'undefined' && window.innerWidth >= 900) setOpen(true)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('fh:open-palette', onOpenEvt)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('fh:open-palette', onOpenEvt)
    }
  }, [])

  useEffect(() => {
    if (!open) {
      setQuery('')
      setResultSnapshot(null)
      setSearching(false)
      setSearchError('')
      setHighlight('')
      setActiveJobId(null)
      setRecent([])
    }
  }, [open])

  useEffect(() => {
    if (!open || !user?.id || membershipLoading || membershipError || !role || orgScope === undefined) return
    let cancelled = false
    void recentRecords(readRecent(user.id), user.id, orgScope, role, companyName).then((rows) => {
      if (!cancelled) setRecent(rows)
    })
    return () => { cancelled = true }
  }, [open, user?.id, orgScope, role, companyName, membershipLoading, membershipError])

  useEffect(() => {
    if (!open) return
    const q = query.trim()
    if (!q || !user?.id) {
      setResultSnapshot(null)
      setSearching(false)
      setSearchError('')
      return
    }
    setSearching(true)
    setSearchError('')
    // Do not issue an owner-scoped search while the company is unresolved.
    if (membershipLoading || orgScope === undefined) return
    if (membershipError || !role) {
      setResultSnapshot(null)
      setSearching(false)
      setSearchError('Workspace access could not be confirmed.')
      return
    }
    let cancelled = false
    const t = setTimeout(async () => {
      try {
        const data = await universalSearch(q, user.id, orgScope, role, companyName)
        if (!cancelled) setResultSnapshot({ userId: user.id, scope: orgScope, role, query: q, data })
      } catch (e: unknown) {
        if (!cancelled) {
          setResultSnapshot(null)
          setSearchError(plainError(e, 'Search is unavailable right now.'))
        }
      } finally {
        if (!cancelled) setSearching(false)
      }
    }, 200)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [query, open, user?.id, orgScope, role, companyName, membershipLoading, membershipError, retryTick])

  function go(to: string) {
    setOpen(false)
    navigate(to)
  }

  function runAction(action: PaletteAction, job: PaletteJob) {
    setOpen(false)
    if (action.id === 'note') {
      openCapture({ jobId: job.id })
    } else if (action.event) {
      window.dispatchEvent(new CustomEvent(action.event))
    } else if (action.to?.startsWith('/')) {
      navigate(action.to)
    } else if (action.to?.startsWith('sms:')) {
      window.location.href = action.to
    } else if (action.to) {
      window.open(action.to, '_blank', 'noopener,noreferrer')
    }
  }

  const jobs = results.jobs
  const activeJob =
    jobs.find((j) => j.job?.id === activeJobId)?.job ?? jobs.find((j) => j.job)?.job ?? null
  const actions = paletteActions(activeJob, !membershipLoading && canCreateFinancialDocs, env)
  // A job is highlighted when the highlight sits on a job row or on one of
  // its action rows. Only then does a shortcut run.
  const jobHighlighted = highlight.startsWith('job:') || highlight.startsWith('act:')

  function onHighlight(value: string) {
    setHighlight(value)
    const id = jobIdOfValue(value, jobs)
    if (id) setActiveJobId(id)
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing || !activeJob || !jobHighlighted) return
    const hit = actionForShortcut(actions, e, env)
    if (!hit) return
    e.preventDefault()
    runAction(hit, activeJob)
  }

  function renderEntityGroup(heading: string, items: SearchResult[]) {
    if (!items.length) return null
    return (
      <Command.Group heading={heading} className="fhp-group">
        {items.map((item) => (
          <PaletteRow
            key={item.id}
            value={item.id}
            icon={ICON_FOR_KIND[item.kind] || FileText}
            title={item.title}
            sub={item.sub || undefined}
            status={item.status}
            amount={item.amount}
            chevron
            onSelect={() => go(item.to)}
          />
        ))}
      </Command.Group>
    )
  }

  function renderNavGroup(heading: string, items: SearchPlace[]) {
    if (!items.length) return null
    return (
      <Command.Group heading={heading} className="fhp-group">
        {items.map((it) => (
          <PaletteRow
            key={it.id}
            value={`nav:${it.id}`}
            icon={it.icon}
            title={it.label}
            sub={it.hint || undefined}
            onSelect={() => go(it.to)}
          />
        ))}
      </Command.Group>
    )
  }

  const hasQuery = query.trim().length > 0
  // The commands and screens this person may open (the same rule the shell
  // applies before it draws a screen), and those the typed text matches.
  const access = { role, pending: membershipLoading || Boolean(membershipError), isPartner, engineEnabled, agentsOn, keyboard }
  const places = placesFor(access)
  const placeHits = hasQuery ? matchPlaces(query, [...places.commands, ...places.screens]) : []
  const found = results.total + placeHits.length
  const hasResults = found > 0
  const trimmed = query.trim()
  // What the status line says. A failed search speaks through its own alert.
  const status = !hasQuery || (!searching && searchError) ? ''
    : hasResults ? `${found} ${found === 1 ? 'result' : 'results'}`
    : searching ? 'Searching'
    : `Nothing matched "${trimmed}".`

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fhp-scrim" />
        <DialogPrimitive.Content
          className="fhp-panel"
          onOpenAutoFocus={() => {
            returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
          }}
          onCloseAutoFocus={(event) => {
            // This palette opens from shortcuts and a shell button, not a
            // Radix Trigger. Restore the actual launcher after dismissal.
            event.preventDefault()
            const target = returnFocusRef.current
            returnFocusRef.current = null
            if (target?.isConnected) target.focus({ preventScroll: true })
          }}
        >
          <DialogPrimitive.Title className="fhc-vh">Command palette</DialogPrimitive.Title>
          <DialogPrimitive.Description className="fhc-vh">
            Search jobs, customers and documents, or run a quick action.
          </DialogPrimitive.Description>
          <Command
            className="fhp-cmd"
            label="Search jobs, customers and documents"
            shouldFilter={false}
            loop
            value={highlight}
            onValueChange={onHighlight}
            onKeyDown={onKeyDown}
          >
            <div className="fhp-search">
              <Icon icon={Search} size={24} />
              <Command.Input
                ref={inputRef}
                className="fhp-input"
                placeholder="Search jobs, customers, and screens"
                value={query}
                onValueChange={setQuery}
              />
              <KeyCap>esc</KeyCap>
              <DialogPrimitive.Close asChild>
                <Button variant="quiet" size="md" className="fhp-cancel">Cancel</Button>
              </DialogPrimitive.Close>
            </div>
            <p className="fhc-vh" role="status">{status}</p>
            <Command.List className="fhp-list">
              {hasQuery ? (
                <>
                  {searching && !hasResults && (
                    <div className="fhp-note">Searching</div>
                  )}
                  {!searching && searchError && (
                    <div onKeyDown={(e) => {
                      // cmdk consumes Enter for option selection. Let Retry
                      // keep its native button activation instead.
                      if (e.key === 'Enter' || e.key === ' ') e.stopPropagation()
                    }}>
                      <DataErrorState compact title={searchError} message="" onRetry={() => {
                        inputRef.current?.focus({ preventScroll: true })
                        if (membershipError || !role) void refreshMembership()
                        setRetryTick((n) => n + 1)
                      }} />
                    </div>
                  )}
                  {!searching && !searchError && !hasResults && (
                    <>
                      <div className="fhp-note">Nothing matched "{trimmed}".</div>
                      {/* The next step, as on the phone search: a new customer by that name. */}
                      {placeAllowed('/clients/new', access) && (
                        <PaletteRow
                          value="next:new-customer"
                          icon={UserPlus}
                          title={`New customer named ${trimmed}`}
                          onSelect={() => go(`/clients/new?text=${encodeURIComponent(trimmed)}`)}
                        />
                      )}
                    </>
                  )}
                  {renderNavGroup('Go to', placeHits)}
                  {jobs.length > 0 && (
                    <Command.Group heading="Jobs" className="fhp-group">
                      {jobs.map((item) => (
                        <PaletteRow
                          key={item.id}
                          value={jobValue(item)}
                          icon={ICON_FOR_KIND.job}
                          title={item.job ? item.job.job_title?.trim() || item.job.name : item.title}
                          sub={(item.job ? jobLine(item.job) : item.sub) || undefined}
                          status={item.status}
                          amount={item.amount}
                          chevron
                          onSelect={() => go(item.to)}
                        />
                      ))}
                    </Command.Group>
                  )}
                  {activeJob && actions.length > 0 && (
                    <Command.Group heading="Actions" className="fhp-group">
                      {actions.map((action) => (
                        <PaletteRow
                          key={action.id}
                          value={actionValue(activeJob.id, action.id)}
                          icon={ICON_FOR_ACTION[action.id]}
                          title={action.label}
                          keys={action.key ? { modifier, key: action.key } : undefined}
                          shortcut={action.key ? shortcutCombo(action.key, env) : undefined}
                          onSelect={() => runAction(action, activeJob)}
                        />
                      ))}
                    </Command.Group>
                  )}
                  {renderEntityGroup('Leads', results.leads)}
                  {renderEntityGroup('Quotes', results.quotes)}
                  {renderEntityGroup('Invoices', results.invoices)}
                  {renderEntityGroup('Customers', results.clients)}
                  {renderEntityGroup('Tasks', results.tasks)}
                  {renderEntityGroup('Team', results.teammates)}
                  {renderEntityGroup('Documents', results.files)}
                  {renderEntityGroup('Notes', results.notes)}
                  {renderEntityGroup('Schedule', results.events)}
                </>
              ) : (
                <>
                  <Command.Empty className="fhp-note">Type to search across everything.</Command.Empty>
                  {renderEntityGroup('Recent', recent)}
                  {renderNavGroup('Quick actions', places.commands)}
                  {renderNavGroup('Go to', places.screens)}
                </>
              )}
            </Command.List>
            <div className="fhp-foot">
              <span className="fhp-hint">
                <span className="fhp-hint__keys">
                  <KeyCap label="Up arrow">↑</KeyCap>
                  <KeyCap label="Down arrow">↓</KeyCap>
                </span>
                <span>to move,</span>
              </span>
              <span className="fhp-hint">
                <KeyCap label="Enter">↵</KeyCap>
                <span>to open,</span>
              </span>
              <span className="fhp-hint">
                <KeyCap>esc</KeyCap>
                <span>to close.</span>
              </span>
              {/* The rest of the keys, on the shortcuts screen (craft-wide-9). */}
              <span className="fhp-hint">
                <span>Outside search,</span>
                <KeyCap label="Question mark">?</KeyCap>
                <span>lists every shortcut.</span>
              </span>
            </div>
          </Command>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
