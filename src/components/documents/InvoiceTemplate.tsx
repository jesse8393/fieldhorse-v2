// src/components/documents/InvoiceTemplate.tsx
//
// Customer facing HTML preview of a contractor invoice, built to the
// standard of the best SaaS invoices (Stripe/Ramp): the amount due and
// due date are the first thing on the page, the billing schedule shows
// every draw with its paid/due status, and the contract position
// (total → changes → paid → balance) reconciles in one place.
//
// Composes:
//   1. DocumentShell       (letterhead + real invoice number + dates)
//   2. Hero band           (AMOUNT DUE · due date · collection progress)
//   3. Line items          (only when real items exist, no filler table)
//   4. Billing schedule    (fh_invoices draws w/ PAID/DUE, current row marked)
//   5. Contract position   (contract → change orders → paid → balance)
//   6. Payment history     (every payment: date, method, reference)
//   7. How to pay          (the link, the details or who to call; paid: when)
//   8. Insurance / photos  (when present)
//   9. Disclaimer footer

import { useId } from 'react'
import DocumentShell from './DocumentShell.tsx'
import LineItemsTable from './LineItemsTable.tsx'
import PaymentHistoryBlock from './PaymentHistoryBlock.tsx'
import InsuranceModeBlock from './InsuranceModeBlock.tsx'
import ChangeOrdersBlock from './ChangeOrdersBlock.tsx'
import { DOC_COLORS, DOC_FONTS, resolveBrandGold } from './tokens.ts'
import { money, longDate, shortDate } from './format.ts'
import { parseDateOnly } from '../../lib/dates.ts'
import { invoiceDueDate } from '../../lib/invoiceSettlement.ts'
import { invoiceNumber, invoiceNumberFromSequence } from './numbers.ts'
import { howToPay, paidOn } from './howToPay.ts'

const DEFAULT_DISCLAIMER = 'Pricing covers labor, material, standard equipment, placement, finishing, and cleanup for the scope as billed. Hidden conditions, field changes, or scope deviations may require a separate change order.'

