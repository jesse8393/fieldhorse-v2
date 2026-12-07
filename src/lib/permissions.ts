// permissions.ts, pure role-permission helpers.
//
// One source of truth for "what can role X do?". Lives outside React
// so server code (edge functions), tests, and React both consume the
// same answers.
//
// The roles come from the public.org_role Postgres enum created in
// migration 032 (CREW_PORTAL_FOUNDATION):
//
//   owner   , everything, including billing + delete
//   admin   , everything except billing + delete
//   manager , their crews + their jobs, financials visible
//   foreman , their crews + their jobs, financials hidden
//   crew    , own shifts, own time, own tasks only
//
// `null` / undefined means "not a member of any org yet", the same
// gating as an unauthenticated visitor. Helpers all return `false`
// for null so a missing role fails closed.

export type OrgRole = 'owner' | 'admin' | 'manager' | 'foreman' | 'crew'

export const ORG_ROLES: OrgRole[] = ['owner', 'admin', 'manager', 'foreman', 'crew']

// Loose accept so the helpers also work on the raw enum string from
// Supabase (which is `string` after JSON serialization).
type MaybeRole = OrgRole | string | null | undefined

function is(role: MaybeRole, ...allowed: OrgRole[]): boolean {
  if (!role) return false
  return allowed.includes(role as OrgRole)
}

// ─── identity ───────────────────────────────────────────────
export const isOwner       = (r: MaybeRole) => is(r, 'owner')
export const isAdmin       = (r: MaybeRole) => is(r, 'admin')
export const isManager     = (r: MaybeRole) => is(r, 'manager')
export const isForeman     = (r: MaybeRole) => is(r, 'foreman')
export const isCrew        = (r: MaybeRole) => is(r, 'crew')
export const isOwnerOrAdmin = (r: MaybeRole) => is(r, 'owner', 'admin')

// ─── capability gates ───────────────────────────────────────
// Each capability maps to the smallest set of roles allowed. Keep the
// gates narrow, UI can opt to show "Not connected" rather than crash
// when a role lacks a permission.

/** See $$ amounts, margins, AR balances, payment history, invoices. */
export const canSeeFinancials   = (r: MaybeRole) => is(r, 'owner', 'admin', 'manager')

/** Add / remove / role-edit org members. */
export const canManageTeam      = (r: MaybeRole) => is(r, 'owner', 'admin')

/** See every job in the org, not just jobs you're assigned to. */
export const canSeeAllJobs      = (r: MaybeRole) => is(r, 'owner', 'admin')

/** Edit company profile, brand, services, location, templates. */
export const canEditSettings    = (r: MaybeRole) => is(r, 'owner', 'admin')

/** Send org invites (org_invites row insert). */
export const canInviteMembers   = (r: MaybeRole) => is(r, 'owner', 'admin')

/** Approve weekly timesheets, push to payroll. */
export const canApproveTimesheets = (r: MaybeRole) => is(r, 'owner', 'admin', 'manager')

/** Delete jobs/clients/etc + change billing settings. Owner-only per spec. */
export const canBillOrDelete    = (r: MaybeRole) => is(r, 'owner')

/** Create estimates, change orders, invoices, payments. */
export const canCreateFinancialDocs = (r: MaybeRole) => is(r, 'owner', 'admin', 'manager')

/** See subs + vendor profiles + insurance docs. */
export const canManageSubs      = (r: MaybeRole) => is(r, 'owner', 'admin', 'manager')

/** Crew portal: punch in/out, see own schedule, mark own tasks done. */
export const canDoFieldWork     = (r: MaybeRole) =>
  is(r, 'owner', 'admin', 'manager', 'foreman', 'crew')

// ─── route-level gate (used by sidebar + route guards later) ────
/**
 * Convenience map: "can this role land on this route's primary view?"
 * Routes not listed here are open to everyone with a membership.
 *
 * IMPORTANT: this is NOT the final RLS check. Even if a UI shows a
 * link, the database RLS policies are the real gate. These helpers
 * just hide things that would otherwise be a dead navigation.
 */
/**
 * The rule a full path is checked under. Most detail screens follow their
 * list; the job screens that show or move money, the partner invite and a
 * single client (which Money links to) have rules of their own.
 */
