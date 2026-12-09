// The quote screen, /quotes/:id (Phase 9, Task 10, decisions D53 to D61).
//
// A quote is a record of its own on fh_quotes, pointing at a client. The
// screen shows the client, the title, the lines (tap one to edit it where it
// stands, a plus row adds one), the total and the deposit sentence from
// lib/quoteMoney.ts (D31), Scope and terms as a row that opens
// /quotes/:id/terms, the status, Preview (/quotes/:id/preview), Send, the
// share and download rows, Approve quote (/quotes/:id/approve) and Make this
// a job (D61), which reads "Open the job" once job_id is set. Nothing opens
// in a sheet (D57). The one gold button follows the status: Send for a
// draft, Make this a job once approved, Open the job after that, and none
// while a sent quote waits on the customer (QuoteNextStep.tsx).
//
// The id may also be an old fh_contacts id (D56): when no quote has it, the
// `fallback` renders, and the old detail screen sends a moved row on to its
// new record.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { isNativeShell, nativeCan, saveFileNatively, shareNatively } from '../../lib/nativeShell.ts'
import { copyLink } from '../../lib/shareLink.ts'
import type { ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ChevronRight, MessageSquare, Phone } from 'lucide-react'
import { Button, Chip, Icon, Row, SkeletonRows } from '../../components/fh'
import DataErrorState from '../../components/DataErrorState.tsx'
import { useAuth } from '../../contexts/AuthContext.tsx'
import { useProfile } from '../../contexts/ProfileContext.tsx'
import { useMembership } from '../../contexts/MembershipContext.tsx'
import { supabase } from '../../lib/supabase.ts'
import { useDocumentProfile } from '../../lib/companyBranding.ts'
import { duplicateQuote, invalidateAfterQuoteWrite, quoteNumber } from '../../lib/quotes.ts'
import { newQuoteDefaults } from '../../lib/quoteDefaults.ts'
import { createUuid } from '../../lib/uuid.ts'
import { recordRoute } from '../../lib/records.ts'
import { buildQuoteView, previewAsLabel, previewAsName, quoteCapsule } from '../../lib/quoteView.ts'
import { termsOrStandard } from '../../lib/quoteMoney.ts'
import { hapticTap } from '../../lib/haptics.ts'
import { useSecondTap } from '../../lib/secondTap.ts'
import { sendKey, startSend } from '../../lib/invoiceSends.ts'
import { useFitWidth } from '../../lib/useFitWidth.ts'
import { toastError, toastSuccess } from '../../lib/toast.ts'
import { useQuoteItems } from '../ContactDetail/sections/QuoteItems.tsx'
import { shortDate, statusChip } from '../ContactDetail/lib/quoteStatus.ts'
import QuoteHeader from './QuoteHeader.tsx'
import RecordGone from '../ContactDetail/RecordGone.tsx'
import { useGoBack } from '../../lib/useGoBack.ts'
import QuoteLines, { type QuoteLinesChange } from './QuoteLines.tsx'
import QuoteCustomer from './QuoteCustomer.tsx'
import { useQuote } from './useQuote.ts'
import { quoteTitle, type QuoteWithClient } from './quoteShape.ts'
import {
  buildQuotePdf, canMarkSent, companyFromProfile, downloadQuotePdf, isIosStandalone, mintQuoteLink, quoteLinksKey, sendQuoteForSignature
} from './quoteDocument.ts'
import { LINES_FAILED, QuoteNextStepCard, loadDocumentCompany, useQuoteNextStep, useQuoteRun } from './QuoteNextStep.tsx'
import { dialable } from './quoteNextStep.ts'
import './quotes.css'

const NEEDS_A_LINE = 'Add at least one line.'

/**
 * A button that runs on a second, deliberate tap (D57). The shared second
 * tap waits while focus stays on it, says when it arms and goes back, and
 * ignores a double tap (lib/secondTap.ts, a11y-1).
 */
