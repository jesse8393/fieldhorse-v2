import { supabaseServiceConfig } from './lib/serviceConfig.js'
// Netlify Function — Create an org invite.
// POST /api/org-invite-create  { email, role, org_id? }
// Authorization: Bearer <supabase access token>
//
// Caller must be authenticated AND be an owner/admin of an active
// membership (in the org named by org_id, see lib/membership.js).
// Creates a public.org_invites row with a fresh random
// token and a 14-day expiry. Returns the accept URL so the caller can
// share it manually (email-send wiring is a Phase B follow-up).

import { createClient } from '@supabase/supabase-js'
import crypto from 'node:crypto'
import { resolveCallerMembership } from './lib/membership.js'
import { idempotencyKey, sendViaResend, formatFromHeader, EMAIL_HEAD } from './lib/email.js'
import { hashIdentifier, checkRateLimit, checkDailySendCap, DAILY_SEND_LIMIT_MESSAGE } from './lib/rateLimit.js'

const INVITE_NOT_SENT = 'The invite email did not go out. Copy the invite link and send it yourself.'

const VALID_ROLES = ['owner', 'admin', 'manager', 'foreman', 'crew']

export default async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders() })
  }
  if (request.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405)
  }

  const { url: SUPABASE_URL, secretKey: SERVICE_KEY, publicKey: ANON_KEY } = supabaseServiceConfig()
  const SITE_URL = process.env.SITE_URL || process.env.URL || ''
  if (!SUPABASE_URL || !SERVICE_KEY || !ANON_KEY) {
    return json({ error: 'server_misconfigured' }, 500)
  }

  const authHeader = request.headers.get('authorization') || ''
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7) : ''
  if (!bearer) return json({ error: 'not_authenticated' }, 401)

  let body
  try { body = await request.json() } catch { return json({ error: 'invalid_json' }, 400) }
  const email = String(body?.email || '').trim().toLowerCase()
  const role = String(body?.role || 'crew').trim().toLowerCase()
  if (!email || !email.includes('@')) return json({ error: 'invalid_email' }, 400)
  if (!VALID_ROLES.includes(role)) return json({ error: 'invalid_role' }, 400)

  // Verify caller and capability.
  const authClient = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${bearer}` } }
  })
  const { data: userData, error: authErr } = await authClient.auth.getUser(bearer)
  if (authErr || !userData?.user) return json({ error: 'invalid_token' }, 401)
  const authUserId = userData.user.id

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false }
  })

  const resolved = await resolveCallerMembership(admin, authUserId, body)
  if (!resolved.membership) return json({ error: resolved.error, message: resolved.message }, resolved.status)
  const myMember = resolved.membership
  if (myMember.role !== 'owner' && myMember.role !== 'admin') {
    return json({ error: 'insufficient_role' }, 403)
  }
  // Privilege-escalation guard: you can only invite a role strictly
  // BELOW your own tier. Without this an admin could mint an owner
  // (the caller gate above admits admins, and any VALID_ROLE — owner
  // included — was accepted). Owner can invite admin/manager/…; admin
  // can invite manager and below, never another admin or an owner.
  const ROLE_TIER = { crew: 0, foreman: 1, manager: 2, admin: 3, owner: 4 }
  const myTier = ROLE_TIER[myMember.role] ?? 0
  const inviteTier = ROLE_TIER[role] ?? 0
  if (inviteTier >= myTier) {
    return json({ error: 'role_exceeds_caller', message: 'You can only invite roles below your own.' }, 403)
  }

  // An invite mails any address, so it goes through the same limiters as
  // every other sender: the short window shared with the send-* functions
  // and the daily cap. Checked before the invite row is created.
  const shortOk = await checkRateLimit(admin, {
    scope: 'send-email', identifier: hashIdentifier(authUserId), limit: 30, windowSeconds: 600,
  })
  if (!shortOk) {
    return json({ error: 'rate_limited', message: 'Too many invites sent in a short time. Try again in a few minutes.' }, 429)
  }
  const dayOk = await checkDailySendCap(admin, authUserId)
  if (!dayOk) {
    return json({ error: 'rate_limited', message: DAILY_SEND_LIMIT_MESSAGE }, 429)
  }

  // Generate a fresh token (URL-safe).
  const token = crypto.randomBytes(24).toString('base64url')

  // Insert. The DB sets created_at + expires_at defaults from the
  // migration 032 definition (14 days). We pass nothing extra.
  const { data: inviteRow, error: insErr } = await admin
    .from('org_invites')
    .insert({
      org_id: myMember.org_id,
      email,
      role,
      token,
      invited_by: authUserId,
    })
    .select('id, expires_at')
    .single()

  if (insErr) {
    console.error('[org-invite-create] insert failed', insErr)
    return json({ error: 'invite_create_failed', message: 'Could not create the invite. Try again.' }, 500)
  }

  const acceptUrl = SITE_URL
    ? `${SITE_URL.replace(/\/$/, '')}/invite/${token}`
    : `/invite/${token}`

  // Best-effort email send. Mirrors the partner-invite.js Resend
  // pattern. Returns sent:true on success, sent:false with a reason
  // otherwise — never fails the invite create itself.
  let emailResult = { sent: false, reason: 'not_configured' }
  const RESEND_API_KEY = process.env.RESEND_API_KEY
  const SEND_EMAIL_FROM = process.env.SEND_EMAIL_FROM
  if (RESEND_API_KEY && SEND_EMAIL_FROM) {
    try {
      // Look up org name for the email body.
      const { data: orgRow } = await admin
        .from('organizations')
        .select('name')
        .eq('id', myMember.org_id)
        .maybeSingle()
      const orgName = orgRow?.name || 'their team'

      const subject = `You're invited to join ${orgName} on Fieldhorse`
      // "an admin", "a manager": the article follows the role.
      const article = /^[aeiou]/i.test(role) ? 'an' : 'a'
      // From carries the company name, and a reply reaches the person who
      // sent the invite rather than the shared mailbox.
      const inviterEmail = String(userData.user.email || '').trim()
      const text = [
        `You've been invited to join ${orgName} on Fieldhorse as ${article} ${role}.`,
        '',
        `Accept the invite: ${acceptUrl}`,
        '',
        'This link expires in 14 days.',
      ].join('\n')
      const html = renderTeamInviteHtml({ orgName, role, acceptUrl })

      const res = await sendViaResend({
        apiKey: RESEND_API_KEY,
        payload: {
          from: formatFromHeader(orgRow?.name, SEND_EMAIL_FROM, 'Fieldhorse'),
          to: [email],
          subject,
          text,
          html,
          ...(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inviterEmail) ? { reply_to: inviterEmail } : {}),
        },
        key: idempotencyKey('org-invite', `invite:${inviteRow.id}`, email)
      })
      if (res.ok) {
        emailResult = { sent: true, email_id: res.body?.id || null }
      } else {
        console.error('[org-invite-create] send failed', { status: res.status || null, body: res.body, detail: res.detail || null })
        emailResult = { sent: false, reason: res.status ? 'provider_rejected' : 'send_threw', detail: INVITE_NOT_SENT }
      }
    } catch (e) {
      console.error('[org-invite-create] send failed', { error: e?.message || String(e) })
      emailResult = { sent: false, reason: 'send_threw', detail: INVITE_NOT_SENT }
    }
  }

  return json({
    ok: true,
    id: inviteRow.id,
    token,
    accept_url: acceptUrl,
    expires_at: inviteRow.expires_at,
    email: emailResult,
  })
}

