import { describe, expect, it } from 'vitest'
import { MENU_GROUPS, SIDEBAR_MORE, WAITING, menuGroups } from './navItems.ts'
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

describe('Waits for you in the workspace menu', () => {
  it('leads the Work group once the messaging engine is on, and only then', () => {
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
