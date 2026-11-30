// SubPortal, /sub-portal.
//
// Landing for subcontractors / accepted partners. Phase D pass 2:
//   - Invitations list (read-only, direct fh_job_partners query)
//   - Sub profile section (read + edit via /api/sub-profile-update)
//   - Document uploads (COI / W9 / License) via signed-upload-URL
//
// Deliberately NO payment history here: fh_payments rows are the GC's
// client receipts, not money paid to the sub, showing them here both
// mis-stated the sub's income and leaked the GC's revenue.
//
// One round trip via /api/sub-portal-context returns profiles,
// invites, and jobs together. Document uploads go through
// a sign + PUT + confirm dance; profile metadata writes go through
// the update endpoint so the same insurance info propagates to every
// GC that has this sub on file.

import DeleteAccountRow from '../components/DeleteAccount.tsx'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Bell, MapPin, Search, ChevronRight, ShieldCheck, Briefcase,
  AlertTriangle, Mail, Edit2, Upload, Check, X, FileText, LogOut,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { useNavAccess } from '../lib/useNavAccess.ts'
import {
  mergedProfile, subPortalContext, subUploadDoc, subDocSignedUrl,
  type SubPortalContext, type DocKind,
} from '../lib/subApi.ts'
import { toastSuccess, toastError } from '../lib/toast.ts'
import { parseDateOnly } from '../lib/dates.ts'
import MiniMetric from '../components/MiniMetric.tsx'
import DataErrorState from '../components/DataErrorState.tsx'
import { Eyebrow } from '../components/v3'
import PaletteKeyCap, { paletteShortcut } from '../components/desktop/PaletteKeyCap.tsx'
import { plainError } from '../lib/serviceErrors.ts'

// Toast words for each document kind; acronyms stay in capitals.
const DOC_KIND_LABEL: Record<DocKind, string> = { coi: 'COI', w9: 'W9', license: 'License' }

