// Google Calendar connection, as the Settings card sees it (plan Task 7).
//
// The company's fh_integrations row (provider google_calendar) is readable
// by its members; tokens live in fh_integration_secrets, which no client can
// read. Connecting and disconnecting go through the Netlify functions
// google-calendar-connect and google-calendar-disconnect, owners and admins
// only.
//
// Status: the live check on fh_integrations allows disconnected, connected,
// error and expired. The automation worker (Task 8) marks the row when
// Google stops accepting the token; expired, error and needs_reconnect all
// read here as "needs reconnect".

import { supabase } from './supabase.ts'
import { isNativeShell } from './nativeShell.ts'

export type CalendarState = 'loading' | 'not_connected' | 'connected' | 'needs_reconnect'

export type CalendarConnection = {
  state: Exclude<CalendarState, 'loading'>
  email: string | null
  /** When busy times last reached Fieldhorse (fh_integrations.last_synced_at, written by the Task 8 busy sync). */
  lastSyncedAt: string | null
}

export type CalendarRow = { status?: string | null; metadata?: unknown; last_synced_at?: string | null } | null | undefined

const RECONNECT_STATUSES = new Set(['expired', 'error', 'needs_reconnect'])

export function calendarConnectionFromRow(row: CalendarRow): CalendarConnection {
  const meta = row?.metadata && typeof row.metadata === 'object' ? row.metadata as Record<string, unknown> : {}
  const email = typeof meta.email === 'string' && meta.email.trim() ? meta.email.trim() : null
  const status = String(row?.status || '')
  const lastSyncedAt = typeof row?.last_synced_at === 'string' && row.last_synced_at ? row.last_synced_at : null
  if (status === 'connected' || status === 'active') return { state: 'connected', email, lastSyncedAt }
  if (RECONNECT_STATUSES.has(status)) return { state: 'needs_reconnect', email, lastSyncedAt }
  return { state: 'not_connected', email: null, lastSyncedAt: null }
}

/** "Last synced 5 minutes ago", or "Not synced yet". A time a little ahead of this clock reads as just now. */
export function lastSyncedLabel(at: string | null | undefined, now = new Date()): string {
  const ms = at ? Date.parse(at) : NaN
  if (!Number.isFinite(ms)) return 'Not synced yet'
  const minutes = Math.floor((now.getTime() - ms) / 60_000)
  const count = (n: number, unit: string) => `Last synced ${n} ${unit}${n === 1 ? '' : 's'} ago`
  if (minutes < 1) return 'Last synced just now'
  if (minutes < 60) return count(minutes, 'minute')
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return count(hours, 'hour')
  return count(Math.floor(hours / 24), 'day')
}

export async function loadCalendarConnection(orgId: string): Promise<CalendarConnection> {
  const { data, error } = await supabase
    .from('fh_integrations')
    .select('status, metadata, last_synced_at')
    .eq('org_id', orgId)
    .eq('provider', 'google_calendar')
    .maybeSingle()
  if (error) throw error
  return calendarConnectionFromRow(data)
}

async function post<T>(path: string, orgId: string): Promise<T> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ org_id: orgId }),
  })
  const parsed = await res.json().catch(() => ({}))
  if (!res.ok) {
    // Same shape as orgApi: the code on the message and .error, the
    // function's sentence on .detail, so plainError can say it in words
    // (calendar_not_configured reads "Google Calendar is not set up yet.").
    const code = typeof parsed?.error === 'string' ? parsed.error : `http_${res.status}`
    const err = new Error(code) as Error & { status?: number; error?: string; detail?: string | null }
    err.status = res.status
    err.error = code
    err.detail = typeof parsed?.message === 'string' ? parsed.message : null
    throw err
  }
  return parsed as T
}

/**
 * True where the Google sign in cannot run to the end: the phone app shell
 * (Google opens outside it), the iPhone home screen app and any installed
 * app window. The sign in has to start and finish in one browser, so the
 * card points to Safari or a computer there instead of a Connect button.
 */
export function googleSignInBlocked(): boolean {
  if (isNativeShell()) return true
  const nav = typeof navigator === 'undefined' ? null : navigator as Navigator & { standalone?: boolean }
  if (nav?.standalone === true) return true
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches
  } catch {
    return false
  }
}

/** Starts the Google sign in: returns the address to send the browser to. */
export async function startCalendarConnect(orgId: string): Promise<string> {
  const { url } = await post<{ url?: string }>('/api/google-calendar-connect', orgId)
  if (!url || !url.startsWith('https://accounts.google.com/')) throw new Error('Google Calendar did not answer. Try again in a minute.')
  return url
}

export function disconnectCalendar(orgId: string): Promise<{ ok: boolean; revoked: boolean }> {
  return post('/api/google-calendar-disconnect', orgId)
}

export type CalendarReturn = { tone: 'success' | 'error'; title: string; detail: string }

/** What the gcal flag the callback adds to the Settings address means. */
export function calendarReturnNotice(flag: string | null): CalendarReturn | null {
  switch (flag) {
    case 'connected':
      return { tone: 'success', title: 'Google Calendar connected', detail: 'Booked calls and visits will show on your calendar.' }
    case 'denied':
      return { tone: 'error', title: 'Google Calendar not connected', detail: 'The Google sign in was canceled.' }
    case 'missing_access':
      return { tone: 'error', title: 'Google Calendar not connected', detail: 'Leave both calendar boxes checked on the Google screen, then connect again.' }
    case 'failed':
      return { tone: 'error', title: 'Google Calendar not connected', detail: 'Google did not finish the connection. Try again in a minute.' }
    default:
      return null
  }
}
