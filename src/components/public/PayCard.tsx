// src/components/public/PayCard.tsx
//
// The card at the top of a customer's invoice or statement (/p/:token)
// that says how to pay what the page asks for: the contractor's payment
// link as a button, their own payment details, or, with neither, who to
// call or text (else email) to arrange it, with a link that does it. A
// new company has no payment link and no details, and its customer used
// to get no card at all and a letter that said "remit payment" with no way
// to do it (first-impression-5). The words come from howToPay, which the
// letter's How to pay section reads too.

import { useId } from 'react'
import { howToPay } from '../documents/howToPay.ts'
import { money } from '../documents/format.ts'
import './customer-page.css'

export default function PayCard({ company, amount, heading }: {
  company: Parameters<typeof howToPay>[0]
  /** What the page asks for, in dollars; the button quotes it. */
  amount: number
  /** "Pay this invoice", or "Pay your balance" on a statement. */
  heading: string
}) {
  const id = useId()
  const how = howToPay(company)
  const amountLabel = amount > 0 ? money(amount, { cents: true }) : ''
  // Without a payment link the phone is the way to pay or to ask; with one,
  // the button is.
  const offerCall = !how.payUrl && Boolean(how.tel)
  const offerText = offerCall && !how.instructions
  const offerEmail = !how.payUrl && !how.tel && Boolean(how.email)
  return (
    <section className="pd-pay" aria-labelledby={id}>
      <p className="pd-pay__title" id={id}>{heading}</p>
      {how.payUrl && (
        // The scheme is allow-listed (safePayUrl), so a pasted javascript:
        // or data: link never becomes an href on this page.
        <a className="pd-button" href={how.payUrl} target="_blank" rel="noopener noreferrer">
          Pay{amountLabel ? ` ${amountLabel}` : ''} now
        </a>
      )}
      {how.instructions && <p className="pd-pay__text">{how.instructions}</p>}
      {how.ask && <p className="pd-pay__text">{how.ask}</p>}
      {(offerCall || offerEmail) && (
        <div className="pd-pay__actions">
          {offerCall && <a className="pd-action" href={`tel:${how.tel}`}>Call {how.phone}</a>}
          {offerText && <a className="pd-action" href={`sms:${how.tel}`}>Text {how.phone}</a>}
          {offerEmail && <a className="pd-action" href={`mailto:${how.email}`}>Email {how.email}</a>}
        </div>
      )}
    </section>
  )
}
