// Crew, /crew. The foreman/crew landing page.
//
// Read-mostly view of the punching user's own data:
//   - Today's schedule slice (fh_schedule rows where assigned_to is
//     the caller, OR an unassigned visit created by the caller)
//   - Active punch + clock in/out controls (fh_time_punches)
//   - Own task list (fh_job_todos belonging to user_id) plus a
//     truthful "not-tracked" hint when no tasks exist
//
// No financial data (revenue, AR, won deals). Foreman+crew never see
// $ amounts. Build chrome stays consistent with the owner dashboard.
//
// Nothing reads as empty before the reads land (Phase 8 follow up A):
// until they do, the clock card says it is checking with both clock
// buttons off, and the metrics and tasks are skeletons. If any read fails
// the card says the clock could not be checked, with the one Try again
// (the reads go out together), Clock in stays off, and the lists say they
// could not load instead of that there is nothing. A running shift that a
// read found stays on the card with Clock out, whichever other read failed:
// this is the only place to end a shift that has no job. Only the latest
// load sets state, so a read that lands late never undoes a newer one.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Bell, Clock, PlayCircle, RotateCcw, Search, Square,
  ListChecks, AlertTriangle, ChevronRight,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { supabase } from '../lib/supabase.ts'
import {
  getActivePunch, listMyRecentPunches, workedMinutes, fetchMyDefaultRate, publishActivePunch, ALREADY_CLOCKED_OUT,
  rememberedActive, rememberRate, rememberedRate,
  type TimePunch,
} from '../lib/timePunches.ts'
import { clockIn, clockOut, noSignal, queuedClockIns, queuedIds, queuedPunchWrites, reopenPunch, withQueuedPunches } from '../lib/punchQueue.ts'
import { isNetworkError, resilientUpdate, subscribeOutbox } from '../lib/outbox.ts'
import { toastSuccess, toastError } from '../lib/toast.ts'
import { plainError } from '../lib/serviceErrors.ts'
import { recalcCost } from '../lib/stages.ts'
import OrgSwitcher from '../components/OrgSwitcher.tsx'
import PaletteKeyCap, { paletteShortcut } from '../components/desktop/PaletteKeyCap.tsx'
import DataErrorState from '../components/DataErrorState.tsx'
import LoadingValue from '../components/LoadingValue.tsx'
import { Button as FhButton, Field, SkeletonRows } from '../components/fh'
import { eventAssignees } from '../lib/scheduleAllocation.ts'
import { keepFocusOnRetry } from '../lib/retryFocus.ts'
import { inScheduleRange } from '../lib/queries.ts'
import { visitsOnDay } from '../lib/scheduleRange.ts'
import { timeOfDay, todayYmd } from '../lib/dates.ts'
import { CREW_SCHEDULE_COLUMNS, clockJobOptions, crewVisit, defaultClockJob, visitIsOver, type CrewScheduleRow } from '../lib/crewHome.ts'
import { SectionHead, Visit, WeekLink, deviceMaps } from './today/todayParts.tsx'

type ScheduleRow = CrewScheduleRow

type TodoRow = {
  id: string
  text: string
  job_id: string
  due_at: string | null
  done: boolean
  completed_at: string | null
}

function fmtTime(iso: string | null): string {
  if (!iso) return '\u2003'
  try {
    return timeOfDay(iso)
  } catch { return '\u2003' }
}

// How long Undo clock out stays on the card.
const UNDO_MS = 60_000
// How long after the clock control changes under the thumb (Clock in to
// Clock out, Clock out to Undo, Undo to Clock out) a tap on the new one is
// taken as the second tap of a double tap and ignored.
const SETTLE_MS = 1000

function fmtDayHeading(d: Date): string {
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
}

// Duration formatter for the display-font (Bebas Neue) metrics on Crew.
// Bebas Neue has only uppercase glyphs, so "0m" silently rendered as
// "0M" / "1h 30m" → "1H 30M" which the audit flagged as a bug. Using
// HH:MM digits and ":" avoids the case-sensitivity issue, they look
// identical in any font.
function fmtMinutes(min: number): string {
  const h = Math.floor(min / 60)
  const m = min % 60
  return `${h}:${String(m).padStart(2, '0')}`
}

