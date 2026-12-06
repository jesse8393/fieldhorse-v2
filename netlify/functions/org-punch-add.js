import { supabaseServiceConfig } from './lib/serviceConfig.js'
// Netlify Function: add a shift someone forgot to clock.
// POST /api/org-punch-add
//   { user_id, contact_id?, punch_in_at, punch_out_at, break_minutes?, note?, tz?, org_id? }
// Authorization: Bearer <supabase access token>
//
// Timesheets had no way to add a missed shift: a forgotten clock in could
// not be put right by anyone (flows-ops-m2). Owner, admin or manager only,
// the same gate and company checks as org-punch-edit. Row level security
// lets a member insert only their own punch, so an approver's addition
// runs here with the service role after the checks. The acting org comes
// from lib/membership.js.
//
// Rules:
//   * The worker is a current member of the caller's company. A manager or
//     admin cannot add a shift for themselves (403 own_punch), the rule
//     approve, flag and edit apply. An owner can.
//   * The job, when one is named, is a job of the caller's company, never
//     an old moved_lead or moved_quote row.
//   * Clock out is after clock in, the shift is at most 24 hours, it does
//     not end in the future, the break is shorter than the shift, and it
//     does not overlap another shift of the same person.
//   * The shift is added clocked out and waiting for approval, unflagged
//     and with no rate: approval stamps the rate, as for a clocked shift.
//
// The trail: one line in the punch's notes says who added it, on what day,
// and the note the approver typed, the way org-punch-edit records a change.

import { createClient } from '@supabase/supabase-js'
import { resolveCallerMembership } from './lib/membership.js'
import { netPunchMinutes } from './lib/punches.js'

const MAX_SHIFT_MS = 24 * 3600_000
// A phone clock a few minutes fast must not make "now" read as the future.
const FUTURE_SLACK_MS = 5 * 60_000
const OLD_STAGES = ['moved_lead', 'moved_quote']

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
  const workerId = typeof body?.user_id === 'string' ? body.user_id : ''
  if (!workerId) return json({ error: 'missing_user_id', message: 'Choose who worked the shift.' }, 400)
  const contactId = typeof body?.contact_id === 'string' && body.contact_id ? body.contact_id : null

  const inMs = typeof body?.punch_in_at === 'string' ? Date.parse(body.punch_in_at) : NaN
  const outMs = typeof body?.punch_out_at === 'string' ? Date.parse(body.punch_out_at) : NaN
  if (!Number.isFinite(inMs) || !Number.isFinite(outMs)) {
    return json({ error: 'invalid_times', message: 'Enter a clock in and a clock out time.' }, 400)
  }
  if (outMs <= inMs) return json({ error: 'out_before_in', message: 'Clock out has to be after clock in.' }, 400)
  if (outMs - inMs > MAX_SHIFT_MS) {
    return json({ error: 'too_long', message: 'A shift can be at most 24 hours. Check the dates.' }, 400)
  }
  if (outMs > Date.now() + FUTURE_SLACK_MS) {
    return json({ error: 'in_the_future', message: 'Clock out cannot be in the future.' }, 400)
  }
  let breakMinutes = 0
  if (body?.break_minutes !== undefined && body?.break_minutes !== null && body?.break_minutes !== '') {
    breakMinutes = Number(body.break_minutes)
    if (!Number.isInteger(breakMinutes) || breakMinutes < 0) {
      return json({ error: 'invalid_break', message: 'Enter the break in whole minutes, or leave it at 0.' }, 400)
    }
  }
  if (breakMinutes >= Math.round((outMs - inMs) / 60_000)) {
    return json({ error: 'break_too_long', message: 'The break has to be shorter than the shift.' }, 400)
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
  const orgId = myMember.org_id
  if (myMember.role !== 'owner' && workerId === authUserId) {
    return json({ error: 'own_punch', message: 'Another owner, admin or manager has to add your own hours.' }, 403)
  }

  const failed = (where, err) => {
    console.error(`[org-punch-add] ${where} failed`, err)
    return json({ error: 'add_failed', message: 'Could not add the shift. Try again.' }, 500)
  }

  const { data: worker, error: workerErr } = await admin
    .from('org_members')
    .select('user_id')
    .eq('org_id', orgId)
    .eq('user_id', workerId)
    .is('revoked_at', null)
    .maybeSingle()
  if (workerErr) return failed('member lookup', workerErr)
  if (!worker) return json({ error: 'member_not_found', message: 'That person is not on your team.' }, 404)

  if (contactId) {
    const { data: job, error: jobErr } = await admin
      .from('fh_contacts')
      .select('id, stage')
      .eq('id', contactId)
      .eq('org_id', orgId)
      .maybeSingle()
    if (jobErr) return failed('job lookup', jobErr)
    if (!job || OLD_STAGES.includes(job.stage)) return json({ error: 'job_not_found', message: 'That job could not be found.' }, 404)
  }

  // Another shift of the same person in these hours: one closed in the day
  // before the new clock out, or one still on the clock that began before it.
  const outIso = new Date(outMs).toISOString()
  const [closed, open] = await Promise.all([
    admin.from('fh_time_punches').select('id, punch_in_at, punch_out_at')
      .eq('org_id', orgId).eq('user_id', workerId)
      .gte('punch_in_at', new Date(inMs - MAX_SHIFT_MS).toISOString()).lt('punch_in_at', outIso)
      .not('punch_out_at', 'is', null),
    admin.from('fh_time_punches').select('id, punch_in_at, punch_out_at')
      .eq('org_id', orgId).eq('user_id', workerId)
      .is('punch_out_at', null),
  ])
  if (closed.error) return failed('overlap lookup', closed.error)
  if (open.error) return failed('overlap lookup', open.error)
  const overlaps = [...(closed.data || []), ...(open.data || [])].some((p) => {
    const start = Date.parse(p.punch_in_at)
    const end = p.punch_out_at ? Date.parse(p.punch_out_at) : Infinity
    return start < outMs && end > inMs
  })
  if (overlaps) {
    return json({ error: 'overlaps', message: 'These times overlap another shift for this person. Check the times.' }, 409)
  }

  const { data: profile } = await admin
    .from('profiles').select('full_name').eq('user_id', authUserId).maybeSingle()
  const adder = String(profile?.full_name || '').trim() || userData.user.email || 'an approver'
  const zone = usableZone(body?.tz)
  const day = new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric', year: 'numeric' }).format(Date.now())
  const notes = [`Added by ${adder} on ${day}.`, note ? `Note: ${/[.?]$/.test(note) ? note : `${note}.`}` : ''].filter(Boolean).join(' ')

  const { data: made, error: insErr } = await admin
    .from('fh_time_punches')
    .insert({
      org_id: orgId,
      user_id: workerId,
      contact_id: contactId,
      punch_in_at: new Date(inMs).toISOString(),
      punch_out_at: outIso,
      break_minutes: breakMinutes,
      notes,
      flagged: false,
      approved_at: null,
      approved_by: null,
    })
    .select('id, user_id, contact_id, punch_in_at, punch_out_at, break_minutes, notes')
    .single()
  if (insErr || !made) return failed('insert', insErr)

  return json({
    ok: true,
    punch: { ...made, break_minutes: Number(made.break_minutes) || 0, minutes: netPunchMinutes(made) },
  })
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

export const config = { path: '/api/org-punch-add' }
