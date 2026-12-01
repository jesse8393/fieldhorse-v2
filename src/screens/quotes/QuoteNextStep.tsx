// The quote's next step, as the quote screen's capsule and the foot of the
// proposal preview both show it: one component over one state, so the two
// places can never disagree about what the gold button does, and neither
// can send a quote the other already sent.
//
// What leads comes from quoteNextStep.ts, by status. This file adds what a
// screen needs around it: the customer's email read fresh, the send itself
// (kept app wide in lib/invoiceSends, so leaving the screen never loses
// it), Mark as sent, Make this a job, and the reasons a button waits.

import { useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '../../components/fh'
import { useProfile } from '../../contexts/ProfileContext.tsx'
import { useLinkedClientEmail } from '../../lib/queries.ts'
import { customerEmail } from '../../lib/customerEmail.ts'
import { invalidateAfterQuoteWrite, makeJobFromQuote, plainQuoteError } from '../../lib/quotes.ts'
import { recordRoute } from '../../lib/records.ts'
import { previewAsName } from '../../lib/quoteView.ts'
import { hapticTap } from '../../lib/haptics.ts'
import { useSecondTap } from '../../lib/secondTap.ts'
import { sendKey, startSend, useSendInFlight } from '../../lib/invoiceSends.ts'
import { toastError, toastSuccess } from '../../lib/toast.ts'
import { quoteStatusView, type QuoteWithClient } from './quoteShape.ts'
import { canMarkSent, companyFromProfile, downloadQuotePdf, markQuoteSent, sendQuoteByEmail } from './quoteDocument.ts'
import { changedLine, changedSinceSent, expiredLine, quoteNextStep, waitingLine, type QuoteStepButton } from './quoteNextStep.ts'

// What Approve, Send and the share rows say when the lines could not be
// read: never that there are none.
export const LINES_FAILED = "We couldn't load the lines."

export type QuoteBusy = 'send' | 'mark' | 'share' | 'pdf' | 'download' | 'esign' | 'job' | 'delete' | 'revise' | 'lost' | 'reopen' | null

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

type DocumentProfile = { profile: unknown; load: () => Promise<unknown> }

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
  /** Copies the customer link, for a customer with no email on file. */
  onCopyLink?: () => void
}

