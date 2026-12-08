// The web app inside the iPhone and Android app.
//
// The app (mobile/, a WebView shell) shows this same web app and adds what
// a browser tab cannot do well: Apple and Google push notifications, the
// share sheet for PDFs, exports and customer links, a status bar that
// suits the page, and the system's own camera and photo prompts.
//
// Before the page loads the app sets window.FieldhorseNative:
//   platform, version   always
//   features            what it can do beyond the first release
//   textScale           the phone's text size, on an iPhone
//   insets              the status bar and system buttons, on Android
// Messages go to it through window.ReactNativeWebView.postMessage (ToNative
// below), and it answers with a 'fieldhorse-native' window event whose
// detail is the message (FromNative below).
//
// The web app ships on its own schedule, so a page can meet an app older
// than it is. Anything the first release could not do is asked for only
// when the app lists it (nativeCan), and the page keeps its browser
// behaviour otherwise. Messages an older app does not know it ignores.
//
// In a plain browser every helper here does nothing and says so.

export type NativeInfo = { platform: 'ios' | 'android'; version: string }

export type ToNative =
  | { type: 'push:register' }
  | { type: 'push:unregister' }
  | { type: 'file:save'; filename: string; mimeType: string; base64: string }
  | { type: 'share'; url: string; title?: string; text?: string }
  | { type: 'chrome'; top: 'dark' | 'light' }
  | { type: 'ready' }

export type FromNative =
  | { type: 'push:status'; status: 'granted'; token: string; platform: 'ios' | 'android' }
  | { type: 'push:status'; status: 'denied' | 'unavailable' }
  | { type: 'navigate'; path: string }
  | { type: 'text:scale'; scale: number }
  | { type: 'insets'; top: number; right: number; bottom: number; left: number }

export type NativePushResult =
  | { status: 'granted'; token: string; platform: 'ios' | 'android' }
  | { status: 'denied' | 'unavailable' }

const EVENT = 'fieldhorse-native'

type BridgeWindow = Window & {
  FieldhorseNative?: unknown
  ReactNativeWebView?: { postMessage: (text: string) => void }
}

function win(): BridgeWindow | null {
  return typeof window === 'undefined' ? null : (window as BridgeWindow)
}

/** The app's announcement, or null in a plain browser. */
export function nativeShell(): NativeInfo | null {
  const raw = win()?.FieldhorseNative as Partial<NativeInfo> | undefined
  if (!raw || typeof raw !== 'object') return null
  if (raw.platform !== 'ios' && raw.platform !== 'android') return null
  if (typeof raw.version !== 'string') return null
  return { platform: raw.platform, version: raw.version }
}

export function isNativeShell(): boolean {
  return nativeShell() !== null
}

/** Whether this build of the app says it can do something the first release could not. */
export function nativeCan(feature: string): boolean {
  if (!nativeShell()) return false
  const features = (win()?.FieldhorseNative as { features?: unknown } | undefined)?.features
  return Array.isArray(features) && features.includes(feature)
}

/** Sends a message to the app. False in a plain browser. */
export function postToNative(message: ToNative): boolean {
  const bridge = win()?.ReactNativeWebView
  if (!nativeShell() || !bridge || typeof bridge.postMessage !== 'function') return false
  try {
    bridge.postMessage(JSON.stringify(message))
    return true
  } catch {
    return false
  }
}

function isFromNative(value: unknown): value is FromNative {
  return !!value && typeof value === 'object' && typeof (value as { type?: unknown }).type === 'string'
}

/** Listens for messages from the app. Returns the function that stops it. */
export function onNativeMessage(handler: (message: FromNative) => void): () => void {
  const w = win()
  if (!w) return () => {}
  const listener = (event: Event) => {
    const detail = (event as CustomEvent).detail
    if (isFromNative(detail)) handler(detail)
  }
  w.addEventListener(EVENT, listener)
  return () => w.removeEventListener(EVENT, listener)
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return globalThis.btoa(binary)
}

/**
 * Hands a file to the app, which saves it and opens the share sheet
 * (Save to Files, Mail, Messages, AirDrop). A WebView cannot download a
 * blob the way a browser tab does. False in a plain browser, where the
 * caller downloads it as usual.
 */
export async function saveFileNatively(filename: string, mimeType: string, blob: Blob): Promise<boolean> {
  if (!isNativeShell()) return false
  try {
    return postToNative({ type: 'file:save', filename, mimeType, base64: await toBase64(blob) })
  } catch {
    return false
  }
}

// The phone's text size. The app passes the setting on an iPhone
// (FieldhorseNative.textScale at start, a 'text:scale' message when it
// changes) and the page grows its own text. On Android the WebView zooms
// the text itself and the app passes nothing. The range is the one the
// layouts were checked at, the same as the app's (mobile/lib/shell.ts):
// up to 135 percent, an iPhone's largest standard size.
const TEXT_SCALE_MIN = 1
const TEXT_SCALE_MAX = 1.35

function clampTextScale(scale: unknown): number {
  if (typeof scale !== 'number' || !Number.isFinite(scale)) return TEXT_SCALE_MIN
  return Math.max(TEXT_SCALE_MIN, Math.min(TEXT_SCALE_MAX, scale))
}

