import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext.tsx'
import { supabase } from '../lib/supabase.ts'
import { Button, Chip } from '../components/fh'
import AuthShell from './auth/AuthShell.tsx'
import PasswordField from './auth/PasswordField.tsx'
import { PASSWORD_MIN_LENGTH, PASSWORD_RULE, PASSWORD_TOO_SHORT } from './auth/authRules.ts'
import { plainError } from '../lib/serviceErrors.ts'
import { safeNextPath } from '../lib/nextPath.ts'

type Problem = { field: 'password' | 'confirm'; message: string } | null

// Reset password, on the same onyx stage as Login (spec 9.1). Each password
// has a Show button, the rule shows under the new one before anything is
// typed, and a message sits under the field it is about, with focus there.
export default function ResetPassword() {
  const { updatePassword } = useAuth()
  const navigate = useNavigate()
  // Where the link was sent from wants the person back (an invite, which
  // then joins by itself). Only a path on this site is followed.
  const [params] = useSearchParams()
  const next = safeNextPath(params.get('next')) ?? '/'
  const [ready, setReady] = useState(false)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [problem, setProblem] = useState<Problem>(null)
  const [error, setError] = useState('')
  const passwordRef = useRef<HTMLInputElement>(null)
  const confirmRef = useRef<HTMLInputElement>(null)
  const pendingFocus = useRef<'password' | 'confirm' | null>(null)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY' || session) setReady(true)
    })
    supabase.auth.getSession().then(({ data }: any) => {
      if (data.session) setReady(true)
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  // Focus after the render that marks the field, so it is read with its message.
  useEffect(() => {
    const target = pendingFocus.current
    if (!target) return
    pendingFocus.current = null
    ;(target === 'password' ? passwordRef : confirmRef).current?.focus()
  })

  function mark(next: Problem) {
    setProblem(next)
    if (next) pendingFocus.current = next.field
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError('')
    setNotice('')
    if (password.length < PASSWORD_MIN_LENGTH) return mark({ field: 'password', message: PASSWORD_TOO_SHORT })
    if (password !== confirm) return mark({ field: 'confirm', message: 'The two passwords do not match.' })
    mark(null)
    setBusy(true)
    try {
      const { error } = await updatePassword(password)
      if (error) throw error
      setNotice('Password updated. Redirecting…')
      setTimeout(() => navigate(next, { replace: true }), 1200)
    } catch (err: any) {
      const message = plainError(err, 'Could not update your password. Try again.')
      // A password the server turns down is about the new password field.
      if (['weak_password', 'same_password'].includes(String(err?.code || ''))) mark({ field: 'password', message })
      else setError(message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell labelledBy="fh-reset-title">
      <h1 id="fh-reset-title" className="fha-title">Reset your password.</h1>
      <div className="fha-chips">
        <Chip label={ready ? 'Link verified' : 'Verifying'} tone={ready ? 'success' : 'neutral'} dot />
      </div>

      {ready ? (
        <form className="fha-form" onSubmit={onSubmit} noValidate>
          <PasswordField
            ref={passwordRef}
            label="New password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            autoComplete="new-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value)
              if (problem?.field === 'password') setProblem(null)
            }}
            disabled={busy}
            helper={PASSWORD_RULE}
            error={problem?.field === 'password' ? problem.message : undefined}
          />

          <PasswordField
            ref={confirmRef}
            label="Confirm password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => {
              setConfirm(e.target.value)
              if (problem?.field === 'confirm') setProblem(null)
            }}
            disabled={busy}
            error={problem?.field === 'confirm' ? problem.message : undefined}
          />

          {error && <p role="alert" className="fha-alert">{error}</p>}
          {/* Screen readers announce the notice (password updated) from
              this region. It stays mounted, as on Login, because a live
              region added together with its text is often skipped. */}
          <p role="status" className="fhc-vh">{notice}</p>
          {notice && <p aria-hidden="true" className="fha-notice">{notice}</p>}

          <div className="fha-actions">
            <Button type="submit" variant="primary" size="lg" block data-fha-primary loading={busy}>
              {busy ? 'Saving…' : 'Update password'}
            </Button>
          </div>
        </form>
      ) : (
        <p className="fha-note">
          If nothing happens, the link may have expired. Request a new reset from the sign in page.
        </p>
      )}

      <Button variant="quiet" size="md" block className="fha-back" onClick={() => navigate('/login', { replace: true })}>
        Back to sign in
      </Button>
    </AuthShell>
  )
}
