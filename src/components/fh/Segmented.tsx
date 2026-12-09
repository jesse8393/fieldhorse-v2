import { useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { cx } from './cx.ts'
import { stepTo } from './selection.ts'

// Segmented (the one look kit, craft-phone-8): one pill control for two to
// four modes of one view or ways to sort it, such as Day, Week and Month,
// or Next step and Amount. For the views of a list or a record use Tabs.
// Nothing else draws a chosen option.
//
// A tray track, 44 tall, with the chosen option on a paper thumb edged in
// the strong edge (3 to 1 on the track in Day and Night), its words in
// ink; the others' words in the second ink on the track. The options share
// the width equally. It is a radio group: the arrow keys move the choice
// round the ends, Home and End go to the first and the last, and the
// chosen option is the group's one stop for the Tab key.

export type SegmentedOption = {
  id: string
  label: string
}

export type SegmentedProps = {
  /** What the options choose, for a screen reader: "Calendar view". */
  label: string
  /** Two to four. */
  options: SegmentedOption[]
  /** The id of the chosen option. */
  value: string
  onChange: (id: string) => void
  /** The width of its column, the options sharing it. */
  block?: boolean
  className?: string
}

export default function Segmented({ label, options, value, onChange, block = false, className }: SegmentedProps) {
  const group = useRef<HTMLDivElement>(null)
  const chosen = Math.max(0, options.findIndex((option) => option.id === value))

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const next = stepTo(event.key, chosen, options.length, { vertical: true })
    if (next === null) return
    event.preventDefault()
    onChange(options[next].id)
    group.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus()
  }

  return (
    <div
      ref={group}
      role="radiogroup"
      aria-label={label}
      className={cx('fhc-seg', block && 'fhc-seg--block', className)}
      onKeyDown={onKeyDown}
    >
      {options.map((option, index) => {
        const checked = index === chosen
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            className="fhc-seg__opt"
            onClick={() => onChange(option.id)}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
