// The quote screen, /quotes/:id (Phase 9, Task 10, decisions D53 to D61).
//
// A quote is a record of its own on fh_quotes, pointing at a client. The
// screen shows the client, the title, the lines (tap one to edit it where it
// stands, a plus row adds one), the total and the deposit sentence from
// lib/quoteMoney.ts (D31), Scope and terms as a row that opens
// /quotes/:id/terms, the status, Preview (/quotes/:id/preview), Send, the
// share and download rows, Approve quote (/quotes/:id/approve) and Make this
// a job (D61), which reads "Open the job" once job_id is set. Nothing opens
// in a sheet (D57). The one gold button is Send.
//
// The id may also be an old fh_contacts id (D56): when no quote has it, the
// `fallback` renders, and the old detail screen sends a moved row on to its
// new record.

import { useEffect, useMemo, useRef, useState } from 'react'
import { isNativeShell, nativeCan, saveFileNatively, shareNatively } from '../../lib/nativeShell.ts'
import { copyLink } from '../../lib/shareLink.ts'
import type { ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ChevronRight } from 'lucide-react'
import { Button, Chip, Icon, Row, SkeletonRows } from '../../components/fh'
import DataErrorState from '../../components/DataErrorState.tsx'
import { useAuth } from '../../contexts/AuthContext.tsx'
import { useProfile } from '../../contexts/ProfileContext.tsx'
import { supabase } from '../../lib/supabase.ts'
import { useLinkedClientEmail } from '../../lib/queries.ts'
import { useDocumentProfile } from '../../lib/companyBranding.ts'
import { customerEmail } from '../../lib/customerEmail.ts'
import { invalidateAfterQuoteWrite, makeJobFromQuote, plainQuoteError, quoteNumber } from '../../lib/quotes.ts'
import { recordRoute } from '../../lib/records.ts'
import { buildQuoteView, previewAsLabel, previewAsName, quoteCapsule } from '../../lib/quoteView.ts'
import { hapticTap } from '../../lib/haptics.ts'
import { sendKey, startSend, useSendInFlight } from '../../lib/invoiceSends.ts'
import { useFitWidth } from '../../lib/useFitWidth.ts'
import { toastError, toastSuccess } from '../../lib/toast.ts'
import { useQuoteItems } from '../ContactDetail/sections/QuoteItems.tsx'
import { shortDate, statusChip } from '../ContactDetail/lib/quoteStatus.ts'
import QuoteHeader from './QuoteHeader.tsx'
import QuoteLines, { type QuoteLinesChange } from './QuoteLines.tsx'
import { useQuote } from './useQuote.ts'
import { quoteStatusView, quoteTitle, type QuoteWithClient } from './quoteShape.ts'
import {
  buildQuotePdf, canMarkSent, companyFromProfile, downloadQuotePdf, isIosStandalone, markQuoteSent, mintQuoteLink,
  NoLinesError, sendQuoteByEmail, sendQuoteForSignature
} from './quoteDocument.ts'
import './quotes.css'

// What Approve, Send and the share rows say when the lines could not be
// read: never that there are none.
const LINES_FAILED = "We couldn't load the lines."
const NEEDS_A_LINE = 'Add at least one line.'

type Busy = 'send' | 'mark' | 'share' | 'pdf' | 'download' | 'esign' | 'job' | 'delete' | 'revise' | 'lost' | 'reopen' | null

// A confirming tap that lands this soon after the arming one is the same
// double tap, not a decision, so it is ignored.
const CONFIRM_AFTER_MS = 500
// How long an armed button waits for its second tap.
const ARMED_MS = 4000

/** A button that runs on a second, deliberate tap within four seconds (D57). */
function useConfirmTap() {
  const [armed, setArmed] = useState(false)
  const armedAt = useRef(0)
  useEffect(() => {
    if (!armed) return
    const t = window.setTimeout(() => setArmed(false), ARMED_MS)
    return () => window.clearTimeout(t)
  }, [armed])
  /** True when this tap confirms; the first tap arms and returns false. */
  function confirm(): boolean {
    if (!armed) { hapticTap(); armedAt.current = Date.now(); setArmed(true); return false }
    if (Date.now() - armedAt.current < CONFIRM_AFTER_MS) return false
    setArmed(false)
    return true
  }
  return { armed, confirm }
}

