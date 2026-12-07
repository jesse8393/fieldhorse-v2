// The drives logged against one job (fh_mileage rows with its contact_id),
// summed for the job's Expenses tab (flows-ops-x3). Log miles files a drive
// to a job, and the job used to show nothing of it.
//
// Each drive is priced at the IRS business rate for its own date, from the
// table Reports and Log miles read (lib/mileageRates), so the three always
// agree. That figure is the tax deduction: the drive is not part of the
// job's cost, which counts expenses, subcontractors and crew labor, and
// the line says so.

import { businessMileageRate } from '../../../lib/mileageRates.ts'
import { formatDate, parseDateOnly } from '../../../lib/dates.ts'

export type Drive = { miles?: number | string | null; drove_on?: string | null }

export type JobMiles = {
  drives: number
  miles: number
  /** Every drive at the IRS rate for its date; null when a date has no rate on file. */
  deduction: number | null
  /** The first and last day driven, as the dates on the screen read. */
  first: string
  last: string
}

/** The job's drives added up, or null when it has none. */
export function jobMiles(trips: Drive[] | null | undefined): JobMiles | null {
  let drives = 0
  let miles = 0
  let deduction: number | null = 0
  let first = ''
  let last = ''
  for (const trip of trips ?? []) {
    const distance = Number(trip.miles)
    if (!Number.isFinite(distance) || distance <= 0) continue
    drives++
    miles += distance
    const rate = businessMileageRate(trip.drove_on ?? null)
    if (rate == null) deduction = null
    else if (deduction != null) deduction += distance * rate
    const day = parseDateOnly(trip.drove_on ?? null) ? String(trip.drove_on) : ''
    if (day && (!first || day < first)) first = day
    if (day && (!last || day > last)) last = day
  }
  if (!drives) return null
  return {
    drives,
    miles: Math.round(miles * 10) / 10,
    deduction: deduction == null ? null : Math.round(deduction * 100) / 100,
    first,
    last
  }
}

/** "42 miles driven", "12.5 miles driven", "1 mile driven". */
export function milesTitle(m: JobMiles): string {
  return `${m.miles.toLocaleString('en-US', { maximumFractionDigits: 1 })} ${m.miles === 1 ? 'mile' : 'miles'} driven`
}

/**
 * The line under it: how many drives and when, then what the figure is.
 * "1 drive, Dec 1, 2026 · at the IRS rate, not in job cost".
 */
export function milesSubline(m: JobMiles): string {
  const from = formatDate(m.first)
  const to = formatDate(m.last)
  const when = !from ? '' : m.drives === 1 || from === to ? `, ${from}` : `, ${from} to ${to}`
  const what = m.deduction == null ? 'no IRS rate on file for every date, not in job cost' : 'at the IRS rate, not in job cost'
  return `${m.drives} ${m.drives === 1 ? 'drive' : 'drives'}${when} · ${what}`
}
