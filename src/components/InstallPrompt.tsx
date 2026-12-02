// InstallPrompt, surfaces an "Install" CTA so users don't have to
// hunt for the address-bar icon or the three-dot menu.
//
// Three modes:
//   1. Chrome / Edge / Android Chrome:
//      - Captures the `beforeinstallprompt` event (prevents the
//        browser's silent auto-prompt)
//      - Shows a banner with an explicit "Install" button that fires
//        the deferred prompt on click
//   2. iOS Safari (fires no beforeinstallprompt at all):
//      - Shows a hint banner pointing at Share → Add to Home Screen
//   3. Already installed (display-mode: standalone OR navigator.standalone)
//      or inside the App Store app (the WebView shell, isNativeShell):
//      - Renders nothing. The app has no Share button and is installed.
//
// It is asked for after first value, not on day one: only once the app
// has been opened on three different days, and only on Today, so it never
// covers a form someone is filling in (create and edit screens, the quote
// editor, Import). On Today it is a row at the end of the page, not a
// banner over it.
//
// Dismissal is sticky for 30 days via localStorage so we don't nag.
// Auto-clears on `appinstalled` so the banner disappears the moment
// the install completes.

import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Download, Share, X } from 'lucide-react'
import { isNativeShell } from '../lib/nativeShell.ts'
import { Button, Icon, IconButton } from './fh'
import './install-prompt.css'

const DISMISS_KEY = 'fh-pwa-install-dismissed-at'
const DISMISS_TTL_MS = 30 * 24 * 60 * 60 * 1000
const DAYS_KEY = 'fh-pwa-days-used'
/** Days of use before the offer is made. */
export const DAYS_BEFORE_OFFER = 3
/** The screens it may show on: Today, which holds no form. */
const OFFER_PATHS = new Set(['/'])

type DeferredInstallPrompt = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  if (window.matchMedia('(display-mode: standalone)').matches) return true
  return (navigator as unknown as { standalone?: boolean }).standalone === true
}

function isIos(): boolean {
  if (typeof window === 'undefined') return false
  const ua = navigator.userAgent
  if (!/iPad|iPhone|iPod/.test(ua)) return false
  // Exclude in-app browsers (FB, Instagram) where Add to Home Screen
  // isn't available, showing the hint there would be wrong.
  if (/FBAN|FBAV|Instagram|Line\//i.test(ua)) return false
  return true
}

/** A local calendar day, such as 2026-12-02. */
function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/**
 * Adds today to the days the app was used on and returns how many there
 * are, up to DAYS_BEFORE_OFFER. The list never grows past that.
 */
export function noteDayOfUse(saved: string | null, today: Date = new Date()): { days: string[]; count: number } {
  let days: string[] = []
  try {
    const parsed: unknown = saved ? JSON.parse(saved) : []
    if (Array.isArray(parsed)) days = parsed.filter((d): d is string => typeof d === 'string')
  } catch {
    days = []
  }
  const key = dayKey(today)
  if (!days.includes(key)) days = [...days, key]
  days = days.slice(-DAYS_BEFORE_OFFER)
  return { days, count: days.length }
}

function rememberDayOfUse(): number {
  if (typeof window === 'undefined') return 0
  try {
    const { days, count } = noteDayOfUse(window.localStorage.getItem(DAYS_KEY))
    window.localStorage.setItem(DAYS_KEY, JSON.stringify(days))
    return count
  } catch {
    // Private mode: no memory of earlier days, so no offer.
    return 0
  }
}

/** Whether the offer may show here: on the web, on Today, after a few days of use. */
export function installOfferAllowed({ native, pathname, daysUsed }: { native: boolean; pathname: string; daysUsed: number }): boolean {
  return !native && OFFER_PATHS.has(pathname) && daysUsed >= DAYS_BEFORE_OFFER
}

function wasRecentlyDismissed(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const raw = window.localStorage.getItem(DISMISS_KEY)
    if (!raw) return false
    const dismissedAt = Number(raw)
    if (!Number.isFinite(dismissedAt)) return false
    return Date.now() - dismissedAt < DISMISS_TTL_MS
  } catch {
    return false
  }
}

function rememberDismiss() {
  try {
    window.localStorage.setItem(DISMISS_KEY, String(Date.now()))
  } catch {
    // private mode etc, banner just re-shows next session, that's ok
  }
}

export default function InstallPrompt() {
  const { pathname } = useLocation()
  const [native] = useState(isNativeShell)
  const [daysUsed] = useState(() => (native ? 0 : rememberDayOfUse()))
  const [deferredPrompt, setDeferredPrompt] = useState<DeferredInstallPrompt | null>(null)
  const [iosHint, setIosHint] = useState(false)
  const [hidden, setHidden] = useState(false)

  useEffect(() => {
    if (native || isStandalone()) return
    if (wasRecentlyDismissed()) return

    if (isIos()) {
      // Defer 3s so the banner doesn't slam in on first paint while
      // the rest of the app is still hydrating.
      const t = window.setTimeout(() => setIosHint(true), 3000)
      return () => window.clearTimeout(t)
    }

    function onBeforeInstallPrompt(e: Event) {
      e.preventDefault()
      setDeferredPrompt(e as DeferredInstallPrompt)
    }
    function onInstalled() {
      setDeferredPrompt(null)
      setIosHint(false)
      setHidden(true)
    }

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [native])

  if (hidden) return null
  if (!installOfferAllowed({ native, pathname, daysUsed })) return null
  if (!deferredPrompt && !iosHint) return null

  const handleInstall = async () => {
    if (!deferredPrompt) return
    try {
      await deferredPrompt.prompt()
      const { outcome } = await deferredPrompt.userChoice
      if (outcome === 'dismissed') rememberDismiss()
    } catch {
      // user cancelled the chooser, treat like a dismiss so we don't loop
      rememberDismiss()
    }
    setDeferredPrompt(null)
  }

  const handleDismiss = () => {
    rememberDismiss()
    setHidden(true)
  }

  const isIosMode = iosHint && !deferredPrompt

  return (
    // A passive, unsolicited offer, so a labelled region rather than a
    // dialog: it must not claim or trap focus while someone is working.
    // It is a part of the page, after what Today holds (AppShell renders
    // it at the end of the page column), so it never covers anything.
    <section role="region" aria-label="Install Fieldhorse" className="fh-install">
      <span className="fh-install__mark" aria-hidden="true">
        <Icon icon={isIosMode ? Share : Download} size={18} />
      </span>
      <div className="fh-install__text">
        <strong>Install Fieldhorse</strong>
        <p>
          {isIosMode
            ? 'Tap Share, then "Add to Home Screen"'
            : 'Add to your home screen for one tap access.'}
        </p>
      </div>
      {!isIosMode && (
        <Button variant="primary" size="mini" onClick={() => { void handleInstall() }}>Install</Button>
      )}
      <IconButton aria-label="Dismiss install prompt" icon={X} variant="plain" size={44} onClick={handleDismiss} />
    </section>
  )
}
