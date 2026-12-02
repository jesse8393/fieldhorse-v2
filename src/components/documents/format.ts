// src/components/documents/format.ts
//
// Small formatting helpers used across document templates. Keeping them
// here (not in lib/) so document concerns stay co-located.

import { parseDateOnly } from '../../lib/dates.ts'
import { moneyCents } from '../../lib/format.ts'

// Every amount on a customer document prints dollars and cents, the way
// the PDF prints it: "$6,400.00 of $12,800.00 collected", never "$6,400"
// under "AMOUNT DUE $6,400.00" (formats-6). The cents option is kept so
// callers need no change; it no longer alters the output.
export function money(n: number | string | null | undefined, _options: { cents?: boolean } = {}) {
  return moneyCents(n)
}

/**
 * The contractor's insured line and license number from Settings as one
 * sentence, "Licensed and insured, license TN 74211", for under the company
 * name on a quote: on every template, on the customer's page and on the
 * PDF. Only the parts that are filled in are printed; '' when neither is.
 * A number typed with the word already ("License #74211", "Lic. 74211") is
 * printed as typed, so the word is never said twice.
 */
export function trustLine(company: { insured_text?: string | null; license_number?: string | null } | null | undefined): string {
  const insured = String(company?.insured_text ?? '').trim()
  const license = String(company?.license_number ?? '').trim()
  if (!license) return insured
  const named = /^lic/i.test(license)
  if (insured) return `${insured}, ${named ? license : `license ${license}`}`
  return named ? license : `License ${license}`
}

// Date-only columns (paid_on, due_at-as-date, warranty dates) must be
// parsed as LOCAL calendar dates, not UTC, otherwise a payment dated
// "2026-06-01" prints as "May 31" on the customer's invoice in every US
// timezone. parseDateOnly handles both bare dates and full timestamps.
//
// A timestamp (an issue date, a due date stored at the end of the company's
// day) prints in the company's time zone when the document knows it, so a
// customer on Eastern time reads the day the company set, the day the PDF
// and the app print, not the next one (formats-2). A bare date keeps its
// calendar day in any zone.
function documentDate(iso: string | Date | null | undefined, month: 'long' | 'short', timeZone?: string | null) {
  return zonedDocumentDate(iso, { month, day: 'numeric', year: 'numeric' }, timeZone)
}

/**
 * A document date in any layout (the estimate themes print "11/09/2026"),
 * with the same company zone rule as longDate and shortDate.
 */
export function zonedDocumentDate(iso: string | Date | null | undefined, options: Intl.DateTimeFormatOptions, timeZone?: string | null) {
  const d = parseDateOnly(iso)
  if (!d) return ''
  const bareDate = typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso)
  if (timeZone && !bareDate) {
    try {
      return d.toLocaleDateString(undefined, { ...options, timeZone })
    } catch {
      // An unknown zone name: print in the viewer's zone as before.
    }
  }
  return d.toLocaleDateString(undefined, options)
}

export function longDate(iso: string | Date | null | undefined, timeZone?: string | null) {
  return documentDate(iso, 'long', timeZone)
}

export function shortDate(iso: string | Date | null | undefined, timeZone?: string | null) {
  return documentDate(iso, 'short', timeZone)
}

/**
 * Format the city/state pair out of a free-form US address. Falls back
 * to the full address when only a single line is present.
 */
export function cityState(address: string | null | undefined) {
  const a = (address || '').trim()
  if (!a) return ''
  const parts = a.split(',').map((s) => s.trim()).filter(Boolean)
  return parts.length >= 2 ? parts.slice(-2).join(', ') : a
}
