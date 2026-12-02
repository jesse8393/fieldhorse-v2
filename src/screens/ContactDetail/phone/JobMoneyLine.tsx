import { useFitWidth } from '../../../lib/useFitWidth.ts'
import { hapticTap } from '../../../lib/haptics.ts'
import './job-phone.css'

// The job's money on one line under its title (flows-ops-10): contract,
// invoiced, paid and balance, each a tap into the section that explains
// it. For money roles only; the parent leaves it out for field roles. The
// figures are the ones the Contract balance section works from
// (contractTotals), so the line and the section always agree. Each figure
// scales down to stay whole in its cell on a narrow phone.

export type MoneyLineItem = {
  label: string
  /** The amount as printed, or null while it is still being read. */
  value: string | null
  /** Opens the section behind the figure; left out when this viewer has no such section. */
  onOpen?: () => void
}

export default function JobMoneyLine({ items }: { items: MoneyLineItem[] }) {
  return (
    <ul className="fhj-moneyline" aria-label="Money on this job">
      {items.map((item) => <MoneyCell key={item.label} item={item} />)}
    </ul>
  )
}

function MoneyCell({ item }: { item: MoneyLineItem }) {
  const valueRef = useFitWidth<HTMLSpanElement>(item.value ?? '')
  const body = (
    <>
      <span className="fhj-moneyline__label">{item.label}</span>
      {item.value == null
        ? <span className="fhj-moneyline__value is-loading" aria-label="Loading" />
        : <span className="fhj-moneyline__value" ref={valueRef}>{item.value}</span>}
    </>
  )
  return (
    <li>
      {item.onOpen ? (
        <button type="button" className="fhj-moneyline__cell" onClick={() => { hapticTap(); item.onOpen?.() }}>{body}</button>
      ) : (
        <span className="fhj-moneyline__cell">{body}</span>
      )}
    </li>
  )
}
