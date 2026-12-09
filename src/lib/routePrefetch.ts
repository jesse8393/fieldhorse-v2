// routePrefetch, speed pass: warm lazy route chunks on nav hover.
//
// Every route below is lazy-loaded in App.tsx; the first visit normally
// pays a chunk download + parse on click. Hovering a sidebar link is a
// strong intent signal, so we fire the same dynamic import() the router
// would, Vite dedupes identical specifiers into the same chunk, so this
// adds zero bundle weight and the router finds the module already cached.
//
// Fire-and-forget: failures are ignored (the router import will retry
// with real error handling on actual navigation).
//
// warmFieldScreens goes further for the screens used at a job site: it
// fetches them soon after the app opens, so they are on the phone before
// the signal drops (UI and UX audit, states-2).
//
// It also answers a tab's first tap (states-6): the router swaps screens
// in a transition, so while a screen's code is still on its way the old
// screen stayed up with the old tab lit. beginRouteSwitch marks that wait,
// so the shell shows the loading shape at once instead.

import { useSyncExternalStore } from 'react'

const ROUTE_CHUNKS: Record<string, () => Promise<unknown>> = {
  '/jobs':        () => import('../screens/Work.tsx'),
  '/leads':       () => import('../screens/leads/LeadsList.tsx'),
  '/quotes':      () => import('../screens/quotes/QuotesList.tsx'),
  // Legacy board paths redirect to /jobs, warm the Work chunk.
  '/work':        () => import('../screens/Work.tsx'),
  '/pipeline':    () => import('../screens/Work.tsx'),
  '/clients':     () => import('../screens/Clients.tsx'),
  '/notes':       () => import('../screens/Notes.tsx'),
  '/schedule':    () => import('../screens/Schedule.tsx'),
  '/activity':    () => import('../screens/Activity.tsx'),
  '/bid':         () => import('../screens/Bid.tsx'),
  '/compose':     () => import('../screens/Compose.tsx'),
  '/analytics':   () => import('../screens/Analytics.tsx'),
  '/invoices':    () => import('../screens/Invoices.tsx'),
  '/inbox':       () => import('../screens/inbox/Inbox.tsx'),
  '/notifications': () => import('../screens/Notifications.tsx'),
  '/search':      () => import('../screens/Search.tsx'),
  '/new':         () => import('../screens/New.tsx'),
  '/settings':    () => import('../screens/Settings.tsx'),
  '/pour-window': () => import('../screens/PourWindow.tsx'),
  '/subs':        () => import('../screens/Subs.tsx'),
  '/partners':    () => import('../screens/Partners.tsx'),
  '/team':        () => import('../screens/Team.tsx'),
  '/crew':        () => import('../screens/Crew.tsx'),
  '/tasks':       () => import('../screens/Tasks.tsx'),
  '/timesheets':  () => import('../screens/Timesheets.tsx'),
  '/sub-portal':  () => import('../screens/SubPortal.tsx'),
  '/import':      () => import('../screens/Importer.tsx'),
  '/workspace':   () => import('../screens/Workspace.tsx'),
  '/waiting':     () => import('../screens/waiting/WaitingList.tsx'),
  // Pages outside the shell that open from inside it: Today's Quick
  // guides and the Support page the Inbox and Menu link to.
  '/learn':       () => import('../screens/Learn.tsx'),
  '/support':     () => import('../screens/Support.tsx')
}

const warmed = new Set<string>()
const ready = new Set<string>()

function pathOf(to: string) {
  return to.split('?')[0].split('#')[0]
}

// Imports made ahead of need, here and in warmFieldScreens. One that fails
// is nobody's problem yet: main.tsx leaves it alone, and the screen's own
// import decides what to do when the person opens it.
let ahead = 0

export function isLoadingAhead(): boolean {
  return ahead > 0
}

/** Import a chunk ahead of need. Resolves true when it loaded; never throws. */
export function loadAhead(load: () => Promise<unknown>): Promise<boolean> {
  ahead += 1
  return load().then(() => true, () => false).finally(() => { ahead -= 1 })
}

/** Prefetch the lazy chunk for a nav destination ('/jobs?view=doing' ok). */
export function prefetchRoute(to: string) {
  const path = pathOf(to)
  if (warmed.has(path)) return
  const load = ROUTE_CHUNKS[path]
  if (!load) return
  warmed.add(path)
  void loadAhead(load).then((ok) => { if (ok) ready.add(path); else warmed.delete(path) })
}

/** Whether a destination's screen loads its code on demand. */
export function hasRouteChunk(to: string): boolean {
  return Boolean(ROUTE_CHUNKS[pathOf(to)])
}

/** Whether the screen at this destination can show without waiting for code. */
export function routeReady(to: string): boolean {
  const path = pathOf(to)
  return ready.has(path) || !ROUTE_CHUNKS[path]
}

let pending: string | null = null
const listeners = new Set<() => void>()

