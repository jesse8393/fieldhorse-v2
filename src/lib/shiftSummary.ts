// The shifts waiting for approval, counted and added up once, for Today's
// Needs an answer row, the Timesheets line and each person's group on
// Timesheets (flows-ops-r3, nav-copy-r3). Today used to leave the flagged
// shift's hours out of its total while counting the shift, and Timesheets
// did the same on its page line but not in its groups, so a group could
// read more than the page. Every shift waiting is counted here with all of
// its hours and cost, and the line says how many are held and why.
//
// One word for a clocked stretch of work, shift, and one way to write how
// long it was, hours and minutes as 36:22, the way the rows, the crew clock
// and Edit times already write it.

export type ShiftForSummary = {
  minutes: number
  cost?: number | null
  flagged?: boolean
  invalid?: boolean
}

export type ShiftSummary = {
  count: number
  minutes: number
  /** Null when no shift carries a cost: the reader may not see pay. */
  cost: number | null
  flagged: number
  /** Zero length shifts that are not also flagged. */
  invalid: number
}

export function summarizeShifts(shifts: readonly ShiftForSummary[]): ShiftSummary {
  let minutes = 0
  let cost = 0
  let priced = false
  let flagged = 0
  let invalid = 0
  for (const shift of shifts) {
    minutes += Math.max(0, Math.round(Number(shift.minutes) || 0))
    const value = shift.cost == null ? NaN : Number(shift.cost)
    if (Number.isFinite(value)) {
      cost += value
      priced = true
    }
    if (shift.flagged) flagged += 1
    else if (shift.invalid) invalid += 1
  }
  return { count: shifts.length, minutes, cost: priced ? cost : null, flagged, invalid }
}

/** "1 shift", "4 shifts". */
export function shiftCount(count: number): string {
  return count === 1 ? '1 shift' : `${count} shifts`
}

/** Worked time as hours and minutes: 36:22, 0:45. */
export function workedTime(minutes: number): string {
  const total = Math.max(0, Math.round(Number(minutes) || 0))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/** Whole dollars, as the rows show cost: $1,018. */
export function wholeDollars(amount: number): string {
  return `$${Math.round(amount).toLocaleString('en-US')}`
}

/**
 * "36:22 total · $1,018 · 1 flagged": what Today and Timesheets both say
 * under the count. The cost is left out when there is none to show.
 */
export function shiftTotalsLine(summary: ShiftSummary, { cost = true }: { cost?: boolean } = {}): string {
  const parts = [`${workedTime(summary.minutes)} total`]
  if (cost && summary.cost != null && summary.cost > 0) parts.push(wholeDollars(summary.cost))
  if (summary.flagged > 0) parts.push(`${summary.flagged} flagged`)
  if (summary.invalid > 0) parts.push(`${summary.invalid} with no worked time`)
  return parts.join(' · ')
}
