// The slide between screens (native-feel-25): which way a move slides, and
// that every move still happens where no slide can run.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Navigator } from 'react-router-dom'
import { slideWay, withScreenMotion } from './screenMotion.ts'

beforeEach(() => {
  vi.stubGlobal('window', { location: { pathname: '/jobs', href: 'http://127.0.0.1/jobs' }, setTimeout: () => 0 })
})
afterEach(() => vi.unstubAllGlobals())

describe('which way a move slides', () => {
  it('slides forward into another screen and back when Back says so', () => {
    expect(slideWay('/jobs/c-job1', false)).toBe('forward')
    expect(slideWay({ pathname: '/jobs/c-job1' }, false)).toBe('forward')
    expect(slideWay('/jobs', true)).toBeNull()
    expect(slideWay('/clients', true)).toBe('back')
  })
  it('does not slide for a tab or a filter on the same screen', () => {
    expect(slideWay('/jobs?stage=quotes', false)).toBeNull()
    expect(slideWay({ search: '?stage=quotes' }, false)).toBeNull()
  })
})

describe('the navigator with motion', () => {
  it('still makes every move where no slide can run', () => {
    const calls: string[] = []
    const router: Navigator = {
      createHref: () => '/x',
      go: (delta) => { calls.push(`go ${delta}`) },
      push: (to) => { calls.push(`push ${String(to)}`) },
      replace: (to) => { calls.push(`replace ${String(to)}`) }
    }
    const moving = withScreenMotion(router)
    moving.push('/jobs/c-job1')
    moving.replace('/jobs?stage=jobs')
    moving.go(-1)
    expect(calls).toEqual(['push /jobs/c-job1', 'replace /jobs?stage=jobs', 'go -1'])
    expect(moving.createHref('/a')).toBe('/x')
  })
})

describe('moves close together', () => {
  // A phone, with the API, whose slides wait a frame to make their move,
  // as a browser's do while it pictures the old screen.
  function phoneWithSlides() {
    const updates: (() => unknown)[] = []
    const skipped: number[] = []
    const done = Promise.resolve()
    vi.stubGlobal('window', {
      location: { pathname: '/jobs', href: 'http://127.0.0.1/jobs' },
      setTimeout: () => 0,
      clearTimeout: () => undefined,
      matchMedia: (media: string) => ({ matches: media.includes('max-width') }),
      addEventListener: () => undefined,
      removeEventListener: () => undefined
    })
    vi.stubGlobal('document', {
      visibilityState: 'visible',
      documentElement: { dataset: {} },
      getElementById: () => null,
      startViewTransition: (update: () => unknown) => {
        const at = updates.push(update) - 1
        return { skipTransition: () => { skipped.push(at) }, ready: done, updateCallbackDone: done, finished: done }
      }
    })
    return { updates, skipped }
  }

  it('lands them in the order they were asked for, each once', async () => {
    const { updates, skipped } = phoneWithSlides()
    const calls: string[] = []
    const router: Navigator = {
      createHref: () => '/x',
      go: (delta) => { calls.push(`go ${delta}`) },
      push: (to) => { calls.push(`push ${String(to)}`) },
      replace: (to) => { calls.push(`replace ${String(to)}`) }
    }
    const moving = withScreenMotion(router)
    moving.push('/jobs/c-job1')
    // The first slide still waits for its frame.
    expect(calls).toEqual([])
    // A move to the screen on show, asked for right after, lands after it.
    moving.push('/jobs')
    expect(calls).toEqual(['push /jobs/c-job1', 'push /jobs'])
    expect(skipped).toEqual([0])
    // The first slide's frame comes: its move is not made twice.
    await Promise.all(updates.map((update) => update()))
    expect(calls).toEqual(['push /jobs/c-job1', 'push /jobs'])
  })
})
