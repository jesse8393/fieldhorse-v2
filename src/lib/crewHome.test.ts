import { describe, expect, it } from 'vitest'
import { clockJobOptions, crewVisit, defaultClockJob, visitIsOver } from './crewHome.ts'

// Tuesday 1 December 2026, Central time (UTC minus 6).
const at = (hour: number, minute = 0) => new Date(Date.UTC(2026, 11, 1, hour + 6, minute))

const MORNING = crewVisit({
  id: 's-am', contact_id: 'c-avery', title: 'Pour driveway, crew A', description: null,
  start_at: at(7).toISOString(), end_at: at(11, 30).toISOString(),
  fh_contacts: { name: 'Marisol Avery', stage: 'job', address: '1408 Willow Bend Dr, Broken Arrow, OK', job_title: 'Driveway tear out and repour' },
})
const AFTERNOON = crewVisit({
  id: 's-pm', contact_id: 'c-oak', title: 'Walk the lot with the facilities team', description: null,
  start_at: at(16, 30).toISOString(), end_at: at(17, 15).toISOString(),
  fh_contacts: [{ name: 'Oak Hollow Community Church', stage: 'job', address: '3300 S Memorial Dr, Tulsa, OK', job_title: null }],
})
const NO_JOB = crewVisit({ id: 's-yard', contact_id: null, title: 'Load the trailer', description: null, start_at: at(6).toISOString(), end_at: at(6, 30).toISOString() })

describe('crewVisit', () => {
  it('reads the customer and address from the embedded job, as Today does', () => {
    expect(MORNING).toMatchObject({ clientName: 'Marisol Avery', address: '1408 Willow Bend Dr, Broken Arrow, OK', title: 'Pour driveway, crew A' })
    expect(AFTERNOON.clientName).toBe('Oak Hollow Community Church')
    expect(NO_JOB).toMatchObject({ clientName: null, address: null })
  })
})

describe('defaultClockJob (flows-ops-m4)', () => {
  const day = [NO_JOB, MORNING, AFTERNOON]
  it('starts on the visit under way', () => {
    expect(defaultClockJob(day, at(17).getTime())).toBe('c-oak')
    expect(defaultClockJob(day, at(9).getTime())).toBe('c-avery')
  })
  it('between visits, starts on the next one', () => {
    expect(defaultClockJob(day, at(13).getTime())).toBe('c-oak')
    expect(defaultClockJob(day, at(5).getTime())).toBe('c-avery')
  })
  it('after the day, starts on the one that ended last', () => {
    expect(defaultClockJob(day, at(19).getTime())).toBe('c-oak')
  })
  it('is no specific job when no visit has a job', () => {
    expect(defaultClockJob([NO_JOB], at(9).getTime())).toBe('')
    expect(defaultClockJob([], at(9).getTime())).toBe('')
  })
})

describe('clockJobOptions', () => {
  it('names each job once, the customer then what happens there', () => {
    const again = { ...MORNING, id: 's-am-2', title: 'Strip the forms' }
    expect(clockJobOptions([MORNING, AFTERNOON, again, NO_JOB])).toEqual([
      { id: 'c-avery', label: 'Marisol Avery · Pour driveway, crew A' },
      { id: 'c-oak', label: 'Oak Hollow Community Church · Walk the lot with the facilities team' },
    ])
  })
})

describe('visitIsOver', () => {
  it('is over once it ends, or once it starts when it has no end', () => {
    expect(visitIsOver(MORNING, at(11, 29).getTime())).toBe(false)
    expect(visitIsOver(MORNING, at(11, 30).getTime())).toBe(true)
    expect(visitIsOver({ startAt: at(8).toISOString(), endAt: null }, at(8).getTime())).toBe(true)
  })
})
