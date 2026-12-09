// Add a missed shift, /timesheets/new. An owner, admin or manager adds a
// shift someone forgot to clock: who, the job, clock in and clock out, the
// break and a note (flows-ops-m2). Before, a forgotten clock in could not
// be put right by anyone.
//
// A full screen with Back, like Edit times, not a pop up. The hours and the
// cost show before Save. The server (org-punch-add) checks the role and the
// company again, refuses times that overlap another shift of the same
// person, and writes who added the shift into its notes. The shift lands
// waiting for approval on Timesheets.

import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Field } from '../components/fh'
import CreateShell from './new/CreateShell.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { useAuth } from '../contexts/AuthContext.tsx'
import { supabase } from '../lib/supabase.ts'
import { scoped } from '../lib/queries.ts'
import { orgMembersList, orgPunchAdd, type OrgMember } from '../lib/orgApi.ts'
import { fromLocalInput, shiftProblem, toLocalInput, workedSpan } from '../lib/timePunches.ts'
import { workedTime, wholeDollars } from '../lib/shiftSummary.ts'
import { timeOfDay } from '../lib/dates.ts'
import { plainError } from '../lib/serviceErrors.ts'
import { recalcCost } from '../lib/stages.ts'
import { toastSuccess } from '../lib/toast.ts'
import { hapticMedium, hapticTap } from '../lib/haptics.ts'

type JobOption = { id: string; label: string }

/** The last full working day: today once the afternoon is over, else yesterday, 7:00 am to 3:30 pm. */
function usualShift(now = new Date()): { inAt: string; outAt: string } {
  const day = new Date(now)
  if (now.getHours() < 16) day.setDate(day.getDate() - 1)
  const at = (h: number, m: number) => { const d = new Date(day); d.setHours(h, m, 0, 0); return d.toISOString() }
  return { inAt: toLocalInput(at(7, 0)), outAt: toLocalInput(at(15, 30)) }
}

function dayLabel(d: Date): string {
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
}

