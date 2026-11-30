// Delete my account, with type DELETE to confirm. It calls
// /api/delete-account and signs out when the account is gone. Apple's App
// Store rules ask that anyone who can make an account can delete it inside
// the app, so it sits on Workspace (open to every role) and the
// subcontractor portal as well as in Settings.
import { useState } from 'react'
import { supabase } from '../lib/supabase.ts'
import { toastError, toastSuccess } from '../lib/toast.ts'
import { plainError } from '../lib/serviceErrors.ts'

/* Permanent account deletion, wires the existing /api/delete-account
   endpoint (previously mobile-only) into web Settings. Type-to-confirm
   guards the irreversible wipe; on success we sign the user out. */
export default function DeleteAccountRow({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false)
  const [confirmText, setConfirmText] = useState('')
  const [busy, setBusy] = useState(false)

  async function doDelete() {
    if (confirmText.trim().toUpperCase() !== 'DELETE' || busy) return
    setBusy(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token
      if (!token) { toastError('Not signed in', 'Please sign in again.'); setBusy(false); return }
      const res = await fetch('/api/delete-account', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body?.ok) {
        toastError("Couldn't delete account", plainError({ ...body, status: res.status }, 'Try again.'))
        setBusy(false)
        return
      }
      toastSuccess('Account deleted', 'Signing you out…')
      onDone()
    } catch (e: any) {
      toastError("Couldn't delete account", plainError(e, 'Try again.'))
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        style={{ marginTop: 10, background: 'none', border: 'none', padding: '8px 4px', minHeight: 44, color: 'var(--fh-ink-2)', fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 600, cursor: 'pointer', textDecoration: 'underline' }}
      >
        Delete my account
      </button>
    )
  }

  return (
    <div style={{ marginTop: 10, padding: '12px', borderRadius: 10, background: 'rgba(192,57,43,0.08)', border: '1px solid rgba(192,57,43,0.35)' }}>
      <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--v3-danger-text)', marginBottom: 4 }}>Permanently delete your account</div>
      <p style={{ margin: '0 0 10px', fontSize: 14, color: 'var(--fh-ink-2)', lineHeight: 1.5 }}>
        This closes your login and erases your personal data. If you run Fieldhorse alone, every contact, job, quote, invoice, payment, photo, and file is erased too. If you work on a team, the records you created stay with the team and pass to an owner. The only owner of a team has to make someone else an owner first. It can't be undone. Type <strong>DELETE</strong> to confirm.
      </p>
      <input
        type="text"
        value={confirmText}
        onChange={(e) => setConfirmText(e.target.value)}
        placeholder="DELETE"
        aria-label="Type DELETE to confirm account deletion"
        autoCapitalize="characters"
        disabled={busy}
        style={{ width: '100%', boxSizing: 'border-box', padding: '12px 12px', borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--rule)', color: 'var(--ink-strong)', fontFamily: 'var(--font-body)', fontSize: 14, outline: 'none', marginBottom: 10 }}
      />
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" onClick={() => { setOpen(false); setConfirmText('') }} disabled={busy} style={{ flex: 1, padding: '12px', borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--rule)', color: 'var(--ink-strong)', fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700, cursor: 'pointer' }}>Cancel</button>
        <button type="button" onClick={doDelete} disabled={busy || confirmText.trim().toUpperCase() !== 'DELETE'} style={{ flex: 1, padding: '12px', borderRadius: 10, background: 'rgba(192,57,43,0.16)', border: '1px solid rgba(192,57,43,0.5)', color: 'var(--v3-danger-text)', fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700, cursor: 'pointer', opacity: busy || confirmText.trim().toUpperCase() !== 'DELETE' ? 0.5 : 1 }}>
          {busy ? 'Deleting…' : 'Delete forever'}
        </button>
      </div>
    </div>
  )
}

