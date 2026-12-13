// src/screens/PublicDoc.tsx
//
// Public client-facing document page at /p/:token. Resolves the
// token via the /api/public-link Netlify function (on the server,
// service-role) and renders the same ProposalTemplate or
// InvoiceTemplate the contractor sees in-app.
//
// White-label: every byte the customer sees belongs to the
// contractor. The page chrome is a neutral cream backdrop framing
// the letter-paper template, no FieldHorse name, logo, or
// navigation surfaces appear. The browser tab title is set to the
// contractor's company name + the project so the link looks like
// it came from them.
//
// The one exception is the Fieldhorse proposal theme (spec 9.9), a
// phone first page a company picks in Settings: it fills the screen on
// the --fh- tokens (Day and Night follow the customer's phone) and ends
// with a small "Powered by Fieldhorse". A company with no
// estimate_template keeps the classic page above (decision D13).
//
// Auth: this route renders OUTSIDE the AppShell (no Gated wrapper).
// Anyone with the token can view; the on the server function gates
// expiry / revocation / not-found.

import { proposalIssuedAt } from '../lib/proposalDate.ts'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import {
  ProposalTemplate,
  InvoiceTemplate,
  mapItemsToScope,
  resolveBrandGold
} from '../components/documents'
import { longDate } from '../components/documents/format.ts'
import { ContactLinks } from '../components/documents/DocumentShell.tsx'
import { DOC_COLORS, DOC_FONTS } from '../components/documents/tokens.ts'
import { statementInvoices } from '../components/public/statementInvoices.ts'
import ApproveProposalBar, { type ApproveCheck } from '../components/public/ApproveProposalBar.tsx'
import QuoteSummary, { type SummaryStanding } from '../components/public/QuoteSummary.tsx'
import ApprovedNext from '../components/public/ApprovedNext.tsx'
import DocumentLoading from '../components/public/DocumentLoading.tsx'
import PayCard from '../components/public/PayCard.tsx'
import KeepCopy from '../components/public/KeepCopy.tsx'
import { documentTitle } from '../components/public/documentTitle.ts'
import { useApprovalJump } from '../components/public/useApprovalJump.ts'
import type { ReactNode } from 'react'
import type { ProposalPortal } from '../components/documents/proposalThemes.tsx'
import '../components/documents/fieldhorse-proposal.css'
import ProjectRecord from '../components/public/ProjectRecord.tsx'
import { buildPortalView, portalStatus, quoteFingerprint, type PublicDocPayload } from '../lib/portalView.ts'
import { gatherStatement } from '../lib/statement.ts'
import { publicInvoiceView } from '../components/public/invoiceView.ts'
import { money } from '../components/documents/format.ts'

// `error` is what the customer reads when there is no document to show;
// `retry` is set when the read failed (no answer, a server error) rather
// than the link being refused, so the page offers Try again; `refusal` says
// why the server refused the link (it expired, or it is gone: revoked,
// removed or never existed), so the page says who to ask for a new one;
// `contractor` is who that is, when the server names them.
type PublicDocState = {
  loading: boolean
  data: PublicDocPayload | null
  error: string | null
  retry?: boolean
  refusal?: 'expired' | 'gone' | null
  contractor?: { name: string; phone: string } | null
}

const READ_FAILED = 'We could not load this document just now. Please try again.'
const LINK_GONE = 'This link is no longer available.'

// How wide a card under a document is: the letter's width under a quote
// (customer-page.css sets --pd-width there), 760 px under the narrower
// change order and statement cards.
const NOTE_WIDTH = 'var(--pd-width, 760px)'

// The Fieldhorse theme draws its own approve capsule and fills the page;
// every other template keeps the classic page and bar.
function isFieldhorse(payload: PublicDocPayload): boolean {
  return payload.kind === 'proposal'
    && String(payload.company?.estimate_template || '').toLowerCase() === 'fieldhorse'
}

// Whether the page drawn from this payload offers the approve bar. The
// render and the check before an approval posts both ask this, so nothing
// posts from a page that, once redrawn, no longer offers approval. Every
// theme offers it only while the quote is open (PortalView.open: not
// approved, no changes requested, not past its valid until date, not lost
// or closed), and never for a declined proposal or one never sent, which
// the server refuses too (FN-18).
function approvable(payload: PublicDocPayload, now: Date): boolean {
  if (payload.kind !== 'proposal') return false
  const status = portalStatus(payload)
  if (status === 'rejected' || status === 'draft') return false
  return buildPortalView(payload, now).open
}

// The status chip the classic letter shows the customer: where the quote
// stands for them, never an internal state (Draft, Viewed) and never the
// contractor's word for it (Sent): an open quote is awaiting their
// approval.
function customerStatus(payload: PublicDocPayload, now: Date): string {
  const status = portalStatus(payload)
  if (status === 'approved' || status === 'changes_requested') return status
  const pv = buildPortalView(payload, now)
  if (pv.expired) return 'expired'
  if (status === 'rejected') return 'rejected'
  if (pv.closed || status === 'draft') return 'closed'
  return 'awaiting'
}