export default function InvoiceTemplate({
  company = {},
  contact = {},
  project,
  lineItems,
  contractTotal = 0,
  payments = [],
  previouslyPaid,
  thisInvoice,
  balanceRemaining,
  taxRate = 0,
  meta = {},
  status = 'outstanding',
  notes,
  insurance = null,
  changeOrders = [],
  showContractPosition = true, // false when no contract stands behind the invoice
  invoices = [],          // fh_invoices draw rows, billing schedule
  currentInvoice = null,  // the fh_invoices row this document bills
  photos = [],
  asPage = false          // the customer's link: the invoice is the page, so it carries the page's h1
}: any) {
  const issuedAt = meta.issuedAt || currentInvoice?.issued_at || new Date()
  const number = meta.number
    || (currentInvoice?.sequence_number
      ? invoiceNumberFromSequence(company?.name, currentInvoice.sequence_number, contact?.id)
      : invoiceNumber(company?.name, contact?.id, issuedAt))
  const dueDate = meta.dueDate || invoiceDueDate(currentInvoice)
  const brand = resolveBrandGold(company)

  const approvedCOAdjustment = (changeOrders || [])
    .filter((co: any) => co?.status === 'approved')
    .reduce((s: any, co: any) => s + Number(co.amount || 0), 0)
  const adjustedContractTotal = Number(contractTotal || 0) + approvedCOAdjustment

  const paid = previouslyPaid != null
    ? Number(previouslyPaid)
    : (payments || []).reduce((s: any, p: any) => s + Number(p.amount || 0), 0)

  const balance = balanceRemaining != null
    ? Number(balanceRemaining)
    : Math.max(0, adjustedContractTotal - paid)
  const amountDue = thisInvoice != null ? Number(thisInvoice) : balance
  // Match the PDF. A fresh invoice for the entire contract has
  // no prior payment or adjustment to explain.
  const singleBill = approvedCOAdjustment === 0 && Math.round(paid * 100) === 0
    && Math.round(adjustedContractTotal * 100) === Math.round(amountDue * 100)
    && Math.round(balance * 100) === Math.round(amountDue * 100)
  // Whole cents: an invoice is paid only when nothing at all is owed.
  // The billed draw can be settled while the rest of the contract
  // remains unbilled. A standalone bill can also have no contract.
  const isPaid = String(status).toLowerCase() === 'paid' || Math.round(amountDue * 100) <= 0
  // Past due from the day after the due day, by calendar day in the
  // viewer's zone, which is how Money and Today count it (classifyInvoice
  // in lib/moneyView.ts). due_at is a bare date or the end of the due day.
  const dueParsed = parseDateOnly(dueDate)
  const today = new Date()
  const isOverdue = !isPaid && dueParsed != null
    && new Date(dueParsed.getFullYear(), dueParsed.getMonth(), dueParsed.getDate()).getTime()
      < new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()

  const rows = (lineItems && lineItems.length > 0)
    ? lineItems.map((li: any) => ({
        id: li.id,
        title: li.description || 'Item',
        descriptionLines: li.notes ? [li.notes] : [],
        qty: li.qty || 1,
        unit: li.unit,
        rate: li.rate,
        amount: li.amount
      }))
    : []

  // Match the PDF and public link: drafts are never shown to customers,
  // so the in-app preview must hide them too or the operator previews a
  // billing schedule the customer will never receive.
  const scheduleRows = (invoices || []).filter((inv: any) => inv && inv.status !== 'void' && inv.status !== 'draft')

  // The day a paid invoice was paid, from its latest payment.
  const paidAt = isPaid ? paidOn(payments, currentInvoice?.id) : null
  const paidDate = paidAt ? longDate(paidAt, company?.timezone) : ''

  return (
    <DocumentShell
      company={company}
      docType="Invoice"
      number={number}
      label={`Invoice ${number}`}
      pageTitle={asPage ? `Invoice ${number}${company?.name ? ` from ${company.name}` : ''}` : ''}
      metaRows={[
        { label: 'Issued', value: longDate(issuedAt, company?.timezone) || '\u2003' },
        dueDate && { label: 'Due', value: longDate(dueDate, company?.timezone), strong: true }
      ].filter(Boolean)}
      status={statusToChip(status, isOverdue)}
      recipient={contact}
      recipientLabel="Billed to"
      project={project?.title ? { title: project.title, address: project?.address || '' } : null}
      hero={
        <HeroBand
          brand={brand}
          amountDue={amountDue}
          dueDate={dueDate}
          timeZone={company?.timezone}
          isPaid={isPaid}
          paidDate={paidDate}
          isOverdue={isOverdue}
          paid={paid}
          contractTotal={adjustedContractTotal}
          balance={balance}
        />
      }
      footer={DEFAULT_DISCLAIMER}
    >
      {/* Line items, only when the invoice actually has them. A fake
          one-row "Qty 1 × contract" table communicates nothing. */}
      {rows.length > 0 && (
        <section>
          <SectionLabel>Billed this invoice</SectionLabel>
          <LineItemsTable rows={rows} company={company} />
        </section>
      )}

      {/* Billing schedule, the draw plan with live status. */}
      {scheduleRows.length > 0 && (
        <section>
          <SectionLabel>Billing schedule</SectionLabel>
          {/* On a narrow document each draw stacks as a labelled row
              (documents-responsive.css, .fh-doc-items), so Amount and
              Status stay on screen instead of off its right edge. */}
          <BillingSchedule
            invoices={scheduleRows}
            currentId={currentInvoice?.id || null}
            company={company}
            brand={brand}
            jobSeed={contact?.id}
          />
        </section>
      )}

      {/* Contract amendments */}
      {(changeOrders || []).filter((co: any) => co?.status !== 'void').length > 0 && (
        <section>
          <SectionLabel>Contract amendments</SectionLabel>
          <ChangeOrdersBlock changeOrders={changeOrders} company={company} />
        </section>
      )}

      {/* Contract position, one reconciliation the customer can check. */}
      {showContractPosition && !singleBill && (
        <section>
          <SectionLabel>Contract position</SectionLabel>
          <ContractPosition
            contractTotal={Number(contractTotal || 0)}
            coAdjustment={approvedCOAdjustment}
            paid={paid}
            balance={balance}
            brand={brand}
          />
        </section>
      )}

      {/* Payment history */}
      {payments.length > 0 && (
        <section>
          <SectionLabel>Payment history</SectionLabel>
          <PaymentHistoryBlock payments={payments} />
        </section>
      )}

      {/* How to pay, or when it was paid. A paid invoice never asks for
          payment; an open one always says how (howToPay). */}
      <section
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: 24,
          borderTop: `1px solid ${DOC_COLORS.rule}`,
          paddingTop: 24
        }}
      >
        {isPaid ? (
          <Detail label="Paid">
            {paidDate ? `Paid in full on ${paidDate}. Thank you.` : 'Paid in full. Thank you.'}
          </Detail>
        ) : (
          <Detail label="How to pay" region>
            <HowToPayText company={company} />
          </Detail>
        )}
        {notes && <Detail label="Notes">{notes}</Detail>}
      </section>

      {/* Insurance */}
      <InsuranceModeBlock insurance={insurance} company={company} />

      {/* Project photos, quiet "here's the work" footnote. */}
      {photos.length > 0 && (
        <section>
          <SectionLabel>Project photos</SectionLabel>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 8 }}>
            {photos.slice(0, 4).map((p: any, i: any) => p?.url && (
              <figure key={i} style={{ margin: 0 }}>
                <div style={{ width: '100%', aspectRatio: '4 / 3', background: '#F2EDE4', borderRadius: 10, overflow: 'hidden' }}>
                  <img
                    src={p.url}
                    alt={p.caption || p.section_tag || 'Project photo'}
                    loading="lazy"
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                </div>
                {(p.caption || p.section_tag) && (
                  <figcaption style={{ marginTop: 4, fontFamily: DOC_FONTS.body, fontSize: 12, color: DOC_COLORS.inkMuted, lineHeight: 1.35 }}>
                    {p.caption || p.section_tag}
                  </figcaption>
                )}
              </figure>
            ))}
          </div>
        </section>
      )}
    </DocumentShell>
  )
}

