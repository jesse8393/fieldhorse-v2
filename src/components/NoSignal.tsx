import { WifiOff } from 'lucide-react'
import Button from './fh/Button.tsx'
import EmptyState from './fh/EmptyState.tsx'

// What a screen shows when the thing it needs is not on this device and
// there is no signal to fetch it: one line that says so, Try again and
// Back. It stands where the screen would, inside the shell, so the header
// and the dock stay. Never a pop up, never the browser's error page.

export type NoSignalProps = {
  /** What is missing, such as "This screen is not on the phone yet." */
  title: string
  /** What happens next, such as "It will open when the signal is back." */
  sub?: string
  /** Said after a try that found no signal still. */
  note?: string
  onRetry?: () => void
  /** A try is on its way. */
  retrying?: boolean
  onBack?: () => void
  testId?: string
}

/** "phone", "tablet" or "computer": what the person is holding, so the words are true. */
export function deviceWord(): 'phone' | 'tablet' | 'computer' {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'phone'
  if (window.matchMedia('(max-width: 599px)').matches) return 'phone'
  return window.matchMedia('(pointer: coarse)').matches ? 'tablet' : 'computer'
}

export default function NoSignal({ title, sub, note, onRetry, retrying = false, onBack, testId }: NoSignalProps) {
  return (
    <div className="fhc-nosignal" role="status" aria-live="polite" data-testid={testId}>
      <EmptyState
        icon={WifiOff}
        title={title}
        sub={sub}
        action={(onRetry || onBack) ? (
          <div className="fhc-nosignal__actions">
            {onRetry && <Button variant="secondary" size="md" loading={retrying} onClick={onRetry}>Try again</Button>}
            {onBack && <Button variant="quiet" size="md" onClick={onBack}>Back</Button>}
          </div>
        ) : undefined}
      />
      {note && <p className="fhc-nosignal__note">{note}</p>}
    </div>
  )
}
