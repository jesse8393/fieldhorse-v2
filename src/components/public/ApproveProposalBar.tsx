// src/components/public/ApproveProposalBar.tsx
//
// Customer facing approval surface for the /p/:token proposal viewer.
// Cream-paper aesthetic to match the document, not the app chrome.
// Render under the proposal template. When the customer submits, POSTs
// to /api/public-link-approve and flips into a thank-you state.
//
// Self-contained: takes only the token + a couple of derived strings
// for messaging. Caller doesn't need to know about the server contract.
//
// `skin="fieldhorse"` draws the same bar as the bottom onyx capsule of the
// Fieldhorse proposal theme (spec 9.9): the name field and the authority
// checkbox are kept, "Approve this quote" is the one brushed gold action,
// and a linen link opens the request changes form. Only the look changes,
// the state, the checks and the three endpoints are the same code. Without
// a skin the bar is exactly the cream paper panel it always was, so a
// quote that has not picked the new theme looks the same to its customer.

import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Button, Chip, Field, formatMoney } from '../fh'
import { DOC_COLORS } from '../documents/tokens.ts'
import { money } from '../documents/format.ts'
import { companyShortName } from '../../lib/quoteMoney.ts'
import { personFirstName } from '../../lib/quoteView.ts'
import '../documents/fieldhorse-proposal.css'
import './customer-page.css'
import { errorKind, plainError } from '../../lib/serviceErrors.ts'
import { dateAndTime } from '../../lib/dates.ts'

/**
 * What the page found when it read the quote again just before posting an
 * approval: ok to post, the total changed, something else the customer
 * agrees to changed (the lines, the terms, the warranty), the page redrawn
 * from that read no longer offers approval (see PublicDoc), the read
 * failed for a moment (no answer, too many requests, a server error), or
 * the server refused the link itself (revoked, expired, removed), with the
 * error and message it answered.
 */
export type ApproveCheck =
  | 'ok' | 'changed' | 'updated' | 'closed' | 'failed'
  | { refused: { error: string | null; message: string | null } }

// What the customer reads for an error the link answers, the same words
// whether the read before an approval or the approval itself got it.
// A dropped connection, in the homeowner's words: who could not be
// reached, what to tap again and that nothing happened yet (raw-errors-8).
function unreachableText(companyName: string, retry: string, nothingYet: string): string {
  return `We could not reach ${companyName || 'the contractor'} just now. Check your connection and tap ${retry} again. ${nothingYet}`
}

function approveErrorText(error: unknown, message: unknown, docLabel: string, companyName: string, fallback: string): string {
  if (error === 'already_approved') return `This ${docLabel} has already been approved, thank you.`
  if (error === 'expired') return 'This link has expired. Please ask the contractor for a fresh one.'
  if (error === 'revoked') return 'This link is no longer available.'
  if (error === 'quote_expired') return `This quote has expired. Ask ${companyName || 'the contractor'} for an updated one.`
  if (error === 'empty_proposal') return 'This quote is empty, please contact the sender.'
  if (error === 'gone') return `This ${docLabel} is no longer open for approval.`
  return (typeof message === 'string' && message.trim()) || fallback
}

// What a press on Approve or Send request found missing. The buttons are
// never switched off for a missing answer: a press says what is missing on
// the field itself and moves focus there, so a customer is never left with
// a grey button and no reason (first-impression-13, forms-8, a11y-6).
type Missing = { name?: boolean; consent?: boolean; request?: boolean }

const MISSING_NAME = 'Type your full name.'
const MISSING_CONSENT = 'Tick the box to confirm you agree.'
const MISSING_REQUEST = 'Say what you would like changed.'
const MISSING_QUESTION = 'Type your question or answer.'

