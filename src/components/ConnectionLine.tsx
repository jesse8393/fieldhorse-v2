import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation } from 'react-router-dom'
import { SignalMedium, WifiOff } from 'lucide-react'
import type { QueryClient } from '@tanstack/react-query'
import Button from './fh/Button.tsx'
import Icon from './fh/Icon.tsx'
import { useSyncInput } from './fh/SyncPill.tsx'
import { connectionMessage, oldestSavedAt } from '../lib/connection.ts'
import { readHealth } from '../lib/readHealth.ts'
import { keptSavedAt, subscribeKept } from '../lib/queryClient.ts'
import { REFRESH_EVENT } from '../lib/refreshOnReturn.ts'

// One quiet line under the header, on every screen, that says what the
// connection is doing (lib/connection.ts has the words). It reads the same
// state as the sync pill. With nothing to say it is empty and takes no
// room. It is part of the page, never a pop up, and it stays under the
// header while the page scrolls, so a person halfway down a list still
// knows why it is not moving.
//
// It is always in the page, even when empty, so a screen reader hears the
// words arrive (a live region that appears with its text already in it is
// often not read).

export default function ConnectionLine() {
  const { online, queued } = useSyncInput()
  const client = useQueryClient()
  const [savedAt, setSavedAt] = useState<number | null>(null)

  // Offline, the time comes from what the screen on show has saved; it is
  // read again whenever a screen starts or stops using a query.
  useEffect(() => {
    if (online) return
    const read = () => setSavedAt(oldestSavedAt(client))
    read()
    return client.getQueryCache().subscribe((event) => {
      if (event.type === 'observerAdded' || event.type === 'observerRemoved' || event.type === 'updated') read()
    })
  }, [online, client])

  // Sticks just under the app header, however tall that is on this device
  // (the notch, a wrapped company name), and at the top where a screen
  // hides the header.
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const line = ref.current
    const header = document.querySelector<HTMLElement>('.fh-app-header')
    if (!line || !header) return
    const place = () => {
      const height = header.getBoundingClientRect().height
      line.style.top = `${height}px`
      line.classList.toggle('is-top', height === 0)
    }
    place()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(place)
    observer.observe(header)
    return () => observer.disconnect()
  }, [])

  // Marks the page while there is no signal, so a lone placeholder holds
  // still instead of shimmering at a read that cannot land (fh-components.css).
  useEffect(() => {
    const root = document.documentElement
    if (online) delete root.dataset.fhOffline
    else root.dataset.fhOffline = 'true'
    return () => { delete root.dataset.fhOffline }
  }, [online])

  // Slow or dying reads, while the browser still says online.
  const health = useSyncExternalStore(readHealth.subscribe, readHealth.get, () => 'ok' as const)
  // Slow, but the screen already shows what it had: a refresh, not a load.
  const [hasData, setHasData] = useState(false)
  useEffect(() => {
    if (health !== 'slow') return
    const read = () => setHasData(refreshingOnly(client))
    read()
    return client.getQueryCache().subscribe(read)
  }, [health, client])
  // Tasks, Team and Timesheets show a copy they kept by hand (keptRead),
  // which no query on screen holds: its time counts too (states-3 review).
  const { pathname } = useLocation()
  const keptAt = useSyncExternalStore(subscribeKept, () => keptSavedAt(pathname), () => null)
  const shownAt = savedAt === null ? keptAt : keptAt === null ? savedAt : Math.min(savedAt, keptAt)
  const message = connectionMessage({ online, queued, savedAt: shownAt, now: Date.now(), health, hasData })

  // While the screen shows its own error card with Try again, the line
  // keeps its words and leaves the button to the card: one Try again on
  // the screen, not two (states-r2).
  const [cardRetry, setCardRetry] = useState(false)
  useEffect(() => {
    const main = document.getElementById('fh-main')
    if (health !== 'failing' || !main) { setCardRetry(false); return }
    const read = () => setCardRetry(main.querySelector('.fh-data-error__retry') !== null)
    read()
    if (typeof MutationObserver === 'undefined') return
    const observer = new MutationObserver(read)
    observer.observe(main, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [health])
  const offerRetry = Boolean(message?.retry) && !(message?.kind === 'failing' && cardRetry)

  // Ask afresh for whatever is still loading or has failed. A read that is
  // stuck on a dead connection often lands when it is simply sent again.
  function tryAgain() {
    void client.refetchQueries({
      type: 'active',
      predicate: (query) => query.state.fetchStatus === 'fetching' || query.state.status !== 'success'
    })
    window.dispatchEvent(new Event(REFRESH_EVENT))
  }

  return (
    <div
      ref={ref}
      className={message ? `fhc-connline fhc-connline--${message.kind}` : 'fhc-connline'}
      role="status"
      aria-live="polite"
      data-testid="connection-line"
    >{message && (
      <>
        {/* The icon flows with the words, so a narrow line wraps words, never a lone icon. */}
        <span className="fhc-connline__text">
          <Icon icon={message.kind === 'slow' ? SignalMedium : WifiOff} size={18} />{message.text}
        </span>
        {offerRetry && <Button variant="quiet" size="mini" onClick={tryAgain}>Try again</Button>}
      </>
    )}</div>
  )
}

/** Every read on its way on this screen already has rows to show. */
function refreshingOnly(client: QueryClient): boolean {
  const loading = client.getQueryCache().findAll({ type: 'active', fetchStatus: 'fetching' })
  return loading.length > 0 && loading.every((query) => query.state.data !== undefined)
}
