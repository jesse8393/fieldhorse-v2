import type { ReactNode } from 'react'
import { cx } from './cx.ts'

// The head of a section on a screen (the one look kit, craft-phone-10):
// the title in the section step of the type scale (20 / 600), an optional
// trailing action, and one room above and below it (--fh-section-above
// and --fh-section-below), none above when it opens its column.
//
// It sits in the screen's content column and takes that column's left
// edge; it adds no gutter of its own.
//
//   <SectionHead title="Open tasks" action={<Button size="mini">Add</Button>} />
//
// One action at most: a mini button or a quiet link. Its row is 44 tall
// with an action or without, so the rhythm is the same on every screen.

export type SectionHeadProps = {
  title: ReactNode
  /** One trailing action: a mini button or a quiet link. */
  action?: ReactNode
  /** The heading level, h2 unless the section sits under another. */
  as?: 'h2' | 'h3'
  /** The heading's id, for a section labelled by it (aria-labelledby). */
  id?: string
  className?: string
}

export default function SectionHead({ title, action, as: Heading = 'h2', id, className }: SectionHeadProps) {
  return (
    <div className={cx('fhc-sectionhead', className)}>
      <Heading id={id} className="fhc-sectionhead__title">{title}</Heading>
      {action != null && action !== false && <div className="fhc-sectionhead__action">{action}</div>}
    </div>
  )
}
