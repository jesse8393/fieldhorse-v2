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
  '/workspace':   () => import('../screens/Workspace.tsx')
}

const warmed = new Set<string>()
const ready = new Set<string>()

function pathOf(to: string) {
  return to.split('?')[0].split('#')[0]
}

/** Prefetch the lazy chunk for a nav destination ('/jobs?view=doing' ok). */
export function prefetchRoute(to: string) {
  const path = pathOf(to)
  if (warmed.has(path)) return
  const load = ROUTE_CHUNKS[path]
  if (!load) return
  warmed.add(path)
  load().then(() => { ready.add(path) }, () => { warmed.delete(path) })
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
