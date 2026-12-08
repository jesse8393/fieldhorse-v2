// Team, /team. Org member roster + invite management.
//
// Authenticated; visible to all org members so foremen/crew can see
// who else is on the team. Invite + revoke buttons are role-gated by
// canManageTeam (owner/admin only), the backend re-checks the same
// gate, so hiding the UI is a courtesy, not security.

import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Bell, ChevronRight, Search, Trash2, UserPlus,
} from 'lucide-react'
import { useMembership } from '../contexts/MembershipContext.tsx'
import {
  orgInviteRevoke, orgMembersList, orgMemberRemove, orgMemberRole, orgMemberRate,
  type OrgInvitePending, type OrgMember,
} from '../lib/orgApi.ts'
import { keptRead } from '../lib/queryClient.ts'
import type { OrgRole } from '../lib/permissions.ts'
import { ORG_ROLES } from '../lib/permissions.ts'
import { toastSuccess, toastError } from '../lib/toast.ts'
import MiniMetric from '../components/MiniMetric.tsx'
import { useSecondTap } from '../lib/secondTap.ts'
import { SkeletonRows } from '../components/fh'
import { Eyebrow } from '../components/v3'
import PaletteKeyCap, { paletteShortcut } from '../components/desktop/PaletteKeyCap.tsx'
import { teamLoadError, plainError } from '../lib/serviceErrors.ts'
import DataErrorState from '../components/DataErrorState.tsx'