export function useQuoteNextStep({ quote, refresh, userId, runner, documentProfile, lines, onCopyLink }: QuoteNextStepInput) {
  const { profile } = useProfile()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { busy, run } = runner
  const who = previewAsName(quote.fh_clients?.name)

  const status = useMemo(() => quoteStatusView(quote), [quote])
  const changed = useMemo(() => changedSinceSent(quote, lines.rows), [quote, lines.rows])
  const step = useMemo(
    () => quoteNextStep({ status: quote.status, expired: status.label === 'Expired', jobId: quote.job_id, sentAt: quote.sent_at, changedSinceSent: changed }),
    [quote.status, quote.job_id, quote.sent_at, status.label, changed]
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
  const loadCompany = async () => companyFromProfile(await documentProfile.load())

  // Where this visit sent it, so the waiting line can name the address.
  const [sentTo, setSentTo] = useState<string | null>(null)

  const onSend = () => run('send', async () => {
    const end = startSend(sendKey.quote(quote.id))
    if (!end) return
    let outcome
    try {
      outcome = await sendQuoteByEmail({ quote, company: await loadCompany(), userId: userId as string, recipientEmail, preferences: profile?.preferences })
    } finally {
      end(outcome?.kind === 'sent')
    }
    if (outcome.kind === 'sender_not_configured') {
      toastError("Email not sent, sender isn't configured", 'Downloaded the PDF so you can email it manually.')
      await downloadQuotePdf(outcome.result)
      return
    }
    setSentTo(recipientEmail)
    await refresh()
    refreshLists()
    toastSuccess(`Proposal sent to ${recipientEmail}`)
  }, "Couldn't send proposal")

  // Send again on a quote that is already out asks for a second tap.
  const again = useSecondTap()
  const onQuietSend = () => {
    if (step.quiet?.confirm) again.tap(() => { void onSend() })
    else void onSend()
  }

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
    toastSuccess('Quote marked as sent', 'Recorded that you shared the proposal with the customer.')
  }, "Couldn't update the quote")

  // Make this a job (D61): a new job with the quote's client, title, scope,
  // price and terms; the quote keeps its status and points at the job.
  const onMakeJob = () => run('job', async () => {
    const { jobId } = await makeJobFromQuote(quote.id)
    refreshLists(true)
    toastSuccess('Job created', 'The quote now points at it.')
    navigate(recordRoute('job', jobId))
  }, "Couldn't make the job")

  const line = step.state === 'sent' ? waitingLine({ sentAt: quote.sent_at, who, sentTo })
    : step.state === 'changed' ? changedLine({ sentAt: quote.sent_at, who })
    : step.state === 'changes_requested' ? `${who === 'customer' ? 'The customer' : who} asked for changes. Update the quote, then send the revision.`
    : step.state === 'expired' ? expiredLine(quote.expires_at)
    : step.state === 'job' ? 'This quote became a job. The job carries the schedule, the crew and the money.'
    : null

  const sends = step.primary?.action === 'send' || step.quiet?.action === 'send'
  const sendHint = !sends ? undefined
    : !step.canGoOut ? 'Reopen the quote to send it'
    : lines.lineSaving ? 'Saving a line'
    : needsLines ? (lines.failed ? LINES_FAILED : 'Add at least one line')
    : emailFailed ? "Couldn't check the email"
    : noEmail ? 'Copies a link' : undefined
  /** What the send button reads, for the sentences that name it. */
  const sendLabel = noEmail ? 'Copy approval link' : (step.primary?.action === 'send' ? step.primary : step.quiet)?.label ?? 'Send for approval'

  return {
    quote, who, status, step, line,
    busy, waiting, needsLines,
    recipientEmail, hasEmail, emailKnown, emailFailed, noEmail,
    emailRetrying: linked.isError && linked.isFetching,
    retryEmail: () => { void linked.refetch() },
    emailOut, sendHint, sendLabel,
    sendDisabled: waiting || !step.canGoOut || !lines.canSend || !emailKnown,
    jobDisabled: (busy !== null && busy !== 'job') || lines.loading || lines.switchSaving || lines.lineSaving,
    again,
    onSend: noEmail && onCopyLink ? onCopyLink : () => { void onSend() },
    onQuietSend: noEmail && onCopyLink ? onCopyLink : onQuietSend,
    onMarkSent: () => { void onMarkSent() },
    onMakeJob: () => { void onMakeJob() },
    refreshLists
  }
}

export type QuoteNextStepApi = ReturnType<typeof useQuoteNextStep>

/** The status line, the one gold button for this status, the quieter action and why a button waits. */
export function QuoteNextStepCard({ api }: { api: QuoteNextStepApi }) {
  const { quote, step, busy } = api
  const sendBusy = busy === 'send' || busy === 'share' || api.emailOut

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
        {api.noEmail ? api.sendLabel : button.label}
      </Button>
    )
  }

  return (
    <div className="fhqt-next" role="group" aria-label="Next step">
      {api.line && <p className="fhqt-next__line">{api.line}</p>}
      {step.primary && primary(step.primary)}
      {step.primary?.action === 'make_job' && (
        <p className="fhqt-next__note">Makes a job with this client, title, scope, price and terms. The quote stays as it is.</p>
      )}
      {step.quiet && (
        <Button variant="secondary" size="md" block disabled={api.sendDisabled} loading={sendBusy} onClick={api.onQuietSend}>
          {api.noEmail ? api.sendLabel : api.again.armed && step.quiet.confirm ? step.quiet.confirm : step.quiet.label}
        </Button>
      )}
      {api.sendHint && <p className="fhqt-total__hint">{api.sendHint}</p>}
    </div>
  )
}
