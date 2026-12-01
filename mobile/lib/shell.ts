// mobile/lib/shell.ts
//
// The phone app is the web app in a WebView, plus what a browser tab cannot
// do well: Apple and Google push, the share sheet for PDFs and exports, the
// in-app browser for other sites, and the phone, mail and maps apps for
// their links. The page and the app talk through window.FieldhorseNative,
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

/** File types the page may hand over to save or share. */
export const SAVE_TYPES: Record<string, { ext: string; uti: string }> = {
  'application/pdf': { ext: 'pdf', uti: 'com.adobe.pdf' },
  'text/csv': { ext: 'csv', uti: 'public.comma-separated-values-text' },
}

/** A message from the page, or null for anything the app does not handle. */
export function parseWebMessage(text: string): WebMessage | null {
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
  return null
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
export type NativeInfo = { platform: 'ios' | 'android'; version: string }

/** Runs before the page loads: tells it that it is inside the app. */
export function bootstrapScript(info: NativeInfo): string {
  return `window.FieldhorseNative = ${JSON.stringify(info)}; true;`
}

/** Delivers a message to the page as a 'fieldhorse-native' window event. */
export function deliverScript(detail: unknown): string {
  return `window.dispatchEvent(new CustomEvent('fieldhorse-native', { detail: ${JSON.stringify(detail)} })); true;`
}