export default function QuoteDetail({ fallback }: { fallback?: ReactNode }) {
  const { id = '' } = useParams()
  const state = useQuote(id)

  if (state.status === 'missing') return fallback ? <OlderRecordOr id={id} fallback={fallback} /> : <QuoteGone />
  if (state.status === 'loading' || (state.status === 'failed' && !state.quote)) {
    return (
      <div className="fhqt-page">
        <QuoteHeader kicker="Quote" home="/quotes" />
        {state.status === 'failed' ? (
          <DataErrorState
            title="Couldn't load the quote"
            message="Check your connection and try again."
            actionLabel="Try again"
            onRetry={() => { void state.refresh() }}
          />
        ) : (
          <div className="fhqt-loading"><SkeletonRows rows={5} label="Loading the quote" /></div>
        )}
      </div>
    )
  }
  return <QuoteScreen quote={state.quote as QuoteWithClient} refresh={state.refresh} />
}

// An id that is no quote may be an older record (D56), which the fallback
// opens. When it is neither, the quote is gone: say so here instead of
// handing a deleted quote's id to the older screen ("Contact not found").
function OlderRecordOr({ id, fallback }: { id: string; fallback: ReactNode }) {
  const [older, setOlder] = useState<'checking' | 'yes' | 'no'>('checking')
  useEffect(() => {
    let alive = true
    setOlder('checking')
    void supabase.from('fh_contacts').select('id').eq('id', id).maybeSingle().then(({ data, error }) => {
      // A failed check hands over to the older screen, which has its own errors.
      if (alive) setOlder(error || data ? 'yes' : 'no')
    })
    return () => { alive = false }
  }, [id])
  if (older === 'checking') {
    return (
      <div className="fhqt-page">
        <QuoteHeader kicker="Quote" home="/quotes" />
        <div className="fhqt-loading"><SkeletonRows rows={5} label="Loading the quote" /></div>
      </div>
    )
  }
  return older === 'yes' ? <>{fallback}</> : <QuoteGone />
}

function QuoteGone() {
  return (
    <div className="fhqt-page">
      <QuoteHeader kicker="Quote" home="/quotes" />
      <DataErrorState title="This quote is gone" message="It may have been deleted. The Quotes list has the rest." actionLabel="" />
    </div>
  )
}

type ScreenProps = {
  quote: QuoteWithClient
  refresh: () => Promise<void>
}

