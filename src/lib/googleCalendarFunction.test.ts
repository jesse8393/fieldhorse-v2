import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeClient, newState, type FakeState } from './teamAccountFakeSupabase'

// Task 7: connect Google Calendar. Owners and admins start the Google
// sign in, the callback stores the refresh token server side only, and a
// disconnect clears it. The Google endpoints are stubbed; a test fails if a
// function reaches any other host.

let state: FakeState
// A test can wrap the fake client, to make something happen between two calls.
let wrapClient: ((client: ReturnType<typeof fakeClient>) => any) | null = null
vi.mock('@supabase/supabase-js', () => ({ createClient: () => (wrapClient ? wrapClient(fakeClient(state)) : fakeClient(state)) }))

import connectFn from '../../netlify/functions/google-calendar-connect.js'
import callbackFn from '../../netlify/functions/google-calendar-callback.js'
import disconnectFn from '../../netlify/functions/google-calendar-disconnect.js'

const ORG = '6aabcb55-c23a-4c11-b7a0-9a7e4493b9a9'
const OTHER_ORG = '0b0b0b0b-0000-4000-8000-000000000002'
const OWNER = 'user-owner'
const ADMIN = 'user-admin'
const MANAGER = 'user-manager'
const CREW = 'user-crew'
const OUTSIDER = 'user-outsider'

const CLIENT_ID = 'client-123.apps.googleusercontent.com'
const CLIENT_SECRET = 'client-secret-SHOULD-NEVER-LEAK'
const REDIRECT_URI = 'https://fieldhorse.app/.netlify/functions/google-calendar-callback'
const EVENTS_SCOPE = 'https://www.googleapis.com/auth/calendar.events'
const FREEBUSY_SCOPE = 'https://www.googleapis.com/auth/calendar.freebusy'
const ACCESS = 'ya29.ACCESS-TOKEN-SHOULD-NEVER-LEAK'
const REFRESH = '1//REFRESH-TOKEN-SHOULD-NEVER-LEAK'
const SECRETS = [ACCESS, REFRESH, CLIENT_SECRET]

type GoogleCall = { url: URL; method: string; body: string; headers: Record<string, string> }
let google: GoogleCall[]
let tokenAnswer: () => Response
let eventsAnswer: (signal?: AbortSignal) => Response
let revokeAnswer: () => Response
let logged: unknown[][]

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const goodTokens = (extra: Record<string, unknown> = {}) => jsonResponse({
  access_token: ACCESS, refresh_token: REFRESH, expires_in: 3599, token_type: 'Bearer', scope: `${EVENTS_SCOPE} ${FREEBUSY_SCOPE}`, ...extra,
})

