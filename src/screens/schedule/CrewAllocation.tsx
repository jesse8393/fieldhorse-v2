import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { orgMembersList, type OrgMember } from '../../lib/orgApi.ts'
import { allocationConflicts, fetchAllocationEvents, namesInWords, CrewAssignmentUnavailableError, type AllocationConflict, type AllocationEvent, type VisitWindow } from '../../lib/scheduleAllocation.ts'
import { dateAndTime, timeOfDay, toYmd } from '../../lib/dates.ts'
import { timeRangeLabel } from '../../lib/scheduleBoard.ts'

// How many people the crew list shows before it offers a search.
const SEARCH_FROM = 6

type Props = {
  orgId: string; visits: VisitWindow[]; assignedIds: string[]; onChange: (ids: string[]) => void; editingId?: string; disabled?: boolean; readOnly?: boolean
  /** Moves this visit to start at a time ("11:30"), when someone it needs is booked until then. */
  onStartAt?: (time: string) => void
  /** Told which visits in the way the list shows, so Save knows which ones the person has seen. */
  onConflicts?: (conflicts: AllocationConflict[]) => void
  /** Changed to read who is booked again, such as after Save found a new visit in the way. */
  refresh?: number
  /** Told the names of the people ticked who are on another visit at this time. */
  onDoubleBooked?: (names: string[]) => void
}

/**
 * When someone is booked, in words: "Booked 7 to 11:30 am on" the
 * visit in the way (flows-ops-19). The day is said too when it is not the
 * first visit's day.
 */
function bookedWhen(conflict: AllocationConflict, visits: VisitWindow[]): string {
  const start = new Date(conflict.start_at)
  const end = new Date(conflict.end_at)
  const sameDay = toYmd(start) === toYmd(end)
  const range = sameDay ? timeRangeLabel(start, end) : `${dateAndTime(start)} to ${dateAndTime(end)}`
  const day = sameDay && visits[0] && toYmd(start) !== toYmd(visits[0].start_at)
    ? `${start.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}, `
    : ''
  return `Booked ${day}${range}`
}

/**
 * The line under the crew when someone ticked is on another visit at this
 * time: "Luis Ortega is on another visit at this time. Save books them on
 * both." (flows-ops-19).
 */
function doubleBookedLine(names: string[]): string {
  return `${namesInWords(names)} ${names.length === 1 ? 'is' : 'are'} on another visit at this time. Save books them on both.`
}

/** A visit in the way, for the list under the warning: its day, then its times. */
function clashWhen(conflict: AllocationConflict): string {
  const start = new Date(conflict.start_at)
  const end = new Date(conflict.end_at)
  if (toYmd(start) !== toYmd(end)) return `${dateAndTime(start, { weekday: true })} to ${dateAndTime(end, { weekday: true })}`
  return `${start.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}, ${timeRangeLabel(start, end)}`
}

/** "11:30" when the visits in the way all end later the same day as a one time visit starts, so it can start after them. */
function startAfter(busy: AllocationConflict[], visits: VisitWindow[]): string | null {
  if (visits.length !== 1 || !busy.length || busy.some((conflict) => !conflict.eventId)) return null
  const start = new Date(visits[0].start_at)
  const end = new Date(Math.max(...busy.map((conflict) => Date.parse(conflict.end_at))))
  if (toYmd(end) !== toYmd(start) || end.getTime() <= start.getTime()) return null
  return `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`
}

