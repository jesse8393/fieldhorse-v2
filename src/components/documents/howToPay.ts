// src/components/documents/howToPay.ts
//
// How a customer pays the contractor, from the company block a customer
// link carries (/api/public-link). One answer for the invoice page, the
// statement page and the How to pay section of the invoice letter, so a
// customer is never told to "remit payment" with no way to do it
// (first-impression-5):
//
//   1. the contractor's payment link, as a button;
//   2. the contractor's own payment details from Settings;
//   3. neither: call or text the contractor's phone, else email them, to
//      arrange it; with no phone and no email, that the contractor will
//      send payment details.
//
// Pure: no React, so the page, the letter and a test read the same words.

import { safePayUrl } from '../../lib/payLink.ts'
import { formatPhone } from '../../lib/utils.ts'

type Company = {
  name?: string | null
  phone?: string | null
  email?: string | null
  payment_link?: string | null
  payment_instructions?: string | null
} | null | undefined

export type HowToPay = {
  /** The contractor's payment link, safe for an href, or '' when there is none. */
  payUrl: string
  /** The contractor's own payment details from Settings, or ''. */
  instructions: string
  /** The contractor's phone as the customer reads it, or ''. */
  phone: string
  /** The phone's digits, for tel: and sms: links, or ''. */
  tel: string
  /** The contractor's email, or ''. */
  email: string
  /** Who the customer arranges payment with, by name. */
  who: string
  /**
   * The sentence that says how to pay when there is no link and no
   * details: "To pay, call or text Oak and Stone Builders at (615)
   * 555-0100." '' when the link or the details say it.
   */
  ask: string
  /**
   * The same sentence in the company's own voice, for an email it sends
   * and signs: "To pay, call or text us at (615) 555-0100." An email
   * names the company once, in its sign off (first-impression-22).
   */
  askFromUs: string
}

export function howToPay(company: Company): HowToPay {
  const payUrl = safePayUrl(company?.payment_link)
  const instructions = String(company?.payment_instructions || '').trim()
  const tel = String(company?.phone || '').replace(/[^0-9+]/g, '')
  const phone = tel ? formatPhone(company?.phone) : ''
  const email = String(company?.email || '').trim()
  const name = String(company?.name || '').trim()
  const who = name || 'the contractor'
  const ask = payUrl || instructions ? ''
    : tel ? `To pay, call or text ${who} at ${phone}.`
    : email ? `To pay, email ${who} at ${email}.`
    : `${name || 'The contractor'} will send payment details.`
  const askFromUs = payUrl || instructions ? ''
    : tel ? `To pay, call or text us at ${phone}.`
    : email ? `To pay, email us at ${email}.`
    : 'We will send payment details.'
  return { payUrl, instructions, phone, tel, email, who, ask, askFromUs }
}

/**
 * The day a paid invoice was paid: the latest payment against it, else the
 * latest payment on the job that names no invoice, as the payment's date
 * (YYYY-MM-DD or a time). A payment against another invoice never dates
 * this one. null when no payment says.
 */
export function paidOn(
  payments: Array<{ invoice_id?: string | null; paid_on?: string | null; created_at?: string | null }> | null | undefined,
  invoiceId?: string | null
): string | null {
  const dated = (payments || [])
    .map((p) => ({ invoice: p?.invoice_id || null, on: String(p?.paid_on || p?.created_at || '').trim() }))
    .filter((p) => p.on)
  const own = invoiceId ? dated.filter((p) => p.invoice === invoiceId) : []
  const pool = !invoiceId ? dated
    : own.length > 0 ? own
    : dated.filter((p) => !p.invoice)
  if (pool.length === 0) return null
  return pool.reduce((latest, p) => (p.on.slice(0, 10) > latest.slice(0, 10) ? p.on : latest), pool[0].on)
}