beforeEach(() => {
  state = newState({
    organizations: [{ id: ORG, name: 'Parker Construction Co.' }, { id: OTHER_ORG, name: 'Other Co.' }],
    org_members: [
      { id: 'm-owner', org_id: ORG, user_id: OWNER, role: 'owner', joined_at: '2026-01-01T00:00:00Z', revoked_at: null },
      { id: 'm-admin', org_id: ORG, user_id: ADMIN, role: 'admin', joined_at: '2026-02-01T00:00:00Z', revoked_at: null },
      { id: 'm-manager', org_id: ORG, user_id: MANAGER, role: 'manager', joined_at: '2026-02-01T00:00:00Z', revoked_at: null },
      { id: 'm-crew', org_id: ORG, user_id: CREW, role: 'crew', joined_at: '2026-03-01T00:00:00Z', revoked_at: null },
      { id: 'm-outsider', org_id: OTHER_ORG, user_id: OUTSIDER, role: 'owner', joined_at: '2026-03-01T00:00:00Z', revoked_at: null },
    ],
    fh_oauth_states: [],
    fh_integrations: [],
    fh_integration_secrets: [],
  })
  state.users = {
    'tok-owner': { id: OWNER, email: 'owner@example.test' },
    'tok-admin': { id: ADMIN, email: 'admin@example.test' },
    'tok-manager': { id: MANAGER, email: 'manager@example.test' },
    'tok-crew': { id: CREW, email: 'crew@example.test' },
    'tok-outsider': { id: OUTSIDER, email: 'outsider@example.test' },
  }
  vi.stubEnv('SUPABASE_URL', 'https://db.example.test')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service')
  vi.stubEnv('SUPABASE_ANON_KEY', 'test-anon')
  vi.stubEnv('GOOGLE_CLIENT_ID', CLIENT_ID)
  vi.stubEnv('GOOGLE_CLIENT_SECRET', CLIENT_SECRET)
  vi.stubEnv('GOOGLE_REDIRECT_URI', REDIRECT_URI)

  google = []
  wrapClient = null
  tokenAnswer = () => goodTokens()
  eventsAnswer = () => jsonResponse({ summary: 'calendar.owner@example.test' })
  revokeAnswer = () => new Response('', { status: 200 })
  vi.stubGlobal('fetch', vi.fn(async (input: any, init?: any) => {
    const url = new URL(typeof input === 'string' ? input : input.url)
    google.push({ url, method: String(init?.method || 'GET'), body: String(init?.body ?? ''), headers: Object.fromEntries(new Headers(init?.headers || {}).entries()) })
    if (url.host === 'oauth2.googleapis.com' && url.pathname === '/token') return tokenAnswer()
    if (url.host === 'oauth2.googleapis.com' && url.pathname === '/revoke') return revokeAnswer()
    if (url.host === 'www.googleapis.com' && url.pathname === '/calendar/v3/calendars/primary/events') return eventsAnswer(init?.signal)
    throw new Error(`test refused a live call to ${url.host}${url.pathname}`)
  }))

  logged = []
  for (const level of ['log', 'error', 'warn', 'info', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { logged.push(args) })
  }
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const post = (path: string, token: string | null, body: unknown) => new Request(`https://fieldhorse.app${path}`, {
  method: 'POST',
  headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
  body: JSON.stringify(body),
})
const connect = (token: string | null, body: unknown = { org_id: ORG }) => connectFn(post('/api/google-calendar-connect', token, body))
const disconnect = (token: string | null, body: unknown = { org_id: ORG }) => disconnectFn(post('/api/google-calendar-disconnect', token, body))
function callback(query: Record<string, string>, cookie?: string) {
  const url = new URL(REDIRECT_URI)
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v)
  return callbackFn(new Request(url, { headers: cookie ? { cookie } : {} }))
}
/** The name=value part of the browser binding cookie connect sets. */
function bindingCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') || ''
  return raw.split(';')[0]
}
async function startConnect(token = 'tok-owner') {
  const res = await connect(token)
  expect(res.status).toBe(200)
  const body = await res.json()
  const url = new URL(body.url)
  return { res, body, url, state: url.searchParams.get('state')!, cookie: bindingCookie(res) }
}
const tokenCalls = () => google.filter((c) => c.url.pathname === '/token')
const revokeCalls = () => google.filter((c) => c.url.pathname === '/revoke')
const integration = () => state.tables.fh_integrations.filter((r) => r.org_id === ORG && r.provider === 'google_calendar')
const secretFor = (id: string) => state.tables.fh_integration_secrets.find((r) => r.integration_id === id)
const storedNothing = () => {
  expect(state.tables.fh_integrations).toEqual([])
  expect(state.tables.fh_integration_secrets).toEqual([])
}
const settingsFlag = (res: Response) => {
  expect(res.status).toBe(302)
  const location = new URL(res.headers.get('location')!)
  expect(location.origin).toBe('https://fieldhorse.app')
  expect(location.pathname).toBe('/settings')
  expect(location.hash).toBe('#calendar')
  return location.searchParams.get('gcal')
}
function expectNoSecretIn(text: string) {
  for (const secret of SECRETS) expect(text).not.toContain(secret)
}

