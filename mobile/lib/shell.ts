// mobile/lib/shell.ts
//
// The phone app is the web app in a WebView, plus what a browser tab cannot
// do well: Apple and Google push, the share sheet for PDFs, exports and
// customer links, the in-app browser for other sites, the phone, mail and
// maps apps for their links, a status bar that suits the page, one loading
// sequence, and text and system bars that follow the phone. The page and
// the app talk through window.FieldhorseNative,
// window.ReactNativeWebView.postMessage and a 'fieldhorse-native' window
// event (src/lib/nativeShell.ts is the page's half).
//
// Everything here is a pure decision, so it is tested without a phone.

import { API_BASE } from './apiBase'

/** The web app the WebView shows. Same site as the /api functions. */
export const WEB_APP_URL = (process.env.EXPO_PUBLIC_WEB_APP_URL || API_BASE).replace(/\/+$/, '')

export type Navigation = 'app' | 'browser' | 'system' | 'block'

const SYSTEM_SCHEMES = new Set(['tel:', 'sms:', 'mailto:', 'maps:', 'geo:', 'comgooglemaps:', 'facetime:', 'facetime-audio:'])

const MAPS_HOSTS = new Set(['maps.apple.com', 'maps.google.com', 'maps.app.goo.gl'])
const GOOGLE_HOSTS = new Set(['www.google.com', 'google.com'])

/**
 * A web address the Maps app opens itself: Apple Maps, Google Maps and
 * Google's short map links. Navigate in the web app is one of these
 * (src/lib/todayView.ts navigateHref), so directions start in Maps
 * instead of a web map inside the in-app browser.
 */
function isMapsLink(url: URL): boolean {
  if (url.protocol !== 'https:') return false
  if (MAPS_HOSTS.has(url.hostname)) return true
  return GOOGLE_HOSTS.has(url.hostname) && (url.pathname === '/maps' || url.pathname.startsWith('/maps/'))
}

/**
 * Where a link goes: the web app stays in the WebView; another web site
 * opens in the in-app browser; phone, text, mail and map links go to the
 * phone; anything else is refused.
 */
export function routeNavigation(url: string, appUrl: string = WEB_APP_URL): Navigation {
  if (url === 'about:blank' || url === 'about:srcdoc') return 'app'
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return 'block'
  }
  if (parsed.protocol === 'blob:' || parsed.protocol === 'data:') return 'app'
  if (SYSTEM_SCHEMES.has(parsed.protocol)) return 'system'
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return 'block'
  if (isMapsLink(parsed)) return 'system'
  let app: URL
  try {
    app = new URL(appUrl)
  } catch {
    return 'browser'
  }
  return parsed.origin === app.origin ? 'app' : 'browser'
}

export type WebMessage =
  | { type: 'push:register' }
  | { type: 'push:unregister' }
  | { type: 'file:save'; filename: string; mimeType: string; base64: string }
  | { type: 'share'; url: string; title: string; text: string }
  | { type: 'chrome'; top: 'dark' | 'light' }
  | { type: 'ready' }

/**
 * What this build of the app can do beyond the first release, announced to
 * the page before it loads. The web app ships on its own schedule, so it
 * asks before it relies on one: an older app that cannot open the share
 * sheet keeps the page's own copy to the clipboard.
 */
export const SHELL_FEATURES = ['share', 'pull'] as const

/**
 * How the WebView behaves, where a test can read it.
 *
 * pullToRefreshEnabled: off. The WebView's own pull reloads the whole app
 * (blank page, logo, skeleton, scroll position lost). The page refreshes
 * the data on screen instead, and only when the app lists 'pull' above
 * (src/components/NativePullToRefresh.tsx).
 *
 * bounces and overScrollMode: no rubber band and no stretch at the ends
 * of a scroll, on purpose. The header and the dock are part of the page,
 * and a bounce drags them along with it, which no native app does. (On an
 * iPhone the WebView forces the bounce on while its pull to refresh is on,
 * so this only took effect once that was turned off.)
 *
 * keyboardDisplayRequiresUserAction: off. Search, New lead and New client
 * open with their first field in focus so typing can start at once. An
 * iPhone WebView raises the keyboard only for a focus a tap caused unless
 * this is off, which cost one more tap. Fields the page focuses later
 * (the reply field after a send) follow something the person did.
 *
 * allowsLinkPreview: off. The dock tabs, the rows and the wordmark are
 * links, and a long press on one opened a preview of the web address on
 * an iPhone. The page also turns off text selection and the callout on
 * its controls (src/styles/fh-components.css).
 */
