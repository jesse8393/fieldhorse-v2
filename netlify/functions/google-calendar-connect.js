// Netlify Function: start connecting the company's Google Calendar.
// POST /api/google-calendar-connect  { org_id }
// Authorization: Bearer <supabase access token>
//
// Owners and admins only (crew, foremen and managers get 403). Stores a
// single use state in fh_oauth_states, bound to the company and the person,
// good for ten minutes, and answers with the Google sign in address. The
// browser that asked gets an HttpOnly key cookie scoped to the callback
// path; the state row keeps only its hash (lib/googleCalendar.js explains
// why). Answers 503 "Google Calendar is not set up yet" when GOOGLE_CLIENT_ID,
// GOOGLE_CLIENT_SECRET or GOOGLE_REDIRECT_URI is missing.

import { logError, requestId } from './lib/logError.js'
import {
  NOT_SET_UP,
  PROVIDER,
  SETTINGS_HASH,
  SETTINGS_PATH,
  STATE_TTL_MS,
  authUrl,
  authorizeManager,
  bindCookie,
  googleConfig,
  json,
  randomKey,
  sha256Hex,
} from './lib/googleCalendar.js'

export default async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204 })
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

  let body = {}
  try { body = await request.json() } catch { body = {} }

  const caller = await authorizeManager(request, body)
  if (caller.response) return caller.response
  const { admin, userId, orgId } = caller

  const google = googleConfig()
  if (!google.ready) {
    console.error('[google-calendar-connect] missing settings', google.missing.join(', '))
    return json({ error: 'calendar_not_configured', message: NOT_SET_UP }, 503)
  }

  const state = randomKey(32)
  const browserKey = randomKey(32)
  const expiresAt = new Date(Date.now() + STATE_TTL_MS).toISOString()

  // Old attempts for this provider go; a failure here never blocks a connect.
  try {
    await admin.from('fh_oauth_states').delete()
      .eq('provider', PROVIDER)
      .lt('expires_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
  } catch { /* best effort */ }

  const { error } = await admin.from('fh_oauth_states').insert({
    state,
    provider: PROVIDER,
    org_id: orgId,
    user_id: userId,
    code_verifier: sha256Hex(browserKey),
    redirect_to: `${SETTINGS_PATH}${SETTINGS_HASH}`,
    expires_at: expiresAt,
  })
  if (error) {
    logError('google-calendar-connect', 'state insert failed', error, { org_id: orgId, request_id: requestId(request) })
    return json({ error: 'connect_failed', message: 'Could not start connecting Google Calendar. Try again.' }, 500)
  }

  return json(
    { ok: true, url: authUrl({ clientId: google.clientId, redirectUri: google.redirectUri, state }), expires_at: expiresAt },
    200,
    { 'set-cookie': bindCookie(browserKey, { path: google.callbackPath, maxAgeSeconds: Math.floor(STATE_TTL_MS / 1000) }) },
  )
}

export const config = { path: '/api/google-calendar-connect' }
