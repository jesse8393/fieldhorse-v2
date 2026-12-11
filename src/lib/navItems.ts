import {
  Activity,
  BarChart3,
  Banknote,
  BookOpen,
  Briefcase,
  Calculator,
  CalendarDays,
  ClipboardCheck,
  Clock,
  CloudSun,
  FileText,
  Hammer,
  HardHat,
  Hand,
  Handshake,
  Inbox,
  LifeBuoy,
  MessageSquare,
  PlayCircle,
  Settings,
  ShieldCheck,
  Sun,
  Upload,
  Users,
  UsersRound,
  type LucideIcon
} from 'lucide-react'
import { canSeeFinancials } from './permissions.ts'
import { GO_TO, type GoPlace } from './shortcutKeys.ts'

// Every navigation entry in the redesigned shell (spec section 8), in
// one place so the dock, the workspace menu and the desktop sidebar
// agree on names, icons and which routes light which entry.

export type NavItem = {
  to: string
  label: string
  icon: LucideIcon
  /** Lights the entry on routes other than its own. */
  match?: (pathname: string) => boolean
  /**
   * What a role also needs to be offered this entry in a menu. The screen
   * itself stays open to the route rule; the menu just does not send a role
   * to what is not theirs (nav-copy-8).
   */
  offeredTo?: (role: string | null | undefined) => boolean
}

const under = (base: string) => (p: string) => p === base || p.startsWith(`${base}/`)
const jobsMatch = (p: string) => p === '/work' || p.startsWith('/leads') || p.startsWith('/quotes') || p.startsWith('/jobs')

export function isActive(item: NavItem, pathname: string) {
  return item.match ? item.match(pathname) : pathname === item.to
}

export const TODAY: NavItem = { to: '/', label: 'Today', icon: Sun, match: (p) => p === '/' }
export const JOBS: NavItem = { to: '/jobs', label: 'Jobs', icon: HardHat, match: jobsMatch }
export const MONEY: NavItem = { to: '/invoices', label: 'Money', icon: Banknote, match: under('/invoices') }
export const SCHEDULE: NavItem = { to: '/schedule', label: 'Schedule', icon: CalendarDays, match: under('/schedule') }
export const CUSTOMERS: NavItem = { to: '/clients', label: 'Customers', icon: Users, match: under('/clients') }
export const REPORTS: NavItem = { to: '/analytics', label: 'Reports', icon: BarChart3, match: under('/analytics') }
export const INBOX: NavItem = { to: '/inbox', label: 'Inbox', icon: Inbox, match: under('/inbox') }
export const SETTINGS: NavItem = { to: '/settings', label: 'Settings', icon: Settings, match: under('/settings') }
/** Agent drafts and escalations that wait on the owner (Parker leads phase 1, Task 9). */
export const WAITING: NavItem = { to: '/waiting', label: 'Waits for you', icon: Hand, match: under('/waiting') }

/** The phone dock: two items, the Capture coin, two items (decision D2). */
export const DOCK_LEFT: NavItem[] = [TODAY, JOBS]
export const DOCK_RIGHT: NavItem[] = [MONEY, SCHEDULE]

/**
 * The dock's fifth slot (decision D9): Inbox once the company's messaging
 * engine is on, Schedule until then. While the setting is still loading
 * (undefined) the slot stays Schedule, so the dock never points at an Inbox
 * that turns out to be off.
 */
export function dockFifthItem(engineEnabled: boolean | undefined): NavItem {
  return engineEnabled === true ? INBOX : SCHEDULE
}

/** The dock items right of the Capture coin. */
export function dockRight(engineEnabled: boolean | undefined): NavItem[] {
  return [MONEY, dockFifthItem(engineEnabled)]
}