function useConfirmTap() {
  const { armed, tap } = useSecondTap()
  /** True when this tap confirms; the first tap arms and returns false. */
  function confirm(): boolean {
    if (!armed) hapticTap()
    return tap(() => {})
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
  // One screen per quote: going from one quote to another (a copy just
  // made, the next in a list) starts fresh, so nothing of the last one,
  // its lines kept from last time included, stands in for this one.
  return <QuoteScreen key={id} quote={state.quote as QuoteWithClient} refresh={state.refresh} patch={state.patch} />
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

// In the words every record that is gone uses, with a heading (nav-copy-m1).
function QuoteGone() {
  const goBack = useGoBack('/quotes')
  return <RecordGone noun="quote" listName="Quotes" listPath="/quotes" onBack={goBack} />
}

type ScreenProps = {
  quote: QuoteWithClient
  refresh: () => Promise<void>
  patch: ReturnType<typeof useQuote>['patch']
}

function QuoteScreen({ quote, refresh, patch }: ScreenProps) {
  const { user } = useAuth()
  const { profile } = useProfile()
  const { orgId } = useMembership()
  const queryClient = useQueryClient()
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

  // A line write changes the quote's amount in the database, which the total
  // falls back to when no line is priced, so the quote is read again too.
  // `refreshLists` is set below, once the next step knows the quote.
  const refreshListsRef = useRef<(jobMade?: boolean) => void>(() => {})
  const items = useQuoteItems({ quoteId: quote.id, userId, onContactRefresh: () => { refreshListsRef.current(); void refresh() } })

  // When the line editor closes, the rows below it move up under the thumb.
  // A tap that lands within half a second is the same burst of taps, not a
  // choice, so the action rows ignore it (S03).
  const quietUntil = useRef(0)
  const onEditorClosed = () => { quietUntil.current = Date.now() + 500 }
  const settling = () => Date.now() < quietUntil.current
  const [lines, setLines] = useState<QuoteLinesChange>({ effective: [], switchSaving: false, lineSaving: false })

  // Closed without a yes: nothing goes out until the quote is reopened (S13).
  const lost = ['lost', 'rejected'].includes(String(quote.status || '').toLowerCase())
  const client = quote.fh_clients ?? null
  const who = previewAsName(client?.name)
  // The quote's own company, whoever builds its documents (DATA-06): what
  // is known now for the number on screen, read again for each document.
  const documentProfile = useDocumentProfile(quote.org_id)
  const company = useMemo(() => companyFromProfile(documentProfile.profile), [documentProfile.profile])
  // Read now, or refused with no signal: never parked to run later (states-x2).
  const loadCompany = () => loadDocumentCompany(documentProfile)
  const runner = useQuoteRun(userId, settling)
  const { busy, run } = runner

  // The money: the base lines plus, until a line is priced, the quote's own
  // amount, and the deposit the payment terms name (D31).
  const terms = useMemo(() => ({ contactAmount: quote.amount, termsText: quote.terms_text }), [quote.amount, quote.terms_text])
  const live = useMemo(() => buildQuoteView(lines.effective, terms), [lines.effective, terms])
  const loadingMoney = useMemo(() => buildQuoteView([], terms).money, [terms])
  const capsule = quoteCapsule(items.loading ? loadingMoney : live.money)
  const totalRef = useFitWidth<HTMLSpanElement>(capsule.amount)

  // The one next step for this quote's status, with the send, the email it
  // goes to and the reasons a button waits (QuoteNextStep.tsx). The preview
  // shows the same step.
  const linesFailed = !items.loading && items.failed && !items.loaded
  // Inside the phone app a share link goes to its share sheet (onShare),
  // so the share row says share there, not copy.
  const sharesLink = nativeCan('share')
  const lineSaving = Boolean(lines.lineSaving)
  const next = useQuoteNextStep({
    quote, refresh, userId, runner, documentProfile,
    lines: { rows: lines.effective, loading: items.loading, failed: linesFailed, canSend: live.canSend, lineSaving, switchSaving: lines.switchSaving }
  })
  const { status, step, waiting, needsLines, recipientEmail, hasEmail, emailKnown, emailFailed, refreshLists } = next
  refreshListsRef.current = refreshLists
  const chip = statusChip(status)
  const approved = status.label === 'Approved'
  const changesRequested = status.label === 'Changes requested'
  // The customer's number and whole name, to call or text back about a
  // change request.
  const callBack = dialable(client?.phone)
  const callName = String(client?.name ?? '').trim()
  // An expired quote goes nowhere until it has a new date (flows-sales-m2).
  const expired = step.state === 'expired'
  const expiredLine = `It expired${quote.expires_at ? ` ${shortDate(quote.expires_at)}` : ''}. Set a new date first.`
  const linesLine = linesFailed ? LINES_FAILED : NEEDS_A_LINE

  const build = async () => buildQuotePdf({ quote, company: await loadCompany(), userId: userId as string, recipientEmail: hasEmail ? recipientEmail : null })

  const onShare = () => run('share', async () => {
    const url = await mintQuoteLink(quote, userId as string)
    // A draft with a link out keeps its customer (QuoteCustomer.tsx).
    void queryClient.invalidateQueries({ queryKey: quoteLinksKey(quote.id) })
    const title = `Quote for ${client?.name || 'your project'}`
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
  }, isNativeShell() ? "Couldn't share the PDF" : "Couldn't download")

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

  // Duplicate (flows-sales-14): a new draft for the same customer with these
  // lines and terms, opened at once. The copy's id is minted per tap, so a
  // tap whose answer was lost and is tried again is the same copy.
  const copyId = useRef(createUuid())
  const onDuplicate = () => {
    if (settling()) return
    void run('duplicate', async () => {
      const copy = await duplicateQuote({
        id: copyId.current,
        source: quote,
        userId: userId as string,
        orgId: quote.org_id ?? null,
        defaults: newQuoteDefaults(profile?.preferences)
      })
      copyId.current = createUuid()
      invalidateAfterQuoteWrite(queryClient, { quoteId: copy.id, clientId: copy.client_id })
      toastSuccess('Copy made', 'A new draft with the same lines and terms.')
      navigate(recordRoute('quote', copy.id))
    }, "Couldn't duplicate the quote")
  }

  // Delete asks with a second tap on the same button (D57).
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

  // What the Scope and terms row says is in the quote. With no payment
  // terms of its own the proposal still prints the standard schedule, so the
  // row shows that sentence, never "Not added yet" (flows-sales-1).
  const payment = termsOrStandard(quote.terms_text)
  const termsSummary = [
    quote.scope_text && 'Scope',
    quote.exclusions_text && 'Exclusions',
    !payment.standard && 'Payment terms',
    // A date that has passed reads as passed, never as one still ahead.
    quote.expires_at && `${Date.parse(quote.expires_at) < Date.now() ? 'Expired' : 'Expires'} ${shortDate(quote.expires_at)}`
  ].filter(Boolean) as string[]
  const chevron = <Icon icon={ChevronRight} size={18} className="fhqt-chevron" />
  const number = quoteNumber(company.name, quote.id, quote.sent_at || quote.created_at)
  const esignLine = needsLines
    ? linesLine
    : expired
    ? expiredLine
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
        {client ? <Link to={recordRoute('client', client.id)} className="fhqt-client__link">{client.name || 'Customer'}</Link> : <span>No customer</span>}
        <span className="fhqt-client__number">{number}</span>
      </p>
      {/* While a sent quote waits, the capsule says when it went (and the
          terms row when it runs out), so this line would only repeat it. */}
      {status.sub && step.state !== 'sent' && step.state !== 'changed' && <p className="fhqt-sub">{status.sub}</p>}
      {emailFailed && (
        <div className="fhqt-retry">
          <p className="fhqt-sub">Couldn't check the email for {who}. {next.sendLabel} waits until it can.</p>
          <Button variant="quiet" size="mini" loading={next.emailRetrying} onClick={next.retryEmail}>Try again</Button>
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
          {/* Many requests are answered by a call before the quote is
              touched, so the customer's number is right here (flows-sales-m7).
              The panel is about this customer, so the buttons say Call and
              Text, which fit at 320; a screen reader hears the whole name. */}
          {callBack && (
            <div className="fhqt-panel__action fhqt-panel__reach">
              <Button variant="secondary" size="md" icon={Phone} href={`tel:${callBack}`} aria-label={callName ? `Call ${callName}` : undefined}>Call</Button>
              <Button variant="secondary" size="md" icon={MessageSquare} href={`sms:${callBack}`} aria-label={callName ? `Text ${callName}` : undefined}>Text</Button>
            </div>
          )}
        </section>
      )}

      <QuoteLines items={items} quoteId={quote.id} userId={userId} who={who} money={terms} focusRef={titleRef} startAdding={startAdding} locked={approved} onEditorClosed={onEditorClosed} onChange={setLines} />

      <section className="fhqt-total" aria-label="Total">
        <div className="fhqt-total__row">
          <span className="fhqt-total__label">Total</span>
          <span className="fhqt-total__amount" ref={totalRef}>{capsule.amount}</span>
        </div>
        <p className="fhqt-total__note">{capsule.note}</p>
        <QuoteNextStepCard api={next} />
      </section>

      {/* The approval note sits under the capsule, so Make this a job, the
          next step once a customer has said yes, is on the first screen. */}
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

      <ul className="fhqt-rows" aria-label="More about this quote">
        <Row
          as="li"
          title="Scope and terms"
          subline={(
            <span className="fhqt-terms">
              {termsSummary.length > 0 && <span>{termsSummary.join(', ')}</span>}
              {payment.standard && <span>Standard payment terms: {payment.text}</span>}
            </span>
          )}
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
        {/* A draft made for the wrong customer moves with its lines (flows-sales-17). */}
        {quote.status === 'draft' && !quote.job_id && (
          <QuoteCustomer quote={quote} userId={userId} orgId={orgId} runner={runner} patch={patch} refresh={refresh} />
        )}
        <Row
          as="li"
          title="Duplicate this quote"
          subline={busy === 'duplicate' ? 'Making the copy' : `A new draft for ${who} with these lines and terms.`}
          next={chevron}
          disabled={busy !== null || items.loading || linesFailed}
          onClick={onDuplicate}
        />
      </ul>

      <section className="fhqt-share" aria-labelledby="fhqt-share-title">
        <h2 className="fhqt-share__title" id="fhqt-share-title">{isNativeShell() ? 'Share' : 'Share or download'}</h2>
        <ul className="fhqt-rows" aria-label={isNativeShell() ? 'Share' : 'Share or download'}>
          <Row as="li" title={sharesLink ? 'Share a link' : 'Copy a share link'} subline={needsLines ? linesLine : expired ? expiredLine : sharesLink ? "Opens your phone's share sheet. Sharing does not change the quote status." : 'Makes a customer link. Copying does not change the quote status.'} next={chevron} disabled={waiting || needsLines || expired} onClick={onShare} />
          {canMarkSent(quote.status) && !quote.job_id && <Row as="li" title="Mark as sent" subline={expired ? expiredLine : 'Use after you have shared the quote with the customer.'} next={chevron} disabled={waiting || needsLines || expired} onClick={next.onMarkSent} />}
          {/* The phone app has no tabs: one row opens its share sheet, and
              says so, as the share row does (native-feel-r1). */}
          {!isNativeShell() && <Row as="li" title="Open the PDF" subline={needsLines ? linesLine : 'Builds the quote and opens it in a new tab.'} next={chevron} disabled={waiting || needsLines} onClick={onOpenPdf} />}
          <Row as="li" title={isNativeShell() ? 'Share the PDF' : 'Download the PDF'} subline={needsLines ? linesLine : isNativeShell() ? "Opens your phone's share sheet to save, print or send it." : 'Saves a copy to this device.'} next={chevron} disabled={waiting || needsLines} onClick={onDownload} />
          <Row as="li" title="Send for electronic signature" subline={esignLine} next={chevron} disabled={waiting || needsLines || expired || !hasEmail} onClick={onEsign} />
        </ul>
      </section>

      {/* Before a yes, Make this a job stays within reach down here: Jesse
          decides, not the software (D61). Once the quote is approved or is
          a job, the capsule leads with it instead. */}
      {step.primary?.action !== 'make_job' && step.primary?.action !== 'open_job' && (
        <div className="fhqt-job">
          <Button variant="secondary" size="lg" block loading={busy === 'job'} disabled={next.jobDisabled} onClick={next.onMakeJob}>
            Make this a job
          </Button>
          <p className="fhqt-job__note">Makes a job with this customer, title, scope, price and terms. The quote stays as it is.</p>
        </div>
      )}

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
