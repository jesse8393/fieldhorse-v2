// Edit times, /timesheets/:id/edit. An owner, admin or manager corrects the
// clock in and clock out of a shift that is waiting for approval: a
// forgotten clock out, a late clock in, a missed break (flows-ops-m2).
//
// A full screen with Back, not a pop up. What the times were stays on
// screen beside what they will be, with the hours and the cost, so the
// change is plain before it is saved. The server (org-punch-edit) checks
// the role again, refuses an approved shift, and writes who changed the
// times, when, and what they were into the shift's notes.

import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { Field, Skeleton } from '../components/fh'
import CreateShell from './new/CreateShell.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { useAuth } from '../contexts/AuthContext.tsx'
import { orgPunchEdit, orgTimesheetsList, type PendingPunch } from '../lib/orgApi.ts'
import { fromLocalInput, shiftProblem, toLocalInput, workedSpan } from '../lib/timePunches.ts'
import { timeOfDay } from '../lib/dates.ts'
import { plainError } from '../lib/serviceErrors.ts'
import { recalcCost } from '../lib/stages.ts'
import { toastSuccess } from '../lib/toast.ts'
import { hapticMedium, hapticTap } from '../lib/haptics.ts'

function hours(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
}
function money(n: number): string {
  return `$${Math.round(n).toLocaleString()}`
}
function day(d: Date): string {
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
}
/** "Sun, Nov 29, 6:55 am to 7:40 pm", with the second day named when the shift crosses midnight. */
function span(inAt: Date, outAt: Date): string {
  const sameDay = inAt.toDateString() === outAt.toDateString()
  return `${day(inAt)}, ${timeOfDay(inAt)} to ${sameDay ? '' : `${day(outAt)}, `}${timeOfDay(outAt)}`
}

type Found = { state: 'loading' } | { state: 'missing' } | { state: 'failed' } | { state: 'ready'; punch: PendingPunch }

