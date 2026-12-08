// src/components/public/statementInvoices.ts
//
// The open invoices a customer's statement (/p/:token, kind statement)
// lists under each job: the invoice number, what it is for when the job's
// name does not already say it, and when it is due, or since when it is
// past due. A statement used to list amounts by job alone, so a customer
// had to match them to invoices from memory and could not tell the one
// three weeks late (first-impression-m6). The payload already carries each
// issued invoice's number, due date, status and what it still owes.
//
// Pure: the page draws what this returns.

import { invoiceNumberFromSequence } from '../documents/numbers.ts'
import { longDate } from '../documents/format.ts'
import { invoiceDueDate, isOpenInvoice } from '../../lib/invoiceSettlement.ts'
import { parseDateOnly } from '../../lib/dates.ts'

type Invoice = {
  id: string
  contact_id?: string | null
  client_id?: string | null
  sequence_number?: number | null
  title?: string | null
  amount?: number | string | null
  amount_due?: number | null
  status?: string | null
  due_at?: string | null
  issued_at?: string | null
}

export type StatementInvoiceRow = {
  id: string
  /** "OSB-JOB1-01, Deposit": the number, and what it is for when the line's name does not say it. */
  label: string
  /** "due December 10, 2026", "past due since November 10, 2026", or '' with no due date. */
  due: string
  pastDue: boolean
  /** What it still owes, in dollars. */
  owed: number
}

const cents = (n: unknown) => {
  const v = Math.round(Number(n || 0) * 100)
  return Number.isFinite(v) ? v : 0
}

/**
 * Past due from the day after the due day, by calendar day where the
 * customer is, as the invoice page counts it. A sent invoice with no due
 * date is due the day it was sent (invoiceDueDate, flows-ops-3).
 */
export function isPastDue(inv: Pick<Invoice, 'status' | 'due_at' | 'issued_at'>, today: Date = new Date()): boolean {
  if (String(inv.status || '').toLowerCase() === 'overdue') return true
  const due = parseDateOnly(invoiceDueDate(inv))
  if (!due) return false
  return new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime()
    < new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
}

/**
 * The open invoices behind one statement line, oldest first. A line is a
 * job (its id is the job's) or an invoice billed to the customer directly
 * (its id is the invoice's). An invoice that owes nothing is left out.
 */
export function statementInvoices({ lineId, lineName, invoices, companyName, clientId, timeZone, today = new Date() }: {
  lineId: string
  lineName: string
  invoices: Invoice[] | null | undefined
  companyName?: string | null
  clientId?: string | null
  timeZone?: string | null
  today?: Date
}): StatementInvoiceRow[] {
  const own = (invoices || []).filter((inv) => inv && (inv.contact_id ? inv.contact_id === lineId : inv.id === lineId))
  return own
    .filter((inv) => isOpenInvoice(inv))
    .filter((inv) => (typeof inv.amount_due === 'number' ? cents(inv.amount_due) > 0 : cents(inv.amount) > 0))
    .sort((a, b) => Number(a.sequence_number || 0) - Number(b.sequence_number || 0))
    .map((inv) => {
      const number = invoiceNumberFromSequence(companyName, inv.sequence_number, inv.contact_id || clientId || inv.id)
      const title = String(inv.title || '').trim()
      const says = title && title.toLowerCase() !== String(lineName || '').trim().toLowerCase()
      const pastDue = isPastDue(inv, today)
      const dueAt = invoiceDueDate(inv)
      const date = dueAt ? longDate(dueAt, timeZone) : ''
      return {
        id: inv.id,
        label: says ? `${number}, ${title}` : number,
        due: date ? (pastDue ? `past due since ${date}` : `due ${date}`) : (pastDue ? 'past due' : ''),
        pastDue,
        owed: cents(typeof inv.amount_due === 'number' ? inv.amount_due : inv.amount) / 100
      }
    })
}
