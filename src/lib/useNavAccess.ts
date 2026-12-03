import { useCallback } from 'react'
import { useMembership } from '../contexts/MembershipContext.tsx'
import { isCrew, isForeman, permissionRouteForPath } from './permissions.ts'
import type { NavItem } from './navItems.ts'

// Which navigation entries the signed in person may see. One rule for
// the dock, the workspace menu and the desktop sidebar:
//   * membership still loading: show everything except the Sub portal,
//     so the first paint never strips an owner's nav
//   * has a workspace role: canViewRoute decides, under the same rule the
//     shell's route gate uses for that path (a create screen such as
//     /leads/new follows /leads), and the Sub portal shows only for people
//     who also sub on someone else's jobs
//   * settled with no role (sub only, or before onboarding): only the
//     Sub portal, so they never bounce off permission errors
export function useNavAccess() {
  const { canViewRoute, role, loading, isPartner, hasCrew } = useMembership()
  const canSee = useCallback(
    (to: string) => {
      const path = to.split('?')[0].split('#')[0]
      if (loading) return path !== '/sub-portal'
      if (role) {
        if (path === '/sub-portal') return isPartner
        return canViewRoute(permissionRouteForPath(path))
      }
      return path === '/sub-portal'
    },
    [canViewRoute, role, loading, isPartner]
  )
  // A menu entry: its screen opens for this role, and the role is one it
  // is offered to (nav-copy-8).
  const offers = useCallback(
    (item: NavItem) => canSee(item.to) && (loading || !item.offeredTo || item.offeredTo(role)),
    [canSee, loading, role]
  )
  // Crew and foremen land on Crew home instead of Today.
  const fieldRole = isCrew(role) || isForeman(role)
  return { canSee, offers, hasCrew, fieldRole }
}
