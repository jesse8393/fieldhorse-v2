import { useCallback, useRef, useState, type FormEvent } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Check, CircleAlert } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext.tsx'
import { useProfile } from '../contexts/ProfileContext.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { toastSuccess, toastError } from '../lib/toast.ts'
import { hapticSuccess } from '../lib/haptics.ts'
import { supabase } from '../lib/supabase.ts'
import { seedDemoData } from '../lib/demoSeed.ts'
import { TRADES, type Trade } from '../lib/trades.ts'
import AuthShell from './auth/AuthShell.tsx'
import { Button, Field, Icon } from '../components/fh'
import { plainError } from '../lib/serviceErrors.ts'
import './onboarding.css'

// Setting up a new company, straight after Create account, on the same
// onyx stage as sign up (first-impression-12, nav-copy-m2). One short
// page in plain words: the company name and what you do. The two ways
// to start sit together at the bottom of the screen, the main one 56 px
// tall, and stay live: a press with something missing says what at the
// field (a11y-6). The stage keeps clear of the status bar in the app
// (native-feel-m1) and its fields have edges of 3 to 1 or better (a11y-3).

const NAME_MISSING = 'Add your company name'
const NAME_SHORT = 'Add your company name, at least 2 letters'
const TRADES_MISSING = 'Pick what you do'

// Whether the bar of Start buttons is pinned to the bottom of the screen
// with the form running under it. The bar sits 1 px past the bottom when
// it sticks (bottom: -1px), so it is then not wholly on screen. Only a
// pinned bar paints its onyx fill and the fade above it: in its place
// below the form it draws nothing, so no box shows on the grain and no
// fade lies over the trade message (first-impression-12, a11y-6).
function usePinned() {
  const [pinned, setPinned] = useState(false)
  const observer = useRef<IntersectionObserver | null>(null)
  const ref = useCallback((bar: HTMLDivElement | null) => {
    observer.current?.disconnect()
    observer.current = null
    if (!bar || typeof IntersectionObserver === 'undefined') return
    observer.current = new IntersectionObserver(([entry]) => {
      const screen = entry.rootBounds
      setPinned(entry.intersectionRatio < 1 && Boolean(screen) && entry.boundingClientRect.bottom > screen!.bottom)
    }, { threshold: [1] })
    observer.current.observe(bar)
  }, [])
  return [pinned, ref] as const
}

