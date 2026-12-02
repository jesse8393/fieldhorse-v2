// Log miles, /miles/new (Phase 9, Task 14, D57). It took the place of the
// mileage sheet Reports opened: the date, the miles, what the drive was
// for and the job it belongs to, with the deduction worked out as the
// miles are typed. One gold Save writes the fh_mileage row and goes back
// to Reports, which reads the new total. Capture opens it too, as its
// Miles row; opened from a job there, ?job= fills the Job field.
//
// The Job field lists the company's jobs, whoever created them, as the
// rest of the app does (org scope, lib/queries.ts scoped), so a manager
// logging a drive on the owner's job sees that job, not No job.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Field } from '../components/fh'
import CreateShell, { useDraft } from './new/CreateShell.tsx'
import { useAuth } from '../contexts/AuthContext.tsx'
import { supabase } from '../lib/supabase.ts'
import { MOVED_STAGE_FILTER } from '../lib/stages.ts'
import { scoped, useInvalidateAnalytics } from '../lib/queries.ts'
import { useOrgScope } from '../lib/orgScope.ts'
import { todayYmd } from '../lib/dates.ts'
import { toastError, toastSuccess } from '../lib/toast.ts'
import { hapticMedium } from '../lib/haptics.ts'
import { businessMileageRate, mileageRateNote } from '../lib/mileageRates.ts'
import { plainError } from '../lib/serviceErrors.ts'
import { moneyCents } from '../lib/format.ts'

// The IRS rate depends on the date of the drive, from the same table
// Reports reads, so the screen and the yearly total always agree.
type JobOption = { id: string; name: string | null; job_title: string | null }
const JOB_COLUMNS = 'id, name, job_title'

function rateText(rate: number) {
  return `$${rate.toFixed(Math.round(rate * 1000) % 10 ? 3 : 2)}`
}

export default function MilesNew() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const refresh = useInvalidateAnalytics()
  const today = useMemo(() => todayYmd(), [])
  const [params] = useSearchParams()
  const jobParam = params.get('job')
  // What is typed stays on the device until the save lands (D23). An
  // empty date means today, so a draft never pins an old day. A job
  // passed in (?job=) starts a fresh drive on that job.
  const { form, set, done } = useDraft('miles', { droveOn: '', miles: '', purpose: '', contactId: '' }, jobParam ? { contactId: jobParam } : null)
  const droveOn = form.droveOn || today
  const { miles, purpose, contactId } = form
  const setDroveOn = (value: string) => set('droveOn', value)
  const setMiles = (value: string) => set('miles', value)
  const setPurpose = (value: string) => set('purpose', value)
  const setContactId = (value: string) => set('contactId', value)
  const [contacts, setContacts] = useState<JobOption[]>([])
  const orgId = useOrgScope(user?.id)
  const chosen = useRef(contactId)
  chosen.current = contactId
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | undefined>()
  // Missing miles are the miles field's error, so the field says it (A11Y-08).
  const [milesError, setMilesError] = useState<string | undefined>()

  useEffect(() => {
    if (!user?.id || orgId === undefined) return
    let alive = true
    ;(async () => {
      const { data } = await scoped(supabase.from('fh_contacts').select(JOB_COLUMNS), user.id, orgId)
        .not('stage', 'in', MOVED_STAGE_FILTER)
        .order('name', { ascending: true })
      let list: JobOption[] = data ?? []
      // The job passed in may sit outside that list (another member's
      // book with no company): read it by its id. If it cannot be read,
      // drop it, so Save never files the drive on a job the screen did
      // not show.
      if (jobParam && !list.some((c) => c.id === jobParam)) {
        const one = await supabase.from('fh_contacts').select(JOB_COLUMNS).eq('id', jobParam).not('stage', 'in', MOVED_STAGE_FILTER).maybeSingle()
        if (!alive) return
        if (one.data) list = [...list, one.data]
        else if (chosen.current === jobParam) setContactId('')
      }
      if (alive) setContacts(list)
    })()
    return () => { alive = false }
    // setContactId is a new function each draw; the load runs per person, company and job.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, orgId, jobParam])

  const milesNum = Number(miles) || 0
  const rate = businessMileageRate(droveOn)
  const deduction = rate == null ? null : Math.round(milesNum * rate * 100) / 100
  const year = Number(droveOn.slice(0, 4)) || new Date().getFullYear()

  async function save() {
    if (saving || !user?.id) return
    if (!(milesNum > 0)) {
      setMilesError('Enter the miles driven.')
      return
    }
    setSaving(true)
    setError(undefined)
    const { error: err } = await supabase.from('fh_mileage').insert({
      user_id: user.id,
      contact_id: contactId || null,
      miles: milesNum,
      drove_on: droveOn,
      purpose: purpose.trim() || null
    })
    if (err) {
      setSaving(false)
      setError(plainError(err, 'The miles were not saved. Try again.', { kept: true }))
      toastError("Couldn't log miles", plainError(err, 'Try again in a moment.'))
      return
    }
    done()
    hapticMedium()
    toastSuccess('Miles logged', 'Deduction updated')
    refresh()
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) navigate(-1)
    else navigate('/analytics', { replace: true })
  }

  return (
    <CreateShell
      title="Log miles"
      saveLabel={milesNum > 0 ? `Save ${milesNum} ${milesNum === 1 ? 'mile' : 'miles'}` : 'Save miles'}
      saving={saving}
      error={error}
      backTo="/analytics"
      onSave={save}
    >
      <p className="fhnew-lede">
        {rate == null
          ? 'There is no IRS rate on file for this date yet, so the deduction is not worked out.'
          : `Every mile on this date is ${rateText(rate)} deducted at tax time.`}
      </p>
      <p className="fhnew-lede">{mileageRateNote(year)}</p>
      <Field label="Date" type="date" value={droveOn} onChange={(e) => setDroveOn(e.target.value)} />
      <Field
        label="Miles"
        required
        type="number"
        inputMode="decimal"
        step="0.1"
        min="0"
        placeholder="0"
        value={miles}
        helper={milesNum > 0 && deduction != null ? `Deduction ${moneyCents(deduction)}` : undefined}
        error={milesError}
        onChange={(e) => { setMiles(e.target.value); setError(undefined); setMilesError(undefined) }}
      />
      <Field
        label="Purpose"
        value={purpose}
        placeholder="Drive to the job site, supplier run, inspection"
        onChange={(e) => setPurpose(e.target.value)}
      />
      <div className="fhc-field">
        <label className="fhc-field__label" htmlFor="fh-miles-job">Job</label>
        <select
          id="fh-miles-job"
          className="fhc-field__control"
          value={contactId}
          onChange={(e) => setContactId(e.target.value)}
        >
          <option value="">No job</option>
          {contacts.map((c) => (
            <option key={c.id} value={c.id}>{c.name || 'Unnamed contact'}{c.job_title ? `, ${c.job_title}` : ''}</option>
          ))}
        </select>
      </div>
    </CreateShell>
  )
}