export const WEB_VIEW_BEHAVIOR = {
  pullToRefreshEnabled: false,
  bounces: false,
  overScrollMode: 'never',
  keyboardDisplayRequiresUserAction: false,
  allowsLinkPreview: false,
} as const

/**
 * App bound sites (iOS). An iPhone's WebView runs a service worker only
 * for a site the app names under WKAppBoundDomains in its Info.plist
 * (app.json, ios.infoPlist), and only while the WebView limits its
 * navigations to those sites. With both, the web app's worker keeps the
 * app shell and the last data, so the app opens with no signal the way
 * the same web app does in Safari, instead of showing No signal.
 *
 * Only the web app itself is bound: it is the one site the WebView
 * shows. The page's calls to Supabase and the weather are requests, not
 * navigations, and need no binding. Every other site opens in the in-app
 * browser (routeNavigation), and leaving it unbound means WebKit itself
 * refuses to show it inside the app's frame. Apple takes at most ten.
 */
export const APP_BOUND_DOMAINS_MAX = 10

/** The bound sites in an Expo config (app.json's expo, or Constants.expoConfig). */
export function appBoundDomains(config: unknown): string[] {
  const list = (config as { ios?: { infoPlist?: { WKAppBoundDomains?: unknown } } } | null | undefined)?.ios?.infoPlist?.WKAppBoundDomains
  if (!Array.isArray(list)) return []
  return list.filter((host): host is string => typeof host === 'string' && host.length > 0)
}

/**
 * Whether the WebView limits itself to the bound sites: only when the site
 * it shows is one of them. A build pointed at another site (a computer on
 * the same network, a staging site) is not limited, because a limited
 * WebView refuses every unbound site and would show nothing at all.
 */
export function limitsToAppBoundDomains(appUrl: string, bound: readonly string[]): boolean {
  try {
    return bound.includes(new URL(appUrl).hostname)
  } catch {
    return false
  }
}

/** File types the page may hand over to save or share. */
export const SAVE_TYPES: Record<string, { ext: string; uti: string }> = {
  'application/pdf': { ext: 'pdf', uti: 'com.adobe.pdf' },
  'text/csv': { ext: 'csv', uti: 'public.comma-separated-values-text' },
}

const SHARE_URL_MAX = 2000
const SHARE_TITLE_MAX = 200
const SHARE_TEXT_MAX = 1000

/** An optional line of text from the page: a string within its limit, or nothing. */
function optionalLine(value: unknown, max: number): string | null {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string' || value.length > max) return null
  return value.trim()
}

/** A link into the web app itself, the only kind the page may ask to share. */
function isAppLink(value: unknown, appUrl: string): value is string {
  if (typeof value !== 'string' || value.length > SHARE_URL_MAX) return false
  try {
    const link = new URL(value)
    const app = new URL(appUrl)
    return (link.protocol === 'https:' || link.protocol === 'http:') && link.origin === app.origin
  } catch {
    return false
  }
}

/** A message from the page, or null for anything the app does not handle. */
export function parseWebMessage(text: string, appUrl: string = WEB_APP_URL): WebMessage | null {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Record<string, unknown>
  if (m.type === 'push:register' || m.type === 'push:unregister') return { type: m.type }
  if (m.type === 'file:save') {
    if (typeof m.filename !== 'string' || typeof m.base64 !== 'string' || typeof m.mimeType !== 'string') return null
    if (!SAVE_TYPES[m.mimeType]) return null
    return { type: 'file:save', filename: m.filename, mimeType: m.mimeType, base64: m.base64 }
  }
  if (m.type === 'ready') return { type: 'ready' }
  if (m.type === 'chrome') {
    return m.top === 'dark' || m.top === 'light' ? { type: 'chrome', top: m.top } : null
  }
  if (m.type === 'share') {
    if (!isAppLink(m.url, appUrl)) return null
    const title = optionalLine(m.title, SHARE_TITLE_MAX)
    const line = optionalLine(m.text, SHARE_TEXT_MAX)
    if (title === null || line === null) return null
    return { type: 'share', url: m.url, title, text: line || title }
  }
  return null
}

