import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

// Phone formatter, render-time only. Store raw digits in the DB so
// search + sms/tel: links keep working; format for display only. The one
// formatter for every screen, customer document and PDF (formats-10).
//   "5551234567"      -> "(555) 123-4567"
//   "+15551234567"    -> "(555) 123-4567", the same number, the same way
//   "555 1234567"     -> "(555) 123-4567"
//   anything else     -> returned unchanged
export function formatPhone(raw: string | null | undefined): string {
  if (!raw) return ''
  const s = String(raw).trim()
  const digits = s.replace(/\D/g, '')
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`
  }
  if (digits.length === 11 && digits.startsWith('1')) {
    return `(${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`
  }
  return s
}

// What a phone field takes (forms-15): digits with the usual marks between
// them, a plus only at the start, and an extension at the end, such as
// "615 555 0142 x12". Seven to fifteen digits before the extension. Words
// ("call after 5") belong in a notes field, not in the number a Call or
// Message link is built from. An empty field is fine: phone is optional.
export function isPhoneNumber(raw: string | null | undefined): boolean {
  const s = String(raw ?? '').trim()
  if (!s) return true
  const parts = /^(\+?[\d\s().\-/]+?)(?:\s*(?:x|ext\.?|extension)\s*\d{1,6})?$/i.exec(s)
  if (!parts) return false
  const digits = parts[1].replace(/\D/g, '').length
  return digits >= 7 && digits <= 15
}