// The same standing as a chip on the summary above the letter. A quote that
// waits on the customer shows none: the Review and approve link says it.
function summaryStanding(status: string): SummaryStanding {
  if (status === 'approved') return { label: 'Approved', good: true }
  if (status === 'changes_requested') return { label: 'Changes requested' }
  if (status === 'expired') return { label: 'Expired' }
  if (status === 'rejected') return { label: 'Declined' }
  if (status === 'closed') return { label: 'Not open' }
  return null
}

// The name and time of an approval given on this page.
type ApprovedHere = { name: string; at: string }

// A job's proposal link does not say who approved and when (D12); a quote
// record's link does. Until the link says it, the page remembers the
// approval it just recorded, so the customer reads their own name and the
// date beside what is due, and on the signature line.
function withApprovalHere(payload: PublicDocPayload, here: ApprovedHere | null): PublicDocPayload {
  if (!here || portalStatus(payload) !== 'approved') return payload
  const contact = payload.contact || {}
  if (contact.approved_by_name || contact.approved_at) return payload
  return { ...payload, contact: { ...contact, approved_by_name: here.name, approved_at: here.at } }
}

// What the customer is agreeing to, posted with an approval so the server
// records it only for the document the page showed (FN-18): the base
// total of the lines, counted as the approval snapshot counts it (neither
// optional nor excluded lines; qty times rate when a line has no amount),
// in whole cents, and the quote's version.
function shownProposal(payload: PublicDocPayload) {
  let totalCents = 0
  for (const i of payload.items || []) {
    if (i?.is_optional || i?.is_excluded) continue
    const amount = i?.amount != null ? Number(i.amount || 0) : Number(i?.qty || 0) * Number(i?.rate || 0)
    totalCents += Math.round(amount * 100)
  }
  return {
    expected_total: totalCents / 100,
    expected_updated_at: (payload as { updated_at?: string | null }).updated_at ?? null
  }
}

// "Ask about this" on an optional item opens the request changes form with
// this text in the box; Back puts focus back on the button tapped (opener).
// A new id each tap, so tapping again reopens it.
type AskSeed = { id: number; text: string; opener: HTMLElement | null }

// One read of the link: the quote, or why there is none. `refused` holds
// the server's error and message when it refused the link itself (a 404 or
// 410: revoked, expired, the job deleted, an unknown token); it is null
// when the read failed in a way worth retrying (no answer, too many
// requests, a server error).
type LinkRead =
  | { ok: true; payload: PublicDocPayload }
  | { ok: false; refused: { error: string | null; message: string | null } | null }

