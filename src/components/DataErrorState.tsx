import { useSyncExternalStore } from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { kindSentence, plainError } from '../lib/serviceErrors.ts'
import { lastReadProblem } from '../lib/readProblem.ts'

// The one error state for a read that failed (UI and UX audit, states-16):
// one look, one button name, Try again, and a sentence that names the
// kind of failure (no signal, our side, a sign in that ran out, a role
// that may not read it) instead of blaming the connection for all of
// them. Pass the error when the screen holds it; otherwise the kind of the
// last failed table read is used (lib/readProblem.ts). A screen's own
// sentence stays when it says something more than "check your connection".

type DataErrorStateProps = {
  title?: string
  message?: string
  /** The failure itself, when the screen holds it, to word the sentence. */
  error?: unknown
  actionLabel?: string
  onRetry?: () => void
  compact?: boolean
  className?: string
}

const NEUTRAL = 'Try again in a moment.'
// Nothing answered, yet the phone says it has a signal. The line under the
// header then says "Can't reach Fieldhorse", so the card names the same
// cause, not a lost signal (states-r2 review). With no signal at all it
// says so, as before.
const NO_SIGNAL = kindSentence('offline')
const UNREACHABLE = "Can't reach Fieldhorse right now. Try again in a moment."

function oneCause(said: string, phoneOnline: boolean): string {
  return said === NO_SIGNAL && phoneOnline ? UNREACHABLE : said
}

// What the phone says of its signal, kept current, so the card changes its
// words when the signal goes or comes back, as the line above it does.
const phoneSaysOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false
function hearSignal(listener: () => void): () => void {
  window.addEventListener('online', listener)
  window.addEventListener('offline', listener)
  return () => {
    window.removeEventListener('online', listener)
    window.removeEventListener('offline', listener)
  }
}
// A sentence that only guesses at the signal, which the kind can replace.
const GUESSES_SIGNAL = /check your connection|couldn.t reach|could not reach/i

const plain = (text: string) => text.replace(/^Could not\b/, "Couldn't").replace(/[.\s]+$/, '').toLowerCase()

function sentence(heading: string, message: string | undefined, error: unknown): string {
  if (error != null) return plainError(error, message || NEUTRAL)
  // An empty sentence on purpose (the title says it all).
  if (message === '') return ''
  const known = kindSentence(lastReadProblem())
  // A sentence that only says the title again says nothing.
  if (!message || plain(message) === plain(heading)) return known || NEUTRAL
  return known && GUESSES_SIGNAL.test(message) ? known : message
}

export default function DataErrorState({
  title = "Couldn't load this view",
  message,
  error,
  actionLabel = 'Try again',
  onRetry,
  compact = false,
  className = '',
}: DataErrorStateProps) {
  // Titles read one way across the app.
  const heading = title.replace(/^Could not\b/, "Couldn't")
  const phoneOnline = useSyncExternalStore(hearSignal, phoneSaysOnline, phoneSaysOnline)
  const said = oneCause(sentence(heading, message, error), phoneOnline)
  return (
    <div
      className={`fh-data-error${compact ? ' fh-data-error--compact' : ''}${className ? ` ${className}` : ''}`}
      role="alert"
    >
      <span className="fh-data-error__icon" aria-hidden="true">
        <AlertTriangle size={compact ? 15 : 18} />
      </span>
      <div className="fh-data-error__body">
        <strong>{heading}</strong>
        {said && <span>{said}</span>}
      </div>
      {onRetry && actionLabel.trim() && (
        <button type="button" className="fh-data-error__retry" onClick={onRetry}>
          <RefreshCw size={13} aria-hidden="true" />
          <span>{actionLabel}</span>
        </button>
      )}
    </div>
  )
}
