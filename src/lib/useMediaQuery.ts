import { useEffect, useState } from 'react'
import { holdFocusThroughSwap } from './layoutSwapFocus.ts'

/**
 * useMediaQuery, subscribe to a CSS media-query string.
 *
 * Returns true if the query currently matches. Updates whenever the
 * match state changes (window resize, device-pixel-ratio change, etc).
 *
 * SSR-safe: defaults to `false` when `window` is unavailable. The first
 * client render syncs to the real value via the layout effect so we
 * don't paint a mismatched tree.
 *
 * Used by responsive screens (Jobs, Clients, Schedule) to dispatch
 * between a desktop-first composition (>=900px) and the existing
 * mobile composition (<900px). Each screen owns its data fetching
 * and passes real data + handlers into both branches, the hook only
 * answers "which branch should render?".
 *
 * @param query - e.g. '(min-width: 900px)'
 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false
    try { return window.matchMedia(query).matches } catch { return false }
  })

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    let mql: MediaQueryList
    try { mql = window.matchMedia(query) } catch { return }
    const update = () => setMatches(mql.matches)
    update()
    if (mql.addEventListener) mql.addEventListener('change', update)
    else if (mql.addListener) mql.addListener(update)
    return () => {
      if (mql.removeEventListener) mql.removeEventListener('change', update)
      else if (mql.removeListener) mql.removeListener(update)
    }
  }, [query])

  return matches
}

const DESKTOP = '(min-width: 900px)'

// Crossing 900 px swaps a screen's layouts and takes the field being typed
// in off the page; the field is noted here, before any screen draws again,
// and takes the focus back in the new layout (lib/layoutSwapFocus.ts,
// craft-wide-13). Made when this file loads, so this list's change event
// fires before the ones the screens listen to, and kept in a variable so
// it lasts as long as the page.
let swapWatch: MediaQueryList | null = null
if (typeof window !== 'undefined' && window.matchMedia) {
  try {
    swapWatch = window.matchMedia(DESKTOP)
    swapWatch.addEventListener('change', holdFocusThroughSwap)
  } catch { swapWatch = null }
}

// The same hold at 744 px, where lists, Inbox and Today take their wide
// layouts while the phone's dock stays (craft-wide-4). An iPad window
// dragged across it keeps the field being typed in.
let tabletSwapWatch: MediaQueryList | null = null
if (typeof window !== 'undefined' && window.matchMedia) {
  try {
    tabletSwapWatch = window.matchMedia('(min-width: 744px)')
    tabletSwapWatch.addEventListener('change', holdFocusThroughSwap)
  } catch { tabletSwapWatch = null }
}

/** Convenience: true when the viewport is >=900px (the desktop break). */
export function useIsDesktop() {
  return useMediaQuery(DESKTOP)
}
