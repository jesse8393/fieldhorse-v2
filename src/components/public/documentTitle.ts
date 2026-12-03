// src/components/public/documentTitle.ts
//
// The browser tab title of a customer document (/p/:token). Save as PDF
// names the file after it, so it starts with the document's kind and its
// number, as printed on the document, and then names the job and the
// contractor: a quote, an invoice and a change order for the same job
// never share a file name (first-impression-15). It never names the app.

import { buildPortalView, type PublicDocPayload } from '../../lib/portalView.ts'
import { invoiceNumber, invoiceNumberFromSequence } from '../documents/numbers.ts'
import { publicInvoiceView } from './invoiceView.ts'

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

const join = (...parts: string[]): string => parts.filter(Boolean).join(', ')

export function documentTitle(payload: PublicDocPayload, now: Date = new Date()): string {
  const data = payload as Record<string, any>
  const company = text(data.company?.name)
  const job = text(data.contact?.job_title) || text(data.contact?.name)

  if (data.kind === 'proposal') {
    const number = buildPortalView(payload, now).quoteNumber
    return join(number ? `Quote ${number}` : 'Quote', job, company)
  }

  if (data.kind === 'invoice') {
    // The invoice the page heads with, numbered as InvoiceTemplate numbers it.
    const shown = publicInvoiceView({
      contact: data.contact,
      payments: data.payments,
      changeOrders: data.changeOrders,
      invoices: data.invoices
    }).shown
    const number = shown?.sequence_number
      ? invoiceNumberFromSequence(company, shown.sequence_number, data.contact?.id)
      : invoiceNumber(company, data.contact?.id, shown?.issued_at || data.contact?.created_at || now)
    return join(`Invoice ${number}`, company)
  }

  if (data.kind === 'change_order') {
    const co = (data.changeOrders || []).find((c: any) => c?.id === data.change_order_id)
    const number = co?.sequence_number != null ? `Change order ${co.sequence_number}` : 'Change order'
    return join(number, job, company)
  }

  if (data.kind === 'statement') {
    const day = now.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })
    return join('Statement', company, day)
  }

  return join(company, job) || 'Document'
}
