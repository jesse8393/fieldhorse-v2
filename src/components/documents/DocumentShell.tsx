// src/components/documents/DocumentShell.tsx
//
// Letter-paper wrapper for every customer facing document. The design
// bar is "what a $500M company sends": the number that matters is in
// the first viewport, the letterhead reads as an established business,
// and everything else is hairlines, small-caps labels, and whitespace.
//
// Layout (top → bottom):
//
//   ┌────────────────────────────────────────────────────────────┐
//   │  [logo] Company Name                    ESTIMATE            │
//   │  license · insured line                 Nº PCC-2026-4F2A    │
//   │  phone · email · website                Issued  July 5      │
//   │                                         Valid   Aug 4       │
//   │  ────────────────────────────────────────────────────────   │
//   │  {hero, template-owned summary band (amount due, total)}   │
//   │                                                              │
//   │  PREPARED FOR             PROJECT                            │
//   │  {client + address}       {project title + site address}     │
//   │                                                              │
//   │  {children, body sections}                                  │
//   │  ────────────────────────────────────────────────────────   │
//   │  fine print · license · questions? phone · email             │
//   └────────────────────────────────────────────────────────────┘
//
// No colored header bars, no monogram billboard: the brand accent
// surfaces only in the hero figure and small marks, which is how
// premium invoices (Stripe, Ramp, high-end architecture firms) carry
// identity without shouting.

import './documents-responsive.css'
import DocumentLogo from './DocumentLogo.tsx'
import { DOC_COLORS, DOC_FONTS, DOC_SPACE, resolveBrandGold } from './tokens.ts'
import { formatPhone } from '../../lib/utils.ts'
import { safePayUrl } from '../../lib/payLink.ts'

/**
 * @param {object}    props
 * @param {object}    props.company
 * @param {string}    props.docType      , 'ESTIMATE' | 'PROPOSAL' | 'INVOICE' | 'CHANGE ORDER' | 'STATEMENT'
 * @param {string}    props.number       , full document number (never truncated)
 * @param {Array}     [props.metaRows]   , [{ label, value, strong? }] date/term rows under the number
 * @param {object}    [props.status]     , { label, tone } chip next to the doc type
 * @param {ReactNode} [props.hero]       , full-width summary band under the letterhead
 * @param {string}    [props.trustLine]  , the license and insured line under the company name (quotes)
 * @param {object}    props.recipient    , { name, address, phone, email }
 * @param {string}    [props.recipientLabel], 'PREPARED FOR' | 'BILLED TO'
 * @param {object}    [props.project]    , { title, address } second column of the parties row
 * @param {ReactNode} props.children     , body (items table, totals, etc.)
 * @param {ReactNode} [props.footer]     , fine-print paragraph at bottom
 * @param {string}    [props.label]      , the document's name for a screen reader ("Invoice OSB-JOB1-01")
 * @param {string}    [props.pageTitle]  , the page's main heading, when the document is the page (the customer's link)
 */
