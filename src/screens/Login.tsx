import { useState } from 'react'
import { useNavigate, Navigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext.tsx'
import { isSupabaseConfigured } from '../lib/supabase.ts'
import { safeNextPath } from '../lib/nextPath.ts'
import AuthShell from './auth/AuthShell.tsx'
import AuthForm, { type AuthMode, type AuthOutcome } from './auth/AuthForm.tsx'

const MISSING_ENV = 'Local Supabase env is missing. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env.local, then restart Vite.'

// Welcome and Login (spec 9.1, render glamor/g-welcome.jpg): the FIELDHORSE
// wordmark, the heading, email and password, one brushed gold button, an
// outlined one that switches between Sign in and Create account, and the
// smoke line. One name for each act: Sign in, and Create account, the same
// on the landing page, the heading and the button. The stage is always onyx
// (AuthShell); the form is AuthForm.
export default function Login() {
  const { signIn, signUp, session, loading } = useAuth()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const partnerInviteToken = params.get('partner_invite') || ''
  // Where to land after auth, for example the org invite a signed out
  // teammate was trying to accept. Same origin paths only.
  const nextPath = safeNextPath(params.get('next'))
  // The mode lives in the address, so Back from the Terms or a reload keeps it.
  const mode: AuthMode = params.get('mode') === 'signup' ? 'signup' : 'signin'
  // True the moment THIS form kicks off a signup. The session lands via
  // the auth subscription and re-renders Login BEFORE the async handler
  // reaches its navigate('/onboarding'), so the render-redirect below
  // used to win the race and bounce brand-new accounts through '/'
  // (a visible flash of the dashboard shell, then a second hop into
  // onboarding). With the flag, the very first post-signup render goes
  // straight to /onboarding. Login unmounts on navigation, so the flag
  // resets naturally for later visits.
  const [justSignedUp, setJustSignedUp] = useState(false)

  // After-auth destination: partner invite flow > ?next= > root.
  const afterAuthTarget = partnerInviteToken
    ? `/partner-invite/${partnerInviteToken}`
    : nextPath || '/'
  // A fresh signup with somewhere to be (an invite to accept) goes there
  // first, not to onboarding: accepting an org invite is what sets up an
  // invited teammate, and onboarding would make them a company of their own.
  const hasExplicitTarget = Boolean(partnerInviteToken || nextPath)

  // Reading the saved session: paint the stage, not the form, so a returning
  // person never sees it flash before the redirect below.
  if (loading) return <AuthShell labelledBy="fh-login-title" loading />
  if (session) {
    const dest = justSignedUp && !hasExplicitTarget ? '/onboarding' : afterAuthTarget
    return <Navigate to={dest} replace />
  }

  function setMode(next: AuthMode) {
    setParams((current) => {
      const updated = new URLSearchParams(current)
      if (next === 'signup') updated.set('mode', 'signup')
      else updated.delete('mode')
      return updated
    }, { replace: true })
  }

  async function submit(which: AuthMode, email: string, password: string): Promise<AuthOutcome> {
    if (which === 'signin') {
      const { error } = await signIn(email, password)
      if (error) throw error
      navigate(afterAuthTarget, { replace: true })
      return 'in'
    }
    // Raise the flag BEFORE the call: the auth subscription can re-render
    // this component with a live session before this handler resumes.
    setJustSignedUp(true)
    try {
      // The confirmation link (when email confirmation is on) lands back
      // on the invite instead of the home page.
      const { data, error } = await signUp(email, password, hasExplicitTarget ? afterAuthTarget : undefined)
      if (error) throw error
      if (!data.session) {
        // Email confirmation flow: no session yet, no redirect.
        setJustSignedUp(false)
        return 'confirm'
      }
      navigate(hasExplicitTarget ? afterAuthTarget : '/onboarding', { replace: true })
      return 'in'
    } catch (err) {
      setJustSignedUp(false)
      throw err
    }
  }

  return (
    <AuthShell labelledBy="fh-login-title">
      <AuthForm
        titleId="fh-login-title"
        mode={mode}
        onModeChange={setMode}
        title={{ signin: 'Sign in', signup: 'Create account' }}
        submitLabel={{ signin: 'Sign in', signup: 'Create account' }}
        switchLabel={{ signin: 'Create account', signup: 'Sign in instead' }}
        confirmPath={hasExplicitTarget ? afterAuthTarget : undefined}
        unavailable={isSupabaseConfigured ? undefined : MISSING_ENV}
        onSubmit={submit}
      >
        <p className="fha-smoke">Bring your jobs over from Jobber in a few minutes.</p>
      </AuthForm>
    </AuthShell>
  )
}
