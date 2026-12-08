import { describe, expect, it } from 'vitest'
import { COMMANDS, SCREENS, matchPlaces, placeAllowed, placesFor, type PlaceAccess } from './searchPlaces.ts'
import { HELP_ITEMS, MENU_GROUPS, MENU_ITEMS, SIDEBAR_MORE, SIDEBAR_PRIMARY, WAITING, menuGroups } from './navItems.ts'
import { ORG_ROLES, canViewRoute, type OrgRole } from './permissions.ts'

const owner: PlaceAccess = { role: 'owner', pending: false, isPartner: false, engineEnabled: false }
const crew: PlaceAccess = { ...owner, role: 'crew' }
const labels = (list: { label: string }[]) => list.map((p) => p.label)

describe('search places (nav-copy-7)', () => {
  it('names every screen of the menus as the menus do', () => {
    // Settings sits above the menu's groups, in none of them (nav-copy-3).
    const menu = [...SIDEBAR_PRIMARY, ...SIDEBAR_MORE.flatMap((g) => g.items), ...MENU_GROUPS.flatMap((g) => g.items), ...MENU_ITEMS]
    for (const item of menu) {
      expect(SCREENS.find((s) => s.to === item.to)?.label).toBe(item.label)
    }
    expect(new Set(SCREENS.map((s) => s.to)).size).toBe(SCREENS.length)
  })

  it('finds a screen and a command by what is typed', () => {
    const { commands, screens } = placesFor(owner)
    const all = [...commands, ...screens]
    expect(labels(matchPlaces('settings', all))).toEqual(['Settings'])
    expect(labels(matchPlaces('Timesheets', all))).toEqual(['Timesheets'])
    expect(labels(matchPlaces('new', all))).toEqual(['New lead', 'New quote', 'New job', 'New invoice', 'New customer'])
    expect(labels(matchPlaces('new lead', all))[0]).toBe('New lead')
    expect(labels(matchPlaces('cust', all))[0]).toBe('Customers')
    // An old name still finds its screen, though no line shows it.
    expect(labels(matchPlaces('pour', all))).toContain('Forecast')
    expect(labels(matchPlaces('vendors', all))).toEqual(['Subs'])
    // A hint counts as whole words only.
    expect(labels(matchPlaces('spreadsheet', all))).toEqual(['Import'])
    expect(matchPlaces('spread', all)).toEqual([])
    expect(labels(matchPlaces('newe', all))).toEqual([])
    expect(matchPlaces('Kessler', all)).toEqual([])
    expect(matchPlaces('  ', all)).toEqual([])
  })

  it('puts a name that starts with the text before a hint that holds it', () => {
    const { commands, screens } = placesFor(owner)
    const hits = labels(matchPlaces('money', [...commands, ...screens]))
    expect(hits[0]).toBe('Money')
    expect(hits).toContain('Collect money')
  })

  it('offers crew only what crew may open', () => {
    const { commands, screens } = placesFor(crew)
    const all = [...commands, ...screens]
    expect(matchPlaces('money', all)).toEqual([])
    expect(matchPlaces('settings', all)).toEqual([])
    expect(labels(matchPlaces('schedule', all))).toContain('Schedule')
    expect(commands.map((c) => c.id)).not.toContain('newLead')
  })

  // Today sends crew and foremen to their crew screen, so for them the two
  // were two rows for one place. The row says Crew, as its menu does
  // (nav-copy-15).
  it('offers a field role its home once, found by today as well', () => {
    for (const role of ['crew', 'foreman'] as const) {
      const { commands, screens } = placesFor({ ...owner, role })
      expect(screens.filter((s) => s.to === '/' || s.to === '/crew').map((s) => s.label), role).toEqual(['Crew'])
      expect(labels(matchPlaces('today', [...commands, ...screens])), role).toEqual(['Crew'])
    }
    const { screens } = placesFor(owner)
    expect(screens.filter((s) => s.to === '/' || s.to === '/crew').map((s) => s.label)).toEqual(['Today', 'Crew'])
    expect(labels(matchPlaces('today', screens))).toEqual(['Today'])
  })

  it('offers nothing while the membership is unknown', () => {
    expect(placesFor({ ...owner, pending: true })).toEqual({ commands: [], screens: [] })
    expect(placeAllowed('/', { ...owner, role: null })).toBe(false)
  })

  it('shows Inbox only once the engine is on, and the Sub portal only to a partner', () => {
    expect(placeAllowed('/inbox', owner)).toBe(false)
    expect(placeAllowed('/inbox', { ...owner, engineEnabled: true })).toBe(true)
    expect(placeAllowed('/sub-portal', owner)).toBe(false)
    expect(placeAllowed('/sub-portal', { ...owner, isPartner: true })).toBe(true)
  })

  // The owner chose Quote, Customer, Visit and Notes (2026-12-02).
  it('uses the owner\'s words in the lines under the names', () => {
    const retired = /\b(proposals?|estimates?|clients?|events?|stops?|field reports?)\b/i
    for (const place of [...COMMANDS, ...SCREENS]) expect(place.hint, place.label).not.toMatch(retired)
  })

  // nav-copy-r2: the phone search showed the palette's pitch and database
  // words under each place (Every deal, lead to done; Pour window and
  // capacity; Owner queue; Vendors and trades; CSV and webhooks).
  it('says each place in one plain line, with no pitch words or old names', () => {
    const pitch = /\b(deals?|vendors?|pour window|capacity|intelligence|operators?|queue|reconcile|csv|webhooks?|ai|pipeline|scope to number)\b/i
    for (const place of [...COMMANDS, ...SCREENS]) {
      expect(place.hint, place.label).not.toMatch(pitch)
      expect(place.hint, place.label).not.toMatch(/[–—!]/)
    }
    // Every screen says what it is, in a line shorter than a phone row.
    for (const place of SCREENS) {
      expect(place.hint, place.label).not.toBe('')
      expect(place.hint.length, place.label).toBeLessThanOrEqual(40)
    }
    // Crew see Jobs too, with no leads or quotes in it.
    expect(SCREENS.find((s) => s.to === '/jobs')?.hint).not.toMatch(/\b(leads?|quotes?)\b/i)
  })

  it('gates a create screen by the screen it belongs to', () => {
    expect(placeAllowed('/leads/new', { ...owner, role: 'manager' })).toBe(true)
    expect(placeAllowed('/leads/new', crew)).toBe(false)
    expect(COMMANDS.every((c) => c.to.startsWith('/'))).toBe(true)
  })
})

