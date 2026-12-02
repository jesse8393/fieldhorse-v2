// Fire-and-forget toast through Sonner (mounted once by AppToaster). Callers
// can still pass the older accent / heavy / destructive options, which map to
// a Sonner variant and duration.

import { toast as sonnerToast } from 'sonner'

const DEFAULT_DURATION = 4500
const HEAVY_DURATION = 6000 // destructive actions + auto-created entities
// Errors stay until closed (every toast has a 44 px close button,
// AppToaster): one that vanishes on a timer is lost to a slow reader or a
// gloved hand (WCAG 2.2.1).
const UNTIL_CLOSED = Infinity

/**
 * How long an Undo stays while nobody is touching, pointing at or focusing
 * it. It never leaves while held, and it is never lost to the timer while
 * the person is reaching for it: letting go leaves at least
 * UNDO_AFTER_HOLD_MS to tap it (states-10, flows-ops-15).
 */
export const UNDO_MS = 8000
export const UNDO_AFTER_HOLD_MS = 4000
/** The class on the one Undo card, which the hold listeners look for. */
export const UNDO_CLASS = 'fhs-toast--undo'

export type ToastOptions = {
  accent?: string
  heavy?: boolean
  destructive?: boolean
  duration?: number
  variant?: 'success' | 'error' | null
  description?: string
}

// Map legacy accent values to a Sonner variant so the dual-toaster tells the same story.
function variantFromAccent(accent: string | undefined): 'success' | 'error' | null {
  if (accent === 'green' || accent === 'job' || accent === 'closed') return 'success'
  if (accent === 'red' || accent === 'lost') return 'error'
  return null
}

let seq = 0
/** Toasts on screen now, by their words, so the same words replace each other. */
const showing = new Map<string, string>()

export function toast(message: string, options: ToastOptions = {}) {
  if (typeof window === 'undefined') return
  const heavy = options.heavy || options.destructive
  const accent = options.accent || 'gold'   // gold | green | red | steel | stageId
  // Explicit variant wins; otherwise infer from accent.
  const variant = options.variant || variantFromAccent(accent)
  const detail = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    message,
    accent,
    duration: options.duration ?? (variant === 'error' ? UNTIL_CLOSED : heavy ? HEAVY_DURATION : DEFAULT_DURATION)
  }
  // Dev-only, audit L2 caught the same toast logged 4× in production
  // (the Sonner forward dispatches its own event handlers downstream).
  if ((import.meta as any).env?.DEV) {
    // eslint-disable-next-line no-console
    console.log(`[toast] ${detail.accent}: ${message}`)
  }
  // The same words already on screen are said again in place, not stacked
  // under a copy (a failed send tapped three times is one error).
  const key = `${variant || 'plain'}|${message}|${options.description || ''}`
  let id = showing.get(key)
  if (!id) { id = `fh-toast-${++seq}`; showing.set(key, id) }
  const shown = id
  const forget = () => { if (showing.get(key) === shown) showing.delete(key) }
  const sonnerOpts = { id, description: options.description, duration: detail.duration, onDismiss: forget, onAutoClose: forget }
  if (variant === 'success') sonnerToast.success(message, sonnerOpts)
  else if (variant === 'error') sonnerToast.error(message, sonnerOpts)
  else sonnerToast(message, sonnerOpts)
}

export const toastSuccess = (message: string, description?: string) => toast(message, { variant: 'success', accent: 'green', description })
export const toastError = (message: string, description?: string) => toast(message, { variant: 'error', accent: 'red', description })
export const toastInfo = (message: string, description?: string) => toast(message, { description })

/**
 * toastUndo, destructive-action toast with an Undo button.
 *
 * Sonner action toast pattern: success-style toast with a label/onClick.
 * The host call is responsible for the actual undo work (typically
 * re-inserting the deleted row from a captured snapshot).
 *
 * One Undo shows at a time. The same action again on the same screen
 * joins it ("Apply cure and seal, and 2 more", Undo all 3, which puts all
 * three back, newest first); a different one takes its place. It leaves
 * by itself after UNDO_MS, but never while it is focused, pressed or
 * pointed at, nor while the app is in the background, and it leaves when
 * the person moves to another screen (leaveRoute, from AppToaster). On a
 * phone it sits just above the dock, and the page moves to keep the list
 * being worked clear of it (AppToaster).
 *
 * Usage:
 *   const snapshot = { ...row }
 *   setRows(rs => rs.filter(r => r.id !== id))
 *   await supabase.from('foo').delete().eq('id', id)
 *   toastUndo('Deleted Henderson kitchen', {
 *     description: 'Tap Undo to restore',
 *     onUndo: async () => {
 *       await supabase.from('foo').insert(snapshot)
 *       setRows(rs => [snapshot, ...rs])
 *     }
 *   })
 */
type UndoRun = () => void | Promise<void>
type HoldReason = 'focus' | 'press' | 'hover' | 'hidden'

type ShownUndo = {
  id: string
  message: string
  description: string
  path: string
  /** Made on a screen the person is leaving: it takes the next one's path. */
  forNextScreen: boolean
  runs: UndoRun[]
  remaining: number
  startedAt: number
  timer: ReturnType<typeof setTimeout> | null
}

let undo: ShownUndo | null = null
const holds = new Set<HoldReason>()

const currentPath = () => {
  try { return window.location?.pathname || '' } catch { return '' }
}

