import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { MotionConfig } from 'framer-motion'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import { get as idbGet, set as idbSet, del as idbDel } from 'idb-keyval'
import App from './App.tsx'
import AppErrorBoundary from './components/AppErrorBoundary.tsx'
import AppToaster from './components/AppToaster.tsx'
import ThemeLocationSync from './components/ThemeLocationSync.tsx'
import { AuthProvider, sessionSettled } from './contexts/AuthContext.tsx'
import { ProfileProvider } from './contexts/ProfileContext.tsx'
import { MembershipProvider } from './contexts/MembershipContext.tsx'
import { ThemeProvider } from './contexts/ThemeContext.tsx'
import { queryClient } from './lib/queryClient.ts'
import { readSavedCacheAfter, shouldPersistMutation, shouldPersistQuery } from './lib/queryPersistence.ts'
import { isChunkLoadError, recoverFromChunkError } from './lib/lazyWithRetry.ts'
import { isLoadingAhead } from './lib/routePrefetch.ts'
import { installErrorReporting } from './lib/reportClientError.ts'
import { installNumberWheelGuard } from './lib/numberWheel.ts'
// Self hosted variable type remains available in the installed app.
import './styles/fonts.css'
import './styles/tokens.css'
import './styles/global.css'
import './styles/fixes-2026-07.css'
import './styles/v3.css'
// October 2026 redesign overrides for screens not yet rebuilt.
import './styles/redesign.css'
import './styles/fh-components.css'
import './styles/fh-shell.css'
import './styles/page-system.css'
import './styles/light-glass.css'
import './components/experience/workspace-experience.css'
import './styles/owner-workspace.css'
// Loaded LAST so cascade-equal rules win. See file header for context.
import './styles/mobile-keyboard-fix.css'

// Build stamp, emits <meta name="fh-build" content="SHA · ISO"> on
// every load so a live audit can confirm which commit is deployed
// (audit L1). Defines come from vite.config.js. Falls back to "dev"
// when running outside the Vite build.
declare const __FH_BUILD_SHA__: string
declare const __FH_BUILD_AT__: string
if (typeof document !== 'undefined') {
  try {
    const sha = typeof __FH_BUILD_SHA__ === 'string' ? __FH_BUILD_SHA__ : 'dev'
    const at = typeof __FH_BUILD_AT__ === 'string' ? __FH_BUILD_AT__ : ''
    const meta = document.createElement('meta')
    meta.name = 'fh-build'
    meta.content = at ? `${sha} · ${at}` : sha
    document.head.appendChild(meta)
  } catch { /* non-fatal */ }
}

/*
 * ONE-TIME SERVICE WORKER KILL SWITCH (5/17)
 * ------------------------------------------------------
 * The previous VitePWA config did not set skipWaiting, so every shipped
 * update sat in the SW "waiting" state and never activated until every
 * tab closed. End result for the user: weeks of merged design work
 * never reached the browser.
 *
 * This block runs ONCE per browser. It unregisters any installed SW,
 * deletes every Cache Storage entry and sets a localStorage flag so it
 * never runs again. It reloads only when it actually removed something,
 * so a first visit (nothing installed yet) is not loaded twice. After
 * reload the new SW (now built with skipWaiting + clientsClaim)
 * installs cleanly.
 *
 * Safe because:
 *   - guarded by `fh-sw-killed-v2` flag, runs exactly once per browser
 *   - the reload is a one-shot, can't loop (flag is set BEFORE reload)
 *   - on browsers without serviceWorker (rare) it's a no-op
 *   - storage access can throw (blocked site data, some private modes);
 *     the whole block is skipped then instead of blanking the page
 *     before React mounts
 */
if (typeof window !== 'undefined') {
  try {
    const KILL_KEY = 'fh-sw-killed-v2'
    if ('serviceWorker' in navigator && !localStorage.getItem(KILL_KEY)) {
      localStorage.setItem(KILL_KEY, '1')
      Promise.all([
        navigator.serviceWorker.getRegistrations().then((regs) =>
          Promise.all(regs.map((r) => r.unregister())).then(() => regs.length)
        ),
        'caches' in window
          ? caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))).then(() => keys.length))
          : Promise.resolve(0)
      ])
        .then(([removedWorkers, removedCaches]) => {
          if (removedWorkers > 0 || removedCaches > 0) location.reload()
        })
        .catch(() => {})
    }
  } catch { /* storage or service worker access blocked: skip the cleanup */ }
}

