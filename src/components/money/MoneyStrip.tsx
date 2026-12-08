// One strip for a job's or a customer's money (flows-ops-8): Contract,
// Invoiced, Paid and Balance, in that order, then the parts of the balance
// in a line under them: what sent invoices ask for, what is not invoiced
// yet and, when it applies, what is overdue. The job page's money line
// already reads these words, so the strip is that line (JobMoneyLine), not
// a second drawing of it. The figures come from jobMoneyFigures or
// customerMoneyFigures (lib/moneyView.ts), so every screen that shows
// them agrees to the cent.

import JobMoneyLine, { type MoneyLineItem } from '../../screens/ContactDetail/phone/JobMoneyLine.tsx'
import { moneyCents } from '../../lib/format.ts'
import type { MoneyFigures } from '../../lib/moneyView.ts'
import './money-strip.css'

type Figure = 'contract' | 'invoiced' | 'paid' | 'balance'

const WORDS: [Figure, string][] = [
  ['contract', 'Contract'],
  ['invoiced', 'Invoiced'],
  ['paid', 'Paid'],
  ['balance', 'Balance']
]

/** The parts of the balance, as the line under the strip says them. */
export function balanceParts(f: MoneyFigures): { text: string; overdue?: boolean }[] {
  const parts: { text: string; overdue?: boolean }[] = []
  if (f.due > 0.005) parts.push({ text: `${moneyCents(f.due)} due on invoices` })
  if (f.notInvoiced > 0.005) parts.push({ text: `${moneyCents(f.notInvoiced)} not invoiced yet` })
  if (f.overdue > 0.005) parts.push({ text: `${moneyCents(f.overdue)} overdue`, overdue: true })
  return parts
}

export default function MoneyStrip({ figures, invoicesRead = true, label = 'Money on this job', onOpen, className }: {
  /** Null while the figures are still being read: the strip holds its place. */
  figures: MoneyFigures | null
  /**
   * False while the invoices are still being read, or when the read failed:
   * Contract, Paid and Balance come from the job and its payments, so they
   * show, but Invoiced and the parts of the balance hold their place rather
   * than read as nothing invoiced.
   */
  invoicesRead?: boolean
  /** What the strip is the money of, for a screen reader. */
  label?: string
  /** A figure that opens the section behind it. */
  onOpen?: Partial<Record<Figure, () => void>>
  className?: string
}) {
  const items: MoneyLineItem[] = WORDS.map(([key, word]) => ({
    label: word,
    value: figures && (invoicesRead || key !== 'invoiced') ? moneyCents(figures[key]) : null,
    onOpen: onOpen?.[key]
  }))
  const parts = figures && invoicesRead ? balanceParts(figures) : []
  return (
    <div className={`fh-moneystrip${className ? ` ${className}` : ''}`}>
      <JobMoneyLine items={items} label={label} />
      {parts.length > 0 && (
        <p className="fh-moneystrip__parts">
          {parts.map((part) => (
            <span key={part.text} className={part.overdue ? 'is-overdue' : undefined}>{part.text}</span>
          ))}
        </p>
      )}
    </div>
  )
}
