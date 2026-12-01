import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { appPathFromNative, isNativeShell, nativeCan, onNativeMessage, postToNative } from '../lib/nativeShell.ts'
import { statusBarTone, type Tone } from '../lib/nativeChrome.ts'
import NativePullToRefresh from './NativePullToRefresh.tsx'

// The page's half of the phone app (mobile/, a WebView shell). Nothing
// here does anything in a plain browser.
//
// * A tapped notification asks the page to open its link (a quote, a job,
//   the inbox). The page moves there in place, with no reload.
// * The page tells the app whether the strip under the status bar is dark
//   or light, so the clock is drawn in the colour that reads on it.
// * A pull at the top of a screen reads its data again in place
//   (NativePullToRefresh), once the app no longer reloads on a pull.

/**
 * Tells the app what is under the status bar, and again whenever that
 * changes: another screen, the theme at sunrise or sunset, a scroll that
 * carries a photo away, a photo opened full screen. Returns the function
 * that stops it.
 */
function watchStatusBar(): () => void {
  let told: Tone | null = null
  let soonTimer = 0
  let settleTimer = 0
  const tell = () => {
    const tone = statusBarTone()
    if (tone && tone !== told && postToNative({ type: 'chrome', top: tone })) told = tone
  }
  // Read shortly after a change, and once more when colour transitions
  // and late content have settled.
  const soon = () => {
    if (soonTimer) return
    soonTimer = window.setTimeout(() => {
      soonTimer = 0
      tell()
      window.clearTimeout(settleTimer)
      settleTimer = window.setTimeout(tell, 500)
    }, 120)
  }
  const observer = new MutationObserver(soon)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  observer.observe(document.body, { childList: true, subtree: true })
  window.addEventListener('scroll', soon, { passive: true })
  window.addEventListener('resize', soon)
  document.addEventListener('visibilitychange', soon)
  soon()
  return () => {
    observer.disconnect()
    window.removeEventListener('scroll', soon)
    window.removeEventListener('resize', soon)
    document.removeEventListener('visibilitychange', soon)
    window.clearTimeout(soonTimer)
    window.clearTimeout(settleTimer)
  }
}

export default function NativeNavigation() {
  const navigate = useNavigate()
  useEffect(() => onNativeMessage((message) => {
    if (message.type !== 'navigate') return
    const path = appPathFromNative(message.path)
    if (path) navigate(path)
  }), [navigate])
  useEffect(() => (isNativeShell() ? watchStatusBar() : undefined), [])
  return nativeCan('pull') ? <NativePullToRefresh /> : null
}
