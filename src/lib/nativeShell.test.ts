import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The web app runs inside the iPhone and Android app (mobile/, a WebView
// shell). The shell announces itself on window.FieldhorseNative and talks
// through window.ReactNativeWebView.postMessage; it answers with a
// 'fieldhorse-native' window event. In a plain browser all of this is off.

type Listener = (event: { detail: unknown }) => void
let listeners: Listener[]
let posted: unknown[]

const ORIGIN = 'https://app.fieldhorse.test'

function fakeWindow(native?: Record<string, unknown>) {
  listeners = []
  posted = []
  const win: Record<string, unknown> = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: Listener) => { if (type === 'fieldhorse-native') listeners.push(fn) },
    removeEventListener: (type: string, fn: Listener) => { listeners = listeners.filter((l) => l !== fn) },
  }
  if (native) {
    win.FieldhorseNative = native
    win.ReactNativeWebView = { postMessage: (text: string) => posted.push(JSON.parse(text)) }
  }
  vi.stubGlobal('window', win)
}

function answer(detail: unknown) {
  for (const fn of [...listeners]) fn({ detail })
}

async function load() {
  vi.resetModules()
  return import('./nativeShell.ts')
}

beforeEach(() => fakeWindow())
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('nativeShell', () => {
  it('is off in a plain browser, and nothing is posted', async () => {
    const shell = await load()
    expect(shell.nativeShell()).toBeNull()
    expect(shell.isNativeShell()).toBe(false)
    expect(shell.postToNative({ type: 'push:unregister' })).toBe(false)
  })

  it('reads the platform and version the app announced', async () => {
    fakeWindow({ platform: 'ios', version: '1.0.0' })
    const shell = await load()
    expect(shell.nativeShell()).toEqual({ platform: 'ios', version: '1.0.0' })
    expect(shell.isNativeShell()).toBe(true)
  })

  it('ignores a malformed announcement', async () => {
    fakeWindow({ platform: 'windows', version: 3 })
    const shell = await load()
    expect(shell.nativeShell()).toBeNull()
  })

  it('posts messages to the app as JSON', async () => {
    fakeWindow({ platform: 'android', version: '1.0.0' })
    const shell = await load()
    expect(shell.postToNative({ type: 'push:unregister' })).toBe(true)
    expect(posted).toEqual([{ type: 'push:unregister' }])
  })

  it('hands a file to the app as base64 to save or share', async () => {
    fakeWindow({ platform: 'ios', version: '1.0.0' })
    const shell = await load()
    const ok = await shell.saveFileNatively('Invoice 12.pdf', 'application/pdf', new Blob(['%PDF-1.4 hi']))
    expect(ok).toBe(true)
    expect(posted).toEqual([{
      type: 'file:save',
      filename: 'Invoice 12.pdf',
      mimeType: 'application/pdf',
      base64: Buffer.from('%PDF-1.4 hi').toString('base64'),
    }])
  })

  it('does not try to save through the app in a plain browser', async () => {
    const shell = await load()
    expect(await shell.saveFileNatively('a.csv', 'text/csv', new Blob(['a']))).toBe(false)
  })

  it('asks the app for a push token and resolves with its answer', async () => {
    fakeWindow({ platform: 'ios', version: '1.0.0' })
    const shell = await load()
    const pending = shell.requestNativePushToken(5_000)
    expect(posted).toEqual([{ type: 'push:register' }])
    answer({ type: 'push:status', status: 'granted', token: 'ExponentPushToken[abc]', platform: 'ios' })
    await expect(pending).resolves.toEqual({ status: 'granted', token: 'ExponentPushToken[abc]', platform: 'ios' })
  })

  it('reports a refusal from the app', async () => {
    fakeWindow({ platform: 'android', version: '1.0.0' })
    const shell = await load()
    const pending = shell.requestNativePushToken(5_000)
    answer({ type: 'push:status', status: 'denied' })
    await expect(pending).resolves.toEqual({ status: 'denied' })
  })

  it('gives up when the app never answers', async () => {
    vi.useFakeTimers()
    fakeWindow({ platform: 'ios', version: '1.0.0' })
    const shell = await load()
    const pending = shell.requestNativePushToken(5_000)
    vi.advanceTimersByTime(5_001)
    await expect(pending).resolves.toEqual({ status: 'unavailable' })
    expect(listeners).toHaveLength(0)
  })

  it('passes other messages from the app to a listener, and stops on unsubscribe', async () => {
    fakeWindow({ platform: 'ios', version: '1.0.0' })
    const shell = await load()
    const seen: unknown[] = []
    const stop = shell.onNativeMessage((m) => seen.push(m))
    answer({ type: 'navigate', path: '/jobs/abc' })
    answer('not a message')
    stop()
    answer({ type: 'navigate', path: '/later' })
    expect(seen).toEqual([{ type: 'navigate', path: '/jobs/abc' }])
  })
})

