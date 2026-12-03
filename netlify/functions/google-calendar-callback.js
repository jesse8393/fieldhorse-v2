// Netlify Function: Google sends the person back here after the sign in.
// GET /.netlify/functions/google-calendar-callback?state=...&code=...
//
// No config.path on purpose: this address is the redirect URI registered
// in Google Cloud (GOOGLE_REDIRECT_URI, plan Task 11 Step 2a).
//
// 1. The state must be one connect made, unused, unexpired, and presented
//    by the browser that started the sign in (its key cookie). Anything
//    else answers 400 with a short page and stores nothing. Taking the
//    state is one conditional update, so a state works once. A used state
//    whose company is connected (the page refreshed after connecting)
//    goes back to Settings with no flag instead.
// 2. error=access_denied (or any Google error) goes back to Settings with
//    gcal=denied or gcal=failed. Nothing is stored.
// 3. The person must still be an owner or admin of the company.
// 4. The code is traded for tokens server side. Both calendar scopes must
//    be granted and a refresh token must come back, or nothing is stored
//    and the grant is revoked.
// 5. The refresh token goes to fh_integration_secrets only; the company's
//    fh_integrations row becomes provider google_calendar, status connected,
//    metadata { calendar_id: 'primary', email }. Reconnecting replaces the
//    old token and reactivates the same row.
// 6. Once connected, fh_gcal_resync queues a calendar write for every
//    booked or confirmed appointment not over yet (plan Task 8), so nothing
//    booked or moved while the calendar was not connected is missed. A
//    failure there is logged and never fails the connect.
//
// Revoking: Google revokes the whole grant for a Google account and this
// client, whichever of its tokens is revoked. So the old token is revoked
// on reconnect only when a different account (known email on both sides)
// takes over, and a failed attempt revokes its new token only when the
// company has no working connection that could be the same grant.
//
// Tokens never go into the redirect, a page, or a log line.

import { logError, requestId } from './lib/logError.js'
import {
  BIND_COOKIE,
  MANAGE_ROLES,
  PROVIDER,
  SETTINGS_HASH,
  SETTINGS_PATH,
  emailFromPrimaryCalendar,
  exchangeCode,
  googleConfig,
  hasAllScopes,
  metadataWithoutEmail,
  readCookie,
  revokeToken,
  serviceClient,
  sha256Hex,
} from './lib/googleCalendar.js'

const SCOPE = 'google-calendar-callback'

