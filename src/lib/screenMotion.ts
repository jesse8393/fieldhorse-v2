// A short slide between screens on a phone (native-feel-25): going deeper
// brings the new screen in from the right while the old one moves a little
// the other way, and Back runs the same in reverse, so the two read
// differently. 180 ms, with the View Transitions API: the browser takes a
// picture of the old screen and of the new one and animates the pictures,
// so no screen ever waits on an exit animation (the cause of the blank
// screen an earlier animated wrapper left on Back, see AppShell).
//
// It is skipped where it does not belong: from 900 px wide, under Reduce
// Motion, without the API, for a change on the same screen (a tab, a
// filter), and for a Back the phone draws itself (the iPhone's edge swipe,
// the browser's own Back), which reaches the page as a history pop the
// shell did not start. A touch during the slide ends it at once, so the
// tap lands on the new screen and input is never held up.
//
// The shell wraps the router's navigator (withScreenMotion), so every
// in-app move, a link or a navigate() call, goes through here, and tells
// this module when the new screen has been drawn (screenDrawn).

import { flushSync } from 'react-dom'
import type { Navigator, To } from 'react-router-dom'

export type SlideWay = 'forward' | 'back'

/** The longest the slide waits for the new screen before it goes on without it. */
const DRAW_WAIT_MS = 300

let backNext = false
let drawn: (() => void) | null = null
/** The slide whose flag is on the root now. */
let showing: object | null = null
/** A slide whose move is still to be made, while the old screen is pictured. */
let waiting: { make: () => void; transition: { skipTransition(): void } } | null = null

/**
 * Makes at once the move a slide is still to make, and ends that slide, so
 * a move asked for after it lands after it: the last move asked for is the
 * screen on show, and Back goes through the moves in the order they were
 * made (a tap's move, then a screen's own move a moment later).
 */
function makeWaitingMove() {
  const slid = waiting
  if (!slid) return
  waiting = null
  slid.transition.skipTransition()
  slid.make()
}

/**
 * The next move is a Back: a Back control that opens the parent in this
 * screen's place (a replace) still slides back.
 */
export function markBack() {
  backNext = true
  // A Back control moves at once; one that did not move leaves no mark.
  if (typeof window !== 'undefined') window.setTimeout(() => { backNext = false }, 0)
}

/** The shell calls this once the screen a move led to has been drawn. */
export function screenDrawn() {
  const done = drawn
  drawn = null
  done?.()
}

function query(media: string): boolean {
  try { return window.matchMedia(media).matches } catch { return false }
}

/** Whether a move may slide here and now. */
export function canSlide(): boolean {
  if (typeof document === 'undefined' || typeof document.startViewTransition !== 'function') return false
  if (document.visibilityState !== 'visible') return false
  return query('(max-width: 899px)') && !query('(prefers-reduced-motion: reduce)')
}

function pathOf(to: To): string {
  if (typeof to !== 'string') return to.pathname ?? window.location.pathname
  try { return new URL(to, window.location.href).pathname } catch { return to }
}

/** Which way a move to `to` slides, or null for a change on the same screen. */
export function slideWay(to: To, back: boolean): SlideWay | null {
  if (pathOf(to) === window.location.pathname) return null
  return back ? 'back' : 'forward'
}

