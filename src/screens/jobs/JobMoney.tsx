import { createUuid } from '../../lib/uuid.ts'
import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import {
  FileDown,
  DollarSign,
  Clock,
  CheckCircle2,
  Send,
  Trash2,
  Link as LinkIcon
} from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase, authHeaders } from '../../lib/supabase.ts'
import { useInvoiceDetail, useInvalidateInvoiceDetail } from '../../lib/queries.ts'
import { reviewInvoice } from '../../lib/invoiceReview.js'
import { billTo, companyFromProfile, fetchInvoicesForContact, createInvoice, invoiceAmountDue, invoiceDescription, jobInvoicesKey, readJobInvoices, sendInvoiceEmail } from '../../lib/invoices.ts'
import { useDocumentProfile } from '../../lib/companyBranding.ts'
import { endSendIntent, sendIntent, sendKey, startInvoiceSend, startSend, useSendInFlight, type SendIntent } from '../../lib/invoiceSends.ts'
import { invoiceDueDate, knownContractTotal, pickBalanceInvoice } from '../../lib/invoiceSettlement.ts'
import { jobMoneyFigures } from '../../lib/moneyView.ts'
import { useNow } from '../../lib/useNow.ts'
import MoneyStrip from '../../components/money/MoneyStrip.tsx'
import ArmedEmail, { armedEmailWords } from '../../components/money/ArmedEmail.tsx'
import { Button, Skeleton } from '../../components/fh'
import { moneyExact } from '../../lib/format.ts'
import { deletePayment } from '../../lib/stages.ts'
import { parseDateOnly } from '../../lib/dates.ts'
import { useAuth } from '../../contexts/AuthContext.tsx'
import { useMembership } from '../../contexts/MembershipContext.tsx'
import { canEditJobMoney } from '../ContactDetail/lib/jobAccess.ts'
import { forecastKey } from '../../lib/jobForecast.ts'
import JobForecast from './JobForecast.tsx'
// Lazy, pdf.js + transitive jspdf + autoTable deps are ~430KB. Only
// loads on the first PDF action (Generate, Share, Email Invoice).
async function loadPdf(): Promise<any> {
  return import('../../lib/pdf.js')
}
import { toastSuccess, toastError } from '../../lib/toast.ts'
import { shareOrCopyLink } from '../../lib/shareLink.ts'
import { isNativeShell, pdfHandedOverLine } from '../../lib/nativeShell.ts'
import { mintPublicLink } from '../../lib/publicLink.ts'
import { hapticTap } from '../../lib/haptics.ts'
import { useArmedId, useSecondTap } from '../../lib/secondTap.ts'
import { handleTablistKeyDown } from '../../lib/tabs.ts'
import { useMediaQuery } from '../../lib/useMediaQuery.ts'
import { useFhMotion } from '../../lib/motion.ts'
import { Eyebrow } from '../../components/v3'
import { InvoiceTemplate } from '../../components/documents'
import { plainError } from '../../lib/serviceErrors.ts'

/**
 * JobMoney, a job's money, reached at /jobs/:id?tab=financials only (the
 * Financials tab's Invoice sub tab). It was the old /invoices/:id screen,
 * which took a job id; /invoices/:id now means an fh_invoices row (Phase 9,
 * decision D62), so this view lives inside the job page.
 *
 * Reads fh_contacts + fh_payments and surfaces:
 *   - status (Outstanding / Overdue / Paid / Closed) computed from
 *     balance + age, not from a stored column
 *   - client + total + balance + service title
 *   - payment history (reverse chronological), each deletable with a
 *     second tap (D57)
 *   - actions: Email, Share link, Download and the gold Collect payment,
 *     which opens the open draw's payment screen (/invoices/:id/payment)
 *     or, with no open draw, the job's payment recorder
 */

const AGING_BUCKETS = [
  { id: '0-30',  label: 'Current',  max: 30,        color: 'var(--v3-text-muted)',     accent: 'var(--v3-border-strong)' },
  { id: '31-60', label: 'Late',     max: 60,        color: 'var(--v3-primary-text)',        accent: 'color-mix(in srgb, var(--v3-primary) 40%, transparent)' },
  { id: '60+',   label: 'Overdue',  max: Infinity,  color: 'var(--v3-danger-text)',  accent: 'color-mix(in srgb, var(--v3-danger) 50%, transparent)' }
]

function bucketFor(days: any) {
  if (days <= 30) return '0-30'
  if (days <= 60) return '31-60'
  return '60+'
}

function fmtMoney(n: any) {
  return Number(n || 0).toLocaleString(undefined, {
    style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2
  })
}