export default async (request) => {
  if (request.method !== 'GET') {
    return new Response(null, { status: 405, headers: { allow: 'GET' } })
  }
  const google = googleConfig()
  const url = new URL(request.url)
  const origin = google.origin || url.origin
  const clearCookie = `${BIND_COOKIE}=; Path=${google.callbackPath}; Max-Age=0; HttpOnly; Secure; SameSite=Lax`
  const rid = requestId(request)

  const back = (flag) => new Response(null, {
    status: 302,
    headers: {
      location: `${origin}${SETTINGS_PATH}${flag ? `&gcal=${flag}` : ''}${SETTINGS_HASH}`,
      'set-cookie': clearCookie,
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    },
  })

  const service = serviceClient()
  if (!service || !google.ready) {
    console.error(`[${SCOPE}] missing settings`, google.missing.join(', ') || 'database')
    return back('failed')
  }
  const { admin } = service

  // 1. Take the state: one update that matches only an unused, unexpired
  //    state for this provider whose browser key hash matches the cookie.
  const state = url.searchParams.get('state') || ''
  const browserKey = readCookie(request, BIND_COOKIE)
  if (!state || state.length > 200) return expiredPage(clearCookie)
  if (!browserKey || browserKey.length > 200) return await alreadyConnected(admin, state) ? back(null) : expiredPage(clearCookie)
  const { data: taken, error: takeError } = await admin
    .from('fh_oauth_states')
    .update({ used_at: new Date().toISOString() })
    .eq('state', state)
    .eq('provider', PROVIDER)
    .eq('code_verifier', sha256Hex(browserKey))
    .is('used_at', null)
    .gt('expires_at', new Date().toISOString())
    .select('org_id, user_id')
    .maybeSingle()
  if (takeError) {
    logError(SCOPE, 'state take failed', takeError, { request_id: rid })
    return back('failed')
  }
  if (!taken?.org_id || !taken?.user_id) return await alreadyConnected(admin, state) ? back(null) : expiredPage(clearCookie)
  const orgId = taken.org_id
  const userId = taken.user_id

  // 2. Google said no, or the person pressed Cancel.
  const googleError = url.searchParams.get('error')
  if (googleError) {
    if (googleError !== 'access_denied') logError(SCOPE, `google answered ${googleError.slice(0, 40)}`, null, { org_id: orgId, request_id: rid })
    return back(googleError === 'access_denied' ? 'denied' : 'failed')
  }
  const code = url.searchParams.get('code') || ''
  if (!code) return back('failed')

  // 3. Still an owner or admin of this company.
  const { data: member, error: memberError } = await admin
    .from('org_members')
    .select('role')
    .eq('org_id', orgId)
    .eq('user_id', userId)
    .is('revoked_at', null)
    .maybeSingle()
  if (memberError) {
    logError(SCOPE, 'membership lookup failed', memberError, { org_id: orgId, request_id: rid })
    return back('failed')
  }
  if (!member || !MANAGE_ROLES.includes(String(member.role))) return back('failed')

  // The company's row as it was before this attempt.
  const { data: before, error: beforeError } = await findRow(admin, orgId)
  if (beforeError) {
    logError(SCOPE, 'integration lookup failed', beforeError, { org_id: orgId, request_id: rid })
    return back('failed')
  }
  // A failed attempt revokes what it got only when that cannot be the grant
  // a working connection runs on (see the note at the top).
  const dropNew = async (token) => { if (before?.status !== 'connected') await revokeToken(token) }

  // 4. Trade the code for tokens.
  const exchanged = await exchangeCode({ code, clientId: google.clientId, clientSecret: google.clientSecret, redirectUri: google.redirectUri })
  if (!exchanged.ok) {
    logError(SCOPE, `token exchange answered ${exchanged.status} ${exchanged.reason}`, null, { org_id: orgId, request_id: rid })
    return back('failed')
  }
  const tokens = exchanged.tokens
  if (!hasAllScopes(tokens.scope)) {
    await dropNew(tokens.refresh_token || tokens.access_token)
    return back('missing_access')
  }
  if (typeof tokens.refresh_token !== 'string' || !tokens.refresh_token) {
    logError(SCOPE, 'token exchange returned no refresh token', null, { org_id: orgId, request_id: rid })
    await dropNew(tokens.access_token)
    return back('failed')
  }

  const email = await emailFromPrimaryCalendar(tokens.access_token)
  const expiresIn = Number(tokens.expires_in)
  const expiresAt = Number.isFinite(expiresIn) && expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000).toISOString() : null

  // 5. Store. The row is found or made first (a new row starts
  //    disconnected), then the token, then the row turns connected, so the
  //    row never reads connected without a stored token.
  const row = before || await createRow(admin, orgId, userId)
  if (row.error) {
    logError(SCOPE, 'integration row failed', row.error, { org_id: orgId, request_id: rid })
    await dropNew(tokens.refresh_token)
    return back('failed')
  }

  // The token being replaced, to revoke once the new one is in place.
  const oldEmail = typeof row.metadata?.email === 'string' ? row.metadata.email.toLowerCase() : null
  let oldRefresh = null
  if (before) {
    const { data: oldSecret } = await admin
      .from('fh_integration_secrets')
      .select('refresh_token')
      .eq('integration_id', row.id)
      .maybeSingle()
    oldRefresh = typeof oldSecret?.refresh_token === 'string' ? oldSecret.refresh_token : null
  }

  const { error: secretError } = await admin.from('fh_integration_secrets').upsert({
    integration_id: row.id,
    org_id: orgId,
    refresh_token: tokens.refresh_token,
    access_token: tokens.access_token,
    expires_at: expiresAt,
  }, { onConflict: 'integration_id' })
  if (secretError) {
    logError(SCOPE, 'secret write failed', secretError, { org_id: orgId, request_id: rid })
    await dropNew(tokens.refresh_token)
    return back('failed')
  }

  const now = new Date().toISOString()
  // A reconnect starts fresh: the stalled sync mark (Task 8's fh_calendar_sync_watch) goes, so the next stall is told again.
  const { sync_stale_notified_at: _stale, ...kept } = metadataWithoutEmail(row.metadata)
  const metadata = {
    ...kept,
    calendar_id: 'primary',
    email,
    connected_by: userId,
    disconnected_at: null,
  }
  const { error: rowError } = await admin.from('fh_integrations').update({
    status: 'connected',
    user_id: userId,
    external_account_id: email,
    display_name: email,
    scopes: String(tokens.scope || ''),
    connected_at: now,
    last_error: null,
    metadata,
    updated_at: now,
  }).eq('id', row.id)
  if (rowError) {
    logError(SCOPE, 'integration update failed', rowError, { org_id: orgId, request_id: rid })
    // Nothing half done stays behind: drop the token we just wrote.
    await admin.from('fh_integration_secrets')
      .update({ refresh_token: null, access_token: null, expires_at: null })
      .eq('integration_id', row.id)
    await dropNew(tokens.refresh_token)
    return back('failed')
  }

  // 6. Anything booked or moved while the calendar was not connected goes on it now.
  try {
    const { error: resyncError } = await admin.rpc('fh_gcal_resync', { p_org_id: orgId })
    if (resyncError) logError(SCOPE, 'calendar resync failed', resyncError, { org_id: orgId, request_id: rid })
  } catch (error) {
    logError(SCOPE, 'calendar resync failed', error, { org_id: orgId, request_id: rid })
  }

  // A different Google account took over: its predecessor's token goes.
  if (oldRefresh && oldRefresh !== tokens.refresh_token && oldEmail && email && oldEmail !== email) {
    await revokeToken(oldRefresh)
  }

  return back('connected')
}

