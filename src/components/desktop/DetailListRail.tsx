// DetailListRail, desktop master-detail list rail (1440px and wider).
//
// Sits to the left of the job/lead/quote detail so the operator can flip
// between records without bouncing back to the board, the email-client
// pattern. The URL stays the single source of truth: every row is a router
// link to the exact same routes the list screens use (craft-wide-10, so
// Command click, a middle click and Open in new tab work), and the rail
// derives its surface (jobs / leads / quotes) from the current pathname.
// Reuses the cached useJobs() query, so mounting the rail costs zero
// extra network on top of what the boards already fetched.
//
// The rail itself persists across detail navigations (it lives OUTSIDE
// the keyed ContactDetail in App.tsx), so its scroll position and search
// text survive while the detail pane remounts clean per record.

import { useMemo, useState, type MouseEvent } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.tsx'
import { useJobs, useJobsRealtime } from '../../lib/queries.ts'
import { useInfiniteRender } from '../../lib/useInfiniteRender.ts'
import { hapticTap } from '../../lib/haptics.ts'
import { detailRoute, LIST_STAGE_META as STAGE_META } from '../../lib/stages.ts'
import { moneyCents } from '../../lib/format.ts'
import { prefetchJobDetail } from '../../screens/ContactDetail/hooks/useJobData.ts'
import './detail-list-rail.css'


export default function DetailListRail() {
  const { id: currentId } = useParams()
  const location = useLocation()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const { data: contacts = [] } = useJobs()
  // Keep the rail live: without this, a rename or new record made while
  // parked on a detail page would show stale until the next board visit.
  useJobsRealtime(user?.id, queryClient)
  const [search, setSearch] = useState('')

  const surface = location.pathname.startsWith('/leads')
    ? 'leads'
    : location.pathname.startsWith('/quotes')
      ? 'quotes'
      : 'jobs'

  // Same stage buckets the corresponding board screens use.
  const rows = useMemo(() => {
    let list = contacts.filter((c: any) =>
      surface === 'leads'
        ? (c.stage === 'lead' || c.stage === 'quote' || c.stage === 'lost')
        : surface === 'quotes'
          ? c.stage === 'quote'
          : (c.stage === 'job' || c.stage === 'invoice' || c.stage === 'closed')
    )
    const q = search.trim().toLowerCase()
    if (q) {
      list = list.filter((c: any) =>
        [c.name, c.job_title, c.address, c.phone]
          .filter(Boolean)
          .some((s: any) => String(s).toLowerCase().includes(q))
      )
    }
    return [...list].sort((a: any, b: any) =>
      new Date(b.updated_at || b.created_at || 0).getTime()
      - new Date(a.updated_at || a.created_at || 0).getTime()
    )
  }, [contacts, surface, search])

  const { visible, sentinelRef, hasMore } = useInfiniteRender(rows, `${surface}|${search}`)

  // Route with the same logic each board uses, so a quote-stage lead
  // opens in the quote workspace, etc. Surface override keeps rail context
  // (a lead opened from the quotes rail stays in quote mode); otherwise the
  // canonical stage mapping.
  function routeOf(c: any): string {
    if (surface === 'quotes') return `/quotes/${c.id}?tab=quote`
    if (surface === 'leads') return `/leads/${c.id}`
    return detailRoute(c)
  }
  // A plain click on the record already open stays put; any other click
  // is the browser's (a new tab, a new window, the link's menu).
  function onRowClick(e: MouseEvent, c: any) {
    const plain = e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey
    if (!plain) return
    if (c.id === currentId) { e.preventDefault(); return }
    hapticTap()
  }

  const title = surface === 'leads' ? 'Leads' : surface === 'quotes' ? 'Quotes' : 'Jobs'

  return (
    <nav className="fh-detail-rail" aria-label={`${title} list`}>
      <div className="fh-detail-rail__head">
        <Link
          to={`/${surface}`}
          className="fh-detail-rail__title"
          title={`Back to the ${title} board`}
        >
          {title}
          <span className="fh-detail-rail__count">{rows.length}</span>
        </Link>
        <div className="fh-detail-rail__search">
          <Search size={13} aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search ${title.toLowerCase()}…`}
            aria-label={`Search ${title.toLowerCase()}`}
            autoComplete="off"
          />
        </div>
      </div>

      <ul className="fh-detail-rail__list">
        {visible.map((c: any) => {
          const meta = STAGE_META[c.stage] || STAGE_META.job
          // A job with no amount shows none, as before.
          const amt = Number(c.amount) ? moneyCents(c.amount) : null
          const isActive = c.id === currentId
          return (
            <li key={c.id}>
              <Link
                to={routeOf(c)}
                className={`fh-detail-rail__row${isActive ? ' is-active' : ''}`}
                onClick={(e) => onRowClick(e, c)}
                // Speed pass: warm the detail cache on hover/focus intent
                // so the click paints instantly. The rail is desktop-only,
                // so hover is a real signal here.
                onMouseEnter={() => prefetchJobDetail(queryClient, c.id, user?.id)}
                onFocus={() => prefetchJobDetail(queryClient, c.id, user?.id)}
                aria-current={isActive ? 'page' : undefined}
              >
                <span className="fh-detail-rail__dot" style={{ background: meta.color }} aria-hidden="true" />
                <span className="fh-detail-rail__body">
                  <span className="fh-detail-rail__name">{c.name || 'Unnamed'}</span>
                  <span className="fh-detail-rail__sub">
                    {c.job_title || meta.label}
                  </span>
                </span>
                {amt && <span className="fh-detail-rail__amt">{amt}</span>}
              </Link>
            </li>
          )
        })}
        {hasMore && <li ref={sentinelRef as any} aria-hidden="true" style={{ height: 1 }} />}
        {rows.length === 0 && (
          <li className="fh-detail-rail__empty">
            {search ? 'No matches.' : `No ${title.toLowerCase()} yet.`}
          </li>
        )}
      </ul>
    </nav>
  )
}
