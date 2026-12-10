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
