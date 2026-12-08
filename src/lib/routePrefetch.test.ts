// Screens fetched ahead of need (UI and UX audit, states-2): the ones a
// crew opens at a job site are on the phone before the signal drops.
import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { OFF_DOCK_SCREENS, hasRouteChunk, isLoadingAhead, warmOffDockScreens, warmScreens } from './routePrefetch.ts'

function env(over: Partial<Parameters<typeof warmScreens>[0]> = {}) {
  return {
    enabled: true,
    online: () => true,
    saveData: () => false,
    idle: (run: () => void) => { queueMicrotask(run) },
    whenOnline: () => {},
    screens: [],
    ...over
  }
}

describe('warmScreens', () => {
  it('fetches each screen, one at a time and in order', async () => {
    const order: string[] = []
    let running = 0
    let most = 0
    const screen = (name: string) => async () => {
      running += 1
      most = Math.max(most, running)
      await Promise.resolve()
      order.push(name)
      running -= 1
    }
    await expect(warmScreens(env({ screens: [screen('jobs'), screen('job'), screen('schedule')] }))).resolves.toBe(3)
    expect(order).toEqual(['jobs', 'job', 'schedule'])
    expect(most).toBe(1)
    expect(isLoadingAhead()).toBe(false)
  })

  it('marks its imports as ahead of need while they run, so a failure never reloads the page', async () => {
    let seen = false
    await warmScreens(env({ screens: [async () => { seen = isLoadingAhead() }] }))
    expect(seen).toBe(true)
    expect(isLoadingAhead()).toBe(false)
  })

  it('stops at the first screen that fails', async () => {
    const later = vi.fn(async () => {})
    await expect(warmScreens(env({ screens: [async () => {}, async () => { throw new TypeError('Failed to fetch dynamically imported module') }, later] }))).resolves.toBe(1)
    expect(later).not.toHaveBeenCalled()
  })

  it('waits for the signal instead of failing every screen in a dead zone', async () => {
    let online = false
    let resume: (() => void) | null = null
    const screen = vi.fn(async () => {})
    const done = warmScreens(env({ online: () => online, whenOnline: (run) => { resume = run }, screens: [screen] }))
    await Promise.resolve()
    await Promise.resolve()
    expect(screen).not.toHaveBeenCalled()
    online = true
    resume!()
    await expect(done).resolves.toBe(1)
  })

  it('does nothing on the dev server or when the person asked to save data', async () => {
    const screen = vi.fn(async () => {})
    await expect(warmScreens(env({ enabled: false, screens: [screen] }))).resolves.toBe(0)
    await expect(warmScreens(env({ saveData: () => true, screens: [screen] }))).resolves.toBe(0)
    expect(screen).not.toHaveBeenCalled()
  })
})

describe('the field screens', () => {
  it('cover the job, its photos and tasks, the schedule, capture and the crew screen', () => {
    const source = readFileSync('src/lib/routePrefetch.ts', 'utf8')
    const list = source.slice(source.indexOf('export const FIELD_SCREENS'), source.indexOf('const WARM_AFTER_MS'))
    for (const file of ['screens/Work.tsx', 'screens/ContactDetail/index.tsx', 'screens/ContactDetail/tabs/Files.tsx', 'screens/ContactDetail/tabs/Details.tsx', 'screens/Schedule.tsx', 'screens/Capture.tsx', 'screens/Crew.tsx']) {
      expect(list).toContain(file)
    }
  })
})

// states-6: the first tap on the bell, Settings or Team waited on the
// screen's code with the old screen up. Their code comes ahead of need.
describe('warmOffDockScreens', () => {
  it('fetches the bell, Settings, Team and the other common screens off the dock', () => {
    const asked: string[] = []
    expect(warmOffDockScreens(() => true, { enabled: true, prefetch: (to) => { asked.push(to) } })).toBe(OFF_DOCK_SCREENS.length)
    expect(asked).toEqual(expect.arrayContaining(['/notifications', '/settings', '/team']))
    // Each is a screen whose code loads on demand, so the fetch does something.
    for (const path of OFF_DOCK_SCREENS) expect(hasRouteChunk(path), path).toBe(true)
  })

  it('leaves out a screen this person may not open', () => {
    const asked: string[] = []
    warmOffDockScreens((path) => path !== '/settings' && path !== '/team', { enabled: true, prefetch: (to) => { asked.push(to) } })
    expect(asked).not.toContain('/settings')
    expect(asked).not.toContain('/team')
    expect(asked).toContain('/notifications')
  })

  it('fetches Quick guides and Support for every role, since Today and the Inbox link to them', () => {
    const asked: string[] = []
    warmOffDockScreens(() => false, { enabled: true, prefetch: (to) => { asked.push(to) } })
    expect(asked).toEqual(['/learn', '/support'])
  })

  it('does nothing on the dev server', () => {
    const prefetch = vi.fn()
    expect(warmOffDockScreens(() => true, { enabled: false, prefetch })).toBe(0)
    expect(prefetch).not.toHaveBeenCalled()
  })
})
