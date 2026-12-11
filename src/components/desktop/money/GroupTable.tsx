// One Money group on a desktop as a table (spec 9.7, plan task 4.6): a
// title with its note, then rows with the columns Customer, Job, Amount,
// Status and Action. The same four groups and the same rows as the phone
// (lib/moneyView.ts), so the numbers cannot differ.
//
// A click anywhere on a row does what the row's Open button does: an
// invoice opens its screen (/invoices/:id, D62), a quote or a payment opens
// its job. Overdue rows carry Remind in the Action column (decision D6); it
// opens the remind screen (/invoices/:id/remind) and sends nothing until
// Send reminder is pressed there.
// Each row is a link (craft-wide-10): the customer's name is a router link
// to the row's record whose box covers its cell, and each other cell but
// Action carries a cover link to the same place, so Command click, a middle
// click, Open in new tab and Copy link address work anywhere on the row.
// The name is the one link a keyboard and a screen reader reach; the
// covers are for the pointer only and hold no words, so every cell still
// reads as it did. The Action buttons stay their own.
//
// The Action column is a fixed 96 px, so Remind and Open never shrink to
// "Re..." on a narrow window, and below 1100 px the Job column steps aside
// and the job reads under the customer's name (PHASE8_PLAN.md Task 14).

import type { MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import { Button, Chip, formatMoney } from '../../fh'
import { cx } from '../../fh/cx.ts'
import type { MoneyRow } from '../../../lib/moneyView.ts'
import { useCompactMoneyTable } from './useCompactMoneyTable.ts'

export type GroupTableProps = {
  id: string
  title: string
  /** The gray line beside the title: a count, a total, "Last 10 days". */
  note: string
  rows: MoneyRow[]
  /** An invoice row opens the invoice's screen. */
  onOpenInvoice: (invoiceId: string) => void
  /** A quote or payment row opens its job. */
  onOpenJob: (to: string) => void
  /** Present on the Overdue group only: the rows carry Remind. */
  remind?: boolean
}

// A plain click: no key held, the main button. Any other click is the
// browser's (a new tab, a new window, the link's menu).
function plainClick(e: MouseEvent): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey
}

/** The click a link to the row's record does: the screen's own on a plain click. */
function openOnPlainClick(onOpen: () => void) {
  return (e: MouseEvent) => {
    if (!plainClick(e)) return
    e.preventDefault()
    onOpen()
  }
}

/** A cell's whole box as a link to the row's record, for the pointer only. */
function CellCover({ to, onOpen }: { to: string; onOpen: () => void }) {
  return <Link to={to} className="fhmd-cell-cover" tabIndex={-1} aria-hidden="true" onClick={openOnPlainClick(onOpen)} />
}

export default function GroupTable({ id, title, note, rows, onOpenInvoice, onOpenJob, remind = false }: GroupTableProps) {
  const headingId = `fhmd-group-${id}`
  const compact = useCompactMoneyTable()

  return (
    <section className="fhmd-group" aria-labelledby={headingId}>
      <div className="fhmd-group__head">
        <h2 className="fhmd-group__title" id={headingId}>{title}</h2>
        <p className="fhmd-group__note">{note}</p>
      </div>
      <table className={cx('fhmd-table', compact && 'fhmd-table--compact')} aria-labelledby={headingId}>
        <colgroup>
          <col className="fhmd-col--customer" />
          {!compact && <col className="fhmd-col--job" />}
          <col className="fhmd-col--amount" />
          <col className="fhmd-col--status" />
          <col className="fhmd-col--action" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">Customer</th>
            {!compact && <th scope="col">Job</th>}
            <th scope="col" className="fhmd-num">Amount</th>
            <th scope="col">Status</th>
            <th scope="col" className="fhmd-end">Action</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const invoiceId = r.invoiceId
            const open = () => (invoiceId ? onOpenInvoice(invoiceId) : onOpenJob(r.to))
            const href = invoiceId ? `/invoices/${invoiceId}` : r.to
            const label = r.subline ? `${r.title}, ${r.subline}` : r.title
            return (
              <tr key={r.id} className="fhmd-row is-click">
                <td className="fhmd-cell--customer fhmd-linkcell">
                  <Link to={href} className="fhmd-name fhmd-name--link fhmd-cover" onClick={openOnPlainClick(open)}>{r.title}</Link>
                  {compact && r.subline && <span className="fhmd-sub">{r.subline}</span>}
                </td>
                {!compact && <td className="fhmd-cell--job fhmd-linkcell">{r.subline}<CellCover to={href} onOpen={open} /></td>}
                <td className="fhmd-num fhmd-cell--amount fhmd-linkcell">{formatMoney(r.amount)}<CellCover to={href} onOpen={open} /></td>
                <td className="fhmd-linkcell">
                  <div className="fhmd-status">
                    {r.chip && <Chip label={r.chip.label} tone={r.chip.tone} />}
                    {r.note && <span className={r.chip ? 'fhmd-status__sub' : 'fhmd-status__main'}>{r.note}</span>}
                  </div>
                  <CellCover to={href} onOpen={open} />
                </td>
                <td className="fhmd-end">
                  {remind && invoiceId ? (
                    <Button
                      variant="secondary"
                      size="mini"
                      aria-label={`Remind ${r.title}`}
                      to={`/invoices/${invoiceId}/remind`}
                    >
                      Remind
                    </Button>
                  ) : invoiceId ? (
                    <Button variant="quiet" size="mini" aria-label={`Open ${label}`} to={`/invoices/${invoiceId}`}>Open</Button>
                  ) : (
                    <Button variant="quiet" size="mini" to={r.to} aria-label={`Open ${label}`}>Open</Button>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </section>
  )
}