function fmtJoined(iso: string | null): string {
  if (!iso) return '\u2003'
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return '\u2003'
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function fmtExpires(iso: string | null): string {
  if (!iso) return '\u2003'
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return '\u2003'
  const days = Math.round((t - Date.now()) / 86_400_000)
  if (days < 0) return 'expired'
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  return `${days}d`
}

// How many members the roster held the last time it loaded, per workspace,
// to size the loading placeholder. Three when nothing is remembered.
const COUNT_KEY = 'fh:team:count:'
function lastCount(orgId: string | null | undefined): number {
  try {
    const n = Number(window.localStorage.getItem(COUNT_KEY + (orgId || '')))
    return Number.isInteger(n) && n > 0 ? Math.min(n, 12) : 3
  } catch { return 3 }
}
function rememberCount(orgId: string | null | undefined, count: number) {
  try { window.localStorage.setItem(COUNT_KEY + (orgId || ''), String(count)) } catch { /* private mode */ }
}

export default function Team() {
  const navigate = useNavigate()
  const { orgId, orgName, role, loading: membershipLoading, canManageTeam, canInviteMembers } = useMembership()

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [members, setMembers] = useState<OrgMember[]>([])
  const [invites, setInvites] = useState<OrgInvitePending[]>([])
  const [readOnly, setReadOnly] = useState(false)
  const [invitesAvailable, setInvitesAvailable] = useState(true)

  // A workspace switch must start a fresh request. Ignore late answers from
  // the previous workspace and clear its rows before rendering the next one.
  const requestId = useRef(0)
  const load = useCallback(async () => {
    const request = ++requestId.current
    setLoading(true)
    setError(null)
    setMembers([])
    setInvites([])
    setReadOnly(false)
    setInvitesAvailable(false)
    try {
      const res = await keptRead(['team', orgId ?? null], () => orgMembersList(orgId))
      if (request !== requestId.current) return
      if (orgId && res.org_id !== orgId) throw new Error('workspace_mismatch')
      setMembers(res.members || [])
      rememberCount(orgId, (res.members || []).length)
      setInvites(res.invites || [])
      setReadOnly(Boolean(res.read_only))
      setInvitesAvailable(res.invites_available !== false)
    } catch (e: any) {
      if (request !== requestId.current) return
      console.error('[team] roster load failed', e)
      setError(teamLoadError(e))
    } finally {
      if (request === requestId.current) setLoading(false)
    }
  }, [orgId])

  useEffect(() => {
    if (!membershipLoading) void load()
    return () => { requestId.current += 1 }
  }, [membershipLoading, load])

  const activeCount = members.length
  const ownerCount = members.filter((m) => m.role === 'owner').length
  const fieldCount = members.filter((m) => m.role === 'foreman' || m.role === 'crew').length
  const count = (value: number) => loading
    ? <span style={{ fontSize: 16 }}>Loading</span>
    : error
      ? <span style={{ fontSize: 16 }}>Unavailable</span>
      : String(value)

  return (
    <div className="fh-build-page" data-build-screen="Team">
      <header className="fh-build-topbar fh-build-topbar--no-cta">
        <button
          type="button"
          className="fh-build-search"
          onClick={() => window.dispatchEvent(new CustomEvent('fh:open-palette'))}
          aria-label="Open command palette"
          aria-keyshortcuts={paletteShortcut().combo}
        >
          <Search size={14} />
          <span>Search jobs, customers, invoices, notes...</span>
          <PaletteKeyCap />
        </button>
        <div className="fh-build-topbar__meta">
          <span>{orgName || 'Your team'}</span>
          <span className="fh-build-vline" />
          <span style={{ opacity: 0.6 }}>Weather not set</span>
        </div>
        <button
          className="fh-build-icon-btn"
          type="button"
          onClick={() => navigate('/activity')}
          aria-label="Open activity"
          title="Activity"
        >
          <Bell size={16} />
        </button>
      </header>

      <div className="fh-build-main">
        <section className="fh-build-hero-row fh-build-hero-row--page">
          <div>
            <div className="fh-build-good">Office</div>
            <h1 className="fh-build-title">Team</h1>
          </div>

          <div className="fh-build-focus">
            <div className="fh-build-eyebrow">Your role</div>
            <p style={{ fontSize: 16, fontWeight: 700, color: 'var(--v3-text)', margin: '8px 0 4px', textTransform: 'capitalize' }}>
              {role || 'No membership'}
            </p>
            {/* Shown as soon as the role is known, not when the roster
                lands: appearing late, it pushed the whole list down 54 px
                under the finger on every open (states-15). */}
            {canInviteMembers && !readOnly && !error && (
              <button
                type="button"
                className="fh-build-primary-btn"
                style={{ marginTop: 10 }}
                onClick={() => navigate('/team/invite')}
              >
                <UserPlus size={13} /> Invite teammate
              </button>
            )}
          </div>

          {/* A failed read says so once, below: no "Unavailable" counters
              beside it, a second error look (states-16). */}
          {!error && <div className="fh-build-mini-grid">
            <MiniMetric label="Active members" value={count(activeCount)} accent />
            <MiniMetric label="Owners + admins" value={count(ownerCount + members.filter((m) => m.role === 'admin').length)} />
            <MiniMetric label="Foremen + crew" value={count(fieldCount)} />
            <MiniMetric label="Pending invites" value={loading || invitesAvailable ? count(invites.length) : <span style={{ fontSize: 16 }}>Unavailable</span>} tone={!loading && !error && invites.length > 0 ? 'warn' : undefined} />
          </div>}
        </section>

        {error && (
          <DataErrorState title="Couldn't load your team" message={error} onRetry={load} />
        )}

        {readOnly && (
          <div role="status" className="fh-build-banner is-warn">
            <span>Limited roster. Membership is verified, but names, email and management actions need workspace setup.</span>
            <button type="button" className="fh-build-banner__cta" onClick={() => { void load() }}>Retry full roster</button>
          </div>
        )}

        {!error && <section className="fh-build-content-grid fh-build-content-grid--clients">
          <section className="fh-build-card fh-build-table">
            <header className="fh-build-card-head">
              <div className="fh-build-eyebrow">Active members{!loading && !error ? ` · ${members.length}` : ''}</div>
            </header>

            <div className="fh-build-table__head is-team">
              <span>Name</span>
              <span>Email</span>
              <span>Role</span>
              <span>Rate</span>
              <span>Joined</span>
              <span />
            </div>

            {/* As many placeholder rows as the roster held last time, each
                the height of a member row, so what sits under the list
                does not move when the names land (states-15). */}
            {loading && <SkeletonRows rows={lastCount(orgId)} label="Loading team" className="fh-team-loading" />}
            {!loading && error && (
              <div className="fh-build-table__empty">Roster unavailable. Team membership could not be checked.</div>
            )}
            {!loading && !error && members.length === 0 && (
              <div className="fh-build-table__empty">No active members yet.</div>
            )}
            {!loading && !error && members.map((m) => (
              <MemberRow
                key={m.id}
                member={m}
                callerRole={role}
                canManage={canManageTeam && !readOnly}
                onChanged={load}
              />
            ))}
          </section>

          <aside className="fh-build-rail fh-build-rail--page">
            <section className="fh-build-rail-card">
              <div className="fh-build-eyebrow">Pending invites{!loading && !error && invitesAvailable ? ` · ${invites.length}` : ''}</div>
              {loading || error || !invitesAvailable ? (
                <>
                  <strong>{loading ? 'Loading' : 'Unavailable'}</strong>
                  <span>{loading ? 'Checking invitations' : 'Invitation status could not be checked'}</span>
                </>
              ) : invites.length === 0 ? (
                <>
                  <strong>None</strong>
                  <span>No outstanding invitations</span>
                </>
              ) : (
                <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {invites.map((inv) => (
                    <div key={inv.id} className="fh-build-invite-row">
                      <div className="fh-build-invite-row__main">
                        <span className="fh-build-invite-row__email" title={inv.email}>{inv.email}</span>
                        <span className="fh-build-invite-row__meta">
                          <span style={{ textTransform: 'capitalize' }}>{inv.role}</span>
                          {' · '}exp {fmtExpires(inv.expires_at)}
                        </span>
                      </div>
                      {canManageTeam && !readOnly && (
                        <button
                          type="button"
                          className="fh-build-icon-action is-danger"
                          aria-label="Revoke invite"
                          title="Revoke invite"
                          onClick={async () => {
                            try {
                              await orgInviteRevoke(inv.id)
                              toastSuccess('Invite revoked')
                              load()
                            } catch (e: any) {
                              toastError('Revoke failed', plainError(e, 'The invite was not cancelled. Try again.'))
                            }
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Customer facing copy only, this rail used to show the
                internal sprint plan ("Phase B", "ship in /crew next")
                and raw route paths (UI audit #19). */}
            <section className="fh-build-rail-card">
              <div className="fh-build-eyebrow">Crew portal</div>
              <strong data-empty>For your crew</strong>
              <span>Crew members sign in to see their own schedule, clock in and out, and check tasks.</span>
            </section>

            <section className="fh-build-rail-card">
              <div className="fh-build-eyebrow">Subs / vendors</div>
              <strong data-empty>Tracked separately</strong>
              <span>Occasional vendors and subcontractors have their own page. This page is your recurring team.</span>
              <button type="button" className="fh-build-rail-card__action" onClick={() => navigate('/subs')}>
                Open subs <ChevronRight size={13} />
              </button>
            </section>
          </aside>
        </section>}
      </div>

    </div>
  )
}

function roleTone(role: OrgRole): 'good' | 'warn' | 'neutral' {
  if (role === 'owner' || role === 'admin') return 'good'
  if (role === 'manager' || role === 'foreman') return 'warn'
  return 'neutral'
}

const ROLE_TIER: Record<string, number> = { crew: 0, foreman: 1, manager: 2, admin: 3, owner: 4 }

const roleName = (role: string) => (role ? role[0].toUpperCase() + role.slice(1) : role)

/* One member: who they are, then what the caller may change. Role (to a
   tier below yours), hourly rate and remove show only when the caller can
   manage the team AND outranks the member, mirroring the server guards in
   org-member-role, org-member-rate and org-member-remove.

   One row, two shapes (the Team rules in global.css): from 1280 px a table
   line with Name, Email, Role, Rate, Joined and remove each in its own
   column; under that a card with the name and email on full lines and the
   controls beneath, so a phone always says whose row it is. */
function MemberRow({ member, callerRole, canManage, onChanged }: {
  member: OrgMember
  callerRole: OrgRole | null
  canManage: boolean
  onChanged: () => void
}) {
  // Removing a member takes a second tap on the same button (D57).
  const removeTap = useSecondTap()
  const [busy, setBusy] = useState(false)
  const [rate, setRate] = useState(member.default_hourly_rate != null ? String(member.default_hourly_rate) : '')
  const who = member.name || member.email || 'member'
  const joined = fmtJoined(member.joined_at).trim()

  async function saveRate() {
    const trimmed = rate.trim()
    const next = trimmed === '' ? null : Number(trimmed)
    // No-op if unchanged.
    const current = member.default_hourly_rate ?? null
    if ((next ?? null) === current) return
    if (next != null && (!Number.isFinite(next) || next < 0)) {
      toastError('Invalid rate', 'Enter a number ≥ 0, or clear it.')
      setRate(current != null ? String(current) : '')
      return
    }
    setBusy(true)
    try {
      await orgMemberRate(member.user_id, next)
      toastSuccess('Rate saved', `${member.name || member.email || 'Member'} · ${next != null ? '$' + next + '/hr' : 'cleared'}`)
      onChanged?.()
    } catch (e: any) {
      toastError("Couldn't save rate", plainError(e, 'The rate was not saved. Try again.'))
      // The server rejected it (e.g. rate ≥ 10000), snap the field back
      // to the member's real rate so the screen doesn't read as if the
      // rejected value was saved.
      setRate(current != null ? String(current) : '')
    } finally { setBusy(false) }
  }
  const callerTier = ROLE_TIER[callerRole || ''] ?? 0
  const targetTier = ROLE_TIER[member.role] ?? 0
  const manageable = canManage && !member.is_self && targetTier < callerTier
  const roleOptions = ORG_ROLES.filter((r) => (ROLE_TIER[r] ?? 0) < callerTier)

  async function changeRole(next: OrgRole) {
    if (busy || next === member.role) return
    setBusy(true)
    try {
      await orgMemberRole(member.user_id, next)
      toastSuccess('Role updated', `${member.name || member.email || 'Member'} → ${next}`)
      onChanged?.()
    } catch (e: any) {
      toastError("Couldn't change role", plainError(e, 'The role was not changed. Try again.'))
    } finally { setBusy(false) }
  }

  async function remove() {
    if (busy) return
    setBusy(true)
    try {
      await orgMemberRemove(member.user_id)
      toastSuccess('Member removed', member.name || member.email || '')
      onChanged?.()
    } catch (e: any) {
      toastError("Couldn't remove member", plainError(e, 'This person is still on the team. Try again.'))
    } finally { setBusy(false) }
  }

  return (
    <div className={`fh-build-table__row is-team${manageable ? ' is-manageable' : ''}${removeTap.armed ? ' is-removing' : ''}`}>
      <span className="fh-team-name">
        <strong>{member.name || (member.is_self ? 'You' : 'No name yet')}</strong>
        {member.is_self && member.name && <Eyebrow tone="gold">You</Eyebrow>}
      </span>
      <span className="fh-team-email">{member.email || ''}</span>
      <span className="fh-team-role">
        {manageable ? (
          <select
            value={member.role}
            disabled={busy}
            onChange={(e) => changeRole(e.target.value as OrgRole)}
            className="fh-build-select"
            aria-label={`Role for ${who}`}
          >
            <option value={member.role}>{roleName(member.role)}</option>
            {roleOptions.filter((r) => r !== member.role).map((r) => (
              <option key={r} value={r}>{roleName(r)}</option>
            ))}
          </select>
        ) : (
          <span className={`fh-build-dot is-${roleTone(member.role)}`}>{roleName(member.role)}</span>
        )}
      </span>
      <span className="fh-team-rate">
        {manageable ? (
          <label title="Crew hourly rate, used for job labor cost">
            <span aria-hidden="true">$</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={rate}
              disabled={busy}
              onChange={(e) => setRate(e.target.value)}
              onBlur={saveRate}
              onKeyDown={(e) => { if (e.key === 'Enter') { (e.target as HTMLInputElement).blur() } }}
              placeholder="0.00"
              aria-label={`Hourly rate for ${who}`}
              className="fh-build-select"
            />
            <span aria-hidden="true">/hr</span>
          </label>
        ) : member.default_hourly_rate != null ? (
          <span>${member.default_hourly_rate}/hr</span>
        ) : null}
      </span>
      <span className="fh-team-joined fh-build-rel">
        {joined && <><span className="fh-team-joined__label">Joined </span>{joined}</>}
      </span>
      <span className="fh-team-remove">
        {manageable && (
          <button
            type="button"
            onClick={() => { if (!busy) removeTap.tap(() => { void remove() }) }}
            disabled={busy}
            aria-label={removeTap.armed ? 'Tap again to remove' : 'Remove member'}
            title={removeTap.armed ? `Tap again to remove ${who}. They lose access immediately.` : `Remove ${who}`}
          >
            <Trash2 size={16} aria-hidden="true" />
            {removeTap.armed && <span>Tap again to remove</span>}
          </button>
        )}
      </span>
    </div>
  )
}
