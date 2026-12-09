// A customer's statement, /clients/:id/statement (Phase 9, Task 14, D57).
// It took the place of the statement sheet the customer page and Money's
// Who owes you opened: every open invoice across the customer's
// properties rolled into one document, then emailed, downloaded or shared
// as a link. Each sent invoice still owed on is a row with its number,
// what it is for, when it was sent and is due, how late it is, its
// amount, what was paid and its balance, and it opens the invoice
// (flows-ops-23). Inside the phone app the PDF and the link go to its share
// sheet, so the buttons read Share the PDF and Share link there, and no
// toast calls the PDF downloaded (native-feel-r1). The figures come from
// the same gatherStatement the PDF,
// the email, the customer link and Money's Who owes you use, to the cent:
// Total due is what is owed on issued invoices (invoices billed to the
// client directly included), and contract money not yet invoiced is
// listed apart, under its own heading, outside Total due.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import { Button, Chip, IconButton, SkeletonRows } from '../../components/fh'
import DataErrorState from '../../components/DataErrorState.tsx'
import { useAuth } from '../../contexts/AuthContext.tsx'
import { useClientDetail } from '../../lib/queries.ts'
import { companyFromProfile } from '../../lib/invoices.ts'
import { useDocumentProfile } from '../../lib/companyBranding.ts'
import { daysPastDue, gatherStatement, downloadStatement, sendStatementEmail, statementMoneyQuery, type StatementInvoiceLine } from '../../lib/statement.ts'
import { invoiceReference } from '../../lib/invoiceReference.ts'
import { parseDateOnly } from '../../lib/dates.ts'
import { useNow } from '../../lib/useNow.ts'
import { mintPublicLink, listClientStatementLinks, buildPublicUrl } from '../../lib/publicLink.ts'
import { toast, toastSuccess, toastInfo } from '../../lib/toast.ts'
import { shareOrCopyLink } from '../../lib/shareLink.ts'
import { moneyExact } from '../../lib/format.ts'
import { hapticTap } from '../../lib/haptics.ts'
import { sendKey, startSend, useSendInFlight } from '../../lib/invoiceSends.ts'
import { recordRoute } from '../../lib/records.ts'
import { useSecondTap } from '../../lib/secondTap.ts'
import { isNativeShell, nativeCan } from '../../lib/nativeShell.ts'
import { customerMoneyFigures } from '../../lib/moneyView.ts'
import MoneyStrip from '../../components/money/MoneyStrip.tsx'
import ArmedEmail, { armedEmailWords } from '../../components/money/ArmedEmail.tsx'
import './client-statement.css'
import { plainError } from '../../lib/serviceErrors.ts'

// A statement is a financial document: every figure here must match the
// PDF and the email to the cent, never a "$12K" abbreviation.
const money = moneyExact

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Nov 27", with the year when it is not this year. */
function shortDate(value: string | null | undefined, now: Date): string {
  const d = parseDateOnly(value ?? null)
  if (!d) return ''
  const base = `${MONTHS[d.getMonth()]} ${d.getDate()}`
  return d.getFullYear() === now.getFullYear() ? base : `${base}, ${d.getFullYear()}`
}

