import { supabaseServiceConfig } from './lib/serviceConfig.js'
// Netlify Function — Correct the clock times of one pending time punch.
// POST /api/org-punch-edit
//   { punch_id, punch_in_at, punch_out_at, break_minutes?, note?, tz?, org_id? }
// Authorization: Bearer <supabase access token>
//
// Owner, admin or manager only, the same gate as org-punch-approve and
// org-punch-flag. Row level security lets only the worker change their own
// unapproved punch, so an approver's correction runs here with the service
// role after the role check. The acting org comes from lib/membership.js.
//
// Rules:
//   * Only a punch in the caller's org that is clocked out and not yet
//     approved. An approved punch is frozen: flag it first, which clears
//     the approval, then correct it.
//   * A manager or admin cannot correct their own punch (403 own_punch),
//     the rule approve and flag apply. An owner can.
//   * Clock out is after clock in, the shift is at most 24 hours, it does
//     not end in the future, and the break is shorter than the shift.
//   * The rate, the flag and the approval are never touched.
//
// The trail: fh_time_punches has no history table, so one line is added to
// the punch's notes saying who changed the times, on what day, what they
// were, and the note the approver typed. tz (an IANA zone name from the
// browser) is used to print those old times the way the company reads
// them; without it they are printed in UTC and say so.

import { createClient } from '@supabase/supabase-js'
import { resolveCallerMembership } from './lib/membership.js'
import { netPunchMinutes } from './lib/punches.js'

const MAX_SHIFT_MS = 24 * 3600_000
// A phone clock a few minutes fast must not make "now" read as the future.
const FUTURE_SLACK_MS = 5 * 60_000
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
  const punchId = typeof body?.punch_id === 'string' ? body.punch_id : ''
  if (!punchId) return json({ error: 'missing_punch_id' }, 400)

  const inMs = typeof body?.punch_in_at === 'string' ? Date.parse(body.punch_in_at) : NaN
  const outMs = typeof body?.punch_out_at === 'string' ? Date.parse(body.punch_out_at) : NaN
  if (!Number.isFinite(inMs) || !Number.isFinite(outMs)) {
    return json({ error: 'invalid_times', message: 'Enter a clock in and a clock out time.' }, 400)
  }
  if (outMs <= inMs) {
    return json({ error: 'out_before_in', message: 'Clock out has to be after clock in.' }, 400)
  }
  if (outMs - inMs > MAX_SHIFT_MS) {
    return json({ error: 'too_long', message: 'A shift can be at most 24 hours. Check the dates.' }, 400)
  }
  if (outMs > Date.now() + FUTURE_SLACK_MS) {
    return json({ error: 'in_the_future', message: 'Clock out cannot be in the future.' }, 400)
  }
  const note = String(body?.note || '').replace(/\s+/g, ' ').trim().slice(0, 300)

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

  const { data: punch, error: readErr } = await admin
    .from('fh_time_punches')
    .select('id, user_id, punch_in_at, punch_out_at, break_minutes, notes, approved_at')
    .eq('id', punchId)
    .eq('org_id', myMember.org_id)
    .maybeSingle()
  if (readErr) {
    console.error('[org-punch-edit] punch lookup failed', readErr)
    return json({ error: 'edit_failed', message: 'Could not save the times. Try again.' }, 500)
  }
  if (!punch) return json({ error: 'not_found', message: 'That shift could not be found.' }, 404)
  if (myMember.role !== 'owner' && punch.user_id === authUserId) {
    return json({ error: 'own_punch', message: 'Another owner, admin or manager has to change your own hours.' }, 403)
  }
  if (!punch.punch_out_at) {
    return json({ error: 'still_open', message: 'This shift is still on the clock. Clock out first, then fix the times.' }, 409)
  }
  if (punch.approved_at) {
    return json({ error: 'already_approved', message: 'This shift is approved. Flag it first, then change the times.' }, 409)
  }

  const oldBreak = Number(punch.break_minutes) || 0
  let breakMinutes = oldBreak
  if (body?.break_minutes !== undefined && body?.break_minutes !== null && body?.break_minutes !== '') {
    breakMinutes = Number(body.break_minutes)
    if (!Number.isInteger(breakMinutes) || breakMinutes < 0) {
      return json({ error: 'invalid_break', message: 'Enter the break in whole minutes, or leave it at 0.' }, 400)
    }
  }
  if (breakMinutes >= Math.round((outMs - inMs) / 60_000)) {
    return json({ error: 'break_too_long', message: 'The break has to be shorter than the shift.' }, 400)
  }

  const next = {
    punch_in_at: new Date(inMs).toISOString(),
    punch_out_at: new Date(outMs).toISOString(),
    break_minutes: breakMinutes,
  }
  const unchanged = Date.parse(punch.punch_in_at) === inMs
    && Date.parse(punch.punch_out_at) === outMs
    && oldBreak === breakMinutes
  if (unchanged) {
    return json({ ok: true, changed: false, punch: shaped({ ...punch, break_minutes: oldBreak }) })
  }

  const { data: profile } = await admin
    .from('profiles').select('full_name').eq('user_id', authUserId).maybeSingle()
  const editor = String(profile?.full_name || '').trim() || userData.user.email || 'an approver'
  const line = trailLine({ editor, punch, oldBreak, breakMinutes, note, tz: body?.tz })
  const notes = `${punch.notes ? `${punch.notes}\n` : ''}${line}`.slice(-MAX_NOTES)

  // The pending rule holds in the write too: an approval that landed since
  // the read above leaves this update matching nothing.
  let update = admin
    .from('fh_time_punches')
    .update({ ...next, notes })
    .eq('id', punchId)
    .eq('org_id', myMember.org_id)
    .is('approved_at', null)
    .not('punch_out_at', 'is', null)
  if (myMember.role !== 'owner') update = update.neq('user_id', authUserId)
  const { data: updated, error: updErr } = await update.select('id, punch_in_at, punch_out_at, break_minutes, notes')
  if (updErr) {
    console.error('[org-punch-edit] update failed', updErr)
    return json({ error: 'edit_failed', message: 'Could not save the times. Try again.' }, 500)
  }
  if (!updated || updated.length === 0) {
    return json({ error: 'already_approved', message: 'This shift was approved a moment ago. Flag it first, then change the times.' }, 409)
  }
  return json({ ok: true, changed: true, punch: shaped(updated[0]) })
}