export default function TimesheetEdit() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const { loading: memLoading, canApproveTimesheets, role } = useMembership()
  const { user } = useAuth()
  const handed = (location.state as { punch?: PendingPunch } | null)?.punch
  const [found, setFound] = useState<Found>(() => handed && handed.id === id ? { state: 'ready', punch: handed } : { state: 'loading' })

  const [clockIn, setClockIn] = useState(() => handed && handed.id === id ? toLocalInput(handed.punch_in_at) : '')
  const [clockOut, setClockOut] = useState(() => handed && handed.id === id ? toLocalInput(handed.punch_out_at) : '')
  const [breakText, setBreakText] = useState(() => handed && handed.id === id ? String(handed.break_minutes || 0) : '0')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | undefined>()

  // Opened straight from a link or after a reload: read the shift again.
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (memLoading || !canApproveTimesheets || found.state !== 'loading') return
    let live = true
    orgTimesheetsList().then((res) => {
      if (!live) return
      const punch = (res.punches || []).find((p) => p.id === id)
      if (!punch) { setFound({ state: 'missing' }); return }
      setClockIn(toLocalInput(punch.punch_in_at))
      setClockOut(toLocalInput(punch.punch_out_at))
      setBreakText(String(punch.break_minutes || 0))
      setFound({ state: 'ready', punch })
    }).catch(() => { if (live) setFound({ state: 'failed' }) })
    return () => { live = false }
    // `attempt` reruns the read after Try again.
  }, [memLoading, canApproveTimesheets, found.state, id, attempt])

  function goBack() {
    hapticTap()
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) navigate(-1)
    else navigate('/timesheets', { replace: true })
  }

  if (!memLoading && !canApproveTimesheets) {
    return (
      <CreateShell title="Edit times" saveLabel="Back" backTo="/crew" onSave={goBack}>
        <p className="fhnew-lede">Only an owner, admin or manager can change clock times.</p>
      </CreateShell>
    )
  }
  if (found.state === 'loading') {
    return (
      <CreateShell title="Edit times" saveLabel="Save times" saveDisabled backTo="/timesheets" onSave={() => {}}>
        <div role="status" aria-busy="true" className="fh-tsedit-loading">
          <span className="fhc-vh">Loading the shift</span>
          <Skeleton width="60%" height={16} />
          <Skeleton height={64} shape="block" />
          <Skeleton height={56} shape="block" />
          <Skeleton height={56} shape="block" />
        </div>
      </CreateShell>
    )
  }
  if (found.state === 'failed') {
    return (
      <CreateShell title="Edit times" saveLabel="Try again" backTo="/timesheets" onSave={() => { setFound({ state: 'loading' }); setAttempt((n) => n + 1) }}>
        <p className="fhnew-lede" role="alert">Could not load this shift. Check your connection and try again.</p>
      </CreateShell>
    )
  }
  if (found.state === 'missing') {
    return (
      <CreateShell title="Edit times" saveLabel="Back to Timesheets" backTo="/timesheets" onSave={goBack}>
        <p className="fhnew-lede">This shift is not waiting for approval any more, so its times cannot be changed here.</p>
      </CreateShell>
    )
  }

  const punch = found.punch
  const ownHours = !!punch.is_self && role !== 'owner'
  const wasIn = new Date(punch.punch_in_at)
  const wasOut = new Date(punch.punch_out_at)
  const wasBreak = punch.break_minutes || 0
  const nowIn = fromLocalInput(clockIn)
  const nowOut = fromLocalInput(clockOut)
  const breakMinutes = breakText.trim() === '' ? 0 : Number(breakText)
  const problem = shiftProblem(nowIn, nowOut, breakMinutes)
  const nowMinutes = nowIn && nowOut && !problem ? workedSpan(nowIn, nowOut, breakMinutes) : null
  const rate = punch.hourly_rate
  const changed = !!nowIn && !!nowOut
    && (nowIn.getTime() !== wasIn.getTime() || nowOut.getTime() !== wasOut.getTime() || breakMinutes !== wasBreak)
  const who = punch.user_name || punch.user_email || 'Teammate'

  async function save() {
    if (saving) return
    if (problem) { setError(problem.text); return }
    if (!nowIn || !nowOut) return
    if (!changed) { setError('Change a time or the break first.'); return }
    setSaving(true)
    setError(undefined)
    try {
      const res = await orgPunchEdit(punch.id, {
        punchInAt: nowIn.toISOString(),
        punchOutAt: nowOut.toISOString(),
        breakMinutes,
        note: note.trim(),
      })
      // Job cost counts unapproved hours that are not flagged, so the job's
      // cached cost follows the new times, as it does after Approve and Flag.
      if (res.changed && punch.contact_id && user?.id) recalcCost(punch.contact_id, user.id).catch(() => {})
      hapticMedium()
      toastSuccess('Times saved', `${who}: ${hours(res.punch.minutes)}, was ${hours(punch.minutes)}`)
      goBack()
    } catch (e: unknown) {
      setError(plainError(e, 'Could not save the times. Try again.'))
    } finally {
      setSaving(false)
    }
  }

  if (ownHours) {
    return (
      <CreateShell title="Edit times" saveLabel="Back to Timesheets" backTo="/timesheets" onSave={goBack}>
        <p className="fhnew-lede">These are your own hours. Another owner, admin or manager has to change them.</p>
      </CreateShell>
    )
  }

  return (
    <CreateShell title="Edit times" saveLabel="Save times" saving={saving} error={error} backTo="/timesheets" onSave={save}>
      <p className="fhnew-lede">{who}{punch.contact_name ? `, ${punch.contact_name}` : ''}</p>
      <dl className="fh-tsedit-compare" aria-label="Times before and after">
        <div>
          <dt>Was</dt>
          <dd>
            <span>{span(wasIn, wasOut)}</span>
            <strong>{hours(punch.minutes)}{punch.cost != null ? ` · ${money(punch.cost)}` : ''}</strong>
          </dd>
        </div>
        <div className={changed && !problem ? 'is-new' : undefined}>
          <dt>Now</dt>
          <dd aria-live="polite">
            {nowIn && nowOut && nowMinutes != null ? (
              <>
                <span>{span(nowIn, nowOut)}</span>
                <strong>{hours(nowMinutes)}{rate != null ? ` · ${money((nowMinutes / 60) * rate)}` : ''}</strong>
              </>
            ) : (
              <span>{problem?.text || 'Enter both times.'}</span>
            )}
          </dd>
        </div>
      </dl>
      {punch.flagged && (
        <p className="fhnew-note">Flagged{punch.flag_reason ? `: ${punch.flag_reason}` : ''}. Saving the times leaves the flag on. Clear it on Timesheets when the shift is right.</p>
      )}
      <Field
        label="Clock in"
        type="datetime-local"
        value={clockIn}
        onChange={(e) => { setClockIn(e.target.value); setError(undefined) }}
        error={problem?.field === 'in' ? problem.text : undefined}
      />
      <Field
        label="Clock out"
        type="datetime-local"
        value={clockOut}
        onChange={(e) => { setClockOut(e.target.value); setError(undefined) }}
        error={problem?.field === 'out' ? problem.text : undefined}
      />
      <Field
        label="Break, in minutes"
        type="number"
        inputMode="numeric"
        min={0}
        step={5}
        value={breakText}
        onChange={(e) => { setBreakText(e.target.value); setError(undefined) }}
        error={problem?.field === 'break' ? problem.text : undefined}
      />
      <Field
        label="Note"
        multiline
        rows={2}
        maxLength={300}
        value={note}
        placeholder="Why the times changed, such as forgot to clock out"
        helper="Saved on the shift with your name and the old times."
        onChange={(e) => setNote(e.target.value)}
      />
      {punch.notes && (
        <div className="fh-tsedit-notes">
          <h2>Notes on this shift</h2>
          {punch.notes.split('\n').filter(Boolean).map((line, i) => <p key={i}>{line}</p>)}
        </div>
      )}
    </CreateShell>
  )
}
