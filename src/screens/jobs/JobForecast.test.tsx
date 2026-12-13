import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { blankForecast } from '../../lib/jobForecast.ts'
import JobForecast from './JobForecast.tsx'

describe('job money forecast panel', () => {
  const saved = { inputs: { ...blankForecast, materials: '450', budget: '900' }, recorded: 600 }
  function render(recorded: number, contract: number) {
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(saved) })
    return renderToStaticMarkup(<JobForecast storageKey="sample" contract={contract} recorded={recorded} />)
  }
  afterEach(() => vi.unstubAllGlobals())

  it('shows loss and cost overrun independently and recomputes after a price change', () => {
    const loss = render(600, 1000)
    expect(loss).toContain('Projected loss')
    expect(loss).toContain('$50.00')
    expect(loss).toContain('$150.00 over budget')
    expect(loss).toContain('Saved on this device')
    const profit = render(600, 1500)
    expect(profit).toContain('Projected profit')
    expect(profit).toContain('30.0%')
    expect(profit).toContain('$150.00 over budget')
  })

  it('withholds stale forecasts until remaining costs have been reviewed', () => {
    const markup = render(650, 1000)
    expect(markup).toContain('Review costs')
    expect(markup).toContain('Recorded costs changed from $600.00')
    expect(markup).not.toContain('Gross margin')
    expect(markup).not.toContain('over budget')
  })
})
