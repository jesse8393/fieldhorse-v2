import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowDown } from 'lucide-react'
import { Icon, SyncPill } from './fh/index.ts'
import { PULL_TRIGGER, isPull, pullPath, pullTravel, startsPull } from '../lib/pullToRefresh.ts'
import './native-pull.css'

// Pull to refresh inside the phone app (mounted by NativeNavigation, and
// only when the app says it no longer reloads on a pull itself).
//
// Pull down at the top of any screen: a capsule comes down with the
// finger, its arrow turns up past the mark, and letting go there reads
// the data on screen again, in place. Nothing reloads and the scroll
// position stays. While it reads the capsule says Refreshing; it ends on
// the live sync pill (Updated, Syncing, or Offline with what is queued),
// then leaves. With no signal it reads nothing and says Offline.
//
// The gesture's rules are in lib/pullToRefresh.ts. The listeners are
// passive: they watch the touch and never take it from the page.

type Phase = 'idle' | 'pulling' | 'armed' | 'refreshing' | 'done' | 'leaving'

const MIN_REFRESH_MS = 600
const MAX_REFRESH_MS = 8000
const DONE_MS = 1100
const LEAVE_MS = 360

const wait = (ms: number) => new Promise<void>((resolve) => { window.setTimeout(resolve, ms) })

export default function NativePullToRefresh() {
  const queryClient = useQueryClient()
  const [phase, setPhase] = useState<Phase>('idle')
  const phaseRef = useRef<Phase>('idle')
  const pill = useRef<HTMLDivElement | null>(null)
  const alive = useRef(true)

  const go = useCallback((next: Phase) => {
    phaseRef.current = next
    setPhase(next)
  }, [])

  const refresh = useCallback(async () => {
    pill.current?.style.removeProperty('--fhn-travel')
    const online = typeof navigator === 'undefined' || navigator.onLine !== false
    if (online) {
      go('refreshing')
      // Every query a mounted screen is showing, read again. A read that
      // hangs does not hold the capsule on screen.
      const read = queryClient.refetchQueries({ type: 'active' }, { cancelRefetch: false }).catch(() => {})
      await Promise.all([wait(MIN_REFRESH_MS), Promise.race([read, wait(MAX_REFRESH_MS)])])
      if (!alive.current) return
    }
    go('done')
    await wait(DONE_MS)
    if (!alive.current) return
    go('leaving')
    await wait(LEAVE_MS)
    if (alive.current) go('idle')
  }, [go, queryClient])

  useEffect(() => {
    alive.current = true
    let start: { x: number; y: number } | null = null
    let pulling = false

    const letGo = () => {
      start = null
      pulling = false
      pill.current?.style.removeProperty('--fhn-travel')
      if (phaseRef.current === 'pulling' || phaseRef.current === 'armed') go('idle')
    }
    const onStart = (event: TouchEvent) => {
      start = null
      pulling = false
      if (phaseRef.current !== 'idle' || event.touches.length !== 1) return
      if (!startsPull(window.scrollY, pullPath(event.target))) return
      start = { x: event.touches[0].clientX, y: event.touches[0].clientY }
    }
    const onMove = (event: TouchEvent) => {
      if (!start) return
      if (event.touches.length !== 1 || window.scrollY > 0) { letGo(); return }
      const dx = event.touches[0].clientX - start.x
      const dy = event.touches[0].clientY - start.y
      if (!pulling) {
        const pull = isPull(dx, dy)
        if (pull === null) return
        if (!pull) { start = null; return }
        pulling = true
      }
      const travel = pullTravel(dy)
      pill.current?.style.setProperty('--fhn-travel', `${travel}px`)
      const next: Phase = travel >= PULL_TRIGGER ? 'armed' : 'pulling'
      if (phaseRef.current !== next) go(next)
    }
    const onEnd = () => {
      if (!start) return
      const armed = pulling && phaseRef.current === 'armed'
      start = null
      pulling = false
      if (armed) void refresh()
      else letGo()
    }
    window.addEventListener('touchstart', onStart, { passive: true })
    window.addEventListener('touchmove', onMove, { passive: true })
    window.addEventListener('touchend', onEnd, { passive: true })
    window.addEventListener('touchcancel', letGo, { passive: true })
    return () => {
      alive.current = false
      window.removeEventListener('touchstart', onStart)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('touchend', onEnd)
      window.removeEventListener('touchcancel', letGo)
    }
  }, [go, refresh])

  if (typeof document === 'undefined') return null

  const dragging = phase === 'pulling' || phase === 'armed'
  const className = `fhn-pull fh-onyx-scope${dragging ? ' is-pulling' : ''}${phase === 'armed' ? ' is-armed' : ''}${phase === 'leaving' ? ' is-leaving' : ''}`

  return createPortal(
    <div ref={pill} className={className} hidden={phase === 'idle'} data-phase={phase}>
      {dragging && (
        <span className="fhn-pull__arrow"><Icon icon={ArrowDown} size={22} /></span>
      )}
      {phase === 'refreshing' && (
        <span className="fhc-sync fhc-sync--syncing" role="status" aria-live="polite">
          <span className="fhc-sync__dot" aria-hidden="true" />
          <span className="fhc-sync__label">Refreshing</span>
        </span>
      )}
      {(phase === 'done' || phase === 'leaving') && <SyncPill syncedLabel="Updated" />}
    </div>,
    document.body
  )
}
