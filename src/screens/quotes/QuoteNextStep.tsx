// The quote's next step, as the quote screen's capsule and the foot of the
// proposal preview both show it: one component over one state, so the two
// places can never disagree about what the gold button does, and neither
// can send a quote the other already sent.
//
// What leads comes from quoteNextStep.ts, by status. This file adds what a
// screen needs around it: the customer's email read fresh, the send itself
// (kept app wide in lib/invoiceSends, so leaving the screen never loses
// it), Mark as sent, Make this a job, and the reasons a button waits.
//
// A customer with no email on file is not a dead end. The address is asked
// for right here, saved to the client and the quote sends in the same tap.
// With a phone on file, Text the link opens the phone's Messages app with
// the customer link written out. Fieldhorse sends nothing for that: the
// person presses send in Messages. A draft's link opens a proposal nobody
// can approve, so the quote is marked sent as Messages opens, and the
// screen says so: the toast Mark as sent shows, and until the person
// leaves the quote the capsule reads "Marked as sent when Messages
// opened." with Not sent yet, which puts it back as it was.

import { useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { onlineManager, useQueryClient } from '@tanstack/react-query'
import { MessageSquare, RotateCcw } from 'lucide-react'
import { Button, Field } from '../../components/fh'
import { useProfile } from '../../contexts/ProfileContext.tsx'
import { linkedClientEmailKey, useLinkedClientEmail } from '../../lib/queries.ts'
import { isEmail, syncClientContact } from '../../lib/clients.ts'
import { buildPublicUrl, newPublicToken } from '../../lib/publicLink.ts'
import { customerEmail } from '../../lib/customerEmail.ts'
import { invalidateAfterQuoteWrite, makeJobFromQuote, plainQuoteError } from '../../lib/quotes.ts'
import { recordRoute } from '../../lib/records.ts'
import { pdfHandedOverLine } from '../../lib/nativeShell.ts'
import { previewAsName } from '../../lib/quoteView.ts'
import { hapticTap } from '../../lib/haptics.ts'
import { useSecondTap } from '../../lib/secondTap.ts'
import { sendKey, startSend, useSendInFlight } from '../../lib/invoiceSends.ts'
import { toastError, toastSuccess } from '../../lib/toast.ts'
import { useOnline } from '../../lib/connection.ts'
import { quoteStatusView, type QuoteWithClient } from './quoteShape.ts'
import {
  canMarkSent, companyFromProfile, downloadQuotePdf, type Company, markQuoteSent, mintQuoteLink, quoteLinksKey, sendQuoteByEmail, type SentMark, unmarkQuoteSent
} from './quoteDocument.ts'
import { changedLine, changedSinceSent, expiredLine, isQuoteExpired, quoteNextStep, requestLine, textLinkHref, waitingLine, type QuoteStepButton } from './quoteNextStep.ts'

// What Approve, Send and the share rows say when the lines could not be
// read: never that there are none.
export const LINES_FAILED = "We couldn't load the lines."

/** What a quote marked sent by hand says, from Mark as sent or from Text the link. */
const MARKED_SENT = ['Quote marked as sent', 'Recorded that you shared the quote with the customer.'] as const

// With no signal a send says so at once and stays undone (states-x2).
// TanStack parks a read until the signal is back and then runs it by
// itself, so a send that waited on the company read spun with no word and
// went out later with no new tap.
export const NO_SIGNAL = 'No signal. The quote is not sent. Send it when the signal is back.'
// Send again on a quote that is already out: it was sent before, so the
// line under "Sent 2d ago" says only that this send did not go.
export const NO_SIGNAL_AGAIN = 'No signal. Nothing went out this time. Send it again when the signal is back.'

export type QuoteBusy = 'send' | 'mark' | 'unmark' | 'text' | 'share' | 'pdf' | 'download' | 'esign' | 'job' | 'delete' | 'revise' | 'lost' | 'reopen' | 'duplicate' | 'customer' | null

/**
 * One action at a time on a quote screen. The flag is also read at once
 * through a ref: two taps in one frame both saw null. `settling` turns away
 * a tap that lands just after the rows moved under the thumb.
 */
export function useQuoteRun(userId: string | undefined, settling: () => boolean = () => false) {
  const [busy, setBusy] = useState<QuoteBusy>(null)
  const busyRef = useRef<QuoteBusy>(null)
  async function run(kind: Exclude<QuoteBusy, null>, work: () => Promise<void>, title: string) {
    if (!userId || busyRef.current || settling()) return
    hapticTap()
    busyRef.current = kind
    setBusy(kind)
    try {
      await work()
    } catch (e) {
      // plainQuoteError keeps a sentence the app wrote itself, such as
      // NoLinesError's "Add at least one line", and rewords anything else.
      toastError(title, plainQuoteError(e))
    } finally {
      busyRef.current = null
      setBusy(null)
    }
  }
  return { busy, run }
}

export type QuoteRun = ReturnType<typeof useQuoteRun>

type DocumentProfile = { profile: { company_name?: string | null } | null | undefined; load: () => Promise<unknown> }

/**
 * The quote's company for a document, read now. With no signal it is
 * refused at once instead of parked until the signal is back, so nothing
 * built from it (a send, a signature request, a PDF) carries on later by
 * itself.
 */
export async function loadDocumentCompany(documentProfile: DocumentProfile): Promise<Company> {
  if (!onlineManager.isOnline()) throw new Error(NO_SIGNAL)
  return companyFromProfile(await documentProfile.load())
}

export type QuoteNextStepInput = {
  quote: QuoteWithClient
  refresh: () => Promise<void>
  userId: string | undefined
  runner: QuoteRun
  /** The quote's own company (useDocumentProfile), for the document the send builds. */
  documentProfile: DocumentProfile
  lines: {
    /** The lines as they stand on screen, with the times they were last saved. */
    rows: Array<{ created_at?: string | null; updated_at?: string | null }>
    loading: boolean
    /** No read of the lines has worked and the last one failed. */
    failed: boolean
    /** At least one base line. */
    canSend: boolean
    /** A line is still being added and is not in the database yet. */
    lineSaving: boolean
    /** An optional switch is still saving. */
    switchSaving: boolean
  }
  /** A note for the customer typed on the Preview, carried into the email. */
  message?: string
}

export function useQuoteNextStep({ quote, refresh, userId, runner, documentProfile, lines, message }: QuoteNextStepInput) {
  const { profile } = useProfile()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { busy, run } = runner
  const who = previewAsName(quote.fh_clients?.name)

  const status = useMemo(() => quoteStatusView(quote), [quote])
  const changed = useMemo(() => changedSinceSent(quote, lines.rows), [quote, lines.rows])
  // The date, not the chip: a change request past its date still reads
  // Changes requested, and its revision must not go out as it is.
  const expired = useMemo(() => isQuoteExpired(quote, Date.now()), [quote])
  const step = useMemo(
    () => quoteNextStep({ status: quote.status, expired, jobId: quote.job_id, sentAt: quote.sent_at, changedSinceSent: changed }),
    [quote.status, quote.job_id, quote.sent_at, expired, changed]
  )

  // The customer's email, read fresh from the client each time the screen
  // opens (lib/customerEmail.ts), never a copy from before: the address may
  // have changed on the client page since. While it is being read, or when
  // the read failed, Send waits and says why.
  const linked = useLinkedClientEmail(quote.client_id)
  const recipientEmail = customerEmail({ email: '', fh_clients: { email: linked.data ?? null } })
  const emailPending = linked.isPending || (linked.isFetching && (!linked.isFetchedAfterMount || linked.isError))
  const emailFailed = !emailPending && linked.isError
  const emailKnown = !emailPending && !emailFailed
  const hasEmail = emailKnown && recipientEmail !== ''
  const noEmail = emailKnown && !hasEmail

  // The proposal email and the signature request are kept app wide
  // (lib/invoiceSends), not in a screen: leave the quote while one is still
  // going out and come back, or open the preview, and it is still busy.
  const emailOut = useSendInFlight(sendKey.quote(quote.id))
  const esignOut = useSendInFlight(sendKey.quoteSignature(quote.id))
  // A line still being added is not in the database the document, the
  // approval and the job are built from, so they all wait for it.
  const waiting = lines.loading || busy !== null || emailOut || esignOut || lines.switchSaving || lines.lineSaving
  const needsLines = !lines.loading && !lines.canSend

  const refreshLists = (jobMade = false) =>
    invalidateAfterQuoteWrite(queryClient, { quoteId: quote.id, leadId: quote.lead_id, clientId: quote.client_id, jobMade })
  const loadCompany = () => loadDocumentCompany(documentProfile)

  // Where this visit sent it, so the waiting line can name the address.
  const [sentTo, setSentTo] = useState<string | null>(null)

  async function sendTo(address: string) {
    const end = startSend(sendKey.quote(quote.id))
    if (!end) return
    let outcome
    try {
      outcome = await sendQuoteByEmail({ quote, company: await loadCompany(), userId: userId as string, recipientEmail: address, preferences: profile?.preferences, message })
    } finally {
      end(outcome?.kind === 'sent')
    }
    if (outcome.kind === 'sender_not_configured') {
      toastError("Email not sent, sender isn't configured", pdfHandedOverLine())
      await downloadQuotePdf(outcome.result)
      return
    }
    setSentTo(address)
    await refresh()
    refreshLists()
    toastSuccess(`Quote sent to ${address}`)
  }

  // No email on file: the field in the capsule takes one. It shows with a
  // first send, and once Send again is tapped on a quote that is out.
  const sends = step.primary?.action === 'send' || step.quiet?.action === 'send'
  const [emailDraft, setEmailDraft] = useState('')
  const [emailError, setEmailError] = useState('')
  const [emailAsked, setEmailAsked] = useState(false)
  const emailRef = useRef<HTMLInputElement>(null)
  const emailField = noEmail && step.canGoOut && (step.primary?.action === 'send' || (step.quiet?.action === 'send' && emailAsked))
  useEffect(() => { if (emailAsked) emailRef.current?.focus() }, [emailAsked])

  // A send tapped with no signal says so beside the button and is not
  // started: the button stays ready, and only a new tap sends.
  const online = useOnline()
  const [noSignal, setNoSignal] = useState<string | null>(null)
  useEffect(() => { if (online) setNoSignal(null) }, [online])
  // A draft or a revision goes out for the first time; anything else is
  // already with the customer and is sent again.
  const firstSend = step.state === 'draft' || step.state === 'changes_requested'

  const onSend = () => {
    if (!onlineManager.isOnline()) { setNoSignal(firstSend ? NO_SIGNAL : NO_SIGNAL_AGAIN); return }
    setNoSignal(null)
    if (hasEmail) return void run('send', () => sendTo(recipientEmail), "Couldn't send quote")
    const typed = emailDraft.trim().toLowerCase()
    if (!isEmail(typed)) {
      setEmailError('Enter an email like name@example.com.')
      emailRef.current?.focus()
      return
    }
    // Saved to the client first, so the next quote for them sends in one tap.
    void run('send', async () => {
      try {
        await syncClientContact(quote.client_id, { email: typed })
      } catch {
        throw new Error('The email could not be saved to the customer, so nothing was sent. Check your connection and try again.')
      }
      void queryClient.invalidateQueries({ queryKey: linkedClientEmailKey(quote.client_id) })
      void queryClient.invalidateQueries({ queryKey: ['clientDetail', quote.client_id] })
      await sendTo(typed)
      setEmailDraft('')
    }, "Couldn't send quote")
  }

  // Send again on a quote that is already out asks for a second tap. With
  // no email on file the first tap asks for one instead, and typing an
  // address is the deliberate part.
  const again = useSecondTap()
  const onQuietSend = () => {
    if (noEmail && !emailAsked) { setEmailAsked(true); return }
    if (noEmail || !step.quiet?.confirm) return onSend()
    again.tap(onSend)
  }

  // Text the link: the sms: link carries a token made for this visit, and
  // the customer link is saved under that token when the button is tapped,
  // the way Copy a share link saves one. Nothing is sent from here.
  const phone = String(quote.fh_clients?.phone ?? '').trim()
  const [textToken] = useState(newPublicToken)
  const linkSaved = useRef(false)
  // The mark Text the link made on this visit, while the quote is still
  // the sent quote it made: Not sent yet takes it back (flows-sales-x1).
  const [textMark, setTextMark] = useState<SentMark | null>(null)
  const sentStamp = Date.parse(String(quote.sent_at ?? ''))
  const unsendable = textMark && String(quote.status || '').toLowerCase() === 'sent' && !quote.job_id
    && sentStamp === Date.parse(textMark.sentAt) ? textMark : null
  const textable = step.state === 'draft' || step.state === 'sent' || step.state === 'changed' || step.state === 'changes_requested'
  const textHref = textable
    ? textLinkHref({ phone, url: buildPublicUrl(textToken), who, company: documentProfile.profile?.company_name, title: quote.title })
    : ''
  const onText = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    void run('text', async () => {
      if (!linkSaved.current) {
        await mintQuoteLink(quote, userId as string, textToken)
        linkSaved.current = true
        void queryClient.invalidateQueries({ queryKey: quoteLinksKey(quote.id) })
      }
      // The customer can approve only a quote that is out, so a draft or a
      // revision is marked sent before Messages opens: on a phone this page
      // may not run again until the person comes back. The write Mark as
      // sent makes; when it fails nothing opens and the screen says why.
      const marking = canMarkSent(quote.status) && !quote.job_id
      let mark: SentMark | null = null
      if (marking) {
        try {
          const row = await markQuoteSent(quote.id, quote.status)
          mark = { status: String(quote.status), sentAtBefore: quote.sent_at ?? null, sentAt: row.sent_at as string }
        } catch (error) {
          await refresh()
          throw error
        }
      }
      window.location.href = textHref
      if (mark) {
        setTextMark(mark)
        await refresh()
        refreshLists()
        toastSuccess(...MARKED_SENT)
      }
    }, "Couldn't text the link")
  }

  // Not sent yet: Messages was closed without sending, so the quote goes
  // back to the draft or the change request it was, with its send date.
  const onNotSent = () => run('unmark', async () => {
    if (!unsendable) return
    try {
      await unmarkQuoteSent(quote.id, unsendable)
    } catch (error) {
      await refresh()
      throw error
    }
    setTextMark(null)
    await refresh()
    refreshLists()
    toastSuccess('Marked as not sent', unsendable.status === 'draft' ? 'It is a draft again.' : 'The change request is open again.')
  }, "Couldn't update the quote")

  const onMarkSent = () => run('mark', async () => {
    if (!canMarkSent(quote.status) || quote.job_id) return
    try {
      await markQuoteSent(quote.id, quote.status)
    } catch (error) {
      await refresh()
      throw error
    }
    await refresh()
    refreshLists()
    toastSuccess(...MARKED_SENT)
  }, "Couldn't update the quote")

  // Make this a job (D61): a new job with the quote's client, title, scope,
  // price and terms; the quote keeps its status and points at the job.
  const onMakeJob = () => run('job', async () => {
    const { jobId } = await makeJobFromQuote(quote.id)
    refreshLists(true)
    toastSuccess('Job created', 'The quote now points at it.')
    navigate(recordRoute('job', jobId))
  }, "Couldn't make the job")

  // A change request keeps the customer's words in front, past its date too.
  const revision = String(quote.status || '').toLowerCase() === 'changes_requested'
  const line = step.state === 'sent' && unsendable ? 'Marked as sent when Messages opened.'
    : step.state === 'sent' ? waitingLine({ sentAt: quote.sent_at, who, sentTo })
    : step.state === 'changed' ? changedLine({ sentAt: quote.sent_at, who })
    : step.state === 'changes_requested' || (step.state === 'expired' && revision) ? requestLine({ who, note: quote.change_request_note })
    : step.state === 'expired' ? expiredLine({ expiresAt: quote.expires_at, sentAt: quote.sent_at })
    : step.state === 'job' ? 'This quote became a job. The job carries the schedule, the crew and the money.'
    : null
  /** Under the request, why the revision waits. */
  const lineAfter = step.state === 'expired' && revision ? expiredLine({ expiresAt: quote.expires_at, sentAt: quote.sent_at, revision: true }) : null

  const sendHint = !sends ? undefined
    : !step.canGoOut ? 'Reopen the quote to send it'
    : lines.lineSaving ? 'Saving a line'
    : needsLines ? (lines.failed ? LINES_FAILED : 'Add at least one line')
    : emailFailed ? "Couldn't check the email" : undefined
  /** What the send button reads, for the sentences that name it. */
  const sendLabel = (step.primary?.action === 'send' ? step.primary : step.quiet)?.label ?? 'Send for approval'

  return {
    quote, who, status, step, line, lineAfter,
    busy, waiting, needsLines,
    recipientEmail, hasEmail, emailKnown, emailFailed, noEmail,
    emailRetrying: linked.isError && linked.isFetching,
    retryEmail: () => { void linked.refetch() },
    emailOut, sendHint, sendLabel, noSignal,
    sendDisabled: waiting || !step.canGoOut || !lines.canSend || !emailKnown,
    jobDisabled: (busy !== null && busy !== 'job') || lines.loading || lines.switchSaving || lines.lineSaving,
    again,
    emailField, emailRef, emailDraft, emailError,
    onEmail: (value: string) => { setEmailDraft(value); setEmailError('') },
    textHref, onText,
    unsendable: Boolean(unsendable),
    onNotSent: () => { void onNotSent() },
    onSend,
    onQuietSend,
    onMarkSent: () => { void onMarkSent() },
    onMakeJob: () => { void onMakeJob() },
    refreshLists
  }
}