function QuoteScreen({ quote, refresh }: ScreenProps) {
  const { user } = useAuth()
  const { profile } = useProfile()
  const navigate = useNavigate()
  const userId = user?.id
  const titleRef = useRef<HTMLHeadingElement>(null)
  // The create screen lands here with ?lines=new (Task 8): the first line's
  // editor is open already, and the flag leaves the address at once.
  const [searchParams, setSearchParams] = useSearchParams()
  const [startAdding] = useState(() => searchParams.get('lines') === 'new')
  useEffect(() => {
    if (!searchParams.has('lines')) return
    const next = new URLSearchParams(searchParams)
    next.delete('lines')
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])

  // After a write, the lists and screens that show this quote read again
  // (the quotes list, its lead, the client page, and the jobs list once a
  // job is made).
  const queryClient = useQueryClient()
  const refreshLists = (jobMade = false) =>
    invalidateAfterQuoteWrite(queryClient, { quoteId: quote.id, leadId: quote.lead_id, clientId: quote.client_id, jobMade })

  // A line write changes the quote's amount in the database, which the total
  // falls back to when no line is priced, so the quote is read again too.
  const items = useQuoteItems({ quoteId: quote.id, userId, onContactRefresh: () => { refreshLists(); void refresh() } })

  // When the line editor closes, the rows below it move up under the thumb.
  // A tap that lands within half a second is the same burst of taps, not a
  // choice, so the action rows ignore it (S03).
  const quietUntil = useRef(0)
  const onEditorClosed = () => { quietUntil.current = Date.now() + 500 }
  const settling = () => Date.now() < quietUntil.current
  const [lines, setLines] = useState<QuoteLinesChange>({ effective: [], switchSaving: false, lineSaving: false })
  const linesFailed = !items.loading && items.failed && !items.loaded

  const status = useMemo(() => quoteStatusView(quote), [quote])
  const chip = statusChip(status)
  const approved = status.label === 'Approved'
  const changesRequested = status.label === 'Changes requested'
  // Closed without a yes: nothing goes out until the quote is reopened (S13).
  const lost = ['lost', 'rejected'].includes(String(quote.status || '').toLowerCase())
  const client = quote.fh_clients ?? null
  const who = previewAsName(client?.name)
  // The quote's own company, whoever builds its documents (DATA-06): what
  // is known now for the number on screen, read again for each document.
  const documentProfile = useDocumentProfile(quote.org_id)
  const company = useMemo(() => companyFromProfile(documentProfile.profile), [documentProfile.profile])
  const loadCompany = async () => companyFromProfile(await documentProfile.load())

  // The money: the base lines plus, until a line is priced, the quote's own
  // amount, and the deposit the payment terms name (D31).
  const terms = useMemo(() => ({ contactAmount: quote.amount, termsText: quote.terms_text }), [quote.amount, quote.terms_text])
  const live = useMemo(() => buildQuoteView(lines.effective, terms), [lines.effective, terms])
  const loadingMoney = useMemo(() => buildQuoteView([], terms).money, [terms])
  const capsule = quoteCapsule(items.loading ? loadingMoney : live.money)
  const totalRef = useFitWidth<HTMLSpanElement>(capsule.amount)

  // The customer's email, read fresh from the client each time the screen
  // opens (lib/customerEmail.ts), never a copy from before: the address may
  // have changed on the client page since. While it is being read, or when
  // the read failed, Send waits and says why instead of copying a link.
  const linked = useLinkedClientEmail(quote.client_id)
  const recipientEmail = customerEmail({ email: '', fh_clients: { email: linked.data ?? null } })
  const emailPending = linked.isPending || (linked.isFetching && (!linked.isFetchedAfterMount || linked.isError))
  const emailFailed = !emailPending && linked.isError
  const emailRetrying = linked.isError && linked.isFetching
  const emailKnown = !emailPending && !emailFailed
  const hasEmail = emailKnown && recipientEmail !== ''
  // Inside the phone app the link goes to its share sheet (onShare), so
  // nothing here promises a copy there.
  const sharesLink = nativeCan('share')
  const sendLabel = emailKnown && !hasEmail ? (sharesLink ? 'Share approval link' : 'Copy approval link') : approved ? 'Send again' : 'Send for approval'

  const [busy, setBusy] = useState<Busy>(null)
  // The same busy flag, read at once: two taps in one frame both saw null.
  const busyRef = useRef<Busy>(null)
  // The proposal email and the signature request are kept app wide
  // (lib/invoiceSends), not in this screen: leave the quote while one is
  // still going out and come back, and it is still busy.
  const emailOut = useSendInFlight(sendKey.quote(quote.id))
  const esignOut = useSendInFlight(sendKey.quoteSignature(quote.id))
  // A line still being added is not in the database the document, the
  // approval and the job are built from, so they all wait for it.
  const lineSaving = Boolean(lines.lineSaving)
  const waiting = items.loading || busy !== null || emailOut || esignOut || lines.switchSaving || lineSaving
  const needsLines = !items.loading && !live.canSend
  const linesLine = linesFailed ? LINES_FAILED : NEEDS_A_LINE
  const sendHint = lost
    ? 'Reopen the quote to send it'
    : lineSaving
    ? 'Saving a line'
    : needsLines
    ? (linesFailed ? LINES_FAILED : 'Add at least one line')
    : emailFailed
      ? "Couldn't check the email"
      : emailKnown && !hasEmail ? (sharesLink ? 'Shares a link' : 'Copies a link') : undefined

  const build = async () => buildQuotePdf({ quote, company: await loadCompany(), userId: userId as string, recipientEmail: hasEmail ? recipientEmail : null })

  function failed(title: string, e: unknown) {
    const message = e instanceof NoLinesError ? e.message : plainQuoteError(e)
    toastError(title, message)
  }

  async function run(kind: Exclude<Busy, null>, work: () => Promise<void>, title: string) {
    if (!userId || busyRef.current || settling()) return
    hapticTap()
    busyRef.current = kind
    setBusy(kind)
    try { await work() } catch (e) { failed(title, e) } finally { busyRef.current = null; setBusy(null) }
  }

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
    await refresh()
    refreshLists()
    toastSuccess(`Proposal sent to ${recipientEmail}`)
  }, "Couldn't send proposal")

  const onShare = () => run('share', async () => {
    const url = await mintQuoteLink(quote, userId as string)
    const title = `Proposal for ${client?.name || 'your project'}`
    // Inside the phone app its own share sheet takes the link.
    if (shareNatively({ url, title })) return
    // On an iPhone added to the home screen the share sheet is how a link
    // goes out, so offer it while the tap is still fresh. Cancellation
    // leaves the clipboard and lifecycle alone; refusal permits copying.
    let shared = false
    if (isIosStandalone() && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, url })
        shared = true
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return
        // An unavailable share sheet still permits copying.
      }
    }
    if (!shared) {
      await copyLink(url, { copied: 'Share link copied', hint: 'Send via text, email, however you like.', ready: 'Share link ready' })
    }
  }, "Couldn't make the share link")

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

  const onOpenPdf = () => {
    if (settling()) return
    // The phone app has no browser tabs: its share sheet previews the PDF.
    if (isNativeShell()) {
      void run('pdf', async () => {
        const result = await build()
        await saveFileNatively(result.filename, 'application/pdf', result.doc.output('blob'))
      }, "Couldn't preview")
      return
    }
    // Open the tab now, inside the tap: building the PDF takes seconds, and
    // Safari drops a window.open that runs after that much async work.
    const win = window.open('', '_blank')
    if (!win) {
      toastError("Couldn't open the preview", 'Allow popups for this site, or use Download.')
      return
    }
    try { win.document.title = 'Preparing preview'; win.document.body.textContent = 'Preparing your preview' } catch { /* cross origin */ }
    void run('pdf', async () => {
      try {
        const result = await build()
        const url = result.doc.output('bloburl')
        try { win.opener = null } catch { /* fine */ }
        win.location.href = url
        setTimeout(() => URL.revokeObjectURL(url), 60_000)
      } catch (e) {
        try { win.close() } catch { /* fine */ }
        throw e
      }
    }, "Couldn't preview")
  }

  const onDownload = () => run('download', async () => {
    const result = await build()
    await downloadQuotePdf(result)
    // In the phone app the share sheet that opened says it all.
    if (!isNativeShell()) toastSuccess('Quote downloaded', result.filename)
  }, "Couldn't download")

  const onEsign = () => run('esign', async () => {
    const end = startSend(sendKey.quoteSignature(quote.id))
    if (!end) return
    let outcome
    try {
      outcome = await sendQuoteForSignature({ quote, company: await loadCompany(), userId: userId as string, recipientEmail })
    } finally {
      end(outcome === 'sent')
    }
    if (outcome === 'esign_not_configured') {
      toastError('E-signature is not set up yet', 'Send the quote link instead.')
      return
    }
    await refresh()
    refreshLists()
    toastSuccess(`Sent to ${recipientEmail} for signature`, 'DocuSign will email the signing request.')
  }, "Couldn't send for electronic signature")

  // Make this a job (D61): a new job with the quote's client, title, scope,
  // price and terms; the quote keeps its status and points at the job.
  const onMakeJob = () => run('job', async () => {
    const { jobId } = await makeJobFromQuote(quote.id)
    refreshLists(true)
    toastSuccess('Job created', 'The quote now points at it.')
    navigate(recordRoute('job', jobId))
  }, "Couldn't make the job")

  // Revise quote (M-03): an approved quote's lines are locked at what the
  // customer agreed to. To change them the quote goes back to a draft, with
  // a second tap on the same button, and needs a new approval. The approved
  // version stays on record. Only an approved quote is set back, so a
  // change made elsewhere meanwhile is not overwritten.
  const revise = useConfirmTap()
  const onRevise = () => {
    if (!revise.confirm()) return
    void run('revise', async () => {
      const { data, error } = await supabase
        .from('fh_quotes')
        .update({ status: 'draft' })
        .eq('id', quote.id)
        .eq('status', 'approved')
        .select('id')
        .maybeSingle()
      if (error) throw new Error(error.message)
      if (!data) {
        await refresh()
        throw new Error('This quote changed on another device. Check it and try again.')
      }
      await refresh()
      refreshLists()
      toastSuccess('Quote ready to revise', 'Edit the lines, then send it or approve it again.')
    }, "Couldn't revise the quote")
  }

  // Mark as lost and Reopen (S13), each on a second tap of the same button.
  // The write applies only while the quote still has the status on screen.
  async function setStatus(from: string | null, to: 'lost' | 'draft') {
    const { data, error } = await supabase
      .from('fh_quotes')
      .update({ status: to })
      .eq('id', quote.id)
      .eq('status', String(from || ''))
      .select('id')
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) {
      await refresh()
      throw new Error('This quote changed on another device. Check it and try again.')
    }
    await refresh()
    refreshLists()
  }
  const markLost = useConfirmTap()
  const onMarkLost = () => {
    if (!markLost.confirm()) return
    void run('lost', async () => {
      await setStatus(quote.status, 'lost')
      toastSuccess('Quote marked as lost', 'Reopen it any time to send it again.')
    }, "Couldn't mark the quote lost")
  }
  const reopen = useConfirmTap()
  const onReopen = () => {
    if (!reopen.confirm()) return
    void run('reopen', async () => {
      await setStatus(quote.status, 'draft')
      toastSuccess('Quote reopened', 'It is a draft again.')
    }, "Couldn't reopen the quote")
  }

  // Delete asks with a second tap on the same button (D57), for four seconds.
  const del = useConfirmTap()
  const armed = del.armed
  // Approved quotes are the record of what the customer agreed to, so they stay.
  const deletable = !approved
  const onDelete = () => {
    if (!del.confirm()) return
    void run('delete', async () => {
      // One delete: the lines go with the quote in the database (their
      // quote_id cascades), so a failure never leaves an empty quote.
      // A delete that matched no row did not delete anything.
      const row = await supabase.from('fh_quotes').delete().eq('id', quote.id).select('id')
      if (row.error) throw new Error(row.error.message)
      if (!row.data || row.data.length === 0) {
        await refresh()
        throw new Error('This quote changed on another device. Check it and try again.')
      }
      refreshLists()
      toastSuccess(quote.status === 'draft' ? 'Draft quote deleted' : 'Quote deleted')
      navigate('/quotes', { replace: true })
    }, "Couldn't delete the quote")
  }

  const termsSummary = [
    quote.scope_text && 'Scope',
    quote.exclusions_text && 'Exclusions',
    quote.terms_text && 'Payment terms',
    quote.expires_at && `Expires ${shortDate(quote.expires_at)}`
  ].filter(Boolean) as string[]
  const chevron = <Icon icon={ChevronRight} size={18} className="fhqt-chevron" />
  const number = quoteNumber(company.name, quote.id, quote.sent_at || quote.created_at)
  const esignLine = needsLines
    ? linesLine
    : hasEmail
      ? `DocuSign emails a signing request to ${recipientEmail}.`
      : emailFailed
        ? "Couldn't check the customer email."
        : emailKnown
          ? 'Add a customer email first.'
          : 'DocuSign emails the customer a signing request.'

  return (
    <div className="fhqt-page">
      <QuoteHeader kicker="Quote" home="/quotes" end={<Chip tone={chip.tone} label={chip.label} />} />

      <h1 className="fhqt-title" ref={titleRef} tabIndex={-1}>{quoteTitle(quote)}</h1>
      <p className="fhqt-client">
        {client ? <Link to={recordRoute('client', client.id)} className="fhqt-client__link">{client.name || 'Client'}</Link> : <span>No client</span>}
        <span className="fhqt-client__number">{number}</span>
      </p>
      {status.sub && <p className="fhqt-sub">{status.sub}</p>}
      {emailKnown && !hasEmail && !approved && (
        <p className="fhqt-sub">
          {sharesLink
            ? <>No email on file for {who}. Share an approval link by text or any app. Sharing keeps the current quote status.</>
            : <>No email on file for {who}. Copy an approval link to text or paste. Copying keeps the current quote status.</>}
        </p>
      )}
      {emailFailed && (
        <div className="fhqt-retry">
          <p className="fhqt-sub">Couldn't check the email for {who}. {sendLabel} waits until it can.</p>
          <Button variant="quiet" size="mini" loading={emailRetrying} onClick={() => { void linked.refetch() }}>Try again</Button>
        </div>
      )}

      {changesRequested && (
        <section className="fhqt-panel" aria-labelledby="fhqt-changes-title">
          <h2 className="fhqt-panel__title" id="fhqt-changes-title">Customer requested changes</h2>
          <p className="fhqt-panel__body">
            {quote.change_request_note || 'No written feedback came with this request. Contact the customer to confirm the changes before revising.'}
          </p>
          <p className="fhqt-panel__note">
            Update the quote, then send it again. Approval stays paused until the revision is sent.
          </p>
        </section>
      )}

      <QuoteLines items={items} quoteId={quote.id} userId={userId} who={who} money={terms} focusRef={titleRef} startAdding={startAdding} locked={approved} onEditorClosed={onEditorClosed} onChange={setLines} />

      {approved && (
        <section className="fhqt-panel" aria-labelledby="fhqt-approved-title">
          <h2 className="fhqt-panel__title" id="fhqt-approved-title">Quote approved</h2>
          <p className="fhqt-panel__body">
            Approval saved{quote.updated_at ? `, ${shortDate(quote.updated_at)}` : ''}. The lines are locked at what the customer agreed to.
          </p>
          <p className="fhqt-panel__note">
            {quote.job_id
              ? 'This quote is already a job. Change the price on the job with a change order.'
              : 'To change the price, revise the quote. It goes back to a draft and needs a new approval.'}
          </p>
          {!quote.job_id && (
            <div className="fhqt-panel__action">
              <Button variant="secondary" disabled={busy !== null} loading={busy === 'revise'} onClick={onRevise}>
                {revise.armed ? 'Tap again to revise' : 'Revise quote'}
              </Button>
            </div>
          )}
        </section>
      )}

      <section className="fhqt-total" aria-label="Total">
        <div className="fhqt-total__row">
          <span className="fhqt-total__label">Total</span>
          <span className="fhqt-total__amount" ref={totalRef}>{capsule.amount}</span>
        </div>
        <p className="fhqt-total__note">{capsule.note}</p>
        <Button
          variant="primary"
          size="lg"
          block
          disabled={waiting || lost || !live.canSend || !emailKnown}
          loading={busy === 'send' || busy === 'share' || emailOut}
          onClick={hasEmail ? onSend : onShare}
        >
          {sendLabel}
        </Button>
        {sendHint && <p className="fhqt-total__hint">{sendHint}</p>}
      </section>

      <ul className="fhqt-rows" aria-label="More about this quote">
        <Row
          as="li"
          title="Scope and terms"
          subline={termsSummary.length > 0 ? termsSummary.join(', ') : 'Not added yet'}
          next={chevron}
          to={`${recordRoute('quote', quote.id)}/terms`}
        />
        <Row
          as="li"
          title={previewAsLabel(client?.name)}
          subline="What the customer sees. Nothing is sent."
          next={chevron}
          to={`${recordRoute('quote', quote.id)}/preview`}
        />
        {approved ? (
          <Row
            as="li"
            title="Approve a new version"
            subline="Saves the current quote as the approved version."
            next={chevron}
            {...approveTarget(quote.id, waiting)}
          />
        ) : !changesRequested && (
          <Row
            as="li"
            title="Approve quote"
            subline={items.loading || live.canSend ? 'Record that the customer said yes.' : linesFailed ? LINES_FAILED : 'Add at least one line first.'}
            next={chevron}
            {...approveTarget(quote.id, waiting || !live.canSend)}
          />
        )}
      </ul>

      <section className="fhqt-share" aria-labelledby="fhqt-share-title">
        <h2 className="fhqt-share__title" id="fhqt-share-title">Share or download</h2>
        <ul className="fhqt-rows" aria-label="Share or download">
          <Row as="li" title={sharesLink ? 'Share a link' : 'Copy a share link'} subline={needsLines ? linesLine : sharesLink ? "Opens your phone's share sheet. Sharing does not change the quote status." : 'Makes a customer link. Copying does not change the quote status.'} next={chevron} disabled={waiting || needsLines} onClick={onShare} />
          {canMarkSent(quote.status) && !quote.job_id && <Row as="li" title="Mark as sent" subline="Use after you have shared the proposal with the customer." next={chevron} disabled={waiting || needsLines} onClick={onMarkSent} />}
          {/* The phone app has no tabs: one row opens its share sheet. */}
          {!isNativeShell() && <Row as="li" title="Open the PDF" subline={needsLines ? linesLine : 'Builds the proposal and opens it in a new tab.'} next={chevron} disabled={waiting || needsLines} onClick={onOpenPdf} />}
          <Row as="li" title={isNativeShell() ? 'Share the PDF' : 'Download the PDF'} subline={needsLines ? linesLine : isNativeShell() ? 'Save it to Files, print it or send it.' : 'Saves a copy to this device.'} next={chevron} disabled={waiting || needsLines} onClick={onDownload} />
          <Row as="li" title="Send for electronic signature" subline={esignLine} next={chevron} disabled={waiting || needsLines || !hasEmail} onClick={onEsign} />
        </ul>
      </section>

      <div className="fhqt-job">
        {quote.job_id ? (
          <Button variant="secondary" size="lg" block to={recordRoute('job', quote.job_id)}>Open the job</Button>
        ) : (
          <Button variant="secondary" size="lg" block loading={busy === 'job'} disabled={(busy !== null && busy !== 'job') || items.loading || lines.switchSaving || lineSaving} onClick={onMakeJob}>
            Make this a job
          </Button>
        )}
        <p className="fhqt-job__note">
          {quote.job_id
            ? 'This quote became a job. The job carries the schedule, the crew and the money.'
            : 'Makes a job with this client, title, scope, price and terms. The quote stays as it is.'}
        </p>
      </div>

      {!approved && !quote.job_id && (
        <div className="fhqt-danger">
          {lost ? (
            <Button variant="secondary" disabled={busy !== null} loading={busy === 'reopen'} onClick={onReopen}>
              {reopen.armed ? 'Tap again to reopen' : 'Reopen quote'}
            </Button>
          ) : (
            <Button variant="secondary" disabled={busy !== null} loading={busy === 'lost'} onClick={onMarkLost}>
              {markLost.armed ? 'Tap again to mark lost' : 'Mark as lost'}
            </Button>
          )}
        </div>
      )}

      {deletable ? (
        <div className="fhqt-danger">
          <Button variant="destructive" disabled={busy !== null} loading={busy === 'delete'} onClick={onDelete}>
            {armed ? 'Tap again to delete' : quote.status === 'draft' ? 'Delete draft quote' : 'Delete quote'}
          </Button>
        </div>
      ) : approved ? (
        <p className="fhqt-danger-note">Approved quotes cannot be deleted.</p>
      ) : null}
    </div>
  )
}

// A Row that leads to the approval screen, or waits with the reason in its
// subline while the lines are loading, missing or still saving.
function approveTarget(id: string, disabled: boolean) {
  return disabled
    ? { onClick: () => {}, disabled: true }
    : { to: `${recordRoute('quote', id)}/approve` }
}
