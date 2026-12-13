import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { del as idbDel } from 'idb-keyval'
import { supabase, setActiveOrgId } from '../lib/supabase.ts'
import { setOrgApiOrgId } from '../lib/orgApi.ts'
import { queryClient } from '../lib/queryClient.ts'
import { flushOutbox, clearOutbox } from '../lib/outbox.ts'
import { flushOutbox as flushCaptureOutbox, clearCaptureOutbox } from '../lib/captureOutbox.ts'
import { disablePush, unsubscribePushLocally } from '../lib/push.ts'
import { toastError } from '../lib/toast.ts'
import { createAuthSessionBoundary } from '../lib/authSessionBoundary.ts'
import { clearDrafts, setDraftOwner } from '../lib/drafts.ts'
import { clearTimeClock, setTimeClockOwner } from '../lib/timeClockStorage.ts'
import type { CacheOwnerStore, PurgeScope } from '../lib/authSessionBoundary.ts'

// How long sign out waits for queued offline work to sync, and for this
// device's push subscription to be removed, before carrying on.
const SIGN_OUT_FLUSH_MS = 4000
const SIGN_OUT_PUSH_MS = 3000

function settleWithin<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms)
    work.then(
      (value) => { clearTimeout(timer); resolve(value) },
      () => { clearTimeout(timer); resolve(undefined) }
    )
  })
}

// Per user keys in localStorage: the lead draft, the running time punch,
// each user's last resolved org (fh:orgScope:<user>, lib/orgScope.ts) and
// their saved profile and workspace (fh:identity:, lib/identityCache.ts)
// and private job cost scenarios (fh:jobForecast:, lib/jobForecast.ts).
// Half typed drafts (fh:draft:) and the time clock state
// (fh:timeclock:<job>:start, hourly rate) are tied to their owner and
// cleared by lib/drafts.ts and lib/timeClockStorage.ts.
const USER_STORAGE_KEYS = ['fh:leadDraft', 'fh:timepunch:activeId']
const USER_STORAGE_PREFIXES = ['fh:orgScope:', 'fh:identity:', 'fh:timepunch:rate:', 'fh:jobForecast:']

function clearUserStorage() {
  try {
    const storage = window.localStorage
    const keys = [...USER_STORAGE_KEYS]
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i)
      if (key && USER_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix))) keys.push(key)
    }
    for (const key of keys) {
      try { storage.removeItem(key) } catch { /* non-fatal */ }
    }
  } catch { /* storage blocked: nothing was stored either */ }
}

// Sign-out must also purge the local data stores, or the next person on
// a shared device inherits the whole book (ultrareview): the persisted
// TanStack cache (IndexedDB, jobs/leads/clients with names, phones,
// amounts), the per user keys above, and this device's push
// subscription. Both offline outboxes (queued rows, photos and captured
// notes), the half typed drafts and the time clock values are cleared
// only when the person chose to sign out; when the session ended on its
// own or another account arrived, they stay tied to their owner and come
// back when that person signs in again (see PurgeScope). A draft is never
// read by anyone else, and the next account's session removes drafts and
// time clock values left by someone else (setDraftOwner, setTimeClockOwner).
// Best-effort: storage failures must never block the sign-out itself.
async function purgeLocalData({ queuedWork }: PurgeScope) {
  // Forget the workspace first (synchronously, before any await) so no
  // request made from here on names the signed out account's org.
  setActiveOrgId(null)
  setOrgApiOrgId(null)
  try { queryClient.clear() } catch { /* non-fatal */ }
  try { await idbDel('fh-query-cache') } catch { /* non-fatal */ }
  if (queuedWork) {
    try { await clearOutbox() } catch { /* non-fatal */ }
    try { clearCaptureOutbox() } catch { /* non-fatal */ }
  }
  clearUserStorage()
  clearDrafts({ keepOwned: !queuedWork })
  clearTimeClock({ keepOwned: !queuedWork })
  await settleWithin(unsubscribePushLocally(), SIGN_OUT_PUSH_MS)
}

// Who the saved book on this device belongs to, across page loads, so a
// session that arrives from another account's email link purges it
// before anything is shown (lib/authSessionBoundary.ts). Not a per user
// key: it must outlive the purge it guards.
const CACHE_OWNER_KEY = 'fh:cacheOwner'
const cacheOwner: CacheOwnerStore = {
  read: () => {
    try { return window.localStorage.getItem(CACHE_OWNER_KEY) } catch { return null }
  },
  write: (userId) => {
    try {
      if (userId) window.localStorage.setItem(CACHE_OWNER_KEY, userId)
      else window.localStorage.removeItem(CACHE_OWNER_KEY)
    } catch { /* storage blocked: nothing was saved for anyone either */ }
  },
}

let markSessionSettled: () => void = () => {}
/**
 * Settles once the first session of this page load is published, after
 * any purge it needed. main.tsx reads the saved query cache only then.
 */
