// Timesheets, /timesheets. Owner / admin / manager approval flow.
//
// Lists pending punches (clocked out, not yet approved) for the
// caller's org. Approve individual rows or use the per-user batch
// button to approve everything for one teammate. The backend
// re-checks the role gate; hiding the UI from foreman/crew is a
// courtesy.

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Bell, Check, CheckCheck, ChevronRight, CircleCheckBig, Clock, Pencil, Plus, Search, AlertTriangle, Undo2, Users } from 'lucide-react'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { orgPunchApprove, orgPunchFlag, orgPunchUnapprove, orgTimesheetsList, type PendingPunch } from '../lib/orgApi.ts'
import { keptRead, updateKept } from '../lib/queryClient.ts'
import { recalcCost } from '../lib/stages.ts'
import { useAuth } from '../contexts/AuthContext.tsx'
import { toastSuccess, toastError, toastInfo, toastUndo } from '../lib/toast.ts'
import { useArmedId } from '../lib/secondTap.ts'
import TopbarWeather from '../components/desktop/TopbarWeather.tsx'
import { startOfWeek, SCHEDULE_WEEK_START } from '../lib/scheduleDates.ts'
import { Button as FhButton, EmptyState, Skeleton, SkeletonRows } from '../components/fh'
import DataErrorState from '../components/DataErrorState.tsx'
import PaletteKeyCap, { paletteShortcut } from '../components/desktop/PaletteKeyCap.tsx'
import { plainError } from '../lib/serviceErrors.ts'
import { timeOfDay } from '../lib/dates.ts'
import { shiftCount, shiftTotalsLine, summarizeShifts, workedTime, wholeDollars } from '../lib/shiftSummary.ts'
import './timesheets.css'

// Hours and minutes, 7:45, as Today, the crew clock and Edit times write
// a shift (lib/shiftSummary.ts).
const fmtMinutes = workedTime
function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
  } catch { return '\u2003' }
}
function fmtTime(iso: string): string {
  try {
    return timeOfDay(iso)
  } catch { return '\u2003' }
}
function fmtMoney(n: number | null): string {
  if (n == null) return '\u2003'
  return wholeDollars(n)
}

// The last line of a shift's notes that starts a certain way: the trail
// org-punch-edit writes ("Times changed by"), or a crew member's ask from
// Recent shifts ("Asked for a correction", flows-ops-m2).
function lastNote(p: PendingPunch, start: string): string | null {
  return (p.notes || '').split('\n').reverse().find((line) => line.startsWith(start)) || null
}
/** The worker asked for a fix and no one has changed the times since. */
function correctionAsked(p: PendingPunch): string | null {
  const lines = (p.notes || '').split('\n')
  const asked = lines.map((line, i) => [line, i] as const).reverse().find(([line]) => line.startsWith('Asked for a correction'))
  if (!asked) return null
  return lines.slice(asked[1] + 1).some((line) => line.startsWith('Times changed by')) ? null : asked[0]
}

// A shift held for a look before it is approved: flagged, longer than a
// working day (most often a forgotten clock out), or one its worker asked
// to have fixed (flows-ops-r2, flows-ops-m2). Its Approve takes a second
// tap that names the hours, and Approve all leaves it on its row.
const LONG_SHIFT_MINUTES = 12 * 60
function heldForALook(p: PendingPunch): boolean {
  return p.flagged || p.minutes > LONG_SHIFT_MINUTES || !!correctionAsked(p)
}

/** Why a shift was left out of an approval, in a few words: "over 12 hours". */
function leftReason(p: PendingPunch | undefined, own: boolean): string {
  if (own) return 'your own hours'
  if (!p) return 'not approved'
  if (p.invalid) return 'no worked time'
  // The row says the reason typed with a flag. Here it is one word, so a
  // typed name keeps its capital and its commas do not run into the list.
  if (p.flagged) return p.minutes > LONG_SHIFT_MINUTES ? 'over 12 hours' : 'flagged'
  if (correctionAsked(p)) return 'asked for a correction'
  if (p.minutes > LONG_SHIFT_MINUTES) return 'over 12 hours'
  return 'not approved'
}

