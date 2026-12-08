// src/components/public/QuoteSummary.tsx
//
// The first thing a customer sees above a letter paper quote on /p/:token:
// who it is from, the job, the total, what is due to start, and one link,
// Review and approve, that jumps down to the approval card. The letter
// templates put the total a screen or more down and the approval three or
// four screens down, so without this a phone's first screen asked for
// nothing.
//
// Once the quote is approved the link gives way to what comes next: who
// approved, the way to pay the deposit and who to call (ApprovedNext.tsx).
//
// Every figure and sentence comes from lib/portalView.ts, the same view
// the phone first Fieldhorse theme draws, so the two never disagree about
// the total or the deposit.

import { useState } from 'react'
import { depositNote, type PortalView, type PublicDocCompany } from '../../lib/portalView.ts'
import { money } from '../documents/format.ts'
import DocumentLogo from '../documents/DocumentLogo.tsx'
import { useFitWidth } from '../../lib/useFitWidth.ts'
import { ApprovedSummary } from './ApprovedNext.tsx'
import type { ApprovalJump } from './useApprovalJump.ts'
import './customer-page.css'

// Who the quote is from: the contractor's logo when one is on file, named
// for a screen reader, else the name in text. The logo leads the card, and
// the letter under it does not repeat it (first-impression-x2). A logo that
// does not load gives way to the name.
function From({ pv }: { pv: PortalView }) {
  const [failed, setFailed] = useState<string | null>(null)
  if (pv.logoUrl && failed !== pv.logoUrl) {
    return <DocumentLogo className="pd-summary__logo" src={pv.logoUrl} alt={pv.companyName} onError={() => setFailed(pv.logoUrl)} />
  }
  return <span>{pv.companyName}</span>
}

/** Where the quote stands for the customer, when it is not simply waiting on them. */
export type SummaryStanding = { label: string; good?: boolean } | null

export default function QuoteSummary({ pv, company, job, address, standing = null, jump = null }: {
  pv: PortalView
  /** The contractor, for the payment details and the call link once approved. */
  company?: PublicDocCompany | null
  /** The job the quote is for. */
  job: string
  address?: string | null
  standing?: SummaryStanding
  /** Set while the quote can be approved on this page. */
  jump?: ApprovalJump | null
}) {
  const note = depositNote(pv)
  // One line, never broken inside the number: a total too wide for a
  // narrow phone is scaled down to fit (the --fh-fit factor).
  const totalText = money(pv.total, { cents: true })
  const totalRef = useFitWidth<HTMLParagraphElement>(totalText)
  const validity = pv.validUntil && !pv.closed && !pv.approved
    ? `${pv.expired ? 'Expired' : 'Valid until'} ${pv.validUntil}`
    : ''
  return (
    <section className="pd-summary" aria-label="Summary">
      <div>
        <p className="pd-summary__from">
          <From pv={pv} />
          {standing && <span className={standing.good ? 'pd-chip pd-chip--good' : 'pd-chip'}>{standing.label}</span>}
        </p>
        <h1 className="pd-summary__job">{job}</h1>
        {address && <p className="pd-summary__where">{address}</p>}
      </div>
      <div className="pd-summary__side">
        <div className="pd-summary__money">
          <p className="pd-summary__label">Total</p>
          <p className="pd-summary__total" ref={totalRef}>{totalText}</p>
          {note && <p className="pd-summary__note">{note}</p>}
          {validity && <p className="pd-summary__fine">{validity}</p>}
        </div>
        {jump && jump.state !== 'none' && (
          <a className="pd-button pd-jump" href={`#${jump.targetId}`} data-state={jump.state} onClick={jump.onJump}>
            Review and approve
          </a>
        )}
        {pv.approved && <ApprovedSummary pv={pv} company={company} />}
      </div>
    </section>
  )
}
