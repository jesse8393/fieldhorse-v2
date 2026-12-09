// orgApi, typed client wrappers for the /api/org-* Netlify functions.
//
// All four endpoints accept POST + JSON body. Authenticated endpoints
// pull the supabase session at call time so the JWT is fresh after
// long idle.
//
// Workspace: every member and timesheet call sends org_id for the
// workspace the app is showing, so the server acts on that org and
// refuses with 403 when the caller is no longer an active member of it
// (netlify/functions/lib/membership.js). MembershipContext owns the
// choice and hands it over through setOrgApiOrgId. Until it has, no
// org_id is sent and the server falls back to the caller's owner
// membership, then the newest one.

import { supabase } from './supabase.ts'
import type { OrgRole } from './permissions.ts'
import { loadLimitedTeamRoster } from './teamRoster.ts'

let currentOrgId: string | null = null

/** Set the workspace the org-* calls act on; null clears it (sign out). */
export function setOrgApiOrgId(orgId: string | null): void {
  currentOrgId = orgId || null
}

function withOrg(body: Record<string, unknown>): Record<string, unknown> {
  return currentOrgId ? { ...body, org_id: currentOrgId } : body
}

export type OrgInviteInfo = {
  email: string
  role: OrgRole
  expires_at: string | null
  accepted: boolean
  expired: boolean
  org_id: string
  org_name: string | null
  inviter_name: string | null
}

export type OrgMember = {
  id: string
  user_id: string
  role: OrgRole
  joined_at: string
  invited_by: string | null
  is_self: boolean
  default_hourly_rate: number | null
  name: string | null
  company_name: string | null
  email: string | null
}

export type OrgInvitePending = {
  id: string
  email: string
  role: OrgRole
  expires_at: string | null
  accepted_at: string | null
  created_at: string
  invited_by: string | null
}

export type OrgMembersListResponse = {
  caller_role: OrgRole
  org_id: string
  members: OrgMember[]
  invites: OrgInvitePending[]
  read_only?: boolean
  invites_available?: boolean
  warning?: string
}

async function authHeader(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  return token ? { Authorization: `Bearer ${token}` } : {}
}

async function callJson<T>(path: string, body: any, opts: { auth?: boolean; signal?: AbortSignal } = { auth: true }): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (opts.auth !== false) {
    Object.assign(headers, await authHeader())
  }
  const res = await fetch(path, {
    method: 'POST',
    headers,
    body: JSON.stringify(body || {}),
    signal: opts.signal,
  })
  const text = await res.text()
  let parsed: any
  try { parsed = text ? JSON.parse(text) : {} } catch { parsed = {} }
  if (!res.ok) {
    const err = new Error(parsed?.error || `http_${res.status}`)
    ;(err as any).status = res.status
    ;(err as any).detail = parsed?.detail || parsed?.message || null
    throw err
  }
  return parsed as T
}

// ────────────────────────────────────────────────────────────
// public, no auth required
// ────────────────────────────────────────────────────────────

export function orgInviteInfo(token: string): Promise<{ ok: true; invite: OrgInviteInfo }> {
  return callJson('/api/org-invite-info', { token }, { auth: false })
}

// ────────────────────────────────────────────────────────────
// authenticated
// ────────────────────────────────────────────────────────────

export function orgInviteAccept(
  token: string,
): Promise<{ ok: true; org_id: string; role: OrgRole; already_member?: boolean }> {
  return callJson('/api/org-invite-accept', { token })
}

export async function orgMembersList(orgId = currentOrgId): Promise<{ ok: true } & OrgMembersListResponse> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15000)
  try {
    return await callJson('/api/org-members-list', orgId ? { org_id: orgId } : {}, { signal: controller.signal })
  } catch (error) {
    const status = Number((error as { status?: number }).status)
    // Never fall back after an authentication or authorization denial.
    if (!orgId || (status >= 400 && status < 500 && status !== 404)) throw error
    const fallback = new AbortController()
    const fallbackTimeout = setTimeout(() => fallback.abort(), 10000)
    try { return await loadLimitedTeamRoster(orgId, supabase, fallback.signal) } catch { throw error }
    finally { clearTimeout(fallbackTimeout) }
  } finally {
    clearTimeout(timeout)
  }
}

export function orgInviteCreate(
  email: string,
  role: OrgRole,
): Promise<{
  ok: true
  id: string
  token: string
  accept_url: string
  expires_at: string | null
  /** Whether the invite email went out. The invite exists either way. */
  email?: { sent: boolean; reason?: string; detail?: string }
}> {
  return callJson('/api/org-invite-create', withOrg({ email, role }))
}

export function orgInviteRevoke(inviteId: string): Promise<{ ok: true }> {
  return callJson('/api/org-invite-revoke', withOrg({ invite_id: inviteId }))
}

export function orgMemberRemove(memberUserId: string): Promise<{ ok: true }> {
  return callJson('/api/org-member-remove', withOrg({ member_user_id: memberUserId }))
}

export function orgMemberRole(memberUserId: string, role: OrgRole): Promise<{ ok: true; role: OrgRole }> {
  return callJson('/api/org-member-role', withOrg({ member_user_id: memberUserId, role }))
}

export function orgMemberRate(memberUserId: string, rate: number | null): Promise<{ ok: true; rate: number | null }> {
  return callJson('/api/org-member-rate', withOrg({ member_user_id: memberUserId, rate }))
}

