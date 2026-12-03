// The browser tab title for each signed in screen (WCAG 2.4.2): the
// screen's name, then the app's, so every screen reads differently in the
// tab list, the history and to a screen reader. AppShell sets it on each
// route change and reads the name out in a polite live region.
//
// One name per screen (nav-copy-15): a screen the menu, the bar or the dock
// opens is named as its entry in navItems is labelled, and any other screen
// as its heading reads. pageTitle.test.ts holds the first to navItems.

export const APP_NAME = 'Fieldhorse'

// First match wins, so a record's own screens come before the record.
const SCREENS: Array<[RegExp, string]> = [
  [/^\/$/, 'Today'],
  [/^\/(jobs|work|pipeline)$/, 'Jobs'],
  [/^\/jobs\/new$/, 'New job'],
  [/^\/jobs\/[^/]+\/payment$/, 'Collect payment'],
  [/^\/jobs\/[^/]+\/complete$/, 'Mark complete'],
  [/^\/jobs\/[^/]+\/follow-up$/, 'Set follow up'],
  [/^\/jobs\/[^/]+\/partner$/, 'Invite a partner'],
  [/^\/jobs\/[^/]+\/more$/, 'More for this job'],
  [/^\/jobs\/[^/]+$/, 'Job'],
  [/^\/leads$/, 'Leads'],
  [/^\/leads\/new$/, 'New lead'],
  [/^\/leads\/[^/]+$/, 'Lead'],
  [/^\/quotes$/, 'Quotes'],
  [/^\/quotes\/new$/, 'New quote'],
  [/^\/quotes\/[^/]+\/terms$/, 'Scope and terms'],
  [/^\/quotes\/[^/]+\/preview$/, 'Proposal preview'],
  [/^\/quotes\/[^/]+\/approve$/, 'Lock the approved quote'],
  [/^\/quotes\/[^/]+$/, 'Quote'],
  [/^\/invoices$/, 'Money'],
  [/^\/invoices\/new$/, 'New invoice'],
  [/^\/invoices\/[^/]+\/payment$/, 'Collect payment'],
  [/^\/invoices\/[^/]+\/edit$/, 'Edit invoice'],
  [/^\/invoices\/[^/]+\/remind$/, 'Send a reminder'],
  [/^\/invoices\/[^/]+$/, 'Invoice'],
  [/^\/clients$/, 'Customers'],
  [/^\/clients\/new$/, 'New customer'],
  [/^\/clients\/merge$/, 'Merge duplicates'],
  [/^\/clients\/[^/]+\/statement$/, 'Customer statement'],
  [/^\/clients\/[^/]+$/, 'Customer'],
  [/^\/schedule$/, 'Schedule'],
  [/^\/schedule\/new$/, 'Add event'],
  [/^\/schedule\/[^/]+\/edit$/, 'Edit event'],
  [/^\/new$/, 'New'],
  [/^\/capture$/, 'Capture'],
  [/^\/search$/, 'Search'],
  [/^\/shortcuts$/, 'Keyboard shortcuts'],
  [/^\/workspace$/, 'Workspace'],
  [/^\/notifications$/, 'Notifications'],
  [/^\/inbox(\/.*)?$/, 'Inbox'],
  [/^\/waiting(\/[^/]+)?$/, 'Waits for you'],
  // The menu says Field reports: Notes or Field reports is the owner's
  // naming call, settled by the rename pass, so it stays as it is here.
  [/^\/notes$/, 'Notes'],
  [/^\/activity$/, 'Activity'],
  [/^\/analytics$/, 'Reports'],
  [/^\/pour-window$/, 'Forecast'],
  [/^\/bid$/, 'Quote builder'],
  [/^\/compose$/, 'Compose'],
  [/^\/import$/, 'Import'],
  [/^\/settings$/, 'Settings'],
  [/^\/templates$/, 'Templates'],
  [/^\/team\/invite$/, 'Invite teammate'],
  [/^\/team$/, 'Team'],
  [/^\/crew$/, 'Crew'],
  [/^\/timesheets\/[^/]+\/edit$/, 'Edit times'],
  [/^\/timesheets$/, 'Timesheets'],
  [/^\/tasks$/, 'Tasks'],
  [/^\/subs\/new$/, 'New sub'],
  [/^\/subs\/[^/]+$/, 'Sub'],
  [/^\/subs$/, 'Subs'],
  [/^\/partners$/, 'Partners'],
  [/^\/sub-portal\/profile$/, 'Sub portal profile'],
  [/^\/sub-portal$/, 'Sub portal'],
  [/^\/miles\/new$/, 'Log miles'],
  [/^\/learn$/, 'Quick guides'],
]

/**
 * The pages outside the signed in shell that name themselves in the tab
 * from their own heading (a11y-14). A customer's document link (/p/) is
 * not one: it names the contractor.
 */
const PUBLIC_PAGES = /^\/(login|reset-password|privacy|terms|support|learn|onboarding|invite\/[^/]+|partner-invite\/[^/]+)?$/

/** Whether the page at this path is one of PUBLIC_PAGES (the welcome page is /). */
export function isPublicPage(pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  return PUBLIC_PAGES.test(path)
}

/** The welcome page's name: its heading is a slogan, so the tab says what the app is. */
export const WELCOME = 'Field operations for contractors'

/**
 * A public page's name from its heading: "Reset your password." reads
 * Reset your password. Quick guides opens on a line of welcome, so it is
 * named as the menu row that opens it reads, and the welcome page (the
 * root, signed out) as what the app is (WCAG 2.4.2).
 */
export function publicPageName(pathname: string, heading: string): string | null {
  if (/^\/learn\/?$/.test(pathname)) return screenName('/learn')
  if (pathname === '/') return WELCOME
  const name = heading.replace(/\s+/g, ' ').trim().replace(/(?<!\.)\.$/, '')
  return name || null
}

/** The screen's own name, or null for a path no signed in screen owns. */
export function screenName(pathname: string): string | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  for (const [pattern, name] of SCREENS) if (pattern.test(path)) return name
  return null
}

/** The shell's not found screen, the one a path no screen owns opens. */
export const NOT_FOUND = 'Page not found'

/** The screens that show one record, headed with that record's name. */
const RECORDS = new Set(['Job', 'Lead', 'Quote', 'Invoice', 'Customer'])

/** Whether the screen at this path shows one record (a job, a quote...). */
export function isRecordScreen(pathname: string): boolean {
  return RECORDS.has(screenName(pathname) ?? '')
}

/**
 * The record's name as its heading shows it, or null while the heading
 * still stands in for it (empty, inside a region that is loading, or the
 * screen's own name, as an invoice reads Invoice until it has loaded).
 */
export function recordName(heading: string, screen: string, loading = false): string | null {
  const name = heading.replace(/\s+/g, ' ').trim()
  if (loading || !name || name.toLowerCase() === screen.toLowerCase()) return null
  return name
}

/**
 * "Quotes · Fieldhorse"; a path no screen owns is the not found screen. A
 * record's name leads once it has loaded: "Slab + trench · Job · Fieldhorse".
 */
export function pageTitle(pathname: string, record?: string | null): string {
  const screen = `${screenName(pathname) ?? NOT_FOUND} · ${APP_NAME}`
  return record ? `${record} · ${screen}` : screen
}
