// src/components/documents/proposalThemes.tsx
//
// Selectable customer facing estimate designs. Each theme is a complete
// letter-paper render of the same normalized `view` produced by
// ProposalTemplate, so the contractor can pick the look that fits their
// brand (Settings → Estimate template) and every surface, in-app
// preview and the public /p/:token page, renders it identically. Theme
// colors come from THEME_PALETTES in tokens.ts, which the PDF export
// (src/lib/pdf.js) reads too, so the emailed or signed PDF matches.
//
// Themes here all share three principles that distinguish them from the
// legacy 'classic' layout:
//   1. Individual line items (one row per service: Qty · Unit Price · Amount)
//   2. The contractor's own uploaded logo, top of document
//   3. A distinct visual identity (header treatment, table, totals)
//
// FieldhorseProposal (the last export) is the exception: it is the phone
// first customer portal of the October 2026 redesign (spec 9.9), built from
// the fh components and --fh- tokens so it follows Day and Night, and it
// reads lib/portalView.ts instead of the letter paper helpers below. It
// ships as a choice in Settings and is never the default (decision D13).
//
// The distinctive part of each theme is its header + parties + line item
// table + totals. Supporting sections (scope prose, payment terms,
// exclusions, photos, insurance, change orders, signature) are rendered
// by the shared <SupportingSections> block so the themes stay focused
// and feature-complete without duplicating that machinery three times.

import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Phone, Printer } from 'lucide-react'
import { DOC_COLORS, DOC_FONTS, THEME_PALETTES } from './tokens.ts'
import { money, longDate, trustLine, zonedDocumentDate } from './format.ts'
import { formatPhone } from '../../lib/utils.ts'
import InsuranceModeBlock from './InsuranceModeBlock.tsx'
import ChangeOrdersBlock from './ChangeOrdersBlock.tsx'
// The unit price a line prints only when quantity times it is the amount
// (M-17), the rule the shared line table uses.
import { unitPriceText } from './LineItemsTable.tsx'
import { Button, Chip, Icon, OnyxStage, Row, formatMoney } from '../fh'
import Monogram from '../fh/Monogram.tsx'
import DocumentLogo, { useDocumentLogo } from './DocumentLogo.tsx'
import { cx } from '../fh/cx.ts'
import { useFitWidth } from '../../lib/useFitWidth.ts'
import { approvalNote, buildPortalView, depositNote, type PortalView, type PublicDocPayload, type PublicDocPayment } from '../../lib/portalView.ts'
import type { ApprovalJump } from '../public/useApprovalJump.ts'
import ProjectRecord from '../public/ProjectRecord.tsx'
import { KEEP_COPY_LABEL, printCopy } from '../public/KeepCopy.tsx'
import './fieldhorse-proposal.css'

export type ProposalLineItem = {
  description: string
  notes?: string
  qty: number
  unit?: string
  rate: number
  amount: number
}

export type ProposalView = {
  company: any
  recipient: any
  number: string
  issuedAt?: Date | string | null
  expiresAt?: Date | string | null
  projectTitle?: string
  scopeText?: string
  lineItems: ProposalLineItem[]
  upgrades?: { title: string; items: ProposalLineItem[]; amount: number }[]
  subtotal: number
  discount?: number
  tax?: number
  taxRate?: number
  total: number
  paymentTerms?: string
  warrantyText?: string
  exclusions?: string[]
  status?: string
  approval?: any
  photos?: any[]
  insurance?: any
  changeOrders?: any[]
  /**
   * The job's payments, for the in app preview, so the Fieldhorse theme
   * says what the customer page says once a deposit is in. The live link
   * reads them from its payload instead.
   */
  payments?: PublicDocPayment[]
  /** Only the live customer link passes this; see FieldhorseProposal. */
  portal?: ProposalPortal
  /**
   * The live customer link's approval card (or what replaced it once the
   * quote was decided), drawn by the letter themes right after their
   * totals, before the terms (first-impression-3).
   */
  afterTotals?: ReactNode
}

/**
 * What the public page hands the Fieldhorse theme besides the shared view:
 * the /api/public-link payload (the portal view model reads it), the
 * approve bar to draw in the bottom capsule while the quote is open, the
 * Review and approve link under the total that jumps to it, and what "Ask
 * about this" does, given the item and the button tapped (focus goes back
 * to it when the customer leaves the question). The in app preview passes
 * none of it.
 */
export type ProposalPortal = {
  payload: PublicDocPayload
  approveBar?: ReactNode
  jump?: ApprovalJump
  onAsk?: (itemTitle: string, opener?: HTMLElement) => void
  /** The customer has just approved on this page: the Approved capsule takes focus when it shows (a11y-x3). */
  focusResult?: boolean
}

const PAGE_W = 816
const PAGE_MIN_H = 1056
const PAD = 56

/* ─── Page wrapper ─── */
function Page({ background = '#F2EDE4', color = '#141414', children }: any) {
  return (
    <article className="fh-doc-layout fh-doc-letter-page"
      style={{
        width: '100%',
        maxWidth: `${PAGE_W}px`,
        minHeight: `${PAGE_MIN_H}px`,
        margin: '0 auto',
        background,
        color,
        fontFamily: DOC_FONTS.body,
        boxShadow: '0 1px 0 rgba(20, 20, 20,0.04), 0 24px 48px -24px rgba(20, 20, 20,0.25)',
        borderRadius: 10,
        overflow: 'hidden',
        position: 'relative'
      }}
    >
      <div className="fh-doc-content" style={{ padding: 'var(--fh-doc-padding, 56px)', paddingBottom: 'calc(var(--fh-doc-padding, 56px) + 20px)' }}>{children}</div>
    </article>
  )
}

