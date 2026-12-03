// A screen's code that fails to load: a new build, or no signal.
//
// Route screens and sections are split into hashed chunks. Two things make
// the import of one fail, and they need opposite answers.
//
// A deploy landed while the app was open (or an installed PWA woke on an
// old index.html): the old chunk names are gone, the request comes back as
// a 404 or as the SPA page, and the import fails. One reload fetches the
// new build and fixes it. The reload is one shot per build: a
// sessionStorage key that includes the build id records the attempt, so a
// chunk that is genuinely broken shows the error screen instead of
// reloading forever. Without storage there is no way to remember the
// attempt, so no automatic reload.
//
// The phone has no signal: a reload then has nothing to load, and the
// person lands on the browser's error page with whatever they were doing
// thrown away. So before any reload the chunk is asked for once more
// (recoverFromChunkError). No answer means no signal: the app stays up,
// the screen says it is not on the phone yet (ScreenNotLoadedError, shown
// by RouteErrorBoundary) and it opens when the signal is back.

import { createElement, lazy, useSyncExternalStore, type ComponentProps, type ComponentType } from 'react'

declare const __FH_BUILD_SHA__: string

const RELOAD_KEY_PREFIX = 'fh:chunk-reload:'

const CHUNK_ERROR = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i

export function isChunkLoadError(err: unknown): boolean {
  if (!err) return false
  const name = (err as { name?: unknown }).name
  if (name === 'ChunkLoadError') return true
  const message = (err as { message?: unknown }).message
  return CHUNK_ERROR.test(typeof message === 'string' ? message : String(err))
}

function buildId(): string {
  return typeof __FH_BUILD_SHA__ === 'string' ? __FH_BUILD_SHA__ : 'dev'
}

function browserOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false
}

/**
 * Reload the page to pick up the new build, at most once per build per
 * tab. Returns true when a reload was started. Never while the browser
 * reports no connection: the reload would end on its error page.
 */
export function reloadOnceForStaleChunk(): boolean {
  if (typeof window === 'undefined') return false
  if (!browserOnline()) return false
  const key = `${RELOAD_KEY_PREFIX}${buildId()}`
  try {
    if (window.sessionStorage.getItem(key)) return false
    window.sessionStorage.setItem(key, String(Date.now()))
  } catch {
    return false
  }
  window.location.reload()
  return true
}

/**
 * The screen's code could not be fetched because there is no signal. It
 * carries `retry`, which asks for the code again; a boundary that shows
 * this calls it and renders its children again.
 */
export class ScreenNotLoadedError extends Error {
  retry: () => void
  /** When the code was found missing. */
  at = Date.now()
  constructor(cause: unknown, retry: () => void) {
    super('This screen is not on the phone yet')
    this.name = 'ScreenNotLoadedError'
    ;(this as { cause?: unknown }).cause = cause
    this.retry = retry
  }
}

export function isScreenNotLoaded(err: unknown): err is ScreenNotLoadedError {
  return !!err && (err as { name?: unknown }).name === 'ScreenNotLoadedError' && typeof (err as { retry?: unknown }).retry === 'function'
}

// React.lazy throws the same failure again on every later visit. One met
// a while after it was found, while the browser reports a signal, is an
// old answer from an earlier visit (the signal came back without the
// browser ever saying it was gone), so a boundary asks again at once
// instead of saying there is no signal.
const STALE_AFTER_MS = 5000

export function isStaleNotLoaded(err: unknown, now: number = Date.now()): err is ScreenNotLoadedError {
  if (!isScreenNotLoaded(err) || !browserOnline()) return false
  const at = (err as { at?: unknown }).at
  return typeof at === 'number' && now - at > STALE_AFTER_MS
}