export default function ApproveProposalBar({
  token,
  companyName,
  contactName,
  contractTotal,
  initialName = '',
  // Reads the quote again before the approval posts; see ApproveCheck.
  onBeforeApprove = null,
  onApproved,
  // Called once a question (a change request) has been sent.
  onRequested = null,
  // The server said the quote is not what the page shows (a 409 or 410 to
  // an approval, a 404, 409 or 410 to a question), so the page should read
  // it again.
  onStale = null,
  // 'proposal' (default) or 'change_order', switches the endpoint and
  // the customer facing copy; the signature mechanics are identical.
  variant = 'proposal',
  // 'fieldhorse' draws the onyx capsule; anything else is the classic panel.
  skin = 'classic',
  // "Ask about this" on an optional item: a new seed opens the request
  // changes form with its text in the box, and its opener (the button
  // tapped) gets focus back on Back. Each tap makes a new object.
  requestSeed = null,
  // False when the request changes endpoint would refuse a question (a
  // declined quote, a job already started, a refused link): the capsule
  // then offers none, and an open question form closes.
  canAsk = true,
  // What the page showed, posted with the approval so the server records
  // it only for that document: { expected_total | expected_amount,
  // expected_updated_at }. A 409 document_changed makes the page read the
  // link again and says why.
  expected = null
}: any) {
  const isCO = variant === 'change_order'
  const firstName = personFirstName(contactName) || ''
  const endpoint = isCO ? '/api/public-co-approve' : '/api/public-link-approve'
  const docLabel = isCO ? 'change order' : 'quote'
  const [name, setName] = useState(initialName)
  const [authorized, setAuthorized] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState<any>(null)
  const [requestMode, setRequestMode] = useState(false)
  const [requestText, setRequestText] = useState('')
  const [requestDone, setRequestDone] = useState<any>(null)

  const capsuleRef = useRef<HTMLElement | null>(null)
  // The thank you that replaces the approve form. The button just pressed
  // is gone with the form, so focus moves to it (a11y-x3).
  const doneRef = useRef<HTMLHeadingElement | null>(null)
  useEffect(() => { if (done) doneRef.current?.focus() }, [done])
  // Where focus goes when the capsule's question form closes: Back returns
  // it to the control that opened the form (the "Ask about this" button
  // tapped, else the question link); a form closed because the server
  // stopped taking questions puts it on the message that says so.
  const openerRef = useRef<HTMLElement | null>(null)
  const questionRef = useRef<HTMLButtonElement | HTMLAnchorElement | null>(null)
  const errorRef = useRef<HTMLDivElement | null>(null)
  const focusOnClose = useRef<'opener' | 'message' | null>(null)
  const askable = canAsk !== false
  // What the last press found missing, and where focus goes to fix it.
  const [missing, setMissing] = useState<Missing>({})
  const nameRef = useRef<HTMLInputElement | null>(null)
  const consentRef = useRef<HTMLInputElement | null>(null)
  const requestRef = useRef<HTMLTextAreaElement | null>(null)
  const ids = useId()
  const nameErrorId = `${ids}-name`
  const consentErrorId = `${ids}-consent`
  const requestErrorId = `${ids}-request`
  const typeName = (value: string) => {
    setName(value)
    if (missing.name) setMissing((m) => ({ ...m, name: false }))
  }
  const tickConsent = (value: boolean) => {
    setAuthorized(value)
    if (missing.consent) setMissing((m) => ({ ...m, consent: false }))
  }
  const typeRequest = (value: string) => {
    setRequestText(value)
    if (missing.request) setMissing((m) => ({ ...m, request: false }))
  }

  const nameGiven = name.trim().length > 1
  // The approve button's own words, for a message that says tap it again.
  const approveLabel = skin === 'fieldhorse' && !isCO ? 'Approve this quote' : 'Approve & notify contractor'
  // A seeded question that is still only its prefilled lead in has nothing
  // to send yet: sending it would pause approval with an empty request.
  const seedText = String(requestSeed?.text || '').trim()
  // A change order takes a plain "No" as an answer; a change to a quote
  // needs a few words to say what.
  const requestGiven = requestText.trim().length >= (isCO ? 2 : 3)
    && !(seedText && requestText.trim() === seedText)

  // A new "Ask about this" opens the request changes form with the item's
  // name in the box, and brings the capsule into view.
  useEffect(() => {
    if (!requestSeed || isCO) return
    openerRef.current = requestSeed.opener ?? null
    setRequestText(String(requestSeed.text || ''))
    setRequestMode(true)
    setError('')
    setMissing({})
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    capsuleRef.current?.scrollIntoView?.({ block: 'center', behavior: reduced ? 'auto' : 'smooth' })
  }, [requestSeed, isCO])

  // A question the server refused makes the page read the link again. Once
  // that read says no question can be sent any more (declined, a job
  // started, the link refused), the question form closes and its message
  // stays with the approve form, so Send request is never a dead button.
  useEffect(() => {
    if (askable || !requestMode) return
    focusOnClose.current = 'message'
    setRequestMode(false)
  }, [askable, requestMode])

  // The classic panel swaps its approve form for the question form and back
  // again, and the button pressed goes with it. Opening the question form
  // puts focus in it (the name first when it is empty), and Back puts focus
  // on the button that opened it, so a keyboard or screen reader user is
  // never dropped onto the page itself (first-impression-23).
  const classicOpenerRef = useRef<HTMLButtonElement | null>(null)
  const classicSwapped = useRef(false)
  const swapClassic = (open: boolean) => {
    classicSwapped.current = true
    setError('')
    setMissing({})
    setRequestMode(open)
  }
  useEffect(() => {
    if (!classicSwapped.current) return
    classicSwapped.current = false
    if (!requestMode) classicOpenerRef.current?.focus()
    else (name.trim().length > 1 ? requestRef : nameRef).current?.focus()
    // Only a swap moves focus, not typing in the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestMode, requestDone])

  useEffect(() => {
    const target = focusOnClose.current
    if (requestMode || !target) return
    focusOnClose.current = null
    const opener = openerRef.current
    const el = target === 'message' ? errorRef.current
      : opener?.isConnected ? opener
      : questionRef.current
    el?.focus()
  }, [requestMode])

  async function submit(e: any) {
    e?.preventDefault?.()
    if (busy) return
    // Something is missing: say what, on the field, and go there. The name
    // comes first, as it does on the form.
    if (!nameGiven || !authorized) {
      setError('')
      setMissing({ name: !nameGiven, consent: !authorized })
      ;(nameGiven ? consentRef : nameRef).current?.focus()
      return
    }
    setMissing({})
    setBusy(true)
    setError('')
    try {
      // Nothing posts until the quote on the page is the quote on the server.
      if (onBeforeApprove) {
        const check: ApproveCheck = await onBeforeApprove()
        if (typeof check === 'object') {
          throw new Error(approveErrorText(check.refused.error, check.refused.message, docLabel, companyName, 'This link is no longer available.'))
        }
        if (check === 'changed') throw new Error('This quote was just updated. Please review the new total.')
        if (check === 'updated') throw new Error('This quote was just updated. Please review it before approving.')
        if (check === 'closed') throw new Error(`This ${docLabel} is no longer open for approval.`)
        if (check === 'failed') throw new Error('We could not check this quote for updates. Please try again.')
      }
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          signature_name: name.trim(),
          note: note.trim() || null,
          ...(expected || {})
        })
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body?.ok) {
        const friendly = approveErrorText(body?.error, body?.message, docLabel, companyName, 'We could not record your approval. Please try again.')
        // Already approved, closed, expired or revoked: the page is stale.
        if (res.status === 409 || res.status === 410) onStale?.()
        throw new Error(friendly)
      }
      const approved = {
        name: body.signed_by || name.trim(),
        at: body.approved_at || new Date().toISOString()
      }
      setDone(approved)
      // The page reads the link again; it gets who approved and when, for a
      // link that does not say so itself.
      onApproved?.(approved)
    } catch (err: any) {
      setError(errorKind(err) === 'offline'
        ? unreachableText(companyName, approveLabel, 'Nothing was approved yet.')
        : plainError(err, 'We could not record your approval. Please try again.'))
    } finally {
      setBusy(false)
    }
  }

  async function submitChangeRequest(e: any) {
    e?.preventDefault?.()
    if (busy) return
    if (!nameGiven || !requestGiven) {
      setError('')
      setMissing({ name: !nameGiven, request: !requestGiven })
      ;(nameGiven ? requestRef : nameRef).current?.focus()
      return
    }
    setMissing({})
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/public-link-request-changes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          requester_name: name.trim(),
          request_text: requestText.trim()
        })
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body?.ok) {
        const friendly =
          body?.error === 'already_approved' ? `This ${docLabel} has already been approved.`
          : body?.error === 'expired' ? 'This link has expired. Please ask the contractor for a fresh one.'
          : body?.error === 'revoked' ? 'This link is no longer available.'
          : body?.error === 'gone' ? (isCO ? 'This change order is no longer open.' : 'This quote is no longer open for changes.')
          : body?.error === 'rate_limited' ? 'Too many requests. Please wait a minute and try again.'
          : body?.message || 'We could not send your request. Please try again.'
        // Revoked or expired (404), already approved (409), declined, a job
        // started or the quote gone (410): the page is stale, as after a
        // refused approval, so it reads the link again.
        if (res.status === 404 || res.status === 409 || res.status === 410) onStale?.()
        throw new Error(friendly)
      }
      setRequestDone({
        name: body.requested_by || name.trim(),
        at: body.requested_at || new Date().toISOString()
      })
      onRequested?.()
    } catch (err: any) {
      setError(errorKind(err) === 'offline'
        ? unreachableText(companyName, isCO ? 'Send message' : 'Send request', isCO ? 'Your message was not sent yet.' : 'Your request was not sent yet.')
        : plainError(err, 'We could not send your request. Please try again.'))
    } finally {
      setBusy(false)
    }
  }

  if (skin === 'fieldhorse' && !isCO) {
    return (
      <FieldhorseCapsule
        capsuleRef={capsuleRef}
        companyName={companyName}
        contactName={contactName}
        contractTotal={contractTotal}
        name={name}
        setName={typeName}
        note={note}
        setNote={setNote}
        authorized={authorized}
        setAuthorized={tickConsent}
        requestText={requestText}
        setRequestText={typeRequest}
        busy={busy}
        error={error}
        missing={missing}
        nameRef={nameRef}
        consentRef={consentRef}
        requestRef={requestRef}
        consentErrorId={consentErrorId}
        askName={!initialName}
        done={done}
        doneRef={doneRef}
        requestDone={requestDone}
        requestMode={requestMode}
        canAsk={askable}
        questionRef={questionRef}
        errorRef={errorRef}
        openRequest={() => { setError(''); setMissing({}); openerRef.current = null; setRequestMode(true) }}
        closeRequest={() => { setError(''); setMissing({}); focusOnClose.current = 'opener'; setRequestMode(false) }}
        onApprove={submit}
        onSendRequest={submitChangeRequest}
      />
    )
  }

  if (requestDone && isCO) {
    // A question about a change order leaves it open: the customer can
    // still approve it here.
    return (
      <div style={panelStyle} aria-live="polite">
        <div style={eyebrowStyle}>Message sent</div>
        <h2 style={headlineStyle}>Your message is with {companyName || 'the contractor'}.</h2>
        <p style={bodyStyle}>
          They will be in touch. This change is not approved unless you approve it.
        </p>
        <button
          type="button"
          onClick={() => { setRequestDone(null); setRequestText(''); swapClassic(false) }}
          style={{ ...secondaryButtonStyle, width: '100%' }}
        >
          Back to the change order
        </button>
        <div style={metaRowStyle}>
          <span>Sent by</span>
          <strong style={{ color: '#141414' }}>{requestDone.name}</strong>
          <span style={dotStyle} aria-hidden="true" />
          <span>{formatStamp(requestDone.at)}</span>
        </div>
      </div>
    )
  }

  if (requestDone) {
    return (
      <div style={panelStyle} aria-live="polite">
        <div style={eyebrowStyle}>Changes requested</div>
        <h2 style={headlineStyle}>Your feedback is with the contractor.</h2>
        <p style={bodyStyle}>
          {companyName || 'The contractor'} will review your request and send a revised quote before approval.
        </p>
        <div style={metaRowStyle}>
          <span>Requested by</span>
          <strong style={{ color: '#141414' }}>{requestDone.name}</strong>
          <span style={dotStyle} aria-hidden="true" />
          <span>{formatStamp(requestDone.at)}</span>
        </div>
      </div>
    )
  }

  if (done) {
    return (
      <div style={panelStyle} aria-live="polite">
        <div style={eyebrowStyle}>Approved</div>
        <h2 style={headlineStyle} ref={doneRef} tabIndex={-1}>
          Thanks, {done.name.split(' ')[0] || done.name}.
        </h2>
        <p style={bodyStyle}>
          {companyName ? `${companyName} has been notified` : 'The contractor has been notified'} of your approval{contactName ? ` for ${contactName}` : ''}.
          You can reopen this link to view the approved {docLabel}.
        </p>
        <div style={metaRowStyle}>
          <span>Signed as</span>
          <strong style={{ color: '#141414' }}>{done.name}</strong>
          <span style={dotStyle} aria-hidden="true" />
          <span>{formatStamp(done.at)}</span>
        </div>
      </div>
    )
  }

  if (requestMode) {
    // A change order takes a question, or a no, in the same form; a quote
    // takes a request for changes.
    const missingText = isCO ? MISSING_QUESTION : MISSING_REQUEST
    return (
      <form style={panelStyle} className="pd-approve" onSubmit={submitChangeRequest} noValidate>
        <div className="pd-approve__lead">
          <div style={eyebrowStyle}>{isCO ? 'Not ready to approve?' : 'Request changes'}</div>
          <h2 style={headlineStyle}>{isCO ? 'Ask a question or say no' : 'What should be revised?'}</h2>
          <p style={bodyStyle}>
            {isCO
              ? `Tell ${companyName || 'the contractor'} what you would like to know, or that you do not want this change. Nothing is approved until you approve it.`
              : `Tell ${companyName || 'the contractor'} what needs attention. Approval will pause until a revised quote is sent.`}
          </p>
        </div>

        <div className="pd-approve__form">
        <label style={fieldStackStyle}>
          <span style={labelStyle}>Your full name</span>
          <input
            ref={nameRef}
            type="text"
            autoComplete="name"
            aria-required="true"
            aria-invalid={missing.name ? true : undefined}
            aria-describedby={missing.name ? nameErrorId : undefined}
            disabled={busy}
            value={name}
            onChange={(e) => typeName(e.target.value)}
            style={missing.name ? invalidInputStyle : inputStyle}
          />
          {missing.name && <span id={nameErrorId} role="alert" style={fieldErrorStyle}>{MISSING_NAME}</span>}
        </label>

        <label style={fieldStackStyle}>
          <span style={labelStyle}>{isCO ? 'Your message' : 'Changes needed'}</span>
          <textarea
            ref={requestRef}
            rows={4}
            aria-required="true"
            aria-invalid={missing.request ? true : undefined}
            aria-describedby={missing.request ? requestErrorId : undefined}
            maxLength={2000}
            disabled={busy}
            value={requestText}
            onChange={(e) => typeRequest(e.target.value)}
            placeholder={isCO ? 'Your question about the change, or why it is not for you' : 'Describe the scope, price, timing, or terms you want updated'}
            style={{ ...(missing.request ? invalidInputStyle : inputStyle), resize: 'vertical', minHeight: 96 }}
          />
          {missing.request && <span id={requestErrorId} role="alert" style={fieldErrorStyle}>{missingText}</span>}
        </label>

        {error && <div role="alert" style={errorStyle}>{error}</div>}

        <div style={actionRowStyle}>
          <button
            type="button"
            disabled={busy}
            onClick={() => swapClassic(false)}
            style={secondaryButtonStyle}
          >
            Back
          </button>
          <button
            type="submit"
            disabled={busy}
            style={{
              ...buttonStyle,
              flex: 1,
              width: 'auto',
              opacity: busy ? 0.55 : 1,
              cursor: busy ? 'progress' : 'pointer'
            }}
          >
            {busy ? 'Sending...' : isCO ? 'Send message' : 'Send request'}
          </button>
        </div>
        </div>
      </form>
    )
  }

  return (
    // On a laptop or an iPad the card is as wide as the letter, and what is
    // being approved sits beside the form (customer-page.css), so no field
    // or consent line runs the width of the page. On a phone they stack.
    <form style={panelStyle} className="pd-approve" onSubmit={submit} noValidate>
      <div className="pd-approve__lead">
      <div style={eyebrowStyle}>Approve this {docLabel}</div>
      {/* A question to the customer about the job, by first name: "Ready to
          start, Dana?". A company has no first name, so it reads "Ready to
          start?", as the other skin does. */}
      <h2 style={headlineStyle}>
        {isCO ? 'Approve this change?' : `Ready to start${firstName ? `, ${firstName}` : ''}?`}
      </h2>
      <p style={bodyStyle}>
        {initialName ? 'Check your name, tick the box, then approve.' : 'Type your full name, tick the box, then approve.'}
        {/* On a quote the card sits right after the totals, with the terms
            after it (first-impression-3), so it names this quote, not
            what is above. */}
        {isCO
          ? ' That approves the change in scope and price shown above.'
          : ' That approves the scope, line items and terms of this quote.'}
        {companyName ? ` ${companyName} will be notified instantly.` : ''}
        {contractTotal != null
          ? <> The {isCO ? 'updated contract total' : 'approved quote total'} is <strong style={{ color: '#141414' }}>{moneyFmt(contractTotal)}</strong>.</>
          : null}
      </p>
      </div>

      <div className="pd-approve__form">
      <label style={fieldStackStyle}>
        <span style={labelStyle}>Your full name</span>
        <input
          ref={nameRef}
          type="text"
          autoComplete="name"
          aria-required="true"
          aria-invalid={missing.name ? true : undefined}
          aria-describedby={missing.name ? nameErrorId : undefined}
          disabled={busy}
          value={name}
          onChange={(e) => typeName(e.target.value)}
          style={missing.name ? invalidInputStyle : inputStyle}
        />
        {missing.name && <span id={nameErrorId} role="alert" style={fieldErrorStyle}>{MISSING_NAME}</span>}
      </label>

      <label style={fieldStackStyle}>
        <span style={labelStyle}>Note for the contractor (optional)</span>
        <textarea
          rows={2}
          disabled={busy}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Anything you want them to know before they start"
          style={{ ...inputStyle, resize: 'vertical', minHeight: 64 }}
        />
      </label>

      <label style={missing.consent ? invalidCheckboxRowStyle : checkboxRowStyle}>
        <input
          ref={consentRef}
          type="checkbox"
          checked={authorized}
          aria-required="true"
          aria-invalid={missing.consent ? true : undefined}
          aria-describedby={missing.consent ? consentErrorId : undefined}
          disabled={busy}
          onChange={(e) => tickConsent(e.target.checked)}
          // The cream panel is the same in Day and in Night, so the box
          // is drawn light in both: at night an empty box drew dark and
          // read as filled in.
          style={{ flex: 'none', margin: 0, width: 24, height: 24, cursor: 'pointer', accentColor: 'var(--fh-gold)', colorScheme: 'light' }}
        />
        <span>
          I have the authority to approve this {docLabel} on behalf of {contactName || 'the property owner'}, and I agree to the scope and terms {isCO ? 'shown above' : 'of this quote'}. Approving creates a binding record with my name, the date, and my IP address.
        </span>
      </label>
      {missing.consent && <div id={consentErrorId} role="alert" style={{ ...fieldErrorStyle, margin: '0 0 16px' }}>{MISSING_CONSENT}</div>}

      {error && (
        <div role="alert" style={errorStyle}>
          {error}
        </div>
      )}

      <button
        type="submit"
        disabled={busy}
        style={{
          ...buttonStyle,
          opacity: busy ? 0.55 : 1,
          cursor: busy ? 'progress' : 'pointer'
        }}
      >
        {busy ? 'Recording approval…' : 'Approve & notify contractor'}
      </button>
      <button
        ref={classicOpenerRef}
        type="button"
        disabled={busy}
        onClick={() => swapClassic(true)}
        style={{ ...secondaryButtonStyle, width: '100%', marginTop: 8 }}
      >
        {isCO ? 'Ask a question or say no' : 'Request changes'}
      </button>
      </div>
    </form>
  )
}

