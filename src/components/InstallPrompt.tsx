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
// editor, Import).
//
// Dismissal is sticky for 30 days via localStorage so we don't nag.
// Auto-clears on `appinstalled` so the banner disappears the moment
// the install completes.

import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Download, Share, X } from 'lucide-react'
import { isNativeShell } from '../lib/nativeShell.ts'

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
    // A passive, unsolicited banner, so a labelled region rather than a
    // dialog: it must not claim or trap focus while someone is working.
    <div
      role="region"
      aria-label="Install Fieldhorse"
      style={{
        position: 'fixed',
        left: 16,
        right: 16,
        // Sit above the mobile BottomNav (it ranges ~64–80px tall) and
        // safe-area inset on notched devices.
        bottom: 'calc(var(--fh-mobile-dock-height) + 16px)',
        // Above the nav, below every sheet and dialog (tokens.css), so an
        // open sheet's commit button is never covered.
        zIndex: 'var(--z-banner)',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '12px 12px',
        background: 'rgba(20, 20, 20, 0.96)',
        backdropFilter: 'saturate(140%) blur(12px)',
        WebkitBackdropFilter: 'saturate(140%) blur(12px)',
        border: '1px solid rgba(201, 150, 58, 0.35)',
        borderRadius: 10,
        boxShadow: '0 20px 50px rgba(20, 20, 20, 0.45)',
        // The banner stays dark in both themes, so its ink is pinned to
        // linen; the theme's ink turns onyx in daylight.
        color: 'var(--linen)',
        maxWidth: 520,
        margin: '0 auto',
      }}
    >
      <div
        aria-hidden="true"
        style={{
          width: 36,
          height: 36,
          borderRadius: 10,
          background: 'linear-gradient(135deg, rgba(201, 150, 58,0.25), rgba(201, 150, 58,0.08))',
          border: '1px solid rgba(201, 150, 58, 0.4)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        {isIosMode ? <Share size={18} color="#C9963A" /> : <Download size={18} color="#C9963A" />}
      </div>

      <div style={{ flex: 1, minWidth: 0, lineHeight: 1.3 }}>
        <div style={{ fontWeight: 600, fontSize: 14 }}>Install Fieldhorse</div>
        <div style={{ fontSize: 12, opacity: 0.75, marginTop: 2 }}>
          {isIosMode
            ? 'Tap Share, then "Add to Home Screen"'
            : 'Add to your home screen for one tap access.'}
        </div>
      </div>

      {!isIosMode && (
        <button
          type="button"
          onClick={handleInstall}
          style={{
            padding: '8px 12px',
            background: 'var(--fh-gold, #AD4029)',
            color: 'var(--fh-on-gold, #FFFFFF)',
            minHeight: 44,
            border: 'none',
            borderRadius: 10,
            fontSize: 14,
            fontWeight: 600,
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          Install
        </button>
      )}

      <button
        type="button"
        onClick={handleDismiss}
        aria-label="Dismiss install prompt"
        style={{
          // A phone target: 44 px square around the 16 px cross.
          width: 44,
          height: 44,
          padding: 0,
          justifyContent: 'center',
          background: 'transparent',
          color: 'var(--linen)',
          opacity: 0.5,
          border: 'none',
          borderRadius: 10,
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          flexShrink: 0,
        }}
      >
        <X size={16} />
      </button>
    </div>
  )
}