// What was approved on this screen today, kept on this device for this
// visit, since the list the server sends holds only shifts still waiting.
// An approval can be taken back for 12 hours (org-punch-unapprove).
type ApprovedShift = PendingPunch & { approvedAt: string }
const UNDO_WINDOW_MS = 12 * 3600_000
const approvedKey = (orgId: string | null | undefined) => `fh:timesheets:approved:${orgId || 'none'}`
function readApproved(orgId: string | null | undefined): ApprovedShift[] {
  try {
    const raw = window.sessionStorage.getItem(approvedKey(orgId))
    const list = raw ? (JSON.parse(raw) as ApprovedShift[]) : []
    const today = new Date().toDateString()
    return Array.isArray(list)
      ? list.filter((a) => a && a.id && new Date(a.approvedAt).toDateString() === today && Date.now() - Date.parse(a.approvedAt) < UNDO_WINDOW_MS)
      : []
  } catch { return [] }
}
function keepApproved(orgId: string | null | undefined, list: ApprovedShift[]) {
  try { window.sessionStorage.setItem(approvedKey(orgId), JSON.stringify(list)) } catch { /* private mode: kept for this screen only */ }
}


export default function Timesheets() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { orgId, orgName, role, loading: memLoading, canApproveTimesheets } = useMembership()

  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [failReason, setFailReason] = useState('')
  const [punches, setPunches] = useState<PendingPunch[]>([])
  // A manager approves hours without seeing pay: no rate, no cost, no total.
  const [ratesVisible, setRatesVisible] = useState(true)
  const [approving, setApproving] = useState<Record<string, boolean>>({})
  // The punch whose flag reason is being typed on its row (no prompt box).
  const [flagDraft, setFlagDraft] = useState<{ id: string; reason: string } | null>(null)
  // A held shift's Approve, and each person's Approve all, wait for a
  // second tap that says what it will approve (flows-ops-r2).
  const rowTap = useArmedId()
  const groupTap = useArmedId()
  const [approvedToday, setApprovedToday] = useState<ApprovedShift[]>(() => readApproved(orgId))
  // The Undo on a toast runs after later renders: it reads the list here.
  const approvedRef = useRef(approvedToday)
  useEffect(() => { approvedRef.current = readApproved(orgId); setApprovedToday(approvedRef.current) }, [orgId])
  function rememberApproved(next: ApprovedShift[]) {
    approvedRef.current = next
    setApprovedToday(next)
    keepApproved(orgId, next)
  }
  // Filter window in the URL (?window=) so it survives refresh and is
  // shareable (UI audit #30). The screen opens on everything that is
  // waiting: it used to open on this week, and on a Monday morning said
  // nothing was waiting while last week's shifts sat behind the other
  // choice (flows-ops-m1). ?window=week narrows to Sunday to now.
  const [searchParams, setSearchParams] = useSearchParams()
  const windowParam = searchParams.get('window')
  const windowMode: 'all' | 'week' = windowParam === 'week' || windowParam === 'thisWeek' ? 'week' : 'all'
  const setWindowMode = (next: 'all' | 'week') => {
    const sp = new URLSearchParams(searchParams)
    if (next === 'all') sp.delete('window')
    else sp.set('window', next)
    setSearchParams(sp, { replace: true })
  }

  // One read holds every pending punch; "This week" is cut from it here,
  // so the screen always knows what waits outside the week it shows.
  const load = useCallback(async () => {
    setLoading(true)
    setFailed(false)
    try {
      const res = await keptRead(['timesheets', orgId ?? null], () => orgTimesheetsList())
      setPunches(res.punches || [])
      setRatesVisible(res.rates_visible !== false)
    } catch (e) {
      // Plain words, never the server's code or message (OPS-18), and the
      // kind of failure, not a guess at the signal (states-16). No rows or
      // totals from an older read stay on screen.
      setPunches([])
      setFailReason(plainError(e, 'Try again in a moment.'))
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }, [orgId])

  // Reload when the workspace changes, not only when membership first loads.
  useEffect(() => { if (!memLoading) load() }, [memLoading, load, orgId])

  // Admins and managers need someone else to approve their own hours; the
  // server refuses them too (an owner approving their own time is normal).
  const needsOtherApprover = useCallback(
    (p: PendingPunch) => !!p.is_self && role !== 'owner',
    [role],
  )

  // The same week as Schedule and Money, which start on Sunday.
  const shown = useMemo(() => {
    if (windowMode === 'all') return punches
    const weekStart = startOfWeek(new Date(), SCHEDULE_WEEK_START).getTime()
    return punches.filter((p) => new Date(p.punch_in_at).getTime() >= weekStart)
  }, [punches, windowMode])
  const olderCount = punches.length - shown.length

  // Group by user for batch-approve.
  const groups = useMemo(() => {
    const map = new Map<string, { user_id: string; name: string; email: string | null; rows: PendingPunch[] }>()
    for (const p of shown) {
      const key = p.user_id
      if (!map.has(key)) {
        map.set(key, {
          user_id: p.user_id,
          name: p.user_name || p.user_email || 'Teammate',
          email: p.user_email,
          rows: [],
        })
      }
      map.get(key)!.rows.push(p)
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name))
  }, [shown])

  // Refresh the cached job cost for the contacts behind these punch
  // ids, approval can stamp rates (repricing unrated hours) and
  // flag/unflag moves hours in and out of billable labor. Best-effort;
  // the cache also self-heals on the next owner-side recalc.
  function recalcAffected(ids: string[]) {
    if (!user?.id) return
    const contactIds = new Set(
      punches.filter((p) => ids.includes(p.id) && p.contact_id).map((p) => p.contact_id as string)
    )
    for (const cid of contactIds) {
      recalcCost(cid, user.id).catch(() => {})
    }
  }

  // What the screen shows and the copy kept for no signal change together,
  // once the server took the change, so an approved punch never shows as
  // waiting again offline (states-3).
  const showPunches = (change: (cur: PendingPunch[]) => PendingPunch[]) => {
    setPunches(change)
    updateKept<{ punches?: PendingPunch[] }>(['timesheets', orgId ?? null], (copy) => ({ ...copy, punches: change(copy.punches || []) }))
  }

  // Approve one shift, or a person's batch. A flagged shift is sent with
  // confirmFlagged only from the second tap on its own row; the server holds
  // it back otherwise. `leftOut` are the rows of a batch that were not sent,
  // so the result can say what is left and why.
  async function approve(ids: string[], { confirmFlagged = false, leftOut = [] as PendingPunch[] } = {}) {
    if (ids.length === 0) return
    setApproving((m) => Object.fromEntries([...Object.entries(m), ...ids.map((id) => [id, true] as const)]))
    try {
      const res = await orgPunchApprove(ids, { confirmFlagged })
      const approvedIds = res.approved_ids || []
      const byId = new Map(punches.map((p) => [p.id, p]))
      // What is left for the approver to check, with the reason for each.
      const self = new Set(res.self_skipped || [])
      const left = [
        ...leftOut.map((p) => ({ id: p.id, reason: leftReason(p, needsOtherApprover(p)) })),
        ...[...(res.self_skipped || []), ...(res.skipped_ids || []), ...(res.flagged_skipped || []), ...(res.unrated_skipped || [])]
          .map((id) => ({ id, reason: (res.unrated_skipped || []).includes(id) ? 'no hourly rate' : leftReason(byId.get(id), self.has(id)) })),
      ]
      const reasons = Array.from(new Set(left.map((l) => l.reason)))
      const leftLine = left.length > 0 ? `${left.length} left for you to check: ${reasons.join(', ')}.` : undefined
      if (approvedIds.length > 0) {
        const shifts = approvedIds.map((id) => byId.get(id)).filter((p): p is PendingPunch => !!p)
        const at = new Date().toISOString()
        rememberApproved([...shifts.map((p) => ({ ...p, approvedAt: at })), ...approvedRef.current.filter((a) => !approvedIds.includes(a.id))])
        const one = shifts.length === 1 ? shifts[0] : null
        toastUndo(`${shiftCount(approvedIds.length)} approved`, {
          description: leftLine || (one ? `${one.user_name || one.user_email || 'Teammate'}, ${fmtMinutes(one.minutes)}` : undefined),
          onUndo: () => unapprove(approvedIds),
        })
      } else if (leftLine) {
        toastInfo('Nothing approved', leftLine)
      }
      // Optimistic: drop the approved rows.
      showPunches((cur) => cur.filter((p) => !approvedIds.includes(p.id)))
      recalcAffected(approvedIds.length ? approvedIds : ids)
    } catch (e: any) {
      toastError('Approve failed', plainError(e, 'Try again.'))
    } finally {
      setApproving((m) => {
        const next = { ...m }
        for (const id of ids) delete next[id]
        return next
      })
    }
  }

  // Take back approvals made here (the toast's Undo, or Undo approval in
  // the list at the bottom): the shifts go back to waiting, and the server
  // writes who approved them and when they were taken back.
  async function unapprove(ids: string[]) {
    if (ids.length === 0) return
    try {
      const res = await orgPunchUnapprove(ids)
      const back = res.reopened_ids || []
      const rows = approvedRef.current.filter((a) => back.includes(a.id))
      rememberApproved(approvedRef.current.filter((a) => !back.includes(a.id)))
      showPunches((cur) => {
        const known = new Set(cur.map((p) => p.id))
        const returned = rows.filter((r) => !known.has(r.id)).map(({ approvedAt: _approvedAt, ...p }) => p)
        return [...cur, ...returned].sort((a, b) => a.punch_in_at.localeCompare(b.punch_in_at))
      })
      recalcAffected(back)
      // A shift this screen no longer holds (another tab approved it) is read again.
      if (rows.length < back.length) void load()
      if (back.length > 0) toastSuccess(`${shiftCount(back.length)} waiting again`)
      if (res.skipped_ids?.length) toastInfo('Some approvals stay', 'Only an approval you made in the last 12 hours can be taken back here.')
    } catch (e: any) {
      toastError("Couldn't take back the approval", plainError(e, 'Try again.'))
    }
  }

  // Flag / reject a punch with the reason typed on its row, marks it
  // flagged (and clears any approval on the server). Keeps the row visible
  // so it can be resolved; the "Flagged" KPI now reflects reality.
  async function flag(id: string, reason: string) {
    setFlagDraft(null)
    setApproving((m) => ({ ...m, [id]: true }))
    try {
      await orgPunchFlag([id], true, reason.trim())
      toastSuccess('Shift flagged')
      showPunches((cur) => cur.map((p) => p.id === id ? { ...p, flagged: true, flag_reason: reason.trim() || null } : p))
      recalcAffected([id])
    } catch (e: any) {
      toastError('Flag failed', plainError(e, 'Try again.'))
    } finally {
      setApproving((m) => { const n = { ...m }; delete n[id]; return n })
    }
  }

  async function clearFlag(id: string) {
    setApproving((m) => ({ ...m, [id]: true }))
    try {
      await orgPunchFlag([id], false)
      toastSuccess('Flag cleared')
      showPunches((cur) => cur.map((p) => p.id === id ? { ...p, flagged: false, flag_reason: null } : p))
      recalcAffected([id])
    } catch (e: any) {
      toastError('Failed', plainError(e, 'Try again.'))
    } finally {
      setApproving((m) => { const n = { ...m }; delete n[id]; return n })
    }
  }

  // What is waiting, counted the way Today counts it and each group below
  // adds up (flows-ops-r3): every shift, with all of its hours and cost,
  // and how many are flagged or have no worked time. Leaving the flagged
  // hours out made the page total read less than one group under it.
  const summary = summarizeShifts(shown)

  // Role-gate the entire screen at first paint; backend re-checks anyway.
  if (!memLoading && !canApproveTimesheets) {
    return (
      <div className="fh-build-page" data-build-screen="Timesheets">
        <div className="fh-build-main">
          <section className="fh-build-hero-row fh-build-hero-row--page">
            <div>
              <div className="fh-build-good">Timesheets</div>
              <h1 className="fh-build-title">Restricted access</h1>
            </div>
          </section>
          <div className="fh-build-table__empty">
            Your role ({role || 'unknown'}) can't approve timesheets. Ask an owner or admin.
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="fh-build-page" data-build-screen="Timesheets" data-build-route="/timesheets">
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
          <span>{orgName || 'Your team'}</span>
          <span className="fh-build-vline" />
          <TopbarWeather />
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
            <div className="fh-build-good">Team</div>
            <h1 className="fh-build-title">Timesheets</h1>
          </div>

          <div className="fh-build-focus">
            <div className="fh-build-eyebrow" id="fh-ts-window">Window</div>
            {/* The window switch, and beside it where there is room (under
                it on a phone) Add a missed shift: a shift someone forgot to
                clock is added on its own screen and waits here like any
                other (flows-ops-m2). On one line, the shifts start as high
                as they did. */}
            <div className="fh-ts-window-row">
              {/* The choice that is on is said, not only coloured (a11y-m5). */}
              <div className="fh-build-view-toggle fh-build-view-toggle--inline" role="group" aria-labelledby="fh-ts-window">
                <button
                  type="button"
                  className={windowMode === 'all' ? 'is-active' : ''}
                  aria-pressed={windowMode === 'all'}
                  onClick={() => setWindowMode('all')}
                >
                  All pending
                </button>
                <button
                  type="button"
                  className={windowMode === 'week' ? 'is-active' : ''}
                  aria-pressed={windowMode === 'week'}
                  onClick={() => setWindowMode('week')}
                >
                  This week
                </button>
              </div>
              <FhButton size="md" icon={Plus} to="/timesheets/new" className="fh-ts-add">Add a missed shift</FhButton>
            </div>
            {/* One line carries what four tiles used to: on a phone the
                tiles pushed every shift below the first screen. */}
            {/* No number shows before a read has landed: zeros here read
                as "nothing to approve" to an owner glancing before
                payroll (states-8). */}
            {loading && (
              <p className="fh-ts-summary" aria-hidden="true">
                <Skeleton width={200} height={14} />
              </p>
            )}
            {!loading && !failed && shown.length > 0 && (
              <p className="fh-ts-summary">
                {`${shiftCount(summary.count)} waiting · ${shiftTotalsLine(summary, { cost: ratesVisible })}`}
              </p>
            )}

          </div>
        </section>

        {!loading && failed && (
          <DataErrorState title="Couldn't load timesheets" message={failReason} onRetry={load} />
        )}

        {loading && <SkeletonRows rows={3} label="Loading timesheets" className="fh-ts-loading" />}

        {!loading && !failed && groups.length === 0 && olderCount > 0 && (
          // This week is clear, but that is not an all clear.
          <EmptyState
            icon={Clock}
            title={`Nothing from this week. ${olderCount} older ${olderCount === 1 ? 'shift is' : 'shifts are'} waiting.`}
            action={<FhButton size="md" onClick={() => setWindowMode('all')}>Review all pending</FhButton>}
          />
        )}

        {!loading && !failed && groups.length === 0 && olderCount === 0 && (
          <EmptyState
            icon={CircleCheckBig}
            title="No timesheets are waiting for approval."
            action={<FhButton size="md" icon={Users} to="/crew">Open crew</FhButton>}
          />
        )}

        {!loading && !failed && groups.map((g) => {
          const groupSummary = summarizeShifts(g.rows)
          return (
            <section key={g.user_id} className="fh-build-card fh-ts-group">
              <header className="fh-build-card-head fh-ts-group__head">
                <div className="fh-ts-group__who">
                  <div className="fh-build-eyebrow">{g.name}</div>
                  {g.email && <div className="fh-ts-group__email">{g.email}</div>}
                </div>
                <span className="fh-ts-group__sum">
                  {`${shiftCount(groupSummary.count)} · ${shiftTotalsLine(groupSummary, { cost: ratesVisible })}`}
                </span>
{/* Held shifts (flagged, over 12 hours, a fix asked), zero length
                    and own rows stay out of Approve all:
                    they are settled on their own row. The batch takes a
                    second tap that says how many and how long, and the
                    result says what it left and why (flows-ops-r2). */}
                {(() => {
                  const sendable = g.rows.filter((r) => !heldForALook(r) && !r.invalid && !needsOtherApprover(r))
                  const leftOut = g.rows.filter((r) => !sendable.includes(r))
                  const armed = groupTap.armedId === g.user_id
                  const armedLabel = `Tap again to approve ${shiftCount(sendable.length)}, ${fmtMinutes(summarizeShifts(sendable).minutes)}`
                  return (
                    <button
                      type="button"
                      className="fh-build-primary-btn fh-ts-group__all"
                      onClick={() => { rowTap.disarm(); groupTap.tap(g.user_id, () => { void approve(sendable.map((r) => r.id), { leftOut }) }) }}
                      disabled={sendable.length === 0 || g.rows.some((r) => approving[r.id])}
                    >
                      <CheckCheck size={13} /> {armed ? armedLabel : 'Approve all'}
                    </button>
                  )
                })()}
              </header>

              <div className="fh-build-table__head is-timesheet">
                <span>Date</span>
                <span>Job</span>
                <span>In → Out</span>
                <span className="fh-build-num">Hours</span>
                <span className="fh-build-num">Cost</span>
                <span>Status</span>
                <span />
              </div>

              {g.rows.map((r) => {
                // Why a shift is held, said on the row: a title only shows
                // on hover, which a phone does not have.
                const held = r.flagged
                  ? `Flagged${r.flag_reason ? `: ${r.flag_reason}` : ''}`
                  : r.invalid
                    ? 'Clock out is not after clock in, so this cannot be approved. Edit the times to fix it.'
                    : needsOtherApprover(r)
                      ? 'Another owner, admin or manager has to approve your own hours.'
                      : r.minutes > LONG_SHIFT_MINUTES
                        ? 'Over 12 hours. Check the clock out before you approve it.'
                        : null
                // The last time an approver corrected this shift: who, when
                // and what the times were, as org-punch-edit wrote it; or
                // who added it (org-punch-add); and the worker's own ask for
                // a fix while no one has changed the times since.
                const changed = lastNote(r, 'Times changed by') || lastNote(r, 'Added by')
                const asked = correctionAsked(r)
                return (
                <Fragment key={r.id}>
                {/* One row, two shapes (the Timesheets rules in global.css):
                    a table line on a wide screen, and under 1280 px a card
                    with the actions on their own line, so Approve and Flag
                    are always on screen (flows-ops-1). */}
                <div className="fh-build-table__row is-timesheet">
                  <span className="fh-build-rel fh-ts-date">{fmtDate(r.punch_in_at)}</span>
                  {r.contact_id ? (
                    <button
                      type="button"
                      className="fh-ts-job"
                      onClick={() => navigate(`/jobs/${r.contact_id}`)}
                    >
                      <span>{r.contact_name || 'Open job'}</span> <ChevronRight size={14} aria-hidden="true" />
                    </button>
                  ) : (
                    <span className="fh-build-rel fh-ts-job">No job linked</span>
                  )}
                  <span className="fh-build-rel fh-ts-times">{fmtTime(r.punch_in_at)} to {fmtTime(r.punch_out_at)}</span>
                  <span className="fh-build-num fh-ts-hours">{fmtMinutes(r.minutes)}</span>
                  <span className="fh-build-num fh-ts-cost">{fmtMoney(r.cost)}</span>
                  <span className="fh-ts-status">
                    {r.flagged ? (
                      <span className="fh-build-dot is-warn">Flagged</span>
                    ) : r.invalid ? (
                      <span className="fh-build-dot is-bad">Invalid</span>
                    ) : needsOtherApprover(r) ? (
                      <span className="fh-build-dot is-neutral">Your hours</span>
                    ) : (
                      <span className="fh-build-dot is-neutral">Pending</span>
                    )}
                  </span>
                  {(held || changed || asked) && (
                    <span className="fh-ts-held">
                      {held && <span>{held}</span>}
                      {asked && <span className="fh-ts-asked">{asked}</span>}
                      {changed && <span>{changed}</span>}
                    </span>
                  )}
                  <span className="fh-ts-actions">
                    {/* A wrong clock time is fixed on its own screen. An
                        admin or manager cannot change, flag or approve
                        their own hours, so their row offers neither of the
                        first two and says why on the held line. */}
                    {!needsOtherApprover(r) && (
                      <FhButton size="md" icon={Pencil} to={`/timesheets/${r.id}/edit`} state={{ punch: r }}>
                        Edit times
                      </FhButton>
                    )}
                    {!needsOtherApprover(r) && (
                      <FhButton
                        size="md"
                        icon={AlertTriangle}
                        onClick={() => r.flagged
                          ? clearFlag(r.id)
                          : setFlagDraft((d) => d?.id === r.id ? null : { id: r.id, reason: '' })}
                        disabled={!!approving[r.id]}
                        aria-expanded={r.flagged ? undefined : flagDraft?.id === r.id}
                        aria-label={r.flagged ? 'Clear flag' : 'Flag shift'}
                      >
                        {r.flagged ? 'Clear flag' : 'Flag'}
                      </FhButton>
                    )}
                    {/* A held shift (flagged, or over 12 hours) takes a
                        second tap that names its hours; only that tap says
                        the flag was seen (flows-ops-r2). */}
                    {(() => {
                      const armed = rowTap.armedId === r.id
                      const armedLabel = `Tap again to approve ${fmtMinutes(r.minutes)}`
                      return (
                        <FhButton
                          size="md"
                          icon={Check}
                          className="fh-ts-approve"
                          onClick={() => {
                            groupTap.disarm()
                            if (!heldForALook(r)) { rowTap.disarm(); void approve([r.id]); return }
                            rowTap.tap(r.id, () => { void approve([r.id], { confirmFlagged: r.flagged }) })
                          }}
                          disabled={!!approving[r.id] || r.invalid || needsOtherApprover(r)}
                          aria-label={armed ? armedLabel : 'Approve shift'}
                        >
                          {armed ? armedLabel : 'Approve'}
                        </FhButton>
                      )
                    })()}
                  </span>
                </div>
                {flagDraft?.id === r.id && (
                  <form
                    className="fh-build-table__row fh-ts-flag"
                    onSubmit={(e) => { e.preventDefault(); void flag(r.id, flagDraft.reason) }}
                  >
                    <input
                      type="text"
                      autoFocus
                      aria-label="Reason for flagging"
                      placeholder="Reason, such as GPS mismatch or wrong rate"
                      value={flagDraft.reason}
                      onChange={(e) => setFlagDraft({ id: r.id, reason: e.target.value })}
                      onKeyDown={(e) => { if (e.key === 'Escape') setFlagDraft(null) }}
                    />
                    <FhButton type="submit" size="md" disabled={!!approving[r.id]}>Save flag</FhButton>
                    <FhButton size="md" variant="quiet" onClick={() => setFlagDraft(null)}>Cancel</FhButton>
                  </form>
                )}
                </Fragment>
                )
              })}
            </section>
          )
        })}

        {/* What was approved here today, folded under the waiting shifts,
            so a slip can be seen and taken back (flows-ops-r2). */}
        {!loading && approvedToday.length > 0 && (() => {
          const done = summarizeShifts(approvedToday)
          return (
            <details className="fh-build-card fh-ts-approved">
              <summary>
                <span>{`Approved today · ${shiftCount(done.count)} · ${fmtMinutes(done.minutes)}`}</span>
                <ChevronRight size={16} aria-hidden="true" />
              </summary>
              <ul className="fh-ts-approved__list">
                {approvedToday.map((a) => (
                  <li key={a.id} className="fh-ts-approved__row">
                    <span className="fh-ts-approved__who">{a.user_name || a.user_email || 'Teammate'}</span>
                    <span className="fh-ts-approved__when">
                      {`${fmtDate(a.punch_in_at)}, ${fmtTime(a.punch_in_at)} to ${fmtTime(a.punch_out_at)}`}
                      {a.contact_name ? `, ${a.contact_name}` : ''}
                    </span>
                    <span className="fh-ts-approved__hours">
                      {fmtMinutes(a.minutes)}{ratesVisible && a.cost != null ? ` · ${fmtMoney(a.cost)}` : ''}
                    </span>
                    <FhButton size="md" icon={Undo2} onClick={() => { void unapprove([a.id]) }}>
                      Undo approval
                    </FhButton>
                  </li>
                ))}
              </ul>
            </details>
          )
        })()}
      </div>
    </div>
  )
}