export default function Onboarding() {
  const { user, signOut } = useAuth()
  const { loading, isOnboarded, upsertProfile } = useProfile()
  const { memberships, loading: membershipLoading, refresh: refreshMembership } = useMembership()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  // The org the samples went into, so a retry on this page after a failed
  // profile save skips the seed. After a reload this is empty again;
  // seedDemoData then finds the samples already in and adds nothing.
  const seededOrgRef = useRef<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const firstTradeRef = useRef<HTMLButtonElement>(null)
  const [pinned, ctaRef] = usePinned()

  // Onboarding is for fresh signups. Never read from an existing profile :
  // those values belong to a different session/user and leak if prefilled.
  const [companyName, setCompanyName] = useState('')
  const [trades, setTrades] = useState<Trade[]>([])
  // Set by the first press with something missing; the messages then
  // follow what is typed and picked.
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fullName, setFullName] = useState('')

  const trimmed = companyName.trim()
  const nameOk = trimmed.length >= 2
  const tradesOk = trades.length > 0
  const nameError = tried && !nameOk ? (trimmed ? NAME_SHORT : NAME_MISSING) : undefined
  const tradesError = tried && !tradesOk ? TRADES_MISSING : undefined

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

  function toggleTrade(trade: Trade) {
    setTrades((prev) => (prev.includes(trade) ? prev.filter((t) => t !== trade) : [...prev, trade]))
  }

  // Start with sample data adds the samples BEFORE the profile is marked
  // onboarded. Marking it onboarded swaps this screen for Today at once,
  // and Today reads the day the moment it mounts: seeded after that, the
  // person landed on "Clear day. Nothing on the schedule." under a note
  // that said the samples were in (first-impression-1). Remove sample
  // data, on Today and in Settings, is the undo.
  async function finish(withSeed: boolean) {
    if (busy || isInvitee) return
    // Never a dead button: a press with something missing says what, at
    // the field, and moves focus there (a11y-6).
    if (!nameOk || !tradesOk) {
      setTried(true)
      if (!nameOk) nameRef.current?.focus()
      else firstTradeRef.current?.focus()
      return
    }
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
    // Trades are stored as their labels ('Concrete'), the vocabulary
    // Settings and every other reader canonicalize against. The location
    // is asked for on Today, where the forecast it feeds is shown.
    const { error: profErr } = await upsertProfile({
      company_name: companyName.trim(),
      services: TRADES.filter((t) => trades.includes(t)),
      onboarded_at: new Date().toISOString()
    })
    if (profErr) {
      setBusy(false)
      setError(plainError(profErr, 'Your company details did not save. Try again.', { kept: true, lead: true }))
      return
    }
    if (seeded) {
      hapticSuccess()
      toastSuccess('Sample data added', 'Look around with it. Remove it from Today when you are ready.')
    } else if (!withSeed) {
      toastSuccess('Your workspace is ready')
    }
    setBusy(false)
    navigate('/', { replace: true })
  }

  function onSubmit(e: FormEvent) {
    // Enter in the company name takes the main action.
    e.preventDefault()
    void finish(true)
  }

  async function finishInvitee(e: FormEvent) {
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

  const signedInAs = (
    <p className="fho-who">
      Signed in as <strong>{user?.email}</strong>.{' '}
      <button type="button" className="fho-link" onClick={handleSignOut}>Sign out</button>
    </p>
  )

  if (isInvitee) {
    return (
      <AuthShell labelledBy="fh-onboarding-title" align="top">
        <h1 id="fh-onboarding-title" className="fha-title">You are on the team</h1>
        <p className="fha-lede">
          You joined {joinedTeam?.orgName || 'your team'}. Add your name so everyone knows who you are.
        </p>
        <form className="fha-form" onSubmit={finishInvitee} noValidate>
          <Field
            label="Your name"
            autoComplete="name"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            disabled={busy}
          />
          {error && <p className="fha-alert" role="alert">{error}</p>}
          <div className="fha-actions">
            <Button type="submit" variant="primary" size="lg" block data-fha-primary disabled={busy}>
              {busy ? 'Saving' : 'Continue'}
            </Button>
          </div>
          {signedInAs}
        </form>
      </AuthShell>
    )
  }

  return (
    <AuthShell labelledBy="fh-onboarding-title" align="top">
      <h1 id="fh-onboarding-title" className="fha-title">Set up your company</h1>
      <p className="fha-lede">Two quick things. You can change both later in Settings.</p>
      <form className="fha-form fho-form" onSubmit={onSubmit} noValidate>
        <Field
          ref={nameRef}
          label="Company name"
          helper="Shows on your quotes, invoices and visit reminders."
          error={nameError}
          autoComplete="organization"
          value={companyName}
          onChange={(e) => setCompanyName(e.target.value)}
          disabled={busy}
        />

        <div
          className="fho-trades"
          role="group"
          aria-labelledby="fho-trades-label"
          aria-describedby="fho-trades-message"
        >
          <p id="fho-trades-label" className="fhc-field__label">What you do</p>
          {/* Under the label, beside the first chip that takes focus, so on a
              short phone it is on screen, not below the chips behind the
              pinned buttons (a11y-6). */}
          <div className={tradesError ? 'fhc-field__message fho-trades__message is-invalid' : 'fhc-field__message fho-trades__message'} aria-live="polite">
            {tradesError ? (
              <p id="fho-trades-message" className="fhc-field__error">
                <Icon icon={CircleAlert} size={18} />
                <span>{tradesError}</span>
              </p>
            ) : (
              <p id="fho-trades-message" className="fhc-field__helper">Pick one or more. You can change this later.</p>
            )}
          </div>
          <div className="fho-chips">
            {TRADES.map((trade, index) => {
              const on = trades.includes(trade)
              return (
                <button
                  key={trade}
                  ref={index === 0 ? firstTradeRef : undefined}
                  type="button"
                  className="fho-chip"
                  aria-pressed={on}
                  onClick={() => toggleTrade(trade)}
                  disabled={busy}
                >
                  {on && <Icon icon={Check} size={18} />}
                  {trade}
                </button>
              )
            })}
          </div>
        </div>

        {error && <p className="fha-alert" role="alert">{error}</p>}

        <div ref={ctaRef} className={pinned ? 'fho-cta is-pinned' : 'fho-cta'}>
          <Button type="submit" variant="primary" size="lg" block data-fha-primary disabled={busy}>
            {busy ? 'Setting up your workspace' : 'Start with sample data'}
          </Button>
          <Button type="button" variant="secondary" size="md" block onClick={() => void finish(false)} disabled={busy}>
            Start with my own data
          </Button>
        </div>
        <p className="fho-note">
          Sample data adds a few made up customers, jobs and visits, each marked (sample), so you can see how a week runs. Remove them from Today when you are ready. Your own data starts empty.
        </p>
        {signedInAs}
      </form>
    </AuthShell>
  )
}
