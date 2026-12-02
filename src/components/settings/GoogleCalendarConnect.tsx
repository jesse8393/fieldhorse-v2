import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { CalendarDays } from 'lucide-react'
import Button from '../fh/Button.tsx'
import Chip from '../fh/Chip.tsx'
import Icon from '../fh/Icon.tsx'
import Skeleton from '../fh/Skeleton.tsx'
import { useMembership } from '../../contexts/MembershipContext.tsx'
import { plainError } from '../../lib/serviceErrors.ts'
import { toastError, toastSuccess } from '../../lib/toast.ts'
import { useAgentsOn } from '../../lib/waiting.ts'
import {
  calendarReturnNotice,
  disconnectCalendar,
  googleSignInBlocked,
  lastSyncedLabel,
  loadCalendarConnection,
  startCalendarConnect,
  type CalendarConnection,
  type CalendarState,
} from '../../lib/googleCalendar.ts'

// The Google Calendar card in Settings (plan Task 7), for owners and
// admins. Connect sends the browser to Google; the callback comes back to
// /settings with a gcal flag, which this card turns into a toast and then
// takes out of the address. Disconnect asks once, inline.
//
// Google will not finish a sign in inside the phone app or the home screen
// app (the sign in has to start and end in the same browser), so there the
// card shows a short note in place of the Connect button. Disconnect works
// everywhere.

export type GoogleCalendarCardProps = {
  state: CalendarState
  email: string | null
  /** When busy times last synced (fh_integrations.last_synced_at). */
  lastSyncedAt?: string | null
  /** The clock the sync time is read against; tests pass a fixed one. */
  now?: Date
  /** Could not read the connection. */
  failed?: boolean
  busy?: 'connect' | 'disconnect' | null
  confirming?: boolean
  /** Inside the phone app or the home screen app, where the Google sign in cannot finish. */
  native?: boolean
  onConnect?: () => void
  onAskDisconnect?: () => void
  onCancelDisconnect?: () => void
  onDisconnect?: () => void
  onRetry?: () => void
}

const CHIP: Record<Exclude<CalendarState, 'loading'>, { label: string; tone: 'success' | 'neutral' }> = {
  connected: { label: 'Connected', tone: 'success' },
  not_connected: { label: 'Not connected', tone: 'neutral' },
  needs_reconnect: { label: 'Reconnect needed', tone: 'neutral' },
}