function findRow(admin, orgId) {
  return admin
    .from('fh_integrations')
    .select('id, metadata, status')
    .eq('org_id', orgId)
    .eq('provider', PROVIDER)
    .maybeSingle()
}

/** A used state whose company now has a working connection: a refreshed success page. */
async function alreadyConnected(admin, state) {
  const { data: used } = await admin
    .from('fh_oauth_states')
    .select('org_id, used_at')
    .eq('state', state)
    .eq('provider', PROVIDER)
    .maybeSingle()
  if (!used?.org_id || !used.used_at) return false
  const { data: row } = await findRow(admin, used.org_id)
  return row?.status === 'connected'
}

async function createRow(admin, orgId, userId) {
  // The unique index on (org_id, provider) is partial (where org_id is not
  // null), which PostgREST upserts cannot target, so this inserts and, if
  // another callback won the race, reads that row instead.
  const { data: made, error: insertError } = await admin
    .from('fh_integrations')
    .insert({ org_id: orgId, user_id: userId, provider: PROVIDER, status: 'disconnected', metadata: {} })
    .select('id, metadata, status')
    .single()
  if (!insertError && made) return made
  if (insertError?.code === '23505') {
    const { data: raced, error: racedError } = await findRow(admin, orgId)
    if (raced) return raced
    return { error: racedError || insertError }
  }
  return { error: insertError || new Error('integration insert returned nothing') }
}

function expiredPage(clearCookie) {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Google Calendar was not connected</title>
</head>
<body style="margin:0;background:#EDE8DF;color:#1B1A16;font-family:system-ui,sans-serif">
<main style="max-width:420px;margin:0 auto;padding:48px 24px">
<h1 style="font-size:24px;line-height:1.2;margin:0 0 12px">This sign in link has expired</h1>
<p style="font-size:16px;line-height:1.5;margin:0 0 24px;color:#4F4B43">Google Calendar was not connected. Go back to Settings and tap Connect again, in this same browser.</p>
<p style="margin:0"><a href="${SETTINGS_PATH}${SETTINGS_HASH}" style="color:#1B1A16;font-weight:600">Back to Settings</a></p>
</main>
</body>
</html>`
  return new Response(html, {
    status: 400,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'set-cookie': clearCookie,
    },
  })
}