type CapsuleProps = {
  capsuleRef: { current: HTMLElement | null }
  companyName: string
  contactName: string
  contractTotal: number | null
  name: string
  setName: (v: string) => void
  note: string
  setNote: (v: string) => void
  authorized: boolean
  setAuthorized: (v: boolean) => void
  requestText: string
  setRequestText: (v: string) => void
  busy: boolean
  error: string
  /** What the last press found missing; each shows on its own field. */
  missing: Missing
  nameRef: { current: HTMLInputElement | null }
  consentRef: { current: HTMLInputElement | null }
  requestRef: { current: HTMLTextAreaElement | null }
  consentErrorId: string
  /** The name field starts empty, so the lead sentence asks for it. */
  askName: boolean
  done: { name: string; at: string } | null
  /** The thank you heading, which takes focus once the approval is in. */
  doneRef: { current: HTMLHeadingElement | null }
  requestDone: { name: string; at: string } | null
  requestMode: boolean
  /** The server still takes a question, so the question link may show. */
  canAsk: boolean
  /** The question link, for focus after Back. */
  questionRef: { current: HTMLButtonElement | HTMLAnchorElement | null }
  /** The message under the fields, for focus when the question form closes on it. */
  errorRef: { current: HTMLDivElement | null }
  openRequest: () => void
  closeRequest: () => void
  onApprove: (e: unknown) => void
  onSendRequest: (e: unknown) => void
}

