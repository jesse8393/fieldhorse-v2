import { describe, expect, it } from 'vitest'
import { MENU_GROUPS, SIDEBAR_MORE, dockItems, primaryItems } from './navItems.ts'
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