export default function PublicDoc() {
  const { token } = useParams()
  const [state, setState] = useState<PublicDocState>({ loading: true, data: null, error: null })
  const [ask, setAsk] = useState<AskSeed | null>(null)
  // Set once the bar has recorded an approval or sent a question. Neither
  // leaves anything to ask, even when the read after it fails and the page
  // still shows the quote as it was.
  const [finished, setFinished] = useState(false)
  // Set while the latest read of the link was refused (revoked, expired,
  // removed). The server takes no question then, so the page offers none;
  // a read that works clears it.
  const [linkRefused, setLinkRefused] = useState(false)
  // The approval recorded on this page, if any (see withApprovalHere).
  const [approvedHere, setApprovedHere] = useState<ApprovedHere | null>(null)
  // Set once the classic bar has sent a request for changes. The page then
  // reads the link again, so the letter and the summary say Changes
  // requested, and the bar stays to show its own confirmation.
  const [askedHere, setAskedHere] = useState(false)
  const onAsk = useCallback((item: string, opener?: HTMLElement) => {
    setAsk((prev) => ({ id: (prev?.id ?? 0) + 1, text: `About \u201c${item}\u201d: `, opener: opener ?? null }))
  }, [])
  // The Review and approve link on the first screen and the card it jumps to.
  const jump = useApprovalJump()
  // The payload on the page, for the check before an approval posts.
  const shown = useRef<PublicDocPayload | null>(null)
  shown.current = state.data

  // Reads the link. The first read fills the page or shows why it cannot;
  // a later read that fails leaves the page as it is, so a reload after an
  // approval never replaces the thank you with an error.
  const load = useCallback(async (): Promise<LinkRead> => {
    if (!token) return { ok: false, refused: null }
    const keepOrFail = (message: string, more: Pick<PublicDocState, 'retry' | 'refusal' | 'contractor'> = {}) => {
      setState((prev) => (prev.data ? prev : { loading: false, data: null, error: message, ...more }))
    }
    try {
      const res = await fetch(`/api/public-link?token=${encodeURIComponent(token)}`)
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body?.ok) {
        const isRefusal = res.status === 404 || res.status === 410
        const company = body?.company
        keepOrFail(
          // The server says a link the sender turned off was "revoked"; the
          // customer reads plain words for it.
          isRefusal
            ? (body?.error === 'revoked' ? LINK_GONE : (body?.message || LINK_GONE))
            : (body?.message || READ_FAILED),
          {
            retry: !isRefusal,
            refusal: !isRefusal ? null : body?.error === 'expired' ? 'expired' : 'gone',
            contractor: isRefusal && typeof company?.name === 'string' && company.name
              ? { name: company.name, phone: typeof company.phone === 'string' ? company.phone : '' }
              : null
          }
        )
        const refused = res.status === 404 || res.status === 410
          ? {
              error: typeof body?.error === 'string' ? body.error : null,
              message: typeof body?.message === 'string' ? body.message : null
            }
          : null
        if (refused) setLinkRefused(true)
        return { ok: false, refused }
      }
      setLinkRefused(false)
      setState({ loading: false, data: body, error: null })
      // Brand the browser tab as the contractor's, not ours, and name the
      // document and its number first: Save as PDF names the file after it.
      document.title = documentTitle(body as PublicDocPayload)
      return { ok: true, payload: body as PublicDocPayload }
    } catch {
      keepOrFail(READ_FAILED, { retry: true })
      return { ok: false, refused: null }
    }
  }, [token])

  const reload = useCallback(() => { void load() }, [load])

  // After an approval or a question on the Fieldhorse page: read the link
  // again so the page shows what the server now holds, as reopening it
  // would, and drop the question buttons whatever that read brings.
  const afterDecision = useCallback((approved?: ApprovedHere) => {
    setFinished(true)
    if (approved?.name) setApprovedHere(approved)
    void load()
  }, [load])
  const afterApproval = useCallback((approved?: ApprovedHere) => {
    if (approved?.name) setApprovedHere(approved)
    void load()
  }, [load])
  const afterRequest = useCallback(() => {
    setAskedHere(true)
    void load()
  }, [load])

  // Before an approval posts, read the quote again, which also redraws the
  // page from what the server now says. When the redrawn page offers no
  // approve bar (approved or sent back for changes meanwhile; on the
  // Fieldhorse page also expired, say at midnight, or closed), nothing
  // posts and the page shows the real state. A total that changed stops
  // the approval with its own message; any other change to what the
  // customer agrees to (the lines, the terms, the warranty) stops it too.
  // A read the server refused (the link revoked, expired or removed)
  // carries its reason to the bar; a read that failed for a moment asks
  // for another try. The classic page still leaves expiry and a closed job
  // to the server, which answers with the reason (D24). The read records a
  // view, which is fine.
  const checkBeforeApprove = useCallback(async (): Promise<ApproveCheck> => {
    const before = shown.current
    const read = await load()
    if (!read.ok) return read.refused ? { refused: read.refused } : 'failed'
    const fresh = read.payload
    const now = new Date()
    if (!approvable(fresh, now)) return 'closed'
    if (!before) return 'ok'
    if (Math.round(buildPortalView(before, now).total * 100) !== Math.round(buildPortalView(fresh, now).total * 100)) return 'changed'
    if (quoteFingerprint(before) !== quoteFingerprint(fresh)) return 'updated'
    return 'ok'
  }, [load])

  // Until the document names its sender, the tab names no one: never the
  // app, on a page that belongs to the contractor.
  useEffect(() => { document.title = 'Document' }, [token])
  // A link the server refused says so in the tab too.
  useEffect(() => {
    if (state.data || !state.refusal) return
    document.title = state.refusal === 'expired' ? 'Link expired' : 'Link not available'
  }, [state.data, state.refusal])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      if (cancelled) return
      await load()
    })()
    return () => { cancelled = true }
  }, [load])

  const { loading, error } = state
  // What the page draws: the payload, with an approval given here written in.
  const data = state.data ? withApprovalHere(state.data, approvedHere) : null
  const retryRead = () => {
    setState({ loading: true, data: null, error: null })
    void load()
  }
  const proposalStatus = data ? portalStatus(data) : ''

  if (!loading && data && isFieldhorse(data)) {
    // Open means approvable: not approved, no changes requested, not
    // expired, not closed (approvable() below says the same). The page's
    // total, so the approval sentence quotes what the page shows.
    const pv = buildPortalView(data, new Date())
    // Only while the server still takes a question (PortalView.canAsk), the
    // link was not just refused, and the customer has not just approved or
    // asked one.
    const canAsk = pv.canAsk && !finished && !linkRefused
    // The page's one main landmark, so a screen reader can jump to the
    // document (A11Y-12).
    return (
      <main className="fhp-ground">
        <ProposalView
          data={data}
          portal={{
            payload: data,
            onAsk: canAsk ? onAsk : undefined,
            // Approved on this page: the Approved capsule takes focus (a11y-x3).
            focusResult: Boolean(approvedHere),
            // Not once an approval or a question went out from this page,
            // even when the read after it failed and the quote looks open.
            jump: approvable(data, new Date()) && !finished ? jump : undefined,
            approveBar: approvable(data, new Date()) ? (
              <div id={jump.targetId} ref={jump.target} tabIndex={-1} className="pd-jump-target">
                <ApproveProposalBar
                  skin="fieldhorse"
                  token={token}
                  companyName={data.company?.name || ''}
                  contactName={data.contact?.name || ''}
                  contractTotal={pv.total > 0 ? pv.total : (Number(data.contact?.amount || 0) || null)}
                  onBeforeApprove={checkBeforeApprove}
                  onApproved={afterDecision}
                  onRequested={afterDecision}
                  onStale={reload}
                  requestSeed={ask}
                  canAsk={canAsk}
                  expected={shownProposal(data)}
                />
              </div>
            ) : pv.open ? (
              // Open by its dates, but declined or never sent.
              <NotOpenNote companyName={data.company?.name} phone={data.company?.phone} docLabel="quote" />
            ) : null
          }}
        />
      </main>
    )
  }

  return (
    // The same cream ground the loading screen draws (document-loading.css),
    // so the page does not move when the document lands.
    <main className="pdl-ground">
      {loading && <DocumentLoading />}
      {!loading && error && (
        <ErrorState
          message={error}
          onRetry={state.retry ? retryRead : undefined}
          askForNew={Boolean(state.refusal)}
          contractor={state.contractor}
        />
      )}
      {!loading && data && data.kind === 'proposal' && (
        <div className="pd-quote">
          <KeepCopy />
          <QuoteSummary
            pv={buildPortalView(data, new Date())}
            company={data.company}
            job={data.contact?.job_title || data.contact?.name || 'Construction services'}
            address={data.contact?.address}
            standing={summaryStanding(customerStatus(data, new Date()))}
            // Not once an approval or a request went out from this page,
            // even when the read after it failed and the quote looks open.
            jump={approvable(data, new Date()) && !approvedHere && !askedHere ? jump : null}
          />
          {proposalStatus === 'approved' && <ProjectRecord payload={data} />}
          {/* The approval card, and what replaces it once the quote is
              decided, sits in the letter right after the totals, before the
              terms: Approve was three or four screens down under them
              (first-impression-3). */}
          <ProposalView data={data} afterTotals={<>
            {(approvable(data, new Date()) || (askedHere && proposalStatus === 'changes_requested')) && (
              <div id={jump.targetId} ref={jump.target} tabIndex={-1} className="pd-jump-target">
                <ApproveProposalBar
                  token={token}
                  companyName={data.company?.name || ''}
                  contactName={data.contact?.name || ''}
                  contractTotal={Number(data.contact?.amount || 0) || null}
                  initialName={data.contact?.name || ''}
                  onBeforeApprove={checkBeforeApprove}
                  onApproved={afterApproval}
                  // Read the link again once a request is sent, so the chip
                  // on the letter and the summary say Changes requested.
                  onRequested={afterRequest}
                  onStale={reload}
                  expected={shownProposal(data)}
                />
              </div>
            )}
            {proposalStatus === 'approved' && (
              <ApprovedNext pv={buildPortalView(data, new Date())} company={data.company} focusOnShow={Boolean(approvedHere)} />
            )}
            {proposalStatus !== 'approved' && proposalStatus !== 'changes_requested' && !approvable(data, new Date()) && (
              <NotOpenNote
                companyName={data.company?.name}
                phone={data.company?.phone}
                docLabel="quote"
                expired={buildPortalView(data, new Date()).expired}
              />
            )}
            {proposalStatus === 'changes_requested' && !askedHere && (
              <ChangesRequestedNote
                companyName={data.company?.name}
                requestedNote={data.contact?.quote_change_request_note}
                requestedAt={data.contact?.quote_change_requested_at}
              />
            )}
          </>} />
        </div>
      )}
      {!loading && data && data.kind === 'invoice'  && <InvoiceView  data={data} />}
      {!loading && data && data.kind === 'change_order' && (
        <ChangeOrderView data={data} token={token} onApproved={reload} />
      )}
      {!loading && data && data.kind === 'statement' && <StatementView data={data} />}
      {/* Fallback so an unrecognized link kind never renders a blank page. */}
      {!loading && data && !['proposal', 'invoice', 'change_order', 'statement'].includes(data.kind) && (
        <ErrorState message="This document type can't be displayed here. Please ask the sender for an updated link." />
      )}
    </main>
  )
}

