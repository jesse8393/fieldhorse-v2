import { fromCents, sumCents, toCents } from './cents.ts'

export const remainingFields = ['materials', 'labor', 'subs', 'other'] as const
export type ForecastInputs = Record<'budget' | 'spent' | typeof remainingFields[number], string>
export const blankForecast: ForecastInputs = { budget: '', spent: '', materials: '', labor: '', subs: '', other: '' }

// Blank cost categories contribute nothing. A blank budget means no comparison.
export function validForecastAmount(value: string): boolean {
  return value === '' || /^(?:\d{1,12}(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)
}

function validInputs(input: ForecastInputs) {
  return Object.keys(blankForecast).every(key => {
    const amount = input[key as keyof ForecastInputs]
    return typeof amount === 'string' && validForecastAmount(amount)
  }) && remainingFields.some(key => input[key] !== '')
}

// Recorded cost already includes crew labor, committed sub rates and logged
// expenses. Subtract only additional costs from the approved contract.
// Receipts from customers and outstanding invoices never change job profit.
export function projectFinish(contract: number | null, recorded: number | null, input: ForecastInputs) {
  if (!validInputs(input) || (recorded != null && !Number.isFinite(recorded))) return null
  // No cost on file can mean a new job or expenses that have yet to be
  // logged. Require a starting figure (including an explicit zero).
  const booked = toCents(recorded)
  if (booked <= 0 && input.spent === '') return null
  const starting = booked > 0 ? booked : toCents(input.spent)
  const remaining = sumCents(remainingFields, key => input[key])
  const total = starting + remaining
  const price = toCents(contract)
  const budget = input.budget === '' ? null : toCents(input.budget)
  // No entered cost should look like a confirmed 100% margin.
  const profit = price > 0 && total > 0 ? price - total : null
  return {
    remaining: fromCents(remaining),
    total: fromCents(total),
    profit: profit == null ? null : fromCents(profit),
    margin: profit == null ? null : profit / price * 100,
    overBudget: budget == null ? null : fromCents(total - budget)
  }
}

export type SavedForecast = { inputs: ForecastInputs; recorded: number | null }

export function forecastKey(userId: string, orgId: string | null, jobId: string) {
  return 'fh:jobForecast:v1:' + JSON.stringify([userId, orgId, jobId])
}

export function readForecast(key: string): { saved: SavedForecast | null; error: string } {
  try {
    const raw = localStorage.getItem(key)
    if (raw == null) return { saved: null, error: '' }
    const saved = JSON.parse(raw)
    if (saved?.inputs && validInputs(saved.inputs) && (saved.recorded === null || Number.isFinite(saved.recorded))) {
      return { saved, error: '' }
    }
  } catch { /* Browser storage blocked or malformed. Keep the calculator available. */ }
  return { saved: null, error: 'Could not read saved estimates.' }
}

export function writeForecast(key: string, value: SavedForecast | null): boolean {
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value))
    else localStorage.removeItem(key)
    return true
  } catch {
    return false
  }
}