const ESTIMATES: NavItem = { to: '/bid', label: 'Quote builder', icon: Calculator, match: under('/bid') }
export const FORECAST: NavItem = { to: '/pour-window', label: 'Forecast', icon: CloudSun, match: under('/pour-window') }
const FIELD_REPORTS: NavItem = { to: '/notes', label: 'Notes', icon: FileText, match: under('/notes') }
// Labelled as the screen is headed and titled, Crew (nav-copy-15).
export const CREW_HOME: NavItem = { to: '/crew', label: 'Crew', icon: PlayCircle, match: under('/crew') }
const TASKS: NavItem = { to: '/tasks', label: 'Tasks', icon: ClipboardCheck, match: under('/tasks') }
const TIMESHEETS: NavItem = { to: '/timesheets', label: 'Timesheets', icon: Clock, match: under('/timesheets') }
const TEAM: NavItem = { to: '/team', label: 'Team', icon: UsersRound, match: under('/team') }
const SUBS: NavItem = { to: '/subs', label: 'Subs', icon: Hammer, match: under('/subs') }
const PARTNERS: NavItem = { to: '/partners', label: 'Partners', icon: Handshake, match: under('/partners') }
const SUB_PORTAL: NavItem = { to: '/sub-portal', label: 'Sub portal', icon: Briefcase, match: under('/sub-portal') }
// Every payment, draw, stage change and change order: money, so the menu
// offers it to the roles that see the money.
const ACTIVITY: NavItem = { to: '/activity', label: 'Activity', icon: Activity, match: under('/activity'), offeredTo: canSeeFinancials }
const COMPOSE: NavItem = { to: '/compose', label: 'Compose', icon: MessageSquare, match: under('/compose') }
const IMPORT: NavItem = { to: '/import', label: 'Import', icon: Upload, match: under('/import') }

export type NavGroup = { label: string; items: NavItem[]; crewOnly?: boolean }

/**
 * The phone workspace menu (spec 8.2). The Team group shows whatever the
 * member count: an owner with no teammates yet needs Team to invite the
 * first one (D06). Each item still follows its own role rule. Settings is
 * not in a group: it sits right under the company, in view without a
 * scroll on a phone (nav-copy-3).
 */
export const MENU_GROUPS: NavGroup[] = [
  { label: 'Work', items: [SCHEDULE, ESTIMATES, FORECAST, CUSTOMERS, FIELD_REPORTS, REPORTS] },
  { label: 'Team', items: [CREW_HOME, TASKS, TIMESHEETS, TEAM] },
  { label: 'Office', items: [SUBS, PARTNERS, SUB_PORTAL, ACTIVITY, COMPOSE, IMPORT] }
]

/**
 * Help, the policies and the version, for every role, where a phone app
 * keeps them (App Review 1.5 and 5.1.1): Workspace's Help group. Each is a
 * full page outside the app's bar and dock. Search finds Support and the
 * quick guides by these names (nav-copy-x1).
 */
export const SUPPORT: NavItem = { to: '/support', label: 'Support', icon: LifeBuoy }
export const GUIDES: NavItem = { to: '/learn', label: 'Quick guides', icon: BookOpen }
export const HELP_ITEMS: NavItem[] = [
  SUPPORT,
  GUIDES,
  { to: '/privacy', label: 'Privacy policy', icon: ShieldCheck },
  { to: '/terms', label: 'Terms of service', icon: FileText }
]

/** Every screen a More (Workspace) row opens: Settings, Waits for you (agents on), then the groups. */
export const MENU_ITEMS: NavItem[] = [SETTINGS, WAITING, ...MENU_GROUPS.flatMap((g) => g.items)]

/**
 * Whether the screen at this path lives under More (Workspace): Workspace
 * itself, or a screen one of its rows opens that the bar or dock on show
 * does not carry. The bar's own tab lights instead when it carries one
 * (nav-copy-3, nav-copy-14).
 */
export function underMenu(pathname: string, shown: NavItem[]): boolean {
  return pathname === '/workspace' || menuItemFor(pathname, shown) !== null
}

/** The More row whose screen is open, or null (see underMenu). */
export function menuItemFor(pathname: string, shown: NavItem[]): NavItem | null {
  if (shown.some((it) => isActive(it, pathname))) return null
  return MENU_ITEMS.find((it) => isActive(it, pathname)) ?? null
}

