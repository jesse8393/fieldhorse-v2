// src/lib/queryClient.ts
//
// Single TanStack Query client for the app. Mounted at the root via
// QueryClientProvider in main.jsx. Defaults tuned for a Supabase-backed
// field tool: data is fresh for 30s (avoids refetch storms while a
// contractor taps around), cached 5min, retries once, and refetches on
// window focus so coming back to the PWA shows current data.
//
// Adopting Query incrementally, screens migrate off the manual
// useEffect + fetchAll pattern one at a time. See src/lib/queries.ts
// for the typed hooks.
//
// A query or a save that fails is reported to /api/client-error (see
// reportClientError.ts), so a failure in production is seen by someone.

import { MutationCache, QueryCache, QueryClient, onlineManager } from '@tanstack/react-query'
import { reportClientError } from './reportClientError.ts'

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
      retry: 1,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true
    },
    mutations: {
      retry: 0
    }
  }
})