/* Customer facing change order page: contractor letterhead feel, the
   one CO this link points at, contract before/after, and the same
   typed-signature approval bar proposals use. */
function ChangeOrderView({ data, token, onApproved }: any) {
  const { contact, company, changeOrders } = data
  // Respect the contractor's brand accent instead of hardcoding gold, so
  // the change order matches the estimate/invoice they've been receiving.
  const brand = resolveBrandGold(company)
  const co = (changeOrders || []).find((c: any) => c.id === data.change_order_id)
  if (!co) return <ErrorState message="This change order is no longer available." />

  const priorApproved = (changeOrders || [])
    .filter((c: any) => c.status === 'approved' && c.id !== co.id)
    .reduce((s: number, c: any) => s + Number(c.amount || 0), 0)
  // In whole cents, so $25,200 plus $1,250.50 is $26,450.50 exactly.
  const contractBefore = Math.round((Number(contact?.amount || 0) + priorApproved) * 100) / 100
  const delta = Number(co.amount || 0)
  const contractAfter = Math.round((contractBefore + delta) * 100) / 100
  const isCredit = delta < 0
  const approved = co.status === 'approved'
  // Only a sent change order takes a signature (public-co-approve); a void,
  // declined or draft one shows that it is not open.
  const open = co.status === 'sent'

  return (
    <>
      <KeepCopy />
      <div className="pd-sheet" style={{
        maxWidth: 760, margin: '0 auto',
        padding: '32px 24px 24px',
        borderRadius: 10, background: 'white',
        boxShadow: '0 24px 64px -32px rgba(20, 20, 20, 0.3)',
        fontFamily: 'var(--font-body)', color: '#141414'
      }}>
        {/* Letterhead */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingBottom: 16, borderBottom: '2px solid #141414' }}>
          <div style={{ minWidth: 0 }}>
            {company?.logo_url && (
              <img src={company.logo_url} alt="" style={{ height: 34, marginBottom: 8, display: 'block' }} />
            )}
            <div style={{ fontFamily: DOC_FONTS.body, fontSize: 20, fontWeight: 700, letterSpacing: 0, lineHeight: 1.2 }}>
              {company?.name || 'Contractor'}
            </div>
            {(company?.phone || company?.email) && (
              // The phone and the email are links a customer can tap.
              <div style={{ fontSize: 12, color: '#5C5C5C' }}>
                <ContactLinks company={{ phone: company.phone, email: company.email }} />
              </div>
            )}
          </div>
          <div style={{ textAlign: 'right', flexShrink: 0 }}>
            <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0, color: brand }}>
              Change order
            </div>
            <div style={{ fontFamily: DOC_FONTS.body, fontSize: 20, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
              #{co.sequence_number}
            </div>
          </div>
        </div>

        {/* Project + change */}
        <div style={{ padding: '16px 0 4px' }}>
          <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0, color: '#5C5C5C' }}>
            Project
          </div>
          <div style={{ fontSize: 14, fontWeight: 600, marginTop: 3 }}>
            {contact?.job_title || contact?.name || 'Construction services'}
          </div>
          {contact?.address && (
            <div style={{ fontSize: 12, color: '#5C5C5C', marginTop: 2 }}>{contact.address}</div>
          )}

          <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0, color: '#5C5C5C', marginTop: 18 }}>
            Change in scope
          </div>
          <div style={{ fontSize: 16, fontWeight: 600, marginTop: 3 }}>{co.title}</div>
          {co.description && (
            <p style={{ margin: '8px 0 0', fontSize: 14, lineHeight: 1.6, color: '#141414', whiteSpace: 'pre-wrap' }}>
              {co.description}
            </p>
          )}
        </div>

        {/* Money table */}
        <div style={{ marginTop: 20, borderTop: '1px solid #F2EDE4' }}>
          <MoneyRow label="Contract before this change" value={moneyFmt(contractBefore)} />
          <MoneyRow
            label={isCredit ? 'This change (credit)' : 'This change'}
            value={`${isCredit ? '−' : '+'}${moneyFmt(Math.abs(delta))}`}
            accent={isCredit ? '#AD4029' : brand}
          />
          <MoneyRow label="Contract after approval" value={moneyFmt(contractAfter)} strong />
        </div>
      </div>

      {!approved && !open && (
        <NotOpenNote companyName={company?.name} phone={company?.phone} docLabel="change order" />
      )}
      {open && (
        <ApproveProposalBar
          token={token}
          variant="change_order"
          companyName={company?.name || ''}
          contactName={contact?.name || ''}
          contractTotal={contractAfter}
          initialName={contact?.name || ''}
          onApproved={onApproved}
          onStale={onApproved}
          expected={{ expected_amount: delta, expected_updated_at: co.updated_at ?? null }}
        />
      )}
      {approved && (
        <div style={{
          maxWidth: 760, margin: '24px auto 0', padding: '24px 24px',
          borderRadius: 10, background: '#F6EAE6',
          border: '1px solid rgba(173, 64, 41, 0.40)',
          fontFamily: 'var(--font-body)', color: '#141414', textAlign: 'center'
        }}>
          <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0, color: '#923620', marginBottom: 6 }}>
            Change order approved
          </div>
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
            Signed{co.approved_by_name ? ` by ${co.approved_by_name}` : ''}{co.approved_at ? ` on ${longDate(co.approved_at, company?.timezone)}` : ''}. {company?.name || 'The contractor'} has been notified.
          </p>
        </div>
      )}
    </>
  )
}