/**
 * The workspace menu's groups. For a company with agents on (waiting.ts,
 * agentsOn: the engine on and an owner alert phone set), Waits for you
 * leads the Work group. Each item still follows its own role rule.
 */
export function menuGroups(agentsOn: boolean | undefined): NavGroup[] {
  if (agentsOn !== true) return MENU_GROUPS
  return MENU_GROUPS.map((g, i) => (i === 0 ? { ...g, items: [WAITING, ...g.items] } : g))
}

/**
 * On a phone the rows people open most lead Workspace, right under
 * Settings, so they show above the dock without a scroll even on a small
 * phone (nav-copy-3).
 */
export const MENU_FIRST: NavItem[] = [CUSTOMERS, TIMESHEETS, TASKS, TEAM]

/**
 * Workspace on a phone: the rows people open most first (Waits for you
 * ahead of them for a company with agents on), then the groups without
 * those rows. Neither lists what the dock already carries (Schedule, until
 * the Inbox takes its slot; Customers in an iPad's wider dock).
 */
export function phoneMenu(agentsOn: boolean | undefined, docked: NavItem[]): { first: NavItem[]; groups: NavGroup[] } {
  const inDock = (it: NavItem) => docked.some((d) => d.to === it.to)
  // The first rows leave out what the dock carries too (the iPad's wider
  // dock has Customers).
  const first = (agentsOn === true ? [WAITING, ...MENU_FIRST] : MENU_FIRST).filter((it) => !inDock(it))
  const elsewhere = (it: NavItem) => first.includes(it) || inDock(it)
  const groups = menuGroups(agentsOn)
    .map((g) => ({ ...g, items: g.items.filter((it) => !elsewhere(it)) }))
    .filter((g) => g.items.length > 0)
  return { first, groups }
}

/**
 * Whether the menu offers this entry to a role in this company, beyond
 * the route rule: its own role rule (offeredTo), and Waits for you only
 * with agents on (menuGroups). Search and the palette ask the same, so
 * they never offer a place the menu hides (nav-copy-r1).
 */
export function offeredIn(item: Pick<NavItem, 'to' | 'offeredTo'>, role: string | null | undefined, agentsOn: boolean | undefined): boolean {
  if (item.offeredTo && !item.offeredTo(role)) return false
  if (item.to === WAITING.to && agentsOn !== true) return false
  return true
}

/**
 * The main list, in one order everywhere (nav-copy-14): the phone dock's
 * Today, Jobs, Money and Schedule first, so a tablet's dock and the
 * desktop bar start the way the phone does, then Customers and Reports.
 */
export const SIDEBAR_PRIMARY: NavItem[] = [TODAY, JOBS, MONEY, SCHEDULE, CUSTOMERS, REPORTS]

/** The main list, with Inbox after Schedule once the engine is on (decision D9). */
export function sidebarPrimary(engineEnabled: boolean | undefined): NavItem[] {
  if (engineEnabled !== true) return SIDEBAR_PRIMARY
  return [TODAY, JOBS, MONEY, SCHEDULE, INBOX, CUSTOMERS, REPORTS]
}

/**
 * A field role (crew, foreman) lands on Crew home, so it takes Today's
 * place wherever the app offers a home: the desktop bar, the dock and the
 * wordmark (nav-copy-8).
 */
export function forRole(item: NavItem, fieldRole: boolean): NavItem {
  return fieldRole && item === TODAY ? CREW_HOME : item
}

/**
 * The desktop bar's tabs, after the role filter: the main list (Today, or
 * Crew home for a field role, Jobs, Money, Schedule, the Inbox once it is
 * on, Customers and Reports), so the screens people open most are one
 * click away and never behind More (nav-copy-14).
 */
export function primaryItems({ canSee, engineEnabled, fieldRole = false, waiting = false }: {
  canSee: (to: string) => boolean
  engineEnabled: boolean | undefined
  fieldRole?: boolean
  /** Waits for you, for a company with agents on (waiting.ts, agentsOn). */
  waiting?: boolean
}): NavItem[] {
  return [...sidebarPrimary(engineEnabled), ...(waiting ? [WAITING] : [])]
    .map((it) => forRole(it, fieldRole))
    .filter((it) => canSee(it.to))
}