function runTimer() {
  if (!undo || undo.timer || holds.size > 0) return
  const shown = undo
  shown.startedAt = Date.now()
  shown.timer = setTimeout(() => { if (undo === shown) dismissUndo() }, shown.remaining)
}

function pauseTimer() {
  if (!undo || !undo.timer) return
  clearTimeout(undo.timer)
  undo.timer = null
  undo.remaining = Math.max(0, undo.remaining - (Date.now() - undo.startedAt))
}

function hold(reason: HoldReason) {
  holds.add(reason)
  pauseTimer()
}

function release(reason: HoldReason) {
  if (!holds.delete(reason)) return
  if (undo && holds.size === 0) undo.remaining = Math.max(undo.remaining, UNDO_AFTER_HOLD_MS)
  runTimer()
}

/** Our state only: Sonner has closed the card, or is about to. */
function forgetUndo() {
  if (undo?.timer) clearTimeout(undo.timer)
  undo = null
  holds.delete('focus')
  holds.delete('press')
  holds.delete('hover')
}

/** Takes the Undo card away now. */
export function dismissUndo() {
  if (!undo) return
  const { id } = undo
  forgetUndo()
  sonnerToast.dismiss(id)
}

/** The person moved to another screen: an Undo from the last one goes. */
export function leaveRoute(pathname: string) {
  if (!undo || undo.path === pathname) return
  // Made for the screen the person was going to (a delete that goes back
  // to the list): that screen is its own now.
  if (undo.forNextScreen) {
    undo.path = pathname
    undo.forNextScreen = false
    return
  }
  dismissUndo()
}

/** The outbox has synced: an Undo that still says "waiting to sync" is no longer true. */
export function settleOfflineUndo() {
  if (undo && /offline|waiting to sync/i.test(`${undo.message} ${undo.description}`)) dismissUndo()
}

let listening = false
function listenForHolds() {
  if (listening || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return
  listening = true
  const inUndo = (target: EventTarget | null) => typeof Element !== 'undefined' && target instanceof Element && !!target.closest(`.${UNDO_CLASS}`)
  document.addEventListener('focusin', (e) => { if (inUndo(e.target)) hold('focus') }, true)
  document.addEventListener('focusout', (e) => { if (!inUndo((e as FocusEvent).relatedTarget)) release('focus') }, true)
  document.addEventListener('pointerdown', (e) => { if (inUndo(e.target)) hold('press') }, true)
  document.addEventListener('pointerup', () => release('press'), true)
  document.addEventListener('pointercancel', () => release('press'), true)
  document.addEventListener('pointerover', (e) => { if ((e as PointerEvent).pointerType === 'mouse' && inUndo(e.target)) hold('hover') }, true)
  document.addEventListener('pointerout', (e) => { if ((e as PointerEvent).pointerType === 'mouse' && !inUndo((e as PointerEvent).relatedTarget)) release('hover') }, true)
  document.addEventListener('visibilitychange', () => { if (document.hidden) hold('hidden'); else release('hidden') })
  if (document.hidden) holds.add('hidden')
}

/** The line under an Undo that stands for several: the newest, and how many more. */
function joinedLine(description: string, count: number) {
  const first = description.split(/(?<=\.)\s/)[0].replace(/\.$/, '').trim()
  if (!first || /^tap undo/i.test(first)) return `${count} in a row`
  return `${first}, and ${count - 1} more`
}

let undoSeq = 0

/**
 * forNextScreen: the action leaves this screen right after (Delete event
 * goes back to the list), so the Undo belongs to the screen it lands on
 * and leaves when the person moves on from that one.
 */
export function toastUndo(message: string, { description, onUndo, duration = UNDO_MS, forNextScreen = false }: { description?: string; onUndo?: () => void | Promise<void>; duration?: number; forNextScreen?: boolean } = {}) {
  if (typeof window === 'undefined') return
  listenForHolds()
  const path = currentPath()
  const prior = undo
  const joins = !!prior && !!onUndo && prior.runs.length > 0 && prior.message === message && prior.path === path
  if (prior && !joins) dismissUndo()
  if (prior && joins && prior.timer) { clearTimeout(prior.timer); prior.timer = null }
  const runs = joins && prior ? [...prior.runs, onUndo!] : onUndo ? [onUndo] : []
  const count = runs.length
  const shown: ShownUndo = {
    id: joins && prior ? prior.id : `fh-undo-${++undoSeq}`,
    message,
    description: description || '',
    path,
    forNextScreen,
    runs,
    remaining: duration,
    startedAt: Date.now(),
    timer: null
  }
  undo = shown
  sonnerToast(message, {
    id: shown.id,
    className: UNDO_CLASS,
    description: count > 1 ? joinedLine(description || '', count) : description,
    // Our own timer (above) closes it, so it can wait for a held card.
    duration: UNTIL_CLOSED,
    onDismiss: () => { if (undo === shown) forgetUndo() },
    action: count > 0
      ? {
          label: count > 1 ? `Undo all ${count}` : 'Undo',
          onClick: () => {
            if (undo === shown) forgetUndo()
            void (async () => {
              for (const run of [...runs].reverse()) {
                try { await run() } catch { /* host toasts its own error */ }
              }
            })()
          }
        }
      : undefined
  })
  runTimer()
}

export function hapticSuccess() {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try { navigator.vibrate([20, 50, 20]) } catch {}
  }
}

export function hapticMedium() {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try { navigator.vibrate([12, 30, 12]) } catch {}
  }
}

export { sonnerToast }
