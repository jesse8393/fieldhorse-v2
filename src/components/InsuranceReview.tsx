import { ChevronRight, ShieldAlert } from 'lucide-react'
import { Link } from 'react-router-dom'
import { renewals, type InsuranceRow } from '../lib/subInsurance.ts'
import './insurance-review.css'

export default function InsuranceReview({ rows, onRetry }: { rows: InsuranceRow[]; onRetry?: () => void }) {
  if (onRetry) {
    return <div className="fh-insurance"><button type="button" onClick={onRetry}>Insurance dates unavailable. Retry</button></div>
  }
  const due = renewals(rows)
  if (!due.length) return null
  const links = due.map(({ key, name, insurance }) => (
    <Link key={key} to={`/subs/${encodeURIComponent(key)}`}>
      <span>
        <strong>{name}</strong>
        <span className={insurance.days < 0 ? 'is-expired' : undefined}>
          {insurance.days < 0 ? 'Expired' : 'Expires'} {insurance.date}
          {insurance.days >= 0 && ` · ${insurance.days === 0 ? 'Today' : insurance.days === 1 ? 'Tomorrow' : insurance.days + ' days left'}`}
        </span>
      </span>
      <ChevronRight size={16} aria-hidden="true" />
    </Link>
  ))
  return (
    <section className="fh-insurance" aria-labelledby="fh-insurance-title">
      <h2 id="fh-insurance-title">
        <ShieldAlert size={18} aria-hidden="true" /> Insurance review <span>{due.length}</span>
      </h2>
      <p>Check renewal dates and update vendor profiles.</p>
      {links.slice(0, 2)}
      {links.length > 2 && (
        <details>
          <summary>View {links.length - 2} more</summary>
          {links.slice(2)}
        </details>
      )}
    </section>
  )
}
