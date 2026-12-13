// Synced notes can be reviewed later without adding the note a second time.
// Keep only outstanding actions. A revision prevents stale cards from being
// used again after another screen has already handled that step.
import type { CaptureDraft } from './captureRecovery.ts'

const KEY = 'fh:capture-reviews'
export const REVIEW_EVENT = 'fh:capture-reviews-changed'

export type OfflineReview = CaptureDraft & {
  id: string
  user_id: string
  org_id: string | null
  job_id: string | null
  captured_at: string
  revision: number
}

function read(): OfflineReview[] {
  try {
    const rows = JSON.parse(localStorage.getItem(KEY) || '[]')
    return Array.isArray(rows) ? rows.filter(row => row?.id && row.user_id && typeof row.text === 'string') : []
  } catch { return [] }
}

function write(items: OfflineReview[]): boolean {
  try {
    if (items.length) localStorage.setItem(KEY, JSON.stringify(items))
    else localStorage.removeItem(KEY)
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(REVIEW_EVENT))
    return true
  } catch { return false }
}

export function clearReviews(): void {
  write([])
}

export function offlineReviews(userId: string, orgId: string | null): OfflineReview[] {
  return read().filter(row => row.user_id === userId && row.org_id === orgId)
}

export function addReview(item: Omit<OfflineReview, 'revision'>): boolean {
  const rows = read()
  if (rows.some(row => row.id === item.id)) return true
  return write([...rows, { ...item, revision: 0 }])
}

export function reviewCurrent(item: OfflineReview): boolean {
  return offlineReviews(item.user_id, item.org_id).some(row => row.id === item.id && row.revision === item.revision)
}

export function updateReview(item: OfflineReview, next: CaptureDraft | null): OfflineReview | null {
  const rows = read()
  const index = rows.findIndex(row => row.id === item.id && row.user_id === item.user_id && row.org_id === item.org_id && row.revision === item.revision)
  if (index === -1) throw new Error('This capture changed. Reopen Capture to check it.')
  const updated = next && { ...rows[index], text: next.text, attempt: next.attempt, revision: item.revision + 1 }
  if (updated) rows[index] = updated
  else rows.splice(index, 1)
  if (!write(rows)) throw new Error('Could not update local review. Check saved actions before retrying.')
  return updated
}