// Only the Approve button (or Send request) submits. Return anywhere else
// in the capsule's form would submit it implicitly, from the name field or
// from the ticked authority box alike, so it is swallowed everywhere but
// in a note (a new line) and on a button or link (which it presses), and
// never while an input method is composing a word.
function swallowReturn(e: KeyboardEvent<HTMLFormElement>) {
  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
  const tag = (e.target as HTMLElement | null)?.tagName
  if (tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'A') return
  e.preventDefault()
}

// The capsule: onyx, rounded 28, the one gold button inside it.
function FieldhorseCapsule(p: CapsuleProps) {
  const company = p.companyName?.trim() || ''
  const who = company || 'the contractor'
  // "Ask Parker a question first", but "Ask The Concrete Guys" in full: the
  // short name the page's steps use (quoteMoney.ts).
  const askName = companyShortName(company, 'the contractor')
  // Each form has its own key, so switching between asking and approving
  // mounts a new form instead of reusing the old one's elements. Reused,
  // the Back button just tapped (type button) became Approve (type submit)
  // in the re-render that runs before the browser finishes the tap, and
  // the tap then submitted the approval. A removed button submits nothing.
  const shell = (children: import('react').ReactNode, onSubmit?: (e: unknown) => void, formKey?: string) => {
    const props = {
      className: 'fhp-dock',
      ref: p.capsuleRef as import('react').Ref<HTMLDivElement>
    }
    return (
      <div {...props}>
        {onSubmit ? (
          <form key={formKey} className="fhp-capsule fh-onyx-scope fh-grain" onSubmit={onSubmit} onKeyDown={swallowReturn} noValidate>{children}</form>
        ) : (
          <section className="fhp-capsule fh-onyx-scope fh-grain" aria-live="polite">{children}</section>
        )}
      </div>
    )
  }

  if (p.requestDone) {
    return shell(
      <>
        <Chip label="Changes requested" tone="info" dot />
        <h2 className="fhp-capsule__title">Your feedback is with the contractor.</h2>
        <p className="fhp-capsule__text">
          {company || 'The contractor'} will review your request and send a revised quote before approval.
        </p>
        <p className="fhp-capsule__meta">
          Requested by {p.requestDone.name}, {formatStamp(p.requestDone.at)}
        </p>
      </>
    )
  }

  if (p.done) {
    return shell(
      <>
        <Chip label="Approved" tone="success" dot />
        <h2 className="fhp-capsule__title" ref={p.doneRef} tabIndex={-1}>Thanks, {personFirstName(p.done.name) || p.done.name}.</h2>
        <p className="fhp-capsule__text">
          {company ? `${company} has been notified` : 'The contractor has been notified'} of your approval{p.contactName ? ` for ${p.contactName}` : ''}.
          You can reopen this link to view the approved quote.
        </p>
        <p className="fhp-capsule__meta">
          Signed as {p.done.name}, {formatStamp(p.done.at)}
        </p>
      </>
    )
  }

  if (p.requestMode) {
    return shell(
      <>
        <h2 className="fhp-capsule__title">What would you like to ask or change?</h2>
        <p className="fhp-capsule__text">
          Tell {who} what you need. Approval will pause until a revised quote is sent.
        </p>
        <div className="fhp-capsule__fields">
          <Field
            ref={p.nameRef}
            label="Your full name"
            autoComplete="name"
            autoCapitalize="words"
            aria-required="true"
            disabled={p.busy}
            value={p.name}
            onChange={(e) => p.setName(e.target.value)}
            error={p.missing.name ? MISSING_NAME : undefined}
          />
          <Field
            ref={p.requestRef}
            multiline
            label="Changes needed"
            rows={4}
            aria-required="true"
            maxLength={2000}
            autoFocus
            disabled={p.busy}
            value={p.requestText}
            onChange={(e) => p.setRequestText(e.target.value)}
            placeholder="Describe the scope, price, timing, or terms you want updated"
            error={p.missing.request ? MISSING_REQUEST : undefined}
          />
        </div>
        {p.error && <div role="alert" className="fhp-error" ref={p.errorRef} tabIndex={-1}>{p.error}</div>}
        <div className="fhp-actions fhp-actions--row">
          <Button variant="secondary" size="lg" disabled={p.busy} onClick={p.closeRequest}>Back</Button>
          <Button variant="primary" size="lg" block type="submit" loading={p.busy}>
            Send request
          </Button>
        </div>
      </>,
      p.onSendRequest,
      'ask'
    )
  }

  return shell(
    <>
      <h2 className="fhp-capsule__title">Ready to start?</h2>
      <p className="fhp-capsule__text">
        {p.askName ? 'Type your full name, tick the box, then approve.' : 'Check your name, tick the box, then approve.'}
        {' '}That approves the scope, line items, and terms above.
        {company ? ` ${company} will be notified instantly.` : ''}
        {p.contractTotal != null
          ? <> The approved quote total is <strong>{formatMoney(p.contractTotal)}</strong>.</>
          : null}
      </p>
      <div className="fhp-capsule__fields">
        <Field
          ref={p.nameRef}
          label="Your full name"
          autoComplete="name"
          autoCapitalize="words"
          aria-required="true"
          disabled={p.busy}
          value={p.name}
          onChange={(e) => p.setName(e.target.value)}
          error={p.missing.name ? MISSING_NAME : undefined}
        />
        <Field
          multiline
          label="Note for the contractor"
          rows={2}
          disabled={p.busy}
          value={p.note}
          onChange={(e) => p.setNote(e.target.value)}
          placeholder="Anything you want them to know before they start"
        />
        <div>
          <label className={p.missing.consent ? 'fhp-check is-invalid' : 'fhp-check'}>
            <input
              ref={p.consentRef}
              type="checkbox"
              checked={p.authorized}
              aria-required="true"
              aria-invalid={p.missing.consent ? true : undefined}
              aria-describedby={p.missing.consent ? p.consentErrorId : undefined}
              disabled={p.busy}
              onChange={(e) => p.setAuthorized(e.target.checked)}
            />
            <span>
              I have the authority to approve this quote on behalf of {p.contactName || 'the property owner'}, and I agree to the scope and terms shown above. Approving creates a binding record with my name, the date, and my IP address.
            </span>
          </label>
          {p.missing.consent && <p id={p.consentErrorId} role="alert" className="fhp-check__error">{MISSING_CONSENT}</p>}
        </div>
      </div>
      {p.error && <div role="alert" className="fhp-error" ref={p.errorRef} tabIndex={-1}>{p.error}</div>}
      <div className="fhp-actions">
        <Button variant="primary" size="lg" block type="submit" loading={p.busy}>
          Approve this quote
        </Button>
        {p.canAsk && (
          <Button ref={p.questionRef} variant="quiet" size="md" block className="fhp-question" disabled={p.busy} onClick={p.openRequest}>
            Ask {askName} a question first
          </Button>
        )}
      </div>
    </>,
    p.onApprove,
    'approve'
  )
}

