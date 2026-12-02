import { useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../contexts/AuthContext.tsx'
import { useProfile } from '../contexts/ProfileContext.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { toastSuccess, toastError } from '../lib/toast.ts'
import { hapticTap, hapticMedium, hapticSuccess } from '../lib/haptics.ts'
import { supabase } from '../lib/supabase.ts'
import { seedDemoData } from '../lib/demoSeed.ts'
import SetupProgress from '../components/experience/SetupProgress.tsx'
import BrandMark from '../components/experience/BrandMark.tsx'
import LogoUploader from '../components/LogoUploader.tsx'
import AuthShell from './auth/AuthShell.tsx'
import { Button } from '../components/fh'
import { plainError } from '../lib/serviceErrors.ts'

const SERVICES = [
  {
    key: 'concrete',
    label: 'Concrete',
    code: '01·CONC',
    glyph: (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <rect x="4" y="10" width="24" height="14" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <circle cx="10" cy="16" r="1" fill="currentColor" />
        <circle cx="16" cy="20" r="1" fill="currentColor" />
        <circle cx="22" cy="14" r="1" fill="currentColor" />
        <circle cx="14" cy="14" r="1" fill="currentColor" />
        <circle cx="20" cy="20" r="1" fill="currentColor" />
        <path d="M4 10 L16 4 L28 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      </svg>
    )
  },
  {
    key: 'framing',
    label: 'Framing',
    code: '02·FRM',
    glyph: (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <rect x="5" y="5" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <line x1="11" y1="5" x2="11" y2="27" stroke="currentColor" strokeWidth="1.4" />
        <line x1="16" y1="5" x2="16" y2="27" stroke="currentColor" strokeWidth="1.4" />
        <line x1="21" y1="5" x2="21" y2="27" stroke="currentColor" strokeWidth="1.4" />
        <line x1="5" y1="16" x2="27" y2="16" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    )
  },
  {
    key: 'roofing',
    label: 'Roofing',
    code: '03·ROOF',
    glyph: (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path d="M3 18 L16 6 L29 18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
        <path d="M6 18 L6 26 L26 26 L26 18" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <path d="M14 26 L14 20 L18 20 L18 26" fill="none" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    )
  },
  {
    key: 'electrical',
    label: 'Electrical',
    code: '04·ELEC',
    glyph: (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path d="M18 3 L8 18 L15 18 L13 29 L24 13 L17 13 Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      </svg>
    )
  },
  {
    key: 'plumbing',
    label: 'Plumbing',
    code: '05·PLMB',
    glyph: (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path d="M4 10 L14 10 Q18 10 18 14 L18 22 Q18 26 22 26 L28 26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="2" y="7" width="4" height="6" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <rect x="26" y="23" width="4" height="6" fill="none" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    )
  },
  {
    key: 'hvac',
    label: 'HVAC',
    code: '06·HVAC',
    glyph: (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <rect x="5" y="7" width="22" height="18" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <line x1="8" y1="12" x2="24" y2="12" stroke="currentColor" strokeWidth="1.3" />
        <line x1="8" y1="16" x2="24" y2="16" stroke="currentColor" strokeWidth="1.3" />
        <line x1="8" y1="20" x2="24" y2="20" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    )
  },
  {
    key: 'drywall',
    label: 'Drywall',
    code: '07·DRY',
    glyph: (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <rect x="5" y="5" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <line x1="16" y1="5" x2="16" y2="27" stroke="currentColor" strokeWidth="1.3" strokeDasharray="2,2" />
        <path d="M 20 13 L 22 15 L 20 17" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M 12 13 L 10 15 L 12 17" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  },
  {
    key: 'paint',
    label: 'Paint',
    code: '08·PNT',
    glyph: (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path d="M20 4 L26 10 L14 22 L8 22 L8 16 Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        <path d="M8 22 L5 28" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M14 22 L11 28" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    )
  },
  {
    key: 'tile',
    label: 'Tile',
    code: '09·TILE',
    glyph: (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <rect x="5" y="5" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <line x1="12.3" y1="5" x2="12.3" y2="27" stroke="currentColor" strokeWidth="1.3" />
        <line x1="19.6" y1="5" x2="19.6" y2="27" stroke="currentColor" strokeWidth="1.3" />
        <line x1="5" y1="12.3" x2="27" y2="12.3" stroke="currentColor" strokeWidth="1.3" />
        <line x1="5" y1="19.6" x2="27" y2="19.6" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    )
  },
  {
    key: 'landscaping',
    label: 'Landscaping',
    code: '10·LAND',
    glyph: (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path d="M16 4 L10 13 L13 13 L8 21 L14 21 L13 25 L19 25 L18 21 L24 21 L19 13 L22 13 Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <line x1="16" y1="25" x2="16" y2="28" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <line x1="4" y1="28" x2="28" y2="28" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    )
  },
  {
    key: 'excavation',
    label: 'Excavation',
    code: '11·EXCA',
    glyph: (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path d="M4 22 L10 22 L10 17 L17 17 L17 22 L28 22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="19" y="10" width="6" height="5" rx="0.5" transform="rotate(-15 22 12.5)" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <line x1="17" y1="17" x2="20" y2="13" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="12" cy="25" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <circle cx="22" cy="25" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    )
  },
  {
    key: 'insulation',
    label: 'Insulation',
    code: '12·INSL',
    glyph: (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path d="M4 10 Q8 6 12 10 T 20 10 T 28 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M4 16 Q8 12 12 16 T 20 16 T 28 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M4 22 Q8 18 12 22 T 20 22 T 28 22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    )
  }
]

export default function Onboarding() {
  const { user, signOut } = useAuth()
  const { profile, loading, isOnboarded, upsertProfile } = useProfile()
  const { memberships, loading: membershipLoading, refresh: refreshMembership } = useMembership()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  // The org the samples went into, so a retry after a failed profile save
  // never adds a second set.
  const seededOrgRef = useRef<string | null>(null)

  // Onboarding is for fresh signups. Never read from an existing profile :
  // those values belong to a different session/user and leak if prefilled.
  const [companyName, setCompanyName] = useState('')
  const [services, setServices] = useState<any[]>([])
  const [coords, setCoords] = useState<any>(null)
  const [locStatus, setLocStatus] = useState('idle') // idle | requesting | ok | error
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fullName, setFullName] = useState('')

  const canSubmit = useMemo(
    () => companyName.trim().length >= 2 && services.length >= 1,
    [companyName, services]
  )

  // Straight after Create account, on a weak signal: paint the same
  // loading stage the sign in screens use, never a blank white page.
  if (loading || membershipLoading) return <AuthShell labelledBy="fh-onboarding-title" loading />
  if (isOnboarded) return <Navigate to="/" replace />

  // An invited teammate (any membership that is not an owner's) already
  // has a company: the one that invited them. Setting up shop would make
  // them a company of their own, or seed sample jobs into the
  // employer's book, so they only get a short welcome. Memberships come
  // newest first, so this is the team they joined most recently.
  const joinedTeam = memberships.find((m) => m.role !== 'owner')
  const isInvitee = Boolean(joinedTeam)

  function toggleService(key: any) {
    setServices((prev) => (prev.includes(key) ? prev.filter((s) => s !== key) : [...prev, key]))
  }

  function requestLocation() {
    if (!('geolocation' in navigator)) {
      setLocStatus('error')
      return
    }
    setLocStatus('requesting')
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lon: pos.coords.longitude })
        setLocStatus('ok')
      },
      () => setLocStatus('error'),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60 * 60 * 1000 }
    )
  }

  // Start with sample data adds the samples BEFORE the profile is marked
  // onboarded. Marking it onboarded swaps this screen for Today at once,
  // and Today reads the day the moment it mounts: seeded after that, the
  // person landed on "Clear day. Nothing on the schedule." under a note
  // that said the samples were in (first-impression-1). Settings, Remove
  // sample data is the undo.
  async function finish({ withSeed }: any) {
    if (!canSubmit || busy || isInvitee) return
    setBusy(true)
    setError('')
    // Create the caller's org + owner membership first (idempotent RPC).
    // Every downstream insert depends on it: fh_set_org_id stamps rows
    // from org_members, and Home routes members-without-an-org to the
    // sub portal. Without this, a brand-new signup dead-ends. When the
    // caller already belongs to an org it returns that org instead;
    // seedDemoData checks the caller owns it before adding anything.
    const { data: ownOrgId, error: orgErr } = await supabase.rpc('create_own_org', {
      p_name: companyName.trim()
    })
    if (orgErr || !ownOrgId) {
      setBusy(false)
      setError(plainError(orgErr, 'Your workspace was not made yet. Try again.', { kept: true, lead: true }))
      return
    }
    // Membership context fetched before the org existed, refresh it so
    // Home sees the new owner role instead of bouncing to /sub-portal.
    await refreshMembership()
    let seeded = false
    if (withSeed && user?.id && seededOrgRef.current !== ownOrgId) {
      try {
        await seedDemoData(supabase, user.id, ownOrgId)
        seededOrgRef.current = ownOrgId
        seeded = true
      } catch (ex: any) {
        // Don't block the user, they still have a clean account, just no demo
        toastError("Couldn't add the sample data", plainError(ex, 'Your workspace is ready without the samples.'))
      }
    } else if (withSeed && seededOrgRef.current === ownOrgId) {
      seeded = true
    }
    // Nothing read before the samples went in may be served from the
    // cache on Today.
    await queryClient.invalidateQueries()
    // Persist trade LABELS ('Concrete'), not the picker's internal keys
    // ('concrete'), Settings and every other reader canonicalize
    // against the label vocabulary, so key-cased values were silently
    // dropped and Settings showed 0 services after onboarding picked 2.
    const serviceLabels = services.map(
      (k: any) => SERVICES.find((s) => s.key === k)?.label || k
    )
    const { error: profErr } = await upsertProfile({
      company_name: companyName.trim(),
      services: serviceLabels,
      location_lat: coords?.lat ?? null,
      location_lon: coords?.lon ?? null,
      onboarded_at: new Date().toISOString()
    })
    if (profErr) {
      setBusy(false)
      setError(plainError(profErr, 'Your company details did not save. Try again.', { kept: true, lead: true }))
      return
    }
    if (seeded) {
      hapticSuccess()
      toastSuccess('Sample data added', 'Look around with it. Remove it from Settings when you are ready.')
    } else if (!withSeed) {
      toastSuccess('Your workspace is ready')
    }
    setBusy(false)
    navigate('/', { replace: true })
  }

  async function onSubmit(e: any) {
    // Form's default submit (Enter key) seeds, matches the recommended path.
    e.preventDefault()
    finish({ withSeed: true })
  }

  async function finishInvitee(e: any) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    const name = fullName.trim()
    const { error: profErr } = await upsertProfile({
      ...(name ? { full_name: name } : {}),
      onboarded_at: new Date().toISOString()
    })
    setBusy(false)
    if (profErr) {
      setError(plainError(profErr, 'Your details did not save. Try again.', { kept: true, lead: true }))
      return
    }
    navigate('/', { replace: true })
  }

  async function handleSignOut() {
    await signOut()
    navigate('/login', { replace: true })
  }

  if (isInvitee) {
    return (
      <main className="fh-onb">
        <header className="fh-onb__top">
          <BrandMark />
        </header>

        <section className="fh-onb__hero" style={{ animationDelay: '40ms' }}>
          <p className="fh-onb__eyebrow">Welcome</p>
          <h1 className="fh-onb__title fh-font-serif" style={{ fontWeight: 400 }}>
            You're on<br />
            the team.
          </h1>
          <p className="fh-onb__lede">
            You joined {joinedTeam?.orgName || 'your team'}. Add your name so everyone knows who you are.
          </p>
        </section>

        <form className="fh-onb__form" onSubmit={finishInvitee} noValidate>
          <section className="fh-onb__section" style={{ animationDelay: '120ms' }}>
            <label className="fh-field">
              <span className="fh-field__label">Your name</span>
              <input
                className="fh-field__input"
                type="text"
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="First and last name"
                disabled={busy}
              />
            </label>
          </section>

          {error && (
            <p className="fh-auth__error" role="alert" style={{ marginTop: 'var(--space-4)' }}>
              {error}
            </p>
          )}

          <div className="fh-onb__cta" style={{ animationDelay: '200ms' }}>
            <button type="submit" className="fh-btn fh-btn--primary fh-onb__submit" disabled={busy}>
              {busy ? 'Saving…' : 'Continue'}
            </button>
            <p className="fh-onb__meta" style={{ marginTop: 14 }}>
              Signed in as <span>{user?.email}</span> ·{' '}
              <button type="button" className="fh-onb__link" onClick={handleSignOut}>
                sign out
              </button>
            </p>
          </div>
        </form>
      </main>
    )
  }

  return (
    <main className="fh-onb">
      <header className="fh-onb__top">
        <BrandMark />
        <div className="fh-onb__spec">
          <span className="fh-onb__spec-k">Setup</span>
        </div>
      </header>

      <section className="fh-onb__hero" style={{ animationDelay: '40ms' }}>
        <p className="fh-onb__eyebrow">Onboarding · three steps</p>
        <h1 className="fh-onb__title fh-font-serif" style={{ fontWeight: 400 }}>
          Set up<br />
          shop.
        </h1>
        <p className="fh-onb__lede">
          Your company. Your trades. Your next chapter.
        </p>
        {/* Plain words, not cockpit jargon, "COORDS PENDING · NO LOCK ·
            NEW OPERATOR" read like a video game to a contractor filling
            out a signup form. */}
        <p className="fh-hero-coord">
          {coords
            ? `${coords.lat.toFixed(4)}° N`
            : 'Location not set'}
          <span className="fh-hero-coord__dot">·</span>
          {coords ? `${coords.lon.toFixed(4)}° W` : 'optional'}
          <span className="fh-hero-coord__dot">·</span>
          {companyName || 'Your company'}
        </p>
      </section>

      <SetupProgress company={companyName.trim().length >= 2} services={services.length > 0} location={Boolean(coords)} />
      <form className="fh-onb__form" onSubmit={onSubmit} noValidate>
        <section id="setup-company" tabIndex={-1} className="fh-onb__section" style={{ animationDelay: '120ms' }}>
          <div className="fh-onb__section-head">
            <h2 className="fh-onb__section-title fh-font-serif" style={{ fontWeight: 400 }}>
              Your company.
            </h2>
            <span className="fh-onb__section-hint">Shows on bids, invoices, and every schedule notification.</span>
          </div>
          <div className="fh-onb__company-row">
            <div className="fh-onb__logo-slot">
              <span className="fh-onb__logo-label">Logo</span>
              <LogoUploader
                logoUrl={profile?.logo_url ?? null}
                companyName={companyName}
                onUpload={async (url: any) => { await upsertProfile({ logo_url: url }) }}
                size="lg"
              />
              <span className="fh-onb__logo-hint">Optional · PNG, JPG, SVG up to 2 MB</span>
            </div>
            <label className="fh-field fh-onb__name-field">
              <span className="fh-field__label">Company name</span>
              <input
                className="fh-field__input"
                type="text"
                autoComplete="organization"
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="Your company name"
                disabled={busy}
              />
            </label>
          </div>
        </section>

        <section id="setup-services" tabIndex={-1} className="fh-onb__section" style={{ animationDelay: '200ms' }}>
          <div className="fh-onb__section-head">
            <h2 className="fh-onb__section-title fh-font-serif" style={{ fontWeight: 400 }}>
              What you run.
            </h2>
            <span className="fh-onb__section-hint">Pick every trade. This configures your rate card and pour condition rules.</span>
          </div>
          <div className="fh-svc-grid" role="group" aria-label="Trade services">
            {SERVICES.map((svc) => {
              const on = services.includes(svc.key)
              return (
                <button
                  key={svc.key}
                  type="button"
                  className={`fh-svc${on ? ' is-on' : ''}`}
                  aria-pressed={on}
                  onClick={() => toggleService(svc.key)}
                  disabled={busy}
                >
                  <span className="fh-spec-code" aria-hidden="true">{svc.code}</span>
                  <span className="fh-svc__glyph" aria-hidden="true">{svc.glyph}</span>
                  <span className="fh-svc__label">{svc.label}</span>
                  <span className="fh-svc__mark" aria-hidden="true">
                    <svg viewBox="0 0 16 16">
                      <path
                        d="M3 8.5 L6.5 12 L13 4.5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                </button>
              )
            })}
          </div>
          {services.length > 0 && (
            <p className="fh-onb__count">
              {services.length} trade{services.length === 1 ? '' : 's'} picked
            </p>
          )}
        </section>

        <section id="setup-location" tabIndex={-1} className="fh-onb__section" style={{ animationDelay: '280ms' }}>
          <div className="fh-onb__section-head">
            <h2 className="fh-onb__section-title fh-font-serif" style={{ fontWeight: 400 }}>
              Add your location.
            </h2>
            <span className="fh-onb__section-hint">Weather and pour windows anchor to this point.</span>
          </div>
          <div className="fh-loc">
            <button
              type="button"
              className={`fh-loc__btn${locStatus === 'ok' ? ' is-ok' : ''}`}
              onClick={requestLocation}
              disabled={busy || locStatus === 'requesting'}
            >
              <span className="fh-loc__dot" aria-hidden="true" />
              {locStatus === 'idle' && 'Use my current location'}
              {locStatus === 'requesting' && 'Finding your location'}
              {locStatus === 'ok' && 'Location added'}
              {locStatus === 'error' && 'Location denied · tap to retry'}
            </button>
            {coords && (
              <p className="fh-loc__read">
                {coords.lat.toFixed(3)}° N · {coords.lon.toFixed(3)}° W
              </p>
            )}
            {locStatus !== 'ok' && (
              <p className="fh-loc__note">Optional. You can set it later in Settings.</p>
            )}
          </div>
        </section>

        {error && (
          <p className="fh-auth__error" role="alert" style={{ marginTop: 'var(--space-4)' }}>
            {error}
          </p>
        )}

        <div className="fh-onb__cta" style={{ animationDelay: '360ms' }}>
          <div className="fh-counter-row">
            <div className="fh-counter">
              <div className="fh-counter__num">{services.length}</div>
              <div>
                <div className="fh-counter__label">
                  {services.length === 1 ? 'Trade picked' : 'Trades picked'}
                </div>
                <div className="fh-counter__desc">Rate card + templates tuned to match</div>
              </div>
            </div>
            <button
              type="submit"
              className="fh-btn fh-btn--primary fh-onb__submit"
              disabled={!canSubmit || busy}
              title="Recommended. Adds demo clients, jobs and a schedule so you can see the whole app working."
            >
              {busy ? 'Setting up your workspace' : 'Start with sample data'}
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 8, flexWrap: 'wrap' }}>
            <p className="fh-onb__meta" style={{ margin: 0 }}>
              Sample data shows you the whole app immediately. Wipe anytime in Settings.
            </p>
            <Button
              type="button"
              variant="secondary"
              size="md"
              onClick={() => finish({ withSeed: false })}
              disabled={!canSubmit || busy}
            >
              Skip and start empty
            </Button>
          </div>
          <p className="fh-onb__meta" style={{ marginTop: 14 }}>
            Signed in as <span>{user?.email}</span> ·{' '}
            <button
              type="button"
              className="fh-onb__link"
              onClick={handleSignOut}
            >
              sign out
            </button>
          </p>
        </div>
      </form>

      <footer className="fh-onb__foot">
        <span>Fieldhorse</span>
        <span className="fh-onb__foot-sep" />
        <span>Built for the jobsite</span>
      </footer>
    </main>
  )
}