function setPending(next: string | null) {
  if (pending === next) return
  pending = next
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/**
 * A click the app handles itself: the main button with no key held. A
 * Command, Control, Shift or middle click opens a new tab or window, and
 * this page does not move.
 */
export function isPlainClick(e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean }) {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.defaultPrevented
}

/**
 * A tab was tapped. When its screen's code is not in yet, the shell shows
 * the loading shape for it until the route changes (endRouteSwitch);
 * a screen already in hand swaps as before, with no flash.
 */
export function beginRouteSwitch(to: string) {
  prefetchRoute(to)
  if (!routeReady(to)) setPending(pathOf(to))
}

/** The route has changed: the screen takes over from the loading shape. */
export function endRouteSwitch() {
  setPending(null)
}

/** The destination whose code the shell is waiting for, or null. */
export function usePendingRoute(): string | null {
  return useSyncExternalStore(subscribe, () => pending, () => null)
}

// The screens a crew opens at a job site, and the parts of the job page
// that load on demand (its photos, tasks and schedule). Where a service
// worker runs it already keeps every screen; in the App Store shell's web
// view and in a browser without one, a screen first opened in a dead zone
// had no code to run. So once the app is up and the signal is good, these
// are fetched in the background, one at a time, a few hundred kilobytes in
// all. The order is how much a person in the field needs each one.
export const FIELD_SCREENS: Array<() => Promise<unknown>> = [
  () => import('../screens/Work.tsx'),
  () => import('../screens/ContactDetail/index.tsx'),
  () => import('../screens/ContactDetail/tabs/Files.tsx'),
  () => import('../screens/ContactDetail/tabs/Details.tsx'),
  () => import('../screens/Schedule.tsx'),
  () => import('../screens/Capture.tsx'),
  () => import('../screens/Crew.tsx'),
  () => import('../screens/Tasks.tsx'),
  () => import('../screens/Notes.tsx'),
  () => import('../screens/Clients.tsx'),
  () => import('../screens/ClientDetail.tsx')
]

// The screens off the dock a person opens most: the header's bell, New,
// Search and Menu, and from Menu, Settings, Team and Tasks. Their code was
// fetched on the tap, so the first one in a visit waited on it (states-6).
// Once the app is up they are fetched in the background, after the dock's.
// Quick guides and Support are pages outside the shell that open from it;
// every role may open them (states-6 review).
export const OFF_DOCK_SCREENS = ['/notifications', '/new', '/search', '/workspace', '/settings', '/team', '/tasks', '/learn', '/support'] as const
const OPEN_TO_ALL = new Set<string>(['/learn', '/support'])

/**
 * Fetch the code of the off dock screens this person may open. Skipped on
 * the dev server, which would compile them on every page load. Returns how
 * many were asked for, for the tests.
 */
export function warmOffDockScreens(
  canOpen: (path: string) => boolean,
  { enabled = import.meta.env.PROD, prefetch = prefetchRoute }: { enabled?: boolean; prefetch?: (to: string) => void } = {}
): number {
  if (!enabled) return 0
  let asked = 0
  for (const path of OFF_DOCK_SCREENS) {
    if (!OPEN_TO_ALL.has(path) && !canOpen(path)) continue
    prefetch(path)
    asked += 1
  }
  return asked
}

const WARM_AFTER_MS = 3000
let warming = false

type WarmEnv = {
  /** False skips the work: the dev server would compile every screen on each page load. */
  enabled: boolean
  online: () => boolean
  saveData: () => boolean
  /** Run when the browser is idle. */
  idle: (run: () => void) => void
  whenOnline: (run: () => void) => void
  screens: Array<() => Promise<unknown>>
}

/**
 * Fetch the field screens one after another while the browser is idle.
 * Stops at the first one that fails (no signal, or a new build) and picks
 * up when the signal is back. Skipped when the person asked the browser to
 * save data. Resolves with how many were fetched, for the tests.
 */
export function warmScreens(env: WarmEnv): Promise<number> {
  return new Promise((resolve) => {
    if (!env.enabled || env.saveData()) { resolve(0); return }
    let next = 0
    const step = () => {
      if (next >= env.screens.length) { resolve(next); return }
      if (!env.online()) { env.whenOnline(() => env.idle(step)); return }
      void loadAhead(env.screens[next]).then((ok) => {
        if (!ok) { resolve(next); return }
        next += 1
        env.idle(step)
      })
    }
    env.idle(step)
  })
}

/** Start warming once per page load, a few seconds after the app is up. */
export function warmFieldScreens() {
  if (warming || typeof window === 'undefined') return
  warming = true
  const idle = (run: () => void) => {
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => run(), { timeout: 4000 })
    else window.setTimeout(run, 300)
  }
  window.setTimeout(() => {
    void warmScreens({
      enabled: import.meta.env.PROD,
      online: () => navigator.onLine !== false,
      saveData: () => Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData),
      idle,
      whenOnline: (run) => window.addEventListener('online', run, { once: true }),
      screens: FIELD_SCREENS
    })
  }, WARM_AFTER_MS)
}
