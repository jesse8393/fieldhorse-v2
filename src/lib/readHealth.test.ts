// What the app knows about its reads (UI and UX audit, states-7).
import { describe, expect, it, vi } from 'vitest'
import { createReadHealth, FAILING_AFTER_MS, FAILING_LAPSE_MS, SLOW_AFTER_MS } from './readHealth.ts'

function setup() {
  let now = 1_000_000
  let tick: (() => void) | null = null
  const health = createReadHealth({
    now: () => now,
    setInterval: (run) => { tick = run; return 1 },
    clearInterval: () => { tick = null }
  })
  const changes: string[] = []
  health.subscribe(() => changes.push(health.get()))
  return {
    health,
    changes,
    /** Move the clock and let the ticker look, as it does a few times a second. */
    wait(ms: number) { now += ms; tick?.() },
    ticking: () => tick !== null
  }
}

describe('readHealth', () => {
  it('says nothing about a read that is answered in good time', () => {
    const { health, changes, wait, ticking } = setup()
    const id = health.started()
    wait(900)
    health.answered(id)
    expect(health.get()).toBe('ok')
    expect(changes).toEqual([])
    expect(ticking()).toBe(false)
  })

  it('calls a read slow once it has had no answer for a few seconds, and stops when it lands', () => {
    const { health, changes, wait } = setup()
    const id = health.started()
    wait(SLOW_AFTER_MS - 500)
    expect(health.get()).toBe('ok')
    wait(500)
    expect(health.get()).toBe('slow')
    health.answered(id)
    expect(health.get()).toBe('ok')
    expect(changes).toEqual(['slow', 'ok'])
  })

  it('does not call one dropped request a failure when the next try is answered', () => {
    const { health, changes, wait } = setup()
    // Three reads sent together each lose their first try.
    const first = [health.started(), health.started(), health.started()]
    first.forEach((id) => health.failed(id))
    expect(health.get()).toBe('ok')
    // The client library asks again a second later and is answered.
    wait(1000)
    const again = [health.started(), health.started(), health.started()]
    again.forEach((id) => health.answered(id))
    wait(2000)
    expect(health.get()).toBe('ok')
    expect(changes).toEqual([])
  })

  it('says reads are failing when they keep dying, within seconds, until one is answered', () => {
    const { health, changes, wait } = setup()
    health.failed(health.started())
    wait(1000)
    health.failed(health.started())
    expect(health.get()).toBe('ok')
    wait(FAILING_AFTER_MS - 1000)
    expect(health.get()).toBe('failing')
    // Still dying two seconds on.
    wait(2000)
    health.failed(health.started())
    expect(health.get()).toBe('failing')
    const recovered = vi.fn()
    health.onRecovered(recovered)
    health.answered(health.started())
    expect(health.get()).toBe('ok')
    expect(changes).toEqual(['failing', 'ok'])
    expect(recovered).toHaveBeenCalledTimes(1)
  })

  it('stops saying it is still trying once the app has stopped trying', () => {
    const { health, wait, ticking } = setup()
    health.failed(health.started())
    wait(FAILING_AFTER_MS)
    expect(health.get()).toBe('failing')
    const recovered = vi.fn()
    health.onRecovered(recovered)
    wait(FAILING_LAPSE_MS)
    expect(health.get()).toBe('ok')
    // Nothing was answered, so nothing recovered, and nothing is left to watch.
    expect(recovered).not.toHaveBeenCalled()
    expect(ticking()).toBe(false)
  })

  it('takes a cancelled read as no news about the signal', () => {
    const { health, wait } = setup()
    health.failed(health.started(), true)
    wait(FAILING_AFTER_MS + 500)
    expect(health.get()).toBe('ok')
  })

  it('a failing connection outranks a slow read', () => {
    const { health, wait } = setup()
    health.started()
    health.failed(health.started())
    wait(SLOW_AFTER_MS)
    expect(health.get()).toBe('failing')
  })
})
