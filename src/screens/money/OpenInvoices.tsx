import { ArrowUpRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { MoneyView } from '../../lib/moneyView.ts'
import { sumCents, toCents } from '../../lib/cents.ts'
import { moneyCents } from '../../lib/format.ts'
import { useFitWidth } from '../../lib/useFitWidth.ts'
import type { MoneyActivity } from './useMoneyPanel.ts'

const choices = [
  ['overview', 'Overview'], ['overdue', 'Overdue'], ['dueSoon', 'Due soon'], ['paid', 'Paid']
] as const

/** Both layouts use the same rows for the filtered total and its drilldown. */
export function activityGroup(view: MoneyView | null, activity: MoneyActivity) {
  if (!view || activity === 'overview') return null
  const rows = view[activity]
  const count = rows.length
  const note = activity === 'paid' ? 'Last 10 days' : `${count} ${count === 1 ? 'invoice' : 'invoices'}`
  return {
    id: activity === 'dueSoon' ? 'due-soon' : activity,
    title: activity === 'paid' ? 'Paid' : activity === 'dueSoon' ? 'Due soon' : 'Overdue',
    note,
    rows,
    remind: activity === 'overdue'
  }
}

/** Only issued bills still owed count toward Open invoices. The summary
 * links to the invoice list, while each filter shows its own records below. */
export default function OpenInvoices({ view, to, onOpen, activity, setActivity }: {
  view: MoneyView
  to: string
  onOpen: () => void
  activity: MoneyActivity
  setActivity: (next: MoneyActivity) => void
}) {
  const late = sumCents(view.overdue, row => row.amount)
  const amount = moneyCents(activity === 'overview' ? view.outstanding
    : view[activity].reduce((sum, row) => sum + row.amount, 0))
  const fit = useFitWidth<HTMLSpanElement>(activity + amount)
  const label = activity === 'paid' ? 'Payments in the last 10 days'
    : activity === 'dueSoon' ? 'Due today or within 7 days' : 'Past due'
  return (
    <>
      <div className="fh-money-switch" role="group" aria-label="Money activity">
        {choices.map(([key, name]) => (
          <button type="button" key={key} aria-pressed={activity === key} onClick={() => setActivity(key)}>{name}</button>
        ))}
      </div>
      {activity === 'overview' ? (
        <Link className="fh-open-bills" to={to} onClick={onOpen}>
          <span className="fh-open-bills__label">Open invoices <ArrowUpRight size={18} aria-hidden="true" /></span>
          <span className="fh-open-bills__amount" ref={fit}>{amount}</span>
          {late > 0 && <span className="fh-open-bills__late">{late === toCents(view.outstanding) ? (view.overdue.length === 1 ? '1 overdue invoice' : 'All invoices overdue') : moneyCents(late / 100) + ' overdue'}</span>}
        </Link>
      ) : (
        <div className="fh-open-bills" role="status">
          <span className="fh-open-bills__label">{label}</span>
          <span className="fh-open-bills__amount" ref={fit}>{amount}</span>
          {!view[activity].length && <span className="fh-money-empty">
            {activity === 'paid' ? 'No payments in this period.' : activity === 'overdue' ? 'No overdue invoices.' : 'No invoices due soon.'}
          </span>}
        </div>
      )}
    </>
  )
}