export function renderTeamInviteHtml({ orgName, role, acceptUrl }) {
  // orgName is tenant-controlled free text, so escape it before it lands
  // in the invite email's HTML to prevent markup/script injection.
  const safe = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]))
  const safeOrgName = safe(orgName)
  // "an admin", "a manager": the article follows the role.
  const article = /^[aeiou]/i.test(role) ? 'an' : 'a'
  // A whole document with the shared head, so a phone renders it at its own
  // width instead of zooming out a desktop layout.
  return `<!doctype html>
<html lang="en">
${EMAIL_HEAD}
<body style="margin:0;padding:0;">
        <div style="font-family:system-ui,-apple-system,sans-serif;max-width:520px;padding:24px;color:#141414">
          <p style="font-size:14px;color:#5C5C5C;letter-spacing:0;margin:0 0 8px">Fieldhorse</p>
          <h1 style="font-size:24px;margin:0 0 16px">Join ${safeOrgName}</h1>
          <p style="font-size:16px;line-height:1.5;margin:0 0 24px">
            You've been invited to join <strong>${safeOrgName}</strong> as ${article} <strong>${role}</strong>.
          </p>
          <p style="margin:0 0 24px">
            <a href="${acceptUrl}" style="display:inline-block;padding:12px 24px;background:#C9963A;color:#141414;text-decoration:none;font-weight:700;border-radius:10px">Accept invite</a>
          </p>
          <p style="font-size:12px;color:#5C5C5C;margin:0">This link expires in 14 days.</p>
          <p style="font-size:12px;color:#5C5C5C;margin:24px 0 0;word-break:break-all">${acceptUrl}</p>
        </div>
</body>
</html>`
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  }
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders() }
  })
}

export const config = { path: '/api/org-invite-create' }
