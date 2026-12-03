// The leads list, /leads (PHASE9_PLAN Task 9, SPEC D55, D65). Open and
// quoted leads from fh_leads, soonest follow up first, then the newest.
// Each row is who, what they need, and a chip when an estimate is on the
// books. A row opens the lead. New lead goes to the create screen
// (/leads/new, Task 8). Lost leads stay out of the list, and so does a
// lead whose quote became a job: that deal is on the Jobs list now.
//
// The same component serves the phone and the desktop shell's 640 px
// column.

import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft, Plus, Users } from 'lucide-react'
import { Button, Chip, EmptyState, IconButton, Row, SkeletonRows } from '../../components/fh'
import DataErrorState from '../../components/DataErrorState.tsx'
import ListMore from '../../components/ListMore.tsx'
import { useAuth } from '../../contexts/AuthContext.tsx'
import { useLeads, useLeadVisits, useQuotes } from '../../lib/queries.ts'
import {
  followUpLine, leadChip, leadName, leadNeed, listedLeads, nextVisitByLead, sortLeads
} from '../../lib/leadsView.ts'
import { newRecordRoute, recordRoute } from '../../lib/records.ts'
import { hapticTap } from '../../lib/haptics.ts'
import { useListWindow } from '../../lib/useListWindow.ts'
import './leads.css'

export default function LeadsList() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const leadsQuery = useLeads(user?.id)
  const visitsQuery = useLeadVisits(user?.id)
  // The quotes say which leads became jobs. The list waits for them, so a
  // won lead never shows for a moment and the count is right the first
  // time. If they cannot be read, the leads still list.
  const quotesQuery = useQuotes(user?.id)
  const pending = leadsQuery.isPending || quotesQuery.isLoading

  const now = new Date()
  const rows = useMemo(() => sortLeads(listedLeads(leadsQuery.data ?? [], quotesQuery.data)), [leadsQuery.data, quotesQuery.data])
  const visits = nextVisitByLead(visitsQuery.data, now)
  // Long lists draw 40 rows at a time.
  const { count, showMore } = useListWindow(`leads:${user?.id || ''}`)
  const shown = rows.slice(0, count)
  // No open lead: the empty state holds New lead, so the header does not
  // repeat it (craft-phone-m3).
  const noLeads = leadsQuery.isSuccess && rows.length === 0

  // With nothing to go back to, Back opens Jobs in this screen's place,
  // so it always leads out and never returns to where it started.
  function goBack() {
    hapticTap()
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) navigate(-1)
    else navigate('/jobs', { replace: true })
  }

  let body
  if (pending) {
    body = <SkeletonRows rows={6} label="Loading leads" away />
  } else if (leadsQuery.isError) {
    body = (
      <DataErrorState
        title="Could not load your leads"
        message="Check your connection and try again."
        actionLabel="Try again"
        onRetry={() => { void leadsQuery.refetch() }}
      />
    )
  } else if (rows.length === 0) {
    body = (
      <EmptyState
        icon={Users}
        title="No open leads."
        action={<Button variant="primary" size="md" icon={Plus} to={newRecordRoute('lead')}>New lead</Button>}
      />
    )
  } else {
    body = (
      <>
      <ul className="fhl-rows" aria-label="Leads">
        {shown.map((lead) => {
          const chip = leadChip(lead, visits.get(lead.id))
          const next = chip
            ? <Chip label={chip.label} tone={chip.tone} />
            : followUpLine(lead, now)
          return (
            <Row
              key={lead.id}
              as="li"
              to={recordRoute('lead', lead.id)}
              title={leadName(lead)}
              subline={leadNeed(lead)}
              next={next}
            />
          )
        })}
      </ul>
      <ListMore shown={shown.length} total={rows.length} noun="leads" onMore={showMore} />
      </>
    )
  }

  return (
    <div className="fhl fhl--list">
      <header className="fhl-head">
        <IconButton aria-label="Back" icon={ChevronLeft} variant="plain" size={44} onClick={goBack} />
        <h1 className="fhl-list-title">Leads</h1>
        {!noLeads && <Button variant="secondary" size="mini" icon={Plus} to={newRecordRoute('lead')}>New lead</Button>}
      </header>
      {leadsQuery.isSuccess && !pending && rows.length > 0 && (
        <p className="fhl-count">{rows.length === 1 ? '1 open lead.' : `${rows.length} open leads.`}</p>
      )}
      <div className="fhl-body">{body}</div>
    </div>
  )
}
