// One row in the invoice screen's list of actions (flows-ops-12,
// craft-phone-18): a title, a line under it and a chevron, drawn with the
// same markup and classes as the fh Row, so it looks like the rows on the
// quote screen. It is its own small component because an action row needs
// three things a plain Row does not have:
//
// * its name is the title alone ("Resend") and the line under it is its
//   description, so a screen reader hears both and the name stays short;
// * it can be busy while an email, a PDF or a link is on its way: it
//   keeps focus, says so (aria-busy) and ignores taps until that is done;
// * it can carry a tooltip;
// * it can be armed by a first tap that asks for a second (lib/secondTap):
//   its name is then the question alone ("Tap again to email ..."), which
//   is what the confirm says aloud.
//
// With `to` it is a link to a screen; with `onClick` it is a button.

import { useId, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { Icon } from '../../components/fh'

type Props = {
  title: string
  /** What the title slot shows, when it is laid out rather than one line (ArmedEmail); the name stays `title`. */
  label?: ReactNode
  /** The line under the title: what the tap does, or what it is doing now. */
  sub?: string
  to?: string
  onClick?: () => void
  disabled?: boolean
  /** An email, a PDF or a link is on its way. */
  busy?: boolean
  tooltip?: string
  /** The id of a line elsewhere on the screen that says why the row waits. */
  describedBy?: string
  /** Waiting for the second tap; the title is the question. */
  armed?: boolean
}

export default function ActionRow({ title, label, sub, to, onClick, disabled = false, busy = false, tooltip, describedBy, armed = false }: Props) {
  const id = useId()
  const titleId = `${id}-title`
  const subId = `${id}-sub`
  const description = [sub ? subId : '', describedBy || ''].filter(Boolean).join(' ') || undefined
  const body = (
    <>
      <span className="fhc-row__body">
        <span className="fhc-row__title" id={titleId}>{label ?? title}</span>
        {sub && <span className="fhc-row__sub" id={subId}>{sub}</span>}
      </span>
      <span className="fhc-row__end">
        <Icon icon={ChevronRight} size={18} className="fhinv-chevron" />
      </span>
    </>
  )
  const shared = {
    className: 'fhc-row__main is-interactive',
    // Armed, the name is the question in one line (aria-label below): the
    // laid out title would read with gaps between its pieces.
    'aria-labelledby': armed ? undefined : titleId,
    'aria-describedby': description,
    title: tooltip
  }
  return (
    <li className="fhc-row">
      {to !== undefined ? (
        // A link that waits has no address and says it is disabled.
        disabled
          ? <a role="link" aria-disabled="true" {...shared}>{body}</a>
          : <Link to={to} {...shared}>{body}</Link>
      ) : (
        <button
          type="button"
          {...shared}
          disabled={disabled}
          aria-busy={busy ? true : undefined}
          aria-disabled={busy ? true : undefined}
          aria-label={armed ? title : undefined}
          onClick={() => { if (!busy) onClick?.() }}
        >
          {body}
        </button>
      )}
    </li>
  )
}