export default function CrewAllocation({ orgId, visits, assignedIds, onChange, editingId, disabled, readOnly, onStartAt, onConflicts, refresh = 0, onDoubleBooked }: Props) {
  const [members, setMembers] = useState<OrgMember[]>([])
  const [events, setEvents] = useState<AllocationEvent[]>([])
  const [rosterState, setRosterState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [availability, setAvailability] = useState<'loading' | 'ready' | 'failed' | 'absent'>('loading')
  const [attempt, setAttempt] = useState(0)
  const [search, setSearch] = useState('')

  useEffect(() => {
    let alive = true
    setMembers([])
    setRosterState('loading')
    orgMembersList().then((result) => {
      if (!alive) return
      if (result.org_id !== orgId) { setRosterState('failed'); return }
      setMembers(result.members)
      setRosterState('ready')
    }).catch(() => { if (alive) setRosterState('failed') })
    return () => { alive = false }
  }, [orgId, attempt])

  useEffect(() => {
    let alive = true
    setEvents([])
    setAvailability('loading')
    if (!visits.length) return () => { alive = false }
    const timer = window.setTimeout(() => {
      fetchAllocationEvents(orgId, visits).then((rows) => {
        if (alive) { setEvents(rows); setAvailability('ready') }
      }).catch((error) => { if (alive) setAvailability(error instanceof CrewAssignmentUnavailableError ? 'absent' : 'failed') })
    }, 250)
    return () => { alive = false; window.clearTimeout(timer) }
  }, [orgId, visits, attempt, refresh])

  const conflicts = useMemo(() => allocationConflicts(visits, members.map((member) => member.user_id), events, editingId), [visits, members, events, editingId])
  const conflictsSeen = useRef(onConflicts)
  conflictsSeen.current = onConflicts
  useEffect(() => { conflictsSeen.current?.(availability === 'ready' ? conflicts : []) }, [conflicts, availability])
  const shown = members.filter((member) => [member.name, member.email, member.role].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  const missing = assignedIds.filter((id) => !members.some((member) => member.user_id === id))
  const selectedConflicts = availability === 'ready' ? conflicts.filter((conflict) => assignedIds.includes(conflict.userId)) : []
  const nameOf = (userId: string) => members.find((member) => member.user_id === userId)?.name || 'Someone on this visit'
  const doubleBooked = [...new Set(selectedConflicts.map((conflict) => conflict.userId))].map(nameOf)
  const bookedTwice = useRef(onDoubleBooked)
  bookedTwice.current = onDoubleBooked
  const doubleBookedKey = doubleBooked.join('|')
  useEffect(() => { bookedTwice.current?.(doubleBookedKey ? doubleBookedKey.split('|') : []) }, [doubleBookedKey])
  const unavailable = rosterState === 'failed' || availability === 'failed'

  // Nobody to assign: a company of one (unless an old assignment needs
  // showing), or a database that has no crew columns yet. Show nothing
  // rather than a warning the person can do nothing about.
  if (availability === 'absent') return null
  if (rosterState === 'ready' && members.length <= 1 && assignedIds.length === 0) return null

  return (
    <section className="fhev-crew" aria-label="Crew allocation">
      <div className="fhev-crew__heading"><h2>Crew availability</h2><span>{assignedIds.length} assigned</span></div>
      {/* One line (flows-ops-20). Time off counts once it is on the schedule as a visit. */}
      <p className="fhev-crew__note">Checked against this company's visits.</p>
      {readOnly && <p>Only an owner, admin or manager can assign crew or move an assigned visit.</p>}
      {unavailable && <div role="status" className="fhev-crew__error"><p>{rosterState === 'failed' ? 'Team roster unavailable.' : 'Crew scheduling unavailable. Availability could not be verified.'} Unassigned visits can still be saved.</p><button type="button" onClick={() => setAttempt((n) => n + 1)}>Try again</button></div>}
      {rosterState === 'loading' && <p role="status">Loading team roster</p>}
      {rosterState === 'ready' && <>
        {/* A search earns its room only on a crew too long to scan. */}
        {members.length > SEARCH_FROM && <label className="fhev-crew__search">Find crew<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name or role" /></label>}
        {shown.length === 0 && <p>{members.length ? 'No matching team members.' : 'No active team members.'}</p>}
        <div className="fhev-crew__members">
          {shown.map((member) => {
            const busy = conflicts.filter((conflict) => conflict.userId === member.user_id)
            const checked = assignedIds.includes(member.user_id)
            const first = availability === 'ready' ? busy[0] : undefined
            // A booked person can still be ticked: a small crew can do two
            // short visits at one site, and an owner is on every job. The
            // row says which visit is in the way, opens it, and offers to
            // start this one after it; Save books them on both (flows-ops-19).
            const after = first && !readOnly && onStartAt ? startAfter(busy, visits) : null
            const bookedId = `fhev-booked-${member.user_id}`
            return <div key={member.user_id} className="fhev-crew__member">
              <label className="fhev-crew__pick">
                <input type="checkbox" checked={checked} disabled={disabled || readOnly || availability !== 'ready'}
                  aria-describedby={first ? bookedId : undefined}
                  onChange={() => onChange(checked ? assignedIds.filter((id) => id !== member.user_id) : [...assignedIds, member.user_id])} />
                <span><strong>{member.name || member.email || 'Team member'}</strong><small>{first ? member.role : `${member.role} · ${availability !== 'ready' ? 'Availability unknown' : 'No scheduled conflicts'}`}</small></span>
              </label>
              {first && (
                <p id={bookedId} className="fhev-crew__booked">
                  {bookedWhen(first, visits)} on {first.eventId ? <Link to={`/schedule/${encodeURIComponent(first.eventId)}/edit`}>{first.title}</Link> : first.title}
                  {busy.length > 1 && `, and ${busy.length - 1} more`}
                </p>
              )}
              {after && (
                <button type="button" className="fhev-crew__after" disabled={disabled} onClick={() => onStartAt?.(after)}>
                  Start at {timeOfDay(new Date(`2000-01-01T${after}:00`))}
                </button>
              )}
            </div>
          })}
        </div>
      </>}
      {missing.length > 0 && rosterState === 'ready' && <div className="fhev-crew__error"><p>{missing.length} assigned {missing.length === 1 ? 'person is' : 'people are'} absent from the current roster. Check before saving.</p>{!readOnly && <button type="button" disabled={disabled} onClick={() => onChange(assignedIds.filter((id) => !missing.includes(id)))}>Remove unavailable members</button>}</div>}
      {/* A warning, not a refusal. Under it, every visit in the way of
          someone ticked, with its link, day and time: a row above names
          only the first (flows-ops-19). */}
      {doubleBooked.length > 0 && <div className="fhev-crew__warn">
        <p role="status">{doubleBookedLine(doubleBooked)}</p>
        <ul aria-label="Visits in the way">{selectedConflicts.map((conflict, index) => <li key={`${conflict.userId}-${conflict.eventId}-${conflict.occurrence}-${index}`}>
          {nameOf(conflict.userId)}: {conflict.eventId ? <Link to={`/schedule/${encodeURIComponent(conflict.eventId)}/edit`}>{conflict.title}</Link> : conflict.title}, {clashWhen(conflict)}
        </li>)}</ul>
      </div>}
      {availability === 'loading' && visits.length > 0 && <p role="status">Checking all visit dates</p>}
    </section>
  )
}
