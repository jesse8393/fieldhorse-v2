// One tap dates under a date field (forms-12): Today, Tomorrow and Next
// week on a visit and a task, Tomorrow, In 3 days and Next week for a
// follow up, the chips Set follow up already offers. A tap puts that day
// in the field; the field still takes any other day. The chip whose day is
// in the field shows as picked.

import { cx } from '../../components/fh/cx.ts'
import { pickedDay, SOON_DATES, type DatePick } from './datePicks.ts'
import './new.css'

export default function DateChips({ label, picks = SOON_DATES, value, onPick, disabled, className }: {
  /** What the group is called to a screen reader, such as "Quick dates". */
  label: string
  picks?: readonly DatePick[]
  /** The day in the field now, as YYYY-MM-DD. */
  value: string
  onPick: (day: string) => void
  disabled?: boolean
  className?: string
}) {
  return (
    <div className={cx('fhnew-dates', className)} role="group" aria-label={label}>
      {picks.map((pick) => {
        const day = pickedDay(pick.days)
        const on = value === day
        return (
          <button key={pick.label} type="button" className={cx('fhnew-choice', on && 'is-on')} aria-pressed={on} disabled={disabled} onClick={() => onPick(day)}>
            {pick.label}
          </button>
        )
      })}
    </div>
  )
}