describe('google-calendar-connect', () => {
  it('gives an owner the Google sign in address with both scopes, offline access and a stored state', async () => {
    const before = Date.now()
    const { res, body, url, state: st, cookie } = await startConnect('tok-owner')

    expect(`${url.origin}${url.pathname}`).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(url.searchParams.get('client_id')).toBe(CLIENT_ID)
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT_URI)
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('scope')!.split(' ').sort()).toEqual([EVENTS_SCOPE, FREEBUSY_SCOPE])
    expect(url.searchParams.get('access_type')).toBe('offline')
    expect(url.searchParams.get('prompt')).toBe('consent')
    // Only the two calendar scopes: nothing granted earlier rides along.
    expect(url.searchParams.get('include_granted_scopes')).toBeNull()
    expect(st.length).toBeGreaterThanOrEqual(32)

    // One single use state, bound to this company and this person, short lived.
    const rows = state.tables.fh_oauth_states
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ state: st, provider: 'google_calendar', org_id: ORG, user_id: OWNER })
    expect(rows[0].used_at ?? null).toBeNull()
    const expires = new Date(rows[0].expires_at).getTime()
    expect(expires).toBeGreaterThan(before)
    expect(expires).toBeLessThanOrEqual(Date.now() + 10 * 60 * 1000)

    // The browser that asked holds a key; the database holds only its hash.
    const setCookie = res.headers.get('set-cookie')!
    expect(setCookie).toMatch(/HttpOnly/i)
    expect(setCookie).toMatch(/Secure/i)
    expect(setCookie).toMatch(/SameSite=Lax/i)
    expect(setCookie).toMatch(/Path=\/\.netlify\/functions\/google-calendar-callback/)
    const key = cookie.split('=')[1]
    expect(key.length).toBeGreaterThanOrEqual(32)
    expect(rows[0].code_verifier).toBe(createHash('sha256').update(key).digest('hex'))

    expectNoSecretIn(JSON.stringify(body))
    expect(google).toHaveLength(0)
  })

  it('lets an admin connect too', async () => {
    const { state: st } = await startConnect('tok-admin')
    expect(state.tables.fh_oauth_states[0]).toMatchObject({ state: st, org_id: ORG, user_id: ADMIN })
  })

  it('refuses crew and managers with 403 and stores no state', async () => {
    for (const token of ['tok-crew', 'tok-manager']) {
      const res = await connect(token)
      expect(res.status).toBe(403)
      expect((await res.json()).error).toBe('insufficient_role')
    }
    expect(state.tables.fh_oauth_states).toEqual([])
  })

  it('refuses the owner of another company who names this company', async () => {
    const res = await connect('tok-outsider', { org_id: ORG })
    expect(res.status).toBe(403)
    expect(state.tables.fh_oauth_states).toEqual([])
  })

  it('asks for a sign in when there is no session', async () => {
    const res = await connect(null)
    expect(res.status).toBe(401)
    expect((await res.json()).message).toBe('Sign in again, then try again.')
    expect(state.tables.fh_oauth_states).toEqual([])
  })

  it('answers 503 Google Calendar is not set up yet when a Google setting is missing', async () => {
    for (const name of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI']) {
      vi.stubEnv(name, '')
      const res = await connect('tok-owner')
      expect(res.status).toBe(503)
      const body = await res.json()
      expect(body.error).toBe('calendar_not_configured')
      expect(body.message).toBe('Google Calendar is not set up yet')
      vi.stubEnv(name, name === 'GOOGLE_CLIENT_ID' ? CLIENT_ID : name === 'GOOGLE_CLIENT_SECRET' ? CLIENT_SECRET : REDIRECT_URI)
    }
    expect(state.tables.fh_oauth_states).toEqual([])
    expect(JSON.stringify(logged)).not.toContain(CLIENT_SECRET)
  })
})