/* ─── Logo ─── */
// The logo, or a monogram tile without one. `repeat` marks it as one the
// customer page's summary card already shows (fh-doc-repeat).
function LogoMark({ company, maxHeight = 64, align = 'left', repeat = false }: any) {
  const markClass = repeat ? 'fh-doc-mark fh-doc-repeat' : 'fh-doc-mark'
  const monogram = (company?.name || 'MC')
    .split(/\s+/).filter(Boolean).map((w: any) => w[0]).join('')
    .toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2) || 'MC'
  if (company?.logo_url) {
    return (
      <DocumentLogo className={markClass} loading="lazy" src={company.logo_url}
        alt={`${company?.name || 'Company'} logo`}
        style={{ maxHeight, maxWidth: 'min(220px, 100%)', objectFit: 'contain', display: 'block', margin: align === 'right' ? '0 0 0 auto' : 0 }}
      />
    )
  }
  return (
    <div className={markClass} style={{
      width: maxHeight, height: maxHeight, borderRadius: 10,
      background: '#141414', color: '#F2EDE4', display: 'grid', placeItems: 'center',
      fontFamily: DOC_FONTS.display, fontSize: maxHeight * 0.36, fontWeight: 600,
      letterSpacing: 0, marginLeft: align === 'right' ? 'auto' : 0
    }}>
      {monogram}
    </div>
  )
}

function ItemDescription({ item }: { item: ProposalLineItem }) {
  return <><span style={{ whiteSpace: 'pre-wrap' }}>{item.description}</span>{item.notes && <div className="fh-doc-item-notes">{item.notes}</div>}</>
}

// Dates print in the company's zone when the document knows it, the way
// the classic estimate and the invoice print them (formats-2).
function fmtDate(d: any, timeZone?: string | null) {
  return zonedDocumentDate(d, { month: '2-digit', day: '2-digit', year: 'numeric' }, timeZone)
}
function fmtLongDate(d: any, timeZone?: string | null) {
  return zonedDocumentDate(d, { month: 'long', day: '2-digit', year: 'numeric' }, timeZone)
}

/* ─── Shared supporting sections (scope prose, terms, exclusions,
   photos, insurance, change orders, signature). Accent-tinted so it
   reads as part of each theme. ─── */
function SupportingSections({ view, accent, muted = '#5C5C5C', mid = '#141414', rule = DOC_COLORS.rule }: any) {
  const { scopeText, paymentTerms, warrantyText, exclusions = [], photos = [], insurance, changeOrders = [], company, recipient, approval, upgrades = [], status } = view
  const Label = ({ children }: any) => (
    <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0, textTransform: 'uppercase', color: accent, marginBottom: 6 }}>
      {children}
    </div>
  )
  const showInsurance = insurance && (insurance.mode === 'insurance' || insurance.claimNumber || insurance.carrier)
  const visibleCOs = (changeOrders || []).filter((co: any) => co?.status && co.status !== 'void')
  // Stamp a signature ONLY when a real approval record exists, a typed
  // name, a signature image, or a recorded approval timestamp. Status
  // alone must never fabricate a cursive "signature" (the public link
  // marks a proposal 'approved' without returning the approval payload).
  // Mirrors ProposalTemplate's ApprovalLines.
  const approvedAt = approval?.clientApprovedAt || approval?.approvedAt || null
  const stamped = !!(approval?.mode === 'approved'
    && (approval?.clientName || approval?.clientSignatureDataUrl || approvedAt))
  const isApproved = stamped || String(status || '').toLowerCase() === 'approved'
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24, marginTop: 30 }}>
      {scopeText && scopeText.trim() && (
        <section>
          <Label>Scope of work</Label>
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: mid, whiteSpace: 'pre-wrap' }}>{scopeText.trim()}</p>
        </section>
      )}

      {photos.length > 0 && (
        <section>
          <Label>Project photos</Label>
          <div className="fh-doc-columns" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 8 }}>
            {photos.slice(0, 6).map((p: any, i: number) => p?.url && (
              <div key={i} style={{ width: '100%', aspectRatio: '4 / 3', background: '#F2EDE4', borderRadius: 10, overflow: 'hidden' }}>
                <img src={p.url} alt={p.caption || 'Project photo'} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
              </div>
            ))}
          </div>
        </section>
      )}

      {upgrades.length > 0 && (
        <section>
          <Label>Optional upgrades</Label>
          <table className="fh-doc-items" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
            <tbody>
              {upgrades.flatMap((g: any) => g.items).map((it: any, i: number) => (
                <tr key={i} className="fh-doc-item-row" style={{ borderBottom: `1px solid ${rule}` }}>
                  <td className="fh-doc-item-description" style={{ ...tdL, color: mid }}><ItemDescription item={it} /></td>
                  <td data-label="Quantity" style={{ ...tdR, color: mid }}>{qtyLabel(it)}</td>
                  <td data-label="Unit price" style={{ ...tdR, color: mid }}>{unitPriceText(it)}</td>
                  <td data-label="Amount" style={{ ...tdR, color: mid, fontWeight: 600 }}>{money(it.amount, { cents: true })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {showInsurance && <InsuranceModeBlock insurance={insurance} company={company} />}
      {visibleCOs.length > 0 && (
        <section>
          <Label>Contract amendments</Label>
          <ChangeOrdersBlock changeOrders={changeOrders} company={company} />
        </section>
      )}

      <section>
        <Label>Payment terms</Label>
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, color: mid }}>
          {paymentTerms || '50% deposit due upon approval · 40% due at material delivery or midpoint · 10% due upon substantial completion.'}
        </p>
      </section>

      {warrantyText && warrantyText.trim() && (
        <section>
          <Label>Warranty</Label>
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, color: mid }}>{warrantyText.trim()}</p>
        </section>
      )}

      {exclusions.length > 0 && (
        <section>
          <Label>Exclusions</Label>
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, color: mid }}>{exclusions.join(' · ')}</p>
        </section>
      )}

      <section style={{ marginTop: 8 }}>
        <Label>Approval</Label>
        <p style={{ margin: '0 0 22px', fontSize: 12, lineHeight: 1.5, color: mid, maxWidth: '62ch' }}>
          By signing below, the customer authorizes the company to perform the work outlined in this quote and agrees to the terms and conditions contained herein.
        </p>
        {/* Approved, but nothing says who approved: no blank paper lines
            above "Approved electronically" (see ProposalTemplate). */}
        {(stamped || !isApproved) && (
          <div className="fh-doc-columns" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
            <SignatureLine label="Customer signature" name={stamped ? (approval?.clientName || recipient?.name) : null} dataUrl={stamped ? approval?.clientSignatureDataUrl : null} date={stamped ? approvedAt : ''} timeZone={company?.timezone} muted={muted} stamped={stamped} />
            <SignatureLine label="Contractor signature" name={stamped ? company?.name : null} dataUrl={stamped ? approval?.contractorSignatureDataUrl : null} date={stamped ? approval?.contractorApprovedAt : ''} timeZone={company?.timezone} muted={muted} stamped={stamped} />
          </div>
        )}
        {stamped ? (
          <p style={{ margin: '14px 0 0', fontSize: 12, color: muted, lineHeight: 1.5 }}>
            Approved electronically via secure link. Name, date, and network address are recorded with this approval.
          </p>
        ) : isApproved ? (
          <p style={{ margin: '14px 0 0', fontSize: 12, color: accent, fontWeight: 600, lineHeight: 1.5 }}>
            {approvedAt ? `Approved electronically on ${fmtDate(approvedAt, company?.timezone)}.` : 'Approved electronically.'} A signed record is on file with the contractor.
          </p>
        ) : null}
      </section>
    </div>
  )
}

