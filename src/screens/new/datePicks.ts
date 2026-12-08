// The days the one tap date chips stand for (DateChips.tsx, forms-12).
// Nothing here draws anything, so it is tested without a browser.

import { addDaysYmd, todayYmd } from '../../lib/dates.ts'

export type DatePick = { days: number; label: string }

/** Today, Tomorrow and Next week, in calendar days from today. */
export const SOON_DATES: readonly DatePick[] = [
  { days: 0, label: 'Today' },
  { days: 1, label: 'Tomorrow' },
  { days: 7, label: 'Next week' }
]

/** The day a pick means, as a date field holds it (2026-12-08). */
export function pickedDay(days: number, now: Date = new Date()): string {
  return addDaysYmd(todayYmd(now), days) as string
}
