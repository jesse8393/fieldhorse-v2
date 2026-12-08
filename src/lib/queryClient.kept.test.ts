// Tasks, Team and Timesheets keep their last read for no signal (keptRead).
// The line under the header says when that copy was read, as it does on
// every other screen (states-3 review).
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('./reportClientError.ts', () => ({ reportClientError: () => {} }))

import { onlineManager } from '@tanstack/react-query'
import { keptRead, keptSavedAt, queryClient } from './queryClient.ts'

const on = (pathname: string) => vi.stubGlobal('window', { location: { pathname } })

describe('the time a kept copy on show was read', () => {
  afterEach(() => {
    onlineManager.setOnline(true)
    vi.unstubAllGlobals()
  })

  it('is known on the screen that shows the copy, and only there', async () => {
    on('/tasks')
    const read = vi.fn().mockResolvedValue({ list: ['Order rebar'] })
    await keptRead(['probe', 'tasks'], read)
    // A read that landed: what is shown is fresh, not a saved copy.
    expect(keptSavedAt('/tasks')).toBeNull()
    const readAt = queryClient.getQueryState(['kept', 'probe', 'tasks'])!.dataUpdatedAt

    onlineManager.setOnline(false)
    expect(await keptRead(['probe', 'tasks'], read)).toEqual({ list: ['Order rebar'] })
    expect(keptSavedAt('/tasks')).toBe(readAt)
    expect(keptSavedAt('/team')).toBeNull()

    // The signal is back and the read lands: nothing saved is on show.
    onlineManager.setOnline(true)
    await keptRead(['probe', 'tasks'], read)
    expect(keptSavedAt('/tasks')).toBeNull()
  })

  it('is known when a read died for lack of signal and the copy stood in', async () => {
    on('/team')
    await keptRead(['probe', 'team'], () => Promise.resolve({ members: ['Luis Ortega'] }))
    const readAt = queryClient.getQueryState(['kept', 'probe', 'team'])!.dataUpdatedAt
    const died = await keptRead(['probe', 'team'], () => Promise.reject(new TypeError('Failed to fetch')))
    expect(died).toEqual({ members: ['Luis Ortega'] })
    expect(keptSavedAt('/team')).toBe(readAt)
  })

  it('is the oldest of the copies a screen shows', async () => {
    on('/timesheets')
    await keptRead(['probe', 'punches'], () => Promise.resolve({ punches: [] }))
    const first = queryClient.getQueryState(['kept', 'probe', 'punches'])!.dataUpdatedAt
    await new Promise((resolve) => setTimeout(resolve, 5))
    await keptRead(['probe', 'members'], () => Promise.resolve({ members: [] }))
    onlineManager.setOnline(false)
    await keptRead(['probe', 'members'], () => Promise.resolve({ members: [] }))
    await keptRead(['probe', 'punches'], () => Promise.resolve({ punches: [] }))
    expect(keptSavedAt('/timesheets')).toBe(first)
  })
})
