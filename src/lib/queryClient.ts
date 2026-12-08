// src/lib/queryClient.ts
//
// Single TanStack Query client for the app. Mounted at the root via
// QueryClientProvider in main.jsx. Defaults tuned for a Supabase-backed
// field tool: data is fresh for 30s (avoids refetch storms while a
// contractor taps around), kept for seven days, retries a server error
// once, and refetches on window focus so coming back to the PWA shows
// current data.
//
// Adopting Query incrementally, screens migrate off the manual
// useEffect + fetchAll pattern one at a time. See src/lib/queries.ts
// for the typed hooks.
//
// A query or a save that fails is reported to /api/client-error (see
// reportClientError.ts), so a failure in production is seen by someone.

import { MutationCache, QueryCache, QueryClient, focusManager, onlineManager, type Query } from '@tanstack/react-query'
import { reportClientError } from './reportClientError.ts'
import { errorKind } from './serviceErrors.ts'
import { readHealth } from './readHealth.ts'
import { REFRESH_EVENT } from './refreshOnReturn.ts'

// TanStack takes the phone to be online until the browser fires an
// "offline" event. An app opened in a dead zone gets no such event, so
// every read was sent, failed after its retries, and the saved lists grew
// red "could not refresh" cards about 15 seconds in (UI and UX audit,
// states-3). Starting from what the browser reports pauses the reads
// instead: the saved data stays as it is, and they run when the "online"
// event comes.
if (typeof navigator !== 'undefined' && navigator.onLine === false) onlineManager.setOnline(false)

/**
 * A read that failed with nothing to show: the screen shows its error
 * card. Read again the usual way it goes back to loading, gray rows with
 * no Try again, until it fails again (states-r2), so the app reads it
 * again quietly instead (retryQuietly below).
 */
function failedEmpty(query: { state: { status: string; data: unknown } }): boolean {
  return query.state.status === 'error' && query.state.data === undefined
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: (error) => reportClientError('query', error) }),
  mutationCache: new MutationCache({ onError: (error) => reportClientError('mutation', error) }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Seven days, matching the persister's maxAge in main.tsx. TanStack's
      // persistence guidance is gcTime at least as long as maxAge, or a
      // query collected from memory drops out of the next persisted
      // snapshot and an offline cold open finds nothing. Memory cost is
      // modest: these are row lists, not blobs.
      gcTime: 7 * 24 * 60 * 60 * 1000,
      // One more try for a server error. Not for a read that got no answer:
      // the client library has already asked four times over seven seconds
      // (supabase-js retries a GET that dies), and a second round on top
      // kept a screen shimmering for 15 seconds before it said anything
      // (UI and UX audit, states-7). The read is tried again in the
      // background instead, see retryStuckReads below.
      retry: (failureCount, error) => failureCount < 1 && errorKind(error) !== 'offline',
      // Coming back and reconnecting read again, except a read whose error
      // card is on screen: that one is read again quietly (below).
      refetchOnWindowFocus: (query) => !failedEmpty(query),
      refetchOnReconnect: (query) => !failedEmpty(query)
    },
    mutations: {
      retry: 0
    }
  }
})

// ---- Reads that died for lack of signal are tried again ----
//
// A screen whose read got no answer shows its error with Try again after
// one round of tries. The app does not stop there: while that screen is
// open and the browser says it is online, the read is sent again every 10
// seconds, and at once when any other read is answered. When it lands the
// data takes the error's place with no tap. The gap stays short on
// purpose: it keeps the line under the header ("Can't reach Fieldhorse.
// Still trying.") steadily in place instead of coming and going, and a
// read that never reaches the server costs it nothing. A screen that reads
// by hand (not through a query) hears the moment reads are answered again
// as the "fh:refresh" event (lib/refreshOnReturn.ts).
//
// A read with nothing to show is read quietly. Sent again the usual way it
// goes back to loading, so every 17 seconds the error card and its Try
// again turned back into gray rows, then came back (UI and UX rescore,
// states-r2). A quiet read runs the query's own read beside the query: a
// failure changes nothing on screen, and an answer replaces the card. Only
// the person's own Try again shows loading again. Coming back to the app
// and the signal returning read such a query quietly too. A read that has
// rows on screen is sent again the usual way: it never goes back to
// loading, and its answer must replace the rows (states-r2 review).

const RETRY_EVERY_MS = 10_000
let retryTimer: ReturnType<typeof setTimeout> | null = null
const quietReads = new Set<string>()

function isStuck(query: { state: { status: string; fetchStatus: string; error: unknown }; isActive: () => boolean }): boolean {
  return query.state.status === 'error' && query.state.fetchStatus === 'idle' && query.isActive() && errorKind(query.state.error) === 'offline'
}

/** Read a query again without putting it back to loading. Never throws. */
async function retryQuietly(query: Query): Promise<void> {
  const read = query.options.queryFn
  // A list read page by page is read again the usual way.
  if (typeof read !== 'function' || (query.options as { behavior?: unknown }).behavior) {
    await queryClient.refetchQueries({ queryKey: query.queryKey, exact: true, type: 'active' }).catch(() => {})
    return
  }
  if (quietReads.has(query.queryHash)) return
  quietReads.add(query.queryHash)
  try {
    const context = { client: queryClient, queryKey: query.queryKey, meta: query.meta, signal: new AbortController().signal }
    const data = await (read as (context: unknown) => unknown)(context)
    // The person's own Try again may have landed first: it decides.
    if (data !== undefined && query.state.data === undefined) queryClient.setQueryData(query.queryKey, data)
  } catch {
    // The card stays as it is.
  } finally {
    quietReads.delete(query.queryHash)
  }
}

