// The app's own screens and commands, as Search and the command palette
// find them (nav-copy-7). A screen's name comes from lib/navItems.ts, the
// list the sidebar, the dock and the workspace menu draw, so a screen is
// found by the name its menu prints and the two cannot drift apart. The
// commands are the palette's quick actions.
//
// Pure apart from the icons: placesFor() picks what a role may open and
// matchPlaces() filters by what was typed, so both are unit tested
// (searchPlaces.test.ts).

import type { LucideIcon } from 'lucide-react'
import { Bell, Briefcase, FileText, Keyboard, MessageSquare, Mic, Plus, Receipt, Target, UserPlus } from 'lucide-react'
import { GUIDES, INBOX, MENU_ITEMS, SIDEBAR_MORE, SUPPORT, offeredIn, sidebarPrimary, type NavItem } from './navItems.ts'
import { canViewRoute, permissionRouteForPath, type OrgRole } from './permissions.ts'

export type SearchPlace = {
  id: string
  /** What the row says: the menu's name for a screen. */
  label: string
  /** The short line under it. */
  hint: string
  icon: LucideIcon
  to: string
  kind: 'command' | 'screen'
  /** Other words a person may type for it. */
  words?: string
  /** The menu's own role rule for the screen (navItems, offeredTo). */
  offeredTo?: NavItem['offeredTo']
  /** Of use only with a hardware keyboard: offered where one is likely. */
  keyboard?: boolean
}

// The palette's quick actions. The New items open the create screens
// (SPEC D58): a lead, a quote or a job starts on its own.
export const COMMANDS: SearchPlace[] = [
  { id: 'capture', label: 'Capture anything', hint: 'Voice, text, receipt, or photo', icon: Mic, to: '/capture', kind: 'command', words: 'record voice photo receipt' },
  { id: 'newLead', label: 'New lead', hint: 'Someone who called', icon: Plus, to: '/leads/new', kind: 'command', words: 'add create' },
  { id: 'newQuote', label: 'New quote', hint: 'Scope and a price to send', icon: FileText, to: '/quotes/new', kind: 'command', words: 'add create estimate proposal' },
  { id: 'newJob', label: 'New job', hint: 'Work that is on', icon: Briefcase, to: '/jobs/new', kind: 'command', words: 'add create' },
  { id: 'newInvoice', label: 'New invoice', hint: 'Bill a customer', icon: Receipt, to: '/invoices/new', kind: 'command', words: 'add create bill' },
  { id: 'newCustomer', label: 'New customer', hint: 'Name, phone, and address', icon: UserPlus, to: '/clients/new', kind: 'command', words: 'add create client' },
  { id: 'followups', label: 'Work follow ups', hint: 'Leads due for a follow up', icon: Target, to: '/leads', kind: 'command' },
  { id: 'collect', label: 'Collect money', hint: 'Invoices and balances', icon: Receipt, to: '/invoices', kind: 'command', words: 'payments' },
  { id: 'compose', label: 'Draft message', hint: 'A text or email to a customer', icon: MessageSquare, to: '/compose', kind: 'command', words: 'text email write' },
  // The list of keys the app answers (craft-wide-9), where a keyboard is
  // likely: a phone has none of those keys (nav-copy-x1).
  { id: 'shortcuts', label: 'Keyboard shortcuts', hint: 'Every key the app answers', icon: Keyboard, to: '/shortcuts', kind: 'command', words: 'keys help', keyboard: true },
]

// The one plain line under each screen, by route, in the glossary's words
// (docs/design/naming.md): what a person finds there, true for every role
// that is offered it. The phone search and the palette both read it
// (nav-copy-r2).
const SCREEN_HINTS: Record<string, string> = {
  '/': 'What needs you today',
  '/jobs': 'Every job by stage',
  '/clients': 'Everyone you work for',
  '/schedule': 'Visits by day, week or month',
  '/invoices': 'Invoices, payments and what is owed',
  '/inbox': 'Texts and emails with customers',
  '/analytics': 'Job value, payments and costs',
  '/bid': 'Build and reuse quotes',
  '/pour-window': 'Weather for the days ahead',
  '/notes': 'What you wrote on site',
  '/crew': 'Your day and the time clock',
  '/tasks': 'Open work across your jobs',
  '/timesheets': 'Hours to approve',
  '/team': 'Who works with you',
  '/subs': 'Crews you hire for part of a job',
  '/partners': 'Companies you share jobs with',
  '/sub-portal': 'Jobs you work on for others',
  '/activity': 'What happened, newest first',
  '/compose': 'Draft a message to a customer',
  '/import': 'Bring in a spreadsheet',
  '/settings': 'Your company, templates and payments',
  '/leads': 'People who called',
  '/quotes': 'Quotes out and waiting',
  '/notifications': 'Alerts and updates',
  '/waiting': 'What an agent needs you to answer',
  '/support': 'Email a person for help',
  '/learn': 'Short guides for everyday work',
}

// Other words a person may type for a screen, never shown: the old names
// among them, so a habit still finds the place.
const SCREEN_WORDS: Record<string, string> = {
  '/': 'home dashboard',
  '/jobs': 'work pipeline',
  '/clients': 'clients',
  '/invoices': 'invoices payments',
  '/analytics': 'analytics margin',
  '/bid': 'bid estimate',
  '/pour-window': 'weather pour',
  '/notes': 'notes field reports',
  '/crew': 'clock',
  '/tasks': 'todo',
  '/timesheets': 'hours time',
  '/team': 'teammates members invite roles',
  '/subs': 'subcontractors vendors trades',
  '/import': 'csv',
  '/settings': 'preferences account profile',
  '/support': 'help contact email question problem',
  '/learn': 'help learn how tutorial video',
}

