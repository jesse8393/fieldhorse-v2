import { describe, expect, it } from 'vitest'
import { pageTitle, screenName } from './pageTitle.ts'
import { CREW_HOME, DOCK_LEFT, FORECAST, MENU_ITEMS, SIDEBAR_MORE, dockRight, sidebarPrimary } from './navItems.ts'

describe('page titles', () => {
  it('names each screen, then the app', () => {
    expect(pageTitle('/')).toBe('Today · Fieldhorse')
    expect(pageTitle('/quotes')).toBe('Quotes · Fieldhorse')
    expect(pageTitle('/quotes/q-1')).toBe('Quote · Fieldhorse')
    expect(pageTitle('/quotes/q-1/terms')).toBe('Scope and terms · Fieldhorse')
    expect(pageTitle('/jobs/new')).toBe('New job · Fieldhorse')
    expect(pageTitle('/invoices/i-1/payment')).toBe('Collect payment · Fieldhorse')
    expect(pageTitle('/clients/cl-1/statement')).toBe('Customer statement · Fieldhorse')
  })

  it('keeps list and record screens apart', () => {
    const names = ['/jobs', '/jobs/c-1', '/leads', '/leads/l-1', '/quotes', '/quotes/q-1', '/invoices', '/invoices/i-1', '/clients', '/clients/cl-1'].map(screenName)
    expect(new Set(names).size).toBe(names.length)
  })

  // nav-copy-15: the not found page has a title of its own.
  it('ignores a trailing slash and names a page that is not there', () => {
    expect(screenName('/schedule/')).toBe('Schedule')
    expect(screenName('/no-such-screen')).toBeNull()
    expect(pageTitle('/no-such-screen')).toBe('Page not found · Fieldhorse')
  })

  // nav-copy-15: one name per screen. Every screen the menu, the bar or
  // the dock opens is titled as its entry is labelled. Notes is left out:
  // the menu's Field reports against Notes is the owner's naming call.
  it('titles each menu, bar and dock screen with its entry\'s label', () => {
    const entries = [...MENU_ITEMS, ...sidebarPrimary(true), ...SIDEBAR_MORE.flatMap((g) => g.items), ...DOCK_LEFT, ...dockRight(true), CREW_HOME, FORECAST]
    const off = [...new Map(entries.map((it) => [it.to, it])).values()]
      .filter((it) => it.to !== '/notes')
      .filter((it) => screenName(it.to) !== it.label)
      .map((it) => `${it.to} is titled ${screenName(it.to)}, its entry reads ${it.label}`)
    expect(off).toEqual([])
  })
})
