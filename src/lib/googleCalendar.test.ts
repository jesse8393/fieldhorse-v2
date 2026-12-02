import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('./supabase.ts', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) } },
}))
vi.mock('./reportClientError.ts', () => ({ reportClientError: () => {} }))

import { googleSignInBlocked, startCalendarConnect, disconnectCalendar } from './googleCalendar.ts'
import { isPlainSentence, plainError } from './serviceErrors.ts'

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

function answer(status: number, body: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })))
}
const failure = async (run: () => Promise<unknown>) => {
  try { await run() } catch (error) { return error }
  throw new Error('expected a failure')
}

describe('what the Settings card says when a calendar call fails', () => {
  it('says Google Calendar is not set up yet for the 503, not a generic server error', async () => {
    answer(503, { error: 'calendar_not_configured', message: 'Google Calendar is not set up yet' })
    const error = await failure(() => startCalendarConnect('org-1'))
    expect((error as { status?: number }).status).toBe(503)
    const said = plainError(error, 'Could not start connecting.')
    expect(said).toBe('Google Calendar is not set up yet.')
    expect(isPlainSentence(said)).toBe(true)
  })

  it("shows the function's own sentence for a refused role", async () => {
    answer(403, { error: 'insufficient_role', message: 'Only an owner or admin can change the calendar connection.' })
    const error = await failure(() => disconnectCalendar('org-1'))
    expect(plainError(error, 'Could not disconnect.')).toBe('Only an owner or admin can change the calendar connection.')
  })
})

describe('where the Google sign in cannot finish', () => {
  const browser = (opts: { standalone?: boolean; displayStandalone?: boolean; native?: boolean } = {}) => {
    vi.stubGlobal('navigator', { standalone: opts.standalone, onLine: true })
    vi.stubGlobal('window', {
      matchMedia: (query: string) => ({ matches: Boolean(opts.displayStandalone) && query === '(display-mode: standalone)' }),
      ...(opts.native ? { FieldhorseNative: { platform: 'ios', version: '1.0.0' } } : {}),
    })
  }

  it('is a plain browser tab: the sign in can run', () => {
    browser()
    expect(googleSignInBlocked()).toBe(false)
  })

  it('is the iPhone home screen app (navigator.standalone)', () => {
    browser({ standalone: true })
    expect(googleSignInBlocked()).toBe(true)
  })

  it('is an installed app window (display-mode standalone)', () => {
    browser({ displayStandalone: true })
    expect(googleSignInBlocked()).toBe(true)
  })

  it('is the phone app shell', () => {
    browser({ native: true })
    expect(googleSignInBlocked()).toBe(true)
  })
})
