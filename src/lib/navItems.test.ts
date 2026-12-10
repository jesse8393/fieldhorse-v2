import { describe, expect, it } from 'vitest'
import { MENU_GROUPS, MENU_ITEMS, SIDEBAR_MORE, WAITING, dockItems, menuGroups, menuItemFor, phoneMenu, primaryItems } from './navItems.ts'
import { canViewRoute } from './permissions.ts'

// D06: an owner with no teammates yet had no menu entry for Team, Tasks or
// Timesheets, so there was no visible path to invite the first teammate.
// The groups are filtered the way Workspace and the sidebar filter them.
function visible(groups: typeof MENU_GROUPS, role: string, hasCrew: boolean) {
  return groups
    .filter((g) => !g.crewOnly || hasCrew)
    .flatMap((g) => g.items.filter((it) => canViewRoute(role, it.to)).map((it) => it.label))
}

describe('the Team menu', () => {
  it('shows Team, Tasks and Timesheets to an owner or admin with no teammates', () => {
    for (const groups of [MENU_GROUPS, SIDEBAR_MORE]) {
      for (const role of ['owner', 'admin']) {
        expect(visible(groups, role, false)).toEqual(expect.arrayContaining(['Team', 'Tasks', 'Timesheets']))
      }
    }
  })
  it('still keeps Tasks and Timesheets from crew', () => {
    const labels = visible(MENU_GROUPS, 'crew', true)
    expect(labels).not.toContain('Tasks')
    expect(labels).not.toContain('Timesheets')
  })
})

const labels = (side: { label: string }[]) => side.map((it) => it.label)
const as = (role: string) => (to: string) => canViewRoute(role, to)

describe('the dock', () => {
  it('keeps the phone\'s four tabs', () => {
    const { left, right } = dockItems({ canSee: as('owner'), engineEnabled: true })
    expect([labels(left), labels(right)]).toEqual([['Today', 'Jobs'], ['Money', 'Inbox']])
  })
  // craft-wide-5: a tablet never trades Schedule for the Inbox.
  it('holds six tabs on a tablet, Schedule beside the Inbox', () => {
    const { left, right } = dockItems({ canSee: as('owner'), engineEnabled: true, wide: true })
    expect([labels(left), labels(right)]).toEqual([['Today', 'Schedule', 'Jobs'], ['Money', 'Inbox', 'Customers']])
  })
  it('keeps both sides even when a role sees five of them', () => {
    const { left, right } = dockItems({ canSee: as('manager'), engineEnabled: false, wide: true })
    expect([labels(left), labels(right)]).toEqual([['Today', 'Schedule'], ['Jobs', 'Money']])
  })
  // nav-copy-8: crew and foremen land on Crew home, so the dock opens it.
  it('opens Crew home for crew and foremen', () => {
    for (const role of ['crew', 'foreman']) {
      const { left } = dockItems({ canSee: as(role), engineEnabled: true, fieldRole: true })
      expect(left[0].to).toBe('/crew')
      expect(labels(left)).not.toContain('Today')
    }
  })
  // craft-phone-m5: two tabs each side of the coin for crew and foremen.
  it('keeps a field role\'s dock even', () => {
    for (const role of ['crew', 'foreman']) {
      for (const wide of [false, true]) {
        const { left, right } = dockItems({ canSee: as(role), engineEnabled: true, wide, fieldRole: true })
        expect([left.length, right.length]).toEqual([2, 2])
        expect([...labels(left), ...labels(right)]).toEqual(expect.arrayContaining(['Crew', 'Jobs', 'Schedule', 'Forecast']))
      }
    }
  })
})

// nav-copy-8: the desktop bar offers a field role the home the dock does.
describe('the desktop bar', () => {
  it('opens Crew home for crew and foremen, in Today\'s place', () => {
    for (const role of ['crew', 'foreman']) {
      const tabs = primaryItems({ canSee: as(role), engineEnabled: true, fieldRole: true })
      expect(tabs[0].to).toBe('/crew')
      expect(labels(tabs)).not.toContain('Today')
    }
  })
  it('keeps Today first for everyone else', () => {
    const tabs = primaryItems({ canSee: as('owner'), engineEnabled: true })
    expect(labels(tabs)).toEqual(['Today', 'Schedule', 'Jobs', 'Money', 'Inbox'])
  })
})

describe('Waits for you in the workspace menu', () => {
  it('leads the Work group for a company with agents on, and only then', () => {
    expect(menuGroups(true)[0].items[0]).toBe(WAITING)
    expect(menuGroups(false)).toBe(MENU_GROUPS)
    expect(menuGroups(undefined)).toBe(MENU_GROUPS)
    expect(MENU_GROUPS.flatMap((g) => g.items)).not.toContain(WAITING)
  })
  it('is hidden from field roles by the role filter', () => {
    expect(visible(menuGroups(true), 'owner', false)).toContain('Waits for you')
    expect(visible(menuGroups(true), 'manager', false)).toContain('Waits for you')
    expect(visible(menuGroups(true), 'crew', true)).not.toContain('Waits for you')
  })
})

// Both at once: the bar carries Waits for you only for a company with
// agents on, after the field role's home swap, and More names it on a
// phone, where the dock does not carry it.
describe('Waits for you in the bar', () => {
  it('joins the desktop bar only when agents are on', () => {
    expect(labels(primaryItems({ canSee: as('owner'), engineEnabled: true, waiting: true }))).toEqual(['Today', 'Schedule', 'Jobs', 'Money', 'Inbox', 'Waits for you'])
    expect(labels(primaryItems({ canSee: as('owner'), engineEnabled: true }))).not.toContain('Waits for you')
  })
  it('is one of More\'s screens, named by More where the bar does not carry it', () => {
    expect(MENU_ITEMS).toContain(WAITING)
    const { left, right } = dockItems({ canSee: as('owner'), engineEnabled: true })
    expect(menuItemFor('/waiting', [...left, ...right])).toBe(WAITING)
    expect(menuItemFor('/waiting', primaryItems({ canSee: as('owner'), engineEnabled: true, waiting: true }))).toBeNull()
  })
})

// nav-copy-3: on a phone Workspace led with Schedule, which the dock holds,
// and Timesheets and Team sat under the dock.
describe('Workspace on a phone', () => {
  const docked = (engineEnabled: boolean) => {
    const { left, right } = dockItems({ canSee: as('owner'), engineEnabled })
    return [...left, ...right]
  }
  it('leads with Customers, Timesheets, Tasks and Team, and lists each once', () => {
    const { first, groups } = phoneMenu(false, docked(false))
    expect(labels(first)).toEqual(['Customers', 'Timesheets', 'Tasks', 'Team'])
    const rest = groups.flatMap((g) => labels(g.items))
    for (const name of labels(first)) expect(rest).not.toContain(name)
  })
  it('leaves Schedule to the dock, and keeps it while the Inbox has its slot', () => {
    expect(phoneMenu(false, docked(false)).groups.flatMap((g) => labels(g.items))).not.toContain('Schedule')
    expect(phoneMenu(false, docked(true)).groups.flatMap((g) => labels(g.items))).toContain('Schedule')
  })
  it('puts Waits for you first for a company with agents on', () => {
    expect(phoneMenu(true, docked(true)).first[0]).toBe(WAITING)
    expect(phoneMenu(true, docked(true)).groups.flatMap((g) => g.items)).not.toContain(WAITING)
  })
})
