import { describe, expect, it } from 'vitest'
import { directoryInsurance, insuranceDate, renewals, type InsuranceProfile } from './subInsurance.ts'

const now = new Date(2026, 2, 7, 23, 55)
const profile: InsuranceProfile = {
  name: 'Dana Roofing', phone: '(615) 555 0100', identity_key: null, insurance_expires_on: '2026-03-07'
}

describe('insurance dates in Subs', () => {
  it('treats today as expiring and includes the full 30 day window across a clock change', () => {
    expect(insuranceDate('2026-03-06', now)).toMatchObject({ days: -1, tone: 'bad' })
    expect(insuranceDate('2026-03-07', now)).toMatchObject({ days: 0, label: 'Expires today', tone: 'warn' })
    expect(insuranceDate('2026-03-08', now)).toMatchObject({ days: 1, label: 'Expires tomorrow' })
    expect(insuranceDate('2026-04-06', now)).toMatchObject({ days: 30, tone: 'warn' })
    expect(insuranceDate('2026-04-07', now)).toMatchObject({ days: 31, tone: 'neutral' })
  })

  it('never treats missing or malformed dates as active or expired', () => {
    for (const bad of [null, '', '2026-02-29', '2026-13-07', 'not a date']) {
      expect(insuranceDate(bad, now)).toBeNull()
    }
  })

  it('keeps saved identity after a phone edit and prefers it over an old phone match', () => {
    const dates = directoryInsurance([profile, {
      ...profile, phone: '6155550001', identity_key: '6155550100', insurance_expires_on: '2026-03-01'
    }], now)
    expect(dates.get('6155550100')?.days).toBe(-6)
    expect(dates.has('6155550001')).toBe(false)
    expect(directoryInsurance([profile], now).get('6155550100')?.days).toBe(0)
  })

  it('excludes ambiguous matches and unnamed profiles', () => {
    expect(directoryInsurance([profile, profile, { ...profile, phone: null, name: '' }], now).size).toBe(0)
  })

  it('orders expired first and excludes absent and distant dates', () => {
    const rows = ['2026-04-07', null, '2026-04-06', '2026-03-07', '2026-02-28'].map((value, i) => ({
      name: String(i), key: String(i), insurance: insuranceDate(value, now) ?? undefined
    }))
    expect(renewals(rows).map(row => row.insurance.days)).toEqual([-7, 0, 30])
    expect(rows[0].name).toBe('0')
  })
})
