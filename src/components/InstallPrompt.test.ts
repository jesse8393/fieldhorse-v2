import { describe, expect, it } from 'vitest'
import { DAYS_BEFORE_OFFER, installOfferAllowed, noteDayOfUse } from './InstallPrompt.tsx'

describe('installOfferAllowed', () => {
  it('never inside the phone app, which is installed and has no Share button', () => {
    expect(installOfferAllowed({ native: true, pathname: '/', daysUsed: 30 })).toBe(false)
  })

  it('never over a form: create and edit screens, the quote editor, Import', () => {
    for (const pathname of ['/quotes/new', '/leads/new', '/jobs/new', '/quotes/q-1', '/jobs/c-1', '/import', '/settings']) {
      expect(installOfferAllowed({ native: false, pathname, daysUsed: DAYS_BEFORE_OFFER }), pathname).toBe(false)
    }
  })

  it('on Today once the app has been used on three days', () => {
    expect(installOfferAllowed({ native: false, pathname: '/', daysUsed: 1 })).toBe(false)
    expect(installOfferAllowed({ native: false, pathname: '/', daysUsed: 2 })).toBe(false)
    expect(installOfferAllowed({ native: false, pathname: '/', daysUsed: 3 })).toBe(true)
  })
})

describe('noteDayOfUse', () => {
  const on = (iso: string) => new Date(`${iso}T09:00:00`)

  it('counts a day once, however often the app is opened on it', () => {
    let saved: string | null = null
    for (let i = 0; i < 4; i += 1) saved = JSON.stringify(noteDayOfUse(saved, on('2026-12-02')).days)
    expect(noteDayOfUse(saved, on('2026-12-02')).count).toBe(1)
  })

  it('adds a new day and keeps only the last three', () => {
    expect(noteDayOfUse(JSON.stringify(['2026-11-20']), on('2026-12-02'))).toEqual({ days: ['2026-11-20', '2026-12-02'], count: 2 })
    expect(noteDayOfUse(JSON.stringify(['2026-11-01', '2026-11-20', '2026-11-29']), on('2026-12-02')))
      .toEqual({ days: ['2026-11-20', '2026-11-29', '2026-12-02'], count: 3 })
  })

  it('starts over from anything it cannot read', () => {
    expect(noteDayOfUse('not json', on('2026-12-02')).count).toBe(1)
    expect(noteDayOfUse(JSON.stringify({ days: 9 }), on('2026-12-02')).count).toBe(1)
    expect(noteDayOfUse(JSON.stringify([7, '2026-12-01']), on('2026-12-02')).days).toEqual(['2026-12-01', '2026-12-02'])
  })
})
