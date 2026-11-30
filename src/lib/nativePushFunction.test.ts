import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeClient, newState, type FakeState } from './teamAccountFakeSupabase'

// The iPhone and Android app gets its alerts through Expo's push service
// (Apple and Google underneath), not web push. sendPushToUser reaches both:
// the same membership check, the same payload, and a dead phone token is
// pruned the way a dead browser subscription is.

const webpush = vi.hoisted(() => ({ setVapidDetails: vi.fn(), sendNotification: vi.fn(async () => ({})) }))
vi.mock('web-push', () => ({ default: webpush }))

let state: FakeState
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fakeClient(state) }))

import { sendPushToUser } from '../../netlify/functions/lib/push.js'

const ORG = '0c0c0c0c-0000-4000-8000-000000000001'
const CREW = 'user-crew'
const GONE = 'user-removed'
const payload = { title: 'Quote approved', body: 'Pat Lee, $10,000.00', link: '/quotes/q1' }

let sent: { url: string; body: any[] }[]
let reply: (messages: any[]) => unknown

beforeEach(() => {
  webpush.sendNotification.mockClear()
  sent = []
  reply = (messages) => ({ data: messages.map(() => ({ status: 'ok', id: 'ticket' })) })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    sent.push({ url, body })
    return new Response(JSON.stringify(reply(body)), { status: 200, headers: { 'content-type': 'application/json' } })
  }))
  state = newState({
    fh_app_config: [{ key: 'vapid_public_key', value: 'test-public' }, { key: 'vapid_private_key', value: 'test-private' }],
    org_members: [
      { id: 'm-crew', org_id: ORG, user_id: CREW, role: 'crew', revoked_at: null },
      { id: 'm-gone', org_id: ORG, user_id: GONE, role: 'manager', revoked_at: '2026-06-01T00:00:00Z' },
    ],
    fh_push_subscriptions: [],
    fh_native_push_tokens: [
      { token: 'ExponentPushToken[crew-iphone]', user_id: CREW, platform: 'ios' },
      { token: 'ExponentPushToken[crew-android]', user_id: CREW, platform: 'android' },
      { token: 'ExponentPushToken[gone-phone]', user_id: GONE, platform: 'ios' },
      { token: 'ExponentPushToken[released]', user_id: null, platform: 'ios' },
    ],
  })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('sendPushToUser reaches the phone app', () => {
  it("sends the alert to each of an active member's phones through Expo's push service", async () => {
    await sendPushToUser(fakeClient(state), CREW, payload, { orgId: ORG })
    expect(sent).toHaveLength(1)
    expect(sent[0].url).toBe('https://exp.host/--/api/v2/push/send')
    expect(sent[0].body).toEqual([
      { to: 'ExponentPushToken[crew-iphone]', title: 'Quote approved', body: 'Pat Lee, $10,000.00', data: { link: '/quotes/q1' }, sound: 'default' },
      { to: 'ExponentPushToken[crew-android]', title: 'Quote approved', body: 'Pat Lee, $10,000.00', data: { link: '/quotes/q1' }, sound: 'default' },
    ])
  })

  it('sends nothing to the phone of someone removed from the company', async () => {
    await sendPushToUser(fakeClient(state), GONE, payload, { orgId: ORG })
    expect(sent).toEqual([])
  })

  it('reaches the phone even when web push has no signing keys', async () => {
    state.tables.fh_app_config = []
    await sendPushToUser(fakeClient(state), CREW, payload, { orgId: ORG })
    expect(sent).toHaveLength(1)
    expect(webpush.sendNotification).not.toHaveBeenCalled()
  })

  it('forgets a phone token Apple or Google no longer knows', async () => {
    reply = (messages) => ({ data: messages.map((m) => m.to.includes('android')
      ? { status: 'error', message: 'not registered', details: { error: 'DeviceNotRegistered' } }
      : { status: 'ok', id: 'ticket' }) })
    await sendPushToUser(fakeClient(state), CREW, payload, { orgId: ORG })
    expect(state.tables.fh_native_push_tokens.map((t) => t.token)).toEqual([
      'ExponentPushToken[crew-iphone]', 'ExponentPushToken[gone-phone]', 'ExponentPushToken[released]',
    ])
  })

  it('keeps a token after any other failure', async () => {
    reply = (messages) => ({ data: messages.map(() => ({ status: 'error', details: { error: 'MessageRateExceeded' } })) })
    await sendPushToUser(fakeClient(state), CREW, payload, { orgId: ORG })
    expect(state.tables.fh_native_push_tokens).toHaveLength(4)
  })

  it('never throws when the push service cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed') }))
    await expect(sendPushToUser(fakeClient(state), CREW, payload, { orgId: ORG })).resolves.toBeUndefined()
  })
})
