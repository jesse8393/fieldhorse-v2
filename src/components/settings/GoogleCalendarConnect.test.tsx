import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

// What the gate reads: the member's role and whether agents are on for the company (useAgentsOn).
const gate = vi.hoisted(() => ({ isOwnerOrAdmin: false, agentsOn: undefined as boolean | undefined }))
vi.mock('../../lib/supabase.ts', () => ({ supabase: {} }))
vi.mock('../../contexts/MembershipContext.tsx', () => ({ useMembership: () => ({ orgId: null, isOwnerOrAdmin: gate.isOwnerOrAdmin }) }))
vi.mock('../../lib/waiting.ts', () => ({ useAgentsOn: () => gate.agentsOn }))

import { CalendarSettingsGate, GoogleCalendarCard, type GoogleCalendarCardProps } from './GoogleCalendarConnect.tsx'
import { calendarConnectionFromRow, calendarReturnNotice, lastSyncedLabel } from '../../lib/googleCalendar.ts'

// The words a person reads on the card, without markup.
const text = (props: GoogleCalendarCardProps) => renderToStaticMarkup(<GoogleCalendarCard {...props} />)
  .replace(/<!-- -->/g, '')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&#x27;/g, "'")
  .replace(/\s+/g, ' ')
  .trim()
const DASHES = /[-‐-―−]/
const EMAIL = 'office@parker.example'

describe('Google Calendar card', () => {
  it('offers Connect when nothing is connected', () => {
    const out = text({ state: 'not_connected', email: null })
    expect(out).toContain('Google Calendar')
    expect(out).toContain('Not connected')
    expect(out).toContain('Connect Google Calendar')
    expect(out).not.toContain('Disconnect')
  })

  it('shows Connected as the account email with a Disconnect action', () => {
    const out = text({ state: 'connected', email: EMAIL })
    expect(out).toContain(`Connected as ${EMAIL}`)
    expect(out).toContain('Disconnect')
    expect(out).not.toContain('Connect Google Calendar')
  })

  it('says Connected when the email could not be read', () => {
    const out = text({ state: 'connected', email: null })
    expect(out).toContain('Connected')
    expect(out).not.toContain('Connected as')
  })

  it('asks for a reconnect when Google stopped accepting the link', () => {
    const out = text({ state: 'needs_reconnect', email: EMAIL })
    expect(out).toContain('Reconnect needed')
    expect(out).toContain(EMAIL)
    expect(out).toContain('Reconnect')
    expect(out).toContain('Disconnect')
  })

  it('says when busy times last synced, or that they have not yet', () => {
    const now = new Date('2026-12-02T18:00:00Z')
    expect(text({ state: 'connected', email: EMAIL, lastSyncedAt: '2026-12-02T17:55:00Z', now })).toContain('Last synced 5 minutes ago')
    expect(text({ state: 'connected', email: EMAIL, lastSyncedAt: null, now })).toContain('Not synced yet')
    expect(text({ state: 'needs_reconnect', email: EMAIL, lastSyncedAt: '2026-12-02T15:00:00Z', now })).toContain('Last synced 3 hours ago')
    expect(text({ state: 'not_connected', email: null, lastSyncedAt: '2026-12-02T17:55:00Z', now })).not.toMatch(/synced/i)
  })

  it('confirms a disconnect inline before doing it', () => {
    const out = text({ state: 'connected', email: EMAIL, confirming: true })
    expect(out).toContain('Disconnect Google Calendar?')
    expect(out).toContain('Keep it')
  })

  it('says Couldn\'t load when the connection cannot be read, as every failed read does', () => {
    const out = text({ state: 'loading', email: null, failed: true })
    expect(out).toContain("Couldn't load the calendar connection.")
    expect(out).not.toMatch(/Could not load/)
    expect(out).toContain('Try again')
  })

  it('points to a browser inside the phone app, where Google sign in cannot finish', () => {
    const out = text({ state: 'not_connected', email: null, native: true })
    expect(out).toContain('Safari or on a computer')
    expect(out).not.toContain('Connect Google Calendar')
  })

  it('uses no dash of any kind in what a person reads', () => {
    const states: GoogleCalendarCardProps[] = [
      { state: 'loading', email: null },
      { state: 'not_connected', email: null },
      { state: 'not_connected', email: null, native: true },
      { state: 'connected', email: EMAIL },
      { state: 'connected', email: null },
      { state: 'connected', email: EMAIL, confirming: true },
      { state: 'needs_reconnect', email: EMAIL },
      { state: 'needs_reconnect', email: null, native: true },
      { state: 'not_connected', email: null, failed: true },
      { state: 'connected', email: EMAIL, lastSyncedAt: null },
      { state: 'connected', email: EMAIL, lastSyncedAt: '2026-12-01T18:00:00Z', now: new Date('2026-12-02T18:00:00Z') },
    ]
    for (const props of states) expect(text(props)).not.toMatch(DASHES)
    for (const flag of ['connected', 'denied', 'missing_access', 'failed']) {
      const notice = calendarReturnNotice(flag)!
      expect(`${notice.title} ${notice.detail}`).not.toMatch(DASHES)
    }
  })
})