/**
 * What the phone's share sheet is given for a link. An iPhone takes the
 * line and the link as two things, so Messages and Mail lay them out their
 * own way. Android takes one message, so the link goes on its last line.
 */
export function shareContent(
  message: Extract<WebMessage, { type: 'share' }>,
  platform: 'ios' | 'android',
): {
  content: { url: string; message?: string } | { message: string; title?: string }
  options: { subject?: string; dialogTitle?: string }
} {
  const { url, title, text } = message
  if (platform === 'ios') {
    return {
      content: text ? { url, message: text } : { url },
      options: title ? { subject: title } : {},
    }
  }
  const body = text ? `${text}\n${url}` : url
  return {
    content: title ? { message: body, title } : { message: body },
    options: title ? { dialogTitle: title } : {},
  }
}

/**
 * The status bar's clock and battery over the page: light on a dark top,
 * dark on a light one. The page says which its top is (a 'chrome' message,
 * src/lib/nativeChrome.ts), because its theme follows sunrise and sunset,
 * not the phone's Light or Dark setting. Before the page has spoken the
 * clock is light: the splash, Sign in and the app header are all dark.
 */
export function statusBarStyle(top: 'dark' | 'light' | null): 'light' | 'dark' {
  return top === 'light' ? 'dark' : 'light'
}