/** Makes the move, sliding the way given when it may. */
export function slide(way: SlideWay | null, move: () => void) {
  makeWaitingMove()
  if (!way || !canSlide()) {
    move()
    return
  }
  const root = document.documentElement
  const mine = {}
  showing = mine
  root.dataset.screenMotion = way
  let made = false
  const make = () => {
    if (made) return
    made = true
    if (waiting?.make === make) waiting = null
    move()
  }
  const transition = document.startViewTransition(() => new Promise<void>((resolve) => {
    // Made already, ahead of a later move: there is nothing left to picture.
    if (made) {
      resolve()
      return
    }
    screenDrawn()
    // The screen on show now, by its heading: the new screen's picture is
    // taken once it has gone, not while the old one still waits on the new
    // one's code.
    const main = document.getElementById('fh-main')
    const heading = main?.querySelector('h1') ?? null
    const words = heading?.textContent
    const gone = () => !heading || !heading.isConnected || heading.getClientRects().length === 0 || heading.textContent !== words
    let watch: MutationObserver | null = null
    const timer = window.setTimeout(done, DRAW_WAIT_MS)
    function done() {
      window.clearTimeout(timer)
      watch?.disconnect()
      if (drawn === check) drawn = null
      resolve()
    }
    function check() {
      if (gone() || !main) { done(); return }
      watch = new MutationObserver(() => { if (gone()) done() })
      watch.observe(main, { childList: true, subtree: true, characterData: true })
    }
    drawn = check
    // At once, as a tap's move is drawn without a slide: a screen whose code
    // is on its way shows its loading shape, not the old screen.
    try { flushSync(make) } catch (error) { done(); throw error }
  }))
  waiting = { make, transition }
  // While the pictures move the page under them takes no tap, so a touch
  // ends the slide at once and the tap lands on the new screen: the slide
  // never costs a tap. A mouse or a trackpad is hit tested against the
  // pictures, so its click lands on the page's root: that click is passed
  // on to what is under the pointer once the new screen shows.
  const skip = (e: PointerEvent) => {
    transition.skipTransition()
    if (e.pointerType !== 'touch') passClickOn(transition.finished)
  }
  window.addEventListener('pointerdown', skip, { capture: true })
  // A move made while one slides skips the first slide (its screen still
  // changes): that is not an error.
  const settle = () => {
    window.removeEventListener('pointerdown', skip, { capture: true })
    if (showing !== mine) return
    showing = null
    delete root.dataset.screenMotion
  }
  transition.ready.catch(() => undefined)
  transition.updateCallbackDone.catch(() => undefined)
  transition.finished.then(settle, settle)
}

/**
 * The click a press during a slide makes lands on the page's root, as the
 * press was hit tested against the slide's pictures. Once the slide has
 * ended (`ended`), it goes to what is under the pointer, as it would have.
 */
function passClickOn(ended: Promise<unknown>) {
  const root = document.documentElement
  const pass = (click: MouseEvent) => {
    window.removeEventListener('click', pass, { capture: true })
    if (click.target !== root) return
    click.preventDefault()
    click.stopImmediatePropagation()
    const { clientX: x, clientY: y } = click
    const land = () => requestAnimationFrame(() => {
      const under = document.elementFromPoint(x, y)
      if (!under || under === root || under === document.body) return
      under.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, view: window, detail: 1, clientX: x, clientY: y }))
    })
    ended.then(land, land)
  }
  window.addEventListener('click', pass, { capture: true })
  // A press that makes no click (a drag) leaves nothing behind.
  window.setTimeout(() => window.removeEventListener('click', pass, { capture: true }), 1_000)
}

/**
 * The router's navigator, with every in-app move made through slide. The
 * rest (createHref and the like) is the router's own.
 */
export function withScreenMotion(navigator: Navigator): Navigator {
  const take = () => {
    const back = backNext
    backNext = false
    return back
  }
  const moving: Navigator = Object.create(navigator)
  // A move still waiting on a slide is made first, so this move's way is
  // read from the screen it really leaves.
  moving.push = (to, state, opts) => {
    makeWaitingMove()
    const way = slideWay(to, take())
    slide(way, () => navigator.push(to, state, opts))
  }
  moving.replace = (to, state, opts) => {
    makeWaitingMove()
    const way = slideWay(to, take())
    slide(way, () => navigator.replace(to, state, opts))
  }
  moving.go = (delta) => {
    makeWaitingMove()
    take()
    slide(delta < 0 ? 'back' : delta > 0 ? 'forward' : null, () => navigator.go(delta))
  }
  return moving
}
