import { useEffect, useState, useSyncExternalStore } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Clock } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { getActivePunch, knownActivePunch, subscribeActivePunch, workedMinutes } from '../lib/timePunches.ts'
import Icon from './fh/Icon.tsx'

// On the clock, in the header on every screen while the signed in person
// has a shift running (flows-ops-m6): the running time, and one tap to the
// clock that ends it. Nothing shows with no shift running, and nothing
// shows on the crew home, which has the clock itself.
//
// Which clock: an owner, admin or manager on the clock for a job goes to
// that job's own clock. For the job's owner it books the shift as a Labor
// expense, which is how job cost counts the owner's hours (lib/labor.ts
// skips the owner's punches), so ending it on the crew home would drop
// them from the job's cost; for anyone else it closes the punch at their
// rate, as the crew home does. Crew and foremen, and a shift with no job,
// go to the crew home.

/** How long a known answer stands before a screen change reads it again. */
const FRESH_MS = 5 * 60_000

/** "2:14" for 134 minutes. */
export function clockFace(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
}

/** "2 hours 14 minutes", for the name a screen reader says. */
export function spokenSpan(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  const part = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
  if (h === 0) return part(m, 'minute')
  return m === 0 ? part(h, 'hour') : `${part(h, 'hour')} ${part(m, 'minute')}`
}

export default function OnTheClock() {
  const { user } = useAuth()
  const { role } = useMembership()
  const { pathname } = useLocation()
  const userId = user?.id
  const onCrew = pathname === '/crew'
  const known = useSyncExternalStore(subscribeActivePunch, () => (userId ? knownActivePunch(userId) : undefined))
  const [, setTick] = useState(0)

  // Read the clock when nothing recent is known, on a screen change and
  // when the app comes back to the front. The crew home reads it itself.
  useEffect(() => {
    if (!userId || onCrew) return
    const read = () => {
      const last = knownActivePunch(userId)
      if (last && Date.now() - last.at < FRESH_MS) return
      void getActivePunch(userId)
    }
    read()
    const onVisible = () => { if (document.visibilityState === 'visible') read() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [userId, onCrew, pathname])

  const punch = known?.punch ?? null
  useEffect(() => {
    if (!punch) return
    const timer = window.setInterval(() => setTick((n) => n + 1), 30_000)
    return () => window.clearInterval(timer)
  }, [punch])

  if (!punch || onCrew) return null
  const minutes = workedMinutes(punch)
  const name = `On the clock for ${spokenSpan(minutes)}. Open your clock.`
  const office = role === 'owner' || role === 'admin' || role === 'manager'
  const to = office && punch.contact_id ? `/jobs/${encodeURIComponent(punch.contact_id)}?clock=1` : '/crew'
  return (
    <Link to={to} className="fh-onclock" aria-label={name} title={name}>
      <Icon icon={Clock} size={18} />
      <span className="fh-onclock__label" aria-hidden="true">On the clock</span>
      <span className="fh-onclock__time" aria-hidden="true">{clockFace(minutes)}</span>
    </Link>
  )
}
