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

import { MutationCache, QueryCache, QueryClient, onlineManager } from '@tanstack/react-query'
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
      refetchOnWindowFocus: true,
      refetchOnReconnect: true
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

const RETRY_EVERY_MS = 10_000
let retryTimer: ReturnType<typeof setTimeout> | null = null

function isStuck(query: { state: { status: string; fetchStatus: string; error: unknown }; isActive: () => boolean }): boolean {
  return query.state.status === 'error' && query.state.fetchStatus === 'idle' && query.isActive() && errorKind(query.state.error) === 'offline'
}

function retryStuckReads() {
  retryTimer = null
  // Hidden or offline: coming back or reconnecting reads again anyway.
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
  if (!onlineManager.isOnline()) return
  void queryClient.refetchQueries({ type: 'active', predicate: isStuck })
}

if (typeof window !== 'undefined') {
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || retryTimer !== null || !isStuck(event.query)) return
    retryTimer = setTimeout(retryStuckReads, RETRY_EVERY_MS)
  })
  // The server is answering again: do not wait out the gap.
  readHealth.onRecovered(() => {
    if (retryTimer !== null) clearTimeout(retryTimer)
    retryStuckReads()
    window.dispatchEvent(new Event(REFRESH_EVENT))
  })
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
  const saved = () => queryClient.getQueryData<T>(queryKey)
  const before = saved()
  if (!onlineManager.isOnline() && before !== undefined) return before
  try {
    const fresh = await read()
    queryClient.setQueryData(queryKey, fresh)
    return fresh
  } catch (error) {
    const copy = saved()
    if (copy !== undefined && errorKind(error) === 'offline') return copy
    throw error
  }
}