function MoneyRow({ label, value, strong, accent, testId }: any) {
  return (
    <div style={{
      display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12,
      padding: '12px 0', borderBottom: '1px solid #F2EDE4'
    }}>
      <span style={{ fontSize: strong ? 13 : 12.5, fontWeight: strong ? 700 : 500, color: strong ? '#141414' : '#5C5C5C' }}>
        {label}
      </span>
      <span data-testid={testId} style={{
        fontFamily: DOC_FONTS.body,
        fontSize: strong ? 20 : 16, fontWeight: strong ? 700 : 600,
        fontVariantNumeric: 'tabular-nums',
        color: accent || '#141414'
      }}>
        {value}
      </span>
    </div>
  )
}

// Every amount a customer reads on this page keeps its cents.
function moneyFmt(n: any) {
  return money(n, { cents: true })
}

function ChangesRequestedNote({ companyName, requestedNote, requestedAt }: any) {
  return (
    <div
      style={{
        maxWidth: NOTE_WIDTH,
        margin: '24px auto 0',
        padding: '24px 24px',
        borderRadius: 10,
        background: 'rgba(201, 150, 58, 0.10)',
        border: '1px solid rgba(201, 150, 58, 0.40)',
        fontFamily: 'var(--font-body)',
        color: '#141414',
        textAlign: 'center'
      }}
    >
      <div style={{
        fontSize: 12,
        fontWeight: 700,
        letterSpacing: 0,
        color: '#7A5A1F',
        marginBottom: 8
      }}>
        Changes requested
      </div>
      <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
        {companyName || 'The contractor'} has your feedback and will send a revised quote before approval.
        {requestedAt ? ` Request received ${new Date(requestedAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}.` : ''}
      </p>
      {requestedNote ? (
        <p style={{
          margin: '16px 0 0',
          fontSize: 14,
          lineHeight: 1.5,
          textAlign: 'left',
          color: '#5C5C5C',
          fontStyle: 'italic',
          whiteSpace: 'pre-wrap'
        }}>
          {requestedNote}
        </p>
      ) : null}
    </div>
  )
}