// The total the customer agrees to, to the cent.
function moneyFmt(n: any) {
  return money(n, { cents: true })
}

function formatStamp(iso: any) {
  try {
    return dateAndTime(iso, { year: true })
  } catch { return '' }
}

const panelStyle: import('react').CSSProperties = {
  // The letter's width under a quote (customer-page.css), 760 px elsewhere.
  maxWidth: 'var(--pd-width, 760px)',
  margin: '24px auto 0',
  padding: '24px 24px 24px',
  borderRadius: 10,
  background: '#F2EDE4',
  border: '1px solid rgba(173, 64, 41, 0.45)',
  boxShadow: '0 24px 64px -32px rgba(20, 20, 20, 0.25)',
  fontFamily: 'var(--font-body)',
  color: '#141414'
}

const eyebrowStyle: import('react').CSSProperties = {
  fontSize: 12, fontWeight: 700, letterSpacing: 0,
  color: '#7A5A1F', marginBottom: 8
}

const headlineStyle: import('react').CSSProperties = {
  margin: 0,
  fontFamily: 'var(--font-display)',
  fontSize: 24, fontWeight: 400, color: '#141414',
  letterSpacing: 0
}

const bodyStyle: import('react').CSSProperties = {
  margin: '12px 0 16px',
  fontSize: 14, lineHeight: 1.55, color: '#141414'
}

