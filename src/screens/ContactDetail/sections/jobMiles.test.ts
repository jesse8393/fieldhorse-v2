import { describe, expect, it } from 'vitest'
import { jobMiles, milesSubline, milesTitle } from './jobMiles.ts'

// flows-ops-x3: the drives Log miles files to a job, on the job.
describe('the miles logged on a job', () => {
  it('prices a drive at the IRS rate for its date and says it is not job cost', () => {
    const m = jobMiles([{ miles: 42, drove_on: '2026-12-04' }])
    expect(m).toEqual({ drives: 1, miles: 42, deduction: 31.92, first: '2026-12-04', last: '2026-12-04' })
    expect(milesTitle(m!)).toBe('42 miles driven')
    expect(milesSubline(m!)).toBe('1 drive, Dec 4, 2026 · at the IRS rate, not in job cost')
  })

  it('adds several drives, each at its own rate, and names the days they span', () => {
    const m = jobMiles([
      { miles: '12.5', drove_on: '2026-06-30' },
      { miles: 10, drove_on: '2026-07-01' },
      { miles: 0, drove_on: '2026-07-02' }
    ])!
    // 12.5 at $0.725 and 10 at $0.76.
    expect(m.deduction).toBe(16.66)
    expect(m.drives).toBe(2)
    expect(milesTitle(m)).toBe('22.5 miles driven')
    expect(milesSubline(m)).toBe('2 drives, Jun 30, 2026 to Jul 1, 2026 · at the IRS rate, not in job cost')
  })

  it('leaves the dollars out when a date has no rate on file', () => {
    const m = jobMiles([{ miles: 1, drove_on: '2023-05-01' }])!
    expect(m.deduction).toBeNull()
    expect(milesTitle(m)).toBe('1 mile driven')
    expect(milesSubline(m)).toBe('1 drive, May 1, 2023 · no IRS rate on file for every date, not in job cost')
  })

  it('is nothing for a job with no drives', () => {
    expect(jobMiles([])).toBeNull()
    expect(jobMiles(null)).toBeNull()
  })
})
