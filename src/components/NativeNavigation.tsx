import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  appPathFromNative,
  applyNativeInsets,
  applyTextScale,
  insetsFrom,
  isNativeShell,
  nativeCan,
  nativeInsets,
  nativeTextScale,
  onNativeMessage,
  postToNative,
} from '../lib/nativeShell.ts'
import { statusBarTone, type Tone } from '../lib/nativeChrome.ts'
import { useAuth } from '../contexts/AuthContext.tsx'
import NativePullToRefresh from './NativePullToRefresh.tsx'

// The page's half of the phone app (mobile/, a WebView shell). Nothing
// here does anything in a plain browser.
//
// * A tapped notification asks the page to open its link (a quote, a job,
//   the inbox). The page moves there in place, with no reload.
// * The page tells the app whether the strip under the status bar is dark
//   or light, so the clock is drawn in the colour that reads on it.
// * A pull at the top of a screen reads its data again in place
//   (NativePullToRefresh), once the app no longer reloads on a pull. Only
//   when signed in: Sign in and the legal pages have nothing to read again.
// * The page says when its first real screen has painted, and the app
//   keeps its splash up until then: one loading sequence, with no blank
//   page and no second logo screen in between.
// * The page's text follows the phone's text size on an iPhone (on
//   Android the WebView zooms it).
// * On Android the page keeps the real sizes of the status bar and the
//   system buttons, for a WebView that reports no safe areas.

// What the app said before the page loaded is applied here, as this module
// loads and before React draws anything, so no screen is drawn at the
// usual size first and then jumps.
if (isNativeShell()) {
  applyTextScale(nativeTextScale())
  applyNativeInsets(nativeInsets())
}

/** The screen that only says the app is loading (AppLoading in App.tsx). */
const BOOT_SCREEN = '[data-fh-boot]'
/** The class the app's bootstrap script paints the splash colour with (mobile/lib/shell.ts). */
const BOOT_PAINT = 'fh-native-boot'
/** Ready is said once for each load of the page. */
let readySaid = false

/**
 * Says ready to the app, once, when a real screen is on the page: the app
 * shell with its header, Sign in, or any other route, but not the loading
 * screen and not an empty stage. The page goes back to its own colours
 * first and is given two frames to paint them, so the splash lifts onto
 * the finished screen.
 */
function sayReadyOnFirstScreen(): () => void {
  const root = document.getElementById('root')
  let seen = false
  let frame = 0
  const observer = new MutationObserver(() => check())
  function check() {
    if (seen || readySaid || !root || document.querySelector(BOOT_SCREEN)) return
    // A screen with nothing to read yet is not a screen: Sign in holds an
    // empty stage while the session is checked.
    if (!root.textContent?.trim()) return
    seen = true
    observer.disconnect()
    document.documentElement.classList.remove(BOOT_PAINT)
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        readySaid = true
        postToNative({ type: 'ready' })
      })
    })
  }
  if (root) observer.observe(root, { childList: true, subtree: true, characterData: true })
  check()
  return () => {
    observer.disconnect()
    cancelAnimationFrame(frame)
  }
}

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
  const { session } = useAuth()
  useEffect(() => onNativeMessage((message) => {
    if (message.type === 'text:scale') applyTextScale(message.scale)
    if (message.type === 'insets') applyNativeInsets(insetsFrom(message))
    if (message.type !== 'navigate') return
    const path = appPathFromNative(message.path)
    if (path) navigate(path)
  }), [navigate])
  useEffect(() => (isNativeShell() ? watchStatusBar() : undefined), [])
  useEffect(() => (isNativeShell() ? sayReadyOnFirstScreen() : undefined), [])
  return session && nativeCan('pull') ? <NativePullToRefresh /> : null
}
