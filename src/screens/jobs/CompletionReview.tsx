import { Link } from 'react-router-dom'
import { ChevronDown, ClipboardCheck } from 'lucide-react'
import Icon from '../../components/fh/Icon.tsx'
import type { Database } from '../../lib/database.types.ts'
import { formatDate } from '../../lib/dates.ts'
import { moneyExact } from '../../lib/format.ts'
import { signoffOnRecord } from '../../lib/closeoutSignoff.ts'

type Snapshot = Pick<Database['public']['Tables']['fh_closeouts']['Row'],
  'closed_at' | 'warranty_months' | 'warranty_start_date' | 'signoff_method' |
  'signoff_name' | 'final_amount' | 'paid_at_close' | 'final_photo_count' | 'notes'>

type ReviewProps = {
  home: string
  saved: Snapshot | null
  methods: { id: string; label: string }[]
}

// Certificate actions read the saved closeout, even when the fields on
// screen have been edited. Keep that snapshot separate from live job tabs.
export default function CompletionReview({ home, saved, methods }: ReviewProps) {
  const approval = signoffOnRecord(saved)
  const method = methods.find(m => m.id === approval.method)?.label
  const months = saved?.warranty_months || 0
  const starts = formatDate(saved?.warranty_start_date)
  return (
    <details className="fhja-review">
      <summary>
        <Icon icon={ClipboardCheck} />
        <span>Review completion package</span>
        <Icon icon={ChevronDown} size={18} />
      </summary>
      {saved && (
        <>
          <p>Certificates use saved details. Save edits before sharing.</p>
          <dl>
            {saved.closed_at && <div><dt>Completed</dt><dd>{formatDate(saved.closed_at)}</dd></div>}
            <div><dt>Approval</dt><dd>{[method, approval.name].filter(Boolean).join(' · ') || 'Not recorded'}</dd></div>
            <div><dt>Warranty coverage</dt><dd>{months > 0 ? months + (months === 1 ? ' month' : ' months') + (starts ? ' from ' + starts : '') : 'No express warranty'}</dd></div>
            {saved.final_amount != null && <div><dt>Contract at close</dt><dd>{moneyExact(saved.final_amount)}</dd></div>}
            {saved.paid_at_close != null && <div><dt>Paid at close</dt><dd>{moneyExact(saved.paid_at_close)}</dd></div>}
            {saved.notes?.trim() && <div><dt>Certificate note</dt><dd>{saved.notes.trim()}</dd></div>}
          </dl>
        </>
      )}
      <p>Job records stay separate from your certificate.</p>
      <nav aria-label="Review job records">
        <Link to={home + '?tab=files'}>Job photos</Link>
        <Link to={home + '?tab=selections'}>Selections</Link>
        <Link to={home + '?tab=documents'}>Documents</Link>
      </nav>
      {saved?.final_photo_count != null && <p>{saved.final_photo_count} {saved.final_photo_count === 1 ? 'photo' : 'photos'} at close</p>}
    </details>
  )
}
