// Netlify Function: disconnect the company's Google Calendar.
// POST /api/google-calendar-disconnect  { org_id }
// Authorization: Bearer <supabase access token>
//
// Owners and admins only. Clears the stored tokens first, then marks the
// fh_integrations row disconnected (dropping the account email), then asks
// Google to revoke the token. The revoke is best effort: if Google cannot be
// reached the calendar is still disconnected here, and the grant can be
// removed from the Google account's security page. Once the tokens are
// cleared the revoke runs even if marking the row fails, since this
// function no longer holds the token to try again. Never returns a token.

import { logError, requestId } from './lib/logError.js'
import { PROVIDER, authorizeManager, json, metadataWithoutEmail, revokeToken } from './lib/googleCalendar.js'

const SCOPE = 'google-calendar-disconnect'

export default async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204 })
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

  let body = {}
  try { body = await request.json() } catch { body = {} }

  const caller = await authorizeManager(request, body)
  if (caller.response) return caller.response
  const { admin, userId, orgId } = caller
  const rid = requestId(request)
  const failed = () => json({ error: 'disconnect_failed', message: 'Could not disconnect Google Calendar. Try again.' }, 500)

  const { data: row, error: rowError } = await admin
    .from('fh_integrations')
    .select('id, metadata')
    .eq('org_id', orgId)
    .eq('provider', PROVIDER)
    .maybeSingle()
  if (rowError) {
    logError(SCOPE, 'integration lookup failed', rowError, { org_id: orgId, request_id: rid })
    return failed()
  }
  if (!row) return json({ ok: true, status: 'disconnected', revoked: false })

  const { data: secret, error: secretReadError } = await admin
    .from('fh_integration_secrets')
    .select('refresh_token, access_token')
    .eq('integration_id', row.id)
    .maybeSingle()
  if (secretReadError) {
    logError(SCOPE, 'secret lookup failed', secretReadError, { org_id: orgId, request_id: rid })
    return failed()
  }

  const { error: clearError } = await admin
    .from('fh_integration_secrets')
    .update({ refresh_token: null, access_token: null, expires_at: null })
    .eq('integration_id', row.id)
  if (clearError) {
    logError(SCOPE, 'secret clear failed', clearError, { org_id: orgId, request_id: rid })
    return failed()
  }

  const now = new Date().toISOString()
  const { error: updateError } = await admin
    .from('fh_integrations')
    .update({
      status: 'disconnected',
      external_account_id: null,
      display_name: null,
      last_error: null,
      metadata: { ...metadataWithoutEmail(row.metadata), disconnected_at: now, disconnected_by: userId },
      updated_at: now,
    })
    .eq('id', row.id)
  const revoked = await revokeToken(secret?.refresh_token || secret?.access_token || '')
  if (updateError) {
    logError(SCOPE, 'integration update failed', updateError, { org_id: orgId, request_id: rid })
    return failed()
  }
  if (!revoked && (secret?.refresh_token || secret?.access_token)) {
    logError(SCOPE, 'google revoke did not succeed', null, { org_id: orgId, request_id: rid })
  }
  return json({ ok: true, status: 'disconnected', revoked })
}

export const config = { path: '/api/google-calendar-disconnect' }