/** A file name the phone accepts: no folders, no reserved characters, the right extension. */
export function safeFileName(name: string, mimeType: string): string {
  const ext = SAVE_TYPES[mimeType]?.ext ?? 'bin'
  const last = String(name || '').split(/[\\/]/).pop() ?? ''
  let base = last.replace(/[:*?"<>|]|\p{Cc}/gu, '').trim()
  if (base.toLowerCase().endsWith(`.${ext}`)) base = base.slice(0, -(ext.length + 1))
  base = base.replace(/^\.+/, '').trim()
  if (!base) base = 'Fieldhorse'
  return `${base.slice(0, 120 - ext.length - 1)}.${ext}`
}

/** The path a tapped notification should open, or null. */
export function notificationPath(data: unknown): string | null {
  const link = (data as { link?: unknown } | null | undefined)?.link
  if (typeof link !== 'string' || link.length > 2000) return null
  if (!link.startsWith('/') || link.startsWith('//') || link.startsWith('/\\')) return null
  return link
}

/** What the app tells the page about itself before the page loads. */
export type NativeInfo = {
  platform: 'ios' | 'android'
  version: string
  /** See SHELL_FEATURES. */
  features?: string[]
  /** See pageTextScale. */
  textScale?: number
  /** See pageInsets. */
  insets?: Insets
}

export type Insets = { top: number; right: number; bottom: number; left: number }

const INSET_MAX = 200

function inset(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.max(0, Math.min(INSET_MAX, Math.round(value)))
}

/**
 * The system bar insets the page is told, at start and when they change
 * (a rotation, a switch between gesture and button navigation). On
 * Android the app draws edge to edge, behind the status bar and the
 * system buttons, and not every Android WebView reports safe areas to the
 * page: without them the header sits under the status bar and the dock
 * under the buttons. The page uses the larger of these and the WebView's
 * own, so it is right either way. An iPhone's WebView reports its safe
 * areas, so there the page is told nothing.
 */
export function pageInsets(platform: 'ios' | 'android', insets: Partial<Insets>): Insets | undefined {
  if (platform !== 'android') return undefined
  return { top: inset(insets.top), right: inset(insets.right), bottom: inset(insets.bottom), left: inset(insets.left) }
}

/**
 * The phone's text size setting, kept inside the range the web app's
 * layouts were checked at (100 to 135 percent). 135 percent is an
 * iPhone's largest standard size (xxxLarge); the accessibility sizes
 * above it get that size, because at 150 percent labels such as a job's
 * Message and Navigate run out of their tiles on a 375 or 360 px phone.
 * A phone set to smaller text keeps the designed size: the smallest
 * labels are 12 px already.
 */
export const TEXT_SCALE_MIN = 1
export const TEXT_SCALE_MAX = 1.35

function clampTextScale(fontScale: unknown): number {
  if (typeof fontScale !== 'number' || !Number.isFinite(fontScale)) return TEXT_SCALE_MIN
  return Math.round(Math.max(TEXT_SCALE_MIN, Math.min(TEXT_SCALE_MAX, fontScale)) * 100) / 100
}

/**
 * The Android WebView's text zoom, in percent, for the phone's font scale.
 * Every size in the web app is in px, so the WebView's zoom is what makes
 * its text follow the phone's setting; it was pinned at 100.
 */
export function textZoomFor(fontScale: unknown): number {
  return Math.round(clampTextScale(fontScale) * 100)
}

/**
 * The text scale the page is told, at start and when the setting changes.
 * An iPhone's WebView has no text zoom, so the page grows its own text
 * (src/lib/nativeShell.ts applyTextScale). On Android the WebView has
 * already zoomed it, so the page is told nothing and does not grow it twice.
 */
export function pageTextScale(platform: 'ios' | 'android', fontScale: unknown): number | undefined {
  return platform === 'ios' ? clampTextScale(fontScale) : undefined
}

/** The splash screen's colour (app.json), and the shell's own background. */
export const SPLASH_COLOR = '#141414'

/**
 * One loading sequence. The splash stays until the page says its first
 * real screen has painted (a 'ready' message), so nobody sees a white
 * page and then a second logo screen on the way in. Two nets keep it from
 * outstaying a slow start: a while after the page's load event (an older
 * web build, or a page that is not the app, never says ready), and the
 * guard counted from launch.
 */
export const SPLASH_AFTER_LOAD_MS = 3000
export const SPLASH_GUARD_MS = 8000

// Runs in the page, before it has drawn anything: the splash colour goes
// behind the page (in Day the page itself starts white), so if the splash
// does leave on one of its nets, what is under it is the same colour. The
// page takes the class off when it says ready; it comes off by itself
// after the guard, for a document that is not the app.
const BOOT_PAINT = `try{(function(){var d=document;function paint(){var r=d.documentElement;if(!r)return false;if(r.classList.contains('fh-native-boot'))return true;r.classList.add('fh-native-boot');var s=d.createElement('style');s.id='fh-native-boot';s.textContent='html.fh-native-boot,html.fh-native-boot body{background:${SPLASH_COLOR} !important}';r.appendChild(s);return true}if(!paint())new MutationObserver(function(_,o){if(paint())o.disconnect()}).observe(d,{childList:true});setTimeout(function(){if(d.documentElement)d.documentElement.classList.remove('fh-native-boot')},${SPLASH_GUARD_MS + 2000})})()}catch(e){}`

/**
 * Takes the splash colour off the page. The app runs it whenever the
 * splash leaves: a page that said ready has done this already, and an
 * older web build, which never does, is not left dark behind its own
 * dark text.
 */
export const CLEAR_BOOT_PAINT = `try{document.documentElement.classList.remove('fh-native-boot')}catch(e){}; true;`

/** Runs before the page loads: tells it that it is inside the app. */
export function bootstrapScript(info: NativeInfo): string {
  return `window.FieldhorseNative = ${JSON.stringify(info)}; ${BOOT_PAINT}; true;`
}

/** Delivers a message to the page as a 'fieldhorse-native' window event. */
export function deliverScript(detail: unknown): string {
  return `window.dispatchEvent(new CustomEvent('fieldhorse-native', { detail: ${JSON.stringify(detail)} })); true;`
}