describe('google-calendar-callback', () => {
  it('stores the refresh token server side, marks the calendar connected and sends the person back to Settings', async () => {
    const { state: st, cookie } = await startConnect('tok-owner')
    const res = await callback({ state: st, code: 'auth-code-1', scope: `${EVENTS_SCOPE} ${FREEBUSY_SCOPE}` }, cookie)
    expect(settingsFlag(res)).toBe('connected')

    // The code is exchanged server side with the client secret.
    expect(tokenCalls()).toHaveLength(1)
    const form = new URLSearchParams(tokenCalls()[0].body)
    expect(tokenCalls()[0].method).toBe('POST')
    expect(Object.fromEntries(form)).toEqual({
      code: 'auth-code-1', client_id: CLIENT_ID, client_secret: CLIENT_SECRET, redirect_uri: REDIRECT_URI, grant_type: 'authorization_code',
    })

    const rows = integration()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ provider: 'google_calendar', status: 'connected', org_id: ORG, user_id: OWNER, last_error: null })
    expect(rows[0].metadata).toMatchObject({ calendar_id: 'primary', email: 'calendar.owner@example.test' })
    expectNoSecretIn(JSON.stringify(rows[0]))

    const secret = secretFor(rows[0].id)!
    expect(secret).toMatchObject({ org_id: ORG, refresh_token: REFRESH, access_token: ACCESS })
    expect(new Date(secret.expires_at).getTime()).toBeGreaterThan(Date.now())

    // The account email came from the primary calendar, asking for its title only.
    const events = google.find((c) => c.url.pathname === '/calendar/v3/calendars/primary/events')!
    expect(events.headers.authorization).toBe(`Bearer ${ACCESS}`)
    expect(events.url.searchParams.get('fields')).toBe('summary')

    // The state is spent and the binding cookie is cleared.
    expect(state.tables.fh_oauth_states[0].used_at).toBeTruthy()
    expect(res.headers.get('set-cookie')).toMatch(/Max-Age=0/)

    expectNoSecretIn(res.headers.get('location')!)
    expectNoSecretIn(await res.text())
  })

  it('gives the email lookup about 3 seconds, then connects without it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const seen: Array<boolean | undefined> = []
    eventsAnswer = (signal) => {
      vi.advanceTimersByTime(2999)
      seen.push(signal?.aborted)
      vi.advanceTimersByTime(1)
      seen.push(signal?.aborted)
      throw new DOMException('The operation was aborted.', 'AbortError')
    }
    const { state: st, cookie } = await startConnect()
    expect(settingsFlag(await callback({ state: st, code: 'c' }, cookie))).toBe('connected')
    expect(seen).toEqual([false, true])
    expect(integration()[0].metadata).toMatchObject({ calendar_id: 'primary', email: null })
  })

  it('still connects when no email can be read', async () => {
    eventsAnswer = () => jsonResponse({ error: { code: 500 } }, 500)
    const { state: st, cookie } = await startConnect()
    expect(settingsFlag(await callback({ state: st, code: 'c' }, cookie))).toBe('connected')
    expect(integration()[0]).toMatchObject({ status: 'connected' })
    expect(integration()[0].metadata).toMatchObject({ calendar_id: 'primary', email: null })
  })

  it('answers 400 for an unknown state and stores nothing', async () => {
    await startConnect()
    const res = await callback({ state: 'not-a-state-we-made', code: 'c' }, 'fh_gcal_bind=whatever')
    expect(res.status).toBe(400)
    expect(tokenCalls()).toHaveLength(0)
    storedNothing()
    const page = await res.text()
    expect(page).toContain('Back to Settings')
    expect(page.replace(/<[^>]+>/g, ' ')).not.toMatch(/[-‐-―]/)
  })

  it('answers 400 for an expired state and stores nothing', async () => {
    const { state: st, cookie } = await startConnect()
    state.tables.fh_oauth_states[0].expires_at = new Date(Date.now() - 1000).toISOString()
    const res = await callback({ state: st, code: 'c' }, cookie)
    expect(res.status).toBe(400)
    expect(tokenCalls()).toHaveLength(0)
    storedNothing()
  })

  it('uses a state once: a refresh after connecting lands on Settings, connected, with no second exchange', async () => {
    const { state: st, cookie } = await startConnect()
    expect(settingsFlag(await callback({ state: st, code: 'c1' }, cookie))).toBe('connected')
    // The success answer cleared the cookie, so a refresh comes without it.
    for (const again of [await callback({ state: st, code: 'c1' }), await callback({ state: st, code: 'c2' }, cookie)]) {
      expect(settingsFlag(again)).toBeNull()
    }
    expect(tokenCalls()).toHaveLength(1)
    expect(secretFor(integration()[0].id)!.refresh_token).toBe(REFRESH)
  })

  it('answers 400 for a used state when the calendar is not connected', async () => {
    const { state: st, cookie } = await startConnect()
    expect(settingsFlag(await callback({ state: st, error: 'access_denied' }, cookie))).toBe('denied')
    const again = await callback({ state: st, code: 'c' })
    expect(again.status).toBe(400)
    expect(tokenCalls()).toHaveLength(0)
    storedNothing()
  })

  it('refuses HEAD and POST with 405', async () => {
    for (const method of ['HEAD', 'POST']) {
      const res = await callbackFn(new Request(`${REDIRECT_URI}?state=x&code=y`, { method }))
      expect(res.status).toBe(405)
    }
    expect(state.tables.fh_oauth_states).toEqual([])
  })

  it('answers 400 when the sign in finishes in a browser that did not start it', async () => {
    const { state: st } = await startConnect()
    for (const cookie of [undefined, 'fh_gcal_bind=someone-elses-key']) {
      const res = await callback({ state: st, code: 'c' }, cookie)
      expect(res.status).toBe(400)
    }
    expect(tokenCalls()).toHaveLength(0)
    storedNothing()
  })

  it('handles access_denied: back to Settings with an error flag, nothing stored, no exchange', async () => {
    const { state: st, cookie } = await startConnect()
    const res = await callback({ state: st, error: 'access_denied' }, cookie)
    expect(settingsFlag(res)).toBe('denied')
    expect(tokenCalls()).toHaveLength(0)
    storedNothing()
    // The state is spent all the same.
    expect(state.tables.fh_oauth_states[0].used_at).toBeTruthy()
  })

  it('stores nothing and revokes the grant when a calendar permission was left unchecked', async () => {
    tokenAnswer = () => goodTokens({ scope: EVENTS_SCOPE })
    const { state: st, cookie } = await startConnect()
    expect(settingsFlag(await callback({ state: st, code: 'c' }, cookie))).toBe('missing_access')
    storedNothing()
    expect(revokeCalls()).toHaveLength(1)
  })

  it('stores nothing when Google refuses the code', async () => {
    tokenAnswer = () => jsonResponse({ error: 'invalid_grant', error_description: 'Bad Request' }, 400)
    const { state: st, cookie } = await startConnect()
    expect(settingsFlag(await callback({ state: st, code: 'c' }, cookie))).toBe('failed')
    storedNothing()
  })

  it('stores nothing when Google sends no refresh token', async () => {
    tokenAnswer = () => jsonResponse({ access_token: ACCESS, expires_in: 3599, scope: `${EVENTS_SCOPE} ${FREEBUSY_SCOPE}` })
    const { state: st, cookie } = await startConnect()
    expect(settingsFlag(await callback({ state: st, code: 'c' }, cookie))).toBe('failed')
    storedNothing()
  })

  it('stores nothing when the person lost the owner or admin role before finishing', async () => {
    const { state: st, cookie } = await startConnect('tok-admin')
    state.tables.org_members.find((m) => m.user_id === ADMIN)!.role = 'crew'
    expect(settingsFlag(await callback({ state: st, code: 'c' }, cookie))).toBe('failed')
    expect(tokenCalls()).toHaveLength(0)
    storedNothing()
  })

  it('reconnecting replaces the old token and reactivates the same row', async () => {
    state.tables.fh_integrations.push({
      id: 'int-1', org_id: ORG, user_id: ADMIN, provider: 'google_calendar', status: 'expired', last_error: 'Google answered 401',
      metadata: { calendar_id: 'primary', email: 'old@example.test', kept: 'yes' },
    })
    state.tables.fh_integration_secrets.push({ integration_id: 'int-1', org_id: ORG, refresh_token: 'old-refresh', access_token: 'old-access', expires_at: '2026-11-01T00:00:00Z' })

    const { state: st, cookie } = await startConnect('tok-owner')
    expect(settingsFlag(await callback({ state: st, code: 'c' }, cookie))).toBe('connected')

    expect(integration()).toHaveLength(1)
    expect(integration()[0]).toMatchObject({ id: 'int-1', status: 'connected', last_error: null, user_id: OWNER })
    expect(integration()[0].metadata).toMatchObject({ calendar_id: 'primary', email: 'calendar.owner@example.test', kept: 'yes' })
    expect(state.tables.fh_integration_secrets).toHaveLength(1)
    expect(secretFor('int-1')).toMatchObject({ refresh_token: REFRESH, access_token: ACCESS })
    // A different Google account took over: the old account's token is revoked.
    expect(revokeCalls().map((c) => new URLSearchParams(c.body).get('token'))).toEqual(['old-refresh'])
  })

  it('reconnecting the same Google account keeps the new token alive: the old one is not revoked', async () => {
    // Google revokes the whole grant for a user and client, so revoking the
    // old token here would revoke the new one too.
    state.tables.fh_integrations.push({
      id: 'int-1', org_id: ORG, user_id: OWNER, provider: 'google_calendar', status: 'expired',
      metadata: { calendar_id: 'primary', email: 'calendar.owner@example.test' },
    })
    state.tables.fh_integration_secrets.push({ integration_id: 'int-1', org_id: ORG, refresh_token: 'old-refresh', access_token: 'old-access' })
    const { state: st, cookie } = await startConnect('tok-owner')
    expect(settingsFlag(await callback({ state: st, code: 'c' }, cookie))).toBe('connected')
    expect(secretFor('int-1')).toMatchObject({ refresh_token: REFRESH })
    expect(revokeCalls()).toHaveLength(0)
  })

  it('a failed reconnect leaves a working connection alone: nothing revoked, the stored token kept', async () => {
    state.tables.fh_integrations.push({
      id: 'int-1', org_id: ORG, user_id: OWNER, provider: 'google_calendar', status: 'connected',
      metadata: { calendar_id: 'primary', email: 'calendar.owner@example.test' },
    })
    state.tables.fh_integration_secrets.push({ integration_id: 'int-1', org_id: ORG, refresh_token: 'old-refresh', access_token: 'old-access' })
    tokenAnswer = () => goodTokens({ scope: EVENTS_SCOPE })
    const { state: st, cookie } = await startConnect('tok-owner')
    expect(settingsFlag(await callback({ state: st, code: 'c' }, cookie))).toBe('missing_access')
    expect(revokeCalls()).toHaveLength(0)
    expect(integration()[0].status).toBe('connected')
    expect(secretFor('int-1')).toMatchObject({ refresh_token: 'old-refresh' })
  })

  it('when another callback makes the row first, this one uses that row', async () => {
    state.unique = { fh_integrations: ['org_id'] }
    let raced = false
    wrapClient = (client) => ({
      ...client,
      from: (table: string) => {
        const query = client.from(table) as any
        if (table !== 'fh_integrations') return query
        const insert = query.insert.bind(query)
        query.insert = (payload: any) => {
          if (!raced) {
            raced = true
            state.tables.fh_integrations.push({ id: 'int-raced', org_id: ORG, user_id: ADMIN, provider: 'google_calendar', status: 'disconnected', metadata: {} })
          }
          return insert(payload)
        }
        return query
      },
    })
    const { state: st, cookie } = await startConnect('tok-owner')
    expect(settingsFlag(await callback({ state: st, code: 'c' }, cookie))).toBe('connected')
    expect(raced).toBe(true)
    expect(integration()).toHaveLength(1)
    expect(integration()[0]).toMatchObject({ id: 'int-raced', status: 'connected', user_id: OWNER })
    expect(secretFor('int-raced')).toMatchObject({ refresh_token: REFRESH })
  })

  // Task 8: anything booked or moved while the calendar was not connected reaches it after a connect.
  const resyncCalls = () => state.log.filter((l) => l.op === 'rpc' && l.fn === 'fh_gcal_resync').map((l) => l.payload)

  it('queues every live future appointment once the calendar is connected, on a first connect', async () => {
    const statusAtResync: string[] = []
    state.rpc.fh_gcal_resync = (args) => { statusAtResync.push(integration()[0]?.status); return 3 }
    const { state: st, cookie } = await startConnect()
    expect(settingsFlag(await callback({ state: st, code: 'c' }, cookie))).toBe('connected')
    expect(resyncCalls()).toEqual([{ p_org_id: ORG }])
    expect(statusAtResync).toEqual(['connected'])
  })

  it('queues them again on a reconnect', async () => {
    state.tables.fh_integrations.push({ id: 'int-1', org_id: ORG, user_id: ADMIN, provider: 'google_calendar', status: 'expired', last_error: 'needs_reconnect: invalid_grant', metadata: { calendar_id: 'primary', email: 'calendar.owner@example.test' } })
    state.tables.fh_integration_secrets.push({ integration_id: 'int-1', org_id: ORG, refresh_token: 'old-refresh', access_token: null, expires_at: null })
    state.rpc.fh_gcal_resync = () => 1
    const { state: st, cookie } = await startConnect()
    expect(settingsFlag(await callback({ state: st, code: 'c' }, cookie))).toBe('connected')
    expect(resyncCalls()).toEqual([{ p_org_id: ORG }])
  })

  it('a reconnect clears the stalled sync mark, so the next stall is told again, and keeps the rest of the metadata', async () => {
    state.tables.fh_integrations.push({ id: 'int-1', org_id: ORG, user_id: ADMIN, provider: 'google_calendar', status: 'expired', last_error: 'needs_reconnect: invalid_grant',
      last_synced_at: '2026-12-01T06:00:00Z',
      metadata: { calendar_id: 'primary', email: 'calendar.owner@example.test', kept: 'yes', sync_stale_notified_at: '2026-12-01T07:05:00Z' } })
    state.tables.fh_integration_secrets.push({ integration_id: 'int-1', org_id: ORG, refresh_token: 'old-refresh', access_token: null, expires_at: null })
    const { state: st, cookie } = await startConnect()
    expect(settingsFlag(await callback({ state: st, code: 'c' }, cookie))).toBe('connected')
    const row = integration()[0]
    expect(row.metadata).not.toHaveProperty('sync_stale_notified_at')
    expect(row.metadata).toMatchObject({ calendar_id: 'primary', kept: 'yes' })
    expect(new Date(row.connected_at).getTime()).toBeGreaterThan(Date.now() - 60_000)
    expect(row.last_synced_at).toBe('2026-12-01T06:00:00Z')
  })

  it('a resync that fails never fails the connect, and logs no secret', async () => {
    state.rpc.fh_gcal_resync = () => { throw new Error('canceling statement due to lock timeout') }
    const { state: st, cookie } = await startConnect()
    expect(settingsFlag(await callback({ state: st, code: 'c' }, cookie))).toBe('connected')
    expect(integration()[0]).toMatchObject({ status: 'connected' })
    expect(resyncCalls()).toHaveLength(1)
    expect(JSON.stringify(logged)).toContain('resync')
    expectNoSecretIn(JSON.stringify(logged))
  })

  it('a resync that throws outright never fails the connect either', async () => {
    wrapClient = (client) => ({ ...client, rpc: async () => { throw new Error('network down') } })
    const { state: st, cookie } = await startConnect()
    expect(settingsFlag(await callback({ state: st, code: 'c' }, cookie))).toBe('connected')
    expect(integration()[0]).toMatchObject({ status: 'connected' })
  })

  it('no resync when the connect does not finish', async () => {
    state.rpc.fh_gcal_resync = () => 1
    const denied = await startConnect()
    expect(settingsFlag(await callback({ state: denied.state, error: 'access_denied' }, denied.cookie))).toBe('denied')
    tokenAnswer = () => jsonResponse({ error: 'invalid_grant' }, 400)
    const refused = await startConnect()
    expect(settingsFlag(await callback({ state: refused.state, code: 'c' }, refused.cookie))).toBe('failed')
    expect(resyncCalls()).toEqual([])
  })

  it('never writes a token into any response or log line, on success or failure', async () => {
    const ok = await startConnect()
    const good = await callback({ state: ok.state, code: 'c' }, ok.cookie)
    tokenAnswer = () => jsonResponse({ error: 'invalid_grant', access_token: ACCESS }, 400)
    const bad = await startConnect()
    const failed = await callback({ state: bad.state, code: 'c' }, bad.cookie)
    const unknown = await callback({ state: 'nope', code: 'c' }, bad.cookie)
    const off = await disconnect('tok-owner')
    for (const started of [ok, bad]) {
      expectNoSecretIn(JSON.stringify([...started.res.headers.entries()]))
      expectNoSecretIn(JSON.stringify(started.body))
    }
    for (const res of [good, failed, unknown, off]) {
      expectNoSecretIn(JSON.stringify([...res.headers.entries()]))
      expectNoSecretIn(await res.text())
    }
    expect(logged.length).toBeGreaterThan(0)
    expectNoSecretIn(JSON.stringify(logged))
  })
})