describe('lastSyncedLabel', () => {
  const now = new Date('2026-12-02T18:00:00Z')
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString()
  it('reads in plain words', () => {
    expect(lastSyncedLabel(null, now)).toBe('Not synced yet')
    expect(lastSyncedLabel('not a time', now)).toBe('Not synced yet')
    expect(lastSyncedLabel(ago(20_000), now)).toBe('Last synced just now')
    expect(lastSyncedLabel(ago(10_000 + 0), new Date(now.getTime() - 60_000))).toBe('Last synced just now')
    expect(lastSyncedLabel(ago(60_000), now)).toBe('Last synced 1 minute ago')
    expect(lastSyncedLabel(ago(9 * 60_000), now)).toBe('Last synced 9 minutes ago')
    expect(lastSyncedLabel(ago(60 * 60_000), now)).toBe('Last synced 1 hour ago')
    expect(lastSyncedLabel(ago(5 * 3600_000), now)).toBe('Last synced 5 hours ago')
    expect(lastSyncedLabel(ago(26 * 3600_000), now)).toBe('Last synced 1 day ago')
    expect(lastSyncedLabel(ago(3 * 86_400_000), now)).toBe('Last synced 3 days ago')
    for (const ms of [0, 60_000, 3600_000, 86_400_000, 7 * 86_400_000]) expect(lastSyncedLabel(ago(ms), now)).not.toMatch(DASHES)
  })
})

describe('calendarConnectionFromRow', () => {
  it('carries the last sync time', () => {
    expect(calendarConnectionFromRow({ status: 'connected', metadata: { email: EMAIL }, last_synced_at: '2026-12-02T17:55:00Z' }))
      .toEqual({ state: 'connected', email: EMAIL, lastSyncedAt: '2026-12-02T17:55:00Z' })
    expect(calendarConnectionFromRow({ status: 'connected', metadata: {} }).lastSyncedAt).toBeNull()
  })

  it('reads the live statuses', () => {
    expect(calendarConnectionFromRow(null)).toEqual({ state: 'not_connected', email: null, lastSyncedAt: null })
    expect(calendarConnectionFromRow({ status: 'disconnected', metadata: { email: EMAIL } })).toEqual({ state: 'not_connected', email: null, lastSyncedAt: null })
    expect(calendarConnectionFromRow({ status: 'connected', metadata: { calendar_id: 'primary', email: EMAIL } })).toEqual({ state: 'connected', email: EMAIL, lastSyncedAt: null })
    for (const status of ['expired', 'error', 'needs_reconnect']) {
      expect(calendarConnectionFromRow({ status, metadata: { email: EMAIL } })).toEqual({ state: 'needs_reconnect', email: EMAIL, lastSyncedAt: null })
    }
  })

  it('turns the callback flag into a notice, and ignores anything else', () => {
    expect(calendarReturnNotice('connected')).toMatchObject({ tone: 'success' })
    expect(calendarReturnNotice('denied')).toMatchObject({ tone: 'error' })
    expect(calendarReturnNotice('something')).toBeNull()
    expect(calendarReturnNotice(null)).toBeNull()
  })
})

// Shyld and every other company see Settings as before: the calendar card
// shows only where the agents are on (engine on and an owner alert phone,
// useAgentsOn), and only to an owner or admin.
describe('the Settings calendar gate', () => {
  const shown = (isOwnerOrAdmin: boolean, agentsOn: boolean | undefined) => {
    gate.isOwnerOrAdmin = isOwnerOrAdmin
    gate.agentsOn = agentsOn
    return renderToStaticMarkup(<CalendarSettingsGate><span>calendar card</span></CalendarSettingsGate>).includes('calendar card')
  }

  it('shows the card to an owner or admin where the agents are on', () => {
    expect(shown(true, true)).toBe(true)
  })

  it('hides it where the agents are off or still loading, and from everyone else', () => {
    expect(shown(true, false)).toBe(false)
    expect(shown(true, undefined)).toBe(false)
    expect(shown(false, true)).toBe(false)
    expect(shown(false, false)).toBe(false)
  })
})
