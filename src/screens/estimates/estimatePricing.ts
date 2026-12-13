import { parseAmount } from '../../lib/amount.ts'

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

export function normalizeBid(raw: Record<string, unknown>) {
  const rows = Array.isArray(raw.line_items) ? raw.line_items : []
  const line_items = rows.map((row): CostLine => {
    const low = parseAmount(row?.rate_low)
    const high = parseAmount(row?.rate_high)
    return {
      name: words(row?.name) || words(row?.description),
      unit: words(row?.unit),
      notes: words(row?.notes),
      qty: parseAmount(row?.qty) ?? 0,
      rate_low: low ?? high ?? 0,
      rate_high: high ?? low ?? 0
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
  if (!lines.length || !Number.isFinite(target) || target < 0 || target >= 100) return null
  let low = 0
  let high = 0
  const weights: number[] = []
  for (const line of lines) {
    if (!line.name.trim() || !(line.qty > 0) || !(line.rate_low >= 0) ||
        !(line.rate_high > 0) || line.rate_low > line.rate_high) return null
    const min = Math.round(line.qty * line.rate_low * 100)
    const max = Math.round(line.qty * line.rate_high * 100)
    if (max <= 0) return null
    low += min
    high += max
    weights.push(basis === 'high' ? max : (min + max) / 2)
  }
  if (!Number.isSafeInteger(high) || !Number.isSafeInteger(low)) return null
  const cost = basis === 'high' ? high : (low + high) / 2
  const price = Math.ceil(cost / (100 - target))
  if (!Number.isSafeInteger(price * 100)) return null

  // Rounding cumulative allocations keeps all lines nonnegative and
  // guarantees that they add up to the price displayed in the builder.
  let allocated = 0
  let cumulative = 0
  const items = lines.map((line, i) => {
    cumulative += weights[i]
    const subtotal = Math.round((cumulative / cost) * price * 100)
    const cents = subtotal - allocated
    allocated = subtotal
    return { name: line.name, unit: line.unit, qty: line.qty, amount: cents / 100, rate: Math.round(cents / line.qty) / 100 }
  })
  return {
    low: low / 100, high: high / 100, cost: cost / 100, price, items,
    profit: price - cost / 100,
    highMargin: 100 - high / price
  }
}

// A spoken target belongs in the margin control, never the scope.
// Limit this to one explicit instruction within the slider's range.
export function splitVoiceNote(note: string) {
  const pattern = /\b(?:target (?:gross )?margin(?: of| at)?\s*([1-4]\d|50)\s*(?:%|percent\b)|(?:target )?([1-4]\d|50)\s*(?:%|percent)\s+(?:gross )?margin\b)/gi
  const matches = [...note.matchAll(pattern)]
  if (matches.length !== 1) return { text: note.trim(), target: null }
  const match = matches[0]
  return {
    text: note.replace(pattern, '').replace(/[, ]+[.]/g, '.').replace(/^[.,\s]+|[,\s]+$/g, '').trim(),
    target: Number(match[1] || match[2])
  }
}