// Share link on a quote, an invoice, a job's money and a partner invite:
// the app opens the phone's share sheet. The app says whether it can
// (mobile/lib/shell.ts SHELL_FEATURES), because the first release could not.
describe('sharing a link through the app', () => {
  const link = { url: `${ORIGIN}/p/6Mig4kQ2`, title: 'Proposal for Jeff Roy' }

  it('asks an app that can share for its share sheet', async () => {
    fakeWindow({ platform: 'ios', version: '1.1.0', features: ['share'] })
    const shell = await load()
    expect(shell.nativeCan('share')).toBe(true)
    expect(shell.shareNatively(link)).toBe(true)
    expect(posted).toEqual([{ type: 'share', url: link.url, title: 'Proposal for Jeff Roy' }])
  })

  it('sends the line that goes with the link when there is one', async () => {
    fakeWindow({ platform: 'android', version: '1.1.0', features: ['share'] })
    const shell = await load()
    expect(shell.shareNatively({ url: link.url, title: 'Partner invite', text: 'Manage Roy driveway with me:' })).toBe(true)
    expect(posted).toEqual([{ type: 'share', url: link.url, title: 'Partner invite', text: 'Manage Roy driveway with me:' }])
  })

  it('leaves an older app that cannot share alone, so the page copies instead', async () => {
    fakeWindow({ platform: 'ios', version: '1.0.0' })
    const shell = await load()
    expect(shell.nativeCan('share')).toBe(false)
    expect(shell.shareNatively(link)).toBe(false)
    expect(posted).toEqual([])
  })

  it('never asks the app to share a link to another site, which it would refuse', async () => {
    fakeWindow({ platform: 'ios', version: '1.1.0', features: ['share'] })
    const shell = await load()
    expect(shell.shareNatively({ url: 'https://evil.example/p/x' })).toBe(false)
    expect(shell.shareNatively({ url: 'not a link' })).toBe(false)
    expect(posted).toEqual([])
  })

  it('does nothing in a plain browser', async () => {
    const shell = await load()
    expect(shell.nativeCan('share')).toBe(false)
    expect(shell.shareNatively(link)).toBe(false)
  })

  it('ignores a malformed list of what the app can do', async () => {
    fakeWindow({ platform: 'ios', version: '1.1.0', features: 'share' })
    const shell = await load()
    expect(shell.nativeCan('share')).toBe(false)
  })
})

// The app follows the phone's text size. On an iPhone the app passes the
// setting on and the page grows its own text; every size in the app is in
// px, so the root font size alone would move nothing.
describe('text size from the phone', () => {
  function fakeRoot() {
    const props = new Map<string, string>()
    return {
      props,
      style: {
        setProperty: (name: string, value: string) => { props.set(name, value) },
        removeProperty: (name: string) => { props.delete(name) },
      },
    }
  }

  it('reads the scale the app passed, inside 100 to 135 percent', async () => {
    fakeWindow({ platform: 'ios', version: '1.1.0', textScale: 1.3 })
    expect((await load()).nativeTextScale()).toBe(1.3)
    // An app built before the cap came down still passes up to 1.5.
    fakeWindow({ platform: 'ios', version: '1.1.0', textScale: 1.5 })
    expect((await load()).nativeTextScale()).toBe(1.35)
    fakeWindow({ platform: 'ios', version: '1.1.0', textScale: 3.1 })
    expect((await load()).nativeTextScale()).toBe(1.35)
    fakeWindow({ platform: 'ios', version: '1.1.0', textScale: 0.8 })
    expect((await load()).nativeTextScale()).toBe(1)
  })

  it('is the usual size when the app says nothing, or nothing usable, and in a browser', async () => {
    fakeWindow({ platform: 'android', version: '1.1.0' })
    expect((await load()).nativeTextScale()).toBe(1)
    fakeWindow({ platform: 'ios', version: '1.1.0', textScale: 'big' })
    expect((await load()).nativeTextScale()).toBe(1)
    fakeWindow()
    expect((await load()).nativeTextScale()).toBe(1)
  })

  it('grows the text alone, the way the phone setting does in a browser', async () => {
    const shell = await load()
    const root = fakeRoot()
    shell.applyTextScale(1.3, root)
    expect(root.props.get('-webkit-text-size-adjust')).toBe('130%')
    expect(root.props.get('text-size-adjust')).toBe('130%')
  })

  it('goes back to the usual size when the setting does', async () => {
    const shell = await load()
    const root = fakeRoot()
    shell.applyTextScale(1.5, root)
    shell.applyTextScale(1, root)
    expect([...root.props.keys()]).toEqual([])
  })

  it('keeps a change of setting inside the same limits', async () => {
    const shell = await load()
    const root = fakeRoot()
    shell.applyTextScale(4, root)
    expect(root.props.get('text-size-adjust')).toBe('135%')
    shell.applyTextScale('huge', root)
    expect([...root.props.keys()]).toEqual([])
  })
})

