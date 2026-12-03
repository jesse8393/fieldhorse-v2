// A destructive action confirms in place with a second tap on the same
// button (SPEC D57). No sheet, no dialog: the first tap arms the button and
// changes its label to "Tap again to ...", the second runs the action.
//
// The armed button waits for the person (a11y-1, WCAG 2.2.1): it goes back
// to resting when focus leaves it, when the person taps anywhere else, when
// the app goes to the background or the screen closes, and otherwise only
// after a long safety wait, so a phone put in a pocket cannot delete later.
// Both changes are said through one polite live region ("Tap again to
// delete", then "Delete cancelled"), and the armed button carries
// data-armed, which the design system draws as a tinted danger fill
// (fh-components.css). Every caller of useSecondTap and useArmedId gets
// all of this; they only choose the labels.

import { useCallback, useEffect, useRef, useState } from 'react'

/** The safety wait: an armed button nobody comes back to goes back by itself. */
export const SECOND_TAP_MS = 60_000

/**
 * A second tap sooner than this after arming is part of the same double
 * tap (or a bounce), not a decision, so it is ignored and the button stays
 * armed.
 */
export const SECOND_TAP_MIN_MS = 500

/** What a tap does, given when the button was armed (null when resting). */
export function secondTapStep(armedAt: number | null, now: number, minMs: number = SECOND_TAP_MIN_MS): 'arm' | 'ignore' | 'run' {
  if (armedAt == null) return 'arm'
  return now - armedAt < minMs ? 'ignore' : 'run'
}

/** What is said when an armed button goes back without running: "Tap again to delete" gives "Delete cancelled". */
export function cancelledLine(armedLabel: string, restingLabel: string): string {
  const verb = /^tap again to (.+?)\.?$/i.exec(armedLabel.trim())?.[1]
  const what = verb || restingLabel.trim()
  if (!what) return 'Cancelled'
  return `${what.charAt(0).toUpperCase()}${what.slice(1)} cancelled`
}

const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

// ── The live region ──────────────────────────────────────────────────

let region: HTMLElement | null = null
let pending: ReturnType<typeof setTimeout> | null = null

/** Says a line through the one polite live region the confirms share. */
export function announce(text: string) {
  if (typeof document === 'undefined' || !document.body) return
  if (!region || !region.isConnected) {
    region = document.createElement('div')
    region.setAttribute('role', 'status')
    region.setAttribute('aria-live', 'polite')
    region.setAttribute('data-second-tap-status', '')
    Object.assign(region.style, {
      position: 'absolute', width: '1px', height: '1px', margin: '-1px', padding: '0',
      overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: '0'
    })
    document.body.appendChild(region)
  }
  const live = region
  // Emptied first and filled a moment later, so the same words are read
  // again, and a cancel followed at once by arming another row says only
  // the second.
  live.textContent = ''
  if (pending) clearTimeout(pending)
  pending = setTimeout(() => { pending = null; live.textContent = text }, 60)
}

// ── Arming, without React, so it can be tested with a fake clock ─────

type Listenable = {
  addEventListener: (type: string, listener: (event: any) => void, capture?: boolean) => void
  removeEventListener: (type: string, listener: (event: any) => void, capture?: boolean) => void
  hidden?: boolean
  activeElement?: unknown
}

/** The armed control, as much of an Element as arming needs. */
export type ArmedControl = {
  contains: (node: any) => boolean
  isConnected?: boolean
  textContent?: string | null
  getAttribute?: (name: string) => string | null
  setAttribute?: (name: string, value: string) => void
  removeAttribute?: (name: string) => void
}

export type ArmingEnv = {
  doc: Listenable | null
  setTimeout: (run: () => void, ms: number) => unknown
  clearTimeout: (id: unknown) => void
  announce: (text: string) => void
  /** The one control on the page that reads "Tap again to ...", if there is exactly one. */
  findQuestion?: () => ArmedControl | null
}

const browserEnv = (): ArmingEnv => ({
  doc: typeof document !== 'undefined' ? document : null,
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  announce,
  findQuestion: () => {
    if (typeof document === 'undefined') return null
    const found = Array.from(document.querySelectorAll(CONTROL)).filter((el) => tapAgainControl(el) === el)
    return found.length === 1 ? found[0] : null
  }
})

/** The words a control is known by: its aria-label, else its text. */
function labelOf(control: ArmedControl | null): string {
  if (!control) return ''
  return (control.getAttribute?.('aria-label') || control.textContent || '').replace(/\s+/g, ' ').trim()
}