// The failed file, when the browser names it (Chrome and Firefox do, and
// Vite's CSS preload gives a path). Safari does not, so this module's own
// file stands in: the same server, the same build.
const NAMED_FILE = /(https?:\/\/[^\s'")]+|\/[\w./@-]+\.(?:m?js|css|tsx?))/

export function chunkUrl(err: unknown, origin: string, fallback: string): string {
  const message = (err as { message?: unknown } | null)?.message
  const named = typeof message === 'string' ? NAMED_FILE.exec(message)?.[1] : undefined
  try {
    const url = new URL(named || fallback, origin)
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      // Its own address, so no cache answers for the server.
      url.searchParams.set('fh-signal', String(Date.now()))
      return url.href
    }
  } catch { /* fall through to the origin */ }
  return `${origin}/?fh-signal=${Date.now()}`
}

const PROBE_TIMEOUT_MS = 4000

/** True when the server answers at all. A 404 is an answer: the build changed. */
async function serverAnswers(err: unknown): Promise<boolean> {
  if (!browserOnline()) return false
  if (typeof window === 'undefined' || typeof fetch !== 'function') return true
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
  try {
    // HEAD: nothing to download, and the service worker leaves it alone.
    await fetch(chunkUrl(err, window.location.origin, import.meta.url), { method: 'HEAD', cache: 'no-store', signal: controller.signal })
    return true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

export type ChunkRecovery =
  // The page is reloading for the new build.
  | 'reloading'
  // No signal: stay in the app and say the screen is not on the phone yet.
  | 'offline'
  // The server answers and a reload was already tried: a real error.
  | 'failed'

let recovering: Promise<ChunkRecovery> | null = null

/**
 * Decide what a failed chunk needs. `asked` is a person's Try again (or the
 * signal coming back while they wait): then the reload is not held to once
 * per build, because the browser will not fetch a failed import a second
 * time on the same page (Chrome keeps the failure), so a reload is the
 * only way to the screen.
 */
export function recoverFromChunkError(err: unknown, opts: { asked?: boolean } = {}): Promise<ChunkRecovery> {
  if (recovering) return recovering
  const run = (async (): Promise<ChunkRecovery> => {
    if (!(await serverAnswers(err))) return 'offline'
    if (opts.asked && typeof window !== 'undefined') {
      window.location.reload()
      return 'reloading'
    }
    return reloadOnceForStaleChunk() ? 'reloading' : 'failed'
  })()
  recovering = run
  // A reload in progress stays the answer for every later caller.
  void run.then((outcome) => { if (outcome !== 'reloading') recovering = null }, () => { recovering = null })
  return run
}

// Stays pending: the page is about to reload, so keep showing the
// Suspense fallback instead of flashing an error card.
function untilReload<T>(): Promise<T> {
  return new Promise<T>(() => {})
}

/**
 * React.lazy for a screen. A failed import reloads once when the build
 * changed, and with no signal throws ScreenNotLoadedError to the nearest
 * boundary. React.lazy keeps a failure for good, so each retry gets a new
 * lazy component behind the same wrapper.
 *
 * An attempt that failed for want of a signal is stale once the browser
 * reports the signal back, whether or not the screen is on show then (the
 * person may have gone Back to another screen): the 'online' event swaps
 * in a fresh attempt, so the next visit asks for the code again instead
 * of saying there is still no signal.
 */
export function lazyWithRetry<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>): ComponentType<ComponentProps<T>> {
  const listeners = new Set<() => void>()
  let asked = false
  // Counts attempts, so a stale attempt's 'online' wait knows whether a
  // newer one has already replaced it.
  let generation = 0

  function retry() {
    asked = true
    current = attempt()
    for (const listener of listeners) listener()
  }

  function attempt() {
    const mine = ++generation
    return lazy(() =>
      factory().then(
        // Empty result: nothing to render yet, wait for the reload.
        (mod) => mod ?? untilReload<{ default: T }>(),
        async (err) => {
          if (!isChunkLoadError(err)) throw err
          const wasAsked = asked
          asked = false
          const outcome = await recoverFromChunkError(err, { asked: wasAsked })
          if (outcome === 'reloading') return untilReload<{ default: T }>()
          if (outcome === 'offline') {
            retryWhenOnline(mine)
            throw new ScreenNotLoadedError(err, retry)
          }
          throw err
        }
      )
    )
  }

  // Once per failed attempt; a later attempt has its own.
  function retryWhenOnline(failed: number) {
    if (typeof window === 'undefined') return
    window.addEventListener('online', () => { if (generation === failed) retry() }, { once: true })
  }

  let current = attempt()
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  const read = () => current

  function LazyScreen(props: ComponentProps<T>) {
    const Current = useSyncExternalStore(subscribe, read, read) as ComponentType<any>
    return createElement(Current, props)
  }
  return LazyScreen
}