// On Android the app draws behind the status bar and the system buttons
// and passes their real sizes on, because not every Android WebView
// reports safe areas. The page keeps them as CSS variables, and the header
// and dock use the larger of these and the WebView's own.
describe('system bar insets from the app', () => {
  function fakeRoot() {
    const props = new Map<string, string>()
    return {
      props,
      style: {
        setProperty: (name: string, value: string) => { props.set(name, value) },
        removeProperty: (name: string) => { props.delete(name) },
      },
    }
  }

  it('reads the insets the app passed', async () => {
    fakeWindow({ platform: 'android', version: '1.1.0', insets: { top: 28, right: 0, bottom: 48, left: 0 } })
    expect((await load()).nativeInsets()).toEqual({ top: 28, right: 0, bottom: 48, left: 0 })
  })

  it('has none in a browser, from an older app, or from a malformed message', async () => {
    fakeWindow()
    expect((await load()).nativeInsets()).toBeNull()
    fakeWindow({ platform: 'android', version: '1.0.0' })
    expect((await load()).nativeInsets()).toBeNull()
    fakeWindow({ platform: 'android', version: '1.1.0', insets: { top: '28px', bottom: 48 } })
    expect((await load()).nativeInsets()).toBeNull()
    fakeWindow({ platform: 'android', version: '1.1.0', insets: { top: -1, right: 0, bottom: 9000, left: 0 } })
    expect((await load()).nativeInsets()).toEqual({ top: 0, right: 0, bottom: 200, left: 0 })
  })

  it('keeps them where the styles can read them', async () => {
    const shell = await load()
    const root = fakeRoot()
    shell.applyNativeInsets({ top: 28, right: 0, bottom: 48, left: 0 }, root)
    expect(Object.fromEntries(root.props)).toEqual({
      '--fh-native-inset-top': '28px',
      '--fh-native-inset-right': '0px',
      '--fh-native-inset-bottom': '48px',
      '--fh-native-inset-left': '0px',
    })
  })

  it('takes them away again when the app passes none', async () => {
    const shell = await load()
    const root = fakeRoot()
    shell.applyNativeInsets({ top: 28, right: 0, bottom: 48, left: 0 }, root)
    shell.applyNativeInsets(null, root)
    expect([...root.props.keys()]).toEqual([])
  })

  it('reads a change the app sends later the same way', async () => {
    const shell = await load()
    expect(shell.insetsFrom({ type: 'insets', top: 0, right: 48, bottom: 0, left: 28 })).toEqual({ top: 0, right: 48, bottom: 0, left: 28 })
    expect(shell.insetsFrom({ type: 'insets', top: 'x' })).toBeNull()
  })
})

describe('appPathFromNative', () => {
  it('accepts a path inside the app, and nothing that leaves it', async () => {
    const shell = await load()
    expect(shell.appPathFromNative('/quotes/q1?tab=money')).toBe('/quotes/q1?tab=money')
    expect(shell.appPathFromNative('https://evil.example/x')).toBeNull()
    expect(shell.appPathFromNative('//evil.example/x')).toBeNull()
    expect(shell.appPathFromNative('/\\evil.example')).toBeNull()
    expect(shell.appPathFromNative('javascript:alert(1)')).toBeNull()
    expect(shell.appPathFromNative(42)).toBeNull()
  })
})

// native-feel-13: when an email cannot go out, the PDF is handed over
// instead. In a browser that is a download; in the app, the share sheet.
describe('the line after a PDF is handed over instead of an email', () => {
  it('says downloaded in a browser', async () => {
    const { pdfHandedOverLine } = await load()
    expect(pdfHandedOverLine()).toBe('Downloaded the PDF so you can email it manually.')
  })

  it('never talks about a download inside the app', async () => {
    fakeWindow({ platform: 'android', version: '1.1.0' })
    const { pdfHandedOverLine } = await load()
    expect(pdfHandedOverLine()).not.toMatch(/download/i)
    expect(pdfHandedOverLine()).toBe('Opened the PDF to share, so you can send it yourself.')
  })
})