/** The tab each G letter names (craft-wide-9). */
const GO_TABS: Record<GoPlace, NavItem> = { today: TODAY, jobs: JOBS, money: MONEY, schedule: SCHEDULE, inbox: INBOX, customers: CUSTOMERS, reports: REPORTS }

/**
 * Where G then a letter goes: that tab of the bar (T is Crew home for a
 * field role, as the bar's first tab is), or nowhere when the bar does not
 * carry it, so G then I does nothing while the Inbox is off (craft-wide-9).
 */
export function goTab(place: GoPlace, bar: NavItem[]): NavItem | null {
  const tab = GO_TABS[place]
  return bar.find((it) => it.to === tab.to || (tab === TODAY && it === CREW_HOME)) ?? null
}

/** The G letters this bar answers, with the names of their tabs. */
export function goLetters(bar: NavItem[]): { letter: string; label: string }[] {
  return (Object.entries(GO_TO) as [string, GoPlace][]).flatMap(([letter, place]) => {
    const tab = goTab(place, bar)
    return tab ? [{ letter, label: tab.label }] : []
  })
}

/**
 * More on a desktop: the menu's groups without what the bar carries, so
 * More holds the rest (nav-copy-14). Waits for you leads it for a company
 * with agents on while the bar does not carry it.
 */
export function deskMenu(agentsOn: boolean | undefined, bar: NavItem[]): NavGroup[] {
  const carried = (it: NavItem) => bar.some((tab) => tab.to === it.to)
  return menuGroups(agentsOn)
    .map((g) => ({ ...g, items: g.items.filter((it) => !carried(it)) }))
    .filter((g) => g.items.length > 0)
}

/**
 * From this width the dock holds six tabs, three each side of the coin: a
 * tablet has the room, so the Inbox never costs Schedule a slot there
 * (craft-wide-5). Below it the phone's four tabs stay as decided (D2, D9).
 */
export const DOCK_WIDE_QUERY = '(min-width: 600px)'

/**
 * The dock's tabs either side of the Capture coin, after the role filter.
 * A phone keeps Today and Jobs, then Money and the fifth slot. A wider dock
 * shows the desktop's main list in its order, as much as six tabs hold
 * (four when a role sees five), split evenly around the coin.
 */
export function dockItems({ canSee, engineEnabled, wide = false, fieldRole = false }: {
  canSee: (to: string) => boolean
  engineEnabled: boolean | undefined
  wide?: boolean
  /** Crew and foremen land on Crew home, so their first tab is it (nav-copy-8). */
  fieldRole?: boolean
}): { left: NavItem[]; right: NavItem[] } {
  const inbox = engineEnabled === true && canSee(INBOX.to)
  // A role that cannot open Money gets Forecast in its slot, so the coin
  // keeps two tabs on each side (craft-phone-m5).
  const slot = (it: NavItem) => (it === MONEY && !canSee(MONEY.to) ? FORECAST : forRole(it, fieldRole))
  if (!wide) {
    return {
      left: DOCK_LEFT.map(slot).filter((it) => canSee(it.to)),
      right: dockRight(inbox).map(slot).filter((it) => canSee(it.to))
    }
  }
  let tabs = sidebarPrimary(inbox).map(slot).filter((it) => canSee(it.to)).slice(0, 6)
  // An even count, so both sides of the coin carry as many tabs.
  if (tabs.length === 5) tabs = tabs.slice(0, 4)
  const half = Math.ceil(tabs.length / 2)
  return { left: tabs.slice(0, half), right: tabs.slice(half) }
}

/** The sidebar's collapsible Team and office group. */
export const SIDEBAR_MORE: NavGroup[] = [
  { label: 'Work', items: [ESTIMATES, FORECAST, FIELD_REPORTS] },
  { label: 'Team', items: [CREW_HOME, TASKS, TIMESHEETS, TEAM] },
  { label: 'Office', items: [SUBS, PARTNERS, SUB_PORTAL, ACTIVITY, COMPOSE, IMPORT] }
]
