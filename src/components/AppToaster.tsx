import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { Toaster as SonnerToaster } from 'sonner'
import { leaveRoute } from '../lib/toast.ts'
import { scrollToClear, TOAST_CLEAR_GAP } from '../lib/toastClearance.ts'
import './AppToaster.css'

/**
 * Single toast system: Sonner only, mounted once at the root (main.tsx)
 * so a toast fired on a route outside the app shell (onboarding,
 * invites) or right before a navigation is still shown. Sonner does not
 * replay toasts fired while no Toaster is mounted.
 *
 * Redesign (spec section 7): every toast is an onyx card with linen
 * text, in both themes, so Sonner runs in its dark theme for its own
 * description, action and close colors. Sonner announces toasts in a
 * polite live region. Every toast has a 44 px close button inside the
 * card, and its action is a 44 px button (AppToaster.css). Errors stay
 * until closed; an Undo leaves by itself unless it is held, and leaves
 * when the person moves to another screen (lib/toast.ts).
 *
 * Phone: just above the dock, or a job's action capsule, never over
 * either, so the dock and the job's main actions stay reachable while a
 * toast shows, however long it stays (states-10, flows-ops-15). When one
 * appears the page moves just enough to keep the place the person was
 * working clear of it, with room added at the end of the page for that
 * (lib/toastClearance.ts). Desktop: bottom right, left of the corner
 * plus button column (Jobs keeps its New deal button there).
 */
export default function AppToaster() {
  const { pathname } = useLocation()
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    leaveRoute(pathname)
    // A new screen starts without the room kept for the last one's toast.
    document.documentElement.style.removeProperty('--fh-toast-space')
  }, [pathname])
  useEffect(() => keepWorkClear(box.current), [])

  return (
    <div ref={box} className="fhs-toaster">
      <SonnerToaster
        position="bottom-right"
        theme="dark"
        visibleToasts={3}
        closeButton
        offset={{ bottom: '20px', right: '92px' }}
        mobileOffset={{ bottom: `calc(var(--fh-mobile-dock-height) + ${TOAST_CLEAR_GAP}px)`, left: '16px', right: '16px' }}
        toastOptions={{
          className: 'fhs-toast fh-onyx-scope',
          style: {
            maxWidth: 'min(380px, calc(100vw - 32px))',
            background: 'var(--fh-onyx)',
            color: 'var(--fh-linen)',
            border: '1px solid var(--fh-onyx-line)',
            borderRadius: 14,
            boxShadow: 'var(--fh-shadow-overlay)',
            fontFamily: 'var(--fh-font-body)'
          }
        }}
      />
    </div>
  )
}

// After a toast slides in (Sonner takes 0.4 s) and a ticked row has left.
const SETTLE_MS = 450

/** Whether the element sits in something fixed or stuck to the screen. */
function pinned(el: Element | null): boolean {
  for (let node = el; node && node !== document.body; node = node.parentElement) {
    const { position } = getComputedStyle(node)
    if (position === 'fixed' || position === 'sticky') return true
  }
  return false
}

/** On a phone, keeps the place the person was working clear of a toast that appears. */
function keepWorkClear(root: HTMLElement | null): (() => void) | undefined {
  if (!root || typeof MutationObserver === 'undefined') return
  // The list is found at the tap: a ticked row has often left it by the
  // time the toast shows.
  let tap: { y: number; list: Element | null; at: number } | null = null
  const onDown = (e: PointerEvent) => {
    const target = e.target instanceof Element ? e.target : null
    if (target?.closest('[data-sonner-toaster]')) return
    // A bar pinned to the screen (a form's Save bar, the dock) does not
    // move with the page, and a create form's toasts already sit above its
    // Save bar (new.css). Moving the page for it only pulls the form's end
    // up under the toast.
    tap = pinned(target) ? null : { y: e.clientY, list: target?.closest('ul, ol, [role="list"]') ?? null, at: Date.now() }
  }
  document.addEventListener('pointerdown', onDown, true)

  let shown = new Set<Element>()
  let timer: ReturnType<typeof setTimeout> | null = null
  const observer = new MutationObserver(() => {
    const toasts = Array.from(root.querySelectorAll('[data-sonner-toast]:not([data-removed="true"])'))
    const fresh = toasts.some((t) => !shown.has(t))
    shown = new Set(toasts)
    if (!fresh || !window.matchMedia('(max-width: 600px)').matches) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      const live = Array.from(root.querySelectorAll('[data-sonner-toast]:not([data-removed="true"])'))
      if (!live.length) return
      const toastTop = Math.min(...live.map((t) => t.getBoundingClientRect().top))
      // Room at the end of the page, so even the last row can move clear.
      document.documentElement.style.setProperty('--fh-toast-space', `${Math.ceil(window.innerHeight - toastTop + TOAST_CLEAR_GAP)}px`)
      if (!tap || Date.now() - tap.at > 3000) return
      const header = document.querySelector('.fh-app-header')
      const list = tap.list?.isConnected ? tap.list : null
      const by = scrollToClear({
        toastTop,
        headerBottom: header ? header.getBoundingClientRect().bottom : 0,
        tapY: tap.y,
        list: list ? list.getBoundingClientRect() : null
      })
      if (by > 0) {
        const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        window.scrollBy({ top: by, behavior: still ? 'auto' : 'smooth' })
      }
    }, SETTLE_MS)
  })
  observer.observe(root, { childList: true, subtree: true })
  return () => {
    observer.disconnect()
    document.removeEventListener('pointerdown', onDown, true)
    if (timer) clearTimeout(timer)
  }
}