export default function ClientStatement() {
  const { id } = useParams()
  const { user } = useAuth()
  const navigate = useNavigate()
  const { data: bundle, isPending: loading, isError, refetch } = useClientDetail(id, user?.id)
  const client = bundle?.client ?? null
  const [busy, setBusy] = useState<null | 'download' | 'email' | 'link'>(null)
  // The email is kept app wide (lib/invoiceSends), not in this screen:
  // leave the statement while it is still going out and come back, and it
  // is still busy.
  const emailOut = useSendInFlight(id ? sendKey.statement(id) : null)
  // Email statement asks with the second tap every send to a customer
  // takes (flows-ops-x2): the first names the address, the second sends.
  const emailTap = useSecondTap()
  const titleRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => { titleRef.current?.focus({ preventScroll: true }) }, [])

  // The invoices and the payments with the invoice each one paid, which
  // the client bundle does not carry.
  const jobIds = useMemo(() => (bundle?.jobs ?? []).map((j) => j.id), [bundle])
  const moneyQuery = useQuery({
    ...statementMoneyQuery(id, jobIds),
    enabled: !!id && !!client
  })
  const data = useMemo(
    () => gatherStatement(
      (bundle?.jobs ?? []) as any,
      moneyQuery.data?.payments ?? [],
      (bundle?.changeOrders ?? []) as any,
      { invoices: moneyQuery.data?.invoices ?? [] }
    ),
    [bundle, moneyQuery.data]
  )
  const moneyReady = !!moneyQuery.data
  const invoices = data.invoices ?? []
  const now = useNow()
  // The customer's money in the words every money screen uses
  // (flows-ops-8): Contract, Invoiced, Paid and Balance, and the parts of
  // the balance. What is due on invoices is this statement's Total due.
  const figures = useMemo(() => moneyQuery.data
    ? customerMoneyFigures({
        jobs: (bundle?.jobs ?? []) as any,
        invoices: moneyQuery.data.invoices,
        payments: moneyQuery.data.payments,
        changeOrders: (bundle?.changeOrders ?? []) as any,
        now
      })
    : null, [bundle, moneyQuery.data, now])
  // The client's own company, whoever builds the statement (DATA-06).
  const documentProfile = useDocumentProfile(client?.org_id)
  // Invoice numbers as the customer reads them on the PDF (formats-1).
  const companyName = companyFromProfile(documentProfile.profile).name
  const loadCompany = async () => companyFromProfile(await documentProfile.load())
  const recipientEmail = (client?.email || '').trim()
  const title = client?.company_name || client?.name || 'customer'
  const home = recordRoute('client', id || '')
  // The phone app's share sheet takes the PDF and the link (native-feel-r1).
  const inApp = isNativeShell()
  const sharesLink = nativeCan('share')

  function goBack() {
    hapticTap()
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) navigate(-1)
    else navigate(home, { replace: true })
  }

  async function handleDownload() {
    if (!data || busy || !client) return
    setBusy('download')
    try {
      await downloadStatement({ company: await loadCompany(), client, data })
      // In the phone app the share sheet that opened says it all.
      if (!inApp) toastSuccess('Statement downloaded', `${money(data.totalDue)} across ${invoices.length} invoice${invoices.length === 1 ? '' : 's'}`)
    } catch (e: any) {
      toast('Could not generate the statement', { description: plainError(e, 'Try again.') })
    } finally {
      setBusy(null)
    }
  }

  function onEmailTap() {
    if (busy || emailOut) return
    // With no email on file there is nothing to confirm: the send says so.
    if (!recipientEmail) { void handleEmail(); return }
    hapticTap()
    emailTap.tap(() => { void handleEmail() })
  }

  async function handleEmail() {
    if (!data || busy || emailOut || !client || !user?.id) return
    const end = startSend(sendKey.statement(client.id))
    if (!end) return
    let sent = false
    setBusy('email')
    try {
      const res = await sendStatementEmail({ company: await loadCompany(), client, data, userId: user.id, recipientEmail })
      sent = res.ok
      if (res.ok) {
        toastSuccess(`Statement sent to ${res.recipient}`, `${money(data.totalDue)} due`)
        goBack()
      } else if (res.reason === 'no_email') {
        toast('No email on file', { description: isNativeShell() ? 'Add an email to this customer first, or share the PDF yourself.' : 'Add an email to this customer first, or download and send manually.' })
      } else if (res.reason === 'sender_not_configured') {
        toastInfo(
          inApp ? 'Email not set up' : 'Email not set up, downloaded instead',
          inApp ? 'The statement PDF opened in the share sheet, so you can send it yourself.' : 'The statement PDF was saved to your device.'
        )
        goBack()
      } else {
        toast("Couldn't send the statement", { description: res.message || 'The statement was not sent. Try again.' })
      }
    } finally {
      end(sent)
      setBusy(null)
    }
  }

  // Mint (or reuse) a client scoped public statement link and copy it. The
  // customer opens /p/{token}: the same rollup as a live web page with the
  // contractor's branding, no login.
  async function handleShareLink() {
    if (busy || !client?.id || !user?.id) return
    setBusy('link')
    try {
      const existing = await listClientStatementLinks(client.id)
      const url = existing.length > 0
        ? buildPublicUrl(existing[0].token)
        : (await mintPublicLink({ clientId: client.id, userId: user.id, kind: 'statement' })).url
      await shareOrCopyLink(
        { url, title: `Statement for ${title}` },
        { copied: 'Statement link copied', hint: 'Send via text, email, however you like.', ready: 'Statement link ready' }
      )
    } catch (e: any) {
      toast("Couldn't create the link", { description: plainError(e, 'Try again.') })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="fhcs">
      <header className="fhcs-head">
        <IconButton aria-label="Back" icon={ChevronLeft} variant="plain" size={44} onClick={goBack} />
        {/* "Statement" on its own line and the customer under it, so a long
            name never takes the title to three lines (flows-ops-23). */}
        <h1 className="fhcs-title" ref={titleRef} tabIndex={-1}>
          {loading && !client ? 'Statement' : (
            <>Statement<span className="fhc-vh"> for</span> <span className="fhcs-title__name">{title}</span></>
          )}
        </h1>
      </header>
      <p className="fhcs-lede">Every open invoice across all properties, rolled into one document.</p>

      {loading && !client && <div className="fhcs-body"><SkeletonRows rows={3} label="Loading the statement" /></div>}

      {!loading && (isError || !client) && (
        <div className="fhcs-body">
          <DataErrorState
            title={isError ? "Couldn't load this customer" : 'This customer is gone'}
            message={isError ? 'Check your connection and try again. Nothing was changed.' : 'It may have been deleted.'}
            actionLabel={isError ? 'Try again' : ''}
            onRetry={() => { void refetch() }}
          />
        </div>
      )}

      {client && !moneyReady && !moneyQuery.isError && (
        <div className="fhcs-body"><SkeletonRows rows={3} label="Loading the statement" /></div>
      )}

      {client && moneyQuery.isError && (
        <div className="fhcs-body">
          <DataErrorState
            title="Couldn't load the invoices"
            message="Check your connection and try again. Nothing was changed."
            actionLabel="Try again"
            onRetry={() => { void moneyQuery.refetch() }}
          />
        </div>
      )}

      {client && moneyReady && (
        <div className="fhcs-body">
          {figures && (figures.contract > 0 || figures.invoiced > 0) && (
            <MoneyStrip className="fhcs-strip" figures={figures} label={`Money with ${title}`} />
          )}
          {invoices.length === 0 && (
            <p className="fhcs-empty">
              Nothing outstanding for this customer right now. Statements roll up what is owed on sent invoices across every property.
            </p>
          )}

          {invoices.length > 0 && (
            <>
              <ul className="fhcs-invoices" aria-label="Open invoices">
                {invoices.map((l) => (
                  <InvoiceLine key={l.invoiceId} line={l} reference={invoiceReference({ id: l.invoiceId, sequence_number: l.sequenceNumber, contact_id: l.contactId, client_id: l.clientId, issued_at: l.issuedAt, created_at: l.createdAt }, companyName)} now={now} />
                ))}
              </ul>
              <div className="fhcs-total">
                <span className="fhcs-total__label">Total due</span>
                <span className="fhcs-total__amount">{money(data.totalDue)}</span>
              </div>

              <div className="fhcs-actions">
                {/* Where Email statement goes, on the screen before it is
                    tapped (flows-ops-12). */}
                <p className="fhcs-to" id="fhcs-to">
                  {recipientEmail
                    ? `Sends to ${recipientEmail}`
                    : <>No email on file. <Link className="fhcs-to__add" to={home}>Add an email</Link></>}
                </p>
                <Button
                  // Armed, it is a question rather than the gold next step
                  // (flows-ops-x2), in the armed look.
                  variant={emailTap.armed && recipientEmail ? 'secondary' : 'primary'}
                  size="lg"
                  onClick={onEmailTap}
                  loading={busy === 'email' || emailOut}
                  disabled={!!busy && busy !== 'email'}
                  title={recipientEmail ? `Email to ${recipientEmail}` : 'No customer email on file'}
                  aria-describedby="fhcs-to"
                  aria-label={emailTap.armed && recipientEmail ? armedEmailWords(recipientEmail) : undefined}
                >
                  {emailTap.armed && recipientEmail ? <ArmedEmail email={recipientEmail} /> : 'Email statement'}
                </Button>
                <Button variant="secondary" size="lg" onClick={handleDownload} loading={busy === 'download'} disabled={!!busy && busy !== 'download'}>
                  {inApp ? 'Share the PDF' : 'Download'}
                </Button>
                <Button variant="quiet" size="lg" onClick={handleShareLink} loading={busy === 'link'} disabled={!!busy && busy !== 'link'}>
                  {sharesLink ? 'Share link' : 'Copy share link'}
                </Button>
              </div>
            </>
          )}

          {data.notInvoiced.length > 0 && <NotInvoiced data={data} />}
        </div>
      )}
    </div>
  )
}

