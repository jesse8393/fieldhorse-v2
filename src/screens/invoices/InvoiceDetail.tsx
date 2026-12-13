import { invoiceReference } from '../../lib/invoiceReference.ts'
// The invoice screen, /invoices/:id, where :id is an fh_invoices row (Phase
// 9, Task 12, decisions D57 and D62). One invoice: who it bills (a job, or
// a client with no job), what it still owes, its description, its actions
// and the payments on it. Every action is a button or a link on this
// screen; nothing opens a sheet. Collect payment, Remind and Edit are
// screens of their own under this route.
//
// One gold button follows the invoice's status, as the quote screen's does
// (flows-ops-12, craft-phone-18): Send invoice on a draft, Collect payment
// once it has gone out, none once it is paid or void. Everything else is a
// row in the list under it. Send (Resend once it has gone out) emails the
// invoice with its PDF, and the address it goes to is printed under the
// customer's name before any tap; with no email on file that line says so
// and links to the client. Send and Resend ask with the same second tap as
// every other send to a customer (flows-ops-x2): the first tap reads "Tap
// again to email lena@example.com", the second sends it there. Remind sends the same email again from its own
// screen (decision D6); PDF downloads it; Share link mints a customer
// link. Inside the phone app both go to its share sheet, and their rows say
// so (native-feel-r1), as the quote screen's do; a browser copies the link
// and saves the PDF. Void sits last on the screen and confirms with a second tap on
// the same button while it waits (D57, a11y-1); the confirming tap shows it is
// working at once, and the toast offers Undo, which puts the status back
// (states-18): voiding changes nothing else, so it can be undone
// honestly. While an email of this invoice
// is going out, Collect payment and Void wait, and a line under the list
// says why: the email landing marks the invoice sent, so a payment or a
// void recorded meanwhile would read as sent again (review of Phase 8,
// task 6). The line sits under the list so no row moves when it comes and
// goes.
//
// The Description field edits in place: it saves when it loses focus and
// prints in the PDF Description column and the email (D62).
//
// Each payment in the Payments list has Delete, which asks for a second
// tap on itself (flows-ops-m3, review): on an invoice with no job the
// toast's Undo was the only way back, and once it was closed a mistaken
// payment could not be removed anywhere. Delete reopens the invoice, and
// the job, when what is left no longer covers them.
//
// An invoice that is not here any more (deleted, or a link that was never
// right) shows the plain gone state the job and the lead show, with one
// way to Money; Try again is only for a read that failed (nav-copy-m1).
//
// The Payments list also names each payment logged against the whole job
// that the headline counts toward this invoice, and how much of it
// (flows-ops-x1): "Paid on the job, applied to this invoice". Those rows
// open the job, where the payment lives.

import { useEffect, useId, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ChevronLeft, DollarSign, Send } from 'lucide-react'
import { Button, Chip, Field, IconButton, Row, SkeletonRows, formatMoney } from '../../components/fh'
import type { ChipTone } from '../../components/fh'
import DataErrorState from '../../components/DataErrorState.tsx'
import RecordLoading from '../../components/RecordLoading.tsx'
import RecordGone from '../ContactDetail/RecordGone.tsx'
import InvoiceBillingReview from '../../components/InvoiceBillingReview.tsx'
import ActionRow from './ActionRow.tsx'
import ArmedEmail, { armedEmailWords } from '../../components/money/ArmedEmail.tsx'
import { buildInvoicePdf, setInvoiceStatus } from '../../lib/invoices.ts'
import { mintPublicLink } from '../../lib/publicLink.ts'
import { supabase } from '../../lib/supabase.ts'
import { hapticTap } from '../../lib/haptics.ts'
import { toastError, toastSuccess } from '../../lib/toast.ts'
import { shareOrCopyLink } from '../../lib/shareLink.ts'
import { isNativeShell, nativeCan } from '../../lib/nativeShell.ts'
import { toastVoided } from './voidUndo.ts'
import { takeBackPayment } from './paymentUndo.ts'
import { invalidateAfterPayment } from '../jobs/jobScreen.tsx'
import { useArmedId } from '../../lib/secondTap.ts'
import { sumCents, toCents } from '../../lib/cents.ts'
import { parseDateOnly } from '../../lib/dates.ts'
import type { InvoiceRecord } from '../../lib/queries.ts'
import { goBackFrom, shortDate, useInvoiceScreen } from './useInvoiceScreen.ts'
import { useFitWidth } from '../../lib/useFitWidth.ts'
import './invoices.css'
import { plainError } from '../../lib/serviceErrors.ts'
import { useSecondTap } from '../../lib/secondTap.ts'