function SignatureLine({ label, name, dataUrl, date, timeZone, muted, stamped }: any) {
  return (
    <div>
      <div style={{ height: 52, display: 'flex', alignItems: 'flex-end', borderBottom: '1px solid #141414', paddingBottom: 4 }}>
        {dataUrl
          ? <img loading="lazy"src={dataUrl} alt="Signature" style={{ maxHeight: 46, maxWidth: '100%' }} />
          : name ? <span style={{ fontFamily: "'Caveat', 'Snell Roundhand', cursive", fontSize: 20, color: muted }}>{name}</span> : null}
      </div>
      <div style={{ marginTop: 6, display: 'flex', justifyContent: 'space-between', fontSize: 12, color: muted, letterSpacing: 0 }}>
        <span style={{ fontWeight: 700, letterSpacing: 0, textTransform: 'uppercase' }}>{label}</span>
        {(date || !stamped) && <span>Date{date ? `: ${fmtDate(date, timeZone)}` : ''}</span>}
      </div>
    </div>
  )
}

function TotalsRows({ view, accentText = '#141414', boxed }: any) {
  const showTax = Number(view.taxRate || 0) > 0
  const showDiscount = Number(view.discount || 0) > 0
  // Approved change orders fold into view.total (subtotal − discount +
  // tax + coAdjustment); without an explicit line the visible arithmetic
  // wouldn't reconcile to the printed Total. Computed the same way
  // ProposalTemplate does.
  const coAdjustment = (view.changeOrders || [])
    .filter((co: any) => co?.status === 'approved')
    .reduce((s: number, co: any) => s + Number(co.amount || 0), 0)
  return (
    <>
      <Totline label="Subtotal" value={money(view.subtotal, { cents: true })} />
      {showDiscount && <Totline label="Discount" value={`−${money(view.discount, { cents: true })}`} />}
      {showTax && <Totline label={`Tax (${(Number(view.taxRate) * 100).toFixed(0)}%)`} value={money(view.tax, { cents: true })} />}
      {coAdjustment !== 0 && (
        <Totline
          label="Approved change orders"
          value={`${coAdjustment >= 0 ? '+' : '−'}${money(Math.abs(coAdjustment), { cents: true })}`}
        />
      )}
      <div style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        marginTop: 8, paddingTop: 12, borderTop: '1px solid rgba(20, 20, 20,0.12)',
        ...(boxed ? { background: boxed, padding: '12px 12px', borderTop: 'none', borderRadius: 10 } : {})
      }}>
        <span style={{ fontSize: 14, fontWeight: 700, color: accentText }}>Total</span>
        <span style={{ fontSize: 16, fontWeight: 700, color: accentText, fontVariantNumeric: 'tabular-nums' }}>{money(view.total, { cents: true })}</span>
      </div>
    </>
  )
}
function Totline({ label, value }: any) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontSize: 14 }}>
      <span style={{ color: '#5C5C5C' }}>{label}</span>
      <span style={{ fontVariantNumeric: 'tabular-nums', color: '#141414' }}>{value}</span>
    </div>
  )
}

/* ============================================================
   SLATE, gray header bar, FROM/FOR, detailed dark line item table.
   ============================================================ */