function shaped(row) {
  return {
    id: row.id,
    punch_in_at: row.punch_in_at,
    punch_out_at: row.punch_out_at,
    break_minutes: Number(row.break_minutes) || 0,
    minutes: netPunchMinutes(row),
    notes: row.notes || null,
  }
}

/** One plain sentence for the punch's notes: who, when, what the times were, why. */
function trailLine({ editor, punch, oldBreak, breakMinutes, note, tz }) {
  const zone = usableZone(tz)
  const day = (ms) => new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric', year: 'numeric' }).format(ms)
  const dayOfWeek = (ms) => new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric' }).format(ms)
  const time = (ms) => new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit', hour12: true })
    .format(ms).replace(/\s?(AM|PM)$/i, (_, half) => ` ${half.toLowerCase()}`)
  const wasIn = Date.parse(punch.punch_in_at)
  const wasOut = Date.parse(punch.punch_out_at)
  const sameDay = dayOfWeek(wasIn) === dayOfWeek(wasOut)
  const was = sameDay
    ? `${dayOfWeek(wasIn)}, ${time(wasIn)} to ${time(wasOut)}`
    : `${dayOfWeek(wasIn)}, ${time(wasIn)} to ${dayOfWeek(wasOut)}, ${time(wasOut)}`
  const parts = [`Times changed by ${editor} on ${day(Date.now())}.`, `Was ${was}${zone === 'UTC' ? ' UTC' : ''}`]
  parts[1] += oldBreak !== breakMinutes ? `, with a ${oldBreak} minute break.` : '.'
  if (note) parts.push(`Note: ${/[.?]$/.test(note) ? note : `${note}.`}`)
  return parts.join(' ')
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

export const config = { path: '/api/org-punch-edit' }