// Errors and rejected promises nothing else caught go to /api/client-error.
if (typeof window !== 'undefined') installErrorReporting(window)
installNumberWheelGuard()

// A lazy screen or its styles failed to load. Either a deploy replaced the
// hashed chunks this page was built against, and one reload picks up the
// new build, or the phone has no signal, and a reload would end on the
// browser's error page. lib/lazyWithRetry.ts tells the two apart and
// reloads only for a new build. The error is left to reach the screen's
// boundary, which says the screen is not on the phone yet.
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    const payload = (event as Event & { payload?: unknown }).payload
    // A screen fetched ahead of need (lib/routePrefetch.ts) never reloads
    // the page under someone; the screen's own import decides later.
    if (isChunkLoadError(payload) && !isLoadingAhead()) void recoverFromChunkError(payload)
  })
}

// Offline reads: persist the TanStack Query cache so a cold open with no
// signal still shows jobs / leads / schedule from the last sync instead
// of blank screens. The outbox (lib/outbox.ts) covers the write side.
// `buster` (QUERY_CACHE_VERSION) throws the persisted cache away when it
// changes, so a schema-shaped change never rehydrates stale rows into new
// code. It used to be the build SHA, which wiped the cache on every
// deploy: the first cold open after an update, often at a job site with
// no signal, had nothing to show.
//
// IndexedDB, not localStorage (scaling pass): localStorage caps at ~5MB
// and serializes the WHOLE cache synchronously on the main thread every
// write, visible jank once the book has thousands of rows. idb-keyval is
// async and effectively unbounded. One time cleanup drops the old
// localStorage blob so it stops eating the quota.
try { localStorage.removeItem('fh-query-cache') } catch { /* non-fatal */ }
// Bump only when the shape of persisted query data changes in a way that
// old rows would break the new code.
const QUERY_CACHE_VERSION = 'v2'
// The saved book is read only once the first session of the page load is
// known: if it belongs to another account, the purge runs first.
const queryPersister = createAsyncStoragePersister({
  storage: readSavedCacheAfter(sessionSettled, {
    getItem: (key: string) => idbGet(key).then((v) => v ?? null),
    setItem: (key: string, value: string) => idbSet(key, value),
    removeItem: (key: string) => idbDel(key)
  }),
  key: 'fh-query-cache',
  // Coalesce rapid cache updates (realtime bursts, optimistic patches)
  // into one IDB write instead of one per update.
  throttleTime: 2000
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <BrowserRouter
        future={{
          // Not in a transition: a screen swap whose code is still on its
          // way then shows the shell's loading shape with the screen's
          // name at once. In a transition the old screen stayed up, with
          // the old tab lit, for as long as the code took (UI and UX audit
          // and rescore, states-6). Every lazy part inside a screen has its
          // own boundary, so nothing larger than that part waits.
          v7_startTransition: false,
          v7_relativeSplatPath: true
        }}
      >
        <PersistQueryClientProvider
          client={queryClient}
          // The saved copy is written at most every two seconds, so a reload
          // right after a save can bring back rows from before it. Restored
          // rows show at once but count as old: every screen reads again on
          // open instead of trusting them for the usual 30 seconds.
          onSuccess={() => { void queryClient.invalidateQueries({ refetchType: 'none' }) }}
          persistOptions={{
            persister: queryPersister,
            maxAge: 7 * 24 * 60 * 60 * 1000,
            buster: QUERY_CACHE_VERSION,
            dehydrateOptions: {
              // Only settled, successful reads, never per keystroke
              // searches, and nothing under the 'inbox' key, reads or
              // writes, so a thread, a draft or a send never comes back
              // from the cache (lib/queryPersistence.ts).
              shouldDehydrateQuery: shouldPersistQuery,
              shouldDehydrateMutation: shouldPersistMutation
            }
          }}
        >
          <ThemeProvider>
            <AuthProvider>
              <ProfileProvider>
                <MembershipProvider>
                  {/* Honor the OS Reduce Motion setting app wide: framer-motion
                      then skips transform and layout animations (slides,
                      springs) and keeps fades. */}
                  <MotionConfig reducedMotion="user">
                    {/* Before App so it is listening before any screen's
                        mount effects fire a toast. */}
                    <AppToaster />
                    <ThemeLocationSync />
                    <App />
                  </MotionConfig>
                </MembershipProvider>
              </ProfileProvider>
            </AuthProvider>
          </ThemeProvider>
        </PersistQueryClientProvider>
      </BrowserRouter>
    </AppErrorBoundary>
  </React.StrictMode>
)