export type QuoteNextStepApi = ReturnType<typeof useQuoteNextStep>

/** The status line, the one gold button for this status, the quieter action and why a button waits. */
export function QuoteNextStepCard({ api }: { api: QuoteNextStepApi }) {
  const { quote, step, busy } = api
  const sendBusy = busy === 'send' || api.emailOut

  function primary(button: QuoteStepButton) {
    if (button.action === 'open_job') {
      return <Button variant="primary" size="lg" block to={recordRoute('job', quote.job_id as string)}>{button.label}</Button>
    }
    if (button.action === 'set_date') {
      return <Button variant="primary" size="lg" block to={`${recordRoute('quote', quote.id)}/terms?focus=expires`}>{button.label}</Button>
    }
    if (button.action === 'make_job') {
      return (
        <Button variant="primary" size="lg" block loading={busy === 'job'} disabled={api.jobDisabled} onClick={api.onMakeJob}>
          {button.label}
        </Button>
      )
    }
    return (
      <Button variant="primary" size="lg" block disabled={api.sendDisabled} loading={sendBusy} onClick={api.onSend}>
        {button.label}
      </Button>
    )
  }
  const blocked = api.waiting || api.needsLines

  return (
    <div className="fhqt-next" role="group" aria-label="Next step">
      {/* A long request is cut to three lines here; the panel at the top of the quote has all of it. */}
      {api.line && <p className={step.state === 'changes_requested' || api.lineAfter ? 'fhqt-next__line fhqt-next__line--clamp' : 'fhqt-next__line'}>{api.line}</p>}
      {api.lineAfter && <p className="fhqt-next__line">{api.lineAfter}</p>}
      {api.unsendable && (
        <Button variant="quiet" size="md" icon={RotateCcw} className="fhqt-next__undo" disabled={busy !== null} loading={busy === 'unmark'} onClick={api.onNotSent}>
          Not sent yet
        </Button>
      )}
      {api.emailField && (
        <Field
          ref={api.emailRef}
          label={`Email for ${api.who === 'customer' ? 'the customer' : api.who}`}
          type="email"
          inputMode="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="send"
          placeholder="name@example.com"
          value={api.emailDraft}
          error={api.emailError}
          helper={`No email on file for ${api.who}. This one is saved to the customer.`}
          onChange={(e) => api.onEmail(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            // The keyboard's send key does what the button would, and waits when it waits.
            if (!api.sendDisabled) (step.primary?.action === 'send' ? api.onSend : api.onQuietSend)()
          }}
        />
      )}
      {step.primary && primary(step.primary)}
      {step.primary?.action === 'make_job' && (
        <p className="fhqt-next__note">Makes a job with this customer, title, scope, price and terms. The quote stays as it is.</p>
      )}
      {step.quiet && (
        <Button variant="secondary" size="md" block disabled={api.sendDisabled} loading={sendBusy} onClick={api.onQuietSend}>
          {api.again.armed && step.quiet.confirm ? step.quiet.confirm : step.quiet.label}
        </Button>
      )}
      {/* Right under the send that was tapped. */}
      {api.noSignal && <p className="fhqt-next__alert" role="alert">{api.noSignal}</p>}
      {api.textHref && (
        <Button variant="secondary" size="md" block icon={MessageSquare} href={api.textHref} disabled={blocked} loading={busy === 'text'} onClick={api.onText}>
          Text the link
        </Button>
      )}
      {api.sendHint && <p className="fhqt-total__hint">{api.sendHint}</p>}
    </div>
  )
}