// ────────────────────────────────────────────────────────────
// Timesheets
// ────────────────────────────────────────────────────────────

export type PendingPunch = {
  id: string
  user_id: string
  user_name: string | null
  user_email: string | null
  contact_id: string | null
  contact_name: string | null
  punch_in_at: string
  punch_out_at: string
  minutes: number
  hourly_rate: number | null
  cost: number | null
  break_minutes: number
  notes: string | null
  flagged: boolean
  flag_reason: string | null
  /** Zero-length shift (out <= in), not approvable payroll. */
  invalid?: boolean
  /** The caller's own punch; only an owner may approve it. */
  is_self?: boolean
}

type TimesheetsPage = {
  ok: true
  caller_role: OrgRole
  org_id: string
  punches: PendingPunch[]
  /** False for a manager: hourly_rate and cost are then null on every punch. */
  rates_visible?: boolean
  /** True when more pending punches exist than were returned. */
  has_more?: boolean
  next_offset?: number | null
}

// The server answers 500 punches at a time. Twenty pages is far more
// pending time than a team builds up; past that has_more stays true.
const TIMESHEET_MAX_PAGES = 20

/** Every pending punch in the window: reads on while the server says more exist. */
export async function orgTimesheetsList(
  opts: { from?: string; to?: string } = {},
): Promise<TimesheetsPage> {
  let page = await callJson<TimesheetsPage>('/api/org-timesheets-list', withOrg({ ...opts }))
  const punches = [...(page.punches || [])]
  for (let pages = 1; page.has_more && page.next_offset != null && pages < TIMESHEET_MAX_PAGES; pages++) {
    page = await callJson<TimesheetsPage>('/api/org-timesheets-list', withOrg({ ...opts, offset: page.next_offset }))
    punches.push(...(page.punches || []))
  }
  return { ...page, punches, has_more: !!page.has_more }
}

export function orgPunchApprove(
  punchIds: string[],
  /** True only from the second tap on a flagged shift, which named its hours (flows-ops-r2). */
  { confirmFlagged = false }: { confirmFlagged?: boolean } = {},
): Promise<{
  ok: true
  approved_count: number
  approved_ids: string[]
  /** Zero-length shifts the server refused to approve. */
  skipped_ids?: string[]
  /** The caller's own punches, left for another approver unless the caller is an owner. */
  self_skipped?: string[]
  /** Flagged shifts held back because the request did not say the flag was seen. */
  flagged_skipped?: string[]
  /** Punches left pending because neither the punch nor the worker has an hourly rate. */
  unrated_skipped?: string[]
}> {
  return callJson('/api/org-punch-approve', withOrg({ punch_ids: punchIds, ...(confirmFlagged ? { confirm_flagged: true } : {}) }))
}

/**
 * Take back approvals the caller made in the last 12 hours: the shifts go
 * back to waiting, and each one's notes say who approved it and when it
 * was taken back.
 */
export function orgPunchUnapprove(
  punchIds: string[],
): Promise<{ ok: true; reopened_ids: string[]; skipped_ids: string[] }> {
  let tz: string | undefined
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone } catch { tz = undefined }
  return callJson('/api/org-punch-unapprove', withOrg({ punch_ids: punchIds, tz }))
}

export function orgPunchFlag(
  punchIds: string[],
  flagged: boolean,
  flagReason?: string,
): Promise<{
  ok: true
  count: number
  ids: string[]
  /** The caller's own punches, left alone unless the caller is an owner. */
  self_skipped?: string[]
}> {
  return callJson('/api/org-punch-flag', withOrg({ punch_ids: punchIds, flagged, flag_reason: flagReason }))
}

/**
 * Correct the clock times of one pending punch (owner, admin or manager).
 * The server keeps the old times, who changed them and the note in the
 * punch's notes.
 */
export function orgPunchEdit(
  punchId: string,
  times: { punchInAt: string; punchOutAt: string; breakMinutes?: number; note?: string },
): Promise<{
  ok: true
  /** False when the times sent were the ones already saved. */
  changed: boolean
  punch: { id: string; punch_in_at: string; punch_out_at: string; break_minutes: number; minutes: number; notes: string | null }
}> {
  let tz: string | undefined
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone } catch { tz = undefined }
  return callJson('/api/org-punch-edit', withOrg({
    punch_id: punchId,
    punch_in_at: times.punchInAt,
    punch_out_at: times.punchOutAt,
    break_minutes: times.breakMinutes,
    note: times.note,
    tz,
  }))
}

/**
 * Add a shift someone forgot to clock (owner, admin or manager). It is
 * added clocked out and waiting for approval; the server writes who added
 * it and the note into the shift's notes.
 */
export function orgPunchAdd(shift: {
  userId: string
  contactId: string | null
  punchInAt: string
  punchOutAt: string
  breakMinutes?: number
  note?: string
}): Promise<{
  ok: true
  punch: { id: string; user_id: string; contact_id: string | null; punch_in_at: string; punch_out_at: string; break_minutes: number; minutes: number; notes: string | null }
}> {
  let tz: string | undefined
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone } catch { tz = undefined }
  return callJson('/api/org-punch-add', withOrg({
    user_id: shift.userId,
    contact_id: shift.contactId,
    punch_in_at: shift.punchInAt,
    punch_out_at: shift.punchOutAt,
    break_minutes: shift.breakMinutes,
    note: shift.note,
    tz,
  }))
}
