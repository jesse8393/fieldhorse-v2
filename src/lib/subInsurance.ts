import { formatDate, parseDateOnly, todayYmd } from './dates.ts'
import { subIdentityKey, UNTITLED_SUB_KEY } from './subIdentity.ts'
import type { Database } from './database.types.ts'

export type InsuranceProfile = Pick<Database['public']['Tables']['fh_sub_profiles']['Row'],
  'name' | 'phone' | 'identity_key' | 'insurance_expires_on'>

export type InsuranceDate = {
  label: string
  tone: 'bad' | 'warn' | 'neutral'
  days: number
  date: string
}

// Expiration dates run through local midnight. Rounding the difference
// between calendar midnights keeps a clock change from adding a day.
export function insuranceDate(value: string | null, now: Date): InsuranceDate | null {
  const date = parseDateOnly(value)
  if (!date || todayYmd(date) !== value) return null
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const days = Math.round((date.getTime() - today.getTime()) / 86_400_000)
  const label = days < 0 ? 'Expired' : days === 0 ? 'Expires today' : days === 1 ? 'Expires tomorrow'
    : days <= 30 ? `Due in ${days} days` : 'On file'
  return { days, label, date: formatDate(date), tone: days < 0 ? 'bad' : days <= 30 ? 'warn' : 'neutral' }
}

// Profiles created from a directory entry retain that key across phone
// edits. Older records need a unique normalized match. Never infer a
// policy from a similar name or give one to an unnamed vendor.
export function directoryInsurance(profiles: InsuranceProfile[], now: Date) {
  const stable = new Map<string, InsuranceProfile | null>()
  const legacy = new Map<string, InsuranceProfile | null>()
  for (const profile of profiles) {
    const saved = profile.identity_key?.trim().toLowerCase()
    const key = saved || subIdentityKey(profile)
    if (key === UNTITLED_SUB_KEY) continue
    const index = saved ? stable : legacy
    index.set(key, index.has(key) ? null : profile)
  }
  const dates = new Map<string, InsuranceDate>()
  for (const [key, profile] of new Map([...legacy, ...stable])) {
    const date = insuranceDate(profile?.insurance_expires_on ?? null, now)
    if (date) dates.set(key, date)
  }
  return dates
}

export type InsuranceRow = { name: string; key: string; insurance?: InsuranceDate }
export function renewals(rows: InsuranceRow[]) {
  return rows
    .filter((row): row is InsuranceRow & { insurance: InsuranceDate } => !!row.insurance && row.insurance.days <= 30)
    .sort((a, b) => a.insurance.days - b.insurance.days || a.name.localeCompare(b.name))
}
