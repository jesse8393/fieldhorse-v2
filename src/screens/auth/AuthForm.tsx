import { useEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext.tsx'
import { plainError } from '../../lib/serviceErrors.ts'
import { Button, Field } from '../../components/fh'
import PasswordField from './PasswordField.tsx'
import { PASSWORD_MIN_LENGTH, PASSWORD_RULE, PASSWORD_TOO_SHORT, looksLikeEmail } from './authRules.ts'

export type AuthMode = 'signin' | 'signup'
/** What a submit led to: signed in, or a link to confirm the email first. */
export type AuthOutcome = 'in' | 'confirm'

type ByMode<T> = Record<AuthMode, T>
type Errors = { email?: string; password?: string; form?: string }
type FocusTarget = 'email' | 'password' | 'password-select'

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
export default function AuthForm({
  titleId,
  mode,
  onModeChange,
  title,
  lede,
  submitLabel,
  switchLabel,
  fixedEmail,
  unavailable,
  onSubmit,
  children
}: AuthFormProps) {
  const { sendPasswordReset } = useAuth()
  const [email, setEmail] = useState(fixedEmail ?? '')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<Errors>({})
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const emailRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const pendingFocus = useRef<FocusTarget | null>(null)
  const isSignIn = mode === 'signin'
  const address = (fixedEmail ?? email).trim()

  // Focus after the render that marks the field, so a screen reader reads
  // the field with its message.
  useEffect(() => {
    const target = pendingFocus.current
    if (!target) return
    pendingFocus.current = null
    if (target === 'email') emailRef.current?.focus()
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

  async function handleForgotPassword() {
    setNotice('')
    if (unavailable) return
    if (!address) return show({ email: 'Enter your email above first, then hit Forgot password.' }, 'email')
    const problem = emailProblem()
    if (problem) return show({ email: problem }, 'email')
    show({})
    setBusy(true)
    try {
      const { error } = await sendPasswordReset(address)
      if (error) throw error
      setNotice('Reset link sent. Check your email.')
    } catch (err) {
      show({ form: plainError(err, 'Could not send the reset email. Try again.') })
    } finally {
      setBusy(false)
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setNotice('')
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
      if (outcome === 'confirm') {
        setNotice('Check your email to confirm, then sign in.')
        onModeChange('signin')
      }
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
    setNotice('')
    onModeChange(isSignIn ? 'signup' : 'signin')
  }

  const lines = lede?.[mode]

  return (
    <>
      <h1 id={titleId} className="fha-line">{title[mode]}</h1>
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
        {/* Screen readers announce the notice from this region. It stays
            mounted, because a live region added together with its text is
            often skipped. */}
        <p role="status" className="fhc-vh">{notice}</p>
        {notice && <p aria-hidden="true" className="fha-notice">{notice}</p>}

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
          <p className="fha-agree">
            By creating an account you agree to the <Link to="/terms">Terms</Link> and
            the <Link to="/privacy">Privacy policy</Link>.
          </p>
        )}
      </form>

      {children}
    </>
  )
}