/* ─── Internal blocks ─── */

function HeroBand({ brand, amountDue, dueDate, timeZone, isPaid, paidDate, isOverdue, paid, contractTotal, balance }: any) {
  const pct = contractTotal > 0 ? Math.max(0, Math.min(1, paid / contractTotal)) : 0
  return (
    <section
      style={{
        padding: '16px 24px',
        background: DOC_COLORS.paperSoft,
        border: `1px solid ${DOC_COLORS.rule}`,
        borderRadius: 10
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 24, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0, textTransform: 'uppercase', color: DOC_COLORS.inkMuted, marginBottom: 4 }}>
            {/* A paid invoice on a job that still has contract left to bill
                is paid as an invoice, not as a balance. */}
            {isPaid ? (Math.round(Number(balance || 0) * 100) > 0 ? 'This invoice' : 'Balance') : 'Amount due'}
          </div>
          <div
            data-testid="invoice-amount-due"
            style={{
              fontFamily: DOC_FONTS.serif,
              fontSize: 24,
              fontWeight: 500,
              letterSpacing: 0,
              lineHeight: 1,
              color: isPaid ? DOC_COLORS.signalGreen : DOC_COLORS.ink,
              fontVariantNumeric: 'tabular-nums'
            }}
          >
            {isPaid ? 'Paid in full' : money(amountDue, { cents: true })}
          </div>
          {/* The day it was paid, on the first screen, when a payment says. */}
          {isPaid && paidDate && (
            <div data-testid="invoice-paid-on" style={{ marginTop: 6, fontSize: 14, lineHeight: 1.4, color: DOC_COLORS.ink }}>
              on {paidDate}
            </div>
          )}
        </div>
        <div style={{ textAlign: 'right', fontSize: 12, color: DOC_COLORS.inkMuted, lineHeight: 1.6 }}>
          {!isPaid && dueDate && (
            <div>
              Due <span style={{ color: isOverdue ? DOC_COLORS.alertRed : DOC_COLORS.ink, fontWeight: 700 }}>{longDate(dueDate, timeZone)}</span>
              {isOverdue ? <span style={{ color: DOC_COLORS.alertRed, fontWeight: 700 }}> · past due</span> : null}
            </div>
          )}
          {contractTotal > 0 && paid > 0 && (
            <div>
              {money(paid)} of {money(contractTotal)} paid
            </div>
          )}
        </div>
      </div>
      {contractTotal > 0 && paid > 0 && (
        <div
          role="progressbar"
          aria-label="Paid toward the contract"
          aria-valuenow={Math.round(pct * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuetext={`${money(paid, { cents: true })} of ${money(contractTotal, { cents: true })} paid`}
          style={{ marginTop: 14, height: 4, borderRadius: 10, background: DOC_COLORS.rule, overflow: 'hidden' }}
        >
          <div
            style={{
              width: `${pct * 100}%`,
              height: '100%',
              borderRadius: 10,
              background: isPaid ? DOC_COLORS.signalGreen : brand
            }}
          />
        </div>
      )}
    </section>
  )
}

function BillingSchedule({ invoices, currentId, company, brand, jobSeed }: any) {
  return (
    <table className="fh-doc-items" style={{ width: '100%', borderCollapse: 'collapse', fontFamily: DOC_FONTS.body, fontSize: 12 }}>
      <thead>
        <tr>
          {['Invoice', 'Issued', 'Due', 'Amount', 'Status'].map((h, i) => (
            <th
              key={h}
              scope="col"
              style={{
                textAlign: i >= 3 ? 'right' : 'left',
                padding: '0 0 8px',
                borderBottom: `2px solid ${DOC_COLORS.ink}`,
                fontSize: 12,
                fontWeight: 700,
                letterSpacing: 0,
                textTransform: 'uppercase',
                color: DOC_COLORS.inkMuted
              }}
            >
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {invoices.map((inv: any) => {
          const isCurrent = currentId != null && inv.id === currentId
          const paid = String(inv.status || '').toLowerCase() === 'paid'
          return (
            <tr key={inv.id} className="fh-doc-item-row" style={{ background: isCurrent ? DOC_COLORS.paperSoft : undefined }}>
              <td className="fh-doc-item-description" style={cell()}>
                <span style={{ fontWeight: isCurrent ? 700 : 500, color: DOC_COLORS.ink, fontVariantNumeric: 'tabular-nums' }}>
                  {invoiceNumberFromSequence(company?.name, inv.sequence_number, jobSeed || inv.contact_id || inv.id)}
                </span>
                {inv.title && <span style={{ color: DOC_COLORS.inkMuted }}> · {inv.title}</span>}
                {isCurrent && (
                  <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 700, letterSpacing: 0, textTransform: 'uppercase', color: brand }}>
                    This invoice
                  </span>
                )}
              </td>
              <td data-label="Issued" style={{ ...cell(), color: DOC_COLORS.inkMuted, whiteSpace: 'nowrap' }}>{shortDate(inv.issued_at || inv.created_at, company?.timezone)}</td>
              <td data-label="Due" style={{ ...cell(), color: DOC_COLORS.inkMuted, whiteSpace: 'nowrap' }}>{paid ? '\u2003' : shortDate(invoiceDueDate(inv), company?.timezone) || '\u2003'}</td>
              <td data-label="Amount" style={{ ...cell(), textAlign: 'right', fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                {money(Number(inv.amount || 0), { cents: true })}
              </td>
              <td data-label="Status" style={{ ...cell(), textAlign: 'right' }}>
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    letterSpacing: 0,
                    textTransform: 'uppercase',
                    color: paid ? DOC_COLORS.signalGreen : DOC_COLORS.inkMid
                  }}
                >
                  {paid ? 'Paid' : 'Due'}
                </span>
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function cell() {
  return {
    padding: '8px 12px 8px 0',
    borderBottom: `1px solid ${DOC_COLORS.rule}`,
    verticalAlign: 'top' as const,
    lineHeight: 1.45
  }
}

function ContractPosition({ contractTotal, coAdjustment, paid, balance, brand }: any) {
  const rows = [
    { label: 'Original contract', value: money(contractTotal, { cents: true }) },
    coAdjustment !== 0 && {
      label: 'Approved change orders',
      value: `${coAdjustment >= 0 ? '+' : '−'}${money(Math.abs(coAdjustment), { cents: true })}`
    },
    coAdjustment !== 0 && {
      label: 'Contract to date',
      value: money(contractTotal + coAdjustment, { cents: true }),
      strong: true
    },
    { label: 'Paid to date', value: paid > 0 ? `−${money(paid, { cents: true })}` : money(0, { cents: true }), green: paid > 0 }
  ].filter(Boolean) as any[]

  return (
    <div
      style={{
        border: `1px solid ${DOC_COLORS.rule}`,
        borderRadius: 10,
        padding: '8px 16px 12px',
        maxWidth: 420,
        marginLeft: 'auto'
      }}
    >
      <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: DOC_FONTS.body }}>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <td style={{ padding: '8px 0', fontSize: 12, color: DOC_COLORS.inkMuted, borderBottom: `1px solid ${DOC_COLORS.rule}` }}>
                {r.label}
              </td>
              <td
                style={{
                  padding: '8px 0',
                  fontSize: 12,
                  fontWeight: r.strong ? 700 : 600,
                  color: r.green ? DOC_COLORS.signalGreen : DOC_COLORS.ink,
                  textAlign: 'right',
                  fontVariantNumeric: 'tabular-nums',
                  borderBottom: `1px solid ${DOC_COLORS.rule}`
                }}
              >
                {r.value}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', paddingTop: 12 }}>
        <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0, textTransform: 'uppercase', color: DOC_COLORS.ink }}>
          Balance remaining
        </span>
        <span
          style={{
            fontFamily: DOC_FONTS.body,
            fontSize: 20,
            fontWeight: 700,
            color: Math.round(balance * 100) > 0 ? DOC_COLORS.ink : DOC_COLORS.signalGreen,
            fontVariantNumeric: 'tabular-nums'
          }}
        >
          {Math.round(balance * 100) > 0 ? money(balance, { cents: true }) : 'Paid in full'}
        </span>
      </div>
    </div>
  )
}

// A section's title: a real heading, drawn as the letter's small capitals.
function SectionLabel({ children }: any) {
  return (
    <h2
      style={{
        margin: 0,
        fontFamily: DOC_FONTS.body,
        fontSize: 12,
        fontWeight: 700,
        letterSpacing: 0,
        textTransform: 'uppercase',
        color: DOC_COLORS.ink,
        marginBottom: 10
      }}
    >
      {children}
    </h2>
  )
}

function Detail({ label, children, region = false }: any) {
  const id = useId()
  return (
    <div role={region ? 'region' : undefined} aria-labelledby={region ? id : undefined}>
      <h2 id={id} style={{ margin: 0, fontFamily: DOC_FONTS.body, fontSize: 12, fontWeight: 700, letterSpacing: 0, textTransform: 'uppercase', color: DOC_COLORS.inkFaint, marginBottom: 5 }}>
        {label}
      </h2>
      <div style={{ fontFamily: DOC_FONTS.body, fontSize: 12, color: DOC_COLORS.inkMid, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
        {children}
      </div>
    </div>
  )
}

// How to pay, in the letter: the contractor's own payment details, else
// their payment link, else who to call or text (or email) to arrange it,
// with the number as a link. Never "remit payment" with no way to do it.
function HowToPayText({ company }: any) {
  const how = howToPay(company)
  if (how.instructions) return <>{how.instructions}</>
  if (how.payUrl) return <>Pay online at <a className="fh-doc-link" href={how.payUrl} target="_blank" rel="noopener noreferrer">{how.payUrl}</a>.</>
  if (how.tel) return <>To pay, call or text {how.who} at <a className="fh-doc-link" href={`tel:${how.tel}`}>{how.phone}</a>.</>
  if (how.email) return <>To pay, email {how.who} at <a className="fh-doc-link" href={`mailto:${how.email}`}>{how.email}</a>.</>
  return <>{how.ask}</>
}

function statusToChip(status: any, isOverdue: boolean) {
  if (isOverdue) return { label: 'Past due', tone: 'red' }
  switch (String(status || 'outstanding').toLowerCase()) {
    case 'paid':    return { label: 'Paid',    tone: 'green' }
    case 'overdue': return { label: 'Past due', tone: 'red' }
    case 'closed':  return { label: 'Closed',  tone: 'slate' }
    default:        return { label: 'Open',    tone: 'gold' }
  }
}