// Insurance expiry is a date only column, so parse it as a local calendar
// date. new Date('2026-12-31') is UTC midnight, the day before in the US.
function fmtDate(iso: string | null): string {
  const d = parseDateOnly(iso)
  if (!d) return '\u2003'
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function stageTone(stage: string | null): 'good' | 'warn' | 'bad' | 'neutral' {
  const s = String(stage || '').toLowerCase()
  if (s === 'job' || s === 'closed') return 'good'
  if (s === 'invoice' || s === 'quote' || s === 'lead') return 'warn'
  if (s === 'lost') return 'bad'
  return 'neutral'
}

function stageLabel(stage: string | null): string {
  const s = String(stage || '').toLowerCase()
  switch (s) {
    case 'lead':    return 'Lead'
    case 'quote':   return 'Quoting'
    case 'job':     return 'Active'
    case 'invoice': return 'Invoicing'
    case 'closed':  return 'Completed'
    case 'lost':    return 'Lost'
    default:        return stage || '\u2003'
  }
}

function insuranceStatus(iso: string | null): { label: string; tone: 'good' | 'warn' | 'bad' | 'neutral' } {
  if (!iso) return { label: 'Not on file', tone: 'neutral' }
  const expires = parseDateOnly(iso)
  if (!expires) return { label: 'Unknown', tone: 'neutral' }
  // Whole days from the start of today, so a policy stays current through
  // its expiry date.
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const days = Math.round((expires.getTime() - today.getTime()) / 86_400_000)
  if (days < 0) return { label: 'Expired', tone: 'bad' }
  if (days < 30) return { label: 'Expires soon', tone: 'warn' }
  return { label: 'Current', tone: 'good' }
}

export default function SubPortal() {
  const navigate = useNavigate()
  const { user, signOut } = useAuth()
  const { loading: memLoading, orgId } = useMembership()
  // Without a company role the sub portal is the only screen this person
  // can open (dead-ends-2): no search, activity or job links that bounce
  // straight back here.
  const { canSee } = useNavAccess()
  const canOpenJobs = canSee('/jobs')

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [ctx, setCtx] = useState<SubPortalContext | null>(null)
  const [uploading, setUploading] = useState<DocKind | null>(null)

  const load = useCallback(async () => {
    if (!user) return
    setLoading(true)
    setError(null)
    try {
      const res = await subPortalContext()
      setCtx(res)
    } catch (e: any) {
      // A 404 here just means no partner records exist for this account
      // yet; anything else is worded by plainError.
      setError(
        Number(e?.status) === 404
          ? 'No partner records yet. When a contractor adds you to a job, it shows up here.'
          : plainError(e, 'Could not load portal data. Check your connection and retry.')
      )
    } finally {
      setLoading(false)
    }
  }, [user])

  useEffect(() => { if (!memLoading) load() }, [memLoading, load])

  const profile = useMemo(() => mergedProfile(ctx?.matched_profiles || []), [ctx])
  const partners = useMemo(() => ctx?.accepted_partners || [], [ctx?.accepted_partners])
  const jobs = useMemo(() => ctx?.linked_jobs || {}, [ctx?.linked_jobs])

  // No payment figures in the portal: fh_payments rows are the GC's
  // client receipts, not money paid to the sub. The old "Paid YTD" KPI
  // summed the GC's revenue on shared jobs, wrong for the sub AND a
  // leak of the GC's financials. The server no longer returns them.
  const stats = useMemo(() => {
    const active = partners.filter((p) => {
      const s = String(jobs[p.job_id]?.stage || '').toLowerCase()
      return s === 'job' || s === 'invoice'
    }).length
    const completed = partners.filter((p) => String(jobs[p.job_id]?.stage || '').toLowerCase() === 'closed').length
    const trades = Array.from(new Set(partners.map((p) => p.partner_role || '').filter(Boolean)))
    return { active, completed, total: partners.length, trades }
  }, [partners, jobs])

  async function handleUpload(kind: DocKind, file: File | null) {
    if (!file) return
    setUploading(kind)
    try {
      await subUploadDoc(file, kind)
      toastSuccess(`${DOC_KIND_LABEL[kind]} uploaded`)
      await load()
    } catch (e: any) {
      toastError('Upload failed', plainError(e, 'Try again.'))
    } finally {
      setUploading(null)
    }
  }

  const ins = insuranceStatus(profile?.insurance_expires_on || null)

  return (
    <div className="fh-build-page" data-build-screen="SubPortal" data-build-route="/sub-portal">
      <header className="fh-build-topbar fh-build-topbar--no-cta">
        {canSee('/search') && (
          <button
            type="button"
            className="fh-build-search"
            onClick={() => window.dispatchEvent(new CustomEvent('fh:open-palette'))}
            aria-label="Open command palette"
            aria-keyshortcuts={paletteShortcut().combo}
          >
            <Search size={14} />
            <span>Search…</span>
            <PaletteKeyCap />
          </button>
        )}
        <div className="fh-build-topbar__meta">
          <span>{user?.email || 'Sub portal'}</span>
          <span className="fh-build-vline" />
          <span style={{ opacity: 0.6 }}>Partner workspace</span>
        </div>
        {canSee('/activity') && (
          <button
            className="fh-build-icon-btn"
            type="button"
            onClick={() => navigate('/activity')}
            aria-label="Open activity"
            title="Activity"
          >
            <Bell size={16} />
          </button>
        )}
      </header>

      <div className="fh-build-main">
        <section className="fh-build-hero-row fh-build-hero-row--page">
          <div>
            <div className="fh-build-good">Sub portal</div>
            <h1 className="fh-build-title">Your jobs.</h1>
          </div>

          <div className="fh-build-focus">
            <div className="fh-build-eyebrow">Signed in as</div>
            <p style={{ fontSize: 14, fontWeight: 700, color: 'var(--v3-text)', margin: '8px 0 4px', wordBreak: 'break-all' }}>
              {user?.email || '\u2003'}
            </p>
            <p>
              {orgId
                ? 'You also belong to a company. Open Today or Jobs from the menu for its work.'
                : 'Manage your insurance, W9, and payments across every contractor that has you on file.'}
            </p>
            {/* The workspace menu, which holds Sign out, is not open to a
                person with no company role, so Sign out lives here too. */}
            <button
              type="button"
              className="fh-build-secondary-btn"
              onClick={async () => {
                await signOut()
                navigate('/login', { replace: true })
              }}
            >
              <LogOut size={12} aria-hidden="true" style={{ marginRight: 4 }} />
              Sign out
            </button>
            <DeleteAccountRow onDone={async () => {
              await signOut()
              navigate('/login', { replace: true })
            }} />
          </div>

          <div className="fh-build-mini-grid">
            <MiniMetric label="Active jobs" value={String(stats.active)} accent />
            <MiniMetric label="Completed" value={String(stats.completed)} />
            <MiniMetric label="All time jobs" value={String(stats.total)} />
            <MiniMetric
              label="Insurance"
              value={ins.label}
              tone={ins.tone === 'bad' ? 'bad' : ins.tone === 'warn' ? 'warn' : undefined}
            />
          </div>
        </section>

        {error && (
          <div className="fh-build-banner is-warn">
            <AlertTriangle size={14} />
            <span>{error}</span>
            <button type="button" className="fh-build-banner__cta" onClick={load} style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer' }}>Retry →</button>
          </div>
        )}

        {loading && (
          <div className="fh-build-table__empty">Loading your portal…</div>
        )}

        {!loading && !error && (
          <section className="fh-build-content-grid fh-build-content-grid--jobs">

            {/* MAIN, invitations + payments + profile */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>

              {/* Profile + docs */}
              <section className="fh-build-card">
                <header className="fh-build-card-head">
                  <div className="fh-build-eyebrow">
                    <ShieldCheck size={11} style={{ display: 'inline', marginRight: 6, verticalAlign: '-1px' }} />
                    Your profile
                  </div>
                  {profile && (
                    <button type="button" onClick={() => navigate('/sub-portal/profile')}>
                      <Edit2 size={11} aria-hidden="true" style={{ marginRight: 4 }} />
                      Edit
                    </button>
                  )}
                </header>

                {!profile ? (
                  <div style={{ padding: '8px 24px 24px' }}>
                    <DataErrorState
                      compact
                      title="No contractor profile yet"
                      message="Accept a job invite from a contractor who has you on file, and your profile shows up here for insurance, tax info, and payment details."
                    />
                  </div>
                ) : (
                  <div style={{ padding: '8px 24px 24px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <ProfileRow label="Name on file" value={profile.name || '\u2003'} muted />
                    <ProfileRow label="Company" value={profile.company || '\u2003'} muted />
                    <ProfileRow label="Phone" value={profile.phone || '\u2003'} />
                    <ProfileRow label="Address" value={profile.address || '\u2003'} />
                    <ProfileRow label="EIN" value={profile.ein || '\u2003'} />
                    <ProfileRow
                      label="Insurance carrier"
                      value={profile.insurance_carrier || 'Not provided'}
                      tone={profile.insurance_carrier ? undefined : 'warn'}
                    />
                    <ProfileRow
                      label="Insurance policy #"
                      value={profile.insurance_policy || '\u2003'}
                    />
                    <ProfileRow
                      label="Insurance expires"
                      value={profile.insurance_expires_on ? fmtDate(profile.insurance_expires_on) : 'Not on file'}
                      tone={ins.tone === 'bad' ? 'bad' : ins.tone === 'warn' ? 'warn' : undefined}
                    />
                    <ProfileRow label="License #" value={profile.license_number || '\u2003'} />
                    <ProfileRow label="Payment method" value={profile.payment_method || '\u2003'} />
                    <ProfileRow label="Payment handle" value={profile.payment_handle || '\u2003'} />

                    <div style={{ borderTop: '1px solid var(--v3-glass-tint-2)', paddingTop: 12, marginTop: 4 }}>
                      <div className="fh-build-eyebrow" style={{ marginBottom: 10 }}>Documents</div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
                        <DocSlot
                          kind="coi"
                          label="Certificate of insurance"
                          path={profile.coi_path}
                          uploading={uploading === 'coi'}
                          onUpload={(f) => handleUpload('coi', f)}
                        />
                        <DocSlot
                          kind="w9"
                          label="W9 tax form"
                          path={profile.w9_path}
                          uploading={uploading === 'w9'}
                          onUpload={(f) => handleUpload('w9', f)}
                        />
                        <DocSlot
                          kind="license"
                          label="License"
                          path={profile.license_path}
                          uploading={uploading === 'license'}
                          onUpload={(f) => handleUpload('license', f)}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* Invitations */}
              <section className="fh-build-card fh-build-table">
                <header className="fh-build-card-head">
                  <div className="fh-build-eyebrow">
                    <Briefcase size={11} style={{ display: 'inline', marginRight: 6, verticalAlign: '-1px' }} />
                    Active invitations · {partners.length}
                  </div>
                </header>

                {partners.length === 0 ? (
                  <div className="fh-build-table__empty">No accepted invites yet. When a GC invites you, the link goes to <strong style={{ color: 'var(--v3-text)' }}>{user?.email || 'your email'}</strong>.</div>
                ) : (
                  <>
                    <div className="fh-build-table__head is-subportal">
                      <span>Job</span>
                      <span>Address</span>
                      <span>Role</span>
                      <span>Stage</span>
                      <span>Accepted</span>
                      <span />
                    </div>
                    {partners.map((p) => {
                      const j = jobs[p.job_id]
                      const cells = (
                        <>
                          <strong className="fh-build-truncate" title={j?.name || ''}>{j?.name || 'Untitled job'}</strong>
                          <span className="fh-build-truncate fh-build-rel" title={j?.address || ''}>
                            {j?.address ? <><MapPin size={11} style={{ display: 'inline', marginRight: 4, verticalAlign: '-1px' }} />{j.address}</> : '\u2003'}
                          </span>
                          <span className="fh-build-rel" style={{ textTransform: 'capitalize' }}>
                            {p.partner_role || 'Partner'}
                          </span>
                          <span>
                            <span className={`fh-build-dot is-${stageTone(j?.stage || null)}`}>
                              {stageLabel(j?.stage || null)}
                            </span>
                          </span>
                          <span className="fh-build-rel">{fmtDate(p.accepted_at)}</span>
                        </>
                      )
                      // The job is the contractor's. Someone with a company
                      // role opens it; anyone else reads the row as it is.
                      return canOpenJobs ? (
                        <button
                          key={p.id}
                          type="button"
                          className="fh-build-table__row is-subportal"
                          onClick={() => navigate(`/jobs/${p.job_id}`)}
                        >
                          {cells}
                          <ChevronRight size={13} color="var(--v3-text-faint)" />
                        </button>
                      ) : (
                        <div key={p.id} className="fh-build-table__row is-subportal" style={{ cursor: 'default' }}>
                          {cells}
                          <span />
                        </div>
                      )
                    })}
                  </>
                )}
              </section>

            </div>

            {/* RAIL, quick links + help */}
            <aside className="fh-build-rail fh-build-rail--page">
              <section className="fh-build-rail-card">
                <div className="fh-build-eyebrow">Trades on file</div>
                {stats.trades.length === 0 ? (
                  <span>No trade tags on your accepted invites.</span>
                ) : (
                  <ul className="fh-build-rail-list" style={{ marginTop: 10 }}>
                    {stats.trades.slice(0, 6).map((t) => (
                      <li key={t} style={{ gridTemplateColumns: '1fr' }}>
                        <span className="fh-build-rail-list__title" style={{ textTransform: 'capitalize' }}>{t}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="fh-build-rail-card">
                <div className="fh-build-eyebrow">Insurance</div>
                <strong style={{ color: ins.tone === 'bad' ? 'var(--v3-danger-text)' : ins.tone === 'warn' ? 'var(--v3-primary-text)' : ins.tone === 'good' ? 'var(--v3-success-text)' : undefined }}>
                  {ins.label}
                </strong>
                <span>
                  {profile?.insurance_expires_on
                    ? `Expires ${fmtDate(profile.insurance_expires_on)}`
                    : 'Add expiry + COI to keep contractors current.'}
                </span>
                {profile && (
                  <button type="button" className="fh-build-rail-card__action" onClick={() => navigate('/sub-portal/profile')}>
                    Update <ChevronRight size={13} />
                  </button>
                )}
              </section>

              <section className="fh-build-rail-card">
                <div className="fh-build-eyebrow">Need help?</div>
                <a
                  href="mailto:support@fieldhorse.com"
                  className="fh-build-rail-card__action"
                  style={{ textDecoration: 'none' }}
                >
                  <Mail size={13} aria-hidden="true" /> Contact support
                </a>
                <span style={{ display: 'block', marginTop: 6 }}>
                  For invitation issues, contact the GC who sent the invite.
                </span>
              </section>
            </aside>
          </section>
        )}
      </div>

    </div>
  )
}

function ProfileRow({ label, value, tone, muted }: { label: string; value: string; tone?: 'warn' | 'bad'; muted?: boolean }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(110px, 180px) minmax(0, 1fr)', gap: 12, alignItems: 'baseline' }}>
      <Eyebrow>
        {label}
      </Eyebrow>
      <span style={{
        fontSize: 14,
        color: muted ? 'var(--v3-text-muted)' : tone === 'bad' ? 'var(--v3-danger-text)' : tone === 'warn' ? 'var(--v3-primary-text)' : 'var(--v3-text)',
        wordBreak: 'break-word',
      }}>
        {value}
      </span>
    </div>
  )
}

function DocSlot({ kind, label, path, uploading, onUpload }: {
  kind: DocKind
  label: string
  path: string | null
  uploading: boolean
  onUpload: (f: File | null) => void
}) {
  const ref = useRef<HTMLInputElement | null>(null)
  const [opening, setOpening] = useState(false)

  async function viewDoc() {
    if (!path) return
    setOpening(true)
    try {
      const url = await subDocSignedUrl(path, 600)
      if (url) window.open(url, '_blank', 'noopener,noreferrer')
      else toastError("Couldn't open document")
    } finally {
      setOpening(false)
    }
  }

  return (
    <div
      style={{
        position: 'relative',
        padding: 12,
        borderRadius: 10,
        background: path
          ? 'color-mix(in srgb, var(--v3-primary, #C9963A) 8%, transparent)'
          : 'var(--v3-glass-tint)',
        border: path
          ? '1px solid color-mix(in srgb, var(--v3-primary, #C9963A) 28%, transparent)'
          : '1px solid var(--v3-border-mid)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <FileText size={14} aria-hidden="true" style={{ color: path ? 'var(--v3-primary-text)' : 'var(--v3-text-muted)' }} />
        <strong style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0, color: 'var(--v3-text)' }}>
          {label}
        </strong>
      </div>
      <div style={{ fontSize: 12, color: path ? 'var(--v3-success-text)' : 'var(--v3-text-muted)', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
        {path ? <><Check size={12} aria-hidden="true" /> On file</> : 'Not uploaded'}
      </div>
      <input
        ref={ref}
        type="file"
        accept="application/pdf,image/jpeg,image/png"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0] || null
          // Reset so choosing the same file again after a failure still fires.
          e.target.value = ''
          onUpload(file)
        }}
      />
      <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
        <button
          type="button"
          onClick={() => ref.current?.click()}
          disabled={uploading}
          className="fh-build-secondary-btn"
          style={{ flex: 1, justifyContent: 'center' }}
        >
          <Upload size={11} aria-hidden="true" style={{ marginRight: 4 }} />
          {uploading ? 'Uploading…' : path ? 'Replace' : 'Upload'}
        </button>
        {path && (
          <button
            type="button"
            onClick={viewDoc}
            disabled={opening}
            className="fh-build-secondary-btn"
          >
            {opening ? '…' : 'View'}
          </button>
        )}
      </div>
    </div>
  )
}
