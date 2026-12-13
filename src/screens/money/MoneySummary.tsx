import { ChevronDown } from 'lucide-react'
import { VaultCard, formatMoney } from '../../components/fh'
import { marginPercent } from '../../lib/format.ts'
import { sumCents, toCents } from '../../lib/cents.ts'
import type { MoneyView } from '../../lib/moneyView.ts'

function Week({ title, data }: { title: string; data: MoneyView['outlook']['thisWeek'] }) {
  return <div>
    <dt>{title}<small>{data.eligible ? `${data.tracked} of ${data.eligible} with price and costs` : 'No completed jobs'}</small></dt>
    <dd>{data.profit != null ? formatMoney(data.profit) : data.eligible ? 'Missing price or costs' : null}</dd>
  </div>
}

export default function MoneySummary({ view, month }: { view: MoneyView; month: string }) {
  const { outlook, monthToDate, dueThisWeek, collectedThisWeek } = view
  const late = sumCents(view.overdue, row => row.amount)
  const onlyOverdue = late > 0 && late === toCents(dueThisWeek)
  const sameMonth = monthToDate === collectedThisWeek && monthToDate > 0
  return <>
    <VaultCard
      tone="paper"
      label="Collected this week"
      amount={collectedThisWeek}
      facts={[
        ...(!onlyOverdue ? [{ label: 'Due by Saturday', hint: late ? 'Includes overdue invoices' : undefined, value: dueThisWeek }] : []),
        ...(!sameMonth ? [{ label: month + ' so far', value: monthToDate }] : []),
        { label: 'Tracked margin', value: view.marginPct == null ? 'None yet' : marginPercent(view.marginPct) }
      ]}
    />
    <details className="fh-money-plan">
      <summary>Cash and weekly profit <ChevronDown size={18} aria-hidden="true" /></summary>
      <dl>
        {onlyOverdue && <div><dt>New bills due by Saturday</dt><dd>{formatMoney(0)}</dd></div>}
        {sameMonth && <div><dt>{month} so far</dt><dd>{formatMoney(monthToDate)}</dd></div>}
        <div><dt>Due today through day 7</dt><dd>{formatMoney(outlook.throughDaySeven)}</dd></div>
        <div><dt>Due in 8 to 30 days</dt><dd>{formatMoney(outlook.daysEightToThirty)}</dd></div>
      </dl>
      <p>Scheduled receipts exclude overdue bills. Payment dates can change.</p>
      <h3>Profit on completed jobs</h3>
      <dl>
        <Week title="This week" data={outlook.thisWeek} />
        <Week title="Last week" data={outlook.lastWeek} />
      </dl>
      <p>Work counts when completed, even before payment. Profit uses approved contract value less recorded costs. All time margin weights priced jobs by contract value. {view.marginNote}.</p>
    </details>
  </>
}