export function SlateProposal({ view }: { view: ProposalView }) {
  const { company, recipient } = view
  const pal = THEME_PALETTES.slate
  const bar = pal.accent
  return (
    <Page>
      <div className="fh-doc-repeat" style={{ marginBottom: 28 }}>
        <LogoMark company={company} maxHeight={64} />
      </div>

      <div className="fh-doc-columns fh-doc-meta-band" style={{ background: bar, color: pal.onAccent, display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, padding: '12px 24px', margin: `0 -${PAD - 0}px`, paddingLeft: PAD, paddingRight: PAD }}>
        <MetaCell label="Quote No." value={view.number} />
        <MetaCell label="Issue Date" value={fmtDate(view.issuedAt, company?.timezone) || '\u2003'} />
        <MetaCell label="Valid Until" value={fmtDate(view.expiresAt, company?.timezone) || '\u2003'} />
      </div>

      <div className="fh-doc-columns" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, padding: '24px 0 24px', borderBottom: `1px solid ${pal.rule}` }}>
        <PartyCol label="From" name={company?.name} lines={addressLines(company)} />
        <PartyCol label="For" name={recipient?.name} lines={addressLines(recipient)} />
      </div>

      {view.projectTitle && <ProjectHeading title={view.projectTitle} color="#141414" repeat />}

      <table className="fh-doc-items" style={{ width: '100%', borderCollapse: 'collapse', marginTop: 18, fontSize: 14 }}>
        <thead>
          <tr style={{ borderBottom: '2px solid #141414' }}>
            <th style={thL}>Description</th>
            <th style={thR}>Quantity</th>
            <th style={thR}>Unit price</th>
            <th style={thR}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {view.lineItems.map((it, i) => (
            <tr key={i} className="fh-doc-item-row" style={{ borderBottom: `1px solid ${pal.rule}` }}>
              <td className="fh-doc-item-description" style={tdL}><ItemDescription item={it} /></td>
              <td data-label="Quantity" style={tdR}>{qtyLabel(it)}</td>
              <td data-label="Unit price" style={tdR}>{unitPriceText(it)}</td>
              <td data-label="Amount" style={{ ...tdR, fontWeight: 600 }}>{money(it.amount, { cents: true })}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
        <div style={{ width: 300, maxWidth: '100%' }}><TotalsRows view={view} /></div>
      </div>
      <AfterTotals view={view} />

      <SupportingSections view={view} accent={bar} mid={pal.mid} muted={pal.muted} rule={pal.rule} />
    </Page>
  )
}

/* ============================================================
   MINT, large green ESTIMATE wordmark, green table + total row.
   ============================================================ */
export function MintProposal({ view }: { view: ProposalView }) {
  const { company, recipient } = view
  const pal = THEME_PALETTES.mint
  const green = pal.accent
  const greenSoft = pal.accentSoft
  return (
    <Page>
      <div className="fh-doc-letterhead" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10, gap: 16 }}>
        <div className="fh-doc-brand-copy" style={{ minWidth: 0, flex: '1 1 300px', maxWidth: '62%' }}>
          <div className="fh-doc-repeat" style={{ fontSize: 20, fontWeight: 700, color: '#141414' }}>{company?.name || '\u2003'}</div>
          {addressLines(company).map((l, i) => (
            <div key={i} style={{ fontSize: 12, color: '#5C5C5C', lineHeight: 1.5, overflowWrap: 'anywhere', wordBreak: 'break-word' }}>{l}</div>
          ))}
        </div>
        <LogoMark company={company} maxHeight={70} align="right" repeat />
      </div>

      <div style={{ textAlign: 'right', margin: '14px 0 26px' }}>
        <span style={{ fontFamily: DOC_FONTS.display, fontSize: 24, letterSpacing: 0, color: green, fontWeight: 700 }}>QUOTE</span>
      </div>

      <div className="fh-doc-columns" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, marginBottom: 26 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: green, marginBottom: 4 }}>To</div>
          <div style={{ fontSize: 16, color: '#141414', marginBottom: 4 }}>{recipient?.name || '\u2003'}</div>
          {addressLines(recipient).map((l, i) => (
            <div key={i} style={{ fontSize: 12, color: '#5C5C5C', lineHeight: 1.5, overflowWrap: 'anywhere', wordBreak: 'break-word' }}>{l}</div>
          ))}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <MintMeta label="Quote #" value={view.number} green={green} />
          <MintMeta label="Quote date" value={fmtDate(view.issuedAt, company?.timezone) || '\u2003'} green={green} />
          <MintMeta label="Valid until" value={fmtDate(view.expiresAt, company?.timezone) || '\u2003'} green={green} />
        </div>
      </div>

      {view.projectTitle && <ProjectHeading title={view.projectTitle} color={green} repeat />}

      <table className="fh-doc-items" style={{ width: '100%', borderCollapse: 'collapse', marginTop: 14, fontSize: 14 }}>
        <thead>
          <tr style={{ background: green, color: pal.onAccent }}>
            <th style={{ ...thR, color: pal.onAccent, padding: '12px 12px', width: '12%' }}>Qty</th>
            <th style={{ ...thL, color: pal.onAccent, padding: '12px 12px' }}>Description</th>
            <th style={{ ...thR, color: pal.onAccent, padding: '12px 12px', width: '20%' }}>Unit price</th>
            <th style={{ ...thR, color: pal.onAccent, padding: '12px 12px', width: '20%' }}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {view.lineItems.map((it, i) => (
            <tr key={i} className="fh-doc-item-row" style={{ borderBottom: `1px solid ${pal.rule}` }}>
              <td data-label="Quantity" style={{ ...tdR, paddingLeft: 12, paddingRight: 12 }}>{qtyLabel(it)}</td>
              <td className="fh-doc-item-description" style={tdL}><ItemDescription item={it} /></td>
              <td data-label="Unit price" style={tdR}>{unitPriceText(it)}</td>
              <td data-label="Amount" style={{ ...tdR, fontWeight: 600 }}>{money(it.amount, { cents: true })}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
        <div style={{ width: 300, maxWidth: '100%' }}><TotalsRows view={view} accentText={green} boxed={greenSoft} /></div>
      </div>
      <AfterTotals view={view} />

      <SupportingSections view={view} accent={green} mid={pal.mid} muted={pal.muted} rule={pal.rule} />
    </Page>
  )
}

/* ============================================================
   EDITORIAL, sand/serif, Job Title + ESTIMATE wordmark, Cost Breakdown.
   ============================================================ */
export function EditorialProposal({ view }: { view: ProposalView }) {
  const { company, recipient } = view
  const pal = THEME_PALETTES.editorial
  const sand = pal.paper || DOC_COLORS.paper
  const tan = pal.accent
  const ink = pal.ink
  return (
    <Page background={sand} color={ink}>
      <div className="fh-doc-letterhead" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 24 }}>
        <div>
          {view.projectTitle && (
            <div className="fh-doc-repeat" style={{ fontFamily: DOC_FONTS.serif, fontSize: 24, color: ink, marginBottom: 2 }}>{view.projectTitle}</div>
          )}
          <div style={{ fontFamily: DOC_FONTS.serif, fontSize: 24, lineHeight: 1, color: tan, letterSpacing: 0 }}>QUOTE</div>
        </div>
        <LogoMark company={company} maxHeight={72} align="right" repeat />
      </div>

      <div className="fh-doc-columns" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 24, margin: '34px 0 28px' }}>
        <EditCol label="" lines={[company?.name, ...addressLines(company)]} tan={tan} />
        <EditCol label="" lines={[recipient?.name, ...addressLines(recipient)]} tan={tan} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <EditMeta label="Date" value={fmtDate(view.issuedAt, company?.timezone) || '\u2003'} tan={tan} />
          <EditMeta label="Quote #" value={view.number} tan={tan} />
          <EditMeta label="Quote total" value={money(view.total)} tan={tan} repeat />
        </div>
      </div>

      <div style={{ fontFamily: DOC_FONTS.serif, fontSize: 20, color: tan, marginBottom: 8, letterSpacing: 0 }}>COST BREAKDOWN</div>
      <table className="fh-doc-items" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
        <thead>
          <tr style={{ borderBottom: `1px solid ${tan}` }}>
            <th style={{ ...thL, color: ink }}>Service</th>
            <th style={{ ...thR, color: ink, width: '14%' }}>Qty</th>
            <th style={{ ...thR, color: ink, width: '20%' }}>Price</th>
            <th style={{ ...thR, color: ink, width: '20%' }}>Total</th>
          </tr>
        </thead>
        <tbody>
          {view.lineItems.map((it, i) => (
            <tr key={i} className="fh-doc-item-row" style={{ borderBottom: `1px solid ${pal.rule}` }}>
              <td className="fh-doc-item-description" style={{ ...tdL, color: ink }}><ItemDescription item={it} /></td>
              <td data-label="Quantity" style={{ ...tdR, color: ink }}>{qtyLabel(it)}</td>
              <td data-label="Unit price" style={{ ...tdR, color: ink }}>{unitPriceText(it)}</td>
              <td data-label="Amount" style={{ ...tdR, color: ink, fontWeight: 600 }}>{money(it.amount, { cents: true })}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'baseline', gap: 24, marginTop: 18 }}>
        <span style={{ fontFamily: DOC_FONTS.serif, fontSize: 20, color: tan, letterSpacing: 0 }}>TOTAL</span>
        <span style={{ fontFamily: DOC_FONTS.serif, fontSize: 20, color: ink, fontVariantNumeric: 'tabular-nums' }}>{money(view.total, { cents: true })}</span>
      </div>
      <AfterTotals view={view} />

      <SupportingSections view={view} accent={tan} mid={pal.mid} muted={pal.muted} rule={pal.rule} />
    </Page>
  )
}

