// The line under the header that says what the connection is doing
// (UI and UX audit, states-3).
import { describe, expect, it } from 'vitest'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { connectionMessage, oldestSavedAt, savedAtWords } from './connection.ts'

const at = (y: number, m: number, d: number, h: number, min: number) => new Date(y, m - 1, d, h, min).getTime()
const NOW = at(2026, 12, 1, 14, 5)

describe('savedAtWords', () => {
  it('gives the time alone for today', () => {
    expect(savedAtWords(at(2026, 12, 1, 9, 41), NOW)).toBe('at 9:41 am')
    expect(savedAtWords(at(2026, 12, 1, 12, 0), NOW)).toBe('at 12:00 pm')
  })

  it('names yesterday', () => {
    expect(savedAtWords(at(2026, 11, 30, 16, 12), NOW)).toBe('yesterday at 4:12 pm')
  })

  it('names the day for anything older, with the year when it differs', () => {
    expect(savedAtWords(at(2026, 11, 28, 16, 12), NOW)).toBe('on Nov 28 at 4:12 pm')
    expect(savedAtWords(at(2025, 12, 30, 7, 5), NOW)).toBe('on Dec 30, 2025 at 7:05 am')
  })
})

describe('connectionMessage', () => {
  it('says nothing while the connection is fine', () => {
    expect(connectionMessage({ online: true, queued: 0, savedAt: null, now: NOW })).toBeNull()
    expect(connectionMessage({ online: true, queued: 3, savedAt: at(2026, 12, 1, 9, 41), now: NOW })).toBeNull()
  })

  it('says offline and when what is on screen was saved', () => {
    expect(connectionMessage({ online: false, queued: 0, savedAt: at(2026, 12, 1, 9, 41), now: NOW }))
      .toEqual({ kind: 'offline', text: 'Offline. Showing what was saved at 9:41 am.', retry: false })
  })

  it('makes no claim about a time it does not know', () => {
    expect(connectionMessage({ online: false, queued: 0, savedAt: null, now: NOW })?.text).toBe('Offline.')
  })

  it('counts what is waiting to sync', () => {
    expect(connectionMessage({ online: false, queued: 1, savedAt: at(2026, 12, 1, 9, 41), now: NOW })?.text)
      .toBe('Offline. Showing what was saved at 9:41 am. 1 change will sync when the signal is back.')
    expect(connectionMessage({ online: false, queued: 2.9, savedAt: null, now: NOW })?.text)
      .toBe('Offline. 2 changes will sync when the signal is back.')
  })

  it('says when reads are dying or slow while the browser still reports a connection, with Try again (states-7)', () => {
    expect(connectionMessage({ online: true, queued: 0, savedAt: null, now: NOW, health: 'failing' }))
      .toEqual({ kind: 'failing', text: "Can't reach Fieldhorse. Still trying.", retry: true })
    expect(connectionMessage({ online: true, queued: 0, savedAt: null, now: NOW, health: 'slow' }))
      .toEqual({ kind: 'slow', text: 'Still loading. The signal looks weak.', retry: true })
    // A screen that already shows its rows is being refreshed, not loaded.
    expect(connectionMessage({ online: true, queued: 0, savedAt: null, now: NOW, health: 'slow', hasData: true }))
      .toEqual({ kind: 'slow', text: 'Updating. The signal looks weak.', retry: true })
    expect(connectionMessage({ online: true, queued: 0, savedAt: null, now: NOW, health: 'ok' })).toBeNull()
  })

  it('says offline, not slow, once the browser knows there is no connection', () => {
    expect(connectionMessage({ online: false, queued: 0, savedAt: null, now: NOW, health: 'failing' })?.kind).toBe('offline')
    expect(connectionMessage({ online: false, queued: 0, savedAt: null, now: NOW, health: 'slow' })?.kind).toBe('offline')
  })

  it('never writes a dash or an exclamation mark', () => {
    for (const queued of [0, 1, 4]) {
      for (const savedAt of [null, at(2026, 12, 1, 9, 41), at(2026, 11, 3, 9, 41)]) {
        expect(connectionMessage({ online: false, queued, savedAt, now: NOW })?.text).not.toMatch(/[‐-―!-]/)
      }
    }
  })
})

describe('oldestSavedAt', () => {
  it('is the earliest read among the queries a screen is using', () => {
    const client = new QueryClient()
    client.setQueryData(['jobs'], [{ id: 'j1' }], { updatedAt: 3000 })
    client.setQueryData(['clients'], { rows: [] }, { updatedAt: 2000 })
    // A flag and a count are not what the person is looking at.
    client.setQueryData(['engine'], true, { updatedAt: 500 })
    client.setQueryData(['unread'], 4, { updatedAt: 600 })
    // Cached, but no screen is showing it.
    client.setQueryData(['invoices'], [{ id: 'i1' }], { updatedAt: 1000 })
    const watch = (key: string) => new QueryObserver(client, { queryKey: [key], queryFn: async () => null, staleTime: Infinity }).subscribe(() => {})
    const stops = ['jobs', 'clients', 'engine', 'unread'].map(watch)
    expect(oldestSavedAt(client)).toBe(2000)
    stops.forEach((stop) => stop())
    expect(oldestSavedAt(client)).toBeNull()
    client.clear()
  })
})