// A document the customer can read but no longer approve: expired,
// declined, lost, never sent, or a change order that is void or a draft.
function NotOpenNote({ companyName, phone, docLabel, expired = false }: {
  companyName?: string | null
  phone?: string | null
  docLabel: string
  expired?: boolean
}) {
  const who = companyName || 'the contractor'
  const tel = String(phone || '').replace(/[^0-9+]/g, '')
  return (
    <section
      aria-label={expired ? `This ${docLabel} has expired` : `This ${docLabel} is not open`}
      style={{
        maxWidth: NOTE_WIDTH, margin: '24px auto 0', padding: '24px 24px', borderRadius: 10,
        background: '#FFFFFF', border: '1px solid rgba(20, 20, 20, 0.16)',
        fontFamily: 'var(--font-body)', color: '#141414', textAlign: 'center'
      }}
    >
      <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
        {expired ? `This ${docLabel} has expired.` : `This ${docLabel} is not open for approval.`} Ask {who} for an updated one.
      </p>
      {tel && (
        <a href={`tel:${tel}`} style={{ display: 'inline-block', marginTop: 12, minHeight: 44, lineHeight: '44px', fontSize: 14, fontWeight: 700, color: '#141414' }}>
          Call {who}
        </a>
      )}
    </section>
  )
}

// There is no document to show. The sentence says what happened; a link the
// server refused (expired, revoked, removed, mistyped) also says who to ask
// for a new one, with a link to call them when the server names them; a
// read that failed offers Try again.
function ErrorState({ message, onRetry, contractor, askForNew = false }: {
  message: string
  onRetry?: () => void
  contractor?: { name: string; phone: string } | null
  /** The link itself is dead: say who to ask for a new one. */
  askForNew?: boolean
}) {
  const tel = String(contractor?.phone || '').replace(/[^0-9+]/g, '')
  return (
    <div
      style={{
        maxWidth: 480, margin: '20vh auto',
        padding: 24, background: 'white', borderRadius: 10,
        fontFamily: 'var(--font-body)', color: '#141414',
        textAlign: 'center', boxShadow: '0 24px 48px -24px rgba(20, 20, 20,0.2)'
      }}
    >
      <h1 style={{ margin: 0, fontSize: 18, lineHeight: 1.4, fontWeight: 700, letterSpacing: 0, color: '#141414' }}>
        {message}
      </h1>
      {askForNew && (
        <p style={{ margin: '12px 0 0', fontSize: 15, lineHeight: 1.5, color: '#141414' }}>
          Ask {contractor?.name || 'the company that sent it'} for a new one.
        </p>
      )}
      {contractor && tel && (
        <div style={{ marginTop: 8 }}>
          <a className="pd-link" href={`tel:${tel}`}>Call {contractor.name}</a>
        </div>
      )}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          style={{
            marginTop: 16, minHeight: 44, padding: '0 24px', borderRadius: 10,
            border: '1px solid #141414', background: '#FFFFFF', color: '#141414',
            fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 700, cursor: 'pointer'
          }}
        >
          Try again
        </button>
      )}
    </div>
  )
}