export function GoogleCalendarCard({
  state, email, lastSyncedAt = null, now, failed = false, busy = null, confirming = false, native = false,
  onConnect, onAskDisconnect, onCancelDisconnect, onDisconnect, onRetry,
}: GoogleCalendarCardProps) {
  const chip = state === 'loading' || failed ? null : CHIP[state]
  const on = state === 'connected'

  let body
  if (failed) {
    body = <p className="fh-gcal__text">Could not load the calendar connection.</p>
  } else if (state === 'loading') {
    body = (
      <div className="fh-gcal__skel" aria-hidden="true">
        <Skeleton width="70%" height={14} />
        <Skeleton width="45%" height={14} />
      </div>
    )
  } else if (state === 'connected') {
    body = email
      ? <p className="fh-gcal__who">Connected as <strong>{email}</strong></p>
      : <p className="fh-gcal__who">Connected</p>
  } else if (state === 'needs_reconnect') {
    body = (
      <p className="fh-gcal__text">
        {email ? <>Google stopped accepting the link to <strong>{email}</strong>.</> : 'Google stopped accepting the link to your calendar.'}
        {' '}Reconnect so new bookings keep reaching your calendar.
      </p>
    )
  } else {
    body = <p className="fh-gcal__text">Booked calls and visits land on your Google Calendar, and times you are busy stay closed for booking.</p>
  }

  const askGoogle = state === 'not_connected' || state === 'needs_reconnect'
  const canDisconnect = state === 'connected' || state === 'needs_reconnect'

  return (
    <div className="fh-gcal" aria-busy={state === 'loading' || busy !== null ? true : undefined}>
      <div className="fh-gcal__head">
        <span className={on ? 'fh-gcal__tile is-on' : 'fh-gcal__tile'} aria-hidden="true">
          <Icon icon={CalendarDays} size={22} />
        </span>
        <div className="fh-gcal__name">
          <h3 className="fh-gcal__title">Google Calendar</h3>
          {chip && <Chip label={chip.label} tone={chip.tone} dot={on} />}
        </div>
      </div>

      <div className="fh-gcal__status">
        {body}
        {!failed && (state === 'connected' || state === 'needs_reconnect') && (
          <p className="fh-gcal__note">{lastSyncedLabel(lastSyncedAt, now)}</p>
        )}
      </div>

      {failed ? (
        <div className="fh-gcal__actions">
          <Button variant="secondary" onClick={onRetry}>Try again</Button>
        </div>
      ) : state === 'loading' ? null : confirming ? (
        <div className="fh-gcal__confirm" role="group" aria-label="Disconnect Google Calendar">
          <p className="fh-gcal__text">Disconnect Google Calendar? New bookings stop showing on it, and busy times stop blocking bookings.</p>
          <div className="fh-gcal__actions">
            <Button variant="secondary" onClick={onCancelDisconnect} disabled={busy === 'disconnect'}>Keep it</Button>
            <Button variant="destructive" onClick={onDisconnect} loading={busy === 'disconnect'}>Disconnect</Button>
          </div>
        </div>
      ) : (
        <div className="fh-gcal__actions">
          {askGoogle && (native ? (
            <p className="fh-gcal__note">To {state === 'needs_reconnect' ? 'reconnect' : 'connect'}, open fieldhorse.app in Safari or on a computer. Google sign in cannot finish inside the app.</p>
          ) : (
            <Button variant="primary" onClick={onConnect} loading={busy === 'connect'} icon={CalendarDays}>
              {state === 'needs_reconnect' ? 'Reconnect' : 'Connect Google Calendar'}
            </Button>
          ))}
          {canDisconnect && (
            <Button variant="quiet" onClick={onAskDisconnect} disabled={busy !== null}>Disconnect</Button>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * The calendar card's place in Settings: only where the agents are on for
 * the company (useAgentsOn: engine on and an owner alert phone, the rule the
 * Waits for you screen uses) and only for an owner or admin, so Shyld and
 * every other company see Settings as before. Nothing while it loads.
 */
export function CalendarSettingsGate({ children }: { children: ReactNode }) {
  const { isOwnerOrAdmin } = useMembership()
  const agentsOn = useAgentsOn()
  if (!isOwnerOrAdmin || agentsOn !== true) return null
  return <>{children}</>
}

export default function GoogleCalendarConnect() {
  const { orgId, isOwnerOrAdmin } = useMembership()
  const location = useLocation()
  const navigate = useNavigate()
  const [connection, setConnection] = useState<CalendarConnection | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<'connect' | 'disconnect' | null>(null)
  const [confirming, setConfirming] = useState(false)
  const shownFlag = useRef<string | null>(null)
  const allowed = Boolean(orgId && isOwnerOrAdmin)

  const load = useCallback(async () => {
    if (!orgId || !isOwnerOrAdmin) return
    setFailed(false)
    try {
      setConnection(await loadCalendarConnection(orgId))
    } catch {
      setFailed(true)
    }
  }, [orgId, isOwnerOrAdmin])

  useEffect(() => {
    setConnection(null)
    void load()
  }, [load])

  // Back from Google: say how it went once, then drop the flag from the address.
  useEffect(() => {
    if (!allowed) return
    const params = new URLSearchParams(location.search)
    const flag = params.get('gcal')
    if (!flag) return
    const key = `${location.key}:${flag}`
    if (shownFlag.current !== key) {
      shownFlag.current = key
      const notice = calendarReturnNotice(flag)
      if (notice) (notice.tone === 'success' ? toastSuccess : toastError)(notice.title, notice.detail)
      void load()
    }
    params.delete('gcal')
    const search = params.toString()
    navigate({ pathname: location.pathname, search: search ? `?${search}` : '', hash: location.hash }, { replace: true })
  }, [allowed, location.key, location.search, location.pathname, location.hash, navigate, load])

  async function connect() {
    if (!orgId || busy) return
    setBusy('connect')
    try {
      window.location.assign(await startCalendarConnect(orgId))
    } catch (error) {
      toastError("Couldn't start connecting", plainError(error, 'Try again in a minute.'))
      setBusy(null)
    }
  }

  async function disconnect() {
    if (!orgId || busy) return
    setBusy('disconnect')
    try {
      await disconnectCalendar(orgId)
      setConnection({ state: 'not_connected', email: null, lastSyncedAt: null })
      setConfirming(false)
      toastSuccess('Google Calendar disconnected', 'New bookings no longer go to your calendar.')
    } catch (error) {
      toastError("Couldn't disconnect", plainError(error, 'Try again in a minute.'))
    } finally {
      setBusy(null)
    }
  }

  if (!allowed) return null
  return (
    <GoogleCalendarCard
      state={connection?.state ?? 'loading'}
      email={connection?.email ?? null}
      lastSyncedAt={connection?.lastSyncedAt ?? null}
      failed={failed}
      busy={busy}
      confirming={confirming}
      native={googleSignInBlocked()}
      onConnect={connect}
      onAskDisconnect={() => setConfirming(true)}
      onCancelDisconnect={() => setConfirming(false)}
      onDisconnect={disconnect}
      onRetry={() => void load()}
    />
  )
}
