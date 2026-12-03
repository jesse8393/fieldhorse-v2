// The amounts New invoice offers for a job (flows-ops-14, flows-sales-m3),
// so a deposit or a draw is one tap and never worked out by hand:
//
// * Deposit: what the job's payment terms ask for at approval, read by the
//   same rule the customer's page uses (quoteMoney), so the number matches
//   it to the cent. Offered while nothing has been invoiced on the job.
// * 10%, 25%, 50%: that share of the contract, split in cents the way the
//   payment terms are (splitByPercents).
// * Balance: everything on the contract that is not invoiced yet.
//
// No choice is ever more than what is left to invoice, and two choices
// that come to the same money show as one.

import { toCents, fromCents } from '../../lib/cents.ts'
import { splitByPercents } from '../../lib/paymentSchedule.ts'
import { quoteMoney } from '../../lib/quoteMoney.ts'

export type AmountChoice = {
  key: 'deposit' | 'p10' | 'p25' | 'p50' | 'balance'
  /** The words on the chip. */
  label: string
  /** Dollars the chip puts in the Amount field. */
  amount: number
  /** What the invoice is called when this amount is picked. */
  name: string
}

export type TermsDeposit = { amount: number; pct: number | null }

const SHARES = [10, 25, 50] as const

/**
 * The deposit a job's payment terms ask for, or null when they ask for
 * none. Blank terms mean the default schedule's first step, which only a
 * job made from a quote was ever shown, so only that job gets it.
 */
export function termsDeposit({ contractTotal, termsText, fromQuote }: {
  contractTotal: number | null
  termsText: string | null | undefined
  fromQuote: boolean
}): TermsDeposit | null {
  if (contractTotal == null || contractTotal <= 0) return null
  if (!String(termsText ?? '').trim() && !fromQuote) return null
  const { deposit } = quoteMoney({ items: [], changeOrders: [], contactAmount: contractTotal, termsText, companyName: null })
  if ((deposit.kind !== 'percent' && deposit.kind !== 'amount') || deposit.amount <= 0) return null
  return { amount: deposit.amount, pct: deposit.pct }
}

export function amountChoices({ contractTotal, uninvoiced, invoiceCount, deposit, jobTitle }: {
  /** The job's contract with approved change orders, or null when it has no price. */
  contractTotal: number | null
  /** What is left on the contract after every invoice that is not void. */
  uninvoiced: number
  /** How many invoices the job has that are not void. */
  invoiceCount: number
  deposit: TermsDeposit | null
  jobTitle: string
}): AmountChoice[] {
  const left = toCents(uninvoiced)
  if (contractTotal == null || contractTotal <= 0 || left <= 0) return []
  const capped = (dollars: number) => fromCents(Math.min(toCents(dollars), left))
  const installment = invoiceCount === 0 ? 'Deposit' : `Draw ${invoiceCount + 1}`

  const choices: AmountChoice[] = []
  if (deposit && invoiceCount === 0) {
    choices.push({ key: 'deposit', label: 'Deposit', amount: capped(deposit.amount), name: 'Deposit' })
  }
  for (const pct of SHARES) {
    const [share] = splitByPercents(contractTotal, [pct, 100 - pct])
    choices.push({ key: `p${pct}`, label: `${pct}%`, amount: capped(share), name: installment })
  }
  choices.push({ key: 'balance', label: 'Balance', amount: fromCents(left), name: invoiceCount > 0 ? 'Final balance' : jobTitle })

  // One chip per amount. The deposit and the balance say more than a
  // share that happens to match them, so they are the ones kept.
  const keep = new Map<number, AmountChoice>()
  for (const choice of [...choices].sort((a, b) => rank(a) - rank(b))) {
    const cents = toCents(choice.amount)
    if (cents > 0 && !keep.has(cents)) keep.set(cents, choice)
  }
  return choices.filter((choice) => keep.get(toCents(choice.amount)) === choice)
}

function rank(choice: AmountChoice): number {
  return choice.key === 'deposit' ? 0 : choice.key === 'balance' ? 1 : 2
}

/** The choice a new invoice for the job starts on: the deposit when it is owed first, else the balance. */
export function startingChoice(choices: AmountChoice[]): AmountChoice | null {
  return choices.find((c) => c.key === 'deposit') ?? choices.find((c) => c.key === 'balance') ?? null
}

/** An amount as the Amount field holds it: whole dollars bare, cents to two places, nothing for zero. */
export function amountText(dollars: number): string {
  if (!(dollars > 0)) return ''
  return Number.isInteger(dollars) ? String(dollars) : dollars.toFixed(2)
}