function ProposalView({ data, portal, afterTotals }: { data: PublicDocPayload; portal?: ProposalPortal; afterTotals?: ReactNode }) {
  const { contact, company, items, changeOrders, insurance, photos } = data
  const mapped = mapItemsToScope(items ?? undefined)
  const exclusionsArray = [
    ...(mapped.exclusions || []),
    ...((contact?.exclusions_text || '').split(/\n+/).map((s: any) => s.trim()).filter(Boolean))
  ]
  // The typed name and the date go on the signature line once the quote is
  // approved, only when the link says who approved: a name is never guessed.
  const approvedBy = String(contact?.approved_by_name || '').trim()
  const approval = portalStatus(data) === 'approved' && (approvedBy || contact?.approved_at)
    ? { mode: 'approved', clientName: approvedBy, clientApprovedAt: contact?.approved_at || null }
    : null
  return (
    <ProposalTemplate
      company={company}
      contact={contact}
      project={{
        title: contact?.job_title || contact?.name || 'Construction services',
        address: contact?.address || ''
      }}
      scopeSections={mapped.scopeSections}
      upgrades={mapped.upgrades}
      pricing={{
        baseTotal: mapped.baseTotal,
        upgradeTotal: mapped.upgradeTotal,
        discount: 0,
        taxRate: 0
      }}
      // terms_text is the contractor's PAYMENT terms, it was being
      // shoved under the Warranty heading while the payment section
      // showed a hardcoded 50/40/10 schedule the contractor never set.
      paymentTermsText={contact?.terms_text || ''}
      warrantyText={company?.warranty_default || ''}
      exclusions={exclusionsArray}
      insurance={insurance}
      changeOrders={changeOrders}
      photos={photos || []}
      meta={{
        issuedAt: proposalIssuedAt(contact || {}),
        expiresAt: contact?.quote_expires_at || null
      }}
      status={portal ? (portalStatus(data) || 'sent') : customerStatus(data, new Date())}
      approval={approval}
      portal={portal}
      afterTotals={afterTotals}
    />
  )
}

function InvoiceView({ data }: any) {
  const { contact, company, payments, changeOrders, insurance, photos } = data
  // Every figure on this page comes from publicInvoiceView: what the open
  // invoice still owes by the allocator the app, the PDF and the email
  // use, in whole cents. A job that has invoice rows is never asked for
  // its contract balance, and once every issued invoice is settled the
  // page keeps the number and dates of the last bill and asks for nothing.
  const view = publicInvoiceView({ contact, payments, changeOrders, invoices: data.invoices })
  const shown = view.shown
  // What this invoice is for (the invoice Description must show) and the
  // note the contractor wrote on it, as the PDF prints them.
  const lineItems = shown
    ? [{
        id: shown.id,
        description: String(shown.title || '').trim() || `Invoice #${shown.sequence_number}`,
        notes: String(shown.description || '').trim() || contact?.job_title || '',
        qty: 1,
        rate: shown.amount,
        amount: shown.amount
      }]
    : undefined
  return (
    <div className="pd-invoice">
    <KeepCopy />
    {/* What the page asks for and how to pay it; the button quotes the
        same number as the page's "Amount due". A paid invoice asks for
        nothing. */}
    {view.amountDue > 0 && <PayCard company={company} amount={view.amountDue} heading="Pay this invoice" />}
    <ProjectRecord payload={data} />
    <InvoiceTemplate
      company={company}
      contact={contact}
      project={{
        title: contact?.job_title || (view.showContractPosition ? 'Construction services' : ''),
        address: contact?.address || ''
      }}
      lineItems={lineItems}
      notes={String(shown?.notes || '').trim() || undefined}
      contractTotal={view.contractTotal}
      showContractPosition={view.showContractPosition}
      payments={payments}
      previouslyPaid={view.paid}
      thisInvoice={view.amountDue}
      balanceRemaining={view.balance}
      invoices={view.rows}
      currentInvoice={shown}
      meta={{
        issuedAt: shown?.issued_at || contact?.created_at,
        dueDate: view.current?.due_at || null
      }}
      status={view.status}
      insurance={insurance}
      changeOrders={changeOrders}
      photos={photos || []}
      asPage
    />
    </div>
  )
}

/* Customer facing statement, one letterhead page rolling up what the
   client owes on sent invoices. Uses the same gatherStatement rollup the
   in app statement and the emailed PDF use, so the web view agrees with
   what the contractor sent. Contract money not yet invoiced is listed
   apart and is not part of Total due. A payload from before the server
   sent invoices keeps the older contract less paid rollup. */
