// netlify/functions/lib/googleCalendar.js
//
// Shared pieces of the Google Calendar connection (plan Task 7):
// google-calendar-connect starts the Google sign in, google-calendar-callback
// finishes it, google-calendar-disconnect ends it. The automation worker
// (Task 8) reads what these store.
//
// What is stored, in the live tables (checked read only on 2026-12-01):
//   fh_integrations         one row per company: provider 'google_calendar',
//                           status 'connected' or 'disconnected' (the live
//                           check allows disconnected, connected, error,
//                           expired), metadata { calendar_id: 'primary',
//                           email }. Org members can read it (RLS).
//   fh_integration_secrets  refresh_token, access_token, expires_at keyed by
//                           integration_id. Service role only: no client can
//                           read a token.
//   fh_oauth_states         one row per sign in attempt: single use, ten
//                           minutes, bound to the company and the person.
//                           Google's web server flow has no PKCE, so the
//                           NOT NULL code_verifier column holds the sha256 of
//                           a key kept in an HttpOnly cookie on the browser
//                           that started the sign in. The callback only
//                           accepts the state from that browser, so a sign
//                           in link made by someone else cannot attach a
//                           victim's calendar to their company.
//
// Tokens and the client secret never go into a response, a redirect or a
// log line.

import crypto from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { supabaseServiceConfig } from './serviceConfig.js'
import { resolveCallerMembership } from './membership.js'

export const PROVIDER = 'google_calendar'
export const SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.freebusy',
]
export const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
export const TOKEN_URL = 'https://oauth2.googleapis.com/token'
export const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
// Events list on the primary calendar answers with the calendar's title,
// which for a primary calendar is the account's email. calendar.events is
// enough for it; calendars.get and userinfo would need another scope.
export const PRIMARY_EVENTS_URL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events'

export const STATE_TTL_MS = 10 * 60 * 1000
export const BIND_COOKIE = 'fh_gcal_bind'
export const MANAGE_ROLES = ['owner', 'admin']
export const NOT_SET_UP = 'Google Calendar is not set up yet'
// Where the callback sends the person back to: Settings, calendar card.
export const SETTINGS_PATH = '/settings?section=preferences'
export const SETTINGS_HASH = '#calendar'

const GOOGLE_TIMEOUT_MS = 8000

/** Google settings by name; values are never logged or returned. */
export function googleConfig(env = process.env) {
  const read = (name) => (typeof env[name] === 'string' ? env[name].trim() : '')
  const clientId = read('GOOGLE_CLIENT_ID')
  const clientSecret = read('GOOGLE_CLIENT_SECRET')
  const redirectUri = read('GOOGLE_REDIRECT_URI')
  let redirect = null
  try { redirect = redirectUri ? new URL(redirectUri) : null } catch { redirect = null }
  return {
    clientId,
    clientSecret,
    redirectUri,
    ready: Boolean(clientId && clientSecret && redirect && redirect.protocol === 'https:'),
    /** Names of missing settings, for the function log. */
    missing: [
      !clientId && 'GOOGLE_CLIENT_ID',
      !clientSecret && 'GOOGLE_CLIENT_SECRET',
      !(redirect && redirect.protocol === 'https:') && 'GOOGLE_REDIRECT_URI',
    ].filter(Boolean),
    origin: redirect ? redirect.origin : '',
    callbackPath: redirect ? redirect.pathname : '/.netlify/functions/google-calendar-callback',
  }
}

export function randomKey(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url')
}

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex')
}

/** The Google sign in address. prompt=consent makes Google send a new refresh token every time. */
export function authUrl({ clientId, redirectUri, state }) {
  const url = new URL(AUTH_URL)
  url.searchParams.set('client_id', clientId)
  url.searchParams.set('redirect_uri', redirectUri)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', SCOPES.join(' '))
  url.searchParams.set('access_type', 'offline')
  url.searchParams.set('prompt', 'consent')
  url.searchParams.set('include_granted_scopes', 'true')
  url.searchParams.set('state', state)
  return url.toString()
}

export function bindCookie(value, { path, maxAgeSeconds }) {
  return `${BIND_COOKIE}=${value}; Path=${path}; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=Lax`
}

export function readCookie(request, name) {
  const header = request.headers.get('cookie') || ''
  for (const part of header.split(';')) {
    const at = part.indexOf('=')
    if (at < 0) continue
    if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim()
  }
  return ''
}

