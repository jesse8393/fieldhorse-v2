// Invite a teammate, /team/invite (Phase 9, Task 14, D57). It took the
// place of the invite dialog on the Team page: an email and a role, one
// gold Create invite, then whether the email went out, the accept link to
// copy, and Done back to Team.
// Only roles strictly below the caller's tier can be invited, mirroring
// the server guard in org-invite-create.js, so an admin cannot mint an
// owner or another admin from here.

import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Field } from '../components/fh'
import CreateShell, { Choices } from './new/CreateShell.tsx'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { orgInviteCreate } from '../lib/orgApi.ts'
import type { OrgRole } from '../lib/permissions.ts'
import { ORG_ROLES } from '../lib/permissions.ts'
import { toastError, toastSuccess } from '../lib/toast.ts'
import { hapticMedium, hapticTap } from '../lib/haptics.ts'
import { plainError } from '../lib/serviceErrors.ts'
import { isEmail } from '../lib/clients.ts'

const ROLE_TIER: Record<string, number> = { crew: 0, foreman: 1, manager: 2, admin: 3, owner: 4 }

function capitalize(s: string) {
  return s ? s[0].toUpperCase() + s.slice(1) : s
}

export default function TeamInvite() {
  const navigate = useNavigate()
  const { role: callerRole, canInviteMembers } = useMembership()
  const callerTier = ROLE_TIER[callerRole || ''] ?? 0
  const invitableRoles = ORG_ROLES.filter((r) => (ROLE_TIER[r] ?? 0) < callerTier)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<OrgRole>('crew')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | undefined>()
  // What is wrong with the email is the email field's error (forms-19).
  const [emailError, setEmailError] = useState<string | undefined>()
  const [acceptUrl, setAcceptUrl] = useState<string | null>(null)
  // Whether the invite email went out: the server sends one when it can and
  // says how it went. 'unknown' is an answer that did not say.
  const [emailed, setEmailed] = useState<'sent' | 'failed' | 'unknown'>('unknown')
  const [copied, setCopied] = useState(false)

  function goBack() {
    hapticTap()
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) navigate(-1)
    else navigate('/team', { replace: true })
  }

  async function create() {
    if (sending) return
    const trimmed = email.trim().toLowerCase()
    if (!trimmed || !isEmail(trimmed)) {
      setEmailError(trimmed ? 'Enter an email like name@example.com.' : 'Enter the teammate’s email.')
      return
    }
    setSending(true)
    setError(undefined)
    try {
      const res = await orgInviteCreate(trimmed, role)
      hapticMedium()
      setEmailed(res.email?.sent === true ? 'sent' : res.email ? 'failed' : 'unknown')
      setAcceptUrl(res.accept_url)
    } catch (e: any) {
      setError(plainError(e, 'Could not create the invite.'))
    } finally {
      setSending(false)
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      toastSuccess('Link copied')
    } catch {
      toastError('Copy failed, touch and hold to copy')
    }
  }

  if (!canInviteMembers) {
    return (
      <CreateShell title="Invite teammate" saveLabel="Back to Team" backTo="/team" onSave={goBack}>
        <p className="fhnew-lede">Only an owner, admin or manager can invite teammates.</p>
      </CreateShell>
    )
  }

  if (acceptUrl) {
    const to = email.trim().toLowerCase()
    // The owner is told whether the teammate was emailed (first-impression-m4).
    // When the email went out, Done is the main button. When it did not, the
    // link is the only way in: the sentence says so in the error style and
    // copying the link is the main button, which becomes Done once copied.
    if (emailed === 'sent') {
      return (
        <CreateShell title="Invite created" saveLabel="Done" backTo="/team" onSave={goBack}>
          <p className="fhnew-lede">We emailed the invite to {to}. You can also copy the link and text it.</p>
          <Field label="Invite link" value={acceptUrl} readOnly onChange={() => {}} onFocus={(e) => e.currentTarget.select()} />
          <div className="fhnew-rows">
            <Button variant="secondary" size="lg" onClick={() => copy(acceptUrl)}>Copy link</Button>
          </div>
        </CreateShell>
      )
    }
    return (
      <CreateShell
        title="Invite created"
        saveLabel={copied ? 'Done' : 'Copy link'}
        backTo="/team"
        onSave={copied ? goBack : () => copy(acceptUrl)}
      >
        <p className="fhnew-error" role="alert">
          {emailed === 'failed'
            ? 'The email did not go out. Copy the link and send it yourself.'
            : 'We could not tell whether the email went out. Copy the link and send it yourself.'}
        </p>
        <p className="fhnew-lede">The invite for {to} is ready. They open the link to make their account and join as {capitalize(role)}.</p>
        <Field label="Invite link" value={acceptUrl} readOnly onChange={() => {}} onFocus={(e) => e.currentTarget.select()} />
        {copied && (
          <div className="fhnew-rows">
            <Button variant="secondary" size="lg" onClick={() => copy(acceptUrl)}>Copy link again</Button>
          </div>
        )}
      </CreateShell>
    )
  }

  return (
    <CreateShell title="Invite teammate" saveLabel="Create invite" saving={sending} error={error} backTo="/team" onSave={create}>
      <p className="fhnew-lede">Add someone to the field. They get a link to make their account and join with the role you pick.</p>
      <Field
        label="Email"
        required
        type="email"
        inputMode="email"
        autoComplete="off"
        value={email}
        placeholder="teammate@company.com"
        error={emailError}
        onChange={(e) => { setEmail(e.target.value); setError(undefined); setEmailError(undefined) }}
      />
      <Choices
        label="Role"
        options={invitableRoles.map((r) => ({ value: r, label: capitalize(r) }))}
        value={role}
        onChange={(v) => setRole((v || role) as OrgRole)}
      />
    </CreateShell>
  )
}