// pdf.js pulls in jspdf. Load it on the first PDF tap only.
const loadPdf = () => import('../../lib/pdf.js')


function methodLabel(m: string | null | undefined): string {
  const lower = String(m || '').toLowerCase()
  if (!lower) return 'Payment'
  if (lower === 'ach') return 'ACH'
  return lower.charAt(0).toUpperCase() + lower.slice(1)
}

function statusChip(standing: { status: string; daysLate: number }): { label: string; tone: ChipTone } {
  switch (standing.status) {
    case 'overdue': return { label: `${standing.daysLate} ${standing.daysLate === 1 ? 'day' : 'days'} overdue`, tone: 'danger' }
    case 'sent': return { label: 'Sent', tone: 'info' }
    case 'paid': return { label: 'Paid', tone: 'success' }
    case 'void': return { label: 'Void', tone: 'neutral' }
    default: return { label: 'Draft', tone: 'neutral' }
  }
}

export default function InvoiceDetail() {
  const { id } = useParams()
  return <InvoiceDetailScreen key={id} id={id} />
}

function InvoiceDetailScreen({ id }: { id: string | undefined }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { user, query, record, figures, billingReview, loadCompany, companyName, now, sending, refresh, patchInvoice, send } = useInvoiceScreen(id)
  const waitId = useId()
  const noEmailId = useId()
  const titleRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => { titleRef.current?.focus({ preventScroll: true }) }, [])

  const [duplicateReviewed, setDuplicateReviewed] = useState(false)
  useEffect(() => { setDuplicateReviewed(false) }, [id, record])
  const [downloading, setDownloading] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [preparingSend, setPreparingSend] = useState(false)
  const preparingSendRef = useRef(false)
  const sendingBusy = sending || preparingSend
  // Void's second tap: the shared one waits while focus stays on it, says
  // when it arms and goes back, and ignores a double tap (OPS-02, a11y-1).
  const voidTap = useSecondTap()
  const voidArmed = voidTap.armed
  const [voiding, setVoiding] = useState(false)
  // Delete on a payment row takes a second tap on the same button.
  const paymentTap = useArmedId()
  // Send and Resend: the first tap names the address, the second sends
  // (flows-ops-x2), as Email on the job's invoice rows and the statement do.
  const sendTap = useSecondTap()
  const [removingId, setRemovingId] = useState<string | null>(null)

  // The description as typed; saved when the field loses focus.
  const [description, setDescription] = useState<string | null>(null)
  const descriptionDraft = useRef<string | null>(null)
  const descriptionSave = useRef<Promise<InvoiceRecord | null> | null>(null)
  const [savingDescription, setSavingDescription] = useState(false)
  const [descriptionError, setDescriptionError] = useState('')
  const invoice = record?.invoice ?? null
  const shownDescription = description ?? invoice?.description ?? ''

  function saveDescription(): Promise<InvoiceRecord | null> {
    // Blur and an action tap share one save. Later edits wait their turn,
    // so a slow response cannot erase newer words or win out of order.
    if (descriptionSave.current) return descriptionSave.current
    if (!invoice || descriptionDraft.current === null) return Promise.resolve(invoice)
    setSavingDescription(true)
    setDescriptionError('')
    const task = (async () => {
      let saved = invoice
      try {
        while (descriptionDraft.current !== null) {
          const draft = descriptionDraft.current
          const next = draft.trim() || null
          if (next !== (saved.description ?? null)) {
            const { data, error } = await supabase.from('fh_invoices')
              .update({ description: next }).eq('id', saved.id).eq('status', saved.status)
              .select('*').single()
            if (error || !data) throw new Error(error?.message || 'Invoice changed. Refresh and try again.')
            saved = { ...saved, ...data }
            // Preserve updated_at too: sending checks the saved revision.
            patchInvoice(data)
          }
          if (descriptionDraft.current === draft) {
            descriptionDraft.current = null
            setDescription(null)
          }
        }
        return saved
      } catch (e) {
        setDescriptionError('Description unsaved. Try again before continuing.')
        toastError("Couldn't save description", plainError(e, 'Try again.'))
        return null
      }
    })()
    descriptionSave.current = task
    void task.finally(() => {
      descriptionSave.current = null
      setSavingDescription(false)
    })
    return task
  }

  async function handleSend() {
    if (sending || preparingSendRef.current) return
    preparingSendRef.current = true
    setPreparingSend(true)
    try {
      if (await saveDescription()) await send({ duplicateReviewed })
    } finally {
      preparingSendRef.current = false
      setPreparingSend(false)
    }
  }

  // With no email on file, or a draft whose billing needs a look first,
  // there is nothing to confirm yet: the send says what to do.
  function onSendTap() {
    if (sending || preparingSendRef.current) return
    const reviewFirst = !!figures?.isDraft && !!billingReview && (billingReview.excess > 0 || (billingReview.duplicates.length > 0 && !duplicateReviewed))
    if (!figures?.to.email || reviewFirst) { void handleSend(); return }
    hapticTap()
    sendTap.tap(() => { void handleSend() })
  }

  async function handleDownload() {
    if (!record || !figures || downloading) return
    hapticTap()
    setDownloading(true)
    try {
      const savedInvoice = await saveDescription()
      if (!savedInvoice) return
      const result = await buildInvoicePdf({
        invoice: savedInvoice, contact: record.job, client: record.client, company: await loadCompany(),
        payments: record.payments, changeOrders: record.changeOrders, insurance: record.insurance,
        invoices: record.jobInvoices, amountDue: figures.due
      })
      const { downloadPdf } = await loadPdf()
      downloadPdf(result)
      // Inside the phone app the share sheet is the answer: nothing was downloaded.
      if (!isNativeShell()) toastSuccess('Invoice PDF downloaded', result.filename)
    } catch (e) {
      toastError("Couldn't generate PDF", plainError(e, 'Try again.'))
    } finally {
      setDownloading(false)
    }
  }

  // A customer link: the job's invoice page, or the client's when there is
  // no job. The customer opens /p/:token and sees the branded invoice.
  async function handleShare() {
    if (!record || !user || sharing) return
    if (record.invoice.status === 'draft' && billingReview && (billingReview.excess > 0 || billingReview.duplicates.length && !duplicateReviewed)) {
      toastError('Review billing first', 'Resolve contract limits and review similar invoices before sharing.')
      return
    }
    hapticTap()
    setSharing(true)
    try {
      if (!await saveDescription()) return
      const link = await mintPublicLink({
        contactId: record.job?.id ?? null,
        clientId: record.job ? null : record.invoice.client_id || record.client?.id || null,
        userId: user.id,
        kind: 'invoice'
      })
      await shareOrCopyLink(
        { url: link.url, title: `Invoice for ${figures?.to.name || 'your project'}` },
        { copied: 'Share link copied', hint: 'Send it however you want, text, email, anything.', ready: 'Share link ready' }
      )
    } catch (e) {
      toastError("Couldn't make the share link", plainError(e, 'Try again.'))
    } finally {
      setSharing(false)
    }
  }

  // Void asks with a second tap on the same button (D57): the first arms
  // it, the second voids.
  async function handleVoid() {
    if (!invoice || voiding || sendingBusy) return
    hapticTap()
    if (!voidTap.tap(() => {})) return
    setVoiding(true)
    // The status before, which Undo puts back.
    const before = invoice.status
    const jobId = record?.job?.id ?? null
    const { error } = await setInvoiceStatus(invoice, 'void')
    setVoiding(false)
    if (error) {
      toastError("Couldn't void", plainError(error, 'Try again.'))
      return
    }
    patchInvoice({ status: 'void' })
    // Undo, from the toast, after this screen may have gone (voidUndo.ts).
    toastVoided({
      invoiceId: invoice.id,
      before,
      onRestored: () => {
        refresh()
        if (jobId) void queryClient.invalidateQueries({ queryKey: ['jobDetail', jobId] })
      }
    })
    refresh()
  }

  async function deletePaymentNow(payment: { id: string; amount: number | string | null }) {
    if (!record || !invoice || removingId) return
    setRemovingId(payment.id)
    // A job's payment goes through deletePayment, which reopens what it had
    // settled. An invoice with no job is owed again once the payments left
    // on it no longer cover it.
    const left = record.payments.filter((p) => p.invoice_id === invoice.id && p.id !== payment.id)
    const stillCovered = sumCents(left, (p) => p.amount) >= toCents(invoice.amount)
    const res = await takeBackPayment({
      job: (record.job ?? null) as never,
      invoice: record.job ? null : { id: invoice.id, status: invoice.status === 'paid' && !stillCovered ? 'sent' : 'paid' },
      paymentId: payment.id
    })
    setRemovingId(null)
    refresh()
    invalidateAfterPayment(queryClient, record.job?.id ?? null)
    const amountWords = formatMoney(Number(payment.amount) || 0)
    if (res.error) {
      toastError("Couldn't delete the payment", plainError(res.error, `${amountWords} is still recorded. Try again.`))
      return
    }
    const parts = [res.reopenedInvoice ? 'The invoice is owed again.' : '', res.reopenedJob ? 'The job is open again.' : ''].filter(Boolean)
    if (res.statusError) toastError('Payment deleted', `${amountWords} removed, but a status did not update. Refresh and check it.`)
    else toastSuccess('Payment deleted', [`${amountWords} removed.`, ...parts].join(' '))
  }

  const back = () => goBackFrom(navigate, '/invoices')

  // The amount due stays whole on one line, scaled down to fit when the
  // phone's text is big or the screen is narrow.
  const heroAmount = !figures ? '' : figures.standing.status === 'void' ? 'Void'
    : formatMoney(figures.standing.status === 'paid' ? Number(invoice?.amount) || 0 : figures.due)
  const heroAmountRef = useFitWidth<HTMLParagraphElement>(heroAmount)

  if (query.isError && query.error?.message === 'Invoice not found') {
    return <RecordGone noun="invoice" listName="Money" listPath="/invoices" onBack={back} />
  }

  if (query.isError) {
    return (
      <div className="v3-screen fhinv">
        <header className="fhinv-head">
          <IconButton aria-label="Back" icon={ChevronLeft} variant="plain" size={44} onClick={back} />
          <h1 className="fhinv-title" ref={titleRef} tabIndex={-1}>Invoice</h1>
        </header>
        <div className="fhinv-state">
          <DataErrorState
            title="Couldn't load this invoice"
            message="Check your connection and try again. Nothing was changed."
            actionLabel="Try again"
            onRetry={() => void query.refetch()}
          />
        </div>
      </div>
    )
  }

  if (!record || !figures || !invoice) {
    return (
      <div className="v3-screen fhinv">
        <header className="fhinv-head">
          <IconButton aria-label="Back" icon={ChevronLeft} variant="plain" size={44} onClick={back} />
          <h1 className="fhinv-title" ref={titleRef} tabIndex={-1}>Invoice</h1>
        </header>
        <div className="fhinv-state">
          <RecordLoading noun="invoice" id={id} nameAs="p" onRetry={() => { void query.refetch() }} />
        </div>
      </div>
    )
  }

  const { to, standing, settled, isDraft, linkedPayments, jobPayments, dates } = figures
  const chip = statusChip(standing)
  // Money linked to the invoice and money logged against the job that the
  // headline counts toward it (flows-ops-x1), so the facts add up.
  const paidOnIt = (sumCents(linkedPayments, (p) => p.amount) + sumCents(jobPayments, (j) => j.amount)) / 100
  const faceAmount = Number(invoice.amount) || 0
  const showBreakdown = standing.status === 'void' || (standing.status === 'paid'
    ? Math.round(paidOnIt * 100) !== Math.round(faceAmount * 100)
    : paidOnIt > 0 || Math.round(figures.due * 100) !== Math.round(faceAmount * 100))
  const canRemind = standing.issued && !settled
  const jobTitle = record.job?.job_title?.trim() || ''
  const voidLabel = voidArmed ? 'Tap again to void' : 'Void'
  const sendArmed = sendTap.armed && to.email ? armedEmailWords(to.email) : ''
  // What PDF and Share link do here: the phone app's share sheet, or a
  // download and a copy in a browser (native-feel-r1).
  const inApp = isNativeShell()
  const sharesLink = nativeCan('share')
  // The client's own screen, where an email is added.
  const clientId = record.client?.id || invoice.client_id || record.job?.client_id || ''
  const clientHref = clientId ? `/clients/${clientId}` : ''
  const waitDescribedBy = sendingBusy ? waitId : undefined

  return (
    <div className="v3-screen fhinv" data-build-screen="InvoiceDetail">
      <header className="fhinv-head">
        <IconButton aria-label="Back" icon={ChevronLeft} variant="plain" size={44} onClick={back} />
        <h1 className="fhinv-title" ref={titleRef} tabIndex={-1}>{figures.title}</h1>
        {!settled && <Button variant="quiet" size="mini" to={`/invoices/${invoice.id}/edit`}>Edit</Button>}
      </header>

      <section className="fhinv-hero" aria-label="Invoice summary">
        <p className="fhinv-hero__facts" title={invoice.id}>{invoiceReference(invoice, companyName)}</p>
        <p className="fhinv-hero__who">{to.name || 'Customer'}</p>
        {/* Where Send, Resend and Remind go, on the screen before any of
            them is tapped. */}
        {!settled && (to.email ? (
          <p className="fhinv-hero__to">{`Sends to ${to.email}`}</p>
        ) : (
          <p className="fhinv-hero__to" id={noEmailId}>
            No email on file.{' '}
            {clientHref && <Link className="fhinv-hero__add" to={clientHref}>Add an email</Link>}
          </p>
        ))}
        {record.job ? (
          <Link className="fhinv-hero__job" to={`/jobs/${record.job.id}?tab=financials`}>{jobTitle || 'Open job'}</Link>
        ) : record.client?.company_name ? (
          <p className="fhinv-hero__job">{record.client.company_name}</p>
        ) : null}
        <p className={`fhinv-hero__amount${settled ? ' is-settled' : ''}`} ref={heroAmountRef}>
          {heroAmount}
        </p>
        <div className="fhinv-hero__status">
          <Chip label={chip.label} tone={chip.tone} />
          {dates && <span className="fhinv-hero__dates">{dates}</span>}
        </div>
        {showBreakdown && (
          <p className="fhinv-hero__facts">
            {`${formatMoney(faceAmount)} ${standing.status === 'draft' ? 'draft amount, not yet issued' : 'invoice amount'}`}
            {paidOnIt > 0 ? `, ${formatMoney(paidOnIt)} paid on it` : ''}
          </p>
        )}
      </section>

      {isDraft && billingReview && <InvoiceBillingReview review={billingReview} companyName={companyName} acknowledged={duplicateReviewed} onAcknowledge={setDuplicateReviewed} />}

      <div className="fhinv-actions">
        {/* The one gold button: the likely next step for this status. */}
        {isDraft && (
          <Button
            // Armed, it is a question rather than the gold next step, and
            // takes the armed look (flows-ops-x2).
            variant={sendArmed ? 'secondary' : 'primary'}
            size="lg"
            block
            icon={Send}
            loading={sendingBusy}
            disabled={!to.email}
            aria-describedby={to.email ? undefined : noEmailId}
            aria-label={sendArmed || undefined}
            onClick={onSendTap}
          >
            {sendArmed ? <ArmedEmail email={to.email} /> : 'Send invoice'}
          </Button>
        )}
        {!settled && !isDraft && (
          <Button
            variant="primary"
            size="lg"
            block
            icon={DollarSign}
            to={`/invoices/${invoice.id}/payment`}
            disabled={sendingBusy}
            aria-describedby={waitDescribedBy}
          >
            Collect payment
          </Button>
        )}
        <ul className="fhinv-list" aria-label="More with this invoice">
          {isDraft && (
            <ActionRow
              title="Collect payment"
              sub="Log cash, a check or a transfer."
              to={`/invoices/${invoice.id}/payment`}
              disabled={sendingBusy}
              describedBy={waitDescribedBy}
            />
          )}
          {!settled && !isDraft && (
            <ActionRow
              title={sendArmed || 'Resend'}
              label={sendArmed ? <ArmedEmail email={to.email} /> : undefined}
              sub={sendingBusy ? 'Sending' : sendArmed ? 'Sends the invoice and its PDF again.' : to.email ? `Emails it again to ${to.email}.` : 'Add an email first.'}
              busy={sendingBusy}
              armed={!!sendArmed}
              onClick={onSendTap}
            />
          )}
          {canRemind && (
            <ActionRow
              title="Remind"
              sub={figures.reminded ? `Last reminded ${figures.reminded}.` : 'Opens a reminder to check before it goes.'}
              to={`/invoices/${invoice.id}/remind`}
            />
          )}
          <ActionRow
            title="PDF"
            sub={downloading ? 'Building the PDF' : inApp ? "Opens your phone's share sheet to save, print or send it." : 'Saves a copy to this device.'}
            tooltip={inApp ? 'Share the invoice as a PDF' : 'Download the invoice as a PDF'}
            busy={downloading}
            onClick={() => void handleDownload()}
          />
          <ActionRow
            title="Share link"
            sub={sharing ? 'Making the link' : sharesLink ? "Opens your phone's share sheet." : 'Copies a link the customer can open.'}
            tooltip="Makes a link the customer can open on any phone or computer"
            busy={sharing}
            onClick={() => void handleShare()}
          />
          {figures.recordHref && (
            <ActionRow title={figures.recordLabel} sub={record.job ? jobTitle || undefined : to.name || undefined} to={figures.recordHref} />
          )}
        </ul>
        {/* Under the list, so no row moves when it comes and goes under a
            finger that is still tapping. */}
        {!settled && sendingBusy && (
          <p className="fhinv-helper" id={waitId}>{sending ? 'Collect payment and Void are paused while the email goes out.' : 'Saving description before sending.'}</p>
        )}
      </div>

      <section className="fhinv-section" aria-label="Description">
        <Field
          multiline
          label="Description, shows on the invoice"
          helper={savingDescription ? 'Saving' : 'Prints in the PDF Description column and in the email.'}
          error={descriptionError || undefined}
          placeholder={record.job?.job_title || 'What this invoice is for'}
          value={shownDescription}
          readOnly={settled || sendingBusy || downloading || sharing}
          onChange={(e) => {
            descriptionDraft.current = e.target.value
            setDescription(e.target.value)
          }}
          onBlur={() => void saveDescription()}
        />
        {descriptionError && <Button variant="quiet" size="mini" loading={savingDescription} onClick={() => void saveDescription()}>Try again</Button>}
      </section>

      <section className="fhinv-section" aria-labelledby="fhinv-payments-title">
        <h2 className="fhinv-section__title" id="fhinv-payments-title">Payments</h2>
        {linkedPayments.length === 0 && jobPayments.length === 0 ? (
          <p className="fhinv-quiet">
            {settled ? 'No payment is linked to this invoice.' : 'No payments on this invoice yet. Collect payment logs cash, a check or a transfer.'}
          </p>
        ) : (
          <ul className="fhinv-rows">
            {linkedPayments.map((p) => {
              const armed = paymentTap.armedId === `pay:${p.id}`
              const amountWords = formatMoney(Number(p.amount) || 0)
              return (
                <Row
                  key={p.id}
                  as="li"
                  title={`${methodLabel(p.method)}${p.reference ? `, ${p.reference}` : ''}`}
                  subline={shortDate(p.paid_on || (parseDateOnly(p.created_at) ? p.created_at : null), now) || undefined}
                  money={Number(p.amount) || 0}
                  action={
                    <Button
                      variant="destructive"
                      size="mini"
                      loading={removingId === p.id}
                      disabled={!!removingId && removingId !== p.id}
                      aria-label={armed ? `Tap again to delete the ${amountWords} payment` : `Delete the ${amountWords} payment`}
                      onClick={() => { paymentTap.tap(`pay:${p.id}`, () => { void deletePaymentNow(p) }) }}
                    >
                      {armed ? 'Tap again to delete' : 'Delete'}
                    </Button>
                  }
                />
              )
            })}
            {/* Money logged against the whole job that the headline counts
                here (flows-ops-x1). It is the job's payment, so the row opens
                the job, where it can be changed or deleted. */}
            {record.job && jobPayments.map(({ payment: p, amount }) => {
              const whole = Number(p.amount) || 0
              const day = shortDate(p.paid_on || (parseDateOnly(p.created_at) ? p.created_at : null), now)
              const how = `${methodLabel(p.method)}${p.reference ? ` ${p.reference}` : ''}`
              const share = toCents(amount) < toCents(whole) ? `${formatMoney(amount)} of ${formatMoney(whole)} applied to this invoice` : 'applied to this invoice'
              return (
                <Row
                  key={`job:${p.id}`}
                  as="li"
                  to={`/jobs/${record.job?.id}?tab=financials`}
                  title="Paid on the job"
                  subline={[day, how, share].filter(Boolean).join(', ')}
                  money={amount}
                />
              )
            })}
          </ul>
        )}
      </section>

      {/* Last on the screen and apart from everything else, as Delete is on
          the quote screen. */}
      {!settled && (
        <div className="fhinv-danger">
          <Button
            variant="destructive"
            size="md"
            block
            loading={voiding}
            disabled={sendingBusy}
            aria-describedby={waitDescribedBy}
            onClick={() => void handleVoid()}
          >
            {voidLabel}
          </Button>
        </div>
      )}
    </div>
  )
}