const CONTROL = 'button, [role="button"], a[href], input[type="button"], input[type="submit"]'

/**
 * The control a node is in, when that control reads "Tap again to ...".
 * Some screens draw the question as a button of its own beside the one
 * that was tapped (a deal card's Reopen), and move focus to it: that
 * button is the armed control too.
 */
function tapAgainControl(node: any): ArmedControl | null {
  const control = node && typeof node.closest === 'function' ? node.closest(CONTROL) : null
  return control && /^tap again\b/i.test(labelOf(control)) ? control : null
}

/** A node in a disabled control, where a press makes no click. */
function inDisabled(node: any): boolean {
  return !!(node && typeof node.closest === 'function' && node.closest(':disabled'))
}

/**
 * One armed control. arm() takes the control that was tapped (null when it
 * cannot be told), said() runs once its armed label is on screen, cancel()
 * puts it back and says so, release() puts it back without a word (it ran,
 * or the screen closed). onCancel tells the owner to show it resting.
 */
export class Arming {
  private control: ArmedControl | null = null
  private resting = ''
  private armedLabel = ''
  private timer: unknown = null
  private unwatch: (() => void) | null = null

  constructor(private onCancel: () => void, private ms: number = SECOND_TAP_MS, private env: ArmingEnv = browserEnv()) {}

  get armed() {
    return this.timer !== null
  }

  arm(control: ArmedControl | null) {
    this.release()
    this.control = control
    this.resting = labelOf(control)
    this.armedLabel = ''
    control?.setAttribute?.('data-armed', 'true')
    this.timer = this.env.setTimeout(() => this.cancel(), this.ms)
    this.unwatch = this.watch()
  }

  /** Focus moved to the screen's own "Tap again" button: it is the armed control now. */
  private adopt(control: ArmedControl) {
    this.control?.removeAttribute?.('data-armed')
    this.control = control
    control.setAttribute?.('data-armed', 'true')
    this.armedLabel = labelOf(control)
    this.env.announce(this.armedLabel)
  }

  /** A node on the armed control, or on a "Tap again" button drawn for it. */
  private isPart(node: unknown) {
    return !!this.control?.contains(node) || !!tapAgainControl(node)
  }

  said() {
    if (!this.armed) return
    // The screen drew the question as a new button in place of the one
    // tapped (a trash icon that becomes "Tap again to delete"): that one
    // is the armed control now.
    if (!this.control || this.control.isConnected === false) {
      const question = this.env.findQuestion?.()
      if (question) {
        this.control = question
        question.setAttribute?.('data-armed', 'true')
        this.unwatch?.()
        this.unwatch = this.watch()
      }
    }
    const label = labelOf(this.control)
    this.armedLabel = label && label !== this.resting ? label : ''
    this.env.announce(this.armedLabel || 'Tap again to confirm')
  }

  cancel() {
    if (!this.armed) return
    const line = cancelledLine(this.armedLabel, this.resting)
    this.release()
    this.onCancel()
    this.env.announce(line)
  }

  release() {
    if (this.timer !== null) this.env.clearTimeout(this.timer)
    this.timer = null
    this.unwatch?.()
    this.unwatch = null
    this.control?.removeAttribute?.('data-armed')
    this.control = null
  }

