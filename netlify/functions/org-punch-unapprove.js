import { supabaseServiceConfig } from './lib/serviceConfig.js'
// Netlify Function: take back an approval the caller just made.
// POST /api/org-punch-unapprove  { punch_ids: string[], tz?, org_id? }
// Authorization: Bearer <supabase access token>
//
// Approve and Approve all on Timesheets were final: the shift left the
// screen and could no longer be edited (flows-ops-r2). This is the Undo
// behind them. Owner, admin or manager only, the same gate as
// org-punch-approve; the acting org comes from lib/membership.js.
//
// Rules:
//   * Only a punch in the caller's org, approved by the caller, in the last
//     12 hours. Another approver's sign off, or an older one that payroll
//     may already have used, stays as it is.
//   * The punch goes back to waiting: approved_at and approved_by are
//     cleared. The rate stamped at approval, the times and the flag stay.
//
// The trail: fh_time_punches has no history table, so one line is added to
// the punch's notes saying who approved it, when, and when they took it
// back, the way org-punch-edit records a change of times. tz (an IANA zone
// name from the browser) prints those times the way the company reads
// them; without it they are printed in UTC and say so.

import { createClient } from '@supabase/supabase-js'
import { resolveCallerMembership } from './lib/membership.js'

const UNDO_WINDOW_MS = 12 * 3600_000
const MAX_NOTES = 4000

export default async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders() })
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

  const { url: SUPABASE_URL, secretKey: SERVICE_KEY, publicKey: ANON_KEY } = supabaseServiceConfig()
  if (!SUPABASE_URL || !SERVICE_KEY || !ANON_KEY) return json({ error: 'server_misconfigured' }, 500)

  const authHeader = request.headers.get('authorization') || ''
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7) : ''
  if (!bearer) return json({ error: 'not_authenticated' }, 401)

  let body
  try { body = await request.json() } catch { return json({ error: 'invalid_json' }, 400) }
  const punchIds = Array.isArray(body?.punch_ids) ? body.punch_ids.filter((x) => typeof x === 'string') : []
  if (punchIds.length === 0) return json({ error: 'missing_punch_ids' }, 400)
  if (punchIds.length > 200) return json({ error: 'too_many_punch_ids' }, 400)

  const authClient = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${bearer}` } }
  })
  const { data: userData, error: authErr } = await authClient.auth.getUser(bearer)
  if (authErr || !userData?.user) return json({ error: 'invalid_token' }, 401)
  const authUserId = userData.user.id

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } })

  const resolved = await resolveCallerMembership(admin, authUserId, body)
  if (!resolved.membership) return json({ error: resolved.error, message: resolved.message }, resolved.status)
  const myMember = resolved.membership
  if (!['owner', 'admin', 'manager'].includes(myMember.role)) return json({ error: 'insufficient_role' }, 403)

  const nowMs = Date.now()
  const since = new Date(nowMs - UNDO_WINDOW_MS).toISOString()
  const { data: found, error: readErr } = await admin
    .from('fh_time_punches')
    .select('id, approved_at, notes')
    .in('id', punchIds)
    .eq('org_id', myMember.org_id)
    .eq('approved_by', authUserId)
    .not('approved_at', 'is', null)
    .gte('approved_at', since)
  if (readErr) {
    console.error('[org-punch-unapprove] punch lookup failed', readErr)
    return json({ error: 'unapprove_failed', message: 'Could not take back the approval. Try again.' }, 500)
  }
  const mine = found || []
  if (mine.length === 0) {
    return json({
      error: 'nothing_to_reopen',
      message: 'Only an approval you made in the last 12 hours can be taken back here.',
      reopened_ids: [],
      skipped_ids: punchIds,
    }, 409)
  }

  const { data: profile } = await admin
    .from('profiles').select('full_name').eq('user_id', authUserId).maybeSingle()
  const approver = String(profile?.full_name || '').trim() || userData.user.email || 'an approver'
  const zone = usableZone(body?.tz)

  // One write per punch: each keeps its own notes. The rules hold in the
  // write too, so an approval that changed hands since the read is left alone.
  const reopened = []
  for (const punch of mine) {
    const line = trailLine({ approver, approvedAt: Date.parse(punch.approved_at), nowMs, zone })
    const notes = `${punch.notes ? `${punch.notes}\n` : ''}${line}`.slice(-MAX_NOTES)
    const { data: updated, error: updErr } = await admin
      .from('fh_time_punches')
      .update({ approved_at: null, approved_by: null, notes })
      .eq('id', punch.id)
      .eq('org_id', myMember.org_id)
      .eq('approved_by', authUserId)
      .not('approved_at', 'is', null)
      .select('id')
    if (updErr) {
      console.error('[org-punch-unapprove] update failed', updErr)
      continue
    }
    if (updated && updated.length) reopened.push(punch.id)
  }
  if (reopened.length === 0) {
    return json({ error: 'unapprove_failed', message: 'Could not take back the approval. Try again.', reopened_ids: [], skipped_ids: punchIds }, 500)
  }
  return json({ ok: true, reopened_ids: reopened, skipped_ids: punchIds.filter((id) => !reopened.includes(id)) })
}

/** One plain sentence for the punch's notes: who approved it, when, and when they took it back. */
function trailLine({ approver, approvedAt, nowMs, zone }) {
  const day = (ms) => new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric', year: 'numeric' }).format(ms)
  const time = (ms) => new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit', hour12: true })
    .format(ms).replace(/\s?(AM|PM)$/i, (_, half) => ` ${half.toLowerCase()}`)
  const utc = zone === 'UTC' ? ' UTC' : ''
  return `Approved by ${approver} at ${time(approvedAt)}${utc} on ${day(approvedAt)}, taken back at ${time(nowMs)}${utc} on ${day(nowMs)}.`
}

function usableZone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return 'UTC'
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return tz
  } catch {
    return 'UTC'
  }
}

function corsHeaders() {
  return { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' }
}
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...corsHeaders() } })
}

export const config = { path: '/api/org-punch-unapprove' }