export default function DocumentShell({
  company = {},
  docType,
  number,
  metaRows = [],
  status = null,
  hero = null,
  trustLine = '',
  recipient = {},
  recipientLabel = 'Prepared for',
  project = null,
  children,
  footer,
  label = '',
  pageTitle = ''
}: any) {
  const brand = resolveBrandGold(company)
  const hasContact = Boolean(company?.phone || company?.email || company?.website)

  return (
    <article
      className="fh-doc-shell fh-doc-layout"
      aria-label={label || undefined}
      style={{
        width: '100%',
        maxWidth: `${DOC_SPACE.pageWidthPx}px`,
        minHeight: `${DOC_SPACE.pageMinHeightPx}px`,
        margin: '0 auto',
        background: DOC_COLORS.paper,
        color: DOC_COLORS.ink,
        fontFamily: DOC_FONTS.body,
        position: 'relative',
        boxShadow: '0 1px 0 rgba(20, 20, 20,0.04), 0 24px 48px -24px rgba(20, 20, 20,0.25)',
        borderRadius: 10,
        overflow: 'hidden'
      }}
    >
      {/* Hairline brand keyline across the very top, the one place the
          accent color frames the page. */}
      <div style={{ height: 3, background: brand }} aria-hidden="true" />
      {/* The page's one main heading when the document is the page: the
          letterhead below says the same to the eye. */}
      {pageTitle && <h1 className="fhc-vh">{pageTitle}</h1>}

      <div className="fh-doc-content"
        style={{
          padding: `${DOC_SPACE.marginPx - 8}px ${DOC_SPACE.marginPx}px ${DOC_SPACE.marginPx - 12}px`,
          display: 'flex',
          flexDirection: 'column',
          gap: 32
        }}
      >
        {/* ─── Letterhead ─────────────────────────────────── */}
        <header className="fh-doc-letterhead"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 24,
            flexWrap: 'wrap'
          }}
        >
          <div style={{ flex: '1 1 300px', minWidth: 0, maxWidth: 460 }}>
            <CompanyIdentity company={company} trustLine={trustLine} />
          </div>
          <div style={{ flexShrink: 0, marginLeft: 'auto' }}>
            <DocMeta docType={docType} number={number} metaRows={metaRows} status={status} />
          </div>
        </header>

        {/* ─── Hero summary band (template-owned) ─────────── */}
        {project?.title && <section className="fh-doc-project-lead fh-doc-repeat"><p>Project</p><h2>{project.title}</h2>{project.address && <span>{project.address}</span>}</section>}
        {hero}

        {/* ─── Parties ─────────────────────────────────────── */}
        <PartiesRow recipient={recipient} recipientLabel={recipientLabel} project={project?.title ? null : project} />

        {/* ─── Body ────────────────────────────────────────── */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          {children}
        </div>

        {/* ─── Footer fine print ───────────────────────────── */}
        <footer style={{ marginTop: 8, borderTop: `1px solid ${DOC_COLORS.rule}`, paddingTop: 16 }}>
          {footer && (
            <p style={{ margin: 0, fontSize: 12, lineHeight: 1.55, color: DOC_COLORS.inkFaint }}>
              {footer}
            </p>
          )}
          <div style={{ margin: footer ? '10px 0 0' : 0, fontSize: 12, lineHeight: 1.55, color: DOC_COLORS.inkMuted }}>
            {company?.name || ''}
            {hasContact && <>{company?.name ? '. ' : ''}Questions? <ContactLinks company={company} /></>}
          </div>
        </footer>
      </div>
    </article>
  )
}

/* ─────────────────────────────────────────────────────────
   Internal blocks
   ───────────────────────────────────────────────────────── */

// The contractor's phone, email and website, each a link a customer can tap
// (a11y-9): a 44 px tall target, on one line where they fit.
export function ContactLinks({ company }: any) {
  const tel = String(company?.phone || '').replace(/[^0-9+]/g, '')
  const email = String(company?.email || '').trim()
  const site = String(company?.website || '').trim()
  const siteUrl = /^https?:/i.test(safePayUrl(site)) ? safePayUrl(site) : ''
  const parts = [
    tel && <a key="tel" className="fh-doc-contact__link" href={`tel:${tel}`}>{formatPhone(company.phone)}</a>,
    email && <a key="email" className="fh-doc-contact__link" href={`mailto:${email}`}>{email}</a>,
    site && (siteUrl
      ? <a key="site" className="fh-doc-contact__link" href={siteUrl} target="_blank" rel="noopener noreferrer">{site}</a>
      : <span key="site">{site}</span>)
  ].filter(Boolean)
  // Spaced apart, not dotted, so a line that wraps never starts with a dot.
  return <span className="fh-doc-contact">{parts}</span>
}

function CompanyIdentity({ company, trustLine }: any) {
  const hasContact = Boolean(company?.phone || company?.email || company?.website)
  return (
    <div className="fh-doc-identity" style={{ minWidth: 0, display: 'flex', gap: 12, alignItems: 'flex-start' }}>
      {company?.logo_url && (
        <DocumentLogo
          className="fh-doc-repeat"
          loading="lazy"
          src={company.logo_url}
          alt=""
          style={{ height: 44, maxWidth: 120, objectFit: 'contain', display: 'block', flexShrink: 0 }}
          onError={(e) => { e.currentTarget.style.display = 'none' }}
        />
      )}
      <div style={{ minWidth: 0 }}>
        <div
          className="fh-doc-repeat"
          style={{
            fontFamily: DOC_FONTS.body,
            fontSize: 20,
            fontWeight: 700,
            letterSpacing: 0,
            color: DOC_COLORS.ink,
            lineHeight: 1.2
          }}
        >
          {company?.name || 'Contractor'}
        </div>
        {company?.address && (
          <div style={{ marginTop: 2, fontSize: 12, color: DOC_COLORS.inkMuted, lineHeight: 1.45 }}>
            {company.address}
          </div>
        )}
        {hasContact && (
          <div style={{ fontSize: 12, color: DOC_COLORS.inkMuted, lineHeight: 1.45 }}>
            <ContactLinks company={company} />
          </div>
        )}
        {trustLine && (
          <div style={{ marginTop: 2, fontSize: 12, color: DOC_COLORS.inkMuted, lineHeight: 1.45 }}>
            {trustLine}
          </div>
        )}
      </div>
    </div>
  )
}