const fieldStackStyle: import('react').CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12
}

const labelStyle: import('react').CSSProperties = {
  fontSize: 12, fontWeight: 700,
  letterSpacing: 0,
  color: '#5C5C5C'
}

const inputStyle: import('react').CSSProperties = {
  padding: '12px 12px',
  borderRadius: 10,
  background: '#F2EDE4',
  border: '1px solid #5C5C5C',
  color: '#141414',
  fontFamily: 'var(--font-body)',
  fontSize: 14,
  outline: 'none',
  width: '100%',
  boxSizing: 'border-box'
}

// The consent row: a 24 px box, 14 px words and a 44 px target, the same
// as the Fieldhorse skin's.
const checkboxRowStyle: import('react').CSSProperties = {
  display: 'flex', alignItems: 'flex-start', gap: 12,
  minHeight: 44,
  margin: '8px 0 12px',
  fontSize: 14, lineHeight: 1.45, color: '#141414',
  cursor: 'pointer'
}

// A press found this answer missing: the field is outlined in danger red
// and says what to do under it.
const invalidCheckboxRowStyle: import('react').CSSProperties = {
  ...checkboxRowStyle,
  margin: '8px 0 8px',
  outline: '2px solid #C0392B',
  outlineOffset: 6,
  borderRadius: 7
}

