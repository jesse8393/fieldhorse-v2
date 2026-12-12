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
 * Two widths matter (craft-wide-4). From 744 px (an iPad mini upright and
 * up, useIsWide) the content takes its wide composition: tables, two
 * columns, a list beside its detail. From 900 px (useIsDesktop) the chrome
 * switches: the phone's dock and app bar below it, the desktop top bar
 * from it. So an iPad upright keeps the dock and gets the wide screens.
 * Each screen owns its data fetching and passes real data and handlers
 * into both branches; the hook only answers which branch draws.
 *
 * @param query: for example WIDE_QUERY or '(min-width: 900px)'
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

/** The tablet tier: from here the content takes its wide composition. */
export const WIDE_QUERY = '(min-width: 744px)'
/** The chrome switch: the dock and app bar below it, the top bar from it. */
export const DESKTOP_QUERY = '(min-width: 900px)'

// Crossing either width swaps a screen's layouts and takes the field being
// typed in off the page; the field is noted here, before any screen draws
// again, and takes the focus back in the new layout (lib/layoutSwapFocus.ts,
// craft-wide-13). Made when this file loads, so these lists' change events
// fire before the ones the screens listen to, and kept in a variable so
// they last as long as the page.
const swapWatch: MediaQueryList[] = []
if (typeof window !== 'undefined' && window.matchMedia) {
  for (const query of [WIDE_QUERY, DESKTOP_QUERY]) {
    try {
      const list = window.matchMedia(query)
      list.addEventListener('change', holdFocusThroughSwap)
      swapWatch.push(list)
    } catch { /* no media lists here: nothing swaps */ }
  }
}

/** True from 744 px wide: the tablet tier, where content takes its wide composition. */
export function useIsWide() {
  return useMediaQuery(WIDE_QUERY)
}

/** True from 900 px wide: the desktop chrome (the top bar in place of the dock). */
export function useIsDesktop() {
  return useMediaQuery(DESKTOP_QUERY)
}
