// Read again when the person comes back.
//
// Most screens read through TanStack Query, which reads again when the
// window gets focus or the connection returns (lib/queryClient.ts). A few
// screens read by hand, and after minutes in a pocket they kept showing
// what they had: a task added from the office was missing, the bell said 3
// while the list said 2 (UI and UX audit, states-11). A realtime socket
// does not cover this: after minutes in the background it is usually gone.
//
// useRefreshOnReturn runs the screen's own read when the app returns to
// the front (visibility or focus), when the browser reports the connection
// back, and when the app says its reads are answered again after failing
// ("fh:refresh", from lib/queryClient.ts and the Try again on the line
// under the header). It is the screen's quiet read: what is on screen
// stays until the new rows land.

import { useEffect, useRef } from 'react'

export const REFRESH_EVENT = 'fh:refresh'

// Coming back fires visibilitychange and focus together; one read is enough.
const ONCE_PER_MS = 1000

export function useRefreshOnReturn(refresh: () => void, enabled = true) {
  // The latest closure without re-subscribing on every render.
  const latest = useRef(refresh)
  latest.current = refresh
  useEffect(() => {
    if (!enabled) return
    let last = 0
    const run = () => {
      if (document.visibilityState !== 'visible') return
      const now = Date.now()
      if (now - last < ONCE_PER_MS) return
      last = now
      latest.current()
    }
    document.addEventListener('visibilitychange', run)
    window.addEventListener('focus', run)
    window.addEventListener('online', run)
    window.addEventListener(REFRESH_EVENT, run)
    return () => {
      document.removeEventListener('visibilitychange', run)
      window.removeEventListener('focus', run)
      window.removeEventListener('online', run)
      window.removeEventListener(REFRESH_EVENT, run)
    }
  }, [enabled])
}

const TYPING = 'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]), textarea, [contenteditable="true"]'

/**
 * True while the person has something half written on the screen: a field
 * with focus, or an editor open in the page with a field in it. A read
 * that would replace what is on screen waits for another time, so nothing
 * is swapped behind someone who is typing.
 */
export function isEditingNow(root: ParentNode | null = typeof document === 'undefined' ? null : document.getElementById('fh-main')): boolean {
  if (typeof document === 'undefined') return false
  const active = document.activeElement
  if (active instanceof HTMLElement && (active.matches(TYPING) || active.isContentEditable)) return true
  return !!root?.querySelector(TYPING)
}
