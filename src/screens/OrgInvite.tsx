// OrgInvite, /invite/:token landing, on the same onyx stage as Login.
//
// Public route. Calls org-invite-info for the company, the role and the
// invited address, then:
//
// * Signed out, the invite is the sign up: "Join Oak and Stone Builders as
//   crew", the invited email filled in and fixed, one password, and Create
//   account and join. Someone who already has an account switches to Sign
//   in and join on the same screen. Once there is a session, the screen
//   calls org-invite-accept by itself, once, and goes on into the app.
// * When the project needs the email confirmed first, the link in that
//   email comes back here with ?join=1, signed in, and accepts by itself.
// * Signed in already, without ?join=1, it asks once: Accept invite, or
//   Not now. Signed in as someone else, it says so and offers to switch,
//   or Not now, which keeps that session.
//
// The server keeps every rule (the email must match the invite and be
// confirmed, single use, expiry); this screen only saves the steps.

import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { useProfile } from '../contexts/ProfileContext.tsx'
import { orgInviteAccept, orgInviteInfo, type OrgInviteInfo } from '../lib/orgApi.ts'
import { plainError } from '../lib/serviceErrors.ts'
import { Button } from '../components/fh'
import AuthShell from './auth/AuthShell.tsx'
import AuthForm, { type AuthMode, type AuthOutcome } from './auth/AuthForm.tsx'

type Phase =
  | 'loading'
  | 'preview'
  | 'accepting'
  | 'accepted'
  | 'used'
  | 'expired'
  | 'mismatch'
  | 'not_found'
  | 'error'

const TITLE = 'fh-org-invite-title'

// "as crew", "as a foreman": the role as a person says it.
const AS_ROLE: Record<string, string> = {
  crew: 'crew',
  foreman: 'a foreman',
  manager: 'a manager',
  admin: 'an admin',
  owner: 'an owner'
}