/** Every scope we asked for was granted (Google lets a person untick one). */
export function hasAllScopes(granted) {
  const list = String(granted || '').split(/\s+/).filter(Boolean)
  return SCOPES.every((scope) => list.includes(scope))
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** The email claim of an id token Google handed us directly over TLS, if any. */
export function emailFromIdToken(idToken) {
  try {
    const part = String(idToken || '').split('.')[1]
    if (!part) return null
    const claims = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
    if (claims?.email_verified === false) return null
    return typeof claims?.email === 'string' && EMAIL_RE.test(claims.email) ? claims.email.toLowerCase() : null
  } catch {
    return null
  }
}

/** The primary calendar's title, which is the account email. Null if unreadable. */
export async function emailFromPrimaryCalendar(accessToken) {
  const url = new URL(PRIMARY_EVENTS_URL)
  url.searchParams.set('maxResults', '1')
  url.searchParams.set('fields', 'summary')
  try {
    const res = await googleFetch(url.toString(), { headers: { authorization: `Bearer ${accessToken}` } })
    if (!res.ok) return null
    const body = await res.json().catch(() => null)
    const summary = typeof body?.summary === 'string' ? body.summary.trim() : ''
    return EMAIL_RE.test(summary) ? summary.toLowerCase() : null
  } catch {
    return null
  }
}

/**
 * Trade the one time code for tokens. Returns { ok: true, tokens } or
 * { ok: false, status, reason } where reason is Google's short error code
 * (invalid_grant and the like), safe to log. The body is never logged: a
 * failed answer can still carry a token.
 */
export async function exchangeCode({ code, clientId, clientSecret, redirectUri }) {
  const body = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  })
  let res
  try {
    res = await googleFetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    })
  } catch (e) {
    return { ok: false, status: 0, reason: e?.name === 'AbortError' ? 'timeout' : 'unreachable' }
  }
  const json = await res.json().catch(() => null)
  if (!res.ok || !json || typeof json.access_token !== 'string') {
    const reason = typeof json?.error === 'string' && /^[a-z_]{1,40}$/.test(json.error) ? json.error : 'unexpected_answer'
    return { ok: false, status: res.status, reason }
  }
  return { ok: true, tokens: json }
}

/** Best effort revoke at Google. True when Google answered 200. */
export async function revokeToken(token) {
  if (!token) return false
  try {
    const res = await googleFetch(REVOKE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }).toString(),
    })
    return res.ok
  } catch {
    return false
  }
}

async function googleFetch(url, init = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), GOOGLE_TIMEOUT_MS)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

export function serviceClient() {
  const { url, secretKey, publicKey } = supabaseServiceConfig()
  if (!url || !secretKey || !publicKey) return null
  const options = { auth: { autoRefreshToken: false, persistSession: false } }
  return { url, publicKey, admin: createClient(url, secretKey, options), options }
}

/**
 * The signed in caller, acting for the company named by body.org_id, must be
 * an active owner or admin of it. Returns { admin, userId, orgId } or
 * { response } to send back as is.
 */
export async function authorizeManager(request, body) {
  const service = serviceClient()
  if (!service) return { response: json({ error: 'server_misconfigured', message: 'Calendar settings are not available right now. Try again later.' }, 500) }
  const authHeader = request.headers.get('authorization') || ''
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : ''
  if (!bearer) return { response: json({ error: 'missing_token', message: 'Sign in again, then try again.' }, 401) }
  const authClient = createClient(service.url, service.publicKey, {
    ...service.options,
    global: { headers: { Authorization: `Bearer ${bearer}` } },
  })
  const { data, error } = await authClient.auth.getUser(bearer)
  if (error || !data?.user) return { response: json({ error: 'invalid_token', message: 'Sign in again, then try again.' }, 401) }
  const resolved = await resolveCallerMembership(service.admin, data.user.id, body)
  if (!resolved.membership) return { response: json({ error: resolved.error, message: resolved.message }, resolved.status) }
  if (!MANAGE_ROLES.includes(String(resolved.membership.role))) {
    return { response: json({ error: 'insufficient_role', message: 'Only an owner or admin can change the calendar connection.' }, 403) }
  }
  return { admin: service.admin, userId: data.user.id, orgId: resolved.membership.org_id }
}

/** The metadata kept on the integration row, without the account email. */
export function metadataWithoutEmail(metadata) {
  const base = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : {}
  const { email: _email, ...rest } = base
  return rest
}

export function json(obj, status = 200, headers = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  })
}
