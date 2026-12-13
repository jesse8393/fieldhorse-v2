import { lineTotal, roundCents } from '../../lib/quoteMoney.ts'

export type CostLine = {
  name: string
  qty: number
  unit: string
  rate_low: number
  rate_high: number
  notes: string
}

export type CostBasis = 'midpoint' | 'high'

function words(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

function phrases(value: unknown) {
  return Array.isArray(value) ? value.map(words).filter(Boolean) : []
}

// Reject ranges and malformed numbers instead of taking the first number
// in an explanation as a cost. Keep formatted dollar amounts from templates.
function costNumber(value: unknown): number {
  if (typeof value === 'number') return value
  const text = words(value).replace(/^(?:USD\s*|\$\s*)/i, '')
  if (!/^(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)$/.test(text)) return NaN
  return Number(text.replace(/,/g, ''))
}

export function normalizeBid(raw: Record<string, unknown>) {
  const rows = Array.isArray(raw.line_items) ? raw.line_items : []
  const line_items = rows.map((row): CostLine => {
    return {
      name: words(row?.name) || words(row?.description),
      unit: words(row?.unit),
      notes: words(row?.notes),
      qty: costNumber(row?.qty),
      rate_low: costNumber(row?.rate_low ?? row?.rate_high),
      rate_high: costNumber(row?.rate_high ?? row?.rate_low)
    }
  })
  return {
    summary: words(raw.summary),
    assumptions: phrases(raw.assumptions),
    risks: phrases(raw.risks),
    line_items
  }
}

// Price only the work shown on screen. Model totals can include unlisted
// allowances or simply be wrong. Keep rounding in cents until the final
// customer price, which rounds up to a whole dollar to preserve the target.
export function priceWork(lines: CostLine[], target: number, basis: CostBasis) {
  if (!Array.isArray(lines) || !lines.length || !Number.isInteger(target) || target < 0 || target >= 100 ||
      (basis !== 'midpoint' && basis !== 'high')) return null
  let low = 0
  let high = 0
  const weights: number[] = []
  for (const line of lines) {
    if (!words(line?.name) || ![line.qty, line.rate_low, line.rate_high].every(Number.isFinite) ||
        !(line.qty > 0) || !(line.rate_low >= 0) ||
        !(line.rate_high > 0) || line.rate_low > line.rate_high) return null
    const min = Math.round(lineTotal(line.qty, line.rate_low) * 100)
    const max = Math.round(lineTotal(line.qty, line.rate_high) * 100)
    if (max <= 0) return null
    low += min
    high += max
    weights.push(basis === 'high' ? max : Math.round((min + max) / 2))
  }
  if (!Number.isSafeInteger(high) || !Number.isSafeInteger(low)) return null
  const cost = weights.reduce((sum, cents) => sum + cents, 0)
  const price = Math.ceil(cost / (100 - target))
  if (!Number.isSafeInteger(price * 100)) return null

  // Rounding cumulative allocations keeps all lines nonnegative and
  // guarantees that they add up to the price displayed in the builder.
  let allocated = 0
  let cumulative = 0
  const items = lines.map((line, i) => {
    cumulative += weights[i]
    const numerator = BigInt(cumulative) * BigInt(price * 100)
    const subtotal = Number((2n * numerator + BigInt(cost)) / (2n * BigInt(cost)))
    const cents = subtotal - allocated
    allocated = subtotal
    return { name: line.name, unit: line.unit, qty: line.qty, amount: cents / 100, rate: roundCents((cents / 100) / line.qty) }
  })
  if (items.some(item => item.amount <= 0 || !Number.isFinite(item.rate) || item.rate <= 0)) return null
  return {
    low: low / 100, high: high / 100, cost: cost / 100, price, items,
    profit: (price * 100 - cost) / 100,
    highMargin: 100 - high / price
  }
}

// A spoken target belongs in the margin control, never the scope.
// Limit this to one explicit instruction within the slider's range.
export function splitVoiceNote(note: string) {
  const pattern = /\b(?:target (?:gross )?margin(?: of| at)?\s*([1-4]\d|50)\s*(?:%|percent\b)|(?:target )?([1-4]\d|50)\s*(?:%|percent)\s+(?:gross )?margin\b)/gi
  const matches = [...note.matchAll(pattern)]
  if (matches.length !== 1 || /\d[.,]\d+\s*(?:%|percent)/i.test(note)) return { text: note.trim(), target: null }
  const match = matches[0]
  return {
    text: note.replace(pattern, '').replace(/[, ]+[.]/g, '.').replace(/^[.,\s]+|[,\s]+$/g, '').trim(),
    target: Number(match[1] || match[2])
  }
}
