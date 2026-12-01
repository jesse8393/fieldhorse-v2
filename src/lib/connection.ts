// What the app says about its connection, in one place.
//
// The shell shows one quiet line under the header (ConnectionLine), on
// every screen, so nobody has to guess why a list is not moving:
//
//   no signal   "Offline. Showing what was saved at 9:41 am."
//
// The words here are pure functions of what is known, so they can be
// tested without a browser. The line reads the same connection state as
// the sync pill (components/fh/SyncPill.tsx).

import { useSyncExternalStore } from 'react'
import { onlineManager, type QueryClient } from '@tanstack/react-query'
import { timeOfDay } from './dates.ts'

/**
 * True while TanStack's reads run. Offline they pause, and a paused read
 * with nothing saved has nothing to show: the screen says so instead of
 * shimmering (components/RecordLoading.tsx).
 */
export function useOnline(): boolean {
  return useSyncExternalStore(
    (listener) => onlineManager.subscribe(listener),
    () => onlineManager.isOnline(),
    () => true
  )
}

/**
 * When the oldest thing on screen was read from the server: the earliest
 * successful read among the queries a mounted screen is using. Flags and
 * counts (a query whose data is not a row or a list) are left out, since
 * they are not what the person is looking at. Null when nothing on screen
 * came from a saved read.
 */
export function oldestSavedAt(client: QueryClient): number | null {
  let oldest: number | null = null
  for (const query of client.getQueryCache().findAll({ type: 'active' })) {
    const { data, dataUpdatedAt } = query.state
    if (!dataUpdatedAt || data === null || typeof data !== 'object') continue
    if (oldest === null || dataUpdatedAt < oldest) oldest = dataUpdatedAt
  }
  return oldest
}

/** "phone", "tablet" or "computer": what the person is holding, so the words are true. */
export function deviceWord(): 'phone' | 'tablet' | 'computer' {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'phone'
  if (window.matchMedia('(max-width: 599px)').matches) return 'phone'
  return window.matchMedia('(pointer: coarse)').matches ? 'tablet' : 'computer'
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

/** "at 9:41 am", "yesterday at 4:12 pm" or "on Nov 28 at 4:12 pm". */
export function savedAtWords(savedAt: number, now: number): string {
  const then = new Date(savedAt)
  const today = new Date(now)
  const time = timeOfDay(then)
  if (sameDay(then, today)) return `at ${time}`
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (sameDay(then, yesterday)) return `yesterday at ${time}`
  const day = then.toLocaleDateString('en-US', {
    month: 'short', day: 'numeric',
    ...(then.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' as const })
  })
  return `on ${day} at ${time}`
}

export type ConnectionInput = {
  /** navigator.onLine, as the sync pill reads it. */
  online: boolean
  /** Changes waiting in the outboxes. */
  queued: number
  /** oldestSavedAt, or null. */
  savedAt: number | null
  now: number
}

export type ConnectionMessage = {
  kind: 'offline'
  text: string
}

/** The line under the header, or null when there is nothing to say. */
export function connectionMessage({ online, queued, savedAt, now }: ConnectionInput): ConnectionMessage | null {
  if (online) return null
  const n = Number.isFinite(queued) && queued > 0 ? Math.floor(queued) : 0
  const parts = ['Offline.']
  // With nothing saved on screen there is no time to give, and the screen
  // itself says what is missing.
  if (savedAt) parts.push(`Showing what was saved ${savedAtWords(savedAt, now)}.`)
  if (n > 0) parts.push(`${n === 1 ? '1 change' : `${n} changes`} will sync when the signal is back.`)
  return { kind: 'offline', text: parts.join(' ') }
}
