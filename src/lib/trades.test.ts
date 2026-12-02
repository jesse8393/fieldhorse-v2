import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TRADES } from './trades.ts'
import { forecastWindow } from './todayView.ts'
import { assessWorkWindow } from './forecastAssessment.ts'

// Settings saves only the trades it knows, so a trade picked in
// onboarding that Settings does not list would be dropped on the next
// save there. Settings keeps its own list; this holds the two together.
describe('the trade list', () => {
  it('starts with the general choices and ends with Other', () => {
    expect(TRADES.slice(0, 3)).toEqual(['General contracting', 'Remodeling', 'Handyman'])
    expect(TRADES[TRADES.length - 1]).toBe('Other')
  })

  it('is known to Settings, every trade of it', () => {
    const source = fs.readFileSync(new URL('../screens/Settings.tsx', import.meta.url), 'utf8')
    const line = /const SERVICES = \[([^\]]*)\]/.exec(source)
    expect(line, 'Settings lists its trades in SERVICES').not.toBeNull()
    const known = [...line![1].matchAll(/'([^']+)'/g)].map((m) => m[1])
    expect(known).toEqual([...TRADES])
  })
})

// A storm: 42 mph wind, 0.6 inches of rain, 45°F, all day.
const HOURS = Array.from({ length: 24 }, (_, i) => `2026-12-01T${String(i).padStart(2, '0')}:00`)
const STORM = { temperature_2m: 45, precipitation: 0.6, wind_speed_10m: 42, relative_humidity_2m: 95, time: '2026-12-01T09:00', weather_code: 65 }
const STORM_DAY = {
  current: STORM,
  hourly: {
    time: HOURS,
    temperature_2m: HOURS.map(() => 45),
    precipitation: HOURS.map(() => 0.6),
    wind_speed_10m: HOURS.map(() => 42),
    relative_humidity_2m: HOURS.map(() => 95)
  }
}

// The general choices onboarding offers first read the general building
// rules, the same ones Today uses with no trade picked, so a general
// contractor is never told a storm is clear to work.
describe('the general trades and the weather', () => {
  for (const trade of ['General contracting', 'Remodeling', 'Handyman', 'Other']) {
    it(`${trade} stands down in a storm, on Today and on Schedule`, () => {
      expect(forecastWindow(STORM_DAY, [trade])?.label).toBe('Stand down all day')
      expect(forecastWindow(STORM_DAY, [trade])?.label).toBe(forecastWindow(STORM_DAY, [])?.label)
      const schedule = assessWorkWindow(STORM, [trade])
      expect(schedule.status).toBe('stop')
      expect(schedule.status).toBe(assessWorkWindow(STORM, []).status)
    })
  }
})
