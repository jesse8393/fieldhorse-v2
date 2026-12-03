import { describe, expect, it } from 'vitest'
import { isPublicPage, isRecordScreen, pageTitle, publicPageName, recordName, screenName } from './pageTitle.ts'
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
    expect(pageTitle('/waiting')).toBe('Waits for you · Fieldhorse')
    expect(pageTitle('/waiting/run-1')).toBe('Waits for you · Fieldhorse')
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

// a11y-14: a record's name leads its title once it has loaded, and the
// pages outside the shell name themselves from their heading.
describe('titles of their own', () => {
  it('leads with a record\'s name once its heading shows it', () => {
    expect(pageTitle('/jobs/c-1', 'Slab + trench')).toBe('Slab + trench · Job · Fieldhorse')
    expect(['/jobs/c-1', '/quotes/q-1', '/clients/cl-1', '/leads/l-1', '/invoices/i-1'].every(isRecordScreen)).toBe(true)
    expect(['/jobs', '/jobs/new', '/jobs/c-1/more', '/clients/merge', '/invoices/new'].some(isRecordScreen)).toBe(false)
    expect(recordName('  Progress  draw 1 ', 'Invoice')).toBe('Progress draw 1')
    expect(recordName('Invoice', 'Invoice')).toBeNull()
    expect(recordName('', 'Job')).toBeNull()
    expect(recordName('Slab + trench', 'Job', true)).toBeNull()
  })

  it('names a public page from its heading, and leaves a customer\'s link alone', () => {
    expect(['/', '/login', '/reset-password', '/privacy', '/terms', '/support', '/learn', '/onboarding', '/invite/t-1'].every(isPublicPage)).toBe(true)
    expect(['/p/t-1', '/jobs', '/design'].some(isPublicPage)).toBe(false)
    expect(publicPageName('/reset-password', 'Reset your password.')).toBe('Reset your password')
    expect(publicPageName('/learn', 'Small steps. A confident start.')).toBe('Quick guides')
    // The welcome page's heading is a slogan: the tab says what the app is.
    expect(publicPageName('/', 'Good work. Less busywork.')).toBe('Field operations for contractors')
    expect(publicPageName('/invite/t-1', 'Loading…')).toBe('Loading…')
    expect(publicPageName('/login', '  ')).toBeNull()
  })
})