// One sent invoice still owed on: what it is for and its balance, then its
// number and job, when it was sent and is due, how late it is, and its
// amount and what was paid. The row opens the invoice.
function InvoiceLine({ line, reference, now }: { line: StatementInvoiceLine; reference: string; now: Date }) {
  const late = daysPastDue(line.dueAt, now)
  const sent = shortDate(line.issuedAt || line.createdAt, now)
  const due = shortDate(line.dueAt, now)
  const dueDay = parseDateOnly(line.dueAt)
  const dueToday = !!dueDay && dueDay.toDateString() === now.toDateString()
  return (
    <li className="fhcs-invoice">
      <Link className="fhcs-invoice__link" to={`/invoices/${line.invoiceId}`}>
        <span className="fhcs-invoice__top">
          <span className="fhcs-invoice__title">{line.title}</span>
          <span className="fhcs-invoice__balance">{money(line.balance)}</span>
        </span>
        <span className="fhcs-invoice__meta">
          <span className="fhcs-invoice__ref">{reference}</span>
          {line.property !== line.title && <span>{line.property}</span>}
        </span>
        <span className="fhcs-invoice__meta">
          {sent && <span>{`Sent ${sent}`}</span>}
          {due && <span>{dueToday ? 'Due today' : `Due ${due}`}</span>}
          {late > 0 && <Chip label={`${late} ${late === 1 ? 'day' : 'days'} overdue`} tone="danger" />}
        </span>
        <span className="fhcs-invoice__meta">
          <span>{`Amount ${money(line.amount)}`}</span>
          <span>{`Paid ${money(line.paid)}`}</span>
        </span>
      </Link>
    </li>
  )
}

// Contract money nobody has invoiced yet: shown so the contractor sees it,
// in its own quiet block, never part of Total due.
function NotInvoiced({ data }: { data: ReturnType<typeof gatherStatement> }) {
  return (
    <section className="fhcs-later" aria-labelledby="fhcs-later-title">
      <h2 className="fhcs-later__title" id="fhcs-later-title">Not invoiced yet</h2>
      <p className="fhcs-later__note">Contract work still to bill, by job. It is not part of the total above.</p>
      <ul className="fhcs-lines">
        {data.notInvoiced.map((l) => (
          <li key={l.contactId} className="fhcs-line">
            <span className="fhcs-line__property">{l.property}</span>
            <span className="fhcs-line__balance">{money(l.balance)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