// nav-copy-x1: on a phone, help found only Keyboard shortcuts, a list of
// keys a phone does not have, and support found nothing at all.
describe('help in search (nav-copy-x1)', () => {
  it('finds Support and the quick guides for every role', () => {
    for (const role of ORG_ROLES) {
      const { commands, screens } = placesFor({ ...owner, role })
      const all = [...commands, ...screens]
      expect(labels(matchPlaces('help', all)), role).toEqual(['Support', 'Quick guides'])
      expect(labels(matchPlaces('support', all)), role).toEqual(['Support'])
      expect(labels(matchPlaces('contact', all)), role).toEqual(['Support'])
      expect(labels(matchPlaces('guides', all)), role).toEqual(['Quick guides'])
      expect(screens.find((s) => s.label === 'Support')?.to, role).toBe('/support')
      expect(screens.find((s) => s.label === 'Quick guides')?.to, role).toBe('/learn')
    }
  })

  it('offers Keyboard shortcuts only where a keyboard is likely', () => {
    const ids = (access: PlaceAccess) => placesFor(access).commands.map((c) => c.id)
    expect(ids(owner)).not.toContain('shortcuts')
    expect(ids({ ...owner, keyboard: false })).not.toContain('shortcuts')
    expect(ids({ ...owner, keyboard: true })).toContain('shortcuts')
    const desk = placesFor({ ...owner, keyboard: true })
    expect(labels(matchPlaces('help', [...desk.commands, ...desk.screens]))).toEqual(['Keyboard shortcuts', 'Support', 'Quick guides'])
  })

  it('names the help places as Workspace\'s Help group does', () => {
    for (const item of HELP_ITEMS.filter((it) => it.to === '/support' || it.to === '/learn')) {
      expect(SCREENS.find((s) => s.to === item.to)?.label).toBe(item.label)
    }
  })
})

// nav-copy-r1: search and the palette offered Activity to crew and foremen,
// and Waits for you to a company without agents, though the menu hides
// both. Go to now offers what the menu offers, role by role.
describe('search offers what the menu offers (nav-copy-r1)', () => {
  const menuFor = (role: OrgRole, agentsOn: boolean) =>
    menuGroups(agentsOn).flatMap((g) => g.items).filter((it) => canViewRoute(role, it.to) && (!it.offeredTo || it.offeredTo(role)))

  it('never offers a menu screen the role\'s menu hides', () => {
    for (const role of ORG_ROLES) {
      for (const agentsOn of [false, true]) {
        const offered = new Set(menuFor(role, agentsOn).map((it) => it.to))
        const hidden = MENU_GROUPS.flatMap((g) => [WAITING, ...g.items]).filter((it) => !offered.has(it.to)).map((it) => it.to)
        const { screens } = placesFor({ ...owner, role, agentsOn })
        expect(screens.map((s) => s.to).filter((to) => hidden.includes(to)), `${role}, agents ${agentsOn ? 'on' : 'off'}`).toEqual([])
      }
    }
  })

  it('keeps Activity from crew and foremen, as the menu does', () => {
    for (const role of ['crew', 'foreman'] as const) {
      const { commands, screens } = placesFor({ ...owner, role })
      expect(screens.map((s) => s.to), role).not.toContain('/activity')
      expect(matchPlaces('activity', [...commands, ...screens]), role).toEqual([])
    }
    for (const role of ['owner', 'admin', 'manager'] as const) {
      expect(placesFor({ ...owner, role }).screens.map((s) => s.to), role).toContain('/activity')
    }
  })

  it('offers Waits for you only with agents on, and says what it is', () => {
    expect(placesFor({ ...owner, agentsOn: false }).screens.map((s) => s.to)).not.toContain('/waiting')
    expect(placesFor({ ...owner, agentsOn: undefined }).screens.map((s) => s.to)).not.toContain('/waiting')
    const waits = placesFor({ ...owner, agentsOn: true }).screens.find((s) => s.to === '/waiting')
    expect(waits?.label).toBe('Waits for you')
    expect(waits?.hint).not.toBe('')
    expect(placesFor({ ...crew, agentsOn: true }).screens.map((s) => s.to)).not.toContain('/waiting')
  })
})