function DocMeta({ docType, number, metaRows, status }: any) {
  return (
    <div style={{ textAlign: 'right', flexShrink: 0 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: 12
        }}
      >
        <span
          style={{
            fontFamily: DOC_FONTS.body,
            fontSize: 12,
            fontWeight: 700,
            letterSpacing: 0,
            textTransform: 'uppercase',
            color: DOC_COLORS.ink
          }}
        >
          {docType}
        </span>
        {status && <StatusChip {...status} />}
      </div>
      {number && (
        <div
          style={{
            marginTop: 4,
            fontFamily: DOC_FONTS.body,
            fontSize: 14,
            fontWeight: 600,
            color: DOC_COLORS.inkMid,
            fontVariantNumeric: 'tabular-nums'
          }}
        >
          {number}
        </div>
      )}
      {metaRows.length > 0 && (
        <table style={{ marginTop: 10, marginLeft: 'auto', borderCollapse: 'collapse' }}>
          <tbody>
            {metaRows.map((r: any) => (
              <tr key={r.label}>
                <td
                  style={{
                    padding: '4px 12px 4px 0',
                    fontSize: 12,
                    fontWeight: 700,
                    letterSpacing: 0,
                    textTransform: 'uppercase',
                    color: DOC_COLORS.inkFaint,
                    textAlign: 'right',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {r.label}
                </td>
                <td
                  style={{
                    padding: '4px 0',
                    fontSize: 12,
                    fontWeight: r.strong ? 700 : 500,
                    color: r.strong ? DOC_COLORS.ink : DOC_COLORS.inkMid,
                    textAlign: 'right',
                    whiteSpace: 'nowrap',
                    fontVariantNumeric: 'tabular-nums'
                  }}
                >
                  {r.value}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

function PartiesRow({ recipient, recipientLabel, project }: any) {
  return (
    <section className="fh-doc-columns"
      style={{
        display: 'grid',
        gridTemplateColumns: project ? '1fr 1fr' : '1fr',
        gap: 24,
        borderTop: `1px solid ${DOC_COLORS.rule}`,
        paddingTop: 16
      }}
    >
      <Party
        label={recipientLabel}
        name={recipient?.name}
        lines={[
          recipient?.address,
          [formatPhone(recipient?.phone), recipient?.email].filter(Boolean).join(' · ')
        ].filter(Boolean)}
      />
      {project && (
        <Party
          label="Project"
          name={project?.title}
          lines={[project?.address].filter(Boolean)}
        />
      )}
    </section>
  )
}

function Party({ label, name, lines }: any) {
  return (
    <div style={{ minWidth: 0 }}>
      <h2
        style={{
          margin: 0,
          fontSize: 12,
          fontWeight: 700,
          letterSpacing: 0,
          textTransform: 'uppercase',
          color: DOC_COLORS.inkFaint,
          marginBottom: 6
        }}
      >
        {label}
      </h2>
      <div
        style={{
          fontSize: 14,
          fontWeight: 700,
          color: DOC_COLORS.ink,
          wordBreak: 'break-word',
          lineHeight: 1.3
        }}
      >
        {name || '\u2003'}
      </div>
      {lines.map((line: any, i: any) => (
        <div key={i} style={{ fontSize: 12, color: DOC_COLORS.inkMuted, lineHeight: 1.5, marginTop: i === 0 ? 3 : 1 }}>
          {line}
        </div>
      ))}
    </div>
  )
}

export function StatusChip({ label, tone = 'neutral' }: any) {
  // Neutral chips need a visible edge: a border in the paper color
  // disappeared into the page.
  const neutral = { bg: DOC_COLORS.paperSoft, fg: '#5C5C5C', br: DOC_COLORS.ruleStrong }
  const palette = ({
    neutral,
    gold:    { bg: '#F2EDE4', fg: '#5C5C5C', br: '#C9963A' },
    green:   { bg: '#F6EAE6', fg: '#923620', br: DOC_COLORS.signalGreen },
    red:     { bg: '#F2EDE4', fg: '#C0392B', br: '#C0392B' },
    slate:   neutral
  } as Record<string, { bg: string; fg: string; br: string }>)[tone] || neutral
  return (
    <span
      style={{
        display: 'inline-block',
        padding: '4px 8px',
        borderRadius: 10,
        background: palette.bg,
        border: `1px solid ${palette.br}`,
        color: palette.fg,
        fontFamily: DOC_FONTS.body,
        fontSize: 12,
        fontWeight: 700,
        letterSpacing: 0,
        textTransform: 'uppercase',
        verticalAlign: 'middle'
      }}
    >
      {label}
    </span>
  )
}