export default function OrgInvite() {
  const { token } = useParams<{ token: string }>()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { user, session, loading: authLoading, signIn, signUp, signOut } = useAuth()
  const { refresh: refreshMembership } = useMembership()
  const { refresh: refreshProfile } = useProfile()

  const [phase, setPhase] = useState<Phase>('loading')
  const [invite, setInvite] = useState<OrgInviteInfo | null>(null)
  const [errMsg, setErrMsg] = useState<string>('')
  const [mode, setMode] = useState<AuthMode>('signup')
  // The person already chose to join: on this screen's form, or by
  // opening the confirmation link that comes back with ?join=1.
  const [wantsJoin, setWantsJoin] = useState(() => params.get('join') === '1')
  const acceptStarted = useRef(false)

  // 1. Fetch the invite preview on mount.
  useEffect(() => {
    let cancelled = false
    if (!token) { setPhase('not_found'); return }
    orgInviteInfo(token)
      .then((res) => {
        if (cancelled) return
        setInvite(res.invite)
        if (res.invite.expired) setPhase('expired')
        else if (res.invite.accepted) setPhase('used')
        else setPhase('preview')
      })
      .catch((e: any) => {
        if (cancelled) return
        if (e?.status === 404) setPhase('not_found')
        else { setPhase('error'); setErrMsg(plainError(e, 'Could not load the invite. Try again.')) }
      })
    return () => { cancelled = true }
  }, [token])

  const signedInAs = String(user?.email || '').toLowerCase()
  const wrongAccount = Boolean(session && invite && signedInAs && signedInAs !== String(invite.email).toLowerCase())

  async function handleAccept() {
    if (!token || acceptStarted.current) return
    acceptStarted.current = true
    setPhase('accepting')
    try {
      await orgInviteAccept(token)
      // The server added the membership and marked the profile as set
      // up. Reload both, or the app would still send this teammate to
      // onboarding (or the sub portal) on the way in.
      await Promise.all([refreshMembership(), refreshProfile()])
      setPhase('accepted')
      // A short pause so the person sees they are in before the app opens.
      window.setTimeout(() => navigate('/', { replace: true }), 800)
    } catch (e: any) {
      if (e?.status === 403 && e?.message === 'email_mismatch') setPhase('mismatch')
      else if (e?.status === 410 && e?.message === 'invite_already_used') setPhase('used')
      else if (e?.status === 410) setPhase('expired')
      else { setPhase('error'); setErrMsg(plainError(e, 'The invite was not accepted. Try again.')) }
    }
  }

  // 2. Accept by itself, once, when the person already chose to join and
  // a session is here.
  useEffect(() => {
    if (!wantsJoin || !session || phase !== 'preview' || wrongAccount) return
    void handleAccept()
    // handleAccept reads the latest state through its guard ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsJoin, session, phase, wrongAccount])

  // The form on the signed out invite: make the account or sign in, with
  // the invited email. The session it brings starts the accept above.
  async function join(which: AuthMode, email: string, password: string): Promise<AuthOutcome> {
    setWantsJoin(true)
    try {
      if (which === 'signin') {
        const { error } = await signIn(email, password)
        if (error) throw error
        return 'in'
      }
      const { data, error } = await signUp(email, password, `/invite/${token}?join=1`)
      if (error) throw error
      if (!data.session) {
        setWantsJoin(false)
        return 'confirm'
      }
      return 'in'
    } catch (err) {
      setWantsJoin(false)
      throw err
    }
  }

  // Signed in as someone else: sign out, and this screen shows the invite's
  // own sign up and sign in, with its email.
  async function handleSwitchAccount() {
    await signOut()
    acceptStarted.current = false
    setWantsJoin(false)
    setMode('signin')
    setPhase('preview')
  }

  function tryAgain() {
    acceptStarted.current = false
    void handleAccept()
  }

  if (phase === 'loading' || authLoading) return <AuthShell labelledBy={TITLE} loading />

  const org = invite?.org_name || 'the team'
  const joinAs = invite ? `Join ${org} as ${AS_ROLE[invite.role] ?? invite.role}` : `Join ${org}`
  const who = invite?.inviter_name || 'Your team'

  if (phase === 'preview' && invite && !session) {
    return (
      <AuthShell labelledBy={TITLE}>
        <AuthForm
          titleId={TITLE}
          mode={mode}
          onModeChange={setMode}
          title={{ signup: joinAs, signin: joinAs }}
          lede={{
            signup: `${who} invited you. Choose a password to make your account.`,
            signin: `${who} invited you. Sign in to join.`
          }}
          submitLabel={{ signup: 'Create account and join', signin: 'Sign in and join' }}
          switchLabel={{ signup: 'I have an account', signin: 'Create account instead' }}
          fixedEmail={invite.email}
          confirmPath={`/invite/${token}?join=1`}
          confirmNext={`Open it to finish making your account and join ${org}.`}
          resetNext={`/invite/${token}?join=1`}
          onSubmit={join}
        />
      </AuthShell>
    )
  }

  const shown: Phase = phase === 'preview' && wrongAccount ? 'mismatch' : phase === 'preview' && wantsJoin ? 'accepting' : phase

  return (
    <AuthShell labelledBy={TITLE}>
      {shown === 'not_found' && (
        <>
          <h1 id={TITLE} className="fha-line">Invite not found</h1>
          <p className="fha-lede">This invite link is invalid or has been revoked. Ask whoever sent it for a new one.</p>
          <div className="fha-links">
            <Button variant="primary" size="lg" block data-fha-primary to="/">Go home</Button>
          </div>
        </>
      )}

      {shown === 'expired' && (
        <>
          <h1 id={TITLE} className="fha-line">Invite expired</h1>
          <p className="fha-lede">Ask {invite?.inviter_name || 'whoever sent this'} to send a fresh invite.</p>
          <div className="fha-links">
            <Button variant="primary" size="lg" block data-fha-primary to="/">Go home</Button>
          </div>
        </>
      )}

      {shown === 'mismatch' && (
        <>
          <h1 id={TITLE} className="fha-line">Wrong account</h1>
          <p className="fha-lede">
            This invite is for <strong>{invite?.email}</strong>, and you are signed in
            as <strong>{user?.email}</strong>. Switch to the invited email to join.
          </p>
          <div className="fha-links">
            <Button variant="primary" size="lg" block data-fha-primary onClick={handleSwitchAccount}>Switch account</Button>
            {/* Someone checking a link they sent stays signed in. */}
            <Button variant="quiet" size="md" block to="/">Not now</Button>
          </div>
        </>
      )}

      {shown === 'preview' && invite && (
        <>
          <h1 id={TITLE} className="fha-line">{joinAs}</h1>
          <p className="fha-lede">
            {invite.inviter_name ? `${invite.inviter_name} invited ` : 'This invite is for '}
            <strong>{invite.email}</strong>.
          </p>
          <div className="fha-links">
            <Button variant="primary" size="lg" block data-fha-primary onClick={handleAccept}>Accept invite</Button>
            <Button variant="quiet" size="md" block to="/">Not now</Button>
          </div>
        </>
      )}

      {shown === 'accepting' && (
        <>
          <h1 id={TITLE} className="fha-line">Joining {org}</h1>
          <p className="fha-status" role="status">One moment.</p>
        </>
      )}

      {shown === 'accepted' && (
        <>
          <h1 id={TITLE} className="fha-line">You're in.</h1>
          <p className="fha-lede" role="status">Welcome to {org}. Taking you there now.</p>
        </>
      )}

      {shown === 'used' && (
        <>
          <h1 id={TITLE} className="fha-line">Invite already used</h1>
          <p className="fha-lede">This invite has already been used. If you accepted it, you're all set.</p>
          <div className="fha-links">
            <Button variant="primary" size="lg" block data-fha-primary to={session ? '/' : '/login'}>
              {session ? 'Go to app' : 'Sign in'}
            </Button>
          </div>
        </>
      )}

      {shown === 'error' && (
        <>
          <h1 id={TITLE} className="fha-line">Something went wrong</h1>
          <p className="fha-lede" role="alert">{errMsg || 'Try again or contact your team admin.'}</p>
          <div className="fha-links">
            {session && invite && (
              <Button variant="primary" size="lg" block data-fha-primary onClick={tryAgain}>Try again</Button>
            )}
            <Button variant={session && invite ? 'quiet' : 'primary'} size={session && invite ? 'md' : 'lg'} block to="/">Go home</Button>
          </div>
        </>
      )}
    </AuthShell>
  )
}