const fieldErrorStyle: import('react').CSSProperties = {
  display: 'block',
  fontSize: 14, lineHeight: 1.4, fontWeight: 600,
  color: '#7E2419'
}

const invalidInputStyle: import('react').CSSProperties = {
  ...inputStyle,
  border: '2px solid #C0392B'
}

const buttonStyle: import('react').CSSProperties = {
  display: 'block', width: '100%',
  minHeight: 44,
  padding: '0 16px',
  borderRadius: 10, border: 'none',
  // The brand copper, with the white it was chosen to carry. Dark text on
  // copper reads at about 3 to 1, below what a customer needs.
  background: 'var(--fh-gold)',
  color: 'var(--fh-on-gold)',
  fontFamily: 'var(--font-body)',
  fontSize: 14, fontWeight: 700,
  letterSpacing: 0,
  boxShadow: '0 6px 16px rgba(173, 64, 41, 0.3)'
}

const secondaryButtonStyle: import('react').CSSProperties = {
  minHeight: 44,
  padding: '0 16px',
  borderRadius: 10,
  border: '1px solid #5C5C5C',
  background: '#F2EDE4',
  color: '#141414',
  fontFamily: 'var(--font-body)',
  fontSize: 14,
  fontWeight: 700,
  cursor: 'pointer'
}

const actionRowStyle: import('react').CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8
}

const errorStyle: import('react').CSSProperties = {
  padding: '12px 12px',
  borderRadius: 10,
  background: 'rgba(192, 57, 43, 0.10)',
  border: '1px solid rgba(192, 57, 43, 0.4)',
  color: '#7E2419',
  fontSize: 14, lineHeight: 1.4,
  marginBottom: 12
}

const metaRowStyle: import('react').CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
  fontSize: 12, color: '#5C5C5C',
  paddingTop: 12, marginTop: 16,
  // A paper colored divider on the paper colored panel was invisible.
  borderTop: `1px solid ${DOC_COLORS.rule}`
}

const dotStyle: import('react').CSSProperties = {
  display: 'inline-block', width: 3, height: 3, borderRadius: 10,
  background: 'var(--fh-gold)'
}