// The customer link's approval card, right after the totals and before the
// terms, so Approve is not three or four screens down (first-impression-3).
// The in app preview and the PDF pass none.
function AfterTotals({ view }: { view: ProposalView }) {
  if (!view.afterTotals) return null
  return <div className="fh-doc-after-totals" style={{ marginTop: 24 }}>{view.afterTotals}</div>
}

/* ─── small shared bits ─── */
function MetaCell({ label, value }: any) {
  return (
    <div>
      <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0, textTransform: 'uppercase', opacity: 0.85 }}>{label}</div>
      <div style={{ fontSize: 14, fontWeight: 600, marginTop: 2 }}>{value}</div>
    </div>
  )
}
function MintMeta({ label, value, green }: any) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
      <span style={{ fontSize: 12, fontWeight: 700, color: green }}>{label}</span>
      <span style={{ fontSize: 12, color: '#141414', fontVariantNumeric: 'tabular-nums' }}>{value}</span>
    </div>
  )
}
function EditMeta({ label, value, tan, repeat = false }: any) {
  return (
    // Neither the label nor the value breaks; when the narrow column cannot
    // hold both, the value moves under its label, at the right.
    <div className={repeat ? 'fh-doc-repeat' : undefined} style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12 }}>
      <span style={{ fontSize: 12, color: tan, whiteSpace: 'nowrap' }}>{label}</span>
      <span style={{ fontSize: 12, color: '#141414', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', marginLeft: 'auto' }}>{value}</span>
    </div>
  )
}
function EditCol({ lines, tan }: any) {
  const arr = (lines || []).filter(Boolean)
  return (
    <div style={{ minWidth: 0, paddingRight: 12 }}>
      {arr.map((l: string, i: number) => (
        <div key={i} style={{ fontSize: 12, lineHeight: 1.5, color: i === 0 ? '#141414' : '#5C5C5C', fontWeight: i === 0 ? 700 : 400, overflowWrap: 'anywhere', wordBreak: 'break-word' }}>{l}</div>
      ))}
    </div>
  )
}
function PartyCol({ label, name, lines }: any) {
  return (
    <div>
      <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0, textTransform: 'uppercase', color: '#141414', marginBottom: 6 }}>{label}</div>
      <div style={{ fontSize: 14, color: '#141414', lineHeight: 1.55, minWidth: 0, overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
        <div style={{ fontWeight: 700, color: '#141414' }}>{name || '\u2003'}</div>
        {lines.map((l: string, i: number) => <div key={i}>{l}</div>)}
      </div>
    </div>
  )
}
function ProjectHeading({ title, color, repeat = false }: any) {
  return (
    <div className={repeat ? 'fh-doc-repeat' : undefined} style={{ marginTop: 24 }}>
      <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0, textTransform: 'uppercase', color: '#5C5C5C', marginBottom: 4 }}>Project</div>
      <div style={{ fontSize: 20, fontWeight: 600, color }}>{title}</div>
    </div>
  )
}
function addressLines(party: any): string[] {
  if (!party) return []
  const out: string[] = []
  if (party.address) out.push(party.address)
  const contact = [formatPhone(party.phone), party.email].filter(Boolean).join(' · ')
  if (contact) out.push(contact)
  if (party.website) out.push(party.website)
  // The contractor's license and insured line from Settings; a customer
  // has neither, so their lines end here.
  const trust = trustLine(party)
  if (trust) out.push(trust)
  return out
}
function qtyLabel(it: ProposalLineItem) {
  const q = Number(it.qty || 0)
  if (!q) return ''
  return `${q}${it.unit ? ` ${it.unit}` : ''}`
}

const thL: any = { textAlign: 'left', padding: '12px 8px 12px 0', fontSize: 12, fontWeight: 700, letterSpacing: 0 }
const thR: any = { textAlign: 'right', padding: '12px 0 12px 8px', fontSize: 12, fontWeight: 700, letterSpacing: 0 }
const tdL: any = { textAlign: 'left', padding: '12px 8px 12px 0', verticalAlign: 'top', color: '#141414', lineHeight: 1.45 }
const tdR: any = { textAlign: 'right', padding: '12px 0 12px 8px', verticalAlign: 'top', color: '#141414', fontVariantNumeric: 'tabular-nums' }