function StatementView({ data }: any) {
  const { client, company, jobs, payments, changeOrders } = data
  const brand = resolveBrandGold(company)
  const rolled = gatherStatement(
    jobs || [], payments || [], changeOrders || [],
    Array.isArray(data.invoices) ? { invoices: data.invoices } : {}
  )
  const who = client?.company_name || client?.name || 'Customer'
  const today = new Date().toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })

  return (
    <>
      <KeepCopy />
      {rolled.totalDue > 0 && <PayCard company={company} amount={rolled.totalDue} heading="Pay your balance" />}
      <div className="pd-sheet" style={{
        maxWidth: 760, margin: '0 auto',
        padding: '32px 24px 24px',
        borderRadius: 10, background: 'white',
        boxShadow: '0 24px 64px -32px rgba(20, 20, 20, 0.3)',
        fontFamily: 'var(--font-body)', color: '#141414'
      }}>
        {/* Letterhead */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingBottom: 16, borderBottom: '2px solid #141414' }}>
          <div style={{ minWidth: 0 }}>
            {company?.logo_url && (
              <img src={company.logo_url} alt="" style={{ height: 34, marginBottom: 8, display: 'block' }} />
            )}
            <div style={{ fontFamily: DOC_FONTS.body, fontSize: 20, fontWeight: 700, letterSpacing: 0, lineHeight: 1.2 }}>
              {company?.name || 'Contractor'}
            </div>
            {(company?.phone || company?.email) && (
              // The phone and the email are links a customer can tap.
              <div style={{ fontSize: 12, color: '#5C5C5C' }}>
                <ContactLinks company={{ phone: company.phone, email: company.email }} />
              </div>
            )}
          </div>
          <div style={{ textAlign: 'right', flexShrink: 0 }}>
            <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0, color: brand }}>
              Statement
            </div>
            <div style={{ fontSize: 12, color: '#5C5C5C', marginTop: 4 }}>{today}</div>
          </div>
        </div>

        {/* Billed-to */}
        <div style={{ padding: '16px 0 4px' }}>
          <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0, color: '#5C5C5C' }}>
            Statement for
          </div>
          <div style={{ fontSize: 14, fontWeight: 600, marginTop: 3 }}>{who}</div>
          {client?.address && (
            <div style={{ fontSize: 12, color: '#5C5C5C', marginTop: 2 }}>{client.address}</div>
          )}
        </div>

        {/* Per-property lines */}
        {rolled.lines.length === 0 ? (
          <div style={{ marginTop: 20, padding: '24px 0', textAlign: 'center', color: '#5C5C5C', fontSize: 14, borderTop: '1px solid #F2EDE4' }}>
            Nothing is owed on sent invoices right now. Thank you.
          </div>
        ) : (
          <div style={{ marginTop: 20, borderTop: '1px solid #F2EDE4' }}>
            {rolled.lines.map((l: any) => {
              // The open invoices behind the line: each number, what it is
              // for and when it is due, the late one in red.
              const open = statementInvoices({
                lineId: l.contactId,
                lineName: l.property,
                invoices: data.invoices,
                companyName: company?.name,
                clientId: client?.id,
                timeZone: company?.timezone
              })
              return (
                <div key={l.contactId} style={{ padding: '12px 0', borderBottom: '1px solid #F2EDE4' }}>
                  <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 600, color: '#141414', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {l.property}
                      </div>
                      <div style={{ fontSize: 12, color: '#5C5C5C', marginTop: 2 }}>
                        {moneyFmt(l.paid)} paid of {moneyFmt(l.contract)}
                      </div>
                    </div>
                    <span style={{ flexShrink: 0, fontFamily: DOC_FONTS.body, fontSize: 16, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: '#141414' }}>
                      {moneyFmt(l.balance)}
                    </span>
                  </div>
                  {open.length > 0 && (
                    <ul aria-label={`Invoices for ${l.property}`} style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'grid', gap: 4 }}>
                      {open.map((inv) => (
                        <li key={inv.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, fontSize: 13, lineHeight: 1.45, color: '#141414' }}>
                          <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                            {inv.label}
                            {inv.due && <>, <span style={inv.pastDue ? { color: DOC_COLORS.alertRed, fontWeight: 700 } : { color: '#5C5C5C' }}>{inv.due}</span></>}
                          </span>
                          {open.length > 1 && (
                            <span style={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums', color: '#5C5C5C' }}>{moneyFmt(inv.owed)}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )
            })}
            <MoneyRow label="Total due" value={moneyFmt(rolled.totalDue)} strong accent={brand} testId="statement-total-due" />
          </div>
        )}

        {rolled.notInvoiced.length > 0 && (
          <section aria-labelledby="stmt-not-invoiced" style={{ marginTop: 24 }}>
            <div id="stmt-not-invoiced" style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0, color: '#5C5C5C' }}>
              Not yet invoiced
            </div>
            <p style={{ margin: '4px 0 0', fontSize: 12, lineHeight: 1.5, color: '#5C5C5C' }}>
              Contract amounts still to be billed. They are not part of the total due.
            </p>
            {rolled.notInvoiced.map((l: any) => (
              <MoneyRow key={l.contactId} label={l.property} value={moneyFmt(l.balance)} />
            ))}
          </section>
        )}
      </div>
    </>
  )
}