export default function Crew() {
  const navigate = useNavigate()
  const { user, session } = useAuth()
  const { orgId, orgName, canApproveTimesheets, loading: memLoading } = useMembership()

  // The active punch is undefined until a read of it works, and it takes
  // every read of it that works, so a running shift shows even when another
  // read failed. The lists are null until a load where all four reads
  // worked, and they come in together: the page never pairs one list with
  // an empty line for another it could not read. A later load that fails
  // keeps what an earlier one brought.
  const [activePunch, setActivePunch] = useState<TimePunch | null | undefined>(undefined)
  const [recentPunches, setRecentPunches] = useState<TimePunch[] | null>(null)
  const [schedule, setSchedule] = useState<ScheduleRow[] | null>(null)
  const [tasks, setTasks] = useState<TodoRow[] | null>(null)
  // The latest load had a read that failed, any of the four.
  const [failed, setFailed] = useState(false)
  // The latest finished read of the active punch failed. Unlike `failed`,
  // a new load does not clear it, so Try again checks the clock again
  // instead of showing an older "Not clocked in" with Clock in on.
  const [punchStale, setPunchStale] = useState(false)
  // The latest read of the active punch failed for lack of signal, not
  // because the server said no (states-4).
  const [deadZone, setDeadZone] = useState(false)
  // Said on the card when a clock in kept on this phone was not added once
  // it was sent, with what the server has instead.
  const [notice, setNotice] = useState<string | null>(null)
  // Clock ins kept on this phone, to tell once they have gone from the
  // queue whether they landed.
  const keptIns = useRef<Set<string>>(new Set())
  const [punching, setPunching] = useState(false)
  // Punches with a clock in or out still waiting on this phone (states-4).
  const [queued, setQueued] = useState<ReadonlySet<string>>(() => new Set())
  // The shift this screen just clocked out, for the line that says when.
  const [lastOut, setLastOut] = useState<TimePunch | null>(null)
  // For a minute after Clock out the same shift can be taken back up, so a
  // slip of the thumb is one more tap to repair (flows-ops-16).
  const [undoable, setUndoable] = useState(false)
  // Right after a clock in, clock out or Undo the control under the thumb
  // is a different one in the same place: for a second it takes no tap, so
  // a double tap never undoes what its first tap did (review of
  // flows-ops-16). The ref answers at once; the state marks the control.
  const settlingRef = useRef(false)
  const [settling, setSettling] = useState(false)
  const settleTimer = useRef<number | undefined>(undefined)
  const settle = () => {
    settlingRef.current = true
    setSettling(true)
    window.clearTimeout(settleTimer.current)
    settleTimer.current = window.setTimeout(() => { settlingRef.current = false; setSettling(false) }, SETTLE_MS)
  }
  useEffect(() => () => window.clearTimeout(settleTimer.current), [])
  // Where focus goes once the control it was on has been swapped for
  // another, so a keyboard or screen reader user lands on Undo after Clock
  // out, and on Clock out after Undo.
  const focusNext = useRef<'undo' | 'out' | null>(null)
  const undoRef = useRef<HTMLButtonElement>(null)
  const clockOutRef = useRef<HTMLButtonElement>(null)
  // Queued clock outs whose job cost is worked out again once they send.
  const recalcAfterSync = useRef(new Map<string, string>())
  // Which job the next clock in attaches to. Defaults to the visit on now
  // or next so a punch is never orphaned or booked to the morning's job in
  // the afternoon (flows-ops-m4); '' means "no job" (general shift), which
  // is still valid. Once the person picks, their choice stays.
  const [clockJobId, setClockJobId] = useState<string>('')
  const jobChosen = useRef(false)
  // Re-render the meter every minute so the active-shift timer ticks.
  const [nowTick, setNowTick] = useState(0)
  const localDay = todayYmd()
  // Each load takes the next number and sets state only while it is the
  // latest: a read that lands after a newer load, or after a clock in or
  // out, never undoes what is on screen.
  const loadSeq = useRef(0)
  useEffect(() => () => { loadSeq.current += 1 }, [])
  // The clock card, where focus waits while Try again reads again.
  const clockCardRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const t = window.setInterval(() => setNowTick((n) => n + 1), 60_000)
    return () => window.clearInterval(t)
  }, [])

  useEffect(() => {
    if (!undoable) return
    const t = window.setTimeout(() => setUndoable(false), UNDO_MS)
    return () => window.clearTimeout(t)
  }, [undoable, lastOut])

  // Focus follows the control that took the place of the one it was on,
  // once the write is done and that control can take it.
  useEffect(() => {
    if (punching) return
    if (focusNext.current === 'undo' && undoRef.current) undoRef.current.focus()
    else if (focusNext.current === 'out' && clockOutRef.current) clockOutRef.current.focus()
    else return
    focusNext.current = null
  }, [undoable, activePunch, punching])

  const load = useCallback(async (): Promise<{ active: TimePunch | null; recent: TimePunch[] } | undefined> => {
    if (!user) return
    const seq = ++loadSeq.current
    // With no signal at all the reads could only fail, after a wait: they
    // are not sent, and the card says at once that the clock could not be
    // checked (Try again included), with no checking state in between.
    const offline = noSignal()
    const unreachable = () => Promise.reject(new TypeError('Failed to fetch'))
    if (!offline) setFailed(false)
    // Today window (local midnight to local midnight + 1 day, ISO)
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    const end = new Date(start)
    end.setDate(end.getDate() + 1)

    // The punch reads throw when they fail, here only: their other
    // callers keep getting null and an empty list. A failed read must
    // never read as "Not clocked in" with Clock in on. Each read settles
    // on its own, so one that fails does not take the others with it.
    const [active, recent, sched, todos, waiting, rate] = await Promise.allSettled([
      offline ? unreachable() : getActivePunch(user.id, { throwOnError: true }),
      offline ? unreachable() : listMyRecentPunches(user.id, 10, { throwOnError: true }),
      offline ? unreachable() : inScheduleRange(
        supabase.from('fh_schedule').select(CREW_SCHEDULE_COLUMNS)
          .eq(orgId ? 'org_id' : 'user_id', orgId || user.id),
        start.toISOString(), end.toISOString()
      ).order('start_at', { ascending: true }),
      offline ? unreachable() : supabase
        .from('fh_job_todos')
        .select('id, text, job_id, due_at, done, completed_at')
        // Show tasks assigned to me, OR, if no assigned_to is set :
        // tasks I created. This lets the page work both for the
        // owner-of-one (legacy: every task user_id = self) and for
        // multi-member orgs (managers assign via assigned_to).
        .or(`assigned_to.eq.${user.id},and(assigned_to.is.null,user_id.eq.${user.id})`)
        .eq('done', false)
        .order('due_at', { ascending: true, nullsFirst: false })
        .limit(8),
      // Clock ins and outs still on this phone are newer than any read.
      queuedPunchWrites(user.id),
      // The member's rate, kept on the phone for a clock out with no signal.
      offline ? unreachable() : fetchMyDefaultRate(user.id, orgId),
    ])
    // A newer load (or a clock in or out) has taken over.
    if (seq !== loadSeq.current) return
    if (rate.status === 'fulfilled') rememberRate(user.id, orgId, rate.value)
    if (waiting.status === 'fulfilled') for (const id of queuedClockIns(waiting.value)) keptIns.current.add(id)
    setDeadZone(active.status === 'rejected' && isNetworkError(active.reason))
    if (active.status === 'fulfilled') {
      const entries = waiting.status === 'fulfilled' ? waiting.value : []
      const known = recent.status === 'fulfilled' ? recent.value : []
      const running = withQueuedPunches(active.value, known, entries)
      setActivePunch(running)
      // The header shows the same running shift, a queued one included.
      publishActivePunch(user.id, running)
      setQueued(queuedIds(entries))
      setPunchStale(false)
    } else {
      setPunchStale(true)
      // The server could not be asked, but a clock in still waiting on this
      // phone is known: it stays on the card with Clock out, as when the
      // app is opened again in a dead zone.
      const entries = waiting.status === 'fulfilled' ? waiting.value : []
      const kept = withQueuedPunches(null, [], entries)
      if (kept) {
        setActivePunch(kept)
        publishActivePunch(user.id, kept)
        setQueued(queuedIds(entries))
      }
    }
    if (
      active.status === 'fulfilled'
      && recent.status === 'fulfilled'
      && sched.status === 'fulfilled' && !sched.value.error
      && todos.status === 'fulfilled' && !todos.value.error
    ) {
      setRecentPunches(recent.value)
      setSchedule(visitsOnDay((sched.value.data || []) as ScheduleRow[], start).filter((event) => {
        const assigned = eventAssignees(event)
        return assigned.includes(user.id) || (assigned.length === 0 && event.user_id === user.id)
      }))
      setTasks(((todos.value.data || []) as TodoRow[]))
    } else {
      setFailed(true)
    }
    return active.status === 'fulfilled'
      ? { active: active.value, recent: recent.status === 'fulfilled' ? recent.value : [] }
      : undefined
  }, [user, orgId])

  // The clock reads again whenever the session is published again (a token
  // refresh, or a sign in from another tab), so a shift started or ended
  // elsewhere shows here. The user object itself stays the same across a
  // refresh, so the session is what marks it.
  useEffect(() => { if (!memLoading) load() }, [memLoading, load, session, localDay])

  // When the offline queue sends something, the clock is read again, so a
  // shift kept on this phone shows as the server now has it.
  useEffect(() => {
    if (!user) return
    let last = -1
    return subscribeOutbox((count) => {
      const sent = last >= 0 && count < last
      last = count
      void queuedPunchWrites(user.id).then(async (entries) => {
        const ids = queuedIds(entries)
        setQueued(ids)
        const stillKept = queuedClockIns(entries)
        const gone = [...keptIns.current].filter((id) => !stillKept.has(id))
        keptIns.current = stillKept
        if (!sent) return
        for (const [punchId, contactId] of recalcAfterSync.current) {
          if (ids.has(punchId)) continue
          recalcAfterSync.current.delete(punchId)
          recalcCost(contactId, user.id).catch(() => {})
        }
        const read = await load()
        // A clock in that left the queue but is not on the server was
        // refused, most often because a shift was already running (one
        // open shift per person). Say so with what the server has.
        if (!read || gone.length === 0) return
        const landed = new Set([read.active?.id, ...read.recent.map((p) => p.id)])
        if (gone.every((id) => landed.has(id))) return
        setNotice(read.active
          ? `A shift was already running since ${fmtTime(read.active.punch_in_at)}, so the clock in kept on this phone was not added.`
          : 'The clock in kept on this phone was not added. Clock in again if you are working.')
      })
    })
  }, [user, load])

  // A load where every read worked has brought the lists in.
  const listsLoaded = schedule !== null
  // A read of the active punch has worked: whether there is a shift is known.
  const punchKnown = activePunch !== undefined
  // Everything the card says waits on the reads: no running shift is known,
  // and either the first reads are out or the last read of the clock failed
  // and Try again is reading it again.
  const checking = !failed && !activePunch && (!listsLoaded || punchStale)
  // The clock could not be checked for lack of signal, and the phone knows
  // of no running shift (none kept here, none remembered from the last read
  // that worked): Clock in still works, kept on this phone with the time of
  // the tap. The card never says "Not clocked in" here (states-4).
  const canKeepClockIn = failed && deadZone && !activePunch && !rememberedActive()
  // Try again reads everything again; focus waits on the clock card.
  const retry = () => {
    keepFocusOnRetry(clockCardRef.current)
    void load()
  }
  // Navigate opens Apple Maps on an iPhone or iPad, Google Maps elsewhere.
  const maps = deviceMaps()
  // A metric shows its number only once its reads are in: a skeleton while
  // they are out, and nothing at all after a read that failed.
  const metric = (ready: boolean, value: () => ReactNode, label: string) =>
    ready ? value() : failed ? '\u2003' : <LoadingValue label={label} width={56} height={20} />

  // Today's jobs, one choice each, the pick-list for clock in: the customer
  // with what happens there.
  const visits = (schedule ?? []).map(crewVisit)
  const todayJobs = clockJobOptions(visits)

  // Each read of the schedule sets the default by the clock, until the
  // person makes a choice of their own.
  useEffect(() => {
    if (!schedule) return
    if (jobChosen.current && (!clockJobId || schedule.some(visit => visit.contact_id === clockJobId))) return
    jobChosen.current = false
    setClockJobId(defaultClockJob(schedule.map(crewVisit), Date.now()))
  }, [schedule, nowTick, clockJobId])

  async function doClockIn() {
    // Only once the clock has been checked, and only when that worked.
    const checked = listsLoaded && punchKnown && !failed && !punchStale
    if (!user || punching || settlingRef.current || !(checked || canKeepClockIn)) return
    setNotice(null)
    setPunching(true)
    try {
      // With no signal the punch is kept on this phone with the time of the
      // tap and sent when the signal returns (states-4).
      const { punch: p, queued: kept } = await clockIn({ userId: user.id, contactId: clockJobId || null, orgId })
      // A load still out read the clock before this punch: it no longer counts.
      loadSeq.current += 1
      setActivePunch(p)
      setLastOut(null)
      setUndoable(false)
      settle()
      if (kept) {
        setQueued((ids) => new Set(ids).add(p.id))
        keptIns.current.add(p.id)
      }
      toastSuccess('Clocked in')
    } catch (e: any) {
      const msg = String(e?.message || '')
      if (msg.includes('one_active_per_user')) {
        toastError('Already clocked in', 'Refresh to see the active shift.')
        await load()
      } else {
        // Plain words, never the database's own message (OPS-18).
        toastError('Clock in failed', 'Check your connection and try again.')
      }
    } finally {
      setPunching(false)
    }
  }

  async function doClockOut() {
    if (!user || punching || settlingRef.current || !activePunch) return
    // Read before the button is turned off for the write, which drops focus.
    const hadFocus = document.activeElement === clockOutRef.current
    setNotice(null)
    setPunching(true)
    try {
      // Snapshot the member's current rate onto the punch (allowed
      // once, NULL→value, by the 054 guard). Without it the shift
      // priced at whatever the rate happens to be when job cost is
      // next computed, a raise retroactively repriced old shifts.
      // With no signal it is the rate last read on this phone.
      const orgOfShift = activePunch.org_id ?? orgId
      const lastRead = rememberedRate(user.id, orgOfShift) ?? rememberedRate(user.id, orgId)
      const fresh = noSignal() ? null : await fetchMyDefaultRate(user.id, activePunch.org_id).catch(() => null)
      if (fresh != null) rememberRate(user.id, orgOfShift, fresh)
      const rate = fresh ?? lastRead
      const { punch: ended, queued: kept } = await clockOut({ punch: activePunch, hourlyRate: rate })
      // Push the new labor hours into the job's cached cost right away :
      // without this, Home KPIs and margins didn't move until the owner
      // happened to touch an unrelated expense on the job. A clock out kept
      // on the phone does it once it has been sent.
      if (activePunch.contact_id) {
        if (kept) recalcAfterSync.current.set(ended.id, activePunch.contact_id)
        else recalcCost(activePunch.contact_id, user.id).catch(() => {})
      }
      loadSeq.current += 1
      setActivePunch(null)
      setLastOut(ended)
      setUndoable(true)
      settle()
      if (hadFocus) focusNext.current = 'undo'
      if (kept) setQueued((ids) => new Set(ids).add(ended.id))
      toastSuccess('Clocked out')
      // With no signal a read would only fail: the queue reads again once it sends.
      if (!kept) await load()
    } catch (e: any) {
      if (e?.message === ALREADY_CLOCKED_OUT) {
        // It ended elsewhere, or on an older screen: its time stays as it
        // was, the card lets go of it, and the page reads the clock again.
        setActivePunch(null)
        publishActivePunch(user.id, null)
        toastError('Already clocked out', 'This shift had already ended. Its time stays as it was.')
        await load()
      } else {
        toastError('Clock out failed', 'Check your connection and try again.')
      }
    } finally {
      setPunching(false)
    }
  }

  // Undo clock out: the shift that just ended runs on, the same row with
  // its end time cleared, so no second shift and no 0:00 shift is left.
  async function doUndo() {
    if (!user || punching || settlingRef.current || !lastOut) return
    const hadFocus = document.activeElement === undoRef.current
    setNotice(null)
    setPunching(true)
    try {
      const { punch: back, queued: kept } = await reopenPunch(lastOut)
      loadSeq.current += 1
      setActivePunch(back)
      setLastOut(null)
      setUndoable(false)
      settle()
      if (hadFocus) focusNext.current = 'out'
      if (kept) setQueued((ids) => new Set(ids).add(back.id))
      else if (back.contact_id) recalcCost(back.contact_id, user.id).catch(() => {})
      toastSuccess('Back on the clock', `Since ${fmtTime(back.punch_in_at)}`)
      if (!kept) await load()
    } catch (e: any) {
      const code = String(e?.code || '')
      const msg = String(e?.message || '')
      setUndoable(false)
      if (code === '23505' || msg.includes('one_active_per_user')) {
        toastError("Couldn't undo", 'Another shift is running. Clock out of it first.')
      } else if (code === 'nothing_updated') {
        toastError("Couldn't undo", 'This shift can no longer be changed. Ask your manager to correct it.')
      } else {
        toastError("Couldn't undo", plainError(e, 'Your shift stays clocked out. Try again.'))
      }
      await load()
    } finally {
      setPunching(false)
    }
  }

  // Today minutes = completed punches today + the active shift. The
  // recent list has no punch_out filter, so the ACTIVE punch is in it
  // too, skip it there or the running shift counts twice ("Today on
  // the clock 6:00" three hours into a shift).
  const todayMs = (() => {
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    const startMs = start.getTime()
    let total = 0
    for (const p of recentPunches ?? []) {
      if (activePunch && p.id === activePunch.id) continue
      if (!p.punch_out_at) continue
      const inMs = new Date(p.punch_in_at).getTime()
      if (inMs < startMs) continue
      total += workedMinutes(p)
    }
    if (activePunch && new Date(activePunch.punch_in_at).getTime() >= startMs) {
      total += workedMinutes(activePunch)
    }
    return total
  })()

  // Clock out and the running shift's lines, shared by the card and by the
  // error card, which keeps a shift a read found.
  const clockOutButton = (
    <button
      ref={clockOutRef}
      type="button"
      className="fh-build-primary-btn fh-crew-clock-btn fh-crew-clock-out"
      onClick={doClockOut}
      disabled={punching}
      aria-disabled={settling || undefined}
    >
      <Square size={13} /> {punching ? 'Clocking out…' : 'Clock out'}
    </button>
  )
  // Said under a clock in or out that is still on this phone (states-4).
  const savedHere = (punch: TimePunch) => queued.has(punch.id) ? (
    <p role="status" className="fh-crew-saved">Saved on this phone. It will send when the signal is back.</p>
  ) : null
  // A clock in kept on this phone that was not added once it was sent.
  const noticeLine = notice ? <p role="alert" className="fh-crew-saved">{notice}</p> : null
  const shiftLines = (punch: TimePunch) => (
    <>
      <p style={{ fontSize: 16, fontWeight: 700, color: 'var(--v3-text)', margin: '8px 0 4px' }}>
        {`Since ${fmtTime(punch.punch_in_at)}`}
      </p>
      <p style={{ margin: 0, color: 'var(--v3-text-muted)', fontSize: 12 }}>
        {fmtMinutes(workedMinutes(punch))} this shift
      </p>
      {savedHere(punch)}
    </>
  )

  return (
    <div className="fh-build-page fh-crew-workspace" data-build-screen="Crew" data-build-route="/crew">
      <header className="fh-build-topbar fh-build-topbar--no-cta">
        <button
          type="button"
          className="fh-build-search"
          onClick={() => window.dispatchEvent(new CustomEvent('fh:open-palette'))}
          aria-label="Open command palette"
          aria-keyshortcuts={paletteShortcut().combo}
        >
          <Search size={14} />
          <span>Search jobs, customers, invoices, notes...</span>
          <PaletteKeyCap />
        </button>
        <div className="fh-build-topbar__meta">
          <span>{orgName || 'Field crew'}</span>
          <span className="fh-build-vline" />
          <span style={{ opacity: 0.6 }}>Weather not set</span>
        </div>
        <button
          className="fh-build-icon-btn"
          type="button"
          onClick={() => navigate('/activity')}
          aria-label="Open activity"
          title="Activity"
        >
          <Bell size={16} />
        </button>
      </header>

      <div className="fh-build-main">
        <section className="fh-build-hero-row fh-build-hero-row--page">
          <div>
            <div className="fh-build-good">{fmtDayHeading(new Date())}</div>
            <h1 className="fh-build-title">Crew</h1>
            {/* Only shows for people in more than one company, so a crew
                member can switch back to their own workspace on mobile. */}
            <div style={{ marginTop: 12, maxWidth: 320 }}>
              <OrgSwitcher />
            </div>
          </div>

          {/* One card in every state, so Try again can leave focus on it while
              the clock is read again. Without the focus class when the read
              failed: its button and paragraph rules would restyle the error's. */}
          <div
            ref={clockCardRef}
            className={
              failed
                ? `fh-build-window-card is-${activePunch ? 'good' : 'neutral'}`
                : checking
                  ? 'fh-build-focus fh-build-window-card is-neutral'
                  : `fh-build-focus fh-build-window-card is-${activePunch ? 'good' : 'neutral'}`
            }
            role="group"
            aria-label="Your clock"
            tabIndex={-1}
          >
            {failed ? (
              // A shift a read found stays on screen with Clock out, so a
              // crew member on weak signal can still end it; otherwise Clock
              // in waits for a read that works.
              <>
                <DataErrorState
                  compact
                  title="We couldn't check your clock."
                  message="Check your connection and try again."
                  actionLabel="Try again"
                  onRetry={retry}
                />
                {noticeLine}
                {activePunch ? (
                  <>
                    <div className="fh-build-eyebrow" style={{ marginTop: 12 }}>On the clock</div>
                    {shiftLines(activePunch)}
                    <div style={{ marginTop: 12 }}>{clockOutButton}</div>
                  </>
                ) : (
                  <div className="fh-crew-clock-row">
                    {canKeepClockIn && (
                      <p className="fh-crew-saved">You can still clock in. It is kept on this phone until the signal is back.</p>
                    )}
                    <button
                      type="button"
                      className="fh-build-primary-btn fh-crew-clock-btn"
                      onClick={doClockIn}
                      disabled={!canKeepClockIn || punching}
                      aria-disabled={settling || undefined}
                    >
                      <PlayCircle size={13} /> {punching ? 'Clocking in…' : 'Clock in'}
                    </button>
                  </div>
                )}
              </>
            ) : checking ? (
              <>
                <div className="fh-build-eyebrow">Checking your clock</div>
                <p style={{ fontSize: 16, fontWeight: 700, margin: '8px 0 4px' }}>
                  <LoadingValue label="Loading your clock" width={160} height={16} />
                </p>
                <div className="fh-crew-clock-row">
                  <button type="button" className="fh-build-primary-btn fh-crew-clock-btn" disabled>
                    <PlayCircle size={13} /> Clock in
                  </button>
                  <button type="button" className="fh-build-secondary-btn fh-crew-clock-btn" disabled>
                    <Square size={13} /> Clock out
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="fh-build-eyebrow">
                  {activePunch ? 'On the clock' : 'Not clocked in'}
                </div>
                {noticeLine}
                {activePunch ? shiftLines(activePunch) : lastOut?.punch_out_at ? (
                  <>
                    <p style={{ fontSize: 16, fontWeight: 700, color: 'var(--v3-text)', margin: '8px 0 4px' }}>
                      {`Clocked out at ${fmtTime(lastOut.punch_out_at)}`}
                    </p>
                    <p style={{ margin: 0, color: 'var(--v3-text-muted)', fontSize: 12 }}>
                      {fmtMinutes(workedMinutes(lastOut))} this shift
                    </p>
                    {savedHere(lastOut)}
                    {undoable && (
                      <div className="fh-crew-clock-row">
                        <button ref={undoRef} type="button" className="fh-build-secondary-btn fh-crew-clock-btn" onClick={doUndo} disabled={punching} aria-disabled={settling || undefined}>
                          <RotateCcw size={16} /> Undo clock out
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <p style={{ fontSize: 16, fontWeight: 700, color: 'var(--v3-text)', margin: '8px 0 4px' }}>
                    Ready when you are.
                  </p>
                )}
                {!activePunch && todayJobs.length > 0 && (
                  // The design system's field: its edge reads 3 to 1 or more
                  // in Day and Night (a11y-3), where #DEDEDE read 1.35.
                  <div className="fhc-field fh-crew-job">
                    <label className="fhc-field__label" htmlFor="fh-crew-clock-job">Clock in to</label>
                    <select
                      id="fh-crew-clock-job"
                      className="fhc-field__control"
                      value={clockJobId}
                      onChange={(e) => { jobChosen.current = true; setClockJobId(e.target.value) }}
                      disabled={punching}
                    >
                      {todayJobs.map((j) => (
                        <option key={j.id} value={j.id}>{j.label}</option>
                      ))}
                      <option value="">No specific job</option>
                    </select>
                  </div>
                )}
                <div style={{ marginTop: 12 }}>
                  {activePunch ? clockOutButton : (
                    <button
                      type="button"
                      className="fh-build-primary-btn fh-crew-clock-btn"
                      onClick={doClockIn}
                      disabled={punching}
                      aria-disabled={settling || undefined}
                    >
                      <PlayCircle size={13} /> {punching ? 'Clocking in…' : 'Clock in'}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </section>

        <section className="fh-build-content-grid fh-build-content-grid--schedule">
          <div className="fh-build-detail-main">
            {/* Today's visits lead the page, each with its customer, what
                happens there, its address and Navigate, drawn as the owner's
                Today draws them (flows-ops-6). */}
            <section className="fh-crew-day" aria-labelledby="fh-crew-day-title">
              <SectionHead id="fh-crew-day-title" title="Today's schedule" end={<WeekLink />} link />
              {schedule === null ? (
                failed
                  ? <div className="fh-build-table__empty">Couldn't load today's schedule.</div>
                  : <SkeletonRows rows={2} label="Loading today's schedule" />
              ) : schedule.length === 0 ? (
                <div className="fh-build-table__empty">Nothing on the books today.</div>
              ) : (
                <ul className="fht-list">
                  {visits.map((visit) => (
                    <Visit key={visit.id} item={visit} variant="day" over={visitIsOver(visit, Date.now())} maps={maps} />
                  ))}
                </ul>
              )}
            </section>

            {/* The counters come after the day. */}
            <div className="fh-build-mini-grid fh-crew-counters">
              <MiniMetric label="Today on the clock" value={metric(listsLoaded && punchKnown, () => fmtMinutes(todayMs), 'Loading your time today')} accent />
              <MiniMetric label="Today's visits" value={metric(listsLoaded, () => String(schedule?.length ?? 0), "Loading today's visits")} />
              <MiniMetric label="Open tasks" value={metric(listsLoaded, () => String(tasks?.length ?? 0), 'Loading your open tasks')} tone={tasks && tasks.length > 0 ? 'warn' : undefined} />
            </div>

            {/* Recent punches */}
            <section className="fh-build-card" aria-label="Recent shifts">
              <header className="fh-build-card-head">
                <div className="fh-build-eyebrow">
                  <Clock size={11} style={{ display: 'inline', marginRight: 6, verticalAlign: '-1px' }} />
                  Recent shifts
                </div>
              </header>
              {recentPunches === null ? (
                failed ? <div className="fh-build-table__empty">Couldn't load your recent shifts.</div> : <SkeletonRows rows={2} label="Loading your recent shifts" />
              ) : recentPunches.length === 0 ? (
                <div className="fh-build-table__empty">No shifts logged yet.</div>
              ) : (
                <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
                  {recentPunches.map((p) => {
                    const day = p.punch_in_at ? new Date(p.punch_in_at) : null
                    return (
                      <li
                        key={p.id}
                        className="fh-crew-shift"
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '130px 110px 1fr 90px',
                          gap: 12,
                          padding: '12px 24px',
                          borderTop: '1px solid var(--v3-glass-tint-2)',
                          alignItems: 'center',
                          fontSize: 12,
                        }}
                      >
                        <span style={{ color: 'var(--v3-text)', fontWeight: 600 }}>
                          {day ? day.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : ''}
                        </span>
                        <span style={{ color: 'var(--v3-text-muted)' }}>
                          {fmtTime(p.punch_in_at)} to {p.punch_out_at ? fmtTime(p.punch_out_at) : 'now'}
                        </span>
                        <span>
                          {p.approved_at ? (
                            <span className="fh-build-dot is-good">Approved</span>
                          ) : p.flagged ? (
                            <span className="fh-build-dot is-warn">Flagged</span>
                          ) : p.punch_out_at ? (
                            <span className="fh-build-dot is-neutral">Pending</span>
                          ) : (
                            <span className="fh-build-dot is-good">Active</span>
                          )}
                        </span>
                        <span style={{ textAlign: 'right', color: 'var(--v3-text)', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                          {fmtMinutes(workedMinutes(p))}
                        </span>
                        {/* A clocked out shift not yet approved: the worker
                            can ask for a fix, which the approver sees on
                            Timesheets (flows-ops-m2). */}
                        {p.punch_out_at && !p.approved_at && user && (
                          <ShiftFix
                            punch={p}
                            userId={user.id}
                            onSaved={(notes) => setRecentPunches((cur) => cur ? cur.map((r) => r.id === p.id ? { ...r, notes } : r) : cur)}
                          />
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          </div>

          <aside className="fh-build-rail fh-build-rail--page">
            {/* Open tasks */}
            <section className="fh-build-rail-card">
              <div className="fh-build-eyebrow">
                <ListChecks size={11} style={{ display: 'inline', marginRight: 6, verticalAlign: '-1px' }} />
                Your tasks
              </div>
              {tasks === null ? (
                failed ? <span>Couldn't load your tasks.</span> : <SkeletonRows rows={2} label="Loading your tasks" />
              ) : tasks.length === 0 ? (
                <>
                  <strong>None open</strong>
                  <span>Nothing assigned to you right now.</span>
                </>
              ) : (
                <ul className="fh-build-rail-list" style={{ marginTop: 10 }}>
                  {tasks.slice(0, 6).map((t) => {
                    const overdue = t.due_at && new Date(t.due_at).getTime() < Date.now()
                    return (
                      <li
                        key={t.id}
                        style={{ display: 'block', padding: 0 }}
                      >
                        <Link to={`/jobs/${t.job_id}`} className="fh-crew-task">
                          <span aria-hidden="true" style={{ color: overdue ? 'var(--v3-danger-text)' : 'var(--v3-primary-text)' }}>
                            {overdue ? <AlertTriangle size={11} /> : <Clock size={11} />}
                          </span>
                          <span className="fh-build-rail-list__title" title={t.text}>
                            {t.text}
                          </span>
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>

            <section className="fh-build-rail-card">
              <div className="fh-build-eyebrow">Timesheets</div>
              <strong data-empty>Shift review</strong>
              {/* The owner IS the manager, "your manager approves your
                  shifts" read as nonsense on a solo operator's screen. */}
              <span>
                {canApproveTimesheets
                  ? 'You review and approve shifts under Timesheets.'
                  : 'Your recent shifts are shown above. Your manager reviews and approves them.'}
              </span>
              {canApproveTimesheets && <Link className="fh-build-rail-card__action" to="/timesheets">View timesheets <ChevronRight size={13} /></Link>}
            </section>

            <section className="fh-build-rail-card">
              <div className="fh-build-eyebrow">Notes</div>
              <strong data-empty>Capture from the field</strong>
              <span>Snap a photo, dictate a note, AI organizes the rest.</span>
              <button
                type="button"
                className="fh-build-rail-card__action"
                onClick={() => navigate('/notes')}
              >
                Open notes <ChevronRight size={13} />
              </button>
            </section>
          </aside>
        </section>
      </div>
    </div>
  )
}

/** The worker's own ask for a fix on a shift, the last one in its notes. */
function askedLine(notes: string | null | undefined): string | null {
  return (notes || '').split('\n').reverse().find((line) => line.startsWith('Asked for a correction')) || null
}

/**
 * Ask for a fix on one of your own shifts that is waiting for approval: an
 * editor that opens inside the row, not a pop up. What is typed goes on the
 * end of the shift's notes, which the worker may change until the shift is
 * approved, and Timesheets holds the shift and shows the line to whoever
 * approves it (flows-ops-m2). Saved on this phone when there is no signal.
 */
function ShiftFix({ punch, userId, onSaved }: { punch: TimePunch; userId: string; onSaved: (notes: string) => void }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const askRef = useRef<HTMLButtonElement>(null)
  const fieldRef = useRef<HTMLInputElement>(null)
  useEffect(() => { if (open) fieldRef.current?.focus() }, [open])
  const asked = askedLine(punch.notes)

  function close() {
    setOpen(false)
    setText('')
    setError(undefined)
    requestAnimationFrame(() => askRef.current?.focus())
  }

  async function send() {
    const what = text.replace(/\s+/g, ' ').trim().slice(0, 300)
    if (!what) { setError('Say what the times should be.'); return }
    if (saving) return
    setSaving(true)
    const day = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    const line = `Asked for a correction on ${day}: ${/[.?]$/.test(what) ? what : `${what}.`}`
    // The ask goes on the end of the notes as they are on the server now:
    // Edit times writes its trail there, and the copy this list loaded may
    // be older. With no signal, the copy on the phone.
    let base: Pick<TimePunch, 'notes' | 'updated_at'> = punch
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      const { data: fresh, error: readError } = await supabase
        .from('fh_time_punches').select('notes, updated_at, approved_at').eq('id', punch.id).maybeSingle()
      if (readError && !isNetworkError(readError)) {
        setSaving(false)
        setError(plainError(readError, 'Could not send it. Try again.'))
        return
      }
      if (fresh?.approved_at) {
        setSaving(false)
        setError('This shift was just approved. Ask your manager to change it.')
        return
      }
      if (fresh) base = fresh
    }
    const notes = `${base.notes ? `${base.notes}\n` : ''}${line}`.slice(-4000)
    // Written only over the row it read: if the shift changed after that,
    // here or while the ask waited on the phone for a signal, the write
    // matches nothing and is reported, and nothing is written over.
    const match = base.updated_at ? { id: punch.id, updated_at: base.updated_at } : { id: punch.id }
    const { error: saveError, queued } = await resilientUpdate('fh_time_punches', match, { notes }, { userId })
    setSaving(false)
    if (saveError) {
      setError(plainError(saveError, 'Could not send it. If the shift was just approved, ask your manager.'))
      return
    }
    onSaved(notes)
    toastSuccess('Asked for a fix', queued ? 'Saved on this phone. It will send when the signal is back.' : 'Your manager sees it on Timesheets.')
    close()
  }

  return (
    <div className="fh-crew-shift__fix" style={{ gridColumn: '1 / -1', display: 'grid', gap: 8 }}>
      {asked && <span style={{ color: 'var(--v3-text-muted)', fontSize: 14, overflowWrap: 'anywhere' }}>{asked}</span>}
      {open ? (
        <form
          onSubmit={(e) => { e.preventDefault(); void send() }}
          onKeyDown={(e) => { if (e.key === 'Escape') close() }}
          style={{ display: 'grid', gap: 8 }}
        >
          <Field
            ref={fieldRef}
            label="What should it be?"
            value={text}
            maxLength={300}
            placeholder="Such as I left at 3:30, not 7:40"
            error={error}
            onChange={(e) => { setText(e.target.value); setError(undefined) }}
          />
          <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <FhButton type="submit" size="md" loading={saving}>Send</FhButton>
            <FhButton size="md" variant="quiet" onClick={close}>Cancel</FhButton>
          </span>
        </form>
      ) : (
        <span>
          <FhButton ref={askRef} size="md" onClick={() => setOpen(true)}>Ask for a fix</FhButton>
        </span>
      )}
    </div>
  )
}

function MiniMetric({ label, value, accent, tone }: { label: string; value: ReactNode; accent?: boolean; tone?: 'warn' | 'bad' }) {
  return (
    <div className="fh-build-mini">
      <strong style={{
        color: tone === 'bad' ? 'var(--v3-danger-text)' : tone === 'warn' ? 'var(--v3-primary-text)' : accent ? 'var(--v3-primary-text)' : undefined,
      }}>
        {value}
      </strong>
      <span>{label}</span>
    </div>
  )
}
