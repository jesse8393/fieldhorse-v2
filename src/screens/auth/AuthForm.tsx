import { useEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext.tsx'
import { supabase } from '../../lib/supabase.ts'
import { plainError } from '../../lib/serviceErrors.ts'
import { Button, Field } from '../../components/fh'
import PasswordField from './PasswordField.tsx'
import { forgetTyped, keepTyped, readTyped } from './keptTyping.ts'
import { PASSWORD_MIN_LENGTH, PASSWORD_RULE, PASSWORD_TOO_SHORT, looksLikeEmail } from './authRules.ts'

export type AuthMode = 'signin' | 'signup'
/** What a submit led to: signed in, or a link to confirm the email first. */
export type AuthOutcome = 'in' | 'confirm'

type ByMode<T> = Record<AuthMode, T>
type Errors = { email?: string; password?: string; form?: string }
type FocusTarget = 'email' | 'password' | 'password-select' | 'title'
/** A link went out: to confirm a new account, or to reset a password. */
type Sent = { kind: 'signup' | 'reset'; email: string }
type Resend = { state: 'idle' | 'sending' | 'sent' | 'failed'; message?: string }

export type AuthFormProps = {
  /** Id of the h1, which names the stage's main landmark. */
  titleId: string
  mode: AuthMode
  onModeChange: (mode: AuthMode) => void
  title: ByMode<string>
  lede?: Partial<ByMode<ReactNode>>
  submitLabel: ByMode<string>
  /** The button that switches to the other mode, as it reads in each mode. */
  switchLabel: ByMode<string>
  /** The invited address: shown read only, and the one every request uses. */
  fixedEmail?: string
  /** Where the sign up confirmation link lands, a same origin path. */
  confirmPath?: string
  /** What opening the confirmation link does, after "We sent a link to ...". */
  confirmNext?: string
  /** Where Reset password goes after a new password, a same origin path. */
  resetNext?: string
  /** Shown instead of sending anything, when the app cannot reach its server. */
  unavailable?: string
  /** Signs in or up. Throws the provider's error. */
  onSubmit: (mode: AuthMode, email: string, password: string) => Promise<AuthOutcome>
  /** Below the form. */
  children?: ReactNode
}

// Server answers that are about one field go to that field.
const PASSWORD_CODES = new Set(['invalid_credentials', 'weak_password', 'same_password'])
const EMAIL_CODES = new Set(['user_already_exists', 'email_exists', 'email_address_invalid', 'invalid_email'])

// An address that fits on one line moves to the next line whole. A longer
// one (more than a 320 px phone's line holds, about 30 characters) breaks
// after its @ before it has to break anywhere (the lede wraps anywhere as
// a last resort).
function breakable(address: string): ReactNode {
  const at = address.indexOf('@')
  if (at < 0 || address.length <= 30) return address
  return <>{address.slice(0, at + 1)}<wbr />{address.slice(at + 1)}</>
}

function codeOf(error: unknown): string {
  if (!error || typeof error !== 'object') return ''
  const e = error as { code?: unknown; error_code?: unknown }
  return String(e.code || e.error_code || '')
}

// The sign in and create account form on the onyx stage (spec 9.1), shared
// by Login and the team invite. Each message sits under the field it is
// about, tied to it (aria-invalid and aria-describedby, from Field), and
// focus moves there, so a person fixes it without hunting. The password
// rule is stated under the field before anything is typed and checked here,
// before a round trip on a weak signal.
//
// When a link goes out (an account that must confirm its email, or a
// password reset), the form gives way to its own state on the same stage:
// Check your email, the address, what to do next, Send it again, and a way
// back. No password form until the person comes back through the link.
//
// What was typed waits while the person reads the Terms, the Privacy
// policy or Get help and comes back, by the page's Back or the phone's
// (keptTyping.ts: the email for the session, the password in memory only).
export default function AuthForm({
  titleId,
  mode,
  onModeChange,
  title,
  lede,
  submitLabel,
  switchLabel,
  fixedEmail,
  confirmPath,
  confirmNext = 'Open it to finish making your account.',
  resetNext,
  unavailable,
  onSubmit,
  children
}: AuthFormProps) {
  const { sendPasswordReset } = useAuth()
  const typedFor = fixedEmail == null ? titleId : `${titleId}:${fixedEmail}`
  const [typed] = useState(() => readTyped(typedFor))
  const [email, setEmail] = useState(fixedEmail ?? typed.email)
  const [password, setPassword] = useState(typed.password)
  const [errors, setErrors] = useState<Errors>({})
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<Sent | null>(null)
  const [resend, setResend] = useState<Resend>({ state: 'idle' })
  const titleRef = useRef<HTMLHeadingElement>(null)
  const emailRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const pendingFocus = useRef<FocusTarget | null>(null)
  const isSignIn = mode === 'signin'
  const address = (fixedEmail ?? email).trim()

  useEffect(() => {
    keepTyped(typedFor, { email: fixedEmail == null ? email : '', password })
  }, [typedFor, fixedEmail, email, password])

  // Focus after the render that marks the field, so a screen reader reads
  // the field with its message.
  useEffect(() => {
    const target = pendingFocus.current
    if (!target) return
    pendingFocus.current = null
    if (target === 'title') titleRef.current?.focus()
    else if (target === 'email') emailRef.current?.focus()
    else {
      passwordRef.current?.focus()
      if (target === 'password-select') passwordRef.current?.select()
    }
  })

  function show(next: Errors, focus?: FocusTarget) {
    setErrors(next)
    if (focus) pendingFocus.current = focus
  }

  function emailProblem(): string | undefined {
    if (!address) return 'Enter your email.'
    if (!looksLikeEmail(address)) return 'Enter an email such as name@company.com.'
    return undefined
  }

  function linkSent(next: Sent) {
    setSent(next)
    setPassword('')
    setResend({ state: 'idle' })
    pendingFocus.current = 'title'
  }

  async function handleForgotPassword() {
    if (unavailable) return
    if (!address) return show({ email: 'Enter your email above first, then hit Forgot password.' }, 'email')
    const problem = emailProblem()
    if (problem) return show({ email: problem }, 'email')
    show({})
    setBusy(true)
    try {
      const { error } = await sendPasswordReset(address, resetNext)
      if (error) throw error
      linkSent({ kind: 'reset', email: address })
    } catch (err) {
      show({ form: plainError(err, 'Could not send the reset email. Try again.') })
    } finally {
      setBusy(false)
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy || unavailable) return
    const next: Errors = {}
    const problem = emailProblem()
    if (problem) next.email = problem
    if (!password) next.password = 'Enter your password.'
    else if (!isSignIn && password.length < PASSWORD_MIN_LENGTH) next.password = PASSWORD_TOO_SHORT
    if (next.email || next.password) {
      return show(next, next.email && !fixedEmail ? 'email' : 'password')
    }
    show({})
    setBusy(true)
    try {
      const outcome = await onSubmit(mode, address, password)
      if (outcome === 'confirm') linkSent({ kind: 'signup', email: address })
      else forgetTyped()
    } catch (err) {
      const message = plainError(err, isSignIn ? 'Could not sign in. Try again.' : 'Could not make your account. Try again.')
      const code = codeOf(err)
      if (PASSWORD_CODES.has(code)) show({ password: message }, 'password-select')
      else if (EMAIL_CODES.has(code) && !fixedEmail) show({ email: message }, 'email')
      else show({ form: message })
    } finally {
      setBusy(false)
    }
  }

  function switchMode() {
    show({})
    onModeChange(isSignIn ? 'signup' : 'signin')
  }

  async function sendAgain() {
    if (!sent || resend.state === 'sending') return
    setResend({ state: 'sending' })
    try {
      const { error } = sent.kind === 'reset'
        ? await sendPasswordReset(sent.email, resetNext)
        : await supabase.auth.resend({
          type: 'signup',
          email: sent.email,
          options: confirmPath ? { emailRedirectTo: `${window.location.origin}${confirmPath}` } : undefined
        })
      if (error) throw error
      setResend({ state: 'sent' })
    } catch (err) {
      setResend({ state: 'failed', message: plainError(err, 'It did not go out. Try again in a minute.') })
    }
  }

  function leaveSent() {
    const wasSignup = sent?.kind === 'signup'
    setSent(null)
    if (wasSignup && fixedEmail) {
      // An invite's address is fixed: the way on is to sign in with it,
      // for someone who already had an account.
      onModeChange('signin')
      pendingFocus.current = 'password'
    } else if (wasSignup) {
      setEmail('')
      pendingFocus.current = 'email'
    } else {
      pendingFocus.current = 'title'
    }
  }

  if (sent) {
    const back = sent.kind === 'reset' ? 'Back to sign in' : fixedEmail ? switchLabel.signup : 'Use a different email'
    return (
      <>
        <h1 id={titleId} ref={titleRef} tabIndex={-1} className="fha-line">Check your email</h1>
        <p className="fha-lede">
          {sent.kind === 'reset' ? 'We sent a reset link to ' : 'We sent a link to '}
          <strong>{breakable(sent.email)}</strong>.{' '}
          {sent.kind === 'reset' ? 'Open it to choose a new password.' : confirmNext}
        </p>
        <p className="fha-lede">Not there after a minute? Look in spam, then send it again.</p>
        <div className="fha-links">
          <Button variant="secondary" size="lg" block loading={resend.state === 'sending'} onClick={sendAgain}>
            Send it again
          </Button>
          <Button variant="quiet" size="md" block onClick={leaveSent}>
            {back}
          </Button>
        </div>
        {/* Mounted empty with the state, so the line that lands in it is read out. */}
        <p role="status" className="fha-notice fha-sent-status">
          {resend.state === 'sent' ? 'Sent again. It can take a minute to arrive.' : ''}
        </p>
        {resend.state === 'failed' && <p role="alert" className="fha-alert fha-sent-status">{resend.message}</p>}
      </>
    )
  }

  const lines = lede?.[mode]

  return (
    <>
      <h1 id={titleId} ref={titleRef} tabIndex={-1} className="fha-line">{title[mode]}</h1>
      {lines && <p className="fha-lede">{lines}</p>}

      <form className="fha-form" onSubmit={handleSubmit} noValidate>
        {unavailable && <p role="alert" className="fha-alert">{unavailable}</p>}

        <Field
          ref={emailRef as Ref<HTMLInputElement | HTMLTextAreaElement>}
          label="Email"
          type="email"
          required
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          value={fixedEmail ?? email}
          readOnly={fixedEmail != null}
          onChange={(e) => {
            setEmail(e.target.value)
            if (errors.email) setErrors((current) => ({ ...current, email: undefined }))
          }}
          disabled={busy}
          placeholder={fixedEmail ? undefined : 'you@company.com'}
          helper={fixedEmail ? 'Your invite is for this email.' : undefined}
          error={errors.email}
        />

        <PasswordField
          ref={passwordRef}
          label="Password"
          required
          minLength={isSignIn ? undefined : PASSWORD_MIN_LENGTH}
          autoComplete={isSignIn ? 'current-password' : 'new-password'}
          value={password}
          onChange={(e) => {
            setPassword(e.target.value)
            if (errors.password) setErrors((current) => ({ ...current, password: undefined }))
          }}
          disabled={busy}
          helper={isSignIn ? undefined : PASSWORD_RULE}
          error={errors.password}
        />

        {errors.form && <p role="alert" className="fha-alert">{errors.form}</p>}

        <div className="fha-actions">
          <Button type="submit" variant="primary" size="lg" block data-fha-primary disabled={Boolean(unavailable)} loading={busy}>
            {unavailable ? 'Add Supabase env' : submitLabel[mode]}
          </Button>
          <Button variant="secondary" size="lg" block disabled={busy} onClick={switchMode}>
            {switchLabel[mode]}
          </Button>
        </div>

        {isSignIn ? (
          <div className="fha-more">
            <Button variant="quiet" size="md" disabled={busy} onClick={handleForgotPassword}>
              Forgot password?
            </Button>
            <Button variant="quiet" size="md" to="/support">
              Get help
            </Button>
          </div>
        ) : (
          // The links sit on lines of their own, 44 px tall, so no link's
          // target reaches over another's. Get help ends the row, where it
          // sits on sign in (auth.css).
          <div className="fha-agree">
            <p className="fha-agree__text">
              <span className="fha-agree__lead">By creating an account you agree to</span>{' '}
              <span className="fha-agree__links">
                <span>the <Link to="/terms">Terms</Link></span>{' '}
                <span>and the <Link to="/privacy">Privacy policy</Link>.</span>
              </span>
            </p>
            <Link to="/support">Get help</Link>
          </div>
        )}
      </form>

      {children}
    </>
  )
}