/** The text scale the app asked for, 1 to 1.35. 1 when it asked for nothing, and in a plain browser. */
export function nativeTextScale(): number {
  if (!nativeShell()) return TEXT_SCALE_MIN
  return clampTextScale((win()?.FieldhorseNative as { textScale?: unknown } | undefined)?.textScale)
}

type StyleRoot = { style: { setProperty: (name: string, value: string) => void; removeProperty: (name: string) => unknown } }

/**
 * Grows the page's text alone, as the phone's setting does in a browser:
 * text-size-adjust on the root, so lengths stay put and every piece of
 * text grows, whatever unit its size is written in. (Every size in the
 * app is in px, so a larger root font size would move nothing.)
 */
export function applyTextScale(scale: unknown, root: StyleRoot | null = typeof document === 'undefined' ? null : document.documentElement): void {
  if (!root) return
  const clamped = clampTextScale(scale)
  for (const property of ['-webkit-text-size-adjust', 'text-size-adjust']) {
    if (clamped === TEXT_SCALE_MIN) root.style.removeProperty(property)
    else root.style.setProperty(property, `${Math.round(clamped * 100)}%`)
  }
}

// The system bars on Android. The app draws behind the status bar and the
// system buttons and passes their real sizes on (FieldhorseNative.insets
// at start, an 'insets' message when they change), because not every
// Android WebView reports safe areas to the page. They are kept as CSS
// variables; --fh-safe-top and --fh-safe-bottom in tokens.css are the
// larger of these and the WebView's own, so the header and the dock are
// right whichever the WebView does. An iPhone's app passes none.
export type NativeInsets = { top: number; right: number; bottom: number; left: number }

const INSET_SIDES = ['top', 'right', 'bottom', 'left'] as const
const INSET_MAX = 200

/** Insets from the app, or null when what it sent is not four numbers. */
export function insetsFrom(value: unknown): NativeInsets | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const insets = { top: 0, right: 0, bottom: 0, left: 0 }
  for (const side of INSET_SIDES) {
    const size = raw[side]
    if (typeof size !== 'number' || !Number.isFinite(size)) return null
    insets[side] = Math.max(0, Math.min(INSET_MAX, Math.round(size)))
  }
  return insets
}

/** The system bar insets the app passed before the page loaded, or null. */
export function nativeInsets(): NativeInsets | null {
  if (!nativeShell()) return null
  return insetsFrom((win()?.FieldhorseNative as { insets?: unknown } | undefined)?.insets)
}

/** Keeps the app's insets where the styles can read them: --fh-native-inset-top and the other three sides. */
export function applyNativeInsets(insets: NativeInsets | null, root: StyleRoot | null = typeof document === 'undefined' ? null : document.documentElement): void {
  if (!root) return
  for (const side of INSET_SIDES) {
    if (insets) root.style.setProperty(`--fh-native-inset-${side}`, `${insets[side]}px`)
    else root.style.removeProperty(`--fh-native-inset-${side}`)
  }
}

/**
 * The line after an email could not go out and the PDF was handed over
 * instead: a download in a browser, the share sheet in the app, where
 * nothing is downloaded (native-feel-13).
 */
export function pdfHandedOverLine(): string {
  return isNativeShell() ? 'Opened the PDF to share, so you can send it yourself.' : 'Downloaded the PDF so you can email it manually.'
}

/** A link into this site, the only kind the app agrees to share. */
function isOwnLink(url: string): boolean {
  try {
    return new URL(url).origin === win()?.location?.origin
  } catch {
    return false
  }
}

/**
 * Opens the phone's share sheet (Messages, Mail, Copy, AirDrop) for a
 * customer link, with the line that goes with it. False in a plain
 * browser, in an app too old to share, and for a link to another site;
 * the caller then copies the link as before.
 */
export function shareNatively(link: { url: string; title?: string; text?: string }): boolean {
  if (!nativeCan('share') || !isOwnLink(link.url)) return false
  const message: ToNative = { type: 'share', url: link.url }
  if (link.title) message.title = link.title
  if (link.text) message.text = link.text
  return postToNative(message)
}

/**
 * Asks the app to turn on notifications and hand back this device's push
 * token. Resolves 'unavailable' in a plain browser or when the app does
 * not answer in time.
 */
export function requestNativePushToken(timeoutMs = 20_000): Promise<NativePushResult> {
  return new Promise((resolve) => {
    let done = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (result: NativePushResult) => {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      stop()
      resolve(result)
    }
    const stop = onNativeMessage((message) => {
      if (message.type !== 'push:status') return
      if (message.status === 'granted') finish({ status: 'granted', token: message.token, platform: message.platform })
      else finish({ status: message.status })
    })
    if (!postToNative({ type: 'push:register' })) {
      finish({ status: 'unavailable' })
      return
    }
    timer = setTimeout(() => finish({ status: 'unavailable' }), timeoutMs)
  })
}

/**
 * A path the app asked to open (the link on a tapped notification), or
 * null when it is not a path inside this site.
 */
export function appPathFromNative(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2000) return null
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null
  return value
}
