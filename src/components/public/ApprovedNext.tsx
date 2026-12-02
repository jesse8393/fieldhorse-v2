// src/components/public/ApprovedNext.tsx
//
// What a letter paper quote says once the customer has approved it: who
// approved and when (as far as the link says), the deposit in dollars, the
// way to pay it, what happens next and who to call. Before this an approved
// quote ended with "They'll be in touch with next steps" and offered no
// link and no amount, even when the contractor had a payment link on file.
//
// It is drawn twice: short, in the summary above the letter, where a
// customer who comes back lands; and in full under the letter, where the
// approval card was a moment ago. Every word and figure comes from
// afterApproval in lib/portalView.ts.

import { useId } from 'react'
import { afterApproval, type PortalView, type PublicDocCompany } from '../../lib/portalView.ts'
import './customer-page.css'

function Pay({ pv, label }: { pv: PortalView; label: string | null }) {
  if (!pv.payUrl || !label) return null
  return (
    <a className="pd-button" href={pv.payUrl} target="_blank" rel="noopener noreferrer">
      {label}
    </a>
  )
}

function HowToPay({ instructions, ask }: { instructions: string; ask: string }) {
  if (!instructions && !ask) return null
  return (
    <div className="pd-how">
      {instructions && <p className="pd-how__label">How to pay</p>}
      <p className="pd-how__text">{instructions || ask}</p>
    </div>
  )
}

function Call({ company, name }: { company: PublicDocCompany | null | undefined; name: string }) {
  const tel = String(company?.phone || '').replace(/[^0-9+]/g, '')
  const email = String(company?.email || '').trim()
  if (tel) return <a className="pd-link" href={`tel:${tel}`}>Call {name}</a>
  if (email) return <a className="pd-link" href={`mailto:${email}`}>Email {name}</a>
  return null
}

/** The short form, inside the summary above the letter. */
export function ApprovedSummary({ pv, company }: { pv: PortalView; company: PublicDocCompany | null | undefined }) {
  const after = afterApproval(pv, company)
  if (!after) return null
  const named = Boolean(pv.approved?.name || pv.approved?.date)
  return (
    <div className="pd-next">
      {named && <p className="pd-summary__fine">{after.title}</p>}
      <Pay pv={pv} label={after.payLabel} />
      <HowToPay instructions={after.instructions} ask={after.ask} />
      <Call company={company} name={pv.companyName} />
    </div>
  )
}

/** The full form, under the letter. */
export default function ApprovedNext({ pv, company }: { pv: PortalView; company: PublicDocCompany | null | undefined }) {
  const stepsId = useId()
  const after = afterApproval(pv, company)
  if (!after) return null
  return (
    <section className="pd-approved" aria-label="Approved">
      <p className="pd-approved__eyebrow">Proposal approved</p>
      <h2 className="pd-approved__title">{after.title}</h2>
      <p className="pd-approved__text">{after.text}</p>
      {after.due && <p className="pd-approved__due">{after.due}</p>}
      <Pay pv={pv} label={after.payLabel} />
      <HowToPay instructions={after.instructions} ask={after.ask} />
      {after.steps.length > 0 && (
        <div>
          <h3 className="pd-approved__steps-title" id={stepsId}>What happens next</h3>
          <ol className="pd-steps" aria-labelledby={stepsId}>
            {after.steps.map((step, i) => <li key={i}>{step}</li>)}
          </ol>
        </div>
      )}
      <Call company={company} name={pv.companyName} />
    </section>
  )
}