describe('google-calendar-disconnect', () => {
  async function connected() {
    const { state: st, cookie } = await startConnect('tok-owner')
    expect(settingsFlag(await callback({ state: st, code: 'c' }, cookie))).toBe('connected')
    google.length = 0
    return integration()[0].id
  }

  it('marks the calendar disconnected, clears the stored token and revokes it at Google', async () => {
    const id = await connected()
    const res = await disconnect('tok-admin')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ ok: true, status: 'disconnected', revoked: true })
    expectNoSecretIn(JSON.stringify(body))

    expect(integration()[0]).toMatchObject({ id, status: 'disconnected' })
    expect(integration()[0].metadata.email ?? null).toBeNull()
    expect(secretFor(id)).toMatchObject({ refresh_token: null, access_token: null, expires_at: null })

    expect(revokeCalls()).toHaveLength(1)
    expect(revokeCalls()[0].method).toBe('POST')
    expect(new URLSearchParams(revokeCalls()[0].body).get('token')).toBe(REFRESH)
    expect(revokeCalls()[0].url.search).toBe('')
  })

  it('still disconnects when Google cannot be reached to revoke', async () => {
    const id = await connected()
    revokeAnswer = () => { throw new Error('network down') }
    const res = await disconnect('tok-owner')
    expect(res.status).toBe(200)
    expect((await res.json()).revoked).toBe(false)
    expect(integration()[0].status).toBe('disconnected')
    expect(secretFor(id)!.refresh_token).toBeNull()
  })

  it('still revokes at Google when marking the row disconnected fails after the token was cleared', async () => {
    const id = await connected()
    state.failWrites = { fh_integrations: 'write failed' }
    const res = await disconnect('tok-owner')
    expect(res.status).toBe(500)
    expectNoSecretIn(await res.text())
    expect(secretFor(id)).toMatchObject({ refresh_token: null, access_token: null })
    expect(revokeCalls()).toHaveLength(1)
    expect(new URLSearchParams(revokeCalls()[0].body).get('token')).toBe(REFRESH)
  })

  it('is fine when nothing was ever connected', async () => {
    const res = await disconnect('tok-owner')
    expect(res.status).toBe(200)
    expect((await res.json()).status).toBe('disconnected')
    expect(revokeCalls()).toHaveLength(0)
  })

  it('refuses crew and the owner of another company, and changes nothing', async () => {
    const id = await connected()
    const crew = await disconnect('tok-crew')
    expect(crew.status).toBe(403)
    const outsider = await disconnect('tok-outsider', { org_id: ORG })
    expect(outsider.status).toBe(403)
    expect(integration()[0].status).toBe('connected')
    expect(secretFor(id)!.refresh_token).toBe(REFRESH)
    expect(revokeCalls()).toHaveLength(0)
  })
})
