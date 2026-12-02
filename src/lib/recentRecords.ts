// The records a person opened last, kept on this device so Search and the
// command palette can offer them before anything is typed (nav-copy-13),
// the way Spotlight and Linear do. Only which records, never their names:
// the search reads them again (universalSearch.ts recentRecords), so a
// renamed record shows its new name and one that is gone, or belongs to
// another company, drops out.
//
// Per person and per device, in localStorage. A private window or blocked
// storage simply has no recent records.

import { useEffect } from 'react'
import { useAuth } from '../contexts/AuthContext.tsx'

export type RecentKind = 'lead' | 'quote' | 'job' | 'invoice' | 'client'
export type RecentRecord = { kind: RecentKind; id: string; at: number }

const KEEP = 8
const KINDS: Record<string, RecentKind> = { jobs: 'job', leads: 'lead', quotes: 'quote', invoices: 'invoice', clients: 'client' }
// Screens that share a record's address shape but are not one.
const NOT_IDS = new Set(['new', 'merge'])

const storageKey = (userId: string) => `fh:recent-records:${userId}`

/** The record a path opens, such as /jobs/c-1, or null for any other screen. */
export function recordOfPath(pathname: string): { kind: RecentKind; id: string } | null {
  const m = /^\/(jobs|leads|quotes|invoices|clients)\/([^/]+)\/?$/.exec(pathname)
  if (!m) return null
  let id: string
  try { id = decodeURIComponent(m[2]) } catch { return null }
  if (!id || NOT_IDS.has(id)) return null
  return { kind: KINDS[m[1]], id }
}

/** The records this person opened on this device, the latest first. */
export function readRecent(userId: string | null | undefined): RecentRecord[] {
  if (!userId) return []
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey(userId)) || '[]')
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((e): e is RecentRecord => Boolean(e) && typeof e.id === 'string' && Object.values(KINDS).includes(e.kind) && typeof e.at === 'number')
      .slice(0, KEEP)
  } catch {
    return []
  }
}

/** Puts a record at the top of the list, once. */
export function rememberRecent(userId: string, record: { kind: RecentKind; id: string }, now = Date.now()): RecentRecord[] {
  const next = [{ ...record, at: now }, ...readRecent(userId).filter((e) => !(e.kind === record.kind && e.id === record.id))].slice(0, KEEP)
  try { localStorage.setItem(storageKey(userId), JSON.stringify(next)) } catch { /* storage blocked: nothing kept */ }
  return next
}

/** Notes the record on screen, wherever it was opened from. Used once, by the app shell. */
export function useRememberRecentRecord(pathname: string) {
  const { user } = useAuth()
  const userId = user?.id
  useEffect(() => {
    const record = recordOfPath(pathname)
    if (userId && record) rememberRecent(userId, record)
  }, [pathname, userId])
}