  private watch(): () => void {
    const { doc } = this.env
    if (!doc) return () => {}
    // A tap anywhere but on the armed control. When the control has been
    // swapped out of the page it cannot be told apart, so only focus, the
    // background and the safety wait put it back.
    //
    // It goes back when that tap's click comes, before the tapped control's
    // own handler runs, not as the finger lands. Going back can take words
    // off the screen (Capture's "The photo is not saved yet."), and taking
    // them away at the touch moved the button under the finger before its
    // click reached it: Save after Done never ran. A press on a disabled
    // control makes no click, so it puts the button back at once.
    let pressed = false
    const onDown = (event: { target?: unknown }) => {
      const control = this.control
      pressed = false
      if (!control || control.isConnected === false || this.isPart(event.target)) return
      if (inDisabled(event.target)) this.cancel()
      else pressed = true
    }
    // The tap elsewhere is over: its click, or the press that became a
    // scroll, a drag or a long press.
    const onTapEnd = () => {
      if (!pressed) return
      pressed = false
      this.cancel()
    }
    const onFocusOut = (event: { target?: unknown; relatedTarget?: unknown }) => {
      const control = this.control
      if (!control || !control.contains(event.target)) return
      const next = event.relatedTarget
      if (next && control.contains(next)) return
      const question = tapAgainControl(next)
      if (question) { this.adopt(question); return }
      // Focus moved with a tap elsewhere: it goes back when that tap ends.
      if (pressed) return
      if (next) { this.cancel(); return }
      // Focus went nowhere: the window lost focus, or the screen took the
      // control out of the page as it drew its armed state. Look again
      // once the screen has settled.
      this.env.setTimeout(() => {
        if (this.control !== control || !this.armed || control.isConnected === false) return
        const active = doc.activeElement
        if (active && (control.contains(active) || tapAgainControl(active))) return
        this.cancel()
      }, 0)
    }
    // Focus lands on the screen's own "Tap again" button after the one
    // tapped was taken out of the page.
    const onFocusIn = (event: { target?: unknown }) => {
      const question = tapAgainControl(event.target)
      if (question && this.control && !this.control.contains(question)) this.adopt(question)
    }
    const onVisibility = () => { if (doc.hidden) this.cancel() }
    const tapEnds = ['click', 'auxclick', 'contextmenu', 'pointercancel']
    if (this.control) {
      doc.addEventListener('pointerdown', onDown, true)
      for (const type of tapEnds) doc.addEventListener(type, onTapEnd, true)
      doc.addEventListener('focusout', onFocusOut, true)
      doc.addEventListener('focusin', onFocusIn, true)
    }
    doc.addEventListener('visibilitychange', onVisibility)
    return () => {
      doc.removeEventListener('pointerdown', onDown, true)
      for (const type of tapEnds) doc.removeEventListener(type, onTapEnd, true)
      doc.removeEventListener('focusout', onFocusOut, true)
      doc.removeEventListener('focusin', onFocusIn, true)
      doc.removeEventListener('visibilitychange', onVisibility)
    }
  }
}

/** The control whose tap is being handled, from the event in flight or focus. */
function tappedControl(): Element | null {
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof Element === 'undefined') return null
  const event = (window as { event?: Event }).event
  const target = event?.target
  const fromEvent = target instanceof Element ? target.closest(CONTROL) : null
  if (fromEvent) return fromEvent
  const active = document.activeElement
  return active instanceof Element && active.matches(CONTROL) ? active : null
}

/** One armed button. `tap(run)` arms on the first call and runs on the second. */
export function useSecondTap(ms: number = SECOND_TAP_MS) {
  const [armed, setArmed] = useState(false)
  const armedAt = useRef<number | null>(null)
  const arming = useRef<Arming | null>(null)
  if (!arming.current) arming.current = new Arming(() => { armedAt.current = null; setArmed(false) }, ms)

  useEffect(() => () => arming.current?.release(), [])
  // Said once the armed label is on screen.
  useEffect(() => { if (armed) arming.current?.said() }, [armed])

  const disarm = useCallback(() => {
    arming.current?.release()
    armedAt.current = null
    setArmed(false)
  }, [])

  const tap = useCallback((run: () => void): boolean => {
    // Read the ref, not state: two taps can land before a re-render.
    const step = secondTapStep(armed ? armedAt.current : null, clock())
    if (step === 'ignore') return false
    if (step === 'run') {
      disarm()
      run()
      return true
    }
    armedAt.current = clock()
    arming.current?.arm(tappedControl())
    setArmed(true)
    return false
  }, [armed, disarm])

  return { armed, tap, disarm }
}

/**
 * One armed row in a list. `tap(id, run)` arms that row's button on the
 * first call and runs on the second; arming another row disarms the first.
 */
export function useArmedId(ms: number = SECOND_TAP_MS) {
  const [armedId, setArmedId] = useState<string | null>(null)
  const armedAt = useRef<number | null>(null)
  const arming = useRef<Arming | null>(null)
  if (!arming.current) arming.current = new Arming(() => { armedAt.current = null; setArmedId(null) }, ms)

  useEffect(() => () => arming.current?.release(), [])
  useEffect(() => { if (armedId) arming.current?.said() }, [armedId])

  const disarm = useCallback(() => {
    arming.current?.release()
    armedAt.current = null
    setArmedId(null)
  }, [])

  const tap = useCallback((id: string, run: () => void): boolean => {
    const step = secondTapStep(armedId === id ? armedAt.current : null, clock())
    if (step === 'ignore') return false
    if (step === 'run') {
      disarm()
      run()
      return true
    }
    armedAt.current = clock()
    arming.current?.arm(tappedControl())
    setArmedId(id)
    return false
  }, [armedId, disarm])

  return { armedId, tap, disarm }
}
