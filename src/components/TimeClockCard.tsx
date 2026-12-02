import { useEffect, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { Clock, Play, Square, AlertTriangle } from 'lucide-react'
import { supabase } from '../lib/supabase.ts'
import { todayYmd } from '../lib/dates.ts'
import { recalcCost } from '../lib/stages.ts'
import { ALREADY_CLOCKED_OUT, fetchMyDefaultRate, getActivePunchForContact, publishActivePunch, punchIn as dbPunchIn, punchOut as dbPunchOut } from '../lib/timePunches.ts'
import { laborBooksAsExpense } from '../lib/labor.ts'
import { toastSuccess, toastError } from '../lib/toast.ts'
import { hapticTap, hapticSuccess } from '../lib/haptics.ts'
import { Eyebrow } from './v3'
import { countNoun, moneyCents } from '../lib/format.ts'
import { plainError } from '../lib/serviceErrors.ts'

// Time clock card, Phase 19 / Upgrade Move #A2.
//
// Per-job clock in/out persisted in localStorage so a refresh or tab
// close doesn't lose the running meter. On clock out we prompt for an
// hourly rate (default from localStorage), insert an fh_expenses row
// with category='Labor', and call recalcCost so the job's cost +
// margin update everywhere they're shown. Only the job owner gets the
// expense row; any other member just closes their punch, which
// lib/labor.ts prices as crew labor (one booking per shift).
//
// V1 scope:
//   - Local-device only. Clock in on phone, clock out on phone, same
//     device. Multi-device sync is a future enhancement (would need a
//     fh_time_punches table).
//   - One active punch per job. Clocking in elsewhere on the same job
//     overwrites the prior start.
//   - Hourly rate default is per-user preference (localStorage), not
//     per-job. Future: derive from active sub on the job.

const ACTIVE_PUNCH_KEY = (jobId: any) => `fh:timeclock:${jobId}:start`
const HOURLY_RATE_KEY = 'fh:timeclock:hourlyRate'

function readActiveStart(jobId: any) {
  if (typeof window === 'undefined') return null
  try {
    const v = window.localStorage.getItem(ACTIVE_PUNCH_KEY(jobId))
    if (!v) return null
    const t = parseInt(v, 10)
    return Number.isFinite(t) ? t : null
  } catch { return null }
}

function writeActiveStart(jobId: any, ts: any) {
  if (typeof window === 'undefined') return
  try {
    if (ts == null) window.localStorage.removeItem(ACTIVE_PUNCH_KEY(jobId))
    else window.localStorage.setItem(ACTIVE_PUNCH_KEY(jobId), String(ts))
  } catch {}
}

function readPreferredRate() {
  if (typeof window === 'undefined') return 65
  try {
    const v = parseFloat(window.localStorage.getItem(HOURLY_RATE_KEY) || '65')
    return Number.isFinite(v) && v > 0 ? v : 65
  } catch { return 65 }
}

function writePreferredRate(r: any) {
  if (typeof window === 'undefined') return
  try { window.localStorage.setItem(HOURLY_RATE_KEY, String(r)) } catch {}
}

function fmtElapsed(ms: any) {
  if (ms < 0) ms = 0
  const totalSec = Math.floor(ms / 1000)
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`
  return `${m}m ${String(s).padStart(2, '0')}s`
}

export default function TimeClockCard({ contact, userId, onLogged }: any) {
  // start (ms) drives the running meter. punchId is the fh_time_punches
  // row we'll close on clock out. We seed start from localStorage so
  // the meter doesn't flicker before the DB read returns, then
  // reconcile against the DB in the effect below.
  const [start, setStart] = useState<number | null>(() => readActiveStart(contact.id))
  const [punchId, setPunchId] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [confirming, setConfirming] = useState(false)
  const [rate, setRate] = useState(readPreferredRate())
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  // Clock in waits up to 4 seconds for a location before it writes, so a
  // second tap in that time must do nothing. The ref is read at once; the
  // state redraws the button as working.
  const [clockingIn, setClockingIn] = useState(false)
  const clockingInRef = useRef(false)
  const tickRef = useRef<any>(null)
  // Only the job owner books labor as an expense row; everyone else's
  // punch is priced by lib/labor.ts (see laborBooksAsExpense).
  const bookAsExpense = laborBooksAsExpense(contact?.user_id, userId)
  // Opened from the header's On the clock (?clock=1): the card comes on
  // screen with focus on its Clock out, once for each time it is asked.
  const clockAsked = useSearchParams()[0].get('clock') === '1'
  const { key: visit } = useLocation()
  const cardRef = useRef<HTMLDivElement>(null)
  const shownFor = useRef<string | null>(null)

  // Re-read on jobId change (navigation between jobs).
  // We fall back to localStorage immediately for instant UI, then
  // reconcile against fh_time_punches. If the DB says "not actually
  // clocked in on this job," clear the localStorage seed so a stale
  // pre-rewrite punch doesn't trick the UI into showing a fake meter.
  useEffect(() => {
    let cancelled = false
    setStart(readActiveStart(contact.id))
    setPunchId(null)
    setConfirming(false)
    setNote('')
    if (!userId) return
    ;(async () => {
      const active = await getActivePunchForContact(userId, contact.id)
      if (cancelled) return
      if (active) {
        // The header's On the clock reads the same shift (flows-ops-m6).
        publishActivePunch(userId, active)
        setPunchId(active.id)
        const ms = new Date(active.punch_in_at).getTime()
        if (Number.isFinite(ms)) {
          setStart(ms)
          writeActiveStart(contact.id, ms)
        }
      } else {
        // DB says no active punch for this job, discard any stale cache.
        setStart(null)
        writeActiveStart(contact.id, null)
      }
    })()
    return () => { cancelled = true }
  }, [contact.id, userId])

  // Tick once a second only when running so the card doesn't waste
  // battery when nobody is on the clock.
  useEffect(() => {
    if (!start) {
      if (tickRef.current) { clearInterval(tickRef.current); tickRef.current = null }
      return
    }
    setNow(Date.now())
    tickRef.current = setInterval(() => setNow(Date.now()), 1000)
    return () => { if (tickRef.current) clearInterval(tickRef.current) }
  }, [start])

  useEffect(() => {
    if (!clockAsked || !start || shownFor.current === visit) return
    shownFor.current = visit
    const card = cardRef.current
    if (!card) return
    card.scrollIntoView({ block: 'center' })
    card.querySelector<HTMLButtonElement>('[data-clock-out]')?.focus({ preventScroll: true })
  }, [clockAsked, start, visit])

  async function handleClockIn() {
    if (clockingInRef.current) return
    clockingInRef.current = true
    setClockingIn(true)
    hapticTap()
    try {
      const punch = await dbPunchIn({ userId, contactId: contact.id })
      const ts = new Date(punch.punch_in_at).getTime()
      setPunchId(punch.id)
      setStart(ts)
      writeActiveStart(contact.id, ts)
    } catch (ex: any) {
      const msg = String(ex?.message || '')
      // Postgres unique_violation surfaces as 23505 or a message that
      // mentions the partial index name. Either way it means the user
      // is already clocked in somewhere, on another job, on /crew,
      // or in another tab.
      if (msg.includes('one_active_per_user') || ex?.code === '23505') {
        toastError('Already on the clock', 'Clock out before starting a new shift.')
      } else {
        // Plain words, never the database's or the browser's own, as on
        // Crew home (OPS-18, raw-errors-11).
        toastError("Couldn't clock in", plainError(ex, 'Your shift did not start. Try again.'))
      }
    } finally {
      clockingInRef.current = false
      setClockingIn(false)
    }
  }

  function handleStopRequest() {
    hapticTap()
    setConfirming(true)
  }

  function handleCancel() {
    setConfirming(false)
  }

  async function handleSubmit() {
    if (!start) return
    const elapsedMs = Date.now() - start
    const hours = elapsedMs / 3_600_000
    const billable = Math.round(hours * rate * 100) / 100
    setSaving(true)
    // The shift was clocked out somewhere else first: Clock out leaves an
    // ended shift's end time as it was (D49), so the card says so.
    let endedElsewhere = false
    try {
      if (bookAsExpense) {
        // OWNER: 1) Close the punch row. If we don't have a punchId in
        //    state (e.g. the user's seed came from localStorage but the
        //    DB reconcile hadn't returned yet), submission proceeds with
        //    just the fh_expenses insert, fh_time_punches will be
        //    missing this shift but cost tracking still works.
        if (punchId) {
          try {
            await dbPunchOut({
              punchId,
              hourlyRate: rate,
              notes: note.trim() || null,
            })
          } catch (punchErr: any) {
            // Non-fatal, log it and continue with the cost insert so the
            // operator's job cost stays accurate. A shift already clocked
            // out elsewhere still books this meter, as before; the message
            // says it had ended.
            if (punchErr?.message === ALREADY_CLOCKED_OUT) { endedElsewhere = true; publishActivePunch(userId, null) }
            else console.warn('[TimeClockCard] punch close failed', punchErr)
          }
        }

        // 2) Cost row (kept verbatim, feeds the per-job cost / margin
        //    rollup that the rest of the app already reads).
        const { error } = await supabase.from('fh_expenses').insert({
          user_id: userId,
          contact_id: contact.id,
          description: note.trim() || `Labor, ${hours.toFixed(2)} ${countNoun(hours, 'hr')} @ ${moneyCents(rate)}/hr`,
          amount: billable,
          category: 'Labor',
          expense_date: todayYmd()
        })
        if (error) throw error
      } else {
        // ANYONE ELSE: the closed punch is the record. lib/labor.ts
        // prices it into job cost at the rate snapshot below, so an
        // expense row here would count the shift twice. If the punch
        // can't be closed, surface the error and keep the meter running.
        let id = punchId
        if (!id) id = (await getActivePunchForContact(userId, contact.id))?.id || null
        if (!id) throw new Error('No open shift found on this job. Refresh and try again.')
        // The rate is the one the member's manager set, as the /crew clock
        // stamps it, never one typed here (OPS-01).
        const memberRate = await fetchMyDefaultRate(userId, contact.org_id).catch(() => null)
        try {
          await dbPunchOut({
            punchId: id,
            hourlyRate: memberRate ?? undefined,
            notes: note.trim() || null,
          })
        } catch (punchErr: any) {
          if (punchErr?.message !== ALREADY_CLOCKED_OUT) throw punchErr
          // It ended elsewhere: its time stays as it was, and this meter
          // stops instead of failing on every Log time.
          publishActivePunch(userId, null)
          writeActiveStart(contact.id, null)
          setStart(null)
          setPunchId(null)
          setConfirming(false)
          setNote('')
          toastError('Already clocked out', 'This shift had already ended. Its time stays as it was.')
          onLogged?.()
          return
        }
      }
      if (bookAsExpense) writePreferredRate(rate)
      writeActiveStart(contact.id, null)
      setStart(null)
      setPunchId(null)
      setConfirming(false)
      setNote('')
      hapticSuccess()
      toastSuccess(
        'Time logged',
        `${hours.toFixed(2)} ${countNoun(hours, 'hr')}${bookAsExpense ? ` · ${moneyCents(billable)}` : ''}`
          + (endedElsewhere ? '. The shift had already been clocked out elsewhere, so its end time stays as it was.' : '')
      )
      // Refresh job cost / margin
      try { await recalcCost(contact.id, userId) } catch {}
      onLogged?.()
    } catch (ex: any) {
      toastError("Couldn't log time", plainError(ex, 'Your hours are still on the clock. Try again.'))
    } finally {
      setSaving(false)
    }
  }

  const elapsedMs = start ? now - start : 0
  const hoursPreview = elapsedMs / 3_600_000
  const billablePreview = hoursPreview * (rate || 0)

  return (
    <div
      ref={cardRef}
      style={{
        padding: 12,
        borderRadius: 10,
        background: start
          ? 'linear-gradient(135deg, rgba(45, 122, 79,0.10), rgba(45, 122, 79,0.03))'
          : 'var(--surface-2)',
        border: start ? '1px solid rgba(45, 122, 79,0.35)' : '1px solid var(--rule)',
        display: 'flex',
        flexDirection: 'column',
        gap: 12
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <span aria-hidden="true" style={{ width: 32, height: 32, borderRadius: 10, display: 'grid', placeItems: 'center', background: start ? 'rgba(45, 122, 79,0.18)' : 'rgba(201,150,58,0.12)', border: start ? '1px solid rgba(45, 122, 79,0.35)' : '1px solid rgba(201,150,58,0.3)', color: start ? 'var(--v3-success-text)' : 'var(--v3-primary-text)' }}>
            <Clock size={14} />
          </span>
          <div>
            <Eyebrow as="div" style={{ color: 'var(--ink-muted)' }}>
              Time on this job
            </Eyebrow>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, lineHeight: 1, marginTop: 4, color: start ? 'var(--v3-success-text)' : 'var(--ink-strong)' }}>
              {start ? fmtElapsed(elapsedMs) : 'Not clocked in'}
            </div>
          </div>
        </div>
        {!start && (
          <button
            type="button"
            onClick={handleClockIn}
            disabled={clockingIn}
            aria-busy={clockingIn || undefined}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '12px 12px', borderRadius: 10, border: 'none', minHeight: 44, background: 'var(--fh-gold)', color: 'var(--fh-on-gold)', fontFamily: 'var(--font-display)', fontSize: 12, letterSpacing: 0, cursor: clockingIn ? 'wait' : 'pointer', opacity: clockingIn ? 0.7 : 1 }}
          >
            <Play size={12} /> {clockingIn ? 'Clocking in…' : 'Clock in'}
          </button>
        )}
        {start && !confirming && (
          <button
            type="button"
            data-clock-out
            onClick={handleStopRequest}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '12px 12px', borderRadius: 10, border: 'none', minHeight: 44, background: 'var(--alert-red)', color: '#F2EDE4', fontFamily: 'var(--font-display)', fontSize: 12, letterSpacing: 0, cursor: 'pointer' }}
          >
            <Square size={12} /> Clock out
          </button>
        )}
      </div>

      {confirming && (
        <div style={{ padding: 12, borderRadius: 10, background: 'rgba(20, 20, 20,0.25)', border: '1px solid var(--rule)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 12, color: 'var(--ink-muted)', fontFamily: 'var(--font-body)' }}>
            Logging <strong style={{ color: 'var(--ink-strong)' }}>{fmtElapsed(elapsedMs)}</strong> {bookAsExpense ? 'as a Labor expense' : 'as crew time'} on this job.
          </div>
          {/* Only the job's owner books labor at a rate typed here. Anyone
              else's shift is priced at the rate their manager set. */}
          {bookAsExpense && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <Eyebrow style={{ color: 'var(--ink-muted)' }}>Hourly rate</Eyebrow>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ fontFamily: 'var(--font-display)', color: 'var(--ink-muted)' }}>$</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step={1}
                  value={rate}
                  onChange={(e) => setRate(parseFloat(e.target.value) || 0)}
                  style={{ flex: 1, minWidth: 0, padding: '8px 12px', borderRadius: 10, border: '1px solid var(--rule)', background: 'var(--surface-2)', color: 'var(--ink-strong)', fontFamily: 'var(--font-body)', fontSize: 14, boxSizing: 'border-box' }}
                />
              </div>
            </label>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <Eyebrow style={{ color: 'var(--ink-muted)' }}>Billable</Eyebrow>
              <span style={{ padding: '8px 12px', borderRadius: 10, border: '1px solid var(--rule)', background: 'var(--surface-2)', fontFamily: 'var(--font-display)', fontSize: 14, color: 'var(--v3-primary-text)' }}>
                {moneyCents(billablePreview)}
              </span>
            </div>
          </div>}
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="What was done? (optional)"
            style={{ padding: '8px 12px', borderRadius: 10, border: '1px solid var(--rule)', background: 'var(--surface-2)', color: 'var(--ink-strong)', fontFamily: 'var(--font-body)', fontSize: 14, boxSizing: 'border-box' }}
          />
          {hoursPreview < 0.05 && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--v3-primary-text)' }}>
              <AlertTriangle size={11} /> Less than 3 minutes. Log it anyway?
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={handleCancel}
              disabled={saving}
              style={{ padding: '8px 12px', minHeight: 44, borderRadius: 10, border: '1px solid var(--rule)', background: 'transparent', color: 'var(--ink-strong)', fontFamily: 'var(--font-body)', fontSize: 12, cursor: 'pointer' }}
            >
              Keep running
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={saving || (bookAsExpense && rate <= 0)}
              style={{ padding: '8px 12px', minHeight: 44, borderRadius: 10, border: 'none', background: saving ? 'rgba(45, 122, 79,0.5)' : 'var(--signal-green)', color: '#F2EDE4', fontFamily: 'var(--font-display)', fontSize: 12, letterSpacing: 0, cursor: saving ? 'default' : 'pointer' }}
            >
              {saving ? 'Logging…' : 'Log time'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