export default function TimesheetAdd() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { loading: memLoading, canApproveTimesheets, role, orgId } = useMembership()

  const [members, setMembers] = useState<OrgMember[] | null>(null)
  const [jobs, setJobs] = useState<JobOption[]>([])
  const [readFailed, setReadFailed] = useState(false)
  const start = useMemo(() => usualShift(), [])
  const [who, setWho] = useState('')
  const [jobId, setJobId] = useState('')
  const [clockIn, setClockIn] = useState(start.inAt)
  const [clockOut, setClockOut] = useState(start.outAt)
  const [breakText, setBreakText] = useState('0')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | undefined>()

  // Who can have a shift added: the team, less the approver's own hours
  // unless they are the owner (the server holds the same rule).
  useEffect(() => {
    if (memLoading || !canApproveTimesheets || !user?.id) return
    let live = true
    Promise.all([
      orgMembersList(),
      scoped(supabase.from('fh_contacts').select('id, name, job_title'), user.id, orgId)
        .in('stage', ['job', 'invoice'])
        .order('updated_at', { ascending: false })
        .limit(200),
    ]).then(([team, jobRead]) => {
      if (!live) return
      const people = (team.members || []).filter((m) => role === 'owner' || !m.is_self)
      setMembers(people)
      if (people.length === 1) setWho(people[0].user_id)
      setJobs(((jobRead.data || []) as { id: string; name: string | null; job_title: string | null }[])
        .map((j) => ({ id: j.id, label: [j.name, j.job_title].filter(Boolean).join(', ') || 'Untitled job' })))
    }).catch(() => { if (live) setReadFailed(true) })
    return () => { live = false }
  }, [memLoading, canApproveTimesheets, user?.id, orgId, role])

  function goBack() {
    hapticTap()
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) navigate(-1)
    else navigate('/timesheets', { replace: true })
  }

  if (!memLoading && !canApproveTimesheets) {
    return (
      <CreateShell title="Add a missed shift" saveLabel="Back" backTo="/crew" onSave={goBack}>
        <p className="fhnew-lede">Only an owner, admin or manager can add a shift.</p>
      </CreateShell>
    )
  }

  const nowIn = fromLocalInput(clockIn)
  const nowOut = fromLocalInput(clockOut)
  const breakMinutes = breakText.trim() === '' ? 0 : Number(breakText)
  const problem = shiftProblem(nowIn, nowOut, breakMinutes)
  const minutes = nowIn && nowOut && !problem ? workedSpan(nowIn, nowOut, breakMinutes) : null
  const person = members?.find((m) => m.user_id === who) || null
  const rate = person?.default_hourly_rate ?? null

  async function save() {
    if (saving) return
    if (!who) { setError('Choose who worked the shift.'); return }
    if (problem) { setError(problem.text); return }
    if (!nowIn || !nowOut) return
    setSaving(true)
    setError(undefined)
    try {
      const res = await orgPunchAdd({
        userId: who,
        contactId: jobId || null,
        punchInAt: nowIn.toISOString(),
        punchOutAt: nowOut.toISOString(),
        breakMinutes,
        note: note.trim(),
      })
      // Job cost counts hours waiting for approval, so the job follows.
      if (jobId && user?.id) recalcCost(jobId, user.id).catch(() => {})
      hapticMedium()
      toastSuccess('Shift added', `${person?.name || person?.email || 'Teammate'}: ${workedTime(res.punch.minutes)}, waiting for approval`)
      goBack()
    } catch (e: unknown) {
      setError(plainError(e, 'Could not add the shift. Try again.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <CreateShell title="Add a missed shift" saveLabel="Add shift" saving={saving} error={error} backTo="/timesheets" onSave={save}>
      <p className="fhnew-lede">For a shift someone forgot to clock. It waits for approval like any other.</p>
      {readFailed && <p className="fhnew-note" role="alert">Couldn't load your team and jobs. Check your connection and try again.</p>}
      <div className="fhc-field">
        <label className="fhc-field__label" htmlFor="fh-tsadd-who">Who worked</label>
        <select
          id="fh-tsadd-who"
          className="fhc-field__control"
          value={who}
          onChange={(e) => { setWho(e.target.value); setError(undefined) }}
          disabled={members === null}
        >
          <option value="">{members === null ? 'Loading your team' : 'Choose a person'}</option>
          {(members || []).map((m) => (
            <option key={m.user_id} value={m.user_id}>{m.name || m.email || 'Teammate'}{m.is_self ? ' (you)' : ''}</option>
          ))}
        </select>
      </div>
      <div className="fhc-field">
        <label className="fhc-field__label" htmlFor="fh-tsadd-job">Job</label>
        <select id="fh-tsadd-job" className="fhc-field__control" value={jobId} onChange={(e) => setJobId(e.target.value)}>
          <option value="">No job</option>
          {jobs.map((j) => <option key={j.id} value={j.id}>{j.label}</option>)}
        </select>
      </div>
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
      <dl className="fh-tsedit-compare" aria-label="The shift">
        <div className={minutes != null ? 'is-new' : undefined}>
          <dt>Shift</dt>
          <dd aria-live="polite">
            {nowIn && nowOut && minutes != null ? (
              <>
                <span>{`${dayLabel(nowIn)}, ${timeOfDay(nowIn)} to ${nowIn.toDateString() === nowOut.toDateString() ? '' : `${dayLabel(nowOut)}, `}${timeOfDay(nowOut)}`}</span>
                <strong>{workedTime(minutes)}{rate != null ? ` · ${wholeDollars((minutes / 60) * rate)}` : ''}</strong>
              </>
            ) : (
              <span>{problem?.text || 'Enter both times.'}</span>
            )}
          </dd>
        </div>
      </dl>
      <Field
        label="Note"
        multiline
        rows={2}
        maxLength={300}
        value={note}
        placeholder="Why it was added, such as forgot to clock in"
        helper="Saved on the shift with your name."
        onChange={(e) => setNote(e.target.value)}
      />
    </CreateShell>
  )
}