// Screens the menus reach in other ways (the Jobs tabs, the bell), named
// as their own screens title themselves.
const MORE_SCREENS: NavItem[] = [
  { to: '/leads', label: 'Leads', icon: Target },
  { to: '/quotes', label: 'Quotes', icon: FileText },
  { to: '/notifications', label: 'Notifications', icon: Bell },
]

function screen(item: NavItem): SearchPlace {
  return {
    id: `screen:${item.to}`,
    label: item.label,
    hint: SCREEN_HINTS[item.to] ?? '',
    icon: item.icon,
    to: item.to,
    kind: 'screen',
    words: SCREEN_WORDS[item.to],
    offeredTo: item.offeredTo,
  }
}

/** Every screen once, in the sidebar's order, then the menu's, then the rest, then Help. */
export const SCREENS: SearchPlace[] = (() => {
  const seen = new Set<string>()
  const out: SearchPlace[] = []
  const items = [
    ...sidebarPrimary(true),
    ...SIDEBAR_MORE.flatMap((g) => g.items),
    // Settings, then the groups: Settings sits above them (nav-copy-3).
    ...MENU_ITEMS,
    ...MORE_SCREENS,
    // Workspace's Help group: Support and the quick guides (nav-copy-x1).
    SUPPORT,
    GUIDES,
  ]
  for (const item of items) {
    if (seen.has(item.to)) continue
    seen.add(item.to)
    out.push(screen(item))
  }
  return out
})()

export type PlaceAccess = {
  role: OrgRole | null
  /** Membership is still loading, or failed: nothing is offered yet. */
  pending: boolean
  isPartner: boolean
  /** The company's messaging engine is on, so Inbox exists. */
  engineEnabled: boolean | undefined
  /** The company has agents on (waiting.ts, useAgentsOn), so Waits for you exists. */
  agentsOn?: boolean | undefined
  /** A hardware keyboard is likely: not a touch only screen (TOUCH_ONLY). */
  keyboard?: boolean
}

/**
 * A screen with touch and nothing else, such as a phone or an iPad with
 * no keyboard: the palette hides its key hints by the same query
 * (command-palette.css), and search offers no Keyboard shortcuts there.
 */
export const TOUCH_ONLY = '(hover: none) and (pointer: coarse)'

/**
 * Whether this person may open `to`: the same rule the app shell applies
 * before it draws a screen, so a row never leads to a redirect.
 */
export function placeAllowed(to: string, access: PlaceAccess): boolean {
  const path = to.split('?')[0].split('#')[0]
  if (access.pending) return false
  if (path === '/sub-portal') return access.isPartner
  if (path === INBOX.to && access.engineEnabled !== true) return false
  if (!access.role) return false
  return canViewRoute(access.role, permissionRouteForPath(path))
}

/**
 * Whether search offers this place: the person may open it, and the menu
 * offers it to them (navItems, offeredIn), so Go to never lists a place
 * the menu hides, such as Activity to crew (nav-copy-r1).
 */
export function placeOffered(place: SearchPlace, access: PlaceAccess): boolean {
  if (place.keyboard && access.keyboard !== true) return false
  return placeAllowed(place.to, access) && offeredIn(place, access.role, access.agentsOn)
}

/**
 * The commands and the screens this person is offered. Today sends crew and
 * foremen on to their crew screen (screens/Home.tsx), so for them the two
 * are one place: it is offered once, as Crew (its menu name, nav-copy-15),
 * and typing today finds it.
 */
export function placesFor(access: PlaceAccess, extra: SearchPlace[] = []): { commands: SearchPlace[]; screens: SearchPlace[] } {
  const homeIsCrew = access.role === 'crew' || access.role === 'foreman'
  return {
    commands: [...COMMANDS, ...extra].filter((p) => placeOffered(p, access)),
    screens: SCREENS
      .filter((p) => placeOffered(p, access) && !(homeIsCrew && p.to === '/'))
      .map((p) => (homeIsCrew && p.to === '/crew' ? { ...p, words: [p.words, 'today home'].filter(Boolean).join(' ') } : p)),
  }
}

const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)

/**
 * The places that match what was typed, best first: each typed word must
 * start a word of the name or of the other words, or be a whole word of
 * the hint (so "new" finds New lead but not a hint that says "newest").
 * A name that starts with the text comes first, then a name that holds
 * every word, then the rest, each in the list's own order.
 */
export function matchPlaces(query: string, places: SearchPlace[], limit = 6): SearchPlace[] {
  const typed = words(query)
  if (!typed.length) return []
  const q = typed.join(' ')
  const scored: { place: SearchPlace; score: number; index: number }[] = []
  places.forEach((place, index) => {
    const label = words(place.label)
    const named = [...label, ...words(place.words ?? '')]
    const hint = words(place.hint)
    const found = (t: string) => named.some((w) => w.startsWith(t)) || hint.includes(t)
    if (!typed.every(found)) return
    const score = label.join(' ').startsWith(q) ? 0 : typed.every((t) => label.some((w) => w.startsWith(t))) ? 1 : 2
    scored.push({ place, score, index })
  })
  return scored
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .slice(0, limit)
    .map((s) => s.place)
}