function scheduleStuckRetry() {
  if (retryTimer !== null) return
  if (queryClient.getQueryCache().findAll({ type: 'active', predicate: isStuck }).length === 0) return
  retryTimer = setTimeout(retryStuckReads, RETRY_EVERY_MS)
}

function retryStuckReads() {
  retryTimer = null
  // Hidden or offline: coming back or reconnecting reads again anyway.
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
  if (!onlineManager.isOnline()) return
  const stuck = queryClient.getQueryCache().findAll({ type: 'active', predicate: isStuck })
  const withRows = queryClient.refetchQueries({ type: 'active', predicate: (query) => isStuck(query) && !failedEmpty(query) }).catch(() => {})
  void Promise.all([withRows, ...stuck.filter(failedEmpty).map(retryQuietly)]).then(scheduleStuckRetry)
}

/** Every error card on screen reads again quietly: the app is back in front, or the signal is. */
function retryFailedQuietly() {
  if (!onlineManager.isOnline()) return
  for (const query of queryClient.getQueryCache().findAll({ type: 'active', predicate: failedEmpty })) void retryQuietly(query)
}

if (typeof window !== 'undefined') {
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || !isStuck(event.query)) return
    scheduleStuckRetry()
  })
  // The server is answering again: do not wait out the gap.
  readHealth.onRecovered(() => {
    if (retryTimer !== null) clearTimeout(retryTimer)
    retryStuckReads()
    window.dispatchEvent(new Event(REFRESH_EVENT))
  })
  focusManager.subscribe((focused) => { if (focused) retryFailedQuietly() })
  onlineManager.subscribe((online) => { if (online) retryFailedQuietly() })
}

// ---- Screens that read by hand keep their last answer ----
//
// Tasks, Team and Timesheets read by hand, not through a query, so the
// offline cache never had them: with no signal they shimmered and then
// said they could not load, while every other screen showed what it had
// read (UI and UX rescore, states-3). keptRead keeps each answer in this
// client under ['kept', ...key], which the offline cache saves like any
// other read. With no signal it hands back that copy at once, and a read
// that dies for lack of signal hands it back too; any other failure is
// still the screen's to show. Sign out clears it with the rest of the cache.

export async function keptRead<T>(key: readonly unknown[], read: () => Promise<T>): Promise<T> {
  const queryKey = ['kept', ...key]
  const path = screenPath()
  const saved = () => queryClient.getQueryData<T>(queryKey)
  const before = saved()
  if (!onlineManager.isOnline() && before !== undefined) {
    showKept(queryKey, path)
    return before
  }
  try {
    const fresh = await read()
    queryClient.setQueryData(queryKey, fresh)
    showKept(queryKey, null)
    return fresh
  } catch (error) {
    const copy = saved()
    const offline = copy !== undefined && errorKind(error) === 'offline'
    showKept(queryKey, offline ? path : null)
    if (offline) return copy
    throw error
  }
}

// The kept copies on show in place of a read, by the screen that showed
// them. No query on screen holds them, so the line under the header said
// only "Offline." there; it now says when they were read, as it does on
// every other screen (states-3 review). A read that lands takes its copy
// off, and a copy no longer in the cache (signed out) counts for nothing.
const keptOnShow = new Map<string, { queryKey: readonly unknown[]; path: string }>()
const keptListeners = new Set<() => void>()

function screenPath(): string {
  return typeof window === 'undefined' ? '' : window.location.pathname
}

function showKept(queryKey: readonly unknown[], path: string | null) {
  const id = JSON.stringify(queryKey)
  if (path === null) {
    if (!keptOnShow.delete(id)) return
  } else keptOnShow.set(id, { queryKey, path })
  keptListeners.forEach((listener) => listener())
}

/** When the oldest kept copy on show at this path was read, or null. */
export function keptSavedAt(path: string): number | null {
  let oldest: number | null = null
  for (const shown of keptOnShow.values()) {
    if (shown.path !== path) continue
    const at = queryClient.getQueryState(shown.queryKey)?.dataUpdatedAt
    if (at && (oldest === null || at < oldest)) oldest = at
  }
  return oldest
}

/** Hear when a kept copy goes on show or comes off. */
export function subscribeKept(listener: () => void): () => void {
  keptListeners.add(listener)
  return () => { keptListeners.delete(listener) }
}

/**
 * Change the kept copy the way the screen changed what it shows, once the
 * server has taken the change. A screen that changes its rows in place (a
 * task done, a punch approved) and does not read again would otherwise
 * bring the old rows back with no signal, as if the work were not done
 * (states-3 review). The copy keeps the time it was read.
 */
export function updateKept<T>(key: readonly unknown[], change: (copy: T) => T): void {
  const queryKey = ['kept', ...key]
  const state = queryClient.getQueryState<T>(queryKey)
  if (state?.data === undefined) return
  queryClient.setQueryData<T>(queryKey, change(state.data), { updatedAt: state.dataUpdatedAt })
}
