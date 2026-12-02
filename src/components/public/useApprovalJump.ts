// The "Review and approve" link at the top of a customer's quote and the
// approval card it leads to, three or four screens further down.
//
// The link is a jump inside the page: it scrolls the card to the top of the
// window and moves focus to it, so a keyboard or screen reader lands where
// the eye does. Nothing opens over the page and the address does not change.
//
// Once the card is in view the link has nothing left to do, so it goes
// away. How it goes matters on a phone: taking it out of the page while the
// customer is reading the card would pull the page up under their thumb in
// a browser that does not hold its place (Safari), so the link keeps its
// space and only stops showing ('hidden'). When the card is already in view
// without any scrolling (a short quote on a tall screen) the link is never
// drawn at all ('none').

import { useCallback, useEffect, useRef, useState } from 'react'
import type { MouseEvent } from 'react'

export type ApprovalJumpState = 'shown' | 'hidden' | 'none'

export type ApprovalJump = {
  /** The id the link points at; put it on the element that holds the approval card. */
  targetId: string
  /** Ref for that element. */
  target: (el: HTMLElement | null) => void
  state: ApprovalJumpState
  onJump: (e: MouseEvent<HTMLAnchorElement>) => void
}

/** How much of the card must show before it counts as in view, in px. */
const CARD_SHOWING = 96

export function useApprovalJump(targetId = 'approve'): ApprovalJump {
  const [el, setEl] = useState<HTMLElement | null>(null)
  const [state, setState] = useState<ApprovalJumpState>('shown')
  const elRef = useRef<HTMLElement | null>(null)
  elRef.current = el

  useEffect(() => {
    if (!el || typeof IntersectionObserver === 'undefined') {
      setState('shown')
      return
    }
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1]
      if (!entry) return
      setState(entry.isIntersecting ? (window.scrollY < 4 ? 'none' : 'hidden') : 'shown')
    }, { rootMargin: `0px 0px -${CARD_SHOWING}px 0px` })
    observer.observe(el)
    return () => observer.disconnect()
  }, [el])

  const onJump = useCallback((e: MouseEvent<HTMLAnchorElement>) => {
    const card = elRef.current
    if (!card) return
    e.preventDefault()
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    card.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' })
    card.focus({ preventScroll: true })
  }, [])

  return { targetId, target: setEl, state, onJump }
}
