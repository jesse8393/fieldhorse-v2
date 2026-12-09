// The words on a send to a customer that waits for its second tap
// (flows-ops-x2): "Tap again to email" on one line and the address under
// it. A long address breaks only after the @, between the name and the
// domain, and a domain too wide for a whole line only after a dot, so a
// narrow phone never splits a word or leaves "org" on a line of its own.
//
// The pieces are laid out as blocks, so a control that shows them names
// itself with armedEmailWords (its aria-label), the same words in one line.

import { Fragment } from 'react'
import './armed-email.css'

/** The question as one line: the armed control's name. */
export function armedEmailWords(email: string): string {
  return `Tap again to email ${email}`
}

export default function ArmedEmail({ email }: { email: string }) {
  const at = email.lastIndexOf('@')
  const name = at >= 0 ? email.slice(0, at + 1) : ''
  const labels = (at >= 0 ? email.slice(at + 1) : email).split('.')
  return (
    <span className="fh-armed-email">
      <span className="fh-armed-email__ask">Tap again to email</span>
      <span className="fh-armed-email__to">
        {name}
        {name && <wbr />}
        <span className="fh-armed-email__domain">
          {labels.map((label, i) => (
            <Fragment key={i}>
              {label}
              {i < labels.length - 1 && <>.<wbr /></>}
            </Fragment>
          ))}
        </span>
      </span>
    </span>
  )
}