function fmtDate(iso: any) {
  // paid_on is date-only: parse LOCAL, or a payment dated Oct 9 prints
  // as Oct 8 in every US timezone. Timestamps pass through unchanged.
  const d = parseDateOnly(iso)
  if (!d) return ''
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function methodLabel(m: any) {
  if (!m) return 'Payment'
  const lower = String(m).toLowerCase()
  if (lower === 'cash') return 'Cash'
  if (lower === 'check') return 'Check'
  if (lower === 'card') return 'Card'
  if (lower === 'ach') return 'ACH'
  return lower.charAt(0).toUpperCase() + lower.slice(1)
}

export default function JobMoney({ id: idProp, onOpenLogPayment, onChanged, jobMoney }: {
  /** The job (fh_contacts id). Falls back to the route's :id. */
  id?: string
  /** Records a payment against the job when no open draw is billing it. */
  onOpenLogPayment?: () => void
  /** The job page reloads its own money after a change here. */
  onChanged?: () => void
  /**
   * The payments, insurance claim and change orders the job page already
   * read, so this screen does not read them again. onChanged must then
   * reload them.
   */
  jobMoney?: { payments?: any[]; insurance?: any; changeOrders?: any[]; cost?: number | null }
} = {}) {
  const params = useParams()
  const id = idProp ?? params.id
  const navigate = useNavigate()
  const { user } = useAuth()
  const membership = useMembership()

  // Insurance claim payload (migration 018) is one-to-one with the
  // contact (owner-only RLS, null for partner viewers); change orders
  // (migration 019) bump the contract total when approved. Both come
  // back in the bundle below.
  const fromJob = !!jobMoney
  const { data: bundle, isPending: loading, isError, error: queryError } = useInvoiceDetail(id, user?.id, { withMoney: !fromJob })
  const invalidateInvoiceDetail = useInvalidateInvoiceDetail()
  const queryClient = useQueryClient()
  // Refresh BOTH caches, a payment can settle the current draw
  // (stages.ts flips it to 'paid'), and refreshing only the contact
  // left the document view billing an already-paid draw until remount.
  // The job page's reload (onChanged) reads the job's invoices too, since
  // they sit under its key.
  const refresh = () => {
    invalidateInvoiceDetail(id)
    if (onChanged) onChanged()
    else queryClient.invalidateQueries({ queryKey: jobInvoicesKey(id) })
  }
  const contact = bundle?.contact ?? null
  const jobPayments = jobMoney?.payments
  const jobChangeOrders = jobMoney?.changeOrders
  const payments = useMemo(() => (fromJob ? jobPayments : bundle?.payments) ?? [], [fromJob, jobPayments, bundle])
  const insurance = (fromJob ? jobMoney?.insurance : bundle?.insurance) ?? null
  const changeOrders = useMemo(() => (fromJob ? jobChangeOrders : bundle?.changeOrders) ?? [], [fromJob, jobChangeOrders, bundle])
  const error = isError ? plainError(queryError, "Couldn't load the invoice. Check your connection and try again.") : ''

  // First-class invoice draws (fh_invoices) for this job. fh_contacts has
  // no due_at column, the real issue/due dates, invoice number, and the
  // billing schedule all live on these rows, so the on-screen document
  // and the emailed PDF stay in sync with the public link.
  const invoicesQuery = useQuery({
    queryKey: jobInvoicesKey(id),
    queryFn: () => readJobInvoices(id as string),
    enabled: !!id
  })
  const invoiceRows = useMemo(() => invoicesQuery.data ?? [], [invoicesQuery.data])
  // Until the invoices are read (or when the read failed), nothing on this
  // screen may read as nothing invoiced or nothing overdue.
  const invoicesRead = !!invoicesQuery.data

  // What this screen bills: the oldest still-open ISSUED draw (sent or
  // overdue; rows arrive in sequence order), the same draw the Draws tab
  // and the public link bill. Billing the whole contract here sent one
  // customer a $20,000 "invoice" next to a $5,000 draw for the same job.
  // Drafts were never sent and paid rows are settled, so neither may
  // stand in as "this invoice" (that put a draft's number and amount on
  // a PDF whose line items billed the whole balance). With no open
  // issued draw the screen bills the whole balance.
  const billingDraw = useMemo(() => (invoiceRows || []).find((r: any) => {
    const s = String(r?.status || '').toLowerCase()
    return s !== 'void' && s !== 'paid' && s !== 'draft'
  }) || null, [invoiceRows])
  // What the Service block and the PDF Description column say: the open
  // draw's own description when there is one, else the job title (D62).
  // With no open draw the screen bills the whole balance, so no other
  // row's words belong here (a paid deposit's description on a final
  // balance would mislead). Screen and PDF share this.
  const serviceDescription = useMemo(() => invoiceDescription(billingDraw, contact), [billingDraw, contact])
  const [generating, setGenerating] = useState(false)
  // A payment row deletes with a second tap on its own button within 4
  // seconds (D57), through the shared hook, which ignores a second tap
  // within half a second of arming (OPS-02): which row is armed, and which
  // is being deleted.
  const deleteTap = useArmedId()
  const deleteArmed = deleteTap.armedId
  const [deletingId, setDeletingId] = useState<string | null>(null)
  // 'detail' = existing list-style breakdown (default, original UX).
  // 'document' = new InvoiceTemplate preview (Phase 2, opt-in so the
  // toggle is reversible and the existing flow stays untouched until
  // the operator chooses to switch).
  const [viewMode, setViewMode] = useState('detail')
  // Send Invoice state, mirrors Send Proposal flow on the Quote tab.
  // Builds the PDF locally, uploads to job-files, posts the storage_path
  // to /api/send-invoice for on the server Resend send + activity log.
  // The send is kept app wide (lib/invoiceSends), not in this screen: leave
  // the tab while Email is still going out and come back, or open the same
  // invoice on another screen, and it is still busy. This screen sends the
  // open draw's email, else the job's Balance due.
  const balanceSending = useSendInFlight(id ? sendKey.jobBalance(id) : null)
  const drawSending = useSendInFlight(billingDraw ? sendKey.invoice(billingDraw.id) : null)
  const sending = balanceSending || drawSending
  // Sent flag flips back to false after 2.4s so the Send button
  // briefly morphs to green ✓ "Sent" on success, mirrors the Compose
  // pattern. Gives the operator visual confirmation that's hard to
  // miss vs relying on the toast alone.
  const [sent, setSent] = useState(false)
  const [sharing, setSharing] = useState(false)
  // Where the labelled row does not fit (below 600 px, so every phone),
  // the three quiet actions are icon buttons that keep their names, so the
  // row fits a 320 px phone and Collect Payment reads whole on one line
  // (D48). Tablets and desktops keep the labels.
  const quietIconsOnly = useMediaQuery('(max-width: 599px)')
  // Each quiet action's name, shown as its text or, icon only, as its
  // aria-label, so the two can never drift apart.
  // Email asks with the second tap every send to a customer takes
  // (flows-ops-x2): the first tap names the address on the button, even
  // where the quiet actions are icons, and the second sends it there.
  const emailTap = useSecondTap()
  const emailArmed = emailTap.armed && !sending && !sent
  const emailLabel = sent ? 'Sent' : sending ? 'Sending…' : 'Email'
  const shareLabel = sharing ? 'Making the link' : 'Share link'
  // Inside the phone app the PDF goes to the share sheet, not a download.
  const downloadLabel = generating ? 'Generating…' : isNativeShell() ? 'Share PDF' : 'Download'

  // Who this job bills, by the rule every invoice uses (billTo): the email
  // and phone from fh_clients, where the office keeps them current, and the
  // job row's copy only when the client has none (DATA-05).
  const resolved = useMemo(() => {
    const to = billTo(contact, null)
    return { name: to.name, email: to.email, phone: to.phone, address: to.address }
  }, [contact])

  const totals = useMemo(() => {
    // True contract = job amount + approved change orders (matches the
    // PDF/InvoiceTemplate); without the COs the on-screen balance,
    // status pill and % paid disagreed with the document the customer got.
    const approvedCo = (changeOrders || [])
      .filter((co: any) => co?.status === 'approved')
      .reduce((s: number, co: any) => s + Number(co.amount || 0), 0)
    const amount = Number(contact?.amount || 0) + approvedCo
    const paid = payments.reduce((s, p) => s + Number(p.amount || 0), 0)
    const balance = Math.max(0, amount - paid)
    // Age from when the receivable went out (open draw's due/issue
    // date), NOT the job's creation date, the same anchor the Invoices
    // list uses. Anchoring on created_at made a job quoted in April and
    // first billed yesterday open with a red "Overdue · 91d" pill while
    // the A/R list said "Current · 1d".
    const drawAnchor = (() => {
      if (!billingDraw) return null
      const raw = billingDraw.due_at || billingDraw.issued_at || billingDraw.created_at
      const t = raw ? new Date(raw).getTime() : NaN
      return Number.isFinite(t) ? t : null
    })()
    const anchorMs = drawAnchor ?? (contact?.created_at ? new Date(contact.created_at).getTime() : NaN)
    const ageDays = Number.isFinite(anchorMs) ? Math.floor((Date.now() - anchorMs) / 86400000) : 0
    const bucket = bucketFor(ageDays)
    const isPaid = balance < 0.5 && amount > 0
    const isClosed = (contact?.stage || '').toLowerCase() === 'closed'
    const pctPaid = amount > 0 ? Math.min(100, Math.max(0, (paid / amount) * 100)) : 0
    return { amount, paid, balance, ageDays, bucket, isPaid, isClosed, pctPaid }
  }, [contact, payments, changeOrders, billingDraw])

  // The job's money in the words every money screen uses (flows-ops-8):
  // Contract, Invoiced, Paid, Balance, and the parts of the balance. The
  // job page's own money line reads the same figures.
  // Contract, Paid and Balance come from the job and its payments, so they
  // show before the invoices are read when the contract is known; Invoiced,
  // the parts of the balance and Overdue wait for the invoices.
  const now = useNow()
  const contractKnown = knownContractTotal({ amount: contact?.amount, changeOrders })
  const figures = useMemo(() => (invoicesRead || contractKnown != null) ? jobMoneyFigures({
    contract: contractKnown,
    invoices: invoiceRows,
    payments,
    now
  }) : null, [contractKnown, invoicesRead, invoiceRows, payments, now])

  const status = useMemo(() => {
    // Computed status, no stored invoice_status column today. The four
    // visible buckets cover the common cases without inventing schema.
    // Open or Overdue is said once the invoices are read, never guessed.
    if (totals.isClosed) return { label: 'Closed', tone: 'muted' }
    if (totals.isPaid) return { label: 'Paid', tone: 'good' }
    if (!invoicesRead || !figures) return null
    if (figures.overdue > 0.005) return { label: 'Overdue', tone: 'danger' }
    return { label: 'Open', tone: 'gold' }
  }, [totals, figures, invoicesRead])

  // The job's own company, whoever builds its documents (DATA-06): what is
  // known now for the preview, read again for each document.
  const documentProfile = useDocumentProfile(contact?.org_id)
  const company = useMemo(() => companyFromProfile(documentProfile.profile), [documentProfile.profile])
  const loadCompany = async () => companyFromProfile(await documentProfile.load())

  const pdfLineItems = useMemo(() => (
    billingDraw
      ? [{
          description: billingDraw.title?.trim() || `Invoice #${billingDraw.sequence_number}`,
          notes: serviceDescription,
          qty: 1,
          rate: Number(billingDraw.amount || 0),
          amount: Number(billingDraw.amount || 0)
        }]
      : [{
          description: serviceDescription,
          qty: 1,
          rate: totals.amount,
          amount: totals.amount
        }]
  ), [billingDraw, serviceDescription, totals.amount])
  // What this screen bills now: for an open draw, the allocator's figure
  // (what Money, the reminder email and the job page name for it, with the
  // job's other draws letting money logged against the job count); with no
  // open draw, the whole balance.
  const amountDueNow = billingDraw
    ? invoiceAmountDue({ invoice: billingDraw, contact, payments, changeOrders, invoices: invoiceRows })
    : totals.balance

  async function handleGeneratePDF() {
    if (!contact || generating) return
    setGenerating(true)
    try {
      const { generateInvoice, downloadPdf } = await loadPdf()
      const result = await generateInvoice({
        company: await loadCompany(),
        contact: {
          id: contact.id,
          name: resolved.name || 'Customer',
          address: resolved.address,
          phone: resolved.phone,
          email: resolved.email,
          job_title: contact.job_title
        },
        // Single canonical line, the new template renders a full
        // Balance Summary section underneath, so we no longer need
        // to inject a synthetic "Less: payments received" row.
        lineItems: pdfLineItems,
        taxRate: 0,
        notes: '',
        dueDate: '',
        dueDateIso: invoiceDueDate(billingDraw),
        invoiceId: contact.id,
        payments,
        // Null, not 0, when the job has no price: the PDF then leaves the
        // contract lines out instead of calling a $0 contract paid.
        contractTotal: Number(contact?.amount || 0) || null,
        previouslyPaid: totals.paid,
        // The hero names the same figure as amount_due below.
        amountDue: billingDraw ? amountDueNow : null,
        insurance,
        changeOrders,
        invoices: invoiceRows,
        // The same row the line items bill, so the number, hero amount
        // and due date describe one bill (null bills the whole balance).
        currentInvoice: billingDraw
      })
      if (!result?.doc) throw new Error('PDF generator returned no document')
      downloadPdf(result)
      if (!isNativeShell()) toastSuccess('Invoice PDF downloaded', result.filename)
    } catch (e: any) {
      toastError("Couldn't generate PDF", plainError(e, 'Try again.'))
    } finally {
      setGenerating(false)
    }
  }

  // Build the same invoice PDF that handleGeneratePDF builds, but
  // instead of downloading it locally, upload to job-files and POST
  // to /api/send-invoice. Server downloads via service role, attaches
  // to a Resend send with the contractor's company name as the
  // display-name + Reply-To. Mirrors the Send Proposal flow on the
  // Quote tab.
  // Mint a public share link for this invoice and copy it to the
  // clipboard. The customer opens the link → /p/{token} → sees the
  // branded InvoiceTemplate (no auth required, no app branding).
  // Resolution happens on the server via service role; the table
  // itself stays opaque to anonymous PostgREST traffic.
  async function handleShare() {
    if (!contact?.id || !user?.id || sharing) return
    setSharing(true)
    try {
      const link = await mintPublicLink({
        contactId: contact.id,
        userId: user!.id,
        kind: 'invoice'
      })
      // The phone app opens its share sheet; a browser copies, and offers
      // a Copy link button when it refuses the copy (lib/shareLink.ts).
      await shareOrCopyLink(
        { url: link.url, title: `Invoice for ${contact.name || 'your project'}` },
        { copied: 'Share link copied', hint: 'Send it however you want, text, email, anything.', ready: 'Share link ready' }
      )
    } catch (e: any) {
      toastError("Couldn't make the share link", plainError(e, 'Try again.'))
    } finally {
      setSharing(false)
    }
  }

  // No open issued draw but money is still owed: the send goes out as a
  // real fh_invoices row (the oldest unsent draft, else a new "Balance
  // due" for the part of the contract nobody has billed yet) through the
  // shared sendInvoiceEmail, so the issue date, due date and status are
  // tracked like every other send. An untracked ad hoc PDF left no open
  // invoice behind and A/R aging fell back to the job's creation date.
  // Resolves true once the email has gone out.
  async function sendTrackedBalanceInvoice(): Promise<boolean> {
    if (!contact) return false
    const { data: rows, error: listErr } = await fetchInvoicesForContact(contact.id)
    if (listErr) throw new Error(listErr.message || "Couldn't load this job's invoices")
    const plan = pickBalanceInvoice({ invoices: rows, contractTotal: totals.amount, balance: totals.balance })
    if (!plan) throw new Error('Nothing is owed on this job right now.')
    let invoice
    if (plan.invoice) {
      invoice = plan.invoice
    } else {
      // The new invoice's id is made once per send and kept app wide until
      // the row is known to exist. A retry after a lost answer writes the
      // same id, so it finds the first row (createInvoice reads it back)
      // instead of billing the balance a second time.
      const balanceKey = sendKey.jobBalance(contact.id)
      const intent = sendIntent(balanceKey)
      const { data: created, error: createErr } = await createInvoice({
        id: intent.id,
        contact,
        clientId: contact.client_id,
        userId: user!.id,
        title: 'Balance due',
        amount: plan.amount,
        due_at: new Date(Date.now() + 14 * 86400000).toISOString()
      })
      if (createErr || !created) throw new Error(createErr?.message || "Couldn't create the invoice")
      endSendIntent(balanceKey, intent)
      invoice = created
    }
    const wasDraft = String(invoice.status || '').toLowerCase() === 'draft'
    const review = reviewInvoice({ invoice, invoices: rows, contractTotal: totals.amount > 0 ? totals.amount : null })
    if (wasDraft && (review.excess > 0 || review.duplicates.length)) {
      navigate(`/invoices/${invoice.id}`)
      toastError('Review this draft before sending', 'Check similar invoices and approved contract value.')
      return false
    }
    // The draft can be going out from its own screen already.
    const endInvoice = startInvoiceSend(invoice.id, { reminder: false })
    if (!endInvoice) return false
    let res
    try {
      res = await sendInvoiceEmail({
        invoice,
        // Same recipient block as this screen's own PDF (client fallbacks).
        contact: { ...contact, name: resolved.name || contact.name, email: resolved.email, phone: resolved.phone, address: resolved.address },
        company: await loadCompany(),
        userId: user!.id,
        recipientEmail: resolved.email,
        payments,
        changeOrders,
        // The job's invoices, so this asks for what Money asks for on it.
        invoices: rows,
        insurance
      })
    } catch (e) {
      endInvoice(false)
      throw e
    }
    endInvoice(res.ok)
    if (res.ok) {
      // Name the bill that went out: it can be a draft draw rather than
      // the whole balance this screen showed.
      toastSuccess(`Invoice sent to ${res.recipient}`, `${invoice.title || `Invoice #${invoice.sequence_number}`} · ${moneyExact(invoice.amount)}`)
      if (res.statusError) toastError('Invoice not marked sent', 'The email went, but the invoice status did not update. Open the invoice to check it.')
      setSent(true)
      setTimeout(() => setSent(false), 2400)
    } else if (res.reason === 'sender_not_configured') {
      toastError(
        "Email not sent, sender isn't configured",
        wasDraft
          ? `${pdfHandedOverLine()} The invoice is saved as a draft.`
          : pdfHandedOverLine()
      )
    } else {
      throw new Error(res.message || 'Send failed')
    }
    refresh()
    return res.ok
  }

  async function handleSendInvoice() {
    if (!contact || sending) return
    if (!resolved.email) {
      toastError('Add a customer email first', 'Open the linked customer or job to add an email.')
      return
    }
    // One send of this bill at a time, from any screen: the open draw's
    // email, else the job's Balance due. Read and set at once, so a second
    // tap in the same frame sends nothing.
    const draw = billingDraw
    const end = draw ? startInvoiceSend(draw.id, { reminder: false }) : startSend(sendKey.jobBalance(contact.id))
    if (!end) return
    let delivered = false
    try {
      if (!draw && totals.balance > 0.5) {
        delivered = await sendTrackedBalanceInvoice()
        return
      }
      const { generateInvoice, downloadPdf } = await loadPdf()
      // One send id per send of the open draw, kept for every retry until
      // the email goes out or the draw, its amount due or its recipient
      // changes. A retry sends the same id and the PDF the first try
      // uploaded, so the customer gets one email (lib/invoiceSends).
      const intentKey = draw ? sendKey.invoice(draw.id) : null
      const intent: SendIntent | null = intentKey && draw ? sendIntent(intentKey, JSON.stringify([draw.updated_at, resolved.email, amountDueNow])) : null
      const buildPdf = async () => generateInvoice({
        company: await loadCompany(),
        contact: {
          id: contact.id,
          name: resolved.name || 'Customer',
          address: resolved.address,
          phone: resolved.phone,
          email: resolved.email,
          job_title: contact.job_title
        },
        lineItems: pdfLineItems,
        taxRate: 0,
        notes: '',
        dueDate: '',
        dueDateIso: invoiceDueDate(billingDraw),
        invoiceId: contact.id,
        payments,
        // Null, not 0, when the job has no price: the PDF then leaves the
        // contract lines out instead of calling a $0 contract paid.
        contractTotal: Number(contact?.amount || 0) || null,
        previouslyPaid: totals.paid,
        // The hero names the same figure as amount_due below.
        amountDue: billingDraw ? amountDueNow : null,
        insurance,
        changeOrders,
        invoices: invoiceRows,
        currentInvoice: billingDraw
      })
      let result: any = null
      let file = intent?.upload ?? null
      if (!file) {
        result = await buildPdf()
        if (!result?.doc) throw new Error('PDF generator returned no document')

        // Upload to job-files so the server can pull it with service role.
        const blob = result.doc.output('blob')
        const rowId = createUuid()
        const path = `${user!.id}/${contact.id}/${rowId}.pdf`
        const { error: upErr } = await supabase.storage
          .from('job-files')
          .upload(path, blob, { upsert: false, contentType: 'application/pdf' })
        if (upErr) throw new Error(plainError(upErr, 'The invoice PDF could not be saved, so nothing was sent. Try again.'))
        file = { path, filename: result.filename as string }
        if (intent) intent.upload = file
        // Audit row (best-effort).
        try {
          await supabase.from('fh_job_files').insert({
            id: rowId,
            user_id: user!.id,
            job_id: contact.id,
            filename: result.filename,
            storage_path: path,
            mime_type: 'application/pdf',
            size_bytes: blob.size || 0,
            kind: 'file'
          })
        } catch (e: any) {
          console.warn('[invoice] fh_job_files row insert failed', e)
        }
      }

      const sendRes = await fetch('/api/send-invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
        body: JSON.stringify({
          contact_id: contact.id,
          invoice_id: billingDraw?.id || null,
          invoice_updated_at: billingDraw?.updated_at,
          sender_user_id: user!.id,
          recipient_email: resolved.email,
          recipient_name: resolved.name || null,
          storage_path: file.path,
          filename: file.filename,
          ...(intent ? { send_id: intent.id } : {}),
          amount_due: amountDueNow
        })
      })
      const sendBody = await sendRes.json().catch(() => ({}))

      if (sendRes.status === 503 && sendBody?.error === 'sender_not_configured') {
        toastError(
          "Email not sent, sender isn't configured",
          pdfHandedOverLine()
        )
        downloadPdf(result ?? await buildPdf())
        return
      }
      if (!sendRes.ok || !sendBody?.ok) {
        // The provider's words and status go to the log; the owner reads
        // what did not happen and what to do (raw-errors-7).
        throw new Error(plainError({ ...sendBody, status: sendRes.status }, 'The invoice was not sent. Try again.'))
      }

      if (intentKey && intent) endSendIntent(intentKey, intent)
      toastSuccess(`Invoice sent to ${resolved.email}`, file.filename)
      setSent(true)
      setTimeout(() => setSent(false), 2400)
      refresh()
      delivered = true
    } catch (e: any) {
      toastError("Couldn't send invoice", plainError(e, 'The invoice was not sent. Try again.'))
    } finally {
      end(delivered)
    }
  }

  // Collect payment pays the bill this screen shows: the open draw's own
  // payment screen (prefilled with what is due on it), else the job's
  // payment recorder for the whole balance.
  function handleCollect() {
    hapticTap()
    if (billingDraw) {
      navigate(`/invoices/${billingDraw.id}/payment`)
      return
    }
    onOpenLogPayment?.()
  }

  function handleDeletePayment(paymentId: string, paymentAmount: number) {
    if (!user?.id || deletingId) return
    hapticTap()
    deleteTap.tap(paymentId, () => { void deletePaymentNow(paymentId, paymentAmount) })
  }

  async function deletePaymentNow(paymentId: string, paymentAmount: number) {
    setDeletingId(paymentId)
    // By id, with the row asked back: a payment carries the job creator's
    // id, so filtering on the signed in user matched nothing and still said
    // deleted. deletePayment also reopens what the payment had settled.
    const res = contact ? await deletePayment(contact as any, paymentId) : null
    setDeletingId(null)
    if (!res || res.error) {
      toastError("Couldn't delete payment", plainError(res?.error, 'This job is not loaded yet. Try again.'))
      refresh()
      return
    }
    if (res.statusError) {
      toastError('Payment deleted', `${moneyExact(paymentAmount)} removed, but the invoice and job status did not update. Check this job.`)
    } else {
      const parts = [
        res.reopenedInvoices.length === 1 ? 'An invoice is owed again' : res.reopenedInvoices.length > 1 ? `${res.reopenedInvoices.length} invoices are owed again` : '',
        res.reopenedJob ? 'The job is open again' : ''
      ].filter(Boolean)
      toastSuccess('Payment deleted', [`${moneyExact(paymentAmount)} removed.`, ...parts.map((t) => `${t}.`)].join(' '))
    }
    refresh()
  }

  const { stagger, item } = useFhMotion()

  if (loading) {
    return (
      <div className="fh-invoice-detail-state" style={{ padding: '24px 24px' }}>
        <div className="v3-skeleton" style={{ height: 28, width: 200, borderRadius: 10, marginBottom: 12 }} />
        <div className="v3-skeleton" style={{ height: 120, width: '100%', borderRadius: 10, marginBottom: 12 }} />
        <div className="v3-skeleton" style={{ height: 80, width: '100%', borderRadius: 10 }} />
      </div>
    )
  }

  if (error) {
    return (
      <div className="fh-invoice-detail-state" style={{ padding: '24px 24px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="v3-empty">
          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--v3-text)', marginBottom: 4 }}>
            {error}
          </div>
          <div style={{ fontSize: 12 }}>The job may have been removed.</div>
        </div>
      </div>
    )
  }

  if (!contact) return null

  // Read only for a partner on a job another company shared.
  const canEdit = !membership.loading && canEditJobMoney({
    userId: user?.id,
    orgId: membership.orgId,
    contactUserId: contact.user_id,
    contactOrgId: contact.org_id,
    canCreateFinancialDocs: membership.canCreateFinancialDocs
  })
  const forecastStorageKey = user?.id && canEdit && membership.canSeeFinancials
    ? forecastKey(user.id, membership.orgId, contact.id) : null

  return (
    <motion.div
      className="fh-job-money"
      variants={stagger}
      initial="hidden"
      animate="show"
      style={{ position: 'relative' }}
    >
      {/* View toggle, Detail (default) vs Document (the InvoiceTemplate
          preview). Reversible; sits at the top so the operator can flip
          without scrolling. */}
      <motion.div className="fh-invoice-detail__header" variants={item} style={{ padding: '8px 16px 4px', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
        <ViewModeToggle value={viewMode} onChange={setViewMode} />
      </motion.div>

      {viewMode === 'document' ? (
        <DocumentPreviewPane
          company={company}
          contact={contact}
          resolved={resolved}
          payments={payments}
          totals={totals}
          status={status}
          item={item}
          insurance={insurance}
          changeOrders={changeOrders}
          invoices={invoiceRows}
          currentInvoice={billingDraw}
          amountDue={billingDraw ? amountDueNow : null}
        />
      ) : null}
      {viewMode === 'document' ? null : (
      <>
      {/* ─── Existing list-style detail surface (preserved verbatim) ─── */}

      {/* HERO CARD, status pill + total + balance + paid progress */}
      <motion.div className="fh-invoice-detail__hero" variants={item} style={{ padding: '4px 16px 12px' }}>
        <div style={{
          padding: '16px 16px',
          borderRadius: 10,
          background: 'var(--v3-surface-glass)',
          backdropFilter: 'blur(14px) saturate(1.1)',
          WebkitBackdropFilter: 'blur(14px) saturate(1.1)',
          border: status?.tone === 'danger'
            ? '1px solid color-mix(in srgb, var(--v3-danger) 40%, transparent)'
            : '1px solid var(--v3-border)',
          boxShadow: '0 1px 0 var(--v3-glass-tint) inset, 0 8px 22px rgba(20, 20, 20, 0.40)',
          display: 'flex', flexDirection: 'column', gap: 12
        }}>
          {/* Status pill + age */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            {status
              ? <StatusPill status={status} />
              : invoicesQuery.isError
                ? <span />
                : <Skeleton width={72} height={26} />}
            {!totals.isClosed && !totals.isPaid && billingDraw && (
              <span style={{
                display: 'inline-flex', alignItems: 'center', gap: 4,
                fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 600,
                color: 'var(--v3-text-muted)', fontVariantNumeric: 'tabular-nums'
              }}>
                <Clock size={11} aria-hidden="true" />
                {totals.ageDays < 0
                  ? `in ${Math.abs(totals.ageDays)}d`
                  : totals.ageDays === 0
                    ? 'today'
                    : `${totals.ageDays}d`}
              </span>
            )}
          </div>

          {/* Client */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{
              fontFamily: 'var(--font-body)', fontSize: 20, fontWeight: 700,
              color: 'var(--v3-text)', letterSpacing: 0,
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
            }}>
              {resolved.name || 'Unnamed customer'}
            </span>
            {contact.job_title && (
              <span style={{
                fontFamily: 'var(--font-body)', fontSize: 12,
                color: 'var(--v3-text-muted)',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
              }}>
                {contact.job_title}
              </span>
            )}
          </div>

          {/* Contract, Invoiced, Paid and Balance, in the words of every
              money screen (flows-ops-8), with the parts of the balance. The
              strip carries the balance, so the card no longer prints it a
              second time as a big figure above it. Its own name keeps it
              apart from the job page's strip for a screen reader. */}
          <MoneyStrip figures={figures} invoicesRead={invoicesRead} label="Money on this job, Contract balance tab" />
          {invoicesQuery.isError && !invoicesRead && (
            <div role="status" className="fh-job-money__unread" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontFamily: 'var(--font-body)', fontSize: 14, lineHeight: '20px', color: 'var(--v3-text)' }}>
                The invoices on this job did not load.
              </span>
              <Button variant="secondary" size="md" onClick={() => { void invoicesQuery.refetch() }}>Try again</Button>
            </div>
          )}

          {/* Paid progress */}
          <div>
            <div style={{
              display: 'flex', justifyContent: 'flex-end',
              fontSize: 12, color: 'var(--v3-text-muted)',
              fontFamily: 'var(--font-body)', marginBottom: 5,
              fontVariantNumeric: 'tabular-nums'
            }}>
              <span style={{ color: 'var(--v3-text)' }}>
                {`${Math.round(totals.pctPaid)}% paid`}
              </span>
            </div>
            <div style={{
              height: 6, borderRadius: 10,
              background: 'var(--v3-track)', overflow: 'hidden'
            }}>
              <div style={{
                width: `${totals.pctPaid}%`,
                height: '100%',
                background: totals.pctPaid >= 100
                  ? 'var(--v3-success-bright)'
                  : 'linear-gradient(90deg, var(--v3-primary-deep), var(--v3-primary))',
                borderRadius: 10,
                transition: 'width 220ms ease',
                boxShadow: totals.pctPaid >= 100
                  ? '0 0 8px color-mix(in srgb, var(--fh-success) 40%, transparent)'
                  : 'none'
              }} />
            </div>
          </div>
        </div>
      </motion.div>

      {forecastStorageKey && (
        <motion.div variants={item}>
          <JobForecast
            key={forecastStorageKey}
            storageKey={forecastStorageKey}
            contract={contractKnown}
            recorded={jobMoney?.cost === undefined ? contact.cost ?? null : jobMoney.cost}
          />
        </motion.div>
      )}

      {/* SERVICE SUMMARY, derived single line, mirrors what the PDF
          synthesizes today. Real line item CRUD lives on the Quote tab
          (Job Detail) since that's where the data model is. */}
      <motion.div className="fh-invoice-detail__service" variants={item} style={{ padding: '0 16px 12px' }}>
        <SectionTitle>Service</SectionTitle>
        <div style={{
          marginTop: 8,
          padding: '12px 12px',
          borderRadius: 10,
          background: 'var(--v3-surface)',
          border: '1px solid var(--v3-border)',
          display: 'flex', alignItems: 'center', gap: 12
        }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{
              fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 600,
              color: 'var(--v3-text)', lineHeight: 1.35,
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
            }}>
              {serviceDescription}
            </div>
            {resolved.address && (
              <div style={{
                marginTop: 3,
                fontFamily: 'var(--font-body)', fontSize: 12,
                color: 'var(--v3-text-muted)',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
              }}>
                {resolved.address}
              </div>
            )}
          </div>
          <div style={{
            flexShrink: 0,
            fontFamily: 'var(--font-display)',
            fontSize: 20,
            color: 'var(--v3-text)',
            fontVariantNumeric: 'tabular-nums',
            lineHeight: 1
          }}>
            {fmtMoney(totals.amount)}
          </div>
        </div>
        <div style={{
          marginTop: 6,
          fontFamily: 'var(--font-body)', fontSize: 12,
          color: 'var(--v3-text-muted)', lineHeight: 1.4
        }}>
          Balance is the contract less what has been paid, work not invoiced yet included. Each invoice, what it asks for and when it is due is under Invoices.
        </div>
      </motion.div>

      {/* PAYMENT HISTORY */}
      <motion.div className="fh-invoice-detail__payments" variants={item} style={{ padding: '0 16px 12px' }}>
        <SectionTitle>Payments</SectionTitle>
        <div style={{ marginTop: 8 }}>
          {payments.length === 0 ? (
            <div className="v3-empty">
              <DollarSign size={20} color="var(--v3-text-muted)" style={{ margin: '0 auto 8px' }} />
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--v3-text)', marginBottom: 4 }}>
                No payments recorded yet.
              </div>
              {canEdit && <div style={{ fontSize: 12 }}>Tap Collect payment to log cash, a check or a transfer.</div>}
            </div>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {payments.map((p) => (
                <li
                  key={p.id}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 12,
                    padding: '12px 12px', borderRadius: 10,
                    background: 'var(--v3-surface)', border: '1px solid var(--v3-border)'
                  }}
                >
                  <span aria-hidden="true" style={{
                    width: 30, height: 30, borderRadius: 10,
                    background: 'var(--v3-surface-2)',
                    border: '1px solid var(--v3-border-strong)',
                    display: 'grid', placeItems: 'center',
                    color: 'var(--v3-success-text)',
                    flexShrink: 0
                  }}>
                    <CheckCircle2 size={14} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{
                      fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700,
                      color: 'var(--v3-text)', lineHeight: 1.3
                    }}>
                      {methodLabel(p.method)}
                      {p.reference ? <span style={{ color: 'var(--v3-text-muted)', fontWeight: 500 }}> · {p.reference}</span> : null}
                    </div>
                    <div style={{
                      marginTop: 2,
                      fontFamily: 'var(--font-body)', fontSize: 12,
                      color: 'var(--v3-text-muted)',
                      fontVariantNumeric: 'tabular-nums'
                    }}>
                      {fmtDate(p.paid_on || p.created_at)}
                    </div>
                  </div>
                  <div style={{
                    flexShrink: 0,
                    fontFamily: 'var(--font-display)', fontSize: 20,
                    color: 'var(--v3-text)',
                    fontVariantNumeric: 'tabular-nums', lineHeight: 1
                  }}>
                    {fmtMoney(p.amount)}
                  </div>
                  {canEdit && <button
                    type="button"
                    onClick={() => handleDeletePayment(p.id, Number(p.amount || 0))}
                    disabled={deletingId === p.id}
                    aria-label={deleteArmed === p.id ? `Tap again to delete the ${fmtMoney(p.amount)} payment` : `Delete the ${fmtMoney(p.amount)} payment`}
                    style={{
                      flexShrink: 0,
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4,
                      minHeight: 44, minWidth: 44, padding: deleteArmed === p.id ? '0 12px' : 0,
                      borderRadius: 10,
                      border: deleteArmed === p.id ? '1px solid var(--v3-danger-text)' : '1px solid var(--v3-border)',
                      background: 'transparent',
                      color: 'var(--v3-danger-text)',
                      fontFamily: 'var(--font-body)', fontSize: 12, fontWeight: 700,
                      cursor: deletingId === p.id ? 'wait' : 'pointer',
                      WebkitTapHighlightColor: 'transparent'
                    }}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    {deleteArmed === p.id && 'Tap again'}
                  </button>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </motion.div>

      </>
      )}

      {/* ACTION ROW, Email, Share link, Download and the gold Collect
          payment, in the flow of the Financials tab. A partner on a shared
          job reads the money and sends, shares and records none of it. */}
      {!canEdit ? (!membership.loading && (
        <p style={{ margin: 0, padding: '12px 16px 24px', fontFamily: 'var(--font-body)', fontSize: 14, lineHeight: 1.5, color: 'var(--v3-text-muted)' }}>
          Only the company that shared this job can change its money.
        </p>
      )) : <div
        className="fh-job-money__actions"
        style={{
          padding: '12px 16px 24px',
          display: 'flex', flexWrap: 'wrap', gap: 8
        }}
      >
        <button
          type="button"
          onClick={() => {
            hapticTap()
            // No client email on file, explain to the user instead of
            // silently no-op'ing (was the audit's #1 critical failure).
            if (!resolved.email) {
              toastError(
                'Add a customer email first',
                `${resolved.name || 'This customer'} has no email on file. Open the linked customer → edit details → add an email, then try again.`
              )
              return
            }
            emailTap.tap(() => { void handleSendInvoice() })
          }}
          disabled={sending}
          aria-label={emailArmed ? armedEmailWords(resolved.email) : quietIconsOnly ? emailLabel : undefined}
          title={emailArmed ? undefined : 'Email the invoice. Asks for a second tap first.'}
          style={{
            // Armed, it takes the whole row so the address reads in full;
            // the other actions move under it, away from the finger.
            ...(emailArmed ? { flex: '1 1 100%', padding: '12px 12px' } : quietIconsOnly ? { flex: '0 0 48px', padding: 0 } : { flex: 1, padding: '12px 12px' }),
            minHeight: 48,
            borderRadius: 10,
            background: sent
              ? 'linear-gradient(180deg, var(--v3-success-bright) 0%, var(--v3-success) 100%)'
              : emailArmed ? 'var(--fh-danger-fill)' : 'var(--v3-surface-2)',
            border: sent
              ? '1px solid color-mix(in srgb, var(--v3-success) 55%, transparent)'
              : emailArmed ? '2px solid var(--fh-danger)' : '1px solid var(--v3-border-strong)',
            color: sent
              ? '#141414'
              : emailArmed ? 'var(--fh-danger-ink)' : sending ? 'var(--v3-text-muted)' : 'var(--v3-text)',
            overflowWrap: 'anywhere',
            fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 600,
            cursor: sending ? 'wait' : 'pointer',
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            WebkitTapHighlightColor: 'transparent',
            touchAction: 'manipulation',
            opacity: 1,
            transition: 'background 200ms ease, border-color 200ms ease, color 200ms ease'
          }}
        >
          {sent ? <CheckCircle2 size={quietIconsOnly ? 18 : 14} aria-hidden="true" /> : <Send size={quietIconsOnly && !emailArmed ? 18 : 14} aria-hidden="true" />}
          {emailArmed ? <ArmedEmail email={resolved.email} /> : !quietIconsOnly && emailLabel}
        </button>
        <button
          type="button"
          onClick={() => { hapticTap(); handleShare() }}
          disabled={sharing}
          aria-label={quietIconsOnly ? shareLabel : undefined}
          title="Makes a link the customer can open on any phone or computer"
          style={{
            ...(quietIconsOnly ? { flex: '0 0 48px', padding: 0 } : { flex: 1, padding: '12px 12px' }),
            minHeight: 48,
            borderRadius: 10,
            background: 'var(--v3-surface-2)',
            border: '1px solid var(--v3-border-strong)',
            color: sharing ? 'var(--v3-text-muted)' : 'var(--v3-text)',
            fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 600,
            cursor: sharing ? 'wait' : 'pointer',
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            WebkitTapHighlightColor: 'transparent',
            touchAction: 'manipulation'
          }}
        >
          <LinkIcon size={quietIconsOnly ? 18 : 14} aria-hidden="true" />
          {!quietIconsOnly && shareLabel}
        </button>
        <button
          type="button"
          onClick={() => { hapticTap(); handleGeneratePDF() }}
          disabled={generating}
          aria-label={quietIconsOnly ? downloadLabel : undefined}
          title={isNativeShell() ? 'Share the invoice as a PDF' : 'Download the invoice as a PDF'}
          style={{
            ...(quietIconsOnly ? { flex: '0 0 48px', padding: 0 } : { flex: 1, padding: '12px 12px' }),
            minHeight: 48,
            borderRadius: 10,
            background: 'var(--v3-surface-2)',
            border: '1px solid var(--v3-border-strong)',
            color: generating ? 'var(--v3-text-muted)' : 'var(--v3-text)',
            fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 600,
            cursor: generating ? 'wait' : 'pointer',
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            WebkitTapHighlightColor: 'transparent',
            touchAction: 'manipulation'
          }}
        >
          <FileDown size={quietIconsOnly ? 18 : 14} aria-hidden="true" />
          {!quietIconsOnly && downloadLabel}
        </button>
        <button
          type="button"
          onClick={handleCollect}
          disabled={totals.isPaid && totals.balance < 0.5}
          style={{
            flex: 2,
            minHeight: 48,
            padding: '12px 12px',
            borderRadius: 10,
            border: 'none',
            background: (totals.isPaid && totals.balance < 0.5)
              ? 'var(--v3-surface-2)'
              : 'linear-gradient(180deg, var(--v3-primary-hot) 0%, var(--v3-primary) 100%)',
            color: (totals.isPaid && totals.balance < 0.5) ? 'var(--v3-text-muted)' : 'var(--v3-on-primary)',
            fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700,
            letterSpacing: 0,
            cursor: (totals.isPaid && totals.balance < 0.5) ? 'not-allowed' : 'pointer',
            boxShadow: (totals.isPaid && totals.balance < 0.5)
              ? 'none'
              : '0 0 0 3px rgba(201, 150, 58, 0.10), 0 4px 12px rgba(201, 150, 58, 0.18), 0 1px 0 var(--v3-border-strong) inset',
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            WebkitTapHighlightColor: 'transparent',
            touchAction: 'manipulation'
          }}
        >
          <DollarSign size={15} aria-hidden="true" />
          {totals.isPaid && totals.balance < 0.5 ? 'Paid in full' : 'Collect payment'}
        </button>
      </div>}
    </motion.div>
  )
}

/* ─────────────────────────────────────────────────────────
   Phase 2, Document preview pane.
   Mounts the new InvoiceTemplate from src/components/documents
   inside the same screen, behind an opt-in ViewModeToggle. Mapping
   is read-only: pulls already-loaded contact + payments + totals
   out of state and shapes them into the template's prop contract.
   No new queries; no schema changes.
   ───────────────────────────────────────────────────────── */
function DocumentPreviewPane({ company, contact, resolved, payments, totals, status, item, insurance, changeOrders, invoices = [], currentInvoice = null, amountDue = null }: any) {
  const docStatus = (() => {
    const tone = status?.tone
    if (tone === 'good')   return 'paid'
    if (tone === 'danger') return 'overdue'
    if (tone === 'muted')  return 'closed'
    return 'outstanding'
  })()
  // "This invoice" = the current open draw's amount (capped at the
  // balance), exactly like the public link, billing totals.balance
  // here made this preview demand the whole remaining contract while
  // the Draws tab sent the same customer a $5K draw.
  const drawIsOpen = currentInvoice
    && !['paid', 'void', 'draft'].includes(String(currentInvoice.status || '').toLowerCase())
  // The screen hands in the allocator's figure for the open draw, so the
  // preview reads the same amount as the PDF and the email.
  const thisInvoiceAmount = drawIsOpen
    ? (amountDue ?? Math.min(totals.balance, Number(currentInvoice.amount || 0)))
    : totals.balance

  return (
    <motion.div
      className="fh-invoice-document-pane"
      variants={item}
      style={{
        // Cream backdrop so the white letter-paper reads as a real
        // document on the otherwise-dark v3 surface.
        padding: '8px 12px calc(48px + env(safe-area-inset-bottom, 0px))',
        background: '#141414'
      }}
    >
      <InvoiceTemplate
        company={company}
        contact={{
          id: contact.id,
          name: resolved.name,
          address: resolved.address,
          phone: resolved.phone,
          email: resolved.email,
          job_title: contact.job_title
        }}
        project={{
          title: contact.job_title || 'Construction services',
          address: resolved.address
        }}
        contractTotal={Number(contact?.amount || 0)}
        payments={payments}
        previouslyPaid={totals.paid}
        thisInvoice={thisInvoiceAmount}
        balanceRemaining={totals.balance}
        invoices={invoices}
        currentInvoice={currentInvoice}
        meta={{
          // fh_contacts has no due_at column, issue/due dates come off
          // the current fh_invoices draw, falling back to job created_at
          // for the issue date and no due date when there is no draw.
          issuedAt: currentInvoice?.issued_at || contact.created_at,
          dueDate: invoiceDueDate(currentInvoice)
        }}
        status={docStatus}
        insurance={insurance}
        changeOrders={changeOrders}
      />
    </motion.div>
  )
}

function ViewModeToggle({ value, onChange }: any) {
  const opts = [
    { v: 'detail',   label: 'Detail' },
    { v: 'document', label: 'Document' }
  ]
  return (
    <div
      role="tablist"
      aria-label="View mode"
      style={{
        display: 'inline-flex',
        padding: 4,
        borderRadius: 10,
        background: 'var(--v3-surface)',
        border: '1px solid var(--v3-border)',
        flexShrink: 0
      }}
    >
      {opts.map((o) => {
        const on = value === o.v
        return (
          <button
            key={o.v}
            type="button"
            role="tab"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            onKeyDown={handleTablistKeyDown}
            onClick={() => { if (!on) { hapticTap(); onChange(o.v) } }}
            style={{
              padding: '8px 12px',
              minHeight: 44,
              borderRadius: 10,
              border: 0,
              background: on ? 'var(--v3-primary-soft)' : 'transparent',
              color: on ? 'var(--v3-primary-text)' : 'var(--v3-text-muted)',
              fontFamily: 'var(--font-body)',
              fontSize: 12,
              fontWeight: 700,
              letterSpacing: 0,
              cursor: on ? 'default' : 'pointer',
              WebkitTapHighlightColor: 'transparent'
            }}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

function SectionTitle({ children }: any) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      gap: 8, padding: '8px 4px 0'
    }}>
      <Eyebrow>
        {children}
      </Eyebrow>
    </div>
  )
}

function StatusPill({ status }: any) {
  const palette = (() => {
    switch (status.tone) {
      case 'gold':
        return {
          bg: 'var(--v3-primary-soft)',
          border: 'color-mix(in srgb, var(--v3-primary) 35%, transparent)',
          color: 'var(--v3-primary-text)'
        }
      case 'good':
        return {
          bg: 'color-mix(in srgb, var(--fh-success) 14%, transparent)',
          border: 'color-mix(in srgb, var(--fh-success) 45%, transparent)',
          color: 'var(--v3-success-text)'
        }
      case 'danger':
        return {
          bg: 'rgba(192, 57, 43, 0.14)',
          border: 'rgba(192, 57, 43, 0.45)',
          color: 'var(--v3-danger-text)'
        }
      default:
        return {
          bg: 'var(--v3-surface-2)',
          border: 'var(--v3-border)',
          color: 'var(--v3-text-muted)'
        }
    }
  })()
  return (
    <Eyebrow style={{ padding: '4px 12px', borderRadius: 10, background: palette.bg, border: `1px solid ${palette.border}`, color: palette.color }}>
      {status.label}
    </Eyebrow>
  )
}
