import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Inside the phone app the Notifications switch in Settings uses the
// phone's own notifications: the app hands back a push token, the page
// registers it for the signed in person, and turning it off or signing
// out releases it so the phone stops getting that person's alerts.

const calls: { fn: string; args: unknown }[] = []
let rpcError: { code?: string; message: string } | null = null
let registered: string[] = []

vi.mock('./supabase.ts', () => ({
  supabase: {
    rpc: async (fn: string, args: Record<string, string>) => {
      calls.push({ fn, args })
      if (rpcError) return { data: null, error: rpcError }
      if (fn === 'fh_claim_native_push_token') registered.push(args.p_token)
      if (fn === 'fh_release_native_push_token') registered = registered.filter((t) => t !== args.p_token)
      return { data: null, error: null }
    },
    from: () => ({
      select: () => ({
        eq: (_col: string, token: string) => ({
          maybeSingle: async () => ({ data: registered.includes(token) ? { token } : null, error: null }),
        }),
      }),
    }),
  },
}))

type Listener = (event: { detail: unknown }) => void
let listeners: Listener[]
let posted: any[]
let store: Map<string, string>
let nativeAnswer: unknown

beforeEach(() => {
  calls.length = 0
  rpcError = null
  registered = []
  listeners = []
  posted = []
  store = new Map()
  nativeAnswer = { type: 'push:status', status: 'granted', token: 'ExponentPushToken[phone1]', platform: 'ios' }
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
  })
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone) FieldhorseApp/1.0.0' })
  vi.stubGlobal('window', {
    FieldhorseNative: { platform: 'ios', version: '1.0.0' },
    ReactNativeWebView: {
      postMessage: (text: string) => {
        const message = JSON.parse(text)
        posted.push(message)
        if (message.type === 'push:register') queueMicrotask(() => listeners.forEach((l) => l({ detail: nativeAnswer })))
      },
    },
    addEventListener: (type: string, fn: Listener) => { if (type === 'fieldhorse-native') listeners.push(fn) },
    removeEventListener: (_type: string, fn: Listener) => { listeners = listeners.filter((l) => l !== fn) },
    matchMedia: () => ({ matches: false }),
  })
})
afterEach(() => { vi.unstubAllGlobals() })

async function load() {
  vi.resetModules()
  return import('./push.ts')
}

describe('push inside the phone app', () => {
  it('is available, without the Add to Home Screen step a browser tab needs', async () => {
    const push = await load()
    expect(push.pushSupport()).toBe('ready')
  })

  it("registers the phone's token for the signed in person", async () => {
    const push = await load()
    expect(await push.enablePush('user-1')).toBe('enabled')
    expect(calls).toEqual([{ fn: 'fh_claim_native_push_token', args: { p_token: 'ExponentPushToken[phone1]', p_platform: 'ios' } }])
    expect(await push.pushEnabled()).toBe(true)
  })

  it('reports a refusal from the phone', async () => {
    nativeAnswer = { type: 'push:status', status: 'denied' }
    const push = await load()
    expect(await push.enablePush('user-1')).toBe('denied')
    expect(calls).toEqual([])
    expect(await push.pushEnabled()).toBe(false)
  })

  it('fails when the token cannot be registered', async () => {
    rpcError = { code: '42501', message: 'permission denied' }
    const push = await load()
    expect(await push.enablePush('user-1')).toBe('failed')
    expect(await push.pushEnabled()).toBe(false)
  })

  it('turning it off releases the token and tells the phone', async () => {
    const push = await load()
    await push.enablePush('user-1')
    await push.disablePush()
    expect(calls.at(-1)).toEqual({ fn: 'fh_release_native_push_token', args: { p_token: 'ExponentPushToken[phone1]' } })
    expect(posted.at(-1)).toEqual({ type: 'push:unregister' })
    expect(await push.pushEnabled()).toBe(false)
  })

  it('a sign in that ran out still releases the token, so the next person on this phone gets no alerts meant for the last one', async () => {
    const push = await load()
    await push.enablePush('user-1')
    await push.unsubscribePushLocally()
    expect(calls.at(-1)).toEqual({ fn: 'fh_release_native_push_token', args: { p_token: 'ExponentPushToken[phone1]' } })
    expect(registered).toEqual([])
  })
})
