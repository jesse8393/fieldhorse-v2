// Timesheets, /timesheets. Owner / admin / manager approval flow.
//
// Lists pending punches (clocked out, not yet approved) for the
// caller's org. Approve individual rows or use the per-user batch
// button to approve everything for one teammate. The backend
// re-checks the role gate; hiding the UI from foreman/crew is a
// courtesy.

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Bell, Check, CheckCheck, ChevronRight, CircleCheckBig, Clock, Pencil, Search, AlertTriangle, Users } from 'lucide-react'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { orgPunchApprove, orgPunchFlag, orgTimesheetsList, type PendingPunch } from '../lib/orgApi.ts'
import { keptRead, updateKept } from '../lib/queryClient.ts'
import { recalcCost } from '../lib/stages.ts'
import { useAuth } from '../contexts/AuthContext.tsx'
import { toastSuccess, toastError, toastInfo } from '../lib/toast.ts'
import TopbarWeather from '../components/desktop/TopbarWeather.tsx'
import { startOfWeek, SCHEDULE_WEEK_START } from '../lib/scheduleDates.ts'
import { Button as FhButton, EmptyState, Skeleton, SkeletonRows } from '../components/fh'
import DataErrorState from '../components/DataErrorState.tsx'
import PaletteKeyCap, { paletteShortcut } from '../components/desktop/PaletteKeyCap.tsx'
import { plainError } from '../lib/serviceErrors.ts'
import { timeOfDay } from '../lib/dates.ts'

// HH:MM format, see comment in screens/Crew.tsx. Bebas Neue
// (the display font on duration metrics) is uppercase-only, so
// "1h 30m" rendered as "1H 30M" which read as wrong. Digits +
// colon survive any case.
function fmtMinutes(min: number): string {
  const h = Math.floor(min / 60)
  const m = min % 60
  return `${h}:${String(m).padStart(2, '0')}`
}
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
  return `$${Math.round(n).toLocaleString()}`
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

  async function approve(ids: string[]) {
    if (ids.length === 0) return
    setApproving((m) => Object.fromEntries([...Object.entries(m), ...ids.map((id) => [id, true] as const)]))
    try {
      const res = await orgPunchApprove(ids)
      if (res.approved_count > 0) toastSuccess(`${res.approved_count} approved`)
      const selfCount = res.self_skipped?.length || 0
      const invalidCount = res.skipped_ids?.length || 0
      if (selfCount > 0) {
        toastInfo(
          selfCount === 1 ? 'One of these is your own punch' : `${selfCount} of these are your own punches`,
          'Another owner, admin or manager has to approve your hours.',
        )
      }
      if (invalidCount > 0) {
        toastInfo(
          invalidCount === 1 ? 'One punch has no worked time' : `${invalidCount} punches have no worked time`,
          'They were not approved. Edit the times to fix them.',
        )
      }
      // Optimistic: drop the approved rows.
      showPunches((cur) => cur.filter((p) => !res.approved_ids.includes(p.id)))
      recalcAffected(res.approved_ids || ids)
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

  // Flag / reject a punch with the reason typed on its row, marks it
  // flagged (and clears any approval on the server). Keeps the row visible
  // so it can be resolved; the "Flagged" KPI now reflects reality.
  async function flag(id: string, reason: string) {
    setFlagDraft(null)
    setApproving((m) => ({ ...m, [id]: true }))
    try {
      await orgPunchFlag([id], true, reason.trim())
      toastSuccess('Punch flagged')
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

  // KPI snapshot. Flagged punches are excluded from hours/cost, they
  // don't bill the job while disputed (lib/labor.ts skips them), so
  // counting them here made the approval screen disagree with job cost.
  // Zero-length punches (invalid) count as needing attention too, the
  // audit found 0:00 shifts sitting approvable with FLAGGED reading 0.
  const unflagged = shown.filter((p) => !p.flagged && !p.invalid)
  const totalMinutes = unflagged.reduce((s, p) => s + p.minutes, 0)
  const totalCost    = unflagged.reduce((s, p) => s + (p.cost ?? 0), 0)
  const flaggedCount = shown.filter((p) => p.flagged || p.invalid).length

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
                {shown.length} {shown.length === 1 ? 'punch' : 'punches'} waiting ·
                {' '}{fmtMinutes(totalMinutes)} total
                {ratesVisible && totalCost > 0 ? ` · ${fmtMoney(totalCost)}` : ''}
                {flaggedCount > 0 ? ` · ${flaggedCount} flagged or invalid` : ''}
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
            title={`Nothing from this week. ${olderCount} older ${olderCount === 1 ? 'punch is' : 'punches are'} waiting.`}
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
          const groupMinutes = g.rows.reduce((s, r) => s + r.minutes, 0)
          const groupCost    = g.rows.reduce((s, r) => s + (r.cost ?? 0), 0)
          return (
            <section key={g.user_id} className="fh-build-card fh-ts-group">
              <header className="fh-build-card-head fh-ts-group__head">
                <div className="fh-ts-group__who">
                  <div className="fh-build-eyebrow">{g.name}</div>
                  {g.email && <div className="fh-ts-group__email">{g.email}</div>}
                </div>
                <span className="fh-ts-group__sum">
                  {g.rows.length} punch{g.rows.length === 1 ? '' : 'es'} ·
                  {' '}{fmtMinutes(groupMinutes)}
                  {groupCost > 0 ? ` · ${fmtMoney(groupCost)}` : ''}
                </span>
                <button
                  type="button"
                  className="fh-build-primary-btn fh-ts-group__all"
                  // Flagged AND zero-length rows stay OUT of "Approve
                  // all", disputed or invalid punches must be resolved
                  // (or explicitly approved) on their own row, not
                  // swept through with the batch.
                  onClick={() => approve(g.rows.filter((r) => !r.flagged && !r.invalid && !needsOtherApprover(r)).map((r) => r.id))}
                  disabled={g.rows.every((r) => r.flagged || r.invalid || needsOtherApprover(r)) || g.rows.some((r) => approving[r.id])}
                >
                  <CheckCheck size={13} /> Approve all
                </button>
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
                      : null
                // The last time an approver corrected this shift: who, when
                // and what the times were, as org-punch-edit wrote it.
                const changed = (r.notes || '').split('\n').reverse().find((line) => line.startsWith('Times changed by')) || null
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
                  {(held || changed) && (
                    <span className="fh-ts-held">
                      {held && <span>{held}</span>}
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
                        aria-label={r.flagged ? 'Clear flag' : 'Flag punch'}
                      >
                        {r.flagged ? 'Clear flag' : 'Flag'}
                      </FhButton>
                    )}
                    <FhButton
                      size="md"
                      icon={Check}
                      className="fh-ts-approve"
                      onClick={() => approve([r.id])}
                      disabled={!!approving[r.id] || r.invalid || needsOtherApprover(r)}
                      aria-label="Approve punch"
                    >
                      Approve
                    </FhButton>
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
      </div>
    </div>
  )
}