export { fmtLongDate }


/* ============================================================
   FIELDHORSE, the customer portal (spec 9.9, render g-portal).
   Cover photo fading into onyx, or onyx alone. Monogram, company
   name, trust line and a call button. The headline, a total tray,
   what is included, optional additions as read only rows, three
   numbered steps and a bottom onyx capsule: the approve bar while
   the quote is open, "Approved" and a Pay deposit button after (or
   "Deposit received" once the payments reach it), and an expired or
   closed note with the call link once the valid until date has passed
   or the contractor closed the quote (the steps go with it, since
   approving is no longer one). Once a job approved here is closed
   out, the page promises nothing more: no steps, no deposit sentence
   and the approval alone in the capsule. The total,
   the deposit sentence and the steps come from quoteMoney through
   the portal view (D31), as the Quote tab capsule's do.
   ============================================================ */

// The in app preview (Quote tab) has no payload; rebuild the little the
// view model reads from the shared view, so one code path draws both. The
// payments are the job's, which the preview loads (DocumentPreviewPane),
// so what is paid reads the same in the preview and on the link.
function payloadFromView(view: ProposalView): PublicDocPayload {
  const lines = (view.lineItems || []).map((it, i) => ({ ...it, sort_order: i }))
  const extras = (view.upgrades || []).flatMap((group) =>
    (group.items || []).map((it) => ({ ...it, section: group.title, is_optional: true, sort_order: lines.length }))
  )
  // The letter themes stamp a quote waiting on a revised proposal as sent;
  // this page reads it as the customer page does (D44), so it keeps the
  // quote's own changes requested status.
  const own = String((view.recipient as { proposal_status?: unknown } | undefined)?.proposal_status ?? '').toLowerCase()
  return {
    kind: 'proposal',
    contact: { ...(view.recipient || {}), proposal_status: own === 'changes_requested' ? own : view.status ?? null },
    company: view.company || {},
    items: [...lines, ...extras],
    photos: view.photos || [],
    changeOrders: view.changeOrders || [],
    payments: view.payments || []
  }
}

const INSURANCE_FIELDS: Array<[string, string, boolean]> = [
  ['claim_number', 'Claim number', false],
  ['carrier', 'Carrier', false],
  ['adjuster', 'Adjuster', false],
  ['deductible', 'Deductible', true],
  ['rcv', 'RCV', true],
  ['acv', 'ACV', true],
  ['depreciation', 'Depreciation', true],
  ['supplement_amount', 'Supplement', true],
  ['mortgage_company', 'Mortgage company', false]
]

function DetailPhoto({ url, caption }: { url: string; caption?: string | null }) {
  const [failed, setFailed] = useState(false)
  if (failed) return null
  return (
    <div className="fhp-photos__item">
      <img src={url} alt={caption || 'Project photo'} loading="lazy" onError={() => setFailed(true)} />
    </div>
  )
}

