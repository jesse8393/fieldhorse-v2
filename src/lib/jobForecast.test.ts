import { afterEach, describe, expect, it, vi } from 'vitest'
import { blankForecast, forecastKey, projectFinish, readForecast, writeForecast } from './jobForecast.ts'
import { knownContractTotal } from './invoiceSettlement.ts'

const inputs = { ...blankForecast, labor: '4300', materials: '3000', subs: '1200', other: '500', budget: '16500' }

describe('job profit forecast', () => {
  it('counts approved changes and additional costs once, including committed costs already recorded', () => {
    const contract = knownContractTotal({
      amount: 18000,
      changeOrders: [{ status: 'approved', amount: 2000 }, { status: 'pending', amount: 10000 }]
    })
    expect(projectFinish(contract, 8000, inputs)).toEqual({
      remaining: 9000, total: 17000, profit: 3000, margin: 15, overBudget: 500
    })
  })

  it('uses cents for small overruns, losses and exact budget matches', () => {
    const small = { ...blankForecast, spent: '0', materials: '.10', labor: '0.20', budget: '0.30' }
    expect(projectFinish(.3, 0, small)).toMatchObject({ profit: 0, overBudget: 0, margin: 0 })
    expect(projectFinish(.3, .01, small)).toMatchObject({ profit: -.01, overBudget: .01 })
    expect(projectFinish(.3, .01, small)?.margin).toBeCloseTo(-3.333)
    expect(projectFinish(1, 0, { ...small, budget: '10' })?.overBudget).toBe(-9.7)
  })

  it('supports explicit completion but never infers an estimate from untouched fields', () => {
    expect(projectFinish(80, 50, blankForecast)).toBeNull()
    expect(projectFinish(80, 50, { ...blankForecast, budget: '25' })).toBeNull()
    expect(projectFinish(80, 50, { ...blankForecast, other: '0' })).toEqual({
      total: 50, remaining: 0, profit: 30, margin: 37.5, overBudget: null
    })
  })

  it('distinguishes missing cost and price from a profitable job', () => {
    expect(projectFinish(1200, null, { ...blankForecast, spent: '0', materials: '0' })).toMatchObject({ profit: null, margin: null })
    expect(projectFinish(null, 8000, inputs)).toMatchObject({ total: 17000, profit: null, margin: null, overBudget: 500 })
    expect(projectFinish(0, 20, inputs)?.margin).toBeNull()
    expect(projectFinish(12000, null, inputs)).toBeNull()
    expect(projectFinish(12000, 0, inputs)).toBeNull()
    expect(projectFinish(12000, null, { ...inputs, spent: '0' })).toMatchObject({ profit: 3000, margin: 25 })
  })

  it('replaces estimated prior spending once actual job costs arrive', () => {
    const untracked = { ...inputs, spent: '1200' }
    expect(projectFinish(12000, null, untracked)?.profit).toBe(1800)
    expect(projectFinish(12000, 1300, untracked)?.profit).toBe(1700)
  })

  it.each(['-1', '1e9', '.', '12.345', 'NaN', 'Infinity', '1234567890123'])('rejects malformed or unsafe money %s', value => {
    expect(projectFinish(2000, 1000, { ...inputs, other: value })).toBeNull()
    expect(projectFinish(2000, 1000, { ...inputs, budget: value })).toBeNull()
  })
})

describe('private job forecast storage', () => {
  const key = forecastKey('me', 'acme', 'job')
  const data = { inputs, recorded: 8000 }
  afterEach(() => vi.unstubAllGlobals())

  it('isolates by viewer, workspace and job and allows removal', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      setItem: store.set.bind(store), getItem: store.get.bind(store), removeItem: store.delete.bind(store)
    })
    expect(writeForecast(key, data)).toBe(true)
    expect(readForecast(key).saved).toEqual(data)
    expect(readForecast(forecastKey('other', 'acme', 'job')).saved).toBeNull()
    expect(readForecast(forecastKey('me', 'other', 'job')).saved).toBeNull()
    expect(readForecast(forecastKey('me', 'acme', 'other')).saved).toBeNull()
    expect(writeForecast(key, null)).toBe(true)
    expect(readForecast(key).saved).toBeNull()
  })

  it('rejects damaged records and reports unavailable storage', () => {
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ ...data, inputs: { labor: '12' } }) })
    expect(readForecast(key).saved).toBeNull()
    expect(readForecast(key).error).toBeTruthy()
    vi.stubGlobal('localStorage', undefined)
    expect(readForecast(key).error).toBeTruthy()
    expect(writeForecast(key, data)).toBe(false)
    expect(writeForecast(key, null)).toBe(false)
  })
})
