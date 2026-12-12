// Back, the same on every screen (nav-copy-1, nav-copy-10). It returns to
// the screen the person came from, through history, so the phone's own
// Back and swipe agree with it and never land on this screen again. A
// screen opened first (a shared link, a notification tapped while the app
// was closed) has nothing behind it: Back opens its parent in this
// screen's place. Pushed on top instead, the parent's own Back would come
// straight back here, and on a screen with no parent at all it would
// leave the app.

import { useCallback } from 'react'
import { useNavigate, type NavigateFunction } from 'react-router-dom'
import { hapticTap } from './haptics.ts'
import { markBack } from './screenMotion.ts'

/** The router's place in this tab's history: 0 for the first screen opened. */
export function historyIndex(): number {
  if (typeof window === 'undefined') return 0
  const idx = (window.history.state as { idx?: unknown } | null)?.idx
  return typeof idx === 'number' ? idx : 0
}

/** Back one screen, or to `parent` in this screen's place when nothing is behind it. */
export function goBackOr(navigate: NavigateFunction, parent: string, at: number = historyIndex()) {
  // Back slides back, even where it opens the parent (native-feel-25).
  markBack()
  if (at > 0) navigate(-1)
  else navigate(parent, { replace: true })
}

/** A Back handler for a screen whose parent is `parent`. */
export function useGoBack(parent: string) {
  const navigate = useNavigate()
  return useCallback(() => {
    hapticTap()
    goBackOr(navigate, parent)
  }, [navigate, parent])
}
