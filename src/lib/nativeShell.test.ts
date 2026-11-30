import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The web app runs inside the iPhone and Android app (mobile/, a WebView
// shell). The shell announces itself on window.FieldhorseNative and talks
// through window.ReactNativeWebView.postMessage; it answers with a
// 'fieldhorse-native' window event. In a plain browser all of this is off.

type Listener = (event: { detail: unknown }) => void
let listeners: Listener[]
let posted: unknown[]

function fakeWindow(native?: Record<string, unknown>) {
  listeners = []
  posted = []
  const win: Record<string, unknown> = {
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