export function permissionRouteForPath(pathname: string): string {
  if (pathname.startsWith('/schedule/')) return '/schedule'
  if (pathname.startsWith('/leads/')) return '/leads'
  if (pathname.startsWith('/timesheets/')) return '/timesheets'
  if (pathname.startsWith('/quotes/')) return '/quotes'
  if (pathname === '/jobs/new') return '/jobs/new'
  if (pathname.startsWith('/jobs/')) {
    const action = pathname.split('/')[3]
    if (action === 'payment' || action === 'complete' || action === 'partner') return `/jobs/:id/${action}`
    return '/jobs'
  }
  if (pathname.startsWith('/clients/')) {
    const [, , id, sub] = pathname.split('/')
    if (id && id !== 'new' && id !== 'merge' && (!sub || sub === 'statement')) return '/clients/:id'
    return '/clients'
  }
  if (pathname.startsWith('/subs/')) return '/subs'
  if (pathname.startsWith('/invoices/')) return '/invoices'
  if (pathname.startsWith('/sub-portal/')) return '/sub-portal'
  if (pathname.startsWith('/waiting/')) return '/waiting'
  return pathname
}

export function canViewRoute(role: MaybeRole, route: string): boolean {
  if (!role) return false
  // An open conversation (/inbox/:id) follows the Inbox itself.
  if (route.startsWith('/inbox/')) return canSeeFinancials(role)
  switch (route) {
    case '/':               return true                            // home redirects foreman/crew to /crew (handled in screen)
    case '/crew':           return canDoFieldWork(role)            // everyone with a role; crew/foreman LAND here
    case '/work':           return true                            // one deal list; money-stage moves gate in-view
    case '/pipeline':       return canCreateFinancialDocs(role)    // full revenue sequence: leads, quotes, jobs, collect
    case '/leads':          return canCreateFinancialDocs(role)    // revenue intake + quote workflow
    case '/quotes':         return canCreateFinancialDocs(role)    // proposal workflow, same revenue gate as leads
    case '/jobs':           return true                            // role-filtered in-view
    case '/clients':        return canSeeAllJobs(role)             // crew/foreman don't browse the client list
    case '/clients/:id':    return canSeeFinancials(role)          // one client and its statement, linked from Money
    case '/jobs/new':       return canCreateFinancialDocs(role)    // carries the contract price
    case '/jobs/:id/payment':  return canCreateFinancialDocs(role) // shows the balance and records money
    case '/jobs/:id/complete': return canCreateFinancialDocs(role) // shows contract, paid and balance
    case '/jobs/:id/partner':  return canManageSubs(role)          // the invite promises job pricing
    case '/notifications':  return true                            // the bell shows for every role
    case '/new':            return canCreateFinancialDocs(role)    // the header +: leads, quotes, jobs, invoices
    case '/notes':          return true                            // field reports, everyone can read+write their own
    case '/schedule':       return true                            // role-filtered in-view
    case '/activity':       return true                            // notifications hub
    case '/bid':            return canCreateFinancialDocs(role)    // estimate builder
    case '/compose':        return canSeeFinancials(role)          // client comms
    case '/inbox':          return canSeeFinancials(role)          // client comms: owner, admin, manager. Field roles never see customer messages.
    case '/waiting':        return canSeeFinancials(role)          // agent drafts and escalations: the roles fh_agent_run_approve and fh_owner_takeover accept
    case '/analytics':      return canSeeFinancials(role)
    case '/import':         return isOwnerOrAdmin(role)
    case '/settings':       return isOwnerOrAdmin(role)
    case '/pour-window':    return true
    case '/subs':           return canManageSubs(role)
    case '/partners':       return canManageSubs(role)
    case '/invoices':       return canSeeFinancials(role)
    case '/team':           return true                            // roster visible to all org members; mutations gated separately
    case '/timesheets':     return canApproveTimesheets(role)       // owner/admin/manager only
    case '/tasks':          return canSeeAllJobs(role)               // cross-job dashboard, owner/admin only
    // The screens that took the place of pop ups (Phase 9, Task 14, D57)
    // follow the screen they open from.
    case '/capture':        return true                             // the dock coin, everyone
    case '/workspace':      return true                             // the header monogram, everyone
    case '/search':         return true                             // the header search, everyone
    case '/shortcuts':      return true                             // the keyboard shortcuts list (craft-wide-9), everyone
    // Help and the policies are public pages outside the app shell, in
    // Workspace's Help group for every role (search finds them, nav-copy-x1).
    case '/support':        return true
    case '/learn':          return true
    case '/privacy':        return true
    case '/terms':          return true
    case '/miles/new':      return canSeeFinancials(role)           // Reports
    case '/team/invite':    return true                             // the screen itself checks canInviteMembers
    case '/sub-portal':     return false                             // hidden from org members in the sidebar (DesktopSidebar shows it explicitly for sub-only / no-role users). The route itself is still reachable by URL, useful when an org member is also a sub on another contractor's job.
    // Fail closed: a route added later without a rule here is visible to
    // owners and admins only until someone decides who should see it.
    default:                return canSeeAllJobs(role)
  }
}