// Everything the letter paper themes print that the portal's main column
// leaves out, so a customer can still read the terms they are agreeing to.
// Closed on screen until the customer opens it, but always on the page, so
// a printed or saved copy carries the terms whether it was open or not
// (`printOnly`: hidden on screen, shown on paper; first-impression-15).
function FullDetails({ id, view, coverUrl, printOnly = false }: { id: string; view: ProposalView; coverUrl: string | null; printOnly?: boolean }) {
  const scope = (view.scopeText || '').trim()
  const warranty = (view.warrantyText || '').trim()
  const exclusions = view.exclusions || []
  const orders = (view.changeOrders || []).filter((co: any) => co?.status && co.status !== 'void')
  const insurance = view.insurance || null
  const facts = insurance
    ? INSURANCE_FIELDS
        .filter(([key]) => insurance[key] != null && insurance[key] !== '')
        .map(([key, label, isMoney]) => ({ label, value: isMoney ? money(insurance[key], { cents: true }) : String(insurance[key]) }))
    : []
  // The other photos, the cover (the newest one) left out.
  const morePhotos = (view.photos || []).filter((p: any) => p?.url && p.url !== coverUrl).slice(0, 6)
  return (
    <div className={cx('fhp-details', printOnly && 'fhp-details--print')} id={id}>
      {scope && (
        <section>
          <h3 className="fhp-details__title">Scope of work</h3>
          <p style={{ whiteSpace: 'pre-wrap' }}>{scope}</p>
        </section>
      )}
      <section>
        <h3 className="fhp-details__title">Payment terms</h3>
        <p>{view.paymentTerms}</p>
      </section>
      {warranty && (
        <section>
          <h3 className="fhp-details__title">Warranty</h3>
          <p>{warranty}</p>
        </section>
      )}
      {exclusions.length > 0 && (
        <section>
          <h3 className="fhp-details__title">Not included</h3>
          <ul>
            {exclusions.map((x, i) => <li key={i}>{x}</li>)}
          </ul>
        </section>
      )}
      {orders.length > 0 && (
        <section>
          <h3 className="fhp-details__title">Change orders</h3>
          <ul className="fhp-details__rows">
            {orders.map((co: any, i: number) => (
              <li key={co.id || i}>
                <span>
                  {co.sequence_number != null ? `Change order ${co.sequence_number}` : 'Change order'}{co.title ? `, ${co.title}` : ''}{' '}
                  <Chip label={String(co.status).toLowerCase() === 'approved' ? 'Approved' : 'Waiting on approval'} tone={String(co.status).toLowerCase() === 'approved' ? 'success' : 'neutral'} />
                </span>
                <span>{formatMoney(Number(co.amount) || 0)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {facts.length > 0 && (
        <section>
          <h3 className="fhp-details__title">Insurance claim</h3>
          <dl className="fhp-facts">
            {facts.map((f) => (
              <div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>
            ))}
          </dl>
        </section>
      )}
      {morePhotos.length > 0 && (
        <section>
          <h3 className="fhp-details__title">Project photos</h3>
          <div className="fhp-photos">
            {morePhotos.map((p: any, i: number) => <DetailPhoto key={`${p.url}-${i}`} url={p.url} caption={p.caption} />)}
          </div>
        </section>
      )}
    </div>
  )
}

// After approval: the word Approved, who and when only if the payload has
// it (D12), and the company payment link when one is set (D7). It reads
// "Pay deposit" with the amount when the quote has a deposit (D31), "Pay
// remaining deposit" with what is left after a partial payment, and "Make
// a payment" when the terms say there is none or name none, so the page
// never asks for a deposit the terms do not state. Once the payments reach
// the deposit the button goes and "Deposit received" takes its place. Once
// the job is finished the capsule promises nothing: the approval alone,
// and "Make a payment" in place of a deposit button while the deposit is
// not in. portalView.ts writes the words (approvalNote).
// When the customer has just approved here, its heading takes focus, since
// the approve form they were in is gone (a11y-x3).
function ApprovedCapsule({ pv, focus = false }: { pv: PortalView; focus?: boolean }) {
  const headingRef = useRef<HTMLHeadingElement | null>(null)
  // Once, when the capsule first shows.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (focus) headingRef.current?.focus() }, [])
  const note = approvalNote(pv)
  if (!note) return null
  return (
    <div className="fhp-dock">
      <section className="fhp-capsule fh-onyx-scope fh-grain" aria-label="Approval">
        <div className="fhp-capsule__chips">
          <Chip label="Approved" tone="success" dot />
          {note.depositReceived && <Chip label="Deposit received" tone="success" dot />}
        </div>
        <h2 className="fhp-capsule__title" ref={headingRef} tabIndex={-1}>{note.title}</h2>
        <p className="fhp-capsule__text">{note.text}</p>
        {pv.payUrl && note.payLabel && (
          <div className="fhp-actions">
            <Button variant="primary" size="lg" block href={pv.payUrl} target="_blank" rel="noopener noreferrer">
              {note.payLabel}
            </Button>
          </div>
        )}
      </section>
    </div>
  )
}

// Past the valid until date, or closed by the contractor (marked lost, or
// the job closed) before the customer approved: no approving, no asking,
// just the way to get an updated quote. The server refuses an approval and
// a question for both (public-link-approve, public-link-request-changes),
// so the page says so before anyone types.
function NotOpenCapsule({ pv, callDigits }: { pv: PortalView; callDigits: string }) {
  const closed = pv.closed
  return (
    <div className="fhp-dock">
      <section className="fhp-capsule fh-onyx-scope fh-grain" aria-label={closed ? 'Quote closed' : 'Quote expired'}>
        <Chip label={closed ? 'Closed' : 'Expired'} tone="neutral" dot />
        <h2 className="fhp-capsule__title">{closed ? 'This quote is no longer open.' : 'This quote has expired.'}</h2>
        <p className="fhp-capsule__text">Ask {pv.companyName} for an updated one.</p>
        {callDigits && (
          <div className="fhp-actions">
            <Button variant="primary" size="lg" block icon={Phone} href={`tel:${callDigits}`}>
              Call {pv.companyName}
            </Button>
          </div>
        )}
      </section>
    </div>
  )
}

function ChangesRequestedCapsule({ pv, note, requestedAt, timeZone }: { pv: PortalView; note?: string | null; requestedAt?: string | null; timeZone?: string | null }) {
  const received = longDate(requestedAt, timeZone)
  return (
    <div className="fhp-dock">
      <section className="fhp-capsule fh-onyx-scope fh-grain" aria-label="Changes requested">
        <Chip label="Changes requested" tone="info" dot />
        <h2 className="fhp-capsule__title">Waiting on a revised quote.</h2>
        <p className="fhp-capsule__text">
          {pv.companyName} has your feedback and will send a revised quote before approval.
          {received ? ` Request received ${received}.` : ''}
        </p>
        {note ? <p className="fhp-capsule__quote">{note}</p> : null}
      </section>
    </div>
  )
}

export function FieldhorseProposal({ view }: { view: ProposalView }) {
  const portal = view.portal
  const payload = portal?.payload ?? payloadFromView(view)
  const pv = buildPortalView(payload, new Date())
  const logoSrc = useDocumentLogo(pv.logoUrl)
  const status = String(payload.contact?.proposal_status || '').toLowerCase()
  const [failedCover, setFailedCover] = useState<string | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const detailsId = useId()
  const includedId = useId()
  const optionalId = useId()
  const stepsId = useId()
  const totalText = formatMoney(pv.total)
  const totalRef = useFitWidth<HTMLParagraphElement>(totalText)

  // A cover that fails to load leaves onyx alone, never a broken image.
  const cover = pv.coverUrl && pv.coverUrl !== failedCover ? pv.coverUrl : null
  const callDigits = String(payload.company?.phone || '').replace(/[^\d+]/g, '')
  const sentence = depositNote(pv)
  // "Ask about this" only while the server still takes a question, so it
  // is never a dead button (see PortalView.canAsk).
  const onAsk = pv.canAsk ? portal?.onAsk : undefined
  // A closed quote has no date it is good until any more.
  const meta = [
    pv.quoteNumber ? `Quote ${pv.quoteNumber}` : null,
    pv.issuedOn ? `Issued ${pv.issuedOn}` : null,
    pv.validUntil && !pv.closed ? `${pv.expired ? 'Expired' : 'Valid until'} ${pv.validUntil}` : null
  ].filter((fact): fact is string => Boolean(fact))

  // Approved first, then a closed job (the approve endpoint checks it right
  // after an approval, and no revised proposal is coming), then changes
  // requested, then expiry.
  let capsule: ReactNode = null
  if (pv.approved) capsule = <ApprovedCapsule pv={pv} focus={Boolean(portal?.focusResult)} />
  else if (pv.closed) capsule = <NotOpenCapsule pv={pv} callDigits={callDigits} />
  else if (status === 'changes_requested') {
    capsule = (
      <ChangesRequestedCapsule
        pv={pv}
        note={payload.contact?.quote_change_request_note}
        requestedAt={payload.contact?.quote_change_requested_at}
        timeZone={payload.company?.timezone}
      />
    )
  } else if (pv.expired) capsule = <NotOpenCapsule pv={pv} callDigits={callDigits} />
  else if (portal?.approveBar) capsule = portal.approveBar
  // The way to say yes, on the first screen: a jump to the approve bar,
  // only while that bar is what the capsule holds.
  const jump = portal?.jump && capsule === portal.approveBar && portal.jump.state !== 'none' ? portal.jump : null

  return (
    <article className="fhp" aria-label={`Quote from ${pv.companyName}`}>
      <OnyxStage as="header" glow className={cx('fhp-head', cover && 'fhp-head--photo')}>
        {cover && (
          <div className="fhp-cover">
            <img src={cover} alt="" onError={() => setFailedCover(cover)} />
          </div>
        )}
        <div className="fhp-col fhp-head__inner">
          <div className="fhp-brand">
            <Monogram name={pv.companyName} logoUrl={logoSrc} size={40} />
            <div className="fhp-brand__text">
              <p className="fhp-brand__name">{pv.companyName}</p>
              {pv.trustLine && <p className="fhp-brand__trust">{pv.trustLine}</p>}
            </div>
            {callDigits && (
              <a
                className="fhc-iconbtn fhc-iconbtn--onyx fhc-iconbtn--round fhc-iconbtn--44 fhp-call"
                href={`tel:${callDigits}`}
                aria-label={`Call ${pv.companyName}`}
              >
                <Icon icon={Phone} size={22} />
              </a>
            )}
            {/* On the customer's page only: a copy to keep (first-impression-15). */}
            {portal && (
              <button
                type="button"
                className="fhc-iconbtn fhc-iconbtn--onyx fhc-iconbtn--round fhc-iconbtn--44 fhp-call fhp-keep"
                aria-label={KEEP_COPY_LABEL}
                title={KEEP_COPY_LABEL}
                onClick={printCopy}
              >
                <Icon icon={Printer} size={22} />
              </button>
            )}
          </div>
          <h1 className="fhp-headline">{pv.headline}</h1>
          {pv.addressLine && <p className="fhp-address">{pv.addressLine}</p>}
          {meta.length > 0 && (
            <p className="fhp-meta">
              {meta.map((fact, i) => (
                <span key={fact}>{i > 0 ? ' ' : ''}<span>{fact}</span></span>
              ))}
            </p>
          )}
        </div>
      </OnyxStage>

      <div className="fhp-col fhp-body">
        <section className="fhp-total" aria-label="Total">
          <p className="fhp-total__label">Total</p>
          <p className="fhp-total__amount" ref={totalRef}>{totalText}</p>
          {sentence && <p className="fhp-total__note">{sentence}</p>}
          {jump && (
            <Button
              variant="primary"
              size="md"
              block
              className="fhp-jump"
              href={`#${jump.targetId}`}
              data-state={jump.state}
              onClick={jump.onJump}
            >
              Review and approve
            </Button>
          )}
        </section>

        {portal && pv.approved && <ProjectRecord payload={payload} />}

        {pv.included.length > 0 && (
          <section className="fhp-section" aria-labelledby={includedId}>
            <div className="fhp-section__head">
              <h2 className="fhp-section__title" id={includedId}>What's included</h2>
              <Button
                variant="quiet"
                size="mini"
                className="fhp-details-toggle"
                aria-expanded={detailsOpen}
                aria-controls={detailsId}
                onClick={() => setDetailsOpen((open) => !open)}
              >
                {detailsOpen ? 'Hide details' : 'Full details'}
              </Button>
            </div>
            <ul className="fhp-lines">
              {pv.included.map((line, i) => (
                <Row key={i} as="li" title={line.title} subline={line.detail} money={line.amount} />
              ))}
            </ul>
            <FullDetails id={detailsId} view={view} coverUrl={pv.coverUrl} printOnly={!detailsOpen} />
          </section>
        )}
        {pv.included.length === 0 && (
          <section className="fhp-section">
            <div className="fhp-section__head">
              <h2 className="fhp-section__title">Full details</h2>
              <Button
                variant="quiet"
                size="mini"
                className="fhp-details-toggle"
                aria-expanded={detailsOpen}
                aria-controls={detailsId}
                onClick={() => setDetailsOpen((open) => !open)}
              >
                {detailsOpen ? 'Hide details' : 'Full details'}
              </Button>
            </div>
            <FullDetails id={detailsId} view={view} coverUrl={pv.coverUrl} printOnly={!detailsOpen} />
          </section>
        )}

        {pv.optional.length > 0 && (
          <section className="fhp-section" aria-labelledby={optionalId}>
            <div className="fhp-section__head">
              <h2 className="fhp-section__title" id={optionalId}>Optional additions</h2>
            </div>
            <p className="fhp-note">Priced separately and not in your total.</p>
            <ul className="fhp-lines">
              {pv.optional.map((line, i) => (
                <Row
                  key={i}
                  as="li"
                  title={line.title}
                  subline={line.detail}
                  money={`+${formatMoney(line.amount)}`}
                  next={onAsk ? (
                    <Button
                      variant="quiet"
                      size="mini"
                      className="fhp-ask"
                      aria-label={`Ask about this, ${line.title}`}
                      onClick={(e) => onAsk(line.title, e.currentTarget)}
                    >
                      Ask about this
                    </Button>
                  ) : undefined}
                />
              ))}
            </ul>
          </section>
        )}

        {pv.steps.length > 0 && (
          <section className="fhp-section" aria-labelledby={stepsId}>
            <div className="fhp-section__head">
              <h2 className="fhp-section__title" id={stepsId}>What happens next</h2>
            </div>
            <ol className="fhp-steps" role="list" aria-labelledby={stepsId}>
              {pv.steps.map((step, i) => <li key={i}>{step}</li>)}
            </ol>
          </section>
        )}
      </div>

      {capsule}

      <footer className="fhp-foot">
        <p>Powered by Fieldhorse</p>
      </footer>
    </article>
  )
}
