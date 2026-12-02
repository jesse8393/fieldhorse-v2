import { ChevronLeft } from 'lucide-react'
import { Button, IconButton } from '../../components/fh'
import DataErrorState from '../../components/DataErrorState.tsx'
import './phone/job-phone.css'

// A job (or an old lead or quote link) that is not here any more, in the
// plain words the app's other missing records use (nav-copy-m1): Back,
// what happened, and one way to the list it belongs to. The job page and
// its More screen both show it. A read that failed is not proof the record
// is gone, so it offers Try again instead.

export default function RecordGone({ noun, listName, listPath, onBack, failed = false, onRetry }: {
  /** The record's word: job, lead or quote. */
  noun: string
  /** The list it belongs to, as named in the app: Jobs, Leads or Quotes. */
  listName: string
  listPath: string
  onBack: () => void
  /** The read failed, rather than finding nothing. */
  failed?: boolean
  onRetry?: () => void
}) {
  return (
    <div className="fhj-gone">
      <header className="fhj-gone__head">
        <IconButton aria-label="Back" icon={ChevronLeft} variant="plain" size={44} onClick={onBack} />
      </header>
      {failed ? (
        <DataErrorState
          title={`Couldn't load this ${noun}`}
          message="Check your connection and try again. Nothing was changed."
          actionLabel="Try again"
          onRetry={onRetry}
        />
      ) : (
        <>
          <h1 className="fhj-gone__title">This {noun} is not here any more</h1>
          <p className="fhj-gone__body">It may have been deleted. The {listName} list has the rest.</p>
          <Button variant="secondary" to={listPath}>Open {listName}</Button>
        </>
      )}
    </div>
  )
}
