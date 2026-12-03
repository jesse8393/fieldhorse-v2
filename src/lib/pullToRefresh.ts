// Pull to refresh inside the phone app (mobile/, a WebView shell).
//
// A pull at the top of a screen used to be the WebView's: it reloaded the
// whole app, so the person watched a blank page, the logo and a skeleton
// and lost their place. The shell no longer does that. The page follows
// the finger with a pill, and letting go past the mark reads the data on
// screen again in place (src/components/NativePullToRefresh.tsx).
//
// These are the gesture's rules, kept pure so they are tested without a
// phone.

/** How far the pill has to come down before letting go refreshes, in px. */
export const PULL_TRIGGER = 64
/** The end of the pill's travel, in px. */
export const PULL_MAX = 96
/** Finger travel before a touch counts as a pull or as something else, in px. */
const PULL_DECIDE = 12

/** How far the pill comes down for a finger that has moved down by dy px: half speed, capped. */
export function pullTravel(dy: number): number {
  return Math.max(0, Math.min(PULL_MAX, dy / 2))
}

/**
 * Whether a touch that has moved by (dx, dy) is a pull down: true, false
 * for a sideways swipe or a move up, null while it is too early to say.
 */
export function isPull(dx: number, dy: number): boolean | null {
  if (Math.abs(dx) < PULL_DECIDE && Math.abs(dy) < PULL_DECIDE) return null
  return dy > 0 && dy > Math.abs(dx) * 1.5
}

/** What the gesture needs to know about the touched element and each of its ancestors. */
export type PullAncestor = {
  tag: string
  editable: boolean
  /** It scrolls on its own and is not at its top. */
  scrolledDown: boolean
  /** It floats over the page (position fixed): the dock, a toast, a photo opened full screen. */
  fixed: boolean
  touchAction: string
  /** It carries data-no-pull. */
  noPull: boolean
}

const OWN_TOUCH = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'CANVAS', 'VIDEO', 'IFRAME'])

/**
 * Whether a touch may become a pull to refresh: the page is at the top of
 * its scroll, and nothing from the touched element up needs the touch for
 * itself.
 */
export function startsPull(scrollY: number, path: PullAncestor[]): boolean {
  if (scrollY > 0) return false
  return path.every((el) => (
    !OWN_TOUCH.has(el.tag)
    && !el.editable
    && !el.scrolledDown
    && !el.fixed
    && !el.noPull
    && (el.touchAction === 'auto' || el.touchAction === 'manipulation' || el.touchAction === '' || el.touchAction.includes('pan-y'))
  ))
}

/** The touched element and its ancestors, as startsPull reads them. */
export function pullPath(target: EventTarget | null): PullAncestor[] {
  const path: PullAncestor[] = []
  let el = target instanceof Element ? target : null
  while (el && el !== document.documentElement) {
    const style = window.getComputedStyle(el)
    path.push({
      tag: el.tagName,
      editable: (el as HTMLElement).isContentEditable === true,
      scrolledDown: el.scrollTop > 0 && el !== document.body,
      fixed: style.position === 'fixed',
      touchAction: style.touchAction,
      noPull: el.hasAttribute('data-no-pull'),
    })
    el = el.parentElement
  }
  return path
}