export const sessionSettled = new Promise<void>((resolve) => { markSessionSettled = resolve })

type AuthContextValue = {
  session: Session | null
  user: User | null
  loading: boolean
  signIn: (email: string, password: string) => Promise<any>
  // redirectPath: where the email confirmation link should land (an
  // invite page, say). Must be a same origin path.
  signUp: (email: string, password: string, redirectPath?: string) => Promise<any>
  signOut: () => Promise<any>
  /** nextPath: where Reset password goes once the new password is saved. */
  sendPasswordReset: (email: string, nextPath?: string) => Promise<any>
  updatePassword: (password: string) => Promise<any>
}

const AuthContext = createContext<AuthContextValue | null>(null)

// The same person published again (the saved session, then the auth
// listener's INITIAL_SESSION, then each token refresh) keeps the same user
// object, so screens and effects keyed on the user do not start over and
// read again (vibe audit console-1).
function sameUser(a: User | null, b: User | null) {
  if (a === b) return true
  if (!a || !b || a.id !== b.id) return false
  try { return JSON.stringify(a) === JSON.stringify(b) } catch { return false }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const boundaryRef = useRef<ReturnType<typeof createAuthSessionBoundary<Session>> | null>(null)

  useEffect(() => {
    const boundary = createAuthSessionBoundary<Session>({
      purge: purgeLocalData,
      hold: () => { setSession(null); setUser(null); setLoading(true) },
      publish: (next) => {
        setDraftOwner(next?.user.id ?? null)
        setTimeClockOwner(next?.user.id ?? null)
        setSession(next)
        setUser((current) => sameUser(current, next?.user ?? null) ? current : next?.user ?? null)
        setLoading(false)
        markSessionSettled()
      },
      owner: cacheOwner,
    })
    boundaryRef.current = boundary
    void boundary.restore(supabase.auth.getSession()
      .then(({ data, error }) => {
        if (error) console.warn('[fieldhorse] Could not restore the saved session:', error.message)
        return error ? null : data.session
      })
      .catch((error) => {
        console.warn('[fieldhorse] Could not read the saved session:', error)
        return null
      }))
    const { data: sub } = supabase.auth.onAuthStateChange((event, next) => boundary.update(event, next))
    return () => {
      boundary.dispose()
      boundaryRef.current = null
      sub.subscription.unsubscribe()
    }
  }, [])

  // Memoized so a token-refresh onAuthStateChange (which only rebuilds the
  // session object) doesn't mint a new context value every render and
  // cascade a full-app re-render through every consumer.
  const value = useMemo<AuthContextValue>(() => ({
    session,
    user,
    loading,
    signIn: (email, password) => supabase.auth.signInWithPassword({ email, password }),
    signUp: (email, password, redirectPath) =>
      supabase.auth.signUp({
        email,
        password,
        options: redirectPath ? { emailRedirectTo: `${window.location.origin}${redirectPath}` } : undefined
      }),
    signOut: async () => {
      const userId = session?.user?.id
      const online = typeof navigator === 'undefined' || navigator.onLine !== false
      // 1. Give queued offline work a moment to land while this session
      //    can still write it, without waiting out any retry backoff.
      await settleWithin(
        Promise.allSettled([
          flushOutbox({ ignoreBackoff: true }),
          userId && online ? flushCaptureOutbox(userId) : Promise.resolve(0)
        ]),
        SIGN_OUT_FLUSH_MS
      )
      // 2. Remove this device's push subscription while the JWT can still
      //    delete its row, so the next person on the device does not get
      //    this account's notifications. Offline the sign out itself will
      //    fail, so leave push alone; a later purge unsubscribes locally.
      if (online) await settleWithin(disablePush(), SIGN_OUT_PUSH_MS)
      // 3. Sign out this device only. The default (global) scope would
      //    also end the user's sessions on every other device.
      let res: { error: any }
      const cancelChosenSignOut = boundaryRef.current?.chosenSignOut()
      try {
        res = await supabase.auth.signOut({ scope: 'local' })
      } catch (error) {
        res = { error }
      }
      if (res.error) {
        cancelChosenSignOut?.()
        // auth-js keeps the session when the logout request fails (no
        // signal), so the user is still signed in. Keep their cached
        // book and queued offline work rather than wiping it.
        console.warn('[fieldhorse] sign out failed', res.error)
        toastError("Couldn't sign out", 'Check your connection and try again.')
        return res
      }
      // SIGNED_OUT starts cleanup synchronously. Await that same boundary so
      // a second purge cannot race with the next account signing in.
      await boundaryRef.current?.flush()
      return res
    },
    sendPasswordReset: (email, nextPath) =>
      supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password${nextPath ? `?next=${encodeURIComponent(nextPath)}` : ''}`
      }),
    updatePassword: (password) => supabase.auth.updateUser({ password })
  }), [session, user, loading])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
